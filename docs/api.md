# API REST

Base: `/api`. Formato JSON. Autenticazione: header `Authorization: Bearer <token>` (tranne dove indicato). Errori: `{ "error": "messaggio" }`.

## Pubbliche

| Metodo | Percorso | Descrizione |
|---|---|---|
| GET | `/status` | `{ version, needsSetup, registration, seafileConfigured }` |
| POST | `/auth/register` | `{ email, password }`. Primo utente = admin (risponde con token). Poi: `active` (open), `pending` (202, `{pending:true}`) o 403 (closed) |
| POST | `/auth/login` | `{ email, password }` -> `{ token, user }`. 403 se in attesa/disabilitato, 429 dopo troppi tentativi |

## Download delle app (pubblico)

| Metodo | Percorso | Descrizione |
|---|---|---|
| GET | `/downloads` | `{ latest, releasesUrl, assets: [{ kind, arch, name, size, url, version, publishedAt }] }` dalle release GitHub (cache 10 min). Vedi [downloads.md](downloads.md) |

## Utente autenticato

| Metodo | Percorso | Descrizione |
|---|---|---|
| GET | `/auth/me` | Utente corrente |
| POST | `/auth/password` | `{ currentPassword, newPassword }` -> nuovo token (i vecchi decadono) |
| GET | `/home` | `{ hero, rows[], empty }` (righe: continua a guardare, lista, recenti, serie, cartelle) |
| GET | `/titles?kind=movie\|series&q=testo` | Elenco/ricerca (max 500) |
| GET | `/titles/:id` | Dettaglio, file/episodi con avanzamento, `resume`, `seasons` (nomi delle saghe, se definiti), titoli correlati |
| GET | `/mylist` | La mia lista |
| POST | `/mylist/:titleId` | Aggiunge/rimuove -> `{ inList }` |
| GET | `/play/:fileId` | `{ streamPath, title, position, nextFileId, prevFileId, seriesTitle, episodes[], ext, ... }` con token di streaming di 12 h |
| GET | `/stream/:fileId?t=<token>` | Video con supporto `Range` (anche con Bearer) |
| GET | `/tracks/:fileId` | Tracce: `{ ffmpeg, probed, duration, videoCodec, remux, audio: [{ index, lang, label, codec, default }], subtitles: [{ key, lang, label, forced, default, external, url? }], imageSubs }`. `key`: `e<N>` sottotitolo interno, `x<N>` file esterno (con `url` per VLC). `?probe=0` = solo sottotitoli esterni, senza ffprobe |
| GET | `/subtitles/:fileId/:key` | `{ cues: [{ s, e, t }] }` (secondi; testo con `<i>`, `<b>`, `<u>`). `202 { pending: true }` se l'estrazione dura oltre 20 s: riprovare |
| GET | `/subfile/:fileId/:n?t=<token>` | File di sottotitoli esterno grezzo (per VLC) |
| GET | `/remux/:fileId?audio=N&start=S` | `{ url, offset }`: flusso con la traccia audio N dal fotogramma chiave `offset` (<= S) |
| GET | `/stream/:fileId/remux?audio=N&start=S&t=<token>` | MP4 frammentato: video copiato, audio N in AAC (senza `Range`) |
| POST | `/progress` | `{ fileId, position, duration }` (secondi); completato oltre il 92% |
| DELETE | `/progress/title/:titleId` | Azzera l'avanzamento di un titolo |

## Statistiche di visione

| Metodo | Percorso | Descrizione |
|---|---|---|
| POST | `/watch` | `{ sessionId, fileId, startedAt, endedAt, seconds, tz }`: aggiunge secondi guardati a una sessione (la crea se manca); `startedAt` fino a 90 giorni indietro (visioni offline inviate in ritardo) |
| GET | `/stats?range=7d\|30d\|90d\|365d\|all&tz=<minuti>` | Riepilogo, `daily`, `hourly`, `heat` (7x24), `topTitles`, `videos`, `recent` |
| GET | `/stats/video/:fileId?range=&tz=` | Secondi per giorno di un video |
| GET | `/stats/export?type=sessions\|daily\|hourly\|videos&format=csv\|json&range=&tz=&all=1` | Download (`all=1` solo admin) |

`tz` e' `Date.getTimezoneOffset()` del client (minuti, UTC meno locale). Dettagli in [statistics.md](statistics.md).

## Sezione privata (`/vault`)

Solo per l'account proprietario (per gli altri 404). Oltre al token dell'account serve l'header `X-Vault-Token`, ottenuto con la password della sezione; se manca o e' scaduto la risposta e' 423. Vedi [private.md](private.md).

| Metodo | Percorso | Descrizione |
|---|---|---|
| GET | `/vault/status` | `{ configured }` (senza `X-Vault-Token`) |
| POST | `/vault/setup`, `/vault/unlock` | `{ password }` -> `{ vaultToken }` |
| POST | `/vault/reset` | `{ accountPassword }`: azzera la sezione |
| GET | `/vault/home`, `/vault/folder/:key` | Catalogo |
| POST | `/vault/search` | `{ q }` |
| GET | `/vault/play/:id`, `/vault/tracks/:id`, `/vault/subtitles/:id/:key`, `/vault/remux/:id` | Come gli omonimi del catalogo |
| POST | `/vault/progress` | `{ fileId, position, duration }` |
| GET/PUT/POST | `/vault/settings`, `/vault/links` (`{ links[] }`), `/vault/scan`, `/vault/password` | Impostazioni della sezione |
| GET | `/vault/stream/:id`, `/vault/stream/:id/remux`, `/vault/subfile/:id/:n`, `/vault/thumb/:id` | Contenuti, con `?t=<token>` |

## Amministratore (`/admin`)

| Metodo | Percorso | Descrizione |
|---|---|---|
| GET | `/admin/users` | Elenco utenti |
| PATCH | `/admin/users/:id` | `{ status: active\|pending\|disabled, role: admin\|user }` |
| POST | `/admin/users/:id/reset-password` | -> `{ temporaryPassword }` |
| DELETE | `/admin/users/:id` | Elimina utente |
| GET | `/admin/library` | Stato scansione, conteggi, forzature, cartelle |
| POST | `/admin/scan` | Avvia la scansione |
| POST | `/admin/metadata/retry` | Riprova i titoli senza metadati |
| PUT | `/admin/settings` | `{ tmdbKey }` |
| GET | `/admin/sagas` | Serie con le regole di saga (`text`, `source`, `presetAvailable`) |
| PUT | `/admin/sagas/:titleId` | `{ text }` righe `<episodio> <nome>`; vuoto = stagione unica |
| DELETE | `/admin/sagas/:titleId` | Ripristina le regole predefinite (o nessuna) |
| GET | `/admin/groups` | Cartelle unibili in una serie unica (`merged`, `order`) |
| PUT | `/admin/groups` | `{ path, merge, order[] }`: unisce (`seasons`) o separa (`noseasons`) e riscansiona |
| GET | `/admin/tmdb/search?kind=movie\|series&q=` | Ricerca su TMDB per la correzione manuale |
| PUT | `/admin/titles/:id/tmdb` | `{ tmdbId }`: imposta (e blocca) l'abbinamento TMDB |
| DELETE | `/admin/titles/:id/tmdb` | Toglie il blocco e rifà la ricerca automatica |
| PUT | `/admin/overrides` | `{ path, mode: series\|movies\|ignore\|null }` e riscansione |
