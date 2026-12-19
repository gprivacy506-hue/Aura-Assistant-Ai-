import React, { useEffect, useId, useRef, useState } from 'react';
import { Check, ChevronDown, Lock, X } from 'lucide-react';

export interface FloatingSelectOption {
  value: string;
  label: string;
  description?: string;
  badge?: string;
  locked?: boolean;
}

interface SettingsFloatingSelectProps {
  id: string;
  label: string;
  popupTitle?: string;
  popupSubtitle?: string;
  value: string;
  options: readonly FloatingSelectOption[];
  onChange: (value: string) => void;
  headerRight?: React.ReactNode;
  triggerSuffix?: React.ReactNode;
  renderOptionAction?: (option: FloatingSelectOption, isSelected: boolean) => React.ReactNode;
}

export const SettingsFloatingSelect: React.FC<SettingsFloatingSelectProps> = ({
  id,
  label,
  popupTitle,
  popupSubtitle,
  value,
  options,
  onChange,
  headerRight,
  triggerSuffix,
  renderOptionAction,
}) => {
  const [open, setOpen] = useState(false);
  const [openUpward, setOpenUpward] = useState(false);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const listboxId = useId();

  const selectedOption =
    options.find((opt) => opt.value === value) ?? options[0];

  const handleToggle = () => {
    if (!open && triggerRef.current && typeof window !== 'undefined') {
      const rect = triggerRef.current.getBoundingClientRect();
      const spaceBelow = window.innerHeight - rect.bottom;
      const spaceAbove = rect.top;
      setOpenUpward(spaceBelow < 290 && spaceAbove > spaceBelow);
    }
    setOpen((prev) => !prev);
  };

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        setOpen(false);
        triggerRef.current?.focus();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open]);

  return (
    <div ref={containerRef} className="relative">
      <div className="flex items-center justify-between gap-2 mb-1.5">
        <label
          htmlFor={id}
          className="text-xs font-medium text-slate-400"
        >
          {label}
        </label>
        {headerRight}
      </div>

      <div className="flex items-center gap-2">
        <button
          ref={triggerRef}
          id={id}
          type="button"
          aria-haspopup="listbox"
          aria-expanded={open}
          aria-controls={open ? listboxId : undefined}
          onClick={handleToggle}
          className={`flex-1 min-w-0 min-h-[46px] px-3.5 py-2 rounded-xl bg-[#161D2C] border text-left flex items-center justify-between gap-2.5 transition-colors cursor-pointer focus:outline-none focus:ring-2 focus:ring-blue-500 ${
            open
              ? 'border-blue-500/80 bg-[#1A2234]'
              : 'border-slate-700/80 hover:border-slate-600'
          }`}
        >
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1.5 min-w-0">
              <span className="text-sm font-medium text-slate-100 truncate">
                {selectedOption?.label ?? value}
              </span>
              {selectedOption?.badge && (
                <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[9px] font-mono uppercase bg-slate-800 text-slate-300 border border-slate-700 shrink-0">
                  {selectedOption.locked && <Lock className="h-2.5 w-2.5" />}
                  <span>{selectedOption.badge}</span>
                </span>
              )}
            </div>
            {selectedOption?.description && (
              <div className="text-[11px] text-slate-400 truncate mt-0.5">
                {selectedOption.description}
              </div>
            )}
          </div>
          <ChevronDown
            className={`h-4 w-4 text-slate-400 shrink-0 transition-transform duration-150 ${
              open ? 'rotate-180 text-blue-400' : ''
            }`}
          />
        </button>

        {triggerSuffix}
      </div>

      {open && (
        <>
          <div
            className="fixed inset-0 z-40 bg-black/50 backdrop-blur-[2px]"
            onClick={() => setOpen(false)}
            aria-hidden="true"
          />

          <div
            id={listboxId}
            role="listbox"
            aria-label={popupTitle || label}
            className={`aura-popup-enter fixed inset-x-4 top-1/2 -translate-y-1/2 sm:translate-y-0 sm:inset-x-auto sm:left-0 sm:right-0 sm:w-full z-50 rounded-2xl bg-[#111622] border border-slate-700/80 shadow-2xl shadow-black/70 p-2.5 text-white ${
              openUpward
                ? 'sm:top-auto sm:bottom-full sm:mb-2'
                : 'sm:top-full sm:mt-2'
            }`}
          >
            <div className="flex items-center justify-between px-2.5 py-1.5 mb-1.5 border-b border-slate-800">
              <span className="text-[11px] font-semibold text-slate-300 uppercase tracking-wider truncate">
                {popupTitle || label}
              </span>
              <div className="flex items-center gap-2 shrink-0">
                {popupSubtitle && (
                  <span className="text-[10px] text-slate-500 font-mono">
                    {popupSubtitle}
                  </span>
                )}
                <button
                  type="button"
                  onClick={() => setOpen(false)}
                  aria-label={`Close ${label} menu`}
                  className="sm:hidden h-7 w-7 rounded-full flex items-center justify-center text-slate-400 hover:text-white hover:bg-slate-800 cursor-pointer"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>

            <div className="space-y-0.5 max-h-[60vh] sm:max-h-72 overflow-y-auto pr-0.5">
              {options.map((opt) => {
                const isSelected = opt.value === value;
                return (
                  <div
                    key={opt.value}
                    className={`w-full rounded-xl flex items-center justify-between gap-1.5 transition-colors ${
                      isSelected
                        ? 'bg-blue-600 text-white font-semibold'
                        : 'text-slate-300 hover:bg-slate-800/80'
                    }`}
                  >
                    <button
                      type="button"
                      role="option"
                      aria-selected={isSelected}
                      onClick={() => {
                        onChange(opt.value);
                        setOpen(false);
                      }}
                      className="flex-1 min-w-0 px-3 py-2.5 flex items-center justify-between gap-2 text-left text-xs cursor-pointer"
                    >
                      <div className="min-w-0 pr-1">
                        <div className="flex items-center gap-1.5">
                          <span className="truncate text-[13px]">{opt.label}</span>
                          {opt.badge && (
                            <span
                              className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[9px] font-mono uppercase shrink-0 ${
                                isSelected
                                  ? 'bg-white/20 text-white'
                                  : 'bg-slate-800 text-slate-400 border border-slate-700'
                              }`}
                            >
                              {opt.locked && <Lock className="h-2.5 w-2.5" />}
                              <span>{opt.badge}</span>
                            </span>
                          )}
                        </div>
                        {opt.description && (
                          <div
                            className={`text-[11px] truncate mt-0.5 ${
                              isSelected ? 'text-blue-100 font-normal' : 'text-slate-400 font-normal'
                            }`}
                          >
                            {opt.description}
                          </div>
                        )}
                      </div>

                      {!renderOptionAction && (
                        isSelected ? (
                          <Check className="h-4 w-4 shrink-0" />
                        ) : opt.locked ? (
                          <Lock className="h-3.5 w-3.5 text-slate-500 shrink-0" />
                        ) : null
                      )}
                    </button>

                    {renderOptionAction && (
                      <div className="pr-2 flex items-center gap-1.5 shrink-0">
                        {renderOptionAction(opt, isSelected)}
                        {isSelected && <Check className="h-4 w-4 shrink-0" />}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        </>
      )}
    </div>
  );
};
