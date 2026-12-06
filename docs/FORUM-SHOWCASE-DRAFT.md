# Incremental Reading for Obsidian: read in parallel, keep what matters, review without backlog burnout

[![Release](https://img.shields.io/github/v/release/RecursiveFunctions/obsidian-incremental-reading?label=release)](https://github.com/RecursiveFunctions/obsidian-incremental-reading/releases/latest)
[![Obsidian 1.7.2+](https://img.shields.io/badge/Obsidian-1.7.2%2B-7c3aed)](https://obsidian.md)
[![Zero network calls](https://img.shields.io/badge/network-zero%20requests-16a34a)](../SECURITY.md)

Most of us have a graveyard of half-read articles, papers, PDFs, and lecture tabs we meant to finish. Reading speed is rarely the bottleneck. What actually goes wrong is reading ten things at once, losing track of where you stopped, and forgetting the best parts a month later.

**Incremental Reading for Obsidian** brings Piotr Wozniak's SuperMemo workflow directly into your vault so you can read in short passes, pull out passages worth keeping, turn key facts into flashcards, and stay on top of a huge reading list without leaving Obsidian.

---

## How a daily session feels

```mermaid
flowchart LR
    A[Mark a note, PDF, book, or video<br/>Alt+T] --> B[Read in Review<br/>Alt+R remembers your scroll spot]
    B -->|Alt+X| C[Extract key passages<br/>Stays linked to source]
    C -->|Alt+Z / Alt+O| D[Cloze, quiz, or image mask<br/>Scheduled by SM-20 or FSRS-6]
```

1. Mark any Markdown note, PDF, EPUB, audio/video file, or batch of research tabs (via the companion **IR Capture** browser extension) as a topic with a `0-100` priority.
2. Press `Alt+R` (or tap the floating brain button on mobile) to start reviewing; reading cards open right where you left off.
3. Highlight a paragraph and press `Alt+X` to extract it, or `Alt+Z` to turn a phrase into a fill-in-the-blank card.
4. Press `Space` whenever your attention dips and you want to switch topics. The scheduler spaces the rest out automatically.

---

## Highlights

| Area | What is included |
| :--- | :--- |
| **Vault-native files** | Your notes stay in their normal folders. Source highlights paint dynamically without cluttering your Markdown files, while scheduling history lives under `.ir/`. |
| **Rich formats & cards** | Markdown, text-layer PDFs, EPUB/HTML books, timestamped video/audio clips, fill-in-the-blank clozes, typed spelling checks, multiple-choice and ordering quizzes, and rectangle/polygon image masks (including single-card click-to-reveal). |
| **Overload protection** | Priority cutoffs protect your top material on busy days, **Mercy** (`Alt+M`) spreads overdue piles across free future days without penalizing card intervals, and a **3-year simulator** in Stats forecasts your workload. |
| **SuperMemo 20 & FSRS-6** | Ships with both SuperMemo 20's multi-model scheduler and FSRS-6 (with a local optimizer), `1-4` or `0-5` grading, same-day Final Drill, and **Go neural** (`Alt+N`) link/tag graph walks. |
| **Built for phones too** | One-row thumb docks, swipe grading with a one-tap **Undo** pill, a touch priority slider that does not pop up the keyboard, and bottom sheets that lift cleanly above the portrait keyboard. |
| **Verifiably offline** | Zero network calls in `main.js` (enforced by CI on every release). Optional bug reports copy to your clipboard for you to inspect before pasting on GitHub. |

---

## Current limitations

> [!WARNING]
> **Alpha notes**
> - Still in active alpha (install via BRAT); keep regular vault backups.
> - Text extracts from PDFs require selectable text. Scanned image-only PDFs need OCR first, though image-region crops (`Alt+Shift+I`) work on any PDF page.
> - To make a cloze card from a PDF passage, extract the passage first (`Alt+X`) and then cloze the extract (`Alt+Z`).

---

## Links

| Resource | URL |
| :--- | :--- |
| **Repository & BRAT setup** | `https://github.com/RecursiveFunctions/obsidian-incremental-reading` |
| **Companion browser clipper** | `https://github.com/RecursiveFunctions/obsidian-ir-capture` |
| **Feedback & bug reports** | `https://github.com/RecursiveFunctions/obsidian-incremental-reading/issues` |
