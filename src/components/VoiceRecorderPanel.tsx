import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  Bell,
  Calendar,
  Clock,
  FileText,
  Highlighter,
  Loader2,
  Mic,
  Plus,
  RefreshCw,
  Sparkles,
  Square,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { blobToBase64, useVoiceRecorder, type RecordedAudioResult } from '../hooks/useVoiceRecorder';
import { compactAudioBlob } from '../utils/audioCompact';
import type { EntryDimensionScores, NoteColor, NoteEntry } from '../types/note';
import { fetchApiJsonWithRetry } from '../utils/apiError';
import { deleteAudioClip, getAudioClip, saveAudioClip } from '../utils/audioStorage';
import { startBackgroundSession } from '../utils/backgroundKeepAlive';
import { addDaysISO, formatDuration, getCurrentTimeHHMM, isNightOwlTime, toISODate } from '../utils/dateUtils';
import {
  NOTE_COLOR_LIST,
  NOTE_COLORS,
  VALID_NOTE_COLORS,
  inferNoteColorFromText,
} from '../utils/noteColors';
import { CHIBI_CAT_MASCOTS, getNekoForDate } from '../utils/nekoCatalog';
import { publishQuotaSnapshot } from '../utils/quotaTracker';
import { extractRemindersLocally, mergeReminders } from '../utils/reminderExtractor';
import {
  SENSATION_DIMENSION_KEYS,
  getFullSixSensationScores,
  inferNoteColorFromDimensionScores,
  sanitizeDimensionScores,
} from '../utils/sensationDimensions';
import {
  buildAiLearningContext,
  recordUserSensationLearning,
} from '../utils/sensationLearning';
import { fetchTranscribeWithDebug } from '../utils/transcribeDebugLog';
import { CatIllustration } from './CatIllustration';
import { QuotaStatusBar } from './QuotaStatusBar';
import { SensationScoreSelector } from './SensationScoreSelector';

const PENDING_CLIP_ID = '__pending_voice_capture__';
const PENDING_META_KEY = 'miciomiao_pending_voice_meta_v1';

interface VoiceRecorderPanelProps {
  selectedDate: string;
  autoExtractReminders?: boolean;
  onEntryCreated: (targetDate: string, entry: NoteEntry) => void;
}

type ColorSelection = 'auto' | NoteColor;

function resolveColorSelection(
  selection: ColorSelection,
  suggestedRaw: unknown,
  text: string,
  bullets: string[]
): NoteColor {
  if (selection !== 'auto') return selection;
  if (typeof suggestedRaw === 'string' && VALID_NOTE_COLORS.includes(suggestedRaw as NoteColor)) {
    return suggestedRaw as NoteColor;
  }
  return inferNoteColorFromText(text, bullets);
}

export const VoiceRecorderPanel: React.FC<VoiceRecorderPanelProps> = ({
  selectedDate,
  autoExtractReminders = true,
  onEntryCreated,
}) => {
  const {
    isRecording,
    elapsedSeconds,
    levels,
    error: micError,
    startRecording,
    stopRecording,
    cancelRecording,
    clearError,
  } = useVoiceRecorder();

  const [inputMode, setInputMode] = useState<'voice' | 'text'>('voice');
  const [manualText, setManualText] = useState('');
  const [draftBullets, setDraftBullets] = useState<string[]>([]);
  const [draftReminders, setDraftReminders] = useState<string[]>([]);
  const [hasAiDraft, setHasAiDraft] = useState(false);
  const [lastAiText, setLastAiText] = useState<string | null>(null);
  const [targetDate, setTargetDate] = useState(selectedDate);
  const [targetTime, setTargetTime] = useState(() => getCurrentTimeHHMM());
  const [useCurrentSelectionDate, setUseCurrentSelectionDate] = useState(true);
  const [colorChoice, setColorChoice] = useState<ColorSelection>('auto');
  const [manualDimensionScores, setManualDimensionScores] = useState<EntryDimensionScores>({});
  const [isProcessing, setIsProcessing] = useState(false);
  const [recalculatingScope, setRecalculatingScope] = useState<
    'all' | 'color' | 'sensations' | null
  >(null);
  const isRecalculatingAi = recalculatingScope !== null;
  const [apiError, setApiError] = useState<string | null>(null);
  const [pendingAudio, setPendingAudio] = useState<RecordedAudioResult | null>(null);
  const abortControllerRef = React.useRef<AbortController | null>(null);
  const aiPredictedScoresRef = React.useRef<EntryDimensionScores>({});
  const userEditedScoresRef = React.useRef(false);

  const pendingAudioUrl = useMemo(() => {
    if (!pendingAudio?.blob) return null;
    return URL.createObjectURL(pendingAudio.blob);
  }, [pendingAudio]);

  useEffect(() => {
    return () => {
      if (pendingAudioUrl) {
        URL.revokeObjectURL(pendingAudioUrl);
      }
    };
  }, [pendingAudioUrl]);

  const effectiveDate = useCurrentSelectionDate ? selectedDate : targetDate;
  const calendarTodayISO = toISODate(new Date());
  const activeTimeHHMM = targetTime || getCurrentTimeHHMM();
  const isNightOwlNow = isNightOwlTime(activeTimeHHMM);
  const resolvedEffectiveDate =
    useCurrentSelectionDate && selectedDate === calendarTodayISO && isNightOwlNow
      ? addDaysISO(calendarTodayISO, -1)
      : effectiveDate;
  const showNightOwlHint =
    useCurrentSelectionDate &&
    isNightOwlNow &&
    (resolvedEffectiveDate === addDaysISO(calendarTodayISO, -1) ||
      selectedDate === calendarTodayISO);

  const clearPendingBackupClip = async () => {
    try {
      localStorage.removeItem(PENDING_META_KEY);
    } catch {
      // ignore storage errors
    }
    await deleteAudioClip(PENDING_CLIP_ID);
  };

  useEffect(() => {
    let active = true;
    const restoreInterruptedClip = async () => {
      try {
        const rawMeta = localStorage.getItem(PENDING_META_KEY);
        if (!rawMeta) return;
        const meta = JSON.parse(rawMeta) as {
          mimeType?: string;
          durationSeconds?: number;
          sizeBytes?: number;
          recordedAt?: string;
        };
        const blob = await getAudioClip(PENDING_CLIP_ID);
        if (!blob || !active) return;
        const base64 = await blobToBase64(blob);
        if (!active) return;
        setPendingAudio({
          blob,
          base64,
          mimeType: meta.mimeType || blob.type || 'audio/mp4',
          durationSeconds: meta.durationSeconds || 1,
          sizeBytes: meta.sizeBytes || blob.size,
          recordedAt: meta.recordedAt || new Date().toISOString(),
        });
        setApiError(
          'Una registrazione vocale precedente è stata recuperata dopo l’interruzione. Tocca «Riprova trascrizione» o «Salva solo audio».'
        );
      } catch {
        // ignore recovery failure
      }
    };
    void restoreInterruptedClip();
    return () => {
      active = false;
    };
  }, []);

  const cancelProcessing = () => {
    if (abortControllerRef.current) {
      abortControllerRef.current.abort();
      abortControllerRef.current = null;
    }
    setIsProcessing(false);
    setRecalculatingScope(null);
    setApiError('Operazione AI annullata.');
  };

  const resetCreationForm = async () => {
    setPendingAudio(null);
    setManualText('');
    setDraftBullets([]);
    setDraftReminders([]);
    setHasAiDraft(false);
    setLastAiText(null);
    setColorChoice('auto');
    setManualDimensionScores({});
    aiPredictedScoresRef.current = {};
    userEditedScoresRef.current = false;
    setApiError(null);
    setTargetTime(getCurrentTimeHHMM());
    await clearPendingBackupClip();
  };

  const processAudioPayload = async (result: RecordedAudioResult) => {
    if (abortControllerRef.current) {
      abortControllerRef.current.abort();
    }
    const controller = new AbortController();
    abortControllerRef.current = controller;
    const dynamicTimeoutMs = Math.max(
      150000,
      Math.min(300000, (result.durationSeconds || 60) * 1500 + 90000)
    );
    const timeoutId = window.setTimeout(() => controller.abort(), dynamicTimeoutMs);

    setIsProcessing(true);
    setApiError(null);
    setPendingAudio(result);

    // Persist pending clip locally before starting AI analysis so screen lock / iOS suspension never loses it
    try {
      localStorage.setItem(
        PENDING_META_KEY,
        JSON.stringify({
          mimeType: result.mimeType,
          durationSeconds: result.durationSeconds,
          sizeBytes: result.sizeBytes,
          recordedAt: result.recordedAt,
        })
      );
    } catch {
      // ignore storage errors
    }
    void saveAudioClip(PENDING_CLIP_ID, result.blob);

    const releaseKeepAlive = startBackgroundSession('Analisi nota vocale in corso');

    try {
      const learningContext = buildAiLearningContext();
      const { ok, data } = await fetchTranscribeWithDebug<{
        transcript?: string;
        bullets?: unknown;
        reminders?: unknown;
        suggestedColor?: unknown;
        dimensionScores?: unknown;
        quota?: unknown;
        audioMetadata?: {
          recordedAt?: string;
          durationSeconds?: number;
          mimeType?: string;
          sizeBytes?: number;
        };
      }>({
        endpoint: '/api/notes/transcribe',
        caller: 'VoiceRecorderPanel',
        signal: controller.signal,
        micDiagnostics: result.diagnostics,
        payload: {
          audioBase64: result.base64,
          mimeType: result.mimeType,
          durationSeconds: result.durationSeconds,
          sizeBytes: result.sizeBytes,
          recordedAt: result.recordedAt,
          ...(learningContext ? { learningContext } : {}),
        },
      });

      if (data?.quota) {
        publishQuotaSnapshot(data.quota);
      }
      if (!ok) {
        throw new Error(data.error || 'Impossibile trascrivere la registrazione audio.');
      }

      const safeTranscript = typeof data.transcript === 'string' ? data.transcript.trim() : '';
      const safeBullets = Array.isArray(data.bullets)
        ? data.bullets.map((b: unknown) => String(b ?? '').trim()).filter(Boolean)
        : [];
      const safeReminders = autoExtractReminders
        ? mergeReminders(data.reminders, safeTranscript)
        : [];
      const aiColor = resolveColorSelection(
        'auto',
        data.suggestedColor,
        safeTranscript,
        safeBullets
      );

      const nowIso = new Date().toISOString();
      const aiDimScores = sanitizeDimensionScores(data.dimensionScores) ?? {};
      const mergedDraftScores = getFullSixSensationScores({
        id: 'draft-preview',
        time: targetTime || getCurrentTimeHHMM(),
        transcript: safeTranscript,
        bullets: safeBullets,
        color: aiColor,
        source: 'voice',
        dimensionScores: aiDimScores,
        createdAt: nowIso,
        updatedAt: nowIso,
      });

      setManualText(safeTranscript);
      setDraftBullets(safeBullets);
      setDraftReminders(safeReminders);
      setColorChoice(aiColor);
      setManualDimensionScores(mergedDraftScores);
      aiPredictedScoresRef.current = mergedDraftScores;
      userEditedScoresRef.current = false;
      setHasAiDraft(true);
      setLastAiText(safeTranscript);
      setPendingAudio({
        ...result,
        durationSeconds: data.audioMetadata?.durationSeconds || result.durationSeconds,
        mimeType: data.audioMetadata?.mimeType || result.mimeType,
        sizeBytes: data.audioMetadata?.sizeBytes || result.sizeBytes,
        recordedAt: data.audioMetadata?.recordedAt || result.recordedAt,
      });
    } catch (err) {
      if ((err as { name?: string })?.name === 'AbortError') {
        setApiError((prev) =>
          prev === 'Operazione AI annullata.'
            ? prev
            : 'Tempo di attesa scaduto per la trascrizione. Puoi riprovare senza perdere la registrazione.'
        );
      } else {
        setApiError(
          err instanceof Error ? err.message : 'Errore imprevisto durante la trascrizione.'
        );
      }
    } finally {
      window.clearTimeout(timeoutId);
      releaseKeepAlive();
      if (abortControllerRef.current === controller) {
        abortControllerRef.current = null;
      }
      setIsProcessing(false);
    }
  };

  const handleRecalculateDraftWithAi = async () => {
    const cleaned = manualText.trim();
    if (!cleaned) {
      if (pendingAudio) {
        await processAudioPayload(pendingAudio);
      }
      return;
    }

    if (abortControllerRef.current) {
      abortControllerRef.current.abort();
    }
    const controller = new AbortController();
    abortControllerRef.current = controller;
    const timeoutId = window.setTimeout(() => controller.abort(), 45000);

    setRecalculatingScope('all');
    setApiError(null);
    const releaseKeepAlive = startBackgroundSession('Ricalcolo AI in corso');

    try {
      const learningContext = buildAiLearningContext(cleaned);
      const { response, data } = await fetchApiJsonWithRetry<{
        bullets?: unknown;
        reminders?: unknown;
        suggestedColor?: unknown;
        dimensionScores?: unknown;
        quota?: unknown;
        error?: string;
      }>('/api/notes/summarize-mood', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify({
          text: cleaned,
          isDailyOverview: false,
          ...(learningContext ? { learningContext } : {}),
        }),
      });
      if (data?.quota) {
        publishQuotaSnapshot(data.quota);
      }
      if (!response.ok) {
        throw new Error(data.error || 'Impossibile ricalcolare con AI.');
      }

      const nextBullets = Array.isArray(data.bullets)
        ? data.bullets.map((b: unknown) => String(b ?? '').trim()).filter(Boolean)
        : [];
      const nextColor = resolveColorSelection('auto', data.suggestedColor, cleaned, nextBullets);
      const nextReminders = autoExtractReminders
        ? mergeReminders(data.reminders, cleaned)
        : [];
      const nowIso = new Date().toISOString();
      const aiDimScores = sanitizeDimensionScores(data.dimensionScores) ?? {};
      const mergedScores = getFullSixSensationScores({
        id: 'draft-recalc',
        time: targetTime || getCurrentTimeHHMM(),
        transcript: cleaned,
        bullets: nextBullets,
        color: nextColor,
        source: pendingAudio ? 'voice' : 'text',
        dimensionScores: aiDimScores,
        createdAt: nowIso,
        updatedAt: nowIso,
      });

      setDraftBullets(nextBullets);
      setColorChoice(nextColor);
      setManualDimensionScores(mergedScores);
      aiPredictedScoresRef.current = mergedScores;
      userEditedScoresRef.current = false;
      setDraftReminders(nextReminders);
      setHasAiDraft(true);
      setLastAiText(cleaned);
    } catch (err) {
      if ((err as { name?: string })?.name !== 'AbortError') {
        setApiError(err instanceof Error ? err.message : 'Errore nel ricalcolo AI.');
      }
    } finally {
      window.clearTimeout(timeoutId);
      releaseKeepAlive();
      if (abortControllerRef.current === controller) {
        abortControllerRef.current = null;
      }
      setRecalculatingScope(null);
    }
  };

  const handleRecalculateColorOnly = async () => {
    const cleaned = manualText.trim();
    const hasScores = Object.keys(manualDimensionScores).length > 0;

    if (!cleaned) {
      if (hasScores) {
        setColorChoice(inferNoteColorFromDimensionScores(manualDimensionScores));
        setApiError(null);
      }
      return;
    }

    if (abortControllerRef.current) {
      abortControllerRef.current.abort();
    }
    const controller = new AbortController();
    abortControllerRef.current = controller;
    const timeoutId = window.setTimeout(() => controller.abort(), 45000);

    setRecalculatingScope('color');
    setApiError(null);
    const releaseKeepAlive = startBackgroundSession('Calcolo colore AI in corso');

    try {
      const learningContext = buildAiLearningContext(cleaned);
      const { response, data } = await fetchApiJsonWithRetry<{
        suggestedColor?: unknown;
        quota?: unknown;
        error?: string;
      }>('/api/notes/summarize-mood', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify({
          text: cleaned,
          isDailyOverview: false,
          ...(learningContext ? { learningContext } : {}),
        }),
      });
      if (data?.quota) {
        publishQuotaSnapshot(data.quota);
      }
      if (!response.ok) {
        throw new Error(data.error || 'Impossibile calcolare il colore con AI.');
      }

      const nextColor = resolveColorSelection('auto', data.suggestedColor, cleaned, draftBullets);
      setColorChoice(nextColor);
    } catch (err) {
      if ((err as { name?: string })?.name !== 'AbortError') {
        setApiError(err instanceof Error ? err.message : 'Errore nel calcolo del colore.');
      }
    } finally {
      window.clearTimeout(timeoutId);
      releaseKeepAlive();
      if (abortControllerRef.current === controller) {
        abortControllerRef.current = null;
      }
      setRecalculatingScope(null);
    }
  };

  const handleRecalculateSensationsOnly = async () => {
    const cleaned = manualText.trim();
    if (!cleaned) return;

    if (abortControllerRef.current) {
      abortControllerRef.current.abort();
    }
    const controller = new AbortController();
    abortControllerRef.current = controller;
    const timeoutId = window.setTimeout(() => controller.abort(), 45000);

    setRecalculatingScope('sensations');
    setApiError(null);
    const releaseKeepAlive = startBackgroundSession('Ricalcolo sensazioni AI in corso');

    try {
      const learningContext = buildAiLearningContext(cleaned);
      const { response, data } = await fetchApiJsonWithRetry<{
        bullets?: unknown;
        dimensionScores?: unknown;
        quota?: unknown;
        error?: string;
      }>('/api/notes/summarize-mood', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify({
          text: cleaned,
          isDailyOverview: false,
          ...(learningContext ? { learningContext } : {}),
        }),
      });
      if (data?.quota) {
        publishQuotaSnapshot(data.quota);
      }
      if (!response.ok) {
        throw new Error(data.error || 'Impossibile ricalcolare le sensazioni con AI.');
      }

      const nextBullets = Array.isArray(data.bullets)
        ? data.bullets.map((b: unknown) => String(b ?? '').trim()).filter(Boolean)
        : draftBullets;
      const effectiveColor: NoteColor =
        colorChoice !== 'auto'
          ? colorChoice
          : Object.keys(manualDimensionScores).length > 0
            ? inferNoteColorFromDimensionScores(manualDimensionScores)
            : inferNoteColorFromText(cleaned, nextBullets);
      const nowIso = new Date().toISOString();
      const aiDimScores = sanitizeDimensionScores(data.dimensionScores) ?? {};
      const mergedScores = getFullSixSensationScores({
        id: 'draft-recalc-sensations',
        time: targetTime || getCurrentTimeHHMM(),
        transcript: cleaned,
        bullets: nextBullets,
        color: effectiveColor,
        source: pendingAudio ? 'voice' : 'text',
        dimensionScores: aiDimScores,
        createdAt: nowIso,
        updatedAt: nowIso,
      });

      setDraftBullets(nextBullets);
      setManualDimensionScores(mergedScores);
      aiPredictedScoresRef.current = mergedScores;
      userEditedScoresRef.current = false;
      setHasAiDraft(true);
      setLastAiText(cleaned);
    } catch (err) {
      if ((err as { name?: string })?.name !== 'AbortError') {
        setApiError(err instanceof Error ? err.message : 'Errore nel ricalcolo sensazioni.');
      }
    } finally {
      window.clearTimeout(timeoutId);
      releaseKeepAlive();
      if (abortControllerRef.current === controller) {
        abortControllerRef.current = null;
      }
      setRecalculatingScope(null);
    }
  };

  const handleSaveAudioWithoutTranscript = async () => {
    if (!pendingAudio) return;
    const entryId = crypto.randomUUID();
    const savedClip = await saveAudioClip(entryId, pendingAudio.blob);
    const nowIso = new Date().toISOString();
    const cleanedText = manualText.trim();
    const cleanedBullets = draftBullets.map((b) => b.trim()).filter(Boolean);
    const hasManualScores = Object.keys(manualDimensionScores).length > 0;
    const resolvedCol =
      colorChoice !== 'auto'
        ? colorChoice
        : hasManualScores
          ? inferNoteColorFromDimensionScores(manualDimensionScores)
          : 'amber';
    const finalDimScores = getFullSixSensationScores({
      id: entryId,
      time: targetTime || getCurrentTimeHHMM(),
      transcript: cleanedText,
      bullets: cleanedBullets,
      color: resolvedCol,
      source: 'voice',
      dimensionScores: manualDimensionScores,
      createdAt: nowIso,
      updatedAt: nowIso,
    });

    if (cleanedText) {
      const pred = aiPredictedScoresRef.current;
      const changedFromPredicted = SENSATION_DIMENSION_KEYS.some(
        (k) => typeof pred[k] === 'number' && Math.abs(finalDimScores[k] - pred[k]!) >= 0.1
      );
      if (userEditedScoresRef.current || changedFromPredicted) {
        recordUserSensationLearning({
          entryId,
          text: cleanedText,
          scores: finalDimScores,
          predictedBefore: Object.keys(pred).length > 0 ? pred : undefined,
          color: resolvedCol,
          forceRecord: userEditedScoresRef.current,
        });
      }
    }

    const newEntry: NoteEntry = {
      id: entryId,
      time: targetTime || getCurrentTimeHHMM(),
      transcript: cleanedText,
      bullets: cleanedBullets,
      dimensionScores: finalDimScores,
      ...(draftReminders.length > 0 ? { reminders: draftReminders } : {}),
      color: resolvedCol,
      source: 'voice',
      audioMetadata: {
        recordedAt: pendingAudio.recordedAt,
        durationSeconds: pendingAudio.durationSeconds,
        mimeType: pendingAudio.mimeType,
        sizeBytes: pendingAudio.sizeBytes,
        hasAudioClip: savedClip,
      },
      createdAt: nowIso,
      updatedAt: nowIso,
    };

    await resetCreationForm();
    onEntryCreated(resolvedEffectiveDate, newEntry);
  };

  const handleToggleRecord = async () => {
    setApiError(null);
    clearError();

    if (!isRecording) {
      setTargetTime(getCurrentTimeHHMM());
      void clearPendingBackupClip();
      await startRecording();
      return;
    }

    const result = await stopRecording();
    if (!result) return;
    await processAudioPayload(result);
  };

  const handleUploadAudio = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    setApiError(null);
    try {
      const ext = file.name.split('.').pop()?.toLowerCase() || '';
      const inferredFromExt =
        ext === 'mp3'
          ? 'audio/mp3'
          : ext === 'wav'
            ? 'audio/wav'
            : ext === 'webm'
              ? 'audio/webm'
              : ext === 'ogg'
                ? 'audio/ogg'
                : ext === 'aac'
                  ? 'audio/aac'
                  : 'audio/mp4';

      const compacted = await compactAudioBlob(file);
      const finalBlob = compacted.blob;
      const finalMime = compacted.wasCompacted
        ? compacted.mimeType
        : file.type || inferredFromExt;

      const base64 = await blobToBase64(finalBlob);

      await processAudioPayload({
        blob: finalBlob,
        base64,
        mimeType: finalMime,
        durationSeconds: compacted.durationSeconds,
        sizeBytes: finalBlob.size,
        recordedAt: new Date().toISOString(),
      });
    } catch (err) {
      setApiError(err instanceof Error ? err.message : 'Impossibile caricare il file audio.');
    }
  };

  const hasManualScores = Object.keys(manualDimensionScores).length > 0;
  const canAddToDiary = Boolean(
    pendingAudio || manualText.trim() || colorChoice !== 'auto' || hasManualScores
  );

  const handleSaveNewNoteToDiary = async () => {
    const cleaned = manualText.trim();
    if (!pendingAudio && !cleaned && colorChoice === 'auto' && !hasManualScores) return;

    const entryId = crypto.randomUUID();
    const nowIso = new Date().toISOString();
    const savedClip = pendingAudio ? await saveAudioClip(entryId, pendingAudio.blob) : false;

    // If audio or text already has an AI draft for the current text (or no text was entered),
    // save immediately preserving all user modifications to color, 6 scores, bullets, and reminders.
    if (!cleaned || (hasAiDraft && lastAiText === cleaned)) {
      const cleanedBullets = draftBullets.map((b) => b.trim()).filter(Boolean);
      const cleanedReminders = autoExtractReminders
        ? mergeReminders(
            draftReminders.map((r) => r.trim()).filter(Boolean),
            cleaned
          )
        : [];
      const quickColor =
        colorChoice !== 'auto'
          ? colorChoice
          : hasManualScores
            ? inferNoteColorFromDimensionScores(manualDimensionScores)
            : cleaned
              ? inferNoteColorFromText(cleaned, cleanedBullets)
              : 'amber';
      const finalDimScores = getFullSixSensationScores({
        id: entryId,
        time: targetTime || getCurrentTimeHHMM(),
        transcript: cleaned,
        bullets: cleanedBullets,
        color: quickColor,
        source: pendingAudio ? 'voice' : 'text',
        dimensionScores: manualDimensionScores,
        createdAt: nowIso,
        updatedAt: nowIso,
      });

      if (cleaned) {
        const pred = aiPredictedScoresRef.current;
        const changedFromPredicted = SENSATION_DIMENSION_KEYS.some(
          (k) => typeof pred[k] === 'number' && Math.abs(finalDimScores[k] - pred[k]!) >= 0.1
        );
        if (userEditedScoresRef.current || changedFromPredicted) {
          recordUserSensationLearning({
            entryId,
            text: cleaned,
            scores: finalDimScores,
            predictedBefore: Object.keys(pred).length > 0 ? pred : undefined,
            color: quickColor,
            forceRecord: userEditedScoresRef.current,
          });
        }
      }

      const newEntry: NoteEntry = {
        id: entryId,
        time: targetTime || getCurrentTimeHHMM(),
        transcript: cleaned,
        bullets: cleanedBullets,
        dimensionScores: finalDimScores,
        reminders: cleanedReminders,
        color: quickColor,
        source: pendingAudio ? 'voice' : 'text',
        ...(pendingAudio
          ? {
              audioMetadata: {
                recordedAt: pendingAudio.recordedAt,
                durationSeconds: pendingAudio.durationSeconds,
                mimeType: pendingAudio.mimeType,
                sizeBytes: pendingAudio.sizeBytes,
                hasAudioClip: savedClip,
              },
            }
          : {}),
        createdAt: nowIso,
        updatedAt: nowIso,
      };
      await resetCreationForm();
      onEntryCreated(resolvedEffectiveDate, newEntry);
      return;
    }

    // Otherwise run automatic AI analysis once before saving the text note
    if (abortControllerRef.current) {
      abortControllerRef.current.abort();
    }
    const controller = new AbortController();
    abortControllerRef.current = controller;
    const timeoutId = window.setTimeout(() => controller.abort(), 45000);

    setIsProcessing(true);
    setApiError(null);
    const releaseKeepAlive = startBackgroundSession('Analisi appunto in corso');

    let bullets: string[] = draftBullets.map((b) => b.trim()).filter(Boolean);
    let aiReminders: unknown;
    let suggestedRaw: unknown;
    let aiDimScores: EntryDimensionScores = {};
    let synthesisNotice: string | null = null;
    try {
      const learningContext = buildAiLearningContext(cleaned);
      const { response, data } = await fetchApiJsonWithRetry<{
        bullets?: unknown;
        reminders?: unknown;
        suggestedColor?: unknown;
        dimensionScores?: unknown;
        quota?: unknown;
        error?: string;
      }>('/api/notes/summarize-mood', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify({
          text: cleaned,
          isDailyOverview: false,
          ...(learningContext ? { learningContext } : {}),
        }),
      });
      if (data?.quota) {
        publishQuotaSnapshot(data.quota);
      }
      if (response.ok) {
        if (Array.isArray(data.bullets)) {
          bullets = data.bullets.map((b: unknown) => String(b ?? '').trim()).filter(Boolean);
        }
        aiReminders = data.reminders;
        suggestedRaw = data.suggestedColor;
        aiDimScores = sanitizeDimensionScores(data.dimensionScores) ?? {};
      } else {
        synthesisNotice = `Appunto salvato, ma sintesi AI non riuscita (${
          data.error || 'servizio AI momentaneamente non disponibile'
        }). Puoi rigenerarla toccando la nota.`;
      }
    } catch {
      synthesisNotice =
        'Appunto salvato senza sintesi AI (timeout o connessione assente). Puoi rigenerare la sintesi aprendo la nota.';
    } finally {
      window.clearTimeout(timeoutId);
      releaseKeepAlive();
      if (abortControllerRef.current === controller) {
        abortControllerRef.current = null;
      }
      setIsProcessing(false);
    }

    const finalColor = resolveColorSelection(colorChoice, suggestedRaw, cleaned, bullets);
    const finalReminders = autoExtractReminders
      ? aiReminders !== undefined
        ? mergeReminders(aiReminders, cleaned)
        : extractRemindersLocally(cleaned)
      : [];

    const aiPredictedScores = getFullSixSensationScores({
      id: entryId,
      time: targetTime || getCurrentTimeHHMM(),
      transcript: cleaned,
      bullets,
      color: finalColor,
      source: pendingAudio ? 'voice' : 'text',
      dimensionScores: aiDimScores,
      createdAt: nowIso,
      updatedAt: nowIso,
    });
    const finalDimScores = getFullSixSensationScores({
      id: entryId,
      time: targetTime || getCurrentTimeHHMM(),
      transcript: cleaned,
      bullets,
      color: finalColor,
      source: pendingAudio ? 'voice' : 'text',
      dimensionScores: {
        ...aiDimScores,
        ...manualDimensionScores,
      },
      createdAt: nowIso,
      updatedAt: nowIso,
    });

    if (
      userEditedScoresRef.current ||
      SENSATION_DIMENSION_KEYS.some(
        (k) => Math.abs(finalDimScores[k] - aiPredictedScores[k]) >= 0.1
      )
    ) {
      recordUserSensationLearning({
        entryId,
        text: cleaned,
        scores: finalDimScores,
        predictedBefore: aiPredictedScores,
        color: finalColor,
        forceRecord: userEditedScoresRef.current,
      });
    }

    const newEntry: NoteEntry = {
      id: entryId,
      time: targetTime || getCurrentTimeHHMM(),
      transcript: cleaned,
      bullets,
      dimensionScores: finalDimScores,
      reminders: finalReminders,
      color: finalColor,
      source: pendingAudio ? 'voice' : 'text',
      ...(pendingAudio
        ? {
            audioMetadata: {
              recordedAt: pendingAudio.recordedAt,
              durationSeconds: pendingAudio.durationSeconds,
              mimeType: pendingAudio.mimeType,
              sizeBytes: pendingAudio.sizeBytes,
              hasAudioClip: savedClip,
            },
          }
        : {}),
      createdAt: nowIso,
      updatedAt: nowIso,
    };

    await resetCreationForm();
    onEntryCreated(resolvedEffectiveDate, newEntry);
    if (synthesisNotice) {
      setApiError(synthesisNotice);
    }
  };

  const handleManualSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    await handleSaveNewNoteToDiary();
  };

  const activeError = micError || apiError;
  const anyAiBusy = isProcessing || isRecalculatingAi;
  const canRecalculateDraft = Boolean(manualText.trim() || pendingAudio);
  const canRecalculateColor = Boolean(manualText.trim() || hasManualScores);
  const canRecalculateSensations = Boolean(manualText.trim());
  const showDraftEditorInVoice = Boolean(
    pendingAudio || hasAiDraft || manualText.trim() || draftBullets.length > 0 || draftReminders.length > 0
  );
  const recorderCat =
    inputMode === 'voice' ? CHIBI_CAT_MASCOTS.mic : getNekoForDate(resolvedEffectiveDate, 1);

  return (
    <section
      id="recorder"
      aria-label="Registrazione appunto giornaliero"
      className="rounded-3xl border border-[var(--app-border)] bg-[var(--app-card)] p-4 sm:p-5 shadow-xs overflow-hidden transition-colors"
    >
      {/* Chibi Black Cat Mascot Header + Mode Switcher */}
      <div className="flex flex-wrap items-center justify-between gap-2 sm:gap-3">
        <div className="flex items-center gap-2.5 sm:gap-3 min-w-0">
          <CatIllustration
            src={recorderCat.src}
            alt={recorderCat.alt}
            className="h-11 w-11 sm:h-14 sm:w-14 rounded-2xl object-cover border-2 border-[var(--app-border)] bg-[var(--app-companion-bg)] shrink-0"
          />
          <div className="min-w-0">
            <h2 className="text-sm sm:text-base font-bold text-[var(--app-text)] leading-tight">
              Nuovo appunto
            </h2>
            <p className="text-[11px] sm:text-xs text-[var(--app-text-muted)] mt-0.5 leading-snug">
              {isRecording
                ? 'Ti ascolto con attenzione...'
                : 'Registra o scrivi come ti senti'}
            </p>
          </div>
        </div>

        <div
          role="group"
          aria-label="Modalità inserimento"
          className="inline-flex rounded-xl bg-[var(--app-accent-soft)] border border-[var(--app-accent-soft-border)] p-0.5 sm:p-1 shrink-0"
        >
          <button
            type="button"
            onClick={() => setInputMode('voice')}
            disabled={isRecording || anyAiBusy}
            className={`min-h-[34px] sm:min-h-[36px] rounded-lg px-2 sm:px-2.5 py-1 sm:py-1.5 text-[11px] sm:text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
              inputMode === 'voice'
                ? 'bg-[var(--app-btn-bg)] text-[var(--app-btn-text)] shadow-xs'
                : 'text-[var(--app-text-muted)] hover:text-[var(--app-text)]'
            }`}
          >
            Voce
          </button>
          <button
            type="button"
            onClick={() => setInputMode('text')}
            disabled={isRecording || anyAiBusy}
            className={`min-h-[34px] sm:min-h-[36px] rounded-lg px-2 sm:px-2.5 py-1 sm:py-1.5 text-[11px] sm:text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
              inputMode === 'text'
                ? 'bg-[var(--app-btn-bg)] text-[var(--app-btn-text)] shadow-xs'
                : 'text-[var(--app-text-muted)] hover:text-[var(--app-text)]'
            }`}
          >
            Testo
          </button>
        </div>
      </div>

      {/* Small Daily AI Quota Indicator + Reset Countdown Timer */}
      <QuotaStatusBar className="mt-3" />

      {/* Date & Time Selection (always bounded inside card on mobile & narrow sidebars) */}
      <div className="mt-3.5 grid grid-cols-1 gap-2.5 min-w-0">
        <label className="block min-w-0 max-w-full overflow-hidden">
          <span className="flex items-center gap-1.5 text-xs font-medium text-[var(--app-text-muted)] mb-1">
            <Calendar className="h-3.5 w-3.5 text-[var(--app-accent)] shrink-0" aria-hidden="true" />
            Giorno nota
          </span>
          <input
            type="date"
            value={resolvedEffectiveDate}
            disabled={isRecording || anyAiBusy}
            onChange={(e) => {
              setUseCurrentSelectionDate(false);
              setTargetDate(e.target.value);
            }}
            className="appearance-none block w-full max-w-full min-w-0 box-border min-h-[42px] rounded-xl border border-[var(--app-border-soft)] bg-[var(--app-card-alt)] px-2.5 py-1.5 font-sans text-[var(--app-text)] tabular-nums focus:border-[var(--app-accent)] focus:bg-[var(--app-card)] focus:outline-none"
          />
          {showNightOwlHint && (
            <span className="mt-1 block text-[10.5px] leading-snug text-[var(--app-accent-text)]">
              Dopo mezzanotte (00:00–04:59): incluso nel giorno precedente
            </span>
          )}
        </label>

        <label className="block min-w-0 max-w-full overflow-hidden">
          <span className="flex items-center gap-1.5 text-xs font-medium text-[var(--app-text-muted)] mb-1">
            <Clock className="h-3.5 w-3.5 text-[var(--app-accent)] shrink-0" aria-hidden="true" />
            Orario appunto
          </span>
          <input
            type="time"
            value={targetTime}
            disabled={isRecording || anyAiBusy}
            onChange={(e) => setTargetTime(e.target.value)}
            className="appearance-none block w-full max-w-full min-w-0 box-border min-h-[42px] rounded-xl border border-[var(--app-border-soft)] bg-[var(--app-card-alt)] px-2.5 py-1.5 font-sans text-[var(--app-text)] tabular-nums focus:border-[var(--app-accent)] focus:bg-[var(--app-card)] focus:outline-none"
          />
        </label>
      </div>

      {/* Automatic AI Color Selection + Manual Override + Separate Color / Full AI Recalculation */}
      <div className="mt-4">
        <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1.5 mb-2">
          <span className="flex items-center gap-1.5 text-xs font-medium text-[var(--app-text-muted)]">
            <Highlighter className="h-3.5 w-3.5 text-[var(--app-accent)] shrink-0" aria-hidden="true" />
            Colore sensazione
          </span>

          <div className="flex flex-wrap items-center justify-end gap-1.5">
            {!isRecording && (
              <button
                type="button"
                disabled={anyAiBusy || !canRecalculateColor}
                onClick={() => void handleRecalculateColorOnly()}
                title={
                  manualText.trim()
                    ? 'Ricalcola solo il colore dal testo con AI'
                    : hasManualScores
                      ? 'Calcola il colore generale dai punteggi sensazioni'
                      : 'Inserisci un testo o imposta i punteggi sensazioni per calcolare il colore'
                }
                className="inline-flex items-center gap-1 rounded-lg border border-[var(--app-border-soft)] bg-[var(--app-card-alt)] px-2 py-1 text-[11px] font-semibold text-[var(--app-text-muted)] hover:border-[var(--app-accent-soft-border)] hover:text-[var(--app-accent-text)] disabled:opacity-40 transition-colors"
              >
                {recalculatingScope === 'color' ? (
                  <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
                ) : (
                  <Sparkles className="h-3 w-3" aria-hidden="true" />
                )}
                <span>Ricalcola colore</span>
              </button>
            )}
            {canRecalculateDraft && !isRecording && (
              <button
                type="button"
                disabled={anyAiBusy}
                onClick={() => void handleRecalculateDraftWithAi()}
                className="inline-flex items-center gap-1 rounded-lg border border-[var(--app-accent-soft-border)] bg-[var(--app-accent-soft)] px-2 py-1 text-[11px] font-semibold text-[var(--app-accent-text)] hover:border-[var(--app-accent)] disabled:opacity-50 transition-colors"
              >
                {recalculatingScope === 'all' ? (
                  <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
                ) : (
                  <Sparkles className="h-3 w-3" aria-hidden="true" />
                )}
                <span>Ricalcola tutto con AI</span>
              </button>
            )}
            <span className="text-[11px] text-[var(--app-text-subtle)]">
              {colorChoice === 'auto'
                ? 'Auto AI'
                : NOTE_COLORS[colorChoice].label}
            </span>
          </div>
        </div>

        <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
          <button
            type="button"
            disabled={isRecording || anyAiBusy}
            onClick={() => setColorChoice('auto')}
            aria-pressed={colorChoice === 'auto'}
            className={`min-h-[38px] inline-flex items-center gap-1.5 rounded-xl border px-2.5 py-1.5 text-xs font-semibold transition-all shrink-0 whitespace-nowrap ${
              colorChoice === 'auto'
                ? 'border-[var(--app-btn-bg)] bg-[var(--app-btn-bg)] text-[var(--app-btn-text)]'
                : 'border-[var(--app-accent-soft-border)] bg-[var(--app-accent-soft)] text-[var(--app-accent-text)] hover:border-[var(--app-accent)]'
            }`}
          >
            <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Auto AI</span>
          </button>

          {NOTE_COLOR_LIST.map((col) => {
            const active = colorChoice === col.key;
            return (
              <button
                key={col.key}
                type="button"
                disabled={isRecording || anyAiBusy}
                onClick={() => setColorChoice(col.key)}
                aria-pressed={active}
                title={`${col.label} — ${col.valenceLabel}`}
                className={`min-h-[38px] inline-flex items-center gap-1.5 rounded-xl border px-2.5 py-1.5 text-xs font-medium transition-all shrink-0 whitespace-nowrap ${
                  active
                    ? 'border-[var(--app-btn-bg)] bg-[var(--app-btn-bg)] text-[var(--app-btn-text)]'
                    : 'border-[var(--app-border-soft)] bg-[var(--app-card)] text-[var(--app-text-muted)] hover:border-[var(--app-accent-soft-border)]'
                }`}
              >
                <span
                  className={`h-3 w-3 rounded-full border shrink-0 ${col.swatchClass}`}
                  aria-hidden="true"
                />
                <span>{col.label}</span>
              </button>
            );
          })}
        </div>

        {/* 6 Sensation Dimension Scores (AI / manual with press-and-drag intermediate bar) */}
        <div className="mt-3 pt-3 border-t border-[var(--app-divider)]">
          <SensationScoreSelector
            scores={manualDimensionScores}
            allowAutoReset
            compact
            disabled={isRecording || anyAiBusy}
            onChange={(nextScores) => {
              userEditedScoresRef.current = true;
              setManualDimensionScores(nextScores);
            }}
            onRecalculateSensationsAi={() => void handleRecalculateSensationsOnly()}
            canRecalculateSensationsAi={canRecalculateSensations}
            recalculatingSensations={recalculatingScope === 'sensations'}
          />
        </div>
      </div>

      {inputMode === 'voice' ? (
        <div className="mt-4 space-y-3">
          {/* Audio Waveform Bar + Inline Record/Stop & Upload Controls right next to the bar */}
          <div
            className={`rounded-2xl border p-3.5 sm:p-4 transition-colors space-y-3 ${
              isRecording
                ? 'border-rose-300 bg-rose-50/70 dark:border-rose-500/40 dark:bg-rose-950/35'
                : anyAiBusy
                  ? 'border-[var(--app-accent-soft-border)] bg-[var(--app-accent-soft)]'
                  : 'border-[var(--app-border-soft)] bg-[var(--app-card-alt)]'
            }`}
          >
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="font-medium text-[var(--app-text-muted)] min-w-0">
                {isRecording
                  ? 'Registrazione in corso'
                  : anyAiBusy
                    ? 'Trascrivo e analizzo con AI...'
                    : pendingAudio
                      ? 'Audio registrato e pronto'
                      : 'Pronto per registrare'}
              </span>
              <span className="font-mono font-semibold text-[var(--app-text)] tabular-nums shrink-0">
                {formatDuration(
                  isRecording
                    ? elapsedSeconds
                    : pendingAudio
                      ? pendingAudio.durationSeconds
                      : elapsedSeconds
                )}
              </span>
            </div>

            {/* 24-bar Audio Visualizer with Record Button Placed Directly Beside It */}
            <div className="flex items-center gap-2">
              <div
                className="flex-1 min-w-0 flex h-12 items-center justify-between gap-1"
                aria-hidden="true"
              >
                {levels.map((level, idx) => (
                  <div
                    key={idx}
                    className={`flex-1 rounded-full transition-all duration-75 ${
                      isRecording
                        ? 'bg-rose-500'
                        : anyAiBusy
                          ? 'bg-purple-500 dark:bg-purple-400'
                          : 'bg-purple-300/80 dark:bg-purple-400/50'
                    }`}
                    style={{ height: `${Math.round(level * 100)}%` }}
                  />
                ))}
              </div>

              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  disabled={anyAiBusy}
                  onClick={handleToggleRecord}
                  aria-label={
                    isRecording
                      ? 'Termina registrazione e trascrivi'
                      : 'Registra nota vocale'
                  }
                  title={isRecording ? 'Stop e trascrivi' : 'Registra'}
                  className={`h-[42px] w-[42px] min-h-[42px] min-w-[42px] inline-flex items-center justify-center rounded-xl transition-all active:scale-[0.97] disabled:opacity-60 ${
                    isRecording
                      ? 'bg-rose-600 text-white hover:bg-rose-700 shadow-xs'
                      : 'bg-[var(--app-btn-bg)] text-[var(--app-btn-text)] hover:bg-[var(--app-btn-bg-hover)] shadow-xs'
                  }`}
                >
                  {anyAiBusy ? (
                    <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                  ) : isRecording ? (
                    <Square className="h-3.5 w-3.5 fill-current" aria-hidden="true" />
                  ) : (
                    <Mic className="h-4 w-4" aria-hidden="true" />
                  )}
                </button>

                {isRecording && (
                  <button
                    type="button"
                    onClick={cancelRecording}
                    aria-label="Annulla registrazione"
                    title="Annulla registrazione"
                    className="min-h-[42px] min-w-[40px] inline-flex items-center justify-center rounded-xl border border-[var(--app-border-soft)] bg-[var(--app-card)] text-[var(--app-text-muted)] hover:bg-[var(--app-card-alt)] transition-colors"
                  >
                    <X className="h-4 w-4" />
                  </button>
                )}

                {anyAiBusy && (
                  <button
                    type="button"
                    onClick={cancelProcessing}
                    aria-label="Annulla elaborazione AI"
                    title="Annulla elaborazione AI"
                    className="min-h-[42px] min-w-[40px] inline-flex items-center justify-center rounded-xl border border-[var(--app-border-soft)] bg-[var(--app-card)] text-[var(--app-text-muted)] hover:bg-[var(--app-card-alt)] transition-colors"
                  >
                    <X className="h-4 w-4" />
                  </button>
                )}

                {!isRecording && !anyAiBusy && (
                  <label
                    title="Carica memo vocale da File o Memo Vocali iPhone"
                    className="min-h-[42px] min-w-[40px] cursor-pointer inline-flex items-center justify-center rounded-xl border border-[var(--app-border-soft)] bg-[var(--app-card)] text-[var(--app-text-muted)] hover:border-[var(--app-accent-soft-border)] hover:bg-[var(--app-accent-soft)] transition-colors"
                  >
                    <Upload className="h-4 w-4" aria-hidden="true" />
                    <span className="sr-only">Carica file audio</span>
                    <input
                      type="file"
                      accept="audio/*,.m4a,.mp3,.wav,.webm"
                      onChange={handleUploadAudio}
                      className="hidden"
                    />
                  </label>
                )}
              </div>
            </div>

            {pendingAudio && pendingAudioUrl && !isRecording && (
              <div className="pt-2 border-t border-[var(--app-divider)] flex flex-col gap-2">
                <audio controls src={pendingAudioUrl} className="w-full h-9" preload="metadata" />
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <button
                    type="button"
                    disabled={anyAiBusy}
                    onClick={() => processAudioPayload(pendingAudio)}
                    className="inline-flex items-center gap-1 text-[11px] font-medium text-[var(--app-accent-text)] hover:underline disabled:opacity-50"
                  >
                    <RefreshCw className="h-3 w-3" aria-hidden="true" />
                    <span>Ritrascrivi audio con AI</span>
                  </button>
                  <button
                    type="button"
                    disabled={anyAiBusy}
                    onClick={() => void resetCreationForm()}
                    className="inline-flex items-center gap-1 text-[11px] font-medium text-rose-600 dark:text-rose-400 hover:underline disabled:opacity-50"
                  >
                    <Trash2 className="h-3 w-3" aria-hidden="true" />
                    <span>Scarta bozza</span>
                  </button>
                </div>
              </div>
            )}
          </div>

          {/* Editable Draft Preview in Voice Mode (transcript, bullets, reminders + Ricalcola tutto con AI) */}
          {showDraftEditorInVoice && !isRecording && (
            <div className="rounded-2xl border border-[var(--app-border-soft)] bg-[var(--app-card-alt)] p-3.5 space-y-3">
              <div>
                <div className="flex items-center justify-between gap-2 mb-1.5">
                  <label
                    htmlFor="voice-draft-transcript"
                    className="text-xs font-medium text-[var(--app-text-muted)]"
                  >
                    Trascrizione / testo modificabile
                  </label>
                  <button
                    type="button"
                    disabled={anyAiBusy || !canRecalculateDraft}
                    onClick={() => void handleRecalculateDraftWithAi()}
                    className="inline-flex items-center gap-1 text-[11px] font-semibold text-[var(--app-accent)] hover:underline disabled:opacity-45"
                  >
                    {recalculatingScope === 'all' ? (
                      <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
                    ) : (
                      <Sparkles className="h-3 w-3" aria-hidden="true" />
                    )}
                    <span>Ricalcola tutto con AI</span>
                  </button>
                </div>
                <textarea
                  id="voice-draft-transcript"
                  rows={3}
                  value={manualText}
                  onChange={(e) => setManualText(e.target.value)}
                  placeholder="Trascrizione vocale o note aggiuntive prima di salvare..."
                  className="w-full rounded-xl border border-[var(--app-border-soft)] bg-[var(--app-card)] p-2.5 text-sm text-[var(--app-text)] placeholder:text-[var(--app-text-subtle)] focus:border-[var(--app-accent)] focus:outline-none"
                />
              </div>

              {draftBullets.length > 0 && (
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] font-semibold text-[var(--app-text-muted)]">
                      Sintesi sensazioni rilevata
                    </span>
                    <button
                      type="button"
                      onClick={() => setDraftBullets((prev) => [...prev, ''])}
                      className="inline-flex items-center gap-1 text-[11px] font-medium text-[var(--app-accent-text)] hover:underline"
                    >
                      <Plus className="h-3 w-3" aria-hidden="true" />
                      <span>Aggiungi</span>
                    </button>
                  </div>
                  {draftBullets.map((b, idx) => (
                    <div key={idx} className="flex items-center gap-1.5">
                      <input
                        type="text"
                        value={b}
                        onChange={(e) =>
                          setDraftBullets((prev) =>
                            prev.map((item, i) => (i === idx ? e.target.value : item))
                          )
                        }
                        className="flex-1 min-h-[34px] rounded-lg border border-[var(--app-border-soft)] bg-[var(--app-card)] px-2.5 py-1 text-xs text-[var(--app-text)] focus:border-[var(--app-accent)] focus:outline-none"
                      />
                      <button
                        type="button"
                        onClick={() =>
                          setDraftBullets((prev) => prev.filter((_, i) => i !== idx))
                        }
                        aria-label={`Rimuovi sensazione ${idx + 1}`}
                        className="h-8 w-8 inline-flex items-center justify-center rounded-lg text-[var(--app-text-subtle)] hover:text-rose-600"
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
              )}

              {draftReminders.length > 0 && (
                <div className="space-y-1.5">
                  <span className="flex items-center gap-1 text-[11px] font-semibold text-[var(--app-text-muted)]">
                    <Bell className="h-3 w-3 text-[var(--app-accent)]" aria-hidden="true" />
                    Frasi e promemoria estratti
                  </span>
                  {draftReminders.map((r, idx) => (
                    <div key={idx} className="flex items-center gap-1.5">
                      <input
                        type="text"
                        value={r}
                        onChange={(e) =>
                          setDraftReminders((prev) =>
                            prev.map((item, i) => (i === idx ? e.target.value : item))
                          )
                        }
                        className="flex-1 min-h-[34px] rounded-lg border border-[var(--app-border-soft)] bg-[var(--app-card)] px-2.5 py-1 text-xs text-[var(--app-text)] focus:border-[var(--app-accent)] focus:outline-none"
                      />
                      <button
                        type="button"
                        onClick={() =>
                          setDraftReminders((prev) => prev.filter((_, i) => i !== idx))
                        }
                        aria-label={`Rimuovi promemoria ${idx + 1}`}
                        className="h-8 w-8 inline-flex items-center justify-center rounded-lg text-[var(--app-text-subtle)] hover:text-rose-600"
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* Explicit "Aggiungi al diario" CTA in Voice Mode */}
          <button
            type="button"
            disabled={isRecording || anyAiBusy || !canAddToDiary}
            onClick={() => void handleSaveNewNoteToDiary()}
            className="w-full min-h-[48px] inline-flex items-center justify-center gap-2 rounded-2xl bg-[var(--app-btn-bg)] px-5 py-2.5 text-sm font-semibold text-[var(--app-btn-text)] hover:bg-[var(--app-btn-bg-hover)] disabled:opacity-50 transition-colors"
          >
            {anyAiBusy ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                Analizzo nota e colore...
              </>
            ) : (
              <>
                <FileText className="h-4 w-4" aria-hidden="true" />
                Aggiungi al diario
              </>
            )}
          </button>
        </div>
      ) : (
        <form onSubmit={handleManualSubmit} className="mt-4 space-y-3">
          <textarea
            value={manualText}
            onChange={(e) => setManualText(e.target.value)}
            rows={4}
            placeholder="Scrivi come ti senti ora (es. livello di stress, energia, focus o pensieri)..."
            className="w-full rounded-2xl border border-[var(--app-border-soft)] bg-[var(--app-card-alt)] p-3.5 text-sm text-[var(--app-text)] placeholder:text-[var(--app-text-subtle)] focus:border-[var(--app-accent)] focus:bg-[var(--app-card)] focus:outline-none"
          />

          {(hasAiDraft || draftBullets.length > 0 || draftReminders.length > 0) && (
            <div className="rounded-2xl border border-[var(--app-border-soft)] bg-[var(--app-card-alt)] p-3 space-y-2.5">
              {draftBullets.length > 0 && (
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] font-semibold text-[var(--app-text-muted)]">
                      Sintesi sensazioni (AI / modificabile)
                    </span>
                    <button
                      type="button"
                      onClick={() => setDraftBullets((prev) => [...prev, ''])}
                      className="inline-flex items-center gap-1 text-[11px] font-medium text-[var(--app-accent-text)] hover:underline"
                    >
                      <Plus className="h-3 w-3" aria-hidden="true" />
                      <span>Aggiungi</span>
                    </button>
                  </div>
                  {draftBullets.map((b, idx) => (
                    <div key={idx} className="flex items-center gap-1.5">
                      <input
                        type="text"
                        value={b}
                        onChange={(e) =>
                          setDraftBullets((prev) =>
                            prev.map((item, i) => (i === idx ? e.target.value : item))
                          )
                        }
                        className="flex-1 min-h-[34px] rounded-lg border border-[var(--app-border-soft)] bg-[var(--app-card)] px-2.5 py-1 text-xs text-[var(--app-text)] focus:border-[var(--app-accent)] focus:outline-none"
                      />
                      <button
                        type="button"
                        onClick={() =>
                          setDraftBullets((prev) => prev.filter((_, i) => i !== idx))
                        }
                        aria-label={`Rimuovi sensazione ${idx + 1}`}
                        className="h-8 w-8 inline-flex items-center justify-center rounded-lg text-[var(--app-text-subtle)] hover:text-rose-600"
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
              )}

              {draftReminders.length > 0 && (
                <div className="space-y-1.5">
                  <span className="flex items-center gap-1 text-[11px] font-semibold text-[var(--app-text-muted)]">
                    <Bell className="h-3 w-3 text-[var(--app-accent)]" aria-hidden="true" />
                    Frasi e promemoria estratti
                  </span>
                  {draftReminders.map((r, idx) => (
                    <div key={idx} className="flex items-center gap-1.5">
                      <input
                        type="text"
                        value={r}
                        onChange={(e) =>
                          setDraftReminders((prev) =>
                            prev.map((item, i) => (i === idx ? e.target.value : item))
                          )
                        }
                        className="flex-1 min-h-[34px] rounded-lg border border-[var(--app-border-soft)] bg-[var(--app-card)] px-2.5 py-1 text-xs text-[var(--app-text)] focus:border-[var(--app-accent)] focus:outline-none"
                      />
                      <button
                        type="button"
                        onClick={() =>
                          setDraftReminders((prev) => prev.filter((_, i) => i !== idx))
                        }
                        aria-label={`Rimuovi promemoria ${idx + 1}`}
                        className="h-8 w-8 inline-flex items-center justify-center rounded-lg text-[var(--app-text-subtle)] hover:text-rose-600"
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          <button
            type="submit"
            disabled={anyAiBusy || !canAddToDiary}
            className="w-full min-h-[48px] inline-flex items-center justify-center gap-2 rounded-2xl bg-[var(--app-btn-bg)] px-5 py-2.5 text-sm font-semibold text-[var(--app-btn-text)] hover:bg-[var(--app-btn-bg-hover)] disabled:opacity-50 transition-colors"
          >
            {anyAiBusy ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                Analizzo sensazioni e colore...
              </>
            ) : (
              <>
                <FileText className="h-4 w-4" aria-hidden="true" />
                Aggiungi al diario di oggi
              </>
            )}
          </button>
        </form>
      )}

      {activeError && (
        <div
          role="alert"
          className="mt-4 rounded-xl border border-rose-200 bg-rose-50 dark:border-rose-500/40 dark:bg-rose-950/40 p-3 text-xs text-rose-800 dark:text-rose-200 space-y-2.5"
        >
          <div className="flex items-start gap-2">
            <AlertCircle className="h-4 w-4 shrink-0 text-rose-600 dark:text-rose-400 mt-0.5" aria-hidden="true" />
            <span className="leading-relaxed">{activeError}</span>
          </div>
          {pendingAudio && !anyAiBusy && (
            <div className="flex flex-wrap items-center gap-2 pl-6">
              <button
                type="button"
                onClick={() => processAudioPayload(pendingAudio)}
                className="min-h-[36px] inline-flex items-center gap-1.5 rounded-lg bg-rose-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-rose-800 transition-colors"
              >
                <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                Riprova trascrizione
              </button>
              <button
                type="button"
                onClick={handleSaveAudioWithoutTranscript}
                className="min-h-[36px] inline-flex items-center gap-1.5 rounded-lg border border-rose-300 dark:border-rose-500/50 bg-white dark:bg-rose-950/60 px-3 py-1.5 text-xs font-medium text-rose-900 dark:text-rose-100 hover:bg-rose-100/60 transition-colors"
              >
                Salva solo audio
              </button>
            </div>
          )}
        </div>
      )}
    </section>
  );
};
