export function downsampleTo16kHz(
  samples: Float32Array,
  sourceSampleRate: number,
): Float32Array {
  if (!Number.isFinite(sourceSampleRate) || sourceSampleRate <= 0 || sourceSampleRate === 16000) {
    return samples;
  }
  if (sourceSampleRate < 16000) {
    return samples;
  }
  const ratio = sourceSampleRate / 16000;
  const targetLength = Math.max(1, Math.floor(samples.length / ratio));
  const result = new Float32Array(targetLength);
  for (let i = 0; i < targetLength; i++) {
    const start = Math.floor(i * ratio);
    const end = Math.min(samples.length, Math.floor((i + 1) * ratio));
    let sum = 0;
    let count = 0;
    for (let j = start; j < end; j++) {
      sum += samples[j];
      count++;
    }
    result[i] = count > 0 ? sum / count : samples[Math.min(samples.length - 1, start)];
  }
  return result;
}

export function float32ToPcm16Base64(samples: Float32Array): string {
  const buffer = new ArrayBuffer(samples.length * 2);
  const view = new DataView(buffer);
  for (let i = 0; i < samples.length; i++) {
    const s = Math.max(-1, Math.min(1, samples[i]));
    view.setInt16(i * 2, s < 0 ? s * 0x8000 : s * 0x7fff, true);
  }
  const bytes = new Uint8Array(buffer);
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...slice);
  }
  return btoa(binary);
}

export function base64Pcm24ToAudioBuffer(
  ctx: AudioContext,
  base64: string,
): AudioBuffer {
  const binary = atob(base64);
  const len = binary.length;
  const bytes = new Uint8Array(len);
  for (let i = 0; i < len; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  const sampleCount = Math.floor(bytes.byteLength / 2);
  const float32 = new Float32Array(sampleCount);
  const view = new DataView(bytes.buffer);
  for (let i = 0; i < sampleCount; i++) {
    float32[i] = view.getInt16(i * 2, true) / 32768;
  }
  const audioBuffer = ctx.createBuffer(1, sampleCount, 24000);
  audioBuffer.getChannelData(0).set(float32);
  return audioBuffer;
}

export function readAnalyserAmplitude(
  analyser: AnalyserNode | null,
  buffer: Uint8Array<ArrayBuffer>,
): number {
  if (!analyser) return 0;
  analyser.getByteTimeDomainData(buffer);
  let sumSquares = 0;
  for (let i = 0; i < buffer.length; i++) {
    const normalized = (buffer[i] - 128) / 128;
    sumSquares += normalized * normalized;
  }
  const rms = Math.sqrt(sumSquares / buffer.length);
  return Math.min(1, rms * 3.2);
}

export function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      const comma = result.indexOf(',');
      resolve(comma >= 0 ? result.slice(comma + 1) : result);
    };
    reader.onerror = () => reject(new Error('Failed to read audio recording.'));
    reader.readAsDataURL(blob);
  });
}

export function stripMarkdownForSpeech(text: string): string {
  return String(text ?? '')
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/[`*_#>]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function isBrowserSpeechAvailable(): boolean {
  return (
    typeof window !== 'undefined' &&
    'speechSynthesis' in window &&
    typeof SpeechSynthesisUtterance !== 'undefined'
  );
}

export function stopBrowserSpeech(): void {
  if (!isBrowserSpeechAvailable()) return;
  try {
    window.speechSynthesis.cancel();
  } catch {
    // Ignore browser speech cancel failures
  }
}

export interface BrowserSpeechOptions {
  rate?: number;
  pitch?: number;
  lang?: string;
  onStart?: () => void;
  onWord?: () => void;
  onEnd?: () => void;
  onError?: (err: Error) => void;
}

/**
 * Plays spoken audio via the browser's built-in Web Speech API (SpeechSynthesis).
 * Used cleanly as a real device-speech fallback if cloud TTS hits rate/quota limits.
 */
export function speakWithBrowserSpeech(
  text: string,
  options: BrowserSpeechOptions = {},
): boolean {
  if (!isBrowserSpeechAvailable()) return false;
  const clean = stripMarkdownForSpeech(text);
  if (!clean) return false;

  try {
    window.speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(clean);
    utterance.rate = Math.max(0.5, Math.min(2.0, options.rate ?? 1.0));
    utterance.pitch = Math.max(0.5, Math.min(1.5, options.pitch ?? 1.0));
    if (options.lang) {
      utterance.lang = options.lang;
    }

    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      options.onEnd?.();
    };

    utterance.onstart = () => options.onStart?.();
    utterance.onboundary = () => options.onWord?.();
    utterance.onend = finish;
    utterance.onerror = (ev) => {
      if (settled) return;
      settled = true;
      // 'canceled' / 'interrupted' happens normally when user taps Stop or starts a new message
      if (ev.error === 'canceled' || ev.error === 'interrupted') {
        options.onEnd?.();
      } else {
        options.onError?.(new Error(`Browser speech error: ${ev.error}`));
      }
    };

    window.speechSynthesis.speak(utterance);
    return true;
  } catch (err) {
    options.onError?.(
      err instanceof Error ? err : new Error('Unable to start browser speech playback.'),
    );
    return false;
  }
}

let cloudTtsCooldownUntil = 0;

export function isCloudTtsInCooldown(now = Date.now()): boolean {
  return now < cloudTtsCooldownUntil;
}

export function setCloudTtsCooldownSeconds(seconds: number, now = Date.now()): void {
  const clamped = Math.max(5, Math.min(300, Number.isFinite(seconds) ? seconds : 30));
  cloudTtsCooldownUntil = Math.max(cloudTtsCooldownUntil, now + clamped * 1000);
}

export function isBrowserSpeechRecognitionAvailable(): boolean {
  if (typeof window === 'undefined') return false;
  const win = window as unknown as {
    SpeechRecognition?: unknown;
    webkitSpeechRecognition?: unknown;
  };
  return Boolean(win.SpeechRecognition || win.webkitSpeechRecognition);
}

export interface BrowserSpeechRecognitionInstance {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  onresult: ((event: unknown) => void) | null;
  onerror: ((event: unknown) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
}

export function createBrowserSpeechRecognition(lang = 'hi-IN'): BrowserSpeechRecognitionInstance | null {
  if (!isBrowserSpeechRecognitionAvailable()) return null;
  try {
    const win = window as unknown as {
      SpeechRecognition?: new () => BrowserSpeechRecognitionInstance;
      webkitSpeechRecognition?: new () => BrowserSpeechRecognitionInstance;
    };
    const Ctor = win.SpeechRecognition || win.webkitSpeechRecognition;
    if (!Ctor) return null;
    const recognition = new Ctor();
    recognition.continuous = true;
    recognition.interimResults = true;
    recognition.lang = lang;
    return recognition;
  } catch {
    return null;
  }
}

