import type {
  LibrarySession,
  StudyGroup,
  TabletLibraryId,
  VocabularyLibraryData,
  VocabularyResult,
} from './types';

export const progressKey = (libraryId: TabletLibraryId, groupId: string): string => (
  `${libraryId}:${groupId}`
);

export function findDefaultGroup(library: VocabularyLibraryData): StudyGroup | undefined {
  const unit = [...library.units].sort((left, right) => left.order - right.order)[0];
  if (!unit) return undefined;
  return unit.groupIds
    .map((groupId) => library.groups.find((group) => group.id === groupId))
    .filter((group): group is StudyGroup => Boolean(group))
    .sort((left, right) => left.order - right.order)[0];
}

export function resolveLibrarySession(
  library: VocabularyLibraryData,
  unitId?: string | null,
  groupId?: string | null,
): VocabularyResult<LibrarySession> {
  const group = groupId
    ? library.groups.find((candidate) => candidate.id === groupId && candidate.unitId === unitId)
    : findDefaultGroup(library);
  const unit = group
    ? library.units.find((candidate) => candidate.id === group.unitId && candidate.groupIds.includes(group.id))
    : undefined;
  if (!group || !unit) {
    return {
      ok: false,
      error: { code: 'GROUP_NOT_FOUND', message: `未找到词库学习组：${groupId ?? 'default'}` },
    };
  }

  const wordsById = new Map(library.words.map((word) => [word.id, word]));
  const words = group.wordIds.map((wordId) => wordsById.get(wordId));
  if (words.some((word) => !word) || words.length === 0 || words.length > 30) {
    return {
      ok: false,
      error: { code: 'INVALID_LIBRARY_DATA', message: `词库学习组数据无效：${group.id}` },
    };
  }

  return {
    ok: true,
    data: {
      library: library.library,
      unit,
      group,
      words: words.filter((word): word is NonNullable<typeof word> => Boolean(word)),
    },
  };
}
