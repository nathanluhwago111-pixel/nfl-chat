// End-to-End Encryption using standard, audited Web Crypto API primitives:
// ECDH (P-256) key agreement + AES-GCM (256-bit) authenticated encryption.
// Private keys are stored locally in IndexedDB as CryptoKey objects and never leave the device.

const DB_NAME = 'nfl_e2ee_keystore';
const STORE_NAME = 'keys';

function openKeyDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      if (!req.result.objectStoreNames.contains(STORE_NAME)) {
        req.result.createObjectStore(STORE_NAME);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function idbGet<T>(key: string): Promise<T | null> {
  try {
    const db = await openKeyDb();
    return new Promise((resolve) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).get(key);
      req.onsuccess = () => resolve((req.result as T) ?? null);
      req.onerror = () => resolve(null);
    });
  } catch {
    return null;
  }
}

async function idbSet(key: string, value: unknown): Promise<void> {
  try {
    const db = await openKeyDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).put(value, key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // Graceful fallback if IndexedDB is blocked
  }
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.byteLength; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

function base64ToBytes(b64: string): Uint8Array {
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

export function isWebCryptoAvailable(): boolean {
  return typeof window !== 'undefined' && Boolean(window.crypto?.subtle) && typeof indexedDB !== 'undefined';
}

export async function getOrCreateIdentityKeyPair(uid: string): Promise<{
  publicKeyJwk: string;
  privateKey: CryptoKey;
} | null> {
  if (!isWebCryptoAvailable()) return null;
  const storageKey = `ecdh_${uid}`;
  const cached = await idbGet<{ publicJwk: JsonWebKey; privateKey: CryptoKey }>(storageKey);
  if (cached?.publicJwk && cached?.privateKey) {
    return {
      publicKeyJwk: JSON.stringify(cached.publicJwk),
      privateKey: cached.privateKey,
    };
  }

  try {
    const pair = await crypto.subtle.generateKey(
      { name: 'ECDH', namedCurve: 'P-256' },
      false,
      ['deriveKey']
    );
    const publicJwk = await crypto.subtle.exportKey('jwk', pair.publicKey);
    await idbSet(storageKey, { publicJwk, privateKey: pair.privateKey });
    return {
      publicKeyJwk: JSON.stringify(publicJwk),
      privateKey: pair.privateKey,
    };
  } catch {
    return null;
  }
}

export async function getLocalPrivateKey(uid: string): Promise<CryptoKey | null> {
  if (!isWebCryptoAvailable()) return null;
  const cached = await idbGet<{ publicJwk: JsonWebKey; privateKey: CryptoKey }>(`ecdh_${uid}`);
  return cached?.privateKey ?? null;
}

const derivedCache = new Map<string, CryptoKey>();

async function deriveSharedAesKey(
  myUid: string,
  peerUid: string,
  peerPublicKeyJwk: string
): Promise<CryptoKey | null> {
  const cacheKey = `${myUid}:${peerUid}:${peerPublicKeyJwk.slice(0, 32)}`;
  const cached = derivedCache.get(cacheKey);
  if (cached) return cached;

  const myPrivateKey = await getLocalPrivateKey(myUid);
  if (!myPrivateKey || !peerPublicKeyJwk) return null;

  try {
    const jwk = JSON.parse(peerPublicKeyJwk) as JsonWebKey;
    const peerPublicKey = await crypto.subtle.importKey(
      'jwk',
      jwk,
      { name: 'ECDH', namedCurve: 'P-256' },
      false,
      []
    );
    const aesKey = await crypto.subtle.deriveKey(
      { name: 'ECDH', public: peerPublicKey },
      myPrivateKey,
      { name: 'AES-GCM', length: 256 },
      false,
      ['encrypt', 'decrypt']
    );
    derivedCache.set(cacheKey, aesKey);
    return aesKey;
  } catch {
    return null;
  }
}

export async function encryptDirectMessage(
  myUid: string,
  peerUid: string,
  peerPublicKeyJwk: string,
  plaintext: string
): Promise<{ ciphertext: string; iv: string } | null> {
  const key = await deriveSharedAesKey(myUid, peerUid, peerPublicKeyJwk);
  if (!key) return null;
  try {
    const ivBytes = crypto.getRandomValues(new Uint8Array(12));
    const encoded = new TextEncoder().encode(plaintext);
    const encrypted = await crypto.subtle.encrypt(
      { name: 'AES-GCM', iv: ivBytes },
      key,
      encoded
    );
    return {
      ciphertext: bytesToBase64(new Uint8Array(encrypted)),
      iv: bytesToBase64(ivBytes),
    };
  } catch {
    return null;
  }
}

export async function decryptDirectMessage(
  myUid: string,
  peerUid: string,
  peerPublicKeyJwk: string,
  ciphertext: string,
  iv: string
): Promise<string | null> {
  const key = await deriveSharedAesKey(myUid, peerUid, peerPublicKeyJwk);
  if (!key || !ciphertext || !iv) return null;
  try {
    const ivBytes = base64ToBytes(iv);
    const cipherBytes = base64ToBytes(ciphertext);
    const decrypted = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: ivBytes as BufferSource },
      key,
      cipherBytes as BufferSource
    );
    return new TextDecoder().decode(decrypted);
  } catch {
    return null;
  }
}
