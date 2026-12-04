# Draaiboek wedstrijddag

Dit draaiboek is voor de Administrators en Hosts op de dag van het toernooi. Loop het één week vooraf samen met een Host door (proefronde), en de avond ervoor nog één keer de checklist "Avond vooraf".

Vul de contactgegevens in voordat je het uitprint.

## Contactpunten

| Rol                             | Naam | Telefoon | Bereikbaar voor                             |
| ------------------------------- | ---- | -------- | ------------------------------------------- |
| Hoofd-Administrator             |      |          | loting, uitslagen corrigeren, accounts      |
| Tweede Administrator            |      |          | vervanging, wachtwoordherstel               |
| Technisch contact (hosting/API) |      |          | storing van de site of de API               |
| TransIP-support                 | —    |          | hosting en database (controlepaneel/ticket) |
| Locatie: wifi en schermen       |      |          | netwerk, presentatiescherm                  |

## Week vooraf

1. **Proefronde met een Host.** Laat een Host inloggen op de eigen telefoon, een speler inchecken, en op een testeditie een winnaar invoeren en corrigeren. Noteer wat onduidelijk was.
2. **Hersteloefening.** Draai `bin/backup.sh` en zet de backup terug op staging met `bin/restore.sh` (zie `docs/STAGING_CHECKLIST.md`, onderdeel Backups). Lokaal kan dat ook met `deploy/rehearsal/backup-restore-drill.sh`.
3. **Accounts.** Elke Host heeft een eigen, actief account. Trek accounts in die niet meer nodig zijn (Instellingen → Accounts).
4. **Loting en planning.** De loting is gepubliceerd en de planning is gemaakt. Controleer op `/toernooi` dat programma en schema kloppen.

## Avond vooraf

- [ ] `https://<domein>/tournament/api/health` geeft `{"status":"ok"}`.
- [ ] Een verse backup is gemaakt en staat ook buiten de server (zie "Backups" hieronder).
- [ ] **Papieren terugval** geprint: het knock-outschema (pagina `/toernooi`, tab Toernooischema, afdrukken als PDF), het programma (tab Programma) en de deelnemerslijst met spelersnummers en telefoonnummers (Deelnemers → Exporteer Excel). Bewaar de deelnemerslijst als persoonsgegevens: na afloop vernietigen.
- [ ] Presentatiescherm: open `/tournament/presentatie/` één keer met netwerk op het apparaat dat het scherm aanstuurt, zodat de pagina offline kan herladen. Zet slaapstand en automatische updates uit.
- [ ] Host-telefoons: `/tournament/beheer/wedstrijden/` als bladwijzer of op het beginscherm, ingelogd, en één keer geopend met netwerk (ook **Planning**), zodat de stand offline te bekijken is. Opladers aanwezig.
- [ ] Papieren uitslagenbriefjes en pennen bij iedere baan (wedstrijdnummer, ronde, winnaar, tijd).
- [ ] Wifi op de locatie getest vanaf de plek van het presentatiescherm en de banen. Houd een mobiele hotspot achter de hand.

## Tijdens het toernooi

### Inchecken

Hosts checken spelers in via **Deelnemers → Inchecken**. Zie je een speler niet in de lijst, zoek dan op naam of telefoonnummer. Ontbreekt een speler echt, dan voegt een Administrator die toe (Deelnemers → Handmatig toevoegen).

### Uitslagen invoeren

1. **Wedstrijden** → kies de ronde → tik op de winnaar → bevestig.
2. Krijg je de melding dat de stand intussen is gewijzigd, dan heeft iemand anders al een uitslag ingevoerd. Bekijk de actuele stand en beslis opnieuw.
3. **Verkeerde winnaar?** Tik op de andere speler: het scherm toont welke latere uitslagen daardoor vervallen. Bevestig alleen als dat klopt.
4. **Speler komt niet opdagen of geeft op:** kies _Walkover_ en de speler die doorgaat.
5. **Let op de statusregel** boven de wedstrijden: "Live · bijgewerkt …" betekent dat je de actuele stand ziet. Bij "Geen verbinding" of "Opgeslagen gegevens van …" staat er "Alleen-lezen": je ziet de laatst bekende stand en kunt geen uitslagen invoeren. Tik op **Opnieuw synchroniseren** zodra de verbinding terug lijkt.
6. **"Onbevestigd" bij een wedstrijd:** de verbinding viel weg tijdens het opslaan, dus het is onbekend of de uitslag is aangekomen. Noteer de uitslag op papier. Zodra er weer verbinding is, toont het scherm wat de server heeft; staat de winnaar er niet, voer hem dan opnieuw in.

### Presentatiescherm

- Linksonder staat "Live · bijgewerkt hh:mm:ss". Wordt het oranje ("Geen verbinding"), dan draaien de laatst geladen slides gewoon door. Herstel de verbinding; het scherm pakt de draad vanzelf weer op.
- Bevriest het scherm: herlaad de pagina. Dat werkt ook zonder netwerk, met de laatst bekende gegevens.
- Valt het scherm helemaal uit: toon het geprinte schema of `/toernooi` op een laptop.

### Wifi valt weg

| Situatie                        | Wat te doen                                                                                                              |
| ------------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| Kort (minuten)                  | Niets: schermen tonen de laatste stand. Hosts noteren uitslagen op papier en voeren ze in zodra er weer verbinding is.   |
| Langer                          | Hosts gaan over op mobiele data of de hotspot. Het presentatiescherm via de hotspot verbinden.                           |
| Site of API onbereikbaar via 4G | Werk volledig op het papieren schema. Bel het technische contact. Voer uitslagen achteraf in, in volgorde van de rondes. |

Uitslagen worden offline **niet** in een wachtrij gezet: een tik zonder verbinding legt niets vast en toont "Je bent offline". Noteer de uitslag op een papieren briefje en voer hem in zodra de statusregel weer "Live" toont.

**Papieren terugval, stap voor stap:**

1. De Host noteert per wedstrijd: wedstrijdnummer (W…), ronde, winnaar en tijd.
2. De volgende ronde wordt afgelezen van het geprinte schema; de Host roept spelers op met de telefoonnummers op de geprinte deelnemerslijst.
3. Na herstel voert één persoon alle briefjes in, ronde voor ronde en in volgorde van wedstrijdnummer, en controleert daarna `/toernooi`.
4. Verschilt een ingevoerde uitslag van een briefje, corrigeer hem dan met **Uitslag corrigeren**; het scherm toont welke latere uitslagen daardoor vervallen.

### Een Host-telefoon is kwijt of gestolen

Een Administrator opent **Instellingen → Accounts** en kiest bij die Host **Uitloggen** (het account blijft actief) of **Deactiveren**. De Host logt daarna op een ander apparaat opnieuw in.

### Een Administrator kan niet inloggen

Gebruik "Wachtwoord vergeten" op het inlogscherm. Lukt dat niet, dan maakt het technische contact via SSH een nieuw wachtwoord:

```bash
php ~/matchpoint/bin/create-admin.php <e-mail> "<naam>" '<nieuw wachtwoord van minimaal 12 tekens>'
```

## Storingen en herstel

1. **Controleer de API:** `https://<domein>/tournament/api/health`.
   - `ok`: het probleem zit in het apparaat of het netwerk.
   - Foutmelding of geen antwoord: ga verder.
2. **Zoek de foutregel:** iedere API-respons heeft een `X-Request-Id`. Het verzoeklog (`REQUEST_LOG_PATH`, bijvoorbeeld `~/matchpoint/logs/requests-<datum>.log`) heeft per verzoek één regel met route, status en duur. Zoek op het id of op status `500`, en kijk daarna in het PHP-foutlog van TransIP.
3. **Database stuk of gegevens kwijt:** zet de laatste backup terug (zie hieronder). Uitslagen die na die backup zijn ingevoerd moeten opnieuw worden ingevoerd; gebruik daarvoor de papieren notities.
4. **Na herstel:** controleer `/api/health`, log in, controleer de laatste uitslagen op `/beheer/wedstrijden` en `/toernooi`.

### E-mail komt niet aan

De site verstuurt e-mail niet zelf: hij zet de mail in een wachtrij en een cronjob verstuurt hem, meestal binnen een minuut. Dat geldt ook voor de mail van "Wachtwoord vergeten".

1. **Kijk in E-mail → Verzendhistorie.**
   - _In wachtrij_: nog niet verstuurd. Ga naar stap 2.
   - _Mislukt_: Brevo weigerde de mail, vijf pogingen in ongeveer een kwartier lukten niet, of de verzending werd onderbroken. De mail wordt niet meer verstuurd. Vraag de speler of Host het opnieuw aan te vragen, of stuur een nieuwe mail.
   - _Vervallen_: de mail was niet meer van toepassing toen hij aan de beurt was, bijvoorbeeld omdat er een nieuwere herstellink of uitnodiging is aangevraagd of de speler zich heeft afgemeld.
   - _Verzonden_: Brevo heeft hem aangenomen. Laat de ontvanger in de spammap kijken.
2. **Laat het technische contact in het cronlog kijken:** `tail -5 ~/matchpoint/logs/send-mail.log`. Elke run schrijft één regel met aantallen.
   - Geen regel van de laatste minuten: de cronjob draait niet. Start hem met de hand: `php ~/matchpoint/bin/send-mail.php`.
   - `brevo=off`: de Brevo-key ontbreekt in de `.env`. Alles blijft in de wachtrij staan tot de key is ingevuld.
   - `retried=` groter dan 0: Brevo is tijdelijk niet bereikbaar. De mail wordt na 1, 2, 4 en 8 minuten opnieuw geprobeerd.
3. **Een Administrator moet nu inloggen** en de herstelmail komt niet: gebruik `bin/create-admin.php` (zie "Een Administrator kan niet inloggen").

## Backups

Backups worden gemaakt met `bin/backup.sh`: een databasedump en een archief van `uploads/`, met controlegetallen. Hij bewaart 14 dagelijkse en 8 wekelijkse sets.

```bash
bash ~/matchpoint/bin/backup.sh --uploads ~/domains/<domein>/public_html/tournament/api/uploads --target ~/matchpoint-backups
```

- Plan dit dagelijks als cronjob, en draai hem op de wedstrijddag ook vlak voor de start en na iedere ronde.
- **Buiten de server bewaren:** zet `BACKUP_SYNC_COMMAND` op een opdracht die `$BACKUP_DIR` naar externe opslag kopieert (bijvoorbeeld `rclone copy "$BACKUP_DIR" remote:matchpoint`). Welke opslag dat wordt, is nog een open productiekeuze.

Terugzetten (overschrijft database en uploads; de huidige uploads blijven ernaast bewaard):

```bash
bash ~/matchpoint/bin/restore.sh ~/matchpoint-backups/daily/matchpoint-<tijd>.sha256 --uploads ~/domains/<domein>/public_html/tournament/api/uploads --yes
```

## Na afloop

- Zet de editie op "Afgerond" (Instellingen → Algemeen); uitslagen blijven op `/toernooi` zichtbaar.
- Vernietig geprinte deelnemerslijsten.
- Maak een laatste backup.
- Noteer wat beter kan in dit draaiboek.
