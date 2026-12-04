# Matchpoint Tournament — implementatiestatus

Dit document is het voortgangslogboek. Wat het systeem moet doen staat in de OpenSpec-specificaties (`openspec/specs/`); het werk dat nog openstaat staat als change in `openspec/changes/` (`openspec list`). Elk open punt hieronder noemt de change die het oplost. Werk dit document na iedere afgeronde change bij.

Bij de audit van november 2026 bleken enkele ✅-punten niet te kloppen. Die zijn gecorrigeerd: ✅ betekent hieronder werkend en getest, 🟡 gedeeltelijk, ⬜ nog niet gebouwd.

**Laatst bijgewerkt:** 30 november 2026
**Huidige hoofdbranch:** `main`  
**Laatste afgeronde feature:** Realistische planning (OpenSpec-change `improve-schedule-planning`)

## Statuslegenda

- ✅ Afgerond en lokaal geverifieerd
- 🟡 Gedeeltelijk aanwezig of nog niet productieklaar
- ⬜ Nog niet gestart

## Huidige volgende stap

### Staging op TransIP zodra de gegevens er zijn, daarna `privacy-retention`, `mollie-refunds` en `tournament-editions`

CI, frontend-unittests, verzoeklog, backups met hersteloefening, het draaiboek en de stagingchecklist staan er (`production-operations`). Nog af te ronden in die change: de proefronde met een Host, de stagingchecklist op TransIP en jouw review van dit document. De wedstrijden- en planningsschermen werken nu ook bij wegvallende wifi (`host-view-resilience`). `bin/maintenance.php` doet het achtergrondwerk via cron (`scheduled-maintenance`). Beheerpaden volgen nu dezelfde regels als de openbare inschrijving (`fix-crm-consistency`). “Plan nu” maakt nu een realistisch programma (`improve-schedule-planning`). Alle e-mail loopt via een wachtrij met `bin/send-mail.php` als cronjob (`email-delivery-queue`). De volgende changes in `docs/OPENSPEC_GAP_ANALYSIS.md` wachten deels op de productiegegevens. Zet `PRIVACY_URL` en `TERMS_URL` zodra de definitieve documenten er zijn. Stel op staging de twee cronjobs in (`docs/DEPLOYMENT_TRANSIP.md`). Staging op TransIP wacht op de accountgegevens. Draai daar na de eerste upload `php bin/revalidate-logos.php` op de map met sponsorlogo's, en controleer dat een afbeelding van 8 MB wordt geaccepteerd.

## 0. Technische basis en beheerinterface

- ✅ Lokale Docker-omgeving met PHP 8.3, Apache en MySQL 8.
- ✅ React-frontend op Next.js (statische export) met Matchpoint-huisstijl. De vinext/Cloudflare-starter is verwijderd.
- ✅ Rechtstreeks bereikbare URL-routes voor alle huidige schermen.
- ✅ Persistente beheerlayout zonder witte paginawissel.
- ✅ Componenten per domein met componentgebonden hookbestanden.
- ✅ Grotere typografie, ruimere interface en responsive basis.
- ✅ Administrator- en Host-autorisatie in frontend en API.
- ✅ GitHub-repository; iedere change op een eigen branch met een pull request, en CI (GitHub Actions) bij iedere push.

## 1. Foundation en betaalde inschrijving

### Afgerond

- ✅ Openbare inschrijfformulier met naam, e-mail, telefoon en geboortedatum.
- ✅ KNLTB-nummer of zowel enkel- als dubbelsterkte verplicht.
- ✅ Opkomstnummer als verplichte vrije tekst.
- ✅ Controle dat een speler op de toernooidatum minimaal 18 jaar is.
- ✅ Versievelden voor privacy- en voorwaardenacceptatie.
- ✅ Configurabele prijs, capaciteit, datum, locatie en inschrijfdeadline; de API weigert inschrijvingen na de deadline (behalve met een geldige wachtlijstuitnodiging).
- ✅ Plekken worden onder een lock geteld en gereserveerd: gelijktijdige inschrijvingen overboeken nooit. Eén actieve inschrijving per e-mailadres; opnieuw versturen geeft dezelfde checkout.
- ✅ Mollie wordt pas na het vastleggen van de reservering aangeroepen (iDEAL, idempotency key); bij een fout komt de plek direct vrij (502).
- ✅ Bevestiging gebeurt precies één keer, ook als webhook en statuspagina tegelijk binnenkomen. Betaling na verlopen reservering in een vol toernooi wordt “Terugbetaling nodig” met een melding aan Administrators.
- ✅ Verlaten checkouts worden “Verlopen”; de statuspagina vraagt Mollie hooguit eens per 30 seconden en pollt zelf met oplopende interval.
- ✅ Lengtegrenzen op publieke velden (422), Spotify-storing geeft 503, gelijktijdige wachtlijstaanmeldingen krijgen elk een eigen positie.
- ✅ Tijdelijke reservering van een plek tijdens de betaalflow.
- ✅ Mollie checkout-aanmaak en webhookbasis met auditregistratie.
- ✅ Staff-login met beveiligde sessies, CSRF-controle en rollen.
- ✅ Staff-uitnodigingen voor Administrator en Host, met rolkeuze in het uitnodigingsformulier en de rol in de uitnodigingsmail.
- ✅ Host-accountbeheer met uitnodigen, activeren, deactiveren en sessies intrekken.
- ✅ Rate limiting op gevoelige publieke acties.

### Ook afgerond, met kanttekeningen

- 🟡 Mollie-betaalflow end-to-end getest met een nagebootste Mollie in de integratietests. Een betaling met de echte testkey staat op `docs/STAGING_CHECKLIST.md`.
- ✅ Veilige bevestigingspagina met actuele Mollie-status, oplopende polling, pauze in verborgen tabbladen en een knop “Status nu controleren”.
- ✅ Idempotente webhook/statusverwerking.
- ✅ Alle e-mail gaat via een duurzame wachtrij: een verzoek zet de mail klaar en `bin/send-mail.php` (cron, elke minuut) verstuurt hem via Brevo, met time-outs en tot vijf pogingen (na 1, 2, 4 en 8 minuten). Geen verzoek wacht op Brevo. Zonder key blijft mail in de wachtrij tot de key er is. Links met een token worden pas bij het verzenden gemaakt; er staat geen token of link in de database.
- ✅ Wachtlijstformulier, dashboardbeheer, plekreservering en veilige uitnodigingslink.
- ✅ Uitnodigingsmail via de wachtrij; de 48 uur van de gereserveerde plek gaan in bij het uitnodigen.
- ✅ Beveiligde, eenmalige e-maillinks met 30 minuten geldigheid en speler-selfservice. De linkaanvraag gaf tot 30 november 2026 een 500 voor bekende adressen; nu altijd 202, alleen voor de actuele editie en met voorkeur voor de bevestigde inschrijving.
- ✅ Wachtlijstaanmelding geeft voor nieuwe en bestaande adressen hetzelfde antwoord en toont geen positie meer.
- ✅ Berichtenlogboek bevat geen tokens of links meer; berichttypen worden in de applicatie gecontroleerd (`Mail::MESSAGE_TYPES`).
- ✅ Spotify-zoekresultaten suggereren, gekozen track opslaan en veilig terugvallen op vrije tekst.
- ✅ Wachtwoord vergeten/herstellen voor staff met enumeratiebestendige aanvraag, eenmalige link en sessie-intrekking.
- ⬜ Meerdere edities: er is nog geen manier om een editie aan te maken, beheerroutes vallen terug op editie 1 en de privacy- en voorwaardenversie staan op `draft-1` (`tournament-editions`).
- ✅ Achtergrondtaak `bin/maintenance.php` (cron, elke 5 minuten): controleert betalingen die langer dan 10 minuten open staan bij Mollie (gemiste webhook → één bevestiging en één mail), sluit vastgelopen reserveringen, laat wachtlijstuitnodigingen na 48 uur verlopen en ruimt uploads zonder verwijzing op na 24 uur. Het wachtlijstoverzicht verandert zelf geen gegevens meer. Terugbetalingen volgen met `mollie-refunds`.

Relevante migraties: `013_registration_checkout.sql` voegt de statussen `expired` en `refund_required`, betaalvelden (`idempotency_key`, `checkout_url`, `last_checked_at`) en de unieke sleutel op actieve inschrijvingen toe. `010_staff_password_resets.sql` voegt reset-tokens en het e-mailberichttype voor staff-wachtwoordherstel toe. `011_email_log_hardening.sql` maakt `email_messages.message_type` een VARCHAR(40) en verwijdert eerder gelogde links onomkeerbaar uit `metadata_json`; deze migratie moet ook op de lokale ontwikkeldatabase worden toegepast. `015_email_queue.sql` voegt de wachtrij (`email_jobs`) en verzendingen (`email_campaigns`) toe.

## 2. CRM en toernooibeheer

### Afgerond

- ✅ Deelnemersoverzicht met zoeken en statusfilter.
- ✅ Deelnemers handmatig toevoegen zonder betaalflow, met dezelfde plekkenregel als de openbare inschrijving (betaalde spelers, lopende reserveringen, open uitnodigingen en sponsorplekken). Een geannuleerde speler weer bevestigen kan alleen als er een plek vrij is.
- ✅ Door staff toegevoegde spelers hebben niets zelf geaccepteerd: het record toont wie hen toevoegde, en de speler krijgt de privacyverklaring en voorwaarden per e-mail met een link om de gegevens te bekijken.
- ✅ Deelnemers als betaald sponsorpakket-speler toevoegen.
- ✅ Deelnemersgegevens en deelnamestatus wijzigen.
- ✅ Spelers aan sponsors koppelen.
- ✅ Deelnemers in- en uitchecken voor Administrator en Host; alleen bevestigde spelers kunnen inchecken, en de auditregel hoort bij de editie.
- ✅ CSV-export van deelnemers.
- ✅ Sponsor toevoegen en wijzigen.
- ✅ Hoofdsponsor- en Subsponsor-niveaus.
- ✅ Sponsorpakketten toevoegen en wijzigen met eenmalige kosten in centen.
- ✅ Standaard inbegrepen spelers per pakket en override per sponsor.
- ✅ Pakketlimiet wordt afgedwongen bij het toevoegen van sponsorpakketspelers.
- ✅ Ongebruikte spelersplekken van actieve sponsors blijven gereserveerd en tellen niet als publieke beschikbaarheid.
- ✅ Contact-e-mail en telefoonnummer per sponsor.
- ✅ Toernooi-instellingen in tabs voor Algemeen, Planning, Presentatie en Banen.
- ✅ Baan toevoegen, wijzigen, activeren, automatisch opslaan en verwijderen.
- ✅ Auditregistratie voor belangrijke mutaties in de API.

### Ook afgerond, en wat nog openstaat

- 🟡 Een annulering of terugbetaling is als status wijzigbaar, maar nog niet gekoppeld aan een echte Mollie-refund (`mollie-refunds`).
- ✅ Sponsorlogo veilig als SVG uploaden, vervangen en tonen.
- ✅ Wachtlijst beheren vanuit het dashboard, inclusief uitnodigen en verwijderen.
- 🟡 Handmatige e-mail aan gefilterde, geselecteerde of alle deelnemers, inclusief voorbeeld en verzendhistorie. De server stuurt alleen naar de getoonde, nog actieve ontvangers en de bevestiging noemt het aantal van de server. Een verzending wordt met één taak per ontvanger en een auditregel opgeslagen voordat er iets wordt verstuurd; stopt de worker halverwege, dan gaat de volgende run verder en krijgt niemand de mail twee keer. Het scherm toont per verzending wat in de wachtrij staat, verzonden en mislukt is.
- ✅ Auditlog zichtbaar voor Administrators, met filters op actie, datum en entiteit, detailweergave en paginering.
- ✅ Excel-export naast CSV, met vaste kopregel, getypeerde datums en veilige tekstvelden. De export bevat altijd de hele editie; filteren kan nog niet.
- ✅ Dagoverzicht per e-mail op het ingestelde tijdstip (alleen met een samenvattingsadres): nieuwe inschrijvingen, betalingen, annuleringen, wachtlijstaanmeldingen en mislukte e-mails, alleen als aantallen.
- ✅ Sponsorlimieten gelden alleen bij koppelen of verplaatsen; spelers van een inactieve sponsor blijven te wijzigen en te annuleren. Een pakket of override kan niet lager dan het aantal bevestigde spelers.
- ✅ Sponsorwebsite alleen als http(s)-adres, sponsor verwijderen (alleen zonder spelers; logo en sponsorslides gaan mee) en een factuurbedrag per sponsor naast de pakketprijs.
- ✅ “Geen lid van de tennisbond” wordt opgeslagen en geldt bij iedere wijziging (beheer en selfservice). In selfservice kan een nieuwe Spotify-track worden gekozen; nieuwe tekst zonder track wist de oude link.
- ✅ Het beheeroverzicht toont echte voortgang, de eerstvolgende wedstrijden en de laatste inschrijvingen (alleen namen).

## 3. Loting, wedstrijden en planning

### Afgerond

- ✅ Database-entiteiten voor conceptloting, lotingsposities en wedstrijden bestaan.
- ✅ Handmatige lotingseditor voor 32, 64, 128 of 256 posities.
- ✅ Betaalde spelers en expliciete byes per positie plaatsen.
- ✅ Automatische conceptopslag en blokweergave per 32 posities.
- ✅ Dubbele spelers en ongeldige posities worden in frontend en API voorkomen.
- ✅ Spelersnummer wordt afgeleid van de positie in de loting.
- ✅ Publicatievalidatie en aanmaak van wedstrijden voor ronde 1.
- ✅ Alle knock-outrondes en `next_match`-koppelingen worden bij publicatie aangemaakt.
- ✅ Bye-winnaars schuiven automatisch door naar de volgende ronde.
- ✅ Administrator en Host zien alle wedstrijden per ronde.
- ✅ Eén-tap winnaarselectie met bevestigingsmodal.
- ✅ Winnaars worden automatisch in de juiste positie van de volgende ronde gezet.
- ✅ Uitslagen corrigeren wist veilig alle afhankelijke vervolgresultaten; de bevestiging toont vooraf welke wedstrijden dat zijn.
- ✅ Een gepubliceerde loting staat vast: opnieuw publiceren, posities wijzigen en de deelnemerslimiet aanpassen worden geweigerd. Alleen “Loting resetten” (naam van het toernooi overtypen) verwijdert wedstrijden en uitslagen.
- ✅ Conceptloting wordt met een versie opgeslagen: een tweede beheerder overschrijft niets en ziet de actuele indeling; een mislukte opslag zet de editor terug.
- ✅ Winnaarinvoer controleert de stand die de gebruiker zag: een verouderd scherm krijgt een melding in plaats van een stille correctie. Het wedstrijdoverzicht ververst elke 10 seconden.
- ✅ Uitslag wissen en walkover vastleggen (ook zichtbaar op `/toernooi`); afmelden na publicatie markeert de eerstvolgende wedstrijd, afmelden in concept maakt de positie vrij.
- ✅ Uitslagen alleen bij een gepubliceerde loting en een niet-afgerond toernooi; inschrijfdeadline kan niet na de start liggen.
- ✅ “Plan nu” verdeelt de nog te spelen wedstrijden van een ronde in twee helften over twee gekozen banen. Byes en afgeronde wedstrijden krijgen geen baantijd, een ronde begint standaard na de laatste wedstrijd van de vorige ronde, en de pauzecadans loopt door over de rondes heen (een rustpauze zonder wedstrijden telt als pauze).
- ✅ Standaardduur per ronde wordt toegepast en is per wedstrijd aanpasbaar.
- ✅ Automatische gezamenlijke pauze volgens de ingestelde 30/5-minutencadans.
- ✅ Vrije onderdelen zoals prijsuitreiking en baanonderhoud toevoegen en wijzigen.
- ✅ Wedstrijden en baangebonden onderdelen kunnen onderling worden versleept, of met “Eerder” en “Later” worden verplaatst (ook op een tablet). Iedere baan toont zijn onderdelen op tijdsvolgorde.
- ✅ Conflicten worden allemaal gemeld, niet alleen tussen buren: overlap op een baan, een wedstrijd tijdens een gezamenlijke pauze of onderdeel, een bekende speler op twee plekken tegelijk, en een wedstrijd die begint voordat een wedstrijd waaruit een speler komt is afgelopen.

Relevante migratie: `012_bracket_protection.sql` voegt `draws.version` en `matches.result_type` toe.

- ✅ Wedstrijden en Planning tonen een verbindingsstatus, “laatst bijgewerkt” en “Opnieuw synchroniseren”. Zonder verbinding (ook na herladen) staat de laatst bekende stand alleen-lezen op het apparaat; winnaars invoeren en de planning wijzigen kan dan niet, en er wordt niets in een wachtrij gezet.
- ✅ Een uitslag waarvan het opslaan geen antwoord kreeg (wegvallende verbinding, 15 seconden) is “Onbevestigd” en blijft vergrendeld tot een verversing de werkelijke stand van de server toont.
- ✅ Op het apparaat staan alleen namen, spelersnummers, banen en tijden, plus wie er is ingelogd (geen e-mailadres of beveiligingstoken). Alles wordt gewist bij uitloggen, een verlopen sessie of een andere gebruiker.

## 4. Presentatiemodus

### Aanwezig als basis

- ✅ Openbare live-feed voor slides, komende wedstrijden en uitgelichte rondes.
- ✅ Databasemodel en beheer-API voor custom-, image-, sponsor- en dynamische slides.
- ✅ Beheereditor met live schermpreview.

- ✅ Slide-editor met volgorde en actieve/inactieve status.
- ✅ Fullscreen JPG, PNG en WebP upload met `object-fit: contain`, tot 10 MB; grotere bestanden krijgen een duidelijke melding (413).
- ✅ Nieuwe slides krijgen de standaardduur uit de instellingen; wijzigen past alleen de meegestuurde velden aan.
- ✅ Sponsorslides alleen met een actieve sponsor van dezelfde editie; slides van een gedeactiveerde sponsor verdwijnen van het scherm.
- ✅ Sponsor- en customslides.
- ✅ Komende-wedstrijden- en ronde-aankondigingsslides.
- ✅ Instelbare duur per slide.
- ✅ Publieke fullscreen presentatieroute `/presentatie`.
- ✅ Slideshow loopt eindeloos door, elke slide met zijn eigen duur (ook bij gelijke duur).
- ✅ Verversen iedere 10 seconden zonder overlappende verzoeken, met ETag/304, backoff bij fouten en langzamer in een verborgen tab.
- ✅ Verbindingsstatus en “laatst bijgewerkt” zichtbaar; bij offline blijft de laatste stand staan.
- ✅ Laatste stand bewaard in de browser, en een service worker houdt `/presentatie` en `/toernooi` laadbaar zonder netwerk. Een scherm moet daarvoor één keer online geopend zijn.

## 4B. Publieke toernooipagina

- ✅ Openbare route `/toernooi`, geschikt voor mobiel en desktop.
- ✅ Gepubliceerde knock-outloting per ronde met spelersnummers en winnaars.
- ✅ Chronologisch programma met wedstrijden, pauzes en vrije onderdelen.
- ✅ Automatisch bijgewerkt uitslagenoverzicht.
- ✅ Alleen publieke spelersgegevens; geen e-mailadressen, telefoonnummers of geboortedata.
- ✅ Zichtbare sponsors met pakketniveau, logo en optionele websitelink.
- ✅ Automatisch verversen iedere tien seconden met ETag/304, verbindingsstatus, “laatst bijgewerkt” en offline melding.
- ✅ `/toernooi`, `/presentatie` en de inschrijfpagina tonen altijd dezelfde editie.
- ✅ Laatste stand bewaard in de browser; de pagina laadt ook zonder netwerk (service worker).

## 5. Productieklaar maken

### Aanwezig als basis

- ✅ Frontend build-, lint- en route-regressietests.
- ✅ PHP-syntaxcontrole en lokaal geteste API-mutaties.
- ✅ Statische frontend-export onder `/tournament`, met `.htaccess` voor headers en caching; tokenpagina's lezen hun token in de browser.
- ✅ Backend-indeling voor gedeelde hosting: alleen `backend/public` is bereikbaar, `.env`-lader, aparte adressen voor frontend, API en uploads.
- ✅ Securityheaders, geen foutdetails in antwoorden, UTC in PHP en MySQL, `composer.lock`.
- ✅ Migratierunner (`bin/migrate.php`) met `schema_migrations`, baseline en schemavergelijking (`bin/schema-diff.php`).
- ✅ `npm run release` en een lokale TransIP-proefopstelling; procedure in `docs/DEPLOYMENT_TRANSIP.md`.

### Stand van zaken

- ✅ Geautomatiseerde integratietests voor registratiecapaciteit, betaling, webhook-idempotentie, rollen, CSRF en sessie-intrekking.
- ✅ Geautomatiseerde integratietests voor inlog- en herstellimieten, accountbeheer, sessies, Host-gegevens, export en SVG-uploads.
- ✅ Geautomatiseerde integratietests voor bracketprogressie: publicatie, byes, doorstroming, correctie met impact, verouderde tik, wissen, walkover, afmelden, reset en vergrendeling.
- ✅ Back-up en herstel: `bin/backup.sh` (database en uploads, 14 dagelijkse en 8 wekelijkse sets) en `bin/restore.sh`; de hersteloefening `deploy/rehearsal/backup-restore-drill.sh` draait in CI. Nog te kiezen: de externe opslag (`BACKUP_SYNC_COMMAND`).
- ✅ CI met GitHub Actions: lint, types, unittests (Vitest en PHP), integratietests en de hersteloefening.
- ✅ Verzoeklog: één regel per verzoek met route, status, duur, bytes en correlatie-id, en aparte tijden voor Mollie, Brevo en Spotify; zonder persoonsgegevens.
- ⬜ Privacyretentie en anonimisatietaak activeren (`privacy-retention`).
- 🟡 Securityreview. De bevindingen uit de audit van november 2026 zijn opgelost:
  - inloglimiet op het genormaliseerde e-mailadres, plus per account (20 per uur) en per IP (50 per uur); onbekende accounts kosten even veel rekentijd;
  - limieten tellen atomair; `X-Forwarded-For` telt alleen achter een proxy uit `TRUSTED_PROXIES`;
  - wachtwoordherstel: per adres stilletjes geen mail meer na 3 per 30 minuten, tokencontroles maximaal 20 per 15 minuten per IP, en een mail na een gewijzigd wachtwoord;
  - Administrators kunnen elkaar (de)activeren, behalve zichzelf en de laatste actieve Administrator; sessies en uitnodigingen kunnen worden ingetrokken;
  - SVG-logo's via een allowlist-sanitizer, uploads met `nosniff` en een sandbox-CSP, en `bin/revalidate-logos.php` voor oude logo's;
  - CSV-export zonder formule-injectie, en iedere export in de auditlog;
  - Hosts krijgen alleen naam, spelersnummer, status, check-in en telefoonnummer;
  - sessiecookie `Secure` buiten `local`/`testing`; `last_seen_at` hooguit eens per 5 minuten.

  Nog open: een externe review vóór livegang, en 2FA (bewust buiten scope).

- 🟡 Draaiboek voor de wedstrijddag: `docs/RUNBOOK_EVENT_DAY.md`. Nog doen: de proefronde met een Host en de contactgegevens invullen.
- 🟡 Staging onder `/tournament` op TransIP: procedure, release en de acceptatiechecklist (`docs/STAGING_CHECKLIST.md`) staan klaar en zijn lokaal doorlopen; uitvoeren op het echte account wacht op de TransIP-gegevens.
- ⬜ Productieconfiguratie voor Mollie, Brevo, HTTPS en database (zelfde checklist, met de echte gegevens).

## Nog aan te leveren voor productie

- Juridische entiteit en Mollie-accountgegevens.
- Definitieve privacyverklaring en toernooivoorwaarden, met hun adressen voor `PRIVACY_URL` en `TERMS_URL` (de mail aan door staff toegevoegde spelers linkt ernaar).
- Brevo API-key en geverifieerde afzender/domein.
- TransIP databasegegevens en stagingomgeving, inclusief de PHP-handler, het toegestane cron-interval en of `.user.ini` werkt.
- Externe opslag voor backups.
- Of namen van betalers 7 jaar bewaard moeten worden voor de boekhouding (`privacy-retention`).

## Werkwijze voor volgende stappen

Na iedere afgeronde implementatiestap:

1. Vink de taken van de OpenSpec-change af en noteer afwijkingen in de `design.md` van die change.
2. Werk de betreffende checklist hierboven bij en zet de nieuwe eerstvolgende stap bovenaan.
3. Noteer relevante migraties of productieafhankelijkheden.
4. Draai `npm run check`, `npm test` en `npm run test:integration`; CI doet hetzelfde bij de push.
5. Commit op een eigen branch en open een pull request.

## Werkvoorraad (OpenSpec)

Gearchiveerd op 30 november 2026, met hun eisen overgenomen in `openspec/specs/`: `harden-secure-links`, `protect-live-bracket`, `harden-registration-checkout`, `harden-staff-security` en `fix-event-day-displays` (zie `openspec/changes/archive/`). Op 3 december 2026 volgden `host-view-resilience`, `scheduled-maintenance` (nieuwe specificatie `maintenance-jobs`) en `fix-crm-consistency`. Op 4 december 2026 volgden `improve-schedule-planning` en `email-delivery-queue`. `transip-static-deployment` en `production-operations` blijven open tot hun laatste taken zijn gedaan.

In de aanbevolen volgorde (`docs/OPENSPEC_GAP_ANALYSIS.md`):

1. `privacy-retention`, `mollie-refunds`, `tournament-editions` (wachten deels op de productiegegevens hierboven)

Nog open in afgeronde changes: `transip-static-deployment` taak 4.3 (staging op TransIP) en in `production-operations` de proefronde, de stagingchecklist en de review van dit document.
