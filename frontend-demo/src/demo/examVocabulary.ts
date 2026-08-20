import { GRADE8_LIBRARY_DATA, TABLET_LIBRARIES } from './tabletLibrary';
import type {
  ImportedLibraryId,
  TabletLibraryId,
  VocabularyLibraryData,
  VocabularyResult,
} from './types';

type JsonModule = { default: unknown };

const importedLoaders: Record<ImportedLibraryId, () => Promise<JsonModule>> = {
  'gaokao-order': () => import('./data/exam-vocabulary/gaokao-order.json'),
  'gaokao-core-688': () => import('./data/exam-vocabulary/gaokao-core-688.json'),
  'zhongkao-pos': () => import('./data/exam-vocabulary/zhongkao-pos.json'),
  'zhongkao-topic': () => import('./data/exam-vocabulary/zhongkao-topic.json'),
  'zhongkao-alpha': () => import('./data/exam-vocabulary/zhongkao-alpha.json'),
};

const importedIds = new Set<TabletLibraryId>(Object.keys(importedLoaders) as ImportedLibraryId[]);

const isLibraryData = (value: unknown, expectedId: TabletLibraryId): value is VocabularyLibraryData => {
  if (!value || typeof value !== 'object') return false;
  const data = value as Partial<VocabularyLibraryData>;
  return data.schemaVersion === 1
    && data.library?.id === expectedId
    && Array.isArray(data.units)
    && data.units.length > 0
    && Array.isArray(data.groups)
    && data.groups.length > 0
    && Array.isArray(data.words)
    && data.words.length > 0;
};

const staticFixtureFor = (libraryId: TabletLibraryId): VocabularyLibraryData => {
  const card = TABLET_LIBRARIES.find((library) => library.id === libraryId) ?? GRADE8_LIBRARY_DATA.library;
  return { ...GRADE8_LIBRARY_DATA, library: card };
};

export async function loadVocabularyLibrary(
  libraryId: TabletLibraryId,
): Promise<VocabularyResult<VocabularyLibraryData>> {
  if (libraryId === 'grade8-s1' || libraryId === 'core-seed-500' || libraryId === 'school-extension') {
    return { ok: true, data: staticFixtureFor(libraryId) };
  }
  if (!importedIds.has(libraryId)) {
    return {
      ok: false,
      error: { code: 'LIBRARY_NOT_FOUND', message: `未找到词库：${libraryId}` },
    };
  }

  try {
    const module = await importedLoaders[libraryId as ImportedLibraryId]();
    if (!isLibraryData(module.default, libraryId)) {
      return {
        ok: false,
        error: { code: 'INVALID_LIBRARY_DATA', message: `词库数据校验失败：${libraryId}` },
      };
    }
    return { ok: true, data: module.default };
  } catch {
    return {
      ok: false,
      error: { code: 'INVALID_LIBRARY_DATA', message: `词库加载失败：${libraryId}` },
    };
  }
}
