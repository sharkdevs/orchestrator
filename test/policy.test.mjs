import { describe, expect, it } from 'vitest';
import { normalizeInventory } from '../src/intake.mjs';
import { selectFrontier } from '../src/policy.mjs';

/** @typedef {{
 *   issueNumber: number,
 *   status: 'planning' | 'implementing' | 'ci' | 'review' | 'repair' |
 *     'dispatch-unknown' | 'verified-awaiting-owner-merge',
 *   footprint: {paths: string[], semantic: string[]} | null
 * }} Reservation */

/** @param {number} number @param {string} title @param {string} body @param {'open' | 'closed'} state
 * @returns {import('../src/intake.mjs').Issue} */
function issue(number, title, body = '## Dependencies\n- None', state = 'open') {
  return {
    number, title, body, state,
    stateReason: state === 'closed' ? 'completed' : null,
    nativePrerequisites: [], nativeChildren: [], children: /** @type {number[]} */ ([]), ownership: 'unclaimed',
    completion: state === 'closed' ? 'confirmed' : 'unknown'
  };
}

/** @param {ReturnType<typeof issue>[]} issues */
function items(issues) {
  return normalizeInventory({ complete: true, repository: 'example/repo', issues }).items;
}

describe('ready frontier policy', () => {
  it('does not select unknown-child work or count it as completed', () => {
    const source = [
      { ...issue(1, '[RA-1] Unknown children'), children: null },
      issue(2, '[RA-2] Depends on open item', '## Dependencies\n- #1'),
      issue(3, '[RA-3] Independent'),
      { ...issue(4, '[RA-4] Closed unknown', '## Dependencies\n- None', 'closed'), children: null },
      issue(5, '[RA-5] Depends on closed item', '## Dependencies\n- #4')
    ];
    const options = { footprints: [
      { issueNumber: 1, paths: ['src/open.mjs'], semantic: [] },
      { issueNumber: 3, paths: ['src/independent.mjs'], semantic: [] },
      { issueNumber: 5, paths: ['src/dependent.mjs'], semantic: [] }
    ] };
    expect(selectFrontier(items(source), [], options).selected).toEqual([3]);
    source[3].children = [];
    expect(selectFrontier(items(source), [], options).selected).toEqual([3, 5]);
  });

  it('holds a parent with external native children while independent work proceeds', () => {
    const inventory = items([
      { ...issue(1, '[RA-1] Parent'), nativeChildren: [{ repository: 'other/repo', number: 2 }] },
      issue(2, '[RA-2] Independent')
    ]);
    const result = selectFrontier(inventory, [], {
      footprints: [{ issueNumber: 2, paths: ['src/independent.mjs'], semantic: [] }]
    });
    expect(inventory[0].kind).toBe('parent');
    expect(result.selected).toEqual([2]);
    expect(result.decisions.find((entry) => entry.issueNumber === 1)?.status).toBe('held');
    expect(() => selectFrontier([
      { ...inventory[0], blockers: [] }, inventory[1]
    ], [], { footprints: [] })).toThrow('INVALID_POLICY');
  });

  it('rejects inconsistent local native child records', () => {
    const inventory = items([
      { ...issue(1, '[RA-1] Parent'), nativeChildren: [{ repository: 'example/repo', number: 2 }] },
      issue(2, '[RA-2] Child')
    ]);
    expect(() => selectFrontier([
      { ...inventory[0], children: [] }, inventory[1]
    ], [], { footprints: [] })).toThrow('INVALID_POLICY');
    expect(() => selectFrontier([
      { ...inventory[0], nativeChildren: [...inventory[0].nativeChildren, ...inventory[0].nativeChildren] },
      inventory[1]
    ], [], { footprints: [] })).toThrow('INVALID_POLICY');
  });

  it('orders dependency-ready RA work first and lets untagged work follow', () => {
    const inventory = items([
      issue(20, '[RA-4b] Later suffix'),
      issue(3, 'Untyped work'),
      issue(8, '[RA-2] Depends on unready work', '## Dependencies\n- #20'),
      issue(2, '[RA-4a] Earlier suffix'),
      issue(10, '[RA-4] Parent identifier')
    ]);
    expect(selectFrontier(inventory, [], {
      maxActive: 3,
      footprints: [
        { issueNumber: 2, paths: ['src/a.mjs'], semantic: [] },
        { issueNumber: 10, paths: ['src/b.mjs'], semantic: [] },
        { issueNumber: 20, paths: ['src/c.mjs'], semantic: [] },
        { issueNumber: 3, paths: ['docs/readme.md'], semantic: [] }
      ]
    }).selected).toEqual([10, 2, 20]);
  });

  it('requires verified completed dependencies and holds a cycle and its descendant', () => {
    const inventory = items([
      issue(1, '[RA-1] Cycle A', '## Dependencies\n- #2', 'closed'),
      issue(2, '[RA-2] Cycle B', '## Dependencies\n- #1', 'closed'),
      issue(3, '[RA-3] Downstream', '## Dependencies\n- #1'),
      issue(4, '[RA-4] Ready'),
      issue(5, '[RA-5] Depends on ready', '## Dependencies\n- #4'),
      issue(6, '[RA-6] Not a completion proof', '## Dependencies\n- None', 'closed')
    ]);
    const result = selectFrontier(inventory, [], {
      footprints: [
        { issueNumber: 4, paths: ['src/ready.mjs'], semantic: [] },
        { issueNumber: 5, paths: ['src/dependent.mjs'], semantic: [] }
      ]
    });
    expect(result.selected).toEqual([4]);
    expect(result.decisions.find((entry) => entry.issueNumber === 5)?.reasons).toContain('dependency-not-ready');
    expect(result.decisions.find((entry) => entry.issueNumber === 1)?.reasons).toContain('dependency-not-ready');
  });

  it('does not accept a completed parent until every child is complete', () => {
    const inventory = items([
      { ...issue(1, '[RA-1] Completed parent', '## Dependencies\n- None', 'closed'), children: [2] },
      issue(2, '[RA-2] Open child'),
      issue(3, '[RA-3] Depends on parent', '## Dependencies\n- #1')
    ]);
    const result = selectFrontier(inventory, [], {
      footprints: [{ issueNumber: 3, paths: ['src/dependent.mjs'], semantic: [] }]
    });
    expect(inventory.find((entry) => entry.number === 1)?.available).toBe(true);
    expect(result.selected).toEqual([2]);
    expect(result.decisions.find((entry) => entry.issueNumber === 3)?.reasons).toContain('dependency-not-ready');
  });

  it('holds parents, owned items, malformed rank and blockers', () => {
    const inventory = items([
      issue(1, '[RA-0] Invalid'),
      { ...issue(2, '[RA-2] External'), ownership: 'external' },
      { ...issue(3, '[RA-3] Parent'), children: [99] },
      issue(4, '[RA-0] Blocked')
    ]);
    const result = selectFrontier(inventory, [], {
      footprints: [{ issueNumber: 4, paths: ['src/a'], semantic: [] }]
    });
    expect(result.selected).toEqual([]);
    expect(result.decisions.every((entry) => entry.status === 'held')).toBe(true);
  });

  it('counts active phases, releases only merge-waiting slots and retains reservations', () => {
    const inventory = items([issue(1, '[RA-1] Existing'), issue(2, '[RA-2] Next')]);
    const reservations = /** @type {Reservation[]} */ ([
      { issueNumber: 90, status: 'implementing', footprint: { paths: ['src/shared.mjs'], semantic: [] } },
      { issueNumber: 91, status: 'verified-awaiting-owner-merge', footprint: { paths: ['src/other.mjs'], semantic: [] } }
    ]);
    const result = selectFrontier(inventory, reservations, {
      footprints: [
        { issueNumber: 1, paths: ['src/new-one.mjs'], semantic: [] },
        { issueNumber: 2, paths: ['src/new-two.mjs'], semantic: [] }
      ]
    });
    expect(result.activeCount).toBe(1);
    expect(result.selected).toEqual([1, 2]);
    expect(result.remainingSlots).toBe(0);
    const conflict = selectFrontier(inventory, [
      ...reservations,
      { issueNumber: 92, status: 'verified-awaiting-owner-merge', footprint: { paths: ['src/a'], semantic: [] } }
    ], { footprints: [{ issueNumber: 1, paths: ['src/a/file.mjs'], semantic: [] }] });
    expect(conflict.decisions.find((entry) => entry.issueNumber === 1)?.reasons).toContain('reservation-conflict');
  });

  it('treats unknown and empty footprints as conflicting, with a hard three-slot cap', () => {
    const inventory = items(Array.from({ length: 5 }, (_, i) => issue(i + 1, `[RA-${i + 1}] Work`)));
    const first = selectFrontier(inventory, [], { maxActive: 3 });
    expect(first.selected).toEqual([1]);
    expect(first.decisions.find((entry) => entry.issueNumber === 2)?.reasons).toContain('reservation-conflict');
    const active = /** @type {Reservation[]} */ ([1, 2, 3].map((issueNumber) => ({
      issueNumber, status: /** @type {'review'} */ ('review'),
      footprint: { paths: [`src/${issueNumber}.mjs`], semantic: [] }
    })));
    expect(selectFrontier(inventory, active).selected).toEqual([]);
    expect(() => selectFrontier(inventory, [], { maxActive: 4 })).toThrow('INVALID_POLICY');
  });

  it('rejects duplicate and malformed reservation state', () => {
    const inventory = items([issue(1, '[RA-1] Work')]);
    const invalidAvailability = structuredClone(inventory);
    invalidAvailability[0].available = true;
    expect(() => selectFrontier(invalidAvailability, [])).toThrow('INVALID_POLICY');
    const invalidKind = structuredClone(inventory);
    invalidKind[0].kind = 'parent';
    expect(() => selectFrontier(invalidKind, [])).toThrow('INVALID_POLICY');
    expect(() => selectFrontier(inventory, /** @type {Reservation[]} */ ([
      { issueNumber: 9, status: /** @type {'review'} */ ('review'), footprint: null },
      { issueNumber: 9, status: /** @type {'implementing'} */ ('implementing'), footprint: null }
    ]))).toThrow('INVALID_POLICY');
    expect(() => selectFrontier(inventory, /** @type {Reservation[]} */ ([
      { issueNumber: 9, status: /** @type {'review'} */ ('review'),
        footprint: { paths: ['../secret'], semantic: [] } }
    ]))).toThrow('INVALID_POLICY');
    expect(() => selectFrontier(inventory, [], { footprints: [
      { issueNumber: 1, paths: ['src/\ud800'], semantic: [] }
    ] })).toThrow('INVALID_POLICY');
  });

  it('allows disjoint path siblings but blocks semantic overlap case-insensitively', () => {
    const inventory = items([
      issue(1, '[RA-1] Disjoint'),
      issue(2, '[RA-2] Semantic conflict')
    ]);
    const result = selectFrontier(inventory, [
      { issueNumber: 90, status: /** @type {'implementing'} */ ('implementing'),
        footprint: { paths: ['src/owned/file.mjs'], semantic: ['billing'] } }
    ], { footprints: [
      { issueNumber: 1, paths: ['src/sibling/file.mjs'], semantic: [] },
      { issueNumber: 2, paths: ['src/other.mjs'], semantic: ['BILLING'] }
    ] });
    expect(result.selected).toEqual([1]);
    expect(result.decisions.find((entry) => entry.issueNumber === 2)?.reasons).toContain('reservation-conflict');
  });
});
