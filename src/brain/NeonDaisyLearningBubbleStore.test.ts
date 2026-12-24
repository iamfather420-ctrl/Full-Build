import test from 'node:test';
import assert from 'node:assert/strict';
import { NeonDaisyLearningBubbleStore } from './NeonDaisyLearningBubbleStore';

test('Neon Daisy memory store fails closed when expected database host is not configured', async()=>{
  const env={DATABASE_URL:'postgresql://u:p@ep-shy-salad-aynlw4d5.c-5.us-east-2.aws.neon.tech/db',SOLVEX_ENV:'production'} as NodeJS.ProcessEnv;
  await assert.rejects(()=>NeonDaisyLearningBubbleStore.fromEnvironment('daisy-system',env),
    /DAISY_MEMORY_DATABASE_HOST_MISMATCH/);
});

test('Neon Daisy memory store rejects an invalid tenant identifier before connecting', async()=>{
  await assert.rejects(()=>NeonDaisyLearningBubbleStore.fromEnvironment('../other',{} as NodeJS.ProcessEnv),
    /DAISY_MEMORY_TENANT_INVALID/);
});
