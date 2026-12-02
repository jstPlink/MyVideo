// Tracce audio e sottotitoli del lettore web/desktop: tipi, preferenze ricordate, battute.
import { createElement, Fragment, type ReactNode } from 'react';

export interface AudioTrack { index: number; lang: string | null; label: string; codec: string; default: boolean }
export interface SubTrack { key: string; lang: string | null; label: string; forced: boolean; default: boolean; external: boolean; url?: string }
export interface Tracks {
  ffmpeg: boolean; probed: boolean; duration: number; videoCodec: string | null; remux: boolean;
  audio: AudioTrack[]; subtitles: SubTrack[]; imageSubs: number;
}
export interface Cue { s: number; e: number; t: string }

/** Codec audio che i browser decodificano da soli; con gli altri (AC3, DTS, ...) serve il remux sul server. */
export const BROWSER_AUDIO = new Set(['aac', 'mp3', 'opus', 'vorbis', 'flac']);

const AUDIO_KEY = 'mv_audio_lang';
const SUB_KEY = 'mv_sub_lang';
const read = (k: string) => { try { return localStorage.getItem(k); } catch { return null; } };
const write = (k: string, v: string) => { try { localStorage.setItem(k, v); } catch { /* ignora */ } };

/** Lingua scelta dall'utente: ricordata come su Netflix e riapplicata ai prossimi video. */
export function rememberAudio(t: AudioTrack) { if (t.lang) write(AUDIO_KEY, t.lang); }
export function rememberSub(t: SubTrack | null) { write(SUB_KEY, t ? (t.lang || '') : 'off'); }

/** Traccia che il browser riproduce senza scelta: quella predefinita del file, altrimenti la prima. */
export function containerDefault(tr: Tracks): number {
  const i = tr.audio.findIndex((a) => a.default);
  return i >= 0 ? i : 0;
}

/** Audio iniziale: lingua preferita se presente, altrimenti la traccia predefinita del file. */
export function initialAudio(tr: Tracks): number {
  const pref = read(AUDIO_KEY);
  const i = pref ? tr.audio.findIndex((a) => a.lang === pref) : -1;
  return i >= 0 ? i : containerDefault(tr);
}

/**
 * Sottotitoli iniziali: lingua preferita (non "forzati") se l'utente li aveva attivati;
 * altrimenti gli eventuali sottotitoli "forzati" nella lingua dell'audio (cartelli, dialoghi stranieri).
 */
export function initialSub(tr: Tracks, audioLang: string | null): string | null {
  const pref = read(SUB_KEY);
  if (pref && pref !== 'off') {
    const s = tr.subtitles.find((x) => x.lang === pref && !x.forced) || tr.subtitles.find((x) => x.lang === pref);
    if (s) return s.key;
  }
  const f = tr.subtitles.find((x) => x.forced && (!audioLang || !x.lang || x.lang === audioLang));
  return f ? f.key : null;
}

/** Battute attive al tempo t (ricerca binaria: le battute sono ordinate per inizio). */
export function activeCues(cues: Cue[], t: number): Cue[] {
  let lo = 0;
  let hi = cues.length;
  while (lo < hi) { const m = (lo + hi) >> 1; if (cues[m].s <= t) lo = m + 1; else hi = m; }
  const out: Cue[] = [];
  // le battute possono sovrapporsi: si guarda indietro di qualche posizione
  for (let i = lo - 1; i >= 0 && i >= lo - 8; i--) if (cues[i].e > t) out.unshift(cues[i]);
  return out;
}

/** Testo di una battuta con <i>, <b>, <u> come elementi React (nient'altro: niente HTML arbitrario). */
export function renderCue(text: string): ReactNode {
  const parts = text.split(/(<\/?[ibu]>|\n)/);
  const on = { i: false, b: false, u: false };
  const out: ReactNode[] = [];
  parts.forEach((p, k) => {
    const m = /^<(\/?)([ibu])>$/.exec(p);
    if (m) { on[m[2] as 'i' | 'b' | 'u'] = !m[1]; return; }
    if (p === '\n') { out.push(createElement('br', { key: k })); return; }
    if (!p) return;
    const style = { fontStyle: on.i ? 'italic' : undefined, fontWeight: on.b ? 700 : undefined, textDecoration: on.u ? 'underline' : undefined };
    out.push(on.i || on.b || on.u ? createElement('span', { key: k, style }, p) : createElement(Fragment, { key: k }, p));
  });
  return out;
}
