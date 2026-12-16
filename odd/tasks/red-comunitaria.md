# Feature: red-comunitaria (community network effect for SpyFox)

Back the approved pitch with a minimal working prototype: organization by institutional email domain, shared community reports (fingerprints only) in Supabase, community rule + inbox tagging, individual and organization KPIs, and removal of the TICS report flow.
Branch: `feat/red-comunitaria`. Code lives in `spyfox/`. Delivery strategy: ask-on-risk. Forecast: ~700 authored lines (over 400: slices per task commits).

## Specs

- **S1 Organization by domain.** Pitch: "Con solo registrarte con tu correo institucional, se adapta al contexto, a los procesos y a los engaños reales de tu comunidad." The user's own Gmail account address is read from the Gmail page; organization = its domain (e.g. `tu@espe.edu.ec` -> `espe.edu.ec`). `analyzeEmail(datos)` accepts `datos.org` (organization domain). When absent it defaults to `espe.edu.ec`, so all existing behavior and the 12 cases in `test.html` keep passing unchanged. The "official domain", typosquatting and "institutional name from external domain" rules use `datos.org` instead of the hardcoded `espe.edu.ec`; the org's first label (e.g. `espe`, `uce`) is used as the institution keyword. Example: with `org: 'uce.edu.ec'`, sender `soporte@uce-edu.com` is flagged as look-alike domain, and `juan@uce.edu.ec` is official.
- **S2 Community report with fingerprint only.** Pitch: "Con un clic lo reporto. Lo único que se comparte es la huella de la cuenta que envió el engaño, nunca el correo ni tus datos." A report sends only `{org, remitente: SHA-256(org + '|' + senderEmailLowercase) hex, usuario: SHA-256(org + '|' + ownEmailLowercase) hex}` to Supabase. Never the subject, body, links or names. One vote per user per sender (duplicate reports are ignored).
- **S3 Confirmation threshold.** Pitch: "Si otros miembros de la ESPE lo confirman, esa cuenta queda etiquetada como \"Engaño\"". Decision (user): threshold = **2** distinct users of the same org. Configurable in `spyfox/config.js` (`umbral`).
- **S4 Community rule.** `analyzeEmail` accepts `datos.comunidad = { reportes: <int distinct reporters>, umbral: <int> }`. If `reportes >= umbral`: **+60**, reason "Confirmado como engaño por N miembros de tu organización" (counts once). If `1 <= reportes < umbral`: **+25**, reason "Reportado por N miembro(s) de tu organización, pendiente de confirmación". 0 or absent: nothing. The existing personal-report rule (+50) stays.
- **S5 "Van a spam" = tag and dim in inbox.** Decision (user): "Etiquetar y atenuar en la bandeja". In the Gmail inbox list, rows whose sender's fingerprint is confirmed in the org show an "Engaño" chip and are visually dimmed. Opening such an email shows red. No Gmail API, no automatic "report spam" click.
- **S6 KPIs.** Pitch: "los reportes ya no se envian a nadie si no que se quedan en la extencion como kpis individuales y de organizacion". Popup gets a "Comunidad" tab with: individual (mis reportes, mis reportes confirmados, "Tus reportes protegieron a N compañeros"), organization (ataques frenados = distinct (user, sender) pairs where a user opened an email from a confirmed sender, cuentas etiquetadas como Engaño, miembros con SpyFox). Org KPIs are hidden until the org has at least 2 members (prototype threshold, configurable).
- **S7 Remove TICS.** Decision (user): "Quitarlo". Remove the mail-to-TICS report flow, its settings and storage key from code and README.
- **S8 Works without backend.** If `config.js` has no Supabase URL/key or the network fails, the extension keeps working exactly as today with local rules + local AI; community features show "Comunidad no disponible".
- **S9 Privacy and security.** Supabase anon key may only call RPC functions (no direct table read/write grants). Fingerprints only. Manifest description and README must stop saying "nada sale del equipo" and say: el contenido del correo nunca sale; solo se comparte la huella de la cuenta reportada. Known limitation documented: identity is read from the Gmail page, not verified; hashes of emails are pseudonymous, not anonymous.

## Tasks

- T1 [S1, S4] analyzer.js org parameterization + community rule + test.html cases. Route: worker W1. Commit: 1eb5864
- T2 [S2, S3, S8, S9] Supabase schema (`spyfox/supabase/schema.sql`), `spyfox/config.js`, background.js community client (hashing + RPC calls), manifest host permission. Route: worker W2. Commit: 7e8a36d, 20d9dcd
- T3 [S1, S2, S5, S6, S7, S8] content.js (own account detection, query/report/impact, inbox tagging), popup Comunidad tab with KPIs, TICS removal. Route: after T1+T2. Commit: 832d2d5
- T4 [S9] README + manifest description, Supabase setup instructions, final checks. Route: inline. Commit: 832d2d5 (manual Gmail check pending)

### Interfaces (shared contract between T1, T2, T3)

- `analyzeEmail({..., org, comunidad: {reportes, umbral}})` (T1).
- background messages (T2), all respond `{ok:false, error:'sin-config'|'red'|...}` on failure:
  - `{tipo:'comunidad-registrar', org, usuario}` -> `{ok, miembros}` (upsert member, last_seen)
  - `{tipo:'comunidad-consultar', org, remitente}` -> `{ok, reportes, umbral, confirmado}` (`remitente`, `usuario` are plain emails; background hashes them)
  - `{tipo:'comunidad-reportar', org, usuario, remitente}` -> `{ok, reportes, umbral, confirmado}`
  - `{tipo:'comunidad-impacto', org, usuario, remitente}` -> `{ok}` (only counted server-side if sender confirmed)
  - `{tipo:'comunidad-confirmados', org}` -> `{ok, huellas: [hex...]}` and `{tipo:'comunidad-huella', org, email}` -> `{ok, huella}` for inbox tagging
  - `{tipo:'comunidad-kpis', org, usuario}` -> `{ok, misReportes, misConfirmados, protegidos, ataquesFrenados, cuentasEtiquetadas, miembros}`

## Log

- L1 (user, verbatim): "Pff lo cocinaste bien, guardalo en memoria. ahora con este discurso debemos respaldarlo en codigo, porsupuesto que no vamos a contruir u sistema completo solo algo simple y que funcioione , claro lo desostenibilidad aun queda pendiente con el equipo pero el resto esta correcto, hmmm ahora si pensemos en como hacerlo realidad con lo minimo posible claro poniendo reglas y ya reutilizando lo que se hizo en la extencion que ya esta construiida"
- L2 (user decisions): Backend "Supabase gratis (recomendado)"; spam "Etiquetar y atenuar en la bandeja (recomendado)"; umbral "2 (fácil de mostrar en demo)"; TICS "Quitarlo".
- L4 (user, verbatim): "aplica la migracion ya esta binculado el cli de supabase al proyecto y pienso que´pudes extraer la anon key tambien ?" -> schema moved to `supabase/migrations/20261216034020_red_comunitaria.sql`, pushed to project Spyfox (pfzlktozuvcoqgjkxnib); `spyfox/config.js` has URL + anon key. Live check (org `prueba.invalid`): dedup, confirm at 2, impact, confirmados, kpis OK; direct table read/write with anon -> 401; invalid fingerprint -> HTTP 400. Commits: T2 7e8a36d, T1 1eb5864, migration 20d9dcd.
- L5: content.js partially edited in working tree (community section added: enviarBG, huella, detectarCuenta, actualizarCuenta, consultarComunidad, aplicarComunidad, reportarALaComunidad, marcarBandeja; analizar(datos, comunidad); TICS header comment removed). Remaining TICS code and wiring still to do in T3.
- L3: Pitch saved in Engram `spyfox/pitch-network-effect`. Sustainability model is pending with the team and out of scope.
