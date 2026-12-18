import { useCallback, useEffect, useState } from 'react';

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
}

let cachedDeferredPrompt: BeforeInstallPromptEvent | null = null;
let cachedInstalled = false;
const listeners = new Set<() => void>();
let initialized = false;

function detectStandalone(): boolean {
  if (typeof window === 'undefined') return false;
  return (
    window.matchMedia('(display-mode: standalone)').matches ||
    window.matchMedia('(display-mode: minimal-ui)').matches ||
    (window.navigator as unknown as { standalone?: boolean }).standalone === true
  );
}

function notifyListeners() {
  for (const fn of listeners) fn();
}

function ensureGlobalListeners() {
  if (initialized || typeof window === 'undefined') return;
  initialized = true;
  cachedInstalled = detectStandalone();

  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    cachedDeferredPrompt = e as BeforeInstallPromptEvent;
    notifyListeners();
  });

  window.addEventListener('appinstalled', () => {
    cachedInstalled = true;
    cachedDeferredPrompt = null;
    notifyListeners();
  });

  const mql = window.matchMedia('(display-mode: standalone)');
  const onChange = () => {
    const next = detectStandalone();
    if (next !== cachedInstalled) {
      cachedInstalled = next;
      if (next) cachedDeferredPrompt = null;
      notifyListeners();
    }
  };
  if (typeof mql.addEventListener === 'function') {
    mql.addEventListener('change', onChange);
  }
}

ensureGlobalListeners();

export function usePWAInstall() {
  const [, setTick] = useState(0);

  useEffect(() => {
    ensureGlobalListeners();
    const update = () => setTick((n) => n + 1);
    listeners.add(update);
    return () => {
      listeners.delete(update);
    };
  }, []);

  const userAgent = typeof navigator !== 'undefined' ? navigator.userAgent.toLowerCase() : '';
  const platform = typeof navigator !== 'undefined' ? navigator.platform : '';
  const maxTouchPoints = typeof navigator !== 'undefined' ? navigator.maxTouchPoints : 0;

  const isIOS = /iphone|ipad|ipod/.test(userAgent) || (platform === 'MacIntel' && maxTouchPoints > 1);
  const isAndroid = /android/.test(userAgent);
  const isInIframe =
    typeof window !== 'undefined' &&
    (() => {
      try {
        return window.self !== window.top;
      } catch {
        return true;
      }
    })();

  const install = useCallback(async () => {
    if (!cachedDeferredPrompt) return false;
    await cachedDeferredPrompt.prompt();
    const { outcome } = await cachedDeferredPrompt.userChoice;
    if (outcome === 'accepted') {
      cachedInstalled = true;
      cachedDeferredPrompt = null;
      notifyListeners();
      return true;
    }
    cachedDeferredPrompt = null;
    notifyListeners();
    return false;
  }, []);

  return {
    isInstallable: Boolean(cachedDeferredPrompt),
    isInstalled: cachedInstalled,
    isIOS,
    isAndroid,
    isInIframe,
    install,
  };
}
