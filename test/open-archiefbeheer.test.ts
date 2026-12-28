import { App, NestedStack, Stack } from 'aws-cdk-lib';
import { Match, Template } from 'aws-cdk-lib/assertions';
import { VpcLink } from 'aws-cdk-lib/aws-apigatewayv2';
import { Certificate } from 'aws-cdk-lib/aws-certificatemanager';
import { SecurityGroup, Vpc } from 'aws-cdk-lib/aws-ec2';
import { Cluster } from 'aws-cdk-lib/aws-ecs';
import { Key } from 'aws-cdk-lib/aws-kms';
import { HostedZone } from 'aws-cdk-lib/aws-route53';
import { Secret } from 'aws-cdk-lib/aws-secretsmanager';
import { PrivateDnsNamespace } from 'aws-cdk-lib/aws-servicediscovery';
import { OpenArchiefbeheerConfiguration } from '../src/ConfigurationInterfaces';
import { ServiceLoadBalancer } from '../src/constructs/LoadBalancer';
import { CacheDatabase } from '../src/constructs/Redis';
import { OpenArchiefbeheerService } from '../src/services/OpenArchiefbeheer/OpenArchiefbeheer';

interface SynthResult {
  // Template of the stack containing the platform (loadbalancer, cache)
  parent: Template;
  // Template of the stack containing the open archiefbeheer service
  service: Template;
}

/**
 * Stand up an OpenArchiefbeheerService with a minimal platform. Optionally
 * places the service in a nested stack, the way the main stack does.
 */
function synth(serviceConfiguration: OpenArchiefbeheerConfiguration | undefined, nested = false): SynthResult {
  const app = new App();
  const stack = new Stack(app, 'test-stack', {
    env: { account: '123456789012', region: 'eu-central-1' },
  });

  const vpc = new Vpc(stack, 'vpc');
  const hostedzone = HostedZone.fromHostedZoneAttributes(stack, 'hostedzone', {
    hostedZoneId: 'Z0123456789ABCDEFGHIJ',
    zoneName: 'example.com',
  });

  const namespace = new PrivateDnsNamespace(stack, 'namespace', {
    name: 'mijn-services.local',
    vpc,
  });
  const vpcLinkSecurityGroup = new SecurityGroup(stack, 'vpc-link-sg', { vpc });
  const vpcLink = new VpcLink(stack, 'vpc-link', { vpc, securityGroups: [vpcLinkSecurityGroup] });
  const cluster = new Cluster(stack, 'cluster', { vpc });
  const loadbalancer = new ServiceLoadBalancer(stack, 'lb', { vpc, hostedzone });
  const cache = new CacheDatabase(stack, 'cache', { vpc });
  const dockerhubCredentials = new Secret(stack, 'dockerhub');
  const key = new Key(stack, 'key');
  const certificate = Certificate.fromCertificateArn(stack, 'cert', 'arn:aws:acm:us-east-1:123456789012:certificate/test');

  if (!serviceConfiguration) {
    return { parent: Template.fromStack(stack), service: Template.fromStack(stack) };
  }
  const scope = nested ? new NestedStack(stack, 'open-archiefbeheer-stack') : stack;
  new OpenArchiefbeheerService(scope, serviceConfiguration.id, {
    cache,
    hostedzone,
    key,
    certificate,
    dockerhubCredentials,
    serviceConfiguration,
    service: {
      cluster,
      link: vpcLink,
      namespace,
      loadbalancer,
      vpcLinkSecurityGroup,
      port: 80,
    },
  });

  return {
    parent: Template.fromStack(stack),
    service: Template.fromStack(Stack.of(scope)),
  };
}

function synthService(serviceConfiguration: OpenArchiefbeheerConfiguration): Template {
  return synth(serviceConfiguration).service;
}

const baseConfiguration: OpenArchiefbeheerConfiguration = {
  id: 'test-open-archiefbeheer',
  subdomain: 'test-archiveren',
  databaseName: 'test-open-archiefbeheer',
  image: 'maykinmedia/open-archiefbeheer:2.2.0',
  nginxImage: 'nginx:1.30.9-alpine',
  logLevel: 'INFO',
  loadbalancerPriority: 120,
  redisCacheDatabaseNumber: 22,
  redisCeleryDatabaseNumber: 23,
};

function taskDefinition(template: Template) {
  const tasks = Object.values(template.findResources('AWS::ECS::TaskDefinition'));
  expect(tasks).toHaveLength(1);
  return tasks[0] as any;
}

function containers(template: Template): any[] {
  return taskDefinition(template).Properties.ContainerDefinitions;
}

function container(template: Template, name: string) {
  const found = containers(template).find((c: any) => c.Name === name);
  expect(found).toBeDefined();
  return found;
}

function environment(definition: any): Record<string, any> {
  return Object.fromEntries(definition.Environment.map((e: any) => [e.Name, e.Value]));
}

// Join a CloudFormation Fn::Join value into a string, rendering tokens as <token>
function joined(value: any): string {
  if (typeof value === 'string') {
    return value;
  }
  if (value['Fn::Join']) {
    return value['Fn::Join'][1].map((part: any) => typeof part === 'string' ? part : '<token>').join(value['Fn::Join'][0]);
  }
  return '<token>';
}

const CELERY_CONTAINERS = ['celery', 'celery-beat'];

test('Runs web, nginx, celery and celery beat in one task', () => {
  const template = synthService(baseConfiguration);
  template.resourceCountIs('AWS::ECS::Service', 1);
  expect(containers(template).map((c: any) => c.Name).sort()).toEqual(['celery', 'celery-beat', 'nginx', 'web']);
  containers(template).forEach((c: any) => expect(c.Essential).toBe(true));
  expect(container(template, 'web').Image).toBe('maykinmedia/open-archiefbeheer:2.2.0');
  expect(container(template, 'nginx').Image).toBe('nginx:1.30.9-alpine');
});

test('Celery and celery beat run the start scripts of the application image', () => {
  const template = synthService(baseConfiguration);
  CELERY_CONTAINERS.forEach(name => expect(container(template, name).Image).toBe('maykinmedia/open-archiefbeheer:2.2.0'));
  expect(container(template, 'celery').Command).toEqual(['/celery_worker.sh']);
  expect(container(template, 'celery-beat').Command).toEqual(['/celery_beat.sh']);
});

test('The other containers start once web is healthy, so after the migrations', () => {
  const template = synthService(baseConfiguration);
  // The default command of the image runs the migrations
  expect(container(template, 'web').Command).toBeUndefined();
  expect(container(template, 'web').HealthCheck.Command.join(' ')).toContain('/_healthz/livez/');
  ['nginx', ...CELERY_CONTAINERS].forEach(name => {
    expect(container(template, name).DependsOn).toEqual([{ ContainerName: 'web', Condition: 'HEALTHY' }]);
  });
  expect(container(template, 'nginx').HealthCheck).toBeDefined();
});

test('Celery is checked by pinging the worker and by the age of the file its event loop updates', () => {
  const { Command: [type, command] } = container(synthService(baseConfiguration), 'celery').HealthCheck;
  expect(type).toBe('CMD-SHELL');
  expect(command).toContain('maykin-common worker-health-check');
  expect(command).toContain('--liveness-file=/app/tmp/celery_worker_event_loop_live');
  expect(command).toContain('--broker="$CELERY_BROKER_URL"');
  // The worker uses the hostname up to the first dot as its name
  expect(command).toContain('--worker-name="celery@$(hostname | cut -d. -f1)"');
});

test('Celery beat is checked by the age of the file it updates when it schedules a job', () => {
  const { Command: command } = container(synthService(baseConfiguration), 'celery-beat').HealthCheck;
  expect(command).toEqual(['CMD', 'maykin-common', 'beat-health-check', '--file=/app/tmp/celery_beat_live']);
});

test('All containers log to the encrypted log group of the instance', () => {
  const template = synthService(baseConfiguration);
  const [logGroupId] = Object.keys(template.findResources('AWS::Logs::LogGroup', {
    Properties: { KmsKeyId: Match.anyValue() },
  }));
  expect(logGroupId).toMatch(/^testopenarchiefbeheerlogs/);
  containers(template).forEach((c: any) => {
    expect(c.LogConfiguration.Options['awslogs-group']).toEqual({ Ref: logGroupId });
    expect(c.LogConfiguration.Options['awslogs-stream-prefix']).toBe(c.Name);
  });
});

test('Commands can be run in the containers, to start the case sync by hand', () => {
  const template = synthService(baseConfiguration);
  template.hasResourceProperties('AWS::ECS::Service', { EnableExecuteCommand: true });
  template.hasResourceProperties('AWS::IAM::Policy', {
    PolicyDocument: Match.objectLike({
      Statement: Match.arrayWith([Match.objectLike({
        Effect: 'Allow',
        Action: Match.arrayWith(['ssmmessages:CreateControlChannel', 'ssmmessages:OpenDataChannel']),
      })]),
    }),
  });
});

test('Nginx starts with the configuration that proxies the backend routes', () => {
  const nginx = container(synthService(baseConfiguration), 'nginx');
  expect(nginx.Command.join(' ')).toContain('"$NGINX_CONFIGURATION" > /etc/nginx/conf.d/default.conf');
  const [, routes] = environment(nginx).NGINX_CONFIGURATION.match(/location ~ (\S+)/);
  ['/admin/', '/api/v1/', '/oidc/callback/', '/reset/done/', '/static/x.js'].forEach(path => expect(path).toMatch(new RegExp(routes)));
  ['/', '/login', '/destruction-lists/create', '/administration'].forEach(path => expect(path).not.toMatch(new RegExp(routes)));
});

test('The load balancer rule for the subdomain targets nginx', () => {
  const template = synthService(baseConfiguration);
  template.hasResourceProperties('AWS::ElasticLoadBalancingV2::ListenerRule', {
    Priority: 120,
    Conditions: Match.arrayWith([
      Match.objectLike({
        Field: 'host-header',
        HostHeaderConfig: { Values: ['test-archiveren.example.com'] },
      }),
    ]),
  });
  template.hasResourceProperties('AWS::ECS::Service', {
    LoadBalancers: [Match.objectLike({ ContainerName: 'nginx', ContainerPort: 80 })],
  });
  template.hasResourceProperties('AWS::EC2::SecurityGroupIngress', {
    FromPort: 80,
    ToPort: 80,
    SourceSecurityGroupId: securityGroupIdOf(template, 'lbalbSecurityGroup'),
  });
  template.hasResourceProperties('AWS::CloudFront::Distribution', {
    DistributionConfig: Match.objectLike({ Aliases: ['test-archiveren.example.com'] }),
  });
});

function securityGroupIdOf(template: Template, prefix: string) {
  const ids = Object.keys(template.findResources('AWS::EC2::SecurityGroup'))
    .filter(id => id.startsWith(prefix));
  expect(ids).toHaveLength(1);
  return { 'Fn::GetAtt': [ids[0], 'GroupId'] };
}

test('Creates its own database with PostGIS', () => {
  const template = synthService(baseConfiguration);
  template.resourceCountIs('Custom::SingleDatabase', 1);
  template.hasResourceProperties('Custom::SingleDatabase', {
    DatabaseName: 'test-open-archiefbeheer',
    Extensions: ['postgis'],
  });
  template.hasResourceProperties('AWS::SecretsManager::Secret', {
    Name: '/mijn-services/internal/database/test-open-archiefbeheer/credentials',
  });
});

test('Service starts after its database is created, so the migrations can run', () => {
  const template = synthService(baseConfiguration);
  const [databaseId] = Object.keys(template.findResources('Custom::SingleDatabase'));
  const [service] = Object.values<any>(template.findResources('AWS::ECS::Service'));
  expect(service.DependsOn).toContain(databaseId);
});

test('Credentials are passed as secrets, not as plain environment variables', () => {
  const template = synthService(baseConfiguration);
  const credentialNames = ['SECRET_KEY', 'DB_USER', 'DB_PASSWORD'];
  ['web', ...CELERY_CONTAINERS].forEach(name => {
    expect(container(template, name).Secrets.map((s: any) => s.Name).sort()).toEqual([...credentialNames].sort());
  });
  expect(container(template, 'nginx').Secrets).toBeUndefined();
  containers(template).forEach((c: any) => {
    credentialNames.forEach(name => expect(environment(c)[name]).toBeUndefined());
  });
});

test('Knows its own domain', () => {
  const env = environment(container(synthService(baseConfiguration), 'web'));
  expect(env.ALLOWED_HOSTS.split(',')).toContain('test-archiveren.example.com');
  expect(env.CSRF_TRUSTED_ORIGINS).toBe('https://test-archiveren.example.com');
  expect(env.OAB_API_URL).toBe('https://test-archiveren.example.com');
  expect(env.OAB_API_PATH).toBe('/api/v1');
});

test.each([
  ['defaults to the case in the Open Zaak API', undefined, '{url}'],
  ['is configurable', 'https://example.com/{identificatie}', 'https://example.com/{identificatie}'],
  ['is escaped for sed', 'https://example.com/?a=1&id={identificatie}', 'https://example.com/?a=1\\&id={identificatie}'],
])('The case link %s', (_description, zaakUrlTemplate, expected) => {
  const env = environment(container(synthService({ ...baseConfiguration, zaakUrlTemplate }), 'web'));
  expect(env.OAB_ZAAK_URL_TEMPLATE).toBe(expected);
});

test.each(['web', ...CELERY_CONTAINERS])('Container %s uses its own redis databases for cache and celery', (name) => {
  const env = environment(container(synthService(baseConfiguration), name));
  expect(joined(env.CACHE_DEFAULT)).toMatch(/\/22$/);
  expect(joined(env.CACHE_AXES)).toMatch(/\/22$/);
  expect(joined(env.CELERY_BROKER_URL)).toMatch(/^redis:\/\/.*\/23$/);
  expect(joined(env.CELERY_RESULT_BACKEND)).toMatch(/^redis:\/\/.*\/23$/);
});

test('Celery uses the configured log level', () => {
  const template = synthService({ ...baseConfiguration, logLevel: 'ERROR' });
  CELERY_CONTAINERS.forEach(name => expect(environment(container(template, name)).CELERY_LOGLEVEL).toBe('ERROR'));
});

test('Service can reach the shared redis cluster and the database', () => {
  const template = synthService(baseConfiguration);
  const serviceSecurityGroup = securityGroupIdOf(template, 'testopenarchiefbeheerserviceSecurityGroup');
  template.hasResourceProperties('AWS::EC2::SecurityGroupIngress', {
    GroupId: securityGroupIdOf(template, 'cacheredissecuritygroup'),
    SourceSecurityGroupId: serviceSecurityGroup,
  });
  const [databaseSecurityGroupParameter] = Object.keys(template.findParameters('*', {
    Default: '/mijn-services/internal/database/security-group',
  }));
  template.hasResourceProperties('AWS::EC2::SecurityGroupIngress', {
    GroupId: { Ref: databaseSecurityGroupParameter },
    SourceSecurityGroupId: serviceSecurityGroup,
  });
});

test('Task size and count default and can be overridden', () => {
  const defaults = synthService(baseConfiguration);
  expect(taskDefinition(defaults).Properties.Cpu).toBe('1024');
  expect(taskDefinition(defaults).Properties.Memory).toBe('2048');
  defaults.hasResourceProperties('AWS::ECS::Service', { DesiredCount: 1 });

  const overridden = synthService({
    ...baseConfiguration,
    taskSize: { cpu: '2048', memory: '4096', desiredTaskCount: 0 },
  });
  expect(taskDefinition(overridden).Properties.Cpu).toBe('2048');
  expect(taskDefinition(overridden).Properties.Memory).toBe('4096');
  overridden.hasResourceProperties('AWS::ECS::Service', { DesiredCount: 0 });
});

test('In a nested stack, the parent gains exactly one resource', () => {
  const before = Object.keys(synth(undefined, true).parent.toJSON().Resources);
  const { parent, service } = synth(baseConfiguration, true);
  const added = Object.entries<any>(parent.toJSON().Resources).filter(([id]) => !before.includes(id));
  expect(added.map(([, resource]) => resource.Type)).toEqual(['AWS::CloudFormation::Stack']);
  service.resourceCountIs('AWS::ElasticLoadBalancingV2::ListenerRule', 1);
  service.resourceCountIs('AWS::ECS::Service', 1);
  service.resourceCountIs('AWS::CloudFront::Distribution', 1);
  service.resourceCountIs('Custom::SingleDatabase', 1);
});

test('Logical ids of its secrets stay stable, renaming them would replace the credentials', () => {
  const secrets = Object.keys(synthService(baseConfiguration).findResources('AWS::SecretsManager::Secret'));
  expect(secrets).toEqual(expect.arrayContaining([
    expect.stringMatching(/^testopenarchiefbeheersecretkey[0-9A-F]{8}$/),
    expect.stringMatching(/^testopenarchiefbeheerdbcredentials[0-9A-F]{8}$/),
  ]));
});
