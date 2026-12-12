import { isNative } from '../api';
import { cancel, enqueue, isDownloaded, removeDownloads, useOffline, type Candidate } from '../offline';

const svg = (d: string) => (
  <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={d} /></svg>
);
const ICON_DOWNLOAD = 'M12 3v12m0 0-4.5-4.5M12 15l4.5-4.5M5 20h14';
const ICON_DONE = 'M5 12.5l4.5 4.5L19 7.5';
const ICON_STOP = 'M7 7l10 10M17 7L7 17';
const ICON_RETRY = 'M12 8v5m0 3.5v.01M4 20h16L12 4z';

/** Icona di download: scarica / annulla (durante il download) / scaricato (tocca per eliminare). */
export default function DownloadButton({ cand, className = '' }: { cand: Candidate; className?: string }) {
  const { active } = useOffline();
  if (!isNative) return null;
  const st = active.get(cand.fileId);
  let icon = ICON_DOWNLOAD, title = 'Scarica sul telefono', cls = '', action = () => enqueue([cand]);
  if (isDownloaded(cand.fileId)) {
    icon = ICON_DONE; title = 'Scaricato: tocca per eliminare dal telefono'; cls = 'done';
    action = () => { if (confirm('Eliminare il video scaricato dal telefono?')) removeDownloads([cand.fileId]); };
  } else if (st?.state === 'error') {
    icon = ICON_RETRY; title = `Download interrotto: ${st.error}. Tocca per riprovare`; cls = 'err';
  } else if (st) {
    title = 'Download in corso: tocca per annullare'; cls = 'busy';
    action = () => { void cancel(cand.fileId); };
  }
  const busy = !!st && st.state !== 'error' && !isDownloaded(cand.fileId);
  const pct = busy && st!.total > 0 ? Math.min(100, Math.round((st!.got / st!.total) * 100)) : 0;
  const R = 20, C = 2 * Math.PI * R;
  return (
    <button className={`dl-btn ${cls} ${className}`} title={title} aria-label={title}
      onClick={(e) => { e.preventDefault(); e.stopPropagation(); action(); }}>
      {busy ? (
        <>
          <svg className="dl-ring" viewBox="0 0 44 44" aria-hidden="true">
            <circle cx="22" cy="22" r={R} fill="none" stroke="#555" strokeWidth="3" />
            <circle cx="22" cy="22" r={R} fill="none" stroke="var(--red)" strokeWidth="3" strokeLinecap="round"
              strokeDasharray={C} strokeDashoffset={C * (1 - pct / 100)} transform="rotate(-90 22 22)" />
          </svg>
          <span className="dl-pct">{st!.state === 'queued' ? '…' : `${pct}%`}</span>
        </>
      ) : svg(icon)}
    </button>
  );
}

/** Messaggio di errore del download (l'avanzamento e' l'anello attorno all'icona). */
export function DownloadBar({ fileId, className = '' }: { fileId: number; className?: string }) {
  const { active } = useOffline();
  const st = active.get(fileId);
  if (!isNative || st?.state !== 'error') return null;
  return <div className={`dl-bar err ${className}`}><span>Download non riuscito: {st.error}. Tocca l'icona per riprovare.</span></div>;
}
