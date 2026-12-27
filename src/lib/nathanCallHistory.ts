export const NATHAN_HISTORY_UPDATED_EVENT = 'nfl:nathan-history-updated';
export const MAX_SAVED_NATHAN_MESSAGES = 120;

export interface NathanCallTranscriptEntry {
  id: string;
  speaker: 'user' | 'ai';
  text: string;
  createdAt: number;
}

export interface NathanSourceLink {
  url: string;
  title?: string;
}

export interface NathanStoredMessage {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  createdAt: number;
  source?: 'call';
  callMode?: 'audio' | 'video';
  callSessionId?: string;
  callDurationSec?: number;
  sources?: NathanSourceLink[];
  attachments?: Array<{
    id: string;
    kind: 'image' | 'audio' | 'video' | 'document' | 'text';
    name: string;
    mimeType: string;
    size: number;
  }>;
}

export function getNathanChatStorageKey(uid: string): string {
  return `nfl_nathan_ai_${uid}`;
}

export function loadNathanChatHistory(uid: string): NathanStoredMessage[] {
  try {
    const raw = window.localStorage.getItem(getNathanChatStorageKey(uid));
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as NathanStoredMessage[]) : [];
  } catch {
    return [];
  }
}

export function appendCallTranscriptToChat(
  uid: string,
  entries: NathanCallTranscriptEntry[],
  callMode: 'audio' | 'video',
  durationSec: number
): boolean {
  const cleaned = entries
    .map((entry) => ({
      ...entry,
      text: entry.text.replace(/\s+/g, ' ').trim(),
    }))
    .filter((entry) => entry.text.length > 0);

  if (cleaned.length === 0) return false;

  const callSessionId = `call_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
  const existing = loadNathanChatHistory(uid);

  const newMessages: NathanStoredMessage[] = cleaned.map((entry, idx) => ({
    id: `${callSessionId}_${idx}_${entry.id}`,
    role: entry.speaker === 'user' ? 'user' : 'assistant',
    text: entry.text,
    createdAt: entry.createdAt || Date.now(),
    source: 'call',
    callMode,
    callSessionId,
    ...(idx === 0 ? { callDurationSec: Math.max(0, Math.round(durationSec)) } : {}),
  }));

  const merged = [...existing, ...newMessages].slice(-MAX_SAVED_NATHAN_MESSAGES);
  try {
    window.localStorage.setItem(getNathanChatStorageKey(uid), JSON.stringify(merged));
    window.dispatchEvent(
      new CustomEvent(NATHAN_HISTORY_UPDATED_EVENT, { detail: { uid } })
    );
    return true;
  } catch {
    return false;
  }
}
