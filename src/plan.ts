import { byteLength, isStale, splitBatch, validateItem } from "@messagio/sdk-browser/core";
import type { Entry, Item } from "./queue";
import type { Diagnostic } from "./types";

export const MAX_ITEMS = 100;
export const MAX_BYTES = 65536;

export interface Identity {
  token: string;
  sub: string;
}

// One request's worth of work, decided from the queue right before sending.
export interface Plan {
  drop: Set<string>;
  entries: Entry[];
  body: string;
}

export function stripIdentity({ user_id, traits, ...rest }: Item): Item {
  return rest;
}

// makePlan drops what the server could only reject (too old, invalid, oversize), strips
// identity the current token cannot vouch for, and cuts the first contract-sized batch.
export function makePlan(queued: Entry[], identity: Identity | null, now: number, report: (d: Diagnostic) => void): Plan {
  const drop = new Set<string>();
  const candidates: Array<{ entry: Entry; item: Item }> = [];
  for (const entry of queued) {
    const id: string = entry.item.event_id;
    let item: Item = { ...entry.item };
    if (typeof item.user_id === "string" && item.user_id !== identity?.sub) item = stripIdentity(item);
    else if (!("user_id" in item)) delete item.traits;
    // An identify left with nothing to say after stripping is not worth a request.
    if (item.type === "identify" && !("traits" in item) && !("consent" in item) && !("user_id" in item)) {
      drop.add(id);
      continue;
    }
    if (isStale(now, Date.parse(item.timestamp))) {
      drop.add(id);
      report({ code: "dropped_too_old", eventId: id });
      continue;
    }
    const code = validateItem(item, true, identity !== null);
    if (code) {
      drop.add(id);
      report({ code: "item_invalid", eventId: id, detail: code });
      continue;
    }
    candidates.push({ entry, item });
  }
  const sentAt = new Date(now).toISOString();
  const needsToken = identity !== null && candidates.some(({ item }) => "user_id" in item);
  const envelope = { batch: [] as Item[], sent_at: sentAt, ...(needsToken ? { identity_token: identity.token } : {}) };
  const sizes = candidates.map(({ item }) => byteLength(JSON.stringify(item)));
  const { chunks, oversize } = splitBatch(sizes, MAX_ITEMS, MAX_BYTES, byteLength(JSON.stringify(envelope)));
  for (const index of oversize) {
    const id: string = candidates[index].entry.item.event_id;
    drop.add(id);
    report({ code: "item_too_large", eventId: id });
  }
  const first = (chunks[0] ?? []).map((index) => candidates[index]);
  return {
    drop,
    entries: first.map(({ entry }) => entry),
    body: JSON.stringify({ ...envelope, batch: first.map(({ item }) => item) }),
  };
}
