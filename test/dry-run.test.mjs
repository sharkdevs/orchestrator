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
    const decisions = dryRun(data, [], { ...control, paused: false }, footprints);
    expect(decisions.filter((decision) => decision.status === 'selected').map((decision) => decision.issueNumber))
      .toEqual([2, 3]);
    expect(decisions.find((decision) => decision.issueNumber === 1)?.reasons).toContain('dependency-not-ready');
    expect(data).toEqual(before);
  });

  it('holds all proposals while paused, including otherwise eligible work', () => {
    const decisions = dryRun(inventory(), [], control, footprints);
    expect(decisions.every((decision) => decision.status === 'held')).toBe(true);
    expect(decisions.find((decision) => decision.issueNumber === 2)?.reasons).toContain('paused');
  });

  it('rejects invalid controls, incomplete inventory and invalid reservations', () => {
    expect(() => dryRun(inventory(), [], { ...control, mode: 'reconcile' }, footprints)).toThrow();
    expect(() => dryRun({ ...inventory(), complete: false }, [], control, footprints)).toThrow();
    expect(() => dryRun(inventory(), [{ issueNumber: 0, status: 'planning', footprint: null }], control, footprints)).toThrow();
  });
});
