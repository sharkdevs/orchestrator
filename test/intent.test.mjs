import { describe, expect, it } from 'vitest';
import { prepareIntent, markIntentUnknown, confirmIntent } from '../src/intent.mjs';
import { state } from './fixtures.mjs';

describe('pure intent transitions', () => {
  it('prepares, marks uncertain and confirms only the matching intent without mutation', () => {
    const original = { ...structuredClone(state), intent: null };
    const copy = structuredClone(original);
    const prepared = prepareIntent(original, 'intent-one', 'assignment');
    expect(prepared).toMatchObject({ intent: { id: 'intent-one', operation: 'assignment', status: 'prepared' } });
    const unknown = markIntentUnknown(prepared, 'intent-one');
    expect(unknown).toMatchObject({ intent: { id: 'intent-one', operation: 'assignment', status: 'unknown' } });
    const confirmed = confirmIntent(unknown, 'intent-one');
    expect(confirmed).toMatchObject({ intent: { id: 'intent-one', operation: 'assignment', status: 'confirmed' } });
    expect(original).toEqual(copy);
  });

  it('refuses replacing active or confirmed intents and never permits blind retry', () => {
    for (const status of ['prepared', 'unknown', 'confirmed']) {
      expect(() => prepareIntent({ ...state, intent: { ...state.intent, status } }, 'next', 'assignment'))
        .toThrow('INVALID_INTENT_TRANSITION');
    }
    expect(() => markIntentUnknown({ ...state, intent: { ...state.intent, status: 'unknown' } }, state.intent.id))
      .toThrow('INVALID_INTENT_TRANSITION');
    expect(() => confirmIntent(state, state.intent.id)).toThrow('INVALID_INTENT_TRANSITION');
  });

  it('rejects mismatched identifiers, malformed operations and invalid state without exposing data', () => {
    expect(() => markIntentUnknown(state, 'other')).toThrow('INVALID_INTENT_TRANSITION');
    expect(() => prepareIntent({ ...state, intent: null }, 'BAD ID', 'assignment')).toThrow('INVALID_INTENT_TRANSITION');
    expect(() => prepareIntent({ ...state, intent: null }, 'valid', 'merge')).toThrow('INVALID_INTENT_TRANSITION');
    expect(() => markIntentUnknown({ ...state, secret: 'SYNTHETIC_PRIVATE_SENTINEL' }, state.intent.id))
      .toThrow(/^INVALID_INTENT_TRANSITION$/);
  });
});
