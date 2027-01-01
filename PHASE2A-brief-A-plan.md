在 ~/workspace/cosmo-3 工程内只写一个文件 PHASE2A-开发计划.md，不要改任何代码。背景：COSMO 3.0 Phase 2A，GPT 批准 G1 有条件通过。先读 PHASE1-交付报告.md、G1-测试报告.md、README.md、src/types/domain.ts、supabase/migrations/0001_init.sql 的表结构，并参考 ~/workspace/proactivity/cosmo-wrong-problem/COSMO-3.0-方案修订版.md 第1-5章与第7章 Phase 2A 定义（只读，绝不修改该目录任何文件）。

计划必须包含：
1. 开发目标与功能边界（In/Out Scope 表；不扩大范围：只做 Core+Lab+Knowledge 数学16考点闭环；Dashboard/Map/Analytics 后置 Phase 3）
2. 模块拆分、任务、依赖关系、每模块验收标准（表格）
3. 页面与模块改动范围（Home/Core/Lab/Knowledge/Account 各改什么、不改什么）
4. 数据库及 API 接口定义：现有6表 + 新增 variant_verifications、ai_usage_ledger 两表字段与 RLS；服务端 API 端点表（方法/路径/请求/响应/错误码）：OCR、诊断、变式生成、SymPy验算、判题、配额查询
5. AI Engine 接入架构：ModelAdapter 适配层（外部AI未接通时本地确定性实现）、OCR 适配层（本地无 tesseract 时接口+降级手动录入）、SymPy 本地 Python 服务（环境已有 sympy 1.12）、四级降级链 L0-L3、成本/配额控制（每日配额、幂等键、预算熔断、用量账本）、API key 只在服务端
6. 数据结构与迁移影响（localStorage schema 演进、2.0迁移兼容、云端迁移顺序）
7. 测试方案（单测/集成/Playwright/RLS/故障注入/虚标审查）
8. 回滚方案（代码、数据、迁移三层）
9. 云端门禁清单（Supabase 云端验证仍是接真实用户数据前强制门禁，列明未完成项）
10. 诚实标注规范：已实现/本地确定性实现/模拟/未接入 四档定义，C级提示条，不确定判分走 uncertain 不判错，不虚报 OCR 准确率与掌握度
11. 本阶段实际执行顺序（小块拆分）与每块真实证据要求

写完后只回复文件路径与行数。不要运行构建，不要改其他文件。
