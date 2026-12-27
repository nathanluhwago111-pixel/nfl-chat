import React, { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  BookOpen,
  Check,
  Copy,
  ExternalLink,
  FileAudio,
  FileText,
  FileVideo,
  Image as ImageIcon,
  Lightbulb,
  Loader2,
  MessageCircle,
  Mic,
  Paperclip,
  Phone,
  SendHorizontal,
  Smartphone,
  Sparkles,
  Square,
  Trash2,
  Video,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { synthesizeNathanSpeech } from '../lib/nathanVoiceClient';
import {
  DEFAULT_NATHAN_VOICE,
  NATHAN_VOICES,
  normalizeNathanVoiceId,
  type NathanVoiceId,
} from '../lib/nathanVoices';
import {
  loadNathanChatHistory,
  MAX_SAVED_NATHAN_MESSAGES,
  NATHAN_HISTORY_UPDATED_EVENT,
  type NathanSourceLink,
} from '../lib/nathanCallHistory';
import { formatFileSize, formatTimeShort } from '../lib/media';
import type { UserProfile } from '../lib/types';
import { NathanAiIcon } from './NathanAiIcon';

type AiAttachmentKind = 'image' | 'audio' | 'video' | 'document' | 'text';

interface AiAttachmentMeta {
  id: string;
  kind: AiAttachmentKind;
  name: string;
  mimeType: string;
  size: number;
  previewUrl?: string; // session-only ObjectURL
}

interface PendingAiAttachment extends AiAttachmentMeta {
  data: string; // base64 for binary, UTF-8 text for 'text'
}

interface AiChatMessage {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  createdAt: number;
  source?: 'call';
  callMode?: 'audio' | 'video';
  callSessionId?: string;
  callDurationSec?: number;
  sources?: NathanSourceLink[];
  attachments?: AiAttachmentMeta[];
}

interface NathanAiPanelProps {
  me: UserProfile;
  onBack: () => void;
  onReplyComplete?: (replyText: string) => void;
  onStartVoiceCall?: () => void;
  onStartVideoCall?: () => void;
  onMessageFounder?: () => void;
  selectedVoice?: NathanVoiceId;
  autoSpeak?: boolean;
  onChangeVoice?: (voice: NathanVoiceId) => void;
  onToggleAutoSpeak?: () => void;
}

const MAX_ATTACHMENTS = 4;
const MAX_FILE_BYTES = 18 * 1024 * 1024; // 18 MB
const TEXT_EXTENSIONS =
  /\.(txt|md|markdown|csv|tsv|json|xml|html|htm|css|js|jsx|ts|tsx|py|java|kt|c|cpp|h|go|rs|php|rb|sh|sql|yaml|yml|ini|log|env\.example)$/i;

const STARTER_PROMPTS = [
  {
    icon: Smartphone,
    label: 'What can NFL Chatter do?',
    prompt: 'Tell me everything NFL Chatter can do and how to use its main features.',
  },
  {
    icon: Mic,
    label: 'Listen to a voice note',
    prompt: 'How do I send you a voice note, audio file, video, or PDF for you to understand?',
  },
  {
    icon: BookOpen,
    label: 'Explain photosynthesis simply',
    prompt: 'Explain photosynthesis simply like a great teacher for a student preparing for an exam.',
  },
  {
    icon: Lightbulb,
    label: 'Daily study & life tips',
    prompt: 'Give me practical daily habits to succeed in school, career, and personal life.',
  },
];

function normalizeMime(raw: string): string {
  const base = raw.split(';')[0].trim().toLowerCase();
  if (base === 'audio/mp3') return 'audio/mpeg';
  if (base === 'audio/x-wav' || base === 'audio/wave') return 'audio/wav';
  if (base === 'audio/x-m4a' || base === 'audio/m4a') return 'audio/mp4';
  if (base === 'audio/x-aac') return 'audio/aac';
  if (base === 'image/jpg') return 'image/jpeg';
  return base;
}

function classifyFile(file: File): { kind: AiAttachmentKind; mimeType: string } | null {
  const mime = normalizeMime(file.type || '');
  const name = file.name || '';
  if (mime.startsWith('image/') && ['image/jpeg', 'image/png', 'image/webp', 'image/gif'].includes(mime)) {
    return { kind: 'image', mimeType: mime };
  }
  if (
    mime.startsWith('audio/') ||
    /\.(mp3|wav|m4a|ogg|oga|webm|aac|flac|3gp)$/i.test(name)
  ) {
    const inferred =
      mime.startsWith('audio/')
        ? mime
        : name.toLowerCase().endsWith('.mp3')
          ? 'audio/mpeg'
          : name.toLowerCase().endsWith('.wav')
            ? 'audio/wav'
            : name.toLowerCase().endsWith('.m4a')
              ? 'audio/mp4'
              : name.toLowerCase().endsWith('.ogg') || name.toLowerCase().endsWith('.oga')
                ? 'audio/ogg'
                : name.toLowerCase().endsWith('.aac')
                  ? 'audio/aac'
                  : name.toLowerCase().endsWith('.flac')
                    ? 'audio/flac'
                    : 'audio/webm';
    return { kind: 'audio', mimeType: inferred };
  }
  if (mime.startsWith('video/') || /\.(mp4|mov|webm|mpeg|mpg|3gp|avi)$/i.test(name)) {
    const inferred =
      mime.startsWith('video/')
        ? mime
        : name.toLowerCase().endsWith('.mov')
          ? 'video/quicktime'
          : name.toLowerCase().endsWith('.webm')
            ? 'video/webm'
            : name.toLowerCase().endsWith('.3gp')
              ? 'video/3gpp'
              : name.toLowerCase().endsWith('.avi')
                ? 'video/x-msvideo'
                : 'video/mp4';
    return { kind: 'video', mimeType: inferred };
  }
  if (mime === 'application/pdf' || /\.pdf$/i.test(name)) {
    return { kind: 'document', mimeType: 'application/pdf' };
  }
  if (
    mime.startsWith('text/') ||
    mime === 'application/json' ||
    mime === 'application/xml' ||
    TEXT_EXTENSIONS.test(name)
  ) {
    return { kind: 'text', mimeType: mime || 'text/plain' };
  }
  return null;
}

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = String(reader.result || '');
      const idx = result.indexOf(',');
      resolve(idx >= 0 ? result.slice(idx + 1) : result);
    };
    reader.onerror = () => reject(new Error('Could not read file.'));
    reader.readAsDataURL(blob);
  });
}

function formatDuration(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}

function AttachmentBadgeIcon({ kind }: { kind: AiAttachmentKind }) {
  if (kind === 'audio') return <FileAudio className="h-4 w-4 text-[#06b6d4] shrink-0" />;
  if (kind === 'video') return <FileVideo className="h-4 w-4 text-[#a855f7] shrink-0" />;
  if (kind === 'image') return <ImageIcon className="h-4 w-4 text-[#10c998] shrink-0" />;
  return <FileText className="h-4 w-4 text-[#1d6feb] shrink-0" />;
}

function isSafeExternalHref(url: string): boolean {
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

function getSourceHostLabel(url: string): string {
  try {
    const host = new URL(url).hostname.replace(/^www\./, '');
    if (host.includes('youtube.com') || host === 'youtu.be') return 'YouTube';
    return host;
  } catch {
    return 'Open link';
  }
}

// Lightweight safe markdown renderer (no dangerouslySetInnerHTML)
function renderInline(
  line: string,
  keyPrefix: string,
  onMessageFounder?: () => void
): React.ReactNode[] {
  const tokenRegex =
    /(\[[^\]]+\]\((?:https?:\/\/|nfl:\/\/chat-founder)[^)]*\)|\*\*[^*]+\*\*|`[^`]+`|https?:\/\/[^\s<>()]+[^\s<>().,;:!?'"])/g;
  const tokens = line.split(tokenRegex);
  return tokens.map((tok, i) => {
    const mdLinkMatch = tok.match(/^\[([^\]]+)\]\(((?:https?:\/\/|nfl:\/\/chat-founder)[^)]*)\)$/);
    if (mdLinkMatch) {
      const [, label, href] = mdLinkMatch;
      if (href.startsWith('nfl://chat-founder')) {
        return (
          <button
            key={`${keyPrefix}-${i}`}
            type="button"
            onClick={() => onMessageFounder?.()}
            className="inline-flex items-center gap-1.5 rounded-lg bg-[#f59e0b]/20 hover:bg-[#f59e0b]/30 border border-[#f59e0b]/40 px-2.5 py-1 my-0.5 text-[12.5px] font-semibold text-[#92400e] dark:text-[#fde68a] transition-colors cursor-pointer align-middle"
          >
            <MessageCircle className="h-3.5 w-3.5 shrink-0" />
            <span>{label}</span>
          </button>
        );
      }
      if (isSafeExternalHref(href)) {
        return (
          <a
            key={`${keyPrefix}-${i}`}
            href={href}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1 font-medium underline underline-offset-2 text-[#1d6feb] dark:text-[#60a5fa] hover:opacity-80 break-all"
          >
            <span>{label}</span>
            <ExternalLink className="h-3 w-3 shrink-0 inline" />
          </a>
        );
      }
    }
    if (isSafeExternalHref(tok) && /^https?:\/\//i.test(tok)) {
      return (
        <a
          key={`${keyPrefix}-${i}`}
          href={tok}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex items-center gap-1 font-medium underline underline-offset-2 text-[#1d6feb] dark:text-[#60a5fa] hover:opacity-80 break-all"
        >
          <span>{tok.length > 52 ? `${tok.slice(0, 49)}...` : tok}</span>
          <ExternalLink className="h-3 w-3 shrink-0 inline" />
        </a>
      );
    }
    if (tok.startsWith('**') && tok.endsWith('**') && tok.length > 4) {
      return (
        <strong key={`${keyPrefix}-${i}`} className="font-semibold">
          {renderInline(tok.slice(2, -2), `${keyPrefix}-${i}-b`, onMessageFounder)}
        </strong>
      );
    }
    if (tok.startsWith('`') && tok.endsWith('`') && tok.length > 2) {
      return (
        <code
          key={`${keyPrefix}-${i}`}
          className="rounded bg-black/10 dark:bg-white/15 px-1.5 py-0.5 text-[12px] font-mono"
        >
          {tok.slice(1, -1)}
        </code>
      );
    }
    return <React.Fragment key={`${keyPrefix}-${i}`}>{tok}</React.Fragment>;
  });
}

function renderFormattedText(text: string, onMessageFounder?: () => void): React.ReactNode {
  const lines = text.split('\n');
  return (
    <div className="space-y-1.5 text-[13.5px] leading-relaxed break-words">
      {lines.map((rawLine, idx) => {
        const line = rawLine.trim();
        if (!line) {
          return <div key={idx} className="h-1" />;
        }
        const headingMatch = line.match(/^#{1,3}\s+(.+)$/);
        if (headingMatch) {
          return (
            <p key={idx} className="font-bold text-[14px] pt-1">
              {renderInline(headingMatch[1], `h-${idx}`, onMessageFounder)}
            </p>
          );
        }
        const bulletMatch = line.match(/^[-*•]\s+(.+)$/);
        if (bulletMatch) {
          return (
            <div key={idx} className="flex items-start gap-2 pl-1">
              <span className="mt-2 h-1.5 w-1.5 rounded-full bg-current opacity-65 shrink-0" />
              <span>{renderInline(bulletMatch[1], `b-${idx}`, onMessageFounder)}</span>
            </div>
          );
        }
        const numMatch = line.match(/^(\d+)[.)]\s+(.+)$/);
        if (numMatch) {
          return (
            <div key={idx} className="flex items-start gap-2 pl-0.5">
              <span className="font-semibold opacity-80 shrink-0">{numMatch[1]}.</span>
              <span>{renderInline(numMatch[2], `n-${idx}`, onMessageFounder)}</span>
            </div>
          );
        }
        return <p key={idx}>{renderInline(line, `p-${idx}`, onMessageFounder)}</p>;
      })}
    </div>
  );
}

interface NathanMessageRowProps {
  msg: AiChatMessage;
  isNewCallSession: boolean;
  isSpeaking: boolean;
  isLoadingAudio: boolean;
  isCopied: boolean;
  onMessageFounder?: () => void;
  onListen: (msgId: string, text: string) => void;
  onCopy: (msg: AiChatMessage) => void;
}

const NathanMessageRow = memo<NathanMessageRowProps>(
  ({
    msg,
    isNewCallSession,
    isSpeaking,
    isLoadingAudio,
    isCopied,
    onMessageFounder,
    onListen,
    onCopy,
  }) => {
    const isUser = msg.role === 'user';
    const renderedBody = useMemo(
      () => (msg.text ? renderFormattedText(msg.text, onMessageFounder) : null),
      [msg.text, onMessageFounder]
    );
    return (
      <React.Fragment>
        {isNewCallSession && (
          <div className="my-3 flex items-center justify-center gap-3 text-[11px] text-[#64748b] dark:text-[#94a3b8]">
            <span className="h-px flex-1 bg-black/8 dark:bg-white/10" />
            <span className="inline-flex items-center gap-1.5 font-medium whitespace-nowrap">
              {msg.callMode === 'video' ? (
                <Video className="h-3 w-3 text-[#38bdf8]" />
              ) : (
                <Phone className="h-3 w-3 text-[#10c998]" />
              )}
              <span>{msg.callMode === 'video' ? 'Video call' : 'Voice call'}</span>
              {typeof msg.callDurationSec === 'number' && msg.callDurationSec > 0 && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono tabular-nums">
                    {formatDuration(msg.callDurationSec)}
                  </span>
                </>
              )}
            </span>
            <span className="h-px flex-1 bg-black/8 dark:bg-white/10" />
          </div>
        )}
        <div
          className={`flex items-end gap-2 animate-msg-enter ${
            isUser ? 'justify-end' : 'justify-start'
          }`}
        >
          {!isUser && <NathanAiIcon size="xs" className="mb-1" />}
          <div
            className={`group relative max-w-[85%] sm:max-w-[78%] rounded-2xl px-3.5 py-2.5 shadow-xs ${
              isUser ? 'nfl-bubble-out rounded-br-sm' : 'nfl-bubble-in rounded-bl-sm'
            }`}
          >
            {msg.attachments && msg.attachments.length > 0 && (
              <div className="mb-2 space-y-2">
                {msg.attachments.map((att) => (
                  <div key={att.id}>
                    {att.kind === 'image' && att.previewUrl ? (
                      <img
                        src={att.previewUrl}
                        alt={att.name}
                        className="max-h-60 rounded-xl object-cover border border-white/15"
                      />
                    ) : att.kind === 'video' && att.previewUrl ? (
                      <video
                        src={att.previewUrl}
                        controls
                        className="max-h-64 w-full rounded-xl bg-black"
                      />
                    ) : att.kind === 'audio' && att.previewUrl ? (
                      <div className="rounded-xl bg-black/15 px-2.5 py-2 space-y-1">
                        <div className="flex items-center gap-1.5 text-[11px] opacity-90 truncate">
                          <FileAudio className="h-3.5 w-3.5 shrink-0" />
                          <span className="truncate">{att.name}</span>
                        </div>
                        <audio
                          src={att.previewUrl}
                          controls
                          className="h-8 w-56 sm:w-64 max-w-full"
                        />
                      </div>
                    ) : (
                      <div className="flex items-center gap-2 rounded-xl bg-black/12 px-3 py-2 text-xs">
                        <AttachmentBadgeIcon kind={att.kind} />
                        <div className="min-w-0 flex-1">
                          <p className="truncate font-medium">{att.name}</p>
                          <p className="text-[10px] opacity-70">{formatFileSize(att.size)}</p>
                        </div>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}

            {renderedBody}
            {!isUser && msg.sources && msg.sources.length > 0 && (
              <div className="mt-2.5 border-t border-black/10 dark:border-white/10 pt-2 space-y-1">
                <p className="text-[10.5px] font-semibold opacity-70">Live links & sources</p>
                <div className="flex flex-col gap-1">
                  {msg.sources.slice(0, 6).map((src) => {
                    const hostLabel = getSourceHostLabel(src.url);
                    return (
                      <a
                        key={src.url}
                        href={src.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="flex items-center justify-between gap-2 rounded-lg bg-black/6 dark:bg-white/8 hover:bg-black/12 dark:hover:bg-white/14 px-2.5 py-1.5 text-[11.5px] transition-colors"
                      >
                        <span className="truncate font-medium">
                          {src.title || hostLabel}
                        </span>
                        <span className="inline-flex items-center gap-1 shrink-0 text-[10.5px] opacity-70">
                          <span>{hostLabel}</span>
                          <ExternalLink className="h-3 w-3" />
                        </span>
                      </a>
                    );
                  })}
                </div>
              </div>
            )}
            <div className="mt-1 flex items-center justify-end gap-2.5 text-[10px] opacity-70">
              {!isUser && (
                <button
                  type="button"
                  onClick={() => onListen(msg.id, msg.text)}
                  disabled={isLoadingAudio}
                  className="inline-flex items-center gap-1 hover:opacity-100 cursor-pointer"
                  title={isSpeaking ? 'Stop voice' : 'Listen'}
                >
                  {isLoadingAudio ? (
                    <>
                      <Loader2 className="h-3 w-3 animate-spin" />
                      Loading
                    </>
                  ) : isSpeaking ? (
                    <>
                      <Square className="h-2.5 w-2.5 fill-current" />
                      Stop
                    </>
                  ) : (
                    <>
                      <Volume2 className="h-3 w-3" />
                      Listen
                    </>
                  )}
                </button>
              )}
              {!isUser && (
                <button
                  type="button"
                  onClick={() => onCopy(msg)}
                  className="inline-flex items-center gap-1 hover:opacity-100 cursor-pointer"
                  title="Copy answer"
                >
                  {isCopied ? (
                    <>
                      <Check className="h-3 w-3" />
                      Copied
                    </>
                  ) : (
                    <>
                      <Copy className="h-3 w-3" />
                      Copy
                    </>
                  )}
                </button>
              )}
              {msg.source === 'call' && (
                <span
                  title={msg.callMode === 'video' ? 'From video call' : 'From voice call'}
                  className="inline-flex items-center"
                >
                  {msg.callMode === 'video' ? (
                    <Video className="h-2.5 w-2.5" />
                  ) : (
                    <Phone className="h-2.5 w-2.5" />
                  )}
                </span>
              )}
              <span>{formatTimeShort(new Date(msg.createdAt))}</span>
            </div>
          </div>
        </div>
      </React.Fragment>
    );
  }
);

NathanMessageRow.displayName = 'NathanMessageRow';

export const NathanAiPanel: React.FC<NathanAiPanelProps> = ({
  me,
  onBack,
  onReplyComplete,
  onStartVoiceCall,
  onStartVideoCall,
  onMessageFounder,
  selectedVoice = DEFAULT_NATHAN_VOICE,
  autoSpeak = false,
  onChangeVoice,
  onToggleAutoSpeak,
}) => {
  const storageKey = `nfl_nathan_ai_${me.uid}`;
  const [messages, setMessages] = useState<AiChatMessage[]>(() => {
    try {
      const saved = window.localStorage.getItem(storageKey);
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed)) return parsed;
      }
    } catch {
      // Ignore invalid stored state
    }
    return [];
  });
  const [draft, setDraft] = useState('');
  const [pendingAttachments, setPendingAttachments] = useState<PendingAiAttachment[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [voiceMenuOpen, setVoiceMenuOpen] = useState(false);
  const [localAutoSpeak, setLocalAutoSpeak] = useState<boolean>(autoSpeak);
  const [speakingMsgId, setSpeakingMsgId] = useState<string | null>(null);
  const [loadingAudioMsgId, setLoadingAudioMsgId] = useState<string | null>(null);

  const activeVoiceId = normalizeNathanVoiceId(selectedVoice);
  const effectiveAutoSpeak = onToggleAutoSpeak ? autoSpeak : localAutoSpeak;
  const autoSpeakRef = useRef(effectiveAutoSpeak);
  autoSpeakRef.current = effectiveAutoSpeak;
  const activeVoiceRef = useRef(activeVoiceId);
  activeVoiceRef.current = activeVoiceId;
  const speechAudioRef = useRef<HTMLAudioElement | null>(null);
  const speechUrlRef = useRef<string | null>(null);
  const voiceMenuRef = useRef<HTMLDivElement | null>(null);

  // Voice recording state
  const [recording, setRecording] = useState(false);
  const [recordSeconds, setRecordSeconds] = useState(0);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const timerRef = useRef<number | null>(null);
  const recordStartedAtRef = useRef<number>(0);
  const discardOnStopRef = useRef(false);
  const objectUrlsRef = useRef<Set<string>>(new Set());

  const endRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLTextAreaElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    setLocalAutoSpeak(autoSpeak);
  }, [autoSpeak]);

  useEffect(() => {
    if (!voiceMenuOpen) return;
    const onDocClick = (ev: MouseEvent) => {
      if (voiceMenuRef.current && !voiceMenuRef.current.contains(ev.target as Node)) {
        setVoiceMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', onDocClick);
    return () => document.removeEventListener('mousedown', onDocClick);
  }, [voiceMenuOpen]);

  useEffect(() => {
    return () => {
      if (speechAudioRef.current) {
        speechAudioRef.current.pause();
        speechAudioRef.current = null;
      }
      if (speechUrlRef.current) {
        URL.revokeObjectURL(speechUrlRef.current);
        speechUrlRef.current = null;
      }
      if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
        try {
          window.speechSynthesis.cancel();
        } catch {
          // Ignore browser speech cancel issues
        }
      }
    };
  }, []);

  // Sync live updates when a voice or video call finishes and appends its captions
  useEffect(() => {
    const onHistoryUpdated = (ev: Event) => {
      const detail = (ev as CustomEvent<{ uid?: string }>).detail;
      if (detail?.uid && detail.uid !== me.uid) return;
      const latest = loadNathanChatHistory(me.uid);
      if (latest.length > 0) {
        setMessages(latest);
      }
    };
    window.addEventListener(NATHAN_HISTORY_UPDATED_EVENT, onHistoryUpdated);
    return () => window.removeEventListener(NATHAN_HISTORY_UPDATED_EVENT, onHistoryUpdated);
  }, [me.uid]);

  // Persist text + metadata only after streaming finishes so typing/streaming never freezes the UI
  useEffect(() => {
    if (loading) return;
    try {
      const serializable = messages.slice(-MAX_SAVED_NATHAN_MESSAGES).map((m) => ({
        ...m,
        attachments: m.attachments?.map(({ id, kind, name, mimeType, size }) => ({
          id,
          kind,
          name,
          mimeType,
          size,
        })),
      }));
      window.localStorage.setItem(storageKey, JSON.stringify(serializable));
    } catch {
      // Ignore storage quota issues
    }
  }, [messages, loading, storageKey]);

  const scrollRafRef = useRef<number | null>(null);
  useEffect(() => {
    if (scrollRafRef.current) return;
    scrollRafRef.current = window.requestAnimationFrame(() => {
      scrollRafRef.current = null;
      endRef.current?.scrollIntoView({ behavior: loading ? 'auto' : 'smooth' });
    });
  }, [messages.length, messages[messages.length - 1]?.text.length, loading]);

  useEffect(() => {
    return () => {
      if (scrollRafRef.current) {
        window.cancelAnimationFrame(scrollRafRef.current);
        scrollRafRef.current = null;
      }
    };
  }, []);

  // Clean up mic stream and ObjectURLs on unmount
  useEffect(() => {
    const urls = objectUrlsRef.current;
    return () => {
      if (timerRef.current) window.clearInterval(timerRef.current);
      if (recorderRef.current && recorderRef.current.state !== 'inactive') {
        discardOnStopRef.current = true;
        recorderRef.current.stop();
      }
      streamRef.current?.getTracks().forEach((t) => t.stop());
      urls.forEach((u) => URL.revokeObjectURL(u));
      urls.clear();
    };
  }, []);

  const stopTimer = () => {
    if (timerRef.current) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
  };

  const trackObjectUrl = (blobOrFile: Blob): string => {
    const url = URL.createObjectURL(blobOrFile);
    objectUrlsRef.current.add(url);
    return url;
  };

  const handleFilesSelected = async (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    setError('');

    const remaining = MAX_ATTACHMENTS - pendingAttachments.length;
    if (remaining <= 0) {
      setError(`You can attach up to ${MAX_ATTACHMENTS} files per message.`);
      return;
    }

    const added: PendingAiAttachment[] = [];
    for (const file of Array.from(fileList).slice(0, remaining)) {
      if (file.size > MAX_FILE_BYTES) {
        setError(`"${file.name}" is over 18 MB. Please upload a smaller file.`);
        continue;
      }
      const classified = classifyFile(file);
      if (!classified) {
        setError(
          `Unsupported file "${file.name}". Try audio, video, image, PDF, or text/code files.`
        );
        continue;
      }
      try {
        if (classified.kind === 'text') {
          const text = (await file.text()).slice(0, 120_000);
          added.push({
            id: `att_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
            kind: 'text',
            name: file.name,
            mimeType: classified.mimeType,
            size: file.size,
            data: text,
          });
        } else {
          const base64 = await blobToBase64(file);
          added.push({
            id: `att_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
            kind: classified.kind,
            name: file.name,
            mimeType: classified.mimeType,
            size: file.size,
            data: base64,
            previewUrl: trackObjectUrl(file),
          });
        }
      } catch {
        setError(`Could not read "${file.name}".`);
      }
    }

    if (added.length > 0) {
      setPendingAttachments((prev) => [...prev, ...added].slice(0, MAX_ATTACHMENTS));
    }
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  const removePendingAttachment = (id: string) => {
    setPendingAttachments((prev) => {
      const target = prev.find((p) => p.id === id);
      if (target?.previewUrl) {
        URL.revokeObjectURL(target.previewUrl);
        objectUrlsRef.current.delete(target.previewUrl);
      }
      return prev.filter((p) => p.id !== id);
    });
  };

  const sendMessage = async (
    textOverride?: string,
    attachmentsOverride?: PendingAiAttachment[]
  ) => {
    const content = (textOverride ?? draft).trim();
    const toSend = attachmentsOverride ?? pendingAttachments;
    if ((!content && toSend.length === 0) || loading) return;

    setError('');
    if (!textOverride) setDraft('');
    if (!attachmentsOverride) setPendingAttachments([]);

    const userMsg: AiChatMessage = {
      id: `u_${Date.now()}`,
      role: 'user',
      text: content,
      createdAt: Date.now(),
      attachments: toSend.map(({ id, kind, name, mimeType, size, previewUrl }) => ({
        id,
        kind,
        name,
        mimeType,
        size,
        previewUrl,
      })),
    };

    const nextHistory = [...messages, userMsg];
    setMessages(nextHistory);
    setLoading(true);

    const assistantId = `a_${Date.now()}`;
    let hasInsertedBubble = false;
    let accumulated = '';

    try {
      const payloadMessages = nextHistory.slice(-12).map((m, idx, arr) => {
        const isLatest = idx === arr.length - 1;
        return {
          role: m.role,
          text: isLatest ? m.text : m.text.slice(0, 1600),
          ...(isLatest && toSend.length > 0
            ? {
                attachments: toSend.map((a) => ({
                  kind: a.kind,
                  name: a.name,
                  mimeType: a.mimeType,
                  data: a.data,
                  size: a.size,
                })),
              }
            : m.attachments && m.attachments.length > 0
              ? {
                  attachments: m.attachments.map((a) => ({
                    kind: a.kind,
                    name: a.name,
                    mimeType: a.mimeType,
                    data: '',
                    size: a.size,
                  })),
                }
              : {}),
        };
      });

      const res = await fetch('/api/nathan-ai', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'text/event-stream',
        },
        body: JSON.stringify({
          stream: true,
          messages: payloadMessages,
        }),
      });

      const contentType = res.headers.get('content-type') || '';
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data?.error || 'Could not get a response from Nathan AI.');
      }

      if (contentType.includes('text/event-stream') && res.body) {
        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buffer = '';

        let deltaRafId: number | null = null;
        const flushAccumulated = () => {
          deltaRafId = null;
          const snapshot = accumulated;
          if (!hasInsertedBubble) {
            hasInsertedBubble = true;
            setMessages((prev) => [
              ...prev,
              {
                id: assistantId,
                role: 'assistant',
                text: snapshot,
                createdAt: Date.now(),
              },
            ]);
          } else {
            setMessages((prev) => {
              const lastIdx = prev.length - 1;
              if (lastIdx >= 0 && prev[lastIdx].id === assistantId) {
                if (prev[lastIdx].text === snapshot) return prev;
                const copy = prev.slice();
                copy[lastIdx] = { ...copy[lastIdx], text: snapshot };
                return copy;
              }
              return prev.map((m) => (m.id === assistantId ? { ...m, text: snapshot } : m));
            });
          }
        };

        const applyDelta = (chunkText: string) => {
          accumulated += chunkText;
          if (!hasInsertedBubble) {
            // Render the very first token immediately for crisp perceived speed
            flushAccumulated();
            return;
          }
          if (deltaRafId === null) {
            deltaRafId = window.requestAnimationFrame(flushAccumulated);
          }
        };

        while (true) {
          const { value, done } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          const frames = buffer.split('\n\n');
          buffer = frames.pop() ?? '';

          for (const frame of frames) {
            const dataLine = frame.split('\n').find((l) => l.startsWith('data: '));
            if (!dataLine) continue;
            const rawJson = dataLine.slice(6).trim();
            if (!rawJson) continue;
            let event: {
              type?: string;
              text?: string;
              error?: string;
              sources?: NathanSourceLink[];
            };
            try {
              event = JSON.parse(rawJson);
            } catch {
              continue;
            }
            if (event.type === 'delta' && typeof event.text === 'string') {
              applyDelta(event.text);
            } else if (event.type === 'sources' && Array.isArray(event.sources)) {
              const safeSources = event.sources.filter(
                (s) => s && typeof s.url === 'string' && isSafeExternalHref(s.url)
              );
              if (safeSources.length > 0) {
                if (deltaRafId !== null) {
                  window.cancelAnimationFrame(deltaRafId);
                  flushAccumulated();
                }
                setMessages((prev) =>
                  prev.map((m) => (m.id === assistantId ? { ...m, sources: safeSources } : m))
                );
              }
            } else if (event.type === 'error') {
              throw new Error(event.error || 'Could not get a response from Nathan AI.');
            }
          }
        }

        if (deltaRafId !== null) {
          window.cancelAnimationFrame(deltaRafId);
          flushAccumulated();
        } else if (accumulated) {
          flushAccumulated();
        }

        if (!hasInsertedBubble || !accumulated.trim()) {
          throw new Error('Nathan AI returned an empty response. Please try asking again.');
        }
        const finalReply = accumulated.trim();
        onReplyComplete?.(finalReply);
        if (autoSpeakRef.current) {
          void playSpeechForMessage(assistantId, finalReply, undefined, true);
        }
      } else {
        const data = await res.json().catch(() => ({}));
        if (!data?.reply) {
          throw new Error(data?.error || 'Could not get a response from Nathan AI.');
        }
        const replyText = String(data.reply);
        const safeSources = Array.isArray(data.sources)
          ? (data.sources as NathanSourceLink[]).filter(
              (s) => s && typeof s.url === 'string' && isSafeExternalHref(s.url)
            )
          : undefined;
        setMessages((prev) => [
          ...prev,
          {
            id: assistantId,
            role: 'assistant',
            text: replyText,
            createdAt: Date.now(),
            ...(safeSources && safeSources.length > 0 ? { sources: safeSources } : {}),
          },
        ]);
        onReplyComplete?.(replyText);
        if (autoSpeakRef.current) {
          void playSpeechForMessage(assistantId, replyText, undefined, true);
        }
      }
    } catch (err) {
      if (hasInsertedBubble && !accumulated.trim()) {
        setMessages((prev) => prev.filter((m) => m.id !== assistantId));
      }
      setError(err instanceof Error ? err.message : 'Something went wrong. Please try again.');
    } finally {
      setLoading(false);
      inputRef.current?.focus();
    }
  };

  const startRecording = async () => {
    if (recording || loading) return;
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      setError('Voice recording is not supported on this browser. Try uploading an audio file instead.');
      return;
    }
    setError('');
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      streamRef.current = stream;
      const preferred = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg'];
      const chosenMime = preferred.find((t) => MediaRecorder.isTypeSupported(t)) || '';
      const recorder = chosenMime
        ? new MediaRecorder(stream, { mimeType: chosenMime })
        : new MediaRecorder(stream);

      chunksRef.current = [];
      discardOnStopRef.current = false;
      recorder.ondataavailable = (ev) => {
        if (ev.data.size > 0) chunksRef.current.push(ev.data);
      };
      recorder.onstop = async () => {
        stopTimer();
        stream.getTracks().forEach((t) => t.stop());
        streamRef.current = null;
        recorderRef.current = null;
        setRecording(false);
        const seconds = Math.max(
          1,
          Math.round((Date.now() - recordStartedAtRef.current) / 1000)
        );
        setRecordSeconds(0);

        if (discardOnStopRef.current || chunksRef.current.length === 0) {
          chunksRef.current = [];
          return;
        }
        const rawMime = recorder.mimeType || chosenMime || 'audio/webm';
        const cleanMime = normalizeMime(rawMime);
        const ext = cleanMime.includes('mp4')
          ? 'm4a'
          : cleanMime.includes('ogg')
            ? 'ogg'
            : 'webm';
        const blob = new Blob(chunksRef.current, { type: cleanMime });
        chunksRef.current = [];

        if (blob.size > MAX_FILE_BYTES) {
          setError('Voice note is too long (over 18 MB). Please record a shorter clip.');
          return;
        }
        try {
          const base64 = await blobToBase64(blob);
          const attachment: PendingAiAttachment = {
            id: `voice_${Date.now()}`,
            kind: 'audio',
            name: `Voice note (${formatDuration(Math.max(1, seconds))}).${ext}`,
            mimeType: cleanMime,
            size: blob.size,
            data: base64,
            previewUrl: trackObjectUrl(blob),
          };
          const currentDraft = draft.trim();
          const currentPending = [...pendingAttachments, attachment];
          setDraft('');
          setPendingAttachments([]);
          await sendMessage(currentDraft, currentPending);
        } catch {
          setError('Could not process your voice note.');
        }
      };

      recorderRef.current = recorder;
      recorder.start();
      recordStartedAtRef.current = Date.now();
      setRecording(true);
      setRecordSeconds(0);
      timerRef.current = window.setInterval(() => {
        setRecordSeconds((s) => s + 1);
      }, 1000);
    } catch {
      setError('Microphone permission denied. Please allow microphone access to record voice notes.');
    }
  };

  const stopRecording = (discard: boolean) => {
    discardOnStopRef.current = discard;
    if (recorderRef.current && recorderRef.current.state !== 'inactive') {
      recorderRef.current.stop();
    } else {
      stopTimer();
      streamRef.current?.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
      setRecording(false);
      setRecordSeconds(0);
    }
  };

  const stopSpeechPlayback = () => {
    if (speechAudioRef.current) {
      speechAudioRef.current.pause();
      speechAudioRef.current = null;
    }
    if (speechUrlRef.current) {
      URL.revokeObjectURL(speechUrlRef.current);
      speechUrlRef.current = null;
    }
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      try {
        window.speechSynthesis.cancel();
      } catch {
        // Ignore browser speech cancel issues
      }
    }
    setSpeakingMsgId(null);
  };

  const playSpeechForMessage = async (
    msgId: string,
    text: string,
    voiceOverride?: NathanVoiceId,
    isAuto = false
  ) => {
    if (speakingMsgId === msgId) {
      stopSpeechPlayback();
      return;
    }
    stopSpeechPlayback();
    setLoadingAudioMsgId(msgId);
    try {
      const targetVoice = voiceOverride ?? activeVoiceRef.current;
      const blob = await synthesizeNathanSpeech(text, targetVoice);
      const url = URL.createObjectURL(blob);
      speechUrlRef.current = url;
      const audio = new Audio(url);
      speechAudioRef.current = audio;
      setSpeakingMsgId(msgId);
      audio.onended = () => {
        setSpeakingMsgId((cur) => (cur === msgId ? null : cur));
        if (speechUrlRef.current === url) {
          URL.revokeObjectURL(url);
          speechUrlRef.current = null;
        }
      };
      await audio.play();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Could not play voice reply.';
      const isLimitHit = /limit|try again in|429/i.test(msg);
      if (
        isLimitHit &&
        typeof window !== 'undefined' &&
        'speechSynthesis' in window &&
        typeof SpeechSynthesisUtterance !== 'undefined'
      ) {
        try {
          const cleanSpeakText = text
            .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
            .replace(/https?:\/\/\S+/g, '')
            .replace(/[`*_#>]+/g, '')
            .replace(/\s+/g, ' ')
            .trim()
            .slice(0, 3500);
          if (cleanSpeakText) {
            window.speechSynthesis.cancel();
            const utter = new SpeechSynthesisUtterance(cleanSpeakText);
            utter.rate = 1.02;
            utter.onend = () => setSpeakingMsgId((cur) => (cur === msgId ? null : cur));
            utter.onerror = () => setSpeakingMsgId((cur) => (cur === msgId ? null : cur));
            setSpeakingMsgId(msgId);
            window.speechSynthesis.speak(utter);
            return;
          }
        } catch {
          // Fall through to standard message if device speech fails
        }
      }
      if (!isAuto || !isLimitHit) {
        setError(msg);
      }
    } finally {
      setLoadingAudioMsgId((cur) => (cur === msgId ? null : cur));
    }
  };

  const handleListenClick = useCallback(
    (msgId: string, text: string) => {
      void playSpeechForMessage(msgId, text);
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [speakingMsgId]
  );

  const handleCopy = useCallback(async (msg: AiChatMessage) => {
    try {
      await navigator.clipboard.writeText(msg.text);
      setCopiedId(msg.id);
      window.setTimeout(() => setCopiedId(null), 1600);
    } catch {
      // Ignore clipboard failures
    }
  }, []);

  const handleClear = () => {
    setMessages([]);
    setPendingAttachments([]);
    setError('');
    objectUrlsRef.current.forEach((u) => URL.revokeObjectURL(u));
    objectUrlsRef.current.clear();
    try {
      window.localStorage.removeItem(storageKey);
    } catch {
      // Ignore storage errors
    }
  };

  const hasUploadingOrProcessingMedia =
    loading &&
    messages[messages.length - 1]?.role === 'user' &&
    Boolean(messages[messages.length - 1]?.attachments?.some((a) => a.kind === 'video'));

  return (
    <div className="flex h-full flex-col min-w-0">
      {/* Header */}
      <header className="flex h-16 shrink-0 items-center justify-between px-3 sm:px-4 bg-white dark:bg-[#0d1826] border-b border-black/8 dark:border-white/8">
        <div className="flex items-center gap-3 min-w-0">
          <button
            type="button"
            onClick={onBack}
            aria-label="Back to chats"
            className="flex md:hidden h-9 w-9 items-center justify-center rounded-full text-[#475569] dark:text-[#cbd5e1] hover:bg-black/5 dark:hover:bg-white/10 cursor-pointer shrink-0"
          >
            <ArrowLeft className="h-5 w-5" />
          </button>
          <NathanAiIcon size="md" />
          <div className="min-w-0">
            <div className="flex items-center gap-1.5">
              <h2 className="truncate text-base font-bold text-[#0f172a] dark:text-white leading-tight">
                Nathan AI
              </h2>
              <span className="inline-flex items-center gap-1 rounded-full bg-gradient-to-r from-[#10c998]/15 via-[#06b6d4]/15 to-[#a855f7]/15 px-2 py-0.5 text-[10px] font-bold text-[#0ea5e9] dark:text-[#38bdf8]">
                AI
              </span>
            </div>
            <p className="truncate text-[11px] text-[#64748b] dark:text-[#94a3b8]">
              Chat, voice notes, videos, audio, images &amp; files
            </p>
          </div>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <div className="relative" ref={voiceMenuRef}>
            <button
              type="button"
              onClick={() => setVoiceMenuOpen((v) => !v)}
              title={`Voice: ${activeVoiceId}`}
              aria-label="Choose Nathan AI voice"
              className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1.5 text-[11px] font-semibold transition-colors cursor-pointer shrink-0 ${
                voiceMenuOpen
                  ? 'bg-[#1d6feb] text-white'
                  : 'bg-black/5 dark:bg-white/8 text-[#475569] dark:text-[#cbd5e1] hover:opacity-85'
              }`}
            >
              <Volume2 className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">{activeVoiceId}</span>
            </button>

            {voiceMenuOpen && (
              <div className="absolute right-0 top-10 z-40 w-64 rounded-2xl border border-black/10 dark:border-white/12 bg-white dark:bg-[#0d1826] p-2 shadow-2xl">
                <div className="flex items-center justify-between px-2 py-1.5">
                  <p className="text-[11px] font-bold text-[#0f172a] dark:text-white">
                    Choose voice
                  </p>
                  <button
                    type="button"
                    onClick={() => {
                      if (effectiveAutoSpeak) stopSpeechPlayback();
                      if (onToggleAutoSpeak) {
                        onToggleAutoSpeak();
                      } else {
                        setLocalAutoSpeak((v) => !v);
                      }
                    }}
                    className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-semibold cursor-pointer ${
                      effectiveAutoSpeak
                        ? 'bg-[#1d6feb]/15 text-[#1d6feb] dark:text-[#60a5fa]'
                        : 'bg-black/5 dark:bg-white/8 text-[#64748b] dark:text-[#94a3b8]'
                    }`}
                  >
                    {effectiveAutoSpeak ? (
                      <>
                        <Volume2 className="h-3 w-3" /> Auto ON
                      </>
                    ) : (
                      <>
                        <VolumeX className="h-3 w-3" /> Auto OFF
                      </>
                    )}
                  </button>
                </div>
                <div className="space-y-1">
                  {NATHAN_VOICES.map((voice) => {
                    const active = voice.id === activeVoiceId;
                    const previewKey = `preview_${voice.id}`;
                    const isPlaying = speakingMsgId === previewKey;
                    const isLoading = loadingAudioMsgId === previewKey;
                    return (
                      <div
                        key={voice.id}
                        className={`flex items-center gap-1.5 rounded-xl px-2 py-1.5 transition-colors ${
                          active
                            ? 'bg-[#1d6feb]/10 text-[#1d6feb] dark:text-[#60a5fa]'
                            : 'hover:bg-black/5 dark:hover:bg-white/5 text-[#0f172a] dark:text-white'
                        }`}
                      >
                        <button
                          type="button"
                          onClick={() => {
                            onChangeVoice?.(voice.id);
                            setVoiceMenuOpen(false);
                          }}
                          className="flex min-w-0 flex-1 items-center gap-2 text-left cursor-pointer"
                        >
                          <span className="flex h-4 w-4 shrink-0 items-center justify-center">
                            {active && <Check className="h-3.5 w-3.5" />}
                          </span>
                          <span className="min-w-0 flex-1">
                            <span className="block truncate text-xs font-semibold">
                              {voice.label}
                            </span>
                            <span className="block truncate text-[10px] text-[#64748b] dark:text-[#94a3b8]">
                              {voice.tagline}
                            </span>
                          </span>
                        </button>
                        <button
                          type="button"
                          disabled={isLoading}
                          onClick={() =>
                            void playSpeechForMessage(previewKey, voice.sampleLine, voice.id)
                          }
                          aria-label={isPlaying ? `Stop ${voice.label}` : `Preview ${voice.label}`}
                          className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-black/5 dark:bg-white/8 hover:opacity-80 cursor-pointer disabled:opacity-50"
                        >
                          {isLoading ? (
                            <Loader2 className="h-3 w-3 animate-spin" />
                          ) : isPlaying ? (
                            <Square className="h-2.5 w-2.5 fill-current" />
                          ) : (
                            <Volume2 className="h-3 w-3" />
                          )}
                        </button>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
          {onStartVideoCall && (
            <button
              type="button"
              onClick={onStartVideoCall}
              title="Video Call Nathan AI (Gestures & Lip Sync)"
              aria-label="Video Call Nathan AI"
              className="inline-flex min-h-[36px] items-center gap-1.5 rounded-full bg-[#1d6feb] hover:bg-[#1558c4] px-3 py-1.5 text-xs font-semibold text-white shadow-sm active:scale-95 transition-all cursor-pointer shrink-0 whitespace-nowrap"
            >
              <Video className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Video</span>
            </button>
          )}
          {onStartVoiceCall && (
            <button
              type="button"
              onClick={onStartVoiceCall}
              title="Call Nathan AI (Live Voice)"
              aria-label="Call Nathan AI"
              className="inline-flex min-h-[36px] items-center gap-1.5 rounded-full bg-gradient-to-r from-[#10c998] to-[#06b6d4] px-3 py-1.5 text-xs font-semibold text-white shadow-sm hover:opacity-95 active:scale-95 transition-all cursor-pointer shrink-0 whitespace-nowrap"
            >
              <Phone className="h-3.5 w-3.5" />
              <span>Call</span>
            </button>
          )}
          {messages.length > 0 && (
            <button
              type="button"
              onClick={handleClear}
              title="Clear conversation"
              aria-label="Clear conversation"
              className="inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-medium text-[#64748b] dark:text-[#94a3b8] hover:bg-red-500/10 hover:text-red-500 transition-colors cursor-pointer shrink-0"
            >
              <Trash2 className="h-4 w-4" />
              <span className="hidden sm:inline">Clear</span>
            </button>
          )}
        </div>
      </header>

      {/* Messages Area */}
      <div className="chat-wallpaper flex-1 overflow-y-auto thin-scroll px-3 sm:px-6 lg:px-12 py-5">
        {messages.length === 0 ? (
          <div className="mx-auto flex h-full max-w-xl flex-col items-center justify-center text-center py-6">
            <NathanAiIcon size="xl" />
            <h3 className="mt-4 text-2xl font-bold tracking-tight text-[#0f172a] dark:text-white">
              Ask Nathan AI anything
            </h3>
            <p className="mt-2 max-w-md text-sm leading-relaxed text-[#475569] dark:text-[#cbd5e1]">
              Type a question, record a <strong>voice note</strong>, or upload{' '}
              <strong>audio, videos, images, PDFs, and files</strong>. Get instant help with{' '}
              <strong>NFL Chatter</strong>, school, life, coding, and everyday questions.
            </p>

            <div className="mt-4 flex flex-wrap items-center justify-center gap-1.5 text-[11px] font-medium text-[#475569] dark:text-[#cbd5e1]">
              <span className="inline-flex items-center gap-1 rounded-full bg-white/85 dark:bg-[#0d1826]/85 border border-black/8 dark:border-white/10 px-2.5 py-1">
                <Mic className="h-3 w-3 text-[#06b6d4]" /> Voice notes
              </span>
              <span className="inline-flex items-center gap-1 rounded-full bg-white/85 dark:bg-[#0d1826]/85 border border-black/8 dark:border-white/10 px-2.5 py-1">
                <FileAudio className="h-3 w-3 text-[#06b6d4]" /> Audio
              </span>
              <span className="inline-flex items-center gap-1 rounded-full bg-white/85 dark:bg-[#0d1826]/85 border border-black/8 dark:border-white/10 px-2.5 py-1">
                <FileVideo className="h-3 w-3 text-[#a855f7]" /> Video
              </span>
              <span className="inline-flex items-center gap-1 rounded-full bg-white/85 dark:bg-[#0d1826]/85 border border-black/8 dark:border-white/10 px-2.5 py-1">
                <FileText className="h-3 w-3 text-[#1d6feb]" /> Files &amp; PDFs
              </span>
              <span className="inline-flex items-center gap-1 rounded-full bg-white/85 dark:bg-[#0d1826]/85 border border-black/8 dark:border-white/10 px-2.5 py-1">
                <Sparkles className="h-3 w-3 text-[#10c998]" /> Fast answers
              </span>
            </div>

            <div className="mt-6 grid w-full grid-cols-1 sm:grid-cols-2 gap-2.5 text-left">
              {STARTER_PROMPTS.map(({ icon: Icon, label, prompt }) => (
                <button
                  key={label}
                  type="button"
                  onClick={() => sendMessage(prompt)}
                  className="flex items-start gap-2.5 rounded-xl bg-white/90 dark:bg-[#0d1826]/90 backdrop-blur-sm border border-black/8 dark:border-white/10 hover:border-[#1d6feb]/50 px-3.5 py-3 text-left transition-all cursor-pointer shadow-xs"
                >
                  <span className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-[#1d6feb]/12 text-[#1d6feb] dark:text-[#60a5fa]">
                    <Icon className="h-4 w-4" />
                  </span>
                  <span className="text-xs font-semibold text-[#0f172a] dark:text-white leading-snug">
                    {label}
                  </span>
                </button>
              ))}
            </div>
          </div>
        ) : (
          <div className="mx-auto max-w-3xl space-y-3">
            {messages.map((msg, idx) => {
              const prevMsg = idx > 0 ? messages[idx - 1] : null;
              const isNewCallSession = Boolean(
                msg.source === 'call' &&
                  msg.callSessionId &&
                  msg.callSessionId !== prevMsg?.callSessionId
              );
              return (
                <NathanMessageRow
                  key={msg.id}
                  msg={msg}
                  isNewCallSession={isNewCallSession}
                  isSpeaking={speakingMsgId === msg.id}
                  isLoadingAudio={loadingAudioMsgId === msg.id}
                  isCopied={copiedId === msg.id}
                  onMessageFounder={onMessageFounder}
                  onListen={handleListenClick}
                  onCopy={handleCopy}
                />
              );
            })}

            {loading && messages[messages.length - 1]?.role !== 'assistant' && (
              <div className="flex items-end gap-2 justify-start animate-msg-enter">
                <NathanAiIcon size="xs" className="mb-1" />
                <div className="nfl-bubble-in rounded-2xl rounded-bl-sm px-4 py-3 inline-flex items-center gap-2 text-xs shadow-xs">
                  <Loader2 className="h-3.5 w-3.5 animate-spin text-[#06b6d4]" />
                  <span className="opacity-80">
                    {hasUploadingOrProcessingMedia
                      ? 'Analyzing video...'
                      : 'Nathan AI is replying...'}
                  </span>
                </div>
              </div>
            )}

            {error && (
              <div
                role="alert"
                className="mx-auto max-w-md rounded-xl bg-red-500/15 border border-red-500/30 px-4 py-2.5 text-center text-xs text-red-700 dark:text-red-200"
              >
                {error}
              </div>
            )}
            <div ref={endRef} />
          </div>
        )}
      </div>

      {/* Composer */}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          sendMessage();
        }}
        className="shrink-0 bg-white dark:bg-[#0d1826] border-t border-black/8 dark:border-white/8 px-3 sm:px-4 py-3"
      >
        <input
          ref={fileInputRef}
          type="file"
          multiple
          accept="image/jpeg,image/png,image/webp,image/gif,audio/*,video/*,application/pdf,.txt,.md,.csv,.json,.xml,.html,.js,.ts,.tsx,.jsx,.py,.sql,.log"
          className="hidden"
          onChange={(e) => handleFilesSelected(e.target.files)}
        />

        {/* Pending attachment chips */}
        {pendingAttachments.length > 0 && (
          <div className="mx-auto mb-2 flex max-w-3xl flex-wrap gap-2">
            {pendingAttachments.map((att) => (
              <div
                key={att.id}
                className="flex items-center gap-2 rounded-xl bg-[#f1f5f9] dark:bg-[#152334] border border-black/8 dark:border-white/10 pl-2 pr-1.5 py-1.5 max-w-[240px]"
              >
                {att.kind === 'image' && att.previewUrl ? (
                  <img
                    src={att.previewUrl}
                    alt={att.name}
                    className="h-7 w-7 rounded-md object-cover shrink-0"
                  />
                ) : (
                  <AttachmentBadgeIcon kind={att.kind} />
                )}
                <div className="min-w-0 flex-1">
                  <p className="truncate text-[11px] font-semibold text-[#0f172a] dark:text-white">
                    {att.name}
                  </p>
                  <p className="text-[10px] text-[#64748b] dark:text-[#94a3b8]">
                    {formatFileSize(att.size)}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => removePendingAttachment(att.id)}
                  aria-label={`Remove ${att.name}`}
                  className="flex h-5 w-5 items-center justify-center rounded-full text-[#64748b] hover:bg-black/10 dark:hover:bg-white/10 cursor-pointer shrink-0"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            ))}
          </div>
        )}

        <div className="mx-auto flex max-w-3xl items-end gap-2">
          {recording ? (
            <div className="flex flex-1 items-center justify-between gap-3 rounded-2xl bg-red-500/10 border border-red-500/30 px-3.5 py-2.5">
              <div className="flex items-center gap-2.5 min-w-0">
                <span className="h-2.5 w-2.5 rounded-full bg-red-500 animate-pulse shrink-0" />
                <span className="text-sm font-semibold text-red-600 dark:text-red-300 font-mono-tabular">
                  {formatDuration(recordSeconds)}
                </span>
                <span className="truncate text-xs text-[#64748b] dark:text-[#94a3b8]">
                  Listening... speak your question
                </span>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={() => stopRecording(true)}
                  aria-label="Discard voice note"
                  title="Discard"
                  className="flex h-8 w-8 items-center justify-center rounded-full text-[#64748b] hover:bg-black/10 dark:hover:bg-white/10 hover:text-red-500 cursor-pointer"
                >
                  <Trash2 className="h-4 w-4" />
                </button>
                <button
                  type="button"
                  onClick={() => stopRecording(false)}
                  aria-label="Send voice note"
                  title="Send voice note"
                  className="flex h-9 w-9 items-center justify-center rounded-full bg-gradient-to-br from-[#10c998] via-[#06b6d4] to-[#7c3aed] text-white cursor-pointer shadow-sm"
                >
                  <SendHorizontal className="h-4 w-4" />
                </button>
              </div>
            </div>
          ) : (
            <>
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                disabled={loading || pendingAttachments.length >= MAX_ATTACHMENTS}
                title="Upload audio, video, image, PDF, or file"
                aria-label="Attach audio, video, image, or file"
                className="flex h-[42px] w-[42px] shrink-0 items-center justify-center rounded-full bg-[#f1f5f9] dark:bg-[#152334] text-[#475569] dark:text-[#cbd5e1] hover:bg-[#e2e8f0] dark:hover:bg-[#1e2f46] disabled:opacity-45 transition-colors cursor-pointer"
              >
                <Paperclip className="h-[18px] w-[18px]" />
              </button>

              <textarea
                ref={inputRef}
                rows={1}
                value={draft}
                onChange={(e) => setDraft(e.target.value.slice(0, 4000))}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.shiftKey) {
                    e.preventDefault();
                    sendMessage();
                  }
                }}
                placeholder={
                  pendingAttachments.length > 0
                    ? 'Add a question about your attachment (optional)...'
                    : 'Ask Nathan AI, or send a voice note / file...'
                }
                className="max-h-32 min-h-[42px] flex-1 resize-none rounded-2xl bg-[#f1f5f9] dark:bg-[#152334] px-4 py-2.5 text-sm text-[#0f172a] dark:text-white placeholder-[#64748b] focus:outline-none focus:ring-2 focus:ring-[#1d6feb]"
              />

              {draft.trim() || pendingAttachments.length > 0 ? (
                <button
                  type="submit"
                  disabled={loading}
                  aria-label="Send to Nathan AI"
                  className="flex h-[42px] w-[42px] shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-[#10c998] via-[#06b6d4] to-[#7c3aed] text-white hover:opacity-95 disabled:opacity-45 transition-opacity cursor-pointer shadow-sm"
                >
                  {loading ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <SendHorizontal className="h-4 w-4" />
                  )}
                </button>
              ) : (
                <button
                  type="button"
                  onClick={startRecording}
                  disabled={loading}
                  title="Record a voice note for Nathan AI"
                  aria-label="Record voice note"
                  className="flex h-[42px] w-[42px] shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-[#10c998] via-[#06b6d4] to-[#7c3aed] text-white hover:opacity-95 disabled:opacity-45 transition-opacity cursor-pointer shadow-sm"
                >
                  <Mic className="h-[18px] w-[18px]" />
                </button>
              )}
            </>
          )}
        </div>
        <p className="mt-1.5 text-center text-[10px] text-[#64748b] dark:text-[#94a3b8]">
          Supports voice notes, audio, video, images, PDFs &amp; text files (up to 18 MB). Saved only on this device.
        </p>
      </form>
    </div>
  );
};
