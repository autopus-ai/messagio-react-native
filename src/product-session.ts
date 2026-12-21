// Product activity only: do not read native views, navigation parameters or user input.
// A new client, reset or consent withdrawal discards this in-memory state.
export type ProductEvent = "app.opened" | "app.backgrounded" | "screen.viewed" | "element.clicked";
type Emit = (event: string, properties?: Record<string, string>) => Promise<void>;

export class ProductSession {
  private lastActivity?: number;
  private lastScreen?: string;
  private foreground = false;

  async record(event: ProductEvent, key: string | undefined, now: number, emit: Emit) {
    if (event === "app.backgrounded") {
      if (!this.foreground) return;
      this.foreground = false;
      this.lastScreen = undefined;
      return emit(event);
    }
    const expired = this.lastActivity === undefined || now < this.lastActivity || now - this.lastActivity >= 1_800_000;
    let properties: Record<string, string> | undefined;
    if (event === "app.opened") {
      if (this.foreground && !expired) return;
      this.lastScreen = undefined;
    } else {
      if (typeof key !== "string" || !/^[a-z][a-z0-9_.-]{0,63}$/.test(key) || /[0-9]{6}/.test(key)) return;
      if (event === "screen.viewed") {
        if (!expired && key === this.lastScreen) return;
        this.lastScreen = key;
        properties = { screen_key: key };
      } else {
        if (expired) this.lastScreen = undefined;
        properties = { element_key: key };
      }
    }
    this.foreground = true;
    this.lastActivity = now;
    if (expired) await emit("session.started");
    await emit(event, properties);
  }
}
