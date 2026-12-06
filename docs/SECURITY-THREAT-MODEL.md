# Security architecture and threat model

[![Zero network calls](https://img.shields.io/badge/network-zero%20requests-16a34a)](../SECURITY.md)
[![Runtime dependencies](https://img.shields.io/badge/runtime%20deps-1%20(ts--fsrs)-2563eb)](../SECURITY.md#dependencies)

Engineering threat model accompanying [`SECURITY.md`](../SECURITY.md). Covers external deck/book imports, the companion **IR Capture** browser inbox, `.ir/` multi-device sync files, and Electron DOM rendering boundaries.

---

## 1. Security goals

| ID | Goal | Requirement |
| :--- | :--- | :--- |
| **SR-C1** | **Confidentiality** | Plugin code never transmits vault notes, filenames, or review history off the device, and imported decks or clips cannot plant auto-loading remote tracking pixels (`<img>`, `<iframe>`, `<video>`). |
| **SR-I1** | **Vault confinement & DOM safety** | No imported file (`.xml`, `.txt`, `.dat`, `.epub`, `.ir/inbox/*.json`) or synced sidecar can read/write outside the vault root (`../`, leading `/`, drive letters, NUL bytes), pollute `Object.prototype`, corrupt YAML frontmatter, or run scripts in Obsidian's Electron renderer. |
| **SR-I2** | **Schedule integrity** | Malformed or hand-edited sidecars (`.ir/sm20-matrix.json`, `.ir/concepts.json`, `ir-*` frontmatter) cannot poison card intervals with `NaN` / `Infinity` or wedge the review queue. |
| **SR-A1** | **Bounded resource use** | Deeply nested XML, oversized sidecars, huge polygon masks, or long multi-year simulations cannot blow the call stack or freeze Obsidian. |
| **SR-AU1** | **Auditability & consent** | Ledger writes append to per-device JSONL logs (`device`, `lamport`, `id`, `ts`), `obsidian://ir-capture` links ask for confirmation before importing, and external media URLs show their origin before playback. |
| **SR-AZ1** | **Minimal supply chain** | `main.js` ships with zero network APIs (enforced at build time) and a single exact-pinned runtime package (`ts-fsrs`). |

---

## 2. Threat actors

| Source | Capabilities | What they could try |
| :--- | :--- | :--- |
| **Shared deck, book, or web page** | Supplies `.xml`, `.txt`, `.epub`, SM18/SM20 collections, clipped HTML, or `obsidian://ir-capture` links | Run scripts inside Electron, escape the vault folder via `../` paths, phone home with remote image beacons, or hang the app with oversized inputs. |
| **Untrusted sync peer or corrupted cloud file** | Modifies files inside the synced vault folder (`.ir/log/*.jsonl`, `.ir/concepts.json`, `.ir/sm20-matrix.json`, note frontmatter) | Pollute JS prototypes (`__proto__`), inject `NaN` intervals, traverse paths via `targetFolder`, or collide migration IDs. |
| **Compromised transitive npm package** | Alters build-time or runtime package code | Slip `fetch` / `WebSocket` / `https://` exfiltration into `main.js`. |

---

## 3. Trust boundaries

```mermaid
flowchart TB
    subgraph Untrusted["Untrusted or external inputs"]
        Imports["Decks & books<br/>SM18/20, XML, Q&A .txt, EPUB, clipboard"]
        Inbox["Browser clips<br/>.ir/inbox/*.json & obsidian://ir-capture"]
        Sync["Synced vault state<br/>.ir/*.json, .ir/log/*.jsonl, YAML"]
        Stream["External media URLs"]
    end

    subgraph Guards["Small validation & sanitization layer (~550 LOC)"]
        NetGate["Build gate<br/>scripts/check-zero-network.mjs"]
        PathGuard["Path guard<br/>isSafeVaultRelativePath"]
        Sanitize["Markup scrubbers<br/>htmlToMarkdown, sanitizeCapturedMarkdown, stripRemoteMarkdownImages"]
        Bounds["Schema & numeric bounds<br/>validateIrEvent, restoreSm20Matrix, sanitizeCard"]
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
| **External media URLs (`MediaSelector`)** | **S**poofing | External streams never preload; Review displays the full target URL and waits for explicit user approval per card (`src/review-view.ts`). |
| **XML, Q&A, HTML & EPUB imports** | **T**ampering / **E**oP | `sanitizeImportedRichText` and `htmlToMarkdown` strip `<script>`, `<iframe>`, `<object>`, `<embed>`, `<meta>`, `<link>`, `<base>`, and inline event attributes, escaping any leftover `<`. |
| **Vault paths (`targetFolder`, `image`, imports)** | **T**ampering / **E**oP | `isSafeVaultRelativePath` and `assertVaultRelativePath` reject `../`, absolute paths, drive colons, backslashes, and NUL bytes across concepts, occlusion blocks, and all importers. |
| **`.ir/concepts.json` & `.ir/sm20-matrix.json`** | **T**ampering | `FORBIDDEN_IDS` and `SAFE_LEDGER_ID_RE` reject `__proto__` / `constructor`; `restoreSm20Matrix` clamps `sinc` to `[0.5, 20]` and retrievability arrays to finite bounds. |
| **Subset search & replace (`main.ts`)** | **T**ampering | Writes through `saveBody(app, file, afterText)` so YAML frontmatter cannot be corrupted and `$&` / `$$` replacement tokens stay literal. |
| **Multi-device `.ir/log/*.jsonl` & checkpoints** | **R**epudiation / **T**ampering | Append-only per-device shards with monotonic Lamport clocks, plus `coveredEventDigests` checks so recreated notes never inherit a deleted note's archived history. |
| **Remote images & npm supply chain** | **I**nfo disclosure | `htmlToMarkdown` and `stripRemoteMarkdownImages` reduce remote `http(s):` / `data:` images to plain alt text; `scripts/check-zero-network.mjs` fails the build on any network API or unapproved URL in `main.js`. |
| **Oversized XML, polygons, sidecars & simulation** | **D**enial of service | Iterative XML parser capped at depth `64` / `50,000` nodes (`32 MB`); sidecars capped at `8-16 MB`; references at `2,048` chars; occlusion at `200` shapes x `500` vertices; 3-year simulator chunked in `~12 ms` async slices with close cancellation. |
| **Corrupt FSRS card fields** | **D**enial of service | `sanitizeCard()` validates enums, dates, and counters at every read boundary, degrading irreparable states to a clean `New` card instead of throwing during review. |
| **Browser capture (`.ir/inbox`, `obsidian://ir-capture`)** | **S** / **T** / **I** / **D** | URI clips require `promptConfirm` (showing item count + source URL) and cap at `32 KB`; `.ir/inbox` enforces strict `cap_*.json` filenames, `4 MB` / `50`-file batch caps, prototype-key blocks, and full HTML + remote-image scrubbing. |
| **Diagnostics & clipboard bug report** | **I**nfo disclosure | Ring buffer stays in memory only (`500` entries max), stores paths/IDs without note bodies, scrubs `Bearer` / `gh*_*` / `sk-*` / query secrets via `redactSecrets`, and opens GitHub with `noopener,noreferrer`. |

---

## 5. Trusted computing base summary

> [!TIP]
> **Small enforcement surface**
> Network isolation (`check-zero-network.mjs`, image-beacon strippers, `redactSecrets`, and stream consent) totals roughly **170 lines of code**, completely independent of the ~30K-line scheduler and UI codebase. Path confinement and markup scrubbing add another ~350 lines in pure, unit-tested helpers (`source-paths.ts`, `html-to-markdown.ts`, `inbox-capture.ts`, `model.ts`).

---

## 6. Accepted platform trade-offs

| Constraint | Trade-off |
| :--- | :--- |
| **Unsandboxed Obsidian plugins** | Community plugins share one Electron renderer process. Our guards keep *this* plugin and imported decks from escalating, but cannot sandbox other plugins you install. |
| **User-authored raw HTML in notes** | Obsidian's own Markdown renderer allows HTML and remote images that you type into your own notes; sanitization is applied to external imports and web captures entering the vault. |
| **Cloud sync folder write access** | Device IDs on `.ir/log/<device>.jsonl` provide conflict ordering and session history rather than cryptographic signatures, since anyone with write access to your synced vault folder could already edit `.obsidian/plugins/` directly. |
