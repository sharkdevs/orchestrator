import { describe, expect, it } from 'vitest';
import { listClosingPullRequests } from '../src/github.mjs';

const endpoint = 'https://api.github.com/graphql';
/** @param {number} number @param {string} [repository] */
const pull = (number, repository = 'example/synthetic') => ({ number, repository: { nameWithOwner: repository } });
/** @param {unknown[]} nodes @param {number} totalCount @param {boolean} hasNextPage @param {string | null} endCursor */
function data(nodes, totalCount, hasNextPage = false, endCursor = nodes.length ? 'final-cursor' : null) {
  return { data: { repository: { nameWithOwner: 'example/synthetic', issue: { number: 12,
    closedByPullRequestsReferences: { nodes, totalCount, pageInfo: { hasNextPage, endCursor } }
  } } } };
}
/** @param {unknown} value */
function response(value) {
  const result = new globalThis.Response(JSON.stringify(value), { headers: { 'content-type': 'application/json' } });
  Object.defineProperty(result, 'url', { value: endpoint });
  return result;
}
/** @param {Response[]} responses */
function mock(responses) {
  /** @type {Array<{url: string, init?: RequestInit}>} */
  const calls = [];
  /** @type {typeof fetch} */
  const request = async (input, init) => {
    calls.push({ url: String(input), init });
    const result = responses.shift();
    if (!result) throw new Error('unexpected request');
    return result;
  };
  return { request, calls };
}

describe('bounded native closing PR reader', () => {
  it('projects private repository-qualified candidates from a fixed query', async () => {
    const stub = mock([response(data([pull(1), pull(2, 'other/repo')], 2))]);
    const result = await listClosingPullRequests('example/synthetic', 12, 'synthetic-token', stub.request);
    expect(result).toEqual({ pulls: [
      { repository: 'example/synthetic', number: 1 }, { repository: 'other/repo', number: 2 }
    ], pages: 1 });
    expect(stub.calls[0].url).toBe(endpoint);
    expect(stub.calls[0].init?.method).toBe('POST');
    expect(stub.calls[0].init?.redirect).toBe('error');
    expect(stub.calls[0].init?.headers).toMatchObject({ authorization: 'Bearer synthetic-token' });
    const body = JSON.parse(String(stub.calls[0].init?.body));
    expect(body.query).toContain('includeClosedPrs: true');
    expect(body.variables).toEqual({ owner: 'example', repo: 'synthetic', number: 12, after: null });
    expect(JSON.stringify(result)).not.toContain('synthetic-token');
  });

  it('follows distinct cursors and fails on duplicate or inconsistent pages', async () => {
    const stub = mock([response(data([pull(1)], 2, true, 'cursor-1')), response(data([pull(2)], 2))]);
    const result = await listClosingPullRequests('example/synthetic', 12, 'synthetic-token', stub.request);
    expect(result.pulls).toHaveLength(2);
    expect(result.pages).toBe(2);
    expect(JSON.parse(String(stub.calls[1].init?.body)).variables.after).toBe('cursor-1');
    for (const second of [
      data([pull(1)], 2), data([pull(2)], 3), data([pull(2)], 2, true, 'cursor-1'),
      data([pull(2)], 2, false, 'cursor-1')
    ]) {
      await expect(listClosingPullRequests('example/synthetic', 12, 'synthetic-token',
        mock([response(data([pull(1)], 2, true, 'cursor-1')), response(second)]).request))
        .rejects.toThrow('INVALID_RESPONSE');
    }
  });

  it('fails closed on GraphQL errors, missing nodes, invalid counts and identities', async () => {
    for (const { value, error } of [
      { value: { errors: [{ message: 'SYNTHETIC_PRIVATE_SENTINEL' }], ...data([], 0) }, error: 'GRAPHQL_ERROR' },
      ...[{ data: { repository: null } }, data([null], 1), data([pull(0)], 1),
        data([pull(1)], 2), data([], 1, true, null),
        data([pull(1)], 1, false, null), data([], 0, false, 'cursor'),
        { data: { repository: { nameWithOwner: 'other/repo', issue: { number: 12 } } } }]
        .map((value) => ({ value, error: 'INVALID_RESPONSE' }))
    ]) {
      await expect(listClosingPullRequests('example/synthetic', 12, 'synthetic-token',
        mock([response(value)]).request)).rejects.toThrow(new RegExp(`^${error}$`));
    }
    await expect(listClosingPullRequests('example/synthetic', 12, 'synthetic-token',
      mock([response({ errors: [{ type: 'RATE_LIMITED', message: 'SYNTHETIC_PRIVATE_SENTINEL' }] })]).request))
      .rejects.toThrow(/^RATE_LIMITED$/);
  });

  it('rejects invalid cursors and accepts repository casing differences', async () => {
    for (const cursor of ['', 'x'.repeat(2049), 'bad\u0000cursor', '\ud800']) {
      await expect(listClosingPullRequests('example/synthetic', 12, 'synthetic-token',
        mock([response(data([pull(1)], 2, true, cursor))]).request)).rejects.toThrow('INVALID_RESPONSE');
    }
    const mixedCase = data([pull(1, 'EXAMPLE/SYNTHETIC')], 1);
    mixedCase.data.repository.nameWithOwner = 'Example/Synthetic';
    const result = await listClosingPullRequests('example/synthetic', 12, 'synthetic-token',
      mock([response(mixedCase)]).request);
    expect(result.pulls).toEqual([{ repository: 'example/synthetic', number: 1 }]);
  });

  it('rejects unexpected routes and HTTP rate limits without leaking response text', async () => {
    /** @param {number} status @param {string} url */
    function failure(status, url) {
      const result = new globalThis.Response('SYNTHETIC_PRIVATE_SENTINEL', {
        status, headers: { 'retry-after': '5' }
      });
      Object.defineProperty(result, 'url', { value: url });
      return result;
    }
    await expect(listClosingPullRequests('example/synthetic', 12, 'synthetic-token',
      mock([failure(403, endpoint)]).request)).rejects.toThrow(/^RATE_LIMITED$/);
    await expect(listClosingPullRequests('example/synthetic', 12, 'synthetic-token',
      mock([failure(403, 'https://evil.example/graphql')]).request)).rejects.toThrow(/^INVALID_RESPONSE$/);
  });

  it('caps pagination and rejects invalid targets before requests', async () => {
    let calls = 0;
    /** @type {typeof fetch} */
    const request = async () => {
      calls++;
      return response(data([pull(calls)], 101, true, `cursor-${calls}`));
    };
    await expect(listClosingPullRequests('example/synthetic', 12, 'synthetic-token', request))
      .rejects.toThrow('PAGE_LIMIT');
    expect(calls).toBe(100);
    for (const number of [0, 2147483648]) {
      await expect(listClosingPullRequests('example/synthetic', number, 'synthetic-token', request))
        .rejects.toThrow('INVALID_CONFIGURATION');
    }
    expect(calls).toBe(100);
  });
});
