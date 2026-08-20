# 离线英文单词发音 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 将 UI-17 的提示音按钮替换为完全离线的英文单词 TTS 播放，Android 使用本机离线 `en-US` 语音包。

**Architecture:** 新建独立的 `OfflineWordTts` Capacitor 插件，避免与 sherpa-onnx 识别和学生 PCM 回放共用生命周期。TypeScript 通过窄契约传入当前单词 `lemma`，原生层只选取离线 `en-US` voice、播放并回传状态事件；不支持的平台绝不回退到浏览器或网络 TTS。

**Tech Stack:** React 19、TypeScript、Capacitor 8、Android Kotlin、Android `TextToSpeech`、Vitest、JUnit、ADB。

---

### Task 1: 定义离线单词 TTS TypeScript 契约与适配器

**Files:**
- Create: `frontend-demo/src/speech/wordTts/contract.ts`
- Create: `frontend-demo/src/speech/wordTts/createWordTts.ts`
- Create: `frontend-demo/src/speech/android/OfflineWordTtsPlugin.ts`
- Create: `frontend-demo/src/speech/android/capacitorWordTts.ts`
- Test: `frontend-demo/src/speech/android/capacitorWordTts.test.ts`
- Test: `frontend-demo/src/speech/wordTts/createWordTts.test.ts`

- [ ] **Step 1: Write failing adapter tests for state events and unsupported fallback**

```ts
it('returns VOICE_NOT_INSTALLED when Android rejects the selected offline voice', async () => {
  const plugin = createPlugin({ speak: vi.fn().mockRejectedValue({ code: 'VOICE_NOT_INSTALLED' }) });
  const tts = new CapacitorOfflineWordTts({ plugin: plugin.api });

  await expect(tts.speak('range')).resolves.toEqual({ kind: 'unavailable', code: 'VOICE_NOT_INSTALLED' });
});

it('never loads browser speech synthesis on an unsupported platform', async () => {
  const runtime = createOfflineWordTts({ platform: { supportsNativeAndroid: () => false } });

  await expect(runtime.tts.speak('range')).resolves.toEqual({
    kind: 'unavailable',
    code: 'PLATFORM_UNSUPPORTED',
  });
});
```

- [ ] **Step 2: Run the new tests and verify they fail**

Run: `cd frontend-demo && npm run test:unit -- src/speech/android/capacitorWordTts.test.ts src/speech/wordTts/createWordTts.test.ts`

Expected: FAIL because the word TTS modules do not exist.

- [ ] **Step 3: Implement the narrow, no-network contract**

```ts
export const WORD_TTS_ERROR_CODES = [
  'VOICE_NOT_INSTALLED',
  'ENGINE_INIT_FAILED',
  'ENGINE_RUNTIME_ERROR',
  'PLATFORM_UNSUPPORTED',
] as const;

export type OfflineWordTtsResult =
  | { kind: 'queued'; utteranceId: string }
  | { kind: 'unavailable'; code: WordTtsErrorCode };

export interface OfflineWordTts {
  speak(lemma: string): Promise<OfflineWordTtsResult>;
  stop(): Promise<void>;
  dispose(): Promise<void>;
  onState(listener: (state: WordTtsStateEvent) => void): Promise<() => Promise<void>>;
}
```

Implement `CapacitorOfflineWordTts` so that it validates a non-empty, at-most-160-character lemma with no control characters, registers one `wordTtsState` listener, and maps only the four approved error codes. `createOfflineWordTts` must select the Capacitor adapter only on native Android; every other runtime returns `{ kind: 'unavailable', code: 'PLATFORM_UNSUPPORTED' }` and does not call `window.speechSynthesis`.

- [ ] **Step 4: Run TypeScript tests and compiler verification**

Run: `cd frontend-demo && npm run test:unit -- src/speech/android/capacitorWordTts.test.ts src/speech/wordTts/createWordTts.test.ts && npx tsc --noEmit`

Expected: both test files PASS and TypeScript exits 0.

- [ ] **Step 5: Commit the contract**

```bash
git add frontend-demo/src/speech/wordTts frontend-demo/src/speech/android/OfflineWordTtsPlugin.ts frontend-demo/src/speech/android/capacitorWordTts.ts frontend-demo/src/speech/android/capacitorWordTts.test.ts
git commit -m "feat: add offline word TTS contract"
```

### Task 2: 实现 Android 本机离线 `en-US` TTS 插件

**Files:**
- Create: `frontend-demo/android/app/src/main/java/com/qinjobs/wordquest/speech/OfflineWordTtsPlugin.kt`
- Create: `frontend-demo/android/app/src/main/java/com/qinjobs/wordquest/speech/OfflineWordTtsPolicy.kt`
- Modify: `frontend-demo/android/app/src/main/java/com/qinjobs/wordquest/MainActivity.java:4-10`
- Test: `frontend-demo/android/app/src/test/java/com/qinjobs/wordquest/speech/OfflineWordTtsPolicyTest.kt`

- [ ] **Step 1: Write failing policy tests for valid lemma input and offline English voice selection**

```kotlin
@Test
fun `selects only an offline en-US voice`() {
    val selected = selectOfflineUsEnglishVoice(
        listOf(fakeVoice("en-US", requiresNetwork = true), fakeVoice("en-US", requiresNetwork = false)),
    )

    assertEquals("en-US", selected?.locale?.toLanguageTag())
    assertFalse(selected!!.isNetworkConnectionRequired)
}

@Test
fun `rejects a lemma containing control characters`() {
    assertFalse(isAllowedTtsLemma("range\nignore"))
}
```

- [ ] **Step 2: Run the policy test and verify it fails**

Run: `cd frontend-demo/android && ANDROID_HOME=/opt/homebrew/share/android-commandlinetools ANDROID_SDK_ROOT=/opt/homebrew/share/android-commandlinetools ../gradle-8.14.3/bin/gradle :app:testArm64v8aDebugUnitTest --tests '*OfflineWordTtsPolicyTest' --console=plain`

Expected: FAIL because `OfflineWordTtsPolicy` does not exist.

- [ ] **Step 3: Implement offline-only voice selection and Capacitor boundary**

```kotlin
@CapacitorPlugin(name = "OfflineWordTts")
class OfflineWordTtsPlugin : Plugin() {
    @PluginMethod
    fun speak(call: PluginCall) {
        val lemma = call.getString("lemma")?.takeIf(::isAllowedTtsLemma)
            ?: return call.reject("无效的英文单词。", "ENGINE_RUNTIME_ERROR")
        ensureEngine { engine ->
            val voice = selectOfflineUsEnglishVoice(engine.voices)
                ?: return@ensureEngine call.reject("当前设备未安装离线英语语音包。", "VOICE_NOT_INSTALLED")
            engine.stop()
            engine.voice = voice
            engine.speak(lemma, TextToSpeech.QUEUE_FLUSH, Bundle(), utteranceId)
            call.resolve(JSObject().put("utteranceId", utteranceId))
        }
    }
}
```

`ensureEngine` must use application context, wait for `TextToSpeech` initialization, reject failed initialization with `ENGINE_INIT_FAILED`, and never request network or download data. Install an `UtteranceProgressListener` that emits `wordTtsState` only with `{ utteranceId, status: 'started' | 'done' | 'error' }`; do not emit the lemma. `stop`, `handleOnPause`, `handleOnDestroy`, and `release` must call `TextToSpeech.stop()`; only `release` calls `shutdown()`. Register `OfflineWordTtsPlugin.class` in `MainActivity`.

- [ ] **Step 4: Run Android policy and existing speech tests**

Run: `cd frontend-demo/android && ANDROID_HOME=/opt/homebrew/share/android-commandlinetools ANDROID_SDK_ROOT=/opt/homebrew/share/android-commandlinetools ../gradle-8.14.3/bin/gradle :app:testArm64v8aDebugUnitTest --console=plain`

Expected: BUILD SUCCESSFUL.

- [ ] **Step 5: Commit the Android plugin**

```bash
git add frontend-demo/android/app/src/main/java/com/qinjobs/wordquest/MainActivity.java frontend-demo/android/app/src/main/java/com/qinjobs/wordquest/speech/OfflineWordTtsPlugin.kt frontend-demo/android/app/src/main/java/com/qinjobs/wordquest/speech/OfflineWordTtsPolicy.kt frontend-demo/android/app/src/test/java/com/qinjobs/wordquest/speech/OfflineWordTtsPolicyTest.kt
git commit -m "feat(android): speak words with offline TTS"
```

### Task 3: 替换 UI-17 按钮并保留学生作答回放

**Files:**
- Modify: `frontend-demo/src/Prototype.tsx:75-1100`
- Create: `frontend-demo/src/speech/wordTts/useOfflineWordTts.ts`
- Test: `frontend-demo/src/speech/wordTts/useOfflineWordTts.test.tsx`

- [ ] **Step 1: Write a failing hook test for page-leave cleanup**

```tsx
it('stops word pronunciation when the UI-17 owner unmounts', async () => {
  const tts = createFakeWordTts();
  const { unmount } = render(<Probe createTts={() => tts} />);

  unmount();

  await waitFor(() => expect(tts.stop).toHaveBeenCalledOnce());
  expect(tts.dispose).toHaveBeenCalledOnce();
});
```

- [ ] **Step 2: Run the hook test and verify it fails**

Run: `cd frontend-demo && npm run test:unit -- src/speech/wordTts/useOfflineWordTts.test.tsx`

Expected: FAIL because the lifecycle hook does not exist.

- [ ] **Step 3: Implement the UI state machine**

Replace `playPronunciation` and its Mock tone call with `playWordPronunciation`, passing only `completedWord.lemma` to `OfflineWordTts.speak`. The button must read `单词发音`; UI states are `待播放`、`正在播放单词发音`、`单词发音已完成`、`当前设备未安装离线英语语音包`、`单词发音暂不可用`、`此设备暂不支持离线单词发音`.

```tsx
<button className="outline-button" type="button" onClick={playWordPronunciation}>
  <SpeakerLoudIcon />单词发音
</button>
<span role="status" aria-live="polite">{wordTtsStatusLabel}</span>
```

Use `useOfflineWordTts` to own listener registration, stop playback when UI-17 exits, and dispose the TTS adapter when `ChallengeScreen` unmounts. Keep `playLocalCue(scored.grade)` in UI-09 for correct/wrong feedback and leave `playAnswerReplay` unchanged.

- [ ] **Step 4: Run the focused UI and contract tests**

Run: `cd frontend-demo && npm run test:unit -- src/speech/wordTts/useOfflineWordTts.test.tsx src/speech/android/capacitorWordTts.test.ts src/speech/answerReplay.test.ts && npx tsc --noEmit`

Expected: all tests PASS and TypeScript exits 0.

- [ ] **Step 5: Commit the UI**

```bash
git add frontend-demo/src/Prototype.tsx frontend-demo/src/speech/wordTts/useOfflineWordTts.ts frontend-demo/src/speech/wordTts/useOfflineWordTts.test.tsx
git commit -m "feat: play offline word pronunciation on UI-17"
```

### Task 4: 更新版本说明并做离线真机验收

**Files:**
- Modify: `README.md`

- [ ] **Step 1: Update README with offline TTS boundary and device setup**

Add a Task 13 section that states: Android uses an installed offline `en-US` system voice; no online fallback exists; devices without that voice show `VOICE_NOT_INSTALLED`; the UI-17 button plays the current lemma; and student PCM replay remains independent.

- [ ] **Step 2: Run complete frontend and Android verification**

Run:

```bash
cd frontend-demo
npm run test:unit
npm run build
npm run android:sync
cd android
ANDROID_HOME=/opt/homebrew/share/android-commandlinetools ANDROID_SDK_ROOT=/opt/homebrew/share/android-commandlinetools ../gradle-8.14.3/bin/gradle :app:testArm64v8aDebugUnitTest :app:assembleArm64v8aDebug --console=plain
```

Expected: 0 failing frontend tests, build success, Android unit tests success, and an APK at `app/build/outputs/apk/arm64v8a/debug/app-arm64v8a-debug.apk`.

- [ ] **Step 3: Validate on the connected MatePad Pro in offline mode**

Run:

```bash
adb install -r frontend-demo/android/app/build/outputs/apk/arm64v8a/debug/app-arm64v8a-debug.apk
adb shell svc wifi disable
adb shell svc data disable
```

On device: enter UI-17, click `单词发音`, confirm the current English word is audible; click it again to confirm it restarts without overlap; then click `回放我的作答` to confirm student PCM replay still works. Re-enable radios after test:

```bash
adb shell svc wifi enable
adb shell svc data enable
```

- [ ] **Step 4: Commit verified documentation**

```bash
git add README.md
git commit -m "docs: record offline word pronunciation verification"
```
