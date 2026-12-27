import { CacheableResponsePlugin } from 'workbox-cacheable-response';
import { clientsClaim } from 'workbox-core';
import { ExpirationPlugin } from 'workbox-expiration';
import { cleanupOutdatedCaches, precacheAndRoute } from 'workbox-precaching';
import { registerRoute } from 'workbox-routing';
import { CacheFirst } from 'workbox-strategies';

interface SwPushEvent extends Event {
  data: {
    json: () => unknown;
    text: () => string;
  } | null;
  waitUntil: (promise: Promise<unknown>) => void;
}

interface SwNotificationEvent extends Event {
  notification: Notification & { data?: Record<string, unknown> };
  waitUntil: (promise: Promise<unknown>) => void;
}

interface SwClient {
  id: string;
  url: string;
  focused?: boolean;
  focus?: () => Promise<SwClient>;
  postMessage: (msg: unknown) => void;
}

interface SwRegistration extends ServiceWorkerRegistration {
  showNotification: (
    title: string,
    options?: NotificationOptions & {
      vibrate?: number[];
      renotify?: boolean;
    }
  ) => Promise<void>;
}

interface SwGlobalScope {
  __WB_MANIFEST: Array<string | { url: string; revision: string | null }>;
  location: Location;
  registration: SwRegistration;
  skipWaiting: () => Promise<void>;
  clients: {
    matchAll: (options?: {
      type?: 'window' | 'worker' | 'sharedworker' | 'all';
      includeUncontrolled?: boolean;
    }) => Promise<SwClient[]>;
    openWindow: (url: string) => Promise<SwClient | null>;
  };
  addEventListener: (
    type: string,
    listener: (event: Event) => void
  ) => void;
}

const sw = self as unknown as SwGlobalScope;
const HIDDEN_UIDS_CACHE = 'nfl-chatter-privacy-v1';
const HIDDEN_UIDS_KEY = '/__nfl_hidden_uids.json';

sw.skipWaiting();
clientsClaim();
cleanupOutdatedCaches();
precacheAndRoute((self as unknown as SwGlobalScope).__WB_MANIFEST);

registerRoute(
  ({ url }) => url.origin === 'https://fonts.googleapis.com',
  new CacheFirst({
    cacheName: 'google-fonts-cache',
    plugins: [
      new ExpirationPlugin({ maxEntries: 10, maxAgeSeconds: 60 * 60 * 24 * 365 }),
      new CacheableResponsePlugin({ statuses: [0, 200] }),
    ],
  })
);

registerRoute(
  ({ url }) => url.origin === 'https://fonts.gstatic.com',
  new CacheFirst({
    cacheName: 'gstatic-fonts-cache',
    plugins: [
      new ExpirationPlugin({ maxEntries: 10, maxAgeSeconds: 60 * 60 * 24 * 365 }),
      new CacheableResponsePlugin({ statuses: [0, 200] }),
    ],
  })
);

async function getHiddenUidSet(): Promise<Set<string>> {
  try {
    const cache = await caches.open(HIDDEN_UIDS_CACHE);
    const res = await cache.match(HIDDEN_UIDS_KEY);
    if (!res) return new Set();
    const arr = (await res.json()) as unknown;
    if (!Array.isArray(arr)) return new Set();
    return new Set(arr.filter((x): x is string => typeof x === 'string'));
  } catch {
    return new Set();
  }
}

async function saveHiddenUidList(uids: string[]): Promise<void> {
  try {
    const cache = await caches.open(HIDDEN_UIDS_CACHE);
    await cache.put(
      HIDDEN_UIDS_KEY,
      new Response(JSON.stringify(uids), {
        headers: { 'Content-Type': 'application/json' },
      })
    );
  } catch {
    // Ignore cache write failures
  }
}

sw.addEventListener('message', (event: Event) => {
  const msgEvent = event as MessageEvent<{ type?: string; hiddenUids?: string[] }>;
  const data = msgEvent.data;
  if (!data) return;
  if (data.type === 'SKIP_WAITING') {
    void sw.skipWaiting();
    return;
  }
  if (data.type === 'NFL_SYNC_HIDDEN_UIDS' && Array.isArray(data.hiddenUids)) {
    const clean = data.hiddenUids.filter((u): u is string => typeof u === 'string').slice(0, 200);
    void saveHiddenUidList(clean);
  }
});

sw.addEventListener('push', (event: Event) => {
  const pushEvent = event as SwPushEvent;
  pushEvent.waitUntil(
    (async () => {
      let payload: {
        title?: string;
        body?: string;
        chatId?: string;
        callId?: string;
        kind?: 'message' | 'call';
        senderId?: string;
        tag?: string;
      } = {};

      if (pushEvent.data) {
        try {
          payload = (pushEvent.data.json() as typeof payload) || {};
        } catch {
          try {
            payload = { body: pushEvent.data.text() };
          } catch {
            payload = {};
          }
        }
      }

      // Skip OS banner if the app window is currently visible & focused
      const windowClients = await sw.clients.matchAll({
        type: 'window',
        includeUncontrolled: true,
      });
      const hasFocusedClient = windowClients.some((c) => Boolean(c.focused));
      if (hasFocusedClient && payload.kind !== 'call') {
        return;
      }

      const hiddenSet = await getHiddenUidSet();
      const isHiddenSender = Boolean(payload.senderId && hiddenSet.has(payload.senderId));

      const title = isHiddenSender
        ? 'NFL Chatter'
        : (payload.title || 'NFL Chatter').slice(0, 80);
      const body = isHiddenSender
        ? 'New notification'
        : (payload.body || 'You have a new message.').slice(0, 240);
      const isCall = payload.kind === 'call';

      await sw.registration.showNotification(title, {
        body,
        icon: '/pwa-192x192.png',
        badge: '/pwa-192x192.png',
        tag: isHiddenSender
          ? 'nfl-private-alert'
          : payload.tag || (payload.chatId ? `nfl-chat-${payload.chatId}` : 'nfl-alert'),
        renotify: true,
        requireInteraction: isCall,
        vibrate: isCall ? [350, 150, 350, 150, 350] : [180, 80, 180],
        data: {
          chatId: isHiddenSender ? '' : payload.chatId || '',
          callId: payload.callId || '',
          kind: payload.kind || 'message',
          url:
            !isHiddenSender && payload.chatId
              ? `/?chatId=${encodeURIComponent(payload.chatId)}`
              : '/',
        },
      });
    })()
  );
});

sw.addEventListener('notificationclick', (event: Event) => {
  const notifEvent = event as SwNotificationEvent;
  notifEvent.notification.close();

  const data = (notifEvent.notification.data || {}) as {
    url?: string;
    chatId?: string;
    callId?: string;
    kind?: string;
  };
  const targetUrl = typeof data.url === 'string' && data.url.startsWith('/') ? data.url : '/';

  notifEvent.waitUntil(
    (async () => {
      const clientList = await sw.clients.matchAll({
        type: 'window',
        includeUncontrolled: true,
      });

      for (const client of clientList) {
        if (client.url.startsWith(sw.location.origin) && client.focus) {
          await client.focus();
          client.postMessage({
            type: 'NFL_OPEN_NOTIFICATION',
            chatId: data.chatId || '',
            callId: data.callId || '',
            kind: data.kind || 'message',
          });
          return;
        }
      }

      if (sw.clients.openWindow) {
        await sw.clients.openWindow(targetUrl);
      }
    })()
  );
});
