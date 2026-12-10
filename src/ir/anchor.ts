import type { Anchor, AnchorState } from "./model";

export type AnchorResolution =
  | { status: "ok"; start: number; end: number; repaired: boolean }
  | { status: "needs-reanchor" };

/**
 * Repair anchor for a drift-flagged media extract, or null when no repair
 * applies. Media anchors resolve by URL + timestamps, never by source
 * text (a descriptor note's body may be empty), so a drift flag on one
 * is always spurious and the anchor is repaired unchanged.
 */
export function mediaAnchorRepair(
  anchor: Anchor | undefined,
  anchorState: AnchorState | undefined,
): Anchor | null {
  if (!anchor?.media || anchorState !== "needs-reanchor") return null;
  return {
    ...anchor,
    position: anchor.position ?? { start: 0, end: 0 },
  };
}

export function normalizeForMatch(s: string): string {
  let result = "";
  let inWhitespace = false;
  
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    
    if (c === "*" || c === "_" || c === "`" || c === "~" || c === "#") {
      continue;
    }
    
    if (c === " " || c === "\t" || c === "\n" || c === "\r" || c === "\u00a0") {
      if (!inWhitespace) {
        result += " ";
        inWhitespace = true;
      }
      continue;
    }
    
    result += c;
    inWhitespace = false;
  }
  
  return result.trim();
}

function matchLf(quoteField: string, sourceUsesCrlf: boolean): string {
  if (!sourceUsesCrlf && quoteField.includes("\r\n")) {
    return quoteField.replace(/\r\n/g, "\n");
  }
  return quoteField;
}

export function resolveAnchor(anchor: Anchor, sourceText: string): AnchorResolution {
  const sourceUsesCrlf = sourceText.includes("\r\n");
  const exact = matchLf(anchor.quote.exact, sourceUsesCrlf);
  const prefix = matchLf(anchor.quote.prefix, sourceUsesCrlf);
  const suffix = matchLf(anchor.quote.suffix, sourceUsesCrlf);
  
  if (anchor.position) {
    const { start, end } = anchor.position;
    if (sourceText.slice(start, end) === exact) {
      return { status: "ok", start, end, repaired: false };
    }
  }

  // An empty needle would make the literal scan below advance by zero forever.
  // Keep the position fast path above intact: zero-width positions are valid.
  if (exact.length === 0) {
    return { status: "needs-reanchor" };
  }
  
  const exactIndices: number[] = [];
  let i = 0;
  while (i <= sourceText.length - exact.length) {
    if (sourceText.slice(i, i + exact.length) === exact) {
      exactIndices.push(i);
      // Advance by one so overlapping occurrences are also collected; two
      // identical candidate spans must degrade to needs-reanchor (DESIGN Q1).
      i++;
    } else {
      i++;
    }
  }
  
  if (exactIndices.length === 1) {
    return { status: "ok", start: exactIndices[0], end: exactIndices[0] + exact.length, repaired: true };
  }
  
  if (exactIndices.length > 1) {
    const scores: number[] = [];
    for (const idx of exactIndices) {
      let prefixScore = 0;
      for (let j = 1; j <= prefix.length; j++) {
        if (sourceText.slice(idx - j, idx) === prefix.slice(prefix.length - j, prefix.length)) {
          prefixScore = j;
        } else {
          break;
        }
      }
      
      let suffixScore = 0;
      for (let j = 1; j <= suffix.length; j++) {
        if (sourceText.slice(idx + exact.length, idx + exact.length + j) === suffix.slice(0, j)) {
          suffixScore = j;
        } else {
          break;
        }
      }
      
      scores.push(prefixScore + suffixScore);
    }
    
    const maxScore = Math.max(...scores);
    const maxCandidates = exactIndices.filter((_, idx) => scores[idx] === maxScore);
    const contextNonWs = (prefix + suffix).replace(/\s+/g, "").length;
    const maxNonWsScore = Math.max(
      ...maxCandidates.map((idx) => {
        const pLen = (() => {
          let k = 0;
          for (let j = 1; j <= prefix.length; j++) {
            if (sourceText.slice(idx - j, idx) === prefix.slice(prefix.length - j)) k = j;
            else break;
          }
          return k;
        })();
        const sLen = (() => {
          let k = 0;
          for (let j = 1; j <= suffix.length; j++) {
            if (sourceText.slice(idx + exact.length, idx + exact.length + j) === suffix.slice(0, j)) k = j;
            else break;
          }
          return k;
        })();
        const matched =
          sourceText.slice(idx - pLen, idx) +
          sourceText.slice(idx + exact.length, idx + exact.length + sLen);
        return matched.replace(/\s+/g, "").length;
      }),
    );
    const meaningfulContextMatch = contextNonWs === 0 ? maxScore > 0 : maxNonWsScore > 0;
    
    if (maxCandidates.length === 1 && (meaningfulContextMatch || prefix.length + suffix.length === 0)) {
      const idx = maxCandidates[0]!;
      return { status: "ok", start: idx, end: idx + exact.length, repaired: true };
    }
    
    // Only fall back to nearest stale position when no surrounding context was
    // recorded on the anchor (e.g. position-only selectors) or among candidates
    // that tied with meaningful non-whitespace context overlap, and only when nearest is unique.
    const pos = anchor.position;
    const hasRecordedContext = prefix.length + suffix.length > 0;
    if (pos && (!hasRecordedContext || meaningfulContextMatch)) {
      const pool = meaningfulContextMatch ? maxCandidates : exactIndices;
      let minDist = Number.POSITIVE_INFINITY;
      let best: number[] = [];
      for (const cand of pool) {
        const d = Math.abs(cand - pos.start);
        if (d < minDist) {
          minDist = d;
          best = [cand];
        } else if (d === minDist) {
          best.push(cand);
        }
      }
      if (best.length === 1) {
        return { status: "ok", start: best[0]!, end: best[0]! + exact.length, repaired: true };
      }
    }
    return { status: "needs-reanchor" };
  }
  
  const normalizedSource = normalizeForMatch(sourceText);
  const normalizedExact = normalizeForMatch(exact);

  // Format-only quotes normalize to an empty needle. The normalized scan
  // would otherwise advance by zero forever after a source edit removes the
  // literal form. The literal scan above has already had its chance.
  if (normalizedExact.length === 0) {
    return { status: "needs-reanchor" };
  }
  
  const normIndices: number[] = [];
  let n = 0;
  while (n <= normalizedSource.length - normalizedExact.length) {
    if (normalizedSource.slice(n, n + normalizedExact.length) === normalizedExact) {
      normIndices.push(n);
      n++;
    } else {
      n++;
    }
  }
  
  if (normIndices.length >= 1) {
    let chosenNormIdx: number | null = null;
    if (normIndices.length === 1) {
      chosenNormIdx = normIndices[0]!;
    } else {
      const rawNormP = normalizeForMatch(prefix);
      const rawNormS = normalizeForMatch(suffix);
      const normPrefix = rawNormP && /\s$/.test(prefix) ? `${rawNormP} ` : rawNormP;
      const normSuffix = rawNormS && /^\s/.test(suffix) ? ` ${rawNormS}` : rawNormS;
      if (normPrefix.length + normSuffix.length > 0) {
        const scores = normIndices.map((normIdx) => {
          let pScore = 0;
          for (let j = 1; j <= normPrefix.length; j++) {
            if (normalizedSource.slice(normIdx - j, normIdx) === normPrefix.slice(normPrefix.length - j)) {
              pScore = j;
            } else {
              break;
            }
          }
          let sScore = 0;
          const afterIdx = normIdx + normalizedExact.length;
          for (let j = 1; j <= normSuffix.length; j++) {
            if (normalizedSource.slice(afterIdx, afterIdx + j) === normSuffix.slice(0, j)) {
              sScore = j;
            } else {
              break;
            }
          }
          return pScore + sScore;
        });
        const maxScore = Math.max(...scores);
        const winners = normIndices.filter((_, i) => scores[i] === maxScore);
        if (maxScore > 0 && winners.length === 1) {
          chosenNormIdx = winners[0]!;
        }
      }
    }
    if (chosenNormIdx === null) {
      return { status: "needs-reanchor" };
    }
    const map: number[] = [];
    let inWhitespace = false;
    
    for (let i = 0; i < sourceText.length; i++) {
      const c = sourceText[i];
      if (c === "*" || c === "_" || c === "`" || c === "~" || c === "#") {
        continue;
      }
      if (c === " " || c === "\t" || c === "\n" || c === "\r" || c === "\u00a0") {
        if (map.length > 0 && !inWhitespace) {
          map.push(i);
          inWhitespace = true;
        }
        continue;
      }
      
      map.push(i);
      inWhitespace = false;
    }
    if (inWhitespace && map.length > 0) {
      map.pop();
    }
    
    const mStart = chosenNormIdx;
    const mEnd = chosenNormIdx + normalizedExact.length;
    
    if (mStart < 0 || mEnd > map.length) {
      return { status: "needs-reanchor" };
    }
    
    const rawStart = map[mStart];
    const rawEnd = map[mEnd - 1] + 1;
    
    return { status: "ok", start: rawStart, end: rawEnd, repaired: true };
  }
  
  return { status: "needs-reanchor" };
}