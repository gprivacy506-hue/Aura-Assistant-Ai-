import type {
  StoryboardScene,
  TransitionType,
  VideoAspectRatio,
} from '../types';

export const CROSSFADE_DURATION_SECONDS = 0.5;

export function formatClockTime(totalSeconds: number): string {
  const safe = Math.max(0, Math.round(totalSeconds));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export function clampSceneDuration(seconds: number): number {
  if (!Number.isFinite(seconds)) return 5;
  return Math.min(15, Math.max(3, Math.round(seconds)));
}

export function clampSceneTrim(
  durationSeconds: number,
  trimStart: number,
  trimEnd: number,
): { trimStart: number; trimEnd: number } {
  const maxDur = Math.max(1, Number(durationSeconds) || 5);
  const safeStart = Math.max(0, Math.min(maxDur - 1, Number(trimStart) || 0));
  const rawEnd = Number.isFinite(trimEnd) ? trimEnd : maxDur;
  const safeEnd = Math.max(safeStart + 1, Math.min(maxDur, rawEnd));
  return {
    trimStart: Number(safeStart.toFixed(2)),
    trimEnd: Number(safeEnd.toFixed(2)),
  };
}

export function getEffectiveClipDuration(scene: Pick<StoryboardScene, 'durationSeconds' | 'trimStart' | 'trimEnd'>): number {
  const { trimStart, trimEnd } = clampSceneTrim(scene.durationSeconds, scene.trimStart, scene.trimEnd);
  return Number(Math.max(1, trimEnd - trimStart).toFixed(2));
}

export function recomputeSceneTimestamps(scenes: StoryboardScene[]): StoryboardScene[] {
  let cursor = 0;
  return scenes.map((scene, idx) => {
    const dur = clampSceneDuration(scene.durationSeconds);
    const { trimStart, trimEnd } = clampSceneTrim(dur, scene.trimStart, scene.trimEnd);
    const effective = Number(Math.max(1, trimEnd - trimStart).toFixed(2));
    const startLabel = formatClockTime(cursor);
    const endLabel = formatClockTime(cursor + effective);
    const overlap =
      idx < scenes.length - 1 && scene.transitionAfter === 'crossfade' && effective > 1.2
        ? CROSSFADE_DURATION_SECONDS
        : 0;
    cursor = Math.max(0, cursor + effective - overlap);
    return {
      ...scene,
      sceneNumber: idx + 1,
      durationSeconds: dur,
      trimStart,
      trimEnd,
      timestampRange: `${startLabel} - ${endLabel}`,
    };
  });
}

export interface TimelineClipOffset {
  sceneId: string;
  sceneNumber: number;
  startOffset: number;
  endOffset: number;
  effectiveDuration: number;
  trimStart: number;
  trimEnd: number;
  transitionAfter: TransitionType;
}

export interface TimelineSummary {
  totalDuration: number;
  offsets: TimelineClipOffset[];
}

export function computeTimelineSummary(scenes: StoryboardScene[]): TimelineSummary {
  const offsets: TimelineClipOffset[] = [];
  let cursor = 0;

  for (let i = 0; i < scenes.length; i++) {
    const s = scenes[i];
    const { trimStart, trimEnd } = clampSceneTrim(s.durationSeconds, s.trimStart, s.trimEnd);
    const eff = Number(Math.max(1, trimEnd - trimStart).toFixed(2));
    const startOffset = Number(cursor.toFixed(2));
    const endOffset = Number((startOffset + eff).toFixed(2));

    offsets.push({
      sceneId: s.id,
      sceneNumber: s.sceneNumber,
      startOffset,
      endOffset,
      effectiveDuration: eff,
      trimStart,
      trimEnd,
      transitionAfter: s.transitionAfter,
    });

    const hasNext = i < scenes.length - 1;
    const overlap =
      hasNext && s.transitionAfter === 'crossfade' && eff > 1.2
        ? CROSSFADE_DURATION_SECONDS
        : 0;
    cursor = Math.max(0, endOffset - overlap);
  }

  const lastEnd = offsets.length > 0 ? offsets[offsets.length - 1].endOffset : 0;
  return {
    totalDuration: Number(lastEnd.toFixed(2)),
    offsets,
  };
}

export interface BeatAnalysisResult {
  bpm: number | null;
  beatTimestamps: number[];
}

export function detectBeatsFromChannelData(
  samples: Float32Array,
  sampleRate: number,
): BeatAnalysisResult {
  if (!samples || samples.length === 0 || !Number.isFinite(sampleRate) || sampleRate <= 0) {
    return { bpm: null, beatTimestamps: [] };
  }

  const windowSize = Math.max(256, Math.floor(sampleRate * 0.04)); // 40ms frames
  const energies: number[] = [];
  for (let i = 0; i < samples.length; i += windowSize) {
    let sumSq = 0;
    const end = Math.min(samples.length, i + windowSize);
    for (let j = i; j < end; j++) {
      const v = samples[j];
      sumSq += v * v;
    }
    energies.push(Math.sqrt(sumSq / Math.max(1, end - i)));
  }

  if (energies.length < 4) {
    return { bpm: null, beatTimestamps: [] };
  }

  const frameSec = windowSize / sampleRate;
  const beats: number[] = [];
  const minGapFrames = Math.max(1, Math.round(0.32 / frameSec)); // <= ~187 BPM
  let lastBeatIdx = -minGapFrames;

  for (let i = 2; i < energies.length - 1; i++) {
    const startHist = Math.max(0, i - 16);
    let sum = 0;
    for (let k = startHist; k < i; k++) sum += energies[k];
    const localAvg = sum / Math.max(1, i - startHist);

    const isPeak = energies[i] > energies[i - 1] && energies[i] >= energies[i + 1];
    const isStrongOnset = energies[i] > Math.max(0.03, localAvg * 1.45);
    if (isPeak && isStrongOnset && i - lastBeatIdx >= minGapFrames) {
      beats.push(Number((i * frameSec).toFixed(2)));
      lastBeatIdx = i;
    }
  }

  let bpm: number | null = null;
  if (beats.length >= 2) {
    const intervals: number[] = [];
    for (let i = 1; i < beats.length; i++) {
      const diff = beats[i] - beats[i - 1];
      if (diff >= 0.3 && diff <= 1.5) intervals.push(diff);
    }
    if (intervals.length > 0) {
      intervals.sort((a, b) => a - b);
      const medianInterval = intervals[Math.floor(intervals.length / 2)];
      const rawBpm = Math.round(60 / medianInterval);
      if (rawBpm >= 55 && rawBpm <= 190) {
        bpm = rawBpm;
      }
    }
  }

  return { bpm, beatTimestamps: beats };
}

export function alignScenesToBeatsOrLyrics(
  scenes: StoryboardScene[],
  beatTimestamps: number[],
  audioDurationSeconds: number,
): StoryboardScene[] {
  if (scenes.length === 0) return scenes;

  const targetTotal =
    audioDurationSeconds > 3
      ? Math.min(scenes.length * 15, Math.max(scenes.length * 3, audioDurationSeconds))
      : scenes.reduce((acc, s) => acc + s.durationSeconds, 0);

  const idealPerScene = targetTotal / scenes.length;
  const sortedBeats = [...beatTimestamps].filter((t) => Number.isFinite(t) && t >= 0).sort((a, b) => a - b);

  let currentStart = 0;
  const aligned = scenes.map((scene, idx) => {
    let chosenDur = clampSceneDuration(idealPerScene);

    if (sortedBeats.length >= 2 && idx < scenes.length - 1) {
      const targetBoundary = currentStart + idealPerScene;
      let nearestBeat: number | null = null;
      let bestDist = Infinity;
      for (const b of sortedBeats) {
        if (b <= currentStart + 2.5) continue;
        const d = Math.abs(b - targetBoundary);
        if (d < bestDist && b - currentStart >= 3 && b - currentStart <= 15) {
          bestDist = d;
          nearestBeat = b;
        }
      }
      if (nearestBeat !== null && bestDist <= 2.5) {
        chosenDur = clampSceneDuration(nearestBeat - currentStart);
      }
    } else if (scene.narrationLine.trim().length > 0 && sortedBeats.length < 2) {
      const wordCount = scene.narrationLine.trim().split(/\s+/).length;
      const estimatedSpeechSec = Math.round(wordCount / 2.3) + 1;
      chosenDur = clampSceneDuration(Math.max(idealPerScene * 0.85, estimatedSpeechSec));
    }

    currentStart += chosenDur;
    return {
      ...scene,
      durationSeconds: chosenDur,
      trimStart: 0,
      trimEnd: chosenDur,
    };
  });

  return recomputeSceneTimestamps(aligned);
}

export interface StitchClipInput {
  sceneId: string;
  videoFileName: string;
  durationSeconds: number;
  trimStart: number;
  trimEnd: number;
  transitionAfter: TransitionType;
  voiceoverFileName?: string;
  subtitleFileName?: string;
}

export interface BuildFfmpegStitchPlanOptions {
  clips: StitchClipInput[];
  aspectRatio: VideoAspectRatio;
  burnSubtitles: boolean;
  musicFileName?: string;
  musicVolume?: number;
  outputFileName?: string;
}

export interface FfmpegStitchPlan {
  width: number;
  height: number;
  inputArgs: string[];
  filterComplex: string;
  args: string[];
  outputFileName: string;
  totalDurationSeconds: number;
}

export function buildFfmpegStitchPlan(options: BuildFfmpegStitchPlanOptions): FfmpegStitchPlan {
  const {
    clips,
    aspectRatio,
    burnSubtitles,
    musicFileName,
    musicVolume = 0.28,
    outputFileName = 'aura-video-studio-export.mp4',
  } = options;

  if (clips.length === 0) {
    throw new Error('At least one generated video clip is required to export.');
  }

  const width = aspectRatio === '9:16' ? 720 : 1280;
  const height = aspectRatio === '9:16' ? 1280 : 720;

  const inputArgs: string[] = [];
  const filterParts: string[] = [];

  // 1. Add video clip inputs (indices 0 .. clips.length - 1)
  for (const clip of clips) {
    inputArgs.push('-i', clip.videoFileName);
  }

  let nextInputIdx = clips.length;
  const voiceoverInputIndices: Array<{ clipIdx: number; inputIdx: number; startOffset: number }> = [];
  const subtitleInputIndices: Array<{
    clipIdx: number;
    inputIdx: number;
    startOffset: number;
    endOffset: number;
  }> = [];

  let cursor = 0;
  const clipOffsets: Array<{ start: number; end: number; eff: number; trimStart: number; trimEnd: number }> = [];

  for (let i = 0; i < clips.length; i++) {
    const c = clips[i];
    const { trimStart, trimEnd } = clampSceneTrim(c.durationSeconds, c.trimStart, c.trimEnd);
    const eff = Number(Math.max(1, trimEnd - trimStart).toFixed(2));
    const start = Number(cursor.toFixed(2));
    const end = Number((start + eff).toFixed(2));
    clipOffsets.push({ start, end, eff, trimStart, trimEnd });

    const overlap =
      i < clips.length - 1 && c.transitionAfter === 'crossfade' && eff > 1.2
        ? CROSSFADE_DURATION_SECONDS
        : 0;
    cursor = Number(Math.max(0, end - overlap).toFixed(2));
  }

  const totalDurationSeconds =
    clipOffsets.length > 0 ? clipOffsets[clipOffsets.length - 1].end : 0;

  // 2. Register optional voiceover inputs
  for (let i = 0; i < clips.length; i++) {
    const vo = clips[i].voiceoverFileName;
    if (vo) {
      inputArgs.push('-i', vo);
      voiceoverInputIndices.push({
        clipIdx: i,
        inputIdx: nextInputIdx++,
        startOffset: clipOffsets[i].start,
      });
    }
  }

  // 3. Register optional subtitle PNG overlays
  if (burnSubtitles) {
    for (let i = 0; i < clips.length; i++) {
      const sub = clips[i].subtitleFileName;
      if (sub) {
        inputArgs.push('-loop', '1', '-i', sub);
        subtitleInputIndices.push({
          clipIdx: i,
          inputIdx: nextInputIdx++,
          startOffset: clipOffsets[i].start,
          endOffset: clipOffsets[i].end,
        });
      }
    }
  }

  // 4. Register optional background music input
  let musicInputIdx: number | null = null;
  if (musicFileName) {
    inputArgs.push('-stream_loop', '-1', '-i', musicFileName);
    musicInputIdx = nextInputIdx++;
  }

  // 5. Normalize and trim each video clip stream
  for (let i = 0; i < clips.length; i++) {
    const { trimStart, trimEnd } = clipOffsets[i];
    filterParts.push(
      `[${i}:v]trim=start=${trimStart}:end=${trimEnd},setpts=PTS-STARTPTS,` +
        `scale=${width}:${height}:force_original_aspect_ratio=decrease,` +
        `pad=${width}:${height}:(ow-iw)/2:(oh-ih)/2,setsar=1,fps=30,format=yuv420p[v${i}]`,
    );
  }

  // 6. Stitch video clips (cut or crossfade)
  let currentVideoLabel = 'v0';
  if (clips.length > 1) {
    const hasAnyCrossfade = clips.some(
      (c, idx) => idx < clips.length - 1 && c.transitionAfter === 'crossfade' && clipOffsets[idx].eff > 1.2,
    );

    if (!hasAnyCrossfade) {
      const concatInputs = clips.map((_, idx) => `[v${idx}]`).join('');
      filterParts.push(`${concatInputs}concat=n=${clips.length}:v=1:a=0[vconcat]`);
      currentVideoLabel = 'vconcat';
    } else {
      let runningLabel = 'v0';
      let timelinePos = clipOffsets[0].eff;
      for (let i = 1; i < clips.length; i++) {
        const prevClip = clips[i - 1];
        const useFade = prevClip.transitionAfter === 'crossfade' && clipOffsets[i - 1].eff > 1.2;
        const fadeDur = useFade ? CROSSFADE_DURATION_SECONDS : 0.04;
        const offset = Number(Math.max(0.1, timelinePos - fadeDur).toFixed(2));
        const outLabel = i === clips.length - 1 ? 'vxfade' : `vx${i}`;
        filterParts.push(
          `[${runningLabel}][v${i}]xfade=transition=fade:duration=${fadeDur}:offset=${offset}[${outLabel}]`,
        );
        runningLabel = outLabel;
        timelinePos = offset + clipOffsets[i].eff;
      }
      currentVideoLabel = runningLabel;
    }
  }

  // 7. Apply burned-in subtitle PNG overlays timed cleanly per scene
  for (let i = 0; i < subtitleInputIndices.length; i++) {
    const sub = subtitleInputIndices[i];
    const nextLabel = i === subtitleInputIndices.length - 1 ? 'vfinal' : `vsub${i}`;
    filterParts.push(
      `[${currentVideoLabel}][${sub.inputIdx}:v]overlay=0:0:enable='between(t,${sub.startOffset},${sub.endOffset})'[${nextLabel}]`,
    );
    currentVideoLabel = nextLabel;
  }

  // 8. Build mixed audio track (voiceovers + optional background music)
  const audioMixLabels: string[] = [];
  for (let i = 0; i < voiceoverInputIndices.length; i++) {
    const vo = voiceoverInputIndices[i];
    const delayMs = Math.max(0, Math.round(vo.startOffset * 1000));
    const label = `vo${i}`;
    filterParts.push(`[${vo.inputIdx}:a]adelay=${delayMs}|${delayMs},volume=1.0[${label}]`);
    audioMixLabels.push(`[${label}]`);
  }

  if (musicInputIdx !== null) {
    const safeVol = Math.min(1, Math.max(0.05, Number(musicVolume) || 0.28)).toFixed(2);
    filterParts.push(
      `[${musicInputIdx}:a]atrim=duration=${totalDurationSeconds},asetpts=PTS-STARTPTS,volume=${safeVol}[bgm]`,
    );
    audioMixLabels.push('[bgm]');
  }

  let audioMapArgs: string[] = [];
  if (audioMixLabels.length === 1) {
    const singleLabel = audioMixLabels[0].slice(1, -1);
    audioMapArgs = ['-map', `[${singleLabel}]`, '-c:a', 'aac', '-b:a', '192k'];
  } else if (audioMixLabels.length > 1) {
    filterParts.push(
      `${audioMixLabels.join('')}amix=inputs=${audioMixLabels.length}:duration=longest:dropout_transition=2[afinal]`,
    );
    audioMapArgs = ['-map', '[afinal]', '-c:a', 'aac', '-b:a', '192k'];
  }

  const filterComplex = filterParts.join(';');
  const args = [
    ...inputArgs,
    '-filter_complex',
    filterComplex,
    '-map',
    `[${currentVideoLabel}]`,
    ...audioMapArgs,
    '-c:v',
    'libx264',
    '-preset',
    'ultrafast',
    '-pix_fmt',
    'yuv420p',
    '-movflags',
    '+faststart',
    '-t',
    String(totalDurationSeconds),
    outputFileName,
  ];

  return {
    width,
    height,
    inputArgs,
    filterComplex,
    args,
    outputFileName,
    totalDurationSeconds,
  };
}
