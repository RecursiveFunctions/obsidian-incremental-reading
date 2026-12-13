# Security architecture and threat model

[![Zero network calls](https://img.shields.io/badge/network-zero%20requests-16a34a)](../SECURITY.md)
[![Runtime dependencies](https://img.shields.io/badge/runtime%20deps-1%20(ts--fsrs)-2563eb)](../SECURITY.md#dependencies)

Engineering threat model accompanying [`SECURITY.md`](../SECURITY.md). Covers external deck/book imports, clipboard and mobile captures, the companion **IR Capture** browser inbox, `.ir/` multi-device sync files, and Electron DOM rendering boundaries.

---

## 1. Security goals

| ID | Goal | Requirement |
| :--- | :--- | :--- |
| **SR-C1** | **Confidentiality** | Plugin code never transmits vault notes, filenames, or review history off the device, and imported decks, clipboard imports, mobile captures, or browser clips cannot plant auto-loading remote tracking pixels (`<img>`, `<iframe>`, `<video>`). |
| **SR-I1** | **Vault confinement & DOM safety** | No imported file (`.xml`, `.txt`, `.dat`, `.epub`, `.ir/inbox/cap_*.json`), plugin setting (`extractFolder`), or synced ledger event can read/write outside the vault root (`../`, leading `/`, drive letters, NUL bytes), pollute `Object.prototype`, corrupt YAML frontmatter, or run scripts in Obsidian's Electron renderer. |
| **SR-I2** | **Schedule integrity** | Malformed or hand-edited ledger events, checkpoints, or caches (`sm20-matrix-*.json`, `ir-*` frontmatter) cannot poison card intervals with `NaN` / `Infinity`, invalid state enums, or out-of-range dates. |
| **SR-A1** | **Bounded resource use** | Deeply nested XML, oversized `.ir/` files, huge polygon masks, or long multi-year simulations cannot blow the call stack or freeze Obsidian. |
| **SR-AU1** | **Auditability & consent** | Element and sidecar writes append to per-device JSONL logs (`device`, `lamport`, `id`, `ts`), `obsidian://ir-capture` links (including inbox-scan triggers) ask for confirmation before importing, and external media URLs show their origin before playback. |
| **SR-AZ1** | **Minimal supply chain** | `main.js` ships with zero network APIs (enforced at build time across all 12 banned tokens) and a single exact-pinned runtime package (`ts-fsrs`). |

---

## 2. Threat actors

| Source | Capabilities | What they could try |
| :--- | :--- | :--- |
| **Shared deck, book, or web page** | Supplies `.xml`, `.txt`, `.epub`, SM18/SM20 collections, clipped HTML/Markdown, clipboard text, or `obsidian://ir-capture` links | Run scripts inside Electron, break out of Markdown code fences, escape the vault folder via `../` paths, phone home with remote image beacons, or hang the app with oversized inputs. |
| **Untrusted sync peer or corrupted cloud file** | Modifies files inside the synced vault folder (`.ir/log/*.jsonl`, `.ir/sidecar-log/*.jsonl`, `.ir/checkpoint/*.json`, note frontmatter) | Pollute JS prototypes (`__proto__`), tamper with checkpoints, inject `NaN` intervals, traverse paths via `notePath` or `targetFolder`, or collide migration IDs. |
| **Compromised transitive npm package** | Alters build-time or runtime package code | Slip `fetch(` / `WebSocket` / `importScripts(` / `https://` exfiltration into `main.js`. |

---

## 3. Trust boundaries

```mermaid
flowchart TB
    subgraph Untrusted["Untrusted or external inputs"]
        Imports["Decks, books & captures<br/>SM18/20, XML, Q&A .txt, EPUB, clipboard, mobile"]
        Inbox["Browser clips<br/>.ir/inbox/cap_*.json & obsidian://ir-capture"]
        Sync["Synced vault state<br/>.ir/log/*.jsonl, .ir/sidecar-log/*.jsonl, checkpoints, YAML"]
        Stream["External media URLs"]
    end

    subgraph Guards["Validation & sanitization layer (~170 LOC network gate + ~750 LOC guards)"]
        NetGate["Build gate<br/>scripts/check-zero-network.mjs"]
        PathGuard["Path guard<br/>isSafeVaultRelativePath"]
        Sanitize["Markup scrubbers<br/>htmlToMarkdown, sanitizeCapturedMarkdown, stripRemoteMarkdownImages"]
        Bounds["Schema, digest & numeric bounds<br/>validateIrEvent, validateSidecarEvent, restoreSm20Matrix, sanitizeCard"]
        Consent["Explicit user prompts<br/>URI import confirm & stream origin consent"]
    end

    subgraph Core["Plugin core"]
        Engine["SM-20 & FSRS schedulers, async simulator"]
        VaultIO["Vault & YAML writers (saveBody, processFrontMatter)"]
        Views["Review, Collection, Stats & quiz views"]
    end

    Imports --> Sanitize & PathGuard
    Inbox --> Consent & Sanitize & Bounds
    Sync --> Bounds & PathGuard
    Stream --> Consent
    Sanitize --> Core
    PathGuard --> VaultIO
    Bounds --> Engine
    Consent --> Views
    NetGate -.->|Scans compiled main.js| Core
```

---

## 4. STRIDE mitigations

| Surface | Threat | Mitigation in codebase |
| :--- | :--- | :--- |
| **External media URLs & YouTube embeds (`MediaSelector`, `YouTubePlayerClient`)** | **S**poofing / **I**nfo disclosure | External streams and YouTube embeds never preload; Review displays the target URL and waits for explicit per-card approval (cleared on session reset and view close). Approved YouTube cards mount `https://www.youtube-nocookie.com/embed/<11-char-id>?enablejsapi=1` with `sandbox="allow-scripts allow-same-origin allow-presentation"` and `referrerpolicy="strict-origin-when-cross-origin"`, strip standalone YouTube lines from rendered Markdown before approval, and validate `postMessage` replies against the exact embed origin and `iframe.contentWindow` without loading external scripts. |
| **XML, Q&A, SM `.txt`/`.rtx`, HTML, EPUB, clipboard & mobile captures** | **T**ampering / **E**oP | Scrubbers strip `<script>`, `<iframe>`, `<object>`, `<embed>`, `<svg>`, `<meta>`, `<link>`, `<base>`, and inline event attributes, dynamically lengthen `<pre><code>` backtick fences against entity-decoded breakouts, and escape leftover `<` (including EPUB OPF/TOC metadata). |
| **Vault paths (`extractFolder`, `targetFolder`, `notePath`, `image`, imports)** | **T**ampering / **E**oP | Vault-relative path checks reject `../`, absolute paths, drive colons, backslashes, and NUL bytes across settings resolution, ledger event validation, orphan promotion, concepts, occlusion blocks, and all importers. |
| **Ledger IDs, sidecars & SM-20 matrices** | **T**ampering | Forbidden ID sets (`__proto__`, `constructor`, `prototype`) are enforced across all ledger, element, event, sidecar, tombstone, and concept IDs; SM-20 matrix loading resets out-of-range `[0.5, 20]` stability multipliers to clean priors and clamps retrievability arrays to finite bounds. |
| **Subset search & replace** | **T**ampering | Writes through body-only helpers so YAML frontmatter cannot be corrupted and `$&` / `$$` replacement tokens stay literal. |
| **Multi-device `.ir/log/*.jsonl`, `.ir/sidecar-log/*.jsonl` & checkpoints** | **R**epudiation / **T**ampering | Append-only per-device shards with logical clocks and vault-local `localStorage` device UUIDs, 64-bit checkpoint digest verification on read, and `coveredElementIds` + `coveredEventDigests` checks so recreated notes never inherit a deleted note's archived history. |
| **Remote images & npm supply chain** | **I**nfo disclosure | Markup scrubbers reduce remote `http(s):` / `data:` images to plain alt text across decks, clips, and captures; `scripts/check-zero-network.mjs` fails the build on any of 12 banned network API or URL tokens in `main.js`. |
| **Oversized XML, polygons, sidecars & simulation** | **D**enial of service | Stage-1 XML scanner capped iteratively at depth `64` and `50,000` nodes (`32 MB`); `.ir/` JSON sidecars capped at `8-16 MB`, checkpoints at `32 MB`, JSONL shards at `64 MB`, occlusion JSON at `1 MB` and `200` total shapes x `500` vertices, and references at `2,048` chars; 3-year simulator runs in `~12 ms` async slices with close cancellation. |
| **Corrupt card fields** | **D**enial of service | Ledger event and checkpoint validators enforce card state enums (`0..3`), non-negative integer counters, and valid epoch bounds, while `sanitizeCard()` clamps out-of-range positive stabilities/difficulties and resets irreparable zero/negative cards to `New`. |
| **Browser capture (`.ir/inbox`, `obsidian://ir-capture`)** | **S** / **T** / **I** / **D** | Both payload and empty inbox-scan `obsidian://ir-capture` links require confirmation (showing item count, first item, and distinct source domains) with a `32 KB` URI cap; `.ir/inbox` enforces strict `cap_*.json` filenames, `4 MB` / `50`-file batch caps, prototype-key blocks, and full HTML + remote-image scrubbing across body, titles, references, and cloze hints. |
| **Diagnostics & pre-filled bug report** | **I**nfo disclosure | Ring buffer stays in memory only (`500` entries max, reserving slots for plugin errors and coarse action breadcrumbs while capping external console output at `40` entries), strips note text, filenames, vault paths, reversible migration IDs, wikilinks, clozes, URLs, custom folder names, and `Bearer` / `gh*_*` / `sk-*` / query secrets, bounds pre-filled GitHub form URLs to `6.5 KB`, and opens GitHub only on explicit user action with `noopener,noreferrer`. Selection fallback counters store only allowlisted coarse tokens (`surface`, `stage`, `fallback`, `noSelectionReason`) and redact any untrusted strings. |
| **Rendered & external DOM snapshot capture** | **T**ampering / **I**nfo disclosure | Snapshot text captured from rendered third-party views, generated plugin blocks, or recovery prompts strips HTML comments, active/media tags (`<script>`, `<iframe>`, `<svg>`, `<video>`, `<audio>`, `<object>`, `<embed>`), inline event attributes, `javascript:` / `data:` links, and remote Markdown/HTML image beacons before saving to the ledger, while validating additive provenance fields and vault-relative `sourcePath` values strictly on write. |

---

## 5. Trusted computing base summary

> [!TIP]
> **Small enforcement surface**
> Network isolation (`scripts/check-zero-network.mjs`, remote-image strippers, secret redaction, and stream consent) totals roughly **170 lines of code**, independent of the scheduler and UI codebase. Path confinement, markup/capture scrubbing, and ledger/sidecar schema validation add roughly **750 lines** of pure, unit-tested guard logic across `source-paths.ts`, `html-to-markdown.ts`, `inbox-capture.ts`, `model.ts`, and `sidecar-log.ts`.

---

## 6. Accepted platform trade-offs

| Constraint | Trade-off |
| :--- | :--- |
| **Unsandboxed Obsidian plugins** | Community plugins share one Electron renderer process (including global `console.error` output). Our guards keep *this* plugin and imported content from escalating, but cannot sandbox other plugins you install. |
| **User-authored raw HTML in notes** | Obsidian's own Markdown renderer allows HTML and remote images that you type directly into your own notes; sanitization is applied to external imports, clipboard/mobile captures, and web clips entering the vault. |
| **Cloud sync folder write access** | Device UUIDs on `.ir/log/<device>.jsonl` and `.ir/sidecar-log/<device>.jsonl` provide conflict-free ordering rather than cryptographic signatures, since anyone with write access to your synced vault folder could already edit `.obsidian/plugins/` directly. |
