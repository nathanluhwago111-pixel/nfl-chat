import {
  arrayRemove,
  arrayUnion,
  deleteDoc,
  doc,
  getDoc,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  writeBatch,
} from 'firebase/firestore';
import { getDownloadURL, ref, uploadBytes } from 'firebase/storage';
import type { User } from 'firebase/auth';
import { db, handleFirestoreError, isFirestoreQuotaExceeded, OperationType, storage } from './firebase';
import {
  compressAvatarToDataUrl,
  directChatId,
  fileToDataUrl,
  hashSecretCode,
  makeSafeId,
  safeAvatarUrl,
  safeExternalUrl,
  sanitizeUsername,
} from './media';
import { sendBackgroundPushNotification } from './pushClient';
import type {
  ChatDoc,
  LastMessageType,
  MessageDoc,
  ThemeMode,
  UserPrivateInfo,
  UserProfile,
} from './types';

// ─── User Profile, Presence & Private Preferences ───────────────────────────

export const FOUNDER_EMAIL = 'nathanluhwago111@gmail.com';

export async function ensureUserProfile(
  user: User,
  registrationMeta?: { fullName?: string; username?: string; phone?: string }
): Promise<{
  profile: UserProfile;
  privateInfo: UserPrivateInfo;
  isNewUser: boolean;
}> {
  const isSyntheticPhoneEmail = Boolean(
    user.email && user.email.toLowerCase().endsWith('@phone.nflchatter.app')
  );
  const realAuthEmail = !isSyntheticPhoneEmail && user.email ? user.email.slice(0, 254) : '';
  const emailHandle = realAuthEmail ? realAuthEmail.split('@')[0] : '';
  const isFounderAuth =
    Boolean(user.emailVerified) &&
    realAuthEmail.toLowerCase() === FOUNDER_EMAIL;
  let isNewUser = false;
  const userRef = doc(db, 'users', user.uid);
  const privRef = doc(db, 'users', user.uid, 'private', 'info');

  let userSnap: Awaited<ReturnType<typeof getDoc>> | null = null;
  let privSnap: Awaited<ReturnType<typeof getDoc>> | null = null;
  let quotaHit = false;

  try {
    const fetchPromise = Promise.all([
      getDoc(userRef),
      getDoc(privRef),
    ]);
    const timeoutPromise = new Promise<never>((_, reject) =>
      window.setTimeout(() => reject(new Error('Firestore timeout')), 3500)
    );
    const res = await Promise.race([fetchPromise, timeoutPromise]);
    userSnap = res[0];
    privSnap = res[1];
  } catch (err) {
    quotaHit = true;
    try {
      window.localStorage.setItem('nfl_quota_fallback', '1');
    } catch {
      // Ignore
    }
  }

  if (quotaHit) {
    const localKey = `nfl_local_profile_${user.uid}`;
    let profile: UserProfile;
    let priv: UserPrivateInfo;
    try {
      const raw = window.localStorage.getItem(localKey);
      if (raw) {
        const parsed = JSON.parse(raw) as { profile: UserProfile; priv: UserPrivateInfo };
        return { profile: parsed.profile, privateInfo: parsed.priv, isNewUser: false };
      }
    } catch {
      // Ignore
    }

    const phone = (registrationMeta?.phone || user.phoneNumber || '').trim().slice(0, 24);
    const displayName = (
      registrationMeta?.fullName ||
      user.displayName ||
      emailHandle ||
      'NFL Chatter User'
    ).trim().slice(0, 60);
    const username = sanitizeUsername(registrationMeta?.username || emailHandle || displayName) || `user_${user.uid.slice(0, 6)}`;
    const photoURL = safeAvatarUrl(user.photoURL || '');

    profile = {
      uid: user.uid,
      displayName,
      displayNameLower: displayName.toLowerCase(),
      username,
      usernameLower: username.toLowerCase(),
      phone,
      showPhone: false,
      showLastSeen: true,
      photoURL,
      about: 'Using NFL Chatter (Offline Quota Mode).',
      discoverable: true,
      isOnline: true,
      sessionActive: true,
      lastHeartbeatAt: Timestamp.now(),
      lastSeen: Timestamp.now(),
      publicKeyJwk: '',
      ...(isFounderAuth ? { isFounder: true } : {}),
      createdAt: Timestamp.now(),
      updatedAt: Timestamp.now(),
    };

    priv = {
      uid: user.uid,
      email: realAuthEmail,
      phone,
      theme: 'dark',
      readReceipts: true,
      soundNotifications: true,
      browserNotifications: false,
      updatedAt: Timestamp.now(),
    };

    try {
      window.localStorage.setItem(localKey, JSON.stringify({ profile, priv }));
    } catch {
      // Ignore
    }

    return { profile, privateInfo: priv, isNewUser: true };
  }

  if (!userSnap || !privSnap) {
    throw new Error('Failed to load user profile documents.');
  }

  const ensurePublicProfile = async (): Promise<UserProfile> => {
    try {
      if (userSnap.exists()) {
        const existing = userSnap.data() as Partial<UserProfile>;
        if (
          existing.username === undefined ||
          existing.sessionActive === undefined ||
          existing.lastHeartbeatAt === undefined ||
          existing.showPhone === undefined ||
          existing.showLastSeen === undefined ||
          existing.publicKeyJwk === undefined
        ) {
          const displayName = (
            existing.displayName ||
            user.displayName ||
            'NFL Chatter User'
          )
            .trim()
            .slice(0, 60);
          const fallbackUsername =
            sanitizeUsername(existing.username || emailHandle || displayName) ||
            `user_${user.uid.slice(0, 6)}`;
          const migrated: Record<string, unknown> = {
            uid: user.uid,
            displayName,
            displayNameLower: displayName.toLowerCase(),
            username: fallbackUsername,
            usernameLower: fallbackUsername.toLowerCase(),
            phone: (existing.phone || '').slice(0, 24),
            showPhone: existing.showPhone ?? false,
            showLastSeen: existing.showLastSeen ?? true,
            photoURL: safeAvatarUrl(existing.photoURL || user.photoURL || ''),
            about: (existing.about || 'Hey there! I am using NFL Chatter.').slice(0, 160),
            discoverable: existing.discoverable ?? true,
            isOnline: true,
            sessionActive: true,
            lastHeartbeatAt: serverTimestamp(),
            lastSeen: serverTimestamp(),
            publicKeyJwk: (existing.publicKeyJwk || '').slice(0, 1000),
            createdAt: existing.createdAt || serverTimestamp(),
            updatedAt: serverTimestamp(),
          };
          await setDoc(userRef, migrated);
          return {
            ...(migrated as unknown as UserProfile),
            lastHeartbeatAt: Timestamp.now(),
            lastSeen: Timestamp.now(),
            createdAt: (existing.createdAt as Timestamp) || Timestamp.now(),
            updatedAt: Timestamp.now(),
          };
        }

        const updatePayload: Record<string, unknown> = {
          isOnline: true,
          sessionActive: true,
          lastHeartbeatAt: serverTimestamp(),
          lastSeen: serverTimestamp(),
          updatedAt: serverTimestamp(),
        };
        let nextIsFounder = Boolean(existing.isFounder);
        if (isFounderAuth && !existing.isFounder) {
          updatePayload.isFounder = true;
          updatePayload.discoverable = true;
          nextIsFounder = true;
        }
        await updateDoc(userRef, updatePayload);
        return {
          ...(existing as UserProfile),
          isFounder: nextIsFounder,
          discoverable: isFounderAuth ? true : Boolean(existing.discoverable),
          isOnline: true,
          sessionActive: true,
          lastHeartbeatAt: Timestamp.now(),
          lastSeen: Timestamp.now(),
        };
      }

      isNewUser = true;
      const phone = (registrationMeta?.phone || user.phoneNumber || '').trim().slice(0, 24);
      const phoneDigits = phone.replace(/\D/g, '');
      const phoneSuffix = phoneDigits.slice(-4);
      const displayName = (
        registrationMeta?.fullName ||
        user.displayName ||
        emailHandle ||
        (phoneSuffix ? `User ${phoneSuffix}` : 'NFL Chatter User')
      )
        .trim()
        .slice(0, 60);
      const rawUsername =
        registrationMeta?.username ||
        emailHandle ||
        registrationMeta?.fullName ||
        user.displayName ||
        (phoneSuffix ? `user_${phoneSuffix}_${user.uid.slice(0, 4)}` : `user_${user.uid.slice(0, 6)}`);
      const username = sanitizeUsername(rawUsername) || `user_${user.uid.slice(0, 6)}`;
      const photoURL = safeAvatarUrl(user.photoURL || '');

      const payload = {
        uid: user.uid,
        displayName,
        displayNameLower: displayName.toLowerCase(),
        username,
        usernameLower: username.toLowerCase(),
        phone,
        showPhone: false,
        showLastSeen: true,
        photoURL,
        about: 'Available on NFL Chatter.',
        discoverable: true,
        isOnline: true,
        sessionActive: true,
        lastHeartbeatAt: serverTimestamp(),
        lastSeen: serverTimestamp(),
        publicKeyJwk: '',
        ...(isFounderAuth ? { isFounder: true } : {}),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };
      await setDoc(userRef, payload);
      return {
        ...payload,
        lastHeartbeatAt: Timestamp.now(),
        lastSeen: Timestamp.now(),
        createdAt: Timestamp.now(),
        updatedAt: Timestamp.now(),
      };
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, `users/${user.uid}`);
    }
  };

  const ensurePrivateDoc = async (): Promise<UserPrivateInfo> => {
    try {
      if (privSnap.exists()) {
        const existingPriv = privSnap.data() as Partial<UserPrivateInfo>;
        if (
          existingPriv.soundNotifications === undefined ||
          existingPriv.browserNotifications === undefined ||
          existingPriv.phone === undefined
        ) {
          const migratedPriv = {
            uid: user.uid,
            email: (existingPriv.email || realAuthEmail).slice(0, 254),
            phone: (existingPriv.phone || registrationMeta?.phone || user.phoneNumber || '').slice(0, 24),
            theme: (existingPriv.theme || 'dark') as ThemeMode,
            readReceipts: existingPriv.readReceipts ?? true,
            soundNotifications: existingPriv.soundNotifications ?? true,
            browserNotifications: existingPriv.browserNotifications ?? false,
            updatedAt: serverTimestamp(),
          };
          await setDoc(privRef, migratedPriv);
          return { ...migratedPriv, updatedAt: Timestamp.now() };
        }
        return existingPriv as UserPrivateInfo;
      }

      const privPayload = {
        uid: user.uid,
        email: realAuthEmail,
        phone: (registrationMeta?.phone || user.phoneNumber || '').trim().slice(0, 24),
        theme: 'dark' as ThemeMode,
        readReceipts: true,
        soundNotifications: true,
        browserNotifications: false,
        updatedAt: serverTimestamp(),
      };
      await setDoc(privRef, privPayload);
      return { ...privPayload, updatedAt: Timestamp.now() };
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, `users/${user.uid}/private/info`);
    }
  };

  const [profile, privateInfo] = await Promise.all([
    ensurePublicProfile(),
    ensurePrivateDoc(),
  ]);

  return { profile, privateInfo, isNewUser };
}

export async function sendPresenceHeartbeat(
  uid: string,
  isOnline: boolean,
  sessionActive: boolean
): Promise<void> {
  try {
    await updateDoc(doc(db, 'users', uid), {
      isOnline,
      sessionActive,
      lastHeartbeatAt: serverTimestamp(),
      lastSeen: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch {
    // Non-fatal if user signed out mid-flight
  }
}

export async function markUserLoggedOut(uid: string): Promise<void> {
  try {
    await updateDoc(doc(db, 'users', uid), {
      isOnline: false,
      sessionActive: false,
      lastSeen: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    console.warn('Logout presence update skipped:', err);
  }
}

export async function saveUserPublicKey(uid: string, publicKeyJwk: string): Promise<void> {
  try {
    await updateDoc(doc(db, 'users', uid), {
      publicKeyJwk: publicKeyJwk.slice(0, 1000),
      updatedAt: serverTimestamp(),
    });
  } catch {
    // Non-fatal key publish failure
  }
}

export async function updateUserProfileDetails(
  uid: string,
  patch: {
    displayName: string;
    username: string;
    phone: string;
    showPhone: boolean;
    showLastSeen: boolean;
    about: string;
    photoURL: string;
    discoverable: boolean;
  }
): Promise<void> {
  const cleanName = patch.displayName.trim().slice(0, 60);
  if (!cleanName) throw new Error('Full name cannot be empty.');
  const cleanUsername = sanitizeUsername(patch.username) || sanitizeUsername(cleanName) || 'nfl_user';
  const cleanPhone = patch.phone.trim().slice(0, 24);
  const path = `users/${uid}`;
  try {
    await updateDoc(doc(db, 'users', uid), {
      displayName: cleanName,
      displayNameLower: cleanName.toLowerCase(),
      username: cleanUsername,
      usernameLower: cleanUsername.toLowerCase(),
      phone: patch.showPhone ? cleanPhone : '',
      showPhone: patch.showPhone,
      showLastSeen: patch.showLastSeen,
      about: patch.about.trim().slice(0, 160),
      photoURL: safeAvatarUrl(patch.photoURL),
      discoverable: patch.discoverable,
      updatedAt: serverTimestamp(),
    });
    await updateDoc(doc(db, 'users', uid, 'private', 'info'), {
      phone: cleanPhone,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function updateUserPhotoURL(uid: string, rawPhotoURL: string): Promise<string> {
  const cleanPhotoURL = safeAvatarUrl(rawPhotoURL);
  const path = `users/${uid}`;
  try {
    await updateDoc(doc(db, 'users', uid), {
      photoURL: cleanPhotoURL,
      updatedAt: serverTimestamp(),
    });
    return cleanPhotoURL;
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function uploadProfileAvatar(uid: string, file: File): Promise<string> {
  const { dataUrl, blob } = await compressAvatarToDataUrl(file);
  let nextPhotoURL = dataUrl;

  // Prefer Firebase Storage URL when available so presence heartbeats stay compact;
  // gracefully fall back to the compressed square JPEG data URL so uploads always work.
  try {
    const avatarRef = ref(storage, `avatars/${uid}/${makeSafeId('av')}.jpg`);
    await uploadBytes(avatarRef, blob, { contentType: 'image/jpeg' });
    const storageUrl = await getDownloadURL(avatarRef);
    if (safeAvatarUrl(storageUrl)) {
      nextPhotoURL = storageUrl;
    }
  } catch {
    // Fall back to compressed inline JPEG data URL
  }

  return updateUserPhotoURL(uid, nextPhotoURL);
}

export async function updateUserPrivatePrefs(
  uid: string,
  updates: Partial<{
    theme: ThemeMode;
    readReceipts: boolean;
    soundNotifications: boolean;
    browserNotifications: boolean;
    nathanAiVoice: string;
    nathanAiAutoSpeak: boolean;
  }>
): Promise<void> {
  const path = `users/${uid}/private/info`;
  try {
    await updateDoc(doc(db, 'users', uid, 'private', 'info'), {
      ...updates,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

// ─── Contacts ───────────────────────────────────────────────────────────────

export async function addContact(myUid: string, contactUid: string, nickname = ''): Promise<void> {
  const path = `users/${myUid}/contacts/${contactUid}`;
  try {
    await setDoc(doc(db, 'users', myUid, 'contacts', contactUid), {
      contactUid,
      nickname: nickname.trim().slice(0, 60),
      hidden: false,
      secretHash: '',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function hideContactWithCode(
  myUid: string,
  contactUid: string,
  nickname: string,
  rawSecretCode: string,
  alreadyExists: boolean
): Promise<void> {
  const secretHash = hashSecretCode(myUid, rawSecretCode);
  if (!secretHash) {
    throw new Error('Enter a secret number with at least 3 digits or characters.');
  }
  const path = `users/${myUid}/contacts/${contactUid}`;
  const cleanNickname = nickname.trim().slice(0, 60);
  try {
    if (alreadyExists) {
      await updateDoc(doc(db, 'users', myUid, 'contacts', contactUid), {
        nickname: cleanNickname,
        hidden: true,
        secretHash,
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(doc(db, 'users', myUid, 'contacts', contactUid), {
        contactUid,
        nickname: cleanNickname,
        hidden: true,
        secretHash,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function unhideContact(myUid: string, contactUid: string): Promise<void> {
  const path = `users/${myUid}/contacts/${contactUid}`;
  try {
    await updateDoc(doc(db, 'users', myUid, 'contacts', contactUid), {
      hidden: false,
      secretHash: '',
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function removeContact(myUid: string, contactUid: string): Promise<void> {
  const path = `users/${myUid}/contacts/${contactUid}`;
  try {
    await deleteDoc(doc(db, 'users', myUid, 'contacts', contactUid));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

// ─── Blocking, Safety Reporting & Referral Tracking ─────────────────────────

export async function blockUser(
  myUid: string,
  blockedUid: string,
  displayName: string
): Promise<void> {
  if (myUid === blockedUid) return;
  const path = `users/${myUid}/blocked/${blockedUid}`;
  try {
    await setDoc(doc(db, 'users', myUid, 'blocked', blockedUid), {
      blockedUid,
      displayName: displayName.trim().slice(0, 60),
      createdAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function unblockUser(myUid: string, blockedUid: string): Promise<void> {
  const path = `users/${myUid}/blocked/${blockedUid}`;
  try {
    await deleteDoc(doc(db, 'users', myUid, 'blocked', blockedUid));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

export async function submitUserReport(
  reporterId: string,
  reportedUid: string,
  reason: 'spam' | 'harassment' | 'impersonation' | 'inappropriate' | 'other',
  details: string
): Promise<void> {
  if (reporterId === reportedUid) return;
  const reportId = makeSafeId('rep');
  try {
    await setDoc(doc(db, 'reports', reportId), {
      id: reportId,
      reporterId,
      reportedUid,
      reason,
      details: details.trim().slice(0, 500),
      createdAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `reports/${reportId}`);
  }
}

export async function recordReferral(
  referredUid: string,
  referredName: string,
  referrerCode: string
): Promise<void> {
  const cleanCode = referrerCode.trim().toLowerCase().replace(/[^a-z0-9._-]/g, '').slice(0, 64);
  if (!cleanCode) return;
  try {
    await setDoc(doc(db, 'referrals', referredUid), {
      referrerCode: cleanCode,
      referredUid,
      referredName: referredName.trim().slice(0, 60) || 'New Member',
      createdAt: serverTimestamp(),
    });
  } catch {
    // Non-fatal if referral already recorded
  }
}

// ─── Conversations (Direct, Self, Group + Admin Management) ─────────────────

export async function getOrCreateDirectChat(
  myProfile: UserProfile,
  otherUser: UserProfile
): Promise<string> {
  const chatId = directChatId(myProfile.uid, otherUser.uid);
  const chatRef = doc(db, 'chats', chatId);
  try {
    const existing = await getDoc(chatRef);
    if (existing.exists()) {
      return chatId;
    }

    const isSelf = myProfile.uid === otherUser.uid;
    const memberIds = isSelf ? [myProfile.uid] : [myProfile.uid, otherUser.uid].sort();
    const adminIds = memberIds;

    const batch = writeBatch(db);
    batch.set(chatRef, {
      id: chatId,
      type: 'direct',
      name: isSelf ? 'Saved Messages' : '',
      description: isSelf ? 'Personal notes, voice memos, and saved files' : '',
      avatarURL: '',
      createdBy: myProfile.uid,
      memberIds,
      adminIds,
      lastMessageText: isSelf ? 'Your private space for notes and files' : 'Say hello',
      lastMessageType: 'system',
      lastMessageSenderId: myProfile.uid,
      lastMessageAt: serverTimestamp(),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    for (const memberId of memberIds) {
      batch.set(doc(db, 'chats', chatId, 'members', memberId), {
        uid: memberId,
        role: 'admin',
        typing: false,
        typingAt: serverTimestamp(),
        lastReadAt: serverTimestamp(),
        pinned: isSelf,
        muted: false,
        archived: false,
        joinedAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }

    await batch.commit();
    return chatId;
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `chats/${chatId}`);
  }
}

export async function createGroupChat(
  creator: UserProfile,
  name: string,
  description: string,
  selectedMemberUids: string[],
  avatarURL = ''
): Promise<string> {
  const cleanName = name.trim().slice(0, 80);
  if (!cleanName) throw new Error('Group name is required.');
  const uniqueMembers = Array.from(new Set([creator.uid, ...selectedMemberUids])).slice(0, 20);
  const chatId = makeSafeId('grp');

  try {
    const batch = writeBatch(db);
    batch.set(doc(db, 'chats', chatId), {
      id: chatId,
      type: 'group',
      name: cleanName,
      description: description.trim().slice(0, 240),
      avatarURL: safeExternalUrl(avatarURL).slice(0, 1500),
      createdBy: creator.uid,
      memberIds: uniqueMembers,
      adminIds: [creator.uid],
      lastMessageText: `${creator.displayName} created "${cleanName}"`,
      lastMessageType: 'system',
      lastMessageSenderId: creator.uid,
      lastMessageAt: serverTimestamp(),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    for (const uid of uniqueMembers) {
      batch.set(doc(db, 'chats', chatId, 'members', uid), {
        uid,
        role: uid === creator.uid ? 'admin' : 'member',
        typing: false,
        typingAt: serverTimestamp(),
        lastReadAt: serverTimestamp(),
        pinned: false,
        muted: false,
        archived: false,
        joinedAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }

    await batch.commit();
    await sendSystemMessage(chatId, creator, `${creator.displayName} created group "${cleanName}"`);
    return chatId;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `chats/${chatId}`);
  }
}

export async function updateGroupDetails(
  chatId: string,
  name: string,
  description: string,
  avatarURL?: string
): Promise<void> {
  const cleanName = name.trim().slice(0, 80);
  if (!cleanName) throw new Error('Group name cannot be empty.');
  const payload: Record<string, unknown> = {
    name: cleanName,
    description: description.trim().slice(0, 240),
    updatedAt: serverTimestamp(),
  };
  if (avatarURL !== undefined) {
    payload.avatarURL = safeExternalUrl(avatarURL).slice(0, 1500);
  }
  try {
    await updateDoc(doc(db, 'chats', chatId), payload);
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `chats/${chatId}`);
  }
}

export async function addGroupMember(
  chatId: string,
  actor: UserProfile,
  newUser: UserProfile,
  currentMemberIds: string[]
): Promise<void> {
  if (currentMemberIds.includes(newUser.uid)) return;
  if (currentMemberIds.length >= 20) throw new Error('Groups support up to 20 members.');
  try {
    const batch = writeBatch(db);
    batch.update(doc(db, 'chats', chatId), {
      memberIds: arrayUnion(newUser.uid),
      updatedAt: serverTimestamp(),
    });
    batch.set(doc(db, 'chats', chatId, 'members', newUser.uid), {
      uid: newUser.uid,
      role: 'member',
      typing: false,
      typingAt: serverTimestamp(),
      lastReadAt: serverTimestamp(),
      pinned: false,
      muted: false,
      archived: false,
      joinedAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    await batch.commit();
    await sendSystemMessage(chatId, actor, `${actor.displayName} added ${newUser.displayName}`);
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `chats/${chatId}`);
  }
}

export async function removeGroupMember(
  chatId: string,
  actor: UserProfile,
  targetUid: string,
  targetName: string,
  currentAdminIds: string[]
): Promise<void> {
  try {
    const nextAdmins = currentAdminIds.filter((id) => id !== targetUid);
    const batch = writeBatch(db);
    batch.update(doc(db, 'chats', chatId), {
      memberIds: arrayRemove(targetUid),
      ...(nextAdmins.length > 0 ? { adminIds: nextAdmins } : {}),
      updatedAt: serverTimestamp(),
    });
    batch.delete(doc(db, 'chats', chatId, 'members', targetUid));
    await batch.commit();
    await sendSystemMessage(chatId, actor, `${actor.displayName} removed ${targetName}`);
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `chats/${chatId}`);
  }
}

export async function toggleGroupAdminRole(
  chatId: string,
  targetUid: string,
  makeAdmin: boolean,
  currentAdminIds: string[]
): Promise<void> {
  const nextAdmins = makeAdmin
    ? Array.from(new Set([...currentAdminIds, targetUid])).slice(0, 10)
    : currentAdminIds.filter((id) => id !== targetUid);
  if (nextAdmins.length === 0) throw new Error('A group must have at least one administrator.');
  try {
    const batch = writeBatch(db);
    batch.update(doc(db, 'chats', chatId), {
      adminIds: nextAdmins,
      updatedAt: serverTimestamp(),
    });
    batch.update(doc(db, 'chats', chatId, 'members', targetUid), {
      role: makeAdmin ? 'admin' : 'member',
      updatedAt: serverTimestamp(),
    });
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `chats/${chatId}`);
  }
}

export async function leaveGroup(
  chatId: string,
  me: UserProfile,
  currentAdminIds: string[]
): Promise<void> {
  try {
    const remainingAdmins = currentAdminIds.filter((id) => id !== me.uid);
    const batch = writeBatch(db);
    batch.update(doc(db, 'chats', chatId), {
      memberIds: arrayRemove(me.uid),
      ...(remainingAdmins.length > 0 ? { adminIds: remainingAdmins } : {}),
      updatedAt: serverTimestamp(),
    });
    batch.delete(doc(db, 'chats', chatId, 'members', me.uid));
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `chats/${chatId}`);
  }
}

export async function updateChatMemberFlag(
  chatId: string,
  uid: string,
  patch: Partial<{ pinned: boolean; muted: boolean; archived: boolean }>
): Promise<void> {
  const path = `chats/${chatId}/members/${uid}`;
  try {
    await updateDoc(doc(db, 'chats', chatId, 'members', uid), {
      ...patch,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function setTypingStatus(chatId: string, uid: string, typing: boolean): Promise<void> {
  try {
    await updateDoc(doc(db, 'chats', chatId, 'members', uid), {
      typing,
      typingAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch {
    // Ephemeral
  }
}

export async function markChatRead(chatId: string, uid: string): Promise<void> {
  try {
    await updateDoc(doc(db, 'chats', chatId, 'members', uid), {
      lastReadAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch {
    // Non-critical
  }
}

// ─── Messages & Multi-Format Media (Image, Video, Document, Voice) ──────────

function baseMessageFields(opts: {
  id: string;
  chatId: string;
  sender: UserProfile;
  type: MessageDoc['type'];
  text: string;
  encrypted?: boolean;
  iv?: string;
  mediaId?: string;
  mediaMime?: string;
  mediaDurationSec?: number;
  mediaUrl?: string;
  fileName?: string;
  fileSize?: number;
  replyTo?: MessageDoc | null;
  forwarded?: boolean;
  viewOnce?: boolean;
}) {
  return {
    id: opts.id,
    chatId: opts.chatId,
    senderId: opts.sender.uid,
    senderName: opts.sender.displayName.slice(0, 60),
    type: opts.type,
    text: opts.text.slice(0, 6000),
    encrypted: Boolean(opts.encrypted),
    iv: (opts.iv || '').slice(0, 64),
    mediaId: (opts.mediaId || '').slice(0, 128),
    mediaMime: (opts.mediaMime || '').slice(0, 128),
    mediaDurationSec: Math.min(600, Math.max(0, Math.round(opts.mediaDurationSec || 0))),
    mediaUrl: (opts.mediaUrl || '').slice(0, 1500),
    fileName: (opts.fileName || '').slice(0, 180),
    fileSize: Math.min(50000000, Math.max(0, Math.round(opts.fileSize || 0))),
    replyToId: opts.replyTo ? opts.replyTo.id.slice(0, 128) : '',
    replyToText: opts.replyTo
      ? opts.replyTo.viewOnce
        ? 'View once message'
        : (
            opts.replyTo.encrypted
              ? 'Encrypted message'
              : opts.replyTo.text || opts.replyTo.fileName || opts.replyTo.type
          ).slice(0, 160)
      : '',
    replyToSender: opts.replyTo ? opts.replyTo.senderName.slice(0, 60) : '',
    forwarded: Boolean(opts.forwarded),
    starredBy: [],
    reactions: {},
    deletedForEveryone: false,
    edited: false,
    viewOnce: Boolean(opts.viewOnce),
    viewedBy: [],
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
}

async function bumpChatLastMessage(
  chatId: string,
  text: string,
  type: LastMessageType,
  senderId: string,
  senderName?: string
): Promise<void> {
  await updateDoc(doc(db, 'chats', chatId), {
    lastMessageText: text.slice(0, 240),
    lastMessageType: type,
    lastMessageSenderId: senderId,
    lastMessageAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  void (async () => {
    try {
      const chatSnap = await getDoc(doc(db, 'chats', chatId));
      if (!chatSnap.exists()) return;
      const chatData = chatSnap.data() as {
        type?: string;
        name?: string;
        memberIds?: string[];
      };
      const members = Array.isArray(chatData.memberIds) ? chatData.memberIds : [];
      const recipientUids = members.filter((id) => id && id !== senderId);
      if (recipientUids.length === 0) return;

      const title =
        chatData.type === 'group'
          ? `${senderName || 'Someone'} • ${chatData.name || 'NFL Chatter'}`
          : senderName || 'New message on NFL Chatter';

      sendBackgroundPushNotification({
        kind: 'message',
        chatId,
        title,
        body: text.slice(0, 240) || 'Sent you a message.',
        recipientUids,
      });
    } catch {
      // Non-blocking background push
    }
  })();
}

export async function sendSystemMessage(
  chatId: string,
  sender: UserProfile,
  text: string
): Promise<void> {
  const msgId = makeSafeId('sys');
  try {
    await setDoc(
      doc(db, 'chats', chatId, 'messages', msgId),
      baseMessageFields({ id: msgId, chatId, sender, type: 'system', text })
    );
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `chats/${chatId}/messages/${msgId}`);
  }
}

export async function sendTextMessage(opts: {
  chatId: string;
  sender: UserProfile;
  text: string;
  encrypted?: boolean;
  iv?: string;
  replyTo?: MessageDoc | null;
  forwarded?: boolean;
  viewOnce?: boolean;
}): Promise<string> {
  const cleanText = opts.text.trim().slice(0, 6000);
  if (!cleanText) throw new Error('Cannot send an empty message.');
  const msgId = makeSafeId('msg');
  try {
    await setDoc(
      doc(db, 'chats', opts.chatId, 'messages', msgId),
      baseMessageFields({
        id: msgId,
        chatId: opts.chatId,
        sender: opts.sender,
        type: 'text',
        text: cleanText,
        encrypted: opts.encrypted,
        iv: opts.iv,
        replyTo: opts.replyTo,
        forwarded: opts.forwarded,
        viewOnce: opts.viewOnce,
      })
    );
    await bumpChatLastMessage(
      opts.chatId,
      opts.viewOnce
        ? 'View once message'
        : opts.encrypted
          ? 'Encrypted message'
          : cleanText,
      'text',
      opts.sender.uid,
      opts.sender.displayName
    );
    return msgId;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `chats/${opts.chatId}/messages/${msgId}`);
  }
}

export async function sendImageMessage(opts: {
  chatId: string;
  sender: UserProfile;
  caption: string;
  dataUrl?: string;
  externalUrl?: string;
  mimeType: string;
  fileName?: string;
  fileSize?: number;
  replyTo?: MessageDoc | null;
  forwarded?: boolean;
  viewOnce?: boolean;
}): Promise<string> {
  const msgId = makeSafeId('img');
  let mediaId = '';
  let mediaUrl = '';

  if (opts.dataUrl) {
    mediaId = makeSafeId('med');
    try {
      await setDoc(doc(db, 'chats', opts.chatId, 'media', mediaId), {
        id: mediaId,
        chatId: opts.chatId,
        senderId: opts.sender.uid,
        mimeType: opts.mimeType.slice(0, 128),
        fileName: (opts.fileName || 'photo.jpg').slice(0, 180),
        dataUrl: opts.dataUrl,
        durationSec: 0,
        createdAt: serverTimestamp(),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, `chats/${opts.chatId}/media/${mediaId}`);
    }
  } else if (opts.externalUrl) {
    mediaUrl = safeExternalUrl(opts.externalUrl).slice(0, 1500);
    if (!mediaUrl) throw new Error('Invalid image URL.');
  } else {
    throw new Error('Image data is required.');
  }

  const caption = opts.caption.trim();
  try {
    await setDoc(
      doc(db, 'chats', opts.chatId, 'messages', msgId),
      baseMessageFields({
        id: msgId,
        chatId: opts.chatId,
        sender: opts.sender,
        type: 'image',
        text: caption,
        mediaId,
        mediaMime: opts.mimeType,
        mediaUrl,
        fileName: opts.fileName || 'photo.jpg',
        fileSize: opts.fileSize || 0,
        replyTo: opts.replyTo,
        forwarded: opts.forwarded,
        viewOnce: opts.viewOnce,
      })
    );
    await bumpChatLastMessage(
      opts.chatId,
      opts.viewOnce
        ? 'View once photo'
        : caption
          ? `Photo: ${caption}`
          : 'Photo',
      'image',
      opts.sender.uid,
      opts.sender.displayName
    );
    return msgId;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `chats/${opts.chatId}/messages/${msgId}`);
  }
}

export async function sendFileOrVideoMessage(opts: {
  chatId: string;
  sender: UserProfile;
  kind: 'video' | 'file';
  file: File;
  caption?: string;
  replyTo?: MessageDoc | null;
  viewOnce?: boolean;
}): Promise<string> {
  const msgId = makeSafeId(opts.kind === 'video' ? 'vid' : 'doc');
  let mediaId = '';
  let mediaUrl = '';

  // Try inline Firestore media doc for compact files (<~260 KB raw) so it works immediately
  try {
    const dataUrl = await fileToDataUrl(opts.file);
    mediaId = makeSafeId('med');
    await setDoc(doc(db, 'chats', opts.chatId, 'media', mediaId), {
      id: mediaId,
      chatId: opts.chatId,
      senderId: opts.sender.uid,
      mimeType: (opts.file.type || 'application/octet-stream').slice(0, 128),
      fileName: opts.file.name.slice(0, 180),
      dataUrl,
      durationSec: 0,
      createdAt: serverTimestamp(),
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : '';
    if (msg !== 'FILE_TOO_LARGE_FOR_INLINE') {
      throw err;
    }
    // Larger files/videos upload to Firebase Storage
    try {
      const safeName = opts.file.name.replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 80);
      const storageRef = ref(storage, `chats/${opts.chatId}/${msgId}_${safeName}`);
      await uploadBytes(storageRef, opts.file, { contentType: opts.file.type });
      mediaUrl = await getDownloadURL(storageRef);
    } catch {
      throw new Error(
        'Large file upload requires Firebase Storage rules to be enabled in the Firebase Console. Smaller files under 250 KB send immediately.'
      );
    }
  }

  const caption = (opts.caption || '').trim();
  const isAudio = (opts.file.type || '').startsWith('audio/');
  try {
    await setDoc(
      doc(db, 'chats', opts.chatId, 'messages', msgId),
      baseMessageFields({
        id: msgId,
        chatId: opts.chatId,
        sender: opts.sender,
        type: opts.kind,
        text: caption,
        mediaId,
        mediaMime: opts.file.type || 'application/octet-stream',
        mediaUrl,
        fileName: opts.file.name,
        fileSize: opts.file.size,
        replyTo: opts.replyTo,
        viewOnce: opts.viewOnce,
      })
    );
    await bumpChatLastMessage(
      opts.chatId,
      opts.viewOnce
        ? opts.kind === 'video'
          ? 'View once video'
          : isAudio
            ? 'View once audio'
            : 'View once file'
        : opts.kind === 'video'
          ? caption
            ? `Video: ${caption}`
            : `Video: ${opts.file.name}`
          : isAudio
            ? `Audio: ${opts.file.name}`
            : `File: ${opts.file.name}`,
      opts.kind,
      opts.sender.uid,
      opts.sender.displayName
    );
    return msgId;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `chats/${opts.chatId}/messages/${msgId}`);
  }
}

export async function sendVoiceMessage(opts: {
  chatId: string;
  sender: UserProfile;
  dataUrl: string;
  mimeType: string;
  durationSec: number;
  replyTo?: MessageDoc | null;
  viewOnce?: boolean;
}): Promise<string> {
  const mediaId = makeSafeId('aud');
  const msgId = makeSafeId('vox');
  const duration = Math.min(600, Math.max(0, Math.round(opts.durationSec)));

  try {
    await setDoc(doc(db, 'chats', opts.chatId, 'media', mediaId), {
      id: mediaId,
      chatId: opts.chatId,
      senderId: opts.sender.uid,
      mimeType: opts.mimeType.slice(0, 128),
      fileName: `voice_${msgId}.webm`,
      dataUrl: opts.dataUrl,
      durationSec: duration,
      createdAt: serverTimestamp(),
    });

    await setDoc(
      doc(db, 'chats', opts.chatId, 'messages', msgId),
      baseMessageFields({
        id: msgId,
        chatId: opts.chatId,
        sender: opts.sender,
        type: 'voice',
        text: '',
        mediaId,
        mediaMime: opts.mimeType,
        mediaDurationSec: duration,
        fileName: `voice_${msgId}.webm`,
        replyTo: opts.replyTo,
        viewOnce: opts.viewOnce,
      })
    );

    await bumpChatLastMessage(
      opts.chatId,
      opts.viewOnce ? 'View once voice message' : 'Voice message',
      'voice',
      opts.sender.uid,
      opts.sender.displayName
    );
    return msgId;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `chats/${opts.chatId}/messages/${msgId}`);
  }
}

export async function sendAudioFileMessage(opts: {
  chatId: string;
  sender: UserProfile;
  file: File;
  caption?: string;
  replyTo?: MessageDoc | null;
  viewOnce?: boolean;
}): Promise<string> {
  const msgId = makeSafeId('audm');
  let mediaId = '';
  let mediaUrl = '';
  const mime = (opts.file.type || 'audio/mpeg').slice(0, 128);

  try {
    const dataUrl = await fileToDataUrl(opts.file);
    mediaId = makeSafeId('med');
    await setDoc(doc(db, 'chats', opts.chatId, 'media', mediaId), {
      id: mediaId,
      chatId: opts.chatId,
      senderId: opts.sender.uid,
      mimeType: mime,
      fileName: opts.file.name.slice(0, 180),
      dataUrl,
      durationSec: 0,
      createdAt: serverTimestamp(),
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : '';
    if (msg !== 'FILE_TOO_LARGE_FOR_INLINE') {
      throw err;
    }
    try {
      const safeName = opts.file.name.replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 80);
      const storageRef = ref(storage, `chats/${opts.chatId}/${msgId}_${safeName}`);
      await uploadBytes(storageRef, opts.file, { contentType: mime });
      mediaUrl = await getDownloadURL(storageRef);
    } catch {
      throw new Error(
        'Large audio upload requires Firebase Storage rules to be enabled in the Firebase Console. Audio clips under 250 KB send immediately.'
      );
    }
  }

  const caption = (opts.caption || '').trim();
  try {
    await setDoc(
      doc(db, 'chats', opts.chatId, 'messages', msgId),
      baseMessageFields({
        id: msgId,
        chatId: opts.chatId,
        sender: opts.sender,
        type: 'voice',
        text: caption,
        mediaId,
        mediaMime: mime,
        mediaUrl,
        fileName: opts.file.name,
        fileSize: opts.file.size,
        replyTo: opts.replyTo,
        viewOnce: opts.viewOnce,
      })
    );
    await bumpChatLastMessage(
      opts.chatId,
      opts.viewOnce ? 'View once audio' : `Audio: ${opts.file.name}`,
      'voice',
      opts.sender.uid,
      opts.sender.displayName
    );
    return msgId;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `chats/${opts.chatId}/messages/${msgId}`);
  }
}

export async function markMessageViewedOnce(
  chatId: string,
  message: MessageDoc,
  viewerUid: string,
  destroyContent: boolean
): Promise<void> {
  const existingViewed = Array.isArray(message.viewedBy) ? message.viewedBy : [];
  const nextViewed = Array.from(new Set([...existingViewed, viewerUid])).slice(0, 20);
  try {
    await updateDoc(doc(db, 'chats', chatId, 'messages', message.id), {
      viewedBy: nextViewed,
      ...(destroyContent
        ? {
            text: '',
            mediaId: '',
            mediaUrl: '',
            fileName: '',
            iv: '',
            encrypted: false,
          }
        : {}),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `chats/${chatId}/messages/${message.id}`);
  }
}

export async function loadChatMediaDataUrl(chatId: string, mediaId: string): Promise<string> {
  try {
    const snap = await getDoc(doc(db, 'chats', chatId, 'media', mediaId));
    if (!snap.exists()) return '';
    return String(snap.data().dataUrl || '');
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, `chats/${chatId}/media/${mediaId}`);
  }
}

export async function editMessageText(
  chatId: string,
  messageId: string,
  newText: string
): Promise<void> {
  const clean = newText.trim().slice(0, 6000);
  if (!clean) throw new Error('Message text cannot be empty.');
  try {
    await updateDoc(doc(db, 'chats', chatId, 'messages', messageId), {
      text: clean,
      edited: true,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `chats/${chatId}/messages/${messageId}`);
  }
}

export async function deleteMessageForEveryone(
  chatId: string,
  message: MessageDoc
): Promise<void> {
  try {
    await updateDoc(doc(db, 'chats', chatId, 'messages', message.id), {
      deletedForEveryone: true,
      text: '',
      mediaId: '',
      mediaUrl: '',
      fileName: '',
      iv: '',
      encrypted: false,
      updatedAt: serverTimestamp(),
    });
    if (message.mediaId) {
      await deleteDoc(doc(db, 'chats', chatId, 'media', message.mediaId)).catch(() => {});
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `chats/${chatId}/messages/${message.id}`);
  }
}

export async function toggleMessageReaction(
  chatId: string,
  message: MessageDoc,
  uid: string,
  emoji: string
): Promise<void> {
  const nextReactions: Record<string, string> = { ...(message.reactions || {}) };
  if (nextReactions[uid] === emoji) {
    delete nextReactions[uid];
  } else {
    if (Object.keys(nextReactions).length >= 20 && !(uid in nextReactions)) return;
    nextReactions[uid] = emoji;
  }
  try {
    await updateDoc(doc(db, 'chats', chatId, 'messages', message.id), {
      reactions: nextReactions,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `chats/${chatId}/messages/${message.id}`);
  }
}

export async function toggleMessageStar(
  chatId: string,
  message: MessageDoc,
  uid: string
): Promise<void> {
  const current = Array.isArray(message.starredBy) ? message.starredBy : [];
  const next = current.includes(uid)
    ? current.filter((id) => id !== uid)
    : [...current, uid].slice(0, 20);
  try {
    await updateDoc(doc(db, 'chats', chatId, 'messages', message.id), {
      starredBy: next,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `chats/${chatId}/messages/${message.id}`);
  }
}

// ─── 24-Hour Status Updates ─────────────────────────────────────────────────

export async function publishStatus(opts: {
  user: UserProfile;
  type: 'text' | 'image' | 'video' | 'audio';
  caption: string;
  bgColor: string;
  mediaDataUrl?: string;
  mediaFile?: File;
  mediaMime?: string;
  fileName?: string;
  durationSec?: number;
}): Promise<string> {
  const statusId = makeSafeId('st');
  const expiresAt = Timestamp.fromDate(new Date(Date.now() + 24 * 60 * 60 * 1000));
  let mediaDataUrl = opts.mediaDataUrl || '';
  let mediaUrl = '';
  let mediaMime = (opts.mediaMime || '').slice(0, 128);
  let fileName = (opts.fileName || '').slice(0, 180);

  if ((opts.type === 'video' || opts.type === 'audio') && opts.mediaFile && !mediaDataUrl) {
    mediaMime = (opts.mediaFile.type || (opts.type === 'video' ? 'video/mp4' : 'audio/mpeg')).slice(0, 128);
    fileName = opts.mediaFile.name.slice(0, 180);
    try {
      mediaDataUrl = await fileToDataUrl(opts.mediaFile);
    } catch (err) {
      const msg = err instanceof Error ? err.message : '';
      if (msg !== 'FILE_TOO_LARGE_FOR_INLINE') {
        throw err;
      }
      try {
        const safeName = opts.mediaFile.name.replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 80);
        const storageRef = ref(storage, `statuses/${opts.user.uid}/${statusId}_${safeName}`);
        await uploadBytes(storageRef, opts.mediaFile, { contentType: mediaMime });
        mediaUrl = await getDownloadURL(storageRef);
      } catch {
        throw new Error(
          'Larger video/audio statuses require Firebase Storage rules to be enabled. Clips under ~250 KB post immediately.'
        );
      }
    }
  }

  try {
    await setDoc(doc(db, 'statuses', statusId), {
      id: statusId,
      userId: opts.user.uid,
      userName: opts.user.displayName.slice(0, 60),
      userPhotoURL: safeAvatarUrl(opts.user.photoURL),
      type: opts.type,
      caption: opts.caption.trim().slice(0, 500),
      bgColor: opts.bgColor.slice(0, 20),
      mediaDataUrl,
      mediaUrl,
      mediaMime,
      fileName,
      durationSec: Math.min(600, Math.max(0, Math.round(opts.durationSec || 0))),
      viewedBy: [opts.user.uid],
      expiresAt,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return statusId;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `statuses/${statusId}`);
  }
}

export async function markStatusViewed(statusId: string, viewedBy: string[], uid: string): Promise<void> {
  if (viewedBy.includes(uid)) return;
  try {
    await updateDoc(doc(db, 'statuses', statusId), {
      viewedBy: [...viewedBy, uid].slice(0, 50),
      updatedAt: serverTimestamp(),
    });
  } catch {
    // Non-critical
  }
}

export async function toggleStatusReaction(
  statusId: string,
  currentReactions: Record<string, string> | undefined,
  uid: string,
  emoji: string
): Promise<void> {
  const next: Record<string, string> = { ...(currentReactions || {}) };
  if (next[uid] === emoji) {
    delete next[uid];
  } else {
    if (Object.keys(next).length >= 50 && !(uid in next)) return;
    next[uid] = emoji;
  }
  try {
    await updateDoc(doc(db, 'statuses', statusId), {
      reactions: next,
      updatedAt: serverTimestamp(),
    });
  } catch {
    // Non-critical
  }
}

export async function deleteStatus(statusId: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'statuses', statusId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `statuses/${statusId}`);
  }
}

export function getChatDisplayMeta(
  chat: ChatDoc,
  myUid: string,
  usersById: Record<string, UserProfile>
): { title: string; avatarURL: string; otherUser: UserProfile | null; isSelf: boolean } {
  if (chat.type === 'group') {
    return {
      title: chat.name || 'Group Chat',
      avatarURL: chat.avatarURL,
      otherUser: null,
      isSelf: false,
    };
  }
  const otherUid = chat.memberIds.find((id) => id !== myUid);
  if (!otherUid) {
    return {
      title: 'Saved Messages',
      avatarURL: usersById[myUid]?.photoURL || '',
      otherUser: usersById[myUid] || null,
      isSelf: true,
    };
  }
  const other = usersById[otherUid] || null;
  return {
    title: other?.displayName || 'NFL Chatter Member',
    avatarURL: other?.photoURL || '',
    otherUser: other,
    isSelf: false,
  };
}
