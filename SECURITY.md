# Security and privacy

[![Zero network calls](https://img.shields.io/badge/network-zero%20requests-16a34a)](#verify-it-yourself)
[![Runtime dependencies](https://img.shields.io/badge/runtime%20deps-1%20(ts--fsrs)-2563eb)](#dependencies)
[![Reproducible build](https://img.shields.io/badge/build-reproducible-7c3aed)](#verify-it-yourself)

Obsidian plugins are not sandboxed. Every plugin runs inside Electron with full access to your files and network, and a reading plugin sees your whole vault. Rather than asking you to trust a privacy policy, this plugin is built so you can verify the shipped `main.js` file yourself in five seconds.

> [!IMPORTANT]
> **Zero network code in `main.js`**
> Every local build and CI run scans the compiled `main.js` bundle with [`scripts/check-zero-network.mjs`](scripts/check-zero-network.mjs). If `fetch`, `XMLHttpRequest`, `WebSocket`, `requestUrl`, `sendBeacon`, `EventSource`, `RTCPeerConnection`, or any unapproved `http://` / `https://` URL appears in the bundle, the build fails before a release can be created.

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
        Diag["Session diagnostic ring<br/>In-memory only, paths/IDs only, tokens redacted"]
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
| **Vault notes & `.ir/` schedules** | Read and written inside your vault folder only. Path checks reject `../` or absolute paths outside the vault. | None. |
| **Imports & browser clips** | EPUB, HTML, SuperMemo, `.ir/inbox/` files, and `obsidian://ir-capture` links (behind a confirmation prompt) strip `<script>`, `<iframe>`, raw HTML, and remote tracking images locally. | None. |
| **External media links** | Notes pointing to remote video/audio streams stay idle until you explicitly click approve on that card. | None from `main.js`. |
| **Error ring & Debug logging** | Session errors (and extra activity when **Debug logging** is enabled in Settings, off by default) sit in a 500-entry memory buffer and clear when Obsidian closes. Never written to disk. | None. |
| **Report a bug button** | Copies versions, settings, and sanitized activity (no note text, tokens scrubbed) to your clipboard and opens the GitHub new-issue form in your browser. | None. Nothing reaches GitHub unless you paste and submit it yourself. |

---

## Verify it yourself

| Check | Command | Expected output |
| :--- | :--- | :--- |
| **No network APIs in your installed copy** | `grep -cE 'fetch\(|XMLHttpRequest|WebSocket|requestUrl|sendBeacon|EventSource' .obsidian/plugins/incremental-reading/main.js` | `0` |
| **Reproducible release bundle** | `git checkout <tag> && npm ci && npm run build && sha256sum main.js` | Matches the `main.js` asset attached to that GitHub Release (`esbuild` output is deterministic across Node 20+). |

---

## Dependencies

| Kind | Policy |
| :--- | :--- |
| **Runtime (`dependencies`)** | Exactly one package: [`ts-fsrs`](https://github.com/open-spaced-repetition/ts-fsrs), pinned to an exact version with a committed `package-lock.json`. |
| **Build & test (`devDependencies`)** | Bundler, TypeScript, Playwright, and the `fsrs-rs` test oracle run in development/CI only and are never shipped. Because the zero-network gate scans the compiled `main.js` output after bundling, transitive packages cannot sneak network calls into a release. |

---

## Scope limits and reporting

> [!NOTE]
> **What this plugin cannot control**
> Because Obsidian runs all enabled community plugins in the same Electron process, this plugin cannot isolate your vault from other plugins you install, and Obsidian's own Markdown viewer may still load remote images that you put in your own notes. For the full engineering threat model (STRIDE table and input bounds), see [`docs/SECURITY-THREAT-MODEL.md`](docs/SECURITY-THREAT-MODEL.md).

Use GitHub's **Report a vulnerability** button under this repository's **Security** tab for private disclosures, or open a regular issue for non-sensitive bugs. Any report showing the `grep` or `sha256sum` checks above failing on a published release is treated as top priority.
