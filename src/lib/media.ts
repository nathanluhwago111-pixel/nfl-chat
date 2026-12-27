import type { UserProfile } from './types';
import { getSharedAudioContext } from './ringtone';

export const MAX_INLINE_DATA_URL_LEN = 350000;
export const MAX_AVATAR_DATA_URL_LEN = 60000;
export const MAX_STORAGE_FILE_BYTES = 15 * 1024 * 1024; // 15 MB
export const ONLINE_HEARTBEAT_WINDOW_MS = 120 * 1000; // 2 minutes

export function makeSafeId(prefix = 'id'): string {
  const random =
    typeof crypto !== 'undefined' && 'randomUUID' in crypto
      ? crypto.randomUUID().replace(/-/g, '').slice(0, 16)
      : Math.random().toString(36).slice(2, 12);
  return `${prefix}_${Date.now().toString(36)}_${random}`.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 120);
}

export function sanitizeUsername(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/^@+/, '')
    .replace(/[^a-z0-9._-]/g, '_')
    .replace(/_{2,}/g, '_')
    .slice(0, 32);
}

export function directChatId(uidA: string, uidB: string): string {
  const [first, second] = [uidA, uidB].sort();
  if (first === second) {
    return `self_${first}`.slice(0, 120);
  }
  return `dm_${first.slice(0, 48)}_${second.slice(0, 48)}`;
}

// Strict presence check: user is ONLINE only if they have an active session,
// are flagged online, AND sent a live heartbeat within the last 2 minutes.
export function isUserActivelyOnline(user: UserProfile | null | undefined): boolean {
  if (!user) return false;
  if (!user.sessionActive || !user.isOnline) return false;
  const hbMs = user.lastHeartbeatAt?.toMillis?.() ?? 0;
  if (!hbMs) return false;
  return Date.now() - hbMs < ONLINE_HEARTBEAT_WINDOW_MS;
}

const ALLOWED_VIDEO_TYPES = ['video/mp4', 'video/webm', 'video/quicktime', 'video/ogg'];
const ALLOWED_DOC_EXTENSIONS = [
  'pdf', 'txt', 'csv', 'json', 'doc', 'docx', 'xls', 'xlsx', 'ppt', 'pptx', 'zip', 'md', 'rtf',
];

export function validateVideoFile(file: File): string | null {
  if (!ALLOWED_VIDEO_TYPES.includes(file.type) && !file.type.startsWith('video/')) {
    return 'Unsupported video format. Please choose MP4, WebM, or MOV.';
  }
  if (file.size > MAX_STORAGE_FILE_BYTES) {
    return 'Video is larger than 15 MB. Please choose a smaller clip.';
  }
  return null;
}

const ALLOWED_AUDIO_TYPES = [
  'audio/mpeg',
  'audio/mp3',
  'audio/wav',
  'audio/ogg',
  'audio/mp4',
  'audio/x-m4a',
  'audio/webm',
  'audio/aac',
];

export function validateAudioFile(file: File): string | null {
  if (!ALLOWED_AUDIO_TYPES.includes(file.type) && !file.type.startsWith('audio/')) {
    return 'Unsupported audio format. Please choose MP3, WAV, M4A, OGG, or WebM.';
  }
  if (file.size > MAX_STORAGE_FILE_BYTES) {
    return 'Audio file is larger than 15 MB. Please choose a smaller clip.';
  }
  return null;
}

export function validateDocumentFile(file: File): string | null {
  const ext = (file.name.split('.').pop() || '').toLowerCase();
  if (!ALLOWED_DOC_EXTENSIONS.includes(ext)) {
    return `Unsupported file type (.${ext || 'unknown'}). Allowed: ${ALLOWED_DOC_EXTENSIONS.join(', ')}.`;
  }
  if (file.size > MAX_STORAGE_FILE_BYTES) {
    return 'Document exceeds the 15 MB maximum file size.';
  }
  return null;
}

export function formatFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export async function fileToDataUrl(file: File, maxLen = MAX_INLINE_DATA_URL_LEN): Promise<string> {
  const dataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error('Failed to read file.'));
    reader.readAsDataURL(file);
  });
  if (dataUrl.length > maxLen) {
    throw new Error('FILE_TOO_LARGE_FOR_INLINE');
  }
  return dataUrl;
}

export async function compressImageToDataUrl(
  file: File,
  maxDimension = 960,
  targetMaxLen = MAX_INLINE_DATA_URL_LEN
): Promise<{ dataUrl: string; mimeType: string }> {
  const imageBitmapUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error('Failed to read image file'));
    reader.readAsDataURL(file);
  });

  const img = await new Promise<HTMLImageElement>((resolve, reject) => {
    const el = new Image();
    el.onload = () => resolve(el);
    el.onerror = () => reject(new Error('Invalid image format'));
    el.src = imageBitmapUrl;
  });

  let width = img.naturalWidth || img.width;
  let height = img.naturalHeight || img.height;
  if (width > maxDimension || height > maxDimension) {
    const ratio = Math.min(maxDimension / width, maxDimension / height);
    width = Math.max(1, Math.round(width * ratio));
    height = Math.max(1, Math.round(height * ratio));
  }

  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas unavailable');

  let quality = 0.78;
  let currentWidth = width;
  let currentHeight = height;

  for (let attempt = 0; attempt < 6; attempt++) {
    canvas.width = currentWidth;
    canvas.height = currentHeight;
    ctx.clearRect(0, 0, currentWidth, currentHeight);
    ctx.drawImage(img, 0, 0, currentWidth, currentHeight);
    const dataUrl = canvas.toDataURL('image/jpeg', quality);
    if (dataUrl.length <= targetMaxLen) {
      return { dataUrl, mimeType: 'image/jpeg' };
    }
    quality = Math.max(0.38, quality - 0.12);
    currentWidth = Math.max(320, Math.round(currentWidth * 0.8));
    currentHeight = Math.max(320, Math.round(currentHeight * 0.8));
  }

  throw new Error('Image is too large after compression. Please pick a smaller image.');
}

export async function compressAvatarToDataUrl(
  file: File,
  targetSize = 240,
  targetMaxLen = MAX_AVATAR_DATA_URL_LEN
): Promise<{ dataUrl: string; blob: Blob }> {
  if (!file.type.startsWith('image/')) {
    throw new Error('Please choose an image file (JPG, PNG, or WebP).');
  }
  if (file.size > 10 * 1024 * 1024) {
    throw new Error('Profile photo must be smaller than 10 MB.');
  }

  const imageBitmapUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error('Failed to read image file.'));
    reader.readAsDataURL(file);
  });

  const img = await new Promise<HTMLImageElement>((resolve, reject) => {
    const el = new Image();
    el.onload = () => resolve(el);
    el.onerror = () => reject(new Error('Unsupported or corrupted image file.'));
    el.src = imageBitmapUrl;
  });

  const srcW = img.naturalWidth || img.width;
  const srcH = img.naturalHeight || img.height;
  const cropSide = Math.max(1, Math.min(srcW, srcH));
  const sx = Math.floor((srcW - cropSide) / 2);
  const sy = Math.floor((srcH - cropSide) / 2);

  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas unavailable in this browser.');

  let size = targetSize;
  let quality = 0.82;

  for (let attempt = 0; attempt < 6; attempt++) {
    canvas.width = size;
    canvas.height = size;
    ctx.clearRect(0, 0, size, size);
    ctx.drawImage(img, sx, sy, cropSide, cropSide, 0, 0, size, size);
    const dataUrl = canvas.toDataURL('image/jpeg', quality);
    if (dataUrl.length <= targetMaxLen) {
      const blob = await new Promise<Blob>((resolve, reject) => {
        canvas.toBlob(
          (b) => (b ? resolve(b) : reject(new Error('Failed to encode avatar image.'))),
          'image/jpeg',
          quality
        );
      });
      return { dataUrl, blob };
    }
    quality = Math.max(0.45, quality - 0.1);
    size = Math.max(128, Math.round(size * 0.8));
  }

  throw new Error('Could not compress profile picture small enough. Try another image.');
}

export async function blobToDataUrl(blob: Blob, maxLen = MAX_INLINE_DATA_URL_LEN): Promise<string> {
  const dataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error('Failed to encode audio recording'));
    reader.readAsDataURL(blob);
  });
  if (dataUrl.length > maxLen) {
    throw new Error('Voice note exceeded maximum size. Try keeping recordings under 60 seconds.');
  }
  return dataUrl;
}

export function playNotificationChime(): void {
  try {
    const ctx = getSharedAudioContext();
    if (!ctx) return;
    if (ctx.state === 'suspended') {
      void ctx.resume().catch(() => {});
    }
    const now = ctx.currentTime;

    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(587.33, now);
    osc.frequency.exponentialRampToValueAtTime(880, now + 0.09);

    gain.gain.setValueAtTime(0.001, now);
    gain.gain.exponentialRampToValueAtTime(0.24, now + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.24);

    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.26);
  } catch {
    // Ignore audio context autoplay blocks
  }
}

export function formatTimeShort(date: Date | null): string {
  if (!date) return '';
  return date.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
}

export function formatChatListTime(date: Date | null): string {
  if (!date) return '';
  const now = new Date();
  if (date.toDateString() === now.toDateString()) {
    return date.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  }
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  if (date.toDateString() === yesterday.toDateString()) return 'Yesterday';
  const diffDays = (now.getTime() - date.getTime()) / (1000 * 60 * 60 * 24);
  if (diffDays < 7) return date.toLocaleDateString([], { weekday: 'short' });
  return date.toLocaleDateString([], { month: 'short', day: 'numeric' });
}

export function formatDateDivider(date: Date): string {
  const now = new Date();
  if (date.toDateString() === now.toDateString()) return 'Today';
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  if (date.toDateString() === yesterday.toDateString()) return 'Yesterday';
  return date.toLocaleDateString([], { weekday: 'long', month: 'short', day: 'numeric' });
}

export function formatDuration(seconds: number): string {
  const total = Math.max(0, Math.floor(seconds));
  const mins = Math.floor(total / 60);
  const secs = total % 60;
  return `${mins}:${secs.toString().padStart(2, '0')}`;
}

export function formatRelativeTime(date: Date | null): string {
  if (!date) return '';
  const diffSec = Math.max(0, Math.floor((Date.now() - date.getTime()) / 1000));
  if (diffSec < 60) return 'Just now';
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  return date.toLocaleDateString([], { month: 'short', day: 'numeric' });
}

export function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return '?';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

export function safeExternalUrl(url: string): string {
  const trimmed = url.trim();
  if (!trimmed) return '';
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.toString();
    }
    return '';
  } catch {
    return '';
  }
}

const SAFE_AVATAR_DATA_URL_RE = /^data:image\/(jpeg|jpg|png|webp);base64,[A-Za-z0-9+/=]+$/;

export function safeAvatarUrl(url: string): string {
  const trimmed = url.trim();
  if (!trimmed) return '';
  if (trimmed.startsWith('data:')) {
    if (trimmed.length <= MAX_AVATAR_DATA_URL_LEN && SAFE_AVATAR_DATA_URL_RE.test(trimmed)) {
      return trimmed;
    }
    return '';
  }
  return safeExternalUrl(trimmed).slice(0, 1500);
}

export const QUICK_REACTIONS = ['👍', '❤️', '😂', '😮', '😢', '🙏'];

export const EMOJI_PALETTE = [
  '😀', '😁', '😂', '🤣', '😊', '😍', '🥰', '😎',
  '🤔', '😮', '😢', '😭', '😡', '🥳', '🤩', '🙌',
  '👏', '👍', '👎', '🙏', '🔥', '💯', '❤️', '💙',
  '✨', '🎉', '🚀', '📌', '🎧', '📸', '🎤', '📍',
];

export const STATUS_COLORS = [
  '#0f2942',
  '#1d4ed8',
  '#1e3a5f',
  '#4a2c5a',
  '#7c2d12',
  '#334155',
];

export function normalizeSecretCode(raw: string): string {
  return raw.replace(/[\s\-()]/g, '').trim();
}

export function isSecretCodeValid(raw: string): boolean {
  const clean = normalizeSecretCode(raw);
  return clean.length >= 3 && clean.length <= 24;
}

export function hashSecretCode(ownerUid: string, rawCode: string): string {
  const clean = normalizeSecretCode(rawCode);
  if (clean.length < 3 || !ownerUid) return '';
  const input = `${ownerUid}::nfl_vault::${clean}`;
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  let h3 = 0x243f6a88;
  for (let i = 0; i < input.length; i++) {
    const ch = input.charCodeAt(i);
    h1 ^= ch;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= ch + (i * 17);
    h2 = Math.imul(h2, 0x85ebca6b);
    h3 = Math.imul(h3 ^ (ch << (i % 7)), 0xc2b2ae35);
  }
  const toHex = (n: number) => (n >>> 0).toString(16).padStart(8, '0');
  return `v1_${toHex(h1)}${toHex(h2)}${toHex(h3)}`;
}
