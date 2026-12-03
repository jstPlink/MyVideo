// Aggiornamento delle app (Android e desktop) con un click dalla pagina Impostazioni.
// L'elenco dei file arriva da /api/downloads (release GitHub, vedi server/src/downloads.js).
import { registerPlugin, type PluginListenerHandle } from '@capacitor/core';
import { api, APP_VERSION, isNative } from './api';

export interface ReleaseAsset { kind: 'android' | 'windows' | 'mac' | 'linux'; arch: string | null; name: string; size: number; url: string; version: string; publishedAt: string }
export interface Releases { latest: string | null; assets: ReleaseAsset[]; releasesUrl: string }

/** Ponte esposto da desktop/preload.js (solo nell'app desktop). */
export interface DesktopBridge {
  isDesktop: boolean;
  platform: string;
  arch?: string;
  openInVlc: (url: string) => Promise<{ ok: boolean; error?: string }>;
  getVersion?: () => Promise<string>;
  installUpdate?: (asset: { url: string; name: string }) => Promise<{ ok: boolean; error?: string; message?: string }>;
  onUpdateProgress?: (cb: (pct: number) => void) => () => void;
}
export const desktop: DesktopBridge | undefined = (window as unknown as { myvideoDesktop?: DesktopBridge }).myvideoDesktop;

/** Plugin nativo Android (AppUpdatePlugin.java): scarica l'APK e apre l'installazione di sistema. */
interface AppUpdatePlugin {
  install(opts: { url: string }): Promise<{ started: boolean }>;
  addListener(event: 'progress', cb: (e: { pct: number }) => void): Promise<PluginListenerHandle>;
}
const AppUpdate = registerPlugin<AppUpdatePlugin>('AppUpdate');

/** Confronto semver semplice: >0 se a e' piu' recente di b. */
export function compareVersions(a: string, b: string): number {
  const pa = a.split(/[.-]/).map((x) => parseInt(x, 10) || 0);
  const pb = b.split(/[.-]/).map((x) => parseInt(x, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] || 0) - (pb[i] || 0);
    if (d) return d;
  }
  return 0;
}

export type AppKind = 'android' | 'desktop' | null;
export const appKind: AppKind = isNative ? 'android' : desktop?.isDesktop ? 'desktop' : null;

/** Versione dell'app installata: sull'APK e' quella della web UI impacchettata, sul desktop quella di Electron. */
export async function installedVersion(): Promise<string | null> {
  if (appKind === 'android') return APP_VERSION;
  if (appKind === 'desktop') return desktop?.getVersion ? desktop.getVersion() : null;
  return null;
}

/** File della release adatto a questo dispositivo. */
export function pickAsset(r: Releases): ReleaseAsset | null {
  if (appKind === 'android') return r.assets.find((a) => a.kind === 'android') || null;
  if (appKind !== 'desktop' || !desktop) return null;
  const kind = desktop.platform === 'win32' ? 'windows' : desktop.platform === 'darwin' ? 'mac' : 'linux';
  const list = r.assets.filter((a) => a.kind === kind);
  const arch = desktop.arch === 'arm64' ? /arm64|aarch64/ : /x64|x86_64/;
  return list.find((a) => a.arch && arch.test(a.arch)) || list.find((a) => !a.arch || a.arch === 'universal') || list[0] || null;
}

export const fetchReleases = () => api<Releases>('/downloads', { token: null });

/** Scarica e installa; `onProgress` riceve 0-100. Restituisce un messaggio da mostrare. */
export async function installUpdate(asset: ReleaseAsset, onProgress: (pct: number) => void): Promise<string> {
  if (appKind === 'android') {
    const h = await AppUpdate.addListener('progress', (e) => onProgress(e.pct));
    try {
      await AppUpdate.install({ url: asset.url });
      return 'Download completato: conferma l\'installazione nella finestra di Android.';
    } finally {
      h.remove();
    }
  }
  if (appKind === 'desktop' && desktop?.installUpdate) {
    const off = desktop.onUpdateProgress?.(onProgress);
    try {
      const r = await desktop.installUpdate({ url: asset.url, name: asset.name });
      if (!r.ok) throw new Error(r.error || 'Aggiornamento non riuscito');
      return r.message || 'Installazione avviata: l\'app si riavvierà da sola.';
    } finally {
      off?.();
    }
  }
  throw new Error('Questa versione dell\'app non sa aggiornarsi da sola: scarica l\'installer dalla pagina Scarica le app.');
}
