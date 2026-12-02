import { describe, expect, it } from 'vitest';
import { normalizeInventory } from '../src/intake.mjs';

/** @param {number} number @param {string} body @returns {import('../src/intake.mjs').Issue} */
const issue = (number, body = '## Dependencies\n- None') => ({
  number,
  title: `[RA-${number}] Synthetic feature`,
  body,
  state: 'open',
  stateReason: null,
  nativePrerequisites: [],
  nativeChildren: [],
  children: [],
  ownership: 'unclaimed',
  completion: 'unknown'
});

const inventory = (/** @type {ReturnType<typeof issue>[]} */ issues) => ({
  complete: true, repository: 'example/repo', issues
});

describe('intake inventory', () => {
  it('normalizes numeric RA ranks and designated CRLF dependency sections only', () => {
    const items = [
      { ...issue(20, 'Mention #99\r\n\r\n## Dependencies\r\n- [#7](https://github.com/example/repo/issues/7)\r\n- #8\r\n\r\n## Notes\r\n#44'), title: '[RA-04h] Example' },
      issue(7),
      issue(8),
      { ...issue(21), title: 'Untitled example' }
    ];
    const result = normalizeInventory(inventory(items));
    expect(result.items.find((item) => item.number === 20)).toMatchObject({
      rank: { number: 4, suffix: 'h' },
      prerequisites: [7, 8],
      blockers: []
    });
    expect(result.items.find((item) => item.number === 21)?.rank).toBeNull();
  });

  it('does not silently invent empty prerequisites or merge conflicting declarations', () => {
    const items = [
      issue(1, 'No dependency section'),
      issue(2, '## Dependencies\n- Some upstream work'),
      { ...issue(3, '## Dependencies\n- None'), nativePrerequisites: [{ repository: 'example/repo', number: 1 }] },
      issue(4, '## Dependencies\n- #999'),
      issue(5, '## Dependencies\n- #5'),
      issue(6, '## Dependencies\n- None\n## Dependencies\n- #1')
    ];
    const byId = new Map(normalizeInventory(inventory(items)).items.map((item) => [item.number, item]));
    expect(byId.get(1)?.blockers).toContain('dependencies-unknown');
    expect(byId.get(2)?.blockers).toContain('dependencies-unknown');
    expect(byId.get(3)?.blockers).toContain('dependencies-conflict');
    expect(byId.get(4)?.blockers).toContain('missing-prerequisite');
    expect(byId.get(5)?.blockers).toContain('self-dependency');
    expect(byId.get(6)?.blockers).toContain('dependencies-unknown');
  });

  it('holds a missing body and its dependents while allowing independent work', () => {
    const items = [
      { ...issue(1), body: null, nativePrerequisites: [{ repository: 'example/repo', number: 2 }] },
      issue(2),
      issue(3, '## Dependencies\n- #1'),
      issue(4)
    ];
    const byId = new Map(normalizeInventory(inventory(items)).items.map((item) => [item.number, item]));
    expect(byId.get(1)).toMatchObject({ prerequisites: [2] });
    expect(byId.get(1)?.blockers).toContain('dependencies-unknown');
    expect(byId.get(3)?.blockers).toContain('blocked-prerequisite');
    expect(byId.get(2)?.blockers).toEqual([]);
    expect(byId.get(4)?.blockers).toEqual([]);
  });

  it('holds unknown legacy children and affected dependents without discarding native children', () => {
    const items = [
      { ...issue(1), children: null, nativeChildren: [{ repository: 'example/repo', number: 2 }] },
      issue(2),
      issue(3, '## Dependencies\n- #1'),
      issue(4),
      { ...issue(5), children: null }
    ];
    const byId = new Map(normalizeInventory(inventory(items)).items.map((item) => [item.number, item]));
    expect(byId.get(1)).toMatchObject({ kind: 'parent', children: [2] });
    expect(byId.get(1)?.blockers).toContain('children-unknown');
    expect(byId.get(3)?.blockers).toContain('blocked-prerequisite');
    expect(byId.get(2)?.blockers).toEqual([]);
    expect(byId.get(4)?.blockers).toEqual([]);
    expect(byId.get(5)?.blockers).toContain('children-unknown');
  });

  it('treats a closed duplicate as uncompleted even with a completion claim', () => {
    const result = normalizeInventory(inventory([
      { ...issue(1), state: 'closed', stateReason: 'duplicate', completion: 'confirmed' },
      issue(2, '## Dependencies\n- #1')
    ]));
    expect(result.items[0].blockers).toContain('closed-not-completed');
    expect(result.items[0].available).toBe(false);
    expect(result.items[1].blockers).toContain('blocked-prerequisite');
  });

  it('identifies parents, externally owned tasks and unproven closed outcomes', () => {
    const items = [
      { ...issue(1), children: [2] },
      { ...issue(2), ownership: 'external' },
      { ...issue(3), state: 'closed', stateReason: 'not_planned' },
      { ...issue(4), state: 'closed', stateReason: 'completed' },
      { ...issue(5), state: 'closed', stateReason: 'completed', completion: 'confirmed' }
    ];
    const result = normalizeInventory(inventory(items));
    expect(result.items[0]).toMatchObject({ kind: 'parent' });
    expect(result.items[1].blockers).toContain('externally-owned');
    expect(result.items[2].blockers).toContain('closed-not-completed');
    expect(result.items[3].blockers).toContain('completion-unverified');
    expect(result.items[4].available).toBe(true);
  });

  it('fails closed on incomplete pagination, malformed input and duplicate identities', () => {
    expect(() => normalizeInventory({ ...inventory([]), complete: false })).toThrow(/incomplete inventory/i);
    expect(() => normalizeInventory(inventory([issue(1), issue(1)]))).toThrow(/duplicate issue/i);
    expect(normalizeInventory(inventory([{ ...issue(1), children: [99] }])).items[0].blockers).toContain('missing-child');
    expect(() => normalizeInventory(inventory([{ ...issue(1), ownership: 'unknown' }]))).toThrow(/invalid issue/i);
  });

  it('keeps normalized output deterministic and does not mutate input', () => {
    const input = inventory([issue(10), issue(2), issue(4)]);
    const copy = structuredClone(input);
    expect(normalizeInventory(input)).toEqual(normalizeInventory({ ...input, issues: [...input.issues].reverse() }));
    expect(input).toEqual(copy);
  });

  it('rejects cross-repository links and does not parse headings inside code blocks', () => {
    const result = normalizeInventory(inventory([
      issue(1, '## Dependencies\n- [#2](https://github.com/other/repo/issues/2)'),
      issue(2, '```\n## Dependencies\n- None\n```')
    ]));
    expect(result.items[0].blockers).toContain('dependencies-unknown');
    expect(result.items[1].blockers).toContain('dependencies-unknown');
  });

  it('does not interpret headings inside comments or improperly closed fences', () => {
    const result = normalizeInventory(inventory([
      issue(1, '<!--\n## Dependencies\n- None\n-->\n## Notes'),
      issue(2, '````\n```\n## Dependencies\n- None\n````'),
      issue(3, '<!-- leading marker -->\n## Dependencies\n- None')
    ]));
    expect(result.items[0].blockers).toContain('dependencies-unknown');
    expect(result.items[1].blockers).toContain('dependencies-unknown');
    expect(result.items[2].prerequisites).toEqual([]);
  });

  it('retains explicit native links and ownership when legacy metadata is unknown', () => {
    const result = normalizeInventory(inventory([
      { ...issue(1, 'No dependency section'), ownership: 'managed',
        nativePrerequisites: [{ repository: 'example/repo', number: 2 }] },
      issue(2),
      { ...issue(3), nativePrerequisites: [{ repository: 'other/repo', number: 2 }] }
    ]));
    expect(result.items[0]).toMatchObject({
      ownership: 'managed', prerequisites: [2], blockers: ['dependencies-unknown']
    });

    expect(result.items[2].nativePrerequisites).toEqual([{ repository: 'other/repo', number: 2 }]);
    expect(result.items[2].blockers).toContain('external-prerequisite');
  });

  it('unions local native children with legacy children and preserves external identities', () => {
      const result = normalizeInventory(inventory([
        { ...issue(1), children: [2], nativeChildren: [
          { repository: 'EXAMPLE/REPO', number: 2 },
          { repository: 'other/repo', number: 2 }
        ] },
        issue(2),
        issue(3, '## Dependencies\n- #1')
      ]));
      const byId = new Map(result.items.map((item) => [item.number, item]));
      expect(byId.get(1)).toMatchObject({
        kind: 'parent', children: [2],
        nativeChildren: [
          { repository: 'example/repo', number: 2 },
          { repository: 'other/repo', number: 2 }
        ]
      });
      expect(byId.get(1)?.blockers).toContain('external-child');
      expect(byId.get(3)?.blockers).toContain('blocked-prerequisite');
      expect(byId.get(2)?.blockers).toEqual([]);
  });

  it('holds parents with missing or self native children and rejects unknown native children', () => {
      const result = normalizeInventory(inventory([
        { ...issue(1), nativeChildren: [{ repository: 'example/repo', number: 9 }] },
        { ...issue(2), nativeChildren: [{ repository: 'example/repo', number: 2 }] }
      ]));
      expect(result.items[0].blockers).toContain('missing-child');
      expect(result.items[1].blockers).toContain('self-child');
      expect(result.items[1].blockers).toContain('dependency-cycle');
      const missing = issue(3);
      Reflect.deleteProperty(missing, 'nativeChildren');
      expect(() => normalizeInventory(inventory([missing]))).toThrow(/invalid issue/i);
  });

  it('rejects a combined child set beyond the policy bound', () => {
    const parent = {
      ...issue(1),
      children: Array.from({ length: 100 }, (_, index) => index + 2),
      nativeChildren: [{ repository: 'example/repo', number: 102 }]
    };
    expect(() => normalizeInventory(inventory([parent]))).toThrow('Invalid issue inventory');
  });

  it('blocks malformed RA labels and accepts a bounded annotation after a link', () => {
    const result = normalizeInventory(inventory([
      { ...issue(1), title: '[RA-0] Example' },
      issue(2, '## Dependencies\n- [#1](https://github.com/example/repo/issues/1) (`example-label`)')
    ]));
    expect(result.items[0].blockers).toContain('rank-invalid');
    expect(result.items[1].prerequisites).toEqual([1]);
  });

  it('holds cycles and their descendants without blocking independent items', () => {
    const items = [
      issue(1, '## Dependencies\n- #2'),
      issue(2, '## Dependencies\n- #1'),
      issue(3, '## Dependencies\n- #2'),
      issue(4),
      issue(5, '## Dependencies\n- #5')
    ];
    const byId = new Map(normalizeInventory(inventory(items)).items.map((item) => [item.number, item]));
    expect(byId.get(1)?.blockers).toContain('dependency-cycle');
    expect(byId.get(2)?.blockers).toContain('dependency-cycle');
    expect(byId.get(3)?.blockers).toContain('blocked-prerequisite');
    expect(byId.get(3)?.blockers).not.toContain('dependency-cycle');
    expect(byId.get(4)?.blockers).toEqual([]);
    expect(byId.get(5)?.blockers).toContain('dependency-cycle');
  });

  it('propagates unavailable metadata and invalidates claimed availability transitively', () => {
    const completed = { state: 'closed', stateReason: 'completed', completion: 'confirmed' };
    const items = [
      { ...issue(1, 'No dependency section'), ...completed },
      { ...issue(2, '## Dependencies\n- #1'), ...completed },
      issue(3, '## Dependencies\n- #2'),
      issue(4),
      { ...issue(5), ...completed }
    ];
    const byId = new Map(normalizeInventory(inventory(items)).items.map((item) => [item.number, item]));
    expect(byId.get(1)?.available).toBe(false);
    expect(byId.get(2)?.blockers).toContain('blocked-prerequisite');
    expect(byId.get(2)?.available).toBe(false);
    expect(byId.get(3)?.blockers).toContain('blocked-prerequisite');
    expect(byId.get(4)?.blockers).toEqual([]);
    expect(byId.get(5)?.available).toBe(true);
  });

  it('propagates a closed-not-planned or missing prerequisite through a join', () => {
    const items = [
      { ...issue(1), state: 'closed', stateReason: 'not_planned' },
      issue(2, '## Dependencies\n- #999'),
      issue(3, '## Dependencies\n- #1\n- #2'),
      issue(4, '## Dependencies\n- #3'),
      issue(5)
    ];
    const result = normalizeInventory(inventory(items));
    const byId = new Map(result.items.map((item) => [item.number, item]));
    expect(byId.get(3)?.blockers).toContain('blocked-prerequisite');
    expect(byId.get(4)?.blockers).toContain('blocked-prerequisite');
    expect(byId.get(5)?.blockers).toEqual([]);
    expect(normalizeInventory(inventory([...items].reverse()))).toEqual(result);
  });

  it('propagates child blockers through a completed parent to its dependents', () => {
    const completed = { state: 'closed', stateReason: 'completed', completion: 'confirmed' };
    const items = [
      { ...issue(1, 'No dependency section'), ...completed },
      { ...issue(2), ...completed, children: [1] },
      issue(3, '## Dependencies\n- #2'),
      issue(4)
    ];
    const result = normalizeInventory(inventory(items));
    const byId = new Map(result.items.map((item) => [item.number, item]));
    expect(byId.get(2)?.blockers).toContain('blocked-prerequisite');
    expect(byId.get(2)?.available).toBe(false);
    expect(byId.get(3)?.blockers).toContain('blocked-prerequisite');
    expect(byId.get(4)?.blockers).toEqual([]);
    expect(normalizeInventory(inventory([...items].reverse()))).toEqual(result);
  });

  it('detects cycles involving child links and blocks only their dependents', () => {
    const items = [
      { ...issue(1), children: [2] },
      issue(2, '## Dependencies\n- #1'),
      issue(3, '## Dependencies\n- #1'),
      issue(4)
    ];
    const byId = new Map(normalizeInventory(inventory(items)).items.map((item) => [item.number, item]));
    expect(byId.get(1)?.blockers).toContain('dependency-cycle');
    expect(byId.get(2)?.blockers).toContain('dependency-cycle');
    expect(byId.get(3)?.blockers).toContain('blocked-prerequisite');
    expect(byId.get(3)?.blockers).not.toContain('dependency-cycle');
    expect(byId.get(4)?.blockers).toEqual([]);
  });

  it('handles the same child as an explicit prerequisite without duplicating blockers', () => {
    const items = [
      { ...issue(1, '## Dependencies\n- #2'), children: [2] },
      issue(2, 'No dependency section')
    ];
    const parent = normalizeInventory(inventory(items)).items[0];
    expect(parent.blockers.filter((blocker) => blocker === 'blocked-prerequisite')).toHaveLength(1);
    expect(parent.blockers).not.toContain('dependency-cycle');
  });

  it('handles a deep dependency chain without recursive traversal', () => {
    const items = Array.from({ length: 10000 }, (_, index) =>
      issue(index + 1, index === 0 ? 'Missing dependencies' : `## Dependencies\n- #${index}`));
    const result = normalizeInventory(inventory(items));
    expect(result.items[9999].blockers).toContain('blocked-prerequisite');
  });
});
