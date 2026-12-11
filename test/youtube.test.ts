import assert from "node:assert/strict";
import { test } from "node:test";
import { newDeviceId, newElementId, newEventId } from "../src/ir/ids";
import type { IrElement } from "../src/ir/model";
import {
  buildMediaExtractEvent,
  buildMediaTopicEvent,
  findLiveMediaTopicByUrl,
  hasMediaDescriptorKeys,
  resolveMediaDescriptorPriority,
  validateMediaDescriptorFrontmatter,
} from "../src/ir/media";
import {
  buildYouTubeEmbedUrl,
  canonicalYouTubeWatchUrl,
  findYouTubeVideoIdInText,
  isYouTubeHostRef,
  parseYouTubeVideoId,
  removeYouTubeEmbedLines,
} from "../src/ir/youtube";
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
