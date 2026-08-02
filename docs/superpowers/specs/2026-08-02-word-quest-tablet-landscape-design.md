# Word Quest 安卓平板与 iPad 横屏评审 DEMO 设计规格

- 日期：2026-08-02
- 状态：交互、架构与书面规格已获用户确认
- 实施方式：在现有 `frontend-demo` 内原位重构为横屏版
- 目标设备：Android Tablet、iPad
- 目标：将现有手机竖屏评审 DEMO 改造成平板横屏版本，并建立正式版接入 sherpa-onnx 离线语音识别的稳定边界

## 1. 设计结论

本轮在现有 React `frontend-demo` 内原位重构，不保留两套长期并行的手机与平板评审入口，也不新建独立子项目。沿用现有构建、测试、CloudBase 部署与公开评审方式，替换手机设备壳、主学习路径和相关 Mock 数据。

主路径压缩为：

```text
UI-02 账号登录
  -> UI-04 词库选择
  -> UI-08 30 词预览
  -> UI-09 离线语音作答
  -> ✓/✕ 图标与本地声音反馈
  -> UI-17 标准答案
  -> 下一词循环
  -> UI-18 30 词学习报告
```

语音识别统一使用离线架构，不提供云端 ASR 回退。浏览器评审 DEMO 使用确定性 Mock 演示状态、结果、声音和页面跳转，不申请真实麦克风权限，也不宣称已经集成原生 sherpa-onnx。正式 Android/iPad 应通过同一业务接口分别接入 sherpa-onnx 的 Kotlin/Swift 本地 adapter。

## 2. 已确认决策

| 范围 | 决策 |
| --- | --- |
| 交付物 | 继续制作现有浏览器横屏评审 DEMO |
| 实施方式 | 方案 A：在现有 React DEMO 内原位重构 |
| UI-02 | 左侧品牌区 + 右侧账号/密码登录 |
| UI-04 | 三张词库卡片，点击后直接进入 UI-08 |
| UI-08 | “教材单元 + 学习组”组合命名，横屏展示 30 词 |
| UI-09 | 三焦点轮播：上一词、当前词、下一词 |
| UI-09 主按钮 | 固定文案“作答” |
| UI-09 反馈 | 正确显示对号并播放叮咚声；错误显示叉号并播放错误提示音 |
| UI-17 | 只展示标准答案，不展示离线转写对比或例句详解 |
| 语音 | sherpa-onnx 离线架构，无云端识别回退 |
| 数据 | 以教材单元组织，每组固定最多 30 词 |

## 3. 设备与视觉基准

### 3.1 目标视口

| 设备 | 验收视口 | 目的 |
| --- | --- | --- |
| Android Tablet | 1280 × 800 CSS px | 16:10 主流横屏 |
| iPad Landscape | 1180 × 820 CSS px | 接近 4:3 的横屏适配 |
| 最低审查尺寸 | 1024 × 600 CSS px | 检查小尺寸横屏可用性 |

评审外壳提供 `Android Tablet` 与 `iPad Landscape` 设备选择器，一次展示一个设备，避免双设备同时缩放导致内容不可读。设备横竖比变化只影响排版宽度，不改变页面状态和交互。

若真实设备处于竖屏，显示“请旋转设备横屏使用”的明确提示；不把横屏页面压缩成手机竖屏布局。

### 3.2 视觉原则

- 延续 Word Quest 深绿色、浅纸张色和高对比学习界面。
- 使用系统字体：`PingFang SC`、`Microsoft YaHei`、sans-serif。
- 英文单词使用更高字重，当前词必须是 UI-09 的第一视觉焦点。
- 主触控目标不小于 44 × 44 CSS px。
- 正确与错误不能只依赖颜色，同时显示图标、文字和声音反馈。
- 所有页面在三个目标视口下不得出现横向溢出、不可达按钮或固定栏遮挡。
- 动效遵循 `prefers-reduced-motion`；关闭动效后仍保留完整状态表达。

## 4. 页面设计

### 4.1 UI-02 账号登录

横屏采用左右分栏：

- 左侧：联赢智学品牌、`把每个词，学得更扎实`、离线学习说明。
- 右侧：`欢迎来到联赢智学`、账号、密码、登录按钮。
- 删除手机号、验证码、短信说明和固定验证码文案。
- DEMO 使用本地固定账号数据，不连接真实认证后端；错误账号/密码显示明确表单错误。
- 登录成功直接进入 UI-04。

UI-03 验证码页面不再属于主路径。

### 4.2 UI-04 词库选择

标题：`你需要学习哪一个词库？`

横屏显示三张词库卡片：

1. 八年级上册英语单词：当前教材，展示词数与单元数。
2. 中小学核心种子词汇：500 词、自有释义。
3. 校本拓展英语词汇：管理员导入。

卡片展示词库名称、来源与规模。点击卡片即完成选择并直接进入 UI-08，不再显示“下一步”按钮，不经过年级选择、每日词量或设备能力检测。

本轮必须保证“八年级上册英语单词”具有完整 30 词演示数据；其他两张卡片可使用明确标注的本地 Mock 元数据，但不得伪装成已经导入的真实完整词库。

### 4.3 UI-08 本组预览

页面信息：

- 顶部标题：`八年级上册 · 第1单元`。
- 学习组标记：`第1组`。
- 主标题：`30 个待学词`。
- 副标题：`第1单元中的第1个学习组`。
- 30 个单词以 6 列网格完整展示，顺序编号为 01–30。
- 主按钮：`开始第1组`。
- 返回按钮回到 UI-04。

页面不得沿用旧版“10 词 · 2 页”的概念。一个学习组最多 30 词；单元末组不足 30 词时按实际数量显示。

### 4.4 UI-09 横屏作答

UI-09 使用三焦点轮播：

- 左侧：上一词，显示英文和音标，弱化处理。
- 中央：当前词，最大字号显示英文和音标，是唯一可作答词。
- 右侧：下一词，显示英文和音标，弱化处理。
- 顶部：词库/单元/学习组、`N / 30` 进度和进度条。
- 底部主操作：`作答`。
- 底部次操作：`不会`。
- 主按钮附近显示 `离线语音已就绪`、`正在聆听`、`正在识别`、`正在评测` 等本地状态。

点击“作答”后进入统一语音状态机。浏览器 DEMO 不打开系统键盘，也不申请麦克风权限，而是按当前词的固定 fixture 返回可复现的中文转写和评分结果。

点击“不会”时不启动录音、不播放惩罚性错误音，直接将本词记录为 `revealed` 并进入 UI-17。

### 4.5 正确与错误瞬时反馈

评分结束后仍停留在 UI-09 的当前词区域，短暂展示结果：

- 正确：显示 Check 图标和“回答正确”，播放本地叮咚声，持续约 600ms。
- 错误：显示 Cross 图标和“回答错误”，播放本地错误提示音，持续约 800ms。
- 声音资源随前端包交付，不请求外部 URL。
- 声音播放失败不阻塞页面跳转，图标和文字仍必须显示。
- 反馈计时器在组件卸载或重新作答时清理，避免重复跳转。

反馈结束后自动进入 UI-17。

### 4.6 UI-17 标准答案

UI-17 只展示标准答案：

- 当前英文单词。
- 音标。
- 标准中文释义。
- 结果标签：回答正确、回答错误或不会。
- `播放发音`。
- `下一个单词`。

不展示离线识别转写文本、不做用户答案与标准答案并排比较、不增加例句详解。点击“下一个单词”返回 UI-09 并激活下一词。

完成第 30 词后不再返回 UI-09，直接进入 UI-18 学习报告。

### 4.7 UI-18 学习报告

保留现有学习报告结构，但本轮总数从 10 调整为当前学习组实际数量，标准组为 30。结果统计只使用：

- `correct`：回答正确。
- `wrong`：回答错误。
- `revealed`：点击不会后查看答案。

三类数量之和必须等于本轮已完成词数。无语音、取消和模型错误不计入已完成词数。

报告至少显示本组总数、已完成、正确、错误、不会、正确率、用时和本地教练建议。旧版 `partial` 不再出现在新横屏主学习路径；历史 Mock 数据若含 `partial`，迁移时必须显式转换或清空，不能静默混入新统计。

## 5. 页面流与状态转换

### 5.1 主流程

```text
UI-02 --登录成功--> UI-04
UI-04 --选择词库--> UI-08
UI-08 --开始第1组--> UI-09(index=0)

UI-09 --作答--> listening
listening --> transcribing
transcribing --> evaluating
evaluating --correct--> UI-09 正确反馈 --> UI-17
evaluating --wrong--> UI-09 错误反馈 --> UI-17

UI-09 --不会--> result=revealed --> UI-17
UI-17 --下一个单词且 index<29--> UI-09(index+1)
UI-17 --下一个单词且本组完成--> UI-18
```

### 5.2 离线语音状态机

```text
ready
  -> listening
  -> transcribing
  -> evaluating
  -> correct | wrong

listening/transcribing
  -> no-speech | unavailable | cancelled
  -> ready
```

- `no-speech`：允许重试，不计错、不前进。
- `unavailable`：展示离线模型或设备错误，不计错、不前进。
- `cancelled`：释放当前音频资源并返回 `ready`。
- `correct/wrong`：写入最终结果，播放反馈后进入 UI-17。

同一单词写入最终结果时必须幂等，避免双击或重复回调造成统计重复。

## 6. sherpa-onnx 离线架构

### 6.1 统一业务接口

页面组件只依赖一个与平台无关的接口：

```ts
type SpeechStatus =
  | 'ready'
  | 'listening'
  | 'transcribing'
  | 'evaluating'
  | 'no-speech'
  | 'unavailable'
  | 'cancelled';

type OfflineSpeechResult =
  | { kind: 'success'; transcript: string }
  | { kind: 'no-speech' }
  | { kind: 'unavailable'; reason: string };

interface OfflineSpeechRecognizer {
  recognize(wordId: string, signal: AbortSignal): Promise<OfflineSpeechResult>;
}
```

实现分为：

- `BrowserMockSpeechRecognizer`：本轮实现，使用 fixture，零网络、零麦克风、结果可复现。
- `AndroidSherpaOnnxRecognizer`：正式 Android 工程实现，通过 Kotlin adapter 调用本地 SDK。
- `IOSSherpaOnnxRecognizer`：正式 iPad 工程实现，通过 Swift adapter 调用本地 SDK。

浏览器 DEMO 必须明确标注“离线语音模拟”，防止客户将状态演示误认为已经完成原生 ASR 集成。

### 6.2 正式版模型边界

sherpa-onnx 官方 README 显示其支持 Android、iOS、JavaScript、WebAssembly，以及本地流式/非流式 ASR。iOS 相关应用需要按官方说明从源码构建。正式原生阶段必须：

- 使用与目标平板 CPU 架构匹配的本地模型和 runtime。
- 模型随安装包或受控离线资源包交付。
- 启动时校验模型版本、文件完整性和可用内存。
- 在目标 Android 平板与 iPad 上实测冷启动、首字延迟、整句延迟、内存与安装包体积。
- 不将浏览器 Mock 的延迟或准确率当作正式模型指标。

官方来源：[k2-fsa/sherpa-onnx README](https://github.com/k2-fsa/sherpa-onnx/blob/master/README.md)

### 6.3 本地词义评测

离线识别只负责把中文语音转成文本。词义评分继续在本地完成：

```text
ASR transcript
  -> 去空格、标点和无意义语气词
  -> 标准释义精确匹配
  -> 可接受表达/同义词匹配
  -> 必须概念与冲突概念检查
  -> correct | wrong
```

规则顺序固定且可测试，不调用云端 AI，不消耗 Token。缺少必须概念、出现冲突概念或无法命中可接受表达时判为 `wrong`。本版不提供 `partial` 中间等级。

### 6.4 隐私

- 正式版音频只在设备内存中处理，识别结束、取消或出错后立即释放。
- 不上传录音、转写文本或模型输入。
- 浏览器评审版不申请麦克风权限。
- 日志只能记录状态、耗时和错误码，不记录原始音频；若记录转写文本，必须由后续隐私设计单独授权。

## 7. 数据设计

### 7.1 核心实体

```ts
interface WordLibrary {
  id: string;
  name: string;
  gradeBand: string;
  grade?: number;
  semester?: '上册' | '下册';
  version: string;
  totalWords: number;
  units: WordUnit[];
}

interface WordUnit {
  id: string;
  title: string;
  order: number;
  groups: StudyGroup[];
}

interface StudyGroup {
  id: string;
  order: number;
  wordIds: string[]; // 最多 30 个
}

interface WordEntry {
  id: string;
  lemma: string;
  ipa: string;
  partOfSpeech?: string;
  definitionZh: string;
  acceptableAnswers: string[];
  requiredConcepts: string[];
  conflictConcepts: string[];
  pronunciationAsset?: string;
}

type AnswerGrade = 'correct' | 'wrong' | 'revealed';

interface AnswerResult {
  wordId: string;
  grade: AnswerGrade;
  answeredAt: string;
  transcript?: string;
}
```

### 7.2 分组规则

- 先按教材单元组织单词，再按单元内顺序每 30 词切分学习组。
- 同一个 `wordId` 在同一学习组中不得重复。
- 末组允许少于 30 词。
- UI-08、UI-09、UI-17 和 UI-18 必须使用同一个 `StudyGroup.wordIds` 作为单一数据源。
- `本轮总数 = StudyGroup.wordIds.length`，不得在组件内硬编码 30；只有标准演示组固定为 30。

### 7.3 DEMO fixture

实施时把已整理的八年级上册词库中第 1 单元第 1 组的 30 个已审核词条固化为受版本控制的 TypeScript/JSON fixture。运行时不直接读取本地 Excel 文件，避免部署后丢失附件路径。

每个 fixture 至少包含：英文、音标、标准中文义、可接受表达和稳定的 Mock ASR 输出。正确、错误、无语音三类 Mock 结果必须可预测，不能使用随机数。

### 7.4 本地持久化

本地状态至少保存：

- 当前词库、单元和学习组。
- 当前词索引。
- 已完成的 `AnswerResult`。
- 本关开始时间。

持久化数据必须包含 schema version。由于旧 DEMO 使用 10 词、两页和 `partial` 状态，本次需要提升 schema version；遇到旧版本或损坏数据时，安全重置当前本关并提示用户，不允许抛出白屏。

## 8. 异常处理

| 异常 | 行为 | 是否计入错误 |
| --- | --- | --- |
| 无语音/超时 | 显示“未听到有效作答”，允许重试 | 否 |
| 用户取消 | 释放资源，回到 ready | 否 |
| 浏览器 Mock fixture 缺失 | 显示评审数据错误并阻止作答 | 否 |
| 麦克风权限拒绝（正式版） | 显示权限指引，保留不会/文字降级 | 否 |
| 离线模型缺失或损坏 | 显示模型不可用，不调用云端 | 否 |
| 本地提示音失败 | 保留图标文字，继续 UI-17 | 按评分结果 |
| localStorage 损坏 | 清理本关状态并从 UI-08 重启 | 否 |
| 双击作答/重复回调 | 忽略重复写入，保持幂等 | 只记录一次 |

错误信息必须面向学生可理解；开发错误详情只写入受控 console/log，不在页面展示堆栈。

## 9. 实施边界与代码结构

本轮预计修改：

- `frontend-demo/src/tablet/TabletShell.tsx`：app-owned 横屏设备壳、Android Tablet/iPad 选择器、缩放与旋转提示；使用 React Portal 脱离受保护手机设备框。
- `frontend-demo/src/Prototype.tsx`：页面流、横屏页面和状态跳转。
- `frontend-demo/src/prototype.css`：平板横屏布局、设备适配、反馈动效。
- `frontend-demo/src/demo/tabletLibrary.ts`：30 词 fixture、词库元数据与分组规则；旧 `mockData.ts` 保留给非主路径评审页面。
- `frontend-demo/src/demo/types.ts`、`reducer.ts`、`storage.ts`：30 词状态、结果等级、schema migration。
- `frontend-demo/src/demo/offlineSpeech.ts`、`feedbackAudio.ts`：确定性离线语音 Mock 与本地反馈音。
- app-owned 测试文件：单元、集成、响应式、回归测试。

`frontend-demo/mobile-runtime.lock.json` 所列文件全部保持不变，包括 `src/App.tsx`、`src/styles.css` 和 `src/mobile/**`。现有 `MobileRuntime` 继续提供 React Context；`TabletShell` 从 `Prototype` 内通过 React Portal 渲染到 `document.body`，并隐藏空的手机设备框。若现有组件无法满足横屏布局，只能在 app-owned 层新增平板组件，不更新 runtime lock。

## 10. 测试与验收

### 10.1 单元测试

1. 单元内词条按每组最多 30 词切分，末组数量正确。
2. 当前索引从 0 顺序推进到 `group.wordIds.length - 1`。
3. `correct`、`wrong`、`revealed` 统计口径正确且三者之和等于已完成数。
4. 无语音、取消和 unavailable 不写入最终结果。
5. 同一词重复回调只写入一次。
6. 本地释义标准义、同义表达、缺失概念和冲突概念均有边界测试。
7. 旧 storage schema 与损坏数据均安全重置。

### 10.2 集成测试

1. UI-02 账号密码登录后进入 UI-04。
2. UI-04 点击词库卡片直接进入 UI-08。
3. UI-08 显示同一学习组的 30 词并进入 UI-09。
4. UI-09 正确：`作答 -> 状态机 -> ✓/叮咚 -> UI-17`。
5. UI-09 错误：`作答 -> 状态机 -> ✕/错误音 -> UI-17`。
6. UI-09 不会：不启动识别，直接进入 UI-17。
7. UI-17 下一词返回 UI-09，最后一词进入 UI-18。
8. 无语音允许重试且进度不变化。
9. 声音失败不阻塞页面跳转。
10. 页面刷新后恢复当前词和已作答结果。

### 10.3 响应式与浏览器验收

在 1280×800、1180×820、1024×600 三个横屏视口验证：

- 无横向溢出。
- UI-08 的 30 词全部可读。
- UI-09 三焦点轮播和两个按钮不重叠。
- UI-17 标准义和“下一个单词”无需不可达操作即可使用。
- 所有主触控目标不小于 44×44px。
- 竖屏显示旋转提示。
- 浏览器 console 无 error。

### 10.4 工程门禁

```bash
cd frontend-demo
npm test
npm run build
```

构建产物继续为静态站点，CloudBase 目标目录保持与当前项目实际构建输出一致。公开发布前必须再运行一次完整主流程浏览器验收。

## 11. 明确非目标

- 不在本轮创建原生 Android APK 或 iPad/iOS 工程。
- 不在浏览器 DEMO 中打包真实 sherpa-onnx 模型或申请麦克风权限。
- 不实现真实账号、教师、班级或权限后端。
- 不调用云端 ASR、云端 AI 评分或产生 Token 消耗。
- 不承诺正式原生模型的包体积、延迟、内存和准确率；这些指标必须在目标设备上实测。
- 不制作手机竖屏兼容版本。
- 不新增第二个长期维护的 tablet 子项目或并行路由。
- 不在本轮自动发布 GitHub、CloudBase 或应用商店，除非用户另行明确要求。

## 12. 主要风险与控制

| 风险 | 控制措施 |
| --- | --- |
| iPad 与 Android 横屏比例差异 | 使用可伸缩双栏/三栏网格，在三个固定视口做自动验收 |
| 30 词在小横屏中过密 | 6 列网格 + 固定最小字号；1024×600 单独门禁 |
| 旧 10 词状态污染新流程 | 提升 storage schema version 并增加迁移/重置测试 |
| 用户误认为 DEMO 已集成真实 ASR | 明确显示“离线语音模拟”，文档和页面均声明边界 |
| 声音自动播放受浏览器策略阻止 | 仅在用户点击“作答”后播放；失败不阻塞视觉反馈 |
| 正式离线模型资源占用未知 | 原生阶段在真实目标设备做模型选型与基准测试 |

## 13. 书面规格复核清单

- [x] UI-02 改为联赢智学账号/密码登录。
- [x] UI-04 使用三张词库卡片并直达 UI-08。
- [x] UI-08 使用单元 + 学习组并展示 30 词。
- [x] UI-09 使用三焦点轮播，主按钮文案为“作答”。
- [x] 正确/错误均有图标和声音反馈，并自动进入 UI-17。
- [x] UI-17 只显示标准答案。
- [x] 浏览器 Mock 与正式 sherpa-onnx 原生接入边界明确。
- [x] 30 词统计、异常恢复、响应式和自动化验收标准明确。
- [x] 用户已复核本书面规格，可以进入实施计划与 TDD。
