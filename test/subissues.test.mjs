import { describe, expect, it } from 'vitest';
import { listSubIssues } from '../src/github.mjs';

const endpoint = 'https://api.github.com/repos/example/synthetic/issues/3/sub_issues';
const url = (/** @type {number} */ page) => `${endpoint}?per_page=100&page=${page}`;
const child = (/** @type {number} */ number, repository = 'example/synthetic') => ({
  number, repository_url: `https://api.github.com/repos/${repository}`,
  body: 'SYNTHETIC_PRIVATE_SENTINEL'
});

/** @param {unknown} data @param {{page?: number, link?: string, status?: number, responseUrl?: string}} options */
function response(data, options = {}) {
  const headers = { 'content-type': 'application/json' };
  if (options.link) Object.assign(headers, { link: options.link });
  const result = new globalThis.Response(JSON.stringify(data), { status: options.status ?? 200, headers });
  Object.defineProperty(result, 'url', { value: options.responseUrl ?? url(options.page ?? 1) });
  return result;
}

/** @param {Array<Response | Error>} responses */
function mockFetch(responses) {
  /** @type {string[]} */
  const calls = [];
  /** @type {typeof fetch} */
  const request = async (input) => {
    calls.push(String(input));
    const result = responses.shift();
    if (result instanceof Error) throw result;
    if (!result) throw new Error('unexpected request');
    return result;
  };
  return { request, calls };
}

describe('bounded native sub-issue reader', () => {
  it('projects only private child identities, retaining cross-repository references', async () => {
    const mock = mockFetch([response([child(2), child(2, 'example/other')])]);
    const result = await listSubIssues('example/synthetic', 3, 'synthetic-token', mock.request);
    expect(result).toEqual({ issues: [
      { repository: 'example/synthetic', number: 2 },
      { repository: 'example/other', number: 2 }
    ], pages: 1 });
    expect(JSON.stringify(result)).not.toContain('SYNTHETIC_PRIVATE_SENTINEL');
  });

  it('follows consecutive pages and rejects duplicate children', async () => {
    const full = Array.from({ length: 100 }, (_, index) => child(index + 1));
    const link = `<${url(2)}>; rel="next"`;
    const good = mockFetch([response(full, { link }), response([child(101)], { page: 2 })]);
    expect((await listSubIssues('example/synthetic', 3, 'synthetic-token', good.request)).issues).toHaveLength(101);
    expect(good.calls).toEqual([url(1), url(2)]);
    const duplicate = mockFetch([response(full, { link }), response([child(1)], { page: 2 })]);
    await expect(listSubIssues('example/synthetic', 3, 'synthetic-token', duplicate.request)).rejects.toThrow('INVALID_RESPONSE');
  });

  it('holds incomplete, wrong-route or untrusted pagination', async () => {
    const full = Array.from({ length: 100 }, (_, index) => child(index + 1));
    for (const link of [
      undefined, `<${url(3)}>; rel="next"`,
      '<https://api.github.com/repos/example/synthetic/issues/3/dependencies/blocked_by?per_page=100&page=2>; rel="next"',
      '<https://evil.example/?per_page=100&page=2>; rel="next"',
      `<${url(2)}&page=2>; rel="next"`
    ]) {
      const mock = mockFetch([response(full, { link })]);
      await expect(listSubIssues('example/synthetic', 3, 'synthetic-token', mock.request)).rejects.toThrow();
      expect(mock.calls).toHaveLength(1);
    }
  });

  it('rejects invalid responses and sanitizes request errors', async () => {
    for (const value of [
      response([{ ...child(1), repository_url: 'https://evil.example/repos/example/synthetic' }]),
      response([{ ...child(1), pull_request: {} }]),
      response([], { status: 403 }), response([], { responseUrl: 'https://evil.example/' }),
      new Error('synthetic-token SYNTHETIC_PRIVATE_SENTINEL')
    ]) {
      const mock = mockFetch([value]);
      const error = await listSubIssues('example/synthetic', 3, 'synthetic-token', mock.request)
        .then(() => null, (reason) => reason);
      expect(error).toBeInstanceOf(Error);
      expect(String(error)).not.toContain('synthetic-token');
      expect(String(error)).not.toContain('SYNTHETIC_PRIVATE_SENTINEL');
    }
  });
});
