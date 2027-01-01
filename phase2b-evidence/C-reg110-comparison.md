# Phase 2B 模块 C：REG 110 组重标注双口径实测对照表

- SymPy 服务健康状态：`sympy-1.12`，`domain_check_version=2b-domain-v1`
- 源脚本 `scripts/closure/sympy_acceptance.py` md5：`62d0dcad433cba8287f35ee57069093b`（只读导入、零修改，旧 Closure 证据未覆盖）

## 汇总统计（如实报告口径变化）

| 统计项 | 2A 旧口径（回滚开关关闭实测） | 2B 四态新口径（默认开启实测） | 变化说明 |
| :--- | ---: | ---: | :--- |
| `correct` | 50 | 48 | REG-027、REG-039 转入 `correct+warning`（-2） |
| `correct+warning` | 0 | 2 | 定义域扩大触发 warning（+2） |
| `incorrect` | 50 | 50 | 不变 |
| `uncertain` | 10 | 10 | 不变 |
| 与对应口径期望一致 | 110/110 | 110/110 | 2B 误判错=0，误判对=0 |

## 口径变化样本明细

| ID | student_answer | expected_answer | 旧期望 | 新期望 | 2B 实测 | 回滚模式实测 | warning 提示 |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| REG-027 | `(x^2-1)/(x-1)` | `x + 1` | `correct` | `correct+warning` | `correct+warning` | `correct` | 化简后定义域扩大，注意原式限制：x ≠ 1 |
| REG-030 | `ln(exp(x))` | `x` | `correct` | `correct` | `correct` | `correct` | — |
| REG-039 | `x^3/x` | `x^2` | `correct` | `correct+warning` | `correct+warning` | `correct` | 化简后定义域扩大，注意原式限制：x ≠ 0 |

注：`REG-030`（`ln(exp(x))` vs `x`）特意列入上表作实数域对照，确认保持 `correct` 且无 warning；完整 110 组逐组原始记录见 `phase2b-evidence/C-reg110-rerun.json`。
