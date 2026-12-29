/**
 * EncryptDrop Screen Wake Lock Helper
 * Prevents mobile screens from dimming/sleeping and throttling WebRTC during active transfers.
 */

let wakeLockSentinel = null;
let shouldKeepAwake = false;
let listenerAttached = false;

async function requestSentinel() {
  if (typeof navigator === 'undefined' || !('wakeLock' in navigator)) return false;
  if (typeof document !== 'undefined' && document.visibilityState !== 'visible') return false;
  if (wakeLockSentinel && !wakeLockSentinel.released) return true;

  try {
    wakeLockSentinel = await navigator.wakeLock.request('screen');
    wakeLockSentinel.addEventListener('release', () => {
      wakeLockSentinel = null;
    });
    return true;
  } catch (err) {
    console.warn('[WakeLock] Could not acquire screen wake lock:', err?.message || err);
    return false;
  }
}

function ensureVisibilityListener() {
  if (listenerAttached || typeof document === 'undefined') return;
  listenerAttached = true;
  document.addEventListener('visibilitychange', () => {
    if (shouldKeepAwake && document.visibilityState === 'visible') {
      requestSentinel();
    }
  });
}

export async function acquireWakeLock() {
  shouldKeepAwake = true;
  ensureVisibilityListener();
  return requestSentinel();
}

export async function releaseWakeLock() {
  shouldKeepAwake = false;
  if (wakeLockSentinel) {
    const sentinel = wakeLockSentinel;
    wakeLockSentinel = null;
    try {
      await sentinel.release();
    } catch {
      // Ignore already-released errors
    }
  }
}
