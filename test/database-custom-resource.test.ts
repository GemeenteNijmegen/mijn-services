import { AWS } from '@gemeentenijmegen/utils';
import { CdkCustomResourceEvent } from 'aws-lambda';
import { handler } from '../src/custom-resources/database/databaseCustomResource.lambda';

interface ExecutedQuery {
  user: string;
  database: string;
  sql: string;
}

const executedQueries: ExecutedQuery[] = [];
let failingSql: string | undefined;

jest.mock('pg', () => ({
  Client: jest.fn().mockImplementation((config: { user: string; database: string }) => ({
    connect: jest.fn().mockResolvedValue(undefined),
    end: jest.fn().mockResolvedValue(undefined),
    query: jest.fn().mockImplementation(async (sql: string) => {
      executedQueries.push({ user: config.user, database: config.database, sql });
      if (failingSql && sql.includes(failingSql)) {
        throw new Error('query failed');
      }
      return { rowCount: 0, rows: [] };
    }),
  })),
}));

function createEvent(properties: Record<string, unknown> = {}): CdkCustomResourceEvent {
  return {
    RequestType: 'Create',
    ServiceToken: 'service-token',
    ResponseURL: 'https://example.com',
    StackId: 'stack-id',
    RequestId: 'request-id',
    LogicalResourceId: 'logical-id',
    ResourceType: 'Custom::SingleDatabase',
    ResourceProperties: {
      ServiceToken: 'service-token',
      DatabaseName: 'new-database',
      ...properties,
    },
  };
}

function extensionQueries() {
  return executedQueries.filter(query => query.sql.includes('EXTENSION'));
}

describe('Database custom resource handler', () => {
  beforeEach(() => {
    executedQueries.length = 0;
    failingSql = undefined;
    process.env.ADMIN_CREDENTIALS_ARN = 'admin-arn';
    process.env.DB_USER_CREDENTIALS_ARN = 'user-arn';
    process.env.DB_HOST = 'localhost';
    process.env.DB_PORT = '5432';
    process.env.DB_ADMIN_DATABASE = 'postgres';
    process.env.DB_NAME = 'new-database';
    jest.spyOn(AWS, 'getSecret').mockImplementation(async (arn: string) => JSON.stringify({
      username: arn === 'admin-arn' ? 'admin' : 'app-user',
      password: 'test',
    }));
    jest.spyOn(console, 'log').mockImplementation();
    jest.spyOn(console, 'info').mockImplementation();
    jest.spyOn(console, 'error').mockImplementation();
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  test('creates the extensions as admin in the new database', async () => {
    const result = await handler(createEvent({ Extensions: ['postgis', 'uuid-ossp'] }));

    expect(result.Status).toBe('SUCCESS');
    expect(extensionQueries()).toEqual([
      { user: 'admin', database: 'new-database', sql: 'CREATE EXTENSION IF NOT EXISTS "postgis";' },
      { user: 'admin', database: 'new-database', sql: 'CREATE EXTENSION IF NOT EXISTS "uuid-ossp";' },
    ]);
  });

  test.each([
    ['no extensions property', {}],
    ['an empty list', { Extensions: [] }],
  ])('creates no extensions with %s', async (_description, properties) => {
    const result = await handler(createEvent(properties));

    expect(result.Status).toBe('SUCCESS');
    expect(executedQueries).not.toHaveLength(0);
    expect(extensionQueries()).toEqual([]);
  });

  test('rejects an invalid extension name before running any SQL', async () => {
    const event = createEvent({ Extensions: ['postgis', 'x"; DROP DATABASE postgres; --'] });

    await expect(handler(event)).rejects.toThrow('Invalid identifier');
    expect(executedQueries).toEqual([]);
  });

  test('fails the deployment when an extension cannot be created', async () => {
    failingSql = 'CREATE EXTENSION';

    await expect(handler(createEvent({ Extensions: ['postgis'] }))).rejects.toThrow('query failed');
  });
});
