import React, { useEffect, useRef } from 'react';
import type { OrbState } from '../types/assistant';
import {
  blendRgb,
  blendScalar,
  INITIAL_ORB_WEIGHTS,
  stepAudioEnvelope,
  stepStateWeights,
  type AudioEnvelopeState,
  type OrbStateWeights,
  type RgbTuple,
} from '../utils/orbMath';

interface AiOrbProps {
  state: OrbState;
  audioLevelRef: React.MutableRefObject<number>;
  theme: 'light' | 'dark';
  compact?: boolean;
  subtle?: boolean;
  reducedMotion?: boolean;
  assistantName: string;
  isScreenActive?: boolean;
}

const DARK_PRIMARY: Record<keyof OrbStateWeights, RgbTuple> = {
  idle: [148, 163, 184],
  listening: [56, 189, 248],
  userSpeaking: [52, 211, 153],
  thinking: [96, 165, 250],
  aiSpeaking: [59, 130, 246],
};

const LIGHT_PRIMARY: Record<keyof OrbStateWeights, RgbTuple> = {
  idle: [100, 116, 139],
  listening: [2, 132, 199],
  userSpeaking: [16, 185, 129],
  thinking: [37, 99, 235],
  aiSpeaking: [37, 99, 235],
};

const DARK_CORE: Record<keyof OrbStateWeights, RgbTuple> = {
  idle: [30, 41, 59],
  listening: [23, 37, 56],
  userSpeaking: [20, 45, 42],
  thinking: [24, 34, 61],
  aiSpeaking: [23, 37, 68],
};

const LIGHT_CORE: Record<keyof OrbStateWeights, RgbTuple> = {
  idle: [241, 245, 249],
  listening: [224, 242, 254],
  userSpeaking: [209, 250, 229],
  thinking: [219, 234, 254],
  aiSpeaking: [219, 234, 254],
};

const AiOrbInner: React.FC<AiOrbProps> = ({
  state,
  audioLevelRef,
  theme,
  compact = false,
  subtle = false,
  reducedMotion = false,
  assistantName,
  isScreenActive = true,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const stateRef = useRef<OrbState>(state);
  const themeRef = useRef(theme);
  const compactRef = useRef(compact);
  const subtleRef = useRef(subtle);
  const reducedRef = useRef(reducedMotion);
  const isScreenActiveRef = useRef(isScreenActive);
  const wakeLoopRef = useRef<(() => void) | null>(null);

  stateRef.current = state;
  themeRef.current = theme;
  compactRef.current = compact;
  subtleRef.current = subtle;
  reducedRef.current = reducedMotion;
  isScreenActiveRef.current = isScreenActive;

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const motionQuery =
      typeof window !== 'undefined' && typeof window.matchMedia === 'function'
        ? window.matchMedia('(prefers-reduced-motion: reduce)')
        : null;
    let osReducedMotion = motionQuery?.matches ?? false;

    let rafId = 0;
    let isRunning = false;
    let lastTime = performance.now();

    let weights: OrbStateWeights = { ...INITIAL_ORB_WEIGHTS };
    let env: AudioEnvelopeState = { fast: 0, slow: 0 };
    let sweepAngle = 0;

    const drawFrame = (now: number) => {
      rafId = 0;
      if (
        (typeof document !== 'undefined' && document.hidden) ||
        isScreenActiveRef.current === false
      ) {
        isRunning = false;
        return;
      }

      const dt = Math.max(0.001, Math.min(0.05, (now - lastTime) / 1000));
      lastTime = now;

      // Cap DPR at 1.5 to keep mobile GPU pixel fill fast while remaining sharp
      const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
      const cssSize = compactRef.current ? 112 : 280;
      const targetPx = Math.round(cssSize * dpr);

      if (canvas.width !== targetPx || canvas.height !== targetPx) {
        canvas.width = targetPx;
        canvas.height = targetPx;
      }

      ctx.save();
      ctx.scale(dpr, dpr);
      ctx.clearRect(0, 0, cssSize, cssSize);

      const cx = cssSize / 2;
      const cy = cssSize / 2;
      const isDark = themeRef.current === 'dark';
      const isSubtle = subtleRef.current;
      const isReduced = reducedRef.current || osReducedMotion;
      const motionScale = (isSubtle ? 0.5 : 1.0) * (isReduced ? 0.15 : 1.0);

      weights = stepStateWeights(weights, stateRef.current, dt);
      const activeAudioWeight = weights.userSpeaking + weights.aiSpeaking + weights.listening * 0.4;
      const rawAudio = activeAudioWeight > 0.05 ? audioLevelRef.current || 0 : 0;
      env = stepAudioEnvelope(env, rawAudio, dt);

      const sweepSpeed = blendScalar(weights, {
        idle: 0.0,
        listening: 0.45,
        userSpeaking: 0.75,
        thinking: 1.65,
        aiSpeaking: 0.85,
      });
      sweepAngle = (sweepAngle + dt * sweepSpeed * (isReduced ? 0.25 : 1.0)) % (Math.PI * 2);

      const accent = blendRgb(weights, isDark ? DARK_PRIMARY : LIGHT_PRIMARY);
      const coreFill = blendRgb(weights, isDark ? DARK_CORE : LIGHT_CORE);

      const baseRadius = compactRef.current ? 28 : 66;
      const audioExpansion =
        (weights.userSpeaking * (0.03 + env.slow * 0.12) +
          weights.aiSpeaking * (0.035 + env.slow * 0.14) +
          weights.listening * (0.015 + env.slow * 0.04)) *
        motionScale;

      const coreR = baseRadius * (1 + audioExpansion);
      const outerBezelR = compactRef.current ? 46 : 114;

      // 1. Subtle architectural outer dial ring
      ctx.strokeStyle = isDark ? 'rgba(148, 163, 184, 0.14)' : 'rgba(15, 23, 42, 0.1)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.arc(cx, cy, outerBezelR, 0, Math.PI * 2);
      ctx.stroke();

      // 2. Precision radial acoustic meter ticks
      if (!compactRef.current) {
        const tickCount = 36;
        const tickBaseR = outerBezelR - 8;
        for (let i = 0; i < tickCount; i++) {
          const a = (i / tickCount) * Math.PI * 2;
          const isQuarter = i % 9 === 0;
          const harmonic = 0.5 + 0.5 * Math.sin(a * 4 + sweepAngle * 2);
          const dynamicLen =
            (isQuarter ? 7 : 3.5) +
            env.fast * (isQuarter ? 9 : 6) * harmonic * activeAudioWeight * motionScale;
          const inner = tickBaseR - dynamicLen * 0.4;
          const outer = tickBaseR + dynamicLen * 0.6;

          const tickAlpha =
            (isDark ? 0.22 : 0.18) +
            activeAudioWeight * env.fast * 0.45 * harmonic;
          ctx.strokeStyle = `rgba(${accent[0]}, ${accent[1]}, ${accent[2]}, ${tickAlpha})`;
          ctx.lineWidth = isQuarter ? 1.5 : 1;
          ctx.beginPath();
          ctx.moveTo(cx + Math.cos(a) * inner, cy + Math.sin(a) * inner);
          ctx.lineTo(cx + Math.cos(a) * outer, cy + Math.sin(a) * outer);
          ctx.stroke();
        }
      }

      // 3. Clean responsive acoustic ring around core
      const ringR = coreR + (compactRef.current ? 7 : 18) + env.fast * (compactRef.current ? 4 : 12) * motionScale;
      const ringAlpha =
        (isDark ? 0.28 : 0.24) +
        (weights.listening * 0.18 + (weights.userSpeaking + weights.aiSpeaking) * (0.2 + env.fast * 0.35));
      ctx.strokeStyle = `rgba(${accent[0]}, ${accent[1]}, ${accent[2]}, ${Math.min(0.85, ringAlpha)})`;
      ctx.lineWidth = compactRef.current ? 1.25 : 1.5;
      ctx.beginPath();
      ctx.arc(cx, cy, ringR, 0, Math.PI * 2);
      ctx.stroke();

      // 4. Precision Thinking / Active progress arc
      if (weights.thinking > 0.04 || weights.listening > 0.04) {
        const arcAlpha = Math.max(weights.thinking * 0.75, weights.listening * 0.45);
        const arcRadius = coreR + (compactRef.current ? 10 : 25);
        ctx.strokeStyle = `rgba(${accent[0]}, ${accent[1]}, ${accent[2]}, ${arcAlpha})`;
        ctx.lineWidth = compactRef.current ? 1.5 : 2;
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.arc(cx, cy, arcRadius, sweepAngle, sweepAngle + Math.PI * 0.55);
        ctx.stroke();
      }

      // 5. Crisp machined core surface
      const grad = ctx.createRadialGradient(cx, cy - coreR * 0.25, coreR * 0.1, cx, cy, coreR);
      if (isDark) {
        grad.addColorStop(0, `rgb(${Math.min(255, coreFill[0] + 18)}, ${Math.min(255, coreFill[1] + 22)}, ${Math.min(255, coreFill[2] + 30)})`);
        grad.addColorStop(1, `rgb(${coreFill[0]}, ${coreFill[1]}, ${coreFill[2]})`);
      } else {
        grad.addColorStop(0, '#FFFFFF');
        grad.addColorStop(1, `rgb(${coreFill[0]}, ${coreFill[1]}, ${coreFill[2]})`);
      }

      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(cx, cy, coreR, 0, Math.PI * 2);
      ctx.fill();

      // Core precision bezel border
      ctx.strokeStyle = `rgba(${accent[0]}, ${accent[1]}, ${accent[2]}, ${isDark ? 0.55 : 0.45})`;
      ctx.lineWidth = compactRef.current ? 1.25 : 1.75;
      ctx.beginPath();
      ctx.arc(cx, cy, coreR, 0, Math.PI * 2);
      ctx.stroke();

      // 6. Minimalist center acoustic bar indicator
      const barCount = 5;
      const barSpacing = compactRef.current ? 4.5 : 8;
      const maxBarH = compactRef.current ? 14 : 30;
      const minBarH = compactRef.current ? 4 : 7;
      const totalBarW = (barCount - 1) * barSpacing;

      for (let b = 0; b < barCount; b++) {
        const distFromCenter = Math.abs(b - 2) / 2;
        const centerWeight = 1 - distFromCenter * 0.55;
        const activeSignal =
          activeAudioWeight > 0.05
            ? (0.25 + env.fast * 0.95) *
              (0.72 + 0.28 * Math.sin(sweepAngle * 5 + b * 1.15))
            : weights.thinking > 0.05
              ? 0.35 + 0.2 * Math.sin(sweepAngle * 3 + b * 0.9)
              : 0.16;

        const barH = minBarH + (maxBarH - minBarH) * centerWeight * Math.min(1, activeSignal);
        const bx = cx - totalBarW / 2 + b * barSpacing;
        const by = cy - barH / 2;

        ctx.strokeStyle = `rgba(${accent[0]}, ${accent[1]}, ${accent[2]}, ${
          activeAudioWeight > 0.05 || weights.thinking > 0.05 ? 0.92 : 0.55
        })`;
        ctx.lineWidth = compactRef.current ? 1.8 : 2.6;
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(bx, by);
        ctx.lineTo(bx, by + barH);
        ctx.stroke();
      }

      ctx.restore();

      // Stop 60fps rAF loop completely once orb settles in idle state (0% idle CPU/GPU)
      const isSettledIdle =
        stateRef.current === 'idle' &&
        weights.idle > 0.992 &&
        env.fast < 0.004 &&
        env.slow < 0.004;

      if (isSettledIdle) {
        isRunning = false;
      } else {
        isRunning = true;
        rafId = requestAnimationFrame(drawFrame);
      }
    };

    const wakeLoop = () => {
      if (isScreenActiveRef.current === false) return;
      if (typeof document !== 'undefined' && document.hidden) return;
      if (!isRunning) {
        isRunning = true;
        lastTime = performance.now();
        rafId = requestAnimationFrame(drawFrame);
      }
    };

    wakeLoopRef.current = wakeLoop;

    const handleMotionChange = (e: MediaQueryListEvent) => {
      osReducedMotion = e.matches;
      wakeLoop();
    };
    const handleVisibilityChange = () => {
      if (!document.hidden) {
        wakeLoop();
      }
    };

    motionQuery?.addEventListener?.('change', handleMotionChange);
    document.addEventListener('visibilitychange', handleVisibilityChange);

    wakeLoop();

    return () => {
      wakeLoopRef.current = null;
      isRunning = false;
      if (rafId) cancelAnimationFrame(rafId);
      motionQuery?.removeEventListener?.('change', handleMotionChange);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, [audioLevelRef]);

  useEffect(() => {
    wakeLoopRef.current?.();
  }, [state, theme, compact, subtle, reducedMotion, isScreenActive]);

  const statusText =
    state === 'listening'
      ? 'Listening'
      : state === 'user-speaking'
        ? 'Listening to your voice'
        : state === 'ai-speaking'
          ? `${assistantName} is speaking`
          : state === 'thinking'
            ? 'Thinking'
            : 'Ready';

  return (
    <div
      data-testid="ai-orb"
      data-orb-state={state}
      role="img"
      aria-label={`${assistantName} AI visualizer: ${statusText}`}
      className="relative flex items-center justify-center select-none transition-opacity duration-200"
    >
      <canvas
        ref={canvasRef}
        className={compact ? 'w-[112px] h-[112px]' : 'w-[240px] h-[240px] sm:w-[280px] sm:h-[280px] max-w-full aspect-square'}
      />
    </div>
  );
};

export const AiOrb = React.memo(AiOrbInner);
