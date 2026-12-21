import { inspectIdentityToken, piiHint, validateItem } from "@messagio/sdk-browser/core";
import { buildContext, UUID_V4, uuidv4 } from "./context";
import { deliver, type DeliveryState } from "./delivery";
import type { Identity } from "./plan";
import { ProductSession, type ProductEvent } from "./product-session";
import { Queue, type Item } from "./queue";
import { KEYS, memoryStorage, Persister } from "./storage";
import type { Consent, Diagnostic, Json, MsgmcpOptions } from "./types";

type Trigger = "manual" | "interval" | "threshold" | "retry";

// Msgmcp is the React Native client for a publishable key. Calls return at once and are
// applied one at a time in call order, because the persisted state is loaded asynchronously
// and a consent decision must never race the events around it.
export class Msgmcp {
  consent: Consent = "pending";
  anonymousId: string;
  readonly ready: Promise<void>;
  private token: string | null = null;
  private chain: Promise<unknown>;
  private readonly store: Persister;
  private readonly queue: Queue;
  private readonly url: string;
  private readonly context: Record<string, Json>;
  private readonly fetcher: typeof fetch;
  private readonly now: () => number;
  private readonly uuid: () => string;
  private readonly report: (diagnostic: Diagnostic) => void;
  private readonly state: DeliveryState;
  private interval: ReturnType<typeof setInterval> | null = null;
  private readonly subscription: { remove(): void } | null;
  private readonly warned = new Set<string>();
  private product = new ProductSession();
  private destroyed = false;
  private pendingClears = 0;

  constructor(private readonly options: MsgmcpOptions) {
    if (!/^pk_[0-9a-f]{32}$/.test(options.key)) throw new Error("msgmcp: a publishable key (pk_...) is required");
    if (!options.appId) throw new Error("msgmcp: appId (bundle id or package name) is required");
    const base = (options.endpoint ?? "https://api.messag.io").replace(/\/+$/, "");
    this.url = `${base}/v1/client/batch?k=${options.key}`;
    this.fetcher = options.fetch ?? ((...args) => fetch(...args));
    this.now = options.now ?? Date.now;
    this.uuid = options.uuid ?? uuidv4;
    const sink = options.onDiagnostic ?? (() => {});
    this.report = (diagnostic) => {
      try {
        sink(diagnostic);
      } catch {
        // A throwing diagnostics callback must not break event delivery.
      }
    };
    this.state = { attempt: 0, backoffUntil: 0, retryTimer: null, reported: new Set() };
    this.store = new Persister(options.storage ?? memoryStorage(), (detail) => this.report({ code: "storage_failure", detail }));
    this.queue = new Queue(this.store, options.maxQueueItems ?? 500, (dropped) => this.report({ code: "queue_overflow", detail: dropped }));
    this.context = buildContext(options);
    this.anonymousId = this.id();
    this.ready = this.restore();
    this.chain = this.ready.catch(() => undefined);
    this.subscription = options.appState?.addEventListener("change", (state) => {
      if (state === "active") this.appOpened();
      if (state === "background") {
        this.appBackgrounded();
        void this.flush();
      }
    }) ?? null;
    if (options.productAnalytics && options.appState?.currentState === "active") this.appOpened();
  }

  get queued() {
    return this.queue.length;
  }

  // track records an event. Names follow ^[a-z][a-z0-9_.:]{0,63}$ with no run of six digits;
  // an invalid event is dropped locally and reported as item_invalid.
  track(event: string, properties?: Record<string, Json>) {
    void this.run(() => this.trackNow(event, properties));
  }

  appOpened() {
    this.productEvent("app.opened");
  }

  appBackgrounded() {
    this.productEvent("app.backgrounded");
  }

  screenViewed(screenKey: string) {
    this.productEvent("screen.viewed", screenKey);
  }

  elementClicked(elementKey: string) {
    this.productEvent("element.clicked", elementKey);
  }

  // Check consent on the same ordered chain as grant, denial and reset. Unlike
  // manual track(), these events never enter a pending-consent queue.
  private productEvent(event: ProductEvent, key?: string) {
    if (this.options.productAnalytics !== true || this.destroyed) return;
    const now = this.now();
    void this.run(() => {
      if (this.consent !== "granted" || this.destroyed) return;
      return this.product.record(event, key, now, (name, props) => this.trackNow(name, props));
    });
  }

  // identify needs a token the app's backend signed for exactly this user id.
  identify(userId: string, { token, traits }: { token: string; traits?: Record<string, Json> }) {
    void this.run(() => this.identifyNow(userId, token, traits));
  }

  // Marketing consent can only be withdrawn here; granting it needs the secret-key path.
  setConsent({ analytics, marketing }: { analytics: boolean; marketing?: false }) {
    if (analytics) void this.run(() => this.grant(marketing === false));
    else this.discard(() => this.deny());
  }

  // Block the current delivery loop immediately. Only the corresponding queued
  // clear can lift its barrier, so a subsequent grant cannot resume an old batch.
  private discard(clear: () => void) {
    this.pendingClears++;
    void this.run(async () => {
      this.product = new ProductSession();
      clear();
      await this.store.settled();
      this.pendingClears--;
    });
  }

  // reset starts a fresh anonymous identity on logout: new anonymous id, token forgotten,
  // queue cleared. Consent is kept because it is the device owner's choice.
  reset() {
    this.discard(() => {
      this.anonymousId = this.id();
      if (this.consent === "granted") this.store.set(KEYS.anonymousId, this.anonymousId);
      this.token = null;
      this.store.remove(KEYS.token);
      this.queue.clear();
      this.clearRetry();
      this.state.attempt = 0;
      this.state.backoffUntil = 0;
    });
  }

  // flush sends everything queued so far and resolves once the attempt and the storage
  // writes it caused have finished. An explicit flush ignores an active backoff window.
  flush(): Promise<void> {
    return this.run(() => this.flushNow("manual"));
  }

  destroy() {
    this.destroyed = true;
    if (this.interval) clearInterval(this.interval);
    this.interval = null;
    this.clearRetry();
    this.subscription?.remove();
  }

  private run<T>(operation: () => T | Promise<T>): Promise<T> {
    const next = this.chain.then(operation);
    this.chain = next.catch(() => undefined);
    return next;
  }

  // restore reads the stored consent and, only when it is granted, the identity and queue an
  // earlier run persisted. A pending or denied device keeps everything in memory.
  private async restore() {
    const consent = await this.store.read(KEYS.consent);
    if (consent === "denied") this.consent = "denied";
    if (consent !== "granted") return;
    this.consent = "granted";
    const stored = await this.store.read(KEYS.anonymousId);
    if (stored && UUID_V4.test(stored)) this.anonymousId = stored;
    else this.store.set(KEYS.anonymousId, this.anonymousId);
    this.token = await this.store.read(KEYS.token);
    await this.queue.enablePersistence(true);
    this.startInterval();
  }

  private async grant(marketingOptOut: boolean) {
    const wasGranted = this.consent === "granted";
    this.consent = "granted";
    this.store.set(KEYS.consent, "granted");
    this.store.set(KEYS.anonymousId, this.anonymousId);
    if (this.token) this.store.set(KEYS.token, this.token);
    await this.queue.enablePersistence(false);
    this.startInterval();
    // Tell the profile about the grant once, and about a marketing opt-out whenever asked.
    if (!wasGranted || marketingOptOut) {
      const consent = { analytics: "GRANTED", ...(marketingOptOut ? { marketing: "DENIED" } : {}) };
      await this.enqueue({ type: "identify", consent });
    }
    await this.flushNow("threshold");
  }

  private deny() {
    this.consent = "denied";
    this.store.set(KEYS.consent, "denied");
    this.store.remove(KEYS.anonymousId);
    this.store.remove(KEYS.token);
    this.queue.clear();
    this.queue.disablePersistence();
    if (this.interval) clearInterval(this.interval);
    this.interval = null;
    this.clearRetry();
  }

  private async trackNow(event: string, properties?: Record<string, Json>) {
    if (this.consent === "denied") return;
    for (const key of [event, ...propertyKeys(properties)]) {
      if (piiHint(key) && !this.warned.has(key)) {
        this.warned.add(key);
        this.report({ code: "pii_hint", detail: key });
      }
    }
    await this.enqueue({ type: "track", event, ...(properties ? { properties } : {}) });
  }

  private async identifyNow(userId: string, token: string, traits?: Record<string, Json>) {
    if (this.consent === "denied") return;
    const info = inspectIdentityToken(token, this.now() / 1000);
    if (!info.sendable) return this.report({ code: "identity_token_not_sendable" });
    if (info.sub !== userId) return this.report({ code: "identity_token_subject_mismatch" });
    this.token = token;
    if (this.consent === "granted") this.store.set(KEYS.token, token);
    await this.enqueue({ type: "identify", ...(traits ? { traits } : {}) });
  }

  private identity(): Identity | null {
    const info = inspectIdentityToken(this.token, this.now() / 1000);
    return info.sendable && info.sub !== null && this.token ? { token: this.token, sub: info.sub } : null;
  }

  private async enqueue(partial: Item) {
    const sub = this.identity()?.sub;
    const item: Item = {
      ...partial,
      event_id: this.id(),
      anonymous_id: this.anonymousId,
      ...(sub ? { user_id: sub } : {}),
      timestamp: new Date(this.now()).toISOString(),
      context: this.context,
    };
    const code = validateItem(item, true, sub !== undefined);
    if (code) return this.report({ code: "item_invalid", eventId: item.event_id, detail: code });
    this.queue.push({ item });
    if (this.consent === "granted" && this.queue.length >= (this.options.flushAt ?? 20)) await this.flushNow("threshold");
  }

  private async flushNow(trigger: Trigger) {
    if (this.consent !== "granted") return;
    if (trigger !== "manual" && trigger !== "retry" && this.now() < this.state.backoffUntil) return;
    this.clearRetry();
    await deliver({
      queue: this.queue,
      state: this.state,
      now: this.now,
      random: this.options.random ?? Math.random,
      report: this.report,
      identity: () => this.identity(),
      forgetToken: () => {
        this.token = null;
        this.store.remove(KEYS.token);
      },
      send: { fetcher: this.fetcher, url: this.url, appId: this.options.appId, timeoutMs: this.options.requestTimeoutMs ?? 30000 },
      retry: (delay) => setTimeout(() => void this.run(() => this.flushNow("retry")), delay),
      active: () => this.pendingClears === 0 && this.consent === "granted",
    });
    await this.store.settled();
  }

  private startInterval() {
    if (this.interval || this.destroyed) return;
    this.interval = setInterval(() => void this.run(() => this.flushNow("interval")), this.options.flushIntervalMs ?? 5000);
  }

  private clearRetry() {
    if (this.state.retryTimer) clearTimeout(this.state.retryTimer);
    this.state.retryTimer = null;
  }

  // id returns a lowercase UUIDv4, the only event id the client route accepts; an injected
  // generator that returns anything else falls back to the built-in one.
  private id() {
    const id = this.uuid().toLowerCase();
    return UUID_V4.test(id) ? id : uuidv4();
  }
}

function propertyKeys(properties: Record<string, Json> | undefined): string[] {
  if (!properties) return [];
  return Object.entries(properties).flatMap(([key, value]) => {
    const nested = Array.isArray(value)
      ? value.flatMap((entry) => (entry && typeof entry === "object" && !Array.isArray(entry) ? propertyKeys(entry) : []))
      : value && typeof value === "object" ? propertyKeys(value as Record<string, Json>) : [];
    return [key, ...nested];
  });
}
