import { describe, expect, it } from 'vitest';
import { dryRun } from '../src/dry-run.mjs';
import { control } from './fixtures.mjs';

/** @param {number} number @param {string} title @param {string} body */
function issue(number, title, body = '## Dependencies\n- None') {
  return {
    number, title, body, state: 'open', stateReason: null, nativePrerequisites: [],
    nativeChildren: [], children: [], ownership: 'unclaimed', completion: 'unknown'
  };
}
const inventory = () => ({
  complete: true, repository: 'example/repo',
  issues: [issue(1, '[RA-1] Blocked', '## Dependencies\n- #2'),
    issue(2, '[RA-2] Ready'), issue(3, 'Unranked')]
});
const footprints = [
  { issueNumber: 1, paths: ['src/a'], semantic: [] },
  { issueNumber: 2, paths: ['src/b'], semantic: [] },
  { issueNumber: 3, paths: ['src/c'], semantic: [] }
];

describe('synthetic dry-run composition', () => {
  it('proposes dependency-first candidates without mutating input', () => {
    const data = inventory();
    const before = structuredClone(data);
    const result = dryRun(data, [], { ...control, paused: false }, footprints);
    expect(result.selected).toEqual([2, 3]);
    expect(result.decisions.find((decision) => decision.issueNumber === 1)?.reasons).toContain('dependency-not-ready');
    expect(data).toEqual(before);
  });

  it('holds all proposals while paused, including otherwise eligible work', () => {
    const result = dryRun(inventory(), [], control, footprints);
    expect(result.selected).toEqual([]);
    expect(result.remainingSlots).toBe(3);
    expect(result.decisions.every((decision) => decision.status === 'held')).toBe(true);
    expect(result.decisions.find((decision) => decision.issueNumber === 2)?.reasons).toContain('paused');
  });

  it('retains existing active reservations in paused capacity', () => {
    const result = dryRun(inventory(), [
      { issueNumber: 8, status: 'planning', footprint: { paths: ['src/other'], semantic: [] } }
    ], control, footprints);
    expect(result.selected).toEqual([]);
    expect(result.activeCount).toBe(1);
    expect(result.remainingSlots).toBe(2);
  });

  it('preserves priority ordering independently of issue-number order', () => {
    const data = {
      ...inventory(), issues: [issue(1, '[RA-9] Later'), issue(10, '[RA-2] Earlier')]
    };
    const result = dryRun(data, [], { ...control, paused: false }, [
      { issueNumber: 1, paths: ['src/a'], semantic: [] },
      { issueNumber: 10, paths: ['src/b'], semantic: [] }
    ]);
    expect(result.selected).toEqual([10, 1]);
  });

  it('rejects invalid controls, incomplete inventory and invalid reservations', () => {
    expect(() => dryRun(inventory(), [], { ...control, mode: 'reconcile' }, footprints)).toThrow();
    expect(() => dryRun({ ...inventory(), complete: false }, [], control, footprints)).toThrow();
    expect(() => dryRun(inventory(), [{ issueNumber: 0, status: 'planning', footprint: null }], control, footprints)).toThrow();
  });
});
