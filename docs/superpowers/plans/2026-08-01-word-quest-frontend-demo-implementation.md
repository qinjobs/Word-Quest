# Word Quest Complete Frontend Demo Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 交付一个可供最终用户完整确认的 Word Quest 移动端前端 DEMO，每页固定显示 5 个单词，并生成经过格式与视觉校验的 Excel 词库导入模板。

**Architecture:** DEMO 基于 Product Design `mobile-app` 模板，仅在 app-owned 文件中实现 UI；`DemoState` 与纯 reducer 负责确定性 Mock 业务，`FlowStack` 负责页面流，评审导航器可直达 UI-01..UI-37。Excel 使用 `@oai/artifact-tool` 从可审计的 JavaScript builder 生成四 Sheet 工作簿，前端和工作簿分别完成自动化、浏览器与渲染验收。

**Tech Stack:** React 19、TypeScript、Vite、Product Design mobile runtime、Motion、Radix Icons、Vitest、Testing Library、Playwright；`@oai/artifact-tool` 2.8.6+；Codex in-app Browser。

---

## 0. 固定文件结构

```text
frontend-demo/
├── AGENTS.md
├── package.json
├── src/
│   ├── Prototype.tsx
│   ├── prototype.css
│   └── demo/
│       ├── types.ts
│       ├── mockData.ts
│       ├── scoring.ts
│       ├── reducer.ts
│       ├── storage.ts
│       ├── scoring.test.ts
│       ├── reducer.test.ts
│       └── catalog.test.ts
├── tests/
│   ├── word-quest-flow.spec.ts
│   ├── ui-catalog.spec.ts
│   └── responsive.spec.ts
├── design-qa.md
└── artifacts/
    ├── implementation-challenge.png
    └── comparison-challenge.png
tools/
└── build_word_import_template.mjs
outputs/019fb75e-ac97-7103-846a-05fad65734cb/
├── Word-Quest-词库导入模板.xlsx
└── workbook-preview/
```

受保护文件 `frontend-demo/src/App.tsx`、`src/main.tsx`、`src/styles.css`、`src/mobile/`、runtime assets、`vite.config.ts`、Worker 与 runtime scripts 不得修改。若 `npm run check:runtime` 失败，恢复模板文件，禁止更新 lock hash 掩盖修改。

## Task 1: 初始化移动端原型和测试入口

**Files:**
- Create: `frontend-demo/`（通过官方 bootstrap script）
- Modify: `frontend-demo/package.json`
- Modify: `frontend-demo/AGENTS.md`
- Create: `frontend-demo/src/demo/catalog.test.ts`

- [ ] **Step 1: 使用官方 mobile-app 模板初始化**

Run:

```bash
node /Users/jobs/.codex/plugins/cache/openai-curated-remote/product-design/0.1.52/scripts/bootstrap-prototype.mjs \
  --template mobile-app \
  --dest /Users/jobs/Documents/英文单词/frontend-demo
cd /Users/jobs/Documents/英文单词/frontend-demo
npm ci --prefer-offline --no-audit --no-fund
```

Expected: `frontend-demo/package.json` 存在，`npm run check:runtime` 输出 PASS。

- [ ] **Step 2: 安装 unit test 依赖并增加脚本**

Run:

```bash
cd /Users/jobs/Documents/英文单词/frontend-demo
npm install --save-dev vitest@latest @testing-library/react@latest @testing-library/user-event@latest jsdom@latest
```

在原 `package.json` scripts 中增加：

```json
{
  "test:unit": "vitest run",
  "test:unit:watch": "vitest",
  "test:e2e": "playwright test tests"
}
```

- [ ] **Step 3: 写第一个目录失败测试**

Create `src/demo/catalog.test.ts`:

```ts
import { describe, expect, it } from "vitest";
import { SCREEN_CATALOG } from "./mockData";

describe("screen catalog", () => {
  it("contains UI-01 through UI-37 exactly once", () => {
    const expected = Array.from({ length: 37 }, (_, index) => `UI-${String(index + 1).padStart(2, "0")}`);
    const actual = SCREEN_CATALOG.map((screen) => screen.uiId);
    expect(actual).toEqual(expected);
    expect(new Set(actual).size).toBe(37);
  });
});
```

- [ ] **Step 4: 运行测试并确认按预期失败**

Run: `cd frontend-demo && npm run test:unit -- src/demo/catalog.test.ts`

Expected: FAIL，`./mockData` 尚不存在。

- [ ] **Step 5: 记录已确认的约束**

Append to `frontend-demo/AGENTS.md`:

```md
## Word Quest confirmed constraints

- The challenge screen always renders exactly five word rows.
- Two five-word pages form one ten-word level.
- Match the supplied deep-green five-word reference while preserving the mobile runtime.
- UI-01 through UI-37 must all be reachable from the review navigator.
- The demo is deterministic and local-only; never label mock SMS, STT, AI, FSRS, or sync as live.
```

- [ ] **Step 6: 验证并提交骨架**

Run: `cd frontend-demo && npm run check:runtime`

Expected: PASS。

```bash
git add frontend-demo
git commit -m "chore: bootstrap Word Quest mobile demo"
```

## Task 2: 定义 Mock 数据、37 页目录和评分

**Files:**
- Create: `frontend-demo/src/demo/types.ts`
- Create: `frontend-demo/src/demo/mockData.ts`
- Create: `frontend-demo/src/demo/scoring.ts`
- Create: `frontend-demo/src/demo/scoring.test.ts`
- Modify: `frontend-demo/src/demo/catalog.test.ts`

- [ ] **Step 1: 写评分失败测试**

Create `src/demo/scoring.test.ts`:

```ts
import { describe, expect, it } from "vitest";
import { scoreAnswer } from "./scoring";
import { CHALLENGE_WORDS } from "./mockData";

const range = CHALLENGE_WORDS.find((word) => word.lemma === "range")!;

describe("scoreAnswer", () => {
  it("returns correct for an accepted definition", () => {
    expect(scoreAnswer(range, "范围").grade).toBe("correct");
  });
  it("returns partial for a related concept", () => {
    expect(scoreAnswer(range, "一片区域").grade).toBe("partial");
  });
  it("returns wrong for a conflict concept", () => {
    expect(scoreAnswer(range, "偏见").grade).toBe("wrong");
  });
  it("returns revealed for do-not-know", () => {
    expect(scoreAnswer(range, "", true).grade).toBe("revealed");
  });
});
```

- [ ] **Step 2: 运行评分测试并确认失败**

Run: `cd frontend-demo && npm run test:unit -- src/demo/scoring.test.ts`

Expected: FAIL，`scoreAnswer` 与 `CHALLENGE_WORDS` 未定义。

- [ ] **Step 3: 定义共享类型**

Create `src/demo/types.ts`:

```ts
export type UiId = `UI-${string}`;
export type Grade = "correct" | "partial" | "wrong" | "revealed";
export type WordState = "unseen" | "active" | Grade;
export type ChallengeWord = {
  id: string;
  lemma: string;
  ipa: string;
  partOfSpeech: string;
  definition: string;
  accepted: string[];
  partial: string[];
  conflicts: string[];
  exampleEn: string;
  exampleZh: string;
};
export type ScreenCatalogItem = {
  uiId: UiId;
  title: string;
  group: "auth" | "today" | "learning" | "vocabulary" | "progress" | "settings" | "global";
  stateKey: string;
};
export type ScoreResult = {
  grade: Grade;
  confidence: number;
  matched: string[];
  missing: string[];
  feedback: string;
};
```

- [ ] **Step 4: 创建完整 Mock 数据**

Create `src/demo/mockData.ts`：`CHALLENGE_WORDS` 至少 20 条，前 10 条固定为 `range/prejudice/forecast/welfare/garlic/curious/journey/protect/ancient/improve`；每条都提供完整类型字段。`SCREEN_CATALOG` 按 UI-01..UI-37 顺序显式写 37 条，不使用范围缩写。

第一条必须为：

```ts
export const CHALLENGE_WORDS: ChallengeWord[] = [{
  id: "w0001",
  lemma: "range",
  ipa: "/reɪndʒ/",
  partOfSpeech: "noun",
  definition: "范围；一系列",
  accepted: ["范围", "一系列", "幅度"],
  partial: ["一片区域", "区域"],
  conflicts: ["偏见", "福利", "大蒜"],
  exampleEn: "The course covers a wide range of topics.",
  exampleZh: "这门课程涵盖广泛的主题。",
}];
```

实现时继续补齐其余 19 条，不允许空释义、空例句或测试占位文案。

- [ ] **Step 5: 实现确定性评分**

Create `src/demo/scoring.ts`:

```ts
import type { ChallengeWord, ScoreResult } from "./types";

const normalize = (value: string) => value.trim().replace(/[，。！？、\s]/g, "").toLowerCase();

export function scoreAnswer(word: ChallengeWord, answer: string, revealed = false): ScoreResult {
  if (revealed) return { grade: "revealed", confidence: 1, matched: [], missing: [word.definition], feedback: "已查看答案，本词稍后再练。" };
  const normalized = normalize(answer);
  if (!normalized || word.conflicts.some((item) => normalize(item) === normalized)) {
    return { grade: "wrong", confidence: 0.98, matched: [], missing: [word.definition], feedback: "本轮目标词义不匹配。" };
  }
  const exact = [word.definition, ...word.accepted].some((item) => normalize(item).includes(normalized) || normalized.includes(normalize(item)));
  if (exact) return { grade: "correct", confidence: 0.97, matched: [answer], missing: [], feedback: "回答包含本轮核心含义。" };
  if (word.partial.some((item) => normalize(item) === normalized)) {
    return { grade: "partial", confidence: 0.84, matched: [answer], missing: [word.definition], feedback: "方向正确，还缺少完整词义。" };
  }
  return { grade: "wrong", confidence: 0.93, matched: [], missing: [word.definition], feedback: "请对照标准词义再试一次。" };
}
```

- [ ] **Step 6: 验证并提交数据层**

Run: `cd frontend-demo && npm run test:unit -- src/demo/catalog.test.ts src/demo/scoring.test.ts`

Expected: 目录 37/37，评分 4 个测试全部 PASS。

```bash
git add frontend-demo/src/demo
git commit -m "feat: add deterministic Word Quest demo data"
```

## Task 3: 实现五词分页 reducer、恢复和重置

**Files:**
- Create: `frontend-demo/src/demo/reducer.ts`
- Create: `frontend-demo/src/demo/reducer.test.ts`
- Create: `frontend-demo/src/demo/storage.ts`

- [ ] **Step 1: 写五词分页失败测试**

Create `src/demo/reducer.test.ts`:

```ts
import { describe, expect, it } from "vitest";
import { createInitialState, demoReducer, selectVisibleWords } from "./reducer";

describe("five-word challenge", () => {
  it("returns five words for both pages", () => {
    const initial = createInitialState();
    expect(selectVisibleWords(initial)).toHaveLength(5);
    const second = demoReducer(initial, { type: "GO_TO_WORD_PAGE", page: 1 });
    expect(selectVisibleWords(second)).toHaveLength(5);
  });
  it("activates the next row after an answer", () => {
    const next = demoReducer(createInitialState(), { type: "ANSWER_WORD", wordId: "w0001", answer: "范围" });
    expect(next.wordStates.w0001).toBe("correct");
    expect(next.activeWordId).toBe("w0002");
  });
  it("does not complete before ten answers", () => {
    expect(createInitialState().levelComplete).toBe(false);
  });
});
```

- [ ] **Step 2: 运行测试并确认失败**

Run: `cd frontend-demo && npm run test:unit -- src/demo/reducer.test.ts`

Expected: FAIL，reducer 未定义。

- [ ] **Step 3: 定义并实现状态机**

`DemoState` 必须包含 `authenticated/onboardingComplete/gradeBand/dailyGoal/speechMode/wordPage/activeWordId/wordStates/results/levelComplete/pendingSync`。`selectVisibleWords` 只能按 `wordPage * 5` 切片 5 条；`ANSWER_WORD` 更新当前行并激活下一行；第 5 条完成后允许第二页，第 10 条完成后 `levelComplete=true`。

- [ ] **Step 4: 实现 localStorage 边界**

Create `src/demo/storage.ts`:

```ts
import type { DemoState } from "./reducer";
const KEY = "word-quest-demo-state-v1";
export function loadDemoState(fallback: DemoState): DemoState {
  try {
    const value = localStorage.getItem(KEY);
    return value ? ({ ...fallback, ...JSON.parse(value) } as DemoState) : fallback;
  } catch {
    return fallback;
  }
}
export const saveDemoState = (state: DemoState) => localStorage.setItem(KEY, JSON.stringify(state));
export const clearDemoState = () => localStorage.removeItem(KEY);
```

- [ ] **Step 5: 验证并提交状态管理**

Run: `cd frontend-demo && npm run test:unit`

Expected: 全部 PASS，无 warning/error。

```bash
git add frontend-demo/src/demo
git commit -m "feat: add five-word demo state machine"
```

## Task 4: 实现完整移动端页面与核心交互

**Files:**
- Modify: `frontend-demo/src/Prototype.tsx`
- Modify: `frontend-demo/src/prototype.css`
- Create: `frontend-demo/tests/word-quest-flow.spec.ts`

- [ ] **Step 1: 写主闭环浏览器失败测试**

Create `tests/word-quest-flow.spec.ts`，使用 UI 控件完成：手机号 `13800138000`、验证码 `123456`、初中、每天 10 词、设备能力、今日任务、两页各 5 词和本关结算。关键断言：

```ts
await expect(page.getByTestId("word-row")).toHaveCount(5);
await answerCurrentPage(page, ["范围", "偏见", "预测", "福利", "大蒜"]);
await page.getByRole("button", { name: "下一页" }).click();
await expect(page.getByTestId("word-row")).toHaveCount(5);
await answerCurrentPage(page, ["好奇的", "旅程", "保护", "古代的", "改善"]);
await expect(page.getByRole("heading", { name: "本关完成" })).toBeVisible();
```

`answerCurrentPage` 必须逐词点击文字作答、填写、确认和继续，不能直接调用 reducer。

- [ ] **Step 2: 运行 E2E 并确认失败**

Run: `cd frontend-demo && npm run test:e2e -- tests/word-quest-flow.spec.ts`

Expected: FAIL，手机号输入或流程按钮不存在。

- [ ] **Step 3: 建立页面组件边界**

在 `Prototype.tsx` 内定义 `AppHeader`、`BottomNav`、`ReviewNavigator`、`AuthScreens`、`TodayScreens`、`ChallengeScreen`、`VocabularyScreens`、`ProgressScreens`、`SettingsScreens`、`GlobalScreens`。页面使用真实中文文案，不出现 Lorem、占位页面或“尚未开发”。

- [ ] **Step 4: 实现登录、引导和今日任务**

固定演示码 `123456`；错误码显示内联错误；引导可选年级、每日词量和设备能力；今日页显示 `10 个待学 / 5 个新词 / 5 个复习 / 连续 7 天`；底部导航为今日、词库、进度、我的。

- [ ] **Step 5: 实现参考图五词闯关页**

`ChallengeScreen` 只渲染 `selectVisibleWords(state)` 并为每行设置 `data-testid="word-row"`。当前行展开单词、音标、词性、发音与作答区；其他行保持紧凑。语音 Mock 依次显示 idle/recording/transcribing/confirming/evaluating；文字输入使用 `KeyboardInput` 或 `MobileTextField`。完成 5 词后才显示下一页。

- [ ] **Step 6: 实现结算与其余页面**

按 `SCREEN_CATALOG` 为 UI-20..UI-37 提供词单详情、编辑词单、编辑单词、规则审核、单词详情、进度总览、易错词、单词进度、设置、设备、账号、隐私、同步、安装和错误页面。体验导航器直接切换 `stateKey`，页面显示 `data-testid="current-ui-id"`。

- [ ] **Step 7: 使用模板原生交互**

多屏使用 `FlowStack` 或 app-owned screen state；文本使用 keyboard-aware 控件；规则审核、安装提示和重置确认使用 `BottomSheet`；核心按钮都必须有真实行为。

- [ ] **Step 8: 验证并提交完整交互**

Run: `cd frontend-demo && npm run test:unit && npm run test:e2e -- tests/word-quest-flow.spec.ts`

Expected: unit 全部 PASS，E2E 完成 10 词结算。

```bash
git add frontend-demo/src/Prototype.tsx frontend-demo/src/prototype.css frontend-demo/tests
git commit -m "feat: build complete Word Quest mobile demo"
```

## Task 5: 完成视觉、37 页巡检和响应式门禁

**Files:**
- Modify: `frontend-demo/src/prototype.css`
- Create: `frontend-demo/tests/ui-catalog.spec.ts`
- Create: `frontend-demo/tests/responsive.spec.ts`

- [ ] **Step 1: 写 37 页巡检失败测试**

Create `tests/ui-catalog.spec.ts`:

```ts
import { expect, test } from "@playwright/test";
test("review navigator opens all 37 ui states", async ({ page }) => {
  await page.goto("/?review=1");
  for (let index = 1; index <= 37; index += 1) {
    const uiId = `UI-${String(index).padStart(2, "0")}`;
    await page.getByRole("button", { name: "页面目录" }).click();
    await page.getByRole("button", { name: new RegExp(`^${uiId}`) }).click();
    await expect(page.getByTestId("current-ui-id")).toHaveText(uiId);
  }
});
```

- [ ] **Step 2: 写双设备溢出失败测试**

Create `tests/responsive.spec.ts`，分别选择 iPhone 393×852 和 Pixel 10 427×952，进入 UI-09 后断言 `device-screen.scrollWidth - clientWidth <= 1`、`word-row=5`、主操作按钮可见。

- [ ] **Step 3: 运行并确认测试失败原因正确**

Run: `cd frontend-demo && npm run test:e2e -- tests/ui-catalog.spec.ts tests/responsive.spec.ts`

Expected: 至少一个页面映射或视觉约束失败，不得因语法错误失败。

- [ ] **Step 4: 应用参考图视觉 Token**

在 `prototype.css` 定义 `--green-950/#052E26`、`--green-900/#073F34`、`--green-800/#0A5B49`、`--green-500/#36D47A`、`--amber-400/#F7BE4A`、`--orange-500/#F47745`、`--paper/#F8FBF8`、`--ink/#14382F`。闯关页必须是深绿工作区、白色五词行、绿色/琥珀/橙色结果；禁止 emoji、字符箭头和手绘 SVG。

- [ ] **Step 5: 完成触控、状态和动效**

控件最小 44px；focus-visible 清晰；颜色状态带文字；五行进入间隔 40ms；active 行 180–240ms；结果揭示不超过 260ms；`prefers-reduced-motion` 关闭动画。

- [ ] **Step 6: 运行完整前端门禁**

Run:

```bash
cd frontend-demo
npm run check:runtime
npm run test:unit
npm run test:e2e
npm run build
npm run test:sites
```

Expected: 全部退出码 0，目录 37/37，两个设备无横向溢出。

- [ ] **Step 7: 提交视觉和巡检**

```bash
git add frontend-demo/src/prototype.css frontend-demo/tests
git commit -m "test: verify all Word Quest demo screens"
```

## Task 6: 生成四 Sheet Excel 导入模板

**Files:**
- Create: `tools/build_word_import_template.mjs`
- Create: `outputs/019fb75e-ac97-7103-846a-05fad65734cb/Word-Quest-词库导入模板.xlsx`
- Create: `outputs/019fb75e-ac97-7103-846a-05fad65734cb/workbook-preview/填写说明.png`
- Create: `outputs/019fb75e-ac97-7103-846a-05fad65734cb/workbook-preview/words.png`
- Create: `outputs/019fb75e-ac97-7103-846a-05fad65734cb/workbook-preview/meanings.png`
- Create: `outputs/019fb75e-ac97-7103-846a-05fad65734cb/workbook-preview/list_items.png`

- [ ] **Step 1: 加载官方 workspace runtime**

调用 `codex_app__load_workspace_dependencies`，使用其 Node executable 和 `node_modules`。在临时目录创建 `node_modules` symlink 指向返回路径；不得安装或探查其他 artifact-tool 包。

- [ ] **Step 2: 创建唯一 workbook builder**

Create `tools/build_word_import_template.mjs`，只 import `node:fs/promises`、`node:path` 与 `@oai/artifact-tool`。创建四个可见 Sheet，顺序固定为 `填写说明`、`words`、`meanings`、`list_items`，并设置 comments author 为 `jobs`。

- [ ] **Step 3: 写入字段和 5 词样例**

字段顺序严格按设计规格。`words` 样例必须为 `range/prejudice/forecast/welfare/garlic`；`meanings` 和 `list_items` 使用同一 `word_id`/`sense_key` 完整关联，必填字段不为空。

- [ ] **Step 4: 实现说明公式与数据验证**

```js
instructions.getRange("B4").formulas = [["=COUNTA('words'!A2:A1001)"]];
instructions.getRange("B5").formulas = [["=COUNTA('meanings'!A2:A2001)"]];
instructions.getRange("B6").formulas = [["=COUNTA('list_items'!A2:A1001)"]];
instructions.getRange("B7").formulas = [["=COUNTIF('meanings'!A2:A2001,\"<>\")-COUNTIFS('meanings'!A2:A2001,\"<>\",'meanings'!H2:H2001,\"approved\")"]];
```

验证范围：`words!D2:D1001` 词性枚举；`meanings!G2:G2001` 整数 1–999；`meanings!H2:H2001` draft/reviewing/approved/rejected；`list_items!D2:E1001` 1–12；`F2:F1001` 1–5；`G2:G1001` 1–1000。

- [ ] **Step 5: 应用专业格式**

隐藏 gridlines、冻结表头、创建唯一命名 tables；标题深绿、表头中绿、输入区白色；ID/lemma 为文本；条件格式突出空必填、重复 ID/sense_key、非 approved meanings。`list_items.sort_order` 重复仅在同一 `list_key` 内判定，不同词单允许使用相同顺序号。只格式化使用区与预留区。

- [ ] **Step 6: 导出并渲染四个 Sheet**

最终文件固定输出：

```text
/Users/jobs/Documents/英文单词/outputs/019fb75e-ac97-7103-846a-05fad65734cb/Word-Quest-词库导入模板.xlsx
```

对四 Sheet 调用 `workbook.render` 并保存预览图；export/render 任一错误立即停止。

- [ ] **Step 7: 检查结构、公式和视觉**

使用 `workbook.inspect` 验证四 Sheet、关键值/公式/tables；使用 regex 扫描 `#REF!|#DIV/0!|#VALUE!|#NAME\?|#N/A`；用 `view_image` 检查四张预览，无裁切、重叠或不可读表头。

Expected: 4 Sheet，5/5/5 条完整关联样例，公式错误 0，四张预览通过。

- [ ] **Step 8: 提交工作簿**

```bash
git add tools/build_word_import_template.mjs outputs/019fb75e-ac97-7103-846a-05fad65734cb
git commit -m "feat: add Word Quest vocabulary import template"
```

## Task 7: 浏览器验收、设计对比和最终 QA

**Files:**
- Create: `frontend-demo/artifacts/implementation-challenge.png`
- Create: `frontend-demo/artifacts/comparison-challenge.png`
- Create: `frontend-demo/design-qa.md`

- [ ] **Step 1: 启动并保持预览**

Run: `cd frontend-demo && npm run dev -- --host 0.0.0.0 --port 4173 --strictPort`

Expected: Vite 监听 4173，无编译错误，进程保持运行。

- [ ] **Step 2: 在 Codex in-app Browser 验证**

打开 `http://localhost:4173/?review=UI-09`，验证登录、引导、两页 5 词、结算、底部导航、词库规则审核、同步重试和重置 DEMO。浏览器 console error 必须为 0，核心按钮均有反馈。

- [ ] **Step 3: 捕获 1:1 实现截图**

确认 `[data-phone-screen]` CSS 尺寸为 393×852，仅捕获 `device-screen` 内容到 `artifacts/implementation-challenge.png`。

- [ ] **Step 4: 生成组合对比**

把参考图和实现截图按等高规范化后左右并排到 `artifacts/comparison-challenge.png`。组合图只用于 QA，不作为应用资产。

- [ ] **Step 5: 执行 design QA 循环**

同时打开参考图、实现图和组合图，按字体、间距、颜色、图标/资产、文案五个必查面比较。任何 P0/P1/P2 必须修复、重截、重新组合和重新比较，并在 `design-qa.md` 保留历史。

- [ ] **Step 6: 完成 QA 报告**

`design-qa.md` 记录 source/implementation 路径和像素、393×852 CSS viewport、density、状态、全图/局部证据、交互、console 和比较历史。只有无可执行 P0/P1/P2 时写 `final result: passed`。

- [ ] **Step 7: 运行交付前完整验证**

Run:

```bash
cd frontend-demo
npm run check:runtime
npm run test:unit
npm run test:e2e
npm run build
npm run test:sites
cd ..
git diff --check
git status --short
```

重新运行 Excel builder 的 inspect/error scan，确认最终 `.xlsx` 存在且非空。

- [ ] **Step 8: 提交验收证据**

```bash
git add frontend-demo/design-qa.md frontend-demo/artifacts frontend-demo/src frontend-demo/tests
git commit -m "test: complete Word Quest demo design QA"
```

## 8. 规格覆盖检查

| 明确要求 | 实施任务 | 完成证据 |
| --- | --- | --- |
| 每页显示 5 个单词 | Task 3、4、5 | reducer test + E2E `word-row=5` |
| 参考附件视觉 | Task 4、5、7 | 组合对比图 + `design-qa.md passed` |
| 整个系统前端页面 DEMO | Task 2、4、5 | UI-01..UI-37 catalog + 37 页巡检 |
| 可给最终用户确认 | Task 4、5、7 | 完整主流程、页面目录、浏览器预览 |
| 生成单词导入格式 | Task 6 | 四 Sheet `.xlsx` + inspect + 四页渲染 |
| 两页组成 10 词关卡 | Task 3、4 | reducer/E2E 到结算 |
| 手机双设备响应式 | Task 5、7 | runtime check + 双设备 overflow tests |
| Mock 不冒充真实服务 | Task 2、3、4 | 固定文案、确定性数据、无外部请求 |

## 9. 执行顺序与检查点

```mermaid
flowchart LR
    A["Task 1 模板"] --> B["Task 2 数据与评分"]
    B --> C["Task 3 五词状态机"]
    C --> D["Task 4 全页面交互"]
    D --> E["Task 5 视觉与巡检"]
    E --> F["Task 7 浏览器与设计 QA"]
    A --> G["Task 6 Excel 模板"]
    G --> F
```

检查点：

1. Task 1–3：纯逻辑单测证明五词分页、10 词结算和确定性评分。
2. Task 4–5：浏览器自动化证明主流程与 37 个页面/状态都可进入。
3. Task 6：工作簿结构、公式、数据验证和四页视觉通过。
4. Task 7：本地预览保持运行，设计 QA 为 passed，完整门禁全部退出码 0。
