import { auth } from './firebase';
import type { NathanVoiceId } from './nathanVoices';

async function getIdTokenOrThrow(): Promise<string> {
  const user = auth.currentUser;
  if (!user) {
    throw new Error('Please sign in first.');
  }
  return user.getIdToken();
}

const MAX_CLIENT_AUDIO_CACHE = 60;
const audioBlobCache = new Map<string, Blob>();
const inFlightAudioRequests = new Map<string, Promise<Blob>>();

function cacheAudioBlob(key: string, blob: Blob) {
  if (audioBlobCache.has(key)) {
    audioBlobCache.delete(key);
  }
  audioBlobCache.set(key, blob);
  if (audioBlobCache.size > MAX_CLIENT_AUDIO_CACHE) {
    const oldestKey = audioBlobCache.keys().next().value;
    if (oldestKey) audioBlobCache.delete(oldestKey);
  }
}

export async function synthesizeNathanSpeech(
  text: string,
  voice: NathanVoiceId
): Promise<Blob> {
  const normalizedText = text.trim();
  const cacheKey = `${voice}::${normalizedText}`;

  const cached = audioBlobCache.get(cacheKey);
  if (cached) {
    // Refresh recency
    cacheAudioBlob(cacheKey, cached);
    return cached;
  }

  const existing = inFlightAudioRequests.get(cacheKey);
  if (existing) {
    return existing;
  }

  const requestPromise = (async () => {
    const token = await getIdTokenOrThrow();
    const res = await fetch('/api/nathan-ai/tts', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ text: normalizedText, voice }),
    });
    if (!res.ok) {
      const data = (await res.json().catch(() => ({}))) as {
        error?: string;
        retryAfterSeconds?: number;
      };
      if (res.status === 429) {
        const waitSec =
          typeof data.retryAfterSeconds === 'number' && data.retryAfterSeconds > 0
            ? Math.ceil(data.retryAfterSeconds)
            : Number(res.headers.get('Retry-After')) || 0;
        const message =
          data.error ||
          (waitSec > 0
            ? `Voice limit reached for a moment. Please try again in ${waitSec}s.`
            : 'Voice limit reached for a moment. Please try again shortly.');
        throw new Error(message);
      }
      throw new Error(data.error || 'Could not generate speech right now.');
    }
    const blob = await res.blob();
    cacheAudioBlob(cacheKey, blob);
    return blob;
  })();

  inFlightAudioRequests.set(cacheKey, requestPromise);
  try {
    return await requestPromise;
  } finally {
    inFlightAudioRequests.delete(cacheKey);
  }
}
