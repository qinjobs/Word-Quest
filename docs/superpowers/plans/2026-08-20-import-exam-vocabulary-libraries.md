# Exam Vocabulary Libraries Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use `superpowers:executing-plans` to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 将五份用户提供的考试词表转换为可审计的离线词库数据，并在 Word Quest 横屏 APP 中以五个独立词库展示、选组和闯关作答。

**Architecture:** 在 `frontend-demo/scripts/vocabulary/` 放置可重复执行的 `.doc -> text -> normalized JSON` 导入器；导入结果进入版本控制，运行时只读取本地 JSON 与 `manifest.json`。前端用统一的词库目录和异步 loader 解析“当前词库 / 单元 / 30 词学习组”，reducer 与 localStorage 验证由固定八年级样例改为以当前 session 词表为准，并以 `libraryId:groupId` 隔离学习进度。原有八年级样例、500 种子词和校本扩展词库保持可用。

**Tech Stack:** Node.js ESM、LibreOffice `soffice` headless conversion、React 19、TypeScript、Vite、Vitest、Playwright、browser localStorage。

---

## Fixed source mapping and invariants

| Library id | UI name | Source document | Independent scope |
| --- | --- | --- | --- |
| `gaokao-order` | 高考英语词汇（顺序版） | `高考英语词汇-顺序版.doc` | 排序版单独学习进度 |
| `gaokao-core-688` | 高考英语核心高频 688 词 | `高考英语核心高频688词汇.doc` | 高频词单独学习进度 |
| `zhongkao-pos` | 中考英语基础词汇（词性分类） | `中考英语基础词汇-词性分类.doc` | 词性分类单独学习进度 |
| `zhongkao-topic` | 中考英语基础词汇（话题分类） | `中考英语基础词汇-话题分类.doc` | 话题分类单独学习进度 |
| `zhongkao-alpha` | 中考英语基础词汇（字母顺序） | `中考英语基础词汇-字母顺序.doc` | 字母顺序单独学习进度 |

1. 不跨词库去重；每个词库仅按 `lemma` 的小写、空白规范化键去重。首条记录保留原始词形、音标、词性和分类；后续重复行只补全首条缺失的非空字段。
2. 每条运行时单词必须有 `id`、`lemma`、`definition`、`accepted`、`sourceOrder`、`sourceGroup`；缺失音标/词性时存空字符串。`accepted` 使用 `acceptedAnswers()` 的确定性中文切分规则。
3. 解析失败项只写入导入报告，不能作为单词渲染。拒绝页眉页脚、URL、无英文词头、无中文释义、正文统计口径行。
4. 每组最多 30 词；若原文有单元、词性或话题标题，标题必须保留为 `sourceGroup` 并用于组页面显示。跨标题的余数不拼接。
5. 不提交五份原始 `.doc` 文件；提交可运行 JSON、manifest、导入器和抽样测试 fixture。manifest 保存源文件 SHA-256 与详细计数，保证可追溯。

## File layout after implementation

```text
frontend-demo/
├── scripts/vocabulary/
│   ├── import-exam-vocabulary.mjs
│   ├── parser.mjs
│   ├── parser.test.mjs
│   └── fixtures/*.txt
├── src/demo/
│   ├── data/exam-vocabulary/manifest.json
│   ├── data/exam-vocabulary/{gaokao-order,gaokao-core-688,zhongkao-pos,zhongkao-topic,zhongkao-alpha}.json
│   ├── examVocabulary.ts
│   ├── examVocabulary.test.ts
│   ├── librarySession.ts
│   ├── librarySession.test.ts
│   ├── reducer.ts
│   ├── reducer.test.ts
│   ├── storage.ts
│   └── storage.test.ts
├── tests/word-quest-flow.spec.ts
├── package.json
└── README.md
```

## Task 1: Build a reproducible, test-first legacy DOC importer

**Files:**
- Create: `frontend-demo/scripts/vocabulary/parser.test.mjs`
- Create: `frontend-demo/scripts/vocabulary/fixtures/gaokao-order.txt`
- Create: `frontend-demo/scripts/vocabulary/fixtures/gaokao-core.txt`
- Create: `frontend-demo/scripts/vocabulary/fixtures/zhongkao-pos.txt`
- Create: `frontend-demo/scripts/vocabulary/fixtures/zhongkao-topic.txt`
- Create: `frontend-demo/scripts/vocabulary/fixtures/zhongkao-alpha.txt`
- Create: `frontend-demo/scripts/vocabulary/parser.mjs`
- Create: `frontend-demo/scripts/vocabulary/import-exam-vocabulary.mjs`
- Modify: `frontend-demo/package.json`

- [ ] **Step 1: Write red parser fixtures and tests.**
  - Cover sequence rows with number/lemma/IPA/POS/Chinese definitions, row wrapping, parenthesized alternate spelling, phrase entries, duplicated lemmas, and five heading styles.
  - Assert that the parser emits normalized fields, retains original source order/group, only deduplicates within a provided source, and reports rejected rows without silently dropping them.
  - Run: `npm run test:vocabulary-import`
  - Expected: command fails because parser module does not exist.

- [ ] **Step 2: Implement parser and audit result construction.**
  - Implement `parseVocabularyText({ libraryId, sourceName, sourceText })` in `parser.mjs`. The return shape is `{ records, duplicates, rejected, sourceGroups }`.
  - Use source-specific row readers selected by library id, but share one canonical normalizer. `sourceOrder` is the first line’s ordinal, `sourceGroup` is the most recent valid heading, and `id` is `${libraryId}-${String(sourceOrder).padStart(5, '0')}` with a deterministic suffix if necessary.
  - Reject malformed fragments into `{ lineNumber, raw, reason }`; do not throw for one bad row.
  - Implement a Node CLI importer with `--source-dir`, `--output-dir`, and optional `--soffice`. It must invoke `soffice --headless --convert-to txt:Text --outdir <temp>` through `spawnSync`, check exit code and output files, then compute each source’s SHA-256 with `node:crypto`.
  - The generated library object is `{ schemaVersion: 1, library, units, groups, words, importReport }`; the manifest is `{ schemaVersion: 1, generatedAt, libraries }` and includes source hash, input line count, imported count, duplicate count, reject count, group count, and classification count.
  - Add scripts: `test:vocabulary-import` runs `node --test scripts/vocabulary/parser.test.mjs`; `vocabulary:import` runs the CLI with explicit user-source and output paths supplied at invocation.
  - Run: `npm run test:vocabulary-import`
  - Expected: all parser fixtures pass.

- [ ] **Step 3: Check importer failures are actionable.**
  - Add tests for missing source files, `soffice` failure, no generated TXT, no valid imported rows, and an unwritable output directory (when the platform exposes this reliably).
  - Assert each error names the failing source/path and exits nonzero; never write a partial manifest.
  - Run: `npm run test:vocabulary-import`
  - Expected: all importer unit tests pass.

## Task 2: Generate, validate, and commit the five normalized offline libraries

**Files:**
- Create: `frontend-demo/src/demo/data/exam-vocabulary/manifest.json`
- Create: `frontend-demo/src/demo/data/exam-vocabulary/gaokao-order.json`
- Create: `frontend-demo/src/demo/data/exam-vocabulary/gaokao-core-688.json`
- Create: `frontend-demo/src/demo/data/exam-vocabulary/zhongkao-pos.json`
- Create: `frontend-demo/src/demo/data/exam-vocabulary/zhongkao-topic.json`
- Create: `frontend-demo/src/demo/data/exam-vocabulary/zhongkao-alpha.json`
- Create: `frontend-demo/src/demo/examVocabulary.test.ts`

- [ ] **Step 1: Run the source conversion and import exactly once against the supplied documents.**
  - Command:
    ```bash
    cd frontend-demo
    npm run vocabulary:import -- \
      --source-dir '/Users/jobs/Documents/CODEX/英文单词/docs/incoming/单词' \
      --output-dir src/demo/data/exam-vocabulary \
      --soffice '/Users/jobs/.cache/codex-runtimes/codex-primary-runtime/dependencies/bin/override/soffice'
    ```
  - Validate console report: five library ids appear; each source has a SHA-256, imported count, duplicate count, reject count, and group count.

- [ ] **Step 2: Add runtime-data regression tests before wiring UI.**
  - Import `manifest.json` and each library JSON in `examVocabulary.test.ts`.
  - Assert five unique ids, one manifest entry per JSON file, `manifest` source hashes are 64-character hex strings, each word id is unique in its own library, every `lemma` includes a Latin letter, every definition contains Han characters, `accepted` includes the main definition, no group exceeds 30 word ids, and all group ids resolve to library words.
  - Assert the documented special cases survive import: high-school core exposes 688 source entries before in-library merge, phrase entries are present in `gaokao-order`, POS headings exist in `zhongkao-pos`, topic headings exist in `zhongkao-topic`, and alphabetical sections exist in `zhongkao-alpha`.
  - Run: `npm run test:unit -- --run src/demo/examVocabulary.test.ts`
  - Expected: data tests pass and print no raw source document contents.

- [ ] **Step 3: Inspect generated artifacts and repository size.**
  - Run: `git diff --check`, `git status --short`, and `du -sh src/demo/data/exam-vocabulary`.
  - Verify that only normalized JSON is staged for this feature; no converted TXT, temporary directories, or original `.doc` file is tracked.

## Task 3: Add a runtime library catalog and session resolver

**Files:**
- Modify: `frontend-demo/src/demo/types.ts`
- Modify: `frontend-demo/src/demo/tabletLibrary.ts`
- Create: `frontend-demo/src/demo/examVocabulary.ts`
- Create: `frontend-demo/src/demo/librarySession.ts`
- Create: `frontend-demo/src/demo/librarySession.test.ts`
- Modify: `frontend-demo/src/demo/tabletLibrary.test.ts`
- Modify: `frontend-demo/src/demo/offlineSpeech.ts`
- Modify: `frontend-demo/src/demo/offlineSpeech.test.ts`

- [ ] **Step 1: Write failing resolver tests.**
  - Test that `TABLET_LIBRARIES` contains the original three cards plus the five imported cards, with each imported card’s count and unit count sourced from `manifest.json`, `mockOnly: false`, and a stable library id.
  - Test `loadVocabularyLibrary(id)` resolves the grade-8 static fixture without a network request and dynamically imports each of the five JSON assets by literal loader map. Unknown ids and malformed JSON must return typed errors, never `undefined` data.
  - Test `resolveLibrarySession(library, unitId, groupId)` returns exact active words in source order, honors group boundaries, and rejects cross-library group ids.
  - Run: `npm run test:unit -- --run src/demo/librarySession.test.ts src/demo/tabletLibrary.test.ts`
  - Expected: command fails until catalog and resolver exist.

- [ ] **Step 2: Implement catalog contracts.**
  - Extend `TabletLibraryId` with the five imported ids and add `VocabularyLibraryData`, `VocabularyUnit`, `VocabularyGroup`, `VocabularyLoadResult`, and `LibrarySession` interfaces.
  - Keep `TABLET_GROUP_WORDS` and `GRADE8_UNIT1_GROUP1` as the static test/review fixture; expose them through `loadVocabularyLibrary('grade8-s1')` as a library object. Preserve the two pre-existing Mock cards unchanged.
  - Create `examVocabulary.ts` with a literal `Record<ImportedLibraryId, () => Promise<...>>`; validate JSON schema after loading and return a user-displayable error identifier when validation fails.
  - Create `librarySession.ts` with pure helpers `findDefaultGroup`, `resolveLibrarySession`, and `progressKey`. Default group is the first group of the first unit, never a hard-coded grade-8 group.
  - Change offline speech fixture construction so it accepts the active session word list rather than importing only `TABLET_GROUP_WORDS`.
  - Run the Task 3 test command.
  - Expected: all catalog and resolver tests pass.

## Task 4: Scope reducer and persisted progress to the selected library and group

**Files:**
- Modify: `frontend-demo/src/demo/reducer.ts`
- Modify: `frontend-demo/src/demo/reducer.test.ts`
- Modify: `frontend-demo/src/demo/storage.ts`
- Modify: `frontend-demo/src/demo/storage.test.ts`

- [ ] **Step 1: Add failing reducer tests for dynamic sessions.**
  - Make `SELECT_LIBRARY` require an explicit default `LibrarySession`; add `SELECT_GROUP` to change groups in the already loaded library.
  - Test an imported group can start, answer a word, reveal a word, complete 30-or-fewer words, and transition to report.
  - Test two groups or two library ids with overlapping lemmas do not share `wordStates`, `results`, `activeWordId`, or report acknowledgement. Test actions using a word id outside the selected session return the original state.
  - Run: `npm run test:unit -- --run src/demo/reducer.test.ts`
  - Expected: command fails against fixed grade-8-only reducer behavior.

- [ ] **Step 2: Refactor reducer around immutable session progress.**
  - Bump `DemoState.schemaVersion` to `3`; introduce `progressBySession: Record<string, SessionProgress>` keyed by `progressKey(libraryId, groupId)` while keeping current selection fields at top level.
  - A `SessionProgress` contains the existing active-word, word-state, results, completion and acknowledgement fields. Initialize it from resolved session words only; no global `TABLET_GROUP_WORDS` lookup is allowed in reducer scoring/advancement/window selection.
  - Pass the current `LibrarySession` as an action payload (or through pure reducer context helper) so all validity checks use its library, unit, group and word ids. Preserve deterministic local scoring through `scoreTabletAnswer()`.
  - Update `selectWordWindow(state, session)` to use session words and return `undefined` triplets for stale or invalid selection.
  - Run: `npm run test:unit -- --run src/demo/reducer.test.ts`
  - Expected: reducer test suite passes, including original grade-8 cases.

- [ ] **Step 3: Migrate persistence safely.**
  - Use `word-quest-demo-state-v3` as the write key. Continue reading v2 and v1 only to preserve authentication/onboarding/setting values; do not attempt to map old grade-8 answer history into a data set that might have changed. Reset answer history to the valid current default session during migration.
  - Validate persisted sessions against the manifest-backed resolver before accepting records: strict top-level keys, canonical timestamps, finite counters, exact session word ids, sequential states/results, and no unknown library/group id.
  - On malformed JSON, unknown schema, unavailable localStorage, changed data hash, or invalid session, return a safe reset while preserving only authenticated state where valid.
  - Add tests for v2 migration, valid imported group round-trip, group/library isolation, malformed progress key, unknown imported library, changed/invalid word ids, storage quota error, and legacy key cleanup.
  - Run: `npm run test:unit -- --run src/demo/storage.test.ts`
  - Expected: storage test suite passes with schema version 3.

## Task 5: Wire the tablet UI to imported libraries, groups, and offline response feedback

**Files:**
- Modify: `frontend-demo/src/Prototype.tsx`
- Modify: `frontend-demo/src/prototype.css` only if the eight-card grid or long imported titles need responsive adjustments
- Modify: `frontend-demo/tests/word-quest-flow.spec.ts`
- Modify: `frontend-demo/tests/word-quest-interactions.spec.ts`

- [ ] **Step 1: Write end-to-end failures for the product path.**
  - Update the library chooser expectation from 3 to 8 cards.
  - Add a flow selecting `高考英语核心高频 688 词`, waiting for the local “词库加载中” state to resolve, choosing a displayed group, previewing at most 30 current words, starting, completing the first answer with deterministic correct feedback, and asserting the report names the selected library.
  - Add a flow for `中考英语基础词汇（话题分类）` that confirms a topic label is visible and does not display an active word from the prior high-school library.
  - Add a failure-path test that simulates a loader error and exposes retry/return buttons without a blank screen.
  - Run: `npm run test:e2e -- --grep "imported vocabulary|topic library|library loader"`
  - Expected: tests fail before UI wiring.

- [ ] **Step 2: Implement asynchronous selection and group navigation.**
  - `UI-04` renders all eight cards, sourced only from the catalog. Clicking a ready library begins local JSON loading; disable duplicate clicks and show a non-network loading message. On success, dispatch selection with the default session and navigate to `UI-08`; on failure, show retry and return-to-library buttons.
  - `UI-08` displays the selected library title, source attribution, group list with original unit/classification labels, selected group word preview (maximum 30), and group count. It must no longer render `GRADE8_UNIT1_GROUP1` or `TABLET_GROUP_WORDS` directly outside review-only fixture helpers.
  - `UI-09` receives the resolved session words for previous/current/next cards, correct/wrong/revealed feedback, progress counter, and the offline speech fixture. Correct answer shows a check/“叮咚” mock feedback, wrong answer shows an error/提示音 mock feedback, and once the session completes navigates directly to `UI-17` as approved in the tablet flow.
  - `UI-17`/`UI-18` feedback and report use current session counts and library name; never aggregate another library’s `results`.
  - Preserve `?review=1` direct routes using the grade-8 fixture when no selected runtime library exists.

- [ ] **Step 3: Make the wide-layout cards legible.**
  - In `prototype.css`, maintain a usable 2-to-4-column card grid at desktop tablet widths and a single-column fallback at small preview widths. Long names must wrap without obscuring source/count metadata or selection icon.
  - Do not change protected runtime files listed in `frontend-demo/AGENTS.md`.
  - Run the Task 5 Playwright command, then `npm run check:runtime` and `npm run build`.
  - Expected: UI flows, runtime guard, TypeScript, and production build all pass.

## Task 6: Update release notes and run the complete validation suite

**Files:**
- Modify: `README.md`
- Modify: `frontend-demo/README.md` if it exists and documents the frontend runtime

- [ ] **Step 1: Add a current-version entry to README.**
  - Document five independent imported libraries, local JSON packaging, the exact import command, source-document non-inclusion policy, 30-word group boundary, deterministic offline scoring, and current limitation that real device ASR acceptance remains separate from word-list import.
  - Do not add source documents, customer data, device identifiers, or any credentials.

- [ ] **Step 2: Run clean verification.**
  - Commands:
    ```bash
    cd frontend-demo
    npm run check:runtime
    npm run test:vocabulary-import
    npm run test:unit
    npm run test:e2e
    npm run test:sites
    npm run build
    ```
  - Then run `git diff --check`, inspect `git status --short`, and use a clean production preview to manually verify one imported high-school and one topic-classified middle-school flow.

- [ ] **Step 3: Prepare a bounded handoff commit.**
  - Stage only importer, fixtures, normalized JSON, runtime catalog/session/reducer/storage/UI/tests, and README release notes from this worktree.
  - Commit message: `feat: import independent exam vocabulary libraries`.
  - Do not push to GitHub or modify the user’s dirty primary worktree without a separate authorization.

## Final acceptance checklist

- [ ] Five supplied sources are present as five independent UI-selectable libraries.
- [ ] Cross-library duplicate words are retained in their respective source libraries; in-library duplicate behavior is documented in each import report.
- [ ] Every imported word has valid English headword, Chinese definition, deterministic accepted answer list, and source traceability.
- [ ] All learning groups contain no more than 30 words and retain source classification labels where present.
- [ ] UI-04 → UI-08 → UI-09 → UI-17 path works for at least one high-school and one middle-school imported library.
- [ ] Correct/wrong feedback works locally and direct completion enters UI-17.
- [ ] Student progress is scoped by library and group, with validated v3 local persistence and safe v1/v2 migration.
- [ ] Runtime guard, parser tests, unit tests, end-to-end tests, Sites tests, and production build pass.
