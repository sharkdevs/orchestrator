import { describe, expect, it } from 'vitest';
import { listTimelinePullReferences } from '../src/github.mjs';

const endpoint = 'https://api.github.com/repos/example/synthetic/issues/12/timeline';
/** @param {number} page */
const pageUrl = (page) => `${endpoint}?per_page=100&page=${page}`;
/** @param {number} number @param {string} [repository] */
const reference = (number, repository = 'example/synthetic') => ({
  event: 'cross-referenced',
  source: { type: 'issue', issue: {
    number, repository_url: `https://api.github.com/repos/${repository}`,
    pull_request: { url: `https://api.github.com/repos/${repository}/pulls/${number}` },
    body: 'SYNTHETIC_PRIVATE_SENTINEL'
  } }
});
/** @param {unknown} data @param {number} [page] @param {string | null} [link] */
function response(data, page = 1, link = null) {
  const headers = { 'content-type': 'application/json' };
  if (link) Object.assign(headers, { link });
  const result = new globalThis.Response(JSON.stringify(data), { headers });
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

describe('bounded issue timeline pull references', () => {
  it('projects unique repository-qualified candidates and excludes private text', async () => {
    const issue = { event: 'cross-referenced', source: { type: 'issue', issue: {
      number: 9, repository_url: 'https://api.github.com/repos/example/synthetic'
    } } };
    const result = await listTimelinePullReferences('example/synthetic', 12, 'synthetic-token',
      mock([response([reference(1), reference(1), reference(2, 'other/repo'),
        issue, { event: 'commented', body: 'SYNTHETIC_PRIVATE_SENTINEL' }])]));
    expect(result).toEqual({ pulls: [
      { repository: 'example/synthetic', number: 1 },
      { repository: 'other/repo', number: 2 }
    ], pages: 1 });
    expect(JSON.stringify(result)).not.toContain('SYNTHETIC_PRIVATE_SENTINEL');
    expect(JSON.stringify(result)).not.toContain('synthetic-token');
  });

  it('checks consecutive pages and fails on a full terminal page', async () => {
    const first = Array.from({ length: 100 }, (_, index) => reference(index + 1));
    const result = await listTimelinePullReferences('example/synthetic', 12, 'synthetic-token',
      mock([response(first, 1,
        '<https://api.github.com/repositories/123/issues/12/timeline?per_page=100&page=2>; rel="next"'),
      response([reference(1), reference(101)], 2)]));
    expect(result.pulls).toHaveLength(101);
    expect(result.pages).toBe(2);
    await expect(listTimelinePullReferences('example/synthetic', 12, 'synthetic-token',
      mock([response(first)]))).rejects.toThrow('INCOMPLETE_PAGINATION');
  });

  it('rejects malformed candidate metadata and unsafe pagination', async () => {
    for (const entry of [
      { event: 'cross-referenced', source: null },
      { ...reference(1), source: { type: 'unknown' } },
      { ...reference(1), source: { type: 'issue', issue: {
        number: 1, repository_url: 'https://api.github.com/repos/example/synthetic',
        pull_request: null
      } } },
      { ...reference(1), source: { type: 'issue', issue: {
        number: 1, repository_url: 'https://api.github.com/repos/example/synthetic',
        pull_request: { url: 'https://api.github.com/repos/other/repo/pulls/1' }
      } } },
      { event: 4 }
    ]) {
      await expect(listTimelinePullReferences('example/synthetic', 12, 'synthetic-token',
        mock([response([entry])]))).rejects.toThrow('INVALID_RESPONSE');
    }
    await expect(listTimelinePullReferences('example/synthetic', 12, 'synthetic-token',
      mock([response([], 1, '<https://evil.example/next>; rel="next"')]))).rejects.toThrow('INVALID_PAGINATION');
    await expect(listTimelinePullReferences('example/synthetic', 12, 'synthetic-token',
      mock([response([], 1, '<https://api.github.com/repositories/123/issues/13/timeline?per_page=100&page=2>; rel="next"')])))
      .rejects.toThrow('INVALID_PAGINATION');
    await expect(listTimelinePullReferences('example/synthetic', 12, 'synthetic-token',
      mock([response([], 1, `<${pageUrl(2)}>; rel="last"`)]))).rejects.toThrow('INVALID_PAGINATION');
  });

  it('uses the pinned route and puts authorization only in headers', async () => {
    /** @type {Array<{url: string, init?: RequestInit}>} */
    const calls = [];
    /** @type {typeof fetch} */
    const request = async (input, init) => {
      calls.push({ url: String(input), init });
      return response([]);
    };
    await listTimelinePullReferences('Example/Synthetic', 12, 'synthetic-token', request);
    expect(calls[0].url).toBe(pageUrl(1));
    expect(calls[0].init?.redirect).toBe('error');
    expect(calls[0].init?.headers).toMatchObject({ authorization: 'Bearer synthetic-token' });
    await expect(listTimelinePullReferences('example/synthetic', 0, 'synthetic-token', request))
      .rejects.toThrow('INVALID_CONFIGURATION');
    expect(calls).toHaveLength(1);
  });

  it('surfaces HTTP failures without returning private content', async () => {
    for (const { status, error } of [
      { status: 429, error: 'RATE_LIMITED' }, { status: 500, error: 'HTTP_ERROR' }
    ]) {
      /** @type {typeof fetch} */
      const request = async () => {
        const result = new globalThis.Response('SYNTHETIC_PRIVATE_SENTINEL', { status });
        Object.defineProperty(result, 'url', { value: pageUrl(1) });
        return result;
      };
      await expect(listTimelinePullReferences('example/synthetic', 12, 'synthetic-token', request))
        .rejects.toThrow(error);
    }
  });

  it('enforces page and response byte budgets', async () => {
    let calls = 0;
    /** @type {typeof fetch} */
    const request = async () => {
      calls++;
      return response([], calls, `<${pageUrl(calls + 1)}>; rel="next"`);
    };
    await expect(listTimelinePullReferences('example/synthetic', 12, 'synthetic-token', request))
      .rejects.toThrow('PAGE_LIMIT');
    expect(calls).toBe(100);
    await expect(listTimelinePullReferences('example/synthetic', 12, 'synthetic-token',
      mock([response([{ event: 'commented', body: 'x'.repeat(1_000_000) }])])))
      .rejects.toThrow('RESPONSE_LIMIT');
  });
});
