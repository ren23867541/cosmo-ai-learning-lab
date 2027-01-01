# Phase 2B 模块 D：§5.2 争议清单（提请 GPT 裁决，未修改冻结期望）

- 依据：`PHASE2B-计划修订版3-提交GPT复审.md` §5.2 第 4 条（争议处理：争议未决组登记争议清单、由 GPT 裁决；争议未决组不计入双零指标分母，单独报告数量）与 `phase2b-evidence/CD-independent-review.md` 口径疑点 #4（`D-UNC-CPX-001…008` 为真恒等式，因 W0 现引擎 2s 内化简不可靠标 `uncertain`；引擎增强后若可判 `correct`，应走 §5.2 争议流程改标，不得直接算实现失败）。
- 纪律声明：冻结测试集 `scripts/phase2b/uncertain_cases.json`（md5 `539245d6bfcbd7ca22b905c4b30f6f95`）**零修改**；判题服务 `server/sympy_service.py` **未为迎合旧基线而人为削弱合法的符号证明能力**。

## 争议明细（共 1 组）

| 样本 ID | 类别 | student_answer => expected_answer | 冻结期望（W0） | 当前实测（模块 C+D） | 争议类型 |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `D-UNC-CPX-006` | `complex_identity` | `ln(x + sqrt(x^2 + 1)) + ln(sqrt(x^2 + 1) - x)` => `0` | `uncertain` | `correct` | 真恒等式被模块 C 实数域分段 `logcombine(force=False)` 严格符号证明 |

### 数学事实与验证证据

1. **定义域一致（实数域 $\mathbb{R}$）**：对任意实数 $x$，均有 $\sqrt{x^2+1} > |x|$，因此 $x + \sqrt{x^2+1} > 0$ 与 $\sqrt{x^2+1} - x > 0$ 恒成立，两侧定义域同为 $\mathbb{R}$。
2. **符号证明过程（严格无 `force=True` 强行化简）**：
   - 模块 C 的 `_check_equivalence_on_real_domain` 在 $x = t > 0$ 与 $x = -t < 0$ 两段上分别应用 `sympy.logcombine(e, force=False)`，因两真数在实数正参数假设下均严格为正，安全合并为 $\ln\big((\sqrt{t^2+1}+t)(\sqrt{t^2+1}-t)\big) = \ln(1) = 0$；
   - 并在分段边界 $x = 0$ 处验证 $\ln(1) + \ln(1) = 0$。
3. **数值交叉校验**：5/5 个实数采样点全部一致，最大绝对误差 `6.66e-16`；单次真实 HTTP `/grade` 耗时远低于 2s 硬超时。
4. **不回退证明能力的理由**：`_check_equivalence_on_real_domain` 中的 `logcombine(force=False)` 同时支撑模块 C 合法对数恒等式（如 `C-DOM-019`、`D-UNC-LOG-006`、`D-UNC-LOG-007`）；且学生写出该真恒等式时判为 `correct` 符合「判题可信度优先，不追求测试数字漂亮」标准。

### 提请 GPT 裁决事项

- 请 GPT 依据 §5.2 第 4 条与 `CD-independent-review.md` 口径疑点 #4 裁决：是否批准将 `D-UNC-CPX-006` 的期望在后续版本中由 `uncertain` 调整为 `correct`（或维持冻结并在验收中按争议未决组单列）。在 GPT 裁决前，本轮不修改 `scripts/phase2b/uncertain_cases.json`，并在实测报告中同时披露「全量 68 组原始口径」与「扣除 1 组争议未决后的 67 组非争议口径（误判错 0、误判对 0）」。
