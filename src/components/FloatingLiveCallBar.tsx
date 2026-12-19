import React from 'react';
import { Mic, MicOff, PhoneOff, ArrowLeft } from 'lucide-react';
import type { LiveConnectionState } from '../types/assistant';

interface FloatingLiveCallBarProps {
  assistantName: string;
  liveState: LiveConnectionState;
  speakingTts?: boolean;
  isMuted: boolean;
  onToggleMute: () => void;
  onEndCall: () => void;
  onReturnHome: () => void;
}

export const FloatingLiveCallBar: React.FC<FloatingLiveCallBarProps> = ({
  assistantName,
  liveState,
  speakingTts = false,
  isMuted,
  onToggleMute,
  onEndCall,
  onReturnHome,
}) => {
  const isSpeaking = liveState === 'ai-speaking' || speakingTts;
  const isConnecting = liveState === 'connecting' || liveState === 'reconnecting';

  let statusText = 'Listening';
  if (isConnecting) {
    statusText = 'Connecting...';
  } else if (isMuted) {
    statusText = 'Microphone Muted';
  } else if (isSpeaking) {
    statusText = 'Speaking';
  }

  return (
    <aside
      role="region"
      aria-label="Active background voice call"
      className="fixed top-3 left-1/2 -translate-x-1/2 z-50 w-[95%] max-w-md pointer-events-auto transition-opacity duration-150"
    >
      <div className="relative overflow-hidden rounded-2xl bg-[#111622] border border-slate-700/80 shadow-lg shadow-black/40 px-3.5 py-2.5 text-white">
        {/* Precision top hairline status bar */}
        <div
          className={`absolute inset-x-0 top-0 h-[2px] transition-colors duration-200 ${
            isSpeaking
              ? 'bg-blue-500'
              : isMuted
                ? 'bg-amber-500'
                : 'bg-emerald-500'
          }`}
        />

        <div className="flex items-center justify-between gap-2.5">
          {/* Status info & Tap to return */}
          <button
            type="button"
            onClick={onReturnHome}
            title="Return to Assistant Home"
            className="flex items-center gap-2.5 min-w-0 text-left hover:opacity-90 transition-opacity cursor-pointer flex-1"
          >
            {/* Clean status indicator dot */}
            <div className="relative shrink-0 flex items-center justify-center h-8 w-8 rounded-full bg-slate-800/90 border border-slate-700">
              <span
                className={`inline-block rounded-full h-2.5 w-2.5 ${
                  isMuted
                    ? 'bg-amber-400'
                    : isSpeaking
                      ? 'bg-blue-400'
                      : 'bg-emerald-400'
                }`}
              />
            </div>

            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-1.5">
                <span className="text-xs font-semibold tracking-tight truncate">
                  {assistantName}
                </span>
                <span className="text-[10px] uppercase font-mono px-1.5 py-0.5 rounded bg-slate-800 text-slate-300 border border-slate-700">
                  Live
                </span>
              </div>
              <p className="text-[11px] text-slate-400 truncate">
                {statusText}
              </p>
            </div>
          </button>

          {/* Controls */}
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={onToggleMute}
              title={isMuted ? 'Unmute microphone' : 'Mute microphone'}
              aria-label={isMuted ? 'Unmute microphone' : 'Mute microphone'}
              className={`p-2 rounded-xl text-xs font-medium transition-colors cursor-pointer ${
                isMuted
                  ? 'bg-amber-500/15 text-amber-300 border border-amber-500/40 hover:bg-amber-500/25'
                  : 'bg-slate-800 text-slate-200 border border-slate-700 hover:bg-slate-700'
              }`}
            >
              {isMuted ? <MicOff className="h-4 w-4" /> : <Mic className="h-4 w-4" />}
            </button>

            <button
              type="button"
              onClick={onReturnHome}
              title="Return to Home"
              aria-label="Return to Home screen"
              className="px-2.5 py-1.5 rounded-xl text-xs font-medium bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 transition-colors flex items-center gap-1 cursor-pointer"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Home</span>
            </button>

            <button
              type="button"
              onClick={onEndCall}
              title="End call"
              aria-label="End live call"
              className="p-2 rounded-xl text-xs font-medium bg-red-600 hover:bg-red-700 text-white shadow-sm transition-colors cursor-pointer"
            >
              <PhoneOff className="h-4 w-4" />
            </button>
          </div>
        </div>
      </div>
    </aside>
  );
};
