import React, { useEffect, useRef, useState } from 'react';
import { Loader2, SlidersHorizontal, Sparkles, X } from 'lucide-react';
import type { EntryDimensionScores, SensationDimensionKey } from '../types/note';
import { NEGATIVE_SPLIT_GRADIENT } from '../utils/noteColors';
import {
  SENSATION_DIMENSIONS,
  formatSensationScore,
  getSensationScoreVisual,
  roundSensationScore,
} from '../utils/sensationDimensions';

interface SensationScoreSelectorProps {
  scores: EntryDimensionScores;
  previousScores?: EntryDimensionScores;
  fallbackScores?: EntryDimensionScores;
  allowAutoReset?: boolean;
  disabled?: boolean;
  compact?: boolean;
  onChange: (nextScores: EntryDimensionScores) => void;
  onRecalculateSensationsAi?: () => void;
  canRecalculateSensationsAi?: boolean;
  recalculatingSensations?: boolean;
}

const PRINCIPAL_STOPS: ReadonlyArray<{
  score: number;
  label: string;
  title: string;
  background: string;
}> = [
  {
    score: -2,
    label: '-2',
    title: 'Malissimo (-2 · Rosso / Antracita)',
    background: NEGATIVE_SPLIT_GRADIENT,
  },
  {
    score: -1,
    label: '-1',
    title: 'Male (-1 · Rosso chiaro)',
    background: '#FB7185',
  },
  {
    score: 0,
    label: '0',
    title: 'Normale (0 · Ambra)',
    background: '#F59E0B',
  },
  {
    score: 1,
    label: '+1',
    title: 'Abbastanza bene (+1 · Celeste chiaro)',
    background: '#7DD3FC',
  },
  {
    score: 2,
    label: '+2',
    title: 'Contento (+2 · Celeste)',
    background: '#0EA5E9',
  },
];

interface ActiveBarState {
  dimKey: SensationDimensionKey;
  leftPx: number;
  topPx: number;
  widthPx: number;
  previewScore: number;
  startX: number;
  startY: number;
  startTime: number;
  moved: boolean;
  stickyOpen: boolean;
}

function clientXToScore(clientX: number, barLeftPx: number, barWidthPx: number): number {
  const trackPad = 18;
  const usableW = Math.max(40, barWidthPx - trackPad * 2);
  const ratio = Math.max(0, Math.min(1, (clientX - (barLeftPx + trackPad)) / usableW));
  const raw = -2 + ratio * 4;
  // Gentle snap near the 5 main integer stops so exact stops AND intermediate decimals both feel great
  for (const stop of [-2, -1, 0, 1, 2]) {
    if (Math.abs(raw - stop) <= 0.065) {
      return stop;
    }
  }
  return roundSensationScore(raw);
}

export const SensationScoreSelector: React.FC<SensationScoreSelectorProps> = ({
  scores,
  previousScores,
  fallbackScores,
  allowAutoReset = true,
  disabled = false,
  compact = false,
  onChange,
  onRecalculateSensationsAi,
  canRecalculateSensationsAi = false,
  recalculatingSensations = false,
}) => {
  const [activeBar, setActiveBar] = useState<ActiveBarState | null>(null);
  const activeBarRef = useRef<ActiveBarState | null>(null);
  activeBarRef.current = activeBar;

  const scoresRef = useRef(scores);
  scoresRef.current = scores;

  const commitScore = (dimKey: SensationDimensionKey, score: number) => {
    const rounded = roundSensationScore(score);
    onChange({
      ...scoresRef.current,
      [dimKey]: rounded,
    });
  };

  const resetDimensionToAuto = (dimKey: SensationDimensionKey) => {
    const next = { ...scoresRef.current };
    delete next[dimKey];
    onChange(next);
  };

  useEffect(() => {
    if (!activeBar) return;

    const handleGlobalMove = (e: PointerEvent) => {
      const cur = activeBarRef.current;
      if (!cur || cur.stickyOpen) return;
      const dist = Math.hypot(e.clientX - cur.startX, e.clientY - cur.startY);
      const nextScore = clientXToScore(e.clientX, cur.leftPx, cur.widthPx);
      setActiveBar((prev) =>
        prev
          ? {
              ...prev,
              moved: prev.moved || dist > 5,
              previewScore: nextScore,
            }
          : null
      );
    };

    const handleGlobalUp = (e: PointerEvent) => {
      const cur = activeBarRef.current;
      if (!cur) return;
      if (cur.stickyOpen) return;

      const dist = Math.hypot(e.clientX - cur.startX, e.clientY - cur.startY);
      const elapsed = Date.now() - cur.startTime;
      // Quick tap without sliding keeps the bar open so user can tap any point on it;
      // pressing/holding and sliding commits directly on release!
      if (!cur.moved && dist <= 5 && elapsed < 190) {
        setActiveBar((prev) => (prev ? { ...prev, stickyOpen: true } : null));
        return;
      }

      const finalScore = clientXToScore(e.clientX, cur.leftPx, cur.widthPx);
      commitScore(cur.dimKey, finalScore);
      setActiveBar(null);
    };

    window.addEventListener('pointermove', handleGlobalMove, true);
    window.addEventListener('pointerup', handleGlobalUp, true);
    window.addEventListener('pointercancel', handleGlobalUp, true);
    return () => {
      window.removeEventListener('pointermove', handleGlobalMove, true);
      window.removeEventListener('pointerup', handleGlobalUp, true);
      window.removeEventListener('pointercancel', handleGlobalUp, true);
    };
  }, [Boolean(activeBar)]);

  const openBarForButton = (
    dimKey: SensationDimensionKey,
    currentVal: number,
    btnEl: HTMLElement,
    clientX: number,
    clientY: number
  ) => {
    if (disabled) return;
    const rect = btnEl.getBoundingClientRect();
    const vw = typeof window !== 'undefined' ? window.innerWidth : 390;
    const barW = Math.min(256, Math.max(210, vw - 24));
    const centerX = rect.left + rect.width / 2;
    const leftPx = Math.max(12, Math.min(vw - barW - 12, centerX - barW / 2));
    const topPx = Math.max(12, rect.top - 58);

    setActiveBar({
      dimKey,
      leftPx,
      topPx,
      widthPx: barW,
      previewScore: currentVal,
      startX: clientX,
      startY: clientY,
      startTime: Date.now(),
      moved: false,
      stickyOpen: false,
    });
  };

  return (
    <div className="space-y-1.5">
      <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1">
        <span className="flex items-center gap-1.5 text-xs font-medium text-[var(--app-text-muted)]">
          <SlidersHorizontal className="h-3.5 w-3.5 text-[var(--app-accent)] shrink-0" aria-hidden="true" />
          Punteggi 6 sensazioni
        </span>
        {onRecalculateSensationsAi ? (
          <button
            type="button"
            disabled={disabled || recalculatingSensations || !canRecalculateSensationsAi}
            onClick={onRecalculateSensationsAi}
            title={
              canRecalculateSensationsAi
                ? 'Ricalcola solo le sensazioni dal testo con AI'
                : 'Serve un testo per calcolare le sensazioni con AI'
            }
            className="inline-flex items-center gap-1 rounded-lg border border-[var(--app-accent-soft-border)] bg-[var(--app-accent-soft)] px-2 py-0.5 text-[11px] font-semibold text-[var(--app-accent-text)] hover:border-[var(--app-accent)] disabled:opacity-40 transition-colors"
          >
            {recalculatingSensations ? (
              <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
            ) : (
              <Sparkles className="h-3 w-3" aria-hidden="true" />
            )}
            <span>Ricalcola sensazioni</span>
          </button>
        ) : (
          <span className="text-[10.5px] text-[var(--app-text-subtle)]">
            Seleziona solo ciò che vuoi tracciare (le altre restano invariate)
          </span>
        )}
      </div>
      {onRecalculateSensationsAi && (
        <p className="text-[10px] text-[var(--app-text-subtle)]">
          Seleziona solo quelle da tracciare (le non selezionate restano invariate)
          {!canRecalculateSensationsAi ? ' · Modificabili a mano' : ''}
        </p>
      )}

      <div className={`grid grid-cols-2 sm:grid-cols-3 ${compact ? 'gap-1.5' : 'gap-2'}`}>
        {SENSATION_DIMENSIONS.map((dim) => {
          const explicit = scores[dim.key];
          const hasExplicit = typeof explicit === 'number' && Number.isFinite(explicit);
          const prevVal = previousScores?.[dim.key];
          const hasPrev = typeof prevVal === 'number' && Number.isFinite(prevVal);
          const fallbackVal = fallbackScores?.[dim.key];
          const hasFallback = typeof fallbackVal === 'number' && Number.isFinite(fallbackVal);
          const effectiveVal = hasExplicit
            ? roundSensationScore(explicit)
            : hasPrev
              ? roundSensationScore(prevVal)
              : hasFallback
                ? roundSensationScore(fallbackVal)
                : 0;

          const isUnselected = !hasExplicit;
          const visual = getSensationScoreVisual(effectiveVal);
          const isOpenHere = activeBar?.dimKey === dim.key;
          const shownScore = isOpenHere ? activeBar.previewScore : effectiveVal;
          const shownVisual = isOpenHere ? getSensationScoreVisual(shownScore) : visual;

          const tileTitle = isUnselected
            ? hasPrev
              ? `${dim.label}: non selezionata (resta invariata da prec.: ${formatSensationScore(prevVal)}). Tocca per impostare.`
              : `${dim.label}: non selezionata (${dim.scaleHint}). Tocca per impostare.`
            : `${dim.label}: ${dim.scaleHint}`;

          return (
            <div
              key={dim.key}
              className="relative flex flex-col rounded-xl border border-[var(--app-border-soft)] bg-[var(--app-card-alt)] p-1.5"
              title={tileTitle}
            >
              <div className="flex items-center justify-between gap-1 px-0.5 mb-1">
                <span className="text-[10.5px] font-semibold text-[var(--app-text-muted)] truncate">
                  {dim.shortLabel}
                </span>
                {allowAutoReset && hasExplicit && !disabled && (
                  <button
                    type="button"
                    onClick={() => resetDimensionToAuto(dim.key)}
                    aria-label={`Lascia ${dim.label} non selezionata`}
                    title="Lascia non selezionata (invariata dalla volta precedente)"
                    className="h-3.5 w-3.5 inline-flex items-center justify-center rounded text-[var(--app-text-subtle)] hover:text-[var(--app-text)]"
                  >
                    <X className="h-2.5 w-2.5" aria-hidden="true" />
                  </button>
                )}
              </div>

              <button
                type="button"
                disabled={disabled}
                onPointerDown={(e) => {
                  e.preventDefault();
                  openBarForButton(dim.key, effectiveVal, e.currentTarget, e.clientX, e.clientY);
                }}
                aria-label={`Imposta punteggio ${dim.label}: ${
                  isUnselected
                    ? hasPrev
                      ? `Non selezionata, invariata (${formatSensationScore(prevVal)})`
                      : 'Non selezionata'
                    : formatSensationScore(shownScore)
                }`}
                className={`touch-none select-none min-h-[32px] w-full flex items-center justify-between gap-1.5 rounded-lg border px-2 py-1 text-xs font-semibold transition-all disabled:opacity-50 ${
                  isOpenHere
                    ? 'border-[var(--app-accent)] bg-[var(--app-card)] ring-2 ring-[var(--app-accent)]/40'
                    : isUnselected
                      ? 'border-dashed border-[var(--app-border)] bg-[var(--app-card)] text-[var(--app-text-muted)] hover:border-[var(--app-accent-soft-border)]'
                      : `${shownVisual.badgeBgClass} ${shownVisual.badgeBorderClass} hover:brightness-95`
                }`}
              >
                <span
                  className={`h-2.5 w-2.5 rounded-full border border-black/20 shrink-0 ${
                    isUnselected && !isOpenHere && hasPrev ? 'opacity-50' : ''
                  }`}
                  style={{
                    background:
                      isUnselected && !isOpenHere && !hasPrev
                        ? 'var(--app-border-soft)'
                        : shownVisual.background,
                  }}
                  aria-hidden="true"
                />
                <span
                  className={`font-mono text-[10.5px] font-bold tabular-nums truncate ${
                    isUnselected && !isOpenHere ? 'text-[var(--app-text-subtle)] font-medium' : ''
                  }`}
                  style={isUnselected && !isOpenHere ? undefined : { color: shownVisual.textColor }}
                >
                  {isUnselected && !isOpenHere
                    ? hasPrev
                      ? `inv. ${formatSensationScore(prevVal)}`
                      : 'Non sel.'
                    : formatSensationScore(shownScore)}
                </span>
              </button>
            </div>
          );
        })}
      </div>

      {/* Outward Floating Colored Horizontal Bar with 5 spaced principal score stops */}
      {activeBar && (
        <>
          {activeBar.stickyOpen && (
            <div
              className="fixed inset-0 z-50 bg-transparent"
              onClick={() => setActiveBar(null)}
              aria-hidden="true"
            />
          )}
          <div
            role="slider"
            aria-label={`Barra punteggio ${
              SENSATION_DIMENSIONS.find((d) => d.key === activeBar.dimKey)?.label || ''
            }`}
            aria-valuemin={-2}
            aria-valuemax={2}
            aria-valuenow={activeBar.previewScore}
            style={{
              left: `${activeBar.leftPx}px`,
              top: `${activeBar.topPx}px`,
              width: `${activeBar.widthPx}px`,
            }}
            onPointerDown={(e) => {
              e.stopPropagation();
              const nextScore = clientXToScore(e.clientX, activeBar.leftPx, activeBar.widthPx);
              setActiveBar((prev) =>
                prev ? { ...prev, previewScore: nextScore, stickyOpen: false, moved: true } : null
              );
            }}
            className="fixed z-[60] rounded-2xl border border-[var(--app-accent-soft-border)] bg-[var(--app-card)] px-3 py-2 shadow-2xl select-none touch-none"
          >
            {/* Floating Header + Live Value */}
            <div className="flex items-center justify-between gap-2 mb-1.5">
              <span className="text-[10px] font-bold text-[var(--app-text-muted)]">
                {SENSATION_DIMENSIONS.find((d) => d.key === activeBar.dimKey)?.label}
              </span>
              <span
                className="inline-flex items-center gap-1 rounded-md border px-1.5 py-0.5 font-mono text-[11px] font-bold tabular-nums"
                style={{
                  color: getSensationScoreVisual(activeBar.previewScore).textColor,
                  borderColor: 'var(--app-border-soft)',
                }}
              >
                <span
                  className="h-2 w-2 rounded-full border border-black/20"
                  style={{
                    background: getSensationScoreVisual(activeBar.previewScore).background,
                  }}
                />
                {formatSensationScore(activeBar.previewScore)}
              </span>
            </div>

            {/* Horizontal Gradient Rail + 5 Spaced Principal Score Stops */}
            <div className="relative flex items-center justify-between h-7 px-[6px]">
              {/* Connecting 5-stop gradient line */}
              <div
                aria-hidden="true"
                className="absolute left-[14px] right-[14px] top-1/2 -translate-y-1/2 h-2 rounded-full opacity-85"
                style={{
                  background:
                    'linear-gradient(90deg, #EF4444 0%, #3F3F46 12%, #FB7185 25%, #F59E0B 50%, #7DD3FC 75%, #0EA5E9 100%)',
                }}
              />

              {/* Active Sliding Thumb */}
              <div
                aria-hidden="true"
                style={{
                  left: `calc(${((activeBar.previewScore + 2) / 4) * 100}% )`,
                  background: getSensationScoreVisual(activeBar.previewScore).background,
                }}
                className="pointer-events-none absolute top-1/2 -translate-x-1/2 -translate-y-1/2 h-6 w-6 rounded-full border-2 border-white shadow-md ring-2 ring-[var(--app-accent)] transition-[left] duration-75"
              />

              {/* 5 Principal Stops in Order with Clear Spacing */}
              {PRINCIPAL_STOPS.map((stop) => (
                <button
                  key={stop.score}
                  type="button"
                  title={stop.title}
                  onClick={(e) => {
                    e.stopPropagation();
                    commitScore(activeBar.dimKey, stop.score);
                    setActiveBar(null);
                  }}
                  className="relative z-10 flex flex-col items-center justify-center focus:outline-none"
                >
                  <span
                    className="h-3.5 w-3.5 rounded-full border border-white/90 shadow-xs"
                    style={{ background: stop.background }}
                  />
                </button>
              ))}
            </div>

            {/* Numeric Stop Labels Below */}
            <div className="flex items-center justify-between px-[3px] mt-0.5">
              {PRINCIPAL_STOPS.map((stop) => (
                <span
                  key={stop.score}
                  className="font-mono text-[9px] font-bold text-[var(--app-text-subtle)] w-4 text-center tabular-nums"
                >
                  {stop.label}
                </span>
              ))}
            </div>
          </div>
        </>
      )}
    </div>
  );
};
