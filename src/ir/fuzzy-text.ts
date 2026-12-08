/**
 * Formatting-tolerant text matching shared by the review card painter and
 * the "map a rendered selection back to markdown" fallback.
 *
 * `Normalizer` applies the same rules as `normalizeForMatch` in anchor.ts
 * (drop markdown emphasis characters, collapse whitespace runs to one
 * space, trim the lead) but remembers where every kept character came
 * from, so a hit in normalized space maps back to raw offsets or to DOM
 * text nodes. Pure: no Obsidian API.
 */

const SYNTAX = new Set(["*", "_", "`", "~", "#"]);
const WS = new Set([" ", "\t", "\n", "\r", "\u00A0"]);

function foldTypographicChar(ch: string): string {
  switch (ch) {
    case "\u2018":
    case "\u2019":
      return "'";
    case "\u201C":
    case "\u201D":
      return '"';
    case "\u2013":
    case "\u2014":
      return "-";
    case "\u2026":
      return "...";
    default:
      return ch;
  }
}

export class Normalizer<Ref> {
  text = "";
  refs: Ref[] = [];
  private pendingSpace = false;

  separateBlock(): void {
    if (this.text.length > 0) this.pendingSpace = true;
  }

  push(ch: string, ref: Ref): void {
    const folded = foldTypographicChar(ch);
    if (folded.length > 1) {
      for (let i = 0; i < folded.length; i += 1) {
        this.pushSingle(folded[i]!, ref);
      }
      return;
    }
    this.pushSingle(folded, ref);
  }

  private pushSingle(ch: string, ref: Ref): void {
    if (SYNTAX.has(ch)) return;
    if (WS.has(ch)) {
      if (this.text.length > 0) this.pendingSpace = true;
      return;
    }
    if (this.pendingSpace) {
      // Attribute the collapsed space to the char that follows it, so a
      // match boundary never lands on a dropped whitespace run.
      this.text += " ";
      this.refs.push(ref);
      this.pendingSpace = false;
    }
    if (ch === "-" && this.text.endsWith("-")) {
      // Smart-typography turns `--` / `---` into a single en/em-dash (`–` / `—`),
      // so collapsing consecutive hyphens aligns raw and rendered dash widths.
      return;
    }
    this.text += ch;
    this.refs.push(ref);
  }
}

function isUnescapedAt(raw: string, index: number): boolean {
  let slashes = 0;
  for (let i = index - 1; i >= 0 && raw[i] === "\\"; i -= 1) {
    slashes += 1;
  }
  return slashes % 2 === 0;
}

/**
 * Mark characters inside fenced code blocks (``` / ~~~) and inline backtick
 * code spans so `hiddenLinkChrome` and backslash-escape stripping leave code
 * literals untouched (the renderer shows their brackets and backslashes as-is).
 */
function buildCodeMask(raw: string): boolean[] {
  const mask = new Array<boolean>(raw.length).fill(false);
  let i = 0;
  let atLineStart = true;

  while (i < raw.length) {
    const ch = raw[i]!;
    if (atLineStart) {
      let p = i;
      while (p < raw.length && (raw[p] === " " || raw[p] === "\t")) p += 1;
      const f = raw[p];
      if (f === "`" || f === "~") {
        let fenceLen = 0;
        while (p + fenceLen < raw.length && raw[p + fenceLen] === f) fenceLen += 1;
        if (fenceLen >= 3) {
          const lineEnd = raw.indexOf("\n", p + fenceLen);
          if (lineEnd === -1) {
            for (let k = i; k < raw.length; k += 1) mask[k] = true;
            break;
          }
          let cursor = lineEnd + 1;
          let closedAt = raw.length;
          while (cursor < raw.length) {
            const nextNl = raw.indexOf("\n", cursor);
            const endOfLine = nextNl === -1 ? raw.length : nextNl;
            let q = cursor;
            while (q < endOfLine && (raw[q] === " " || raw[q] === "\t")) q += 1;
            let closeLen = 0;
            while (q + closeLen < endOfLine && raw[q + closeLen] === f) closeLen += 1;
            if (closeLen >= fenceLen && raw.slice(q + closeLen, endOfLine).trim() === "") {
              closedAt = nextNl === -1 ? raw.length : nextNl + 1;
              break;
            }
            if (nextNl === -1) break;
            cursor = nextNl + 1;
          }
          for (let k = i; k < closedAt; k += 1) mask[k] = true;
          i = closedAt;
          atLineStart = true;
          continue;
        }
      }
    }

    if (ch === "`" && isUnescapedAt(raw, i)) {
      let tickLen = 0;
      while (i + tickLen < raw.length && raw[i + tickLen] === "`") tickLen += 1;
      let search = i + tickLen;
      let closePos = -1;
      while (search < raw.length) {
        if (raw[search] === "`") {
          let run = 0;
          while (search + run < raw.length && raw[search + run] === "`") run += 1;
          if (run === tickLen) {
            closePos = search + run;
            break;
          }
          search += run;
          continue;
        }
        search += 1;
      }
      if (closePos !== -1) {
        for (let k = i; k < closePos; k += 1) mask[k] = true;
        i = closePos;
        atLineStart = raw[i - 1] === "\n";
        continue;
      }
      i += tickLen;
      atLineStart = false;
      continue;
    }

    atLineStart = ch === "\n";
    i += 1;
  }

  return mask;
}

const ESCAPABLE_ASCII_PUNCT = /^[!"#$%&'()*+,-./:;<=>?@[\\\]^_`{|}~]$/;

/**
 * Characters of markdown link syntax and backslash escapes that the renderer
 * never shows, so a needle taken from rendered text can still be located in
 * raw markdown. `[label](url)` shows `label`; `[[note|alias]]` shows `alias`;
 * images and embeds show no text at all; `\[` shows `[`.
 */
export function hiddenLinkChrome(
  raw: string,
  opts?: { hideLinks?: boolean; hideBlockquotes?: boolean },
): boolean[] {
  const hideLinks = opts?.hideLinks ?? true;
  const hideBlockquotes = opts?.hideBlockquotes ?? false;
  const hidden = new Array<boolean>(raw.length).fill(false);
  const inCode = buildCodeMask(raw);

  const hide = (from: number, to: number): void => {
    for (let i = Math.max(0, from); i < Math.min(raw.length, to); i += 1) {
      hidden[i] = true;
    }
  };

  // CommonMark backslash escapes (`\[`, `\]`, `\*`, `\\`, ...): the leading `\`
  // is eaten by the renderer while the escaped punctuation char stays visible.
  for (let i = 0; i < raw.length - 1; i += 1) {
    if (inCode[i]) continue;
    if (raw[i] === "\\" && ESCAPABLE_ASCII_PUNCT.test(raw[i + 1]!)) {
      hidden[i] = true;
      i += 1;
    }
  }

  if (hideBlockquotes) {
    let lineStart = 0;
    while (lineStart < raw.length) {
      const nl = raw.indexOf("\n", lineStart);
      const lineEnd = nl === -1 ? raw.length : nl;
      if (!inCode[lineStart]) {
        const line = raw.slice(lineStart, lineEnd);
        const m = /^[ \t]*(?:>[ \t]?)+/.exec(line);
        if (m) {
          hide(lineStart, lineStart + m[0].length);
        }
      }
      if (nl === -1) break;
      lineStart = nl + 1;
    }
  }

  if (hideLinks) {
    for (const m of raw.matchAll(/(!?)\[\[([^\]\n]+)\]\]/g)) {
      const start = m.index ?? 0;
      if (inCode[start] || !isUnescapedAt(raw, start)) continue;
      const end = start + m[0].length;
      if (!isUnescapedAt(raw, end - 2)) continue;
      if (m[1]) {
        hide(start, end); // `![[embed]]` renders as an image
        continue;
      }
      const inner = m[2] ?? "";
      const pipe = inner.indexOf("|");
      // Visible part: the alias when there is one, else the whole target.
      hide(start, start + 2 + (pipe === -1 ? 0 : pipe + 1));
      hide(end - 2, end);
    }
    for (const m of raw.matchAll(/(!?)\[([^\]\n]*)\]\(([^)\n]*)\)/g)) {
      const start = m.index ?? 0;
      if (inCode[start] || !isUnescapedAt(raw, start)) continue;
      const end = start + m[0].length;
      const labelLen = (m[2] ?? "").length;
      const closeBracketIdx = start + (m[1] ? 1 : 0) + 1 + labelLen - 1;
      if (closeBracketIdx >= start && !isUnescapedAt(raw, closeBracketIdx)) continue;
      if (m[1]) {
        hide(start, end); // `![alt](url)` renders as an image
        continue;
      }
      hide(start, start + 1); // `[`
      hide(start + 1 + labelLen, end); // `](url)`
    }
  }

  return hidden;
}

/**
 * How many times `needle` already occurred in `text` before `offset`,
 * counted in normalized space and advancing one character at a time (the
 * same walk the painter and `fuzzyLocateInBody` use).
 */
export function normalizedOccurrencesBefore(
  text: string,
  offset: number,
  needle: string,
): number {
  const nn = normalizeNeedle(needle);
  if (!nn) return 0;
  const before = normalizeNeedle(text.slice(0, Math.max(0, offset)));
  let n = 0;
  let from = 0;
  for (;;) {
    const i = before.indexOf(nn, from);
    if (i === -1) return n;
    n += 1;
    from = i + 1;
  }
}

/** Normalized form of a needle (no refs needed). */
export function normalizeNeedle(s: string): string {
  const n = new Normalizer<number>();
  for (let i = 0; i < s.length; i++) n.push(s[i]!, i);
  return n.text;
}

interface NormalizedRawPass {
  norm: Normalizer<number>;
  hidden: boolean[];
  hideLinks: boolean;
}

function buildNormalizedRawPass(
  raw: string,
  opts: { hideLinks: boolean; hideBlockquotes: boolean },
): NormalizedRawPass {
  const norm = new Normalizer<number>();
  const hidden = hiddenLinkChrome(raw, opts);
  for (let i = 0; i < raw.length; i += 1) {
    if (hidden[i]) continue;
    norm.push(raw[i]!, i);
  }
  return { norm, hidden, hideLinks: opts.hideLinks };
}

function materializeHit(
  raw: string,
  pass: NormalizedRawPass,
  hit: number,
  nnLen: number,
): { start: number; end: number; text: string } {
  let start = pass.norm.refs[hit]!;
  let end = pass.norm.refs[hit + nnLen - 1]! + 1;
  // Swallow the emphasis markers and link chrome that hug the match
  // (`**quick**`, `[label](url)`) so the anchored slice is whole markdown,
  // not a token cut mid-syntax. Do not swallow leading blockquote `>` prefixes.
  while (
    start > 0 &&
    (SYNTAX.has(raw[start - 1]!) ||
      (pass.hidden[start - 1]! && raw[start - 1] !== ">" && raw[start - 1] !== " " && raw[start - 1] !== "\t"))
  ) {
    start -= 1;
  }
  while (
    end < raw.length &&
    (SYNTAX.has(raw[end]!) ||
      (pass.hidden[end]! && raw[end] !== ">" && raw[end] !== " " && raw[end] !== "\t"))
  ) {
    end += 1;
  }
  return { start, end, text: raw.slice(start, end) };
}

function candidatePassesForNeedle(_raw: string, needle: string): Array<{ hideLinks: boolean; hideBlockquotes: boolean }> {
  const passes: Array<{ hideLinks: boolean; hideBlockquotes: boolean }> = [
    { hideLinks: true, hideBlockquotes: false },
    { hideLinks: true, hideBlockquotes: true },
  ];
  if (needle.includes("[") || needle.includes("]")) {
    passes.push({ hideLinks: false, hideBlockquotes: false });
    passes.push({ hideLinks: false, hideBlockquotes: true });
  }
  return passes;
}

/**
 * Locate `needle` in `raw` ignoring markdown emphasis and whitespace
 * shape. Returns raw offsets when the normalized needle occurs exactly
 * once (ambiguous hits return null rather than guessing).
 */
export function fuzzyLocateInBody(
  raw: string,
  needle: string,
  nth?: number,
): { start: number; end: number; text: string } | null {
  const nn = normalizeNeedle(needle);
  if (nn.length < 2) return null;

  for (const passOpts of candidatePassesForNeedle(raw, needle)) {
    const pass = buildNormalizedRawPass(raw, passOpts);
    let hit = -1;
    if (nth === undefined) {
      hit = pass.norm.text.indexOf(nn);
      if (hit === -1) continue;
      if (pass.norm.text.indexOf(nn, hit + 1) !== -1) continue;
    } else {
      let from = 0;
      let ok = true;
      for (let k = 0; k <= nth; k += 1) {
        hit = pass.norm.text.indexOf(nn, from);
        if (hit === -1) {
          ok = false;
          break;
        }
        from = hit + 1;
      }
      if (!ok || hit === -1) continue;
    }
    return materializeHit(raw, pass, hit, nn.length);
  }

  return null;
}

/**
 * Locate `needle` in `raw`, disambiguating duplicate matches using the
 * surrounding rendered `leftContext` and `rightContext` before falling back to
 * `nth`. This keeps Reading-mode selections accurate even when Obsidian's
 * virtualized preview scroller has unmounted earlier sections above the viewport.
 */
export function fuzzyLocateWithContext(
  raw: string,
  needle: string,
  leftContext: string,
  rightContext: string,
  nth?: number,
): { start: number; end: number; text: string } | null {
  const nn = normalizeNeedle(needle);
  if (nn.length < 2) return null;

  const leftNorm = normalizeNeedle(leftContext);
  const rightNorm = normalizeNeedle(rightContext);

  for (const passOpts of candidatePassesForNeedle(raw, needle)) {
    const pass = buildNormalizedRawPass(raw, passOpts);
    const hits: number[] = [];
    let from = 0;
    for (;;) {
      const idx = pass.norm.text.indexOf(nn, from);
      if (idx === -1) break;
      hits.push(idx);
      from = idx + 1;
    }
    if (hits.length === 0) continue;
    if (hits.length === 1) {
      return materializeHit(raw, pass, hits[0]!, nn.length);
    }

    if (leftNorm.length > 0 || rightNorm.length > 0) {
      let bestHit = -1;
      let bestScore = 0;
      let tied = false;

      for (const h of hits) {
        let score = 0;
        let rLeft = h - 1;
        let cLeft = leftNorm.length - 1;
        if (rLeft >= 0 && pass.norm.text[rLeft] === " " && (cLeft < 0 || leftNorm[cLeft] !== " ")) {
          rLeft -= 1;
        }
        while (rLeft >= 0 && cLeft >= 0 && pass.norm.text[rLeft] === leftNorm[cLeft]) {
          score += 1;
          rLeft -= 1;
          cLeft -= 1;
        }

        let rRight = h + nn.length;
        let cRight = 0;
        if (
          rRight < pass.norm.text.length &&
          pass.norm.text[rRight] === " " &&
          (cRight >= rightNorm.length || rightNorm[cRight] !== " ")
        ) {
          rRight += 1;
        }
        while (
          rRight < pass.norm.text.length &&
          cRight < rightNorm.length &&
          pass.norm.text[rRight] === rightNorm[cRight]
        ) {
          score += 1;
          rRight += 1;
          cRight += 1;
        }

        if (score > bestScore) {
          bestScore = score;
          bestHit = h;
          tied = false;
        } else if (score === bestScore && score > 0) {
          tied = true;
        }
      }

      if (bestHit !== -1 && bestScore > 0 && !tied) {
        return materializeHit(raw, pass, bestHit, nn.length);
      }
    }

    if (nth !== undefined && nth >= 0 && nth < hits.length) {
      return materializeHit(raw, pass, hits[nth]!, nn.length);
    }
  }

  return null;
}
