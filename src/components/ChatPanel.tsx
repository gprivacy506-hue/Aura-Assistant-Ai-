import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Copy,
  Check,
  Volume2,
  Square,
  FileText,
  Mic,
  AudioLines,
  ChevronDown,
  RotateCcw,
  Loader2,
} from 'lucide-react';
import type { ChatMessage, ChatResponseStatus } from '../types/assistant';

interface ChatPanelProps {
  messages: ChatMessage[];
  assistantName: string;
  isStreaming: boolean;
  responseStatus?: ChatResponseStatus;
  speakingMessageId: string | null;
  loadingTtsMessageId?: string | null;
  compactDensity?: boolean;
  onSpeakMessage: (message: ChatMessage) => void;
  onStopSpeaking: () => void;
  onSelectSuggestion: (prompt: string) => void;
  onRetryLast: () => void;
  onCollapseChat: () => void;
}

const STARTER_PROMPTS = [
  'आपके क्रिएटर और ओनर कौन हैं? (Who is your creator?)',
  'अंसार की पहचान और उनकी तस्वीरों के बारे में बताएं',
  'Summarize my priorities for today',
  'Help me plan a productive day',
];

interface ChatMessageItemProps {
  msg: ChatMessage;
  assistantName: string;
  isStreaming: boolean;
  responseStatus: ChatResponseStatus;
  isSpeakingThis: boolean;
  isLoadingTts: boolean;
  isCopied: boolean;
  onCopy: (id: string, text: string) => void;
  onSpeakMessage: (message: ChatMessage) => void;
  onStopSpeaking: () => void;
  onRetryLast: () => void;
}

const ChatMessageItem = React.memo<ChatMessageItemProps>(
  ({
    msg,
    assistantName,
    isStreaming,
    responseStatus,
    isSpeakingThis,
    isLoadingTts,
    isCopied,
    onCopy,
    onSpeakMessage,
    onStopSpeaking,
    onRetryLast,
  }) => {
    const isUser = msg.role === 'user';

    return (
      <div className={`flex flex-col ${isUser ? 'items-end' : 'items-start'}`}>
        <div className="flex items-center gap-2 mb-1 px-1 text-[11px] text-slate-500 dark:text-slate-400">
          <span className="font-medium">{isUser ? 'You' : assistantName}</span>
          {msg.mode === 'voice' && (
            <span className="inline-flex items-center gap-1">
              <Mic className="h-3 w-3" /> Voice
            </span>
          )}
          {msg.mode === 'live' && (
            <span className="inline-flex items-center gap-1">
              <AudioLines className="h-3 w-3" /> Live
            </span>
          )}
        </div>

        <div
          className={`max-w-[88%] sm:max-w-[78%] rounded-2xl px-4 py-3 text-sm leading-relaxed whitespace-pre-wrap break-words ${
            isUser
              ? 'bg-blue-600 text-white rounded-br-md shadow-sm'
              : msg.isError
                ? 'bg-red-50 dark:bg-red-950/80 border border-red-200 dark:border-red-900/60 text-red-800 dark:text-red-200 rounded-bl-md'
                : 'bg-white dark:bg-[#131924] border border-slate-200/80 dark:border-slate-800/80 text-slate-800 dark:text-slate-100 rounded-bl-md shadow-sm'
          }`}
        >
          {msg.attachments && msg.attachments.length > 0 && (
            <div className="mb-2.5 flex flex-wrap gap-2">
              {msg.attachments.map((att) =>
                att.kind === 'image' && att.previewUrl ? (
                  <img
                    key={att.id}
                    src={att.previewUrl}
                    alt={att.name}
                    className="max-h-44 rounded-xl object-cover border border-white/20"
                  />
                ) : (
                  <div
                    key={att.id}
                    className="inline-flex items-center gap-2 px-2.5 py-1.5 rounded-xl bg-black/10 dark:bg-white/10 text-xs"
                  >
                    <FileText className="h-3.5 w-3.5 shrink-0" />
                    <span className="truncate max-w-[180px]">{att.name}</span>
                  </div>
                ),
              )}
            </div>
          )}

          {(!msg.attachments || msg.attachments.length === 0) &&
            msg.attachmentNames &&
            msg.attachmentNames.length > 0 && (
              <div className="mb-2 flex flex-wrap gap-1.5">
                {msg.attachmentNames.map((name, idx) => (
                  <span
                    key={`${msg.id}-att-${idx}`}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-black/10 dark:bg-white/10 text-xs"
                  >
                    <FileText className="h-3 w-3" />
                    {name}
                  </span>
                ))}
              </div>
            )}

          {msg.content ||
            (isStreaming && !isUser
              ? responseStatus === 'sending'
                ? 'Sending...'
                : 'Thinking...'
              : '')}
        </div>

        {!isUser && msg.content && (
          <div className="flex items-center gap-1 mt-1 px-1">
            <button
              type="button"
              onClick={() => onCopy(msg.id, msg.content)}
              aria-label="Copy response"
              className="min-h-[34px] px-2 rounded-lg inline-flex items-center gap-1 text-xs text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
            >
              {isCopied ? (
                <>
                  <Check className="h-3.5 w-3.5 text-emerald-600" />
                  <span>Copied</span>
                </>
              ) : (
                <>
                  <Copy className="h-3.5 w-3.5" />
                  <span>Copy</span>
                </>
              )}
            </button>

            <button
              type="button"
              disabled={isLoadingTts}
              onClick={() => (isSpeakingThis ? onStopSpeaking() : onSpeakMessage(msg))}
              aria-label={
                isLoadingTts
                  ? 'Preparing voice audio'
                  : isSpeakingThis
                    ? 'Stop speaking'
                    : 'Read response aloud'
              }
              className="min-h-[34px] px-2 rounded-lg inline-flex items-center gap-1 text-xs text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer disabled:opacity-60"
            >
              {isLoadingTts ? (
                <>
                  <Loader2 className="h-3.5 w-3.5 animate-spin text-blue-600 dark:text-blue-400" />
                  <span>Loading...</span>
                </>
              ) : isSpeakingThis ? (
                <>
                  <Square className="h-3 w-3 fill-current text-blue-600 dark:text-blue-400" />
                  <span>Stop</span>
                </>
              ) : (
                <>
                  <Volume2 className="h-3.5 w-3.5" />
                  <span>Speak</span>
                </>
              )}
            </button>

            {msg.isError && (
              <button
                type="button"
                onClick={onRetryLast}
                className="min-h-[34px] px-2 rounded-lg inline-flex items-center gap-1 text-xs text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40 cursor-pointer"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                <span>Retry</span>
              </button>
            )}
          </div>
        )}
      </div>
    );
  },
);

const ChatPanelInner: React.FC<ChatPanelProps> = ({
  messages,
  assistantName,
  isStreaming,
  responseStatus = 'idle',
  speakingMessageId,
  loadingTtsMessageId = null,
  compactDensity = false,
  onSpeakMessage,
  onStopSpeaking,
  onSelectSuggestion,
  onRetryLast,
  onCollapseChat,
}) => {
  const scrollEndRef = useRef<HTMLDivElement | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const lastMessage = messages[messages.length - 1];
  const lastMsgLen = lastMessage?.content?.length ?? 0;

  useEffect(() => {
    scrollEndRef.current?.scrollIntoView({ behavior: isStreaming ? 'auto' : 'smooth' });
  }, [messages.length, lastMsgLen, isStreaming]);

  const handleCopy = useCallback(async (id: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(id);
      setTimeout(() => setCopiedId((curr) => (curr === id ? null : curr)), 1600);
    } catch {
      // Clipboard fallback ignored cleanly
    }
  }, []);

  const statusLabel =
    responseStatus === 'sending'
      ? 'Sending...'
      : responseStatus === 'thinking'
        ? 'Thinking...'
        : responseStatus === 'generating'
          ? 'Generating...'
          : responseStatus === 'completed'
            ? 'Completed'
            : responseStatus === 'error'
              ? 'Error'
              : null;

  return (
    <div className="relative flex-1 flex flex-col min-h-0 w-full max-w-3xl mx-auto">
      <div className="relative z-20 flex items-center justify-between px-4 sm:px-6 pt-2.5 pb-2 bg-gradient-to-b from-[#F8FAFC] via-[#F8FAFC]/90 to-transparent dark:from-[#090C12] dark:via-[#090C12]/90 dark:to-transparent">
        <div className="flex items-center gap-2.5 min-w-0">
          <span className="text-xs font-medium text-slate-600 dark:text-slate-300">
            Conversation · {messages.length} {messages.length === 1 ? 'message' : 'messages'}
          </span>
          {statusLabel && (
            <span
              role="status"
              aria-live="polite"
              className={`text-xs font-medium ${
                responseStatus === 'error'
                  ? 'text-red-600 dark:text-red-400'
                  : responseStatus === 'completed'
                    ? 'text-emerald-600 dark:text-emerald-400'
                    : 'text-blue-600 dark:text-blue-400'
              }`}
            >
              · {statusLabel}
            </span>
          )}
        </div>
        <button
          type="button"
          onClick={onCollapseChat}
          aria-label="Minimize chat to orb view"
          className="inline-flex items-center gap-1 min-h-[34px] px-3 rounded-full text-xs font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-[#131924] border border-slate-200/80 dark:border-slate-700/80 hover:bg-slate-50 dark:hover:bg-[#1A2230] transition-colors cursor-pointer shrink-0 shadow-xs"
        >
          <ChevronDown className="h-3.5 w-3.5" />
          <span>Orb View</span>
        </button>
      </div>

      <div className="relative flex-1 min-h-0">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute top-0 left-0 right-0 h-8 z-10 bg-gradient-to-b from-[#F8FAFC]/90 to-transparent dark:from-[#090C12]/90 dark:to-transparent"
        />
        <div
          aria-hidden="true"
          className="pointer-events-none absolute bottom-0 left-0 right-0 h-5 z-10 bg-gradient-to-t from-[#F8FAFC]/80 to-transparent dark:from-[#090C12]/80 dark:to-transparent"
        />

        <div
          className={`h-full overflow-y-auto px-4 sm:px-6 pt-4 pb-6 overscroll-contain ${
            compactDensity ? 'space-y-3' : 'space-y-5'
          }`}
        >
          {messages.length === 0 ? (
            <div className="py-10 text-center">
              <p className="text-sm text-slate-600 dark:text-slate-300 mb-5">
                Start typing, tap the microphone, or attach a file to talk with {assistantName}.
              </p>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 max-w-xl mx-auto">
                {STARTER_PROMPTS.map((prompt) => (
                  <button
                    key={prompt}
                    type="button"
                    onClick={() => onSelectSuggestion(prompt)}
                    className="min-h-[46px] px-4 py-2.5 rounded-2xl text-left text-sm text-slate-700 dark:text-slate-200 bg-white dark:bg-[#131924] border border-slate-200/80 dark:border-slate-800/80 hover:border-blue-400 dark:hover:border-blue-500/60 transition-colors cursor-pointer"
                  >
                    {prompt}
                  </button>
                ))}
              </div>
            </div>
          ) : (
            messages.map((msg) => (
              <ChatMessageItem
                key={msg.id}
                msg={msg}
                assistantName={assistantName}
                isStreaming={isStreaming}
                responseStatus={responseStatus}
                isSpeakingThis={speakingMessageId === msg.id}
                isLoadingTts={loadingTtsMessageId === msg.id}
                isCopied={copiedId === msg.id}
                onCopy={handleCopy}
                onSpeakMessage={onSpeakMessage}
                onStopSpeaking={onStopSpeaking}
                onRetryLast={onRetryLast}
              />
            ))
          )}
          <div ref={scrollEndRef} />
        </div>
      </div>
    </div>
  );
};

export const ChatPanel = React.memo(ChatPanelInner);
