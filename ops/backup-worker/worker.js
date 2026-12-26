// idebp-backup Worker entry point. The backup logic is in backup.js; see the notes at its top.
import { WorkflowEntrypoint } from 'cloudflare:workers';
import { handleFetch, handleScheduled, runWorkflow } from './backup.js';

// One backup run (nightly or on-demand). Workflow steps have no wall-clock limit, unlike cron
// invocations (15 minutes).
export class BackupRun extends WorkflowEntrypoint {
  async run(event, step) { return runWorkflow(this.env, event, step); }
}

export default { scheduled: handleScheduled, fetch: handleFetch };
