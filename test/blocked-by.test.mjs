import { describe, expect, it } from 'vitest';
import * as github from '../src/github.mjs';

const endpoint = 'https://api.github.com/repos/example/synthetic/issues/3/dependencies/blocked_by';
const pageUrl = (/** @type {number} */ page) => `${endpoint}?per_page=100&page=${page}`;
const entry = (/** @type {number} */ number, repository = 'example/synthetic') => ({
  number, repository_url: `https://api.github.com/repos/${repository}`,
  body: 'SYNTHETIC_PRIVATE_SENTINEL'
});

/** @param {unknown} data @param {{url?: string, link?: string, status?: number}} options */
function response(data, options = {}) {
  const headers = { 'content-type': 'application/json' };
  if (options.link) Object.assign(headers, { link: options.link });
  const result = new globalThis.Response(JSON.stringify(data), { status: options.status ?? 200, headers });
  Object.defineProperty(result, 'url', { value: options.url ?? pageUrl(1) });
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
  return { calls, request };
}

describe('bounded native blocked-by reader', () => {
  it('projects private same- and cross-repository identities without payloads', async () => {
    const mock = mockFetch([response([entry(2), entry(2, 'example/other')])]);
    const result = await github.listBlockedBy('example/synthetic', 3, 'synthetic-token', mock.request);
    expect(result).toEqual({ issues: [
      { repository: 'example/synthetic', number: 2 },
      { repository: 'example/other', number: 2 }
    ], pages: 1 });
    expect(JSON.stringify(result)).not.toContain('SYNTHETIC_PRIVATE_SENTINEL');
  });

  it('follows consecutive pages and rejects duplicate identities', async () => {
    const full = Array.from({ length: 100 }, (_, index) => entry(index + 1));
    const link = `<${pageUrl(2)}>; rel="next"`;
    const good = mockFetch([response(full, { link }), response([entry(101)], { url: pageUrl(2) })]);
    expect((await github.listBlockedBy('example/synthetic', 3, 'synthetic-token', good.request)).issues).toHaveLength(101);
    expect(good.calls).toEqual([pageUrl(1), pageUrl(2)]);
    const duplicate = mockFetch([response(full, { link }), response([entry(1)], { url: pageUrl(2) })]);
    await expect(github.listBlockedBy('example/synthetic', 3, 'synthetic-token', duplicate.request)).rejects.toThrow('INVALID_RESPONSE');
  });

  it('fails closed on missing, untrusted or non-consecutive pagination', async () => {
    const full = Array.from({ length: 100 }, (_, index) => entry(index + 1));
    for (const link of [
      undefined, `<${pageUrl(3)}>; rel="next"`,
      `<https://evil.example/?per_page=100&page=2>; rel="next"`,
      `<${pageUrl(2)}&page=2>; rel="next"`,
      `<${pageUrl(2)}&extra=x>; rel="next"`,
      `<${pageUrl(2)}>; rel="next", <${pageUrl(2)}>; rel="next"`
    ]) {
      const mock = mockFetch([response(full, { link })]);
      await expect(github.listBlockedBy('example/synthetic', 3, 'synthetic-token', mock.request)).rejects.toThrow();
      expect(mock.calls).toHaveLength(1);
    }
  });

  it('rejects malformed entries, PRs and failed requests without disclosing details', async () => {
    const cases = [
      response([{ ...entry(1), repository_url: 'https://evil.example/repos/example/synthetic' }]),
      response([{ ...entry(1), repository_url: 'https://api.github.com/repos/example/..' }]),
      response([{ ...entry(1), pull_request: {} }]),
      response([], { url: 'https://evil.example/' }),
      response({ not: 'an array' }), response([], { status: 403 }),
      response([{ ...entry(1), body: 'x'.repeat(1_100_000) }]),
      new Error('synthetic-token SYNTHETIC_PRIVATE_SENTINEL')
    ];
    for (const value of cases) {
      const mock = mockFetch([value]);
      const error = await github.listBlockedBy('example/synthetic', 3, 'synthetic-token', mock.request)
        .then(() => null, (reason) => reason);
      expect(error).toBeInstanceOf(Error);
      expect(String(error)).not.toContain('synthetic-token');
      expect(String(error)).not.toContain('SYNTHETIC_PRIVATE_SENTINEL');
    }
  });

  it('rejects invalid targets without a request and bounds long pagination', async () => {
    const invalid = mockFetch([]);
    await expect(github.listBlockedBy('example/synthetic', 0, 'synthetic-token', invalid.request)).rejects.toThrow('INVALID_CONFIGURATION');
    await expect(github.listBlockedBy('example/..', 1, 'synthetic-token', invalid.request)).rejects.toThrow('INVALID_CONFIGURATION');
    expect(invalid.calls).toEqual([]);
    const pages = Array.from({ length: 100 }, (_, index) =>
      response([], { url: pageUrl(index + 1), link: `<${pageUrl(index + 2)}>; rel="next"` }));
    const mock = mockFetch(pages);
    await expect(github.listBlockedBy('example/synthetic', 3, 'synthetic-token', mock.request)).rejects.toThrow('PAGE_LIMIT');
    expect(mock.calls).toHaveLength(100);
  });
});
