在 ~/workspace/cosmo-3 工程内完成 Phase 2A 模块 D：UI 接入 + Data Layer + 数据库迁移。先读 src/lib/aiEngine/ 全部、src/pages/CorePage.tsx、LabPage.tsx、KnowledgePage.tsx、src/lib/storage.ts、src/components/Badges.tsx、supabase/migrations/0001_init.sql。

任务：
1. Data Layer：新增 src/lib/dataLayer.ts 统一数据接口（WrongProblemRepository/AttemptRepository 接口 + LocalStorage 实现包装现有 storage，注明云端 Supabase 实现待门禁、接口签名与云表字段对齐）；页面尽量改走接口（改动最小化，不重写页面）。
2. Core 页：OCR 流程 UI——上传图片后显示「OCR 服务未接入」诚实提示 + 降级手动录入（保留原图对照）；题面编辑区加公式符号快捷插入按钮（分数/根号/上下标等至少 8 个）；保存时走 AiGateway 本地规则诊断给出建议错因（标注「本地规则诊断·非AI」+置信度，用户可改，error_reason_source 正确区分）；ocr_status 正确落 manual_input/user_confirmed，徽章文案「用户已确认」严禁「识别正确」。
3. Lab 页：变式生成改走 AiGateway 规则生成（标注「规则生成·非AI模型」），每题显示 A/B/C 验证徽章与真实状态：A级仅当 SymPy 服务真实返回 passed 才显示「SymPy 表达式已验算」，服务不可达时显示「验算服务未连接·未验证」绝不假装通过；B级「规则已核查（非完全符号证明）」；C级常驻提示条「未经自动验算，请人工复核」+ 标记疑似有误按钮。判题：输入答案提交→走 grade（SymPy 服务不可达或 uncertain 时不判错，走自评对照流程 grade_source=self_checked_fallback）；保留原模拟模板入口但标注不变。练习记录/自评闭环与掌握度更新保持现有逻辑。
4. Knowledge 页：考点关联与薄弱点分析小节（基于现有 mastery 状态：薄弱考点列表=待巩固/学习中且可靠性说明，纯本地统计标注，不宣称 AI 分析）。
5. 数据库：新增 phase2a-evidence/0003_phase2a.proposed.sql（提案稿；migrations 目录由并行任务负责，本任务禁止修改 migrations/ 任何文件，0002_grants 已另行固化不要重复创建）：variant_verifications 表（字段按方案2.3节）+ ai_usage_ledger 表（user_id/task/provider/units/estimated_cost_cny/idempotency_key/created_at），两表 ENABLE+FORCE RLS + auth.uid()=user_id 策略（verifications 经 variant 归属或 user_id 列，二选一写清）；只写 SQL 不执行云端。注意 G1 云端补测教训：新表必须同时写 GRANT（authenticated 的 select/insert/update/delete）并 revoke truncate/references/trigger，否则 PostgREST 在 RLS 前 403。
6. e2e：更新或新增 Playwright 用例覆盖 Core 手动录入+规则诊断标注、Lab 规则变式+A/B/C徽章+C级提示条、uncertain 自评路径；手机视口保持 390x844。
7. 单测补充 dataLayer 接口测试至少 3 个。

约束：不改 2.0；虚构数据；无 key 进前端；未接能力诚实标注；保持现有 27+ 测试不回归。
完成后运行 npm run build、npm test、npm run test:e2e，回复修改文件清单、各命令结果、测试数。失败如实报，不要美化。
