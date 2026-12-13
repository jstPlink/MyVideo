import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { organize, displayName, folderName } from '../src/vault-library.js';

test('organize: copertine e immagini', () => {
  const out = organize(['/a/Uno.mp4', '/a/Uno.jpg', '/a/Due.mkv', '/a/folder.png', '/a/foto.webp', '/a/note.txt', '/b/x.jpg']
    .map((p) => ({ path: p, size: 1 })));
  const by = Object.fromEntries(out.map((i) => [i.path, i]));
  assert.deepEqual(Object.keys(by).sort(), ['/a/Due.mkv', '/a/Uno.mp4', '/a/foto.webp', '/b/x.jpg']);
  assert.equal(by['/a/Uno.mp4'].coverPath, '/a/Uno.jpg');
  assert.equal(by['/a/Due.mkv'].coverPath, '/a/folder.png');
  assert.equal(by['/a/foto.webp'].type, 'image');
});

test('nomi di file e cartelle', () => {
  assert.equal(displayName('il_mio.video.mp4'), 'il mio video');
  assert.equal(folderName('/a/b', 'Raccolta'), 'a / b');
  assert.equal(folderName('/', 'Raccolta'), 'Raccolta');
});

const listen = (server) => new Promise((r) => server.listen(0, '127.0.0.1', () => r(server.address().port)));

test('sezione privata: solo il proprietario, con password', async (t) => {
  // Seafile finto: una condivisione con un video, un'immagine e un file da ignorare
  const seafile = http.createServer((req, res) => {
    res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify({ dirent_list: ['/Uno.mp4', '/foto.jpg', '/note.txt'].map((p) => ({ is_dir: false, file_path: p, size: 10 })) }));
  });
  const sfPort = await listen(seafile);
  const probe = http.createServer();
  const port = await listen(probe);
  probe.close();
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mv-vault-'));
  const child = spawn(process.execPath, [fileURLToPath(new URL('../src/index.js', import.meta.url))], {
    env: { ...process.env, PORT: String(port), DATA_DIR: dataDir, SEAFILE_URL: '', REGISTRATION: 'open', VAULT_OWNER_EMAIL: 'owner@example.test', FFMPEG_PATH: 'nessuno' },
    stdio: 'ignore',
  });
  t.after(async () => {
    const closed = new Promise((r) => child.once('close', r));
    child.kill();
    await closed;
    seafile.close();
    fs.rmSync(dataDir, { recursive: true, force: true });
  });

  const base = `http://127.0.0.1:${port}/api`;
  const call = async (url, { token, vault, body, method } = {}) => {
    const r = await fetch(base + url, {
      method: method || (body ? 'POST' : 'GET'),
      headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}), ...(vault ? { 'x-vault-token': vault } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    return { status: r.status, body: await r.json().catch(() => null) };
  };
  for (let i = 0; i < 100; i++) {
    try { await fetch(base + '/status'); break; } catch { await new Promise((r) => setTimeout(r, 100)); }
  }

  const register = async (email) => (await call('/auth/register', { body: { email, password: 'password-di-prova' } })).body.token;
  const other = await register('altro@example.test'); // primo utente: amministratore
  const owner = await register('owner@example.test');

  // nemmeno l'amministratore vede la sezione
  assert.equal((await call('/vault/status', { token: other })).status, 404);
  assert.equal((await call('/vault/setup', { token: other, body: { password: 'abcdef' } })).status, 404);

  assert.deepEqual((await call('/vault/status', { token: owner })).body, { configured: false });
  const vault = (await call('/vault/setup', { token: owner, body: { password: 'segreta1' } })).body.vaultToken;
  assert.equal((await call('/vault/home', { token: owner })).status, 423);
  assert.equal((await call('/vault/unlock', { token: owner, body: { password: 'sbagliata' } })).status, 403);

  const link = `http://127.0.0.1:${sfPort}/d/abc123/`;
  assert.equal((await call('/vault/links', { token: owner, vault, method: 'PUT', body: { links: ['non un link'] } })).status, 400);
  assert.equal((await call('/vault/links', { token: owner, vault, method: 'PUT', body: { links: [link] } })).status, 200);

  let home;
  for (let i = 0; i < 100; i++) {
    home = (await call('/vault/home', { token: owner, vault })).body;
    if (!home.scan.running) break;
    await new Promise((r) => setTimeout(r, 100));
  }
  assert.deepEqual(home.counts, { videos: 1, images: 1 });
  assert.equal(home.hero.name, 'Uno');
  const id = home.hero.id;

  const play = (await call(`/vault/play/${id}`, { token: owner, vault })).body;
  assert.match(play.streamPath, /^\/api\/vault\/stream\/\d+\?t=/);
  assert.equal((await call(`/vault/stream/${id}?t=${owner}`)).status, 401);

  // nulla compare nel catalogo principale
  assert.equal((await call('/home', { token: owner })).body.empty, true);
  assert.deepEqual((await call('/titles?q=Uno', { token: owner })).body.items, []);

  await call('/vault/progress', { token: owner, vault, body: { fileId: id, position: 100, duration: 1000 } });
  const after = (await call('/vault/home', { token: owner, vault })).body;
  assert.equal(after.rows[0].id, 'continue');

  // cambiando password le chiavi gia' emesse non valgono piu'
  await call('/vault/password', { token: owner, vault, method: 'PUT', body: { password: 'nuova-segreta' } });
  assert.equal((await call('/vault/home', { token: owner, vault })).status, 423);
});
