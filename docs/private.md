# Sezione privata

Un secondo catalogo, nascosto, per video e immagini presi da altre librerie Seafile. Esiste solo per l'account proprietario del server.

## Come si apre

1. Accedi con l'account proprietario e vai in **Impostazioni e account** (nell'app Android: avatar in alto, poi Impostazioni).
2. Tocca **7 volte di seguito** la riga con la versione (`MyVideo vX.Y.Z`).
3. La prima volta scegli la password della sezione (minimo 5 caratteri), poi inserisci quella.

Per gli altri account, amministratore compreso se non è il proprietario, toccare la versione non fa nulla e le API rispondono "non trovato".

La sezione si richiude: con il lucchetto, uscendone, riavviando o ricaricando l'app, o dopo più di un minuto con l'app in secondo piano (non durante la riproduzione). La chiave di sblocco vale al massimo 6 ore.

## Collegare le librerie

Nella sezione, ⚙ **Impostazioni**: incolla uno o più link di condivisione Seafile (senza password), uno per riga, e premi **Salva**. **Rileggi** aggiorna l'elenco; la rilettura avviene anche insieme alla scansione periodica (`SCAN_INTERVAL_HOURS`).

## Cosa si vede

- Una riga per cartella, più *Continua a guardare* e *Aggiunti di recente*; **Tutti** apre la cartella intera; la casella in alto cerca per nome o cartella.
- **Video**: stesso lettore del catalogo (web/desktop con audio e sottotitoli, VLC nell'app Android), con precedente/successivo dentro la cartella.
- **Immagini**: visore a tutto schermo con frecce e scorrimento; il tasto indietro lo chiude.
- **Copertine**: un'immagine con lo stesso nome del video (anche con `-poster`, `-cover`, `-thumb`) fa da copertina; `cover`, `folder`, `poster` o `copertina` valgono per i video della cartella senza copertina propria. Senza copertina il server ricava un fotogramma con ffmpeg.

## Separazione e riservatezza

- Niente TMDB: i nomi dei file non escono dal server.
- Nulla compare in home, ricerca, amministrazione, cronologia o statistiche.
- Non c'è il download sul dispositivo (modalità offline).
- Link, elenco e miniature (`vault-thumbs/`, sottotitoli estratti in `subs/`) stanno in `/data`, **non cifrati**: chi ha accesso ai file del NAS può leggerli.
- Il lettore VLC esterno (web e desktop) può conservare nella propria cronologia gli indirizzi aperti.

## Password dimenticata

Nella schermata di blocco, **Password dimenticata**: con la password dell'account si azzera la sezione (password, link, elenco). I file su Seafile non vengono toccati.

## Proprietario

Il codice riconosce l'account proprietario da un'impronta SHA-256 dell'email (l'indirizzo non è nel repository). La variabile `VAULT_OWNER_EMAIL` permette di indicarne un altro.
