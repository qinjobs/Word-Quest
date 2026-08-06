# Word Quest 英文单词闯关

面向中小学生的英文单词背诵 APP 交互原型，覆盖单词学习、闯关作答、复习和学习反馈等主要流程。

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
- iPhone / Android 双设备评审和公开 Sites 构建

## 当前开发版本：离线 sherpa-onnx Web 基础链路

- 已接入经过完整性校验的非 pthread sherpa-onnx WASM 运行时：classic Worker、SIMD、16 kHz、单推理线程，不要求 cross-origin isolation。
- Worker 协议会校验 runtime Blob、会话、16 kHz / 1,600-sample PCM、有限振幅和错误码；异常、超时、取消及 Emscripten abort 均会释放 native 资源。
- 浏览器采集层仅在用户点击作答后请求麦克风，使用 AudioWorklet 读取声道 0、每约 100 ms 分帧，并在内存中重采样为 16 kHz；音频不写入存储。
- `WebSherpaOnnxRecognizer` 已具备模型准备、Worker 自测、取消、切后台清理、权限/设备错误映射和资源回收；当前 UI 仍保持 Mock 语音入口，下一步在 Task 8 接入 UI-09 与离线壳。
- 本版本验证：unit 397/397、ASR 工具 134/134、runtime/WASM 校验、production build 和固定 WAV 的真实 classic Worker 推理均通过。完整 E2E 仅保留既有 report fixture 基线差异（期望 30、实际 28），已在本任务之前的干净提交中复现。
