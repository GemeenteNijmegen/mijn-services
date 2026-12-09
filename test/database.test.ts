import { App, Stack } from 'aws-cdk-lib';
import { Template } from 'aws-cdk-lib/assertions';
import { InstanceClass, InstanceSize, InstanceType, SubnetType, Vpc } from 'aws-cdk-lib/aws-ec2';
import { Secret } from 'aws-cdk-lib/aws-secretsmanager';
import { Database } from '../src/constructs/Database';

function synthDatabase(instanceType?: InstanceType): Template {
  const app = new App();
  const stack = new Stack(app, 'test-stack', {
    env: { account: '123456789012', region: 'eu-central-1' },
  });
  const vpc = new Vpc(stack, 'vpc', {
    subnetConfiguration: [{ name: 'isolated', subnetType: SubnetType.PRIVATE_ISOLATED }],
  });
  const databaseSecret = new Secret(stack, 'secret');
  new Database(stack, 'database', {
    vpc,
    databaseSecret,
    databaseSnapshotRetentionDays: 1,
    instanceType,
  });
  return Template.fromStack(stack);
}

describe('Database', () => {
  test('defaults to a t3.micro instance', () => {
    synthDatabase().hasResourceProperties('AWS::RDS::DBInstance', {
      DBInstanceClass: 'db.t3.micro',
    });
  });

  test('uses the configured instance type', () => {
    const template = synthDatabase(InstanceType.of(InstanceClass.T4G, InstanceSize.MEDIUM));
    template.hasResourceProperties('AWS::RDS::DBInstance', {
      DBInstanceClass: 'db.t4g.medium',
    });
  });

  test('keeps the logical ids of the stateful resources', () => {
    const template = synthDatabase(InstanceType.of(InstanceClass.T4G, InstanceSize.MEDIUM));
    expect(Object.keys(template.findResources('AWS::RDS::DBInstance'))).toEqual([
      expect.stringMatching(/^databasedbinstance[0-9A-F]{8}$/),
    ]);
    expect(Object.keys(template.findResources('AWS::KMS::Key'))).toEqual([
      expect.stringMatching(/^databasedbkmskey[0-9A-F]{8}$/),
    ]);
  });
});
