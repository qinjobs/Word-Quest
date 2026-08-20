# 本题作答音频回放 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 在 Android 原生离线语音作答后，让学生只在当前题的 UI-17 结果页反复回放自己的录音；音频仅保留在进程内存，离题即清除。

**Architecture:** `AudioRecordSource` 将每个 16 kHz PCM 帧同时送给 sherpa-onnx 和进程内 `AttemptAudioStore`。`SherpaOnnxPlugin` 只向 WebView 暴露播放/清除控制方法和录音时长，实际 PCM 始终留在 Kotlin；UI-17 根据成功识别结果的 `replayDurationMs` 显示回放按钮，并在所有离题路径调用清除。

**Tech Stack:** React 19、TypeScript、Capacitor 8、Kotlin、Android `AudioRecord` / `AudioTrack`、JUnit 4、Vitest、Playwright。

---

## 文件结构

| 路径 | 职责 |
| --- | --- |
| `frontend-demo/android/app/src/main/java/com/qinjobs/wordquest/speech/AttemptAudioStore.kt` | 仅当前 session 的原始 PCM 缓冲、时长、零化和生命周期。 |
| `frontend-demo/android/app/src/main/java/com/qinjobs/wordquest/speech/AttemptAudioPlayer.kt` | `AudioTrack` 播放、停止、释放；不读写文件。 |
| `frontend-demo/android/app/src/main/java/com/qinjobs/wordquest/speech/AudioRecordSource.kt` | 在 PCM 转 FloatArray 前将一帧复制给 store。 |
| `frontend-demo/android/app/src/main/java/com/qinjobs/wordquest/speech/SherpaOnnxPlugin.kt` | session 打开/冻结/清理，以及 `playLastAttempt` / `clearLastAttempt` Capacitor 方法。 |
| `frontend-demo/src/speech/contract.ts` | 成功识别结果携带可选回放时长，识别器声明播放和清理方法。 |
| `frontend-demo/src/speech/android/SherpaOnnxPlugin.ts` | Capacitor bridge 的控制 API 与 `replayDurationMs` 事件类型。 |
| `frontend-demo/src/speech/android/capacitorRecognizer.ts` | 仅在原生成功识别时暴露回放时长，并转发播放/清理。 |
| `frontend-demo/src/speech/{mock,web,createRecognizer}.ts` | 浏览器/Mock 实现 no-op 回放，保证它们不会显示真实录音入口。 |
| `frontend-demo/src/Prototype.tsx` | UI-17 “回放我的作答（N.N 秒）”、播放状态和全部清理路径。 |

### Task 1: 进程内 PCM 存储及零化

**Files:**
- Create: `frontend-demo/android/app/src/main/java/com/qinjobs/wordquest/speech/AttemptAudioStore.kt`
- Create: `frontend-demo/android/app/src/test/java/com/qinjobs/wordquest/speech/AttemptAudioStoreTest.kt`

- [ ] **Step 1: 写入失败测试：只接受当前 session，且清空后不可回放**

```kotlin
@Test
fun `keeps only current session PCM and zeroes it when cleared`() {
    val store = AttemptAudioStore(sampleRateHz = 16_000)
    store.begin("session-a", maxDurationMs = 5_000)
    val originalFrame = shortArrayOf(100, -100)
    store.append("session-a", originalFrame)
    originalFrame[0] = 0
    store.append("session-b", shortArrayOf(7))

    assertEquals(2, store.snapshot("session-a")!!.samples.size)
    assertEquals(100, store.snapshot("session-a")!!.samples[0]) // fails until a defensive copy is implemented
    store.clear("session-a")
    assertNull(store.snapshot("session-a"))
}
```

- [ ] **Step 2: 运行测试确认失败**

Run: `cd frontend-demo/android && ./gradlew :app:testArm64v8aDebugUnitTest --tests '*AttemptAudioStoreTest'`

Expected: FAIL because `AttemptAudioStore` does not exist.

- [ ] **Step 3: 实现有限容量、session 隔离与零化**

```kotlin
internal class AttemptAudioStore(private val sampleRateHz: Int) : AutoCloseable {
    private val lock = Any()
    private var current: Attempt? = null

    fun begin(sessionId: String, maxDurationMs: Long) = synchronized(lock) {
        clearLocked()
        current = Attempt(sessionId, ShortArray((sampleRateHz * maxDurationMs / 1_000).toInt()))
    }

    fun append(sessionId: String, frame: ShortArray) = synchronized(lock) {
        val attempt = current?.takeIf { it.sessionId == sessionId } ?: return
        val writable = minOf(frame.size, attempt.samples.size - attempt.count)
        if (writable > 0) frame.copyInto(attempt.samples, attempt.count, 0, writable)
        attempt.count += writable
    }

    fun snapshot(sessionId: String): AttemptAudio? = synchronized(lock) {
        current?.takeIf { it.sessionId == sessionId && it.count > 0 }
            ?.let { AttemptAudio(it.samples.copyOf(it.count), it.count * 1_000L / sampleRateHz) }
    }

    fun clear(sessionId: String? = null) = synchronized(lock) {
        if (sessionId == null || current?.sessionId == sessionId) clearLocked()
    }

    override fun close() = clear()
}

internal data class AttemptAudio(val samples: ShortArray, val durationMs: Long)
```

`clearLocked()` 必须调用 `samples.fill(0)` 后删除 `current` 引用。`AttemptAudio` 只保存原始 `ShortArray` 和 `durationMs`，没有路径、Base64 或文件 API。

- [ ] **Step 4: 运行测试确认通过**

Run: `cd frontend-demo/android && ./gradlew :app:testArm64v8aDebugUnitTest --tests '*AttemptAudioStoreTest'`

Expected: PASS；追加验证容量限制为 80,000 个采样点（5 秒）和 `begin()` 自动清除上一个 session。

- [ ] **Step 5: 提交本任务**

```bash
git add -- frontend-demo/android/app/src/main/java/com/qinjobs/wordquest/speech/AttemptAudioStore.kt \
  frontend-demo/android/app/src/test/java/com/qinjobs/wordquest/speech/AttemptAudioStoreTest.kt
git commit -m "feat(android-asr): retain one answer in memory"
```

### Task 2: 原生 PCM 捕获与 AudioTrack 回放

**Files:**
- Create: `frontend-demo/android/app/src/main/java/com/qinjobs/wordquest/speech/AttemptAudioPlayer.kt`
- Create: `frontend-demo/android/app/src/test/java/com/qinjobs/wordquest/speech/AttemptAudioPlayerTest.kt`
- Modify: `frontend-demo/android/app/src/main/java/com/qinjobs/wordquest/speech/AudioRecordSource.kt:11-89`

- [ ] **Step 1: 写入失败测试：重复播放从头开始，停止后不可继续写入**

```kotlin
@Test
fun `restarts playback from sample zero on every request`() {
    val sink = RecordingPcmSink()
    val player = AttemptAudioPlayer { sink }
    val audio = AttemptAudio(shortArrayOf(1, 2, 3), durationMs = 0)

    player.play(audio)
    player.play(audio)

    assertEquals(listOf(shortArrayOf(1, 2, 3), shortArrayOf(1, 2, 3)), sink.writes)
    assertEquals(2, sink.startCalls)
}
```

- [ ] **Step 2: 运行测试确认失败**

Run: `cd frontend-demo/android && ./gradlew :app:testArm64v8aDebugUnitTest --tests '*AttemptAudioPlayerTest'`

Expected: FAIL because `AttemptAudioPlayer` does not exist.

- [ ] **Step 3: 实现 `AudioTrack` 播放器和帧观察器**

```kotlin
class AudioRecordSource(
    private val context: Context,
    private val onPcmFrame: (ShortArray) -> Unit = {},
) : PcmSource {
    override fun readFrame(): FloatArray? {
        val pcm = ShortArray(FRAME_SAMPLES)
        // 保留既有完整 read 循环与错误码。
        onPcmFrame(pcm.copyOf())
        return FloatArray(FRAME_SAMPLES) { index -> pcm[index] / PCM_NORMALIZER }
    }
}
```

`AttemptAudioPlayer` 通过可替换的 `PcmPlaybackSink` 测试；生产 sink 用 `AudioTrack` 的 `STREAM` 模式、16 kHz、单声道、`ENCODING_PCM_16BIT`。`play()` 先 `stop()` 旧 sink，再以 `audio.samples` 从索引 0 播放；`stop()` 与 `close()` 必须释放 `AudioTrack`。

- [ ] **Step 4: 运行测试确认通过**

Run: `cd frontend-demo/android && ./gradlew :app:testArm64v8aDebugUnitTest --tests '*AttemptAudioPlayerTest' --tests '*AudioRecordSource*'`

Expected: PASS；现有 `AndroidSpeechEngineTest` 仍通过，证明识别 FloatArray 未被改变。

- [ ] **Step 5: 提交本任务**

```bash
git add -- frontend-demo/android/app/src/main/java/com/qinjobs/wordquest/speech/AttemptAudioPlayer.kt \
  frontend-demo/android/app/src/main/java/com/qinjobs/wordquest/speech/AudioRecordSource.kt \
  frontend-demo/android/app/src/test/java/com/qinjobs/wordquest/speech/AttemptAudioPlayerTest.kt
git commit -m "feat(android-asr): capture PCM for local replay"
```

### Task 3: 插件生命周期与最小桥接 API

**Files:**
- Modify: `frontend-demo/android/app/src/main/java/com/qinjobs/wordquest/speech/SherpaOnnxPlugin.kt:120-249`
- Modify: `frontend-demo/src/speech/android/SherpaOnnxPlugin.ts:1-48`
- Modify: `frontend-demo/src/speech/android/capacitorRecognizer.ts:1-230`
- Modify: `frontend-demo/src/speech/android/capacitorRecognizer.test.ts:1-140`

- [ ] **Step 1: 写入失败测试：成功结果包含时长，清理和播放都走原生桥**

```ts
it('plays and clears only the completed native attempt', async () => {
  const runtime = createPlugin();
  const recognizer = new CapacitorSherpaOnnxRecognizer({ plugin: runtime.plugin });
  await recognizer.prepare(new AbortController().signal);
  const result = recognizer.recognize(recognitionOptions());
  runtime.emit('speechFinal', { sessionId: 'native-session-1', kind: 'success', transcript: '恐龙', replayDurationMs: 2400 });

  await expect(result).resolves.toEqual({ kind: 'success', transcript: '恐龙', replayDurationMs: 2400 });
  await expect(recognizer.playLastAttempt()).resolves.toEqual({ durationMs: 2400 });
  await recognizer.clearLastAttempt();
  expect(runtime.plugin.clearLastAttempt).toHaveBeenCalledOnce();
});
```

- [ ] **Step 2: 运行测试确认失败**

Run: `cd frontend-demo && npm run test:unit -- src/speech/android/capacitorRecognizer.test.ts`

Expected: FAIL because `replayDurationMs`, `playLastAttempt`, and `clearLastAttempt` are absent.

- [ ] **Step 3: 让插件只返回控制信息，不返回音频字节**

```kotlin
@PluginMethod
fun playLastAttempt(call: PluginCall) = execute(call) {
    val audio = attemptAudioStore.snapshot(lastCompletedSessionId ?: "")
        ?: run { call.reject("当前题没有可回放录音。", "NO_REPLAY_AVAILABLE"); return@execute }
    attemptAudioPlayer.play(audio)
    call.resolve(JSObject().put("durationMs", audio.durationMs))
}

@PluginMethod
fun clearLastAttempt(call: PluginCall) = execute(call) {
    attemptAudioPlayer.stop()
    attemptAudioStore.clear()
    lastCompletedSessionId = null
    call.resolve()
}
```

在 `startAfterPermission()` 前 `attemptAudioStore.begin(sessionId, maxDurationMs)`；`AudioRecordSource(context) { frame -> attemptAudioStore.append(sessionId, frame) }` 作为该 session 的 source。仅 `EngineOutcome.Success` 先冻结 store，再在 `speechFinal` 里发送 `replayDurationMs`；`NoSpeech`、`onError`、`cancel`、`release` 先执行 `clearLastAttempt` 语义再通知前端。

TypeScript 事件与契约固定为：

```ts
type OfflineSpeechResult =
  | { kind: 'success'; transcript: string; replayDurationMs: number | null }
  | { kind: 'no-speech' }
  | { kind: 'unavailable'; code: Exclude<AsrErrorCode, 'NO_SPEECH' | 'SESSION_CANCELLED'> };

interface OfflineSpeechRecognizer {
  prepare(signal: AbortSignal, onProgress?: (progress: PrepareProgress) => void): Promise<void>;
  recognize(options: RecognizeOptions): Promise<OfflineSpeechResult>;
  playLastAttempt(): Promise<{ durationMs: number }>;
  clearLastAttempt(): Promise<void>;
  dispose(): Promise<void>;
}
```

所有 Web/Mock/Unsupported 适配器返回 `replayDurationMs: null`，`playLastAttempt()` 抛出 `PLATFORM_UNSUPPORTED`，`clearLastAttempt()` 为 no-op。

- [ ] **Step 4: 运行桥接与类型测试确认通过**

Run: `cd frontend-demo && npm run test:unit -- src/speech/android/capacitorRecognizer.test.ts src/speech/contract.test.ts src/speech/createRecognizer.test.ts`

Expected: PASS；音频字节、Base64、URL 和文件路径均不出现在 TypeScript bridge。

- [ ] **Step 5: 提交本任务**

```bash
git add -- frontend-demo/android/app/src/main/java/com/qinjobs/wordquest/speech/SherpaOnnxPlugin.kt \
  frontend-demo/src/speech/contract.ts frontend-demo/src/speech/android/SherpaOnnxPlugin.ts \
  frontend-demo/src/speech/android/capacitorRecognizer.ts frontend-demo/src/speech/android/capacitorRecognizer.test.ts \
  frontend-demo/src/speech/createRecognizer.ts frontend-demo/src/speech/mock/mockRecognizer.ts \
  frontend-demo/src/speech/web/webRecognizer.ts
git commit -m "feat: expose one-attempt replay controls"
```

### Task 4: UI-17 回放入口与离题清理

**Files:**
- Modify: `frontend-demo/src/Prototype.tsx:799-1030`
- Modify: `frontend-demo/tests/word-quest-interactions.spec.ts:146-205`

- [ ] **Step 1: 写入失败的评审 Mock 测试：不显示真实录音入口**

```ts
test('review fixture never exposes an answer-audio replay button', async ({ page }) => {
  await page.goto('/?review=1');
  await openUi(page, 'UI-17');
  await expect(page.getByRole('button', { name: '回放我的作答' })).toHaveCount(0);
});
```

并新增原生能力页面测试（在 Android bridge mocked component harness 中）：`replayDurationMs: 2400` 时按钮显示 `回放我的作答（2.4 秒）`，点击调用 `playLastAttempt()`；`下一个单词`、标题返回按钮与组件卸载都调用 `clearLastAttempt()`。

- [ ] **Step 2: 运行测试确认失败**

Run: `cd frontend-demo && npm run test:e2e -- tests/word-quest-interactions.spec.ts`

Expected: 新断言 FAIL，因为当前 UI-17 没有“回放我的作答”。

- [ ] **Step 3: 实现 UI 状态和清理函数**

```tsx
const [replayDurationMs, setReplayDurationMs] = useState<number | null>(null);
const [replayStatus, setReplayStatus] = useState<'idle' | 'playing' | 'unavailable'>('idle');

const discardAttemptAudio = useCallback(() => {
  setReplayDurationMs(null);
  setReplayStatus('idle');
  void recognizer?.clearLastAttempt().catch(() => undefined);
}, [recognizer]);
```

在 `recognition.kind === 'success'` 后设置 `replayDurationMs`。UI-17 只在 `replayDurationMs !== null && replayDurationMs > 0` 时显示按钮；播放中禁用，`playLastAttempt()` 完成后恢复可点击。`nextWord`、UI-17 返回、UI-09 初始化、`revealWord`、no-speech/unavailable/catch 分支和组件卸载都调用 `discardAttemptAudio()`。

- [ ] **Step 4: 运行 UI 测试确认通过**

Run: `cd frontend-demo && npm run test:e2e -- tests/word-quest-interactions.spec.ts && npm run test:unit`

Expected: PASS；浏览器评审 Mock 不请求麦克风、不显示回放按钮，Android bridge 成功结果才显示入口。

- [ ] **Step 5: 提交本任务**

```bash
git add -- frontend-demo/src/Prototype.tsx frontend-demo/tests/word-quest-interactions.spec.ts
git commit -m "feat(tablet): replay the current spoken answer"
```

### Task 5: 构建、静态审计与 MatePad Pro 真机验收

**Files:**
- Modify: `README.md`（新增当前版本说明、隐私边界和验收状态）
- Test: `frontend-demo/android/app/src/androidTest/java/com/qinjobs/wordquest/speech/SherpaModelInstrumentedTest.kt`

- [ ] **Step 1: 写入失败的原生回放测试或扩展现有 fixture 测试**

使用固定 WAV 的 PCM 创建 `AttemptAudioStore`，播放到 fake sink，断言 sink 收到原始 `ShortArray`；调用 `clear()` 后第二次 `playLastAttempt` 返回 `NO_REPLAY_AVAILABLE`。这条测试必须不打开麦克风。

- [ ] **Step 2: 运行原生测试确认失败**

Run: `cd frontend-demo/android && ./gradlew :app:testArm64v8aDebugUnitTest --tests '*AttemptAudio*'`

Expected: FAIL before Task 1-3 实现完整连接。

- [ ] **Step 3: 更新 README 的版本事实**

追加以下事实：Android 端可在当前题 UI-17 回放自己的内存录音；音频不上传、不写文件、下一题立即清除；浏览器/WASM 暂不支持真实回放；标准读音仍未接入真人音频资源。

- [ ] **Step 4: 运行完整验证**

```bash
cd frontend-demo
npm run test:unit
npm run test:vocabulary-import
npm run build
npm run android:sync
cd android
./gradlew :app:testArm64v8aDebugUnitTest :app:assembleArm64v8aDebug
```

Expected: 全部退出码为 0；`android/app/build/outputs/apk/arm64v8a/debug/app-arm64v8a-debug.apk` 存在。

- [ ] **Step 5: MatePad Pro 真机验收**

```bash
adb install -r android/app/build/outputs/apk/arm64v8a/debug/app-arm64v8a-debug.apk
adb shell am start -W -n com.qinjobs.wordquest/.MainActivity
```

说出当前词义，确认 UI-17 出现时长按钮；连续点击两次均从录音开头播放；点击“下一个单词”后按钮消失。通过 `adb shell find /sdcard /data/user/0/com.qinjobs.wordquest -iname '*.wav' -o -iname '*.pcm'` 确认没有音频文件，并检查 `RECORD_AUDIO` 外无新增权限。

- [ ] **Step 6: 提交本任务**

```bash
git add -- README.md frontend-demo/android/app/src/androidTest/java/com/qinjobs/wordquest/speech/SherpaModelInstrumentedTest.kt
git commit -m "docs: document one-attempt audio replay"
```

### Task 6: 发布前检查与分支交付

**Files:**
- Verify: `README.md`
- Verify: `frontend-demo/android/app/build/outputs/apk/arm64v8a/debug/app-arm64v8a-debug.apk`

- [ ] **Step 1: 检查提交范围**

Run: `git status --short && git diff --check && git log --oneline origin/codex/sherpa-onnx-android-wasm..HEAD`

Expected: 仅包含本功能文件；不得暂存 `frontend-demo/android/gradlew.bat` 的换行符改动。

- [ ] **Step 2: 生成交付校验值**

Run: `shasum -a 256 frontend-demo/android/app/build/outputs/apk/arm64v8a/debug/app-arm64v8a-debug.apk`

Expected: 输出一个 64 位 SHA-256 与绝对 APK 路径。

- [ ] **Step 3: 提交并请求发布授权**

```bash
git add -- README.md
git commit -m "chore: verify answer replay delivery"
git push -u origin codex/answer-audio-replay
```

只有在用户明确授权推送后执行最后一行；随后提供 PR 链接和 APK 路径。
