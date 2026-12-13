# Changelog

Formato basato su [Keep a Changelog](https://keepachangelog.com/it/1.1.0/), versioni semver.
Ogni commit incrementa la versione e viene pubblicato su GitHub con il tag `vX.Y.Z`.

## [0.12.1] - 2026-12-13
### Corretto
- Test del server eseguiti un file alla volta: su GitHub fallivano a volte con `database is locked`.

## [0.12.0] - 2026-12-13
### Aggiunto
- **Sezione privata**: catalogo separato di video e immagini da librerie Seafile impostate dall'app, riservato all'account proprietario e protetto da password. Si apre toccando 7 volte la versione nelle impostazioni (vedi `docs/private.md`).

## [0.11.4] - 2026-12-12
### Corretto
- **Avanzamento del download come anello**: durante il download l'icona diventa un anello che si riempie attorno al pulsante, con la percentuale al centro (film ed episodi). Tocco = annulla. In caso di errore compare il messaggio sotto i pulsanti.

## [0.11.3] - 2026-12-12
### Corretto
- Pulsante di download: l'icona non va piu' a capo ne' si stira sotto *Riprendi* e *La mia lista*; resta tonda, sulla stessa riga, a destra.
- Se il download non parte o si interrompe, sotto i pulsanti compare ora il messaggio dell'errore (prima la barra spariva senza spiegazioni).

## [0.11.2] - 2026-12-12
### Modificato
- **L'APK si compila in locale**, non piu' su GitHub: `scripts/build-apk.sh` lo firma con un keystore fisso (fuori dal repository) e `scripts/publish.sh` lo carica nella release. Risparmia i tempi della CI e, soprattutto, la firma resta sempre la stessa: gli aggiornamenti si installano sopra la versione precedente senza perdere dati (prima ogni build di GitHub aveva una chiave di debug diversa). Chi ha la 0.11.0/0.11.1 deve reinstallare una volta.

## [0.11.1] - 2026-12-12
### Modificato
- **Pulsante di download ridisegnato** (app Android): e' una icona sulla stessa riga di *Riprendi* e *La mia lista*, all'estremita' destra dello schermo. Al tocco compare la **barra di avanzamento** sotto i pulsanti (la percentuale e' scritta una volta sola) e l'icona permette di annullare; a fine download diventa l'icona verde di "scaricato". Stessa cosa per ogni episodio.

## [0.11.0] - 2026-12-12
### Aggiunto
- **Modalita' offline nell'app Android**: film ed episodi si scaricano sul telefono (pulsante **Scarica** nella pagina del titolo, per ogni episodio, per tutta la stagione o per il film) e si guardano senza connessione, come su Netflix. Nuova sezione **Scaricati** (barra in basso / menu in alto) con download in corso (avanzamento, annulla, riprova), spazio usato e libero, riproduzione, eliminazione di un file o di tutto un titolo. I download riprendono da dove si erano interrotti; i sottotitoli esterni `.srt` vengono scaricati insieme al video.
- **Statistiche e progressi anche offline**: il tempo guardato e il punto di visione di un video visto senza rete restano sul dispositivo in una coda e vengono inviati da soli appena il server e' raggiungibile (all'avvio, quando torna la rete, ogni minuto, a fine visione). Il server accetta ora visioni fino a 90 giorni indietro (prima 7).
- Senza server raggiungibile l'app si apre direttamente su *Scaricati* con l'ultimo utente noto; appena il server risponde torna normale.
### Modificato
- Se un file e' scaricato, il lettore usa la copia sul telefono anche online (nessun consumo di rete); episodi e "prossimo episodio" arrivano dal server se raggiungibile, altrimenti dai soli episodi scaricati.

## [0.10.0] - 2026-12-03
### Aggiunto
- **Aggiornamento con un click** dalle Impostazioni (menu del profilo → *Impostazioni e account*) nell'app Android e nell'app desktop: mostra la versione installata e l'ultima pubblicata; *Aggiorna* scarica il file della release GitHub con la barra di avanzamento e lo installa. Android apre la finestra di installazione di sistema (la prima volta chiede il permesso "Installa app sconosciute"); Windows installa in silenzio nella stessa cartella e riapre l'app; Linux (AppImage) sostituisce il file e si riavvia; macOS apre il `.dmg`. Le app desktop precedenti alla 0.10.0 vanno aggiornate a mano una volta.
- **Formato dello schermo** nel lettore web e desktop (nuovo pulsante accanto alla velocità, tasto **A**): Adatta, Riempi (ritaglia), Stira, 16:9, 4:3, 21:9, 1.85:1. La scelta resta per tutta la sessione. Su Android c'era già (icona in alto a destra).
### Modificato
- Il pulsante **Audio e sottotitoli** del lettore web/desktop è sempre visibile, come nell'app Android, anche se il file ha una sola traccia audio e nessun sottotitolo, mentre le tracce si caricano o se il server non riesce a leggerle (con un messaggio nel pannello).
- La pagina Account si chiama ora **Impostazioni**.

## [0.9.0] - 2026-12-02
### Aggiunto
- **Audio e sottotitoli come su Netflix nel lettore web e nell'app desktop**: nuovo pulsante accanto alla velocità con un pannello a due colonne (lingue audio a sinistra, sottotitoli con "Disattivati" a destra). Le tracce hanno nomi in italiano (*Italiano*, *Giapponese (5.1)*, *Inglese (forzati)*...).
- Sottotitoli interni al video (SRT/ASS/WebVTT, estratti una volta sola con ffmpeg e messi in cache) e **file di sottotitoli accanto al video** su Seafile (`Film.srt`, `Film.ita.srt`, `Film.en.forced.srt`, anche in codifica Windows-1252). Sono disegnati sopra il video, bianchi con contorno, e salgono sopra la barra quando i comandi sono visibili.
- Cambio della **lingua audio** nel browser: con l'API del browser dove esiste (Safari, app desktop), altrimenti con un flusso del server che copia il video e converte solo l'audio scelto in AAC. Lo stesso flusso fa partire con l'audio anche i file con audio AC3/DTS, che prima nel browser restavano muti o non partivano.
- **Lingua ricordata**: audio e sottotitoli scelti vengono riapplicati agli episodi e ai film successivi (web, desktop e Android). Con i sottotitoli disattivati si attivano solo i sottotitoli "forzati" nella lingua dell'audio.
- App Android: i sottotitoli esterni `.srt/.vtt/.ass` accanto al video compaiono nel pannello Audio e sottotitoli di VLC.
- Nuove API: `GET /api/tracks/:fileId`, `/api/subtitles/:fileId/:key`, `/api/subfile/:fileId/:n`, `/api/remux/:fileId`, `/api/stream/:fileId/remux`.
### Modificato
- L'immagine Docker include **ffmpeg** (circa 100 MB in più). Fuori da Docker si può indicare il percorso con `FFMPEG_PATH` / `FFPROBE_PATH`; senza ffmpeg restano disponibili i sottotitoli esterni.

## [0.8.1] - 2026-11-12
### Modificato
- App Android: un tocco sullo schermo non mette più in pausa: **mostra o nasconde i comandi** (come l'app Netflix). La pausa si fa con il pulsante play/pausa. Il doppio tocco e i gesti restano invariati. Lo stesso vale per il lettore web sui dispositivi touch; con il mouse (computer) il clic continua a mettere in pausa, come Netflix sul browser.
- Il pulsante "Prossimo episodio" compare quando manca l'**8%** della durata (prima 5%): circa 2 minuti su un episodio da 25 minuti. Vale su web, desktop e Android.
### Corretto
- Home da telefono: il titolo "Continua a guardare" (e le righe sotto) non si sovrappone più ai pulsanti Riproduci/Riprendi e Altre info dell'immagine in evidenza.

## [0.8.0] - 2026-11-12
### Aggiunto
- **Pagina Download** (`/download`, anche senza login; link nel menu del profilo e nella schermata di login): scarica l'APK Android e gli installer per Windows, macOS e Linux direttamente dal sito, con il sistema in uso evidenziato, le istruzioni di installazione e l'indirizzo del server da copiare. L'elenco viene dalle release GitHub (`GET /api/downloads`, in cache 10 minuti).
- **Lettore web e app desktop in stile Netflix**: controlli personalizzati con barra rossa e anteprima del tempo, indietro/avanti di 10 s, volume con cursore, titolo, prossimo episodio, pannello **Episodi** con selezione della stagione/saga, velocità (0.5x-2x), schermo intero, doppio clic per lo schermo intero e scorciatoie da tastiera (spazio/K, J/L e frecce, su/giù volume, M, F, 0-9, Maiusc+N).
- **Lettore Android in stile Netflix** con i colori dell'app (nero e rosso): al centro -10 / play-pausa / +10, in basso barra rossa con tempo rimanente e riga Blocca, Velocità, Episodi, Audio e sottotitoli, Prossimo episodio; pannello Episodi con stagioni/saghe e pannello Audio e sottotitoli a due colonne.
- Il pulsante **Prossimo episodio** compare quando manca il **5%** della durata (circa 1 minuto e 15 secondi su un episodio da 25 minuti), sul web, sul desktop e su Android.
- `GET /api/play/:fileId` restituisce anche `seriesTitle` ed `episodes` (con il nome della saga di ciascuno).
### Corretto
- App Android: guardando più episodi di fila si aprivano più lettori uno sopra l'altro e il tasto indietro andava premuto più volte. L'effetto che avvia VLC dipendeva dalla funzione di navigazione, che cambia a ogni passaggio, e riapriva anche l'episodio precedente; ora il lettore parte una sola volta per episodio. (Era probabilmente anche la causa del lettore "bloccato" a fine episodio.)

## [0.7.0] - 2026-11-07
### Aggiunto
- **Statistiche di visione**: pulsante "Statistiche" accanto al profilo e pagina dedicata con tempo guardato per giorno (o settimana), per ora del giorno, mappa di calore giorno-della-settimana x ora, titoli più guardati, tempo per singolo video con dettaglio giorno per giorno e cronologia delle sessioni con data e ora. Periodi: 7 / 30 / 90 giorni, anno, sempre.
- Ogni visione viene salvata nel database (`watch_sessions` e `watch_buckets`) dal web, dall'app desktop e dall'app Android (il lettore VLC conta i secondi realmente guardati e li invia alla chiusura). Si conta solo il tempo di riproduzione, non le pause.
- Esportazione dei dati in CSV e JSON (sessioni, per giorno, per giorno e ora, per video); gli amministratori possono esportare anche i dati di tutti gli utenti.
- Nuove API: `POST /api/watch`, `GET /api/stats`, `GET /api/stats/video/:fileId`, `GET /api/stats/export`.
### Nota
- Lo storico parte da questa versione: le visioni precedenti non sono ricostruibili.

## [0.6.0] - 2026-11-07
### Aggiunto
- **App desktop** (Electron, cartella `desktop/`): finestra con l'interfaccia di MyVideo collegata al tuo server. Al primo avvio chiede l'indirizzo (pulsanti http/https + host) e verifica che sia un server MyVideo. Installer: Windows (`MyVideo-Setup-X.Y.Z.exe`), macOS (`.dmg`) e Linux (`.AppImage`), pubblicati nelle release dal workflow *Release* (job `desktop`).
- Per i formati che il browser non legge (avi, rmvb, ...) l'app desktop apre il video direttamente in VLC, se installato (pulsante "Apri in VLC").
- Menu: Cambia server (Ctrl+Maiusc+S), Ricarica (F5), Indietro/Avanti (Alt+←/→), Schermo intero (F11), zoom. Ricorda dimensione e posizione della finestra; una sola istanza alla volta.
### Modificato
- `scripts/bump-version.mjs` e l'hook pre-commit allineano e controllano anche `desktop/package.json`.

## [0.5.0] - 2026-11-07
### Modificato
- Player Android ridisegnato sul modello di VLC per Android: barra superiore con indietro, titolo, audio, sottotitoli e velocità; in basso tempo trascorso, seekbar arancione e durata (un tocco sulla durata alterna il tempo rimanente); riga comandi con blocco, precedente, -10, play/pausa, +30, successivo e formato schermo.
### Aggiunto
- Gesti: scorrimento verticale a sinistra = luminosità, a destra = volume (con indicatore), scorrimento orizzontale = cerca nel video con anteprima del tempo, doppio tocco a sinistra/destra = -10 s / +30 s, tocco = pausa/riprendi.
- Blocco comandi (lucchetto), scelta della velocità da elenco (0.5x - 2x), formato schermo (adatta, schermo intero, riempi, 16:9, 4:3, originale), pulsante "Precedente" (il server restituisce `prevFileId`).

## [0.4.1] - 2026-11-07
### Corretto
- Player Android: a fine episodio il lettore non resta più bloccato sull'ultimo fotogramma. libVLC non sempre segnala la fine del file; ora un controllo ogni secondo riconosce lo stato terminale (Ended/Stopped/Error vicino alla fine) o il tempo fermo da 4 s negli ultimi 45 s, chiude il lettore e la web UI apre l'episodio successivo.

## [0.4.0] - 2026-11-07
### Aggiunto
- Player Android: tocco sullo schermo = pausa/riprendi; doppio tocco a sinistra = -10 s, a destra = +30 s; pulsante velocità (1x / 1.25x / 1.5x / 2x); pulsante "Prossimo" che passa all'episodio successivo.
- Cartelle unite in una serie unica con una stagione per sottocartella (Amministrazione -> Serie unica con stagioni). *A tutto reality* è già unita, con le stagioni in ordine cronologico (L'isola, Azione, Il tour, La vendetta dell'isola, All stars, Missione cosmo ridicola).
- Correzione manuale dell'abbinamento TMDB (Amministrazione -> Locandine e metadati): cerca su TMDB e scegli la scheda giusta; la scelta resta fissa nelle riscansioni.
### Corretto
- Locandine: *Dragon Ball* non viene più abbinato a *Dragon Ball Z* (i titoli identici hanno la precedenza), il refuso "Dragn Ball Kai" viene corretto e Kai cerca "Dragon Ball Z Kai". Dopo l'aggiornamento i titoli non bloccati a mano vengono ricercati di nuovo.
- Il selettore di stagione/saga è allineato a sinistra sotto "Episodi".
- Le stagioni sono sempre chiamate "stagioni" nel riepilogo del titolo.

## [0.3.0] - 2026-11-07
### Aggiunto
- Saghe/stagioni personalizzate per le serie con numerazione continua: regole "dall'episodio N inizia la saga X", editor in Amministrazione e regole predefinite per Dragon Ball (serie originale), Kai, Super e GT. Il dettaglio mostra le saghe nel selettore.
- App Android: nella schermata di collegamento un selettore rapido `https://` / `http://`; basta scrivere `myvideo.fplinio.it`. La scelta viene ricordata.
- Pulsante "Riprova" quando home o dettaglio non si caricano; le richieste API scadono dopo 20 secondi invece di restare in attesa all'infinito.
### Corretto
- Player web: all'uscita il video viene chiuso davvero (flusso di rete interrotto) e l'avanzamento viene salvato; evita connessioni rimaste aperte che potevano bloccare il caricamento delle pagine dopo il ritorno dal video.

## [0.2.0] - 2026-11-07
### Aggiunto
- Navigazione a pila con il tasto Indietro di Android: dal dettaglio di un titolo (o dal player) si torna alla schermata precedente (es. Home); dalle altre sezioni (Serie, Film, Lista, Cerca, Account, Admin) si torna alla Home; dalla Home compare "Uscire da MyVideo?" con Annulla/Esci.
### Modificato
- Il pulsante indietro del player web torna alla schermata di provenienza invece di aprire sempre il dettaglio del titolo.

## [0.1.3] - 2026-11-07
### Modificato
- La lunghezza minima della password scende da 8 a 5 caratteri (registrazione, primo avvio e cambio password).

## [0.1.2] - 2026-11-07
### Corretto
- Workflow Release: YAML non valido nel passo SDK Android (nome con `:` non tra virgolette) introdotto in 0.1.1; il tag v0.1.1 non ha prodotto alcuna release.

## [0.1.1] - 2026-11-07
### Corretto
- Workflow Release: il job APK usa l'SDK Android gia' presente sul runner (l'action `setup-android` falliva).

## [0.1.0] - 2026-11-07
### Aggiunto
- Prima versione: backend Node.js (Express + SQLite) con login email/password, registrazione al primo avvio
  (il primo utente diventa amministratore), approvazione degli altri utenti, cambio password.
- Scansione della libreria da una condivisione Seafile, riconoscimento automatico di film, serie e stagioni dai nomi di file e cartelle.
- Locandine, trame e sfondi da TMDB (chiave configurabile da env o dal pannello Admin).
- Streaming dei video dal NAS verso il client con proxy HTTP Range (nessuna transcodifica).
- Interfaccia web in stile Netflix: hero, righe orizzontali, "Continua a guardare", "La mia lista", dettaglio con episodi, ricerca, player.
- Pannello Admin: utenti, scansione, chiave TMDB, forzatura del tipo di cartella.
- Immagine Docker (porta unica) e `docker-compose.yml`.
- App Android (Capacitor) con lettore nativo libVLC per tutti i formati (avi, rmvb, mkv, ...).
- Workflow GitHub: CI, release con immagine Docker multi-architettura e APK firmato.
