# App Android (APK)

L'APK e' la stessa web UI impacchettata con **Capacitor** (`web/android/`, `appId it.fplinio.myvideo`) piu' un plugin nativo per riprodurre i video con **libVLC**.

## Come funziona

- Al primo avvio chiede l'**indirizzo del server**: due pulsanti `https://` / `http://` (la scelta viene ricordata) e un campo dove basta scrivere l'host, es. `myvideo.fplinio.it` (https, tunnel Cloudflare) oppure `192.168.1.10:8090` (http, rete locale). Se incolli un indirizzo completo, lo schema scritto prevale. Poi compare il login. Si puo' cambiare da Impostazioni o dalla pagina di login ("cambia server").
- L'app carica l'interfaccia dai file locali e parla con il server via API con token Bearer (CORS aperto sulle rotte `/api`). L'origine e' `http://localhost` (`androidScheme: 'http'`) cosi' funzionano sia server http (LAN) che https (Cloudflare).
- Il router usa gli hash (`#/title/3`) perche' le pagine sono file locali.
- **Riproduzione**: `Watch.tsx` chiama `VlcPlayer.play({ url, title, position })` (`web/src/native.ts`). Il plugin Java `VlcPlayerPlugin` apre `VlcPlayerActivity`, a schermo intero in orizzontale, con play/pausa, -10 s / +30 s, barra di avanzamento, scelta traccia audio e sottotitoli. Alla chiusura restituisce `{ position, duration }` in secondi; la UI salva l'avanzamento e, a fine episodio, passa al successivo.
- libVLC decodifica sul telefono (HW se possibile): nessun carico sul NAS. Legge mkv, avi, rmvb, HEVC, AC3/DTS ecc.
- Gli ABI inclusi sono `arm64-v8a` e `armeabi-v7a` (APK piu' leggero; niente x86).

## Il lettore (`VlcPlayerActivity`)

Interfaccia costruita in codice (nessun layout XML) con i comandi di Netflix e i colori dell'app: sfondo nero, accento rosso `#E50914`; icone vettoriali in `res/drawable/ic_pl_*.xml`.

| Zona | Contenuto |
|---|---|
| In alto | freccia indietro, titolo della serie e, sotto, episodio (`S2:E21 - titolo`), **formato schermo** (ogni tocco passa al successivo: Adatta, Schermo intero, Riempi, 16:9, 4:3, Originale, con il nome in sovrimpressione) |
| Al centro | -10 s, play/pausa grande, +10 s |
| In basso | tempo trascorso, **barra rossa**, tempo rimanente (un tocco alterna rimanente e durata); sotto, una riga di pulsanti con icona e testo: **Blocca**, **Velocità** (0.5x-2x), **Episodi** (solo serie), **Audio e sottotitoli**, **Prossimo ep.** (se esiste) |
| Pulsante flottante | "Prossimo episodio": compare quando manca l'**8%** della durata (`NEXT_BUTTON_FRACTION`) |

I comandi si nascondono dopo 4 s in riproduzione e restano visibili in pausa.

- **Episodi**: finestra con l'elenco degli episodi (selettore di stagione/saga se ce n'è più di una), quello in corso è evidenziato; toccando un episodio il lettore si chiude e la web UI apre quello scelto.
- **Audio e sottotitoli**: una finestra a due colonne (tracce audio e sottotitoli, con "Disattivato") che applica la scelta subito. Oltre alle tracce interne (anche i sottotitoli immagine PGS/VobSub, che VLC disegna) compaiono i **sottotitoli esterni** `.srt/.vtt/.ass` accanto al video su Seafile: la web UI li chiede a `GET /api/tracks/:fileId?probe=0` e li passa al plugin (`subtitles`, JSON `[{ url, label }]`); VLC li aggiunge come tracce (`Media.addSlave`) scaricandoli da `/api/subfile/:fileId/:n`.
- **Lingua ricordata**: la scelta viene salvata (`SharedPreferences` `myvideo_player`, chiavi `audio` e `spu`: la lingua letta dal nome VLC della traccia, es. `[Italiano]`, oppure `off`) e riapplicata all'episodio successivo appena VLC rende disponibili le tracce (eventi `Playing` / `ESAdded`; per i sottotitoli si riprova per 8 s, perché quelli esterni arrivano dopo).
- **Blocca**: nasconde i comandi e disattiva i gesti; resta solo il lucchetto per sbloccare, e il tasto indietro non esce finché è bloccato.

| Gesto | Effetto |
|---|---|
| Tocco | Mostra / nascondi i comandi (la pausa si fa col pulsante play/pausa, come l'app Netflix) |
| Doppio tocco a sinistra / destra | -10 s / +30 s (messaggio in alto) |
| Scorrimento verticale a sinistra | Luminosità (indicatore; ripristinata all'uscita) |
| Scorrimento verticale a destra | Volume di sistema (indicatore) |
| Scorrimento orizzontale | Cerca nel video (tutta la larghezza = 90 s), si applica al rilascio |

### Scambio con la web UI
`Watch.tsx` chiama `VlcPlayer.play({ url, title, position, hasNext, currentId, seriesTitle, episodes, subtitles })` (`episodes` = JSON con `id, season, episode, title, seasonName`). Alla chiusura il plugin restituisce `{ position, duration, next, goto, watched, startedAt, endedAt }`: la UI salva l'avanzamento, invia i secondi guardati a `POST /api/watch` ([statistiche](statistics.md)) e apre `goto` (episodio scelto dal pannello), il successivo (`next` o fine episodio) oppure torna indietro.

**Un solo avvio per episodio** — l'effetto che chiama `VlcPlayer.play` in `Watch.tsx` deve dipendere solo da `play` (e usa `navRef` per navigare). Se dipendesse da `nav`, che cambia a ogni navigazione, il lettore verrebbe riaperto per l'episodio precedente a ogni passaggio, impilando più player (bug corretto in 0.8.0). Un `launched` ref impedisce comunque il doppio avvio per lo stesso file.

### Fine episodio
La fine viene rilevata in tre modi: evento libVLC `EndReached`; evento `Stopped` entro 3 s dalla fine; controllo di sicurezza ogni secondo (`endWatch`) che chiude il lettore se lo stato è Ended/Stopped/Error vicino alla fine oppure se, negli ultimi 45 s di video, il tempo non avanza da 4 s (in pausa non scatta). Serve perché libVLC non sempre invia `EndReached`. Il lettore somma anche i secondi realmente guardati (`watchTick`, solo in primo piano) per le statistiche.

## Modalita' offline (download)

Solo nell'app Android. Il plugin nativo `OfflinePlugin` (`web/src/offline.ts`) scarica i file da `/api/stream/:id` in `files/offline/<fileId>.<ext>` (memoria privata dell'app, non visibile ad altre app e cancellata con la disinstallazione). Il download usa un `.part` con header `Range`, quindi dopo un'interruzione (rete, app chiusa) *Riprova* riparte dal punto raggiunto; tiene un wake lock durante il trasferimento. La coda e' sequenziale (un file alla volta).

- **Dove**: pulsante *Scarica* nella pagina del titolo (film; ogni episodio; *Scarica la stagione*). Il pulsante e' un'icona (`DownloadButton`): per il film sta sulla riga di *Riprendi* / *La mia lista*, a destra; per gli episodi a destra della riga. Al tocco l'icona diventa un **anello di avanzamento** con la percentuale al centro (tocco = annulla; `DownloadBar` mostra solo il messaggio in caso di errore); a fine download diventa l'icona verde "scaricato". Un tocco su un file scaricato lo elimina. La sezione **Scaricati** (`/offline`) mostra download in corso, spazio, file per titolo (locandina in cache locale) e permette di riprodurre/eliminare.
- **Dati**: l'elenco (metadati, percorso, punto di visione) e' in `localStorage` (`mv_offline`); `reconcile()` lo allinea ai file davvero presenti. I sottotitoli esterni sono salvati come `<id>.sN.srt` e passati a VLC come `file://`.
- **Riproduzione**: `Watch.tsx` usa `file://...` se il file e' scaricato. Con server raggiungibile prende da `/api/play/:id` episodi e prossimo episodio (con timeout di 4 s); senza server costruisce tutto dai file scaricati (`localPlay`: prossimo/precedente = episodi scaricati dello stesso titolo).
- **Senza server**: all'avvio, se `/auth/me` non risponde e c'e' un utente salvato (`mv_user`), l'app entra comunque (`offline` in `auth.tsx`) e apre *Scaricati*; ogni 20 s riprova a raggiungere il server.
- **Statistiche e progressi**: `web/src/watch.ts` mette in coda (`mv_sync_queue`) le richieste `POST /api/watch` e `POST /api/progress` che non arrivano (errore di rete o 5xx) e le reinvia con `flushQueue()` all'avvio, all'evento `online`, ogni 60 s e a fine visione. Le sessioni hanno un `sessionId` fisso, quindi un reinvio non raddoppia i secondi. Per i progressi resta in coda solo l'ultimo punto di ogni file. Vedi [statistiche](statistics.md).

Limiti: i sottotitoli interni al video funzionano (sono nel file), ma non c'e' scarico separato di altre tracce; non e' prevista l'eliminazione automatica dopo la visione.

## Tasto Indietro (navigazione a pila)

`web/src/components/BackHandler.tsx` intercetta il tasto indietro di Android (`@capacitor/app`, evento `backButton`) e applica queste regole in base alla schermata corrente:

| Schermata | Indietro |
|---|---|
| Dettaglio titolo `/title/:id`, player `/watch/:id` | schermata precedente nella pila (`navigate(-1)`); se la pagina e' stata aperta senza cronologia, Home |
| Serie, Film, Lista, Cerca, Impostazioni, Admin | Home |
| Home | dialogo "Uscire da MyVideo?" -> *Esci* chiude l'app, *Annulla* (o un altro Indietro) chiude il dialogo |

Il cambio episodio automatico nel player usa `replace`, quindi non riempie la pila: dal player, Indietro porta sempre alla schermata da cui si e' partiti. Sul web il tasto indietro del browser resta quello normale.

## Ottenere l'APK

Ogni versione pubblica su GitHub Releases un file `MyVideo-<versione>.apk` (workflow *Release*, job `apk`). Scaricalo dal telefono e installalo (serve consentire le "app da origini sconosciute").

### Aggiornamento con un click
In **Impostazioni** (menu del profilo → *Impostazioni e account*) il riquadro *Aggiornamenti* confronta la versione dell'app (quella della web UI impacchettata) con l'ultima release (`/api/downloads`). **Aggiorna a vX.Y.Z** usa il plugin nativo `AppUpdatePlugin` (`AppUpdate.install({ url })`, `web/src/update.ts`): scarica l'APK nella cache (`cache/updates/`, eventi `progress` per la barra) seguendo i redirect di GitHub e apre la finestra di installazione di Android tramite `FileProvider`. Serve il permesso `REQUEST_INSTALL_PACKAGES`: la prima volta si apre l'impostazione "Installa app sconosciute" per MyVideo; dopo averla attivata si preme di nuovo *Aggiorna*. Si accettano solo indirizzi `https://github.com/jstPlink/MyVideo/releases/download/...apk`. Dalla 0.10.0 in poi basta un click; la 0.10.0 stessa va installata a mano.
Gli aggiornamenti si installano sopra la versione precedente perche' l'APK e' firmato sempre con la stessa chiave.

## Build e firma (in locale)

L'APK **non si compila su GitHub**: lo fa `scripts/build-apk.sh` sul PC dello sviluppatore (piu' veloce) e `scripts/publish.sh` lo carica nella release `vX.Y.Z` come `MyVideo-<versione>.apk` (output in `dist-apk/`, ignorato da git). Il workflow *Release* produce solo release, immagine Docker e installer desktop.

La firma usa un **keystore fisso** in `../MyVideo-keystore/` (cartella accanto al repository, mai committata): `myvideo-release.keystore` (alias `myvideo`) e `PASSWORD.txt`. Essendo sempre la stessa chiave, ogni APK si installa sopra il precedente (anche con *Aggiorna* dall'app) mantenendo dati e login. Il percorso si puo' cambiare con `KEYSTORE_DIR`. Per crearlo su un altro PC: `keytool -genkeypair -keystore myvideo-release.keystore -alias myvideo -keyalg RSA -keysize 2048 -validity 10000` e scrivere la password in `PASSWORD.txt` (riga `password store/chiave: ...`).
**Conserva una copia del keystore**: se lo perdi, gli utenti dovranno disinstallare e reinstallare l'app.

Servono JDK 21 e Android SDK (`web/android/local.properties` con `sdk.dir`). Comando: `bash scripts/build-apk.sh` (esegue `npm ci`, build web, `cap sync` e `gradlew assembleRelease`; `versionName` da `VERSION`, `versionCode = major*10000 + minor*100 + patch`).

## Icone

Sorgenti SVG in `web/assets/`; rigenerazione: `cd web && npx capacitor-assets generate --android --iconBackgroundColor '#141414'`.
