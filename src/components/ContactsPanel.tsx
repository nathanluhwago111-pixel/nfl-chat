import React, { useMemo, useState } from 'react';
import {
  Ban,
  Flag,
  MessageSquare,
  Phone,
  Search,
  Share2,
  UserMinus,
  UserPlus,
  Video,
  X,
} from 'lucide-react';
import {
  addContact,
  blockUser,
  removeContact,
  submitUserReport,
  unblockUser,
} from '../lib/chatService';
import { formatRelativeTime, isUserActivelyOnline } from '../lib/media';
import type {
  BlockedEntry,
  CallMode,
  ContactEntry,
  ReportReason,
  UserProfile,
} from '../lib/types';
import { Avatar } from './Avatar';
import { FounderBadge } from './FounderBadge';

interface ContactsPanelProps {
  me: UserProfile;
  directory: UserProfile[];
  savedContacts: Record<string, ContactEntry>;
  blockedUsers: Record<string, BlockedEntry>;
  onStartDirect: (user: UserProfile) => Promise<void>;
  onStartCall: (peer: UserProfile, mode: CallMode) => void;
  onOpenInvite: () => void;
}

export const ContactsPanel: React.FC<ContactsPanelProps> = ({
  me,
  directory,
  savedContacts,
  blockedUsers,
  onStartDirect,
  onStartCall,
  onOpenInvite,
}) => {
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState<'all' | 'online' | 'saved'>('all');
  const [viewingUser, setViewingUser] = useState<UserProfile | null>(null);
  const [reportingUser, setReportingUser] = useState<UserProfile | null>(null);
  const [reportReason, setReportReason] = useState<ReportReason>('spam');
  const [reportDetails, setReportDetails] = useState('');
  const [reportStatus, setReportStatus] = useState('');
  const [busyUid, setBusyUid] = useState('');

  const founder = useMemo(
    () => directory.find((u) => u.isFounder) || null,
    [directory]
  );

  const others = useMemo(() => {
    const q = search.trim().toLowerCase().replace(/^@/, '');
    return directory
      .filter((u) => u.uid !== me.uid && !blockedUsers[u.uid])
      .filter((u) => {
        if (filter === 'online' && !isUserActivelyOnline(u)) return false;
        if (filter === 'saved' && !savedContacts[u.uid]) return false;
        if (!q) return true;
        return (
          u.displayNameLower.includes(q) ||
          (u.usernameLower || '').includes(q) ||
          (u.showPhone && (u.phone || '').toLowerCase().includes(q)) ||
          (u.about || '').toLowerCase().includes(q)
        );
      })
      .sort((a, b) => {
        if (a.isFounder && !b.isFounder) return -1;
        if (!a.isFounder && b.isFounder) return 1;
        const aOn = isUserActivelyOnline(a) ? 1 : 0;
        const bOn = isUserActivelyOnline(b) ? 1 : 0;
        if (aOn !== bOn) return bOn - aOn;
        return a.displayName.localeCompare(b.displayName);
      });
  }, [directory, me.uid, blockedUsers, search, filter, savedContacts]);

  const onlineUsers = useMemo(
    () =>
      directory.filter(
        (u) => u.uid !== me.uid && !blockedUsers[u.uid] && isUserActivelyOnline(u)
      ),
    [directory, me.uid, blockedUsers]
  );

  const toggleContact = async (user: UserProfile) => {
    setBusyUid(user.uid);
    try {
      if (savedContacts[user.uid]) {
        await removeContact(me.uid, user.uid);
      } else {
        await addContact(me.uid, user.uid, user.displayName);
      }
    } finally {
      setBusyUid('');
    }
  };

  const handleToggleBlock = async (user: UserProfile) => {
    setBusyUid(user.uid);
    try {
      if (blockedUsers[user.uid]) {
        await unblockUser(me.uid, user.uid);
      } else {
        await blockUser(me.uid, user.uid, user.displayName);
        setViewingUser(null);
      }
    } finally {
      setBusyUid('');
    }
  };

  const handleSendReport = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!reportingUser) return;
    setBusyUid(reportingUser.uid);
    setReportStatus('');
    try {
      await submitUserReport(me.uid, reportingUser.uid, reportReason, reportDetails);
      setReportStatus('Report submitted privately for review.');
      setReportDetails('');
      window.setTimeout(() => {
        setReportingUser(null);
        setReportStatus('');
      }, 1300);
    } catch (err) {
      setReportStatus(err instanceof Error ? err.message : 'Unable to send report.');
    } finally {
      setBusyUid('');
    }
  };

  return (
    <div className="flex h-full flex-col">
      {/* Search & Invite CTA */}
      <div className="px-3 pt-3 pb-2 space-y-2.5">
        <div className="flex items-center gap-2 rounded-xl bg-[#f1f5f9] dark:bg-[#152334] px-3 py-2">
          <Search className="h-4 w-4 text-[#64748b] shrink-0" />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Discover name, @username, or bio"
            className="w-full bg-transparent text-sm text-[#0f172a] dark:text-[#e8eef6] placeholder-[#64748b] focus:outline-none"
          />
        </div>

        <div className="flex items-center gap-1 p-1 rounded-lg bg-[#f1f5f9] dark:bg-[#152334]">
          {(
            [
              { id: 'all', label: 'Discover' },
              { id: 'online', label: `Online (${onlineUsers.length})` },
              { id: 'saved', label: 'Saved' },
            ] as const
          ).map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => setFilter(item.id)}
              className={`flex-1 rounded-md py-1.5 text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
                filter === item.id
                  ? 'bg-white dark:bg-[#0d1826] text-[#0f172a] dark:text-white'
                  : 'text-[#64748b] dark:text-[#94a3b8]'
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>

        <button
          type="button"
          onClick={onOpenInvite}
          className="flex w-full items-center justify-center gap-2 rounded-xl bg-[#0f2942] dark:bg-[#1d6feb]/15 text-white dark:text-[#60a5fa] hover:opacity-95 px-3 py-2.5 text-xs font-semibold transition-opacity cursor-pointer"
        >
          <Share2 className="h-4 w-4" />
          Invite friends &amp; track referrals
        </button>
      </div>

      {/* Pinned Verified Founder Card — Always visible even when offline */}
      {filter === 'all' && !search && founder && founder.uid !== me.uid && !blockedUsers[founder.uid] && (
        <div className="px-3 pb-2">
          <div className="rounded-xl border border-[#f59e0b]/35 bg-[#f59e0b]/10 p-3">
            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={() => setViewingUser(founder)}
                className="flex flex-1 items-center gap-3 min-w-0 text-left cursor-pointer"
              >
                <Avatar
                  name={founder.displayName}
                  src={founder.photoURL}
                  size="md"
                  online={isUserActivelyOnline(founder)}
                />
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5 flex-wrap">
                    <p className="truncate text-[14px] font-bold text-[#0f172a] dark:text-white">
                      {founder.displayName}
                    </p>
                    <FounderBadge compact />
                  </div>
                  <p className="truncate text-[11px] text-[#64748b] dark:text-[#cbd5e1]">
                    @{founder.username || 'founder'} ·{' '}
                    {isUserActivelyOnline(founder) ? 'Online now' : 'Available to message anytime'}
                  </p>
                </div>
              </button>
              <button
                type="button"
                onClick={() => onStartDirect(founder)}
                className="shrink-0 rounded-lg bg-[#1d6feb] hover:bg-[#1558c4] px-3 py-1.5 text-xs font-semibold text-white cursor-pointer"
              >
                Message
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Live Online Strip */}
      {filter === 'all' && !search && onlineUsers.length > 0 && (
        <div className="px-3 pt-1 pb-2 border-b border-black/6 dark:border-white/6">
          <p className="px-1 text-[11px] font-semibold text-[#1d6feb] dark:text-[#60a5fa] mb-2">
            Online right now · {onlineUsers.length}
          </p>
          <div className="flex gap-3 overflow-x-auto pb-1 thin-scroll">
            {onlineUsers.map((user) => (
              <button
                key={user.uid}
                type="button"
                onClick={() => onStartDirect(user)}
                className="flex flex-col items-center gap-1 w-14 shrink-0 cursor-pointer"
              >
                <Avatar name={user.displayName} src={user.photoURL} size="md" online />
                <span className="w-full truncate text-center text-[11px] font-medium text-[#0f172a] dark:text-[#e8eef6]">
                  {user.displayName.split(' ')[0]}
                </span>
              </button>
            ))}
          </div>
        </div>
      )}

      {/* List */}
      <div className="flex-1 overflow-y-auto thin-scroll px-2 pb-20 md:pb-4 pt-2">
        {others.length === 0 ? (
          <div className="px-5 py-10 text-center">
            <p className="text-sm font-medium text-[#0f172a] dark:text-white">
              {filter === 'online'
                ? 'No other users online right now'
                : filter === 'saved'
                  ? 'No saved contacts yet'
                  : 'No registered users match'}
            </p>
            <p className="mt-1.5 text-xs text-[#64748b] dark:text-[#94a3b8]">
              {filter === 'online'
                ? 'Users disappear from this list immediately when they log out or close their session.'
                : 'Share an invite link on WhatsApp or SMS to connect with friends on NFL Chatter.'}
            </p>
          </div>
        ) : (
          <div className="space-y-0.5">
            {others.map((user) => {
              const online = isUserActivelyOnline(user);
              const isSaved = Boolean(savedContacts[user.uid]);
              return (
                <div
                  key={user.uid}
                  className="flex items-center gap-3 rounded-xl px-2.5 py-2.5 hover:bg-black/5 dark:hover:bg-white/5 transition-colors"
                >
                  <button
                    type="button"
                    onClick={() => setViewingUser(user)}
                    className="flex flex-1 items-center gap-3 min-w-0 text-left cursor-pointer"
                  >
                    <Avatar name={user.displayName} src={user.photoURL} size="md" online={online} />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5">
                        <p className="truncate text-[14.5px] font-semibold text-[#0f172a] dark:text-white">
                          {user.displayName}
                        </p>
                        {user.isFounder && <FounderBadge compact />}
                      </div>
                      <p className="truncate text-xs text-[#64748b] dark:text-[#94a3b8]">
                        @{user.username || 'user'} ·{' '}
                        <span className={online ? 'text-[#16a34a] dark:text-[#4ade80] font-medium' : ''}>
                          {online
                            ? 'Online'
                            : user.showLastSeen && user.lastSeen
                              ? `Offline · ${formatRelativeTime(user.lastSeen.toDate())}`
                              : 'Offline'}
                        </span>
                      </p>
                    </div>
                  </button>
                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      disabled={busyUid === user.uid}
                      onClick={() => toggleContact(user)}
                      title={isSaved ? 'Remove from contacts' : 'Add to contacts'}
                      aria-label={isSaved ? 'Remove from contacts' : 'Add to contacts'}
                      className={`flex h-9 w-9 items-center justify-center rounded-lg transition-colors cursor-pointer ${
                        isSaved
                          ? 'text-[#f59e0b] hover:bg-[#f59e0b]/10'
                          : 'text-[#64748b] hover:bg-black/5 dark:hover:bg-white/10'
                      }`}
                    >
                      {isSaved ? <UserMinus className="h-4 w-4" /> : <UserPlus className="h-4 w-4" />}
                    </button>
                    <button
                      type="button"
                      onClick={() => onStartDirect(user)}
                      title={`Message ${user.displayName}`}
                      aria-label={`Message ${user.displayName}`}
                      className="flex h-9 w-9 items-center justify-center rounded-lg text-[#1d6feb] dark:text-[#60a5fa] hover:bg-[#1d6feb]/10 transition-colors cursor-pointer"
                    >
                      <MessageSquare className="h-4 w-4" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Contact / Founder Profile Modal */}
      {viewingUser && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4">
          <div className="w-full max-w-sm overflow-hidden rounded-2xl bg-white dark:bg-[#0d1826] border border-black/10 dark:border-white/10 animate-sheet-up">
            <div className="flex items-center justify-end px-4 pt-3">
              <button
                type="button"
                onClick={() => setViewingUser(null)}
                aria-label="Close profile"
                className="flex h-9 w-9 items-center justify-center rounded-lg text-[#64748b] hover:bg-black/5 dark:hover:bg-white/10 cursor-pointer"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <div className="px-6 pb-6 text-center">
              <div className="flex justify-center">
                <Avatar
                  name={viewingUser.displayName}
                  src={viewingUser.photoURL}
                  size="xl"
                  online={isUserActivelyOnline(viewingUser)}
                />
              </div>
              <div className="mt-4 flex items-center justify-center gap-2 flex-wrap">
                <h3 className="text-xl font-bold text-[#0f172a] dark:text-white">
                  {viewingUser.displayName}
                </h3>
                {viewingUser.isFounder && <FounderBadge />}
              </div>
              <p className="text-sm text-[#1d6feb] dark:text-[#60a5fa]">
                @{viewingUser.username || 'nfl_user'}
              </p>
              <p className="mt-1 text-xs text-[#64748b] dark:text-[#94a3b8]">
                {isUserActivelyOnline(viewingUser)
                  ? 'Online now'
                  : viewingUser.showLastSeen && viewingUser.lastSeen
                    ? `Offline · Last seen ${formatRelativeTime(viewingUser.lastSeen.toDate())}`
                    : 'Offline'}
              </p>

              {viewingUser.about && (
                <p className="mt-4 rounded-xl bg-[#f1f5f9] dark:bg-[#152334] px-4 py-3 text-sm text-[#334155] dark:text-[#cbd5e1]">
                  {viewingUser.about}
                </p>
              )}

              {viewingUser.showPhone && viewingUser.phone && (
                <p className="mt-3 text-xs font-mono-tabular text-[#64748b] dark:text-[#94a3b8]">
                  Phone: {viewingUser.phone}
                </p>
              )}

              <div className="mt-6 grid grid-cols-3 gap-2">
                <button
                  type="button"
                  onClick={() => {
                    onStartDirect(viewingUser);
                    setViewingUser(null);
                  }}
                  className="flex flex-col items-center gap-1.5 rounded-xl bg-[#1d6feb] hover:bg-[#1558c4] py-3 text-xs font-semibold text-white cursor-pointer"
                >
                  <MessageSquare className="h-4 w-4" />
                  Message
                </button>
                <button
                  type="button"
                  onClick={() => {
                    onStartCall(viewingUser, 'audio');
                    setViewingUser(null);
                  }}
                  className="flex flex-col items-center gap-1.5 rounded-xl bg-[#f1f5f9] dark:bg-[#152334] hover:bg-black/10 dark:hover:bg-white/10 py-3 text-xs font-semibold text-[#0f172a] dark:text-white cursor-pointer"
                >
                  <Phone className="h-4 w-4 text-[#1d6feb] dark:text-[#60a5fa]" />
                  Voice
                </button>
                <button
                  type="button"
                  onClick={() => {
                    onStartCall(viewingUser, 'video');
                    setViewingUser(null);
                  }}
                  className="flex flex-col items-center gap-1.5 rounded-xl bg-[#f1f5f9] dark:bg-[#152334] hover:bg-black/10 dark:hover:bg-white/10 py-3 text-xs font-semibold text-[#0f172a] dark:text-white cursor-pointer"
                >
                  <Video className="h-4 w-4 text-[#f59e0b]" />
                  Video
                </button>
              </div>

              {!viewingUser.isFounder && (
                <div className="mt-4 flex items-center justify-center gap-4 border-t border-black/8 dark:border-white/8 pt-4">
                  <button
                    type="button"
                    disabled={busyUid === viewingUser.uid}
                    onClick={() => handleToggleBlock(viewingUser)}
                    className="inline-flex items-center gap-1.5 text-xs font-semibold text-red-500 hover:underline cursor-pointer"
                  >
                    <Ban className="h-3.5 w-3.5" />
                    {blockedUsers[viewingUser.uid] ? 'Unblock' : 'Block'}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setReportingUser(viewingUser);
                      setViewingUser(null);
                    }}
                    className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#64748b] dark:text-[#94a3b8] hover:text-[#0f172a] dark:hover:text-white cursor-pointer"
                  >
                    <Flag className="h-3.5 w-3.5" />
                    Report
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Safety Report Modal */}
      {reportingUser && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 backdrop-blur-sm p-4">
          <form
            onSubmit={handleSendReport}
            className="w-full max-w-sm rounded-2xl bg-white dark:bg-[#0d1826] border border-black/10 dark:border-white/10 p-5 space-y-4 animate-sheet-up"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-[#0f172a] dark:text-white">
                Report {reportingUser.displayName}
              </h3>
              <button
                type="button"
                onClick={() => setReportingUser(null)}
                className="flex h-8 w-8 items-center justify-center rounded-lg text-[#64748b] hover:bg-black/5 dark:hover:bg-white/10 cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div>
              <label className="block text-xs font-semibold text-[#64748b] dark:text-[#94a3b8] mb-1">
                Reason
              </label>
              <select
                value={reportReason}
                onChange={(e) => setReportReason(e.target.value as ReportReason)}
                className="w-full rounded-xl bg-[#f1f5f9] dark:bg-[#152334] px-3 py-2 text-sm text-[#0f172a] dark:text-white focus:outline-none focus:ring-2 focus:ring-[#1d6feb]"
              >
                <option value="spam">Spam or scam</option>
                <option value="harassment">Harassment or abuse</option>
                <option value="impersonation">Impersonation</option>
                <option value="inappropriate">Inappropriate content</option>
                <option value="other">Other safety concern</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold text-[#64748b] dark:text-[#94a3b8] mb-1">
                Details (optional)
              </label>
              <textarea
                rows={3}
                value={reportDetails}
                onChange={(e) => setReportDetails(e.target.value.slice(0, 500))}
                placeholder="Describe what happened..."
                className="w-full resize-none rounded-xl bg-[#f1f5f9] dark:bg-[#152334] px-3 py-2 text-sm text-[#0f172a] dark:text-white focus:outline-none focus:ring-2 focus:ring-[#1d6feb]"
              />
            </div>
            {reportStatus && (
              <p className="text-xs font-medium text-[#16a34a] dark:text-[#4ade80]">
                {reportStatus}
              </p>
            )}
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setReportingUser(null)}
                className="rounded-xl px-4 py-2 text-xs font-semibold text-[#64748b] hover:bg-black/5 dark:hover:bg-white/10 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={busyUid === reportingUser.uid}
                className="rounded-xl bg-red-600 hover:bg-red-700 disabled:opacity-60 px-4 py-2 text-xs font-semibold text-white cursor-pointer"
              >
                Submit report
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
