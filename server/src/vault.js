// Sezione privata: catalogo nascosto di video e immagini presi da condivisioni Seafile scelte dall'app.
// Accessibile solo all'account proprietario e solo con una password dedicata. E' del tutto separata dal
// catalogo principale: non compare in ricerca, amministrazione, cronologia o statistiche e non usa TMDB.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import bcrypt from 'bcryptjs';
import express from 'express';
import { config } from './config.js';
import { db, tx, getSetting, setSetting } from './db.js';
import { requireAuth, signToken, verifyToken, tooMany, fail, succeed, clientIp } from './auth.js';
import { crawl, downloadUrl, parseShare, streamFile } from './seafile.js';
import { externalSubFile, ffmpegAvailable, keyframeAt, streamRemux, subtitleCues, tracks } from './media.js';
import { organize, displayName, folderName } from './vault-library.js';

// SHA-256 dell'email del proprietario: cosi' l'indirizzo non compare nel repository pubblico.
const OWNER_HASH = '179f0de6731d2f0633d3f7e160d52c59d4a296a20aab1deee97c5eebbf51f786';
const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');

export function isOwner(user) {
  const email = String(user?.email || '').trim().toLowerCase();
  if (!email) return false;
  return config.vaultOwner ? email === config.vaultOwner : sha(email) === OWNER_HASH;
}

// ---------------------------------------------------------------- impostazioni

const passwordHash = () => getSetting('vault_password') || '';
/** Cambia quando la password cambia o viene azzerata: invalida i token gia' emessi. */
const passwordVersion = () => getSetting('vault_version') || '0';

function setPassword(plain) {
  setSetting('vault_password', plain ? bcrypt.hashSync(plain, 11) : '');
  setSetting('vault_version', crypto.randomBytes(8).toString('hex'));
}

export function getLinks() {
  try { return JSON.parse(getSetting('vault_links') || '[]'); } catch { return []; }
}
const shares = () => getLinks().map(parseShare).filter(Boolean);
const shareByToken = (token) => shares().find((s) => s.token === token) || null;

// ---------------------------------------------------------------- scansione

export const vaultScan = { running: false, finishedAt: null, error: null, files: 0 };
let scanAgain = false;

function applyShare(token, items) {
  const now = Date.now();
  tx(() => {
    const seen = new Set(items.map((i) => i.path));
    const up = db.prepare(`INSERT INTO vault_items(share,path,dir,name,size,ext,type,cover_path,added_at) VALUES(?,?,?,?,?,?,?,?,?)
      ON CONFLICT(share,path) DO UPDATE SET size=excluded.size, type=excluded.type, cover_path=excluded.cover_path`);
    for (const i of items) up.run(token, i.path, i.dir, i.name, i.size, i.ext, i.type, i.coverPath, now);
    for (const r of db.prepare('SELECT id, path FROM vault_items WHERE share = ?').all(token)) {
      if (!seen.has(r.path)) removeItem(r.id);
    }
  });
}

const thumbDir = () => path.join(config.dataDir, 'vault-thumbs');

/** Toglie un elemento e tutto cio' che ne e' stato derivato (tracce, sottotitoli, miniatura). */
function removeItem(id) {
  db.prepare('DELETE FROM vault_items WHERE id = ?').run(id);
  db.prepare('DELETE FROM media_info WHERE file_id = ?').run(-id);
  for (const [dir, prefix] of [[path.join(config.dataDir, 'subs'), `-${id}-`], [thumbDir(), `${id}-`]]) {
    try {
      for (const f of fs.readdirSync(dir)) if (f.startsWith(prefix)) fs.rmSync(path.join(dir, f), { force: true });
    } catch { /* cartella non ancora creata */ }
  }
}

/** Rilegge tutte le condivisioni. Se una non risponde, i suoi elementi restano. */
export async function runVaultScan() {
  if (vaultScan.running) { scanAgain = true; return; }
  vaultScan.running = true;
  try {
    do {
      scanAgain = false;
      vaultScan.error = null;
      vaultScan.files = 0;
      const list = shares();
      const tokens = new Set(list.map((s) => s.token));
      for (const r of db.prepare('SELECT id, share FROM vault_items').all()) if (!tokens.has(r.share)) removeItem(r.id);
      let done = 0;
      for (const [n, share] of list.entries()) {
        try {
          const { files } = await crawl((count) => { vaultScan.files = done + count; }, share);
          // il link puo' essere stato tolto mentre si leggeva
          if (!shareByToken(share.token)) continue;
          const items = organize(files);
          applyShare(share.token, items);
          done += items.length;
        } catch {
          // niente dettagli nei log: conterrebbero nomi di file privati
          vaultScan.error = `Il link ${n + 1} non risponde: controlla che sia corretto e senza password.`;
        }
      }
      vaultScan.files = done;
    } while (scanAgain);
    vaultScan.finishedAt = Date.now();
  } finally {
    vaultScan.running = false;
  }
}

// ---------------------------------------------------------------- miniature

const FFMPEG = process.env.FFMPEG_PATH || 'ffmpeg';
let thumbSlots = 2;
const thumbQueue = [];
const thumbJobs = new Map();
const thumbFailed = new Map();

async function withSlot(fn) {
  if (thumbSlots > 0) thumbSlots--;
  else await new Promise((r) => thumbQueue.push(r));
  try {
    return await fn();
  } finally {
    const next = thumbQueue.shift();
    if (next) next(); else thumbSlots++;
  }
}

function ffmpegFrame(url, out, seek) {
  return new Promise((resolve) => {
    const args = ['-v', 'error', '-user_agent', 'MyVideo/1.0'];
    if (seek) args.push('-ss', String(seek));
    args.push('-i', url, '-frames:v', '1', '-vf', "scale='min(480,iw)':-2", '-q:v', '5', '-f', 'mjpeg', '-y', out);
    const p = spawn(FFMPEG, args, { stdio: 'ignore' });
    const timer = setTimeout(() => p.kill('SIGKILL'), 60000);
    p.on('error', () => { clearTimeout(timer); resolve(false); });
    p.on('close', (code) => {
      clearTimeout(timer);
      let ok = false;
      try { ok = code === 0 && fs.statSync(out).size > 0; } catch { /* nessun fotogramma */ }
      resolve(ok);
    });
  });
}

/** Percorso della miniatura (copertina, immagine ridotta o fotogramma del video); null se non si puo' creare. */
async function thumbnail(item, share) {
  const source = item.cover_path || item.path;
  const file = path.join(thumbDir(), `${item.id}-${crypto.createHash('sha1').update(`${source}|${item.size}`).digest('hex').slice(0, 10)}.jpg`);
  if (fs.existsSync(file)) return file;
  if (!(await ffmpegAvailable()) || Date.now() - (thumbFailed.get(file) || 0) < 10 * 60 * 1000) return null;
  if (!thumbJobs.has(file)) {
    thumbJobs.set(file, withSlot(async () => {
      fs.mkdirSync(thumbDir(), { recursive: true });
      const tmp = file + '.part';
      const url = await downloadUrl(source, false, share);
      const seeks = item.type === 'video' && !item.cover_path ? [60, 5, 0] : [0];
      for (const seek of seeks) {
        if (await ffmpegFrame(url, tmp, seek)) { fs.renameSync(tmp, file); return file; }
      }
      fs.rmSync(tmp, { force: true });
      thumbFailed.set(file, Date.now());
      return null;
    }).finally(() => thumbJobs.delete(file)));
  }
  return thumbJobs.get(file);
}

// ---------------------------------------------------------------- accesso

export const vaultRouter = express.Router();

/** Per chiunque non sia il proprietario la sezione non esiste. */
function requireOwner(req, res, next) {
  if (!isOwner(req.user)) return res.status(404).json({ error: 'Non trovato' });
  next();
}

const unlockToken = (user) => signToken(user, 'vault', '6h', { pv: passwordVersion() });

function requireUnlocked(req, res, next) {
  const v = verifyToken(String(req.headers['x-vault-token'] || ''), 'vault');
  if (!v || v.user.id !== req.user.id || v.claims.pv !== passwordVersion() || !passwordHash()) {
    return res.status(423).json({ error: 'Sezione bloccata' });
  }
  next();
}

/** Immagini, video e sottotitoli: token in query (?t=), per <img>, <video> e VLC. */
function requireMedia(req, res, next) {
  const v = verifyToken(String(req.query.t || ''), 'vmedia');
  if (!v || !isOwner(v.user) || v.claims.pv !== passwordVersion() || !passwordHash()) {
    return res.status(401).json({ error: 'Non autenticato' });
  }
  req.user = v.user;
  next();
}

const mediaToken = (user) => signToken(user, 'vmedia', '12h', { pv: passwordVersion() });

const rawItem = (id) => db.prepare('SELECT * FROM vault_items WHERE id = ?').get(Number(id));

/** Elemento come "file" per seafile.js e media.js (id negativo: non collide con i file del catalogo). */
function asFile(item) {
  const share = item && shareByToken(item.share);
  return share ? { id: -item.id, path: item.path, name: item.name, size: item.size, ext: item.ext, share } : null;
}

const sendErr = (res, e) => { if (!res.headersSent) res.status(e.status || 502).json({ error: e.message }); else res.destroy(); };

/** Carica l'elemento :id in req.item / req.file. */
function withFile(req, res, next) {
  req.item = rawItem(req.params.id);
  req.file = asFile(req.item);
  if (!req.file) return res.status(404).json({ error: 'File non trovato' });
  next();
}

// ---- contenuti (token in query)

vaultRouter.get('/stream/:id', requireMedia, withFile, async (req, res) => {
  try { await streamFile(req, res, req.file); } catch (e) { sendErr(res, e); }
});

vaultRouter.get('/stream/:id/remux', requireMedia, withFile, async (req, res) => {
  try {
    await streamRemux(req, res, req.file, Math.max(0, Number(req.query.audio) || 0), Math.max(0, Number(req.query.start) || 0));
  } catch (e) { sendErr(res, e); }
});

vaultRouter.get('/subfile/:id/:n', requireMedia, withFile, async (req, res) => {
  try {
    const s = await externalSubFile(req.file, Number(req.params.n));
    if (!s) return res.status(404).json({ error: 'Sottotitolo non trovato' });
    res.setHeader('Content-Type', s.ext === 'vtt' ? 'text/vtt' : 'application/x-subrip');
    res.setHeader('Content-Disposition', `inline; filename="${encodeURIComponent(s.name)}"`);
    res.send(s.data);
  } catch (e) { sendErr(res, e); }
});

vaultRouter.get('/thumb/:id', requireMedia, withFile, async (req, res) => {
  try {
    const file = await thumbnail(req.item, req.file.share);
    res.setHeader('Cache-Control', 'private, max-age=3600');
    if (file) return res.type('image/jpeg').send(fs.readFileSync(file));
    // senza ffmpeg: si manda l'immagine originale
    const source = req.item.cover_path || (req.item.type === 'image' ? req.item.path : null);
    if (!source) return res.status(404).json({ error: 'Miniatura non disponibile' });
    await streamFile(req, res, { path: source, ext: source.slice(source.lastIndexOf('.') + 1).toLowerCase() }, req.file.share);
  } catch (e) { sendErr(res, e); }
});

// ---- ingresso

vaultRouter.use(requireAuth, requireOwner);
vaultRouter.use((req, res, next) => { res.setHeader('Cache-Control', 'no-store'); next(); });

vaultRouter.get('/status', (req, res) => res.json({ configured: !!passwordHash() }));

vaultRouter.post('/setup', (req, res) => {
  const password = String(req.body?.password || '');
  if (passwordHash()) return res.status(409).json({ error: 'La password e\' gia\' impostata' });
  if (password.length < 5) return res.status(400).json({ error: 'La password deve avere almeno 5 caratteri' });
  setPassword(password);
  res.json({ vaultToken: unlockToken(req.user) });
});

vaultRouter.post('/unlock', (req, res) => {
  const key = 'vault|' + clientIp(req);
  if (tooMany(key)) return res.status(429).json({ error: 'Troppi tentativi, riprova tra qualche minuto' });
  if (!passwordHash() || !bcrypt.compareSync(String(req.body?.password || ''), passwordHash())) {
    fail(key);
    return res.status(403).json({ error: 'Password errata' });
  }
  succeed(key);
  res.json({ vaultToken: unlockToken(req.user) });
});

// Password dimenticata: con la password dell'account si azzera tutta la sezione (password, link, elenco).
vaultRouter.post('/reset', (req, res) => {
  const key = 'vault-reset|' + clientIp(req);
  if (tooMany(key)) return res.status(429).json({ error: 'Troppi tentativi, riprova tra qualche minuto' });
  if (!bcrypt.compareSync(String(req.body?.accountPassword || ''), req.user.password_hash)) {
    fail(key);
    return res.status(403).json({ error: 'Password dell\'account errata' });
  }
  succeed(key);
  setPassword('');
  setSetting('vault_links', '[]');
  for (const { id } of db.prepare('SELECT id FROM vault_items').all()) removeItem(id);
  res.json({ ok: true });
});

// ---- catalogo (sezione sbloccata)

vaultRouter.use(requireUnlocked);

const ITEMS_SQL = `SELECT i.*, p.position, p.duration, p.completed, p.updated_at AS seen_at
  FROM vault_items i LEFT JOIN vault_progress p ON p.item_id = i.id`;

const byName = (a, b) => a.name.localeCompare(b.name, 'it', { numeric: true });
const folderKey = (item) => sha(`${item.share}|${item.dir}`).slice(0, 16);

/** Nome della cartella di un elemento; le radici di piu' link si distinguono per numero. */
function namer() {
  const tokens = shares().map((s) => s.token);
  return (item) => folderName(item.dir, tokens.length > 1 ? `Raccolta ${tokens.indexOf(item.share) + 1}` : 'Raccolta');
}

function card(item, t) {
  return {
    id: item.id,
    type: item.type,
    name: displayName(item.name),
    thumb: `/api/vault/thumb/${item.id}?t=${t}`,
    url: item.type === 'image' ? `/api/vault/stream/${item.id}?t=${t}` : null,
    position: item.position || 0,
    percent: item.duration > 0 ? Math.min(100, Math.round((item.position / item.duration) * 100)) : 0,
    completed: !!item.completed,
  };
}

function folders(items) {
  const name = namer();
  const map = new Map();
  for (const i of items) {
    const key = folderKey(i);
    if (!map.has(key)) map.set(key, { key, name: name(i), items: [] });
    map.get(key).items.push(i);
  }
  for (const f of map.values()) f.items.sort((a, b) => (a.type === b.type ? byName(a, b) : a.type === 'video' ? -1 : 1));
  return [...map.values()].sort(byName);
}

const ROW_LIMIT = 30;

vaultRouter.get('/home', (req, res) => {
  const t = mediaToken(req.user);
  const items = db.prepare(ITEMS_SQL).all();
  const rows = [];

  const cont = items.filter((i) => i.type === 'video' && !i.completed && i.position >= 15).sort((a, b) => b.seen_at - a.seen_at).slice(0, 20);
  if (cont.length) rows.push({ id: 'continue', title: 'Continua a guardare', items: cont.map((i) => card(i, t)) });

  // "di recente" solo se ci sono stati arrivi dopo la prima scansione
  const newest = items.reduce((m, i) => Math.max(m, i.added_at), 0);
  if (items.some((i) => newest - i.added_at > 60000)) {
    const recent = [...items].sort((a, b) => b.added_at - a.added_at || b.id - a.id).slice(0, 20);
    rows.push({ id: 'recent', title: 'Aggiunti di recente', items: recent.map((i) => card(i, t)) });
  }

  for (const f of folders(items)) {
    rows.push({ id: f.key, title: f.name, folder: f.key, total: f.items.length, items: f.items.slice(0, ROW_LIMIT).map((i) => card(i, t)) });
  }

  // in evidenza: un video, stabile durante il giorno
  const videos = items.filter((i) => i.type === 'video');
  const pick = videos.length ? videos[Math.floor(Date.now() / 86400000) % videos.length] : null;
  res.json({
    hero: pick ? { ...card(pick, t), folder: namer()(pick) } : null,
    rows,
    links: getLinks().length,
    counts: { videos: videos.length, images: items.length - videos.length },
    scan: vaultScan,
  });
});

vaultRouter.get('/folder/:key', (req, res) => {
  const f = folders(db.prepare(ITEMS_SQL).all()).find((x) => x.key === req.params.key);
  if (!f) return res.status(404).json({ error: 'Cartella non trovata' });
  const t = mediaToken(req.user);
  res.json({ title: f.name, items: f.items.map((i) => card(i, t)) });
});

// ricerca in POST: il testo cercato non finisce nei log degli indirizzi
vaultRouter.post('/search', (req, res) => {
  const q = String(req.body?.q || '').trim().toLowerCase();
  if (!q) return res.json({ items: [] });
  const name = namer();
  const t = mediaToken(req.user);
  const found = db.prepare(ITEMS_SQL).all().filter((i) => `${name(i)} ${displayName(i.name)}`.toLowerCase().includes(q)).sort(byName).slice(0, 500);
  res.json({ items: found.map((i) => card(i, t)) });
});

vaultRouter.get('/play/:id', withFile, (req, res) => {
  const item = req.item;
  if (item.type !== 'video') return res.status(404).json({ error: 'File non trovato' });
  const siblings = db.prepare("SELECT id, name FROM vault_items WHERE share = ? AND dir = ? AND type = 'video'").all(item.share, item.dir).sort(byName);
  const i = siblings.findIndex((s) => s.id === item.id);
  const p = db.prepare('SELECT position, completed FROM vault_progress WHERE item_id = ?').get(item.id);
  const folder = namer()(item);
  const several = siblings.length > 1;
  res.json({
    fileId: item.id, titleId: 0, ext: item.ext, name: item.name, kind: 'vault',
    title: several ? `${folder} ${displayName(item.name)}` : displayName(item.name),
    streamPath: `/api/vault/stream/${item.id}?t=${mediaToken(req.user)}`,
    position: p && !p.completed ? p.position : 0,
    nextFileId: siblings[i + 1]?.id ?? null,
    prevFileId: siblings[i - 1]?.id ?? null,
    seriesTitle: several ? folder : null,
    episodes: several ? siblings.slice(0, 600).map((s, n) => ({ id: s.id, season: 1, episode: n + 1, title: displayName(s.name), seasonName: folder })) : [],
  });
});

vaultRouter.get('/tracks/:id', withFile, async (req, res) => {
  try {
    const tr = await tracks(req.file, { probeFile: req.query.probe !== '0' });
    const t = mediaToken(req.user);
    tr.subtitles = tr.subtitles.map((s) => (s.external ? { ...s, url: `/api/vault/subfile/${req.item.id}/${s.key.slice(1)}?t=${t}` } : s));
    res.json(tr);
  } catch (e) { sendErr(res, e); }
});

vaultRouter.get('/subtitles/:id/:key', withFile, async (req, res) => {
  const job = subtitleCues(req.file, String(req.params.key));
  job.catch(() => {});
  const timer = new Promise((r) => setTimeout(r, 20000, null));
  try {
    const cues = await Promise.race([job, timer]);
    if (cues === null) return res.status(202).json({ pending: true });
    res.json({ cues });
  } catch (e) { sendErr(res, e); }
});

vaultRouter.get('/remux/:id', withFile, async (req, res) => {
  const audio = Math.max(0, Number(req.query.audio) || 0);
  try {
    const offset = await keyframeAt(req.file, Math.max(0, Number(req.query.start) || 0));
    res.json({ url: `/api/vault/stream/${req.item.id}/remux?audio=${audio}&start=${offset.toFixed(3)}&t=${mediaToken(req.user)}`, offset });
  } catch (e) { sendErr(res, e); }
});

vaultRouter.post('/progress', (req, res) => {
  const id = Number(req.body?.fileId);
  const position = Math.max(0, Number(req.body?.position) || 0);
  const duration = Math.max(0, Number(req.body?.duration) || 0);
  if (!rawItem(id)) return res.status(404).json({ error: 'File non trovato' });
  const completed = duration > 0 && (position / duration > 0.92 || duration - position < 90 && position / duration > 0.5) ? 1 : 0;
  db.prepare(`INSERT INTO vault_progress(item_id,position,duration,completed,updated_at) VALUES(?,?,?,?,?)
    ON CONFLICT(item_id) DO UPDATE SET position=excluded.position, duration=CASE WHEN excluded.duration>0 THEN excluded.duration ELSE vault_progress.duration END,
    completed=excluded.completed, updated_at=excluded.updated_at`).run(id, position, duration, completed, Date.now());
  res.json({ ok: true, completed: !!completed });
});

// ---- impostazioni della sezione

vaultRouter.get('/settings', (req, res) => res.json({ links: getLinks(), scan: vaultScan }));

vaultRouter.put('/links', (req, res) => {
  const links = (Array.isArray(req.body?.links) ? req.body.links : []).map((l) => String(l).trim()).filter(Boolean);
  const bad = links.findIndex((l) => !parseShare(l));
  if (bad >= 0) return res.status(400).json({ error: `Riga ${bad + 1}: serve un link di condivisione Seafile (https://…/d/…/)` });
  if (links.length > 20) return res.status(400).json({ error: 'Al massimo 20 link' });
  setSetting('vault_links', JSON.stringify([...new Set(links)]));
  runVaultScan();
  res.json({ ok: true, links: getLinks() });
});

vaultRouter.post('/scan', (req, res) => {
  runVaultScan();
  res.json({ started: true });
});

vaultRouter.put('/password', (req, res) => {
  const password = String(req.body?.password || '');
  if (password.length < 5) return res.status(400).json({ error: 'La password deve avere almeno 5 caratteri' });
  setPassword(password);
  res.json({ vaultToken: unlockToken(req.user) });
});
