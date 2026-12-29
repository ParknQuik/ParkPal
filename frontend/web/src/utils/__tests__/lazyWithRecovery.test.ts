import { beforeEach, describe, expect, it, vi } from 'vitest';
import { isMissingChunkError, recoverMissingChunk } from '../lazyWithRecovery';

describe('missing chunk recovery', () => {
  beforeEach(() => {
    window.sessionStorage.clear();
    vi.useRealTimers();
  });

  it('reloads once after a missing dynamic import, then leaves the error for the reload action', () => {
    const reload = vi.fn();
    const error = new TypeError('Failed to fetch dynamically imported module: /assets/MapView-old.js');
    expect(recoverMissingChunk(error, window.sessionStorage, reload)).toBe(true);
    expect(reload).toHaveBeenCalledTimes(1);
    expect(recoverMissingChunk(error, window.sessionStorage, reload)).toBe(false);
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('recognizes chunk errors without reloading for unrelated errors or unavailable storage', () => {
    const reload = vi.fn();
    expect(isMissingChunkError(new Error('Loading chunk 4 failed'))).toBe(true);
    expect(recoverMissingChunk(new Error('Network timeout'), window.sessionStorage, reload)).toBe(false);
    const blockedStorage = { getItem: () => { throw new Error('blocked'); }, setItem: vi.fn() };
    expect(recoverMissingChunk(new Error('ChunkLoadError'), blockedStorage, reload)).toBe(false);
    expect(reload).not.toHaveBeenCalled();
  });
});
