export type UiId = `UI-${string}`;

export type Grade = 'correct' | 'partial' | 'wrong' | 'revealed';

export type WordState = 'unseen' | 'active' | Grade;

export interface ChallengeWord {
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
}

export interface VocabularyWord extends ChallengeWord {
  sourceOrder: number;
  sourceGroup: string;
}

export interface ScreenCatalogItem {
  uiId: UiId;
  title: string;
  group: 'auth' | 'today' | 'learning' | 'vocabulary' | 'progress' | 'settings' | 'global';
  stateKey: string;
}

export interface ScoreResult {
  grade: Grade;
  confidence: number;
  matched: string[];
  missing: string[];
  feedback: string;
}

export type ImportedLibraryId =
  | 'gaokao-order'
  | 'gaokao-core-688'
  | 'zhongkao-pos'
  | 'zhongkao-topic'
  | 'zhongkao-alpha';

export type TabletLibraryId =
  | 'grade8-s1'
  | 'core-seed-500'
  | 'school-extension'
  | ImportedLibraryId;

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

export interface VocabularyUnit {
  id: string;
  title: string;
  order: number;
  groupIds: string[];
}

export interface VocabularyImportReport {
  sourceFile: string;
  sha256: string;
  inputLineCount: number;
  sourceEntryCount: number;
  importedCount: number;
  duplicateCount: number;
  rejectCount: number;
  groupCount: number;
  classificationCount: number;
}

export interface VocabularyLibraryData {
  schemaVersion: 1;
  library: TabletLibraryCard;
  units: VocabularyUnit[];
  groups: StudyGroup[];
  words: VocabularyWord[];
  importReport: VocabularyImportReport & Record<string, unknown>;
}

export interface LibrarySession {
  library: TabletLibraryCard;
  unit: VocabularyUnit;
  group: StudyGroup;
  words: ChallengeWord[];
}

export interface VocabularyError {
  code: 'LIBRARY_NOT_FOUND' | 'INVALID_LIBRARY_DATA' | 'GROUP_NOT_FOUND';
  message: string;
}

export type VocabularyResult<T> =
  | { ok: true; data: T }
  | { ok: false; error: VocabularyError };
