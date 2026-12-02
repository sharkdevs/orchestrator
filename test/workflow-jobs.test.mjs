import { describe, expect, it } from 'vitest';
import { listWorkflowJobs } from '../src/github.mjs';

const endpoint = 'https://api.github.com/repos/example/synthetic/actions/runs/12/attempts/2/jobs';
const sha = 'a'.repeat(40);
/** @param {number} page */
const pageUrl = (page) => `${endpoint}?per_page=100&page=${page}`;
/** @param {number} id */
const job = (id) => ({
  id, run_id: 12, run_attempt: 2, head_sha: sha, name: `job-${id}`,
  status: 'completed', conclusion: 'success', steps: ['SYNTHETIC_PRIVATE_SENTINEL']
});
/** @param {unknown} jobs @param {number} total @param {number} [page] @param {string | null} [link] */
function response(jobs, total, page = 1, link = null) {
  const headers = { 'content-type': 'application/json' };
  if (link) Object.assign(headers, { link });
  const result = new globalThis.Response(JSON.stringify({ total_count: total, jobs }), { headers });
  Object.defineProperty(result, 'url', { value: pageUrl(page) });
  return result;
}
/** @param {Response[]} responses */
function mock(responses) {
  /** @type {typeof fetch} */
  return async () => {
    const result = responses.shift();
    if (!result) throw new Error('unexpected request');
    return result;
  };
}

describe('bounded workflow attempt job reader', () => {
  it('projects private job metadata without steps or credentials', async () => {
    const result = await listWorkflowJobs('example/synthetic', 12, 2, 'synthetic-token',
      mock([response([job(1)], 1)]));
    expect(result).toEqual({ jobs: [{
      id: 1, runId: 12, attempt: 2, headSha: sha, name: 'job-1',
      status: 'completed', conclusion: 'success'
    }], pages: 1 });
    expect(JSON.stringify(result)).not.toContain('SYNTHETIC_PRIVATE_SENTINEL');
    expect(JSON.stringify(result)).not.toContain('synthetic-token');
  });

  it('checks counts and identities across consecutive pages', async () => {
    const first = Array.from({ length: 100 }, (_, index) => job(index + 1));
    const link = `<${pageUrl(2)}>; rel="next"`;
    const result = await listWorkflowJobs('example/synthetic', 12, 2, 'synthetic-token',
      mock([response(first, 101, 1, link), response([job(101)], 101, 2)]));
    expect(result.jobs).toHaveLength(101);
    await expect(listWorkflowJobs('example/synthetic', 12, 2, 'synthetic-token',
      mock([response(first, 101, 1, link), response([job(1)], 101, 2)])))
      .rejects.toThrow('INVALID_RESPONSE');
    await expect(listWorkflowJobs('example/synthetic', 12, 2, 'synthetic-token',
      mock([response(first, 101, 1, link), response([job(101)], 102, 2)])))
      .rejects.toThrow('INCOMPLETE_PAGINATION');
    await expect(listWorkflowJobs('example/synthetic', 12, 2, 'synthetic-token',
      mock([response([job(1)], 2)]))).rejects.toThrow('INCOMPLETE_PAGINATION');
  });

  it('accepts full final pages only when the explicit count matches', async () => {
    const first = Array.from({ length: 100 }, (_, index) => job(index + 1));
    const second = Array.from({ length: 100 }, (_, index) => job(index + 101));
    expect((await listWorkflowJobs('example/synthetic', 12, 2, 'synthetic-token',
      mock([response(first, 100)]))).jobs).toHaveLength(100);
    const link = '<https://api.github.com/repositories/123/actions/runs/12/attempts/2/jobs?per_page=100&page=2>; rel="next"';
    expect((await listWorkflowJobs('example/synthetic', 12, 2, 'synthetic-token',
      mock([response(first, 200, 1, link), response(second, 200, 2)]))).jobs).toHaveLength(200);
  });

  it('rejects mismatched run, attempt and malformed results', async () => {
    for (const data of [
      { ...job(1), run_id: 13 }, { ...job(1), run_attempt: 1 },
      { ...job(1), run_attempt: undefined }, { ...job(1), head_sha: 'bad' },
      { ...job(1), name: '' }, { ...job(1), status: 'queued', conclusion: 'success' }
    ]) {
      await expect(listWorkflowJobs('example/synthetic', 12, 2, 'synthetic-token',
        mock([response([data], 1)]))).rejects.toThrow('INVALID_RESPONSE');
    }
    await expect(listWorkflowJobs('example/synthetic', 12, 2, 'synthetic-token',
      mock([response([], 0, 1, '<https://evil.example/next>; rel="next"')])))
      .rejects.toThrow('INVALID_PAGINATION');
  });

  it('pins the route and uses authorization only in headers', async () => {
    /** @type {Array<{url: string, init?: RequestInit}>} */
    const calls = [];
    /** @type {typeof fetch} */
    const request = async (input, init) => {
      calls.push({ url: String(input), init });
      return response([job(1)], 1);
    };
    await listWorkflowJobs('example/synthetic', 12, 2, 'synthetic-token', request);
    expect(calls[0].url).toBe(pageUrl(1));
    expect(calls[0].init?.method).toBe('GET');
    expect(calls[0].init?.redirect).toBe('error');
    expect(calls[0].init?.headers).toMatchObject({ authorization: 'Bearer synthetic-token' });
  });
});
