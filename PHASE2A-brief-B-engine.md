在 ~/workspace/cosmo-3 工程内完成 Phase 2A 模块 B：AI Engine 四层架构（纯 TS 逻辑层 + 单测），不要改页面 UI，不要改已有文件行为（可新增文件）。先读 src/types/domain.ts、src/data/taxonomy.ts、src/lib/mastery.ts 了解类型与考点。

新增 src/lib/aiEngine/ 目录，包含：
1. types.ts：AiTaskType（ocr/diagnose/generate_variant/verify/grade）、AiRequest/AiResponse 信封（idempotency_key、task、payload、source: 'local_deterministic'|'external_model'|'unavailable'、degraded:boolean、degrade_reason、latency_ms、usage{units,estimated_cost_cny}）、ProviderAdapter 接口、VerificationSpec 类型（task_type/symbols/expr/expected_answer_sympy/constraints/level A|B|C）、DiagnosisResult、OcrResult（raw_text、confidence|null、risk_spans[]、status）。
2. gateway.ts：AiGateway 统一入口 execute(task,payload)：配额检查→路由→执行→用量账本记录→超时控制；未配置外部服务时走本地确定性实现并标注 source，绝不宣称 AI 分析。
3. router.ts：TaskRouter 按任务类型分配 provider（ocr/diagnose/generate→external 未配置则 local；verify/grade→sympy 本地服务适配器接口，注入式 fetcher 便于测试）。
4. providers/localDeterministic.ts：本地确定性实现——错因诊断规则引擎（按题面关键词/考点/错答与正答差异特征匹配 ErrorReasonCategory，输出置信度与依据，标注「本地规则诊断·非AI」）、OCR 未接入实现（返回 status unavailable + 降级手动录入指引，不编造识别文本）、变式规则生成器（参数化模板，至少覆盖导数/三角/数列/圆锥曲线各 2 个考点、L1-L4，产出 stem/hint/solution/answer + verification_spec，标注 rule_generated）。
5. providers/httpAdapter.ts：外部模型 HTTP 适配器骨架（endpoint/超时/重试1次/错误映射；无 endpoint 配置时明确 unavailable；不含任何真实 key，key 只允许服务端注入的说明注释）。
6. fallback.ts：四级降级 L0 正常→L1 本地确定性→L2 缓存/模板→L3 手动/自评；超时/异常/不可用/未配置四种触发。
7. quota.ts：每日配额（按任务类型限额）、预算熔断（日成本上限）、幂等键去重（同 key 重复请求返回缓存结果不重复计费）、用量账本（内存+可序列化）。
8. ocrRisk.ts：OCR 低置信启发式风险扫描（括号不配对、l/1/I、0/O、上下标嵌套、LaTeX 告警），输出 risk_spans 供高亮。
9. ruleVerify.ts：B 级规则验证（选项去重、数值容差、定义域/三角形/概率范围、参数抽样）与 C 级格式校验（结构完整、KaTeX 可渲染用现有 mathRender、解析非空）；C 级结果 status 只能 format_only，绝不 passed 冒充验算。

单测 src/lib/__tests__/aiEngine.test.ts 至少 12 个：网关路由与标注、未配置降级、配额耗尽熔断、幂等去重、超时降级、诊断规则命中与低置信、OCR 未接入不编造、变式规则生成含 spec、B级拦截错误、C级不标 passed、风险扫描命中、账本记录。

约束：全部虚构数据；不接真实外部服务、不写任何 key；不改 src/pages；不改 2.0 任何文件。
完成后运行 npx tsc -b 与 npx vitest run src/lib/__tests__/aiEngine.test.ts，回复：新增文件清单、测试数与通过数、命令输出摘要。失败如实报。
