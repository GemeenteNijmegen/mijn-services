import { GemeenteNijmegenVpc } from '@gemeentenijmegen/aws-constructs';
import { RemoteParameters } from '@gemeentenijmegen/cross-region-parameters';
import { Duration, NestedStack, Stack, StackProps } from 'aws-cdk-lib';
import { Certificate, ICertificate } from 'aws-cdk-lib/aws-certificatemanager';
import { Effect, PolicyStatement, ServicePrincipal } from 'aws-cdk-lib/aws-iam';
import { Key } from 'aws-cdk-lib/aws-kms';
import { HostedZone, IHostedZone } from 'aws-cdk-lib/aws-route53';
import { ISecret, Secret } from 'aws-cdk-lib/aws-secretsmanager';
import { StringParameter } from 'aws-cdk-lib/aws-ssm';
import { Construct } from 'constructs';
import { Configurable, Configuration } from './ConfigurationInterfaces';
import { ContainerPlatform } from './constructs/ContainerPlatform';
import { DnsRecords } from './constructs/DnsRecords';
import { OperatingHourEnforcer } from './constructs/operating-hours/OperatingHourEnforcer';
import { CacheDatabase } from './constructs/Redis';
import { CorsaZgwService } from './services/CorsaZgw';
import { GZACService } from './services/GZAC';
import { GZACFrontendService } from './services/GZACFrontend';
import { IKOService } from './services/IKO';
import { KeyCloakServiceV2 } from './services/KeyCloakV2';
import { ObjectsService } from './services/Objects';
import { OpenArchiefbeheerService } from './services/OpenArchiefbeheer/OpenArchiefbeheer';
import { OpenKlantService } from './services/OpenKlant';
import { OpenKlantRegistrationService } from './services/OpenKlantRegistrationService/OpenKlantRegistrationService';
import { OpenNotificatiesService } from './services/OpenNotificaties';
import { OpenNotificatiesV2Service } from './services/OpenNotificatiesV2';
import { OpenProductService } from './services/OpenProduct/OpenProduct';
import { OpenZaakService } from './services/OpenZaak';
import { OpenZaakv2Service } from './services/OpenZaakv2';
import { OMCService } from './services/OutputManagementComponent';
import { VtbService } from './services/VTB';
import { Statics } from './Statics';

interface MainStackProps extends StackProps, Configurable { }

/**
 * Main stack of this project
 * Constains resources such as loadbalancer, cloudfront, apigateway, fargate cluster
 */
export class MainStack extends Stack {
  private readonly configuration: Configuration;
  private readonly hostedzone: IHostedZone;
  private readonly vpc: GemeenteNijmegenVpc;
  private readonly cache: CacheDatabase;
  private readonly key: Key;
  private readonly dockerhubCredentials: ISecret;

  private wildcardCertificate: ICertificate;

  constructor(scope: Construct, id: string, props: MainStackProps) {
    super(scope, id, props);
    this.configuration = props.configuration;

    this.key = this.setupGeneralEncryptionKey();
    this.hostedzone = this.importHostedzone();
    this.vpc = new GemeenteNijmegenVpc(this, 'vpc');

    // Only set global when we want to actually use the credentials
    const dockerhub = this.setupDockerhubCredentials();
    if (props.configuration.useDockerhubCredentials) {
      this.dockerhubCredentials = dockerhub;
    }

    this.cache = new CacheDatabase(this, 'cache-database', {
      vpc: this.vpc.vpc,
      useCustomRedisParameterGroup: this.configuration.useCustomRedisParameterGroup,
    });

    new DnsRecords(this, 'dns', {
      hostedzone: this.hostedzone,
      cnameRecords: this.configuration.cnameRecords,
    });

    const domains = [
      this.hostedzone.zoneName,
    ];
    if (props.configuration.alternativeDomainNames) {
      domains.push(...props.configuration.alternativeDomainNames);
    }

    const containerPlatform = new ContainerPlatform(this, 'containers', {
      vpc: this.vpc.vpc,
      hostedZone: this.hostedzone,
      domains,
      configuration: this.configuration,
    });

    if (props.configuration.containerOperationalHours) {
      new OperatingHourEnforcer(this, 'operating-hours', {
        cluster: containerPlatform.cluster,
        operatingHours: props.configuration.containerOperationalHours,
      });
    }


    // Note: The order of which services are created here affects the loadbalancer priority...
    this.openKlantRegistrationServices(containerPlatform); // Should be higher in priority than open-klant
    this.openKlantService(containerPlatform);
    this.openNotificatiesServices(containerPlatform);
    this.openZaakService(containerPlatform);
    this.outputManagementComponent(containerPlatform);
    this.objectsService(containerPlatform);
    this.openProductServices(containerPlatform);
    this.corsaZgwServices(containerPlatform);
    this.vtbServices(containerPlatform);

    // New style (oder does not matter anymore)
    this.gzacServices(containerPlatform);
    this.openZaakServices(containerPlatform);
    this.keyCloakServices(containerPlatform);
    this.gzacFrontendService(containerPlatform);
    this.ikoServices(containerPlatform);
    this.openNotificatiesV2Services(containerPlatform);
    this.openArchiefbeheerServices(containerPlatform);
  }

  private openKlantService(platform: ContainerPlatform) {
    if (!this.configuration.openklant) {
      console.warn(
        'No open-klant configuration provided. Skipping creation of open klant service!',
      );
      return;
    }
    new OpenKlantService(this, 'open-klant', {
      hostedzone: this.hostedzone,
      key: this.key,
      cache: this.cache,
      cacheDatabaseIndex: 1,
      cacheDatabaseIndexCelery: 2,
      image: this.configuration.openklant.image,
      logLevel: this.configuration.openklant.logLevel,
      serviceConfiguration: this.configuration.openklant,
      dockerhubCredentials: this.dockerhubCredentials,
      certificate: this.certificate(),
      path: 'open-klant',
      service: {
        cluster: platform.cluster,
        link: platform.vpcLink,
        namespace: platform.namespace,
        loadbalancer: platform.loadBalancer,
        port: 8000,
        vpcLinkSecurityGroup: platform.vpcLinkSecurityGroup,
      },
    });
  }

  private openNotificatiesServices(platform: ContainerPlatform) {
    if (!this.configuration.openNotificaties) {
      console.warn(
        'No open-notificaties configuration provided. Skipping creation of open notification service!',
      );
      return;
    }
    new OpenNotificatiesService(this, 'open-notificaties', {
      hostedzone: this.hostedzone,
      key: this.key,
      cache: this.cache,
      cacheDatabaseIndex: 3,
      cacheDatabaseIndexCelery: 4,
      alternativeDomainNames: this.configuration.alternativeDomainNames,
      dockerhubCredentials: this.dockerhubCredentials,
      path: 'open-notificaties',
      service: {
        cluster: platform.cluster,
        link: platform.vpcLink,
        namespace: platform.namespace,
        loadbalancer: platform.loadBalancer,
        port: 8000,
        vpcLinkSecurityGroup: platform.vpcLinkSecurityGroup,
      },
      openNotificationsConfiguration: this.configuration.openNotificaties,
    });
  }

  private openZaakService(platform: ContainerPlatform) {
    if (!this.configuration.openZaak) {
      console.warn(
        'No open-zaak configuration provided. Skipping creation of open zaak service!',
      );
      return;
    }
    new OpenZaakService(this, 'open-zaak', {
      hostedzone: this.hostedzone,
      key: this.key,
      cache: this.cache,
      cacheDatabaseIndex: 5,
      cacheDatabaseIndexCelery: 6,
      alternativeDomainNames: this.configuration.alternativeDomainNames,
      dockerhubCredentials: this.dockerhubCredentials,
      path: 'open-zaak',
      service: {
        cluster: platform.cluster,
        link: platform.vpcLink,
        namespace: platform.namespace,
        loadbalancer: platform.loadBalancer,
        port: 8000,
        vpcLinkSecurityGroup: platform.vpcLinkSecurityGroup,
      },
      openZaakConfiguration: this.configuration.openZaak,
    });
  }

  private openZaakServices(platform: ContainerPlatform) {
    if (!this.configuration.openZaakServices) {
      console.warn(
        'No open-zaak configurations provided. Skipping creation of open zaak services!',
      );
      return;
    }

    for (const openZaakConfig of this.configuration.openZaakServices) {
      new OpenZaakv2Service(this, openZaakConfig.id, {
        hostedzone: this.hostedzone,
        key: this.key,
        cache: this.cache,
        dockerhubCredentials: this.dockerhubCredentials,
        service: {
          cluster: platform.cluster,
          link: platform.vpcLink,
          namespace: platform.namespace,
          loadbalancer: platform.loadBalancer,
          port: 8000, // Ignored by new service
          vpcLinkSecurityGroup: platform.vpcLinkSecurityGroup,
        },
        openZaakConfiguration: openZaakConfig,
        certificate: this.certificate(),
        // alternativeDomainNames: this.configuration.alternativeDomainNames,
        // We deliberately reference this subdomain directly via the AWS-hostedzone
        // *.mijn-services-accp.csp-nijmegen.nl instead of mijn-services.accp.nijmegen.nl.
        //
        // Reason: mijn-services.accp.nijmegen.nl is only a single CNAME pointing
        // into the AWS hosted zone.A CNAME does not cover subdomains of itself -
        // e.g. abc.mijn-services.accp.nijmegen.nl is NOT automatically resolved
        // just because mijn-services.accp.nijmegen.nl is. Each subdomain would
        // require its own explicit CNAME in corporate DNS, or the corporate zone
        // would need to delegate(NS records) to a Route53 hosted zone.
        //
        // Decision: for now, use the csp-nijmegen.nl AWS zone names directly
        // (e.g. abc.mijn-services-accp.csp-nijmegen.nl) to avoid the extra DNS
        // delegation work. Revisit if/when we need the nijmegen.nl-branded
        // hostnames for these subdomains.
      });
    }

  }

  private outputManagementComponent(platform: ContainerPlatform) {
    if (!this.configuration.outputManagementComponents) {
      console.warn('No OMC configuration provided. Skipping creation of OMC!');
      return;
    }
    for (const omc of this.configuration.outputManagementComponents) {
      new OMCService(this, omc.cdkId, {
        omcConfiguration: omc,
        key: this.key,
        dockerhubCredentials: this.dockerhubCredentials,
        service: {
          cluster: platform.cluster,
          link: platform.vpcLink,
          namespace: platform.namespace,
          loadbalancer: platform.loadBalancer,
          port: 8080,
          vpcLinkSecurityGroup: platform.vpcLinkSecurityGroup,
        },
      });
    }
  }

  private objectsService(platform: ContainerPlatform) {
    if (!this.configuration.objectsService) {
      console.warn(
        'No objects configuration provided. Skipping creation of objects service!',
      );
      return;
    }
    new ObjectsService(this, 'objects', {
      hostedzone: this.hostedzone,
      key: this.key,
      cache: this.cache,
      cacheDatabaseIndex: 9,
      cacheDatabaseIndexCelery: 10,
      alternativeDomainNames: this.configuration.alternativeDomainNames,
      dockerhubCredentials: this.dockerhubCredentials,
      path: 'objects',
      service: {

        cluster: platform.cluster,
        link: platform.vpcLink,
        namespace: platform.namespace,
        loadbalancer: platform.loadBalancer,
        port: 8000, // Note: we cannot set the port due the startup script in the default container.
        vpcLinkSecurityGroup: platform.vpcLinkSecurityGroup,
      },
      serviceConfiguration: this.configuration.objectsService,
    });
  }

  private keyCloakServices(platform: ContainerPlatform) {
    if (!this.configuration.keyCloackServices) {
      console.warn(
        'No keycloak configurations provided. Skipping creation of keycloak services!',
      );
      return;
    }
    for (const keycloak of this.configuration.keyCloackServices) {
      new KeyCloakServiceV2(this, keycloak.id, {
        hostedzone: this.hostedzone,
        key: this.key,
        service: {
          cluster: platform.cluster,
          link: platform.vpcLink,
          namespace: platform.namespace,
          loadbalancer: platform.loadBalancer,
          port: 8080,
          vpcLinkSecurityGroup: platform.vpcLinkSecurityGroup,
        },
        serviceConfiguration: keycloak,
        certificate: this.certificate(),
      });
    }

  }


  private gzacFrontendService(platform: ContainerPlatform) {
    if (!this.configuration.gzacFrontendServices) {
      console.warn('no gzac provided. Skipping creation of objects services!');
      return;
    }
    for (const gzacFrontendService of this.configuration.gzacFrontendServices) {
      new GZACFrontendService(this, gzacFrontendService.id, {
        hostedzone: this.hostedzone,
        key: this.key,
        path: 'gzac-ui',
        service: {
          cluster: platform.cluster,
          link: platform.vpcLink,
          namespace: platform.namespace,
          loadbalancer: platform.loadBalancer,
          port: 8080,
          vpcLinkSecurityGroup: platform.vpcLinkSecurityGroup,
        },
        serviceConfiguration: gzacFrontendService,
        certificate: this.certificate(),
      });
    }
  }


  private gzacServices(platform: ContainerPlatform) {
    if (!this.configuration.gzacServices) {
      console.warn('no gzac provided. Skipping creation of objects services!');
      return;
    }
    for (const gzacService of this.configuration.gzacServices) {
      new GZACService(this, gzacService.id, {
        hostedzone: this.hostedzone,
        key: this.key,
        service: {
          cluster: platform.cluster,
          link: platform.vpcLink,
          namespace: platform.namespace,
          loadbalancer: platform.loadBalancer,
          port: 8080,
          vpcLinkSecurityGroup: platform.vpcLinkSecurityGroup,
        },
        serviceConfiguration: gzacService,
        certificate: this.certificate(),
      });
    }
  }

  private openNotificatiesV2Services(platform: ContainerPlatform) {
    if (!this.configuration.openNotificatiesServices) {
      console.warn('No open-notificaties configurations provided. Skipping creation of open notificaties services!');
      return;
    }
    for (const openNotificatiesService of this.configuration.openNotificatiesServices) {
      // Nested stack keeps the main stack below the CloudFormation limit of 500 resources
      const stack = new NestedStack(this, `${openNotificatiesService.id}-stack`);
      new OpenNotificatiesV2Service(stack, openNotificatiesService.id, {
        hostedzone: this.hostedzone,
        key: this.key,
        cache: this.cache,
        dockerhubCredentials: this.dockerhubCredentials,
        service: {
          cluster: platform.cluster,
          link: platform.vpcLink,
          namespace: platform.namespace,
          loadbalancer: platform.loadBalancer,
          port: 8000,
          vpcLinkSecurityGroup: platform.vpcLinkSecurityGroup,
        },
        serviceConfiguration: openNotificatiesService,
        certificate: this.certificate(),
      });
    }
  }

  private openArchiefbeheerServices(platform: ContainerPlatform) {
    if (!this.configuration.openArchiefbeheerServices) {
      console.warn('No open-archiefbeheer configurations provided. Skipping creation of open archiefbeheer services!');
      return;
    }
    for (const openArchiefbeheerService of this.configuration.openArchiefbeheerServices) {
      // Nested stack keeps the main stack below the CloudFormation limit of 500 resources
      const stack = new NestedStack(this, `${openArchiefbeheerService.id}-stack`);
      new OpenArchiefbeheerService(stack, openArchiefbeheerService.id, {
        hostedzone: this.hostedzone,
        key: this.key,
        cache: this.cache,
        dockerhubCredentials: this.dockerhubCredentials,
        service: {
          cluster: platform.cluster,
          link: platform.vpcLink,
          namespace: platform.namespace,
          loadbalancer: platform.loadBalancer,
          port: 80,
          vpcLinkSecurityGroup: platform.vpcLinkSecurityGroup,
        },
        serviceConfiguration: openArchiefbeheerService,
        certificate: this.certificate(),
      });
    }
  }

  private ikoServices(platform: ContainerPlatform) {
    if (!this.configuration.ikoServices) {
      console.warn('No IKO configuration provided. Skipping creation of IKO services!');
      return;
    }
    for (const ikoService of this.configuration.ikoServices) {
      // Nested stack keeps the main stack below the CloudFormation limit of 500 resources
      const ikoStack = new NestedStack(this, `${ikoService.id}-stack`);
      new IKOService(ikoStack, ikoService.id, {
        hostedzone: this.hostedzone,
        key: this.key,
        cache: this.cache,
        service: {
          cluster: platform.cluster,
          link: platform.vpcLink,
          namespace: platform.namespace,
          loadbalancer: platform.loadBalancer,
          port: 8080,
          vpcLinkSecurityGroup: platform.vpcLinkSecurityGroup,
        },
        serviceConfiguration: ikoService,
        certificate: this.certificate(),
      });
    }
  }

  private corsaZgwServices(platform: ContainerPlatform) {
    if (!this.configuration.corsaZgwService) {
      console.warn('No corsa zgw services configured, skipping creation!');
      return;
    }

    const corsaZgwServiceConfig = this.configuration.corsaZgwService;

    new CorsaZgwService(this, 'corsa-zgw-service', {
      redis: this.cache,
      cacheChannel: 13,
      key: this.key,
      service: {
        cluster: platform.cluster,
        link: platform.vpcLink,
        loadbalancer: platform.loadBalancer,
        namespace: platform.namespace,
        port: 8080,
        vpcLinkSecurityGroup: platform.vpcLinkSecurityGroup,
      },
      serviceConfiguration: corsaZgwServiceConfig,
      hostedzone: this.hostedzone,
    });

  }

  private openKlantRegistrationServices(platform: ContainerPlatform) {
    if (!this.configuration.openKlantRegistrationServices) {
      console.warn(
        'No openKlantRegistrationServices configuration provided. Skipping creation!',
      );
      return;
    }
    for (const openKlantRegistrationService of this.configuration.openKlantRegistrationServices) {
      new OpenKlantRegistrationService(this, openKlantRegistrationService.cdkId,
        {
          openKlantRegistrationServiceConfiguration: openKlantRegistrationService,
          criticality: this.configuration.criticality,
          key: this.key,
          loadbalancer: platform.loadBalancer,
        },
      );
    }
  }

  private openProductServices(platform: ContainerPlatform) {
    if (!this.configuration.openProductServices) {
      console.warn('No openProduct configuration provided. Skipping creation!');
      return;
    }
    new OpenProductService(this, 'open-product', {
      hostedzone: this.hostedzone,
      key: this.key,
      cache: this.cache,
      cacheDatabaseIndex: 11,
      cacheDatabaseIndexCelery: 12,
      alternativeDomainNames: this.configuration.alternativeDomainNames,
      dockerhubCredentials: this.dockerhubCredentials,
      path: 'open-product',
      service: {
        cluster: platform.cluster,
        link: platform.vpcLink,
        namespace: platform.namespace,
        loadbalancer: platform.loadBalancer,
        port: 8000,
        vpcLinkSecurityGroup: platform.vpcLinkSecurityGroup,
      },
      openProductConfiguration: this.configuration.openProductServices,
    });
  }

  private vtbServices(platform: ContainerPlatform) {
    if (!this.configuration.vtbServices?.length) {
      console.warn('No VTB configuration provided. Skipping creation of VTB services!');
      return;
    }
    this.configuration.vtbServices.forEach((vtb) => {
      new VtbService(this, vtb.cdkId, {
        hostedzone: this.hostedzone,
        key: this.key,
        cache: this.cache,
        cacheDatabaseIndex: 14,
        cacheDatabaseIndexCelery: 15,
        alternativeDomainNames: this.configuration.alternativeDomainNames,
        dockerhubCredentials: this.dockerhubCredentials,

        serviceConfiguration: vtb,
        service: {
          cluster: platform.cluster,
          link: platform.vpcLink,
          namespace: platform.namespace,
          loadbalancer: platform.loadBalancer,
          port: 8000,
          vpcLinkSecurityGroup: platform.vpcLinkSecurityGroup,
        },
      });
    });
  }

  private importHostedzone() {
    return HostedZone.fromHostedZoneAttributes(this, 'hostedzone', {
      hostedZoneId: StringParameter.valueForStringParameter(
        this,
        Statics.ssmAccountRootHostedZoneId,
      ),
      zoneName: StringParameter.valueForStringParameter(
        this,
        Statics.ssmAccountRootHostedZoneName,
      ),
    });
  }

  private setupDockerhubCredentials() {
    return new Secret(this, 'dockerhub-credentials', {
      description: 'mijn-services dockerhub credentials',
      generateSecretString: {
        secretStringTemplate: JSON.stringify({
          username: 'username',
        }),
        generateStringKey: 'password',
      },
      secretName: Statics._ssmDockerhubCredentials,
    });
  }

  private setupGeneralEncryptionKey() {
    const key = new Key(this, 'key', {
      description: 'General encryption key used for mijn-services',
    });

    key.addAlias('mijn-services-general-encryption');

    const stack = Stack.of(this);
    key.addToResourcePolicy(
      new PolicyStatement({
        effect: Effect.ALLOW,
        sid: 'Allow KMS key usage by CloudWatch in this account',
        principals: [
          new ServicePrincipal(`logs.${stack.region}.amazonaws.com`),
        ],
        actions: [
          'kms:Encrypt*',
          'kms:Decrypt*',
          'kms:ReEncrypt*',
          'kms:GenerateDataKey*',
          'kms:Describe*',
        ],
        resources: ['*'],
        conditions: {
          ArnLike: {
            'kms:EncryptionContext:aws:logs:arn': `arn:aws:logs:${stack.region}:${stack.account}:*`,
          },
        },
      }),
    );

    return key;
  }

  /**
   * Get the certificate ARN from parameter store in us-east-1
   * @returns string Certificate ARN
   */
  private certificate() {
    if (!this.wildcardCertificate) {
      const parameters = new RemoteParameters(this, 'params', {
        path: `${Statics.ssmWildcardCertificatePath}/`,
        region: 'us-east-1',
        timeout: Duration.seconds(10),
      });
      const certificateArn = parameters.get(Statics.ssmWildcardCertificateArn);
      this.wildcardCertificate = Certificate.fromCertificateArn(this, 'cert', certificateArn);
    }
    return this.wildcardCertificate;
  }

}


