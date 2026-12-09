import { getEnvironmentConfiguration } from '../src/configuration/Configuration';

describe('Database instance type per environment', () => {
  test.each([
    ['development', 't4g.small'],
    ['acceptance', 't4g.medium'],
    ['main', 't4g.medium'],
  ])('%s uses %s', (branch, instanceType) => {
    const configuration = getEnvironmentConfiguration(branch);
    expect(configuration.databaseInstanceType?.toString()).toBe(instanceType);
  });
});
