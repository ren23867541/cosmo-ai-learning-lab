# COSMO 3.0 Phase 2A Closure 收尾验收报告

- **日期**：2026-12-20
- **依据**：GPT Phase 2A 复核结论——核心开发有条件通过、不推倒重做、暂不宣布完全验收；只做 Closure 六项，不启动 Phase 2B。
- **执行方式**：第 6 项 KaTeX 派反重力（agy gemini-4-neon-high）小块执行、协调者独立重跑复验；其余五项协调者亲自写脚本/测试真实运行。每项原始输出保留在 `phase2a-closure-evidence/`，失败如实记录（见第 5 项首跑记录）。
- **本报告不自行宣布全部通过**，交 GPT 最终验收。

## 一、已通过（Phase 2A 原交付，Closure 未推翻）

- AI Engine 四层架构（Gateway → Provider Adapter → Task Router → Fallback）、配额/日成本熔断/幂等/账本：本地实现。
- SymPy 本地真实接入（127.0.0.1、白名单解析、危险输入 403、2s 硬超时、uncertain 不判错）。
- 掌握度/间隔复习闭环（跨日 ≥18h、防刷题、自评封顶）。
- G1 已关闭：本地 RLS 53/53、云端真实 JWT RLS 29/29、私有桶隔离、0002 新环境验证 15/15。
- 红线：COSMO 2.0 `index.html` md5 前后均为 `8ec9e7923184300207ccab5ae05ef0dd` 零修改；无真实学生数据；未公开部署；未接外部付费、未注册账号、未绑卡；密钥扫描 `SECRET_SCAN_CLEAN`（`08-secret-scan-and-md5.txt`）。

## 二、补测通过（Closure 六项）

### 1. SymPy 验收证据 ✅

脚本 `scripts/closure/sympy_acceptance.py` 真实 HTTP 调本地 SymPy 服务（原始记录 `01-sympy-acceptance-output.txt` / `.json`）：

- **故意错误/无效变式 24 个，拦截 24/24（100%）**：错误导数系数/符号/链式法则、错误等价变形、方程漏根/多根/符号错、错误数列求和、数值容差外、危险输入（`__import__`/属性访问/`eval`，403）、超长（400）、不可解析/未知任务/空表达式（uncertain 不放行）。
- **判题对 110 组**：等价 50 组判 correct 50/50；不等价 50 组判 incorrect 50/50；不可解析 10 组判 uncertain 10/10、误判错 0。
- **准确率口径**：等价正确率 100%、不等价判错率 100%、确定性判题准确率（correct+incorrect 中的判对比例）100%、可判题 uncertain 率 0%、不可解析 uncertain 率 100%。uncertain 一律不判错、不计入错误。

### 2. 16+1 考点覆盖核对 ✅（含一处虚报修复）

逐考点审计（`02-coverage-audit.json`，测试断言锁定）：

| 覆盖状态 | 数量 | 考点 |
| :--- | :--- | :--- |
| 规则生成（参数化模板 + A/B 级 verification_spec） | **11/16** | deriv-01/02/03、trig-01/03、seq-01/02/03、conic-01/02/03 |
| 仅模板（C 级兜底模板 + 章节模拟模板） | **5/16** | deriv-04 极值最值、trig-02 恒等变换、trig-04 图像性质、seq-04 裂项错位、conic-04 弦长中点弦 |
| 兜底模板 | **1** | math-other-00 其他数学考点 |

- **发现并修复虚报**：未覆盖考点此前仍返回 `origin_tag='rule_generated'` 与「本地规则模板生成」标签。已改为 `origin_tag='local_template_fallback'`、标签「本地兜底模板·C级人工复核（非规则生成覆盖·非AI）」，spec 强制 C 级；测试逐考点断言锁定。
- **修复过期 UI 文案**：HomePage 原文案称 SymPy 属 Phase 2 规划、变式全为模拟模板，已改为如实标注「规则变式覆盖 11/16、其余章节模拟模板、SymPy 本地已接入、OCR/外部大模型未接入」。
- 章节模拟模板（mockVariants）对各章存在且题干强制含「模拟模板」标注，测试锁定。

### 3. 六个 API 端点集成测试 ✅

以计划 4.4 节六端点为准（`03-api-integration.json` 记录每端点请求响应全量）：

| 端点 | 实现形态 | 实测结果 |
| :--- | :--- | :--- |
| POST /api/ocr/recognize | 网关 ocr 任务（OCR 未接） | ok=false、L2 手动降级、raw_text=null 不编造 |
| POST /api/diagnose | 网关 diagnose（本地规则） | ok、L2、标注非 AI |
| POST /api/variants/generate | 网关 generate_variant（规则生成） | ok、origin_tag=rule_generated、含 verification_spec |
| POST /api/verify/sympy | 网关 verify → **真实 SymPy HTTP 服务** | 正确 spec passed、错误 spec failed，L0 |
| POST /api/grade | 网关 grade → **真实 SymPy HTTP 服务** | correct / incorrect / uncertain 三态正确 |
| GET /api/quota | QuotaManager + 账本 | 配额检查 allowed、账本 fallback_level 与响应一致 |

诚实说明：当前无独立 HTTP 网关进程，六端点为网关逻辑端点（前端进程内调用）；verify/grade 经真实 HTTP 到本地 SymPy 服务。生产形态（Edge Functions 网关）属生产前门禁，未虚报为已部署 API。

### 4. L0–L3 故障注入与定义统一 ✅（含一处不一致修复）

- **发现不一致**：计划 5.5 节定义 L1=异构备用、L2=缓存/本地确定性/手动、L3=配额/预算熔断；原代码把本地确定性标 L1、手动终局标 L3。
- **已统一到计划定义**：`FALLBACK_LEVEL_LABELS`、网关 handler 映射（L0 主力 / L1 异构备用，未配置如实记 unconfigured 跳过 / L2 缓存→本地确定性→手动终局 / L3 仅配额与预算熔断）、OCR 手动降级改 L2、0003 提案 `fallback_level` 默认值改 L2；既有测试期望同步更新。
- **故障注入实测**（`04-fault-injection.json`）：L0 超时→L1 备用成功（trail 记 L0:timeout、账本 L1）；L0 500+L1 失败→L2 本地确定性（trail L0,L1、账本 L2）；全未配置→L2 手动终局（绝不 L3）；配额耗尽→唯一 L3（QUOTA_EXCEEDED、账本 L3）。代码、账本日志、honest_label 三处层级一致，测试断言锁定。

### 5. 数据库迁移核对 ✅（未动云端）

脚本 `scripts/closure/migration-audit.mjs` 本地 PGlite 真实执行（`05-migration-audit-output.txt`，9/9 PASS；首跑 1 项失败为审计脚本漏填 `idempotency_key`，已修正重跑，失败记录保留在执行过程说明中）：

- **依赖关系**：0003 单独在全新库执行失败（`verification_level_enum` 不存在）——依赖 0001 的枚举与表；规范顺序 **0001 → 0002 → 0003**。
- **0002 与 0003 关系**：0002 只补 0001 六表的 GRANT；0003 新建 `variant_verifications` + `ai_usage_ledger` 并自带 GRANT/REVOKE，不依赖 0002 的授权内容、与 0002 无冲突；0002 在 0003 后幂等复跑授权矩阵不变（authenticated 29 行、anon 仅 taxonomy SELECT、无危险权限）。
- 全序执行后：8 表 FORCE RLS、29 策略；双账号对新表 RLS 隔离实测（B 读/删 A 为 0）；0003 复跑成功（幂等）。
- **未擅自执行云端迁移**：0003 仍为 `phase2a-evidence/` 提案稿，未进 `supabase/migrations/`，cosmo-3-test 云端环境未触碰、G1 成果完好。

### 6. KaTeX 代表性用例 ✅

反重力新增 `src/lib/__tests__/katex-closure.test.ts` **27 条**（常见高中公式 6、分数根式上下标 5、多行/矩阵 5、中英混排 4、边界嵌套 7），协调者独立重跑：mathRender 6 + closure 27 = **33/33 通过**（`06-katex-agy-output.txt`）。

### 全量回归

```
npm run build        # exit 0
npm test             # 9 文件 86/86（原 46 无回归，新增 closure 13 + katex-closure 27）
npm run test:sympy   # 18/18
npm run test:e2e     # 2/2（390×844）
```
原始输出 `07-regression-output.txt`。注：首轮构建曾因 closure 测试 Node 内置模块类型与一处恒真条件失败，已修复后重跑全绿，失败不隐瞒。

## 三、未完成（诚实清单）

1. **外部大模型未接**：无服务商凭据、无付费预算；诊断=本地规则、变式=规则生成，UI 如实标注。等 Ren/GPT 定服务商与预算、凭据服务端注入。
2. **OCR 未接真实服务**：本地无 tesseract；100 题评测集与准确率未测，不得虚报。
3. **规则生成覆盖 11/16**：5 个考点仅模板（见第 2 项），扩覆盖属后续阶段，未在本 Closure 扩范围。
4. **独立 HTTP API 网关未建**：六端点为逻辑端点，生产 Edge Functions 网关未部署。
5. **SymPy 服务未云端部署**：本地真实可用；手机真机需服务端部署。
6. **0003 未执行云端、未进 migrations 目录**：提案稿本地校验通过，正式迁移需另行授权。

## 四、生产前门禁（不变）

- 生产 Supabase 须 Ren 本人账号另建，cosmo-3-test 保持隔离测试、不接真实学生数据、不转生产。
- 邮箱确认/SMTP 策略（暂不注册 SMTP、不产生费用）。
- 备份自动化：Storage 文件备份、真异地备份、定时调度（Free 无自动备份）。
- AI/OCR 服务商选型、预算与服务端密钥管理；SymPy 服务端部署。
- 0003 正式迁移与新环境验证；G2A 量化门禁（100 题 OCR 评测、80 题变式抽测）待真模型接入后。

## 证据索引

`phase2a-closure-evidence/`：01 SymPy 验收、02 覆盖审计、03 API 集成、04 故障注入、05 迁移审计、06 KaTeX、07 全量回归、08 密钥扫描与 2.0 md5。
新增/修改：`scripts/closure/`（2 脚本）、`src/lib/__tests__/closure.test.ts`、`katex-closure.test.ts`；修复 `fallback.ts`/`gateway.ts` 层级定义、`localDeterministic.ts` 未覆盖考点标签、HomePage 文案、0003 提案默认值。

交 GPT 最终验收，不自行宣布 Phase 2A 全部通过。
