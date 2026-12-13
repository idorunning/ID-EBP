// Research Assistant job store. Takes a postgres.js `sql` client connected as the
// database owner (the Edge Function's direct connection). The assistant schema is
// not exposed to the public API roles.
export function createDb(sql) {
  const one = async (query) => (await query)[0] || null;
  return {
    settings: () => one(sql`select * from assistant.settings where id = 1`),
    async usage(ipHash) {
      return one(sql`select
        count(*) filter (where ip_hash = ${ipHash} and mode = 'search' and created_at >= now() - interval '24 hours')::int as search,
        count(*) filter (where ip_hash = ${ipHash} and mode = 'summary' and created_at >= now() - interval '24 hours')::int as summary,
        count(*) filter (where ip_hash = ${ipHash} and mode = 'report' and created_at >= now() - interval '24 hours')::int as report,
        count(*) filter (where ip_hash = ${ipHash} and status in ('queued','running') and created_at > now() - interval '30 minutes')::int as ip_open,
        count(*) filter (where status in ('queued','running') and created_at > now() - interval '30 minutes')::int as open,
        coalesce(sum(case when status in ('queued','running') and created_at > now() - interval '30 minutes' then greatest(reserved_usd, cost_usd) else cost_usd end) filter (where created_at >= date_trunc('day', now())), 0)::float8 as day_usd,
        coalesce(sum(case when status in ('queued','running') and created_at > now() - interval '30 minutes' then greatest(reserved_usd, cost_usd) else cost_usd end), 0)::float8 as month_usd
        from assistant.jobs where created_at >= date_trunc('month', now())`);
    },
    // Limits are checked and the job inserted under one lock, so parallel requests
    // cannot pass the same check.
    async createJob({mode, question, ipHash, tokenHash, check, data = {}}) {
      return sql.begin(async tx => {
        await tx`select pg_advisory_xact_lock(hashtext('idebp-assistant-create'))`;
        const settings = (await tx`select * from assistant.settings where id = 1`)[0];
        const usage = (await tx`select
          count(*) filter (where ip_hash = ${ipHash} and mode = ${mode} and created_at >= now() - interval '24 hours')::int as ip_mode,
          count(*) filter (where ip_hash = ${ipHash} and status in ('queued','running') and created_at > now() - interval '30 minutes')::int as ip_open,
          count(*) filter (where status in ('queued','running') and created_at > now() - interval '30 minutes')::int as open,
          coalesce(sum(case when status in ('queued','running') and created_at > now() - interval '30 minutes' then greatest(reserved_usd, cost_usd) else cost_usd end) filter (where created_at >= date_trunc('day', now())), 0)::float8 as day_usd,
          coalesce(sum(case when status in ('queued','running') and created_at > now() - interval '30 minutes' then greatest(reserved_usd, cost_usd) else cost_usd end), 0)::float8 as month_usd
          from assistant.jobs where created_at >= date_trunc('month', now())`)[0];
        const refusal = check(settings, usage);
        if (refusal) return {refusal};
        const reserve = Number(settings.reserve_usd?.[mode] ?? 1);
        const job = (await tx`insert into assistant.jobs (token_hash, mode, question, ip_hash, model, reserved_usd, progress, data)
          values (${tokenHash}, ${mode}, ${question}, ${ipHash}, ${settings.model}, ${reserve}, 'Waiting to start', ${sql.json(data)}) returning id, created_at`)[0];
        return {job};
      });
    },
    getJob: (id) => one(sql`select * from assistant.jobs where id = ${id}`),
    // Claim the job for this invocation. A lease that expired mid-stage counts as a
    // failed attempt at that stage.
    lease: (id, seconds) => one(sql`update assistant.jobs set
        lease_until = now() + make_interval(secs => ${seconds}), lease_id = gen_random_uuid(), status = 'running',
        stage_attempts = case when lease_until is not null then stage_attempts + 1 else stage_attempts end, updated_at = now()
      where id = ${id} and status in ('queued','running') and (lease_until is null or lease_until < now())
      returning *`),
    advance: (id, leaseId, {stage, progress, data}) => one(sql`update assistant.jobs set
        stage = ${stage}, progress = ${progress}, data = data || ${sql.json(data || {})}, stage_attempts = 0, updated_at = now()
      where id = ${id} and lease_id = ${leaseId} returning id`),
    progress: (id, leaseId, progress) => sql`update assistant.jobs set progress = ${progress}, updated_at = now() where id = ${id} and lease_id = ${leaseId}`,
    addCall: (id, call) => sql`update assistant.jobs set calls = calls || ${sql.json([call])}, cost_usd = cost_usd + ${call.cost}, updated_at = now() where id = ${id}`,
    release: (id, leaseId, failed) => sql`update assistant.jobs set lease_until = null, lease_id = null,
        stage_attempts = stage_attempts + ${failed ? 1 : 0}, updated_at = now() where id = ${id} and lease_id = ${leaseId}`,
    finish: (id, leaseId, result) => one(sql`update assistant.jobs set status = 'done', stage = 'done', progress = 'Complete', result = ${sql.json(result)},
        lease_until = null, lease_id = null, finished_at = now(), updated_at = now() where id = ${id} and lease_id = ${leaseId} returning id`),
    fail: (id, message) => sql`update assistant.jobs set status = 'failed', error = ${message}, progress = 'Stopped',
        lease_until = null, lease_id = null, finished_at = now(), updated_at = now() where id = ${id} and status in ('queued','running')`,
    prune: () => sql`select assistant.prune()`,
    anthropicKey: async () => (await one(sql`select decrypted_secret from vault.decrypted_secrets where name = 'anthropic_api_key'`))?.decrypted_secret || ''
  };
}
