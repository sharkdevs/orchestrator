import { describe, expect, it } from 'vitest';
import { getWorkflowRun, listWorkflowJobs } from '../src/github.mjs';
import { evaluateCiClaims } from '../src/ci-claims.mjs';

const sha = 'a'.repeat(40);
const base = 'https://api.github.com/repos/example/synthetic/actions/runs/12';

/** @param {string} jobRevision */
function requestWithJobRevision(jobRevision) {
  /** @param {RequestInfo | URL} input */
  return async (input) => {
    const url = String(input);
    const payload = url === base
      ? { id: 12, workflow_id: 17, run_attempt: 2, head_sha: sha,
        event: 'pull_request', status: 'completed', conclusion: 'success' }
      : { total_count: 1, jobs: [{ id: 1, run_id: 12, run_attempt: 2,
        head_sha: jobRevision, name: 'validate', status: 'completed', conclusion: 'success' }] };
    const response = new globalThis.Response(JSON.stringify(payload), {
      headers: { 'content-type': 'application/json' }
    });
    Object.defineProperty(response, 'url', { value: url });
    return response;
  };
}

describe('synthetic CI reader integration', () => {
  it('passes projected job data without losing revision binding', async () => {
    for (const { revision, expected } of [
      { revision: sha, expected: { complete: true, blockers: [] } },
      { revision: 'b'.repeat(40), expected: { complete: false, blockers: ['job-binding-mismatch'] } }
    ]) {
      const request = requestWithJobRevision(revision);
      const run = await getWorkflowRun('example/synthetic', 12, 'synthetic-token', request);
      const { jobs } = await listWorkflowJobs('example/synthetic', 12, 2, 'synthetic-token', request);
      expect(evaluateCiClaims({
        expected: { workflowId: 17, runId: 12, attempt: 2, event: 'pull_request',
          revision: sha, requiredJobs: ['validate'] },
        run, jobs, complete: true
      })).toEqual(expected);
    }
  });
});
