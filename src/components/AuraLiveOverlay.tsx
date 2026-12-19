import React, { useState } from 'react';
import {
  Mic,
  MicOff,
  PhoneOff,
  SlidersHorizontal,
  X,
  Minimize2,
  MessageSquare,
  Radio,
  ChevronDown,
  Layers,
  Check,
  Lock,
} from 'lucide-react';
import type { LiveConnectionState, OrbState } from '../types/assistant';
import { AURA_MODE_LIST, AURA_MODES, getAuraMode, type AuraPersonaMode } from '../data/modes';
import { AiOrb } from './AiOrb';

export type PersonaMode = AuraPersonaMode;
export const AURA_PRESET_MODES = AURA_MODES;

interface AuraLiveOverlayProps {
  open: boolean;
  assistantName: string;
  liveState: LiveConnectionState;
  orbState: OrbState;
  audioLevelRef: React.MutableRefObject<number>;
  theme: 'light' | 'dark';
  isMuted: boolean;
  userCaption?: string;
  aiCaption?: string;
  activeMode?: string;
  isMatureUnlocked?: boolean;
  onSelectMode?: (modeId: string) => void;
  onToggleMute: () => void;
  onEndCall: () => void;
  onMinimize?: () => void;
  onOpenChat?: () => void;
}

export const AuraLiveOverlay: React.FC<AuraLiveOverlayProps> = ({
  open,
  assistantName,
  liveState,
  orbState,
  audioLevelRef,
  theme,
  isMuted,
  userCaption = '',
  aiCaption = '',
  activeMode = 'Assistant',
  isMatureUnlocked = false,
  onSelectMode,
  onToggleMute,
  onEndCall,
  onMinimize,
  onOpenChat,
}) => {
  const [isModeSelectorOpen, setIsModeSelectorOpen] = useState(false);
  const [showCaptions, setShowCaptions] = useState(true);

  if (!open) return null;

  const isSpeaking = liveState === 'ai-speaking';
  const isConnecting = liveState === 'connecting' || liveState === 'reconnecting';
  const activeModeObj = getAuraMode(activeMode);

  let statusLabel = 'Listening';
  if (isConnecting) statusLabel = 'Connecting...';
  else if (isMuted) statusLabel = 'Microphone Muted';
  else if (isSpeaking) statusLabel = `${assistantName} is speaking`;
  else if (orbState === 'user-speaking') statusLabel = 'Listening to you';

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Aura Live Voice Session"
      className="fixed inset-0 z-50 flex flex-col justify-between overflow-hidden bg-[#090C12] text-slate-100 transition-opacity duration-150"
    >
      {/* Top Header Controls */}
      <header className="relative z-10 flex items-center justify-between px-5 py-4 border-b border-slate-800/80 bg-[#0D1119]">
        <div className="flex items-center gap-2.5">
          <span
            className={`inline-block rounded-full h-2.5 w-2.5 ${
              isMuted ? 'bg-amber-500' : isSpeaking ? 'bg-sky-400' : 'bg-emerald-500'
            }`}
          />
          <div>
            <span className="text-sm font-semibold tracking-tight">{assistantName}</span>
            <span className="ml-2 text-[10px] font-mono uppercase px-1.5 py-0.5 rounded bg-slate-800 text-slate-300 border border-slate-700">
              Live
            </span>
          </div>
        </div>

        {/* Mode Selector Dropdown (All 14 Modes) */}
        <div className="relative">
          <button
            type="button"
            onClick={() => setIsModeSelectorOpen((prev) => !prev)}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-slate-900 hover:bg-slate-800 border border-slate-700/80 text-xs font-medium text-slate-200 transition-colors cursor-pointer"
          >
            <SlidersHorizontal className="h-3.5 w-3.5 text-slate-400" />
            <span>{activeModeObj.label}</span>
            <ChevronDown
              className={`h-3 w-3 text-slate-400 transition-transform duration-150 ${
                isModeSelectorOpen ? 'rotate-180' : ''
              }`}
            />
          </button>

          {isModeSelectorOpen && (
            <>
              <div
                className="fixed inset-0 z-40"
                onClick={() => setIsModeSelectorOpen(false)}
                aria-hidden="true"
              />
              <div className="absolute right-0 mt-2 w-64 rounded-2xl bg-[#111622] border border-slate-800 shadow-2xl p-2 z-50">
                <div className="px-2.5 py-1.5 text-[11px] font-semibold text-slate-400 uppercase tracking-wider border-b border-slate-800/80 mb-1">
                  All Persona Modes ({AURA_MODE_LIST.length})
                </div>
                <div className="space-y-0.5 max-h-72 overflow-y-auto">
                  {AURA_MODE_LIST.map((mode) => {
                    const isLocked = mode.mature && !isMatureUnlocked;
                    return (
                      <button
                        key={mode.id}
                        type="button"
                        onClick={() => {
                          onSelectMode?.(mode.id);
                          setIsModeSelectorOpen(false);
                        }}
                        className={`w-full flex items-center justify-between px-2.5 py-2 rounded-xl text-left text-xs transition-colors cursor-pointer ${
                          activeModeObj.id === mode.id
                            ? 'bg-blue-600 text-white font-semibold'
                            : 'text-slate-300 hover:bg-slate-800/80'
                        }`}
                      >
                        <div className="min-w-0 pr-2">
                          <div className="truncate flex items-center gap-1.5">
                            <span>{mode.label}</span>
                            {isLocked && <Lock className="h-3 w-3 text-slate-400 shrink-0" />}
                          </div>
                          <div
                            className={`text-[10px] truncate capitalize ${
                              activeModeObj.id === mode.id ? 'text-blue-100' : 'text-slate-500'
                            }`}
                          >
                            {mode.style}
                          </div>
                        </div>
                        {activeModeObj.id === mode.id ? (
                          <Check className="h-3.5 w-3.5 shrink-0" />
                        ) : isLocked ? (
                          <Lock className="h-3.5 w-3.5 text-slate-500 shrink-0" />
                        ) : null}
                      </button>
                    );
                  })}
                </div>
              </div>
            </>
          )}
        </div>

        {/* Top Actions */}
        <div className="flex items-center gap-2">
          {onMinimize && (
            <button
              type="button"
              onClick={onMinimize}
              title="Minimize to floating bar"
              aria-label="Minimize"
              className="p-2 rounded-xl bg-slate-900 hover:bg-slate-800 border border-slate-800 text-slate-300 transition-colors cursor-pointer"
            >
              <Minimize2 className="h-4 w-4" />
            </button>
          )}
          <button
            type="button"
            onClick={onEndCall}
            title="End Session"
            aria-label="End Session"
            className="p-2 rounded-xl bg-slate-900 hover:bg-red-950/60 border border-slate-800 text-slate-300 hover:text-red-400 transition-colors cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      </header>

      {/* Central Visualizer Area */}
      <main className="relative z-10 flex-1 flex flex-col items-center justify-center px-6 text-center select-none">
        <div className="relative py-4 flex items-center justify-center">
          <AiOrb
            state={orbState}
            audioLevelRef={audioLevelRef}
            theme={theme}
            assistantName={assistantName}
            isScreenActive={true}
          />
        </div>

        {/* Dynamic Status Text */}
        <p className="mt-4 text-sm font-medium text-slate-300 flex items-center gap-2">
          <Radio className="h-3.5 w-3.5 text-slate-400" />
          <span>{statusLabel}</span>
        </p>

        {/* Live Captions Display */}
        {showCaptions && (userCaption || aiCaption) && (
          <div className="mt-5 max-w-lg w-full rounded-2xl bg-[#111622] border border-slate-800 p-4 text-left space-y-2 shadow-xl">
            {userCaption && (
              <p className="text-xs text-slate-400">
                <span className="font-semibold text-slate-200">You: </span>
                {userCaption}
              </p>
            )}
            {aiCaption && (
              <p className="text-sm text-slate-100">
                <span className="font-semibold text-blue-400">{assistantName}: </span>
                {aiCaption}
              </p>
            )}
          </div>
        )}
      </main>

      {/* Bottom Control Bar */}
      <footer className="relative z-10 px-6 py-6 pb-8 border-t border-slate-800/80 bg-[#0D1119]">
        <div className="max-w-md mx-auto flex items-center justify-around gap-4">
          {/* Toggle Chat */}
          {onOpenChat && (
            <button
              type="button"
              onClick={onOpenChat}
              title="Open Chat"
              aria-label="Open Chat"
              className="flex flex-col items-center gap-1 text-slate-400 hover:text-slate-100 transition-colors cursor-pointer"
            >
              <div className="p-3 rounded-2xl bg-slate-900 hover:bg-slate-800 border border-slate-800">
                <MessageSquare className="h-5 w-5" />
              </div>
              <span className="text-[11px]">Chat</span>
            </button>
          )}

          {/* Mute / Unmute Button (Hero) */}
          <button
            type="button"
            onClick={onToggleMute}
            title={isMuted ? 'Unmute Microphone' : 'Mute Microphone'}
            aria-label={isMuted ? 'Unmute Microphone' : 'Mute Microphone'}
            className={`flex flex-col items-center gap-1 transition-colors cursor-pointer ${
              isMuted ? 'text-amber-400' : 'text-slate-200 hover:text-white'
            }`}
          >
            <div
              className={`p-4 rounded-2xl transition-colors shadow-sm ${
                isMuted
                  ? 'bg-amber-500/15 border border-amber-500/40 text-amber-300'
                  : 'bg-slate-800 hover:bg-slate-700 border border-slate-700 text-white'
              }`}
            >
              {isMuted ? <MicOff className="h-7 w-7" /> : <Mic className="h-7 w-7" />}
            </div>
            <span className="text-[11px] font-medium">{isMuted ? 'Unmute' : 'Mute'}</span>
          </button>

          {/* End Call Button */}
          <button
            type="button"
            onClick={onEndCall}
            title="End Live Talk"
            aria-label="End Live Talk"
            className="flex flex-col items-center gap-1 text-red-400 hover:text-red-300 transition-colors cursor-pointer"
          >
            <div className="p-4 rounded-2xl bg-red-600 hover:bg-red-700 text-white shadow-sm">
              <PhoneOff className="h-7 w-7" />
            </div>
            <span className="text-[11px] font-medium">End</span>
          </button>

          {/* Toggle Captions */}
          <button
            type="button"
            onClick={() => setShowCaptions(!showCaptions)}
            title="Toggle Captions"
            aria-label="Toggle Captions"
            className={`flex flex-col items-center gap-1 transition-colors cursor-pointer ${
              showCaptions ? 'text-blue-400' : 'text-slate-500'
            }`}
          >
            <div className="p-3 rounded-2xl bg-slate-900 hover:bg-slate-800 border border-slate-800">
              <Layers className="h-5 w-5" />
            </div>
            <span className="text-[11px]">Captions</span>
          </button>
        </div>
      </footer>
    </div>
  );
};
