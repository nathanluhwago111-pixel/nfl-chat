export type AvatarMode = 'studio' | 'photo';

export type AvatarGesture =
  | 'idle'
  | 'wave'
  | 'explain'
  | 'laugh'
  | 'think'
  | 'nod'
  | 'surprised';

export interface NathanAvatarConfig {
  mode: AvatarMode;
  photoDataUrl?: string;
  /** Normalized horizontal mouth center (0.25 - 0.75) */
  mouthX: number;
  /** Normalized vertical mouth center (0.35 - 0.85) */
  mouthY: number;
  /** Normalized mouth width relative to image width (0.08 - 0.28) */
  mouthWidth: number;
  /** Sampled skin hex around cheeks/jaw for natural blink & articulation blend */
  skinHex: string;
  /** Sampled lip hex for subtle interior lip blend */
  lipHex: string;
}

export const DEFAULT_AVATAR_CONFIG: NathanAvatarConfig = {
  mode: 'studio',
  mouthX: 0.5,
  mouthY: 0.62,
  mouthWidth: 0.16,
  skinHex: '#8d5b3e',
  lipHex: '#5c2c29',
};

function getStorageKey(uid: string): string {
  return `nfl_nathan_avatar_${uid}`;
}

export function loadNathanAvatarConfig(uid: string): NathanAvatarConfig {
  try {
    const raw = window.localStorage.getItem(getStorageKey(uid));
    if (!raw) return DEFAULT_AVATAR_CONFIG;
    const parsed = JSON.parse(raw) as Partial<NathanAvatarConfig>;
    return {
      mode: parsed.mode === 'photo' && typeof parsed.photoDataUrl === 'string' && parsed.photoDataUrl.startsWith('data:image/')
        ? 'photo'
        : 'studio',
      photoDataUrl:
        typeof parsed.photoDataUrl === 'string' && parsed.photoDataUrl.startsWith('data:image/')
          ? parsed.photoDataUrl
          : undefined,
      mouthX:
        typeof parsed.mouthX === 'number' && Number.isFinite(parsed.mouthX)
          ? Math.max(0.2, Math.min(0.8, parsed.mouthX))
          : DEFAULT_AVATAR_CONFIG.mouthX,
      mouthY:
        typeof parsed.mouthY === 'number' && Number.isFinite(parsed.mouthY)
          ? Math.max(0.3, Math.min(0.88, parsed.mouthY))
          : DEFAULT_AVATAR_CONFIG.mouthY,
      mouthWidth:
        typeof parsed.mouthWidth === 'number' && Number.isFinite(parsed.mouthWidth)
          ? Math.max(0.08, Math.min(0.32, parsed.mouthWidth))
          : DEFAULT_AVATAR_CONFIG.mouthWidth,
      skinHex:
        typeof parsed.skinHex === 'string' && /^#[0-9a-f]{6}$/i.test(parsed.skinHex)
          ? parsed.skinHex
          : DEFAULT_AVATAR_CONFIG.skinHex,
      lipHex:
        typeof parsed.lipHex === 'string' && /^#[0-9a-f]{6}$/i.test(parsed.lipHex)
          ? parsed.lipHex
          : DEFAULT_AVATAR_CONFIG.lipHex,
    };
  } catch {
    return DEFAULT_AVATAR_CONFIG;
  }
}

export function saveNathanAvatarConfig(uid: string, config: NathanAvatarConfig): void {
  try {
    window.localStorage.setItem(getStorageKey(uid), JSON.stringify(config));
  } catch {
    // Ignore storage quota errors gracefully
  }
}

export function clearNathanAvatarConfig(uid: string): void {
  try {
    window.localStorage.removeItem(getStorageKey(uid));
  } catch {
    // Ignore storage errors
  }
}

function rgbToHex(r: number, g: number, b: number): string {
  const clamp = (v: number) => Math.max(0, Math.min(255, Math.round(v)));
  return (
    '#' +
    [clamp(r), clamp(g), clamp(b)]
      .map((v) => v.toString(16).padStart(2, '0'))
      .join('')
  );
}

function sampleRegionAverage(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  halfSize: number
): string {
  const x = Math.max(0, Math.floor(cx - halfSize));
  const y = Math.max(0, Math.floor(cy - halfSize));
  const w = Math.max(1, Math.min(ctx.canvas.width - x, Math.floor(halfSize * 2)));
  const h = Math.max(1, Math.min(ctx.canvas.height - y, Math.floor(halfSize * 2)));
  const data = ctx.getImageData(x, y, w, h).data;
  let r = 0;
  let g = 0;
  let b = 0;
  let count = 0;
  for (let i = 0; i < data.length; i += 4) {
    r += data[i];
    g += data[i + 1];
    b += data[i + 2];
    count++;
  }
  if (!count) return DEFAULT_AVATAR_CONFIG.skinHex;
  return rgbToHex(r / count, g / count, b / count);
}

export function sampleFaceTonesFromImage(
  img: HTMLImageElement,
  mouthX: number,
  mouthY: number
): { skinHex: string; lipHex: string } {
  try {
    const c = document.createElement('canvas');
    c.width = 160;
    c.height = 160;
    const ctx = c.getContext('2d');
    if (!ctx) return { skinHex: DEFAULT_AVATAR_CONFIG.skinHex, lipHex: DEFAULT_AVATAR_CONFIG.lipHex };
    ctx.drawImage(img, 0, 0, 160, 160);
    const skinHex = sampleRegionAverage(ctx, mouthX * 160, Math.max(20, (mouthY - 0.12) * 160), 10);
    const lipHex = sampleRegionAverage(ctx, mouthX * 160, mouthY * 160, 5);
    return { skinHex, lipHex };
  } catch {
    return { skinHex: DEFAULT_AVATAR_CONFIG.skinHex, lipHex: DEFAULT_AVATAR_CONFIG.lipHex };
  }
}

export async function processUploadedAvatarFile(file: File): Promise<NathanAvatarConfig> {
  if (!file.type.startsWith('image/')) {
    throw new Error('Please choose an image file (JPG, PNG, or WebP).');
  }
  if (file.size > 15 * 1024 * 1024) {
    throw new Error('Image is too large. Please pick a photo under 15 MB.');
  }

  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Could not read that image. Try another photo.'));
      el.src = objectUrl;
    });

    // Center-crop to a clean 640x640 portrait favoring the upper-middle face area
    const targetSize = 640;
    const canvas = document.createElement('canvas');
    canvas.width = targetSize;
    canvas.height = targetSize;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Image processing is unavailable in this browser.');

    const srcW = img.naturalWidth || img.width;
    const srcH = img.naturalHeight || img.height;
    const side = Math.min(srcW, srcH);
    const sx = (srcW - side) / 2;
    const sy = srcH > srcW ? Math.min((srcH - side) * 0.25, srcH - side) : (srcH - side) / 2;

    ctx.drawImage(img, sx, sy, side, side, 0, 0, targetSize, targetSize);
    const photoDataUrl = canvas.toDataURL('image/jpeg', 0.86);

    const mouthX = DEFAULT_AVATAR_CONFIG.mouthX;
    const mouthY = DEFAULT_AVATAR_CONFIG.mouthY;
    const skinHex = sampleRegionAverage(ctx, mouthX * targetSize, (mouthY - 0.14) * targetSize, 26);
    const lipHex = sampleRegionAverage(ctx, mouthX * targetSize, mouthY * targetSize, 12);

    return {
      mode: 'photo',
      photoDataUrl,
      mouthX,
      mouthY,
      mouthWidth: DEFAULT_AVATAR_CONFIG.mouthWidth,
      skinHex,
      lipHex,
    };
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

export function detectGestureFromText(text: string): AvatarGesture | null {
  const lower = text.toLowerCase();
  if (!lower.trim()) return null;

  if (/\b(haha|hahaha|hehe|lol|lmao|joke|funny|hilarious|kicheko|cheka|utani)\b|[😂🤣😆😄]/u.test(lower)) {
    return 'laugh';
  }
  if (/\b(hello|haloo|halo|hey|hi|habari|mambo|karibu|welcome|bye|goodbye|kwaheri|baadaye)\b/u.test(lower)) {
    return 'wave';
  }
  if (/\b(whoa|wow|oh really|amazing|kweli|hatari|ajabu|incredible|unbelievable)\b|[😮😲🤯]/u.test(lower)) {
    return 'surprised';
  }
  if (/\b(hmm|let me think|actually|interesting|ngoja|fikiri|subiri|je,|why|kwa nini)\b/u.test(lower)) {
    return 'think';
  }
  if (/\b(first|second|step|because|example|means|works|kwanza|pili|kwa sababu|mfano|hatua)\b/u.test(lower)) {
    return 'explain';
  }
  if (/\b(yes|exactly|sure|right|definitely|ndiyo|sawa|kweli kabisa|hakika|listening)\b/u.test(lower)) {
    return 'nod';
  }
  return null;
}

export const GESTURE_LABELS: Record<AvatarGesture, string> = {
  idle: 'Listening',
  wave: 'Waving',
  explain: 'Explaining',
  laugh: 'Laughing',
  think: 'Thinking',
  nod: 'Nodding',
  surprised: 'Surprised',
};
