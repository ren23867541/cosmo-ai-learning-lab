# Cosmo-3 SymPy 本地符号计算与判题服务（Phase 2A 模块 C）

基于 Python 3 标准库 `http.server` 与本地 `SymPy 1.12` 构建的真实符号验算与等价判题微服务，对齐 `src/lib/aiEngine/types.ts` 中的 `VerificationSpec` 契约。

---

## 1. 启动与测试命令

### 启动服务

```bash
# 默认监听 127.0.0.1:8765
python3 server/sympy_service.py

# 或通过 npm script 启动
npm run serve:sympy

# 自定义端口与单请求超时（秒）
COSMO_SYMPY_PORT=8765 COSMO_SYMPY_TIMEOUT_SEC=2.0 python3 server/sympy_service.py
```

### 运行单元测试与本地 HTTP 端点集成测试

```bash
python3 -m unittest discover -s server -p 'test_*.py' -v

# 或通过 npm script 运行
npm run test:sympy
```

---

## 2. 端点说明与请求 / 响应示例

服务仅监听环回地址 `127.0.0.1`（默认端口 `8765`，可通过环境变量 `COSMO_SYMPY_PORT` 配置）。

### 2.1 `GET /health`

检查服务健康状态与真实 SymPy 版本号。

```bash
curl -s http://127.0.0.1:8765/health
```

响应示例 (`200 OK`)：

```json
{
  "status": "ok",
  "service": "cosmo-sympy-service",
  "sympy_version": "1.12",
  "engine_version": "sympy-1.12",
  "host": "127.0.0.1",
  "port": 8765,
  "timeout_seconds": 2.0,
  "max_expr_length": 500,
  "supported_task_types": [
    "expr_equivalence",
    "derivative",
    "derivative_at_point",
    "equation_solve",
    "sequence_sum",
    "numeric_tolerance"
  ]
}
```

---

### 2.2 `POST /verify`

接收 `VerificationSpec`（支持包在 `{"verification_spec": {...}}` 内或直接顶层传入），进行独立符号求解/等价比对（`simplify(a - b) == 0`）+ 多点数值交叉校验。

**示例 1：求导验算 (`derivative`)**

```bash
curl -s -X POST http://127.0.0.1:8765/verify \
  -H "Content-Type: application/json" \
  -d '{
    "verification_spec": {
      "task_type": "derivative",
      "symbols": ["x"],
      "expr": "x^3 + 2*x^2 - 5*x + 1",
      "expected_answer_sympy": "3*x^2 + 4*x - 5",
      "constraints": [],
      "level": "A"
    }
  }'
```

响应示例 (`200 OK`)：

```json
{
  "level": "A",
  "status": "passed",
  "engine_version": "sympy-1.12",
  "checks_detail": {
    "symbolic_equal": true,
    "symbolic_method": "direct_zero",
    "simplified_diff": "0",
    "numeric_cross_check": {
      "checked_points": 5,
      "passed_points": 5,
      "max_abs_error": 0.0,
      "counterexample": null,
      "passed": true
    },
    "diff_var": "x",
    "order": 1,
    "eval_point": null,
    "computed_derivative": "3*x**2 + 4*x - 5",
    "computed_target": "3*x**2 + 4*x - 5",
    "expected_parsed": "3*x**2 + 4*x - 5"
  },
  "latency_ms": 28.4,
  "error_code": null
}
```

**示例 2：数列求和 (`sequence_sum`，含 `n=1,2,3` 边界核对)**

```bash
curl -s -X POST http://127.0.0.1:8765/verify \
  -H "Content-Type: application/json" \
  -d '{
    "verification_spec": {
      "task_type": "sequence_sum",
      "symbols": ["n"],
      "expr": "2*n - 1",
      "expected_answer_sympy": "n^2",
      "constraints": [],
      "level": "A"
    }
  }'
```

**示例 3：方程解集 (`equation_solve`)**

```bash
curl -s -X POST http://127.0.0.1:8765/verify \
  -H "Content-Type: application/json" \
  -d '{
    "verification_spec": {
      "task_type": "equation_solve",
      "symbols": ["x"],
      "expr": "x^2 - x - 2 = 0",
      "expected_answer_sympy": "[-1, 2]",
      "constraints": [],
      "level": "A"
    }
  }'
```

**示例 4：B 级数值容差 (`numeric_tolerance`)**

```bash
curl -s -X POST http://127.0.0.1:8765/verify \
  -H "Content-Type: application/json" \
  -d '{
    "verification_spec": {
      "task_type": "numeric_tolerance",
      "symbols": [],
      "expr": "pi",
      "expected_answer_sympy": "3.14159",
      "constraints": [],
      "level": "B",
      "tolerance": 0.0001
    }
  }'
```

`status` 枚举值：`passed` | `failed` | `uncertain` | `timeout`。

---

### 2.3 `POST /grade`

接收学生作答 `student_answer`、标准表达式 `expected_answer_sympy` 与符号列表 `symbols`，执行数学等价判题。

> **红线约定**：任何表达式解析失败、化简不确定、超时或输入拦截，**必须返回 `verdict: "uncertain"`** 并降级引导对照自评，**绝不误判为 `incorrect`**。

```bash
curl -s -X POST http://127.0.0.1:8765/grade \
  -H "Content-Type: application/json" \
  -d '{
    "student_answer": "4sqrt2/sqrt3",
    "expected_answer_sympy": "4sqrt6/3",
    "symbols": []
  }'
```

响应示例 (`200 OK`)：

```json
{
  "verdict": "correct",
  "grade_source": "sympy_a",
  "is_certain": true,
  "engine_version": "sympy-1.12",
  "checks_detail": {
    "symbolic_equal": true,
    "symbolic_method": "direct_zero",
    "simplified_diff": "0",
    "numeric_cross_check": {
      "checked_points": 1,
      "passed_points": 1,
      "max_abs_error": 0.0,
      "counterexample": null,
      "passed": true
    },
    "student_parsed": "4*sqrt(6)/3",
    "expected_parsed": "4*sqrt(6)/3"
  },
  "latency_ms": 21.7,
  "error_code": null
}
```

解析失败响应示例 (`200 OK`，绝不判错)：

```json
{
  "verdict": "uncertain",
  "grade_source": "self_checked_fallback",
  "is_certain": false,
  "engine_version": "sympy-1.12",
  "checks_detail": {
    "parse_error": "Expression contains unsupported non-ASCII characters",
    "student_raw": "大概等于3吧"
  },
  "latency_ms": 0.35,
  "error_code": "PARSE_ERROR"
}
```

---

## 3. 安全机制

1. **禁止原生 `eval` / `exec` 执行任意代码**：所有表达式必须先通过字符/Token/关键词预检，再经 `stringify_expr` + `ast.parse` 白名单节点校验（禁止 `Attribute`、`Subscript`、`Lambda`、`Import` 等），最后以 `global_dict={"__builtins__": {}, ...}` + 显式数学函数白名单 `local_dict` 调用 `sympy.parsing.sympy_parser.parse_expr`。
2. **危险输入拒绝**：拦截 `__import__`、双下划线 dunder（`__class__` 等）、属性访问（`.system` 等）、系统模块与危险内置函数，返回 HTTP `403` 与 `error_code: "UNSAFE_EXPRESSION"`。
3. **长度与复杂度上限**：单表达式上限 `500` 字符（超长返回 HTTP `400` / `EXPR_TOO_LONG`），限制极端指数与阶乘炸弹。
4. **单请求硬超时隔离**：每次验算/判题在独立 `multiprocessing` 子进程中执行（附带递归深度与虚拟内存上限），超过默认 `2.0s` 强制终止子进程并返回 HTTP `408` / `TIMEOUT`。
5. **仅监听本机环回**：强制绑定 `127.0.0.1`，不对外网开放。

---

## 4. 能力边界

### 能验什么
- **表达式等价 (`expr_equivalence`)**：多项式、分式、根式化简（如 `4sqrt6/3` vs `4sqrt2/sqrt3`）、指数/对数、三角恒等式（`simplify` / `radsimp` / `trigsimp` / `cancel` + 多点数值交叉校验）。
- **导数验算 (`derivative` / `derivative_at_point`)**：1–5 阶显式函数求导及指定点导数值核对，支持定义域约束（如 `x > 0`）。
- **方程实数解集 (`equation_solve`)**：有限实数解集（如一次/二次/可解代数方程）的集合比对、约束过滤与逐根回代残差校验。
- **数列求和 (`sequence_sum`)**：通项 `a_n` 与前 `n` 项和 `S_n` 的符号求和、`S_n - S_{n-1} = a_n` 递推验证、以及 **`n = 1, 2, 3` 边界核对**（有效拦截首项分段遗漏与常数项偏移错误）。
- **B 级数值容差 (`numeric_tolerance`)**：常数表达式或给定参数点下的绝对误差容差校验与数值约束核对。

### 不能验什么（需降级 `uncertain` 或 C 级人工复核）
- **自然语言证明与多步文字推理**：立体几何证明、数学归纳法书面步骤、开放性分类讨论完整度。
- **含参不等式无限区间/复杂超越方程**：无法归约为有限实数解集的复杂 `ConditionSet` 将诚实返回 `uncertain`。
- **复杂手写 LaTeX 宏与多行方程组**：未覆盖的复杂排版语法会解析失败并返回 `uncertain`（绝不判错）。
- **高耗时巨型符号展开**：单次计算超过 `2.0s` 会触发超时中断，返回 `timeout` / `uncertain`。

---

## 5. 部署说明

- **服务端运行原则**：本服务仅供受控后端/本地网关通过 `127.0.0.1` 内部调用，**禁止浏览器前端直连**。
- **前端零密钥**：若后续与外部大模型/OCR 网关协同部署，所有第三方 API Key 与内部鉴权 Token 必须仅通过服务端环境变量注入，严禁进入前端代码或构建产物。
- **云端部署待门禁**：当前版本仅用于本地开发、自动化测试与受控沙箱验证；在完成云端安全门禁（含容器资源配额、内部网关鉴权、TLS、审计日志与 Supabase 云端 RLS 实测）之前，**严禁直接暴露到公网或接入真实学生生产数据**。
