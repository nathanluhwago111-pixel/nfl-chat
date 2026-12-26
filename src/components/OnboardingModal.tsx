import React, { useState } from 'react';
import {
  ArrowLeft,
  Compass,
  Download,
  MessageSquare,
  Share2,
  Smartphone,
  Sparkles,
  UserCheck,
  X,
} from 'lucide-react';
import { usePWAInstall } from '../hooks/usePWAInstall';
import type { UserProfile } from '../lib/types';
import { Avatar } from './Avatar';
import { FounderBadge } from './FounderBadge';
import { InstallStepsPanel } from './InstallAppGuide';
import { NflLogo } from './NflLogo';

interface OnboardingModalProps {
  me: UserProfile;
  founder: UserProfile | null;
  onClose: () => void;
  onGoDiscover: () => void;
  onGoSettings: () => void;
  onOpenInvite: () => void;
  onMessageFounder: (founder: UserProfile) => void;
}

export const OnboardingModal: React.FC<OnboardingModalProps> = ({
  me,
  founder,
  onClose,
  onGoDiscover,
  onGoSettings,
  onOpenInvite,
  onMessageFounder,
}) => {
  const { isInstallable, isInstalled, install } = usePWAInstall();
  const [showInstallSteps, setShowInstallSteps] = useState(false);

  const handleInstallPress = async () => {
    if (isInstallable) {
      const outcome = await install();
      if (outcome !== 'accepted') {
        setShowInstallSteps(true);
      }
      return;
    }
    setShowInstallSteps(true);
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 backdrop-blur-sm p-4">
      <div className="w-full max-w-md max-h-[92vh] overflow-y-auto thin-scroll rounded-2xl bg-white dark:bg-[#0d1826] border border-black/10 dark:border-white/10 animate-sheet-up">
        <div className="flex items-start justify-between px-5 pt-5 pb-3 border-b border-black/8 dark:border-white/8">
          <div className="flex items-center gap-3">
            {showInstallSteps ? (
              <button
                type="button"
                onClick={() => setShowInstallSteps(false)}
                aria-label="Back to welcome"
                className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#f1f5f9] dark:bg-[#152334] text-[#0f172a] dark:text-white cursor-pointer"
              >
                <ArrowLeft className="h-4 w-4" />
              </button>
            ) : (
              <NflLogo size="md" />
            )}
            <div>
              <p className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#1d6feb] dark:text-[#60a5fa]">
                <Sparkles className="h-3 w-3" />
                {showInstallSteps ? 'Step-by-step App Install' : 'Welcome to NFL Chatter'}
              </p>
              <h2 className="text-lg font-bold text-[#0f172a] dark:text-white leading-tight">
                {showInstallSteps ? 'Make it an App' : `Hi, ${me.displayName.split(' ')[0]}!`}
              </h2>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close welcome guide"
            className="flex h-8 w-8 items-center justify-center rounded-lg text-[#64748b] hover:bg-black/5 dark:hover:bg-white/10 cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="p-5 space-y-4">
          {showInstallSteps ? (
            <>
              <InstallStepsPanel onClose={onClose} />
              <div className="flex items-center gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setShowInstallSteps(false)}
                  className="flex-1 rounded-xl bg-[#f1f5f9] dark:bg-[#152334] py-2.5 text-sm font-semibold text-[#0f172a] dark:text-white cursor-pointer"
                >
                  Back
                </button>
                <button
                  type="button"
                  onClick={onClose}
                  className="flex-1 rounded-xl bg-[#1d6feb] hover:bg-[#1558c4] py-2.5 text-sm font-semibold text-white cursor-pointer"
                >
                  Continue
                </button>
              </div>
            </>
          ) : (
            <>
              <p className="text-sm text-[#475569] dark:text-[#cbd5e1] leading-relaxed">
                You are all set for real-time messaging, <strong>View Once</strong> privacy, voice
                notes, group chats, 24-hour statuses, Nathan AI, and live voice/video calls.
              </p>

              {/* First-time signup Phone App Install Banner */}
              {!isInstalled && (
                <div className="rounded-xl border border-[#06b6d4]/35 bg-gradient-to-br from-[#10c998]/12 via-[#06b6d4]/10 to-[#1d6feb]/12 p-3.5 space-y-2.5">
                  <div className="flex items-start gap-2.5">
                    <span className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-[#10c998] to-[#1d6feb] text-white">
                      <Smartphone className="h-4 w-4" />
                    </span>
                    <div className="min-w-0 flex-1">
                      <p className="text-sm font-bold text-[#0f172a] dark:text-white">
                        Install NFL Chatter on your phone
                      </p>
                      <p className="mt-0.5 text-xs text-[#475569] dark:text-[#cbd5e1]">
                        Weka kama app kwenye simu yako ili ufungue haraka kama WhatsApp.
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={handleInstallPress}
                    className="flex w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-[#10c998] via-[#06b6d4] to-[#1d6feb] py-2.5 text-sm font-bold text-white shadow-sm hover:opacity-95 transition-opacity cursor-pointer"
                  >
                    <Download className="h-4 w-4" />
                    Install It
                  </button>
                </div>
              )}

              <div className="space-y-2.5">
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onGoSettings();
                  }}
                  className="flex w-full items-center gap-3 rounded-xl bg-[#f1f5f9] dark:bg-[#152334] hover:opacity-90 p-3 text-left transition-opacity cursor-pointer"
                >
                  <UserCheck className="h-5 w-5 text-[#1d6feb] shrink-0" />
                  <div>
                    <p className="text-sm font-semibold text-[#0f172a] dark:text-white">
                      1. Personalize your profile &amp; theme
                    </p>
                    <p className="text-xs text-[#64748b] dark:text-[#94a3b8]">
                      Add a photo, bio, privacy settings, and pick from 24 themes &amp; wallpapers.
                    </p>
                  </div>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onGoDiscover();
                  }}
                  className="flex w-full items-center gap-3 rounded-xl bg-[#f1f5f9] dark:bg-[#152334] hover:opacity-90 p-3 text-left transition-opacity cursor-pointer"
                >
                  <Compass className="h-5 w-5 text-[#1d6feb] shrink-0" />
                  <div>
                    <p className="text-sm font-semibold text-[#0f172a] dark:text-white">
                      2. Discover people &amp; start chatting
                    </p>
                    <p className="text-xs text-[#64748b] dark:text-[#94a3b8]">
                      Find registered members by name, @username, or phone.
                    </p>
                  </div>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onOpenInvite();
                  }}
                  className="flex w-full items-center gap-3 rounded-xl bg-[#f1f5f9] dark:bg-[#152334] hover:opacity-90 p-3 text-left transition-opacity cursor-pointer"
                >
                  <Share2 className="h-5 w-5 text-[#f59e0b] shrink-0" />
                  <div>
                    <p className="text-sm font-semibold text-[#0f172a] dark:text-white">
                      3. Invite friends with your referral link
                    </p>
                    <p className="text-xs text-[#64748b] dark:text-[#94a3b8]">
                      Share via WhatsApp, SMS, Telegram, or Email and track sign-ups.
                    </p>
                  </div>
                </button>
              </div>

              {founder && founder.uid !== me.uid && (
                <div className="flex items-center justify-between gap-3 rounded-xl border border-[#f59e0b]/35 bg-[#f59e0b]/10 p-3">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <Avatar name={founder.displayName} src={founder.photoURL} size="sm" />
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        <p className="truncate text-sm font-semibold text-[#0f172a] dark:text-white">
                          {founder.displayName}
                        </p>
                        <FounderBadge compact />
                      </div>
                      <p className="truncate text-[11px] text-[#64748b] dark:text-[#94a3b8]">
                        Say hello to the founder anytime
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      onClose();
                      onMessageFounder(founder);
                    }}
                    className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-[#1d6feb] hover:bg-[#1558c4] px-3 py-1.5 text-xs font-semibold text-white cursor-pointer"
                  >
                    <MessageSquare className="h-3.5 w-3.5" />
                    Chat
                  </button>
                </div>
              )}

              <button
                type="button"
                onClick={onClose}
                className="w-full rounded-xl bg-[#1d6feb] hover:bg-[#1558c4] py-2.5 text-sm font-semibold text-white transition-colors cursor-pointer"
              >
                Start using NFL Chatter
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
};
