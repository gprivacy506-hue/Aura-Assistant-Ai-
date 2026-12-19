import React, { useEffect, useState } from 'react';
import {
  ArrowLeft,
  Bot,
  Mic,
  Shield,
  HardDrive,
  Settings as SettingsIcon,
  Volume2,
  Trash2,
  ChevronRight,
  Check,
  Lock,
  ExternalLink,
} from 'lucide-react';
import type {
  AssistantSettings,
  OwnerBiometricRecord,
  OwnerVerificationResult,
  ResponseStyle,
  UploadedFileRecord,
  UserProfile,
  VoiceName,
} from '../types/assistant';
import { APP_VERSION, formatFileSize } from '../utils/assistantLogic';
import {
  getMediaPermissionsSnapshot,
  queryMediaPermissions,
  requestMediaPermissionsFast,
  subscribeMediaPermissions,
  type MediaPermissionsSnapshot,
} from '../utils/mediaPermissions';
import { AURA_MODE_LIST } from '../data/modes';
import { ConfirmDialog } from './ConfirmDialog';
import { SettingsFloatingSelect } from './SettingsFloatingSelect';
import { InstallAppCard } from './InstallAppCard';

interface SettingsScreenProps {
  profile: UserProfile;
  settings: AssistantSettings;
  uploadedFiles: UploadedFileRecord[];
  messageCount: number;
  ownerBiometric: OwnerBiometricRecord | null;
  verifiedOwner: {
    ownerName: string;
    method: 'face' | 'pin' | 'account';
    verifiedAt: string;
  } | null;
  isMatureUnlocked?: boolean;
  isPrivacyMode?: boolean;
  canInstallApp: boolean;
  onBack: () => void;
  onInstallApp: () => Promise<void>;
  onUpdateSettings: (patch: Partial<AssistantSettings>) => void;
  onSelectMode?: (modeId: string) => void;
  onLockMatureModes?: () => void;
  onPreviewVoice: (voice: VoiceName) => Promise<void>;
  onClearHistory: () => Promise<void>;
  onDeleteFile: (fileId: string) => Promise<void>;
  onClearCache: () => void;
  onOpenSecurityProfile?: () => void;
  onSaveOwnerBiometricTemplate: (input: {
    ownerName: string;
    consentTimestamp: string;
    algorithm: string;
    encryptedTemplate: string;
    iv: string;
    salt: string;
  }) => Promise<void>;
  onToggleOwnerBiometricEnabled: (enabled: boolean) => Promise<void>;
  onSaveOwnerBackupPin: (pinHash: string, pinSalt: string) => Promise<void>;
  onDeleteOwnerBiometric: () => Promise<void>;
  onOwnerVerified: (
    result: Extract<OwnerVerificationResult, { verified: true }>,
  ) => void;
}

type InfoModalType = 'help' | 'about' | 'terms' | 'privacy' | null;

const ToggleSwitch: React.FC<{
  id: string;
  label: string;
  description?: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
}> = ({ id, label, description, checked, onChange }) => (
  <div className="flex items-center justify-between gap-4 py-3.5">
    <div className="min-w-0">
      <label
        htmlFor={id}
        className="block text-sm font-medium text-slate-900 dark:text-slate-100 cursor-pointer"
      >
        {label}
      </label>
      {description && (
        <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
          {description}
        </p>
      )}
    </div>
    <button
      id={id}
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      onClick={() => onChange(!checked)}
      className={`relative inline-flex h-7 w-12 shrink-0 items-center rounded-full transition-colors cursor-pointer ${
        checked
          ? 'bg-blue-600'
          : 'bg-slate-300 dark:bg-slate-700'
      }`}
    >
      <span
        className={`inline-block h-5 w-5 transform rounded-full bg-white shadow-sm transition-transform ${
          checked ? 'translate-x-6' : 'translate-x-1'
        }`}
      />
    </button>
  </div>
);

export const SettingsScreen: React.FC<SettingsScreenProps> = ({
  settings,
  uploadedFiles,
  messageCount,
  isMatureUnlocked = false,
  isPrivacyMode = false,
  canInstallApp,
  onBack,
  onInstallApp,
  onUpdateSettings,
  onSelectMode,
  onLockMatureModes,
  onPreviewVoice,
  onClearHistory,
  onDeleteFile,
  onClearCache,
}) => {
  const [mediaPerms, setMediaPerms] = useState<MediaPermissionsSnapshot>(() =>
    getMediaPermissionsSnapshot(),
  );
  const micPermission = mediaPerms.mic;
  const cameraPermission = mediaPerms.camera;
  const [previewingVoiceName, setPreviewingVoiceName] = useState<VoiceName | null>(null);
  const [voicePreviewError, setVoicePreviewError] = useState<string | null>(null);
  const [confirmClearHistory, setConfirmClearHistory] = useState(false);
  const [cacheNotice, setCacheNotice] = useState<string | null>(null);
  const [infoModal, setInfoModal] = useState<InfoModalType>(null);

  const activeModes = isPrivacyMode
    ? AURA_MODE_LIST.filter((m) => m.mature)
    : AURA_MODE_LIST.filter((m) => !m.mature);

  useEffect(() => {
    const unsub = subscribeMediaPermissions(setMediaPerms);
    void queryMediaPermissions();
    return unsub;
  }, []);

  const requestMicPermission = async () => {
    await requestMediaPermissionsFast({
      audio: true,
      video: false,
      isUserGesture: true,
    });
  };

  const requestCameraPermission = async () => {
    await requestMediaPermissionsFast({
      audio: false,
      video: true,
      isUserGesture: true,
    });
  };

  const requestAllSystemPermissions = async () => {
    await requestMediaPermissionsFast({
      audio: true,
      video: true,
      notifications: true,
      isUserGesture: true,
    });
  };

  const VOICE_OPTIONS: ReadonlyArray<{
    id: VoiceName;
    name: string;
    tone: string;
  }> = [
    { id: 'Zephyr', name: 'Zephyr', tone: 'Warm & Clear' },
    { id: 'Kore', name: 'Kore', tone: 'Bright & Articulate' },
    { id: 'Puck', name: 'Puck', tone: 'Energetic & Friendly' },
    { id: 'Charon', name: 'Charon', tone: 'Deep & Calm' },
    { id: 'Fenrir', name: 'Fenrir', tone: 'Crisp & Focused' },
  ];

  const LANGUAGE_OPTIONS = [
    {
      value: 'Hindi',
      label: 'Hindi (हिन्दी) — Default',
      description: 'Natural Hindi & Hinglish conversational voice & text',
    },
    {
      value: 'Bangla',
      label: 'Bangla (বাংলা)',
      description: 'Natural Bengali script & spoken responses',
    },
    {
      value: 'English',
      label: 'English',
      description: 'Clear international English responses',
    },
  ] as const;

  const RESPONSE_STYLE_OPTIONS = [
    {
      value: 'balanced',
      label: 'Balanced',
      description: 'Clear, helpful, and naturally structured',
    },
    {
      value: 'concise',
      label: 'Concise',
      description: 'Brief, direct, and to the point',
    },
    {
      value: 'detailed',
      label: 'Detailed',
      description: 'Thorough explanations with examples',
    },
    {
      value: 'creative',
      label: 'Creative',
      description: 'Expressive, vivid, and insightful',
    },
  ] as const;

  const INTERRUPTION_OPTIONS = [
    {
      value: 'low',
      label: 'Low',
      description: 'Finish speaking before pausing on noise',
    },
    {
      value: 'balanced',
      label: 'Balanced',
      description: 'Natural conversational turn-taking',
    },
    {
      value: 'high',
      label: 'High',
      description: 'Immediate barge-in when you speak',
    },
  ] as const;

  const handleVoicePreview = async (targetVoice: VoiceName = settings.voiceName) => {
    setVoicePreviewError(null);
    setPreviewingVoiceName(targetVoice);
    try {
      await onPreviewVoice(targetVoice);
    } catch (err) {
      setVoicePreviewError(
        err instanceof Error
          ? err.message
          : `${targetVoice} voice preview is temporarily unavailable.`,
      );
    } finally {
      setPreviewingVoiceName((current) => (current === targetVoice ? null : current));
    }
  };

  const totalBytes = uploadedFiles.reduce((acc, f) => acc + f.size, 0);

  return (
    <div className="min-h-screen flex flex-col bg-[#F8FAFC] dark:bg-[#090C12] text-slate-900 dark:text-slate-100">
      <header className="sticky top-0 z-30 h-14 px-4 flex items-center justify-between bg-[#F8FAFC] dark:bg-[#090C12] border-b border-slate-200/80 dark:border-slate-800/80">
        <button
          type="button"
          onClick={onBack}
          aria-label="Back to Assistant Home"
          className="min-h-[44px] min-w-[44px] -ml-2 flex items-center justify-center rounded-xl text-slate-700 dark:text-slate-200 hover:bg-slate-200/60 dark:hover:bg-slate-800/75 transition-colors cursor-pointer"
        >
          <ArrowLeft className="h-5 w-5" />
        </button>
        <h1 className="text-base font-semibold tracking-tight">Settings</h1>
        <div className="w-10" aria-hidden="true" />
      </header>

      <main className="flex-1 w-full max-w-4xl mx-auto px-4 py-6 pb-20">
        <InstallAppCard canInstall={canInstallApp} onInstall={onInstallApp} />
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 items-start">
          {/* 1. AI ASSISTANT, PERSONA MODES & LANGUAGE */}
          <section className="rounded-2xl bg-white dark:bg-[#111622] border border-slate-200/80 dark:border-slate-800 p-5 space-y-4 shadow-xs">
            <div className="flex items-center gap-2.5 pb-2 border-b border-slate-100 dark:border-slate-800">
              <Bot className="h-4 w-4 text-blue-600 dark:text-blue-400" />
              <h2 className="text-sm font-semibold">AI Assistant &amp; Persona</h2>
            </div>

            <SettingsFloatingSelect
              id="setting-assistant-mode"
              label={`Persona Mode (${activeModes.length} Modes)`}
              popupTitle={`Persona Modes (${activeModes.length})`}
              popupSubtitle={settings.assistantMode || 'Assistant'}
              value={settings.assistantMode || 'Assistant'}
              options={activeModes.map((mode) => ({
                value: mode.id,
                label: mode.label.replace(/\s*18\+$/, ''),
                description: mode.style,
                badge: mode.mature ? '18+' : undefined,
                locked: mode.mature && !isMatureUnlocked,
              }))}
              onChange={(nextId) => {
                if (onSelectMode) {
                  onSelectMode(nextId);
                } else {
                  onUpdateSettings({ assistantMode: nextId });
                }
              }}
              headerRight={
                isMatureUnlocked && onLockMatureModes ? (
                  <button
                    type="button"
                    onClick={onLockMatureModes}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-[11px] font-medium text-slate-300 border border-slate-700 cursor-pointer"
                  >
                    <Lock className="h-3 w-3" />
                    <span>Lock 18+</span>
                  </button>
                ) : undefined
              }
            />

            {settings.assistantMode === 'Custom' && (
              <div>
                <label
                  htmlFor="setting-custom-mode-prompt"
                  className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1.5"
                >
                  Custom Persona Instructions
                </label>
                <textarea
                  id="setting-custom-mode-prompt"
                  rows={3}
                  maxLength={1000}
                  value={settings.customModePrompt || ''}
                  onChange={(e) => onUpdateSettings({ customModePrompt: e.target.value })}
                  placeholder="Enter custom instructions for the assistant..."
                  className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-[#161D2C] border border-slate-200 dark:border-slate-700 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500 resize-none"
                />
              </div>
            )}

            <div>
              <label
                htmlFor="setting-assistant-name"
                className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1.5"
              >
                Assistant Name
              </label>
              <input
                id="setting-assistant-name"
                type="text"
                maxLength={40}
                value={settings.assistantName}
                onChange={(e) => onUpdateSettings({ assistantName: e.target.value })}
                className="w-full min-h-[44px] px-3.5 rounded-xl bg-slate-50 dark:bg-[#161D2C] border border-slate-200 dark:border-slate-700 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
              />
            </div>

            <SettingsFloatingSelect
              id="setting-preferred-language"
              label="Preferred Response Language (Default: Hindi)"
              popupTitle="Response Language"
              popupSubtitle={settings.preferredLanguage}
              value={settings.preferredLanguage}
              options={LANGUAGE_OPTIONS}
              onChange={(lang) => onUpdateSettings({ preferredLanguage: lang })}
            />

            <SettingsFloatingSelect
              id="setting-response-style"
              label="AI Response Style"
              popupTitle="AI Response Style"
              popupSubtitle={settings.responseStyle}
              value={settings.responseStyle}
              options={RESPONSE_STYLE_OPTIONS}
              onChange={(style) =>
                onUpdateSettings({ responseStyle: style as ResponseStyle })
              }
            />

            <div className="space-y-2.5">
              <SettingsFloatingSelect
                id="setting-voice"
                label="Voice Selection"
                popupTitle="Assistant Voice"
                popupSubtitle={settings.voiceName}
                value={settings.voiceName}
                options={VOICE_OPTIONS.map((voice) => ({
                  value: voice.id,
                  label: voice.name,
                  description: voice.tone,
                }))}
                onChange={(voiceId) =>
                  onUpdateSettings({ voiceName: voiceId as VoiceName })
                }
                triggerSuffix={
                  <button
                    type="button"
                    onClick={() => void handleVoicePreview(settings.voiceName)}
                    disabled={previewingVoiceName !== null}
                    className="min-h-[46px] inline-flex items-center gap-1.5 px-3.5 rounded-xl bg-blue-950/50 border border-blue-800/70 text-xs font-semibold text-blue-300 hover:bg-blue-900/60 transition-colors cursor-pointer disabled:opacity-60 shrink-0"
                  >
                    <Volume2 className="h-3.5 w-3.5" />
                    <span>
                      {previewingVoiceName === settings.voiceName ? 'Playing...' : 'Preview'}
                    </span>
                  </button>
                }
                renderOptionAction={(opt, isSelected) => {
                  const voiceId = opt.value as VoiceName;
                  const isPlayingThis = previewingVoiceName === voiceId;
                  return (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onUpdateSettings({ voiceName: voiceId });
                        void handleVoicePreview(voiceId);
                      }}
                      disabled={previewingVoiceName !== null}
                      aria-label={`Preview ${opt.label} voice`}
                      className={`min-h-[34px] min-w-[34px] px-2 rounded-lg flex items-center justify-center transition-colors cursor-pointer disabled:opacity-60 ${
                        isPlayingThis
                          ? 'bg-white/25 text-white'
                          : isSelected
                            ? 'bg-white/15 hover:bg-white/25 text-white'
                            : 'bg-[#161D2C] border border-slate-700 text-slate-300 hover:text-blue-400'
                      }`}
                    >
                      {isPlayingThis ? (
                        <span className="flex items-center gap-0.5 h-3.5" aria-hidden="true">
                          {[0, 0.16, 0.08].map((delay, idx) => (
                            <span
                              key={idx}
                              style={{ animationDelay: `${delay}s` }}
                              className="aura-voice-bar w-[2px] h-3 rounded-full bg-white"
                            />
                          ))}
                        </span>
                      ) : (
                        <Volume2 className="h-3.5 w-3.5" />
                      )}
                    </button>
                  );
                }}
              />

              {previewingVoiceName && (
                <div
                  role="status"
                  aria-live="polite"
                  className="flex items-center justify-between gap-3 px-3.5 py-2.5 rounded-xl bg-[#161D2C] border border-blue-500/40"
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <div
                      className="flex items-center gap-1 h-5 shrink-0"
                      aria-hidden="true"
                    >
                      {[0, 0.14, 0.28, 0.1, 0.24, 0.08].map((delay, idx) => (
                        <span
                          key={idx}
                          style={{ animationDelay: `${delay}s` }}
                          className="aura-voice-bar w-[3px] h-4 rounded-full bg-blue-400"
                        />
                      ))}
                    </div>
                    <div className="min-w-0">
                      <p className="text-xs font-semibold text-slate-100 truncate">
                        Previewing {previewingVoiceName} Voice
                      </p>
                      <p className="text-[11px] text-slate-400 truncate">
                        {settings.preferredLanguage} · {settings.speechSpeed.toFixed(1)}x speed
                      </p>
                    </div>
                  </div>
                  <span className="text-[11px] font-medium text-blue-300 shrink-0 tabular-nums">
                    Active
                  </span>
                </div>
              )}

              {voicePreviewError && !previewingVoiceName && (
                <p
                  role="status"
                  className="px-3.5 py-2 rounded-xl bg-amber-950/40 border border-amber-800/60 text-xs text-amber-200"
                >
                  {voicePreviewError}
                </p>
              )}
            </div>

            <div>
              <div className="flex items-center justify-between mb-1.5">
                <label
                  htmlFor="setting-speech-speed"
                  className="text-xs font-medium text-slate-600 dark:text-slate-400"
                >
                  Speech Speed
                </label>
                <span className="text-xs font-mono text-slate-700 dark:text-slate-300">
                  {settings.speechSpeed.toFixed(1)}x
                </span>
              </div>
              <input
                id="setting-speech-speed"
                type="range"
                min={0.7}
                max={1.5}
                step={0.1}
                value={settings.speechSpeed}
                onChange={(e) =>
                  onUpdateSettings({ speechSpeed: parseFloat(e.target.value) })
                }
                className="w-full accent-blue-600 cursor-pointer"
              />
            </div>
          </section>

          {/* 2. VOICE & LIVE TALK */}
          <section className="rounded-3xl bg-white dark:bg-[#131924] border border-slate-200/80 dark:border-slate-800/80 p-5 shadow-sm">
            <div className="flex items-center gap-2.5 pb-2 mb-1 border-b border-slate-100 dark:border-slate-800">
              <Mic className="h-4 w-4 text-sky-600 dark:text-sky-400" />
              <h2 className="text-sm font-semibold">Voice &amp; Live Talk</h2>
            </div>

            <div className="divide-y divide-slate-100 dark:divide-slate-800/70">
              <ToggleSwitch
                id="toggle-voice-output"
                label="Voice Output"
                description="Allow spoken audio replies from your assistant"
                checked={settings.voiceOutputEnabled}
                onChange={(v) => onUpdateSettings({ voiceOutputEnabled: v })}
              />
              <ToggleSwitch
                id="toggle-autoplay-voice"
                label="Auto-Play AI Voice"
                description="Automatically speak responses after voice input"
                checked={settings.autoPlayVoice}
                onChange={(v) => onUpdateSettings({ autoPlayVoice: v })}
              />
              <ToggleSwitch
                id="toggle-noise-suppression"
                label="Microphone Noise Suppression"
                description="Reduce background noise during voice capture"
                checked={settings.noiseSuppression}
                onChange={(v) => onUpdateSettings({ noiseSuppression: v })}
              />
              <ToggleSwitch
                id="toggle-auto-send-voice"
                label="Auto-Send Voice Transcript"
                description="Send transcribed speech directly to assistant"
                checked={settings.autoSendVoice}
                onChange={(v) => onUpdateSettings({ autoSendVoice: v })}
              />
              <ToggleSwitch
                id="toggle-live-captions"
                label="Live Voice Captions"
                description="Show real-time transcript during Live Talk"
                checked={settings.liveCaptions}
                onChange={(v) => onUpdateSettings({ liveCaptions: v })}
              />
              <ToggleSwitch
                id="toggle-background-voice"
                label="Background Voice & Continuous Talk (बैकग्राउंड में आवाज़ चालू रखें)"
                description="Keep talking with assistant when visiting Settings or other screens without disconnecting"
                checked={settings.backgroundVoiceEnabled}
                onChange={(v) => onUpdateSettings({ backgroundVoiceEnabled: v })}
              />
              <div className="pt-3.5">
                <SettingsFloatingSelect
                  id="setting-interruption"
                  label="Live Voice Interruption Sensitivity"
                  popupTitle="Interruption Sensitivity"
                  popupSubtitle={settings.liveInterruptionSensitivity}
                  value={settings.liveInterruptionSensitivity}
                  options={INTERRUPTION_OPTIONS}
                  onChange={(val) =>
                    onUpdateSettings({
                      liveInterruptionSensitivity: val as 'low' | 'balanced' | 'high',
                    })
                  }
                />
              </div>
            </div>
          </section>

          {/* 4. PRIVACY & SECURITY */}
          <section className="rounded-2xl bg-white dark:bg-[#111622] border border-slate-200/80 dark:border-slate-800 p-5 space-y-4 shadow-xs">
            <div className="flex items-center gap-2.5 pb-2 border-b border-slate-100 dark:border-slate-800">
              <Shield className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
              <h2 className="text-sm font-semibold">Privacy &amp; Security</h2>
            </div>

            <div className="divide-y divide-slate-100 dark:divide-slate-800/70">
              <ToggleSwitch
                id="toggle-save-history"
                label="Save Chat History"
                description="Persist conversations to your account"
                checked={settings.saveChatHistory}
                onChange={(v) => onUpdateSettings({ saveChatHistory: v })}
              />
              <ToggleSwitch
                id="toggle-app-lock"
                label="App Security Lock"
                description="Require verification after session timeout"
                checked={settings.appLockEnabled}
                onChange={(v) => onUpdateSettings({ appLockEnabled: v })}
              />

              <div className="py-3.5 flex items-center justify-between gap-3">
                <div>
                  <div className="text-sm font-medium">System Permissions (Mic, Camera &amp; Alerts)</div>
                  <div className="text-xs text-slate-500 dark:text-slate-400">
                    Ask Chrome &amp; Android to allow all assistant permissions at once
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => void requestAllSystemPermissions()}
                  className="min-h-[40px] px-3.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold cursor-pointer whitespace-nowrap"
                >
                  {micPermission === 'granted' &&
                  (cameraPermission === 'granted' || cameraPermission === 'unavailable')
                    ? 'All Granted'
                    : 'Allow All'}
                </button>
              </div>

              <div className="py-3.5 flex items-center justify-between gap-3">
                <div>
                  <div className="text-sm font-medium">Microphone Permission</div>
                  <div className="text-xs text-slate-500 dark:text-slate-400">
                    Status: {micPermission}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => void requestMicPermission()}
                  className="min-h-[40px] px-3.5 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-xs font-medium cursor-pointer whitespace-nowrap"
                >
                  {micPermission === 'granted' ? 'Granted' : 'Allow Mic'}
                </button>
              </div>

              <div className="py-3.5 flex items-center justify-between gap-3">
                <div>
                  <div className="text-sm font-medium">Camera Permission</div>
                  <div className="text-xs text-slate-500 dark:text-slate-400">
                    Status: {cameraPermission}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => void requestCameraPermission()}
                  className="min-h-[40px] px-3.5 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-xs font-medium cursor-pointer whitespace-nowrap"
                >
                  {cameraPermission === 'granted' ? 'Granted' : 'Allow Camera'}
                </button>
              </div>

              {(micPermission === 'denied' || cameraPermission === 'denied') && (
                <div className="pt-3.5 space-y-2.5 text-xs text-slate-600 dark:text-slate-300">
                  <div className="rounded-xl bg-amber-50 dark:bg-amber-950/35 border border-amber-200 dark:border-amber-800/60 p-3 space-y-1.5 leading-relaxed">
                    <p className="font-semibold text-amber-900 dark:text-amber-200">
                      Browser &amp; Phone System Allow Steps:
                    </p>
                    <p>
                      1. Chrome Address Bar ke Lock / Tune icon → Permissions → Microphone aur Camera ko Allow karein.
                    </p>
                    <p>
                      2. Android Phone Settings → Apps → Chrome → Permissions → Microphone aur Camera ko Allow karein.
                    </p>
                  </div>
                  {mediaPerms.isEmbeddedFrame && typeof window !== 'undefined' && (
                    <a
                      href={window.location.href}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="min-h-[40px] px-3.5 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-xs font-semibold flex items-center justify-center gap-1.5"
                    >
                      <ExternalLink className="h-3.5 w-3.5" />
                      <span>Open Full Chrome Tab</span>
                    </a>
                  )}
                </div>
              )}
            </div>
          </section>

          {/* 5. STORAGE & DATA */}
          <section className="rounded-3xl bg-white dark:bg-[#131924] border border-slate-200/80 dark:border-slate-800/80 p-5 space-y-4 shadow-sm">
            <div className="flex items-center gap-2.5 pb-2 border-b border-slate-100 dark:border-slate-800">
              <HardDrive className="h-4 w-4 text-slate-700 dark:text-slate-300" />
              <h2 className="text-sm font-semibold">Storage &amp; Data</h2>
            </div>

            <div className="flex items-center justify-between py-1">
              <div>
                <div className="text-sm font-medium">Uploaded Files</div>
                <div className="text-xs text-slate-500 dark:text-slate-400 font-mono">
                  {uploadedFiles.length} items · {formatFileSize(totalBytes)}
                </div>
              </div>
              <button
                type="button"
                onClick={() => {
                  onClearCache();
                  setCacheNotice('Cache cleared.');
                  setTimeout(() => setCacheNotice(null), 2200);
                }}
                className="min-h-[40px] px-3.5 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-xs font-medium cursor-pointer"
              >
                Clear Cache
              </button>
            </div>

            {cacheNotice && (
              <p className="flex items-center gap-1.5 text-xs text-emerald-600 dark:text-emerald-400">
                <Check className="h-3.5 w-3.5" />
                {cacheNotice}
              </p>
            )}

            {uploadedFiles.length > 0 && (
              <div className="max-h-40 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800/70">
                {uploadedFiles.map((file) => (
                  <div
                    key={file.id}
                    className="py-2 flex items-center justify-between gap-2 text-xs"
                  >
                    <span className="truncate">{file.name}</span>
                    <div className="flex items-center gap-2 shrink-0">
                      <span className="font-mono text-slate-500">
                        {formatFileSize(file.size)}
                      </span>
                      <button
                        type="button"
                        onClick={() => onDeleteFile(file.id)}
                        aria-label={`Remove file ${file.name}`}
                        className="min-h-[32px] min-w-[32px] flex items-center justify-center rounded-lg text-slate-400 hover:text-red-600 cursor-pointer"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}

            <div className="pt-3 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between gap-3">
              <div>
                <div className="text-sm font-medium">Clear Chat History</div>
                <div className="text-xs text-slate-500 dark:text-slate-400 font-mono">
                  {messageCount} saved {messageCount === 1 ? 'message' : 'messages'}
                </div>
              </div>
              <button
                type="button"
                onClick={() => setConfirmClearHistory(true)}
                className="min-h-[40px] px-3.5 rounded-xl bg-red-50 dark:bg-red-950/40 text-red-600 dark:text-red-400 hover:bg-red-100 dark:hover:bg-red-950/70 text-xs font-medium cursor-pointer whitespace-nowrap"
              >
                Clear History
              </button>
            </div>
          </section>

          {/* 6. GENERAL & ABOUT */}
          <section className="rounded-3xl bg-white dark:bg-[#131924] border border-slate-200/80 dark:border-slate-800/80 p-5 shadow-sm">
            <div className="flex items-center gap-2.5 pb-2 mb-1 border-b border-slate-100 dark:border-slate-800">
              <SettingsIcon className="h-4 w-4 text-slate-700 dark:text-slate-300" />
              <h2 className="text-sm font-semibold">General &amp; About</h2>
            </div>

            <div className="divide-y divide-slate-100 dark:divide-slate-800/70">
              {(
                [
                  { key: 'help', label: 'Help & Support' },
                  { key: 'about', label: 'About Aura' },
                  { key: 'terms', label: 'Terms and Conditions' },
                  { key: 'privacy', label: 'Privacy Policy' },
                ] as const
              ).map(({ key, label }) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setInfoModal(key)}
                  className="w-full min-h-[48px] flex items-center justify-between text-sm font-medium text-slate-800 dark:text-slate-200 hover:text-blue-600 dark:hover:text-blue-400 cursor-pointer"
                >
                  <span>{label}</span>
                  <ChevronRight className="h-4 w-4 text-slate-400" />
                </button>
              ))}

              <div className="pt-3.5 flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
                <span>App Version</span>
                <span className="font-mono">v{APP_VERSION}</span>
              </div>
            </div>
          </section>

        </div>
      </main>

      <ConfirmDialog
        open={confirmClearHistory}
        title="Clear chat history?"
        description="This will remove all saved messages across your devices."
        confirmLabel="Clear History"
        destructive
        onConfirm={async () => {
          await onClearHistory();
          setConfirmClearHistory(false);
        }}
        onCancel={() => setConfirmClearHistory(false)}
      />

      {infoModal && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="info-modal-title"
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50 backdrop-blur-sm"
        >
          <div className="w-full max-w-md rounded-3xl bg-white dark:bg-[#131924] border border-slate-200 dark:border-slate-800 p-6 shadow-xl space-y-4">
            <h3 id="info-modal-title" className="text-base font-semibold capitalize">
              {infoModal === 'help' && 'Help & Support'}
              {infoModal === 'about' && 'About Aura'}
              {infoModal === 'terms' && 'Terms and Conditions'}
              {infoModal === 'privacy' && 'Privacy Policy'}
            </h3>
            <div className="text-sm text-slate-600 dark:text-slate-300 space-y-2 leading-relaxed max-h-64 overflow-y-auto">
              {infoModal === 'help' && (
                <p>
                  Aura is your intelligent personal AI assistant. For support or voice assistance configuration, please check your settings or contact support.
                </p>
              )}
              {infoModal === 'about' && (
                <p>
                  Aura v{APP_VERSION} is built with cutting-edge AI technologies and multilingual voice capabilities.
                </p>
              )}
              {infoModal === 'terms' && (
                <p>
                  By using Aura, you agree to adhere to privacy guidelines, secure credential management, and responsible usage standards.
                </p>
              )}
              {infoModal === 'privacy' && (
                <p>
                  Your privacy is paramount. Conversations and preferences remain private and are never exposed inappropriately.
                </p>
              )}
            </div>
            <div className="flex justify-end pt-2">
              <button
                type="button"
                onClick={() => setInfoModal(null)}
                className="min-h-[40px] px-4 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold cursor-pointer"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
