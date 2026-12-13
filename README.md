# Incremental Reading for Obsidian

[![Build](https://github.com/RecursiveFunctions/obsidian-incremental-reading/actions/workflows/build.yml/badge.svg)](https://github.com/RecursiveFunctions/obsidian-incremental-reading/actions/workflows/build.yml)
[![Release](https://img.shields.io/github/v/release/RecursiveFunctions/obsidian-incremental-reading?label=release)](https://github.com/RecursiveFunctions/obsidian-incremental-reading/releases/latest)
[![Obsidian 1.7.2+](https://img.shields.io/badge/Obsidian-1.7.2%2B-7c3aed)](https://obsidian.md)
[![Zero network calls](https://img.shields.io/badge/network-zero%20requests-16a34a)](SECURITY.md)
[![License: MIT](https://img.shields.io/github/license/RecursiveFunctions/obsidian-incremental-reading)](LICENSE)

Incremental reading (originally from Piotr Wozniak's [SuperMemo](https://supermemo.guru)) lets you keep dozens of articles, books, PDFs, and lectures going at once without losing your place or drowning in open tabs. Instead of forcing yourself to finish a 40-page paper in one sitting, you read until your attention drops, pull out the paragraphs worth keeping, turn the sharpest facts into flashcards, and let the scheduler bring everything back when you are ready for it.

> [!WARNING]
> **Alpha status**
> Personally I use this in my own vault, though you may want to keep backups in case an update changes something unexpected. Install via [BRAT](#installation) rather than cloning `main` directly, since BRAT installs from published GitHub Release assets.

---

## How the reading loop works

Everything in your queue moves through three stages as you turn raw reading material into memory:

```mermaid
flowchart LR
    A[Add a source<br/>Notes, PDFs, EPUBs, media, web clips] --> B[Topic<br/>Read in short passes]
    B -->|Alt+X: pull out a passage| C[Extract<br/>Re-read focused excerpt]
    B -->|Alt+Z: hide a phrase| D[Flashcard item<br/>Cloze, quiz, or image mask]
    C -->|Alt+Z or quiz| D
    B -.->|Comes back later| B
    C -.->|Comes back later| C
    D -->|Graded recall| E[Long-term memory<br/>SM-20 & FSRS-6]
```

> [!TIP]
> **60-second quickstart**
> 1. Open any note or PDF and press `Alt+T` (**Mark current note as IR topic**).
> 2. Press `Alt+R` (or tap the floating brain button on mobile) to start today's review pass.
> 3. Highlight an interesting paragraph and press `Alt+X` to extract it, or `Alt+Z` to turn a phrase into a fill-in-the-blank card.
> 4. Press `Space` whenever you want to move on. Your scroll spot is saved automatically for next time.

Your notes stay where they already live in your vault. Highlights paint directly over your notes and PDFs without rewriting the source files, and every extract or flashcard remembers which source it came from. When a selection comes from a generated block (Dataview, math, embeds, or transclusions) or an unreadable surface (canvas, cross-origin iframe, or scanned PDF), the plugin saves a reviewable snapshot or opens a one-step recovery form instead of failing.

---

## What you can read and study

| Material | Formats | How you use it |
| :--- | :--- | :--- |
| **Notes & web clips** | Markdown notes, generated blocks (Dataview, math, embeds), pasted text, companion **IR Capture** browser clips | Read in place, pick up at your last scroll spot, highlight passages to extract or cloze (with automatic snapshot fallback when a block has no direct source span), and trim finished sections. |
| **Books & papers** | Text-layer PDFs, EPUBs, HTML files, SuperMemo imports (`.xml`, `.txt`, SM18/SM20) | Select text or drag region crops directly on PDF pages (both paint highlights in the source PDF), or import books split cleanly into chapters. |
| **Video & audio** | `mp4`, `webm`, `mp3`, `m4a`, `ogg`, `wav`, approved stream notes, or YouTube links (note `ir-media:` frontmatter, or the **Import YouTube topic from clipboard** command) | Resume playback where you stopped, mark start and end points on the timeline, and save timestamped clips. |
| **Cloze & spelling cards** | `{{c1::answer::hint}}` and `{{c1:=typed answer}}` | Standard fill-in-the-blank recall with optional hints, or typed answers that highlight missed letters. |
| **Quizzes & image masks** | Multiple choice, step ordering, rectangle & polygon image masks (`Alt+O`) | Test procedures and diagrams in hide-all, hide-one, or single-card click-to-reveal mode. |

> [!NOTE]
> Text extracts from PDFs require selectable text in the PDF, and PDF region crops paint highlights directly in the source PDF. For scanned image-only PDFs, you can drag image crops with `Alt+Shift+I` (or turn a crop straight into an image mask card with `Alt+Shift+O`), or paste text into the one-step snapshot recovery form.

---

## Staying ahead of backlog burnout

Most flashcard apps break down once you add more material than you can finish in a week. Incremental reading assumes your reading list will always outgrow your free time, so every topic, extract, and card has a **priority from 0 (top of the queue) to 100 (lowest)**.

```mermaid
pie title Typical daily review mix (adjustable in Settings)
    "Flashcard items (active recall)" : 75
    "Reading topics & extracts" : 25
```

| Tool | When to reach for it | What it does |
| :--- | :--- | :--- |
| **SuperMemo 20 & FSRS-6** | Everyday card scheduling | New vaults default to SuperMemo 20 (which blends five memory models and adapts to your recall accuracy). You can switch between SM-20 and FSRS-6 at any time in Settings without converting cards. |
| **4-button or 0-5 grading** | Grading flashcards | Choose between `Again / Hard / Good / Easy` (`1-4`) or SuperMemo's `0-5` scale in Settings. |
| **Daily cap & priority cutoff** | Busy weeks | Protects your highest-priority cards first and pushes low-priority reading out of the way when your queue runs over your daily cap. |
| **Later today / Postpone** | Skipping one card without penalizing it | Defers a reading card for a few hours (`L`) or shifts an item forward by `1` to `30` days without counting as a failed review. |
| **Mercy (`Alt+M`)** | Returning from a break or vacation | Previews and spreads an overdue pile across upcoming days that have free room, with one-click undo. |
| **Go neural (`Alt+N`)** | Studying one subject deeply | Walks outward from your current note along wikilinks, tags, and child extracts instead of jumping between unrelated topics. |
| **Workload simulator** | Planning ahead | Forecasts your daily reviews, backlog, and recall up to 3 years out inside **Stats** (`Alt+S`). |

---

## Essential shortcuts

| Shortcut | Where | Action |
| :--- | :--- | :--- |
| `Alt+T` | Open note or PDF | Mark the current file as a reading topic |
| `Alt+R` | Anywhere | Start today's review session |
| `Alt+N` | Active IR note or review | Start a linked **Go neural** pass from the current topic |
| `Alt+X` | Note, PDF, media, or review | Extract the selected passage, PDF text, or media clip (`Ctrl`-select joins multiple spans) |
| `Alt+Shift+X` | Note, PDF, or review | Extract straight into a standalone note |
| `Alt+Z` | Note or review | Turn the selected phrase into a cloze flashcard |
| `Alt+O` | Image or note with image | Open the rectangle and polygon image mask editor |
| `Alt+P` | Active IR note | Set priority (`0` = most important, `100` = least) |
| `Alt+I` / `Alt+S` / `Alt+H` | Anywhere | Open **Collection** (`Alt+I`), **Stats** (`Alt+S`), or **Help** (`Alt+H`) |
| `Alt+M` | Anywhere | Open **Mercy** to spread overdue work across upcoming days |
| `Space` | Inside review | Advance reading, reveal an answer, or confirm the highlighted grade |
| `1-4` or `0-5` | Inside review (revealed) | Grade the card (`1-9` toggle quiz options or click-to-reveal masks before reveal) |
| `[` / `L` / `D` / `I` | Inside review | Previous card (`[`), Later today (`L`), Dismiss (`D`), or Element Info (`I`) |

> [!NOTE]
> Every `Alt+...` command can be customized under **Settings -> Hotkeys** (along with extra commands for bulk folder imports, priority extracts, reading chops, Anki TSV export, and SuperMemo exchange). Single-key review shortcuts only listen while the review tab has focus.

---

## On phones and tablets

The mobile layout is built around one-handed thumb use rather than shrunk desktop menus:

| Area | How it works on mobile |
| :--- | :--- |
| **Single-row thumb bars** | Reading actions (`Extract / Cloze / Next / ...`) and 4-button grading (`Again / Hard / Good / Easy / ...`) each fit on one bottom row, or you can swipe left and right on the card. |
| **Instant Undo pill** | Grading, swiping, postponing, or dismissing shows a one-tap **Undo** button at the bottom of the card for a few seconds in case your thumb slipped. |
| **Slider priority sheet** | Tap the `#rank · Pxx` chip in the top bar to drag a `0-100%` priority slider or tap a preset chip (`Top 5%` to `80%`) without popping up the keyboard. |
| **Keyboard-friendly portrait layout** | When the on-screen keyboard opens, inactive dock rows tuck away and bottom sheets lift above the keyboard so buttons stay visible. The floating brain button hides while you type unless text is highlighted. |
| **Clean selection & PDF behavior** | Highlighting text in a note or PDF shows a single bottom `Extract / Cloze` bar, and reviewing a PDF extract stays focused on the extract text instead of switching away to the PDF tab. |
| **Touch Collection** | Use checkboxes for bulk edits, grouped bottom sheets for row actions and quick `+1d` to `+30d` postpones, and a two-tap **Move / Reparent** mode to reorganize your tree without drag-and-drop. |

---

## Privacy and bug reporting

> [!IMPORTANT]
> **Verifiably offline (`zero network requests`)**
> The compiled `main.js` file contains zero `fetch`, `XMLHttpRequest`, `WebSocket`, `requestUrl`, or `sendBeacon` calls. Every build and CI run scans `main.js` with [`scripts/check-zero-network.mjs`](scripts/check-zero-network.mjs) and fails if any network API or unapproved URL ever appears. The one exception: external media you explicitly load on a card (direct streams or youtube embeds) is fetched by the browser itself — the plugin code still makes no network requests. You can verify your installed copy yourself with the commands in [`SECURITY.md`](SECURITY.md).

| Feature | Kept locally | Sent over the network |
| :--- | :--- | :--- |
| **Notes, schedules & review log** | Stored in your vault (notes + `.ir/` folder). Syncs only through whatever vault sync you use. | Nothing. |
| **Error ring & opt-in Debug logging** | Session errors (and extra activity only when you turn on **Debug logging** in Settings, off by default) stay in temporary memory and clear when Obsidian closes. Never written to disk. | Nothing. |
| **Report a bug button** | Opens this repo's GitHub bug report form in your browser with plugin and Obsidian versions, platform, a privacy-safe trail of recent IR actions and errors (even with Debug logging off, with third-party console errors separated and filenames, vault paths, vault names, URLs, and note text stripped), and non-default settings pre-filled, plus a full backup copy on your clipboard. | Nothing is submitted automatically. You can review, edit, or expand every box before clicking Create on GitHub. |
| **Browser clips & book imports** | Clips from the companion **IR Capture** extension and EPUB, HTML, or SuperMemo imports strip scripts and remote tracking images locally before touching your vault. | Nothing. |
| **External video/audio streams & youtube embeds** | Nothing loads until you click to load the stream on that card; playback happens in the browser player. | The browser contacts the stream/youtube host after your approval. The plugin itself sends nothing. |

---

## Installation

### Install with BRAT

1. Install [BRAT](https://github.com/TfTHacker/obsidian42-brat) from Obsidian's Community Plugins browser and enable it.
2. Go to **Settings -> BRAT -> Add Beta plugin** and enter `RecursiveFunctions/obsidian-incremental-reading`.
3. Click **Add Plugin**, then enable **Incremental Reading** under **Settings -> Community plugins**.

Requires Obsidian 1.7.2 or newer (desktop and mobile).

### Manual install

Download `main.js`, `manifest.json`, and `styles.css` from the [latest release](https://github.com/RecursiveFunctions/obsidian-incremental-reading/releases/latest), place them inside `<vault>/.obsidian/plugins/incremental-reading/`, reload Obsidian, and enable the plugin.

<details>
<summary><strong>Development & architecture docs</strong></summary>

Requires Node.js 20+.

```bash
git clone https://github.com/RecursiveFunctions/obsidian-incremental-reading.git
cd obsidian-incremental-reading
npm ci
npm run dev       # watch build
npm run test:ci   # unit tests + Chromium/WebKit layout & contrast checks + production build + zero-network gate
```

To test in a local vault, symlink this folder to `<vault>/.obsidian/plugins/incremental-reading`. Open an issue before starting a large feature PR so we can agree on how it fits the SuperMemo model early.

Project docs:
- [`CHANGELOG.md`](CHANGELOG.md) - Version history
- [`SECURITY.md`](SECURITY.md) - Zero-network verification and reproducible builds
- [`docs/DESIGN.md`](docs/DESIGN.md) - Data model and scheduling design
- [`docs/UI-COMMITMENTS.md`](docs/UI-COMMITMENTS.md) - Interface design rules
- [`docs/RELEASE.md`](docs/RELEASE.md) - Release runbook

</details>

---

## Acknowledgments & license

Thanks to [Piotr Wozniak](https://supermemo.guru) for inventing incremental reading, Jarrett Ye and the [open-spaced-repetition](https://github.com/open-spaced-repetition) team for FSRS, and the Obsidian plugin community.

Released under the [MIT License](LICENSE).
