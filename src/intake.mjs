/**
 * @typedef {{
 *   number: number, title: string, body: string | null, state: string,
 *   stateReason: string | null, nativePrerequisites: NativeReference[],
 *   nativeChildren: NativeReference[], children: number[] | null, ownership: string, completion: string
 * }} Issue
 * @typedef {{repository: string, number: number}} NativeReference
 * @typedef {{number: number, suffix: string}} Rank
 * @typedef {{
 *   repository: string, number: number, rank: Rank | null, state: 'open' | 'closed', kind: 'leaf' | 'parent',
 *   prerequisites: number[], nativePrerequisites: NativeReference[],
 *   nativeChildren: NativeReference[], children: number[], available: boolean, ownership: string, blockers: string[]
 * }} Item
 * @typedef {{complete: boolean, repository: string, issues: Issue[]}} Inventory
 */

/** @param {unknown} value @returns {value is number} */
function isId(value) {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0;
}

/** @param {unknown} value @returns {value is number[]} */
function isIdList(value) {
  return Array.isArray(value) && value.length <= 100 &&
    value.every(isId) && new Set(value).size === value.length;
}

/** @param {unknown} value @returns {value is NativeReference[]} */
function isNativeList(value) {
  if (!Array.isArray(value) || value.length > 100) return false;
  const keys = new Set();
  for (const reference of value) {
    if (!reference || typeof reference !== 'object' ||
        typeof reference.repository !== 'string' ||
        !/^[a-z0-9_.-]+\/[a-z0-9_.-]+$/i.test(reference.repository) ||
        !isId(reference.number)) return false;
    const key = `${reference.repository.toLowerCase()}#${reference.number}`;
    if (keys.has(key)) return false;
    keys.add(key);
  }
  return true;
}

/** @param {Issue} issue */
function validIssue(issue) {
  return issue && typeof issue === 'object' && isId(issue.number) &&
    typeof issue.title === 'string' && issue.title.length <= 512 &&
    (issue.body === null || (typeof issue.body === 'string' && issue.body.length <= 65536)) &&
    ['open', 'closed'].includes(issue.state) &&
    (issue.stateReason === null || ['completed', 'not_planned', 'reopened', 'duplicate'].includes(issue.stateReason)) &&
    isNativeList(issue.nativePrerequisites) && isNativeList(issue.nativeChildren) &&
    (issue.children === null || isIdList(issue.children)) &&
    ['unclaimed', 'managed', 'external'].includes(issue.ownership) &&
    ['unknown', 'confirmed', 'partial'].includes(issue.completion);
}

/** @param {string} title @returns {Rank | null} */
function rank(title) {
  const match = /^\[RA-(\d+)([a-z]*)\]/i.exec(title);
  if (!match) return null;
  const number = Number(match[1]);
  return Number.isSafeInteger(number) && number > 0 ?
    { number, suffix: match[2].toLowerCase() } : null;
}

/**
 * Only unambiguous declarations in the designated section are interpreted.
 * @param {string} body @param {string} repository @returns {number[] | null}
 */
function legacyDependencies(body, repository) {
  const lines = body.replace(/\r\n?/g, '\n').split('\n');
  /** @type {string[][]} */
  const sections = [];
  /** @type {string[] | null} */
  let section = null;
  let fence = '';
  let comment = false;
  for (const line of lines) {
    if (fence) {
      const closing = /^ {0,3}(`+|~+)\s*$/.exec(line)?.[1];
      if (closing && closing[0] === fence[0] && closing.length >= fence.length) fence = '';
      continue;
    }
    if (comment) {
      if (line.includes('-->')) {
        if (!/^[\s\S]*-->\s*$/.test(line)) return null;
        comment = false;
      }
      continue;
    }
    if (line.includes('<!--') || line.includes('-->')) {
      if (!/^\s*<!--/.test(line)) return null;
      if (line.includes('-->')) {
        if (!/^\s*<!--[\s\S]*-->\s*$/.test(line)) return null;
      } else {
        comment = true;
      }
      continue;
    }
    const marker = /^ {0,3}(`{3,}|~{3,})/.exec(line)?.[1];
    if (marker) {
      fence = marker;
      if (section) section.push('unsupported code block');
      continue;
    }
    if (/^##\s+Dependencies\s*#*\s*$/i.test(line)) {
      section = [];
      sections.push(section);
    } else if (/^#{1,2}\s/.test(line)) {
      section = null;
    } else if (section && line.trim()) {
      section.push(line.trim());
    }
  }
  if (fence || comment || sections.length !== 1 || sections[0].length === 0) return null;
  if (sections[0].length === 1 && /^[-*]\s+(?:none|no dependencies)\.?$/i.test(sections[0][0])) return [];
  /** @type {number[]} */
  const ids = [];
  for (const line of sections[0]) {
    const bare = /^[-*]\s+#([1-9]\d*)\s*$/.exec(line);
    const linked = /^[-*]\s+\[#([1-9]\d*)\]\(https:\/\/github\.com\/([a-z0-9_.-]+\/[a-z0-9_.-]+)\/issues\/([1-9]\d*)\)(?:\s+\(`?[a-z0-9_-]+`?\))?\s*$/i.exec(line);
    if (!bare && (!linked || linked[2].toLowerCase() !== repository.toLowerCase() || linked[1] !== linked[3])) return null;
    const id = Number(bare ? bare[1] : linked?.[1]);
    if (!isId(id) || ids.includes(id)) return null;
    ids.push(id);
  }
  return ids.sort((a, b) => a - b);
}

/** @param {Item[]} items */
function propagateGraphBlockers(items) {
  const byId = new Map(items.map((item) => [item.number, item]));
  const requiredByIssue = new Map(items.map((item) =>
    [item.number, [...new Set([...item.prerequisites, ...item.children])]]));
  /** @type {Map<number, number[]>} */
  const dependents = new Map(items.map((item) => [item.number, []]));
  for (const item of items) {
    for (const id of requiredByIssue.get(item.number) ?? []) {
      dependents.get(id)?.push(item.number);
    }
  }

  const visited = new Set();
  /** @type {number[]} */
  const finished = [];
  for (const item of items) {
    if (visited.has(item.number)) continue;
    visited.add(item.number);
    /** @type {{id: number, next: number}[]} */
    const stack = [{ id: item.number, next: 0 }];
    while (stack.length) {
      const frame = stack[stack.length - 1];
      const prerequisites = requiredByIssue.get(frame.id) ?? [];
      if (frame.next === prerequisites.length) {
        finished.push(frame.id);
        stack.pop();
        continue;
      }
      const next = prerequisites[frame.next++];
      if (byId.has(next) && !visited.has(next)) {
        visited.add(next);
        stack.push({ id: next, next: 0 });
      }
    }
  }

  const assigned = new Set();
  for (const id of finished.reverse()) {
    if (assigned.has(id)) continue;
    assigned.add(id);
    const pending = [id];
    const component = [];
    while (pending.length) {
      const current = /** @type {number} */ (pending.pop());
      component.push(current);
      for (const next of dependents.get(current) ?? []) {
        if (!assigned.has(next)) {
          assigned.add(next);
          pending.push(next);
        }
      }
    }
    if (component.length > 1 || requiredByIssue.get(id)?.includes(id)) {
      for (const member of component) byId.get(member)?.blockers.push('dependency-cycle');
    }
  }

  const blocked = new Set(items.filter((item) => item.blockers.length).map((item) => item.number));
  const queue = [...blocked];
  for (let i = 0; i < queue.length; i++) {
    for (const id of dependents.get(queue[i]) ?? []) {
      const item = /** @type {Item} */ (byId.get(id));
      if (!item.blockers.includes('blocked-prerequisite')) item.blockers.push('blocked-prerequisite');
      if (!blocked.has(id)) {
        blocked.add(id);
        queue.push(id);
      }
    }
  }
  for (const item of items) {
    if (item.blockers.length) item.available = false;
  }
}

/**
 * Normalize an already-fetched complete inventory. This function performs no
 * authentication, API pagination, evidence verification or dispatch.
 * @param {Inventory} inventory @returns {{items: Item[]}}
 */
export function normalizeInventory(inventory) {
  if (!inventory || inventory.complete !== true || !Array.isArray(inventory.issues)) {
    throw new Error('Incomplete inventory');
  }
  if (typeof inventory.repository !== 'string' ||
      !/^[a-z0-9_.-]+\/[a-z0-9_.-]+$/i.test(inventory.repository) ||
      inventory.issues.length > 10000 || !inventory.issues.every(validIssue)) {
    throw new Error('Invalid issue inventory');
  }
  const numbers = inventory.issues.map((issue) => issue.number);
  if (new Set(numbers).size !== numbers.length) throw new Error('Duplicate issue identity');
  const known = new Set(numbers);
  const items = inventory.issues.map((issue) => {
    const legacy = issue.body === null ? null : legacyDependencies(issue.body, inventory.repository);
    const nativeReferences = issue.nativePrerequisites.map((reference) => ({
      repository: reference.repository.toLowerCase(), number: reference.number
    })).sort((a, b) => a.repository.localeCompare(b.repository, 'en') || a.number - b.number);
    const native = nativeReferences.filter((reference) =>
      reference.repository === inventory.repository.toLowerCase()).map((reference) => reference.number);
    const nativeChildren = issue.nativeChildren.map((reference) => ({
      repository: reference.repository.toLowerCase(), number: reference.number
    })).sort((a, b) => a.repository.localeCompare(b.repository, 'en') || a.number - b.number);
    const localNativeChildren = nativeChildren.filter((reference) =>
      reference.repository === inventory.repository.toLowerCase()).map((reference) => reference.number);
    const children = [...new Set([...(issue.children ?? []), ...localNativeChildren])].sort((a, b) => a - b);
    if (children.length > 100) throw new Error('Invalid issue inventory');
    const blockers = [];
    if (issue.children === null) blockers.push('children-unknown');
    const issueRank = rank(issue.title);
    if (/^\[RA-/i.test(issue.title) && issueRank === null) blockers.push('rank-invalid');
    if (legacy === null) blockers.push('dependencies-unknown');
    else if (native.length && JSON.stringify(legacy) !== JSON.stringify(native)) blockers.push('dependencies-conflict');
    if (native.length !== nativeReferences.length) blockers.push('external-prerequisite');
    if (localNativeChildren.length !== nativeChildren.length) blockers.push('external-child');
    const prerequisites = [...new Set([...(legacy ?? []), ...native])].sort((a, b) => a - b);
    if (prerequisites.includes(issue.number)) blockers.push('self-dependency');
    if (prerequisites.some((id) => !known.has(id))) blockers.push('missing-prerequisite');
    if (children.some((id) => !known.has(id))) blockers.push('missing-child');
    if (children.includes(issue.number)) blockers.push('self-child');
    if (issue.ownership === 'external') blockers.push('externally-owned');
    if (issue.state === 'closed' && issue.stateReason !== 'completed') blockers.push('closed-not-completed');
    if (issue.state === 'closed' && issue.completion !== 'confirmed') blockers.push('completion-unverified');
    const available = issue.completion === 'confirmed' && issue.state === 'closed' &&
      issue.stateReason === 'completed' && blockers.length === 0;
    return {
      repository: inventory.repository.toLowerCase(),
      number: issue.number,
      rank: issueRank,
      state: /** @type {'open' | 'closed'} */ (issue.state),
      kind: /** @type {'parent' | 'leaf'} */ (children.length || nativeChildren.length ? 'parent' : 'leaf'),
      prerequisites,
      nativePrerequisites: nativeReferences,
      nativeChildren,
      children,
      available,
      ownership: issue.ownership,
      blockers
    };
  });
  items.sort((a, b) => a.number - b.number);
  propagateGraphBlockers(items);
  return { items };
}
