export interface ClipboardReadResult {
  text: string | null;
  reason?: 'empty' | 'blocked';
}

/**
 * Attempts to read text from the system clipboard directly inside a user-gesture click.
 * Never throws: distinguishes empty clipboard vs browser/iframe permission block.
 */
export async function readClipboardTextDirect(): Promise<ClipboardReadResult> {
  if (typeof navigator !== 'undefined' && navigator.clipboard?.readText) {
    try {
      const clip = await navigator.clipboard.readText();
      if (clip && clip.trim().length > 0) {
        return { text: clip };
      }
      return { text: null, reason: 'empty' };
    } catch {
      return { text: null, reason: 'blocked' };
    }
  }
  return { text: null, reason: 'blocked' };
}

/**
 * Strict 1-line = 1-note parser.
 * Never splits a single line containing multiple activities (e.g. commas, "e", semicolons)
 * into multiple rows: keeps everything written on one line together on that single row.
 */
export function parsePastedLinesSingleRow(raw: string): string[] {
  if (!raw || typeof raw !== 'string') return [];
  return raw
    .replace(/\r\n/g, '\n')
    .split('\n')
    .map((line) =>
      line
        .replace(/^\s*(?:[-•*–—]|(?:\d+[.)])|\[[ xX]?\])\s*/, '')
        .trim()
    )
    .filter((line) => line.length > 0)
    .slice(0, 60);
}

/**
 * Copies plain text to the system clipboard inside a user-gesture click.
 */
export async function copyTextToClipboard(text: string): Promise<boolean> {
  if (!text) return false;
  if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // fall through to textarea fallback
    }
  }
  if (typeof document !== 'undefined') {
    try {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.setAttribute('readonly', '');
      ta.style.position = 'fixed';
      ta.style.left = '-9999px';
      ta.style.top = '0';
      document.body.appendChild(ta);
      ta.select();
      const ok = document.execCommand('copy');
      document.body.removeChild(ta);
      return ok;
    } catch {
      return false;
    }
  }
  return false;
}

function drawRoundedRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
) {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + w, y, x + w, y + h, radius);
  ctx.arcTo(x + w, y + h, x, y + h, radius);
  ctx.arcTo(x, y + h, x, y, radius);
  ctx.arcTo(x, y, x + w, y, radius);
  ctx.closePath();
}

function wrapStickerText(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number
): string[] {
  const words = text.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return [];
  const lines: string[] = [];
  let current = words[0];
  for (let i = 1; i < words.length; i++) {
    const candidate = `${current} ${words[i]}`;
    if (ctx.measureText(candidate).width <= maxWidth) {
      current = candidate;
    } else {
      lines.push(current);
      current = words[i];
    }
  }
  lines.push(current);
  return lines;
}

async function loadImageElement(src: string): Promise<HTMLImageElement | null> {
  if (typeof window === 'undefined' || !src) return null;
  try {
    const res = await fetch(src);
    if (res.ok) {
      const blob = await res.blob();
      const objUrl = URL.createObjectURL(blob);
      const img = await new Promise<HTMLImageElement>((resolve, reject) => {
        const el = new Image();
        el.onload = () => resolve(el);
        el.onerror = reject;
        el.src = objUrl;
      });
      URL.revokeObjectURL(objUrl);
      return img;
    }
  } catch {
    // fallback to direct image load
  }
  return new Promise((resolve) => {
    const el = new Image();
    el.crossOrigin = 'anonymous';
    el.onload = () => resolve(el);
    el.onerror = () => resolve(null);
    el.src = src;
  });
}

/**
 * Generates a compact, colorful PNG sticker containing ONLY the cat mascot and the daily quote text.
 */
export async function buildDailyQuoteStickerPngBlob(
  catSrc: string,
  quoteText: string,
  author?: string
): Promise<Blob> {
  const cleanText = `“${quoteText.trim()}”`;
  const width = 360;
  const paddingX = 16;
  const paddingY = 14;
  const catSize = 86;
  const gap = 14;
  const textX = paddingX + catSize + gap;
  const maxTextWidth = width - textX - paddingX;

  const measureCanvas = document.createElement('canvas');
  const mCtx = measureCanvas.getContext('2d');
  if (!mCtx) {
    throw new Error('Canvas non disponibile');
  }

  // Adaptive compact typography so full quote always fits cleanly inside tiny sticker
  let fontSize = 13;
  let lineHeight = 17.5;
  let lines: string[] = [];
  for (const candidateSize of [13.5, 12.5, 11.5, 10.5]) {
    fontSize = candidateSize;
    lineHeight = candidateSize * 1.34;
    mCtx.font = `600 ${fontSize}px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif`;
    lines = wrapStickerText(mCtx, cleanText, maxTextWidth);
    if (lines.length <= 6) break;
  }

  const authorHeight = author ? 18 : 0;
  const textBlockHeight = lines.length * lineHeight + authorHeight;
  const height = Math.max(catSize + paddingY * 2, Math.ceil(textBlockHeight) + paddingY * 2);

  const scale = 2;
  const canvas = document.createElement('canvas');
  canvas.width = width * scale;
  canvas.height = height * scale;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Canvas 2D non disponibile');
  }
  ctx.scale(scale, scale);

  // Outer transparent margin for rounded sticker silhouette
  const cardInset = 3;
  const cardW = width - cardInset * 2;
  const cardH = height - cardInset * 2;

  // Colorful pastel sticker gradient (lilla -> crema -> pesca/rosa)
  const bgGrad = ctx.createLinearGradient(cardInset, cardInset, width - cardInset, height - cardInset);
  bgGrad.addColorStop(0, '#F3E8FF');
  bgGrad.addColorStop(0.52, '#FEF3C7');
  bgGrad.addColorStop(1, '#FCE7F3');

  drawRoundedRectPath(ctx, cardInset, cardInset, cardW, cardH, 24);
  ctx.fillStyle = bgGrad;
  ctx.fill();

  // Crisp colorful sticker border
  ctx.lineWidth = 2.5;
  ctx.strokeStyle = '#C084FC';
  ctx.stroke();

  // Subtle decorative pastel sparkles inside sticker corners
  ctx.fillStyle = 'rgba(192, 132, 252, 0.28)';
  ctx.beginPath();
  ctx.arc(width - 22, 20, 4, 0, Math.PI * 2);
  ctx.arc(width - 34, height - 18, 3, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = 'rgba(244, 114, 182, 0.25)';
  ctx.beginPath();
  ctx.arc(width - 18, height - 26, 5, 0, Math.PI * 2);
  ctx.fill();

  // Cat illustration (centered vertically on the left)
  const catY = (height - catSize) / 2;
  const catImg = await loadImageElement(catSrc);

  ctx.save();
  drawRoundedRectPath(ctx, paddingX, catY, catSize, catSize, 18);
  ctx.fillStyle = '#FFFFFF';
  ctx.fill();
  ctx.clip();
  if (catImg) {
    const iw = catImg.naturalWidth || catImg.width || catSize;
    const ih = catImg.naturalHeight || catImg.height || catSize;
    const coverScale = Math.max(catSize / iw, catSize / ih);
    const dw = iw * coverScale;
    const dh = ih * coverScale;
    ctx.drawImage(
      catImg,
      paddingX + (catSize - dw) / 2,
      catY + (catSize - dh) / 2,
      dw,
      dh
    );
  }
  ctx.restore();

  drawRoundedRectPath(ctx, paddingX, catY, catSize, catSize, 18);
  ctx.lineWidth = 2;
  ctx.strokeStyle = '#D8B4FE';
  ctx.stroke();

  // Quote text centered vertically inside remaining right area
  const startY = Math.max(paddingY + fontSize, (height - textBlockHeight) / 2 + fontSize * 0.9);
  ctx.font = `600 ${fontSize}px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif`;
  ctx.fillStyle = '#2E1065';
  ctx.textBaseline = 'alphabetic';

  lines.forEach((line, idx) => {
    ctx.fillText(line, textX, startY + idx * lineHeight);
  });

  if (author) {
    ctx.font = `700 10.5px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif`;
    ctx.fillStyle = '#7E22CE';
    ctx.fillText(`— ${author}`, textX, startY + lines.length * lineHeight + 4);
  }

  return new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob) resolve(blob);
      else reject(new Error('Generazione sticker PNG fallita'));
    }, 'image/png');
  });
}

/**
 * Copies a PNG sticker directly into the system clipboard (preserving Safari user gesture
 * via lazy ClipboardItem Promise), with automatic fallback to share/download if unsupported.
 */
export async function copyStickerPngToClipboard(
  buildBlob: () => Promise<Blob>,
  fallbackFilename = 'miciomiao-frase-sticker.png'
): Promise<'copied' | 'downloaded' | 'failed'> {
  if (
    typeof navigator !== 'undefined' &&
    typeof ClipboardItem !== 'undefined' &&
    navigator.clipboard?.write
  ) {
    try {
      const item = new ClipboardItem({
        'image/png': buildBlob(),
      });
      await navigator.clipboard.write([item]);
      return 'copied';
    } catch {
      // Fallback: resolve blob first and try ClipboardItem with concrete Blob
      try {
        const blob = await buildBlob();
        await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
        return 'copied';
      } catch {
        // Fall through to download fallback
      }
    }
  }

  try {
    const blob = await buildBlob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = fallbackFilename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    window.setTimeout(() => URL.revokeObjectURL(url), 4000);
    return 'downloaded';
  } catch {
    return 'failed';
  }
}
