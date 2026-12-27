// Loud cross-device ringtone library, ringback, and audio-unlock engine for mobile & desktop browsers.

const SAMPLE_RATE = 22050;
const RINGTONE_STORAGE_KEY = 'nfl_chatter_ringtone_id';

export interface RingtoneOption {
  id: string;
  name: string;
  description: string;
  isDefault?: boolean;
}

export const DEFAULT_RINGTONE_ID = 'nfl-classic';

export const RINGTONES: RingtoneOption[] = [
  {
    id: 'nfl-classic',
    name: 'Classic Bell',
    description: 'Bright ascending smartphone ring',
    isDefault: true,
  },
  {
    id: 'old-telephone',
    name: 'Retro Twin-Bell',
    description: 'Loud classic landline office ring',
  },
  {
    id: 'marimba-pulse',
    name: 'Marimba Groove',
    description: 'Rhythmic warm melodic marimba',
  },
  {
    id: 'digital-chime',
    name: 'Crystal Digital',
    description: 'Crisp high-clarity chime tones',
  },
  {
    id: 'urgent-alert',
    name: 'High-Power Alert',
    description: 'Extra-loud tone for noisy places',
  },
  {
    id: 'calm-harbor',
    name: 'Warm Harp',
    description: 'Smooth resonant chord arpeggio',
  },
];

let sharedAudioCtx: AudioContext | null = null;
let ringAudioEl: HTMLAudioElement | null = null;
let notifAudioEl: HTMLAudioElement | null = null;
let audioUnlocked = false;
let unlockListenersAttached = false;
const ringtoneWavCache = new Map<string, string>();
let ringbackWavUrl: string | null = null;
let msgChimeWavUrl: string | null = null;
let msgPopWavUrl: string | null = null;

// Tiny silent WAV data URI used solely to prime the persistent <audio> element on first tap/click
const SILENT_WAV_DATA_URI =
  'data:audio/wav;base64,UklGRigAAABXQVZFZm10IBIAAAABAAEARKwAAIhYAQACABAAAABkYXRhAgAAAAEA';

export function resolveRingtoneId(id?: string | null): string {
  if (id && RINGTONES.some((r) => r.id === id)) return id;
  return DEFAULT_RINGTONE_ID;
}

export function getSavedRingtoneId(): string {
  if (typeof window === 'undefined') return DEFAULT_RINGTONE_ID;
  try {
    return resolveRingtoneId(window.localStorage.getItem(RINGTONE_STORAGE_KEY));
  } catch {
    return DEFAULT_RINGTONE_ID;
  }
}

export function saveRingtoneId(id: string): string {
  const valid = resolveRingtoneId(id);
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(RINGTONE_STORAGE_KEY, valid);
    } catch {
      // Ignore storage errors
    }
  }
  return valid;
}

function getAudioContextClass(): typeof AudioContext | null {
  if (typeof window === 'undefined') return null;
  return (
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext ||
    null
  );
}

export function getSharedAudioContext(): AudioContext | null {
  const Ctx = getAudioContextClass();
  if (!Ctx) return null;
  if (!sharedAudioCtx || sharedAudioCtx.state === 'closed') {
    sharedAudioCtx = new Ctx();
  }
  return sharedAudioCtx;
}

function getRingAudioElement(): HTMLAudioElement | null {
  if (typeof window === 'undefined') return null;
  if (!ringAudioEl) {
    ringAudioEl = new Audio();
    ringAudioEl.preload = 'auto';
    ringAudioEl.setAttribute('playsinline', '');
  }
  return ringAudioEl;
}

function getNotifAudioElement(): HTMLAudioElement | null {
  if (typeof window === 'undefined') return null;
  if (!notifAudioEl) {
    notifAudioEl = new Audio();
    notifAudioEl.preload = 'auto';
    notifAudioEl.setAttribute('playsinline', '');
  }
  return notifAudioEl;
}

function encodeMonoWavBlobUrl(samples: Float32Array, sampleRate = SAMPLE_RATE): string {
  const numSamples = samples.length;
  const buffer = new ArrayBuffer(44 + numSamples * 2);
  const view = new DataView(buffer);

  const writeStr = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i++) {
      view.setUint8(offset + i, str.charCodeAt(i));
    }
  };

  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + numSamples * 2, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeStr(36, 'data');
  view.setUint32(40, numSamples * 2, true);

  let offset = 44;
  for (let i = 0; i < numSamples; i++) {
    const clamped = Math.max(-1, Math.min(1, samples[i]));
    view.setInt16(offset, clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff, true);
    offset += 2;
  }

  const blob = new Blob([buffer], { type: 'audio/wav' });
  return URL.createObjectURL(blob);
}

function normalizeLoud(samples: Float32Array, targetPeak = 0.92): void {
  let maxAbs = 0;
  for (let i = 0; i < samples.length; i++) {
    const a = Math.abs(samples[i]);
    if (a > maxAbs) maxAbs = a;
  }
  if (maxAbs > 0) {
    const scale = targetPeak / maxAbs;
    for (let i = 0; i < samples.length; i++) {
      samples[i] *= scale;
    }
  }
}

function addNotes(
  samples: Float32Array,
  notes: Array<{ start: number; dur: number; freqs: number[]; decayPow?: number; tremoloHz?: number }>
): void {
  const totalSamples = samples.length;
  for (const note of notes) {
    const startIdx = Math.floor(note.start * SAMPLE_RATE);
    const lenIdx = Math.floor(note.dur * SAMPLE_RATE);
    const decayPow = note.decayPow ?? 0.55;
    const tremHz = note.tremoloHz ?? 22;
    for (let i = 0; i < lenIdx && startIdx + i < totalSamples; i++) {
      const t = i / SAMPLE_RATE;
      const progress = i / lenIdx;
      const attack = Math.min(1, t / 0.008);
      const decay = Math.pow(1 - progress, decayPow);
      const tremolo = tremHz > 0 ? 0.86 + 0.14 * Math.sin(2 * Math.PI * tremHz * t) : 1;

      let sig = 0;
      note.freqs.forEach((f, idx) => {
        const weight = idx === 0 ? 0.65 : idx === 1 ? 0.28 : 0.16;
        sig += weight * Math.sin(2 * Math.PI * f * t);
      });

      samples[startIdx + i] += sig * attack * decay * tremolo;
    }
  }
}

/**
 * Generates a loud, crisp PCM WAV ringtone loop for the selected ringtone ID.
 */
function getRingtoneWavUrl(ringtoneId?: string): string {
  const id = resolveRingtoneId(ringtoneId);
  const cached = ringtoneWavCache.get(id);
  if (cached) return cached;

  let samples: Float32Array;

  if (id === 'old-telephone') {
    const totalSamples = Math.floor(SAMPLE_RATE * 2.9);
    samples = new Float32Array(totalSamples);
    const bursts = [
      { start: 0.02, end: 0.82 },
      { start: 1.05, end: 1.85 },
    ];
    for (const b of bursts) {
      const sIdx = Math.floor(b.start * SAMPLE_RATE);
      const eIdx = Math.floor(b.end * SAMPLE_RATE);
      for (let i = sIdx; i < eIdx && i < totalSamples; i++) {
        const t = (i - sIdx) / SAMPLE_RATE;
        const env = Math.min(1, t / 0.015) * Math.min(1, ((eIdx - i) / SAMPLE_RATE) / 0.02);
        // Mechanical clapper 22 Hz modulation on twin bell frequencies
        const clapper = 0.55 + 0.45 * Math.sin(2 * Math.PI * 22 * t);
        const bell =
          0.55 * Math.sin(2 * Math.PI * 980 * t) +
          0.45 * Math.sin(2 * Math.PI * 1340 * t) +
          0.25 * Math.sin(2 * Math.PI * 2020 * t);
        samples[i] = bell * clapper * env;
      }
    }
  } else if (id === 'marimba-pulse') {
    const totalSamples = Math.floor(SAMPLE_RATE * 2.8);
    samples = new Float32Array(totalSamples);
    addNotes(samples, [
      { start: 0.02, dur: 0.16, freqs: [523.25, 1046.5, 2093], decayPow: 1.3, tremoloHz: 0 },
      { start: 0.18, dur: 0.16, freqs: [659.25, 1318.5], decayPow: 1.3, tremoloHz: 0 },
      { start: 0.34, dur: 0.16, freqs: [783.99, 1567.98], decayPow: 1.3, tremoloHz: 0 },
      { start: 0.5, dur: 0.22, freqs: [987.77, 1975.53], decayPow: 1.1, tremoloHz: 0 },
      { start: 0.72, dur: 0.16, freqs: [783.99, 1567.98], decayPow: 1.3, tremoloHz: 0 },
      { start: 0.88, dur: 0.28, freqs: [1046.5, 1567.98, 2093], decayPow: 0.9, tremoloHz: 0 },

      { start: 1.32, dur: 0.16, freqs: [523.25, 1046.5, 2093], decayPow: 1.3, tremoloHz: 0 },
      { start: 1.48, dur: 0.16, freqs: [659.25, 1318.5], decayPow: 1.3, tremoloHz: 0 },
      { start: 1.64, dur: 0.16, freqs: [783.99, 1567.98], decayPow: 1.3, tremoloHz: 0 },
      { start: 1.8, dur: 0.22, freqs: [987.77, 1975.53], decayPow: 1.1, tremoloHz: 0 },
      { start: 2.02, dur: 0.34, freqs: [1046.5, 1318.5, 1567.98], decayPow: 0.8, tremoloHz: 0 },
    ]);
  } else if (id === 'digital-chime') {
    const totalSamples = Math.floor(SAMPLE_RATE * 2.7);
    samples = new Float32Array(totalSamples);
    addNotes(samples, [
      { start: 0.02, dur: 0.14, freqs: [1046.5, 2093], decayPow: 0.7 },
      { start: 0.15, dur: 0.14, freqs: [1318.51, 2637.02], decayPow: 0.7 },
      { start: 0.28, dur: 0.14, freqs: [1567.98, 3135.96], decayPow: 0.7 },
      { start: 0.41, dur: 0.2, freqs: [2093, 1567.98], decayPow: 0.6 },
      { start: 0.62, dur: 0.28, freqs: [1567.98, 1046.5], decayPow: 0.6 },

      { start: 1.1, dur: 0.14, freqs: [1046.5, 2093], decayPow: 0.7 },
      { start: 1.23, dur: 0.14, freqs: [1318.51, 2637.02], decayPow: 0.7 },
      { start: 1.36, dur: 0.14, freqs: [1567.98, 3135.96], decayPow: 0.7 },
      { start: 1.49, dur: 0.38, freqs: [2093, 1567.98, 1046.5], decayPow: 0.5 },
    ]);
  } else if (id === 'urgent-alert') {
    const totalSamples = Math.floor(SAMPLE_RATE * 2.2);
    samples = new Float32Array(totalSamples);
    const pulses = [0.02, 0.22, 0.42, 0.9, 1.1, 1.3];
    for (const pStart of pulses) {
      const sIdx = Math.floor(pStart * SAMPLE_RATE);
      const lenIdx = Math.floor(0.14 * SAMPLE_RATE);
      for (let i = 0; i < lenIdx && sIdx + i < totalSamples; i++) {
        const t = i / SAMPLE_RATE;
        const env = Math.min(1, t / 0.006) * Math.min(1, (0.14 - t) / 0.01);
        const freq = Math.floor(t * 16) % 2 === 0 ? 1480 : 1975;
        const sig = 0.7 * Math.sin(2 * Math.PI * freq * t) + 0.3 * Math.sin(2 * Math.PI * freq * 1.5 * t);
        samples[sIdx + i] = sig * env;
      }
    }
  } else if (id === 'calm-harbor') {
    const totalSamples = Math.floor(SAMPLE_RATE * 3.0);
    samples = new Float32Array(totalSamples);
    addNotes(samples, [
      { start: 0.03, dur: 0.42, freqs: [698.46, 1396.91], decayPow: 0.9, tremoloHz: 6 },
      { start: 0.23, dur: 0.42, freqs: [880, 1760], decayPow: 0.9, tremoloHz: 6 },
      { start: 0.43, dur: 0.48, freqs: [1046.5, 2093], decayPow: 0.8, tremoloHz: 6 },
      { start: 0.65, dur: 0.65, freqs: [1318.51, 880, 698.46], decayPow: 0.75, tremoloHz: 6 },

      { start: 1.45, dur: 0.42, freqs: [783.99, 1567.98], decayPow: 0.9, tremoloHz: 6 },
      { start: 1.65, dur: 0.42, freqs: [987.77, 1975.53], decayPow: 0.9, tremoloHz: 6 },
      { start: 1.85, dur: 0.7, freqs: [1174.66, 987.77, 783.99], decayPow: 0.75, tremoloHz: 6 },
    ]);
  } else {
    // 'nfl-classic' (Default)
    const totalSamples = Math.floor(SAMPLE_RATE * 2.8);
    samples = new Float32Array(totalSamples);
    addNotes(samples, [
      { start: 0.02, dur: 0.14, freqs: [880, 1760] },
      { start: 0.15, dur: 0.14, freqs: [1108.73, 2217.46] },
      { start: 0.28, dur: 0.14, freqs: [1318.51, 2637.02] },
      { start: 0.41, dur: 0.28, freqs: [1760, 1318.51, 880] },

      { start: 0.88, dur: 0.14, freqs: [880, 1760] },
      { start: 1.01, dur: 0.14, freqs: [1108.73, 2217.46] },
      { start: 1.14, dur: 0.14, freqs: [1318.51, 2637.02] },
      { start: 1.27, dur: 0.34, freqs: [1760, 1318.51, 880] },
    ]);
  }

  normalizeLoud(samples, 0.92);
  const url = encodeMonoWavBlobUrl(samples);
  ringtoneWavCache.set(id, url);
  return url;
}

/**
 * Generates a realistic telephone ringback tone ("tuuuut... tuuuut...") for the caller.
 */
function getRingbackWavUrl(): string {
  if (ringbackWavUrl) return ringbackWavUrl;

  const durationSec = 3.0;
  const totalSamples = Math.floor(SAMPLE_RATE * durationSec);
  const samples = new Float32Array(totalSamples);

  const toneLen = Math.floor(1.1 * SAMPLE_RATE);
  for (let i = 0; i < toneLen; i++) {
    const t = i / SAMPLE_RATE;
    const fadeIn = Math.min(1, t / 0.02);
    const fadeOut = Math.min(1, (1.1 - t) / 0.03);
    const env = fadeIn * fadeOut;
    const sig = 0.5 * Math.sin(2 * Math.PI * 440 * t) + 0.5 * Math.sin(2 * Math.PI * 480 * t);
    samples[i] = sig * env * 0.32;
  }

  ringbackWavUrl = encodeMonoWavBlobUrl(samples);
  return ringbackWavUrl;
}

/**
 * Generates a crisp, loud two-note message notification chime ("ding-ding!" ~0.42s).
 */
function getMessageChimeWavUrl(): string {
  if (msgChimeWavUrl) return msgChimeWavUrl;
  const durationSec = 0.46;
  const samples = new Float32Array(Math.floor(SAMPLE_RATE * durationSec));
  addNotes(samples, [
    { start: 0.005, dur: 0.14, freqs: [783.99, 1567.98, 2351.97], decayPow: 1.0, tremoloHz: 0 },
    { start: 0.115, dur: 0.32, freqs: [1174.66, 2349.32, 3523.98], decayPow: 0.85, tremoloHz: 0 },
  ]);
  normalizeLoud(samples, 0.88);
  msgChimeWavUrl = encodeMonoWavBlobUrl(samples);
  return msgChimeWavUrl;
}

/**
 * Generates a softer, pleasant single pop-chime when receiving a message inside the open chat.
 */
function getMessagePopWavUrl(): string {
  if (msgPopWavUrl) return msgPopWavUrl;
  const durationSec = 0.24;
  const samples = new Float32Array(Math.floor(SAMPLE_RATE * durationSec));
  addNotes(samples, [
    { start: 0.005, dur: 0.21, freqs: [987.77, 1975.53], decayPow: 1.2, tremoloHz: 0 },
  ]);
  normalizeLoud(samples, 0.6);
  msgPopWavUrl = encodeMonoWavBlobUrl(samples);
  return msgPopWavUrl;
}

export function unlockAudioEngine(): void {
  if (typeof window === 'undefined') return;

  try {
    const ctx = getSharedAudioContext();
    if (ctx) {
      if (ctx.state === 'suspended') {
        void ctx.resume().catch(() => {});
      }
      const silentBuf = ctx.createBuffer(1, 1, 22050);
      const src = ctx.createBufferSource();
      src.buffer = silentBuf;
      src.connect(ctx.destination);
      src.start(0);
      audioUnlocked = true;
    }
  } catch {
    // Ignore unlock failures
  }

  for (const el of [getRingAudioElement(), getNotifAudioElement()]) {
    try {
      if (el && el.paused && !el.dataset.ringActive) {
        el.src = SILENT_WAV_DATA_URI;
        el.loop = false;
        el.volume = 0.01;
        const p = el.play();
        if (p) {
          p.then(() => {
            if (!el.dataset.ringActive) {
              el.pause();
              el.currentTime = 0;
            }
            audioUnlocked = true;
          }).catch(() => {});
        }
      }
    } catch {
      // Ignore element prime failures
    }
  }
}

export function initAudioUnlockListeners(): void {
  if (typeof window === 'undefined' || unlockListenersAttached) return;
  unlockListenersAttached = true;

  const handler = () => {
    unlockAudioEngine();
    if (audioUnlocked) {
      window.removeEventListener('pointerdown', handler, true);
      window.removeEventListener('touchstart', handler, true);
      window.removeEventListener('click', handler, true);
      window.removeEventListener('keydown', handler, true);
    }
  };

  window.addEventListener('pointerdown', handler, { capture: true, passive: true });
  window.addEventListener('touchstart', handler, { capture: true, passive: true });
  window.addEventListener('click', handler, { capture: true, passive: true });
  window.addEventListener('keydown', handler, { capture: true, passive: true });
}

function playWebAudioRingBurst(ringtoneId?: string): boolean {
  const id = resolveRingtoneId(ringtoneId);
  try {
    const ctx = getSharedAudioContext();
    if (!ctx) return false;
    if (ctx.state === 'suspended') {
      void ctx.resume().catch(() => {});
    }
    if (ctx.state !== 'running') return false;

    const now = ctx.currentTime;
    const sequence =
      id === 'old-telephone'
        ? [
            { offset: 0.0, dur: 0.35, freq: 980 },
            { offset: 0.38, dur: 0.35, freq: 1340 },
            { offset: 0.95, dur: 0.35, freq: 980 },
            { offset: 1.33, dur: 0.35, freq: 1340 },
          ]
        : id === 'marimba-pulse'
          ? [
              { offset: 0.0, dur: 0.15, freq: 523.25 },
              { offset: 0.16, dur: 0.15, freq: 659.25 },
              { offset: 0.32, dur: 0.15, freq: 783.99 },
              { offset: 0.48, dur: 0.22, freq: 987.77 },
              { offset: 0.72, dur: 0.28, freq: 1046.5 },
            ]
          : id === 'digital-chime'
            ? [
                { offset: 0.0, dur: 0.14, freq: 1046.5 },
                { offset: 0.14, dur: 0.14, freq: 1318.51 },
                { offset: 0.28, dur: 0.14, freq: 1567.98 },
                { offset: 0.42, dur: 0.28, freq: 2093 },
              ]
            : id === 'urgent-alert'
              ? [
                  { offset: 0.0, dur: 0.14, freq: 1480 },
                  { offset: 0.2, dur: 0.14, freq: 1975 },
                  { offset: 0.4, dur: 0.14, freq: 1480 },
                  { offset: 0.9, dur: 0.14, freq: 1975 },
                  { offset: 1.1, dur: 0.14, freq: 1480 },
                ]
              : id === 'calm-harbor'
                ? [
                    { offset: 0.0, dur: 0.35, freq: 698.46 },
                    { offset: 0.22, dur: 0.35, freq: 880 },
                    { offset: 0.44, dur: 0.42, freq: 1046.5 },
                    { offset: 0.7, dur: 0.5, freq: 1318.51 },
                  ]
                : [
                    { offset: 0.0, dur: 0.13, freq: 880 },
                    { offset: 0.13, dur: 0.13, freq: 1108.73 },
                    { offset: 0.26, dur: 0.13, freq: 1318.51 },
                    { offset: 0.39, dur: 0.26, freq: 1760 },
                    { offset: 0.85, dur: 0.13, freq: 880 },
                    { offset: 0.98, dur: 0.13, freq: 1108.73 },
                    { offset: 1.11, dur: 0.13, freq: 1318.51 },
                    { offset: 1.24, dur: 0.3, freq: 1760 },
                  ];

    for (const step of sequence) {
      const osc = ctx.createOscillator();
      const harm = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'triangle';
      harm.type = 'sine';
      osc.frequency.setValueAtTime(step.freq, now + step.offset);
      harm.frequency.setValueAtTime(step.freq * 2, now + step.offset);

      gain.gain.setValueAtTime(0.001, now + step.offset);
      gain.gain.exponentialRampToValueAtTime(0.75, now + step.offset + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.001, now + step.offset + step.dur);

      osc.connect(gain);
      harm.connect(gain);
      gain.connect(ctx.destination);

      osc.start(now + step.offset);
      harm.start(now + step.offset);
      osc.stop(now + step.offset + step.dur + 0.02);
      harm.stop(now + step.offset + step.dur + 0.02);
    }
    return true;
  } catch {
    return false;
  }
}

export interface RingController {
  stop: () => void;
  retryUnmute: () => void;
}

/**
 * Starts a loud looping incoming-call ringtone + phone vibration.
 */
export function startIncomingRingtone(
  onAutoplayBlocked?: (blocked: boolean) => void,
  ringtoneId?: string
): RingController {
  const chosenId = resolveRingtoneId(ringtoneId ?? getSavedRingtoneId());
  let stopped = false;
  let webAudioInterval: number | null = null;
  let vibrateInterval: number | null = null;

  const triggerVibrate = () => {
    try {
      navigator.vibrate?.([550, 200, 550, 1100]);
    } catch {
      // Vibration not supported on desktop/iOS
    }
  };

  triggerVibrate();
  vibrateInterval = window.setInterval(() => {
    if (!stopped) triggerVibrate();
  }, 2600);

  const startWebAudioFallback = () => {
    if (stopped || webAudioInterval !== null) return;
    const played = playWebAudioRingBurst(chosenId);
    if (!played) {
      onAutoplayBlocked?.(true);
    } else {
      onAutoplayBlocked?.(false);
    }
    webAudioInterval = window.setInterval(() => {
      if (!stopped) {
        const ok = playWebAudioRingBurst(chosenId);
        if (ok) onAutoplayBlocked?.(false);
      }
    }, 2800);
  };

  const playHtmlAudio = () => {
    if (stopped) return;
    const el = getRingAudioElement();
    if (!el) {
      startWebAudioFallback();
      return;
    }
    el.dataset.ringActive = '1';
    el.src = getRingtoneWavUrl(chosenId);
    el.loop = true;
    el.volume = 1.0;
    el.currentTime = 0;

    const playPromise = el.play();
    if (playPromise) {
      playPromise
        .then(() => {
          if (!stopped) onAutoplayBlocked?.(false);
        })
        .catch(() => {
          if (!stopped) startWebAudioFallback();
        });
    }
  };

  playHtmlAudio();

  return {
    retryUnmute: () => {
      if (stopped) return;
      unlockAudioEngine();
      if (webAudioInterval !== null) {
        window.clearInterval(webAudioInterval);
        webAudioInterval = null;
      }
      playHtmlAudio();
    },
    stop: () => {
      stopped = true;
      if (webAudioInterval !== null) {
        window.clearInterval(webAudioInterval);
        webAudioInterval = null;
      }
      if (vibrateInterval !== null) {
        window.clearInterval(vibrateInterval);
        vibrateInterval = null;
      }
      try {
        navigator.vibrate?.(0);
      } catch {
        // Ignore
      }
      const el = getRingAudioElement();
      if (el) {
        delete el.dataset.ringActive;
        el.pause();
        el.loop = false;
        el.currentTime = 0;
      }
    },
  };
}

/**
 * Starts a telephone ringback tone ("tuuuut...") for the caller while waiting.
 */
export function startOutgoingRingback(): RingController {
  let stopped = false;

  const el = getRingAudioElement();
  if (el) {
    el.dataset.ringActive = '1';
    el.src = getRingbackWavUrl();
    el.loop = true;
    el.volume = 0.7;
    el.currentTime = 0;
    el.play().catch(() => {});
  }

  return {
    retryUnmute: () => {
      if (stopped) return;
      unlockAudioEngine();
      el?.play().catch(() => {});
    },
    stop: () => {
      stopped = true;
      if (el) {
        delete el.dataset.ringActive;
        el.pause();
        el.loop = false;
        el.currentTime = 0;
      }
    },
  };
}

/**
 * Plays a loud sample of a chosen ringtone (for Settings selector preview).
 */
export function playRingtonePreview(ringtoneId?: string, onEnded?: () => void): void {
  const chosenId = resolveRingtoneId(ringtoneId ?? getSavedRingtoneId());
  unlockAudioEngine();
  const el = getRingAudioElement();
  if (el) {
    delete el.dataset.ringActive;
    el.pause();
    el.src = getRingtoneWavUrl(chosenId);
    el.loop = false;
    el.volume = 1.0;
    el.currentTime = 0;
    el.onended = () => {
      onEnded?.();
    };
    el.play().catch(() => {
      playWebAudioRingBurst(chosenId);
      onEnded?.();
    });
  } else {
    playWebAudioRingBurst(chosenId);
    onEnded?.();
  }
}

export function stopRingtonePreview(): void {
  const el = getRingAudioElement();
  if (el && !el.dataset.ringActive) {
    el.pause();
    el.currentTime = 0;
    el.onended = null;
  }
}

function playWebAudioMessageChime(inActiveChat: boolean): void {
  try {
    const ctx = getSharedAudioContext();
    if (!ctx) return;
    if (ctx.state === 'suspended') {
      void ctx.resume().catch(() => {});
    }
    const now = ctx.currentTime;
    const notes = inActiveChat
      ? [{ offset: 0, dur: 0.16, freq: 987.77, peak: 0.28 }]
      : [
          { offset: 0, dur: 0.13, freq: 783.99, peak: 0.42 },
          { offset: 0.11, dur: 0.26, freq: 1174.66, peak: 0.48 },
        ];
    for (const n of notes) {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(n.freq, now + n.offset);
      gain.gain.setValueAtTime(0.001, now + n.offset);
      gain.gain.exponentialRampToValueAtTime(n.peak, now + n.offset + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.001, now + n.offset + n.dur);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + n.offset);
      osc.stop(now + n.offset + n.dur + 0.02);
    }
  } catch {
    // Ignore Web Audio blocks
  }
}

/**
 * Plays a crisp notification sound when a new message arrives on phone or PC.
 */
export function playMessageNotificationSound(inActiveChat = false): void {
  if (typeof window === 'undefined') return;
  if (!inActiveChat) {
    try {
      navigator.vibrate?.(95);
    } catch {
      // Ignore on unsupported devices
    }
  }

  const el = getNotifAudioElement();
  if (el) {
    el.dataset.ringActive = '1';
    el.src = inActiveChat ? getMessagePopWavUrl() : getMessageChimeWavUrl();
    el.loop = false;
    el.volume = inActiveChat ? 0.72 : 1.0;
    el.currentTime = 0;
    el.onended = () => {
      delete el.dataset.ringActive;
    };
    const p = el.play();
    if (p) {
      p.catch(() => {
        delete el.dataset.ringActive;
        playWebAudioMessageChime(inActiveChat);
      });
      return;
    }
  }
  playWebAudioMessageChime(inActiveChat);
}
