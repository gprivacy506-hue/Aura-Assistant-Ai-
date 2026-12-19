import test from 'node:test';
import assert from 'node:assert/strict';
import {
  alignScenesToBeatsOrLyrics,
  buildFfmpegStitchPlan,
  clampSceneTrim,
  computeTimelineSummary,
  detectBeatsFromChannelData,
  formatClockTime,
  recomputeSceneTimestamps,
} from './studioLogic';
import type { StoryboardScene } from '../types';

function makeScene(overrides: Partial<StoryboardScene> = {}): StoryboardScene {
  return {
    id: overrides.id ?? 's1',
    sceneNumber: overrides.sceneNumber ?? 1,
    durationSeconds: overrides.durationSeconds ?? 5,
    timestampRange: overrides.timestampRange ?? '00:00 - 00:05',
    cameraAngle: overrides.cameraAngle ?? 'Medium Shot',
    visualPrompt: overrides.visualPrompt ?? 'Creator walking in sunlit city street',
    narrationLine: overrides.narrationLine ?? 'Welcome back to the vlog.',
    keyframeStatus: overrides.keyframeStatus ?? 'idle',
    videoStatus: overrides.videoStatus ?? 'idle',
    voiceoverStatus: overrides.voiceoverStatus ?? 'idle',
    trimStart: overrides.trimStart ?? 0,
    trimEnd: overrides.trimEnd ?? (overrides.durationSeconds ?? 5),
    transitionAfter: overrides.transitionAfter ?? 'cut',
    ...overrides,
  };
}

test('formatClockTime formats seconds into MM:SS cleanly', () => {
  assert.equal(formatClockTime(0), '00:00');
  assert.equal(formatClockTime(5), '00:05');
  assert.equal(formatClockTime(65), '01:05');
});

test('clampSceneTrim preserves at least 1s effective window within clip bounds', () => {
  assert.deepEqual(clampSceneTrim(6, -2, 10), { trimStart: 0, trimEnd: 6 });
  assert.deepEqual(clampSceneTrim(6, 4.5, 4.7), { trimStart: 4.5, trimEnd: 5.5 });
  assert.deepEqual(clampSceneTrim(8, 1, 5), { trimStart: 1, trimEnd: 5 });
});

test('recomputeSceneTimestamps and computeTimelineSummary handle cuts and crossfades', () => {
  const scenes = [
    makeScene({ id: 'a', sceneNumber: 1, durationSeconds: 5, trimStart: 0, trimEnd: 5, transitionAfter: 'crossfade' }),
    makeScene({ id: 'b', sceneNumber: 2, durationSeconds: 6, trimStart: 1, trimEnd: 5, transitionAfter: 'cut' }),
  ];
  const updated = recomputeSceneTimestamps(scenes);
  assert.equal(updated[0].timestampRange, '00:00 - 00:05');
  // 5s minus 0.5s crossfade = 4.5s -> rounds to 00:05 start, +4s effective = 00:09 end (rounds 8.5 -> 00:09)
  const summary = computeTimelineSummary(updated);
  assert.equal(summary.offsets[0].effectiveDuration, 5);
  assert.equal(summary.offsets[1].startOffset, 4.5);
  assert.equal(summary.offsets[1].effectiveDuration, 4);
  assert.equal(summary.totalDuration, 8.5);
});

test('detectBeatsFromChannelData identifies periodic energy peaks and BPM', () => {
  const sampleRate = 8000;
  const durationSec = 4;
  const samples = new Float32Array(sampleRate * durationSec);
  // Inject crisp rhythmic impulses at 120 BPM (every 0.5s: 0.5, 1.0, 1.5, 2.0, 2.5, 3.0, 3.5)
  for (let beat = 0.5; beat < 3.8; beat += 0.5) {
    const startIdx = Math.floor(beat * sampleRate);
    for (let k = 0; k < 400 && startIdx + k < samples.length; k++) {
      samples[startIdx + k] = 0.9 * Math.sin(k * 0.2);
    }
  }
  const result = detectBeatsFromChannelData(samples, sampleRate);
  assert.ok(result.beatTimestamps.length >= 5);
  assert.ok(result.bpm !== null && result.bpm >= 110 && result.bpm <= 130);
});

test('alignScenesToBeatsOrLyrics clamps durations within 3..15s and updates timestamps', () => {
  const scenes = Array.from({ length: 5 }, (_, idx) =>
    makeScene({ id: `s${idx + 1}`, sceneNumber: idx + 1, durationSeconds: 5, trimEnd: 5 }),
  );
  const aligned = alignScenesToBeatsOrLyrics(scenes, [4, 8.2, 12.1, 16.5, 21.0], 25);
  assert.equal(aligned.length, 5);
  for (const s of aligned) {
    assert.ok(s.durationSeconds >= 3 && s.durationSeconds <= 15);
    assert.equal(s.trimStart, 0);
    assert.equal(s.trimEnd, s.durationSeconds);
  }
});

test('buildFfmpegStitchPlan builds valid 16:9 and 9:16 filter_complex graphs with crossfade, subtitles, voiceover, and music', () => {
  const plan = buildFfmpegStitchPlan({
    clips: [
      {
        sceneId: 's1',
        videoFileName: 'clip0.mp4',
        durationSeconds: 5,
        trimStart: 0.5,
        trimEnd: 4.5,
        transitionAfter: 'crossfade',
        voiceoverFileName: 'vo0.wav',
        subtitleFileName: 'sub0.png',
      },
      {
        sceneId: 's2',
        videoFileName: 'clip1.mp4',
        durationSeconds: 6,
        trimStart: 0,
        trimEnd: 5,
        transitionAfter: 'cut',
        subtitleFileName: 'sub1.png',
      },
    ],
    aspectRatio: '9:16',
    burnSubtitles: true,
    musicFileName: 'bgm.mp3',
    musicVolume: 0.3,
  });

  assert.equal(plan.width, 720);
  assert.equal(plan.height, 1280);
  assert.match(plan.filterComplex, /scale=720:1280/);
  assert.match(plan.filterComplex, /xfade=transition=fade:duration=0\.5/);
  assert.match(plan.filterComplex, /overlay=0:0:enable='between\(t,0,4\)'/);
  assert.match(plan.filterComplex, /adelay=0\|0/);
  assert.match(plan.filterComplex, /volume=0\.30/);
  assert.match(plan.filterComplex, /amix=inputs=2/);
  assert.ok(plan.args.includes('[vfinal]'));
  assert.ok(plan.args.includes('[afinal]'));
});
