import type { ChatAttachment } from '../types/assistant';
import { classifyAttachment } from './assistantLogic';

function readAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error(`Could not read "${file.name}".`));
    reader.readAsDataURL(file);
  });
}

function readAsText(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error(`Could not read "${file.name}".`));
    reader.readAsText(file);
  });
}

function normalizeImageMime(mime: string): string {
  const lower = (mime || '').toLowerCase().trim();
  if (!lower || lower === 'image/jpg' || lower === 'image/pjpeg') return 'image/jpeg';
  return lower;
}

async function normalizeImageToJpeg(file: File): Promise<{ dataUrl: string; base64Data: string }> {
  const MAX_DIM = 1600;
  let bitmap: ImageBitmap | null = null;

  try {
    if (typeof createImageBitmap === 'function') {
      bitmap = await createImageBitmap(file);
      const scale = Math.min(1, MAX_DIM / Math.max(bitmap.width || 1, bitmap.height || 1));
      const width = Math.max(1, Math.round(bitmap.width * scale));
      const height = Math.max(1, Math.round(bitmap.height * scale));
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d');
      if (ctx) {
        ctx.fillStyle = '#FFFFFF';
        ctx.fillRect(0, 0, width, height);
        ctx.drawImage(bitmap, 0, 0, width, height);
        const dataUrl = canvas.toDataURL('image/jpeg', 0.88);
        const commaIdx = dataUrl.indexOf(',');
        const base64Data = commaIdx >= 0 ? dataUrl.slice(commaIdx + 1) : dataUrl;
        if (base64Data) {
          return { dataUrl, base64Data };
        }
      }
    }
  } catch {
    // Fall through to HTMLImageElement fallback
  } finally {
    bitmap?.close?.();
  }

  return new Promise((resolve, reject) => {
    const objectUrl = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      try {
        const scale = Math.min(1, MAX_DIM / Math.max(img.naturalWidth || 1, img.naturalHeight || 1));
        const width = Math.max(1, Math.round((img.naturalWidth || 1) * scale));
        const height = Math.max(1, Math.round((img.naturalHeight || 1) * scale));
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          reject(new Error(`Could not process "${file.name}".`));
          return;
        }
        ctx.fillStyle = '#FFFFFF';
        ctx.fillRect(0, 0, width, height);
        ctx.drawImage(img, 0, 0, width, height);
        const dataUrl = canvas.toDataURL('image/jpeg', 0.88);
        const commaIdx = dataUrl.indexOf(',');
        const base64Data = commaIdx >= 0 ? dataUrl.slice(commaIdx + 1) : dataUrl;
        if (!base64Data) {
          reject(new Error(`Could not read "${file.name}".`));
          return;
        }
        resolve({ dataUrl, base64Data });
      } catch {
        reject(new Error(`Could not process "${file.name}".`));
      } finally {
        URL.revokeObjectURL(objectUrl);
      }
    };
    img.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      reject(new Error(`Unsupported or unreadable image "${file.name}". Please choose a JPG or PNG photo.`));
    };
    img.src = objectUrl;
  });
}

export async function processFileToAttachment(file: File): Promise<ChatAttachment> {
  const check = classifyAttachment(file.name, file.type, file.size);
  if (!check.ok) {
    throw new Error(check.error);
  }

  if (check.kind === 'image') {
    if (typeof document !== 'undefined') {
      const normalized = await normalizeImageToJpeg(file);
      return {
        id: `att_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
        name: file.name,
        mimeType: 'image/jpeg',
        size: file.size,
        kind: 'image',
        base64Data: normalized.base64Data,
        previewUrl: normalized.dataUrl,
      };
    }
    const dataUrl = await readAsDataUrl(file);
    const commaIdx = dataUrl.indexOf(',');
    const base64Data = commaIdx >= 0 ? dataUrl.slice(commaIdx + 1) : dataUrl;
    return {
      id: `att_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
      name: file.name,
      mimeType: normalizeImageMime(check.normalizedMime),
      size: file.size,
      kind: 'image',
      base64Data,
      previewUrl: dataUrl,
    };
  }

  const dataUrl = await readAsDataUrl(file);
  const commaIdx = dataUrl.indexOf(',');
  const base64Data = commaIdx >= 0 ? dataUrl.slice(commaIdx + 1) : dataUrl;

  let textPreview: string | undefined;
  if (
    check.kind === 'document' &&
    (check.normalizedMime.startsWith('text/') ||
      check.normalizedMime === 'application/json')
  ) {
    try {
      const text = await readAsText(file);
      textPreview = text.slice(0, 12000);
    } catch {
      textPreview = undefined;
    }
  }

  return {
    id: `att_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
    name: file.name,
    mimeType: check.normalizedMime,
    size: file.size,
    kind: check.kind,
    base64Data,
    textPreview,
  };
}
