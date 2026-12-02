import { describe, expect, it } from 'vitest';
import { evaluateEvidence } from '../src/evidence.mjs';
import { evidence } from './fixtures.mjs';

const kinds = [
  ['ci', 'trusted-ci'], ['plan-critique', 'independent-agent'],
  ['implementation-critique', 'independent-agent'],
  ['verification-critique', 'independent-agent'], ['review', 'copilot-review']
];
const records = () => kinds.map(([kind, producer], index) => ({
  ...structuredClone(evidence), kind, producer, id: `evidence-${index}`, sourceId: index + 1
}));
const input = (/** @type {unknown[]} */ entries, binding = evidence.binding) =>
  ({ binding, evidence: entries });

describe('synthetic evidence binding evaluation', () => {
  it('accepts a complete matching set and treats dependency order as irrelevant', () => {
    const binding = { ...evidence.binding, dependencies: [
      { issueNumber: 5, revision: 'a'.repeat(40) }, { issueNumber: 7, revision: 'b'.repeat(40) }
    ] };
    const entries = records().map((entry) => ({
      ...entry, binding: { ...binding, dependencies: [...binding.dependencies].reverse() }
    }));
    expect(evaluateEvidence(input(entries, binding))).toEqual({ complete: true, blockers: [] });
  });

  it('holds missing, duplicate and unsuccessful required evidence', () => {
    expect(evaluateEvidence(input(records().slice(1)))).toEqual({ complete: false, blockers: ['missing-evidence'] });
    expect(evaluateEvidence(input([...records(), records()[0]]))).toEqual({ complete: false, blockers: ['duplicate-evidence'] });
    for (const outcome of ['pending', 'failure', 'cancelled', 'incomplete']) {
      const entries = records();
      entries[0].outcome = outcome;
      expect(evaluateEvidence(input(entries))).toEqual({ complete: false, blockers: ['unsuccessful-evidence'] });
    }
  });

  it('holds evidence bound to a different scope, head, base, policy or prerequisite', () => {
    const changes = [
      { issueNumber: 24 }, { scopeDigest: 'c'.repeat(64) }, { head: 'c'.repeat(40) },
      { directBase: 'c'.repeat(40) }, { ultimateBase: 'c'.repeat(40) },
      { policyDigest: 'c'.repeat(64) }, { dependencies: [] }
    ];
    for (const patch of changes) {
      const entries = records();
      entries[0].binding = { ...entries[0].binding, ...patch };
      expect(evaluateEvidence(input(entries))).toEqual({ complete: false, blockers: ['stale-evidence'] });
    }
  });

  it('rejects malformed or executable input without leaking payloads', () => {
    for (const value of [
      'SYNTHETIC_PRIVATE_SENTINEL',
      { binding: evidence.binding, evidence: records(), extra: 'SYNTHETIC_PRIVATE_SENTINEL' },
      input([{ ...records()[0], producer: 'writer' }]),
      input(records(), { ...evidence.binding, head: 'invalid' })
    ]) {
      expect(() => evaluateEvidence(value)).toThrow(/^Invalid evidence input$/);
    }
  });

  it('rejects getters without executing them', () => {
    let invoked = false;
    const value = input(records());
    Object.defineProperty(value, 'binding', {
      enumerable: true, get() { invoked = true; return evidence.binding; }
    });
    expect(() => evaluateEvidence(value)).toThrow('Invalid evidence input');
    expect(invoked).toBe(false);
    const entries = records();
    Object.defineProperty(entries, 0, {
      enumerable: true, get() { invoked = true; return evidence; }
    });
    expect(() => evaluateEvidence(input(entries))).toThrow('Invalid evidence input');
    expect(invoked).toBe(false);
  });
});
