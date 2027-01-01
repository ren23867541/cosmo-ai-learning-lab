# COSMO 3.0 G1 收口阶段执行简报（给反重力 agy）

你是执行者。工程：`~/workspace/cosmo-3/`（Phase 1 已交付：React+TS+Vite，14 个 vitest 测试，构建通过）。
先读：`PHASE1-交付报告.md`、`README.md`、`supabase/migrations/0001_init.sql`、`src/lib/storage.ts`、`src/types/domain.ts`。
方案门禁：`~/workspace/proactivity/cosmo-wrong-problem/COSMO-3.0-方案修订版.md` 第 7 章 G1（RLS 越权 100% 拦截、密钥扫描 0、cosmo-v2 导入无损、KaTeX 异常崩溃 0、备份恢复演练、删除流程）。

## 红线（违反即失败）
- `~/workspace/proactivity/cosmo-wrong-problem/` 全部只读冻结，绝不写。只可只读查看其 index.html 的数据结构（约 855–1070 行 localStorage 逻辑）。开始/结束核 md5，应为 `8ec9e7923184300207ccab5ae05ef0dd`。
- 不用真实学生数据，全部虚构夹具。不接 AI/OCR/SymPy，不虚标；Lab 模拟标注保留。
- 不注册任何账号、不绑卡、不花钱、不公开部署、不提交 Devpost。没有 Ren 的 Supabase 凭据，**不要**试图建云端 Supabase 项目。
- API key 不进前端。现有 14 测试 + 构建不得回归。
- 所有测试必须真实运行，禁止写死断言的假测试、禁止把本地验证冒充云端验证。失败就如实记录失败。

## 环境事实（已核实）
- Ubuntu 24.04，root，Node v24.22.1，npm 10.9.4，npm 有网（Phase 1 装包成功）。
- 无 psql/postgres/docker/supabase CLI，无 Playwright 浏览器缓存，无系统 chromium。
- 出网只有 HTTP/HTTPS 代理（env 里有 http_proxy/https_proxy），apt/npm 走代理应该可用；直连 TCP 不通。

## G1 五项任务

### 1. 本地真实 PostgreSQL + 双账号 RLS 越权测试
- 优先 `apt-get update && apt-get install -y postgresql`（root 可装）。若 apt 失败，退路：npm `@electric-sql/pglite`（真实 PG 的 WASM 版）并如实标注。把尝试过程与结果记录下来。
- 本地起隔离测试库（如 cosmo_g1_test），先建 Supabase 兼容桩：`auth` schema、`auth.users(id uuid primary key, email text)`、`auth.uid()` 函数读 `current_setting('request.jwt.claim.sub', true)` 转 uuid（空则 null）；建角色 `authenticated`、`anon`（nologin 即可，用 SET ROLE 切换）。
- 以超级用户跑真实迁移 `supabase/migrations/0001_init.sql` 全文（不要改迁移文件来迁就测试；若迁移本身有 bug，如实报告并最小修复、说明理由）。
- 给 authenticated/anon 授表权限后，**SET ROLE authenticated**（超级用户绕过 RLS，必须切角色才真实）+ 设置 `request.jwt.claim.sub` 为用户 A/B 的 uuid，做双账号越权矩阵，至少覆盖 6 表（profiles/knowledge_nodes/wrong_problems/variants/attempts/user_knowledge_states）：
  - A 建自己的数据，A 能读/改/删自己的；
  - B 读不到 A 的行（select 返回 0 行）、改不了（update 影响 0 行）、删不了（delete 0 行）、不能以 A 的 user_id 插入（应被 RLS with check 拒绝报错）；
  - 未设置 uid（anon/空 claim）读不到用户数据；knowledge_nodes 对 anon/authenticated 可读、不可写；
  - profiles 的 id≠uid 插入应被拒。
- 脚本落盘：`scripts/g1/rls-test.mjs`（或 .sh/.sql 组合）+ 原始输出存 `g1-evidence/rls-test-output.txt`。脚本要可重跑（幂等：重建测试库或清数据）。
- 报告里诚实区分：本地真实 PG 验证 ≠ 云端 Supabase 项目验证；云端还差 Ren 本人注册/提供 Supabase 项目后跑同一迁移+双 JWT 测试。Storage 桶策略在迁移里是注释，本地未验证，如实写。

### 2. KaTeX 公式渲染 + 异常公式测试
- `npm install katex`（+ `@types/katex` dev）。写 `src/lib/mathRender.ts` 纯函数：把文本中的 `$...$` 行内、`$$...$$` 块级公式用 KaTeX `renderToString` 渲染，`trust:false`（阻断 \href/\url 的 javascript: 等）、设置 `maxSize`/`maxExpand` 防 DoS；异常公式（未闭合括号、非法命令、未闭合 $、超长输入、XSS 注入如 `\href{javascript:alert(1)}{x}`、`<script>`、`<img onerror>`）必须降级为转义后的纯文本显示 + 可见的错误标记，绝不抛错白屏、绝不输出未转义 HTML。
- 写 `src/components/MathRenderer.tsx` 并真实接入至少题目/解析展示处（Knowledge 详情的题面/错解/正解、Lab 变式题面与解析、Core 录入预览任选其二以上），普通无公式文本保持原样显示。
- 自动化测试 `src/lib/__tests__/mathRender.test.ts`：正常公式产出 katex HTML；至少 10 类异常输入不抛错、输出不含 `<script`/`onerror=`/`javascript:` 可执行片段、含降级标记。真实跑 vitest。

### 3. COSMO 2.0 数据迁移兼容性测试
- 只读查看 2.0 index.html 数据结构：key `cosmo-v2`（数组）、旧 key `wrong-problem-v1`，字段以代码为准（id/subject/knowledge/errorCause/stem/answer/correct/reviewStage/history/image 等，亲自核对）。
- 实现 `src/lib/migrateV2.ts` 纯函数：把 2.0 格式（数组或 {items:[...]} 等实际导出形态，核对 2.0 导出代码）转换为 3.0 `WrongProblem[]`（字段映射、考点名→knowledge_node_id 映射、映射不上进 math-other-00 兜底、reviewStage/history 尽量保留、image data URL 保留）。
- 边界：字段缺失、旧版 wrong-problem-v1 格式、损坏 JSON（抛可控错误不崩溃）、空数组、超大 image、未知学科/考点、重复 id。虚构夹具放 `src/lib/__tests__/fixtures/` 或测试内构造。
- 测试 `src/lib/__tests__/migrateV2.test.ts` 真实跑；并把迁移接入 Knowledge 页现有 JSON 导入（识别 2.0 格式自动走迁移，预览式导入不覆盖现有数据）。若接入 UI 风险大，至少 lib+测试+在报告说明 UI 接入状态，不得虚标。

### 4. 数据库备份与恢复演练
- 对任务 1 的本地测试库真实执行：记录备份前各表行数+关键行校验和（如 md5 聚合）→ `pg_dump` 备份到 `g1-evidence/backup/` → 删除/清空数据库（drop database 或 truncate 全表，二选一并说明）→ 恢复（createdb+psql 或 pg_restore）→ 校验行数与校验和一致、RLS 策略仍在（查 pg_policies 计数）→ 记录实际命令、耗时、文件大小。若走 pglite 退路，用其 dumpDataDir 等价并标注。
- 脚本 `scripts/g1/backup-restore-drill.sh`（或 .mjs）可重跑，原始输出存 `g1-evidence/backup-restore-output.txt`。
- 另外补 localStorage 层导出→清空→导入一致性测试（可并入 vitest 新测试文件或已有 storage 测试扩展），真实跑。

### 5. Playwright 手机端核心流程测试
- `npm install -D @playwright/test`，`npx playwright install chromium`（必要时 `--with-deps`，root 可 apt 装依赖）。若浏览器二进制实在装不了，保存完整失败日志到 `g1-evidence/playwright-install-failure.txt` 并如实报告，不得假装跑过。
- 配置 `playwright.config.ts`：手机视口 390x844（或 devices['iPhone 13'] 类），webServer 自动起 `npm run preview`（先 build）或 dev，baseURL 本地。
- 测试 `e2e/mobile-core-flow.spec.ts` 覆盖：打开首页→Core 录入一道虚构错题（含 $...$ 公式）→Knowledge 档案能搜到/筛选到它、详情公式渲染出 .katex 元素→Lab 选该题练习、自评做对→复练计数/状态变化可见→截图存 `g1-evidence/playwright/`（至少首页、录入后、档案、Lab 各一张）。
- 需要时给关键元素加 `data-testid`（最小改动）。保存 Playwright HTML/JSON 报告或至少控制台输出到 `g1-evidence/playwright-output.txt`。package.json 加 `test:e2e` script。注意 vitest 不要把 e2e spec 误收（检查 vite.config test include，必要时 exclude e2e）。

## 收尾
- 全量重跑：`npm run build`、`npm test`（含新测试）、RLS 脚本、备份演练、Playwright，记录真实通过/失败数。
- 密钥扫描 src/dist（service_role/OPENAI/GEMINI/sk- 等）记录结果。
- 核 2.0 index.html md5 仍为 8ec9e792…。
- 写 `G1-测试报告.md`（工程根目录）：五项逐项——环境、实际命令、真实结果（通过/失败数）、证据路径、未完成/阻塞、本地与云端 Supabase 差距、还差 Ren 什么、下一步等 GPT 验收（未经确认不进 Phase 2A）。失败写失败，不美化。更新 README 增 G1 测试运行方式一节（简短）。
- 最终回复我：五项真实状态、测试总数/通过数、构建状态、md5、报告与证据路径、阻塞项。
