# Grootte van de database-instance

Alle mijn-services componenten delen één RDS Postgres instance per omgeving. De grootte stel je per omgeving in met `databaseInstanceType` in `src/configuration/<omgeving>.ts` (default `t3.micro`).

| Omgeving | Instance type |
|---|---|
| development | `db.t4g.small` |
| acceptance | `db.t4g.medium` |
| main (productie) | `db.t4g.medium` |

## Waarom dit uitmaakt
Het maximum aantal databaseverbindingen (`max_connections`) hangt af van het geheugen van de instance: `LEAST({DBInstanceClassMemory/9531392},5000)`. Ongeveer:

| Instance | Geheugen | max_connections |
|---|---|---|
| `db.t3.micro` | 1 GiB | ~80 |
| `db.t4g.small` | 2 GiB | ~190 |
| `db.t4g.medium` | 4 GiB | ~400 |

Alle containers (web, celery, beat) van alle services delen dit maximum. Tijdens een rolling deployment draaien oude en nieuwe containers tegelijk, waardoor het aantal verbindingen tijdelijk verdubbelt. Zit de database vol, dan crashen containers met fouten als `too many connections`.

De actuele waarde zie je met `SHOW max_connections;`, het verloop in CloudWatch (metric `DatabaseConnections`).

## Wat gebeurt er bij een wijziging
- CloudFormation past de bestaande instance aan; de instance wordt niet vervangen. Data, endpoint en credentials blijven gelijk.
- De wijziging wordt direct bij de deployment doorgevoerd, niet in het maintenance window.
- De instance is Single-AZ: de database is tijdens het aanpassen ongeveer 5 tot 15 minuten niet bereikbaar. Services verliezen hun verbinding en worden door ECS herstart.

## Checklist
1. Controleer met `cdk diff` dat de database-instance alleen `DBInstanceClass` wijzigt en niet vervangen wordt.
2. Maak vlak voor de deployment een handmatige snapshot.
3. Deploy buiten kantoortijden, of kondig een onderhoudsvenster aan.
4. Controleer na afloop of alle services weer healthy zijn.
