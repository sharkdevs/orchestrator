import { serializeContract } from './contract.mjs';

/**
 * @typedef {{
 *   schemaVersion: number, issueNumber: number, scopeDigest: string, ownerId: string,
 *   attemptId: string, controllerRevision: string, stage: string, attempts: number,
 *   repairs: number, resources: {paths: string[], semantic: string[]},
 *   intent: null | {id: string, operation: string, status: string}
 * }} State
 */

/** @param {unknown} value @returns {State} */
function copyState(value) {
  try {
    return JSON.parse(serializeContract('state', value));
  } catch {
    throw new Error('INVALID_INTENT_TRANSITION');
  }
}

/**
 * Pure record manipulation only; callers must durably persist every transition
 * using authenticated concurrency control before performing remote actions.
 * @param {unknown} state @param {string} id @param {string} operation @returns {State}
 */
export function prepareIntent(state, id, operation) {
  const next = copyState(state);
  if (next.intent !== null) throw new Error('INVALID_INTENT_TRANSITION');
  next.intent = { id, operation, status: 'prepared' };
  return copyState(next);
}

/** @param {unknown} state @param {string} id @returns {State} */
export function markIntentUnknown(state, id) {
  const next = copyState(state);
  if (!next.intent || next.intent.id !== id || next.intent.status !== 'prepared') {
    throw new Error('INVALID_INTENT_TRANSITION');
  }
  next.intent.status = 'unknown';
  return next;
}

/**
 * The caller must independently authenticate the matching remote postcondition.
 * This helper cannot verify it or authorize continuation.
 * @param {unknown} state @param {string} id @returns {State}
 */
export function confirmIntent(state, id) {
  const next = copyState(state);
  if (!next.intent || next.intent.id !== id || next.intent.status !== 'unknown') {
    throw new Error('INVALID_INTENT_TRANSITION');
  }
  next.intent.status = 'confirmed';
  return next;
}
