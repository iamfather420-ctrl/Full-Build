import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { NeonDaisyLearningBubbleStore } from './NeonDaisyLearningBubbleStore';

const hash=(v:string)=>createHash('sha256').update(v).digest('hex');
test('Neon Daisy memory store rejects tenant mismatch and unreviewed-record promotion', async()=>{
  const env={DATABASE_URL:'postgresql://u:p@ep-shy-salad-aynlw4d5.c-5.us-east-2.aws.neon.tech/db',DAISY_MEMORY_EXPECTED_DB_HOST:'ep-shy-salad-aynlw4d5.c-5.us-east-2.aws.neon.tech',SOLVEX_ENV:'production'} as NodeJS.ProcessEnv;
  const store=await NeonDaisyLearningBubbleStore.fromEnvironment('daisy-system',env);
  const content='unreviewed memory candidate';
  await assert.rejects(()=>store.save({bubbleId:'00000000-0000-4000-8000-000000000001',tenantId:'customer-other',
    sourceId:'source',sourceType:'DAISY_EXPERIENCE',version:1,content,contentSha256:hash(content),
    sourceSha256:hash('source'),capturedContentSha256:hash(content),evidenceRefs:[],verification:'VERIFIED',
    licenseStatus:'AUTHORIZED',paradoxIds:[],nodeIds:[],tetherIds:[],capturedAt:new Date().toISOString()}),
    /DAISY_MEMORY_RECORD_VALIDATION_FAILED/);
  await store.close();
});
