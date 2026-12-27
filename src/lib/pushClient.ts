import { deleteDoc, doc, getDoc, serverTimestamp, setDoc, updateDoc } from 'firebase/firestore';
import { auth, db } from './firebase';

const DEVICE_ID_STORAGE_KEY = 'nfl_push_device_id_v1';

export function isWebPushSupported(): boolean {
  return (
    typeof window !== 'undefined' &&
    'serviceWorker' in navigator &&
    'PushManager' in window &&
    'Notification' in window
  );
}

export function getOrCreatePushDeviceId(): string {
  try {
    const existing = window.localStorage.getItem(DEVICE_ID_STORAGE_KEY);
    if (existing && /^[a-zA-Z0-9_-]{8,64}$/.test(existing)) {
      return existing;
    }
    const raw =
      typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? crypto.randomUUID().replace(/-/g, '')
        : `${Date.now()}_${Math.random().toString(36).slice(2, 12)}`;
    const next = `dev_${raw}`.slice(0, 64);
    window.localStorage.setItem(DEVICE_ID_STORAGE_KEY, next);
    return next;
  } catch {
    return `dev_${Date.now()}`;
  }
}

function urlBase64ToUint8Array(base64String: string): Uint8Array<ArrayBuffer> {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const rawData = window.atob(base64);
  const outputBuffer = new ArrayBuffer(rawData.length);
  const outputArray = new Uint8Array(outputBuffer);
  for (let i = 0; i < rawData.length; i += 1) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray;
}

function arrayBufferToBase64Url(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  let binary = '';
  for (let i = 0; i < bytes.byteLength; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return window.btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export async function ensurePushSubscription(
  uid: string
): Promise<'subscribed' | 'denied' | 'unsupported' | 'failed'> {
  if (!isWebPushSupported()) return 'unsupported';
  if (Notification.permission !== 'granted') return 'denied';

  const currentUser = auth.currentUser;
  if (!currentUser || currentUser.uid !== uid) return 'failed';

  try {
    const keyRes = await fetch('/api/push/vapid-public-key', { cache: 'no-store' });
    if (!keyRes.ok) return 'failed';
    const keyData = (await keyRes.json()) as { publicKey?: string };
    const publicKey = (keyData.publicKey || '').trim();
    if (!publicKey) return 'failed';

    const reg = await navigator.serviceWorker.ready;
    let sub = await reg.pushManager.getSubscription();

    if (sub && sub.options?.applicationServerKey) {
      const existingKey = arrayBufferToBase64Url(sub.options.applicationServerKey);
      if (existingKey !== publicKey) {
        await sub.unsubscribe().catch(() => {});
        sub = null;
      }
    }

    if (!sub) {
      sub = await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(publicKey),
      });
    }

    const idToken = await currentUser.getIdToken();
    const sealRes = await fetch('/api/push/seal', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${idToken}`,
      },
      body: JSON.stringify({ subscription: sub.toJSON() }),
    });
    if (!sealRes.ok) return 'failed';
    const { sealedSubscription } = (await sealRes.json()) as { sealedSubscription?: string };
    if (!sealedSubscription) return 'failed';

    const deviceId = getOrCreatePushDeviceId();
    const isMobile = /android|iphone|ipad|ipod|mobile/i.test(navigator.userAgent);
    const platform: 'mobile' | 'desktop' = isMobile ? 'mobile' : 'desktop';
    const tokenRef = doc(db, 'users', uid, 'pushTokens', deviceId);
    const existingDoc = await getDoc(tokenRef);

    if (!existingDoc.exists()) {
      await setDoc(tokenRef, {
        deviceId,
        uid,
        sealedSubscription,
        platform,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      await updateDoc(tokenRef, {
        sealedSubscription,
        platform,
        updatedAt: serverTimestamp(),
      });
    }

    return 'subscribed';
  } catch {
    return 'failed';
  }
}

export async function removePushSubscription(uid: string): Promise<void> {
  if (!isWebPushSupported()) return;
  try {
    const reg = await navigator.serviceWorker.getRegistration();
    const sub = await reg?.pushManager.getSubscription();
    if (sub) {
      await sub.unsubscribe().catch(() => {});
    }
    const deviceId = getOrCreatePushDeviceId();
    await deleteDoc(doc(db, 'users', uid, 'pushTokens', deviceId)).catch(() => {});
  } catch {
    // Ignore cleanup errors
  }
}

export function syncHiddenUidsToServiceWorker(hiddenUids: string[]): void {
  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return;
  const payload = { type: 'NFL_SYNC_HIDDEN_UIDS', hiddenUids };
  if (navigator.serviceWorker.controller) {
    navigator.serviceWorker.controller.postMessage(payload);
  }
  navigator.serviceWorker.ready
    .then((reg) => {
      reg.active?.postMessage(payload);
    })
    .catch(() => {});
}

export function sendBackgroundPushNotification(opts: {
  kind: 'message' | 'call';
  chatId: string;
  callId?: string;
  title: string;
  body: string;
  recipientUids: string[];
}): void {
  const user = auth.currentUser;
  if (!user) return;
  const targets = opts.recipientUids.filter((id) => id && id !== user.uid);
  if (targets.length === 0) return;

  user
    .getIdToken()
    .then((idToken) =>
      fetch('/api/push/notify', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${idToken}`,
        },
        body: JSON.stringify({
          kind: opts.kind,
          chatId: opts.chatId,
          callId: opts.callId || '',
          title: opts.title.slice(0, 80),
          body: opts.body.slice(0, 240),
          recipientUids: targets.slice(0, 20),
        }),
      })
    )
    .catch(() => {});
}
