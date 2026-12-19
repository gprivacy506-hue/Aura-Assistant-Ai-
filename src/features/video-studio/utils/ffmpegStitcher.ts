import { FFmpeg } from '@ffmpeg/ffmpeg';
import { fetchFile } from '@ffmpeg/util';
import type { AudioTrackState, StoryboardScene, VideoAspectRatio } from '../types';
import { buildFfmpegStitchPlan, type StitchClipInput } from './studioLogic';
import { renderSubtitleOverlayPng } from './videoFrameExtractor';

let sharedFfmpeg: FFmpeg | null = null;
let sharedLoadPromise: Promise<FFmpeg> | null = null;

async function ensureFfmpegLoaded(
  onStatus: (phase: 'loading-ffmpeg', progress: number, message: string) => void,
): Promise<FFmpeg> {
  if (sharedFfmpeg?.loaded) {
    return sharedFfmpeg;
  }
  if (!sharedLoadPromise) {
    sharedLoadPromise = (async () => {
      onStatus('loading-ffmpeg', 10, 'Loading local FFmpeg WebAssembly engine...');
      const ffmpeg = new FFmpeg();
      const origin = window.location.origin;
      await ffmpeg.load({
        classWorkerURL: new URL('/ffmpeg/worker.js', origin).href,
        coreURL: new URL('/ffmpeg/ffmpeg-core.js', origin).href,
        wasmURL: new URL('/ffmpeg/ffmpeg-core.wasm', origin).href,
      });
      sharedFfmpeg = ffmpeg;
      return ffmpeg;
    })().catch((err) => {
      sharedLoadPromise = null;
      throw err;
    });
  }
  return sharedLoadPromise;
}

export interface ExportTimelineParams {
  scenes: StoryboardScene[];
  aspectRatio: VideoAspectRatio;
  burnSubtitles: boolean;
  audioTrack: AudioTrackState;
  onProgress: (
    phase: 'loading-ffmpeg' | 'preparing' | 'rendering' | 'done' | 'error',
    progress: number,
    message: string,
  ) => void;
}

export async function exportTimelineToMp4({
  scenes,
  aspectRatio,
  burnSubtitles,
  audioTrack,
  onProgress,
}: ExportTimelineParams): Promise<string> {
  const readyScenes = scenes.filter((s) => s.videoStatus === 'ready' && s.videoUrl);
  if (readyScenes.length === 0) {
    throw new Error('Generate at least one video clip before exporting to MP4.');
  }

  const ffmpeg = await ensureFfmpegLoaded((phase, progress, message) =>
    onProgress(phase, progress, message),
  );

  onProgress('preparing', 22, 'Preparing video clips, voiceovers, and captions...');

  const writtenFiles: string[] = [];
  const stitchClips: StitchClipInput[] = [];
  const width = aspectRatio === '9:16' ? 720 : 1280;
  const height = aspectRatio === '9:16' ? 1280 : 720;

  try {
    for (let i = 0; i < readyScenes.length; i++) {
      const s = readyScenes[i];
      const videoFileName = `clip_${i}.mp4`;
      await ffmpeg.writeFile(videoFileName, await fetchFile(s.videoUrl!));
      writtenFiles.push(videoFileName);

      let voiceoverFileName: string | undefined;
      if (s.voiceoverStatus === 'ready' && s.voiceoverUrl) {
        voiceoverFileName = `vo_${i}.wav`;
        await ffmpeg.writeFile(voiceoverFileName, await fetchFile(s.voiceoverUrl));
        writtenFiles.push(voiceoverFileName);
      }

      let subtitleFileName: string | undefined;
      if (burnSubtitles && s.narrationLine.trim()) {
        const pngBytes = await renderSubtitleOverlayPng(s.narrationLine, width, height);
        if (pngBytes.length > 0) {
          subtitleFileName = `sub_${i}.png`;
          await ffmpeg.writeFile(subtitleFileName, pngBytes);
          writtenFiles.push(subtitleFileName);
        }
      }

      stitchClips.push({
        sceneId: s.id,
        videoFileName,
        durationSeconds: s.durationSeconds,
        trimStart: s.trimStart,
        trimEnd: s.trimEnd,
        transitionAfter: s.transitionAfter,
        voiceoverFileName,
        subtitleFileName,
      });
    }

    let musicFileName: string | undefined;
    if (audioTrack.source !== 'none' && audioTrack.audioUrl) {
      musicFileName = audioTrack.mimeType?.includes('wav') ? 'bgm.wav' : 'bgm.mp3';
      await ffmpeg.writeFile(musicFileName, await fetchFile(audioTrack.audioUrl));
      writtenFiles.push(musicFileName);
    }

    const outputFileName = 'aura-video-studio-export.mp4';
    const plan = buildFfmpegStitchPlan({
      clips: stitchClips,
      aspectRatio,
      burnSubtitles,
      musicFileName,
      musicVolume: audioTrack.volume,
      outputFileName,
    });

    const handleProgress = ({ progress }: { progress: number }) => {
      const pct = Math.min(96, Math.max(35, Math.round(35 + progress * 60)));
      onProgress('rendering', pct, `Stitching timeline into MP4 (${pct}%)...`);
    };

    ffmpeg.on('progress', handleProgress);
    onProgress('rendering', 35, 'Encoding final MP4 in browser...');

    const exitCode = await ffmpeg.exec(plan.args);
    ffmpeg.off('progress', handleProgress);

    if (exitCode !== 0) {
      throw new Error(`FFmpeg encoding exited with code ${exitCode}.`);
    }

    const data = await ffmpeg.readFile(outputFileName);
    writtenFiles.push(outputFileName);

    const bytes = data instanceof Uint8Array ? new Uint8Array(data) : new TextEncoder().encode(String(data));
    const blob = new Blob([bytes.buffer], { type: 'video/mp4' });
    const url = URL.createObjectURL(blob);
    onProgress('done', 100, 'MP4 export complete and ready to download.');
    return url;
  } finally {
    for (const file of writtenFiles) {
      await ffmpeg.deleteFile(file).catch(() => {});
    }
  }
}
