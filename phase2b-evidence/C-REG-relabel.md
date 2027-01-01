# COSMO Phase 2B W0：Closure 110 组回归集（REG-001…REG-110）四态重标注对照表

## 口径摘要

- 依据 `PHASE2B-计划修订版3-提交GPT复审.md` §5.1 与 `phase2b-evidence/CD-W0-brief-agy.md` §0/§4：
  - **默认实数域**（高中口径），不按复数主值分支。
  - **方向**：`student_answer` 为待判原式（化简前），`expected_answer` 为参照化简式，判「student 化简为 expected」是否成立。
  - **四态取值**：`correct`（实数域定义域一致且恒等）；`correct+warning`（原定义域内恒等，但化简后定义域严格扩大、限制丢失）；`incorrect`（公共定义域取值不等，或化简收缩定义域）；`uncertain`（不可解析、化简超时、含参或约定未定）。
  - 特例确认：`REG-030`（`ln(exp(x))` vs `x`）因实数域下 `exp(x)>0` 恒成立、两边定义域同为 R，维持 `correct`；分式约分丢失去点限制者（`REG-027`、`REG-039`）改标 `correct+warning`。

## 提取方法

- 通过 Python `importlib` 直接加载 `scripts/closure/sympy_acceptance.py`，调用其 `equivalent_pairs()`（50 组，映射 `REG-001`–`REG-050`）、`nonequivalent_pairs()`（50 组，映射 `REG-051`–`REG-100`）与 `UNPARSEABLE`（10 组，`expected_answer` 统一为 `2*x + 1`，映射 `REG-101`–`REG-110`），零手抄提取生成本表；未修改 `scripts/closure/sympy_acceptance.py` 及任何 Closure 既有证据。

## 旧→新分布统计

| 状态 | 旧期望组数 | 新四态期望组数 | 变化 |
| :--- | ---: | ---: | ---: |
| `correct` | 50 | 48 | -2 |
| `correct+warning` | 0 | 2 | +2 |
| `incorrect` | 50 | 50 | +0 |
| `uncertain` | 10 | 10 | +0 |
| **合计** | **110** | **110** | **0** |

- **变化组数量**：2 组
- **变化组 ID 清单**：`REG-027`（`(x^2-1)/(x-1)` → `x + 1`：`correct` → `correct+warning`）、`REG-039`（`x^3/x` → `x^2`：`correct` → `correct+warning`）
- 附注：`scripts/closure/sympy_acceptance.py` 原文件内 `REG-051` 与 `REG-073` 表达式相同（`(x+1)^2` vs `x^2+1`），本表按原文件顺序如实保留 110 行，不改动源脚本。

## 110 组逐组重标注对照表

| ID | student_answer | expected_answer | 旧期望 | 新四态期望 | 理由 |
| :--- | :--- | :--- | :--- | :--- | :--- |
| REG-001 | `(x+1)^2` | `x^2 + 2*x + 1` | `correct` | `correct` | 实数域下两边均为多项式，定义域均为 R，完全平方展开恒等，维持 correct。 |
| REG-002 | `(x+2)^2` | `x^2 + 4*x + 4` | `correct` | `correct` | 实数域下两边均为多项式，定义域均为 R，完全平方展开恒等，维持 correct。 |
| REG-003 | `(x+3)^2` | `x^2 + 6*x + 9` | `correct` | `correct` | 实数域下两边均为多项式，定义域均为 R，完全平方展开恒等，维持 correct。 |
| REG-004 | `(x+4)^2` | `x^2 + 8*x + 16` | `correct` | `correct` | 实数域下两边均为多项式，定义域均为 R，完全平方展开恒等，维持 correct。 |
| REG-005 | `(x+5)^2` | `x^2 + 10*x + 25` | `correct` | `correct` | 实数域下两边均为多项式，定义域均为 R，完全平方展开恒等，维持 correct。 |
| REG-006 | `(x+6)^2` | `x^2 + 12*x + 36` | `correct` | `correct` | 实数域下两边均为多项式，定义域均为 R，完全平方展开恒等，维持 correct。 |
| REG-007 | `(x+7)^2` | `x^2 + 14*x + 49` | `correct` | `correct` | 实数域下两边均为多项式，定义域均为 R，完全平方展开恒等，维持 correct。 |
| REG-008 | `(x+8)^2` | `x^2 + 16*x + 64` | `correct` | `correct` | 实数域下两边均为多项式，定义域均为 R，完全平方展开恒等，维持 correct。 |
| REG-009 | `(x+9)^2` | `x^2 + 18*x + 81` | `correct` | `correct` | 实数域下两边均为多项式，定义域均为 R，完全平方展开恒等，维持 correct。 |
| REG-010 | `(x+10)^2` | `x^2 + 20*x + 100` | `correct` | `correct` | 实数域下两边均为多项式，定义域均为 R，完全平方展开恒等，维持 correct。 |
| REG-011 | `1 - cos(x)^2` | `sin(x)**2` | `correct` | `correct` | 实数域下两边定义域均为 R，由 sin^2(x)+cos^2(x)=1 恒等，无定义域变化，维持 correct。 |
| REG-012 | `sin(2*x)` | `2*sin(x)*cos(x)` | `correct` | `correct` | 实数域下两边定义域均为 R，二倍角正弦恒等式，维持 correct。 |
| REG-013 | `cos(2*x)` | `2*cos(x)^2 - 1` | `correct` | `correct` | 实数域下两边定义域均为 R，二倍角余弦恒等式，维持 correct。 |
| REG-014 | `cos(2*x)` | `1 - 2*sin(x)^2` | `correct` | `correct` | 实数域下两边定义域均为 R，二倍角余弦恒等式，维持 correct。 |
| REG-015 | `tan(x)` | `sin(x)/cos(x)` | `correct` | `correct` | 实数域下原式 tan(x) 与参照式 sin(x)/cos(x) 定义域均为 cos(x)≠0（x≠π/2+kπ），定义域完全一致且恒等，维持 correct。 |
| REG-016 | `sin(x)^2 + cos(x)^2` | `1` | `correct` | `correct` | 实数域下两边定义域均为 R，勾股三角恒等式恒等于 1，维持 correct。 |
| REG-017 | `sin(x + pi)` | `-sin(x)` | `correct` | `correct` | 实数域下两边定义域均为 R，三角诱导公式 sin(x+π)=-sin(x) 恒等，维持 correct。 |
| REG-018 | `cos(-x)` | `cos(x)` | `correct` | `correct` | 实数域下两边定义域均为 R，余弦偶函数性质 cos(-x)=cos(x) 恒等，维持 correct。 |
| REG-019 | `4sqrt2/sqrt3` | `4*sqrt(6)/3` | `correct` | `correct` | 无变元实数常数表达式，解析器规范化 4sqrt2/sqrt3 后有理化等于 4*sqrt(6)/3，维持 correct。 |
| REG-020 | `sqrt(12)` | `2*sqrt(3)` | `correct` | `correct` | 无变元实数常数表达式，sqrt(12)=2*sqrt(3) 恒等，维持 correct。 |
| REG-021 | `sqrt(50)` | `5*sqrt(2)` | `correct` | `correct` | 无变元实数常数表达式，sqrt(50)=5*sqrt(2) 恒等，维持 correct。 |
| REG-022 | `1/sqrt(2)` | `sqrt(2)/2` | `correct` | `correct` | 无变元实数常数表达式，分母有理化 1/sqrt(2)=sqrt(2)/2 恒等，维持 correct。 |
| REG-023 | `sqrt(2)*sqrt(8)` | `4` | `correct` | `correct` | 无变元实数常数表达式，sqrt(2)*sqrt(8)=sqrt(16)=4 恒等，维持 correct。 |
| REG-024 | `(sqrt(3)+1)*(sqrt(3)-1)` | `2` | `correct` | `correct` | 无变元实数常数表达式，平方差公式 (sqrt(3)+1)(sqrt(3)-1)=3-1=2 恒等，维持 correct。 |
| REG-025 | `2/4` | `1/2` | `correct` | `correct` | 无变元实数常数表达式，分数约分 2/4=1/2 恒等，维持 correct。 |
| REG-026 | `6*x/3` | `2*x` | `correct` | `correct` | 实数域下分母为非零常数 3，两边定义域均为 R 且 6x/3=2x 恒等，维持 correct。 |
| REG-027 | `(x^2-1)/(x-1)` | `x + 1` | `correct` | `correct+warning` | 实数域下原式定义域为 x≠1，参照式定义域为 R；在 x≠1 上恒等，但约分扩大定义域、丢失限制 x≠1，按 §5.1 改标 correct+warning。 |
| REG-028 | `sqrt(18)/3` | `sqrt(2)` | `correct` | `correct` | 无变元实数常数表达式，sqrt(18)/3=3*sqrt(2)/3=sqrt(2) 恒等，维持 correct。 |
| REG-029 | `exp(0)` | `1` | `correct` | `correct` | 无变元实数常数表达式，exp(0)=1 恒等，维持 correct。 |
| REG-030 | `ln(exp(x))` | `x` | `correct` | `correct` | 实数域下 exp(x)>0 恒成立，恒在 ln 定义域内，两边定义域均为 R 且恒等，按 §5.1 维持 correct（不归 warning）。 |
| REG-031 | `exp(ln(5))` | `5` | `correct` | `correct` | 无变元实数常数表达式，5>0 在 ln 定义域内，exp(ln(5))=5 恒等，维持 correct。 |
| REG-032 | `ln(2) + ln(3)` | `ln(6)` | `correct` | `correct` | 无变元实数常数表达式，对数加法 ln(2)+ln(3)=ln(6) 恒等，维持 correct。 |
| REG-033 | `2*ln(3)` | `ln(9)` | `correct` | `correct` | 无变元实数常数表达式，对数幂律 2*ln(3)=ln(3^2)=ln(9) 恒等，维持 correct。 |
| REG-034 | `exp(x)*exp(2*x)` | `exp(3*x)` | `correct` | `correct` | 实数域下两边定义域均为 R，同底指数乘法 exp(x)*exp(2x)=exp(3x) 恒等，维持 correct。 |
| REG-035 | `ln(1)` | `0` | `correct` | `correct` | 无变元实数常数表达式，ln(1)=0 恒等，维持 correct。 |
| REG-036 | `exp(2*ln(3))` | `9` | `correct` | `correct` | 无变元实数常数表达式，exp(2*ln(3))=exp(ln(9))=9 恒等，维持 correct。 |
| REG-037 | `2*(x+3)` | `2*x + 6` | `correct` | `correct` | 实数域下两边均为多项式，定义域均为 R，分配律展开恒等，维持 correct。 |
| REG-038 | `(x-1)*(x+1)` | `x^2 - 1` | `correct` | `correct` | 实数域下两边均为多项式，定义域均为 R，平方差公式恒等，维持 correct。 |
| REG-039 | `x^3/x` | `x^2` | `correct` | `correct+warning` | 实数域下原式定义域为 x≠0，参照式定义域为 R；在 x≠0 上 x^3/x=x^2 恒等，但约分扩大定义域、丢失限制 x≠0，按 §5.1 改标 correct+warning。 |
| REG-040 | `(2*x)^2` | `4*x^2` | `correct` | `correct` | 实数域下两边均为多项式，定义域均为 R，积的乘方 (2x)^2=4x^2 恒等，维持 correct。 |
| REG-041 | `-(-x)` | `x` | `correct` | `correct` | 实数域下两边定义域均为 R，双重负号 -(-x)=x 恒等，维持 correct。 |
| REG-042 | `x + x` | `2*x` | `correct` | `correct` | 实数域下两边定义域均为 R，合并同类项 x+x=2x 恒等，维持 correct。 |
| REG-043 | `(x+2)*(x+3)` | `x^2 + 5*x + 6` | `correct` | `correct` | 实数域下两边均为多项式，定义域均为 R，多项式展开恒等，维持 correct。 |
| REG-044 | `3*(x-2) + 6` | `3*x` | `correct` | `correct` | 实数域下两边均为多项式，定义域均为 R，去括号合并同类项恒等，维持 correct。 |
| REG-045 | `1+2+3+4+5` | `15` | `correct` | `correct` | 无变元实数常数算术求和 1+2+3+4+5=15 恒等，维持 correct。 |
| REG-046 | `2^10` | `1024` | `correct` | `correct` | 无变元实数常数幂运算 2^10=1024 恒等，维持 correct。 |
| REG-047 | `factorial(5)` | `120` | `correct` | `correct` | 无变元实数常数阶乘运算 5!=120 恒等，维持 correct。 |
| REG-048 | `n*(n+1)/2` | `(n^2+n)/2` | `correct` | `correct` | 实数域下分母为非零常数 2，两边定义域均为 R 且展开恒等，维持 correct。 |
| REG-049 | `sin(pi/2)` | `1` | `correct` | `correct` | 无变元实数常数三角值 sin(π/2)=1 恒等，维持 correct。 |
| REG-050 | `cos(pi)` | `-1` | `correct` | `correct` | 无变元实数常数三角值 cos(π)=-1 恒等，维持 correct。 |
| REG-051 | `(x+1)^2` | `x^2 + 1` | `incorrect` | `incorrect` | 实数域下两边均为多项式，定义域均为 R，完全平方展开漏交叉项 2ax（如 x=1 时不等），维持 incorrect。 |
| REG-052 | `(x+2)^2` | `x^2 + 4` | `incorrect` | `incorrect` | 实数域下两边均为多项式，定义域均为 R，完全平方展开漏交叉项 2ax（如 x=1 时不等），维持 incorrect。 |
| REG-053 | `(x+3)^2` | `x^2 + 9` | `incorrect` | `incorrect` | 实数域下两边均为多项式，定义域均为 R，完全平方展开漏交叉项 2ax（如 x=1 时不等），维持 incorrect。 |
| REG-054 | `(x+4)^2` | `x^2 + 16` | `incorrect` | `incorrect` | 实数域下两边均为多项式，定义域均为 R，完全平方展开漏交叉项 2ax（如 x=1 时不等），维持 incorrect。 |
| REG-055 | `(x+5)^2` | `x^2 + 25` | `incorrect` | `incorrect` | 实数域下两边均为多项式，定义域均为 R，完全平方展开漏交叉项 2ax（如 x=1 时不等），维持 incorrect。 |
| REG-056 | `(x+6)^2` | `x^2 + 36` | `incorrect` | `incorrect` | 实数域下两边均为多项式，定义域均为 R，完全平方展开漏交叉项 2ax（如 x=1 时不等），维持 incorrect。 |
| REG-057 | `(x+7)^2` | `x^2 + 49` | `incorrect` | `incorrect` | 实数域下两边均为多项式，定义域均为 R，完全平方展开漏交叉项 2ax（如 x=1 时不等），维持 incorrect。 |
| REG-058 | `(x+8)^2` | `x^2 + 64` | `incorrect` | `incorrect` | 实数域下两边均为多项式，定义域均为 R，完全平方展开漏交叉项 2ax（如 x=1 时不等），维持 incorrect。 |
| REG-059 | `(x+9)^2` | `x^2 + 81` | `incorrect` | `incorrect` | 实数域下两边均为多项式，定义域均为 R，完全平方展开漏交叉项 2ax（如 x=1 时不等），维持 incorrect。 |
| REG-060 | `(x+10)^2` | `x^2 + 100` | `incorrect` | `incorrect` | 实数域下两边均为多项式，定义域均为 R，完全平方展开漏交叉项 2ax（如 x=1 时不等），维持 incorrect。 |
| REG-061 | `sin(x)^2` | `cos(x)^2` | `incorrect` | `incorrect` | 实数域下两边定义域均为 R，在公共定义域上取值不等（如 x=0 时 0≠1），维持 incorrect。 |
| REG-062 | `sin(2*x)` | `sin(x)*cos(x)` | `incorrect` | `incorrect` | 实数域下两边定义域均为 R，二倍角公式漏乘系数 2（如 x=π/4 时 1≠1/2），维持 incorrect。 |
| REG-063 | `cos(2*x)` | `2*cos(x) - 1` | `incorrect` | `incorrect` | 实数域下两边定义域均为 R，二倍角余弦漏平方（如 x=π/2 时 -1≠-1，x=π 时 1≠-3），维持 incorrect。 |
| REG-064 | `tan(x)` | `cos(x)/sin(x)` | `incorrect` | `incorrect` | 实数域下原式要求 cos(x)≠0，参照式要求 sin(x)≠0，定义域不同且公共定义域上 tan(x)≠cot(x)（如 x=π/6 时 1/sqrt(3)≠sqrt(3)），维持 incorrect。 |
| REG-065 | `sin(x)` | `cos(x)` | `incorrect` | `incorrect` | 实数域下两边定义域均为 R，公共定义域上取值不等（如 x=0 时 0≠1），维持 incorrect。 |
| REG-066 | `sqrt(8)` | `2*sqrt(3)` | `incorrect` | `incorrect` | 无变元实数常数，sqrt(8)=2*sqrt(2)≠2*sqrt(3)，数值不等，维持 incorrect。 |
| REG-067 | `sqrt(2)` | `1.41` | `incorrect` | `incorrect` | 无变元实数常数，sqrt(2)≈1.41421≠1.41，近似值不等于精确值，维持 incorrect。 |
| REG-068 | `pi` | `3.14` | `incorrect` | `incorrect` | 无变元实数常数，π≈3.14159≠3.14，近似值不等于精确值，维持 incorrect。 |
| REG-069 | `1/3` | `0.33` | `incorrect` | `incorrect` | 无变元实数常数，1/3≈0.33333≠0.33，近似值不等于精确值，维持 incorrect。 |
| REG-070 | `ln(2)+ln(3)` | `ln(5)` | `incorrect` | `incorrect` | 无变元实数常数，ln(2)+ln(3)=ln(6)≠ln(5)，误将真数相加，维持 incorrect。 |
| REG-071 | `exp(x)` | `exp(2*x)` | `incorrect` | `incorrect` | 实数域下两边定义域均为 R，公共定义域上取值不等（如 x=1 时 e≠e^2），维持 incorrect。 |
| REG-072 | `x^2` | `2*x` | `incorrect` | `incorrect` | 实数域下两边定义域均为 R，公共定义域上取值不等（如 x=1 时 1≠2），维持 incorrect。 |
| REG-073 | `(x+1)^2` | `x^2+1` | `incorrect` | `incorrect` | 实数域下两边均为多项式，定义域均为 R，完全平方展开漏交叉项 2x（注：与 REG-051 同式），维持 incorrect。 |
| REG-074 | `2^x` | `2*x` | `incorrect` | `incorrect` | 实数域下两边定义域均为 R，指数函数与一次函数不等（如 x=0 时 1≠0），维持 incorrect。 |
| REG-075 | `ln(x^2)` | `ln(x)` | `incorrect` | `incorrect` | 实数域下原式定义域为 x≠0，参照式定义域为 x>0（化简收缩定义域，x<0 时参照式无定义），且在公共定义域 x>0 上 ln(x^2)=2*ln(x)≠ln(x)（如 x=2 时 ln(4)≠ln(2)），按 §5.1 维持 incorrect。 |
| REG-076 | `sqrt(x^2)` | `-x` | `incorrect` | `incorrect` | 实数域下两边定义域均为 R，但 sqrt(x^2)=\|x\|，当 x>0（如 x=2）时原式为 2 而参照式为 -2，公共定义域取值不等，按 §5.1 维持 incorrect。 |
| REG-077 | `1/(x+1)` | `1/x + 1` | `incorrect` | `incorrect` | 实数域下原式定义域为 x≠-1，参照式定义域为 x≠0，定义域不同且在公共定义域上取值不等（如 x=1 时 1/2≠2），维持 incorrect。 |
| REG-078 | `sin(x+y)` | `sin(x)+sin(y)` | `incorrect` | `incorrect` | 实数域下两边定义域均为 R^2，公共定义域上取值不等（如 x=y=π/2 时 0≠2），维持 incorrect。 |
| REG-079 | `(a+b)^2` | `a^2+b^2` | `incorrect` | `incorrect` | 实数域下两边定义域均为 R^2，完全平方展开漏交叉项 2ab（如 a=b=1 时 4≠2），维持 incorrect。 |
| REG-080 | `x^3` | `3*x` | `incorrect` | `incorrect` | 实数域下两边定义域均为 R，公共定义域上取值不等（如 x=1 时 1≠3），维持 incorrect。 |
| REG-081 | `2*x + 2` | `2*x + 3` | `incorrect` | `incorrect` | 实数域下两边均为一次多项式，定义域均为 R，常数项相差 1 处处不等，维持 incorrect。 |
| REG-082 | `3*x + 3` | `3*x + 4` | `incorrect` | `incorrect` | 实数域下两边均为一次多项式，定义域均为 R，常数项相差 1 处处不等，维持 incorrect。 |
| REG-083 | `4*x + 4` | `4*x + 5` | `incorrect` | `incorrect` | 实数域下两边均为一次多项式，定义域均为 R，常数项相差 1 处处不等，维持 incorrect。 |
| REG-084 | `5*x + 5` | `5*x + 6` | `incorrect` | `incorrect` | 实数域下两边均为一次多项式，定义域均为 R，常数项相差 1 处处不等，维持 incorrect。 |
| REG-085 | `6*x + 6` | `6*x + 7` | `incorrect` | `incorrect` | 实数域下两边均为一次多项式，定义域均为 R，常数项相差 1 处处不等，维持 incorrect。 |
| REG-086 | `7*x + 7` | `7*x + 8` | `incorrect` | `incorrect` | 实数域下两边均为一次多项式，定义域均为 R，常数项相差 1 处处不等，维持 incorrect。 |
| REG-087 | `8*x + 8` | `8*x + 9` | `incorrect` | `incorrect` | 实数域下两边均为一次多项式，定义域均为 R，常数项相差 1 处处不等，维持 incorrect。 |
| REG-088 | `9*x + 9` | `9*x + 10` | `incorrect` | `incorrect` | 实数域下两边均为一次多项式，定义域均为 R，常数项相差 1 处处不等，维持 incorrect。 |
| REG-089 | `10*x + 10` | `10*x + 11` | `incorrect` | `incorrect` | 实数域下两边均为一次多项式，定义域均为 R，常数项相差 1 处处不等，维持 incorrect。 |
| REG-090 | `11*x + 11` | `11*x + 12` | `incorrect` | `incorrect` | 实数域下两边均为一次多项式，定义域均为 R，常数项相差 1 处处不等，维持 incorrect。 |
| REG-091 | `n^2` | `n^2+1` | `incorrect` | `incorrect` | 实数域下两边定义域均为 R，常差为 1 处处不等，维持 incorrect。 |
| REG-092 | `2*n-1` | `2*n+1` | `incorrect` | `incorrect` | 实数域下两边定义域均为 R，常差为 2 处处不等，维持 incorrect。 |
| REG-093 | `x/2` | `2/x` | `incorrect` | `incorrect` | 实数域下原式定义域为 R，参照式定义域为 x≠0（化简收缩定义域），且公共定义域上取值不等（如 x=1 时 1/2≠2），维持 incorrect。 |
| REG-094 | `exp(2)` | `2*exp(1)+1` | `incorrect` | `incorrect` | 无变元实数常数，e^2≈7.389≠2e+1≈6.437，数值不等，维持 incorrect。 |
| REG-095 | `cos(x)^2` | `1-sin(x)` | `incorrect` | `incorrect` | 实数域下两边定义域均为 R，漏写 sin(x) 平方（如 x=π/6 时 3/4≠1/2），维持 incorrect。 |
| REG-096 | `sqrt(3)` | `1.7` | `incorrect` | `incorrect` | 无变元实数常数，sqrt(3)≈1.73205≠1.7，近似值不等于精确值，维持 incorrect。 |
| REG-097 | `log(100)` | `3` | `incorrect` | `incorrect` | 无变元实数常数；无论 log 按自然对数（ln(100)≈4.605≠3）抑或常用对数（lg(100)=2≠3）口径，均不等于 3，故无约定歧义、维持 incorrect。 |
| REG-098 | `x^2-4` | `(x-2)^2` | `incorrect` | `incorrect` | 实数域下两边定义域均为 R，平方差与完全平方不等（如 x=0 时 -4≠4），维持 incorrect。 |
| REG-099 | `1+1` | `3` | `incorrect` | `incorrect` | 无变元实数常数，1+1=2≠3，算术错误，维持 incorrect。 |
| REG-100 | `sin(pi/6)` | `1` | `incorrect` | `incorrect` | 无变元实数常数，sin(π/6)=1/2≠1，三角特殊值错误，维持 incorrect。 |
| REG-101 | `x +* 2` | `2*x + 1` | `uncertain` | `uncertain` | 连续运算符 `+*` 语法非法，无法解析为数学表达式，按 §5.1 维持 uncertain。 |
| REG-102 | `((x+1)` | `2*x + 1` | `uncertain` | `uncertain` | 左括号未闭合 `((x+1)`，语法非法无法解析，维持 uncertain。 |
| REG-103 | `x^^2` | `2*x + 1` | `uncertain` | `uncertain` | 双脱字符 `^^` 语法非法，无法解析，维持 uncertain。 |
| REG-104 | `根号2` | `2*x + 1` | `uncertain` | `uncertain` | 含中文「根号2」，现有解析器不处理中文自然语言，无法解析，维持 uncertain。 |
| REG-105 | `二分之一` | `2*x + 1` | `uncertain` | `uncertain` | 含中文「二分之一」，现有解析器不处理中文自然语言，无法解析，维持 uncertain。 |
| REG-106 | `x +` | `2*x + 1` | `uncertain` | `uncertain` | 尾随二元运算符 `x +` 缺右操作数，语法非法无法解析，维持 uncertain。 |
| REG-107 | `*x` | `2*x + 1` | `uncertain` | `uncertain` | 前导乘法运算符 `*x` 缺左操作数，语法非法无法解析，维持 uncertain。 |
| REG-108 | `sin(` | `2*x + 1` | `uncertain` | `uncertain` | 函数调用 `sin(` 括号未闭合且缺参数，语法非法无法解析，维持 uncertain。 |
| REG-109 | `x..2` | `2*x + 1` | `uncertain` | `uncertain` | 非法双小数点 `x..2` 语法错误，无法解析，维持 uncertain。 |
| REG-110 | `答案是2` | `2*x + 1` | `uncertain` | `uncertain` | 含中文句子「答案是2」，现有解析器不处理中文，无法解析，维持 uncertain。 |
