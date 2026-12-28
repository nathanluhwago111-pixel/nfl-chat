import { useEffect, useMemo, useRef, useState } from 'react';
import { onAuthStateChanged, signInWithPopup, signOut } from 'firebase/auth';
import {
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  orderBy,
  query,
  Timestamp,
  where,
} from 'firebase/firestore';
import {
  Archive,
  Bell,
  Bookmark,
  CircleDashed,
  Eye,
  Loader2,
  Lock,
  MessageSquare,
  MessageSquarePlus,
  Moon,
  Phone,
  Pin,
  Search,
  Settings,
  Share2,
  Sun,
  Users,
  Video,
  VolumeX,
  X,
} from 'lucide-react';
import { auth, db, googleProvider, handleFirestoreError, OperationType } from './lib/firebase';
import {
  createGroupChat,
  ensureUserProfile,
  getChatDisplayMeta,
  getOrCreateDirectChat,
  hideContactWithCode,
  markChatRead,
  markUserLoggedOut,
  recordReferral,
  saveUserPublicKey,
  sendImageMessage,
  sendPresenceHeartbeat,
  sendTextMessage,
  unhideContact,
  updateUserPrivatePrefs,
} from './lib/chatService';
import { getOrCreateIdentityKeyPair, isWebCryptoAvailable } from './lib/crypto';
import {
  formatChatListTime,
  hashSecretCode,
  isUserActivelyOnline,
  playNotificationChime,
} from './lib/media';
import {
  ensurePushSubscription,
  isWebPushSupported,
  syncHiddenUidsToServiceWorker,
} from './lib/pushClient';
import { initAudioUnlockListeners, unlockAudioEngine } from './lib/ringtone';
import {
  applyThemeToDocument,
  DEFAULT_THEME_ID,
  getThemeById,
  type AppTheme,
} from './lib/themes';
import type {
  BlockedEntry,
  CallDoc,
  CallMode,
  ChatDoc,
  ChatMemberDoc,
  ContactEntry,
  MessageDoc,
  SidebarTab,
  StatusDoc,
  UserPrivateInfo,
  UserProfile,
} from './lib/types';
import { Avatar } from './components/Avatar';
import { CallModal } from './components/CallModal';
import { CallsPanel } from './components/CallsPanel';
import { ChatThread } from './components/ChatThread';
import { ContactsPanel } from './components/ContactsPanel';
import { ErrorBoundary } from './components/ErrorBoundary';
import { HideContactModal } from './components/HideContactModal';
import { PWAInstallButton } from './components/InstallAppGuide';
import { InviteModal } from './components/InviteModal';
import { LoginScreen } from './components/LoginScreen';
import { NathanAiCallModal } from './components/NathanAiCallModal';
import { NathanAiIcon } from './components/NathanAiIcon';
import { NathanAiPanel } from './components/NathanAiPanel';
import { NewChatModal } from './components/NewChatModal';
import { NflLogo } from './components/NflLogo';
import { OnboardingModal } from './components/OnboardingModal';
import { ProfilePhotoViewerModal, type ProfilePhotoTarget } from './components/ProfilePhotoViewerModal';
import { SettingsPanel } from './components/SettingsPanel';
import { StatusPanel } from './components/StatusPanel';

interface ActiveCallState {
  callId: string | null;
  chatId: string;
  mode: CallMode;
  direction: 'outgoing' | 'incoming';
  peer: UserProfile;
  callDoc?: CallDoc;
}

function NflApp() {
  const [authReady, setAuthReady] = useState(false);
  const [me, setMe] = useState<UserProfile | null>(null);
  const [privateInfo, setPrivateInfo] = useState<UserPrivateInfo | null>(null);
  const [profileLoadError, setProfileLoadError] = useState('');
  const [e2eeReady, setE2eeReady] = useState(false);
  const [themeId, setThemeId] = useState<string>(() => {
    try {
      const migrated = window.localStorage.getItem('nfl_theme_default_v2');
      const saved = window.localStorage.getItem('nfl_chatter_theme_id');
      if (!migrated) {
        window.localStorage.setItem('nfl_theme_default_v2', '1');
        if (!saved || saved === 'cyber-emerald') {
          return DEFAULT_THEME_ID;
        }
      }
      return saved ? getThemeById(saved).id : DEFAULT_THEME_ID;
    } catch {
      return DEFAULT_THEME_ID;
    }
  });

  const [tab, setTab] = useState<SidebarTab>('chats');
  const [chatFilter, setChatFilter] = useState<'all' | 'groups' | 'archived'>('all');
  const [chatSearch, setChatSearch] = useState('');
  const [newChatOpen, setNewChatOpen] = useState(false);
  const [inviteOpen, setInviteOpen] = useState(false);
  const [onboardingOpen, setOnboardingOpen] = useState(false);
  const [isOffline, setIsOffline] = useState(() =>
    typeof navigator !== 'undefined' ? !navigator.onLine : false
  );
  const [chatLimit, setChatLimit] = useState(30);

  const [directory, setDirectory] = useState<UserProfile[]>([]);
  const [savedContacts, setSavedContacts] = useState<Record<string, ContactEntry>>({});
  const [blockedUsers, setBlockedUsers] = useState<Record<string, BlockedEntry>>({});
  const [chats, setChats] = useState<ChatDoc[]>([]);
  const [myChatFlags, setMyChatFlags] = useState<Record<string, ChatMemberDoc>>({});
  const [activeChatId, setActiveChatId] = useState<string | null>(null);
  const [nathanAiOpen, setNathanAiOpen] = useState(false);
  const [nathanCallOpen, setNathanCallOpen] = useState(false);
  const [nathanCallMode, setNathanCallMode] = useState<'audio' | 'video'>('audio');
  const [messages, setMessages] = useState<MessageDoc[]>([]);
  const [activeMembers, setActiveMembers] = useState<Record<string, ChatMemberDoc>>({});

  const [statuses, setStatuses] = useState<StatusDoc[]>([]);
  const [calls, setCalls] = useState<CallDoc[]>([]);
  const [activeCall, setActiveCall] = useState<ActiveCallState | null>(null);
  const [callAttempt, setCallAttempt] = useState(0);
  const [seenIncomingIds, setSeenIncomingIds] = useState<Record<string, boolean>>({});
  const [, setPresenceTick] = useState(0);
  const [photoTarget, setPhotoTarget] = useState<ProfilePhotoTarget | null>(null);
  const [hideTarget, setHideTarget] = useState<UserProfile | null>(null);
  const [inAppAlert, setInAppAlert] = useState<{
    id: string;
    target: 'chat' | 'nathan-ai';
    chatId?: string;
    title: string;
    body: string;
  } | null>(null);
  const inAppAlertTimerRef = useRef<number | null>(null);
  const usersByIdRef = useRef<Record<string, UserProfile>>({});
  const nathanAiOpenRef = useRef(false);
  nathanAiOpenRef.current = nathanAiOpen;

  const pendingRegMetaRef = useRef<{ fullName?: string; username?: string; phone?: string } | undefined>(
    undefined
  );
  const heartbeatRef = useRef<number | null>(null);
  const lastPresenceSentRef = useRef<{ online: boolean; active: boolean; at: number }>({
    online: false,
    active: false,
    at: 0,
  });
  const checkedChatFlagsRef = useRef<Set<string>>(new Set());
  const lastMarkedReadRef = useRef<Record<string, number>>({});
  const dirFetchedAtRef = useRef(0);
  const activeCallRef = useRef(activeCall);
  activeCallRef.current = activeCall;
  const seenIncomingIdsRef = useRef(seenIncomingIds);
  seenIncomingIdsRef.current = seenIncomingIds;
  const prevChatTimesRef = useRef<Record<string, number>>({});
  const initialChatsLoadedRef = useRef(false);
  const savedContactsRef = useRef(savedContacts);
  savedContactsRef.current = savedContacts;
  const activeChatIdRef = useRef(activeChatId);
  activeChatIdRef.current = activeChatId;
  const myChatFlagsRef = useRef(myChatFlags);
  myChatFlagsRef.current = myChatFlags;
  const notifPrefsRef = useRef({ sound: true, browser: false });
  notifPrefsRef.current = {
    sound: privateInfo?.soundNotifications ?? true,
    browser: Boolean(privateInfo?.browserNotifications),
  };

  const currentTheme = getThemeById(themeId);
  const isDark = currentTheme.isDark;

  // Apply chosen theme variables & dark class across the entire document
  useEffect(() => {
    applyThemeToDocument(currentTheme);
    window.localStorage.setItem('nfl_chatter_theme_id', currentTheme.id);
  }, [currentTheme]);

  // Capture ?ref= invite code, unlock device audio on first tap/key, and track network status
  useEffect(() => {
    initAudioUnlockListeners();
    try {
      const refParam = new URLSearchParams(window.location.search).get('ref');
      if (refParam) {
        window.sessionStorage.setItem('nfl_pending_ref', refParam.trim().slice(0, 64));
      }
    } catch {
      // Ignore storage errors
    }
    const handleOnline = () => setIsOffline(false);
    const handleOffline = () => setIsOffline(true);
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, []);

  // Periodically re-evaluate heartbeat expiration so stale users auto-flip to OFFLINE in UI
  useEffect(() => {
    const t = window.setInterval(() => setPresenceTick((n) => n + 1), 30000);
    return () => window.clearInterval(t);
  }, []);

  // Auth listener
  useEffect(() => {
    const unsub = onAuthStateChanged(auth, async (user) => {
      if (!user) {
        if (heartbeatRef.current) {
          window.clearInterval(heartbeatRef.current);
          heartbeatRef.current = null;
        }
        initialChatsLoadedRef.current = false;
        prevChatTimesRef.current = {};
        dirFetchedAtRef.current = 0;
        checkedChatFlagsRef.current.clear();
        lastMarkedReadRef.current = {};
        seenIncomingIdsRef.current = {};
        setMe(null);
        setPrivateInfo(null);
        setE2eeReady(false);
        setChats([]);
        setSavedContacts({});
        setBlockedUsers({});
        setOnboardingOpen(false);
        setActiveChatId(null);
        setMessages([]);
        setStatuses([]);
        setCalls([]);
        setActiveCall(null);
        setNathanCallOpen(false);
        setAuthReady(true);
        return;
      }

      try {
        const regMeta = pendingRegMetaRef.current;
        pendingRegMetaRef.current = undefined;
        const { profile, privateInfo: priv, isNewUser } = await ensureUserProfile(user, regMeta);
        setProfileLoadError('');
        setMe(profile);
        setPrivateInfo(priv);

        const seenOnboarding = window.localStorage.getItem(`nfl_onboarded_${user.uid}`);
        if (isNewUser || !seenOnboarding) {
          setOnboardingOpen(true);
          window.localStorage.setItem(`nfl_onboarded_${user.uid}`, '1');
        }

        // Run referral tracking & E2EE keypair initialization in background so signup opens immediately
        void (async () => {
          if (isNewUser) {
            const pendingRef = window.sessionStorage.getItem('nfl_pending_ref');
            if (pendingRef && pendingRef.toLowerCase() !== (profile.usernameLower || '')) {
              await recordReferral(user.uid, profile.displayName, pendingRef).catch(() => {});
              window.sessionStorage.removeItem('nfl_pending_ref');
            }
          }
          if (isWebCryptoAvailable()) {
            const pair = await getOrCreateIdentityKeyPair(user.uid).catch(() => null);
            if (pair) {
              setE2eeReady(true);
              if (profile.publicKeyJwk !== pair.publicKeyJwk) {
                await saveUserPublicKey(user.uid, pair.publicKeyJwk).catch(() => {});
                setMe((prev) =>
                  prev ? { ...prev, publicKeyJwk: pair.publicKeyJwk } : prev
                );
              }
            }
          }
        })();
      } catch (err) {
        console.error('Failed to initialize user profile:', err);
        const msg = err instanceof Error ? err.message : String(err || '');
        if (/quota|resource_exhausted|resource-exhausted|exceeded/i.test(msg)) {
          setProfileLoadError(
            "You've exceeded your Firestore quota for today. It resets automatically at midnight Pacific Time (next day)."
          );
        } else {
          setProfileLoadError('Could not load your account right now. Please try again shortly.');
        }
      } finally {
        setAuthReady(true);
      }
    });
    return unsub;
  }, []);

  // Quota-friendly presence heartbeat (every 5 minutes, deduplicated)
  const myUid = me?.uid || '';
  useEffect(() => {
    if (!myUid) return;

    const beat = (online: boolean, active: boolean, force = false) => {
      const now = Date.now();
      const prev = lastPresenceSentRef.current;
      // Skip duplicate state writes within 60s (and keep periodic refreshes spaced 5m apart)
      if (!force && prev.online === online && prev.active === active && now - prev.at < 60_000) {
        return;
      }
      lastPresenceSentRef.current = { online, active, at: now };
      sendPresenceHeartbeat(myUid, online, active);
    };

    // Initial heartbeat already written by ensureUserProfile during sign-in; record timestamp to avoid duplicate write
    lastPresenceSentRef.current = {
      online: document.visibilityState === 'visible',
      active: true,
      at: Date.now(),
    };

    heartbeatRef.current = window.setInterval(() => {
      if (document.visibilityState === 'visible') {
        beat(true, true, true);
      }
    }, 5 * 60 * 1000);

    const handleVisibility = () => {
      beat(document.visibilityState === 'visible', true);
    };
    const handleDisconnect = () => {
      beat(false, false, true);
    };

    document.addEventListener('visibilitychange', handleVisibility);
    window.addEventListener('pagehide', handleDisconnect);
    window.addEventListener('beforeunload', handleDisconnect);

    return () => {
      if (heartbeatRef.current) {
        window.clearInterval(heartbeatRef.current);
        heartbeatRef.current = null;
      }
      document.removeEventListener('visibilitychange', handleVisibility);
      window.removeEventListener('pagehide', handleDisconnect);
      window.removeEventListener('beforeunload', handleDisconnect);
    };
  }, [myUid]);

  // Directory loader: one-time bounded getDocs (avoids O(N^2) real-time push storm across all users)
  useEffect(() => {
    if (!authReady || !myUid) return;
    const isContactsView = tab === 'contacts' || newChatOpen;
    const cacheAge = Date.now() - dirFetchedAtRef.current;
    if (dirFetchedAtRef.current > 0 && (!isContactsView || cacheAge < 5 * 60 * 1000)) {
      return;
    }
    let active = true;
    const path = 'users';
    const q = query(collection(db, path), where('discoverable', '==', true), limit(60));
    dirFetchedAtRef.current = Date.now();
    getDocs(q)
      .then((snap) => {
        if (!active) return;
        const docs = snap.docs.map((d) => d.data() as UserProfile);
        setDirectory(docs);
        const byId: Record<string, UserProfile> = {};
        docs.forEach((u) => {
          byId[u.uid] = u;
        });
        usersByIdRef.current = byId;
      })
      .catch((err) => {
        dirFetchedAtRef.current = 0;
        handleFirestoreError(err, OperationType.LIST, path);
      });
    return () => {
      active = false;
    };
  }, [authReady, myUid, tab, newChatOpen]);

  // Saved contacts listener
  useEffect(() => {
    if (!authReady || !myUid) return;
    const path = `users/${myUid}/contacts`;
    const q = query(collection(db, path), limit(100));
    const unsub = onSnapshot(
      q,
      (snap) => {
        const map: Record<string, ContactEntry> = {};
        snap.docs.forEach((d) => {
          map[d.id] = d.data() as ContactEntry;
        });
        setSavedContacts(map);
        const hiddenUids = Object.keys(map).filter((uid) => Boolean(map[uid]?.hidden));
        syncHiddenUidsToServiceWorker(hiddenUids);
      },
      (err) => handleFirestoreError(err, OperationType.LIST, path)
    );
    return unsub;
  }, [authReady, myUid]);

  // Keep Web Push subscription synced when browser notifications are enabled & permitted
  const browserNotifsEnabled = Boolean(privateInfo?.browserNotifications);
  useEffect(() => {
    if (!authReady || !myUid || !browserNotifsEnabled) return;
    if (!isWebPushSupported() || Notification.permission !== 'granted') return;
    void ensurePushSubscription(myUid);
  }, [authReady, myUid, browserNotifsEnabled]);

  // Deep-link into a chat when tapping a push notification (from closed app or background tab)
  useEffect(() => {
    if (!authReady || !myUid) return;
    try {
      const url = new URL(window.location.href);
      const chatParam = url.searchParams.get('chatId');
      if (chatParam && /^[a-zA-Z0-9_-]{1,128}$/.test(chatParam)) {
        setTab('chats');
        setNathanAiOpen(false);
        setActiveChatId(chatParam);
        url.searchParams.delete('chatId');
        window.history.replaceState({}, '', `${url.pathname}${url.search}${url.hash}`);
      }
    } catch {
      // Ignore URL parse issues
    }

    if (!('serviceWorker' in navigator)) return;
    const handleSwMessage = (event: MessageEvent<{ type?: string; chatId?: string }>) => {
      if (event.data?.type === 'NFL_OPEN_NOTIFICATION' && event.data.chatId) {
        setTab('chats');
        setNathanAiOpen(false);
        setActiveChatId(event.data.chatId);
      }
    };
    navigator.serviceWorker.addEventListener('message', handleSwMessage);
    return () => {
      navigator.serviceWorker.removeEventListener('message', handleSwMessage);
    };
  }, [authReady, myUid]);

  // Blocked users listener
  useEffect(() => {
    if (!authReady || !myUid) return;
    const path = `users/${myUid}/blocked`;
    const q = query(collection(db, path), limit(100));
    const unsub = onSnapshot(
      q,
      (snap) => {
        const map: Record<string, BlockedEntry> = {};
        snap.docs.forEach((d) => {
          map[d.id] = d.data() as BlockedEntry;
        });
        setBlockedUsers(map);
      },
      () => {}
    );
    return unsub;
  }, [authReady, myUid]);

  // Chats list listener + sound/browser notifications on new incoming messages
  useEffect(() => {
    if (!authReady || !myUid) return;
    const path = 'chats';
    const q = query(
      collection(db, path),
      where('memberIds', 'array-contains', myUid),
      limit(chatLimit)
    );
    const unsub = onSnapshot(
      q,
      (snap) => {
        const list = snap.docs.map((d) => d.data() as ChatDoc);
        list.sort(
          (a, b) => (b.lastMessageAt?.toMillis?.() ?? 0) - (a.lastMessageAt?.toMillis?.() ?? 0)
        );

        if (initialChatsLoadedRef.current) {
          for (const chat of list) {
            const prevMs = prevChatTimesRef.current[chat.id] ?? 0;
            const curMs = chat.lastMessageAt?.toMillis?.() ?? 0;
            const muted = Boolean(myChatFlagsRef.current[chat.id]?.muted);
            if (
              curMs > prevMs &&
              chat.lastMessageSenderId &&
              chat.lastMessageSenderId !== myUid &&
              chat.lastMessageType !== 'system' &&
              !muted
            ) {
              const inActiveVisibleChat =
                chat.id === activeChatIdRef.current && document.visibilityState === 'visible';
              if (notifPrefsRef.current.sound) {
                playNotificationChime(inActiveVisibleChat);
              }
              const peerUid =
                chat.type === 'direct'
                  ? chat.memberIds.find((id) => id !== myUid) || ''
                  : '';
              const isHiddenPeer = Boolean(peerUid && savedContactsRef.current[peerUid]?.hidden);
              const peerUser = peerUid ? usersByIdRef.current[peerUid] : undefined;
              const alertTitle = isHiddenPeer
                ? 'NFL Chatter'
                : chat.type === 'group'
                  ? chat.name || 'NFL Chatter Group'
                  : savedContactsRef.current[peerUid]?.nickname ||
                    peerUser?.displayName ||
                    'New message on NFL Chatter';
              const alertBody = isHiddenPeer
                ? 'New notification'
                : chat.lastMessageText || 'You received a new message.';

              if (!inActiveVisibleChat) {
                if (inAppAlertTimerRef.current) {
                  window.clearTimeout(inAppAlertTimerRef.current);
                }
                setInAppAlert({
                  id: `${chat.id}_${curMs}`,
                  target: 'chat',
                  chatId: chat.id,
                  title: alertTitle,
                  body: alertBody,
                });
                inAppAlertTimerRef.current = window.setTimeout(() => {
                  setInAppAlert(null);
                }, 5500);
              }

              if (
                notifPrefsRef.current.browser &&
                !inActiveVisibleChat &&
                typeof Notification !== 'undefined' &&
                Notification.permission === 'granted'
              ) {
                const n = new Notification(alertTitle, {
                  body: alertBody,
                  silent: false,
                });
                n.onclick = () => {
                  window.focus();
                  n.close();
                };
              }
            }
          }
        } else {
          initialChatsLoadedRef.current = true;
        }

        const nextTimes: Record<string, number> = {};
        list.forEach((c) => {
          nextTimes[c.id] = c.lastMessageAt?.toMillis?.() ?? 0;
        });
        prevChatTimesRef.current = nextTimes;
        setChats(list);
      },
      (err) => handleFirestoreError(err, OperationType.LIST, path)
    );
    return unsub;
  }, [authReady, myUid, chatLimit]);

  // Load own member flags per chat (at most once per chat per session)
  useEffect(() => {
    if (!myUid || chats.length === 0) return;
    const missing = chats.filter(
      (c) => !myChatFlags[c.id] && !checkedChatFlagsRef.current.has(c.id)
    );
    if (missing.length === 0) return;
    missing.forEach((c) => checkedChatFlagsRef.current.add(c.id));
    let active = true;
    Promise.all(
      missing.map(async (c) => {
        try {
          const snap = await getDoc(doc(db, 'chats', c.id, 'members', myUid));
          return snap.exists() ? ([c.id, snap.data() as ChatMemberDoc] as const) : null;
        } catch {
          checkedChatFlagsRef.current.delete(c.id);
          return null;
        }
      })
    ).then((results) => {
      if (!active) return;
      const patch: Record<string, ChatMemberDoc> = {};
      results.forEach((r) => {
        if (r) patch[r[0]] = r[1];
      });
      if (Object.keys(patch).length > 0) {
        setMyChatFlags((prev) => ({ ...prev, ...patch }));
      }
    });
    return () => {
      active = false;
    };
  }, [chats, myUid, myChatFlags]);

  // Active chat messages & members listeners
  useEffect(() => {
    if (!authReady || !myUid || !activeChatId) {
      setMessages([]);
      setActiveMembers({});
      return;
    }

    const msgPath = `chats/${activeChatId}/messages`;
    const msgQ = query(collection(db, msgPath), orderBy('createdAt', 'asc'), limit(120));
    const unsubMsgs = onSnapshot(
      msgQ,
      (snap) => {
        const docs = snap.docs.map((d) => d.data() as MessageDoc);
        setMessages(docs);
        // Only write lastReadAt when there is a genuinely newer message from someone else
        const latestOther = [...docs].reverse().find((m) => m.senderId !== myUid);
        const latestOtherMs = latestOther?.createdAt?.toMillis?.() ?? 0;
        const alreadyMarkedMs = lastMarkedReadRef.current[activeChatId] ?? 0;
        const currentFlagReadMs = myChatFlagsRef.current[activeChatId]?.lastReadAt?.toMillis?.() ?? 0;
        if (
          latestOtherMs > 0 &&
          latestOtherMs > alreadyMarkedMs &&
          latestOtherMs > currentFlagReadMs
        ) {
          lastMarkedReadRef.current[activeChatId] = latestOtherMs;
          markChatRead(activeChatId, myUid);
        }
      },
      (err) => handleFirestoreError(err, OperationType.LIST, msgPath)
    );

    const memPath = `chats/${activeChatId}/members`;
    const memQ = query(collection(db, memPath), limit(25));
    const unsubMems = onSnapshot(
      memQ,
      (snap) => {
        const map: Record<string, ChatMemberDoc> = {};
        snap.docs.forEach((d) => {
          map[d.id] = d.data() as ChatMemberDoc;
        });
        setActiveMembers(map);
        if (map[myUid]) {
          setMyChatFlags((prev) => ({ ...prev, [activeChatId]: map[myUid] }));
        }
      },
      (err) => handleFirestoreError(err, OperationType.LIST, memPath)
    );

    return () => {
      unsubMsgs();
      unsubMems();
    };
  }, [authReady, myUid, activeChatId]);

  // Statuses listener
  useEffect(() => {
    if (!authReady || !myUid) return;
    const path = 'statuses';
    const q = query(collection(db, path), where('expiresAt', '>', Timestamp.now()), limit(50));
    const unsub = onSnapshot(
      q,
      (snap) => {
        setStatuses(snap.docs.map((d) => d.data() as StatusDoc));
      },
      (err) => handleFirestoreError(err, OperationType.LIST, path)
    );
    return unsub;
  }, [authReady, myUid]);

  // Calls listener + incoming call popup
  useEffect(() => {
    if (!authReady || !myUid) return;
    const path = 'calls';
    const q = query(
      collection(db, path),
      where('participantIds', 'array-contains', myUid),
      limit(40)
    );
    const unsub = onSnapshot(
      q,
      (snap) => {
        const list = snap.docs.map((d) => d.data() as CallDoc);
        list.sort((a, b) => (b.createdAt?.toMillis?.() ?? 0) - (a.createdAt?.toMillis?.() ?? 0));
        setCalls(list);

        const incomingRinging = list.find(
          (c) =>
            c.calleeId === myUid &&
            c.status === 'ringing' &&
            !seenIncomingIdsRef.current[c.id]
        );
        if (incomingRinging && !activeCallRef.current) {
          seenIncomingIdsRef.current = {
            ...seenIncomingIdsRef.current,
            [incomingRinging.id]: true,
          };
          setSeenIncomingIds((prev) => ({ ...prev, [incomingRinging.id]: true }));
          const peer: UserProfile = {
            uid: incomingRinging.callerId,
            displayName: incomingRinging.callerName,
            displayNameLower: incomingRinging.callerName.toLowerCase(),
            username: incomingRinging.callerName.toLowerCase().replace(/\s+/g, '_').slice(0, 32),
            usernameLower: incomingRinging.callerName.toLowerCase().replace(/\s+/g, '_').slice(0, 32),
            phone: '',
            showPhone: false,
            showLastSeen: true,
            photoURL: incomingRinging.callerPhotoURL,
            about: '',
            discoverable: true,
            isOnline: true,
            sessionActive: true,
            lastHeartbeatAt: null,
            lastSeen: null,
            publicKeyJwk: '',
            createdAt: null,
            updatedAt: null,
          };
          setActiveCall({
            callId: incomingRinging.id,
            chatId: incomingRinging.chatId,
            mode: incomingRinging.mode,
            direction: 'incoming',
            peer,
            callDoc: incomingRinging,
          });
          setCallAttempt((n) => n + 1);
          if (
            notifPrefsRef.current.browser &&
            document.visibilityState !== 'visible' &&
            typeof Notification !== 'undefined' &&
            Notification.permission === 'granted'
          ) {
            const n = new Notification(`Incoming ${incomingRinging.mode} call`, {
              body: `${incomingRinging.callerName} is calling you on NFL Chatter.`,
              requireInteraction: true,
              silent: false,
            });
            n.onclick = () => {
              window.focus();
              n.close();
            };
          }
        }
      },
      (err) => handleFirestoreError(err, OperationType.LIST, path)
    );
    return unsub;
  }, [authReady, myUid]);

  const wasInCallRef = useRef(false);
  useEffect(() => {
    const inCall = Boolean(activeCall);
    if (inCall) {
      document.documentElement.dataset.nflInCall = '1';
      wasInCallRef.current = true;
    } else {
      delete document.documentElement.dataset.nflInCall;
      if (wasInCallRef.current) {
        wasInCallRef.current = false;
        window.dispatchEvent(new Event('nfl:call-ended'));
      }
    }
  }, [activeCall]);

  const usersById = useMemo(() => {
    const map: Record<string, UserProfile> = {};
    directory.forEach((u) => {
      map[u.uid] = u;
    });
    if (me) map[me.uid] = me;
    return map;
  }, [directory, me]);

  const unreadChatsCount = useMemo(() => {
    return chats.filter((chat) => {
      if (chat.id === activeChatId) return false;
      if (chat.type === 'direct') {
        const otherUid = chat.memberIds.find((id) => id !== myUid);
        if (otherUid && savedContacts[otherUid]?.hidden) return false;
      }
      const flag = myChatFlags[chat.id];
      const lastAt = chat.lastMessageAt?.toMillis?.() ?? 0;
      const lastRead = flag?.lastReadAt?.toMillis?.() ?? lastAt;
      return chat.lastMessageSenderId !== myUid && lastAt > lastRead;
    }).length;
  }, [chats, activeChatId, myChatFlags, myUid, savedContacts]);

  const onlineOthersCount = useMemo(
    () =>
      directory.filter(
        (u) => u.uid !== myUid && !savedContacts[u.uid]?.hidden && isUserActivelyOnline(u)
      ).length,
    [directory, myUid, savedContacts]
  );

  const filteredChats = useMemo(() => {
    const q = chatSearch.trim().toLowerCase();
    const list = chats.filter((chat) => {
      if (chat.type === 'direct') {
        const otherUid = chat.memberIds.find((id) => id !== myUid);
        if (otherUid && savedContacts[otherUid]?.hidden) return false;
      }
      const flag = myChatFlags[chat.id];
      const archived = Boolean(flag?.archived);
      if (chatFilter === 'archived') {
        if (!archived) return false;
      } else {
        if (archived) return false;
        if (chatFilter === 'groups' && chat.type !== 'group') return false;
      }
      if (!q) return true;
      const meta = getChatDisplayMeta(chat, myUid, usersById);
      return (
        meta.title.toLowerCase().includes(q) || chat.lastMessageText.toLowerCase().includes(q)
      );
    });
    list.sort((a, b) => {
      const aPin = myChatFlags[a.id]?.pinned ? 1 : 0;
      const bPin = myChatFlags[b.id]?.pinned ? 1 : 0;
      if (aPin !== bPin) return bPin - aPin;
      return (b.lastMessageAt?.toMillis?.() ?? 0) - (a.lastMessageAt?.toMillis?.() ?? 0);
    });
    return list;
  }, [chats, chatSearch, chatFilter, myChatFlags, myUid, usersById, savedContacts]);

  const unlockedHiddenChatEntries = useMemo(() => {
    const probeHash = hashSecretCode(myUid, chatSearch);
    if (!probeHash) return [];
    return Object.values(savedContacts)
      .filter((entry) => entry.hidden && entry.secretHash === probeHash && !blockedUsers[entry.contactUid])
      .map((entry) => {
        const existingChat =
          chats.find(
            (c) =>
              c.type === 'direct' &&
              c.memberIds.includes(entry.contactUid) &&
              c.memberIds.length === 2
          ) || null;
        const userProfile: UserProfile = usersById[entry.contactUid] || {
          uid: entry.contactUid,
          displayName: entry.nickname || 'Hidden Contact',
          displayNameLower: (entry.nickname || 'Hidden Contact').toLowerCase(),
          username: 'hidden_contact',
          usernameLower: 'hidden_contact',
          phone: '',
          showPhone: false,
          showLastSeen: false,
          photoURL: '',
          about: '',
          discoverable: false,
          isOnline: false,
          sessionActive: false,
          lastHeartbeatAt: null,
          lastSeen: null,
          publicKeyJwk: '',
          createdAt: null,
          updatedAt: null,
        };
        return { entry, existingChat, userProfile };
      });
  }, [myUid, chatSearch, savedContacts, blockedUsers, chats, usersById]);

  const activeChat = useMemo(
    () => chats.find((c) => c.id === activeChatId) || null,
    [chats, activeChatId]
  );

  const unseenStatusCount = useMemo(() => {
    if (!myUid) return 0;
    const nowMs = Date.now();
    return statuses.filter(
      (s) =>
        s.userId !== myUid &&
        !savedContacts[s.userId]?.hidden &&
        (s.expiresAt?.toMillis?.() ?? 0) > nowMs &&
        !s.viewedBy.includes(myUid)
    ).length;
  }, [statuses, myUid, savedContacts]);

  const handleGoogleSignIn = async () => {
    await signInWithPopup(auth, googleProvider);
  };

  // CRITICAL: Immediately mark user OFFLINE & clear active session BEFORE signing out
  const handleSignOut = async () => {
    if (heartbeatRef.current) {
      window.clearInterval(heartbeatRef.current);
      heartbeatRef.current = null;
    }
    if (me) {
      await markUserLoggedOut(me.uid);
    }
    setActiveChatId(null);
    await signOut(auth);
  };

  const handleStartDirect = async (user: UserProfile) => {
    if (!me) return;
    const chatId = await getOrCreateDirectChat(me, user);
    setTab('chats');
    setActiveChatId(chatId);
  };

  const handleCreateGroup = async (
    name: string,
    description: string,
    memberUids: string[],
    avatarURL: string
  ) => {
    if (!me) return;
    const chatId = await createGroupChat(me, name, description, memberUids, avatarURL);
    setTab('chats');
    setActiveChatId(chatId);
  };

  const handleStartCall = (peer: UserProfile, chatId: string, mode: CallMode) => {
    if (!me || peer.uid === me.uid) return;
    unlockAudioEngine();
    setActiveCall({
      callId: null,
      chatId,
      mode,
      direction: 'outgoing',
      peer,
    });
  };

  const handleStartCallFromContacts = async (peer: UserProfile, mode: CallMode) => {
    if (!me || peer.uid === me.uid) return;
    const chatId = await getOrCreateDirectChat(me, peer);
    handleStartCall(peer, chatId, mode);
  };

  const handleForwardMessage = async (
    targetChatId: string,
    msg: MessageDoc,
    resolvedText: string
  ) => {
    if (!me) return;
    if (msg.type === 'image' && msg.mediaUrl) {
      await sendImageMessage({
        chatId: targetChatId,
        sender: me,
        caption: resolvedText,
        externalUrl: msg.mediaUrl,
        mimeType: msg.mediaMime || 'image/jpeg',
        forwarded: true,
      });
    } else if (resolvedText) {
      await sendTextMessage({
        chatId: targetChatId,
        sender: me,
        text: resolvedText,
        forwarded: true,
      });
    }
    setActiveChatId(targetChatId);
  };

  const handleSelectTheme = (theme: AppTheme) => {
    setThemeId(theme.id);
  };

  const toggleQuickTheme = () => {
    setThemeId(isDark ? 'porcelain-teal' : DEFAULT_THEME_ID);
  };

  const handleConfirmHideContact = async (secretNumber: string) => {
    if (!me || !hideTarget) return;
    await hideContactWithCode(
      me.uid,
      hideTarget.uid,
      hideTarget.displayName,
      secretNumber,
      Boolean(savedContacts[hideTarget.uid])
    );
    // If currently viewing the direct chat with this contact, close it cleanly so it hides immediately
    if (
      activeChat &&
      activeChat.type === 'direct' &&
      activeChat.memberIds.includes(hideTarget.uid) &&
      activeChat.memberIds.length === 2
    ) {
      setActiveChatId(null);
    }
  };

  const handleUnhideContactByUid = async (contactUid: string) => {
    if (!me) return;
    await unhideContact(me.uid, contactUid);
  };

  const handleUnhideContactUser = async (user: UserProfile) => {
    if (!me) return;
    await unhideContact(me.uid, user.uid);
  };

  if (!authReady) {
    return (
      <div className="nfl-theme-root flex h-full w-full flex-col items-center justify-center gap-3 bg-[#eef2f6] dark:bg-[#08111b]">
        <NflLogo size="lg" />
        <Loader2 className="h-5 w-5 animate-spin text-[#1d6feb]" />
      </div>
    );
  }

  if (!me || !privateInfo) {
    return (
      <div className="nfl-theme-root h-full w-full">
        <LoginScreen
          onGoogleSignIn={handleGoogleSignIn}
          onEmailAuthComplete={(meta) => {
            pendingRegMetaRef.current = meta;
            setProfileLoadError('');
          }}
          isDark={isDark}
          onToggleTheme={toggleQuickTheme}
          externalError={profileLoadError}
        />
      </div>
    );
  }

  const navItems: Array<{ id: SidebarTab; label: string; icon: typeof MessageSquare; badge?: number }> = [
    { id: 'chats', label: 'Chats', icon: MessageSquare, badge: unreadChatsCount },
    { id: 'contacts', label: 'Contacts', icon: Users, badge: onlineOthersCount },
    { id: 'status', label: 'Status', icon: CircleDashed, badge: unseenStatusCount },
    { id: 'calls', label: 'Calls', icon: Phone },
    { id: 'settings', label: 'Settings', icon: Settings },
  ];

  const tabTitle =
    tab === 'chats'
      ? 'NFL Chatter'
      : tab === 'contacts'
        ? 'Discover People'
        : tab === 'status'
          ? 'Status'
          : tab === 'calls'
            ? 'Calls'
            : 'Settings';

  return (
    <div className="nfl-theme-root flex flex-col h-full w-full overflow-hidden bg-[#eef2f6] dark:bg-[#08111b]">
      {isOffline && (
        <div className="shrink-0 bg-[#f59e0b] text-[#0f172a] px-4 py-1.5 text-center text-xs font-semibold">
          You are offline — messages will sync automatically once your connection returns.
        </div>
      )}
      <div className="flex flex-1 min-h-0 w-full overflow-hidden">
      {/* Desktop Icon Rail */}
      <aside className="hidden md:flex w-[68px] shrink-0 flex-col items-center justify-between bg-[#0f2942] dark:bg-[#091624] border-r border-white/10 py-3.5 text-white">
        <div className="flex flex-col items-center gap-3">
          <button
            type="button"
            onClick={() => setTab('chats')}
            title="NFL Chatter"
            className="cursor-pointer"
          >
            <NflLogo size="sm" />
          </button>

          <div className="h-px w-8 bg-white/15" />

          {navItems.slice(0, 4).map(({ id, label, icon: Icon, badge }) => {
            const active = tab === id;
            return (
              <button
                key={id}
                type="button"
                onClick={() => setTab(id)}
                title={label}
                aria-label={label}
                className={`relative flex h-11 w-11 items-center justify-center rounded-xl transition-colors cursor-pointer ${
                  active
                    ? 'bg-[#1d6feb] text-white'
                    : 'text-white/65 hover:bg-white/10 hover:text-white'
                }`}
              >
                <Icon className="h-5 w-5" />
                {badge !== undefined && badge > 0 && (
                  <span
                    className={`absolute -right-0.5 -top-0.5 min-w-[18px] h-[18px] px-1 flex items-center justify-center rounded-full text-[10px] font-bold font-mono-tabular ${
                      id === 'contacts'
                        ? 'bg-[#22c55e] text-[#052e16]'
                        : 'bg-[#f59e0b] text-[#0f172a]'
                    }`}
                  >
                    {badge > 9 ? '9+' : badge}
                  </span>
                )}
              </button>
            );
          })}
        </div>

        <div className="flex flex-col items-center gap-2">
          <button
            type="button"
            onClick={() => {
              setActiveChatId(null);
              setNathanAiOpen(true);
            }}
            title="Ask Nathan AI"
            aria-label="Ask Nathan AI"
            className={`flex h-11 w-11 items-center justify-center rounded-xl transition-colors cursor-pointer ${
              nathanAiOpen ? 'bg-white/15 ring-1 ring-white/30' : 'hover:bg-white/10'
            }`}
          >
            <NathanAiIcon size="sm" />
          </button>
          <button
            type="button"
            onClick={() => setInviteOpen(true)}
            title="Invite via WhatsApp, SMS, or link"
            aria-label="Invite friends"
            className="flex h-11 w-11 items-center justify-center rounded-xl text-white/70 hover:bg-white/10 hover:text-white transition-colors cursor-pointer"
          >
            <Share2 className="h-5 w-5" />
          </button>
          <button
            type="button"
            onClick={toggleQuickTheme}
            title={isDark ? 'Switch to light mode' : 'Switch to dark mode'}
            aria-label="Toggle theme"
            className="flex h-11 w-11 items-center justify-center rounded-xl text-white/70 hover:bg-white/10 hover:text-white transition-colors cursor-pointer"
          >
            {isDark ? <Sun className="h-5 w-5" /> : <Moon className="h-5 w-5" />}
          </button>
          <button
            type="button"
            onClick={() => setTab('settings')}
            title="Settings"
            aria-label="Settings"
            className={`flex h-11 w-11 items-center justify-center rounded-xl transition-colors cursor-pointer ${
              tab === 'settings'
                ? 'bg-[#1d6feb] text-white'
                : 'text-white/70 hover:bg-white/10 hover:text-white'
            }`}
          >
            <Settings className="h-5 w-5" />
          </button>
          <button
            type="button"
            onClick={() => setTab('settings')}
            aria-label="My profile"
            className="mt-1 rounded-full cursor-pointer"
          >
            <Avatar name={me.displayName} src={me.photoURL} size="sm" online />
          </button>
        </div>
      </aside>

      {/* Left Sidebar Panel */}
      <section
        className={`${
          activeChat || nathanAiOpen ? 'hidden md:flex' : 'flex'
        } relative w-full md:w-[340px] lg:w-[380px] shrink-0 flex-col bg-white dark:bg-[#0d1826] border-r border-black/8 dark:border-white/8`}
      >
        <header className="flex h-16 shrink-0 items-center justify-between px-4 border-b border-black/6 dark:border-white/6">
          <div className="flex items-center gap-2.5">
            <div className="md:hidden">
              <NflLogo size="sm" />
            </div>
            <div>
              <h1 className="text-lg font-bold tracking-tight text-[#0f172a] dark:text-white leading-none">
                {tabTitle}
              </h1>
              {tab === 'chats' && (
                <p className="mt-0.5 text-[11px] text-[#64748b] dark:text-[#94a3b8]">
                  Private Real-Time Messaging
                </p>
              )}
            </div>
          </div>

          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => setInviteOpen(true)}
              aria-label="Invite friends"
              title="Invite via WhatsApp, SMS, or link"
              className="flex h-10 w-10 items-center justify-center rounded-full text-[#475569] dark:text-[#94a3b8] hover:bg-black/5 dark:hover:bg-white/10 cursor-pointer"
            >
              <Share2 className="h-[18px] w-[18px]" />
            </button>
            {tab === 'chats' && (
              <button
                type="button"
                onClick={() => setNewChatOpen(true)}
                aria-label="New chat or group"
                title="New chat or group"
                className="flex h-10 w-10 items-center justify-center rounded-full text-[#1d6feb] dark:text-[#60a5fa] hover:bg-[#1d6feb]/10 transition-colors cursor-pointer"
              >
                <MessageSquarePlus className="h-5 w-5" />
              </button>
            )}
            <button
              type="button"
              onClick={toggleQuickTheme}
              aria-label="Toggle theme"
              className="flex md:hidden h-10 w-10 items-center justify-center rounded-full text-[#475569] dark:text-[#94a3b8] hover:bg-black/5 dark:hover:bg-white/10 cursor-pointer"
            >
              {isDark ? <Sun className="h-5 w-5" /> : <Moon className="h-5 w-5" />}
            </button>
          </div>
        </header>

        {tab === 'chats' && (
          <>
            <div className="px-3 pt-3 pb-2 space-y-2.5">
              <div className="flex items-center gap-2 rounded-xl bg-[#f1f5f9] dark:bg-[#152334] px-3 py-2">
                <Search className="h-4 w-4 text-[#64748b] shrink-0" />
                <input
                  value={chatSearch}
                  onChange={(e) => setChatSearch(e.target.value)}
                  placeholder="Search chats or secret number"
                  className="w-full bg-transparent text-sm text-[#0f172a] dark:text-white placeholder-[#64748b] focus:outline-none"
                />
                {chatSearch && (
                  <button
                    type="button"
                    onClick={() => setChatSearch('')}
                    aria-label="Clear search"
                    className="text-[#64748b] hover:text-[#0f172a] dark:hover:text-white cursor-pointer"
                  >
                    <X className="h-4 w-4" />
                  </button>
                )}
              </div>

              <div className="flex items-center gap-1 p-1 rounded-lg bg-[#f1f5f9] dark:bg-[#152334]">
                {(
                  [
                    { id: 'all', label: 'All' },
                    { id: 'groups', label: 'Groups' },
                    { id: 'archived', label: 'Archived' },
                  ] as const
                ).map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setChatFilter(item.id)}
                    className={`flex-1 rounded-md py-1.5 text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                      chatFilter === item.id
                        ? 'bg-white dark:bg-[#0d1826] text-[#0f172a] dark:text-white'
                        : 'text-[#64748b] dark:text-[#94a3b8]'
                    }`}
                  >
                    {item.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="relative flex-1 overflow-y-auto thin-scroll px-2 pb-28 md:pb-16">
              {/* Pinned Nathan AI row (like Meta AI in WhatsApp) */}
              {chatFilter === 'all' &&
                (!chatSearch.trim() ||
                  'nathan ai assistant help call'.includes(chatSearch.trim().toLowerCase())) && (
                  <div
                    className={`mb-1 flex w-full items-center gap-2 rounded-xl px-2.5 py-2 transition-colors ${
                      nathanAiOpen && !activeChatId
                        ? 'bg-[#dbeafe]/70 dark:bg-[#152334]'
                        : 'hover:bg-[#f1f5f9] dark:hover:bg-[#152334]/60'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => {
                        setActiveChatId(null);
                        setNathanAiOpen(true);
                      }}
                      className="flex min-w-0 flex-1 items-center gap-3 text-left cursor-pointer"
                    >
                      <NathanAiIcon size="lg" />
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center justify-between gap-2">
                          <span className="inline-flex items-center gap-1.5 truncate text-sm font-bold text-[#0f172a] dark:text-white">
                            Nathan AI
                            <span className="rounded bg-[#06b6d4]/15 px-1.5 py-0.5 text-[9px] font-bold text-[#0284c7] dark:text-[#38bdf8]">
                              AI
                            </span>
                          </span>
                        </div>
                        <p className="mt-0.5 truncate text-xs text-[#64748b] dark:text-[#94a3b8]">
                          Ask or call live anytime
                        </p>
                      </div>
                    </button>
                    <button
                      type="button"
                      onClick={() => setNathanCallOpen(true)}
                      title="Call Nathan AI live"
                      aria-label="Call Nathan AI live"
                      className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[#10c998]/15 text-[#0d9488] dark:text-[#2dd4bf] hover:bg-[#10c998]/25 transition-colors cursor-pointer"
                    >
                      <Phone className="h-4 w-4" />
                    </button>
                  </div>
                )}

              {/* Unlocked Hidden Contacts (only visible when exact secret number is typed) */}
              {unlockedHiddenChatEntries.length > 0 && (
                <div className="mb-2 rounded-xl border border-[#1d6feb]/30 bg-[#1d6feb]/8 p-2 space-y-1">
                  <div className="flex items-center justify-between px-1">
                    <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-[#1d6feb] dark:text-[#60a5fa]">
                      <Lock className="h-3 w-3" />
                      Hidden contact unlocked
                    </span>
                    <button
                      type="button"
                      onClick={() => setChatSearch('')}
                      className="text-[11px] font-semibold text-[#64748b] hover:text-[#0f172a] dark:hover:text-white cursor-pointer"
                    >
                      Lock again
                    </button>
                  </div>
                  {unlockedHiddenChatEntries.map(({ entry, existingChat, userProfile }) => {
                    const online = isUserActivelyOnline(userProfile);
                    return (
                      <div
                        key={entry.contactUid}
                        className="flex items-center gap-2.5 rounded-xl bg-white/85 dark:bg-[#0d1826]/90 px-2.5 py-2"
                      >
                        <button
                          type="button"
                          onClick={() =>
                            setPhotoTarget({
                              name: userProfile.displayName,
                              src: userProfile.photoURL,
                              subtitle: `@${userProfile.username || 'nfl_user'}`,
                            })
                          }
                          aria-label={`View ${userProfile.displayName} photo`}
                          className="shrink-0 rounded-full cursor-pointer"
                        >
                          <Avatar
                            name={userProfile.displayName}
                            src={userProfile.photoURL}
                            size="md"
                            online={online}
                          />
                        </button>
                        <button
                          type="button"
                          onClick={async () => {
                            setNathanAiOpen(false);
                            if (existingChat) {
                              setActiveChatId(existingChat.id);
                            } else {
                              await handleStartDirect(userProfile);
                            }
                            setChatSearch('');
                          }}
                          className="min-w-0 flex-1 text-left cursor-pointer"
                        >
                          <p className="truncate text-sm font-semibold text-[#0f172a] dark:text-white">
                            {userProfile.displayName}
                          </p>
                          <p className="truncate text-xs text-[#64748b] dark:text-[#94a3b8]">
                            {existingChat?.lastMessageText || 'Tap to open hidden chat'}
                          </p>
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleUnhideContactByUid(entry.contactUid)}
                          title="Unhide contact"
                          aria-label={`Unhide ${userProfile.displayName}`}
                          className="flex h-9 w-9 items-center justify-center rounded-lg text-[#64748b] hover:bg-black/5 dark:hover:bg-white/10 cursor-pointer"
                        >
                          <Eye className="h-4 w-4" />
                        </button>
                      </div>
                    );
                  })}
                </div>
              )}

              {filteredChats.length === 0 ? (
                unlockedHiddenChatEntries.length === 0 && (
                  <div className="flex flex-col items-center justify-center px-6 py-12 text-center">
                    <div className="flex h-12 w-12 items-center justify-center rounded-full bg-[#1d6feb]/10 text-[#1d6feb]">
                      {chatFilter === 'archived' ? (
                        <Archive className="h-5 w-5" />
                      ) : (
                        <MessageSquare className="h-5 w-5" />
                      )}
                    </div>
                    <p className="mt-3 text-sm font-semibold text-[#0f172a] dark:text-white">
                      {chatFilter === 'archived'
                        ? 'No archived chats'
                        : chatSearch
                          ? 'No matching chats'
                          : 'No conversations yet'}
                    </p>
                    {chatFilter === 'all' && !chatSearch && (
                      <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
                        <button
                          type="button"
                          onClick={() => handleStartDirect(me)}
                          className="inline-flex items-center gap-1.5 rounded-xl bg-[#1d6feb] hover:bg-[#1558c4] px-3.5 py-2 text-xs font-semibold text-white cursor-pointer"
                        >
                          <Bookmark className="h-3.5 w-3.5" />
                          Note to self
                        </button>
                        <button
                          type="button"
                          onClick={() => setInviteOpen(true)}
                          className="inline-flex items-center gap-1.5 rounded-xl bg-[#f1f5f9] dark:bg-[#152334] px-3.5 py-2 text-xs font-semibold text-[#0f172a] dark:text-white cursor-pointer"
                        >
                          <Share2 className="h-3.5 w-3.5" />
                          Invite friends
                        </button>
                      </div>
                    )}
                  </div>
                )
              ) : (
                <div className="space-y-0.5">
                  {filteredChats.map((chat) => {
                    const meta = getChatDisplayMeta(chat, myUid, usersById);
                    const flag = myChatFlags[chat.id];
                    const selected = chat.id === activeChatId;
                    const lastAt = chat.lastMessageAt?.toMillis?.() ?? 0;
                    const lastRead = flag?.lastReadAt?.toMillis?.() ?? lastAt;
                    const hasUnread =
                      !selected && chat.lastMessageSenderId !== myUid && lastAt > lastRead;
                    const online = isUserActivelyOnline(meta.otherUser);

                    return (
                      <div
                        key={chat.id}
                        className={`flex w-full items-center gap-3 rounded-xl px-2.5 py-2.5 transition-colors ${
                          selected
                            ? 'bg-[#dbeafe]/70 dark:bg-[#152334]'
                            : 'hover:bg-[#f1f5f9] dark:hover:bg-[#152334]/60'
                        }`}
                      >
                        <button
                          type="button"
                          onClick={() => {
                            if (!meta.isSelf) {
                              setPhotoTarget({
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
                            } else {
                              setNathanAiOpen(false);
                              setActiveChatId(chat.id);
                            }
                          }}
                          aria-label={meta.isSelf ? meta.title : `View ${meta.title} photo`}
                          className="shrink-0 rounded-full cursor-pointer"
                        >
                          <Avatar
                            name={meta.title}
                            src={meta.avatarURL}
                            size="lg"
                            isGroup={chat.type === 'group'}
                            isSelf={meta.isSelf}
                            online={online}
                          />
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setNathanAiOpen(false);
                            setActiveChatId(chat.id);
                          }}
                          className="min-w-0 flex-1 text-left border-b border-black/5 dark:border-white/5 pb-2.5 cursor-pointer"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <p className="truncate text-[15px] font-semibold text-[#0f172a] dark:text-white">
                              {meta.title}
                            </p>
                            <span
                              className={`shrink-0 text-[11px] font-mono-tabular ${
                                hasUnread
                                  ? 'text-[#1d6feb] dark:text-[#60a5fa] font-semibold'
                                  : 'text-[#64748b] dark:text-[#94a3b8]'
                              }`}
                            >
                              {formatChatListTime(chat.lastMessageAt?.toDate?.() || null)}
                            </span>
                          </div>
                          <div className="mt-0.5 flex items-center justify-between gap-2">
                            <p
                              className={`truncate text-[13px] ${
                                hasUnread
                                  ? 'text-[#0f172a] dark:text-white font-medium'
                                  : 'text-[#64748b] dark:text-[#94a3b8]'
                              }`}
                            >
                              {chat.lastMessageText || 'No messages yet'}
                            </p>
                            <div className="flex items-center gap-1.5 shrink-0 text-[#64748b]">
                              {flag?.muted && <VolumeX className="h-3.5 w-3.5" />}
                              {flag?.pinned && <Pin className="h-3.5 w-3.5" />}
                              {hasUnread && (
                                <span className="h-2.5 w-2.5 rounded-full bg-[#1d6feb]" />
                              )}
                            </div>
                          </div>
                        </button>
                      </div>
                    );
                  })}
                  {chats.length >= chatLimit && (
                    <button
                      type="button"
                      onClick={() => setChatLimit((n) => n + 30)}
                      className="mt-2 w-full rounded-xl bg-[#f1f5f9] dark:bg-[#152334] hover:opacity-90 py-2 text-xs font-semibold text-[#1d6feb] cursor-pointer"
                    >
                      Load more chats
                    </button>
                  )}
                </div>
              )}
            </div>
            {!activeChat && !nathanAiOpen && (
              <button
                type="button"
                onClick={() => {
                  setActiveChatId(null);
                  setNathanAiOpen(true);
                }}
                title="Ask Nathan AI"
                aria-label="Ask Nathan AI"
                className="fixed md:absolute bottom-20 md:bottom-4 right-4 z-20 flex h-12 w-12 items-center justify-center rounded-full bg-white dark:bg-[#0d1826] shadow-lg ring-1 ring-black/10 dark:ring-white/15 hover:scale-105 active:scale-95 transition-transform cursor-pointer"
              >
                <NathanAiIcon size="md" />
              </button>
            )}
          </>
        )}

        {tab === 'contacts' && (
          <div className="flex-1 overflow-hidden">
            <ContactsPanel
              me={me}
              directory={directory}
              savedContacts={savedContacts}
              blockedUsers={blockedUsers}
              onStartDirect={handleStartDirect}
              onStartCall={handleStartCallFromContacts}
              onOpenInvite={() => setInviteOpen(true)}
              onViewProfilePhoto={setPhotoTarget}
              onHideContact={setHideTarget}
              onUnhideContact={handleUnhideContactUser}
            />
          </div>
        )}

        {tab === 'status' && (
          <div className="flex-1 overflow-hidden pb-16 md:pb-0">
            <StatusPanel
              me={me}
              statuses={statuses}
              usersById={usersById}
              savedContacts={savedContacts}
              onViewProfilePhoto={setPhotoTarget}
            />
          </div>
        )}

        {tab === 'calls' && (
          <div className="flex-1 overflow-hidden pb-16 md:pb-0">
            <CallsPanel
              me={me}
              calls={calls}
              usersById={usersById}
              savedContacts={savedContacts}
              onStartCall={handleStartCall}
              onViewProfilePhoto={setPhotoTarget}
              onStartNathanVoiceCall={() => setNathanCallOpen(true)}
            />
          </div>
        )}

        {tab === 'settings' && (
          <div className="flex-1 overflow-hidden flex flex-col pb-16 md:pb-0">
            <SettingsPanel
              me={me}
              privateInfo={privateInfo}
              blockedUsers={blockedUsers}
              savedContacts={savedContacts}
              usersById={usersById}
              themeId={themeId}
              e2eeReady={e2eeReady}
              onChangeTheme={handleSelectTheme}
              onProfileUpdated={(patch) => setMe((prev) => (prev ? { ...prev, ...patch } : prev))}
              onPrivateUpdated={(patch) =>
                setPrivateInfo((prev) => (prev ? { ...prev, ...patch } : prev))
              }
              onOpenInvite={() => setInviteOpen(true)}
              onViewProfilePhoto={setPhotoTarget}
              onUnhideContact={handleUnhideContactByUid}
              onStartDirect={handleStartDirect}
              onSignOut={handleSignOut}
            />
          </div>
        )}

        {/* Mobile Bottom Tab Bar */}
        <nav className="md:hidden fixed bottom-0 left-0 right-0 z-30 grid grid-cols-5 h-16 bg-white/95 dark:bg-[#0d1826]/95 backdrop-blur-md border-t border-black/8 dark:border-white/8">
          {navItems.map(({ id, label, icon: Icon, badge }) => {
            const active = tab === id;
            return (
              <button
                key={id}
                type="button"
                onClick={() => {
                  setNathanAiOpen(false);
                  setTab(id);
                }}
                className={`relative flex flex-col items-center justify-center gap-0.5 text-[10px] font-semibold cursor-pointer ${
                  active ? 'text-[#1d6feb] dark:text-[#60a5fa]' : 'text-[#64748b] dark:text-[#94a3b8]'
                }`}
              >
                <Icon className="h-5 w-5" />
                <span>{label}</span>
                {badge !== undefined && badge > 0 && id === 'chats' && (
                  <span className="absolute right-4 top-2 h-2 w-2 rounded-full bg-[#f59e0b]" />
                )}
              </button>
            );
          })}
        </nav>
      </section>

      {/* Main Conversation Window */}
      <main
        className={`${
          activeChat || nathanAiOpen ? 'flex' : 'hidden md:flex'
        } flex-1 flex-col min-w-0 bg-[#f1f5f9] dark:bg-[#0a1420]`}
      >
        {activeChat ? (
          <ChatThread
            me={me}
            chat={activeChat}
            allChats={chats}
            directory={directory}
            messages={messages}
            members={activeMembers}
            usersById={usersById}
            savedContacts={savedContacts}
            readReceiptsEnabled={privateInfo.readReceipts}
            onBack={() => setActiveChatId(null)}
            onStartCall={handleStartCall}
            onForwardMessage={handleForwardMessage}
            onViewProfilePhoto={setPhotoTarget}
            onHideContact={setHideTarget}
            onUnhideContact={handleUnhideContactUser}
          />
        ) : !nathanAiOpen ? (
          <div className="chat-wallpaper flex h-full flex-col items-center justify-center px-8 text-center">
            <NflLogo size="lg" />
            <h2 className="mt-5 text-2xl font-bold tracking-tight text-[#0f172a] dark:text-white">
              NFL Chatter
            </h2>
            <p className="mt-2 max-w-md text-sm leading-relaxed text-[#64748b] dark:text-[#94a3b8]">
              Start a private encrypted conversation, create a group, share photos, videos, documents,
              and voice notes, or ask Nathan AI anything anytime.
            </p>
            <div className="mt-7 flex flex-wrap items-center justify-center gap-3">
              <button
                type="button"
                onClick={() => {
                  setActiveChatId(null);
                  setNathanAiOpen(true);
                }}
                className="inline-flex items-center gap-2 rounded-xl bg-gradient-to-r from-[#10c998] via-[#06b6d4] to-[#7c3aed] px-5 py-2.5 text-sm font-semibold text-white hover:opacity-95 transition-opacity cursor-pointer shadow-sm"
              >
                <NathanAiIcon size="xs" />
                Ask Nathan AI
              </button>
              <button
                type="button"
                onClick={() => {
                  setNathanCallMode('video');
                  setNathanCallOpen(true);
                }}
                className="inline-flex items-center gap-2 rounded-xl bg-[#1d6feb] hover:bg-[#1558c4] px-5 py-2.5 text-sm font-semibold text-white transition-colors cursor-pointer shadow-sm"
              >
                <Video className="h-4 w-4" />
                Video Call Nathan AI
              </button>
              <button
                type="button"
                onClick={() => {
                  setNathanCallMode('audio');
                  setNathanCallOpen(true);
                }}
                className="inline-flex items-center gap-2 rounded-xl bg-[#0d9488] hover:bg-[#0f766e] px-5 py-2.5 text-sm font-semibold text-white transition-colors cursor-pointer shadow-sm"
              >
                <Phone className="h-4 w-4" />
                Call Nathan AI
              </button>
              <button
                type="button"
                onClick={() => setNewChatOpen(true)}
                className="inline-flex items-center gap-2 rounded-xl bg-[#1d6feb] hover:bg-[#1558c4] px-5 py-2.5 text-sm font-semibold text-white transition-colors cursor-pointer"
              >
                <MessageSquarePlus className="h-4 w-4" />
                New conversation
              </button>
              <button
                type="button"
                onClick={() => setInviteOpen(true)}
                className="inline-flex items-center gap-2 rounded-xl bg-[#0f2942] dark:bg-[#152334] hover:opacity-95 px-5 py-2.5 text-sm font-semibold text-white transition-opacity cursor-pointer"
              >
                <Share2 className="h-4 w-4" />
                Invite via WhatsApp / SMS
              </button>
              <button
                type="button"
                onClick={() => handleStartDirect(me)}
                className="inline-flex items-center gap-2 rounded-xl bg-white dark:bg-[#0d1826] border border-black/10 dark:border-white/10 hover:bg-black/5 dark:hover:bg-white/5 px-5 py-2.5 text-sm font-semibold text-[#0f172a] dark:text-white transition-colors cursor-pointer"
              >
                <Bookmark className="h-4 w-4 text-[#f59e0b]" />
                Saved Messages
              </button>
              <PWAInstallButton label="Install It" />
            </div>
          </div>
        ) : null}

        <div className={nathanAiOpen && !activeChat ? 'flex h-full flex-col' : 'hidden'}>
          <NathanAiPanel
            me={me}
            onBack={() => setNathanAiOpen(false)}
            onStartVoiceCall={() => {
              setNathanCallMode('audio');
              setNathanCallOpen(true);
            }}
            onStartVideoCall={() => {
              setNathanCallMode('video');
              setNathanCallOpen(true);
            }}
            onMessageFounder={() => {
              const founder = directory.find((u) => u.isFounder) || null;
              if (founder) {
                setNathanAiOpen(false);
                void handleStartDirect(founder);
              } else {
                setNewChatOpen(true);
              }
            }}
            selectedVoice={privateInfo.nathanAiVoice}
            autoSpeak={privateInfo.nathanAiAutoSpeak === true}
            onChangeVoice={(voice) => {
              setPrivateInfo((prev) => (prev ? { ...prev, nathanAiVoice: voice } : prev));
              void updateUserPrivatePrefs(me.uid, { nathanAiVoice: voice }).catch(() => {});
            }}
            onToggleAutoSpeak={() => {
              const next = privateInfo.nathanAiAutoSpeak !== true;
              setPrivateInfo((prev) => (prev ? { ...prev, nathanAiAutoSpeak: next } : prev));
              void updateUserPrivatePrefs(me.uid, { nathanAiAutoSpeak: next }).catch(() => {});
            }}
            onReplyComplete={(replyText) => {
              const viewingNathan =
                nathanAiOpenRef.current &&
                !activeChatIdRef.current &&
                document.visibilityState === 'visible';
              if (notifPrefsRef.current.sound) {
                playNotificationChime(viewingNathan);
              }
              if (!viewingNathan) {
                const preview = replyText.replace(/\s+/g, ' ').trim().slice(0, 140) || 'New reply from Nathan AI';
                if (inAppAlertTimerRef.current) {
                  window.clearTimeout(inAppAlertTimerRef.current);
                }
                setInAppAlert({
                  id: `ai_${Date.now()}`,
                  target: 'nathan-ai',
                  title: 'Nathan AI',
                  body: preview,
                });
                inAppAlertTimerRef.current = window.setTimeout(() => {
                  setInAppAlert(null);
                }, 5500);

                if (
                  notifPrefsRef.current.browser &&
                  typeof Notification !== 'undefined' &&
                  Notification.permission === 'granted'
                ) {
                  const n = new Notification('Nathan AI', {
                    body: preview,
                    silent: false,
                  });
                  n.onclick = () => {
                    window.focus();
                    setActiveChatId(null);
                    setNathanAiOpen(true);
                    n.close();
                  };
                }
              }
            }}
          />
        </div>
      </main>

      {newChatOpen && (
        <NewChatModal
          me={me}
          directory={directory}
          savedContacts={savedContacts}
          onClose={() => setNewChatOpen(false)}
          onStartDirect={handleStartDirect}
          onCreateGroup={handleCreateGroup}
        />
      )}

      {inviteOpen && (
        <InviteModal
          senderName={me.displayName}
          referralCode={me.usernameLower || me.uid.slice(0, 8)}
          onClose={() => setInviteOpen(false)}
        />
      )}

      {onboardingOpen && (
        <OnboardingModal
          me={me}
          founder={directory.find((u) => u.isFounder) || null}
          onClose={() => setOnboardingOpen(false)}
          onGoDiscover={() => setTab('contacts')}
          onGoSettings={() => setTab('settings')}
          onOpenInvite={() => setInviteOpen(true)}
          onMessageFounder={(founder) => handleStartDirect(founder)}
        />
      )}

      {activeCall && (
        <CallModal
          key={`${activeCall.callId || 'out'}-${activeCall.direction}-${callAttempt}`}
          me={me}
          callState={activeCall}
          soundEnabled={privateInfo?.soundNotifications ?? true}
          onClose={() => setActiveCall(null)}
          onRetry={() => {
            setCallAttempt((n) => n + 1);
            setActiveCall({
              callId: null,
              chatId: activeCall.chatId,
              mode: activeCall.mode,
              direction: 'outgoing',
              peer: activeCall.peer,
            });
          }}
        />
      )}

      {nathanCallOpen && (
        <NathanAiCallModal
          me={me}
          voice={privateInfo.nathanAiVoice}
          initialMode={nathanCallMode}
          onClose={() => setNathanCallOpen(false)}
        />
      )}

      <ProfilePhotoViewerModal target={photoTarget} onClose={() => setPhotoTarget(null)} />

      {hideTarget && (
        <HideContactModal
          user={hideTarget}
          onConfirm={handleConfirmHideContact}
          onClose={() => setHideTarget(null)}
        />
      )}

      {inAppAlert && (
        <div className="fixed top-3 left-1/2 -translate-x-1/2 z-[120] w-[calc(100%-1.5rem)] max-w-md">
          <div className="flex items-center gap-3 rounded-2xl border border-[#1d6feb]/30 bg-white/95 dark:bg-[#0d1826]/95 backdrop-blur-md px-3.5 py-3 shadow-2xl">
            <button
              type="button"
              onClick={() => {
                const alert = inAppAlert;
                setInAppAlert(null);
                if (alert.target === 'nathan-ai') {
                  setActiveChatId(null);
                  setNathanAiOpen(true);
                } else if (alert.chatId) {
                  setTab('chats');
                  setNathanAiOpen(false);
                  setActiveChatId(alert.chatId);
                }
              }}
              className="flex flex-1 items-center gap-3 min-w-0 text-left cursor-pointer"
            >
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#1d6feb] text-white">
                <Bell className="h-5 w-5" />
              </div>
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-bold text-[#0f172a] dark:text-white">
                  {inAppAlert.title}
                </p>
                <p className="truncate text-xs text-[#475569] dark:text-[#94a3b8]">
                  {inAppAlert.body}
                </p>
              </div>
            </button>
            <button
              type="button"
              aria-label="Close message alert"
              onClick={() => setInAppAlert(null)}
              className="rounded-lg p-1.5 text-[#64748b] hover:bg-black/5 dark:hover:bg-white/10 cursor-pointer"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>
      )}
      </div>
    </div>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <NflApp />
    </ErrorBoundary>
  );
}
