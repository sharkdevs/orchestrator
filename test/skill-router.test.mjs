import { describe, expect, it } from 'vitest';
import { catalogDigest, routeSkills } from '../src/skill-router.mjs';
import { skillCatalog } from './fixtures.mjs';
import exampleCatalog from '../skill-catalog.example.json' with { type: 'json' };
import examplePolicy from '../skill-routing.example.json' with { type: 'json' };

const ui = { ...skillCatalog.skills[0], stages: ['implementation', 'ui'] };
const testSkill = { ...ui, id: 'synthetic-testing' };
const combined = { ...ui, id: 'synthetic-combined' };
const catalog = { schemaVersion: 1, skills: [ui, testSkill, combined] };
const rules = [
  { skillId: ui.id, revision: ui.revision, contentDigest: ui.contentDigest, topics: ['ui'] },
  { skillId: testSkill.id, revision: testSkill.revision, contentDigest: testSkill.contentDigest, topics: ['testing'] },
  { skillId: combined.id, revision: combined.revision, contentDigest: combined.contentDigest, topics: ['ui', 'testing'] }
];
/** @param {typeof catalog} source @param {typeof rules} entries */
const policy = async (source = catalog, entries = rules) => ({
  schemaVersion: 1, catalogDigest: await catalogDigest(source), rules: entries
});
const request = { stage: 'implementation', topics: ['ui', 'testing'], coveredTopics: [] };

describe('metadata-only skill routing', () => {
  it('keeps the published empty policy bound and reports unavailable requested skills', async () => {
    expect(await routeSkills(exampleCatalog, examplePolicy, {
      stage: 'ui', topics: ['ui'], coveredTopics: []
    })).toEqual({ candidates: [], missingTopics: ['ui'] });
  });

  it('prefers one skill covering requested topics and returns immutable identity', async () => {
    const result = await routeSkills(catalog, await policy(), request);
    expect(result).toEqual({
      candidates: [{
        skillId: combined.id, revision: combined.revision,
        contentDigest: combined.contentDigest, topics: ['testing', 'ui']
      }],
      missingTopics: []
    });
  });

  it('skips repository-covered topics and reports missing ones rather than loading anything', async () => {
    const result = await routeSkills(catalog, await policy(catalog, rules.slice(0, 1)), {
      stage: 'ui', topics: ['ui', 'architecture', 'testing'], coveredTopics: ['ui']
    });
    expect(result).toEqual({ candidates: [], missingTopics: ['architecture', 'testing'] });
    expect(await routeSkills({ schemaVersion: 1, skills: [] }, await policy({ schemaVersion: 1, skills: [] }, []), {
      stage: 'ui', topics: [], coveredTopics: []
    })).toEqual({ candidates: [], missingTopics: [] });
  });

  it('is deterministic with reordered catalog and policy entries', async () => {
    const shuffled = { ...catalog, skills: [...catalog.skills].reverse() };
    const original = await routeSkills(catalog, await policy(), request);
    expect(await routeSkills(shuffled, await policy(shuffled, [...rules].reverse()), request)).toEqual(original);
  });

  it('binds policy to the catalog and rejects invalid or duplicate rules and topics', async () => {
    await expect(routeSkills({ ...catalog, skills: [ui] }, await policy(), request)).rejects.toThrow();
    await expect(routeSkills({
      ...catalog, skills: [{ ...ui, description: 'changed' }, testSkill, combined]
    }, await policy(), request)).rejects.toThrow('Invalid routing binding');
    await expect(routeSkills(catalog, await policy(catalog, [...rules, rules[0]]), request)).rejects.toThrow();
    await expect(routeSkills(catalog, await policy(catalog, [{
      ...rules[0], skillId: 'missing'
    }]), request)).rejects.toThrow();
    await expect(routeSkills(catalog, await policy(catalog, [{
      ...rules[0], revision: 'f'.repeat(40)
    }]), request)).rejects.toThrow();
    await expect(routeSkills(catalog, await policy(), { ...request, topics: ['ui', 'ui'] })).rejects.toThrow();
    await expect(routeSkills(catalog, await policy(), { ...request, topics: ['private-sentinel'] })).rejects.toThrow();
  });

  it('does not select skills outside their declared stage and limits selected candidates', async () => {
    const result = await routeSkills(catalog, await policy(), {
      stage: 'debugging', topics: ['ui'], coveredTopics: []
    });
    expect(result).toEqual({ candidates: [], missingTopics: ['ui'] });
    const split = await routeSkills(catalog, await policy(catalog, rules.slice(0, 2)), request);
    expect(split.candidates.map((candidate) => candidate.skillId)).toEqual(['synthetic-testing', 'synthetic-ui']);
  });

  it('uses the validated snapshot even if the caller mutates inputs while hashing', async () => {
    const source = structuredClone(catalog);
    const selectedPolicy = await policy(source);
    const selectedRequest = structuredClone(request);
    const pending = routeSkills(source, selectedPolicy, selectedRequest);
    selectedPolicy.rules[2].skillId = 'changed-after-validation';
    selectedRequest.topics.length = 0;
    expect((await pending).candidates[0].skillId).toBe('synthetic-combined');
  });
});
