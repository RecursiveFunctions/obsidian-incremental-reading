import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { newDeviceId, newElementId, newEventId } from "../src/ir/ids";
import { IrLedger } from "../src/ir/ledger";
import type { IrElement } from "../src/ir/model";
import {
  ObsidianVaultFs,
  type ObsidianDataAdapter,
} from "../src/ir/obsidian-vault-fs";
import * as mediaMod from "../src/ir/media";
import {
  buildMediaExtractEvent,
  buildMediaTopicEvent,
  findLiveMediaTopicByUrl,
  hasMediaDescriptorKeys,
  resolveMediaDescriptorPriority,
  validateMediaDescriptorFrontmatter,
} from "../src/ir/media";
import * as youtubeMod from "../src/ir/youtube";
import {
  buildYouTubeEmbedUrl,
  canonicalYouTubeWatchUrl,
  findYouTubeVideoIdInText,
  isYouTubeHostRef,
  parseYouTubeVideoId,
  removeYouTubeEmbedLines,
} from "../src/ir/youtube";
import { mountPlacementPriorityInput } from "../src/priority-prompt";
import { FakeApp } from "./fake-obsidian";
import {
  YouTubePlayerClient,
  buildYouTubeCommand,
} from "../src/ir/youtube-player";

const NOW = 1_760_000_000_000;
const DEV = newDeviceId();
// Verified playable via a direct nocookie embed from Obsidian's app://
// origin (server playability OK). Several well-known meme IDs are
// UNPLAYABLE direct and would poison live tests, so do not swap this
// for a famous ID without re-checking embed playability first.
const ID = "ZXsQAXx_ao0";

test("parseYouTubeVideoId accepts every documented URL form and rejects everything else", () => {
  assert.equal(parseYouTubeVideoId(`https://www.youtube.com/watch?v=${ID}`), ID);
  assert.equal(parseYouTubeVideoId(`https://youtube.com/watch?v=${ID}&t=42s`), ID);
  assert.equal(parseYouTubeVideoId(`https://m.youtube.com/watch?v=${ID}`), ID);
  assert.equal(parseYouTubeVideoId(`https://youtu.be/${ID}?t=9`), ID);
  assert.equal(parseYouTubeVideoId(`https://www.youtube.com/shorts/${ID}`), ID);
  assert.equal(parseYouTubeVideoId(`https://www.youtube.com/live/${ID}`), ID);
  assert.equal(parseYouTubeVideoId(`https://www.youtube.com/embed/${ID}`), ID);

  assert.equal(parseYouTubeVideoId("https://www.youtube.com/playlist?list=PL123"), null);
  assert.equal(parseYouTubeVideoId("https://www.youtube.com/watch?v=short"), null);
  assert.equal(parseYouTubeVideoId(`https://www.youtube.com/watch?v=${ID}x`), null);
  assert.equal(parseYouTubeVideoId("https://example.com/watch?v=" + ID), null);
  assert.equal(parseYouTubeVideoId("Lectures/talk.mp4"), null);
  assert.equal(parseYouTubeVideoId(""), null);
  assert.equal(parseYouTubeVideoId(`https://youtube.com@evil.example/watch?v=${ID}`), null);
});

test("findYouTubeVideoIdInText: bare URL and first parseable token in copied text", () => {
  assert.equal(findYouTubeVideoIdInText(`https://www.youtube.com/watch?v=${ID}`), ID);
  assert.equal(
    findYouTubeVideoIdInText(`watch this later https://m.youtube.com/watch?v=${ID}&list=PLx&t=3 ok`),
    ID,
  );
  assert.equal(findYouTubeVideoIdInText(`<https://youtu.be/${ID}>`), ID);
  assert.equal(findYouTubeVideoIdInText("no links here"), null);
  assert.equal(findYouTubeVideoIdInText("https://www.youtube.com/playlist?list=PL123"), null);
  assert.equal(findYouTubeVideoIdInText(""), null);
});

test("findLiveMediaTopicByUrl: matches only live topics with the exact canonical URL", () => {
  const url = canonicalYouTubeWatchUrl(ID);
  const mk = (over: Partial<IrElement> = {}): IrElement =>
    ({
      id: newElementId(),
      type: "topic",
      priority: 50,
      text: "t",
      created: NOW,
      updated: NOW,
      anchor: {
        sourcePath: "Videos/Talk.md",
        quote: { exact: "", prefix: "", suffix: "" },
        media: { mediaPathOrUrl: url, startSec: 0, resumeSec: 0 },
      },
      anchorState: "ok",
      schedule: { due: NOW, interval: 1, aFactor: 2 },
      ...over,
    }) as unknown as IrElement;
  const topic = mk();
  const clip = mk({ type: "extract" });
  const dismissed = mk({ dismissed: true });
  const other = mk({
    anchor: {
      sourcePath: "Videos/Other.md",
      quote: { exact: "", prefix: "", suffix: "" },
      media: { mediaPathOrUrl: canonicalYouTubeWatchUrl("aqz-KE-bpKQ"), startSec: 0, resumeSec: 0 },
    },
  });
  assert.equal(findLiveMediaTopicByUrl([topic], url)?.id, topic.id);
  assert.equal(findLiveMediaTopicByUrl([clip], url), null);
  assert.equal(findLiveMediaTopicByUrl([dismissed], url), null);
  assert.equal(findLiveMediaTopicByUrl([other], url), null);
  assert.equal(findLiveMediaTopicByUrl([other, topic], url)?.id, topic.id);
});

test("isYouTubeHostRef distinguishes youtube-hosted refs (even invalid ones) from other media", () => {
  assert.equal(isYouTubeHostRef(`https://www.youtube.com/watch?v=${ID}`), true);
  assert.equal(isYouTubeHostRef(`https://youtu.be/${ID}`), true);
  assert.equal(isYouTubeHostRef("https://www.youtube.com/playlist?list=PL123"), true);
  assert.equal(isYouTubeHostRef("https://example.com/movie.mp4"), false);
  assert.equal(isYouTubeHostRef("Lectures/talk.mp4"), false);
});

test("canonical watch and nocookie embed URLs are built from the validated ID only", () => {
  assert.equal(
    canonicalYouTubeWatchUrl(ID),
    `https://www.youtube.com/watch?v=${ID}`,
  );
  assert.equal(
    buildYouTubeEmbedUrl(ID),
    `https://www.youtube-nocookie.com/embed/${ID}?enablejsapi=1`,
  );
  assert.equal(
    buildYouTubeEmbedUrl(ID, { startSec: 83.6 }),
    `https://www.youtube-nocookie.com/embed/${ID}?enablejsapi=1&start=84`,
  );
  assert.equal(
    buildYouTubeEmbedUrl(ID, { startSec: 0 }),
    `https://www.youtube-nocookie.com/embed/${ID}?enablejsapi=1`,
  );
});

test("removeYouTubeEmbedLines drops embed/bare-url lines but keeps surrounding text", () => {
  const md = [
    "Before",
    `![](https://www.youtube.com/watch?v=${ID})`,
    `https://youtu.be/${ID}`,
    "After",
    `See [this](https://www.youtube.com/watch?v=${ID}) inline`,
  ].join("\n");
  const out = removeYouTubeEmbedLines(md);
  assert.ok(out.includes("Before"));
  assert.ok(out.includes("After"));
  assert.ok(out.includes("inline"));
  assert.ok(!out.includes(`![](https://www.youtube.com/watch?v=${ID})`));
  assert.ok(!out.split("\n").includes(`https://youtu.be/${ID}`));
});

test("validateMediaDescriptorFrontmatter: valid youtube descriptor canonicalizes and carries priority", () => {
  const v = validateMediaDescriptorFrontmatter({
    "ir-media": `https://youtu.be/${ID}?t=9`,
    "ir-priority": 33,
    "media-start": "1:30",
  });
  assert.equal(v.kind, "valid");
  if (v.kind === "valid") {
    assert.equal(v.media.mediaPathOrUrl, `https://www.youtube.com/watch?v=${ID}`);
    assert.equal(v.media.startSec, 90);
    assert.equal(v.priority, 33);
  }
});

test("validateMediaDescriptorFrontmatter: absent without any media key", () => {
  assert.equal(validateMediaDescriptorFrontmatter({}).kind, "absent");
  assert.equal(
    validateMediaDescriptorFrontmatter({ "ir-priority": 33 }).kind,
    "absent",
  );
});

test("validateMediaDescriptorFrontmatter: malformed descriptors are invalid, never silently text", () => {
  const cases: Array<[string, Record<string, unknown>]> = [
    ["list value", { "ir-media": [`https://youtu.be/${ID}`] }],
    ["conflicting aliases", { "ir-media": `https://youtu.be/${ID}`, media: "Lectures/talk.mp4" }],
    ["ir-type conflict", { "ir-type": "topic", "ir-media": `https://youtu.be/${ID}` }],
    ["string priority", { "ir-media": `https://youtu.be/${ID}`, "ir-priority": "33" }],
    ["playlist-only youtube URL", { "ir-media": "https://www.youtube.com/playlist?list=PL123" }],
    ["bad youtube id", { "ir-media": "https://www.youtube.com/watch?v=short" }],
    ["bad timestamp", { "ir-media": `https://youtu.be/${ID}`, "media-start": "soon" }],
    ["inverted timestamps", { "ir-media": `https://youtu.be/${ID}`, "media-start": "2:00", "media-stop": "1:00" }],
  ];
  for (const [name, fm] of cases) {
    assert.equal(validateMediaDescriptorFrontmatter(fm).kind, "invalid", name);
  }
  // Identical duplicate aliases are harmless and normalize to one ref.
  const dup = validateMediaDescriptorFrontmatter({
    "ir-media": `https://youtu.be/${ID}`,
    media: `https://youtu.be/${ID}`,
  });
  assert.equal(dup.kind, "valid");
});

test("validateMediaDescriptorFrontmatter: local descriptor notes keep working", () => {
  const v = validateMediaDescriptorFrontmatter({
    media: "Audio/episode1.mp3",
    "media-start": "1:30",
    "media-stop": "4:00",
  });
  assert.equal(v.kind, "valid");
  if (v.kind === "valid") {
    assert.deepEqual(v.media, {
      mediaPathOrUrl: "Audio/episode1.mp3",
      startSec: 90,
      stopSec: 240,
      resumeSec: 90,
    });
  }
});

test("hasMediaDescriptorKeys detects descriptor intent from any alias key", () => {
  assert.equal(hasMediaDescriptorKeys({ "ir-media": "x" }), true);
  assert.equal(hasMediaDescriptorKeys({ media: "x" }), true);
  assert.equal(hasMediaDescriptorKeys({ "ir-type": "topic" }), false);
  assert.equal(hasMediaDescriptorKeys(null), false);
});

test("resolveMediaDescriptorPriority: explicit > frontmatter > default, clamped", () => {
  assert.equal(resolveMediaDescriptorPriority(10, 33, 50), 10);
  assert.equal(resolveMediaDescriptorPriority(undefined, 33, 50), 33);
  assert.equal(resolveMediaDescriptorPriority(undefined, undefined, 50), 50);
  assert.equal(resolveMediaDescriptorPriority(undefined, 250, 50), 100);
});

test("media topic/extract labels use the descriptor note stem for youtube refs", () => {
  const url = canonicalYouTubeWatchUrl(ID);
  const topicEv = buildMediaTopicEvent({
    mediaPathOrUrl: url,
    notePath: "Videos/My Talk.md",
    elementId: newElementId(),
    eventId: newEventId(),
    device: DEV,
    lamport: 1,
    now: NOW,
    priority: 33,
    schedule: { due: NOW + 86_400_000, interval: 1, aFactor: 2 },
  });
  const topic = topicEv.payload.element as IrElement;
  assert.ok(topic.text.startsWith("My Talk ["), topic.text);

  const clipEv = buildMediaExtractEvent({
    sourcePath: "Videos/My Talk.md",
    mediaPathOrUrl: url,
    startSec: 10,
    stopSec: 20,
    parentId: topic.id,
    priority: 33,
    elementId: newElementId(),
    eventId: newEventId(),
    device: DEV,
    lamport: 2,
    now: NOW,
    schedule: { due: NOW + 86_400_000, interval: 1, aFactor: 2 },
  });
  const clip = clipEv.payload.element as IrElement;
  assert.ok(clip.text.startsWith("My Talk ["), clip.text);
});

// -- postMessage player client -------------------------------------------------

type MsgEvent = { origin: string; data: unknown; source: unknown };

class FakeTransport {
  origin = "https://www.youtube-nocookie.com";
  source = { name: "iframe-content-window" };
  sent: string[] = [];
  private handlers = new Set<(e: MsgEvent) => void>();

  post = (msg: string) => {
    this.sent.push(msg);
  };
  subscribe = (h: (e: MsgEvent) => void) => {
    this.handlers.add(h);
    return () => {
      this.handlers.delete(h);
    };
  };
  emit(data: unknown, over: Partial<MsgEvent> = {}) {
    const e: MsgEvent = { origin: this.origin, data, source: this.source, ...over };
    for (const h of [...this.handlers]) h(e);
  }
  get listenerCount() {
    return this.handlers.size;
  }
}

function makeClient(transport: FakeTransport, cbs: {
  onReady?: () => void;
  onError?: (code: unknown) => void;
  onInfo?: () => void;
} = {}) {
  const timers: Array<() => void> = [];
  const client = new YouTubePlayerClient({
    origin: transport.origin,
    isSource: (s) => s === transport.source,
    post: transport.post,
    subscribe: transport.subscribe,
    onReady: cbs.onReady,
    onError: cbs.onError,
    onInfo: cbs.onInfo,
    scheduleInterval: (fn) => {
      timers.push(fn);
      return timers.length as unknown as ReturnType<typeof setInterval>;
    },
    unscheduleInterval: () => {},
  });
  return { client, timers };
}

function sentEvents(transport: FakeTransport): Array<Record<string, unknown>> {
  return transport.sent.map((s) => JSON.parse(s) as Record<string, unknown>);
}

test("buildYouTubeCommand shapes the JSON command the embed expects", () => {
  assert.deepEqual(JSON.parse(buildYouTubeCommand("seekTo", [42.5, true])), {
    event: "command",
    func: "seekTo",
    args: [42.5, true],
  });
});

test("YouTubePlayerClient caches infoDelivery and ignores spoofed/malformed messages", () => {
  const t = new FakeTransport();
  let ready = 0;
  let infos = 0;
  const { client } = makeClient(t, {
    onReady: () => { ready += 1; },
    onInfo: () => { infos += 1; },
  });
  assert.equal(client.getCurrentTime(), 0);
  assert.equal(client.getDuration(), 0);

  t.emit(JSON.stringify({ event: "onReady" }));
  assert.equal(ready, 1);
  assert.equal(client.isReady(), true);

  t.emit(JSON.stringify({
    event: "infoDelivery",
    info: { currentTime: 12.5, duration: 100, playerState: 1 },
  }));
  assert.equal(client.getCurrentTime(), 12.5);
  assert.equal(client.getDuration(), 100);
  assert.equal(infos, 1);

  // Wrong origin, wrong source, malformed JSON, bad field types: all ignored.
  t.emit(JSON.stringify({ event: "infoDelivery", info: { currentTime: 999 } }), {
    origin: "https://evil.example",
  });
  t.emit(JSON.stringify({ event: "infoDelivery", info: { currentTime: 888 } }), {
    source: { name: "someone-else" },
  });
  t.emit("{not json");
  t.emit(JSON.stringify({ event: "infoDelivery", info: { currentTime: "soon" } }));
  assert.equal(client.getCurrentTime(), 12.5);
  // The bad-field delivery still arrived from the right source, so it
  // counts as a delivery (onInfo) even though no field updated.
  assert.equal(infos, 2);
  client.destroy();
});

test("YouTubePlayerClient repeats the listening handshake until the first delivery", () => {
  const t = new FakeTransport();
  const { client, timers } = makeClient(t);
  const listeningCount = () =>
    sentEvents(t).filter((m) => m.event === "listening").length;
  // No eager send in the constructor: the first handshake goes out on
  // requestHandshake() (iframe load) or the first interval tick.
  assert.equal(listeningCount(), 0);
  client.requestHandshake();
  assert.equal(listeningCount(), 1);
  assert.equal(timers.length, 1);
  timers[0]!();
  assert.equal(listeningCount(), 2);

  t.emit(JSON.stringify({
    event: "initialDelivery",
    info: { currentTime: 7, duration: 70, playerState: 2 },
  }));
  assert.equal(client.getCurrentTime(), 7);
  assert.equal(client.getDuration(), 70);
  assert.equal(client.isReady(), true);

  timers[0]!();
  assert.equal(listeningCount(), 2);
  client.destroy();
});

test("YouTubePlayerClient never throws when the transport post throws (pre-navigation window)", () => {
  const t = new FakeTransport();
  t.post = () => {
    throw new Error("target origin does not match recipient origin");
  };
  const { client, timers } = makeClient(t);
  assert.doesNotThrow(() => {
    client.requestHandshake();
    timers[0]!();
    client.seekTo(1);
    client.play();
    client.pause();
    client.requestInfo();
  });
  assert.doesNotThrow(() => client.destroy());
});

test("YouTubePlayerClient sends seek/play/pause commands and reports errors", () => {
  const t = new FakeTransport();
  let err: unknown = null;
  const { client } = makeClient(t, { onError: (c) => { err = c; } });

  client.seekTo(42.5);
  client.seekTo(-3);
  client.seekTo(Number.NaN);
  client.play();
  client.pause();
  const cmds = sentEvents(t).filter((m) => m.event === "command");
  assert.deepEqual(cmds, [
    { event: "command", func: "seekTo", args: [42.5, true] },
    { event: "command", func: "seekTo", args: [0, true] },
    { event: "command", func: "playVideo", args: [] },
    { event: "command", func: "pauseVideo", args: [] },
  ]);

  t.emit(JSON.stringify({ event: "onError", data: 101 }));
  assert.equal(err, 101);

  client.destroy();
  assert.equal(t.listenerCount, 0);
  const before = t.sent.length;
  client.seekTo(1);
  t.emit(JSON.stringify({ event: "infoDelivery", info: { currentTime: 77 } }));
  assert.equal(t.sent.length, before);
  assert.equal(client.getCurrentTime(), 0);
});

// -- Owner review hardening gates (#159 / PR #160) ----------------------------

function sliceBetween(src: string, startMarker: string, endMarker: string): string {
  const start = src.indexOf(startMarker);
  assert.notEqual(start, -1, `missing marker: ${startMarker}`);
  const end = src.indexOf(endMarker, start + startMarker.length);
  assert.notEqual(end, -1, `missing end marker: ${endMarker}`);
  return src.slice(start, end);
}

test("YouTube iframe attributes enforce sandbox, strict-origin-when-cross-origin referrer policy, and threat model docs", () => {
  const buildAttrs = (
    youtubeMod as Record<string, unknown>
  ).buildYouTubeIframeAttrs as
    | ((videoId: string, opts?: { startSec?: number }) => Record<string, string>)
    | undefined;
  assert.equal(
    typeof buildAttrs,
    "function",
    "youtube.ts must export buildYouTubeIframeAttrs",
  );
  const attrs = buildAttrs!(ID, { startSec: 45 });
  assert.equal(
    attrs.src,
    `https://www.youtube-nocookie.com/embed/${ID}?enablejsapi=1&start=45`,
  );
  assert.doesNotMatch(attrs.src, /autoplay=1/i);
  assert.equal(attrs.title, "YouTube video");
  assert.equal(
    attrs.sandbox,
    "allow-scripts allow-same-origin allow-presentation",
  );
  assert.equal(attrs.referrerpolicy, "strict-origin-when-cross-origin");
  assert.doesNotMatch(attrs.allow, /accelerometer/i);
  assert.match(attrs.allow, /encrypted-media/);
  assert.match(attrs.allow, /fullscreen/);

  const reviewSrc = readFileSync("src/review-view.ts", "utf8");
  const adapterSlice = sliceBetween(
    reviewSrc,
    "private createYouTubePlayerAdapter(",
    "private renderMediaSurface(",
  );
  assert.match(adapterSlice, /buildYouTubeIframeAttrs\(/);

  const threatModel = readFileSync("docs/SECURITY-THREAT-MODEL.md", "utf8");
  assert.match(threatModel, /youtube-nocookie\.com/);
  assert.match(threatModel, /strict-origin-when-cross-origin/);
  assert.match(threatModel, /allow-scripts allow-same-origin allow-presentation/);
  assert.match(threatModel, /postMessage/);
});

test("review-view resets external stream consent across sessions/close and cleans up players + media resume across edit/close/postpone", () => {
  const reviewSrc = readFileSync("src/review-view.ts", "utf8");

  const onCloseSlice = sliceBetween(
    reviewSrc,
    "async onClose(): Promise<void> {",
    "private get current(): ReviewSlot | undefined",
  );
  assert.match(onCloseSlice, /persistMediaResumeIfChanged\(this\.current\)/);
  assert.match(onCloseSlice, /this\.destroyMediaPlayers\(\)/);
  assert.match(onCloseSlice, /this\.mediaExternalStreamApproved\.clear\(\)/);

  const adoptSessionSlice = sliceBetween(
    reviewSrc,
    "async adoptSession(session: {",
    "jumpToElement(id: ElementId): boolean",
  );
  assert.match(adoptSessionSlice, /persistMediaResumeIfChanged\(this\.current\)/);
  assert.match(adoptSessionSlice, /this\.destroyMediaPlayers\(\)/);
  assert.match(adoptSessionSlice, /this\.mediaExternalStreamApproved\.clear\(\)/);

  const removePostponedSlice = sliceBetween(
    reviewSrc,
    "removePostponed(ids: ReadonlySet<ElementId>): void {",
    "refreshView(): void {",
  );
  assert.match(removePostponedSlice, /this\.destroyMediaPlayers\(\)/);

  const renderCardNowSlice = sliceBetween(
    reviewSrc,
    "private async renderCardNow(seq: number): Promise<void> {",
    "const slot = this.current;",
  );
  assert.match(renderCardNowSlice, /persistMediaResumeIfChanged\(/);
});

test("main.ts updates irLedgerTypeByPath for media/descriptor topics and uses effective ledger state in file-menu and toggleDismiss", () => {
  const mainSrc = readFileSync("main.ts", "utf8");

  const fileMenuSlice = sliceBetween(
    mainSrc,
    'this.app.workspace.on("file-menu", (menu: Menu, file) => {',
    "// Obsidian can fire `files-menu` twice per right-click",
  );
  assert.doesNotMatch(fileMenuSlice, /getIrType\(this\.app,\s*file\)/);
  assert.match(fileMenuSlice, /this\.effectiveIrType\(file\)/);
  assert.doesNotMatch(fileMenuSlice, /isDismissed\(this\.app,\s*file\)/);
  assert.match(fileMenuSlice, /this\.effectiveDismissed\(file\)/);

  const markMediaSlice = sliceBetween(
    mainSrc,
    "private async markMediaAsTopic(",
    "private async markMediaDescriptorNoteAsTopic(",
  );
  assert.match(markMediaSlice, /this\.irLedgerTypeByPath\.set\(file\.path,\s*"topic"\)/);

  const markDescriptorSlice = sliceBetween(
    mainSrc,
    "private async markMediaDescriptorNoteAsTopic(",
    "private async recordElement(",
  );
  assert.match(
    markDescriptorSlice,
    /this\.irLedgerTypeByPath\.set\(file\.path,\s*"topic"\)/,
  );

  const toggleDismissSlice = sliceBetween(
    mainSrc,
    "private async toggleDismiss(file: TFile)",
    "private irRadialAnchor()",
  );
  assert.match(toggleDismissSlice, /this\.effectiveDismissed\(file\)/);
});

function makeMemoryLedger(): IrLedger {
  const files = new Map<string, string>();
  const folders = new Set<string>();
  const adapter: ObsidianDataAdapter = {
    async exists(p) {
      return files.has(p) || folders.has(p);
    },
    async read(p) {
      const v = files.get(p);
      if (v === undefined) throw new Error(`ENOENT: ${p}`);
      return v;
    },
    async write(p, d) {
      files.set(p, d);
    },
    async append(p, d) {
      files.set(p, (files.get(p) ?? "") + d);
    },
    async list(dir) {
      const prefix = dir.endsWith("/") ? dir : `${dir}/`;
      const outFiles: string[] = [];
      const outFolders: string[] = [];
      for (const k of files.keys()) {
        if (k.startsWith(prefix) && !k.slice(prefix.length).includes("/")) {
          outFiles.push(k);
        }
      }
      for (const f of folders) {
        if (f.startsWith(prefix) && !f.slice(prefix.length).includes("/")) {
          outFolders.push(f);
        }
      }
      return { files: outFiles, folders: outFolders };
    },
    async remove(p) {
      files.delete(p);
    },
    async mkdir(p) {
      folders.add(p);
    },
    async rmdir(p) {
      folders.delete(p);
    },
  };
  return new IrLedger(new ObsidianVaultFs(adapter));
}

class FakePromptHost {
  children: FakePromptHost[] = [];
  textContent = "";
  createEl(_tag: string, opts?: { cls?: string; text?: string }): FakePromptHost {
    const child = new FakePromptHost();
    if (opts?.text !== undefined) child.textContent = opts.text;
    this.children.push(child);
    return child;
  }
  createDiv(opts?: { cls?: string }): FakePromptHost {
    return this.createEl("div", opts);
  }
  createSpan(opts?: { text?: string }): FakePromptHost {
    return this.createEl("span", opts);
  }
  empty(): void {
    this.children = [];
  }
  addClass(): void {}
  removeClass(): void {}
  addEventListener(): void {}
  removeEventListener(): void {}
  focus(): void {}
}

test("staged YouTube clipboard import writes nothing on cancel and prevents commit-time duplicate or concurrent races", async () => {
  const commitImport = (
    mediaMod as Record<string, unknown>
  ).commitYouTubeTopicImport as
    | ((opts: {
        videoId: string;
        canonicalUrl: string;
        priority: number;
        inFlightUrls: Set<string>;
        loadElements: () => Promise<Iterable<IrElement>>;
        createAndMarkNote: (args: {
          videoId: string;
          canonicalUrl: string;
          priority: number;
          media: mediaMod.MediaSelector;
          descriptorPriority?: number;
        }) => Promise<boolean>;
        onDuplicate?: (existing: IrElement) => void;
      }) => Promise<"created" | "duplicate" | "in-flight" | "invalid" | "not-marked">)
    | undefined;
  assert.equal(
    typeof commitImport,
    "function",
    "media.ts must export commitYouTubeTopicImport",
  );

  const ledger = makeMemoryLedger();
  await ledger.init();
  const app = new FakeApp();
  const inFlightUrls = new Set<string>();
  const duplicatesSeen: string[] = [];
  let createdNotes = 0;

  const runCommit = (rawClipUrl: string, priority: number) => {
    const vid = findYouTubeVideoIdInText(rawClipUrl)!;
    const canonicalUrl = canonicalYouTubeWatchUrl(vid);
    return commitImport!({
      videoId: vid,
      canonicalUrl,
      priority,
      inFlightUrls,
      loadElements: async () => (await ledger.load()).elements.values(),
      onDuplicate: (existing) => duplicatesSeen.push(existing.id),
      createAndMarkNote: async ({ videoId, canonicalUrl: url, priority: prio, media }) => {
        createdNotes += 1;
        const notePath = `Reading/YouTube ${videoId} ${createdNotes}.md`;
        await app.vault.createFolder("Reading");
        const file = await app.vault.create(notePath, "");
        await app.fileManager.processFrontMatter(file, (fm) => {
          fm["ir-media"] = url;
          fm["ir-priority"] = prio;
        });
        const now = NOW + createdNotes;
        const ev = buildMediaTopicEvent({
          mediaPathOrUrl: media.mediaPathOrUrl,
          notePath: file.path,
          elementId: newElementId(),
          eventId: newEventId(),
          device: await ledger.getDeviceId(),
          lamport: await ledger.nextLamport(),
          now,
          priority: prio,
          schedule: { due: now + 86_400_000, interval: 1, aFactor: 2 },
        });
        await ledger.appendEvent(ev);
        await ledger.reconcile();
        return true;
      },
    });
  };

  // 1. Cancel staged prompt -> zero files and zero ledger events.
  let commitInvocations = 0;
  const promptHandle = mountPlacementPriorityInput(new FakePromptHost() as any, {
    initial: 50,
    title: "Import YouTube topic",
    commitLabel: "Create YouTube topic",
    onCommit: (prio) => {
      commitInvocations += 1;
      void runCommit(`https://youtu.be/${ID}`, prio);
    },
  });
  promptHandle.cancel();
  assert.equal(commitInvocations, 0);
  assert.equal(app.vault.getMarkdownFiles().length, 0);
  assert.equal((await ledger.load()).elements.size, 0);

  // 2. Concurrent commit race -> only one note & one topic created.
  const [r1, r2] = await Promise.all([
    runCommit(`https://youtu.be/${ID}?t=10`, 25),
    runCommit(`https://m.youtube.com/watch?v=${ID}&feature=share`, 40),
  ]);
  assert.deepEqual([r1, r2].sort(), ["created", "in-flight"]);
  assert.equal(app.vault.getMarkdownFiles().length, 1);
  assert.equal((await ledger.load()).elements.size, 1);

  // 3. Second staged prompt committing after topic already exists -> duplicate caught before note creation.
  const r3 = await runCommit(`https://www.youtube.com/shorts/${ID}`, 30);
  assert.equal(r3, "duplicate");
  assert.equal(duplicatesSeen.length, 1);
  assert.equal(app.vault.getMarkdownFiles().length, 1);
  assert.equal((await ledger.load()).elements.size, 1);

  const mainSrc = readFileSync("main.ts", "utf8");
  const clipCommitSlice = sliceBetween(
    mainSrc,
    "private async createYouTubeTopicFromClipboardUrl(",
    "private createdTopicFolder(",
  );
  assert.match(clipCommitSlice, /commitYouTubeTopicImport\(/);
});
