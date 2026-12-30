import { lazy } from 'react';
import type { ComponentType } from 'react';

const reloadKey = 'parkpal:chunk-reload';
const retryWindowMs = 60_000;

export function isMissingChunkError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error);
  return /Failed to fetch dynamically imported module|Importing a module script failed|Loading chunk .* failed|ChunkLoadError/i.test(message);
}

export function recoverMissingChunk(
  error: unknown,
  storage?: Pick<Storage, 'getItem' | 'setItem'>,
  reload: () => void = () => window.location.reload(),
): boolean {
  if (!isMissingChunkError(error)) return false;
  try {
    const session = storage ?? window.sessionStorage;
    const previous = Number(session.getItem(reloadKey));
    if (previous && Date.now() - previous < retryWindowMs) return false;
    session.setItem(reloadKey, String(Date.now()));
  } catch {
    // Without session storage, an automatic reload could loop forever.
    return false;
  }
  reload();
  return true;
}

export function lazyWithRecovery<T extends ComponentType<any>>(
  loader: () => Promise<{ default: T }>,
) {
  return lazy(async () => {
    try {
      const module = await loader();
      try { window.sessionStorage.removeItem(reloadKey); } catch { /* ignore storage errors */ }
      return module;
    } catch (error) {
      if (recoverMissingChunk(error)) {
        // Navigation will replace this page. Keep Suspense visible until then.
        return new Promise<{ default: T }>(() => {});
      }
      throw error;
    }
  });
}
