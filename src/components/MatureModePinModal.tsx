import React, { useEffect, useRef, useState } from 'react';
import { Eye, EyeOff, Lock, X } from 'lucide-react';
import { getAuraMode } from '../data/modes';
import { apiUrl } from '../utils/apiEndpoint';

interface MatureModePinModalProps {
  open: boolean;
  targetModeId: string | null;
  onUnlockSuccess: (token: string, modeId: string) => void;
  onClose: () => void;
}

export const MatureModePinModal: React.FC<MatureModePinModalProps> = ({
  open,
  targetModeId,
  onUnlockSuccess,
  onClose,
}) => {
  const [pin, setPin] = useState('');
  const [showPin, setShowPin] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!open) {
      setPin('');
      setShowPin(false);
      setError(null);
      setSubmitting(false);
      return;
    }
    const timer = window.setTimeout(() => {
      inputRef.current?.focus();
    }, 40);
    return () => window.clearTimeout(timer);
  }, [open]);

  if (!open || !targetModeId) return null;

  const targetMode = getAuraMode(targetModeId);

  const submitPin = async (pinValue: string) => {
    const cleanPin = pinValue.replace(/\D/g, '').slice(0, 4);
    if (cleanPin.length < 4) {
      setError('Enter your 4-digit password.');
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      const res = await fetch(apiUrl('/api/mature/unlock'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ pin: cleanPin }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        unlocked?: boolean;
        token?: string;
        error?: string;
      };
      if (!res.ok || !data.unlocked || !data.token) {
        setError(data.error || 'Incorrect password. Try again.');
        setPin('');
        inputRef.current?.focus();
        return;
      }
      onUnlockSuccess(data.token, targetModeId);
    } catch {
      setError('Unable to verify password right now. Please try again.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    void submitPin(pin);
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="mature-pin-title"
      className="fixed inset-0 z-[70] flex items-center justify-center p-4 bg-black/55 backdrop-blur-sm"
      onClick={onClose}
    >
      <div
        className="w-full max-w-sm rounded-3xl bg-white dark:bg-[#111622] border border-slate-200 dark:border-slate-800 p-6 shadow-2xl space-y-5 text-slate-900 dark:text-slate-100"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="h-11 w-11 rounded-2xl bg-blue-50 dark:bg-blue-950/50 border border-blue-200/80 dark:border-blue-800/60 text-blue-600 dark:text-blue-400 flex items-center justify-center shrink-0">
              <Lock className="h-5 w-5" />
            </div>
            <div>
              <h3 id="mature-pin-title" className="text-base font-semibold tracking-tight">
                Private 18+ Access
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                Unlock <span className="font-medium text-slate-700 dark:text-slate-300">{targetMode.label}</span>
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close password prompt"
            className="min-h-[36px] min-w-[36px] -mr-1 -mt-1 rounded-xl flex items-center justify-center text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label
              htmlFor="mature-pin-input"
              className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-2"
            >
              Enter 4-digit password to continue
            </label>
            <div className="relative">
              <input
                ref={inputRef}
                id="mature-pin-input"
                type={showPin ? 'text' : 'password'}
                inputMode="numeric"
                pattern="[0-9]*"
                autoComplete="off"
                maxLength={4}
                value={pin}
                disabled={submitting}
                onChange={(e) => {
                  const digits = e.target.value.replace(/\D/g, '').slice(0, 4);
                  setPin(digits);
                  if (error) setError(null);
                  if (digits.length === 4) {
                    void submitPin(digits);
                  }
                }}
                placeholder="••••"
                className="w-full min-h-[48px] pl-4 pr-12 rounded-xl bg-slate-50 dark:bg-[#161D2C] border border-slate-200 dark:border-slate-700 text-center text-lg font-mono tracking-[0.5em] text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-500"
              />
              <button
                type="button"
                onClick={() => setShowPin((prev) => !prev)}
                aria-label={showPin ? 'Hide password' : 'Show password'}
                className="absolute right-1.5 top-1/2 -translate-y-1/2 min-h-[38px] min-w-[38px] rounded-lg flex items-center justify-center text-slate-500 hover:text-slate-800 dark:hover:text-slate-200 cursor-pointer"
              >
                {showPin ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
              </button>
            </div>
            {error && (
              <p role="alert" className="mt-2 text-xs font-medium text-red-600 dark:text-red-400">
                {error}
              </p>
            )}
          </div>

          <div className="flex items-center justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={onClose}
              className="min-h-[42px] px-4 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 transition-colors cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting || pin.length < 4}
              className="min-h-[42px] px-5 rounded-xl bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white text-xs font-semibold transition-colors cursor-pointer"
            >
              {submitting ? 'Verifying...' : 'Unlock'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
