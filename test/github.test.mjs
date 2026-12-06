import { describe, expect, it } from 'vitest';
import { getIssueDetails, listIssueIdentities } from '../src/github.mjs';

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
    expect(mock.calls[0].init).not.toHaveProperty('body');
    expect(mock.calls[0].init.headers).not.toHaveProperty('content-type');
  });

  describe('bounded issue detail reader', () => {
    const url = `${endpoint}/17`;
    const detail = {
      number: 17,
      title: 'Synthetic issue',
      body: '## Dependencies\n- None',
      state: 'open',
      state_reason: null,
      updated_at: '2026-01-02T03:04:05Z',
      assignees: [{ id: 21, login: 'synthetic-user' }],
      private_field: 'SYNTHETIC_PRIVATE_SENTINEL'
    };

    it('projects bounded details without unrelated fields or credentials', async () => {
      const mock = mockFetch([response(detail, { url })]);
      const result = await getIssueDetails('example/synthetic', 17, 'synthetic-token', mock.request);
      expect(result).toEqual({
        number: 17, title: detail.title, body: detail.body, state: 'open',
        stateReason: null, updatedAt: detail.updated_at,
        assignees: [{ id: 21, login: 'synthetic-user' }]
      });
      expect(mock.calls[0].url).toBe(url);
      expect(mock.calls[0].init.redirect).toBe('error');
      expect(JSON.stringify(result)).not.toContain('SYNTHETIC_PRIVATE_SENTINEL');
      expect(JSON.stringify(result)).not.toContain('synthetic-token');
    });

    it('preserves missing issue bodies as unknown and closed-not-planned state', async () => {
      const mock = mockFetch([response({
        ...detail, body: null, state: 'closed', state_reason: 'not_planned', assignees: []
      }, { url })]);
      expect(await getIssueDetails('example/synthetic', 17, 'synthetic-token', mock.request))
        .toMatchObject({ body: null, state: 'closed', stateReason: 'not_planned', assignees: [] });
    });

    it('preserves the documented duplicate state reason', async () => {
      const mock = mockFetch([response({
        ...detail, state: 'closed', state_reason: 'duplicate'
      }, { url })]);
      expect(await getIssueDetails('example/synthetic', 17, 'synthetic-token', mock.request))
        .toMatchObject({ state: 'closed', stateReason: 'duplicate' });
    });

    it('rejects mismatched identities, pull requests and malformed metadata', async () => {
      for (const data of [
        { ...detail, number: 18 },
        { ...detail, pull_request: {} },
        { ...detail, body: 'x'.repeat(65537) },
        { ...detail, title: 'x'.repeat(513) },
        { ...detail, state_reason: 'unknown' },
        { ...detail, updated_at: 'not-a-date' },
        { ...detail, updated_at: '2026-02-30T03:04:05Z' },
        { ...detail, assignees: [{ id: 21, login: 'synthetic-user' }, { id: 21, login: 'other' }] },
        { ...detail, assignees: null }
      ]) {
        const mock = mockFetch([response(data, { url })]);
        await expect(getIssueDetails('example/synthetic', 17, 'synthetic-token', mock.request))
          .rejects.toThrow('INVALID_RESPONSE');
      }
    });

    it('sanitizes network failures and rejects invalid targets before requests', async () => {
      const failed = mockFetch([new Error('synthetic-token SYNTHETIC_PRIVATE_SENTINEL')]);
      await expect(getIssueDetails('example/synthetic', 17, 'synthetic-token', failed.request))
        .rejects.toThrow('REQUEST_FAILED');
      const mock = mockFetch([]);
      for (const number of [0, -1, 1.5, Number.MAX_SAFE_INTEGER + 1]) {
        await expect(getIssueDetails('example/synthetic', number, 'synthetic-token', mock.request))
          .rejects.toThrow('INVALID_CONFIGURATION');
      }
      expect(mock.calls).toHaveLength(0);
    });

    it('fails closed on HTTP errors, rate limits and mismatched response routes', async () => {
      for (const [result, expected] of [
        [response(detail, { url, status: 403 }), 'HTTP_ERROR'],
        [response(detail, { url, status: 429 }), 'RATE_LIMITED'],
        [response(detail, { url: 'https://evil.example/' }), 'INVALID_RESPONSE'],
        [response({ ...detail, private_field: 'x'.repeat(1_100_000) }, { url }), 'RESPONSE_LIMIT']
      ]) {
        const mock = mockFetch([/** @type {Response} */ (result)]);
        await expect(getIssueDetails('example/synthetic', 17, 'synthetic-token', mock.request))
          .rejects.toThrow(/** @type {string} */ (expected));
      }
    });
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
