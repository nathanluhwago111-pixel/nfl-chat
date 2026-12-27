import type { Timestamp } from 'firebase/firestore';
import type { NathanVoiceId } from './nathanVoices';

export type ThemeMode = 'light' | 'dark' | 'system';

export interface UserProfile {
  uid: string;
  displayName: string;
  displayNameLower: string;
  username: string;
  usernameLower: string;
  phone: string;
  showPhone: boolean;
  showLastSeen: boolean;
  photoURL: string;
  about: string;
  discoverable: boolean;
  isOnline: boolean;
  sessionActive: boolean;
  lastHeartbeatAt: Timestamp | null;
  lastSeen: Timestamp | null;
  publicKeyJwk: string;
  isFounder?: boolean;
  createdAt: Timestamp | null;
  updatedAt: Timestamp | null;
}

export interface UserPrivateInfo {
  uid: string;
  email: string;
  phone: string;
  theme: ThemeMode;
  readReceipts: boolean;
  soundNotifications: boolean;
  browserNotifications: boolean;
  nathanAiVoice?: NathanVoiceId;
  nathanAiAutoSpeak?: boolean;
  updatedAt: Timestamp | null;
}

export interface ContactEntry {
  contactUid: string;
  nickname: string;
  hidden?: boolean;
  secretHash?: string;
  createdAt: Timestamp | null;
  updatedAt?: Timestamp | null;
}

export interface BlockedEntry {
  blockedUid: string;
  displayName: string;
  createdAt: Timestamp | null;
}

export type ReportReason = 'spam' | 'harassment' | 'impersonation' | 'inappropriate' | 'other';

export interface ReferralDoc {
  referrerCode: string;
  referredUid: string;
  referredName: string;
  createdAt: Timestamp | null;
}

export type ChatType = 'direct' | 'group';
export type LastMessageType = 'text' | 'image' | 'video' | 'file' | 'voice' | 'system' | 'call';

export interface ChatDoc {
  id: string;
  type: ChatType;
  name: string;
  description: string;
  avatarURL: string;
  createdBy: string;
  memberIds: string[];
  adminIds: string[];
  lastMessageText: string;
  lastMessageType: LastMessageType;
  lastMessageSenderId: string;
  lastMessageAt: Timestamp | null;
  createdAt: Timestamp | null;
  updatedAt: Timestamp | null;
}

export interface ChatMemberDoc {
  uid: string;
  role: 'admin' | 'member';
  typing: boolean;
  typingAt: Timestamp | null;
  lastReadAt: Timestamp | null;
  pinned: boolean;
  muted: boolean;
  archived: boolean;
  joinedAt: Timestamp | null;
  updatedAt: Timestamp | null;
}

export type MessageType = 'text' | 'image' | 'video' | 'file' | 'voice' | 'system';

export interface MessageDoc {
  id: string;
  chatId: string;
  senderId: string;
  senderName: string;
  type: MessageType;
  text: string;
  encrypted: boolean;
  iv: string;
  mediaId: string;
  mediaMime: string;
  mediaDurationSec: number;
  mediaUrl: string;
  fileName: string;
  fileSize: number;
  replyToId: string;
  replyToText: string;
  replyToSender: string;
  forwarded: boolean;
  starredBy: string[];
  reactions: Record<string, string>;
  deletedForEveryone: boolean;
  edited: boolean;
  viewOnce?: boolean;
  viewedBy?: string[];
  createdAt: Timestamp | null;
  updatedAt: Timestamp | null;
}

export interface ChatMediaDoc {
  id: string;
  chatId: string;
  senderId: string;
  mimeType: string;
  fileName: string;
  dataUrl: string;
  durationSec: number;
  createdAt: Timestamp | null;
}

export type StatusType = 'text' | 'image' | 'video' | 'audio';

export interface StatusDoc {
  id: string;
  userId: string;
  userName: string;
  userPhotoURL: string;
  type: StatusType;
  caption: string;
  bgColor: string;
  mediaDataUrl: string;
  mediaUrl?: string;
  mediaMime?: string;
  fileName?: string;
  durationSec?: number;
  viewedBy: string[];
  reactions?: Record<string, string>;
  expiresAt: Timestamp | null;
  createdAt: Timestamp | null;
  updatedAt: Timestamp | null;
}

export type CallMode = 'audio' | 'video';
export type CallStatus = 'ringing' | 'active' | 'ended' | 'declined' | 'missed';

export interface CallDoc {
  id: string;
  chatId: string;
  callerId: string;
  callerName: string;
  callerPhotoURL: string;
  calleeId: string;
  calleeName: string;
  calleePhotoURL: string;
  participantIds: string[];
  mode: CallMode;
  status: CallStatus;
  offerSdp: string;
  offerType: string;
  answerSdp: string;
  answerType: string;
  durationSec: number;
  createdAt: Timestamp | null;
  updatedAt: Timestamp | null;
}

export type SidebarTab = 'chats' | 'contacts' | 'status' | 'calls' | 'settings';
