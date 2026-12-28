import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Archive,
  ArrowLeft,
  Bell,
  BellOff,
  Check,
  CheckCheck,
  Copy,
  Eye,
  EyeOff,
  FileText,
  Film,
  Forward,
  Image as ImageIcon,
  Lock,
  LogOut,
  Mic,
  MoreVertical,
  Music,
  Paperclip,
  Pencil,
  Phone,
  Pin,
  Reply,
  Search,
  SendHorizontal,
  Shield,
  Smile,
  Star,
  Trash2,
  UserMinus,
  UserPlus,
  Video,
  X,
} from 'lucide-react';
import {
  addGroupMember,
  deleteMessageForEveryone,
  editMessageText,
  getChatDisplayMeta,
  leaveGroup,
  removeGroupMember,
  sendAudioFileMessage,
  sendFileOrVideoMessage,
  sendImageMessage,
  sendTextMessage,
  sendVoiceMessage,
  setTypingStatus,
  toggleGroupAdminRole,
  toggleMessageReaction,
  toggleMessageStar,
  updateChatMemberFlag,
  updateGroupDetails,
} from '../lib/chatService';
import { decryptDirectMessage, encryptDirectMessage } from '../lib/crypto';
import {
  blobToDataUrl,
  compressImageToDataUrl,
  EMOJI_PALETTE,
  formatDateDivider,
  formatDuration,
  formatRelativeTime,
  formatTimeShort,
  isUserActivelyOnline,
  QUICK_REACTIONS,
  safeExternalUrl,
  validateDocumentFile,
  validateVideoFile,
} from '../lib/media';
import type {
  CallMode,
  ChatDoc,
  ChatMemberDoc,
  ContactEntry,
  MessageDoc,
  UserProfile,
} from '../lib/types';
import { Avatar } from './Avatar';
import { FounderBadge } from './FounderBadge';
import { MessageMedia } from './MessageMedia';
import type { ProfilePhotoTarget } from './ProfilePhotoViewerModal';
import { ViewOnceModal } from './ViewOnceModal';
import { VoiceNotePlayer } from './VoiceNotePlayer';

interface ChatThreadProps {
  me: UserProfile;
  chat: ChatDoc;
  allChats: ChatDoc[];
  directory: UserProfile[];
  messages: MessageDoc[];
  members: Record<string, ChatMemberDoc>;
  usersById: Record<string, UserProfile>;
  savedContacts: Record<string, ContactEntry>;
  readReceiptsEnabled: boolean;
  onBack: () => void;
  onStartCall: (peer: UserProfile, chatId: string, mode: CallMode) => void;
  onForwardMessage: (targetChatId: string, msg: MessageDoc, resolvedText: string) => Promise<void>;
  onViewProfilePhoto: (target: ProfilePhotoTarget) => void;
  onHideContact: (user: UserProfile) => void;
  onUnhideContact: (user: UserProfile) => Promise<void>;
}

export const ChatThread: React.FC<ChatThreadProps> = ({
  me,
  chat,
  allChats,
  directory,
  messages,
  members,
  usersById,
  savedContacts,
  readReceiptsEnabled,
  onBack,
  onStartCall,
  onForwardMessage,
  onViewProfilePhoto,
  onHideContact,
  onUnhideContact,
}) => {
  const [draft, setDraft] = useState('');
  const [replyTo, setReplyTo] = useState<MessageDoc | null>(null);
  const [editingMsg, setEditingMsg] = useState<MessageDoc | null>(null);
  const [sending, setSending] = useState(false);
  const [errorBanner, setErrorBanner] = useState('');

  const [emojiOpen, setEmojiOpen] = useState(false);
  const [attachOpen, setAttachOpen] = useState(false);
  const [imageUrlModal, setImageUrlModal] = useState(false);
  const [externalImageUrl, setExternalImageUrl] = useState('');
  const [externalCaption, setExternalCaption] = useState('');

  const [menuOpen, setMenuOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [starredOnly, setStarredOnly] = useState(false);

  const [activeReactionMsgId, setActiveReactionMsgId] = useState<string | null>(null);
  const [forwardMsg, setForwardMsg] = useState<MessageDoc | null>(null);
  const [previewImageUrl, setPreviewImageUrl] = useState('');
  const [viewOnceMode, setViewOnceMode] = useState(false);
  const [openViewOnceMsg, setOpenViewOnceMsg] = useState<MessageDoc | null>(null);

  // Group Info & Direct Contact Info state
  const [groupInfoOpen, setGroupInfoOpen] = useState(false);
  const [directInfoOpen, setDirectInfoOpen] = useState(false);
  const [groupNameDraft, setGroupNameDraft] = useState(chat.name);
  const [groupDescDraft, setGroupDescDraft] = useState(chat.description);
  const [groupAvatarDraft, setGroupAvatarDraft] = useState(chat.avatarURL);
  const [addMemberSearch, setAddMemberSearch] = useState('');

  // Decrypted cache for E2EE direct text messages
  const [decryptedMap, setDecryptedMap] = useState<Record<string, string>>({});

  // Voice recording state
  const [recording, setRecording] = useState(false);
  const [recordSec, setRecordSec] = useState(0);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const recordChunksRef = useRef<Blob[]>([]);
  const recordStreamRef = useRef<MediaStream | null>(null);
  const recordStartRef = useRef<number>(0);
  const recordCancelledRef = useRef(false);

  const imageInputRef = useRef<HTMLInputElement | null>(null);
  const videoInputRef = useRef<HTMLInputElement | null>(null);
  const audioInputRef = useRef<HTMLInputElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const endRef = useRef<HTMLDivElement | null>(null);
  const typingTimerRef = useRef<number | null>(null);
  const typingActiveRef = useRef(false);
  const lastTypingSentAtRef = useRef(0);
  const inputRef = useRef<HTMLTextAreaElement | null>(null);

  const meta = getChatDisplayMeta(chat, me.uid, usersById);
  const myMember = members[me.uid];
  const canE2ee = Boolean(
    chat.type === 'direct' &&
      !meta.isSelf &&
      meta.otherUser?.publicKeyJwk &&
      me.publicKeyJwk
  );

  // Decrypt any E2EE messages in this direct thread
  useEffect(() => {
    if (!canE2ee || !meta.otherUser?.publicKeyJwk) return;
    let cancelled = false;
    const encryptedItems = messages.filter(
      (m) => m.encrypted && m.iv && m.text && !m.deletedForEveryone && !decryptedMap[m.id]
    );
    if (encryptedItems.length === 0) return;

    Promise.all(
      encryptedItems.map(async (m) => {
        const plain = await decryptDirectMessage(
          me.uid,
          meta.otherUser!.uid,
          meta.otherUser!.publicKeyJwk,
          m.text,
          m.iv
        );
        return [m.id, plain ?? 'Encrypted on another browser/device'] as const;
      })
    ).then((pairs) => {
      if (cancelled) return;
      setDecryptedMap((prev) => {
        const next = { ...prev };
        pairs.forEach(([id, txt]) => {
          next[id] = txt;
        });
        return next;
      });
    });

    return () => {
      cancelled = true;
    };
  }, [canE2ee, messages, me.uid, meta.otherUser, decryptedMap]);

  const getMessageDisplayText = (msg: MessageDoc): string => {
    if (msg.encrypted) {
      return decryptedMap[msg.id] || 'Decrypting...';
    }
    return msg.text;
  };

  const typingNames = useMemo(() => {
    const nowMs = Date.now();
    return Object.values(members)
      .filter((m) => {
        if (m.uid === me.uid || !m.typing) return false;
        const t = m.typingAt?.toMillis?.() ?? 0;
        return nowMs - t < 12000;
      })
      .map((m) => usersById[m.uid]?.displayName || 'Someone');
  }, [members, me.uid, usersById]);

  const otherReadAtMs = useMemo(() => {
    const others = Object.values(members).filter((m) => m.uid !== me.uid);
    if (others.length === 0) return Number.MAX_SAFE_INTEGER;
    return Math.min(...others.map((m) => m.lastReadAt?.toMillis?.() ?? 0));
  }, [members, me.uid]);

  const visibleMessages = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return messages.filter((m) => {
      if (starredOnly && !m.starredBy?.includes(me.uid)) return false;
      const body = m.viewOnce ? 'view once' : getMessageDisplayText(m).toLowerCase();
      const fileLabel = m.viewOnce ? '' : (m.fileName || '').toLowerCase();
      if (q && !body.includes(q) && !m.senderName.toLowerCase().includes(q) && !fileLabel.includes(q)) {
        return false;
      }
      return true;
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [messages, searchQuery, starredOnly, me.uid, decryptedMap]);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages.length, chat.id]);

  useEffect(() => {
    setDraft('');
    setReplyTo(null);
    setEditingMsg(null);
    setSearchOpen(false);
    setSearchQuery('');
    setStarredOnly(false);
    setEmojiOpen(false);
    setAttachOpen(false);
    setMenuOpen(false);
    setErrorBanner('');
    setViewOnceMode(false);
    setOpenViewOnceMsg(null);
    setGroupNameDraft(chat.name);
    setGroupDescDraft(chat.description);
    setGroupAvatarDraft(chat.avatarURL);
    setAddMemberSearch('');
    setGroupInfoOpen(false);
    setDirectInfoOpen(false);
  }, [chat.id, chat.name, chat.description, chat.avatarURL]);

  useEffect(() => {
    return () => {
      if (typingTimerRef.current) window.clearTimeout(typingTimerRef.current);
      if (typingActiveRef.current) {
        typingActiveRef.current = false;
        setTypingStatus(chat.id, me.uid, false);
      }
      if (recorderRef.current && recorderRef.current.state !== 'inactive') {
        recordCancelledRef.current = true;
        recorderRef.current.stop();
      }
      recordStreamRef.current?.getTracks().forEach((t) => t.stop());
    };
  }, [chat.id, me.uid]);

  useEffect(() => {
    if (!recording) return;
    const interval = window.setInterval(() => {
      setRecordSec(Math.floor((Date.now() - recordStartRef.current) / 1000));
    }, 250);
    return () => window.clearInterval(interval);
  }, [recording]);

  const notifyTyping = (value: string) => {
    setDraft(value);
    if (typingTimerRef.current) window.clearTimeout(typingTimerRef.current);
    if (value.trim()) {
      const now = Date.now();
      if (!typingActiveRef.current || now - lastTypingSentAtRef.current > 4000) {
        typingActiveRef.current = true;
        lastTypingSentAtRef.current = now;
        setTypingStatus(chat.id, me.uid, true);
      }
      typingTimerRef.current = window.setTimeout(() => {
        if (typingActiveRef.current) {
          typingActiveRef.current = false;
          setTypingStatus(chat.id, me.uid, false);
        }
      }, 4500);
    } else if (typingActiveRef.current) {
      typingActiveRef.current = false;
      setTypingStatus(chat.id, me.uid, false);
    }
  };

  const handleSend = async () => {
    const text = draft.trim();
    if (!text || sending) return;
    setErrorBanner('');
    setSending(true);
    try {
      if (editingMsg) {
        await editMessageText(chat.id, editingMsg.id, text);
        setEditingMsg(null);
      } else if (canE2ee && meta.otherUser?.publicKeyJwk) {
        const enc = await encryptDirectMessage(
          me.uid,
          meta.otherUser.uid,
          meta.otherUser.publicKeyJwk,
          text
        );
        await sendTextMessage({
          chatId: chat.id,
          sender: me,
          text: enc ? enc.ciphertext : text,
          encrypted: Boolean(enc),
          iv: enc?.iv || '',
          replyTo,
          viewOnce: viewOnceMode && !meta.isSelf,
        });
        setReplyTo(null);
      } else {
        await sendTextMessage({
          chatId: chat.id,
          sender: me,
          text,
          replyTo,
          viewOnce: viewOnceMode && !meta.isSelf,
        });
        setReplyTo(null);
      }
      setDraft('');
      setViewOnceMode(false);
      setEmojiOpen(false);
      setTypingStatus(chat.id, me.uid, false);
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Failed to send message.');
    } finally {
      setSending(false);
      inputRef.current?.focus();
    }
  };

  const handleImageFileSelected = async (file: File) => {
    setAttachOpen(false);
    setErrorBanner('');
    setSending(true);
    try {
      const compressed = await compressImageToDataUrl(file, 960);
      await sendImageMessage({
        chatId: chat.id,
        sender: me,
        caption: draft.trim(),
        dataUrl: compressed.dataUrl,
        mimeType: compressed.mimeType,
        fileName: file.name,
        fileSize: file.size,
        replyTo,
        viewOnce: viewOnceMode && !meta.isSelf,
      });
      setDraft('');
      setViewOnceMode(false);
      setReplyTo(null);
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Could not send image.');
    } finally {
      setSending(false);
    }
  };

  const handleVideoFileSelected = async (file: File) => {
    setAttachOpen(false);
    const validationErr = validateVideoFile(file);
    if (validationErr) {
      setErrorBanner(validationErr);
      return;
    }
    setErrorBanner('');
    setSending(true);
    try {
      await sendFileOrVideoMessage({
        chatId: chat.id,
        sender: me,
        kind: 'video',
        file,
        caption: draft.trim(),
        replyTo,
        viewOnce: viewOnceMode && !meta.isSelf,
      });
      setDraft('');
      setViewOnceMode(false);
      setReplyTo(null);
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Could not send video.');
    } finally {
      setSending(false);
    }
  };

  const handleAudioFileSelected = async (file: File) => {
    setAttachOpen(false);
    if (file.size > 15 * 1024 * 1024) {
      setErrorBanner('Audio file must be under 15 MB.');
      return;
    }
    setErrorBanner('');
    setSending(true);
    try {
      await sendAudioFileMessage({
        chatId: chat.id,
        sender: me,
        file,
        caption: draft.trim(),
        replyTo,
        viewOnce: viewOnceMode && !meta.isSelf,
      });
      setDraft('');
      setViewOnceMode(false);
      setReplyTo(null);
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Could not send audio file.');
    } finally {
      setSending(false);
    }
  };

  const handleDocumentFileSelected = async (file: File) => {
    setAttachOpen(false);
    const validationErr = validateDocumentFile(file);
    if (validationErr) {
      setErrorBanner(validationErr);
      return;
    }
    setErrorBanner('');
    setSending(true);
    try {
      await sendFileOrVideoMessage({
        chatId: chat.id,
        sender: me,
        kind: 'file',
        file,
        caption: draft.trim(),
        replyTo,
        viewOnce: viewOnceMode && !meta.isSelf,
      });
      setDraft('');
      setViewOnceMode(false);
      setReplyTo(null);
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Could not send document.');
    } finally {
      setSending(false);
    }
  };

  const handleSendExternalImage = async (e: React.FormEvent) => {
    e.preventDefault();
    const valid = safeExternalUrl(externalImageUrl);
    if (!valid) {
      setErrorBanner('Enter a valid https:// image URL.');
      return;
    }
    setErrorBanner('');
    setSending(true);
    try {
      await sendImageMessage({
        chatId: chat.id,
        sender: me,
        caption: externalCaption,
        externalUrl: valid,
        mimeType: 'image/jpeg',
        replyTo,
        viewOnce: viewOnceMode && !meta.isSelf,
      });
      setExternalImageUrl('');
      setExternalCaption('');
      setImageUrlModal(false);
      setViewOnceMode(false);
      setReplyTo(null);
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Failed to share image.');
    } finally {
      setSending(false);
    }
  };

  const startRecording = async () => {
    setErrorBanner('');
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      recordStreamRef.current = stream;
      const mimeType = MediaRecorder.isTypeSupported('audio/webm;codecs=opus')
        ? 'audio/webm;codecs=opus'
        : MediaRecorder.isTypeSupported('audio/webm')
          ? 'audio/webm'
          : 'audio/mp4';

      const recorder = new MediaRecorder(stream, {
        mimeType,
        audioBitsPerSecond: 24000,
      });
      recordChunksRef.current = [];
      recordCancelledRef.current = false;

      recorder.ondataavailable = (ev) => {
        if (ev.data.size > 0) recordChunksRef.current.push(ev.data);
      };

      recorder.onstop = async () => {
        stream.getTracks().forEach((t) => t.stop());
        recordStreamRef.current = null;
        setRecording(false);
        const durationSec = Math.max(1, (Date.now() - recordStartRef.current) / 1000);
        if (recordCancelledRef.current || recordChunksRef.current.length === 0) return;

        const blob = new Blob(recordChunksRef.current, { type: mimeType.split(';')[0] });
        setSending(true);
        try {
          const dataUrl = await blobToDataUrl(blob);
          await sendVoiceMessage({
            chatId: chat.id,
            sender: me,
            dataUrl,
            mimeType: blob.type || 'audio/webm',
            durationSec,
            replyTo,
            viewOnce: viewOnceMode && !meta.isSelf,
          });
          setViewOnceMode(false);
          setReplyTo(null);
        } catch (err) {
          setErrorBanner(err instanceof Error ? err.message : 'Failed to send voice note.');
        } finally {
          setSending(false);
        }
      };

      recorderRef.current = recorder;
      recordStartRef.current = Date.now();
      setRecordSec(0);
      setRecording(true);
      recorder.start();
    } catch {
      setErrorBanner('Microphone permission is required to record voice notes.');
    }
  };

  const stopRecording = (cancel: boolean) => {
    recordCancelledRef.current = cancel;
    if (recorderRef.current && recorderRef.current.state !== 'inactive') {
      recorderRef.current.stop();
    }
  };

  const otherIsOnline = isUserActivelyOnline(meta.otherUser);

  const subtitle = useMemo(() => {
    if (typingNames.length > 0) {
      return typingNames.length === 1
        ? `${typingNames[0]} is typing...`
        : `${typingNames.slice(0, 2).join(', ')} typing...`;
    }
    if (meta.isSelf) return 'Personal notes & saved files';
    if (chat.type === 'group') {
      return `${chat.memberIds.length} member${chat.memberIds.length === 1 ? '' : 's'}`;
    }
    if (otherIsOnline) return 'Online';
    if (meta.otherUser?.showLastSeen && meta.otherUser?.lastSeen) {
      return `Offline · Last seen ${formatRelativeTime(meta.otherUser.lastSeen.toDate())}`;
    }
    return 'Offline';
  }, [typingNames, meta, chat.type, chat.memberIds.length, otherIsOnline]);

  const isGroupAdmin = chat.type === 'group' && chat.adminIds.includes(me.uid);

  const addableUsers = useMemo(() => {
    const q = addMemberSearch.trim().toLowerCase().replace(/^@/, '');
    return directory.filter(
      (u) =>
        !chat.memberIds.includes(u.uid) &&
        (!q || u.displayNameLower.includes(q) || (u.usernameLower || '').includes(q))
    );
  }, [directory, chat.memberIds, addMemberSearch]);

  const groupedByDate = useMemo(() => {
    const groups: Array<{ dateLabel: string; items: MessageDoc[] }> = [];
    for (const msg of visibleMessages) {
      const dt = msg.createdAt?.toDate?.() || new Date();
      const label = formatDateDivider(dt);
      const last = groups[groups.length - 1];
      if (!last || last.dateLabel !== label) {
        groups.push({ dateLabel: label, items: [msg] });
      } else {
        last.items.push(msg);
      }
    }
    return groups;
  }, [visibleMessages]);

  return (
    <div className="flex h-full flex-col bg-[#f1f5f9] dark:bg-[#0a1420]">
      {/* Header */}
      <header className="flex h-16 shrink-0 items-center justify-between gap-2 bg-white dark:bg-[#0d1826] px-3 sm:px-4 border-b border-black/8 dark:border-white/8">
        <div className="flex items-center gap-2.5 min-w-0 flex-1">
          <button
            type="button"
            onClick={onBack}
            aria-label="Back to chats"
            className="flex md:hidden h-10 w-10 shrink-0 items-center justify-center rounded-full text-[#475569] dark:text-[#94a3b8] hover:bg-black/5 dark:hover:bg-white/10 cursor-pointer"
          >
            <ArrowLeft className="h-5 w-5" />
          </button>
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => {
                if (!meta.isSelf) {
                  onViewProfilePhoto({
                    name: meta.title,
                    src: meta.avatarURL,
                    subtitle:
                      chat.type === 'group'
                        ? `${chat.memberIds.length} member${chat.memberIds.length === 1 ? '' : 's'}`
                        : meta.otherUser?.username
                          ? `@${meta.otherUser.username}`
                          : undefined,
                    isGroup: chat.type === 'group',
                  });
                }
              }}
              aria-label={`View ${meta.title} profile picture`}
              className={`shrink-0 rounded-full ${meta.isSelf ? '' : 'cursor-pointer'}`}
            >
              <Avatar
                name={meta.title}
                src={meta.avatarURL}
                size="sm"
                isGroup={chat.type === 'group'}
                isSelf={meta.isSelf}
                online={otherIsOnline}
              />
            </button>
            <button
              type="button"
              onClick={() => {
                if (chat.type === 'group') setGroupInfoOpen(true);
                else if (!meta.isSelf && meta.otherUser) setDirectInfoOpen(true);
              }}
              className={`min-w-0 text-left ${
                chat.type === 'group' || (!meta.isSelf && meta.otherUser) ? 'cursor-pointer' : ''
              }`}
            >
              <div className="flex items-center gap-1.5">
                <p className="truncate text-[15px] font-semibold text-[#0f172a] dark:text-white leading-tight">
                  {meta.title}
                </p>
                {meta.otherUser?.isFounder && !meta.isSelf && <FounderBadge compact />}
                {canE2ee && (
                  <Lock
                    className="h-3.5 w-3.5 text-[#1d6feb] dark:text-[#60a5fa] shrink-0"
                    aria-label="End-to-end encrypted"
                  />
                )}
              </div>
              <p
                className={`truncate text-xs leading-tight mt-0.5 ${
                  typingNames.length > 0
                    ? 'text-[#1d6feb] dark:text-[#60a5fa] font-medium'
                    : otherIsOnline && !meta.isSelf && chat.type === 'direct'
                      ? 'text-[#16a34a] dark:text-[#4ade80] font-medium'
                      : 'text-[#64748b] dark:text-[#94a3b8]'
                }`}
              >
                {subtitle}
              </p>
            </button>
          </div>
        </div>

        <div className="flex items-center gap-1 shrink-0 relative">
          {!meta.isSelf && meta.otherUser && (
            <>
              <button
                type="button"
                onClick={() => onStartCall(meta.otherUser!, chat.id, 'video')}
                aria-label="Start video call"
                className="flex h-10 w-10 items-center justify-center rounded-full text-[#475569] dark:text-[#94a3b8] hover:bg-black/5 dark:hover:bg-white/10 transition-colors cursor-pointer"
              >
                <Video className="h-[19px] w-[19px]" />
              </button>
              <button
                type="button"
                onClick={() => onStartCall(meta.otherUser!, chat.id, 'audio')}
                aria-label="Start voice call"
                className="flex h-10 w-10 items-center justify-center rounded-full text-[#475569] dark:text-[#94a3b8] hover:bg-black/5 dark:hover:bg-white/10 transition-colors cursor-pointer"
              >
                <Phone className="h-[18px] w-[18px]" />
              </button>
            </>
          )}
          <button
            type="button"
            onClick={() => setSearchOpen((o) => !o)}
            aria-label="Search messages"
            className={`flex h-10 w-10 items-center justify-center rounded-full transition-colors cursor-pointer ${
              searchOpen
                ? 'bg-[#1d6feb]/15 text-[#1d6feb]'
                : 'text-[#475569] dark:text-[#94a3b8] hover:bg-black/5 dark:hover:bg-white/10'
            }`}
          >
            <Search className="h-[18px] w-[18px]" />
          </button>
          <button
            type="button"
            onClick={() => setMenuOpen((o) => !o)}
            aria-label="Chat options"
            className="flex h-10 w-10 items-center justify-center rounded-full text-[#475569] dark:text-[#94a3b8] hover:bg-black/5 dark:hover:bg-white/10 transition-colors cursor-pointer"
          >
            <MoreVertical className="h-[18px] w-[18px]" />
          </button>

          {menuOpen && (
            <div className="absolute right-0 top-12 z-30 w-52 overflow-hidden rounded-xl bg-white dark:bg-[#152334] border border-black/10 dark:border-white/10 py-1 text-sm text-[#0f172a] dark:text-[#e8eef6] shadow-lg">
              {chat.type === 'group' && (
                <button
                  type="button"
                  onClick={() => {
                    setMenuOpen(false);
                    setGroupInfoOpen(true);
                  }}
                  className="flex w-full items-center gap-2.5 px-4 py-2.5 hover:bg-black/5 dark:hover:bg-white/5 cursor-pointer"
                >
                  <Shield className="h-4 w-4 text-[#1d6feb]" />
                  Group info &amp; members
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  setMenuOpen(false);
                  setStarredOnly((v) => !v);
                }}
                className="flex w-full items-center gap-2.5 px-4 py-2.5 hover:bg-black/5 dark:hover:bg-white/5 cursor-pointer"
              >
                <Star className="h-4 w-4 text-[#f59e0b]" />
                {starredOnly ? 'Show all messages' : 'Starred messages'}
              </button>
              <button
                type="button"
                onClick={() => {
                  setMenuOpen(false);
                  updateChatMemberFlag(chat.id, me.uid, { pinned: !myMember?.pinned });
                }}
                className="flex w-full items-center gap-2.5 px-4 py-2.5 hover:bg-black/5 dark:hover:bg-white/5 cursor-pointer"
              >
                <Pin className="h-4 w-4 text-[#64748b]" />
                {myMember?.pinned ? 'Unpin chat' : 'Pin chat'}
              </button>
              <button
                type="button"
                onClick={() => {
                  setMenuOpen(false);
                  updateChatMemberFlag(chat.id, me.uid, { muted: !myMember?.muted });
                }}
                className="flex w-full items-center gap-2.5 px-4 py-2.5 hover:bg-black/5 dark:hover:bg-white/5 cursor-pointer"
              >
                {myMember?.muted ? (
                  <Bell className="h-4 w-4 text-[#64748b]" />
                ) : (
                  <BellOff className="h-4 w-4 text-[#64748b]" />
                )}
                {myMember?.muted ? 'Unmute' : 'Mute'}
              </button>
              <button
                type="button"
                onClick={() => {
                  setMenuOpen(false);
                  updateChatMemberFlag(chat.id, me.uid, { archived: !myMember?.archived });
                }}
                className="flex w-full items-center gap-2.5 px-4 py-2.5 hover:bg-black/5 dark:hover:bg-white/5 cursor-pointer"
              >
                <Archive className="h-4 w-4 text-[#64748b]" />
                {myMember?.archived ? 'Unarchive' : 'Archive chat'}
              </button>
              {chat.type === 'direct' && !meta.isSelf && meta.otherUser && (
                <button
                  type="button"
                  onClick={() => {
                    setMenuOpen(false);
                    const peer = meta.otherUser!;
                    if (savedContacts[peer.uid]?.hidden) {
                      void onUnhideContact(peer);
                    } else {
                      onHideContact(peer);
                    }
                  }}
                  className="flex w-full items-center gap-2.5 px-4 py-2.5 hover:bg-black/5 dark:hover:bg-white/5 cursor-pointer"
                >
                  {savedContacts[meta.otherUser.uid]?.hidden ? (
                    <>
                      <Eye className="h-4 w-4 text-[#1d6feb]" />
                      Unhide contact
                    </>
                  ) : (
                    <>
                      <EyeOff className="h-4 w-4 text-[#64748b]" />
                      Hide with number
                    </>
                  )}
                </button>
              )}
            </div>
          )}
        </div>
      </header>

      {/* Search bar */}
      {(searchOpen || starredOnly) && (
        <div className="flex items-center gap-2 bg-white dark:bg-[#0d1826] px-4 py-2 border-b border-black/8 dark:border-white/8">
          {starredOnly && (
            <button
              type="button"
              onClick={() => setStarredOnly(false)}
              className="inline-flex items-center gap-1 rounded-md bg-[#f59e0b]/15 px-2.5 py-1 text-xs font-semibold text-[#b45309] dark:text-[#fbbf24] cursor-pointer whitespace-nowrap"
            >
              <Star className="h-3 w-3 fill-current" />
              Starred
              <X className="h-3 w-3" />
            </button>
          )}
          {searchOpen && (
            <div className="flex flex-1 items-center gap-2 rounded-lg bg-[#f1f5f9] dark:bg-[#152334] px-3 py-1.5">
              <Search className="h-4 w-4 text-[#64748b] shrink-0" />
              <input
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search messages or files..."
                autoFocus
                className="w-full bg-transparent text-sm text-[#0f172a] dark:text-white placeholder-[#64748b] focus:outline-none"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery('')}
                  className="text-[#64748b] cursor-pointer"
                >
                  <X className="h-4 w-4" />
                </button>
              )}
            </div>
          )}
        </div>
      )}

      {/* Messages Canvas */}
      <div
        className="chat-wallpaper flex-1 overflow-y-auto thin-scroll px-3 sm:px-6 lg:px-12 py-4"
        onClick={() => {
          setMenuOpen(false);
          setActiveReactionMsgId(null);
        }}
      >
        {visibleMessages.length === 0 ? (
          <div className="flex h-full items-center justify-center">
            <div className="rounded-xl bg-white/90 dark:bg-[#0d1826]/90 border border-black/6 dark:border-white/8 px-5 py-3 text-center text-xs text-[#64748b] dark:text-[#94a3b8]">
              {starredOnly
                ? 'No starred messages in this conversation.'
                : searchQuery
                  ? 'No messages match your search.'
                  : canE2ee
                    ? 'Direct messages here are end-to-end encrypted using Web Crypto.'
                    : meta.isSelf
                      ? 'Save notes, voice memos, images, and documents privately here.'
                      : 'Send your first message to begin.'}
            </div>
          </div>
        ) : (
          <div className="space-y-4">
            {groupedByDate.map((group) => (
              <div key={group.dateLabel} className="space-y-1.5">
                <div className="flex justify-center py-1">
                  <span className="rounded-lg bg-white/90 dark:bg-[#152334]/95 px-3 py-1 text-[11px] font-medium text-[#475569] dark:text-[#94a3b8]">
                    {group.dateLabel}
                  </span>
                </div>

                {group.items.map((msg) => {
                  if (msg.type === 'system') {
                    return (
                      <div key={msg.id} className="flex justify-center py-1">
                        <span className="rounded-lg bg-white/85 dark:bg-[#152334]/85 px-3 py-1 text-[12px] text-[#475569] dark:text-[#94a3b8]">
                          {msg.text}
                        </span>
                      </div>
                    );
                  }

                  const isMine = msg.senderId === me.uid;
                  const createdMs = msg.createdAt?.toMillis?.() ?? 0;
                  const isRead = isMine && !meta.isSelf && createdMs > 0 && otherReadAtMs >= createdMs;
                  const isStarred = msg.starredBy?.includes(me.uid);
                  const displayText = getMessageDisplayText(msg);
                  const reactionEntries = Object.entries(msg.reactions || {});
                  const reactionCounts = reactionEntries.reduce<Record<string, number>>(
                    (acc, [, em]) => {
                      acc[em] = (acc[em] || 0) + 1;
                      return acc;
                    },
                    {}
                  );

                  return (
                    <div
                      key={msg.id}
                      className={`group relative flex animate-msg-enter ${
                        isMine ? 'justify-end' : 'justify-start'
                      } ${reactionEntries.length > 0 ? 'pb-3' : ''}`}
                    >
                      <div
                        className={`relative max-w-[82%] sm:max-w-[68%] lg:max-w-[58%] rounded-2xl px-3.5 py-2 text-[14.5px] leading-relaxed ${
                          isMine
                            ? 'nfl-bubble-out rounded-tr-sm'
                            : 'nfl-bubble-in border border-black/5 dark:border-white/5 rounded-tl-sm'
                        }`}
                      >
                        {!isMine && chat.type === 'group' && (
                          <p className="mb-0.5 text-xs font-semibold text-[#1d6feb] dark:text-[#60a5fa]">
                            {msg.senderName}
                          </p>
                        )}

                        {msg.forwarded && !msg.deletedForEveryone && (
                          <p className="mb-1 flex items-center gap-1 text-[11px] italic opacity-75">
                            <Forward className="h-3 w-3" />
                            Forwarded
                          </p>
                        )}

                        {msg.replyToId && !msg.deletedForEveryone && (
                          <div className="mb-1.5 rounded-lg bg-black/5 dark:bg-black/25 px-2.5 py-1.5 text-xs">
                            <p className="font-semibold text-[#1d6feb] dark:text-[#60a5fa]">
                              {msg.replyToSender}
                            </p>
                            <p className="truncate opacity-80">{msg.replyToText}</p>
                          </div>
                        )}

                        {msg.deletedForEveryone ? (
                          <p className="italic text-[13.5px] opacity-70">
                            This message was deleted
                          </p>
                        ) : msg.viewOnce ? (
                          (() => {
                            const viewedByList = Array.isArray(msg.viewedBy) ? msg.viewedBy : [];
                            const openedByMe = viewedByList.includes(me.uid);
                            const openedByAnyone = viewedByList.length > 0;
                            const isAudioKind =
                              msg.type === 'voice' ||
                              (msg.type === 'file' && (msg.mediaMime || '').startsWith('audio/'));
                            const isVoiceRecording =
                              msg.type === 'voice' && (msg.fileName || '').startsWith('voice_');
                            const typeLabel =
                              msg.type === 'image'
                                ? 'Photo'
                                : msg.type === 'video'
                                  ? 'Video'
                                  : isVoiceRecording
                                    ? 'Voice note'
                                    : isAudioKind
                                      ? 'Audio'
                                      : msg.type === 'file'
                                        ? 'File'
                                        : 'Message';
                            const isOpenedState = isMine ? openedByAnyone : openedByMe;
                            const canOpen = !isMine && !openedByMe;
                            return canOpen ? (
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setOpenViewOnceMsg(msg);
                                }}
                                className="flex items-center gap-2.5 rounded-xl bg-black/8 dark:bg-white/10 hover:bg-black/12 dark:hover:bg-white/15 px-3.5 py-2.5 min-w-[185px] text-left transition-colors cursor-pointer"
                              >
                                <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full border-2 border-[#10c998] text-[#10c998] text-xs font-bold">
                                  1
                                </span>
                                <div className="min-w-0">
                                  <p className="text-sm font-semibold leading-tight">{typeLabel}</p>
                                  <p className="text-[11px] opacity-70">Tap to open once</p>
                                </div>
                              </button>
                            ) : (
                              <div className="flex items-center gap-2.5 rounded-xl bg-black/5 dark:bg-white/5 px-3.5 py-2.5 min-w-[175px] opacity-80">
                                <span
                                  className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full border-2 border-dashed text-xs font-bold ${
                                    isOpenedState
                                      ? 'border-current opacity-50'
                                      : 'border-[#10c998] text-[#10c998]'
                                  }`}
                                >
                                  1
                                </span>
                                <div className="min-w-0">
                                  <p className="text-sm font-medium leading-tight">
                                    {isOpenedState ? 'Opened' : typeLabel}
                                  </p>
                                  <p className="text-[11px] opacity-65">
                                    {isMine
                                      ? isOpenedState
                                        ? `Viewed · ${typeLabel}`
                                        : 'View once sent'
                                      : 'Already opened'}
                                  </p>
                                </div>
                              </div>
                            );
                          })()
                        ) : msg.type === 'image' || msg.type === 'video' || msg.type === 'file' ? (
                          <div className="space-y-1.5">
                            <MessageMedia
                              kind={msg.type}
                              chatId={chat.id}
                              mediaId={msg.mediaId}
                              mediaUrl={msg.mediaUrl}
                              fileName={msg.fileName}
                              fileSize={msg.fileSize}
                              alt={msg.text}
                              onPreview={(url) => setPreviewImageUrl(url)}
                            />
                            {msg.text && (
                              <p className="whitespace-pre-wrap break-words pt-0.5">{msg.text}</p>
                            )}
                          </div>
                        ) : msg.type === 'voice' ? (
                          <VoiceNotePlayer
                            chatId={chat.id}
                            mediaId={msg.mediaId}
                            mediaUrl={msg.mediaUrl}
                            fileName={msg.fileName}
                            durationSec={msg.mediaDurationSec}
                            isMine={isMine}
                          />
                        ) : (
                          <p className="whitespace-pre-wrap break-words">{displayText}</p>
                        )}

                        {/* Meta */}
                        <div className="mt-1 flex items-center justify-end gap-1 text-[11px] font-mono-tabular opacity-70">
                          {msg.encrypted && !msg.deletedForEveryone && (
                            <Lock className="h-2.5 w-2.5" />
                          )}
                          {isStarred && <Star className="h-3 w-3 fill-current text-[#f59e0b]" />}
                          {msg.edited && !msg.deletedForEveryone && (
                            <span className="font-sans">edited</span>
                          )}
                          <span>{formatTimeShort(msg.createdAt?.toDate?.() || null)}</span>
                          {isMine && !msg.deletedForEveryone && (
                            readReceiptsEnabled && isRead ? (
                              <CheckCheck className="h-3.5 w-3.5 text-[#1d6feb] dark:text-[#60a5fa]" />
                            ) : msg.createdAt ? (
                              <CheckCheck className="h-3.5 w-3.5" />
                            ) : (
                              <Check className="h-3.5 w-3.5" />
                            )
                          )}
                        </div>

                        {/* Reactions */}
                        {reactionEntries.length > 0 && (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              const myReact = msg.reactions[me.uid];
                              if (myReact) toggleMessageReaction(chat.id, msg, me.uid, myReact);
                            }}
                            className={`absolute -bottom-3 ${
                              isMine ? 'right-2' : 'left-2'
                            } flex items-center gap-1 rounded-full bg-white dark:bg-[#152334] border border-black/10 dark:border-white/10 px-2 py-0.5 text-xs shadow-sm cursor-pointer`}
                          >
                            {Object.entries(reactionCounts).map(([emoji, count]) => (
                              <span key={emoji}>
                                {emoji}
                                {count > 1 ? ` ${count}` : ''}
                              </span>
                            ))}
                          </button>
                        )}

                        {/* Hover Actions */}
                        {!msg.deletedForEveryone && (
                          <div
                            onClick={(e) => e.stopPropagation()}
                            className={`opacity-0 group-hover:opacity-100 focus-within:opacity-100 transition-opacity absolute top-1 ${
                              isMine ? '-left-2 -translate-x-full' : '-right-2 translate-x-full'
                            } hidden sm:flex items-center gap-0.5 rounded-lg bg-white dark:bg-[#152334] border border-black/10 dark:border-white/10 p-0.5 shadow-sm z-10`}
                          >
                            <button
                              type="button"
                              onClick={() =>
                                setActiveReactionMsgId(
                                  activeReactionMsgId === msg.id ? null : msg.id
                                )
                              }
                              aria-label="React"
                              className="flex h-7 w-7 items-center justify-center rounded hover:bg-black/5 dark:hover:bg-white/10 text-[#64748b] cursor-pointer"
                            >
                              <Smile className="h-3.5 w-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setEditingMsg(null);
                                setReplyTo(msg);
                                inputRef.current?.focus();
                              }}
                              aria-label="Reply"
                              className="flex h-7 w-7 items-center justify-center rounded hover:bg-black/5 dark:hover:bg-white/10 text-[#64748b] cursor-pointer"
                            >
                              <Reply className="h-3.5 w-3.5" />
                            </button>
                            {!msg.viewOnce && (
                              <>
                                <button
                                  type="button"
                                  onClick={() => setForwardMsg(msg)}
                                  aria-label="Forward"
                                  className="flex h-7 w-7 items-center justify-center rounded hover:bg-black/5 dark:hover:bg-white/10 text-[#64748b] cursor-pointer"
                                >
                                  <Forward className="h-3.5 w-3.5" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => toggleMessageStar(chat.id, msg, me.uid)}
                                  aria-label="Star"
                                  className="flex h-7 w-7 items-center justify-center rounded hover:bg-black/5 dark:hover:bg-white/10 text-[#64748b] cursor-pointer"
                                >
                                  <Star
                                    className={`h-3.5 w-3.5 ${isStarred ? 'fill-current text-[#f59e0b]' : ''}`}
                                  />
                                </button>
                                {displayText && (
                                  <button
                                    type="button"
                                    onClick={() => navigator.clipboard?.writeText(displayText)?.catch(() => {})}
                                    aria-label="Copy"
                                    className="flex h-7 w-7 items-center justify-center rounded hover:bg-black/5 dark:hover:bg-white/10 text-[#64748b] cursor-pointer"
                                  >
                                    <Copy className="h-3.5 w-3.5" />
                                  </button>
                                )}
                                {isMine && msg.type === 'text' && !msg.encrypted && (
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setReplyTo(null);
                                      setEditingMsg(msg);
                                      setDraft(msg.text);
                                      inputRef.current?.focus();
                                    }}
                                    aria-label="Edit"
                                    className="flex h-7 w-7 items-center justify-center rounded hover:bg-black/5 dark:hover:bg-white/10 text-[#64748b] cursor-pointer"
                                  >
                                    <Pencil className="h-3.5 w-3.5" />
                                  </button>
                                )}
                              </>
                            )}
                            {isMine && (
                              <button
                                type="button"
                                onClick={() => deleteMessageForEveryone(chat.id, msg)}
                                aria-label="Delete"
                                className="flex h-7 w-7 items-center justify-center rounded hover:bg-red-500/15 text-red-500 cursor-pointer"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </button>
                            )}
                          </div>
                        )}

                        {activeReactionMsgId === msg.id && (
                          <div
                            onClick={(e) => e.stopPropagation()}
                            className={`absolute -top-11 ${
                              isMine ? 'right-0' : 'left-0'
                            } z-20 flex items-center gap-1 rounded-full bg-white dark:bg-[#152334] border border-black/10 dark:border-white/10 px-2 py-1 shadow-lg`}
                          >
                            {QUICK_REACTIONS.map((emoji) => (
                              <button
                                key={emoji}
                                type="button"
                                onClick={() => {
                                  toggleMessageReaction(chat.id, msg, me.uid, emoji);
                                  setActiveReactionMsgId(null);
                                }}
                                className="flex h-7 w-7 items-center justify-center rounded-full text-base hover:bg-black/10 dark:hover:bg-white/10 transition-transform hover:scale-110 cursor-pointer"
                              >
                                {emoji}
                              </button>
                            ))}
                          </div>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            ))}
            <div ref={endRef} />
          </div>
        )}
      </div>

      {/* Error banner */}
      {errorBanner && (
        <div className="flex items-center justify-between gap-2 bg-red-500/15 px-4 py-2 text-xs text-red-700 dark:text-red-300">
          <span>{errorBanner}</span>
          <button type="button" onClick={() => setErrorBanner('')} className="cursor-pointer">
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* Reply / Edit preview */}
      {(replyTo || editingMsg) && (
        <div className="flex items-center gap-3 bg-white dark:bg-[#0d1826] px-4 py-2 border-t border-black/8 dark:border-white/8">
          <div className="flex-1 min-w-0 rounded-lg bg-[#f1f5f9] dark:bg-[#152334] px-3 py-1.5">
            <p className="text-xs font-semibold text-[#1d6feb] dark:text-[#60a5fa]">
              {editingMsg ? 'Editing message' : `Replying to ${replyTo?.senderName}`}
            </p>
            <p className="truncate text-xs text-[#64748b] dark:text-[#94a3b8]">
              {editingMsg
                ? editingMsg.text
                : replyTo
                  ? replyTo.viewOnce
                    ? 'View once message'
                    : getMessageDisplayText(replyTo) || replyTo.fileName || replyTo.type
                  : ''}
            </p>
          </div>
          <button
            type="button"
            onClick={() => {
              setReplyTo(null);
              if (editingMsg) {
                setEditingMsg(null);
                setDraft('');
              }
            }}
            className="flex h-8 w-8 items-center justify-center rounded-full text-[#64748b] hover:bg-black/5 dark:hover:bg-white/10 cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      {/* Emoji palette */}
      {emojiOpen && (
        <div className="bg-white dark:bg-[#0d1826] px-3 py-2 border-t border-black/8 dark:border-white/8 flex flex-wrap gap-1">
          {EMOJI_PALETTE.map((emoji) => (
            <button
              key={emoji}
              type="button"
              onClick={() => notifyTyping(draft + emoji)}
              className="flex h-9 w-9 items-center justify-center rounded-lg text-lg hover:bg-black/5 dark:hover:bg-white/10 cursor-pointer"
            >
              {emoji}
            </button>
          ))}
        </div>
      )}

      {/* View Once active banner */}
      {viewOnceMode && !meta.isSelf && (
        <div className="flex items-center justify-between gap-2 bg-[#10c998]/12 border-t border-[#10c998]/25 px-4 py-1.5 text-xs text-[#047857] dark:text-[#6ee7b7]">
          <span className="inline-flex items-center gap-2 font-medium">
            <span className="flex h-4 w-4 items-center justify-center rounded-full border border-current text-[10px] font-bold">
              1
            </span>
            View once ON — disappears after recipient opens it (text, audio, voice, photo, video, or file).
          </span>
          <button
            type="button"
            onClick={() => setViewOnceMode(false)}
            className="font-semibold hover:underline cursor-pointer shrink-0"
          >
            Off
          </button>
        </div>
      )}

      {/* Composer */}
      <div className="relative flex items-end gap-1.5 sm:gap-2 bg-white dark:bg-[#0d1826] px-2.5 sm:px-3 py-2.5 border-t border-black/8 dark:border-white/8">
        <input
          ref={imageInputRef}
          type="file"
          accept="image/*"
          className="hidden"
          onChange={(e) => {
            const file = e.target.files?.[0];
            if (file) handleImageFileSelected(file);
            e.target.value = '';
          }}
        />
        <input
          ref={videoInputRef}
          type="file"
          accept="video/mp4,video/webm,video/quicktime,video/ogg"
          className="hidden"
          onChange={(e) => {
            const file = e.target.files?.[0];
            if (file) handleVideoFileSelected(file);
            e.target.value = '';
          }}
        />
        <input
          ref={audioInputRef}
          type="file"
          accept="audio/*"
          className="hidden"
          onChange={(e) => {
            const file = e.target.files?.[0];
            if (file) handleAudioFileSelected(file);
            e.target.value = '';
          }}
        />
        <input
          ref={fileInputRef}
          type="file"
          accept=".pdf,.txt,.csv,.json,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.zip,.md,.rtf"
          className="hidden"
          onChange={(e) => {
            const file = e.target.files?.[0];
            if (file) handleDocumentFileSelected(file);
            e.target.value = '';
          }}
        />

        {recording ? (
          <div className="flex flex-1 items-center justify-between gap-3 rounded-xl bg-[#f1f5f9] dark:bg-[#152334] px-4 py-2">
            <button
              type="button"
              onClick={() => stopRecording(true)}
              aria-label="Cancel recording"
              className="flex h-9 w-9 items-center justify-center rounded-full text-red-500 hover:bg-red-500/10 cursor-pointer"
            >
              <Trash2 className="h-5 w-5" />
            </button>
            <div className="flex items-center gap-2.5">
              <span className="h-2.5 w-2.5 rounded-full bg-red-500 animate-pulse" />
              <span className="text-sm font-mono-tabular text-[#0f172a] dark:text-white">
                {formatDuration(recordSec)}
              </span>
              <span className="text-xs text-[#64748b] dark:text-[#94a3b8]">
                {viewOnceMode && !meta.isSelf ? 'View once voice...' : 'Recording...'}
              </span>
            </div>
            <div className="flex items-center gap-1.5">
              {!meta.isSelf && (
                <button
                  type="button"
                  onClick={() => setViewOnceMode((v) => !v)}
                  title="Toggle View Once voice note"
                  aria-label="Toggle View Once voice note"
                  className={`flex h-9 w-9 items-center justify-center rounded-full border-2 text-xs font-bold transition-colors cursor-pointer ${
                    viewOnceMode
                      ? 'border-[#10c998] bg-[#10c998] text-[#052e2b]'
                      : 'border-[#64748b]/50 text-[#64748b] hover:border-[#10c998]'
                  }`}
                >
                  1
                </button>
              )}
              <button
                type="button"
                onClick={() => stopRecording(false)}
                aria-label="Send voice note"
                className="flex h-10 w-10 items-center justify-center rounded-full bg-[#1d6feb] text-white hover:bg-[#1558c4] cursor-pointer"
              >
                <SendHorizontal className="h-5 w-5" />
              </button>
            </div>
          </div>
        ) : (
          <>
            <button
              type="button"
              onClick={() => {
                setAttachOpen(false);
                setEmojiOpen((o) => !o);
              }}
              aria-label="Emoji picker"
              className={`flex h-10 w-10 sm:h-11 sm:w-11 shrink-0 items-center justify-center rounded-full transition-colors cursor-pointer ${
                emojiOpen
                  ? 'text-[#1d6feb] bg-[#1d6feb]/10'
                  : 'text-[#64748b] hover:bg-black/5 dark:hover:bg-white/10'
              }`}
            >
              <Smile className="h-5 w-5" />
            </button>

            <div className="relative">
              <button
                type="button"
                onClick={() => {
                  setEmojiOpen(false);
                  setAttachOpen((o) => !o);
                }}
                aria-label="Attach media or file"
                className="flex h-10 w-10 sm:h-11 sm:w-11 shrink-0 items-center justify-center rounded-full text-[#64748b] hover:bg-black/5 dark:hover:bg-white/10 transition-colors cursor-pointer"
              >
                <Paperclip className="h-5 w-5" />
              </button>
              {attachOpen && (
                <div className="absolute bottom-14 left-0 z-30 w-52 overflow-hidden rounded-xl bg-white dark:bg-[#152334] border border-black/10 dark:border-white/10 py-1 text-sm text-[#0f172a] dark:text-[#e8eef6] shadow-lg">
                  <button
                    type="button"
                    onClick={() => imageInputRef.current?.click()}
                    className="flex w-full items-center gap-2.5 px-4 py-2.5 hover:bg-black/5 dark:hover:bg-white/5 cursor-pointer"
                  >
                    <ImageIcon className="h-4 w-4 text-[#1d6feb]" />
                    Photo
                  </button>
                  <button
                    type="button"
                    onClick={() => videoInputRef.current?.click()}
                    className="flex w-full items-center gap-2.5 px-4 py-2.5 hover:bg-black/5 dark:hover:bg-white/5 cursor-pointer"
                  >
                    <Film className="h-4 w-4 text-[#f59e0b]" />
                    Video clip
                  </button>
                  <button
                    type="button"
                    onClick={() => audioInputRef.current?.click()}
                    className="flex w-full items-center gap-2.5 px-4 py-2.5 hover:bg-black/5 dark:hover:bg-white/5 cursor-pointer"
                  >
                    <Music className="h-4 w-4 text-[#10c998]" />
                    Audio file
                  </button>
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    className="flex w-full items-center gap-2.5 px-4 py-2.5 hover:bg-black/5 dark:hover:bg-white/5 cursor-pointer"
                  >
                    <FileText className="h-4 w-4 text-[#0284c7]" />
                    Document / File
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setAttachOpen(false);
                      setImageUrlModal(true);
                    }}
                    className="flex w-full items-center gap-2.5 px-4 py-2.5 hover:bg-black/5 dark:hover:bg-white/5 cursor-pointer"
                  >
                    <ImageIcon className="h-4 w-4 text-[#64748b]" />
                    Image URL
                  </button>
                </div>
              )}
            </div>

            {!meta.isSelf && !editingMsg && (
              <button
                type="button"
                onClick={() => setViewOnceMode((v) => !v)}
                title={viewOnceMode ? 'View once ON (tap to turn off)' : 'Send as View Once'}
                aria-label="Toggle View Once"
                className={`flex h-10 w-10 sm:h-11 sm:w-11 shrink-0 items-center justify-center rounded-full transition-colors cursor-pointer ${
                  viewOnceMode
                    ? 'bg-[#10c998]/20 text-[#059669] dark:text-[#10c998]'
                    : 'text-[#64748b] hover:bg-black/5 dark:hover:bg-white/10'
                }`}
              >
                <span
                  className={`flex h-6 w-6 items-center justify-center rounded-full border-2 text-xs font-bold ${
                    viewOnceMode ? 'border-[#10c998] bg-[#10c998] text-[#052e2b]' : 'border-current'
                  }`}
                >
                  1
                </span>
              </button>
            )}

            <textarea
              ref={inputRef}
              value={draft}
              onChange={(e) => notifyTyping(e.target.value.slice(0, 4000))}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  handleSend();
                }
              }}
              placeholder={
                editingMsg
                  ? 'Edit message...'
                  : viewOnceMode && !meta.isSelf
                    ? 'View once message...'
                    : canE2ee
                      ? 'Message (encrypted)'
                      : 'Type a message'
              }
              rows={1}
              className="max-h-32 min-h-[44px] flex-1 resize-none rounded-xl bg-[#f1f5f9] dark:bg-[#152334] px-3.5 sm:px-4 py-2.5 text-[15px] leading-snug text-[#0f172a] dark:text-white placeholder-[#64748b] focus:outline-none focus:ring-2 focus:ring-[#1d6feb]/60"
            />

            {draft.trim() ? (
              <button
                type="button"
                disabled={sending}
                onClick={handleSend}
                aria-label="Send message"
                className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-full disabled:opacity-60 transition-colors cursor-pointer ${
                  viewOnceMode && !meta.isSelf
                    ? 'bg-[#10c998] text-[#052e2b] hover:opacity-90'
                    : 'bg-[#1d6feb] text-white hover:bg-[#1558c4]'
                }`}
              >
                <SendHorizontal className="h-5 w-5" />
              </button>
            ) : (
              <button
                type="button"
                disabled={sending}
                onClick={startRecording}
                aria-label="Record voice note"
                className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-[#64748b] hover:bg-black/5 dark:hover:bg-white/10 transition-colors cursor-pointer"
              >
                <Mic className="h-5 w-5" />
              </button>
            )}
          </>
        )}
      </div>

      {/* Share Image URL Modal */}
      {imageUrlModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4">
          <form
            onSubmit={handleSendExternalImage}
            className="w-full max-w-md rounded-2xl bg-white dark:bg-[#0d1826] border border-black/10 dark:border-white/10 p-5 space-y-3"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-[#0f172a] dark:text-white">Share image URL</h3>
              <button
                type="button"
                onClick={() => setImageUrlModal(false)}
                className="text-[#64748b] cursor-pointer"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <input
              value={externalImageUrl}
              onChange={(e) => setExternalImageUrl(e.target.value)}
              placeholder="https://example.com/photo.jpg"
              required
              className="w-full rounded-xl bg-[#f1f5f9] dark:bg-[#152334] px-3 py-2.5 text-sm text-[#0f172a] dark:text-white focus:outline-none focus:ring-2 focus:ring-[#1d6feb]"
            />
            <input
              value={externalCaption}
              onChange={(e) => setExternalCaption(e.target.value.slice(0, 500))}
              placeholder="Caption (optional)"
              className="w-full rounded-xl bg-[#f1f5f9] dark:bg-[#152334] px-3 py-2.5 text-sm text-[#0f172a] dark:text-white focus:outline-none focus:ring-2 focus:ring-[#1d6feb]"
            />
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setImageUrlModal(false)}
                className="rounded-xl px-4 py-2 text-sm text-[#64748b] hover:bg-black/5 dark:hover:bg-white/5 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={sending}
                className="rounded-xl bg-[#1d6feb] hover:bg-[#1558c4] px-4 py-2 text-sm font-semibold text-white cursor-pointer"
              >
                Send photo
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Forward Message Modal */}
      {forwardMsg && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4">
          <div className="w-full max-w-sm rounded-2xl bg-white dark:bg-[#0d1826] border border-black/10 dark:border-white/10 overflow-hidden">
            <div className="flex items-center justify-between px-4 py-3 border-b border-black/8 dark:border-white/8">
              <h3 className="text-sm font-bold text-[#0f172a] dark:text-white">
                Forward message to...
              </h3>
              <button
                type="button"
                onClick={() => setForwardMsg(null)}
                className="text-[#64748b] cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="max-h-72 overflow-y-auto thin-scroll p-2 space-y-0.5">
              {allChats
                .filter((target) => {
                  if (target.type !== 'direct') return true;
                  const otherId = target.memberIds.find((id) => id !== me.uid);
                  return !otherId || !savedContacts[otherId]?.hidden;
                })
                .map((target) => {
                  const tm = getChatDisplayMeta(target, me.uid, usersById);
                  return (
                    <button
                      key={target.id}
                      type="button"
                      onClick={async () => {
                        await onForwardMessage(target.id, forwardMsg, getMessageDisplayText(forwardMsg));
                        setForwardMsg(null);
                      }}
                      className="flex w-full items-center gap-3 rounded-lg px-3 py-2 text-left hover:bg-black/5 dark:hover:bg-white/5 cursor-pointer"
                    >
                      <Avatar
                        name={tm.title}
                        src={tm.avatarURL}
                        size="sm"
                        isGroup={target.type === 'group'}
                        isSelf={tm.isSelf}
                      />
                      <span className="truncate text-sm font-medium text-[#0f172a] dark:text-white">
                        {tm.title}
                      </span>
                    </button>
                  );
                })}
            </div>
          </div>
        </div>
      )}

      {/* Group Info & Admin Management Modal */}
      {groupInfoOpen && chat.type === 'group' && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4">
          <div className="flex max-h-[88vh] w-full max-w-md flex-col overflow-hidden rounded-2xl bg-white dark:bg-[#0d1826] border border-black/10 dark:border-white/10">
            <div className="flex items-center justify-between px-5 py-3.5 border-b border-black/8 dark:border-white/8">
              <h3 className="text-base font-bold text-[#0f172a] dark:text-white">
                Group settings &amp; members
              </h3>
              <button
                type="button"
                onClick={() => setGroupInfoOpen(false)}
                className="text-[#64748b] cursor-pointer"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto thin-scroll p-5 space-y-5">
              {isGroupAdmin ? (
                <div className="space-y-2.5">
                  <input
                    value={groupNameDraft}
                    onChange={(e) => setGroupNameDraft(e.target.value.slice(0, 80))}
                    placeholder="Group name"
                    className="w-full rounded-xl bg-[#f1f5f9] dark:bg-[#152334] px-3 py-2 text-sm text-[#0f172a] dark:text-white focus:outline-none focus:ring-2 focus:ring-[#1d6feb]"
                  />
                  <textarea
                    rows={2}
                    value={groupDescDraft}
                    onChange={(e) => setGroupDescDraft(e.target.value.slice(0, 240))}
                    placeholder="Group description"
                    className="w-full resize-none rounded-xl bg-[#f1f5f9] dark:bg-[#152334] px-3 py-2 text-sm text-[#0f172a] dark:text-white focus:outline-none focus:ring-2 focus:ring-[#1d6feb]"
                  />
                  <input
                    value={groupAvatarDraft}
                    onChange={(e) => setGroupAvatarDraft(e.target.value.slice(0, 1500))}
                    placeholder="Group profile picture URL (optional)"
                    className="w-full rounded-xl bg-[#f1f5f9] dark:bg-[#152334] px-3 py-2 text-sm text-[#0f172a] dark:text-white focus:outline-none focus:ring-2 focus:ring-[#1d6feb]"
                  />
                  <button
                    type="button"
                    onClick={async () => {
                      await updateGroupDetails(
                        chat.id,
                        groupNameDraft,
                        groupDescDraft,
                        groupAvatarDraft
                      );
                    }}
                    className="rounded-xl bg-[#1d6feb] hover:bg-[#1558c4] px-4 py-2 text-xs font-semibold text-white cursor-pointer"
                  >
                    Save group details
                  </button>
                </div>
              ) : (
                <div>
                  <p className="text-base font-semibold text-[#0f172a] dark:text-white">
                    {chat.name}
                  </p>
                  {chat.description && (
                    <p className="mt-1 text-sm text-[#64748b] dark:text-[#94a3b8]">
                      {chat.description}
                    </p>
                  )}
                </div>
              )}

              {/* Members list with admin actions */}
              <div className="border-t border-black/8 dark:border-white/8 pt-4">
                <p className="text-xs font-semibold text-[#1d6feb] dark:text-[#60a5fa] mb-2.5">
                  Members · {chat.memberIds.length}
                </p>
                <div className="space-y-2">
                  {chat.memberIds.map((uid) => {
                    const u = usersById[uid];
                    const isAdmin = chat.adminIds.includes(uid);
                    const isSelfRow = uid === me.uid;
                    return (
                      <div key={uid} className="flex items-center gap-3">
                        <button
                          type="button"
                          onClick={() =>
                            onViewProfilePhoto({
                              name: isSelfRow ? me.displayName : u?.displayName || 'NFL Chatter Member',
                              src: isSelfRow ? me.photoURL : u?.photoURL || '',
                              subtitle: u?.username ? `@${u.username}` : undefined,
                            })
                          }
                          aria-label={`View ${u?.displayName || 'Member'} photo`}
                          className="shrink-0 rounded-full cursor-pointer"
                        >
                          <Avatar
                            name={isSelfRow ? me.displayName : u?.displayName || 'Member'}
                            src={isSelfRow ? me.photoURL : u?.photoURL || ''}
                            size="sm"
                            online={isUserActivelyOnline(u)}
                          />
                        </button>
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-sm font-medium text-[#0f172a] dark:text-white">
                            {isSelfRow ? `${me.displayName} (You)` : u?.displayName || 'NFL Chatter Member'}
                          </p>
                          <p className="text-[11px] text-[#64748b] dark:text-[#94a3b8]">
                            {isAdmin ? 'Administrator' : 'Member'}
                          </p>
                        </div>
                        {isGroupAdmin && !isSelfRow && (
                          <div className="flex items-center gap-1 shrink-0">
                            <button
                              type="button"
                              title={isAdmin ? 'Demote admin' : 'Make admin'}
                              onClick={() =>
                                toggleGroupAdminRole(chat.id, uid, !isAdmin, chat.adminIds)
                              }
                              className={`flex h-8 w-8 items-center justify-center rounded-lg cursor-pointer ${
                                isAdmin
                                  ? 'text-[#f59e0b] hover:bg-[#f59e0b]/10'
                                  : 'text-[#64748b] hover:bg-black/5 dark:hover:bg-white/10'
                              }`}
                            >
                              <Shield className="h-4 w-4" />
                            </button>
                            <button
                              type="button"
                              title="Remove member"
                              onClick={() =>
                                removeGroupMember(
                                  chat.id,
                                  me,
                                  uid,
                                  u?.displayName || 'Member',
                                  chat.adminIds
                                )
                              }
                              className="flex h-8 w-8 items-center justify-center rounded-lg text-red-500 hover:bg-red-500/10 cursor-pointer"
                            >
                              <UserMinus className="h-4 w-4" />
                            </button>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Add member section for admins */}
              {isGroupAdmin && addableUsers.length > 0 && (
                <div className="border-t border-black/8 dark:border-white/8 pt-4 space-y-2">
                  <p className="text-xs font-semibold text-[#1d6feb] dark:text-[#60a5fa]">
                    Add members
                  </p>
                  <input
                    value={addMemberSearch}
                    onChange={(e) => setAddMemberSearch(e.target.value)}
                    placeholder="Search registered users..."
                    className="w-full rounded-xl bg-[#f1f5f9] dark:bg-[#152334] px-3 py-1.5 text-xs text-[#0f172a] dark:text-white focus:outline-none"
                  />
                  <div className="max-h-36 overflow-y-auto thin-scroll space-y-1">
                    {addableUsers.map((u) => (
                      <div key={u.uid} className="flex items-center gap-2.5 py-1">
                        <Avatar name={u.displayName} src={u.photoURL} size="xs" />
                        <span className="flex-1 truncate text-xs font-medium text-[#0f172a] dark:text-white">
                          {u.displayName}
                        </span>
                        <button
                          type="button"
                          onClick={() => addGroupMember(chat.id, me, u, chat.memberIds)}
                          className="inline-flex items-center gap-1 rounded-lg bg-[#1d6feb]/12 px-2.5 py-1 text-[11px] font-semibold text-[#1d6feb] dark:text-[#60a5fa] hover:bg-[#1d6feb]/20 cursor-pointer"
                        >
                          <UserPlus className="h-3 w-3" />
                          Add
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Leave group */}
              {chat.memberIds.length > 1 && (
                <div className="border-t border-black/8 dark:border-white/8 pt-4">
                  <button
                    type="button"
                    onClick={async () => {
                      await leaveGroup(chat.id, me, chat.adminIds);
                      setGroupInfoOpen(false);
                      onBack();
                    }}
                    className="flex w-full items-center justify-center gap-2 rounded-xl py-2.5 text-xs font-semibold text-red-600 dark:text-red-400 hover:bg-red-500/10 cursor-pointer"
                  >
                    <LogOut className="h-4 w-4" />
                    Leave group
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Direct Contact Info Modal */}
      {directInfoOpen && chat.type === 'direct' && !meta.isSelf && meta.otherUser && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4">
          <div className="w-full max-w-sm overflow-hidden rounded-2xl bg-white dark:bg-[#0d1826] border border-black/10 dark:border-white/10 animate-sheet-up">
            <div className="flex items-center justify-end px-4 pt-3">
              <button
                type="button"
                onClick={() => setDirectInfoOpen(false)}
                aria-label="Close contact info"
                className="flex h-9 w-9 items-center justify-center rounded-lg text-[#64748b] hover:bg-black/5 dark:hover:bg-white/10 cursor-pointer"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <div className="px-6 pb-6 text-center">
              <div className="flex justify-center">
                <button
                  type="button"
                  onClick={() =>
                    onViewProfilePhoto({
                      name: meta.otherUser!.displayName,
                      src: meta.otherUser!.photoURL,
                      subtitle: `@${meta.otherUser!.username || 'nfl_user'}`,
                    })
                  }
                  aria-label={`View ${meta.otherUser.displayName} full-screen photo`}
                  className="rounded-full transition-transform hover:scale-[1.03] cursor-pointer"
                >
                  <Avatar
                    name={meta.otherUser.displayName}
                    src={meta.otherUser.photoURL}
                    size="xl"
                    online={otherIsOnline}
                  />
                </button>
              </div>
              <p className="mt-1.5 text-[11px] text-[#64748b] dark:text-[#94a3b8]">
                Tap photo to view full screen
              </p>
              <div className="mt-2.5 flex items-center justify-center gap-2 flex-wrap">
                <h3 className="text-xl font-bold text-[#0f172a] dark:text-white">
                  {meta.otherUser.displayName}
                </h3>
                {meta.otherUser.isFounder && <FounderBadge />}
              </div>
              <p className="text-sm text-[#1d6feb] dark:text-[#60a5fa]">
                @{meta.otherUser.username || 'nfl_user'}
              </p>
              <p className="mt-1 text-xs text-[#64748b] dark:text-[#94a3b8]">
                {subtitle}
              </p>

              {meta.otherUser.about && (
                <p className="mt-4 rounded-xl bg-[#f1f5f9] dark:bg-[#152334] px-4 py-3 text-sm text-[#334155] dark:text-[#cbd5e1]">
                  {meta.otherUser.about}
                </p>
              )}

              {meta.otherUser.showPhone && meta.otherUser.phone && (
                <p className="mt-3 text-xs font-mono-tabular text-[#64748b] dark:text-[#94a3b8]">
                  Phone: {meta.otherUser.phone}
                </p>
              )}

              <div className="mt-5 grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => {
                    onStartCall(meta.otherUser!, chat.id, 'audio');
                    setDirectInfoOpen(false);
                  }}
                  className="flex items-center justify-center gap-2 rounded-xl bg-[#f1f5f9] dark:bg-[#152334] hover:bg-black/10 dark:hover:bg-white/10 py-2.5 text-xs font-semibold text-[#0f172a] dark:text-white cursor-pointer"
                >
                  <Phone className="h-4 w-4 text-[#1d6feb] dark:text-[#60a5fa]" />
                  Voice call
                </button>
                <button
                  type="button"
                  onClick={() => {
                    onStartCall(meta.otherUser!, chat.id, 'video');
                    setDirectInfoOpen(false);
                  }}
                  className="flex items-center justify-center gap-2 rounded-xl bg-[#f1f5f9] dark:bg-[#152334] hover:bg-black/10 dark:hover:bg-white/10 py-2.5 text-xs font-semibold text-[#0f172a] dark:text-white cursor-pointer"
                >
                  <Video className="h-4 w-4 text-[#f59e0b]" />
                  Video call
                </button>
              </div>

              <div className="mt-4 border-t border-black/8 dark:border-white/8 pt-4">
                <button
                  type="button"
                  onClick={() => {
                    const target = meta.otherUser!;
                    setDirectInfoOpen(false);
                    if (savedContacts[target.uid]?.hidden) {
                      void onUnhideContact(target);
                    } else {
                      onHideContact(target);
                    }
                  }}
                  className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#1d6feb] dark:text-[#60a5fa] hover:underline cursor-pointer"
                >
                  {savedContacts[meta.otherUser.uid]?.hidden ? (
                    <>
                      <Eye className="h-3.5 w-3.5" />
                      Unhide contact
                    </>
                  ) : (
                    <>
                      <EyeOff className="h-3.5 w-3.5" />
                      Hide contact with number
                    </>
                  )}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Lightbox Image Preview */}
      {previewImageUrl && (
        <div
          onClick={() => setPreviewImageUrl('')}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/90 p-4 cursor-zoom-out"
        >
          <button
            type="button"
            onClick={() => setPreviewImageUrl('')}
            aria-label="Close image preview"
            className="absolute right-4 top-4 flex h-10 w-10 items-center justify-center rounded-full bg-white/10 text-white hover:bg-white/20 cursor-pointer"
          >
            <X className="h-5 w-5" />
          </button>
          <img
            src={previewImageUrl}
            alt="Full size preview"
            className="max-h-[90vh] max-w-[92vw] rounded-lg object-contain"
          />
        </div>
      )}

      {/* Protected View Once Viewer */}
      {openViewOnceMsg && (
        <ViewOnceModal
          chatId={chat.id}
          message={openViewOnceMsg}
          resolvedText={getMessageDisplayText(openViewOnceMsg)}
          viewerUid={me.uid}
          isDirectChat={chat.type === 'direct' && !meta.isSelf}
          onClose={() => setOpenViewOnceMsg(null)}
        />
      )}
    </div>
  );
};
