import React, { useState } from 'react';
import { Eye, EyeOff, Lock, X } from 'lucide-react';
import { isSecretCodeValid } from '../lib/media';
import type { UserProfile } from '../lib/types';
import { Avatar } from './Avatar';

interface HideContactModalProps {
  user: UserProfile;
  onConfirm: (secretNumber: string) => Promise<void>;
  onClose: () => void;
}

export const HideContactModal: React.FC<HideContactModalProps> = ({
  user,
  onConfirm,
  onClose,
}) => {
  const [code, setCode] = useState('');
  const [showCode, setShowCode] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    if (!isSecretCodeValid(code)) {
      setError('Enter a secret number with at least 3 digits or characters.');
      return;
    }
    setSaving(true);
    try {
      await onConfirm(code);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to hide contact.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[65] flex items-center justify-center bg-black/65 backdrop-blur-sm p-4">
      <form
        onSubmit={handleSubmit}
        className="w-full max-w-sm rounded-2xl bg-white dark:bg-[#0d1826] border border-black/10 dark:border-white/10 p-5 space-y-4 animate-sheet-up"
      >
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2 text-[#0f172a] dark:text-white">
            <Lock className="h-4 w-4 text-[#1d6feb]" />
            <h3 className="text-base font-bold">Hide contact by number</h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="flex h-9 w-9 items-center justify-center rounded-lg text-[#64748b] hover:bg-black/5 dark:hover:bg-white/10 cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex items-center gap-3 rounded-xl bg-[#f1f5f9] dark:bg-[#152334] p-3">
          <Avatar name={user.displayName} src={user.photoURL} size="md" />
          <div className="min-w-0">
            <p className="truncate text-sm font-semibold text-[#0f172a] dark:text-white">
              {user.displayName}
            </p>
            <p className="truncate text-xs text-[#64748b] dark:text-[#94a3b8]">
              @{user.username || 'nfl_user'}
            </p>
          </div>
        </div>

        <p className="text-xs leading-relaxed text-[#64748b] dark:text-[#94a3b8]">
          Once hidden, this contact and their chat disappear from your lists and name search. Type
          this secret number into the Search bar anytime to make their name appear.
        </p>

        <div className="space-y-1.5">
          <label className="block text-xs font-semibold text-[#0f172a] dark:text-[#e8eef6]">
            Secret number
          </label>
          <div className="relative">
            <input
              type={showCode ? 'text' : 'password'}
              inputMode="numeric"
              value={code}
              onChange={(e) => setCode(e.target.value.slice(0, 24))}
              placeholder="e.g. 2580 or phone digits"
              autoFocus
              required
              className="w-full rounded-xl bg-[#f1f5f9] dark:bg-[#152334] pl-3.5 pr-11 py-2.5 text-sm font-mono-tabular text-[#0f172a] dark:text-white placeholder:font-sans placeholder-[#64748b] focus:outline-none focus:ring-2 focus:ring-[#1d6feb]"
            />
            <button
              type="button"
              onClick={() => setShowCode((s) => !s)}
              aria-label={showCode ? 'Hide secret number' : 'Show secret number'}
              className="absolute right-1.5 top-1/2 -translate-y-1/2 flex h-9 w-9 items-center justify-center rounded-lg text-[#64748b] hover:bg-black/5 dark:hover:bg-white/10 cursor-pointer"
            >
              {showCode ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
            </button>
          </div>
          {user.showPhone && user.phone && (
            <button
              type="button"
              onClick={() => {
                setCode(user.phone);
                setShowCode(true);
              }}
              className="text-[11px] font-semibold text-[#1d6feb] dark:text-[#60a5fa] hover:underline cursor-pointer"
            >
              Use saved phone number ({user.phone})
            </button>
          )}
        </div>

        {error && (
          <p className="text-xs text-red-500" role="alert">
            {error}
          </p>
        )}

        <div className="flex items-center justify-end gap-2 pt-1">
          <button
            type="button"
            onClick={onClose}
            className="rounded-xl px-4 py-2.5 text-xs font-semibold text-[#64748b] hover:bg-black/5 dark:hover:bg-white/10 cursor-pointer"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={saving}
            className="rounded-xl bg-[#1d6feb] hover:bg-[#1558c4] disabled:opacity-60 px-4 py-2.5 text-xs font-semibold text-white cursor-pointer"
          >
            {saving ? 'Hiding...' : 'Hide contact'}
          </button>
        </div>
      </form>
    </div>
  );
};
