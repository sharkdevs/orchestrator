import { listIssueIdentities } from './github.mjs';
import { observeIssue } from './issue-observation.mjs';

/**
 * Collect private observations, not a consistent or readiness-verified inventory.
 * @param {string} repository @param {string} token @param {typeof fetch} request
 * @param {number} maxIssues @param {number} maxRequests @param {number} timeoutMs
 */
export async function observeInventory(repository, token, request = globalThis.fetch,
  maxIssues = 100, maxRequests = 500, timeoutMs = 60_000) {
  if (typeof request !== 'function' ||
      !Number.isSafeInteger(maxIssues) || maxIssues < 1 || maxIssues > 100 ||
      !Number.isSafeInteger(maxRequests) || maxRequests < 2 || maxRequests > 500 ||
      !Number.isSafeInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 300_000) {
    throw new Error('INVALID_CONFIGURATION');
  }
  const deadline = globalThis.AbortSignal.timeout(timeoutMs);
  let count = 0;
  let exhausted = false;
  /** @type {typeof fetch} */
  const bounded = async (input, init) => {
    if (deadline.aborted) throw new Error('INVENTORY_DEADLINE');
    if (count >= maxRequests) {
      exhausted = true;
      throw new Error('INVENTORY_REQUEST_LIMIT');
    }
    count++;
    const signals = [deadline];
    if (init?.signal) signals.push(init.signal);
    return request(input, { ...init, signal: globalThis.AbortSignal.any(signals) });
  };
  try {
    const initial = await listIssueIdentities(repository, token, bounded);
    if (initial.issues.length > maxIssues) throw new Error('ISSUE_LIMIT');
    /** @type {Array<Awaited<ReturnType<typeof observeIssue>>>} */
    const observations = [];
    for (const identity of initial.issues) {
      const observed = await observeIssue(repository, identity.number, token, bounded);
      if (observed.detail.state !== identity.state) throw new Error('INVENTORY_CHANGED');
      observations.push(observed);
    }
    const final = await listIssueIdentities(repository, token, bounded);
    const byNumber = (/** @type {{number: number}[]} */ entries) =>
      [...entries].sort((a, b) => a.number - b.number);
    if (JSON.stringify(byNumber(initial.issues)) !== JSON.stringify(byNumber(final.issues))) {
      throw new Error('INVENTORY_CHANGED');
    }
    if (deadline.aborted) throw new Error('INVENTORY_DEADLINE');
    return { observations };
  } catch (error) {
    if (deadline.aborted) throw new Error('INVENTORY_DEADLINE', { cause: error });
    if (exhausted) throw new Error('INVENTORY_REQUEST_LIMIT', { cause: error });
    throw error;
  }
}
