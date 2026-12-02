import { describe, expect, it } from 'vitest';
import { getWorkflowRun } from '../src/github.mjs';

const url = 'https://api.github.com/repos/example/synthetic/actions/runs/12';
const sha = 'a'.repeat(40);
const run = {
  id: 12, workflow_id: 17, run_attempt: 2, head_sha: sha, event: 'pull_request',
  status: 'completed', conclusion: 'success', name: 'SYNTHETIC_PRIVATE_SENTINEL'
};
/** @param {unknown} data @param {string} [responseUrl] */
function mock(data, responseUrl = url) {
  /** @type {typeof fetch} */
  return async () => {
    const result = new globalThis.Response(JSON.stringify(data), {
      headers: { 'content-type': 'application/json' }
    });
    Object.defineProperty(result, 'url', { value: responseUrl });
    return result;
  };
}

describe('bounded workflow run metadata reader', () => {
  it('projects private metadata without names or credentials', async () => {
    const result = await getWorkflowRun('example/synthetic', 12, 'synthetic-token', mock(run));
    expect(result).toEqual({ id: 12, workflowId: 17, attempt: 2, headSha: sha,
      event: 'pull_request', status: 'completed', conclusion: 'success' });
    expect(JSON.stringify(result)).not.toContain('SYNTHETIC_PRIVATE_SENTINEL');
    expect(JSON.stringify(result)).not.toContain('synthetic-token');
  });

  it('preserves pending or unsuccessful outcomes rather than interpreting them', async () => {
    for (const [status, conclusion] of [
      ['queued', null], ['in_progress', null], ['completed', 'action_required'],
      ['completed', 'cancelled'], ['completed', 'failure']
    ]) {
      const result = await getWorkflowRun('example/synthetic', 12, 'synthetic-token',
        mock({ ...run, status, conclusion }));
      expect(result).toMatchObject({ status, conclusion });
    }
  });

  it('rejects mismatched identifiers, malformed metadata and untrusted routes', async () => {
    for (const data of [
      { ...run, id: 13 }, { ...run, workflow_id: 0 }, { ...run, run_attempt: 0 },
      { ...run, head_sha: 'bad' }, { ...run, event: 'pull/request' },
      { ...run, status: 'unknown' }, { ...run, conclusion: 'unknown' },
      { ...run, status: 'queued', conclusion: 'success' },
      { ...run, status: 'completed', conclusion: null }
    ]) {
      await expect(getWorkflowRun('example/synthetic', 12, 'synthetic-token', mock(data)))
        .rejects.toThrow('INVALID_RESPONSE');
    }
    await expect(getWorkflowRun('example/synthetic', 12, 'synthetic-token',
      mock(run, 'https://evil.example/'))).rejects.toThrow('INVALID_RESPONSE');
  });

  it('pins the request route and rejects invalid IDs without a request', async () => {
    /** @type {Array<{url: string, init?: RequestInit}>} */
    const calls = [];
    /** @type {typeof fetch} */
    const request = async (input, init) => {
      calls.push({ url: String(input), init });
      return mock(run)();
    };
    await getWorkflowRun('example/synthetic', 12, 'synthetic-token', request);
    expect(calls[0].url).toBe(url);
    expect(calls[0].init?.redirect).toBe('error');
    expect(calls[0].init?.headers).toMatchObject({ authorization: 'Bearer synthetic-token' });
    await expect(getWorkflowRun('example/synthetic', 0, 'synthetic-token', request))
      .rejects.toThrow('INVALID_CONFIGURATION');
    expect(calls).toHaveLength(1);
  });
});
