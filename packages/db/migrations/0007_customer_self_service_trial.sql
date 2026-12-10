-- Customer-authorized, tenant-scoped pre-purchase trial initiation.
-- This does not authorize production release, publication, payment, or delivery.
ALTER TABLE solvex_enterprise.problem_reviews
  DROP CONSTRAINT IF EXISTS problem_reviews_decision_check;
ALTER TABLE solvex_enterprise.problem_reviews
  ADD CONSTRAINT problem_reviews_decision_check
  CHECK (decision IN ('ACCEPT_FOR_ANALYSIS','RETURN_FOR_REVISION','CLOSE','CUSTOMER_ACCEPTED_FOR_TRIAL'));
