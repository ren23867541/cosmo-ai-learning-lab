在 ~/workspace/cosmo-3 工程内完成 Phase 2A 模块 C：SymPy 本地真实符号计算服务 + 判题。环境 python3 已装 sympy 1.12。不要改页面 UI。先读 src/lib/aiEngine/types.ts（若已存在）对齐 VerificationSpec。

新增 server/ 目录：
1. server/sympy_service.py：仅用 Python 标准库 http.server。端点：GET /health（返回 sympy 版本）、POST /verify（入 verification_spec：task_type/expr/expected_answer_sympy/symbols/constraints；独立求解/等价比对 simplify(a-b)==0 + 数值点交叉校验；返回 level/status passed|failed|uncertain|timeout、engine_version、checks_detail、latency_ms、error_code）、POST /grade（入 student_answer、expected_answer_sympy、symbols；等价判题：correct|incorrect|uncertain，解析失败必须 uncertain 绝不判错）。
   安全：禁止 eval/exec 原生执行任意代码；用 sympy.parsing.sympy_parser.parse_expr + 白名单 local_dict（常用函数 sqrt/log/ln/exp/sin/cos/tan/pi/E/Abs 等）+ transformations 标准集；拒绝 dunder、import、属性访问等危险 token；表达式长度上限；单请求超时保护（信号或线程超时 2s）；只监听 127.0.0.1，端口环境变量 COSMO_SYMPY_PORT 默认 8765。
   支持 task_type 至少：expr_equivalence（表达式等价）、derivative（求导验算）、equation_solve（方程解集）、sequence_sum（数列求和 n=1,2,3 边界核对）、numeric_tolerance（B级容差）。
2. server/test_sympy_service.py：unittest 至少 12 个真实用例：导数正确/错误拦截、等价表达式（4sqrt6/3 vs 4sqrt2/sqrt3）、不等价判 incorrect、解析失败 uncertain、危险输入拒绝（__import__ 等）、方程解集、数列求和、容差、超时/超长、health。直接测函数层 + 起本地 HTTP 服务测端点各至少 1 个。
3. server/README.md：启动命令、端点请求/响应示例、能力边界（能验什么/不能验什么）、部署说明（服务端运行、key 不进前端、云端部署待门禁）。
4. package.json 增加 scripts：test:sympy（python3 -m unittest discover -s server -p 'test_*.py' -v）、serve:sympy。

约束：不改 src/pages；不改 2.0；虚构数据；不装新依赖。
完成后实际运行 python3 -m unittest discover -s server -p 'test_*.py' -v 并回复测试数/通过数与输出摘要、文件清单。失败如实报。
