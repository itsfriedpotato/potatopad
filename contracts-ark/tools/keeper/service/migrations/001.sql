CREATE TABLE IF NOT EXISTS fee_runs (
 id uuid PRIMARY KEY, build_id text NOT NULL, chain_id bigint NOT NULL,
 config_hash text NOT NULL, settings jsonb NOT NULL, endpoint_alias text NOT NULL,
 started_at timestamptz NOT NULL DEFAULT now(), ended_at timestamptz,
 state text NOT NULL DEFAULT 'running', start_block numeric(78,0), report jsonb
);
CREATE TABLE IF NOT EXISTS fee_launches (
 id text PRIMARY KEY, chain_id bigint NOT NULL, portal text NOT NULL,
 token text NOT NULL, revision text NOT NULL, splitter text, locker text, quote_asset text,
 discovered_block numeric(78,0) NOT NULL, discovered_at timestamptz NOT NULL DEFAULT now(),
 evaluated_at timestamptz, next_evaluation_at timestamptz NOT NULL DEFAULT now(), metadata jsonb NOT NULL,
 UNIQUE(chain_id,portal,token)
);
CREATE TABLE IF NOT EXISTS fee_cursors (
 name text PRIMARY KEY, block_number numeric(78,0) NOT NULL, block_hash text NOT NULL,
 state jsonb NOT NULL DEFAULT '{}', updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS fee_evaluations (
 id bigserial PRIMARY KEY, run_id uuid NOT NULL REFERENCES fee_runs,
 launch_id text NOT NULL REFERENCES fee_launches, block_number numeric(78,0) NOT NULL,
 block_hash text NOT NULL, observed_at timestamptz NOT NULL DEFAULT now(),
 decision text NOT NULL, reason text NOT NULL, observations jsonb NOT NULL,
 next_evaluation_at timestamptz NOT NULL
);
CREATE TABLE IF NOT EXISTS fee_jobs (
 id uuid PRIMARY KEY, launch_id text NOT NULL REFERENCES fee_launches, action text NOT NULL,
 state text NOT NULL CHECK(state IN ('ready','leased','prepared','broadcast','confirmed','deferred','failed')),
 due_at timestamptz NOT NULL, eligible_since timestamptz NOT NULL DEFAULT now(),
 created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
 lease_owner uuid, lease_until timestamptz, generation bigint NOT NULL DEFAULT 0,
 retry_count integer NOT NULL DEFAULT 0, reason text NOT NULL, plan jsonb NOT NULL,
 route_key text, last_request_at timestamptz
);
CREATE UNIQUE INDEX IF NOT EXISTS fee_one_active_action ON fee_jobs(launch_id,action)
 WHERE state IN ('ready','leased','prepared','broadcast','deferred');
CREATE INDEX IF NOT EXISTS fee_due_jobs ON fee_jobs(due_at,eligible_since) WHERE state IN ('ready','deferred');
CREATE TABLE IF NOT EXISTS fee_attempts (
 id uuid PRIMARY KEY, job_id uuid NOT NULL REFERENCES fee_jobs, signer text NOT NULL,
 chain_id bigint NOT NULL, nonce numeric(78,0) NOT NULL, destination text NOT NULL,
 calldata_hash text NOT NULL, tx_hash text NOT NULL UNIQUE, signed_raw text NOT NULL,
 state text NOT NULL CHECK(state IN ('prepared','broadcast','confirmed','reverted','unknown')),
 prepared_at timestamptz NOT NULL DEFAULT now(), broadcast_at timestamptz,
 confirmed_at timestamptz, receipt jsonb, outcome jsonb,
 replacement_of uuid REFERENCES fee_attempts,
 UNIQUE(chain_id,signer,nonce)
);
CREATE TABLE IF NOT EXISTS fee_alerts (
 key text PRIMARY KEY, condition text NOT NULL, subject text NOT NULL,
 first_seen timestamptz NOT NULL DEFAULT now(), last_seen timestamptz NOT NULL DEFAULT now(),
 resolved_at timestamptz, acknowledged_at timestamptz, notified_at timestamptz, detail jsonb NOT NULL
);
CREATE TABLE IF NOT EXISTS fee_controls (
 singleton boolean PRIMARY KEY DEFAULT true CHECK(singleton), paused boolean NOT NULL DEFAULT true
);
INSERT INTO fee_controls(singleton,paused) VALUES(true,true) ON CONFLICT DO NOTHING;
CREATE TABLE IF NOT EXISTS fee_audit (
 id bigserial PRIMARY KEY, at timestamptz NOT NULL DEFAULT now(), actor text NOT NULL,
 operation text NOT NULL, subject text NOT NULL, detail jsonb NOT NULL
);

ALTER TABLE fee_runs ADD COLUMN IF NOT EXISTS report jsonb;

ALTER TABLE fee_alerts ADD COLUMN IF NOT EXISTS revision bigint NOT NULL DEFAULT 1;

CREATE TABLE IF NOT EXISTS fee_workers (
 id uuid PRIMARY KEY,chain_id bigint NOT NULL,role text NOT NULL,build_id text NOT NULL,
 state text NOT NULL,heartbeat_at timestamptz NOT NULL DEFAULT now(),
 last_success_at timestamptz,detail jsonb NOT NULL DEFAULT '{}'
);
CREATE INDEX IF NOT EXISTS fee_evaluation_latest ON fee_evaluations(launch_id,id DESC);
CREATE INDEX IF NOT EXISTS fee_attempt_job ON fee_attempts(job_id,prepared_at DESC);

ALTER TABLE fee_launches ADD COLUMN IF NOT EXISTS requested_at timestamptz;
