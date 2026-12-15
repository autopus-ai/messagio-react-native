import type { Json, MsgmcpOptions } from "./types";

export const VERSION = "0.1.0";
export const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

// The server derives the stored source from context.library.name and knows only the
// msgmcp-ios and msgmcp-android mobile names, so the SDK reports the platform it runs on
// and marks itself in the version's semver build metadata instead.
export function libraryName(platform: string | undefined) {
  if (platform === "ios") return "msgmcp-ios";
  if (platform === "android") return "msgmcp-android";
  return "msgmcp-react-native";
}

// Context strings are capped at 64 code points; a long build string is cut rather than
// getting every event rejected with context_invalid.
const clip = (value: string | undefined) => (value ? [...value].slice(0, 64).join("") : undefined);

function group(fields: Record<string, string | undefined>): Record<string, Json> | undefined {
  const entries = Object.entries(fields).flatMap(([key, value]) => {
    const clipped = clip(value);
    return clipped ? [[key, clipped] as const] : [];
  });
  return entries.length ? Object.fromEntries(entries) : undefined;
}

function intl(): { locale?: string; timeZone?: string } {
  try {
    return Intl.DateTimeFormat().resolvedOptions();
  } catch {
    return {};
  }
}

// buildContext carries no IP, user agent, device model or location: the server would not
// store them and they widen the privacy surface.
export function buildContext(options: MsgmcpOptions): Record<string, Json> {
  const resolved = intl();
  const context: Record<string, Json> = {
    library: { name: libraryName(options.platform), version: `${VERSION}+react-native` },
  };
  const app = group({ id: options.appId, version: options.appVersion, build: options.appBuild });
  if (app) context.app = app;
  const osName = options.platform === "ios" ? "iOS" : options.platform === "android" ? "Android" : options.platform;
  const os = group({ name: osName, version: options.osVersion });
  if (os) context.os = os;
  const locale = clip(options.locale ?? resolved.locale);
  if (locale) context.locale = locale;
  const timezone = clip(options.timezone ?? resolved.timeZone);
  if (timezone) context.timezone = timezone;
  return context;
}

// uuidv4 prefers the platform's CSPRNG. Hermes ships no crypto global, so without a
// polyfill such as react-native-get-random-values it falls back to Math.random, which is
// unique enough for event ids but not unpredictable.
export function uuidv4(): string {
  const crypto = (globalThis as { crypto?: Crypto }).crypto;
  if (typeof crypto?.randomUUID === "function") return crypto.randomUUID();
  const bytes = new Uint8Array(16);
  if (typeof crypto?.getRandomValues === "function") crypto.getRandomValues(bytes);
  else for (let i = 0; i < 16; i++) bytes[i] = Math.floor(Math.random() * 256);
  bytes[6] = (bytes[6] & 15) | 64;
  bytes[8] = (bytes[8] & 63) | 128;
  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}
