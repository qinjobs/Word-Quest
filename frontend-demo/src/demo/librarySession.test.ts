import { describe, expect, it } from 'vitest';

import { loadVocabularyLibrary } from './examVocabulary';
import { findDefaultGroup, progressKey, resolveLibrarySession } from './librarySession';
import { TABLET_LIBRARIES } from './tabletLibrary';

const IMPORTED_IDS = [
  'gaokao-order',
  'gaokao-core-688',
  'zhongkao-pos',
  'zhongkao-topic',
  'zhongkao-alpha',
] as const;

describe('runtime vocabulary library catalog', () => {
  it('keeps the original cards and adds five independent imported libraries', () => {
    expect(TABLET_LIBRARIES).toHaveLength(8);
    expect(TABLET_LIBRARIES.slice(3).map((library) => library.id)).toEqual(IMPORTED_IDS);
    expect(TABLET_LIBRARIES.slice(3).every((library) => !library.mockOnly)).toBe(true);
    expect(TABLET_LIBRARIES.slice(3).map((library) => library.totalWords)).toEqual([
      4200,
      688,
      1589,
      1615,
      1600,
    ]);
  });

  it.each(IMPORTED_IDS)('loads %s from a local JSON asset and resolves its default group', async (libraryId) => {
    const result = await loadVocabularyLibrary(libraryId);
    expect(result.ok).toBe(true);
    if (!result.ok) return;

    const defaultGroup = findDefaultGroup(result.data);
    expect(defaultGroup).toBeDefined();
    const session = resolveLibrarySession(result.data, defaultGroup?.unitId, defaultGroup?.id);
    expect(session.ok).toBe(true);
    if (!session.ok) return;
    expect(session.data.library.id).toBe(libraryId);
    expect(session.data.words).toHaveLength(defaultGroup?.wordIds.length ?? 0);
    expect(session.data.words.length).toBeLessThanOrEqual(30);
  });

  it('returns a typed error for an unknown library instead of undefined data', async () => {
    const result = await loadVocabularyLibrary('unknown-library' as never);
    expect(result).toEqual({
      ok: false,
      error: {
        code: 'LIBRARY_NOT_FOUND',
        message: '未找到词库：unknown-library',
      },
    });
  });

  it('rejects a group that belongs to another library', async () => {
    const highSchool = await loadVocabularyLibrary('gaokao-core-688');
    const middleSchool = await loadVocabularyLibrary('zhongkao-topic');
    expect(highSchool.ok && middleSchool.ok).toBe(true);
    if (!highSchool.ok || !middleSchool.ok) return;

    const foreignGroup = middleSchool.data.groups[0];
    const result = resolveLibrarySession(highSchool.data, foreignGroup?.unitId, foreignGroup?.id);
    expect(result.ok).toBe(false);
  });

  it('creates stable progress keys scoped by library and group', () => {
    expect(progressKey('gaokao-core-688', 'unit-1-group-1')).toBe('gaokao-core-688:unit-1-group-1');
    expect(progressKey('zhongkao-topic', 'unit-1-group-1')).not.toBe(
      progressKey('gaokao-core-688', 'unit-1-group-1'),
    );
  });
});
