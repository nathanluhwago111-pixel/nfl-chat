import React from 'react';
import { Phone, Video, ArrowDownLeft, ArrowUpRight, PhoneMissed } from 'lucide-react';
import { formatChatListTime, formatDuration } from '../lib/media';
import type { CallDoc, CallMode, ContactEntry, UserProfile } from '../lib/types';
import { Avatar } from './Avatar';
import { NathanAiIcon } from './NathanAiIcon';
import type { ProfilePhotoTarget } from './ProfilePhotoViewerModal';

interface CallsPanelProps {
  me: UserProfile;
  calls: CallDoc[];
  usersById: Record<string, UserProfile>;
  savedContacts: Record<string, ContactEntry>;
  onStartCall: (peer: UserProfile, chatId: string, mode: CallMode) => void;
  onViewProfilePhoto: (target: ProfilePhotoTarget) => void;
  onStartNathanVoiceCall?: () => void;
}

export const CallsPanel: React.FC<CallsPanelProps> = ({
  me,
  calls,
  usersById,
  savedContacts,
  onStartCall,
  onViewProfilePhoto,
  onStartNathanVoiceCall,
}) => {
  const visibleCalls = calls.filter((call) => {
    const peerId = call.callerId === me.uid ? call.calleeId : call.callerId;
    return !savedContacts[peerId]?.hidden;
  });

  return (
    <div className="flex-1 overflow-y-auto thin-scroll px-2 py-2">
      {onStartNathanVoiceCall && (
        <div className="mb-2 flex items-center gap-3 rounded-xl border border-[#06b6d4]/25 bg-gradient-to-r from-[#10c998]/10 via-[#06b6d4]/10 to-[#7c3aed]/10 px-2.5 py-2.5">
          <NathanAiIcon size="lg" />
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1.5">
              <p className="truncate text-[15px] font-bold text-[#111b21] dark:text-[#e9edef]">
                Nathan AI
              </p>
              <span className="rounded bg-[#06b6d4]/20 px-1.5 py-0.5 text-[9px] font-bold text-[#0284c7] dark:text-[#38bdf8]">
                LIVE
              </span>
            </div>
            <p className="truncate text-[12px] text-[#667781] dark:text-[#8696a0]">
              Instant live voice call — picks up right away
            </p>
          </div>
          <button
            type="button"
            onClick={onStartNathanVoiceCall}
            aria-label="Call Nathan AI live"
            className="flex h-10 shrink-0 items-center gap-1.5 rounded-full bg-gradient-to-r from-[#10c998] to-[#06b6d4] px-3.5 text-xs font-semibold text-white shadow-sm hover:opacity-95 transition-opacity cursor-pointer"
          >
            <Phone className="h-4 w-4" />
            <span>Call</span>
          </button>
        </div>
      )}

      {visibleCalls.length === 0 ? (
        <div className="flex flex-col items-center justify-center px-8 py-12 text-center">
          <div className="flex h-14 w-14 items-center justify-center rounded-full bg-black/5 dark:bg-white/5 text-[#667781] dark:text-[#8696a0]">
            <Phone className="h-6 w-6" />
          </div>
          <h3 className="mt-4 text-base font-semibold text-[#111b21] dark:text-[#e9edef]">
            No recent calls
          </h3>
          <p className="mt-1.5 text-sm text-[#667781] dark:text-[#8696a0]">
            Open any direct conversation to start a voice or video call, or call Nathan AI above.
          </p>
        </div>
      ) : (
        visibleCalls.map((call) => {
        const isOutgoing = call.callerId === me.uid;
        const peerId = isOutgoing ? call.calleeId : call.callerId;
        const peerName = isOutgoing ? call.calleeName : call.callerName;
        const peerPhoto = isOutgoing ? call.calleePhotoURL : call.callerPhotoURL;
        const missed = !isOutgoing && (call.status === 'missed' || call.status === 'declined');
        const peerProfile: UserProfile = usersById[peerId] || {
          uid: peerId,
          displayName: peerName,
          displayNameLower: peerName.toLowerCase(),
          username: peerName.toLowerCase().replace(/\s+/g, '_').slice(0, 32),
          usernameLower: peerName.toLowerCase().replace(/\s+/g, '_').slice(0, 32),
          phone: '',
          showPhone: false,
          showLastSeen: true,
          photoURL: peerPhoto,
          about: '',
          discoverable: true,
          isOnline: false,
          sessionActive: false,
          lastHeartbeatAt: null,
          lastSeen: null,
          publicKeyJwk: '',
          createdAt: null,
          updatedAt: null,
        };

        return (
          <div
            key={call.id}
            className="flex items-center gap-3 rounded-xl px-2.5 py-2.5 hover:bg-black/5 dark:hover:bg-white/5 transition-colors"
          >
            <button
              type="button"
              onClick={() =>
                onViewProfilePhoto({
                  name: peerName,
                  src: peerPhoto,
                  subtitle: peerProfile.username ? `@${peerProfile.username}` : undefined,
                })
              }
              aria-label={`View ${peerName} photo`}
              className="shrink-0 rounded-full cursor-pointer"
            >
              <Avatar name={peerName} src={peerPhoto} size="lg" />
            </button>
            <div className="min-w-0 flex-1 border-b border-black/6 dark:border-white/6 pb-2.5">
              <div className="flex items-center justify-between gap-2">
                <p
                  className={`truncate text-[15px] font-medium ${
                    missed ? 'text-red-500' : 'text-[#111b21] dark:text-[#e9edef]'
                  }`}
                >
                  {peerName}
                </p>
                <span className="shrink-0 text-xs font-mono-tabular text-[#667781] dark:text-[#8696a0]">
                  {formatChatListTime(call.createdAt?.toDate?.() || null)}
                </span>
              </div>
              <div className="mt-0.5 flex items-center gap-1.5 text-[13px] text-[#667781] dark:text-[#8696a0]">
                {missed ? (
                  <PhoneMissed className="h-3.5 w-3.5 text-red-500 shrink-0" />
                ) : isOutgoing ? (
                  <ArrowUpRight className="h-3.5 w-3.5 text-[#1d6feb] shrink-0" />
                ) : (
                  <ArrowDownLeft className="h-3.5 w-3.5 text-[#1d6feb] shrink-0" />
                )}
                <span>{isOutgoing ? 'Outgoing' : missed ? 'Missed' : 'Incoming'}</span>
                <span aria-hidden="true">·</span>
                <span>{call.mode === 'video' ? 'Video' : 'Voice'}</span>
                {call.durationSec > 0 && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className="font-mono-tabular">{formatDuration(call.durationSec)}</span>
                  </>
                )}
              </div>
            </div>
            <button
              type="button"
              onClick={() => onStartCall(peerProfile, call.chatId, call.mode)}
              aria-label={`Call ${peerName}`}
              className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-[#1d6feb] hover:bg-[#1d6feb]/10 transition-colors cursor-pointer"
            >
              {call.mode === 'video' ? <Video className="h-5 w-5" /> : <Phone className="h-5 w-5" />}
            </button>
          </div>
        );
      }))}
    </div>
  );
};
