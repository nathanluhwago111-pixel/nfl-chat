import React, { useEffect, useRef, useState } from 'react';
import {
  createUserWithEmailAndPassword,
  RecaptchaVerifier,
  sendEmailVerification,
  sendPasswordResetEmail,
  signInWithEmailAndPassword,
  signInWithPhoneNumber,
  updateProfile,
  type ConfirmationResult,
} from 'firebase/auth';
import {
  Check,
  ExternalLink,
  KeyRound,
  Lock,
  Mail,
  MessageSquare,
  Moon,
  PhoneCall,
  ShieldCheck,
  Smartphone,
  Sun,
} from 'lucide-react';
import { auth, firebaseProjectId } from '../lib/firebase';
import { sanitizeUsername } from '../lib/media';
import { NflLogo } from './NflLogo';

type AuthMode = 'login' | 'register' | 'phone' | 'reset';
type PhoneFlow = 'password-register' | 'password-login' | 'sms';

interface LoginScreenProps {
  onGoogleSignIn: () => Promise<void>;
  onEmailAuthComplete: (meta?: { fullName?: string; username?: string; phone?: string }) => void;
  isDark: boolean;
  onToggleTheme: () => void;
  externalError?: string;
}

const SYNTHETIC_PHONE_DOMAIN = '@phone.nflchatter.app';

function normalizePhoneNumber(raw: string): string {
  const cleaned = raw.replace(/[\s\-()]/g, '').trim();
  if (!cleaned) return '';
  return cleaned.startsWith('+') ? cleaned : `+${cleaned}`;
}

function phoneToAuthEmail(normalizedPhone: string): string {
  const digits = normalizedPhone.replace(/\D/g, '');
  return `p_${digits}${SYNTHETIC_PHONE_DOMAIN}`;
}

function mapAuthError(err: unknown, contextMode?: AuthMode, phoneFlow?: PhoneFlow): string {
  const code = (err as { code?: string })?.code || '';
  const msg = err instanceof Error ? err.message : '';
  const isPhonePw = contextMode === 'phone' && phoneFlow !== 'sms';
  if (code === 'auth/email-already-in-use') {
    return isPhonePw
      ? 'An account with this phone number already exists. Tap Sign in instead.'
      : 'An account with this email already exists.';
  }
  if (code === 'auth/invalid-credential' || code === 'auth/wrong-password') {
    return isPhonePw
      ? 'Incorrect phone number or password. Please check and try again.'
      : 'Incorrect email or password. Please check your credentials.';
  }
  if (code === 'auth/user-not-found') {
    return isPhonePw
      ? 'No account was found with this phone number. Tap Create account.'
      : 'No account was found with this email.';
  }
  if (code === 'auth/weak-password') return 'Password must be at least 6 characters.';
  if (code === 'auth/invalid-email') {
    return isPhonePw
      ? 'Enter a valid phone number including country code (for example, +255712345678).'
      : 'Please enter a valid email address.';
  }
  if (code === 'auth/invalid-phone-number') {
    return 'Enter a valid phone number including country code (for example, +255712345678).';
  }
  if (code === 'auth/invalid-verification-code') {
    return 'That verification code is incorrect. Please check the SMS and try again.';
  }
  if (code === 'auth/code-expired') {
    return 'That verification code expired. Please request a new SMS code.';
  }
  if (code === 'auth/captcha-check-failed') {
    return 'Security verification failed. Use Phone + Password for instant sign-up with no check, or try again.';
  }
  if (code === 'auth/billing-not-enabled') {
    return 'SMS verification requires Firebase SMS billing. Switch to Create account / Sign in (Phone + Password) for free instant access!';
  }
  if (code === 'auth/quota-exceeded') {
    return 'SMS quota temporarily reached. Use Phone + Password or Google Sign-In.';
  }
  if (code === 'auth/operation-not-allowed') {
    return contextMode === 'phone' && phoneFlow === 'sms'
      ? 'Phone SMS sign-in is currently turned off in your Firebase Console.'
      : 'Email/Password sign-in must be enabled once in Firebase Console (Authentication -> Sign-in method).';
  }
  if (code === 'auth/too-many-requests') {
    return 'Too many attempts. Please wait a moment and try again.';
  }
  if (msg.includes('popup-closed-by-user')) return '';
  return msg || 'Authentication failed. Please try again.';
}

const AUTH_PROVIDERS_URL = firebaseProjectId
  ? `https://console.firebase.google.com/project/${firebaseProjectId}/authentication/providers`
  : 'https://console.firebase.google.com/';

export const LoginScreen: React.FC<LoginScreenProps> = ({
  onGoogleSignIn,
  onEmailAuthComplete,
  isDark,
  onToggleTheme,
  externalError,
}) => {
  const [mode, setMode] = useState<AuthMode>('login');
  const [phoneFlow, setPhoneFlow] = useState<PhoneFlow>('password-register');
  const [fullName, setFullName] = useState('');
  const [username, setUsername] = useState('');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [providerDisabled, setProviderDisabled] = useState(false);
  const [resetSent, setResetSent] = useState(false);

  // Phone OTP auth state
  const [phoneCode, setPhoneCode] = useState('');
  const [phoneSent, setPhoneSent] = useState(false);
  const [confirmationResult, setConfirmationResult] = useState<ConfirmationResult | null>(null);
  const recaptchaRef = useRef<RecaptchaVerifier | null>(null);

  const clearRecaptcha = () => {
    if (recaptchaRef.current) {
      try {
        recaptchaRef.current.clear();
      } catch {
        // Ignore already-cleared widget errors
      }
      recaptchaRef.current = null;
    }
  };

  // Pre-warm invisible reCAPTCHA only when user explicitly chooses SMS OTP mode
  useEffect(() => {
    if (mode !== 'phone' || phoneFlow !== 'sms' || phoneSent) {
      return;
    }
    let cancelled = false;
    const container = document.getElementById('nfl-phone-recaptcha');
    if (container && !recaptchaRef.current) {
      try {
        const verifier = new RecaptchaVerifier(auth, 'nfl-phone-recaptcha', {
          size: 'invisible',
        });
        recaptchaRef.current = verifier;
        verifier.render().catch(() => {
          if (!cancelled) clearRecaptcha();
        });
      } catch {
        // Will retry on submit if needed
      }
    }
    return () => {
      cancelled = true;
    };
  }, [mode, phoneFlow, phoneSent]);

  useEffect(() => {
    return () => {
      clearRecaptcha();
    };
  }, []);

  const switchMode = (next: AuthMode) => {
    setMode(next);
    setError('');
    setProviderDisabled(false);
    setResetSent(false);
    if (next !== 'phone') {
      setPhoneSent(false);
      setPhoneCode('');
      setConfirmationResult(null);
      clearRecaptcha();
    }
  };

  const switchPhoneFlow = (next: PhoneFlow) => {
    setPhoneFlow(next);
    setError('');
    setProviderDisabled(false);
    if (next !== 'sms') {
      setPhoneSent(false);
      setPhoneCode('');
      setConfirmationResult(null);
      clearRecaptcha();
    }
  };

  const handleGoogle = async () => {
    setError('');
    setProviderDisabled(false);
    setLoading(true);
    try {
      await onGoogleSignIn();
    } catch (err) {
      setError(mapAuthError(err));
    } finally {
      setLoading(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setProviderDisabled(false);
    setResetSent(false);

    if (mode === 'phone') {
      const normalized = normalizePhoneNumber(phone);
      const isValidPhone = Boolean(normalized && /^\+[1-9]\d{6,14}$/.test(normalized));

      if (phoneFlow === 'password-register' || phoneFlow === 'password-login') {
        if (!isValidPhone) {
          setError('Enter your phone number with country code (for example, +255712345678).');
          return;
        }
        const syntheticEmail = phoneToAuthEmail(normalized);

        if (phoneFlow === 'password-login') {
          if (!password) {
            setError('Please enter your password.');
            return;
          }
          setLoading(true);
          try {
            await signInWithEmailAndPassword(auth, syntheticEmail, password);
            onEmailAuthComplete({ phone: normalized });
          } catch (err) {
            const code = (err as { code?: string })?.code || '';
            if (code === 'auth/operation-not-allowed') {
              setProviderDisabled(true);
            }
            setError(mapAuthError(err, 'phone', 'password-login'));
          } finally {
            setLoading(false);
          }
          return;
        }

        const cleanName = fullName.trim();
        if (!cleanName) {
          setError('Please enter your full name.');
          return;
        }
        if (password.length < 6) {
          setError('Password must be at least 6 characters long.');
          return;
        }
        if (password !== confirmPassword) {
          setError('Passwords do not match.');
          return;
        }

        setLoading(true);
        try {
          const cleanUsername = sanitizeUsername(username || cleanName) || `user_${normalized.slice(-4)}`;
          onEmailAuthComplete({
            fullName: cleanName,
            username: cleanUsername,
            phone: normalized,
          });
          const cred = await createUserWithEmailAndPassword(auth, syntheticEmail, password);
          updateProfile(cred.user, { displayName: cleanName }).catch(() => {});
        } catch (err) {
          const code = (err as { code?: string })?.code || '';
          if (code === 'auth/operation-not-allowed') {
            setProviderDisabled(true);
          }
          setError(mapAuthError(err, 'phone', 'password-register'));
        } finally {
          setLoading(false);
        }
        return;
      }

      // Optional SMS OTP flow
      setLoading(true);
      try {
        if (!phoneSent || !confirmationResult) {
          if (!isValidPhone) {
            setError('Enter your phone number with country code (for example, +255712345678).');
            return;
          }
          if (!recaptchaRef.current) {
            recaptchaRef.current = new RecaptchaVerifier(auth, 'nfl-phone-recaptcha', {
              size: 'invisible',
            });
          }
          const result = await signInWithPhoneNumber(auth, normalized, recaptchaRef.current);
          setConfirmationResult(result);
          setPhoneSent(true);
          setPhoneCode('');
          return;
        }

        const code = phoneCode.trim();
        if (!/^\d{6}$/.test(code)) {
          setError('Please enter the 6-digit verification code sent to your phone.');
          return;
        }
        const cleanName = fullName.trim();
        const cleanUsername = sanitizeUsername(username || cleanName || `user_${normalized.slice(-4)}`) || 'nfl_user';
        onEmailAuthComplete({
          fullName: cleanName || undefined,
          username: cleanName ? cleanUsername : undefined,
          phone: normalized,
        });
        const cred = await confirmationResult.confirm(code);
        if (cleanName) {
          updateProfile(cred.user, { displayName: cleanName }).catch(() => {});
        }
        clearRecaptcha();
      } catch (err) {
        const code = (err as { code?: string })?.code || '';
        if (code === 'auth/operation-not-allowed' || code === 'auth/billing-not-enabled') {
          setProviderDisabled(true);
        }
        if (!phoneSent) {
          clearRecaptcha();
        }
        setError(mapAuthError(err, 'phone', 'sms'));
      } finally {
        setLoading(false);
      }
      return;
    }

    const cleanEmail = email.trim();
    if (!cleanEmail) {
      setError('Please enter your email address.');
      return;
    }

    setLoading(true);
    try {
      if (mode === 'reset') {
        await sendPasswordResetEmail(auth, cleanEmail);
        setResetSent(true);
        return;
      }

      if (mode === 'login') {
        if (!password) {
          setError('Please enter your password.');
          return;
        }
        await signInWithEmailAndPassword(auth, cleanEmail, password);
        onEmailAuthComplete();
        return;
      }

      // Registration
      const cleanName = fullName.trim();
      if (!cleanName) {
        setError('Please enter your full name.');
        return;
      }
      if (password.length < 6) {
        setError('Password must be at least 6 characters long.');
        return;
      }
      if (password !== confirmPassword) {
        setError('Passwords do not match.');
        return;
      }
      const cleanUsername = sanitizeUsername(username || cleanName) || 'nfl_user';
      onEmailAuthComplete({
        fullName: cleanName,
        username: cleanUsername,
        phone: phone.trim(),
      });
      const cred = await createUserWithEmailAndPassword(auth, cleanEmail, password);
      updateProfile(cred.user, { displayName: cleanName }).catch(() => {});
      sendEmailVerification(cred.user).catch(() => {});
    } catch (err) {
      const code = (err as { code?: string })?.code || '';
      if (code === 'auth/operation-not-allowed') {
        setProviderDisabled(true);
      }
      setError(mapAuthError(err, mode));
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="relative flex h-full w-full items-center justify-center bg-[#eef2f6] dark:bg-[#08111b] p-4 sm:p-6 overflow-y-auto">
      <div className="w-full max-w-5xl overflow-hidden rounded-2xl bg-white dark:bg-[#0d1826] border border-[#0f2942]/10 dark:border-white/10 grid grid-cols-1 lg:grid-cols-12 items-stretch shadow-sm">
        {/* Left Auth Form */}
        <div className="lg:col-span-6 flex flex-col justify-between p-6 sm:p-9 lg:p-10">
          <div className="flex items-center justify-between gap-4">
            <NflLogo size="md" showText showSubtitle />
            <button
              type="button"
              onClick={onToggleTheme}
              aria-label="Toggle theme"
              className="flex h-10 w-10 items-center justify-center rounded-lg text-[#475569] dark:text-[#94a3b8] hover:bg-black/5 dark:hover:bg-white/5 transition-colors cursor-pointer"
            >
              {isDark ? <Sun className="h-5 w-5" /> : <Moon className="h-5 w-5" />}
            </button>
          </div>

          <div className="my-7">
            <div className="inline-flex w-full rounded-xl bg-[#eef2f6] dark:bg-[#152334] p-1">
              {(
                [
                  { id: 'login', label: 'Sign in' },
                  { id: 'register', label: 'Create' },
                  { id: 'phone', label: 'Phone' },
                  { id: 'reset', label: 'Recover' },
                ] as const
              ).map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => switchMode(item.id)}
                  className={`flex-1 rounded-lg py-2 text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                    mode === item.id
                      ? 'bg-white dark:bg-[#0d1826] text-[#0f2942] dark:text-white shadow-xs'
                      : 'text-[#64748b] dark:text-[#94a3b8] hover:text-[#0f172a] dark:hover:text-white'
                  }`}
                >
                  {item.label}
                </button>
              ))}
            </div>

            <h1 className="mt-6 text-2xl sm:text-[26px] font-bold tracking-tight text-[#0f172a] dark:text-white">
              {mode === 'login'
                ? 'Welcome back to NFL Chatter'
                : mode === 'register'
                  ? 'Create your NFL Chatter account'
                  : mode === 'phone'
                    ? phoneFlow === 'password-register'
                      ? 'Create account with phone'
                      : phoneFlow === 'password-login'
                        ? 'Sign in with phone number'
                        : 'Sign in with SMS code'
                    : 'Reset your password'}
            </h1>
            <p className="mt-1.5 text-sm text-[#64748b] dark:text-[#94a3b8]">
              {mode === 'login'
                ? 'Sign in securely to sync your private chats, groups, and live status.'
                : mode === 'register'
                  ? 'Join with your email and optionally add a phone number so friends can find you.'
                  : mode === 'phone'
                    ? phoneFlow === 'password-register'
                      ? 'Instant phone sign-up—no Google account and no human verification wait.'
                      : phoneFlow === 'password-login'
                        ? 'Enter your phone number and password to sign in right away.'
                        : phoneSent
                          ? `Enter the 6-digit SMS code sent to ${normalizePhoneNumber(phone)}.`
                          : 'Receive a one-time SMS code (uses Google invisible security check).'
                    : 'Enter your registered email and we will send a password recovery link.'}
            </p>

            <form onSubmit={handleSubmit} className="mt-5 space-y-3">
              {mode === 'phone' ? (
                <>
                  <div className="grid grid-cols-3 gap-1.5 rounded-xl bg-[#f1f5f9] dark:bg-[#152334] p-1">
                    {(
                      [
                        { id: 'password-register', label: 'Create account' },
                        { id: 'password-login', label: 'Sign in' },
                        { id: 'sms', label: 'SMS OTP' },
                      ] as const
                    ).map((sub) => (
                      <button
                        key={sub.id}
                        type="button"
                        onClick={() => switchPhoneFlow(sub.id)}
                        className={`rounded-lg py-1.5 px-2 text-[11px] font-semibold transition-colors cursor-pointer ${
                          phoneFlow === sub.id
                            ? 'bg-[#1d6feb] text-white shadow-xs'
                            : 'text-[#64748b] dark:text-[#94a3b8] hover:text-[#0f172a] dark:hover:text-white'
                        }`}
                      >
                        {sub.label}
                      </button>
                    ))}
                  </div>

                  {phoneFlow === 'sms' ? (
                    !phoneSent ? (
                      <>
                        <input
                          value={fullName}
                          onChange={(e) => setFullName(e.target.value.slice(0, 60))}
                          placeholder="Full name (optional for new accounts)"
                          className="w-full rounded-xl bg-[#f1f5f9] dark:bg-[#152334] px-3.5 py-2.5 text-sm text-[#0f172a] dark:text-white placeholder-[#64748b] focus:outline-none focus:ring-2 focus:ring-[#1d6feb]"
                        />
                        <div className="relative">
                          <Smartphone className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-[#64748b]" />
                          <input
                            value={phone}
                            onChange={(e) => setPhone(e.target.value.slice(0, 24))}
                            placeholder="Phone number (e.g. +255 712 345 678)"
                            type="tel"
                            autoComplete="tel"
                            required
                            className="w-full rounded-xl bg-[#f1f5f9] dark:bg-[#152334] pl-10 pr-3.5 py-2.5 text-sm text-[#0f172a] dark:text-white placeholder-[#64748b] focus:outline-none focus:ring-2 focus:ring-[#1d6feb]"
                          />
                        </div>
                      </>
                    ) : (
                      <div className="space-y-2">
                        <div className="relative">
                          <KeyRound className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-[#64748b]" />
                          <input
                            value={phoneCode}
                            onChange={(e) => setPhoneCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                            placeholder="6-digit SMS code"
                            inputMode="numeric"
                            autoComplete="one-time-code"
                            required
                            className="w-full rounded-xl bg-[#f1f5f9] dark:bg-[#152334] pl-10 pr-3.5 py-2.5 text-sm tracking-[0.25em] font-mono-tabular text-[#0f172a] dark:text-white placeholder:tracking-normal placeholder:font-sans placeholder-[#64748b] focus:outline-none focus:ring-2 focus:ring-[#1d6feb]"
                          />
                        </div>
                        <button
                          type="button"
                          onClick={() => {
                            setPhoneSent(false);
                            setPhoneCode('');
                            setConfirmationResult(null);
                            setError('');
                            clearRecaptcha();
                          }}
                          className="text-xs font-semibold text-[#1d6feb] dark:text-[#60a5fa] hover:underline cursor-pointer"
                        >
                          Change phone number
                        </button>
                      </div>
                    )
                  ) : (
                    <>
                      {phoneFlow === 'password-register' && (
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                          <input
                            value={fullName}
                            onChange={(e) => setFullName(e.target.value.slice(0, 60))}
                            placeholder="Full name"
                            required
                            className="w-full rounded-xl bg-[#f1f5f9] dark:bg-[#152334] px-3.5 py-2.5 text-sm text-[#0f172a] dark:text-white placeholder-[#64748b] focus:outline-none focus:ring-2 focus:ring-[#1d6feb]"
                          />
                          <input
                            value={username}
                            onChange={(e) => setUsername(e.target.value.slice(0, 32))}
                            placeholder="@username (optional)"
                            className="w-full rounded-xl bg-[#f1f5f9] dark:bg-[#152334] px-3.5 py-2.5 text-sm text-[#0f172a] dark:text-white placeholder-[#64748b] focus:outline-none focus:ring-2 focus:ring-[#1d6feb]"
                          />
                        </div>
                      )}
                      <div className="relative">
                        <Smartphone className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-[#64748b]" />
                        <input
                          value={phone}
                          onChange={(e) => setPhone(e.target.value.slice(0, 24))}
                          placeholder="Phone number (e.g. +255 712 345 678)"
                          type="tel"
                          autoComplete="tel"
                          required
                          className="w-full rounded-xl bg-[#f1f5f9] dark:bg-[#152334] pl-10 pr-3.5 py-2.5 text-sm text-[#0f172a] dark:text-white placeholder-[#64748b] focus:outline-none focus:ring-2 focus:ring-[#1d6feb]"
                        />
                      </div>
                      <div className="relative">
                        <Lock className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-[#64748b]" />
                        <input
                          value={password}
                          onChange={(e) => setPassword(e.target.value)}
                          placeholder={phoneFlow === 'password-register' ? 'Create password (min 6 chars)' : 'Password'}
                          type="password"
                          autoComplete={phoneFlow === 'password-login' ? 'current-password' : 'new-password'}
                          required
                          className="w-full rounded-xl bg-[#f1f5f9] dark:bg-[#152334] pl-10 pr-3.5 py-2.5 text-sm text-[#0f172a] dark:text-white placeholder-[#64748b] focus:outline-none focus:ring-2 focus:ring-[#1d6feb]"
                        />
                      </div>
                      {phoneFlow === 'password-register' && (
                        <div className="relative">
                          <Lock className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-[#64748b]" />
                          <input
                            value={confirmPassword}
                            onChange={(e) => setConfirmPassword(e.target.value)}
                            placeholder="Confirm password"
                            type="password"
                            autoComplete="new-password"
                            required
                            className="w-full rounded-xl bg-[#f1f5f9] dark:bg-[#152334] pl-10 pr-3.5 py-2.5 text-sm text-[#0f172a] dark:text-white placeholder-[#64748b] focus:outline-none focus:ring-2 focus:ring-[#1d6feb]"
                          />
                        </div>
                      )}
                    </>
                  )}
                </>
              ) : (
                <>
                  {mode === 'register' && (
                    <>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <input
                          value={fullName}
                          onChange={(e) => setFullName(e.target.value.slice(0, 60))}
                          placeholder="Full name"
                          required
                          className="w-full rounded-xl bg-[#f1f5f9] dark:bg-[#152334] px-3.5 py-2.5 text-sm text-[#0f172a] dark:text-white placeholder-[#64748b] focus:outline-none focus:ring-2 focus:ring-[#1d6feb]"
                        />
                        <input
                          value={username}
                          onChange={(e) => setUsername(e.target.value.slice(0, 32))}
                          placeholder="@username"
                          className="w-full rounded-xl bg-[#f1f5f9] dark:bg-[#152334] px-3.5 py-2.5 text-sm text-[#0f172a] dark:text-white placeholder-[#64748b] focus:outline-none focus:ring-2 focus:ring-[#1d6feb]"
                        />
                      </div>
                      <input
                        value={phone}
                        onChange={(e) => setPhone(e.target.value.slice(0, 24))}
                        placeholder="Phone number (optional, e.g. +255 7XX XXX XXX)"
                        type="tel"
                        className="w-full rounded-xl bg-[#f1f5f9] dark:bg-[#152334] px-3.5 py-2.5 text-sm text-[#0f172a] dark:text-white placeholder-[#64748b] focus:outline-none focus:ring-2 focus:ring-[#1d6feb]"
                      />
                    </>
                  )}

                  <div className="relative">
                    <Mail className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-[#64748b]" />
                    <input
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder="Email address"
                      type="email"
                      autoComplete="email"
                      required
                      className="w-full rounded-xl bg-[#f1f5f9] dark:bg-[#152334] pl-10 pr-3.5 py-2.5 text-sm text-[#0f172a] dark:text-white placeholder-[#64748b] focus:outline-none focus:ring-2 focus:ring-[#1d6feb]"
                    />
                  </div>

                  {mode !== 'reset' && (
                    <div className="relative">
                      <Lock className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-[#64748b]" />
                      <input
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                        placeholder="Password"
                        type="password"
                        autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
                        required
                        className="w-full rounded-xl bg-[#f1f5f9] dark:bg-[#152334] pl-10 pr-3.5 py-2.5 text-sm text-[#0f172a] dark:text-white placeholder-[#64748b] focus:outline-none focus:ring-2 focus:ring-[#1d6feb]"
                      />
                    </div>
                  )}

                  {mode === 'register' && (
                    <div className="relative">
                      <Lock className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-[#64748b]" />
                      <input
                        value={confirmPassword}
                        onChange={(e) => setConfirmPassword(e.target.value)}
                        placeholder="Confirm password"
                        type="password"
                        autoComplete="new-password"
                        required
                        className="w-full rounded-xl bg-[#f1f5f9] dark:bg-[#152334] pl-10 pr-3.5 py-2.5 text-sm text-[#0f172a] dark:text-white placeholder-[#64748b] focus:outline-none focus:ring-2 focus:ring-[#1d6feb]"
                      />
                    </div>
                  )}
                </>
              )}

              <div id="nfl-phone-recaptcha" />

              {(error || externalError) && (
                <div
                  className="rounded-xl bg-red-500/10 border border-red-500/20 px-3.5 py-2.5 text-xs text-red-600 dark:text-red-300 space-y-2"
                  role="alert"
                >
                  <p>{error || externalError}</p>
                  {providerDisabled && (
                    <div className="flex flex-wrap items-center gap-3 pt-0.5">
                      <a
                        href={AUTH_PROVIDERS_URL}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 font-semibold underline hover:opacity-80"
                      >
                        Enable in Firebase Console
                        <ExternalLink className="h-3 w-3" />
                      </a>
                      <button
                        type="button"
                        onClick={handleGoogle}
                        disabled={loading}
                        className="font-semibold text-[#1d6feb] dark:text-[#60a5fa] hover:underline cursor-pointer"
                      >
                        Use Google Sign-In instead
                      </button>
                    </div>
                  )}
                </div>
              )}

              {resetSent && (
                <p className="flex items-center gap-2 rounded-lg bg-[#1d6feb]/10 px-3 py-2 text-xs text-[#1d6feb] dark:text-[#60a5fa]">
                  <Check className="h-4 w-4 shrink-0" />
                  Password recovery email sent. Check your inbox.
                </p>
              )}

              <button
                type="submit"
                disabled={loading}
                className="w-full rounded-xl bg-[#1d6feb] hover:bg-[#1558c4] active:scale-[0.99] disabled:opacity-60 px-5 py-3 text-sm font-semibold text-white transition-all cursor-pointer"
              >
                {loading
                  ? 'Please wait...'
                  : mode === 'login'
                    ? 'Sign in'
                    : mode === 'register'
                      ? 'Create account'
                      : mode === 'phone'
                        ? phoneFlow === 'password-register'
                          ? 'Create account with phone'
                          : phoneFlow === 'password-login'
                            ? 'Sign in with phone'
                            : phoneSent
                              ? 'Verify & Sign in'
                              : 'Send SMS code'
                        : 'Send reset link'}
              </button>
            </form>

            {mode !== 'reset' && (
              <>
                <div className="my-4 flex items-center gap-3 text-xs text-[#64748b]">
                  <span className="h-px flex-1 bg-black/10 dark:bg-white/10" />
                  <span>or</span>
                  <span className="h-px flex-1 bg-black/10 dark:bg-white/10" />
                </div>

                <div className="space-y-2.5">
                  <button
                    type="button"
                    onClick={handleGoogle}
                    disabled={loading}
                    className="flex w-full items-center justify-center gap-2.5 rounded-xl bg-[#f1f5f9] dark:bg-[#152334] hover:bg-[#e2e8f0] dark:hover:bg-[#1c2e45] disabled:opacity-60 px-5 py-2.5 text-sm font-semibold text-[#0f172a] dark:text-white transition-colors cursor-pointer"
                  >
                    <svg className="h-4 w-4 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
                      <path
                        fill="#4285F4"
                        d="M21.35 11.1h-9.17v2.73h6.51c-.33 3.81-3.5 5.44-6.5 5.44C8.36 19.27 5 16.25 5 12c0-4.1 3.2-7.27 7.2-7.27 3.09 0 4.9 1.97 4.9 1.97L19 4.72S16.56 2 12.1 2C6.42 2 2.03 6.8 2.03 12c0 5.05 4.13 10 10.22 10 5.35 0 9.25-3.67 9.25-9.09 0-1.15-.15-1.81-.15-1.81Z"
                      />
                    </svg>
                    <span>Continue with Google</span>
                  </button>

                  {mode !== 'phone' && (
                    <button
                      type="button"
                      onClick={() => switchMode('phone')}
                      disabled={loading}
                      className="flex w-full items-center justify-center gap-2.5 rounded-xl border border-black/10 dark:border-white/10 bg-white dark:bg-[#0d1826] hover:bg-[#f8fafc] dark:hover:bg-[#152334] disabled:opacity-60 px-5 py-2.5 text-sm font-semibold text-[#0f172a] dark:text-white transition-colors cursor-pointer"
                    >
                      <Smartphone className="h-4 w-4 shrink-0 text-[#1d6feb] dark:text-[#60a5fa]" />
                      <span>Continue with Phone Number</span>
                    </button>
                  )}
                </div>
              </>
            )}
          </div>

          <p className="text-xs text-[#64748b] dark:text-[#94a3b8]">
            Private email and phone details stay protected unless you choose to share them.
          </p>
        </div>

        {/* Right Brand Visual Column */}
        <div className="relative hidden lg:flex lg:col-span-6 flex-col justify-between bg-[#0f2942] overflow-hidden">
          <img
            src="/src/assets/images/chatter_login_hero_1798285949488.jpg"
            alt="NFL Chatter modern messaging workspace"
            referrerPolicy="no-referrer"
            className="absolute inset-0 h-full w-full object-cover opacity-55"
          />
          <div className="absolute inset-0 bg-gradient-to-t from-[#060f11] via-[#0b181b]/70 to-[#081316]/60" />

          <div className="relative z-10 p-10 text-white/90">
            <span className="text-xs font-semibold tracking-wide text-[#22d3ee]">
              NFL Chatter · Secure Real-Time Messaging
            </span>
          </div>

          <div className="relative z-10 p-10 text-white space-y-6">
            <h2 className="text-3xl font-bold leading-tight [text-wrap:balance]">
              Built for instant, private conversations across every device.
            </h2>
            <div className="space-y-3 text-sm text-white/85 border-t border-white/15 pt-5">
              <div className="flex items-center gap-3">
                <MessageSquare className="h-4 w-4 text-[#60a5fa] shrink-0" />
                <span>Real-time private &amp; group chats with typing and read receipts</span>
              </div>
              <div className="flex items-center gap-3">
                <PhoneCall className="h-4 w-4 text-[#f59e0b] shrink-0" />
                <span>Voice notes, video/file sharing, and live WebRTC calls</span>
              </div>
              <div className="flex items-center gap-3">
                <ShieldCheck className="h-4 w-4 text-[#60a5fa] shrink-0" />
                <span>Optional Web Crypto end-to-end encryption &amp; live presence logout</span>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
