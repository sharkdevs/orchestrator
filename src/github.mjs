const PAGE_LIMIT = 100;
const PAGE_BYTES = 1_000_000;
const TOTAL_BYTES = 16_000_000;

/** @param {string} code @returns {never} */
function fail(code) {
  throw new Error(code);
}

/** @param {string} repository @param {number} page @param {string | null} after */
function pageUrl(repository, page, after) {
  const base = `https://api.github.com/repos/${repository}/issues?state=all&per_page=100&sort=created&direction=asc&page=${page}`;
  return after === null ? base : `${base}&after=${encodeURIComponent(after)}`;
}

/** @param {string | null} link @param {string} repository @param {number} current */
function nextPage(link, repository, current) {
  if (link === null) return null;
  if (link.length > 8192) fail('INVALID_PAGINATION');
  const seen = new Set();
  /** @type {{after: string | null} | null} */
  let next = null;
  let last = current;
  for (const part of link.split(',')) {
    const match = /^\s*<([^<>]+)>;\s*rel="(next|prev|first|last)"\s*$/.exec(part);
    if (!match || seen.has(match[2])) fail('INVALID_PAGINATION');
    seen.add(match[2]);
    let url;
    try {
      url = new globalThis.URL(match[1]);
    } catch {
      fail('INVALID_PAGINATION');
    }
    if (url.protocol !== 'https:' || url.host !== 'api.github.com' || url.username ||
        url.password || url.hash ||
        (url.pathname !== `/repos/${repository}/issues` &&
         !/^\/repositories\/[1-9]\d*\/issues$/.test(url.pathname))) fail('INVALID_PAGINATION');
    const expected = new Map([
      ['state', 'all'], ['per_page', '100'], ['sort', 'created'], ['direction', 'asc']
    ]);
    const keys = new Set();
    for (const [key, value] of url.searchParams) {
      if (keys.has(key) || !['state', 'per_page', 'sort', 'direction', 'page', 'after', 'before'].includes(key) ||
          (expected.has(key) && expected.get(key) !== value) ||
          (['after', 'before'].includes(key) && !/^[a-z0-9_+/=-]{1,1024}$/i.test(value))) {
        fail('INVALID_PAGINATION');
      }
      keys.add(key);
    }
    const page = url.searchParams.get('page');
    if ([...expected.keys()].some((key) => !keys.has(key)) ||
        !page || !/^[1-9]\d*$/.test(page) || !Number.isSafeInteger(Number(page))) {
      fail('INVALID_PAGINATION');
    }
    if (match[2] === 'next') {
      if (Number(page) !== current + 1 || keys.has('before')) fail('INVALID_PAGINATION');
      next = { after: url.searchParams.get('after') };
    }
    if (match[2] === 'last') last = Number(page);
  }
  if (last > current && next === null) fail('INVALID_PAGINATION');
  return next;
}

/** @param {Response} response @param {number} remaining @returns {Promise<{value: unknown, bytes: number}>} */
async function readJson(response, remaining) {
  if (!response.body) fail('INVALID_RESPONSE');
  const reader = response.body.getReader();
  /** @type {Uint8Array[]} */
  const chunks = [];
  let bytes = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > PAGE_BYTES || bytes > remaining) {
        await reader.cancel();
        fail('RESPONSE_LIMIT');
      }
      chunks.push(value);
    }
  } catch (error) {
    if (error instanceof Error && error.message === 'RESPONSE_LIMIT') throw error;
    fail('READ_FAILED');
  } finally {
    reader.releaseLock();
  }
  const buffer = new Uint8Array(bytes);
  let offset = 0;
  for (const chunk of chunks) {
    buffer.set(chunk, offset);
    offset += chunk.byteLength;
  }
  try {
    return { value: JSON.parse(new globalThis.TextDecoder('utf-8', { fatal: true }).decode(buffer)), bytes };
  } catch {
    fail('INVALID_RESPONSE');
  }
}

/**
 * Read a bounded projection, not a consistent snapshot or proof of readiness.
 * The caller must keep both the token and returned private identities private.
 * @param {string} repository @param {string} token @param {typeof fetch} request
 * @returns {Promise<{issues: Array<{number: number, state: 'open' | 'closed'}>, pages: number}>}
 */
export async function listIssueIdentities(repository, token, request = globalThis.fetch) {
  if (typeof repository !== 'string' ||
      !/^[a-z0-9_-][a-z0-9_.-]*\/[a-z0-9_-][a-z0-9_.-]*$/i.test(repository) ||
      repository.length > 200 || typeof token !== 'string' ||
      token.length === 0 || token.length > 4096 || /[\r\n]/.test(token) ||
      typeof request !== 'function') fail('INVALID_CONFIGURATION');
  /** @type {Array<{number: number, state: 'open' | 'closed'}>} */
  const issues = [];
  const identities = new Set();
  let totalBytes = 0;
  /** @type {string | null} */
  let after = null;
  for (let page = 1; page <= PAGE_LIMIT; page++) {
    const url = pageUrl(repository, page, after);
    let response;
    try {
      response = await request(url, {
        method: 'GET',
        redirect: 'error',
        headers: {
          accept: 'application/vnd.github+json',
          authorization: `Bearer ${token}`,
          'x-github-api-version': '2022-11-28'
        },
        signal: globalThis.AbortSignal.timeout(15_000)
      });
    } catch {
      fail('REQUEST_FAILED');
    }
    if (response.redirected || response.url !== url) fail('INVALID_RESPONSE');
    if (!response.ok) {
      if (response.status === 429 || (response.status === 403 &&
          (response.headers.get('x-ratelimit-remaining') === '0' || response.headers.has('retry-after')))) {
        fail('RATE_LIMITED');
      }
      fail('HTTP_ERROR');
    }
    if (!/^application\/json(?:\s*;|$)/i.test(response.headers.get('content-type') ?? '')) {
      fail('INVALID_RESPONSE');
    }
    const parsed = await readJson(response, TOTAL_BYTES - totalBytes);
    totalBytes += parsed.bytes;
    if (!Array.isArray(parsed.value) || parsed.value.length > 100) fail('INVALID_RESPONSE');
    for (const entry of parsed.value) {
      if (!entry || typeof entry !== 'object' ||
          !Number.isSafeInteger(entry.number) || entry.number <= 0 ||
          !['open', 'closed'].includes(entry.state) || identities.has(entry.number)) {
        fail('INVALID_RESPONSE');
      }
      identities.add(entry.number);
      if (Object.hasOwn(entry, 'pull_request')) {
        if (!entry.pull_request || typeof entry.pull_request !== 'object' || Array.isArray(entry.pull_request)) {
          fail('INVALID_RESPONSE');
        }
      } else {
        issues.push({ number: entry.number, state: entry.state });
      }
    }
    const next = nextPage(response.headers.get('link'), repository, page);
    if (!next) {
      if (parsed.value.length === 100) fail('INCOMPLETE_PAGINATION');
      return { issues, pages: page };
    }
    after = next.after;
  }
  fail('PAGE_LIMIT');
}
