import { detectBeatsFromChannelData } from './studioLogic';

export async function extractFinalFrameFromVideo(
  videoUrl: string,
): Promise<{ base64Data: string; mimeType: string; dataUrl: string }> {
  return new Promise((resolve, reject) => {
    const video = document.createElement('video');
    video.crossOrigin = 'anonymous';
    video.preload = 'auto';
    video.muted = true;
    video.playsInline = true;

    let settled = false;
    const cleanup = () => {
      video.pause();
      video.removeAttribute('src');
      video.load();
    };

    const fail = (msg: string) => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(new Error(msg));
    };

    video.onerror = () => fail('Unable to decode video clip for final-frame extraction.');

    video.onloadedmetadata = () => {
      const targetTime = Number.isFinite(video.duration) && video.duration > 0.15
        ? Math.max(0, video.duration - 0.08)
        : 0;
      try {
        video.currentTime = targetTime;
      } catch {
        fail('Unable to seek to final frame of clip.');
      }
    };

    video.onseeked = () => {
      if (settled) return;
      settled = true;
      try {
        const width = video.videoWidth || 1280;
        const height = video.videoHeight || 720;
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          throw new Error('2D canvas unavailable for frame extraction.');
        }
        ctx.drawImage(video, 0, 0, width, height);
        const dataUrl = canvas.toDataURL('image/jpeg', 0.9);
        const base64Data = dataUrl.split(',')[1] || '';
        cleanup();
        resolve({ base64Data, mimeType: 'image/jpeg', dataUrl });
      } catch (err) {
        cleanup();
        reject(err instanceof Error ? err : new Error('Failed to capture final frame.'));
      }
    };

    video.src = videoUrl;
  });
}

export async function analyzeAudioBeats(
  audioBufferOrUrl: ArrayBuffer | string,
): Promise<{ durationSeconds: number; bpm: number | null; beatTimestamps: number[] }> {
  const arrayBuffer =
    typeof audioBufferOrUrl === 'string'
      ? await (await fetch(audioBufferOrUrl)).arrayBuffer()
      : audioBufferOrUrl;

  const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
  const ctx = new AudioCtx();
  try {
    const decoded = await ctx.decodeAudioData(arrayBuffer.slice(0));
    const channelData = decoded.getChannelData(0);
    const { bpm, beatTimestamps } = detectBeatsFromChannelData(channelData, decoded.sampleRate);
    return {
      durationSeconds: Number(decoded.duration.toFixed(2)),
      bpm,
      beatTimestamps,
    };
  } finally {
    await ctx.close().catch(() => {});
  }
}

export async function renderSubtitleOverlayPng(
  text: string,
  width: number,
  height: number,
): Promise<Uint8Array> {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    return new Uint8Array();
  }

  ctx.clearRect(0, 0, width, height);
  const cleanText = text.trim();
  if (!cleanText) {
    const emptyBlob = await new Promise<Blob | null>((res) => canvas.toBlob(res, 'image/png'));
    return emptyBlob ? new Uint8Array(await emptyBlob.arrayBuffer()) : new Uint8Array();
  }

  const fontSize = width < height ? Math.round(width * 0.044) : Math.round(height * 0.042);
  ctx.font = `600 ${fontSize}px system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';

  const maxLineWidth = width * 0.82;
  const words = cleanText.split(/\s+/);
  const lines: string[] = [];
  let current = '';

  for (const w of words) {
    const candidate = current ? `${current} ${w}` : w;
    if (ctx.measureText(candidate).width <= maxLineWidth || !current) {
      current = candidate;
    } else {
      lines.push(current);
      current = w;
    }
  }
  if (current) lines.push(current);

  const visibleLines = lines.slice(-3);
  const lineHeight = fontSize * 1.32;
  const boxHeight = visibleLines.length * lineHeight + fontSize * 0.85;
  const widestLine = visibleLines.reduce(
    (max, l) => Math.max(max, ctx.measureText(l).width),
    0,
  );
  const boxWidth = Math.min(width * 0.9, widestLine + fontSize * 1.6);
  const boxX = (width - boxWidth) / 2;
  const bottomMargin = width < height ? height * 0.14 : height * 0.08;
  const boxY = height - bottomMargin - boxHeight;

  ctx.fillStyle = 'rgba(9, 12, 18, 0.78)';
  const radius = Math.round(fontSize * 0.45);
  ctx.beginPath();
  ctx.roundRect(boxX, boxY, boxWidth, boxHeight, radius);
  ctx.fill();

  ctx.lineWidth = 1.5;
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.16)';
  ctx.stroke();

  ctx.fillStyle = '#F8FAFC';
  visibleLines.forEach((line, idx) => {
    const y = boxY + fontSize * 0.45 + (idx + 0.5) * lineHeight;
    ctx.fillText(line, width / 2, y);
  });

  const blob = await new Promise<Blob | null>((res) => canvas.toBlob(res, 'image/png'));
  if (!blob) return new Uint8Array();
  return new Uint8Array(await blob.arrayBuffer());
}
