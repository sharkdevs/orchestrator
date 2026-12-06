import { describe, expect, it } from 'vitest';
import { observeInventory } from '../src/inventory-observation.mjs';

const base = 'https://api.github.com/repos/example/synthetic/issues';
const list = `${base}?state=all&per_page=100&sort=created&direction=asc&page=1`;
const detail = {
  number: 1, title: 'Synthetic issue', body: '## Dependencies\n- None',
  state: 'open', state_reason: null, updated_at: '2026-01-02T03:04:05Z', assignees: []
};

/** @param {{changedInventory?: boolean, changedIssue?: boolean, tooMany?: boolean, empty?: boolean}} [options] */
function fixture(options = {}) {
  /** @type {string[]} */
  const calls = [];
  let listReads = 0;
  /** @type {typeof fetch} */
  const request = async (input) => {
    const url = String(input);
    calls.push(url);
    let payload;
    if (url === list) {
      listReads++;
      payload = options.empty ? [] : options.tooMany
        ? [{ number: 1, state: 'open' }, { number: 2, state: 'open' }]
        : [{ number: 1, state: options.changedInventory && listReads === 2 ? 'closed' : 'open' }];
    } else if (url === `${base}/1`) {
      payload = { ...detail, state: options.changedIssue ? 'closed' : 'open' };
    } else if (url === `${base}/1/dependencies/blocked_by?per_page=100&page=1` ||
               url === `${base}/1/sub_issues?per_page=100&page=1`) {
      payload = [];
    } else {
      throw new Error('unexpected request');
    }
    const result = new globalThis.Response(JSON.stringify(payload), { headers: { 'content-type': 'application/json' } });
    Object.defineProperty(result, 'url', { value: url });
    return result;
  };
  return { request, calls };
}

describe('bounded inventory observations', () => {
  it('collects observations without asserting an inventory is ready or complete', async () => {
    const { request, calls } = fixture();
    const result = await observeInventory('example/synthetic', 'synthetic-token', request);
    expect(result).toEqual({ observations: [{
      detail: { number: 1, title: detail.title, body: detail.body, state: 'open',
        stateReason: null, updatedAt: detail.updated_at, assignees: [] },
      blockedBy: [], subIssues: []
    }] });
    expect(calls).toHaveLength(6);
    expect(result).not.toHaveProperty('complete');
    expect(JSON.stringify(result)).not.toContain('synthetic-token');
  });

  it('rejects changed identities and differing issue state', async () => {
    for (const options of [{ changedInventory: true }, { changedIssue: true }]) {
      await expect(observeInventory('example/synthetic', 'synthetic-token', fixture(options).request))
        .rejects.toThrow('INVENTORY_CHANGED');
    }
  });

  it('enforces issue and total request limits without returning partial results', async () => {
    const large = fixture({ tooMany: true });
    await expect(observeInventory('example/synthetic', 'synthetic-token', large.request, 1))
      .rejects.toThrow('ISSUE_LIMIT');
    expect(large.calls).toHaveLength(1);
    const limited = fixture();
    await expect(observeInventory('example/synthetic', 'synthetic-token', limited.request, 100, 5))
      .rejects.toThrow('INVENTORY_REQUEST_LIMIT');
    expect(limited.calls).toHaveLength(5);
    const nested = fixture();
    await expect(observeInventory('example/synthetic', 'synthetic-token', nested.request, 100, 2))
      .rejects.toMatchObject({ message: 'INVENTORY_REQUEST_LIMIT',
        cause: expect.objectContaining({ message: 'REQUEST_FAILED' }) });
    expect(nested.calls).toHaveLength(2);
  });

  it('re-reads even an empty inventory and surfaces a failed intermediate request', async () => {
    const empty = fixture({ empty: true });
    expect(await observeInventory('example/synthetic', 'synthetic-token', empty.request)).toEqual({ observations: [] });
    expect(empty.calls).toHaveLength(2);
    const underlying = fixture();
    let count = 0;
    /** @type {typeof fetch} */
    const request = async (input, init) => {
      count++;
      if (count === 3) throw new Error('synthetic-token SYNTHETIC_PRIVATE_SENTINEL');
      return underlying.request(input, init);
    };
    await expect(observeInventory('example/synthetic', 'synthetic-token', request))
      .rejects.toThrow(/^REQUEST_FAILED$/);
    expect(count).toBe(3);
  });

  it('enforces its deadline through the request signal', async () => {
    /** @type {typeof fetch} */
    const request = async (_input, init) => new Promise((_resolve, reject) => {
      if (init?.signal?.aborted) reject(new Error('aborted'));
      else init?.signal?.addEventListener('abort', () => reject(new Error('aborted')), { once: true });
    });
    await expect(observeInventory('example/synthetic', 'synthetic-token', request, 100, 500, 5))
      .rejects.toThrow('INVENTORY_DEADLINE');
  });

  it('rejects invalid limits before making requests', async () => {
    const { request, calls } = fixture();
    for (const { issues, requests, timeout } of [
      { issues: 0, requests: 500, timeout: 100 }, { issues: 101, requests: 500, timeout: 100 },
      { issues: 100, requests: 1, timeout: 100 }, { issues: 100, requests: 501, timeout: 100 },
      { issues: 100, requests: 500, timeout: 0 }, { issues: 100, requests: 500, timeout: 300_001 }
    ]) {
      await expect(observeInventory('example/synthetic', 'synthetic-token', request, issues, requests, timeout))
        .rejects.toThrow('INVALID_CONFIGURATION');
    }
    expect(calls).toHaveLength(0);
  });
});
