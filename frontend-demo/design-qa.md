# Word Quest Tablet Landscape Design QA

## Review metadata

- Date: 2026-08-02 (Asia/Shanghai)
- Review URL: `http://127.0.0.1:4173/?review=1`
- Business-flow URL: `http://127.0.0.1:4173/`
- Error-fixture queries: `?mockSpeech=no-speech`, `?mockSpeech=unavailable`, `?mockAudio=blocked`
- Browser: Chromium through Playwright CLI, headed
- Capture viewport: 1400 x 1000 CSS px, DPR 1
- Responsive viewport: 1024 x 600 CSS px
- Portrait guard viewport: 600 x 1024 CSS px
- Presets:
  - `ipad-landscape`: iOS, exact `tablet-screen` client size 1180 x 820
  - `android-tablet`: Android, exact `tablet-screen` client size 1280 x 800

## Scope and result

| Surface | iPad Landscape | Android Tablet | Result |
|---|---:|---:|---|
| UI-02 account login | 1180 x 820 | 1280 x 800 | Passed |
| UI-04 library selection | 1180 x 820 | 1280 x 800 | Passed |
| UI-08 30-word preview | 1180 x 820 | 1280 x 800 | Passed |
| UI-09 offline answer, idle | 1180 x 820 | 1280 x 800 | Passed |
| UI-09 correct feedback | 1180 x 820 | 1280 x 800 | Passed |
| UI-09 wrong feedback | 1180 x 820 | 1280 x 800 | Passed |
| UI-17 standard answer | 1180 x 820 | 1280 x 800 | Passed |
| UI-18 30-word report | 1180 x 820 | 1280 x 800 | Passed |

All six core screens were checked on both presets. No content clipping, horizontal overflow, overlapping controls, unreadable labels, or missing actions were found. UI-08 renders all 30 word cells clearly. At 1024 x 600 the scaled device frame remains fully visible, and the UI-09 `作答` / `不会` bounding boxes do not overlap. At 600 x 1024 the app is replaced by `请旋转设备横屏使用`.

## Catalog and interaction checks

- All 37 entries in `SCREEN_CATALOG` are reachable on both tablet presets.
- Each screen reports the expected current UI ID and title.
- For every catalog screen, `tablet-screen`, `mobile-scroll`, and content overflow are at most 1 CSS px.
- Every visible in-screen button has a CSS border-box width and height of at least 44 px.
- Historical UI-03/UI-05/UI-06 and UI-10 through UI-16 remain catalog-only; the account-login business path visits only UI-02 -> UI-04 -> UI-08 -> UI-09.
- Refresh restoration, the 30-word invariant, immutable direct-review fixtures, voice preview, no-speech/unavailable/audio-blocked paths, duplicate answer suppression, and reduced motion are covered.
- BASE UI-23/UI-24 form state, visible tablet keyboard, hidden/restored root navigation, and UI-24 primary-action keyboard clearance are covered on both presets.

## Offline and Mock boundary

- UI-09 explicitly says `离线语音模拟` and `LOCAL MOCK · 不访问麦克风或网络`.
- UI-32 explicitly says the result is a local Mock and does not access hardware permissions.
- A real completed answer produced zero `navigator.mediaDevices.getUserMedia` calls, zero Web Speech accesses, and zero non-local HTTP(S) requests.
- No screen claims live ASR, live STT, live AI scoring, or live cloud sync.
- No phone-number, OTP, phone-frame, five-word-page, or ten-word-level copy remains in the current business path.

## Visual evidence

以下为本地未跟踪 QA 证据，保留于当前工作副本，不随仓库分发。证据目录 `output/playwright/task9/` 及下列路径仍可在本 worktree 直接核验。

- iPad core: `ipad-ui-02.png`, `ipad-ui-04.png`, `ipad-ui-08.png`, `ipad-ui-09.png`, `ipad-ui-17.png`, `ipad-ui-18.png`
- Android core: `android-ui-02.png`, `android-ui-04.png`, `android-ui-08.png`, `android-ui-09.png`, `android-ui-17.png`, `android-ui-18.png`
- iPad answer states: `ipad-ui09-correct.png`, `ipad-ui09-wrong.png`
- Android answer states: `android-ui09-correct.png`, `android-ui09-wrong.png`

Each screenshot was opened at original resolution and inspected. The correct/wrong overlays remain centered inside the active card, preserve the word carousel context, and do not cover the header, progress indicator, speech disclosure, or answer controls.

## Findings and fixes

- First headed load exposed a P2 console error from a missing `/favicon.ico` request.
  - Regression RED: embedded favicon test failed because no icon element existed.
  - Fix: `Prototype.tsx` installs an embedded local SVG favicon before the browser fallback request.
  - Regression GREEN: the test passed; a fresh headed browser session reported `Errors: 0, Warnings: 0`.
- The expected `mockSpeech=unavailable` fixture previously emitted `console.error` even though the UI handled it safely.
  - Regression RED: console error capture received `Offline speech Mock fixture unavailable`.
  - Fix: keep the visible retry-safe alert without logging the expected deterministic fixture as a runtime error.
  - Regression GREEN: console and page error arrays are empty.

## Severity gate

- P0: 0
- P1: 0
- P2: 0
- P3: 0 actionable findings

## Verification

- `npm run check:runtime`: 28 protected files passed.
- `npm run test:unit`: 12 files, 168 tests passed.
- `npm run test:sites`: 4 passed, 0 failed.
- `npm run test:e2e`: 59 passed, 0 failed.
- `npm run build`: 521 modules transformed; Sites output prepared.
- Non-blocking warning: the 552.94 kB minified JavaScript chunk exceeds Vite's 500 kB advisory threshold.

final result: passed
