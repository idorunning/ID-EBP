-- Research Assistant (RA): private job store, settings and usage ledger.
-- Only the research-assistant Edge Function reads or writes this schema, through
-- its direct database connection. Nothing here is exposed to the public API roles.
create schema if not exists assistant;
revoke all on schema assistant from public, anon, authenticated;

create table if not exists assistant.settings (
  id integer primary key default 1 check (id = 1),
  enabled boolean not null default true,
  -- Model and effort are configurable without a code change.
  model text not null default 'claude-opus-5-5',
  effort jsonb not null default '{"plan":"low","screen":"low","landscape":"medium","report":"high"}',
  -- Spending guards for the assistant alone (US dollars). The Anthropic Console
  -- monthly limit remains the hard stop for all API use, enrichment included.
  monthly_cap_usd numeric not null default 40,
  daily_cap_usd numeric not null default 10,
  -- Conservative amount held for a job until its real usage is known.
  reserve_usd jsonb not null default '{"search":0.3,"summary":0.6,"report":2.5}',
  per_ip_daily jsonb not null default '{"search":20,"summary":8,"report":3}',
  max_running integer not null default 3,
  -- Prices per million tokens, used to cost each call.
  prices jsonb not null default '{"input":4,"output":20,"cache_write":5,"cache_read":0.4}',
  -- SHA-256 (hex) of the secret the website Worker sends; the secret itself is
  -- held only as a Cloudflare Worker secret.
  proxy_key_hash text,
  ip_salt text not null default replace(gen_random_uuid()::text, '-', ''),
  internal_token text not null default replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', ''),
  search_endpoint text not null default 'https://www.id-ebp.org/api/research',
  updated_at timestamptz not null default now()
);
insert into assistant.settings (id) values (1) on conflict do nothing;

create table if not exists assistant.jobs (
  id uuid primary key default gen_random_uuid(),
  token_hash text not null,
  mode text not null check (mode in ('search','summary','report')),
  question text not null check (length(question) between 8 and 1200),
  ip_hash text not null,
  status text not null default 'queued' check (status in ('queued','running','done','failed')),
  stage text not null default 'plan',
  progress text not null default 'Waiting to start',
  lease_until timestamptz,
  lease_id uuid,
  stage_attempts integer not null default 0,
  data jsonb not null default '{}',
  result jsonb,
  error text,
  model text not null,
  calls jsonb not null default '[]',
  cost_usd numeric not null default 0,
  reserved_usd numeric not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  finished_at timestamptz
);
create index if not exists assistant_jobs_ip_day on assistant.jobs (ip_hash, created_at desc);
create index if not exists assistant_jobs_created on assistant.jobs (created_at desc);
create index if not exists assistant_jobs_open on assistant.jobs (status) where status in ('queued','running');

alter table assistant.settings enable row level security;
alter table assistant.jobs enable row level security;
revoke all on all tables in schema assistant from public, anon, authenticated;

-- Spend overview for the editor (run in the SQL editor).
create or replace view assistant.spend as
  select date_trunc('day', created_at)::date as day, mode, count(*) as jobs,
         count(*) filter (where status = 'done') as completed,
         round(sum(cost_usd), 4) as cost_usd
    from assistant.jobs group by 1, 2 order by 1 desc, 2;
revoke all on assistant.spend from public, anon, authenticated;

-- Finished jobs are kept for 90 days, then removed.
create or replace function assistant.prune() returns integer language sql security definer set search_path = '' as $$
  with gone as (delete from assistant.jobs where created_at < now() - interval '90 days' returning 1) select count(*)::integer from gone;
$$;
revoke all on function assistant.prune() from public, anon, authenticated;
