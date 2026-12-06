import { getIssueDetails, listBlockedBy, listSubIssues } from './github.mjs';

/**
 * Collect private observations, not a consistent snapshot or inventory.
 * The caller must independently verify ownership, legacy links and completion.
 * @param {string} repository @param {number} number @param {string} token
 * @param {typeof fetch} request @param {number} maxRequests
 */
export async function observeIssue(repository, number, token, request = globalThis.fetch, maxRequests = 20) {
  if (typeof request !== 'function' || !Number.isSafeInteger(maxRequests) ||
      maxRequests < 4 || maxRequests > 20) throw new Error('INVALID_CONFIGURATION');
  let count = 0;
  let exhausted = false;
  /** @type {typeof fetch} */
  const bounded = async (input, init) => {
    if (count >= maxRequests) {
      exhausted = true;
      throw new Error('REQUEST_LIMIT');
    }
    count++;
    return request(input, init);
  };
  try {
    const detail = await getIssueDetails(repository, number, token, bounded);
    const blockedBy = await listBlockedBy(repository, number, token, bounded);
    const subIssues = await listSubIssues(repository, number, token, bounded);
    const finalDetail = await getIssueDetails(repository, number, token, bounded);
    if (JSON.stringify(detail) !== JSON.stringify(finalDetail)) throw new Error('ISSUE_CHANGED');
    return { detail, blockedBy: blockedBy.issues, subIssues: subIssues.issues };
  } catch (error) {
    if (exhausted) throw new Error('REQUEST_LIMIT', { cause: error });
    throw error;
  }
}
