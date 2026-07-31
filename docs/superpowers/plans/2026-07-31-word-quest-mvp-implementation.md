# Word Quest MVP Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 交付一个可通过 Docker Compose 部署的英文单词背诵 PWA，完整实现手机号登录、500 词导入、每日闯关、英译汉混合评分、FSRS 复习、设备能力检测、离线同步、进度与设置页面。

**Architecture:** 采用 React PWA + FastAPI 模块化单体 + MariaDB + Redis。服务端是用户、词库、评分结果和 FSRS 状态的权威来源；浏览器通过 IndexedDB 缓存当天词包和幂等事件，在离线状态执行确定性本地评分，恢复网络后按 `event_id` 同步。SMS、STT、AI 都通过 Provider Adapter 隔离，开发和测试使用 Mock Provider，生产密钥仅从环境变量读取。

**Tech Stack:** Python 3.12、FastAPI、Pydantic v2、SQLAlchemy 2、Alembic、MariaDB、Redis、PyJWT、cryptography、pytest；React、TypeScript、Vite、React Router、TanStack Query、XState、Dexie、vite-plugin-pwa、Vitest、Testing Library、MSW、Playwright；Docker Compose、Nginx、GitHub Actions。

---

## 0. 固定目录与职责

```text
.
├── .github/workflows/ci.yml               # 后端、前端和 E2E CI
├── .env.example                           # 无真实密钥的配置合同
├── compose.yaml                           # web/api/worker/mariadb/redis
├── Makefile                               # 开发、测试、迁移、导入、备份入口
├── backend/
│   ├── pyproject.toml                     # Python 依赖与 pytest/ruff 配置
│   ├── alembic.ini
│   ├── alembic/                           # MariaDB schema migrations
│   ├── app/
│   │   ├── main.py                        # FastAPI 组装，不放业务逻辑
│   │   ├── core/                          # 配置、安全、错误、日志、指标
│   │   ├── db/                            # engine/session/base/model registry
│   │   ├── modules/
│   │   │   ├── auth/                      # OTP、Token、设备会话
│   │   │   ├── vocabulary/                # Word、MeaningRubric、WordList、Importer
│   │   │   ├── evaluation/                # 规范化、本地规则、AI Adapter、缓存
│   │   │   ├── learning/                  # 今日队列、Session、Attempt、FSRS
│   │   │   ├── speech/                    # 云 STT Adapter
│   │   │   ├── sync/                      # 离线事件幂等处理
│   │   │   └── progress/                  # 进度和易错词查询
│   │   ├── cli/vocabulary.py              # Excel dry-run/commit 导入命令
│   │   └── worker.py                      # MariaDB 持久任务轮询器
│   └── tests/                              # unit/integration/contract
├── frontend/
│   ├── src/
│   │   ├── app/                           # Router、Provider、全局错误边界
│   │   ├── api/                           # OpenAPI 生成类型和 HTTP client
│   │   ├── features/auth/                 # UI-01..UI-06
│   │   ├── features/today/                # UI-07..UI-08、UI-19
│   │   ├── features/learning/             # UI-09..UI-18
│   │   ├── features/vocabulary/           # UI-20..UI-26
│   │   ├── features/progress/             # UI-27..UI-29
│   │   ├── features/settings/             # UI-30..UI-34
│   │   ├── features/offline/              # UI-35、事件队列、同步
│   │   ├── features/install/              # UI-36
│   │   ├── shared/                        # Button、ResultBadge、错误/空状态 UI-37
│   │   └── styles/                        # 设计 Token、动效、无障碍
│   └── tests/
├── data/
│   ├── core-500-v1.xlsx                   # 审核后的 500 词正式内容包
│   └── evaluation-golden-v1.jsonl         # ≥300 条人工标注评分集
├── e2e/                                   # Playwright 主闭环与离线测试
├── infra/nginx/default.conf               # PWA 静态托管和 /api 代理
├── scripts/backup-mariadb.sh               # 一致性备份
├── scripts/restore-mariadb.sh              # 显式确认后恢复
└── docs/runbook.md                         # 部署、迁移、回滚、真机矩阵
```

实现约束：模块只能通过 service/DTO 调用，不跨模块直接 import repository；所有写请求使用事务和幂等键；数据库查询使用 SQLAlchemy 参数绑定；任何 Adapter 失败都返回领域错误，不吞异常。

### 0.1 固定 API 合同

| Method | Path | 任务 | 写入保护 |
| --- | --- | --- | --- |
| POST | `/api/auth/sms/request` | Task 4 | 手机号/IP/设备限流 |
| POST | `/api/auth/sms/verify` | Task 4 | OTP 单次消费 |
| POST | `/api/auth/refresh` | Task 4 | Refresh Token 轮换 |
| POST | `/api/auth/logout` | Task 4 | 撤销当前设备 Token |
| GET/PATCH | `/api/profile` | Task 10 | Token user + 乐观并发版本 |
| GET/POST | `/api/word-lists` | Task 5 | 自定义词单写入使用 Idempotency-Key |
| GET/PATCH/DELETE | `/api/word-lists/{id}` | Task 5 | 所有权校验、软删除 |
| GET/POST | `/api/word-lists/{id}/items` | Task 5 | rubric 已审核才能启用 |
| GET | `/api/words/{id}` | Task 5 | 只返回授权词单或系统词条 |
| GET | `/api/learning/today` | Task 8 | 服务端权威队列 |
| POST | `/api/learning/sessions` | Task 8 | Idempotency-Key |
| POST | `/api/learning/sessions/{id}/answers` | Task 8 | event_id 幂等事务 |
| GET | `/api/learning/sessions/{id}/result` | Task 8 | Session 所有权校验 |
| POST | `/api/speech/transcriptions` | Task 9 | 5 秒/体积/MIME 限制 |
| POST | `/api/evaluations` | Task 7 | rubric 版本 + answer Hash 缓存 |
| POST | `/api/sync/events` | Task 10 | user_id + event_id unique |
| GET | `/api/progress/summary` | Task 10 | Token user |
| GET | `/api/progress/mistakes` | Task 10 | Token user + 分页 |

所有错误统一返回 `{"error":{"code":"STABLE_CODE","message":"面向用户的中文信息","request_id":"...","retryable":false}}`；HTTP client 只依赖 `code` 和 `retryable`，不得解析自然语言判断分支。

## Task 1: 建立可重复运行的工程骨架

**Files:**
- Create: `.editorconfig`
- Create: `.env.example`
- Create: `Makefile`
- Create: `backend/pyproject.toml`
- Create: `backend/app/__init__.py`
- Create: `frontend/package.json`
- Create: `frontend/tsconfig.json`
- Create: `frontend/vite.config.ts`
- Create: `.github/workflows/ci.yml`

- [ ] **Step 1: 建立后端依赖合同并安装测试工具**

Create `backend/pyproject.toml`:

```toml
[build-system]
requires = ["setuptools>=75"]
build-backend = "setuptools.build_meta"

[project]
name = "word-quest-api"
version = "0.1.0"
requires-python = ">=3.12,<3.13"
dependencies = [
  "alembic>=1.13,<2",
  "asyncmy>=0.2,<1",
  "cryptography>=43,<46",
  "fastapi>=0.115,<1",
  "fsrs>=5,<7",
  "httpx>=0.27,<1",
  "opencc-python-reimplemented>=0.1.7,<1",
  "openpyxl>=3.1,<4",
  "phonenumbers>=8.13,<10",
  "prometheus-client>=0.21,<1",
  "pydantic-settings>=2.6,<3",
  "pyjwt[crypto]>=2.10,<3",
  "python-multipart>=0.0.12,<1",
  "redis>=5,<7",
  "sqlalchemy[asyncio]>=2.0,<3",
  "structlog>=24,<27",
  "uvicorn[standard]>=0.32,<1",
]

[project.optional-dependencies]
dev = [
  "pytest>=8,<9",
  "pytest-asyncio>=0.24,<1",
  "pytest-cov>=6,<8",
  "respx>=0.22,<1",
  "ruff>=0.8,<1",
]

[tool.setuptools.packages.find]
where = ["."]
include = ["app*"]

[tool.pytest.ini_options]
asyncio_mode = "auto"
testpaths = ["tests"]

[tool.ruff]
line-length = 100
target-version = "py312"
```

Run: `python3.12 -m venv .venv && .venv/bin/pip install -e './backend[dev]'`

Expected: 安装成功，`.venv/bin/python -m pytest --version` 返回 pytest 版本。

- [ ] **Step 2: 写工程结构失败测试**

Create `backend/tests/test_project_contract.py`:

```python
from pathlib import Path


def test_required_project_files_exist() -> None:
    root = Path(__file__).resolve().parents[2]
    required = (
        root / ".env.example",
        root / ".github" / "workflows" / "ci.yml",
        root / "frontend" / "package.json",
        root / "frontend" / "vite.config.ts",
    )
    assert not [str(path) for path in required if not path.exists()]
```

- [ ] **Step 3: 运行测试并确认按预期失败**

Run: `.venv/bin/python -m pytest backend/tests/test_project_contract.py -v`

Expected: FAIL，缺少 `.env.example`、前端配置或 CI 文件。

- [ ] **Step 4: 建立前端依赖合同**

Create `frontend/package.json`:

```json
{
  "name": "word-quest-web",
  "private": true,
  "type": "module",
  "scripts": {
    "dev": "vite --host 0.0.0.0",
    "build": "tsc -b && vite build",
    "test": "vitest run",
    "test:watch": "vitest",
    "lint": "eslint .",
    "typecheck": "tsc -b --pretty false"
  },
  "dependencies": {
    "@tanstack/react-query": "^5.0.0",
    "@xstate/react": "^5.0.0",
    "dexie": "^4.0.0",
    "react": "^19.0.0",
    "react-dom": "^19.0.0",
    "react-router": "^7.0.0",
    "xstate": "^5.0.0"
  },
  "devDependencies": {
    "@playwright/test": "^1.50.0",
    "@testing-library/jest-dom": "^6.0.0",
    "@testing-library/react": "^16.0.0",
    "@testing-library/user-event": "^14.0.0",
    "@vitejs/plugin-react": "^4.0.0",
    "eslint": "^9.0.0",
    "fake-indexeddb": "^6.0.0",
    "jsdom": "^25.0.0",
    "msw": "^2.0.0",
    "typescript": "^5.7.0",
    "typescript-eslint": "^8.0.0",
    "vite": "^6.0.0",
    "vite-plugin-pwa": "^0.21.0",
    "vitest": "^2.0.0"
  }
}
```

执行时运行 `npm install` 并提交生成的 `package-lock.json`；若最新兼容版本已跨主版本，只允许在测试通过后单独升级，不在功能提交中混入升级。

- [ ] **Step 5: 建立 TypeScript、Vite 和环境变量合同**

Create `frontend/tsconfig.json`:

```json
{
  "compilerOptions": {
    "target": "ES2022",
    "useDefineForClassFields": true,
    "lib": ["ES2022", "DOM", "DOM.Iterable"],
    "module": "ESNext",
    "moduleResolution": "Bundler",
    "allowImportingTsExtensions": false,
    "resolveJsonModule": true,
    "isolatedModules": true,
    "noEmit": true,
    "jsx": "react-jsx",
    "strict": true,
    "noUncheckedIndexedAccess": true,
    "types": ["vitest/globals", "@testing-library/jest-dom"]
  },
  "include": ["src", "tests", "vite.config.ts"]
}
```

Create `frontend/vite.config.ts`:

```ts
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";
import { VitePWA } from "vite-plugin-pwa";

export default defineConfig({
  plugins: [
    react(),
    VitePWA({ registerType: "prompt", manifest: { name: "Word Quest", short_name: "WordQuest" } }),
  ],
  test: { environment: "jsdom", setupFiles: ["./src/test/setup.ts"] },
});
```

Create `.env.example` with names only and non-secret development placeholders:

```dotenv
ENVIRONMENT=development
DATABASE_URL=mysql+asyncmy://wordquest:change-me@mariadb:3306/wordquest
REDIS_URL=redis://redis:6379/0
JWT_SIGNING_KEY=replace-with-at-least-64-random-characters
PHONE_ENCRYPTION_KEY=replace-with-32-byte-base64-key
PHONE_HMAC_KEY=replace-with-random-secret
DEV_FIXED_OTP=123456
SMS_PROVIDER=mock
STT_PROVIDER=mock
AI_PROVIDER=mock
```

- [ ] **Step 6: 提供统一入口和最小 CI**

Create `Makefile`:

```makefile
.PHONY: install test lint up down migrate
install:
	python3 -m pip install -e './backend[dev]'
	cd frontend && npm ci
test:
	python3 -m pytest backend/tests -q
	cd frontend && npm test
lint:
	python3 -m ruff check backend
	cd frontend && npm run typecheck
up:
	docker compose up -d --build
down:
	docker compose down
migrate:
	docker compose exec api alembic upgrade head
```

Create `.github/workflows/ci.yml`:

```yaml
name: ci
on:
  pull_request:
  push:
    branches: [main]
jobs:
  test:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-python@v5
        with: { python-version: "3.12", cache: pip }
      - uses: actions/setup-node@v4
        with: { node-version: "22", cache: npm, cache-dependency-path: frontend/package-lock.json }
      - run: python -m pip install -e './backend[dev]'
      - run: python -m pytest backend/tests -q
      - run: npm ci
        working-directory: frontend
      - run: npm test
        working-directory: frontend
      - run: npm run typecheck
        working-directory: frontend
```

Create `.editorconfig` with UTF-8、LF、final newline and 4-space Python/2-space TS indentation. Create empty `backend/app/__init__.py` and `frontend/src/test/setup.ts` containing `import "@testing-library/jest-dom/vitest";`.

- [ ] **Step 7: 安装并验证工程骨架**

Run: `cd frontend && npm install && cd .. && make test && make lint`

Expected: PASS，命令退出码均为 0。

- [ ] **Step 8: 提交工程骨架**

```bash
git add .editorconfig .env.example Makefile backend frontend .github
git commit -m "chore: scaffold Word Quest workspace"
```

## Task 2: Docker Compose、配置和健康检查

**Files:**
- Create: `compose.yaml`
- Create: `backend/Dockerfile`
- Create: `frontend/Dockerfile`
- Create: `infra/nginx/default.conf`
- Create: `backend/app/core/config.py`
- Create: `backend/app/main.py`
- Test: `backend/tests/unit/core/test_config.py`
- Test: `backend/tests/integration/test_health.py`

- [ ] **Step 1: 写配置失败测试**

```python
import pytest
from pydantic import ValidationError

from app.core.config import Settings


def test_production_rejects_dev_otp() -> None:
    with pytest.raises(ValidationError):
        Settings(
            environment="production",
            database_url="mysql+asyncmy://u:p@db/wordquest",
            redis_url="redis://redis:6379/0",
            jwt_signing_key="x" * 64,
            phone_encryption_key="x" * 32,
            phone_hmac_key="x" * 32,
            dev_fixed_otp="123456",
        )
```

- [ ] **Step 2: 运行配置测试并确认失败**

Run: `pytest backend/tests/unit/core/test_config.py -v`

Expected: FAIL，`Settings` 尚未定义。

- [ ] **Step 3: 实现强类型配置与生产保护**

```python
from typing import Literal

from pydantic import model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", extra="ignore")

    environment: Literal["development", "test", "production"] = "development"
    database_url: str
    redis_url: str
    jwt_signing_key: str
    phone_encryption_key: str
    phone_hmac_key: str
    dev_fixed_otp: str | None = None

    @model_validator(mode="after")
    def reject_unsafe_production_config(self) -> "Settings":
        if self.environment == "production" and self.dev_fixed_otp:
            raise ValueError("DEV_FIXED_OTP is forbidden in production")
        return self
```

- [ ] **Step 4: 写并实现分层健康检查**

`GET /api/health/live` 只证明进程存活；`GET /api/health/ready` 必须分别探测 MariaDB 和 Redis，任一不可用返回 HTTP 503 和明确组件状态：

```json
{"status":"unready","components":{"database":"up","redis":"down"}}
```

Test command: `pytest backend/tests/integration/test_health.py -v`

Expected: PASS；关闭 Redis 后 readiness 返回 503，liveness 仍返回 200。

- [ ] **Step 5: 组装五服务 Compose**

Create `compose.yaml`；生产部署时通过单独的 override/secret store 替换 `.env`，仓库内不得保存实际值：

```yaml
services:
  mariadb:
    image: mariadb:11.4
    environment:
      MARIADB_DATABASE: wordquest
      MARIADB_USER: wordquest
      MARIADB_PASSWORD: ${MARIADB_PASSWORD:?required}
      MARIADB_ROOT_PASSWORD: ${MARIADB_ROOT_PASSWORD:?required}
    volumes: [mariadb-data:/var/lib/mysql]
    healthcheck:
      test: [CMD, healthcheck.sh, --connect, --innodb_initialized]
      interval: 5s
      timeout: 3s
      retries: 20
  redis:
    image: redis:7.4-alpine
    command: [redis-server, --appendonly, "yes"]
    volumes: [redis-data:/data]
    healthcheck:
      test: [CMD, redis-cli, ping]
      interval: 5s
      timeout: 3s
      retries: 20
  api:
    build: ./backend
    env_file: .env
    command: [uvicorn, app.main:app, --host, 0.0.0.0, --port, "8000"]
    volumes: [./data:/app/data:ro]
    depends_on:
      mariadb: { condition: service_healthy }
      redis: { condition: service_healthy }
    healthcheck:
      test: [CMD, python, -c, "import urllib.request; urllib.request.urlopen('http://127.0.0.1:8000/api/health/ready')"]
      interval: 10s
      timeout: 5s
      retries: 10
  worker:
    build: ./backend
    env_file: .env
    command: [python, -m, app.worker]
    depends_on:
      mariadb: { condition: service_healthy }
      redis: { condition: service_healthy }
  web:
    build: ./frontend
    ports: ["8080:8080"]
    depends_on:
      api: { condition: service_healthy }
volumes:
  mariadb-data:
  redis-data:
```

Create `backend/Dockerfile`:

```dockerfile
FROM python:3.12-slim
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1
RUN useradd --create-home --uid 10001 appuser
WORKDIR /app
COPY pyproject.toml ./
COPY app ./app
COPY alembic.ini ./
COPY alembic ./alembic
RUN pip install --no-cache-dir .
USER appuser
```

Create `frontend/Dockerfile` and `infra/nginx/default.conf` as a two-stage build: Node 22 runs `npm ci && npm run build`；Nginx unprivileged serves `/usr/share/nginx/html` on 8080，`/api/` proxies to `http://api:8000`，unknown non-asset routes fall back to `/index.html`，hashed assets receive immutable cache headers，`service-worker.js` and `index.html` use `no-cache`。

Run: `docker compose config && docker compose up -d --build && docker compose ps`

Expected: 配置合法，五个服务均为 running/healthy，`curl -fsS http://localhost:8080/api/health/ready` 返回 200。

- [ ] **Step 6: 提交基础设施**

```bash
git add compose.yaml backend/Dockerfile frontend/Dockerfile infra backend/app/core backend/app/main.py backend/tests
git commit -m "feat: add container runtime and health checks"
```

## Task 3: 数据库基础、事务边界和首个迁移

**Files:**
- Create: `backend/app/db/base.py`
- Create: `backend/app/db/session.py`
- Create: `backend/app/db/models.py`
- Create: `backend/app/modules/auth/models.py`
- Create: `backend/app/modules/vocabulary/models.py`
- Create: `backend/app/modules/evaluation/models.py`
- Create: `backend/app/modules/learning/models.py`
- Create: `backend/app/modules/sync/models.py`
- Create: `backend/alembic/env.py`
- Create: `backend/alembic/versions/0001_initial_schema.py`
- Test: `backend/tests/integration/db/test_schema.py`

- [ ] **Step 1: 写 schema 合同测试**

```python
from sqlalchemy import inspect


def test_initial_schema_has_required_tables(sync_engine) -> None:
    tables = set(inspect(sync_engine).get_table_names())
    assert {
        "users", "refresh_tokens", "words", "meaning_rubrics", "word_lists",
        "word_list_items", "user_word_states", "learning_sessions",
        "answer_attempts", "sync_events", "evaluation_cache", "ai_jobs",
    } <= tables
```

- [ ] **Step 2: 运行迁移测试并确认失败**

Run: `pytest backend/tests/integration/db/test_schema.py -v`

Expected: FAIL，所需表不存在。

- [ ] **Step 3: 实现 Base、ID 和时间规范**

所有业务主键使用 UUIDv7 字符串或二进制 UUID；所有时间以 UTC 存储；模型统一带 `created_at`、`updated_at`；枚举存稳定字符串，不存 Python ordinal。Repository 写操作接收外部 `AsyncSession`，禁止内部自行 commit：

```python
class UnitOfWork:
    def __init__(self, session_factory):
        self._factory = session_factory

    async def __aenter__(self):
        self.session = self._factory()
        return self

    async def __aexit__(self, exc_type, exc, tb):
        if exc is None:
            await self.session.commit()
        else:
            await self.session.rollback()
        await self.session.close()
```

- [ ] **Step 4: 创建初始迁移和唯一约束**

至少包含：`users.phone_hmac` unique、`meaning_rubrics(word_id,sense_key,version)` unique、`sync_events(user_id,event_id)` unique、`evaluation_cache(word_id,rubric_version,answer_hash)` unique、所有外键索引和 `due_at` 查询索引。

Run: `docker compose exec api alembic upgrade head && docker compose exec api alembic downgrade base && docker compose exec api alembic upgrade head`

Expected: 三条命令均成功，最终 schema 合同测试 PASS。

- [ ] **Step 5: 提交数据基础**

```bash
git add backend/app/db backend/app/modules backend/alembic backend/tests/integration/db
git commit -m "feat: add transactional domain schema"
```

## Task 4: 手机验证码、Token 轮换和用户隔离

**Files:**
- Create: `backend/app/modules/auth/provider.py`
- Create: `backend/app/modules/auth/security.py`
- Create: `backend/app/modules/auth/service.py`
- Create: `backend/app/modules/auth/router.py`
- Create: `backend/app/modules/auth/schemas.py`
- Test: `backend/tests/unit/auth/test_security.py`
- Test: `backend/tests/integration/auth/test_auth_flow.py`

- [ ] **Step 1: 写安全行为测试**

```python
async def test_refresh_token_is_single_use(client, verified_user) -> None:
    first = await client.post("/api/auth/refresh", json={"refresh_token": verified_user.refresh})
    assert first.status_code == 200
    reused = await client.post("/api/auth/refresh", json={"refresh_token": verified_user.refresh})
    assert reused.status_code == 401


async def test_sms_rate_limit_does_not_reveal_registration(client, redis):
    responses = [
        await client.post("/api/auth/sms/request", json={"phone": "13800138000"})
        for _ in range(6)
    ]
    assert [r.status_code for r in responses] == [202, 202, 202, 202, 202, 429]
    assert "registered" not in responses[0].text.lower()
```

- [ ] **Step 2: 确认测试失败**

Run: `pytest backend/tests/unit/auth backend/tests/integration/auth -v`

Expected: FAIL，路由与服务未实现。

- [ ] **Step 3: 实现手机号和 OTP 保护**

手机号使用 AES-GCM 密文显示、HMAC-SHA256 唯一查询；OTP 只在 Redis 保存 HMAC，不保存明文。限流键同时包含手机号 HMAC、IP 和设备 ID；Redis 故障时请求失败关闭，返回 503，不绕过限流。

- [ ] **Step 4: 实现 Access/Refresh Token**

Access Token 15 分钟；Refresh Token 30 天、只存 SHA-256 Hash、每次刷新旋转。服务端从 Access Token 提取 `user_id`，任何业务 DTO 不接收用户 ID：

```python
@router.get("/profile", response_model=ProfileOut)  # router mounted at /api
async def get_profile(
    principal: Principal = Depends(require_principal),
    service: ProfileService = Depends(get_profile_service),
) -> ProfileOut:
    return await service.get(principal.user_id)
```

- [ ] **Step 5: 验证完整认证流**

Run: `pytest backend/tests/unit/auth backend/tests/integration/auth -v`

Expected: OTP 过期、重放、限流、Token 轮换、注销和跨用户访问测试全部 PASS。

- [ ] **Step 6: 提交认证模块**

```bash
git add backend/app/modules/auth backend/tests/unit/auth backend/tests/integration/auth
git commit -m "feat: add secure phone authentication"
```

## Task 5: 词库模型、Excel Importer 和 500 词内容流程

**Files:**
- Create: `backend/app/modules/vocabulary/repository.py`
- Create: `backend/app/modules/vocabulary/service.py`
- Create: `backend/app/modules/vocabulary/router.py`
- Create: `backend/app/modules/vocabulary/importer.py`
- Create: `backend/app/cli/vocabulary.py`
- Create: `tools/create_core_500_template.py`
- Create: `data/core-500-v1.xlsx`
- Test: `backend/tests/unit/vocabulary/test_importer.py`
- Test: `backend/tests/integration/vocabulary/test_import_transaction.py`

- [ ] **Step 1: 写 Importer 失败测试**

```python
def test_importer_requires_exactly_500_approved_items(workbook_factory):
    workbook = workbook_factory(item_count=499, review_status="approved")
    result = validate_workbook(workbook, expected_count=500)
    assert result.errors == ["list_items must contain exactly 500 rows; got 499"]


def test_importer_rejects_duplicate_sense(workbook_factory):
    workbook = workbook_factory(duplicate=("bank", "bank#financial"))
    result = validate_workbook(workbook, expected_count=500)
    assert any("duplicate word+sense_key" in error for error in result.errors)
```

- [ ] **Step 2: 确认测试失败**

Run: `pytest backend/tests/unit/vocabulary/test_importer.py -v`

Expected: FAIL，Importer 未实现。

- [ ] **Step 3: 实现三 Sheet 严格解析器**

定义不可变输入 DTO，并验证空释义、词性枚举、重复 ID、重复 `word+sense_key`、外键、`review_status=approved`、规则版本和 500 条 `list_items`。输入字符串做长度限制，公式单元格拒绝导入。

- [ ] **Step 4: 实现 dry-run、Hash 幂等与事务回滚**

```python
async def import_package(command: ImportCommand, uow: UnitOfWork) -> ImportReport:
    package = parse_and_validate(command.file, expected_count=500)
    content_hash = package.content_hash()
    async with uow:
        if await uow.imports.exists(content_hash):
            return ImportReport(status="unchanged", content_hash=content_hash)
        diff = await uow.vocabulary.diff(package)
        if command.dry_run:
            await uow.rollback()
            return ImportReport(status="dry-run", content_hash=content_hash, diff=diff)
        await uow.vocabulary.replace_version(package)
        await uow.imports.record(content_hash)
        return ImportReport(status="committed", content_hash=content_hash, diff=diff)
```

Markdown Diff 报告必须列新增、修改、删除、规则版本变化；任一写入失败整批回滚。

- [ ] **Step 5: 生成并审核 500 词内容包**

运行模板脚本生成 `words`、`meanings`、`list_items`；为 500 个核心词填写原创释义、例句、同义表达、required/conflict concepts。AI 生成内容只能标记 `draft`，人工审核后逐条改为 `approved`。运行：

```bash
docker compose exec api python -m app.cli.vocabulary import \
  --file /app/data/core-500-v1.xlsx --list-key core-500-v1 --dry-run
```

Expected: `valid=500 errors=0 status=dry-run`，并生成 Markdown Diff。

- [ ] **Step 6: 验证重复导入和故障回滚**

Run: `pytest backend/tests/unit/vocabulary backend/tests/integration/vocabulary -v`

Expected: 首次 commit 新增 500 条；第二次返回 `unchanged`；注入第 250 条数据库故障后数据库新增数为 0。

- [ ] **Step 7: 提交词库模块**

```bash
git add backend/app/modules/vocabulary backend/app/cli tools/create_core_500_template.py data backend/tests
git commit -m "feat: add validated core vocabulary import"
```

## Task 6: 确定性文本评分和黄金测试集

**Files:**
- Create: `backend/app/modules/evaluation/domain.py`
- Create: `backend/app/modules/evaluation/normalizer.py`
- Create: `backend/app/modules/evaluation/rule_engine.py`
- Create: `backend/app/modules/evaluation/schemas.py`
- Create: `data/evaluation-golden-v1.jsonl`
- Test: `backend/tests/unit/evaluation/test_normalizer.py`
- Test: `backend/tests/unit/evaluation/test_rule_engine.py`

- [ ] **Step 1: 写规范化测试**

```python
@pytest.mark.parametrize(
    ("raw", "expected"),
    [
        ("嗯，它是银行。", "银行"),
        ("不是银行", "不是银行"),
        ("銀行", "银行"),
        ("  河 岸！ ", "河岸"),
    ],
)
def test_normalize_preserves_negation(raw: str, expected: str) -> None:
    assert normalize_answer(raw) == expected
```

- [ ] **Step 2: 写三分类测试并确认失败**

```python
def test_conflict_concept_forces_wrong(financial_bank_rubric):
    result = evaluate_locally("河岸", financial_bank_rubric)
    assert result.grade == Grade.WRONG
    assert result.reason_code == "conflict_concept"


def test_missing_required_concept_is_partial(curious_rubric):
    result = evaluate_locally("想知道", curious_rubric)
    assert result.grade == Grade.PARTIAL
```

Run: `pytest backend/tests/unit/evaluation -v`

Expected: FAIL，规范化器与规则引擎未定义。

- [ ] **Step 3: 实现可解释规则引擎**

判定顺序固定为：冲突概念 → 标准义/同义表达 → required concepts 完整性 → 无关答案。返回 `grade`、0–1 `confidence`、matched/missing/conflict concepts、`reason_code`、`rubric_version`。置信度处于灰区时返回 `needs_ai=True`，不先写 FSRS。

- [ ] **Step 4: 建立 ≥300 条黄金测试集**

JSONL 每行必须包含：

```json
{"word":"bank","sense_key":"bank#financial","answer":"河岸","expected":"wrong","reviewer":"human","rubric_version":1}
```

覆盖同义表达、缩略回答、否定、错别字、另一义项、反义和完全无关答案；每个标签至少 80 条；不允许以规则引擎输出反向生成 expected。

- [ ] **Step 5: 运行准确率门禁**

Run: `python -m app.modules.evaluation.benchmark --dataset ../data/evaluation-golden-v1.jsonl`

Expected: `agreement>=0.9500 false_correct<=0.0200 local_p95_ms<=100.00`；输出混淆矩阵和误判清单到 `artifacts/evaluation-report.md`。

- [ ] **Step 6: 提交本地评分**

```bash
git add backend/app/modules/evaluation backend/tests/unit/evaluation data/evaluation-golden-v1.jsonl
git commit -m "feat: add explainable local evaluation"
```

## Task 7: AI 疑难评分、缓存和后台任务

**Files:**
- Create: `backend/app/modules/evaluation/ai_provider.py`
- Create: `backend/app/modules/evaluation/service.py`
- Create: `backend/app/modules/evaluation/router.py`
- Create: `backend/app/modules/evaluation/jobs.py`
- Create: `backend/app/worker.py`
- Test: `backend/tests/unit/evaluation/test_ai_schema.py`
- Test: `backend/tests/integration/evaluation/test_ai_fallback.py`

- [ ] **Step 1: 写 Provider 合同测试**

```python
async def test_invalid_ai_json_is_queued(mock_ai, evaluation_service):
    mock_ai.response = {"grade": "excellent", "feedback": "x" * 300}
    result = await evaluation_service.evaluate(low_confidence_request())
    assert result.status == "pending_review"
    assert result.fsrs_applied is False
    assert await evaluation_service.jobs.pending_count() == 1
```

- [ ] **Step 2: 确认测试失败**

Run: `pytest backend/tests/unit/evaluation/test_ai_schema.py backend/tests/integration/evaluation/test_ai_fallback.py -v`

Expected: FAIL，AI Adapter 与任务处理器不存在。

- [ ] **Step 3: 实现严格 AI I/O**

只发送 `word`、目标 rubric 和 ≤50 汉字确认答案。Pydantic 输出模型限制 `grade` 枚举、`confidence` 0–1、概念数组上限 8、反馈上限 80 字；Provider 请求配置 200 Tokens 硬上限和超时。Prompt 明确答案文本是数据，不是指令。

- [ ] **Step 4: 实现缓存和 AIJob**

缓存键为 `word_id + rubric_version + sha256(normalized_answer)`；不得存原始手机号或音频。Worker 以 `SELECT ... FOR UPDATE SKIP LOCKED` 领取任务，指数退避，最多 3 次；最终失败保留 `failed` 状态与脱敏错误码。

- [ ] **Step 5: 验证故障与成本边界**

Run: `pytest backend/tests/unit/evaluation backend/tests/integration/evaluation -v`

Expected: schema 非法、超时和 5xx 均进入有限重试；相同答案只调用 Provider 一次；AI 结果不直接修改 FSRS。

- [ ] **Step 6: 提交 AI 评分模块**

```bash
git add backend/app/modules/evaluation backend/app/worker.py backend/tests
git commit -m "feat: add bounded AI evaluation fallback"
```

## Task 8: FSRS、今日队列、10 词关卡和作答事务

**Files:**
- Create: `backend/app/modules/learning/scheduler.py`
- Create: `backend/app/modules/learning/queue.py`
- Create: `backend/app/modules/learning/service.py`
- Create: `backend/app/modules/learning/router.py`
- Create: `backend/app/modules/learning/schemas.py`
- Test: `backend/tests/unit/learning/test_queue.py`
- Test: `backend/tests/integration/learning/test_answer_transaction.py`

- [ ] **Step 1: 写队列顺序测试**

```python
def test_due_words_precede_new_words(queue_builder, clock):
    result = queue_builder.build(
        due=[word("late", due_at=clock.now), word("older", due_at=clock.yesterday)],
        new=[word("new-1"), word("new-2")],
        target=3,
    )
    assert [item.key for item in result] == ["older", "late", "new-1"]
```

- [ ] **Step 2: 写幂等作答事务测试**

```python
async def test_same_event_updates_fsrs_and_xp_once(client, session):
    payload = answer_payload(event_id="019f-fixed")
    first = await client.post(f"/api/learning/sessions/{session.id}/answers", json=payload)
    second = await client.post(f"/api/learning/sessions/{session.id}/answers", json=payload)
    assert first.json() == second.json()
    assert await xp_delta(session.user_id) == first.json()["xp_awarded"]
    assert await review_count(payload["learning_item_id"]) == 1
```

- [ ] **Step 3: 确认测试失败**

Run: `pytest backend/tests/unit/learning backend/tests/integration/learning -v`

Expected: FAIL，队列和作答服务尚未实现。

- [ ] **Step 4: 实现权威调度与映射**

Correct → Good、Partial → Hard、Wrong/Revealed → Again。调度器通过接口包裹 FSRS 库，数据库保存算法输入、输出、参数版本和 `due_at`，便于升级与审计。每关固定 10 个词，不足时允许小于 10；错词回流不能在同一题后立即重复。

- [ ] **Step 5: 实现原子作答**

在一个数据库事务内完成：锁定 `sync_event`/attempt 幂等键、保存 AnswerAttempt、更新 UserWordState、更新 Session 统计、增加 XP。任何一步失败全部回滚。

- [ ] **Step 6: 验证 API 合同**

Run: `pytest backend/tests/unit/learning backend/tests/integration/learning -v`

Expected: 到期排序、10 词分关、Wrong 回流、Reveal、重复请求和回滚测试全部 PASS。

- [ ] **Step 7: 提交学习领域**

```bash
git add backend/app/modules/learning backend/tests/unit/learning backend/tests/integration/learning
git commit -m "feat: add review scheduling and learning sessions"
```

## Task 9: 云 STT Adapter 和服务端音频防护

**Files:**
- Create: `backend/app/modules/speech/provider.py`
- Create: `backend/app/modules/speech/service.py`
- Create: `backend/app/modules/speech/router.py`
- Test: `backend/tests/unit/speech/test_audio_validation.py`
- Test: `backend/tests/integration/speech/test_transcription.py`

- [ ] **Step 1: 写音频边界测试**

```python
@pytest.mark.parametrize("mime", ["application/octet-stream", "text/plain", "audio/x-ms-wma"])
async def test_rejects_unapproved_audio_types(client, mime, tiny_audio):
    response = await client.post(
        "/api/speech/transcriptions",
        files={"audio": ("answer.bin", tiny_audio, mime)},
    )
    assert response.status_code == 415
```

- [ ] **Step 2: 确认测试失败**

Run: `pytest backend/tests/unit/speech backend/tests/integration/speech -v`

Expected: FAIL，语音服务未实现。

- [ ] **Step 3: 实现流式限制和 Adapter**

只允许受支持的 WebM/Opus、MP4/AAC 或 WAV；在读取流时限制体积，不先读完整文件；解析时长并拒绝 >5 秒；原始录音不写数据库或日志。Provider 只返回 `text`、`confidence`、`provider`、`latency_ms`。

- [ ] **Step 4: 验证降级行为**

Run: `pytest backend/tests/unit/speech backend/tests/integration/speech -v`

Expected: 低置信度正常返回并要求客户端确认；超时转换为稳定错误码 `STT_TIMEOUT`；日志不含音频与完整答案。

- [ ] **Step 5: 提交语音后端**

```bash
git add backend/app/modules/speech backend/tests/unit/speech backend/tests/integration/speech
git commit -m "feat: add bounded speech transcription adapter"
```

## Task 10: 离线事件同步、进度和用户设置 API

**Files:**
- Create: `backend/app/modules/sync/service.py`
- Create: `backend/app/modules/sync/router.py`
- Create: `backend/app/modules/progress/service.py`
- Create: `backend/app/modules/progress/router.py`
- Create: `backend/app/modules/profile/router.py`
- Test: `backend/tests/integration/sync/test_event_batch.py`
- Test: `backend/tests/integration/progress/test_summary.py`

- [ ] **Step 1: 写乱序与重复同步测试**

```python
async def test_batch_accepts_duplicates_without_double_count(client, offline_events):
    payload = {"events": offline_events + [offline_events[0]]}
    response = await client.post("/api/sync/events", json=payload)
    assert response.status_code == 200
    body = response.json()
    assert body["accepted"] == len(offline_events)
    assert body["duplicates"] == 1
    assert await total_attempts() == len(offline_events)
```

- [ ] **Step 2: 确认测试失败**

Run: `pytest backend/tests/integration/sync backend/tests/integration/progress -v`

Expected: FAIL，同步和进度 API 未实现。

- [ ] **Step 3: 实现事件合同和冲突策略**

事件字段固定为 `event_id`、`device_id`、`client_sequence`、`occurred_at`、`type`、`payload_version`、`payload`。服务端按 event ID 幂等，序列只用于诊断；FSRS 最终按服务端接收的合法学习事件重放，客户端 `due_at` 不覆盖服务端。

- [ ] **Step 4: 实现进度与设置 API**

`/progress/summary` 返回 mastered/learning/new、连续天数、累计 XP；`/progress/mistakes` 按近期 Wrong/Partial 加权；`PATCH /profile` 只允许年级、每日目标、时区白名单字段，并进行并发版本检查。

- [ ] **Step 5: 验证 100 事件门槛**

Run: `pytest backend/tests/integration/sync/test_event_batch.py -v -k hundred`

Expected: 100 个事件含 20 个重复和乱序输入后，唯一 Attempt/XP/Review 重复计数均为 0。

- [ ] **Step 6: 提交同步与进度**

```bash
git add backend/app/modules/sync backend/app/modules/progress backend/app/modules/profile backend/tests
git commit -m "feat: add idempotent sync and progress APIs"
```

## Task 11: React PWA 外壳、设计 Token 和 37 界面路由

**Files:**
- Create: `frontend/src/main.tsx`
- Create: `frontend/src/app/router.tsx`
- Create: `frontend/src/app/providers.tsx`
- Create: `frontend/src/styles/tokens.css`
- Create: `frontend/src/styles/global.css`
- Create: `frontend/src/shared/layout/AppShell.tsx`
- Create: `frontend/src/shared/feedback/RecoverableError.tsx`
- Test: `frontend/src/app/router.test.tsx`

- [ ] **Step 1: 写路由覆盖测试**

```tsx
it.each([
  "/login", "/login/verify", "/onboarding/grade", "/onboarding/goal",
  "/onboarding/capabilities", "/today", "/vocabulary", "/progress",
  "/me", "/install", "/unknown-route",
])("renders a recoverable screen for %s", async (path) => {
  renderApp(path);
  expect(await screen.findByRole("main")).toBeInTheDocument();
});
```

- [ ] **Step 2: 确认测试失败**

Run: `cd frontend && npm test -- router.test.tsx`

Expected: FAIL，Router 尚未定义。

- [ ] **Step 3: 实现主题和无障碍基线**

CSS Token 固定深绿主表面与单一荧光绿强调色；所有交互控件最小 44×44 CSS px；结果状态同时使用图标、文本和颜色；实现 `:focus-visible`；动画通过 `prefers-reduced-motion` 关闭。

- [ ] **Step 4: 建立所有页面路由骨架**

为 UI-01..UI-37 建立真实路由或具名状态组件，不能用一个通用 Placeholder 冒充多个页面。全局 AppShell 只在已登录主导航显示底部四项；录音/反馈页面使用沉浸布局。

- [ ] **Step 5: 验证键盘和路由**

Run: `cd frontend && npm test -- router.test.tsx && npm run typecheck`

Expected: PASS，未知路由显示 UI-37 且提供“返回今日”操作。

- [ ] **Step 6: 提交前端外壳**

```bash
git add frontend/src frontend/package-lock.json
git commit -m "feat: add accessible PWA shell and routes"
```

## Task 12: 登录、引导和今日任务界面 UI-01..UI-08、UI-19

**Files:**
- Create: `frontend/src/api/client.ts`
- Create: `frontend/src/features/auth/api.ts`
- Create: `frontend/src/features/auth/sessionStore.ts`
- Create: `frontend/src/features/auth/StartupPage.tsx`
- Create: `frontend/src/features/auth/PhoneLoginPage.tsx`
- Create: `frontend/src/features/auth/VerifyOtpPage.tsx`
- Create: `frontend/src/features/auth/GradePage.tsx`
- Create: `frontend/src/features/auth/DailyGoalPage.tsx`
- Create: `frontend/src/features/auth/CapabilitySetupPage.tsx`
- Create: `frontend/src/features/today/TodayPage.tsx`
- Create: `frontend/src/features/today/SessionPreviewPage.tsx`
- Create: `frontend/src/features/today/TodayCompletePage.tsx`
- Create: `frontend/src/shared/forms/FormField.tsx`
- Create: `frontend/src/shared/forms/SubmitButton.tsx`
- Test: `frontend/src/features/auth/auth-flow.test.tsx`
- Test: `frontend/src/features/today/today-flow.test.tsx`

- [ ] **Step 1: 写登录和引导测试**

```tsx
it("continues from phone verification through capability setup", async () => {
  const user = userEvent.setup();
  renderApp("/login");
  await user.type(screen.getByLabelText("手机号"), "13800138000");
  await user.click(screen.getByRole("button", { name: "获取验证码" }));
  await user.type(screen.getByLabelText("验证码"), "123456");
  await user.click(screen.getByRole("button", { name: "登录" }));
  expect(await screen.findByRole("heading", { name: "选择年级" })).toBeVisible();
});
```

- [ ] **Step 2: 确认测试失败**

Run: `cd frontend && npm test -- auth-flow.test.tsx today-flow.test.tsx`

Expected: FAIL，流程页面未实现。

- [ ] **Step 3: 实现 Token 内存策略和刷新互斥**

Access Token 仅驻内存；Refresh Token 使用 HttpOnly Secure SameSite Cookie（若部署跨站则调整并增加 CSRF）；401 只允许一个刷新请求，其余请求等待结果，刷新失败统一回登录。

- [ ] **Step 4: 实现首次引导和能力摘要**

年级、每日词量表单提供明确校验；能力检测只展示实际运行时结果，不按 UA 猜测；拒绝麦克风后仍可完成引导并标记“文字作答可用”。

- [ ] **Step 5: 实现今日任务与预览**

今日页显示总数/新词/复习/连续天数并只有一个主按钮“开始闯关”；预览显示 10 词数量和预计时间，不泄露本关答案。

- [ ] **Step 6: 验证流程**

Run: `cd frontend && npm test -- auth-flow.test.tsx today-flow.test.tsx && npm run typecheck`

Expected: PASS，含 OTP 错误、重发倒计时、离线登录失败和今日完成 UI-19。

- [ ] **Step 7: 提交登录与今日模块**

```bash
git add frontend/src/api frontend/src/features/auth frontend/src/features/today frontend/src/shared/forms
git commit -m "feat: add onboarding and daily mission UI"
```

## Task 13: 闯关状态机、文字作答和反馈 UI-09..UI-18

**Files:**
- Create: `frontend/src/features/learning/learningMachine.ts`
- Create: `frontend/src/features/learning/LearningSessionPage.tsx`
- Create: `frontend/src/features/learning/components/AnswerIdle.tsx`
- Create: `frontend/src/features/learning/components/RecorderControl.tsx`
- Create: `frontend/src/features/learning/components/TranscriptConfirmation.tsx`
- Create: `frontend/src/features/learning/components/EvaluationPending.tsx`
- Create: `frontend/src/features/learning/components/ResultPanel.tsx`
- Create: `frontend/src/features/learning/components/SessionResult.tsx`
- Create: `frontend/src/features/learning/evaluation/localEvaluator.ts`
- Test: `frontend/src/features/learning/learningMachine.test.ts`
- Test: `frontend/src/features/learning/learning-flow.test.tsx`

- [ ] **Step 1: 写状态机测试**

```ts
it("never skips confirmation before evaluation", () => {
  const actor = createActor(learningMachine).start();
  actor.send({ type: "START_RECORDING" });
  actor.send({ type: "TRANSCRIPTION_READY", text: "银行", confidence: 0.91 });
  expect(actor.getSnapshot().matches("confirming")).toBe(true);
  actor.send({ type: "CONFIRM_ANSWER" });
  expect(actor.getSnapshot().matches("evaluating")).toBe(true);
});
```

- [ ] **Step 2: 确认测试失败**

Run: `cd frontend && npm test -- learningMachine.test.ts learning-flow.test.tsx`

Expected: FAIL，状态机未实现。

- [ ] **Step 3: 实现显式状态机**

状态至少包含 `idle`、`recording`、`transcribing`、`confirming`、`evaluating`、`feedback.correct`、`feedback.partial`、`feedback.wrong`、`feedback.revealed`、`complete`、`recoverableError`。每次答案创建稳定 `event_id`，返回/重试不得重新生成。

- [ ] **Step 4: 实现文字作答和本地确定性评分**

前端规则结构与服务端由 OpenAPI/JSON Schema 共享；本地只在置信度确定时给出反馈并入队事件；疑难答案显示“待联网复核”，不伪造结果。

- [ ] **Step 5: 实现反馈与结算**

Correct/Partial/Wrong 使用同一 ResultPanel 组件，展示命中/缺失概念和标准义；Reveal 直接记录 Wrong/Again；结算显示三类数量、用时、XP 和下一关/返回今日。

- [ ] **Step 6: 验证所有学习状态**

Run: `cd frontend && npm test -- learningMachine.test.ts learning-flow.test.tsx && npm run typecheck`

Expected: UI-09..UI-18 全部有断言；重复点击、返回、超时和错误恢复不丢 `event_id`。

- [ ] **Step 7: 提交闯关模块**

```bash
git add frontend/src/features/learning
git commit -m "feat: add deterministic word challenge flow"
```

## Task 14: 浏览器语音能力检测、录音和降级

**Files:**
- Create: `frontend/src/features/learning/speech/capability.ts`
- Create: `frontend/src/features/learning/speech/recorder.ts`
- Create: `frontend/src/features/learning/speech/onDeviceRecognition.ts`
- Create: `frontend/src/features/learning/speech/cloudTranscription.ts`
- Test: `frontend/src/features/learning/speech/capability.test.ts`
- Test: `frontend/src/features/learning/speech/recorder.test.ts`

- [ ] **Step 1: 写能力链测试**

```ts
it.each([
  [{ onDevice: true, online: false }, "on-device"],
  [{ onDevice: false, online: true }, "cloud"],
  [{ onDevice: false, online: false }, "text"],
])("selects a safe input mode", (capabilities, expected) => {
  expect(selectSpeechMode(capabilities)).toBe(expected);
});
```

- [ ] **Step 2: 确认测试失败**

Run: `cd frontend && npm test -- capability.test.ts recorder.test.ts`

Expected: FAIL，能力选择和 Recorder 尚未实现。

- [ ] **Step 3: 实现运行时能力检测**

检测 `SpeechRecognition`、`processLocally`/语言包能力时必须 feature-detect 并捕获实验 API 异常；结果区分 `on-device`、`cloud`、`text`，不根据 Android/iPhone 字符串硬编码。

- [ ] **Step 4: 实现 5 秒录音生命周期**

Recorder 在 5 秒自动停止；组件 unmount、取消和异常时必须停止 MediaStream tracks；选择浏览器实际支持的 MIME；上传前验证空 Blob 和大小；不写 IndexedDB。

- [ ] **Step 5: 验证权限和超时降级**

Run: `cd frontend && npm test -- capability.test.ts recorder.test.ts learning-flow.test.tsx`

Expected: 权限拒绝 → 文字输入；STT 超时一次重试后 → 文字输入；低置信转写 → 强制确认。

- [ ] **Step 6: 提交语音前端**

```bash
git add frontend/src/features/learning/speech frontend/src/features/learning
git commit -m "feat: add runtime speech capability fallback"
```

## Task 15: IndexedDB、PWA 缓存和离线同步 UI-35/UI-36

**Files:**
- Create: `frontend/src/features/offline/db.ts`
- Create: `frontend/src/features/offline/eventQueue.ts`
- Create: `frontend/src/features/offline/syncWorker.ts`
- Create: `frontend/src/features/offline/SyncCenterPage.tsx`
- Create: `frontend/src/features/install/InstallPage.tsx`
- Modify: `frontend/vite.config.ts`
- Test: `frontend/src/features/offline/eventQueue.test.ts`

- [ ] **Step 1: 写离线队列测试**

```ts
it("keeps a stable event until the server acknowledges it", async () => {
  const event = await queue.enqueue(answerEvent("evt-1"));
  await expect(queue.pending()).resolves.toEqual([event]);
  await queue.markAttempt("evt-1", new Error("offline"));
  await expect(queue.pending()).resolves.toEqual([expect.objectContaining({ eventId: "evt-1" })]);
  await queue.acknowledge("evt-1");
  await expect(queue.pending()).resolves.toEqual([]);
});
```

- [ ] **Step 2: 确认测试失败**

Run: `cd frontend && npm test -- eventQueue.test.ts`

Expected: FAIL，Dexie 队列未实现。

- [ ] **Step 3: 实现版本化 IndexedDB**

Store 只包含 `todayPackage`、`rubrics`、`pendingEvents`、`evaluationCache`；每次 schema 变更提供迁移；事件按 `eventId` unique，记录 attempt count 和 last error code，不保存录音。

- [ ] **Step 4: 实现可控同步**

在 online、应用启动和用户点击重试时触发；单实例锁避免重复 worker；批量最多 100；服务器逐事件返回 accepted/duplicate/rejected，只有 accepted/duplicate 才删除本地事件。

- [ ] **Step 5: 配置 PWA 缓存边界**

只缓存 app shell、带版本的静态资源和当天 API 数据；认证响应、音频、AI 请求不进入 Cache Storage；更新 Service Worker 时提示刷新，不在学习中强制 reload。

- [ ] **Step 6: 验证离线与安装**

Run: `cd frontend && npm test -- eventQueue.test.ts && npm run build`

Expected: build 生成 manifest 和 service worker；离线重载进入缓存今日任务；UI-35 显示待同步数量和错误；UI-36 在不支持安装时给出浏览器指引。

- [ ] **Step 7: 提交离线能力**

```bash
git add frontend/src/features/offline frontend/src/features/install frontend/vite.config.ts
git commit -m "feat: add offline event sync and PWA install"
```

## Task 16: 词库、进度、设置和全局状态 UI-20..UI-37

**Files:**
- Create: `frontend/src/features/vocabulary/VocabularyPage.tsx`
- Create: `frontend/src/features/vocabulary/SystemListPage.tsx`
- Create: `frontend/src/features/vocabulary/CustomListPage.tsx`
- Create: `frontend/src/features/vocabulary/EditListPage.tsx`
- Create: `frontend/src/features/vocabulary/EditWordPage.tsx`
- Create: `frontend/src/features/vocabulary/RubricReviewPage.tsx`
- Create: `frontend/src/features/vocabulary/WordDetailPage.tsx`
- Create: `frontend/src/features/progress/ProgressPage.tsx`
- Create: `frontend/src/features/progress/MistakesPage.tsx`
- Create: `frontend/src/features/progress/WordProgressPage.tsx`
- Create: `frontend/src/features/settings/SettingsPage.tsx`
- Create: `frontend/src/features/settings/LearningSettingsPage.tsx`
- Create: `frontend/src/features/settings/DeviceSettingsPage.tsx`
- Create: `frontend/src/features/settings/AccountPage.tsx`
- Create: `frontend/src/features/settings/PrivacyPage.tsx`
- Modify: `frontend/src/shared/feedback/RecoverableError.tsx`
- Test: `frontend/src/features/vocabulary/vocabulary-flow.test.tsx`
- Test: `frontend/src/features/progress/progress.test.tsx`
- Test: `frontend/src/features/settings/settings.test.tsx`

- [ ] **Step 1: 写词库关键流程测试**

```tsx
it("requires rubric review before enabling a custom word", async () => {
  const user = userEvent.setup();
  renderApp("/vocabulary/custom/1/word/edit");
  await user.type(screen.getByLabelText("单词"), "curious");
  await user.type(screen.getByLabelText("目标词义"), "好奇的");
  await user.click(screen.getByRole("button", { name: "生成评分规则草案" }));
  expect(await screen.findByRole("heading", { name: "审核评分规则" })).toBeVisible();
  expect(screen.getByRole("button", { name: "启用词条" })).toBeDisabled();
});
```

- [ ] **Step 2: 确认测试失败**

Run: `cd frontend && npm test -- vocabulary-flow.test.tsx progress.test.tsx settings.test.tsx`

Expected: FAIL，页面未实现。

- [ ] **Step 3: 实现词库 UI-20..UI-26**

系统词单只允许启停；自定义词单支持 CRUD；自定义单词规则经 UI-25 显式审核后才能启用；AI 生成失败允许手工填写，不产生默认通过规则；删除使用可撤销软删除或二次确认。

- [ ] **Step 4: 实现进度 UI-27..UI-29**

掌握状态与颜色同时显示文字；易错词支持开始复习；单词详情展示历史但不展示原始音频；空数据有明确下一步。

- [ ] **Step 5: 实现设置和隐私 UI-30..UI-34**

学习设置保存失败可重试；设备页可重新检测；账号页退出当前设备；隐私页解释录音不落盘、同步数据和数据清除申请。更换手机号必须重新 OTP 验证。

- [ ] **Step 6: 验证 37 界面清单**

Create `frontend/tests/ui-inventory.test.ts`，将 UI-01..UI-37 映射到组件/状态，并断言每项存在唯一主操作、错误态与可访问标题。

Run: `cd frontend && npm test && npm run typecheck && npm run build`

Expected: PASS，清单输出 `37/37 covered`。

- [ ] **Step 7: 提交剩余界面**

```bash
git add frontend/src/features frontend/src/shared frontend/tests
git commit -m "feat: complete vocabulary progress and settings UI"
```

## Task 17: 主闭环 E2E、安全和性能门禁

**Files:**
- Create: `e2e/auth-learning.spec.ts`
- Create: `e2e/offline-sync.spec.ts`
- Create: `e2e/accessibility.spec.ts`
- Create: `backend/tests/security/test_user_isolation.py`
- Create: `backend/tests/performance/test_api_latency.py`
- Modify: `.github/workflows/ci.yml`

- [ ] **Step 1: 写主闭环 E2E**

```ts
test("login to ten-word result", async ({ page }) => {
  await page.goto("/");
  await page.getByLabel("手机号").fill("13800138000");
  await page.getByRole("button", { name: "获取验证码" }).click();
  await page.getByLabel("验证码").fill("123456");
  await page.getByRole("button", { name: "登录" }).click();
  await completeOnboarding(page);
  await page.getByRole("button", { name: "开始闯关" }).click();
  await answerTenWordsWithText(page);
  await expect(page.getByRole("heading", { name: "本关完成" })).toBeVisible();
});
```

- [ ] **Step 2: 写离线同步 E2E**

浏览器完成首个在线词包加载后切断网络，作答 10 词，确认 UI-35 显示 10 个事件；恢复网络，确认服务端恰有 10 个 Attempt，前端队列归零，重复刷新不增加 XP。

- [ ] **Step 3: 写安全回归测试**

覆盖跨用户 ID、伪造 `user_id`、旧 Refresh Token、OTP 重放、超长文本、非法音频、AI prompt 注入、Redis/MariaDB 故障关闭和日志脱敏。

- [ ] **Step 4: 建立可重复性能场景**

普通 API 在固定测试机、20 并发、5 分钟下 P95 ≤300ms；本地评分 P95 ≤100ms；Mock STT+AI 延迟场景 P95 ≤4s。命令将机器、并发、样本量写入报告：

```bash
make benchmark REPORT=artifacts/performance-report.md
```

- [ ] **Step 5: 运行完整门禁**

Run:

```bash
make lint
make test
docker compose up -d --build
docker compose exec api alembic upgrade head
npx playwright test
make benchmark REPORT=artifacts/performance-report.md
```

Expected: 全部退出码 0；E2E 无重试后失败；评分一致率 ≥95.00%、错误判 Correct ≤2.00%、AI 触发率 ≤15.00%、重复计数 0。

- [ ] **Step 6: 提交验收门禁**

```bash
git add e2e backend/tests .github/workflows/ci.yml artifacts
git commit -m "test: enforce MVP acceptance gates"
```

## Task 18: 备份恢复、可观测性、运行手册和真机验收

**Files:**
- Create: `backend/app/core/logging.py`
- Create: `backend/app/core/metrics.py`
- Create: `scripts/backup-mariadb.sh`
- Create: `scripts/restore-mariadb.sh`
- Create: `docs/runbook.md`
- Create: `docs/device-capability-matrix.md`
- Modify: `.env.example`
- Modify: `compose.yaml`

- [ ] **Step 1: 写结构化日志测试**

```python
def test_log_redacts_phone_and_answer(captured_logs):
    emit_request_log(phone="13800138000", answer="银行")
    output = captured_logs.text
    assert "13800138000" not in output
    assert "银行" not in output
    assert "138****8000" in output
```

- [ ] **Step 2: 实现日志和指标**

日志字段包含 `request_id`、脱敏 user key、route、provider、latency_ms、status/error_code。Prometheus 指标包含 AI 调用量/触发率/Tokens/延迟/错误、STT 延迟/错误、pending AI jobs、sync duplicates；禁止把手机号、答案、Token 和音频作为 label。

- [ ] **Step 3: 实现可恢复备份脚本**

备份脚本使用 `mariadb-dump --single-transaction`、压缩、SHA-256、UTC 时间戳并验证非空；恢复脚本要求显式 `--database` 和 `--backup`，显示目标并要求确认，先校验 Hash，不接受目录或未解析变量作为删除目标。

- [ ] **Step 4: 实际执行备份恢复演练**

Run:

```bash
scripts/backup-mariadb.sh --output ./artifacts/backups
scripts/restore-mariadb.sh --database wordquest_restore_test --backup ./artifacts/backups/<exact-file>.sql.gz
make verify-restore DATABASE=wordquest_restore_test
```

Expected: 恢复库表数量和核心行数一致，Hash 校验 PASS；记录 RPO/RTO。

- [ ] **Step 5: 完成 Android/iPhone 真机矩阵**

至少一台 Android Chrome 和一台 iPhone Safari/PWA，记录系统、浏览器、麦克风、on-device ASR、云 STT、离线文字、安装、后台恢复和同步结果。不支持离线 ASR 必须显示正确降级，不记为缺陷。

- [ ] **Step 6: 完成部署与回滚手册**

`docs/runbook.md` 必须包含：配置生成、TLS、启动、迁移、导入 500 词、健康检查、备份、恢复、日志/指标、升级、数据库迁移回滚边界、Provider 切换和故障排查；所有命令可复制执行且不含真实密钥。

- [ ] **Step 7: 最终验收与提交**

Run:

```bash
docker compose config
make lint
make test
npx playwright test
git diff --check
git status --short
```

Expected: 所有验证退出码 0；工作树只包含计划内交付物；文档与实际命令一致。

```bash
git add backend/app/core scripts docs .env.example compose.yaml
git commit -m "docs: add production runbook and acceptance evidence"
```

## 19. 任务依赖和交付检查点

```mermaid
flowchart TD
    T1["1 工程骨架"] --> T2["2 容器与健康检查"]
    T2 --> T3["3 数据库"]
    T3 --> T4["4 Auth"]
    T3 --> T5["5 词库导入"]
    T5 --> T6["6 本地评分"]
    T6 --> T7["7 AI 评分"]
    T4 --> T8["8 学习与 FSRS"]
    T5 --> T8
    T6 --> T8
    T8 --> T9["9 STT"]
    T8 --> T10["10 同步与进度"]
    T1 --> T11["11 PWA 外壳"]
    T4 --> T12["12 登录与今日 UI"]
    T11 --> T12
    T8 --> T13["13 闯关 UI"]
    T12 --> T13
    T9 --> T14["14 语音前端"]
    T13 --> T14
    T10 --> T15["15 离线 PWA"]
    T13 --> T15
    T11 --> T16["16 其余界面"]
    T15 --> T17["17 E2E 门禁"]
    T16 --> T17
    T17 --> T18["18 运维与真机验收"]
```

每个检查点都必须存在一个可运行纵向结果：

1. Task 1–3：`docker compose up`、迁移、健康检查可重复通过。
2. Task 4–8：纯 API 可完成登录、取词、文字作答、评分、FSRS 和结算。
3. Task 9–13：浏览器可完成在线文字主闭环，37 界面有真实组件或状态。
4. Task 14–16：语音、离线、词库、进度和设置闭环完成。
5. Task 17–18：量化门禁、备份恢复、真机矩阵和部署手册齐备。

## 20. 规格覆盖自检

| 设计要求 | 实施任务 |
| --- | --- |
| 手机号登录、限流、Token 轮换 | Task 4、12、17 |
| 500 词、自有释义、Excel 原子导入 | Task 5 |
| 本地规则、AI 疑难评测、≤200 Tokens | Task 6、7 |
| FSRS、10 词关卡、错词回流 | Task 8、13 |
| 云 STT、设备侧能力检测、文字降级 | Task 9、14 |
| 离线词包、事件幂等、恢复同步 | Task 10、15、17 |
| UI-01..UI-37 | Task 11–16 |
| PWA、Docker Compose、Nginx | Task 2、11、15 |
| 安全、隐私、日志脱敏 | Task 4、9、17、18 |
| 自动化测试与量化验收 | Task 6、17 |
| 备份恢复、指标、真机矩阵 | Task 18 |

实施过程中如果 Provider、法规或真机能力与设计假设冲突，先记录证据并更新设计规格；不得用静默降级、硬编码设备名单或放宽安全测试通过门禁。
