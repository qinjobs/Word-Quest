#!/usr/bin/env python3
"""Generate the Word Quest product and interface design DOCX.

The script deliberately builds a deterministic Word document with explicit
styles, table geometry, list numbering, headers, footers, and page settings.
"""

from __future__ import annotations

import argparse
import sys
import tempfile
from dataclasses import dataclass
from pathlib import Path
from typing import Iterable, Sequence

from PIL import Image, ImageDraw, ImageFont
from docx import Document
from docx.enum.section import WD_SECTION_START
from docx.enum.table import WD_CELL_VERTICAL_ALIGNMENT, WD_TABLE_ALIGNMENT
from docx.enum.text import WD_ALIGN_PARAGRAPH, WD_BREAK
from docx.oxml import OxmlElement
from docx.oxml.ns import qn
from docx.shared import Inches, Pt, RGBColor


PAGE_WIDTH_DXA = 12240
PAGE_HEIGHT_DXA = 15840
CONTENT_WIDTH_DXA = 9360
TABLE_INDENT_DXA = 120

# Arial Unicode MS is present on the supported macOS workstation and its
# editable-embedding license bit is enabled. Canonical LibreOffice renders it
# reliably when its isolated fontconfig can see a task-local copy of the TTF.
# Assign the CJK-capable face to every OOXML range so fallback cannot drop text.
FONT_LATIN = "Arial Unicode MS"
FONT_CJK = "Arial Unicode MS"
FONT_MONO = "Arial Unicode MS"

NAVY = "16324F"
BLUE = "2E74B5"
DARK_BLUE = "1F4D78"
BRAND = "12362D"
BRAND_ACCENT = "32B67A"
BRAND_LIGHT = "E8F5EE"
BLUE_GRAY = "E8EEF5"
LIGHT_GRAY = "F2F4F7"
MID_GRAY = "667085"
DARK = "1E293B"
WHITE = "FFFFFF"
AMBER_LIGHT = "FFF4D6"
RED_LIGHT = "FDEAE6"


@dataclass(frozen=True)
class InterfaceSpec:
    ui_id: str
    module: str
    name: str
    route: str
    purpose: str
    entry_exit: str
    content: str
    interaction: str
    data_api: str
    edge: str


INTERFACES: tuple[InterfaceSpec, ...] = (
    InterfaceSpec("UI-01", "启动与登录", "应用启动与会话恢复", "/", "初始化 PWA、恢复登录状态并决定首个页面。", "应用冷启动、刷新或从主屏幕启动；有效会话进入今日首页，未登录进入手机号登录，未完成引导则进入对应步骤。", "Word Quest 标识、轻量加载反馈、离线状态和版本更新提示。", "自动恢复为主；允许重试加载或应用新版本，不提供无意义的跳过按钮。", "读取本地 Token、IndexedDB 缓存；必要时调用 /auth/refresh 和 /profile。", "离线且 Token 已过期时说明登录需要网络；更新失败继续使用当前缓存版本；加载不得出现无限转圈。"),
    InterfaceSpec("UI-02", "启动与登录", "手机号输入", "/login", "收集手机号并申请验证码。", "从启动页或退出登录后进入；验证码发送成功进入 UI-03。", "国家/地区固定为产品支持范围、手机号输入框、隐私提示和获取验证码按钮。", "手机号格式通过后主按钮启用；提交期间防重复点击。", "POST /auth/sms/request；携带设备标识和防滥用信息。", "离线、格式错误、发送过频和供应商故障均显示可执行提示；不暴露手机号是否已注册。"),
    InterfaceSpec("UI-03", "启动与登录", "验证码校验", "/login/verify", "完成登录或注册并建立设备会话。", "UI-02 发送成功进入；校验成功进入引导或今日首页，返回可修改手机号。", "六位验证码输入、脱敏手机号、倒计时、重发和确认按钮。", "支持系统短信验证码自动填充；填满后可自动提交，但必须显示校验状态。", "POST /auth/sms/verify；成功接收 Access Token 与轮换用 Refresh Token。", "错误、过期、重试次数过多和时钟倒计时异常要区分；重发保持当前手机号。"),
    InterfaceSpec("UI-04", "启动与登录", "年级选择", "/onboarding/grade", "确定默认系统词单和内容难度范围。", "新账号登录后进入；保存后进入 UI-05。", "小学低年级、小学高年级、初中三个清晰选项及可稍后修改说明。", "单选并继续；不要求输入学校、班级或真实年龄。", "PATCH /profile，保存 grade_band。", "请求失败保留选择；没有选择时禁止继续；屏幕阅读器需朗读选中状态。"),
    InterfaceSpec("UI-05", "启动与登录", "每日词量设置", "/onboarding/goal", "设置每天新词与复习任务的总目标。", "UI-04 保存后进入；保存后进入 UI-06。", "10、20、30 三档推荐值和预计用时说明。", "默认选中 20；允许单选，不开放任意数字避免首版配置复杂。", "PATCH /profile，保存 daily_word_goal。", "保存失败可重试；设置只影响后续队列，不重写已开始的关卡。"),
    InterfaceSpec("UI-06", "启动与登录", "设备能力检测", "/onboarding/capabilities", "检测麦克风、网络和设备侧中文语音能力，并明确三种降级路径。", "UI-05 后进入，也可从设备设置重新检测；完成后进入今日首页。", "前端 DEMO 以 Mock 展示三种能力：设备侧离线语音、在线云端语音、离线文字；同时显示麦克风、网络与最近检测状态。", "可切换三种 Mock 能力并观察对应引导；真实环境按需申请麦克风权限，无语音能力时仍允许文字继续。", "DEMO 使用本地 Mock capability snapshot；产品化后接入浏览器能力 API、设备侧探测和云端健康检查。", "Mock 状态必须可重现；真实检测需区分不支持、未授权、未下载与暂时故障，不能按机型硬编码结果。"),
    InterfaceSpec("UI-07", "今日任务", "今日首页", "/today", "让学生快速理解今天剩余任务并开始学习。", "登录或引导完成后默认进入；可进入本关预览、词库、进度或我的。", "剩余总数、新词、待复习、连续学习天数、当前关卡和唯一主按钮。", "点击开始闯关；下拉刷新只更新任务，不丢失未同步事件。", "GET /learning/today、GET /progress/summary；本地合并待同步数量。", "无任务显示今日完成；离线显示缓存时间；接口失败提供重试而不是空白页。"),
    InterfaceSpec("UI-08", "今日任务", "本关预览", "/learning/sessions/{id}/preview", "在开始前说明本关词数、分页构成和预计用时。", "UI-07 点击开始进入；确认进入 UI-09，取消返回今日首页。", "每页固定 5 词，两页组成 10 词本关；同时展示复习词/新词数量、预计 2–4 分钟和当前作答模式。", "主操作为进入本关；作答时完成前 5 词后进入第二页，次操作为返回，不展示词表答案。", "POST /learning/sessions 创建或恢复 session；结果必须幂等，page_size 固定为 5。", "离线时使用缓存队列创建本地 session；队列不足 10 词时提示联网补充，不得生成非 5 词页。"),
    InterfaceSpec("UI-09", "闯关作答", "待作答", "answer.idle", "显示英文词并等待学生开始语音或文字回答。", "UI-08 或上一词反馈进入；开始录音进入 UI-10，切换文字后进入 UI-12，点击不会进入 UI-17。", "英文单词、音标、发音按钮、页码与页内进度（每页 5 词）、麦克风按钮、文字输入切换和不会按钮。", "主操作为按住或点击录音；第 5 词完成后切换到第二页，第 10 词完成后进入 UI-18；防止快速重复创建录音。", "读取当前 LearningItem 与 page_index；播放 SpeechSynthesis；不在此状态写入评分。", "无发音能力时隐藏播放并说明；离线且无设备 ASR 时默认切换离线文字；不得跨页遗失已完成结果。"),
    InterfaceSpec("UI-10", "闯关作答", "录音中", "answer.recording", "采集 1–5 秒中文回答并提供明确的进行中反馈。", "UI-09 开始录音进入；停止后进入 UI-11，取消返回 UI-09。", "录音计时、波形或呼吸动画、停止和取消。", "达到 5 秒自动停止；页面切后台时安全停止；禁止同时播放单词发音。", "MediaRecorder 或设备侧 SpeechRecognition；生成一次性 audio_attempt_id。", "权限被撤销、无声音、输入设备丢失时停止并提示切换文字；原始录音不持久化。"),
    InterfaceSpec("UI-11", "闯关作答", "语音转写中", "answer.transcribing", "把设备侧或云端语音结果转换为可确认中文文本。", "UI-10 停止录音进入；成功进入 UI-12，取消或失败返回 UI-09/文字输入。", "识别进度、当前 Provider 类型和取消按钮。", "只允许一次自动重试；用户取消后不得继续写入迟到结果。", "设备侧 ASR 或 POST /speech/transcriptions；请求带 audio_attempt_id。", "超时、低置信度、网络中断和格式不支持分别处理；失败后切换文字输入，不无限重试。"),
    InterfaceSpec("UI-12", "闯关作答", "转写确认", "answer.confirming", "让学生确认或修改识别文本，避免 STT 错误影响评分。", "UI-11 成功或 UI-09 选择文字输入进入；确认后进入 UI-13，取消返回 UI-09。", "英文词、转写文本编辑框、剩余字数、确认评测按钮。", "最多 50 个汉字；编辑后点击确认；空文本禁止提交。", "POST /evaluations 或先创建离线 AnswerAttempt；携带 event_id、rubric_version 和确认文本。", "离线时只运行本地规则；输入过长、纯标点和重复提交显示明确反馈。"),
    InterfaceSpec("UI-13", "闯关作答", "评分处理中", "answer.evaluating", "执行本地规则或云端疑难判定，并保护写入幂等。", "UI-12 确认进入；评分结果进入 UI-14/15/16，低置信离线结果进入待评测提示。", "短时进度、评测方式和取消限制说明。", "提交后锁定当前 event_id；允许返回但不得生成重复作答。", "本地 Evaluator；必要时 POST /evaluations；轮询或接收已完成结果。", "AI 超时或结构非法时标记待评测；普通等待超过 4 秒显示降级状态而非持续动画。"),
    InterfaceSpec("UI-14", "闯关作答", "正确反馈", "feedback.correct", "确认学生掌握核心含义并提供轻量正反馈。", "UI-13 返回 Correct 进入；继续进入下一词或 UI-18。", "Correct 标识、确认文本、标准义、命中概念、例句和获得 XP。", "主操作为下一个单词；反馈动画少于 400ms，不自动跳过阅读。", "AnswerAttempt.grade=correct；服务端映射 FSRS Good。", "同步未完成时显示本地已保存；不能仅依靠绿色表达正确。"),
    InterfaceSpec("UI-15", "闯关作答", "部分正确反馈", "feedback.partial", "指出已命中和缺失的含义，避免简单判错。", "UI-13 返回 Partial 进入；继续进入下一词或 UI-18。", "Partial 标识、命中概念、缺失概念、标准义和简短反馈。", "主操作为继续；可展开完整例句，不允许学生直接修改已确认答案。", "AnswerAttempt.grade=partial；服务端映射 FSRS Hard。", "AI 反馈缺失或超长时使用服务端模板；不能只依靠黄色表达状态。"),
    InterfaceSpec("UI-16", "闯关作答", "错误反馈", "feedback.wrong", "明确错误原因并立即给出正确目标义项。", "UI-13 返回 Wrong 进入；继续进入下一词或 UI-18。", "Wrong 标识、学生回答、冲突或错误点、标准义和例句。", "主操作为继续；允许播放发音，不提供立即重答以防破坏首次评测。", "AnswerAttempt.grade=wrong；服务端映射 FSRS Again。", "评分待复核时不得提前显示 Wrong；不能只依靠红色表达状态。"),
    InterfaceSpec("UI-17", "闯关作答", "不会/查看答案", "feedback.revealed", "允许学生主动承认不会，降低猜测和挫败感。", "UI-09 点击不会进入；继续进入下一词或 UI-18。", "标准义、音标、例句和“已加入复习”提示。", "点击不会前可二次确认但不弹复杂 Modal；确认后不可撤销当前尝试。", "创建 AnswerAttempt，source=revealed、grade=wrong；映射 FSRS Again。", "离线事件必须立即落 IndexedDB；重复点击只生成一个 event_id。"),
    InterfaceSpec("UI-18", "结算", "本关结算", "/learning/sessions/{id}/result", "汇总两页共 10 词的表现，并分别反馈新学与复习结果。", "第二页最后一词后进入；返回今日首页或继续下一关。", "新学和复习各自显示完成数、遗忘数、遗忘率；Wrong 与 Revealed 计入遗忘，Partial 不计入；保留用时、XP、待评测和错词提示。", "主操作唯一；按“遗忘数 ÷ 对应完成数”实时计算新学/复习遗忘率，分母为 0 时显示 0%。", "GET /learning/sessions/{id}；合并本地待同步结果并依据 attempt.source 分组。", "存在待评测时结果标为暂定；不得把 Partial 计为遗忘，同步失败不丢失本关结算。"),
    InterfaceSpec("UI-19", "结算", "今日任务完成", "/today/completed", "确认完成每日目标并引导查看长期进度。", "今日最后一关完成进入；可去进度或返回今日首页。", "今日总词数、掌握变化、连续天数和简洁完成反馈。", "主操作为查看进度；不诱导无限追加新词。", "GET /progress/summary 与今日汇总。", "仍有待同步或待评测时显示数量；跨时区完成以用户时区计算。"),
    InterfaceSpec("UI-20", "词库", "词库首页", "/vocabulary", "查看和管理当前启用的系统词单与自定义词单。", "底部导航进入；进入系统或自定义词单详情。", "当前启用、系统推荐、自定义词单和搜索入口。", "主操作为选择词单；新建自定义词单作为次级操作。", "GET /word-lists；显示本地缓存和服务端版本。", "首次无自定义词单显示创建引导；离线时只允许浏览缓存，编辑进入本地草稿。"),
    InterfaceSpec("UI-21", "词库", "系统词单详情", "/vocabulary/system/{id}", "展示系统词单范围、进度并允许启用或停用。", "UI-20 进入；启用后返回词库或今日首页。", "词单名称、年级范围、词数、已掌握数、版本和单词列表。", "启用/停用为主操作；停用不删除历史 UserWordState。", "GET /word-lists/{id}/items，PATCH /word-lists/{id}/subscription。", "词单版本更新显示新增数量；离线不允许改变订阅状态但可浏览缓存。"),
    InterfaceSpec("UI-22", "词库", "自定义词单详情", "/vocabulary/custom/{id}", "管理用户创建的词条和评分规则状态。", "UI-20 进入；可新增单词、编辑词单或进入单词详情。", "名称、词数、已审核/待审核数量、词条列表和新增按钮。", "主操作为新增单词；删除词单必须二次确认且说明学习历史处理。", "GET/PATCH/DELETE /word-lists/{id}，GET /word-lists/{id}/items。", "离线编辑保存为草稿；含未审核词条时不能加入今日队列。"),
    InterfaceSpec("UI-23", "词库", "新建/编辑自定义词单", "/vocabulary/custom/edit", "创建可识别、可排序的自定义词单。", "词库首页新建或详情页编辑进入；保存后进入 UI-22。", "名称、简短说明和适用年级；名称必填。", "保存期间防重复提交；取消时有未保存更改提示。", "POST/PATCH /word-lists；客户端生成 draft_id 支持离线草稿。", "重名允许但给出提示；离线草稿同步冲突时以服务端版本和本地修改时间共同展示。"),
    InterfaceSpec("UI-24", "词库", "新增/编辑自定义单词", "/vocabulary/custom/{id}/word/edit", "录入英文词、目标中文义项并生成评分规则草案。", "UI-22 新增或 UI-26 编辑进入；生成草案后进入 UI-25。", "英文拼写、词性、目标中文义项、可选例句和生成草案按钮。", "英文和目标义项必填；AI 不可用时允许人工继续填写规则。", "POST/PATCH /word-lists/{id}/items；POST /vocabulary/rubric-drafts。", "拼写重复时建议复用已有 Word；AI 失败不创建已审核规则；输入长度和字符集严格限制。"),
    InterfaceSpec("UI-25", "词库", "AI 评分规则审核", "/vocabulary/custom/{id}/word/{wordId}/rubric", "让用户明确确认 AI 生成的目标义项与本地评分规则。", "UI-24 生成成功进入；确认后返回 UI-22 或 UI-26。", "标准义、同义表达、required concepts、conflict concepts、例句和草案标识。", "支持逐项编辑、保存为草稿或确认；确认前保持 review_status=draft。", "GET/PATCH /vocabulary/rubric-drafts/{id}，POST /vocabulary/rubric-drafts/{id}/approve。", "AI 内容可能错误，界面必须显示“请核对”；离线只能编辑本地草稿，不能标记云端已审核。"),
    InterfaceSpec("UI-26", "词库", "单词详情", "/words/{id}", "集中展示词条、目标义项和个人学习状态。", "系统/自定义词单或进度页进入；返回保持原列表位置。", "拼写、音标、发音、词性、目标义项、例句、掌握状态和下次复习。", "可播放发音；自定义词拥有者可编辑，系统词不可直接修改。", "GET /words/{id} 与 GET /progress/words/{id}。", "发音不可用时不报错；同一 Word 的多个 sense_key 必须分开展示。"),
    InterfaceSpec("UI-27", "学习进度", "进度总览", "/progress", "展示可理解的长期学习趋势，并在 DEMO 中以稳定 Mock 数据验证结果表达。", "底部导航或 UI-19 进入；可进入易错词和单词掌握详情。", "累计 Mock 示例：复习完成 236、复习遗忘 10、复习遗忘率 4%；新学完成 40、新学遗忘 0、新学遗忘率 0%；今日识记 50，当前进度 13%。", "主操作为复习易错词；DEMO 固定此组示例用于视觉和无障碍验收，产品数据则由统计口径实时计算。", "GET /progress/summary；DEMO 使用本地 Mock summary。", "待同步数据用暂定标记；复习 10 ÷ 236 四舍五入显示 4%，不得用错误分母或伪装成服务端最终值。"),
    InterfaceSpec("UI-28", "学习进度", "易错词列表", "/progress/mistakes", "按需要程度集中展示近期 Wrong 和高频 Partial 单词。", "UI-27 进入；可开始错词复习或进入 UI-29。", "单词、目标义项、最近错误、错误次数和下次复习时间。", "主操作为开始错词复习；支持按最近错误或错误次数排序。", "GET /progress/mistakes，POST /learning/sessions?source=mistakes。", "列表为空显示正向反馈；离线只使用已缓存错词且说明数据时间。"),
    InterfaceSpec("UI-29", "学习进度", "单词掌握详情", "/progress/words/{id}", "解释某个目标义项为何被安排在当前复习时间。", "UI-26、UI-27 或 UI-28 进入；返回原列表。", "当前掌握状态、最近作答、Correct/Partial/Wrong 历史、规则版本和下次复习。", "可播放发音和查看每次反馈；不允许手工篡改 FSRS 状态。", "GET /progress/words/{id}。", "历史很多时分页；规则版本变化需标记旧评分使用的版本。"),
    InterfaceSpec("UI-30", "个人设置", "个人设置首页", "/me", "集中进入学习、设备、账号和隐私设置。", "底部导航进入；进入 UI-31 至 UI-34。", "脱敏手机号、年级、每日目标、当前语音模式和四个设置入口。", "只做导航；退出登录放在账号与安全，不放首页主区域。", "GET /profile 和本地 capability snapshot。", "离线时允许查看和修改可本地暂存的学习设置；账号操作要求联网。"),
    InterfaceSpec("UI-31", "个人设置", "学习设置", "/me/learning", "修改年级范围和每日目标。", "UI-30 进入；保存后返回 UI-30。", "年级范围、每日 10/20/30 词和修改生效说明。", "保存为唯一主操作；更改不重写正在进行的 session。", "PATCH /profile。", "离线修改保存为待同步设置事件；发生冲突时展示服务端值与本地值。"),
    InterfaceSpec("UI-32", "个人设置", "语音与设备能力", "/me/device", "查看当前作答链路，并在 DEMO 中验证三种能力降级。", "UI-30 或能力异常提示进入；返回 UI-30。", "三种 Mock 能力：设备侧离线语音、在线云端语音、离线文字；同时显示麦克风、网络、提供方与最近检测时间。", "DEMO 允许切换并重置三种 Mock 能力；产品化后提供重新检测、系统设置帮助和语言包下载。", "DEMO 使用本地 Mock snapshot；产品化后使用浏览器能力 API 并仅以 GET /health/providers 检测云端可用性。", "三种 Mock 需保持可重现；真实检测明确区分不支持、未授权、未下载和暂时故障，失败不覆盖上一次有效快照。"),
    InterfaceSpec("UI-33", "个人设置", "账号与安全", "/me/account", "管理手机号、设备会话和退出登录。", "UI-30 进入；退出后进入 UI-02。", "脱敏手机号、当前设备、其他会话、修改手机号和退出登录。", "敏感操作二次验证；退出当前设备与退出全部设备分开。", "GET /auth/sessions，POST /auth/logout，手机号变更复用短信验证流程。", "离线禁止敏感写操作；Token 失效时安全清理本地凭证但保留未同步学习事件加密副本。"),
    InterfaceSpec("UI-34", "个人设置", "隐私与数据", "/me/privacy", "说明数据用途并提供本机缓存与账号数据管理入口。", "UI-30 进入；操作完成后停留当前页或退出。", "录音不保存说明、已存数据类型、清除本机缓存、账号数据删除入口和隐私政策。", "清除缓存和删除账号分别二次确认；删除账号要求重新验证手机号。", "DELETE /profile 或提交删除任务；本机缓存清理不调用服务端。", "未同步事件存在时阻止直接清缓存并说明风险；正式上线前由法务确认删除和留存流程。"),
    InterfaceSpec("UI-35", "全局状态", "离线与同步中心", "global.sync", "透明展示本机待同步、失败和待 AI 复核事件。", "全局离线横幅或设置入口进入；同步完成返回原页面。", "网络状态、待同步数量、失败原因、最近同步时间和重试按钮。", "恢复网络自动同步；人工重试不生成新 event_id。", "POST /sync/events，GET /sync/status；IndexedDB 为待同步来源。", "部分失败保留单项状态；鉴权失效先刷新 Token；服务端重复事件返回已有结果。"),
    InterfaceSpec("UI-36", "全局状态", "PWA 安装引导", "/install", "指导用户将应用添加到主屏幕。", "首页提示或设置入口进入；安装完成返回今日首页。", "根据 Android Chrome、iOS Safari 或不支持环境展示对应步骤。", "支持 beforeinstallprompt 时使用原生安装；iOS 只给静态步骤，不伪造安装按钮。", "浏览器安装事件和本地 dismissed 标记，无业务 API。", "已安装时隐藏引导；不支持时允许继续使用浏览器版本。"),
    InterfaceSpec("UI-37", "全局状态", "空状态、404 与可恢复错误", "global.error", "为无数据、无权限、页面不存在和临时故障提供统一恢复路径。", "任何页面触发；成功重试回原页面，404 返回今日首页。", "简短错误标题、原因、主恢复操作、request_id 和必要的帮助信息。", "主操作只能是重试、返回或切换文字模式之一；禁止技术堆栈暴露给学生。", "统一错误映射层；记录结构化日志和 request_id。", "离线与服务端故障文案必须区分；无障碍朗读错误后焦点移动到主操作。"),
)


MODULE_ORDER = (
    "启动与登录",
    "今日任务",
    "闯关作答",
    "结算",
    "词库",
    "学习进度",
    "个人设置",
    "全局状态",
)


def fail(message: str) -> None:
    raise RuntimeError(message)


def set_run_font(run, *, name: str = FONT_LATIN, cjk: str = FONT_CJK,
                 size: float | None = None, color: str | None = None,
                 bold: bool | None = None, italic: bool | None = None) -> None:
    run.font.name = name
    r_pr = run._element.get_or_add_rPr()
    r_fonts = r_pr.rFonts
    for attr in ("asciiTheme", "hAnsiTheme", "eastAsiaTheme", "cstheme"):
        r_fonts.attrib.pop(qn(f"w:{attr}"), None)
    r_fonts.set(qn("w:ascii"), name)
    r_fonts.set(qn("w:hAnsi"), name)
    r_fonts.set(qn("w:eastAsia"), cjk)
    r_fonts.set(qn("w:cs"), name)
    r_fonts.set(qn("w:hint"), "eastAsia")
    lang = r_pr.find(qn("w:lang"))
    if lang is None:
        lang = OxmlElement("w:lang")
        r_pr.append(lang)
    lang.set(qn("w:val"), "en-US")
    lang.set(qn("w:eastAsia"), "zh-CN")
    if size is not None:
        run.font.size = Pt(size)
    if color is not None:
        run.font.color.rgb = RGBColor.from_string(color)
    if bold is not None:
        run.bold = bold
    if italic is not None:
        run.italic = italic


def set_style_font(style, *, size: float, color: str = DARK,
                   bold: bool = False, name: str = FONT_LATIN,
                   cjk: str = FONT_CJK) -> None:
    style.font.name = name
    style.font.size = Pt(size)
    style.font.color.rgb = RGBColor.from_string(color)
    style.font.bold = bold
    r_pr = style._element.get_or_add_rPr()
    r_fonts = r_pr.rFonts
    for attr in ("asciiTheme", "hAnsiTheme", "eastAsiaTheme", "cstheme"):
        r_fonts.attrib.pop(qn(f"w:{attr}"), None)
    r_fonts.set(qn("w:ascii"), name)
    r_fonts.set(qn("w:hAnsi"), name)
    r_fonts.set(qn("w:eastAsia"), cjk)
    r_fonts.set(qn("w:cs"), name)
    r_fonts.set(qn("w:hint"), "eastAsia")
    lang = r_pr.find(qn("w:lang"))
    if lang is None:
        lang = OxmlElement("w:lang")
        r_pr.append(lang)
    lang.set(qn("w:val"), "en-US")
    lang.set(qn("w:eastAsia"), "zh-CN")


def set_rpr_typography(r_pr, *, name: str = FONT_LATIN,
                       cjk: str = FONT_CJK) -> None:
    """Apply deterministic Latin/CJK fonts and language to an OOXML rPr."""
    r_fonts = r_pr.find(qn("w:rFonts"))
    if r_fonts is None:
        r_fonts = OxmlElement("w:rFonts")
        r_pr.insert(0, r_fonts)
    for attr in ("asciiTheme", "hAnsiTheme", "eastAsiaTheme", "cstheme"):
        r_fonts.attrib.pop(qn(f"w:{attr}"), None)
    r_fonts.set(qn("w:ascii"), name)
    r_fonts.set(qn("w:hAnsi"), name)
    r_fonts.set(qn("w:eastAsia"), cjk)
    r_fonts.set(qn("w:cs"), name)
    r_fonts.set(qn("w:hint"), "eastAsia")

    lang = r_pr.find(qn("w:lang"))
    if lang is None:
        lang = OxmlElement("w:lang")
        r_pr.append(lang)
    lang.set(qn("w:val"), "en-US")
    lang.set(qn("w:eastAsia"), "zh-CN")


def enforce_document_typography(doc: Document) -> None:
    """Patch styles and every document part, including tables and headers."""
    for style in doc.styles.element.iter(qn("w:style")):
        r_pr = style.find(qn("w:rPr"))
        if r_pr is None:
            r_pr = OxmlElement("w:rPr")
            style.append(r_pr)
        set_rpr_typography(r_pr)

    elements = [doc.styles.element, doc.part.numbering_part.element]
    for part in doc.part.package.parts:
        element = getattr(part, "element", None)
        if element is not None:
            elements.append(element)

    seen: set[int] = set()
    for element in elements:
        identity = id(element)
        if identity in seen:
            continue
        seen.add(identity)
        for r_pr in element.iter(qn("w:rPr")):
            set_rpr_typography(r_pr)
        for run in element.iter(qn("w:r")):
            r_pr = run.find(qn("w:rPr"))
            if r_pr is None:
                r_pr = OxmlElement("w:rPr")
                run.insert(0, r_pr)
            set_rpr_typography(r_pr)

    settings = doc.settings.element
    theme_lang = settings.find(qn("w:themeFontLang"))
    if theme_lang is None:
        theme_lang = OxmlElement("w:themeFontLang")
        settings.append(theme_lang)
    theme_lang.set(qn("w:val"), "en-US")
    theme_lang.set(qn("w:eastAsia"), "zh-CN")


def validate_document_contract(doc: Document) -> None:
    """Fail the build if content or deterministic typography regresses."""
    required_text = (
        "v1.2",
        "2026-08-01",
        "前端 DEMO 已验收",
        "每页固定 5 词",
        "两页组成 10 词",
        "设备侧离线语音",
        "在线云端语音",
        "离线文字",
        "Wrong 与 Revealed 计入遗忘",
        "Partial 不计入",
        "复习完成 236",
        "复习遗忘 10",
        "复习遗忘率 4%",
        "新学完成 40",
        "新学遗忘 0",
        "新学遗忘率 0%",
        "今日识记 50",
        "当前进度 13%",
    )
    visible_text = "\n".join(
        node.text or "" for node in doc.element.iter(qn("w:t"))
    )
    for value in required_text:
        if value not in visible_text:
            fail(f"Required document contract text missing: {value}")

    for style in doc.styles.element.iter(qn("w:style")):
        r_pr = style.find(qn("w:rPr"))
        r_fonts = None if r_pr is None else r_pr.find(qn("w:rFonts"))
        lang = None if r_pr is None else r_pr.find(qn("w:lang"))
        if r_fonts is None or any(
            r_fonts.get(qn(f"w:{name}")) != FONT_LATIN
            for name in ("ascii", "hAnsi", "cs")
        ) or r_fonts.get(qn("w:eastAsia")) != FONT_CJK:
            fail("A Word style is missing deterministic CJK/Latin rFonts")
        if lang is None or lang.get(qn("w:val")) != "en-US" or lang.get(qn("w:eastAsia")) != "zh-CN":
            fail("A Word style is missing deterministic CJK/Latin language settings")

    elements = [doc.styles.element, doc.part.numbering_part.element]
    elements.extend(
        element for part in doc.part.package.parts
        if (element := getattr(part, "element", None)) is not None
    )
    for element in elements:
        for run in element.iter(qn("w:r")):
            r_pr = run.find(qn("w:rPr"))
            r_fonts = None if r_pr is None else r_pr.find(qn("w:rFonts"))
            lang = None if r_pr is None else r_pr.find(qn("w:lang"))
            if r_fonts is None or any(
                r_fonts.get(qn(f"w:{name}")) != FONT_LATIN
                for name in ("ascii", "hAnsi", "cs")
            ) or r_fonts.get(qn("w:eastAsia")) != FONT_CJK:
                fail("A direct run is missing deterministic CJK/Latin rFonts")
            if lang is None or lang.get(qn("w:val")) != "en-US" or lang.get(qn("w:eastAsia")) != "zh-CN":
                fail("A direct run is missing deterministic CJK/Latin language settings")


def set_cell_shading(cell, fill: str) -> None:
    tc_pr = cell._tc.get_or_add_tcPr()
    shd = tc_pr.find(qn("w:shd"))
    if shd is None:
        shd = OxmlElement("w:shd")
        tc_pr.append(shd)
    shd.set(qn("w:fill"), fill)


def set_cell_margins(cell, *, top: int = 80, start: int = 120,
                     bottom: int = 80, end: int = 120) -> None:
    tc = cell._tc
    tc_pr = tc.get_or_add_tcPr()
    tc_mar = tc_pr.first_child_found_in("w:tcMar")
    if tc_mar is None:
        tc_mar = OxmlElement("w:tcMar")
        tc_pr.append(tc_mar)
    for margin_name, value in (("top", top), ("start", start), ("bottom", bottom), ("end", end)):
        node = tc_mar.find(qn(f"w:{margin_name}"))
        if node is None:
            node = OxmlElement(f"w:{margin_name}")
            tc_mar.append(node)
        node.set(qn("w:w"), str(value))
        node.set(qn("w:type"), "dxa")


def set_repeat_table_header(row) -> None:
    tr_pr = row._tr.get_or_add_trPr()
    tbl_header = OxmlElement("w:tblHeader")
    tbl_header.set(qn("w:val"), "true")
    tr_pr.append(tbl_header)


def set_row_cant_split(row) -> None:
    tr_pr = row._tr.get_or_add_trPr()
    cant_split = OxmlElement("w:cantSplit")
    tr_pr.append(cant_split)


def set_picture_alt_text(shape, title: str, description: str) -> None:
    """Add accessible title and description metadata to an inline picture."""
    doc_pr = shape._inline.docPr
    doc_pr.set("title", title)
    doc_pr.set("descr", description)


def set_table_geometry(table, widths_dxa: Sequence[int], *, indent_dxa: int = TABLE_INDENT_DXA) -> None:
    if sum(widths_dxa) != CONTENT_WIDTH_DXA:
        fail(f"Table widths must total {CONTENT_WIDTH_DXA}, got {sum(widths_dxa)}")
    table.autofit = False
    table.alignment = WD_TABLE_ALIGNMENT.LEFT
    tbl_pr = table._tbl.tblPr
    tbl_w = tbl_pr.find(qn("w:tblW"))
    if tbl_w is None:
        tbl_w = OxmlElement("w:tblW")
        tbl_pr.append(tbl_w)
    tbl_w.set(qn("w:w"), str(CONTENT_WIDTH_DXA))
    tbl_w.set(qn("w:type"), "dxa")
    tbl_ind = tbl_pr.find(qn("w:tblInd"))
    if tbl_ind is None:
        tbl_ind = OxmlElement("w:tblInd")
        tbl_pr.append(tbl_ind)
    tbl_ind.set(qn("w:w"), str(indent_dxa))
    tbl_ind.set(qn("w:type"), "dxa")

    grid = table._tbl.tblGrid
    for child in list(grid):
        grid.remove(child)
    for width in widths_dxa:
        col = OxmlElement("w:gridCol")
        col.set(qn("w:w"), str(width))
        grid.append(col)

    for row in table.rows:
        for idx, cell in enumerate(row.cells):
            width = widths_dxa[idx]
            tc_pr = cell._tc.get_or_add_tcPr()
            tc_w = tc_pr.find(qn("w:tcW"))
            if tc_w is None:
                tc_w = OxmlElement("w:tcW")
                tc_pr.append(tc_w)
            tc_w.set(qn("w:w"), str(width))
            tc_w.set(qn("w:type"), "dxa")
            cell.width = Inches(width / 1440)
            cell.vertical_alignment = WD_CELL_VERTICAL_ALIGNMENT.CENTER
            set_cell_margins(cell)


def add_page_field(paragraph) -> None:
    paragraph.alignment = WD_ALIGN_PARAGRAPH.CENTER
    run = paragraph.add_run("第 ")
    set_run_font(run, size=9, color=MID_GRAY)
    fld_char1 = OxmlElement("w:fldChar")
    fld_char1.set(qn("w:fldCharType"), "begin")
    instr_text = OxmlElement("w:instrText")
    instr_text.set(qn("xml:space"), "preserve")
    instr_text.text = " PAGE "
    fld_char2 = OxmlElement("w:fldChar")
    fld_char2.set(qn("w:fldCharType"), "end")
    run._r.extend((fld_char1, instr_text, fld_char2))
    end_run = paragraph.add_run(" 页")
    set_run_font(end_run, size=9, color=MID_GRAY)


def add_numbering_definition(doc: Document, *, fmt: str, text: str,
                             left: int, hanging: int) -> int:
    numbering = doc.part.numbering_part.element
    abstract_ids = [int(el.get(qn("w:abstractNumId"))) for el in numbering.findall(qn("w:abstractNum"))]
    abstract_id = max(abstract_ids, default=-1) + 1
    num_ids = [int(el.get(qn("w:numId"))) for el in numbering.findall(qn("w:num"))]
    num_id = max(num_ids, default=0) + 1

    abstract = OxmlElement("w:abstractNum")
    abstract.set(qn("w:abstractNumId"), str(abstract_id))
    multi = OxmlElement("w:multiLevelType")
    multi.set(qn("w:val"), "singleLevel")
    abstract.append(multi)
    lvl = OxmlElement("w:lvl")
    lvl.set(qn("w:ilvl"), "0")
    start = OxmlElement("w:start")
    start.set(qn("w:val"), "1")
    lvl.append(start)
    num_fmt = OxmlElement("w:numFmt")
    num_fmt.set(qn("w:val"), fmt)
    lvl.append(num_fmt)
    lvl_text = OxmlElement("w:lvlText")
    lvl_text.set(qn("w:val"), text)
    lvl.append(lvl_text)
    suff = OxmlElement("w:suff")
    suff.set(qn("w:val"), "tab")
    lvl.append(suff)
    p_pr = OxmlElement("w:pPr")
    tabs = OxmlElement("w:tabs")
    tab = OxmlElement("w:tab")
    tab.set(qn("w:val"), "num")
    tab.set(qn("w:pos"), str(left))
    tabs.append(tab)
    p_pr.append(tabs)
    ind = OxmlElement("w:ind")
    ind.set(qn("w:left"), str(left))
    ind.set(qn("w:hanging"), str(hanging))
    p_pr.append(ind)
    spacing = OxmlElement("w:spacing")
    spacing.set(qn("w:after"), "80")
    spacing.set(qn("w:line"), "300")
    spacing.set(qn("w:lineRule"), "auto")
    p_pr.append(spacing)
    lvl.append(p_pr)
    abstract.append(lvl)
    numbering.append(abstract)

    num = OxmlElement("w:num")
    num.set(qn("w:numId"), str(num_id))
    abstract_num_id = OxmlElement("w:abstractNumId")
    abstract_num_id.set(qn("w:val"), str(abstract_id))
    num.append(abstract_num_id)
    numbering.append(num)
    return num_id


def apply_numbering(paragraph, num_id: int) -> None:
    p_pr = paragraph._p.get_or_add_pPr()
    num_pr = p_pr.find(qn("w:numPr"))
    if num_pr is None:
        num_pr = OxmlElement("w:numPr")
        p_pr.append(num_pr)
    ilvl = OxmlElement("w:ilvl")
    ilvl.set(qn("w:val"), "0")
    num_id_el = OxmlElement("w:numId")
    num_id_el.set(qn("w:val"), str(num_id))
    num_pr.extend((ilvl, num_id_el))


def add_list_item(doc: Document, text: str, num_id: int) -> None:
    p = doc.add_paragraph(style="Normal")
    apply_numbering(p, num_id)
    p.paragraph_format.keep_together = True
    run = p.add_run(text)
    set_run_font(run, size=11, color=DARK)


def add_labeled_paragraph(doc: Document, label: str, text: str,
                          *, style: str = "Interface Detail"):
    p = doc.add_paragraph(style=style)
    p.paragraph_format.keep_together = True
    label_run = p.add_run(f"{label}：")
    set_run_font(label_run, size=9.5, color=BRAND, bold=True)
    value_run = p.add_run(text)
    set_run_font(value_run, size=9.5, color=DARK)
    return p


def add_callout(doc: Document, label: str, text: str, *, fill: str = BRAND_LIGHT,
                accent: str = BRAND) -> None:
    table = doc.add_table(rows=1, cols=1)
    set_table_geometry(table, [CONTENT_WIDTH_DXA])
    cell = table.cell(0, 0)
    set_cell_shading(cell, fill)
    p = cell.paragraphs[0]
    p.paragraph_format.space_after = Pt(0)
    r1 = p.add_run(f"{label}  ")
    set_run_font(r1, size=10, color=accent, bold=True)
    r2 = p.add_run(text)
    set_run_font(r2, size=10, color=DARK)
    doc.add_paragraph().paragraph_format.space_after = Pt(1)


def add_table(doc: Document, headers: Sequence[str], rows: Iterable[Sequence[str]],
              widths_dxa: Sequence[int], *, brand_header: bool = False,
              font_size: float = 9.0) -> None:
    table = doc.add_table(rows=1, cols=len(headers))
    table.style = "Table Grid"
    table.allow_autofit = False
    set_table_geometry(table, widths_dxa)
    header = table.rows[0]
    set_repeat_table_header(header)
    set_row_cant_split(header)
    fill = BRAND if brand_header else BLUE_GRAY
    header_color = WHITE if brand_header else NAVY
    for idx, text in enumerate(headers):
        cell = header.cells[idx]
        set_cell_shading(cell, fill)
        p = cell.paragraphs[0]
        p.alignment = WD_ALIGN_PARAGRAPH.CENTER
        p.paragraph_format.space_after = Pt(0)
        run = p.add_run(text)
        set_run_font(run, size=font_size, color=header_color, bold=True)
    for row_values in rows:
        row = table.add_row()
        set_row_cant_split(row)
        for idx, value in enumerate(row_values):
            cell = row.cells[idx]
            p = cell.paragraphs[0]
            p.paragraph_format.space_after = Pt(0)
            p.paragraph_format.line_spacing = 1.15
            if idx == 0:
                p.alignment = WD_ALIGN_PARAGRAPH.CENTER
            run = p.add_run(str(value))
            set_run_font(run, size=font_size, color=DARK, bold=(idx == 0))
    p = doc.add_paragraph()
    p.paragraph_format.space_after = Pt(1)


def configure_document(doc: Document) -> tuple[int, int]:
    section = doc.sections[0]
    section.page_width = Inches(8.5)
    section.page_height = Inches(11)
    section.top_margin = Inches(1.0)
    section.right_margin = Inches(1.0)
    section.bottom_margin = Inches(1.0)
    section.left_margin = Inches(1.0)
    section.header_distance = Inches(0.492)
    section.footer_distance = Inches(0.492)

    styles = doc.styles
    normal = styles["Normal"]
    set_style_font(normal, size=11, color=DARK)
    normal.paragraph_format.space_before = Pt(0)
    normal.paragraph_format.space_after = Pt(6)
    normal.paragraph_format.line_spacing = 1.25

    title = styles["Title"]
    set_style_font(title, size=28, color=NAVY, bold=True)
    title.paragraph_format.space_before = Pt(0)
    title.paragraph_format.space_after = Pt(8)
    title.paragraph_format.line_spacing = 1.0

    subtitle = styles["Subtitle"]
    set_style_font(subtitle, size=13, color=MID_GRAY)
    subtitle.paragraph_format.space_before = Pt(0)
    subtitle.paragraph_format.space_after = Pt(18)
    subtitle.paragraph_format.line_spacing = 1.15

    for style_name, size, color, before, after in (
        ("Heading 1", 16, BLUE, 18, 10),
        ("Heading 2", 13, BLUE, 14, 7),
        ("Heading 3", 12, DARK_BLUE, 10, 5),
    ):
        style = styles[style_name]
        set_style_font(style, size=size, color=color, bold=True)
        style.paragraph_format.space_before = Pt(before)
        style.paragraph_format.space_after = Pt(after)
        style.paragraph_format.keep_with_next = True
        style.paragraph_format.keep_together = True

    for style_name, size, color, after, line in (
        ("Caption", 9, MID_GRAY, 8, 1.15),
        ("Header", 9, MID_GRAY, 0, 1.0),
        ("Footer", 9, MID_GRAY, 0, 1.0),
    ):
        style = styles[style_name]
        set_style_font(style, size=size, color=color)
        style.paragraph_format.space_after = Pt(after)
        style.paragraph_format.line_spacing = line

    interface_detail = styles.add_style("Interface Detail", 1)
    set_style_font(interface_detail, size=9.5, color=DARK)
    interface_detail.paragraph_format.left_indent = Inches(0.08)
    interface_detail.paragraph_format.space_before = Pt(0)
    interface_detail.paragraph_format.space_after = Pt(3)
    interface_detail.paragraph_format.line_spacing = 1.15

    route_style = styles.add_style("Route Label", 1)
    set_style_font(route_style, size=9, color=BRAND, name=FONT_MONO, cjk=FONT_CJK)
    route_style.paragraph_format.space_before = Pt(0)
    route_style.paragraph_format.space_after = Pt(5)
    route_style.paragraph_format.keep_with_next = True

    bullet_num = add_numbering_definition(doc, fmt="bullet", text="•", left=540, hanging=270)
    decimal_num = add_numbering_definition(doc, fmt="decimal", text="%1.", left=540, hanging=270)

    header = section.header
    hp = header.paragraphs[0]
    hp.text = ""
    hp.alignment = WD_ALIGN_PARAGRAPH.LEFT
    hr = hp.add_run("WORD QUEST  |  产品与界面设计规格")
    set_run_font(hr, size=9, color=MID_GRAY, bold=True)
    footer = section.footer
    fp = footer.paragraphs[0]
    fp.text = ""
    add_page_field(fp)
    return bullet_num, decimal_num


def font_path() -> str:
    candidates = (
        "/System/Library/Fonts/PingFang.ttc",
        "/System/Library/Fonts/STHeiti Light.ttc",
        "/Library/Fonts/Arial Unicode.ttf",
        "/System/Library/Fonts/Supplemental/Arial Unicode.ttf",
    )
    for candidate in candidates:
        if Path(candidate).exists():
            return candidate
    fail("No CJK-capable font found for diagrams")
    return ""


def load_font(size: int, *, bold: bool = False):
    path = font_path()
    try:
        index = 1 if bold and path.endswith(".ttc") else 0
        return ImageFont.truetype(path, size=size, index=index)
    except OSError:
        return ImageFont.truetype(path, size=size)


def draw_centered(draw: ImageDraw.ImageDraw, box: tuple[int, int, int, int], text: str,
                  font, fill: str, *, spacing: int = 6) -> None:
    x1, y1, x2, y2 = box
    bbox = draw.multiline_textbbox((0, 0), text, font=font, align="center", spacing=spacing)
    width = bbox[2] - bbox[0]
    height = bbox[3] - bbox[1]
    draw.multiline_text(((x1 + x2 - width) / 2, (y1 + y2 - height) / 2), text,
                        font=font, fill=fill, align="center", spacing=spacing)


def build_navigation_diagram(path: Path) -> None:
    image = Image.new("RGB", (1600, 900), "#F7FAF8")
    draw = ImageDraw.Draw(image)
    title_font = load_font(46, bold=True)
    label_font = load_font(28, bold=True)
    small_font = load_font(22)
    draw.text((70, 45), "Word Quest 界面导航地图", font=title_font, fill="#12362D")

    def box(x: int, y: int, w: int, h: int, title: str, detail: str, fill: str = "#FFFFFF") -> None:
        draw.rounded_rectangle((x, y, x + w, y + h), radius=22, fill=fill, outline="#B9CDC3", width=3)
        draw_centered(draw, (x + 18, y + 12, x + w - 18, y + 66), title, label_font, "#12362D")
        draw_centered(draw, (x + 18, y + 70, x + w - 18, y + h - 12), detail, small_font, "#4A6257")

    def arrow(x1: int, y1: int, x2: int, y2: int) -> None:
        draw.line((x1, y1, x2, y2), fill="#32B67A", width=7)
        draw.polygon(((x2, y2), (x2 - 18, y2 - 11), (x2 - 18, y2 + 11)), fill="#32B67A")

    box(70, 155, 310, 170, "启动与登录", "会话恢复 · 手机号\n验证码 · 首次引导", "#E8F5EE")
    box(470, 155, 310, 170, "今日任务", "今日首页 · 本关预览\n每日完成", "#FFFFFF")
    box(870, 155, 310, 170, "闯关作答", "录音 · 转写 · 确认\n评分 · 三类反馈", "#E8F5EE")
    box(1270, 155, 260, 170, "结算", "本关结果\n下一关", "#FFFFFF")
    arrow(380, 240, 470, 240)
    arrow(780, 240, 870, 240)
    arrow(1180, 240, 1270, 240)

    box(180, 480, 330, 190, "词库", "系统词单 · 自定义词单\n单词编辑 · AI 规则审核", "#FFFFFF")
    box(635, 480, 330, 190, "学习进度", "掌握总览 · 易错词\n单词历史", "#FFFFFF")
    box(1090, 480, 330, 190, "个人设置", "学习 · 设备 · 账号\n隐私与数据", "#FFFFFF")
    draw.line((625, 325, 345, 480), fill="#32B67A", width=5)
    draw.line((625, 325, 800, 480), fill="#32B67A", width=5)
    draw.line((625, 325, 1255, 480), fill="#32B67A", width=5)

    draw.rounded_rectangle((180, 735, 1420, 825), radius=18, fill="#12362D")
    draw_centered(draw, (200, 745, 1400, 815), "全局能力：离线与同步中心 · PWA 安装引导 · 空状态与错误恢复", label_font, "#EFFFF7")
    image.save(path)


def build_learning_flow_diagram(path: Path) -> None:
    image = Image.new("RGB", (1600, 620), "#FFFFFF")
    draw = ImageDraw.Draw(image)
    title_font = load_font(42, bold=True)
    step_font = load_font(23, bold=True)
    detail_font = load_font(18)
    draw.text((65, 38), "一次完整闯关的状态流", font=title_font, fill="#12362D")
    steps = (
        ("1", "待作答", "看英文"),
        ("2", "录音", "说中文词义"),
        ("3", "转写", "设备或云端"),
        ("4", "确认", "修正文本"),
        ("5", "评分", "规则优先"),
        ("6", "反馈", "三类结果"),
        ("7", "结算", "更新复习"),
    )
    x = 55
    y = 180
    w = 185
    h = 220
    gap = 38
    for idx, (num, title, detail) in enumerate(steps):
        fill = "#E8F5EE" if idx % 2 == 0 else "#F2F4F7"
        draw.rounded_rectangle((x, y, x + w, y + h), radius=24, fill=fill, outline="#A7C4B6", width=3)
        draw.ellipse((x + 61, y + 25, x + 124, y + 88), fill="#12362D")
        draw_centered(draw, (x + 61, y + 25, x + 124, y + 88), num, step_font, "#FFFFFF")
        draw_centered(draw, (x + 12, y + 98, x + w - 12, y + 145), title, step_font, "#12362D")
        draw_centered(draw, (x + 12, y + 148, x + w - 12, y + 200), detail, detail_font, "#52685D")
        if idx < len(steps) - 1:
            x2 = x + w + gap - 9
            draw.line((x + w + 7, y + h // 2, x2, y + h // 2), fill="#32B67A", width=6)
            draw.polygon(((x2, y + h // 2), (x2 - 16, y + h // 2 - 10), (x2 - 16, y + h // 2 + 10)), fill="#32B67A")
        x += w + gap
    draw.rounded_rectangle((65, 470, 1535, 555), radius=18, fill="#12362D")
    draw_centered(draw, (85, 480, 1515, 545), "分页规则：每页固定 5 词，两页组成 10 词本关；能力降级保留离线文字", step_font, "#EFFFF7")
    image.save(path)


def add_cover(doc: Document) -> None:
    p = doc.add_paragraph()
    p.paragraph_format.space_before = Pt(72)
    p.paragraph_format.space_after = Pt(18)
    p.alignment = WD_ALIGN_PARAGRAPH.CENTER
    run = p.add_run("PRODUCT & UI DESIGN SPECIFICATION")
    set_run_font(run, size=11, color=BRAND_ACCENT, bold=True)

    title = doc.add_paragraph(style="Title")
    title.alignment = WD_ALIGN_PARAGRAPH.CENTER
    title.add_run("Word Quest\n英文单词背诵 APP")
    subtitle = doc.add_paragraph(style="Subtitle")
    subtitle.alignment = WD_ALIGN_PARAGRAPH.CENTER
    subtitle.add_run("产品、系统与完整界面设计规格")

    add_callout(doc, "设计结论", "面向中小学生的 React PWA；每页固定 5 词，两页组成 10 词本关；本地规则优先、AI 疑难评测、FSRS 自动复习。", fill=BRAND_LIGHT, accent=BRAND)

    rows = (
        ("文档版本", "v1.2"),
        ("日期", "2026-08-01"),
        ("状态", "前端 DEMO 已验收"),
        ("范围", "全栈 MVP + 37 个界面/关键状态"),
        ("交付形态", "React PWA + FastAPI + MariaDB + Redis + Docker Compose"),
    )
    table = doc.add_table(rows=0, cols=2)
    table.style = "Table Grid"
    set_table_geometry(table, [2700, 6660])
    for label, value in rows:
        row = table.add_row()
        set_row_cant_split(row)
        set_cell_shading(row.cells[0], LIGHT_GRAY)
        p1 = row.cells[0].paragraphs[0]
        p1.paragraph_format.space_after = Pt(0)
        r1 = p1.add_run(label)
        set_run_font(r1, size=10, color=BRAND, bold=True)
        p2 = row.cells[1].paragraphs[0]
        p2.paragraph_format.space_after = Pt(0)
        r2 = p2.add_run(value)
        set_run_font(r2, size=10, color=DARK)

    p = doc.add_paragraph()
    p.paragraph_format.space_before = Pt(60)
    p.alignment = WD_ALIGN_PARAGRAPH.CENTER
    r = p.add_run("内部设计文档 · 前端 DEMO 验收基线")
    set_run_font(r, size=9.5, color=MID_GRAY, italic=True)
    p.add_run().add_break(WD_BREAK.PAGE)


def add_document_navigation(doc: Document, decimal_num: int) -> None:
    doc.add_heading("文档导航", level=1)
    sections = (
        "产品决策与范围",
        "用户、流程与信息架构",
        "完整界面总览",
        "37 个界面/关键状态详细规格",
        "视觉与交互规范",
        "系统架构与数据模型",
        "语音、离线与混合 AI 评分",
        "词库导入、安全、部署与验收",
    )
    for item in sections:
        add_list_item(doc, item, decimal_num)
    add_callout(doc, "阅读建议", "产品评审先看第 1–4 章；UI/UX 与前端开发重点看第 5 章；后端、测试与运维重点看第 6–9 章。")
    doc.add_page_break()


def add_product_sections(doc: Document, bullet_num: int, decimal_num: int,
                         nav_image: Path, flow_image: Path) -> None:
    doc.add_heading("1. 产品决策与范围", level=1)
    doc.add_heading("1.1 决策摘要", level=2)
    doc.add_paragraph("Word Quest 面向中小学生个人使用。前端 DEMO 已完成 37 个界面/关键状态验收，固定每页 5 词、两页 10 词一关，并使用可重现 Mock 验证设备能力、学习反馈与累计进度。产品化架构仍采用 React PWA、FastAPI 模块化单体、MariaDB、Redis 和 Docker Compose。")
    add_callout(doc, "核心闭环", "看英文 → 说中文词义 → 确认转写 → 本地规则/AI 评分 → Correct/Partial/Wrong → FSRS 更新 → 错词短时回流。")

    doc.add_heading("1.2 MVP 目标", level=2)
    goals = (
        "每页固定 5 词，两页组成 10 词本关，学生在 2–4 分钟内完成。",
        "前端 DEMO 以可重现 Mock 展示设备侧离线语音、在线云端语音和离线文字三种能力。",
        "大多数答案由本地评分规则完成；AI 触发率目标不超过 15.00%。",
        "当天词包、评分规则和操作事件可缓存到本机。",
        "提供 500 个自有释义的中小学核心种子词汇，并支持自定义词单。",
        "手机号账号支持云同步，并可通过 Docker Compose 单机部署。",
    )
    for item in goals:
        add_list_item(doc, item, bullet_num)

    doc.add_heading("1.3 非目标", level=2)
    for item in (
        "家长端、教师端、班级管理、排行榜、好友 PK、虚拟商城和支付。",
        "原生 iOS/Android APP，以及所有手机通用离线语音保证。",
        "复制商业教材、词典释义、例句或音频资源。",
        "自建 GPU 推理集群或首版微服务拆分。",
    ):
        add_list_item(doc, item, bullet_num)

    doc.add_heading("2. 用户、流程与信息架构", level=1)
    doc.add_heading("2.1 目标用户", level=2)
    doc.add_paragraph("目标用户为使用自有 Android 或 iPhone 的中小学生。设备与浏览器版本不可统一管理，因此产品必须运行时检测语音能力，并提供云端 STT 与文字输入降级。")
    nav_shape = doc.add_picture(str(nav_image), width=Inches(6.5))
    set_picture_alt_text(
        nav_shape,
        "Word Quest 界面导航地图",
        "今日、词库、进度、我的四个主导航及其下属页面的层级关系。",
    )
    cap = doc.add_paragraph("图 1  Word Quest 界面导航地图", style="Caption")
    cap.alignment = WD_ALIGN_PARAGRAPH.CENTER

    doc.add_heading("2.2 每日学习流程", level=2)
    flow_num = add_numbering_definition(doc, fmt="decimal", text="%1.", left=540, hanging=270)
    steps = (
        "登录后读取今日任务：到期复习词优先，新词补足每日目标。",
        "每页固定 5 词，前后两页组成 10 词本关，学生看英文并说出中文词义。",
        "学生确认转写文本，本地规则优先评分，疑难答案再调用 AI。",
        "Correct、Partial、Wrong 分别映射 FSRS Good、Hard、Again。",
        "第二页完成后进入结算；新学与复习分别显示完成数、遗忘数和遗忘率，Wrong/Revealed 计遗忘，Partial 不计。",
    )
    for step in steps:
        add_list_item(doc, step, flow_num)
    flow_shape = doc.add_picture(str(flow_image), width=Inches(6.5))
    set_picture_alt_text(
        flow_shape,
        "Word Quest 闯关状态流",
        "从读取今日任务、作答与转写确认，到混合评分、FSRS 更新、错词回流和关卡结算的流程。",
    )
    cap = doc.add_paragraph("图 2  一次完整闯关的状态流", style="Caption")
    cap.alignment = WD_ALIGN_PARAGRAPH.CENTER

    doc.add_heading("2.3 固定导航", level=2)
    add_table(doc, ("页面", "职责"), (
        ("今日", "展示今日任务、连续天数和开始闯关按钮。"),
        ("词库", "选择系统词单、查看词条和添加自定义词单。"),
        ("进度", "查看掌握度、易错词、累计学习和连续学习天数。"),
        ("我的", "管理每日词量、年级、手机号、设备能力和隐私设置。"),
    ), (2700, 6660))


def add_interface_inventory(doc: Document) -> None:
    doc.add_heading("3. 完整界面总览", level=1)
    doc.add_paragraph("MVP 共定义 37 个独立页面或关键状态。录音、转写、评分和三类反馈虽然共用闯关路由，但会改变用户认知和系统行为，因此必须作为独立状态设计、测试和验收。")
    rows = ((item.ui_id, item.module, item.name, item.route) for item in INTERFACES)
    add_table(doc, ("ID", "模块", "界面/状态", "路由/状态标识"), rows,
              (840, 1500, 2940, 4080), brand_header=True, font_size=8.4)
    add_callout(doc, "统一字段", "每个界面以下均定义用途、入口与出口、核心内容、主要交互、数据与接口、异常与无障碍。")


def add_interface_details(doc: Document) -> None:
    doc.add_heading("4. 界面详细规格", level=1)
    doc.add_paragraph("以下规格是前端页面、状态机、接口联调和 E2E 测试的共同依据。每个界面只有一个视觉优先级最高的主操作；所有写操作必须防重复提交并可恢复。")
    for module in MODULE_ORDER:
        doc.add_heading(f"4.{MODULE_ORDER.index(module) + 1} {module}", level=2)
        module_items = [item for item in INTERFACES if item.module == module]
        intro = doc.add_paragraph(f"本模块共 {len(module_items)} 个界面/状态。")
        intro.paragraph_format.keep_with_next = True
        for item in module_items:
            h = doc.add_heading(f"{item.ui_id}  {item.name}", level=3)
            h.paragraph_format.keep_with_next = True
            route = doc.add_paragraph(style="Route Label")
            route.add_run(item.route)
            details = (
                ("用途", item.purpose),
                ("入口与出口", item.entry_exit),
                ("核心内容", item.content),
                ("主要交互", item.interaction),
                ("数据与接口", item.data_api),
                ("异常与无障碍", item.edge),
            )
            for index, (label, value) in enumerate(details):
                paragraph = add_labeled_paragraph(doc, label, value)
                if index < len(details) - 1:
                    paragraph.paragraph_format.keep_with_next = True
            spacer = doc.add_paragraph()
            spacer.paragraph_format.space_after = Pt(2)


def add_visual_section(doc: Document, bullet_num: int) -> None:
    doc.add_heading("5. 视觉与交互规范", level=1)
    doc.add_heading("5.1 视觉方向：单词闯关", level=2)
    doc.add_paragraph("界面采用深绿色沉浸表面、荧光绿色唯一主强调色和清晰关卡进度。游戏化只服务于持续学习，不使用幼稚插画、复杂道具、多色奖励或卡片瀑布流。")
    add_table(doc, ("角色", "色值", "用途"), (
        ("主背景", "#102F2B / #12362D", "闯关、导航与沉浸表面"),
        ("主强调", "#6FF0AD / #32B67A", "主按钮、进度和成功反馈"),
        ("中性表面", "#F7FAF8", "设置、列表和说明内容"),
        ("警示", "#FFCC78", "Partial 与待评测"),
        ("错误", "#EF6B5B", "Wrong 与可恢复错误"),
    ), (1800, 2160, 5400))
    doc.add_heading("5.2 交互与无障碍", level=2)
    for item in (
        "触控目标不小于 44 x 44 CSS px；状态不能只依赖颜色表达。",
        "录音按钮覆盖空闲、录音、转写、确认四个连续状态。",
        "Correct、Partial、Wrong 反馈动画短于 400ms，并遵循 prefers-reduced-motion。",
        "闯关进度同时显示“第 1/2 页”与“本页 1–5/5”，任何页不得多于或少于 5 词。",
        "UI-18 将新学与复习指标分组，完成数、遗忘数和遗忘率都提供可读文字，不只依赖颜色。",
        "返回操作不得丢失已确认答案或已生成的 event_id。",
        "网络、权限和评分等待必须有文字状态，不允许无反馈等待。",
        "全局离线横幅不能遮挡主操作；恢复联网后显示同步数量和结果。",
    ):
        add_list_item(doc, item, bullet_num)


def add_architecture_section(doc: Document, bullet_num: int, decimal_num: int) -> None:
    doc.add_heading("6. 系统架构与数据模型", level=1)
    doc.add_heading("6.1 部署架构", level=2)
    add_table(doc, ("组件", "职责"), (
        ("React PWA", "页面、闯关状态机、能力检测、Service Worker 和 IndexedDB。"),
        ("Nginx", "静态资源、TLS 终止和 /api 反向代理。"),
        ("FastAPI", "Auth、Vocabulary、Speech、Evaluator、Learning、Review、Progress、Sync。"),
        ("MariaDB", "账号、词库、评分规则、学习状态、作答、同步和 AIJob。"),
        ("Redis", "验证码、限流、短期锁和评分缓存。"),
        ("Worker", "与 API 同镜像，轮询持久化任务并执行有限重试。"),
    ), (2400, 6960))
    add_callout(doc, "架构边界", "首版采用模块化单体，不引入独立消息队列。失败任务持久化到 MariaDB，短信、STT 和 AI 均通过 Provider Adapter 隔离。")

    doc.add_heading("6.2 核心数据实体", level=2)
    add_table(doc, ("实体", "关键内容"), (
        ("User", "手机号密文/HMAC、年级、每日词量、时区。"),
        ("Word / MeaningRubric", "拼写、音标、词性、目标义项、同义表达、核心与冲突概念、规则版本。"),
        ("LearningItem", "word + target_sense + rubric_version。"),
        ("UserWordState", "FSRS 状态、到期时间和累计表现。"),
        ("LearningSession", "一次 10 词闯关，固定分为两页、每页 5 词，并保存结算信息。"),
        ("AnswerAttempt", "确认文本、评分、置信度、原因和模型版本。"),
        ("SyncEvent", "event_id、设备、客户端顺序、重试和处理状态。"),
        ("EvaluationCache / AIJob", "答案缓存、疑难评分任务和有限重试状态。"),
    ), (2700, 6660), font_size=8.8)

    doc.add_heading("6.3 每日队列", level=2)
    queue_num = add_numbering_definition(doc, fmt="decimal", text="%1.", left=540, hanging=270)
    for item in (
        "按 due_at 升序读取到期复习词，逾期词优先。",
        "用今日新词补足用户设置的每日目标。",
        "每 10 个词组成一关，固定分为每页 5 词的两页，新词与复习词穿插。",
        "Wrong 词在后续关卡短时回流。",
        "服务端是 FSRS 状态的权威来源；同一 event_id 只更新一次。",
    ):
        add_list_item(doc, item, queue_num)


def add_ai_offline_section(doc: Document, bullet_num: int, decimal_num: int) -> None:
    doc.add_heading("7. 语音、离线与混合 AI 评分", level=1)
    doc.add_heading("7.1 设备能力链", level=2)
    add_callout(doc, "DEMO 能力基线", "UI-06 与 UI-32 使用三种本地 Mock：设备侧离线语音、在线云端语音、离线文字。切换结果必须可重现，不发起真实语音或云端请求。", fill=BRAND_LIGHT, accent=BRAND)
    capability_num = add_numbering_definition(doc, fmt="decimal", text="%1.", left=540, hanging=270)
    for item in (
        "浏览器支持设备侧中文语音且语言包可用：使用离线语音转写。",
        "设备侧语音不可用但网络正常：录制 1–5 秒短音频并调用云端 STT。",
        "离线且设备侧语音不可用：切换中文键盘输入。",
        "本地规则可明确判断时立即评分；低置信答案标记待联网复核。",
    ):
        add_list_item(doc, item, capability_num)
    add_callout(doc, "兼容性结论", "DEMO 只证明三种交互路径已验收，不代表所有真机都具备离线语音。产品化时 Android Chrome 必须运行时检测；iPhone PWA 不承诺离线语音，使用云端 STT 或离线文字降级。", fill=AMBER_LIGHT, accent="7A5A00")

    doc.add_heading("7.2 混合评分顺序", level=2)
    scoring_num = add_numbering_definition(doc, fmt="decimal", text="%1.", left=540, hanging=270)
    for item in (
        "规范化确认文本：去标点和语气词、繁简转换，但保留否定表达。",
        "检查标准义、可接受同义表达和 required concepts。",
        "检查 conflict concepts，避免把反义答案判为正确。",
        "本地置信度足够时返回 Correct、Partial 或 Wrong。",
        "仅低置信答案调用 AI Provider，并校验固定 JSON 结构。",
    ):
        add_list_item(doc, item, scoring_num)
    add_table(doc, ("评分", "含义", "FSRS"), (
        ("Correct", "核心义项完整且无冲突", "Good"),
        ("Partial", "相关但缺少本轮要求的核心概念", "Hard"),
        ("Wrong", "无关、相反或主动选择不会", "Again"),
    ), (1800, 5400, 2160))
    for item in (
        "确认文本最多 50 个汉字。",
        "单次 AI 请求总量不超过 200 Tokens。",
        "AI 触发率目标不超过 15.00%。",
        "使用 word_id + rubric_version + answer_hash 缓存相同评测。",
        "AI 只返回 grade、confidence、matched_concepts、missing_concepts 和 feedback。",
    ):
        add_list_item(doc, item, bullet_num)


def add_delivery_section(doc: Document, bullet_num: int, decimal_num: int) -> None:
    doc.add_heading("8. 词库导入、安全与异常", level=1)
    doc.add_heading("8.1 500 词内容包", level=2)
    add_table(doc, ("Sheet", "关键字段"), (
        ("words", "word_id、lemma、ipa、part_of_speech、英文例句、中文例句。"),
        ("meanings", "sense_key、中文释义、同义表达、核心概念、冲突概念、规则版本、审核状态。"),
        ("list_items", "list_key、word_id、sense_key、年级范围、难度和排序。"),
    ), (2200, 7160))
    import_num = add_numbering_definition(doc, fmt="decimal", text="%1.", left=540, hanging=270)
    for item in (
        "AI 只生成原创释义、例句和评分规则草案。",
        "人工审核词性、义项、例句、同义表达和冲突概念。",
        "只有 review_status=approved 的记录允许导入。",
        "Importer 使用内容 Hash 幂等导入，更新前生成 Markdown Diff，任意行失败整批回滚。",
        "不复制商业教材、词典释义、例句或音频。",
    ):
        add_list_item(doc, item, import_num)

    doc.add_heading("8.2 登录、安全与隐私", level=2)
    for item in (
        "验证码 60 秒后可重发；每手机号每小时最多 5 次，并叠加 IP 与设备限流。",
        "Access Token 15 分钟；Refresh Token 30 天并轮换，服务端支持撤销。",
        "手机号加密保存，另存 HMAC 用于唯一性查询；日志只显示脱敏号码。",
        "原始录音默认不落盘；只保存确认文本、评分、置信度、规则版本和模型版本。",
        "AI、短信、数据库和加密密钥只从环境变量读取。",
        "面向未成年人正式上线前，单独完成监护人同意、隐私政策和数据留存法务评估。",
    ):
        add_list_item(doc, item, bullet_num)

    doc.add_heading("8.3 异常降级", level=2)
    add_table(doc, ("异常", "系统行为"), (
        ("STT 低置信度", "展示转写并要求学生确认或修改。"),
        ("STT 超时", "重试一次，随后切换文字输入。"),
        ("AI 超时或 JSON 非法", "标记待评测并异步重试，最多 3 次。"),
        ("离线", "使用缓存词包和本地规则；疑难答案等待联网。"),
        ("重复同步", "按 event_id 返回已有处理结果，不重复累计。"),
        ("Redis 不可用", "验证码和限流请求失败关闭，不绕过安全控制。"),
        ("MariaDB 不可用", "写操作返回明确 503，不静默丢失数据。"),
    ), (2700, 6660), font_size=8.7)

    doc.add_heading("9. 部署、测试与验收", level=1)
    doc.add_heading("9.1 Docker Compose 交付", level=2)
    for item in (
        "web/nginx、api、worker、mariadb、redis 五类服务。",
        ".env.example、Alembic 迁移、Health Check、MariaDB 备份与恢复脚本。",
        "开发固定验证码和生产 SMS Provider 配置说明。",
        "结构化日志与 AI 调用量、Token、延迟、错误率、待处理任务指标。",
    ):
        add_list_item(doc, item, bullet_num)

    doc.add_heading("9.2 自动化测试", level=2)
    for item in (
        "Unit：文本规范化、评分规则、AI JSON、FSRS、Token 与幂等。",
        "Integration：真实 MariaDB/Redis，SMS/STT/AI 使用 Mock Provider。",
        "Frontend：闯关状态机、录音权限、文字回退、IndexedDB 队列。",
        "E2E：登录、今日任务、固定 5 词分页、两页 10 词结算和离线同步。",
        "Fixture：UI-06/UI-32 三种能力 Mock、UI-18 新学/复习遗忘口径、UI-27 累计 Mock 示例均必须可重现。",
        "真机：至少一台 Android Chrome 与一台 iPhone Safari。",
    ):
        add_list_item(doc, item, bullet_num)

    doc.add_page_break()
    doc.add_heading("9.3 量化验收", level=2)
    add_table(doc, ("指标", "门槛"), (
        ("前端 DEMO 界面/关键状态", "37 个全部通过"),
        ("闯关分页规则", "每页固定 5 词；两页固定 10 词"),
        ("UI-06/UI-32 能力 Mock", "离线语音/云端语音/离线文字全部通过"),
        ("UI-18 遗忘口径", "Wrong/Revealed 计入；Partial 不计入"),
        ("UI-27 累计 Mock", "236/10/4%；40/0/0%；今日 50；进度 13%"),
        ("人工标注中文答案测试集", "≥ 300 条"),
        ("Correct/Partial/Wrong 一致率", "≥ 95.00%"),
        ("错误答案被判为 Correct", "≤ 2.00%"),
        ("本地评分耗时 P95", "≤ 100ms"),
        ("普通 API 耗时 P95", "≤ 300ms"),
        ("云端语音 + AI 反馈 P95", "≤ 4.00s"),
        ("AI 触发率", "≤ 15.00%"),
        ("单次 AI 请求", "≤ 200 Tokens"),
        ("100 个离线事件同步重复计数", "0"),
    ), (6660, 2700))
    add_callout(doc, "验收结论", "前端 DEMO 已完成验收：37 个界面/关键状态、5 词分页、三种能力 Mock 和指定反馈统计均纳入自动化回归。产品化性能门槛仍需记录测试机器、网络与并发条件。", fill=AMBER_LIGHT, accent="7A5A00")

    doc.add_heading("9.4 后续产品化实施阶段", level=2)
    phase_num = add_numbering_definition(doc, fmt="decimal", text="%1.", left=540, hanging=270)
    phases = (
        "已完成：前端 DEMO、37 个界面/关键状态、5 词分页与指定 Mock 回归验收。",
        "工程骨架、容器、迁移与 CI。",
        "Auth、Token、短信 Adapter 和账号数据。",
        "词库模型、Excel 模板、Importer 和 500 词内容流程。",
        "今日队列、闯关状态机和 FSRS。",
        "文字评分、本地规则和人工标注测试集。",
        "录音、云端 STT 和设备能力检测。",
        "AI 疑难评分、缓存、后台任务和用量控制。",
        "离线同步、进度、PWA 安装和真机验收。",
        "备份恢复、可观测性、安全检查和部署文档。",
    )
    for item in phases:
        add_list_item(doc, item, phase_num)


def add_references(doc: Document, bullet_num: int) -> None:
    doc.add_heading("附录 A  设备侧语音能力参考", level=1)
    refs = (
        "Android SpeechRecognizer：https://developer.android.com/reference/android/speech/SpeechRecognizer.html",
        "Chrome 139 Release Notes：https://developer.chrome.com/release-notes/139",
        "MDN SpeechRecognition.processLocally：https://developer.mozilla.org/en-US/docs/Web/API/SpeechRecognition/processLocally",
        "Apple supportsOnDeviceRecognition：https://developer.apple.com/documentation/speech/sfspeechrecognizer/supportsondevicerecognition",
    )
    for item in refs:
        add_list_item(doc, item, bullet_num)
    add_callout(doc, "文档状态", "v1.2 已补齐 37 个界面/关键状态，并同步前端 DEMO 验收结果。后续以本文档作为产品化 API、真机语音与数据链路实施基线。")


def build_docx(output: Path) -> None:
    if len(INTERFACES) != 37:
        fail(f"Expected 37 interface specs, found {len(INTERFACES)}")
    if len({item.ui_id for item in INTERFACES}) != len(INTERFACES):
        fail("Duplicate interface IDs found")
    output.parent.mkdir(parents=True, exist_ok=True)
    doc = Document()
    bullet_num, decimal_num = configure_document(doc)
    doc.core_properties.title = "Word Quest 英文单词背诵 APP 产品与界面设计规格"
    doc.core_properties.subject = "全栈 MVP 产品、系统与 37 个界面/关键状态设计"
    doc.core_properties.author = "Word Quest Project"
    doc.core_properties.keywords = "Word Quest, PWA, 英文单词, AI评测, FSRS, 产品设计, 界面设计"

    with tempfile.TemporaryDirectory(prefix="word-quest-docx-") as tmp:
        tmp_dir = Path(tmp)
        nav_image = tmp_dir / "navigation-map.png"
        flow_image = tmp_dir / "learning-flow.png"
        build_navigation_diagram(nav_image)
        build_learning_flow_diagram(flow_image)
        add_cover(doc)
        add_document_navigation(doc, decimal_num)
        add_product_sections(doc, bullet_num, decimal_num, nav_image, flow_image)
        add_interface_inventory(doc)
        add_interface_details(doc)
        add_visual_section(doc, bullet_num)
        add_architecture_section(doc, bullet_num, decimal_num)
        add_ai_offline_section(doc, bullet_num, decimal_num)
        add_delivery_section(doc, bullet_num, decimal_num)
        add_references(doc, bullet_num)
        enforce_document_typography(doc)
        validate_document_contract(doc)
        doc.save(output)

    if not output.exists() or output.stat().st_size < 100_000:
        fail(f"DOCX output missing or unexpectedly small: {output}")


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output", type=Path, required=True, help="Destination DOCX path")
    return parser.parse_args()


def main() -> int:
    args = parse_args()
    try:
        build_docx(args.output.resolve())
    except Exception as exc:  # surface a concise, actionable build failure
        print(f"ERROR: {exc}", file=sys.stderr)
        return 1
    print(args.output.resolve())
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
