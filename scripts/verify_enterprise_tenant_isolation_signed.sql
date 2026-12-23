-- Signed A/B tenant isolation proof across all ten enterprise tables.
-- Run directly as solvex_ci_isolation on the disposable test branch only.
-- Uses the test-only HMAC issuer; no production identity or secret is used.
-- All fixtures are rolled back in one transaction.
-- Serialize access to the shared disposable tenant-isolation endpoint.
-- Session-level lock is automatically released if psql exits on any error.
SELECT pg_advisory_lock(74102026, 2);
BEGIN;
DO $proof$
DECLARE
  token_a text; token_b text; visible_rows integer; denied boolean;
  table_name text;
  tables text[] := ARRAY[
    'problem_submissions','problem_reviews','solution_jobs','solution_job_reviews',
    'solution_job_stage_evidence','worker_dispatch_nonces','solution_job_artifacts',
    'solution_job_verifications','verifier_attestation_nonces','solution_job_proposals'
  ];
BEGIN
  IF current_user <> 'solvex_ci_isolation' OR session_user <> 'solvex_ci_isolation' THEN
    RAISE EXCEPTION 'Must connect directly as solvex_ci_isolation; current_user=%, session_user=%', current_user, session_user;
  END IF;
  IF (SELECT rolsuper OR rolbypassrls OR rolcreaterole OR rolcreatedb
      FROM pg_roles WHERE rolname=current_user) THEN
    RAISE EXCEPTION 'Isolation role is overprivileged';
  END IF;

  token_a := solvex_private.issue_ci_isolation_token('tenant-enterprise-demo');
  token_b := solvex_private.issue_ci_isolation_token('tenant-isolation-test-b');
  denied := false;
  BEGIN
    PERFORM solvex_private.issue_ci_isolation_token('tenant-not-allowlisted');
  EXCEPTION WHEN insufficient_privilege THEN
    denied := true;
  END;
  IF NOT denied THEN RAISE EXCEPTION 'Token issuer accepted a non-fixture tenant'; END IF;

  PERFORM set_config('app.auth_token',token_a,true);
  INSERT INTO solvex_enterprise.problem_submissions
    (id,tenant_id,submitted_by,title,description,industry,constraints,status)
  VALUES ('00000000-0000-4000-8000-0000000000a1','tenant-enterprise-demo','fixture-a',
    'Tenant A','Disposable fixture description A','test','[]'::jsonb,'RECEIVED');
  INSERT INTO solvex_enterprise.problem_reviews
    (id,tenant_id,problem_id,reviewed_by,decision,notes)
  VALUES ('00000000-0000-4000-8000-0000000000a2','tenant-enterprise-demo',
    '00000000-0000-4000-8000-0000000000a1','fixture-a','ACCEPT_FOR_ANALYSIS','test');
  INSERT INTO solvex_enterprise.solution_jobs
    (id,tenant_id,problem_id,authorization_review_id,created_by,status)
  VALUES ('00000000-0000-4000-8000-0000000000a3','tenant-enterprise-demo',
    '00000000-0000-4000-8000-0000000000a1','00000000-0000-4000-8000-0000000000a2','fixture-a','QUEUED');
  INSERT INTO solvex_enterprise.solution_job_reviews
    (id,tenant_id,solution_job_id,reviewed_by,decision,notes)
  VALUES ('00000000-0000-4000-8000-0000000000a4','tenant-enterprise-demo',
    '00000000-0000-4000-8000-0000000000a3','fixture-a','ACCEPT_FOR_CUSTOMER_REVIEW','test');
  INSERT INTO solvex_enterprise.solution_job_stage_evidence
    (id,tenant_id,solution_job_id,stage_number,stage_name,status,customer_evidence)
  VALUES ('00000000-0000-4000-8000-0000000000a5','tenant-enterprise-demo',
    '00000000-0000-4000-8000-0000000000a3',1,'disposable isolation proof','PASSED','{}'::jsonb);
  INSERT INTO solvex_enterprise.worker_dispatch_nonces
    (tenant_id,nonce_sha256,solution_job_id,worker_id,expires_at)
  VALUES ('tenant-enterprise-demo',repeat('a',64),'00000000-0000-4000-8000-0000000000a3',
    'fixture-worker-a',now()+interval '5 minutes');
  INSERT INTO solvex_enterprise.solution_job_artifacts
    (id,tenant_id,solution_job_id,object_key,storage_profile,artifact_sha256,content_type,size_bytes,created_by)
  VALUES ('00000000-0000-4000-8000-0000000000a6','tenant-enterprise-demo',
    '00000000-0000-4000-8000-0000000000a3','isolation/a.txt','disposable-test',repeat('a',64),
    'text/plain',1,'fixture-a');
  INSERT INTO solvex_enterprise.solution_job_proposals
    (id,tenant_id,solution_job_id,created_by,generator_id,status,evidence_status,
     source_sha256,proposal_sha256,proposal)
  VALUES ('00000000-0000-4000-8000-0000000000a8','tenant-enterprise-demo',
    '00000000-0000-4000-8000-0000000000a3','fixture-a','SOLVEX_TETHER_BUBBLE_HEURISTIC_V2',
    'DRAFT_UNVERIFIED','HYPOTHESIS_ONLY',repeat('a',64),repeat('b',64),
    jsonb_build_object('status','DRAFT_UNVERIFIED','evidence_status','HYPOTHESIS_ONLY'));
  INSERT INTO solvex_enterprise.solution_job_verifications
    (id,tenant_id,solution_job_id,verifier_id,verifier_profile,source_sha256,evidence_bundle_sha256,
     verdict,key_id,signed_payload,signature_base64,payload_sha256,signature_sha256,verified_at)
  VALUES ('00000000-0000-4000-8000-0000000000a7','tenant-enterprise-demo',
    '00000000-0000-4000-8000-0000000000a3','fixture-verifier',
    'verifier.local@sha256:'||repeat('a',64),repeat('b',64),repeat('c',64),'VERIFIED',
    'disposable-key',jsonb_build_object('fixture',true),repeat('A',88),repeat('d',64),repeat('e',64),now());
  INSERT INTO solvex_enterprise.verifier_attestation_nonces
    (tenant_id,nonce_sha256,solution_job_id,verifier_id,expires_at)
  VALUES ('tenant-enterprise-demo',repeat('f',64),'00000000-0000-4000-8000-0000000000a3',
    'fixture-verifier',now()+interval '5 minutes');

  PERFORM set_config('app.auth_token',token_b,true);
  INSERT INTO solvex_enterprise.problem_submissions
    (id,tenant_id,submitted_by,title,description,industry,constraints,status)
  VALUES ('00000000-0000-4000-8000-0000000000b1','tenant-isolation-test-b','fixture-b',
    'Tenant B','Disposable fixture description B','test','[]'::jsonb,'RECEIVED');
  INSERT INTO solvex_enterprise.problem_reviews
    (id,tenant_id,problem_id,reviewed_by,decision,notes)
  VALUES ('00000000-0000-4000-8000-0000000000b2','tenant-isolation-test-b',
    '00000000-0000-4000-8000-0000000000b1','fixture-b','ACCEPT_FOR_ANALYSIS','test');
  INSERT INTO solvex_enterprise.solution_jobs
    (id,tenant_id,problem_id,authorization_review_id,created_by,status)
  VALUES ('00000000-0000-4000-8000-0000000000b3','tenant-isolation-test-b',
    '00000000-0000-4000-8000-0000000000b1','00000000-0000-4000-8000-0000000000b2','fixture-b','QUEUED');
  INSERT INTO solvex_enterprise.solution_job_reviews
    (id,tenant_id,solution_job_id,reviewed_by,decision,notes)
  VALUES ('00000000-0000-4000-8000-0000000000b4','tenant-isolation-test-b',
    '00000000-0000-4000-8000-0000000000b3','fixture-b','ACCEPT_FOR_CUSTOMER_REVIEW','test');
  INSERT INTO solvex_enterprise.solution_job_stage_evidence
    (id,tenant_id,solution_job_id,stage_number,stage_name,status,customer_evidence)
  VALUES ('00000000-0000-4000-8000-0000000000b5','tenant-isolation-test-b',
    '00000000-0000-4000-8000-0000000000b3',1,'disposable isolation proof','PASSED','{}'::jsonb);
  INSERT INTO solvex_enterprise.worker_dispatch_nonces
    (tenant_id,nonce_sha256,solution_job_id,worker_id,expires_at)
  VALUES ('tenant-isolation-test-b',repeat('1',64),'00000000-0000-4000-8000-0000000000b3',
    'fixture-worker-b',now()+interval '5 minutes');
  INSERT INTO solvex_enterprise.solution_job_artifacts
    (id,tenant_id,solution_job_id,object_key,storage_profile,artifact_sha256,content_type,size_bytes,created_by)
  VALUES ('00000000-0000-4000-8000-0000000000b6','tenant-isolation-test-b',
    '00000000-0000-4000-8000-0000000000b3','isolation/b.txt','disposable-test',repeat('1',64),
    'text/plain',1,'fixture-b');
  INSERT INTO solvex_enterprise.solution_job_proposals
    (id,tenant_id,solution_job_id,created_by,generator_id,status,evidence_status,
     source_sha256,proposal_sha256,proposal)
  VALUES ('00000000-0000-4000-8000-0000000000b8','tenant-isolation-test-b',
    '00000000-0000-4000-8000-0000000000b3','fixture-b','SOLVEX_TETHER_BUBBLE_HEURISTIC_V2',
    'DRAFT_UNVERIFIED','HYPOTHESIS_ONLY',repeat('1',64),repeat('2',64),
    jsonb_build_object('status','DRAFT_UNVERIFIED','evidence_status','HYPOTHESIS_ONLY'));
  INSERT INTO solvex_enterprise.solution_job_verifications
    (id,tenant_id,solution_job_id,verifier_id,verifier_profile,source_sha256,evidence_bundle_sha256,
     verdict,key_id,signed_payload,signature_base64,payload_sha256,signature_sha256,verified_at)
  VALUES ('00000000-0000-4000-8000-0000000000b7','tenant-isolation-test-b',
    '00000000-0000-4000-8000-0000000000b3','fixture-verifier',
    'verifier.local@sha256:'||repeat('1',64),repeat('2',64),repeat('3',64),'VERIFIED',
    'disposable-key',jsonb_build_object('fixture',true),repeat('B',88),repeat('4',64),repeat('5',64),now());
  INSERT INTO solvex_enterprise.verifier_attestation_nonces
    (tenant_id,nonce_sha256,solution_job_id,verifier_id,expires_at)
  VALUES ('tenant-isolation-test-b',repeat('6',64),'00000000-0000-4000-8000-0000000000b3',
    'fixture-verifier',now()+interval '5 minutes');

  FOREACH table_name IN ARRAY tables LOOP
    PERFORM set_config('app.auth_token',token_a,true);
    EXECUTE format('SELECT count(*) FROM solvex_enterprise.%I',table_name) INTO visible_rows;
    IF visible_rows <> 1 THEN RAISE EXCEPTION 'Tenant A visibility failed on %, rows=%',table_name,visible_rows; END IF;
    PERFORM set_config('app.auth_token',token_b,true);
    EXECUTE format('SELECT count(*) FROM solvex_enterprise.%I',table_name) INTO visible_rows;
    IF visible_rows <> 1 THEN RAISE EXCEPTION 'Tenant B visibility failed on %, rows=%',table_name,visible_rows; END IF;
  END LOOP;

  PERFORM set_config('app.auth_token',token_a,true);
  denied := false;
  BEGIN
    INSERT INTO solvex_enterprise.problem_submissions
      (id,tenant_id,submitted_by,title,description,industry,constraints,status)
    VALUES ('00000000-0000-4000-8000-0000000000c1','tenant-isolation-test-b','fixture-a',
      'Cross tenant insert','Must be rejected by signed-claim RLS','test','[]'::jsonb,'RECEIVED');
    denied := false;
  EXCEPTION WHEN insufficient_privilege OR check_violation THEN
    denied := true;
  END;
  IF NOT denied THEN RAISE EXCEPTION 'Cross-tenant INSERT was not rejected'; END IF;

  denied := false;
  BEGIN
    UPDATE solvex_enterprise.problem_submissions
       SET tenant_id='tenant-isolation-test-b'
     WHERE id='00000000-0000-4000-8000-0000000000a1';
    denied := false;
  EXCEPTION WHEN insufficient_privilege OR check_violation THEN
    denied := true;
  END;
  IF NOT denied THEN RAISE EXCEPTION 'Cross-tenant UPDATE was not rejected'; END IF;

  PERFORM set_config('app.auth_token',split_part(token_a,'.',1)||'.'||repeat('0',64),true);
  IF solvex_private.current_claims() IS NOT NULL THEN RAISE EXCEPTION 'Tampered signature was accepted'; END IF;
  SELECT count(*) INTO visible_rows FROM solvex_enterprise.problem_submissions;
  IF visible_rows <> 0 THEN RAISE EXCEPTION 'Tampered token exposed tenant rows'; END IF;

  PERFORM set_config('app.auth_token','',true);
  FOREACH table_name IN ARRAY tables LOOP
    EXECUTE format('SELECT count(*) FROM solvex_enterprise.%I',table_name) INTO visible_rows;
    IF visible_rows <> 0 THEN RAISE EXCEPTION 'Unauthenticated visibility on %, rows=%',table_name,visible_rows; END IF;
  END LOOP;
END
$proof$;
ROLLBACK;
SELECT 'SIGNED_TENANT_ISOLATION_PASS' AS result,
       current_user AS executed_as,
       (SELECT count(*) FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
         WHERE n.nspname='solvex_enterprise' AND c.relkind='r'
           AND c.relrowsecurity AND c.relforcerowsecurity) AS forced_rls_table_count,
       (SELECT count(*) FROM solvex_enterprise.problem_submissions
         WHERE id IN ('00000000-0000-4000-8000-0000000000a1','00000000-0000-4000-8000-0000000000b1')) AS leftover_fixtures;

SELECT pg_advisory_unlock(74102026, 2);
