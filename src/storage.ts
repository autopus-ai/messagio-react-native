import type { KeyValueStorage } from "./types";

// The same keys as the browser SDK, so a shared storage namespace reads the same way.
export const KEYS = { anonymousId: "msgmcp:aid", queue: "msgmcp:q", consent: "msgmcp:consent", token: "msgmcp:tok" };

export function memoryStorage(): KeyValueStorage {
  const values = new Map<string, string>();
  return {
    getItem: async (key) => values.get(key) ?? null,
    setItem: async (key, value) => void values.set(key, value),
    removeItem: async (key) => void values.delete(key),
  };
}

// Persister keeps the in-memory state authoritative and writes behind it. Writes to one key
// coalesce to the latest value and run one at a time, so a burst of track calls costs one
// AsyncStorage write per key instead of one per event, and an older value never lands last.
export class Persister {
  private readonly pending = new Map<string, string | null>();
  private running: Promise<void> | null = null;

  constructor(private readonly storage: KeyValueStorage, private readonly fail: (detail: string) => void) {}

  async read(key: string): Promise<string | null> {
    if (this.pending.has(key)) return this.pending.get(key) ?? null;
    try {
      return await this.storage.getItem(key);
    } catch (error) {
      this.fail(`read ${key} failed: ${String(error)}`);
      return null;
    }
  }

  set(key: string, value: string) {
    this.pending.set(key, value);
    this.kick();
  }

  remove(key: string) {
    this.pending.set(key, null);
    this.kick();
  }

  // settled resolves once every write requested so far has reached the storage.
  async settled(): Promise<void> {
    while (this.running) await this.running;
  }

  private kick() {
    if (this.running) return;
    this.running = this.drain().finally(() => {
      this.running = null;
      if (this.pending.size) this.kick();
    });
  }

  private async drain() {
    for (const [key, value] of this.pending) {
      this.pending.delete(key);
      try {
        await (value === null ? this.storage.removeItem(key) : this.storage.setItem(key, value));
      } catch (error) {
        this.fail(`write ${key} failed: ${String(error)}`);
      }
    }
  }
}
