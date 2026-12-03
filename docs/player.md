# Lettore web e desktop (stile Netflix)

Nel browser e nell'app desktop (che mostra la stessa interfaccia) il video è un `<video>` senza controlli nativi con sopra i controlli di `web/src/components/PlayerControls.tsx`, pagina `web/src/pages/Watch.tsx`. Sul telefono il lettore è quello nativo descritto in [android-app.md](android-app.md).

## Controlli

- **In alto**: freccia indietro, titolo della serie e episodio.
- **Barra di avanzamento rossa** (si ingrandisce al passaggio del mouse): parte già riprodotta in rosso, parte caricata in grigio chiaro, anteprima del tempo sotto il cursore, clic o trascinamento per spostarsi; a destra il tempo rimanente.
- **Riga dei comandi**: play/pausa, indietro 10 s, avanti 10 s, volume (il cursore compare al passaggio del mouse; volume e muto sono ricordati), titolo al centro; a destra prossimo episodio, **Episodi**, **velocità** (0.5x, 0.75x, normale, 1.25x, 1.5x, 2x) e schermo intero.
- **Audio e sottotitoli** (icona del fumetto, accanto alla velocità): pannello a due colonne come Netflix, a sinistra le lingue audio e a destra i sottotitoli (con *Disattivati*); la voce in uso ha la spunta rossa. Il pulsante è sempre presente, come nell'app Android: con una sola traccia mostra quella, mentre le tracce si caricano mostra "Lettura delle tracce…" e se `/api/tracks` non risponde lo segnala. Vedi [Audio e sottotitoli](#audio-e-sottotitoli).
- **Formato schermo** (icona del riquadro, tasto **A** per scorrere i formati): *Adatta* (predefinito, `object-fit: contain`), *Riempi* (ritaglia, `cover`), *Stira* (`fill`), e le proporzioni forzate *16:9*, *4:3*, *21:9*, *1.85:1*: il video viene stirato in un riquadro centrato con quel rapporto (`data-ar="ratio"` e variabile CSS `--ar` sul `<video>`, vedi `ASPECTS` / `applyAspect` in `PlayerControls.tsx`). La scelta resta per la sessione (`sessionStorage` `mv_aspect`), quindi vale anche per gli episodi successivi.
- **Episodi**: pannello con l'elenco della serie, selettore di stagione/saga, episodio in corso evidenziato; un clic apre l'episodio.
- **Prossimo episodio**: pulsante in basso a destra quando manca l'**8%** della durata (`NEXT_BUTTON_FRACTION`, circa 2 minuti su 25 minuti); a fine episodio parte comunque il successivo.
- Con il **mouse**: un clic sul video mette in pausa o riprende, il doppio clic attiva lo schermo intero. Su **schermi touch** (telefono, tablet) un tocco mostra o nasconde i comandi, senza mettere in pausa (la pausa si fa col pulsante), come l'app Netflix. I comandi e il cursore si nascondono dopo 3 s senza movimento (restano in pausa o con un menu aperto); il cerchio rosso indica il caricamento.

## Scorciatoie da tastiera

| Tasto | Azione |
|---|---|
| Spazio, K | Pausa / riprendi |
| ← / J | Indietro di 10 s |
| → / L | Avanti di 10 s |
| ↑ / ↓ | Volume +/- 10% |
| M | Muto |
| F | Schermo intero |
| A | Formato schermo successivo |
| 0-9 | Salta allo 0%-90% del video |
| Maiusc+N | Prossimo episodio |
| Esc | Esci dallo schermo intero / torna indietro |

## Dettagli
- Il `<video>` resta in `Watch.tsx` (avanzamento ogni 10 s, fine episodio, chiusura del flusso di rete all'uscita, statistiche); `PlayerControls` legge lo stato dal video tramite gli eventi (`timeupdate`, `progress`, `play`, `pause`, ...) e lo comanda.
- I formati che il browser non legge (avi, rmvb, ...) mostrano la schermata "Apri in VLC" (vedi [desktop-app.md](desktop-app.md)).
- `/api/play/:fileId` fornisce `seriesTitle`, `episodes` (con il nome della saga) e `nextFileId` per il pannello Episodi e il pulsante Prossimo.

## Audio e sottotitoli

All'apertura di un video la pagina chiede `GET /api/tracks/:fileId` (al massimo 6 s di attesa, poi parte comunque). Il server legge le tracce con **ffprobe** (una volta per file, poi dalla tabella `media_info`) e cerca i **sottotitoli esterni** nella stessa cartella di Seafile.

- **Nomi delle tracce**: lingua in italiano dal tag del file (`ita` -> *Italiano*, `jpn` -> *Giapponese*...), più il titolo della traccia se aggiunge qualcosa (es. *Inglese (Commento del regista)*), il formato 5.1/7.1 per l'audio, *forzati* / *CC* per i sottotitoli. Nomi uguali diventano *Italiano*, *Italiano 2*.
- **Sottotitoli esterni**: file `.srt`, `.vtt`, `.ass`, `.ssa` con lo stesso nome del video, con la lingua facoltativa prima dell'estensione (`Film.srt`, `Film.ita.srt`, `Film.en.forced.srt`); se nella cartella c'è un solo video vengono presi tutti i sottotitoli della cartella. Codifica UTF-8, UTF-16 o Windows-1252 (tipica degli SRT italiani).
- **Sottotitoli interni** (testo: SRT, ASS, WebVTT, mov_text): estratti con ffmpeg e salvati in `DATA_DIR/subs/`. La prima estrazione legge tutto il file e può richiedere qualche minuto: dopo 20 s il server risponde `202` (Cloudflare chiude le richieste oltre i 100 s) e il lettore riprova ogni 3 s mostrando "Caricamento dei sottotitoli…". Le volte successive sono immediati, per tutti gli utenti. I sottotitoli in formato immagine (PGS dei Blu-ray, VobSub dei DVD) il browser non li può mostrare: il pannello lo segnala e rimanda all'app Android o a VLC.
- **Disegno**: i sottotitoli non usano `<track>` ma un livello sopra il video (`.nf-subs`) aggiornato 10 volte al secondo; sono bianchi con contorno scuro, mantengono corsivo/grassetto/sottolineato e salgono sopra la barra quando i comandi sono visibili. Funzionano anche a schermo intero e con il flusso remux.
- **Cambio lingua audio**: il browser riproduce da solo solo la traccia predefinita del file, e non decodifica AC3, E-AC3, DTS, TrueHD. Per le altre tracce il lettore usa:
  1. l'API `video.audioTracks` del browser, se c'è (Safari; app desktop, dove è attivata con l'opzione di Chromium `AudioVideoTracks`) e la traccia è in un formato che il browser legge;
  2. altrimenti il **flusso remux** del server: `GET /api/remux/:fileId?audio=N&start=S` restituisce `{ url, offset }`, dove `offset` è il fotogramma chiave da cui parte il flusso (trovato con ffprobe); `/api/stream/:fileId/remux` invia un MP4 frammentato con il video **copiato** (H.264, HEVC, VP9, AV1: niente ricodifica) e l'audio scelto convertito in AAC stereo (copiato se è già AAC/MP3). Il NAS converte solo l'audio, un lavoro leggero.

  Con il remux tempo, durata e barra passano da un "orologio del film" (`MediaClock` in `PlayerControls.tsx`): tempo = `offset` + tempo del video, durata da ffprobe. Un salto dentro la parte già caricata è immediato; fuori riavvia il flusso da quel punto (dopo 350 ms, per non riavviarlo a ogni pressione di tasto).
- **Audio non supportato dal browser**: se la traccia predefinita è AC3/DTS il video parte direttamente col remux; se il browser dà comunque errore sul file originale, il lettore prova il remux prima di mostrare la schermata "Apri in VLC".
- **Preferenze ricordate** (come Netflix, per dispositivo, in `localStorage`): `mv_audio_lang` (lingua audio scelta) e `mv_sub_lang` (lingua dei sottotitoli, oppure `off`). Al video successivo vengono scelti l'audio nella lingua preferita (se c'è, altrimenti la traccia predefinita) e i sottotitoli nella lingua preferita; con i sottotitoli disattivati si attivano solo eventuali sottotitoli **forzati** nella lingua dell'audio (cartelli, dialoghi in altre lingue).
- **Senza ffmpeg** sul server (installazioni fuori da Docker) il pannello mostra solo i sottotitoli esterni e la traccia audio predefinita. Percorsi personalizzati: `FFMPEG_PATH`, `FFPROBE_PATH`.
