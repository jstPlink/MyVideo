// Modalita' offline (app Android): video scaricati nella memoria dell'app, coda di download e stato.
import { registerPlugin } from '@capacitor/core';
import { useSyncExternalStore } from 'react';
import { absolute, api, isNative } from './api';
import type { Tracks } from './tracks';

interface OfflineNative {
  download(o: { key: string; url: string; name: string }): Promise<{ path: string; size: number }>;
  cancel(o: { key: string }): Promise<void>;
  remove(o: { names: string[]; partials?: boolean }): Promise<void>;
  info(): Promise<{ files: { name: string; size: number }[]; dir: string; free: number }>;
  addListener(ev: 'progress', cb: (e: { key: string; got: number; total: number }) => void): Promise<{ remove: () => void }>;
}
const Native = registerPlugin<OfflineNative>('Offline');

export interface OfflineSub { name: string; path: string; label: string }
export interface OfflineItem {
  fileId: number; titleId: number; titleName: string; kind: 'movie' | 'series';
  title: string;               // titolo completo mostrato nel lettore (es. "Serie S1:E2 - Titolo")
  season: number | null; episode: number | null; epTitle: string | null; seasonName: string;
  ext: string; size: number; poster: string | null;
  name: string; path: string; subs: OfflineSub[];
  position: number; duration: number; completed: boolean; addedAt: number;
}
/** Quello che serve per scaricare un file (dalla pagina del titolo). */
export interface Candidate {
  fileId: number; titleId: number; titleName: string; kind: 'movie' | 'series';
  season: number | null; episode: number | null; epTitle: string | null; seasonName: string;
  ext: string; size: number; poster: string | null;
}
export type DlState = { state: 'queued' | 'downloading' | 'error'; got: number; total: number; error?: string };

const KEY = 'mv_offline';
let items: OfflineItem[] = load();
const active = new Map<number, DlState>();
const queue: Candidate[] = [];
const cands = new Map<number, Candidate>();
const diskName = (c: { fileId: number; ext: string }) => `${c.fileId}.${(c.ext || 'mp4').replace(/[^a-z0-9]/gi, '').toLowerCase() || 'mp4'}`;
let running = false;
let version = 0;
const listeners = new Set<() => void>();

function load(): OfflineItem[] {
  try { return JSON.parse(localStorage.getItem(KEY) || '[]'); } catch { return []; }
}
function persist() {
  try { localStorage.setItem(KEY, JSON.stringify(items)); } catch { /* spazio finito */ }
}
function changed() {
  version++;
  listeners.forEach((l) => l());
}

export const isDownloaded = (fileId: number) => items.some((i) => i.fileId === fileId);
export const getOffline = (fileId: number) => items.find((i) => i.fileId === fileId) || null;
export const listOffline = () => items.slice();
export const dlState = (fileId: number) => active.get(fileId);
export const getCandidate = (fileId: number) => cands.get(fileId);
export const toFileUrl = (path: string) => 'file://' + path;

/** Rilegge lo stato quando cambia (download, rimozioni, progressi). */
export function useOffline() {
  useSyncExternalStore((cb) => { listeners.add(cb); return () => listeners.delete(cb); }, () => version);
  return { items, active };
}

/** Riordina gli episodi scaricati di un titolo. */
export function titleItems(titleId: number): OfflineItem[] {
  return items.filter((i) => i.titleId === titleId)
    .sort((a, b) => (a.season ?? 0) - (b.season ?? 0) || (a.episode ?? 0) - (b.episode ?? 0) || a.fileId - b.fileId);
}

/** Aggiorna il punto di visione di un file scaricato (vale anche offline). */
export function updateLocalProgress(fileId: number, position: number, duration: number) {
  const it = getOffline(fileId);
  if (!it) return;
  it.position = position;
  if (duration > 0) it.duration = duration;
  it.completed = it.duration > 0 && (position / it.duration > 0.92 || it.duration - position < 90);
  persist();
  changed();
}

let listening = false;
function listen() {
  if (listening || !isNative) return;
  listening = true;
  Native.addListener('progress', (e) => {
    if (!e.key.startsWith('f')) return;
    const m = /^f(\d+)$/.exec(e.key);
    if (!m) return; // i sottotitoli sono piccoli: nessun avanzamento
    const st = active.get(Number(m[1]));
    if (st && st.state === 'downloading') { st.got = e.got; st.total = e.total; changed(); }
  }).catch(() => { listening = false; });
}

async function runOne(c: Candidate) {
  const st = active.get(c.fileId);
  if (!st) return; // annullato mentre era in coda
  st.state = 'downloading';
  changed();
  const name = diskName(c);
  const ext = name.split('.')[1];
  try {
    const play = await api<{ streamPath: string; title: string; position: number }>(`/play/${c.fileId}`);
    const subs: OfflineSub[] = [];
    const subInfo = await api<Tracks>(`/tracks/${c.fileId}?probe=0`, { timeout: 8000 }).catch(() => null);
    const res = await Native.download({ key: `f${c.fileId}`, url: absolute(play.streamPath), name });
    let n = 0;
    for (const s of (subInfo?.subtitles || []).filter((x) => x.url)) {
      const sname = `${c.fileId}.s${n++}.srt`;
      try {
        const r = await Native.download({ key: `s${c.fileId}-${n}`, url: absolute(s.url!), name: sname });
        subs.push({ name: sname, path: r.path, label: s.label });
      } catch { /* un sottotitolo mancante non blocca il video */ }
    }
    items = items.filter((i) => i.fileId !== c.fileId);
    items.push({
      fileId: c.fileId, titleId: c.titleId, titleName: c.titleName, kind: c.kind, title: play.title,
      season: c.season, episode: c.episode, epTitle: c.epTitle, seasonName: c.seasonName,
      ext, size: res.size || c.size, poster: c.poster, name, path: res.path, subs,
      position: play.position || 0, duration: 0, completed: false, addedAt: Date.now(),
    });
    persist();
    active.delete(c.fileId);
    void cachePoster(c.poster);
  } catch (e) {
    const msg = (e as Error)?.message || 'errore';
    if (msg === 'cancelled') active.delete(c.fileId);
    else active.set(c.fileId, { state: 'error', got: 0, total: 0, error: msg });
  }
  changed();
}

async function pump() {
  if (running) return;
  running = true;
  try {
    while (queue.length) await runOne(queue.shift()!);
  } finally { running = false; }
}

/** Mette in coda uno o piu' file da scaricare (uno alla volta). */
export function enqueue(list: Candidate[]) {
  if (!isNative) return;
  listen();
  for (const c of list) {
    if (isDownloaded(c.fileId) || (active.has(c.fileId) && active.get(c.fileId)!.state !== 'error')) continue;
    active.set(c.fileId, { state: 'queued', got: 0, total: c.size });
    queue.push(c);
    cands.set(c.fileId, c);
  }
  changed();
  void pump();
}

/** Annulla un download in coda o in corso e cancella il parziale. */
export async function cancel(fileId: number) {
  const qi = queue.findIndex((q) => q.fileId === fileId);
  if (qi >= 0) queue.splice(qi, 1);
  const wasDownloading = active.get(fileId)?.state === 'downloading';
  active.delete(fileId);
  changed();
  if (wasDownloading) await Native.cancel({ key: `f${fileId}` }).catch(() => {});
  const c = cands.get(fileId);
  if (c) await Native.remove({ names: [diskName(c)], partials: true }).catch(() => {});
}

/** Cancella dal dispositivo i video scaricati. */
export async function removeDownloads(fileIds: number[]) {
  const names: string[] = [];
  for (const id of fileIds) {
    const it = getOffline(id);
    if (it) names.push(it.name, ...it.subs.map((s) => s.name));
  }
  const set = new Set(fileIds);
  items = items.filter((i) => !set.has(i.fileId));
  persist();
  changed();
  await Native.remove({ names, partials: true }).catch(() => {});
}

/** Allinea l'elenco con i file realmente presenti (es. dati dell'app cancellati o file mancanti). */
export async function reconcile(): Promise<{ free: number; used: number } | null> {
  if (!isNative) return null;
  listen();
  try {
    const info = await Native.info();
    const have = new Map(info.files.map((f) => [f.name, f.size]));
    const before = items.length;
    items = items.filter((i) => have.has(i.name));
    if (items.length !== before) { persist(); changed(); }
    let used = 0;
    for (const f of info.files) used += f.size;
    return { free: info.free, used };
  } catch { return null; }
}

// ---- locandine: copia locale (Cache API) per vederle anche senza rete
const IMG_CACHE = 'mv-offline-img';
const posterUrl = (p: string) => `https://image.tmdb.org/t/p/w342${p}`;

async function cachePoster(p: string | null) {
  if (!p || !('caches' in window)) return;
  try {
    const c = await caches.open(IMG_CACHE);
    const u = posterUrl(p);
    if (!(await c.match(u))) { const r = await fetch(u, { mode: 'cors' }); if (r.ok) await c.put(u, r); }
  } catch { /* senza locandina locale si usa il segnaposto */ }
}

/** Indirizzo della locandina: copia locale se c'e', altrimenti quello di TMDB. */
export async function posterSrc(p: string | null): Promise<string | null> {
  if (!p) return null;
  const u = posterUrl(p);
  try {
    if ('caches' in window) {
      const hit = await (await caches.open(IMG_CACHE)).match(u);
      if (hit) return URL.createObjectURL(await hit.blob());
    }
  } catch { /* usa la rete */ }
  return u;
}

if (isNative) listen();
