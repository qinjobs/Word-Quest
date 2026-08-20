import manifest from './data/exam-vocabulary/manifest.json';
import type {
  ChallengeWord,
  ImportedLibraryId,
  StudyGroup,
  TabletLibraryCard,
  VocabularyLibraryData,
} from './types';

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

export function acceptedAnswers(definition: string): string[] {
  return Array.from(
    new Set([definition, ...definition.split(/[；，、]/u)].map((value) => value.trim()).filter(Boolean)),
  );
}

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
  if (!Number.isInteger(size) || size <= 0) {
    throw new RangeError('Group size must be a positive integer.');
  }

  const groups: string[][] = [];
  for (let index = 0; index < wordIds.length; index += size) {
    groups.push(wordIds.slice(index, index + size));
  }
  return groups;
}

export const GRADE8_UNIT1_GROUP1: StudyGroup = {
  id: 'grade8-s1-unit1-group1',
  unitId: 'grade8-s1-unit1',
  unitTitle: '八年级上册 · 第1单元',
  order: 1,
  wordIds: TABLET_GROUP_WORDS.map((word) => word.id),
};

export const GRADE8_LIBRARY_DATA: VocabularyLibraryData = {
  schemaVersion: 1,
  library: {
    id: 'grade8-s1',
    name: '八年级上册英语单词',
    sourceLabel: '当前教材',
    totalWords: 266,
    unitCount: 9,
    mockOnly: false,
  },
  units: [{
    id: GRADE8_UNIT1_GROUP1.unitId,
    title: GRADE8_UNIT1_GROUP1.unitTitle,
    order: 1,
    groupIds: [GRADE8_UNIT1_GROUP1.id],
  }],
  groups: [GRADE8_UNIT1_GROUP1],
  words: TABLET_GROUP_WORDS.map((word, index) => ({
    ...word,
    sourceOrder: index + 1,
    sourceGroup: GRADE8_UNIT1_GROUP1.unitTitle,
  })),
  importReport: {
    sourceFile: '八年级上册英语单词背诵表_整理版.xlsx',
    sha256: '',
    inputLineCount: 30,
    sourceEntryCount: 30,
    importedCount: 30,
    duplicateCount: 0,
    rejectCount: 0,
    groupCount: 1,
    classificationCount: 1,
  },
};

const importedCards = manifest.libraries.map((library): TabletLibraryCard => ({
  id: library.id as ImportedLibraryId,
  name: library.name,
  sourceLabel: library.sourceLabel,
  totalWords: library.importedCount,
  unitCount: library.classificationCount,
  mockOnly: false,
}));

export const TABLET_LIBRARIES: TabletLibraryCard[] = [
  GRADE8_LIBRARY_DATA.library,
  {
    id: 'core-seed-500',
    name: '中小学核心种子词汇',
    sourceLabel: '自有释义',
    totalWords: 500,
    unitCount: 17,
    mockOnly: true,
  },
  {
    id: 'school-extension',
    name: '校本拓展英语词汇',
    sourceLabel: '管理员导入',
    totalWords: 30,
    unitCount: 1,
    mockOnly: true,
  },
  ...importedCards,
];
