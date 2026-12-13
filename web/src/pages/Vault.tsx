// Sezione privata: ingresso con password, catalogo di video e immagini, impostazioni dei link.
import { useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { Link, Navigate, Route, Routes, useLocation, useNavigate, useParams } from 'react-router-dom';
import { absolute, api, getVaultToken, setVaultToken } from '../api';
import ErrorBox from '../components/ErrorBox';
import Watch from './Watch';

interface Item { id: number; type: 'video' | 'image'; name: string; thumb: string; url: string | null; position: number; percent: number; completed: boolean }
interface VRow { id: string; title: string; folder?: string; total?: number; items: Item[] }
interface Scan { running: boolean; error: string | null; files: number; finishedAt: number | null }
interface HomeData { hero: (Item & { folder: string }) | null; rows: VRow[]; links: number; counts: { videos: number; images: number }; scan: Scan }

export default function Vault() {
  const [state, setState] = useState<'checking' | 'locked' | 'setup' | 'open' | 'denied'>(() => (getVaultToken() ? 'open' : 'checking'));

  useEffect(() => {
    const onLocked = () => setState('locked');
    window.addEventListener('mv-vault-locked', onLocked);
    return () => window.removeEventListener('mv-vault-locked', onLocked);
  }, []);

  useEffect(() => {
    if (state !== 'checking') return;
    api<{ configured: boolean }>('/vault/status')
      .then((r) => setState(r.configured ? 'locked' : 'setup'))
      .catch(() => setState('denied'));
  }, [state]);

  if (state === 'denied') return <Navigate to="/" replace />;
  if (state === 'checking') return <div className="page-msg">Caricamento…</div>;
  if (state !== 'open') {
    return <Gate setup={state === 'setup'} onOpen={(t) => { setVaultToken(t); setState('open'); }} onReset={() => setState('setup')} />;
  }
  return (
    <Routes>
      <Route index element={<VaultHome />} />
      <Route path="folder/:key" element={<VaultFolder />} />
      <Route path="settings" element={<VaultSettings />} />
      <Route path="watch/:fileId" element={<Watch vault />} />
      <Route path="*" element={<Navigate to="/vault" replace />} />
    </Routes>
  );
}

// ---------------------------------------------------------------- ingresso

function Gate({ setup, onOpen, onReset }: { setup: boolean; onOpen: (token: string) => void; onReset: () => void }) {
  const nav = useNavigate();
  const [p1, setP1] = useState('');
  const [p2, setP2] = useState('');
  const [forgot, setForgot] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setError('');
    if (setup && p1 !== p2) { setError('Le password non coincidono'); return; }
    setBusy(true);
    try {
      if (forgot) {
        await api('/vault/reset', { body: { accountPassword: p1 } });
        setForgot(false); setP1(''); setP2('');
        onReset();
      } else {
        const r = await api<{ vaultToken: string }>(setup ? '/vault/setup' : '/vault/unlock', { body: { password: p1 } });
        onOpen(r.vaultToken);
      }
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <form className="vault-lock" onSubmit={submit}>
      <h1>{forgot ? 'Azzera la sezione' : setup ? 'Scegli una password' : 'Sezione protetta'}</h1>
      {setup && !forgot && <p className="muted small">Serve per entrare in questa sezione. È diversa da quella dell'account.</p>}
      {forgot && <p className="muted small">Vengono cancellati password, link ed elenco della sezione (i file su Seafile non si toccano). Conferma con la password del tuo account.</p>}
      {error && <div className="notice err">{error}</div>}
      <input type="password" autoFocus required minLength={forgot || !setup ? 1 : 5} value={p1} onChange={(e) => setP1(e.target.value)}
        placeholder={forgot ? "Password dell'account" : 'Password'} autoComplete={setup ? 'new-password' : 'off'} />
      {setup && !forgot && (
        <input type="password" required minLength={5} value={p2} onChange={(e) => setP2(e.target.value)} placeholder="Ripeti la password" autoComplete="new-password" />
      )}
      <button className="btn full" type="submit" disabled={busy}>{forgot ? 'Azzera' : setup ? 'Salva ed entra' : 'Entra'}</button>
      {!setup && (
        <button type="button" className="btn secondary" onClick={() => { setForgot(!forgot); setP1(''); setError(''); }}>
          {forgot ? 'Annulla' : 'Password dimenticata'}
        </button>
      )}
      <button type="button" className="btn secondary" onClick={() => nav('/', { replace: true })}>Torna al catalogo</button>
    </form>
  );
}

// ---------------------------------------------------------------- elementi comuni

let lastSearch = ''; // resta mentre si guarda un risultato

function Bar({ title, back, search, children }: { title: string; back: string; search?: (q: string) => void; children?: ReactNode }) {
  const nav = useNavigate();
  const [q, setQ] = useState(lastSearch);
  return (
    <header className="vault-bar">
      <button className="icon-btn" aria-label="Indietro" onClick={() => nav(back, { replace: true })}>‹</button>
      <h1>{title}</h1>
      {search && (
        <form onSubmit={(e) => { e.preventDefault(); search(q.trim()); }}>
          <input type="text" value={q} onChange={(e) => { setQ(e.target.value); if (!e.target.value) search(''); }} placeholder="Cerca" enterKeyHint="search" />
        </form>
      )}
      {children}
    </header>
  );
}

function VCard({ item, onImage }: { item: Item; onImage: (item: Item) => void }) {
  const [broken, setBroken] = useState(false);
  const body = (
    <>
      {!broken && <img src={absolute(item.thumb)} alt="" loading="lazy" onError={() => setBroken(true)} />}
      {item.type === 'video' && <span className="vplay">▶</span>}
      {(item.type === 'video' || broken) && (
        <div className="card-info">
          <div className="card-name">{item.completed ? '✓ ' : ''}{item.name}</div>
          {item.percent > 0 && !item.completed && <div className="progress"><i style={{ width: `${item.percent}%` }} /></div>}
        </div>
      )}
    </>
  );
  return item.type === 'video'
    ? <Link to={`/vault/watch/${item.id}`} className="vcard" title={item.name}>{body}</Link>
    : <button type="button" className="vcard" title={item.name} onClick={() => onImage(item)}>{body}</button>;
}

/** Visore delle immagini. L'immagine aperta sta nella cronologia: il tasto indietro la chiude. */
function useLightbox() {
  const nav = useNavigate();
  const loc = useLocation();
  const [list, setList] = useState<Item[]>([]);
  const view = (loc.state as { view?: number } | null)?.view;
  const index = list.findIndex((x) => x.id === view);
  const open = (items: Item[]) => (item: Item) => {
    setList(items.filter((x) => x.type === 'image'));
    nav(loc.pathname, { state: { view: item.id } });
  };
  const move = useCallback((d: number) => {
    const next = list[(index + d + list.length) % list.length];
    if (next) nav(loc.pathname, { replace: true, state: { view: next.id } });
  }, [list, index, nav, loc.pathname]);
  const close = useCallback(() => nav(-1), [nav]);
  const node = index >= 0 ? <Lightbox item={list[index]} count={list.length} index={index} move={move} close={close} /> : null;
  return { open, node };
}

function Lightbox({ item, index, count, move, close }: { item: Item; index: number; count: number; move: (d: number) => void; close: () => void }) {
  const startX = useRef<number | null>(null);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') close();
      else if (e.key === 'ArrowLeft') move(-1);
      else if (e.key === 'ArrowRight') move(1);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [move, close]);
  return (
    <div className="lightbox"
      onTouchStart={(e) => { startX.current = e.touches.length === 1 ? e.touches[0].clientX : null; }}
      onTouchEnd={(e) => {
        const dx = startX.current == null ? 0 : e.changedTouches[0].clientX - startX.current;
        if (Math.abs(dx) > 60) move(dx < 0 ? 1 : -1);
      }}>
      <img src={absolute(item.url!)} alt={item.name} />
      <button className="lb-close" aria-label="Chiudi" onClick={close}>×</button>
      {count > 1 && <button className="lb-prev" aria-label="Precedente" onClick={() => move(-1)}>‹</button>}
      {count > 1 && <button className="lb-next" aria-label="Successiva" onClick={() => move(1)}>›</button>}
      <div className="lb-name">{item.name} · {index + 1}/{count}</div>
    </div>
  );
}

function VaultRow({ row, onImage }: { row: VRow; onImage: (item: Item) => void }) {
  const scroller = useRef<HTMLDivElement>(null);
  const scroll = (dir: number) => scroller.current?.scrollBy({ left: dir * scroller.current.clientWidth * 0.85, behavior: 'smooth' });
  return (
    <section className="row">
      <h2>{row.title}{row.folder && <Link className="see-all" to={`/vault/folder/${row.folder}`}>Tutti ({row.total}) ›</Link>}</h2>
      <div className="row-wrap">
        <button className="arrow left" onClick={() => scroll(-1)} aria-label="Indietro">‹</button>
        <div className="row-scroll" ref={scroller}>
          {row.items.map((i) => <VCard key={i.id} item={i} onImage={onImage} />)}
        </div>
        <button className="arrow right" onClick={() => scroll(1)} aria-label="Avanti">›</button>
      </div>
    </section>
  );
}

const Grid = ({ items, onImage }: { items: Item[]; onImage: (item: Item) => void }) => (
  <div className="vgrid">{items.map((i) => <VCard key={i.id} item={i} onImage={onImage} />)}</div>
);

// ---------------------------------------------------------------- pagine

function VaultHome() {
  const nav = useNavigate();
  const [data, setData] = useState<HomeData | null>(null);
  const [found, setFound] = useState<Item[] | null>(null);
  const [error, setError] = useState('');
  const box = useLightbox();

  const load = useCallback(() => { api<HomeData>('/vault/home').then(setData).catch((e) => setError(e.message)); }, []);
  const search = useCallback((q: string) => {
    lastSearch = q;
    if (!q) { setFound(null); return; }
    api<{ items: Item[] }>('/vault/search', { body: { q } }).then((r) => setFound(r.items)).catch((e) => setError(e.message));
  }, []);
  useEffect(() => { load(); if (lastSearch) search(lastSearch); }, [load, search]);
  // durante la scansione l'elenco si aggiorna da solo
  useEffect(() => {
    if (!data?.scan.running) return;
    const t = window.setTimeout(load, 3000);
    return () => window.clearTimeout(t);
  }, [data, load]);

  if (error) return <ErrorBox message={error} />;
  const hero = data?.hero;
  return (
    <main className="vault">
      <Bar title="Privata" back="/" search={search}>
        <button className="icon-btn" aria-label="Impostazioni" title="Impostazioni" onClick={() => nav('/vault/settings')}>⚙</button>
        <button className="icon-btn" aria-label="Blocca" title="Blocca" onClick={() => { setVaultToken(null); nav('/', { replace: true }); }}>🔒</button>
      </Bar>
      {!data && <div className="page-msg">Caricamento…</div>}
      {data?.scan.running && <p className="muted page-msg">Lettura dei link in corso… {data.scan.files} file</p>}
      {data?.scan.error && <p className="notice err">{data.scan.error}</p>}
      {data && !data.rows.length && !data.scan.running && (
        <div className="page-msg">
          <h2>{data.links ? 'Nessun video o immagine' : 'Non c\'è ancora nulla'}</h2>
          <p>{data.links ? 'I link impostati non contengono file riproducibili.' : 'Aggiungi il link di una libreria Seafile nelle impostazioni della sezione.'}</p>
          <Link className="btn secondary" to="/vault/settings">Impostazioni</Link>
        </div>
      )}
      {found ? (
        found.length ? <Grid items={found} onImage={box.open(found)} /> : <p className="muted page-msg">Nessun risultato.</p>
      ) : data && (
        <>
          {hero && (
            <section className="vault-hero">
              <img src={absolute(hero.thumb)} alt="" onError={(e) => { e.currentTarget.style.display = 'none'; }} />
              <div className="hero-fade" />
              <div className="hero-body">
                <h2>{hero.name}</h2>
                <button className="btn primary" onClick={() => nav(`/vault/watch/${hero.id}`)}>▶ {hero.position > 15 && !hero.completed ? 'Riprendi' : 'Riproduci'}</button>
              </div>
            </section>
          )}
          {data.rows.map((r) => <VaultRow key={r.id} row={r} onImage={box.open(r.items)} />)}
        </>
      )}
      {box.node}
    </main>
  );
}

function VaultFolder() {
  const { key } = useParams();
  const [data, setData] = useState<{ title: string; items: Item[] } | null>(null);
  const [error, setError] = useState('');
  const box = useLightbox();
  useEffect(() => {
    window.scrollTo(0, 0);
    api<{ title: string; items: Item[] }>(`/vault/folder/${key}`).then(setData).catch((e) => setError(e.message));
  }, [key]);
  if (error) return <ErrorBox message={error} />;
  return (
    <main className="vault">
      <Bar title={data?.title || ''} back="/vault" />
      {!data ? <div className="page-msg">Caricamento…</div> : <Grid items={data.items} onImage={box.open(data.items)} />}
      {box.node}
    </main>
  );
}

function VaultSettings() {
  const [links, setLinks] = useState('');
  const [scan, setScan] = useState<Scan | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [p1, setP1] = useState('');
  const [p2, setP2] = useState('');

  const load = useCallback((withLinks: boolean) => {
    api<{ links: string[]; scan: Scan }>('/vault/settings')
      .then((r) => { if (withLinks) setLinks(r.links.join('\n')); setScan(r.scan); })
      .catch((e) => setMsg({ ok: false, text: e.message }));
  }, []);
  useEffect(() => { load(true); }, [load]);
  useEffect(() => {
    if (!scan?.running) return;
    const t = window.setTimeout(() => load(false), 2000);
    return () => window.clearTimeout(t);
  }, [scan, load]);

  const run = async (fn: () => Promise<string>) => {
    setMsg(null);
    try { setMsg({ ok: true, text: await fn() }); load(false); } catch (e) { setMsg({ ok: false, text: (e as Error).message }); }
  };
  const save = (e: FormEvent) => {
    e.preventDefault();
    void run(async () => { await api('/vault/links', { method: 'PUT', body: { links: links.split('\n') } }); return 'Link salvati.'; });
  };
  const changePassword = (e: FormEvent) => {
    e.preventDefault();
    if (p1 !== p2) { setMsg({ ok: false, text: 'Le password non coincidono' }); return; }
    void run(async () => {
      const r = await api<{ vaultToken: string }>('/vault/password', { method: 'PUT', body: { password: p1 } });
      setVaultToken(r.vaultToken); setP1(''); setP2('');
      return 'Password della sezione aggiornata.';
    });
  };

  return (
    <main className="vault">
      <Bar title="Impostazioni della sezione" back="/vault" />
      <div className="narrow" style={{ paddingTop: 10 }}>
        {msg && <div className={'notice ' + (msg.ok ? 'ok' : 'err')}>{msg.text}</div>}
        <form className="panel" onSubmit={save}>
          <h2>Link delle librerie</h2>
          <p className="muted small">Link di condivisione Seafile (senza password), uno per riga. Video e immagini vengono letti da lì; le immagini con lo stesso nome di un video, o chiamate cover / folder / poster, diventano le copertine.</p>
          <textarea rows={4} value={links} onChange={(e) => setLinks(e.target.value)} placeholder="https://…/d/…/" spellCheck={false} autoCapitalize="off" autoCorrect="off" />
          <div className="row-actions">
            <button className="btn primary" type="submit">Salva</button>
            <button className="btn secondary" type="button" disabled={scan?.running} onClick={() => void run(async () => { await api('/vault/scan', { method: 'POST' }); return 'Rilettura avviata.'; })}>Rileggi</button>
          </div>
          {scan && <p className="muted small">{scan.running ? `Lettura in corso… ${scan.files} file` : scan.finishedAt ? `${scan.files} file trovati` : 'Nessuna lettura dall\'avvio del server.'}</p>}
          {scan?.error && <div className="notice err">{scan.error}</div>}
        </form>
        <form className="panel" onSubmit={changePassword}>
          <h2>Cambia la password della sezione</h2>
          <input type="password" placeholder="Nuova password (min. 5 caratteri)" autoComplete="new-password" minLength={5} value={p1} onChange={(e) => setP1(e.target.value)} required />
          <input type="password" placeholder="Ripeti la nuova password" autoComplete="new-password" minLength={5} value={p2} onChange={(e) => setP2(e.target.value)} required />
          <button className="btn primary" type="submit">Aggiorna</button>
        </form>
      </div>
    </main>
  );
}
