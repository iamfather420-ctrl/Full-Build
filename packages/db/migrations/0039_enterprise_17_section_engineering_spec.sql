-- Preserve the complete 17-section engineering specification as structured, tenant-scoped intake data.
-- Existing problem rows remain valid; new structured submissions must carry exactly the canonical 17 fields.
ALTER TABLE solvex_enterprise.problem_submissions
  ADD COLUMN IF NOT EXISTS engineering_spec JSONB;

ALTER TABLE solvex_enterprise.problem_submissions
  DROP CONSTRAINT IF EXISTS problem_submissions_engineering_spec_check;

ALTER TABLE solvex_enterprise.problem_submissions
  ADD CONSTRAINT problem_submissions_engineering_spec_check
  CHECK (
    engineering_spec IS NULL OR (
      jsonb_typeof(engineering_spec) = 'object'
      AND jsonb_array_length(jsonb_path_query_array(engineering_spec, '$.*')) = 17
      AND engineering_spec ?& ARRAY[
        'businessProblemTitle',
        'industry',
        'completeProblemDescription',
        'operatingEnvironment',
        'requiredSystemCapabilities',
        'requiredInputsDataSources',
        'processingDecisionLogic',
        'integrationInterfaceRequirements',
        'securityPrivacyAuthorization',
        'functionalRequirements',
        'nonfunctionalRequirements',
        'constraintsProhibitedBehaviors',
        'failureHandlingRecovery',
        'requiredOutputsDeliverables',
        'verificationAcceptanceCriteria',
        'productionDeploymentRequirements',
        'finalEndResult'
      ]
    )
  );
