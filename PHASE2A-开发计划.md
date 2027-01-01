# COSMO 3.0 Phase 2A 开发计划（核心 MVP 单闭环：Core + Lab + Knowledge + SymPy）

- **文档版本**：`v2A.1`
- **编制日期**：`2026-12-20`
- **适用工程**：`~/workspace/cosmo-3/`（独立工程；`~/workspace/proactivity/cosmo-wrong-problem/` 严禁任何写操作，永久只读冻结）
- **前置状态**：Phase 1 已交付（`PHASE1-交付报告.md`），G1 获 GPT **有条件通过**（`G1-测试报告.md`：本地 PGlite 真实 PostgreSQL RLS 53/53、备份恢复 PASS、KaTeX/2.0 迁移/Playwright 手机核心流均通过；**云端 Supabase 隔离验证尚未完成，仍为接入真实用户数据前的强制红线门禁**）
- **核心依据**：`~/workspace/proactivity/cosmo-wrong-problem/COSMO-3.0-方案修订版.md`（第 1–5 章、第 6 章隐私安全约束、第 7 章 Phase 2A 定义）、`src/types/domain.ts`、`supabase/migrations/0001_init.sql`
- **最高原则**：**可靠性优先于完整度，不虚标、不赶工、不扩范围**。本阶段只在高中数学首批 16+1 考点上打透「录题/核对 → 诊断 → 变式生成 → SymPy A/B/C 分级验算 → 等价判题 → 掌握度与跨日复练」真实闭环；未接通的外部 AI/OCR 能力绝不伪装成已接入。

---

## 1. 开发目标与功能边界

### 1.1 Phase 2A 核心开发目标

1. **建立服务端 AI/OCR/SymPy 统一网关（前端零密钥）**：落地 `ModelAdapter`、`OcrAdapter`、本地 Python `SymPy 1.12` 沙箱验算微服务、L0–L3 四级降级链、按功能日/月配额、请求幂等键、全局预算熔断与用量账本。
2. **打通真实的 SymPy A/B/C 三级验算与表达式等价判题**：在 Lab 替换 Phase 1 纯静态模拟链路，接入真实 `SymPy 1.12` 独立验算与判题服务，留存 `variant_verifications` 审计流水；解析/化简不确定时严格返回 `uncertain`，严禁直接判错。
3. **补齐 Core 人机协同录题与错因诊断**：落地 OCR 适配接口（无外部 Key / 无本地 `tesseract` 时显式降级为原图对照 + 数学符号快捷栏手动录入）、低置信/高危公式启发式扫描高亮、公式逐项核对卡片、`用户已确认` 状态及 `stem_version` 变更联动提示、16 考点诊断建议（`ai_inferred` 与 `user_edited` 严格分离）。
4. **贯通掌握度引擎与真实 A/B/C 判题证据**：将 `sympy_a`（权重 `1.0`）、`rule_b`（权重 `0.9`）、`self_checked_fallback`（权重 `0.6`）接入已有 `src/lib/mastery.ts`，实现「纯自评封顶待巩固、A/B 级 L2+ 跨日达标方可晋级已掌握」的完整状态机验证。
5. **严守云端安全门禁与诚实标注红线**：所有新增表（`variant_verifications`、`ai_usage_ledger`）通过本地真实 PG（PGlite）全矩阵 RLS 验收，同时固化「云端 Supabase 强制门禁清单」，未完成云端实测前严禁接入真实学生数据。

### 1.2 In Scope / Out of Scope 边界表（不扩大范围）

| 功能域 | Phase 2A 明确包含（In Scope） | Phase 2A 明确不包含（Out of Scope） | 后置阶段 |
| :--- | :--- | :--- | :---: |
| **学科与考点范围** | 高中数学首批 4 章 **16 个二级考点 + 1 个「其他数学考点（`math-other-00`）」兜底**（与 `0001_init.sql`、`src/data/taxonomy.ts` 保持 100% 一致） | 高中数学立体几何证明/复杂概率建模自动验算、高中物理、高中化学 | Phase 2B / 4+ |
| **三大核心闭环** | `Core`（OCR 适配与手动降级、公式逐项核对、错因诊断）、`Lab`（按需变式生成、SymPy A/B/C 验算、表达式等价判题、`uncertain` 降级、防刷题与复练调度）、`Knowledge`（题面更新对旧变式失效提醒、验算等级与错因来源透明展示、2.0/3.0 迁移兼容） | 开放式无限轮闲聊对话、语音录题、整页试卷自动切多题、几何动态画板（GeoGebra）、手写解答过程拍照逐步自动批改 | Phase 2B / 3+ |
| **后置展示模块** | 仅保留现有轻量「今日待复练」首页（≤5 条）与 `Knowledge` 顶部 3 项基础事实计数 | **Dashboard 驾驶舱、Knowledge Map（ECharts 图谱）、Analytics 多维图表与 Learning Report 报告** | **Phase 3** |
| **AI / OCR / SymPy 引擎** | 服务端 `ModelAdapter`（支持外部 Provider 接入 + 无外网/无 Key 时本地确定性实现）、`OcrAdapter`（接口 + 降级手动录入）、**本地真实 Python SymPy 1.12 沙箱微服务**、L0–L3 降级链、配额/幂等/预算熔断 | 公开互联网生产部署、未授权注册云账号/绑卡、前端直连外部 AI API | Phase 2B / 4 |
| **数据与合规** | `0002_phase2a_ai_sympy.sql`（含 `variant_verifications`、`ai_usage_ledger` 与增量列）、PGlite RLS 全矩阵验证、`localStorage` v2 演进兼容、脱敏日志与零付费诱导 | 家长独立 App、学校/微信 SSO、上线真实学生生产数据（未过云端门禁前严格禁止） | 云端门禁后 / Phase 3–4 |

---

## 2. 模块拆分、任务、依赖关系与验收标准

| 模块 ID | 模块名称 | 核心任务拆解 | 前置依赖 | 量化验收标准（可自动化/可留证） |
| :---: | :--- | :--- | :---: | :--- |
| **M1** | **数据库 Schema 与 RLS 增量迁移** | 编写 `supabase/migrations/0002_phase2a_ai_sympy.sql`：新增 `variant_verifications`、`ai_usage_ledger` 两表及 `variants`/`attempts` 必要增量字段；全表 `ENABLE + FORCE RLS`；扩展 `scripts/g1/rls-test.mjs` 为 8 表矩阵并补充防篡改用例（用户不可直接伪造验算结果或改写配额账本）。 | G1 底座 (`0001_init.sql`) | `npm run test:rls` 在 PGlite 真实 PG 上 **8 表 100% 通过**；非本人跨账号读写删改 0 泄漏；普通 `authenticated` 角色直接向 `ai_usage_ledger` / `variant_verifications` 伪造 INSERT/UPDATE 被 RLS 100% 拒绝。 |
| **M2** | **本地 Python SymPy 1.12 验算与判题沙箱** | 搭建独立本地服务 `services/sympy-verifier/`（Python 3 + `sympy 1.12` + 标准库/FastAPI HTTP 服务）：实现白名单安全表达式解析（禁用 `eval`/`exec`/`__import__`）、子进程隔离（单次硬超时 `2000ms`、内存上限 `256MB`）、A 级 12 个考点独立求解与集合/数值交叉验证、B 级 4 个考点规则与多点采样核查、C 级格式校验、学生答案等价判题（不可解析/超时返回 `uncertain`）。 | 无（环境已有 `sympy 1.12`） | 1. 注入 ≥20 道故意算错/无解/违反 $\Delta>0$ 或定义域的 A/B 级测试变式，拦截率 **100%**；<br>2. ≥100 组等价/不等价学生答案对，判题准确率 **≥96%**，不可解析用例 **100%** 返回 `uncertain` 且不判错；<br>3. 恶意载荷（`__import__`、超大幂次炸弹）**100%** 拦截或超时安全退出，服务不崩溃。 |
| **M3** | **服务端 AI 网关：ModelAdapter + OcrAdapter + 配额/熔断/幂等** | 搭建本地/Edge 同构服务端网关 `server/`（开发态独立 Node HTTP 网关，生产态对接 Supabase Edge Functions，共享核心模块）：实现 `ModelAdapter`（L0 外部 Provider / L1 异构备用 / L2 缓存池与本地确定性数学生成器 / L3 配额拦截）、`OcrAdapter`（外部 Provider 接口 + 本地无 `tesseract` 检测与显式降级）、高危公式启发式扫描器、请求 `idempotency_key` 去重、单用户功能日配额与全局日预算熔断、脱敏审计日志。 | M1、M2 | 1. API Key 仅从服务端环境变量读取，前端产物 `src/`、`dist/` 密钥扫描 **0 命中**；<br>2. 相同 `idempotency_key` 并发/重发 3 次仅扣 1 次配额且返回同一结果；<br>3. 故障注入（超时/500/429/超日配额/达 85% 与 100% 预算）**100%** 按 L0→L1→L2→L3 执行并返回显式降级元数据；<br>4. 变式验算失败内部重试上限严格 **≤2 次**，失败 2 次后绝对不放行未验证 A/B 级题。 |
| **M4** | **前端领域类型、本地存储演进与 API 客户端** | 扩展 `src/types/domain.ts`（验算记录摘要、配额视图、诊断结果、判题 `uncertain` 状态、`origin_mode` 四档来源）；升级 `src/lib/storage.ts`（`cosmo-3-phase2a-v2` 向下兼容 `cosmo-3-phase1-v1` 自动无损迁移，持久化已生成变式与本地配额缓存）；新增 `src/lib/apiClient.ts`（仅调用己方服务端 API，自动附带幂等键、超时控制与断网降级）。 | M1、M3 | 1. Phase 1 存量 `localStorage` 数据自动无损升级至 v2，单测 **100%** 通过；<br>2. 2.0 迁移器 `migrateV2.ts` 全量回归 **0 退化**；<br>3. 服务端不可达时前端平滑降级并给出诚实提示，无白屏或未捕获异常。 |
| **M5** | **Core 工作台升级（OCR 适配 + 逐项核对 + 错因诊断）** | 升级 `src/pages/CorePage.tsx`：新增图片前端裁剪/隐私遮挡提示、触发 `/api/ocr/recognize` 按钮与状态流（无 OCR 引擎时显式提示原因并保持原图对照展开数学符号快捷录入栏）；新增高危公式黄标提示与「公式逐项核对卡片」；新增 `用户已确认` 确认流（保存 `ocr_raw` 与确认后 `stem`）；新增 `/api/diagnose` 考点与错因建议（明确标注「AI/本地规则诊断参考（可修改）」，区分 `ai_inferred` 与 `user_edited`）。 | M3、M4 | 1. OCR 故障/未接入时 **100%** 平滑降级至带原图对照的手动录入，原图不丢失；<br>2. 确认后状态标为 `用户已确认`（绝不出现“识别正确”字样）；<br>3. 人工修改诊断后标记为 `user_edited`，重新触发诊断不得静默覆盖用户已编辑内容。 |
| **M6** | **Lab 实验室升级（按需变式 + SymPy 验算/判题 + 掌握度贯通）** | 升级 `src/pages/LabPage.tsx` 与 `src/components/Badges.tsx`：移除 Phase 1 的“样式演示占位”假象，按需请求 `/api/variants/generate`（优先 L1/L2，L3/L4 按需点选，缓存优先）；真实展示后端返回的 A/B/C 徽章及验算明细抽屉；接入 `/api/grade` 表达式自动判题，对 `uncertain` 展示温和提示与「改写重交 / 对照自评（`self_checked_fallback`）」双路径；将真实 `verification_level` 与 `grade_source` 传入 `src/lib/mastery.ts`；当原题 `stem_version` 递增后提示旧变式需刷新。 | M2、M3、M4 | 1. A 级真实通过 `SymPy 1.12` 验算的变式显示 `SymPy 表达式已验算` 并可展开查看真实 `checks_detail`；B/C/模拟模板绝不出现 A 级徽章；<br>2. 答案解析失败走 `uncertain`，**0 次**误判错或扣减掌握度；<br>3. 满足跨日 + 样本量 + ≥2 道 A/B 级 L2+ 独立通过时成功晋级 `mastered`；纯自评仍封顶 `consolidating`；<br>4. 防刷题（`<8s`/`<15s`、看解析、24h 同变式）**100%** 生效。 |
| **M7** | **Knowledge / Account / Home 最小联动与全链路测试验收** | 轻量联动 `KnowledgePage`（展示 `ocr_status`、`error_reason_source`、旧变式过期提醒）、`AccountPage`（只读展示今日功能配额与当前运行引擎状态，严禁任何付费引导）、`HomePage`（更新诚实状态声明）；扩充 KaTeX 异常用例至 **50 条**；补齐单测、集成测试、Playwright 手机端闭环 E2E、故障注入与虚标审查清单。 | M5、M6 | `npm run build`、`npm test`、`npm run test:rls`、`npm run test:backup`、`npm run test:e2e`、Python `pytest` 全部 **退出码 0**；虚标审查 **0 违规**；密钥扫描 **0 命中**。 |

---

## 3. 页面与模块改动范围（各改什么、不改什么）

| 页面 / 文件 | Phase 2A 改什么 | Phase 2A 明确不改什么（严防范围蔓延） |
| :--- | :--- | :--- |
| **Home**<br>`src/pages/HomePage.tsx` | 1. 更新底部诚实状态说明，按实际运行模式动态展示（如 `本地 SymPy 1.12 已接入 · AI 为本地确定性实现`）；<br>2. 到期卡片补充「上次判题来源」真实文案（`SymPy 判对/判错`、`规则核对`、`自评`），不再写死“上次自评”。 | **不做** Dashboard KPI 卡片、**不做**趋势折线/热力图、**不做**每日三项 AI 推荐算法；严格保持到期列表 ≤ 5 条与「+ 录新题进 Core」极简形态。 |
| **Core**<br>`src/pages/CorePage.tsx`<br>（新增 `src/components/FormulaChecklist.tsx`、`MathToolbar.tsx`） | 1. 原图区增加「尝试识题（调用 OCR 适配层）」按钮与裁剪隐私遮挡提示；无外部 OCR / 本地无 `tesseract` 时显式提示原因并自动展开**数学符号快捷输入栏**（分数/根号/上下标/导数/$\Delta/\le/\ge/\in$ 等）；<br>2. 接入高危公式启发式扫描，对括号不配对/疑似混淆字符标黄，提供「公式逐项核对卡片」与 `用户已确认` 确认按钮；<br>3. 接入 `/api/diagnose` 考点与错因建议按钮，结果标明 `AI/规则诊断参考（可修改）`，落盘 `ocr_raw`、`ocr_status`、`error_reason_source`。 | **不做**语音输入、**不做**整页试卷多题切割、**不做**多轮开放式聊天窗口（诊断聚焦结构化考点/错因/防错建议，最多允许单题有限追问接口预留且上限 ≤4 轮）。 |
| **Lab**<br>`src/pages/LabPage.tsx`<br>`src/components/Badges.tsx` | 1. 接入 `/api/variants/generate` 按需生成/读取缓存变式（默认先拉 L1/L2，L3/L4 点击按需生成，提供「换一道新变式」显式按钮）；<br>2. 顶部与卡片按真实后端返回的 `origin_mode` + `verification_level` 渲染徽章与可展开验算明细（`engine_version`、`checks_detail`），移除“Phase 1 静态样式演示”假象；C 级与本地模板强制常驻琥珀提示条；<br>3. 答案区新增「提交并验算判题（`/api/grade`）」主路径：A/B 级走真实 SymPy/规则判题；返回 `uncertain` 时展示中性提示 + 「调整格式重交 / 对照答案自评（`self_checked_fallback`）」；C 级保持对照自评；<br>4. 传给 `recordPracticeAttempt` 真实 `grade_source` 与 `verification_level`；原题 `stem_version` 变化时提示旧变式已过期。 | **不做**几何交互画板（GeoGebra）、**不做**手写拍照过程逐步批改、**不做**跨学科变式、**不绕过**防刷题（计时/看解析/24h 防重）或放宽掌握度晋级门槛。 |
| **Knowledge**<br>`src/pages/KnowledgePage.tsx` | 1. 详情展开区增加 `ocr_status` 诚实标签（`用户已确认` / `手动录入` / `OCR 失败降级`）与 `error_reason_source` 标记（`用户已编辑` / `AI 诊断参考`）；<br>2. 若某题 `stem_version` 大于其缓存变式的 `source_stem_version`，在详情内提示「原题已更新，进入 Lab 建议重新生成变式」；<br>3. 导入导出兼容 `cosmo-3-phase2a-v2` 扩展字段及 `cosmo-v2` / `wrong-problem-v1`（保持预览式增量，零静默覆盖）。 | **不做** ECharts Knowledge Map 图谱、**不做** Analytics 统计图表、**不做** Learning Report 报告生成、**不做** PDF 组卷打印与全文语义搜索；顶部严格保持 3 项基础事实计数。 |
| **Account**<br>`src/pages/AccountPage.tsx` | 1. 新增只读「系统能力与今日配额面板」：调用 `/api/quota` 展示当前引擎真实接入状态（SymPy/AI/OCR 四档标注）与按功能剩余日配额（OCR/诊断/变式/判题），**纯中性文案，零付费诱导**；<br>2. 保留错误日志脱敏查看与导出，新增后端请求 `request_id` 关联展示（不含 PII）。 | **不做**付费墙/充值入口/会员等级、**不做**家长独立端、**不做**学校 SSO、**不修改**最小化 PII 收集与 1/7/30/90 原图留存设置规范。 |

---

## 4. 数据库及 API 接口定义

### 4.1 现有 6 表（`0001_init.sql`）盘点与 Phase 2A 增量演进

现有 6 张表保持核心结构稳定，均已启用 `ENABLE + FORCE ROW LEVEL SECURITY`：

| 表名 | 现有用途（Phase 1） | 现有 RLS 策略 | Phase 2A 增量变更（`0002_phase2a_ai_sympy.sql`） |
| :--- | :--- | :--- | :--- |
| `public.profiles` | 用户最小化资料（昵称/年级/年龄段/原图留存天数） | 本人 `SELECT/INSERT/UPDATE/DELETE`（`auth.uid() = user_id`） | 无结构破坏；保持不变。 |
| `public.knowledge_nodes` | 16 核心考点 + 1 兜底节点只读词表 | 全员只读 `SELECT using (true)`；客户端写禁止 | 无结构变更；保持 17 节点一致。 |
| `public.wrong_problems` | 用户错题主表（含 `ocr_raw`/`ocr_status`/`stem_version`/`error_reason_source`） | 本人 `SELECT/INSERT/UPDATE/DELETE` | 新增可选列 `image_sha256 text`（个人同图 OCR 去重缓存，不含 PII）。 |
| `public.variants` | L1–L4 变式主表 | 本人 `SELECT/INSERT/UPDATE/DELETE` | 新增非破坏性列：<br>• `generation_job_id uuid`（串联重试验算）<br>• `source_stem_version integer not null default 1`（原题改版过期检测）<br>• `origin_mode text not null default 'mock_template' check (origin_mode in ('external_ai','local_deterministic','verified_cache','mock_template'))`<br>• `verification_spec jsonb`（脱敏验算规约）<br>• `fallback_level text not null default 'L2' check (fallback_level in ('L0','L1','L2','L3'))` |
| `public.attempts` | 练习流水与防刷题权重记录 | 本人 `SELECT/INSERT/UPDATE/DELETE` | 新增非破坏性列：<br>• `grade_outcome text not null default 'graded' check (grade_outcome in ('correct','incorrect','uncertain_self_checked','self_checked'))`<br>• `sympy_latency_ms integer check (sympy_latency_ms >= 0)`<br>（注：未解决的 `uncertain` 停留在交互态，不写入错答流水，只有用户改写判出结果或明确选择对照自评后才落库 `attempts`） |
| `public.user_knowledge_states` | 用户×考点掌握度物化状态 | 本人 `SELECT/INSERT/UPDATE/DELETE` | 无结构破坏；由真实 A/B/C 练习证据驱动更新。 |

### 4.2 新增表 1：`public.variant_verifications`（变式验算留存与审计表）

对齐修订版第 2.3 节，记录每一次 SymPy / 规则 / 格式验算（含首次与 1–2 次重试失败记录），支持质量回溯与虚标审计：

| 字段名 | 类型 | 约束 / 默认值 | 说明 |
| :--- | :--- | :--- | :--- |
| `id` | `uuid` | `primary key default gen_random_uuid()` | 验证流水主键 |
| `user_id` | `uuid` | `not null references auth.users(id) on delete cascade` | 归属用户（用于 RLS 隔离） |
| `variant_id` | `uuid` | `references public.variants(id) on delete set null` | 关联已入库变式（验算失败未放行时可为 `null`） |
| `generation_job_id` | `uuid` | `not null` | 同一次变式生成任务 ID（串联 `retry_index = 0,1,2`） |
| `knowledge_node_id` | `text` | `not null references public.knowledge_nodes(id)` | 所属二级考点 |
| `verification_level` | `public.verification_level_enum` | `not null` | `A_SYMBOLIC` / `B_RULE` / `C_HUMAN_REVIEW` / `MOCK_TEMPLATE` |
| `status` | `public.verification_status_enum` | `not null` | `passed` / `failed` / `timeout` / `uncertain` / `format_only` / `unverified_mock` |
| `engine_name` | `text` | `not null` | 如 `sympy`、`rule_engine`、`katex_lint` |
| `engine_version` | `text` | `not null` | 如 `sympy-1.12`（取自运行时真实 `sympy.__version__`，禁止硬编码虚报） |
| `spec_payload` | `jsonb` | `null` | 脱敏结构化 `verification_spec`（不含任何 PII） |
| `engine_output` | `jsonb` | `null` | 独立求解值、化简差值、多点采样明细 |
| `checks_detail` | `jsonb` | `not null default '{}'::jsonb` | 布尔核查项清单（如 `{"domain_ok":true,"discriminant_ok":true,"set_equal":true}`） |
| `retry_index` | `smallint` | `not null default 0 check (retry_index between 0 and 2)` | 第几次尝试（`0` 首次，`1`/`2` 重试，硬上限 2） |
| `latency_ms` | `integer` | `not null default 0 check (latency_ms >= 0)` | 验算耗时（ms） |
| `error_code` | `text` | `null` | 标准化失败码（`PARSE_ERROR`/`ANSWER_MISMATCH`/`DOMAIN_VIOLATION`/`SANDBOX_TIMEOUT` 等） |
| `error_message` | `text` | `null` | 脱敏错误摘要（用于回传重生成） |
| `user_dispute_flag` | `boolean` | `not null default false` | 学生标记“疑似有误”开关 |
| `created_at` | `timestamptz` | `not null default now()` | 创建时间 |

- **索引**：`idx_vv_user_job (user_id, generation_job_id, retry_index)`、`idx_vv_variant (variant_id)`、`idx_vv_node_status (knowledge_node_id, verification_level, status, created_at desc)`。
- **RLS 策略（防客户端伪造验算通过）**：
  - `ENABLE ROW LEVEL SECURITY` + `FORCE ROW LEVEL SECURITY`；
  - `variant_verifications_select_own`：`FOR SELECT USING (auth.uid() = user_id)`；
  - `authenticated` / `anon` 角色**无 `INSERT`、`UPDATE`、`DELETE` 策略**（即客户端 JWT 无法直接插入或篡改验算结果）；写入与标记 `user_dispute_flag` 均由服务端网关使用 `service_role` 校验归属后执行。

### 4.3 新增表 2：`public.ai_usage_ledger`（AI/OCR/验算用量账本与幂等键表）

同时承担**按功能日/月配额统计、全局预算熔断核算、请求级幂等去重与降级审计**：

| 字段名 | 类型 | 约束 / 默认值 | 说明 |
| :--- | :--- | :--- | :--- |
| `id` | `uuid` | `primary key default gen_random_uuid()` | 账本主键 |
| `user_id` | `uuid` | `not null references auth.users(id) on delete cascade` | 归属用户 |
| `request_id` | `uuid` | `not null unique` | 全链路脱敏请求追踪 ID |
| `idempotency_key` | `text` | `not null` | 确定性幂等键（联合唯一：`unique (user_id, idempotency_key)`） |
| `feature` | `text` | `not null check (feature in ('ocr','diagnose','variant_generate','sympy_verify','grade'))` | 计费/配额功能通道 |
| `provider` | `text` | `not null` | 如 `local_deterministic`、`sympy_local`、`gemini`、`openai`、`none` |
| `model_name` | `text` | `not null` | 实际执行模型或规则版本标识 |
| `fallback_level` | `text` | `not null check (fallback_level in ('L0','L1','L2','L3'))` | 实际执行降级层级 |
| `origin_mode` | `text` | `not null check (origin_mode in ('external_ai','local_deterministic','verified_cache','mock_template','manual_fallback'))` | 诚实来源标识 |
| `status` | `text` | `not null check (status in ('pending','succeeded','failed','degraded','blocked_quota','blocked_budget'))` | 执行终态 |
| `quota_units` | `integer` | `not null default 0 check (quota_units >= 0)` | 扣减配额数（失败/超时/命中缓存/纯 SymPy 判对均为 `0`） |
| `tokens_in` | `integer` | `not null default 0 check (tokens_in >= 0)` | 输入 Token 数（本地实现固定为 `0`） |
| `tokens_out` | `integer` | `not null default 0 check (tokens_out >= 0)` | 输出 Token 数（本地实现固定为 `0`） |
| `estimated_cost_cny` | `numeric(10, 6)` | `not null default 0 check (estimated_cost_cny >= 0)` | 按服务端配置单价核算的估算费用（未接外部模型为 `0`） |
| `latency_ms` | `integer` | `not null default 0 check (latency_ms >= 0)` | 总耗时（ms） |
| `cached_response_ref` | `jsonb` | `null` | 脱敏幂等响应摘要（重复提交同 `idempotency_key` 时直接回放，不含图片 Base64/PII） |
| `error_code` | `text` | `null` | 失败或熔断码 |
| `usage_date` | `date` | `not null default current_date` | 聚合统计日期（用于日配额/日预算快速聚合） |
| `created_at` | `timestamptz` | `not null default now()` | 创建时间 |
| `updated_at` | `timestamptz` | `not null default now()` | 更新时间（绑定 `set_updated_at()` 触发器） |

- **索引**：`unique (user_id, idempotency_key)`、`idx_ledger_user_feature_date (user_id, feature, usage_date)`、`idx_ledger_global_date (usage_date, status)`。
- **RLS 策略（防篡改配额与账本）**：
  - `ENABLE ROW LEVEL SECURITY` + `FORCE ROW LEVEL SECURITY`；
  - `ai_usage_ledger_select_own`：`FOR SELECT USING (auth.uid() = user_id)`；
  - `authenticated` / `anon` 角色**无 `INSERT`、`UPDATE`、`DELETE` 策略**；账本写入与状态更新仅允许服务端 `service_role` 执行。

### 4.4 服务端 API 端点定义表

> **统一鉴权与响应信封**：
> - 所有 `/api/*` 端点仅由服务端网关（本地开发为 `server/` Node 服务，生产为 Supabase Edge Functions）对外提供；前端永远不持有任何第三方 API Key。
> - 鉴权：Supabase 模式校验 `Authorization: Bearer <user_jwt>`；本地演示模式接受受限 `X-Cosmo-Demo-User` 且仅允许访问本地确定性/SymPy 能力，绝不触发付费外部 API。
> - 写操作（OCR/诊断/变式生成/判题）必须带请求头 `Idempotency-Key`（如 `sha256(user_id + problem_id + action + tier + stem_version)`）。
> - 统一成功/错误响应均包含 `request_id`、`fallback_level`、`origin_mode`、`honest_label`（前端诚实展示依据）。

| 功能 | 方法与路径 | 请求体（核心字段） | 响应体（核心字段） | 标准化错误码 / HTTP 状态 |
| :--- | :--- | :--- | :--- | :--- |
| **1. OCR 识题** | `POST /api/ocr/recognize` | `{ image_base64?: string, image_sha256: string, mime_type: 'image/png'\|'image/jpeg'\|'image/webp', problem_hint_subject?: '高中数学' }`（≤5MB） | `{ request_id, status: 'ocr_ok'\|'fallback_manual', ocr_raw: string\|null, normalized_latex: string\|null, risk_spans: [{ start, end, reason, severity }], extracted_formulas: [{ index, latex, has_warning }], provider, fallback_level, origin_mode, quota_charged: 0\|1, message }` | `400 INVALID_IMAGE`（格式/超 5MB）<br>`422 OCR_UNAVAILABLE_FALLBACK`（无外部 Key 且无本地 `tesseract`，返回降级手动录入指引）<br>`429 QUOTA_EXCEEDED` / `BUDGET_CIRCUIT_OPEN`<br>`504 OCR_TIMEOUT`（不扣配额，客户端自动切手动） |
| **2. 错题诊断** | `POST /api/diagnose` | `{ problem_id: string, stem: string, stem_version: number, my_answer?: string, correct_answer?: string, current_node_id?: string, existing_error_source?: 'user_edited'\|'ai_inferred' }` | `{ request_id, suggested_node_id: string, suggested_chapter_id: string, confidence_band: 'low'\|'medium'\|'high', suggested_error_category: ErrorReasonCategory, diagnosis_summary: string, action_checklist: string[], source: 'ai_inferred', can_overwrite_user_edit: false, fallback_level, origin_mode, quota_charged: 0\|1 }` | `400 INVALID_STEM`<br>`429 QUOTA_EXCEEDED` / `BUDGET_CIRCUIT_OPEN`<br>`503 MODEL_UNAVAILABLE`（降级返回本地关键词/错因规则诊断 `L2`） |
| **3. 变式生成** | `POST /api/variants/generate` | `{ problem_id: string, knowledge_node_id: string, stem: string, stem_version: number, tier: 'L1'\|'L2'\|'L3'\|'L4', error_reason_category?: string, force_new?: boolean }` | `{ request_id, generation_job_id: string, variant: VariantItem & { source_stem_version, origin_mode, fallback_level }, verification: { verification_level, status, engine_name, engine_version, checks_detail, retry_count, latency_ms }, from_cache: boolean, quota_charged: 0\|1 }` | `400 INVALID_NODE_OR_TIER`<br>`422 VERIFICATION_REJECTED_ALL_RETRIES`（重试 2 次均未过 A/B 验算且无可用缓存，诚实拒绝放行）<br>`429 QUOTA_EXCEEDED` / `BUDGET_CIRCUIT_OPEN`<br>`504 VERIFIER_TIMEOUT` |
| **4. SymPy 独立验算（内部/受鉴权）** | `POST /api/verify/sympy`（网关转发至本地 Python `http://127.0.0.1:8787/verify`） | `{ verification_level: 'A_SYMBOLIC'\|'B_RULE'\|'C_HUMAN_REVIEW', knowledge_node_id: string, verification_spec: { task_type, symbols, domain, expr?, equations?, constraints?, expected_answer_sympy?, options?, sample_points?, tolerance? }, stem?: string }` | `{ status: 'passed'\|'failed'\|'timeout'\|'uncertain'\|'format_only', verification_level, engine_name: 'sympy'\|'rule_engine'\|'katex_lint', engine_version: 'sympy-1.12', checks_detail: Record<string, boolean>, engine_output: Record<string, unknown>, latency_ms: number, error_code: string\|null, error_message: string\|null }` | `400 INVALID_SPEC`<br>`403 UNSAFE_EXPRESSION`（拦截反射/非法函数）<br>`408 SANDBOX_TIMEOUT`（>2000ms）<br>`503 VERIFIER_UNAVAILABLE` |
| **5. 答案判题** | `POST /api/grade` | `{ problem_id: string, variant_id: string, knowledge_node_id: string, tier: DifficultyTier, verification_level: VerificationLevel, reference_answer_sympy?: string, reference_answer_text: string, verification_spec?: object, user_answer: string, hint_level_used: 0\|1\|2, viewed_full_solution: boolean, elapsed_seconds: number }` | `{ request_id, verdict: 'correct'\|'incorrect'\|'uncertain', grade_source: 'sympy_a'\|'rule_b'\|'self_checked_fallback', is_certain: boolean, normalized_user_expr?: string, feedback_message: string, allow_retry_without_penalty: boolean, fallback_self_check_required: boolean, checks_detail: Record<string, unknown>, latency_ms: number, quota_charged: 0 }` | `400 EMPTY_ANSWER`<br>`200 verdict='uncertain'`（解析失败/化简超时/C级题走正常 200 + `uncertain`，**严禁判错**）<br>`503 VERIFIER_UNAVAILABLE`（降级提示对照自评） |
| **6. 配额与能力查询** | `GET /api/quota` | Query/Header：当前用户 JWT 或 Demo 标识 | `{ request_id, reset_at_iso: string, capabilities: { ai_mode, ocr_mode, sympy_mode, sympy_version }, budget_state: 'normal'\|'soft_warn_70'\|'degraded_85'\|'circuit_open_100', quotas: { ocr: { used, limit }, diagnose: { used, limit }, variant_generate: { used, limit }, grade_ai: { used, limit } }, notice: string }` | `401 UNAUTHORIZED`<br>`500 LEDGER_READ_ERROR`（降级返回保守状态，不阻断本地复习） |

---

## 5. AI Engine 接入架构

### 5.1 总体分层拓扑（服务端集中隔离，前端零密钥）

```mermaid
flowchart LR
  FE["React 前端 (Core / Lab / Knowledge / Account)\n零第三方密钥 · 仅调用 /api/*"] --> GW["服务端 API 网关\n(本地 Node 网关 / 生产 Edge Functions)"]
  subgraph ServerSide["服务端受控边界 (API Key 仅存服务端 Secrets)"]
    GW --> QUOTA["配额 / 幂等 / 预算熔断器\n(ai_usage_ledger)"]
    GW --> MA["ModelAdapter 适配层\nL0 外部主力 -> L1 异构备用 -> L2 本地确定性/缓存 -> L3 限流"]
    GW --> OA["OcrAdapter 适配层\nL0 外部OCR -> L1 备用视觉 -> L2 原图对照手动录入"]
    GW --> SYM["本地 Python SymPy 1.12 沙箱服务\n(127.0.0.1:8787 · 子进程 2s/256MB)"]
    QUOTA --> DB["PostgreSQL (Supabase / PGlite)\nvariants / variant_verifications / ai_usage_ledger"]
    SYM --> DB
  end
```

### 5.2 `ModelAdapter` 适配层（外部 AI 未接通时的本地确定性实现）

- **统一接口契约（`server/adapters/modelAdapter.ts`）**：
  - `diagnoseProblem(input): Promise<DiagnoseOutput>`
  - `generateVariantWithSpec(input, retryFeedback?): Promise<RawVariantCandidate>`
  - `healthCheck(): Promise<AdapterStatus>`
- **Provider 注册与路由**：
  - `ExternalProviderAdapter`（L0 主力 / L1 异构备用）：严格通过服务端环境变量（如 `COSMO_AI_L0_BASE_URL` / `COSMO_AI_L0_API_KEY` / `COSMO_AI_L0_MODEL`、`COSMO_AI_L1_*`）激活；要求支持结构化 JSON 输出、分段超时（诊断 `15s`、变式 `20s`）、对 `429/502/503/504`/超时做最多 2 次指数退避（`1s → 3s` + 抖动），对 `400/401/403` 零重试；
  - `LocalDeterministicMathAdapter`（L2 本地确定性实现，当外部 AI Key 未配置或 L0/L1 均不可用时启用）：
    - **不是乱编文案，而是面向 16 个核心考点的参数化数学模板引擎**：依据原题考点 `knowledge_node_id` 与变式等级 `L1–L4`，使用确定性伪随机/参数表生成具体数值系数的高中数学题干、分步提示、解析与**完整 `verification_spec`**；
    - 生成后**同样必须送入本地真实 `SymPy 1.12` 服务执行独立验算**：A 级 12 个考点走真实 `SymPy` 求解与约束校验，B 级 4 个考点走真实规则与多点采样校验，C 级兜底 `math-other-00` 走格式检查并强制标 `C_HUMAN_REVIEW`；
    - 在响应元数据中强制标注 `origin_mode = 'local_deterministic'`、`fallback_level = 'L2'`，UI 明确区分「本地确定性变式（已经 SymPy 1.12 验算）」与「实时外部 AI 生成」，绝不冒充外部大模型输出。

### 5.3 `OcrAdapter` 适配层（本地无 `tesseract` 时的接口与降级）

- **统一接口契约（`server/adapters/ocrAdapter.ts`）**：
  - `recognizeImage(imageBuffer, mimeType): Promise<OcrResult>`
  - `scanFormulaRisks(rawText): RiskSpan[]`（始终可用的确定性本地扫描器：检测未闭合 `$`/`$$`/花括号、易混淆字符 `l/1/I`、`0/O`、`a_n/a_{n+1}`、非法 LaTeX 命令并提取逐条公式卡片）
- **运行态探测与降级策略**：
  1. 若配置了服务端外部 OCR Key（L0/L1，如公式 OCR 或视觉模型 API），经服务端以内存流发送（**绝不附带 `user_id`/邮箱/昵称**），超时 `10s`，失败不扣配额；
  2. 若未配置外部 OCR Key，则检测本地环境是否存在 `tesseract` 可执行文件；**当前环境无 `tesseract`**，因此不假装识别、不返回捏造的假识别结果，明确返回 `status: 'fallback_manual'`、`origin_mode: 'manual_fallback'`、`error_code: 'OCR_UNAVAILABLE_FALLBACK'` 与提示语「当前环境未接入外部 OCR 服务且本地无 OCR 引擎，已保留原图对照并切换为手动录入模式」；
  3. 前端收到降级响应后保留原图对照窗口，自动展开数学符号快捷输入栏，并对用户输入实时运行 `scanFormulaRisks` + KaTeX 预览，保存后记录 `ocr_status = 'manual_input'`（如经 OCR 识别再确认则记录 `ocr_raw` + `ocr_status = 'user_confirmed'`）。

### 5.4 SymPy 本地 Python 沙箱服务（基于环境已有 `sympy 1.12`）

- **部署形态**：`services/sympy-verifier/` 独立本地 HTTP 服务（监听 `127.0.0.1:8787`，仅接受来自服务端网关的内网/环回请求与共享内部 Header Token，禁止浏览器直连）。
- **版本诚实**：启动时读取真实 `sympy.__version__`（当前环境为 `1.12`），全部写入 `variant_verifications.engine_version = "sympy-1.12"`。
- **安全沙箱硬约束**：
  1. **严禁 `eval()` / `exec()` / `sympify()` 默认宽松模式**：仅使用 `sympy.parsing.sympy_parser.parse_expr(..., local_dict=SAFE_LOCAL_DICT, global_dict={})` + 字符长度上限（单表达式 `≤ 500` 字符）+ AST 节点黑名单（拒绝 `Attribute` 双下划线、`Call` 非白名单函数、`Import`、`Lambda` 嵌套炸弹）；
  2. **子进程硬隔离**：每次验算/判题在独立 `multiprocessing` Worker 进程中运行，Linux `resource.setrlimit(RLIMIT_AS, 256MB)` 限内存，父进程强制 `timeout = 2.0s` `kill()` 超时进程，防止展开炸弹（如 `(x+1)**100000`）拖垮主进程；
  3. **覆盖首批 16 考点的真实校验能力**：
     - **A 级（12 考点）**：求导 `diff`、切线方程斜率与过点检验、导数单调区间/极值点与端点比较、三角恒等化简 `trigsimp` + ≥5 点数值交叉检验（容差 `1e-9`）、等差/等比通项与 `summation`、`S_n - S_{n-1}` 与 `n=1` 分段一致性校验、直线/点线距离/圆位置关系、圆锥曲线标准方程与 `e = c/a` 校验；解集比对采用 `solveset(..., domain=S.Reals)` 集合相等；
     - **B 级（4 考点：解三角形、三角图像性质、联立与 $\Delta>0$/韦达、弦长/中点弦）**：校验三角形两边之和大于第三边、角度/弧度规范、椭圆 $a>b>0$、联立二次项系数非零与 $\Delta>0$、中点在曲线内部、≥5 组参数抽样点无反例、选项唯一性与近似数值容差；
     - **C 级（`math-other-00` 及证明/开放题）**：仅做 JSON Schema 与 LaTeX 语法基础校验，返回 `status = 'format_only'`，强制 UI 展示 C 级人工复核提示条；
  4. **表达式等价判题（`/grade`）**：
     - 支持常见高中数学写法归一化（如 `1<x<3` ↔ `Interval.open(1, 3)`、`2x` 隐式乘号、常见 LaTeX `\frac` / `\sqrt` / `\pi` / `\ln` 安全转换）；
     - 判等顺序：`simplify(user - ref) == 0`（限时 `500ms`）→ 解集 `Set` 相等 → ≥5 个合法采样点数值差 `< 1e-9`；
     - 任一解析失败、类型不匹配或超时，**一律返回 `verdict = 'uncertain'`**，绝不判错。

### 5.5 四级降级链（L0–L3）执行表

| 降级层级 | 触发条件 | 实际行为 | 前端诚实展示要求 |
| :---: | :--- | :--- | :--- |
| **L0（主力）** | 外部主力 AI/OCR Key 已配置、健康且预算 < 85%、用户配额充足 | 调用主力模型 API + SymPy 1.12 验算 | 正常展示验算徽章（A/B/C）与模型来源摘要 |
| **L1（异构备用）** | L0 超时/5xx/429 重试失败，或全局日预算达 **85%** | 自动切换异构备用模型（优先仅生成 L1/L2）+ SymPy 1.12 验算；账本记录 `fallback_level = 'L1'` | 正常展示验算徽章，运维/诊断日志可见 `L1` 切流 |
| **L2（缓存 / 本地确定性 / 手动）** | 未配置外部 Key，或 L0/L1 均不可用 | • 变式：优先命中同考点已验证缓存池 → 否则启用本地确定性数学参数模板并**实跑 SymPy 1.12 验算**；<br>• 诊断：本地考点关键词与错因规则建议；<br>• OCR：保留原图对照并切换手动录入 | **强制显式标注来源**：`已验证题库缓存` / `本地确定性生成（未接外部 AI）` / `模拟模板（未经 SymPy 验算）` / `手动录入降级` |
| **L3（配额耗尽 / 全局硬熔断）** | 单用户某功能日配额用尽，或全局日预算达 **100%** | 拒绝新外部高成本生成，返回剩余重置时间（次日 `00:00` 本地时区）；**无条件保留**错题查看、缓存变式重练、本地 SymPy 判题、手动录题 | 中性温和提示「今日该功能 AI 辅助额度已用完，明日自动恢复，可继续巩固已有错题与练习」，**零付费诱导** |

### 5.6 成本、配额、幂等与密钥隔离规则

1. **默认日配额配置（服务端环境变量可调，对齐第 5.3 节）**：
   - 单用户日配额：OCR `12 次/日`、诊断 `15 次/日`、变式生成 `12 题/日`、AI 分步批改 `20 次/日`；
   - **免扣配额场景**：OCR 失败/超时/降级手动、同图 SHA-256 命中缓存、变式命中已有缓存、SymPy 验算失败内部重试、纯 SymPy 判题，均记 `quota_units = 0`；
   - 全局日预算水位：`70%` 软告警、`85%` 自动降档 L1、`100%` 硬熔断 L3（本地开发默认 `¥50/天`，可通过服务端 env 覆盖）。
2. **请求幂等键**：
   - 客户端对同一动作生成确定性 `Idempotency-Key`；网关以 `(user_id, idempotency_key)` 写入 `ai_usage_ledger`：
     - 若存在 `status = 'succeeded'` 记录 → 直接返回 `cached_response_ref`，不重复调用与扣额；
     - 若存在 `status = 'pending'` 记录 → 返回 `409 IDEMPOTENCY_IN_PROGRESS`（或等待短轮询合并），防止双击并发扣费；
     - 若前次 `status = 'failed'` → 允许新一次受控重试。
3. **API Key 服务端隔离红线**：
   - 前端 `.env` 仅允许 `VITE_SUPABASE_URL`、`VITE_SUPABASE_ANON_KEY`、`VITE_API_BASE_URL`（指向己方网关，无任何密钥）；
   - 所有外部模型/OCR 密钥、`SUPABASE_SERVICE_ROLE_KEY`、`SYMPY_INTERNAL_TOKEN` 仅存于服务端进程环境/Supabase Secrets，纳入自动化密钥扫描守卫。

---

## 6. 数据结构与迁移影响

### 6.1 前端 `localStorage` Schema 演进

- **存储 Key 兼容**：保持主 Key `cosmo-3-phase1` 读取兼容（或读写迁移至 `cosmo-3-store` 并保留读取旧 Key `cosmo-3-phase1` 一次性平滑迁移），`schema_version` 由 `'cosmo-3-phase1-v1'` 演进至 `'cosmo-3-phase2a-v2'`：
  - 新增顶层集合：`variants: VariantItem[]`（持久化已生成的按需变式，含 `source_stem_version`、`origin_mode`、`fallback_level`、`verification_summary`）、`verification_logs: VariantVerificationSummary[]`（本地演示模式保存脱敏验算摘要）、`local_quota_ledger: LocalQuotaRecord[]`（离线演示模式用于配额与降级联调）；
  - `WrongProblem` 兼容旧记录缺失 `image_sha256`（默认 `null`）；`PracticeAttempt` 兼容旧记录缺失 `grade_outcome`（默认按 `is_correct` 映射 `'self_checked'`）；
  - 启动加载时自动升级 `v1 → v2`，**绝不丢弃或清空 Phase 1 用户已录入错题与练习记录**。

### 6.2 COSMO 2.0 迁移兼容保护

- `src/lib/migrateV2.ts` 保持 100% 向下兼容：`cosmo-v2` 信封、裸数组、`wrong-problem-v1` 导入后自动产出符合 `v2` Schema 的 `WrongProblem[]` 与 `PracticeAttempt[]`；
- 2.0 历史练习记录继续诚实标注 `grade_source = 'self_checked_phase1'`、`verification_level = 'MOCK_TEMPLATE'`，**严禁在迁移时把 2.0 历史自评“洗白”为 A/B 级已验证记录**；
- `Knowledge` 页面 JSON 导入继续强制「先预览、后增量合并、重复 ID 跳过、零静默覆盖」。

### 6.3 云端与本地数据库迁移顺序

1. **严格顺序执行**：`0001_init.sql`（6 表 + 17 节点种子 + RLS） → `0002_phase2a_ai_sympy.sql`（2 新表 + 增量列 + 索引 + RLS）；
2. **只做向后兼容的增量 DDL**：`0002` 中全部 `ALTER TABLE ... ADD COLUMN IF NOT EXISTS` 均带默认值或可空，所有 `CREATE TABLE / INDEX / POLICY` 幂等可重放（`IF NOT EXISTS` / `DROP POLICY IF EXISTS`），不删除或重命名 `0001` 任何现有列或枚举值；
3. **验证次序**：先在本地 PGlite 验证 `0001 → 0002` 全量顺序迁移与 8 表 RLS + 备份恢复演练；待 Ren 建好隔离云端 Supabase 项目后，按完全相同顺序在云端 SQL Editor 执行并补跑云端门禁（见第 9 章）。

---

## 7. 测试方案

| 测试维度 | 覆盖范围与核心用例 | 工具与执行命令 | 退出门槛 |
| :--- | :--- | :--- | :--- |
| **1. 前端与核心逻辑单测** | • `mastery.ts`：A/B 级 L2+ 跨日晋级 `mastered`、纯自评封顶 `consolidating`、防刷题回归；<br>• `mathRender.ts`：由 G1 的 12+ 类扩充至 **50 条具体异常/恶意 LaTeX 用例**，0 崩溃 0 XSS；<br>• `migrateV2.ts` + `storage.ts`：v1→v2 无损升级、2.0 迁移回归、过期 `stem_version` 提示。 | Vitest<br>(`npm test`) | 100% 通过，Phase 1/G1 原有 27 用例零回归 |
| **2. SymPy 1.12 沙箱单测与基准集** | • 覆盖 16 考点正例验算 + **≥20 道故意算错/无解/违反约束（$\Delta\le0$、定义域越界、$n=1$ 漏检）反例**；<br>• **≥100 组等价/不等价学生答案对**判题基准 + 不可解析表达 `uncertain` 校验；<br>• 沙箱安全用例（`__import__`、`eval`、属性反射、超长表达式、超时展开炸弹）。 | Python `pytest`<br>(`pytest services/sympy-verifier/tests`) | 反例拦截率 **100%**；等价判题 **≥96%**；不可解析 **100%** 走 `uncertain`；安全用例 **100%** 拦截 |
| **3. 服务端网关集成测试** | • 6 个 API 端点（OCR/诊断/变式/验算/判题/配额）端到端联调；<br>• 幂等键并发去重（连发 3 次仅扣 1 次）；<br>• 变式验算失败重试上限验证（最多重试 2 次，失败 2 次绝对不放行未验证 A/B 题）；<br>• 验算记录写入 `variant_verifications` 与用量写入 `ai_usage_ledger` 对账。 | Vitest / Node 集成测试<br>(`npm run test:api`) | 全部通过，账本与配额零偏差 |
| **4. 8 表 RLS 与防篡改测试** | • 本地 PGlite 顺序跑 `0001 + 0002`；<br>• 现有 6 表回归（53 项）+ 新增 `variant_verifications` & `ai_usage_ledger` 双账号越权读/写/改/删；<br>• **防篡改专项**：`authenticated` 用户尝试直接向 `variant_verifications` 插入伪造 `passed`、向 `ai_usage_ledger` 删除/清零配额必须 **100% 被 RLS 拒绝**。 | Node + PGlite<br>(`npm run test:rls`) | 8 表全矩阵 **100% 通过** |
| **5. 故障注入与四级降级测试** | • 注入 OCR 超时/无引擎 → 降级手动录入且原图保留、不扣配额；<br>• 注入 L0 500/429 → 切 L1 → 切 L2 本地确定性/缓存；<br>• 注入日预算 85%/100% 与单用户日配额耗尽 → 触发 L1/L3，验证已有错题复习与本地 SymPy 判题仍可用；<br>• 注入 SymPy 服务不可达/超时 → 判题降级 `uncertain` + 对照自评，不白屏、不判错。 | 自动化故障注入套件<br>(`npm run test:fault`) | 故障场景 **100%** 按 L0–L3 降级，0 白屏、0 误判错、0 死循环扣费 |
| **6. Playwright 手机端 E2E** | 390×844（iPhone 13）：Core 录题（含 OCR 降级手动提示 + 公式核对 + 诊断参考）→ Knowledge 检索核验状态 → Lab 生成 L1 变式、查验 SymPy 徽章明细、提交等价表达式自动判对 + 提交无法解析表达触发 `uncertain` 不判错 → Account 查看只读配额与引擎诚实状态。 | Playwright Chromium<br>(`npm run test:e2e`) | 手机端 0 横向溢出，全闭环通过并留存关键截图 |
| **7. 虚标与红线专项审查** | • 自动化扫描 `src/`、`dist/`、`server/` 无硬编码密钥，前端产物无 `service_role`/外部 Key；<br>• 文案/UI 自动化断言：未出现“100% 正确”“识别正确”“升级会员/充值”；<br>• 人工抽查 A/B/C/模拟四类卡片徽章与 `variant_verifications` 真实落库一致性；<br>• 核验 COSMO 2.0 `index.html` md5 零变动。 | 扫描脚本 + 审查清单<br>(`npm run test:audit`) | 密钥 0 命中、虚标 0 违规、2.0 md5 一致 |

---

## 8. 回滚方案（代码、数据、迁移三层）

| 回滚层级 | 触发条件 | 回滚操作步骤 | 验证与恢复时间目标 |
| :--- | :--- | :--- | :--- |
| **1. 代码层回滚** | Phase 2A 前端交互回归、网关逻辑缺陷或 SymPy 服务异常导致核心流程阻塞 | 1. 保留 G1 收口稳定基线 Git tag（如 `cosmo-3-g1-baseline`），每个执行小块独立 commit；<br>2. 服务端支持特性开关（Feature Flags：`ENABLE_EXTERNAL_AI=false`、`ENABLE_SYMPY_VERIFIER=false`、`ENABLE_OCR=false`），单点故障时优先关开关 10 秒内切回 Phase 1 本地安全模式；<br>3. 若需代码回退，执行 `git revert` 回滚对应模块 commit（严禁覆盖历史强推），前端 `LabPage` 回退到诚实标注的本地模板与自评。 | 开关降级 **< 1 分钟**；`git revert` + 重新构建与 `npm test` 验证 **< 10 分钟**。 |
| **2. 数据层回滚** | `localStorage` v2 升级异常或测试库脏数据污染 | 1. **前端本地数据**：v1→v2 首次迁移前，将原始 `cosmo-3-phase1` 快照备份至 `cosmo-3-phase1-backup-v1`（保留 7 天）；异常时一键恢复旧快照，同时用户随时可通过已导出的 JSON/MD 备份还原；<br>2. **数据库数据**：每次迁移前先执行备份归档（本地 PGlite `dumpDataDir` / 云端 Supabase 每日加密快照），异常时按 `backup-restore-drill.mjs` 流程从迁移前快照完整恢复并校验表行数与 md5。 | 本地恢复 **< 5 分钟**；云端恢复对齐第 6.5 节 **RTO ≤ 4h**。 |
| **3. 迁移层回滚** | `0002_phase2a_ai_sympy.sql` 在测试/云端环境出现策略冲突或性能回退 | 1. 配套提供可审阅的逆向回滚脚本 `supabase/migrations/0002_phase2a_ai_sympy.down.sql`（仅作应急预案，按先删策略→删新建表 `ai_usage_ledger`/`variant_verifications`→删 `0002` 新增列的顺序执行，**绝不触碰 `0001` 任何原有表与数据**）；<br>2. 因为 `0002` 严格采用纯增量兼容设计，Phase 1 代码在保留 `0002` 新增列的情况下亦可继续运行，默认优先“代码回退 + 保留表结构”，仅在结构错误时执行 `.down.sql`。 | 在 PGlite 隔离库预先实跑 `0001 → 0002 → 0002.down` 验证回滚后 6 表完整无损。 |

---

## 9. 云端门禁清单（接入真实用户数据前强制门禁）

> **强制声明**：G1 已通过本地 PGlite 真实 PostgreSQL RLS（53/53）与物理目录备份恢复演练，但**本地验证绝不能替代云端 Supabase 实跑**。在以下清单 **100% 完成并留存真实运行证据** 之前，COSMO 3.0 严禁接入任何真实学生账号、真实错题照片或公开部署。

| 序号 | 云端强制门禁项 | 当前状态 | 阻塞原因 / 前置动作 | 通过标准与必留证据 |
| :---: | :--- | :---: | :--- | :--- |
| **CG-1** | **创建隔离云端 Supabase 测试项目** | **未完成** | 需 Ren 本人登录 `supabase.com` 创建隔离测试项目（免费档即可、不绑卡），提供 `Project URL` 与 `anon key`（`service_role` 仅注入服务端 Secrets，严禁入前端仓库） | 项目信息脱敏登记，前端密钥扫描 `SECRET_SCAN_CLEAN` |
| **CG-2** | **云端顺序执行 `0001` + `0002` 迁移** | **未完成** | 依赖 CG-1 | SQL Editor 执行退出无报错；8 表、17 个 `knowledge_nodes`、全部触发器与 `FORCE RLS` 元数据核对截图/输出 |
| **CG-3** | **云端双真实账号 Auth JWT 8 表 RLS 越权测试** | **未完成** | 依赖 CG-1、CG-2 | 使用两个真实 Supabase 测试账号（A/B）签发的真实 JWT 重跑 8 表越权矩阵 + 防篡改账本/验算表测试，**100% 拦截**并留存原始日志 |
| **CG-4** | **私有 Storage 桶 `problem-images` 策略与短效签名 URL 实测** | **未完成** | 依赖 CG-1（`0001_init.sql` 第 6 节当前仅注释 SQL） | 建私有桶（`public=false`、5MB、仅图 MIME）并应用 `{auth.uid()}/` 前缀 RLS；实测 A 可读自传图、B 越权读/删被拒、无签名公网 URL 403、签名 URL TTL ≤ 15min |
| **CG-5** | **云端逻辑备份 / 快照与恢复演练** | **未完成** | 依赖 CG-1（本机 apt 代理受限未装 `pg_dump`） | 在云端测试项目完成 1 次真实备份（或 `pg_dump` / Supabase 备份）→ 隔离库恢复 → 校验和与 RLS 复验，留存演练报告 |
| **CG-6** | **COSMO 2.0 数据迁入云端表验证** | **未完成** | 依赖 CG-1、CG-2、CG-4 | 将虚构 2.0 夹具（含原图与历史）经预览式导入写入云端 `wrong_problems` / `attempts` / `problem-images`，验证无损、不覆盖且 RLS 隔离生效 |
| **CG-7** | **Edge Functions Secrets 与外部模型合规核验** | **未完成** | 依赖 CG-1 与第 8 章 D-06/D-07 拍板 | 外部模型/OCR Key 仅存 Supabase Secrets；核实所选厂商官方最新单价及「API 数据不用于训练」条款；同步设置供应商端 Billing Hard Cap |
| **CG-8** | **真实 OCR 百题基准集盲测 & 80 题变式抽测（门禁 G2A）** | **未完成** | 依赖 CG-7（接入真实外部 OCR 与推理模型后） | 达到第 1.4 节 G2A 指标（印刷 OCR 字符 ≥95%/公式 ≥88%、修正耗时 P50 ≤25s、A 级可交付率 ≥85%、已知错题拦截 100%、5–10 种子用户 ≥7 天跨日试跑） |

---

## 10. 诚实标注规范（红线制度）

### 10.1 四档实现状态口径（代码、UI 与交付报告统一强制使用）

| 状态档位 | 严格定义 | Phase 2A 典型归属 | 允许的 UI 徽章 / 文案 | 严禁出现的误导措辞 |
| :--- | :--- | :--- | :--- | :--- |
| **已实现** | 真实生产级算法/引擎已本地或服务端运行并经自动化验证通过 | `SymPy 1.12` 独立验算与等价判题、KaTeX 渲染、掌握度引擎、PGlite 8 表 RLS、配额/幂等/熔断机制 | `SymPy 表达式已验算`（仅 A 级实跑通过）、`规则已核查（非完全符号证明）`（仅 B 级实跑通过） | 严禁写“100% 正确”“绝对无误”“AI 已保证正确” |
| **本地确定性实现** | 无外部大模型参与，由服务端确定性规则/参数化数学模板生成（若过 SymPy 则仅声明验算事实，不伪装成外部大模型） | 无外部 AI Key 时的参数化 16 考点变式生成、本地关键词/错因诊断规则、高危公式启发式扫描 | `本地确定性生成 · 未接外部 AI`（如经 SymPy 通过可并列显示 `SymPy 表达式已验算`） | 严禁写“大模型实时生成”“GPT/Gemini 智能出题” |
| **模拟** | 静态兜底模板或本地演示存储占位，未经真实符号验算或未连真实云端数据库 | 兜底静态练习模板、无 Supabase 环境时的 `localStorage` 本地演示模式 | `模拟模板 · 未经 SymPy 验算`、`本地演示模式（未接云端 Supabase）` | 严禁显示 A/B 级绿色或蓝色已验证徽章 |
| **未接入** | 尚未接入外部真实服务/云端项目，仅保留标准接口与降级路径 | 未配置外部 Key 时的真实 OCR 识别与外部大模型推理、未建项目时的云端 Supabase 实测、Phase 3 的 Dashboard/Map/Analytics | `未接入（已降级手动录入）`、`云端门禁待完成` | 严禁制造“假加载条 + 假识别结果”或虚构准确率 |

### 10.2 四条强制 UI 与算法诚实红线

1. **C 级提示条常驻**：凡属 `C_HUMAN_REVIEW`（如 `math-other-00` 兜底题、证明/开放/建模题）或 `MOCK_TEMPLATE` 的变式卡片，顶部必须常驻醒目琥珀色提示条 `AI/模板生成参考 · 未经自动验算，请对照步骤人工复核`，并提供 `标记题目/解析疑似有误` 按钮；**绝对禁止出现绿色对勾或“已验证”字样**。
2. **不确定判分走 `uncertain` 绝不判错**：`/api/grade` 在解析失败、SymPy 超时、表达式维度不匹配时，必须返回 `verdict = 'uncertain'`，**不扣减掌握度、不重置复练阶段、不记入错答流水**；引导用户调整输入格式无惩罚重交，或展开解析后主动自评（记为 `self_checked_fallback`，权重 `0.6`）。
3. **不虚报 OCR 准确率**：未接入外部 OCR/本地无 `tesseract` 时如实声明未接入；即便后续接入外部 OCR，前端确认后一律标注 **`用户已确认`**（允许随时修改并递增 `stem_version`），绝不写“识别正确”或“100% 准确”；OCR 指标仅在真实跑完 ≥100 题脱敏基准集后按实测数字报告。
4. **不虚报知识掌握度**：继续严格执行 `src/lib/mastery.ts` 规则——样本 `< 3` 或有效权重 `< 2.0` 强制标「证据不足 · 学习中」；跨日必须满足自然日不同且间隔 `≥ 18h`；看解析/极短时长/24h 同变式权重归零；纯自评/模拟/C 级证据最高封顶「待巩固（纯自评）」，绝不虚标「已掌握」。

---

## 11. 本阶段实际执行顺序（小块拆分）与每块真实证据要求

> **执行纪律**：严禁一次性大改动；每完成一个小块（Slice），必须跑通该块对应的自动化验证并落盘真实命令输出至 `phase2a-evidence/`，确认无回归后再推进下一小块。

| 顺序 | 执行小块（Slice） | 交付范围 | 必交真实证据（落盘 `phase2a-evidence/`） |
| :---: | :--- | :--- | :--- |
| **S1** | **数据库增量迁移与 8 表 RLS 防篡改** | 新增 `0002_phase2a_ai_sympy.sql` + `0002_phase2a_ai_sympy.down.sql`；扩展 `scripts/g1/rls-test.mjs` 与 `backup-restore-drill.mjs` 覆盖 8 表与防篡改、验证 `0001→0002→down` 回滚。 | `s1-rls-8tables-output.txt`（8 表全过 + 防篡改拒写原始报错）、`s1-backup-rollback-output.txt`（8 表备份恢复 + down 回滚校验） |
| **S2** | **本地 Python `SymPy 1.12` 验算与判题沙箱** | 搭建 `services/sympy-verifier/`（安全解析、2s/256MB 子进程隔离、16 考点 A/B/C 验算 + 等价判题 + `uncertain` 路径）及 `pytest` 测试集（含 ≥20 反例、≥100 答案对、恶意载荷）。 | `s2-sympy-version.txt`（`python3 -c "import sympy; print(sympy.__version__)"`）、`s2-pytest-output.txt`（全部通过率、反例 100% 拦截、答案对准确率统计） |
| **S3** | **服务端 API 网关、适配层与成本/配额/幂等引擎** | 搭建 `server/` 网关与 6 个 `/api/*` 端点；实现 `ModelAdapter`（外部接口 + 16 考点本地确定性数学生成器）、`OcrAdapter`（接口 + 无 `tesseract` 降级 + 高危公式扫描）、幂等键、配额、预算熔断、L0–L3 降级链与脱敏日志。 | `s3-api-integration-output.txt`（6 端点实跑响应摘要、幂等连发 3 次仅扣 1 次证明）、`s3-fault-injection-output.txt`（L0→L1→L2→L3 与 2 次重试拦截实测输出） |
| **S4** | **前端领域类型、存储 v2 演进与 KaTeX 50 例加固** | 更新 `src/types/domain.ts`、`src/lib/storage.ts`（v1→v2 无损迁移）、新增 `src/lib/apiClient.ts`；将 `mathRender.test.ts` 异常用例扩充至 **50 条**；回归 `mastery.ts` 与 `migrateV2.ts`。 | `s4-vitest-output.txt`（v1→v2 迁移、2.0 回归、KaTeX 50 条异常 0 崩溃、掌握度 A/B 晋级与纯自评封顶测试全过） |
| **S5** | **Core 工作台升级（OCR 降级 + 公式逐项核对 + 诊断）** | 更新 `CorePage.tsx`，新增 `FormulaChecklist.tsx`、`MathToolbar.tsx`；接通 `/api/ocr/recognize` 与 `/api/diagnose`；落实 `用户已确认`、`ocr_raw` 留存与 `ai_inferred`/`user_edited` 分离。 | `s5-core-tests-output.txt` + 手机端截图（原图对照手动降级、公式核对卡片、诊断参考标注） |
| **S6** | **Lab 实验室升级与 Knowledge / Account / Home 最小联动** | 更新 `LabPage.tsx`、`Badges.tsx`、`KnowledgePage.tsx`、`AccountPage.tsx`、`HomePage.tsx`；接通按需变式、SymPy 验算明细抽屉、自动判题与 `uncertain` 交互、旧变式过期提醒、只读配额与四档诚实状态显示。 | `s6-build-output.txt`（`npm run build` 0 error）、`s6-lab-integration-output.txt`（A/B/C 徽章与 `uncertain` 不判错验证） |
| **S7** | **全链路 E2E、红线虚标审查与 Phase 2A 交付收口** | 跑通全量 `build + vitest + pytest + api + fault + rls + backup + Playwright 手机端 E2E`；执行密钥扫描、虚标审查、COSMO 2.0 `index.html` md5 核验；编写 `PHASE2A-交付报告.md`（明确区分本地已完成项与第 9 章云端待完成门禁）。 | `s7-playwright-output.txt` + 手机端 E2E 关键阶段截图、`s7-secret-and-honesty-audit.txt`、`s7-cosmo2-md5.txt`、`PHASE2A-交付报告.md` |

## 12. 正式执行指令细则对齐（Ren 转达，2026-12-20）

### 12.1 AI Engine 四层架构（第 5 章的正式命名）
1. **AI Gateway（统一入口）**：所有 AI/OCR/验算请求唯一入口，负责配额检查、幂等、超时、用量账本、诚实标注注入。
2. **Provider Adapter（多服务商适配）**：外部大模型/OCR 服务商各自适配器，不绑定单一服务商；未配置凭据时适配器返回 `unavailable`，禁止编造结果。无凭据无付费预算：禁止注册付费、绑卡、产生 API 费用。
3. **Task Router（任务路由）**：按任务类型分配——OCR/诊断/变式生成走外部模型（未接时本地确定性实现）、验算/判题走本地 SymPy 真实符号计算。
4. **Fallback（降级）**：超时/异常/不可用/未配置四种触发，四级降级 L0→L3（见 5.5）。

真实能力边界：SymPy 本地真实接入真测；OCR 保留接口暂未接真实服务；大模型保留适配接口暂未接；变式生成区分规则生成与真实模型生成；未接真模型前不得宣称 AI 分析。

### 12.2 六模块规划
| 模块 | 边界 |
| :--- | :--- |
| Core | 录入、编辑、管理、数据流；OCR 接口与人工校正、规则诊断建议 |
| Knowledge | 考点关联、薄弱点分析（本地统计）、档案检索筛选 |
| Lab | 变式训练、练习记录、自评闭环、A/B/C 徽章与判题降级 |
| AI Engine | 四层适配架构 + SymPy 本地服务 + 配额/降级 |
| Data Layer | 统一数据接口（本地实现先行，签名对齐云表，为 Supabase 云迁移做准备） |
| UI/UX | 视觉规范、交互、移动适配（390×844 真机视口验证） |

### 12.3 每模块交付标准
修改文件清单、实际命令、测试数量与通过情况、运行截图或输出证据、异常处理测试、对已有模块影响、回滚方法。只写代码/只展示页面/只文字说明不算通过；协调者独立重跑关键测试。

### 12.4 最终验收重点
架构真落地、API 与数据库一致、核心功能真运行、SymPy 真符号计算、AI 已接/未接区分准确、无越权/敏感泄漏、手机端正常、G1 回归通过、回滚可靠。

## 13. G1 云端补测结果纳入（2026-12-20）

云端隔离测试项目 `cosmo-3-test`（https://yhlonodsijmtbtkqiwnx.supabase.co，Free，非生产）已可用：迁移真实执行、双虚构账号真实 JWT RLS 29/29、私有桶 `problem-images` 隔离全过、逻辑导出备份演练 PASS。service_role 未取用、不要取；publishable key 在 `scripts/g1-cloud/` 测试脚本中（可公开的发布密钥）。

重要发现：`0001_init.sql` 缺表级 GRANT，本地 PGlite 未暴露，云端 authenticated 全 403。已固化为仓库迁移 `supabase/migrations/0002_grants.sql`（含 revoke TRUNCATE/REFERENCES/TRIGGER）；Phase 2A 新表迁移顺延为 `0003_phase2a.sql` 且必须自带 GRANT。详见 `G1-云端补测报告.md`。

生产前待办（接真实用户数据前）：
1. 邮箱确认/SMTP 策略：`mailer_autoconfirm=false`，公开注册确认流程未测通（内置发信限流），需决定保持确认+自定义 SMTP 或评估关闭确认风险。
2. 备份自动化：Free 无可用自动备份，需定时逻辑导出+异地保存+恢复演练，Storage 对象单独备份；付费备份需 Ren 批准。
3. 生产另建 Ren 本人账号下的 Supabase 项目，隔离测试项目不转生产。
