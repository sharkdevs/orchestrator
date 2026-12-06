import { describe, expect, it } from 'vitest';
import { observeIssue } from '../src/issue-observation.mjs';

const base = 'https://api.github.com/repos/example/synthetic/issues/1';
const detail = {
  number: 1, title: 'Synthetic issue', body: '## Dependencies\n- None',
  state: 'open', state_reason: null, updated_at: '2026-01-02T03:04:05Z',
  assignees: [{ id: 21, login: 'synthetic-user' }]
};
const blocked = { number: 2, repository_url: 'https://api.github.com/repos/example/synthetic' };
const child = { number: 3, repository_url: 'https://api.github.com/repos/other/synthetic' };

/** @param {{changed?: boolean, partial?: boolean, paginated?: boolean}} [options] */
function fixture(options = {}) {
  /** @type {string[]} */
  const calls = [];
  /** @type {typeof fetch} */
  const request = async (input) => {
    const url = String(input);
    calls.push(url);
    let payload;
    if (url === base) {
      payload = options.changed && calls.length > 1 ? { ...detail, title: 'Changed' } : detail;
    } else if (url === `${base}/dependencies/blocked_by?per_page=100&page=1` ||
               url === `${base}/dependencies/blocked_by?per_page=100&page=2`) {
      payload = [blocked];
      if (url.endsWith('page=2')) payload = [{ ...blocked, number: 4 }];
    } else if (url === `${base}/sub_issues?per_page=100&page=1`) {
      payload = options.partial ? Array.from({ length: 100 }, (_, i) => ({ ...child, number: i + 1 })) : [child];
    } else {
      throw new Error('unexpected request');
    }
    const headers = { 'content-type': 'application/json' };
    if (options.paginated && url === `${base}/dependencies/blocked_by?per_page=100&page=1`) {
      Object.assign(headers, { link: `<${base}/dependencies/blocked_by?per_page=100&page=2>; rel="next"` });
    }
    const result = new globalThis.Response(JSON.stringify(payload), { headers });
    Object.defineProperty(result, 'url', { value: url });
    return result;
  };
  return { request, calls };
}

describe('single issue observation', () => {
  it('combines private detail and native references without inferring completion or ownership', async () => {
    const { request, calls } = fixture();
    const result = await observeIssue('example/synthetic', 1, 'synthetic-token', request);
    expect(result).toEqual({
      detail: { number: 1, title: detail.title, body: detail.body, state: 'open',
        stateReason: null, updatedAt: detail.updated_at, assignees: detail.assignees },
      blockedBy: [{ repository: 'example/synthetic', number: 2 }],
      subIssues: [{ repository: 'other/synthetic', number: 3 }]
    });
    expect(calls).toHaveLength(4);
    expect(JSON.stringify(result)).not.toContain('synthetic-token');
    expect(result).not.toHaveProperty('complete');
    expect(result).not.toHaveProperty('ownership');
  });

  it('fails without a partial result when issue details change during reads', async () => {
    await expect(observeIssue('example/synthetic', 1, 'synthetic-token',
      fixture({ changed: true }).request)).rejects.toThrow('ISSUE_CHANGED');
  });

  it('propagates incomplete relationship reads and enforces a request budget', async () => {
    await expect(observeIssue('example/synthetic', 1, 'synthetic-token',
      fixture({ partial: true }).request)).rejects.toThrow('INCOMPLETE_PAGINATION');
    const { request, calls } = fixture();
    await expect(observeIssue('example/synthetic', 1, 'synthetic-token', request, 3))
      .rejects.toThrow('INVALID_CONFIGURATION');
    await expect(observeIssue('example/synthetic', 1, 'synthetic-token', request, 21))
      .rejects.toThrow('INVALID_CONFIGURATION');
    for (const { repository, number, token } of [
      { repository: 'invalid', number: 1, token: 'synthetic-token' },
      { repository: 'example/synthetic', number: 0, token: 'synthetic-token' },
      { repository: 'example/synthetic', number: 1, token: '' }
    ]) {
      await expect(observeIssue(repository, number, token, request)).rejects.toThrow('INVALID_CONFIGURATION');
    }
    expect(calls).toHaveLength(0);
    const paginated = fixture({ paginated: true });
    await expect(observeIssue('example/synthetic', 1, 'synthetic-token', paginated.request, 4))
      .rejects.toMatchObject({ message: 'REQUEST_LIMIT', cause: expect.objectContaining({ message: 'REQUEST_FAILED' }) });
    expect(paginated.calls).toHaveLength(4);
  });

  it('sanitizes a relationship request failure without exposing private error text', async () => {
    const original = fixture();
    let count = 0;
    /** @type {typeof fetch} */
    const request = async (input, init) => {
      count++;
      if (count === 2) throw new Error('synthetic-token SYNTHETIC_PRIVATE_SENTINEL');
      return original.request(input, init);
    };
    await expect(observeIssue('example/synthetic', 1, 'synthetic-token', request))
      .rejects.toThrow(/^REQUEST_FAILED$/);
    expect(count).toBe(2);
  });
});
