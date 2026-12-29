import { App, Stack } from 'aws-cdk-lib';
import { Template } from 'aws-cdk-lib/assertions';
import { InstanceClass, InstanceSize, InstanceType, Vpc } from 'aws-cdk-lib/aws-ec2';
import { DatabaseInstance, DatabaseInstanceEngine } from 'aws-cdk-lib/aws-rds';
import { Secret } from 'aws-cdk-lib/aws-secretsmanager';
import { AdditionalDatabase } from '../src/custom-resources/database/AdditionalDatabase';

function synthCustomResourceProperties(extensions?: string[]) {
  const app = new App();
  const stack = new Stack(app, 'test-stack', {
    env: { account: '123456789012', region: 'eu-central-1' },
  });
  const vpc = new Vpc(stack, 'vpc');
  const instance = new DatabaseInstance(stack, 'instance', {
    engine: DatabaseInstanceEngine.POSTGRES,
    instanceType: InstanceType.of(InstanceClass.T3, InstanceSize.MICRO),
    vpc,
  });
  new AdditionalDatabase(stack, 'db', {
    instance,
    vpc,
    adminCredentialsSecret: new Secret(stack, 'admin-credentials'),
    dbUserCredentialsSecret: new Secret(stack, 'user-credentials'),
    databaseName: 'new-database',
    extensions,
  });
  const resources = Object.values(Template.fromStack(stack).findResources('Custom::SingleDatabase'));
  expect(resources).toHaveLength(1);
  return resources[0].Properties;
}

describe('AdditionalDatabase', () => {
  test('passes the extensions to the custom resource', () => {
    expect(synthCustomResourceProperties(['postgis'])).toMatchObject({
      DatabaseName: 'new-database',
      Extensions: ['postgis'],
    });
  });

  test.each([
    ['not set', undefined],
    ['an empty list', []],
  ])('keeps the custom resource properties unchanged when extensions are %s', (_description, extensions) => {
    expect(Object.keys(synthCustomResourceProperties(extensions)).sort()).toEqual([
      'DatabaseName',
      'RemovalPolicy',
      'ServiceToken',
      'UserSecretArn',
      'updateBump',
    ]);
  });
});
