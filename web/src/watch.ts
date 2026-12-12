import { getServer, getToken } from './api';
import { updateLocalProgress } from './offline';

export function newSessionId(): string {
  const c = (globalThis as { crypto?: { randomUUID?: () => string } }).crypto;
  return c?.randomUUID ? c.randomUUID() : 's' + Date.now().toString(36) + Math.random().toString(36).slice(2, 12);
}

export interface WatchPayload {
  sessionId: string;
  fileId: number;
  startedAt: number;
  endedAt: number;
  seconds: number;
}

// Coda di sincronizzazione: quello che non si riesce a inviare (offline) resta sul dispositivo
// e parte appena il server torna raggiungibile.
const QKEY = 'mv_sync_queue';
interface Queue { watch: (WatchPayload & { tz: number })[]; progress: Record<number, { fileId: number; position: number; duration: number }> }
const readQ = (): Queue => {
  try { const q = JSON.parse(localStorage.getItem(QKEY) || ''); return { watch: q.watch || [], progress: q.progress || {} }; } catch { return { watch: [], progress: {} }; }
};
const writeQ = (q: Queue) => { try { localStorage.setItem(QKEY, JSON.stringify(q)); } catch { /* spazio finito */ } };

/** Punto di visione ancora da inviare (piu' recente di quello del server). */
export const pendingProgress = (fileId: number) => readQ().progress[fileId] || null;

const post = (path: string, body: unknown) =>
  fetch(getServer() + '/api' + path, {
    method: 'POST',
    keepalive: true,
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${getToken()}` },
    body: JSON.stringify(body),
  });
/** Errori di rete e del server si ritentano; quelli di richiesta (400/403/404) non avrebbero esito. */
const retriable = (r: Response) => r.status === 0 || r.status >= 500 || r.status === 429;

/** Invia al server i secondi realmente guardati (fuso orario incluso, per le statistiche per giorno e ora). */
export function sendWatch(p: WatchPayload) {
  if (!getToken() || p.seconds < 1) return;
  const body = { ...p, seconds: Math.round(p.seconds * 10) / 10, tz: new Date().getTimezoneOffset() };
  post('/watch', body)
    .then((r) => { if (retriable(r)) enqueueWatch(body); })
    .catch(() => enqueueWatch(body));
}
function enqueueWatch(body: WatchPayload & { tz: number }) {
  const q = readQ();
  if (!q.watch.some((w) => w.sessionId === body.sessionId && w.endedAt === body.endedAt)) q.watch.push(body);
  writeQ(q);
}

/** Salva il punto raggiunto: sul server, e in coda se non raggiungibile. */
export function saveProgress(fileId: number, position: number, duration: number) {
  if (!getToken()) return;
  updateLocalProgress(fileId, position, duration);
  const body = { fileId, position, duration };
  const keep = () => { const q = readQ(); q.progress[fileId] = body; writeQ(q); };
  post('/progress', body)
    .then((r) => { if (retriable(r)) keep(); else { const q = readQ(); if (q.progress[fileId]) { delete q.progress[fileId]; writeQ(q); } } })
    .catch(keep);
}

let flushing = false;
/** Invia quanto e' rimasto in coda (all'avvio, quando torna la rete, dopo ogni visione). */
export async function flushQueue() {
  if (flushing || !getToken()) return;
  const q0 = readQ();
  if (!q0.watch.length && !Object.keys(q0.progress).length) return;
  flushing = true;
  try {
    for (const w of q0.watch) {
      const r = await post('/watch', w).catch(() => null);
      if (!r) return; // ancora offline
      if (retriable(r)) return;
      const q = readQ();
      q.watch = q.watch.filter((x) => !(x.sessionId === w.sessionId && x.endedAt === w.endedAt));
      writeQ(q);
    }
    for (const p of Object.values(q0.progress)) {
      const r = await post('/progress', p).catch(() => null);
      if (!r || retriable(r)) return;
      const q = readQ();
      if (q.progress[p.fileId]?.position === p.position) delete q.progress[p.fileId];
      writeQ(q);
    }
  } finally { flushing = false; }
}

/**
 * Conta i secondi di riproduzione (un tick al secondo, solo se il video e' in play)
 * e li invia al server ogni 30 s, in pausa e alla chiusura.
 */
export class WatchTracker {
  private sessionId = newSessionId();
  private pending = 0;
  private segStart = 0;

  constructor(private fileId: number) {}

  tick(playing: boolean) {
    if (!playing) return;
    if (this.pending === 0) this.segStart = Date.now() - 1000;
    this.pending += 1;
    if (this.pending >= 30) this.flush();
  }

  flush() {
    if (this.pending >= 1) {
      sendWatch({ sessionId: this.sessionId, fileId: this.fileId, startedAt: this.segStart, endedAt: Date.now(), seconds: this.pending });
    }
    this.pending = 0;
  }
}
