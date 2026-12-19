import React, { useMemo } from 'react';
import {
  AudioWaveform,
  Captions,
  Download,
  Film,
  Loader2,
  Music,
  Scissors,
  Sparkles,
} from 'lucide-react';
import type {
  AudioTrackState,
  ExportProgressState,
  StoryboardScene,
  TransitionType,
  VideoAspectRatio,
} from '../types';
import {
  clampSceneTrim,
  computeTimelineSummary,
  formatClockTime,
} from '../utils/studioLogic';

interface CompactTimelineProps {
  scenes: StoryboardScene[];
  selectedSceneId: string | null;
  aspectRatio: VideoAspectRatio;
  burnSubtitles: boolean;
  audioTrack: AudioTrackState;
  isMusicGenerating: boolean;
  exportState: ExportProgressState;
  onSelectScene: (sceneId: string) => void;
  onUpdateSceneTrim: (sceneId: string, trimStart: number, trimEnd: number) => void;
  onUpdateTransition: (sceneId: string, transition: TransitionType) => void;
  onToggleBurnSubtitles: () => void;
  onGenerateAiMusic: () => Promise<void>;
  onBeatSyncScenes: () => void;
  onExportMp4: () => Promise<void>;
}

export const CompactTimeline: React.FC<CompactTimelineProps> = ({
  scenes,
  selectedSceneId,
  aspectRatio,
  burnSubtitles,
  audioTrack,
  isMusicGenerating,
  exportState,
  onSelectScene,
  onUpdateSceneTrim,
  onUpdateTransition,
  onToggleBurnSubtitles,
  onGenerateAiMusic,
  onBeatSyncScenes,
  onExportMp4,
}) => {
  const summary = useMemo(() => computeTimelineSummary(scenes), [scenes]);
  const selectedScene = useMemo(
    () => scenes.find((s) => s.id === selectedSceneId) || scenes[0] || null,
    [scenes, selectedSceneId],
  );
  const readyClipsCount = scenes.filter((s) => s.videoStatus === 'ready' && s.videoUrl).length;
  const isExporting =
    exportState.phase === 'loading-ffmpeg' ||
    exportState.phase === 'preparing' ||
    exportState.phase === 'rendering';

  if (scenes.length === 0) return null;

  return (
    <section className="rounded-2xl bg-[#111622] border border-slate-800/80 p-3.5 space-y-3">
      {/* Compact Header & Controls */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="text-xs text-slate-300 tabular-nums font-medium">
          Timeline · {readyClipsCount}/{scenes.length} clips · {formatClockTime(summary.totalDuration)}
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => void onGenerateAiMusic()}
            disabled={isMusicGenerating}
            className="px-2.5 py-1.5 rounded-lg bg-[#192030] hover:bg-slate-800 text-slate-200 text-xs font-medium flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
          >
            {isMusicGenerating ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin text-emerald-400" />
            ) : (
              <Music className="h-3.5 w-3.5 text-emerald-400" />
            )}
            <span>{audioTrack.source !== 'none' ? 'Refresh Music' : 'AI Music'}</span>
          </button>

          {audioTrack.source !== 'none' && (
            <button
              type="button"
              onClick={onBeatSyncScenes}
              className="px-2.5 py-1.5 rounded-lg bg-[#192030] hover:bg-slate-800 text-blue-300 text-xs font-medium flex items-center gap-1.5 cursor-pointer"
            >
              <AudioWaveform className="h-3.5 w-3.5" />
              <span>Beat-Sync</span>
            </button>
          )}

          <button
            type="button"
            onClick={onToggleBurnSubtitles}
            aria-pressed={burnSubtitles}
            className={`px-2.5 py-1.5 rounded-lg border text-xs font-medium flex items-center gap-1.5 cursor-pointer ${
              burnSubtitles
                ? 'bg-blue-950/60 border-blue-500/50 text-blue-200'
                : 'bg-[#192030] border-slate-800 text-slate-400'
            }`}
          >
            <Captions className="h-3.5 w-3.5" />
            <span>{burnSubtitles ? 'Captions On' : 'Captions Off'}</span>
          </button>

          <button
            type="button"
            disabled={readyClipsCount === 0 || isExporting}
            onClick={() => void onExportMp4()}
            className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:bg-slate-800 disabled:text-slate-500 text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
          >
            {isExporting ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Film className="h-3.5 w-3.5" />}
            <span>{isExporting ? 'Stitching...' : 'Export MP4'}</span>
          </button>

          {exportState.phase === 'done' && exportState.outputUrl && (
            <a
              href={exportState.outputUrl}
              download={`gemini-video-${aspectRatio.replace(':', 'x')}.mp4`}
              className="px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-xs font-semibold flex items-center gap-1.5"
            >
              <Download className="h-3.5 w-3.5" />
              <span>Download</span>
            </a>
          )}
        </div>
      </div>

      {/* Export Progress */}
      {exportState.phase !== 'idle' && (
        <div
          className={`rounded-lg px-3 py-2 text-xs border ${
            exportState.phase === 'error'
              ? 'bg-red-950/50 border-red-900/60 text-red-300'
              : 'bg-[#0B0F18] border-slate-800 text-slate-200'
          }`}
        >
          <div className="flex justify-between mb-1">
            <span>{exportState.message}</span>
            <span className="tabular-nums">{exportState.progress}%</span>
          </div>
          {exportState.phase !== 'error' && (
            <div className="h-1 w-full rounded-full bg-slate-800 overflow-hidden">
              <div
                className="h-full bg-emerald-500 transition-all"
                style={{ width: `${exportState.progress}%` }}
              />
            </div>
          )}
        </div>
      )}

      {/* Horizontal Clip Track */}
      <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
        {scenes.map((scene, idx) => {
          const offset = summary.offsets[idx];
          const isSel = scene.id === selectedScene?.id;
          const hasClip = scene.videoStatus === 'ready' && Boolean(scene.videoUrl);
          return (
            <React.Fragment key={scene.id}>
              <button
                type="button"
                onClick={() => onSelectScene(scene.id)}
                className={`h-10 px-3 rounded-xl border text-left shrink-0 transition-colors cursor-pointer ${
                  isSel
                    ? 'border-blue-500 bg-blue-950/60 text-white'
                    : hasClip
                      ? 'border-emerald-700/60 bg-emerald-950/25 text-slate-200'
                      : 'border-slate-800 bg-[#0B0F18] text-slate-400'
                }`}
              >
                <div className="text-[11px] font-semibold tabular-nums">
                  S{String(scene.sceneNumber).padStart(2, '0')} · {offset?.effectiveDuration ?? scene.durationSeconds}s
                </div>
              </button>

              {idx < scenes.length - 1 && (
                <button
                  type="button"
                  onClick={() =>
                    onUpdateTransition(
                      scene.id,
                      scene.transitionAfter === 'cut' ? 'crossfade' : 'cut',
                    )
                  }
                  className={`h-7 px-2 rounded-lg border text-[10px] font-medium shrink-0 cursor-pointer flex items-center gap-1 ${
                    scene.transitionAfter === 'crossfade'
                      ? 'bg-blue-950/60 border-blue-500/50 text-blue-300'
                      : 'bg-[#0B0F18] border-slate-800 text-slate-400'
                  }`}
                >
                  <Sparkles className="h-2.5 w-2.5" />
                  <span>{scene.transitionAfter === 'crossfade' ? 'Fade' : 'Cut'}</span>
                </button>
              )}
            </React.Fragment>
          );
        })}
      </div>

      {/* Selected Clip Trim Sliders */}
      {selectedScene && selectedScene.videoUrl && (
        <div className="pt-2 border-t border-slate-800/80 flex flex-col sm:flex-row sm:items-center gap-3 text-[11px] text-slate-400">
          <span className="flex items-center gap-1.5 text-slate-200 font-medium shrink-0">
            <Scissors className="h-3.5 w-3.5 text-blue-400" />
            Trim S{selectedScene.sceneNumber}: {selectedScene.trimStart.toFixed(1)}s – {selectedScene.trimEnd.toFixed(1)}s
          </span>
          <div className="flex-1 grid grid-cols-2 gap-3">
            <input
              type="range"
              aria-label="Trim start"
              min={0}
              max={Math.max(0, selectedScene.durationSeconds - 1)}
              step={0.5}
              value={selectedScene.trimStart}
              onChange={(e) => {
                const c = clampSceneTrim(
                  selectedScene.durationSeconds,
                  Number(e.target.value),
                  selectedScene.trimEnd,
                );
                onUpdateSceneTrim(selectedScene.id, c.trimStart, c.trimEnd);
              }}
              className="accent-blue-500"
            />
            <input
              type="range"
              aria-label="Trim end"
              min={1}
              max={selectedScene.durationSeconds}
              step={0.5}
              value={selectedScene.trimEnd}
              onChange={(e) => {
                const c = clampSceneTrim(
                  selectedScene.durationSeconds,
                  selectedScene.trimStart,
                  Number(e.target.value),
                );
                onUpdateSceneTrim(selectedScene.id, c.trimStart, c.trimEnd);
              }}
              className="accent-blue-500"
            />
          </div>
        </div>
      )}
    </section>
  );
};
