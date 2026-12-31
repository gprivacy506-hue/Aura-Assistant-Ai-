import type {
  CopilotActionResponse,
  ReferencePhoto,
  StoryboardScene,
  StudioVoiceStyle,
  VideoAspectRatio,
} from './types';
import { apiUrl } from '../../utils/apiEndpoint';

async function postJson<T>(url: string, body: unknown, timeoutMs = 310000): Promise<T> {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(apiUrl(url), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
    const text = await res.text();
    let parsed: Record<string, unknown> = {};
    try {
      parsed = text ? (JSON.parse(text) as Record<string, unknown>) : {};
    } catch {
      parsed = { error: text || `Request failed (${res.status})` };
    }
    if (!res.ok) {
      throw new Error(String(parsed.error || `Request failed with status ${res.status}`));
    }
    return parsed as T;
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      throw new Error('Generation timed out. Please try again with a shorter duration or prompt.');
    }
    throw err;
  } finally {
    window.clearTimeout(timer);
  }
}

export interface PlanScriptResponse {
  title: string;
  summary: string;
  scenes: Array<{
    sceneNumber: number;
    durationSeconds: number;
    cameraAngle: string;
    visualPrompt: string;
    narrationLine: string;
  }>;
}

export async function planStoryboardScript(params: {
  prompt: string;
  audioDurationSeconds?: number;
  beatTimestamps?: number[];
  lyricLines?: string[];
  sceneCountHint?: number;
  aspectRatio: VideoAspectRatio;
  hasReferenceSubject: boolean;
}): Promise<PlanScriptResponse> {
  return postJson<PlanScriptResponse>('/api/video-studio/plan-script', params, 60000);
}

export async function sendCopilotMessage(params: {
  message: string;
  history: Array<{ role: string; content: string }>;
  selectedScene: (Pick<StoryboardScene, 'sceneNumber' | 'durationSeconds' | 'cameraAngle' | 'visualPrompt' | 'narrationLine'> & { hasVideo: boolean }) | null;
  scenesCount: number;
  hasReferencePhotos: boolean;
  audioSummary: string;
}): Promise<CopilotActionResponse> {
  return postJson<CopilotActionResponse>('/api/video-studio/copilot', params, 45000);
}

export async function generateSceneKeyframe(params: {
  visualPrompt: string;
  cameraAngle?: string;
  aspectRatio: VideoAspectRatio;
  quality?: 'fast' | 'pro';
  referencePhotos: ReferencePhoto[];
}): Promise<{ keyframeDataUrl: string; mimeType: string; modelUsed: string }> {
  return postJson('/api/video-studio/generate-keyframe', {
    visualPrompt: params.visualPrompt,
    cameraAngle: params.cameraAngle,
    aspectRatio: params.aspectRatio,
    quality: params.quality || 'fast',
    referencePhotos: params.referencePhotos.map((p) => ({
      mimeType: p.mimeType,
      base64Data: p.base64Data,
    })),
  }, 120000);
}

export async function generateSceneVideo(params: {
  prompt: string;
  cameraAngle?: string;
  durationSeconds: number;
  aspectRatio: VideoAspectRatio;
  keyframeBase64?: string;
  keyframeMimeType?: string;
  referencePhotos: ReferencePhoto[];
  previousInteractionId?: string;
  editInstruction?: string;
}): Promise<{ videoDataUrl: string; mimeType: string; interactionId: string | null; durationSeconds: number }> {
  return postJson('/api/video-studio/generate-video', {
    ...params,
    referencePhotos: params.referencePhotos.map((p) => ({
      mimeType: p.mimeType,
      base64Data: p.base64Data,
    })),
  }, 310000);
}

export async function extendSceneVideo(params: {
  previousInteractionId?: string;
  lastFrameBase64?: string;
  lastFrameMimeType?: string;
  referencePhotos: ReferencePhoto[];
  prompt?: string;
  cameraAngle?: string;
  aspectRatio: VideoAspectRatio;
  durationSeconds?: number;
}): Promise<{ videoDataUrl: string; mimeType: string; interactionId: string | null; durationSeconds: number }> {
  return postJson('/api/video-studio/extend-video', {
    ...params,
    referencePhotos: params.referencePhotos.map((p) => ({
      mimeType: p.mimeType,
      base64Data: p.base64Data,
    })),
  }, 310000);
}

export async function generateSceneVoiceover(params: {
  text: string;
  voiceName: StudioVoiceStyle;
  language?: string;
  style?: string;
}): Promise<{ audioDataUrl: string; mimeType: string; voiceName: string }> {
  return postJson('/api/video-studio/tts', params, 60000);
}

export async function generateBackgroundMusic(params: {
  prompt: string;
  mode?: 'clip' | 'pro';
  referenceImage?: ReferencePhoto;
}): Promise<{ audioDataUrl: string; mimeType: string; lyricsText?: string }> {
  return postJson('/api/video-studio/music', {
    prompt: params.prompt,
    mode: params.mode || 'clip',
    referenceImage: params.referenceImage
      ? {
          mimeType: params.referenceImage.mimeType,
          base64Data: params.referenceImage.base64Data,
        }
      : undefined,
  }, 120000);
}
