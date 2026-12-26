import React, { useState } from 'react';
import {
  CheckCircle2,
  Download,
  MoreVertical,
  PlusSquare,
  Share,
  Smartphone,
  X,
} from 'lucide-react';
import { usePWAInstall } from '../hooks/usePWAInstall';
import { NflLogo } from './NflLogo';

interface InstallStepsPanelProps {
  onInstalled?: () => void;
  onClose?: () => void;
}

export const InstallStepsPanel: React.FC<InstallStepsPanelProps> = ({
  onInstalled,
  onClose,
}) => {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [platformTab, setPlatformTab] = useState<'android' | 'ios'>(isIOS ? 'ios' : 'android');
  const [installFeedback, setInstallFeedback] = useState('');

  const handleInstallClick = async () => {
    setInstallFeedback('');
    const result = await install();
    if (result === 'accepted') {
      setInstallFeedback('App installed! Check your home screen.');
      onInstalled?.();
    } else if (result === 'dismissed') {
      setInstallFeedback('No problem — follow the quick steps below anytime.');
    }
  };

  if (isInstalled) {
    return (
      <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-4 text-center space-y-2">
        <CheckCircle2 className="h-8 w-8 text-emerald-500 mx-auto" />
        <p className="text-sm font-bold text-[#0f172a] dark:text-white">
          NFL Chatter is already installed!
        </p>
        <p className="text-xs text-[#64748b] dark:text-[#94a3b8]">
          Tayari imewekwa kwenye simu yako kama app.
        </p>
        {onClose && (
          <button
            type="button"
            onClick={onClose}
            className="mt-2 rounded-lg bg-[#1d6feb] px-4 py-1.5 text-xs font-semibold text-white cursor-pointer"
          >
            Done
          </button>
        )}
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="flex items-center gap-3">
        <NflLogo size="sm" />
        <div className="min-w-0">
          <h3 className="text-base font-bold text-[#0f172a] dark:text-white leading-tight">
            Install NFL Chatter on your phone
          </h3>
          <p className="text-xs text-[#64748b] dark:text-[#94a3b8]">
            Weka NFL Chatter kama app kwenye simu yako
          </p>
        </div>
      </div>

      {isInstallable && (
        <button
          type="button"
          onClick={handleInstallClick}
          className="flex w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-[#10c998] via-[#06b6d4] to-[#1d6feb] py-3 text-sm font-bold text-white shadow-sm hover:opacity-95 transition-opacity cursor-pointer"
        >
          <Download className="h-4 w-4" />
          Install It Now
        </button>
      )}

      {installFeedback && (
        <p className="text-center text-xs font-medium text-[#16a34a] dark:text-[#4ade80]">
          {installFeedback}
        </p>
      )}

      {/* Platform switcher */}
      <div className="grid grid-cols-2 gap-1 rounded-xl bg-[#f1f5f9] dark:bg-[#152334] p-1">
        <button
          type="button"
          onClick={() => setPlatformTab('android')}
          className={`rounded-lg py-1.5 text-xs font-semibold transition-colors cursor-pointer ${
            platformTab === 'android'
              ? 'bg-white dark:bg-[#0d1826] text-[#0f172a] dark:text-white shadow-xs'
              : 'text-[#64748b] dark:text-[#94a3b8]'
          }`}
        >
          Android (Chrome)
        </button>
        <button
          type="button"
          onClick={() => setPlatformTab('ios')}
          className={`rounded-lg py-1.5 text-xs font-semibold transition-colors cursor-pointer ${
            platformTab === 'ios'
              ? 'bg-white dark:bg-[#0d1826] text-[#0f172a] dark:text-white shadow-xs'
              : 'text-[#64748b] dark:text-[#94a3b8]'
          }`}
        >
          iPhone / iPad (Safari)
        </button>
      </div>

      {platformTab === 'android' ? (
        <ol className="space-y-2.5 text-xs text-[#334155] dark:text-[#cbd5e1]">
          <li className="flex items-start gap-2.5 rounded-xl bg-[#f1f5f9] dark:bg-[#152334] p-3">
            <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-[#1d6feb] text-[11px] font-bold text-white">
              1
            </span>
            <span>
              Open NFL Chatter in <strong>Google Chrome</strong>, then tap the{' '}
              <span className="inline-flex items-center gap-0.5 font-semibold">
                menu <MoreVertical className="inline h-3.5 w-3.5" />
              </span>{' '}
              (dots) in the top-right corner.
            </span>
          </li>
          <li className="flex items-start gap-2.5 rounded-xl bg-[#f1f5f9] dark:bg-[#152334] p-3">
            <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-[#1d6feb] text-[11px] font-bold text-white">
              2
            </span>
            <span>
              Tap <strong>Install app</strong> or <strong>Add to Home screen</strong>.
              <br />
              <span className="text-[11px] opacity-75">
                (Bonyeza &quot;Install app&quot; au &quot;Weka kwenye skrini ya mwanzo&quot;.)
              </span>
            </span>
          </li>
          <li className="flex items-start gap-2.5 rounded-xl bg-[#f1f5f9] dark:bg-[#152334] p-3">
            <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-[#10c998] text-[11px] font-bold text-white">
              3
            </span>
            <span>
              Tap <strong>Install</strong> to confirm. The <strong>NFL Chatter</strong> icon appears
              on your phone like a real app!
            </span>
          </li>
        </ol>
      ) : (
        <ol className="space-y-2.5 text-xs text-[#334155] dark:text-[#cbd5e1]">
          <li className="flex items-start gap-2.5 rounded-xl bg-[#f1f5f9] dark:bg-[#152334] p-3">
            <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-[#1d6feb] text-[11px] font-bold text-white">
              1
            </span>
            <span>
              Open NFL Chatter in <strong>Safari</strong>, then tap the{' '}
              <span className="inline-flex items-center gap-0.5 font-semibold">
                Share <Share className="inline h-3.5 w-3.5" />
              </span>{' '}
              button at the bottom toolbar.
            </span>
          </li>
          <li className="flex items-start gap-2.5 rounded-xl bg-[#f1f5f9] dark:bg-[#152334] p-3">
            <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-[#1d6feb] text-[11px] font-bold text-white">
              2
            </span>
            <span>
              Scroll down and tap{' '}
              <span className="inline-flex items-center gap-0.5 font-semibold">
                Add to Home Screen <PlusSquare className="inline h-3.5 w-3.5" />
              </span>
              .
              <br />
              <span className="text-[11px] opacity-75">
                (Shuka chini kisha bonyeza &quot;Add to Home Screen&quot;.)
              </span>
            </span>
          </li>
          <li className="flex items-start gap-2.5 rounded-xl bg-[#f1f5f9] dark:bg-[#152334] p-3">
            <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-[#10c998] text-[11px] font-bold text-white">
              3
            </span>
            <span>
              Tap <strong>Add</strong> in the top-right corner to place <strong>NFL Chatter</strong>{' '}
              on your Home Screen.
            </span>
          </li>
        </ol>
      )}
    </div>
  );
};

interface PWAInstallButtonProps {
  label?: string;
  compact?: boolean;
  fullWidth?: boolean;
}

export const PWAInstallButton: React.FC<PWAInstallButtonProps> = ({
  label = 'Install It',
  compact = false,
  fullWidth = false,
}) => {
  const { isInstallable, isInstalled, install } = usePWAInstall();
  const [guideOpen, setGuideOpen] = useState(false);

  if (isInstalled) return null;

  const handleClick = async () => {
    if (isInstallable) {
      const outcome = await install();
      if (outcome !== 'accepted') {
        setGuideOpen(true);
      }
      return;
    }
    setGuideOpen(true);
  };

  return (
    <>
      <button
        type="button"
        onClick={handleClick}
        className={`inline-flex items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-[#10c998] via-[#06b6d4] to-[#1d6feb] text-white font-semibold shadow-sm hover:opacity-95 transition-opacity cursor-pointer ${
          fullWidth ? 'w-full' : ''
        } ${compact ? 'px-3 py-1.5 text-xs' : 'px-4 py-2.5 text-sm'}`}
      >
        <Smartphone className={compact ? 'h-3.5 w-3.5' : 'h-4 w-4'} />
        {label}
      </button>

      {guideOpen && (
        <div
          onClick={() => setGuideOpen(false)}
          className="fixed inset-0 z-[60] flex items-center justify-center bg-black/65 backdrop-blur-sm p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="relative w-full max-w-md rounded-2xl bg-white dark:bg-[#0d1826] border border-black/10 dark:border-white/10 p-5 animate-sheet-up"
          >
            <button
              type="button"
              onClick={() => setGuideOpen(false)}
              aria-label="Close install instructions"
              className="absolute right-4 top-4 flex h-8 w-8 items-center justify-center rounded-lg text-[#64748b] hover:bg-black/5 dark:hover:bg-white/10 cursor-pointer"
            >
              <X className="h-4 w-4" />
            </button>
            <InstallStepsPanel onClose={() => setGuideOpen(false)} />
            <button
              type="button"
              onClick={() => setGuideOpen(false)}
              className="mt-4 w-full rounded-xl bg-[#f1f5f9] dark:bg-[#152334] py-2 text-xs font-semibold text-[#0f172a] dark:text-white cursor-pointer"
            >
              Got it / Sawa
            </button>
          </div>
        </div>
      )}
    </>
  );
};
