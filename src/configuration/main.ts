import { Criticality } from '@gemeentenijmegen/aws-constructs';
import { Duration } from 'aws-cdk-lib';
import { InstanceClass, InstanceSize, InstanceType } from 'aws-cdk-lib/aws-ec2';
import { ScheduleExpression } from 'aws-cdk-lib/aws-scheduler';
import { Configuration } from '../ConfigurationInterfaces';
import { Statics } from '../Statics';

export const main: Configuration = {
  branch: 'main',
  buildEnvironment: Statics.gnBuildEnvironment,
  deploymentEnvironment: Statics.gnMijnServicesProd,
  useDockerhubCredentials: true,
  criticality: new Criticality('high'),
  alternativeDomainNames: ['mijn-services.nijmegen.nl'],
  useCustomRedisParameterGroup: true,
  cnameRecords: {
    '_762e893c9ea81e57b34ab11ed543256d': '_1c518863d978cddd100e65875b7c1136.djqtsrsxkq.acm-validations.aws.',
    '_b1b085f6b7bb12e30a7deaa16d9137e9.cf': '_8ea358006b327389c8e5c4e02e60bbfd.xlfgrmvvlj.acm-validations.aws.',
  },
  databases: Statics.databasesProduction,
  databaseSnapshotRetentionDays: 35,
  databaseInstanceType: InstanceType.of(InstanceClass.T4G, InstanceSize.MEDIUM),
  openklant: {
    image: 'maykinmedia/open-klant:2.15.0',
    logLevel: 'INFO',
  },
  openNotificaties: {
    image: 'openzaak/open-notificaties:1.16.2',
    logLevel: 'INFO',
    debug: false,
    persitNotifications: true,
    migrationImage: 'openzaak/open-notificaties:1.16.2',
    taskSize: {
      cpu: '512',
      memory: '1024',
      desiredTaskCount: 1,
    },
    celeryTaskSize: {
      cpu: '512',
      memory: '1024',
      desiredTaskCount: 1,
    },
    disableHealthcCheckCeleryContainer: true,
    useNewDatabase: true,
  },
  openZaak: {
    image: 'openzaak/open-zaak:1.30.0',
    logLevel: 'INFO',
    debug: false,
    apiVersion: '1.3.1',
    taskSize: {
      cpu: '2048',
      memory: '4096',
      desiredTaskCount: 1,
    },
    celeryTaskSize: {
      cpu: '1024',
      memory: '2048',
      desiredTaskCount: 1,
    },
    useNewDatabase: true,
    migrationImage: 'openzaak/open-zaak:1.30.0',
  },
  objectsService: {
    image: 'maykinmedia/open-object:4.1.0',
    migrationImage: 'maykinmedia/open-object:4.1.0',
    logLevel: 'INFO',
    debug: false,
    useNewDatabase: true,
    taskSize: {
      cpu: '1024',
      memory: '2048',
      desiredTaskCount: 1,
    },
    celeryTaskSize: {
      cpu: '256',
      memory: '512',
      desiredTaskCount: 1,
    },
    environment: {
      SITE_DOMAIN: 'https://mijn-services.nijmegen.nl/objects',
    },
  },
  ObjectNotificationServices: [
    {
      configKey: 'esfTaak',
      scheduleExpression: ScheduleExpression.rate(Duration.days(1)),
    },
  ],
  keyCloackServices: [
    {
      databaseName: 'mijn-services-keycloak',
      id: 'mijn-services-keycloak',
      image: 'quay.io/keycloak/keycloak:26.7.0',
      logLevel: 'INFO',
      subdomain: 'keycloak',
      debug: true,
      loadbalancerPriority: 50,
    },
  ],
  openZaakServices: [
    {
      id: 'woweb-open-zaak',
      image: 'openzaak/open-zaak:1.29.0',
      logLevel: 'INFO',
      celeryTaskSize: {
        cpu: '512',
        memory: '1024',
      },
      taskSize: {
        cpu: '1024',
        memory: '2048',
        desiredTaskCount: 1,
      },
      databaseName: 'woweb-open-zaak',
      subdomain: 'woweb-open-zaak',
      redisCacheDatabaseNumber: 16,
      redisCeleryDatabaseNumber: 17,
      loadbalancerPriority: 60,
    },
    {
      id: 'sociaal-domein-open-zaak',
      image: 'openzaak/open-zaak:1.28.1',
      logLevel: 'INFO',
      celeryTaskSize: {
        cpu: '512',
        memory: '1024',
      },
      taskSize: {
        cpu: '512',
        memory: '1024',
      },
      databaseName: 'sociaal-domein-open-zaak',
      subdomain: 'sociaal-domein-open-zaak',
      redisCacheDatabaseNumber: 18,
      redisCeleryDatabaseNumber: 19,
      loadbalancerPriority: 70,
    },
  ],
  openNotificatiesServices: [{
    id: 'woweb-open-notificaties',
    subdomain: 'woweb-open-notificaties',
    databaseName: 'woweb-open-notificaties',
    image: 'openzaak/open-notificaties:1.16.2',
    logLevel: 'INFO',
    debug: false,
    persistNotifications: true,
    loadbalancerPriority: 110,
    redisCacheDatabaseNumber: 20,
    redisCeleryDatabaseNumber: 21,
  }],
  // corsaZgwService: { // Schaduw draaien in productie, gekoppeld aan corsa-mock
  //   logLevel: 'DEBUG',
  //   debug: true,
  //   image: 'ghcr.io/gemeentenijmegen/corsa-zgw:e93bc0ad96d7503ae3dddba60b574fb343e93c0a',
  //   id: 'corsa-zgw',
  //   loadbalancerPriority: 80,
  //   subdomain: 'corsa-zgw',
  // },
};
