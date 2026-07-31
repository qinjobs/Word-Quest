# Word Quest 英文单词背诵 APP 设计说明

- 日期：2026-07-31
- 状态：书面设计已于 2026-07-31 通过复核，可进入实施
- 目标交付：可部署的全栈 MVP

## 1. 决策摘要

Word Quest 面向中小学生个人使用。首版采用 React PWA、FastAPI 模块化单体、MariaDB、Redis 和 Docker Compose，提供手机号登录、云同步、系统词库、自定义词单、每日任务、语音或文字作答、混合 AI 评分、FSRS 复习调度和学习进度。

核心学习闭环为：

1. 快速开始今日任务。
2. 看英文单词并说出中文词义。
3. 确认语音转写文本。
4. 本地规则优先评分，疑难答案调用云端 AI。
5. 将 Correct、Partial、Wrong 映射为 FSRS 的 Good、Hard、Again。
6. 错词短时回流，到期词优先进入后续复习。

视觉方向采用“单词闯关”：深绿色沉浸界面、明亮绿色主操作色、明确的关卡进度和结算反馈。游戏化只服务于持续学习，不引入排行榜、虚拟商城或好友 PK。

## 2. 目标与非目标

### 2.1 MVP 目标

- 中小学生可在手机浏览器中完成每日 2–4 分钟的背词关卡。
- 每关包含 10 个新词或待复习词，以英译汉语音作答为主要交互。
- 系统自动返回“正确、部分正确、错误”以及简短、可解释的反馈。
- 大多数评分在本地规则层完成；AI 触发率目标不超过 15.00%。
- 学习进度支持手机号账号云同步；当天词包和操作事件可缓存到本机。
- 提供 500 个自有释义的中小学核心种子词汇，并支持用户自定义添加。
- 使用 Docker Compose 在单机环境完成部署、迁移、健康检查、备份和恢复。

### 2.2 MVP 非目标

- 家长端、教师端和班级管理。
- 排行榜、好友 PK、虚拟商城和支付。
- 原生 iOS 或 Android APP。
- 所有手机上的通用离线语音识别保证。
- 复制商业教材、词典释义、例句或音频资源。
- 自建 GPU 推理集群或拆分微服务。

## 3. 用户与主要场景

### 3.1 目标用户

- 中小学生个人用户。
- 使用学生自有 Android 或 iPhone，设备和浏览器版本不可统一管理。
- 希望通过短时、连续的闯关任务完成新词学习和到期复习。

### 3.2 首次使用

1. 使用手机号和验证码登录。
2. 选择年级范围和每日目标词量。
3. 默认启用系统核心词单，也可进入词库页添加自定义词单。
4. 系统检测麦克风、网络和设备侧语音识别能力，显示当前设备状态：
   - 离线语音可用；
   - 仅在线语音；
   - 仅文字离线。

### 3.3 每日学习

1. 首页显示待学总数、新词数、待复习数和连续学习天数。
2. 用户点击唯一主操作“开始闯关”。
3. 系统优先加入到期复习词，再用新词补足每日目标。
4. 每 10 个词组成一关；本关错词可在后续关卡短时回流。
5. 完成后展示 Correct、Partial、Wrong 数量、用时和获得的 XP。

## 4. 信息架构与页面

固定底部导航包含四项：

| 页面 | 职责 |
| --- | --- |
| 今日 | 展示今日任务、连续天数和开始闯关按钮 |
| 词库 | 选择系统词单、查看词条和添加自定义词单 |
| 进度 | 展示掌握度、易错词、累计学习和连续学习天数 |
| 我的 | 管理每日词量、年级、手机号、设备能力和隐私设置 |

一次闯关包含六个界面状态：

1. 今日任务。
2. 英文单词与语音作答。
3. 语音转写确认及文字修改。
4. AI 评分反馈。
5. 下一个单词。
6. 本关结算。

作答页提供“不会，查看答案”。该操作直接记录为 Wrong，并映射到 FSRS Again。

### 4.1 完整界面清单

以下清单覆盖 MVP 的独立页面与会改变交互含义的关键界面状态。录音、转写、评测和反馈虽然共用闯关路由，但必须作为独立状态设计和验收。

| ID | 模块 | 界面或状态 | 路由或状态标识 | 主操作 |
| --- | --- | --- | --- | --- |
| UI-01 | 启动 | 应用启动与会话恢复 | `/` | 恢复会话或进入登录 |
| UI-02 | 登录 | 手机号输入 | `/login` | 获取验证码 |
| UI-03 | 登录 | 验证码校验 | `/login/verify` | 登录并继续 |
| UI-04 | 引导 | 年级选择 | `/onboarding/grade` | 保存年级范围 |
| UI-05 | 引导 | 每日词量设置 | `/onboarding/goal` | 保存每日目标 |
| UI-06 | 引导 | 设备能力检测 | `/onboarding/capabilities` | 完成麦克风与离线语音检测 |
| UI-07 | 今日 | 今日首页 | `/today` | 开始闯关 |
| UI-08 | 今日 | 本关预览 | `/learning/sessions/{id}/preview` | 进入本关 |
| UI-09 | 闯关 | 待作答 | `answer.idle` | 开始录音或切换文字输入 |
| UI-10 | 闯关 | 录音中 | `answer.recording` | 停止并提交录音 |
| UI-11 | 闯关 | 语音转写中 | `answer.transcribing` | 等待或取消 |
| UI-12 | 闯关 | 转写确认 | `answer.confirming` | 修改并确认中文文本 |
| UI-13 | 闯关 | 评分处理中 | `answer.evaluating` | 等待评分结果 |
| UI-14 | 闯关 | 正确反馈 | `feedback.correct` | 进入下一词 |
| UI-15 | 闯关 | 部分正确反馈 | `feedback.partial` | 查看缺失概念并继续 |
| UI-16 | 闯关 | 错误反馈 | `feedback.wrong` | 查看标准义并继续 |
| UI-17 | 闯关 | 不会/查看答案 | `feedback.revealed` | 记录 Again 并继续 |
| UI-18 | 结算 | 本关结算 | `/learning/sessions/{id}/result` | 返回今日或继续下一关 |
| UI-19 | 结算 | 今日任务完成 | `/today/completed` | 查看进度 |
| UI-20 | 词库 | 词库首页 | `/vocabulary` | 选择系统词单或自定义词单 |
| UI-21 | 词库 | 系统词单详情 | `/vocabulary/system/{id}` | 启用或停用词单 |
| UI-22 | 词库 | 自定义词单详情 | `/vocabulary/custom/{id}` | 管理词条 |
| UI-23 | 词库 | 新建/编辑自定义词单 | `/vocabulary/custom/edit` | 保存词单 |
| UI-24 | 词库 | 新增/编辑自定义单词 | `/vocabulary/custom/{id}/word/edit` | 生成评分规则草案 |
| UI-25 | 词库 | AI 评分规则审核 | `/vocabulary/custom/{id}/word/{wordId}/rubric` | 确认目标义项与规则 |
| UI-26 | 词库 | 单词详情 | `/words/{id}` | 查看义项、例句和学习状态 |
| UI-27 | 进度 | 进度总览 | `/progress` | 查看掌握度与连续学习 |
| UI-28 | 进度 | 易错词列表 | `/progress/mistakes` | 开始错词复习 |
| UI-29 | 进度 | 单词掌握详情 | `/progress/words/{id}` | 查看作答与复习历史 |
| UI-30 | 我的 | 个人设置首页 | `/me` | 进入具体设置 |
| UI-31 | 我的 | 学习设置 | `/me/learning` | 修改年级与每日词量 |
| UI-32 | 我的 | 语音与设备能力 | `/me/device` | 重新检测或下载语言包 |
| UI-33 | 我的 | 账号与安全 | `/me/account` | 更换手机号或退出登录 |
| UI-34 | 我的 | 隐私与数据 | `/me/privacy` | 查看数据说明或申请清除数据 |
| UI-35 | 全局 | 离线与同步中心 | `global.sync` | 查看待同步事件并重试 |
| UI-36 | 全局 | PWA 安装引导 | `/install` | 添加到主屏幕 |
| UI-37 | 全局 | 空状态、404 与可恢复错误 | `global.error` | 返回、刷新或重试 |

### 4.2 界面规格统一模板

每个界面在 Word 版设计文档中使用以下字段定义：

- **用途**：该界面解决的单一用户任务。
- **入口与出口**：允许进入的上游状态，以及成功、取消、失败时的下一状态。
- **核心内容**：标题、状态信息、表单、反馈和帮助信息。
- **主要交互**：唯一主操作、次要操作、禁止操作和手势约束。
- **数据与接口**：页面读取的数据、写操作和幂等要求。
- **异常与无障碍**：离线、权限拒绝、空数据、Provider 故障、键盘和屏幕阅读器要求。

### 4.3 全局界面规则

- 所有界面只能有一个视觉优先级最高的主操作。
- 触控目标不小于 44 x 44 CSS px；状态不能只依赖颜色表达。
- 录音、转写、评分和同步必须显示明确状态，禁止无反馈等待。
- 返回操作不得丢失已确认答案或已生成的 `event_id`。
- 网络、麦克风和设备侧 ASR 能力在运行时检测；不按机型硬编码判断。
- 所有写操作具备禁用态、防重复提交和可恢复错误提示。
- Correct、Partial、Wrong 的文案、图标和颜色在所有页面保持一致。
- 全局离线横幅不遮挡主操作；恢复联网后显示同步数量和最终结果。

## 5. 视觉与交互规范

### 5.1 视觉论点

深色、沉浸、进度驱动的单词闯关界面；使用深绿色作为主表面，荧光绿色作为唯一主强调色。整体有游戏反馈，但不使用幼稚插画、复杂道具或多色奖励系统。

### 5.2 内容计划

- 首页：今日任务、待学数量、关卡入口。
- 作答：英文单词、音标、发音按钮、麦克风或文字输入。
- 反馈：评分等级、命中的含义、缺失概念和标准释义。
- 结算：本关表现、用时、XP 和下一步动作。

### 5.3 交互论点

- 进入关卡时使用一次短促的进度点亮动画。
- 录音按钮根据空闲、录音、识别、确认四个状态做连续形变。
- Correct、Partial、Wrong 使用统一的结果揭示动画，时长短于 400ms。
- 所有动画遵循 `prefers-reduced-motion`，不可阻塞下一步操作。

## 6. 系统架构

```mermaid
flowchart LR
    PWA[React PWA] --> N[Nginx]
    N --> API[FastAPI 模块化单体]
    API --> DB[(MariaDB)]
    API --> R[(Redis)]
    API --> SMS[SMS Provider Adapter]
    API --> AI[AI Provider Adapter]
    W[Worker 同代码镜像] --> DB
    W --> AI
```

### 6.1 前端

- React PWA 负责页面、闯关状态机、能力检测和离线事件队列。
- Service Worker 缓存应用壳、静态资源和当天词包。
- IndexedDB 保存当天任务、待同步事件、评分规则和评测缓存。
- 单词发音优先使用浏览器 SpeechSynthesis；失败时显示“当前设备暂不支持发音”。

### 6.2 FastAPI 模块

| 模块 | 职责 |
| --- | --- |
| Auth | 验证码、Token、设备会话和注销 |
| Vocabulary | 单词、目标义项、词单和导入 |
| Speech | 云端 STT Provider Adapter |
| Evaluator | 文本规范化、本地规则和 AI 疑难判定 |
| Learning | 今日队列、关卡和作答事件 |
| Review | FSRS 状态与下次复习时间 |
| Progress | 掌握度、连续天数和 XP |
| Sync | 离线事件同步、幂等和冲突处理 |

### 6.3 基础设施

- MariaDB：持久化账号、词库、评分规则、学习状态、作答和后台任务。
- Redis：验证码、限流、短期锁和评分缓存。
- Worker：与 API 使用同一代码和镜像，轮询 MariaDB 中的待处理 AI 任务并执行有限重试。
- Nginx：提供 PWA 静态资源、TLS 终止和 `/api` 反向代理。
- 首版不引入独立消息队列；失败任务以 MariaDB 表持久化。

## 7. 手机号登录与会话

### 7.1 开发与生产

- 开发环境使用固定验证码，但仅在明确的开发配置下启用。
- 生产环境通过 SMS Adapter 接入供应商，密钥由环境变量注入。
- 发送验证码时不暴露手机号是否已注册。

### 7.2 安全限制

- 验证码 60 秒后可重发。
- 每手机号每小时最多发送 5 次，并叠加 IP 和设备级限流。
- Access Token 有效期为 15 分钟。
- Refresh Token 有效期为 30 天，每次使用后轮换，服务端可撤销。
- 手机号密文用于显示，HMAC 用于唯一性查询；日志只显示脱敏号码。

## 8. 语音能力与离线边界

### 8.1 设备能力链

客户端按以下顺序选择作答方式：

1. 浏览器支持设备侧语音识别，且中文语言包可用：离线语音转写。
2. 设备侧语音不可用但网络正常：录制 1–5 秒短音频并调用云端 STT。
3. 离线且设备侧语音不可用：切换中文键盘输入。

Android Chrome 的 on-device Web Speech API 必须在运行时检测，不能按机型推断。iPhone PWA 不承诺离线语音；未来如需要稳定调用 Apple Speech Framework，应作为原生 Wrapper 的独立迭代。

### 8.2 离线评分

- 标准义、同义词、核心概念和冲突概念随当天词包下发。
- 本地规则能够明确判断时立即返回结果并写入离线事件。
- 低置信结果标记为“待联网复核”，不猜测、不直接改变服务端 FSRS 状态。
- 恢复网络后批量同步；服务端根据 `event_id` 幂等去重。

### 8.3 隐私

- 原始录音只用于当次转写，默认不落盘、不长期保存。
- 服务端保存学生确认后的文本、评分、置信度、规则版本和模型版本。
- 首版不收集真实姓名、学校、精确位置和通讯录。

## 9. 混合 AI 评分

### 9.1 评分对象

评分对象是 `word + target_sense + rubric_version`，不是孤立单词。多义词的不同目标义项使用独立 `sense_key`，例如：

```text
bank#financial -> 银行
bank#river     -> 河岸
```

### 9.2 判定顺序

1. 规范化确认文本：去除标点和语气词，完成繁简转换，但保留否定表达。
2. 检查标准义、可接受同义表达和 required concepts。
3. 检查 conflict concepts，避免将反义或冲突答案判为正确。
4. 本地置信度足够时返回 Correct、Partial 或 Wrong。
5. 仅低置信答案调用 AI Provider。

### 9.3 AI 输入输出约束

- 仅发送单词、目标评分规则和不超过 50 个汉字的确认答案。
- 单次 AI 请求总量限制为 200 Tokens。
- AI 触发率目标不超过 15.00%。
- 使用 `word_id + rubric_version + answer_hash` 缓存相同评测。
- AI 只允许返回以下结构：

```json
{
  "grade": "correct",
  "confidence": 0.96,
  "matched_concepts": ["好奇"],
  "missing_concepts": [],
  "feedback": "回答包含本轮要求的核心含义。"
}
```

服务端必须校验枚举、置信度范围、数组大小和反馈长度。AI 不直接修改 FSRS 状态。

### 9.4 评分到复习的映射

| 评分 | 含义 | FSRS Rating |
| --- | --- | --- |
| Correct | 核心义项完整且无冲突 | Good |
| Partial | 相关但缺少本轮要求的核心概念 | Hard |
| Wrong | 无关、相反或主动选择不会 | Again |

## 10. 数据模型

| 实体 | 关键内容 |
| --- | --- |
| User | 手机号密文/HMAC、年级、每日词量、时区 |
| RefreshToken | Token Hash、设备、到期和撤销状态 |
| Word | 拼写、音标、词性和自有例句 |
| MeaningRubric | `sense_key`、标准义、同义表达、核心概念、冲突概念、版本 |
| WordList | 系统词单或用户自定义词单 |
| LearningItem | `word + target_sense + rubric_version` |
| UserWordState | FSRS 状态、到期时间和累计表现 |
| LearningSession | 一次 10 词闯关和结算信息 |
| AnswerAttempt | 确认文本、判定、置信度、原因和模型版本 |
| SyncEvent | `event_id`、设备、客户端顺序、重试和处理状态 |
| EvaluationCache | 答案 Hash、评分规则版本和缓存结果 |
| AIJob | 疑难评分任务、重试次数、下一次执行时间和最终状态 |

所有业务查询从认证 Token 获取 `user_id`，客户端不得指定其他用户身份。

## 11. 每日队列与复习调度

1. 按 `due_at` 升序读取到期复习词，逾期词优先。
2. 使用今日新词补足用户设置的每日目标。
3. 每 10 个词组成一关，新词与复习词穿插，避免连续难词。
4. Wrong 词可在后续关卡短时回流。
5. 服务端是 FSRS 状态和调度时间的权威来源；客户端只缓存展示和待同步事件。
6. 同一 `event_id` 只允许更新一次 XP、进度和复习状态。

## 12. 500 词内容包与导入

### 12.1 内容包结构

`core-500-v1.xlsx` 包含三个 Sheet：

| Sheet | 关键字段 |
| --- | --- |
| words | `word_id`、`lemma`、`ipa`、`part_of_speech`、英文例句、中文例句 |
| meanings | `word_id`、`sense_key`、中文释义、同义表达、核心概念、冲突概念、规则版本、审核状态 |
| list_items | `list_key`、`word_id`、`sense_key`、年级范围、难度、排序 |

### 12.2 内容生产

1. 选择 500 个中小学核心词条，并记录选词来源。
2. AI 可生成原创释义、例句和评分规则草案。
3. 人工审核词性、义项、例句、同义表达和冲突概念。
4. 仅 `review_status=approved` 的记录允许进入正式词库。
5. 不直接复制商业教材、词典释义、例句或音频。

### 12.3 CLI 合约

```bash
docker compose exec api python -m app.cli.vocabulary import \
  --file /app/data/core-500-v1.xlsx \
  --list-key core-500-v1 \
  --dry-run

docker compose exec api python -m app.cli.vocabulary import \
  --file /app/data/core-500-v1.xlsx \
  --list-key core-500-v1 \
  --commit
```

Importer 必须：

- 精确校验 500 个 `list_items`。
- 拒绝空释义、非法词性、重复 `word + sense_key` 和未审核内容。
- 使用内容 Hash 幂等导入，重复执行不产生重复数据。
- 更新已有版本前生成 Markdown Diff 报告。
- 使用单一数据库事务，任意一行失败则整批回滚。

## 13. API 边界

首版提供以下 API 资源：

- `/auth/sms/request`、`/auth/sms/verify`、`/auth/refresh`、`/auth/logout`
- `/profile`
- `/word-lists`、`/word-lists/{id}/items`
- `/learning/today`、`/learning/sessions`
- `/speech/transcriptions`
- `/evaluations`
- `/sync/events`
- `/progress/summary`、`/progress/mistakes`

所有写接口使用参数化数据库访问、输入长度限制、结构校验和统一错误码。客户端重试的写请求必须携带幂等键。

## 14. 异常处理与降级

| 异常 | 行为 |
| --- | --- |
| STT 低置信度 | 展示转写并要求学生确认或修改 |
| STT 超时 | 重试一次，随后切换文字输入 |
| AI 超时或 JSON 非法 | 标记待评测并异步重试，最多 3 次 |
| 离线 | 使用缓存词包和本地规则；疑难答案等待联网 |
| 重复同步 | 根据 `event_id` 返回已有处理结果 |
| Redis 不可用 | 验证码和限流相关请求失败关闭，不绕过安全控制 |
| MariaDB 不可用 | 写操作返回明确的 503，不静默丢失数据 |
| 自定义词 AI 生成失败 | 允许用户手动填写目标词义，不创建未审核规则 |

## 15. 安全与隐私

- 音频格式、时长和体积使用白名单与硬限制；录音最长 5 秒。
- 学生确认文本最长 50 个汉字，避免异常输入和提示注入。
- AI、短信、数据库和加密密钥只从环境变量读取。
- 认证、数据隔离、Token 轮换、验证码限流和日志脱敏必须进入自动化测试。
- 面向未成年人正式上线前，单独完成监护人同意、隐私政策、数据留存和适用法规的法务评估。

## 16. 部署与运维

Docker Compose 包含：

- `web`：构建并由 Nginx 提供 React PWA。
- `api`：FastAPI HTTP 服务。
- `worker`：同代码镜像的持久任务处理进程。
- `mariadb`：业务数据库和持久卷。
- `redis`：验证码、限流、锁和缓存。

交付内容包括：

- `.env.example`，不包含真实密钥。
- Alembic 数据库迁移。
- 容器 Health Check。
- MariaDB 备份和恢复脚本。
- 开发固定验证码配置和生产 SMS Adapter 配置说明。
- 结构化日志，记录 `request_id`、脱敏用户标识、Provider、耗时和结果状态。
- AI 调用量、触发率、Token、延迟、错误率和待处理任务数量指标。

## 17. 测试与验收

### 17.1 自动化测试

- Unit Test：文本规范化、评分规则、AI JSON 校验、FSRS 映射、Token 轮换和幂等处理。
- Integration Test：真实 MariaDB/Redis 容器，SMS、STT、AI 使用 Mock Provider。
- Frontend Test：闯关状态机、录音权限、文字回退和 IndexedDB 离线队列。
- E2E Test：登录、今日任务、回答、评分、结算和离线同步。
- 真机验收：至少一台 Android Chrome 和一台 iPhone Safari，记录设备能力矩阵。

### 17.2 量化门槛

| 指标 | 验收值 |
| --- | ---: |
| 人工标注中文答案测试集 | ≥ 300 条 |
| Correct/Partial/Wrong 三分类一致率 | ≥ 95.00% |
| 错误答案被判为 Correct | ≤ 2.00% |
| 本地评分耗时 P95 | ≤ 100ms |
| 普通 API 耗时 P95 | ≤ 300ms |
| 云端语音加 AI 反馈耗时 P95 | ≤ 4.00s |
| AI 触发率 | ≤ 15.00% |
| 单次 AI 请求 | ≤ 200 Tokens |
| 100 个离线事件同步后的重复计数 | 0 |

性能门槛必须在交付时记录测试机器、网络和并发条件，不能脱离环境声明。

## 18. 风险与控制

| 风险 | 控制措施 |
| --- | --- |
| 不同设备离线 ASR 能力不一致 | 运行时检测、明确状态、云端 STT 和文字输入降级 |
| 中文语义评分误判 | 人工标注测试集、规则优先、AI 结构化输出、错误判正确比例门槛 |
| AI 或 STT 成本失控 | 触发率、Token、时长、并发和每日额度限制；相同答案缓存 |
| AI Provider 延迟或故障 | Adapter、超时、有限重试、待评测状态和可替换 Provider |
| 词库内容错误或侵权 | 原创释义与例句、人工审核、来源与版本记录、禁止复制商业内容 |
| 离线事件重复或乱序 | 唯一 event_id、客户端顺序、服务端幂等和事务处理 |
| 未成年人隐私风险 | 最小化收集、录音不落盘、日志脱敏、上线前法务评估 |

## 19. 实施边界

实现计划应拆为可独立验证的阶段：

1. 工程骨架、容器、迁移与 CI。
2. Auth、Token、短信 Adapter 和账号数据。
3. 词库数据模型、Excel 模板、Importer 和 500 词内容流程。
4. 今日队列、闯关状态机和 FSRS。
5. 文字评分、本地规则和评测测试集。
6. 录音、云端 STT 和设备能力检测。
7. AI 疑难评分、缓存、后台任务和用量控制。
8. 离线同步、进度页、PWA 安装和真机验收。
9. 备份恢复、可观测性、安全检查和部署文档。

每个阶段必须在合并前通过对应的 Unit、Integration 或 E2E 测试，不允许以手工演示替代关键数据一致性验证。

## 20. 设备侧语音能力参考

- [Android SpeechRecognizer](https://developer.android.com/reference/android/speech/SpeechRecognizer.html)：设备侧识别能力检测、创建和模型下载接口。
- [Chrome 139 Release Notes](https://developer.chrome.com/release-notes/139)：Web Speech API 的 on-device speech recognition 能力。
- [MDN SpeechRecognition.processLocally](https://developer.mozilla.org/en-US/docs/Web/API/SpeechRecognition/processLocally)：浏览器本地处理开关及实验性状态。
- [Apple supportsOnDeviceRecognition](https://developer.apple.com/documentation/speech/sfspeechrecognizer/supportsondevicerecognition)：原生 iOS Speech Framework 的设备侧能力检测。
