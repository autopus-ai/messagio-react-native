import { KEYS, type Persister } from "./storage";

export type Item = Record<string, any>;

// One queued wire item. retried marks an item already stripped and re-queued after a 401
// identity_token_invalid, so a second rejection drops it instead of looping.
export interface Entry {
  item: Item;
  retried?: boolean;
}

// The in-memory queue is authoritative. It is mirrored to storage only after analytics
// consent is granted, because a pending consent must leave no trace on the device.
export class Queue {
  entries: Entry[] = [];
  private persistent = false;

  constructor(
    private readonly store: Persister,
    private readonly limit: number,
    private readonly overflow: (dropped: number) => void,
  ) {}

  get length() {
    return this.entries.length;
  }

  // Loads what an earlier run persisted ahead of anything gathered in memory, then saves.
  async enablePersistence(restore: boolean) {
    if (this.persistent) return;
    // The client runs commands one at a time, so nothing mutates the queue during this read.
    // Only a previously granted launch may recover a pending disk mirror.
    const stored = restore ? await this.store.read(KEYS.queue) : null;
    this.persistent = true;
    let restored: Entry[] = [];
    try {
      const parsed = JSON.parse(stored ?? "[]");
      if (Array.isArray(parsed)) restored = parsed.filter((entry) => entry && typeof entry.item === "object" && entry.item);
    } catch {
      // A corrupt mirror is dropped rather than blocking every later event.
    }
    this.entries = restored.concat(this.entries);
    this.trim();
    this.save();
  }

  disablePersistence() {
    this.persistent = false;
    this.store.remove(KEYS.queue);
  }

  push(entry: Entry) {
    this.entries.push(entry);
    this.trim();
    this.save();
  }

  remove(ids: Set<string>) {
    if (!ids.size) return;
    this.entries = this.entries.filter((entry) => !ids.has(entry.item.event_id));
    this.save();
  }

  replace(updated: Entry[]) {
    const byId = new Map(updated.map((entry) => [entry.item.event_id, entry]));
    this.entries = this.entries.map((entry) => byId.get(entry.item.event_id) ?? entry);
    this.save();
  }

  clear() {
    this.entries = [];
    this.save();
  }

  private trim() {
    const excess = this.entries.length - this.limit;
    if (excess > 0) {
      this.entries.splice(0, excess);
      this.overflow(excess);
    }
  }

  private save() {
    if (this.persistent) this.store.set(KEYS.queue, JSON.stringify(this.entries));
  }
}
