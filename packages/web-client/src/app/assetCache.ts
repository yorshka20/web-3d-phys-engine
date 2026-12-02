// The published page keeps its asset set in Cache Storage through a service worker
// (public/sw.js). Development builds serve unhashed files and register nothing.

export function installAssetCache(manifestUrl: string): void {
  if (!import.meta.env.PROD || !('serviceWorker' in navigator)) return;
  const prefix = new URL('.', new URL(manifestUrl, window.location.href)).pathname;
  void navigator.serviceWorker.register(
    `${import.meta.env.BASE_URL}sw.js?assets=${encodeURIComponent(prefix)}`,
  );
  // A persistent origin is exempt from the browser's eviction under storage pressure
  void navigator.storage?.persist?.();
}

// Drops cached files the current manifest no longer lists (an asset update, a new version)
export async function retainCachedAssets(urls: readonly string[]): Promise<void> {
  // On a first visit the worker may not be active yet; the next visit prunes instead
  const registration = await navigator.serviceWorker?.getRegistration();
  registration?.active?.postMessage({ type: 'retain', urls });
}
