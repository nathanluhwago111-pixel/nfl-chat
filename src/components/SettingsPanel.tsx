import React, { useEffect, useRef, useState } from 'react';
import {
  EmailAuthProvider,
  reauthenticateWithCredential,
  sendEmailVerification,
  updatePassword,
} from 'firebase/auth';
import {
  Bell,
  Camera,
  Check,
  Eye,
  EyeOff,
  KeyRound,
  Loader2,
  Lock,
  LogOut,
  MessageSquare,
  Music,
  Palette,
  Play,
  Share2,
  ShieldCheck,
  Square,
  Trash2,
  Volume2,
} from 'lucide-react';
import { auth } from '../lib/firebase';
import {
  unblockUser,
  updateUserPhotoURL,
  updateUserPrivatePrefs,
  updateUserProfileDetails,
  uploadProfileAvatar,
} from '../lib/chatService';
import {
  hashSecretCode,
  playNotificationChime,
  safeAvatarUrl,
  sanitizeUsername,
} from '../lib/media';
import {
  ensurePushSubscription,
  isWebPushSupported,
  removePushSubscription,
} from '../lib/pushClient';
import { synthesizeNathanSpeech } from '../lib/nathanVoiceClient';
import {
  NATHAN_VOICES,
  normalizeNathanVoiceId,
  type NathanVoiceId,
} from '../lib/nathanVoices';
import {
  getSavedRingtoneId,
  playRingtonePreview,
  RINGTONES,
  saveRingtoneId,
  stopRingtonePreview,
} from '../lib/ringtone';
import { APP_THEMES, type AppTheme } from '../lib/themes';
import type { BlockedEntry, ContactEntry, UserPrivateInfo, UserProfile } from '../lib/types';
import { Avatar } from './Avatar';
import { FounderBadge } from './FounderBadge';
import { PWAInstallButton } from './InstallAppGuide';
import type { ProfilePhotoTarget } from './ProfilePhotoViewerModal';

interface SettingsPanelProps {
  me: UserProfile;
  privateInfo: UserPrivateInfo;
  blockedUsers: Record<string, BlockedEntry>;
  savedContacts: Record<string, ContactEntry>;
  usersById: Record<string, UserProfile>;
  themeId: string;
  e2eeReady: boolean;
  onChangeTheme: (theme: AppTheme) => void;
  onProfileUpdated: (patch: Partial<UserProfile>) => void;
  onPrivateUpdated: (patch: Partial<UserPrivateInfo>) => void;
  onOpenInvite: () => void;
  onViewProfilePhoto: (target: ProfilePhotoTarget) => void;
  onUnhideContact: (uid: string) => Promise<void>;
  onStartDirect?: (user: UserProfile) => Promise<void>;
  onSignOut: () => Promise<void>;
}

export const SettingsPanel: React.FC<SettingsPanelProps> = ({
  me,
  privateInfo,
  blockedUsers,
  savedContacts,
  usersById,
  themeId,
  e2eeReady,
  onChangeTheme,
  onProfileUpdated,
  onPrivateUpdated,
  onOpenInvite,
  onViewProfilePhoto,
  onUnhideContact,
  onStartDirect,
  onSignOut,
}) => {
  const [themeFilter, setThemeFilter] = useState<'all' | 'wallpapers' | 'dark' | 'light'>('all');
  const [displayName, setDisplayName] = useState(me.displayName);
  const [username, setUsername] = useState(me.username || '');
  const [phone, setPhone] = useState(privateInfo.phone || me.phone || '');
  const [about, setAbout] = useState(me.about);
  const [photoURL, setPhotoURL] = useState(me.photoURL);
  const [showPhone, setShowPhone] = useState(me.showPhone);
  const [showLastSeen, setShowLastSeen] = useState(me.showLastSeen);
  const [discoverable, setDiscoverable] = useState(me.discoverable);

  const [saving, setSaving] = useState(false);
  const [savedNotice, setSavedNotice] = useState(false);
  const [error, setError] = useState('');

  // Avatar upload state
  const avatarInputRef = useRef<HTMLInputElement | null>(null);
  const [avatarBusy, setAvatarBusy] = useState(false);
  const [avatarNotice, setAvatarNotice] = useState('');
  const [avatarError, setAvatarError] = useState('');

  // Password change state
  const [currentPw, setCurrentPw] = useState('');
  const [newPw, setNewPw] = useState('');
  const [pwMsg, setPwMsg] = useState('');
  const [pwErr, setPwErr] = useState('');
  const [pwSaving, setPwSaving] = useState(false);

  // Email verification state
  const [verifySent, setVerifySent] = useState(false);

  // Hidden contacts vault unlock state
  const [vaultCode, setVaultCode] = useState('');
  const [showVaultCode, setShowVaultCode] = useState(false);
  const [vaultBusyUid, setVaultBusyUid] = useState('');

  // Call ringtone selection & preview state
  const [selectedRingtoneId, setSelectedRingtoneId] = useState<string>(() => getSavedRingtoneId());
  const [previewingRingtoneId, setPreviewingRingtoneId] = useState<string | null>(null);

  // Nathan AI voice selection & preview state
  const selectedNathanVoice = normalizeNathanVoiceId(privateInfo.nathanAiVoice);
  const autoSpeakNathan = privateInfo.nathanAiAutoSpeak !== false;
  const [previewingVoiceId, setPreviewingVoiceId] = useState<NathanVoiceId | null>(null);
  const [loadingVoicePreviewId, setLoadingVoicePreviewId] = useState<NathanVoiceId | null>(null);
  const [voiceError, setVoiceError] = useState('');
  const testAudioRef = useRef<HTMLAudioElement | null>(null);
  const testAudioUrlRef = useRef<string | null>(null);

  useEffect(() => {
    return () => {
      stopRingtonePreview();
      if (testAudioRef.current) {
        testAudioRef.current.pause();
        testAudioRef.current = null;
      }
      if (testAudioUrlRef.current) {
        URL.revokeObjectURL(testAudioUrlRef.current);
        testAudioUrlRef.current = null;
      }
    };
  }, []);

  const handleSelectRingtone = (id: string) => {
    const saved = saveRingtoneId(id);
    setSelectedRingtoneId(saved);
    if (previewingRingtoneId === saved) {
      stopRingtonePreview();
      setPreviewingRingtoneId(null);
      return;
    }
    setPreviewingRingtoneId(saved);
    playRingtonePreview(saved, () => {
      setPreviewingRingtoneId((cur) => (cur === saved ? null : cur));
    });
  };

  const hiddenEntries = Object.values(savedContacts).filter((c) => c.hidden);
  const vaultProbeHash = hashSecretCode(me.uid, vaultCode);
  const unlockedHiddenEntries = vaultProbeHash
    ? hiddenEntries.filter((c) => c.secretHash === vaultProbeHash)
    : [];

  const currentAuthUser = auth.currentUser;
  const hasPasswordProvider = Boolean(
    currentAuthUser?.providerData?.some((p) => p.providerId === 'password')
  );

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setSavedNotice(false);
    setSaving(true);
    try {
      await updateUserProfileDetails(me.uid, {
        displayName,
        username,
        phone,
        showPhone,
        showLastSeen,
        about,
        photoURL,
        discoverable,
      });
      const cleanName = displayName.trim().slice(0, 60);
      const cleanUsername = sanitizeUsername(username) || sanitizeUsername(cleanName) || 'nfl_user';
      onProfileUpdated({
        displayName: cleanName,
        displayNameLower: cleanName.toLowerCase(),
        username: cleanUsername,
        usernameLower: cleanUsername.toLowerCase(),
        phone: showPhone ? phone.trim().slice(0, 24) : '',
        showPhone,
        showLastSeen,
        about: about.trim().slice(0, 160),
        photoURL: safeAvatarUrl(photoURL),
        discoverable,
      });
      onPrivateUpdated({ phone: phone.trim().slice(0, 24) });
      setSavedNotice(true);
      window.setTimeout(() => setSavedNotice(false), 2200);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save profile.');
    } finally {
      setSaving(false);
    }
  };

  const handleAvatarFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setAvatarError('');
    setAvatarNotice('');
    setAvatarBusy(true);
    try {
      const nextUrl = await uploadProfileAvatar(me.uid, file);
      setPhotoURL(nextUrl);
      onProfileUpdated({ photoURL: nextUrl });
      setAvatarNotice('Profile picture updated.');
      window.setTimeout(() => setAvatarNotice(''), 2500);
    } catch (err) {
      setAvatarError(err instanceof Error ? err.message : 'Could not update profile picture.');
    } finally {
      setAvatarBusy(false);
    }
  };

  const handleRemoveAvatar = async () => {
    if (!photoURL && !me.photoURL) return;
    setAvatarError('');
    setAvatarNotice('');
    setAvatarBusy(true);
    try {
      await updateUserPhotoURL(me.uid, '');
      setPhotoURL('');
      onProfileUpdated({ photoURL: '' });
      setAvatarNotice('Profile picture removed.');
      window.setTimeout(() => setAvatarNotice(''), 2500);
    } catch (err) {
      setAvatarError(err instanceof Error ? err.message : 'Could not remove profile picture.');
    } finally {
      setAvatarBusy(false);
    }
  };

  const handleChangePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setPwErr('');
    setPwMsg('');
    if (!currentAuthUser || !currentAuthUser.email) return;
    if (newPw.length < 6) {
      setPwErr('New password must be at least 6 characters.');
      return;
    }
    setPwSaving(true);
    try {
      const cred = EmailAuthProvider.credential(currentAuthUser.email, currentPw);
      await reauthenticateWithCredential(currentAuthUser, cred);
      await updatePassword(currentAuthUser, newPw);
      setCurrentPw('');
      setNewPw('');
      setPwMsg('Password updated successfully.');
    } catch (err) {
      setPwErr(err instanceof Error ? err.message : 'Could not update password.');
    } finally {
      setPwSaving(false);
    }
  };

  const handleToggleBrowserNotifications = async () => {
    const next = !privateInfo.browserNotifications;
    if (next && typeof Notification !== 'undefined' && Notification.permission !== 'granted') {
      const perm = await Notification.requestPermission();
      if (perm !== 'granted') {
        return;
      }
    }
    onPrivateUpdated({ browserNotifications: next });
    await updateUserPrivatePrefs(me.uid, { browserNotifications: next }).catch(() => {});
    if (next) {
      await ensurePushSubscription(me.uid);
    } else {
      await removePushSubscription(me.uid);
    }
  };

  const handleTestScreenNotification = async () => {
    if (typeof Notification === 'undefined') return;
    let perm = Notification.permission;
    if (perm === 'default') {
      perm = await Notification.requestPermission();
    }
    if (perm !== 'granted') return;
    await ensurePushSubscription(me.uid);
    try {
      const reg = await navigator.serviceWorker?.ready;
      if (reg?.showNotification) {
        await reg.showNotification('NFL Chatter', {
          body: 'Screen & lock-screen notifications are active!',
          icon: '/pwa-192x192.png',
          badge: '/pwa-192x192.png',
          tag: 'nfl-test-notif',
        });
        return;
      }
    } catch {
      // Fallback to window Notification below
    }
    new Notification('NFL Chatter', {
      body: 'Screen notifications are active!',
    });
  };

  const stopVoicePreview = () => {
    if (testAudioRef.current) {
      testAudioRef.current.pause();
      testAudioRef.current = null;
    }
    if (testAudioUrlRef.current) {
      URL.revokeObjectURL(testAudioUrlRef.current);
      testAudioUrlRef.current = null;
    }
    setPreviewingVoiceId(null);
  };

  const handleSelectNathanVoice = async (voiceId: NathanVoiceId) => {
    setVoiceError('');
    onPrivateUpdated({ nathanAiVoice: voiceId });
    await updateUserPrivatePrefs(me.uid, { nathanAiVoice: voiceId }).catch(() => {});
  };

  const handleToggleAutoSpeak = async () => {
    const next = !autoSpeakNathan;
    setVoiceError('');
    onPrivateUpdated({ nathanAiAutoSpeak: next });
    await updateUserPrivatePrefs(me.uid, { nathanAiAutoSpeak: next }).catch(() => {});
  };

  const handlePreviewNathanVoice = async (voiceId: NathanVoiceId) => {
    if (previewingVoiceId === voiceId) {
      stopVoicePreview();
      return;
    }
    stopVoicePreview();
    stopRingtonePreview();
    setPreviewingRingtoneId(null);
    setVoiceError('');
    setLoadingVoicePreviewId(voiceId);

    const option = NATHAN_VOICES.find((v) => v.id === voiceId) || NATHAN_VOICES[0];
    try {
      const blob = await synthesizeNathanSpeech(option.sampleLine, voiceId);
      const url = URL.createObjectURL(blob);
      testAudioUrlRef.current = url;
      const audio = new Audio(url);
      testAudioRef.current = audio;
      setPreviewingVoiceId(voiceId);
      audio.onended = () => {
        setPreviewingVoiceId((cur) => (cur === voiceId ? null : cur));
        if (testAudioUrlRef.current === url) {
          URL.revokeObjectURL(url);
          testAudioUrlRef.current = null;
        }
      };
      await audio.play();
    } catch (err) {
      setVoiceError(err instanceof Error ? err.message : 'Could not play voice preview.');
    } finally {
      setLoadingVoicePreviewId((cur) => (cur === voiceId ? null : cur));
    }
  };

  const handleToggleSound = async () => {
    const next = !privateInfo.soundNotifications;
    onPrivateUpdated({ soundNotifications: next });
    if (next) playNotificationChime();
    await updateUserPrivatePrefs(me.uid, { soundNotifications: next }).catch(() => {});
  };

  const handleToggleReadReceipts = async () => {
    const next = !privateInfo.readReceipts;
    onPrivateUpdated({ readReceipts: next });
    await updateUserPrivatePrefs(me.uid, { readReceipts: next }).catch(() => {});
  };

  const handleSelectTheme = async (theme: AppTheme) => {
    onChangeTheme(theme);
    const mode = theme.isDark ? 'dark' : 'light';
    onPrivateUpdated({ theme: mode });
    await updateUserPrivatePrefs(me.uid, { theme: mode }).catch(() => {});
  };

  const filteredThemes = APP_THEMES.filter((t) =>
    themeFilter === 'all'
      ? true
      : themeFilter === 'wallpapers'
        ? Boolean(t.wallpaper)
        : themeFilter === 'dark'
          ? t.isDark
          : !t.isDark
  );

  return (
    <div className="flex-1 overflow-y-auto thin-scroll px-4 py-4 space-y-6">
      {/* Header Card */}
      <div className="space-y-2.5">
        <div className="flex items-center gap-4">
          <div className="relative shrink-0">
            <button
              type="button"
              onClick={() =>
                onViewProfilePhoto({
                  name: displayName || me.displayName,
                  src: photoURL || me.photoURL,
                  subtitle: `@${me.username || 'nfl_user'}`,
                })
              }
              title="View full-screen profile picture"
              aria-label="View full-screen profile picture"
              className="rounded-full transition-transform hover:scale-[1.03] cursor-pointer"
            >
              <Avatar name={displayName || me.displayName} src={photoURL} size="xl" online />
            </button>
            <input
              ref={avatarInputRef}
              type="file"
              accept="image/jpeg,image/png,image/webp,image/gif"
              className="hidden"
              onChange={handleAvatarFileChange}
            />
            <button
              type="button"
              disabled={avatarBusy}
              onClick={() => avatarInputRef.current?.click()}
              title="Change profile picture"
              aria-label="Change profile picture"
              className="absolute -bottom-1 -right-1 flex h-8 w-8 items-center justify-center rounded-full bg-[#1d6feb] hover:bg-[#1558c4] text-white ring-2 ring-white dark:ring-[#0d1826] shadow-sm transition-colors cursor-pointer disabled:opacity-60"
            >
              {avatarBusy ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Camera className="h-4 w-4" />
              )}
            </button>
          </div>
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2 flex-wrap">
              <h3 className="truncate text-lg font-bold text-[#0f172a] dark:text-white">
                {me.displayName}
              </h3>
              {me.isFounder && <FounderBadge compact />}
            </div>
            <p className="truncate text-xs font-medium text-[#1d6feb] dark:text-[#60a5fa]">
              @{me.username || 'nfl_user'}
            </p>
            <p className="truncate text-xs text-[#64748b] dark:text-[#94a3b8]">
              {privateInfo.email || privateInfo.phone || 'Private account'}
            </p>
            <div className="mt-2 flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={avatarBusy}
                onClick={() => avatarInputRef.current?.click()}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#1d6feb]/12 hover:bg-[#1d6feb]/20 px-2.5 py-1 text-[11px] font-semibold text-[#1d6feb] dark:text-[#60a5fa] transition-colors cursor-pointer disabled:opacity-60"
              >
                <Camera className="h-3.5 w-3.5" />
                {avatarBusy ? 'Uploading...' : 'Change photo'}
              </button>
              {(photoURL || me.photoURL) && (
                <button
                  type="button"
                  disabled={avatarBusy}
                  onClick={handleRemoveAvatar}
                  className="inline-flex items-center gap-1 rounded-lg bg-red-500/10 hover:bg-red-500/20 px-2.5 py-1 text-[11px] font-semibold text-red-600 dark:text-red-400 transition-colors cursor-pointer disabled:opacity-60"
                >
                  <Trash2 className="h-3 w-3" />
                  Remove
                </button>
              )}
            </div>
            {currentAuthUser &&
              currentAuthUser.email &&
              !currentAuthUser.email.endsWith('@phone.nflchatter.app') &&
              !currentAuthUser.emailVerified && (
              <button
                type="button"
                onClick={async () => {
                  await sendEmailVerification(currentAuthUser).catch(() => {});
                  setVerifySent(true);
                }}
                className="mt-1.5 text-[11px] font-semibold text-[#f59e0b] hover:underline cursor-pointer"
              >
                {verifySent ? 'Verification email sent' : 'Verify email address'}
              </button>
            )}
          </div>
        </div>
        {avatarError && (
          <p className="rounded-lg bg-red-500/10 px-3 py-1.5 text-xs text-red-600 dark:text-red-400" role="alert">
            {avatarError}
          </p>
        )}
        {avatarNotice && (
          <p className="flex items-center gap-1.5 rounded-lg bg-[#16a34a]/12 px-3 py-1.5 text-xs text-[#15803d] dark:text-[#4ade80]">
            <Check className="h-3.5 w-3.5 shrink-0" />
            {avatarNotice}
          </p>
        )}
      </div>

      {/* Profile Form */}
      <form onSubmit={handleSave} className="space-y-3.5 border-t border-black/8 dark:border-white/8 pt-5">
        <p className="text-xs font-semibold text-[#1d6feb] dark:text-[#60a5fa]">Profile</p>
        <div>
          <label className="block text-xs text-[#64748b] dark:text-[#94a3b8] mb-1">Full name</label>
          <input
            value={displayName}
            onChange={(e) => setDisplayName(e.target.value.slice(0, 60))}
            className="w-full rounded-xl bg-[#f1f5f9] dark:bg-[#152334] px-3 py-2 text-sm text-[#0f172a] dark:text-white focus:outline-none focus:ring-2 focus:ring-[#1d6feb]"
          />
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label className="block text-xs text-[#64748b] dark:text-[#94a3b8] mb-1">Username</label>
            <input
              value={username}
              onChange={(e) => setUsername(e.target.value.slice(0, 32))}
              placeholder="nathan_l"
              className="w-full rounded-xl bg-[#f1f5f9] dark:bg-[#152334] px-3 py-2 text-sm text-[#0f172a] dark:text-white focus:outline-none focus:ring-2 focus:ring-[#1d6feb]"
            />
          </div>
          <div>
            <label className="block text-xs text-[#64748b] dark:text-[#94a3b8] mb-1">Phone</label>
            <input
              value={phone}
              onChange={(e) => setPhone(e.target.value.slice(0, 24))}
              placeholder="+255 7XX XXX XXX"
              className="w-full rounded-xl bg-[#f1f5f9] dark:bg-[#152334] px-3 py-2 text-sm text-[#0f172a] dark:text-white focus:outline-none focus:ring-2 focus:ring-[#1d6feb]"
            />
          </div>
        </div>
        <div>
          <label className="block text-xs text-[#64748b] dark:text-[#94a3b8] mb-1">About</label>
          <textarea
            rows={2}
            value={about}
            onChange={(e) => setAbout(e.target.value.slice(0, 160))}
            className="w-full resize-none rounded-xl bg-[#f1f5f9] dark:bg-[#152334] px-3 py-2 text-sm text-[#0f172a] dark:text-white focus:outline-none focus:ring-2 focus:ring-[#1d6feb]"
          />
        </div>
        <div>
          <label className="block text-xs text-[#64748b] dark:text-[#94a3b8] mb-1">
            Or paste profile picture URL
          </label>
          <input
            value={photoURL.startsWith('data:') ? '' : photoURL}
            onChange={(e) => setPhotoURL(e.target.value.slice(0, 1500))}
            placeholder={photoURL.startsWith('data:') ? 'Uploaded photo active (paste URL to replace)' : 'https://...'}
            className="w-full rounded-xl bg-[#f1f5f9] dark:bg-[#152334] px-3 py-2 text-sm text-[#0f172a] dark:text-white placeholder-[#64748b] focus:outline-none focus:ring-2 focus:ring-[#1d6feb]"
          />
        </div>

        {/* Privacy toggles saved with profile */}
        <div className="space-y-2.5 pt-2">
          <p className="text-xs font-semibold text-[#1d6feb] dark:text-[#60a5fa]">Privacy</p>
          <label className="flex items-center justify-between gap-3 cursor-pointer">
            <span className="text-xs text-[#0f172a] dark:text-[#e8eef6]">Show in user directory</span>
            <input
              type="checkbox"
              checked={discoverable}
              onChange={(e) => setDiscoverable(e.target.checked)}
              className="h-4 w-4 accent-[#1d6feb]"
            />
          </label>
          <label className="flex items-center justify-between gap-3 cursor-pointer">
            <span className="text-xs text-[#0f172a] dark:text-[#e8eef6]">Show last seen timestamp</span>
            <input
              type="checkbox"
              checked={showLastSeen}
              onChange={(e) => setShowLastSeen(e.target.checked)}
              className="h-4 w-4 accent-[#1d6feb]"
            />
          </label>
          <label className="flex items-center justify-between gap-3 cursor-pointer">
            <span className="text-xs text-[#0f172a] dark:text-[#e8eef6]">Allow finding me by phone</span>
            <input
              type="checkbox"
              checked={showPhone}
              onChange={(e) => setShowPhone(e.target.checked)}
              className="h-4 w-4 accent-[#1d6feb]"
            />
          </label>
        </div>

        {error && <p className="text-xs text-red-500">{error}</p>}
        <button
          type="submit"
          disabled={saving}
          className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-[#1d6feb] hover:bg-[#1558c4] disabled:opacity-60 px-4 py-2.5 text-sm font-semibold text-white transition-colors cursor-pointer"
        >
          {savedNotice ? (
            <>
              <Check className="h-4 w-4" />
              Profile saved
            </>
          ) : saving ? (
            'Saving...'
          ) : (
            'Save profile & privacy'
          )}
        </button>
      </form>

      {/* Notifications */}
      <div className="space-y-3 border-t border-black/8 dark:border-white/8 pt-5">
        <p className="text-xs font-semibold text-[#1d6feb] dark:text-[#60a5fa]">Notifications</p>
        <label className="flex items-center justify-between gap-3 cursor-pointer">
          <div className="flex items-center gap-2">
            <Volume2 className="h-4 w-4 text-[#64748b]" />
            <span className="text-sm text-[#0f172a] dark:text-[#e8eef6]">Sound notifications</span>
          </div>
          <input
            type="checkbox"
            checked={privateInfo.soundNotifications}
            onChange={handleToggleSound}
            className="h-4 w-4 accent-[#1d6feb]"
          />
        </label>
        <button
          type="button"
          onClick={() => playNotificationChime(false)}
          className="inline-flex items-center gap-1.5 rounded-lg bg-[#f1f5f9] dark:bg-[#152334] hover:bg-black/10 dark:hover:bg-white/10 px-3 py-1.5 text-xs font-semibold text-[#1d6feb] dark:text-[#60a5fa] transition-colors cursor-pointer"
        >
          <Volume2 className="h-3.5 w-3.5" />
          Test message sound
        </button>
        <label className="flex items-center justify-between gap-3 cursor-pointer">
          <div className="flex items-center gap-2">
            <Bell className="h-4 w-4 text-[#64748b]" />
            <div>
              <span className="block text-sm text-[#0f172a] dark:text-[#e8eef6]">
                Screen & push notifications
              </span>
              <span className="block text-[11px] text-[#64748b] dark:text-[#94a3b8]">
                {!isWebPushSupported()
                  ? 'Not supported on this browser'
                  : Notification.permission === 'denied'
                    ? 'Blocked in browser/phone settings'
                    : privateInfo.browserNotifications && Notification.permission === 'granted'
                      ? 'Active even when app is closed'
                      : 'Show alerts on screen & lock screen'}
              </span>
            </div>
          </div>
          <input
            type="checkbox"
            checked={privateInfo.browserNotifications}
            onChange={handleToggleBrowserNotifications}
            className="h-4 w-4 accent-[#1d6feb]"
          />
        </label>
        {isWebPushSupported() && Notification.permission !== 'denied' && (
          <button
            type="button"
            onClick={handleTestScreenNotification}
            className="inline-flex items-center gap-1.5 rounded-lg bg-[#f1f5f9] dark:bg-[#152334] hover:bg-black/10 dark:hover:bg-white/10 px-3 py-1.5 text-xs font-semibold text-[#1d6feb] dark:text-[#60a5fa] transition-colors cursor-pointer"
          >
            <Bell className="h-3.5 w-3.5" />
            Test screen alert
          </button>
        )}
        <label className="flex items-center justify-between gap-3 cursor-pointer">
          <span className="text-sm text-[#0f172a] dark:text-[#e8eef6]">Read receipts</span>
          <input
            type="checkbox"
            checked={privateInfo.readReceipts}
            onChange={handleToggleReadReceipts}
            className="h-4 w-4 accent-[#1d6feb]"
          />
        </label>
        <div className="space-y-2 pt-2">
          <div className="flex items-center justify-between gap-2">
            <p className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#1d6feb] dark:text-[#60a5fa]">
              <Music className="h-3.5 w-3.5" />
              Call ringtone ({RINGTONES.length})
            </p>
            {previewingRingtoneId && (
              <button
                type="button"
                onClick={() => {
                  stopRingtonePreview();
                  setPreviewingRingtoneId(null);
                }}
                className="inline-flex items-center gap-1 text-[11px] font-semibold text-red-500 hover:underline cursor-pointer"
              >
                <Square className="h-3 w-3 fill-current" />
                Stop preview
              </button>
            )}
          </div>
          <div className="space-y-1.5">
            {RINGTONES.map((tone) => {
              const active = tone.id === selectedRingtoneId;
              const isPlaying = tone.id === previewingRingtoneId;
              return (
                <div
                  key={tone.id}
                  className={`flex items-center gap-2.5 rounded-xl border px-3 py-2 transition-colors ${
                    active
                      ? 'border-[#1d6feb] bg-[#1d6feb]/8'
                      : 'border-black/8 dark:border-white/8 bg-[#f1f5f9] dark:bg-[#152334]'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => handleSelectRingtone(tone.id)}
                    className="flex min-w-0 flex-1 items-center gap-2.5 text-left cursor-pointer"
                  >
                    <span
                      className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full border ${
                        active
                          ? 'border-[#1d6feb] bg-[#1d6feb] text-white'
                          : 'border-[#64748b]/40'
                      }`}
                    >
                      {active && <Check className="h-3 w-3" />}
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5">
                        <p className="truncate text-xs font-semibold text-[#0f172a] dark:text-white">
                          {tone.name}
                        </p>
                        {tone.isDefault && (
                          <span className="text-[10px] font-medium text-[#1d6feb] dark:text-[#60a5fa]">
                            (Default)
                          </span>
                        )}
                      </div>
                      <p className="truncate text-[11px] text-[#64748b] dark:text-[#94a3b8]">
                        {tone.description}
                      </p>
                    </div>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      if (isPlaying) {
                        stopRingtonePreview();
                        setPreviewingRingtoneId(null);
                      } else {
                        setSelectedRingtoneId(saveRingtoneId(tone.id));
                        setPreviewingRingtoneId(tone.id);
                        playRingtonePreview(tone.id, () => {
                          setPreviewingRingtoneId((cur) => (cur === tone.id ? null : cur));
                        });
                      }
                    }}
                    aria-label={isPlaying ? `Stop ${tone.name}` : `Play ${tone.name}`}
                    className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-lg transition-colors cursor-pointer ${
                      isPlaying
                        ? 'bg-[#1d6feb] text-white'
                        : 'bg-white dark:bg-[#0d1826] text-[#1d6feb] dark:text-[#60a5fa] hover:opacity-85'
                    }`}
                  >
                    {isPlaying ? (
                      <Square className="h-3.5 w-3.5 fill-current" />
                    ) : (
                      <Play className="h-3.5 w-3.5 fill-current" />
                    )}
                  </button>
                </div>
              );
            })}
          </div>
        </div>
      </div>

      {/* Nathan AI Voice Picker (available to all users) */}
      <div className="space-y-3 border-t border-black/8 dark:border-white/8 pt-5">
        <div className="flex items-center justify-between gap-2">
          <p className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#1d6feb] dark:text-[#60a5fa]">
            <Volume2 className="h-3.5 w-3.5" />
            Nathan AI Voice ({NATHAN_VOICES.length})
          </p>
          {previewingVoiceId && (
            <button
              type="button"
              onClick={stopVoicePreview}
              className="inline-flex items-center gap-1 text-[11px] font-semibold text-red-500 hover:underline cursor-pointer"
            >
              <Square className="h-3 w-3 fill-current" />
              Stop preview
            </button>
          )}
        </div>

        <p className="text-xs leading-relaxed text-[#64748b] dark:text-[#94a3b8]">
          Choose the voice Nathan AI uses when speaking to you in live calls and chat replies.
        </p>

        <div className="space-y-1.5">
          {NATHAN_VOICES.map((voice) => {
            const active = voice.id === selectedNathanVoice;
            const isPlaying = voice.id === previewingVoiceId;
            const isLoading = voice.id === loadingVoicePreviewId;
            return (
              <div
                key={voice.id}
                className={`flex items-center gap-2.5 rounded-xl border px-3 py-2 transition-colors ${
                  active
                    ? 'border-[#1d6feb] bg-[#1d6feb]/8'
                    : 'border-black/8 dark:border-white/8 bg-[#f1f5f9] dark:bg-[#152334]'
                }`}
              >
                <button
                  type="button"
                  onClick={() => void handleSelectNathanVoice(voice.id)}
                  className="flex min-w-0 flex-1 items-center gap-2.5 text-left cursor-pointer"
                >
                  <span
                    className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full border ${
                      active
                        ? 'border-[#1d6feb] bg-[#1d6feb] text-white'
                        : 'border-[#64748b]/40'
                    }`}
                  >
                    {active && <Check className="h-3 w-3" />}
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-xs font-semibold text-[#0f172a] dark:text-white">
                      {voice.label}
                    </p>
                    <p className="truncate text-[11px] text-[#64748b] dark:text-[#94a3b8]">
                      {voice.tagline}
                    </p>
                  </div>
                </button>
                <button
                  type="button"
                  disabled={isLoading}
                  onClick={() => void handlePreviewNathanVoice(voice.id)}
                  aria-label={isPlaying ? `Stop ${voice.label}` : `Preview ${voice.label}`}
                  className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-lg transition-colors cursor-pointer disabled:opacity-60 ${
                    isPlaying
                      ? 'bg-[#1d6feb] text-white'
                      : 'bg-white dark:bg-[#0d1826] text-[#1d6feb] dark:text-[#60a5fa] hover:opacity-85'
                  }`}
                >
                  {isLoading ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : isPlaying ? (
                    <Square className="h-3.5 w-3.5 fill-current" />
                  ) : (
                    <Play className="h-3.5 w-3.5 fill-current" />
                  )}
                </button>
              </div>
            );
          })}
        </div>

        <label className="flex items-center justify-between gap-3 pt-1 cursor-pointer">
          <span className="text-xs font-medium text-[#0f172a] dark:text-[#e8eef6]">
            Auto-speak Nathan AI chat replies
          </span>
          <input
            type="checkbox"
            checked={autoSpeakNathan}
            onChange={() => void handleToggleAutoSpeak()}
            className="h-4 w-4 accent-[#1d6feb]"
          />
        </label>

        {voiceError && (
          <p
            className={`text-xs font-medium ${
              /limit|try again in/i.test(voiceError)
                ? 'text-amber-600 dark:text-amber-400'
                : 'text-red-500'
            }`}
          >
            {voiceError}
          </p>
        )}
      </div>

      {/* Appearance — Curated Solid & Wallpaper Themes */}
      <div className="space-y-3 border-t border-black/8 dark:border-white/8 pt-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#1d6feb] dark:text-[#60a5fa]">
            <Palette className="h-3.5 w-3.5" />
            Themes ({APP_THEMES.length})
          </p>
          <div className="flex items-center gap-0.5 p-0.5 rounded-lg bg-[#f1f5f9] dark:bg-[#152334]">
            {(['all', 'wallpapers', 'dark', 'light'] as const).map((f) => (
              <button
                key={f}
                type="button"
                onClick={() => setThemeFilter(f)}
                className={`px-2 py-1 rounded-md text-[10px] font-semibold capitalize transition-colors cursor-pointer whitespace-nowrap ${
                  themeFilter === f
                    ? 'bg-white dark:bg-[#0d1826] text-[#0f172a] dark:text-white'
                    : 'text-[#64748b] dark:text-[#94a3b8]'
                }`}
              >
                {f}
              </button>
            ))}
          </div>
        </div>

        <div className="grid grid-cols-2 gap-2">
          {filteredThemes.map((t) => {
            const active = t.id === themeId;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => handleSelectTheme(t)}
                className={`group relative flex flex-col overflow-hidden rounded-xl border text-left transition-all cursor-pointer ${
                  active
                    ? 'border-[#1d6feb] ring-2 ring-[#1d6feb]/40'
                    : 'border-black/10 dark:border-white/10 hover:border-black/25 dark:hover:border-white/25'
                }`}
              >
                {/* Mini Live UI Swatch (shows actual wallpaper artwork when present) */}
                <div
                  className={`relative flex w-full items-end gap-1.5 p-2 bg-cover bg-center ${
                    t.wallpaper ? 'h-16' : 'h-12'
                  }`}
                  style={
                    t.wallpaper
                      ? {
                          backgroundColor: t.bg,
                          backgroundImage: `linear-gradient(${t.wallpaperOverlay || 'rgba(0,0,0,0.35)'}, ${t.wallpaperOverlay || 'rgba(0,0,0,0.35)'}), url("${t.wallpaper}")`,
                        }
                      : { backgroundColor: t.bg }
                  }
                >
                  <div
                    className="h-full w-3 rounded-sm shrink-0 opacity-90"
                    style={{ backgroundColor: t.rail }}
                  />
                  <div className="flex flex-1 flex-col gap-1 justify-end">
                    <div
                      className="h-2.5 w-3/4 rounded-full shadow-xs"
                      style={{ backgroundColor: t.bubbleIn }}
                    />
                    <div
                      className="ml-auto h-2.5 w-2/3 rounded-full shadow-xs"
                      style={{ backgroundColor: t.bubbleOut }}
                    />
                  </div>
                  <div
                    className="h-4 w-4 rounded-full shrink-0 border border-white/40 shadow-xs"
                    style={{ backgroundColor: t.accent }}
                  />
                </div>
                <div
                  className="flex items-center justify-between gap-1 px-2.5 py-2"
                  style={{ backgroundColor: t.panel }}
                >
                  <div className="min-w-0">
                    <p
                      className="truncate text-[11.5px] font-semibold leading-tight"
                      style={{ color: t.text }}
                    >
                      {t.name}
                    </p>
                    <p
                      className="truncate text-[9.5px] leading-tight mt-0.5"
                      style={{ color: t.muted }}
                    >
                      {t.subtitle}
                    </p>
                  </div>
                  {active && (
                    <span
                      className="flex h-4 w-4 shrink-0 items-center justify-center rounded-full text-white"
                      style={{ backgroundColor: t.accent }}
                    >
                      <Check className="h-2.5 w-2.5" />
                    </span>
                  )}
                </div>
              </button>
            );
          })}
        </div>
      </div>

      {/* Security & Change Password */}
      <div className="space-y-3 border-t border-black/8 dark:border-white/8 pt-5">
        <div className="flex items-start gap-2.5 rounded-xl bg-[#1d6feb]/8 px-3.5 py-3">
          <ShieldCheck className="h-4 w-4 text-[#1d6feb] dark:text-[#60a5fa] shrink-0 mt-0.5" />
          <div className="text-xs text-[#334155] dark:text-[#cbd5e1]">
            <p className="font-semibold text-[#0f172a] dark:text-white">
              End-to-end encryption: {e2eeReady ? 'Device key ready' : 'Unavailable'}
            </p>
            <p className="mt-0.5 opacity-85">
              Uses browser Web Crypto (ECDH P-256 + AES-GCM 256) automatically in direct chats when both people have active device keys.
            </p>
          </div>
        </div>

        {hasPasswordProvider && (
          <form onSubmit={handleChangePassword} className="space-y-2.5 pt-1">
            <p className="flex items-center gap-1.5 text-xs font-semibold text-[#1d6feb] dark:text-[#60a5fa]">
              <KeyRound className="h-3.5 w-3.5" />
              Change password
            </p>
            <input
              type="password"
              value={currentPw}
              onChange={(e) => setCurrentPw(e.target.value)}
              placeholder="Current password"
              required
              className="w-full rounded-xl bg-[#f1f5f9] dark:bg-[#152334] px-3 py-2 text-sm text-[#0f172a] dark:text-white focus:outline-none focus:ring-2 focus:ring-[#1d6feb]"
            />
            <input
              type="password"
              value={newPw}
              onChange={(e) => setNewPw(e.target.value)}
              placeholder="New password (min 6 chars)"
              required
              className="w-full rounded-xl bg-[#f1f5f9] dark:bg-[#152334] px-3 py-2 text-sm text-[#0f172a] dark:text-white focus:outline-none focus:ring-2 focus:ring-[#1d6feb]"
            />
            {pwErr && <p className="text-xs text-red-500">{pwErr}</p>}
            {pwMsg && <p className="text-xs text-[#16a34a] dark:text-[#4ade80]">{pwMsg}</p>}
            <button
              type="submit"
              disabled={pwSaving}
              className="w-full rounded-xl bg-[#f1f5f9] dark:bg-[#152334] hover:bg-black/10 dark:hover:bg-white/10 px-4 py-2 text-xs font-semibold text-[#0f172a] dark:text-white cursor-pointer"
            >
              {pwSaving ? 'Updating...' : 'Update password'}
            </button>
          </form>
        )}
      </div>

      {/* Hidden Contacts Vault */}
      {hiddenEntries.length > 0 && (
        <div className="space-y-3 border-t border-black/8 dark:border-white/8 pt-5">
          <div className="flex items-center justify-between gap-2">
            <p className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#1d6feb] dark:text-[#60a5fa]">
              <Lock className="h-3.5 w-3.5" />
              Hidden contacts ({hiddenEntries.length})
            </p>
            {vaultCode && (
              <button
                type="button"
                onClick={() => setVaultCode('')}
                className="text-[11px] font-semibold text-[#64748b] hover:text-[#0f172a] dark:hover:text-white cursor-pointer"
              >
                Lock again
              </button>
            )}
          </div>
          <p className="text-xs text-[#64748b] dark:text-[#94a3b8]">
            Enter a contact&apos;s secret number below (or in the Chats/Contacts search bar) to reveal them.
          </p>
          <div className="relative">
            <input
              type={showVaultCode ? 'text' : 'password'}
              inputMode="numeric"
              value={vaultCode}
              onChange={(e) => setVaultCode(e.target.value.slice(0, 24))}
              placeholder="Enter secret number..."
              className="w-full rounded-xl bg-[#f1f5f9] dark:bg-[#152334] pl-3.5 pr-11 py-2 text-sm text-[#0f172a] dark:text-white placeholder-[#64748b] focus:outline-none focus:ring-2 focus:ring-[#1d6feb]"
            />
            <button
              type="button"
              onClick={() => setShowVaultCode((s) => !s)}
              aria-label={showVaultCode ? 'Hide secret number' : 'Show secret number'}
              className="absolute right-1.5 top-1/2 -translate-y-1/2 flex h-8 w-8 items-center justify-center rounded-lg text-[#64748b] hover:bg-black/5 dark:hover:bg-white/10 cursor-pointer"
            >
              {showVaultCode ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
            </button>
          </div>
          {unlockedHiddenEntries.length > 0 && (
            <div className="space-y-1.5 pt-1">
              {unlockedHiddenEntries.map((entry) => {
                const profile = usersById[entry.contactUid];
                const displayLabel = profile?.displayName || entry.nickname || 'Hidden contact';
                return (
                  <div
                    key={entry.contactUid}
                    className="flex items-center gap-2.5 rounded-xl bg-[#f1f5f9] dark:bg-[#152334] px-3 py-2"
                  >
                    <button
                      type="button"
                      onClick={() =>
                        onViewProfilePhoto({
                          name: displayLabel,
                          src: profile?.photoURL || '',
                          subtitle: profile?.username ? `@${profile.username}` : 'Hidden contact',
                        })
                      }
                      aria-label={`View ${displayLabel} photo`}
                      className="shrink-0 rounded-full cursor-pointer"
                    >
                      <Avatar name={displayLabel} src={profile?.photoURL || ''} size="sm" />
                    </button>
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-xs font-semibold text-[#0f172a] dark:text-white">
                        {displayLabel}
                      </p>
                      <p className="truncate text-[11px] text-[#64748b] dark:text-[#94a3b8]">
                        {profile?.username ? `@${profile.username}` : 'Saved contact'}
                      </p>
                    </div>
                    {profile && onStartDirect && (
                      <button
                        type="button"
                        onClick={() => {
                          setVaultCode('');
                          void onStartDirect(profile);
                        }}
                        aria-label={`Chat with ${displayLabel}`}
                        className="flex h-8 w-8 items-center justify-center rounded-lg text-[#1d6feb] hover:bg-[#1d6feb]/10 cursor-pointer"
                      >
                        <MessageSquare className="h-4 w-4" />
                      </button>
                    )}
                    <button
                      type="button"
                      disabled={vaultBusyUid === entry.contactUid}
                      onClick={async () => {
                        setVaultBusyUid(entry.contactUid);
                        try {
                          await onUnhideContact(entry.contactUid);
                        } finally {
                          setVaultBusyUid('');
                        }
                      }}
                      className="inline-flex items-center gap-1 rounded-lg bg-white dark:bg-[#0d1826] px-2.5 py-1 text-[11px] font-semibold text-[#1d6feb] hover:opacity-90 cursor-pointer disabled:opacity-50"
                    >
                      <Eye className="h-3.5 w-3.5" />
                      Unhide
                    </button>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* Blocked Users Management */}
      {Object.keys(blockedUsers).length > 0 && (
        <div className="space-y-2.5 border-t border-black/8 dark:border-white/8 pt-5">
          <p className="text-xs font-semibold text-[#1d6feb] dark:text-[#60a5fa]">
            Blocked accounts ({Object.keys(blockedUsers).length})
          </p>
          <div className="space-y-1.5">
            {Object.values(blockedUsers).map((entry) => (
              <div
                key={entry.blockedUid}
                className="flex items-center justify-between rounded-xl bg-[#f1f5f9] dark:bg-[#152334] px-3 py-2"
              >
                <span className="truncate text-xs font-medium text-[#0f172a] dark:text-white">
                  {entry.displayName || 'Blocked user'}
                </span>
                <button
                  type="button"
                  onClick={() => unblockUser(me.uid, entry.blockedUid)}
                  className="text-xs font-semibold text-[#1d6feb] hover:underline cursor-pointer"
                >
                  Unblock
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Invite & Logout */}
      <div className="space-y-2 border-t border-black/8 dark:border-white/8 pt-5 pb-4">
        <PWAInstallButton label="Install It (Add to Home Screen)" fullWidth />
        <button
          type="button"
          onClick={onOpenInvite}
          className="flex w-full items-center justify-center gap-2 rounded-xl bg-[#0f2942] dark:bg-[#152334] hover:opacity-95 px-4 py-2.5 text-sm font-semibold text-white transition-opacity cursor-pointer"
        >
          <Share2 className="h-4 w-4" />
          Invite via WhatsApp, SMS, or link
        </button>

        <button
          type="button"
          onClick={onSignOut}
          className="flex w-full items-center justify-center gap-2 rounded-xl px-4 py-2.5 text-sm font-semibold text-red-600 dark:text-red-400 hover:bg-red-500/10 transition-colors cursor-pointer"
        >
          <LogOut className="h-4 w-4" />
          Log out (sets status Offline)
        </button>
        <p className="text-center text-[11px] text-[#64748b] dark:text-[#94a3b8]">
          Logging out removes you from Online Users immediately. Your account and messages stay saved.
        </p>
      </div>
    </div>
  );
};
