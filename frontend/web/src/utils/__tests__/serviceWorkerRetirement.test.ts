import { describe, expect, it, vi } from 'vitest';
import workerScript from '../../../public/service-worker.js?raw';

describe('retiring the offline worker', () => {
  it('deletes the old cache and unregisters without intercepting requests', async () => {
    const listeners = new Map<string, (event: { waitUntil: (promise: Promise<unknown>) => void }) => void>();
    const skipWaiting = vi.fn();
    const unregister = vi.fn().mockResolvedValue(true);
    const claim = vi.fn().mockResolvedValue(undefined);
    const deleteCache = vi.fn().mockResolvedValue(true);
    const worker = {
      addEventListener: (type: string, listener: (event: { waitUntil: (promise: Promise<unknown>) => void }) => void) => listeners.set(type, listener),
      skipWaiting,
      registration: { unregister },
      clients: { claim },
    };
    new Function('self', 'caches', workerScript)(worker, { delete: deleteCache });

    listeners.get('install')?.({ waitUntil: vi.fn() });
    expect(skipWaiting).toHaveBeenCalledOnce();
    let activation: Promise<unknown> = Promise.resolve();
    listeners.get('activate')?.({ waitUntil: (promise) => { activation = promise; } });
    await activation;
    expect(deleteCache).toHaveBeenCalledWith('parkpal-v1');
    expect(unregister).toHaveBeenCalledOnce();
    expect(claim).toHaveBeenCalledOnce();
    expect(listeners.has('fetch')).toBe(false);
  });
});
