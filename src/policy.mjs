/**
 * @typedef {import('./intake.mjs').Item} Item
 * @typedef {{paths: string[], semantic: string[]}} Footprint
 * @typedef {{
 *   issueNumber: number,
 *   status: 'planning' | 'implementing' | 'ci' | 'review' | 'repair' |
 *     'dispatch-unknown' | 'verified-awaiting-owner-merge',
 *   footprint: Footprint | null
 * }} Reservation
 * @typedef {{issueNumber: number, paths: string[], semantic: string[]}} PlannedFootprint
 * @typedef {{issueNumber: number, status: 'selected' | 'held', reasons: string[]}} Decision
 */

const ACTIVE = new Set([
  'planning', 'implementing', 'ci', 'review', 'repair', 'dispatch-unknown'
]);
const RESERVATION_STATES = new Set([...ACTIVE, 'verified-awaiting-owner-merge']);
const MAX_ITEMS = 10000;
const MAX_RESOURCES = 100;

/** @param {unknown} value @returns {value is {paths: unknown[], semantic: unknown[]}} */
function isFootprintInput(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const record = /** @type {Record<string, unknown>} */ (value);
  return Array.isArray(record.paths) && Array.isArray(record.semantic);
}

/** @param {unknown} value @returns {value is number} */
function isId(value) {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0;
}

/**
 * @param {unknown} value
 * @returns {Footprint | null | undefined}
 */
function footprint(value) {
  if (value === null) return null;
  if (!isFootprintInput(value) ||
      value.paths.length > MAX_RESOURCES || value.semantic.length > MAX_RESOURCES) {
    return undefined;
  }
  /** @type {string[]} */
  const paths = [];
  /** @type {string[]} */
  const semantic = [];
  const pathKeys = new Set();
  const semanticKeys = new Set();
  for (const path of value.paths) {
    if (typeof path !== 'string' || path.length > 512 || path.startsWith('/') ||
        new globalThis.TextEncoder().encode(path).length > 512 || path.includes('\\')) return undefined;
    for (const character of path) {
      const code = character.codePointAt(0);
      if (code !== undefined &&
          (code < 32 || code === 127 || (code >= 0xd800 && code <= 0xdfff))) return undefined;
    }
    const segments = path.split('/');
    if (segments.some((part) => !part || part === '.' || part === '..')) return undefined;
    const normalized = path.toLowerCase();
    if (pathKeys.has(normalized)) return undefined;
    pathKeys.add(normalized);
    paths.push(normalized);
  }
  for (const resource of value.semantic) {
    if (typeof resource !== 'string' ||
        !/^[a-z0-9][a-z0-9._:-]{0,127}$/i.test(resource)) return undefined;
    const normalized = resource.toLowerCase();
    if (semanticKeys.has(normalized)) return undefined;
    semanticKeys.add(normalized);
    semantic.push(normalized);
  }
  if (paths.length === 0 && semantic.length === 0) return null;
  return { paths, semantic };
}

/** @param {Item[]} items */
function validateItems(items) {
  if (!Array.isArray(items) || items.length > MAX_ITEMS) return false;
  const ids = new Set();
  let repository;
  for (const item of items) {
    if (!item || typeof item !== 'object' || Array.isArray(item) ||
        typeof item.repository !== 'string' ||
        !/^[a-z0-9_.-]+\/[a-z0-9_.-]+$/.test(item.repository) ||
        (repository !== undefined && item.repository !== repository) ||
        !isId(item.number) || ids.has(item.number) ||
        !['open', 'closed'].includes(item.state) ||
        !['leaf', 'parent'].includes(item.kind) ||
        item.kind !== (item.children?.length || item.nativeChildren?.length ? 'parent' : 'leaf') ||
        !Array.isArray(item.nativeChildren) || item.nativeChildren.length > MAX_RESOURCES ||
        item.nativeChildren.some((reference) => !reference || typeof reference !== 'object' ||
          typeof reference.repository !== 'string' ||
          !/^[a-z0-9_.-]+\/[a-z0-9_.-]+$/.test(reference.repository) || !isId(reference.number)) ||
        !['unclaimed', 'managed', 'external'].includes(item.ownership) ||
        typeof item.available !== 'boolean' || (item.state === 'open' && item.available) ||
        !Array.isArray(item.prerequisites) ||
        item.prerequisites.length > MAX_RESOURCES || !item.prerequisites.every(isId) ||
        new Set(item.prerequisites).size !== item.prerequisites.length ||
        !Array.isArray(item.children) || item.children.length > MAX_RESOURCES ||
        !item.children.every(isId) || new Set(item.children).size !== item.children.length ||
        !Array.isArray(item.blockers) || item.blockers.length > 100 ||
        item.blockers.some((blocker) => typeof blocker !== 'string' || blocker.length > 128) ||
        (item.rank !== null && (!item.rank || typeof item.rank !== 'object' ||
          !Number.isSafeInteger(item.rank.number) || item.rank.number <= 0 ||
          typeof item.rank.suffix !== 'string' || !/^[a-z]*$/.test(item.rank.suffix)))) {
      return false;
    }
    const nativeKeys = new Set();
    for (const reference of item.nativeChildren) {
      const key = `${reference.repository}#${reference.number}`;
      if (nativeKeys.has(key) ||
          (reference.repository === item.repository && !item.children.includes(reference.number)) ||
          (reference.repository !== item.repository && !item.blockers.includes('external-child'))) return false;
      nativeKeys.add(key);
    }
    repository = item.repository;
    ids.add(item.number);
  }
  return true;
}

/**
 * Determine which recorded completed items are safe dependency evidence in
 * this synthetic policy input. No external evidence is authenticated here.
 * @param {Item[]} items
 * @returns {Set<number>}
 */
function completedItems(items) {
  const byId = new Map(items.map((item) => [item.number, item]));
  /** @type {Map<number, number[]>} */
  const dependents = new Map(items.map((item) => [item.number, []]));
  /** @type {Map<number, number[]>} */
  const requiredByIssue = new Map();
  const remaining = new Map();
  for (const item of items) {
    const required = [...new Set([...item.prerequisites, ...item.children])];
    requiredByIssue.set(item.number, required);
    remaining.set(item.number, required.length);
    for (const requiredId of required) dependents.get(requiredId)?.push(item.number);
  }

  const queue = items.filter((item) => remaining.get(item.number) === 0)
    .map((item) => item.number).sort((a, b) => a - b);
  const completed = new Set();
  for (let index = 0; index < queue.length; index++) {
    const id = queue[index];
    const item = /** @type {Item} */ (byId.get(id));
    const required = requiredByIssue.get(id) ?? [];
    if (item.state === 'closed' && item.available && item.blockers.length === 0 &&
        required.every((requiredId) => completed.has(requiredId))) {
      completed.add(id);
    }
    for (const dependent of dependents.get(id) ?? []) {
      const count = /** @type {number} */ (remaining.get(dependent)) - 1;
      remaining.set(dependent, count);
      if (count === 0) queue.push(dependent);
    }
  }
  return completed;
}

/**
 * @param {string} path
 * @param {Set<string>} paths
 * @param {Set<string>} descendants
 */
function pathConflicts(path, paths, descendants) {
  const segments = path.split('/');
  let prefix = '';
  for (const segment of segments) {
    prefix = prefix ? `${prefix}/${segment}` : segment;
    if (paths.has(prefix)) return true;
  }
  return descendants.has(path);
}

/** @param {string} path @param {Set<string>} descendants */
function rememberPathAncestors(path, descendants) {
  const segments = path.split('/');
  let prefix = '';
  for (let index = 0; index < segments.length - 1; index++) {
    prefix = prefix ? `${prefix}/${segments[index]}` : segments[index];
    descendants.add(prefix);
  }
}

/**
 * Produce a deterministic, side-effect-free frontier proposal.
 * Callers must persist ownership and reservations atomically before acting.
 * Unknown footprints conflict conservatively with every reservation.
 * @param {Item[]} items
 * @param {Reservation[]} reservations
 * @param {{maxActive?: number, footprints?: PlannedFootprint[]}} [options]
 * @returns {{selected: number[], activeCount: number, remainingSlots: number, decisions: Decision[]}}
 */
export function selectFrontier(items, reservations, options = {}) {
  if (!options || typeof options !== 'object' || Array.isArray(options)) {
    throw new Error('INVALID_POLICY');
  }
  const maxActive = options.maxActive ?? 3;
  const planned = options.footprints ?? [];
  if (!validateItems(items) || !Array.isArray(reservations) ||
      reservations.length > MAX_ITEMS || !Array.isArray(planned) ||
      planned.length > MAX_ITEMS || !Number.isSafeInteger(maxActive) ||
      maxActive < 0 || maxActive > 3) throw new Error('INVALID_POLICY');

  const byId = new Map(items.map((item) => [item.number, item]));
  const completed = completedItems(items);
  const reservationsByIssue = new Map();
  /** @type {Set<string>} */
  const pathOwners = new Set();
  /** @type {Set<string>} */
  const pathAncestors = new Set();
  /** @type {Set<string>} */
  const semanticOwners = new Set();
  let unknownReservation = false;
  let activeCount = 0;
  for (const reservation of reservations) {
    const normalized = footprint(reservation?.footprint);
    if (!reservation || !isId(reservation.issueNumber) ||
        !RESERVATION_STATES.has(reservation.status) || normalized === undefined ||
        reservationsByIssue.has(reservation.issueNumber)) throw new Error('INVALID_POLICY');
    reservationsByIssue.set(reservation.issueNumber, normalized);
    if (ACTIVE.has(reservation.status)) activeCount++;
    if (normalized === null) {
      unknownReservation = true;
    } else {
      for (const path of normalized.paths) {
        pathOwners.add(path);
        rememberPathAncestors(path, pathAncestors);
      }
      for (const resource of normalized.semantic) semanticOwners.add(resource);
    }
  }
  if (activeCount > maxActive) throw new Error('ACTIVE_LIMIT_EXCEEDED');

  /** @type {Map<number, Footprint | null>} */
  const footprintsByIssue = new Map();
  for (const candidate of planned) {
    const normalized = footprint(candidate?.paths && candidate?.semantic ? {
      paths: candidate.paths, semantic: candidate.semantic
    } : undefined);
    if (!candidate || !isId(candidate.issueNumber) || !byId.has(candidate.issueNumber) ||
        footprintsByIssue.has(candidate.issueNumber) || normalized === undefined) {
      throw new Error('INVALID_POLICY');
    }
    footprintsByIssue.set(candidate.issueNumber, normalized);
  }

  /** @type {Map<number, Decision>} */
  const decisions = new Map(items.map((item) => [item.number, {
    issueNumber: item.number, status: 'held', reasons: []
  }]));
  const candidates = [];
  for (const item of items) {
    /** @type {string[]} */
    const reasons = [];
    if (item.state !== 'open') reasons.push('not-open');
    if (item.kind !== 'leaf') reasons.push('not-leaf');
    if (item.ownership !== 'unclaimed') reasons.push('not-unclaimed');
    if (item.blockers.length) reasons.push('blocked');
    if (item.prerequisites.some((id) => !completed.has(id))) reasons.push('dependency-not-ready');
    if (reservationsByIssue.has(item.number)) reasons.push('already-reserved');
    decisions.set(item.number, { issueNumber: item.number, status: 'held', reasons });
    if (reasons.length === 0) candidates.push(item);
  }

  candidates.sort((a, b) => {
    if (a.rank === null && b.rank !== null) return 1;
    if (a.rank !== null && b.rank === null) return -1;
    if (a.rank !== null && b.rank !== null) {
      const rankDifference = a.rank.number - b.rank.number;
      if (rankDifference) return rankDifference;
      if (a.rank.suffix !== b.rank.suffix) return a.rank.suffix < b.rank.suffix ? -1 : 1;
    }
    return a.number - b.number;
  });

  /** @type {number[]} */
  const selected = [];
  let hasUnknownSelection = false;
  for (const item of candidates) {
    const decision = /** @type {Decision} */ (decisions.get(item.number));
    if (selected.length >= maxActive - activeCount) {
      decision.reasons.push('active-capacity');
      continue;
    }
    const candidateFootprint = footprintsByIssue.get(item.number) ?? null;
    const pathConflict = candidateFootprint !== null &&
      candidateFootprint.paths.some((path) => pathConflicts(path, pathOwners, pathAncestors));
    const semanticConflict = candidateFootprint !== null &&
      candidateFootprint.semantic.some((resource) => semanticOwners.has(resource));
    const conflict = unknownReservation || hasUnknownSelection ||
      (candidateFootprint === null && (reservationsByIssue.size > 0 || selected.length > 0)) ||
      pathConflict || semanticConflict;
    if (conflict) {
      decision.reasons.push('reservation-conflict');
      continue;
    }
    selected.push(item.number);
    decision.status = 'selected';
    hasUnknownSelection ||= candidateFootprint === null;
    if (candidateFootprint !== null) {
      for (const path of candidateFootprint.paths) {
        pathOwners.add(path);
        rememberPathAncestors(path, pathAncestors);
      }
      for (const resource of candidateFootprint.semantic) semanticOwners.add(resource);
    }
  }

  return {
    selected,
    activeCount,
    remainingSlots: maxActive - activeCount - selected.length,
    decisions: [...decisions.values()].sort((a, b) => a.issueNumber - b.issueNumber)
  };
}
