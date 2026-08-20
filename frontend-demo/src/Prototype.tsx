import {
  ArrowRightIcon,
  BarChartIcon,
  BookmarkIcon,
  CheckCircledIcon,
  CheckIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  ClockIcon,
  CrossCircledIcon,
  Cross2Icon,
  DashboardIcon,
  DownloadIcon,
  ExclamationTriangleIcon,
  EyeOpenIcon,
  FileTextIcon,
  GearIcon,
  GlobeIcon,
  HomeIcon,
  IdCardIcon,
  InfoCircledIcon,
  LapTimerIcon,
  LockClosedIcon,
  MagnifyingGlassIcon,
  MixerHorizontalIcon,
  MobileIcon,
  PaperPlaneIcon,
  Pencil2Icon,
  PersonIcon,
  PlayIcon,
  PlusIcon,
  QuestionMarkCircledIcon,
  ReaderIcon,
  ReloadIcon,
  ResetIcon,
  RocketIcon,
  SpeakerLoudIcon,
  TrashIcon,
  UpdateIcon,
} from '@radix-ui/react-icons';
import {
  type Dispatch,
  type FormEvent,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
} from 'react';
import { createPortal } from 'react-dom';
import {
  KeyboardInput,
  MobileScroll,
  useKeyboard,
  useKeyboardInsets,
} from './mobile';
import { CHALLENGE_WORDS, SCREEN_CATALOG } from './demo/mockData';
import {
  DEFAULT_CUSTOM_UI_STATE,
  clearCustomUiState,
  loadCustomUiState,
  saveCustomUiState,
  type CustomWord,
} from './demo/customStorage';
import {
  DAILY_GOALS,
  createInitialState,
  demoReducer,
  selectWordWindow,
  type DemoAction,
  type DemoState,
} from './demo/reducer';
import { playFeedbackTone } from './demo/feedbackAudio';
import { createBrowserMockSpeechRecognizer } from './demo/offlineSpeech';
import { createRecognizer } from './speech/createRecognizer';
import type { AsrErrorCode } from './speech/contract';
import { formatReplayDuration, replayDurationFromResult } from './speech/answerReplay';
import { resolveBrowserMockSpeechResult } from './speech/mock/mockRecognizer';
import { useRecognizerLifecycle } from './speech/useRecognizerLifecycle';
import { createOfflineWordTts } from './speech/wordTts/createWordTts';
import type { WordTtsErrorCode } from './speech/wordTts/contract';
import { useOfflineWordTts, type WordTtsPlaybackStatus } from './speech/wordTts/useOfflineWordTts';
import { SPEECH_CAPABILITY_COPY } from './demo/speechCapabilities';
import {
  GRADE8_UNIT1_GROUP1,
  GRADE8_LIBRARY_DATA,
  TABLET_GROUP_WORDS,
  TABLET_LIBRARIES,
} from './demo/tabletLibrary';
import { loadVocabularyLibrary } from './demo/examVocabulary';
import { resolveLibrarySession } from './demo/librarySession';
import {
  type LearningFeedbackMetrics,
} from './demo/feedbackMetrics';
import { scoreTabletAnswer } from './demo/scoring';
import { clearDemoState, loadDemoStateSnapshot, saveDemoState } from './demo/storage';
import { calculateTabletReport } from './demo/tabletReport';
import type {
  LibrarySession,
  TabletAnswerGrade,
  TabletLibraryId,
  UiId,
  VocabularyLibraryData,
} from './demo/types';
import { TabletBottomSheet, TabletShell } from './tablet/TabletShell';

function ensureEmbeddedFavicon() {
  if (typeof document === 'undefined' || document.head.querySelector('link[rel~="icon"]')) return;
  const icon = document.createElement('link');
  icon.rel = 'icon';
  icon.type = 'image/svg+xml';
  icon.href = 'data:image/svg+xml,%3Csvg xmlns=%22http://www.w3.org/2000/svg%22 viewBox=%220 0 32 32%22%3E%3Crect width=%2232%22 height=%2232%22 rx=%228%22 fill=%22%23073f34%22/%3E%3Cpath d=%22M9 8h10a4 4 0 0 1 4 4v12H13a4 4 0 0 1-4-4V8Z%22 fill=%22%2336d47a%22/%3E%3Cpath d=%22M13 12h6M13 16h6M13 20h4%22 stroke=%22%23052e26%22 stroke-width=%222%22 stroke-linecap=%22round%22/%3E%3C/svg%3E';
  document.head.append(icon);
}

ensureEmbeddedFavicon();

type Navigate = (uiId: UiId) => void;

const TITLE_BY_ID = Object.fromEntries(SCREEN_CATALOG.map((screen) => [screen.uiId, screen.title]));
const CHALLENGE_IDS = new Set(Array.from({ length: 10 }, (_, index) => `UI-${String(index + 9).padStart(2, '0')}`));
const NAV_IDS = new Set([
  'UI-07', 'UI-19', 'UI-20', 'UI-21', 'UI-22', 'UI-23', 'UI-24', 'UI-25', 'UI-26',
  'UI-27', 'UI-28', 'UI-29', 'UI-30', 'UI-31', 'UI-32', 'UI-33', 'UI-34',
]);
const ScreenHelpContext = createContext<() => void>(() => undefined);
const REVIEW_STARTED_AT = '2026-08-02T00:00:00.000Z';
const REVIEW_REPORT_NOW_MS = Date.parse('2026-08-02T00:05:00.000Z');
const GROUP_WORD_COUNT = GRADE8_UNIT1_GROUP1.wordIds.length;
const REVIEW_SESSION: LibrarySession = {
  library: GRADE8_LIBRARY_DATA.library,
  unit: GRADE8_LIBRARY_DATA.units[0],
  group: GRADE8_UNIT1_GROUP1,
  words: TABLET_GROUP_WORDS,
};

type ReviewAction = DemoAction | { type: 'LOAD_REVIEW_FIXTURE'; uiId: UiId };

function createReviewSelectedState(started = true): DemoState {
  let state = demoReducer(createInitialState(), { type: 'AUTHENTICATE' });
  state = demoReducer(state, { type: 'SELECT_LIBRARY', libraryId: 'grade8-s1' });
  return started
    ? demoReducer(state, { type: 'START_GROUP', startedAt: REVIEW_STARTED_AT })
    : state;
}

function answerReviewWords(state: DemoState, count: number): DemoState {
  let next = state;
  for (let index = 0; index < count; index += 1) {
    const word = TABLET_GROUP_WORDS[index];
    if (!word) break;
    next = demoReducer(next, {
      type: 'ANSWER_WORD',
      wordId: word.id,
      answer: word.accepted[0] ?? word.definition,
      answeredAt: new Date(Date.parse(REVIEW_STARTED_AT) + ((index + 1) * 1_000)).toISOString(),
    });
  }
  return next;
}

function createReviewState(uiId: UiId = 'UI-07'): DemoState {
  if (uiId === 'UI-02') return createInitialState();
  if (uiId === 'UI-04') return demoReducer(createInitialState(), { type: 'AUTHENTICATE' });
  if (uiId === 'UI-08') return createReviewSelectedState(false);
  if (uiId === 'UI-17') return answerReviewWords(createReviewSelectedState(), 1);
  if (uiId === 'UI-18' || uiId === 'UI-19') {
    const complete = answerReviewWords(createReviewSelectedState(), GROUP_WORD_COUNT);
    return uiId === 'UI-19'
      ? demoReducer(complete, { type: 'ACKNOWLEDGE_REPORT' })
      : complete;
  }
  return createReviewSelectedState();
}

function reviewReducer(state: DemoState, action: ReviewAction): DemoState {
  return action.type === 'LOAD_REVIEW_FIXTURE'
    ? createReviewState(action.uiId)
    : demoReducer(state, action);
}

function createReviewCustomFixture() {
  return {
    customListName: '评审旅行词单',
    customWords: DEFAULT_CUSTOM_UI_STATE.customWords.map((word) => ({ ...word })),
    ruleApproved: false,
  };
}

function moveRadioSelection<T extends string | number>(
  event: ReactKeyboardEvent<HTMLButtonElement>,
  values: readonly T[],
  select: (value: T) => void,
) {
  const group = event.currentTarget.closest('[role="radiogroup"]');
  const radios = group
    ? Array.from(group.querySelectorAll<HTMLButtonElement>('[role="radio"]'))
    : [];
  const currentIndex = radios.indexOf(event.currentTarget);
  if (currentIndex < 0 || values.length === 0) return;

  let nextIndex: number | null = null;
  if (event.key === 'ArrowRight' || event.key === 'ArrowDown') {
    nextIndex = (currentIndex + 1) % values.length;
  } else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') {
    nextIndex = (currentIndex - 1 + values.length) % values.length;
  } else if (event.key === 'Home') {
    nextIndex = 0;
  } else if (event.key === 'End') {
    nextIndex = values.length - 1;
  }

  if (nextIndex === null) return;
  event.preventDefault();
  const nextValue = values[nextIndex];
  if (nextValue === undefined) return;
  select(nextValue);
  radios[nextIndex]?.focus();
}

function getResumeScreen(state: DemoState): UiId {
  if (!state.authenticated) return 'UI-02';
  if (!state.selectedLibraryId) return 'UI-04';
  if (state.levelComplete) return state.reportAcknowledged ? 'UI-19' : 'UI-18';
  if (Object.keys(state.results).length > 0) return 'UI-09';
  return 'UI-08';
}

function Icon({ children }: { children: ReactNode }) {
  return <span className="icon-slot" aria-hidden="true">{children}</span>;
}

function AppHeader({ uiId, title, onBack, inverse = false }: {
  uiId: UiId;
  title: string;
  onBack?: () => void;
  inverse?: boolean;
}) {
  const openHelp = useContext(ScreenHelpContext);
  return (
    <header className={`app-header${inverse ? ' app-header--inverse' : ''}`}>
      {onBack ? (
        <button className="icon-button" type="button" aria-label="返回" onClick={onBack}>
          <ChevronLeftIcon />
        </button>
      ) : <span className="header-spacer" />}
      <div className="header-title-group">
        <span className="ui-id-badge" data-testid="current-ui-id">{uiId}</span>
        <strong>{title}</strong>
      </div>
      <button className="icon-button" type="button" aria-label="学习说明" onClick={openHelp}>
        <InfoCircledIcon />
      </button>
    </header>
  );
}

function BottomNav({ active, navigate }: { active: 'today' | 'vocabulary' | 'progress' | 'settings'; navigate: Navigate }) {
  const items = [
    { key: 'today' as const, label: '今日', icon: <HomeIcon />, uiId: 'UI-07' as UiId },
    { key: 'vocabulary' as const, label: '词库', icon: <ReaderIcon />, uiId: 'UI-20' as UiId },
    { key: 'progress' as const, label: '进度', icon: <BarChartIcon />, uiId: 'UI-27' as UiId },
    { key: 'settings' as const, label: '我的', icon: <PersonIcon />, uiId: 'UI-30' as UiId },
  ];
  return (
    <nav className="bottom-nav" aria-label="主导航">
      {items.map((item) => (
        <button
          className={item.key === active ? 'is-active' : ''}
          type="button"
          key={item.key}
          aria-current={item.key === active ? 'page' : undefined}
          onClick={() => navigate(item.uiId)}
        >
          <Icon>{item.icon}</Icon><span>{item.label}</span>
        </button>
      ))}
    </nav>
  );
}

function ReviewNavigator({ currentUiId, open, setOpen, inspect }: {
  currentUiId: UiId;
  open: boolean;
  setOpen: (open: boolean) => void;
  inspect: Navigate;
}) {
  return createPortal(
    <aside className={`review-navigator${open ? ' is-open' : ''}`} aria-label="评审导航器">
      <button className="review-trigger" type="button" onClick={() => setOpen(!open)}>
        <DashboardIcon /><span>页面目录</span><span className="review-current">{currentUiId}</span>
      </button>
      {open ? (
        <div className="review-panel">
          <div className="review-panel__header">
            <div><small>WORD QUEST</small><strong>37 个界面与状态</strong></div>
            <button type="button" aria-label="关闭页面目录" onClick={() => setOpen(false)}><Cross2Icon /></button>
          </div>
          <div className="review-list">
            {SCREEN_CATALOG.map((screen) => (
              <button
                className={screen.uiId === currentUiId ? 'is-current' : ''}
                type="button"
                key={screen.uiId}
                onClick={() => { inspect(screen.uiId); setOpen(false); }}
              >
                <span>{screen.uiId}</span><strong>{screen.title}</strong><ChevronRightIcon />
              </button>
            ))}
          </div>
        </div>
      ) : null}
    </aside>,
    document.body,
  );
}

function Field({ id, label, value, onChange, placeholder, inputMode, maxLength, type = 'text', onKeyDown, autoComplete }: {
  id: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  inputMode?: 'text' | 'numeric' | 'tel';
  maxLength?: number;
  type?: 'text' | 'password';
  onKeyDown?: (event: ReactKeyboardEvent<HTMLInputElement>) => void;
  autoComplete?: 'username' | 'current-password';
}) {
  return (
    <label className="field" htmlFor={id}>
      <span>{label}</span>
      <KeyboardInput
        id={id}
        value={value}
        placeholder={placeholder}
        inputMode={inputMode}
        maxLength={maxLength}
        type={type}
        onKeyDown={onKeyDown}
        autoComplete={autoComplete}
        onChange={(event) => onChange(event.currentTarget.value)}
      />
    </label>
  );
}

function PrimaryButton({ children, onClick, disabled = false, className = '' }: {
  children: ReactNode;
  onClick: () => void;
  disabled?: boolean;
  className?: string;
}) {
  return <button className={`primary-button ${className}`} type="button" onClick={onClick} disabled={disabled}>{children}</button>;
}

function TabletKeyboardSurface({ height, onDismiss }: { height: number; onDismiss: () => void }) {
  const rows = [
    ['Q', 'W', 'E', 'R', 'T', 'Y', 'U', 'I', 'O', 'P'],
    ['A', 'S', 'D', 'F', 'G', 'H', 'J', 'K', 'L'],
    ['Z', 'X', 'C', 'V', 'B', 'N', 'M'],
  ];
  return (
    <section
      className="tablet-keyboard-surface"
      data-testid="tablet-keyboard"
      aria-label="本地虚拟键盘"
      style={{ height }}
    >
      <div className="tablet-keyboard-toolbar">
        <span><KeyboardIcon />本地虚拟键盘 · Mock</span>
        <button type="button" onClick={onDismiss}>完成</button>
      </div>
      <div className="tablet-keyboard-rows" aria-hidden="true">
        {rows.map((row) => (
          <div key={row.join('')}>
            {row.map((key) => <span key={key}>{key}</span>)}
          </div>
        ))}
      </div>
    </section>
  );
}

function AuthScreens({ uiId, state, dispatch, navigate, reviewDirect, activateLibrary }: {
  uiId: UiId;
  state: DemoState;
  dispatch: Dispatch<DemoAction>;
  navigate: Navigate;
  reviewDirect: boolean;
  activateLibrary: (libraryId: TabletLibraryId) => Promise<string | null>;
}) {
  const keyboard = useKeyboard();
  const [account, setAccount] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [starting, setStarting] = useState(uiId === 'UI-01');
  const [loadingLibraryId, setLoadingLibraryId] = useState<TabletLibraryId | null>(null);
  const [libraryError, setLibraryError] = useState('');

  useEffect(() => {
    if (uiId !== 'UI-01') return undefined;
    setStarting(true);
    const timer = window.setTimeout(() => {
      if (reviewDirect) setStarting(false);
      else navigate(getResumeScreen(state));
    }, 650);
    return () => window.clearTimeout(timer);
  }, [navigate, reviewDirect, state, uiId]);

  if (uiId === 'UI-01') {
    return (
      <section className="auth-screen launch-screen">
        <AppHeader uiId={uiId} title="应用启动与会话恢复" />
        <div className="launch-mark"><RocketIcon /></div>
        <p className="eyebrow">WORD QUEST</p>
        <h1>{starting ? '正在恢复本地学习记录' : '会话检查完成'}</h1>
        <p>{state.authenticated ? '已找到本机账号会话，可继续学习。' : '未找到账号会话，将进入账号登录。'}</p>
        <div className="status-line"><UpdateIcon className={starting ? 'spin' : ''} /><span>{starting ? '检查中，预计少于 1 秒' : '本地检查完成，不连接云端'}</span></div>
        {!starting ? <PrimaryButton onClick={() => navigate(getResumeScreen(state))}>继续</PrimaryButton> : null}
      </section>
    );
  }

  if (uiId === 'UI-02') {
    const login = () => {
      if (account !== 'student01' || password !== '123456') {
        setError('账号或密码错误。');
        return;
      }
      setError('');
      keyboard.hide();
      dispatch({ type: 'AUTHENTICATE' });
      navigate('UI-04');
    };
    const submitLogin = (event: FormEvent<HTMLFormElement>) => {
      event.preventDefault();
      login();
    };
    return (
      <section className="auth-screen tablet-login-screen">
        <AppHeader uiId={uiId} title="账号登录" />
        <form className="tablet-login-layout" onSubmit={submitLogin}>
          <div className="auth-intro tablet-login-intro"><span className="brand-mark"><ReaderIcon /></span><p className="eyebrow">联赢智学</p><h1>欢迎来到联赢智学</h1><p>把每个词，学得更扎实</p></div>
          <div className="tablet-login-form">
            <Field id="account" label="账号" value={account} onChange={(value) => { setAccount(value); setError(''); }} placeholder="student01" inputMode="text" type="text" autoComplete="username" />
            <Field id="password" label="密码" value={password} onChange={(value) => { setPassword(value); setError(''); }} placeholder="请输入密码" inputMode="text" type="password" autoComplete="current-password" />
          </div>
          {error ? <p className="inline-error" role="alert"><ExclamationTriangleIcon />{error}</p> : null}
          <button className="primary-button" type="submit">登录</button>
          <p className="mock-note"><LockClosedIcon />本地固定演示账号：student01 / 123456</p>
        </form>
      </section>
    );
  }

  if (uiId === 'UI-03') {
    return (
      <section className="auth-screen">
        <AppHeader uiId={uiId} title="验证码校验" />
        <div className="step-counter">历史页面</div>
        <h1>验证码流程已退出主路径</h1><p>当前版本使用账号与密码登录；本页仅供 37 屏评审目录查看。</p>
      </section>
    );
  }

  if (uiId === 'UI-04') {
    const selectLibrary = async (libraryId: TabletLibraryId) => {
      setLoadingLibraryId(libraryId);
      setLibraryError('');
      const failure = await activateLibrary(libraryId);
      setLoadingLibraryId(null);
      if (failure) setLibraryError(failure);
    };
    return (
      <section className="auth-screen option-screen tablet-library-screen">
        <AppHeader uiId={uiId} title="词库选择" />
        <div className="screen-heading"><p className="eyebrow">VOCABULARY LIBRARY</p><h1>你需要学习哪一个词库？</h1><p>选定后先预览第 1 个学习组，每组最多 30 词。</p></div>
        <div className="tablet-library-grid" aria-label="选择词库">
          {TABLET_LIBRARIES.map((library) => (
            <button
              aria-pressed={state.selectedLibraryId === library.id}
              className={`tablet-library-card${state.selectedLibraryId === library.id ? ' is-selected' : ''}`}
              type="button"
              key={library.id}
              disabled={loadingLibraryId !== null}
              onClick={() => { void selectLibrary(library.id); }}
            >
              <span className="library-card-icon"><ReaderIcon /></span>
              <span className="library-card-copy"><strong>{library.name}</strong><small>{library.sourceLabel} · {library.totalWords} 词 · {library.unitCount} 单元</small></span>
              {library.mockOnly ? <em>本地 Mock</em> : <em>{loadingLibraryId === library.id ? '本地加载中' : '离线词库'}</em>}
              {state.selectedLibraryId === library.id ? <CheckCircledIcon /> : <ChevronRightIcon />}
            </button>
          ))}
        </div>
        {libraryError ? <p className="inline-error" role="alert"><ExclamationTriangleIcon />{libraryError}</p> : null}
      </section>
    );
  }

  if (uiId === 'UI-05') {
    return (
      <section className="auth-screen option-screen">
        <AppHeader uiId={uiId} title="每日词量设置" />
        <div className="step-counter">历史页面</div><h1>每日词量不再用于首次设置</h1><p>当前主路径按词库的学习组组织，一组最多 30 词。</p>
      </section>
    );
  }

  return (
    <section className="auth-screen option-screen">
      <AppHeader uiId={uiId} title="设备能力检测" />
      <div className="step-counter">历史页面</div><h1>离线语音作答</h1><p>当前版本只保留设备侧离线语音，不访问真实麦克风或网络。</p>
      <div className="capability-list" aria-label="语音模式">
        <div className="capability-static"><KeyboardIcon /><span><strong>{SPEECH_CAPABILITY_COPY.offline.label}</strong><small>{SPEECH_CAPABILITY_COPY.offline.description}</small></span><CheckCircledIcon /></div>
      </div>
      <p className="mock-note"><InfoCircledIcon />本页仅供评审目录查看，不在主路径中跳转</p>
    </section>
  );
}

function KeyboardIcon() {
  return <FileTextIcon />;
}

function TodayScreens({ uiId, state, dispatch, navigate, reviewDirect, libraryData, session, selectSession }: {
  uiId: UiId;
  state: DemoState;
  dispatch: Dispatch<DemoAction>;
  navigate: Navigate;
  reviewDirect: boolean;
  libraryData: VocabularyLibraryData | null;
  session: LibrarySession | null;
  selectSession: (session: LibrarySession) => void;
}) {
  const selectedLibrary = TABLET_LIBRARIES.find((library) => library.id === state.selectedLibraryId);
  const activeSession = reviewDirect ? REVIEW_SESSION : session;
  const activeLibraryData = reviewDirect ? GRADE8_LIBRARY_DATA : libraryData;
  const currentWordCount = activeSession?.words.length ?? GROUP_WORD_COUNT;

  useEffect(() => {
    if (uiId === 'UI-08' && !reviewDirect && !selectedLibrary) navigate('UI-04');
  }, [navigate, reviewDirect, selectedLibrary, uiId]);

  if (uiId === 'UI-08') {
    const previewLibrary = activeSession?.library ?? selectedLibrary;
    if (!previewLibrary || !activeSession || !activeLibraryData) {
      return (
        <section className="standard-screen level-preview tablet-group-preview">
          <AppHeader uiId={uiId} title="30词学习组预览" />
          <div className="status-line" role="status"><UpdateIcon className="spin" /><span>正在读取本地词库，不访问网络。</span></div>
        </section>
      );
    }
    const completedDestination: UiId = state.reportAcknowledged ? 'UI-19' : 'UI-18';
    const startGroup = () => {
      if (!reviewDirect && state.levelComplete) {
        navigate(completedDestination);
        return;
      }
      if (!selectedLibrary || !activeSession) {
        navigate('UI-04');
        return;
      }
      dispatch({ type: 'START_GROUP', startedAt: new Date().toISOString() });
      navigate('UI-09');
    };
    const backToLibraries = () => navigate('UI-04');
    const groupIndex = activeLibraryData.groups.findIndex((group) => group.id === activeSession.group.id);
    const chooseAdjacentGroup = (offset: number) => {
      const group = activeLibraryData.groups[groupIndex + offset];
      if (!group) return;
      const resolved = resolveLibrarySession(activeLibraryData, group.unitId, group.id);
      if (resolved.ok) selectSession(resolved.data);
    };
    if (!reviewDirect && state.levelComplete) {
      return (
        <section className="standard-screen level-preview tablet-group-preview today-complete">
          <AppHeader uiId={uiId} title="30词学习组预览" onBack={() => navigate('UI-07')} />
          <div className="success-orbit"><CheckIcon /></div>
          <p className="eyebrow">GROUP COMPLETE</p>
          <h1>本学习组已完成</h1>
          <p>{state.reportAcknowledged ? '完成记录已确认，可返回查看学习报告。' : '学习报告尚未确认，请先查看本组结果。'}</p>
          <PrimaryButton onClick={() => navigate(completedDestination)}>
            {state.reportAcknowledged ? '返回学习报告' : '查看学习报告'}
          </PrimaryButton>
        </section>
      );
    }
    return (
      <section className="standard-screen level-preview tablet-group-preview">
        <AppHeader uiId={uiId} title="30词学习组预览" onBack={backToLibraries} />
        {reviewDirect ? <p className="mock-note tablet-mock-disclosure" data-testid="review-fixture-notice"><InfoCircledIcon />评审隔离 Fixture · 不写入业务学习进度</p> : null}
        <div className="tablet-preview-heading">
          <div className="selected-library-card"><span><ReaderIcon /></span><div><small>{reviewDirect ? '隔离词库 Fixture' : '已选词库'}</small><strong>{previewLibrary.name}</strong><p>{previewLibrary.sourceLabel} · {previewLibrary.totalWords} 词</p></div><CheckCircledIcon /></div>
          <div className="preview-title"><p className="eyebrow">分类 {activeSession.unit.order} · 第 {activeSession.group.order} 组</p><h1>{activeSession.unit.title}</h1><div><span>第 {groupIndex + 1} / {activeLibraryData.groups.length} 组</span><span>{currentWordCount} 个待学词</span></div><p>保留原词表分类，每组最多 30 词</p></div>
        </div>
        <div className="word-preview-list tablet-word-preview tablet-preview-grid" aria-label={`${currentWordCount} 词预览`}>{activeSession.words.map((word, index) => <span data-testid="preview-word" key={word.id}><small>{String(index + 1).padStart(2, '0')}</small><strong>{word.lemma}</strong></span>)}</div>
        {previewLibrary.mockOnly ? <p className="mock-note tablet-mock-disclosure"><InfoCircledIcon />本地 Mock：暂用八年级上册第1组演示，完整词库尚未导入</p> : null}
        <div className="tablet-preview-actions"><button className="outline-button" type="button" disabled={groupIndex <= 0} onClick={() => chooseAdjacentGroup(-1)}>上一组</button><button className="outline-button" type="button" onClick={backToLibraries}>返回重选</button><button className="outline-button" type="button" disabled={groupIndex >= activeLibraryData.groups.length - 1} onClick={() => chooseAdjacentGroup(1)}>下一组</button><PrimaryButton onClick={startGroup}><PlayIcon />开始本组</PrimaryButton></div>
      </section>
    );
  }

  if (uiId === 'UI-19') {
    return (
      <section className="standard-screen today-complete">
        <AppHeader uiId={uiId} title="今日任务完成" />
        <div className="success-orbit"><CheckIcon /></div><p className="eyebrow">DAILY GOAL</p><h1>今天的 {currentWordCount} 个词已完成</h1><p>连续学习 8 天。明天会根据本地演示规则安排复习。</p>
        <div className="streak-card"><span>连续学习</span><strong>8 天</strong><small>比昨天多完成 {currentWordCount} 词</small></div>
        <PrimaryButton onClick={() => navigate('UI-27')}>查看学习进度</PrimaryButton>
      </section>
    );
  }

  if (state.levelComplete) {
    const completedDestination: UiId = state.reportAcknowledged ? 'UI-19' : 'UI-18';
    return (
      <section className="standard-screen today-complete">
        <AppHeader uiId={uiId} title="今日首页" />
        <div className="success-orbit"><CheckIcon /></div>
        <p className="eyebrow">DAILY GOAL</p>
        <h1>今日任务已完成</h1>
        <p>{state.reportAcknowledged ? `今天的 ${currentWordCount} 个词已全部完成，可随时返回查看学习报告。` : '学习报告已生成，请查看并确认本组结果。'}</p>
        <PrimaryButton onClick={() => navigate(completedDestination)}>
          {state.reportAcknowledged ? '返回学习报告' : '查看学习报告'}
        </PrimaryButton>
      </section>
    );
  }

  return (
    <section className="standard-screen today-screen">
      <AppHeader uiId={uiId} title="今日首页" />
      <div className="today-greeting"><div><p>早上好，学习者</p><h1>今天完成一小关</h1></div><span className="streak-pill"><RocketIcon />连续 7 天</span></div>
      <div className="mission-card"><div className="mission-top"><span className="mission-icon"><ReaderIcon /></span><div><p>今日核心任务</p><h2>{currentWordCount} 个待学</h2></div><span className="progress-ring">0%</span></div><div className="mission-split"><span>本学习组共 <strong>{currentWordCount}</strong> 词</span><span>完成整组后生成学习报告</span></div><PrimaryButton onClick={() => navigate('UI-08')}>开始闯关<ArrowRightIcon /></PrimaryButton></div>
      <section className="section-block"><div className="section-title"><h2>学习节奏</h2><span>本周</span></div><div className="week-bars">{[58, 72, 44, 86, 65, 24, 16].map((value, index) => <div key={String(index)}><span style={{ height: `${value}%` }} /><small>{'一二三四五六日'[index]}</small></div>)}</div></section>
      <div className="offline-card"><MobileIcon /><div><strong>设备能力已就绪</strong><small>{SPEECH_CAPABILITY_COPY[state.speechMode].label} · 本地 Mock</small></div><ChevronRightIcon /></div>
    </section>
  );
}

function FeedbackCohortCard({
  kind,
  metrics,
  testIdPrefix,
  icon,
  learnedLabel = `${kind}词汇`,
}: {
  kind: '新学' | '复习';
  metrics: LearningFeedbackMetrics;
  testIdPrefix: string;
  icon: ReactNode;
  learnedLabel?: string;
}) {
  const titleId = `${testIdPrefix}-title`;
  return (
    <article className="feedback-cohort-card" aria-labelledby={titleId}>
      <header><span>{icon}</span><h3 id={titleId}>{kind}词汇反馈</h3></header>
      <div className="feedback-cohort-metrics">
        <div className="is-volume"><small data-testid={`${testIdPrefix}-learned-label`}>{learnedLabel}</small><strong data-testid={`${testIdPrefix}-learned`}>{metrics.learned}</strong></div>
        <div className="is-forgotten"><small>{kind}遗忘词汇</small><strong data-testid={`${testIdPrefix}-forgotten`}>{metrics.forgotten}</strong></div>
        <div className="is-forgotten"><small>{kind}遗忘率</small><strong data-testid={`${testIdPrefix}-forgotten-rate`}>{metrics.forgottenRate}%</strong></div>
      </div>
    </article>
  );
}

type SpeechStatus = 'preparing' | 'ready' | 'listening' | 'transcribing' | 'evaluating' | 'no-speech' | 'unavailable';

function wordTtsStatusCopy(
  status: WordTtsPlaybackStatus,
  errorCode: WordTtsErrorCode | null,
): string {
  if (status === 'queued' || status === 'started') return '正在播放单词发音';
  if (status === 'done') return '单词发音已完成';
  if (status === 'error') return '单词发音暂不可用';
  if (status === 'unavailable') {
    if (errorCode === 'VOICE_NOT_INSTALLED') return '当前设备未安装离线英语语音包';
    if (errorCode === 'PLATFORM_UNSUPPORTED') return '此设备暂不支持离线单词发音';
    return '单词发音暂不可用';
  }
  return '待播放';
}
type MockSpeechScenario = 'no-speech' | 'unavailable' | 'permission-denied' | null;

const SPEECH_STATUS_COPY: Record<SpeechStatus, string> = {
  preparing: '正在准备离线语音',
  ready: '离线语音已就绪',
  listening: '正在聆听',
  transcribing: '正在识别',
  evaluating: '正在评测',
  'no-speech': '未听到有效作答',
  unavailable: '离线语音暂不可用',
};

const TABLET_RESULT_LABEL: Record<TabletAnswerGrade, string> = {
  correct: '回答正确',
  wrong: '回答错误',
  revealed: '不会',
};

const speechErrorCopy = (code: AsrErrorCode | null): string => {
  switch (code) {
    case 'MIC_PERMISSION_DENIED':
      return '麦克风权限被拒绝，请允许后重试。';
    case 'MIC_PERMISSION_BLOCKED':
      return '麦克风权限已被系统阻止，请在系统设置中开启。';
    case 'MIC_IN_USE':
      return '麦克风正在被其他应用占用，请关闭后重试。';
    case 'PLATFORM_UNSUPPORTED':
      return '当前浏览器不支持设备侧离线语音，请使用 Android 或 iPad 应用。';
    default:
      return '离线语音暂不可用，请稍后重试。';
  }
};

function TabletReportScreen({ state, dispatch, reviewDirect, navigate, session }: {
  state: DemoState;
  dispatch: Dispatch<DemoAction>;
  reviewDirect: boolean;
  navigate: Navigate;
  session: LibrarySession;
}) {
  const [enteredAtMs] = useState(() => (reviewDirect ? REVIEW_REPORT_NOW_MS : Date.now()));
  const selectedGroup = session.group;
  const selectedLibrary = session.library;
  const report = useMemo(() => calculateTabletReport(
    state.results,
    selectedGroup.wordIds.length,
    reviewDirect ? REVIEW_STARTED_AT : state.sessionStartedAt,
    enteredAtMs,
  ), [enteredAtMs, reviewDirect, selectedGroup.wordIds.length, state.results, state.sessionStartedAt]);

  return (
    <section className="standard-screen result-screen tablet-report-screen" aria-labelledby="tablet-report-title">
      <AppHeader uiId="UI-18" title="30 词学习报告" />
      <div className="tablet-report-heading">
        <span className="tablet-report-heading__icon"><BarChartIcon /></span>
        <div>
          <p className="eyebrow">GROUP 1 COMPLETE</p>
          <h1 id="tablet-report-title">本组学习报告</h1>
          <p>结果仅来自本机演示作答，不连接真实账号或后端报表。</p>
        </div>
        {reviewDirect ? <p className="mock-note tablet-mock-disclosure" data-testid="review-fixture-notice"><InfoCircledIcon />评审隔离 Fixture · 30 词全部正确 · 不写入业务学习进度</p> : null}
      </div>

      <dl className="tablet-report-context" aria-label="本地课程信息">
        <div><dt>账号</dt><dd>student01 · 本地 Mock 账号</dd></div>
        <div><dt>词库</dt><dd>{selectedLibrary?.name ?? '八年级上册英语单词'} · 本地词库</dd></div>
        <div><dt>课程</dt><dd>{selectedGroup.unitTitle} · 第1组 · 本地 Mock 课程</dd></div>
      </dl>

      <div className="tablet-report-summary" aria-label="学习结算统计">
        <article className="tablet-report-kpi tablet-report-kpi--progress">
          <span>完成进度</span>
          <strong data-testid="report-completed">{report.completed} / {report.total}</strong>
          <small>本组总词数 <b data-testid="report-total">{report.total}</b></small>
        </article>
        <article className="tablet-report-kpi tablet-report-kpi--accuracy">
          <span>准确率</span>
          <strong data-testid="report-accuracy">{report.accuracy}%</strong>
          <small>正确 ÷ 已完成</small>
        </article>
        <article className="tablet-report-kpi tablet-report-kpi--duration">
          <span>用时</span>
          <strong data-testid="report-duration">{report.durationLabel}</strong>
          <small>本次学习会话</small>
        </article>
      </div>

      <div className="tablet-report-outcomes" aria-label="作答结果分布">
        <article className="tablet-report-outcome tablet-report-outcome--correct">
          <span><CheckCircledIcon />正确</span><strong data-testid="report-correct">{report.correct}</strong>
        </article>
        <article className="tablet-report-outcome tablet-report-outcome--wrong">
          <span><CrossCircledIcon />错误</span><strong data-testid="report-wrong">{report.wrong}</strong>
        </article>
        <article className="tablet-report-outcome tablet-report-outcome--revealed">
          <span><EyeOpenIcon />不会</span><strong data-testid="report-revealed">{report.revealed}</strong>
        </article>
      </div>

      <div className="tablet-report-coach">
        <span><RocketIcon />教练评语 · 本地规则</span>
        <p data-testid="report-coach-comment">{report.coachComment}</p>
      </div>
      <PrimaryButton onClick={() => { dispatch({ type: 'ACKNOWLEDGE_REPORT' }); navigate('UI-19'); }}>完成并返回今日</PrimaryButton>
    </section>
  );
}

function ChallengeScreen({ uiId, state, dispatch, navigate, reviewNavigate, reviewDirect, voicePreviewMode, finishVoicePreview, session }: {
  uiId: UiId;
  state: DemoState;
  dispatch: Dispatch<DemoAction>;
  navigate: Navigate;
  reviewNavigate: Navigate;
  reviewDirect: boolean;
  voicePreviewMode: boolean;
  finishVoicePreview: () => void;
  session: LibrarySession | null;
}) {
  const keyboard = useKeyboard();
  const controllerRef = useRef<AbortController | null>(null);
  const feedbackTimerRef = useRef<number | null>(null);
  const answeringRef = useRef(false);
  const attemptedWordIdRef = useRef<string | null>(null);
  const [speechStatus, setSpeechStatus] = useState<SpeechStatus>('ready');
  const [speechErrorCode, setSpeechErrorCode] = useState<AsrErrorCode | null>(null);
  const [prepareProgress, setPrepareProgress] = useState({ downloadedBytes: 0, totalBytes: 0 });
  const [instantFeedback, setInstantFeedback] = useState<'correct' | 'wrong' | null>(null);
  const [answerReplay, setAnswerReplay] = useState<{ wordId: string; durationMs: number } | null>(null);
  const [answerReplayStatus, setAnswerReplayStatus] = useState<'idle' | 'playing' | 'done' | 'failed'>('idle');
  const answerReplayTimerRef = useRef<number | null>(null);
  const activeSession = reviewDirect ? REVIEW_SESSION : session;
  const activeWords = activeSession?.words ?? [];
  const mockSpeechScenario = useMemo<MockSpeechScenario>(() => {
    const value = new URLSearchParams(window.location.search).get('mockSpeech');
    return value === 'no-speech' || value === 'unavailable' || value === 'permission-denied'
      ? value
      : null;
  }, []);
  const mockAudioBlocked = useMemo(
    () => new URLSearchParams(window.location.search).get('mockAudio') === 'blocked',
    [],
  );
  const usesMockRuntime = useMemo(() => {
    const query = new URLSearchParams(window.location.search);
    return query.get('review') === '1' || (!import.meta.env.PROD && query.get('asr') === 'mock');
  }, []);
  const routeWithinChallenge = reviewDirect ? reviewNavigate : navigate;
  const challengeState = state;
  const stateActiveWord = activeWords.find((word) => word.id === challengeState.activeWordId);
  const mockSpeechResult = useMemo(() => resolveBrowserMockSpeechResult({
    scenario: mockSpeechScenario,
    activeWord: stateActiveWord,
    wordIndex: stateActiveWord
      ? activeWords.findIndex((word) => word.id === stateActiveWord.id)
      : -1,
  }), [
    mockSpeechScenario,
    stateActiveWord?.id,
    stateActiveWord?.definition,
    stateActiveWord?.accepted,
  ]);
  const createMockRecognizer = useCallback(
    () => createRecognizer({
      createMockRecognizer: () => createBrowserMockSpeechRecognizer({ result: mockSpeechResult }),
    }).recognizer,
    [mockSpeechResult],
  );
  const createDeviceRecognizer = useCallback(() => createRecognizer().recognizer, []);
  const recognizer = useRecognizerLifecycle(usesMockRuntime ? createMockRecognizer : createDeviceRecognizer);
  const createDeviceWordTts = useCallback(() => createOfflineWordTts().tts, []);
  const wordTts = useOfflineWordTts(createDeviceWordTts);
  const displayedActiveWordId = instantFeedback && attemptedWordIdRef.current
    ? attemptedWordIdRef.current
    : challengeState.activeWordId;
  const displayState = displayedActiveWordId === challengeState.activeWordId
    ? challengeState
    : { ...challengeState, activeWordId: displayedActiveWordId };
  const wordWindow = selectWordWindow(displayState, activeWords);
  const displayedWord = wordWindow[1];
  const displayedIndex = displayedWord ? activeWords.findIndex((word) => word.id === displayedWord.id) : -1;
  const qaMockLabels = [
    mockSpeechScenario ? `mockSpeech=${mockSpeechScenario}` : null,
    mockAudioBlocked ? 'mockAudio=blocked' : null,
  ].filter((value): value is string => value !== null);

  const clearPendingWork = useCallback(() => {
    controllerRef.current?.abort();
    controllerRef.current = null;
    if (feedbackTimerRef.current !== null) {
      window.clearTimeout(feedbackTimerRef.current);
      feedbackTimerRef.current = null;
    }
    if (answerReplayTimerRef.current !== null) {
      window.clearTimeout(answerReplayTimerRef.current);
      answerReplayTimerRef.current = null;
    }
    answeringRef.current = false;
  }, []);

  const clearAnswerReplay = useCallback(() => {
    if (answerReplayTimerRef.current !== null) {
      window.clearTimeout(answerReplayTimerRef.current);
      answerReplayTimerRef.current = null;
    }
    setAnswerReplay(null);
    setAnswerReplayStatus('idle');
    if (!recognizer) return;
    void recognizer.clearLastAttempt().catch(() => {
      console.error('Answer replay cleanup failed.');
    });
  }, [recognizer]);

  useEffect(() => () => clearPendingWork(), [clearPendingWork, uiId]);

  useEffect(() => {
    if (uiId !== 'UI-09') return;
    setSpeechStatus('ready');
    setSpeechErrorCode(null);
    setPrepareProgress({ downloadedBytes: 0, totalBytes: 0 });
    setInstantFeedback(null);
    attemptedWordIdRef.current = null;
  }, [uiId]);

  useEffect(() => {
    if (uiId === 'UI-17') return;
    clearAnswerReplay();
  }, [clearAnswerReplay, uiId]);

  useEffect(() => {
    if (uiId !== 'UI-09' || !recognizer) return;
    const controller = new AbortController();
    setSpeechStatus('preparing');
    void recognizer.prepare(controller.signal, setPrepareProgress).then(() => {
      if (!controller.signal.aborted) setSpeechStatus('ready');
    }).catch((error: unknown) => {
      if (controller.signal.aborted) return;
      const code = typeof error === 'object' && error !== null && 'code' in error
        && typeof error.code === 'string' ? error.code as AsrErrorCode : 'MODEL_DOWNLOAD_FAILED';
      setSpeechErrorCode(code);
      setSpeechStatus('unavailable');
    });
    return () => controller.abort();
  }, [recognizer, uiId]);

  useEffect(() => {
    if (uiId === 'UI-17') return;
    void wordTts.stop();
  }, [uiId, wordTts.stop]);

  const playLocalCue = useCallback((kind: 'correct' | 'wrong') => {
    if (mockAudioBlocked) {
      void playFeedbackTone(kind, () => {
        throw new DOMException('QA Mock blocked audio.', 'NotAllowedError');
      });
      return;
    }
    void playFeedbackTone(kind);
  }, [mockAudioBlocked]);

  const beginAnswer = useCallback(async () => {
    const activeRecognizer = recognizer;
    if (answeringRef.current || uiId !== 'UI-09' || !stateActiveWord || !activeRecognizer) return;

    clearPendingWork();
    clearAnswerReplay();
    answeringRef.current = true;
    const controller = new AbortController();
    controllerRef.current = controller;
    attemptedWordIdRef.current = stateActiveWord.id;
    setInstantFeedback(null);
    setSpeechErrorCode(null);
    setSpeechStatus('listening');

    try {
      const recognition = await activeRecognizer.recognize({
        signal: controller.signal,
        onStatus: (status) => {
          if (!controller.signal.aborted && (status === 'listening' || status === 'transcribing')) {
            setSpeechStatus(status);
          }
        },
      });
      if (controller.signal.aborted) return;

      if (recognition.kind === 'no-speech') {
        clearAnswerReplay();
        if (controllerRef.current === controller) {
          controllerRef.current = null;
          answeringRef.current = false;
        }
        setSpeechStatus('no-speech');
        return;
      }
      if (recognition.kind === 'unavailable') {
        clearAnswerReplay();
        if (controllerRef.current === controller) {
          controllerRef.current = null;
          answeringRef.current = false;
        }
        setSpeechErrorCode(recognition.code);
        setSpeechStatus('unavailable');
        return;
      }

      setSpeechStatus('evaluating');
      const replayDurationMs = replayDurationFromResult(recognition);
      setAnswerReplay(replayDurationMs === null ? null : {
        wordId: stateActiveWord.id,
        durationMs: replayDurationMs,
      });
      setAnswerReplayStatus('idle');
      const scored = scoreTabletAnswer(stateActiveWord, recognition.transcript);
      dispatch({
        type: 'ANSWER_WORD',
        wordId: stateActiveWord.id,
        word: stateActiveWord,
        answer: recognition.transcript,
        answeredAt: new Date().toISOString(),
      });
      setInstantFeedback(scored.grade);
      playLocalCue(scored.grade);
      feedbackTimerRef.current = window.setTimeout(() => {
        feedbackTimerRef.current = null;
        controllerRef.current = null;
        answeringRef.current = false;
        routeWithinChallenge('UI-17');
      }, scored.grade === 'correct' ? 600 : 800);
    } catch (error) {
      if (controller.signal.aborted || controllerRef.current !== controller) return;
      if (controllerRef.current === controller) {
        controllerRef.current = null;
        answeringRef.current = false;
      }
      if (typeof error === 'object' && error !== null && 'name' in error && error.name === 'AbortError') return;
      clearAnswerReplay();
      setSpeechErrorCode('ENGINE_RUNTIME_ERROR');
      setSpeechStatus('unavailable');
    }
  }, [clearAnswerReplay, clearPendingWork, dispatch, playLocalCue, recognizer, routeWithinChallenge, stateActiveWord, uiId]);

  const revealWord = useCallback(() => {
    if (answeringRef.current || uiId !== 'UI-09' || !stateActiveWord) return;
    clearPendingWork();
    clearAnswerReplay();
    answeringRef.current = true;
    dispatch({
      type: 'REVEAL_WORD',
      wordId: stateActiveWord.id,
      word: stateActiveWord,
      answeredAt: new Date().toISOString(),
    });
    answeringRef.current = false;
    routeWithinChallenge('UI-17');
  }, [clearAnswerReplay, clearPendingWork, dispatch, routeWithinChallenge, stateActiveWord, uiId]);

  if (uiId === 'UI-18') {
    return activeSession
      ? <TabletReportScreen state={state} dispatch={dispatch} reviewDirect={reviewDirect} navigate={routeWithinChallenge} session={activeSession} />
      : <div role="alert">词库学习组尚未加载，请返回词库选择。</div>;
  }

  if (uiId === 'UI-17') {
    const completedWord = activeWords.find((word) => word.id === challengeState.lastCompletedWordId);
    const completedResult = completedWord ? challengeState.results[completedWord.id] : undefined;
    const playWordPronunciation = () => {
      if (!completedWord) return;
      void wordTts.speak(completedWord.lemma);
    };
    const replayDurationMs = completedWord && answerReplay?.wordId === completedWord.id
      ? answerReplay.durationMs
      : null;
    const playAnswerReplay = () => {
      if (replayDurationMs === null || !recognizer) return;
      if (answerReplayTimerRef.current !== null) window.clearTimeout(answerReplayTimerRef.current);
      setAnswerReplayStatus('playing');
      void recognizer.playLastAttempt().then((replay) => {
        setAnswerReplay({ wordId: completedWord!.id, durationMs: replay.durationMs });
        answerReplayTimerRef.current = window.setTimeout(() => {
          answerReplayTimerRef.current = null;
          setAnswerReplayStatus('done');
        }, replay.durationMs);
      }).catch(() => {
        setAnswerReplayStatus('failed');
      });
    };
    const nextWord = () => {
      keyboard.hide();
      void wordTts.stop();
      clearAnswerReplay();
      navigate(state.levelComplete ? 'UI-18' : 'UI-09');
    };

    return (
      <section className="challenge-screen tablet-standard-answer">
        <AppHeader uiId={uiId} title="标准答案" inverse onBack={() => { void wordTts.stop(); clearAnswerReplay(); routeWithinChallenge('UI-09'); }} />
        {reviewDirect ? <p className="mock-note tablet-mock-disclosure" data-testid="review-fixture-notice"><InfoCircledIcon />评审隔离 Fixture · 不写入业务学习进度</p> : null}
        {qaMockLabels.length > 0 ? <p className="tablet-qa-mock"><InfoCircledIcon />QA Mock · {qaMockLabels.join(' · ')}</p> : null}
        {completedWord && completedResult ? (
          <article className="tablet-standard-card">
            <span className={`tablet-result-label tablet-result-label--${completedResult.grade}`} data-testid="answer-result-label">{TABLET_RESULT_LABEL[completedResult.grade]}</span>
            <p className="eyebrow">STANDARD ANSWER</p>
            <h1>{completedWord.lemma}</h1>
            <p className="tablet-standard-ipa">{completedWord.ipa}</p>
            <div className="tablet-standard-definition"><small>标准中文释义</small><strong data-testid="standard-definition">{completedWord.definition}</strong></div>
            <div className="tablet-pronunciation-row">
              <button className="outline-button" type="button" onClick={playWordPronunciation} data-testid="word-pronunciation-control"><SpeakerLoudIcon />单词发音</button>
              <span role="status" aria-live="polite">{wordTtsStatusCopy(wordTts.status, wordTts.errorCode)}</span>
            </div>
            {replayDurationMs !== null ? <div className="tablet-pronunciation-row" data-testid="answer-replay-control">
              <button className="outline-button" type="button" onClick={playAnswerReplay}><SpeakerLoudIcon />回放我的作答（{formatReplayDuration(replayDurationMs)}）</button>
              <span role="status" aria-live="polite">{answerReplayStatus === 'playing' ? '正在回放本题作答，可重复播放' : answerReplayStatus === 'done' ? '本题作答回放完成，可重复播放' : answerReplayStatus === 'failed' ? '本题作答暂不可回放' : '仅本机内存保留，进入下一题后自动清除'}</span>
            </div> : null}
            <button className="primary-button" type="button" onClick={nextWord}>下一个单词<ArrowRightIcon /></button>
          </article>
        ) : (
          <div className="tablet-standard-missing" role="alert"><ExclamationTriangleIcon /><strong>评审数据不可用，请联系老师。</strong></div>
        )}
      </section>
    );
  }

  if (uiId === 'UI-09') {
    if (!activeSession) {
      return <section className="challenge-screen tablet-answer-screen"><AppHeader uiId={uiId} title="离线语音作答" inverse onBack={() => routeWithinChallenge('UI-04')} /><div className="tablet-standard-missing" role="alert"><ExclamationTriangleIcon /><strong>词库学习组尚未加载，请返回重选。</strong></div></section>;
    }
    const answerBusy = ['preparing', 'listening', 'transcribing', 'evaluating'].includes(speechStatus) || instantFeedback !== null;
    const cardSlots = [
      { position: 'previous', word: wordWindow[0], label: '上一词' },
      { position: 'current', word: wordWindow[1], label: '当前词' },
      { position: 'next', word: wordWindow[2], label: '下一词' },
    ] as const;
    const back = () => {
      clearPendingWork();
      keyboard.hide();
      routeWithinChallenge('UI-08');
    };

    return (
      <section className="challenge-screen tablet-answer-screen">
        <AppHeader uiId={uiId} title="离线语音作答" inverse onBack={back} />
        {reviewDirect ? <p className="mock-note tablet-mock-disclosure" data-testid="review-fixture-notice"><InfoCircledIcon />评审隔离 Fixture · 不写入业务学习进度</p> : null}
        <div className="tablet-challenge-heading">
          <div><p className="eyebrow">{activeSession.unit.title} · 第 {activeSession.group.order} 组</p><h1>{usesMockRuntime ? '离线语音模拟' : '离线语音作答'}</h1></div>
          <strong>{Math.max(1, displayedIndex + 1)} / {activeWords.length}</strong>
        </div>
        <div className="page-progress" aria-label={`学习进度 ${Math.max(1, displayedIndex + 1)} / ${activeWords.length}`}><span style={{ width: `${Math.max(1, displayedIndex + 1) / activeWords.length * 100}%` }} /></div>
        {qaMockLabels.length > 0 ? <p className="tablet-qa-mock"><InfoCircledIcon />QA Mock · {qaMockLabels.join(' · ')}</p> : null}
        <div className="tablet-word-carousel" aria-label="当前单词窗口">
          {cardSlots.map(({ position, word, label }) => {
            const previousGrade = position === 'previous' && word ? challengeState.results[word.id]?.grade : undefined;
            return (
              <article className={`tablet-word-card tablet-word-card--${position}`} key={position} aria-current={position === 'current' ? 'step' : undefined}>
                <small>{label}</small>
                {word ? <><strong>{word.lemma}</strong><span>{word.ipa}</span></> : <><strong>—</strong><span>{position === 'previous' ? '准备开始' : '本组完成'}</span></>}
                {previousGrade ? <em>{TABLET_RESULT_LABEL[previousGrade]}</em> : null}
                {position === 'current' && instantFeedback ? (
                  <div className={`instant-feedback instant-feedback--${instantFeedback}`} data-testid="instant-feedback" role="status" aria-live="assertive">
                    {instantFeedback === 'correct' ? <CheckCircledIcon /> : <CrossCircledIcon />}
                    <strong>{TABLET_RESULT_LABEL[instantFeedback]}</strong>
                  </div>
                ) : null}
              </article>
            );
          })}
        </div>
        <div className="tablet-answer-controls">
          <div className={`tablet-speech-status tablet-speech-status--${speechStatus}`} role="status" aria-live="polite" aria-busy={answerBusy}>
            {answerBusy && !instantFeedback ? <UpdateIcon className="spin" /> : <MobileIcon />}
            <span>
              <small data-testid="speech-runtime-label">{usesMockRuntime ? 'LOCAL MOCK · 不访问麦克风或网络' : '设备侧离线语音'}</small>
              <strong>{SPEECH_STATUS_COPY[speechStatus]}</strong>
              {!usesMockRuntime ? (
                <progress
                  data-testid="speech-prepare-progress"
                  aria-label="离线语音资源准备进度"
                  aria-live="polite"
                  value={prepareProgress.totalBytes > 0 ? prepareProgress.downloadedBytes : undefined}
                  max={Math.max(prepareProgress.totalBytes, 1)}
                />
              ) : null}
            </span>
          </div>
          {speechStatus === 'no-speech' ? <p className="tablet-answer-alert" role="alert">未听到有效作答，请重试。</p> : null}
          {speechStatus === 'unavailable' ? <p className="tablet-answer-alert" role="alert">{usesMockRuntime && speechErrorCode === 'MODEL_NOT_READY' ? '评审数据不可用，请联系老师。' : speechErrorCopy(speechErrorCode)}</p> : null}
          <div className="tablet-answer-actions">
            <button className="primary-button" type="button" disabled={answerBusy || !stateActiveWord} onClick={() => { void beginAnswer(); }}>作答</button>
            <button className="outline-button" type="button" disabled={answerBusy || !stateActiveWord} onClick={revealWord}>不会</button>
          </div>
        </div>
      </section>
    );
  }

  const returnFromCatalogState = () => {
    keyboard.hide();
    if (voicePreviewMode) {
      finishVoicePreview();
      navigate('UI-32');
      return;
    }
    routeWithinChallenge('UI-09');
  };
  return (
    <section className="challenge-screen tablet-legacy-state">
      <AppHeader uiId={uiId} title={TITLE_BY_ID[uiId] ?? '历史学习状态'} inverse onBack={returnFromCatalogState} />
      <div className="tablet-legacy-state__card" data-testid={voicePreviewMode ? 'voice-preview-catalog' : undefined}><InfoCircledIcon /><p className="eyebrow">CATALOG ONLY · MOCK</p><h1>{TITLE_BY_ID[uiId]}</h1><p>{voicePreviewMode ? '离线语音 Mock 的只读状态预览，不写入作答结果。' : '该历史拆分状态保留用于页面目录评审；当前主流程已合并到 UI-09 的离线语音状态机。'}</p><button className="primary-button" type="button" onClick={returnFromCatalogState}>{voicePreviewMode ? '返回设备设置' : '返回单词作答'}</button></div>
    </section>
  );
}

function VocabularyScreens({ uiId, navigate, customListName, setCustomListName, customWords, setCustomWords, ruleApproved, setRuleApproved, openRuleSheet }: {
  uiId: UiId;
  navigate: Navigate;
  customListName: string;
  setCustomListName: (value: string) => void;
  customWords: CustomWord[];
  setCustomWords: (words: CustomWord[]) => void;
  ruleApproved: boolean;
  setRuleApproved: (approved: boolean) => void;
  openRuleSheet: () => void;
}) {
  const keyboard = useKeyboard();
  const [draftName, setDraftName] = useState(customListName);
  const [lemma, setLemma] = useState('brave');
  const [definition, setDefinition] = useState('勇敢的');
  const header = <AppHeader uiId={uiId} title={TITLE_BY_ID[uiId]} onBack={uiId === 'UI-20' ? undefined : () => navigate('UI-20')} />;

  if (uiId === 'UI-20') return <section className="standard-screen library-screen">{header}<div className="screen-heading"><p className="eyebrow">VOCABULARY</p><h1>我的词库</h1><p>系统词单与本地自定义词单，均可进入查看。</p></div><div className="search-box"><MagnifyingGlassIcon /><span>搜索单词或词单</span></div><button className="list-card system-list" type="button" onClick={() => navigate('UI-21')}><span className="list-icon"><ReaderIcon /></span><div><small>系统词单</small><strong>中小学核心词</strong><p>500 词 · 已掌握 128</p></div><ChevronRightIcon /></button><button className="list-card" type="button" onClick={() => navigate('UI-22')}><span className="list-icon warm"><BookmarkIcon /></span><div><small>自定义词单</small><strong>{customListName}</strong><p>{customWords.length} 词 · 仅保存在本机</p></div><ChevronRightIcon /></button><button className="outline-button" type="button" onClick={() => navigate('UI-23')}><PlusIcon />新建自定义词单</button></section>;

  if (uiId === 'UI-21') return <section className="standard-screen list-detail-screen">{header}<div className="cover-card"><ReaderIcon /><div><small>系统词单</small><h1>中小学核心词</h1><p>500 个经过审核的核心种子词</p></div></div><div className="list-stats"><span><strong>128</strong>已掌握</span><span><strong>42</strong>学习中</span><span><strong>330</strong>待学习</span></div><div className="dense-word-list">{CHALLENGE_WORDS.slice(0, 8).map((word) => <button type="button" key={word.id} onClick={() => navigate('UI-26')}><div><strong>{word.lemma}</strong><small>{word.ipa} · {word.partOfSpeech}</small></div><span>{word.definition}</span><ChevronRightIcon /></button>)}</div></section>;

  if (uiId === 'UI-22') return <section className="standard-screen list-detail-screen">{header}<div className="screen-heading compact"><p className="eyebrow">CUSTOM LIST</p><h1>{customListName}</h1><p>{customWords.length} 个本地自定义词，刷新后保留在当前会话。</p></div><div className="toolbar"><button type="button" onClick={() => navigate('UI-23')}><Pencil2Icon />编辑词单</button><button type="button" onClick={() => navigate('UI-24')}><PlusIcon />新增单词</button></div><div className="dense-word-list">{customWords.map((word) => <div className="custom-word-row" key={word.id}><button type="button" onClick={() => navigate('UI-26')}><div><strong>{word.lemma}</strong><small>{word.definition}</small></div><ChevronRightIcon /></button><button type="button" aria-label={`删除 ${word.lemma}`} onClick={() => setCustomWords(customWords.filter((item) => item.id !== word.id))}><TrashIcon /></button></div>)}</div></section>;

  if (uiId === 'UI-23') return <section className="standard-screen form-screen">{header}<div className="screen-heading compact"><p className="eyebrow">LIST EDITOR</p><h1>编辑自定义词单</h1><p>修改名称会立即反映到本机词库。</p></div><Field id="list-name" label="词单名称" value={draftName} onChange={setDraftName} placeholder="例如：旅行英语" maxLength={60} /><div className="field-hint"><span>词量</span><strong>{customWords.length} 词</strong></div><PrimaryButton disabled={!draftName.trim()} onClick={() => { keyboard.hide(); setCustomListName(draftName.trim()); navigate('UI-22'); }}>保存词单</PrimaryButton><button className="danger-button" type="button" onClick={() => { setCustomWords([]); navigate('UI-22'); }}><TrashIcon />清空词单内容</button></section>;

  if (uiId === 'UI-24') return <section className="standard-screen form-screen">{header}<div className="screen-heading compact"><p className="eyebrow">WORD EDITOR</p><h1>新增自定义单词</h1><p>释义用于本地演示评分，不会提交到 AI。</p></div>{customWords.length >= 500 ? <p className="inline-error" role="status"><InfoCircledIcon />已达 500 词上限，请先删除旧词再添加。</p> : null}<Field id="custom-lemma" label="英文单词" value={lemma} onChange={setLemma} placeholder="brave" maxLength={80} /><Field id="custom-definition" label="中文标准义" value={definition} onChange={setDefinition} placeholder="勇敢的" maxLength={160} /><button className="rule-link" type="button" onClick={() => navigate('UI-25')}><MixerHorizontalIcon /><span><strong>评分规则审核</strong><small>查看可接受表达与冲突概念</small></span><ChevronRightIcon /></button><PrimaryButton disabled={customWords.length >= 500 || !lemma.trim() || !definition.trim()} onClick={() => { keyboard.hide(); setCustomWords([...customWords, { id: `custom-${Date.now()}`, lemma: lemma.trim().toLowerCase(), definition: definition.trim() }]); navigate('UI-22'); }}>保存单词</PrimaryButton></section>;

  if (uiId === 'UI-25') return <section className="standard-screen rubric-screen">{header}<div className="screen-heading compact"><p className="eyebrow">LOCAL RUBRIC</p><h1>评分规则审核</h1><p>规则版本 v1，只用于确定性 Mock 演示。</p></div><div className={`approval-banner${ruleApproved ? ' is-approved' : ''}`}><span>{ruleApproved ? <CheckCircledIcon /> : <ClockIcon />}</span><div><strong>{ruleApproved ? '规则已批准' : '等待人工审核'}</strong><small>{ruleApproved ? '可用于本地演示评分' : '审核后才能正式导入'}</small></div></div><div className="rubric-grid"><div><small>标准义</small><strong>勇敢的</strong></div><div><small>可接受表达</small><strong>有勇气的 | 无畏的</strong></div><div><small>必需概念</small><strong>面对困难不退缩</strong></div><div><small>冲突概念</small><strong>鲁莽的 | 害怕的</strong></div></div><button className="outline-button" type="button" onClick={openRuleSheet}><EyeOpenIcon />打开规则审核面板</button><button className="primary-button" type="button" onClick={() => setRuleApproved(!ruleApproved)}>{ruleApproved ? <><ResetIcon />撤回批准</> : <><CheckIcon />批准规则</>}</button></section>;

  return <section className="standard-screen word-detail-screen">{header}<div className="word-detail-hero"><button type="button" aria-label="播放 range 发音"><SpeakerLoudIcon /></button><p className="eyebrow">NOUN</p><h1>range</h1><span>/reɪndʒ/</span><strong>范围；一系列</strong></div><div className="example-card"><small>原创例句</small><p>The course covers a wide range of topics.</p><p>这门课程涵盖广泛的主题。</p></div><div className="mastery-card"><div><span>掌握度</span><strong>72%</strong></div><div className="meter"><span style={{ width: '72%' }} /></div><small>最近作答：核心含义命中</small></div><button className="outline-button" type="button" onClick={() => navigate('UI-29')}><BarChartIcon />查看单词进度</button></section>;
}

function ProgressScreens({ uiId, navigate }: { uiId: UiId; navigate: Navigate }) {
  const header = <AppHeader uiId={uiId} title={TITLE_BY_ID[uiId]} onBack={uiId === 'UI-27' ? undefined : () => navigate('UI-27')} />;
  if (uiId === 'UI-27') return <section className="standard-screen progress-screen">{header}<div className="screen-heading"><p className="eyebrow">PROGRESS</p><h1>学习进度</h1><p>本地演示数据，不代表真实 FSRS 排程。</p></div><div className="mastery-hero"><div><strong>128</strong><small>已掌握词</small></div><span>本周 +34</span></div><div className="metric-grid"><div><CheckCircledIcon /><strong>86%</strong><small>核心词义命中率</small></div><div><LapTimerIcon /><strong>5.2m</strong><small>平均每日用时</small></div><div><RocketIcon /><strong>7 天</strong><small>当前连续学习</small></div><div><BookmarkIcon /><strong>12</strong><small>待强化词</small></div></div><section className="cumulative-feedback-panel" aria-labelledby="cumulative-feedback-title"><div className="learning-feedback-heading"><span><BarChartIcon /></span><div><h2 id="cumulative-feedback-title">累计学习反馈</h2><p data-testid="cumulative-feedback-note">本地 Mock 累计示例，不代表实时数据。</p></div></div><div className="cumulative-summary"><div><small>今日共识记词汇</small><strong data-testid="cumulative-today-total">50</strong></div><div><small>当前轮次进度</small><strong data-testid="cumulative-round-progress">13%</strong></div></div><div className="feedback-cohort-grid"><FeedbackCohortCard kind="复习" metrics={{ learned: 236, forgotten: 10, forgottenRate: 4 }} testIdPrefix="cumulative-review" icon={<ReloadIcon />} /><FeedbackCohortCard kind="新学" metrics={{ learned: 40, forgotten: 0, forgottenRate: 0 }} testIdPrefix="cumulative-new" icon={<ReaderIcon />} /></div></section><button className="list-card compact-card" type="button" onClick={() => navigate('UI-28')}><span className="list-icon warm"><ExclamationTriangleIcon /></span><div><strong>易错词</strong><p>12 个词需要再次练习</p></div><ChevronRightIcon /></button></section>;
  if (uiId === 'UI-28') return <section className="standard-screen mistakes-screen">{header}<div className="screen-heading compact"><p className="eyebrow">REVIEW QUEUE</p><h1>易错词</h1><p>按最近本地作答结果排序。</p></div><div className="mistake-list">{CHALLENGE_WORDS.slice(0, 5).map((word, index) => <button type="button" key={word.id} onClick={() => navigate('UI-29')}><span className={index < 2 ? 'risk-high' : 'risk-mid'}>{index < 2 ? '高频错' : '待巩固'}</span><div><strong>{word.lemma}</strong><small>{word.definition}</small></div><span>{Math.max(2, 6 - index)} 次</span><ChevronRightIcon /></button>)}</div><PrimaryButton onClick={() => navigate('UI-08')}>开始 5 词强化</PrimaryButton></section>;
  return <section className="standard-screen word-progress-screen">{header}<div className="word-progress-title"><p className="eyebrow">WORD MASTERY</p><h1>range</h1><span>/reɪndʒ/ · noun</span></div><div className="mastery-dial"><strong>72%</strong><small>掌握度</small></div><div className="timeline"><div><span><CheckIcon /></span><div><strong>核心词义命中</strong><small>今天 09:24 · 置信度 0.97</small></div></div><div><span><InfoCircledIcon /></span><div><strong>相关概念，仍需补全</strong><small>昨天 18:42 · Partial</small></div></div><div><span><ClockIcon /></span><div><strong>首次加入词单</strong><small>7 月 28 日 · 核心 500</small></div></div></div><div className="next-review"><small>下次复习</small><strong>明天 08:00</strong><p>本时间为 Mock 计划，不是实时 FSRS 结果。</p></div></section>;
}

function SettingsScreens({ uiId, state, dispatch, navigate, openResetSheet, openExportSheet, startVoicePreview }: {
  uiId: UiId;
  state: DemoState;
  dispatch: Dispatch<DemoAction>;
  navigate: Navigate;
  openResetSheet: () => void;
  openExportSheet: () => void;
  startVoicePreview: () => void;
}) {
  const header = <AppHeader uiId={uiId} title={TITLE_BY_ID[uiId]} onBack={uiId === 'UI-30' ? undefined : () => navigate('UI-30')} />;
  if (uiId === 'UI-30') return <section className="standard-screen settings-screen">{header}<div className="profile-card"><span><PersonIcon /></span><div><strong>student01</strong><small>八年级上册 · 第 1 组</small></div><ChevronRightIcon /></div><div className="settings-list"><button type="button" onClick={() => navigate('UI-31')}><span><GearIcon /></span><div><strong>学习设置</strong><small>一个学习组最多 30 词</small></div><ChevronRightIcon /></button><button type="button" onClick={() => navigate('UI-32')}><span><MobileIcon /></span><div><strong>语音与设备能力</strong><small>{SPEECH_CAPABILITY_COPY.offline.label}</small></div><ChevronRightIcon /></button><button type="button" onClick={() => navigate('UI-33')}><span><IdCardIcon /></span><div><strong>账号与安全</strong><small>student01 · 本地会话</small></div><ChevronRightIcon /></button><button type="button" onClick={() => navigate('UI-34')}><span><LockClosedIcon /></span><div><strong>隐私与数据</strong><small>本地存储、导出与重置</small></div><ChevronRightIcon /></button></div><div className="settings-list"><button type="button" onClick={() => navigate('UI-35')}><span><ReloadIcon /></span><div><strong>离线与同步</strong><small>{state.pendingSync > 0 ? `${state.pendingSync} 个演示事件待处理` : '演示队列已清空'}</small></div>{state.pendingSync > 0 ? <span className="count-badge" data-testid="sync-count">{state.pendingSync}</span> : <CheckCircledIcon />}</button><button type="button" onClick={() => navigate('UI-36')}><span><DownloadIcon /></span><div><strong>安装到主屏幕</strong><small>iOS 与 Android PWA 说明</small></div><ChevronRightIcon /></button></div></section>;
  if (uiId === 'UI-31') return <section className="standard-screen form-screen">{header}<div className="screen-heading compact"><p className="eyebrow">LEARNING</p><h1>学习设置</h1><p>可调整项会立即写入本机 DEMO 状态。</p></div><div className="setting-block"><span>每日词量</span><div className="segmented" role="radiogroup" aria-label="学习设置每日词量">{DAILY_GOALS.map((goal) => <button role="radio" aria-checked={state.dailyGoal === goal} tabIndex={state.dailyGoal === goal ? 0 : -1} className={state.dailyGoal === goal ? 'is-selected' : ''} type="button" key={goal} onClick={() => dispatch({ type: 'SET_DAILY_GOAL', dailyGoal: goal })} onKeyDown={(event) => moveRadioSelection(event, DAILY_GOALS, (dailyGoal) => dispatch({ type: 'SET_DAILY_GOAL', dailyGoal }))}>{goal}</button>)}</div></div><div className="setting-row"><div><strong>每个学习组最多 30 词</strong><small>完成整组后生成 30 词学习报告</small></div><span className="locked-setting"><LockClosedIcon />固定</span></div><div className="setting-row"><div><strong>作答后图标与提示音</strong><small>正确、错误结果均即时反馈</small></div><span className="locked-setting"><LockClosedIcon />固定开启</span></div></section>;
  if (uiId === 'UI-32') return <section className="standard-screen form-screen">{header}<div className="screen-heading compact"><p className="eyebrow">DEVICE</p><h1>语音与设备能力</h1><p>以下结果为本地 Mock，不访问硬件权限。</p></div><div className="device-check-card"><MobileIcon /><div><strong>设备检查完成</strong><small>麦克风：未调用 · 网络：不需要</small></div><CheckCircledIcon /></div><div className="capability-list compact-capabilities" aria-label="设备语音模式"><div className="capability-static"><KeyboardIcon /><span><strong>{SPEECH_CAPABILITY_COPY.offline.label}</strong><small>{SPEECH_CAPABILITY_COPY.offline.description}</small></span><CheckCircledIcon /></div></div><button className="outline-button" type="button" onClick={startVoicePreview}><SpeakerLoudIcon />体验离线语音 Mock</button></section>;
  if (uiId === 'UI-33') return <section className="standard-screen form-screen">{header}<div className="screen-heading compact"><p className="eyebrow">ACCOUNT</p><h1>账号与安全</h1><p>演示账号不连接真实用户系统。</p></div><div className="account-card"><span><IdCardIcon /></span><div><small>当前演示账号</small><strong>student01</strong><p>密码由本地固定校验</p></div></div><div className="settings-list"><button type="button"><span><LockClosedIcon /></span><div><strong>登录设备</strong><small>当前浏览器 · 本机会话</small></div><span className="status-safe">正常</span></button><button type="button"><span><ClockIcon /></span><div><strong>最近登录</strong><small>今天 08:50 · Mock 记录</small></div><ChevronRightIcon /></button></div><button className="outline-button" type="button" onClick={() => { dispatch({ type: 'SIGN_OUT' }); navigate('UI-02'); }}>退出演示账号</button></section>;
  return <section className="standard-screen form-screen">{header}<div className="screen-heading compact"><p className="eyebrow">PRIVACY</p><h1>隐私与数据</h1><p>本 DEMO 仅使用浏览器本地状态，不上传个人数据。</p></div><div className="privacy-summary"><LockClosedIcon /><div><strong>本地优先</strong><p>账号、作答记录和设置均为演示数据。没有真实云同步、AI 或 STT 调用。</p></div></div><div className="settings-list"><button type="button" onClick={openExportSheet}><span><EyeOpenIcon /></span><div><strong>查看 JSON 预览</strong><small>生成可复制的本地演示数据</small></div><ChevronRightIcon /></button><button type="button" onClick={() => navigate('UI-35')}><span><ReloadIcon /></span><div><strong>查看待同步事件</strong><small>确定性 Mock 队列</small></div><ChevronRightIcon /></button></div><button className="danger-button" type="button" onClick={openResetSheet}><ResetIcon />重置 DEMO</button></section>;
}

function GlobalScreens({ uiId, state, dispatch, navigate, openInstallSheet, reviewDirect }: {
  uiId: UiId;
  state: DemoState;
  dispatch: Dispatch<DemoAction>;
  navigate: Navigate;
  openInstallSheet: () => void;
  reviewDirect: boolean;
}) {
  const [errorMode, setErrorMode] = useState<'empty' | '404' | 'error' | 'recovering' | 'recovered'>('error');
  useEffect(() => {
    if (errorMode !== 'recovering') return undefined;
    const timer = window.setTimeout(() => setErrorMode('recovered'), 520);
    return () => window.clearTimeout(timer);
  }, [errorMode]);
  const header = <AppHeader uiId={uiId} title={TITLE_BY_ID[uiId]} onBack={() => navigate('UI-30')} />;
  if (uiId === 'UI-35') {
    const pending = state.pendingSync;
    const done = pending === 0;
    return <section className="standard-screen sync-screen">{header}<div className="screen-heading compact"><p className="eyebrow">OFFLINE QUEUE · MOCK</p><h1>离线与同步中心</h1><p>队列只模拟状态变化，不连接真实云端。</p></div><div className={`sync-summary${done ? ' is-done' : ''}`}><span>{done ? <CheckCircledIcon /> : <ReloadIcon />}</span><div><strong>{done ? '演示队列已清空' : reviewDirect ? `评审样例 · ${pending} 个待同步` : `${pending} 个待同步`}</strong><small>{done ? '本地重试状态已完成' : reviewDirect ? '独立 fixture，不写入业务队列' : '等待恢复连接后手动重试'}</small></div></div>{!done ? <div className="sync-events"><div><PaperPlaneIcon /><span><strong>作答记录</strong><small>range · Correct</small></span><em>待同步</em></div><div><GearIcon /><span><strong>学习设置</strong><small>学习组 · {GROUP_WORD_COUNT} 词</small></span><em>待同步</em></div><div><BookmarkIcon /><span><strong>词单变更</strong><small>旅行必备词</small></span><em>待同步</em></div></div> : <div className="empty-inline"><CheckIcon /><strong>没有待处理事件</strong><p>这只是本地 Mock 成功状态。</p></div>}<PrimaryButton disabled={done} onClick={() => dispatch({ type: 'RETRY_SYNC' })}>重试全部同步</PrimaryButton><p className="mock-note"><InfoCircledIcon />不会发送网络请求，也不代表实时同步成功</p></section>;
  }
  if (uiId === 'UI-36') return <section className="standard-screen install-screen">{header}<div className="install-hero"><span><DownloadIcon /></span><p className="eyebrow">PWA GUIDE</p><h1>安装到主屏幕</h1><p>查看对应平台的标准操作。按钮不会触发真实安装。</p></div><div className="platform-guides"><div><strong><MobileIcon />iPhone / iPad</strong><ol><li>使用 Safari 打开页面</li><li>点击浏览器“分享”</li><li>选择“添加到主屏幕”</li></ol></div><div><strong><GlobeIcon />Android</strong><ol><li>使用 Chrome 打开页面</li><li>打开浏览器菜单</li><li>选择“安装应用”</li></ol></div></div><PrimaryButton onClick={openInstallSheet}><DownloadIcon />查看安装提示</PrimaryButton><p className="mock-note"><InfoCircledIcon />演示不检查 manifest，也不触发真实 PWA 安装</p></section>;
  const errorContent = errorMode === 'empty'
    ? { icon: <ReaderIcon />, title: '这里还没有学习记录', copy: '完成第一关后，进度会显示在这里。' }
    : errorMode === '404'
      ? { icon: <QuestionMarkCircledIcon />, title: '找不到这个页面', copy: '评审链接可能已失效，请返回今日任务。' }
      : errorMode === 'recovering'
        ? { icon: <UpdateIcon className="spin" />, title: '正在恢复', copy: '正在校验本地演示状态，不会访问网络。' }
        : errorMode === 'recovered'
          ? { icon: <CheckCircledIcon />, title: '恢复完成', copy: '本地演示状态已可继续使用。' }
          : { icon: <ExclamationTriangleIcon />, title: '本地数据暂时无法读取', copy: '演示状态可恢复。重试不会访问网络。' };
  return <section className="standard-screen error-screen">{header}<div className="error-tabs"><button className={errorMode === 'empty' ? 'is-active' : ''} type="button" onClick={() => setErrorMode('empty')}>空状态</button><button className={errorMode === '404' ? 'is-active' : ''} type="button" onClick={() => setErrorMode('404')}>404</button><button className={['error', 'recovering', 'recovered'].includes(errorMode) ? 'is-active' : ''} type="button" onClick={() => setErrorMode('error')}>可恢复错误</button></div><div className="error-state" role="status" aria-live="polite"><span>{errorContent.icon}</span><h1>{errorContent.title}</h1><p>{errorContent.copy}</p></div><div className="error-actions"><PrimaryButton onClick={() => navigate('UI-07')}><HomeIcon />返回今日</PrimaryButton><button className="outline-button" type="button" onClick={() => setErrorMode('empty')}><ReloadIcon />刷新</button>{errorMode === 'error' ? <button className="outline-button" type="button" onClick={() => setErrorMode('recovering')}><ResetIcon />重试</button> : null}</div></section>;
}

export default function Prototype() {
  const keyboard = useKeyboard();
  const { bottomInset, isKeyboardVisible } = useKeyboardInsets();
  const [initialCustom] = useState(() => loadCustomUiState());
  const [initialSnapshot] = useState(() => loadDemoStateSnapshot(createInitialState()));
  const [state, dispatch] = useReducer(demoReducer, initialSnapshot.state);
  const [runtimeLibrary, setRuntimeLibrary] = useState<VocabularyLibraryData | null>(
    () => initialSnapshot.state.selectedLibraryId === 'grade8-s1' ? GRADE8_LIBRARY_DATA : null,
  );
  const [runtimeSession, setRuntimeSession] = useState<LibrarySession | null>(
    () => initialSnapshot.state.selectedLibraryId === 'grade8-s1' ? REVIEW_SESSION : null,
  );
  const [reviewState, reviewDispatch] = useReducer(
    reviewReducer,
    undefined,
    () => createReviewState(),
  );
  const [initialReviewCustom] = useState(() => createReviewCustomFixture());
  const [currentUiId, setCurrentUiId] = useState<UiId>(() => getResumeScreen(initialSnapshot.state));
  const [reviewDirect, setReviewDirect] = useState(false);
  const [reviewOpen, setReviewOpen] = useState(() => new URLSearchParams(window.location.search).get('review') === '1');
  const [storageAvailable, setStorageAvailable] = useState(
    () => initialSnapshot.status !== 'reset' && initialCustom.available,
  );
  const [customListName, setCustomListName] = useState(initialCustom.state.customListName);
  const [customWords, setCustomWords] = useState<CustomWord[]>(initialCustom.state.customWords);
  const [ruleApproved, setRuleApproved] = useState(initialCustom.state.ruleApproved);
  const [reviewCustomListName, setReviewCustomListName] = useState(initialReviewCustom.customListName);
  const [reviewCustomWords, setReviewCustomWords] = useState<CustomWord[]>(initialReviewCustom.customWords);
  const [reviewRuleApproved, setReviewRuleApproved] = useState(initialReviewCustom.ruleApproved);
  const [ruleSheetOpen, setRuleSheetOpen] = useState(false);
  const [installSheetOpen, setInstallSheetOpen] = useState(false);
  const [resetSheetOpen, setResetSheetOpen] = useState(false);
  const [exportSheetOpen, setExportSheetOpen] = useState(false);
  const [copyStatus, setCopyStatus] = useState<'idle' | 'copied' | 'failed'>('idle');
  const [voicePreviewMode, setVoicePreviewMode] = useState(false);
  const [helpSheetOpen, setHelpSheetOpen] = useState(false);
  const screenFocusRef = useRef<HTMLElement | null>(null);

  const navigate: Navigate = useCallback((uiId) => {
    keyboard.hide();
    setReviewDirect(false);
    setCurrentUiId(uiId);
  }, [keyboard]);
  const inspect: Navigate = useCallback((uiId) => {
    keyboard.hide();
    setVoicePreviewMode(false);
    reviewDispatch({ type: 'LOAD_REVIEW_FIXTURE', uiId });
    setReviewDirect(true);
    setCurrentUiId(uiId);
  }, [keyboard]);
  const reviewNavigate: Navigate = useCallback((uiId) => {
    keyboard.hide();
    setReviewDirect(true);
    setCurrentUiId(uiId);
  }, [keyboard]);
  const activeNavigate = reviewDirect ? reviewNavigate : navigate;
  const activeState = reviewDirect ? reviewState : state;
  const activeDispatch: Dispatch<DemoAction> = useCallback((action: DemoAction) => {
    if (reviewDirect) reviewDispatch(action);
    else dispatch(action);
  }, [reviewDirect]);
  const activateLibrary = useCallback(async (libraryId: TabletLibraryId): Promise<string | null> => {
    const loaded = await loadVocabularyLibrary(libraryId);
    if (!loaded.ok) return loaded.error.message;
    const resolved = resolveLibrarySession(loaded.data);
    if (!resolved.ok) return resolved.error.message;
    setRuntimeLibrary(loaded.data);
    setRuntimeSession(resolved.data);
    activeDispatch({ type: 'SELECT_LIBRARY', libraryId, session: resolved.data });
    activeNavigate('UI-08');
    return null;
  }, [activeDispatch, activeNavigate]);
  const selectRuntimeSession = useCallback((nextSession: LibrarySession) => {
    setRuntimeSession(nextSession);
    activeDispatch({ type: 'SELECT_GROUP', libraryId: nextSession.library.id, session: nextSession });
  }, [activeDispatch]);
  const activeCustomListName = reviewDirect ? reviewCustomListName : customListName;
  const activeSetCustomListName = reviewDirect ? setReviewCustomListName : setCustomListName;
  const activeCustomWords = reviewDirect ? reviewCustomWords : customWords;
  const activeSetCustomWords = reviewDirect ? setReviewCustomWords : setCustomWords;
  const activeRuleApproved = reviewDirect ? reviewRuleApproved : ruleApproved;
  const activeSetRuleApproved = reviewDirect ? setReviewRuleApproved : setRuleApproved;
  const startVoicePreview = useCallback(() => {
    setVoicePreviewMode(true);
    if (reviewDirect) reviewNavigate('UI-10');
    else navigate('UI-10');
  }, [navigate, reviewDirect, reviewNavigate]);
  const finishVoicePreview = useCallback(() => setVoicePreviewMode(false), []);
  const openHelp = useCallback(() => setHelpSheetOpen(true), []);

  useEffect(() => {
    if (!saveDemoState(state)) setStorageAvailable(false);
  }, [state]);

  useEffect(() => {
    const libraryId = state.selectedLibraryId;
    if (!libraryId || (runtimeLibrary?.library.id === libraryId
      && runtimeSession?.group.id === state.selectedGroupId)) return undefined;
    let cancelled = false;
    void loadVocabularyLibrary(libraryId).then((loaded) => {
      if (cancelled || !loaded.ok) return;
      const selected = resolveLibrarySession(loaded.data, state.selectedUnitId, state.selectedGroupId);
      const fallback = selected.ok ? selected : resolveLibrarySession(loaded.data);
      if (cancelled || !fallback.ok) return;
      setRuntimeLibrary(loaded.data);
      setRuntimeSession(fallback.data);
      if (!selected.ok) dispatch({ type: 'SELECT_LIBRARY', libraryId, session: fallback.data });
    });
    return () => { cancelled = true; };
  }, [runtimeLibrary?.library.id, runtimeSession?.group.id, state.selectedGroupId, state.selectedLibraryId, state.selectedUnitId]);

  useEffect(() => {
    if (!saveCustomUiState({ customListName, customWords, ruleApproved, answerFeedbackEnabled: true })) {
      setStorageAvailable(false);
    }
  }, [customListName, customWords, ruleApproved]);

  useEffect(() => {
    const frame = window.requestAnimationFrame(() => {
      const screenElement = screenFocusRef.current;
      const scrollContainer = screenElement?.closest<HTMLElement>('.mobile-scroll');
      if (scrollContainer) scrollContainer.scrollTop = 0;
      screenElement?.focus({ preventScroll: true });
    });
    return () => window.cancelAnimationFrame(frame);
  }, [currentUiId]);

  const exportPayload = useMemo(() => JSON.stringify({
    schema: 'word-quest-demo-export-v1',
    localMock: true,
    learning: activeState,
    customVocabulary: {
      customListName: activeCustomListName,
      customWords: activeCustomWords,
      ruleApproved: activeRuleApproved,
    },
    preferences: { answerFeedbackEnabled: true },
  }, null, 2), [activeCustomListName, activeCustomWords, activeRuleApproved, activeState]);

  const screen = useMemo(() => SCREEN_CATALOG.find((item) => item.uiId === currentUiId), [currentUiId]);
  const mainGroup = screen?.group ?? 'auth';
  const showBottomPadding = NAV_IDS.has(currentUiId);
  const challengeTheme = CHALLENGE_IDS.has(currentUiId);
  const bottomNavActive: 'today' | 'vocabulary' | 'progress' | 'settings' = mainGroup === 'vocabulary'
    ? 'vocabulary'
    : mainGroup === 'progress'
      ? 'progress'
      : mainGroup === 'settings'
        ? 'settings'
        : 'today';

  let content: ReactNode;
  if (mainGroup === 'auth') content = <AuthScreens uiId={currentUiId} state={activeState} dispatch={activeDispatch} navigate={activeNavigate} reviewDirect={reviewDirect} activateLibrary={activateLibrary} />;
  else if (mainGroup === 'today') content = <TodayScreens uiId={currentUiId} state={activeState} dispatch={activeDispatch} navigate={activeNavigate} reviewDirect={reviewDirect} libraryData={runtimeLibrary} session={runtimeSession} selectSession={selectRuntimeSession} />;
  else if (mainGroup === 'learning') content = <ChallengeScreen key={reviewDirect ? currentUiId : voicePreviewMode ? 'voice-preview' : 'business'} uiId={currentUiId} state={activeState} dispatch={activeDispatch} navigate={activeNavigate} reviewNavigate={reviewNavigate} reviewDirect={reviewDirect} voicePreviewMode={voicePreviewMode} finishVoicePreview={finishVoicePreview} session={reviewDirect ? REVIEW_SESSION : runtimeSession} />;
  else if (mainGroup === 'vocabulary') content = <VocabularyScreens uiId={currentUiId} navigate={activeNavigate} customListName={activeCustomListName} setCustomListName={activeSetCustomListName} customWords={activeCustomWords} setCustomWords={activeSetCustomWords} ruleApproved={activeRuleApproved} setRuleApproved={activeSetRuleApproved} openRuleSheet={() => setRuleSheetOpen(true)} />;
  else if (mainGroup === 'progress') content = <ProgressScreens uiId={currentUiId} navigate={activeNavigate} />;
  else if (mainGroup === 'settings') content = <SettingsScreens uiId={currentUiId} state={activeState} dispatch={activeDispatch} navigate={activeNavigate} openResetSheet={() => setResetSheetOpen(true)} openExportSheet={() => { setCopyStatus('idle'); setExportSheetOpen(true); }} startVoicePreview={startVoicePreview} />;
  else content = <GlobalScreens uiId={currentUiId} state={activeState} dispatch={activeDispatch} navigate={activeNavigate} openInstallSheet={() => setInstallSheetOpen(true)} reviewDirect={reviewDirect} />;

  const resetDemo = () => {
    if (reviewDirect) {
      const fixture = createReviewCustomFixture();
      reviewDispatch({ type: 'LOAD_REVIEW_FIXTURE', uiId: 'UI-02' });
      setReviewCustomListName(fixture.customListName);
      setReviewCustomWords(fixture.customWords);
      setReviewRuleApproved(fixture.ruleApproved);
      setResetSheetOpen(false);
      reviewNavigate('UI-02');
      return;
    }
    const demoCleared = clearDemoState();
    const customCleared = clearCustomUiState();
    dispatch({ type: 'RESET' });
    setRuntimeLibrary(null);
    setRuntimeSession(null);
    setStorageAvailable(demoCleared && customCleared);
    setCustomListName(DEFAULT_CUSTOM_UI_STATE.customListName);
    setCustomWords(DEFAULT_CUSTOM_UI_STATE.customWords.map((word) => ({ ...word })));
    setRuleApproved(DEFAULT_CUSTOM_UI_STATE.ruleApproved);
    setResetSheetOpen(false);
    navigate('UI-02');
  };

  return (
    <ScreenHelpContext.Provider value={openHelp}>
    <TabletShell>
      <MobileScroll className={`app-screen word-quest-app${challengeTheme ? ' theme-deep' : ''}`}>
        <main ref={screenFocusRef} tabIndex={-1} data-testid="screen-focus" aria-label={`当前屏幕 ${currentUiId}`} className={`screen-content${showBottomPadding ? ' has-bottom-nav' : ''}`}>
          {!storageAvailable ? <div className="storage-warning" data-testid="storage-warning" role="status"><ExclamationTriangleIcon /><span>本地存储不可用或数据已损坏，已使用安全默认值；本次会话仍可继续，不是实时云同步。</span></div> : null}
          {content}
        </main>
      </MobileScroll>
      {showBottomPadding && !isKeyboardVisible ? <BottomNav active={bottomNavActive} navigate={activeNavigate} /> : null}
      {isKeyboardVisible ? <TabletKeyboardSurface height={bottomInset} onDismiss={keyboard.hide} /> : null}
      <ReviewNavigator currentUiId={currentUiId} open={reviewOpen} setOpen={setReviewOpen} inspect={inspect} />
      <TabletBottomSheet open={ruleSheetOpen} onOpenChange={setRuleSheetOpen} title="规则审核" description="确定性本地规则，不连接 AI。">
        <div className="sheet-review"><div><small>标准义</small><strong>勇敢的</strong></div><div><small>可接受表达</small><strong>有勇气的 | 无畏的</strong></div><div><small>冲突概念</small><strong>鲁莽的 | 害怕的</strong></div><button className="primary-button" type="button" onClick={() => { activeSetRuleApproved(true); setRuleSheetOpen(false); }}>批准规则</button></div>
      </TabletBottomSheet>
      <TabletBottomSheet open={installSheetOpen} onOpenChange={setInstallSheetOpen} title="安装提示" description="平台入口演示，不会触发真实 PWA 安装。">
        <div className="sheet-review install-sheet"><DownloadIcon /><h3>选择浏览器菜单中的安装入口</h3><p>iOS 使用“添加到主屏幕”；Android 使用“安装应用”。</p><button className="primary-button" type="button" onClick={() => setInstallSheetOpen(false)}>我知道了</button></div>
      </TabletBottomSheet>
      <TabletBottomSheet open={resetSheetOpen} onOpenChange={setResetSheetOpen} title="重置 DEMO" description="此操作会清除本机演示学习进度。">
        <div className="sheet-review reset-sheet"><ExclamationTriangleIcon /><h3>确认从账号登录重新开始？</h3><p>自定义词单、30 词学习组进度和设置会恢复为演示初始值。</p><div className="sheet-actions"><button type="button" onClick={() => setResetSheetOpen(false)}>取消</button><button className="danger-button" type="button" onClick={resetDemo}>确认重置</button></div></div>
      </TabletBottomSheet>
      <TabletBottomSheet open={exportSheetOpen} onOpenChange={setExportSheetOpen} title="本地演示数据预览" description="只读 JSON，不会上传或自动下载。">
        <div className="sheet-review export-sheet"><pre id="demo-json-preview">{exportPayload}</pre>{copyStatus === 'failed' ? <p role="alert">复制失败，请手动选择预览内容。</p> : null}<div className="sheet-actions"><button type="button" onClick={() => setExportSheetOpen(false)}>关闭预览</button><button className="primary-button" type="button" onClick={async () => {
          try {
            if (!navigator.clipboard?.writeText) throw new Error('Clipboard API unavailable');
            await navigator.clipboard.writeText(exportPayload);
            setCopyStatus('copied');
          } catch {
            const preview = document.getElementById('demo-json-preview');
            const selection = window.getSelection();
            if (!preview || !selection) {
              setCopyStatus('failed');
              return;
            }
            const range = document.createRange();
            range.selectNodeContents(preview);
            selection.removeAllRanges();
            selection.addRange(range);
            const copied = document.execCommand('copy');
            selection.removeAllRanges();
            setCopyStatus(copied ? 'copied' : 'failed');
          }
        }}>{copyStatus === 'copied' ? '已复制' : '复制 JSON'}</button></div></div>
      </TabletBottomSheet>
      <TabletBottomSheet open={helpSheetOpen} onOpenChange={setHelpSheetOpen} title="学习说明" description={`${currentUiId} · ${screen?.title ?? 'Word Quest'}`}>
        <div className="sheet-review help-sheet"><InfoCircledIcon /><h3>本页为本地交互 DEMO</h3><p>每个学习组最多 30 词，完成后生成整组学习报告。登录、离线语音、评分、同步和安装均为可复现的 Mock。</p><p>评审目录起点：UI-01 · 应用启动与会话恢复。不连接真实账号、语音、AI 或云同步服务。</p><button className="primary-button" type="button" onClick={() => setHelpSheetOpen(false)}>关闭学习说明</button></div>
      </TabletBottomSheet>
    </TabletShell>
    </ScreenHelpContext.Provider>
  );
}
