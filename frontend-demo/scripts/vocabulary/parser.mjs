const HAN_PATTERN = /\p{Script=Han}/u;
const LATIN_PATTERN = /[A-Za-z]/u;
const URL_PATTERN = /(?:https?:\/\/|www\.)/iu;
const POS_PATTERN = /^(?:art|adj|adv|ad|prep|pron|conj|num|interj|int|modal|aux|vt|vi|v|n|a|pl|phr)\.?/iu;

const DEFAULT_GROUPS = Object.freeze({
  'gaokao-order': '全部词汇',
  'gaokao-core-688': '核心高频 688 词',
  'zhongkao-pos': '未分类',
  'zhongkao-topic': '未分类',
  'zhongkao-alpha': '未分类',
});

const compact = (value) => value
  .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uE000-\uF8FF]/gu, '')
  .replace(/\s+/gu, ' ')
  .trim();

const normalizeDefinition = (value) => compact(value)
  .replace(/\s*([；，、,。])\s*/gu, '$1')
  .replace(/[；，、,]+$/gu, '');

const normalizeLemmaKey = (value) => compact(value).toLocaleLowerCase('en-US');

const acceptedAnswers = (definition) => Array.from(new Set(
  [definition, ...definition.split(/[；，、,]/u)]
    .map(normalizeDefinition)
    .filter(Boolean),
));

function splitPartAndDefinition(value) {
  const normalized = compact(value);
  const hanIndex = normalized.search(HAN_PATTERN);
  if (hanIndex <= 0) {
    return { partOfSpeech: '', definition: normalizeDefinition(normalized) };
  }

  const prefix = normalized.slice(0, hanIndex).trim();
  if (prefix.length <= 80 && POS_PATTERN.test(prefix)) {
    return {
      partOfSpeech: prefix.replace(/[；;,]+$/u, '').trim(),
      definition: normalizeDefinition(normalized.slice(hanIndex)),
    };
  }

  return { partOfSpeech: '', definition: normalizeDefinition(normalized) };
}

const mergeUnique = (left, right, separator = '；') => {
  const a = compact(left);
  const b = compact(right);
  if (!a) return b;
  if (!b || a.includes(b)) return a;
  return `${a}${separator}${b}`;
};

function parseOrderedLine(line) {
  const match = line.match(/^\s*\d+\.\s*\t?\s*([^\t]+?)\s*\t\s*([^\t]*?)\s*\t\s*(.+)$/u);
  if (!match) return null;
  const parsed = splitPartAndDefinition(match[3]);
  return {
    lemma: compact(match[1]),
    ipa: compact(match[2]),
    ...parsed,
  };
}

function parseCoreLine(line) {
  const match = line.match(/^\s*\d+\s*\t\s*([^\t]+?)\s*\t\s*([^\t]+?)\s*\t\s*(.+)$/u);
  if (!match) return null;
  const parsed = splitPartAndDefinition(match[3]);
  return {
    lemma: compact(match[1]),
    ipa: compact(match[2]),
    ...parsed,
  };
}

function parsePosLine(line) {
  const match = line.match(/^\s*\d+\.\s*(.+?)(?:\t+|\s{4,})(.+)$/u);
  if (!match) return null;
  return {
    lemma: compact(match[1]),
    ipa: '',
    partOfSpeech: '',
    definition: normalizeDefinition(match[2]),
  };
}

function parseTopicLine(line) {
  const cells = line.split(/\t+/u).map(compact).filter(Boolean);
  if (cells.length < 2 || !LATIN_PATTERN.test(cells[0])) return null;
  return {
    lemma: cells[0],
    ipa: '',
    partOfSpeech: '',
    definition: normalizeDefinition(cells.slice(1).join('；')),
  };
}

function parseAlphaLine(line) {
  const match = line.match(/^\s*\d+\s*\t\s*(.*)$/u);
  if (!match) return null;

  const cells = match[1].split(/\t+/u).map(compact);
  const head = cells.shift() ?? '';
  const headMatch = head.match(/^(.+?)\s*\/\s*(.+?)\s*\/$/u);
  if (!headMatch) {
    return { lemma: compact(head), ipa: '', partOfSpeech: '', definition: cells.join('；') };
  }

  const remainder = cells.filter(Boolean);
  const definitionIndex = remainder.findIndex((cell) => HAN_PATTERN.test(cell));
  const posCells = definitionIndex < 0 ? remainder : remainder.slice(0, definitionIndex);
  const definitionCells = definitionIndex < 0 ? [] : remainder.slice(definitionIndex);
  return {
    lemma: compact(headMatch[1]),
    ipa: compact(headMatch[2]),
    partOfSpeech: compact(posCells.join(' / ')),
    definition: normalizeDefinition(definitionCells.join('；')),
  };
}

const isPosHeading = (line) => /^[一二三四五六七八九十]+[．.、]\s*\p{Script=Han}/u.test(line);
const isTopicHeading = (line) => (
  /^(?:[一二三四五六七八九十]+[、．.]|\d+[、．.]|[①②③④⑤⑥⑦⑧⑨⑩])\s*\p{Script=Han}/u.test(line)
);

function parseLine(libraryId, line) {
  switch (libraryId) {
    case 'gaokao-order': return parseOrderedLine(line);
    case 'gaokao-core-688': return parseCoreLine(line);
    case 'zhongkao-pos': return parsePosLine(line);
    case 'zhongkao-topic': return parseTopicLine(line);
    case 'zhongkao-alpha': return parseAlphaLine(line);
    default: throw new TypeError(`Unsupported vocabulary library: ${libraryId}`);
  }
}

function validCandidate(candidate) {
  if (!candidate || !LATIN_PATTERN.test(candidate.lemma)) return '缺少英文词头';
  if (URL_PATTERN.test(candidate.lemma)) return '词头包含 URL';
  if (!HAN_PATTERN.test(candidate.definition)) return '缺少中文释义';
  return '';
}

function makeRecord(libraryId, candidate, sourceOrder, sourceGroup) {
  const definition = normalizeDefinition(candidate.definition);
  return {
    id: `${libraryId}-${String(sourceOrder).padStart(5, '0')}`,
    lemma: compact(candidate.lemma),
    ipa: compact(candidate.ipa),
    partOfSpeech: compact(candidate.partOfSpeech),
    definition,
    accepted: acceptedAnswers(definition),
    partial: [],
    conflicts: [],
    exampleEn: '',
    exampleZh: '',
    sourceOrder,
    sourceGroup,
  };
}

export function parseVocabularyText({ libraryId, sourceName, sourceText }) {
  if (typeof sourceText !== 'string') throw new TypeError(`${sourceName}: sourceText must be a string`);
  if (!(libraryId in DEFAULT_GROUPS)) throw new TypeError(`Unsupported vocabulary library: ${libraryId}`);

  const records = [];
  const duplicates = [];
  const rejected = [];
  const byLemma = new Map();
  let currentGroup = DEFAULT_GROUPS[libraryId];
  let current = null;
  let sourceOrder = 0;

  const flush = () => {
    if (!current) return;
    sourceOrder += 1;
    const reason = validCandidate(current);
    if (reason) {
      rejected.push({ lineNumber: current.lineNumber, raw: current.raw, reason });
      current = null;
      return;
    }

    const group = libraryId === 'zhongkao-alpha'
      ? `字母 ${current.lemma.match(/[A-Za-z]/u)?.[0]?.toUpperCase() ?? '#'}`
      : current.sourceGroup;
    const record = makeRecord(libraryId, current, sourceOrder, group);
    const key = normalizeLemmaKey(record.lemma);
    const previous = byLemma.get(key);
    if (previous) {
      const previousDefinition = previous.definition;
      previous.ipa ||= record.ipa;
      previous.partOfSpeech = mergeUnique(previous.partOfSpeech, record.partOfSpeech, ' / ');
      previous.definition = mergeUnique(previous.definition, record.definition);
      previous.accepted = acceptedAnswers(previous.definition);
      duplicates.push({
        lemma: record.lemma,
        keptId: previous.id,
        lineNumber: current.lineNumber,
        mergedDefinition: previous.definition !== previousDefinition,
      });
    } else {
      records.push(record);
      byLemma.set(key, record);
    }
    current = null;
  };

  const lines = sourceText.replace(/^\uFEFF/u, '').split(/\r?\n/u);
  for (const [index, rawLine] of lines.entries()) {
    const lineNumber = index + 1;
    const line = rawLine.replace(/[\uE000-\uF8FF]/gu, '').trimEnd();
    const trimmed = line.trim();
    if (!trimmed) continue;

    if (libraryId === 'zhongkao-pos' && isPosHeading(trimmed)) {
      flush();
      currentGroup = compact(trimmed);
      continue;
    }
    if (libraryId === 'zhongkao-topic' && isTopicHeading(trimmed)) {
      flush();
      currentGroup = compact(trimmed);
      continue;
    }

    const parsed = parseLine(libraryId, line);
    if (parsed) {
      flush();
      current = {
        ...parsed,
        lineNumber,
        raw: trimmed,
        sourceGroup: currentGroup,
      };
      continue;
    }

    if (current && HAN_PATTERN.test(trimmed)) {
      const continuation = splitPartAndDefinition(trimmed);
      current.partOfSpeech = mergeUnique(current.partOfSpeech, continuation.partOfSpeech, ' / ');
      current.definition = mergeUnique(current.definition, continuation.definition);
      current.raw = `${current.raw}\n${trimmed}`;
      continue;
    }
    if (current && POS_PATTERN.test(trimmed)) {
      current.partOfSpeech = mergeUnique(current.partOfSpeech, trimmed, ' / ');
      current.raw = `${current.raw}\n${trimmed}`;
      continue;
    }

    const looksLikeBrokenEntry = /^\s*\d+[.\t ]/u.test(line) || URL_PATTERN.test(line);
    const isHeadingOrFooter = HAN_PATTERN.test(trimmed) && !LATIN_PATTERN.test(trimmed);
    if (looksLikeBrokenEntry || isHeadingOrFooter) {
      rejected.push({ lineNumber, raw: trimmed, reason: '非词汇正文或格式无法识别' });
    }
  }
  flush();

  return {
    records,
    duplicates,
    rejected,
    sourceGroups: Array.from(new Set(records.map((record) => record.sourceGroup))),
    inputLineCount: lines.length,
  };
}
