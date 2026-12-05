import type {
  DailyNote,
  EntryDimensionScores,
  NoteColor,
  NoteEntry,
  SensationDimensionKey,
} from '../types/note';
import { compareExtendedDayTimes } from './dateUtils';
import { NEGATIVE_SPLIT_GRADIENT, NOTE_COLORS } from './noteColors';
import {
  applyLearnedSensationCalibration,
  recordUserSensationLearning,
} from './sensationLearning';

export type { EntryDimensionScores, SensationDimensionKey };

export interface SensationDimensionMeta {
  key: SensationDimensionKey;
  label: string;
  shortLabel: string;
  color: string;
  scaleHint: string;
}

export const SENSATION_DIMENSIONS: SensationDimensionMeta[] = [
  {
    key: 'umore',
    label: 'Umore',
    shortLabel: 'Umore',
    color: '#C4B5FD',
    scaleHint: '+2 felice · -2 giù',
  },
  {
    key: 'energia_mentale',
    label: 'Energia mentale',
    shortLabel: 'Mentale',
    color: '#86EFAC',
    scaleHint: '+2 lucido · -2 scarico',
  },
  {
    key: 'energia_fisica',
    label: 'Energia fisica',
    shortLabel: 'Fisica',
    color: '#BEF264',
    scaleHint: '+2 carico · -2 stanco',
  },
  {
    key: 'stress',
    label: 'Stress',
    shortLabel: 'Stress',
    color: '#FED7AA',
    scaleHint: '+2 calmo · -2 alto',
  },
  {
    key: 'ansia',
    label: 'Ansia',
    shortLabel: 'Ansia',
    color: '#F5D0FE',
    scaleHint: '+2 quieto · -2 forte',
  },
  {
    key: 'focus',
    label: 'Focus / Concentrazione',
    shortLabel: 'Focus',
    color: '#99F6E4',
    scaleHint: '+2 immerso · -2 distratto',
  },
];

export const SENSATION_DIMENSION_MAP: Record<SensationDimensionKey, SensationDimensionMeta> = {
  umore: SENSATION_DIMENSIONS[0],
  energia_mentale: SENSATION_DIMENSIONS[1],
  energia_fisica: SENSATION_DIMENSIONS[2],
  stress: SENSATION_DIMENSIONS[3],
  ansia: SENSATION_DIMENSIONS[4],
  focus: SENSATION_DIMENSIONS[5],
};

interface WeightedSignalRule {
  dimension: SensationDimensionKey;
  pattern: RegExp;
  baseScore: number; // +2 (best wellbeing) to -2 (worst wellbeing)
  weight?: number;
  allowNegationFlip?: boolean;
}

function normalizeItalianForMatch(raw: string): string {
  return raw
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[’']/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function clampValenceScore(v: number): number {
  return Math.max(-2, Math.min(2, v));
}

function detectIntensityFactor(clause: string): number {
  if (
    /\b(tantissim\w*|moltissim\w*|fortissim\w*|estrem\w*|total\w*|complet\w*|altissim\w*|insostenibil\w*|massim\w*|enorm\w*|profond\w*|atroce|devast\w*|pienissim\w*)\b/.test(
      clause
    )
  ) {
    return 1.35;
  }
  if (
    /\b(molto|tanta|tanto|parecchi\w*|davvero|proprio|abbastanza\s+alt\w*|medio[\s-]alt\w*|elevat\w*|marcata|marcato|forte|intenso|intensa|pesante)\b/.test(
      clause
    )
  ) {
    return 1.15;
  }
  if (/\b(abbastanza|discret\w*|abbondant\w*|piuttosto|sufficient\w*|moderata|moderato|medi[ao])\b/.test(clause)) {
    return 0.78;
  }
  if (/\b(legger\w*|lieve\w*|poco|poca|pochi|poche|un\s+po|appena|minimo|minima|basso|bassa|lievemente)\b/.test(clause)) {
    return 0.52;
  }
  return 1.0;
}

function hasNegationBeforeMatch(clause: string, matchIndex: number): boolean {
  const prefix = clause.slice(Math.max(0, matchIndex - 32), matchIndex);
  return /\b(non|senza|zero|nessun\w*|niente|nulla|passat[ao]|svanit[ao]|calat[ao]|diminuit[ao]|lontano\s+da|libero\s+da|libera\s+da)\s+(?:piu\s+|alcun\w*\s+|molt\w*\s+|tant\w*\s+|un\s+po\s+di\s+)?$/i.test(
    prefix
  );
}

const SIGNAL_RULES: WeightedSignalRule[] = [
  // ===== UMORE (+2 felice / contento -> -2 triste / arrabbiato / apatico) =====
  {
    dimension: 'umore',
    pattern: /\b(contentissim\w*|felicissim\w*|entusiast\w*|raggiante|euforic\w*|splendid\w*|meraviglios\w*|benissimo|alla\s+grande|al\s+top|gioia\s+immensa|super\s+felic\w*|gratissim\w*)\b/g,
    baseScore: 2,
    weight: 1.5,
  },
  {
    dimension: 'umore',
    pattern: /\b(content\w*|felic\w*|gioios\w*|gioia|allegro|allegra|allegria|ottimist\w*|sorrident\w*|soddisfatt\w*|grat\w*|fiduci\w*|seren\w*|buon\s+umore|sto\s+bene|giornata\s+(?:bella|positiva|buona)|bella\s+giornata|umore\s+(?:alto|buono|positivo|ottimo|sereno|sollevato)|sollievo|appagato|appagata|leggerezza)\b/g,
    baseScore: 1.35,
    weight: 1.3,
  },
  {
    dimension: 'umore',
    pattern: /\b(umore\s+(?:normale|neutro|stabile|regolare|medio|cosi\s+cosi|misto)|cosi\s+cosi|altalenante)\b/g,
    baseScore: 0,
    weight: 1.1,
    allowNegationFlip: false,
  },
  {
    dimension: 'umore',
    pattern: /\b(trist\w*|giu\s+di\s+morale|mi\s+sento\s+giu|sto\s+giu|morale\s+(?:basso|a\s+terra)|giu\s+di\s+corda|malincon\w*|delus\w*|amareggiat\w*|demoralizz\w*|scoraggi\w*|giornata\s+(?:no|brutta|storta|grigia)|sto\s+male|umore\s+(?:basso|negativo|cupo|grigio|pessimo|nero)|spento|spenta|abbattut\w*|scontento|insoddisfatt\w*|malumore)\b/g,
    baseScore: -1.35,
    weight: 1.35,
  },
  {
    dimension: 'umore',
    pattern: /\b(depress\w*|disperat\w*|piang\w*|pianto|lacrim\w*|arrabbiat\w*|rabbia|furi\w*|frustrat\w*|esasperat\w*|senso\s+di\s+vuoto|vuoto\s+dentro|a\s+terra|schifo|malissimo|giornata\s+(?:pessima|terribile|orribile)|umore\s+(?:pessimo|terribile|distrugg\w*))\b/g,
    baseScore: -1.9,
    weight: 1.6,
  },

  // ===== ENERGIA MENTALE (+2 lucido/motivato -> -2 confuso/burnout) =====
  {
    dimension: 'energia_mentale',
    pattern: /\b(lucidissim\w*|mente\s+(?:brillante|fresca|limpida|veloce|reattiva|super\s+chiara)|chiarezza\s+totale|energia\s+mentale\s+(?:altissima|al\s+massimo|ottima)|ispiratissim\w*|pieno\s+di\s+idee|in\s+palla)\b/g,
    baseScore: 1.9,
    weight: 1.5,
  },
  {
    dimension: 'energia_mentale',
    pattern: /\b(lucid\w*|lucidita|mente\s+(?:chiara|lucida|attiva|presente|riposata|libera)|energia\s+mentale\s+(?:buona|alta|discreta|positiva|presente)|motivat\w*|ispirat\w*|creativ\w*|produttiv\w*|chiarezza\s+mentale|voglia\s+di\s+fare)\b/g,
    baseScore: 1.3,
    weight: 1.35,
  },
  {
    dimension: 'energia_mentale',
    pattern: /\b(energia\s+mentale\s+(?:media|normale|stabile)|mente\s+(?:normale|stabile))\b/g,
    baseScore: 0,
    weight: 1.1,
    allowNegationFlip: false,
  },
  {
    dimension: 'energia_mentale',
    pattern: /\b(nebbia\s+mentale|mente\s+(?:annebbiata|confusa|lenta|stanca|piena|affollata|chiusa)|confus\w*|spaesat\w*|svogliat\w*|scazz\w*|procrastin\w*|stanchezza\s+mentale|affaticamento\s+mentale|energia\s+mentale\s+(?:bassa|poca|calata|in\s+calo)|testa\s+pesante|fuso|fusa)\b/g,
    baseScore: -1.35,
    weight: 1.4,
  },
  {
    dimension: 'energia_mentale',
    pattern: /\b(burnout|esaurit\w*\s+mental\w*|mente\s+(?:svuotata|fritta|a\s+pezzi|bruciata|bloccata|esaurita)|energia\s+mentale\s+(?:zero|esaurita|scarica|a\s+zero|nulla|assente)|zero\s+voglia|blocco\s+mentale|apatic\w*|apatia|testa\s+(?:che\s+scoppia|fusa|vuota|pesantissim\w*))\b/g,
    baseScore: -1.9,
    weight: 1.6,
  },

  // ===== ENERGIA FISICA (+2 carico/riposato/in forma -> -2 spossato/stanco/senza forze) =====
  {
    dimension: 'energia_fisica',
    pattern: /\b(pien\w*\s+di\s+energi\w*|carichissim\w*|in\s+gran\s+forma|energia\s+fisica\s+(?:altissima|ottima|al\s+top|massima)|dormito\s+(?:benissimo|profondamente)|riposatissim\w*|super\s+attivo|molto\s+energic\w*|forze\s+al\s+massimo)\b/g,
    baseScore: 1.9,
    weight: 1.5,
  },
  {
    dimension: 'energia_fisica',
    pattern: /\b(energia\s+fisica\s+(?:buona|alta|positiva|discreta)|riposat\w*|dormito\s+bene|sonno\s+ristorat\w*|in\s+forma|scattante|tonico|tonica|vigor\w*|forza\s+fisica|corpo\s+(?:leggero|rilassato|attivo|riposato|bene)|allenat\w*\s+bene|energic\w*|ricaricat\w*|attivo|attiva|fresco|fresca|vitalita)\b/g,
    baseScore: 1.3,
    weight: 1.35,
  },
  {
    dimension: 'energia_fisica',
    pattern: /\b(energia\s+fisica\s+(?:normale|media|stabile)|fisicamente\s+(?:normale|stabile|cosi\s+cosi))\b/g,
    baseScore: 0,
    weight: 1.1,
    allowNegationFlip: false,
  },
  {
    dimension: 'energia_fisica',
    pattern: /\b(stanc\w*\s+fisic\w*|fisicamente\s+(?:stanc\w*|scaric\w*|giu|debol\w*)|energia\s+fisica\s+(?:bassa|poca|calata|scarica)|stanc\w*|spossat\w*|fiacc\w*|debol\w*|sonno\b|assonn\w*|abbioccat\w*|dormito\s+(?:poco|male)|insonnia|nottata|fatica\s+fisica|pesantezz\w*\s+(?:fisica|alle\s+gambe|corporea)|mal\s+di\s+testa|emicrania|dolor\w*\s+(?:fisic\w*|schiena|collo|muscol\w*|spalle)|indolenzit\w*|senza\s+forze|scarico|scarica)\b/g,
    baseScore: -1.35,
    weight: 1.35,
  },
  {
    dimension: 'energia_fisica',
    pattern: /\b(a\s+pezzi|distrutto|distrutta|sfinit\w*|esaust\w*|ko\b|croll\w*\s+(?:dal\s+sonno|fisic\w*)|energia\s+fisica\s+(?:zero|esaurita|a\s+terra|nulla)|nessuna\s+forza|corpo\s+(?:bloccato|esausto|spezzato)|debilitat\w*|febbre|influenza|nausea\s+forte|malessere\s+fisico\s+forte)\b/g,
    baseScore: -1.9,
    weight: 1.6,
  },

  // ===== STRESS (+2 calmo/senza stress -> -2 sotto pressione/sovraccarico/esaurito) =====
  {
    dimension: 'stress',
    pattern: /\b(zero\s+stress|nessun\w*\s+stress|senza\s+stress|stress\s*(?:assente|zero|nullo|sciolto|sparito|svanito)|completamente\s+rilassat\w*|profonda\s+calma|ritmo\s+sostenibil\w*|leggero\s+come\s+una\s+piuma)\b/g,
    baseScore: 1.85,
    weight: 1.5,
  },
  {
    dimension: 'stress',
    pattern: /\b(stress\s*(?:basso|lieve|minimo|sotto\s+controllo|gestibile|in\s+calo|ridotto)|rilassat\w*|distes\w*|sciogl\w*\s+(?:le\s+tensioni|lo\s+stress)|decompressione|scarico\s+di\s+tensione|staccato\s+dal\s+lavoro|pausa\s+rigenerant\w*|ritmo\s+(?:calmo|tranquillo|umano))\b/g,
    baseScore: 1.25,
    weight: 1.3,
  },
  {
    dimension: 'stress',
    pattern: /\b(stress\s*(?:medio|moderato|normale|leggero|nella\s+norma)|un\s+po\s+di\s+stress)\b/g,
    baseScore: -0.6,
    weight: 1.15,
  },
  {
    dimension: 'stress',
    pattern: /\b(stress\w*|sotto\s+pressione|pressione\s+(?:alta|forte|costante)|sovraccaric\w*|carico\s+(?:pesante|eccessivo|di\s+lavoro)|giornata\s+(?:pesante|intensa|faticosa|frenetica)|lavoro\s+intenso|troppe\s+cose\s+da\s+fare|corri\w*\s+tutto\s+il\s+giorno|di\s+corsa|fretta\s+(?:continua|costante)|tension\w*|teso|tesa|nervos\w*|irritabil\w*|scadenze\s+pressanti|in\s+affanno|affannat\w*|oppress\w*|soffocat\w*|ingolfat\w*|stress\s*(?:medio[\s-]alto|alto|forte|pesante|elevato|crescente))\b/g,
    baseScore: -1.4,
    weight: 1.45,
  },
  {
    dimension: 'stress',
    pattern: /\b(stress\s*(?:altissimo|estremo|insostenibile|massimo|esplosivo|alle\s+stelle|cronico)|esaurimento\s+nervoso|non\s+ce\s+la\s+faccio\s+piu|scoppio|scoppiando|esplodo|collasso\s+da\s+stress|burnout\s+lavorativo)\b/g,
    baseScore: -2,
    weight: 1.65,
  },

  // ===== ANSIA (+2 quieto/sereno/al sicuro -> -2 agitato/preoccupato/panico) =====
  {
    dimension: 'ansia',
    pattern: /\b(zero\s+ansia|nessun\w*\s+ansia|senza\s+ansia|ansia\s*(?:assente|zero|nulla|sparita|passata|svanita|sciolta)|pace\s+(?:interiore|mentale|profonda)|completamente\s+tranquill\w*|mente\s+quieta|al\s+sicuro)\b/g,
    baseScore: 1.85,
    weight: 1.5,
  },
  {
    dimension: 'ansia',
    pattern: /\b(ansia\s*(?:bassa|calata|ridotta|sotto\s+controllo|passando)|tranquill\w*|calm\w*|serenita|quiete|rassicur\w*|sollevat\w*|fiducia|in\s+pace|respiro\s+(?:calmo|libero|profondo))\b/g,
    baseScore: 1.2,
    weight: 1.25,
  },
  {
    dimension: 'ansia',
    pattern: /\b(ansia\s*(?:lieve|leggera|moderata|bassa\s+di\s+fondo)|un\s+po\s+d\s*ansia|lieve\s+preoccupaz\w*|leggera\s+inquietud\w*)\b/g,
    baseScore: -0.7,
    weight: 1.2,
  },
  {
    dimension: 'ansia',
    pattern: /\b(ansia|ansios\w*|angosc\w*|agitaz\w*|agitat\w*|inquiet\w*|irrequiet\w*|preoccupat\w*|preoccupazion\w*|timor\w*|paur\w*|apprension\w*|rimugin\w*|controll\w*\s+(?:compulsiv\w*|continu\w*|ripetut\w*|mille\s+volte|sempre|tutto|se\s+ho\s+chiuso|porta|gas|chiav\w*|messagg\w*|telefono|notific\w*)|continu\w*\s+a\s+(?:controll\w*|verific\w*)|ricontroll\w*|compulsion\w*|ossession\w*|ritual\w*|fissazion\w*|non\s+riesco\s+a\s+smettere\s+di\s+controll\w*|devo\s+controllare|verifica\w*\s+continu\w*|dubbio\s+continuo|non\s+(?:mi\s+)?riesc\w*\s+(?:a\s+|piu\s+a\s+)?pensar\w*|troppi\s+pensieri|mille\s+pensieri|cascata\s+di\s+pensieri|sovraccarico\s+di\s+pensieri|testa\s+(?:piena|affollata|che\s+frulla|che\s+non\s+si\s+ferma|piena\s+di\s+pensieri)|mente\s+(?:piena|che\s+corre|che\s+non\s+stacca|intasata)|pensieri\s+(?:fissi|intrusivi|ossessivi|in\s+loop|che\s+girano|in\s+continuazione|che\s+corrono|affollati|fastidiosi|negativi)|non\s+stacco\s+la\s+testa|faccio\s+fatica\s+a\s+ragionar\w*|nodo\s+(?:alla\s+gola|allo\s+stomaco)|peso\s+sul\s+petto|stretta\s+al\s+petto|allarme\s+interno|stato\s+d\s*allerta|sulle\s+spine|smangi\w*|ansia\s*(?:media|medio[\s-]alta|alta|forte|costante|crescente))\b/g,
    baseScore: -1.45,
    weight: 1.5,
  },
  {
    dimension: 'ansia',
    pattern: /\b(panico|attacco\s+di\s+panico|crisi\s+d\s*ansia|ansia\s*(?:altissima|terribile|forte|paralizzante|acuta|estrema|insopportabile)|tachicardia|fiato\s+corto|manca\s+l\s*aria|terrore|bloccato\s+dall\s*ansia|paura\s+forte)\b/g,
    baseScore: -2,
    weight: 1.65,
  },

  // ===== FOCUS / CONCENTRAZIONE (+2 immerso/iper-focus -> -2 distratto/zero attenzione) =====
  {
    dimension: 'focus',
    pattern: /\b(super\s+concentrat\w*|concentratissim\w*|iper[\s-]?focus|focus\s*(?:altissimo|massimo|totale|pieno|incredibile|super|al\s+massimo)|massima\s+concentraz\w*|immersione\s+totale|completamente\s+assort\w*|in\s+flow|super\s+sul\s+pezzo)\b/g,
    baseScore: 1.9,
    weight: 1.55,
  },
  {
    dimension: 'focus',
    pattern: /\b(concentrat\w*|concentrazione\s*(?:buona|alta|ottima|ritrovata|presente|discreta)?|focus\s*(?:alto|buono|ottimo|attivo|presente|recuperato|chiaro|ritrovato|solido)|focalizzat\w*|attento|attenta|attenzione\s+(?:buona|alta|presente|viva)|sul\s+pezzo|immerso|immersa|preso\s+bene|riesco\s+a\s+(?:concentr\w*|seguire|finire|lavorare\s+bene|studiare\s+bene))\b/g,
    baseScore: 1.35,
    weight: 1.4,
  },
  {
    dimension: 'focus',
    pattern: /\b(focus\s*(?:normale|medio|discreto|stabile|regolare)|concentrazione\s*(?:media|normale|stabile|discreta))\b/g,
    baseScore: 0,
    weight: 1.15,
    allowNegationFlip: false,
  },
  {
    dimension: 'focus',
    pattern: /\b(distratt\w*|distrazione|poca\s+concentraz\w*|scarsa\s+concentraz\w*|poco\s+focus|scarso\s+focus|calo\s+(?:di\s+|nel\s+)?(?:focus|concentraz\w*|attenzione)|fatico\s+a\s+concentr\w*|non\s+riesco\s+a\s+concentr\w*|focus\s*(?:basso|scarso|calo|calato|debole|perso|difficile|altalenante)|perdo\s+(?:il\s+filo|la\s+concentraz\w*|subito\s+l\s*attenzione)|salto\s+da\s+una\s+cosa\s+all\s*altra|testa\s+altrove|mi\s+distraggo|poca\s+attenzione|non\s+(?:mi\s+)?riesc\w*\s+(?:a\s+|piu\s+a\s+)?pensar\w*|troppi\s+pensieri)\b/g,
    baseScore: -1.35,
    weight: 1.45,
  },
  {
    dimension: 'focus',
    pattern: /\b(focus\s*(?:zero|assente|esaurito|nullo)|zero\s+(?:focus|concentraz\w*|attenzione)|impossibile\s+concentr\w*|blocco\s+attentivo|completamente\s+distratt\w*|non\s+riesco\s+a\s+seguire\s+(?:niente|nulla))\b/g,
    baseScore: -1.9,
    weight: 1.6,
  },
];

// Explicit structured bullet prefix overrides (e.g., "Stress: molto alto", "Focus: buono")
const PREFIX_DIMENSION_MAP: Array<{ prefixRe: RegExp; dimension: SensationDimensionKey }> = [
  { prefixRe: /^(umor[ei]|stato\s+d['’]animo|animo)\b/i, dimension: 'umore' },
  { prefixRe: /^(focus|concentraz\w*|attenzion\w*)\b/i, dimension: 'focus' },
  { prefixRe: /^(energia\s+mentale|mente|lucidit\w*)\b/i, dimension: 'energia_mentale' },
  { prefixRe: /^(energia\s+fisica|fisic\w*|corpo|sonno|stanch\w*\s+fisic\w*)\b/i, dimension: 'energia_fisica' },
  { prefixRe: /^(stress|tension[ei]|pressione|carico)\b/i, dimension: 'stress' },
  { prefixRe: /^(ansia|angosc\w*|preoccupaz\w*|agitaz\w*)\b/i, dimension: 'ansia' },
];

function scoreGenericDescriptorInLabeledClause(
  dim: SensationDimensionKey,
  normBody: string
): number | null {
  if (!normBody) return null;

  // High positive words
  if (/\b(ottim\w*|altissim\w*|splendid\w*|benissimo|eccellent\w*|al\s+top|massim\w*|pien\w*|fantast\w*)\b/.test(normBody)) {
    return dim === 'stress' || dim === 'ansia' ? -1.75 : 1.75;
  }
  if (/\b(assente|zero|null[ao]|nessun\w*|svanit\w*|libero)\b/.test(normBody)) {
    return dim === 'stress' || dim === 'ansia' ? 1.75 : -1.75;
  }
  if (/\b(buon\w*|positiv\w*|seren\w*|calmo|calma|quiet\w*|tranquill\w*|fresc\w*|alto|alta|migliorat\w*|riposat\w*|recuperat\w*|ritrovat\w*|caric\w*|lucid\w*|chiar\w*|rilassat\w*|distes\w*)\b/.test(normBody)) {
    return dim === 'stress' || dim === 'ansia'
      ? /\b(calmo|calma|quiet\w*|tranquill\w*|rilassat\w*|distes\w*|seren\w*|migliorat\w*)\b/.test(normBody)
        ? 1.25
        : -1.35 // e.g., "Stress: alto" -> negative wellbeing!
      : 1.25;
  }
  if (/\b(normale|neutr\w*|medi[ao]|stabile|regolare|equilibr\w*|cosi\s+cosi)\b/.test(normBody)) {
    return (dim === 'stress' || dim === 'ansia') && /\bmedi[ao]\b/.test(normBody) ? -0.5 : 0;
  }
  if (/\b(bass\w*|scaric\w*|stanc\w*|debol\w*|calo|calat\w*|poca|poco|ridott\w*|scars\w*|difficil\w*|affaticat\w*|pesant\w*)\b/.test(normBody)) {
    if (dim === 'stress' || dim === 'ansia') {
      // "Stress: basso" or "Ansia: in calo" -> GOOD wellbeing!
      if (/\b(bass\w*|poca|poco|ridott\w*|calo|calat\w*|legger\w*|liev\w*|minimo|minima)\b/.test(normBody)) {
        return 1.1;
      }
      return -1.2;
    }
    return -1.2;
  }
  if (/\b(pessim\w*|esaurit\w*|distrutt\w*|critico|a\s+terra|croll\w*|eccessiv\w*|elevat\w*|forte|frenetic\w*|insostenibil\w*)\b/.test(normBody)) {
    return -1.8;
  }
  return null;
}

export const SENSATION_DIMENSION_KEYS: SensationDimensionKey[] = [
  'umore',
  'energia_mentale',
  'energia_fisica',
  'stress',
  'ansia',
  'focus',
];

export function roundSensationScore(value: number): number {
  const clamped = clampValenceScore(value);
  return Math.round(clamped * 10) / 10;
}

export function sanitizeDimensionScores(raw: unknown): EntryDimensionScores | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const src = raw as Record<string, unknown>;
  const out: EntryDimensionScores = {};
  let hasAny = false;
  for (const key of SENSATION_DIMENSION_KEYS) {
    const val = src[key];
    if (typeof val === 'number' && Number.isFinite(val)) {
      out[key] = roundSensationScore(val);
      hasAny = true;
    }
  }
  return hasAny ? out : undefined;
}

export function formatSensationScore(score: number): string {
  const rounded = roundSensationScore(score);
  if (Math.abs(rounded) < 0.05) return '0';
  const absFixed = Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(1);
  return rounded > 0 ? `+${absFixed}` : absFixed;
}

export function getSensationScoreVisual(score: number): {
  background: string;
  textColor: string;
  badgeBgClass: string;
  badgeBorderClass: string;
} {
  const s = clampValenceScore(score);
  if (s >= 1.5) {
    return {
      background: '#0EA5E9',
      textColor: '#0284C7',
      badgeBgClass: 'bg-sky-500/15',
      badgeBorderClass: 'border-sky-400/50',
    };
  }
  if (s >= 0.5) {
    return {
      background: '#7DD3FC',
      textColor: '#0EA5E9',
      badgeBgClass: 'bg-sky-300/20',
      badgeBorderClass: 'border-sky-300/60',
    };
  }
  if (s > -0.5) {
    return {
      background: '#F59E0B',
      textColor: '#D97706',
      badgeBgClass: 'bg-amber-400/15',
      badgeBorderClass: 'border-amber-400/55',
    };
  }
  if (s > -1.5) {
    return {
      background: '#FB7185',
      textColor: '#E11D48',
      badgeBgClass: 'bg-rose-400/15',
      badgeBorderClass: 'border-rose-300/60',
    };
  }
  return {
    background: NEGATIVE_SPLIT_GRADIENT,
    textColor: '#DC2626',
    badgeBgClass: 'bg-red-500/15',
    badgeBorderClass: 'border-red-400/55',
  };
}

export function inferNoteColorFromDimensionScores(scores: EntryDimensionScores): NoteColor {
  const vals = SENSATION_DIMENSION_KEYS.map((k) => scores[k]).filter(
    (v): v is number => typeof v === 'number' && Number.isFinite(v)
  );
  if (vals.length === 0) return 'amber';
  const umore = typeof scores.umore === 'number' ? scores.umore : undefined;
  const avg = vals.reduce((a, b) => a + b, 0) / vals.length;
  const combined = typeof umore === 'number' ? umore * 0.45 + avg * 0.55 : avg;

  if (combined >= 1.45) return 'celeste';
  if (combined >= 0.5) return 'sky';
  if (combined > -0.5) return 'amber';
  if (combined > -1.45) return 'light_red';
  // Distinguish -2 red (high stress/anxiety) vs anthracite (drained mental/physical energy)
  const stressAnsia = [scores.stress, scores.ansia].filter(
    (v): v is number => typeof v === 'number'
  );
  const energyVals = [scores.energia_mentale, scores.energia_fisica].filter(
    (v): v is number => typeof v === 'number'
  );
  const minStress = stressAnsia.length > 0 ? Math.min(...stressAnsia) : 0;
  const minEnergy = energyVals.length > 0 ? Math.min(...energyVals) : 0;
  if (minEnergy < minStress - 0.3) return 'anthracite';
  return 'red';
}

export function analyzeEntrySensationDimensions(
  entry: NoteEntry,
  options?: { skipLearning?: boolean }
): EntryDimensionScores {
  const accum: Record<SensationDimensionKey, { sum: number; weight: number }> = {
    umore: { sum: 0, weight: 0 },
    energia_mentale: { sum: 0, weight: 0 },
    energia_fisica: { sum: 0, weight: 0 },
    stress: { sum: 0, weight: 0 },
    ansia: { sum: 0, weight: 0 },
    focus: { sum: 0, weight: 0 },
  };

  const addEvidence = (dim: SensationDimensionKey, score: number, weight: number) => {
    const clamped = clampValenceScore(score);
    accum[dim].sum += clamped * weight;
    accum[dim].weight += weight;
  };

  const processClause = (rawClause: string, sourceBoost: number, explicitDimHint?: SensationDimensionKey) => {
    const clause = normalizeItalianForMatch(rawClause);
    if (!clause) return;

    const intensity = detectIntensityFactor(clause);
    let matchedInClause = false;

    for (const rule of SIGNAL_RULES) {
      rule.pattern.lastIndex = 0;
      let m: RegExpExecArray | null;
      while ((m = rule.pattern.exec(clause)) !== null) {
        matchedInClause = true;
        let s = rule.baseScore * intensity;
        if (rule.allowNegationFlip !== false && hasNegationBeforeMatch(clause, m.index)) {
          // Flip polarity calmly when negated (e.g., "non sono stressato" -> +1.15; "non sono felice" -> -1.1)
          s = s === 0 ? 0 : -Math.sign(s) * Math.min(1.5, Math.max(0.95, Math.abs(s) * 0.85));
        }
        addEvidence(rule.dimension, s, (rule.weight ?? 1.0) * sourceBoost);
      }
    }

    // Handle ambiguous "Energia: ..." without mental/physical qualifier
    if (!matchedInClause && !explicitDimHint && /^energia\b/.test(clause)) {
      const colonIdx = clause.indexOf(':');
      const body = colonIdx >= 0 ? clause.slice(colonIdx + 1).trim() : clause;
      const gScore = scoreGenericDescriptorInLabeledClause('energia_fisica', body);
      if (gScore !== null) {
        addEvidence('energia_fisica', gScore, 0.9 * sourceBoost);
        addEvidence('energia_mentale', gScore * 0.85, 0.7 * sourceBoost);
        matchedInClause = true;
      }
    }

    // Fallback inside explicitly labeled bullet like "Ansia: ..." or "Focus: ..."
    if (!matchedInClause && explicitDimHint) {
      const colonIdx = clause.indexOf(':');
      const body = colonIdx >= 0 ? clause.slice(colonIdx + 1).trim() : clause;
      const gScore = scoreGenericDescriptorInLabeledClause(explicitDimHint, body);
      if (gScore !== null) {
        addEvidence(explicitDimHint, gScore, 1.2 * sourceBoost);
      }
    }
  };

  // 1. Analyze synthesized bullets (strong structured signal, boost 1.25)
  for (const rawBullet of entry.bullets || []) {
    const trimmed = rawBullet.trim();
    if (!trimmed) continue;
    const colonIdx = trimmed.indexOf(':');
    let hint: SensationDimensionKey | undefined;
    if (colonIdx > 0 && colonIdx <= 28) {
      const prefix = trimmed.slice(0, colonIdx).trim();
      for (const mapping of PREFIX_DIMENSION_MAP) {
        if (mapping.prefixRe.test(prefix)) {
          hint = mapping.dimension;
          break;
        }
      }
    }
    processClause(trimmed, 1.25, hint);
  }

  // 2. Analyze raw transcript clauses directly (words & descriptive phrases, boost 1.0)
  const transcript = (entry.transcript || '').trim();
  if (transcript && transcript !== '[SILENZIO]') {
    const clauses = transcript
      .split(/[.;!?\n]+|(?:\s+(?:ma|pero|però|anche se|mentre|eppure|inoltre)\s+)/i)
      .map((s) => s.trim())
      .filter(Boolean);
    for (const c of clauses) {
      processClause(c, 1.0);
    }
  }

  // 3. Score synthesis: anchor primarily to the original note's assigned color (68% color + 32% analyzed text),
  //    falling back directly to color valence where appropriate.
  const colorMeta = NOTE_COLORS[entry.color] || NOTE_COLORS.amber;
  const colorScore = colorMeta.valenceScore;
  const COLOR_WEIGHT = 0.68;
  const TEXT_WEIGHT = 0.32;
  const result: EntryDimensionScores = {};

  (Object.keys(accum) as SensationDimensionKey[]).forEach((dim) => {
    const st = accum[dim];
    if (st.weight > 0) {
      const textScore = clampValenceScore(st.sum / st.weight);
      result[dim] = clampValenceScore(colorScore * COLOR_WEIGHT + textScore * TEXT_WEIGHT);
    }
  });

  // Umore always anchors to the entry color when no explicit mood words existed
  if (result.umore === undefined) {
    result.umore = colorScore;
  }

  // 4. Bidirectional Stress <-> Ansia correlation (always keeping original note color as primary anchor):
  //    - If named separately, keep them distinct while letting absence of stress lift anxiety upward.
  //    - If only one is detected, correlate the other so e.g. "zero stress" lifts both stress & ansia.
  const hadExplicitStress = accum.stress.weight > 0;
  const hadExplicitAnsia = accum.ansia.weight > 0;

  if (hadExplicitStress && !hadExplicitAnsia && result.stress !== undefined) {
    result.ansia = clampValenceScore(result.stress * 0.88 + colorScore * 0.12);
  } else if (!hadExplicitStress && hadExplicitAnsia && result.ansia !== undefined) {
    if (entry.color === 'red' && result.ansia > 0) {
      result.stress = -2;
    } else {
      result.stress = clampValenceScore(result.ansia * 0.88 + colorScore * 0.12);
    }
  } else if (
    hadExplicitStress &&
    hadExplicitAnsia &&
    result.stress !== undefined &&
    result.ansia !== undefined
  ) {
    if (result.stress >= 0.55 && result.ansia < result.stress) {
      result.ansia = clampValenceScore(result.ansia * 0.58 + result.stress * 0.42);
    } else if (result.ansia >= 0.55 && result.stress < result.ansia) {
      result.stress = clampValenceScore(result.stress * 0.65 + result.ansia * 0.35);
    }
  }

  // 5. Soft correlation between Energia mentale <-> Focus / Concentrazione when one is missing
  const hadExplicitMental = accum.energia_mentale.weight > 0;
  const hadExplicitFocus = accum.focus.weight > 0;
  if (hadExplicitMental && !hadExplicitFocus && result.energia_mentale !== undefined) {
    result.focus = clampValenceScore(result.energia_mentale * 0.84 + colorScore * 0.16);
  } else if (!hadExplicitMental && hadExplicitFocus && result.focus !== undefined) {
    result.energia_mentale = clampValenceScore(result.focus * 0.84 + colorScore * 0.16);
  }

  // Anthracite (-2 apathy/drained) and Red (-2 stress/anger) carry clear primary dimension meaning even in brief notes
  if (entry.color === 'anthracite') {
    if (result.energia_mentale === undefined) {
      result.energia_mentale = -2;
    }
    if (result.energia_fisica === undefined) {
      result.energia_fisica = -1.85;
    }
    if (result.focus === undefined) {
      result.focus = -1.85;
    }
  } else if (entry.color === 'red') {
    if (result.stress === undefined) {
      result.stress = -2;
    }
    if (result.ansia === undefined) {
      result.ansia = -1.75;
    }
  }

  const calibratedResult = options?.skipLearning
    ? result
    : applyLearnedSensationCalibration(transcript, result);

  if (entry.dimensionScores && typeof entry.dimensionScores === 'object') {
    for (const dim of SENSATION_DIMENSION_KEYS) {
      const explicitVal = entry.dimensionScores[dim];
      if (typeof explicitVal === 'number' && Number.isFinite(explicitVal)) {
        calibratedResult[dim] = roundSensationScore(explicitVal);
      }
    }
  }

  return calibratedResult;
}

export function getFullSixSensationScores(
  entry: NoteEntry,
  options?: { skipLearning?: boolean }
): Record<SensationDimensionKey, number> {
  const analyzed = analyzeEntrySensationDimensions(entry, options);
  const colorMeta = NOTE_COLORS[entry.color] || NOTE_COLORS.amber;
  const fallbackVal = roundSensationScore(colorMeta.valenceScore);
  return {
    umore: analyzed.umore !== undefined ? roundSensationScore(analyzed.umore) : fallbackVal,
    energia_mentale:
      analyzed.energia_mentale !== undefined
        ? roundSensationScore(analyzed.energia_mentale)
        : fallbackVal,
    energia_fisica:
      analyzed.energia_fisica !== undefined
        ? roundSensationScore(analyzed.energia_fisica)
        : fallbackVal,
    stress: analyzed.stress !== undefined ? roundSensationScore(analyzed.stress) : fallbackVal,
    ansia: analyzed.ansia !== undefined ? roundSensationScore(analyzed.ansia) : fallbackVal,
    focus: analyzed.focus !== undefined ? roundSensationScore(analyzed.focus) : fallbackVal,
  };
}

export function computeCarriedSensationScoresMap(
  notes: DailyNote[]
): Map<string, EntryDimensionScores> {
  const flat: Array<{ date: string; entry: NoteEntry }> = [];
  for (const dn of notes) {
    for (const entry of dn.entries) {
      flat.push({ date: dn.date, entry });
    }
  }
  flat.sort(
    (a, b) =>
      a.date.localeCompare(b.date) ||
      compareExtendedDayTimes(a.entry.time, b.entry.time) ||
      (a.entry.createdAt || '').localeCompare(b.entry.createdAt || '')
  );

  const lastKnown: EntryDimensionScores = {};
  const result = new Map<string, EntryDimensionScores>();

  for (const item of flat) {
    const effective: EntryDimensionScores = { ...lastKnown };
    const explicit = item.entry.dimensionScores;
    if (explicit && typeof explicit === 'object') {
      for (const k of SENSATION_DIMENSION_KEYS) {
        const val = explicit[k];
        if (typeof val === 'number' && Number.isFinite(val)) {
          const rounded = roundSensationScore(val);
          effective[k] = rounded;
          lastKnown[k] = rounded;
        }
      }
    }
    result.set(item.entry.id, effective);
  }

  return result;
}

export function getPreviousSensationScoresBefore(
  notes: DailyNote[],
  targetDate: string,
  targetTime: string,
  excludeEntryId?: string
): EntryDimensionScores {
  const flat: Array<{ date: string; entry: NoteEntry }> = [];
  for (const dn of notes) {
    for (const entry of dn.entries) {
      if (excludeEntryId && entry.id === excludeEntryId) continue;
      flat.push({ date: dn.date, entry });
    }
  }
  flat.sort(
    (a, b) =>
      a.date.localeCompare(b.date) ||
      compareExtendedDayTimes(a.entry.time, b.entry.time) ||
      (a.entry.createdAt || '').localeCompare(b.entry.createdAt || '')
  );

  const lastKnown: EntryDimensionScores = {};
  for (const item of flat) {
    const cmpDate = item.date.localeCompare(targetDate);
    if (cmpDate > 0) break;
    if (cmpDate === 0 && compareExtendedDayTimes(item.entry.time, targetTime) > 0) {
      break;
    }
    const explicit = item.entry.dimensionScores;
    if (explicit && typeof explicit === 'object') {
      for (const k of SENSATION_DIMENSION_KEYS) {
        const val = explicit[k];
        if (typeof val === 'number' && Number.isFinite(val)) {
          lastKnown[k] = roundSensationScore(val);
        }
      }
    }
  }

  return lastKnown;
}

export function backfillDailyNotesSensationScores(
  notes: DailyNote[]
): { notes: DailyNote[]; changed: boolean } {
  let changed = false;
  const nextNotes = notes.map((dn) => {
    let dayChanged = false;
    const nextEntries = dn.entries.map((entry) => {
      // Respect any entry intentionally saved with partial/unselected sensations
      if (entry.preserveUnselectedDimensions) {
        return entry;
      }
      const existing = entry.dimensionScores;
      // If user already has partial/selected scores on disk, don't force-fill unselected dimensions
      if (existing && Object.keys(existing).length > 0) {
        return entry;
      }
      const fullScores = getFullSixSensationScores(entry, { skipLearning: true });
      dayChanged = true;
      changed = true;
      return {
        ...entry,
        dimensionScores: fullScores,
      };
    });
    return dayChanged ? { ...dn, entries: nextEntries } : dn;
  });
  return { notes: nextNotes, changed };
}

export function seedLearningFromDailyNotes(notes: DailyNote[]): void {
  for (const dn of notes) {
    for (const entry of dn.entries) {
      const cleanText = (entry.transcript || '').trim();
      if (!cleanText || cleanText === '[SILENZIO]') continue;
      if (!entry.dimensionScores || Object.keys(entry.dimensionScores).length === 0) continue;

      const baseline = getFullSixSensationScores(
        { ...entry, dimensionScores: undefined },
        { skipLearning: true }
      );
      const explicitScores = sanitizeDimensionScores(entry.dimensionScores);
      if (!explicitScores) continue;

      const hasCustomization = SENSATION_DIMENSION_KEYS.some(
        (k) =>
          typeof explicitScores[k] === 'number' &&
          Math.abs(explicitScores[k]! - baseline[k]) >= 0.1
      );
      if (hasCustomization) {
        recordUserSensationLearning({
          entryId: entry.id,
          text: cleanText,
          scores: explicitScores,
          predictedBefore: baseline,
          color: entry.color,
        });
      }
    }
  }
}

const DIMENSION_DESCRIPTORS: Record<
  SensationDimensionKey,
  {
    area: string;
    very_positive: string;
    positive: string;
    middle: string;
    mild_negative: string;
    negative: string;
  }
> = {
  umore: {
    area: 'Umore',
    very_positive: 'Umore molto positivo e felice',
    positive: 'Umore buono e sereno',
    middle: 'Umore neutro ed equilibrato',
    mild_negative: 'Umore un po’ giù',
    negative: 'Umore basso e pesante',
  },
  energia_mentale: {
    area: 'Energia mentale',
    very_positive: 'Mente molto lucida e brillante',
    positive: 'Buona energia mentale e chiarezza',
    middle: 'Energia mentale nella norma',
    mild_negative: 'Stanchezza mentale leggera',
    negative: 'Mente scarica e affaticata',
  },
  energia_fisica: {
    area: 'Energia fisica',
    very_positive: 'Grande energia fisica e vitalità',
    positive: 'Corpo riposato e in buona forma',
    middle: 'Energia fisica nella norma',
    mild_negative: 'Stanchezza fisica lieve',
    negative: 'Spossatezza e poche forze fisiche',
  },
  stress: {
    area: 'Stress',
    very_positive: 'Zero stress e profonda calma',
    positive: 'Stress basso e gestibile',
    middle: 'Stress moderato / nella norma',
    mild_negative: 'Stress o pressione in aumento',
    negative: 'Stress alto e sovraccarico',
  },
  ansia: {
    area: 'Ansia',
    very_positive: 'Nessuna ansia e mente quieta',
    positive: 'Ansia bassa e buon senso di calma',
    middle: 'Lieve inquietudine controllabile',
    mild_negative: 'Ansia presente o pensieri ricorrenti',
    negative: 'Ansia forte o forte agitazione',
  },
  focus: {
    area: 'Focus',
    very_positive: 'Massima concentrazione e iper-focus',
    positive: 'Buon focus e attenzione presente',
    middle: 'Concentrazione nella norma',
    mild_negative: 'Calo di focus o distrazione',
    negative: 'Difficoltà forte a concentrarsi',
  },
};

export function describeDimensionState(
  dim: SensationDimensionKey,
  score: number
): { area: string; body: string } {
  const cfg = DIMENSION_DESCRIPTORS[dim];
  if (score >= 1.45) return { area: cfg.area, body: cfg.very_positive };
  if (score >= 0.45) return { area: cfg.area, body: cfg.positive };
  if (score >= -0.45) return { area: cfg.area, body: cfg.middle };
  if (score >= -1.45) return { area: cfg.area, body: cfg.mild_negative };
  return { area: cfg.area, body: cfg.negative };
}
