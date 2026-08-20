# Word Quest 英文单词闯关

面向中小学生的英文单词背诵 APP 交互原型，覆盖单词学习、闯关作答、复习和学习反馈等主要流程。

## 当前版本 · 2026-08-20

本版本新增五个可独立选择、独立作答的考试词库。运行时只加载用户当前选择的本地 JSON，不访问在线词典或 AI 服务。

| 词库 | 导入后词数 | 学习组 | 分类口径 |
| --- | ---: | ---: | --- |
| 高考英语词汇（顺序版） | 4,200 | 140 | 顺序词表 |
| 高考英语核心高频 688 词 | 688 | 23 | 核心高频 |
| 中考英语基础词汇（词性分类） | 1,589 | 59 | 9 个词性分类 |
| 中考英语基础词汇（话题分类） | 1,615 | 94 | 73 个话题分类 |
| 中考英语基础词汇（字母顺序） | 1,600 | 68 | 26 个字母分类 |

- 三个中考版本保留为三个独立词库，不跨库去重；同一词库内的重复词条合并释义并记录在导入报告中。
- 每个学习组最多 30 词，UI-04 选择词库，UI-08 预览/切换学习组，UI-09 离线 Mock 作答，结果进入 UI-17/18。
- 原始 `.doc` 不提交到仓库；版本库仅保存规范化 JSON、源文件 SHA-256、导入计数、拒绝项报告及可重复执行的导入器。
- 本次交付完成的是词库导入与浏览器离线作答链路；真实 Android/iPad 端 sherpa-onnx 语音识别验收仍是独立测试项。

重新生成词库：

```bash
cd frontend-demo
npm run vocabulary:import -- \
  --source-dir '/absolute/path/to/source-docs' \
  --output-dir src/demo/data/exam-vocabulary \
  --soffice '/absolute/path/to/soffice'
npm run test:vocabulary-import
```

## 在线评审

- 公开评审版：<https://word-quest-review-20260801.qinbusi1976ai.chatgpt.site>
- 建议使用桌面端浏览器打开，在页面内切换 iPhone / Android 设备进行验收。

## 本地运行

```bash
cd frontend-demo
npm ci
npm run dev
```

打开 Vite 输出的本地地址，评审模式可在 URL 后增加 `?review=1`。

## 验证与构建

```bash
cd frontend-demo
npm run check:runtime
npm run test:unit
npm run test:e2e
npm run test:sites
npm run build
```

`check:runtime` 会先验证受保护的移动端演示运行时，避免设备外壳和交互基础被意外改写。

## 项目结构

```text
frontend-demo/  React + TypeScript 可交互原型
docs/           Word 产品与界面设计文档
outputs/        词库导入模板及预览产物
tools/          设计文档和词库模板生成工具
```

## 已覆盖能力

- 单词闯关、英译汉作答与混合评测流程
- 新词、复习词和遗忘词的学习反馈
- 离线语音评测能力说明与设备降级状态
- 500 个自有释义核心种子词汇的 Excel 导入模板
- 五个考试词表的可审计离线导入、独立词库选择与按组加载
- iPhone / Android 双设备评审和公开 Sites 构建

## 当前开发版本：离线 sherpa-onnx Web 接入（Task 8）

- UI-09 的正常浏览器路径已接入 `WebSherpaOnnxRecognizer`：进入页面即显示可访问的模型准备进度，准备成功后显示“离线语音已就绪”；点击“作答”才会申请麦克风。采集使用 AudioWorklet 声道 0、约 100 ms 分帧、内存内重采样为 16 kHz；音频不写入存储。
- `?review=1` 永远使用确定性 `LOCAL MOCK`，不导入 Web WASM、不请求麦克风或网络；`?asr=mock` 只在非生产 QA 环境有效。模型、权限、设备不支持等错误均映射为学生可理解的提示，不会错误推进到 UI-17。
- 浏览器运行时使用经过完整性校验的非 pthread sherpa-onnx WASM：classic Worker、SIMD、16 kHz、单推理线程，不要求 cross-origin isolation。Worker 协议校验 runtime Blob、会话、1,600-sample PCM、振幅和错误码；取消、切后台、超时和 Emscripten abort 都会释放资源。
- 新增生产 Service Worker：缓存应用壳与成功的同源静态资源，离线导航回退到应用壳；不缓存 API、失败响应、opaque 第三方响应。ASR 模型仍由独立 model cache 管理。
- Vite 开发服务器会在启动前构建独立 IIFE classic Worker，避免 classic Worker 直接加载 TypeScript ESM 的兼容性问题；`npm run dev` 和 `npm run build` 都会自动执行该步骤。
- 本版本验证：runtime 完整性 28 项、unit 405/405、ASR 工具 135/135、Sites/Service Worker 8/8、production build、固定 WAV 的真实 classic Worker 推理、以及生产应用壳离线重载后重新进入 UI-09 的模型缓存恢复均通过。全量 E2E 为 68/69 通过；唯一失败是任务开始前即存在的 report fixture 基线差异（期望正确 30、实际 28），已在干净基线提交复现，未为通过测试篡改业务数据。

## 当前开发版本：Android 原生 sherpa-onnx 识别（Task 9–11）

- 已接入 Capacitor 8.5.0 Android Host：应用 ID 为 `com.qinjobs.wordquest`，Web 资源目录为 `dist/client`，Android WebView 使用 HTTPS 且关闭 cleartext。
- Android 基线固定为 minSdk 26、compileSdk/targetSdk 36；只声明 `RECORD_AUDIO` 语音权限，不添加存储权限。`npm run android:sync` 已完成 Web 资源同步。
- 已增加 Capacitor `SherpaOnnx` TypeScript Plugin 契约和识别适配器：会话 ID 由本地随机生成，插件仅接收会话 ID 与固定超时，不会得到单词、标准答案或可接受词义；原生状态、最终结果、错误、取消及释放都会映射到统一 `OfflineSpeechRecognizer` 契约。
- Android 端已启用 Kotlin 2.3.0（兼容当前 Gradle 8.14.3 与 AGP 8.13.0），实现并注册 `SherpaOnnxPlugin`：只有一个活跃会话，取消幂等，麦克风权限仅在 `start()` 申请，暂停与销毁会取消会话并释放后台线程。
- 原生 Android 运行时已经接入：`AudioRecord` 固定为 16 kHz / 单声道 / PCM 16-bit / 1,600 samples（100 ms）分帧；流式解码只发送变化的 partial，3 秒无语音、5 秒上限、取消、异常和资源释放均由单一 `RecognitionSession` 管理。学生的单词、标准答案和可接受释义仍不会进入原生层。
- `prepare()` 会先验证模型资产 SHA-256、初始化 sherpa-onnx，再返回 ready；初始化失败会清除验证标记并重新验证一次。`start()` 才申请麦克风权限。固定 WAV 的仪器测试不打开麦克风，并以与 `AudioRecord` 一致的 1,600-sample 分帧方式验证核心中文转写；原生 ARM 运行时允许末尾语气词“呢”的等价差异。
- Android 打包为 ABI 定向产物：debug 生成 `arm64-v8a`、`armeabi-v7a`、`x86_64`，release 只生成前两个。`.onnx` 和 `tokens.txt` 保持未压缩，构建前 `verifyAsrAssets` 会校验模型、测试 WAV 和 JNI 库。
- 为避免把大二进制提交 Git，模型和 `.so` 均保持忽略。准备本地包时，先提供已解压的 JNI 根目录，再执行：

```bash
cd frontend-demo
export WORD_QUEST_ANDROID_RUNTIME_DIR="/absolute/path/to/jniLibs"
npm run asr:prepare:android
npm run asr:verify:android
cd android
./gradle-8.14.3/bin/gradle --no-daemon :app:assembleX8664Debug
```

- 当前人工提供的是已解压库，构建脚本已对六个实际打包的 `.so` 分别做 size + SHA-256 校验；由于没有原始 `sherpa-onnx-v1.13.4-android.tar.bz2`，尚不能对发布归档 SHA-256 做验真。若需要供应链归档级验真，请额外保存该 tarball 并执行 `npm run asr:fetch:android`。
- 2026-08-10 真机调试：在 HUAWEI MATE XS2（HarmonyOS 4.2.0、Android 12、arm64-v8a）上，固定 WAV 的真实 JNI 仪器测试 `pinnedWaveDecodesToTheExpectedCoreTranscript` 通过（0.727 s）；模型校验中 `tokens.txt` 的硬编码 SHA-256 已修正为实际打包值，避免 `MODEL_INTEGRITY_FAILED`。
- 真机同时发现并修复 APK 静态资源陈旧问题：Android 原生代码或前端识别路由变更后必须执行 `npm run android:sync` 再构建 APK。旧包会在已经注册 `SherpaOnnx` 插件的情况下错误加载 Web WASM，并在该设备上因内存不足降级为“离线语音暂不可用”；同步后的新包已在 UI-09 调用原生 `SherpaOnnx.prepare`，返回 runtime `1.13.4`、model `2023-02-23`，不再加载 WASM。
- 真机已完成麦克风授权、`AudioRecord` 16 kHz 采集、native `speechState` / `speechFinal` 回调和无语音超时的端到端验证。仍待补充一次学生实际说出词义（例如当前词 `dinosaur` 说“恐龙”）的现场验收，用于确认真实转写内容、对错反馈和 UI-17 自动跳转。

## 当前开发版本：本题作答语音回放（Task 12）

- Android 原生识别会在内存中保留当前一次作答的 16 kHz / 单声道 / PCM 16-bit 音频，最多 5 秒（约 160 KB）。音频不写入文件、不转为 Base64/WAV、不发送网络，也不会进入 WebView/TypeScript。
- 仅当原生识别成功并获得有效音频时，UI-17 显示“回放我的作答（N.N 秒）”。每次点击都会从头回放，使用 Android `AudioTrack`；浏览器 WebAssembly、浏览器 Mock 与无语音/失败结果不会显示该按钮。
- 本题的 PCM 会在开始下一题、UI-17 返回、返回词库、取消、无语音、识别失败、暂停、销毁和显式清理时覆写并释放；不会跨题或跨应用会话保存。
- 原 UI-17 的“播放发音”已准确改名为“播放反馈提示音”，它仍是本地 Mock 提示音，不是标准单词发音，也不是学生录音。
- 本版本验证：新增 Android PCM 缓冲单测；前端 unit 439/439、TypeScript production build、Capacitor 同步、Android `arm64-v8a` Debug APK 与模型/JNI 完整性校验均通过。2026-08-21 已在 HUAWEI MatePad Pro 完成真实人声验收：UI-09 作答成功后进入 UI-17，点击“回放我的作答”可听到刚才的声音。
- MatePad 的 `AudioTrack.MODE_STATIC` 无法初始化，最终采用 `MODE_STREAM` 与系统最小输出缓冲分段写入 PCM；兼容修复不改变内存留存、清除和不上行边界。

## 当前开发版本：离线英文单词发音（Task 13）

- UI-17 已将“播放反馈提示音”替换为“单词发音”：仅把当前单词的英文 `lemma` 传入 Android 原生 `OfflineWordTts`，播放完成后显示“单词发音已完成”。UI-09 的答对/答错提示音仍保留，学生“回放我的作答”仍走独立 PCM 回放链路。
- Android 使用系统 `TextToSpeech`，优先显式绑定 Huawei HIAI（`com.huawei.hiai`）。先选本机 `en-US` 且 `isNetworkConnectionRequired=false` 的语音；华为设备没有独立 `en-US` 声音时，仅允许 HIAI 已安装的简体中文双语发音人（`zh-CN`/`zh-Hans`）合成英文词。不会下载语音包，不调用在线 TTS API、浏览器 `SpeechSynthesis` 或任何网络回退。
- 设备没有符合条件的本地发音人时，原生层返回 `VOICE_NOT_INSTALLED`，UI 显示“当前设备未安装离线英语语音包”；Web/iPad 原生实现完成前会显示“此设备暂不支持离线单词发音”，不伪装为离线可用。
- 连续点击“单词发音”会停止上一段并从头播放当前单词；离开 UI-17、应用暂停或释放插件时停止播放。不会保存 TTS 音频、词文本历史或播放记录，也不新增权限。
- Android 测试请断开 Wi-Fi 与移动数据，在 UI-17 点击“单词发音”验证；华为设备应在系统设置中保持 HIAI 本地发音人可用。验收时还应点击“回放我的作答”，确认学生 PCM 回放保持可用。
- 2026-08-21 MatePad Pro 调试修复了两项升级/生命周期问题：Service Worker 的导航请求改为 network-first，避免 APK 升级后继续运行旧版按钮代码；React StrictMode 的临时清理只关闭当次 TTS 引擎，不再永久禁用 Capacitor 插件。随后按设备要求改为默认绑定 HIAI，并加入 `zh-Hans` 简体中文双语发音人兼容。关闭 Wi-Fi 和移动数据后，UI-17 播放 `dinosaur` 返回“单词发音已完成”；系统日志确认 HIAI 完成了本地 PCM 合成（40,186 bytes）。最终英文听感由设备现场验收确认。
