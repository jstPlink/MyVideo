import { isNative } from '../api';
import { cancel, enqueue, isDownloaded, removeDownloads, useOffline, type Candidate } from '../offline';

/** Scarica / scaricato / annulla, per un file (solo app Android). */
export default function DownloadButton({ cand, label }: { cand: Candidate; label?: boolean }) {
  const { active } = useOffline();
  if (!isNative) return null;
  const st = active.get(cand.fileId);
  const stop = (e: React.MouseEvent) => { e.preventDefault(); e.stopPropagation(); };
  let icon = '⤓', text = 'Scarica', title = 'Scarica sul telefono', cls = '', action = () => enqueue([cand]);
  if (isDownloaded(cand.fileId)) {
    icon = '✓'; text = 'Scaricato'; title = 'Scaricato: tocca per eliminare dal telefono'; cls = 'done';
    action = () => { if (confirm('Eliminare il video scaricato dal telefono?')) removeDownloads([cand.fileId]); };
  } else if (st) {
    if (st.state === 'error') { icon = '!'; text = 'Riprova'; title = `Download interrotto: ${st.error}. Tocca per riprovare`; cls = 'err'; }
    else {
      const pct = st.total > 0 ? Math.min(100, Math.round((st.got / st.total) * 100)) : 0;
      icon = st.state === 'queued' ? '…' : `${pct}%`; text = st.state === 'queued' ? 'In coda' : `${pct}%`; title = 'Tocca per annullare'; cls = 'busy';
      action = () => { void cancel(cand.fileId); };
    }
  }
  return (
    <button className={`dl-btn ${cls}${label ? ' labeled' : ''}`} title={title} aria-label={title} onClick={(e) => { stop(e); action(); }}>
      <span>{label ? `${icon} ${text}` : icon}</span>
    </button>
  );
}

