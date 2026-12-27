import test from 'node:test';
import assert from 'node:assert/strict';
import { NeonDaisyLearningBubbleStore } from './NeonDaisyLearningBubbleStore';

test('Neon Daisy memory store rejects a production database outside the explicit host allowlist', async () => {
  const host = 'ep-untrusted-host.c-5.us-east-2.aws.neon.tech';
  const env = { DATABASE_URL: `postgresql://u:p@${host}/db`, DAISY_MEMORY_EXPECTED_DB_HOST: host, SOLVEX_ENV: 'production' } as NodeJS.ProcessEnv;
  await assert.rejects(() => NeonDaisyLearningBubbleStore.fromEnvironment('daisy-system', env),
    /DAISY_MEMORY_PRODUCTION_DATABASE_NOT_ALLOWLISTED/);
});

test('Neon Daisy memory store rejects a connection host that differs from the configured expected host', async () => {
  const env = { DATABASE_URL: 'postgresql://u:p@ep-shy-salad-aynlw4d5-pooler.c-5.us-east-2.aws.neon.tech/db',
    DAISY_MEMORY_EXPECTED_DB_HOST: 'ep-untrusted-host.c-5.us-east-2.aws.neon.tech', SOLVEX_ENV: 'production' } as NodeJS.ProcessEnv;
  await assert.rejects(() => NeonDaisyLearningBubbleStore.fromEnvironment('daisy-system', env),
    /DAISY_MEMORY_DATABASE_HOST_MISMATCH/);
});

test('Neon Daisy memory store rejects an invalid tenant identifier before connecting', async () => {
  await assert.rejects(() => NeonDaisyLearningBubbleStore.fromEnvironment('../other', {} as NodeJS.ProcessEnv),
    /DAISY_MEMORY_TENANT_INVALID/);
});

test('Neon Daisy memory index refuses customer tenant scope before opening a database connection', async () => {
  const fakePool = { connect: async () => { throw new Error('DATABASE_SHOULD_NOT_BE_OPENED'); } };
  const store = new (NeonDaisyLearningBubbleStore as any)(fakePool, 'customer-tenant');
  await assert.rejects(() => store.rebuildIndex('00000000-0000-4000-8000-000000000001', 1),
    /DAISY_MEMORY_INDEX_TENANT_REJECTED/);
});
