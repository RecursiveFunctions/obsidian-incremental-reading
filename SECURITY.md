# Security and privacy

[![Zero network calls](https://img.shields.io/badge/network-zero%20requests-16a34a)](#verification)
[![Runtime dependencies](https://img.shields.io/badge/runtime%20deps-1%20(ts--fsrs)-2563eb)](#dependencies)
[![Reproducible build](https://img.shields.io/badge/build-reproducible-7c3aed)](#verification)

> [!IMPORTANT]
> **Zero network calls**
> `npm run build` ends with [`scripts/check-zero-network.mjs`](scripts/check-zero-network.mjs) to enforce this claim. It scans the shipped `main.js` for all ten browser/worker network APIs (`fetch(`, `XMLHttpRequest`, `WebSocket`, `requestUrl`, `sendBeacon`, `EventSource`, `new Image(`, `importScripts(`, `RTCPeerConnection`, `RTCDataChannel`) and any raw `http://` or `https://` URL literal the plugin did not earn an exception for. It also scans transitive dependencies. The build fails if this script finds a violation. The allowlisted exceptions are the report‑a‑bug URL (routes through your browser, only on click) and the youtube embed/watch hosts used to build the player for external media topics you explicitly load on a card — the browser fetches those; plugin code still makes no network calls.

---

## Data flow and trust boundaries

```mermaid
flowchart LR
    subgraph LocalInputs["Untrusted or external inputs"]
        Clips["Browser clips & imports<br/>.ir/inbox, EPUB, HTML, SuperMemo"]
        Vault["Your Obsidian vault<br/>Notes, PDFs, media, .ir/"]
    end

    subgraph Plugin["Incremental Reading plugin (offline)"]
        San["Local sanitizers<br/>Strip scripts, raw HTML & remote image beacons"]
        Engine["Schedulers & views<br/>Zero network APIs in main.js"]
        Diag["Session diagnostic ring<br/>In-memory only, coarse actions & errors, paths/tokens redacted"]
    end

    subgraph UserControlled["Only when you choose"]
        Clip["Clipboard + browser tab<br/>Report a bug button"]
    end

    Clips --> San --> Engine
    Vault <--> Engine
    Engine --> Diag
    Diag -.->|Click Report a bug| Clip
```

| Surface | What happens locally | Network traffic from plugin |
| :--- | :--- | :--- |
| **Vault notes & `.ir/` schedules** | Read and written inside your vault folder. Path checks reject `../` or absolute paths outside the vault. | None. |
| **Imports, clipboard, snapshots & browser clips** | EPUB, HTML, SuperMemo, clipboard imports, snapshot extracts/recovery, mobile quick captures, `.ir/inbox/cap_*.json` files, and `obsidian://ir-capture` links (behind a confirmation prompt) strip `<script>`, `<iframe>`, raw HTML, and remote tracking images locally. | None. |
| **External media links** | Notes pointing to remote video/audio streams, including YouTube embeds built from a validated stored video ID, stay idle until you explicitly approve that card. | None from `main.js`; the browser loads the approved stream or embed itself. |
| **Action & error ring + Debug logging** | Coarse plugin actions and session errors (plus verbose traces when **Debug logging** is enabled in Settings, off by default) sit in a 500-entry memory buffer and clear when Obsidian closes. Never written to disk. | None. |
| **Report a bug button** | Opens the GitHub new-issue form in your browser with versions, platform, sanitized non-default settings, and recent plugin actions/errors (no note text, selections, filenames, vault paths, vault name, URLs, or tokens; third-party console chatter separated) pre-filled into the form boxes, and copies the full report to your clipboard. | User reviews, edits, and decides whether to submit. |

---

## Verification

| Check | Command | Expected output |
| :--- | :--- | :--- |
| **No network APIs in your installed copy** | `grep -cE 'fetch\(|XMLHttpRequest|WebSocket|requestUrl|sendBeacon|EventSource|new Image\(|importScripts\(|RTCPeerConnection|RTCDataChannel' .obsidian/plugins/incremental-reading/main.js` | `0` |
| **No unallowlisted `http://` or `https://` URLs** | `node scripts/check-zero-network.mjs .obsidian/plugins/incremental-reading/main.js` | `zero-network gate: clean (12 tokens checked, 0 hits in main.js)` |
| **Reproducible release bundle** | `git checkout <tag> && npm ci && npm run build && sha256sum main.js` | Matches the `main.js` asset attached to that GitHub Release (`esbuild` output is deterministic across Node 20+). |

---

## Dependencies

| Kind | Policy |
| :--- | :--- |
| **Runtime (`dependencies`)** | Exactly one package: [`ts-fsrs`](https://github.com/open-spaced-repetition/ts-fsrs), pinned to an exact version with a committed `package-lock.json`. |
| **Build & test (`devDependencies`)** | Bundler, TypeScript, Playwright, and the `fsrs-rs` test oracle run in development/CI only. |

---

## Scope limits and reporting

> [!NOTE]
> **What this plugin cannot control**
> Because Obsidian runs all enabled community plugins in the same Electron process, this plugin cannot isolate your vault from other plugins you install. For the full engineering threat model (STRIDE table and input bounds), see [`docs/SECURITY-THREAT-MODEL.md`](docs/SECURITY-THREAT-MODEL.md).

Use GitHub's **Report a vulnerability** button under this repository's **Security** tab for private disclosures, or open a regular issue for non-sensitive bugs. 
