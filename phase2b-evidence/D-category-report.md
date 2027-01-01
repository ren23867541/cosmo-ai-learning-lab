# Phase 2B 模块 D：uncertain 68 组真实 HTTP 实测分类统计报告

- 引擎版本：`sympy-1.12`，`domain_check_enabled=True`，`domain_check_version=2b-domain-v1`，硬超时 `2.0s`
- 冻结测试集：`scripts/phase2b/uncertain_cases.json`（md5 `539245d6bfcbd7ca22b905c4b30f6f95`，共 68 组，零修改）
- 独立审查记录：`phase2b-evidence/CD-independent-review.md`（md5 `d4aab1def870b5053464481ea739a9ef`，覆盖率 68/68 = 100%，W0 标注争议组 0）
- §5.2 实现期争议清单：`phase2b-evidence/D-dispute-log.md`（争议未决 1 组：`D-UNC-CPX-006`，提请 GPT 裁决，未修改冻结期望）
- 判题服务实现：`server/sympy_service.py`（md5 `7abfab3eea1f5d4d905c4f13634e2faf`）

## 1. 总体指标汇总（双口径透明披露）

| 指标 | 非争议口径（§5.2 扣除未决争议 67 组） | 全量原始口径（冻结 68 组） | 备注 |
| :--- | ---: | ---: | :--- |
| 样本分母 | 67 | 68 | 差异 1 组为 `D-UNC-CPX-006`（见 `D-dispute-log.md`） |
| 四态完全匹配 | 67/67 (100.00%) | 67/68 (98.53%) | 冻结期望未改 |
| **误判错（false_incorrect）** | **0** | **0** | 应 correct/warning/uncertain 却判 incorrect（硬指标 = 0） |
| **误判对（false_correct）** | **0** | **1** | 全量口径唯一差异为真恒等式 `D-UNC-CPX-006` 被严格证明为 `correct` |
| 保守降级 uncertain（非误判） | 0 | 0 | 应确定态却保守降级为 uncertain |
| warning 差异（correct vs warning） | 0 | 0 | 应 correct 判 warning 或反之 |
| 整体 uncertain 率（实测） | 41/67 (61.19%) | 41/68 (60.29%) | 冻结期望 uncertain 为 42/68 (61.76%) |

### 四态分布对照

| 四态 | 冻结期望数 | 实测数 |
| :--- | ---: | ---: |
| `correct` | 14 | 15 |
| `correct+warning` | 6 | 6 |
| `incorrect` | 6 | 6 |
| `uncertain` | 42 | 41 |

## 2. 按类别拆分统计（含 uncertain 率）

| 类别 | 总数 | 期望 uncertain | 实测 uncertain | 实测 uncertain 率 | 四态完全匹配 | 误判错 | 误判对 | 保守降级 | 非匹配 ID |
| :--- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | :--- |
| `domain` | 9 | 5 | 5 | 55.6% | 9/9 | 0 | 0 | 0 | — |
| `radical` | 9 | 5 | 5 | 55.6% | 9/9 | 0 | 0 | 0 | — |
| `logarithm` | 9 | 5 | 5 | 55.6% | 9/9 | 0 | 0 | 0 | — |
| `parameter` | 9 | 5 | 5 | 55.6% | 9/9 | 0 | 0 | 0 | — |
| `piecewise_absolute` | 9 | 5 | 5 | 55.6% | 9/9 | 0 | 0 | 0 | — |
| `complex_identity` | 11 | 8 | 7 | 63.6% | 10/11 | 0 | 1 | 0 | D-UNC-CPX-006 |
| `timeout` | 5 | 5 | 5 | 100.0% | 5/5 | 0 | 0 | 0 | — |
| `abnormal_input` | 7 | 4 | 4 | 57.1% | 7/7 | 0 | 0 | 0 | — |

## 3. 超时组专项审计（2s 硬超时、无挂死）

- 超时组总数：5；全部返回 `uncertain`：`True`；全部命中 `TIMEOUT`（HTTP 408）：`True`
- 服务端 `latency_ms` 最大值：`2019.78 ms`；客户端 `wall_ms` 最大值：`2021.45 ms`（含本地子进程回收与 HTTP 往返，无挂死）

| ID | HTTP | verdict | error_code | latency_ms | wall_ms |
| :--- | ---: | :--- | :--- | ---: | ---: |
| `D-UNC-TMO-001` | 408 | `uncertain` | `TIMEOUT` | 2007.61 | 2009.13 |
| `D-UNC-TMO-002` | 408 | `uncertain` | `TIMEOUT` | 2019.78 | 2021.45 |
| `D-UNC-TMO-003` | 408 | `uncertain` | `TIMEOUT` | 2008.75 | 2010.24 |
| `D-UNC-TMO-004` | 408 | `uncertain` | `TIMEOUT` | 2009.94 | 2011.4 |
| `D-UNC-TMO-005` | 408 | `uncertain` | `TIMEOUT` | 2008.63 | 2010.2 |

## 4. 模块 D 首轮基线（修复前）vs 修复后对照

| 指标 | 修复前（模块 C 后基线） | 修复后（模块 D 终版） | 变化 |
| :--- | ---: | ---: | :--- |
| 四态完全匹配 | 51/68 | 67/68 | +16 |
| 误判错（false_incorrect） | 11 | 0 | -11 |
| 误判对（false_correct） | 3 | 1 | -2 |
| 保守降级 uncertain | 3 | 0 | -3 |

### 状态发生变化或原存在误判的样本明细

| ID | 类别 | student => expected | 冻结期望 | 修复前实测 | 修复后实测 | 变更性质 |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `D-UNC-RAD-002` | `radical` | `((x - 1)^3)^(1/3)` => `x - 1` | `uncertain` | `correct+warning` | `uncertain` | 原误判对 -> 已对齐期望 |
| `D-UNC-RAD-004` | `radical` | `sqrt(a^2*(x^2 + 1))` => `a*sqrt(x^2 + 1)` | `uncertain` | `incorrect` | `uncertain` | 原误判错 -> 已对齐期望 |
| `D-UNC-RAD-005` | `radical` | `sqrt(a - x)*sqrt(a + x)` => `sqrt(a^2 - x^2)` | `uncertain` | `incorrect` | `uncertain` | 原误判错 -> 已对齐期望 |
| `D-UNC-RAD-006` | `radical` | `sqrt(x + 2*sqrt(x - 1))` => `sqrt(x - 1) + 1` | `correct` | `uncertain` | `correct` | 原保守降级/差异 -> 已对齐期望 |
| `D-UNC-LOG-001` | `logarithm` | `log(x)` => `ln(x)` | `uncertain` | `correct` | `uncertain` | 原误判对 -> 已对齐期望 |
| `D-UNC-LOG-002` | `logarithm` | `log(10)` => `1` | `uncertain` | `incorrect` | `uncertain` | 原误判错 -> 已对齐期望 |
| `D-UNC-PAR-001` | `parameter` | `sqrt(a^2)` => `a` | `uncertain` | `incorrect` | `uncertain` | 原误判错 -> 已对齐期望 |
| `D-UNC-PAR-002` | `parameter` | `abs(a - b)` => `a - b` | `uncertain` | `incorrect` | `uncertain` | 原误判错 -> 已对齐期望 |
| `D-UNC-PAR-004` | `parameter` | `Max(a, b)` => `a` | `uncertain` | `incorrect` | `uncertain` | 原误判错 -> 已对齐期望 |
| `D-UNC-SEG-001` | `piecewise_absolute` | `abs(x^2 + k)` => `x^2 + k` | `uncertain` | `incorrect` | `uncertain` | 原误判错 -> 已对齐期望 |
| `D-UNC-SEG-002` | `piecewise_absolute` | `Max(x^2 + c, 0)` => `x^2 + c` | `uncertain` | `incorrect` | `uncertain` | 原误判错 -> 已对齐期望 |
| `D-UNC-SEG-003` | `piecewise_absolute` | `floor(x + m)` => `floor(x) + m` | `uncertain` | `incorrect` | `uncertain` | 原误判错 -> 已对齐期望 |
| `D-UNC-SEG-004` | `piecewise_absolute` | `Min(sin(x), k)` => `sin(x)` | `uncertain` | `incorrect` | `uncertain` | 原误判错 -> 已对齐期望 |
| `D-UNC-SEG-005` | `piecewise_absolute` | `abs(sin(x) + c)` => `sin(x) + c` | `uncertain` | `incorrect` | `uncertain` | 原误判错 -> 已对齐期望 |
| `D-UNC-SEG-006` | `piecewise_absolute` | `Max(x, y) + Min(x, y)` => `x + y` | `correct` | `uncertain` | `correct` | 原保守降级/差异 -> 已对齐期望 |
| `D-UNC-SEG-008` | `piecewise_absolute` | `floor(x) + floor(-x)` => `-1` | `incorrect` | `uncertain` | `incorrect` | 原保守降级/差异 -> 已对齐期望 |
| `D-UNC-CPX-006` | `complex_identity` | `ln(x + sqrt(x^2 + 1)) + ln(sqrt(x^2 + 1) - x)` => `0` | `uncertain` | `correct` | `correct` | §5.2 未决争议（真恒等式已严格证明为 correct，见 D-dispute-log.md） |

## 5. 当前非完全匹配样本说明（透明披露）

| ID | 类别 | student => expected | 冻结期望 | 实测结果 | 误判错 | 误判对 | 原因/error_code |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `D-UNC-CPX-006` | `complex_identity` | `ln(x + sqrt(x^2 + 1)) + ln(sqrt(x^2 + 1) - x)` => `0` | `uncertain` | `correct` | False | True | `None` |
