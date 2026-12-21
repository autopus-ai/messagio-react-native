// Public types. They are declared here rather than re-exported from the shared core so the
// published declarations never point at the private browser package.
export type Json = string | number | boolean | null | Json[] | { [key: string]: Json };
export type Consent = "pending" | "granted" | "denied";

// The AsyncStorage shape. @react-native-async-storage/async-storage's default export already
// satisfies it, and so does any encrypted store with the same three methods.
export interface KeyValueStorage {
  getItem(key: string): Promise<string | null>;
  setItem(key: string, value: string): Promise<void>;
  removeItem(key: string): Promise<void>;
}

// The slice of React Native's AppState the SDK uses, so tests can drive it by hand.
export interface AppStateLike {
  readonly currentState?: string | null;
  addEventListener(type: "change", listener: (state: string) => void): { remove(): void };
}

export type DiagnosticCode =
  | "pii_hint"
  | "item_invalid"
  | "item_too_large"
  | "dropped_too_old"
  | "queue_overflow"
  | "identity_token_not_sendable"
  | "identity_token_subject_mismatch"
  | "identity_token_rejected"
  | "batch_dropped"
  | "item_rejected"
  | "server_dropped"
  | "retry_scheduled"
  | "storage_failure";

// Local drops, PII warnings and delivery problems. detail carries the contract rejection
// code, the HTTP status, a count or a delay, depending on code.
export interface Diagnostic {
  code: DiagnosticCode;
  eventId?: string;
  detail?: unknown;
}

export interface MsgmcpOptions {
  // pk_<32 lowercase hex>. Not a secret: it can only write and is bound to allowed app ids.
  key: string;
  // Sent as Msgmcp-App-Id and as context.app.id: the iOS bundle id or Android package name,
  // which must be listed in the key's allowed_app_ids.
  appId: string;
  endpoint?: string;
  appVersion?: string;
  appBuild?: string;
  // "ios" or "android" selects the library name the server maps to the ios/android source.
  platform?: string;
  osVersion?: string;
  locale?: string;
  timezone?: string;
  flushIntervalMs?: number;
  flushAt?: number;
  maxQueueItems?: number;
  requestTimeoutMs?: number;
  // Defaults to in-memory storage: nothing survives a restart until a real store is passed.
  storage?: KeyValueStorage;
  onDiagnostic?: (diagnostic: Diagnostic) => void;
  appState?: AppStateLike | null;
  // Opt in to consent-gated lifecycle, screen and interaction events. Off by default.
  productAnalytics?: boolean;
  fetch?: typeof fetch;
  now?: () => number;
  random?: () => number;
  uuid?: () => string;
}
