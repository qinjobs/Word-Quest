# Word Quest sherpa-onnx Android 与 WebAssembly 集成设计

**日期：** 2026-08-02
**状态：** 已确认
**适用仓库：** /Users/jobs/Documents/CODEX/英文单词
**目标版本：** v0.2.0 离线语音集成版

## 1. 目标

在现有 React/Vite 平板横屏应用中接入真实的设备侧 sherpa-onnx 中文语音识别，第一阶段交付：

- Android 8.0 及以上平板；
- Android arm64-v8a 与 armeabi-v7a 发布包；
- Android x86_64 模拟器调试包；
- Chrome、Edge 120 及以上；
- Android Chrome；
- iPadOS 16.4 及以上 Safari；
- 安装或首次缓存完成后不依赖网络完成语音识别和词义评分。

Android 复用当前 React 界面，通过 Capacitor Kotlin Plugin 调用原生 sherpa-onnx JNI。浏览器通过 AudioWorklet、Web Worker 和 sherpa-onnx WebAssembly 完成录音与推理。

本阶段不实现 iPad 原生 Swift 版本，不提供云端 ASR 回退，不上传音频，不调用云端 AI 评分，不产生 Token 消耗。

## 2. 已确认的技术决策

| 决策项 | 结论 |
|---|---|
| Android 宿主 | Capacitor Android，复用当前 React 横屏界面 |
| Android ASR | Kotlin Plugin + sherpa-onnx JNI |
| Web ASR | AudioWorklet + Web Worker + sherpa-onnx WASM |
| Android 最低版本 | Android 8.0，API 26 |
| Android 发布 ABI | arm64-v8a、armeabi-v7a |
| Android 调试 ABI | x86_64 |
| Web 浏览器 | Chrome/Edge 120+、Android Chrome、Safari/iPadOS 16.4+ |
| 模型 | streaming-zipformer-zh-14M INT8，中文流式模型 |
| Android 模型交付 | 随 APK 安装，安装后立即离线可用 |
| Web 模型交付 | 首次打开下载并校验，之后从 Cache Storage 离线加载 |
| 评分 | 使用现有本地二元评分，不调用云端 AI |
| 评审模式 | URL 包含 review=1 时始终使用确定性 Mock |

## 3. 方案比较

### 3.1 采用方案：双 Adapter、共用业务接口

React 页面只依赖 OfflineSpeechRecognizer。Android Adapter 调用 Capacitor Plugin，Web Adapter 调用独立 Worker，评审模式调用 Mock Adapter。

该方案使 Android 使用真正的原生推理，同时保留现有界面、业务状态和测试资产。平台差异被限制在 Adapter 内。

### 3.2 未采用方案：Android WebView 运行 WASM

该方案开发量较小，但不满足原生 sherpa-onnx 要求，且 Android WebView 的内存、后台录音和 WASM 性能不如 JNI 可控。

### 3.3 未采用方案：Jetpack Compose 与 Web 分别开发

该方案原生能力完整，但需要重写现有横屏 UI，并复制业务状态机、评分和自动化测试，第一阶段成本过高。

## 4. 总体架构

    React UI / UI-09
            |
            v
    OfflineSpeechRecognizer
            |
            +-- BrowserMockSpeechRecognizer
            |
            +-- WebSherpaOnnxRecognizer
            |       +-- AudioWorklet
            |       +-- Web Worker
            |       +-- sherpa-onnx WASM
            |
            +-- AndroidSherpaOnnxRecognizer
                    +-- Capacitor Kotlin Plugin
                    +-- AudioRecord
                    +-- sherpa-onnx JNI

依赖方向必须始终从页面指向接口，再由运行时工厂选择实现。React 页面不得直接调用 getUserMedia、AudioRecord、JNI 或 WASM 导出函数。

## 5. 工程结构

    frontend-demo/
    ├── src/speech/
    │   ├── contract.ts
    │   ├── createRecognizer.ts
    │   ├── modelManifest.ts
    │   ├── mock/
    │   │   └── mockRecognizer.ts
    │   ├── web/
    │   │   ├── webRecognizer.ts
    │   │   ├── audioCapture.ts
    │   │   ├── speech.worklet.ts
    │   │   ├── sherpa.worker.ts
    │   │   ├── workerProtocol.ts
    │   │   └── modelCache.ts
    │   └── android/
    │       ├── capacitorRecognizer.ts
    │       └── SherpaOnnxPlugin.ts
    ├── android/
    │   └── app/src/main/
    │       ├── java/.../speech/
    │       │   ├── SherpaOnnxPlugin.kt
    │       │   ├── AndroidSpeechEngine.kt
    │       │   ├── AudioRecordSource.kt
    │       │   ├── RecognitionSession.kt
    │       │   └── NativeModelVerifier.kt
    │       ├── jniLibs/
    │       └── assets/asr/
    ├── asr/
    │   └── sherpa-onnx.lock.json
    ├── scripts/asr/
    │   ├── fetch-runtime.mjs
    │   ├── fetch-model.mjs
    │   └── verify-assets.mjs
    └── tests/fixtures/asr/
        ├── manifest.json
        └── wav/

模型、WASM 和 native library 不进入 Git。Git 只保存固定版本、来源、字节数、SHA-256、许可证和构建脚本。

## 6. 跨平台业务接口

页面使用以下语义接口：

    interface OfflineSpeechRecognizer {
      prepare(signal: AbortSignal): Promise<void>;

      recognize(options: {
        signal: AbortSignal;
        onStatus: (status: SpeechStatus) => void;
        onPartial?: (transcript: string) => void;
      }): Promise<OfflineSpeechResult>;

      dispose(): Promise<void>;
    }

OfflineSpeechResult 只允许：

- success：包含最终 transcript；
- no-speech：没有检测到有效语音；
- unavailable：包含统一错误码，不包含原生异常文本。

wordId、标准答案和可接受释义不传给原生层或 WASM Worker。ASR 只负责返回文本，评分仍在 TypeScript 业务层完成。

## 7. 平台 Adapter

### 7.1 Android

Android Adapter 通过 Capacitor Plugin 启动 RecognitionSession。AudioRecord 和 sherpa-onnx Stream 完全位于 Kotlin/JNI 内，PCM 数据不得通过 Capacitor Bridge。

Bridge 只允许传输：

- sessionId；
- 识别状态；
- 局部转写；
- 最终转写；
- 统一错误码；
- 不包含学生内容的阶段耗时。

Kotlin 使用单独的工作线程录音与解码，禁止占用 Android 主线程。每次作答创建新的 Stream，模型与 recognizer 在完成一组 30 词前保持加载。

### 7.2 Web

Web Adapter 在用户点击“作答”时申请麦克风权限。AudioWorklet 以 100 ms 为批次发送单声道 Float32 PCM，Worker 将浏览器采样率降至 16 kHz 并调用 WASM。

WASM 初始化、模型加载、流式解码和端点判断全部在 Worker 中运行。React 主线程只接收状态和文本。

### 7.3 Mock

URL 包含 review=1 时，Recognizer Factory 强制使用 BrowserMockSpeechRecognizer。评审模式不得请求麦克风、下载模型或创建真实 WASM Worker。

现有 mockSpeech=no-speech、mockSpeech=unavailable 和 mockAudio=blocked QA 开关继续保留。

## 8. 录音和端点规则

| 参数 | 值 |
|---|---:|
| 通道 | 单声道 |
| 目标采样率 | 16 kHz |
| Android 输入格式 | 16-bit PCM |
| Web Worker 输入格式 | Float32 PCM |
| 解码批次 | 100 ms |
| 开口等待上限 | 3.00 秒 |
| 单次作答总时长上限 | 5.00 秒 |
| 尾部静音 | 0.80 秒 |

处理规则：

1. 端点出现且转写非空时返回 success。
2. 达到 5 秒且已有局部转写时，将最后一次局部转写作为最终结果。
3. 3 秒内没有有效语音时返回 no-speech。
4. 用户离开 UI-09、应用切换到后台或 AbortSignal 触发时立即取消。
5. 取消、无语音和基础设施错误不写入学习结果。
6. 同一时间只允许一个 RecognitionSession。

## 9. UI 状态机

    preparing
      -> ready
      -> requesting-permission
      -> listening
      -> transcribing
      -> evaluating
      -> correct | wrong
      -> UI-17

异常分支：

    listening
      -> no-speech
      -> ready

    requesting-permission
      -> permission-denied

    preparing | listening | transcribing
      -> unavailable

    listening | transcribing
      -> cancelled

UI 行为：

- 模型未就绪时“作答”按钮不可用。
- Web 首次准备显示可访问的模型下载百分比和已下载 MB。
- 识别状态依次显示“正在获取麦克风”“正在聆听”“正在识别”“正在评测”。
- 局部转写可以展示，但不能编辑。
- 正确显示对号并播放本地叮咚声，600 ms 后进入 UI-17。
- 错误显示叉号并播放本地错误音，800 ms 后进入 UI-17。
- UI-17 展示“我的回答”和标准中文释义。
- 空闲状态点击“不会”不调用 ASR，记录 revealed 后直接进入 UI-17。
- 识别期间禁用“不会”，避免同一单词产生两份结果。

## 10. 转写规范化和评分

最终转写进入现有 scoreTabletAnswer 之前，按固定顺序执行：

1. Unicode NFKC；
2. 去空格和中英文标点；
3. 去固定口语前缀：意思是、就是、我觉得是、应该是；
4. 去固定句尾语气词：啊、呀、吧、呢；
5. 依次匹配标准释义、accepted 和 conflicts；
6. 输出 correct 或 wrong。

不得通过字符串距离或未知近义词自动放行。第一阶段不启用动态 Hotwords；先执行真实语音验收，低于准确率门槛时再单独设计 Hotwords。

## 11. 模型和 runtime 锁定

sherpa-onnx.lock.json 必须记录：

- schemaVersion；
- sherpa-onnx runtime 版本；
- runtime 和模型许可证；
- 模型 ID、语言、采样率和量化类型；
- 每个平台需要的文件；
- 每个文件的固定来源 URL 和国内镜像 URL；
- 每个文件的准确字节数；
- 每个文件的 SHA-256；
- 构建时需要的 ABI；
- 生成时间和来源提交。

实现阶段从官方发布产物计算并写入真实字节数和 SHA-256。锁文件不得包含浮动 latest URL。

下载器必须：

1. 下载到临时文件；
2. 流式计算 SHA-256；
3. 校验字节数和哈希；
4. 校验成功后原子改名；
5. 失败时删除临时文件并返回非零退出码；
6. 主 URL 失败后最多尝试一次已锁定的国内镜像；
7. 不接受跳过校验的命令行参数。

## 12. Android 模型交付

Android 构建流程：

    npm run asr:fetch:android
      -> 下载 runtime
      -> 下载并解压模型
      -> 验证 SHA-256
      -> 复制 arm64-v8a、armeabi-v7a 和调试用 x86_64 library
      -> 复制模型到 android/app/src/main/assets/asr/
      -> Gradle assemble

Gradle preBuild 强制依赖 verifyAsrAssets。文件缺失、版本不匹配或校验失败时终止构建。

ONNX 文件设置为 noCompress。Release 生成 arm64-v8a 和 armeabi-v7a 两个 ABI 独立 APK；通用 APK 仅用于本地调试。

首次启动执行完整模型 SHA-256 校验，并按应用版本和模型版本保存验证标记。后续启动检查版本、大小和验证标记；模型加载失败时重新执行完整校验。

Android 模型随 APK 更新，不在应用运行时自行替换。飞行模式下首次启动必须可识别。

## 13. Web 模型交付

Web 资源使用不可变版本路径：

    /asr/1.13.4/streaming-zipformer-zh-14m-int8/

默认从同源 /asr/ 加载。生产环境可通过公开配置 VITE_ASR_ASSET_BASE_URL 指向腾讯云 COS/CDN，该变量不得包含密钥。

首次安装流程：

1. 检测 WASM SIMD、AudioWorklet、Worker、Cache Storage 和麦克风 API；
2. 调用 navigator.storage.estimate 检查空间；
3. 验证 WASM SIMD；探测失败时返回 PLATFORM_UNSUPPORTED，不加载模型；
4. 下载 WASM 与模型并显示进度；
5. 执行 SHA-256；
6. 写入版本化 Cache Storage；
7. Worker 初始化；
8. 解码固定 WAV 自检；
9. 将该缓存标记为 active。

Service Worker 缓存 React App Shell。完成首次安装后，页面刷新和语音识别均可断网运行。

Safari 站点缓存可能被系统回收，界面只显示“离线模型已缓存”或“离线模型需要重新下载”，不得承诺缓存永久存在。

## 14. 升级和回滚

Web 使用两阶段切换：

1. 继续使用当前已验证版本；
2. 下载新版本；
3. 校验字节数和 SHA-256；
4. 初始化新 Worker；
5. 运行固定 WAV 自检；
6. 自检成功后切换 active 指针；
7. 保留旧版本一个完整启动周期；
8. 再清理旧缓存。

下载、校验、初始化或自检失败时继续使用旧版本。设备离线时不得强制升级。最多保留两个已验证版本。

## 15. 错误模型

| 错误码 | 用户提示 | 可重试 | 计入错题 |
|---|---|---:|---:|
| NO_SPEECH | 未听到有效作答，请重试 | 是 | 否 |
| MIC_PERMISSION_DENIED | 请允许麦克风权限后重试 | 是 | 否 |
| MIC_PERMISSION_BLOCKED | 请前往系统设置开启麦克风 | 设置后 | 否 |
| MIC_IN_USE | 麦克风正在被其他应用使用 | 是 | 否 |
| MODEL_NOT_READY | 离线模型正在准备 | 自动 | 否 |
| MODEL_DOWNLOAD_FAILED | 模型下载失败，请检查网络 | 是 | 否 |
| MODEL_INTEGRITY_FAILED | 模型校验失败，需要重新下载 | 是 | 否 |
| STORAGE_QUOTA_EXCEEDED | 存储空间不足，无法安装离线模型 | 清理后 | 否 |
| ENGINE_INIT_FAILED | 离线语音启动失败 | 是 | 否 |
| ENGINE_RUNTIME_ERROR | 本次识别失败，请重试 | 是 | 否 |
| SESSION_CANCELLED | 不显示错误 | 否 | 否 |
| PLATFORM_UNSUPPORTED | 当前浏览器不支持离线语音 | 否 | 否 |

原生异常、DOMException 和 WASM 错误不得直接显示给学生。技术错误可以保留 cause，但 UI 只能消费统一错误码和安全中文提示。

## 16. 生命周期和资源释放

- 每题创建独立 RecognitionSession 和唯一 sessionId。
- 麦克风和识别 Stream 每题释放。
- 模型与 recognizer 在一组 30 词内复用。
- Android onPause 取消当前 Session。
- Web visibilitychange 变为 hidden 时取消当前 Session。
- Worker 崩溃时终止 Session，并允许显式重新初始化一次。
- 页面卸载时调用 dispose。
- 旧 Session 的迟到回调必须按 sessionId 丢弃。

## 17. 隐私和日志

音频只存在于进程内存，识别、取消或错误后立即释放。不得保存、缓存或上传音频。

允许记录：

- platform；
- runtimeVersion；
- modelVersion；
- result；
- prepareMs；
- speechMs；
- finalizeMs；
- errorCode。

禁止记录：

- 原始音频；
- 学生转写文本；
- 当前英文单词或标准答案；
- 姓名、账号或设备序列号；
- 可跨会话追踪的永久标识。

日志默认只保存在本机环形缓冲区，最多 200 条。导出诊断信息必须由用户主动触发。

## 18. 测试策略

### 18.1 TDD

每项行为必须按以下顺序实现：

1. 写失败的 Adapter 或业务 Contract 测试；
2. 运行测试并确认因目标功能缺失而失败；
3. 写最小实现；
4. 运行目标测试并确认通过；
5. 运行受影响的完整测试组；
6. 再进入下一项行为。

### 18.2 自动化矩阵

| 层级 | Android | Web/WASM |
|---|---|---|
| Contract | Kotlin Plugin contract test | Vitest Adapter contract test |
| 模型 | Instrumentation 解码固定 WAV | Worker 解码同一固定 WAV |
| 权限 | granted、denied、permanently denied | allowed、denied、blocked |
| 生命周期 | onPause、旋转、进程恢复 | hidden、reload、Worker terminate |
| 完整性 | 错误 SHA、缺少 ABI、损坏模型 | 错误 SHA、缓存损坏、空间不足 |
| E2E | Emulator + fixture audio | Chromium fake audio capture |
| 真机 | arm64、armeabi-v7a 平板 | Android Chrome、iPad Safari |
| 回归 | 30 词连续作答 | 30 词连续作答 |

Playwright WebKit 只能作为 WebKit 回归信号，不能代替真实 iPad Safari 验收。

### 18.3 真实语音验收集

首期验收集包含：

- 30 个中文标准释义乘以 3 名说话人，共 90 条标准答案录音；
- 10 条安静环境无语音；
- 10 条背景噪声；
- 10 条故意错误释义；
- 5 条录音中途取消。

原始验收音频保存在受控测试目录，不进入公开 Git 仓库。

## 19. 验收指标

| 指标 | 门槛 |
|---|---:|
| 90 条标准答案字符错误率 CER | 小于或等于 15.00% |
| 标准答案最终判对率 | 大于或等于 90.00% |
| 故意错误释义误判为正确 | 0 条 |
| 无语音或系统错误导致学习进度前进 | 0 次 |
| 语音结束至最终结果 P95 | 小于或等于 1.50 秒 |
| Android arm64 模型热启动 P95 | 小于或等于 3.00 秒 |
| Android armeabi-v7a 模型热启动 P95 | 小于或等于 5.00 秒 |
| Web 已缓存模型启动 P95 | 小于或等于 8.00 秒 |
| 连续完成 30 词崩溃数 | 0 |
| 第 30 词相对第 1 词内存增长 | 小于或等于 10.00% |
| Android 安装后飞行模式识别 | 必须通过 |
| Web 首次缓存后离线刷新识别 | 必须通过 |

如果目标设备无法达到性能门槛，必须记录设备型号、CPU、内存、系统版本和实测数据，再决定更换模型或停止支持该设备。不得直接降低验收标准掩盖问题。

## 20. 许可证和供应链

- sherpa-onnx runtime 使用 Apache-2.0；
- streaming-zipformer-zh-14M 模型页面标记为 Apache-2.0；
- 发布产物必须包含 Apache-2.0 License、NOTICE、模型名称、来源和修改说明；
- runtime、模型和 native library 只能从锁文件中的固定来源获取；
- GitHub Actions 或本地构建均不得使用浮动 master 产物；
- 任何 runtime 或模型升级都必须更新锁文件、重新计算 SHA-256 并运行完整验收。

## 21. 不在本阶段实现

- iPad 原生 Swift Adapter；
- 云端语音识别回退；
- 云端 AI 评分；
- 动态 Hotwords；
- 自训练或微调 ASR 模型；
- 将音频或转写上传到后端；
- 在运行中的 Android 应用内热更新模型；
- 将大模型二进制提交到 Git。

## 22. 官方参考

- [sherpa-onnx README](https://github.com/k2-fsa/sherpa-onnx)
- [Android 构建文档](https://k2-fsa.github.io/sherpa/onnx/android/build-sherpa-onnx.html)
- [Android Kotlin 示例](https://github.com/k2-fsa/sherpa-onnx/tree/master/android/SherpaOnnx)
- [WebAssembly 构建文档](https://k2-fsa.github.io/sherpa/onnx/wasm/build.html)
- [WebAssembly ASR 示例](https://github.com/k2-fsa/sherpa-onnx/tree/master/wasm/asr)
- [中文 14M Streaming Zipformer 模型](https://k2-fsa.github.io/sherpa/onnx/pretrained_models/online-transducer/zipformer-transducer-models.html)
- [模型许可证页面](https://huggingface.co/csukuangfj/sherpa-onnx-streaming-zipformer-zh-14M-2023-02-23)
- [Capacitor 文档](https://capacitorjs.com/docs)
