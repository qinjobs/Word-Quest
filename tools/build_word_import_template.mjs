/**
 * Reproduce from the repository root:
 *
 *   cd '/Users/jobs/Documents/CODEX/英文单词'
 *   artifact_run_dir="$(mktemp -d /tmp/wordquest-artifact.XXXXXX)"
 *   ln -s /Users/jobs/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules "$artifact_run_dir/node_modules"
 *   ln -s "$PWD/tools/build_word_import_template.mjs" "$artifact_run_dir/build_word_import_template.mjs"
 *   /Users/jobs/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/bin/node --preserve-symlinks-main "$artifact_run_dir/build_word_import_template.mjs"
 *
 * The workbook content and rendered previews are idempotent. Threaded comments
 * carry generated timestamps, so the XLSX archive byte size may differ per run.
 */
import fs from "node:fs/promises";
import path from "node:path";
import {
  FileBlob,
  SpreadsheetFile,
  Workbook,
} from "@oai/artifact-tool";

const ROOT_DIR = process.cwd();
const OUTPUT_PARENT_DIR = path.join(ROOT_DIR, "outputs");
const OUTPUT_DIR_NAME = "019fb75e-ac97-7103-846a-05fad65734cb";
const FINAL_OUTPUT_DIR = path.join(OUTPUT_PARENT_DIR, OUTPUT_DIR_NAME);
const WORKBOOK_FILE_NAME = "Word-Quest-词库导入模板.xlsx";
const FINAL_OUTPUT_PATH = path.join(FINAL_OUTPUT_DIR, WORKBOOK_FILE_NAME);

const UNREVIEWED_MEANINGS_FORMULA =
  '=COUNTIF(\'meanings\'!A2:A2001,"<>")-COUNTIFS(\'meanings\'!A2:A2001,"<>",\'meanings\'!H2:H2001,"approved")';
const DUPLICATE_SORT_ORDER_FORMULA =
  '=AND($A2<>"",$G2<>"",COUNTIFS($A$2:$A$1001,$A2,$G$2:$G$1001,$G2)>1)';

const COLORS = {
  deepGreen: "#123F33",
  mediumGreen: "#2F7D64",
  lightGreen: "#E7F3EE",
  paleGreen: "#F3F8F6",
  white: "#FFFFFF",
  text: "#1F2937",
  muted: "#5F6B66",
  border: "#C9D7D1",
  warningFill: "#FFF3CD",
  warningText: "#8A5A00",
  errorFill: "#FDE8E7",
  errorText: "#A92D28",
};

const WORD_HEADERS = [
  "word_id",
  "lemma",
  "ipa",
  "part_of_speech",
  "example_en",
  "example_zh",
  "source_note",
];

const MEANING_HEADERS = [
  "word_id",
  "sense_key",
  "definition_zh",
  "acceptable_synonyms",
  "required_concepts",
  "conflict_concepts",
  "rubric_version",
  "review_status",
];

const LIST_ITEM_HEADERS = [
  "list_key",
  "word_id",
  "sense_key",
  "grade_min",
  "grade_max",
  "difficulty",
  "sort_order",
];

const WORD_ROWS = [
  [
    "w0001",
    "range",
    "/reɪndʒ/",
    "noun",
    "The course covers a wide range of topics.",
    "这门课程涵盖广泛的主题。",
    "中小学核心种子词汇；自有释义与原创例句",
  ],
  [
    "w0002",
    "prejudice",
    "/ˈpredʒədɪs/",
    "noun",
    "We should treat people without prejudice.",
    "我们应该不带偏见地对待他人。",
    "中小学核心种子词汇；自有释义与原创例句",
  ],
  [
    "w0003",
    "forecast",
    "/ˈfɔːrkæst/",
    "noun",
    "The forecast says it will rain tomorrow.",
    "天气预报说明天会下雨。",
    "中小学核心种子词汇；自有释义与原创例句",
  ],
  [
    "w0004",
    "welfare",
    "/ˈwelfer/",
    "noun",
    "The program improves child welfare.",
    "这个项目改善儿童福利。",
    "中小学核心种子词汇；自有释义与原创例句",
  ],
  [
    "w0005",
    "garlic",
    "/ˈɡɑːrlɪk/",
    "noun",
    "Add garlic to the soup.",
    "在汤里加些大蒜。",
    "中小学核心种子词汇；自有释义与原创例句",
  ],
];

const MEANING_ROWS = [
  ["w0001", "range#general", "范围；一系列", "范围|一系列|幅度", "范围|系列", "偏见|福利|大蒜", 1, "approved"],
  ["w0002", "prejudice#general", "偏见；成见", "偏见|成见|先入为主的看法", "偏见|成见", "福利", 1, "approved"],
  ["w0003", "forecast#general", "预报；预测", "预报|预测|天气报告", "预报|预测", "保护", 1, "approved"],
  ["w0004", "welfare#general", "福利；幸福", "福利|幸福|公共利益", "福利|幸福", "旅程", 1, "approved"],
  ["w0005", "garlic#general", "大蒜", "大蒜|调味料", "大蒜", "洋葱", 1, "approved"],
];

const LIST_ITEM_ROWS = [
  ["core-500-v1", "w0001", "range#general", 7, 12, 2, 1],
  ["core-500-v1", "w0002", "prejudice#general", 7, 12, 4, 2],
  ["core-500-v1", "w0003", "forecast#general", 7, 12, 3, 3],
  ["core-500-v1", "w0004", "welfare#general", 7, 12, 3, 4],
  ["core-500-v1", "w0005", "garlic#general", 7, 12, 2, 5],
];

const FIELD_ROWS = [
  ["words", "word_id", "是", "文本", "稳定唯一 ID", "不可重复", "w0001", "导入后不建议修改"],
  ["words", "lemma", "是", "文本", "英文小写", "使用词典原形", "range", "不填变形"],
  ["words", "ipa", "否", "文本", "IPA 音标", "建议保留 / /", "/reɪndʒ/", "可留空"],
  ["words", "part_of_speech", "是", "枚举", "使用下拉选项", "noun/verb/adjective 等", "noun", "不填 n. 等缩写"],
  ["words", "example_en", "是", "文本", "原创英文例句", "完整句子", "The course covers...", "避免复制商业内容"],
  ["words", "example_zh", "是", "文本", "自有中文翻译", "与例句对应", "这门课程涵盖…", "语义自然"],
  ["words", "source_note", "是", "文本", "选词来源说明", "不复制商业释义", "中小学核心词汇", "便于审计"],
  ["meanings", "word_id", "是", "文本", "关联 words", "必须存在", "w0001", "可多义项"],
  ["meanings", "sense_key", "是", "文本", "lemma#sense", "全表唯一", "range#general", "保持稳定"],
  ["meanings", "definition_zh", "是", "文本", "标准中文义", "本轮评分基准", "范围；一系列", "使用自有释义"],
  ["meanings", "acceptable_synonyms", "否", "文本", "| 分隔", "可接受表达", "范围|一系列|幅度", "使用半角竖线"],
  ["meanings", "required_concepts", "是", "文本", "| 分隔", "必须命中概念", "范围|系列", "使用半角竖线"],
  ["meanings", "conflict_concepts", "否", "文本", "| 分隔", "冲突或其他义项", "偏见|福利|大蒜", "使用半角竖线"],
  ["meanings", "rubric_version", "是", "正整数", "1–999", "从 1 开始", "1", "修改规则后递增"],
  ["meanings", "review_status", "是", "枚举", "使用下拉选项", "正式导入必须 approved", "approved", "未审核会标黄"],
  ["list_items", "list_key", "是", "文本", "词单稳定 ID", "核心包固定值", "core-500-v1", "不要自动转数字"],
  ["list_items", "word_id", "是", "文本", "关联 words", "必须存在", "w0001", "与词表一致"],
  ["list_items", "sense_key", "是", "文本", "关联 meanings", "必须存在", "range#general", "与释义表一致"],
  ["list_items", "grade_min", "是", "正整数", "1–12", "最低年级", "7", "使用数字"],
  ["list_items", "grade_max", "是", "正整数", "1–12", "不小于 grade_min", "12", "使用数字"],
  ["list_items", "difficulty", "是", "正整数", "1–5", "数值越高越难", "2", "使用数字"],
  ["list_items", "sort_order", "是", "正整数", "1–1000", "词单内唯一", "1", "核心包应为 1–500"],
];

function assert(condition, message) {
  if (!condition) {
    throw new Error(`Workbook verification failed: ${message}`);
  }
}

async function pathExists(targetPath) {
  try {
    await fs.access(targetPath);
    return true;
  } catch (error) {
    if (error?.code === "ENOENT") return false;
    throw error;
  }
}

function verifyUnreviewedFormulaScenarios() {
  const scenarios = [
    { name: "approved", status: "approved", expected: 0 },
    { name: "blank", status: null, expected: 1 },
    { name: "draft", status: "draft", expected: 1 },
  ];

  for (const scenario of scenarios) {
    const workbook = Workbook.create();
    const meanings = workbook.worksheets.add("meanings");
    const verification = workbook.worksheets.add("verification");
    meanings.getRange("A1:H2").values = [
      MEANING_HEADERS,
      ["w-test", "test#general", "测试", null, "测试", null, 1, scenario.status],
    ];
    verification.getRange("A1").formulas = [[UNREVIEWED_MEANINGS_FORMULA]];
    const result = verification.getRange("A1").values[0][0];
    assert(result === scenario.expected, `B7 ${scenario.name} scenario expected ${scenario.expected}, got ${result}`);
  }
}

function verifyGroupedSortOrderFormula() {
  const workbook = Workbook.create();
  const sheet = workbook.worksheets.add("list_items");
  sheet.getRange("A1:H4").values = [
    [...LIST_ITEM_HEADERS, "is_duplicate_in_list"],
    ["list-alpha", "w0001", "range#general", 7, 12, 2, 1, null],
    ["list-alpha", "w0002", "prejudice#general", 7, 12, 4, 1, null],
    ["list-beta", "w0003", "forecast#general", 7, 12, 3, 1, null],
  ];
  sheet.getRange("H2").formulas = [[DUPLICATE_SORT_ORDER_FORMULA]];
  sheet.getRange("H2:H4").fillDown();
  const results = sheet.getRange("H2:H4").values.map((row) => row[0]);
  assert(
    JSON.stringify(results) === JSON.stringify([true, true, false]),
    `grouped sort_order duplicate results expected [true,true,false], got ${JSON.stringify(results)}`,
  );
}

function addSectionTitle(sheet, rangeAddress, title) {
  const range = sheet.getRange(rangeAddress);
  range.merge();
  range.values = [[title]];
  range.format = {
    fill: COLORS.mediumGreen,
    font: { bold: true, color: COLORS.white, size: 11 },
    verticalAlignment: "center",
    horizontalAlignment: "left",
  };
  range.format.rowHeight = 24;
}

function styleDataSheet(sheet, headerRange, inputRange, columnWidths) {
  sheet.showGridLines = false;
  sheet.freezePanes.freezeRows(1);

  headerRange.format = {
    fill: COLORS.mediumGreen,
    font: { bold: true, color: COLORS.white, size: 10 },
    horizontalAlignment: "center",
    verticalAlignment: "center",
    wrapText: true,
    borders: { preset: "outside", style: "medium", color: COLORS.deepGreen },
  };
  headerRange.format.rowHeight = 34;

  inputRange.format = {
    fill: COLORS.white,
    font: { color: COLORS.text, size: 10 },
    verticalAlignment: "top",
    wrapText: true,
    borders: {
      insideHorizontal: { style: "thin", color: COLORS.border },
      bottom: { style: "thin", color: COLORS.border },
    },
  };

  for (const [column, width] of columnWidths) {
    sheet.getRange(`${column}1:${column}${inputRange.address.split(":")[1].replace(/^[A-Z]+/, "")}`).format.columnWidth = width;
  }
}

function addRequiredCellRules(sheet, columns, rowEnd, rowWidth) {
  for (const column of columns) {
    sheet.getRange(`${column}2:${column}${rowEnd}`).conditionalFormats.addCustom(
      `=AND(COUNTA($A2:$${rowWidth}2)>0,$${column}2="")`,
      {
        fill: COLORS.errorFill,
        font: { color: COLORS.errorText, bold: true },
      },
    );
  }
}

function createInstructionsSheet(workbook) {
  const sheet = workbook.worksheets.getItem("填写说明");
  sheet.showGridLines = false;
  sheet.freezePanes.freezeRows(3);

  sheet.mergeCells("A1:H1");
  sheet.getRange("A1").values = [["Word Quest 词库导入模板｜填写说明"]];
  sheet.getRange("A1:H1").format = {
    fill: COLORS.deepGreen,
    font: { bold: true, color: COLORS.white, size: 18 },
    horizontalAlignment: "left",
    verticalAlignment: "center",
  };
  sheet.getRange("A1:H1").format.rowHeight = 38;

  sheet.mergeCells("A2:H2");
  sheet.getRange("A2").values = [["用于批量导入自有释义的中小学核心词汇；请先保留 5 条样例验证流程，再替换或追加数据。"]];
  sheet.getRange("A2:H2").format = {
    fill: COLORS.lightGreen,
    font: { color: COLORS.deepGreen, italic: true, size: 10 },
    wrapText: true,
    verticalAlignment: "center",
  };
  sheet.getRange("A2:H2").format.rowHeight = 28;

  sheet.getRange("A3:B7").format = {
    borders: { preset: "all", style: "thin", color: COLORS.border },
    verticalAlignment: "center",
  };
  sheet.getRange("A3:B3").values = [["当前填写统计", "实时数量"]];
  sheet.getRange("A3:B3").format = {
    fill: COLORS.mediumGreen,
    font: { bold: true, color: COLORS.white },
    horizontalAlignment: "center",
  };
  sheet.getRange("A4:A7").values = [["words 行数"], ["meanings 行数"], ["list_items 行数"], ["未审核 meanings"]];
  sheet.getRange("A4:A7").format = { fill: COLORS.paleGreen, font: { color: COLORS.text } };
  sheet.getRange("B4").formulas = [["=COUNTA('words'!A2:A1001)"]];
  sheet.getRange("B5").formulas = [["=COUNTA('meanings'!A2:A2001)"]];
  sheet.getRange("B6").formulas = [["=COUNTA('list_items'!A2:A1001)"]];
  sheet.getRange("B7").formulas = [[UNREVIEWED_MEANINGS_FORMULA]];
  sheet.getRange("B4:B7").format = {
    fill: COLORS.white,
    font: { bold: true, color: COLORS.deepGreen },
    horizontalAlignment: "right",
    numberFormat: "#,##0",
  };

  addSectionTitle(sheet, "A9:H9", "1. 导入流程");
  const flowRows = [
    "1）先在 words 表建立稳定 word_id 和原创例句。",
    "2）再在 meanings 表用相同 word_id 建立自有中文释义与评分规则。",
    "3）审核每条 meaning，将 review_status 设为 approved。",
    "4）在 list_items 表关联 word_id + sense_key，指定年级、难度和顺序。",
    "5）导入前完成质量检查，核心包 list_items 必须恰好 500 行。",
  ];
  flowRows.forEach((text, index) => {
    const row = 10 + index;
    sheet.mergeCells(`A${row}:H${row}`);
    sheet.getRange(`A${row}`).values = [[text]];
  });
  sheet.getRange("A10:H14").format = {
    fill: COLORS.white,
    font: { color: COLORS.text, size: 10 },
    wrapText: true,
    verticalAlignment: "center",
    borders: { insideHorizontal: { style: "thin", color: COLORS.border } },
  };
  sheet.getRange("A10:H14").format.rowHeight = 23;

  addSectionTitle(sheet, "A16:H16", "2. 关键规则");
  const ruleRows = [
    "分隔符：acceptable_synonyms、required_concepts、conflict_concepts 使用半角竖线 | 分隔，不要使用中文顿号。",
    "ID 类型：word_id、sense_key、list_key 均按文本存储，不要删除前导字符或改变大小写。",
    "审核要求：正式导入前，meanings.review_status 必须全部为 approved。",
    "数量上限：模板最多预留 1000 个单词；每词可配置多个 meaning，释义表预留 2000 行。",
    "核心词包：list_key 使用 core-500-v1 时，list_items 必须恰好 500 行，sort_order 为 1–500 且不重复。",
    "自有内容：definition_zh、example_en、example_zh 应为自有内容，source_note 记录选词来源。",
    "删除样例：样例可删除，但三张数据表的 word_id/sense_key 关联必须同步修改。",
  ];
  ruleRows.forEach((text, index) => {
    const row = 17 + index;
    sheet.mergeCells(`A${row}:H${row}`);
    sheet.getRange(`A${row}`).values = [[text]];
  });
  sheet.getRange("A17:H23").format = {
    fill: COLORS.white,
    font: { color: COLORS.text, size: 10 },
    wrapText: true,
    verticalAlignment: "center",
    borders: { insideHorizontal: { style: "thin", color: COLORS.border } },
  };
  sheet.getRange("A17:H23").format.rowHeight = 27;

  addSectionTitle(sheet, "A25:H25", "3. 字段说明");
  const fieldHeader = ["表", "字段", "必填", "类型", "格式", "校验/规则", "示例", "备注"];
  sheet.getRange(`A26:H${26 + FIELD_ROWS.length}`).values = [fieldHeader, ...FIELD_ROWS];
  const fieldsTable = sheet.tables.add(`A26:H${26 + FIELD_ROWS.length}`, true, "WordQuestFieldGuideTable");
  fieldsTable.style = "TableStyleMedium4";
  fieldsTable.showFilterButton = true;
  fieldsTable.showBandedColumns = false;
  sheet.getRange("A26:H26").format = {
    fill: COLORS.mediumGreen,
    font: { bold: true, color: COLORS.white, size: 10 },
    horizontalAlignment: "center",
    verticalAlignment: "center",
    wrapText: true,
  };
  sheet.getRange(`A27:H${26 + FIELD_ROWS.length}`).format = {
    font: { color: COLORS.text, size: 9 },
    verticalAlignment: "top",
    wrapText: true,
  };
  sheet.getRange(`A27:H${26 + FIELD_ROWS.length}`).format.rowHeight = 31;

  const qualityStart = 29 + FIELD_ROWS.length;
  addSectionTitle(sheet, `A${qualityStart}:H${qualityStart}`, "4. 导入前质量检查");
  const checks = [
    "□ words.word_id 无重复，且每条的必填字段均已完成。",
    "□ meanings.sense_key 无重复，word_id 均能在 words 找到。",
    "□ meanings.review_status 全部为 approved，上方“未审核 meanings”统计为 0。",
    "□ list_items 的 word_id + sense_key 关联完整，grade_max 不小于 grade_min。",
    "□ core-500-v1 词包为 500 行，sort_order 为 1–500 且词单内唯一。",
    "□ 三张数据表的下拉与数值验证无报错，红/黄色异常单元格已清零。",
  ];
  checks.forEach((text, index) => {
    const row = qualityStart + 1 + index;
    sheet.mergeCells(`A${row}:H${row}`);
    sheet.getRange(`A${row}`).values = [[text]];
  });
  sheet.getRange(`A${qualityStart + 1}:H${qualityStart + checks.length}`).format = {
    fill: COLORS.paleGreen,
    font: { color: COLORS.text, size: 10 },
    wrapText: true,
    verticalAlignment: "center",
    borders: { insideHorizontal: { style: "thin", color: COLORS.border } },
  };
  sheet.getRange(`A${qualityStart + 1}:H${qualityStart + checks.length}`).format.rowHeight = 25;

  const widths = [14, 23, 9, 12, 20, 28, 24, 28];
  "ABCDEFGH".split("").forEach((column, index) => {
    sheet.getRange(`${column}1:${column}${qualityStart + checks.length}`).format.columnWidth = widths[index];
  });

  workbook.comments.addThread(
    { cell: sheet.getRange("B7") },
    "作者 jobs：正式导入前本统计必须为 0。",
  );

  return sheet;
}

function createWordsSheet(workbook) {
  const sheet = workbook.worksheets.getItem("words");
  sheet.getRange("A1:G6").values = [WORD_HEADERS, ...WORD_ROWS];
  const table = sheet.tables.add("A1:G6", true, "WordQuestWordsTable");
  table.style = "TableStyleMedium4";
  table.showFilterButton = true;
  table.showBandedColumns = false;

  styleDataSheet(
    sheet,
    sheet.getRange("A1:G1"),
    sheet.getRange("A2:G1001"),
    [["A", 13], ["B", 17], ["C", 16], ["D", 19], ["E", 44], ["F", 34], ["G", 34]],
  );
  sheet.getRange("A2:B1001").setNumberFormat("@");
  sheet.dataValidations.add({
    range: "D2:D1001",
    rule: {
      type: "list",
      values: ["noun", "verb", "adjective", "adverb", "preposition", "conjunction", "pronoun", "other"],
    },
  });

  addRequiredCellRules(sheet, ["A", "B", "D", "E", "F", "G"], 1001, "G");
  sheet.getRange("A2:A1001").conditionalFormats.add("duplicateValues", {
    format: { fill: COLORS.errorFill, font: { color: COLORS.errorText, bold: true } },
  });
  sheet.getRange("A2:G6").format.rowHeight = 44;

  workbook.comments.addThread(
    { cell: sheet.getRange("G1") },
    "作者 jobs：记录选词来源和自有内容说明，不要复制商业释义。",
  );
  return sheet;
}

function createMeaningsSheet(workbook) {
  const sheet = workbook.worksheets.getItem("meanings");
  sheet.getRange("A1:H6").values = [MEANING_HEADERS, ...MEANING_ROWS];
  const table = sheet.tables.add("A1:H6", true, "WordQuestMeaningsTable");
  table.style = "TableStyleMedium4";
  table.showFilterButton = true;
  table.showBandedColumns = false;

  styleDataSheet(
    sheet,
    sheet.getRange("A1:H1"),
    sheet.getRange("A2:H2001"),
    [["A", 13], ["B", 24], ["C", 24], ["D", 32], ["E", 26], ["F", 26], ["G", 16], ["H", 18]],
  );
  sheet.getRange("A2:B2001").setNumberFormat("@");
  sheet.dataValidations.add({
    range: "G2:G2001",
    rule: { type: "whole", operator: "between", formula1: 1, formula2: 999 },
  });
  sheet.dataValidations.add({
    range: "H2:H2001",
    rule: { type: "list", values: ["draft", "reviewing", "approved", "rejected"] },
  });

  addRequiredCellRules(sheet, ["A", "B", "C", "E", "G", "H"], 2001, "H");
  sheet.getRange("B2:B2001").conditionalFormats.add("duplicateValues", {
    format: { fill: COLORS.errorFill, font: { color: COLORS.errorText, bold: true } },
  });
  sheet.getRange("H2:H2001").conditionalFormats.addCustom(
    '=AND($H2<>"",$H2<>"approved")',
    { fill: COLORS.warningFill, font: { color: COLORS.warningText, bold: true } },
  );
  sheet.getRange("A2:H6").format.rowHeight = 44;

  workbook.comments.addThread(
    { cell: sheet.getRange("H1") },
    "作者 jobs：正式导入前所有 review_status 必须为 approved。",
  );
  return sheet;
}

function createListItemsSheet(workbook) {
  const sheet = workbook.worksheets.getItem("list_items");
  sheet.getRange("A1:G6").values = [LIST_ITEM_HEADERS, ...LIST_ITEM_ROWS];
  const table = sheet.tables.add("A1:G6", true, "WordQuestListItemsTable");
  table.style = "TableStyleMedium4";
  table.showFilterButton = true;
  table.showBandedColumns = false;

  styleDataSheet(
    sheet,
    sheet.getRange("A1:G1"),
    sheet.getRange("A2:G1001"),
    [["A", 21], ["B", 13], ["C", 24], ["D", 14], ["E", 14], ["F", 14], ["G", 15]],
  );
  sheet.getRange("A2:C1001").setNumberFormat("@");
  sheet.dataValidations.add({
    range: "D2:E1001",
    rule: { type: "whole", operator: "between", formula1: 1, formula2: 12 },
  });
  sheet.dataValidations.add({
    range: "F2:F1001",
    rule: { type: "whole", operator: "between", formula1: 1, formula2: 5 },
  });
  sheet.dataValidations.add({
    range: "G2:G1001",
    rule: { type: "whole", operator: "between", formula1: 1, formula2: 1000 },
  });

  addRequiredCellRules(sheet, ["A", "B", "C", "D", "E", "F", "G"], 1001, "G");
  sheet.getRange("E2:E1001").conditionalFormats.addCustom(
    '=AND($D2<>"",$E2<>"",$E2<$D2)',
    { fill: COLORS.errorFill, font: { color: COLORS.errorText, bold: true } },
  );
  sheet.getRange("G2:G1001").conditionalFormats.addCustom(
    DUPLICATE_SORT_ORDER_FORMULA,
    { fill: COLORS.warningFill, font: { color: COLORS.warningText, bold: true } },
  );
  sheet.getRange("A2:G6").format.rowHeight = 35;

  workbook.comments.addThread(
    { cell: sheet.getRange("A1") },
    "作者 jobs：核心包使用 core-500-v1，正式导入时要求恰好 500 行。",
  );
  return sheet;
}

function verifyRelationships(workbook) {
  const words = workbook.worksheets.getItem("words").getRange("A2:B6").values;
  const meanings = workbook.worksheets.getItem("meanings").getRange("A2:B6").values;
  const listItems = workbook.worksheets.getItem("list_items").getRange("A2:C6").values;
  const expectedLemmas = ["range", "prejudice", "forecast", "welfare", "garlic"];

  assert(words.length === 5, "words sample count must be 5");
  assert(meanings.length === 5, "meanings sample count must be 5");
  assert(listItems.length === 5, "list_items sample count must be 5");

  for (let index = 0; index < 5; index += 1) {
    const expectedId = `w${String(index + 1).padStart(4, "0")}`;
    assert(words[index][0] === expectedId, `words row ${index + 2} word_id`);
    assert(words[index][1] === expectedLemmas[index], `words row ${index + 2} lemma`);
    assert(meanings[index][0] === expectedId, `meanings row ${index + 2} word_id`);
    assert(listItems[index][0] === "core-500-v1", `list_items row ${index + 2} list_key`);
    assert(listItems[index][1] === expectedId, `list_items row ${index + 2} word_id`);
    assert(listItems[index][2] === meanings[index][1], `list_items row ${index + 2} sense_key`);
  }
}

async function inspectWorkbook(workbook) {
  const expectedSheetNames = ["填写说明", "words", "meanings", "list_items"];
  const actualSheetNames = expectedSheetNames.map((_, index) => workbook.worksheets.getItemAt(index).name);
  assert(JSON.stringify(actualSheetNames) === JSON.stringify(expectedSheetNames), "sheet order");

  const instructions = workbook.worksheets.getItem("填写说明");
  const formulaMatrix = instructions.getRange("B4:B7").formulas;
  const expectedFormulas = [
    "=COUNTA('words'!A2:A1001)",
    "=COUNTA('meanings'!A2:A2001)",
    "=COUNTA('list_items'!A2:A1001)",
    UNREVIEWED_MEANINGS_FORMULA,
  ];
  assert(
    formulaMatrix.map((row) => row[0]).every((formula, index) => formula === expectedFormulas[index]),
    "summary formulas",
  );

  verifyRelationships(workbook);

  const tableNames = expectedSheetNames.flatMap((name) =>
    workbook.worksheets.getItem(name).tables.items.map((table) => table.name),
  );
  const expectedTableNames = [
    "WordQuestFieldGuideTable",
    "WordQuestWordsTable",
    "WordQuestMeaningsTable",
    "WordQuestListItemsTable",
  ];
  assert(JSON.stringify(tableNames) === JSON.stringify(expectedTableNames), "unique named tables");
  assert(new Set(tableNames).size === tableNames.length, "table names must be unique");

  const validationChecks = [
    ["words", "D2:D1001"],
    ["meanings", "G2:G2001"],
    ["meanings", "H2:H2001"],
    ["list_items", "D2:E1001"],
    ["list_items", "F2:F1001"],
    ["list_items", "G2:G1001"],
  ];
  for (const [sheetName, range] of validationChecks) {
    const validation = workbook.worksheets.getItem(sheetName).getRange(range).dataValidation;
    assert(Boolean(validation?.rule), `${sheetName}!${range} data validation`);
  }

  const overview = await workbook.inspect({
    kind: "workbook,sheet,table",
    maxChars: 7000,
    tableMaxRows: 7,
    tableMaxCols: 8,
    tableMaxCellChars: 100,
  });
  console.log("INSPECT_OVERVIEW_START");
  console.log(overview.ndjson);
  console.log("INSPECT_OVERVIEW_END");

  const summary = await workbook.inspect({
    kind: "table",
    range: "填写说明!A1:H7",
    include: "values,formulas",
    tableMaxRows: 7,
    tableMaxCols: 8,
    maxChars: 5000,
  });
  console.log("INSPECT_FORMULAS_START");
  console.log(JSON.stringify(formulaMatrix));
  console.log(summary.ndjson);
  console.log("INSPECT_FORMULAS_END");

  const errorScan = await workbook.inspect({
    kind: "match",
    searchTerm: "#REF!|#DIV/0!|#VALUE!|#NAME\\?|#N/A",
    options: { useRegex: true, maxResults: 300 },
    summary: "final formula error scan",
  });
  console.log("ERROR_SCAN_START");
  console.log(errorScan.ndjson);
  console.log("ERROR_SCAN_END");

  assert(
    errorScan.ndjson.includes("Cell search matched 0 entries."),
    "formula error scan must return zero matches",
  );

  return { actualSheetNames, tableNames };
}

async function renderPreviews(workbook, previewDir) {
  const renderSpecs = [
    { sheetName: "填写说明", range: `A1:H${35 + FIELD_ROWS.length}`, scale: 1.35 },
    { sheetName: "words", range: "A1:G6", scale: 1.5 },
    { sheetName: "meanings", range: "A1:H6", scale: 1.5 },
    { sheetName: "list_items", range: "A1:G6", scale: 1.5 },
  ];

  for (const spec of renderSpecs) {
    const image = await workbook.render({
      sheetName: spec.sheetName,
      range: spec.range,
      scale: spec.scale,
      format: "png",
    });
    const imagePath = path.join(previewDir, `${spec.sheetName}.png`);
    await fs.writeFile(imagePath, new Uint8Array(await image.arrayBuffer()));
    const imageStats = await fs.stat(imagePath);
    assert(imageStats.size > 0, `${spec.sheetName} preview must be non-empty`);
  }
}

async function publishManagedTargets({
  stagingOutputPath,
  stagingPreviewDir,
  workbookBackupPath,
  previewBackupDir,
}) {
  const finalPreviewDir = path.join(FINAL_OUTPUT_DIR, "workbook-preview");
  let workbookBackedUp = false;
  let workbookPublished = false;
  let previewBackedUp = false;
  let previewPublished = false;

  try {
    if (await pathExists(FINAL_OUTPUT_PATH)) {
      await fs.rename(FINAL_OUTPUT_PATH, workbookBackupPath);
      workbookBackedUp = true;
    }
    await fs.rename(stagingOutputPath, FINAL_OUTPUT_PATH);
    workbookPublished = true;

    if (await pathExists(finalPreviewDir)) {
      await fs.rename(finalPreviewDir, previewBackupDir);
      previewBackedUp = true;
    }
    await fs.rename(stagingPreviewDir, finalPreviewDir);
    previewPublished = true;
  } catch (publishError) {
    const rollbackErrors = [];
    const rollbackStep = async (label, operation) => {
      try {
        await operation();
      } catch (error) {
        rollbackErrors.push(`${label}: ${error.message}`);
      }
    };

    if (previewPublished && await pathExists(finalPreviewDir)) {
      await rollbackStep("remove newly published preview", () =>
        fs.rm(finalPreviewDir, { recursive: true, force: false }),
      );
    }
    if (previewBackedUp && await pathExists(previewBackupDir)) {
      await rollbackStep("restore previous preview", () =>
        fs.rename(previewBackupDir, finalPreviewDir),
      );
    }
    if (workbookPublished && await pathExists(FINAL_OUTPUT_PATH)) {
      await rollbackStep("remove newly published workbook", () =>
        fs.rm(FINAL_OUTPUT_PATH, { force: false }),
      );
    }
    if (workbookBackedUp && await pathExists(workbookBackupPath)) {
      await rollbackStep("restore previous workbook", () =>
        fs.rename(workbookBackupPath, FINAL_OUTPUT_PATH),
      );
    }

    if (rollbackErrors.length > 0) {
      throw new Error(
        `Managed-target publish failed and rollback was incomplete: publish=${publishError.message}; rollback=${rollbackErrors.join(" | ")}`,
        { cause: publishError },
      );
    }
    throw new Error(`Managed-target publish failed; previous targets were restored: ${publishError.message}`, {
      cause: publishError,
    });
  }

  if (workbookBackedUp) {
    await fs.rm(workbookBackupPath, { force: false });
  }
  if (previewBackedUp) {
    await fs.rm(previewBackupDir, { recursive: true, force: false });
  }
}

async function buildWorkbook() {
  verifyUnreviewedFormulaScenarios();
  verifyGroupedSortOrderFormula();

  await fs.mkdir(OUTPUT_PARENT_DIR, { recursive: true });
  await fs.mkdir(FINAL_OUTPUT_DIR, { recursive: true });
  const runId = `${process.pid}-${Date.now()}`;
  const stagingDir = path.join(OUTPUT_PARENT_DIR, `.${OUTPUT_DIR_NAME}.staging-${runId}`);
  const stagingPreviewDir = path.join(stagingDir, "workbook-preview");
  const stagingOutputPath = path.join(stagingDir, WORKBOOK_FILE_NAME);
  const stagingInspectSpillPath = `${stagingOutputPath}.inspect.ndjson`;
  const workbookBackupPath = path.join(FINAL_OUTPUT_DIR, `.${WORKBOOK_FILE_NAME}.backup-${runId}`);
  const previewBackupDir = path.join(FINAL_OUTPUT_DIR, `.workbook-preview.backup-${runId}`);

  await fs.mkdir(stagingDir, { recursive: false });
  await fs.mkdir(stagingPreviewDir, { recursive: false });

  try {
    const workbook = Workbook.create();
    workbook.comments.setSelf({ displayName: "jobs" });

    // All cross-sheet formula targets must exist before formulas are written.
    workbook.worksheets.add("填写说明");
    workbook.worksheets.add("words");
    workbook.worksheets.add("meanings");
    workbook.worksheets.add("list_items");

    createInstructionsSheet(workbook);
    createWordsSheet(workbook);
    createMeaningsSheet(workbook);
    createListItemsSheet(workbook);
    verifyRelationships(workbook);

    const xlsx = await SpreadsheetFile.exportXlsx(workbook);
    await xlsx.save(stagingOutputPath);
    const workbookStats = await fs.stat(stagingOutputPath);
    assert(workbookStats.size > 0, "exported workbook must be non-empty");

    const exportedWorkbook = await SpreadsheetFile.importXlsx(await FileBlob.load(stagingOutputPath));
    const inspection = await inspectWorkbook(exportedWorkbook);
    await renderPreviews(exportedWorkbook, stagingPreviewDir);
    await fs.rm(stagingInspectSpillPath, { force: true });

    await publishManagedTargets({
      stagingOutputPath,
      stagingPreviewDir,
      workbookBackupPath,
      previewBackupDir,
    });
    await fs.rmdir(stagingDir);
    assert(await pathExists(FINAL_OUTPUT_PATH), "published workbook must exist");
    for (const previewName of ["填写说明.png", "words.png", "meanings.png", "list_items.png"]) {
      assert(
        await pathExists(path.join(FINAL_OUTPUT_DIR, "workbook-preview", previewName)),
        `published preview ${previewName} must exist`,
      );
    }

    console.log(JSON.stringify({
      output: FINAL_OUTPUT_PATH,
      bytes: workbookStats.size,
      sheets: inspection.actualSheetNames,
      sampleRows: { words: 5, meanings: 5, list_items: 5 },
      tables: inspection.tableNames,
      validations: 6,
      selfTests: {
        unreviewedMeanings: { approved: 0, blank: 1, draft: 1 },
        groupedSortOrderDuplicates: [true, true, false],
      },
      formulaErrors: 0,
      managedTargets: [WORKBOOK_FILE_NAME, "workbook-preview/"],
      previews: ["填写说明.png", "words.png", "meanings.png", "list_items.png"],
    }, null, 2));
  } catch (error) {
    try {
      if (await pathExists(stagingDir)) {
        await fs.rm(stagingDir, { recursive: true, force: false });
      }
    } catch (cleanupError) {
      throw new Error(
        `Workbook build failed and staging cleanup failed: build=${error.message}; cleanup=${cleanupError.message}`,
        { cause: error },
      );
    }
    throw error;
  }
}

await buildWorkbook();
