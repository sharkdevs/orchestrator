import { describe, expect, it } from 'vitest';
import { assertContract, parseContract } from '../src/contract.mjs';
import { validContracts, workItem, plan, evidence, control, skillCatalog } from './fixtures.mjs';

describe('versioned contracts', () => {
  it('parses valid serialized contracts and rejects oversized input before parsing', () => {
    expect(parseContract('workItem', JSON.stringify(workItem))).toEqual(workItem);
    expect(() => parseContract('workItem', ' '.repeat(262145))).toThrow(/^Invalid serialized contract$/);
    expect(() => parseContract('workItem', '{distinctive-private-fixture')).toThrow(/^Invalid serialized contract$/);
    expect(() => parseContract('workItem', null)).toThrow(/^Invalid serialized contract$/);
  });

  for (const [kind, value] of Object.entries(validContracts)) {
    it(`accepts a bounded ${kind} without modifying the input`, () => {
      const before = structuredClone(value);
      expect(() => assertContract(kind, value)).not.toThrow();
      expect(value).toEqual(before);
    });

    it(`rejects missing versions and extra fields in ${kind}`, () => {
      expect(() => assertContract(kind, { ...value, schemaVersion: undefined })).toThrow();
      expect(() => assertContract(kind, { ...value, schemaVersion: 2 })).toThrow();
      expect(() => assertContract(kind, { ...value, token: 'synthetic-private-marker' })).toThrow();
    });
  }

  it('distinguishes explicit empty prerequisites from missing metadata', () => {
    expect(() => assertContract('workItem', { ...workItem, prerequisites: [] })).not.toThrow();
    expect(() => assertContract('workItem', { ...workItem, prerequisites: undefined })).toThrow();
    expect(() => assertContract('workItem', { ...workItem, prerequisites: [23] })).toThrow();
    expect(() => assertContract('workItem', { ...workItem, prerequisites: [5, 5] })).toThrow();
  });

  it('rejects unsafe resource paths and duplicate dependency identities', () => {
    for (const path of ['../secret', '/absolute', 'src/../secret', '.', 'a//b', 'a\\b', 'a/./b', 'a\n']) {
      expect(() => assertContract('plan', {
        ...plan, resources: { paths: [path], semantic: [] }
      })).toThrow();
    }
    expect(() => assertContract('plan', {
      ...plan,
      dependencies: [
        { issueNumber: 5, revision: 'a'.repeat(40) },
        { issueNumber: 5, revision: 'c'.repeat(40) }
      ]
    })).toThrow();
  });

  it('requires an explicitly inactive control input with bounded resources', () => {
    expect(() => assertContract('control', { ...control, mode: 'reconcile' })).toThrow();
    expect(() => assertContract('control', { ...control, maxActive: 4 })).toThrow();
    for (const limit of [-1, 0, NaN, Infinity, 1.5, 1000001]) {
      expect(() => assertContract('control', {
        ...control, limits: { ...control.limits, attempts: limit }
      })).toThrow();
    }
  });

  it('requires complete revision bindings and valid evidence producer pairs', () => {
    expect(() => assertContract('evidence', {
      ...evidence, binding: { ...evidence.binding, head: 'master' }
    })).toThrow();
    expect(() => assertContract('evidence', { ...evidence, producer: 'writer' })).toThrow();
    expect(() => assertContract('evidence', {
      ...evidence, kind: 'review', producer: 'independent-agent'
    })).toThrow();
  });

  it('keeps skills immutable and rejects executable or unreviewed catalog entries', () => {
    for (const patch of [{ revision: 'main' }, { install: 'run-me' }, { source: 'other/skills' }]) {
      expect(() => assertContract('skillCatalog', {
        ...skillCatalog, skills: [{ ...skillCatalog.skills[0], ...patch }]
      })).toThrow();
    }
  });

  it('does not echo untrusted input or accept prototype-bearing objects', () => {
    expect(() => assertContract('workItem', {
      ...workItem, token: 'distinctive-private-fixture'
    })).toThrowError(/^Invalid workItem contract$/);
    expect(() => assertContract('workItem', Object.assign(Object.create({}), workItem))).toThrow();
    expect(() => assertContract('workItem', JSON.parse(
      JSON.stringify(workItem).replace('{"schemaVersion"', '{"__proto__":{},"schemaVersion"')
    ))).toThrow();
  });

  it('rejects getters without invoking them and bounds recursive input', () => {
    let invoked = false;
    const getter = { ...workItem };
    Object.defineProperty(getter, 'scopeDigest', {
      enumerable: true,
      get() { invoked = true; return workItem.scopeDigest; }
    });
    expect(() => assertContract('workItem', getter)).toThrow();
    expect(invoked).toBe(false);
    /** @type {Record<string, unknown>} */
    const cyclic = {};
    cyclic.self = cyclic;
    expect(() => assertContract('workItem', cyclic)).toThrow(/^Invalid workItem contract$/);
    expect(() => assertContract('private-kind-marker', {})).toThrow(/^Unsupported contract kind$/);
  });

  it('rejects sparse arrays with non-index properties masquerading as JSON', () => {
    const prerequisites = [5, 9];
    delete prerequisites[0];
    Object.defineProperty(prerequisites, 'extra', { value: 7, enumerable: true });
    expect(() => assertContract('workItem', { ...workItem, prerequisites })).toThrow();
  });
});
