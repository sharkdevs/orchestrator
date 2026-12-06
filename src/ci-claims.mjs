/** @returns {never} */
function invalid() {
  throw new Error('INVALID_CI_INPUT');
}

/** @param {unknown} value @param {string[]} keys @returns {Record<string, unknown>} */
function record(value, keys) {
  if (!value || typeof value !== 'object' || Object.getPrototypeOf(value) !== Object.prototype ||
      Object.getOwnPropertySymbols(value).length) invalid();
  const descriptors = Object.getOwnPropertyDescriptors(value);
  if (Object.keys(descriptors).length !== keys.length ||
      keys.some((key) => !descriptors[key]?.enumerable || !Object.hasOwn(descriptors[key], 'value'))) invalid();
  return Object.fromEntries(keys.map((key) => [key, descriptors[key].value]));
}

/** @param {unknown} value @param {number} limit @returns {unknown[]} */
function list(value, limit) {
  if (!Array.isArray(value) || Object.getPrototypeOf(value) !== Array.prototype ||
      value.length > limit || Object.getOwnPropertySymbols(value).length) invalid();
  const descriptors = Object.getOwnPropertyDescriptors(value);
  if (Object.keys(descriptors).length !== value.length + 1) invalid();
  return Array.from({ length: value.length }, (_, index) => {
    const descriptor = descriptors[index];
    if (!descriptor?.enumerable || !Object.hasOwn(descriptor, 'value')) invalid();
    return descriptor.value;
  });
}

/** @param {unknown} value @returns {value is number} */
function positive(value) {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0;
}

/** @param {unknown} value @returns {value is string} */
function revision(value) {
  return typeof value === 'string' && /^[a-f0-9]{40}$/i.test(value);
}

/** @param {unknown} value @returns {value is string} */
function name(value) {
  return typeof value === 'string' && value.length > 0 && value.length <= 200;
}

/** @param {unknown} status @param {unknown} conclusion */
function validResult(status, conclusion) {
  return typeof status === 'string' &&
    ['queued', 'in_progress', 'completed', 'waiting', 'requested', 'pending'].includes(status) &&
    (conclusion === null || (typeof conclusion === 'string' &&
      ['action_required', 'cancelled', 'failure', 'neutral', 'skipped', 'stale',
        'startup_failure', 'success', 'timed_out'].includes(conclusion))) &&
    ((status === 'completed') === (conclusion !== null));
}

/**
 * Compare supplied claims only. A complete result is not authenticated CI
 * evidence, a PR/base linkage proof, readiness, or authorization to act.
 * Only pass freshly parsed JSON data, never proxies or other executable objects.
 * @param {unknown} value @returns {{complete: boolean, blockers: string[]}}
 */
export function evaluateCiClaims(value) {
  const input = record(value, ['expected', 'run', 'jobs', 'complete']);
  const expected = record(input.expected, ['workflowId', 'runId', 'attempt', 'event', 'revision', 'requiredJobs']);
  const run = record(input.run, ['id', 'workflowId', 'attempt', 'event', 'headSha', 'status', 'conclusion']);
  const required = list(expected.requiredJobs, 100);
  const jobs = list(input.jobs, 1000);
  if (!positive(expected.workflowId) || !positive(expected.runId) || !positive(expected.attempt) ||
      typeof expected.event !== 'string' ||
      !/^[a-z0-9_]{1,50}$/.test(expected.event) || !revision(expected.revision) ||
      !required.length || !required.every(name) || new Set(required).size !== required.length ||
      !positive(run.id) || !positive(run.workflowId) || !positive(run.attempt) ||
      typeof run.event !== 'string' || !/^[a-z0-9_]{1,50}$/.test(run.event) ||
      !revision(run.headSha) || !validResult(run.status, run.conclusion) ||
      typeof input.complete !== 'boolean') invalid();

  const ids = new Set();
  const seen = new Set();
  let duplicate = false;
  let mismatched = false;
  let unsuccessful = false;
  for (const raw of jobs) {
    const job = record(raw, ['id', 'runId', 'attempt', 'headSha', 'name', 'status', 'conclusion']);
    if (!positive(job.id) || !positive(job.runId) || !positive(job.attempt) || !name(job.name) ||
        !revision(job.headSha) || !validResult(job.status, job.conclusion)) invalid();
    if (ids.has(job.id)) duplicate = true;
    ids.add(job.id);
    if (job.runId !== run.id || job.attempt !== run.attempt ||
        job.headSha.toLowerCase() !== run.headSha.toLowerCase()) mismatched = true;
    if (!required.includes(job.name)) continue;
    if (seen.has(job.name)) duplicate = true;
    seen.add(job.name);
    if (job.status !== 'completed' || job.conclusion !== 'success') unsuccessful = true;
  }
  const blockers = [];
  if (!input.complete) blockers.push('incomplete-jobs');
  if (run.workflowId !== expected.workflowId || run.id !== expected.runId ||
      run.attempt !== expected.attempt || run.event !== expected.event ||
      run.headSha.toLowerCase() !== expected.revision.toLowerCase()) blockers.push('run-binding-mismatch');
  if (run.status !== 'completed' || run.conclusion !== 'success') blockers.push('run-unsuccessful');
  if (required.some((job) => !seen.has(job))) blockers.push('missing-job');
  if (duplicate) blockers.push('duplicate-job');
  if (mismatched) blockers.push('job-binding-mismatch');
  if (unsuccessful) blockers.push('job-unsuccessful');
  return { complete: blockers.length === 0, blockers };
}
