import { describe, expect, it } from 'vitest';
import { listPullRequestReviews } from '../src/github.mjs';

const endpoint = 'https://api.github.com/repos/example/synthetic/pulls/12/reviews';
/** @param {number} page */
const pageUrl = (page) => `${endpoint}?per_page=100&page=${page}`;
const sha = 'a'.repeat(40);
/** @param {number} id */
const review = (id) => ({
  id, state: 'COMMENTED', commit_id: sha,
  user: { id: 21, login: 'synthetic-reviewer' },
  body: 'SYNTHETIC_PRIVATE_SENTINEL'
});
/** @param {unknown} data @param {number} page @param {string | null} link */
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

describe('bounded pull request review reader', () => {
  it('projects private metadata while omitting review bodies and tokens', async () => {
    const result = await listPullRequestReviews('example/synthetic', 12, 'synthetic-token',
      mock([response([review(1), { ...review(2), state: 'PENDING', commit_id: null, user: null }])]));
    expect(result).toEqual({ reviews: [
      { id: 1, state: 'COMMENTED', commitId: sha, reviewer: { id: 21, login: 'synthetic-reviewer' } },
      { id: 2, state: 'PENDING', commitId: null, reviewer: null }
    ], pages: 1 });
    expect(JSON.stringify(result)).not.toContain('SYNTHETIC_PRIVATE_SENTINEL');
    expect(JSON.stringify(result)).not.toContain('synthetic-token');
  });

  it('reads consecutive pages and rejects duplicate or incomplete results', async () => {
    const first = Array.from({ length: 100 }, (_, index) => review(index + 1));
    const link = `<${pageUrl(2)}>; rel="next"`;
    const result = await listPullRequestReviews('example/synthetic', 12, 'synthetic-token',
      mock([response(first, 1, link), response([review(101)], 2)]));
    expect(result.reviews).toHaveLength(101);
    await expect(listPullRequestReviews('example/synthetic', 12, 'synthetic-token',
      mock([response(first, 1, link), response([review(1)], 2)]))).rejects.toThrow('INVALID_RESPONSE');
    await expect(listPullRequestReviews('example/synthetic', 12, 'synthetic-token',
      mock([response(first)]))).rejects.toThrow('INCOMPLETE_PAGINATION');
  });

  it('reconstructs trusted routes from canonical repository-ID links', async () => {
    const first = Array.from({ length: 100 }, (_, index) => review(index + 1));
    const link = '<https://api.github.com/repositories/123/pulls/12/reviews?per_page=100&page=2>; rel="next"';
    const result = await listPullRequestReviews('example/synthetic', 12, 'synthetic-token',
      mock([response(first, 1, link), response([review(101)], 2)]));
    expect(result.reviews).toHaveLength(101);
  });

  it('rejects invalid entries and untrusted pagination', async () => {
    for (const data of [
      { ...review(1), state: 'UNKNOWN' },
      { ...review(1), commit_id: 'bad' },
      { ...review(1), user: { id: 0, login: 'reviewer' } },
      { ...review(1), user: { id: 1, login: 'bad/name' } }
    ]) {
      await expect(listPullRequestReviews('example/synthetic', 12, 'synthetic-token',
        mock([response([data])]))).rejects.toThrow('INVALID_RESPONSE');
    }
    await expect(listPullRequestReviews('example/synthetic', 12, 'synthetic-token',
      mock([response([], 1, '<https://evil.example/next>; rel="next"')]))).rejects.toThrow('INVALID_PAGINATION');
    for (const link of [
      `<${pageUrl(3)}>; rel="next"`,
      `<${pageUrl(2)}&after=abc>; rel="next"`,
      '<https://api.github.com/repositories/123/pulls/13/reviews?per_page=100&page=2>; rel="next"'
    ]) {
      await expect(listPullRequestReviews('example/synthetic', 12, 'synthetic-token',
        mock([response([], 1, link)]))).rejects.toThrow('INVALID_PAGINATION');
    }
  });
});
