import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { isNative } from '../api';
import { useAuth } from '../auth';
import { cancel, enqueue, getCandidate, posterSrc, reconcile, removeDownloads, titleItems, useOffline, type OfflineItem } from '../offline';
import { flushQueue } from '../watch';

const fmtSize = (b: number) => (b > 1e9 ? (b / 1e9).toFixed(1) + ' GB' : Math.round(b / 1e6) + ' MB');

function Poster({ path, name }: { path: string | null; name: string }) {
  const [src, setSrc] = useState<string | null>(null);
  useEffect(() => { let on = true; posterSrc(path).then((s) => on && setSrc(s)); return () => { on = false; }; }, [path]);
  return src ? <img src={src} alt={name} onError={() => setSrc(null)} /> : <div className="ph"><span>{name}</span></div>;
}

function epLabel(i: OfflineItem) {
  return i.kind === 'series' ? `S${i.season ?? 1}:E${i.episode ?? '?'}${i.epTitle ? ' · ' + i.epTitle : ''}` : i.titleName;
}

export default function Offline() {
  const { offline } = useAuth();
  const { items, active } = useOffline();
  const [space, setSpace] = useState<{ free: number; used: number } | null>(null);

  useEffect(() => { reconcile().then(setSpace); void flushQueue(); }, []);

  if (!isNative) {
    return <div className="page-msg"><h2>Solo nell'app Android</h2><p>I video si scaricano sul telefono dall'app MyVideo per Android.</p></div>;
  }

  const groups = new Map<number, OfflineItem[]>();
  for (const i of items) groups.set(i.titleId, titleItems(i.titleId));
  const running = [...active.entries()];

  return (
    <main className="narrow wide offline-page">
      <h1>Scaricati</h1>
      {offline && <div className="notice ok">Sei offline: puoi guardare i video scaricati. Tempo guardato e punti di visione si sincronizzano da soli appena il server torna raggiungibile.</div>}
      <p className="muted">
        {items.length ? `${items.length} ${items.length === 1 ? 'video' : 'video'}` : 'Nessun video scaricato'}
        {space && <> · {fmtSize(space.used)} usati · {fmtSize(space.free)} liberi</>}
      </p>

      {running.length > 0 && (
        <div className="panel">
          <h2>Download</h2>
          {running.map(([id, st]) => {
            const c = getCandidate(id);
            const pct = st.total > 0 ? Math.min(100, Math.round((st.got / st.total) * 100)) : 0;
            return (
              <div key={id} className="dl-row">
                <div className="dl-text">
                  <strong>{c ? (c.kind === 'series' ? `${c.titleName} S${c.season ?? 1}:E${c.episode ?? '?'}` : c.titleName) : `File ${id}`}</strong>
                  <span className="muted small">
                    {st.state === 'queued' ? 'In coda' : st.state === 'error' ? `Interrotto: ${st.error}` : `${pct}% · ${fmtSize(st.got)} di ${fmtSize(st.total)}`}
                  </span>
                  {st.state === 'downloading' && <div className="update-progress mini"><i style={{ width: `${pct}%` }} /></div>}
                </div>
                {st.state === 'error' && c && <button className="btn mini secondary" onClick={() => enqueue([c])}>Riprova</button>}
                <button className="btn mini secondary" onClick={() => cancel(id)}>Annulla</button>
              </div>
            );
          })}
        </div>
      )}

      {[...groups.entries()].map(([tid, list]) => (
        <section key={tid} className="panel dl-title">
          <div className="dl-head">
            <div className="dl-poster"><Poster path={list[0].poster} name={list[0].titleName} /></div>
            <div className="dl-text">
              <h2>{list[0].titleName}</h2>
              <span className="muted small">{list.length} {list.length === 1 ? 'file' : 'file'} · {fmtSize(list.reduce((a, i) => a + i.size, 0))}</span>
            </div>
            {list.length > 1 && <button className="btn mini danger" onClick={() => { if (confirm(`Eliminare tutti i video di "${list[0].titleName}" dal telefono?`)) removeDownloads(list.map((i) => i.fileId)); }}>Elimina tutto</button>}
          </div>
          {list.map((i) => (
            <div key={i.fileId} className="dl-row">
              <Link to={`/watch/${i.fileId}`} className="dl-play" aria-label="Riproduci">▶</Link>
              <div className="dl-text">
                <strong>{epLabel(i)}{i.completed ? ' ✓' : ''}</strong>
                <span className="muted small">{i.ext.toUpperCase()} · {fmtSize(i.size)}{i.position > 15 && !i.completed ? ` · ripresa a ${Math.floor(i.position / 60)} min` : ''}</span>
                {i.duration > 0 && !i.completed && <div className="update-progress mini"><i style={{ width: `${Math.min(100, (i.position / i.duration) * 100)}%` }} /></div>}
              </div>
              <button className="btn mini danger" onClick={() => removeDownloads([i.fileId])}>Elimina</button>
            </div>
          ))}
        </section>
      ))}
      {items.length === 0 && running.length === 0 && (
        <p className="muted">Apri un film o una serie e premi <b>Scarica</b> per guardarlo senza connessione.</p>
      )}
    </main>
  );
}
