import React, { useEffect, useState } from 'react';
import { collection, getDocs, limit, query, where } from 'firebase/firestore';
import {
  Check,
  Copy,
  Mail,
  MessageCircle,
  Send,
  Share2,
  Smartphone,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import { db } from '../lib/firebase';
import { NflLogo } from './NflLogo';

interface InviteModalProps {
  senderName: string;
  referralCode: string;
  onClose: () => void;
}

export const InviteModal: React.FC<InviteModalProps> = ({
  senderName,
  referralCode,
  onClose,
}) => {
  const cleanCode = (referralCode || 'nfl').toLowerCase().replace(/[^a-z0-9._-]/g, '');
  const inviteUrl =
    typeof window !== 'undefined'
      ? `${window.location.origin}/?ref=${encodeURIComponent(cleanCode)}`
      : '';
  const defaultMsg = `Hey! Join me on NFL Chatter for fast, private messaging, voice notes, video & audio statuses, group chats, and calls: ${inviteUrl}`;
  const [message, setMessage] = useState(defaultMsg);
  const [copied, setCopied] = useState(false);
  const [referralCount, setReferralCount] = useState<number | null>(null);
  const [contactNote, setContactNote] = useState('');

  useEffect(() => {
    let active = true;
    const loadCount = async () => {
      try {
        const q = query(
          collection(db, 'referrals'),
          where('referrerCode', '==', cleanCode),
          limit(100)
        );
        const snap = await getDocs(q);
        if (active) setReferralCount(snap.size);
      } catch {
        if (active) setReferralCount(null);
      }
    };
    loadCount();
    return () => {
      active = false;
    };
  }, [cleanCode]);

  const encodedText = encodeURIComponent(message);
  const encodedUrl = encodeURIComponent(inviteUrl);
  const encodedSubject = encodeURIComponent(`${senderName} invited you to NFL Chatter`);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(inviteUrl);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2200);
    } catch {
      setCopied(false);
    }
  };

  const handleNativeShare = async () => {
    if (navigator.share) {
      try {
        await navigator.share({
          title: 'Join me on NFL Chatter',
          text: message,
          url: inviteUrl,
        });
      } catch {
        // User canceled
      }
    } else {
      handleCopy();
    }
  };

  // Strictly opt-in Contact Picker API (never accesses contacts without explicit click & browser permission)
  const handlePickDeviceContacts = async () => {
    setContactNote('');
    const nav = navigator as Navigator & {
      contacts?: {
        select: (
          props: string[],
          opts?: { multiple?: boolean }
        ) => Promise<Array<{ name?: string[]; tel?: string[] }>>;
      };
    };
    if (!nav.contacts || typeof nav.contacts.select !== 'function') {
      setContactNote(
        'Device contact picker is supported in Chrome on Android. On other devices, share your link using WhatsApp, SMS, or Copy.'
      );
      return;
    }
    try {
      const picked = await nav.contacts.select(['name', 'tel'], { multiple: false });
      const entry = picked?.[0];
      const phone = entry?.tel?.[0];
      if (phone) {
        const cleanTel = phone.replace(/[^\d+]/g, '');
        window.location.href = `sms:${cleanTel}?&body=${encodedText}`;
      } else {
        setContactNote('No phone number selected.');
      }
    } catch {
      setContactNote('Contact access was declined or canceled.');
    }
  };

  const channels = [
    {
      label: 'WhatsApp',
      href: `https://wa.me/?text=${encodedText}`,
      icon: MessageCircle,
      accent: 'bg-[#16a34a]/12 text-[#15803d] dark:text-[#4ade80] hover:bg-[#16a34a]/20',
      description: 'Share via WhatsApp chat or status',
    },
    {
      label: 'SMS / Text',
      href: `sms:?&body=${encodedText}`,
      icon: Smartphone,
      accent: 'bg-[#1d6feb]/12 text-[#1d6feb] dark:text-[#60a5fa] hover:bg-[#1d6feb]/20',
      description: 'Send using your phone messages app',
    },
    {
      label: 'Telegram',
      href: `https://t.me/share/url?url=${encodedUrl}&text=${encodeURIComponent('Join me on NFL Chatter!')}`,
      icon: Send,
      accent: 'bg-[#0284c7]/12 text-[#0284c7] dark:text-[#38bdf8] hover:bg-[#0284c7]/20',
      description: 'Share directly on Telegram',
    },
    {
      label: 'Email',
      href: `mailto:?subject=${encodedSubject}&body=${encodedText}`,
      icon: Mail,
      accent: 'bg-[#f59e0b]/12 text-[#b45309] dark:text-[#fbbf24] hover:bg-[#f59e0b]/20',
      description: 'Send an email invitation',
    },
  ];

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4">
      <div className="w-full max-w-md max-h-[90vh] overflow-y-auto thin-scroll rounded-2xl bg-white dark:bg-[#0d1826] border border-black/10 dark:border-white/10 animate-sheet-up">
        {/* Header */}
        <div className="flex items-center justify-between px-5 py-4 border-b border-black/8 dark:border-white/8">
          <div className="flex items-center gap-3">
            <NflLogo size="sm" />
            <div>
              <h3 className="text-base font-bold text-[#0f172a] dark:text-white leading-tight">
                Invite to NFL Chatter
              </h3>
              <p className="text-xs text-[#64748b] dark:text-[#94a3b8]">
                Your unique referral link tracks friends who join
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close invite modal"
            className="flex h-9 w-9 items-center justify-center rounded-lg text-[#64748b] hover:bg-black/5 dark:hover:bg-white/10 cursor-pointer"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="p-5 space-y-4">
          {/* Referral Tracking Card */}
          <div className="flex items-center justify-between rounded-xl bg-[#1d6feb]/10 px-4 py-3">
            <div className="flex items-center gap-2.5 min-w-0">
              <Users className="h-4 w-4 text-[#1d6feb] dark:text-[#60a5fa] shrink-0" />
              <div className="min-w-0">
                <p className="text-xs font-semibold text-[#0f172a] dark:text-white">
                  Referral code: <span className="font-mono-tabular">@{cleanCode}</span>
                </p>
                <p className="text-[11px] text-[#64748b] dark:text-[#94a3b8]">
                  {referralCount === null
                    ? 'Tracking sign-ups automatically'
                    : `${referralCount} friend${referralCount === 1 ? '' : 's'} joined using your link`}
                </p>
              </div>
            </div>
            {referralCount !== null && (
              <span className="rounded-lg bg-[#1d6feb] px-2.5 py-1 text-xs font-bold font-mono-tabular text-white shrink-0">
                {referralCount}
              </span>
            )}
          </div>

          {/* Editable Invite Message */}
          <div>
            <label className="block text-xs font-semibold text-[#1d6feb] dark:text-[#60a5fa] mb-1.5">
              Personal invite message
            </label>
            <textarea
              rows={3}
              value={message}
              onChange={(e) => setMessage(e.target.value.slice(0, 400))}
              className="w-full resize-none rounded-xl bg-[#f1f5f9] dark:bg-[#152334] px-3.5 py-2.5 text-sm text-[#0f172a] dark:text-[#e8eef6] focus:outline-none focus:ring-2 focus:ring-[#1d6feb]"
            />
          </div>

          {/* Channel Grid */}
          <div className="grid grid-cols-2 gap-2.5">
            {channels.map(({ label, href, icon: Icon, accent, description }) => (
              <a
                key={label}
                href={href}
                target={label === 'SMS / Text' || label === 'Email' ? undefined : '_blank'}
                rel="noopener noreferrer"
                className={`flex flex-col items-start gap-2 rounded-xl p-3.5 transition-colors ${accent}`}
              >
                <Icon className="h-5 w-5" />
                <div>
                  <p className="text-sm font-semibold leading-tight">{label}</p>
                  <p className="mt-0.5 text-[11px] opacity-80 leading-snug">{description}</p>
                </div>
              </a>
            ))}
          </div>

          {/* Copy Link Row */}
          <div className="flex items-center gap-2 rounded-xl bg-[#f1f5f9] dark:bg-[#152334] p-1.5 pl-3">
            <span className="flex-1 truncate text-xs font-mono-tabular text-[#475569] dark:text-[#cbd5e1]">
              {inviteUrl}
            </span>
            <button
              type="button"
              onClick={handleCopy}
              className="inline-flex shrink-0 items-center gap-1.5 rounded-lg bg-[#1d6feb] hover:bg-[#1558c4] px-3 py-2 text-xs font-semibold text-white transition-colors cursor-pointer"
            >
              {copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
              {copied ? 'Copied' : 'Copy'}
            </button>
          </div>

          {/* Optional Permission-Based Contact Invite & Native Share */}
          <div className="grid grid-cols-1 gap-2">
            <button
              type="button"
              onClick={handlePickDeviceContacts}
              className="flex w-full items-center justify-center gap-2 rounded-xl border border-black/10 dark:border-white/10 bg-[#f1f5f9] dark:bg-[#152334] hover:opacity-90 px-4 py-2.5 text-xs font-semibold text-[#0f172a] dark:text-white transition-opacity cursor-pointer"
            >
              <UserPlus className="h-4 w-4 text-[#1d6feb]" />
              Pick from phone contacts (with permission)
            </button>
            {contactNote && (
              <p className="text-[11px] text-[#64748b] dark:text-[#94a3b8] text-center leading-snug">
                {contactNote}
              </p>
            )}
            {'share' in navigator && (
              <button
                type="button"
                onClick={handleNativeShare}
                className="flex w-full items-center justify-center gap-2 rounded-xl bg-[#0f2942] dark:bg-[#152334] hover:opacity-95 px-4 py-2.5 text-sm font-semibold text-white transition-opacity cursor-pointer"
              >
                <Share2 className="h-4 w-4" />
                More sharing options
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
