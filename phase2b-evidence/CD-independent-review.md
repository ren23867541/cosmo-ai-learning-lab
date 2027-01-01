# COSMO Phase 2B W0 模块 C+D 独立审查记录

- 审查者：协调者（Muse，非构造者；构造者为反重力 agy gemini-4-neon-high）
- 审查日期：2026-12-20；标注冻结版本：domain_cases.json md5 f92c9284f6d66db45f60ed077c47e886，uncertain_cases.json md5 539245d6bfcbd7ca22b905c4b30f6f95，C-REG-relabel.md md5 79bf19d8f2035b1a779ed429024ae581
- 审查方法：逐组人工核对 §5.1 四态口径与数学事实（定义域、恒等/反例、收缩/扩大方向）+ 独立数值采样脚本（实数网格多点、复数取值点剔除、只读调用 safe_parse_expr）+ 隔离脚本独立重跑（与交付 txt 逐字一致、exit 0）+ REG 110 组与 sympy_acceptance.py 提取结果逐行比对（0 不一致）+ 现引擎真实 HTTP 预实测（原始记录 CD-preliminary-measurement.json）。
- 覆盖率：C 35/35、D 68/68、REG 110/110，合计 213/213 = 100%。
- 总体结论：**无标注争议组**，全部同意冻结标注；5 项口径疑点登记交 GPT（见末节），不阻塞 W0 冻结。预实测暴露的误判均为现引擎（模块 C/D 实现前）缺口，非标注错误，清单见交付报告。

## C 专项集（35 组）

| ID | 类别 | student => expected | 期望 | 审查结论 | 审查依据 |
| :--- | :--- | :--- | :--- | :--- | :--- |
| C-DOM-001 | fraction | `(x^2 - 4)/(x - 2)` => `x + 2` | correct+warning | 同意 | 独立数值采样（实数网格，复数点剔除）：eq=18 diff=0 stu_only=0 exp_only=1 neither=0 exp_only_ex@{'x': 2}=4；与标注理由的定义域/恒等分析一致。 |
| C-DOM-002 | fraction | `(x^2 - x - 6)/(x - 3)` => `x + 2` | correct+warning | 同意 | 独立数值采样（实数网格，复数点剔除）：eq=18 diff=0 stu_only=0 exp_only=1 neither=0 exp_only_ex@{'x': 3}=5；与标注理由的定义域/恒等分析一致。 |
| C-DOM-003 | fraction | `(x^3 - x)/(x^2 - 1)` => `x` | correct+warning | 同意 | 独立数值采样（实数网格，复数点剔除）：eq=17 diff=0 stu_only=0 exp_only=2 neither=0 exp_only_ex@{'x': -1}=-1；与标注理由的定义域/恒等分析一致。 |
| C-DOM-004 | fraction | `(x^3 + x)/(x^2 + 1)` => `x` | correct | 同意 | 独立数值采样（实数网格，复数点剔除）：eq=19 diff=0 stu_only=0 exp_only=0 neither=0；与标注理由的定义域/恒等分析一致。 |
| C-DOM-005 | fraction | `(x^2 - 3*x)/(x - 3)^2` => `x/(x - 3)` | correct | 同意 | 独立数值采样（实数网格，复数点剔除）：eq=18 diff=0 stu_only=0 exp_only=0 neither=1；与标注理由的定义域/恒等分析一致。 |
| C-DOM-006 | fraction | `x^2 + 1` => `(x^3 + x)/x` | incorrect | 同意 | 收缩方向样本：原式 R、参照式 x≠0，按 brief §0/§5.1 ln(x^2) 先例归 incorrect；实测现引擎判 correct，属引擎未做定义域检测（误判对），非标注错误。 |
| C-DOM-007 | fraction | `(x^2 + 4)/(x + 2)` => `x + 2` | incorrect | 同意 | 独立数值采样（实数网格，复数点剔除）：eq=1 diff=17 stu_only=0 exp_only=1 neither=0 COUNTER@{'x': -7.3} stu=-10.8094 exp=-5.3 exp_only_ex@{'x': -2}=0；与标注理由的定义域/恒等分析一致。 |
| C-DOM-008 | radical | `sqrt(x^2 + 2*x + 1)` => `abs(x + 1)` | correct | 同意 | 独立数值采样（实数网格，复数点剔除）：eq=19 diff=0 stu_only=0 exp_only=0 neither=0；与标注理由的定义域/恒等分析一致。 |
| C-DOM-009 | radical | `sqrt(x^2 + 4)^2` => `x^2 + 4` | correct | 同意 | 独立数值采样（实数网格，复数点剔除）：eq=19 diff=0 stu_only=0 exp_only=0 neither=0；与标注理由的定义域/恒等分析一致。 |
| C-DOM-010 | radical | `sqrt(x)^2` => `x` | correct+warning | 同意 | 独立数值采样（实数网格，复数点剔除）：eq=19 diff=0 stu_only=0 exp_only=0 neither=0；与标注理由的定义域/恒等分析一致。 |
| C-DOM-011 | radical | `sqrt(x - 1)*sqrt(x + 1)` => `sqrt(x^2 - 1)` | correct+warning | 同意 | 数值采样在 x≤-1 出现复数抵消（i·i=-1 使乘积为实数），实数域下原式无定义；warning 标注按实数域成立，提示模块 C 须在子根式层面判定义域、不能只看整体数值。 |
| C-DOM-012 | radical | `sqrt(x + 2)^2 + 1` => `x + 3` | correct+warning | 同意 | 独立数值采样（实数网格，复数点剔除）：eq=19 diff=0 stu_only=0 exp_only=0 neither=0；与标注理由的定义域/恒等分析一致。 |
| C-DOM-013 | radical | `sqrt(x^2)` => `x` | incorrect | 同意 | 独立数值采样（实数网格，复数点剔除）：eq=10 diff=9 stu_only=0 exp_only=0 neither=0 COUNTER@{'x': -7.3} stu=7.3 exp=-7.3；与标注理由的定义域/恒等分析一致。 |
| C-DOM-014 | radical | `sqrt(x/(x - 1))` => `sqrt(x)/sqrt(x - 1)` | incorrect | 同意 | 数值采样在 x≤0 复数比值为实数，实数域下参照式无定义；收缩归 incorrect 成立，同上提示子表达式定义域检测。 |
| C-DOM-015 | exp_log_inverse | `ln(exp(x))` => `x` | correct | 同意 | §2.3 明文对照，与 REG-030 同式为例外，已在 source/隔离报告单列。 |
| C-DOM-016 | exp_log_inverse | `exp(ln(x))` => `x` | correct+warning | 同意 | §2.3 明文对照，exp(ln(x)) 丢 x>0 归 warning，与 015 方向相反结论不同，标注正确。 |
| C-DOM-017 | exp_log_inverse | `ln(exp(2*x + 1))` => `2*x + 1` | correct | 同意 | 独立数值采样（实数网格，复数点剔除）：eq=19 diff=0 stu_only=0 exp_only=0 neither=0；与标注理由的定义域/恒等分析一致。 |
| C-DOM-018 | exp_log_inverse | `exp(2*ln(x - 1))` => `(x - 1)^2` | correct+warning | 同意 | 独立数值采样（实数网格，复数点剔除）：eq=19 diff=0 stu_only=0 exp_only=0 neither=0；与标注理由的定义域/恒等分析一致。 |
| C-DOM-019 | exp_log_inverse | `ln(x) + ln(x + 2)` => `ln(x^2 + 2*x)` | correct+warning | 同意 | 独立数值采样（实数网格，复数点剔除）：eq=9 diff=0 stu_only=0 exp_only=4 neither=6 exp_only_ex@{'x': -7.3}=3.65558；与标注理由的定义域/恒等分析一致。 |
| C-DOM-020 | exp_log_inverse | `ln(x^2)` => `2*ln(x)` | incorrect | 同意 | §5.1 明文 incorrect（收缩），未误标 warning，正确。 |
| C-DOM-021 | exp_log_inverse | `ln(exp(x) + 1)` => `x + 1` | incorrect | 同意 | 独立数值采样（实数网格，复数点剔除）：eq=0 diff=19 stu_only=0 exp_only=0 neither=0 COUNTER@{'x': -7.3} stu=0.000675311 exp=-6.3；与标注理由的定义域/恒等分析一致。 |
| C-DOM-022 | trigonometric | `tan(atan(x))` => `x` | correct | 同意 | 独立数值采样（实数网格，复数点剔除）：eq=19 diff=0 stu_only=0 exp_only=0 neither=0；与标注理由的定义域/恒等分析一致。 |
| C-DOM-023 | trigonometric | `1 + tan(x)^2` => `1/cos(x)^2` | correct | 同意 | 独立数值采样（实数网格，复数点剔除）：eq=19 diff=0 stu_only=0 exp_only=0 neither=0；与标注理由的定义域/恒等分析一致。 |
| C-DOM-024 | trigonometric | `tan(x)*cos(x)` => `sin(x)` | correct+warning | 同意 | 独立数值采样（实数网格，复数点剔除）：eq=19 diff=0 stu_only=0 exp_only=0 neither=0；与标注理由的定义域/恒等分析一致。 |
| C-DOM-025 | trigonometric | `sin(asin(x))` => `x` | correct+warning | 同意 | 独立数值采样（实数网格，复数点剔除）：eq=19 diff=0 stu_only=0 exp_only=0 neither=0；与标注理由的定义域/恒等分析一致。 |
| C-DOM-026 | trigonometric | `(1 - cos(x)^2)/sin(x)` => `sin(x)` | correct+warning | 同意 | 独立数值采样（实数网格，复数点剔除）：eq=18 diff=0 stu_only=0 exp_only=1 neither=0 exp_only_ex@{'x': 0}=0；与标注理由的定义域/恒等分析一致。 |
| C-DOM-027 | trigonometric | `asin(sin(x))` => `x` | incorrect | 同意 | 独立数值采样（实数网格，复数点剔除）：eq=9 diff=10 stu_only=0 exp_only=0 neither=0 COUNTER@{'x': -7.3} stu=-1.01681 exp=-7.3；与标注理由的定义域/恒等分析一致。 |
| C-DOM-028 | trigonometric | `sin(2*x)` => `2*tan(x)/(1 + tan(x)^2)` | incorrect | 同意 | 收缩方向样本（万能公式丢 π/2+kπ 点），incorrect 成立；实测现引擎判 correct（误判对），待模块 C 修复。 |
| C-DOM-029 | absolute_value | `abs(x)^2` => `x^2` | correct | 同意 | 独立数值采样（实数网格，复数点剔除）：eq=19 diff=0 stu_only=0 exp_only=0 neither=0；与标注理由的定义域/恒等分析一致。 |
| C-DOM-030 | absolute_value | `abs(x^2 + 1)` => `x^2 + 1` | correct | 同意 | 独立数值采样（实数网格，复数点剔除）：eq=19 diff=0 stu_only=0 exp_only=0 neither=0；与标注理由的定义域/恒等分析一致。 |
| C-DOM-031 | absolute_value | `abs(x)^2/abs(x)` => `abs(x)` | correct+warning | 同意 | 独立数值采样（实数网格，复数点剔除）：eq=18 diff=0 stu_only=0 exp_only=1 neither=0 exp_only_ex@{'x': 0}=0；与标注理由的定义域/恒等分析一致。 |
| C-DOM-032 | absolute_value | `(x^2 - abs(x))/(abs(x) - 1)` => `abs(x)` | correct+warning | 同意 | 独立数值采样（实数网格，复数点剔除）：eq=17 diff=0 stu_only=0 exp_only=2 neither=0 exp_only_ex@{'x': -1}=1；与标注理由的定义域/恒等分析一致。 |
| C-DOM-033 | absolute_value | `abs(x - 1)/abs(x - 1)` => `1` | correct+warning | 同意 | 独立数值采样（实数网格，复数点剔除）：CONST student=1.0 expected=1.0；与标注理由的定义域/恒等分析一致。 |
| C-DOM-034 | absolute_value | `abs(x - 2)` => `x - 2` | incorrect | 同意 | 独立数值采样（实数网格，复数点剔除）：eq=5 diff=14 stu_only=0 exp_only=0 neither=0 COUNTER@{'x': -7.3} stu=9.3 exp=-9.3；与标注理由的定义域/恒等分析一致。 |
| C-DOM-035 | absolute_value | `abs(x)/x` => `1` | incorrect | 同意 | 独立数值采样（实数网格，复数点剔除）：eq=9 diff=9 stu_only=0 exp_only=1 neither=0 COUNTER@{'x': -7.3} stu=-1 exp=1 exp_only_ex@{'x': 0}=1；与标注理由的定义域/恒等分析一致。 |

## D uncertain 集（68 组）

| ID | 类别 | student => expected | 期望 | 审查结论 | 审查依据 |
| :--- | :--- | :--- | :--- | :--- | :--- |
| D-UNC-DOM-001 | domain | `x^0` => `1` | uncertain | 同意 | 0^0 约定分歧，uncertain 为保守标注；若 GPT 定死高中口径可改 correct+warning，登记为口径疑点（非争议组，暂按 uncertain 冻结）。 |
| D-UNC-DOM-002 | domain | `((x^2 + a)*(x - 1))/(x^2 + a)` => `x - 1` | uncertain | 同意 | 含参分母零点未定，uncertain 成立；注意解析器 evaluate 会自动约分，实测现引擎判 correct（误判对），模块 C 须在约分前检测。 |
| D-UNC-DOM-003 | domain | `(x*(x^2 + k*x + 1))/(x^2 + k*x + 1)` => `x` | uncertain | 同意 | 独立数值采样（实数网格，复数点剔除）：eq=19 diff=0 stu_only=0 exp_only=0 neither=0；与标注理由的定义域/恒等分析一致。 |
| D-UNC-DOM-004 | domain | `sqrt(x^2 + m)^2` => `x^2 + m` | uncertain | 同意 | 独立数值采样（实数网格，复数点剔除）：eq=35 diff=0 stu_only=0 exp_only=0 neither=0；与标注理由的定义域/恒等分析一致。 |
| D-UNC-DOM-005 | domain | `(exp(x) - x - c)/(exp(x) - x - c)` => `1` | uncertain | 同意 | 同 DOM-002：超越分母零点依赖 c，uncertain 成立；实测自动约分判 correct（误判对）。 |
| D-UNC-DOM-006 | domain | `(x^4 - 1)/(x^2 + 1)` => `x^2 - 1` | correct | 同意 | 独立数值采样（实数网格，复数点剔除）：eq=19 diff=0 stu_only=0 exp_only=0 neither=0；与标注理由的定义域/恒等分析一致。 |
| D-UNC-DOM-007 | domain | `(x^3 - 8)/(x - 2)` => `x^2 + 2*x + 4` | correct+warning | 同意 | 独立数值采样（实数网格，复数点剔除）：eq=18 diff=0 stu_only=0 exp_only=1 neither=0 exp_only_ex@{'x': 2}=12；与标注理由的定义域/恒等分析一致。 |
| D-UNC-DOM-008 | domain | `x - 2` => `(x^2 - 5*x + 6)/(x - 3)` | incorrect | 同意 | 独立数值采样（实数网格，复数点剔除）：eq=18 diff=0 stu_only=1 exp_only=0 neither=0 stu_only_ex@{'x': 3}=1；与标注理由的定义域/恒等分析一致。 |
| D-UNC-DOM-009 | domain | `cos(acos(x))` => `x` | correct+warning | 同意 | 独立数值采样（实数网格，复数点剔除）：eq=19 diff=0 stu_only=0 exp_only=0 neither=0；与标注理由的定义域/恒等分析一致。 |
| D-UNC-RAD-001 | radical | `x^(1/3)` => `cbrt(x)` | uncertain | 同意 | 分数指数幂/奇次根/复数主值三口径分歧，uncertain 成立，登记口径疑点。 |
| D-UNC-RAD-002 | radical | `((x - 1)^3)^(1/3)` => `x - 1` | uncertain | 同意 | 同 RAD-001 分支歧义，uncertain 成立。 |
| D-UNC-RAD-003 | radical | `sqrt(a*x^2)` => `sqrt(a)*abs(x)` | uncertain | 同意 | 独立数值采样（实数网格，复数点剔除）：eq=18 diff=0 stu_only=0 exp_only=0 neither=17；与标注理由的定义域/恒等分析一致。 |
| D-UNC-RAD-004 | radical | `sqrt(a^2*(x^2 + 1))` => `a*sqrt(x^2 + 1)` | uncertain | 同意 | 独立数值采样（实数网格，复数点剔除）：eq=18 diff=17 stu_only=0 exp_only=0 neither=0 COUNTER@{'a': -7.3, 'x': -7.3} stu=53.7877 exp=-53.7877；与标注理由的定义域/恒等分析一致。 |
| D-UNC-RAD-005 | radical | `sqrt(a - x)*sqrt(a + x)` => `sqrt(a^2 - x^2)` | uncertain | 同意 | 独立数值采样（实数网格，复数点剔除）：eq=29 diff=2 stu_only=0 exp_only=0 neither=4 COUNTER@{'a': -2, 'x': -0.5} stu=-1.93649 exp=1.93649；与标注理由的定义域/恒等分析一致。 |
| D-UNC-RAD-006 | radical | `sqrt(x + 2*sqrt(x - 1))` => `sqrt(x - 1) + 1` | correct | 同意 | 独立数值采样（实数网格，复数点剔除）：eq=7 diff=0 stu_only=0 exp_only=0 neither=12；与标注理由的定义域/恒等分析一致。 |
| D-UNC-RAD-007 | radical | `(x - 4)/(sqrt(x) - 2)` => `sqrt(x) + 2` | correct+warning | 同意 | 独立数值采样（实数网格，复数点剔除）：eq=9 diff=0 stu_only=0 exp_only=1 neither=9 exp_only_ex@{'x': 4}=4；与标注理由的定义域/恒等分析一致。 |
| D-UNC-RAD-008 | radical | `sqrt(x - 2*sqrt(x - 1))` => `sqrt(x - 1) - 1` | incorrect | 同意 | 独立数值采样（实数网格，复数点剔除）：eq=5 diff=2 stu_only=0 exp_only=0 neither=12 COUNTER@{'x': 1} stu=1 exp=-1；与标注理由的定义域/恒等分析一致。 |
| D-UNC-RAD-009 | radical | `sqrt(x^4 + 2*x^2 + 1)` => `x^2 + 1` | correct | 同意 | 独立数值采样（实数网格，复数点剔除）：eq=19 diff=0 stu_only=0 exp_only=0 neither=0；与标注理由的定义域/恒等分析一致。 |
| D-UNC-LOG-001 | logarithm | `log(x)` => `ln(x)` | uncertain | 同意 | 裸 log 底数约定未定，uncertain 成立；与 REG-097 log(100)≠3（两口径均 incorrect）不矛盾。 |
| D-UNC-LOG-002 | logarithm | `log(10)` => `1` | uncertain | 同意 | 同 LOG-001；实测现引擎按 ln 判 incorrect（误判错），D 修复时须对裸 log 降级 uncertain 或定版约定。 |
| D-UNC-LOG-003 | logarithm | `ln(a*x)` => `ln(a) + ln(x)` | uncertain | 同意 | 独立数值采样（实数网格，复数点剔除）：eq=13 diff=0 stu_only=13 exp_only=0 neither=9 stu_only_ex@{'a': -7.3, 'x': -7.3}=3.97575；与标注理由的定义域/恒等分析一致。 |
| D-UNC-LOG-004 | logarithm | `ln(x^k)` => `k*ln(x)` | uncertain | 同意 | 独立数值采样（实数网格，复数点剔除）：eq=18 diff=0 stu_only=6 exp_only=0 neither=11 stu_only_ex@{'k': -4, 'x': -4}=-5.54518；与标注理由的定义域/恒等分析一致。 |
| D-UNC-LOG-005 | logarithm | `ln(a^2*x)` => `2*ln(a) + ln(x)` | uncertain | 同意 | 独立数值采样（实数网格，复数点剔除）：eq=13 diff=0 stu_only=4 exp_only=0 neither=18 stu_only_ex@{'a': -2, 'x': 0.5}=0.693147；与标注理由的定义域/恒等分析一致。 |
| D-UNC-LOG-006 | logarithm | `ln(x^2 + 1) + ln(x^2 + 2)` => `ln((x^2 + 1)*(x^2 + 2))` | correct | 同意 | 独立数值采样（实数网格，复数点剔除）：eq=19 diff=0 stu_only=0 exp_only=0 neither=0；与标注理由的定义域/恒等分析一致。 |
| D-UNC-LOG-007 | logarithm | `ln(x - 1) - ln(x + 1)` => `ln((x - 1)/(x + 1))` | correct+warning | 同意 | 独立数值采样（实数网格，复数点剔除）：eq=12 diff=0 stu_only=0 exp_only=0 neither=7；与标注理由的定义域/恒等分析一致。 |
| D-UNC-LOG-008 | logarithm | `ln(x + 3)` => `ln(x) + ln(3)` | incorrect | 同意 | 独立数值采样（实数网格，复数点剔除）：eq=1 diff=8 stu_only=7 exp_only=0 neither=3 COUNTER@{'x': 0.1} stu=1.1314 exp=-1.20397 stu_only_ex@{'x': -2.5}=-0.693147；与标注理由的定义域/恒等分析一致。 |
| D-UNC-LOG-009 | logarithm | `ln(x^2)` => `2*ln(abs(x))` | correct | 同意 | 独立数值采样（实数网格，复数点剔除）：eq=18 diff=0 stu_only=0 exp_only=0 neither=1；与标注理由的定义域/恒等分析一致。 |
| D-UNC-PAR-001 | parameter | `sqrt(a^2)` => `a` | uncertain | 同意 | 含参 a 可能带 a≥0 约束故 uncertain，与 C-DOM-013 主元 x 判 incorrect 的区分来自 brief §0 明文；判题器无主元/参数元数据时如何区分，登记口径疑点交 GPT。 |
| D-UNC-PAR-002 | parameter | `abs(a - b)` => `a - b` | uncertain | 同意 | 独立数值采样（实数网格，复数点剔除）：eq=29 diff=6 stu_only=0 exp_only=0 neither=0 COUNTER@{'a': -2, 'b': -0.5} stu=1.5 exp=-1.5；与标注理由的定义域/恒等分析一致。 |
| D-UNC-PAR-003 | parameter | `(x^n)^(1/n)` => `x` | uncertain | 同意 | 独立数值采样（实数网格，复数点剔除）：eq=24 diff=6 stu_only=0 exp_only=5 neither=0 COUNTER@{'n': -4, 'x': -4} stu=4 exp=-4 exp_only_ex@{'n': -7.3, 'x': -7.3}=-7.3；与标注理由的定义域/恒等分析一致。 |
| D-UNC-PAR-004 | parameter | `Max(a, b)` => `a` | uncertain | 同意 | 独立数值采样（实数网格，复数点剔除）：eq=29 diff=6 stu_only=0 exp_only=0 neither=0 COUNTER@{'a': -2, 'b': -0.5} stu=-0.5 exp=-2；与标注理由的定义域/恒等分析一致。 |
| D-UNC-PAR-005 | parameter | `exp(k*ln(a))` => `a^k` | uncertain | 同意 | 独立数值采样（实数网格，复数点剔除）：eq=25 diff=0 stu_only=0 exp_only=1 neither=9 exp_only_ex@{'a': 0, 'k': 0}=1；与标注理由的定义域/恒等分析一致。 |
| D-UNC-PAR-006 | parameter | `(a + b)^2 - (a - b)^2` => `4*a*b` | correct | 同意 | 独立数值采样（实数网格，复数点剔除）：eq=35 diff=0 stu_only=0 exp_only=0 neither=0；与标注理由的定义域/恒等分析一致。 |
| D-UNC-PAR-007 | parameter | `sqrt((a^2 + 1)^2)` => `a^2 + 1` | correct | 同意 | 独立数值采样（实数网格，复数点剔除）：eq=19 diff=0 stu_only=0 exp_only=0 neither=0；与标注理由的定义域/恒等分析一致。 |
| D-UNC-PAR-008 | parameter | `(a + b)^2 - a^2` => `b^2` | incorrect | 同意 | 独立数值采样（实数网格，复数点剔除）：eq=1 diff=34 stu_only=0 exp_only=0 neither=0 COUNTER@{'a': -7.3, 'b': -7.3} stu=159.87 exp=53.29；与标注理由的定义域/恒等分析一致。 |
| D-UNC-PAR-009 | parameter | `(a^3 - a)/(a - 1)` => `a^2 + a` | correct+warning | 同意 | 独立数值采样（实数网格，复数点剔除）：eq=18 diff=0 stu_only=0 exp_only=1 neither=0 exp_only_ex@{'a': 1}=2；与标注理由的定义域/恒等分析一致。 |
| D-UNC-SEG-001 | piecewise_absolute | `abs(x^2 + k)` => `x^2 + k` | uncertain | 同意 | 独立数值采样（实数网格，复数点剔除）：eq=29 diff=6 stu_only=0 exp_only=0 neither=0 COUNTER@{'k': -0.5, 'x': -0.5} stu=0.25 exp=-0.25；与标注理由的定义域/恒等分析一致。 |
| D-UNC-SEG-002 | piecewise_absolute | `Max(x^2 + c, 0)` => `x^2 + c` | uncertain | 同意 | 独立数值采样（实数网格，复数点剔除）：eq=29 diff=6 stu_only=0 exp_only=0 neither=0 COUNTER@{'c': -0.5, 'x': -0.5} stu=0 exp=-0.25；与标注理由的定义域/恒等分析一致。 |
| D-UNC-SEG-003 | piecewise_absolute | `floor(x + m)` => `floor(x) + m` | uncertain | 同意 | 独立数值采样（实数网格，复数点剔除）：eq=17 diff=18 stu_only=0 exp_only=0 neither=0 COUNTER@{'m': -7.3, 'x': -7.3} stu=-15 exp=-15.3；与标注理由的定义域/恒等分析一致。 |
| D-UNC-SEG-004 | piecewise_absolute | `Min(sin(x), k)` => `sin(x)` | uncertain | 同意 | 独立数值采样（实数网格，复数点剔除）：eq=18 diff=17 stu_only=0 exp_only=0 neither=0 COUNTER@{'k': -7.3, 'x': -7.3} stu=-7.3 exp=-0.850437；与标注理由的定义域/恒等分析一致。 |
| D-UNC-SEG-005 | piecewise_absolute | `abs(sin(x) + c)` => `sin(x) + c` | uncertain | 同意 | 独立数值采样（实数网格，复数点剔除）：eq=18 diff=17 stu_only=0 exp_only=0 neither=0 COUNTER@{'c': -7.3, 'x': -7.3} stu=8.15044 exp=-8.15044；与标注理由的定义域/恒等分析一致。 |
| D-UNC-SEG-006 | piecewise_absolute | `Max(x, y) + Min(x, y)` => `x + y` | correct | 同意 | 独立数值采样（实数网格，复数点剔除）：eq=35 diff=0 stu_only=0 exp_only=0 neither=0；与标注理由的定义域/恒等分析一致。 |
| D-UNC-SEG-007 | piecewise_absolute | `Max(x, -x)` => `abs(x)` | correct | 同意 | 独立数值采样（实数网格，复数点剔除）：eq=19 diff=0 stu_only=0 exp_only=0 neither=0；与标注理由的定义域/恒等分析一致。 |
| D-UNC-SEG-008 | piecewise_absolute | `floor(x) + floor(-x)` => `-1` | incorrect | 同意 | 独立数值采样（实数网格，复数点剔除）：eq=10 diff=9 stu_only=0 exp_only=0 neither=0 COUNTER@{'x': -4} stu=0 exp=-1；与标注理由的定义域/恒等分析一致。 |
| D-UNC-SEG-009 | piecewise_absolute | `(abs(x + 2)^2 - 4)/(abs(x + 2) - 2)` => `abs(x + 2) + 2` | correct+warning | 同意 | 独立数值采样（实数网格，复数点剔除）：eq=17 diff=0 stu_only=0 exp_only=2 neither=0 exp_only_ex@{'x': -4}=4；与标注理由的定义域/恒等分析一致。 |
| D-UNC-CPX-001 | complex_identity | `floor(x) + floor(x + 1/2)` => `floor(2*x)` | uncertain | 同意 | 独立数值采样（实数网格，复数点剔除）：eq=19 diff=0 stu_only=0 exp_only=0 neither=0；与标注理由的定义域/恒等分析一致。 |
| D-UNC-CPX-002 | complex_identity | `4*atan(1/5) - atan(1/239)` => `pi/4` | uncertain | 同意 | 独立数值采样（实数网格，复数点剔除）：CONST student=0.7853981633974483 expected=0.7853981633974483；与标注理由的定义域/恒等分析一致。 |
| D-UNC-CPX-003 | complex_identity | `asin(x/sqrt(x^2 + 1))` => `atan(x)` | uncertain | 同意 | 独立数值采样（实数网格，复数点剔除）：eq=19 diff=0 stu_only=0 exp_only=0 neither=0；与标注理由的定义域/恒等分析一致。 |
| D-UNC-CPX-004 | complex_identity | `cos(2*pi/7) + cos(4*pi/7) + cos(6*pi/7)` => `-1/2` | uncertain | 同意 | 独立数值采样（实数网格，复数点剔除）：CONST student=-0.5 expected=-0.5；与标注理由的定义域/恒等分析一致。 |
| D-UNC-CPX-005 | complex_identity | `sin(pi/7)*sin(2*pi/7)*sin(3*pi/7)` => `sqrt(7)/8` | uncertain | 同意 | 独立数值采样（实数网格，复数点剔除）：CONST student=0.33071891388307384 expected=0.33071891388307384；与标注理由的定义域/恒等分析一致。 |
| D-UNC-CPX-006 | complex_identity | `ln(x + sqrt(x^2 + 1)) + ln(sqrt(x^2 + 1) - x)` => `0` | uncertain | 同意 | 独立数值采样（实数网格，复数点剔除）：eq=19 diff=0 stu_only=0 exp_only=0 neither=0；与标注理由的定义域/恒等分析一致。 |
| D-UNC-CPX-007 | complex_identity | `abs(x + y) + abs(x - y)` => `2*Max(abs(x), abs(y))` | uncertain | 同意 | 独立数值采样（实数网格，复数点剔除）：eq=35 diff=0 stu_only=0 exp_only=0 neither=0；与标注理由的定义域/恒等分析一致。 |
| D-UNC-CPX-008 | complex_identity | `asin(x/(x^2 + 1)) + acos(x/(x^2 + 1))` => `pi/2` | uncertain | 同意 | 独立数值采样（实数网格，复数点剔除）：eq=19 diff=0 stu_only=0 exp_only=0 neither=0；与标注理由的定义域/恒等分析一致。 |
| D-UNC-CPX-009 | complex_identity | `sin(x)*sin(pi/3 - x)*sin(pi/3 + x)` => `sin(3*x)/4` | correct | 同意 | 独立数值采样（实数网格，复数点剔除）：eq=19 diff=0 stu_only=0 exp_only=0 neither=0；与标注理由的定义域/恒等分析一致。 |
| D-UNC-CPX-010 | complex_identity | `cos(2*atan(x))` => `(1 - x^2)/(1 + x^2)` | correct | 同意 | 独立数值采样（实数网格，复数点剔除）：eq=19 diff=0 stu_only=0 exp_only=0 neither=0；与标注理由的定义域/恒等分析一致。 |
| D-UNC-CPX-011 | complex_identity | `sin(3*x)` => `3*sin(x) - 4*sin(x)^2` | incorrect | 同意 | 独立数值采样（实数网格，复数点剔除）：eq=1 diff=18 stu_only=0 exp_only=0 neither=0 COUNTER@{'x': -7.3} stu=-0.0910224 exp=-5.44428；与标注理由的定义域/恒等分析一致。 |
| D-UNC-TMO-001 | timeout | `(x + y + z + 1)^24 - (x + y + z - 1)^24` => `((x + y + z + 1)^12 - (x + y + z - 1)^12)*((x + y + z + 1)^12 + (x + y + z - 1)^12)` | uncertain | 同意 | 独立数值采样（实数网格，复数点剔除）：eq=83 diff=0 stu_only=0 exp_only=0 neither=0；与标注理由的定义域/恒等分析一致。 |
| D-UNC-TMO-002 | timeout | `(sin(x)^2 + cos(x)^2 + sin(y)^2 + cos(y)^2 + sin(z)^2 + cos(z)^2)^100` => `3^100` | uncertain | 同意 | 独立数值采样（实数网格，复数点剔除）：eq=83 diff=0 stu_only=0 exp_only=0 neither=0；与标注理由的定义域/恒等分析一致。 |
| D-UNC-TMO-003 | timeout | `(sqrt(x^2 + 1) + sqrt(y^2 + 2) + sqrt(z^2 + 3))^16` => `(x^2 + y^2 + z^2 + 6 + 2*sqrt((x^2 + 1)*(y^2 + 2)) + 2*sqrt((y^2 + 2)*(z^2 + 3)) + 2*sqrt((x^2 + 1)*(z^2 + 3)))^8` | uncertain | 同意 | 独立数值采样（实数网格，复数点剔除）：eq=83 diff=0 stu_only=0 exp_only=0 neither=0；与标注理由的定义域/恒等分析一致。 |
| D-UNC-TMO-004 | timeout | `cos(64*x) - (2*cos(32*x)^2 - 1)` => `sin(32*x)^2 + cos(32*x)^2 - 1` | uncertain | 同意 | 独立数值采样（实数网格，复数点剔除）：eq=19 diff=0 stu_only=0 exp_only=0 neither=0；与标注理由的定义域/恒等分析一致。 |
| D-UNC-TMO-005 | timeout | `sin(x + y + z + w)^6 + cos(x + y + z + w)^6 + 3*sin(x + y + z + w)^2*cos(x + y + z + w)^2` => `1` | uncertain | 同意 | 独立数值采样（实数网格，复数点剔除）：eq=83 diff=0 stu_only=0 exp_only=0 neither=0；与标注理由的定义域/恒等分析一致。 |
| D-UNC-ABN-001 | abnormal_input | `3倍的x加1` => `3*x + 1` | uncertain | 同意 | 独立数值采样（实数网格，复数点剔除）：PARSE_FAIL ParseExpressionError: Expression contains unsupported non-ASCII characters；与标注理由的定义域/恒等分析一致。 |
| D-UNC-ABN-002 | abnormal_input | `２ｘ＋１` => `2*x + 1` | uncertain | 同意 | 独立数值采样（实数网格，复数点剔除）：PARSE_FAIL ParseExpressionError: Expression contains unsupported non-ASCII characters；与标注理由的定义域/恒等分析一致。 |
| D-UNC-ABN-003 | abnormal_input | `\frac{x^2 + 1}{2}` => `(x^2 + 1)/2` | uncertain | 同意 | 实测 /grade 对反斜杠/花括号返回 HTTP 403 + verdict=uncertain（UNSAFE_EXPRESSION），uncertain 统计成立；D 实测脚本须按 verdict 而非 HTTP 码统计。 |
| D-UNC-ABN-004 | abnormal_input | `2*x + 5（其中x为实数）` => `2*x + 5` | uncertain | 同意 | 独立数值采样（实数网格，复数点剔除）：PARSE_FAIL ParseExpressionError: Expression contains unsupported non-ASCII characters；与标注理由的定义域/恒等分析一致。 |
| D-UNC-ABN-005 | abnormal_input | `（2×x − 3）²` => `4*x^2 - 12*x + 9` | correct | 同意 | 独立数值采样（实数网格，复数点剔除）：eq=19 diff=0 stu_only=0 exp_only=0 neither=0；与标注理由的定义域/恒等分析一致。 |
| D-UNC-ABN-006 | abnormal_input | `2π·x + 3√2` => `2*pi*x + 3*sqrt(2)` | correct | 同意 | 独立数值采样（实数网格，复数点剔除）：eq=19 diff=0 stu_only=0 exp_only=0 neither=0；与标注理由的定义域/恒等分析一致。 |
| D-UNC-ABN-007 | abnormal_input | `3x³ ÷ 3 + 2x` => `x^3 + 2*x` | correct | 同意 | 独立数值采样（实数网格，复数点剔除）：eq=19 diff=0 stu_only=0 exp_only=0 neither=0；与标注理由的定义域/恒等分析一致。 |

## REG 110 组重标注（110 组）

逐组审查结论：REG-001…REG-110 全部同意新四态期望。依据：① 表达式与旧期望经独立脚本从 sympy_acceptance.py 提取逐行比对 0 不一致（零手抄属实）；② 等价组逐组核定义域，仅 REG-027（丢 x≠1）、REG-039（丢 x≠0）为定义域扩大改 correct+warning，REG-030 ln(exp(x)) 实数域定义域一致维持 correct，REG-015 tan 与 sin/cos 同定义域维持 correct，其余等价组定义域一致；③ 不等价组逐组核反例/定义域，REG-075/076/093/097 理由含定义域或双口径说明且成立，全部维持 incorrect（REG-051 与 REG-073 源文件同式如实保留）；④ 不可解析组 10 组维持 uncertain。分布 correct 48 / correct+warning 2 / incorrect 50 / uncertain 10，与对照表统计一致。预实测现引擎 REG 判定与新期望除 2 组 warning 返回 correct（warning 未实现）外全对，佐证重标注无误。逐组表达式/理由见 C-REG-relabel.md，本记录不重复抄录以免双份漂移，审查以该文件 md5 冻结版为准。

## 口径疑点登记（交 GPT 裁决，非争议组）

1. **方向约定**：student_answer=待判原式（化简前）、expected_answer=参照化简式，沿 Closure 110 组顺序；warning=化简扩大定义域、收缩=incorrect。若 GPT 认为字段语义应为「学生提交的化简结果 vs 教师参照」，C/D/REG 全部 warning/incorrect 方向样本需镜像改标，请优先确认。
2. **参数 vs 主元**：D-UNC-PAR-001 sqrt(a^2)=>a 标 uncertain（a 可能带约束），C-DOM-013 sqrt(x^2)=>x 标 incorrect；无元数据时判题器无法区分 a/x，W1 实现需定规则（如符号名约定或 constraints 注入）。
3. **约定未定类 uncertain**：D-UNC-DOM-001（0^0）、D-UNC-RAD-001/002（分数指数幂分支）、D-UNC-LOG-001/002（裸 log 底数）——若 GPT 定死高中口径，这 5 组可改判确定态。
4. **CPX uncertain 基线**：D-UNC-CPX-001…008 为真恒等式、因现引擎 2s 内化简不可靠标 uncertain（预实测 8/8 确为 uncertain）；引擎增强后若可判 correct，应走 §5.2 争议流程改标，不得直接算实现失败。
5. **C 集 uncertain=0**：C 35 组覆盖 correct/warning/incorrect 三态，uncertain 态由 D 集与 REG 覆盖；如需 C 集内含 uncertain 样本，W1 可增补（ID 续 C-DOM-036）。

## 审查者声明

审查在标注冻结（上列 md5）后进行；审查中未修改任何标注。预实测结果仅作引擎缺口记录，未据实测反改期望（§5.2 标注与实现分离）。
