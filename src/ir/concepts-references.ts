/**
 * SuperMemo 20 Concept Groups (`registry/concept.dat` `0x00def250`) and
 * Propagating Reference Metadata (`#SuperMemo Reference:` / `TReferences`),
 * synced bidirectionally between vault YAML frontmatter (`ir_concept`, `ir_ref`)
 * and the `.ir/` ledger.
 */

import type { ElementId } from "./ids";
import {
  clampPriority,
  SAFE_LEDGER_ID_RE,
  type IrElement,
  type ReferenceMetadata,
} from "./model";
import { isSafeVaultRelativePath } from "./source-paths";

export type { ReferenceMetadata };

const FORBIDDEN_IDS = new Set(["__proto__", "constructor", "prototype"]);
const MAX_CONCEPTS = 2_000;
const MAX_CONCEPT_NAME_LEN = 200;
const MAX_TEMPLATE_LEN = 10_000;
const MAX_REF_FIELD_LEN = 2_048;

function sanitizeConceptId(rawId: unknown, fallbackName: string): string {
  if (
    typeof rawId === "string" &&
    SAFE_LEDGER_ID_RE.test(rawId) &&
    !FORBIDDEN_IDS.has(rawId)
  ) {
    return rawId;
  }
  return slugifyConceptId(fallbackName);
}

function sanitizeTargetFolder(raw: unknown): string | undefined {
  if (typeof raw !== "string") return undefined;
  const trimmed = raw.trim().replace(/\/+$/g, "");
  if (!trimmed || !isSafeVaultRelativePath(trimmed)) return undefined;
  return trimmed;
}

export interface ConceptGroup {
  id: string;
  name: string;
  rootElementId?: ElementId | null;
  targetFolder?: string;
  defaultPriority?: number;
  topicTemplate?: string;
  itemTemplate?: string;
  updatedAt: number;
}

export interface ConceptRegistryState {
  version: 1;
  concepts: ConceptGroup[];
}

export function createEmptyConceptRegistry(): ConceptRegistryState {
  return { version: 1, concepts: [] };
}

export function slugifyConceptId(name: string): string {
  const slug = name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
  return `concept_${slug || "default"}`;
}

export function normalizeConceptRegistry(raw: unknown): ConceptRegistryState {
  if (!raw || typeof raw !== "object") return createEmptyConceptRegistry();
  const rec = raw as Partial<ConceptRegistryState>;
  if (!Array.isArray(rec.concepts)) return createEmptyConceptRegistry();
  const concepts: ConceptGroup[] = [];
  const seen = new Set<string>();
  for (const item of rec.concepts) {
    if (concepts.length >= MAX_CONCEPTS) break;
    if (!item || typeof item !== "object") continue;
    const c = item as Partial<ConceptGroup>;
    if (typeof c.name !== "string" || !c.name.trim()) continue;
    const cleanName = c.name.replace(/\0/g, "").trim().slice(0, MAX_CONCEPT_NAME_LEN);
    if (!cleanName) continue;
    const id = sanitizeConceptId(c.id, cleanName);
    if (seen.has(id)) continue;
    seen.add(id);
    const cleanFolder = sanitizeTargetFolder(c.targetFolder);
    concepts.push({
      id,
      name: cleanName,
      ...(c.rootElementId !== undefined ? { rootElementId: c.rootElementId } : {}),
      ...(cleanFolder ? { targetFolder: cleanFolder } : {}),
      ...(typeof c.defaultPriority === "number" && Number.isFinite(c.defaultPriority)
        ? { defaultPriority: clampPriority(c.defaultPriority) }
        : {}),
      ...(typeof c.topicTemplate === "string" && c.topicTemplate
        ? { topicTemplate: c.topicTemplate.slice(0, MAX_TEMPLATE_LEN) }
        : {}),
      ...(typeof c.itemTemplate === "string" && c.itemTemplate
        ? { itemTemplate: c.itemTemplate.slice(0, MAX_TEMPLATE_LEN) }
        : {}),
      updatedAt: typeof c.updatedAt === "number" && Number.isFinite(c.updatedAt) ? c.updatedAt : 0,
    });
  }
  return { version: 1, concepts };
}

export function upsertConceptGroup(
  state: ConceptRegistryState,
  group: ConceptGroup,
): ConceptRegistryState {
  const cleanName = group.name.replace(/\0/g, "").trim().slice(0, MAX_CONCEPT_NAME_LEN);
  const id = sanitizeConceptId(group.id, cleanName);
  const cleanFolder = sanitizeTargetFolder(group.targetFolder);
  const { targetFolder: _dropped, topicTemplate, itemTemplate, ...rest } = group;
  const clean: ConceptGroup = {
    ...rest,
    id,
    name: cleanName,
    ...(cleanFolder ? { targetFolder: cleanFolder } : {}),
    ...(topicTemplate ? { topicTemplate: topicTemplate.slice(0, MAX_TEMPLATE_LEN) } : {}),
    ...(itemTemplate ? { itemTemplate: itemTemplate.slice(0, MAX_TEMPLATE_LEN) } : {}),
  };
  const next = state.concepts.filter((c) => c.id !== id).slice(0, MAX_CONCEPTS - 1);
  next.push(clean);
  return { version: 1, concepts: next };
}

export function findConceptByNameOrId(
  state: ConceptRegistryState,
  query: string,
): ConceptGroup | undefined {
  const trimmed = query.trim();
  if (!trimmed) return undefined;
  const lower = trimmed.toLowerCase();
  return state.concepts.find(
    (c) => c.id === trimmed || c.name.toLowerCase() === lower || slugifyConceptId(trimmed) === c.id,
  );
}

export function applyConceptTemplate(template: string | undefined, content: string): string {
  if (!template || !template.trim()) return content;
  if (template.includes("{{content}}")) {
    return template.replace(/\{\{content\}\}/g, content);
  }
  return `${template.trimEnd()}\n\n${content}`;
}

export function resolveChildConceptRouting(
  sourceFrontmatter: Record<string, unknown> | null | undefined,
  registry: ConceptRegistryState | undefined,
  childType: "extract" | "item",
  rawBody: string,
  fallbackFolder: string,
  fallbackPriority: number,
): {
  concept?: ConceptGroup;
  folder: string;
  priority: number;
  body: string;
} {
  const fmConcept = readConceptFromFrontmatter(sourceFrontmatter);
  const concept =
    fmConcept && registry ? findConceptByNameOrId(registry, fmConcept) : undefined;
  if (!concept) {
    return {
      folder: fallbackFolder,
      priority: fallbackPriority,
      body: rawBody,
    };
  }
  const safeConceptFolder = sanitizeTargetFolder(concept.targetFolder);
  const folder = safeConceptFolder || fallbackFolder;
  const priority =
    concept.defaultPriority !== undefined && Number.isFinite(concept.defaultPriority)
      ? clampPriority(concept.defaultPriority)
      : fallbackPriority;
  const tpl = childType === "item" ? concept.itemTemplate : concept.topicTemplate;
  const body = applyConceptTemplate(tpl, rawBody);
  return { concept, folder, priority, body };
}

// --- SuperMemo `#SuperMemo Reference:` footer codec -------------------------

const SM_REF_HEADER_RE = /(?:^|\r?\n)#SuperMemo Reference:\s*(?:\r?\n|$)/i;

export function normalizeReference(ref: Partial<ReferenceMetadata> | null | undefined): ReferenceMetadata | null {
  if (!ref || typeof ref !== "object") return null;
  const out: ReferenceMetadata = {};
  const keys = ["title", "author", "date", "source", "link", "email", "comment"] as const;
  let any = false;
  for (const k of keys) {
    const val = ref[k];
    if (typeof val === "string") {
      const cleaned = val.replace(/[\0\x01-\x08\x0b\x0c\x0e-\x1f]/g, "").trim().slice(0, MAX_REF_FIELD_LEN);
      if (cleaned.length > 0) {
        out[k] = cleaned;
        any = true;
      }
    }
  }
  return any ? out : null;
}

export function areReferencesEqual(
  a: ReferenceMetadata | null | undefined,
  b: ReferenceMetadata | null | undefined,
): boolean {
  const na = normalizeReference(a);
  const nb = normalizeReference(b);
  if (na === null && nb === null) return true;
  if (na === null || nb === null) return false;
  const keys = ["title", "author", "date", "source", "link", "email", "comment"] as const;
  return keys.every((k) => (na[k] ?? "") === (nb[k] ?? ""));
}

export function parseSuperMemoReferenceFooter(text: string): ReferenceMetadata | null {
  const match = SM_REF_HEADER_RE.exec(text);
  if (!match) return null;
  const tail = text.slice(match.index + match[0].length);
  const draft: Partial<ReferenceMetadata> = {};
  for (const rawLine of tail.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line.startsWith("#")) continue;
    const colon = line.indexOf(":");
    if (colon < 0) continue;
    const key = line.slice(1, colon).trim().toLowerCase();
    const val = line
      .slice(colon + 1)
      .replace(/<[^>]+>/g, "")
      .trim();
    if (!val) continue;
    if (key === "title") draft.title = val;
    else if (key === "author" || key === "sender") draft.author = val;
    else if (key === "date" || key === "sent") draft.date = val;
    else if (key === "source" || key === "page") draft.source = val;
    else if (key === "link" || key === "url") draft.link = val;
    else if (key === "e-mail" || key === "email") draft.email = val;
    else if (key === "comment") draft.comment = val;
  }
  return normalizeReference(draft);
}

export function stripSuperMemoReferenceFooter(text: string): string {
  const match = SM_REF_HEADER_RE.exec(text);
  if (!match) return text;
  return text.slice(0, match.index).trimEnd();
}

export function formatSuperMemoReferenceFooter(ref: ReferenceMetadata): string {
  const norm = normalizeReference(ref);
  if (!norm) return "";
  const lines = ["#SuperMemo Reference:"];
  if (norm.title) lines.push(`#Title: ${norm.title}`);
  if (norm.author) lines.push(`#Author: ${norm.author}`);
  if (norm.date) lines.push(`#Date: ${norm.date}`);
  if (norm.source) lines.push(`#Source: ${norm.source}`);
  if (norm.link) lines.push(`#Link: ${norm.link}`);
  if (norm.email) lines.push(`#E-mail: ${norm.email}`);
  if (norm.comment) lines.push(`#Comment: ${norm.comment}`);
  return lines.join("\n");
}

// --- Frontmatter (`ir_concept`, `ir_ref`) <-> Ledger sync -------------------

export function readConceptFromFrontmatter(
  fm: Record<string, unknown> | null | undefined,
): string | null {
  if (!fm) return null;
  const raw = fm.ir_concept ?? fm["ir-concept"];
  if (typeof raw === "string" && raw.trim().length > 0) {
    return raw.trim();
  }
  return null;
}

export function writeConceptToFrontmatter(
  fm: Record<string, unknown>,
  conceptName: string | null | undefined,
): void {
  if (conceptName && conceptName.trim().length > 0) {
    fm.ir_concept = conceptName.trim();
  } else {
    delete fm.ir_concept;
  }
}

export interface FrontmatterReferenceRead {
  ref: ReferenceMetadata | null;
  /** True when the value came from an explicit `ir_ref`/`ir-ref` object or pipe-delimited string. */
  explicit: boolean;
}

/**
 * Parses Obsidian Web Clipper's flat pipe-delimited `ir_ref` string format:
 * `"Title | Author | Date | URL"` (or a bare URL string).
 */
export function parsePipeReferenceString(raw: string): ReferenceMetadata | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (!trimmed.includes("|")) {
    return /^(?:[a-z][a-z0-9+.-]*:\/\/|www\.)/i.test(trimmed)
      ? normalizeReference({ link: trimmed })
      : normalizeReference({ title: trimmed });
  }
  const parts = trimmed.split("|").map((p) => p.trim());
  const [title, author, date, link, source] = parts;
  return normalizeReference({
    ...(title ? { title } : {}),
    ...(author ? { author } : {}),
    ...(date ? { date } : {}),
    ...(link ? { link } : {}),
    ...(source ? { source } : {}),
  });
}

export function readReferenceFromFrontmatterWithSource(
  fm: Record<string, unknown> | null | undefined,
): FrontmatterReferenceRead {
  if (!fm) return { ref: null, explicit: false };
  const explicit = fm.ir_ref ?? fm["ir-ref"];
  if (typeof explicit === "string" && explicit.trim().length > 0) {
    return {
      ref: parsePipeReferenceString(explicit),
      explicit: true,
    };
  }
  if (explicit && typeof explicit === "object" && !Array.isArray(explicit)) {
    const rec = explicit as Record<string, unknown>;
    const linkVal =
      typeof rec.link === "string"
        ? rec.link
        : typeof rec.url === "string"
          ? rec.url
          : undefined;
    const dateVal =
      typeof rec.date === "string" || typeof rec.date === "number"
        ? String(rec.date)
        : typeof rec.published === "string" || typeof rec.published === "number"
          ? String(rec.published)
          : undefined;
    return {
      ref: normalizeReference({
        title: typeof rec.title === "string" ? rec.title : undefined,
        author: typeof rec.author === "string" ? rec.author : undefined,
        date: dateVal,
        source: typeof rec.source === "string" ? rec.source : undefined,
        link: linkVal,
        email: typeof rec.email === "string" ? rec.email : undefined,
        comment: typeof rec.comment === "string" ? rec.comment : undefined,
      }),
      explicit: true,
    };
  }
  // Fallback harvest from standard Obsidian / Zotero / Citations / CSL-JSON bibliography keys
  const stripWiki = (s: string): string =>
    s.replace(/\[\[([^\]|]+)\|([^\]]+)\]\]/g, "$2").replace(/\[\[([^\]]+)\]\]/g, "$1").trim();

  const formatAuthorEntry = (entry: unknown): string | undefined => {
    if (typeof entry === "string") {
      const cleaned = stripWiki(entry);
      return cleaned || undefined;
    }
    if (entry && typeof entry === "object" && !Array.isArray(entry)) {
      const obj = entry as Record<string, unknown>;
      if (typeof obj.literal === "string" && obj.literal.trim()) return stripWiki(obj.literal);
      const given = typeof obj.given === "string" ? obj.given.trim() : "";
      const family = typeof obj.family === "string" ? obj.family.trim() : "";
      const full = [given, family].filter(Boolean).join(" ");
      return full ? stripWiki(full) : undefined;
    }
    return undefined;
  };

  const rawAuthors = fm.author ?? fm.authors;
  const authorVal = Array.isArray(rawAuthors)
    ? rawAuthors.map(formatAuthorEntry).filter((x): x is string => Boolean(x)).join("; ") || undefined
    : formatAuthorEntry(rawAuthors);

  const rawVenue =
    fm.source ??
    fm.publication ??
    fm.journal ??
    fm["container-title"] ??
    fm.booktitle ??
    fm.publisher;
  const sourceVal = typeof rawVenue === "string" ? stripWiki(rawVenue) || undefined : undefined;

  const rawDoi = typeof fm.doi === "string" ? fm.doi.trim() : "";
  const doiLink = rawDoi
    ? /^[a-z][a-z0-9+.-]*:/i.test(rawDoi)
      ? rawDoi
      : `doi:${rawDoi.replace(/^doi:\s*/i, "")}`
    : undefined;
  const linkVal = typeof fm.url === "string" && fm.url.trim() ? fm.url.trim() : doiLink;

  const rawDate = fm.date ?? fm.year ?? fm.published ?? fm.issued;
  const dateVal =
    typeof rawDate === "string" || typeof rawDate === "number" ? String(rawDate).trim() || undefined : undefined;

  const hasBibSignal = Boolean(
    authorVal || sourceVal || linkVal || dateVal || (typeof fm.citekey === "string" && fm.citekey.trim()),
  );
  const titleVal =
    hasBibSignal && typeof fm.title === "string" && fm.title.trim()
      ? stripWiki(fm.title)
      : undefined;

  return {
    ref: normalizeReference({
      title: titleVal,
      author: authorVal,
      source: sourceVal,
      link: linkVal,
      date: dateVal,
    }),
    explicit: false,
  };
}

export function readReferenceFromFrontmatter(
  fm: Record<string, unknown> | null | undefined,
): ReferenceMetadata | null {
  return readReferenceFromFrontmatterWithSource(fm).ref;
}

export function writeReferenceToFrontmatter(
  fm: Record<string, unknown>,
  ref: ReferenceMetadata | null | undefined,
): void {
  const norm = normalizeReference(ref);
  if (!norm) {
    delete fm.ir_ref;
    return;
  }
  fm.ir_ref = { ...norm };
}

/**
 * Walks up the ancestor `parentId` chain to resolve inherited `ConceptGroup`
 * and `ReferenceMetadata` when creating extracts or items.
 */
export function resolveInheritedConceptAndReference(
  element: Pick<IrElement, "id" | "parentId" | "conceptId" | "reference">,
  elementsById: ReadonlyMap<string, IrElement>,
  registry: ConceptRegistryState,
): {
  concept: ConceptGroup | undefined;
  conceptId: string | undefined;
  reference: ReferenceMetadata | undefined;
} {
  let foundConceptId = element.conceptId;
  let foundRef = normalizeReference(element.reference) ?? undefined;

  const visited = new Set<string>([element.id]);
  let curId: string | null = element.parentId;
  while (curId && !visited.has(curId)) {
    visited.add(curId);
    const anc = elementsById.get(curId);
    if (!anc) break;
    if (!foundConceptId && anc.conceptId) {
      foundConceptId = anc.conceptId;
    }
    if (!foundRef && anc.reference) {
      foundRef = normalizeReference(anc.reference) ?? undefined;
    }
    if (!foundConceptId) {
      const rootMatch = registry.concepts.find((c) => c.rootElementId === anc.id);
      if (rootMatch) foundConceptId = rootMatch.id;
    }
    curId = anc.parentId;
  }

  const concept = foundConceptId ? findConceptByNameOrId(registry, foundConceptId) : undefined;
  return {
    concept,
    conceptId: concept?.id ?? foundConceptId,
    reference: foundRef,
  };
}

/**
 * Reconciles YAML frontmatter (`ir_concept`, `ir_ref`) against an element's
 * ledger state. Auto-registers a new `ConceptGroup` when the user types an
 * unseen `ir_concept` name in YAML. Returns `changed: false` when already in sync.
 */
export function reconcileNoteFrontmatterWithLedger(
  element: IrElement,
  frontmatter: Record<string, unknown> | null | undefined,
  registry: ConceptRegistryState,
  nowMs: number,
  options?: { authoritativeRemove?: boolean },
): {
  changed: boolean;
  conceptId: string | null;
  reference: ReferenceMetadata | null;
  nextRegistry: ConceptRegistryState;
} {
  let nextRegistry = registry;
  const fmConceptRaw = readConceptFromFrontmatter(frontmatter);
  const authRemove = options?.authoritativeRemove === true;
  let targetConceptId: string | null = element.conceptId ?? null;

  if (fmConceptRaw !== null) {
    let group = findConceptByNameOrId(nextRegistry, fmConceptRaw);
    if (!group) {
      group = {
        id: slugifyConceptId(fmConceptRaw),
        name: fmConceptRaw,
        updatedAt: nowMs,
      };
      nextRegistry = upsertConceptGroup(nextRegistry, group);
    }
    targetConceptId = group.id;
  } else if (
    authRemove ||
    (frontmatter && ("ir_concept" in frontmatter || "ir-concept" in frontmatter))
  ) {
    targetConceptId = null;
  }

  const hasExplicitRefKey =
    Boolean(frontmatter) && ("ir_ref" in frontmatter! || "ir-ref" in frontmatter!);
  const { ref: parsedRef, explicit: explicitRefObject } =
    readReferenceFromFrontmatterWithSource(frontmatter);
  const ledgerRef = normalizeReference(element.reference);
  let targetRef: ReferenceMetadata | null;
  if (parsedRef !== null) {
    if (explicitRefObject) {
      targetRef = parsedRef;
    } else {
      // Generic bibliography keys (date:, author:, …) only *fill* the
      // reference; they never wipe ledger fields the note doesn't assert (#134).
      targetRef = normalizeReference({ ...(ledgerRef ?? {}), ...parsedRef });
    }
  } else {
    targetRef = authRemove || hasExplicitRefKey ? null : ledgerRef;
  }

  const conceptChanged = (element.conceptId ?? null) !== targetConceptId;
  const refChanged = !areReferencesEqual(element.reference, targetRef);

  return {
    changed: conceptChanged || refChanged,
    conceptId: targetConceptId,
    reference: targetRef,
    nextRegistry,
  };
}
