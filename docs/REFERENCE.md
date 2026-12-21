# @messagio/sdk-react-native

[설치 안내 · Installation](../README.md)

메시지오 CRM 이벤트 수집(`POST /v1/client/batch`)을 위한 React Native SDK입니다. 네이티브
모듈 없이 순수 TypeScript로 동작하며, 공개 키(`pk_…`)로 이벤트와 식별 정보만 보냅니다.
The React Native SDK for Messagio CRM event ingest (`POST /v1/client/batch`). Pure
TypeScript, no native module; it sends events and identity with a publishable key only.

- 연동 안내 / Integration guide: [Messagio developer guide](https://messag.io/developers)
- 요구 사항 / Requires: React Native 0.74+ (Hermes `atob`, `TextEncoder`)
- 검증 규칙 / Rules: 항목 검증·시계 보정·배치 분할·백오프·identity token 검사는
  `@messagio/sdk-browser/core`를 그대로 번들합니다 / item validation, clock window, batch split,
  backoff and token inspection are bundled from `@messagio/sdk-browser/core`, the same module the
  browser SDK ships.

> **상태 / Status:** 이 패키지는 계약과 공유
> 벡터에 맞춰 Node(vitest)의 로컬 테스트만 통과했으며, 실제 기기·Hermes·Metro 번들·실제 서버를
> 상대로는 검증하지 않았습니다.
>
> This package passes local tests only
> (vitest on Node, against the contract and the shared vectors); it has not run on a device,
> under Hermes, through Metro, or against a real server.

---

## 한국어 빠른 시작

### 1. 설치

위 설치 안내에서 앱에 SDK를 추가하세요.

### 2. 초기화

```ts
import AsyncStorage from "@react-native-async-storage/async-storage";
import { init } from "@messagio/sdk-react-native";

const cdp = init({
  key: "pk_0123456789abcdef0123456789abcdef",
  appId: "com.example.shop",        // 필수: iOS 번들 ID 또는 Android 패키지 이름
  storage: AsyncStorage,            // 생략하면 메모리에만 보관합니다
  appVersion: "1.4.0",
  onDiagnostic: (d) => console.debug("msgmcp", d.code, d.detail),
});
```

`appId`는 `Msgmcp-App-Id` 헤더와 `context.app.id`로 전송되며 키의 `allowed_app_ids`에 등록돼
있어야 합니다. 순수 JS로는 번들 ID를 읽을 수 없으므로 직접 넣거나, 이미
[`react-native-device-info`](https://github.com/react-native-device-info/react-native-device-info)를
쓰고 있다면 `appId: DeviceInfo.getBundleId()`, `appVersion: DeviceInfo.getVersion()`,
`appBuild: DeviceInfo.getBuildNumber()`처럼 넘기세요(SDK는 이 패키지에 의존하지 않습니다).
`init`은 `AppState`(백그라운드 전환 시 전송)와 `Platform`(OS 이름·버전)을 자동으로 연결합니다.

### 3. 동의

```ts
cdp.setConsent({ analytics: true });                   // 저장과 전송을 시작합니다
cdp.setConsent({ analytics: true, marketing: false }); // 마케팅 수신 거부(DENIED)도 함께 보냅니다
cdp.setConsent({ analytics: false });                  // 큐와 저장된 식별 정보를 지우고 수집을 멈춥니다
```

동의 전(pending)에는 이벤트·익명 ID·토큰을 메모리에만 두고 저장소에 아무것도 쓰지 않으며 전송하지
않습니다. 공개 키로는 마케팅 동의 GRANTED를 보낼 수 없습니다.

### 4. 이벤트와 식별

```ts
cdp.track("product.view", { sku: "A-100", price: 12000 });
cdp.identify("user-42", { token: tokenFromYourBackend, traits: { plan: "pro" } });
cdp.reset(); // 로그아웃: 새 익명 ID, 토큰과 큐 삭제
```

이벤트 이름은 `^[a-z][a-z0-9_.:]{0,63}$`이고 숫자 6자리 이상 연속은 안 됩니다. 규칙에 맞지 않는
이벤트는 로컬에서 버리고 `item_invalid`로 알립니다. identity token은 반드시 고객사 백엔드가
워크스페이스 identity secret으로 서명해야 하며, 앱에 secret을 넣으면 안 됩니다.

### 5. 제품 행동 분석 켜기 (선택)

초기화할 때 `init({ key, appId, productAnalytics: true })`를 사용하세요. 기본값은 꺼짐입니다.
앱에서 분석 동의를 확인한 뒤에만 다음과 같이 호출합니다.

```ts
cdp.setConsent({ analytics: true });
cdp.appOpened(); // 앱이 이미 전경에 있을 때
cdp.screenViewed("checkout"); // 실제 화면 전환 시
cdp.elementClicked("checkout.pay"); // 결제 버튼을 누를 때
```

`AppState`의 `active`와 `background` 상태 변경은 자동으로 연결됩니다.
직접 관리하는 경우 전경 진입 시 `appOpened()`, 배경 진입 시 `appBackgrounded()`를 호출하세요.
화면과 클릭은 앱에 미리 정한 키만 직접 전달합니다. 키는 영문 소문자로 시작하는 1~64자의
영문 소문자·숫자·점·밑줄·하이픈으로 제한하며, 연속된 숫자 6자리 이상은 거부합니다.
사용자 ID, URL, 입력값, 버튼 문구 등은 전달하지 마세요. 결제 버튼 클릭은 구매 완료와 별개입니다.

- 동의 전·거부 상태의 제품 행동은 버립니다. 동의 철회와 `reset()`은 세션과 화면 중복 기록을 초기화합니다.
- 첫 활동과 30분 이상 새 활동이 없었던 다음 활동 직전에 `session.started`를 한 번 기록합니다.
  세션은 메모리에서만 유지합니다. 일반 `track()` 호출은 이 시계를 갱신하지 않습니다.
- `app.opened`, `app.backgrounded`, `screen.viewed`(`screen_key`), `element.clicked`(`element_key`)가
  각 한 건입니다. 위의 예시는 새 세션에서 최대 네 건이며 배경 전환 시 한 건이 추가됩니다.
  같은 전경 상태나 화면이 반복 통지되면 한 번만 기록하고 실제 클릭은 매번 기록합니다.
  같은 행동을 `track()`으로 다시 보내면 중복 집계될 수 있습니다.

---

## English quick start

```ts
import AsyncStorage from "@react-native-async-storage/async-storage";
import { init } from "@messagio/sdk-react-native";

const cdp = init({ key: "pk_…", appId: "com.example.shop", storage: AsyncStorage });
cdp.setConsent({ analytics: true });
cdp.track("product.view", { sku: "A-100" });
cdp.identify("user-42", { token: tokenFromYourBackend, traits: { plan: "pro" } });
cdp.reset(); // on logout
```

- `appId` is required: it is sent as `Msgmcp-App-Id` and must be in the key's `allowed_app_ids`.
  Pure JS cannot read the bundle id; pass it yourself or, if the app already uses
  `react-native-device-info`, pass `DeviceInfo.getBundleId()` (no dependency is added).
- `storage` takes anything with AsyncStorage's `getItem`/`setItem`/`removeItem`; without it the
  SDK keeps state in memory only.
- `init` wires `AppState` (flush on `background`) and `Platform`. `new Msgmcp(options)` is the
  same client without that wiring, for hosts that supply `appState` and `platform` themselves.
- `flush()` returns a promise that settles after the attempt and its storage writes.

### Optional product analytics

Enable `productAnalytics: true` to record app foreground/background transitions after analytics consent.
Call `screenViewed("checkout")` on navigation and `elementClicked("checkout.pay")` on interaction.
Use fixed slugs without personal data. The SDK never inspects UI content. Consent is required before
the action. A new in-memory session adds one event on first activity and after 30 minutes of inactivity.
Set `appState: null` to observe your own lifecycle instead.

## Behaviour

| Area | Behaviour |
| --- | --- |
| Consent | pending: memory only, nothing written or sent; granted: anonymous id, token and queue persisted, sending starts, one `identify` with `consent.analytics GRANTED`; denied: queue, stored anonymous id and token deleted, later calls ignored |
| Queue | max 500 items (oldest dropped, `queue_overflow`); persisted as JSON under `msgmcp:q`, writes coalesced per key |
| Flush | every 5 s, at 20 queued events, on `AppState` `background`, and on `flush()`; batches cut by `splitBatch` (100 items, 65,536 bytes) |
| Retry | network errors, 5xx and 429 except `profile_cap_reached`; `min(60000, 1000·2^attempt)` ms with equal jitter, raised by `Retry-After`; other statuses drop the batch (`batch_dropped`) |
| Clock | items the server would reject `too_old` (30 days, or 34 days raw) are dropped locally |
| Identity | `user_id` only while the token has > 30 s left; `401 identity_token_invalid` forgets the token and re-queues the batch once without `user_id`/traits |
| Item results | quiet codes (`event_name_unregistered`, `invalid_event_id`, `dropped_consent`, `too_old`) reported once per code as `server_dropped`, others as `item_rejected`; never retried |
| Context | `library.name` is `msgmcp-ios` / `msgmcp-android` by platform (the names the server maps to its ios/android source), `library.version` `0.1.0+react-native`; app id/version/build, OS, locale, IANA time zone; no IP, user agent or device model |

## Unverified

- Real devices, Hermes and Metro. In particular Hermes `Date.parse` edge cases and the absence of
  `crypto.getRandomValues` (ids then fall back to `Math.random`; install
  `react-native-get-random-values` for CSPRNG ids).
- A background flush may be cut short by the OS: React Native cannot extend background time
  without a native module. Unsent events stay in the persisted queue for the next launch.
