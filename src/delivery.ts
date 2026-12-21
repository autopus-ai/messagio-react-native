import { backoffDelay, QUIET_CODES } from "@messagio/sdk-browser/core";
import { makePlan, stripIdentity, type Identity, type Plan } from "./plan";
import type { Entry, Queue } from "./queue";
import { isRetryable, post, type SendResult } from "./transport";
import type { Diagnostic } from "./types";

export interface DeliveryState {
  attempt: number;
  backoffUntil: number;
  retryTimer: ReturnType<typeof setTimeout> | null;
  // Quiet server codes already reported this session; each is reported once.
  reported: Set<string>;
}

export interface Delivery {
  queue: Queue;
  state: DeliveryState;
  now: () => number;
  random: () => number;
  report: (diagnostic: Diagnostic) => void;
  identity: () => Identity | null;
  forgetToken: () => void;
  send: { fetcher: typeof fetch; url: string; appId: string; timeoutMs: number };
  retry: (delayMs: number) => ReturnType<typeof setTimeout>;
  active: () => boolean;
}

// deliver sends the queue in contract-sized batches until it is empty, a batch must wait for
// a retry, or consent is withdrawn. Each batch is planned right before it is sent, so a token
// forgotten after a 401 never rides along with the next one.
export async function deliver(run: Delivery) {
  while (run.active() && run.queue.length) {
    const plan = makePlan(run.queue.entries, run.identity(), run.now(), run.report);
    run.queue.remove(plan.drop);
    if (!plan.entries.length) {
      if (plan.drop.size) continue;
      return;
    }
    // Planning can report a diagnostic that synchronously revokes consent.
    if (!run.active()) return;
    const result = await post(run.send.fetcher, { ...run.send, body: plan.body });
    if (!run.active() || !apply(run, plan, result)) return;
  }
}

// apply handles one answer and returns false when the loop must stop and wait for a retry.
function apply(run: Delivery, plan: Plan, result: SendResult): boolean {
  const ids = new Set(plan.entries.map((entry) => entry.item.event_id as string));
  if (result.status >= 200 && result.status < 300) {
    run.state.attempt = 0;
    run.state.backoffUntil = 0;
    run.queue.remove(ids);
    rejected(run, plan.entries, result.rejected);
    return true;
  }
  if (result.status === 401 && result.code === "identity_token_invalid") {
    run.report({ code: "identity_token_rejected" });
    run.forgetToken();
    // Re-queue each item once without identity so it still reaches the anonymous profile.
    run.queue.remove(new Set(plan.entries.filter((entry) => entry.retried).map((entry) => entry.item.event_id)));
    run.queue.replace(plan.entries.filter((entry) => !entry.retried).map((entry): Entry => ({ item: stripIdentity(entry.item), retried: true })));
    return true;
  }
  if (isRetryable(result)) {
    const delay = backoffDelay(run.state.attempt++, run.random(), result.retryAfterMs);
    run.state.backoffUntil = run.now() + delay;
    run.report({ code: "retry_scheduled", detail: { attempt: run.state.attempt, delayMs: delay } });
    run.state.retryTimer = run.retry(delay);
    return false;
  }
  run.queue.remove(ids);
  run.report({ code: "batch_dropped", detail: { status: result.status, code: result.code, count: ids.size } });
  return true;
}

// Rejected items already left the queue and are never retried. Quiet codes are the person's
// choice or need a console change, so each is reported once; anything else every time.
function rejected(run: Delivery, entries: Entry[], answers: SendResult["rejected"]) {
  for (const { index, code } of answers) {
    const eventId = entries[index]?.item.event_id;
    if (!QUIET_CODES.includes(code)) run.report({ code: "item_rejected", eventId, detail: code });
    else if (!run.state.reported.has(code)) {
      run.state.reported.add(code);
      run.report({ code: "server_dropped", detail: code });
    }
  }
}
