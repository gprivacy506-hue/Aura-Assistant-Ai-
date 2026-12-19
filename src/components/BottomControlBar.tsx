import React, { useRef, useState } from 'react';
import {
  Mic,
  MicOff,
  Volume2,
  VolumeX,
  Settings,
  ChevronDown,
  Paperclip,
  MessageSquare,
  Send,
  Image as ImageIcon,
  FileText,
  Camera,
  X,
  PhoneOff,
  Loader2,
  CheckCircle2,
  AlertCircle,
  Check,
  Lock,
  Film,
} from 'lucide-react';
import type { ChatAttachment, LiveConnectionState, MicSttStatus } from '../types/assistant';
import { formatDuration, formatFileSize } from '../utils/assistantLogic';
import { AURA_MODE_LIST, getAuraMode } from '../data/modes';

interface BottomControlBarProps {
  isChatOpen: boolean;
  isRecordingVoice: boolean;
  recordingSeconds: number;
  micSttStatus?: MicSttStatus;
  isLiveActive: boolean;
  liveState?: LiveConnectionState;
  isLiveMuted: boolean;
  isSending: boolean;
  inputText: string;
  attachments: ChatAttachment[];
  largeTouchControls?: boolean;
  assistantName?: string;
  activeMode?: string;
  customModePrompt?: string;
  isMatureUnlocked?: boolean;
  isPrivacyMode?: boolean;
  onSelectMode?: (modeId: string) => void;
  onLockMatureModes?: () => void;
  onUpdateCustomModePrompt?: (prompt: string) => void;
  onOpenSettings?: () => void;
  onOpenVideoStudio?: () => void;
  onInputChange: (text: string) => void;
  onSendMessage: () => void;
  onToggleChat: () => void;
  onToggleVoiceInput: () => void;
  onToggleLiveMode: () => void;
  onToggleLiveMute: () => void;
  onAddFiles: (files: FileList | null) => void;
  onRemoveAttachment: (id: string) => void;
}

const BottomControlBarInner: React.FC<BottomControlBarProps> = ({
  isChatOpen,
  isRecordingVoice,
  recordingSeconds,
  micSttStatus = 'default',
  isLiveActive,
  liveState = 'disconnected',
  isLiveMuted,
  isSending,
  inputText,
  attachments,
  assistantName = 'Ara',
  activeMode = 'Assistant',
  customModePrompt = '',
  isMatureUnlocked = false,
  isPrivacyMode = false,
  onSelectMode,
  onLockMatureModes,
  onUpdateCustomModePrompt,
  onOpenSettings,
  onOpenVideoStudio,
  onInputChange,
  onSendMessage,
  onToggleChat,
  onToggleVoiceInput,
  onToggleLiveMode,
  onToggleLiveMute,
  onAddFiles,
  onRemoveAttachment,
}) => {
  const activeModes = isPrivacyMode
    ? AURA_MODE_LIST.filter((m) => m.mature)
    : AURA_MODE_LIST.filter((m) => !m.mature);
  const [attachMenuOpen, setAttachMenuOpen] = useState(false);
  const [modeMenuOpen, setModeMenuOpen] = useState(false);
  const [speakerMuted, setSpeakerMuted] = useState(false);

  const docInputRef = useRef<HTMLInputElement | null>(null);
  const photoInputRef = useRef<HTMLInputElement | null>(null);
  const cameraInputRef = useRef<HTMLInputElement | null>(null);

  const currentModeObj = getAuraMode(activeMode);

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      if ((inputText.trim() || attachments.length > 0) && !isSending) {
        onSendMessage();
      }
    }
  };

  const handleModePick = (modeId: string) => {
    onSelectMode?.(modeId);
    if (modeId !== 'Custom') {
      setModeMenuOpen(false);
    }
  };

  const handleToggleSpeaker = () => {
    setSpeakerMuted((prev) => !prev);
  };

  return (
    <div className="relative z-30 w-full px-3 sm:px-6 pb-3 pt-1 pointer-events-auto">
      {/* Hidden native file inputs */}
      <input
        ref={docInputRef}
        type="file"
        multiple
        accept=".pdf,.txt,.md,.markdown,.csv,.json,.doc,.docx,text/*"
        className="hidden"
        aria-label="Select document files"
        onChange={(e) => {
          onAddFiles(e.target.files);
          e.target.value = '';
          setAttachMenuOpen(false);
        }}
      />
      <input
        ref={photoInputRef}
        type="file"
        multiple
        accept="image/*"
        className="hidden"
        aria-label="Select photos or images"
        onChange={(e) => {
          onAddFiles(e.target.files);
          e.target.value = '';
          setAttachMenuOpen(false);
        }}
      />
      <input
        ref={cameraInputRef}
        type="file"
        accept="image/*"
        capture="environment"
        className="hidden"
        aria-label="Capture photo with camera"
        onChange={(e) => {
          onAddFiles(e.target.files);
          e.target.value = '';
          setAttachMenuOpen(false);
        }}
      />

      {/* Attachment popover modal */}
      {attachMenuOpen && (
        <>
          <div
            className="fixed inset-0 z-40 bg-black/50"
            onClick={() => setAttachMenuOpen(false)}
            aria-hidden="true"
          />
          <div
            role="dialog"
            aria-label="Attach content"
            className="aura-popup-enter absolute bottom-full left-4 right-4 sm:left-auto sm:right-6 sm:w-80 mb-3 z-50 rounded-2xl bg-[#111622] border border-slate-700/80 shadow-2xl p-3 text-white"
          >
            <div className="flex items-center justify-between px-2 pb-2 mb-1.5 border-b border-slate-800">
              <span className="text-xs font-semibold text-slate-300">
                Attach to {assistantName}
              </span>
              <button
                type="button"
                onClick={() => setAttachMenuOpen(false)}
                aria-label="Close attachment menu"
                className="h-7 w-7 flex items-center justify-center rounded-full text-slate-400 hover:text-white hover:bg-slate-800 cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="grid grid-cols-1 gap-1">
              <button
                type="button"
                onClick={() => photoInputRef.current?.click()}
                className="w-full min-h-[44px] px-3 rounded-xl flex items-center gap-3 text-left hover:bg-slate-800/80 transition-colors cursor-pointer"
              >
                <span className="h-8 w-8 rounded-lg bg-blue-500/15 text-blue-400 flex items-center justify-center shrink-0">
                  <ImageIcon className="h-4 w-4" />
                </span>
                <div>
                  <div className="text-sm font-medium text-white">Photos & Images</div>
                  <div className="text-xs text-slate-400">Choose from photo library</div>
                </div>
              </button>
              <button
                type="button"
                onClick={() => cameraInputRef.current?.click()}
                className="w-full min-h-[44px] px-3 rounded-xl flex items-center gap-3 text-left hover:bg-slate-800/80 transition-colors cursor-pointer"
              >
                <span className="h-8 w-8 rounded-lg bg-slate-800 text-slate-300 flex items-center justify-center shrink-0">
                  <Camera className="h-4 w-4" />
                </span>
                <div>
                  <div className="text-sm font-medium text-white">Take Photo</div>
                  <div className="text-xs text-slate-400">Use device camera</div>
                </div>
              </button>
              <button
                type="button"
                onClick={() => docInputRef.current?.click()}
                className="w-full min-h-[44px] px-3 rounded-xl flex items-center gap-3 text-left hover:bg-slate-800/80 transition-colors cursor-pointer"
              >
                <span className="h-8 w-8 rounded-lg bg-slate-800 text-slate-300 flex items-center justify-center shrink-0">
                  <FileText className="h-4 w-4" />
                </span>
                <div>
                  <div className="text-sm font-medium text-white">Files & Documents</div>
                  <div className="text-xs text-slate-400">PDF, text, CSV, JSON, docs</div>
                </div>
              </button>
              {onOpenVideoStudio && (
                <button
                  type="button"
                  onClick={() => {
                    setAttachMenuOpen(false);
                    onOpenVideoStudio();
                  }}
                  className="w-full min-h-[44px] px-3 rounded-xl flex items-center gap-3 text-left hover:bg-slate-800/80 transition-colors cursor-pointer"
                >
                  <span className="h-8 w-8 rounded-lg bg-blue-500/15 text-blue-400 flex items-center justify-center shrink-0">
                    <Film className="h-4 w-4" />
                  </span>
                  <div>
                    <div className="text-sm font-medium text-white">
                      Video Studio
                    </div>
                    <div className="text-xs text-slate-400">
                      Create &amp; edit AI videos with Gemini
                    </div>
                  </div>
                </button>
              )}
            </div>
          </div>
        </>
      )}

      {/* Main Floating Card matching User Mockup */}
      <div className="w-full max-w-xl mx-auto rounded-[28px] bg-[#0D1119] border border-slate-800 shadow-lg shadow-black/40 p-4 sm:p-5 text-white transition-colors">
        {/* Card Header: "Aura Live Talking" and quick toggles */}
        <div className="flex items-center justify-between mb-3">
          <div className="flex items-center gap-2 min-w-0">
            <h2 className="text-slate-100 font-semibold text-base sm:text-lg tracking-tight truncate">
              Aura Live Talking
            </h2>
            {isLiveActive && (
              <span className="flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-medium bg-emerald-500/15 text-emerald-400 border border-emerald-500/30">
                <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
                {liveState === 'connecting'
                  ? 'Connecting...'
                  : liveState === 'reconnecting'
                    ? 'Reconnecting...'
                    : 'Live'}
              </span>
            )}
            {isRecordingVoice && (
              <span className="flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-medium bg-red-500/15 text-red-400 border border-red-500/30 font-mono">
                <span className="h-1.5 w-1.5 rounded-full bg-red-400" />
                {formatDuration(recordingSeconds)}
              </span>
            )}
          </div>

          {/* Quick utility controls */}
          <div className="flex items-center gap-1.5 shrink-0">
            {onOpenVideoStudio && (
              <button
                type="button"
                onClick={onOpenVideoStudio}
                aria-label="Open Video Studio"
                title="Open Video Studio"
                className="h-8 w-8 rounded-full flex items-center justify-center text-slate-400 hover:text-white hover:bg-slate-800/80 transition-colors cursor-pointer"
              >
                <Film className="h-4 w-4" />
              </button>
            )}
            <button
              type="button"
              onClick={() => setAttachMenuOpen((o) => !o)}
              aria-label="Attach files or photos"
              className="h-8 w-8 rounded-full flex items-center justify-center text-slate-400 hover:text-white hover:bg-slate-800/80 transition-colors cursor-pointer"
            >
              <Paperclip className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={onToggleChat}
              aria-label={isChatOpen ? 'Hide text chat' : 'Open text chat'}
              className={`h-8 w-8 rounded-full flex items-center justify-center transition-colors cursor-pointer ${
                isChatOpen
                  ? 'bg-blue-600 text-white shadow-sm'
                  : 'text-slate-400 hover:text-white hover:bg-slate-800/80'
              }`}
            >
              <MessageSquare className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Pending attachments preview */}
        {attachments.length > 0 && (
          <div className="flex items-center gap-2 overflow-x-auto pb-2.5 mb-2">
            {attachments.map((att) => (
              <div
                key={att.id}
                className="flex items-center gap-2 pl-2 pr-1.5 py-1.5 rounded-xl bg-slate-900 border border-slate-700/80 shrink-0 max-w-[210px]"
              >
                {att.kind === 'image' && att.previewUrl ? (
                  <img
                    src={att.previewUrl}
                    alt={att.name}
                    className="h-8 w-8 rounded-lg object-cover shrink-0"
                  />
                ) : (
                  <div className="h-8 w-8 rounded-lg bg-blue-500/10 text-blue-400 flex items-center justify-center shrink-0">
                    <FileText className="h-4 w-4" />
                  </div>
                )}
                <div className="min-w-0">
                  <div className="text-xs font-medium truncate text-slate-200">
                    {att.name}
                  </div>
                  <div className="text-[11px] text-slate-400 font-mono">
                    {formatFileSize(att.size)}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => onRemoveAttachment(att.id)}
                  aria-label={`Remove ${att.name}`}
                  className="h-6 w-6 flex items-center justify-center rounded-lg text-slate-400 hover:text-red-400 cursor-pointer"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            ))}
          </div>
        )}

        {/* Text Message Composer */}
        {(isChatOpen ||
          attachments.length > 0 ||
          isRecordingVoice ||
          micSttStatus === 'listening' ||
          micSttStatus === 'processing' ||
          micSttStatus === 'transcribing' ||
          micSttStatus === 'ready' ||
          isLiveActive) && (
            <div className="mb-3 flex items-end gap-2 rounded-2xl bg-[#141A26] border border-slate-700/70 px-3 py-1.5">
              <textarea
                rows={1}
                value={inputText}
                onChange={(e) => onInputChange(e.target.value)}
                onKeyDown={handleKeyDown}
                placeholder={
                  isRecordingVoice || micSttStatus === 'listening'
                    ? 'Listening... speak now'
                    : micSttStatus === 'transcribing'
                      ? 'Transcribing your voice...'
                      : `Message ${assistantName} (${currentModeObj.label})...`
                }
                aria-label="Message input"
                className="flex-1 resize-none bg-transparent py-2.5 text-sm text-white placeholder:text-slate-400 focus:outline-none max-h-32"
              />
              <button
                type="button"
                onClick={onSendMessage}
                disabled={isSending || (!inputText.trim() && attachments.length === 0)}
                aria-label="Send message"
                className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl bg-blue-600 hover:bg-blue-700 disabled:opacity-40 text-white transition-colors cursor-pointer shrink-0"
              >
                <Send className="h-4 w-4" />
              </button>
            </div>
          )}

        {/* STT Status Notification Banner */}
        {!isLiveActive && micSttStatus !== 'default' && (
          <div
            role="status"
            aria-live="polite"
            className={`mb-3 flex items-center justify-between px-3 py-1.5 rounded-xl border text-xs font-medium ${
              micSttStatus === 'error'
                ? 'bg-red-500/10 border-red-500/40 text-red-300'
                : micSttStatus === 'ready'
                  ? 'bg-emerald-500/10 border-emerald-500/40 text-emerald-300'
                  : 'bg-slate-800/80 border-slate-700 text-slate-200'
            }`}
          >
            <span className="flex items-center gap-2">
              {isRecordingVoice || micSttStatus === 'listening' ? (
                <>
                  <span className="h-2 w-2 rounded-full bg-red-500" />
                  <span>Listening...</span>
                </>
              ) : micSttStatus === 'processing' || micSttStatus === 'transcribing' ? (
                <>
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  <span>Transcribing...</span>
                </>
              ) : micSttStatus === 'ready' ? (
                <>
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  <span>Voice captured — tap Send</span>
                </>
              ) : (
                <>
                  <AlertCircle className="h-3.5 w-3.5" />
                  <span>Tap Mic to try again</span>
                </>
              )}
            </span>
          </div>
        )}

        {/* CONTROLS ROW */}
        <div className="flex items-center gap-2 sm:gap-3 pt-1">
          {/* Button 1 (Leftmost Circle): Compact Mic icon only */}
          <button
            type="button"
            onClick={isLiveActive ? onToggleLiveMute : onToggleVoiceInput}
            aria-label={
              isLiveActive
                ? isLiveMuted
                  ? 'Unmute Live Microphone'
                  : 'Mute Live Microphone'
                : isRecordingVoice
                  ? 'Stop Recording'
                  : 'Microphone voice input'
            }
            className={`h-11 w-11 rounded-full border transition-colors flex items-center justify-center cursor-pointer shadow-sm shrink-0 select-none ${
              isRecordingVoice
                ? 'bg-red-500/20 border-red-500/70 text-red-200'
                : isLiveActive && isLiveMuted
                  ? 'bg-amber-500/20 border-amber-500/60 text-amber-200'
                  : isLiveActive
                    ? 'bg-emerald-500/15 border-emerald-500/50 text-emerald-300'
                    : 'bg-[#141A26] hover:bg-[#1B2232] border-slate-700/70 text-slate-200 hover:text-white'
            }`}
          >
            {isLiveActive && isLiveMuted ? (
              <MicOff className="h-4 w-4 text-amber-400 shrink-0" />
            ) : (
              <Mic className="h-4 w-4 shrink-0" />
            )}
          </button>

          {/* Button 2 (Speaker Circle) */}
          <button
            type="button"
            onClick={handleToggleSpeaker}
            aria-label={speakerMuted ? 'Unmute Speaker Output' : 'Mute Speaker Output'}
            className={`h-11 w-11 rounded-full border flex items-center justify-center transition-colors cursor-pointer shadow-sm shrink-0 ${
              speakerMuted
                ? 'bg-amber-500/20 border-amber-500/60 text-amber-300'
                : 'bg-[#141A26] hover:bg-[#1B2232] border-slate-700/70 text-slate-200 hover:text-white'
            }`}
          >
            {speakerMuted ? (
              <VolumeX className="h-4 w-4 text-amber-400" />
            ) : (
              <Volume2 className="h-4 w-4" />
            )}
          </button>

          {/* Button 3 (Settings & 14-Mode Persona Pill) */}
          <div className="relative min-w-0">
            <button
              type="button"
              onClick={() => setModeMenuOpen((prev) => !prev)}
              aria-label="Select persona mode or settings"
              aria-expanded={modeMenuOpen}
              className="h-11 px-3.5 rounded-full bg-[#141A26] hover:bg-[#1B2232] border border-slate-700/70 flex items-center gap-2 text-slate-200 hover:text-white transition-colors cursor-pointer shadow-sm max-w-[190px] sm:max-w-[230px]"
            >
              <Settings className="h-4 w-4 text-slate-400 shrink-0" />
              <span className="text-xs sm:text-sm font-medium text-slate-100 tracking-tight truncate">
                {currentModeObj.label}
              </span>
              <ChevronDown
                className={`h-3.5 w-3.5 text-slate-400 shrink-0 transition-transform duration-150 ${
                  modeMenuOpen ? 'rotate-180' : ''
                }`}
              />
            </button>

            {/* All 14 Persona Modes Dropdown Sheet */}
            {modeMenuOpen && (
              <>
                <div
                  className="fixed inset-0 z-40 bg-black/50"
                  onClick={() => setModeMenuOpen(false)}
                  aria-hidden="true"
                />
                <div
                  role="menu"
                  aria-label="All 14 Aura Persona Modes"
                  className="aura-popup-enter absolute bottom-full left-0 mb-3 z-50 w-72 rounded-2xl bg-[#111622] border border-slate-700/80 shadow-2xl p-2.5 text-white"
                >
                  <div className="flex items-center justify-between px-2.5 py-1.5 mb-1.5 border-b border-slate-800">
                    <span className="text-[11px] font-semibold text-slate-300 uppercase tracking-wider">
                      Persona Modes ({activeModes.length})
                    </span>
                    {isMatureUnlocked && onLockMatureModes ? (
                      <button
                        type="button"
                        onClick={() => onLockMatureModes()}
                        className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-slate-800 hover:bg-slate-700 text-[10px] font-medium text-slate-300 border border-slate-700 cursor-pointer"
                      >
                        <Lock className="h-2.5 w-2.5" />
                        <span>Lock 18+</span>
                      </button>
                    ) : (
                      <span className="text-[10px] text-slate-500 font-mono">
                        {currentModeObj.id}
                      </span>
                    )}
                  </div>

                  <div className="space-y-0.5 max-h-72 overflow-y-auto pr-0.5">
                    {activeModes.map((mode) => {
                      const isSelected = currentModeObj.id === mode.id;
                      const isLocked = mode.mature && !isMatureUnlocked;
                      return (
                        <button
                          key={mode.id}
                          type="button"
                          onClick={() => handleModePick(mode.id)}
                          className={`w-full px-3 py-2 rounded-xl flex items-center justify-between text-left text-xs transition-colors cursor-pointer ${
                            isSelected
                              ? 'bg-blue-600 text-white font-semibold'
                              : 'text-slate-300 hover:bg-slate-800/80'
                          }`}
                        >
                          <div className="min-w-0 pr-2">
                            <div className="flex items-center gap-1.5">
                              <span className="truncate">{mode.label}</span>
                              {mode.mature && (
                                <span
                                  className={`inline-flex items-center gap-1 px-1.5 py-0.2 rounded text-[9px] font-mono uppercase ${
                                    isSelected
                                      ? 'bg-white/20 text-white'
                                      : 'bg-slate-800 text-slate-400 border border-slate-700'
                                  }`}
                                >
                                  {isLocked && <Lock className="h-2.5 w-2.5" />}
                                  <span>18+</span>
                                </span>
                              )}
                            </div>
                            <div
                              className={`text-[10px] truncate capitalize ${
                                isSelected ? 'text-blue-100' : 'text-slate-500'
                              }`}
                            >
                              {mode.style}
                            </div>
                          </div>
                          {isSelected ? (
                            <Check className="h-3.5 w-3.5 shrink-0" />
                          ) : isLocked ? (
                            <Lock className="h-3.5 w-3.5 text-slate-500 shrink-0" />
                          ) : null}
                        </button>
                      );
                    })}
                  </div>

                  {currentModeObj.id === 'Custom' && onUpdateCustomModePrompt && (
                    <div className="mt-2 pt-2 border-t border-slate-800 px-1">
                      <label
                        htmlFor="quick-custom-mode-prompt"
                        className="block text-[10px] font-medium text-slate-400 mb-1"
                      >
                        Custom Persona Instructions
                      </label>
                      <textarea
                        id="quick-custom-mode-prompt"
                        rows={2}
                        value={customModePrompt}
                        onChange={(e) => onUpdateCustomModePrompt(e.target.value)}
                        placeholder="Describe exact style or persona..."
                        className="w-full rounded-xl bg-slate-900 border border-slate-700 px-2.5 py-1.5 text-xs text-white placeholder:text-slate-500 focus:outline-none focus:ring-1 focus:ring-blue-500 resize-none"
                      />
                    </div>
                  )}

                  {onOpenSettings && (
                    <div className="mt-2 pt-2 border-t border-slate-800">
                      <button
                        type="button"
                        onClick={() => {
                          setModeMenuOpen(false);
                          onOpenSettings();
                        }}
                        className="w-full px-3 py-2 rounded-xl flex items-center gap-2 text-left text-xs font-medium text-slate-300 hover:bg-slate-800/80 transition-colors cursor-pointer"
                      >
                        <Settings className="h-3.5 w-3.5 text-slate-400" />
                        <span>All Assistant Settings</span>
                      </button>
                    </div>
                  )}
                </div>
              </>
            )}
          </div>

          {/* Spacer to push Hero circle to right */}
          <div className="flex-1" />

          {/* Button 4 (Hero Rightmost White Circle with diagonal soundwave) */}
          <button
            type="button"
            onClick={onToggleLiveMode}
            disabled={liveState === 'connecting' || liveState === 'reconnecting'}
            aria-label={
              isLiveActive ? 'End Live Voice conversation' : 'Start Aura Live Talking'
            }
            className={`h-12 w-12 rounded-full flex items-center justify-center transition-colors cursor-pointer shadow-md shrink-0 ${
              isLiveActive
                ? 'bg-red-600 hover:bg-red-700 text-white'
                : 'bg-white hover:bg-slate-100 text-slate-950'
            }`}
          >
            {isLiveActive ? (
              <PhoneOff className="h-5 w-5" />
            ) : (
              /* The 5 diagonal parallel frequency soundwave bars matching user mockup */
              <svg
                viewBox="0 0 24 24"
                className="h-6 w-6 text-slate-950"
                fill="none"
                stroke="currentColor"
                strokeWidth="2.5"
                strokeLinecap="round"
              >
                <g transform="rotate(-40 12 12)">
                  <line x1="4" y1="10" x2="4" y2="14" />
                  <line x1="8" y1="7" x2="8" y2="17" />
                  <line x1="12" y1="4" x2="12" y2="20" />
                  <line x1="16" y1="7" x2="16" y2="17" />
                  <line x1="20" y1="10" x2="20" y2="14" />
                </g>
              </svg>
            )}
          </button>
        </div>
      </div>
    </div>
  );
};

export const BottomControlBar = React.memo(BottomControlBarInner);
