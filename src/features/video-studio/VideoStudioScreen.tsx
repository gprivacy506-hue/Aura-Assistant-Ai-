import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  Camera,
  Check,
  Clapperboard,
  Image as ImageIcon,
  Loader2,
  Monitor,
  Music,
  Pause,
  Play,
  Plus,
  Send,
  SkipBack,
  SkipForward,
  Smartphone,
  Sparkles,
  X,
} from 'lucide-react';
import type {
  AudioTrackState,
  CopilotMessage,
  ExportProgressState,
  ReferencePhoto,
  StoryboardScene,
  StudioVoiceStyle,
  TransitionType,
  VideoAspectRatio,
} from './types';
import {
  extendSceneVideo,
  generateBackgroundMusic,
  generateSceneKeyframe,
  generateSceneVideo,
  generateSceneVoiceover,
  planStoryboardScript,
  sendCopilotMessage,
} from './api';
import {
  alignScenesToBeatsOrLyrics,
  clampSceneDuration,
  clampSceneTrim,
  computeTimelineSummary,
  formatClockTime,
  recomputeSceneTimestamps,
} from './utils/studioLogic';
import {
  analyzeAudioBeats,
  extractFinalFrameFromVideo,
} from './utils/videoFrameExtractor';
import { exportTimelineToMp4 } from './utils/ffmpegStitcher';
import { SceneCard } from './components/SceneCard';
import { CompactTimeline } from './components/CompactTimeline';

interface VideoStudioScreenProps {
  onSwitchToAura: () => void;
}

function makeId(prefix: string): string {
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}

function detectNaturalVoice(text: string): { voice: StudioVoiceStyle; language: string } {
  const hasDevanagari = /[\u0900-\u097F]/.test(text);
  const hasHinglish = /\b(hai|mera|meri|tum|aap|yaar|pyaar|dil|safar|subah|shaam|chai|raat)\b/i.test(text);
  if (hasDevanagari || hasHinglish) {
    return { voice: 'Kore', language: 'Hindi' };
  }
  return { voice: 'Zephyr', language: 'English' };
}

async function compressReferenceImage(file: File): Promise<ReferencePhoto> {
  const dataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error(`Failed to read ${file.name}`));
    reader.readAsDataURL(file);
  });

  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      const maxDim = 1024;
      let { width, height } = img;
      if (width > maxDim || height > maxDim) {
        const scale = maxDim / Math.max(width, height);
        width = Math.round(width * scale);
        height = Math.round(height * scale);
      }
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d');
      if (ctx) {
        ctx.drawImage(img, 0, 0, width, height);
        const compressed = canvas.toDataURL('image/jpeg', 0.88);
        resolve({
          id: makeId('ref'),
          name: file.name,
          mimeType: 'image/jpeg',
          dataUrl: compressed,
          base64Data: compressed.split(',')[1] || '',
        });
        return;
      }
      resolve({
        id: makeId('ref'),
        name: file.name,
        mimeType: file.type || 'image/jpeg',
        dataUrl,
        base64Data: dataUrl.split(',')[1] || '',
      });
    };
    img.onerror = () => {
      resolve({
        id: makeId('ref'),
        name: file.name,
        mimeType: file.type || 'image/jpeg',
        dataUrl,
        base64Data: dataUrl.split(',')[1] || '',
      });
    };
    img.src = dataUrl;
  });
}

const STARTER_PROMPTS = [
  {
    label: '5-Scene Travel Vlog',
    mode: 'storyboard' as const,
    prompt: 'Create a 5-scene cinematic travel vlog exploring a coastal town from sunrise coffee to sunset rooftop.',
  },
  {
    label: 'Song Lyrics Music Video',
    mode: 'storyboard' as const,
    prompt: 'Create a 6-scene atmospheric night drive music video through neon rain-slicked streets matching moody lyrics.',
  },
  {
    label: 'Single 6s Cinematic Clip',
    mode: 'single' as const,
    prompt: 'A cinematic golden-hour portrait shot walking along a quiet beach with gentle breeze and warm film light.',
  },
];

export const VideoStudioScreen: React.FC<VideoStudioScreenProps> = ({
  onSwitchToAura,
}) => {
  const [aspectRatio, setAspectRatio] = useState<VideoAspectRatio>('16:9');
  const [creationMode, setCreationMode] = useState<'storyboard' | 'single'>('storyboard');
  const [referencePhotos, setReferencePhotos] = useState<ReferencePhoto[]>([]);
  const [scenes, setScenes] = useState<StoryboardScene[]>([]);
  const [selectedSceneId, setSelectedSceneId] = useState<string | null>(null);
  const [promptInput, setPromptInput] = useState('');
  const [attachMenuOpen, setAttachMenuOpen] = useState(false);
  const [isBusy, setIsBusy] = useState(false);
  const [burnSubtitles, setBurnSubtitles] = useState(true);
  const [isMusicGenerating, setIsMusicGenerating] = useState(false);
  const [studioNotice, setStudioNotice] = useState<string | null>(null);
  const [lastReply, setLastReply] = useState<string | null>(null);
  const [copilotHistory, setCopilotHistory] = useState<CopilotMessage[]>([]);

  const [audioTrack, setAudioTrack] = useState<AudioTrackState>({
    source: 'none',
    name: '',
    durationSeconds: 0,
    bpm: null,
    beatTimestamps: [],
    volume: 0.28,
  });
  const [exportState, setExportState] = useState<ExportProgressState>({
    phase: 'idle',
    progress: 0,
    message: '',
  });

  // Preview Player State
  const [isPlaying, setIsPlaying] = useState(false);
  const [activePreviewIdx, setActivePreviewIdx] = useState(0);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const voAudioRef = useRef<HTMLAudioElement | null>(null);
  const bgmAudioRef = useRef<HTMLAudioElement | null>(null);
  const photoInputRef = useRef<HTMLInputElement | null>(null);
  const audioInputRef = useRef<HTMLInputElement | null>(null);

  const selectedScene = useMemo(
    () => scenes.find((s) => s.id === selectedSceneId) || null,
    [scenes, selectedSceneId],
  );
  const playableScenes = useMemo(
    () => scenes.filter((s) => s.videoStatus === 'ready' && s.videoUrl),
    [scenes],
  );
  const timelineSummary = useMemo(() => computeTimelineSummary(scenes), [scenes]);

  const activeStageScene = useMemo(() => {
    if (playableScenes.length > 0) {
      return playableScenes[Math.min(activePreviewIdx, playableScenes.length - 1)];
    }
    return selectedScene || scenes[0] || null;
  }, [playableScenes, activePreviewIdx, selectedScene, scenes]);

  useEffect(() => {
    if (bgmAudioRef.current) {
      bgmAudioRef.current.volume = audioTrack.volume;
    }
  }, [audioTrack.volume]);

  const updateScenesWithTimestamps = useCallback(
    (updater: (prev: StoryboardScene[]) => StoryboardScene[]) => {
      setScenes((prev) => recomputeSceneTimestamps(updater(prev)));
    },
    [],
  );

  const handleUpdateScene = useCallback(
    (sceneId: string, patch: Partial<StoryboardScene>) => {
      updateScenesWithTimestamps((prev) =>
        prev.map((s) => (s.id === sceneId ? { ...s, ...patch } : s)),
      );
    },
    [updateScenesWithTimestamps],
  );

  const handleUploadReferencePhotos = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    const processed = await Promise.all(Array.from(files).slice(0, 4).map(compressReferenceImage));
    setReferencePhotos((prev) => [...prev, ...processed].slice(0, 4));
  };

  const handleUploadAudioFile = async (file: File) => {
    setStudioNotice(null);
    try {
      const buf = await file.arrayBuffer();
      const analysis = await analyzeAudioBeats(buf);
      const url = URL.createObjectURL(file);
      setAudioTrack({
        source: 'upload',
        name: file.name,
        audioUrl: url,
        mimeType: file.type || 'audio/mpeg',
        durationSeconds: analysis.durationSeconds,
        bpm: analysis.bpm,
        beatTimestamps: analysis.beatTimestamps,
        volume: 0.35,
      });
    } catch (err) {
      setStudioNotice(
        err instanceof Error ? err.message : 'Unable to read audio file.',
      );
    }
  };

  const handleGenerateKeyframe = useCallback(
    async (sceneId: string, overrideScene?: StoryboardScene) => {
      const target = overrideScene || scenes.find((s) => s.id === sceneId);
      if (!target) return;
      handleUpdateScene(sceneId, {
        keyframeStatus: 'generating',
        keyframeError: undefined,
      });
      try {
        const res = await generateSceneKeyframe({
          visualPrompt: target.visualPrompt,
          cameraAngle: target.cameraAngle,
          aspectRatio,
          referencePhotos,
        });
        handleUpdateScene(sceneId, {
          keyframeStatus: 'ready',
          keyframeUrl: res.keyframeDataUrl,
          keyframeMimeType: res.mimeType,
          keyframeError: undefined,
        });
      } catch (err) {
        handleUpdateScene(sceneId, {
          keyframeStatus: 'error',
          keyframeError: err instanceof Error ? err.message : 'Preview generation failed.',
        });
      }
    },
    [aspectRatio, handleUpdateScene, referencePhotos, scenes],
  );

  const handleGenerateVideo = useCallback(
    async (sceneId: string, overrideScene?: StoryboardScene, editInstruction?: string) => {
      const target = overrideScene || scenes.find((s) => s.id === sceneId);
      if (!target) return;
      handleUpdateScene(sceneId, {
        videoStatus: 'generating',
        videoError: undefined,
      });
      try {
        const res = await generateSceneVideo({
          prompt: target.visualPrompt,
          cameraAngle: target.cameraAngle,
          durationSeconds: target.durationSeconds,
          aspectRatio,
          keyframeBase64: target.keyframeUrl,
          keyframeMimeType: target.keyframeMimeType,
          referencePhotos,
          previousInteractionId: editInstruction ? target.interactionId : undefined,
          editInstruction,
        });
        const nextDur = clampSceneDuration(res.durationSeconds || target.durationSeconds);
        handleUpdateScene(sceneId, {
          videoStatus: 'ready',
          videoUrl: res.videoDataUrl,
          videoMimeType: res.mimeType,
          interactionId: res.interactionId || undefined,
          durationSeconds: nextDur,
          trimStart: 0,
          trimEnd: nextDur,
          videoError: undefined,
        });
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Video generation failed.';
        handleUpdateScene(sceneId, {
          videoStatus: 'error',
          videoError: msg,
        });
        setStudioNotice(msg);
      }
    },
    [aspectRatio, handleUpdateScene, referencePhotos, scenes],
  );

  const handleExtendClip = useCallback(
    async (sceneId: string, continuationInstruction?: string) => {
      const source = scenes.find((s) => s.id === sceneId);
      if (!source || !source.videoUrl) return;
      handleUpdateScene(sceneId, {
        videoStatus: 'generating',
        videoError: undefined,
      });
      try {
        const lastFrame = await extractFinalFrameFromVideo(source.videoUrl);
        const extendDur = Math.min(10, Math.max(3, source.durationSeconds));
        const res = await extendSceneVideo({
          previousInteractionId: source.interactionId,
          lastFrameBase64: lastFrame.base64Data,
          lastFrameMimeType: lastFrame.mimeType,
          referencePhotos,
          prompt: continuationInstruction || source.visualPrompt,
          cameraAngle: source.cameraAngle,
          aspectRatio,
          durationSeconds: extendDur,
        });

        handleUpdateScene(sceneId, { videoStatus: 'ready' });
        const extId = makeId('scene_ext');
        const createdDur = clampSceneDuration(res.durationSeconds || extendDur);
        const extScene: StoryboardScene = {
          id: extId,
          sceneNumber: source.sceneNumber + 1,
          durationSeconds: createdDur,
          timestampRange: '00:00 - 00:05',
          cameraAngle: source.cameraAngle,
          visualPrompt: continuationInstruction
            ? `${source.visualPrompt} — ${continuationInstruction}`
            : `${source.visualPrompt} (Extended)`,
          narrationLine: '',
          keyframeStatus: 'approved',
          keyframeUrl: lastFrame.dataUrl,
          keyframeMimeType: lastFrame.mimeType,
          videoStatus: 'ready',
          videoUrl: res.videoDataUrl,
          videoMimeType: res.mimeType,
          interactionId: res.interactionId || undefined,
          voiceoverStatus: 'idle',
          trimStart: 0,
          trimEnd: createdDur,
          transitionAfter: 'cut',
        };
        updateScenesWithTimestamps((prev) => {
          const idx = prev.findIndex((i) => i.id === sceneId);
          if (idx === -1) return [...prev, extScene];
          const next = [...prev];
          next.splice(idx + 1, 0, extScene);
          return next;
        });
        setSelectedSceneId(extId);
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Extend Clip failed.';
        handleUpdateScene(sceneId, {
          videoStatus: 'ready',
          videoError: msg,
        });
        setStudioNotice(msg);
      }
    },
    [aspectRatio, handleUpdateScene, referencePhotos, scenes, updateScenesWithTimestamps],
  );

  const handleGenerateVoice = useCallback(
    async (sceneId: string) => {
      const target = scenes.find((s) => s.id === sceneId);
      if (!target || !target.narrationLine.trim()) return;
      handleUpdateScene(sceneId, { voiceoverStatus: 'generating', voiceoverError: undefined });
      try {
        const { voice, language } = detectNaturalVoice(target.narrationLine);
        const res = await generateSceneVoiceover({
          text: target.narrationLine,
          voiceName: voice,
          language,
        });
        handleUpdateScene(sceneId, {
          voiceoverStatus: 'ready',
          voiceoverUrl: res.audioDataUrl,
          voiceoverError: undefined,
        });
      } catch (err) {
        handleUpdateScene(sceneId, {
          voiceoverStatus: 'error',
          voiceoverError: err instanceof Error ? err.message : 'Voice generation failed.',
        });
      }
    },
    [handleUpdateScene, scenes],
  );

  const handlePlanStoryboard = useCallback(
    async (topicPrompt: string) => {
      const result = await planStoryboardScript({
        prompt: topicPrompt,
        audioDurationSeconds: audioTrack.durationSeconds || undefined,
        beatTimestamps: audioTrack.beatTimestamps.length > 0 ? audioTrack.beatTimestamps : undefined,
        aspectRatio,
        hasReferenceSubject: referencePhotos.length > 0,
      });

      const built: StoryboardScene[] = result.scenes.map((s) => {
        const dur = clampSceneDuration(s.durationSeconds);
        return {
          id: makeId('scene'),
          sceneNumber: s.sceneNumber,
          durationSeconds: dur,
          timestampRange: '00:00 - 00:05',
          cameraAngle: s.cameraAngle,
          visualPrompt: s.visualPrompt,
          narrationLine: s.narrationLine,
          keyframeStatus: 'idle',
          videoStatus: 'idle',
          voiceoverStatus: 'idle',
          trimStart: 0,
          trimEnd: dur,
          transitionAfter: 'cut',
        };
      });

      const stamped = recomputeSceneTimestamps(built);
      setScenes(stamped);
      setSelectedSceneId(stamped[0]?.id || null);
      setLastReply(
        `${result.title}: Planned ${stamped.length} scenes. Preview & approve frames, or generate video directly.`,
      );
    },
    [aspectRatio, audioTrack.beatTimestamps, audioTrack.durationSeconds, referencePhotos.length],
  );

  const handlePromptSubmit = async (customPrompt?: string, forcedMode?: 'storyboard' | 'single') => {
    const text = (customPrompt ?? promptInput).trim();
    if (!text || isBusy) return;

    const activeMode = forcedMode || creationMode;
    setPromptInput('');
    setStudioNotice(null);
    setIsBusy(true);

    try {
      // If scenes already exist and user didn't force single-clip creation, route conversationally via Gemini Copilot
      if (scenes.length > 0 && !forcedMode) {
        const targetScene = selectedScene || scenes[scenes.length - 1];
        const copilot = await sendCopilotMessage({
          message: text,
          history: copilotHistory.slice(-6).map((m) => ({
            role: m.role,
            content: m.content,
          })),
          selectedScene: targetScene
            ? {
                sceneNumber: targetScene.sceneNumber,
                durationSeconds: targetScene.durationSeconds,
                cameraAngle: targetScene.cameraAngle,
                visualPrompt: targetScene.visualPrompt,
                narrationLine: targetScene.narrationLine,
                hasVideo: Boolean(targetScene.videoUrl),
              }
            : null,
          scenesCount: scenes.length,
          hasReferencePhotos: referencePhotos.length > 0,
          audioSummary: audioTrack.source !== 'none' ? audioTrack.name : 'None',
        });

        setCopilotHistory((prev) => [
          ...prev,
          { id: makeId('u'), role: 'user', content: text, createdAt: new Date().toISOString() },
          { id: makeId('a'), role: 'assistant', content: copilot.reply, createdAt: new Date().toISOString() },
        ]);
        setLastReply(copilot.reply);

        if (copilot.action === 'plan_storyboard') {
          await handlePlanStoryboard(copilot.planPrompt || text);
        } else if (copilot.action === 'edit_scene' && targetScene && copilot.sceneEdit) {
          const patch: Partial<StoryboardScene> = {};
          if (copilot.sceneEdit.visualPrompt) patch.visualPrompt = copilot.sceneEdit.visualPrompt;
          if (copilot.sceneEdit.cameraAngle) patch.cameraAngle = copilot.sceneEdit.cameraAngle;
          if (copilot.sceneEdit.narrationLine !== undefined) {
            patch.narrationLine = copilot.sceneEdit.narrationLine;
          }
          if (copilot.sceneEdit.durationSeconds) {
            const d = clampSceneDuration(copilot.sceneEdit.durationSeconds);
            patch.durationSeconds = d;
            patch.trimStart = 0;
            patch.trimEnd = d;
          }
          handleUpdateScene(targetScene.id, patch);
          if (targetScene.videoUrl && copilot.sceneEdit.regenerateVideoInstruction) {
            void handleGenerateVideo(
              targetScene.id,
              { ...targetScene, ...patch },
              copilot.sceneEdit.regenerateVideoInstruction,
            );
          }
        } else if (copilot.action === 'extend_clip' && targetScene?.videoUrl) {
          void handleExtendClip(targetScene.id, copilot.extendInstruction);
        }
        return;
      }

      if (activeMode === 'single') {
        const singleId = makeId('scene');
        const singleScene: StoryboardScene = {
          id: singleId,
          sceneNumber: 1,
          durationSeconds: 6,
          timestampRange: '00:00 - 00:06',
          cameraAngle: 'Cinematic Shot',
          visualPrompt: text,
          narrationLine: '',
          keyframeStatus: 'idle',
          videoStatus: 'idle',
          voiceoverStatus: 'idle',
          trimStart: 0,
          trimEnd: 6,
          transitionAfter: 'cut',
        };
        setScenes([singleScene]);
        setSelectedSceneId(singleId);
        setLastReply('Generating your video clip with Gemini...');
        await handleGenerateVideo(singleId, singleScene);
      } else {
        await handlePlanStoryboard(text);
      }
    } catch (err) {
      setStudioNotice(err instanceof Error ? err.message : 'Unable to process request.');
    } finally {
      setIsBusy(false);
    }
  };

  const handleGenerateAiMusic = async () => {
    setIsMusicGenerating(true);
    setStudioNotice(null);
    try {
      const moodSeed =
        scenes.map((s) => s.visualPrompt).slice(0, 2).join('. ') ||
        'Cinematic atmospheric instrumental soundtrack';
      const res = await generateBackgroundMusic({
        prompt: `30-second instrumental soundtrack matching: ${moodSeed}`,
        mode: 'clip',
        referenceImage: referencePhotos[0],
      });
      const analysis = await analyzeAudioBeats(res.audioDataUrl).catch(() => ({
        durationSeconds: 30,
        bpm: null,
        beatTimestamps: [],
      }));
      setAudioTrack({
        source: 'ai',
        name: 'Gemini AI Soundtrack',
        audioUrl: res.audioDataUrl,
        mimeType: res.mimeType,
        durationSeconds: analysis.durationSeconds,
        bpm: analysis.bpm,
        beatTimestamps: analysis.beatTimestamps,
        volume: 0.3,
      });
    } catch (err) {
      setStudioNotice(err instanceof Error ? err.message : 'AI music generation failed.');
    } finally {
      setIsMusicGenerating(false);
    }
  };

  const handleExportMp4 = async () => {
    setExportState({
      phase: 'loading-ffmpeg',
      progress: 5,
      message: 'Loading browser FFmpeg engine...',
    });
    try {
      const url = await exportTimelineToMp4({
        scenes,
        aspectRatio,
        burnSubtitles,
        audioTrack,
        onProgress: (phase, progress, message) => {
          setExportState((prev) => ({ ...prev, phase, progress, message }));
        },
      });
      setExportState({
        phase: 'done',
        progress: 100,
        message: 'MP4 ready to download.',
        outputUrl: url,
      });
    } catch (err) {
      setExportState({
        phase: 'error',
        progress: 0,
        message: err instanceof Error ? err.message : 'MP4 export failed.',
      });
    }
  };

  const stopPlayback = () => {
    setIsPlaying(false);
    videoRef.current?.pause();
    voAudioRef.current?.pause();
    bgmAudioRef.current?.pause();
  };

  const playClipIndex = (idx: number) => {
    if (playableScenes.length === 0) return;
    const bounded = Math.max(0, Math.min(playableScenes.length - 1, idx));
    setActivePreviewIdx(bounded);
    const target = playableScenes[bounded];
    setSelectedSceneId(target.id);
    setIsPlaying(true);

    requestAnimationFrame(() => {
      if (videoRef.current) {
        videoRef.current.currentTime = target.trimStart || 0;
        void videoRef.current.play().catch(() => {});
      }
      if (voAudioRef.current && target.voiceoverUrl) {
        voAudioRef.current.src = target.voiceoverUrl;
        voAudioRef.current.currentTime = 0;
        void voAudioRef.current.play().catch(() => {});
      }
      if (bgmAudioRef.current && audioTrack.audioUrl) {
        const offsetObj = timelineSummary.offsets.find((o) => o.sceneId === target.id);
        bgmAudioRef.current.currentTime = offsetObj ? offsetObj.startOffset : 0;
        bgmAudioRef.current.volume = audioTrack.volume;
        void bgmAudioRef.current.play().catch(() => {});
      }
    });
  };

  return (
    <div className="h-[100dvh] flex flex-col bg-[#090C12] text-slate-100 overflow-hidden">
      {/* Clean Gemini-style Top Bar */}
      <header className="shrink-0 h-14 px-3 sm:px-6 border-b border-slate-800/70 bg-[#0B0F18] flex items-center justify-between gap-2">
        <div className="flex items-center gap-2.5 min-w-0">
          <button
            type="button"
            onClick={onSwitchToAura}
            aria-label="Back to Aura Assistant"
            className="h-9 px-2.5 rounded-xl bg-[#141A26] hover:bg-slate-800 border border-slate-800 text-slate-200 text-xs font-medium flex items-center gap-1.5 transition-colors cursor-pointer shrink-0"
          >
            <ArrowLeft className="h-4 w-4" />
            <span>Aura</span>
          </button>
          <span className="text-sm sm:text-base font-semibold tracking-tight text-white truncate">
            Video Studio
          </span>
        </div>

        <div
          role="group"
          aria-label="Aspect Ratio"
          className="inline-flex items-center p-0.5 rounded-xl bg-[#141A26] border border-slate-800 shrink-0"
        >
          <button
            type="button"
            onClick={() => setAspectRatio('16:9')}
            className={`px-2.5 py-1 rounded-lg text-xs font-medium flex items-center gap-1 transition-colors cursor-pointer ${
              aspectRatio === '16:9' ? 'bg-blue-600 text-white' : 'text-slate-400 hover:text-white'
            }`}
          >
            <Monitor className="h-3.5 w-3.5" />
            <span>16:9</span>
          </button>
          <button
            type="button"
            onClick={() => setAspectRatio('9:16')}
            className={`px-2.5 py-1 rounded-lg text-xs font-medium flex items-center gap-1 transition-colors cursor-pointer ${
              aspectRatio === '9:16' ? 'bg-blue-600 text-white' : 'text-slate-400 hover:text-white'
            }`}
          >
            <Smartphone className="h-3.5 w-3.5" />
            <span>9:16</span>
          </button>
        </div>
      </header>

      {/* Main Scrollable Canvas */}
      <main className="flex-1 min-h-0 overflow-y-auto px-3 sm:px-6 py-4">
        <div className="max-w-5xl mx-auto space-y-5">
          {studioNotice && (
            <div
              role="alert"
              className="rounded-xl bg-red-950/50 border border-red-900/60 px-3.5 py-2.5 text-xs text-red-200 flex items-center justify-between gap-3"
            >
              <span>{studioNotice}</span>
              <button
                type="button"
                onClick={() => setStudioNotice(null)}
                aria-label="Dismiss error"
                className="text-red-300 hover:text-white cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          )}

          {scenes.length === 0 ? (
            /* Clean Gemini Empty State */
            <div className="min-h-[55vh] flex flex-col items-center justify-center text-center px-4 py-8 space-y-6">
              <div className="space-y-2 max-w-lg">
                <div className="inline-flex items-center gap-2 text-xs font-medium text-blue-400">
                  <Sparkles className="h-4 w-4" />
                  <span>Gemini Video Creation &amp; Editing</span>
                </div>
                <h1 className="text-2xl sm:text-3xl font-semibold tracking-tight text-white">
                  What video would you like to create?
                </h1>
                <p className="text-xs sm:text-sm text-slate-400 leading-relaxed">
                  Describe a scene, paste a vlog script or song lyrics, and attach your photo with + to keep your face consistent across scenes.
                </p>
                {isBusy && (
                  <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-xl bg-blue-950/60 border border-blue-800/60 text-xs text-blue-200">
                    <Loader2 className="h-3.5 w-3.5 animate-spin text-blue-400" />
                    <span>Building your storyboard with Gemini...</span>
                  </div>
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 w-full max-w-2xl text-left">
                {STARTER_PROMPTS.map((item) => (
                  <button
                    key={item.label}
                    type="button"
                    disabled={isBusy}
                    onClick={() => {
                      setCreationMode(item.mode);
                      void handlePromptSubmit(item.prompt, item.mode);
                    }}
                    className="rounded-2xl bg-[#131824] hover:bg-[#192030] border border-slate-800/90 p-3.5 transition-colors cursor-pointer disabled:opacity-50"
                  >
                    <div className="text-xs font-semibold text-blue-400 mb-1">{item.label}</div>
                    <div className="text-xs text-slate-300 line-clamp-3 leading-relaxed">
                      {item.prompt}
                    </div>
                  </button>
                ))}
              </div>
            </div>
          ) : (
            <>
              {/* Hero Video Preview Stage */}
              <section className="rounded-2xl bg-[#101521] border border-slate-800/80 p-3.5 sm:p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="text-xs text-slate-300 font-medium tabular-nums">
                    {aspectRatio === '9:16' ? '9:16 Vertical' : '16:9 Landscape'} ·{' '}
                    {playableScenes.length}/{scenes.length} clips ·{' '}
                    {formatClockTime(timelineSummary.totalDuration)}
                  </div>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      disabled={playableScenes.length === 0}
                      onClick={() => playClipIndex(Math.max(0, activePreviewIdx - 1))}
                      aria-label="Previous clip"
                      className="h-8 w-8 rounded-lg bg-[#182032] hover:bg-slate-800 disabled:opacity-40 flex items-center justify-center cursor-pointer"
                    >
                      <SkipBack className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      disabled={playableScenes.length === 0}
                      onClick={() => (isPlaying ? stopPlayback() : playClipIndex(activePreviewIdx))}
                      className="h-8 px-3 rounded-lg bg-blue-600 hover:bg-blue-500 disabled:bg-slate-800 disabled:text-slate-500 text-white text-xs font-medium flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
                    >
                      {isPlaying ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
                      <span>{isPlaying ? 'Pause' : 'Play All'}</span>
                    </button>
                    <button
                      type="button"
                      disabled={playableScenes.length === 0}
                      onClick={() => playClipIndex(Math.min(playableScenes.length - 1, activePreviewIdx + 1))}
                      aria-label="Next clip"
                      className="h-8 w-8 rounded-lg bg-[#182032] hover:bg-slate-800 disabled:opacity-40 flex items-center justify-center cursor-pointer"
                    >
                      <SkipForward className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>

                <div className="flex items-center justify-center bg-[#070A10] rounded-xl border border-slate-800/80 p-3">
                  <div
                    className={`relative overflow-hidden rounded-lg bg-black flex items-center justify-center ${
                      aspectRatio === '9:16'
                        ? 'aspect-[9/16] h-[300px] max-h-[320px]'
                        : 'aspect-video w-full max-w-[540px]'
                    }`}
                  >
                    {activeStageScene?.videoUrl ? (
                      <video
                        ref={videoRef}
                        key={activeStageScene.videoUrl}
                        src={activeStageScene.videoUrl}
                        playsInline
                        controls={!isPlaying}
                        onTimeUpdate={() => {
                          const vid = videoRef.current;
                          if (!vid || !isPlaying || !activeStageScene) return;
                          const endLimit = activeStageScene.trimEnd || activeStageScene.durationSeconds;
                          if (vid.currentTime >= endLimit) {
                            if (activePreviewIdx + 1 < playableScenes.length) {
                              playClipIndex(activePreviewIdx + 1);
                            } else {
                              stopPlayback();
                            }
                          }
                        }}
                        onEnded={() => {
                          if (!isPlaying) return;
                          if (activePreviewIdx + 1 < playableScenes.length) {
                            playClipIndex(activePreviewIdx + 1);
                          } else {
                            stopPlayback();
                          }
                        }}
                        className="w-full h-full object-contain"
                      />
                    ) : activeStageScene?.keyframeUrl ? (
                      <img
                        src={activeStageScene.keyframeUrl}
                        alt={`Scene ${activeStageScene.sceneNumber}`}
                        className="w-full h-full object-cover"
                      />
                    ) : (
                      <div
                        className={`px-6 text-center text-xs text-slate-400 ${
                          burnSubtitles && activeStageScene?.narrationLine ? 'pb-16' : ''
                        }`}
                      >
                        {activeStageScene
                          ? `Scene ${String(activeStageScene.sceneNumber).padStart(2, '0')} · Tap Preview Frame or Create Video below`
                          : 'Ready'}
                      </div>
                    )}

                    {burnSubtitles && activeStageScene?.narrationLine && (
                      <div className="pointer-events-none absolute inset-x-4 bottom-5 flex justify-center">
                        <div className="px-3 py-1 rounded-lg bg-slate-950/80 border border-white/15 text-xs sm:text-sm font-medium text-white text-center max-w-[90%]">
                          {activeStageScene.narrationLine}
                        </div>
                      </div>
                    )}
                  </div>
                </div>

                <audio ref={voAudioRef} className="hidden" />
                {audioTrack.audioUrl && (
                  <audio ref={bgmAudioRef} src={audioTrack.audioUrl} loop className="hidden" />
                )}
              </section>

              {lastReply && (
                <div className="rounded-xl bg-[#121826] border border-slate-800/80 px-3.5 py-2.5 text-xs text-slate-300 flex items-center gap-2">
                  <Sparkles className="h-3.5 w-3.5 text-blue-400 shrink-0" />
                  <span>{lastReply}</span>
                </div>
              )}

              {/* Storyboard Batch Row + Cards */}
              <section className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-slate-300">
                    Scenes ({scenes.length})
                  </span>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      onClick={async () => {
                        for (const s of scenes) {
                          if (!s.keyframeUrl && !s.videoUrl) {
                            await handleGenerateKeyframe(s.id, s);
                          }
                        }
                      }}
                      className="px-2.5 py-1 rounded-lg bg-[#161D2C] hover:bg-slate-800 border border-slate-800 text-xs text-slate-200 flex items-center gap-1 cursor-pointer"
                    >
                      <ImageIcon className="h-3 w-3 text-blue-400" />
                      <span>Preview All Frames</span>
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        updateScenesWithTimestamps((prev) =>
                          prev.map((s) =>
                            s.keyframeUrl ? { ...s, keyframeStatus: 'approved' } : s,
                          ),
                        )
                      }
                      className="px-2.5 py-1 rounded-lg bg-[#161D2C] hover:bg-slate-800 border border-slate-800 text-xs text-slate-200 flex items-center gap-1 cursor-pointer"
                    >
                      <Check className="h-3 w-3 text-emerald-400" />
                      <span>Approve All</span>
                    </button>
                    <button
                      type="button"
                      onClick={async () => {
                        const approved = scenes.filter((s) => s.keyframeStatus === 'approved' && !s.videoUrl);
                        for (const s of approved) {
                          await handleGenerateVideo(s.id, s);
                        }
                      }}
                      className="px-2.5 py-1 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-xs font-medium flex items-center gap-1 cursor-pointer"
                    >
                      <Clapperboard className="h-3 w-3" />
                      <span>Create Approved Videos</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        const id = makeId('scene');
                        const added: StoryboardScene = {
                          id,
                          sceneNumber: scenes.length + 1,
                          durationSeconds: 5,
                          timestampRange: '00:00 - 00:05',
                          cameraAngle: 'Medium Shot',
                          visualPrompt: 'Continue the story in warm cinematic lighting.',
                          narrationLine: '',
                          keyframeStatus: 'idle',
                          videoStatus: 'idle',
                          voiceoverStatus: 'idle',
                          trimStart: 0,
                          trimEnd: 5,
                          transitionAfter: 'cut',
                        };
                        updateScenesWithTimestamps((prev) => [...prev, added]);
                        setSelectedSceneId(id);
                      }}
                      className="px-2.5 py-1 rounded-lg bg-[#161D2C] hover:bg-slate-800 border border-slate-800 text-xs text-slate-300 flex items-center gap-1 cursor-pointer"
                    >
                      <Plus className="h-3 w-3" />
                      <span>Add Scene</span>
                    </button>
                  </div>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
                  {scenes.map((scene) => (
                    <SceneCard
                      key={scene.id}
                      scene={scene}
                      isSelected={scene.id === selectedSceneId}
                      aspectRatio={aspectRatio}
                      onSelect={() => setSelectedSceneId(scene.id)}
                      onUpdate={(patch) => handleUpdateScene(scene.id, patch)}
                      onDelete={() => {
                        updateScenesWithTimestamps((prev) => prev.filter((i) => i.id !== scene.id));
                        if (selectedSceneId === scene.id) setSelectedSceneId(null);
                      }}
                      onGenerateKeyframe={() => void handleGenerateKeyframe(scene.id)}
                      onApproveKeyframe={() =>
                        handleUpdateScene(scene.id, { keyframeStatus: 'approved' })
                      }
                      onGenerateVideo={() => void handleGenerateVideo(scene.id)}
                      onExtendClip={() => void handleExtendClip(scene.id)}
                      onGenerateVoice={() => void handleGenerateVoice(scene.id)}
                    />
                  ))}
                </div>
              </section>

              <CompactTimeline
                scenes={scenes}
                selectedSceneId={selectedSceneId}
                aspectRatio={aspectRatio}
                burnSubtitles={burnSubtitles}
                audioTrack={audioTrack}
                isMusicGenerating={isMusicGenerating}
                exportState={exportState}
                onSelectScene={setSelectedSceneId}
                onUpdateSceneTrim={(sceneId, trimStart, trimEnd) => {
                  const s = scenes.find((i) => i.id === sceneId);
                  if (!s) return;
                  handleUpdateScene(sceneId, clampSceneTrim(s.durationSeconds, trimStart, trimEnd));
                }}
                onUpdateTransition={(sceneId, transition: TransitionType) =>
                  handleUpdateScene(sceneId, { transitionAfter: transition })
                }
                onToggleBurnSubtitles={() => setBurnSubtitles((v) => !v)}
                onGenerateAiMusic={handleGenerateAiMusic}
                onBeatSyncScenes={() =>
                  setScenes((prev) =>
                    alignScenesToBeatsOrLyrics(
                      prev,
                      audioTrack.beatTimestamps,
                      audioTrack.durationSeconds,
                    ),
                  )
                }
                onExportMp4={handleExportMp4}
              />
            </>
          )}
        </div>
      </main>

      {/* Hidden File Inputs */}
      <input
        ref={photoInputRef}
        type="file"
        accept="image/*"
        multiple
        className="hidden"
        onChange={(e) => {
          void handleUploadReferencePhotos(e.target.files);
          e.target.value = '';
        }}
      />
      <input
        ref={audioInputRef}
        type="file"
        accept="audio/mp3,audio/mpeg,audio/wav,audio/*"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) void handleUploadAudioFile(f);
          e.target.value = '';
        }}
      />

      {/* Unified Gemini Bottom Prompt Composer */}
      <footer className="shrink-0 px-3 sm:px-6 pb-3 pt-2 bg-[#090C12] border-t border-slate-800/60">
        <div className="max-w-4xl mx-auto relative">
          {attachMenuOpen && (
            <>
              <div
                className="fixed inset-0 z-40"
                onClick={() => setAttachMenuOpen(false)}
                aria-hidden="true"
              />
              <div className="absolute bottom-full left-0 mb-2 z-50 w-64 rounded-2xl bg-[#131824] border border-slate-700/80 shadow-2xl p-2 space-y-1">
                <button
                  type="button"
                  onClick={() => {
                    setAttachMenuOpen(false);
                    photoInputRef.current?.click();
                  }}
                  className="w-full px-3 py-2 rounded-xl hover:bg-slate-800/80 flex items-center gap-2.5 text-left cursor-pointer"
                >
                  <Camera className="h-4 w-4 text-blue-400 shrink-0" />
                  <div>
                    <div className="text-xs font-medium text-white">Reference Photos</div>
                    <div className="text-[11px] text-slate-400">Lock face / character likeness</div>
                  </div>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setAttachMenuOpen(false);
                    audioInputRef.current?.click();
                  }}
                  className="w-full px-3 py-2 rounded-xl hover:bg-slate-800/80 flex items-center gap-2.5 text-left cursor-pointer"
                >
                  <Music className="h-4 w-4 text-emerald-400 shrink-0" />
                  <div>
                    <div className="text-xs font-medium text-white">Upload MP3 Audio</div>
                    <div className="text-[11px] text-slate-400">Sync clips &amp; beat timing</div>
                  </div>
                </button>
              </div>
            </>
          )}

          <form
            onSubmit={(e) => {
              e.preventDefault();
              void handlePromptSubmit();
            }}
            className="rounded-2xl bg-[#131824] border border-slate-800 focus-within:border-blue-500/70 p-2.5 space-y-2 transition-colors"
          >
            {/* Attached Face Photos / Audio / Editing Context */}
            {(referencePhotos.length > 0 || audioTrack.source !== 'none' || selectedScene) && (
              <div className="flex flex-wrap items-center gap-2 px-1">
                {referencePhotos.map((p) => (
                  <div
                    key={p.id}
                    className="relative h-9 w-9 rounded-lg overflow-hidden border border-blue-500/60"
                  >
                    <img src={p.dataUrl} alt={p.name} className="h-full w-full object-cover" />
                    <button
                      type="button"
                      onClick={() =>
                        setReferencePhotos((prev) => prev.filter((item) => item.id !== p.id))
                      }
                      aria-label={`Remove ${p.name}`}
                      className="absolute top-0 right-0 h-4 w-4 bg-black/80 text-white flex items-center justify-center cursor-pointer"
                    >
                      <X className="h-2.5 w-2.5" />
                    </button>
                  </div>
                ))}

                {audioTrack.source !== 'none' && (
                  <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-emerald-950/50 border border-emerald-700/50 text-[11px] text-emerald-200">
                    <Music className="h-3 w-3" />
                    <span className="truncate max-w-[160px]">
                      {audioTrack.name}
                      {audioTrack.bpm ? ` · ${audioTrack.bpm} BPM` : ''}
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        setAudioTrack({
                          source: 'none',
                          name: '',
                          durationSeconds: 0,
                          bpm: null,
                          beatTimestamps: [],
                          volume: 0.28,
                        })
                      }
                      aria-label="Remove audio"
                      className="hover:text-white cursor-pointer"
                    >
                      <X className="h-3 w-3" />
                    </button>
                  </div>
                )}

                {selectedScene && (
                  <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-blue-950/60 border border-blue-700/50 text-[11px] text-blue-200">
                    <span>Editing Scene {selectedScene.sceneNumber}</span>
                    <button
                      type="button"
                      onClick={() => setSelectedSceneId(null)}
                      aria-label="Clear scene selection"
                      className="hover:text-white cursor-pointer"
                    >
                      <X className="h-3 w-3" />
                    </button>
                  </div>
                )}
              </div>
            )}

            <textarea
              rows={2}
              value={promptInput}
              onChange={(e) => setPromptInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  void handlePromptSubmit();
                }
              }}
              placeholder={
                selectedScene
                  ? `Describe changes to Scene ${selectedScene.sceneNumber} (lighting, background, outfit) or type "continue this scene"...`
                  : 'Describe your video idea, vlog topic, or paste song lyrics...'
              }
              className="w-full bg-transparent px-1.5 text-sm text-slate-100 placeholder-slate-500 resize-none focus:outline-none leading-relaxed"
            />

            <div className="flex items-center justify-between gap-2 pt-1">
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setAttachMenuOpen((o) => !o)}
                  aria-label="Attach reference photos or MP3"
                  className="h-8 px-2.5 rounded-lg bg-[#1A2130] hover:bg-slate-800 text-slate-200 text-xs font-medium flex items-center gap-1.5 cursor-pointer"
                >
                  <Plus className="h-3.5 w-3.5" />
                  <span>Attach</span>
                </button>

                {scenes.length === 0 && (
                  <div className="inline-flex items-center p-0.5 rounded-lg bg-[#0D111A] border border-slate-800">
                    <button
                      type="button"
                      onClick={() => setCreationMode('storyboard')}
                      className={`px-2.5 py-1 rounded-md text-[11px] font-medium transition-colors cursor-pointer ${
                        creationMode === 'storyboard'
                          ? 'bg-slate-800 text-white'
                          : 'text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      Storyboard
                    </button>
                    <button
                      type="button"
                      onClick={() => setCreationMode('single')}
                      className={`px-2.5 py-1 rounded-md text-[11px] font-medium transition-colors cursor-pointer ${
                        creationMode === 'single'
                          ? 'bg-slate-800 text-white'
                          : 'text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      Single Clip
                    </button>
                  </div>
                )}
              </div>

              <button
                type="submit"
                disabled={!promptInput.trim() || isBusy}
                aria-label="Generate or send"
                className="h-8 px-3.5 rounded-xl bg-blue-600 hover:bg-blue-500 disabled:bg-slate-800 disabled:text-slate-500 text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
              >
                {isBusy ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Send className="h-3.5 w-3.5" />
                )}
                <span>{isBusy ? 'Working...' : 'Create'}</span>
              </button>
            </div>
          </form>
        </div>
      </footer>
    </div>
  );
};
