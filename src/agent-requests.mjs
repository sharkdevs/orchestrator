/** @param {string} repository @param {number} number */
function validateTarget(repository, number) {
  if (typeof repository !== 'string' ||
      !/^[a-z0-9][a-z0-9-]{0,38}\/[a-z0-9_][a-z0-9_.-]{0,99}$/i.test(repository) ||
      !Number.isSafeInteger(number) || number <= 0) {
    throw new Error('Invalid request parameters');
  }
}

/** @param {string} version */
function headers(version) {
  return {
    accept: 'application/vnd.github+json',
    'content-type': 'application/json',
    'x-github-api-version': version
  };
}

/** @param {string} ref */
function validBranch(ref) {
  if (typeof ref !== 'string' || ref.length === 0 || ref.length > 1024 ||
      new globalThis.TextEncoder().encode(ref).length > 1024) return false;
  for (const char of ref) {
    const code = char.codePointAt(0);
    if (code === undefined || code <= 32 || code === 127 ||
        (code >= 0xd800 && code <= 0xdfff)) return false;
  }
  return ref !== '@' && !ref.startsWith('-') && !ref.endsWith('.') &&
    !ref.includes('..') && !ref.includes('@{') && !/[~^:?*[\\]/.test(ref) &&
    ref.split('/').every((part) => part && !part.startsWith('.') && !part.endsWith('.lock'));
}

/** @param {string} value */
function validInstructions(value) {
  if (typeof value !== 'string' || value.length > 4096 || !value.trim() ||
      new globalThis.TextEncoder().encode(value).length > 4096) return false;
  for (const char of value) {
    const code = char.codePointAt(0);
    if (code === undefined || (code < 32 && ![9, 10, 13].includes(code)) ||
        (code >= 127 && code <= 159) || (code >= 0xd800 && code <= 0xdfff)) return false;
  }
  return true;
}

/**
 * Construct data only; callers must authenticate and reconcile before sending.
 * The returned instructions and repository identity are private.
 * @param {string} repository @param {number} number @param {string} base
 * @param {string} instructions @param {string} agent
 */
export function assignmentRequest(repository, number, base, instructions, agent) {
  validateTarget(repository, number);
  if (!validBranch(base) ||
      typeof agent !== 'string' || !/^[a-z0-9_][a-z0-9_.-]{0,99}$/i.test(agent) ||
      !validInstructions(instructions)) {
    throw new Error('Invalid request parameters');
  }
  return {
    method: 'POST',
    url: `https://api.github.com/repos/${repository}/issues/${number}/assignees`,
    headers: headers('2022-11-28'),
    body: {
      assignees: ['copilot-swe-agent[bot]'],
      agent_assignment: {
        target_repo: repository,
        base_branch: base,
        custom_instructions: instructions,
        custom_agent: agent
      }
    }
  };
}

/** Construct data only; this does not request or prove a review.
 * @param {string} repository @param {number} number */
export function reviewRequest(repository, number) {
  validateTarget(repository, number);
  return {
    method: 'POST',
    url: `https://api.github.com/repos/${repository}/pulls/${number}/copilot-code-review`,
    headers: headers('2026-03-10'),
    body: {}
  };
}
