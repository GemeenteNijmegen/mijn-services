import * as fs from 'fs';
import * as path from 'path';
import { Duration, Token } from 'aws-cdk-lib';
import { ICertificate } from 'aws-cdk-lib/aws-certificatemanager';
import { ISecurityGroup, Port, SecurityGroup } from 'aws-cdk-lib/aws-ec2';
import {
  AwsLogDriver,
  Compatibility,
  ContainerDependencyCondition,
  ContainerImage,
  FargateService,
  Protocol,
  Secret,
  TaskDefinition,
} from 'aws-cdk-lib/aws-ecs';
import {
  ApplicationListenerRule,
  ApplicationProtocol,
  ApplicationTargetGroup,
  Protocol as AlbProtocol,
  ListenerAction,
  ListenerCondition,
} from 'aws-cdk-lib/aws-elasticloadbalancingv2';
import { Key } from 'aws-cdk-lib/aws-kms';
import { LogGroup, RetentionDays } from 'aws-cdk-lib/aws-logs';
import { DatabaseInstance } from 'aws-cdk-lib/aws-rds';
import { IHostedZone } from 'aws-cdk-lib/aws-route53';
import { ISecret, Secret as SecretParameter } from 'aws-cdk-lib/aws-secretsmanager';
import { StringParameter } from 'aws-cdk-lib/aws-ssm';
import { Construct } from 'constructs';
import { OpenArchiefbeheerConfiguration } from '../../ConfigurationInterfaces';
import { EcsServiceFactoryProps, ECSServiceUtils } from '../../constructs/EcsServiceFactory';
import { CacheDatabase } from '../../constructs/Redis';
import { SubdomainCloudfront } from '../../constructs/SubdomainCloudfront';
import { AdditionalDatabase } from '../../custom-resources/database/AdditionalDatabase';
import { Statics } from '../../Statics';
import { Utils } from '../../Utils';

export interface OpenArchiefbeheerServiceProps {
  readonly service: EcsServiceFactoryProps;
  readonly hostedzone: IHostedZone;
  readonly certificate: ICertificate;
  readonly key: Key;
  readonly cache: CacheDatabase;
  readonly dockerhubCredentials: ISecret;
  readonly serviceConfiguration: OpenArchiefbeheerConfiguration;
}

/**
 * Open Archiefbeheer on its own subdomain.
 *
 * Runs as a single ECS service. Each task holds the web application (runs the
 * database migrations on start) and nginx in front of it. The application image
 * doesn't serve the page routes of the frontend, nginx does.
 */
export class OpenArchiefbeheerService extends Construct {

  private static readonly NGINX_PORT = 80;

  private readonly logs: LogGroup;
  private readonly props: OpenArchiefbeheerServiceProps;
  private readonly secretKey: ISecret;
  private databaseUserCredentials: ISecret;
  private database: AdditionalDatabase;

  readonly service: FargateService;

  constructor(scope: Construct, id: string, props: OpenArchiefbeheerServiceProps) {
    super(scope, id);
    this.props = props;

    this.logs = this.logGroup();
    this.secretKey = new SecretParameter(this, 'secret-key', {
      description: `Open archiefbeheer secret key for: ${props.serviceConfiguration.id}`,
      generateSecretString: {
        excludePunctuation: true,
      },
    });
    this.setupDatabase();
    this.service = this.setupService();
    this.setupExposure();
  }

  private get domain() {
    return `${this.props.serviceConfiguration.subdomain}.${this.props.hostedzone.zoneName}`;
  }

  private getEnvironmentConfiguration() {
    const config = this.props.serviceConfiguration;
    const cacheHost = this.props.cache.db.attrRedisEndpointAddress + ':' + this.props.cache.db.attrRedisEndpointPort + '/';
    const celeryUrl = 'redis://' + cacheHost + config.redisCeleryDatabaseNumber;

    return {
      DB_NAME: config.databaseName,
      DB_HOST: StringParameter.valueForStringParameter(this, Statics._ssmDatabaseHostname),
      DB_PORT: StringParameter.valueForStringParameter(this, Statics._ssmDatabasePort),
      ALLOWED_HOSTS: `${this.domain},localhost`, // localhost is used by the container health check
      CACHE_DEFAULT: cacheHost + config.redisCacheDatabaseNumber,
      CACHE_AXES: cacheHost + config.redisCacheDatabaseNumber,
      IS_HTTPS: 'True',
      FRONTEND_URL: `https://${this.domain}`,
      CSRF_TRUSTED_ORIGINS: `https://${this.domain}`,
      SESSION_COOKIE_AGE: Statics.sessionTimeoutDefaultSeconds.toString(),
      UWSGI_PROCESSES: '2',

      LOG_LEVEL: config.logLevel,
      LOG_REQUESTS: Utils.toPythonBooleanString(config.debug, false),
      DEBUG: Utils.toPythonBooleanString(config.debug, false),
      OTEL_SDK_DISABLED: 'true',

      CELERY_BROKER_URL: celeryUrl,
      CELERY_RESULT_BACKEND: celeryUrl,

      // Settings of the frontend, the container doesn't start without them
      OAB_API_URL: `https://${this.domain}`,
      OAB_API_PATH: '/api/v1',
      OAB_ZAAK_URL_TEMPLATE: this.zaakUrlTemplate(),
    };
  }

  /**
   * The container writes the template into the frontend with sed, using | as
   * separator. Escape the characters that have a special meaning there.
   */
  private zaakUrlTemplate() {
    const template = this.props.serviceConfiguration.zaakUrlTemplate ?? '{url}';
    return template.replace(/[\\&|]/g, '\\$&');
  }

  private getSecretConfiguration() {
    return {
      SECRET_KEY: Secret.fromSecretsManager(this.secretKey),
      DB_USER: Secret.fromSecretsManager(this.databaseUserCredentials, 'username'),
      DB_PASSWORD: Secret.fromSecretsManager(this.databaseUserCredentials, 'password'),
    };
  }

  private setupService() {
    const config = this.props.serviceConfiguration;

    const task = new TaskDefinition(this, 'task', {
      cpu: config.taskSize?.cpu ?? '1024',
      memoryMiB: config.taskSize?.memory ?? '2048',
      compatibility: Compatibility.FARGATE,
    });

    // The image's default command runs the migrations, then starts uwsgi on port 8000
    const web = task.addContainer('web', {
      image: ContainerImage.fromRegistry(config.image, {
        credentials: this.props.dockerhubCredentials,
      }),
      healthCheck: {
        command: ['CMD', 'maykin-common', 'health-check', '--endpoint=/_healthz/livez/'],
        interval: Duration.seconds(30),
        timeout: Duration.seconds(10),
        startPeriod: Duration.seconds(300),
        retries: 3,
      },
      essential: true,
      readonlyRootFilesystem: false, // The start script writes settings into the frontend files
      secrets: this.getSecretConfiguration(),
      environment: this.getEnvironmentConfiguration(),
      logging: this.logDriver('web'),
    });

    const nginx = task.addContainer('nginx', {
      image: ContainerImage.fromRegistry(config.nginxImage, {
        credentials: this.props.dockerhubCredentials,
      }),
      command: ['sh', '-c', 'printf "%s" "$NGINX_CONFIGURATION" > /etc/nginx/conf.d/default.conf && exec nginx -g "daemon off;"'],
      environment: {
        NGINX_CONFIGURATION: fs.readFileSync(path.join(__dirname, 'nginx.conf'), 'utf-8'),
      },
      portMappings: [{
        containerPort: OpenArchiefbeheerService.NGINX_PORT,
        protocol: Protocol.TCP,
      }],
      healthCheck: {
        command: ['CMD', 'wget', '-q', '-O', '/dev/null', `http://127.0.0.1:${OpenArchiefbeheerService.NGINX_PORT}/nginx-health`],
        interval: Duration.seconds(30),
        timeout: Duration.seconds(5),
        retries: 3,
      },
      essential: true,
      readonlyRootFilesystem: false, // The configuration is written on start
      logging: this.logDriver('nginx'),
    });

    // Migrations run when the web container starts
    nginx.addContainerDependencies({
      container: web,
      condition: ContainerDependencyCondition.HEALTHY,
    });

    ECSServiceUtils.allowExecutingCommands(task);

    const service = new FargateService(this, 'service', {
      cluster: this.props.service.cluster,
      taskDefinition: task,
      desiredCount: config.taskSize?.desiredTaskCount ?? 1,
      enableExecuteCommand: true,
      healthCheckGracePeriod: Duration.seconds(420), // Migrations run before nginx starts
    });
    // The web container only waits for the server, its migrations also need the database and PostGIS
    service.node.addDependency(this.database);
    this.setupConnectivity(service.connections.securityGroups);
    return service;
  }

  private setupExposure() {
    const config = this.props.serviceConfiguration;

    // Target group and rule are created in this construct (not via listener.addTargets),
    // so they end up in the stack of this service instead of the load balancer's stack.
    const targetGroup = new ApplicationTargetGroup(this, 'target-group', {
      vpc: this.props.service.cluster.vpc,
      port: OpenArchiefbeheerService.NGINX_PORT,
      protocol: ApplicationProtocol.HTTP,
      healthCheck: {
        enabled: true,
        path: '/',
        healthyHttpCodes: '200',
        healthyThresholdCount: 2,
        unhealthyThresholdCount: 6,
        timeout: Duration.seconds(10),
        interval: Duration.seconds(15),
        protocol: AlbProtocol.HTTP,
      },
      targets: [this.service.loadBalancerTarget({
        containerName: 'nginx',
        containerPort: OpenArchiefbeheerService.NGINX_PORT,
      })],
      deregistrationDelay: Duration.minutes(1),
    });

    new ApplicationListenerRule(this, 'listener-rule', {
      listener: this.props.service.loadbalancer.listener,
      priority: config.loadbalancerPriority,
      conditions: [ListenerCondition.hostHeaders([this.domain])],
      action: ListenerAction.forward([targetGroup]),
    });

    new SubdomainCloudfront(this, 'subdomain', {
      certificate: this.props.certificate,
      hostedZone: this.props.hostedzone,
      loadbalancer: this.props.service.loadbalancer.alb,
      subdomain: config.subdomain,
    });
  }

  private logDriver(name: string) {
    return new AwsLogDriver({
      streamPrefix: name,
      logGroup: this.logs,
    });
  }

  private logGroup() {
    return new LogGroup(this, 'logs', {
      retention: RetentionDays.ONE_MONTH,
      encryptionKey: this.props.key,
    });
  }

  private setupDatabase() {
    const databaseName = this.props.serviceConfiguration.databaseName;

    const dbAdmin = SecretParameter.fromSecretNameV2(this, 'db-admin', Statics._ssmDatabaseCredentials);

    this.databaseUserCredentials = new SecretParameter(this, 'db-credentials', {
      description: `Credentials for connecting to the ${databaseName} database instance`,
      generateSecretString: {
        excludePunctuation: true,
        secretStringTemplate: JSON.stringify({
          username: databaseName,
        }),
        generateStringKey: 'password',
      },
      secretName: Statics.databaseCredentialsName(databaseName),
    });

    const hostname = StringParameter.valueForStringParameter(this, Statics._ssmDatabaseHostname);
    const port = StringParameter.valueForStringParameter(this, Statics._ssmDatabasePort);
    const dbSecurityGroupId = StringParameter.valueForStringParameter(this, Statics._ssmDatabaseSecurityGroup);
    const dbSecurityGroup = SecurityGroup.fromSecurityGroupId(this, 'db-security-group', dbSecurityGroupId);

    const dbInstance = DatabaseInstance.fromDatabaseInstanceAttributes(this, 'rds-instance', {
      instanceEndpointAddress: hostname,
      instanceIdentifier: '', // Not used by the AdditionalDatabase construct
      port: Token.asNumber(port),
      securityGroups: [dbSecurityGroup],
    });

    this.database = new AdditionalDatabase(this, 'db', {
      adminCredentialsSecret: dbAdmin,
      databaseName,
      dbUserCredentialsSecret: this.databaseUserCredentials,
      instance: dbInstance,
      vpc: this.props.service.cluster.vpc,
      extensions: ['postgis'],
    });
  }

  private setupConnectivity(serviceSecurityGroups: ISecurityGroup[]) {
    const dbSecurityGroupId = StringParameter.valueForStringParameter(this, Statics._ssmDatabaseSecurityGroup);
    const dbSecurityGroup = SecurityGroup.fromSecurityGroupId(this, 'db-security-group-service', dbSecurityGroupId);
    const dbPort = StringParameter.valueForStringParameter(this, Statics._ssmDatabasePort);
    const cachePort = this.props.cache.db.attrRedisEndpointPort;

    serviceSecurityGroups.forEach(serviceSecurityGroup => {
      dbSecurityGroup.connections.allowFrom(serviceSecurityGroup, Port.tcp(Token.asNumber(dbPort)));
      this.props.cache.db.vpcSecurityGroupIds?.forEach((cacheSecurityGroupId, index) => {
        const cacheSecurityGroup = SecurityGroup.fromSecurityGroupId(this, `cache-security-group-${index}`, cacheSecurityGroupId);
        cacheSecurityGroup.connections.allowFrom(serviceSecurityGroup, Port.tcp(Token.asNumber(cachePort)));
      });
    });
  }
}
