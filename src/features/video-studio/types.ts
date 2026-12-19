export type VideoAspectRatio = '16:9' | '9:16';
export type TransitionType = 'cut' | 'crossfade';
export type StudioVoiceStyle = 'Kore' | 'Zephyr' | 'Puck' | 'Charon' | 'Fenrir';

export interface ReferencePhoto {
  id: string;
  name: string;
  mimeType: string;
  dataUrl: string;
  base64Data: string;
}

export type KeyframeStatus = 'idle' | 'generating' | 'ready' | 'approved' | 'error';
export type VideoClipStatus = 'idle' | 'generating' | 'ready' | 'error';
export type VoiceoverStatus = 'idle' | 'generating' | 'ready' | 'error';

export interface StoryboardScene {
  id: string;
  sceneNumber: number;
  durationSeconds: number;
  timestampRange: string;
  cameraAngle: string;
  visualPrompt: string;
  narrationLine: string;
  keyframeStatus: KeyframeStatus;
  keyframeUrl?: string;
  keyframeMimeType?: string;
  keyframeError?: string;
  videoStatus: VideoClipStatus;
  videoUrl?: string;
  videoMimeType?: string;
  interactionId?: string;
  videoError?: string;
  voiceoverStatus: VoiceoverStatus;
  voiceoverUrl?: string;
  voiceoverDurationSeconds?: number;
  voiceoverError?: string;
  trimStart: number;
  trimEnd: number;
  transitionAfter: TransitionType;
}

export interface AudioTrackState {
  source: 'none' | 'upload' | 'ai';
  name: string;
  audioUrl?: string;
  mimeType?: string;
  durationSeconds: number;
  bpm: number | null;
  beatTimestamps: number[];
  lyricsText?: string;
  volume: number;
}

export interface CopilotMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  createdAt: string;
  actionSummary?: string;
}

export interface CopilotActionResponse {
  reply: string;
  action: 'reply_only' | 'plan_storyboard' | 'edit_scene' | 'extend_clip';
  planPrompt?: string;
  sceneEdit?: {
    visualPrompt?: string;
    cameraAngle?: string;
    narrationLine?: string;
    durationSeconds?: number;
    regenerateVideoInstruction?: string;
  };
  extendInstruction?: string;
}

export interface ExportProgressState {
  phase: 'idle' | 'loading-ffmpeg' | 'preparing' | 'rendering' | 'done' | 'error';
  progress: number;
  message: string;
  outputUrl?: string;
}
