import React, { useMemo, useState } from 'react';
import { Bookmark, Check, Lock, Search, Users, X } from 'lucide-react';
import { hashSecretCode, isUserActivelyOnline } from '../lib/media';
import type { ContactEntry, UserProfile } from '../lib/types';
import { Avatar } from './Avatar';

interface NewChatModalProps {
  me: UserProfile;
  directory: UserProfile[];
  savedContacts: Record<string, ContactEntry>;
  onClose: () => void;
  onStartDirect: (user: UserProfile) => Promise<void>;
  onCreateGroup: (
    name: string,
    description: string,
    memberUids: string[],
    avatarURL: string
  ) => Promise<void>;
}

export const NewChatModal: React.FC<NewChatModalProps> = ({
  me,
  directory,
  savedContacts,
  onClose,
  onStartDirect,
  onCreateGroup,
}) => {
  const [mode, setMode] = useState<'direct' | 'group'>('direct');
  const [search, setSearch] = useState('');
  const [groupName, setGroupName] = useState('');
  const [groupDesc, setGroupDesc] = useState('');
  const [groupAvatar, setGroupAvatar] = useState('');
  const [selectedUids, setSelectedUids] = useState<string[]>([]);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');

  const { others, unlockedHidden } = useMemo(() => {
    const q = search.trim().toLowerCase().replace(/^@/, '');
    const probeHash = hashSecretCode(me.uid, search);
    const unlocked = probeHash
      ? directory.filter((u) => {
          const entry = savedContacts[u.uid];
          return entry?.hidden && entry.secretHash === probeHash;
        })
      : [];
    const list = directory
      .filter((u) => u.uid !== me.uid && !savedContacts[u.uid]?.hidden)
      .filter(
        (u) =>
          !q ||
          u.displayNameLower.includes(q) ||
          (u.usernameLower || '').includes(q) ||
          (u.showPhone && (u.phone || '').toLowerCase().includes(q)) ||
          (u.about || '').toLowerCase().includes(q)
      )
      .sort((a, b) => Number(isUserActivelyOnline(b)) - Number(isUserActivelyOnline(a)));
    return { others: list, unlockedHidden: unlocked };
  }, [directory, me.uid, search, savedContacts]);

  const toggleMember = (uid: string) => {
    setSelectedUids((prev) =>
      prev.includes(uid) ? prev.filter((id) => id !== uid) : prev.length < 19 ? [...prev, uid] : prev
    );
  };

  const handleCreateGroup = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    if (!groupName.trim()) {
      setError('Enter a group name.');
      return;
    }
    setSubmitting(true);
    try {
      await onCreateGroup(groupName, groupDesc, selectedUids, groupAvatar);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to create group.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4">
      <div className="flex max-h-[85vh] w-full max-w-md flex-col overflow-hidden rounded-2xl bg-white dark:bg-[#0d1826] border border-black/10 dark:border-white/10 animate-sheet-up">
        <div className="flex items-center justify-between px-4 py-3.5 border-b border-black/8 dark:border-white/8">
          <div className="flex items-center gap-1 p-1 rounded-lg bg-[#f1f5f9] dark:bg-[#152334]">
            <button
              type="button"
              onClick={() => setMode('direct')}
              className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                mode === 'direct'
                  ? 'bg-white dark:bg-[#0d1826] text-[#0f172a] dark:text-white'
                  : 'text-[#64748b] dark:text-[#94a3b8]'
              }`}
            >
              New chat
            </button>
            <button
              type="button"
              onClick={() => setMode('group')}
              className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                mode === 'group'
                  ? 'bg-white dark:bg-[#0d1826] text-[#0f172a] dark:text-white'
                  : 'text-[#64748b] dark:text-[#94a3b8]'
              }`}
            >
              New group
            </button>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close modal"
            className="flex h-9 w-9 items-center justify-center rounded-lg text-[#64748b] hover:bg-black/5 dark:hover:bg-white/10 cursor-pointer"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {mode === 'group' && (
          <div className="px-4 pt-4 space-y-2.5 border-b border-black/8 dark:border-white/8 pb-4">
            <input
              value={groupName}
              onChange={(e) => setGroupName(e.target.value.slice(0, 80))}
              placeholder="Group name"
              className="w-full rounded-xl bg-[#f1f5f9] dark:bg-[#152334] px-3 py-2 text-sm text-[#0f172a] dark:text-white placeholder-[#64748b] focus:outline-none focus:ring-2 focus:ring-[#1d6feb]"
            />
            <input
              value={groupDesc}
              onChange={(e) => setGroupDesc(e.target.value.slice(0, 240))}
              placeholder="Description (optional)"
              className="w-full rounded-xl bg-[#f1f5f9] dark:bg-[#152334] px-3 py-2 text-sm text-[#0f172a] dark:text-white placeholder-[#64748b] focus:outline-none focus:ring-2 focus:ring-[#1d6feb]"
            />
            <input
              value={groupAvatar}
              onChange={(e) => setGroupAvatar(e.target.value.slice(0, 1500))}
              placeholder="Group photo URL (optional)"
              className="w-full rounded-xl bg-[#f1f5f9] dark:bg-[#152334] px-3 py-2 text-sm text-[#0f172a] dark:text-white placeholder-[#64748b] focus:outline-none focus:ring-2 focus:ring-[#1d6feb]"
            />
          </div>
        )}

        <div className="px-4 py-3">
          <div className="flex items-center gap-2 rounded-xl bg-[#f1f5f9] dark:bg-[#152334] px-3 py-2">
            <Search className="h-4 w-4 text-[#64748b] shrink-0" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search name, @username, or phone"
              className="w-full bg-transparent text-sm text-[#0f172a] dark:text-white placeholder-[#64748b] focus:outline-none"
            />
          </div>
        </div>

        <div className="flex-1 overflow-y-auto thin-scroll px-2 pb-3">
          {mode === 'direct' && (
            <button
              type="button"
              disabled={submitting}
              onClick={async () => {
                setSubmitting(true);
                try {
                  await onStartDirect(me);
                  onClose();
                } finally {
                  setSubmitting(false);
                }
              }}
              className="flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left hover:bg-black/5 dark:hover:bg-white/5 transition-colors cursor-pointer"
            >
              <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-[#1d6feb] text-white">
                <Bookmark className="h-5 w-5" />
              </div>
              <div className="min-w-0 flex-1">
                <p className="text-[14.5px] font-semibold text-[#0f172a] dark:text-white">
                  Saved Messages (You)
                </p>
                <p className="text-xs text-[#64748b] dark:text-[#94a3b8]">
                  Personal notes, voice memos, and saved files
                </p>
              </div>
            </button>
          )}

          {unlockedHidden.length > 0 && (
            <div className="mb-2 rounded-xl border border-[#1d6feb]/30 bg-[#1d6feb]/8 p-2 space-y-1">
              <p className="inline-flex items-center gap-1.5 px-1 text-[11px] font-semibold text-[#1d6feb] dark:text-[#60a5fa]">
                <Lock className="h-3 w-3" />
                Hidden contacts unlocked
              </p>
              {unlockedHidden.map((user) => {
                const online = isUserActivelyOnline(user);
                return (
                  <button
                    key={user.uid}
                    type="button"
                    disabled={submitting}
                    onClick={async () => {
                      if (mode === 'group') {
                        toggleMember(user.uid);
                        return;
                      }
                      setSubmitting(true);
                      try {
                        await onStartDirect(user);
                        onClose();
                      } finally {
                        setSubmitting(false);
                      }
                    }}
                    className="flex w-full items-center gap-3 rounded-xl px-3 py-2 text-left hover:bg-black/5 dark:hover:bg-white/5 transition-colors cursor-pointer"
                  >
                    <Avatar name={user.displayName} src={user.photoURL} size="md" online={online} />
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-[14.5px] font-semibold text-[#0f172a] dark:text-white">
                        {user.displayName}
                      </p>
                      <p className="truncate text-xs text-[#64748b] dark:text-[#94a3b8]">
                        @{user.username || 'nfl_user'} · Hidden contact
                      </p>
                    </div>
                  </button>
                );
              })}
            </div>
          )}

          {others.length === 0 ? (
            unlockedHidden.length === 0 && (
              <div className="px-4 py-8 text-center">
                <Users className="mx-auto h-7 w-7 text-[#64748b]" />
                <p className="mt-2 text-sm text-[#64748b] dark:text-[#94a3b8]">
                  No other registered users found yet. Invite friends using WhatsApp or SMS so they appear here.
                </p>
              </div>
            )
          ) : (
            <div className="mt-1 space-y-0.5">
              {others.map((user) => {
                const checked = selectedUids.includes(user.uid);
                const online = isUserActivelyOnline(user);
                return (
                  <button
                    key={user.uid}
                    type="button"
                    disabled={submitting}
                    onClick={async () => {
                      if (mode === 'group') {
                        toggleMember(user.uid);
                        return;
                      }
                      setSubmitting(true);
                      try {
                        await onStartDirect(user);
                        onClose();
                      } finally {
                        setSubmitting(false);
                      }
                    }}
                    className="flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left hover:bg-black/5 dark:hover:bg-white/5 transition-colors cursor-pointer"
                  >
                    <Avatar name={user.displayName} src={user.photoURL} size="md" online={online} />
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-[14.5px] font-semibold text-[#0f172a] dark:text-white">
                        {user.displayName}
                      </p>
                      <p className="truncate text-xs text-[#64748b] dark:text-[#94a3b8]">
                        @{user.username || 'nfl_user'} · {online ? 'Online' : 'Offline'}
                      </p>
                    </div>
                    {mode === 'group' && (
                      <div
                        className={`flex h-5 w-5 items-center justify-center rounded-full border ${
                          checked
                            ? 'bg-[#1d6feb] border-[#1d6feb] text-white'
                            : 'border-[#64748b]/50'
                        }`}
                      >
                        {checked && <Check className="h-3.5 w-3.5" />}
                      </div>
                    )}
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {mode === 'group' && (
          <form
            onSubmit={handleCreateGroup}
            className="border-t border-black/8 dark:border-white/8 px-4 py-3 flex items-center justify-between gap-3"
          >
            <div className="text-xs text-[#64748b] dark:text-[#94a3b8]">
              {error ? (
                <span className="text-red-500">{error}</span>
              ) : (
                <span>
                  {selectedUids.length} member{selectedUids.length === 1 ? '' : 's'} selected
                </span>
              )}
            </div>
            <button
              type="submit"
              disabled={submitting}
              className="rounded-xl bg-[#1d6feb] hover:bg-[#1558c4] disabled:opacity-60 px-4 py-2 text-xs font-semibold text-white transition-colors cursor-pointer whitespace-nowrap"
            >
              {submitting ? 'Creating...' : 'Create group'}
            </button>
          </form>
        )}
      </div>
    </div>
  );
};
