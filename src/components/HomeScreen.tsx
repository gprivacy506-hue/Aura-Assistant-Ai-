import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Settings, WifiOff, AlertCircle, X, RefreshCw, Shield, ArrowLeft, ExternalLink } from 'lucide-react';
import type {
  AssistantSettings,
  ChatAttachment,
  ChatMessage,
  ChatResponseStatus,
  InteractionMode,
  LiveConnectionState,
  MicSttStatus,
  OrbState,
  UserProfile,
} from '../types/assistant';
import {
  appendTranscriptSegment,
  buildTtsVoiceStyle,
  extractInitials,
  mergeDictationIntoInput,
  resolveLiveMessageDispatchTarget,
} from '../utils/assistantLogic';
import {
  base64Pcm24ToAudioBuffer,
  blobToBase64,
  createBrowserSpeechRecognition,
  downsampleTo16kHz,
  float32ToPcm16Base64,
  readAnalyserAmplitude,
  stopBrowserSpeech,
  stripMarkdownForSpeech,
  type BrowserSpeechRecognitionInstance,
} from '../utils/audioClient';
import { processFileToAttachment } from '../utils/fileReader';
import {
  getMediaPermissionsSnapshot,
  queryMediaPermissions,
  requestMediaPermissionsFast,
} from '../utils/mediaPermissions';
import { AiOrb } from './AiOrb';
import { ChatPanel } from './ChatPanel';
import { BottomControlBar } from './BottomControlBar';

export interface LiveSessionControls {
  toggleMute: () => void;
  stopLive: () => Promise<void>;
  stopTts: () => void;
}

export interface LiveSessionStatus {
  isActive: boolean;
  state: LiveConnectionState;
  isMuted: boolean;
  speakingTts: boolean;
  liveAiCaption?: string;
}

interface HomeScreenProps {
  profile: UserProfile;
  settings: AssistantSettings;
  effectiveTheme: 'light' | 'dark';
  messages: ChatMessage[];
  isScreenActive?: boolean;
  matureUnlockToken?: string | null;
  isMatureUnlocked?: boolean;
  isPrivacyMode?: boolean;
  onOpenProfile: () => void;
  onOpenSettings: () => void;
  onOpenPrivacy?: () => void;
  onOpenVideoStudio?: () => void;
  onBackToHome?: () => void;
  onUpdateSettings?: (patch: Partial<AssistantSettings>) => void;
  onSelectMode?: (modeId: string) => void;
  onLockMatureModes?: () => void;
  onPersistMessage: (msg: ChatMessage) => Promise<void>;
  onRecordUploadedFile: (att: ChatAttachment) => Promise<void>;
  onGetIdToken?: () => Promise<string | null>;
  onLiveSessionChange?: (status: LiveSessionStatus) => void;
  liveControlsRef?: React.MutableRefObject<LiveSessionControls | null>;
}

function isErrorMessageRecord(m: ChatMessage): boolean {
  if (m.isError) return true;
  const trimmed = (m.content || '').trim();
  if (!trimmed) return false;
  if (trimmed.startsWith('{"error":')) return true;
  if (
    m.role === 'assistant' &&
    trimmed.includes('Unable to process input image') &&
    trimmed.includes('INVALID_ARGUMENT')
  ) {
    return true;
  }
  return false;
}

function sanitizeUiErrorMessage(raw: unknown, fallback = 'Something went wrong. Please try again.'): string {
  const text = raw instanceof Error ? raw.message : String(raw ?? '');
  const trimmed = text.trim();
  if (!trimmed) return fallback;
  if (trimmed.includes('Unable to process input image') || trimmed.includes('INVALID_ARGUMENT')) {
    return 'Unable to process this image. Please try another JPG, PNG, or WebP photo.';
  }
  if (trimmed.startsWith('{')) {
    try {
      const parsed = JSON.parse(trimmed) as { error?: { message?: string } | string; message?: string };
      const nested =
        typeof parsed.error === 'string'
          ? parsed.error
          : parsed.error?.message || parsed.message || '';
      if (nested) {
        return sanitizeUiErrorMessage(nested, fallback);
      }
    } catch {
      return fallback;
    }
  }
  return trimmed.length > 320 ? `${trimmed.slice(0, 317)}...` : trimmed;
}

export const HomeScreen: React.FC<HomeScreenProps> = ({
  profile,
  settings,
  effectiveTheme,
  messages,
  isScreenActive = true,
  matureUnlockToken = null,
  isMatureUnlocked = false,
  isPrivacyMode = false,
  onOpenProfile,
  onOpenSettings,
  onOpenPrivacy,
  onOpenVideoStudio,
  onBackToHome,
  onUpdateSettings,
  onSelectMode,
  onLockMatureModes,
  onPersistMessage,
  onRecordUploadedFile,
  onGetIdToken,
  onLiveSessionChange,
  liveControlsRef,
}) => {
  const [isChatOpen, setIsChatOpen] = useState(false);
  const [inputText, setInputText] = useState('');
  const [attachments, setAttachments] = useState<ChatAttachment[]>([]);
  const [isSending, setIsSending] = useState(false);
  const [responseStatus, setResponseStatus] = useState<ChatResponseStatus>('idle');
  const [optimisticMessages, setOptimisticMessages] = useState<ChatMessage[]>([]);
  const [streamingContent, setStreamingContent] = useState<string>('');
  const [streamingMsgId, setStreamingMsgId] = useState<string | null>(null);

  const [orbState, setOrbState] = useState<OrbState>('idle');
  const [errorBanner, setErrorBanner] = useState<string | null>(null);
  const [isOnline, setIsOnline] = useState(() =>
    typeof navigator !== 'undefined' ? navigator.onLine : true,
  );

  // Voice recording (single-turn Mic STT)
  const [isRecordingVoice, setIsRecordingVoice] = useState(false);
  const [recordingSeconds, setRecordingSeconds] = useState(0);
  const [micSttStatus, setMicSttStatus] = useState<MicSttStatus>('default');

  // TTS playback state
  const [speakingMessageId, setSpeakingMessageId] = useState<string | null>(null);
  const [loadingTtsMessageId, setLoadingTtsMessageId] = useState<string | null>(null);

  // Live Talking state
  const [isLiveActive, setIsLiveActive] = useState(false);
  const [liveState, setLiveState] = useState<LiveConnectionState>('disconnected');
  const [liveRetryAvailable, setLiveRetryAvailable] = useState(false);
  const [isLiveMuted, setIsLiveMuted] = useState(false);
  const [liveUserCaption, setLiveUserCaption] = useState('');
  const [liveAiCaption, setLiveAiCaption] = useState('');
  const [dualModeOverride, setDualModeOverride] = useState<'normal' | 'private' | null>(null);

  // Shared refs for Web Audio & Live WS (avoids stale closures inside callbacks)
  const audioLevelRef = useRef<number>(0);
  const sendingLockRef = useRef<boolean>(false);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const recordingChunksRef = useRef<Blob[]>([]);
  const recordingTimerRef = useRef<number | null>(null);
  const micStreamRef = useRef<MediaStream | null>(null);
  const micCtxRef = useRef<AudioContext | null>(null);
  const micRafRef = useRef<number | null>(null);
  const micLockRef = useRef<boolean>(false);
  const micReadyTimeoutRef = useRef<number | null>(null);
  const micSessionIdRef = useRef<number>(0);
  const sttWsRef = useRef<WebSocket | null>(null);
  const sttProcessorRef = useRef<ScriptProcessorNode | null>(null);
  const sttMuteGainRef = useRef<GainNode | null>(null);
  const sttSetupReadyRef = useRef<boolean>(false);
  const sttTurnResolverRef = useRef<(() => void) | null>(null);
  const dictationPrefixRef = useRef<string>('');
  const dictationCommittedRef = useRef<string>('');
  const dictationPartialRef = useRef<string>('');
  const browserRecognitionRef = useRef<BrowserSpeechRecognitionInstance | null>(null);
  const micSttStatusRef = useRef<MicSttStatus>('default');
  micSttStatusRef.current = micSttStatus;

  const ttsAudioCtxRef = useRef<AudioContext | null>(null);
  const ttsSourceRef = useRef<AudioBufferSourceNode | null>(null);
  const ttsAudioElRef = useRef<HTMLAudioElement | null>(null);
  const ttsObjectUrlRef = useRef<string | null>(null);
  const ttsRafRef = useRef<number | null>(null);
  const ttsReqIdRef = useRef<number>(0);
  const ttsCacheRef = useRef<Map<string, { bytes: Uint8Array; mimeType: string }>>(new Map());

  const liveWsRef = useRef<WebSocket | null>(null);
  const liveInputCtxRef = useRef<AudioContext | null>(null);
  const liveOutputCtxRef = useRef<AudioContext | null>(null);
  const liveStreamRef = useRef<MediaStream | null>(null);
  const liveProcessorRef = useRef<ScriptProcessorNode | null>(null);
  const liveMutedRef = useRef<boolean>(false);
  const liveNextStartRef = useRef<number>(0);
  const liveScheduledNodesRef = useRef<Set<AudioBufferSourceNode>>(new Set());
  const liveInputAnalyserRef = useRef<AnalyserNode | null>(null);
  const liveOutputAnalyserRef = useRef<AnalyserNode | null>(null);
  const liveMeterRafRef = useRef<number | null>(null);
  const liveUserTranscriptRef = useRef<string>('');
  const liveAiTranscriptRef = useRef<string>('');
  const liveLockRef = useRef<boolean>(false);
  const liveSetupReadyRef = useRef<boolean>(false);
  const liveUserClosingRef = useRef<boolean>(false);
  const liveConnectTimeoutRef = useRef<number | null>(null);
  const livePingIntervalRef = useRef<number | null>(null);
  const liveReconnectAttemptRef = useRef<number>(0);
  const liveActiveRef = useRef<boolean>(false);
  const liveGreetedThisSessionRef = useRef<boolean>(false);
  const liveStateRef = useRef<LiveConnectionState>('disconnected');
  liveStateRef.current = liveState;
  const pendingLiveInputsRef = useRef<
    Array<{
      text: string;
      attachments: Array<{
        name: string;
        kind: ChatAttachment['kind'];
        mimeType: string;
        base64Data: string;
        textPreview?: string;
      }>;
    }>
  >([]);
  const liveStreamingMsgIdRef = useRef<string | null>(null);

  const settingsRef = useRef(settings);
  settingsRef.current = settings;
  const messagesRef = useRef(messages);
  messagesRef.current = messages;
  const profileRef = useRef(profile);
  profileRef.current = profile;
  const onGetIdTokenRef = useRef(onGetIdToken);
  onGetIdTokenRef.current = onGetIdToken;
  const isRecordingVoiceRef = useRef(isRecordingVoice);
  isRecordingVoiceRef.current = isRecordingVoice;
  const lastVoiceDetectedAtRef = useRef<number>(0);
  const matureUnlockTokenRef = useRef<string | null>(matureUnlockToken);
  matureUnlockTokenRef.current = matureUnlockToken;
  const isPrivacyModeRef = useRef<boolean>(isPrivacyMode);
  isPrivacyModeRef.current = isPrivacyMode;
  const lastLiveModeRef = useRef<string>(settings.assistantMode);
  const lastLiveLanguageRef = useRef<string>(settings.preferredLanguage);
  const lastLiveVoiceRef = useRef<string>(settings.voiceName);
  const lastTtsVoiceRef = useRef<string>(settings.voiceName);

  useEffect(() => {
    if (
      isLiveActive &&
      settings.assistantMode !== lastLiveModeRef.current &&
      liveWsRef.current?.readyState === WebSocket.OPEN
    ) {
      liveWsRef.current.send(
        JSON.stringify({
          type: 'mode_switch',
          assistantMode: settings.assistantMode,
          customModePrompt: settings.customModePrompt,
          matureUnlockToken: matureUnlockTokenRef.current || undefined,
        }),
      );
    }
    lastLiveModeRef.current = settings.assistantMode;
  }, [isLiveActive, settings.assistantMode, settings.customModePrompt]);

  useEffect(() => {
    if (
      isLiveActive &&
      settings.preferredLanguage !== lastLiveLanguageRef.current &&
      liveWsRef.current?.readyState === WebSocket.OPEN
    ) {
      liveWsRef.current.send(
        JSON.stringify({
          type: 'language_switch',
          preferredLanguage: settings.preferredLanguage,
        }),
      );
    }
    lastLiveLanguageRef.current = settings.preferredLanguage;
  }, [isLiveActive, settings.preferredLanguage]);

  useEffect(() => {
    const onOnline = () => setIsOnline(true);
    const onOffline = () => setIsOnline(false);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, []);

  const stopTtsPlayback = useCallback(() => {
    ttsReqIdRef.current += 1;
    if (ttsRafRef.current) {
      cancelAnimationFrame(ttsRafRef.current);
      ttsRafRef.current = null;
    }
    try {
      ttsSourceRef.current?.stop();
    } catch {
      // Ignore already stopped
    }
    ttsSourceRef.current = null;
    stopBrowserSpeech();

    if (ttsAudioElRef.current) {
      try {
        ttsAudioElRef.current.pause();
        ttsAudioElRef.current.src = '';
      } catch {
        // Ignore cleanup errors
      }
      ttsAudioElRef.current = null;
    }

    if (ttsObjectUrlRef.current) {
      try {
        URL.revokeObjectURL(ttsObjectUrlRef.current);
      } catch {
        // Ignore
      }
      ttsObjectUrlRef.current = null;
    }

    audioLevelRef.current = 0;
    setLoadingTtsMessageId(null);
    setSpeakingMessageId(null);
    if (!isRecordingVoiceRef.current && !liveActiveRef.current) {
      setOrbState('idle');
    }
  }, []);

  useEffect(() => {
    if (settings.voiceName !== lastTtsVoiceRef.current) {
      lastTtsVoiceRef.current = settings.voiceName;
      stopTtsPlayback();
    }
  }, [settings.voiceName, stopTtsPlayback]);

  const speakText = useCallback(
    async (text: string, messageId: string, isManual = true) => {
      if (!isManual && !settingsRef.current.voiceOutputEnabled) return;

      const cleanSpeakable = stripMarkdownForSpeech(text);

      if (!cleanSpeakable) {
        if (isManual) {
          setErrorBanner('This message has no readable text to play.');
        }
        return;
      }

      stopTtsPlayback();
      const requestId = ++ttsReqIdRef.current;
      setErrorBanner(null);

      const requestedVoice = settingsRef.current.voiceName;
      const requestedLanguage = settingsRef.current.preferredLanguage;
      const requestedStyle = buildTtsVoiceStyle(settingsRef.current);
      const playbackRate = Math.max(0.5, Math.min(2.0, settingsRef.current.speechSpeed || 1.0));

      const cacheKey = `${requestedVoice}::${requestedLanguage}::${requestedStyle}::${cleanSpeakable}`;
      let audioEntry = ttsCacheRef.current.get(cacheKey);

      if (!navigator.onLine && !audioEntry) {
        if (isManual) {
          setErrorBanner(`You are offline. Reconnect to play ${requestedVoice} voice.`);
        }
        return;
      }

      setLoadingTtsMessageId(messageId);

      // Initialize & unlock AudioContext synchronously inside user tap to satisfy mobile autoplay policies
      let ctx: AudioContext | null = null;
      try {
        ctx = ttsAudioCtxRef.current ?? new AudioContext();
        ttsAudioCtxRef.current = ctx;
        if (ctx.state === 'suspended') {
          void Promise.race([
            ctx.resume().catch(() => {}),
            new Promise<void>((resolve) => window.setTimeout(resolve, 250)),
          ]);
        }
      } catch (ctxErr) {
        console.warn('[TTS] AudioContext unavailable; will use HTMLAudioElement playback:', ctxErr);
      }

      try {
        if (!audioEntry) {
          const res = await fetch('/api/tts', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              text: cleanSpeakable,
              voiceName: requestedVoice,
              style: requestedStyle,
              language: requestedLanguage,
            }),
          });
          const data = (await res.json().catch(() => ({}))) as {
            audioBase64?: string;
            mimeType?: string;
            voiceName?: string;
            error?: string;
            code?: string;
            quotaExceeded?: boolean;
          };

          if (
            ttsReqIdRef.current !== requestId ||
            settingsRef.current.voiceName !== requestedVoice
          ) {
            return;
          }

          if (res.status === 429 || data.quotaExceeded || data.code === 'TTS_QUOTA_EXCEEDED') {
            throw new Error(
              data.error ||
                `${requestedVoice} voice is temporarily busy due to high demand. Please try again in a moment.`,
            );
          }

          if (!res.ok || !data.audioBase64) {
            throw new Error(
              data.error ||
                (res.status === 403
                  ? `Unable to play ${requestedVoice} voice because the Gemini API key was rejected (403). Please verify your key in Google AI Studio (Settings > Secrets).`
                  : `${requestedVoice} voice is temporarily unavailable (${res.status}). Please try again.`),
            );
          }

          if (data.voiceName && data.voiceName !== requestedVoice) {
            throw new Error(
              `Voice mismatch blocked (${data.voiceName} instead of ${requestedVoice}).`,
            );
          }

          const binary = atob(data.audioBase64);
          const bytes = new Uint8Array(binary.length);
          for (let i = 0; i < binary.length; i++) {
            bytes[i] = binary.charCodeAt(i);
          }

          if (bytes.byteLength < 44) {
            throw new Error('Received empty or invalid audio payload from speech synthesizer.');
          }

          audioEntry = {
            bytes,
            mimeType: data.mimeType || 'audio/wav',
          };
          if (ttsCacheRef.current.size >= 16) {
            const oldestKey = ttsCacheRef.current.keys().next().value;
            if (oldestKey) ttsCacheRef.current.delete(oldestKey);
          }
          ttsCacheRef.current.set(cacheKey, audioEntry);
        }

        if (
          ttsReqIdRef.current !== requestId ||
          settingsRef.current.voiceName !== requestedVoice
        ) {
          return;
        }

        setLoadingTtsMessageId(null);
        setSpeakingMessageId(messageId);
        setOrbState('ai-speaking');

        // Primary: Web Audio API decode + analyser for orb reactivity
        if (ctx) {
          try {
            if (ctx.state === 'suspended') {
              await Promise.race([
                ctx.resume().catch(() => {}),
                new Promise<void>((resolve) => window.setTimeout(resolve, 250)),
              ]);
            }
            const pcmCopy = new Uint8Array(audioEntry.bytes.byteLength);
            pcmCopy.set(audioEntry.bytes);
            const audioBuffer = await ctx.decodeAudioData(pcmCopy.buffer);
            if (
              ttsReqIdRef.current !== requestId ||
              settingsRef.current.voiceName !== requestedVoice
            ) {
              return;
            }

            const source = ctx.createBufferSource();
            source.buffer = audioBuffer;
            source.playbackRate.value = playbackRate;

            const analyser = ctx.createAnalyser();
            analyser.fftSize = 256;
            source.connect(analyser);
            analyser.connect(ctx.destination);

            const dataBuf = new Uint8Array(analyser.frequencyBinCount);
            const tick = () => {
              if (ttsReqIdRef.current !== requestId) return;
              audioLevelRef.current = readAnalyserAmplitude(analyser, dataBuf);
              ttsRafRef.current = requestAnimationFrame(tick);
            };
            ttsRafRef.current = requestAnimationFrame(tick);

            ttsSourceRef.current = source;
            source.onended = () => {
              if (ttsReqIdRef.current === requestId) {
                stopTtsPlayback();
              }
            };
            source.start(0);
            return;
          } catch (decodeErr) {
            console.warn('[TTS] Web Audio decode/play failed; trying HTMLAudioElement playback:', decodeErr);
          }
        }

        // Secondary local audio player for exact synthesized voice bytes (never changes voice)
        const blob = new Blob([audioEntry.bytes.buffer.slice(0) as ArrayBuffer], {
          type: audioEntry.mimeType,
        });
        const objectUrl = URL.createObjectURL(blob);
        ttsObjectUrlRef.current = objectUrl;
        const audio = new Audio(objectUrl);
        audio.playbackRate = playbackRate;
        ttsAudioElRef.current = audio;

        audio.onended = () => {
          if (ttsReqIdRef.current === requestId) {
            stopTtsPlayback();
          }
        };
        audio.onerror = () => {
          if (ttsReqIdRef.current === requestId) {
            console.error('[TTS] HTMLAudioElement playback error.');
            setErrorBanner('Unable to play synthesized audio format on this device.');
            stopTtsPlayback();
          }
        };

        await audio.play();
      } catch (err) {
        if (ttsReqIdRef.current !== requestId) return;
        console.error('[TTS] Voice playback failed:', err);
        if (isManual) {
          setErrorBanner(
            err instanceof Error
              ? err.message
              : `Unable to play ${requestedVoice} voice right now.`,
          );
        }
        stopTtsPlayback();
      }
    },
    [stopTtsPlayback],
  );

  const sendPromptToAssistant = useCallback(
    async (
      promptText: string,
      pendingAttachments: ChatAttachment[],
      mode: InteractionMode,
      forceOpenChat = true,
    ) => {
      if (sendingLockRef.current) {
        console.warn('[Chat] Request already in progress; ignoring duplicate send.');
        return;
      }

      const cleanPrompt = promptText.trim();
      if (!cleanPrompt && pendingAttachments.length === 0) return;

      if (!navigator.onLine) {
        setResponseStatus('error');
        setErrorBanner('You appear to be offline. Reconnect to message your assistant.');
        return;
      }

      sendingLockRef.current = true;
      setErrorBanner(null);
      if (forceOpenChat) {
        setIsChatOpen(true);
      }
      setIsSending(true);
      setResponseStatus('sending');
      setOrbState('thinking');

      const userMsgId = `msg_${Date.now()}_u`;
      const userMessage: ChatMessage = {
        id: userMsgId,
        role: 'user',
        content: cleanPrompt || 'Shared attachments',
        mode,
        attachments: pendingAttachments,
        attachmentNames: pendingAttachments.map((a) => a.name),
        createdAt: new Date().toISOString(),
      };

      const historySnapshot = messagesRef.current
        .filter((m) => !isErrorMessageRecord(m))
        .slice(-16)
        .map((m) => ({
          role: m.role,
          content: m.content,
        }));

      // Render user message immediately & persist asynchronously without blocking AI request
      setOptimisticMessages((prev) => [...prev.filter((m) => !m.isError), userMessage]);
      void onPersistMessage(userMessage).catch((err) => {
        console.error('[Chat] Background user message persistence failed:', err);
      });
      if (pendingAttachments.length > 0) {
        void Promise.all(pendingAttachments.map((att) => onRecordUploadedFile(att))).catch((err) => {
          console.error('[Chat] Background file metadata persistence failed:', err);
        });
      }

      const assistantMsgId = `msg_${Date.now()}_a`;
      setStreamingMsgId(assistantMsgId);
      setStreamingContent('');

      try {
        const idToken = await onGetIdTokenRef.current?.();
        const headers: Record<string, string> = { 'Content-Type': 'application/json' };
        if (idToken) {
          headers.Authorization = `Bearer ${idToken}`;
        }
        if (matureUnlockTokenRef.current) {
          headers['x-mature-unlock-token'] = matureUnlockTokenRef.current;
        }
        const activeProfile = profileRef.current;

        const res = await fetch('/api/chat', {
          method: 'POST',
          headers,
          body: JSON.stringify({
            history: historySnapshot,
            prompt: cleanPrompt,
            isPrivacyMode: Boolean(isPrivacyModeRef.current),
            attachments: pendingAttachments.map((a) => ({
              name: a.name,
              mimeType: a.mimeType,
              base64Data: a.base64Data,
              textPreview: a.textPreview,
            })),
            settings: settingsRef.current,
            user: activeProfile
              ? {
                  uid: activeProfile.uid,
                  displayName: activeProfile.displayName,
                  email: activeProfile.email,
                }
              : undefined,
          }),
        });

        if (!res.ok) {
          const errJson = (await res.json().catch(() => ({}))) as { error?: string };
          throw new Error(errJson.error || `Assistant error (${res.status}).`);
        }

        setResponseStatus('thinking');

        const reader = res.body?.getReader();
        if (!reader) {
          throw new Error('Response stream unavailable.');
        }

        const decoder = new TextDecoder();
        let buffer = '';
        let fullText = '';
        let hasReceivedFirstToken = false;
        let streamRafId: number | null = null;
        const flushStreamText = () => {
          streamRafId = null;
          setStreamingContent(fullText);
        };
        const scheduleStreamText = () => {
          if (streamRafId === null) {
            streamRafId = window.requestAnimationFrame(flushStreamText);
          }
        };

        try {
          while (true) {
            const { value, done } = await reader.read();
            if (done) break;
            buffer += decoder.decode(value, { stream: true }).replace(/\r\n/g, '\n');

            const blocks = buffer.split('\n\n');
            buffer = blocks.pop() ?? '';

            for (const block of blocks) {
              const trimmed = block.trim();
              if (!trimmed || trimmed.startsWith(':')) continue;
              if (!trimmed.startsWith('data:')) continue;
              const jsonStr = trimmed.slice(5).trim();
              if (!jsonStr) continue;
              try {
                const parsed = JSON.parse(jsonStr) as {
                  text?: string;
                  done?: boolean;
                  error?: string;
                  dualMode?: 'normal' | 'private';
                };
                if (parsed.dualMode === 'private' || parsed.dualMode === 'normal') {
                  setDualModeOverride(parsed.dualMode);
                }
                if (parsed.error) {
                  throw new Error(parsed.error);
                }
                if (parsed.text) {
                  if (!hasReceivedFirstToken) {
                    hasReceivedFirstToken = true;
                    setResponseStatus('generating');
                  }
                  fullText += parsed.text;
                  scheduleStreamText();
                }
              } catch (parseErr) {
                if (parseErr instanceof Error && parseErr.message !== 'Unexpected end of JSON input') {
                  throw parseErr;
                }
              }
            }
          }
        } finally {
          if (streamRafId !== null) {
            window.cancelAnimationFrame(streamRafId);
            streamRafId = null;
          }
        }

        const finalText = fullText.trim() || 'I received your message.';
        const assistantMessage: ChatMessage = {
          id: assistantMsgId,
          role: 'assistant',
          content: finalText,
          mode,
          createdAt: new Date().toISOString(),
        };

        setOptimisticMessages((prev) => [...prev, assistantMessage]);
        setStreamingMsgId(null);
        setStreamingContent('');
        setResponseStatus('completed');
        void onPersistMessage(assistantMessage).catch((err) => {
          console.error('[Chat] Background assistant message persistence failed:', err);
        });

        if (
          settingsRef.current.voiceOutputEnabled &&
          (settingsRef.current.autoPlayVoice || mode === 'voice')
        ) {
          void speakText(finalText, assistantMsgId, false);
        } else {
          setOrbState('idle');
        }
      } catch (err) {
        const message = sanitizeUiErrorMessage(
          err,
          'Failed to receive assistant response. Please try again.',
        );
        console.error('[Chat] Failed receiving assistant response:', err);
        setStreamingMsgId(null);
        setStreamingContent('');
        setResponseStatus('idle');
        setOrbState('idle');
        setErrorBanner(message);
      } finally {
        sendingLockRef.current = false;
        setIsSending(false);
      }
    },
    [onPersistMessage, onRecordUploadedFile, speakText],
  );

  const handleInputChange = useCallback((nextText: string) => {
    setInputText(nextText);
    if (micReadyTimeoutRef.current) {
      window.clearTimeout(micReadyTimeoutRef.current);
      micReadyTimeoutRef.current = null;
    }
    if (micSttStatusRef.current === 'ready' || micSttStatusRef.current === 'error') {
      setMicSttStatus('default');
    }
  }, []);

  const handleSendText = () => {
    if (isSending || sendingLockRef.current) return;
    const textToSend = inputText;
    const filesToSend = attachments;
    if (!textToSend.trim() && filesToSend.length === 0) return;
    if (micReadyTimeoutRef.current) {
      window.clearTimeout(micReadyTimeoutRef.current);
      micReadyTimeoutRef.current = null;
    }
    if (micSttStatusRef.current === 'ready' || micSttStatusRef.current === 'error') {
      setMicSttStatus('default');
    }

    if (isLiveActive) {
      const cleanLiveText = textToSend.trim();
      const target = resolveLiveMessageDispatchTarget({
        isLiveActive: true,
        liveSetupReady: liveSetupReadyRef.current,
        wsOpen: liveWsRef.current?.readyState === WebSocket.OPEN,
        liveState: liveStateRef.current,
      });

      if (target === 'http-fallback') {
        setInputText('');
        setAttachments([]);
        void sendPromptToAssistant(textToSend, filesToSend, 'text', true);
        return;
      }

      setErrorBanner(null);
      setInputText('');
      setAttachments([]);

      const liveUserMsg: ChatMessage = {
        id: `msg_${Date.now()}_lu_txt`,
        role: 'user',
        content: cleanLiveText || 'Shared attachments',
        mode: 'live',
        attachments: filesToSend,
        attachmentNames: filesToSend.map((a) => a.name),
        createdAt: new Date().toISOString(),
      };
      setOptimisticMessages((prev) => [...prev.filter((m) => !m.isError), liveUserMsg]);
      void onPersistMessage(liveUserMsg).catch((err) => {
        console.error('[LiveChat] Failed persisting live user message:', err);
      });
      if (filesToSend.length > 0) {
        void Promise.all(filesToSend.map((att) => onRecordUploadedFile(att))).catch((err) => {
          console.error('[LiveChat] Failed recording live file metadata:', err);
        });
      }

      const interruptedAi = liveAiTranscriptRef.current.trim();
      if (interruptedAi) {
        const prevAiMsg: ChatMessage = {
          id: liveStreamingMsgIdRef.current || `msg_${Date.now()}_la_prev`,
          role: 'assistant',
          content: interruptedAi,
          mode: 'live',
          createdAt: new Date().toISOString(),
        };
        liveAiTranscriptRef.current = '';
        liveStreamingMsgIdRef.current = null;
        if (!sendingLockRef.current) {
          setStreamingMsgId(null);
          setStreamingContent('');
        }
        setOptimisticMessages((prev) => [...prev, prevAiMsg]);
        void onPersistMessage(prevAiMsg);
      }
      if (cleanLiveText) {
        setLiveUserCaption(cleanLiveText);
        setLiveAiCaption('');
      }

      const payload = {
        text: cleanLiveText,
        attachments: filesToSend.map((a) => ({
          name: a.name,
          kind: a.kind,
          mimeType: a.mimeType,
          base64Data: a.base64Data,
          textPreview: a.textPreview,
        })),
      };

      if (target === 'ws-immediate' && liveWsRef.current) {
        liveWsRef.current.send(
          JSON.stringify({
            type: 'live_user_input',
            ...payload,
          }),
        );
      } else {
        pendingLiveInputsRef.current.push(payload);
      }
      return;
    }

    setInputText('');
    setAttachments([]);
    void sendPromptToAssistant(textToSend, filesToSend, 'text', true);
  };

  const handleAddFiles = async (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    setErrorBanner(null);
    const next: ChatAttachment[] = [];
    for (const file of Array.from(fileList)) {
      if (attachments.length + next.length >= 5) {
        setErrorBanner('You can attach up to 5 files per message.');
        break;
      }
      try {
        const processed = await processFileToAttachment(file);
        next.push(processed);
      } catch (err) {
        setErrorBanner(sanitizeUiErrorMessage(err, 'Unable to attach file.'));
      }
    }
    if (next.length > 0) {
      setAttachments((prev) => [...prev, ...next]);
    }
  };

  // Single-turn Microphone Voice Input (Real-time /ws/stt + recorded fallback /api/transcribe)
  const closeSttWebSocket = useCallback(() => {
    sttSetupReadyRef.current = false;
    if (sttTurnResolverRef.current) {
      sttTurnResolverRef.current();
      sttTurnResolverRef.current = null;
    }
    try {
      sttProcessorRef.current?.disconnect();
    } catch {
      // Ignore disconnect errors
    }
    sttProcessorRef.current = null;
    try {
      sttMuteGainRef.current?.disconnect();
    } catch {
      // Ignore disconnect errors
    }
    sttMuteGainRef.current = null;
    if (sttWsRef.current) {
      const ws = sttWsRef.current;
      sttWsRef.current = null;
      ws.onopen = null;
      ws.onmessage = null;
      ws.onerror = null;
      ws.onclose = null;
      try {
        if (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING) {
          ws.close(1000, 'STT capture ended');
        }
      } catch {
        // Ignore WS close errors
      }
    }
  }, []);

  const releaseMicCaptureHardware = useCallback(() => {
    if (recordingTimerRef.current) {
      window.clearInterval(recordingTimerRef.current);
      recordingTimerRef.current = null;
    }
    if (micRafRef.current) {
      cancelAnimationFrame(micRafRef.current);
      micRafRef.current = null;
    }
    try {
      sttProcessorRef.current?.disconnect();
    } catch {
      // Ignore
    }
    sttProcessorRef.current = null;
    try {
      sttMuteGainRef.current?.disconnect();
    } catch {
      // Ignore
    }
    sttMuteGainRef.current = null;
    micStreamRef.current?.getTracks().forEach((t) => {
      try {
        t.stop();
      } catch {
        // Ignore
      }
    });
    micStreamRef.current = null;
    audioLevelRef.current = 0;
    setIsRecordingVoice(false);
    setRecordingSeconds(0);
  }, []);

  const stopVoiceRecordingCleanup = useCallback(() => {
    micSessionIdRef.current += 1;
    if (micReadyTimeoutRef.current) {
      window.clearTimeout(micReadyTimeoutRef.current);
      micReadyTimeoutRef.current = null;
    }
    closeSttWebSocket();
    releaseMicCaptureHardware();
    if (micCtxRef.current) {
      void micCtxRef.current.close().catch(() => {});
      micCtxRef.current = null;
    }
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
      mediaRecorderRef.current.ondataavailable = null;
      mediaRecorderRef.current.onstop = null;
      try {
        mediaRecorderRef.current.stop();
      } catch {
        // Ignore
      }
    }
    if (browserRecognitionRef.current) {
      try {
        browserRecognitionRef.current.abort();
      } catch {
        // Ignore
      }
      browserRecognitionRef.current = null;
    }
    mediaRecorderRef.current = null;
    micLockRef.current = false;
  }, [closeSttWebSocket, releaseMicCaptureHardware]);

  const mapMicCaptureError = (err: unknown, context: 'stt' | 'live' = 'live'): string => {
    const name = err instanceof DOMException ? err.name : err instanceof Error ? err.name : '';
    const rawMsg = err instanceof Error ? err.message : String(err ?? '');
    const suffix = context === 'live' ? 'tap Retry' : 'try again';
    if (
      name === 'NotAllowedError' ||
      name === 'PermissionDeniedError' ||
      name === 'SecurityError' ||
      /permission denied|not allowed/i.test(rawMsg)
    ) {
      return `Microphone permission is not allowed yet. Tap "Allow Mic & Cam", enable Mic & Camera in Chrome address bar Lock icon + Android Phone Settings (Apps > Chrome > Permissions), and ${suffix}.`;
    }
    if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
      return `No microphone was found on this device. Connect a microphone and ${suffix}.`;
    }
    if (name === 'NotReadableError' || name === 'TrackStartError') {
      return `Your microphone is busy in another app or tab. Close it and ${suffix}.`;
    }
    if (name === 'OverconstrainedError') {
      return `Your microphone settings are not supported on this device. Please ${suffix}.`;
    }
    if (name === 'NotSupportedError') {
      return 'Microphone recording is not supported in this browser.';
    }
    return `Unable to access your microphone. Please check permissions and ${suffix}.`;
  };

  const handleToggleVoiceInput = async () => {
    if (isLiveActive) return;

    if (isRecordingVoiceRef.current) {
      if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
        mediaRecorderRef.current.stop();
      } else {
        stopVoiceRecordingCleanup();
        setMicSttStatus('default');
        setOrbState('idle');
      }
      return;
    }

    if (
      micLockRef.current ||
      micSttStatusRef.current === 'processing' ||
      micSttStatusRef.current === 'transcribing'
    ) {
      return;
    }

    if (micReadyTimeoutRef.current) {
      window.clearTimeout(micReadyTimeoutRef.current);
      micReadyTimeoutRef.current = null;
    }

    stopTtsPlayback();
    setErrorBanner(null);

    if (!navigator.onLine) {
      console.warn('[STT] Cannot start speech-to-text while offline.');
      setMicSttStatus('error');
      setErrorBanner('You appear to be offline. Reconnect to use voice-to-text.');
      return;
    }

    if (!navigator.mediaDevices || typeof navigator.mediaDevices.getUserMedia !== 'function') {
      console.warn('[STT] navigator.mediaDevices.getUserMedia is not supported.');
      setMicSttStatus('error');
      setErrorBanner('Microphone input is not supported in this browser.');
      return;
    }

    if (typeof MediaRecorder === 'undefined') {
      console.error('[STT] MediaRecorder API is not supported.');
      setMicSttStatus('error');
      setErrorBanner('Audio recording is not supported in this browser.');
      return;
    }

    micLockRef.current = true;
    const sessionId = ++micSessionIdRef.current;
    dictationPrefixRef.current = inputText;
    dictationCommittedRef.current = '';
    dictationPartialRef.current = '';

    try {
      let stream: MediaStream;
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          audio: {
            channelCount: 1,
            echoCancellation: true,
            noiseSuppression: settingsRef.current.noiseSuppression,
            autoGainControl: true,
          },
        });
      } catch (initialErr) {
        const isPerm =
          (initialErr instanceof DOMException &&
            (initialErr.name === 'NotAllowedError' || initialErr.name === 'SecurityError')) ||
          /permission denied|not allowed/i.test(String((initialErr as Error)?.message || initialErr));
        if (isPerm) {
          throw initialErr;
        }
        // Fallback for browsers/devices that reject extended constraints
        stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      }

      if (sessionId !== micSessionIdRef.current) {
        stream.getTracks().forEach((t) => t.stop());
        micLockRef.current = false;
        return;
      }

      const audioTracks = stream.getAudioTracks();
      if (audioTracks.length === 0) {
        stream.getTracks().forEach((t) => t.stop());
        throw new DOMException('No active microphone audio track detected.', 'NotFoundError');
      }

      micStreamRef.current = stream;

      const ctx = new AudioContext();
      micCtxRef.current = ctx;
      if (ctx.state === 'suspended') {
        void ctx.resume().catch(() => {});
      }

      const source = ctx.createMediaStreamSource(stream);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 256;
      source.connect(analyser);

      const buf = new Uint8Array(analyser.frequencyBinCount);
      lastVoiceDetectedAtRef.current = 0;
      const updateLevel = () => {
        if (sessionId !== micSessionIdRef.current) return;
        const amp = readAnalyserAmplitude(analyser, buf);
        audioLevelRef.current = amp;
        const now = performance.now();
        if (amp > 0.045) {
          lastVoiceDetectedAtRef.current = now;
          setOrbState((prev) => (prev === 'user-speaking' ? prev : 'user-speaking'));
        } else if (now - lastVoiceDetectedAtRef.current > 420) {
          setOrbState((prev) => (prev === 'listening' ? prev : 'listening'));
        }
        micRafRef.current = requestAnimationFrame(updateLevel);
      };
      micRafRef.current = requestAnimationFrame(updateLevel);

      const preferredMimeCandidates = [
        'audio/webm;codecs=opus',
        'audio/webm',
        'audio/mp4',
        'audio/ogg;codecs=opus',
      ];
      const chosenMime = preferredMimeCandidates.find((m) => MediaRecorder.isTypeSupported(m));
      const recorder = chosenMime
        ? new MediaRecorder(stream, { mimeType: chosenMime })
        : new MediaRecorder(stream);

      // Start client-side Web Speech recognition in parallel for instant client transcription
      const lang = settingsRef.current.preferredLanguage;
      const speechLang = lang === 'Hindi' ? 'hi-IN' : lang === 'Bangla' ? 'bn-BD' : 'en-US';
      const recognition = createBrowserSpeechRecognition(speechLang);
      if (recognition) {
        browserRecognitionRef.current = recognition;
        recognition.onresult = (ev: unknown) => {
          if (sessionId !== micSessionIdRef.current) return;
          const speechEvent = ev as {
            resultIndex: number;
            results: Array<{
              isFinal: boolean;
              0: { transcript: string };
            }>;
          };
          let interim = '';
          let final = '';
          for (let i = speechEvent.resultIndex; i < speechEvent.results.length; i++) {
            const item = speechEvent.results[i];
            if (item.isFinal) {
              final += item[0].transcript;
            } else {
              interim += item[0].transcript;
            }
          }
          if (final) {
            dictationCommittedRef.current = appendTranscriptSegment(
              dictationCommittedRef.current,
              final,
            );
          }
          dictationPartialRef.current = interim;
          const liveText = appendTranscriptSegment(
            dictationCommittedRef.current,
            dictationPartialRef.current,
          ).trim();
          if (liveText) {
            const merged = mergeDictationIntoInput(
              dictationPrefixRef.current,
              dictationCommittedRef.current,
              dictationPartialRef.current,
            );
            setInputText(merged);
            setIsChatOpen(true);
          }
        };
        recognition.onerror = () => {};
        try {
          recognition.start();
        } catch {
          // Ignore
        }
      }

      recordingChunksRef.current = [];
      recorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) {
          recordingChunksRef.current.push(ev.data);
        }
      };

      recorder.onstop = async () => {
        if (browserRecognitionRef.current) {
          try {
            browserRecognitionRef.current.stop();
          } catch {
            // Ignore
          }
          browserRecognitionRef.current = null;
        }
        const chunks = recordingChunksRef.current;
        const mimeType = recorder.mimeType || chosenMime || 'audio/webm';
        const activeWs = sttWsRef.current;
        const liveWasReady = sttSetupReadyRef.current;
        mediaRecorderRef.current = null;

        // Release hardware mic immediately while processing transcription
        releaseMicCaptureHardware();

        if (sessionId !== micSessionIdRef.current) {
          closeSttWebSocket();
          if (micCtxRef.current) {
            void micCtxRef.current.close().catch(() => {});
            micCtxRef.current = null;
          }
          return;
        }

        setMicSttStatus('processing');
        setOrbState('thinking');

        // Flush any trailing realtime transcript frames from /ws/stt
        if (activeWs && liveWasReady && activeWs.readyState === WebSocket.OPEN) {
          try {
            activeWs.send(JSON.stringify({ type: 'end' }));
            await Promise.race([
              new Promise<void>((resolve) => {
                sttTurnResolverRef.current = resolve;
              }),
              new Promise<void>((resolve) => window.setTimeout(resolve, 900)),
            ]);
          } catch {
            // Ignore WS flush errors; fallback below handles clip if needed
          }
        }

        closeSttWebSocket();
        if (micCtxRef.current) {
          void micCtxRef.current.close().catch(() => {});
          micCtxRef.current = null;
        }

        if (sessionId !== micSessionIdRef.current) {
          return;
        }

        const liveTranscript = appendTranscriptSegment(
          dictationCommittedRef.current,
          dictationPartialRef.current,
        ).trim();

        if (liveTranscript) {
          const merged = mergeDictationIntoInput(dictationPrefixRef.current, liveTranscript, '');
          setInputText(merged);
          setIsChatOpen(true);
          setMicSttStatus('ready');
          setOrbState('idle');
          micReadyTimeoutRef.current = window.setTimeout(() => {
            setMicSttStatus((prev) => (prev === 'ready' ? 'default' : prev));
          }, 3000);
          return;
        }

        const blob = new Blob(chunks, { type: mimeType });
        if (chunks.length === 0 || blob.size < 120) {
          console.warn('[STT] Recorded audio empty or too short:', blob.size);
          setInputText(dictationPrefixRef.current);
          setOrbState('idle');
          setMicSttStatus('error');
          setErrorBanner('No speech was detected. Tap the microphone and try again.');
          return;
        }

        if (!navigator.onLine) {
          console.error('[STT] Lost network connection before sending audio.');
          setInputText(dictationPrefixRef.current);
          setOrbState('idle');
          setMicSttStatus('error');
          setErrorBanner('Network connection lost. Check your connection and try again.');
          return;
        }

        setMicSttStatus('transcribing');

        const controller = new AbortController();
        const timeoutId = window.setTimeout(() => controller.abort(), 25000);
        try {
          const audioBase64 = await blobToBase64(blob);
          const res = await fetch('/api/transcribe', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            signal: controller.signal,
            body: JSON.stringify({
              audioBase64,
              mimeType,
              preferredLanguage: settingsRef.current.preferredLanguage,
            }),
          });

          const data = (await res.json().catch(() => ({}))) as {
            text?: string;
            error?: string;
            code?: string;
          };

          if (sessionId !== micSessionIdRef.current) return;

          if (!res.ok) {
            console.warn('[STT] /api/transcribe returned non-ok status:', res.status, data.error);
            const captured = appendTranscriptSegment(
              dictationCommittedRef.current,
              dictationPartialRef.current,
            ).trim();
            if (captured) {
              const merged = mergeDictationIntoInput(dictationPrefixRef.current, captured, '');
              setInputText(merged);
              setIsChatOpen(true);
              setMicSttStatus('ready');
              setOrbState('idle');
              micReadyTimeoutRef.current = window.setTimeout(() => {
                setMicSttStatus((prev) => (prev === 'ready' ? 'default' : prev));
              }, 3000);
              return;
            }
            if (data.error?.includes('API key is missing')) {
              throw new Error(data.error);
            }
            if (res.status === 401 || res.status === 403 || data.code === 'AUTH_FAILED') {
              throw new Error('Speech-to-text authentication failed. Please check server setup.');
            }
            if (res.status === 429 || data.code === 'RATE_LIMIT') {
              throw new Error('Speech-to-text rate limit reached. Please wait a moment and try again.');
            }
            if (data.code === 'UNSUPPORTED_AUDIO_FORMAT') {
              throw new Error('Recorded audio format is not supported on this device.');
            }
            if (data.code === 'INVALID_AUDIO') {
              throw new Error('No speech was detected. Tap the microphone and try again.');
            }
            throw new Error("Voice couldn't be converted to text. Tap the microphone and try again.");
          }

          const transcript = (data.text ?? '').trim();
          if (!transcript) {
            setInputText(dictationPrefixRef.current);
            setOrbState('idle');
            setMicSttStatus('error');
            setErrorBanner('No speech was detected. Tap the microphone and try again.');
            return;
          }

          const merged = mergeDictationIntoInput(dictationPrefixRef.current, transcript, '');
          setInputText(merged);
          setIsChatOpen(true);
          setMicSttStatus('ready');
          setOrbState('idle');
          micReadyTimeoutRef.current = window.setTimeout(() => {
            setMicSttStatus((prev) => (prev === 'ready' ? 'default' : prev));
          }, 3000);
        } catch (err) {
          if (sessionId !== micSessionIdRef.current) return;
          console.error('[STT] Transcription error:', err);
          setInputText(dictationPrefixRef.current);
          setOrbState('idle');
          setMicSttStatus('error');
          if (err instanceof DOMException && err.name === 'AbortError') {
            setErrorBanner('Voice transcription timed out. Tap the microphone and try again.');
          } else if (!navigator.onLine || err instanceof TypeError) {
            setErrorBanner(
              "Voice couldn't be converted to text due to a network error. Check your connection and try again.",
            );
          } else {
            setErrorBanner(
              err instanceof Error && err.message
                ? err.message
                : "Voice couldn't be converted to text. Tap the microphone and try again.",
            );
          }
        } finally {
          window.clearTimeout(timeoutId);
        }
      };

      mediaRecorderRef.current = recorder;
      recorder.start(250);
      setIsChatOpen(true);
      setIsRecordingVoice(true);
      setRecordingSeconds(0);
      setMicSttStatus('listening');
      setOrbState('listening');
      micLockRef.current = false;

      recordingTimerRef.current = window.setInterval(() => {
        setRecordingSeconds((s) => s + 1);
      }, 1000);

      // Start optional real-time STT WebSocket stream in parallel (silently falls back to /api/transcribe on stop if unavailable)
      const uid = profileRef.current?.uid;
      if (uid) {
        void (async () => {
          try {
            const ticketRes = await fetch('/api/stt/session', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ uid, settings: settingsRef.current }),
            });
            const ticketData = (await ticketRes.json().catch(() => ({}))) as {
              sessionId?: string;
              wsPath?: string;
              error?: string;
            };
            if (
              !ticketRes.ok ||
              !ticketData.sessionId ||
              sessionId !== micSessionIdRef.current ||
              !isRecordingVoiceRef.current
            ) {
              return;
            }

            const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
            const wsPath = ticketData.wsPath || '/ws/stt';
            const wsUrl = `${protocol}//${window.location.host}${wsPath}?sessionId=${encodeURIComponent(ticketData.sessionId)}`;
            const ws = new WebSocket(wsUrl);
            sttWsRef.current = ws;
            sttSetupReadyRef.current = false;

            const processor = ctx.createScriptProcessor(4096, 1, 1);
            const muteGain = ctx.createGain();
            muteGain.gain.value = 0;
            sttProcessorRef.current = processor;
            sttMuteGainRef.current = muteGain;

            analyser.connect(processor);
            processor.connect(muteGain);
            muteGain.connect(ctx.destination);

            const activeInputRate = ctx.sampleRate;
            processor.onaudioprocess = (event) => {
              if (
                !sttSetupReadyRef.current ||
                ws.readyState !== WebSocket.OPEN ||
                !isRecordingVoiceRef.current ||
                sessionId !== micSessionIdRef.current
              ) {
                return;
              }
              const channel = event.inputBuffer.getChannelData(0);
              const resampled =
                activeInputRate === 16000
                  ? channel
                  : downsampleTo16kHz(channel, activeInputRate);
              const base64 = float32ToPcm16Base64(resampled);
              ws.send(JSON.stringify({ audio: base64 }));
            };

            ws.onmessage = (event) => {
              if (sessionId !== micSessionIdRef.current) return;
              try {
                const payload = JSON.parse(event.data) as {
                  type?: string;
                  text?: string;
                  message?: string;
                  code?: string;
                };
                if (payload.type === 'ready') {
                  sttSetupReadyRef.current = true;
                } else if (payload.type === 'partial' && payload.text) {
                  dictationPartialRef.current = payload.text;
                  if (isRecordingVoiceRef.current) {
                    setMicSttStatus('transcribing');
                  }
                  setInputText(
                    mergeDictationIntoInput(
                      dictationPrefixRef.current,
                      dictationCommittedRef.current,
                      dictationPartialRef.current,
                    ),
                  );
                } else if (payload.type === 'final' && payload.text) {
                  dictationCommittedRef.current = appendTranscriptSegment(
                    dictationCommittedRef.current,
                    payload.text,
                  );
                  dictationPartialRef.current = '';
                  setInputText(
                    mergeDictationIntoInput(
                      dictationPrefixRef.current,
                      dictationCommittedRef.current,
                      '',
                    ),
                  );
                } else if (payload.type === 'turn_complete') {
                  if (sttTurnResolverRef.current) {
                    sttTurnResolverRef.current();
                    sttTurnResolverRef.current = null;
                  }
                } else if (payload.type === 'error') {
                  console.warn('[STT] Live transcription warning; clip fallback active:', payload.message);
                  closeSttWebSocket();
                }
              } catch {
                // Ignore malformed frame
              }
            };

            ws.onerror = () => {
              console.warn('[STT] Live STT WebSocket error; clip fallback remains active.');
              closeSttWebSocket();
            };

            ws.onclose = () => {
              if (sttTurnResolverRef.current) {
                sttTurnResolverRef.current();
                sttTurnResolverRef.current = null;
              }
            };
          } catch (wsInitErr) {
            console.warn('[STT] Unable to start live STT stream; using recorded clip fallback:', wsInitErr);
          }
        })();
      }
    } catch (err) {
      const isPermissionDenied =
        (err instanceof DOMException &&
          (err.name === 'NotAllowedError' || err.name === 'SecurityError')) ||
        /permission denied|not allowed/i.test(String((err as Error)?.message || err));

      if (isPermissionDenied) {
        console.warn(
          '[STT] Microphone access not granted or permitted in browser context:',
          (err as Error)?.message || err,
        );
      } else {
        console.error('[STT] Microphone setup failed:', err);
      }
      stopVoiceRecordingCleanup();
      setOrbState('idle');
      setMicSttStatus('error');
      setErrorBanner(mapMicCaptureError(err, 'stt'));
    }
  };

  // Real-time Live Voice Conversation (Gemini Live API via /api/live/session + /ws/live)
  const cleanupLiveResources = useCallback(() => {
    if (liveConnectTimeoutRef.current) {
      window.clearTimeout(liveConnectTimeoutRef.current);
      liveConnectTimeoutRef.current = null;
    }
    if (livePingIntervalRef.current) {
      window.clearInterval(livePingIntervalRef.current);
      livePingIntervalRef.current = null;
    }
    if (liveMeterRafRef.current) {
      cancelAnimationFrame(liveMeterRafRef.current);
      liveMeterRafRef.current = null;
    }

    liveSetupReadyRef.current = false;

    for (const node of liveScheduledNodesRef.current) {
      try {
        node.stop();
      } catch {
        // Ignore already-stopped audio nodes
      }
    }
    liveScheduledNodesRef.current.clear();

    try {
      liveProcessorRef.current?.disconnect();
    } catch {
      // Ignore disconnect errors
    }
    liveProcessorRef.current = null;
    liveInputAnalyserRef.current = null;
    liveOutputAnalyserRef.current = null;

    liveStreamRef.current?.getTracks().forEach((t) => {
      try {
        t.stop();
      } catch {
        // Ignore track stop errors
      }
    });
    liveStreamRef.current = null;

    if (liveInputCtxRef.current) {
      void liveInputCtxRef.current.close().catch(() => {});
      liveInputCtxRef.current = null;
    }
    if (liveOutputCtxRef.current) {
      void liveOutputCtxRef.current.close().catch(() => {});
      liveOutputCtxRef.current = null;
    }

    if (liveWsRef.current) {
      const ws = liveWsRef.current;
      liveWsRef.current = null;
      ws.onopen = null;
      ws.onmessage = null;
      ws.onerror = null;
      ws.onclose = null;
      try {
        if (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING) {
          ws.close(1000, 'Live session ended');
        }
      } catch {
        // Ignore WS close errors
      }
    }

    audioLevelRef.current = 0;
  }, []);

  const persistPendingLiveTranscripts = useCallback(async () => {
    const userFinal = liveUserTranscriptRef.current.trim();
    const aiFinal = liveAiTranscriptRef.current.trim();
    liveUserTranscriptRef.current = '';
    liveAiTranscriptRef.current = '';

    if (userFinal) {
      await onPersistMessage({
        id: `msg_${Date.now()}_lu`,
        role: 'user',
        content: userFinal,
        mode: 'live',
        createdAt: new Date().toISOString(),
      });
    }
    if (aiFinal) {
      await onPersistMessage({
        id: `msg_${Date.now()}_la`,
        role: 'assistant',
        content: aiFinal,
        mode: 'live',
        createdAt: new Date().toISOString(),
      });
    }
  }, [onPersistMessage]);

  const stopLiveSession = useCallback(
    async (nextState: 'disconnected' | 'error' = 'disconnected') => {
      liveUserClosingRef.current = nextState === 'disconnected';
      liveActiveRef.current = false;
      pendingLiveInputsRef.current = [];
      if (liveStreamingMsgIdRef.current) {
        liveStreamingMsgIdRef.current = null;
        if (!sendingLockRef.current) {
          setStreamingMsgId(null);
          setStreamingContent('');
        }
      }
      if (nextState === 'disconnected') {
        liveGreetedThisSessionRef.current = false;
        setDualModeOverride(null);
      }
      cleanupLiveResources();
      await persistPendingLiveTranscripts();

      liveMutedRef.current = false;
      liveLockRef.current = false;
      setIsLiveMuted(false);
      setIsLiveActive(false);
      setLiveUserCaption('');
      setLiveAiCaption('');
      setLiveState(nextState);
      setOrbState('idle');
    },
    [cleanupLiveResources, persistPendingLiveTranscripts],
  );

  const mapMicErrorToFriendlyMessage = (err: unknown): string => {
    const name = err instanceof DOMException ? err.name : err instanceof Error ? err.name : '';
    const rawMsg = err instanceof Error ? err.message : String(err ?? '');
    if (
      name === 'NotAllowedError' ||
      name === 'PermissionDeniedError' ||
      name === 'SecurityError' ||
      /permission denied|not allowed/i.test(rawMsg)
    ) {
      return 'Microphone permission is not allowed yet. Tap "Allow Mic & Cam", enable Mic & Camera in Chrome address bar Lock icon + Android Phone Settings (Apps > Chrome > Permissions), and tap Retry.';
    }
    if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
      return 'No microphone was found on this device. Connect a microphone and tap Retry.';
    }
    if (name === 'NotReadableError' || name === 'TrackStartError') {
      return 'Your microphone is in use by another app or tab. Close it and tap Retry.';
    }
    if (name === 'OverconstrainedError') {
      return 'Your microphone settings are not supported by this device. Tap Retry to reconnect.';
    }
    return 'Unable to access your microphone for Live Talking. Please check permissions and tap Retry.';
  };

  const startLiveSession = useCallback(
    async (isReconnect = false) => {
      if (liveLockRef.current) {
        console.warn('[LiveVoice] Live session start/transition already in progress; ignoring duplicate trigger.');
        return;
      }

      if (!navigator.onLine) {
        console.error('[LiveVoice] Network offline; cannot start live voice session.');
        setLiveState('error');
        setLiveRetryAvailable(true);
        setErrorBanner('You appear to be offline. Reconnect to the internet and tap Retry.');
        return;
      }

      const activeProfile = profileRef.current;
      if (!activeProfile?.uid) {
        console.error('[LiveVoice] Missing authenticated user profile.');
        setLiveState('error');
        setLiveRetryAvailable(true);
        setErrorBanner('Please sign in again before starting Live Talking.');
        return;
      }

      liveLockRef.current = true;
      liveUserClosingRef.current = false;
      liveActiveRef.current = true;
      if (!isReconnect) {
        liveReconnectAttemptRef.current = 0;
        liveGreetedThisSessionRef.current = false;
      }

      if (isRecordingVoiceRef.current || micSttStatusRef.current !== 'default') {
        stopVoiceRecordingCleanup();
        setMicSttStatus('default');
      }
      stopTtsPlayback();
      setErrorBanner(null);
      setLiveRetryAvailable(false);
      setIsLiveActive(true);
      setIsChatOpen(false);
      setLiveState(isReconnect ? 'reconnecting' : 'connecting');
      setOrbState('thinking');

      // Unlock Web Audio inside synchronous user gesture window (critical for iOS Safari / mobile Chrome)
      const safeResume = async (ctx: AudioContext) => {
        if (ctx.state === 'suspended') {
          await Promise.race([
            ctx.resume().catch(() => {}),
            new Promise<void>((resolve) => window.setTimeout(resolve, 300)),
          ]);
        }
      };

      let inputCtx: AudioContext | null = null;
      let outputCtx: AudioContext | null = null;
      try {
        try {
          inputCtx = new AudioContext({ sampleRate: 16000 });
        } catch (ctxErr) {
          console.warn(
            '[LiveVoice] 16kHz input AudioContext unsupported; falling back to native sample rate:',
            ctxErr,
          );
          inputCtx = new AudioContext();
        }
        liveInputCtxRef.current = inputCtx;

        try {
          outputCtx = new AudioContext({ sampleRate: 24000 });
        } catch (ctxErr) {
          console.warn(
            '[LiveVoice] 24kHz output AudioContext unsupported; falling back to native sample rate:',
            ctxErr,
          );
          outputCtx = new AudioContext();
        }
        liveOutputCtxRef.current = outputCtx;

        void safeResume(inputCtx);
        void safeResume(outputCtx);

        // 1. Acquire ID token in parallel while verifying microphone permission
        const idTokenPromise = onGetIdTokenRef.current?.() ?? Promise.resolve(null);

        if (!navigator.mediaDevices || typeof navigator.mediaDevices.getUserMedia !== 'function') {
          throw new DOMException(
            'MediaDevices.getUserMedia is not available in this browser context.',
            'NotSupportedError',
          );
        }

        let stream: MediaStream;
        try {
          stream = await navigator.mediaDevices.getUserMedia({
            audio: {
              channelCount: 1,
              echoCancellation: true,
              noiseSuppression: settingsRef.current.noiseSuppression,
              autoGainControl: true,
            },
          });
          void queryMediaPermissions();
        } catch (initialErr) {
          const isPerm =
            (initialErr instanceof DOMException &&
              (initialErr.name === 'NotAllowedError' || initialErr.name === 'SecurityError')) ||
            /permission denied|not allowed/i.test(String((initialErr as Error)?.message || initialErr));

          if (isPerm) {
            void queryMediaPermissions();
            console.warn(
              '[LiveVoice] Microphone permission not granted:',
              (initialErr as Error)?.message || initialErr,
            );
            const friendly = mapMicErrorToFriendlyMessage(initialErr);
            setErrorBanner(friendly);
            setLiveRetryAvailable(true);
            await stopLiveSession('error');
            return;
          }

          try {
            // Fallback for browsers/devices that reject extended constraints
            stream = await navigator.mediaDevices.getUserMedia({ audio: true });
            void queryMediaPermissions();
          } catch (micErr) {
            void queryMediaPermissions();
            const isDenied =
              (micErr instanceof DOMException &&
                (micErr.name === 'NotAllowedError' || micErr.name === 'SecurityError')) ||
              /permission denied|not allowed/i.test(String((micErr as Error)?.message || micErr));

            if (isDenied) {
              console.warn(
                '[LiveVoice] Microphone permission not granted:',
                (micErr as Error)?.message || micErr,
              );
            } else {
              console.error('[LiveVoice] Microphone permission/device error:', micErr);
            }
            const friendly = mapMicErrorToFriendlyMessage(micErr);
            setErrorBanner(friendly);
            setLiveRetryAvailable(true);
            await stopLiveSession('error');
            return;
          }
        }

        if (liveUserClosingRef.current) {
          stream.getTracks().forEach((t) => t.stop());
          await stopLiveSession('disconnected');
          return;
        }

        const audioTracks = stream.getAudioTracks();
        if (audioTracks.length === 0) {
          console.warn('[LiveVoice] Microphone stream returned zero audio tracks.');
          stream.getTracks().forEach((t) => t.stop());
          setErrorBanner('No active microphone audio track was detected. Tap Retry.');
          setLiveRetryAvailable(true);
          await stopLiveSession('error');
          return;
        }

        liveStreamRef.current = stream;

        // 2. Request authenticated single-use session ticket from backend
        const idToken = await idTokenPromise;
        const ticketHeaders: Record<string, string> = { 'Content-Type': 'application/json' };
        if (idToken) {
          ticketHeaders.Authorization = `Bearer ${idToken}`;
        }
        if (matureUnlockTokenRef.current) {
          ticketHeaders['x-mature-unlock-token'] = matureUnlockTokenRef.current;
        }

        const ticketRes = await fetch('/api/live/session', {
          method: 'POST',
          headers: ticketHeaders,
          body: JSON.stringify({
            uid: activeProfile.uid,
            settings: settingsRef.current,
            isPrivacyMode: Boolean(isPrivacyModeRef.current),
            isScreenSharing: false,
            user: {
              uid: activeProfile.uid,
              displayName: activeProfile.displayName,
              email: activeProfile.email,
            },
            recentHistory: messagesRef.current
              .filter((m) => !isErrorMessageRecord(m))
              .slice(-16)
              .map((m) => ({
                role: m.role,
                content: m.content.slice(0, 1000),
              })),
          }),
        });

        const ticketData = (await ticketRes.json().catch(() => ({}))) as {
          sessionId?: string;
          wsPath?: string;
          error?: string;
          code?: string;
        };

        if (!ticketRes.ok || !ticketData.sessionId) {
          console.error('[LiveVoice] Failed to create live session ticket:', {
            status: ticketRes.status,
            code: ticketData.code,
            error: ticketData.error,
          });
          const keyMissing = Boolean(
            ticketData.error?.includes('API key is missing') ||
              ticketData.error?.includes('GEMINI_API_KEY'),
          );
          setErrorBanner(
            keyMissing
              ? ticketData.error ||
                  'Live Voice is temporarily unavailable because the Gemini API key is not configured.'
              : (ticketData.error || 'Unable to authenticate live voice session. Please tap Retry.'),
          );
          setLiveRetryAvailable(!keyMissing);
          await stopLiveSession('error');
          return;
        }

        if (liveUserClosingRef.current) {
          await stopLiveSession('disconnected');
          return;
        }

        // 3. Wire input/output Web Audio pipelines
        await safeResume(inputCtx);
        await safeResume(outputCtx);
        liveNextStartRef.current = outputCtx.currentTime;

        const inputSource = inputCtx.createMediaStreamSource(stream);
        const inputAnalyser = inputCtx.createAnalyser();
        inputAnalyser.fftSize = 256;
        liveInputAnalyserRef.current = inputAnalyser;

        const outputAnalyser = outputCtx.createAnalyser();
        outputAnalyser.fftSize = 256;
        outputAnalyser.connect(outputCtx.destination);
        liveOutputAnalyserRef.current = outputAnalyser;

        const processor = inputCtx.createScriptProcessor(4096, 1, 1);
        liveProcessorRef.current = processor;

        inputSource.connect(inputAnalyser);
        inputAnalyser.connect(processor);
        processor.connect(inputCtx.destination);

        // 4. Connect WebSocket to /ws/live with single-use ticket
        const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
        const wsPath = ticketData.wsPath || '/ws/live';
        const wsUrl = `${protocol}//${window.location.host}${wsPath}?sessionId=${encodeURIComponent(ticketData.sessionId)}`;
        const ws = new WebSocket(wsUrl);
        liveWsRef.current = ws;
        liveSetupReadyRef.current = false;

        // Handshake timeout guard (12s)
        liveConnectTimeoutRef.current = window.setTimeout(() => {
          if (!liveSetupReadyRef.current && liveActiveRef.current) {
            console.error('[LiveVoice] Live voice session handshake timed out after 12s.');
            setErrorBanner('Live voice connection timed out. Please tap Retry.');
            setLiveRetryAvailable(true);
            void stopLiveSession('error');
          }
        }, 12000);

        const activeInputRate = inputCtx.sampleRate;
        processor.onaudioprocess = (event) => {
          if (
            !liveSetupReadyRef.current ||
            liveMutedRef.current ||
            ws.readyState !== WebSocket.OPEN
          ) {
            return;
          }
          const channel = event.inputBuffer.getChannelData(0);
          const resampled =
            activeInputRate === 16000
              ? channel
              : downsampleTo16kHz(channel, activeInputRate);
          const base64 = float32ToPcm16Base64(resampled);
          ws.send(JSON.stringify({ audio: base64 }));
        };

        const inBuf = new Uint8Array(inputAnalyser.frequencyBinCount);
        const outBuf = new Uint8Array(outputAnalyser.frequencyBinCount);

        lastVoiceDetectedAtRef.current = 0;
        const meterLoop = () => {
          if (!liveActiveRef.current) return;
          if (!liveSetupReadyRef.current) {
            audioLevelRef.current = 0;
            liveMeterRafRef.current = requestAnimationFrame(meterLoop);
            return;
          }

          const aiAmp = readAnalyserAmplitude(liveOutputAnalyserRef.current, outBuf);
          const userAmp = liveMutedRef.current
            ? 0
            : readAnalyserAmplitude(liveInputAnalyserRef.current, inBuf);
          const now = performance.now();

          if (aiAmp > 0.04) {
            audioLevelRef.current = aiAmp;
            setOrbState((prev) => (prev === 'ai-speaking' ? prev : 'ai-speaking'));
            setLiveState((prev) => (prev === 'ai-speaking' ? prev : 'ai-speaking'));
          } else if (userAmp > 0.045) {
            audioLevelRef.current = userAmp;
            lastVoiceDetectedAtRef.current = now;
            setOrbState((prev) => (prev === 'user-speaking' ? prev : 'user-speaking'));
            setLiveState((prev) => (prev === 'listening' ? prev : 'listening'));
          } else {
            audioLevelRef.current = 0;
            if (now - lastVoiceDetectedAtRef.current > 420) {
              setOrbState((prev) => (prev === 'listening' ? prev : 'listening'));
            }
            setLiveState((prev) => (prev === 'listening' ? prev : 'listening'));
          }
          liveMeterRafRef.current = requestAnimationFrame(meterLoop);
        };
        liveMeterRafRef.current = requestAnimationFrame(meterLoop);

        ws.onopen = () => {
          livePingIntervalRef.current = window.setInterval(() => {
            if (ws.readyState === WebSocket.OPEN) {
              ws.send(JSON.stringify({ type: 'ping' }));
            }
          }, 20000);
        };

        ws.onmessage = (event) => {
          let payload: {
            type: string;
            audio?: string;
            text?: string;
            message?: string;
            code?: string;
            detail?: string;
          };
          try {
            payload = JSON.parse(event.data);
          } catch (parseErr) {
            console.error('[LiveVoice] Received malformed WebSocket frame:', parseErr);
            return;
          }

          if (payload.type === 'ready') {
            if (liveConnectTimeoutRef.current) {
              window.clearTimeout(liveConnectTimeoutRef.current);
              liveConnectTimeoutRef.current = null;
            }
            const wasReconnect = liveReconnectAttemptRef.current > 0;
            liveSetupReadyRef.current = true;
            liveLockRef.current = false;
            liveReconnectAttemptRef.current = 0;
            setErrorBanner(null);
            setLiveRetryAvailable(false);
            setResponseStatus((prev) => (prev === 'error' ? 'idle' : prev));
            setLiveState('connected');
            setOrbState('listening');
            if (liveOutputCtxRef.current?.state === 'suspended') {
              void liveOutputCtxRef.current.resume().catch(() => {});
            }
            if (!liveGreetedThisSessionRef.current && ws.readyState === WebSocket.OPEN) {
              liveGreetedThisSessionRef.current = true;
              if (pendingLiveInputsRef.current.length === 0) {
                ws.send(JSON.stringify({ type: 'trigger_greeting', isReconnect: wasReconnect }));
              }
            }
            if (pendingLiveInputsRef.current.length > 0 && ws.readyState === WebSocket.OPEN) {
              const queued = pendingLiveInputsRef.current.splice(0);
              for (const item of queued) {
                ws.send(
                  JSON.stringify({
                    type: 'live_user_input',
                    text: item.text,
                    attachments: item.attachments,
                  }),
                );
              }
            }
            window.setTimeout(() => {
              if (liveActiveRef.current && liveSetupReadyRef.current) {
                setLiveState((prev) => (prev === 'connected' ? 'listening' : prev));
              }
            }, 350);
          } else if (payload.type === 'dual_mode_state') {
            const nextMode = (payload as { mode?: string }).mode;
            if (nextMode === 'private' || nextMode === 'normal') {
              setDualModeOverride(nextMode);
            }
            return;
          } else if (payload.type === 'live_input_warning' && payload.message) {
            setErrorBanner(sanitizeUiErrorMessage(payload.message));
            return;
          } else if (payload.type === 'pong') {
            return;
          } else if (payload.type === 'audio' && payload.audio && liveOutputCtxRef.current) {
            try {
              const ctx = liveOutputCtxRef.current;
              if (ctx.state === 'suspended') {
                void ctx.resume();
              }
              const buffer = base64Pcm24ToAudioBuffer(ctx, payload.audio);
              const source = ctx.createBufferSource();
              source.buffer = buffer;
              source.connect(liveOutputAnalyserRef.current ?? ctx.destination);

              const now = ctx.currentTime;
              const startAt = Math.max(now, liveNextStartRef.current);
              source.start(startAt);
              liveNextStartRef.current = startAt + buffer.duration;
              liveScheduledNodesRef.current.add(source);
              source.onended = () => {
                liveScheduledNodesRef.current.delete(source);
              };
            } catch (audioErr) {
              console.error('[LiveVoice] Audio output playback error:', audioErr);
              setErrorBanner('Audio output encountered an error. Tap Retry to reconnect.');
              setLiveRetryAvailable(true);
              void stopLiveSession('error');
            }
          } else if (payload.type === 'interrupted') {
            for (const node of liveScheduledNodesRef.current) {
              try {
                node.stop();
              } catch {
                // Ignore
              }
            }
            liveScheduledNodesRef.current.clear();
            if (liveOutputCtxRef.current) {
              liveNextStartRef.current = liveOutputCtxRef.current.currentTime;
            }
            const partialAi = liveAiTranscriptRef.current.trim();
            const partialId = liveStreamingMsgIdRef.current;
            liveAiTranscriptRef.current = '';
            liveStreamingMsgIdRef.current = null;
            if (!sendingLockRef.current) {
              setStreamingMsgId(null);
              setStreamingContent('');
            }
            if (partialAi) {
              const interruptedMsg: ChatMessage = {
                id: partialId || `msg_${Date.now()}_la`,
                role: 'assistant',
                content: partialAi,
                mode: 'live',
                createdAt: new Date().toISOString(),
              };
              setOptimisticMessages((prev) => [...prev, interruptedMsg]);
              void onPersistMessage(interruptedMsg);
            }
          } else if (payload.type === 'input_transcript' && payload.text) {
            liveUserTranscriptRef.current += payload.text;
            setLiveUserCaption(liveUserTranscriptRef.current);
          } else if (payload.type === 'output_transcript' && payload.text) {
            liveAiTranscriptRef.current += payload.text;
            setLiveAiCaption(liveAiTranscriptRef.current);
            if (!sendingLockRef.current) {
              if (!liveStreamingMsgIdRef.current) {
                liveStreamingMsgIdRef.current = `msg_${Date.now()}_la`;
                setStreamingMsgId(liveStreamingMsgIdRef.current);
              }
              setStreamingContent(liveAiTranscriptRef.current);
            }
          } else if (payload.type === 'turn_complete') {
            const u = liveUserTranscriptRef.current.trim();
            const a = liveAiTranscriptRef.current.trim();
            const streamId = liveStreamingMsgIdRef.current;
            liveUserTranscriptRef.current = '';
            liveAiTranscriptRef.current = '';
            liveStreamingMsgIdRef.current = null;
            if (!sendingLockRef.current) {
              setStreamingMsgId(null);
              setStreamingContent('');
            }
            if (u) {
              void onPersistMessage({
                id: `msg_${Date.now()}_lu`,
                role: 'user',
                content: u,
                mode: 'live',
                createdAt: new Date().toISOString(),
              });
            }
            if (a) {
              const liveAiMsg: ChatMessage = {
                id: streamId || `msg_${Date.now()}_la`,
                role: 'assistant',
                content: a,
                mode: 'live',
                createdAt: new Date().toISOString(),
              };
              setOptimisticMessages((prev) => [...prev, liveAiMsg]);
              void onPersistMessage(liveAiMsg);
            }
          } else if (payload.type === 'closed') {
            if (!liveUserClosingRef.current && liveActiveRef.current) {
              console.warn('[LiveVoice] Upstream live session closed:', payload);
              if (liveReconnectAttemptRef.current < 3 && navigator.onLine) {
                liveReconnectAttemptRef.current += 1;
                cleanupLiveResources();
                liveLockRef.current = false;
                window.setTimeout(() => {
                  if (liveActiveRef.current) {
                    void startLiveSession(true);
                  }
                }, 1500);
              } else {
                setErrorBanner('Live voice session ended unexpectedly. Tap Retry to reconnect.');
                setLiveRetryAvailable(true);
                void stopLiveSession('error');
              }
            }
          } else if (payload.type === 'error') {
            console.error('[LiveVoice] Server live voice error:', {
              code: payload.code,
              message: payload.message,
              detail: payload.detail,
            });
            setErrorBanner(
              sanitizeUiErrorMessage(
                payload.message,
                'Unable to connect to live voice session. Please tap Retry.',
              ),
            );
            setLiveRetryAvailable(true);
            void stopLiveSession('error');
          }
        };

        ws.onerror = (event) => {
          console.error('[LiveVoice] WebSocket connection error:', event);
        };

        ws.onclose = (closeEvent) => {
          if (liveUserClosingRef.current || !liveActiveRef.current) {
            return;
          }
          console.error('[LiveVoice] WebSocket closed unexpectedly:', {
            code: closeEvent.code,
            reason: closeEvent.reason || '(no reason provided)',
            wasClean: closeEvent.wasClean,
            setupCompleted: liveSetupReadyRef.current,
          });

          if (
            liveSetupReadyRef.current &&
            closeEvent.code !== 1000 &&
            liveReconnectAttemptRef.current < 3 &&
            navigator.onLine
          ) {
            liveReconnectAttemptRef.current += 1;
            cleanupLiveResources();
            liveLockRef.current = false;
            window.setTimeout(() => {
              if (liveActiveRef.current) {
                void startLiveSession(true);
              }
            }, 1500);
            return;
          }

          setErrorBanner('Unable to connect to live voice session. Please check your connection and tap Retry.');
          setLiveRetryAvailable(true);
          void stopLiveSession('error');
        };
      } catch (err) {
        console.error('[LiveVoice] Unexpected error starting live voice session:', err);
        setErrorBanner('Unable to start live voice session. Please tap Retry.');
        setLiveRetryAvailable(true);
        await stopLiveSession('error');
      }
    },
    [
      cleanupLiveResources,
      onPersistMessage,
      stopLiveSession,
      stopTtsPlayback,
      stopVoiceRecordingCleanup,
    ],
  );

  useEffect(() => {
    if (
      isLiveActive &&
      liveSetupReadyRef.current &&
      settings.voiceName !== lastLiveVoiceRef.current
    ) {
      lastLiveVoiceRef.current = settings.voiceName;
      cleanupLiveResources();
      liveLockRef.current = false;
      void startLiveSession(true);
      return;
    }
    lastLiveVoiceRef.current = settings.voiceName;
  }, [cleanupLiveResources, isLiveActive, settings.voiceName, startLiveSession]);

  const handleToggleLiveMode = async () => {
    if (isLiveActive || liveLockRef.current) {
      await stopLiveSession('disconnected');
      return;
    }
    await startLiveSession(false);
  };

  const handleToggleLiveMute = () => {
    const next = !liveMutedRef.current;
    liveMutedRef.current = next;
    setIsLiveMuted(next);
  };

  // Wire live controls to parent ref so floating bar in Settings/Profile can control the call
  if (liveControlsRef) {
    liveControlsRef.current = {
      toggleMute: handleToggleLiveMute,
      stopLive: () => stopLiveSession('disconnected'),
      stopTts: stopTtsPlayback,
    };
  }

  // Notify parent of live session state changes for floating background bar
  useEffect(() => {
    onLiveSessionChange?.({
      isActive: isLiveActive,
      state: liveState,
      isMuted: isLiveMuted,
      speakingTts: Boolean(speakingMessageId),
      liveAiCaption,
    });
  }, [
    isLiveActive,
    liveState,
    isLiveMuted,
    speakingMessageId,
    liveAiCaption,
    onLiveSessionChange,
  ]);

  // Background Audio resilience: keep audio pipelines alive on visibility change
  useEffect(() => {
    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        if (liveOutputCtxRef.current && liveOutputCtxRef.current.state === 'suspended') {
          void liveOutputCtxRef.current.resume().catch(() => {});
        }
        if (liveInputCtxRef.current && liveInputCtxRef.current.state === 'suspended') {
          void liveInputCtxRef.current.resume().catch(() => {});
        }
        if (ttsAudioCtxRef.current && ttsAudioCtxRef.current.state === 'suspended') {
          void ttsAudioCtxRef.current.resume().catch(() => {});
        }
      }
    };
    document.addEventListener('visibilitychange', handleVisibilityChange);
    return () => {
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, []);

  // System MediaSession: register background voice call with OS audio manager
  useEffect(() => {
    if (typeof navigator === 'undefined' || !('mediaSession' in navigator)) return;
    if (isLiveActive) {
      try {
        navigator.mediaSession.metadata = new MediaMetadata({
          title: `${settings.assistantName} - Live Voice`,
          artist: 'Aura AI Assistant',
          album: 'Continuous Live Voice',
        });
        navigator.mediaSession.playbackState = 'playing';
        navigator.mediaSession.setActionHandler('pause', () => {
          handleToggleLiveMute();
        });
        navigator.mediaSession.setActionHandler('stop', () => {
          void stopLiveSession('disconnected');
        });
      } catch {
        // Ignore unsupported handlers
      }
    } else {
      navigator.mediaSession.playbackState = 'none';
    }
  }, [isLiveActive, settings.assistantName]);

  // Cleanup strictly on unmount
  useEffect(() => {
    return () => {
      liveUserClosingRef.current = true;
      liveActiveRef.current = false;
      stopVoiceRecordingCleanup();
      stopTtsPlayback();
      cleanupLiveResources();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Prune optimistic messages once confirmed in parent state
  useEffect(() => {
    if (optimisticMessages.length === 0) return;
    const existingIds = new Set(messages.map((m) => m.id));
    setOptimisticMessages((prev) => prev.filter((m) => !existingIds.has(m.id)));
  }, [messages, optimisticMessages.length]);

  const cleanPersistedMessages = useMemo<ChatMessage[]>(
    () => messages.filter((m) => !isErrorMessageRecord(m)),
    [messages],
  );

  const mergedMessages = useMemo<ChatMessage[]>(
    () => [
      ...cleanPersistedMessages,
      ...optimisticMessages.filter(
        (opt) => !isErrorMessageRecord(opt) && !cleanPersistedMessages.some((m) => m.id === opt.id),
      ),
    ],
    [cleanPersistedMessages, optimisticMessages],
  );

  const displayedMessages = useMemo<ChatMessage[]>(
    () =>
      streamingMsgId
        ? [
            ...mergedMessages,
            {
              id: streamingMsgId,
              role: 'assistant',
              content: streamingContent,
              mode: 'text',
              createdAt: new Date().toISOString(),
            },
          ]
        : mergedMessages,
    [mergedMessages, streamingMsgId, streamingContent],
  );

  const orbStatusCaption =
    isLiveActive || liveState === 'error'
      ? liveState === 'connecting'
        ? 'Connecting to live voice...'
        : liveState === 'reconnecting'
          ? 'Reconnecting...'
          : liveState === 'connected'
            ? 'Connected'
            : liveState === 'ai-speaking'
              ? `${settings.assistantName} is speaking`
              : liveState === 'error'
                ? 'Live voice disconnected'
                : isLiveMuted
                  ? 'Microphone muted'
                  : 'Listening...'
      : orbState === 'listening'
        ? 'Listening...'
        : orbState === 'user-speaking'
          ? 'Listening to your voice...'
          : orbState === 'thinking'
            ? `${settings.assistantName} is thinking...`
            : orbState === 'ai-speaking'
              ? `${settings.assistantName} is speaking...`
              : 'Tap Message, Mic, or Live to talk';

  const latestReply = useMemo(
    () => [...cleanPersistedMessages].reverse().find((m) => m.role === 'assistant'),
    [cleanPersistedMessages],
  );

  const speakTextRef = useRef(speakText);
  speakTextRef.current = speakText;
  const sendPromptRef = useRef(sendPromptToAssistant);
  sendPromptRef.current = sendPromptToAssistant;
  const cleanPersistedRef = useRef(cleanPersistedMessages);
  cleanPersistedRef.current = cleanPersistedMessages;

  const handleChatSpeak = useCallback((m: ChatMessage) => {
    void speakTextRef.current(m.content, m.id, true);
  }, []);

  const handleChatSelectSuggestion = useCallback((prompt: string) => {
    void sendPromptRef.current(prompt, [], 'text', true);
  }, []);

  const handleChatRetryLast = useCallback(() => {
    const lastUser = [...cleanPersistedRef.current]
      .reverse()
      .find((m) => m.role === 'user');
    if (lastUser) {
      void sendPromptRef.current(lastUser.content, [], 'text', true);
    }
  }, []);

  const handleCollapseChat = useCallback(() => {
    setIsChatOpen(false);
  }, []);

  const handleToggleChat = useCallback(() => {
    setIsChatOpen((prev) => !prev);
  }, []);

  const handleRemoveAttachmentById = useCallback((id: string) => {
    setAttachments((prev) => prev.filter((a) => a.id !== id));
  }, []);

  return (
    <div className="h-[100dvh] flex flex-col bg-[#F8FAFC] dark:bg-[#090C12] text-slate-900 dark:text-slate-100 overflow-hidden relative">
      {/* TOP BAR: Left = Account/Profile | Center = Assistant Name | Right = Privacy + Settings */}
      <header className="shrink-0 z-30 h-14 px-4 sm:px-6 flex items-center justify-between bg-[#F8FAFC] dark:bg-[#090C12] border-b border-slate-200/70 dark:border-slate-800/70">
        {isPrivacyMode ? (
          <button
            type="button"
            onClick={onBackToHome}
            aria-label="Back to normal conversation"
            className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 transition-colors cursor-pointer"
          >
            <ArrowLeft className="h-5 w-5" />
          </button>
        ) : (
          <button
            type="button"
            onClick={onOpenProfile}
            aria-label="Open Account and Profile"
            className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-full hover:bg-slate-200/70 dark:hover:bg-slate-800/70 transition-colors cursor-pointer"
          >
            {profile.photoURL ? (
              <img
                src={profile.photoURL}
                alt={profile.displayName}
                referrerPolicy="no-referrer"
                className="h-9 w-9 rounded-full object-cover border border-slate-200 dark:border-slate-700"
              />
            ) : (
              <span className="h-9 w-9 rounded-full bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 text-xs font-semibold flex items-center justify-center">
                {extractInitials(profile.displayName, profile.email)}
              </span>
            )}
          </button>
        )}

        <div className="flex items-center gap-2 min-w-0">
          {(isPrivacyMode || dualModeOverride === 'private') && (
            <Shield className="h-4 w-4 text-blue-500 shrink-0" />
          )}
          <span className="font-display text-base font-semibold tracking-tight text-slate-900 dark:text-white truncate max-w-[50vw]">
            {isPrivacyMode
              ? 'Privacy Mode'
              : dualModeOverride === 'private'
                ? `${settings.assistantName} · Private`
                : settings.assistantName}
          </span>
        </div>

        <div className="flex items-center gap-1">
          {!isPrivacyMode && onOpenPrivacy && (
            <button
              type="button"
              onClick={onOpenPrivacy}
              aria-label="Open Privacy Section"
              className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-full text-slate-700 dark:text-slate-200 hover:bg-slate-200/70 dark:hover:bg-slate-800/70 transition-colors cursor-pointer"
              title="Privacy Mode"
            >
              <Shield className="h-5 w-5 text-blue-500" />
            </button>
          )}
          <button
            type="button"
            onClick={onOpenSettings}
            aria-label="Open Settings"
            className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-full text-slate-700 dark:text-slate-200 hover:bg-slate-200/70 dark:hover:bg-slate-800/70 transition-colors cursor-pointer"
          >
            <Settings className="h-5 w-5" />
          </button>
        </div>
      </header>

      {/* Offline / Error Banners */}
      {!isOnline && (
        <div
          role="status"
          className="mx-4 mt-1 px-4 py-2 rounded-2xl bg-amber-50 dark:bg-amber-950/50 border border-amber-200 dark:border-amber-800/70 flex items-center gap-2 text-xs text-amber-900 dark:text-amber-200 max-w-2xl self-center"
        >
          <WifiOff className="h-4 w-4 shrink-0" />
          <span>Offline mode: reconnect to send new messages or start voice chat.</span>
        </div>
      )}

      {errorBanner && (
        <div
          role="alert"
          className="mx-4 mt-1 px-4 py-2.5 rounded-2xl bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-900/70 flex items-center justify-between gap-3 text-xs text-red-700 dark:text-red-300 max-w-2xl self-center"
        >
          <span className="flex items-center gap-2">
            <AlertCircle className="h-4 w-4 shrink-0" />
            <span>{errorBanner}</span>
          </span>
          <div className="flex items-center gap-1.5 shrink-0 flex-wrap justify-end">
            {errorBanner.toLowerCase().includes('microphone') && (
              <button
                type="button"
                onClick={async () => {
                  const snap = await requestMediaPermissionsFast({
                    audio: true,
                    video: true,
                    notifications: true,
                    isUserGesture: true,
                  });
                  if (snap.mic === 'granted') {
                    setErrorBanner(null);
                    if (liveRetryAvailable) {
                      void startLiveSession(false);
                    }
                  } else if (snap.mic === 'unavailable') {
                    setErrorBanner('No microphone was found on this device.');
                  } else {
                    setErrorBanner(
                      'Microphone permission was blocked by browser or phone settings. Open Chrome Lock icon > Permissions and Android Settings > Apps > Chrome > Permissions to Allow Mic & Camera.',
                    );
                  }
                }}
                className="min-h-[32px] px-3 rounded-xl bg-blue-600 hover:bg-blue-700 text-white font-medium flex items-center gap-1.5 transition-colors cursor-pointer"
              >
                <span>Allow Mic &amp; Cam</span>
              </button>
            )}
            {errorBanner.toLowerCase().includes('microphone') &&
              getMediaPermissionsSnapshot().isEmbeddedFrame &&
              typeof window !== 'undefined' && (
                <a
                  href={window.location.href}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="min-h-[32px] px-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-white font-medium flex items-center gap-1 transition-colors"
                >
                  <ExternalLink className="h-3 w-3" />
                  <span>Full Tab</span>
                </a>
              )}
            {liveRetryAvailable && (
              <button
                type="button"
                onClick={() => void startLiveSession(false)}
                className="min-h-[32px] px-3 rounded-xl bg-red-600 hover:bg-red-700 text-white font-medium flex items-center gap-1.5 transition-colors cursor-pointer"
              >
                <RefreshCw className="h-3 w-3" />
                <span>Retry</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                setErrorBanner(null);
                setLiveRetryAvailable(false);
                if (liveState === 'error') {
                  setLiveState('disconnected');
                }
              }}
              aria-label="Dismiss error"
              className="min-h-[32px] min-w-[32px] flex items-center justify-center rounded-lg hover:bg-red-100 dark:hover:bg-red-900/40 cursor-pointer"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      )}

      {/* MAIN STAGE: Central Orb + Optional Overlapping Chat Panel */}
      <main className="relative flex-1 flex flex-col min-h-0 overflow-hidden">
        {isChatOpen ? (
          <>
            <div
              className="pointer-events-none absolute inset-x-0 top-4 flex justify-center opacity-35 scale-90 transition-opacity duration-300"
              aria-hidden="true"
            >
              <AiOrb
                state={orbState}
                audioLevelRef={audioLevelRef}
                theme={effectiveTheme}
                compact
                subtle={settings.orbIntensity === 'subtle'}
                reducedMotion={settings.reducedMotion}
                assistantName={settings.assistantName}
                isScreenActive={isScreenActive}
              />
            </div>
            <div className="relative z-10 flex-1 flex flex-col min-h-0">
              <ChatPanel
                messages={displayedMessages}
                assistantName={settings.assistantName}
                isStreaming={Boolean(streamingMsgId)}
                responseStatus={responseStatus}
                speakingMessageId={speakingMessageId}
                loadingTtsMessageId={loadingTtsMessageId}
                compactDensity={settings.compactDensity}
                onSpeakMessage={handleChatSpeak}
                onStopSpeaking={stopTtsPlayback}
                onSelectSuggestion={handleChatSelectSuggestion}
                onRetryLast={handleChatRetryLast}
                onCollapseChat={handleCollapseChat}
              />
            </div>
          </>
        ) : (
          <div className="relative flex-1 flex flex-col items-center justify-center px-6 text-center">
            <div className="relative flex items-center justify-center">
              <div
                aria-hidden="true"
                className={`pointer-events-none absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-[36%] w-[320px] h-[320px] sm:w-[400px] sm:h-[400px] rounded-full transition-opacity duration-300 ${
                  settings.orbIntensity === 'subtle' ? 'opacity-60' : 'opacity-100'
                } bg-[radial-gradient(circle_at_50%_58%,rgba(255,255,255,0.09)_0%,rgba(226,232,240,0.04)_38%,transparent_70%)]`}
              />
              <div
                aria-hidden="true"
                className={`pointer-events-none absolute left-1/2 bottom-2 sm:bottom-3 -translate-x-1/2 w-[210px] sm:w-[250px] h-10 rounded-full transition-opacity duration-300 ${
                  settings.orbIntensity === 'subtle' ? 'opacity-60' : 'opacity-100'
                } bg-[radial-gradient(ellipse_at_center,rgba(255,255,255,0.09)_0%,transparent_72%)]`}
              />
              <AiOrb
                state={orbState}
                audioLevelRef={audioLevelRef}
                theme={effectiveTheme}
                subtle={settings.orbIntensity === 'subtle'}
                reducedMotion={settings.reducedMotion}
                assistantName={settings.assistantName}
                isScreenActive={isScreenActive}
              />
            </div>

            <p className="mt-5 text-sm font-medium text-slate-700 dark:text-slate-300">
              {orbStatusCaption}
            </p>

            {/* Live Talking Real-Time Captions */}
            {isLiveActive && settings.liveCaptions && (liveUserCaption || liveAiCaption) && (
              <div className="mt-4 max-w-md w-full rounded-2xl bg-white/80 dark:bg-[#131924]/80 border border-slate-200/80 dark:border-slate-800/80 p-4 text-left space-y-2">
                {liveUserCaption && (
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    <span className="font-semibold text-slate-700 dark:text-slate-200">
                      You:{' '}
                    </span>
                    {liveUserCaption}
                  </p>
                )}
                {liveAiCaption && (
                  <p className="text-sm text-slate-900 dark:text-slate-100">
                    <span className="font-semibold text-blue-600 dark:text-blue-400">
                      {settings.assistantName}:{' '}
                    </span>
                    {liveAiCaption}
                  </p>
                )}
              </div>
            )}

            {/* Subtle preview of latest reply in voice/orb focus mode */}
            {!isLiveActive && latestReply && (
              <button
                type="button"
                onClick={() => setIsChatOpen(true)}
                className="mt-4 max-w-md px-4 py-2.5 rounded-2xl bg-white/75 dark:bg-[#131924]/75 border border-slate-200/70 dark:border-slate-800/70 text-xs text-slate-600 dark:text-slate-300 line-clamp-2 hover:border-blue-400 dark:hover:border-blue-500/60 transition-colors cursor-pointer"
              >
                {latestReply.content}
              </button>
            )}
          </div>
        )}
      </main>

      {/* BOTTOM AI CONTROL BAR */}
      <BottomControlBar
        isChatOpen={isChatOpen}
        isRecordingVoice={isRecordingVoice}
        recordingSeconds={recordingSeconds}
        micSttStatus={micSttStatus}
        isLiveActive={isLiveActive}
        liveState={liveState}
        isLiveMuted={isLiveMuted}
        isSending={isSending}
        inputText={inputText}
        attachments={attachments}
        largeTouchControls={settings.largeTouchControls}
        assistantName={settings.assistantName}
        activeMode={settings.assistantMode}
        customModePrompt={settings.customModePrompt}
        isMatureUnlocked={isMatureUnlocked}
        isPrivacyMode={isPrivacyMode}
        onSelectMode={(modeId) =>
          onSelectMode
            ? onSelectMode(modeId)
            : onUpdateSettings?.({ assistantMode: modeId })
        }
        onLockMatureModes={onLockMatureModes}
        onUpdateCustomModePrompt={(customModePrompt) =>
          onUpdateSettings?.({ customModePrompt })
        }
        onOpenSettings={onOpenSettings}
        onOpenVideoStudio={!isPrivacyMode ? onOpenVideoStudio : undefined}
        onInputChange={handleInputChange}
        onSendMessage={handleSendText}
        onToggleChat={handleToggleChat}
        onToggleVoiceInput={() => void handleToggleVoiceInput()}
        onToggleLiveMode={() => void handleToggleLiveMode()}
        onToggleLiveMute={handleToggleLiveMute}
        onAddFiles={(files) => void handleAddFiles(files)}
        onRemoveAttachment={handleRemoveAttachmentById}
      />
    </div>
  );
};
