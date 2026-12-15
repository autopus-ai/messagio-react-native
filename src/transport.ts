import { isRetryable as isRetryableStatus } from "@messagio/sdk-browser/core";

// One CIG04 request. A native app has no CORS to work around, so the body goes out as
// application/json with the app id header the server checks against allowed_app_ids.
export interface SendResult {
  // 0 means the request never got an answer (offline, DNS, timeout).
  status: number;
  code: string | null;
  retryAfterMs: number;
  // Per-item rejections of a 2xx answer; those items are gone either way.
  rejected: Array<{ index: number; code: string }>;
}

export interface Request {
  url: string;
  appId: string;
  body: string;
  timeoutMs: number;
}

const OFFLINE: SendResult = { status: 0, code: null, retryAfterMs: 0, rejected: [] };

export async function post(fetcher: typeof fetch, request: Request): Promise<SendResult> {
  const controller = typeof AbortController === "function" ? new AbortController() : null;
  const timer = setTimeout(() => controller?.abort(), request.timeoutMs);
  let response: Response;
  let answer: any = null;
  try {
    response = await fetcher(request.url, {
      method: "POST",
      body: request.body,
      headers: { "Content-Type": "application/json", "Msgmcp-App-Id": request.appId },
      signal: controller?.signal,
    });
    try {
      answer = await response.json();
    } catch {
      answer = null;
    }
  } catch {
    return OFFLINE;
  } finally {
    clearTimeout(timer);
  }
  const retryAfter = Number(response.headers.get("Retry-After"));
  const rejected = Array.isArray(answer?.rejected)
    ? answer.rejected
        .filter((entry: any) => entry && typeof entry.code === "string")
        .map((entry: any) => ({ index: Number(entry.index), code: entry.code }))
    : [];
  const code = typeof answer?.error?.code === "string" ? answer.error.code : null;
  return { status: response.status, code, retryAfterMs: retryAfter > 0 ? retryAfter * 1000 : 0, rejected };
}

// isRetryable follows x-sdk-guidance.retry_statuses through the shared core rule: network
// failures, 5xx and a time-bound 429; profile_cap_reached is final.
export function isRetryable(result: SendResult) {
  return isRetryableStatus(result.status, result.code);
}
