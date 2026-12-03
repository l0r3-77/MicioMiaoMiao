import type { NoteColor, NoteEntry } from '../types/note';
import { compareExtendedDayTimes, getExtendedDayMinutes } from './dateUtils';
import { NOTE_COLOR_LIST, NOTE_COLORS } from './noteColors';

const BASE_FREQUENCY_MINUTES = 45;
const EXTENDED_DAY_MIDNIGHT_MINUTES = 24 * 60; // 24:00
const EXTENDED_DAY_END_MINUTES = 29 * 60; // 05:00 next morning

/**
 * Computes time-and-frequency weights for entries belonging to a SINGLE day
 * (extended day 05:00 -> 04:59). Gaps never cross day boundaries.
 *
 * Returns a Map<entryId, weight> whose values sum to entries.length:
 * - Single-entry day => weight 1.0
 * - Multi-entry day => each entry gets BASE_FREQUENCY_MINUTES + duration until the
 *   next entry on the same day (or end-of-day tail for the final entry), normalized
 *   so total day weight equals entries.length (preserving both note frequency and
 *   time span / empty space between notes).
 */
export function computeDayTimeWeightedMap(entries: NoteEntry[]): Map<string, number> {
  const weights = new Map<string, number>();
  if (entries.length === 0) return weights;

  const sorted = [...entries].sort((a, b) => compareExtendedDayTimes(a.time, b.time));
  if (sorted.length === 1) {
    weights.set(sorted[0].id, 1);
    return weights;
  }

  const lastMin = getExtendedDayMinutes(sorted[sorted.length - 1].time);
  const dayEndMinutes = Math.min(
    EXTENDED_DAY_END_MINUTES,
    Math.max(EXTENDED_DAY_MIDNIGHT_MINUTES, lastMin + 120)
  );

  const rawWeights: Array<{ id: string; raw: number }> = [];
  let totalRaw = 0;

  let i = 0;
  while (i < sorted.length) {
    const curMin = getExtendedDayMinutes(sorted[i].time);
    let groupEnd = i + 1;
    while (groupEnd < sorted.length && getExtendedDayMinutes(sorted[groupEnd].time) === curMin) {
      groupEnd++;
    }
    const groupSize = groupEnd - i;
    const nextMin =
      groupEnd < sorted.length
        ? Math.max(curMin, getExtendedDayMinutes(sorted[groupEnd].time))
        : Math.max(curMin, dayEndMinutes);
    const sharedGap = Math.max(0, nextMin - curMin) / groupSize;
    const raw = BASE_FREQUENCY_MINUTES + sharedGap;

    for (let j = i; j < groupEnd; j++) {
      rawWeights.push({ id: sorted[j].id, raw });
      totalRaw += raw;
    }
    i = groupEnd;
  }

  const safeTotal = totalRaw > 0 ? totalRaw : sorted.length;
  for (const item of rawWeights) {
    weights.set(item.id, (item.raw / safeTotal) * sorted.length);
  }
  return weights;
}

export interface DayColorSlice {
  color: NoteColor;
  hex: string;
  label: string;
  exactPct: number;
  pct: number;
}

export interface DayColorBreakdown {
  slices: DayColorSlice[];
  backgroundCss: string;
  weightedScore: number | null;
}

export function computeDayColorBreakdown(entries: NoteEntry[]): DayColorBreakdown {
  if (entries.length === 0) {
    return { slices: [], backgroundCss: '', weightedScore: null };
  }

  const sortedEntries = [...entries].sort((a, b) => compareExtendedDayTimes(a.time, b.time));
  const weightMap = computeDayTimeWeightedMap(sortedEntries);
  const byColor = new Map<NoteColor, number>();
  const chronologicalSegments: Array<{ color: NoteColor; hex: string; weight: number }> = [];
  let totalWeight = 0;
  let weightedScoreSum = 0;

  for (const entry of sortedEntries) {
    const safeColor: NoteColor = entry.color in NOTE_COLORS ? entry.color : 'amber';
    const meta = NOTE_COLORS[safeColor];
    const w = weightMap.get(entry.id) ?? 1;
    byColor.set(safeColor, (byColor.get(safeColor) || 0) + w);
    weightedScoreSum += meta.valenceScore * w;
    totalWeight += w;

    const prevSeg = chronologicalSegments[chronologicalSegments.length - 1];
    if (prevSeg && prevSeg.color === safeColor) {
      prevSeg.weight += w;
    } else {
      chronologicalSegments.push({ color: safeColor, hex: meta.hex, weight: w });
    }
  }

  if (totalWeight <= 0) {
    return { slices: [], backgroundCss: '', weightedScore: null };
  }

  const slices: DayColorSlice[] = [];
  for (const meta of NOTE_COLOR_LIST) {
    const w = byColor.get(meta.key) || 0;
    if (w <= 0) continue;
    const exactPct = (w / totalWeight) * 100;
    slices.push({
      color: meta.key,
      hex: meta.hex,
      label: meta.label,
      exactPct,
      pct: Math.round(exactPct),
    });
  }

  slices.sort((a, b) => b.exactPct - a.exactPct);

  let backgroundCss = '';
  if (chronologicalSegments.length === 1) {
    backgroundCss = chronologicalSegments[0].hex;
  } else if (chronologicalSegments.length > 1) {
    const stops: string[] = [];
    let cursor = 0;
    chronologicalSegments.forEach((seg, idx) => {
      const segPct = (seg.weight / totalWeight) * 100;
      const nextCursor =
        idx === chronologicalSegments.length - 1 ? 100 : Math.min(100, cursor + segPct);
      stops.push(`${seg.hex} ${cursor.toFixed(2)}%`);
      stops.push(`${seg.hex} ${nextCursor.toFixed(2)}%`);
      cursor = nextCursor;
    });
    backgroundCss = `linear-gradient(to right, ${stops.join(', ')})`;
  }

  return {
    slices,
    backgroundCss,
    weightedScore: weightedScoreSum / totalWeight,
  };
}
