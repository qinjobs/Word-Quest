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
