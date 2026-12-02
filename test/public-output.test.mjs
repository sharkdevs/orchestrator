import { describe, expect, it, vi } from 'vitest';
import { createPublicOutput } from '../src/public-output.mjs';

describe('public status output', () => {
  it('emits only generic lifecycle messages and ignores private extra arguments', async () => {
    const sink = vi.fn();
    const output = createPublicOutput(sink);
    await Reflect.apply(output.started, output, ['PRIVATE_SENTINEL']);
    await Reflect.apply(output.finished, output, [{ body: 'PRIVATE_SENTINEL' }]);
    expect(sink).toHaveBeenCalledTimes(2);
    expect(sink.mock.calls).toEqual([
      ['Controller run started.'],
      ['Controller run finished.']
    ]);
    expect(JSON.stringify(sink.mock.calls)).not.toContain('PRIVATE_SENTINEL');
  });

  it('does not expose errors or causes from a failing asynchronous sink', async () => {
    const output = createPublicOutput(async () => { throw new Error('PRIVATE_SENTINEL'); });
    const error = await output.finished().then(() => null, (reason) => reason);
    expect(error).toBeInstanceOf(Error);
    expect(String(error)).toBe('Error: PUBLIC_OUTPUT_FAILED');
    expect(error.stack).toBe('Error: PUBLIC_OUTPUT_FAILED');
    expect(error.cause).toBeUndefined();
    expect(JSON.stringify(error)).not.toContain('PRIVATE_SENTINEL');
  });

  it('rejects a non-function sink without inspecting or exposing it', () => {
    const proxy = new Proxy({}, {
      get() { throw new Error('PRIVATE_SENTINEL'); },
      getPrototypeOf() { throw new Error('PRIVATE_SENTINEL'); }
    });
    expect(() => createPublicOutput(proxy)).toThrow('PUBLIC_OUTPUT_INVALID');
  });
});
