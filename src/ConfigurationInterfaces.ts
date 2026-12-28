import { Criticality } from '@gemeentenijmegen/aws-constructs';
import { Environment } from 'aws-cdk-lib';
import { InstanceType } from 'aws-cdk-lib/aws-ec2';
import { ScheduleExpression } from 'aws-cdk-lib/aws-scheduler';
import { OperatingHours } from './constructs/operating-hours/OperatingHourEnforcer';

/**
 * Adds a configuration field to another interface
 */

export interface Configurable {
  configuration: Configuration;
}
/**
 * Basic configuration options per environment
 */

export interface Configuration {
  /**
   * Branch name for the applicible branch (this branch)
   */
  branch: string;

  /**
   * The pipeline will run from this environment
   *
   * Use this environment for your initial manual deploy
   */
  buildEnvironment: Required<Environment>;

  /**
   * Environment to deploy the application to
   *
   * The pipeline (which usually runs in the build account) will
   * deploy the application to this environment. This is usually
   * the workload AWS account in our default region.
   */
  deploymentEnvironment: Required<Environment>;

  /**
   * Base criticality for monitoring deployed for this branch.
   */
  criticality: Criticality;

  /**
   * Provie alternative domain names
   */
  alternativeDomainNames?: string[];

  /**
   * CNAME records to create for this project
   * E.g. for certificates.
   */
  cnameRecords?: Record<string, string>;


  /**
   * Container operational hours
   */
  containerOperationalHours?: OperatingHours;

  /**
   * A list of databases that is created for
   * the particular environment.
   */
  databases: string[];

  /**
   * Configure the backup retention period in days
   * this is the standard DRS backup feature.
   * This can be configured seperately from any AWS
   * Backup plans.
   * @default 35
   */
  databaseSnapshotRetentionDays?: number;

  /**
   * Instance type of the RDS database instance.
   * Changing this on an existing instance restarts it,
   * causing a short database outage.
   * @default t3.micro
   */
  databaseInstanceType?: InstanceType;

  /**
   * Create a transfer server & user for allowing
   * access to the filesystem via SFTP
   */
  createTransferServer?: boolean;

  /**
   * When true, deploys a custom Redis parameter group that increases the number of databases from 16 to 112.
   * Note: changing this on an existing cluster requires replacement.
   * @default false
   */
  useCustomRedisParameterGroup?: boolean;

  /**
   * Configuration for open klant
   */
  openklant?: OpenKlantConfiguration;

  /**
   * Configuration for open notifications
   * Note: deplends on open zaak service being deployed as well.
   */
  openNotificaties?: OpenNotificatiesConfiguration;

  /**
   * Configuration for open zaak
   */
  openZaak?: OpenZaakConfiguration;

  /**
   * Configuration for open zeken services
   */
  openZaakServices?: OpenZaakConfigurationV2[];

  /**
   * Configurations for OMCs
   */
  outputManagementComponents?: OutputManagementComponentConfiguration[];

  /**
   * List or open klant registration services
   */
  openKlantRegistrationServices?: OpenKlantRegistrationServiceConfiguration[];

  /**
   * Configuration for objects service
   */
  objectsService?: ObjectsConfiguration;

  /**
   * Configuration for Keycloack services
   */
  keyCloackServices?: KeyCloakConfigurationV2[];

  /**
   * Config for services meant for acc only right now
   */
  gzacServices?: GZACConfiguration[];

  gzacFrontendServices?: GZACFrontendConfiguration[];

  /**
   * List of IKO (Integraal Klant & Objectbeeld) instances to deploy.
   * Each instance gets its own database and subdomain.
   */
  ikoServices?: IKOConfiguration[];

  /**
   * List of Open Notificaties instances to deploy, usually one per Open Zaak.
   * Each instance gets its own database and subdomain. The link with an
   * Open Zaak (autorisaties, credentials, kanalen) is configured in the admin.
   */
  openNotificatiesServices?: OpenNotificatiesConfigurationV2[];

  /**
   * List of Open Archiefbeheer instances to deploy, one per Open Zaak that needs archiving.
   * Each instance gets its own database and subdomain. The connection with the
   * Open Zaak is configured in the admin.
   */
  openArchiefbeheerServices?: OpenArchiefbeheerConfiguration[];

  openProductServices?: OpenProductServicesConfiguration;

  corsaZgwService?: CorsaZgwServiceConfiguration;

  /**
   * List of VTB (open-vtb) service instances to deploy.
   * Each instance gets its own database and subdomain.
   */
  vtbServices?: VtbConfiguration[];

  /**
   * When true deploys a hello world service
   * @default false
   */
  helloWorlService?: boolean;

  ObjectNotificationServices?: ObjectNotificationServiceConfiguration[];


  /**
   * Credentials are always created, this toggles if they are used
   * @default false
   */
  useDockerhubCredentials?: boolean;

}

export interface ObjectNotificationServiceConfiguration {
  /** A string parseable as cron string by the eventbridge scheduler */
  scheduleExpression: ScheduleExpression;
  configKey: string;
}


export interface OpenKlantConfiguration extends MainTaskSizeConfiguration, CeleryTaskSizeConfiguration {
  /**
   * Docker image to use.
   * Usually includes the version number.
   */
  image: string;
  /**
   * Log level for the container
   */
  logLevel: 'DEBUG' | 'INFO' | 'ERROR';
  /**
   * Enable debug mode and logging
   */
  debug?: boolean;
}

export interface OpenNotificatiesConfiguration extends MainTaskSizeConfiguration, CeleryTaskSizeConfiguration,
  DatabaseMigrationToggle, MigrationImage, HealthCheckOptions {
  /**
   * Docker image to use.
   * Usually includes the version number.
   */
  image: string;
  /**
   * Log level for the container
   */
  logLevel: 'DEBUG' | 'INFO' | 'ERROR';
  /**
   * Enable debug mode and logging
   */
  debug?: boolean;
  /**
   * @default false
   */
  persitNotifications?: boolean;
}

export interface OpenZaakConfiguration extends MainTaskSizeConfiguration, CeleryTaskSizeConfiguration,
  DatabaseMigrationToggle, MigrationImage, HealthCheckOptions {
  /**
   * Docker image to use.
   * Usually includes the version number.
   */
  image: string;
  /**
   * Log level for the container
   */
  logLevel: 'DEBUG' | 'INFO' | 'ERROR';
  /**
   * Enable debug mode and logging
   */
  debug?: boolean;
  /**
   * API-version header value. Should coinside with the version
   * implemented in the container image.
   * Note: this is a workaround as this should be set by the service
   * itself but that does not seem to happen.
   */
  apiVersion: string;
}

export interface OpenZaakConfigurationV2 extends Omit<OpenZaakConfiguration, 'apiVersion'> {
  /**
   * Name of the database to use
   */
  databaseName: string;
  /**
   * Subdomain to expose this open-zaak on
   */
  subdomain: string;
  /**
   * A human readable identifier used to register this open-zaak (cdk and descriptions)
   */
  id: string;
  /**
   * Redis DB index for caching for this open-zaak instance.
   */
  redisCacheDatabaseNumber: number;
  /**
   * Redis DB index for celery queue and results for this open-zaak instance.
   */
  redisCeleryDatabaseNumber: number;
  /**
   * Loadblancer rule priority number (should be unique for all rules)
   */
  loadbalancerPriority: number;
  /**
   * Disable notifications (so no open-notificaties is required)
   * @default true
   */
  disableNotifications?: boolean;
}
export interface ObjectsConfiguration extends MainTaskSizeConfiguration, CeleryTaskSizeConfiguration, DatabaseMigrationToggle, EnvironmentReference {
  /**
   * Docker image to use.
   * Usually includes the version number.
   */
  image: string;
  /**
   * Image (usually a newer version than `image`) used for the standalone
   * database migration task definition. When set, a CDK-owned `objects-migrate`
   * task definition is created that runs `python src/manage.py migrate` off the
   * load balancer, to be executed via the `src/django-migrate` runner during a
   * maintenance window. This lets the migration run against the new version
   * ahead of (and independently from) moving the service to that version.
   *
   * Leave unset outside of a migration window; no migration task is created.
   * @default - no migration task definition is created
   */
  migrationImage?: string;
  /**
   * Log level for the container
   */
  logLevel: 'DEBUG' | 'INFO' | 'ERROR';
  /**
   * Enable debug mode and logging
   */
  debug?: boolean;
}

export interface OutputManagementComponentConfiguration {
  /**
   * Construct CDK is. Used as `new OMC(this, props.cdkId, {...});`
   */
  cdkId: string;
  /**
   * Path to mount this OMC on in the API gateway
   */
  path: string;
  /**
   * Docker image to use.
   * Usually includes the version number.
   */
  image: string;
  /**
   * Enable debug mode and logging
   */
  debug?: boolean;
  /**
   * The OMC component can run in different modes.
   * Development mode enables additonal logging
   */
  mode: 'Development' | 'Production';
  /**
   * Set the URL of the open klant component to use (do not include https://)
   * Note: Secret for API key is generated by the construct itself and can be
   * configured using the console.
   */
  openKlantUrl: string;
  /**
   * Set the URL of the zaken api component to use (do not include https://)
   * Note: Secret for API key is generated by the construct itself and can be
   * configured using the console.
   */
  zakenApiUrl: string;
  /**
   * Set the URL of the notificatie api component to use (do not include https://)
   * Note: Secret for API key is generated by the construct itself and can be
   * configured using the console.
   */
  notificatiesApiUrl: string;
  /**
   * API URL (net als zaken api url) voor objecten API
   * @default none
   */
  objectenApiUrl?: string;
  /**
   * API URL (net als zaken api url) voor objecttypen API
   * @default none
   */
  objecttypenApiUrl?: string;
  /**
   * API URL (net als zaken api url) voor besluiten API
   * @default none
   */
  besluitenApiUrl?: string;
  /**
   * Information to include in the ZGW token
   * build for authenticating at other ZGW APIs.
   */
  zgwTokenInformation: {
    issuer: string;
    audience: string;
    userId: string;
    username: string;
  };
  /**
   * Taak objecttype uuid
   */
  taakObjecttypeUuid?: string;
  /**
   * Template UUIDs defined in NotifyNL to use for notifications.
   */
  templates: {
    zaakCreateEmail?: string;
    zaakUpdateEmail?: string;
    zaakCloseEmail?: string;
    taskAssignedEmail?: string;
    messsageEmail?: string;
    zaakCreateSms?: string;
    zaakUpdateSms?: string;
    zaakCloseSms?: string;
    taskAssignedSms?: string;
    messsageSms?: string;
  };

  usePostguardFlag?: boolean; //Fieldlab 11-5 flag: Postguard demo
}

export interface OpenKlantRegistrationServiceConfiguration {
  /**
   * Construct CDK is. Used as `new OMC(this, props.cdkId, {...});`
   */
  cdkId: string;
  /**
   * Path to mount this OMC on in the API gateway
   */
  path: string;
  /**
   * The API url for OpenKlant (including /api/v1/)
   */
  openKlantUrl: string;
  /**
   * The API url for Zaken API (including /zaken/api/v1/)
   */
  zakenApiUrl: string;
  /**
   * Enable additional logging
   */
  debug: boolean;
  /**
   * Which rol types to accept and register in OpenKlant
   */
  roltypesToRegister: ('adviseur' |
    'behandelaar' |
    'belanghebbende' |
    'beslisser' |
    'initiator' |
    'klantcontacter' |
    'zaakcoordinator' |
    'mede_initiator')[];
  /**
   * Different strategies that the service will use to register the contactinfo in OpenKlant
   * See the README of this particular service for more information.
   */
  strategy: 'rolregistrationsinglepartij' // Convert the rol to a partij and store the partij id in the rol. Check if the partij exists and update digitale addressen (cannot be used in production)
  |
  'partijperrol' // Convert the rol to a partij en store the partij id in the rol. Uses a dummy partij identificatie to keep each partij unique and for easy removal later on.
  |
  'partijperroldry' // Without updating the rol in the Zaken api
  |
  'partijperrol-with-form'; // Get contactgegevens and preference from form instead of rol


  /**
   * Flag to enable processing of notifications
   */
  enabled: boolean;
  /**
   * Whitelist of catalogi to respond to based on roltype catalogus field
   * Provide a whitelist list of uuid's of catalogi.
   * @default - all catalogi
   */
  catalogiWhitelist?: string[];
}

export interface KeyCloakConfigurationV2 {
  /**
 * Docker image to use.
 * Usually includes the version number.
 */
  image: string;
  /**
   * Log level for the container
   */
  logLevel: 'DEBUG' | 'INFO' | 'ERROR';
  /**
   * Enable debug mode and logging
   */
  debug?: boolean;
  /**
   * Name of the db to be created (should be unique for this project)
   */
  databaseName: string;
  /**
   * CDK ID
   */
  id: string;
  /**
   * Subdomain to expose this keycloak on.
   */
  subdomain: string;
  /**
   * Loadbalancer priorty
   */
  loadbalancerPriority: number;
}


export interface GZACFrontendConfiguration extends MainTaskSizeConfiguration {
  /**
   * CDK ID
   */
  id: string;
  /**
   * The subdomain to publish this service on.
   */
  subdomain: string;
  /**
   * Docker image to use.
   * Usually includes the version number.
   */
  image: string;
  /**
   * Log level for the container
   */
  logLevel: 'DEBUG' | 'INFO' | 'ERROR';
  /*
   * Enable debug mode and logging
   */
  debug?: boolean;
  /**
   * Loadbalancer rule prio.
   */
  loadbalancerPriority: number;
}

export interface GZACConfiguration extends MainTaskSizeConfiguration {
  /**
   * Subdomain to publish this service on
   */
  subdomain: string;
  /**
   * CDK ID
   */
  id: string;
  /**
   * database name (auto created)
   */
  databaseName: string;
  /**
   * Docker image to use.
   * Usually includes the version number.
   */
  image: string;
  /**
   * Log level for the container
   */
  logLevel: 'DEBUG' | 'INFO' | 'ERROR';
  /**
   * Enable debug mode and logging
   */
  debug?: boolean;
  /**
   * Enable Valtimo draft mode, allowing admins to create and edit
   * case definitions and global configuration (plugins etc.) in the UI.
   * Should not be enabled in production.
   * @default false
   */
  enableDrafts?: boolean;
  /**
   * Loadbalancer rule prio.
   */
  loadbalancerPriority: number;
}

export interface IKOConfiguration extends MainTaskSizeConfiguration {
  /**
   * CDK ID
   */
  id: string;
  /**
   * Subdomain to publish this service on
   */
  subdomain: string;
  /**
   * database name (auto created)
   */
  databaseName: string;
  /**
   * Docker image to use.
   * Usually includes the version number.
   */
  image: string;
  /**
   * Log level for the container
   */
  logLevel: 'DEBUG' | 'INFO' | 'ERROR';
  /**
   * Enable debug mode and logging
   * Also shows raw request headers (including tokens) in IKO's debug trace viewer,
   * do not enable in production.
   */
  debug?: boolean;
  /**
   * Loadbalancer rule prio.
   */
  loadbalancerPriority: number;
  /**
   * Redis database number to use in the shared cache cluster.
   * Must be unique across all services.
   */
  redisDatabaseNumber: number;
  /**
   * Keycloak realm used for admin login and API tokens
   * @default iko
   */
  keycloakRealm?: string;
  /**
   * Keycloak client ID used for admin login. Also the expected audience
   * and the client whose roles are used for API access.
   * @default iko
   */
  keycloakClientId?: string;
}

export interface OpenNotificatiesConfigurationV2 extends MainTaskSizeConfiguration {
  /**
   * CDK ID, also used in descriptions.
   * Do not change after the first deployment: it recreates the secret key and database credentials.
   */
  id: string;
  /**
   * Subdomain to publish this service on
   */
  subdomain: string;
  /**
   * Database name (auto created)
   */
  databaseName: string;
  /**
   * Docker image to use.
   * Usually includes the version number.
   */
  image: string;
  /**
   * Log level for the containers
   */
  logLevel: 'DEBUG' | 'INFO' | 'ERROR';
  /**
   * Enable debug mode and logging
   */
  debug?: boolean;
  /**
   * Keep sent notifications in the database (for 30 days)
   * @default false
   */
  persistNotifications?: boolean;
  /**
   * Loadbalancer rule priority, must be unique across all rules
   */
  loadbalancerPriority: number;
  /**
   * Redis database number for the cache.
   * Must be unique across all services.
   */
  redisCacheDatabaseNumber: number;
  /**
   * Redis database number for the celery broker and results.
   * Must be unique across all services.
   */
  redisCeleryDatabaseNumber: number;
}

export interface OpenArchiefbeheerConfiguration extends MainTaskSizeConfiguration {
  /**
   * CDK ID, also used in descriptions.
   * Do not change after the first deployment: it recreates the secret key and database credentials.
   */
  id: string;
  /**
   * Subdomain to publish this service on
   */
  subdomain: string;
  /**
   * Database name (auto created)
   */
  databaseName: string;
  /**
   * Docker image to use.
   * Usually includes the version number.
   */
  image: string;
  /**
   * Docker image of nginx, which runs in front of the application.
   * Use a standard nginx image, pinned to a version.
   */
  nginxImage: string;
  /**
   * Log level for the containers
   */
  logLevel: 'DEBUG' | 'INFO' | 'ERROR';
  /**
   * Enable debug mode and logging
   */
  debug?: boolean;
  /**
   * Link to a case in the user interface. Fields of the case can be used
   * as placeholders, e.g. https://example.com/zaken/{identificatie}
   * Must not contain spaces: the container doesn't start with them.
   * @default - '{url}', the URL of the case in the Open Zaak API
   */
  zaakUrlTemplate?: string;
  /**
   * Loadbalancer rule priority, must be unique across all rules
   */
  loadbalancerPriority: number;
  /**
   * Redis database number for the cache.
   * Must be unique across all services.
   */
  redisCacheDatabaseNumber: number;
  /**
   * Redis database number for the celery broker and results.
   * Must be unique across all services.
   */
  redisCeleryDatabaseNumber: number;
}

export interface OpenProductServicesConfiguration extends MainTaskSizeConfiguration, CeleryTaskSizeConfiguration, DatabaseMigrationToggle {
  /**
   * Open Product imagetag
   */
  image: string;
  /**
   * Log level for the container
   */
  logLevel: 'DEBUG' | 'INFO' | 'ERROR';
  /**
   * Enable debug mode and logging
   */
  debug?: boolean;
}

export interface MainTaskSizeConfiguration {
  /**
   * Configure the task size for the main service
   * @default - cdk defaults
   */
  taskSize?: {
    cpu: string;
    memory: string;
    /**
     * Set the desired task count
     * @default 1
     */
    desiredTaskCount?: number;
  };
}

export interface CeleryTaskSizeConfiguration {
  /**
   * Configure the task size for the celery service
   * @default - cdk defaults
  */
  celeryTaskSize?: {
    cpu: string;
    memory: string;
    /**
     * Set the desired task count
     * @default 1
     */
    desiredTaskCount?: number;
  };
}

export interface DatabaseMigrationToggle {
  /**
   * Use the new database + credentials when this flag is true
   * @default - false
   */
  useNewDatabase?: boolean;
}

export interface MigrationImage {
  /**
   * Image (usually a newer version than `image`) used for the standalone
   * database migration task definition. When set, a CDK-owned `objects-migrate`
   * task definition is created that runs `python src/manage.py migrate` off the
   * load balancer, to be executed via the `src/django-migrate` runner during a
   * maintenance window. This lets the migration run against the new version
   * ahead of (and independently from) moving the service to that version.
   *
   * Leave unset outside of a migration window; no migration task is created.
   * @default - no migration task definition is created
   */
  migrationImage?: string;
}

export interface HealthCheckOptions {
  /**
   * Optional boolean
   * When `true` disable the celery container health check
   * by making the health check command `exit 0`
   * Can be useful in case of experimenting or upgrading
   *
   * @default - the container healthcheck that has been set
   */
  disableHealthcCheckCeleryContainer?: boolean;
}


export interface EnvironmentReference {
  /**
   * Environment variables for this services
   */
  environment?: Record<string, string>;
}


export interface CorsaZgwServiceConfiguration extends MainTaskSizeConfiguration {
  /**
   * Log level for the container
   */
  logLevel: 'DEBUG' | 'INFO' | 'ERROR';
  /**
   * Enable debug mode and logging
   */
  debug?: boolean;
  /**
   * @default latest
   */
  image: string;
  loadbalancerPriority: number;
  id: string;
  subdomain: string;
  /**
   * When true disables the loading of the mtls cert
   * and private key for corsa-zaakdms client.
   * @default false
   */
  disableMtlsForCorsaClient?: boolean;
}

export interface VtbConfiguration extends MainTaskSizeConfiguration, CeleryTaskSizeConfiguration {
  /**
   * CDK construct id, must be unique across all VTB instances.
   */
  cdkId: string;
  /**
   * Docker image to use (e.g. 'maykinmedia/open-vtb:1.0.0').
   */
  image: string;
  /**
   * Subdomain to expose this instance on (e.g. 'vtb-gemeente-a').
   * The full domain will be <subdomain>.<hostedzone>.
   */
  subdomain: string;
  /**
   * Database name for this instance. Must be unique and listed in the databases array.
   */
  databaseName: string;
  /**
   * Log level for the container.
   */
  logLevel: 'DEBUG' | 'INFO' | 'ERROR';
  /**
   * Enable debug mode and logging.
   */
  debug?: boolean;
}
