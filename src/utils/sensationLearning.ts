import type { EntryDimensionScores, NoteColor, SensationDimensionKey } from '../types/note';

const LEARNING_STORAGE_KEY = 'miciomiao_sensation_learning_v1';
const MAX_LEARNED_EXAMPLES = 150;

const DIM_KEYS: SensationDimensionKey[] = [
  'umore',
  'energia_mentale',
  'energia_fisica',
  'stress',
  'ansia',
  'focus',
];

const DIM_LABELS: Record<SensationDimensionKey, string> = {
  umore: 'umore',
  energia_mentale: 'energia_mentale',
  energia_fisica: 'energia_fisica',
  stress: 'stress',
  ansia: 'ansia',
  focus: 'focus',
};

const VALID_COLORS = new Set<NoteColor>([
  'celeste',
  'sky',
  'amber',
  'light_red',
  'red',
  'anthracite',
]);

const LEARNING_STOPWORDS = new Set([
  'il',
  'lo',
  'la',
  'i',
  'gli',
  'le',
  'un',
  'uno',
  'una',
  'di',
  'del',
  'dello',
  'della',
  'dei',
  'degli',
  'delle',
  'a',
  'al',
  'allo',
  'alla',
  'ai',
  'agli',
  'alle',
  'da',
  'dal',
  'dallo',
  'dalla',
  'in',
  'nel',
  'nello',
  'nella',
  'nei',
  'negli',
  'nelle',
  'con',
  'su',
  'sul',
  'sulla',
  'per',
  'tra',
  'fra',
  'che',
  'chi',
  'cui',
  'come',
  'quando',
  'dove',
  'mentre',
  'ed',
  'ma',
  'se',
  'mi',
  'ti',
  'si',
  'ci',
  'vi',
  'ne',
  'ho',
  'ha',
  'hai',
  'abbiamo',
  'hanno',
  'sono',
  'sei',
  'siamo',
  'era',
  'ero',
  'stato',
  'stata',
  'essere',
  'avere',
  'questo',
  'questa',
  'questi',
  'queste',
  'quello',
  'quella',
  'poi',
  'anche',
  'perche',
  'cosi',
  'solo',
  'ora',
  'adesso',
  'oggi',
  'ieri',
]);

export interface LearnedSensationExample {
  entryId: string;
  text: string;
  tokens: string[];
  scores: Record<SensationDimensionKey, number>;
  predictedBefore?: EntryDimensionScores;
  modifiedDimensions: SensationDimensionKey[];
  color: NoteColor;
  updatedAt: string;
}

function clampScore(v: number): number {
  return Math.max(-2, Math.min(2, v));
}

function roundScore(v: number): number {
  return Math.round(clampScore(v) * 10) / 10;
}

function stemToken(raw: string): string {
  let t = raw;
  if (t.length > 6 && t.endsWith('mente')) {
    t = t.slice(0, -5);
  } else if (t.length > 6 && (t.endsWith('zione') || t.endsWith('zioni'))) {
    t = t.slice(0, -5);
  } else if (t.length > 5 && (t.endsWith('ezza') || t.endsWith('ezze'))) {
    t = t.slice(0, -4);
  }
  if (t.length >= 5 && /[aeio]$/.test(t)) {
    t = t.slice(0, -1);
  }
  return t;
}

export function extractLearningTokens(text: string): string[] {
  const norm = (text || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[’']/g, ' ')
    .replace(/[^a-z0-9\s]/g, ' ')
    .trim();

  if (!norm) return [];
  const words = norm
    .split(/\s+/)
    .filter((w) => w.length >= 2 && !LEARNING_STOPWORDS.has(w))
    .map(stemToken);

  const tokens: string[] = [];
  const seen = new Set<string>();
  const pushTok = (tok: string) => {
    if (!tok || seen.has(tok)) return;
    seen.add(tok);
    tokens.push(tok);
  };

  for (let i = 0; i < words.length; i++) {
    if (words[i].length >= 3) {
      pushTok(words[i]);
    }
    if (i < words.length - 1) {
      pushTok(`${words[i]}_${words[i + 1]}`);
    }
  }
  return tokens.slice(0, 44);
}

function sanitizeFullScores(raw: unknown): Record<SensationDimensionKey, number> | null {
  if (!raw || typeof raw !== 'object') return null;
  const src = raw as Record<string, unknown>;
  const out: Partial<Record<SensationDimensionKey, number>> = {};
  let validCount = 0;
  for (const k of DIM_KEYS) {
    const val = src[k];
    if (typeof val === 'number' && Number.isFinite(val)) {
      out[k] = roundScore(val);
      validCount++;
    }
  }
  if (validCount === 0) return null;
  const defined = Object.values(out).filter((v): v is number => typeof v === 'number');
  const avg = defined.reduce((a, b) => a + b, 0) / defined.length;
  return {
    umore: out.umore ?? roundScore(avg),
    energia_mentale: out.energia_mentale ?? roundScore(avg),
    energia_fisica: out.energia_fisica ?? roundScore(avg),
    stress: out.stress ?? roundScore(avg),
    ansia: out.ansia ?? roundScore(avg),
    focus: out.focus ?? roundScore(avg),
  };
}

function sanitizePartialScores(raw: unknown): EntryDimensionScores | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const src = raw as Record<string, unknown>;
  const out: EntryDimensionScores = {};
  let hasAny = false;
  for (const k of DIM_KEYS) {
    const val = src[k];
    if (typeof val === 'number' && Number.isFinite(val)) {
      out[k] = roundScore(val);
      hasAny = true;
    }
  }
  return hasAny ? out : undefined;
}

export function sanitizeLearnedExamples(raw: unknown): LearnedSensationExample[] {
  if (!Array.isArray(raw)) return [];
  const out: LearnedSensationExample[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const r = item as Record<string, unknown>;
    const text = typeof r.text === 'string' ? r.text.trim().slice(0, 500) : '';
    const scores = sanitizeFullScores(r.scores);
    if (!text || !scores) continue;
    const entryId =
      typeof r.entryId === 'string' && r.entryId.trim()
        ? r.entryId.trim()
        : `ex_${out.length}_${text.slice(0, 12)}`;
    const tokens =
      Array.isArray(r.tokens) && r.tokens.length > 0
        ? r.tokens.map((t) => String(t)).filter(Boolean).slice(0, 44)
        : extractLearningTokens(text);
    const predictedBefore = sanitizePartialScores(r.predictedBefore);
    const modifiedDimensions = Array.isArray(r.modifiedDimensions)
      ? r.modifiedDimensions.filter((d): d is SensationDimensionKey =>
          DIM_KEYS.includes(d as SensationDimensionKey)
        )
      : [...DIM_KEYS];
    const color: NoteColor =
      typeof r.color === 'string' && VALID_COLORS.has(r.color as NoteColor)
        ? (r.color as NoteColor)
        : 'amber';
    const updatedAt =
      typeof r.updatedAt === 'string' && r.updatedAt ? r.updatedAt : new Date().toISOString();
    out.push({
      entryId,
      text,
      tokens,
      scores,
      ...(predictedBefore ? { predictedBefore } : {}),
      modifiedDimensions,
      color,
      updatedAt,
    });
  }
  return out
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
    .slice(0, MAX_LEARNED_EXAMPLES);
}

let memoryCache: LearnedSensationExample[] | null = null;

export function loadLearnedSensationExamples(): LearnedSensationExample[] {
  if (memoryCache !== null) return memoryCache;
  if (typeof localStorage === 'undefined') {
    memoryCache = [];
    return memoryCache;
  }
  try {
    const raw = localStorage.getItem(LEARNING_STORAGE_KEY);
    if (!raw) {
      memoryCache = [];
      return memoryCache;
    }
    const parsed = JSON.parse(raw);
    memoryCache = sanitizeLearnedExamples(parsed);
    return memoryCache;
  } catch {
    memoryCache = [];
    return memoryCache;
  }
}

export function saveLearnedSensationExamples(examples: LearnedSensationExample[]): void {
  const sanitized = sanitizeLearnedExamples(examples);
  memoryCache = sanitized;
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.setItem(LEARNING_STORAGE_KEY, JSON.stringify(sanitized));
  } catch {
    // ignore storage quota errors
  }
}

export function mergeLearnedSensationExamples(
  incomingRaw: unknown,
  mode: 'merge' | 'replace' = 'merge'
): LearnedSensationExample[] {
  const incoming = sanitizeLearnedExamples(incomingRaw);
  if (mode === 'replace') {
    saveLearnedSensationExamples(incoming);
    return incoming;
  }
  const current = loadLearnedSensationExamples();
  const map = new Map<string, LearnedSensationExample>(current.map((e) => [e.entryId, e]));
  for (const inc of incoming) {
    const prev = map.get(inc.entryId);
    if (!prev || inc.updatedAt >= prev.updatedAt) {
      map.set(inc.entryId, inc);
    }
  }
  const merged = Array.from(map.values())
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
    .slice(0, MAX_LEARNED_EXAMPLES);
  saveLearnedSensationExamples(merged);
  return merged;
}

export function recordUserSensationLearning(params: {
  entryId: string;
  text: string;
  scores: EntryDimensionScores;
  predictedBefore?: EntryDimensionScores;
  color: NoteColor;
  forceRecord?: boolean;
}): void {
  const cleanText = (params.text || '').trim();
  if (!cleanText || cleanText === '[SILENZIO]') return;

  const fullScores = sanitizeFullScores(params.scores);
  if (!fullScores) return;

  const modifiedDimensions: SensationDimensionKey[] = [];
  if (params.predictedBefore) {
    for (const k of DIM_KEYS) {
      const pred = params.predictedBefore[k];
      if (typeof pred === 'number' && Math.abs(fullScores[k] - pred) >= 0.1) {
        modifiedDimensions.push(k);
      } else if (pred === undefined && typeof params.scores[k] === 'number') {
        modifiedDimensions.push(k);
      }
    }
  } else {
    for (const k of DIM_KEYS) {
      if (typeof params.scores[k] === 'number') {
        modifiedDimensions.push(k);
      }
    }
  }

  if (modifiedDimensions.length === 0 && !params.forceRecord) {
    return;
  }

  const nextItem: LearnedSensationExample = {
    entryId: params.entryId,
    text: cleanText.slice(0, 500),
    tokens: extractLearningTokens(cleanText),
    scores: fullScores,
    ...(params.predictedBefore ? { predictedBefore: sanitizePartialScores(params.predictedBefore) } : {}),
    modifiedDimensions: modifiedDimensions.length > 0 ? modifiedDimensions : [...DIM_KEYS],
    color: params.color,
    updatedAt: new Date().toISOString(),
  };

  const current = loadLearnedSensationExamples().filter((e) => e.entryId !== params.entryId);
  saveLearnedSensationExamples([nextItem, ...current]);
}

function computeTokenSimilarity(tokensA: string[], tokensB: string[]): number {
  if (tokensA.length === 0 || tokensB.length === 0) return 0;
  const setB = new Set(tokensB);
  let matchedWeight = 0;
  let totalAWeight = 0;
  let totalBWeight = 0;

  for (const tok of tokensA) {
    const w = tok.includes('_') ? 1.55 : 1.0;
    totalAWeight += w;
    if (setB.has(tok)) {
      matchedWeight += w;
    }
  }
  for (const tok of tokensB) {
    totalBWeight += tok.includes('_') ? 1.55 : 1.0;
  }

  if (matchedWeight <= 0) return 0;
  const unionWeight = totalAWeight + totalBWeight - matchedWeight;
  const jaccard = unionWeight > 0 ? matchedWeight / unionWeight : 0;
  const minWeight = Math.min(totalAWeight, totalBWeight);
  const containment = minWeight > 0 ? matchedWeight / minWeight : 0;
  return jaccard * 0.62 + containment * 0.38;
}

function computeDimensionBiases(
  examples: LearnedSensationExample[]
): Record<SensationDimensionKey, number> {
  const biases: Record<SensationDimensionKey, number> = {
    umore: 0,
    energia_mentale: 0,
    energia_fisica: 0,
    stress: 0,
    ansia: 0,
    focus: 0,
  };
  for (const k of DIM_KEYS) {
    let deltaSum = 0;
    let weightSum = 0;
    let count = 0;
    examples.forEach((ex, idx) => {
      const pred = ex.predictedBefore?.[k];
      if (typeof pred !== 'number') return;
      const diff = ex.scores[k] - pred;
      if (Math.abs(diff) < 0.05) return;
      const recency = Math.max(0.4, 1 - idx * 0.02);
      deltaSum += diff * recency;
      weightSum += recency;
      count++;
    });
    if (count >= 2 && weightSum > 0) {
      biases[k] = Math.max(-0.65, Math.min(0.65, (deltaSum / weightSum) * 0.48));
    }
  }
  return biases;
}

export function applyLearnedSensationCalibration(
  text: string,
  baseScores: EntryDimensionScores
): EntryDimensionScores {
  const examples = loadLearnedSensationExamples();
  const clean = (text || '').trim();
  if (examples.length === 0 || !clean || clean === '[SILENZIO]') {
    return baseScores;
  }

  const queryTokens = extractLearningTokens(clean);
  if (queryTokens.length === 0) {
    return baseScores;
  }

  const biases = computeDimensionBiases(examples);

  const scoredMatches = examples
    .map((ex, idx) => {
      const sim = computeTokenSimilarity(queryTokens, ex.tokens);
      const recency = Math.max(0.55, 1 - idx * 0.01);
      return { ex, sim, recency };
    })
    .filter((m) => m.sim >= 0.16)
    .sort((a, b) => b.sim * b.recency - a.sim * a.recency)
    .slice(0, 10);

  const out: EntryDimensionScores = { ...baseScores };

  for (const k of DIM_KEYS) {
    const baseVal = out[k];
    const hasBase = typeof baseVal === 'number' && Number.isFinite(baseVal);
    const bias = biases[k];

    let knnSum = 0;
    let knnWeightSum = 0;
    let maxMatchStrength = 0;

    for (const m of scoredMatches) {
      const wasModified = m.ex.modifiedDimensions.includes(k);
      const w = m.sim * m.recency * (wasModified ? 1.85 : 0.9);
      knnSum += m.ex.scores[k] * w;
      knnWeightSum += w;
      if (m.sim * (wasModified ? 1.1 : 0.85) > maxMatchStrength) {
        maxMatchStrength = Math.min(1, m.sim * (wasModified ? 1.1 : 0.85));
      }
    }

    if (knnWeightSum > 0) {
      const knnTarget = knnSum / knnWeightSum;
      const conf = Math.min(0.76, maxMatchStrength * 0.85);
      if (hasBase) {
        const biasedBase = clampScore(baseVal + bias * 0.45);
        out[k] = roundScore(biasedBase * (1 - conf) + knnTarget * conf);
      } else if (maxMatchStrength >= 0.24) {
        out[k] = roundScore(knnTarget);
      }
    } else if (hasBase && Math.abs(bias) >= 0.08) {
      out[k] = roundScore(baseVal + bias * 0.45);
    }
  }

  return out;
}

export function buildAiLearningContext(queryText?: string): string {
  const examples = loadLearnedSensationExamples();
  if (examples.length === 0) return '';

  const queryTokens = queryText && queryText.trim() ? extractLearningTokens(queryText) : [];

  const ranked = examples
    .map((ex, idx) => {
      const recency = Math.max(0.3, 1 - idx * 0.015);
      const sim = queryTokens.length > 0 ? computeTokenSimilarity(queryTokens, ex.tokens) : 0;
      const modBoost = ex.modifiedDimensions.length * 0.12;
      const score = sim * 3.4 + modBoost + recency * 0.5;
      return { ex, score };
    })
    .sort((a, b) => b.score - a.score)
    .slice(0, 7)
    .map((r) => r.ex);

  if (ranked.length === 0) return '';

  const biases = computeDimensionBiases(examples);
  const biasParts: string[] = [];
  for (const k of DIM_KEYS) {
    if (Math.abs(biases[k]) >= 0.16) {
      const dir = biases[k] > 0 ? '+' : '';
      biasParts.push(`${DIM_LABELS[k]} (${dir}${biases[k].toFixed(2)})`);
    }
  }

  const lines: string[] = [];
  for (const ex of ranked) {
    const snippet = ex.text.replace(/\s+/g, ' ').slice(0, 150);
    const s = ex.scores;
    lines.push(
      `- "${snippet}" -> {umore:${s.umore}, energia_mentale:${s.energia_mentale}, energia_fisica:${s.energia_fisica}, stress:${s.stress}, ansia:${s.ansia}, focus:${s.focus}}`
    );
  }

  let context = `Esempi calibrati dall'utente (applica il suo stesso metro per "dimensionScores"):\n${lines.join('\n')}`;
  if (biasParts.length > 0) {
    context += `\nTendenza personale rispetto alla media: ${biasParts.join(', ')}.`;
  }
  return context.slice(0, 2200);
}
