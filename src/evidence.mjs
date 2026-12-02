import { assertContract } from './contract.mjs';

/**
 * @typedef {{issueNumber: number, scopeDigest: string, head: string, directBase: string,
 *   ultimateBase: string, policyDigest: string, dependencies: Array<{issueNumber: number, revision: string}>}} Binding
 * @typedef {{id: string, kind: string, outcome: string, binding: Binding}} Evidence
 */

const REQUIRED = ['ci', 'plan-critique', 'implementation-critique', 'verification-critique', 'review'];

/** @param {Binding} binding */
function bindingKey(binding) {
  return JSON.stringify([
    binding.issueNumber, binding.scopeDigest, binding.head, binding.directBase,
    binding.ultimateBase, binding.policyDigest,
    [...binding.dependencies].sort((a, b) => a.issueNumber - b.issueNumber)
      .map(({ issueNumber, revision }) => [issueNumber, revision])
  ]);
}

/**
 * Compare synthetic claims only. A complete result is not authenticated
 * evidence, readiness, or authorization to perform any action.
 * Accepts already-parsed plain data; callers must separately bound and validate
 * their serialization boundary, including duplicate-key policy.
 * @param {unknown} value @returns {{complete: boolean, blockers: string[]}}
 */
export function evaluateEvidence(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value) ||
      Object.getPrototypeOf(value) !== Object.prototype || Object.getOwnPropertySymbols(value).length) {
    throw new Error('Invalid evidence input');
  }
  const descriptors = Object.getOwnPropertyDescriptors(value);
  if (Object.keys(descriptors).length !== 2 ||
      !descriptors.binding?.enumerable || !Object.hasOwn(descriptors.binding, 'value') ||
      !descriptors.evidence?.enumerable || !Object.hasOwn(descriptors.evidence, 'value')) {
    throw new Error('Invalid evidence input');
  }
  const binding = /** @type {Binding} */ (descriptors.binding.value);
  const entries = descriptors.evidence.value;
  if (!Array.isArray(entries) || Object.getPrototypeOf(entries) !== Array.prototype ||
      entries.length > 100 || Object.getOwnPropertySymbols(entries).length) throw new Error('Invalid evidence input');
  const arrayDescriptors = Object.getOwnPropertyDescriptors(entries);
  if (Object.keys(arrayDescriptors).length !== entries.length + 1 ||
      entries.length !== Object.keys(arrayDescriptors).filter((key) =>
        /^(0|[1-9]\d*)$/.test(key) && Number(key) < entries.length &&
        arrayDescriptors[key].enumerable && Object.hasOwn(arrayDescriptors[key], 'value')).length) {
    throw new Error('Invalid evidence input');
  }
  const records = /** @type {Evidence[]} */ (entries);
  try {
    assertContract('evidence', {
      schemaVersion: 1, id: 'binding-check', kind: 'ci', producer: 'trusted-ci',
      sourceId: 1, outcome: 'pending', binding
    });
    for (const entry of records) assertContract('evidence', entry);
  } catch {
    throw new Error('Invalid evidence input');
  }

  const expected = bindingKey(binding);
  const kinds = new Set();
  const ids = new Set();
  let duplicate = false;
  let stale = false;
  let unsuccessful = false;
  for (const entry of records) {
    if (kinds.has(entry.kind) || ids.has(entry.id)) duplicate = true;
    kinds.add(entry.kind);
    ids.add(entry.id);
    if (bindingKey(entry.binding) !== expected) stale = true;
    if (entry.outcome !== 'success') unsuccessful = true;
  }
  const blockers = [];
  if (REQUIRED.some((kind) => !kinds.has(kind))) blockers.push('missing-evidence');
  if (duplicate) blockers.push('duplicate-evidence');
  if (stale) blockers.push('stale-evidence');
  if (unsuccessful) blockers.push('unsuccessful-evidence');
  return { complete: blockers.length === 0, blockers };
}
