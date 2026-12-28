# Open Archiefbeheer setup

Met Open Archiefbeheer (OAB) stellen record managers lijsten samen van zaken waarvan de bewaartermijn voorbij is. Na beoordeling vernietigt OAB die zaken in Open Zaak. De koppelingen, rollen en het inloggen richt je na de eerste deployment met de hand in.

> **Let op**: OAB verwijdert zaken **definitief** uit de gekoppelde Open Zaak, met de bijbehorende besluiten en documenten (behalve documenten die ook ergens anders bij horen). Dat geldt ook op development. Controleer vóór het koppelen dat je de juiste Open Zaak gebruikt.

## Overzicht

- **URL**: `{subdomain}.{hostedzone}` (bijv. `archiveren.mijn-services-dev.csp-nijmegen.nl`), admin op `/admin`
- **Docker image**: `maykinmedia/open-archiefbeheer` ([repository](https://github.com/maykinmedia/open-archiefbeheer), [documentatie](https://open-archiefbeheer.readthedocs.io/))
- **ECS**: één service, één task met vier containers:
  - `web`: draait bij het starten de database migraties en daarna de API en admin op poort `8000`
  - `nginx`: staat voor `web` en levert de pagina's van de frontend. De load balancer komt hier binnen.
  - `celery`: haalt zaken op uit Open Zaak en verwerkt vernietigingslijsten
  - `celery-beat`: start de geplande taken
  - `nginx`, `celery` en `celery-beat` starten pas als `web` healthy is, zodat de migraties eerst klaar zijn.
- **Database**: eigen database (`databaseName`) met PostGIS op de gedeelde RDS instance, wordt automatisch aangemaakt
- **Redis**: gedeelde ElastiCache cluster, twee eigen database nummers: cache (`redisCacheDatabaseNumber`) en celery broker (`redisCeleryDatabaseNumber`)
- **Nested stack**: elke instance staat in een eigen nested stack (`{id}-stack`), omdat de main stack tegen de CloudFormation limiet van 500 resources aan zit. Een instance kost daar één resource.

### Relatie met andere componenten

| Component | Aantal per OAB | Toelichting |
|---|---|---|
| Open Zaak | precies 1 | OAB gebruikt de eerste service van elk type (Zaken, Catalogi, Documenten, Besluiten). Een tweede Open Zaak kun je zonder foutmelding invoeren, maar de zaken daarvan worden nooit opgehaald. |
| Objecten, Open Klant, Open Product | 0 of meer van elk | OAB kiest de juiste service op basis van de URL van het gerelateerde object. Meerdere OAB instances mogen dezelfde registratie gebruiken. |

Elke Open Zaak die gearchiveerd moet worden krijgt dus een eigen OAB instance. Koppel andersom ook maar één OAB aan een Open Zaak: OAB controleert dit niet, maar twee instances weten niet van elkaar welke zaken ze vernietigen.

### Minimale versies

OAB 2.2.0 ondersteunt deze versies ([bron](https://open-archiefbeheer.readthedocs.io/en/latest/devops/deploying.html)):

| Component | Minimaal |
|---|---|
| Open Zaak | 1.31.0 |
| Objecten | 4.2 |
| Open Klant | 2.18 |
| Open Product | 1.10 |

### Situatie op development

- `open-archiefbeheer` hoort bij `sociaal-domein-open-zaak`. Objecten, Open Klant en Open Product zijn niet gekoppeld.
- `sociaal-domein-open-zaak` draait versie 1.28.1 en is dus **te oud**. OAB start wel, maar het ophalen of vernietigen van zaken kan mislukken totdat Open Zaak is bijgewerkt.
- Ook Objecten (4.1.0), Open Klant (2.15.0) en Open Product (1.5.0) moeten eerst worden bijgewerkt voordat je ze kunt koppelen.

## Instance toevoegen

Neem een instance op onder `openArchiefbeheerServices` in de configuratie van de omgeving:

```ts
openArchiefbeheerServices: [{
  id: 'open-archiefbeheer',
  subdomain: 'archiveren',
  databaseName: 'open-archiefbeheer',
  image: 'maykinmedia/open-archiefbeheer:2.2.0',
  nginxImage: 'nginx:1.30.9-alpine',
  logLevel: 'INFO',
  loadbalancerPriority: 120,
  redisCacheDatabaseNumber: 22,
  redisCeleryDatabaseNumber: 23,
}],
```

Er is geen validatie: controleer zelf in de configuratie van de omgeving dat

- `id`, `subdomain` en `databaseName` nergens anders gebruikt worden;
- `loadbalancerPriority` nergens anders gebruikt wordt (een dubbele prioriteit laat de deployment falen);
- de Redis database nummers nergens anders gebruikt worden, ook niet door de vaste nummers in `MainStack.ts` (een dubbel nummer gaat niet fout, maar deelt dan cache of queue met een andere service). Het maximum is 111.

Wijzig `id` niet meer na de eerste deployment: dan worden de nested stack, secret key en database credentials opnieuw aangemaakt, en kan de deployment mislukken op namen die al bestaan.

Houd `taskSize.desiredTaskCount` op 1 (of 0 om de service uit te zetten). Elke task heeft een eigen `celery-beat`, dus met meer tasks wordt elke geplande taak dubbel gestart, ook het vernietigen.

## Handmatige stappen na de eerste deployment

Zolang niet alles is ingericht, toont OAB een melding met configuratiefouten. Dat is normaal.

### 1. Superuser

Via ECS Exec in de `web` container, vanuit `/app`:

```sh
python src/manage.py createsuperuser
```

Log daarna in op `/admin`. Bij de eerste keer moet je tweestapsauthenticatie instellen.

Een superuser mag alles in de admin, maar heeft in de applicatie zelf nog geen rol. Voeg de gebruiker daarvoor in de admin toe aan de groep `Administrator`.

### 2. E-mail uitzetten

Er is geen mailserver, maar OAB staat standaard ingesteld om e-mail te versturen, met ingevulde sjablonen. Zonder deze stap geeft OAB een fout zodra het een e-mail wil sturen, bijvoorbeeld bij het toewijzen van een beoordelaar. Een lijst die wel vernietigd is, krijgt dan toch de status mislukt.

Zet in `/admin/emails/emailconfig/` de optie **E-mailmeldingen inschakelen** uit en sla op.

### 3. Inloggen met Keycloak

In de Keycloak admin console (`https://keycloak.{hostedzone}/admin/master/console/`):

1. Maak een realm **`open-archiefbeheer`** aan.
2. Maak in die realm een client aan:

   | Instelling | Waarde |
   |---|---|
   | Client ID | `open-archiefbeheer` |
   | Client type | OpenID Connect |
   | Client authentication | On (confidential) |
   | Standard flow | On |
   | Valid Redirect URIs | `https://{subdomain}.{hostedzone}/oidc/callback/` |

3. Client → Roles: maak de rollen aan die je nodig hebt. De namen moeten exact overeenkomen met de groepen in OAB:

   | Rol | Mag |
   |---|---|
   | `Record Manager` | vernietigingslijsten maken en laten vernietigen |
   | `Reviewer` | vernietigingslijsten beoordelen |
   | `Co-reviewer` | meebeoordelen |
   | `Archivist` | de definitieve lijst beoordelen |
   | `Administrator` | al het bovenstaande, en de instellingen in de applicatie wijzigen |
   | `Superuser` | alles in de admin, maar niets extra in de applicatie |

4. Client → Client scopes → `open-archiefbeheer-dedicated` → Add mapper → "User Client Role":
   - Client ID: `open-archiefbeheer`
   - Token Claim Name: `groups`
   - Multivalued: On
   - Add to userinfo: On
5. Ken de rollen toe aan gebruikers. Inloggen met een medewerkersaccount gaat via een identity provider in de realm, zie [GZAC setup](./GZAC-setup.md) voor een voorbeeld.

> **Let op**: iedereen die in de realm kan inloggen, kan ook in OAB inloggen. Ook zonder rol kan die gebruiker via de API gegevens inzien: zaken die op een vernietigingslijst staan, het logboek en de namen en e-mailadressen van gebruikers. Laat dus alleen de juiste mensen toe in de realm.

In de admin van OAB:

1. Maak in `/admin/mozilla_django_oidc_db/oidcprovider/` een provider aan. Vul als *Discovery endpoint* `https://keycloak.{hostedzone}/realms/open-archiefbeheer/` in, met de slash op het eind. De andere endpoints worden bij het opslaan ingevuld.
2. Open in `/admin/mozilla_django_oidc_db/oidcclient/` de client `admin-oidc`:
   - Zet *ingeschakeld* aan en kies de provider.
   - Vul *Client ID* (`open-archiefbeheer`) en *Secret* in. Het secret staat in Keycloak bij de client → tab "Credentials".
   - Neem deze *options* over:

   ```json
   {
     "user_settings": {
       "claim_mappings": {
         "username": ["preferred_username"],
         "first_name": ["given_name"],
         "last_name": ["family_name"],
         "email": ["email"]
       },
       "username_case_sensitive": false
     },
     "groups_settings": {
       "claim_mapping": ["groups"],
       "sync": false,
       "default_groups": [],
       "make_users_staff": true,
       "superuser_group_names": ["Superuser"]
     }
   }
   ```

De rollen uit Keycloak zijn leidend: bij elke keer inloggen worden de groepen van de gebruiker in OAB daaraan gelijk gemaakt. `"sync": false` betekent alleen dat OAB geen nieuwe groepen aanmaakt voor rollen die het niet kent.

### 4. Koppeling met Open Zaak

In Open Zaak: maak onder *API Autorisaties > Applicaties* een applicatie voor OAB aan met een client ID en secret, en zet *heeft alle autorisaties* aan.

In OAB: maak in `/admin/zgw_consumers/service/` deze services aan. De eerste vier wijzen allemaal naar **dezelfde** Open Zaak en gebruiken het client ID en secret van hierboven.

| Type | Basis-URL | Autorisatietype |
|---|---|---|
| ZRC (Zaken API) | `https://{open-zaak-subdomain}.{hostedzone}/zaken/api/v1/` | ZGW client_id en secret |
| ZTC (Catalogi API) | `https://{open-zaak-subdomain}.{hostedzone}/catalogi/api/v1/` | ZGW client_id en secret |
| DRC (Documenten API) | `https://{open-zaak-subdomain}.{hostedzone}/documenten/api/v1/` | ZGW client_id en secret |
| BRC (Besluiten API) | `https://{open-zaak-subdomain}.{hostedzone}/besluiten/api/v1/` | ZGW client_id en secret |
| ORC (Overige) | `https://selectielijst.openzaak.nl/api/v1/` | Geen authorisatie |

Kies daarna in `/admin/config/apiconfig/` de ORC-service (Selectielijst) als *selectielijst API-service*.

### 5. Andere registraties

De plugins voor Objecten, Open Klant en Open Product staan standaard aan. Zet in `/admin/external_registers/externalregisterconfig/` de plugins uit die je niet gebruikt, anders blijft de melding met configuratiefouten staan. Gebruik je er wel een, maak dan voor elke registratie een service aan (type ORC) en kies die bij de plugin. OAB verwijdert dan ook de gegevens in die registratie die bij een vernietigde zaak horen.

### 6. Vernietigingsrapport

Na het vernietigen maakt OAB in Open Zaak een zaak aan met het vernietigingsrapport. Kies als `Administrator` in de applicatie onder *Instellingen > Vernietigingsrapport* de bronorganisatie (RSIN), het zaaktype, informatieobjecttype en resultaattype daarvoor. De eisen aan het zaaktype staan in de [handleiding](https://open-archiefbeheer.readthedocs.io/en/latest/manual/3-administrator/3.4-vernietigingsrapport-configureren.html).

## Zaken ophalen

OAB werkt met een eigen kopie van de zaken. Alleen zaken met archiefnominatie `vernietigen` die vóór vandaag zijn afgesloten worden opgehaald. Een zaak die je vandaag afsluit, verschijnt dus op zijn vroegst morgen.

De geplande taken (Nederlandse tijd):

| Taak | Wanneer | Op development |
|---|---|---|
| Nieuwe zaken ophalen | elke dag 00:00 | **draait niet**: de containers staan uit buiten 07:00 - 20:00 |
| Alle zaken opnieuw ophalen | zaterdag 12:00 | draait |
| Goedgekeurde lijsten vernietigen | elke dag 12:00 | **draait: zaken worden echt verwijderd** |

Haal op development de zaken daarom zelf op, op een van deze manieren:

- In de admin: `/admin/zaken/zaak/` → **Zaken opnieuw synchroniseren**. Dit draait op de achtergrond in `celery`.
- Via ECS Exec in de `celery` container, vanuit `/app`:

  ```sh
  python src/manage.py resync_zaken   # alle zaken opnieuw ophalen
  python src/manage.py cache_zaken    # alleen zaken met een latere einddatum dan de laatst opgehaalde
  ```

Gebruik bij twijfel `resync_zaken`: `cache_zaken` mist zaken die pas later aan de voorwaarden voldoen.

De worker doet één taak tegelijk. Een geplande of via de admin gestarte synchronisatie laat het vernietigen dus wachten. De commando's hierboven draaien buiten de worker om: start ze niet rond 12:00, als er lijsten vernietigd worden.

## Vernietigen

Start een record manager het vernietigen van een goedgekeurde lijst, dan geldt eerst een wachttijd van 7 dagen. Daarna vernietigt de taak van 12:00 de zaken. Dit is niet terug te draaien.

> **Let op**: probeer je een mislukte lijst opnieuw, dan vernietigt OAB **direct**, zonder wachttijd.

## Link naar een zaak aanpassen

Zaken in een lijst linken standaard naar de URL in de Zaken API (`{url}`). Die is in de browser niet leesbaar zonder token. Pas de link aan met `zaakUrlTemplate`, bijvoorbeeld naar GZAC of IKO:

```ts
zaakUrlTemplate: 'https://example.com/zaken/{identificatie}',
```

Tussen accolades staat een veld van de zaak. Gebruik geen spaties: dan start de container niet.

## Troubleshooting

- **`Geen ZRC service geconfigureerd`**: de services van Open Zaak ontbreken (stap 4).
- **`Connection refused` bij het toewijzen van een beoordelaar of na het vernietigen**: e-mail staat nog aan (stap 2).
- **500 op `/oidc/authenticate/`**: de OIDC client is nog niet ingericht (stap 3).
- **Ingelogd, maar geen knoppen**: de gebruiker heeft geen rol, of de rolnaam wijkt af van de groep in OAB (stap 3).
- **Service start niet**: bekijk de logs. Alle containers loggen naar dezelfde log group, de naam van de container staat vooraan in de log stream.

## Upgraden

1. Lees de [changelog](https://github.com/maykinmedia/open-archiefbeheer/blob/main/CHANGELOG.rst) en controleer de minimale versies van Open Zaak en de andere registraties.
2. Controleer dat er geen vernietigingslijst wordt verwerkt.
3. Pas `image` aan in de configuratie, en de versies in dit document. De `web` container draait de migraties bij het starten; de andere containers wachten daarop.
