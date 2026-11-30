# Matchpoint Tournament — implementatiestatus

Dit document is het vaste startpunt voor iedere volgende bouwstap. Werk het na iedere afgeronde feature bij, samen met de relevante tests en database-migraties.

**Laatst bijgewerkt:** 30 november 2026
**Huidige hoofdbranch:** `main`  
**Laatste afgeronde feature:** Wedstrijddagschermen hersteld (OpenSpec-change `fix-event-day-displays`)

## Statuslegenda

- ✅ Afgerond en lokaal geverifieerd
- 🟡 Gedeeltelijk aanwezig of nog niet productieklaar
- ⬜ Nog niet gestart

## Huidige volgende stap

### `production-operations`, en staging op TransIP zodra de gegevens er zijn

De schermen voor de wedstrijddag zijn hersteld (`fix-event-day-displays`, backlog P0 #2 en #4). De volgende change in `docs/OPENSPEC_GAP_ANALYSIS.md` is `production-operations`. Staging op TransIP wacht op de accountgegevens. Draai daar na de eerste upload `php bin/revalidate-logos.php` op de map met sponsorlogo's, en controleer dat een afbeelding van 8 MB wordt geaccepteerd.

## 0. Technische basis en beheerinterface

- ✅ Lokale Docker-omgeving met PHP 8.3, Apache en MySQL 8.
- ✅ React-frontend op Next.js (statische export) met Matchpoint-huisstijl. De vinext/Cloudflare-starter is verwijderd.
- ✅ Rechtstreeks bereikbare URL-routes voor alle huidige schermen.
- ✅ Persistente beheerlayout zonder witte paginawissel.
- ✅ Componenten per domein met componentgebonden hookbestanden.
- ✅ Grotere typografie, ruimere interface en responsive basis.
- ✅ Administrator- en Host-autorisatie in frontend en API.
- ✅ GitHub-repository en doorlopende commits op `main`.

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

### Nog nodig

- ✅ Mollie-testbetaling end-to-end doorlopen met echte testkey.
- ✅ Veilige bevestigingspagina met actuele Mollie-status, oplopende polling, pauze in verborgen tabbladen en een knop “Status nu controleren”.
- ✅ Idempotente webhook/statusverwerking en betaalbevestigingsmail via Brevo.
- ✅ Wachtlijstformulier, dashboardbeheer, plekreservering en veilige uitnodigingslink.
- ✅ Uitnodigingsmail wordt via Brevo verzonden of zonder key veilig in de lokale mailwachtrij gezet.
- ✅ Beveiligde, eenmalige e-maillinks met 30 minuten geldigheid en speler-selfservice. De linkaanvraag gaf tot 30 november 2026 een 500 voor bekende adressen; nu altijd 202, alleen voor de actuele editie en met voorkeur voor de bevestigde inschrijving.
- ✅ Wachtlijstaanmelding geeft voor nieuwe en bestaande adressen hetzelfde antwoord en toont geen positie meer.
- ✅ Berichtenlogboek bevat geen tokens of links meer; berichttypen worden in de applicatie gecontroleerd (`Mail::MESSAGE_TYPES`).
- ✅ Spotify-zoekresultaten suggereren, gekozen track opslaan en veilig terugvallen op vrije tekst.
- ✅ Wachtwoord vergeten/herstellen voor staff met enumeratiebestendige aanvraag, eenmalige link en sessie-intrekking.

Relevante migraties: `013_registration_checkout.sql` voegt de statussen `expired` en `refund_required`, betaalvelden (`idempotency_key`, `checkout_url`, `last_checked_at`) en de unieke sleutel op actieve inschrijvingen toe. `010_staff_password_resets.sql` voegt reset-tokens en het e-mailberichttype voor staff-wachtwoordherstel toe. `011_email_log_hardening.sql` maakt `email_messages.message_type` een VARCHAR(40) en verwijdert eerder gelogde links onomkeerbaar uit `metadata_json`; deze migratie moet ook op de lokale ontwikkeldatabase worden toegepast.

## 2. CRM en toernooibeheer

### Afgerond

- ✅ Deelnemersoverzicht met zoeken en statusfilter.
- ✅ Deelnemers handmatig toevoegen zonder betaalflow.
- ✅ Deelnemers als betaald sponsorpakket-speler toevoegen.
- ✅ Deelnemersgegevens en deelnamestatus wijzigen.
- ✅ Spelers aan sponsors koppelen.
- ✅ Deelnemers in- en uitchecken voor Administrator en Host.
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

### Nog nodig

- 🟡 Een annulering of terugbetaling is als status wijzigbaar, maar nog niet gekoppeld aan een echte Mollie-refund.
- ✅ Sponsorlogo veilig als SVG uploaden, vervangen en tonen.
- ✅ Wachtlijst beheren vanuit het dashboard, inclusief uitnodigen en verwijderen.
- ✅ Handmatige e-mail aan gefilterde, geselecteerde of alle deelnemers, inclusief voorbeeld en verzendhistorie.
- ✅ Auditlog zichtbaar voor Administrators, met filters op actie, datum en entiteit, detailweergave en paginering.
- ✅ Excel-export naast CSV, met filters, vaste kopregel, getypeerde datums en veilige tekstvelden.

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
- ✅ “Plan nu” verdeelt iedere ronde in twee helften over twee gekozen banen.
- ✅ Standaardduur per ronde wordt toegepast en is per wedstrijd aanpasbaar.
- ✅ Automatische gezamenlijke pauze volgens de ingestelde 30/5-minutencadans.
- ✅ Vrije onderdelen zoals prijsuitreiking en baanonderhoud toevoegen en wijzigen.
- ✅ Wedstrijden en baangebonden onderdelen kunnen onderling worden versleept.
- ✅ Conflicten voor banen en bekende spelers worden direct zichtbaar gemaakt.

Relevante migratie: `012_bracket_protection.sql` voegt `draws.version` en `matches.result_type` toe.

- 🟡 Configureerbare wedstrijdduur, kwartfinaleduur en pauzecadans bestaan.

### Nog nodig

- ✅ Automatische aanmaak van acht knock-outrondes voor 256 spelers.
- ✅ Eén-tap winnaarselectie met bevestiging.
- ✅ Winnaar automatisch naar de volgende ronde doorzetten.
- ✅ Correctie/undo door Host en Administrator.
- ✅ Snelle responsive hostweergave.
- ✅ “Plan nu”-flow per helft van een ronde en per baan.
- ✅ Sleepbare wedstrijden, pauzes en vrije programmaonderdelen.
- ✅ Automatische pauzesuggesties en conflictcontrole.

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

### Nog nodig

- ✅ Geautomatiseerde integratietests voor registratiecapaciteit, betaling, webhook-idempotentie, rollen, CSRF en sessie-intrekking.
- ✅ Geautomatiseerde integratietests voor inlog- en herstellimieten, accountbeheer, sessies, Host-gegevens, export en SVG-uploads.
- ✅ Geautomatiseerde integratietests voor bracketprogressie: publicatie, byes, doorstroming, correctie met impact, verouderde tik, wissen, walkover, afmelden, reset en vergrendeling.
- ⬜ Back-up- en herstelprocedure.
- ⬜ Privacyretentie en anonimisatietaak activeren.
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

- ⬜ Draaiboek voor de wedstrijddag.
- 🟡 Staging onder `/tournament` op TransIP: procedure en release staan klaar en zijn lokaal doorlopen; uitvoeren op het echte account wacht op de TransIP-gegevens.
- ⬜ Productieconfiguratie voor Mollie, Brevo, HTTPS en database.

## Nog aan te leveren voor productie

- Juridische entiteit en Mollie-accountgegevens.
- Definitieve privacyverklaring en toernooivoorwaarden.
- Brevo API-key en geverifieerde afzender/domein.
- TransIP databasegegevens en stagingomgeving.

## Werkwijze voor volgende stappen

Na iedere afgeronde implementatiestap:

1. Werk de betreffende checklist hierboven bij.
2. Zet de nieuwe eerstvolgende stap bovenaan.
3. Noteer relevante migraties of productieafhankelijkheden.
4. Draai build, lint en tests.
5. Commit en push de wijziging samen met de bijgewerkte status.
