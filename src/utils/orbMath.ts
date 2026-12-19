import type { OrbState } from '../types/assistant';

export interface OrbStateWeights {
  idle: number;
  listening: number;
  userSpeaking: number;
  thinking: number;
  aiSpeaking: number;
}

export interface AudioEnvelopeState {
  fast: number;
  slow: number;
}

export type RgbTuple = [number, number, number];

export const INITIAL_ORB_WEIGHTS: OrbStateWeights = {
  idle: 1,
  listening: 0,
  userSpeaking: 0,
  thinking: 0,
  aiSpeaking: 0,
};

function expSmoothingFactor(rate: number, dt: number): number {
  const clampedDt = Math.max(0, Math.min(0.1, dt));
  return 1 - Math.exp(-rate * clampedDt);
}

/**
 * Smoothly blends state weights toward the target OrbState so visual styles,
 * speeds, and colors never snap abruptly between IDLE, LISTENING,
 * USER SPEAKING, THINKING, and AI SPEAKING.
 */
export function stepStateWeights(
  current: OrbStateWeights,
  target: OrbState,
  dt: number,
): OrbStateWeights {
  const targetWeights: OrbStateWeights = {
    idle: target === 'idle' ? 1 : 0,
    listening: target === 'listening' ? 1 : 0,
    userSpeaking: target === 'user-speaking' ? 1 : 0,
    thinking: target === 'thinking' ? 1 : 0,
    aiSpeaking: target === 'ai-speaking' ? 1 : 0,
  };

  // Smooth attack into active speech/thinking, gentler release back to idle/listening
  const attackAlpha = expSmoothingFactor(5.5, dt);
  const releaseAlpha = expSmoothingFactor(3.4, dt);

  const next: OrbStateWeights = {
    idle:
      current.idle +
      (targetWeights.idle - current.idle) * (targetWeights.idle > current.idle ? releaseAlpha : attackAlpha),
    listening:
      current.listening +
      (targetWeights.listening - current.listening) *
        (targetWeights.listening > current.listening ? attackAlpha : releaseAlpha),
    userSpeaking:
      current.userSpeaking +
      (targetWeights.userSpeaking - current.userSpeaking) *
        (targetWeights.userSpeaking > current.userSpeaking ? attackAlpha : releaseAlpha),
    thinking:
      current.thinking +
      (targetWeights.thinking - current.thinking) *
        (targetWeights.thinking > current.thinking ? attackAlpha : releaseAlpha),
    aiSpeaking:
      current.aiSpeaking +
      (targetWeights.aiSpeaking - current.aiSpeaking) *
        (targetWeights.aiSpeaking > current.aiSpeaking ? attackAlpha : releaseAlpha),
  };

  const sum = next.idle + next.listening + next.userSpeaking + next.thinking + next.aiSpeaking;
  if (sum > 0) {
    next.idle /= sum;
    next.listening /= sum;
    next.userSpeaking /= sum;
    next.thinking /= sum;
    next.aiSpeaking /= sum;
  }
  return next;
}

/**
 * Asymmetric attack / release audio envelope smoothing.
 * Prevents raw microphone or TTS amplitude jitter from causing orb flickering,
 * while remaining responsive to natural voice cadence.
 */
export function stepAudioEnvelope(
  current: AudioEnvelopeState,
  rawAudio: number,
  dt: number,
): AudioEnvelopeState {
  const clamped = Number.isFinite(rawAudio) ? Math.max(0, Math.min(1, rawAudio)) : 0;

  // Gentle noise floor compression for quiet speech vs loud speech dynamic range
  const shaped = clamped <= 0.015 ? 0 : Math.pow((clamped - 0.015) / 0.985, 0.85);

  const fastRate = shaped > current.fast ? 13.5 : 4.2;
  const slowRate = shaped > current.slow ? 6.5 : 2.2;

  return {
    fast: current.fast + (shaped - current.fast) * expSmoothingFactor(fastRate, dt),
    slow: current.slow + (shaped - current.slow) * expSmoothingFactor(slowRate, dt),
  };
}

export function blendRgb(
  weights: OrbStateWeights,
  palettes: Record<keyof OrbStateWeights, RgbTuple>,
): RgbTuple {
  const keys: Array<keyof OrbStateWeights> = [
    'idle',
    'listening',
    'userSpeaking',
    'thinking',
    'aiSpeaking',
  ];
  let r = 0;
  let g = 0;
  let b = 0;
  for (const k of keys) {
    const w = weights[k];
    const p = palettes[k];
    r += p[0] * w;
    g += p[1] * w;
    b += p[2] * w;
  }
  return [Math.round(r), Math.round(g), Math.round(b)];
}

export function blendScalar(
  weights: OrbStateWeights,
  values: Record<keyof OrbStateWeights, number>,
): number {
  return (
    weights.idle * values.idle +
    weights.listening * values.listening +
    weights.userSpeaking * values.userSpeaking +
    weights.thinking * values.thinking +
    weights.aiSpeaking * values.aiSpeaking
  );
}
