import { assertContract, serializeContract } from './contract.mjs';

/**
 * @typedef {{id: string, revision: string, contentDigest: string, stages: string[]}} Skill
 * @typedef {{schemaVersion: number, skills: Skill[]}} Catalog
 * @typedef {{skillId: string, revision: string, contentDigest: string, topics: string[]}} Rule
 * @typedef {{schemaVersion: number, catalogDigest: string, rules: Rule[]}} Policy
 * @typedef {{stage: string, topics: string[], coveredTopics: string[]}} Request
 */

/** @param {Catalog} catalog */
export async function catalogDigest(catalog) {
  const bytes = new globalThis.TextEncoder().encode(serializeContract('skillCatalog', catalog));
  const digest = await globalThis.crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

/**
 * Suggest bounded metadata only; this does not authenticate, fetch or load skills.
 * @param {Catalog} catalog @param {Policy} policy @param {Request} request
 * @returns {Promise<{candidates: Rule[], missingTopics: string[]}>}
 */
export async function routeSkills(catalog, policy, request) {
  assertContract('skillCatalog', catalog);
  assertContract('skillRoutingPolicy', policy);
  assertContract('skillRouteRequest', request);
  catalog = globalThis.structuredClone(catalog);
  policy = globalThis.structuredClone(policy);
  request = globalThis.structuredClone(request);
  if (policy.catalogDigest !== await catalogDigest(catalog)) throw new Error('Invalid routing binding');

  const skills = new Map(catalog.skills.map((skill) => [skill.id, skill]));
  const seen = new Set();
  for (const rule of policy.rules) {
    const skill = skills.get(rule.skillId);
    if (!skill || seen.has(rule.skillId) || skill.revision !== rule.revision ||
        skill.contentDigest !== rule.contentDigest) throw new Error('Invalid routing binding');
    seen.add(rule.skillId);
  }
  const wanted = request.topics.filter((topic) => !request.coveredTopics.includes(topic)).sort();
  const candidates = policy.rules.filter((rule) =>
    skills.get(rule.skillId)?.stages.includes(request.stage) &&
    rule.topics.some((topic) => wanted.includes(topic))
  ).map((rule) => ({
    skillId: rule.skillId, revision: rule.revision, contentDigest: rule.contentDigest,
    topics: rule.topics.filter((topic) => wanted.includes(topic)).sort()
  })).sort((a, b) => a.skillId < b.skillId ? -1 : a.skillId > b.skillId ? 1 : 0);

  /** @type {Rule[][]} */
  const choices = [[]];
  for (let i = 0; i < candidates.length; i++) {
    choices.push([candidates[i]]);
    for (let j = i + 1; j < candidates.length; j++) choices.push([candidates[i], candidates[j]]);
  }
  /** @param {Rule[]} choice */
  const covered = (choice) => new Set(choice.flatMap((candidate) => candidate.topics));
  choices.sort((a, b) => covered(b).size - covered(a).size || a.length - b.length ||
    (a.map((rule) => rule.skillId).join('\0') < b.map((rule) => rule.skillId).join('\0') ? -1 :
      a.map((rule) => rule.skillId).join('\0') > b.map((rule) => rule.skillId).join('\0') ? 1 : 0));
  const chosen = choices[0];
  const matched = covered(chosen);
  return { candidates: chosen, missingTopics: wanted.filter((topic) => !matched.has(topic)) };
}
