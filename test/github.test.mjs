import { describe, expect, it } from 'vitest';
import { listIssueIdentities } from '../src/github.mjs';

const endpoint = 'https://api.github.com/repos/example/synthetic/issues';
/** @param {number} page */
const pageUrl = (page) => `${endpoint}?state=all&per_page=100&sort=created&direction=asc&page=${page}`;
/** @param {number} number */
const item = (number) => ({ number, state: 'open', body: 'SYNTHETIC_PRIVATE_SENTINEL' });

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
  /** @type {Array<{url: string, init: RequestInit}>} */
  const calls = [];
  /** @type {typeof fetch} */
  const request = async (input, init) => {
    calls.push({ url: String(input), init: init ?? {} });
    const result = responses.shift();
    if (result instanceof Error) throw result;
    if (!result) throw new Error('unexpected request');
    return result;
  };
  return { request, calls };
}

describe('bounded issue identity reader', () => {
  it('projects synthetic issue identities without exposing payload or credentials', async () => {
    const mock = mockFetch([response([item(1), { ...item(2), pull_request: {} }])]);
    const result = await listIssueIdentities('example/synthetic', 'synthetic-token', mock.request);
    expect(result).toEqual({ issues: [{ number: 1, state: 'open' }], pages: 1 });
    expect(JSON.stringify(result)).not.toContain('SYNTHETIC_PRIVATE_SENTINEL');
    expect(JSON.stringify(result)).not.toContain('synthetic-token');
    expect(mock.calls[0].url).toBe(pageUrl(1));
    expect(mock.calls[0].init.redirect).toBe('error');
  });

  it('follows consecutive same-route next pages and rejects duplicate identities', async () => {
    const link = `<${pageUrl(2)}>; rel="next"`;
    const first = Array.from({ length: 100 }, (_, index) => item(index + 1));
    const mock = mockFetch([response(first, { link }), response([item(101)], { url: pageUrl(2) })]);
    expect((await listIssueIdentities('example/synthetic', 'synthetic-token', mock.request)).issues).toHaveLength(101);
    const duplicate = mockFetch([response(first, { link }), response([item(1)], { url: pageUrl(2) })]);
    await expect(listIssueIdentities('example/synthetic', 'synthetic-token', duplicate.request)).rejects.toThrow('INVALID_RESPONSE');
  });

  it('reconstructs trusted repository requests from canonical cursor links', async () => {
    const first = Array.from({ length: 100 }, (_, index) => item(index + 1));
    const link = '<https://api.github.com/repositories/123/issues?state=all&per_page=100&sort=created&direction=asc&page=2&after=YWJj%3D>; rel="next"';
    const expected = `${pageUrl(2)}&after=YWJj%3D`;
    const mock = mockFetch([response(first, { link }), response([item(101)], { url: expected })]);
    expect((await listIssueIdentities('example/synthetic', 'synthetic-token', mock.request)).issues).toHaveLength(101);
    expect(mock.calls[1].url).toBe(expected);
  });

  it('fails closed on full pages without next links and untrusted or skipped pagination', async () => {
    const full = Array.from({ length: 100 }, (_, index) => item(index + 1));
    for (const link of [
      undefined,
      `<${pageUrl(3)}>; rel="next"`,
      `<https://evil.example/repos/example/synthetic/issues?state=all&per_page=100&sort=created&direction=asc&page=2>; rel="next"`,
      `<${pageUrl(2)}&state=open>; rel="next"`,
      `<${pageUrl(2)}&before=YWJj>; rel="next"`,
      `<${pageUrl(2)}&after=YWJj&after=ZGVm>; rel="next"`,
      `<${pageUrl(2)}&after=bad%20cursor>; rel="next"`,
      `<${pageUrl(2)}&unexpected=value>; rel="next"`,
      `<${pageUrl(2)}>; rel="next", <${pageUrl(2)}>; rel="next"`,
      'malformed'
    ]) {
      const mock = mockFetch([response(full, { link })]);
      await expect(listIssueIdentities('example/synthetic', 'synthetic-token', mock.request)).rejects.toThrow();
      expect(mock.calls).toHaveLength(1);
    }
  });

  it('rejects invalid data, redirects, failures and oversized response streams with sanitized errors', async () => {
    const cases = [
      response([{ ...item(1), state: 'invalid' }]),
      response([item(1)], { url: 'https://evil.example/' }),
      response({ not: 'an array' }),
      response([item(1)], { status: 403 }),
      response([{ ...item(1), body: 'x'.repeat(1_100_000) }]),
      new Error('synthetic-token SYNTHETIC_PRIVATE_SENTINEL')
    ];
    for (const entry of cases) {
      const mock = mockFetch([entry]);
      const error = await listIssueIdentities('example/synthetic', 'synthetic-token', mock.request)
        .then(() => null, (reason) => reason);
      expect(error).toBeInstanceOf(Error);
      expect(String(error)).not.toContain('synthetic-token');
      expect(String(error)).not.toContain('SYNTHETIC_PRIVATE_SENTINEL');
    }
  });

  it('rejects invalid repository identities before making a request', async () => {
    const mock = mockFetch([]);
    for (const name of ['../synthetic', 'example/..', 'example/repo/extra', 'example/synthetic?x=1']) {
      await expect(listIssueIdentities(name, 'synthetic-token', mock.request)).rejects.toThrow('INVALID_CONFIGURATION');
    }
    expect(mock.calls).toHaveLength(0);
  });
});
