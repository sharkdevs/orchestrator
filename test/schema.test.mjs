import { Ajv } from 'ajv';
import { describe, expect, it } from 'vitest';
import document from '../orchestrator.schema.json' with { type: 'json' };
import { assertContract } from '../src/contract.mjs';
import { validContracts } from './fixtures.mjs';

const ajv = new Ajv({ strict: true });

describe('published JSON Schema conformance', () => {
  it('is a well-formed schema accepted by an independent development-only validator', () => {
    expect(ajv.validateSchema(document)).toBe(true);
    expect(() => ajv.compile(document)).not.toThrow();
  });

  for (const [kind, fixture] of Object.entries(validContracts)) {
    const validate = ajv.compile({ ...document, $id: undefined, $ref: `#/$defs/${kind}` });

    it(`agrees on structural ${kind} mutations`, () => {
      /** @param {unknown} value */
      const agrees = (value) => {
        const valid = validate(value);
        if (valid) expect(() => assertContract(kind, value)).not.toThrow();
        else expect(() => assertContract(kind, value)).toThrow();
      };

      agrees(fixture);
      for (const key of Object.keys(fixture)) {
        /** @type {Record<string, unknown>} */
        const candidate = structuredClone(fixture);
        delete candidate[key];
        agrees(candidate);
        for (const replacement of [null, true, '', [], {}, -1, 0, 'synthetic-invalid']) {
          agrees({ ...fixture, [key]: replacement });
        }
      }

    });
  }

  it('agrees on routing-request structure and rejects duplicate or unknown topics', () => {
    const validate = ajv.compile({ ...document, $id: undefined, $ref: '#/$defs/skillRouteRequest' });
    for (const [request, expected] of [
      [{ stage: 'ui', topics: ['ui'], coveredTopics: [] }, true],
      [{ stage: 'ui', topics: ['ui', 'ui'], coveredTopics: [] }, false],
      [{ stage: 'ui', topics: ['unknown'], coveredTopics: [] }, false],
      [{ stage: 'ui', topics: [], coveredTopics: [], extra: 'private' }, false]
    ]) {
      expect(validate(request)).toBe(expected);
      if (expected) expect(() => assertContract('skillRouteRequest', request)).not.toThrow();
      else expect(() => assertContract('skillRouteRequest', request)).toThrow();
    }
  });
});
