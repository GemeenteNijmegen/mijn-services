# Database herstellen

Alle mijn-services componenten delen één RDS Postgres instance per omgeving. Een backup van RDS herstel je altijd naar een **nieuwe** instance, nooit over de bestaande heen. Dit document helpt je kiezen wat je daarna doet.

## Welk scenario?

```mermaid
flowchart TD
    A[Data kwijt of database defect] --> B{Vertrouwen we de instance nog?}
    B -- Nee --> V[Scenario 2: instance vervangen<br/>nooit getest]
    B -- Ja --> C{Instance beschikbaar en inloggen lukt?}
    C -- Nee --> V
    C -- Ja --> D{Schade beperkt tot databases?}
    D -- Nee --> V
    D -- Ja --> H[Scenario 1: database herstellen<br/>in de bestaande instance]
```

- **We vertrouwen de instance niet meer** als er een beveiligingsincident is dat we niet kunnen oplossen. Schakel security in en lees ook [Na een beveiligingsincident](#na-een-beveiligingsincident).
- **Zijn alleen enkele rijen of één tabel kwijt?** Zet dan niet de hele database terug. Maak een tijdelijke instance (scenario 1, stap 1 en 2), zoek de gegevens daar op en herstel ze per applicatie. Hoe dat moet hangt af van het datamodel en staat niet in dit document.

## Welke backup?

```mermaid
flowchart TD
    A[Kies het herstelmoment] --> B{Binnen de bewaartermijn<br/>van point in time?}
    B -- Ja --> P[Point in time]
    B -- Nee --> S[AWS Backup snapshot]
```

Kies het laatste moment vóór de schade. Na een beveiligingsincident is dat het moment vóór de eerste bekende toegang. Is dat niet bekend, dan beslist security.

| | Point in time | AWS Backup snapshot |
|---|---|---|
| Herstellen naar | elk moment, tot ongeveer 5 minuten geleden | dagelijks 05:00 UTC, en maandelijks op de 1e |
| Bewaartermijn productie | 35 dagen | dagelijks 35 dagen, maandelijks 1 jaar |
| Bewaartermijn acceptance | 10 dagen | hetzelfde |
| Bewaartermijn development | 5 dagen | hetzelfde |

De termijn voor point in time staat in `databaseSnapshotRetentionDays` in `src/configuration/<omgeving>.ts`. Bekijk wat er nu beschikbaar is:

```bash
bash bin/database-restore/create-instance-from-backup.sh list
```

## Scenario 1: een database herstellen in de bestaande instance

Dit scenario is volledig doorlopen op development, met een AWS Backup snapshot. **Herstellen met point in time is nog niet getest**; alleen het maken van de tijdelijke instance (stap 1) is dan anders.

Het duurde ongeveer 30 minuten, inclusief het inrichten van CloudShell, het aanmaken van de bucket en het opzoeken van de waarden. De database was bijna leeg: met meer data duren de tijdelijke instance, de dump en het terugzetten langer.

In het kort: herstel de backup naar een tijdelijke instance, maak daar een dump van de database, en zet die terug in de bestaande instance. De naam, gebruiker en hostname blijven gelijk, dus de configuratie van de service verandert niet. De beschadigde database blijft onder een andere naam staan tot alles werkt.

De voorbeelden gebruiken `objects-database`. Vervang die naam overal, ook in de SQL.

### Voorbereiding

- **Laat niemand deployen** tot het herstel klaar is. Een deployment kan gestopte services weer starten.
- Op development start en stopt een schema de services ook (`containerOperationalHours`). Controleer of dat niet tijdens het herstel gebeurt.
- Maak een handmatige snapshot van de huidige instance.
- Houd notities bij: het herstelmoment in UTC, de waarden van de variabelen hieronder, en de desired count van elke service die je stopt.

### CloudShell

Voer de databasecommando's uit in een CloudShell in de VPC, met de security group `database-management`.

- De sessie stopt na 20 tot 30 minuten zonder toetsenbord of muis. **Een lopende `pg_dump` of `pg_restore` telt niet als activiteit**: druk af en toe op een toets. Na ongeveer 12 uur stopt de sessie altijd.
- **Alle bestanden en variabelen zijn dan weg.** Daarom gaan dumps direct naar S3.

```bash
sudo dnf remove postgresql16 -y && sudo dnf install postgresql17 -y

export LIVE=<endpoint van de huidige instance>
export DB=objects-database
export OWNER=objects-database
export DUMP_BUCKET=<bucket voor dumps in deze omgeving>
export DUMP="s3://$DUMP_BUCKET/restore/$DB-<datum en tijd>.dump"
export PGPASSWORD=$(aws secretsmanager get-secret-value \
  --secret-id /mijn-services/internal/database/credentials \
  --query SecretString --output text | jq -r .password)
set -o pipefail
```

- **`DB` en `OWNER`** zoek je op met `psql -h $LIVE -U mijn_services -d postgres -c '\l'`. Sommige componenten gebruiken `<naam>-database` met een eigen gebruiker, andere nog de oude naam met `mijn_services` als eigenaar. Controleer in de configuratie van de service welke database in gebruik is.
- **`DUMP_BUCKET`** verschilt per omgeving. Op acceptance is het `gn-mijn-services-accp-cloudshell-storage`. Is er nog geen bucket, maak die dan eerst aan. Dumps bevatten persoonsgegevens: gebruik alleen een versleutelde bucket zonder publieke toegang.
- **`pipefail`** zorgt dat een mislukte `pg_dump` ook echt als fout telt. Zonder deze instelling kan een halve dump geslaagd lijken.

Controleer of je bij de bucket kunt, voordat je iets stopt:

```bash
echo test | aws s3 cp - "s3://$DUMP_BUCKET/restore/test.txt" \
  && aws s3 cp "s3://$DUMP_BUCKET/restore/test.txt" - \
  && aws s3 rm "s3://$DUMP_BUCKET/restore/test.txt"
```

### Stap 1 - Maak een tijdelijke instance

Dit kan vanuit elke shell met deze repo en rechten op het account. Het script neemt de instellingen van de huidige instance over, toont wat het gaat doen en vraagt om bevestiging. Het past bestaande instances nooit aan.

```bash
bash bin/database-restore/create-instance-from-backup.sh create \
  --name mijn-services-restore --temporary --time 2026-01-31T13:45:00Z
```

Gebruik `--snapshot <id>` in plaats van `--time` voor een snapshot uit `list`.

### Stap 2 - Controleer de backup

```bash
export TEMP=<endpoint van de tijdelijke instance>
psql -h $TEMP -U mijn_services -d "$DB"
```

Kijk of de gegevens er zijn en van het juiste moment zijn. Noteer de extensies (`\dx`) en het aantal rijen van de belangrijkste tabellen.

Is het masterwachtwoord na het herstelmoment gewijzigd, dan geldt op de tijdelijke instance nog het oude.

### Stap 3 - Maak de dump

```bash
pg_dump -h $TEMP -U mijn_services -d "$DB" -Fc | aws s3 cp - "$DUMP" && echo "DUMP OK"
aws s3 cp "$DUMP" - | pg_restore -f /dev/null && echo "CHECK OK"
```

Het tweede commando leest de hele dump terug uit S3. **Ga pas verder als je `DUMP OK` en `CHECK OK` ziet.** Tot hier is er niets veranderd aan de huidige instance.

### Stap 4 - Stop de service

Zet in ECS de desired count van alle services van het component op 0: ook celery en beat.

### Stap 5 - Zet de beschadigde database opzij

```bash
psql -h $LIVE -U mijn_services -d postgres
```

```sql
SELECT pg_terminate_backend(pid) FROM pg_stat_activity
  WHERE datname = 'objects-database' AND pid <> pg_backend_pid();
ALTER DATABASE "objects-database" RENAME TO "objects-database-damaged";
```

### Stap 6 - Maak een lege database

```sql
CREATE DATABASE "objects-database" OWNER "objects-database";
\c "objects-database"
ALTER SCHEMA public OWNER TO "objects-database";
CREATE EXTENSION IF NOT EXISTS postgis WITH SCHEMA public;
```

Maak alleen de extensies aan die je in stap 2 zag.

### Stap 7 - Zet de dump terug

```bash
aws s3 cp "$DUMP" - | pg_restore -h $LIVE -U mijn_services -d "$DB" --no-owner --role="$OWNER"
psql -h $LIVE -U mijn_services -d "$DB" -c 'ANALYZE;'
```

`ANALYZE` werkt de statistieken bij waarmee Postgres queries plant. Die zitten niet in de dump, en zonder kan de service eerst traag zijn. Als het goed gaat zie je alleen `ANALYZE`. Waarschuwingen dat systeemtabellen (`pg_...`) worden overgeslagen, kun je negeren. Dit commando controleert de data niet, dat doe je in stap 8.

Bij PostGIS zijn fouten over de eigenaar van extensie `postgis` en over `spatial_ref_sys` verwacht, zie [OpenZaak-upgrade.md](./OpenZaak-upgrade.md). Zoek elke andere fout uit.

**Stopt de sessie halverwege?** Dan is de nieuwe database niet compleet. Verwijder alleen die, nooit `-damaged`, en ga verder vanaf stap 6:

```sql
DROP DATABASE "objects-database";
```

### Stap 8 - Controleer en start

1. Vergelijk de tabellen en aantallen rijen met stap 2.
2. Is de service na het herstelmoment geüpgraded? Draai dan eerst de migratie, zie [bin](../../bin/README.md).
3. Zet de desired counts terug en test de service.
4. Leg vast wat niet meer klopt met de andere componenten. Zij zijn niet teruggezet, dus verwijzingen tussen bijvoorbeeld Open Zaak, Objecten en Open Notificaties kunnen ontbreken. Kijk ook naar bestanden op EFS en taken die nog in Redis staan.
5. Laat weten dat er weer gedeployed mag worden.

### Terugdraaien

Stop de service, geef de herstelde database een andere naam en geef `objects-database-damaged` de oude naam terug, zoals in stap 5. Start de service daarna weer.

### Opruimen

- **Na controle:** verwijder de tijdelijke instance. Controleer de naam goed.

  ```bash
  aws rds delete-db-instance --db-instance-identifier mijn-services-restore --skip-final-snapshot
  ```
- **Na 7 dagen:** verwijder `objects-database-damaged`, de dump in S3 (ook oude versies) en de handmatige snapshot.

## Scenario 2: de instance vervangen

> **Let op: dit scenario is nooit getest.** Hieronder staat alleen het idee, geen stappenplan. Werk de stappen zelf uit en probeer ze eerst op development.

**Het idee.** Herstel de hele instance uit een backup naast de huidige. Laat de nieuwe instance daarna de naam van de oude overnemen. De hostname is op die naam gebaseerd, dus de services zouden de nieuwe instance moeten vinden zonder aanpassing in de configuratie. Alle data blijft in RDS, dumps zijn niet nodig. De oude instance blijft onder een andere naam bestaan tot we zeker zijn.

**Waarom we denken dat dit werkt.** AWS beschrijft deze naamwissel als manier om een instance te vervangen. CloudFormation herkent de instance aan de naam, en zou de nieuwe dus moeten blijven beheren. Het script uit scenario 1 kan de nieuwe instance maken, zonder `--temporary`.

**Zoek dit eerst uit:**

- Accepteert CloudFormation de nieuwe instance? Zolang `cdk diff` en drift detection niet schoon zijn, is een deployment van de database stack een risico.
- Zijn alle instellingen gelijk: netwerk, security groups, parameters, grootte, encryptie, backups en deletion protection?
- Hoe lang ligt alles eruit? Alle componenten gebruiken deze instance, en een naamswijziging is niet direct actief.
- Pakken point in time en AWS Backup de nieuwe instance op?
- Hoe ga je terug als het misgaat?

**Als de oude naam niet vrijkomt.** Het idee is dan dat de nieuwe instance zijn eigen naam houdt, en dat de services hem vinden via de verbindingsgegevens in SSM. CDK wijst dan nog naar de oude instance. Zoek uit hoe je dat herstelt voordat iemand de database stack deployt.

### Waarom niet met CDK

Maak bij een herstel geen nieuwe instance via CDK:

- Een nieuwe instance in CDK is leeg. Je moet dan alsnog elke database overzetten.
- Een andere snapshot instellen op de bestaande instance kan die instance vervangen. CloudFormation verwijdert dan ook de automatische backups.
- Een deployment via de pipeline is langzamer en geeft extra risico tijdens een incident.

### Na een beveiligingsincident

Ook dit is nooit getest en alleen het idee: ga naar een instance die we vertrouwen, en zorg dat de aanvaller niet opnieuw binnenkomt.

- **Isoleer de oude instance en bewaar hem** voor het onderzoek. Ruim pas op als het onderzoek is afgesloten.
- **Houd de KMS key, maar controleer wie hem mag gebruiken.** De sleutel zelf kan KMS niet verlaten, en een andere key past niet meer bij CDK. Overstappen op een nieuwe key is een aparte, geplande migratie.
- **Vervang alle geheimen voordat de services starten.** Een herstel zet ook oude wachtwoorden terug. Denk aan het masterwachtwoord, de databasegebruikers, en de API-tokens en client secrets in de databases van de applicaties. Alleen het secret in Secrets Manager aanpassen verandert het wachtwoord in de database niet.
- **Meld een mogelijk datalek** via het gebruikelijke proces.
