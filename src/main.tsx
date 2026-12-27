import { createRoot } from 'react-dom/client';
import App from './App.tsx';
import './index.css';

if ('serviceWorker' in navigator) {
  let refreshing = false;
  let pendingReloadAfterCall = false;
  let hadController = Boolean(navigator.serviceWorker.controller);

  const triggerAutoReload = () => {
    if (refreshing) return;
    if (document.documentElement.dataset.nflInCall === '1') {
      if (!pendingReloadAfterCall) {
        pendingReloadAfterCall = true;
        window.addEventListener(
          'nfl:call-ended',
          () => {
            if (refreshing) return;
            refreshing = true;
            window.location.reload();
          },
          { once: true }
        );
      }
      return;
    }
    refreshing = true;
    window.location.reload();
  };

  if (!import.meta.env.DEV) {
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (!hadController) {
        hadController = true;
        return;
      }
      triggerAutoReload();
    });
  }

  const registerServiceWorker = () => {
    const swUrl = import.meta.env.DEV ? '/dev-sw.js?dev-sw' : '/sw.js';
    navigator.serviceWorker
      .register(swUrl, {
        scope: '/',
        type: import.meta.env.DEV ? 'module' : 'classic',
        updateViaCache: 'none',
      })
      .then((reg) => {
        if (import.meta.env.DEV) return;

        // Ensure first-time installs mark controller readiness after claiming
        navigator.serviceWorker.ready
          .then(() => {
            window.setTimeout(() => {
              if (navigator.serviceWorker.controller) {
                hadController = true;
              }
            }, 1000);
          })
          .catch(() => {});

        // If a waiting worker exists on load, activate it immediately
        if (reg.waiting && hadController) {
          reg.waiting.postMessage({ type: 'SKIP_WAITING' });
        }

        reg.addEventListener('updatefound', () => {
          const installing = reg.installing;
          if (!installing) return;
          installing.addEventListener('statechange', () => {
            if (installing.state === 'installed' && reg.waiting && hadController) {
              reg.waiting.postMessage({ type: 'SKIP_WAITING' });
            }
          });
        });

        let lastCheck = Date.now();
        const checkForUpdates = (force = false) => {
          const now = Date.now();
          if (!force && now - lastCheck < 25_000) return;
          if (!navigator.onLine) return;
          lastCheck = now;
          reg.update().catch(() => {});
        };

        // Check right after boot, whenever app returns to foreground, and every 60s
        window.setTimeout(() => checkForUpdates(true), 2000);
        document.addEventListener('visibilitychange', () => {
          if (document.visibilityState === 'visible') {
            checkForUpdates(true);
          }
        });
        window.addEventListener('focus', () => checkForUpdates());
        window.addEventListener('online', () => checkForUpdates(true));
        window.setInterval(() => {
          if (document.visibilityState === 'visible') {
            checkForUpdates(true);
          }
        }, 60_000);
      })
      .catch(() => {
        // Ignore service worker registration abort errors in restricted preview iframes
      });
  };

  if (document.readyState === 'complete') {
    registerServiceWorker();
  } else {
    window.addEventListener('load', registerServiceWorker, { once: true });
  }
}

createRoot(document.getElementById('root')!).render(<App />);

