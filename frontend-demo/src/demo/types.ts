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
