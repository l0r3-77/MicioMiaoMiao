import type { DayPeriod } from './dateUtils';
import type { NoteColor } from '../types/note';
import type { SensationDimensionKey } from '../types/note';

/**
 * Session-scoped UI memory (module-level only).
 * Resets automatically on full app restart/reload, while preserving filters,
 * landing targets, and exact page/chart scroll positions across tab & section switches.
 */
export interface SessionStatsFiltersState {
  periodFilter: 'single_day' | '7d' | '30d' | 'month' | 'all' | 'custom';
  singleDayDate: string;
  customStartDate: string;
  customEndDate: string;
  selectedColors: NoteColor[];
  dayPeriodFilter: DayPeriod | 'all';
  keywordFilter: string;
  sensationToneFilter:
    | 'all'
    | 'very_positive'
    | 'positive'
    | 'middle'
    | 'mild_negative'
    | 'negative';
  activeDimensions: Record<SensationDimensionKey, boolean>;
}

export const sessionUiState = {
  // Per-section vertical scrollY saved during the running session
  sectionScrollY: {} as Record<string, number>,

  // Agenda day-landing tracking (so initial arrival or day taps scroll onto the day card)
  agendaHasLanded: {
    day: false,
    week: false,
    month: false,
  } as Record<'day' | 'week' | 'month', boolean>,
  agendaLastLandedDate: {
    day: null,
    week: null,
    month: null,
  } as Record<'day' | 'week' | 'month', string | null>,

  // Stats filters & chart horizontal scroll positions (reset ONLY on app restart)
  statsFilters: null as SessionStatsFiltersState | null,
  statsChartScrollLeft: {
    fiveDim: null as number | null,
    timeline: null as number | null,
    valenceBars: null as number | null,
  },
  statsChartHasManualScroll: {
    fiveDim: false,
    timeline: false,
    valenceBars: false,
  },

  // Organizza subsection scroll & view persistence within running session
  organizeViewMode: 'daily' as 'daily' | 'weekly',
  organizeRangeStartIso: null as string | null,
  organizeTotalDaysCount: 14,
  organizeScrollTop: null as number | null,
  organizeHasInitializedToday: false,
};
