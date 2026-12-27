export type NathanVoiceId = 'Zephyr' | 'Puck' | 'Charon' | 'Kore' | 'Fenrir';

export interface NathanVoiceOption {
  id: NathanVoiceId;
  label: string;
  tagline: string;
  sampleLine: string;
}

export const DEFAULT_NATHAN_VOICE: NathanVoiceId = 'Puck';

export const NATHAN_VOICES: NathanVoiceOption[] = [
  {
    id: 'Puck',
    label: 'Puck',
    tagline: 'Upbeat, lively & expressive (Default)',
    sampleLine: "Hello! I'm Nathan AI speaking with the Puck voice.",
  },
  {
    id: 'Zephyr',
    label: 'Zephyr',
    tagline: 'Bright, friendly & balanced',
    sampleLine: "Hello! I'm Nathan AI speaking with the Zephyr voice.",
  },
  {
    id: 'Kore',
    label: 'Kore',
    tagline: 'Warm, calm & clear',
    sampleLine: "Hello! I'm Nathan AI speaking with the Kore voice.",
  },
  {
    id: 'Charon',
    label: 'Charon',
    tagline: 'Deep, steady & reassuring',
    sampleLine: "Hello! I'm Nathan AI speaking with the Charon voice.",
  },
  {
    id: 'Fenrir',
    label: 'Fenrir',
    tagline: 'Confident, energetic & bold',
    sampleLine: "Hello! I'm Nathan AI speaking with the Fenrir voice.",
  },
];

const NATHAN_VOICE_SET = new Set<string>(NATHAN_VOICES.map((v) => v.id));

export function isValidNathanVoiceId(value: unknown): value is NathanVoiceId {
  return typeof value === 'string' && NATHAN_VOICE_SET.has(value);
}

export function normalizeNathanVoiceId(value: unknown): NathanVoiceId {
  return isValidNathanVoiceId(value) ? value : DEFAULT_NATHAN_VOICE;
}

export function getNathanVoiceOption(value: unknown): NathanVoiceOption {
  const id = normalizeNathanVoiceId(value);
  return NATHAN_VOICES.find((v) => v.id === id) || NATHAN_VOICES[0];
}
