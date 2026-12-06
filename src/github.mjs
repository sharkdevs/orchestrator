const PAGE_LIMIT = 100;
const PAGE_BYTES = 1_000_000;
const TOTAL_BYTES = 16_000_000;

/** @param {string} code @returns {never} */
function fail(code) {
  throw new Error(code);
}

/** @param {string} repository @param {string} token @param {typeof fetch} request */
function validateConfiguration(repository, token, request) {
  if (typeof repository !== 'string' ||
      !/^[a-z0-9_-][a-z0-9_.-]*\/[a-z0-9_-][a-z0-9_.-]*$/i.test(repository) ||
      repository.length > 200 || typeof token !== 'string' ||
      token.length === 0 || token.length > 4096 || /[\r\n]/.test(token) ||
      typeof request !== 'function') fail('INVALID_CONFIGURATION');
}

/** @param {string} repository @param {number} page @param {string | null} after */
function pageUrl(repository, page, after) {
  const base = `https://api.github.com/repos/${repository}/issues?state=all&per_page=100&sort=created&direction=asc&page=${page}`;
  return after === null ? base : `${base}&after=${encodeURIComponent(after)}`;
}

/** @param {string | null} link @param {string} repository @param {number} current @param {string} suffix @param {'issues' | 'pulls' | 'actions'} root */
function nextPage(link, repository, current, suffix = '', root = 'issues') {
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
    const canonicalPath = /^\/repositories\/[1-9]\d*(\/.*)$/.exec(url.pathname)?.[1];
    if (url.protocol !== 'https:' || url.host !== 'api.github.com' || url.username ||
        url.password || url.hash ||
        (url.pathname !== `/repos/${repository}/${root}${suffix}` &&
         ((root === 'issues' && suffix !== '' && !/^\/[1-9]\d*\/timeline$/.test(suffix)) ||
          canonicalPath !== `/${root}${suffix}`))) fail('INVALID_PAGINATION');
    const expected = new Map(root === 'issues' && suffix === '' ?
      [['state', 'all'], ['per_page', '100'], ['sort', 'created'], ['direction', 'asc']] :
      [['per_page', '100']]);
    const allowed = root === 'issues' && suffix === '' ?
      ['state', 'per_page', 'sort', 'direction', 'page', 'after', 'before'] :
      ['per_page', 'page'];
    const keys = new Set();
    for (const [key, value] of url.searchParams) {
      if (keys.has(key) || !allowed.includes(key) ||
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
 * @param {string} url @param {string} token @param {typeof fetch} request @param {number} remaining @param {string} [body]
 * @returns {Promise<{response: Response, value: unknown, bytes: number}>}
 */
async function requestJson(url, token, request, remaining, body) {
  let response;
  try {
    response = await request(url, {
      method: body === undefined ? 'GET' : 'POST',
      redirect: 'error',
      headers: {
        accept: 'application/vnd.github+json',
        authorization: `Bearer ${token}`,
        'x-github-api-version': '2022-11-28',
        ...(body === undefined ? {} : { 'content-type': 'application/json' })
      },
      ...(body === undefined ? {} : { body }),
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
  const parsed = await readJson(response, remaining);
  return { response, ...parsed };
}

/**
 * @param {string} repository @param {number} number @param {string} token
 * @param {typeof fetch} request @param {'dependencies/blocked_by' | 'sub_issues'} relationship
 * @returns {Promise<{issues: Array<{repository: string, number: number}>, pages: number}>}
 */
async function listRelationships(repository, number, token, request, relationship) {
  validateConfiguration(repository, token, request);
  if (!Number.isSafeInteger(number) || number <= 0) fail('INVALID_CONFIGURATION');
  const suffix = `/${number}/${relationship}`;
  /** @type {Array<{repository: string, number: number}>} */
  const issues = [];
  const identities = new Set();
  let totalBytes = 0;
  for (let page = 1; page <= PAGE_LIMIT; page++) {
    const url = `https://api.github.com/repos/${repository}/issues${suffix}?per_page=100&page=${page}`;
    const parsed = await requestJson(url, token, request, TOTAL_BYTES - totalBytes);
    totalBytes += parsed.bytes;
    if (!Array.isArray(parsed.value) || parsed.value.length > 100) fail('INVALID_RESPONSE');
    for (const entry of parsed.value) {
      if (!entry || typeof entry !== 'object' || Array.isArray(entry) ||
          !Number.isSafeInteger(entry.number) || entry.number <= 0 ||
          Object.hasOwn(entry, 'pull_request') || typeof entry.repository_url !== 'string') {
        fail('INVALID_RESPONSE');
      }
      const match = /^https:\/\/api\.github\.com\/repos\/([a-z0-9_-][a-z0-9_.-]*\/[a-z0-9_-][a-z0-9_.-]*)$/i.exec(entry.repository_url);
      if (!match || match[1].length > 200) fail('INVALID_RESPONSE');
      const reference = { repository: match[1].toLowerCase(), number: entry.number };
      const key = `${reference.repository}#${reference.number}`;
      if (identities.has(key)) fail('INVALID_RESPONSE');
      identities.add(key);
      issues.push(reference);
    }
    const next = nextPage(parsed.response.headers.get('link'), repository, page, suffix);
    if (!next) {
      if (parsed.value.length === 100) fail('INCOMPLETE_PAGINATION');
      return { issues, pages: page };
    }
  }
  fail('PAGE_LIMIT');
}

/**
 * Read native blocked-by identities, including external repositories. This is
 * not a consistent snapshot, complete inventory, or proof of readiness.
 * The token and returned identities must remain private.
 * @param {string} repository @param {number} number @param {string} token @param {typeof fetch} request
 */
export async function listBlockedBy(repository, number, token, request = globalThis.fetch) {
  return listRelationships(repository, number, token, request, 'dependencies/blocked_by');
}

/**
 * Read native child identities, including external repositories. This is not
 * a consistent snapshot, complete inventory, or proof of readiness.
 * The token and returned identities must remain private.
 * @param {string} repository @param {number} number @param {string} token @param {typeof fetch} request
 */
export async function listSubIssues(repository, number, token, request = globalThis.fetch) {
  return listRelationships(repository, number, token, request, 'sub_issues');
}

const CLOSING_PULL_QUERY = `query ClosingPullRequests($owner: String!, $repo: String!, $number: Int!, $after: String) {
  repository(owner: $owner, name: $repo) {
    nameWithOwner
    issue(number: $number) {
      number
      closedByPullRequestsReferences(first: 100, after: $after, includeClosedPrs: true) {
        totalCount
        pageInfo { hasNextPage endCursor }
        nodes { number repository { nameWithOwner } }
      }
    }
  }
}`;

/** @param {unknown} cursor */
function validCursor(cursor) {
  if (cursor === null) return true;
  if (typeof cursor !== 'string' || cursor.length === 0 || cursor.length > 2048) return false;
  for (const char of cursor) {
    const code = char.codePointAt(0);
    if (code === undefined || code < 32 || (code >= 127 && code <= 159) ||
        (code >= 0xd800 && code <= 0xdfff)) return false;
  }
  return true;
}

/**
 * Read private native closing-PR references, not a stable snapshot, complete
 * implementation evidence, or readiness proof. Never publish the output.
 * @param {string} repository @param {number} number @param {string} token @param {typeof fetch} request
 * @returns {Promise<{pulls: Array<{repository: string, number: number}>, pages: number}>}
 */
export async function listClosingPullRequests(repository, number, token, request = globalThis.fetch) {
  validateConfiguration(repository, token, request);
  if (!Number.isSafeInteger(number) || number <= 0 || number > 2147483647) fail('INVALID_CONFIGURATION');
  const [owner, repo] = repository.split('/');
  /** @type {Array<{repository: string, number: number}>} */
  const pulls = [];
  const identities = new Set();
  const cursors = new Set();
  /** @type {string | null} */
  let after = null;
  /** @type {number | null} */
  let totalCount = null;
  let totalBytes = 0;
  for (let page = 1; page <= PAGE_LIMIT; page++) {
    const body = JSON.stringify({ query: CLOSING_PULL_QUERY, variables: { owner, repo, number, after } });
    const parsed = await requestJson('https://api.github.com/graphql', token, request, TOTAL_BYTES - totalBytes, body);
    totalBytes += parsed.bytes;
    if (!parsed.value || typeof parsed.value !== 'object' || Array.isArray(parsed.value)) fail('INVALID_RESPONSE');
    const value = /** @type {{data?: {repository?: {nameWithOwner?: unknown, issue?: {
     * number?: unknown, closedByPullRequestsReferences?: {totalCount?: unknown, nodes?: unknown,
     * pageInfo?: {hasNextPage?: unknown, endCursor?: unknown}}}}}}} */ (parsed.value);
    if (Object.hasOwn(value, 'errors')) {
      const errors = /** @type {{errors?: unknown}} */ (value).errors;
      if (Array.isArray(errors) && errors.some((error) =>
        error && typeof error === 'object' && !Array.isArray(error) && error.type === 'RATE_LIMITED')) {
        fail('RATE_LIMITED');
      }
      fail('GRAPHQL_ERROR');
    }
    const target = value.data?.repository;
    const issue = target?.issue;
    const connection = issue?.closedByPullRequestsReferences;
    if (!target || typeof target !== 'object' || Array.isArray(target) ||
        typeof target.nameWithOwner !== 'string' ||
        target.nameWithOwner.toLowerCase() !== repository.toLowerCase() ||
        !issue || typeof issue !== 'object' || Array.isArray(issue) || issue.number !== number ||
        !connection || typeof connection !== 'object' || Array.isArray(connection) ||
        typeof connection.totalCount !== 'number' || !Number.isSafeInteger(connection.totalCount) ||
        connection.totalCount < 0 ||
        connection.totalCount > PAGE_LIMIT * 100 || !Array.isArray(connection.nodes) ||
        connection.nodes.length > 100 || !connection.pageInfo ||
        typeof connection.pageInfo !== 'object' || Array.isArray(connection.pageInfo) ||
        typeof connection.pageInfo.hasNextPage !== 'boolean' ||
        !validCursor(connection.pageInfo.endCursor)) fail('INVALID_RESPONSE');
    if (totalCount !== null && totalCount !== connection.totalCount) fail('INVALID_RESPONSE');
    totalCount = connection.totalCount;
    for (const node of connection.nodes) {
      const name = node?.repository?.nameWithOwner;
      if (!node || typeof node !== 'object' || Array.isArray(node) ||
          !Number.isSafeInteger(node.number) || node.number <= 0 || typeof name !== 'string' ||
          name.length > 200 || !/^[a-z0-9_-][a-z0-9_.-]*\/[a-z0-9_-][a-z0-9_.-]*$/i.test(name)) {
        fail('INVALID_RESPONSE');
      }
      const item = { repository: name.toLowerCase(), number: node.number };
      const key = `${item.repository}#${item.number}`;
      if (identities.has(key)) fail('INVALID_RESPONSE');
      identities.add(key);
      pulls.push(item);
    }
    const cursor = connection.pageInfo.endCursor;
    if ((connection.nodes.length > 0 && typeof cursor !== 'string') ||
        (connection.nodes.length === 0 && cursor !== null) ||
        (typeof cursor === 'string' && cursors.has(cursor))) fail('INVALID_RESPONSE');
    if (!connection.pageInfo.hasNextPage) {
      if (pulls.length !== totalCount) fail('INVALID_RESPONSE');
      return { pulls, pages: page };
    }
    if (!connection.nodes.length || typeof cursor !== 'string' ||
        pulls.length >= totalCount) fail('INVALID_RESPONSE');
    cursors.add(cursor);
    after = cursor;
  }
  fail('PAGE_LIMIT');
}

/**
 * Read private, repository-qualified candidate PR cross-references only.
 * The timeline is not a stable snapshot or a complete linkage/acceptance proof.
 * @param {string} repository @param {number} number @param {string} token @param {typeof fetch} request
 * @returns {Promise<{pulls: Array<{repository: string, number: number}>, pages: number}>}
 */
export async function listTimelinePullReferences(repository, number, token, request = globalThis.fetch) {
  validateConfiguration(repository, token, request);
  if (!Number.isSafeInteger(number) || number <= 0) fail('INVALID_CONFIGURATION');
  repository = repository.toLowerCase();
  const suffix = `/${number}/timeline`;
  /** @type {Array<{repository: string, number: number}>} */
  const pulls = [];
  const seen = new Set();
  let totalBytes = 0;
  for (let page = 1; page <= PAGE_LIMIT; page++) {
    const url = `https://api.github.com/repos/${repository}/issues${suffix}?per_page=100&page=${page}`;
    const parsed = await requestJson(url, token, request, TOTAL_BYTES - totalBytes);
    totalBytes += parsed.bytes;
    if (!Array.isArray(parsed.value) || parsed.value.length > 100) fail('INVALID_RESPONSE');
    for (const entry of parsed.value) {
      if (!entry || typeof entry !== 'object' || Array.isArray(entry) ||
          typeof entry.event !== 'string' || entry.event.length === 0 || entry.event.length > 100) {
        fail('INVALID_RESPONSE');
      }
      if (entry.event !== 'cross-referenced') continue;
      const source = entry.source;
      if (!source || typeof source !== 'object' || Array.isArray(source) ||
          source.type !== 'issue' || !source.issue ||
          typeof source.issue !== 'object' || Array.isArray(source.issue)) fail('INVALID_RESPONSE');
      const issue = source.issue;
      if (!Number.isSafeInteger(issue.number) || issue.number <= 0 ||
          typeof issue.repository_url !== 'string') fail('INVALID_RESPONSE');
      const match = /^https:\/\/api\.github\.com\/repos\/([a-z0-9_-][a-z0-9_.-]*\/[a-z0-9_-][a-z0-9_.-]*)$/i.exec(issue.repository_url);
      if (!match || match[1].length > 200) fail('INVALID_RESPONSE');
      if (!Object.hasOwn(issue, 'pull_request')) continue;
      if (!issue.pull_request || typeof issue.pull_request !== 'object' || Array.isArray(issue.pull_request) ||
          typeof issue.pull_request.url !== 'string' ||
          issue.pull_request.url.toLowerCase() !==
            `https://api.github.com/repos/${match[1]}/pulls/${issue.number}`.toLowerCase()) {
        fail('INVALID_RESPONSE');
      }
      const target = { repository: match[1].toLowerCase(), number: issue.number };
      const key = `${target.repository}#${target.number}`;
      if (!seen.has(key)) {
        seen.add(key);
        pulls.push(target);
      }
    }
    const next = nextPage(parsed.response.headers.get('link'), repository, page, suffix);
    if (!next) {
      if (parsed.value.length === 100) fail('INCOMPLETE_PAGINATION');
      return { pulls, pages: page };
    }
  }
  fail('PAGE_LIMIT');
}

/**
 * Read a single private issue projection, not a complete inventory or proof of ownership.
 * The caller must keep both the token and all returned data private.
 * @param {string} repository @param {number} number @param {string} token
 * @param {typeof fetch} request
 * @returns {Promise<{number: number, title: string, body: string | null, state: string,
 *   stateReason: string | null, updatedAt: string, assignees: Array<{id: number, login: string}>}>}
 */
export async function getIssueDetails(repository, number, token, request = globalThis.fetch) {
  validateConfiguration(repository, token, request);
  if (!Number.isSafeInteger(number) || number <= 0) fail('INVALID_CONFIGURATION');
  const url = `https://api.github.com/repos/${repository}/issues/${number}`;
  const { value } = await requestJson(url, token, request, PAGE_BYTES);
  if (!value || typeof value !== 'object' || Array.isArray(value)) fail('INVALID_RESPONSE');
  const issue = /** @type {Record<string, unknown>} */ (value);
  if (issue.number !== number || Object.hasOwn(issue, 'pull_request') ||
      typeof issue.title !== 'string' || issue.title.length > 512 ||
      (issue.body !== null && (typeof issue.body !== 'string' || issue.body.length > 65536)) ||
      typeof issue.state !== 'string' || !['open', 'closed'].includes(issue.state) ||
      (issue.state_reason !== null &&
        (typeof issue.state_reason !== 'string' ||
          !['completed', 'not_planned', 'reopened', 'duplicate'].includes(issue.state_reason))) ||
      typeof issue.updated_at !== 'string' ||
      !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/.test(issue.updated_at) ||
      !Number.isFinite(Date.parse(issue.updated_at)) ||
      new Date(issue.updated_at).toISOString() !== issue.updated_at.replace('Z', '.000Z') ||
      !Array.isArray(issue.assignees) || issue.assignees.length > 100) fail('INVALID_RESPONSE');
  /** @type {Array<{id: number, login: string}>} */
  const assignees = [];
  const ids = new Set();
  for (const assignee of issue.assignees) {
    if (!assignee || typeof assignee !== 'object' || Array.isArray(assignee) ||
        !Number.isSafeInteger(assignee.id) || assignee.id <= 0 || ids.has(assignee.id) ||
        typeof assignee.login !== 'string' || !/^[a-z0-9-]+(?:\[bot\])?$/i.test(assignee.login) ||
        assignee.login.length > 100) fail('INVALID_RESPONSE');
    ids.add(assignee.id);
    assignees.push({ id: assignee.id, login: assignee.login });
  }
  return {
    number, title: issue.title, body: issue.body, state: issue.state,
    stateReason: /** @type {string | null} */ (issue.state_reason),
    updatedAt: issue.updated_at, assignees
  };
}

/**
 * Read a bounded projection, not a consistent snapshot or proof of readiness.
 * The caller must keep both the token and returned private identities private.
 * @param {string} repository @param {string} token @param {typeof fetch} request
 * @returns {Promise<{issues: Array<{number: number, state: 'open' | 'closed'}>, pages: number}>}
 */
export async function listIssueIdentities(repository, token, request = globalThis.fetch) {
  validateConfiguration(repository, token, request);
  /** @type {Array<{number: number, state: 'open' | 'closed'}>} */
  const issues = [];
  const identities = new Set();
  let totalBytes = 0;
  /** @type {string | null} */
  let after = null;
  for (let page = 1; page <= PAGE_LIMIT; page++) {
    const url = pageUrl(repository, page, after);
    const parsed = await requestJson(url, token, request, TOTAL_BYTES - totalBytes);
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
    const next = nextPage(parsed.response.headers.get('link'), repository, page);
    if (!next) {
      if (parsed.value.length === 100) fail('INCOMPLETE_PAGINATION');
      return { issues, pages: page };
    }
    after = next.after;
  }
  fail('PAGE_LIMIT');
}

/**
 * Read private PR revision metadata only. It does not prove issue linkage,
 * readiness, review, CI, branch ownership or permission to act.
 * @param {string} repository @param {number} number @param {string} token @param {typeof fetch} request
 * @returns {Promise<{number: number, state: string, draft: boolean, merged: boolean,
 *   head: {ref: string, sha: string, repository: string | null},
 *   base: {ref: string, sha: string, repository: string}}>}
 */
export async function getPullRequestDetails(repository, number, token, request = globalThis.fetch) {
  validateConfiguration(repository, token, request);
  if (!Number.isSafeInteger(number) || number <= 0) fail('INVALID_CONFIGURATION');
  const url = `https://api.github.com/repos/${repository}/pulls/${number}`;
  const { value } = await requestJson(url, token, request, PAGE_BYTES);
  if (!value || typeof value !== 'object' || Array.isArray(value)) fail('INVALID_RESPONSE');
  const pr = /** @type {Record<string, unknown>} */ (value);
  if (pr.number !== number || typeof pr.state !== 'string' ||
      !['open', 'closed'].includes(pr.state) || typeof pr.draft !== 'boolean' ||
      (pr.merged_at !== null && (typeof pr.merged_at !== 'string' ||
        !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/.test(pr.merged_at) ||
        !Number.isFinite(Date.parse(pr.merged_at)) ||
        new Date(pr.merged_at).toISOString() !== pr.merged_at.replace('Z', '.000Z'))) ||
      (pr.state === 'open' && pr.merged_at !== null)) fail('INVALID_RESPONSE');

  /** @param {unknown} value @param {boolean} allowDeletedRepository */
  function revision(value, allowDeletedRepository) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) fail('INVALID_RESPONSE');
    const revision = /** @type {Record<string, unknown>} */ (value);
    if (typeof revision.ref !== 'string' || revision.ref.length === 0 || revision.ref.length > 1024 ||
        [...revision.ref].some((char) => char.charCodeAt(0) <= 32 || char.charCodeAt(0) === 127) ||
        /[~^:?*\\[]/.test(revision.ref) || revision.ref.includes('..') ||
        revision.ref.includes('@{') || revision.ref === '@' ||
        revision.ref.split('/').some((part) => !part || part.startsWith('.') || part.endsWith('.lock')) ||
        revision.ref.endsWith('.') || typeof revision.sha !== 'string' ||
        !/^[a-f0-9]{40}$/i.test(revision.sha)) fail('INVALID_RESPONSE');
    if (revision.repo === null && allowDeletedRepository) {
      return { ref: revision.ref, sha: revision.sha.toLowerCase(), repository: null };
    }
    if (!revision.repo || typeof revision.repo !== 'object' || Array.isArray(revision.repo)) {
      fail('INVALID_RESPONSE');
    }
    const repo = /** @type {Record<string, unknown>} */ (revision.repo);
    if (typeof repo.full_name !== 'string' || repo.full_name.length > 200 ||
        !/^[a-z0-9_-][a-z0-9_.-]*\/[a-z0-9_-][a-z0-9_.-]*$/i.test(repo.full_name)) {
      fail('INVALID_RESPONSE');
    }
    return { ref: revision.ref, sha: revision.sha.toLowerCase(), repository: repo.full_name.toLowerCase() };
  }
  const head = revision(pr.head, true);
  const base = revision(pr.base, false);
  if (base.repository !== repository.toLowerCase()) fail('INVALID_RESPONSE');
  return { number, state: pr.state, draft: pr.draft, merged: pr.merged_at !== null, head, base };
}

/**
 * Read token-scoped private review metadata; this does not authenticate independence,
 * establish resolved findings, or prove current-head readiness.
 * @param {string} repository @param {number} number @param {string} token @param {typeof fetch} request
 * @returns {Promise<{reviews: Array<{id: number, state: string, commitId: string | null,
 *   reviewer: {id: number, login: string} | null}>, pages: number}>}
 */
export async function listPullRequestReviews(repository, number, token, request = globalThis.fetch) {
  validateConfiguration(repository, token, request);
  if (!Number.isSafeInteger(number) || number <= 0) fail('INVALID_CONFIGURATION');
  /** @type {Array<{id: number, state: string, commitId: string | null,
   *   reviewer: {id: number, login: string} | null}>} */
  const reviews = [];
  const ids = new Set();
  let totalBytes = 0;
  for (let page = 1; page <= PAGE_LIMIT; page++) {
    const url = `https://api.github.com/repos/${repository}/pulls/${number}/reviews?per_page=100&page=${page}`;
    const parsed = await requestJson(url, token, request, TOTAL_BYTES - totalBytes);
    totalBytes += parsed.bytes;
    if (!Array.isArray(parsed.value) || parsed.value.length > 100) fail('INVALID_RESPONSE');
    for (const entry of parsed.value) {
      if (!entry || typeof entry !== 'object' || Array.isArray(entry) ||
          !Number.isSafeInteger(entry.id) || entry.id <= 0 || ids.has(entry.id) ||
          typeof entry.state !== 'string' ||
          !['PENDING', 'COMMENTED', 'APPROVED', 'CHANGES_REQUESTED', 'DISMISSED'].includes(entry.state) ||
          (entry.commit_id !== null && (typeof entry.commit_id !== 'string' ||
            !/^[a-f0-9]{40}$/i.test(entry.commit_id)))) fail('INVALID_RESPONSE');
      let reviewer = null;
      if (entry.user !== null) {
        if (!entry.user || typeof entry.user !== 'object' || Array.isArray(entry.user) ||
            !Number.isSafeInteger(entry.user.id) || entry.user.id <= 0 ||
            typeof entry.user.login !== 'string' || entry.user.login.length > 100 ||
            !/^[a-z0-9-]+(?:\[bot\])?$/i.test(entry.user.login)) fail('INVALID_RESPONSE');
        reviewer = { id: entry.user.id, login: entry.user.login };
      }
      ids.add(entry.id);
      reviews.push({ id: entry.id, state: entry.state,
        commitId: entry.commit_id === null ? null : entry.commit_id.toLowerCase(), reviewer });
    }
    const next = nextPage(parsed.response.headers.get('link'), repository, page, `/${number}/reviews`, 'pulls');
    if (!next) {
      if (parsed.value.length === 100) fail('INCOMPLETE_PAGINATION');
      return { reviews, pages: page };
    }
  }
  fail('PAGE_LIMIT');
}

/**
 * Read private token-scoped run metadata without interpreting it as evidence.
 * The run's head SHA is not necessarily the PR head or its tested merge commit.
 * @param {string} repository @param {number} runId @param {string} token @param {typeof fetch} request
 * @returns {Promise<{id: number, workflowId: number, attempt: number, headSha: string,
 *   event: string, status: string, conclusion: string | null}>}
 */
export async function getWorkflowRun(repository, runId, token, request = globalThis.fetch) {
  validateConfiguration(repository, token, request);
  if (!Number.isSafeInteger(runId) || runId <= 0) fail('INVALID_CONFIGURATION');
  const url = `https://api.github.com/repos/${repository}/actions/runs/${runId}`;
  const { value } = await requestJson(url, token, request, PAGE_BYTES);
  if (!value || typeof value !== 'object' || Array.isArray(value)) fail('INVALID_RESPONSE');
  const run = /** @type {Record<string, unknown>} */ (value);
  if (run.id !== runId || !Number.isSafeInteger(run.workflow_id) || Number(run.workflow_id) <= 0 ||
      !Number.isSafeInteger(run.run_attempt) || Number(run.run_attempt) <= 0 ||
      typeof run.head_sha !== 'string' || !/^[a-f0-9]{40}$/i.test(run.head_sha) ||
      typeof run.event !== 'string' || !/^[a-z0-9_]{1,50}$/.test(run.event) ||
      typeof run.status !== 'string' ||
      !['queued', 'in_progress', 'completed', 'waiting', 'requested', 'pending'].includes(run.status) ||
      (run.conclusion !== null && (typeof run.conclusion !== 'string' ||
        !['action_required', 'cancelled', 'failure', 'neutral', 'skipped', 'stale',
          'startup_failure', 'success', 'timed_out'].includes(run.conclusion))) ||
      ((run.status === 'completed') !== (run.conclusion !== null))) fail('INVALID_RESPONSE');
  return {
    id: runId, workflowId: /** @type {number} */ (run.workflow_id),
    attempt: /** @type {number} */ (run.run_attempt), headSha: run.head_sha.toLowerCase(),
    event: run.event, status: run.status, conclusion: /** @type {string | null} */ (run.conclusion)
  };
}

/**
 * Read private token-scoped job metadata for one attempt, not a stable
 * snapshot, proof of the current attempt, PR/base linkage or readiness.
 * @param {string} repository @param {number} runId @param {number} attempt @param {string} token @param {typeof fetch} request
 * @returns {Promise<{jobs: Array<{id: number, runId: number, attempt: number, headSha: string,
 *   name: string, status: string, conclusion: string | null}>, pages: number}>}
 */
export async function listWorkflowJobs(repository, runId, attempt, token, request = globalThis.fetch) {
  validateConfiguration(repository, token, request);
  if (!Number.isSafeInteger(runId) || runId <= 0 ||
      !Number.isSafeInteger(attempt) || attempt <= 0) fail('INVALID_CONFIGURATION');
  const suffix = `/runs/${runId}/attempts/${attempt}/jobs`;
  /** @type {Array<{id: number, runId: number, attempt: number, headSha: string,
   *   name: string, status: string, conclusion: string | null}>} */
  const jobs = [];
  const ids = new Set();
  let totalBytes = 0;
  /** @type {number | null} */
  let totalCount = null;
  for (let page = 1; page <= PAGE_LIMIT; page++) {
    const url = `https://api.github.com/repos/${repository}/actions${suffix}?per_page=100&page=${page}`;
    const parsed = await requestJson(url, token, request, TOTAL_BYTES - totalBytes);
    totalBytes += parsed.bytes;
    if (!parsed.value || typeof parsed.value !== 'object' || Array.isArray(parsed.value)) fail('INVALID_RESPONSE');
    const data = /** @type {Record<string, unknown>} */ (parsed.value);
    if (!Number.isSafeInteger(data.total_count) || Number(data.total_count) < 0 ||
        !Array.isArray(data.jobs) || data.jobs.length > 100) fail('INVALID_RESPONSE');
    if (Number(data.total_count) > 1000) fail('RESPONSE_LIMIT');
    if (totalCount !== null && totalCount !== data.total_count) fail('INCOMPLETE_PAGINATION');
    totalCount = /** @type {number} */ (data.total_count);
    for (const job of data.jobs) {
      if (!job || typeof job !== 'object' || Array.isArray(job) ||
          !Number.isSafeInteger(job.id) || job.id <= 0 || ids.has(job.id) ||
          job.run_id !== runId || job.run_attempt !== attempt ||
          typeof job.head_sha !== 'string' || !/^[a-f0-9]{40}$/i.test(job.head_sha) ||
          typeof job.name !== 'string' || job.name.length < 1 || job.name.length > 200 ||
          typeof job.status !== 'string' ||
          !['queued', 'in_progress', 'completed', 'waiting', 'requested', 'pending'].includes(job.status) ||
          (job.conclusion !== null && (typeof job.conclusion !== 'string' ||
            !['action_required', 'cancelled', 'failure', 'neutral', 'skipped', 'stale',
              'startup_failure', 'success', 'timed_out'].includes(job.conclusion))) ||
          ((job.status === 'completed') !== (job.conclusion !== null))) fail('INVALID_RESPONSE');
      ids.add(job.id);
      jobs.push({ id: job.id, runId, attempt, headSha: job.head_sha.toLowerCase(),
        name: job.name, status: job.status, conclusion: job.conclusion });
    }
    if (jobs.length > totalCount) fail('INCOMPLETE_PAGINATION');
    const next = nextPage(parsed.response.headers.get('link'), repository, page, suffix, 'actions');
    if (!next) {
      if (jobs.length !== totalCount) fail('INCOMPLETE_PAGINATION');
      return { jobs, pages: page };
    }
    if (jobs.length >= totalCount) fail('INCOMPLETE_PAGINATION');
  }
  fail('PAGE_LIMIT');
}
