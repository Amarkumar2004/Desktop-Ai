-- Gives agent_runs the columns and statuses that the app writes.
-- Two earlier migrations create this table with different columns. In a new database the first
-- one wins: it has no manager_agent and no completed_at, and it refuses the status 'queued'.
-- A database that already has them stays as it is.

ALTER TABLE public.agent_runs
  ADD COLUMN IF NOT EXISTS manager_agent text NOT NULL DEFAULT 'SUSI' CHECK (manager_agent = 'SUSI'),
  ADD COLUMN IF NOT EXISTS completed_at timestamptz;

ALTER TABLE public.agent_runs DROP CONSTRAINT IF EXISTS agent_runs_status_check;
ALTER TABLE public.agent_runs
  ADD CONSTRAINT agent_runs_status_check
    CHECK (status IN ('queued', 'planning', 'running', 'completed', 'failed', 'cancelled')),
  ALTER COLUMN status SET DEFAULT 'queued';
