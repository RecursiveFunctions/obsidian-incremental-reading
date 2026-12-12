# Release runbook (BRAT & GitHub Releases)

How commits on `main` turn into updates that [BRAT](https://github.com/TfTHacker/obsidian42-brat) users can install. Full agent ground rules live in [`AGENTS.md`](../AGENTS.md).

---

## Release pipeline

```mermaid
flowchart LR
    A[Small commits on main<br/>No version bump] --> B[Check CHANGELOG.md<br/>Plain English, <= 2,000 chars]
    B --> C[Run npm run ship:patch / minor / major<br/>Runs test:ci, bumps files, tags & pushes]
    C --> D[GitHub Actions Release workflow<br/>Builds main.js & publishes Release]
    D --> E[Verify 3 BRAT assets<br/>main.js, manifest.json, styles.css]
```

| Step | When to do it | Version files (`package.json`, `manifest.json`, `versions.json`) | BRAT users |
| :--- | :--- | :--- | :--- |
| **Commit & push** | Every self-contained fix, feature slice, test, or doc update | Leave untouched | No update yet |
| **Ship (`npm run ship:*`)** | When a feature milestone or fix batch is ready for users | Updated automatically by `version-bump.mjs` | Receive new GitHub Release |

---

## Shipping a release

> [!IMPORTANT]
> **Changelog gate (`<= 2,000` characters)**
> Write `CHANGELOG.md` entries in casual, plain user-facing English (no internal function names or hex offsets) and keep the top section body at or under **2,000 characters** so the Discord release webhook posts the full notes without cutting them off. Both `test/zero-network-gate.test.ts` and `version-bump.mjs` enforce this automatically.

1. Confirm `git status -sb` is clean on `main` and `## [Unreleased]` in `CHANGELOG.md` summarizes the user-facing changes.
   - If external media behavior changed, verify `SECURITY.md`, `docs/SECURITY-THREAT-MODEL.md`, and the exact allowlist in `scripts/check-zero-network.mjs` agree. No external iframe or stream may exist before explicit per-card consent.
   - If diagnostics changed, verify reports contain useful action order with Debug logging off and contain no note text, filenames, vault paths/names, URLs, custom folder/deck/separator values, clipboard content, or media IDs.
   - If extraction or PDF overlays changed, run the overlap, PDF renderer, popout cleanup, and mobile layout suites; confirm source Markdown and PDF bytes remain unchanged.
2. Run the matching ship script:
   ```bash
   npm run ship:patch   # bug fixes & polish
   npm run ship:minor   # new user-facing features
   npm run ship:major   # breaking changes
   ```
   This runs `npm run test:ci`, promotes `## [Unreleased]` in `CHANGELOG.md` to `## [X.Y.Z]`, syncs `manifest.json` and `versions.json`, commits, creates an unprefixed semver tag (such as `0.18.0`), and pushes `main` + the tag to `origin`.
3. Watch the tag-triggered **Release** workflow to completion:
   ```bash
   REL_ID="$(gh run list --workflow release.yml --limit 1 --json databaseId --jq '.[0].databaseId')"
   gh run watch "$REL_ID" --exit-status
   ```
4. Verify all three required BRAT assets are attached to the published GitHub Release:
   ```bash
   gh release view "$(node -p 'require("./manifest.json").version')" --json assets --jq '.assets[].name' | sort
   ```
   Expected output:
   ```text
   main.js
   manifest.json
   styles.css
   ```

---

## Version naming rules

| Channel | Format | Example | Who gets it |
| :--- | :--- | :--- | :--- |
| **Stable** | `X.Y.Z` (no `v` prefix) | `0.18.0` | Everyone tracking Latest in BRAT |
| **Feature preview** | `<next-stable>-feat.<slug>.<n>` | `0.18.1-feat.pdf-embed.1` | Testers who freeze to that exact tag in BRAT |

> [!WARNING]
> **Tag pitfalls to avoid**
> - Never add a `v` prefix (`v0.18.0` breaks Obsidian's manifest/tag match; `.npmrc` keeps tags unprefixed).
> - Never flatten a `-feat.*` tag into a plain `X.Y.Z` tag just to work around CI.
> - Never commit `main.js` to git; GitHub Actions builds and attaches it from clean source on tag push.

---

## Troubleshooting & one-off repair

| Symptom in BRAT | Cause | Fix |
| :--- | :--- | :--- |
| **"Not a valid Obsidian plugin"** | Release is missing `main.js` or `manifest.json`, or is still a draft. | Check `gh release view <TAG> --json isDraft,assets` and re-run or repair below. |
| **No update offered** | Tag was pushed without a published GitHub Release, or `main` / `manifest.json` version was bumped without tagging. | Run `npm run ship:*` (or repair the missing Release below). |
| **GitHub API rate limit** | Unauthenticated GitHub API limit hit on shared networks. | Add a personal access token (`public_repo` scope) in BRAT settings. |

<details>
<summary><strong>Manual repair if the Release workflow failed on an already-pushed tag</strong></summary>

```bash
git fetch origin
git checkout <TAG>
npm ci && npm run test:ci
gh release create <TAG> --title "<TAG>" --generate-notes main.js manifest.json styles.css
git checkout main
```

</details>
