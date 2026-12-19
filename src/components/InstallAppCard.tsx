import React, { useEffect, useState } from 'react';
import { Check, Download, Plus, Share, Smartphone } from 'lucide-react';

interface InstallAppCardProps {
  canInstall: boolean;
  onInstall: () => Promise<void>;
}

function isIosDevice(): boolean {
  return (
    /iphone|ipad|ipod/i.test(navigator.userAgent) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
  );
}

function isAppInstalled(): boolean {
  return (
    window.matchMedia('(display-mode: standalone)').matches ||
    ('standalone' in navigator && navigator.standalone === true)
  );
}

export const InstallAppCard: React.FC<InstallAppCardProps> = ({
  canInstall,
  onInstall,
}) => {
  const [installed, setInstalled] = useState(isAppInstalled);
  const [installing, setInstalling] = useState(false);
  const [installError, setInstallError] = useState<string | null>(null);
  const isIos = isIosDevice();

  useEffect(() => {
    const handleInstalled = () => setInstalled(true);
    const displayMode = window.matchMedia('(display-mode: standalone)');
    const handleDisplayModeChange = (event: MediaQueryListEvent) => {
      setInstalled(event.matches);
    };

    window.addEventListener('appinstalled', handleInstalled);
    displayMode.addEventListener('change', handleDisplayModeChange);
    return () => {
      window.removeEventListener('appinstalled', handleInstalled);
      displayMode.removeEventListener('change', handleDisplayModeChange);
    };
  }, []);

  const handleInstall = async () => {
    setInstallError(null);
    setInstalling(true);
    try {
      await onInstall();
    } catch (error) {
      setInstallError(
        error instanceof Error ? error.message : 'Aura could not be installed. Try again from your browser menu.',
      );
    } finally {
      setInstalling(false);
    }
  };

  return (
    <section className="mb-6 rounded-3xl border border-blue-400/20 bg-gradient-to-br from-blue-950/60 via-[#111622] to-violet-950/40 p-5 shadow-sm">
      <div className="flex items-start gap-4">
        <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-blue-500/15 text-blue-300">
          {installed ? <Check className="h-5 w-5" /> : <Smartphone className="h-5 w-5" />}
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-sm font-semibold text-white">
              {installed ? 'Aura is installed' : 'Install Aura on this device'}
            </h2>
            {installed && (
              <span className="rounded-full bg-emerald-500/15 px-2 py-0.5 text-[10px] font-medium text-emerald-300">
                Ready to launch
              </span>
            )}
          </div>
          <p className="mt-1 text-xs leading-relaxed text-slate-400">
            Add Aura to your home screen for a full-screen, app-like experience.
          </p>

          {!installed && canInstall && (
            <button
              type="button"
              onClick={() => void handleInstall()}
              disabled={installing}
              className="mt-4 inline-flex min-h-11 items-center gap-2 rounded-xl bg-blue-500 px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-blue-400 disabled:cursor-wait disabled:opacity-70"
            >
              <Download className="h-4 w-4" />
              {installing ? 'Opening installer…' : 'Install app'}
            </button>
          )}

          {!installed && !canInstall && isIos && (
            <p className="mt-4 flex items-center gap-2 text-xs text-slate-300">
              <Share className="h-4 w-4 shrink-0 text-blue-300" />
              Tap <strong>Share</strong>, then <Plus className="h-3.5 w-3.5" />{' '}
              <strong>Add to Home Screen</strong>.
            </p>
          )}

          {!installed && !canInstall && !isIos && (
            <p className="mt-4 text-xs text-slate-300">
              Open your browser menu and choose <strong>Install app</strong> or{' '}
              <strong>Add to Home screen</strong>.
            </p>
          )}

          {installError && (
            <p role="alert" className="mt-3 text-xs text-rose-300">
              {installError}
            </p>
          )}
        </div>
      </div>
    </section>
  );
};
