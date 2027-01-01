# COSMO 3.0 Phase 2A 交付报告

- **日期**：2026-12-20
- **工程**：`~/workspace/cosmo-3/`
- **依据**：GPT 批准 G1 有条件通过 + Ren 转达 Phase 2A 正式启动通知；计划见 `PHASE2A-开发计划.md`（362 行，含四层 AI Engine、六模块、每模块交付标准、云端门禁）
- **G1 状态**：G1 后续云端补测经 GPT 验收通过，**G1 测试阶段正式关闭**。`cosmo-3-test` 保持隔离测试、不接真实学生数据；不擅自建生产 Supabase、不用真实用户邮箱；暂不注册 SMTP、不产生费用；Storage 文件备份/真异地备份/定时调度记为生产前必做。
- **执行分工与诚实说明**：反重力（agy gemini-4-neon-high，1.6.1 最新版）按小块逐块执行——A 计划（约 3.7 分钟）、B AI Engine（约 9.1 分钟）、C SymPy 服务（约 7.9 分钟）、D UI/Data（约 8.6 分钟），每块落盘后协调者（Muse）独立重跑关键测试复验；无中断、无接手。协调者另补了 `VITE_SYMPY_ENDPOINT` 前端接线（公开 URL，非密钥）并重跑构建/单测。
- **红线核实**：COSMO 2.0 `index.html` 开始/结束 md5 均为 `8ec9e7923184300207ccab5ae05ef0dd`，零修改；全部虚构数据；未公开部署、未注册付费、未绑卡、未产生 API 费用；密钥扫描 `SECRET_SCAN_CLEAN`；无「识别正确/100% 正确」虚标文案（`phase2a-evidence/secret-scan-output.txt`）。

## 功能清单（诚实标注）

| 模块 | 状态 | 说明 |
| :--- | :--- | :--- |
| AI Gateway（统一入口） | **本地实现** | `src/lib/aiEngine/gateway.ts`：幂等→配额/熔断→路由→降级→账本；未配置外部服务显式标注 source，绝不宣称 AI 分析 |
| Provider Adapter | **接口+骨架，未接真实服务商** | `providers/httpAdapter.ts` 超时/重试1次/错误映射；无 endpoint 返回 unavailable；无任何真实 key，key 只允许服务端注入 |
| Task Router | **本地实现** | ocr/diagnose/generate→外部（未配置降级本地）；verify/grade→SymPy 适配器（注入式 fetcher） |
| Fallback 四级降级 | **本地实现** | L0→L1 本地确定性→L2 缓存模板→L3 手动/自评；超时/异常/不可用/未配置四触发 |
| 配额/成本控制 | **本地实现** | 按任务日配额、日成本熔断、幂等去重不重复计费、用量账本可序列化（`quota.ts`） |
| OCR | **接口保留，未接真实服务** | 本地无 tesseract；返回 unavailable + 降级手动录入，绝不编造识别文本；风险扫描器 `ocrRisk.ts`（括号/l-1-I/0-O/上下标/LaTeX 告警）已实现；Core 页原图对照+「用户已确认」流程+12 个符号快捷键 |
| 错因诊断 | **本地规则实现（非 AI）** | 规则引擎匹配错因类别+置信度+依据，UI 标注「本地规则诊断·非AI」，用户可覆盖，`error_reason_source` 正确区分 |
| 变式生成 | **规则生成（非模型生成）** | 参数化模板覆盖 11 考点 × L1–L4，产出 stem/hint/solution/answer + `verification_spec`，标注「规则生成·非AI模型」；原模拟模板入口保留且标注不变 |
| SymPy A 级验算 | **本地真实接入** | `server/sympy_service.py`（标准库 HTTP，仅 127.0.0.1，sympy 1.12）：/health、/verify、/grade；白名单解析禁 eval/exec、危险输入 403、2s 子进程硬超时、超长拒绝。前端经 `VITE_SYMPY_ENDPOINT`（公开 URL）接线，空配置诚实显示「验算服务未连接·未验证」 |
| B 级规则验证 | **本地实现** | `ruleVerify.ts`：选项去重、容差、定义域/三角形/概率、参数抽样；徽章「规则已核查（非完全符号证明）」 |
| C 级人工复核 | **本地实现** | 仅格式校验，status 只能 format_only/failed 绝不 passed；常驻提示条+标记疑似有误 |
| 判题 | **本地真实（SymPy）+ uncertain 降级** | 等价判 correct/incorrect；解析失败/超时一律 uncertain→自评对照 `self_checked_fallback`，绝不判错 |
| 掌握度/间隔复习 | **沿用 Phase 1 并闭环** | 贝叶斯证据权重、跨日≥18h、防刷题、纯自评封顶；真实 `next_review_at` 调度 |
| Data Layer | **本地实现，云端待门禁** | `dataLayer.ts` 统一仓库接口（签名对齐云表）+ LocalStorage 实现；Supabase 实现有门禁断言，未接真实用户数据 |
| Knowledge 薄弱点 | **本地统计（非 AI）** | 学习中/待巩固考点+可靠性说明+同章关联，标注「纯本地统计·非AI分析」 |
| 数据库迁移 | **提案稿，未执行云端** | `phase2a-evidence/0003_phase2a.proposed.sql`：variant_verifications + ai_usage_ledger，FORCE RLS + GRANT + REVOKE；本地 PGlite 校验通过。`supabase/migrations/` 本任务未修改（0002_grants 由并行任务固化；注：本协调者在收到「不要重复创建」指令前已按上一条指令写入内容与云端补测报告一致的 0002_grants.sql，之后未再触碰 migrations 目录） |

## 真实运行证据（协调者独立重跑）

```bash
npm run build        # exit 0，tsc 零错误，vite built
npm test             # 7 文件 46/46 通过（G1 的 27 无回归，新增 aiEngine 15 + dataLayer 4）
npm run test:sympy   # 18/18 通过（函数层 14 + HTTP 集成 4，sympy 1.12）
npm run test:e2e     # 2/2 通过（390×844：原核心流程 + Phase 2A 流程）
```

- SymPy 活服务实测（`phase2a-evidence/sympy-live-curl.txt`）：/health 返回 sympy_version 1.12；/grade 等价式 4sqrt2/sqrt3 vs 4√6/3 判 correct（symbolic_equal）；中文写法判 uncertain + self_checked_fallback，不判错。
- 证据目录 `phase2a-evidence/`：agy A–D 各块输出、regression-output.txt、e2e-output.txt、secret-scan-output.txt、sympy-live-curl.txt、0003_phase2a.proposed.sql。
- G1 回归：原 27 单测全过；RLS/备份脚本未改动（`npm run test:rls`/`test:backup` 仍可用，本次未重跑云端）。

## 已知问题 / 未完成（不美化）

1. **外部大模型未接**：无服务商凭据、无付费预算。还差 Ren/GPT 决策：选哪家、预算上限、凭据经服务端注入（不进前端、不进聊天）。在此之前诊断=本地规则、变式=规则生成，UI 已如实标注。
2. **OCR 未接真实服务**：本地无 tesseract。还差：OCR 服务商选型+凭据，或本地装 tesseract（本环境 apt 出网受限装不上）。100 题评测集与准确率指标未测，不得虚报。
3. **SymPy 服务未部署到云端**：本地 127.0.0.1 真实可用；手机端真机使用需服务端部署（待生产门禁与部署决策），未部署前前端诚实显示未连接。
4. **0003 迁移未执行**：提案稿已本地校验；执行到 cosmo-3-test 或生产需另行授权（migrations 目录由并行任务负责）。
5. 变式规则生成覆盖 11/16 考点；其余考点走模板/C 级路径。80 题抽测、A 级可交付率等 G2A 量化门禁未测（需真实题集与模型接入后）。
6. KaTeX 补充用例（GPT 建议 20–30 条）未在本阶段补，记入下一阶段。

## 云端门禁状态（生产前必做）

- cosmo-3-test 隔离测试项目可用（真实 JWT RLS 29/29、私有桶隔离全过，见 `G1-云端补测报告.md`）；保持隔离、不接真实学生数据、不转生产。
- 生产前必做：Ren 本人账号另建生产 Supabase；邮箱确认/SMTP 策略（mailer_autoconfirm=false，公开注册确认未测通，暂不注册 SMTP）；备份自动化（Free 无自动备份，Storage 文件备份/真异地/定时调度）；SymPy 与 AI 服务端部署与密钥管理；0003 迁移正式执行与新环境验证。

## 回滚方法

- 代码：本阶段新增文件可整体移除（src/lib/aiEngine/、server/、dataLayer.ts、e2e/phase2a-flow.spec.ts），页面改动集中在 Core/Lab/Knowledge/App/Badges/storage 向后兼容扩展，移除后 Phase 1 行为恢复；localStorage schema 向后兼容，旧数据可读。
- 数据：未执行任何云端迁移、未改云端数据；本地演示数据可经 JSON 导出/导入恢复。
- 2.0 冻结基线未动，无需回滚。

## 下一阶段建议

1. Ren/GPT 复核本报告与各模块证据后再进下一模块（按 GPT 分块验收要求）。
2. 决策 AI/OCR 服务商与预算（服务端注入凭据）后接真实模型，跑 100 题 OCR 评测 + 80 题变式抽测冲 G2A 门禁。
3. 补 KaTeX 20–30 条代表性用例；变式规则覆盖扩到 16 考点。
4. 生产前门禁逐项落地（生产项目/SMTP/备份/SymPy 部署）。
