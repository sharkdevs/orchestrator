/** @param {string} code @returns {never} */
function fail(code) {
  const error = new Error(code);
  error.stack = `Error: ${code}`;
  throw error;
}

/**
 * Emit fixed messages only. This does not control other output surfaces or
 * prevent timing and call-frequency disclosure.
 * @param {unknown} sink
 */
export function createPublicOutput(sink) {
  if (typeof sink !== 'function') fail('PUBLIC_OUTPUT_INVALID');
  const write = sink;
  /** @param {'Controller run started.' | 'Controller run finished.'} message */
  async function emit(message) {
    try {
      await write(message);
    } catch {
      fail('PUBLIC_OUTPUT_FAILED');
    }
  }
  return Object.freeze({
    started: () => emit('Controller run started.'),
    finished: () => emit('Controller run finished.')
  });
}
