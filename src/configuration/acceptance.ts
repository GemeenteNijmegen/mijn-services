import { Criticality } from '@gemeentenijmegen/aws-constructs';
import { Duration } from 'aws-cdk-lib';
import { InstanceClass, InstanceSize, InstanceType } from 'aws-cdk-lib/aws-ec2';
import { ScheduleExpression } from 'aws-cdk-lib/aws-scheduler';
import { Configuration } from '../ConfigurationInterfaces';
import { Statics } from '../Statics';

export const acceptance: Configuration = {
  branch: 'acceptance',
  buildEnvironment: Statics.gnBuildEnvironment,
  deploymentEnvironment: Statics.gnMijnServicesAccp,
  useDockerhubCredentials: true,
  criticality: new Criticality('medium'),
  alternativeDomainNames: ['mijn-services.accp.nijmegen.nl'],
  cnameRecords: {
    '_b528d6157c2d9a369bf7d7812881d466': '_189b6977b0d0141d6cbb01e0ba1386e6.djqtsrsxkq.acm-validations.aws.', // mijn-services-accp.csp-nijmegen.nl
    '_22e7332b63fd18e078cd3715738d18d9.cf': '_e5d28e1bd0ff65a32fd6ff0c794963a5.xlfgrmvvlj.acm-validations.aws.', //cf.mijn-services-accp.csp-nijmegen.nl
  },
  createTransferServer: false,
  useCustomRedisParameterGroup: true,
  databases: Statics.databasesAcceptance,
  databaseSnapshotRetentionDays: 10,
  databaseInstanceType: InstanceType.of(InstanceClass.T4G, InstanceSize.MEDIUM),
  openklant: {
    image: 'maykinmedia/open-klant:2.15.0',
    logLevel: 'DEBUG',
    debug: true,
    taskSize: {
      cpu: '512',
      memory: '1024',
    },
  },
  openNotificaties: {
    image: 'openzaak/open-notificaties:1.16.2',
    logLevel: 'DEBUG',
    debug: true,
    persitNotifications: true,
    migrationImage: 'openzaak/open-notificaties:1.16.2',
    useNewDatabase: true,
    taskSize: {
      cpu: '512',
      memory: '1024',
      desiredTaskCount: 1,
    },
    disableHealthcCheckCeleryContainer: true,
  },
  openZaak: { // Only used for formulieren. See openZaakServices for how to deploy muliple open-zaak services.
    image: 'openzaak/open-zaak:1.30.0',
    logLevel: 'DEBUG',
    debug: true,
    apiVersion: '1.3.1',
    useNewDatabase: true,
    taskSize: {
      desiredTaskCount: 1,
      cpu: '512',
      memory: '1024',
    },
    celeryTaskSize: {
      desiredTaskCount: 1,
      cpu: '512',
      memory: '1024',
    },
    migrationImage: 'openzaak/open-zaak:1.30.0',
  },
  objectsService: {
    image: 'maykinmedia/open-object:4.1.0',
    migrationImage: 'maykinmedia/open-object:4.1.0',
    logLevel: 'DEBUG',
    debug: true,
    useNewDatabase: true,
    environment: {
      SITE_DOMAIN: 'https://mijn-services.accp.nijmegen.nl/objects',
    },
    taskSize: {
      cpu: '1024', // 1vCPU
      memory: '2048', // 2GB
    },
  },
  openProductServices: {
    image: 'maykinmedia/open-product:1.2.0',
    logLevel: 'DEBUG',
    debug: true,
  },
  outputManagementComponents: [
    {
      cdkId: 'local-omc',
      path: 'local-omc', // Without /
      image: 'worthnl/notifynl-omc:1.15.8',
      debug: true,
      mode: 'Development',
      openKlantUrl: 'mijn-services.accp.nijmegen.nl/open-klant/klantinteracties/api/v1',
      zakenApiUrl: 'mijn-services.accp.nijmegen.nl/open-zaak/zaken/api/v1',
      notificatiesApiUrl: 'mijn-services.accp.nijmegen.nl/open-notificaties/api/v1',
      zgwTokenInformation: {
        audience: '', // This must be empty for the token to start working... no clue as to why.
        issuer: 'OMC',
        userId: 'OMC',
        username: 'OMC',
      },
      templates: {
        zaakCreateEmail: 'e2915eea-de25-48f5-8292-879d369060fa',
        zaakUpdateEmail: 'e868044f-4a30-42c9-b1bf-8ad95ec2a6b8',
        zaakCloseEmail: '14cebdee-a179-4e0e-b7de-c660fdd47c57',
        zaakCreateSms: 'b17f8f7a-6992-466d-8248-3f1c077610ce',
        zaakUpdateSms: '0ff5f21a-2af1-4fd4-8080-45cff34e0df7',
        zaakCloseSms: 'ac885f24-09d8-4702-845f-2f53cd045790',
        taskAssignedEmail: 'e2915eea-de25-48f5-8292-879d369060fa',
        taskAssignedSms: 'b17f8f7a-6992-466d-8248-3f1c077610ce',
      },
      usePostguardFlag: true,
    },
  ],
  ObjectNotificationServices: [
    {
      configKey: 'esfTaak',
      scheduleExpression: ScheduleExpression.rate(Duration.days(1)),
    },
  ],
  openZaakServices: [{
    image: 'openzaak/open-zaak:1.29.0',
    logLevel: 'DEBUG',
    debug: true,
    celeryTaskSize: {
      cpu: '512',
      memory: '1024',
    },
    taskSize: {
      cpu: '512',
      memory: '1024',
    },
    databaseName: 'woweb-open-zaak',
    id: 'woweb-open-zaak',
    subdomain: 'woweb-open-zaak',
    redisCacheDatabaseNumber: 17,
    redisCeleryDatabaseNumber: 18,
    loadbalancerPriority: 50,
    disableNotifications: false,
  }],
  keyCloackServices: [
    {
      databaseName: 'mijn-services-keycloak',
      id: 'mijn-services-keycloak',
      image: 'quay.io/keycloak/keycloak:26.7.0',
      logLevel: 'INFO',
      subdomain: 'keycloak',
      debug: true,
      loadbalancerPriority: 60,
    },
  ],
  corsaZgwService: {
    logLevel: 'DEBUG',
    debug: true,
    image: 'ghcr.io/gemeentenijmegen/corsa-zgw:4024a272bf9ee16f13f27b86a6dad2dbd79234af',
    id: 'corsa-zgw',
    loadbalancerPriority: 70,
    subdomain: 'corsa-zgw',
  },
  openNotificatiesServices: [{
    id: 'woweb-open-notificaties',
    subdomain: 'woweb-open-notificaties',
    databaseName: 'woweb-open-notificaties',
    image: 'openzaak/open-notificaties:1.16.2',
    logLevel: 'DEBUG',
    debug: true,
    persistNotifications: true,
    loadbalancerPriority: 110,
    redisCacheDatabaseNumber: 20,
    redisCeleryDatabaseNumber: 21,
  }],
};
