import express from 'express';
import { GoogleGenAI, Type } from '@google/genai';

type GetAiClientFn = (apiVersion?: string) => GoogleGenAI;
type FormatGeminiErrorFn = (err: unknown) => { status: number; message: string };

interface RefPhotoInput {
  mimeType?: string;
  base64Data?: string;
}

function stripDataUrlPrefix(raw: string): { mimeType?: string; base64: string } {
  const trimmed = String(raw || '').trim();
  const match = trimmed.match(/^data:([^;]+);base64,(.+)$/s);
  if (match) {
    return { mimeType: match[1], base64: match[2].replace(/\s+/g, '') };
  }
  return { base64: trimmed.replace(/\s+/g, '') };
}

function clampDuration(val: unknown, min = 3, max = 15, fallback = 5): number {
  const n = Number(val);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, Math.round(n)));
}

function sanitizeAspectRatio(val: unknown): '16:9' | '9:16' {
  return val === '9:16' ? '9:16' : '16:9';
}

function getServerApiKey(): string {
  return (
    process.env.GEMINI_API_KEY ||
    process.env.API_KEY ||
    process.env.GOOGLE_API_KEY ||
    ''
  );
}

async function resolveVideoPartToDataUrl(
  videoPart: { data?: string; uri?: string; mime_type?: string } | undefined,
): Promise<{ videoDataUrl: string; mimeType: string } | null> {
  if (!videoPart) return null;
  const mimeType = videoPart.mime_type || 'video/mp4';
  if (videoPart.data) {
    const clean = videoPart.data.replace(/\s+/g, '');
    return {
      videoDataUrl: `data:${mimeType};base64,${clean}`,
      mimeType,
    };
  }
  if (videoPart.uri) {
    const apiKey = getServerApiKey();
    const res = await fetch(videoPart.uri, {
      headers: apiKey ? { 'x-goog-api-key': apiKey } : undefined,
      signal: AbortSignal.timeout(60000),
    });
    if (!res.ok) {
      throw new Error(`Failed to fetch generated video asset (${res.status}).`);
    }
    const buf = Buffer.from(await res.arrayBuffer());
    const resolvedMime = res.headers.get('content-type') || mimeType;
    return {
      videoDataUrl: `data:${resolvedMime};base64,${buf.toString('base64')}`,
      mimeType: resolvedMime,
    };
  }
  return null;
}

function normalizeRefPhotos(raw: unknown, maxCount = 4): Array<{ mimeType: string; base64Data: string }> {
  if (!Array.isArray(raw)) return [];
  const result: Array<{ mimeType: string; base64Data: string }> = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const obj = item as RefPhotoInput;
    const parsed = stripDataUrlPrefix(String(obj.base64Data || ''));
    if (!parsed.base64 || parsed.base64.length < 32) continue;
    result.push({
      mimeType: String(obj.mimeType || parsed.mimeType || 'image/jpeg'),
      base64Data: parsed.base64,
    });
    if (result.length >= maxCount) break;
  }
  return result;
}

function wrapStudioError(
  err: unknown,
  formatGeminiError: FormatGeminiErrorFn,
): { status: number; message: string } {
  const raw = err instanceof Error ? err.message : String(err);
  if (
    raw.includes('limit: 0') ||
    raw.includes('Free Tier') ||
    raw.includes('paid') ||
    raw.includes('billing')
  ) {
    return {
      status: 402,
      message:
        'Video and music generation requires a billing-enabled Gemini API key. Please attach a paid Gemini API key in AI Studio Settings > Secrets.',
    };
  }
  return formatGeminiError(err);
}

async function generateJsonWithFallback(
  ai: GoogleGenAI,
  params: Omit<Parameters<GoogleGenAI['models']['generateContent']>[0], 'model'>,
) {
  const models = ['gemini-4-hydrogen', 'gemini-2.5-flash'];
  let lastError: unknown;
  for (const model of models) {
    try {
      return await ai.models.generateContent({ ...params, model });
    } catch (err) {
      lastError = err;
      const msg = err instanceof Error ? err.message : String(err);
      const isTransient =
        msg.includes('503') ||
        msg.includes('UNAVAILABLE') ||
        msg.includes('high demand') ||
        msg.includes('500') ||
        msg.includes('INTERNAL');
      if (!isTransient) throw err;
    }
  }
  throw lastError;
}

export function createVideoStudioRouter(
  getAiClient: GetAiClientFn,
  formatGeminiError: FormatGeminiErrorFn,
): express.Router {
  const router = express.Router();

  // 1. Auto-Storyboard Scene-by-Scene Script Planner (5-10 structured cards)
  router.post('/plan-script', async (req, res) => {
    try {
      const ai = getAiClient('v1beta');
      const {
        prompt,
        audioDurationSeconds,
        beatTimestamps,
        lyricLines,
        sceneCountHint,
        aspectRatio,
        hasReferenceSubject,
      } = req.body as {
        prompt?: string;
        audioDurationSeconds?: number;
        beatTimestamps?: number[];
        lyricLines?: string[];
        sceneCountHint?: number;
        aspectRatio?: string;
        hasReferenceSubject?: boolean;
      };

      const cleanPrompt = String(prompt || '').trim().slice(0, 4000);
      if (!cleanPrompt) {
        res.status(400).json({ error: 'Please enter a vlog topic, story idea, or song lyrics.' });
        return;
      }

      const targetCount = Math.min(10, Math.max(5, Number(sceneCountHint) || 6));
      const cleanAspect = sanitizeAspectRatio(aspectRatio);
      const audioHint =
        audioDurationSeconds && audioDurationSeconds > 5
          ? `Audio track duration is ${Math.round(audioDurationSeconds)}s${
              Array.isArray(beatTimestamps) && beatTimestamps.length > 0
                ? ` with rhythmic beat markers around ${beatTimestamps
                    .slice(0, 12)
                    .map((t) => `${t.toFixed(1)}s`)
                    .join(', ')}`
                : ''
            }. Pace scene durations between 3 and 15 seconds to flow smoothly with the audio.`
          : 'Each scene must be 3 to 15 seconds long (typical 4-8 seconds).';

      const lyricHint =
        Array.isArray(lyricLines) && lyricLines.length > 0
          ? `Align narration/lyric lines with these lines where appropriate:\n${lyricLines.slice(0, 14).join('\n')}`
          : '';

      const subjectHint = hasReferenceSubject
        ? 'A reference subject portrait is locked: write visualPrompt descriptions featuring this consistent main character clearly visible in each scene.'
        : '';

      const response = await generateJsonWithFallback(ai, {
        contents: [
          {
            role: 'user',
            parts: [
              {
                text: `You are an award-winning video director and storyboard architect for a Google Vids-style studio.
Break the following user concept, vlog topic, story, or song lyrics into ${targetCount} cohesive storyboard scenes (strictly between 5 and 10 scenes).
Target aspect ratio: ${cleanAspect}.
${audioHint}
${lyricHint}
${subjectHint}

User Concept / Topic / Lyrics:
${cleanPrompt}

Rules:
- Return 5 to 10 scenes ordered sequentially starting at sceneNumber 1.
- Each scene durationSeconds MUST be an integer from 3 to 15.
- cameraAngle should be concrete cinematography (e.g. "Wide Establishing Drone Shot", "Medium Close-Up Eye-Level", "Low-Angle Tracking Shot", "Over-the-Shoulder Pan").
- visualPrompt must be vivid, photorealistic/cinematic, specifying setting, lighting, wardrobe continuity, action, and framing (avoid markdown).
- narrationLine must be concise spoken voiceover or matching lyric line in the same language as the user's input (if the user wrote in Hindi/Hinglish/English, match it naturally).`,
              },
            ],
          },
        ],
        config: {
          temperature: 0.7,
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              title: { type: Type.STRING },
              summary: { type: Type.STRING },
              scenes: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    sceneNumber: { type: Type.INTEGER },
                    durationSeconds: { type: Type.INTEGER },
                    cameraAngle: { type: Type.STRING },
                    visualPrompt: { type: Type.STRING },
                    narrationLine: { type: Type.STRING },
                  },
                  required: [
                    'sceneNumber',
                    'durationSeconds',
                    'cameraAngle',
                    'visualPrompt',
                    'narrationLine',
                  ],
                },
              },
            },
            required: ['title', 'summary', 'scenes'],
          },
        },
      });

      const rawText = response.text || '{}';
      const parsed = JSON.parse(rawText) as {
        title?: string;
        summary?: string;
        scenes?: Array<{
          sceneNumber?: number;
          durationSeconds?: number;
          cameraAngle?: string;
          visualPrompt?: string;
          narrationLine?: string;
        }>;
      };

      const rawScenes = Array.isArray(parsed.scenes) ? parsed.scenes.slice(0, 10) : [];
      if (rawScenes.length === 0) {
        res.status(502).json({ error: 'Storyboard planner returned no scenes. Please retry.' });
        return;
      }

      const normalized = rawScenes.map((s, idx) => ({
        sceneNumber: idx + 1,
        durationSeconds: clampDuration(s.durationSeconds, 3, 15, 5),
        cameraAngle: String(s.cameraAngle || 'Medium Shot').trim().slice(0, 120),
        visualPrompt: String(s.visualPrompt || cleanPrompt).trim().slice(0, 1200),
        narrationLine: String(s.narrationLine || '').trim().slice(0, 500),
      }));

      res.json({
        title: String(parsed.title || 'Untitled Video Project').trim(),
        summary: String(parsed.summary || '').trim(),
        scenes: normalized,
      });
    } catch (err) {
      const formatted = wrapStudioError(err, formatGeminiError);
      console.error('[VideoStudio] /plan-script error:', err instanceof Error ? err.message : err);
      res.status(formatted.status).json({ error: formatted.message });
    }
  });

  // 2. Conversational Aura Video Copilot Chat
  router.post('/copilot', async (req, res) => {
    try {
      const ai = getAiClient('v1beta');
      const {
        message,
        history,
        selectedScene,
        scenesCount,
        hasReferencePhotos,
        audioSummary,
      } = req.body as {
        message?: string;
        history?: Array<{ role: string; content: string }>;
        selectedScene?: {
          sceneNumber: number;
          durationSeconds: number;
          cameraAngle: string;
          visualPrompt: string;
          narrationLine: string;
          hasVideo?: boolean;
        } | null;
        scenesCount?: number;
        hasReferencePhotos?: boolean;
        audioSummary?: string;
      };

      const cleanMsg = String(message || '').trim().slice(0, 3000);
      if (!cleanMsg) {
        res.status(400).json({ error: 'Message cannot be empty.' });
        return;
      }

      const historyText = Array.isArray(history)
        ? history
            .slice(-6)
            .map((h) => `${h.role === 'user' ? 'User' : 'Copilot'}: ${String(h.content || '').slice(0, 300)}`)
            .join('\n')
        : '';

      const selectedInfo = selectedScene
        ? `Currently selected Scene #${selectedScene.sceneNumber}:
- Duration: ${selectedScene.durationSeconds}s
- Camera Angle: ${selectedScene.cameraAngle}
- Visual Prompt: ${selectedScene.visualPrompt}
- Narration/Lyric: ${selectedScene.narrationLine}
- Has Generated Video Clip: ${selectedScene.hasVideo ? 'Yes' : 'No'}`
        : 'No specific scene card is currently selected.';

      const response = await generateJsonWithFallback(ai, {
        contents: [
          {
            role: 'user',
            parts: [
              {
                text: `You are Aura Video Copilot, an intelligent directing assistant inside Video Studio.
Studio state:
- Current storyboard scenes count: ${Number(scenesCount) || 0}
- Reference Subject Photo Lock active: ${hasReferencePhotos ? 'Yes' : 'No'}
- Audio track: ${audioSummary || 'None'}
- ${selectedInfo}

Recent conversation:
${historyText || '(start of session)'}

Latest user message:
${cleanMsg}

Decide the right action:
1. "plan_storyboard": Use when the user gives a new topic, vlog idea, story, script, or song lyrics to turn into a multi-scene storyboard (or asks to build/create a new video project from scratch). Put the full creative brief into planPrompt.
2. "extend_clip": Use when the user asks to "continue this scene", "extend clip", "extend this video", "keep the action going", or similar continuation commands on a scene with video. Put the continuation direction into extendInstruction.
3. "edit_scene": Use when a scene is selected (or referenced) and the user asks to change its background, lighting, camera angle, outfit/style, narration, or duration. Fill sceneEdit with updated fields (keep unchanged fields clear/updated seamlessly) and set regenerateVideoInstruction if an existing video clip should also be updated via conversational video editing.
4. "reply_only": For questions, tips, or guidance without changing the storyboard yet.

Keep reply concise, friendly, and in the user's language (English/Hindi/Hinglish).`,
              },
            ],
          },
        ],
        config: {
          temperature: 0.4,
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              reply: { type: Type.STRING },
              action: {
                type: Type.STRING,
                enum: ['reply_only', 'plan_storyboard', 'edit_scene', 'extend_clip'],
              },
              planPrompt: { type: Type.STRING },
              extendInstruction: { type: Type.STRING },
              sceneEdit: {
                type: Type.OBJECT,
                properties: {
                  visualPrompt: { type: Type.STRING },
                  cameraAngle: { type: Type.STRING },
                  narrationLine: { type: Type.STRING },
                  durationSeconds: { type: Type.INTEGER },
                  regenerateVideoInstruction: { type: Type.STRING },
                },
              },
            },
            required: ['reply', 'action'],
          },
        },
      });

      const parsed = JSON.parse(response.text || '{}') as Record<string, unknown>;
      res.json({
        reply: String(parsed.reply || 'Done!'),
        action: parsed.action || 'reply_only',
        planPrompt: parsed.planPrompt ? String(parsed.planPrompt) : undefined,
        extendInstruction: parsed.extendInstruction ? String(parsed.extendInstruction) : undefined,
        sceneEdit: parsed.sceneEdit && typeof parsed.sceneEdit === 'object' ? parsed.sceneEdit : undefined,
      });
    } catch (err) {
      const formatted = wrapStudioError(err, formatGeminiError);
      console.error('[VideoStudio] /copilot error:', err instanceof Error ? err.message : err);
      res.status(formatted.status).json({ error: formatted.message });
    }
  });

  // 3. Step 1 of 2-Step Pipeline: Character-Consistent Keyframe Image Generation
  router.post('/generate-keyframe', async (req, res) => {
    try {
      const ai = getAiClient('v1beta');
      const {
        visualPrompt,
        cameraAngle,
        aspectRatio,
        quality,
        referencePhotos,
      } = req.body as {
        visualPrompt?: string;
        cameraAngle?: string;
        aspectRatio?: string;
        quality?: 'fast' | 'pro';
        referencePhotos?: RefPhotoInput[];
      };

      const cleanVisual = String(visualPrompt || '').trim().slice(0, 1800);
      if (!cleanVisual) {
        res.status(400).json({ error: 'Visual prompt is required to generate a keyframe.' });
        return;
      }

      const cleanAspect = sanitizeAspectRatio(aspectRatio);
      const refs = normalizeRefPhotos(referencePhotos, 4);
      const model = quality === 'pro' ? 'gemini-nano-banana-2.1' : 'gemini-3.1-flash-lite-image';

      const parts: Array<{ text?: string; inlineData?: { mimeType: string; data: string } }> = [];
      for (const ref of refs) {
        parts.push({
          inlineData: {
            mimeType: ref.mimeType,
            data: ref.base64Data,
          },
        });
      }

      const refInstruction =
        refs.length > 0
          ? `CRITICAL SUBJECT CONSISTENCY LOCK: The attached ${refs.length} reference photo(s) show the exact lead person/subject. Preserve their exact facial structure, eyes, nose, jawline, hairstyle, hair color, skin tone, and likeness in the generated cinematic film still. `
          : '';

      const angleInstruction = cameraAngle ? `Camera angle & framing: ${cameraAngle}. ` : '';

      parts.push({
        text: `${refInstruction}${angleInstruction}Generate a photorealistic, high-resolution cinematic video keyframe still.
Scene description: ${cleanVisual}
Aspect ratio: ${cleanAspect}. Natural film lighting, sharp subject focus, no overlaid text or watermarks.`,
      });

      const response = await ai.models.generateContent({
        model,
        contents: { parts },
        config: {
          imageConfig: {
            aspectRatio: cleanAspect,
          },
        },
      });

      const candidateParts = response.candidates?.[0]?.content?.parts || [];
      const imagePart = candidateParts.find((p) => p.inlineData?.data);
      if (!imagePart?.inlineData?.data) {
        res.status(502).json({
          error: 'Image model returned no visual keyframe. Try adjusting the scene prompt.',
        });
        return;
      }

      const mimeType = imagePart.inlineData.mimeType || 'image/png';
      res.json({
        keyframeDataUrl: `data:${mimeType};base64,${imagePart.inlineData.data}`,
        mimeType,
        modelUsed: model,
      });
    } catch (err) {
      const formatted = wrapStudioError(err, formatGeminiError);
      console.error('[VideoStudio] /generate-keyframe error:', err instanceof Error ? err.message : err);
      res.status(formatted.status).json({ error: formatted.message });
    }
  });

  // 4. Step 2 / Module 1: AI Video Generation & Conversational Editing (gemini-omni-1.2-flash via Interactions API)
  router.post('/generate-video', async (req, res) => {
    try {
      const ai = getAiClient('v1beta');
      const {
        prompt,
        cameraAngle,
        durationSeconds,
        aspectRatio,
        keyframeBase64,
        keyframeMimeType,
        referencePhotos,
        previousInteractionId,
        editInstruction,
      } = req.body as {
        prompt?: string;
        cameraAngle?: string;
        durationSeconds?: number;
        aspectRatio?: string;
        keyframeBase64?: string;
        keyframeMimeType?: string;
        referencePhotos?: RefPhotoInput[];
        previousInteractionId?: string;
        editInstruction?: string;
      };

      const cleanPrompt = String(prompt || '').trim().slice(0, 2000);
      const cleanEdit = String(editInstruction || '').trim().slice(0, 1200);
      if (!cleanPrompt && !cleanEdit) {
        res.status(400).json({ error: 'A video prompt or editing instruction is required.' });
        return;
      }

      const cleanAspect = sanitizeAspectRatio(aspectRatio);
      const dur = clampDuration(durationSeconds, 3, 15, 5);
      const refs = normalizeRefPhotos(referencePhotos, 4);

      const inputItems: Array<
        | { type: 'image'; mime_type: string; data: string }
        | { type: 'text'; text: string }
      > = [];

      const parsedKeyframe = keyframeBase64 ? stripDataUrlPrefix(keyframeBase64) : null;
      if (parsedKeyframe?.base64) {
        inputItems.push({
          type: 'image',
          mime_type: String(keyframeMimeType || parsedKeyframe.mimeType || 'image/png'),
          data: parsedKeyframe.base64,
        });
      }

      // Omni Flash accepts up to 6 reference images total
      const remainingSlots = Math.max(0, 6 - inputItems.length);
      for (const ref of refs.slice(0, remainingSlots)) {
        inputItems.push({
          type: 'image',
          mime_type: ref.mimeType,
          data: ref.base64Data,
        });
      }

      const anglePart = cameraAngle ? `Camera: ${cameraAngle}. ` : '';
      const subjectGuide =
        refs.length > 0
          ? 'Maintain strict facial and hairstyle likeness to the reference subject image(s). '
          : '';
      const keyframeGuide = parsedKeyframe?.base64
        ? 'Animate smoothly from the first attached starting keyframe image with realistic motion and natural physics. '
        : '';

      const fullTextPrompt = `${keyframeGuide}${subjectGuide}${anglePart}${cleanEdit || cleanPrompt}`.trim();

      let interaction;
      if (previousInteractionId && cleanEdit) {
        try {
          interaction = await ai.interactions.create(
            {
              model: 'gemini-omni-1.2-flash',
              previous_interaction_id: previousInteractionId,
              input:
                refs.length > 0
                  ? [
                      ...refs.slice(0, 3).map((r) => ({
                        type: 'image' as const,
                        mime_type: r.mimeType,
                        data: r.base64Data,
                      })),
                      { type: 'text' as const, text: cleanEdit },
                    ]
                  : cleanEdit,
              background: false,
              store: true,
              stream: false,
              response_format: {
                type: 'video',
                aspect_ratio: cleanAspect,
                duration: `${dur}s`,
                resolution: '720p',
              },
            },
            { timeout: 300000 },
          );
        } catch (prevErr) {
          console.warn(
            '[VideoStudio] Multi-turn edit fallback to fresh generation:',
            prevErr instanceof Error ? prevErr.message : prevErr,
          );
          interaction = await ai.interactions.create(
            {
              model: 'gemini-omni-1.2-flash',
              input:
                inputItems.length > 0
                  ? [...inputItems, { type: 'text', text: `${cleanPrompt}. Apply edit: ${cleanEdit}` }]
                  : `${cleanPrompt}. Apply edit: ${cleanEdit}`,
              background: false,
              store: true,
              stream: false,
              response_format: {
                type: 'video',
                aspect_ratio: cleanAspect,
                duration: `${dur}s`,
                resolution: '720p',
              },
            },
            { timeout: 300000 },
          );
        }
      } else {
        interaction = await ai.interactions.create(
          {
            model: 'gemini-omni-1.2-flash',
            input:
              inputItems.length > 0
                ? [...inputItems, { type: 'text', text: fullTextPrompt }]
                : fullTextPrompt,
            background: false,
            store: true,
            stream: false,
            response_format: {
              type: 'video',
              aspect_ratio: cleanAspect,
              duration: `${dur}s`,
              resolution: '720p',
            },
          },
          { timeout: 300000 },
        );
      }

      const resolved = await resolveVideoPartToDataUrl(interaction.output_video);
      if (!resolved) {
        res.status(502).json({
          error: 'Video model completed without returning video media. Please try again.',
        });
        return;
      }

      res.json({
        videoDataUrl: resolved.videoDataUrl,
        mimeType: resolved.mimeType,
        interactionId: interaction.id || null,
        durationSeconds: dur,
      });
    } catch (err) {
      const formatted = wrapStudioError(err, formatGeminiError);
      console.error('[VideoStudio] /generate-video error:', err instanceof Error ? err.message : err);
      res.status(formatted.status).json({ error: formatted.message });
    }
  });

  // 5. Module 1: Extend Clip (seamless scene continuation using final frame / previous_interaction_id)
  router.post('/extend-video', async (req, res) => {
    try {
      const ai = getAiClient('v1beta');
      const {
        previousInteractionId,
        lastFrameBase64,
        lastFrameMimeType,
        referencePhotos,
        prompt,
        cameraAngle,
        aspectRatio,
        durationSeconds,
      } = req.body as {
        previousInteractionId?: string;
        lastFrameBase64?: string;
        lastFrameMimeType?: string;
        referencePhotos?: RefPhotoInput[];
        prompt?: string;
        cameraAngle?: string;
        aspectRatio?: string;
        durationSeconds?: number;
      };

      const cleanAspect = sanitizeAspectRatio(aspectRatio);
      // Extension length supported by Omni Flash is 3s..10s
      const dur = clampDuration(durationSeconds, 3, 10, 5);
      const refs = normalizeRefPhotos(referencePhotos, 4);
      const cleanPrompt = String(prompt || '').trim().slice(0, 1600);
      const continuationText = cleanPrompt
        ? `Continue the scene seamlessly from the exact ending frame without cutting or resetting the subject or lighting. ${
            cameraAngle ? `Camera: ${cameraAngle}. ` : ''
          }${cleanPrompt}`
        : `Continue the scene seamlessly from the exact ending frame with natural forward motion and consistent lighting.${
            cameraAngle ? ` Camera: ${cameraAngle}.` : ''
          }`;

      const parsedLastFrame = lastFrameBase64 ? stripDataUrlPrefix(lastFrameBase64) : null;
      const frameInput: Array<{ type: 'image'; mime_type: string; data: string }> = [];
      if (parsedLastFrame?.base64) {
        frameInput.push({
          type: 'image',
          mime_type: String(lastFrameMimeType || parsedLastFrame.mimeType || 'image/jpeg'),
          data: parsedLastFrame.base64,
        });
      }
      for (const ref of refs.slice(0, Math.max(0, 6 - frameInput.length))) {
        frameInput.push({
          type: 'image',
          mime_type: ref.mimeType,
          data: ref.base64Data,
        });
      }

      if (!previousInteractionId && frameInput.length === 0) {
        res.status(400).json({
          error: 'Either an active video interaction ID or the clip final frame is required to extend.',
        });
        return;
      }

      let interaction;
      if (previousInteractionId) {
        try {
          interaction = await ai.interactions.create(
            {
              model: 'gemini-omni-1.2-flash',
              previous_interaction_id: previousInteractionId,
              input:
                refs.length > 0
                  ? [
                      ...refs.slice(0, 3).map((r) => ({
                        type: 'image' as const,
                        mime_type: r.mimeType,
                        data: r.base64Data,
                      })),
                      { type: 'text' as const, text: continuationText },
                    ]
                  : continuationText,
              background: false,
              store: true,
              stream: false,
              response_format: {
                type: 'video',
                aspect_ratio: cleanAspect,
                duration: `${dur}s`,
                resolution: '720p',
              },
            },
            { timeout: 300000 },
          );
        } catch (err) {
          if (frameInput.length === 0) throw err;
          console.warn(
            '[VideoStudio] previous_interaction_id extension failed, falling back to final-frame continuity:',
            err instanceof Error ? err.message : err,
          );
          interaction = await ai.interactions.create(
            {
              model: 'gemini-omni-1.2-flash',
              input: [
                ...frameInput,
                {
                  type: 'text',
                  text: `Use the first attached image as the exact starting frame (extracted final frame of previous clip). ${continuationText}`,
                },
              ],
              background: false,
              store: true,
              stream: false,
              response_format: {
                type: 'video',
                aspect_ratio: cleanAspect,
                duration: `${dur}s`,
                resolution: '720p',
              },
            },
            { timeout: 300000 },
          );
        }
      } else {
        interaction = await ai.interactions.create(
          {
            model: 'gemini-omni-1.2-flash',
            input: [
              ...frameInput,
              {
                type: 'text',
                text: `Use the first attached image as the exact starting frame (extracted final frame of previous clip). ${continuationText}`,
              },
            ],
            background: false,
            store: true,
            stream: false,
            response_format: {
              type: 'video',
              aspect_ratio: cleanAspect,
              duration: `${dur}s`,
              resolution: '720p',
            },
          },
          { timeout: 300000 },
        );
      }

      const resolved = await resolveVideoPartToDataUrl(interaction.output_video);
      if (!resolved) {
        res.status(502).json({ error: 'Video extension returned no video output.' });
        return;
      }

      res.json({
        videoDataUrl: resolved.videoDataUrl,
        mimeType: resolved.mimeType,
        interactionId: interaction.id || null,
        durationSeconds: dur,
      });
    } catch (err) {
      const formatted = wrapStudioError(err, formatGeminiError);
      console.error('[VideoStudio] /extend-video error:', err instanceof Error ? err.message : err);
      res.status(formatted.status).json({ error: formatted.message });
    }
  });

  // 6. Module 3: AI Voiceover Narration (Gemini TTS)
  router.post('/tts', async (req, res) => {
    try {
      const ai = getAiClient('v1alpha');
      const { text, voiceName = 'Zephyr', language = 'English', style } = req.body as {
        text?: string;
        voiceName?: string;
        language?: string;
        style?: string;
      };

      const cleanText = String(text || '').trim().slice(0, 3000);
      if (!cleanText) {
        res.status(400).json({ error: 'Narration line is empty.' });
        return;
      }

      const allowed = new Set(['Kore', 'Zephyr', 'Puck', 'Charon', 'Fenrir']);
      const selectedVoice = allowed.has(String(voiceName)) ? String(voiceName) : 'Zephyr';
      const resolvedStyle =
        String(style || '').trim().slice(0, 200) ||
        `Warm, expressive cinematic video narrator speaking naturally in ${String(language || 'English').slice(0, 40)}`;

      const models = ['gemini-3.8-flash-lite-tts', 'gemini-3.8-flash-tts'];
      let lastError: unknown = null;
      for (const model of models) {
        try {
          const response = await ai.models.generateContent({
            model,
            contents: [
              {
                role: 'user',
                parts: [
                  {
                    text: cleanText,
                    speechMetadata: { style: resolvedStyle },
                  } as unknown as { text: string },
                ],
              },
            ],
            config: {
              responseModalities: ['AUDIO'],
              speechConfig: {
                voiceConfig: {
                  prebuiltVoiceConfig: { voiceName: selectedVoice },
                },
              },
            },
          });

          const audioPart = response.candidates?.[0]?.content?.parts?.find(
            (p) => p.inlineData?.data,
          );
          if (audioPart?.inlineData?.data) {
            const mimeType = audioPart.inlineData.mimeType || 'audio/wav';
            res.json({
              audioDataUrl: `data:${mimeType};base64,${audioPart.inlineData.data}`,
              mimeType,
              voiceName: selectedVoice,
            });
            return;
          }
        } catch (err) {
          lastError = err;
        }
      }

      if (lastError) throw lastError;
      res.status(503).json({ error: 'Voiceover service returned empty audio. Please retry.' });
    } catch (err) {
      const formatted = formatGeminiError(err);
      console.error('[VideoStudio] /tts error:', err instanceof Error ? err.message : err);
      res.status(formatted.status).json({ error: formatted.message });
    }
  });

  // 7. Module 3: AI Background Music Generation (Lyria)
  router.post('/music', async (req, res) => {
    try {
      const ai = getAiClient('v1beta');
      const { prompt, mode = 'clip', referenceImage } = req.body as {
        prompt?: string;
        mode?: 'clip' | 'pro';
        referenceImage?: RefPhotoInput;
      };

      const cleanPrompt = String(prompt || '').trim().slice(0, 1200);
      if (!cleanPrompt) {
        res.status(400).json({ error: 'Please describe the background music mood or genre.' });
        return;
      }

      const model = mode === 'pro' ? 'lyria-3-pro-preview' : 'lyria-3-clip-preview';
      const parsedImg = referenceImage?.base64Data
        ? stripDataUrlPrefix(referenceImage.base64Data)
        : null;

      const contents = parsedImg?.base64
        ? {
            parts: [
              { text: cleanPrompt },
              {
                inlineData: {
                  data: parsedImg.base64,
                  mimeType: String(referenceImage?.mimeType || parsedImg.mimeType || 'image/jpeg'),
                },
              },
            ],
          }
        : cleanPrompt;

      const stream = await ai.models.generateContentStream({
        model,
        contents,
      });

      let audioBase64 = '';
      let mimeType = 'audio/mpeg';
      let lyricsText = '';

      for await (const chunk of stream) {
        const parts = chunk.candidates?.[0]?.content?.parts;
        if (!parts) continue;
        for (const part of parts) {
          if (part.inlineData?.data) {
            if (!audioBase64 && part.inlineData.mimeType) {
              mimeType = part.inlineData.mimeType;
            }
            audioBase64 += part.inlineData.data;
          }
          if (part.text) {
            lyricsText += part.text;
          }
        }
      }

      if (!audioBase64) {
        res.status(502).json({ error: 'Music generator returned no audio stream. Please try again.' });
        return;
      }

      res.json({
        audioDataUrl: `data:${mimeType};base64,${audioBase64}`,
        mimeType,
        lyricsText: lyricsText.trim() || undefined,
      });
    } catch (err) {
      const formatted = wrapStudioError(err, formatGeminiError);
      console.error('[VideoStudio] /music error:', err instanceof Error ? err.message : err);
      res.status(formatted.status).json({ error: formatted.message });
    }
  });

  return router;
}
