import { AppState, Platform } from "react-native";
import { Msgmcp } from "./client";
import type { MsgmcpOptions } from "./types";

export { Msgmcp } from "./client";
export { VERSION } from "./context";
export { memoryStorage } from "./storage";
export type { AppStateLike, Consent, Diagnostic, DiagnosticCode, Json, KeyValueStorage, MsgmcpOptions } from "./types";

// init wires the React Native runtime: AppState flushes the queue when the app moves to the
// background, and Platform supplies the OS name and version for the item context. Options
// passed explicitly win, so tests and unusual hosts can replace either.
export function init(options: MsgmcpOptions): Msgmcp {
  return new Msgmcp({
    appState: AppState,
    platform: Platform.OS,
    osVersion: String(Platform.Version),
    ...options,
  });
}
