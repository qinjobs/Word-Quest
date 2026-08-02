# Word Quest Tablet Landscape Review Demo Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace the existing portrait phone review flow with an Android Tablet/iPad landscape DEMO covering account login, three library cards, a 30-word preview, offline-speech Mock answering, icon/sound feedback, standard-answer review, and a 30-word report.

**Architecture:** Keep every protected mobile-runtime file byte-for-byte unchanged. Render a new app-owned `TabletShell` from `Prototype` through a React Portal, keep reusable legacy review screens available inside that shell, and move new 30-word grouping, binary scoring, storage v2, speech Mock, and feedback audio into focused pure modules. The browser DEMO never opens a microphone or network connection; future Kotlin/Swift adapters implement the same `OfflineSpeechRecognizer` contract for sherpa-onnx.

**Tech Stack:** React 19, TypeScript 7, React Portal, Vitest 4, Testing Library, Playwright 1.61, Web Audio API, Vite 8, existing Radix UI icons and app-owned CSS.

---

## Baseline and protected boundary

Verified before planning on 2026-08-02:

```text
npm run test:unit -> 7 files, 73 tests passed
npm run build     -> passed; existing >500kB chunk warning remains
npm run check:runtime -> 28 protected files passed
```

Do not modify any path listed in `frontend-demo/mobile-runtime.lock.json`, including `src/App.tsx`, `src/styles.css`, `src/mobile/**`, runtime scripts, worker code, or device assets. Do not run `npm run update:runtime-lock`.

## File map

- Create `frontend-demo/src/demo/tabletLibrary.ts`: exact 30-word grade-8 fixture, library cards, group metadata, and 30-word chunking.
- Create `frontend-demo/src/demo/tabletLibrary.test.ts`: fixture integrity, stable IDs, grouping, and metadata tests.
- Modify `frontend-demo/src/demo/types.ts`: tablet library/group types and binary answer type without removing legacy `Grade`.
- Modify `frontend-demo/src/demo/scoring.ts`: binary tablet scoring that maps the legacy partial case to wrong.
- Modify `frontend-demo/src/demo/scoring.test.ts`: binary scoring tests.
- Modify `frontend-demo/src/demo/reducer.ts`: schema v2, selected library/unit/group, session start time, 30-word active index, last completed word, idempotent results, and no page split.
- Modify `frontend-demo/src/demo/reducer.test.ts`: 30-word reducer and selector coverage.
- Modify `frontend-demo/src/demo/storage.ts`: strict `word-quest-demo-state-v2` validation and safe v1 reset.
- Modify `frontend-demo/src/demo/storage.test.ts`: v2 round-trip, old-state rejection, corruption, and completion tests.
- Create `frontend-demo/src/demo/offlineSpeech.ts`: platform-neutral recognizer contract and deterministic browser implementation.
- Create `frontend-demo/src/demo/offlineSpeech.test.ts`: success, wrong transcript fixture, no-speech, unavailable, and abort coverage.
- Create `frontend-demo/src/demo/feedbackAudio.ts`: local Web Audio correct/wrong tones with explicit success/failure return.
- Create `frontend-demo/src/demo/feedbackAudio.test.ts`: Web Audio scheduling and failure coverage.
- Create `frontend-demo/src/tablet/TabletShell.tsx`: app-owned portal, device selector, frame scaling, and orientation message.
- Create `frontend-demo/src/tablet/TabletShell.test.tsx`: default iPad and Android switch tests.
- Create `frontend-demo/src/demo/tabletReport.ts`: correct/wrong/revealed metrics for one study group.
- Create `frontend-demo/src/demo/tabletReport.test.ts`: totals, percentage, zero state, and coach copy tests.
- Modify `frontend-demo/src/Prototype.tsx`: UI-02, UI-04, UI-08, UI-09, UI-17, UI-18, resume routing, speech state machine, and `TabletShell` integration.
- Modify `frontend-demo/src/demo/mockData.ts`: update the six core catalog labels while preserving UI-01..UI-37.
- Modify `frontend-demo/src/prototype.css`: tablet frame, landscape pages, three-focus carousel, feedback overlay, report, and orientation rules.
- Modify `frontend-demo/tests/word-quest-flow.spec.ts`: login/library/30-word main flow.
- Modify `frontend-demo/tests/word-quest-interactions.spec.ts`: speech success, wrong, no-speech, revealed, persistence, and report assertions.
- Modify `frontend-demo/tests/responsive.spec.ts`: iPad/Android/minimum landscape geometry and accessibility gates.
- Modify `frontend-demo/tests/ui-catalog.spec.ts`: use `tablet-screen` while retaining 37-screen review coverage.
- Modify `frontend-demo/design-qa.md`: final landscape evidence and `final result: passed`.

### Task 1: Add the exact 30-word library and group model

**Files:**
- Create: `frontend-demo/src/demo/tabletLibrary.test.ts`
- Create: `frontend-demo/src/demo/tabletLibrary.ts`
- Modify: `frontend-demo/src/demo/types.ts:1-33`

- [ ] **Step 1: Write the failing fixture and grouping tests**

Create `frontend-demo/src/demo/tabletLibrary.test.ts`:

```ts
import { describe, expect, it } from 'vitest';
import {
  GRADE8_UNIT1_GROUP1,
  TABLET_GROUP_WORDS,
  TABLET_LIBRARIES,
  chunkWordIds,
} from './tabletLibrary';

describe('tablet library fixture', () => {
  it('contains one stable 30-word grade-8 group', () => {
    expect(TABLET_GROUP_WORDS).toHaveLength(30);
    expect(GRADE8_UNIT1_GROUP1.wordIds).toEqual(TABLET_GROUP_WORDS.map((word) => word.id));
    expect(new Set(GRADE8_UNIT1_GROUP1.wordIds).size).toBe(30);
    expect(TABLET_GROUP_WORDS[0]).toMatchObject({ id: 'g8s1-0001', lemma: 'dinosaur', definition: '恐龙' });
    expect(TABLET_GROUP_WORDS[29]).toMatchObject({ id: 'g8s1-0030', lemma: 'schedule', definition: '日程安排' });
  });

  it('chunks a unit into groups of at most 30 words', () => {
    const ids = Array.from({ length: 61 }, (_, index) => `word-${index + 1}`);
    expect(chunkWordIds(ids)).toEqual([ids.slice(0, 30), ids.slice(30, 60), ids.slice(60)]);
  });

  it('exposes three explicit library cards with only the grade-8 source marked real', () => {
    expect(TABLET_LIBRARIES.map(({ id }) => id)).toEqual(['grade8-s1', 'core-seed-500', 'school-extension']);
    expect(TABLET_LIBRARIES.filter(({ mockOnly }) => !mockOnly)).toHaveLength(1);
  });
});
```

- [ ] **Step 2: Run the focused test and verify RED**

```bash
cd frontend-demo
npx vitest run src/demo/tabletLibrary.test.ts
```

Expected: FAIL because `./tabletLibrary` does not exist.

- [ ] **Step 3: Add the tablet types and complete fixture**

Append to `frontend-demo/src/demo/types.ts`:

```ts
export type TabletLibraryId = 'grade8-s1' | 'core-seed-500' | 'school-extension';
export type TabletAnswerGrade = 'correct' | 'wrong' | 'revealed';
export type TabletScoreResult = Omit<ScoreResult, 'grade'> & { grade: 'correct' | 'wrong' };

export interface TabletAnswerResult extends Omit<ScoreResult, 'grade'> {
  wordId: string;
  grade: TabletAnswerGrade;
  answeredAt: string;
}

export interface TabletLibraryCard {
  id: TabletLibraryId;
  name: string;
  sourceLabel: string;
  totalWords: number;
  unitCount: number;
  mockOnly: boolean;
}

export interface StudyGroup {
  id: string;
  unitId: string;
  unitTitle: string;
  order: number;
  wordIds: string[];
}
```

Create `frontend-demo/src/demo/tabletLibrary.ts`:

```ts
import type { ChallengeWord, StudyGroup, TabletLibraryCard } from './types';

type Grade8Row = readonly [number, string, string, string, string];

const RAW_GRADE8_GROUP1: readonly Grade8Row[] = [
  [1, 'dinosaur', '/ˈdaɪnəsɔːr/', 'n.', '恐龙'],
  [2, 'intelligent', '/ɪnˈtelɪdʒənt/', 'adj.', '有才智的；聪明的'],
  [3, 'talented', '/ˈtæləntɪd/', 'adj.', '有才能的；天才的'],
  [4, 'artistic', '/ɑːrˈtɪstɪk/', 'adj.', '有艺术天赋的；（尤指）有美术才能的'],
  [5, 'perhaps', '/pərˈhæps/', 'adv.', '可能；大概；也许'],
  [6, 'notebook', '/ˈnoʊtbʊk/', 'n.', '笔记本'],
  [7, 'vehicle', '/ˈviːəkl/', 'n.', '交通工具；车辆'],
  [8, 'prehistoric', '/ˌpriːhɪˈstɔːrɪk/', 'adj.', '史前的'],
  [9, 'completely', '/kəmˈpliːtli/', 'adv.', '完全地；彻底地'],
  [10, 'original', '/əˈrɪdʒənl/', 'adj.', '原来的；起初的'],
  [11, 'birth', '/bɜːrθ/', 'n.', '出生'],
  [12, 'suffering', '/ˈsʌfərɪŋ/', 'n.', '苦难；疼痛'],
  [13, 'artist', '/ˈɑːrtɪst/', 'n.', '艺术家；（尤指）画家'],
  [14, 'death', '/deθ/', 'n.', '死；死亡'],
  [15, 'whole', '/hoʊl/', 'adj.', '全部的；所有的'],
  [16, 'piece', '/piːs/', 'n.', '一首，一篇（作品）'],
  [17, 'editor', '/ˈedɪtər/', 'n.', '（书籍的）编辑'],
  [18, 'organize', '/ˈɔːrɡənaɪz/', 'v.', '安排；组织'],
  [19, 'order', '/ˈɔːrdər/', 'n.', '顺序'],
  [20, 'record', '/ˈrekərd/', 'v.', '记录'],
  [21, 'die out', '/daɪ aʊt/', '短语', '灭绝'],
  [22, 'a type of', '/ə taɪp əv/', '短语', '一种'],
  [23, 'be related to', '/bi rɪˈleɪtɪd tu/', '短语', '与……属于同一种类'],
  [24, 'general education', '/ˈdʒenrəl ˌedʒuˈkeɪʃn/', '短语', '通识教育'],
  [25, 'go back a long way', '/ɡoʊ bæk ə lɔːŋ weɪ/', '短语', '历史悠久'],
  [26, 'be similar to', '/bi ˈsɪmələr tu/', '短语', '与……相似'],
  [27, 'alphabetical order', '/ˌælfəˈbetɪkl ˈɔːrdər/', '短语', '字母顺序'],
  [28, 'play an important role', '/pleɪ ən ɪmˈpɔːrtnt roʊl/', '短语', '起到重要作用'],
  [29, 'flight', '/flaɪt/', 'n.', '（尤指乘飞机的）航程'],
  [30, 'schedule', '/ˈskedʒuːl/', 'n.', '日程安排'],
];

const acceptedAnswers = (definition: string): string[] => Array.from(new Set(
  [definition, ...definition.split(/[；，、]/u)].map((value) => value.trim()).filter(Boolean),
));

export const TABLET_GROUP_WORDS: ChallengeWord[] = RAW_GRADE8_GROUP1.map(
  ([sequence, lemma, ipa, partOfSpeech, definition]) => ({
    id: `g8s1-${String(sequence).padStart(4, '0')}`,
    lemma,
    ipa,
    partOfSpeech,
    definition,
    accepted: acceptedAnswers(definition),
    partial: [],
    conflicts: [],
    exampleEn: `The ${lemma.includes(' ') ? 'expression' : 'word'} "${lemma}" is in today's lesson.`,
    exampleZh: `今天的课程中有“${lemma}”这个${lemma.includes(' ') ? '短语' : '单词'}。`,
  }),
);

export function chunkWordIds(wordIds: readonly string[], size = 30): string[][] {
  if (!Number.isInteger(size) || size <= 0) throw new RangeError('Group size must be a positive integer.');
  return Array.from({ length: Math.ceil(wordIds.length / size) }, (_, index) => (
    wordIds.slice(index * size, (index + 1) * size)
  ));
}

export const GRADE8_UNIT1_GROUP1: StudyGroup = {
  id: 'grade8-s1-unit1-group1',
  unitId: 'grade8-s1-unit1',
  unitTitle: '八年级上册 · 第1单元',
  order: 1,
  wordIds: TABLET_GROUP_WORDS.map((word) => word.id),
};

export const TABLET_LIBRARIES: TabletLibraryCard[] = [
  { id: 'grade8-s1', name: '八年级上册英语单词', sourceLabel: '当前教材', totalWords: 266, unitCount: 9, mockOnly: false },
  { id: 'core-seed-500', name: '中小学核心种子词汇', sourceLabel: '自有释义', totalWords: 500, unitCount: 17, mockOnly: true },
  { id: 'school-extension', name: '校本拓展英语词汇', sourceLabel: '管理员导入', totalWords: 30, unitCount: 1, mockOnly: true },
];
```

- [ ] **Step 4: Run the focused test and verify GREEN**

```bash
cd frontend-demo
npx vitest run src/demo/tabletLibrary.test.ts
```

Expected: 3 tests pass.

- [ ] **Step 5: Commit the fixture boundary**

```bash
git add frontend-demo/src/demo/types.ts frontend-demo/src/demo/tabletLibrary.ts frontend-demo/src/demo/tabletLibrary.test.ts
git commit -m "feat: add grade eight tablet study group"
```

### Task 2: Convert scoring and reducer state to one 30-word group

**Files:**
- Modify: `frontend-demo/src/demo/scoring.test.ts`
- Modify: `frontend-demo/src/demo/scoring.ts`
- Modify: `frontend-demo/src/demo/reducer.test.ts`
- Modify: `frontend-demo/src/demo/reducer.ts`

- [ ] **Step 1: Add failing binary-scoring and 30-word reducer tests**

Add to `frontend-demo/src/demo/scoring.test.ts`:

```ts
import { scoreTabletAnswer } from './scoring';

it('maps a legacy partial phrase to wrong in the tablet flow', () => {
  expect(scoreTabletAnswer(range, '一片区域').grade).toBe('wrong');
});
```

Replace the 5/10-word page tests in `frontend-demo/src/demo/reducer.test.ts` with:

```ts
import { TABLET_GROUP_WORDS } from './tabletLibrary';
import { createInitialState, demoReducer, selectWordWindow } from './reducer';

const createStartedState = () => demoReducer(
  demoReducer(createInitialState(), { type: 'SELECT_LIBRARY', libraryId: 'grade8-s1' }),
  { type: 'START_GROUP', startedAt: '2026-08-02T08:00:00.000Z' },
);

const answerActive = (state = createStartedState()) => {
  const word = TABLET_GROUP_WORDS.find(({ id }) => id === state.activeWordId);
  if (!word) throw new Error('Active tablet word must exist.');
  return demoReducer(state, {
    type: 'ANSWER_WORD',
    wordId: word.id,
    answer: word.accepted[0],
    answeredAt: '2026-08-02T08:00:00.000Z',
  });
};

it('starts one 30-word group with the first word active', () => {
  const state = createInitialState();
  expect(Object.keys(state.wordStates)).toHaveLength(30);
  expect(state.activeWordId).toBe('g8s1-0001');
  expect(state.lastCompletedWordId).toBeNull();
});

it('selects a library and exposes previous/current/next words', () => {
  const selected = demoReducer(createInitialState(), { type: 'SELECT_LIBRARY', libraryId: 'grade8-s1' });
  expect(selected).toMatchObject({ selectedLibraryId: 'grade8-s1', onboardingComplete: true });
  expect(selectWordWindow(selected).map((word) => word?.id ?? null)).toEqual([null, 'g8s1-0001', 'g8s1-0002']);
  expect(demoReducer(selected, { type: 'START_GROUP', startedAt: '2026-08-02T08:00:00.000Z' }).sessionStartedAt)
    .toBe('2026-08-02T08:00:00.000Z');
});

it('completes only after the thirtieth final result', () => {
  let state = createStartedState();
  for (let index = 0; index < 29; index += 1) state = answerActive(state);
  expect(state.levelComplete).toBe(false);
  state = answerActive(state);
  expect(state.levelComplete).toBe(true);
  expect(state.activeWordId).toBeNull();
  expect(Object.keys(state.results)).toHaveLength(30);
});

it('records revealed and ignores duplicate completion callbacks', () => {
  const initial = createStartedState();
  const revealed = demoReducer(initial, { type: 'REVEAL_WORD', wordId: 'g8s1-0001', answeredAt: '2026-08-02T08:00:00.000Z' });
  const duplicate = demoReducer(revealed, { type: 'ANSWER_WORD', wordId: 'g8s1-0001', answer: '恐龙', answeredAt: '2026-08-02T08:00:01.000Z' });
  expect(revealed.results['g8s1-0001']?.grade).toBe('revealed');
  expect(duplicate).toBe(revealed);
});
```

- [ ] **Step 2: Run the focused tests and verify RED**

```bash
cd frontend-demo
npx vitest run src/demo/scoring.test.ts src/demo/reducer.test.ts
```

Expected: FAIL because `scoreTabletAnswer`, `SELECT_LIBRARY`, `lastCompletedWordId`, and `selectWordWindow` do not exist.

- [ ] **Step 3: Implement binary scoring and the 30-word reducer**

Add to `frontend-demo/src/demo/scoring.ts`:

```ts
import type { TabletScoreResult } from './types';

export function scoreTabletAnswer(word: ChallengeWord, answer: string): TabletScoreResult {
  const result = scoreAnswer(word, answer);
  const binary = result.grade === 'partial'
    ? { ...result, grade: 'wrong', confidence: 0.85, feedback: '释义不够准确，请查看标准答案。' }
    : result;
  return binary.grade === 'correct' ? binary : { ...binary, grade: 'wrong' };
}
```

In `frontend-demo/src/demo/reducer.ts`, retain grade/daily-goal preferences for secondary review pages, set `SPEECH_MODES = ['offline'] as const`, set `speechMode: 'offline'` and `dailyGoal: 30`, remove `wordPage`, and add:

```ts
import { GRADE8_UNIT1_GROUP1, TABLET_GROUP_WORDS, TABLET_LIBRARIES } from './tabletLibrary';
import { scoreTabletAnswer } from './scoring';
import type { TabletAnswerResult, TabletLibraryId } from './types';

export const SPEECH_MODES = ['offline'] as const;

export interface DemoState {
  schemaVersion: 2;
  authenticated: boolean;
  onboardingComplete: boolean;
  selectedLibraryId: TabletLibraryId | null;
  selectedUnitId: string | null;
  selectedGroupId: string | null;
  sessionStartedAt: string | null;
  gradeBand: GradeBand | null;
  dailyGoal: DailyGoal;
  speechMode: SpeechMode;
  activeWordId: string | null;
  lastCompletedWordId: string | null;
  wordStates: Record<string, WordState>;
  results: Record<string, TabletAnswerResult>;
  levelComplete: boolean;
  pendingSync: number;
}

export type DemoAction =
  | { type: 'AUTHENTICATE' }
  | { type: 'SIGN_OUT' }
  | { type: 'COMPLETE_ONBOARDING' }
  | { type: 'SELECT_LIBRARY'; libraryId: TabletLibraryId }
  | { type: 'START_GROUP'; startedAt: string }
  | { type: 'ANSWER_WORD'; wordId: string; answer: string; answeredAt: string }
  | { type: 'REVEAL_WORD'; wordId: string; answeredAt: string }
  | { type: 'QUEUE_SYNC_EVENT' }
  | { type: 'RETRY_SYNC' }
  | { type: 'RESET' }
  | { type: 'SET_GRADE_BAND'; gradeBand: GradeBand }
  | { type: 'SET_DAILY_GOAL'; dailyGoal: DailyGoal }
  | { type: 'SET_SPEECH_MODE'; speechMode: SpeechMode };

export function createInitialState(): DemoState {
  return {
    schemaVersion: 2,
    authenticated: false,
    onboardingComplete: false,
    selectedLibraryId: null,
    selectedUnitId: null,
    selectedGroupId: null,
    sessionStartedAt: null,
    gradeBand: '初中',
    dailyGoal: 30,
    speechMode: 'offline',
    activeWordId: GRADE8_UNIT1_GROUP1.wordIds[0] ?? null,
    lastCompletedWordId: null,
    wordStates: Object.fromEntries(GRADE8_UNIT1_GROUP1.wordIds.map((id, index) => [id, index === 0 ? 'active' : 'unseen'])),
    results: {},
    levelComplete: false,
    pendingSync: 3,
  };
}

export function selectWordWindow(state: DemoState) {
  const index = TABLET_GROUP_WORDS.findIndex(({ id }) => id === state.activeWordId);
  return index < 0
    ? [undefined, undefined, undefined] as const
    : [TABLET_GROUP_WORDS[index - 1], TABLET_GROUP_WORDS[index], TABLET_GROUP_WORDS[index + 1]] as const;
}
```

Use the existing `completeActiveWord` guard, change its result parameter to `TabletAnswerResult`, require a selected group and non-null `sessionStartedAt`, replace its word source with `TABLET_GROUP_WORDS`, set `lastCompletedWordId: wordId`, and add this reducer branch:

```ts
case 'SELECT_LIBRARY':
  return TABLET_LIBRARIES.some(({ id }) => id === action.libraryId)
    ? {
        ...state,
        selectedLibraryId: action.libraryId,
        selectedUnitId: GRADE8_UNIT1_GROUP1.unitId,
        selectedGroupId: GRADE8_UNIT1_GROUP1.id,
        onboardingComplete: true,
      }
    : state;
case 'START_GROUP':
  return state.selectedGroupId === GRADE8_UNIT1_GROUP1.id
    && Number.isFinite(Date.parse(action.startedAt))
    ? { ...state, sessionStartedAt: state.sessionStartedAt ?? action.startedAt }
    : state;
case 'ANSWER_WORD': {
  const word = TABLET_GROUP_WORDS.find(({ id }) => id === action.wordId);
  if (!word || !Number.isFinite(Date.parse(action.answeredAt))) return state;
  return completeActiveWord(state, word.id, {
    ...scoreTabletAnswer(word, action.answer),
    wordId: word.id,
    answeredAt: action.answeredAt,
  });
}
```

Update `REVEAL_WORD` in the same reducer step to require a valid `answeredAt` and construct a `TabletAnswerResult` with `wordId`, `grade: 'revealed'`, `answeredAt`, `confidence: 1`, empty `matched`, the standard definition in `missing`, and student-facing feedback. This preserves the approved per-answer timestamp without storing raw audio.

- [ ] **Step 4: Run focused and full unit tests and verify GREEN**

```bash
cd frontend-demo
npx vitest run src/demo/scoring.test.ts src/demo/reducer.test.ts
npm run test:unit
```

Expected: focused tests and the full unit suite pass. The replaced reducer assertions now cover the first active word, all 29 unseen words, binary correct/wrong/revealed transitions, duplicate-callback idempotency, 30th-word completion, `START_GROUP`, authentication/preferences, sync retry, reset, and sign-out persistence; no 5-word page assertion remains.

The preference test must assert that `SET_SPEECH_MODE` accepts only `offline`; the old `hybrid` and `online` values are rejected and storage v2 rejects them. This prevents a hidden cloud-ASR fallback from surviving outside the main path.

- [ ] **Step 5: Commit the state transition**

```bash
git add frontend-demo/src/demo/scoring.ts frontend-demo/src/demo/scoring.test.ts frontend-demo/src/demo/reducer.ts frontend-demo/src/demo/reducer.test.ts
git commit -m "feat: convert learning state to thirty words"
```

### Task 3: Add strict storage v2 and safe old-state reset

**Files:**
- Modify: `frontend-demo/src/demo/storage.test.ts`
- Modify: `frontend-demo/src/demo/storage.ts`

- [ ] **Step 1: Write failing storage v2 tests**

In `frontend-demo/src/demo/storage.test.ts`, import `loadDemoStateSnapshot`, set `STORAGE_KEY` to `word-quest-demo-state-v2`, make `answerWords` first dispatch `AUTHENTICATE`, `SELECT_LIBRARY`, then `START_GROUP` with `2026-08-02T08:00:00.000Z`, and pass stable ISO `answeredAt` values to every answer action. Add:

```ts
it('reports the legacy ten-word key as a safe reset', () => {
  const storage = new MemoryStorage();
  vi.stubGlobal('localStorage', storage);
  storage.values.set('word-quest-demo-state-v1', JSON.stringify({ authenticated: true }));
  const fallback = createInitialState();
  const snapshot = loadDemoStateSnapshot(fallback);
  expect(snapshot).toMatchObject({
    status: 'reset',
    state: { authenticated: true, selectedLibraryId: 'grade8-s1', results: {}, sessionStartedAt: null },
  });
  expect(loadDemoState(fallback)).toEqual(snapshot.state);
});

it('reports malformed v2 JSON as a reset without throwing', () => {
  const storage = new MemoryStorage();
  vi.stubGlobal('localStorage', storage);
  storage.values.set(STORAGE_KEY, '{not valid json');
  expect(loadDemoStateSnapshot(createInitialState())).toMatchObject({
    status: 'reset',
    state: { authenticated: false, results: {}, levelComplete: false },
  });
});

it('round-trips a valid twenty-nine-answer state and completed state', () => {
  const storage = new MemoryStorage();
  vi.stubGlobal('localStorage', storage);
  const almostDone = answerWords(29);
  expect(almostDone).toMatchObject({
    schemaVersion: 2,
    selectedUnitId: 'grade8-s1-unit1',
    selectedGroupId: 'grade8-s1-unit1-group1',
    sessionStartedAt: '2026-08-02T08:00:00.000Z',
  });
  expect(saveDemoState(almostDone)).toBe(true);
  expect(loadDemoState(createInitialState())).toEqual(almostDone);
  const done = answerWords(30);
  expect(saveDemoState(done)).toBe(true);
  expect(loadDemoState(createInitialState())).toEqual(done);
});

it('rejects partial grades and mismatched lastCompletedWordId', () => {
  const storage = new MemoryStorage();
  vi.stubGlobal('localStorage', storage);
  const answered = answerWords(1);
  const wordId = TABLET_GROUP_WORDS[0].id;
  storage.values.set(STORAGE_KEY, JSON.stringify({
    ...answered,
    wordStates: { ...answered.wordStates, [wordId]: 'partial' },
    results: { ...answered.results, [wordId]: { ...answered.results[wordId], grade: 'partial' } },
  }));
  expect(loadDemoStateSnapshot(createInitialState())).toMatchObject({
    status: 'reset',
    state: { authenticated: true, selectedLibraryId: 'grade8-s1', results: {} },
  });
  storage.values.set(STORAGE_KEY, JSON.stringify({ ...answered, lastCompletedWordId: 'missing-word' }));
  expect(loadDemoStateSnapshot(createInitialState())).toMatchObject({
    status: 'reset',
    state: { authenticated: true, selectedLibraryId: 'grade8-s1', results: {} },
  });
});
```

- [ ] **Step 2: Run the storage test and verify RED**

```bash
cd frontend-demo
npx vitest run src/demo/storage.test.ts
```

Expected: FAIL because storage still reads v1 and validates two 5-word pages.

- [ ] **Step 3: Implement the v2 validator**

In `frontend-demo/src/demo/storage.ts`:

```ts
const KEY = 'word-quest-demo-state-v2';
const LEGACY_KEY = 'word-quest-demo-state-v1';
const SCHEMA_VERSION = 2;
const LEVEL_WORD_IDS = GRADE8_UNIT1_GROUP1.wordIds;
const WORD_STATES: WordState[] = ['unseen', 'active', 'correct', 'wrong', 'revealed'];
const RESULT_GRADES: Grade[] = ['correct', 'wrong', 'revealed'];
```

Validate `schemaVersion === 2`; a consistent nullable selection tuple (`selectedLibraryId`, `selectedUnitId`, `selectedGroupId`); nullable ISO `sessionStartedAt`; `lastCompletedWordId`; each result's matching `wordId` and ISO `answeredAt`; exactly 30 ordered word states; contiguous completed results; and one active next word. Once results exist, selection IDs and `sessionStartedAt` must be non-null. Remove all `wordPage` checks and reject shallow/incomplete v2 objects.

Add `loadDemoStateSnapshot(fallback): { state: DemoState; status: 'empty' | 'loaded' | 'reset' }`. A missing key returns the untouched fallback with `empty`; valid v2 returns `loaded`; v1/partial/corrupt data returns a fresh grade-8 selection with authentication retained only when the parsed boolean is safe, all answer state reset, and `status: 'reset'`. `Prototype` uses `status === 'reset'` to show the storage warning and routes an authenticated reset to UI-08; an unauthenticated reset still routes to UI-02. Keep `loadDemoState` as a compatibility wrapper returning `.state`. `clearDemoState` removes both keys and returns false if either removal throws:

```ts
export const clearDemoState = (): boolean => {
  try {
    localStorage.removeItem(KEY);
    localStorage.removeItem(LEGACY_KEY);
    return true;
  } catch {
    return false;
  }
};
```

- [ ] **Step 4: Run storage and full unit tests and verify GREEN**

```bash
cd frontend-demo
npx vitest run src/demo/storage.test.ts
npm run test:unit
```

Expected: storage and full unit suites pass.

- [ ] **Step 5: Commit storage v2**

```bash
git add frontend-demo/src/demo/storage.ts frontend-demo/src/demo/storage.test.ts
git commit -m "feat: version tablet learning storage"
```

### Task 4: Implement deterministic offline speech and local feedback tones

**Files:**
- Create: `frontend-demo/src/demo/offlineSpeech.test.ts`
- Create: `frontend-demo/src/demo/offlineSpeech.ts`
- Create: `frontend-demo/src/demo/feedbackAudio.test.ts`
- Create: `frontend-demo/src/demo/feedbackAudio.ts`

- [ ] **Step 1: Write failing speech and audio service tests**

Create `frontend-demo/src/demo/offlineSpeech.test.ts`:

```ts
import { describe, expect, it, vi } from 'vitest';
import { createBrowserMockSpeechRecognizer } from './offlineSpeech';

describe('BrowserMockSpeechRecognizer', () => {
  it('emits listening then transcribing and returns a deterministic transcript', async () => {
    const onStatus = vi.fn();
    const recognizer = createBrowserMockSpeechRecognizer({
      fixtures: { word: { kind: 'success', transcript: '恐龙' } },
      stageDelayMs: 0,
    });
    await expect(recognizer.recognize('word', { signal: new AbortController().signal, onStatus }))
      .resolves.toEqual({ kind: 'success', transcript: '恐龙' });
    expect(onStatus.mock.calls.flat()).toEqual(['listening', 'transcribing']);
  });

  it.each([
    ['no-speech', { kind: 'no-speech' as const }],
    ['unavailable', { kind: 'unavailable' as const, reason: 'model missing' }],
  ])('returns %s without throwing', async (_label, fixture) => {
    const recognizer = createBrowserMockSpeechRecognizer({ fixtures: { word: fixture }, stageDelayMs: 0 });
    await expect(recognizer.recognize('word', { signal: new AbortController().signal, onStatus: () => undefined }))
      .resolves.toEqual(fixture);
  });

  it('rejects with AbortError when cancelled', async () => {
    const controller = new AbortController();
    const recognizer = createBrowserMockSpeechRecognizer({ fixtures: { word: { kind: 'success', transcript: '恐龙' } }, stageDelayMs: 50 });
    const pending = recognizer.recognize('word', { signal: controller.signal, onStatus: () => undefined });
    controller.abort();
    await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
  });
});
```

Create `frontend-demo/src/demo/feedbackAudio.test.ts`:

```ts
import { afterEach, describe, expect, it, vi } from 'vitest';
import { playFeedbackTone, type AudioContextLike } from './feedbackAudio';

afterEach(() => vi.useRealTimers());

it('returns true after scheduling a correct tone', async () => {
  vi.useFakeTimers();
  const oscillator = { frequency: { setValueAtTime: vi.fn() }, connect: vi.fn(), start: vi.fn(), stop: vi.fn() };
  const gain = { gain: { setValueAtTime: vi.fn(), exponentialRampToValueAtTime: vi.fn() }, connect: vi.fn() };
  const context = { currentTime: 1, state: 'running', destination: {}, createOscillator: () => oscillator, createGain: () => gain, resume: vi.fn(), close: vi.fn() };
  await expect(playFeedbackTone('correct', () => context as unknown as AudioContextLike)).resolves.toBe(true);
  expect(oscillator.start).toHaveBeenCalled();
  expect(oscillator.stop).toHaveBeenCalled();
  expect(context.close).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(270);
  expect(context.close).toHaveBeenCalledOnce();
});

it('returns false when audio creation fails', async () => {
  await expect(playFeedbackTone('wrong', () => { throw new Error('blocked'); })).resolves.toBe(false);
});
```

- [ ] **Step 2: Run both tests and verify RED**

```bash
cd frontend-demo
npx vitest run src/demo/offlineSpeech.test.ts src/demo/feedbackAudio.test.ts
```

Expected: FAIL because both modules do not exist.

- [ ] **Step 3: Implement the recognizer contract and deterministic default fixtures**

Create `frontend-demo/src/demo/offlineSpeech.ts` with:

```ts
import { TABLET_GROUP_WORDS } from './tabletLibrary';

export type OfflineSpeechStatus = 'listening' | 'transcribing';
export type OfflineSpeechResult =
  | { kind: 'success'; transcript: string }
  | { kind: 'no-speech' }
  | { kind: 'unavailable'; reason: string };

export interface OfflineSpeechRecognizer {
  recognize(wordId: string, options: { signal: AbortSignal; onStatus: (status: OfflineSpeechStatus) => void }): Promise<OfflineSpeechResult>;
}

type FixtureMap = Record<string, OfflineSpeechResult>;

const DEFAULT_FIXTURES: FixtureMap = Object.fromEntries(TABLET_GROUP_WORDS.map((word, index) => [
  word.id,
  index % 4 === 1
    ? { kind: 'success' as const, transcript: '完全无关' }
    : { kind: 'success' as const, transcript: word.accepted[0] ?? word.definition },
]));

const abortError = () => new DOMException('Recognition cancelled.', 'AbortError');

function wait(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) { reject(abortError()); return; }
    const timer = globalThis.setTimeout(resolve, ms);
    signal.addEventListener('abort', () => { globalThis.clearTimeout(timer); reject(abortError()); }, { once: true });
  });
}

export function createBrowserMockSpeechRecognizer({
  fixtures = DEFAULT_FIXTURES,
  stageDelayMs = 260,
}: { fixtures?: FixtureMap; stageDelayMs?: number } = {}): OfflineSpeechRecognizer {
  return {
    async recognize(wordId, { signal, onStatus }) {
      const fixture = fixtures[wordId];
      if (!fixture) return { kind: 'unavailable', reason: `Missing fixture for ${wordId}` };
      onStatus('listening');
      await wait(stageDelayMs, signal);
      onStatus('transcribing');
      await wait(stageDelayMs, signal);
      return fixture;
    },
  };
}
```

Create `frontend-demo/src/demo/feedbackAudio.ts` with typed minimal Web Audio interfaces and this exported function. Closing is delayed until after the scheduled oscillator stop so the tone is not cancelled:

```ts
export type FeedbackTone = 'correct' | 'wrong';
export type AudioContextLike = Pick<
  AudioContext,
  'currentTime' | 'state' | 'destination' | 'createOscillator' | 'createGain' | 'resume' | 'close'
>;

export async function playFeedbackTone(
  kind: FeedbackTone,
  createContext: () => AudioContextLike = () => new AudioContext(),
): Promise<boolean> {
  try {
    const context = createContext();
    if (context.state === 'suspended') await context.resume();
    const oscillator = context.createOscillator();
    const gain = context.createGain();
    oscillator.connect(gain);
    gain.connect(context.destination);
    const start = context.currentTime;
    oscillator.frequency.setValueAtTime(kind === 'correct' ? 880 : 220, start);
    gain.gain.setValueAtTime(0.16, start);
    const durationSeconds = kind === 'correct' ? 0.24 : 0.32;
    gain.gain.exponentialRampToValueAtTime(0.001, start + durationSeconds);
    oscillator.start(start);
    oscillator.stop(start + durationSeconds);
    globalThis.setTimeout(() => {
      try {
        void Promise.resolve(context.close()).catch((error: unknown) => console.warn('Unable to close feedback audio context.', error));
      } catch (error) {
        console.warn('Unable to close feedback audio context.', error);
      }
    }, Math.ceil(durationSeconds * 1000) + 20);
    return true;
  } catch {
    return false;
  }
}
```

- [ ] **Step 4: Run focused and full unit tests and verify GREEN**

```bash
cd frontend-demo
npx vitest run src/demo/offlineSpeech.test.ts src/demo/feedbackAudio.test.ts
npm run test:unit
```

Expected: both new files and the full unit suite pass.

- [ ] **Step 5: Commit the offline services**

```bash
git add frontend-demo/src/demo/offlineSpeech.ts frontend-demo/src/demo/offlineSpeech.test.ts frontend-demo/src/demo/feedbackAudio.ts frontend-demo/src/demo/feedbackAudio.test.ts
git commit -m "feat: add offline speech demo services"
```

### Task 5: Add the app-owned tablet portal and device selector

**Files:**
- Create: `frontend-demo/src/tablet/TabletShell.test.tsx`
- Create: `frontend-demo/src/tablet/TabletShell.tsx`
- Modify: `frontend-demo/src/prototype.css:1-70`
- Modify: `frontend-demo/src/Prototype.tsx:930-979`

- [ ] **Step 1: Write a failing tablet-shell component test**

Create `frontend-demo/src/tablet/TabletShell.test.tsx`:

```tsx
// @vitest-environment jsdom

import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { TabletShell } from './TabletShell';

describe('TabletShell', () => {
  it('starts on iPad and switches to Android without remounting children', async () => {
    render(<TabletShell><span data-testid="child">content</span></TabletShell>);
    expect(screen.getByTestId('tablet-screen')).toHaveAttribute('data-device', 'ipad-landscape');
    expect(screen.getByTestId('tablet-screen')).toHaveStyle({ width: '1180px', height: '820px' });
    await userEvent.click(screen.getByRole('button', { name: 'Android Tablet' }));
    expect(screen.getByTestId('tablet-screen')).toHaveAttribute('data-device', 'android-tablet');
    expect(screen.getByTestId('tablet-screen')).toHaveStyle({ width: '1280px', height: '800px' });
    expect(screen.getByTestId('child')).toHaveTextContent('content');
  });
});
```

- [ ] **Step 2: Run the component test and verify RED**

```bash
cd frontend-demo
npx vitest run src/tablet/TabletShell.test.tsx
```

Expected: FAIL because `TabletShell` does not exist.

- [ ] **Step 3: Implement the portal without touching the protected runtime**

Create `frontend-demo/src/tablet/TabletShell.tsx` with two presets:

```tsx
import { type CSSProperties, type PropsWithChildren, useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';

const PRESETS = {
  'ipad-landscape': { label: 'iPad Landscape', platform: 'ios', width: 1180, height: 820 },
  'android-tablet': { label: 'Android Tablet', platform: 'android', width: 1280, height: 800 },
} as const;
type TabletDeviceId = keyof typeof PRESETS;

const getScale = (width: number, height: number) => Math.max(0.25, Math.min(1, (window.innerWidth - 64) / (width + 36), (window.innerHeight - 92) / (height + 36)));

export function TabletShell({ children }: PropsWithChildren) {
  const [deviceId, setDeviceId] = useState<TabletDeviceId>('ipad-landscape');
  const device = PRESETS[deviceId];
  const [scale, setScale] = useState(() => getScale(device.width, device.height));
  useEffect(() => {
    const update = () => setScale(getScale(device.width, device.height));
    update();
    window.addEventListener('resize', update);
    return () => window.removeEventListener('resize', update);
  }, [device.height, device.width]);
  const dimensions = useMemo(() => ({ width: (device.width + 36) * scale, height: (device.height + 36) * scale }), [device, scale]);

  return createPortal(
    <div className="tablet-review-root">
      <div className="tablet-device-picker" role="group" aria-label="评审设备">
        {(Object.entries(PRESETS) as [TabletDeviceId, (typeof PRESETS)[TabletDeviceId]][]).map(([id, preset]) => (
          <button type="button" aria-pressed={id === deviceId} key={id} onClick={() => setDeviceId(id)}>{preset.label}</button>
        ))}
      </div>
      <div className="tablet-scale-box" style={dimensions}>
        <div className="tablet-device" style={{ width: device.width + 36, height: device.height + 36, transform: `scale(${scale})` }}>
          <div className="tablet-screen" data-testid="tablet-screen" data-device={deviceId} data-platform={device.platform} style={{ width: device.width, height: device.height } as CSSProperties}>
            {children}
          </div>
        </div>
      </div>
      <div className="tablet-rotate-message" role="status">请旋转设备横屏使用</div>
    </div>,
    document.body,
  );
}
```

Add app-owned CSS to `frontend-demo/src/prototype.css`:

```css
body:has(.tablet-review-root) .phone-stage { display: none; }
.tablet-review-root { position: fixed; inset: 0; z-index: 1000; display: grid; place-items: center; overflow: hidden; background: #f4f7f5; }
.tablet-device-picker { position: fixed; top: 16px; right: 20px; z-index: 3; display: flex; gap: 8px; }
.tablet-device-picker button { min-height: 44px; padding: 0 14px; border: 1px solid #c9d7d1; border-radius: 12px; background: #fff; }
.tablet-device-picker button[aria-pressed="true"] { border-color: var(--green-800); background: var(--green-100); color: var(--green-900); }
.tablet-scale-box { position: relative; }
.tablet-device { position: absolute; inset: 0; transform-origin: top left; padding: 18px; border-radius: 30px; background: #111; box-shadow: 0 24px 70px rgba(5,46,38,.22); }
.tablet-screen { position: relative; overflow: hidden; border-radius: 18px; background: var(--paper); cursor: default; }
.tablet-rotate-message { display: none; }
@media (orientation: portrait) and (max-width: 900px) {
  .tablet-scale-box { display: none; }
  .tablet-rotate-message { display: grid; min-height: 180px; place-items: center; padding: 24px; font-weight: 800; }
}
```

Wrap the app-owned content and overlays returned by `Prototype` in `<TabletShell>...</TabletShell>`; do not change `App.tsx`, `styles.css`, `PhoneFrame`, `Device`, or the runtime lock.

- [ ] **Step 4: Run component, runtime-integrity, and build checks**

```bash
cd frontend-demo
npx vitest run src/tablet/TabletShell.test.tsx
npm run check:runtime
npm run build
```

Expected: component test passes, runtime integrity reports 28 protected files passed, and build succeeds.

- [ ] **Step 5: Commit the tablet shell**

```bash
git add frontend-demo/src/tablet/TabletShell.tsx frontend-demo/src/tablet/TabletShell.test.tsx frontend-demo/src/Prototype.tsx frontend-demo/src/prototype.css
git commit -m "feat: add tablet landscape review shell"
```

### Task 6: Implement UI-02, UI-04, and UI-08

**Files:**
- Modify: `frontend-demo/tests/word-quest-flow.spec.ts`
- Modify: `frontend-demo/src/demo/mockData.ts`
- Modify: `frontend-demo/src/Prototype.tsx:91-152,276-454`
- Modify: `frontend-demo/src/prototype.css`

- [ ] **Step 1: Replace the failing main-flow browser assertions**

In `frontend-demo/tests/word-quest-flow.spec.ts`, make the first flow:

```ts
test('account login selects a library and opens the thirty-word preview', async ({ page }) => {
  await page.goto('/');
  await page.getByLabel('账号').fill('student01');
  await page.getByLabel('密码').fill('123456');
  await page.getByRole('button', { name: '登录' }).click();
  await expect(page.getByRole('heading', { name: '你需要学习哪一个词库？' })).toBeVisible();
  await page.getByRole('button', { name: /八年级上册英语单词/ }).click();
  await expect(page.getByText('八年级上册 · 第1单元')).toBeVisible();
  await expect(page.getByTestId('preview-word')).toHaveCount(30);
  await expect(page.getByRole('button', { name: '开始第1组' })).toBeVisible();
});

test('invalid credentials remain on UI-02 with an alert', async ({ page }) => {
  await page.goto('/?review=1');
  await page.getByLabel('账号').fill('student01');
  await page.getByLabel('密码').fill('bad');
  await page.getByRole('button', { name: '登录' }).click();
  await expect(page.getByRole('alert')).toHaveText('账号或密码错误。');
  await expect(page.getByTestId('current-ui-id')).toHaveText('UI-02');
});
```

- [ ] **Step 2: Run the focused E2E and verify RED**

```bash
cd frontend-demo
npx playwright test tests/word-quest-flow.spec.ts --grep "account login|invalid credentials"
```

Expected: FAIL because UI-02 still asks for phone/OTP and UI-08 still renders 10 words.

- [ ] **Step 3: Implement the three approved pages**

Update `SCREEN_CATALOG` labels:

```ts
UI-02 -> 账号登录
UI-04 -> 词库选择
UI-08 -> 30词学习组预览
UI-09 -> 离线语音作答
UI-17 -> 标准答案
UI-18 -> 30词学习报告
```

In `Field`, add `type?: 'text' | 'password'` and `onKeyDown?: (event: ReactKeyboardEvent<HTMLInputElement>) => void`, forward both to `KeyboardInput`, and keep `inputMode` unchanged. In `AuthScreens`, replace UI-02 with account/password state and fixed local verification:

```tsx
const [account, setAccount] = useState('');
const [password, setPassword] = useState('');
const login = () => {
  if (account !== 'student01' || password !== '123456') { setError('账号或密码错误。'); return; }
  keyboard.hide();
  setError('');
  dispatch({ type: 'AUTHENTICATE' });
  navigate('UI-04');
};
```

Render `.tablet-login-layout` with the exact strings `联赢智学`, `把每个词，学得更扎实`, `欢迎来到联赢智学`, `账号`, `密码`, and `登录`.

Use `<Field type="password" ... />` for the password. Submit on Enter and call `keyboard.hide()` on successful login so the keyboard/focus cannot remain over the next page.

For UI-04, map `TABLET_LIBRARIES` to three buttons. Dispatch `SELECT_LIBRARY` and navigate to UI-08 in the same click handler. Add a visible `本地 Mock` badge for `mockOnly` cards.

For UI-08, pass the complete `state` and `dispatch` into `TodayScreens`, read the selected library card, and render `GRADE8_UNIT1_GROUP1.unitTitle`, `第1组`, `30 个待学词`, `第1单元中的第1个学习组`, the 30 `TABLET_GROUP_WORDS` with `data-testid="preview-word"`, and `开始第1组`. The start button dispatches `{ type: 'START_GROUP', startedAt: new Date().toISOString() }` before navigating to UI-09. Back returns to UI-04. If a `mockOnly` library was selected, retain a visible `本地 Mock：暂用八年级上册第1组演示，完整词库尚未导入` disclosure on UI-08.

In the same `Prototype.tsx` pass, remove contradictory legacy copy without removing review screens: UI-01 says account session instead of phone verification; UI-06 and UI-32 expose only the fixed offline mode; UI-30/UI-31 say one group of up to 30 words instead of two 5-word pages; UI-33 shows `student01` instead of a phone/OTP account; the reset sheet says account/30-word group; the help sheet says one group up to 30 words; and the privacy page says account instead of phone number. UI-03/UI-05/UI-06 remain catalog-reviewable but have no main-path links.

Update `getResumeScreen`:

```ts
if (!state.authenticated) return 'UI-02';
if (!state.selectedLibraryId) return 'UI-04';
if (state.levelComplete) return 'UI-18';
if (Object.keys(state.results).length > 0) return 'UI-09';
return 'UI-08';
```

Initialize `Prototype` from `loadDemoStateSnapshot`. For the normal public route, set the first screen to `getResumeScreen(initialDemo.state)` so `/` opens UI-02 instead of requiring the old UI-01 phone-flow continuation. UI-01 remains available through the 37-screen review navigator. Initialize the existing storage warning from `initialDemo.status === 'reset' || !initialCustom.available`.

- [ ] **Step 4: Add landscape CSS and verify the focused flow**

Add `.tablet-login-layout`, `.tablet-library-grid`, `.tablet-library-card`, `.tablet-preview-grid`, and 6-column preview rules. At `1024×600`, keep 6 columns but reduce gaps; never reduce a button below 44px.

Run:

```bash
cd frontend-demo
npx playwright test tests/word-quest-flow.spec.ts --grep "account login|invalid credentials"
npm run test:unit
```

Expected: focused E2E and all unit tests pass.

- [ ] **Step 5: Commit login, library, and preview**

```bash
git add frontend-demo/src/Prototype.tsx frontend-demo/src/prototype.css frontend-demo/src/demo/mockData.ts frontend-demo/tests/word-quest-flow.spec.ts
git commit -m "feat: add tablet login library and preview"
```

### Task 7: Implement UI-09 feedback and UI-17 standard answer

**Files:**
- Modify: `frontend-demo/tests/word-quest-interactions.spec.ts`
- Modify: `frontend-demo/src/Prototype.tsx:484-738`
- Modify: `frontend-demo/src/prototype.css:889-1309`

- [ ] **Step 1: Add failing interaction tests for all outcomes**

Add these focused tests using a helper that completes login, selects `八年级上册英语单词`, and clicks `开始第1组`. The helper accepts a query string so the test can select deterministic error fixtures without real audio or microphone access:

```ts
test('correct speech shows icon feedback then the standard answer', async ({ page }) => {
  await enterTabletChallenge(page);
  await page.getByRole('button', { name: '作答' }).click();
  await expect(page.getByText('正在聆听')).toBeVisible();
  await expect(page.getByTestId('instant-feedback')).toContainText('回答正确');
  await expect(page.getByTestId('current-ui-id')).toHaveText('UI-17');
  await expect(page.getByTestId('standard-definition')).toHaveText('恐龙');
});

test('the deterministic second word produces wrong feedback', async ({ page }) => {
  await enterTabletChallenge(page);
  await page.getByRole('button', { name: '作答' }).click();
  await expect(page.getByTestId('current-ui-id')).toHaveText('UI-17');
  await page.getByRole('button', { name: '下一个单词' }).click();
  await page.getByRole('button', { name: '作答' }).click();
  await expect(page.getByTestId('instant-feedback')).toContainText('回答错误');
  await expect(page.getByTestId('current-ui-id')).toHaveText('UI-17');
  await expect(page.getByTestId('standard-definition')).toContainText('有才智的');
});

test('不会 skips recognition and opens UI-17 without instant error feedback', async ({ page }) => {
  await enterTabletChallenge(page);
  await page.getByRole('button', { name: '不会' }).click();
  await expect(page.getByTestId('current-ui-id')).toHaveText('UI-17');
  await expect(page.getByTestId('answer-result-label')).toHaveText('不会');
  await expect(page.getByTestId('instant-feedback')).toHaveCount(0);
});

test('no speech remains retryable and does not advance progress', async ({ page }) => {
  await enterTabletChallenge(page, '?mockSpeech=no-speech');
  await page.getByRole('button', { name: '作答' }).click();
  await expect(page.getByRole('alert')).toHaveText('未听到有效作答，请重试。');
  await expect(page.getByText('1 / 30')).toBeVisible();
  await expect(page.getByTestId('current-ui-id')).toHaveText('UI-09');
});

test('blocked feedback audio keeps visual feedback and navigation', async ({ page }) => {
  await enterTabletChallenge(page, '?mockAudio=blocked');
  await page.getByRole('button', { name: '作答' }).click();
  await expect(page.getByTestId('instant-feedback')).toContainText('回答正确');
  await expect(page.getByTestId('current-ui-id')).toHaveText('UI-17');
});
```

- [ ] **Step 2: Run the focused interactions and verify RED**

```bash
cd frontend-demo
npx playwright test tests/word-quest-interactions.spec.ts --grep "correct speech|second word|不会 skips"
```

Expected: FAIL because the old UI uses five rows, separate voice pages, and a manual continue button.

- [ ] **Step 3: Replace the main learning UI with the approved state machine**

Inside `ChallengeScreen`, use one memoized recognizer, one `AbortController`, and these local states:

```ts
const recognizer = useMemo(() => createBrowserMockSpeechRecognizer(), []);
const controllerRef = useRef<AbortController | null>(null);
const feedbackTimerRef = useRef<number | null>(null);
const [speechStatus, setSpeechStatus] = useState<'ready' | 'listening' | 'transcribing' | 'evaluating' | 'no-speech' | 'unavailable'>('ready');
const [instantFeedback, setInstantFeedback] = useState<'correct' | 'wrong' | null>(null);
```

`beginAnswer` must synchronously disable itself, create one controller, await the recognizer, set `evaluating`, score with `scoreTabletAnswer`, dispatch once with `answeredAt: new Date().toISOString()`, attempt `playFeedbackTone` without awaiting audio closure, show icon/text for 600ms correct or 800ms wrong, then navigate to UI-17. Abort and clear both refs during cleanup. The `不会` handler dispatches `REVEAL_WORD` with its own ISO `answeredAt` and does not call the recognizer or tone. No-speech and unavailable reset to a retryable UI-09 state without dispatch; fixture absence uses the student-facing text `评审数据不可用，请联系老师。` and writes the technical detail only to controlled `console.error`.

Parse only the explicit QA switches `mockSpeech=no-speech|unavailable` and `mockAudio=blocked`. Pass the selected scenario into the Mock recognizer or a throwing audio factory; all other values use the default fixtures. These switches are deterministic test hooks and must remain visibly labeled Mock.

Render UI-09 as three cards from `selectWordWindow(state)`, with the current card centered, exact button names `作答` and `不会`, `N / 30`, and `离线语音模拟`. The completed previous word may display its final grade; the next word remains visually muted.

Render UI-17 from `state.lastCompletedWordId` and `state.results`. Show only lemma, IPA, standard Chinese definition, result label, `播放发音`, and `下一个单词`. Do not render transcript or example. The pronunciation button uses an app-bundled local Mock cue and visible `发音 Mock` status; it must not call SpeechSynthesis, microphone, or an external URL. `下一个单词` routes to UI-18 if `state.levelComplete`, otherwise UI-09.

For catalog-only `reviewDirect`, derive immutable fixtures in `Prototype`: UI-09 receives a started group at word 1 and disabled persistence, while UI-17 receives word 1 completed as correct. These fixtures must not dispatch into or overwrite the user's saved learning state.

- [ ] **Step 4: Add feedback CSS and verify interactions**

Add `.tablet-word-carousel`, `.tablet-word-card--previous/current/next`, `.tablet-answer-actions`, `.tablet-speech-status`, `.instant-feedback--correct/wrong`, and `.tablet-standard-answer`. Use `CheckCircledIcon`/`CrossCircledIcon`, not emoji. Add reduced-motion rules that remove transitions without hiding the state.

Run:

```bash
cd frontend-demo
npx playwright test tests/word-quest-interactions.spec.ts --grep "correct speech|second word|不会 skips"
npm run test:unit
```

Expected: correct, wrong, revealed, no-speech, blocked-audio interactions and all unit tests pass. Add a refresh assertion after the first result: reloading stays on UI-09 with one persisted result and the second word active.

- [ ] **Step 5: Commit the learning loop**

```bash
git add frontend-demo/src/Prototype.tsx frontend-demo/src/prototype.css frontend-demo/tests/word-quest-interactions.spec.ts
git commit -m "feat: add tablet offline answer loop"
```

### Task 8: Update UI-18 to the 30-word binary report

**Files:**
- Create: `frontend-demo/src/demo/tabletReport.test.ts`
- Create: `frontend-demo/src/demo/tabletReport.ts`
- Modify: `frontend-demo/src/Prototype.tsx:550-640`
- Modify: `frontend-demo/src/prototype.css`
- Modify: `frontend-demo/tests/word-quest-interactions.spec.ts`

- [ ] **Step 1: Write failing pure report tests**

Create `frontend-demo/src/demo/tabletReport.test.ts`:

```ts
import { describe, expect, it } from 'vitest';
import { calculateTabletReport } from './tabletReport';
import type { TabletAnswerGrade } from './types';

const result = (grade: TabletAnswerGrade) => ({ grade });

describe('calculateTabletReport', () => {
  it('calculates binary totals and rounded accuracy', () => {
    expect(calculateTabletReport(
      { a: result('correct'), b: result('wrong'), c: result('revealed') },
      30,
      '2026-08-02T08:00:00.000Z',
      Date.parse('2026-08-02T08:01:05.000Z'),
    )).toEqual({
      total: 30, completed: 3, correct: 1, wrong: 1, revealed: 1, accuracy: 33,
      durationLabel: '1分5秒',
      coachComment: '已经开始积累，优先复习错误和不会的单词。',
    });
  });
  it('returns zero accuracy without NaN', () => {
    expect(calculateTabletReport({}, 30, null, Date.parse('2026-08-02T08:01:05.000Z')))
      .toMatchObject({ accuracy: 0, durationLabel: '0分0秒' });
  });
  it('rejects impossible totals', () => {
    expect(() => calculateTabletReport({ a: result('correct') }, 0, null, 0)).toThrow(RangeError);
  });
});
```

- [ ] **Step 2: Run the report test and verify RED**

```bash
cd frontend-demo
npx vitest run src/demo/tabletReport.test.ts
```

Expected: FAIL because `tabletReport` does not exist.

- [ ] **Step 3: Implement the pure calculation and render it**

Create `frontend-demo/src/demo/tabletReport.ts`:

```ts
import type { TabletAnswerGrade } from './types';

type ReportableAnswer = { grade: TabletAnswerGrade };

export function calculateTabletReport(
  results: Readonly<Record<string, ReportableAnswer>>,
  total: number,
  sessionStartedAt: string | null,
  nowMs: number,
) {
  if (!Number.isInteger(total) || total < 0) throw new RangeError('Report total must be a non-negative integer.');
  const values = Object.values(results);
  const correct = values.filter(({ grade }) => grade === 'correct').length;
  const wrong = values.filter(({ grade }) => grade === 'wrong').length;
  const revealed = values.filter(({ grade }) => grade === 'revealed').length;
  const completed = correct + wrong + revealed;
  if (completed > total) throw new RangeError('Completed answers cannot exceed the study-group total.');
  const accuracy = completed === 0 ? 0 : Math.round((correct / completed) * 100);
  const startedMs = sessionStartedAt ? Date.parse(sessionStartedAt) : Number.NaN;
  const elapsedSeconds = Number.isFinite(startedMs) ? Math.max(0, Math.floor((nowMs - startedMs) / 1000)) : 0;
  const durationLabel = `${Math.floor(elapsedSeconds / 60)}分${elapsedSeconds % 60}秒`;
  const coachComment = completed === 0
    ? '完成作答后，这里会生成本地学习建议。'
    : accuracy >= 90
      ? '掌握扎实，可以继续下一组。'
      : accuracy >= 70
        ? '整体状态良好，先复习错误和不会的单词。'
        : '已经开始积累，优先复习错误和不会的单词。';
  return { total, completed, correct, wrong, revealed, accuracy, durationLabel, coachComment };
}
```

In UI-18, use the selected `StudyGroup.wordIds.length` as total and render stable test IDs: `report-total`, `report-completed`, `report-correct`, `report-wrong`, `report-revealed`, `report-accuracy`, `report-duration`, and `report-coach-comment`. Remove the yellow/partial wording from the tablet report. Keep all existing Mock account/course labels explicit.

Add a browser assertion after completing 30 words that the report shows `30 / 30` and that `correct + wrong + revealed = 30`. For direct review UI-18, use a read-only 30-correct fixture without mutating `state.results`.

- [ ] **Step 4: Run focused report, full unit, and report E2E**

```bash
cd frontend-demo
npx vitest run src/demo/tabletReport.test.ts
npm run test:unit
npx playwright test tests/word-quest-interactions.spec.ts --grep "thirty-word report|direct report fixture"
```

Expected: report unit tests, full units, and focused report E2E pass.

- [ ] **Step 5: Commit the report**

```bash
git add frontend-demo/src/demo/tabletReport.ts frontend-demo/src/demo/tabletReport.test.ts frontend-demo/src/Prototype.tsx frontend-demo/src/prototype.css frontend-demo/tests/word-quest-interactions.spec.ts
git commit -m "feat: report thirty word tablet results"
```

### Task 9: Complete responsive, catalog, runtime, and visual QA

**Files:**
- Modify: `frontend-demo/tests/responsive.spec.ts`
- Modify: `frontend-demo/tests/ui-catalog.spec.ts`
- Modify: `frontend-demo/tests/word-quest-flow.spec.ts`
- Modify: `frontend-demo/tests/word-quest-interactions.spec.ts`
- Modify: `frontend-demo/design-qa.md`

- [ ] **Step 1: Replace phone geometry assertions with tablet gates**

In `frontend-demo/tests/responsive.spec.ts`, use:

```ts
const DEVICES = [
  { id: 'ipad-landscape', label: 'iPad Landscape', width: 1180, height: 820 },
  { id: 'android-tablet', label: 'Android Tablet', width: 1280, height: 800 },
] as const;
```

Select the app-owned device buttons, read `[data-testid="tablet-screen"]`, and assert exact unscaled client dimensions. For UI-02, UI-04, UI-08, UI-09, UI-17, and UI-18 assert:

```ts
const geometry = await page.getByTestId('tablet-screen').evaluate((screen) => ({
  clientWidth: screen.clientWidth,
  scrollWidth: screen.scrollWidth,
  buttons: Array.from(screen.querySelectorAll<HTMLElement>('button:not([hidden])'))
    .map((button) => ({ width: button.offsetWidth, height: button.offsetHeight })),
}));
expect(geometry.scrollWidth - geometry.clientWidth).toBeLessThanOrEqual(1);
expect(geometry.buttons.every(({ width, height }) => width >= 44 && height >= 44)).toBe(true);
```

Add a 1024×600 browser viewport test that verifies the scaled frame remains visible, UI-09 actions do not overlap, and UI-08 has 30 preview cells. Add a portrait viewport test that shows `请旋转设备横屏使用`.

Add an offline-boundary test with `page.addInitScript` replacing `navigator.mediaDevices.getUserMedia` with a counter and a request listener that records non-localhost HTTP(S) requests. Complete one `作答` interaction, then assert the microphone counter is zero and the external request list is empty.

- [ ] **Step 2: Update catalog selectors and run responsive tests RED**

Change `ui-catalog.spec.ts` from `device-screen` to `tablet-screen` but preserve the loop over all 37 `SCREEN_CATALOG` items, touch target assertions, console-error capture, and page-error capture.

Run:

```bash
cd frontend-demo
npx playwright test tests/responsive.spec.ts tests/ui-catalog.spec.ts
```

Expected: any remaining portrait selectors, overflow, inaccessible review-only screen, or small target fails with the exact UI ID.

- [ ] **Step 3: Resolve every responsive failure within the app-owned boundary**

For each failing UI ID, change only `Prototype.tsx`, `prototype.css`, or the app-owned Playwright selectors until the exact overflow and 44px assertions pass. Do not change locked runtime files. UI-03/UI-05/UI-06 and UI-10..UI-16 must remain reachable in the 37-screen navigator even though they are absent from the business path; their business-path buttons stay removed.

Run the same Playwright command until it passes with zero console or page errors.

- [ ] **Step 4: Run the complete verification matrix**

```bash
cd frontend-demo
npm run check:runtime
npm run test:unit
npm run test:sites
npm run test:e2e
npm run build
```

Expected:

```text
Mobile runtime integrity check passed (28 protected files).
All Vitest files pass.
Sites worker tests pass.
All Playwright tests pass.
TypeScript and Vite build pass.
The pre-existing >500kB chunk warning may remain; no new build error is allowed.
```

- [ ] **Step 5: Perform browser visual QA and record evidence**

Start the app and inspect the exact six core screens on both tablet presets:

```bash
cd frontend-demo
npm run dev -- --host 127.0.0.1
```

Verify UI-02, UI-04, UI-08, UI-09 correct/wrong, UI-17, and UI-18 in the in-app browser. Confirm no clipping, overlap, unreadable 30-word cell, stale phone text, or misleading real-ASR claim. Update `frontend-demo/design-qa.md` with the inspected URLs/viewports and set `final result: passed` only after all P0/P1/P2 findings are fixed.

- [ ] **Step 6: Commit the verification updates**

```bash
git add frontend-demo/tests/responsive.spec.ts frontend-demo/tests/ui-catalog.spec.ts frontend-demo/tests/word-quest-flow.spec.ts frontend-demo/tests/word-quest-interactions.spec.ts frontend-demo/design-qa.md frontend-demo/src/Prototype.tsx frontend-demo/src/prototype.css
git commit -m "test: verify tablet landscape review demo"
```

## Final completion check

- [ ] `git diff --check` reports no whitespace errors.
- [ ] `git status --short` contains no task-owned unstaged changes.
- [ ] The six core screens match the approved browser layouts.
- [ ] The main business flow never visits UI-03, UI-05, UI-06, or UI-10..UI-16.
- [ ] Browser speech is visibly labeled Mock and makes no microphone/network request.
- [ ] Correct/wrong feedback has icon, text, and a non-blocking local tone.
- [ ] UI-17 contains no transcript comparison or example block.
- [ ] The 30-word report invariant holds: `correct + wrong + revealed = completed = 30` after completion.
- [ ] `npm run check:runtime`, unit, Sites, E2E, and build commands all pass.
