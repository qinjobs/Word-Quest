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
