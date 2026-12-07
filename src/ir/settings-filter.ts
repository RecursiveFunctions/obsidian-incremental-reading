/**
 * Pure visibility rules for the settings-page filter box. The tab renders a
 * flat document-order sequence of section headings (h3) and setting rows;
 * the filter keeps rows whose text matches the query and keeps a heading
 * visible when it matches itself or when any setting between it and the
 * next heading matches. Pure so tests cover the rules without mounting the
 * settings tab.
 */

export interface SettingsFilterRow {
  kind: "heading" | "setting";
  /** Raw text content (heading title, or setting name + description). */
  text: string;
}

/** Returns one boolean per row: true = visible for this query. */
export function filterSettingsRows(
  rows: ReadonlyArray<SettingsFilterRow>,
  query: string,
): boolean[] {
  const q = query.trim().toLowerCase();
  if (!q) return rows.map(() => true);
  const settingVisible = rows.map((row) =>
    row.kind === "setting" ? row.text.toLowerCase().includes(q) : false,
  );
  return rows.map((row, i) => {
    if (row.kind === "setting") return settingVisible[i] === true;
    if (row.text.toLowerCase().includes(q)) return true;
    for (let j = i + 1; j < rows.length; j++) {
      const next = rows[j]!;
      if (next.kind === "heading") return false;
      if (settingVisible[j]) return true;
    }
    return false;
  });
}