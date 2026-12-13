// Tracce audio e sottotitoli: lettura con ffprobe, sottotitoli (interni ed esterni) convertiti
// in un elenco di battute per il lettore web, flusso "remux" con una traccia audio a scelta.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { config } from './config.js';
import { db } from './db.js';
import { downloadUrl, listDir } from './seafile.js';
import { isVideo } from './parser.js';

const UA = 'MyVideo/1.0';
const FFMPEG = process.env.FFMPEG_PATH || 'ffmpeg';
const FFPROBE = process.env.FFPROBE_PATH || 'ffprobe';

// ---------------------------------------------------------------- lingue

const LANG_NAMES = {
  ita: 'Italiano', eng: 'Inglese', jpn: 'Giapponese', spa: 'Spagnolo', fra: 'Francese', deu: 'Tedesco',
  por: 'Portoghese', rus: 'Russo', zho: 'Cinese', kor: 'Coreano', ara: 'Arabo', nld: 'Olandese',
  pol: 'Polacco', swe: 'Svedese', tur: 'Turco', hin: 'Hindi', ell: 'Greco', heb: 'Ebraico', ces: 'Ceco',
  hun: 'Ungherese', dan: 'Danese', fin: 'Finlandese', nor: 'Norvegese', ron: 'Rumeno', ukr: 'Ucraino',
  tha: 'Thailandese', vie: 'Vietnamita', ind: 'Indonesiano', cat: 'Catalano', hrv: 'Croato', srp: 'Serbo',
  bul: 'Bulgaro', slk: 'Slovacco', slv: 'Sloveno', lat: 'Latino',
};
// sinonimi: codici a 2 lettere, codici bibliografici, nomi in inglese e in italiano
const LANG_ALIAS = {
  it: 'ita', en: 'eng', ja: 'jpn', jp: 'jpn', es: 'spa', fr: 'fra', fre: 'fra', de: 'deu', ger: 'deu',
  pt: 'por', ru: 'rus', zh: 'zho', chi: 'zho', ko: 'kor', ar: 'ara', nl: 'nld', dut: 'nld', pl: 'pol',
  sv: 'swe', tr: 'tur', hi: 'hin', el: 'ell', gre: 'ell', he: 'heb', cs: 'ces', cze: 'ces', hu: 'hun',
  da: 'dan', fi: 'fin', no: 'nor', nb: 'nor', ro: 'ron', rum: 'ron', uk: 'ukr', th: 'tha', vi: 'vie',
  id: 'ind', ca: 'cat', hr: 'hrv', sr: 'srp', bg: 'bul', sk: 'slk', sl: 'slv', la: 'lat',
  italian: 'ita', italiano: 'ita', english: 'eng', inglese: 'eng', japanese: 'jpn', giapponese: 'jpn',
  spanish: 'spa', spagnolo: 'spa', french: 'fra', francese: 'fra', german: 'deu', tedesco: 'deu',
  portuguese: 'por', russian: 'rus', chinese: 'zho', korean: 'kor',
};

/** Normalizza un codice o nome di lingua in ISO 639-2 (es. "it", "Italian" -> "ita"); null se sconosciuta. */
export function normLang(s) {
  if (!s) return null;
  const k = String(s).trim().toLowerCase();
  if (!k || k === 'und' || k === 'unk') return null;
  if (LANG_NAMES[k]) return k;
  return LANG_ALIAS[k] || null;
}

export const langName = (code) => (code && LANG_NAMES[code]) || null;

const CHANNELS = { 1: 'Mono', 2: 'Stereo', 6: '5.1', 7: '6.1', 8: '7.1' };

/** Etichetta mostrata nel menu: lingua (o titolo della traccia) + dettagli. */
export function trackLabel(t, n, kind) {
  const name = langName(t.lang);
  const title = (t.title || '').trim();
  let label = name || title || `${kind === 'audio' ? 'Audio' : 'Sottotitoli'} ${n + 1}`;
  const extra = [];
  if (name && title && !title.toLowerCase().includes(name.toLowerCase()) && normLang(title) !== t.lang) extra.push(title);
  if (kind === 'audio' && CHANNELS[t.channels] && CHANNELS[t.channels] !== 'Stereo' && CHANNELS[t.channels] !== 'Mono') extra.push(CHANNELS[t.channels]);
  if (kind === 'sub' && t.forced) extra.push('forzati');
  if (kind === 'sub' && t.sdh) extra.push('CC');
  if (extra.length) label += ` (${extra.join(', ')})`;
  return label;
}

// ---------------------------------------------------------------- ffmpeg

let available = null;
/** true se ffmpeg e ffprobe sono installati (controllato una volta). */
export function ffmpegAvailable() {
  if (!available) {
    available = Promise.all([FFMPEG, FFPROBE].map((bin) => new Promise((resolve) => {
      try {
        const p = spawn(bin, ['-version'], { stdio: 'ignore' });
        p.on('error', () => resolve(false));
        p.on('close', (code) => resolve(code === 0));
      } catch { resolve(false); }
    }))).then((r) => r.every(Boolean));
  }
  return available;
}

function run(bin, args, timeoutMs, input) {
  return new Promise((resolve, reject) => {
    const p = spawn(bin, args, { stdio: [input ? 'pipe' : 'ignore', 'pipe', 'pipe'] });
    const out = [];
    let err = '';
    const timer = setTimeout(() => { p.kill('SIGKILL'); reject(new Error(`${path.basename(bin)}: tempo scaduto`)); }, timeoutMs);
    p.stdout.on('data', (d) => out.push(d));
    p.stderr.on('data', (d) => { if (err.length < 4000) err += d; });
    p.on('error', (e) => { clearTimeout(timer); reject(e); });
    p.on('close', (code) => {
      clearTimeout(timer);
      if (code === 0) resolve(Buffer.concat(out));
      else reject(new Error(`${path.basename(bin)} (${code}): ${err.trim().split('\n').pop() || 'errore'}`));
    });
    if (input) p.stdin.end(input);
  });
}

const HTTP_IN = ['-user_agent', UA, '-reconnect', '1', '-reconnect_streamed', '1', '-reconnect_delay_max', '5'];

// ---------------------------------------------------------------- ffprobe

const TEXT_SUBS = new Set(['subrip', 'srt', 'ass', 'ssa', 'webvtt', 'mov_text', 'text', 'microdvd']);
/** Video che si possono rimpacchettare in MP4 senza ricodifica (il browser li decodifica). */
const REMUX_VIDEO = new Set(['h264', 'hevc', 'vp9', 'av1']);
/** Audio che i browser decodificano: con altri codec (AC3, DTS, ...) serve il remux. */
export const BROWSER_AUDIO = new Set(['aac', 'mp3', 'opus', 'vorbis', 'flac']);

/** Converte l'output JSON di ffprobe nel formato usato dall'app. */
export function parseProbe(j) {
  const streams = j.streams || [];
  const video = streams.find((s) => s.codec_type === 'video' && !s.disposition?.attached_pic);
  const tag = (s, k) => s.tags?.[k] ?? s.tags?.[k.toUpperCase()] ?? null;
  const audio = streams.filter((s) => s.codec_type === 'audio').map((s, i) => ({
    index: i, codec: s.codec_name || '', channels: s.channels || 0,
    lang: normLang(tag(s, 'language')), title: tag(s, 'title') || '',
    default: !!s.disposition?.default,
  }));
  const subs = streams.filter((s) => s.codec_type === 'subtitle').map((s, i) => {
    const title = tag(s, 'title') || '';
    return {
      index: i, codec: s.codec_name || '', lang: normLang(tag(s, 'language')), title,
      default: !!s.disposition?.default,
      forced: !!s.disposition?.forced || /forced|forzat/i.test(title),
      sdh: !!s.disposition?.hearing_impaired || /\bsdh\b|\bcc\b|non udenti/i.test(title),
      text: TEXT_SUBS.has(s.codec_name),
    };
  });
  return {
    duration: Number(j.format?.duration) || Number(video?.duration) || 0,
    startTime: Number(j.format?.start_time) || 0,
    videoCodec: video?.codec_name || null,
    audio, subs,
  };
}

const inflight = new Map();
function once(key, fn) {
  if (inflight.has(key)) return inflight.get(key);
  const p = fn().finally(() => inflight.delete(key));
  inflight.set(key, p);
  return p;
}

/** Informazioni sulle tracce del file (cache nel database). null se ffprobe non e' disponibile. */
export async function probe(file) {
  const row = db.prepare('SELECT size, data FROM media_info WHERE file_id = ?').get(file.id);
  if (row && row.size === file.size) return JSON.parse(row.data);
  if (!(await ffmpegAvailable())) return null;
  return once('probe:' + file.id, async () => {
    const url = await downloadUrl(file.path, false, file.share);
    const out = await run(FFPROBE, ['-v', 'error', ...HTTP_IN.slice(0, 2), '-show_streams', '-show_format', '-of', 'json', url], 90000);
    const info = parseProbe(JSON.parse(out.toString('utf8')));
    db.prepare(`INSERT INTO media_info(file_id,size,data,updated_at) VALUES(?,?,?,?)
      ON CONFLICT(file_id) DO UPDATE SET size=excluded.size, data=excluded.data, updated_at=excluded.updated_at`)
      .run(file.id, file.size, JSON.stringify(info), Date.now());
    return info;
  });
}

// ---------------------------------------------------------------- sottotitoli esterni

const SUB_EXT = new Set(['srt', 'vtt', 'ass', 'ssa']);
const extOf = (n) => (n.includes('.') ? n.slice(n.lastIndexOf('.') + 1).toLowerCase() : '');
const stemOf = (n) => (n.includes('.') ? n.slice(0, n.lastIndexOf('.')) : n);

/**
 * Sceglie, tra i file della cartella, i sottotitoli del video: stesso nome del video
 * (es. "Film.srt", "Film.ita.srt", "Film.en.forced.srt") oppure, se nella cartella c'e' un solo video, tutti.
 */
export function matchExternalSubs(videoName, names) {
  const base = stemOf(videoName).toLowerCase();
  const videos = names.filter((n) => isVideo(n));
  const out = [];
  for (const n of names) {
    if (!SUB_EXT.has(extOf(n))) continue;
    const stem = stemOf(n);
    const low = stem.toLowerCase();
    let rest;
    if (low === base || low.startsWith(base + '.') || low.startsWith(base + '_') || low.startsWith(base + ' ') || low.startsWith(base + '-')) rest = stem.slice(base.length);
    else if (videos.length === 1) rest = stem;
    else continue;
    const tokens = rest.split(/[.\s_\-[\]()]+/).filter(Boolean);
    let lang = null;
    for (const t of tokens.reverse()) { lang = normLang(t); if (lang) break; }
    const forced = tokens.some((t) => /^(forced|forzati?)$/i.test(t));
    const sdh = tokens.some((t) => /^(sdh|cc|hi)$/i.test(t));
    out.push({ name: n, ext: extOf(n), lang, forced, sdh, title: lang ? '' : stem });
  }
  return out.sort((a, b) => a.name.localeCompare(b.name));
}

const dirCache = new Map(); // cartella -> { at, names }
async function dirNames(dir, share) {
  const key = (share?.token || '') + '|' + dir;
  const hit = dirCache.get(key);
  if (hit && Date.now() - hit.at < 10 * 60 * 1000) return hit.names;
  const list = await listDir(dir, share);
  const names = list.filter((e) => !e.is_dir).map((e) => e.file_name || e.name || path.posix.basename(e.file_path || ''));
  dirCache.set(key, { at: Date.now(), names });
  return names;
}

/** Sottotitoli esterni accanto al video (file .srt/.vtt/.ass nella stessa cartella di Seafile). */
export async function externalSubs(file) {
  const dir = path.posix.dirname(file.path);
  const names = await dirNames(dir.endsWith('/') ? dir : dir + '/', file.share);
  return matchExternalSubs(file.name, names).map((s) => ({ ...s, path: path.posix.join(dir, s.name) }));
}

// ---------------------------------------------------------------- parsing dei sottotitoli

function timeOf(s) {
  const m = String(s).trim().match(/^(?:(\d+):)?(\d{1,2}):(\d{1,2})[.,](\d{1,3})$/);
  if (!m) return NaN;
  return (Number(m[1] || 0) * 3600) + Number(m[2]) * 60 + Number(m[3]) + Number(m[4].padEnd(3, '0')) / 1000;
}

/** Tiene solo corsivo/grassetto/sottolineato, toglie gli altri tag (font, posizioni, ...). */
export function cleanCueText(t) {
  return t
    .replace(/\{\\[^}]*\}/g, '') // override ASS dentro gli SRT
    .replace(/<(\/?)([ibu])(?:\s[^>]*)?>/gi, (_, c, tag) => `\u0001${c}${tag.toLowerCase()}\u0002`)
    .replace(/<[^>]*>/g, '')
    .replace(/\u0001/g, '<').replace(/\u0002/g, '>')
    .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '‹').replace(/&gt;/g, '›')
    .split('\n').map((l) => l.trim()).filter(Boolean).join('\n');
}

/** SRT e WebVTT -> [{ s, e, t }] (secondi, testo). */
export function parseSrt(text) {
  const blocks = text.replace(/^﻿/, '').replace(/\r\n?/g, '\n').split(/\n\s*\n/);
  const cues = [];
  for (const b of blocks) {
    const lines = b.split('\n');
    const i = lines.findIndex((l) => l.includes('-->'));
    if (i < 0) continue;
    const [a, rest] = lines[i].split('-->');
    const s = timeOf(a);
    const e = timeOf(String(rest).trim().split(/\s+/)[0]);
    const t = cleanCueText(lines.slice(i + 1).join('\n'));
    if (Number.isFinite(s) && Number.isFinite(e) && t) cues.push({ s, e: Math.max(e, s + 0.1), t });
  }
  return cues.sort((x, y) => x.s - y.s);
}
export const parseVtt = parseSrt;

/** ASS/SSA -> [{ s, e, t }]. */
export function parseAss(text) {
  const cues = [];
  let fields = null;
  for (const raw of text.replace(/^﻿/, '').split(/\r?\n/)) {
    const line = raw.trim();
    if (/^Format:/i.test(line) && fields === null && /Start/i.test(line) && /Text/i.test(line)) {
      fields = line.slice(7).split(',').map((f) => f.trim().toLowerCase());
      continue;
    }
    if (!/^Dialogue:/i.test(line)) continue;
    const f = fields || ['layer', 'start', 'end', 'style', 'name', 'marginl', 'marginr', 'marginv', 'effect', 'text'];
    const parts = line.slice(9).split(',');
    const textAt = f.indexOf('text');
    const vals = parts.slice(0, textAt).concat(parts.slice(textAt).join(','));
    const s = timeOf(vals[f.indexOf('start')]);
    const e = timeOf(vals[f.indexOf('end')]);
    let t = vals[textAt] || '';
    t = t.replace(/\{\\i1\}/g, '<i>').replace(/\{\\i0?\}/g, '</i>').replace(/\{[^}]*\}/g, '').replace(/\\[Nn]/g, '\n').replace(/\\h/g, ' ');
    t = cleanCueText(t);
    if (Number.isFinite(s) && Number.isFinite(e) && t) cues.push({ s, e, t });
  }
  return cues.sort((x, y) => x.s - y.s);
}

/** Testo di un file di sottotitoli: UTF-8 se valido, altrimenti Windows-1252 (tipico degli SRT italiani). */
export function decodeSubtitle(buf) {
  if (buf[0] === 0xff && buf[1] === 0xfe) return new TextDecoder('utf-16le').decode(buf);
  if (buf[0] === 0xfe && buf[1] === 0xff) return new TextDecoder('utf-16be').decode(buf);
  try { return new TextDecoder('utf-8', { fatal: true }).decode(buf); } catch { return new TextDecoder('windows-1252').decode(buf); }
}

const parseByExt = (ext, text) => (ext === 'ass' || ext === 'ssa' ? parseAss(text) : parseSrt(text));

async function fetchBytes(filePath, share) {
  for (let attempt = 0; attempt < 2; attempt++) {
    const r = await fetch(await downloadUrl(filePath, attempt > 0, share), { headers: { 'user-agent': UA } });
    if (r.ok) return Buffer.from(await r.arrayBuffer());
  }
  throw new Error('Impossibile scaricare i sottotitoli');
}

/** Contenuto grezzo di un sottotitolo esterno (per l'app Android, che lo passa a VLC). */
export async function externalSubFile(file, n) {
  const sub = (await externalSubs(file))[n];
  if (!sub) return null;
  return { ...sub, data: await fetchBytes(sub.path, file.share) };
}

// ---------------------------------------------------------------- elenco tracce

/** Etichette uguali (es. due tracce "Italiano") diventano "Italiano", "Italiano 2", ... */
export function uniqueLabels(list) {
  const seen = new Map();
  for (const t of list) {
    const n = (seen.get(t.label) || 0) + 1;
    seen.set(t.label, n);
    if (n > 1) t.label = `${t.label} ${n}`;
  }
  return list;
}

/**
 * Tracce del file per il menu "Audio e sottotitoli".
 * Chiavi dei sottotitoli: "e<N>" = N-esima traccia interna, "x<N>" = N-esimo file esterno.
 */
export async function tracks(file, { probeFile = true } = {}) {
  const [info, ext] = await Promise.all([
    probeFile ? probe(file).catch(() => null) : Promise.resolve(null),
    externalSubs(file).catch(() => []),
  ]);
  const audio = (info?.audio || []).map((a, n) => ({
    index: a.index, lang: a.lang, label: trackLabel(a, n, 'audio'), codec: a.codec, default: a.default,
  }));
  const subtitles = [
    ...(info?.subs || []).filter((s) => s.text).map((s, n) => ({
      key: 'e' + s.index, lang: s.lang, label: trackLabel(s, n, 'sub'), forced: s.forced, default: s.default, external: false,
    })),
    ...ext.map((s, n) => ({
      key: 'x' + n, lang: s.lang, label: trackLabel(s, (info?.subs?.length || 0) + n, 'sub'), forced: s.forced, default: false, external: true,
    })),
  ];
  uniqueLabels(audio);
  uniqueLabels(subtitles);
  return {
    ffmpeg: await ffmpegAvailable(),
    probed: !!info,
    duration: info?.duration || 0,
    videoCodec: info?.videoCodec || null,
    remux: !!info && REMUX_VIDEO.has(info.videoCodec) && (info.audio.length > 0),
    audio, subtitles,
    // tracce immagine (PGS, VobSub): solo il lettore dell'app Android le mostra
    imageSubs: (info?.subs || []).filter((s) => !s.text).length,
  };
}

// ---------------------------------------------------------------- battute dei sottotitoli

const subsDir = () => path.join(config.dataDir, 'subs');

/** Battute di un sottotitolo ({ s, e, t } in secondi), con cache su disco in DATA_DIR/subs. */
export async function subtitleCues(file, key) {
  const m = /^([ex])(\d+)$/.exec(key || '');
  if (!m) throw Object.assign(new Error('Sottotitolo non valido'), { status: 400 });
  const n = Number(m[2]);
  const cacheFile = path.join(subsDir(), `${file.id}-${file.size || 0}-${key}.json`);
  try { return JSON.parse(fs.readFileSync(cacheFile, 'utf8')); } catch { /* da creare */ }
  const failed = subFailures.get(cacheFile);
  if (failed && Date.now() - failed.at < 5 * 60 * 1000) throw failed.error;
  return once('sub:' + cacheFile, () => extractCues(file, m[1], n, cacheFile).catch((e) => {
    subFailures.set(cacheFile, { at: Date.now(), error: e });
    throw e;
  }));
}

const subFailures = new Map(); // errori recenti: non si ritenta subito un'estrazione fallita

async function extractCues(file, kind, n, cacheFile) {
  let cues;
  if (kind === 'x') {
    const sub = (await externalSubs(file))[n];
    if (!sub) throw Object.assign(new Error('Sottotitolo non trovato'), { status: 404 });
    cues = parseByExt(sub.ext, decodeSubtitle(await fetchBytes(sub.path, file.share)));
  } else {
    if (!(await ffmpegAvailable())) throw Object.assign(new Error('ffmpeg non disponibile sul server'), { status: 501 });
    const url = await downloadUrl(file.path, false, file.share);
    // legge tutto il file (i sottotitoli sono sparsi nel video): puo' richiedere un po' la prima volta
    const out = await run(FFMPEG, ['-v', 'error', ...HTTP_IN, '-i', url, '-map', `0:s:${n}`, '-c:s', 'srt', '-f', 'srt', 'pipe:1'], 30 * 60 * 1000);
    cues = parseSrt(out.toString('utf8'));
  }
  fs.mkdirSync(subsDir(), { recursive: true });
  fs.writeFileSync(cacheFile, JSON.stringify(cues));
  return cues;
}

// ---------------------------------------------------------------- remux con traccia audio a scelta

/**
 * Fotogramma chiave da cui partira' ffmpeg per un avvio a `t` secondi: il flusso rimpacchettato
 * inizia esattamente li', cosi' il lettore conosce lo scostamento tra il suo tempo e quello del film.
 */
export async function keyframeAt(file, t) {
  if (t < 1) return 0;
  const info = await probe(file);
  const start = info?.startTime || 0;
  try {
    const url = await downloadUrl(file.path, false, file.share);
    const out = await run(FFPROBE, ['-v', 'error', ...HTTP_IN.slice(0, 2), '-select_streams', 'v:0', '-read_intervals', `${(t + start).toFixed(3)}%+#1`,
      '-show_entries', 'packet=pts_time,flags', '-of', 'csv=p=0', url], 30000);
    for (const line of out.toString('utf8').split('\n')) {
      const [pts, flags] = line.trim().split(',');
      if (flags?.startsWith('K') && Number.isFinite(Number(pts))) return Math.max(0, Number(pts) - start);
    }
  } catch { /* usa t */ }
  return t;
}

/** Invia il video rimpacchettato in MP4 frammentato (video copiato, audio scelto in AAC). */
export async function streamRemux(req, res, file, audioIndex, start) {
  const info = await probe(file);
  if (!info) { res.status(501).json({ error: 'ffmpeg non disponibile sul server' }); return; }
  const a = info.audio[audioIndex];
  if (!a) { res.status(404).json({ error: 'Traccia audio non trovata' }); return; }
  const url = await downloadUrl(file.path, false, file.share);
  const args = ['-v', 'error', ...HTTP_IN];
  if (start > 0) args.push('-ss', start.toFixed(3));
  args.push('-i', url, '-map', '0:v:0', '-map', `0:a:${audioIndex}`, '-c:v', 'copy');
  if (info.videoCodec === 'hevc') args.push('-tag:v', 'hvc1');
  if (a.codec === 'aac' || a.codec === 'mp3') args.push('-c:a', 'copy');
  else args.push('-c:a', 'aac', '-ac', '2', '-b:a', '192k');
  args.push('-sn', '-dn', '-map_metadata', '-1', '-f', 'mp4', '-movflags', 'frag_keyframe+empty_moov+default_base_moof', 'pipe:1');

  const p = spawn(FFMPEG, args, { stdio: ['ignore', 'pipe', 'ignore'] });
  const stop = () => { if (p.exitCode === null) p.kill('SIGKILL'); };
  res.on('close', stop);
  p.on('error', () => { if (!res.headersSent) res.status(500).json({ error: 'ffmpeg non avviabile' }); else res.destroy(); });
  res.status(200);
  res.setHeader('Content-Type', 'video/mp4');
  res.setHeader('Cache-Control', 'no-store');
  p.stdout.pipe(res);
  p.on('close', () => res.end());
}
