import * as faceapi from '@vladmandic/face-api';
import {
  MIN_FACE_BOX_WIDTH_PX,
  MIN_FACE_DETECTION_SCORE,
} from './faceMetrics';

let modelsLoadPromise: Promise<void> | null = null;
let modelsLoaded = false;

function isSoftwareOrMissingWebgl(): boolean {
  try {
    const c = document.createElement('canvas');
    const gl = c.getContext('webgl2') || c.getContext('webgl');
    if (!gl) return true;
    const baseRenderer = String(gl.getParameter(gl.RENDERER) || '');
    if (/swiftshader|llvmpipe|software/i.test(baseRenderer)) return true;
    const dbg = gl.getExtension('WEBGL_debug_renderer_info');
    if (!dbg) return false;
    const renderer = String(gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) || '');
    return /swiftshader|llvmpipe|software/i.test(renderer);
  } catch {
    return true;
  }
}

export async function loadFaceRecognitionModels(): Promise<void> {
  if (modelsLoaded) return;
  if (!modelsLoadPromise) {
    modelsLoadPromise = (async () => {
      const tf = (faceapi as unknown as {
        tf?: {
          setBackend?: (name: string) => Promise<boolean>;
          ready?: () => Promise<void>;
        };
      }).tf;

      if (tf?.setBackend && isSoftwareOrMissingWebgl()) {
        await tf.setBackend('cpu').catch(() => false);
      }
      if (tf?.ready) {
        await tf.ready().catch(() => {});
      }

      const modelUri = '/face-models';
      await Promise.all([
        faceapi.nets.tinyFaceDetector.loadFromUri(modelUri),
        faceapi.nets.faceLandmark68Net.loadFromUri(modelUri),
        faceapi.nets.faceRecognitionNet.loadFromUri(modelUri),
      ]);
      modelsLoaded = true;
    })().catch((err) => {
      modelsLoadPromise = null;
      throw err;
    });
  }
  await modelsLoadPromise;
}

async function sourceToNormalizedCanvas(
  source: Blob | HTMLCanvasElement | HTMLVideoElement | HTMLImageElement,
): Promise<HTMLCanvasElement> {
  const maxDim = 512;
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) {
    throw new Error('Unable to create image processing canvas.');
  }

  if (source instanceof Blob) {
    if (typeof createImageBitmap === 'function') {
      const bitmap = await createImageBitmap(source);
      try {
        const scale = Math.min(1, maxDim / Math.max(bitmap.width, bitmap.height));
        canvas.width = Math.max(1, Math.round(bitmap.width * scale));
        canvas.height = Math.max(1, Math.round(bitmap.height * scale));
        ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
        return canvas;
      } finally {
        bitmap.close();
      }
    }

    const url = URL.createObjectURL(source);
    try {
      const img = await new Promise<HTMLImageElement>((resolve, reject) => {
        const el = new Image();
        el.onload = () => resolve(el);
        el.onerror = () => reject(new Error('Could not decode selected image file.'));
        el.src = url;
      });
      const scale = Math.min(1, maxDim / Math.max(img.naturalWidth, img.naturalHeight));
      canvas.width = Math.max(1, Math.round(img.naturalWidth * scale));
      canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      return canvas;
    } finally {
      URL.revokeObjectURL(url);
    }
  }

  if (source instanceof HTMLVideoElement) {
    const w = source.videoWidth || 640;
    const h = source.videoHeight || 480;
    const scale = Math.min(1, maxDim / Math.max(w, h));
    canvas.width = Math.max(1, Math.round(w * scale));
    canvas.height = Math.max(1, Math.round(h * scale));
    ctx.drawImage(source, 0, 0, canvas.width, canvas.height);
    return canvas;
  }

  if (source instanceof HTMLImageElement) {
    const w = source.naturalWidth || source.width;
    const h = source.naturalHeight || source.height;
    const scale = Math.min(1, maxDim / Math.max(w, h));
    canvas.width = Math.max(1, Math.round(w * scale));
    canvas.height = Math.max(1, Math.round(h * scale));
    ctx.drawImage(source, 0, 0, canvas.width, canvas.height);
    return canvas;
  }

  const scale = Math.min(1, maxDim / Math.max(source.width, source.height));
  canvas.width = Math.max(1, Math.round(source.width * scale));
  canvas.height = Math.max(1, Math.round(source.height * scale));
  ctx.drawImage(source, 0, 0, canvas.width, canvas.height);
  return canvas;
}

export type FaceExtractionResult =
  | {
      ok: true;
      descriptor: number[];
      detectionScore: number;
      previewDataUrl: string;
    }
  | {
      ok: false;
      reason: 'no_face' | 'multiple_faces' | 'low_quality' | 'error';
      message: string;
    };

/**
 * Intentionally detects a single face and computes a 128-D geometric biometric embedding.
 * Strictly avoids loading or inferring age, gender, emotion, health, or personal traits.
 */
export async function extractFaceBiometricTemplate(
  source: Blob | HTMLCanvasElement | HTMLVideoElement | HTMLImageElement,
): Promise<FaceExtractionResult> {
  try {
    await loadFaceRecognitionModels();
    const canvas = await sourceToNormalizedCanvas(source);

    const detections = await faceapi
      .detectAllFaces(
        canvas,
        new faceapi.TinyFaceDetectorOptions({
          inputSize: 416,
          scoreThreshold: 0.45,
        }),
      )
      .withFaceLandmarks()
      .withFaceDescriptors();

    if (!detections || detections.length === 0) {
      return {
        ok: false,
        reason: 'no_face',
        message:
          'No face was detected in this image. Ensure your face is centered and clearly visible, then try again.',
      };
    }

    if (detections.length > 1) {
      return {
        ok: false,
        reason: 'multiple_faces',
        message:
          'Multiple faces were detected. For security, please provide an image with only your face visible.',
      };
    }

    const single = detections[0];
    const score = single.detection.score;
    const boxWidth = single.detection.box.width;

    if (score < MIN_FACE_DETECTION_SCORE || boxWidth < MIN_FACE_BOX_WIDTH_PX) {
      return {
        ok: false,
        reason: 'low_quality',
        message:
          'Face detection confidence or resolution was too low. Move closer in clearer lighting and try again.',
      };
    }

    return {
      ok: true,
      descriptor: Array.from(single.descriptor),
      detectionScore: score,
      previewDataUrl: canvas.toDataURL('image/jpeg', 0.85),
    };
  } catch (err) {
    console.error('[OwnerRecognition] Face detection/embedding failed:', err instanceof Error ? err.message : err);
    return {
      ok: false,
      reason: 'error',
      message: 'Unable to process the selected image for face detection. Please try another photo or camera capture.',
    };
  }
}
