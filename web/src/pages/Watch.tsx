import { useCallback, useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate, useParams } from 'react-router-dom';
import { absolute, api, getToken, isNative, vaultHeaders } from '../api';
import { VlcPlayer } from '../native';
import { WatchTracker, flushQueue, newSessionId, pendingProgress, saveProgress, sendWatch } from '../watch';
import { getOffline, titleItems, toFileUrl, type OfflineItem } from '../offline';
import PlayerControls, { type Episode, type MediaClock } from '../components/PlayerControls';
import { BROWSER_AUDIO, containerDefault, initialAudio, initialSub, rememberAudio, rememberSub, type Cue, type Tracks } from '../tracks';

interface Desktop { isDesktop: boolean; openInVlc: (url: string) => Promise<{ ok: boolean; error?: string }> }
const desktop: Desktop | undefined = (window as unknown as { myvideoDesktop?: Desktop }).myvideoDesktop;

interface Play {
  fileId: number; titleId: number; ext: string; name: string; kind: string; title: string;
  streamPath: string; position: number; nextFileId: number | null; prevFileId: number | null;
  seriesTitle: string | null; episodes: Episode[];
  localUrl?: string; localSubs?: { url: string; label: string }[]; // file scaricato (modalita' offline)
}

/** Dati di riproduzione ricavati dal solo dispositivo (senza server): vale per i file scaricati. */
function localPlay(it: OfflineItem): Play {
  const list = titleItems(it.titleId);
  const i = list.findIndex((x) => x.fileId === it.fileId);
  return {
    fileId: it.fileId, titleId: it.titleId, ext: it.ext, name: it.name, kind: it.kind, title: it.title,
    streamPath: '', position: pendingProgress(it.fileId)?.position ?? (it.completed ? 0 : it.position),
    nextFileId: it.kind === 'series' ? list[i + 1]?.fileId ?? null : null,
    prevFileId: it.kind === 'series' ? list[i - 1]?.fileId ?? null : null,
    seriesTitle: it.kind === 'series' ? it.titleName : null,
    episodes: it.kind === 'series' ? list.map((x) => ({ id: x.fileId, season: x.season ?? 1, episode: x.episode, title: x.epTitle, seasonName: x.seasonName })) : [],
    localUrl: toFileUrl(it.path), localSubs: it.subs.map((s) => ({ url: toFileUrl(s.path), label: s.label })),
  };
}

// Formati che nessun browser riproduce: si passa direttamente a VLC.
const BROWSER_UNSUPPORTED = new Set(['avi', 'rmvb', 'wmv', 'flv', 'mpg', 'mpeg', 'm2ts', 'ts']);

/** Attiva una traccia audio con l'API del browser (Safari, app desktop); false se non disponibile. */
function nativeAudioSwitch(v: HTMLVideoElement, index: number, count: number): boolean {
  const at = (v as unknown as { audioTracks?: { length: number; [i: number]: { enabled: boolean } } }).audioTracks;
  if (!at || at.length !== count || count < 2) return false;
  for (let i = 0; i < at.length; i++) at[i].enabled = i === index;
  return true;
}
const hasNativeAudioTracks = typeof HTMLMediaElement !== 'undefined' && 'audioTracks' in HTMLMediaElement.prototype;

/** Punto di visione della sezione privata: niente coda offline ne' statistiche. */
function saveVaultProgress(fileId: number, position: number, duration: number) {
  api('/vault/progress', { body: { fileId, position, duration } }).catch(() => {});
}

/** Lettore. Con `vault` i video sono quelli della sezione privata. */
export default function Watch({ vault = false }: { vault?: boolean }) {
  const base = vault ? '/vault' : '';
  const home = vault ? '/vault' : '/';
  const save = vault ? saveVaultProgress : saveProgress;
  const { fileId } = useParams();
  const nav = useNavigate();
  const loc = useLocation();
  const [play, setPlay] = useState<Play | null>(null);
  const [error, setError] = useState('');
  const [failed, setFailed] = useState(false);
  const [vlcMsg, setVlcMsg] = useState('');
  const videoEl = useRef<HTMLVideoElement | null>(null);
  const trackerRef = useRef<WatchTracker | null>(null);
  const playRef = useRef<Play | null>(null);

  // ---- audio e sottotitoli
  const [tracks, setTracks] = useState<Tracks | null>(null);
  const [src, setSrc] = useState('');
  const [audioIdx, setAudioIdx] = useState(0);
  const [subKey, setSubKey] = useState<string | null>(null);
  const [cues, setCues] = useState<Cue[] | null>(null);
  const [subStatus, setSubStatus] = useState('');
  const [audioStatus, setAudioStatus] = useState('');
  const [tracksState, setTracksState] = useState<'loading' | 'ok' | 'error'>('loading');
  const tracksRef = useRef<Tracks | null>(null);
  tracksRef.current = tracks;
  const audioRef = useRef(0);
  const modeRef = useRef<'direct' | 'remux'>('direct'); // remux: flusso del server con la traccia audio scelta
  const offsetRef = useRef(0); // secondo del film da cui parte il flusso remux
  const pendingSeek = useRef<number | null>(null);
  const remuxSeq = useRef(0);
  const remuxTimer = useRef<number>();
  const clockRef = useRef<MediaClock>({ offset: 0, duration: 0, seek: () => {} });

  /** Tempo e durata del film (non del flusso: col remux il video parte da `offset`). */
  const times = useCallback((v: HTMLVideoElement) => {
    const d = modeRef.current === 'remux' ? tracksRef.current?.duration || 0 : (Number.isFinite(v.duration) ? v.duration : 0);
    return { t: offsetRef.current + v.currentTime, d };
  }, []);

  // Quando il <video> esce dalla pagina: salva il punto raggiunto e chiude davvero il flusso di rete
  // (altrimenti il browser lascia la connessione aperta e le richieste successive possono bloccarsi).
  const setVideo = useCallback((el: HTMLVideoElement | null) => {
    const old = videoEl.current;
    if (!el && old) {
      try {
        const p = playRef.current;
        const { t, d } = times(old);
        if (p && d) save(p.fileId, t, d);
        old.pause();
        old.removeAttribute('src');
        old.load();
      } catch { /* gia' rimosso */ }
    }
    videoEl.current = el;
  }, [times, save]);
  const lastSave = useRef(0);
  const playerRef = useRef<HTMLDivElement>(null);

  // Pila di navigazione: si torna alla schermata da cui si e' partiti; se la pagina e' stata aperta
  // direttamente (nessuna cronologia) si ripiega sul dettaglio del titolo.
  const back = useCallback(() => {
    if (loc.key !== 'default') nav(-1);
    else nav(vault || !play ? home : `/title/${play.titleId}`, { replace: true });
  }, [play, nav, loc.key, vault, home]);
  const backRef = useRef(back);
  backRef.current = back;

  useEffect(() => {
    setPlay(null); setError(''); setFailed(false);
    const local = isNative && !vault ? getOffline(Number(fileId)) : null;
    // file scaricato: si usa la copia sul dispositivo; il server (se raggiungibile) da' episodi e prossimo episodio aggiornati
    api<Play>(`${base}/play/${fileId}`, { timeout: local ? 4000 : undefined })
      .then((p) => (local ? { ...p, localUrl: toFileUrl(local.path), localSubs: local.subs.map((s) => ({ url: toFileUrl(s.path), label: s.label })), position: pendingProgress(p.fileId)?.position ?? p.position } : p))
      .catch((e) => { if (!local) throw e; return localPlay(local); })
      .then(setPlay)
      .catch((e) => setError(e.message));
  }, [fileId, base, vault]);

  playRef.current = play;
  const streamUrl = play ? absolute(play.streamPath) : '';

  // App Android: lettore nativo libVLC (tutti i formati, decodifica sul telefono).
  // IMPORTANTE: l'effetto dipende solo da `play`. Se dipendesse da `nav` (che cambia a ogni navigazione)
  // il lettore verrebbe riaperto per l'episodio precedente a ogni passaggio, impilando piu' player.
  const navRef = useRef(nav);
  navRef.current = nav;
  const launched = useRef<number | null>(null);
  useEffect(() => {
    if (!play || !isNative) return;
    if (launched.current === play.fileId) return;
    launched.current = play.fileId;
    const episodesJson = JSON.stringify((play.episodes || []).map((e) => ({ id: e.id, season: e.season, episode: e.episode, title: e.title, seasonName: e.seasonName })));
    // sottotitoli esterni (.srt accanto al video): VLC li aggiunge alle tracce interne
    const subsJson = play.localUrl
      ? Promise.resolve(JSON.stringify(play.localSubs || []))
      : api<Tracks>(`${base}/tracks/${play.fileId}?probe=0`, { timeout: 5000 })
        .then((t) => JSON.stringify(t.subtitles.filter((s) => s.url).map((s) => ({ url: absolute(s.url!), label: s.label }))))
        .catch(() => '[]');
    subsJson.then((subtitles) => VlcPlayer.play({
      url: play.localUrl || streamUrl, title: play.title, position: play.position,
      hasNext: !!play.nextFileId, hasPrev: !!play.prevFileId,
      currentId: play.fileId, seriesTitle: play.seriesTitle || '', episodes: episodesJson, subtitles,
    }))
      .then((r) => {
        // statistiche: tempo realmente guardato nel lettore nativo
        if (!vault && r.watched && r.watched >= 3) {
          sendWatch({
            sessionId: newSessionId(), fileId: play.fileId,
            startedAt: r.startedAt || Date.now() - r.watched * 1000, endedAt: r.endedAt || Date.now(), seconds: r.watched,
          });
        }
        if (r.duration > 0) save(play.fileId, r.position, r.duration);
        void flushQueue(); // visioni fatte offline: partono ora se il server e' raggiungibile
        const done = r.duration > 0 && (r.position / r.duration > 0.92 || r.duration - r.position < 90);
        const go = (id: number) => navRef.current(`${base}/watch/${id}`, { replace: true });
        if (r.goto) go(r.goto);
        else if (r.prev && play.prevFileId) go(play.prevFileId);
        else if ((done || r.next) && play.nextFileId) go(play.nextFileId);
        else backRef.current();
      })
      .catch((e) => setError(e?.message || 'Impossibile avviare il lettore'));
  }, [play, streamUrl, base, vault, save]);

  /** Avvia (o riavvia da `t` secondi) il flusso rimpacchettato dal server con la traccia audio `ai`. */
  const startRemux = useCallback(async (ai: number, t: number) => {
    const p = playRef.current;
    if (!p) return;
    const seq = ++remuxSeq.current;
    try {
      const r = await api<{ url: string; offset: number }>(`${base}/remux/${p.fileId}?audio=${ai}&start=${Math.max(0, t).toFixed(2)}`);
      if (seq !== remuxSeq.current || playRef.current !== p) return;
      modeRef.current = 'remux';
      offsetRef.current = r.offset;
      pendingSeek.current = null;
      setSrc(absolute(r.url));
    } catch (e) {
      if (seq === remuxSeq.current) setAudioStatus('Cambio audio non riuscito: ' + (e as Error).message);
    }
  }, [base]);

  /** Passa alla traccia audio `ai` mantenendo il punto di visione. */
  const applyAudio = useCallback((ai: number) => {
    const tr = tracksRef.current;
    const v = videoEl.current;
    const p = playRef.current;
    if (!tr || !p || !tr.audio[ai]) return;
    audioRef.current = ai;
    setAudioIdx(ai);
    setAudioStatus('');
    const friendly = BROWSER_AUDIO.has(tr.audio[ai].codec);
    if (modeRef.current === 'direct' && v && friendly) {
      if (nativeAudioSwitch(v, ai, tr.audio.length)) return;
      if (ai === containerDefault(tr)) return;
    }
    if (tr.remux) { startRemux(ai, v ? times(v).t : p.position); return; }
    setAudioStatus('Nel browser questo file si ascolta solo con la traccia predefinita: per le altre usa l\'app Android o VLC.');
  }, [startRemux, times]);

  // Lettore web: legge le tracce (al massimo 6 s di attesa), poi sceglie la sorgente: il file originale,
  // oppure il flusso remux se l'audio scelto non e' quello che il browser riproduce da solo.
  useEffect(() => {
    if (!play || isNative) return;
    let alive = true;
    let started = false;
    setTracks(null); setSrc(''); setCues(null); setSubKey(null); setSubStatus(''); setAudioStatus(''); setTracksState('loading');
    tracksRef.current = null;
    modeRef.current = 'direct'; offsetRef.current = 0; remuxSeq.current++;
    const startAt = play.position > 5 ? play.position : 0;
    const direct = absolute(play.streamPath);
    const startDirect = () => { started = true; pendingSeek.current = startAt || null; setSrc(direct); };
    const timer = window.setTimeout(() => { if (alive && !started) startDirect(); }, 6000);
    api<Tracks>(`${base}/tracks/${play.fileId}`).then((tr) => {
      if (!alive) return;
      tracksRef.current = tr;
      setTracks(tr);
      setTracksState('ok');
      const ai = tr.audio.length ? initialAudio(tr) : 0;
      setSubKey(initialSub(tr, tr.audio[ai]?.lang ?? null));
      audioRef.current = ai;
      setAudioIdx(ai);
      if (started) { if (tr.audio.length && ai !== containerDefault(tr)) applyAudio(ai); return; }
      window.clearTimeout(timer);
      const a = tr.audio[ai];
      const directOk = !a || (BROWSER_AUDIO.has(a.codec) && (ai === containerDefault(tr) || hasNativeAudioTracks));
      if (directOk || !tr.remux) startDirect();
      else { started = true; startRemux(ai, startAt); }
    }).catch(() => {
      if (!alive) return;
      setTracksState('error');
      if (!started) { window.clearTimeout(timer); startDirect(); }
    });
    return () => { alive = false; window.clearTimeout(timer); };
  }, [play, base, startRemux, applyAudio]);

  // Sottotitoli scelti -> battute. Quelli interni al video richiedono un'estrazione che puo' essere lunga:
  // il server risponde 202 finche' non e' pronta e qui si riprova.
  useEffect(() => {
    if (!play || isNative || !subKey) { setCues(null); setSubStatus(''); return; }
    let alive = true;
    let retry: number | undefined;
    setCues(null);
    setSubStatus('');
    const slow = window.setTimeout(() => { if (alive) setSubStatus('Caricamento dei sottotitoli… la prima volta può richiedere qualche minuto.'); }, 1200);
    const load = () => {
      fetch(absolute(`/api${base}/subtitles/${play.fileId}/${subKey}`), { headers: { Authorization: `Bearer ${getToken()}`, ...(vault ? vaultHeaders() : {}) } })
        .then(async (r) => {
          const j = await r.json().catch(() => ({}));
          if (!alive) return;
          if (r.status === 202) { retry = window.setTimeout(load, 3000); return; }
          if (!r.ok) throw new Error(j.error || `Errore ${r.status}`);
          window.clearTimeout(slow);
          setCues(j.cues || []);
          setSubStatus(j.cues?.length ? '' : 'Questi sottotitoli sono vuoti.');
        })
        .catch((e) => { if (alive) { window.clearTimeout(slow); setSubStatus('Sottotitoli non disponibili: ' + e.message); } });
    };
    load();
    return () => { alive = false; window.clearTimeout(slow); window.clearTimeout(retry); };
  }, [play, subKey, base, vault]);

  // Orologio del film per i controlli: col remux i salti fuori dalla parte gia' caricata riavviano il flusso.
  clockRef.current = {
    offset: offsetRef.current,
    duration: modeRef.current === 'remux' ? tracks?.duration || 0 : 0,
    seek: (t: number) => {
      const v = videoEl.current;
      if (!v) return;
      if (modeRef.current !== 'remux') { v.currentTime = t; return; }
      const rel = t - offsetRef.current;
      for (let i = 0; i < v.buffered.length; i++) {
        if (rel >= v.buffered.start(i) && rel <= v.buffered.end(i) - 0.5) { v.currentTime = rel; return; }
      }
      // fuori dal caricato: nuovo flusso, con una breve attesa per non riavviarlo a ogni pressione di tasto
      window.clearTimeout(remuxTimer.current);
      remuxTimer.current = window.setTimeout(() => startRemux(audioRef.current, t), 350);
    },
  };

  const chooseSub = (key: string | null) => {
    setSubKey(key);
    rememberSub(key ? tracksRef.current?.subtitles.find((s) => s.key === key) || null : null);
  };
  const chooseAudio = (ai: number) => {
    const tr = tracksRef.current;
    if (tr?.audio[ai]) rememberAudio(tr.audio[ai]);
    applyAudio(ai);
  };

  // Salvataggio al volo del progresso (web)
  useEffect(() => {
    const onHide = () => {
      const v = videoEl.current;
      if (!play || !v) return;
      const { t, d } = times(v);
      if (d) save(play.fileId, t, d);
    };
    window.addEventListener('pagehide', onHide);
    return () => window.removeEventListener('pagehide', onHide);
  }, [play, times, save]);

  // Statistiche (web/desktop): conta i secondi di riproduzione e li invia al server
  useEffect(() => {
    if (!play || isNative || vault) return; // la sezione privata non entra nelle statistiche
    const tracker = new WatchTracker(play.fileId);
    trackerRef.current = tracker;
    const id = window.setInterval(() => {
      const v = videoEl.current;
      tracker.tick(!!v && !v.paused && !v.ended && v.readyState > 2);
    }, 1000);
    const onHide = () => tracker.flush();
    window.addEventListener('pagehide', onHide);
    return () => {
      window.clearInterval(id);
      window.removeEventListener('pagehide', onHide);
      tracker.flush();
      trackerRef.current = null;
    };
  }, [play, vault]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape' && !document.fullscreenElement) back(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [back]);

  if (error) return <div className="player-msg"><p>{error}</p><button className="btn secondary" onClick={() => nav(-1)}>Indietro</button></div>;
  if (!play) return <div className="player-msg"><p>Caricamento…</p></div>;
  if (isNative) return <div className="player-msg"><p>Apertura del lettore…</p></div>;

  const unsupported = failed || BROWSER_UNSUPPORTED.has(play.ext);

  if (unsupported) {
    return (
      <div className="player-msg">
        <h2>{play.title}</h2>
        <p>
          Il browser non riesce a riprodurre questo file (<b>.{play.ext}</b>).
          Aprilo con VLC, che legge qualsiasi formato, oppure usa l'app Android di MyVideo.
        </p>
        <div className="hero-actions center">
          {desktop ? (
            <button className="btn primary" onClick={async () => { const r = await desktop.openInVlc(streamUrl); setVlcMsg(r.ok ? 'Aperto in VLC.' : r.error || 'Impossibile aprire VLC'); }}>Apri in VLC</button>
          ) : (
            <a className="btn primary" href={`vlc://${streamUrl}`}>Apri in VLC</a>
          )}
          <button className="btn secondary" onClick={() => navigator.clipboard?.writeText(streamUrl)}>Copia indirizzo</button>
          <a className="btn secondary" href={streamUrl} download={play.name}>Scarica</a>
          <button className="btn secondary" onClick={back}>Indietro</button>
        </div>
        {vlcMsg && <p className="muted">{vlcMsg}</p>}
        <p className="muted small">In VLC: Media → Apri flusso di rete → incolla l'indirizzo.</p>
      </div>
    );
  }

  const gotoFile = (id: number) => nav(`${base}/watch/${id}`, { replace: true });
  const statusText = [audioStatus, subStatus].filter(Boolean).join(' ');

  return (
    <div className="player" ref={playerRef}>
      <video
        ref={setVideo}
        src={src || undefined}
        autoPlay
        playsInline
        onLoadedMetadata={(e) => {
          const v = e.currentTarget;
          if (pendingSeek.current != null) { v.currentTime = pendingSeek.current; pendingSeek.current = null; }
          // file originale con un audio diverso dal predefinito: API del browser oppure remux
          const tr = tracksRef.current;
          if (modeRef.current === 'direct' && tr && tr.audio.length && audioRef.current !== containerDefault(tr)) applyAudio(audioRef.current);
        }}
        onError={(e) => {
          // il browser non decodifica l'audio (AC3, DTS, ...) o il contenitore: si prova col remux del server
          const v = e.currentTarget;
          if (!src) return;
          if (modeRef.current === 'direct' && tracksRef.current?.remux) startRemux(audioRef.current, pendingSeek.current ?? times(v).t);
          else setFailed(true);
        }}
        onTimeUpdate={(e) => {
          const { t, d } = times(e.currentTarget);
          if (Date.now() - lastSave.current > 10000 && d) {
            lastSave.current = Date.now();
            save(play.fileId, t, d);
          }
        }}
        onPause={(e) => { const { t, d } = times(e.currentTarget); trackerRef.current?.flush(); if (d) save(play.fileId, t, d); }}
        onEnded={(e) => {
          const { d } = times(e.currentTarget);
          if (d) save(play.fileId, d, d);
          if (play.nextFileId) gotoFile(play.nextFileId);
          else back();
        }}
      />
      <PlayerControls
        videoRef={videoEl}
        containerRef={playerRef}
        title={play.title}
        seriesTitle={play.seriesTitle}
        currentId={play.fileId}
        episodes={play.episodes || []}
        hasNext={!!play.nextFileId}
        onBack={back}
        onNext={() => play.nextFileId && gotoFile(play.nextFileId)}
        onGoto={gotoFile}
        clockRef={clockRef}
        cues={cues}
        tracks={{
          // il pannello c'e' sempre (come nell'app Android), anche con una sola traccia o mentre le tracce si caricano
          audio: tracks?.audio || [], subtitles: tracks?.subtitles || [], audioIndex: audioIdx, subKey,
          onAudio: chooseAudio, onSub: chooseSub, imageSubs: tracks?.imageSubs || 0,
          status: tracksState === 'loading' ? 'Lettura delle tracce…'
            : tracksState === 'error' ? 'Tracce non disponibili: il video usa la traccia audio predefinita.' : statusText,
        }}
      />
    </div>
  );
}
