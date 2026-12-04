# Deployen naar TransIP

Dit is het vaste pad om Matchpoint Tournament op TransIP-webhosting (Apache, PHP 8.2+, MySQL 8) te zetten onder `/tournament`. Er draait geen Node op de server: de frontend is een statische export en de API is één PHP-bestand.

> **Status:** dit pad is lokaal volledig doorlopen met `docker-compose.transip.yml` (dezelfde mappenindeling, `.env`-bestand en `.htaccess`-bestanden). Het is nog **niet** op het echte TransIP-account uitgevoerd. De punten onder [Nog te bevestigen op TransIP](#nog-te-bevestigen-op-transip) moeten daar worden gecontroleerd.

## Indeling op de server

```text
~/domains/<domein>/public_html/tournament/        statische frontend + .htaccess
~/domains/<domein>/public_html/tournament/api/    index.php, .htaccess, .user.ini, app-root.php, uploads/
~/matchpoint/                                     src/, vendor/, bin/, database/, bootstrap.php, .env
```

Alleen `public_html/tournament/` is via het web bereikbaar. De applicatiemap `~/matchpoint/` met code, Composer-pakketten, SQL-bestanden en het `.env`-bestand staat erbuiten. `api/index.php` vindt die map via `api/app-root.php`.

## De drie adressen

| Variabele             | Waar           | Voorbeeld                                     | Gebruikt voor                                 |
| --------------------- | -------------- | --------------------------------------------- | --------------------------------------------- |
| `PUBLIC_APP_URL`      | backend `.env` | `https://voorbeeld.nl/tournament`             | links in e-mails, Mollie-terugkeer, CORS      |
| `API_BASE_URL`        | backend `.env` | `https://voorbeeld.nl/tournament/api`         | Mollie-webhook                                |
| `UPLOADS_BASE_URL`    | backend `.env` | `https://voorbeeld.nl/tournament/api/uploads` | sponsorlogo's en presentatieafbeeldingen      |
| `NEXT_PUBLIC_API_URL` | bij het bouwen | `https://voorbeeld.nl/tournament`             | de frontend plakt hier zelf `/api/...` achter |

Let op het verschil: `NEXT_PUBLIC_API_URL` is het adres **vóór** `/api`. De build stopt met een foutmelding als deze variabele ontbreekt, omdat een statische build het adres later niet meer kan wijzigen.

## 1. Release bouwen (lokaal)

```bash
NEXT_PUBLIC_API_URL=https://voorbeeld.nl/tournament npm run release
```

Dit bouwt de frontend onder `/tournament`, installeert de PHP-pakketten exact volgens `backend/composer.lock` en zet alles klaar in `release/`:

```text
release/public_html/tournament/   → uploaden naar public_html/tournament/
release/matchpoint/               → uploaden naar ~/matchpoint/
```

Een ander basispad kan met `NEXT_PUBLIC_BASE_PATH=/anders`.

## 2. Proefdraaien (lokaal, aanbevolen)

```bash
NEXT_PUBLIC_API_URL=http://localhost:18088/tournament npm run release
docker compose -f docker-compose.transip.yml up --build -d
docker compose -f docker-compose.transip.yml exec web php /srv/matchpoint/bin/migrate.php
docker compose -f docker-compose.transip.yml exec web php /srv/matchpoint/bin/create-admin.php admin@voorbeeld.test "Naam" "een-sterk-wachtwoord"
```

Open daarna `http://localhost:18088/tournament/`. Bouw na het proefdraaien opnieuw met het echte adres voordat je uploadt.

## 3. Eerste keer op de server

1. Maak in het TransIP-controlepaneel een MySQL-database en -gebruiker aan.
2. Upload `release/matchpoint/` naar `~/matchpoint/`.
3. Kopieer `~/matchpoint/.env.example` naar `~/matchpoint/.env` en vul in: de drie adressen, `DB_*`, `MOLLIE_API_KEY`, `BREVO_API_KEY` en de Spotify-sleutels. Laat `APP_ENV=production`, `APP_BASE_PATH=/tournament` en `COOKIE_PATH=/tournament` staan. Zet de rechten op `600`.
4. Upload `release/public_html/tournament/` naar `public_html/tournament/`.
5. Kopieer `api/app-root.example.php` naar `api/app-root.php` en zet er het volledige pad naar `~/matchpoint` in.
6. Maak `api/uploads/sponsors` en `api/uploads/presentation` schrijfbaar voor PHP. Controleer dat `api/uploads/.htaccess` is meegekomen: die zorgt dat logo's niet als script kunnen draaien. Bij een bestaande installatie controleer je oude logo's met `php ~/matchpoint/bin/revalidate-logos.php ~/domains/<domein>/public_html/tournament/api/uploads/sponsors`. Maak ook `~/matchpoint/logs` aan voor het verzoeklog (`REQUEST_LOG_PATH` in `.env`).
7. Maak het schema aan via SSH:

   ```bash
   php ~/matchpoint/bin/migrate.php
   ```

   Zonder SSH: importeer `database/schema.sql` via phpMyAdmin. Dat bestand registreert alle migraties, dus het resultaat is gelijk.

8. Maak de eerste Administrator aan:

   ```bash
   php ~/matchpoint/bin/create-admin.php admin@voorbeeld.nl "Naam" "een-sterk-wachtwoord"
   ```

9. Zet in het controlepaneel HTTPS aan en forceer het. De cookies zijn in productie `Secure` en werken niet over HTTP.

## 4. Controleren

```bash
curl -sI https://voorbeeld.nl/tournament/api/health        # 200 met HSTS, nosniff, Referrer-Policy en CSP
curl -s  https://voorbeeld.nl/tournament/api/vendor/autoload.php   # {"error":"Route niet gevonden"}
curl -sI https://voorbeeld.nl/tournament/api/app-root.php  # 403
curl -sI https://voorbeeld.nl/tournament/beheer/deelnemers # 301 naar .../deelnemers/ en daarna 200
```

Loop daarna in de browser na: inschrijven met een Mollie-testbetaling, terugkeer op `/inschrijven/bevestiging`, de link uit de bevestigingsmail, inloggen op `/beheer` en een sponsorlogo uploaden.

## 5. Een nieuwe versie uitrollen

1. Bouw de release opnieuw.
2. Hernoem op de server `public_html/tournament` naar `tournament.prev` en `~/matchpoint` naar `~/matchpoint.prev`.
3. Upload de nieuwe mappen.
4. Zet terug vanuit de vorige versie: `~/matchpoint/.env`, `api/app-root.php` en de hele map `api/uploads/`.
5. Draai `php ~/matchpoint/bin/migrate.php`. Een tweede keer draaien doet niets.

**Terugdraaien:** hernoem de `.prev`-mappen terug. Migraties worden niet automatisch teruggedraaid; herstel bij een schemawijziging de databaseback-up van vóór de uitrol.

## Migraties

- `php bin/migrate.php` past openstaande migraties toe en houdt ze bij in `schema_migrations`.
- `php bin/migrate.php --status` toont wat is toegepast; `--dry-run` toont wat zou gebeuren.
- `001_baseline.sql` is het volledige schema na de prototypemigraties `002`–`010`. Die oude bestanden blijven als historie staan en worden nooit uitgevoerd.
- Een database met tabellen maar zonder `schema_migrations` wordt geweigerd. Controleer het schema met `php bin/schema-diff.php <verwacht> <werkelijk>` en registreer daarna het niveau met `--baseline=NNN`.
- Elke schemawijziging krijgt een nieuw genummerd bestand, werkt `schema.sql` bij en voegt zijn naam toe aan de `schema_migrations`-lijst onderaan `schema.sql`. De tests bewaken dat beide wegen hetzelfde schema geven.

## Tijd

PHP en MySQL rekenen allebei in UTC: PHP via `bootstrap.php`, MySQL via de sessie-instelling in `Database::connect()`. Daardoor duurt een link van 30 minuten ook 30 minuten, ongeacht de tijdzone van de server. Toernooitijden (`starts_at`, de inschrijfdeadline en geplande wedstrijden) zijn lokale kloktijden in de tijdzone van het toernooi.

## Geplande taken (cron)

Stel in het TransIP-controlepaneel (Cronjobs) deze twee taken in, zo vaak als het pakket toestaat. Voor de e-mail is elke minuut het doel, voor het onderhoud elke 5 minuten:

```text
* * * * * php ~/matchpoint/bin/send-mail.php >> ~/matchpoint/logs/send-mail.log 2>&1
*/5 * * * * php ~/matchpoint/bin/maintenance.php >> ~/matchpoint/logs/maintenance.log 2>&1
```

**E-mail (`bin/send-mail.php`).** De API verstuurt zelf geen e-mail: elk verzoek zet de mail in de wachtrij (`email_jobs`) en deze taak verstuurt hem via Brevo, in groepjes van 20 en hooguit 50 seconden per run. Lukt verzenden niet (Brevo onbereikbaar, 429 of 5xx), dan probeert hij het na 1, 2, 4 en 8 minuten opnieuw; na de vijfde poging staat de mail op Mislukt in E-mail → Verzendhistorie. Zonder `BREVO_API_KEY` blijft alles in de wachtrij staan tot de key is ingevuld. Links met een token (inschrijving beheren, uitnodigingen, wachtwoordherstel) worden pas bij het verzenden gemaakt; hun geldigheid begint dan. De taak zet ook het dagoverzicht klaar zodra de tijd uit Instellingen voorbij is (alleen met een samenvattingsadres). Iedere run schrijft één regel met aantallen naar het cronlog; twee runs tegelijk kan niet.

- Draait PHP als PHP-FPM, dan krijgt een mail na het antwoord op het verzoek al één verzendpoging, zodat een bevestiging niet op de volgende cronrun wacht. Onder mod_php wacht hij op de cronrun.
- Kan cron alleen elke 5 minuten of per uur, dan komt de bevestigingsmail later; verder werkt alles hetzelfde.
- Een handmatige run: `php ~/matchpoint/bin/send-mail.php`. Een verzending die halverwege stopt, gaat bij de volgende run verder; niemand krijgt een mail twee keer.

`bin/maintenance.php` controleert open Mollie-betalingen (een gemiste webhook wordt zo alsnog bevestigd), sluit vastgelopen reserveringen, laat wachtlijstuitnodigingen na 48 uur verlopen en verwijdert uploads waar niets meer naar verwijst (pas na 24 uur). Iedere run schrijft één regel naar het cronlog en alleen bij wijzigingen een regel in de auditlog. Twee runs tegelijk kan niet: de tweede stopt meteen.

- Zet `UPLOADS_DIR` in `~/matchpoint/.env` op de uploadmap in `public_html` (bijvoorbeeld `/home/<gebruiker>/domains/<domein>/public_html/tournament/api/uploads`); anders vindt de opruimstap de uploads niet.
- Proberen zonder iets te wijzigen: `php ~/matchpoint/bin/maintenance.php --dry-run`. Eén stap: `--only=payments|reservations|waitlist|uploads`.
- Werkt cron alleen per uur, dan klopt alles nog steeds; alleen de vertraging wordt groter.

De change `privacy-retention` voegt later een eigen stap toe.

## Nog te bevestigen op TransIP

- **PHP-handler.** `.user.ini` werkt alleen onder PHP-FPM/CGI. Onder mod_php moeten `display_errors`, `upload_max_filesize` en `post_max_size` in het controlepaneel worden gezet. `index.php` zet `display_errors` zelf ook uit.
- **Offline schermen.** Open `/tournament/presentatie/` en `/tournament/toernooi/` één keer met netwerk, schakel het netwerk uit en herlaad: de pagina's moeten met de laatste gegevens en een offline melding verschijnen. `display-sw.js` staat in de root van de frontend en valt onder `no-cache`, zodat een nieuwe versie direct wordt opgepakt.
- **Uploadlimiet.** Controleer dat een afbeelding van 8 MB wordt geaccepteerd en dat een bestand van 12 MB de melding over het maximum van 10 MB geeft. PHP staat 12 MB per bestand en 13 MB per verzoek toe, zodat de API zelf de melding kan geven.
- **`mod_headers` en `mod_rewrite`** moeten aan staan (standaard bij TransIP).
- **PHP via SSH.** De CLI-versie moet 8.2 of hoger zijn (`php -v`).
- **Map buiten `public_html`.** Controleer dat PHP `~/matchpoint` mag lezen (`open_basedir`).

## Backups en controle

- Plan `bin/backup.sh` dagelijks als cronjob; commando en terugzetten staan in `docs/RUNBOOK_EVENT_DAY.md` (Backups).
- Loop na de installatie `docs/STAGING_CHECKLIST.md` door.
