/**
 * Minimal youtube embed player client over postMessage.
 *
 * The embed is a cross-origin iframe: the parent page cannot read its
 * DOM or properties, only exchanges JSON messages through its
 * contentWindow. With `enablejsapi=1` the player answers commands
 * (seek/play/pause) and posts `infoDelivery` position updates; this
 * client caches the volunteered state so callers get the same
 * synchronous read shape as an HTMLMediaElement, without loading
 * Google's iframe_api script into the app origin or adding a dependency.
 *
 * Every incoming message is treated as untrusted: origin must match the
 * embed origin exactly, the source must be the iframe's own window, and
 * only allowlisted numeric fields are read. Anything else is dropped.
 */

export interface YouTubePlayerMessageEvent {
  origin: string;
  data: unknown;
  source: unknown;
}

export interface YouTubePlayerClientOptions {
  /** Exact origin the embed was loaded from, e.g. new URL(src).origin. */
  origin: string;
  /** True only for the iframe's own contentWindow. */
  isSource: (source: unknown) => boolean;
  /** Send one serialized message to the iframe window. */
  post: (message: string) => void;
  /** Register a window message listener; returns its unsubscribe. */
  subscribe: (
    handler: (event: YouTubePlayerMessageEvent) => void,
  ) => () => void;
  onReady?: () => void;
  onStateChange?: (state: number) => void;
  /** Fired after each accepted info/initial delivery updates the cache. */
  onInfo?: () => void;
  onError?: (code: unknown) => void;
  /**
   * Timer used for the listening-handshake repeat. Injectable so tests
   * stay deterministic; defaults to the platform interval timer.
   */
  scheduleInterval?: (
    fn: () => void,
    ms: number,
  ) => ReturnType<typeof setInterval>;
  unscheduleInterval?: (handle: ReturnType<typeof setInterval>) => void;
}

export function buildYouTubeCommand(func: string, args: readonly unknown[]): string {
  return JSON.stringify({ event: "command", func, args });
}

function asFiniteNumber(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

/**
 * Locate the position payload in a delivery message. The widget puts it
 * under `info` for infoDelivery; initialDelivery shapes vary, so accept
 * `data` or top-level fields as fallbacks — only allowlisted numeric
 * fields are ever read from the result.
 */
function infoRecordOf(msg: Record<string, unknown>): Record<string, unknown> | null {
  for (const candidate of [msg.info, msg.data, msg]) {
    if (typeof candidate !== "object" || candidate === null) continue;
    const record = candidate as Record<string, unknown>;
    if (
      "currentTime" in record ||
      "duration" in record ||
      "playerState" in record
    ) {
      return record;
    }
  }
  return null;
}

export class YouTubePlayerClient {
  private readonly opts: YouTubePlayerClientOptions;
  private readonly unsubscribe: () => void;
  private readonly unschedule: (handle: ReturnType<typeof setInterval>) => void;
  private destroyed = false;
  private ready = false;
  private currentTimeSec = 0;
  private durationSec = 0;
  private playerState: number | null = null;
  private handshakeDone = false;
  private handshakeTimer: ReturnType<typeof setInterval> | null = null;

  constructor(opts: YouTubePlayerClientOptions) {
    this.opts = opts;
    this.unschedule =
      opts.unscheduleInterval ??
      ((handle) => globalThis.clearInterval(handle));
    this.unsubscribe = opts.subscribe((event) => this.handle(event));
    // The widget stays dormant until the host registers via the
    // `listening` handshake. The first send is deferred to
    // requestHandshake() (called on iframe load by the embedder);
    // this interval is the backstop that keeps retrying until the
    // player first answers, because sends before navigation commits
    // are lost or throw on origin mismatch.
    const schedule =
      opts.scheduleInterval ??
      ((fn, ms) => globalThis.setInterval(fn, ms));
    this.handshakeTimer = schedule(() => this.sendListening(), 250);
  }

  /** Send one listening handshake now (e.g. on iframe load). */
  requestHandshake(): void {
    this.sendListening();
  }

  isReady(): boolean {
    return this.ready;
  }

  getCurrentTime(): number {
    return this.currentTimeSec;
  }

  getDuration(): number {
    return this.durationSec;
  }

  seekTo(seconds: number): void {
    if (this.destroyed || !Number.isFinite(seconds)) return;
    this.postCommand("seekTo", [Math.max(0, seconds), true]);
  }

  play(): void {
    if (this.destroyed) return;
    this.postCommand("playVideo", []);
  }

  pause(): void {
    if (this.destroyed) return;
    this.postCommand("pauseVideo", []);
  }

  /** Solicit a fresh position report without blocking on the reply. */
  requestInfo(): void {
    if (this.destroyed) return;
    this.postCommand("getCurrentTime", []);
  }

  destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    this.stopHandshakeTimer();
    this.unsubscribe();
  }

  private sendListening(): void {
    if (this.destroyed || this.handshakeDone) return;
    this.postMessage(JSON.stringify({ event: "listening", id: 1 }));
  }

  private postMessage(message: string): void {
    try {
      this.opts.post(message);
    } catch {
      // The iframe window still carries the embedder origin (or is
      // between navigations): the handshake interval retries until
      // the player commits, so a failed send is never fatal here.
    }
  }

  private completeHandshake(): void {
    if (this.handshakeDone) return;
    this.handshakeDone = true;
    this.stopHandshakeTimer();
  }

  private stopHandshakeTimer(): void {
    if (this.handshakeTimer !== null) {
      this.unschedule(this.handshakeTimer);
      this.handshakeTimer = null;
    }
  }

  private postCommand(func: string, args: readonly unknown[]): void {
    this.postMessage(buildYouTubeCommand(func, args));
  }

  private handle(event: YouTubePlayerMessageEvent): void {
    if (this.destroyed) return;
    if (event.origin !== this.opts.origin) return;
    if (!this.opts.isSource(event.source)) return;

    let data: unknown = event.data;
    if (typeof data === "string") {
      try {
        data = JSON.parse(data) as unknown;
      } catch {
        return;
      }
    }
    if (typeof data !== "object" || data === null) return;
    const msg = data as Record<string, unknown>;

    switch (msg.event) {
      case "onReady":
        this.ready = true;
        this.completeHandshake();
        this.opts.onReady?.();
        break;
      case "onStateChange": {
        const state = asFiniteNumber(msg.data);
        if (state !== null) {
          this.playerState = state;
          this.completeHandshake();
          this.opts.onStateChange?.(state);
        }
        break;
      }
      case "onError":
        this.completeHandshake();
        this.opts.onError?.(msg.data);
        break;
      case "infoDelivery":
      case "initialDelivery": {
        const record = infoRecordOf(msg);
        if (!record) return;
        const current = asFiniteNumber(record.currentTime);
        if (current !== null && current >= 0) this.currentTimeSec = current;
        const duration = asFiniteNumber(record.duration);
        if (duration !== null && duration >= 0) this.durationSec = duration;
        const state = asFiniteNumber(record.playerState);
        if (state !== null) this.playerState = state;
        // A position report proves the player is responsive even if its
        // onReady naming differs, so treat it as ready for polling.
        this.ready = true;
        this.completeHandshake();
        this.opts.onInfo?.();
        break;
      }
      default:
        break;
    }
  }
}
