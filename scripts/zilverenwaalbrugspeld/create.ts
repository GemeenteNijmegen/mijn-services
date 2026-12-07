/**
 * Creates the zaaktype "Zilveren Waalbrugspeld" with its statustypen, roltypen,
 * resultaattypen, informatieobjecttypen and besluittype in a Catalogi API (Open Zaak).
 *
 * Process (https://www.nijmegen.nl/onderscheidingen/zilveren-waalbrugspeld-aanvragen/):
 * someone nominates a candidate with a form and at least 2 letters of support,
 * the gemeente calls the applicant, checks and assesses the nomination, and the
 * burgemeester decides on and presents the award.
 *
 * Usage:
 *   CATALOGI_API_URL=https://sociaal-domein-open-zaak.mijn-services-dev.csp-nijmegen.nl/catalogi/api/v1 \
 *   CATALOGUS_URL=https://.../catalogi/api/v1/catalogussen/<uuid> \
 *   CLIENT_ID=... CLIENT_SECRET=... \
 *   npx ts-node scripts/zilverenwaalbrugspeld/create.ts [--dry-run] [--publish]
 *
 * --dry-run  print the requests without sending them
 * --publish  publish the informatieobjecttypen, besluittype and zaaktype after creating them
 *            (without it everything stays a concept, so it can still be changed in the admin)
 */
import * as jwt from 'jsonwebtoken';

const ZAAKTYPE_IDENTIFICATIE = 'ZILVERENWAALBRUGSPELD';
const VERTROUWELIJKHEID = 'zaakvertrouwelijk';

const SELECTIELIJST = 'https://selectielijst.openzaak.nl/api/v1';
const PROCESTYPE_STATUS_TOEKENNEN = `${SELECTIELIJST}/procestypen/bb2109bd-795d-47a8-b7a8-4e4269505054`;
const SELECTIELIJST_TOEGEKEND = `${SELECTIELIJST}/resultaten/fa88a6fa-67c0-4944-b45b-ff331cb94bdc`;
const SELECTIELIJST_NIET_TOEGEKEND = `${SELECTIELIJST}/resultaten/1ec0f657-d598-4df7-aa61-a9e2cf3f974f`;
const SELECTIELIJST_AFGEBROKEN = `${SELECTIELIJST}/resultaten/6aba3d10-6a69-4142-a718-e301f8f4f902`;
const OMSCHRIJVING_TOEGEKEND = `${SELECTIELIJST}/resultaattypeomschrijvingen/fb65d251-1518-4185-865f-b8bdcfad07b1`;
const OMSCHRIJVING_AFGEWEZEN = `${SELECTIELIJST}/resultaattypeomschrijvingen/e6a0c939-3404-45b0-88e3-76c94fb80ea7`;
const OMSCHRIJVING_INGETROKKEN = `${SELECTIELIJST}/resultaattypeomschrijvingen/a6a0bd73-262a-401a-b629-9c4a908c69b5`;

const dryRun = process.argv.includes('--dry-run');
const publish = process.argv.includes('--publish');
const today = new Date().toISOString().substring(0, 10);

function requiredEnv(name: string): string {
  const value = process.env[name];
  if (!value) {
    if (dryRun) {
      return `<${name}>`;
    }
    throw new Error(`Environment variable ${name} is not set`);
  }
  return value;
}

const apiUrl = requiredEnv('CATALOGI_API_URL').replace(/\/$/, '');
const catalogus = requiredEnv('CATALOGUS_URL');
const clientId = requiredEnv('CLIENT_ID');
const clientSecret = requiredEnv('CLIENT_SECRET');

function token() {
  return jwt.sign({
    iss: clientId,
    iat: Math.floor(Date.now() / 1000),
    client_id: clientId,
    user_id: clientId,
    user_representation: clientId,
  }, clientSecret, { algorithm: 'HS256' });
}

let dryRunCounter = 0;

async function request(method: string, url: string, body?: object): Promise<any> {
  if (dryRun) {
    console.log(`${method} ${url}`);
    if (body) {
      console.log(JSON.stringify(body, null, 2));
    }
    dryRunCounter++;
    return { url: `${url}/dry-run-${dryRunCounter}`, count: 0, results: [] };
  }
  const response = await fetch(url, {
    method,
    headers: {
      'Content-Type': 'application/json',
      'Accept-Crs': 'EPSG:4326',
      'Content-Crs': 'EPSG:4326',
      'Authorization': `Bearer ${token()}`,
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await response.text();
  if (!response.ok) {
    throw new Error(`${method} ${url} failed with ${response.status}: ${text}`);
  }
  return text ? JSON.parse(text) : {};
}

async function create(resource: string, body: object): Promise<string> {
  const result = await request('POST', `${apiUrl}/${resource}`, body);
  console.log(`Created ${resource}: ${result.url}`);
  return result.url;
}

async function publishObject(url: string) {
  await request('POST', `${url}/publish`);
  console.log(`Published ${url}`);
}

async function zaaktypeExists(): Promise<boolean> {
  const query = new URLSearchParams({ identificatie: ZAAKTYPE_IDENTIFICATIE, status: 'alles' });
  const result = await request('GET', `${apiUrl}/zaaktypen?${query}`);
  return result.count > 0;
}

async function createInformatieobjecttypen() {
  const base = {
    catalogus,
    vertrouwelijkheidaanduiding: VERTROUWELIJKHEID,
    beginGeldigheid: today,
  };
  const aanvraagformulier = await create('informatieobjecttypen', {
    ...base,
    omschrijving: 'Aanvraagformulier Zilveren Waalbrugspeld',
    informatieobjectcategorie: 'Aanvraag',
  });
  const ondersteuningsbrief = await create('informatieobjecttypen', {
    ...base,
    omschrijving: 'Ondersteuningsbrief Zilveren Waalbrugspeld',
    informatieobjectcategorie: 'Brief',
  });
  const besluit = await create('informatieobjecttypen', {
    ...base,
    omschrijving: 'Besluit Zilveren Waalbrugspeld',
    informatieobjectcategorie: 'Besluit',
  });
  return { aanvraagformulier, ondersteuningsbrief, besluit };
}

async function createBesluittype(besluitInformatieobjecttype: string) {
  return create('besluittypen', {
    catalogus,
    omschrijving: 'Toekenning Zilveren Waalbrugspeld',
    besluitcategorie: 'Besluit',
    publicatieIndicatie: false,
    informatieobjecttypen: [besluitInformatieobjecttype],
    beginGeldigheid: today,
    toelichting: 'Besluit van de burgemeester over het toekennen van de Zilveren Waalbrugspeld.',
  });
}

async function createZaaktype(besluittype: string) {
  return create('zaaktypen', {
    catalogus,
    identificatie: ZAAKTYPE_IDENTIFICATIE,
    omschrijving: 'Zilveren Waalbrugspeld',
    vertrouwelijkheidaanduiding: VERTROUWELIJKHEID,
    doel: 'Iemand die zich minimaal 10 jaar op bijzondere wijze heeft ingezet voor de Nijmeegse samenleving onderscheiden met de Zilveren Waalbrugspeld.',
    aanleiding: 'Een aanvrager draagt een kandidaat voor met het aanvraagformulier en minimaal 2 ondersteuningsbrieven.',
    toelichting: 'Na ontvangst belt de gemeente de aanvrager, controleert de aanvraag op volledigheid en beoordeelt deze. De burgemeester beslist en reikt de speld uit. Voordragen kan het hele jaar, uiterlijk 8 weken voor de uitreiking.',
    indicatieInternOfExtern: 'extern',
    handelingInitiator: 'Aanvragen',
    onderwerp: 'Zilveren Waalbrugspeld',
    handelingBehandelaar: 'Beoordelen',
    doorlooptijd: 'P8W',
    opschortingEnAanhoudingMogelijk: false,
    verlengingMogelijk: false,
    trefwoorden: ['onderscheiding', 'waalbrugspeld'],
    publicatieIndicatie: false,
    productenOfDiensten: ['https://www.nijmegen.nl/onderscheidingen/zilveren-waalbrugspeld-aanvragen/'],
    selectielijstProcestype: PROCESTYPE_STATUS_TOEKENNEN,
    referentieproces: { naam: 'Status toekennen' },
    verantwoordelijke: 'Gemeente Nijmegen',
    beginGeldigheid: today,
    versiedatum: today,
    besluittypen: [besluittype],
    gerelateerdeZaaktypen: [],
    deelzaaktypen: [],
  });
}

async function createStatustypen(zaaktype: string) {
  const statustypen = [
    { omschrijving: 'Aanvraag ontvangen', statustekst: 'Wij hebben uw aanvraag ontvangen.', informeren: true },
    { omschrijving: 'Contact opgenomen', statustekst: 'Wij hebben telefonisch contact met u opgenomen over uw aanvraag.', informeren: false },
    { omschrijving: 'In behandeling', statustekst: 'Uw aanvraag is compleet. Wij beoordelen de aanvraag.', informeren: true },
    { omschrijving: 'Besluit genomen', statustekst: 'De burgemeester heeft een besluit genomen over uw aanvraag.', informeren: true },
    { omschrijving: 'Afgerond', statustekst: 'Uw aanvraag is afgerond.', informeren: true },
  ];
  for (const [index, statustype] of statustypen.entries()) {
    await create('statustypen', { ...statustype, zaaktype, volgnummer: index + 1 });
  }
}

async function createRoltypen(zaaktype: string) {
  const roltypen = [
    { omschrijving: 'Aanvrager', omschrijvingGeneriek: 'initiator' },
    { omschrijving: 'Kandidaat', omschrijvingGeneriek: 'belanghebbende' },
    { omschrijving: 'Behandelaar', omschrijvingGeneriek: 'behandelaar' },
    { omschrijving: 'Burgemeester', omschrijvingGeneriek: 'beslisser' },
  ];
  for (const roltype of roltypen) {
    await create('roltypen', { ...roltype, zaaktype });
  }
}

async function createResultaattypen(zaaktype: string, besluittype: string) {
  await create('resultaattypen', {
    zaaktype,
    omschrijving: 'Toegekend',
    resultaattypeomschrijving: OMSCHRIJVING_TOEGEKEND,
    selectielijstklasse: SELECTIELIJST_TOEGEKEND,
    toelichting: 'De Zilveren Waalbrugspeld is toegekend. Het dossier wordt bewaard zolang de gedecoreerde leeft.',
    brondatumArchiefprocedure: {
      afleidingswijze: 'ander_datumkenmerk',
      datumkenmerk: 'overlijdensdatum',
      objecttype: 'natuurlijk_persoon',
      registratie: 'BRP',
    },
    besluittypen: [besluittype],
  });
  await create('resultaattypen', {
    zaaktype,
    omschrijving: 'Niet toegekend',
    resultaattypeomschrijving: OMSCHRIJVING_AFGEWEZEN,
    selectielijstklasse: SELECTIELIJST_NIET_TOEGEKEND,
    brondatumArchiefprocedure: { afleidingswijze: 'afgehandeld' },
    besluittypen: [besluittype],
  });
  await create('resultaattypen', {
    zaaktype,
    omschrijving: 'Ingetrokken',
    resultaattypeomschrijving: OMSCHRIJVING_INGETROKKEN,
    selectielijstklasse: SELECTIELIJST_AFGEBROKEN,
    toelichting: 'De aanvraag is ingetrokken of niet compleet gemaakt.',
    brondatumArchiefprocedure: { afleidingswijze: 'afgehandeld' },
  });
}

async function linkInformatieobjecttypen(zaaktype: string, informatieobjecttypen: { aanvraagformulier: string; ondersteuningsbrief: string; besluit: string }) {
  const links = [
    { informatieobjecttype: informatieobjecttypen.aanvraagformulier, richting: 'inkomend' },
    { informatieobjecttype: informatieobjecttypen.ondersteuningsbrief, richting: 'inkomend' },
    { informatieobjecttype: informatieobjecttypen.besluit, richting: 'uitgaand' },
  ];
  for (const [index, link] of links.entries()) {
    await create('zaaktype-informatieobjecttypen', { ...link, zaaktype, volgnummer: index + 1 });
  }
}

async function main() {
  if (await zaaktypeExists()) {
    throw new Error(`A zaaktype with identificatie ${ZAAKTYPE_IDENTIFICATIE} already exists in ${apiUrl}`);
  }

  const informatieobjecttypen = await createInformatieobjecttypen();
  const besluittype = await createBesluittype(informatieobjecttypen.besluit);
  const zaaktype = await createZaaktype(besluittype);
  await createStatustypen(zaaktype);
  await createRoltypen(zaaktype);
  await createResultaattypen(zaaktype, besluittype);
  await linkInformatieobjecttypen(zaaktype, informatieobjecttypen);

  if (publish) {
    for (const informatieobjecttype of Object.values(informatieobjecttypen)) {
      await publishObject(informatieobjecttype);
    }
    await publishObject(besluittype);
    await publishObject(zaaktype);
  }

  console.log(`Done. Zaaktype: ${zaaktype}`);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
