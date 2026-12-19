import React from 'react';
import {
  Check,
  Clapperboard,
  FastForward,
  Image as ImageIcon,
  Loader2,
  Mic,
  RefreshCw,
  Trash2,
} from 'lucide-react';
import type { StoryboardScene, VideoAspectRatio } from '../types';

interface SceneCardProps {
  scene: StoryboardScene;
  isSelected: boolean;
  aspectRatio: VideoAspectRatio;
  onSelect: () => void;
  onUpdate: (patch: Partial<StoryboardScene>) => void;
  onDelete: () => void;
  onGenerateKeyframe: () => void;
  onApproveKeyframe: () => void;
  onGenerateVideo: () => void;
  onExtendClip: () => void;
  onGenerateVoice: () => void;
}

export const SceneCard: React.FC<SceneCardProps> = ({
  scene,
  isSelected,
  aspectRatio,
  onSelect,
  onUpdate,
  onDelete,
  onGenerateKeyframe,
  onApproveKeyframe,
  onGenerateVideo,
  onExtendClip,
  onGenerateVoice,
}) => {
  const isBusy = scene.keyframeStatus === 'generating' || scene.videoStatus === 'generating';

  return (
    <article
      onClick={onSelect}
      className={`rounded-2xl bg-[#131824] border transition-colors p-3 flex flex-col gap-2.5 cursor-pointer ${
        isSelected
          ? 'border-blue-500 ring-1 ring-blue-500/40'
          : 'border-slate-800/90 hover:border-slate-700'
      }`}
    >
      {/* Header */}
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs font-medium text-slate-300 tabular-nums">
          Scene {String(scene.sceneNumber).padStart(2, '0')} · {scene.durationSeconds}s
        </span>
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            onDelete();
          }}
          aria-label={`Remove scene ${scene.sceneNumber}`}
          className="h-7 w-7 rounded-lg text-slate-500 hover:text-red-400 hover:bg-red-950/40 flex items-center justify-center transition-colors cursor-pointer"
        >
          <Trash2 className="h-3.5 w-3.5" />
        </button>
      </div>

      {/* Media Preview */}
      <div
        className={`relative rounded-xl overflow-hidden bg-[#090D16] border border-slate-800/80 flex items-center justify-center ${
          aspectRatio === '9:16' ? 'aspect-[9/16] max-h-56 mx-auto w-32' : 'aspect-video w-full'
        }`}
      >
        {scene.videoUrl ? (
          <video
            src={scene.videoUrl}
            controls
            playsInline
            onClick={(e) => e.stopPropagation()}
            className="w-full h-full object-cover"
          />
        ) : scene.keyframeUrl ? (
          <img
            src={scene.keyframeUrl}
            alt={`Scene ${scene.sceneNumber}`}
            className="w-full h-full object-cover"
          />
        ) : (
          <span className="text-[11px] text-slate-500 px-3 text-center">
            {scene.cameraAngle || 'Tap Preview Frame'}
          </span>
        )}

        {isBusy && (
          <div className="absolute inset-0 bg-slate-950/75 flex flex-col items-center justify-center gap-1.5 text-xs text-slate-200 px-2 text-center">
            <Loader2 className="h-5 w-5 animate-spin text-blue-400" />
            <span>
              {scene.videoStatus === 'generating' ? 'Generating video...' : 'Generating frame...'}
            </span>
          </div>
        )}
      </div>

      {/* Error */}
      {(scene.videoError || scene.keyframeError || scene.voiceoverError) && (
        <div className="rounded-lg bg-red-950/50 border border-red-900/60 px-2.5 py-1.5 text-[11px] text-red-300">
          {scene.videoError || scene.keyframeError || scene.voiceoverError}
        </div>
      )}

      {/* Editable Prompt & Narration */}
      <div className="space-y-1.5" onClick={(e) => e.stopPropagation()}>
        <textarea
          rows={2}
          value={scene.visualPrompt}
          onChange={(e) => onUpdate({ visualPrompt: e.target.value })}
          placeholder="Visual scene description..."
          aria-label={`Visual prompt for scene ${scene.sceneNumber}`}
          className="w-full px-2.5 py-1.5 rounded-lg bg-[#0B0F18] border border-slate-800/90 text-xs text-slate-200 resize-none focus:outline-none focus:border-blue-500 leading-relaxed"
        />
        {scene.narrationLine !== undefined && (
          <input
            type="text"
            value={scene.narrationLine}
            onChange={(e) => onUpdate({ narrationLine: e.target.value })}
            placeholder="Optional voiceover / lyric caption..."
            aria-label={`Caption for scene ${scene.sceneNumber}`}
            className="w-full h-8 px-2.5 rounded-lg bg-[#0B0F18] border border-slate-800/90 text-xs text-slate-300 placeholder-slate-500 focus:outline-none focus:border-blue-500"
          />
        )}
      </div>

      {/* Focused Next-Step Actions */}
      <div
        className="flex flex-wrap items-center gap-1.5 pt-1"
        onClick={(e) => e.stopPropagation()}
      >
        {!scene.videoUrl && (
          <button
            type="button"
            disabled={isBusy}
            onClick={onGenerateKeyframe}
            className="px-2.5 py-1.5 rounded-lg bg-[#1A2233] hover:bg-slate-800 disabled:opacity-40 text-slate-200 text-[11px] font-medium flex items-center gap-1 cursor-pointer"
          >
            {scene.keyframeUrl ? <RefreshCw className="h-3 w-3" /> : <ImageIcon className="h-3 w-3 text-blue-400" />}
            <span>{scene.keyframeUrl ? 'Redo Frame' : 'Preview Frame'}</span>
          </button>
        )}

        {scene.keyframeUrl && scene.keyframeStatus !== 'approved' && !scene.videoUrl && (
          <button
            type="button"
            onClick={onApproveKeyframe}
            className="px-2.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-[11px] font-medium flex items-center gap-1 cursor-pointer"
          >
            <Check className="h-3 w-3" />
            <span>Approve</span>
          </button>
        )}

        <button
          type="button"
          disabled={isBusy}
          onClick={onGenerateVideo}
          className="px-2.5 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 disabled:bg-slate-800 disabled:text-slate-500 text-white text-[11px] font-medium flex items-center gap-1 cursor-pointer"
        >
          <Clapperboard className="h-3 w-3" />
          <span>{scene.videoUrl ? 'Regenerate Video' : 'Create Video'}</span>
        </button>

        {scene.videoUrl && (
          <button
            type="button"
            disabled={isBusy}
            onClick={onExtendClip}
            className="px-2.5 py-1.5 rounded-lg bg-[#1C2436] hover:bg-slate-700 border border-blue-500/40 text-blue-300 text-[11px] font-medium flex items-center gap-1 cursor-pointer"
          >
            <FastForward className="h-3 w-3" />
            <span>Extend Clip</span>
          </button>
        )}

        {scene.narrationLine.trim() && (
          <button
            type="button"
            disabled={scene.voiceoverStatus === 'generating'}
            onClick={onGenerateVoice}
            className="px-2.5 py-1.5 rounded-lg bg-[#1A2233] hover:bg-slate-800 disabled:opacity-40 text-slate-200 text-[11px] font-medium flex items-center gap-1 cursor-pointer"
          >
            {scene.voiceoverStatus === 'generating' ? (
              <Loader2 className="h-3 w-3 animate-spin" />
            ) : (
              <Mic className="h-3 w-3 text-emerald-400" />
            )}
            <span>{scene.voiceoverUrl ? 'Voice Ready' : 'Voice'}</span>
          </button>
        )}
      </div>

      {scene.voiceoverUrl && (
        <audio
          controls
          src={scene.voiceoverUrl}
          onClick={(e) => e.stopPropagation()}
          className="w-full h-7"
        />
      )}
    </article>
  );
};
