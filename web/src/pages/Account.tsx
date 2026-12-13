import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api, APP_VERSION, getServer, isNative, setServer, setToken } from '../api';
import { useAuth } from '../auth';
import ServerInput from '../components/ServerInput';
import { appKind, compareVersions, desktop, fetchReleases, installedVersion, installUpdate, pickAsset, type ReleaseAsset } from '../update';

/** Aggiornamento dell'app (Android o desktop) con un click. */
function UpdatePanel() {
  const [installed, setInstalled] = useState<string | null>(null);
  const [asset, setAsset] = useState<ReleaseAsset | null>(null);
  const [latest, setLatest] = useState<string | null>(null);
  const [state, setState] = useState<'checking' | 'idle' | 'working' | 'done' | 'error'>('checking');
  const [pct, setPct] = useState(0);
  const [msg, setMsg] = useState('');

  const check = async () => {
    setState('checking'); setMsg('');
    try {
      const [v, r] = await Promise.all([installedVersion(), fetchReleases()]);
      setInstalled(v);
      setLatest(r.latest);
      setAsset(pickAsset(r));
      setState('idle');
    } catch (e) {
      setState('error'); setMsg('Controllo non riuscito: ' + (e as Error).message);
    }
  };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { check(); }, []);

  const run = async () => {
    if (!asset) return;
    setState('working'); setPct(0); setMsg('');
    try {
      setMsg(await installUpdate(asset, setPct));
      setState('done');
    } catch (e) {
      setState('error'); setMsg((e as Error).message);
    }
  };

  // app desktop installata prima della 0.10.0: non ha ancora il canale per aggiornarsi da sola
  const canSelf = appKind === 'android' || !!desktop?.installUpdate;
  const newer = !!asset && !!installed && compareVersions(asset.version, installed) > 0;

  return (
    <div className="panel">
      <h2>Aggiornamenti</h2>
      <p className="muted">
        App {appKind === 'android' ? 'Android' : 'desktop'} installata: <b>{installed ? `v${installed}` : 'versione sconosciuta'}</b>
        {latest && <> · ultima versione: <b>v{latest}</b></>}
      </p>
      {state === 'checking' && <p className="muted small">Controllo degli aggiornamenti…</p>}
      {state !== 'checking' && !asset && state !== 'error' && <p className="muted small">Nessun file per questo dispositivo nell'ultima release.</p>}
      {state === 'idle' && asset && !newer && installed && <div className="notice ok">L'app è aggiornata.</div>}
      {state === 'working' && (
        <div className="update-progress" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct}>
          <i style={{ width: `${pct}%` }} />
          <span>{pct < 100 ? `Download ${pct}%` : "Avvio dell'installazione…"}</span>
        </div>
      )}
      {msg && <div className={'notice ' + (state === 'error' ? 'err' : 'ok')}>{msg}</div>}
      <div className="update-actions">
        {asset && (newer || !installed) && canSelf && state !== 'working' && state !== 'done' && (
          <button className="btn primary" onClick={run}>Aggiorna a v{asset.version}</button>
        )}
        {asset && (newer || !installed) && !canSelf && (
          <a className="btn primary" href={asset.url}>Scarica v{asset.version}</a>
        )}
        {asset && !newer && installed && canSelf && state === 'idle' && (
          <button className="btn secondary" onClick={run}>Reinstalla v{asset.version}</button>
        )}
        <button className="btn secondary" onClick={check} disabled={state === 'checking' || state === 'working'}>Controlla di nuovo</button>
      </div>
      {!canSelf && <p className="muted small">Questa versione dell'app desktop non si aggiorna da sola: installa la nuova versione una volta, poi basterà un click.</p>}
    </div>
  );
}

/** Riga con la versione: toccata 7 volte di seguito apre la sezione privata (solo per il proprietario). */
function VersionLine() {
  const nav = useNavigate();
  const taps = useRef({ n: 0, at: 0 });
  const tap = () => {
    const now = Date.now();
    taps.current = { n: now - taps.current.at < 1500 ? taps.current.n + 1 : 1, at: now };
    if (taps.current.n < 7) return;
    taps.current.n = 0;
    // per gli altri account il server risponde "non trovato" e non succede nulla
    api('/vault/status').then(() => nav('/vault')).catch(() => {});
  };
  return <p className="muted small version-line" onClick={tap}>MyVideo v{APP_VERSION}</p>;
}

export default function Account() {
  const { user, signOut } = useAuth();
  const [cur, setCur] = useState('');
  const [n1, setN1] = useState('');
  const [n2, setN2] = useState('');
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [server, setServerInput] = useState(getServer());

  const change = async (e: React.FormEvent) => {
    e.preventDefault();
    if (n1 !== n2) { setMsg({ ok: false, text: 'Le nuove password non coincidono' }); return; }
    try {
      const r = await api<{ token: string }>('/auth/password', { body: { currentPassword: cur, newPassword: n1 } });
      setToken(r.token);
      setMsg({ ok: true, text: 'Password aggiornata. Gli altri dispositivi dovranno rifare l\'accesso.' });
      setCur(''); setN1(''); setN2('');
    } catch (err: any) {
      setMsg({ ok: false, text: err.message });
    }
  };

  return (
    <main className="narrow">
      <h1>Impostazioni</h1>
      <p className="muted">{user?.email} · {user?.role === 'admin' ? 'Amministratore' : 'Utente'}</p>

      <form onSubmit={change} className="panel">
        <h2>Cambia password</h2>
        {msg && <div className={'notice ' + (msg.ok ? 'ok' : 'err')}>{msg.text}</div>}
        <input type="password" placeholder="Password attuale" autoComplete="current-password" value={cur} onChange={(e) => setCur(e.target.value)} required />
        <input type="password" placeholder="Nuova password (min. 5 caratteri)" autoComplete="new-password" minLength={5} value={n1} onChange={(e) => setN1(e.target.value)} required />
        <input type="password" placeholder="Ripeti la nuova password" autoComplete="new-password" minLength={5} value={n2} onChange={(e) => setN2(e.target.value)} required />
        <button className="btn primary" type="submit">Aggiorna password</button>
      </form>

      {isNative && (
        <div className="panel">
          <h2>Server</h2>
          <ServerInput value={server} onChange={setServerInput} />
          <button className="btn secondary" onClick={() => { setServer(server); signOut(); }}>Salva e riaccedi</button>
        </div>
      )}

      {appKind && <UpdatePanel />}

      <div className="panel">
        <button className="btn secondary" onClick={signOut}>Esci</button>
        <VersionLine />
      </div>
    </main>
  );
}
