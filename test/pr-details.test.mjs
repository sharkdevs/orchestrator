import { describe, expect, it } from 'vitest';
import { getPullRequestDetails } from '../src/github.mjs';

const url = 'https://api.github.com/repos/example/synthetic/pulls/12';
const sha = 'a'.repeat(40);
const detail = {
  number: 12, state: 'open', draft: true, merged_at: null,
  head: { ref: 'branch', sha, repo: { full_name: 'example/fork' } },
  base: { ref: 'main', sha, repo: { full_name: 'example/synthetic' } },
  title: 'SYNTHETIC_PRIVATE_SENTINEL'
};

/** @param {unknown} data @param {string} [responseUrl] */
function mock(data, responseUrl = url) {
  /** @type {typeof fetch} */
  return async () => {
    const response = new globalThis.Response(JSON.stringify(data), {
      headers: { 'content-type': 'application/json' }
    });
    Object.defineProperty(response, 'url', { value: responseUrl });
    return response;
  };
}

describe('bounded pull request metadata reader', () => {
  it('projects private revision metadata without unrelated payload', async () => {
    const result = await getPullRequestDetails('example/synthetic', 12, 'synthetic-token', mock(detail));
    expect(result).toEqual({
      number: 12, state: 'open', draft: true, merged: false,
      head: { ref: 'branch', sha, repository: 'example/fork' },
      base: { ref: 'main', sha, repository: 'example/synthetic' }
    });
    expect(JSON.stringify(result)).not.toContain('SYNTHETIC_PRIVATE_SENTINEL');
    expect(JSON.stringify(result)).not.toContain('synthetic-token');
  });

  it('preserves a closed merged PR and rejects inconsistent or malformed metadata', async () => {
    expect(await getPullRequestDetails('example/synthetic', 12, 'synthetic-token',
      mock({ ...detail, state: 'closed', merged_at: '2026-01-02T03:04:05Z' })))
      .toMatchObject({ state: 'closed', merged: true });
    expect(await getPullRequestDetails('example/synthetic', 12, 'synthetic-token',
      mock({ ...detail, head: { ...detail.head, ref: 'branch+é', repo: null } })))
      .toMatchObject({ head: { ref: 'branch+é', repository: null } });
    for (const data of [
      { ...detail, number: 13 },
      { ...detail, merged_at: '2026-01-02T03:04:05Z' },
      { ...detail, state: 'closed', merged_at: 'bad' },
      { ...detail, draft: null },
      { ...detail, head: { ...detail.head, sha: 'bad' } },
      { ...detail, head: { ...detail.head, ref: '../branch' } },
      { ...detail, base: { ...detail.base, repo: null } },
      { ...detail, base: { ...detail.base, repo: { full_name: 'example/other' } } }
    ]) {
      await expect(getPullRequestDetails('example/synthetic', 12, 'synthetic-token', mock(data)))
        .rejects.toThrow('INVALID_RESPONSE');
    }
  });

  it('uses the pinned route and sanitizes errors without making invalid requests', async () => {
    /** @type {Array<{url: string, init?: RequestInit}>} */
    const calls = [];
    /** @type {typeof fetch} */
    const request = async (input, init) => {
      calls.push({ url: String(input), init });
      return mock(detail)();
    };
    await getPullRequestDetails('example/synthetic', 12, 'synthetic-token', request);
    expect(calls[0].url).toBe(url);
    expect(calls[0].init?.redirect).toBe('error');
    await expect(getPullRequestDetails('example/synthetic', 0, 'synthetic-token', request))
      .rejects.toThrow('INVALID_CONFIGURATION');
    expect(calls).toHaveLength(1);
    await expect(getPullRequestDetails('example/synthetic', 12, 'synthetic-token',
      mock(detail, 'https://evil.example/'))).rejects.toThrow('INVALID_RESPONSE');
    /** @type {typeof fetch} */
    const failed = async () => { throw new Error('synthetic-token SYNTHETIC_PRIVATE_SENTINEL'); };
    await expect(getPullRequestDetails('example/synthetic', 12, 'synthetic-token', failed))
      .rejects.toThrow(/^REQUEST_FAILED$/);
  });
});
