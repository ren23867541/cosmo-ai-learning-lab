#!/usr/bin/env python3
"""Cosmo-3 Phase 2A Module C: Local SymPy Symbolic Verification & Grading Service.

Uses only Python standard library (`http.server`, `multiprocessing`, `ast`, etc.)
and `sympy` (verified on SymPy 1.12).

Security guarantees:
- NEVER uses native `eval` / `exec` on arbitrary user strings.
- Strict input length cap (`MAX_EXPR_LENGTH`).
- Rejects dunder (`__`), attribute access (`a.b`), forbidden Python keywords/builtins,
  and disallowed AST nodes before calling `sympy.parsing.sympy_parser.parse_expr`
  with an explicit whitelist `local_dict` and empty `__builtins__` `global_dict`.
- Per-request hard timeout protection (default 2.0s) via isolated worker subprocess.
- Listens strictly on `127.0.0.1` (port from `COSMO_SYMPY_PORT`, default `8765`).
"""

from __future__ import annotations

import ast
import importlib
import json
import math
import multiprocessing
import os
import re
import resource
import sys
import time
import traceback
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, HTTPServer
from typing import Any, Callable, Dict, Iterable, List, Optional, Sequence, Tuple
from urllib.parse import urlparse

import sympy
from sympy.parsing.sympy_parser import (
    convert_xor,
    implicit_multiplication,
    parse_expr,
    standard_transformations,
    stringify_expr,
)

# ---------------------------------------------------------------------------
# Configuration constants
# ---------------------------------------------------------------------------

SERVICE_NAME = "cosmo-sympy-service"
SYMPY_VERSION = str(sympy.__version__)
ENGINE_VERSION = f"sympy-{SYMPY_VERSION}"
DOMAIN_CHECK_VERSION = "2b-domain-v1"


def is_domain_check_enabled(payload: Optional[Dict[str, Any]] = None) -> bool:
    """Feature switch for Phase 2B real-domain four-state grading (rollbackable to 2A)."""
    if isinstance(payload, dict) and isinstance(payload.get("enable_domain_check"), bool):
        return payload["enable_domain_check"]
    raw_env = os.environ.get("COSMO_SYMPY_DOMAIN_CHECK", "1").strip().lower()
    return raw_env not in ("0", "false", "no", "off")

DEFAULT_HOST = "127.0.0.1"
DEFAULT_PORT = 8765
DEFAULT_TIMEOUT_SECONDS = float(os.environ.get("COSMO_SYMPY_TIMEOUT_SEC", "2.0"))
MAX_EXPR_LENGTH = 500
MAX_REQUEST_BODY_BYTES = 64 * 1024  # 64 KiB
MAX_POWER_EXPONENT_ABS = 10_000
MAX_FACTORIAL_ARG = 100
DEFAULT_NUMERIC_TOLERANCE = 1e-6
DEFAULT_SYMBOLIC_CROSS_CHECK_TOL = 1e-9

SUPPORTED_TASK_TYPES = (
    "expr_equivalence",
    "derivative",
    "derivative_at_point",
    "equation_solve",
    "sequence_sum",
    "numeric_tolerance",
)

# ---------------------------------------------------------------------------
# Safe whitelist & forbidden tokens
# ---------------------------------------------------------------------------

SAFE_FUNCTIONS: Dict[str, Any] = {
    "sqrt": sympy.sqrt,
    "cbrt": sympy.cbrt,
    "log": sympy.log,
    "ln": sympy.log,
    "exp": sympy.exp,
    "sin": sympy.sin,
    "cos": sympy.cos,
    "tan": sympy.tan,
    "cot": sympy.cot,
    "sec": sympy.sec,
    "csc": sympy.csc,
    "asin": sympy.asin,
    "acos": sympy.acos,
    "atan": sympy.atan,
    "sinh": sympy.sinh,
    "cosh": sympy.cosh,
    "tanh": sympy.tanh,
    "Abs": sympy.Abs,
    "abs": sympy.Abs,
    "floor": sympy.floor,
    "ceiling": sympy.ceiling,
    "factorial": sympy.factorial,
    "binomial": sympy.binomial,
    "Max": sympy.Max,
    "Min": sympy.Min,
    "Rational": sympy.Rational,
}

SAFE_CONSTANTS: Dict[str, Any] = {
    "pi": sympy.pi,
    "E": sympy.E,
    "e": sympy.E,
    "I": sympy.I,
    "oo": sympy.oo,
}

SYMPY_INTERNAL_CONSTRUCTORS = frozenset({"Integer", "Float", "Symbol", "Rational"})
ALLOWED_CALL_NAMES = frozenset(SAFE_FUNCTIONS.keys()) | SYMPY_INTERNAL_CONSTRUCTORS

FORBIDDEN_IDENTIFIERS = frozenset(
    {
        "import",
        "__import__",
        "eval",
        "exec",
        "compile",
        "open",
        "input",
        "getattr",
        "setattr",
        "delattr",
        "hasattr",
        "globals",
        "locals",
        "vars",
        "dir",
        "type",
        "object",
        "super",
        "class",
        "def",
        "lambda",
        "for",
        "while",
        "with",
        "try",
        "except",
        "finally",
        "raise",
        "yield",
        "return",
        "async",
        "await",
        "pass",
        "break",
        "continue",
        "global",
        "nonlocal",
        "assert",
        "del",
        "from",
        "as",
        "is",
        "not",
        "and",
        "or",
        "in",
        "builtins",
        "__builtins__",
        "os",
        "sys",
        "subprocess",
        "shutil",
        "socket",
        "pathlib",
        "ctypes",
        "pickle",
        "marshal",
        "importlib",
        "breakpoint",
        "help",
        "exit",
        "quit",
        "print",
        "chr",
        "ord",
        "bytes",
        "bytearray",
        "memoryview",
        "format",
        "repr",
        "ascii",
        "id",
        "hash",
        "callable",
        "isinstance",
        "issubclass",
        "classmethod",
        "staticmethod",
        "property",
        "slice",
        "range",
        "enumerate",
        "zip",
        "map",
        "filter",
        "list",
        "dict",
        "set",
        "tuple",
        "frozenset",
        "str",
        "int",
        "float",
        "bool",
        "complex",
        "Function",
        "Lambda",
        "sympify",
        "parse_expr",
    }
)

TRANSFORMATIONS = standard_transformations + (implicit_multiplication, convert_xor)

ALLOWED_AST_NODES = (
    ast.Expression,
    ast.BinOp,
    ast.UnaryOp,
    ast.Call,
    ast.Name,
    ast.Constant,
    ast.Load,
    ast.Add,
    ast.Sub,
    ast.Mult,
    ast.Div,
    ast.Pow,
    ast.UAdd,
    ast.USub,
)

# Parameter vs primary-variable conventions for conditional equivalence checks (Module D)
PARAMETER_SYMBOL_NAMES = frozenset({"a", "b", "c", "k", "m", "n", "p", "q"})

# Deterministic irrational-like sample points for numerical cross-checking
# Interleaves positive & negative points so sign/domain counterexamples are caught early.
SAMPLE_CANDIDATES_REAL = (
    0.37,
    -0.61,
    1.29,
    -1.43,
    2.17,
    -2.57,
    0.83,
    -0.23,
    3.41,
    -3.79,
    4.73,
    0.19,
    5.19,
    6.11,
)
SAMPLE_INTEGERS_REAL = (0.0, 1.0, -1.0, 2.0, -2.0)

# ---------------------------------------------------------------------------
# Custom Exceptions
# ---------------------------------------------------------------------------


class SympyServiceError(Exception):
    def __init__(self, error_code: str, message: str, http_status: int = 400):
        super().__init__(message)
        self.error_code = error_code
        self.message = message
        self.http_status = http_status


class UnsafeExpressionError(SympyServiceError):
    def __init__(self, message: str, error_code: str = "UNSAFE_EXPRESSION"):
        super().__init__(error_code=error_code, message=message, http_status=403)


class ExpressionTooLongError(SympyServiceError):
    def __init__(self, length: int, limit: int = MAX_EXPR_LENGTH):
        super().__init__(
            error_code="EXPR_TOO_LONG",
            message=f"Expression length {length} exceeds maximum allowed length {limit}",
            http_status=400,
        )


class ParseExpressionError(SympyServiceError):
    def __init__(self, message: str, error_code: str = "PARSE_ERROR"):
        super().__init__(error_code=error_code, message=message, http_status=200)


class ComputationTimeoutError(SympyServiceError):
    def __init__(self, timeout_seconds: float):
        super().__init__(
            error_code="TIMEOUT",
            message=f"Symbolic computation exceeded timeout ({timeout_seconds:.2f}s)",
            http_status=408,
        )


# ---------------------------------------------------------------------------
# Input validation & safe expression parsing
# ---------------------------------------------------------------------------

_SYMBOL_NAME_RE = re.compile(r"^[A-Za-z][A-Za-z0-9_]{0,15}$")
_SINGLE_VAR_RE = re.compile(r"^[A-Za-z](?:_[0-9]+)?$")
_ATTR_ACCESS_RE = re.compile(r"\.[A-Za-z_]")
_FORBIDDEN_CHARS_RE = re.compile(r"[\x00-\x1f\x7f;\"'`@#$~%&|:\\]")
_IDENT_RE = re.compile(r"[A-Za-z_][A-Za-z0-9_]*")


def _validate_symbol_name(name: str) -> str:
    if not isinstance(name, str):
        raise UnsafeExpressionError("Symbol name must be a string")
    cleaned = name.strip()
    if not cleaned or "__" in cleaned:
        raise UnsafeExpressionError(f"Forbidden symbol name: {name!r}")
    if cleaned in FORBIDDEN_IDENTIFIERS or cleaned.lower() in FORBIDDEN_IDENTIFIERS:
        raise UnsafeExpressionError(f"Forbidden symbol name: {name!r}")
    if not _SYMBOL_NAME_RE.match(cleaned):
        raise UnsafeExpressionError(f"Invalid symbol identifier: {name!r}")
    return cleaned


def validate_raw_input_security(
    raw_text: str,
    *,
    allow_brackets: bool = False,
    allow_equals: bool = False,
    max_length: int = MAX_EXPR_LENGTH,
) -> str:
    """Validate raw input string for length and dangerous Python constructs."""
    if not isinstance(raw_text, str):
        raise ParseExpressionError("Expression must be a string")

    if len(raw_text) > max_length:
        raise ExpressionTooLongError(len(raw_text), max_length)

    stripped = raw_text.strip()
    if not stripped:
        raise ParseExpressionError("Expression is empty", error_code="EMPTY_EXPRESSION")

    # 1. Reject double underscores (dunder access like __import__, __class__, __builtins__)
    if "__" in stripped:
        raise UnsafeExpressionError("Dunder tokens ('__') are forbidden")

    # 2. Reject attribute access like x.__class__, os.system, (1).real
    if _ATTR_ACCESS_RE.search(stripped):
        raise UnsafeExpressionError("Attribute access ('.attr') is forbidden")

    # 3. Reject control chars, quotes, semicolons, backslashes, etc.
    if _FORBIDDEN_CHARS_RE.search(stripped):
        raise UnsafeExpressionError("Expression contains forbidden characters")

    # 4. Reject structural brackets/braces unless explicitly handled by set parser
    if not allow_brackets and any(ch in stripped for ch in "[]{}"):
        raise UnsafeExpressionError("Brackets/braces are not allowed in scalar expressions")

    if not allow_equals and "=" in stripped:
        raise ParseExpressionError("Unexpected '=' in scalar expression")

    # 5. Reject forbidden Python/system identifiers
    for ident in _IDENT_RE.findall(stripped):
        if ident in FORBIDDEN_IDENTIFIERS or ident.lower() in FORBIDDEN_IDENTIFIERS:
            # Allow mathematical Euler constant 'e' / 'E' and imaginary 'I'
            if ident in ("e", "E", "I"):
                continue
            raise UnsafeExpressionError(f"Forbidden identifier detected: {ident!r}")

    return stripped


def normalize_math_text(raw: str) -> str:
    """Normalize common human mathematical notation into SymPy-parseable syntax."""
    s = raw.strip()
    replacements = (
        ("π", "pi"),
        ("×", "*"),
        ("·", "*"),
        ("÷", "/"),
        ("−", "-"),
        ("–", "-"),
        ("—", "-"),
        ("（", "("),
        ("）", ")"),
        ("²", "^2"),
        ("³", "^3"),
    )
    for old, new in replacements:
        s = s.replace(old, new)

    # Unicode square root: √(x+1) -> sqrt(x+1), √6 -> sqrt(6)
    s = re.sub(r"√\s*\(", "sqrt(", s)
    s = re.sub(r"√\s*(\d+(?:\.\d+)?)", r"sqrt(\1)", s)
    s = re.sub(r"√\s*([A-Za-z])", r"sqrt(\1)", s)

    # Shorthand sqrt without parentheses: 4sqrt6/3 -> 4*sqrt(6)/3, sqrt3 -> sqrt(3)
    s = re.sub(r"(?<![A-Za-z_])sqrt\s*(\d+(?:\.\d+)?)", r"sqrt(\1)", s)

    # Implicit multiplication before known functions/constants: 4sqrt(6) -> 4*sqrt(6), 2pi -> 2*pi
    func_pattern = "|".join(sorted(list(SAFE_FUNCTIONS.keys()) + ["pi"], key=len, reverse=True))
    s = re.sub(rf"(\d)\s*({func_pattern})\b", r"\1*\2", s)
    s = re.sub(rf"\)\s*({func_pattern})\b", r")*\1", s)

    # Normalize multiple spaces
    s = re.sub(r"\s+", " ", s)
    return s


def _extract_constant_int(node: ast.AST) -> Optional[int]:
    """Extract integer value from AST constant or Integer(k) or UnaryOp(USub, ...)."""
    if isinstance(node, ast.Constant) and isinstance(node.value, (int, float)):
        return int(node.value)
    if isinstance(node, ast.UnaryOp) and isinstance(node.op, (ast.UAdd, ast.USub)):
        inner = _extract_constant_int(node.operand)
        if inner is not None:
            return -inner if isinstance(node.op, ast.USub) else inner
    if (
        isinstance(node, ast.Call)
        and isinstance(node.func, ast.Name)
        and node.func.id == "Integer"
        and len(node.args) == 1
        and isinstance(node.args[0], ast.Constant)
        and isinstance(node.args[0].value, int)
    ):
        return int(node.args[0].value)
    return None


def _validate_ast_whitelist(
    tree: ast.AST,
    allowed_symbol_names: set[str],
) -> None:
    """Strictly validate the transformed Python AST before parse_expr executes."""
    for node in ast.walk(tree):
        if not isinstance(node, ALLOWED_AST_NODES):
            raise UnsafeExpressionError(
                f"Disallowed AST node type: {type(node).__name__}"
            )

        if isinstance(node, ast.Call):
            if not isinstance(node.func, ast.Name):
                raise UnsafeExpressionError("Only direct whitelisted function calls are allowed")
            if node.keywords:
                raise UnsafeExpressionError("Keyword arguments are not allowed")
            fn_name = node.func.id
            if fn_name not in ALLOWED_CALL_NAMES:
                if fn_name in FORBIDDEN_IDENTIFIERS or fn_name.lower() in FORBIDDEN_IDENTIFIERS:
                    raise UnsafeExpressionError(f"Forbidden function call: {fn_name!r}")
                raise ParseExpressionError(f"Unknown function call: {fn_name!r}")

            if fn_name == "Symbol":
                if (
                    len(node.args) != 1
                    or not isinstance(node.args[0], ast.Constant)
                    or not isinstance(node.args[0].value, str)
                ):
                    raise UnsafeExpressionError("Invalid Symbol constructor usage")
                sym_name = node.args[0].value
                if sym_name not in allowed_symbol_names:
                    raise ParseExpressionError(f"Undeclared or unknown identifier: {sym_name!r}")

            if fn_name == "factorial" and len(node.args) == 1:
                arg_int = _extract_constant_int(node.args[0])
                if arg_int is not None and abs(arg_int) > MAX_FACTORIAL_ARG:
                    raise UnsafeExpressionError(
                        f"Factorial argument {arg_int} exceeds limit {MAX_FACTORIAL_ARG}"
                    )

        elif isinstance(node, ast.Name):
            if (
                node.id not in ALLOWED_CALL_NAMES
                and node.id not in SAFE_CONSTANTS
                and node.id not in allowed_symbol_names
            ):
                raise ParseExpressionError(f"Unknown identifier: {node.id!r}")

        elif isinstance(node, ast.BinOp) and isinstance(node.op, ast.Pow):
            exp_val = _extract_constant_int(node.right)
            if exp_val is not None and abs(exp_val) > MAX_POWER_EXPONENT_ABS:
                raise UnsafeExpressionError(
                    f"Exponent {exp_val} exceeds safe bound {MAX_POWER_EXPONENT_ABS}"
                )


def _infer_symbol_assumptions(
    symbol_names: Iterable[str],
    constraints: Optional[Sequence[str]] = None,
    integer_symbols: Optional[Iterable[str]] = None,
) -> Dict[str, sympy.Symbol]:
    """Create SymPy Symbol objects with mathematically valid assumptions from constraints."""
    int_set = set(integer_symbols or ())
    positive_syms: set[str] = set()
    nonneg_syms: set[str] = set()

    for c in constraints or ():
        if not isinstance(c, str):
            continue
        cleaned = c.strip()
        m_gt0 = re.match(r"^([A-Za-z][A-Za-z0-9_]*)\s*>\s*0$", cleaned)
        if m_gt0:
            positive_syms.add(m_gt0.group(1))
            continue
        m_ge0 = re.match(r"^([A-Za-z][A-Za-z0-9_]*)\s*>=\s*0$", cleaned)
        if m_ge0:
            nonneg_syms.add(m_ge0.group(1))
            continue
        m_in_pos = re.match(r"^([A-Za-z][A-Za-z0-9_]*)\s+in\s+\(\s*0\s*,", cleaned)
        if m_in_pos:
            positive_syms.add(m_in_pos.group(1))

    result: Dict[str, sympy.Symbol] = {}
    for name in symbol_names:
        if name in int_set:
            result[name] = sympy.Symbol(name, integer=True, positive=True)
        elif name in positive_syms:
            result[name] = sympy.Symbol(name, real=True, positive=True)
        elif name in nonneg_syms:
            result[name] = sympy.Symbol(name, real=True, nonnegative=True)
        else:
            result[name] = sympy.Symbol(name, real=True)
    return result


def safe_parse_expr(
    raw_expr: str,
    symbols: Optional[Sequence[str]] = None,
    *,
    constraints: Optional[Sequence[str]] = None,
    integer_symbols: Optional[Iterable[str]] = None,
    max_length: int = MAX_EXPR_LENGTH,
    evaluate: bool = True,
    log_base: Optional[int] = None,
) -> sympy.Expr:
    """Safely parse a mathematical expression using SymPy parse_expr + strict whitelist."""
    validated_raw = validate_raw_input_security(
        raw_expr,
        allow_brackets=False,
        allow_equals=False,
        max_length=max_length,
    )
    normalized = normalize_math_text(validated_raw)

    # Check non-ASCII remaining after normalization (e.g. Chinese text like "大概是3")
    if any(ord(ch) > 127 for ch in normalized):
        raise ParseExpressionError("Expression contains unsupported non-ASCII characters")

    declared_symbols = [_validate_symbol_name(s) for s in (symbols or ())]
    allowed_symbol_names: set[str] = set(declared_symbols)

    # Also permit single-letter math variable names found in expression (not forbidden, not constants/functions)
    for ident in _IDENT_RE.findall(normalized):
        if ident in SAFE_FUNCTIONS or ident in SAFE_CONSTANTS:
            continue
        if ident in declared_symbols:
            continue
        if _SINGLE_VAR_RE.match(ident):
            allowed_symbol_names.add(ident)
        else:
            # Undeclared multi-letter word (e.g. 'hello', 'foo') -> parse error (never silently a symbol!)
            raise ParseExpressionError(f"Unrecognized identifier: {ident!r}")

    sym_map = _infer_symbol_assumptions(
        allowed_symbol_names,
        constraints=constraints,
        integer_symbols=integer_symbols,
    )

    local_dict: Dict[str, Any] = {}
    local_dict.update(SAFE_CONSTANTS)
    local_dict.update(SAFE_FUNCTIONS)
    if log_base is not None:
        base_int = sympy.Integer(log_base)

        def _log_with_base(*args: Any, **kwargs: Any) -> sympy.Expr:
            ev = kwargs.get("evaluate", True)
            if len(args) == 1:
                if not ev:
                    return sympy.Mul(
                        sympy.log(args[0], evaluate=False),
                        sympy.Pow(sympy.log(base_int), -1, evaluate=False),
                        evaluate=False,
                    )
                return sympy.log(args[0], base_int)
            return sympy.log(*args, **kwargs)

        local_dict["log"] = _log_with_base
    # Explicitly declared symbols override constant 'e'/'I' if user declared them as variables
    for name, sym_obj in sym_map.items():
        if name in declared_symbols or name not in SAFE_CONSTANTS:
            local_dict[name] = sym_obj

    def _safe_symbol_ctor(sym_name: str) -> sympy.Symbol:
        if sym_name in sym_map:
            return sym_map[sym_name]
        raise ParseExpressionError(f"Undeclared symbol: {sym_name!r}")

    safe_global_dict: Dict[str, Any] = {
        "__builtins__": {},
        "Symbol": _safe_symbol_ctor,
        "Integer": sympy.Integer,
        "Float": sympy.Float,
        "Rational": sympy.Rational,
    }
    if not evaluate:
        # SymPy's evaluate=False AST transformer emits Add/Mul/Pow calls internally
        # AFTER our strict _validate_ast_whitelist has verified the user's expression.
        safe_global_dict["Add"] = sympy.Add
        safe_global_dict["Mul"] = sympy.Mul
        safe_global_dict["Pow"] = sympy.Pow

    try:
        code = stringify_expr(normalized, local_dict, safe_global_dict, TRANSFORMATIONS)
    except Exception as exc:
        raise ParseExpressionError(f"Failed to tokenize expression: {exc}") from exc

    try:
        tree = ast.parse(code, mode="eval")
    except SyntaxError as exc:
        raise ParseExpressionError(f"Invalid mathematical syntax: {exc.msg}") from exc

    _validate_ast_whitelist(tree, allowed_symbol_names)

    try:
        parsed = parse_expr(
            normalized,
            local_dict=local_dict,
            global_dict=safe_global_dict,
            transformations=TRANSFORMATIONS,
            evaluate=evaluate,
        )
    except SympyServiceError:
        raise
    except Exception as exc:
        raise ParseExpressionError(f"Failed to parse expression: {exc}") from exc

    if not isinstance(parsed, sympy.Basic):
        raise ParseExpressionError("Parsed result is not a valid SymPy expression")

    return parsed


# ---------------------------------------------------------------------------
# Constraints & numerical evaluation helpers
# ---------------------------------------------------------------------------


def _eval_constraint_at_point(
    constraint: str,
    env: Dict[str, float],
    tol: float = 1e-9,
) -> Optional[bool]:
    """Evaluate a single numeric/domain constraint at a point. Returns None if unbound."""
    cleaned = constraint.strip()
    if not cleaned:
        return True

    # Range syntax: "x in (0, 1)" or "x in [0, 1]"
    m_range = re.match(
        r"^([A-Za-z][A-Za-z0-9_]*)\s+in\s+([\[(])\s*([^,]+)\s*,\s*([^\])]+)\s*([\])])$",
        cleaned,
    )
    if m_range:
        sym, lb, lo_s, hi_s, rb = m_range.groups()
        if sym not in env:
            return None
        try:
            lo = float(safe_parse_expr(lo_s).evalf(20))
            hi = float(safe_parse_expr(hi_s).evalf(20))
        except Exception:
            return None
        val = env[sym]
        left_ok = val >= lo - tol if lb == "[" else val > lo + tol
        right_ok = val <= hi + tol if rb == "]" else val < hi - tol
        return left_ok and right_ok

    # Binary comparison: lhs (<=|>=|!=|==|<|>) rhs
    m_cmp = re.match(r"^(.+?)(<=|>=|!=|==|<|>)(.+)$", cleaned)
    if not m_cmp:
        return None

    lhs_s, op, rhs_s = m_cmp.groups()
    try:
        sym_names = list(env.keys())
        lhs_e = safe_parse_expr(lhs_s, symbols=sym_names)
        rhs_e = safe_parse_expr(rhs_s, symbols=sym_names)
        subs_map = {s: env[s.name] for s in (lhs_e.free_symbols | rhs_e.free_symbols) if s.name in env}
        if len(subs_map) < len(lhs_e.free_symbols | rhs_e.free_symbols):
            return None
        lv = complex(lhs_e.subs(subs_map).evalf(20))
        rv = complex(rhs_e.subs(subs_map).evalf(20))
        if abs(lv.imag) > 1e-9 or abs(rv.imag) > 1e-9:
            return False
        lf, rf = lv.real, rv.real
    except Exception:
        return None

    if op == ">":
        return lf > rf + tol
    if op == ">=":
        return lf >= rf - tol
    if op == "<":
        return lf < rf - tol
    if op == "<=":
        return lf <= rf + tol
    if op == "!=":
        return abs(lf - rf) > tol
    if op == "==":
        return abs(lf - rf) <= tol
    return None


def _extract_point_binding(
    var_name: str,
    constraints: Optional[Sequence[str]] = None,
    params: Optional[Dict[str, Any]] = None,
) -> Optional[sympy.Expr]:
    """Extract an explicit evaluation point like params={'x': 1} or constraint 'x == 1'."""
    if isinstance(params, dict):
        for key in (var_name, "x0", f"{var_name}0"):
            if key in params and params[key] is not None:
                val = params[key]
                if isinstance(val, (int, float)) and math.isfinite(val):
                    return sympy.nsimplify(val) if isinstance(val, float) else sympy.Integer(val)
                if isinstance(val, str):
                    return safe_parse_expr(val)

    for c in constraints or ():
        if not isinstance(c, str):
            continue
        m = re.match(
            rf"^(?:{re.escape(var_name)}|{re.escape(var_name)}0|x0)\s*==\s*(.+)$",
            c.strip(),
        )
        if m:
            return safe_parse_expr(m.group(1))
    return None


def _eval_expr_numeric(expr: sympy.Expr, subs_map: Optional[Dict[sympy.Symbol, float]] = None) -> Optional[complex]:
    """Evaluate a SymPy expression numerically, returning None if undefined/infinite/NaN."""
    try:
        target = expr.subs(subs_map) if subs_map else expr
        val = target.evalf(30)
        if val.has(sympy.zoo, sympy.oo, -sympy.oo, sympy.nan, sympy.S.NaN):
            return None
        cval = complex(val)
        if not (math.isfinite(cval.real) and math.isfinite(cval.imag)):
            return None
        return cval
    except Exception:
        return None


def _generate_sample_points(
    free_syms: Sequence[sympy.Symbol],
    constraints: Optional[Sequence[str]] = None,
    target_count: int = 5,
) -> List[Dict[sympy.Symbol, float]]:
    """Generate deterministic valid sample points satisfying domain constraints."""
    if not free_syms:
        return []

    points: List[Dict[sympy.Symbol, float]] = []
    n_syms = len(free_syms)
    cand_len = len(SAMPLE_CANDIDATES_REAL)

    for idx in range(cand_len * 3):
        if len(points) >= target_count:
            break
        env_str: Dict[str, float] = {}
        env_sym: Dict[sympy.Symbol, float] = {}
        for j, sym in enumerate(free_syms):
            # Offset index per symbol so multi-variable points aren't all equal
            c_idx = (idx + j * 3) % cand_len
            val = SAMPLE_CANDIDATES_REAL[c_idx]
            if idx >= cand_len:
                val = val + 0.13 * (idx - cand_len + 1) * (1 if j % 2 == 0 else -1)
            env_str[sym.name] = val
            env_sym[sym] = val

        ok = True
        for c in constraints or ():
            c_res = _eval_constraint_at_point(c, env_str)
            if c_res is False:
                ok = False
                break
        if ok:
            points.append(env_sym)

    return points


# ---------------------------------------------------------------------------
# Phase 2B Module C: Real-domain four-state analysis & equivalence helpers
# ---------------------------------------------------------------------------


def _canonicalize_real_set(s: sympy.Set) -> sympy.Set:
    """Normalize Dummy variables in ImageSet so identical periodic sets compare equal."""
    if isinstance(s, sympy.ImageSet):
        lam = s.lamda
        if isinstance(lam, sympy.Lambda) and len(lam.variables) == 1:
            k = sympy.Symbol("_canon_n", integer=True)
            expr = sympy.expand(lam.expr.subs(lam.variables[0], k))
            return sympy.ImageSet(sympy.Lambda(k, expr), s.base_set)
        return s
    if isinstance(s, sympy.Union):
        return sympy.Union(*[_canonicalize_real_set(a) for a in s.args])
    if isinstance(s, sympy.Intersection):
        return sympy.Intersection(*[_canonicalize_real_set(a) for a in s.args])
    if isinstance(s, sympy.Complement):
        return sympy.Complement(
            _canonicalize_real_set(s.args[0]), _canonicalize_real_set(s.args[1])
        )
    return s


def _eval_subexpr(expr: sympy.Expr) -> sympy.Expr:
    """Safely evaluate an unevaluated SymPy subexpression (including Rational fractions like 1/3)."""
    try:
        evaluated = expr.doit()
        if evaluated.is_number and not isinstance(evaluated, sympy.Rational):
            simplified = sympy.simplify(evaluated)
            if isinstance(simplified, sympy.Number):
                return simplified
        return evaluated
    except Exception:
        try:
            return sympy.sympify(expr, evaluate=True)
        except Exception:
            return expr


def _has_bare_single_arg_log(raw_expr: str) -> bool:
    """Return True if raw_expr contains a 1-argument bare `log(...)` call (not `ln(...)` or `log(x, b)`)."""
    try:
        normalized = normalize_math_text(raw_expr)
        for m in re.finditer(r"(?<![A-Za-z_])log\s*\(", normalized):
            idx = m.end()
            depth = 1
            has_top_comma = False
            while idx < len(normalized) and depth > 0:
                ch = normalized[idx]
                if ch == "(":
                    depth += 1
                elif ch == ")":
                    depth -= 1
                elif ch == "," and depth == 1:
                    has_top_comma = True
                idx += 1
            if depth == 0 and not has_top_comma:
                return True
        return False
    except Exception:
        return False


def _is_point_in_real_conditions(
    pt: Dict[sympy.Symbol, float],
    domain_conditions: Optional[Sequence[Tuple[str, sympy.Expr]]],
) -> bool:
    """Return True iff every real-domain subexpression condition holds at sample point `pt`."""
    if not domain_conditions:
        return True
    name_map = {s.name: v for s, v in pt.items()}
    for kind, cond_expr in domain_conditions:
        sub_map = {s: name_map[s.name] for s in cond_expr.free_symbols if s.name in name_map}
        if len(sub_map) < len(cond_expr.free_symbols):
            continue
        if _is_condition_const_satisfied(kind, cond_expr.subs(sub_map)) is not True:
            return False
    return True


def _has_branching_or_root_operator(expr: Optional[sympy.Expr]) -> bool:
    """Return True if expr contains Abs, Max, Min, floor, ceiling, or non-integer real Pow."""
    if expr is None:
        return False
    for node in sympy.preorder_traversal(expr):
        if isinstance(node, (sympy.Abs, sympy.Max, sympy.Min, sympy.floor, sympy.ceiling)):
            return True
        if isinstance(node, sympy.Pow):
            exp = _eval_subexpr(node.args[1])
            if exp.is_number and exp.is_real and not exp.is_integer:
                return True
    return False


def _rewrite_binary_max_min_to_abs(expr: sympy.Expr) -> sympy.Expr:
    """Algebraically rewrite 2-argument Max(u,v) / Min(u,v) into (u+v ± Abs(u-v))/2."""
    def _repl(node: sympy.Basic) -> sympy.Basic:
        if isinstance(node, sympy.Max) and len(node.args) == 2:
            u, v = node.args
            return (u + v + sympy.Abs(u - v)) / 2
        if isinstance(node, sympy.Min) and len(node.args) == 2:
            u, v = node.args
            return (u + v - sympy.Abs(u - v)) / 2
        return node

    try:
        return expr.replace(
            lambda n: isinstance(n, (sympy.Max, sympy.Min)) and len(n.args) == 2,
            _repl,
        )
    except Exception:
        return expr


def _is_parametric_regime_ambiguous(
    student_expr: sympy.Expr,
    expected_expr: sympy.Expr,
    student_raw_expr: Optional[sympy.Expr],
    expected_raw_expr: Optional[sympy.Expr],
    constraints: Optional[Sequence[str]],
    domain_conditions: Optional[Sequence[Tuple[str, sympy.Expr]]],
    tolerance: float = DEFAULT_SYMBOLIC_CROSS_CHECK_TOL,
) -> Tuple[bool, Optional[Dict[str, Any]]]:
    """Detect conditional equivalence that holds identically on an open/integer parameter regime.

    Only triggers when:
    1. At least one parameter symbol (a,b,c,k,m,n,p,q) appears in the expressions.
    2. At least one branching/piecewise/even-root operator (Abs, Max, Min, floor, ceiling, sqrt/Pow) appears.
    3. Unconditional grading already found a counterexample outside the regime, while a standard
       non-degenerate parameter regime (positive/ordered/negative/integer) satisfies ALL sampled
       parameter tuples and primary-variable points within the real domain and explicit constraints.
    """
    free_syms = sorted(list(student_expr.free_symbols | expected_expr.free_symbols), key=lambda s: s.name)
    param_syms = [s for s in free_syms if s.name in PARAMETER_SYMBOL_NAMES]
    if not param_syms:
        return False, None

    if not any(
        _has_branching_or_root_operator(e)
        for e in (student_expr, expected_expr, student_raw_expr, expected_raw_expr)
    ):
        return False, None

    var_syms = [s for s in free_syms if s.name not in PARAMETER_SYMBOL_NAMES]
    n_params = len(param_syms)

    def _build_tuple(base_vals: Sequence[float]) -> Dict[sympy.Symbol, float]:
        return {param_syms[i]: float(base_vals[i]) for i in range(n_params)}

    pos_desc_rows = [
        [5.3 + 0.4 * max(0, n_params - 1 - i) - 1.1 * i if i < 3 else 1.3 + 0.3 / (i + 1) for i in range(n_params)],
        [7.7 + 0.5 * max(0, n_params - 1 - i) - 1.4 * i if i < 3 else 2.1 + 0.4 / (i + 1) for i in range(n_params)],
        [11.2 + 0.6 * max(0, n_params - 1 - i) - 1.9 * i if i < 3 else 2.9 + 0.5 / (i + 1) for i in range(n_params)],
    ]
    # Guarantee strictly descending positive values for n_params <= 4
    pos_desc_rows = [
        [5.3 - 1.2 * i for i in range(n_params)] if n_params <= 4 else pos_desc_rows[0],
        [7.7 - 1.5 * i for i in range(n_params)] if n_params <= 4 else pos_desc_rows[1],
        [11.2 - 2.1 * i for i in range(n_params)] if n_params <= 4 else pos_desc_rows[2],
    ]

    regimes: List[Tuple[str, List[Dict[sympy.Symbol, float]]]] = [
        ("positive_desc", [_build_tuple(r) for r in pos_desc_rows]),
        ("negative_desc", [_build_tuple([-v for v in r]) for r in pos_desc_rows]),
    ]
    if n_params >= 2:
        regimes.append(
            ("positive_asc", [_build_tuple(list(reversed(r))) for r in pos_desc_rows])
        )
        regimes.append(
            ("negative_asc", [_build_tuple([-v for v in reversed(r)]) for r in pos_desc_rows])
        )

    if student_expr.has(sympy.floor, sympy.ceiling) or expected_expr.has(sympy.floor, sympy.ceiling):
        int_rows = [
            [1 + i for i in range(n_params)],
            [3 - 2 * (i % 2) + i for i in range(n_params)],
            [-2 - i for i in range(n_params)],
        ]
        regimes.append(("integer_params", [_build_tuple(r) for r in int_rows]))

    var_probe_base = (0.0, 0.37, -0.61, 1.29, -math.pi / 2.0, math.pi / 2.0, -2.17, 2.57)

    for regime_name, param_dicts in regimes:
        valid_param_dicts: List[Dict[sympy.Symbol, float]] = []
        for pdict in param_dicts:
            p_env = {s.name: v for s, v in pdict.items()}
            if any(_eval_constraint_at_point(c, p_env) is False for c in (constraints or ())):
                continue
            valid_param_dicts.append(pdict)

        if len(valid_param_dicts) < 2:
            continue

        regime_all_match = True
        for pdict in valid_param_dicts:
            if not var_syms:
                if not _is_point_in_real_conditions(pdict, domain_conditions):
                    regime_all_match = False
                    break
                va = _eval_expr_numeric(student_expr, pdict)
                vb = _eval_expr_numeric(expected_expr, pdict)
                if va is None or vb is None or abs(va.imag) > 1e-7 or abs(vb.imag) > 1e-7:
                    regime_all_match = False
                    break
                scale = max(1.0, abs(va), abs(vb))
                if abs(va - vb) > tolerance * scale:
                    regime_all_match = False
                    break
            else:
                checked_var_pts = 0
                for idx in range(len(var_probe_base)):
                    full_pt = dict(pdict)
                    for j, vsym in enumerate(var_syms):
                        full_pt[vsym] = var_probe_base[(idx + j * 2) % len(var_probe_base)]
                    env_str = {s.name: v for s, v in full_pt.items()}
                    if any(_eval_constraint_at_point(c, env_str) is False for c in (constraints or ())):
                        continue
                    if not _is_point_in_real_conditions(full_pt, domain_conditions):
                        continue
                    va = _eval_expr_numeric(student_expr, full_pt)
                    vb = _eval_expr_numeric(expected_expr, full_pt)
                    if va is None or vb is None or abs(va.imag) > 1e-7 or abs(vb.imag) > 1e-7:
                        continue
                    checked_var_pts += 1
                    scale = max(1.0, abs(va), abs(vb))
                    if abs(va - vb) > tolerance * scale:
                        regime_all_match = False
                        break
                if not regime_all_match or checked_var_pts < 3:
                    regime_all_match = False
                    break

        if regime_all_match:
            return True, {
                "matched_regime": regime_name,
                "parameters": [s.name for s in param_syms],
                "checked_param_tuples": len(valid_param_dicts),
            }

    return False, None


def _extract_real_domain_conditions(
    raw_expr: sympy.Expr,
) -> Tuple[List[Tuple[str, sympy.Expr]], List[str]]:
    """Extract real-domain conditions from an UNEVALUATED SymPy expression tree.

    Returns (conditions, uncertain_reasons).
    Each condition is (kind, arg_expr) with kind in:
      'ne0', 'ge0', 'gt0', 'cos_ne0', 'sin_ne0', 'abs_le1'.
    """
    conditions: List[Tuple[str, sympy.Expr]] = []
    uncertain: List[str] = []

    for node in sympy.preorder_traversal(raw_expr):
        if isinstance(node, sympy.Pow):
            base_raw, exp_raw = node.args
            base = _eval_subexpr(base_raw)
            exp = _eval_subexpr(exp_raw)

            if exp.is_number and exp.is_real:
                if exp == 0:
                    if base.is_nonzero is not True:
                        uncertain.append(f"zero_power_indeterminate:{base}")
                elif exp.is_integer:
                    if exp < 0:
                        conditions.append(("ne0", base))
                elif isinstance(exp, sympy.Rational):
                    p, q = exp.p, exp.q
                    if q % 2 == 0:
                        conditions.append(("ge0" if p > 0 else "gt0", base))
                    else:
                        # Odd fractional exponent like x^(1/3): principal branch vs real root ambiguity
                        uncertain.append(f"fractional_odd_root:{node}")
                else:
                    conditions.append(("gt0", base))
            else:
                # Symbolic exponent: only positive constant base (like 2^x) is unambiguously R
                if base.is_number and base.is_positive is True:
                    pass
                else:
                    uncertain.append(f"symbolic_power:{node}")
        elif isinstance(node, sympy.log):
            conditions.append(("gt0", _eval_subexpr(node.args[0])))
        elif isinstance(node, (sympy.tan, sympy.sec)):
            conditions.append(("cos_ne0", _eval_subexpr(node.args[0])))
        elif isinstance(node, (sympy.cot, sympy.csc)):
            conditions.append(("sin_ne0", _eval_subexpr(node.args[0])))
        elif isinstance(node, (sympy.asin, sympy.acos)):
            conditions.append(("abs_le1", _eval_subexpr(node.args[0])))

    return conditions, uncertain


def _solve_real_condition_1var(
    kind: str,
    expr: sympy.Expr,
    var: sympy.Symbol,
) -> Optional[sympy.Set]:
    """Solve one real-domain condition for single real variable `var`. Returns None if uncertain."""
    try:
        expr_s = sympy.simplify(expr)
    except Exception:
        expr_s = expr

    try:
        if kind == "ne0":
            if expr_s.is_nonzero is True or expr_s.is_positive is True or expr_s.is_negative is True:
                return sympy.S.Reals
            if expr_s == 0:
                return sympy.S.EmptySet
            zeros = sympy.solveset(expr_s, var, domain=sympy.S.Reals)
            if isinstance(zeros, sympy.ConditionSet):
                return None
            return _canonicalize_real_set(sympy.Complement(sympy.S.Reals, zeros))

        if kind == "gt0":
            if expr_s.is_positive is True:
                return sympy.S.Reals
            if expr_s.is_nonpositive is True:
                return sympy.S.EmptySet
            sol = sympy.solveset(sympy.Gt(expr_s, 0), var, domain=sympy.S.Reals)
            if isinstance(sol, sympy.ConditionSet):
                return None
            return _canonicalize_real_set(sol)

        if kind == "ge0":
            if expr_s.is_nonnegative is True or expr_s.is_positive is True:
                return sympy.S.Reals
            if expr_s.is_negative is True:
                return sympy.S.EmptySet
            sol = sympy.solveset(sympy.Ge(expr_s, 0), var, domain=sympy.S.Reals)
            if isinstance(sol, sympy.ConditionSet):
                return None
            return _canonicalize_real_set(sol)

        if kind == "cos_ne0":
            target = sympy.simplify(sympy.cos(expr_s))
            if target.is_nonzero is True or target.is_positive is True or target.is_negative is True:
                return sympy.S.Reals
            zeros = sympy.solveset(target, var, domain=sympy.S.Reals)
            if isinstance(zeros, sympy.ConditionSet):
                return None
            return _canonicalize_real_set(sympy.Complement(sympy.S.Reals, zeros))

        if kind == "sin_ne0":
            target = sympy.simplify(sympy.sin(expr_s))
            if target.is_nonzero is True or target.is_positive is True or target.is_negative is True:
                return sympy.S.Reals
            zeros = sympy.solveset(target, var, domain=sympy.S.Reals)
            if isinstance(zeros, sympy.ConditionSet):
                return None
            return _canonicalize_real_set(sympy.Complement(sympy.S.Reals, zeros))

        if kind == "abs_le1":
            lo = sympy.solveset(sympy.Ge(expr_s, -1), var, domain=sympy.S.Reals)
            hi = sympy.solveset(sympy.Le(expr_s, 1), var, domain=sympy.S.Reals)
            if isinstance(lo, sympy.ConditionSet) or isinstance(hi, sympy.ConditionSet):
                return None
            return _canonicalize_real_set(sympy.Intersection(lo, hi))
    except Exception:
        return None

    return None


def _is_condition_const_satisfied(kind: str, expr: sympy.Expr) -> Optional[bool]:
    """Check whether a constant (symbol-free) condition holds over Reals."""
    val = _eval_expr_numeric(expr)
    if val is None or abs(val.imag) > 1e-9:
        return False
    rv = val.real
    if kind == "ne0":
        return abs(rv) > 1e-12
    if kind == "gt0":
        return rv > 1e-12
    if kind == "ge0":
        return rv >= -1e-12
    if kind == "cos_ne0":
        return abs(math.cos(rv)) > 1e-12
    if kind == "sin_ne0":
        return abs(math.sin(rv)) > 1e-12
    if kind == "abs_le1":
        return -1.0 - 1e-12 <= rv <= 1.0 + 1e-12
    return None


def _parse_constraint_to_real_set(
    constraint: str,
    var: sympy.Symbol,
    symbols: Optional[Sequence[str]] = None,
) -> Optional[sympy.Set]:
    """Convert an explicit string constraint (e.g. 'x > 0', 'x != 1', 'x in (0, 1)') to a 1D Set."""
    cleaned = constraint.strip()
    if not cleaned:
        return sympy.S.Reals

    m_range = re.match(
        r"^([A-Za-z][A-Za-z0-9_]*)\s+in\s+([\[(])\s*([^,]+)\s*,\s*([^\])]+)\s*([\])])$",
        cleaned,
    )
    if m_range:
        sym_name, lb, lo_s, hi_s, rb = m_range.groups()
        if sym_name != var.name:
            return sympy.S.Reals
        try:
            lo = safe_parse_expr(lo_s, symbols=symbols)
            hi = safe_parse_expr(hi_s, symbols=symbols)
            return sympy.Interval(lo, hi, left_open=(lb == "("), right_open=(rb == ")"))
        except Exception:
            return None

    m_cmp = re.match(r"^(.+?)(<=|>=|!=|==|<|>)(.+)$", cleaned)
    if not m_cmp:
        return None
    lhs_s, op, rhs_s = m_cmp.groups()
    try:
        sym_list = list(set(list(symbols or ()) + [var.name]))
        lhs_e = safe_parse_expr(lhs_s, symbols=sym_list)
        rhs_e = safe_parse_expr(rhs_s, symbols=sym_list)
        diff_e = lhs_e - rhs_e
        if var not in diff_e.free_symbols:
            return sympy.S.Reals
        if diff_e.free_symbols != {var}:
            return None
        if op == "!=":
            return _solve_real_condition_1var("ne0", diff_e, var)
        if op == ">":
            return _solve_real_condition_1var("gt0", diff_e, var)
        if op == ">=":
            return _solve_real_condition_1var("ge0", diff_e, var)
        if op == "<":
            return _solve_real_condition_1var("gt0", -diff_e, var)
        if op == "<=":
            return _solve_real_condition_1var("ge0", -diff_e, var)
        if op == "==":
            sol = sympy.solveset(diff_e, var, domain=sympy.S.Reals)
            return None if isinstance(sol, sympy.ConditionSet) else _canonicalize_real_set(sol)
    except Exception:
        return None
    return None


def _format_num_cn(val: sympy.Expr) -> str:
    return str(val).replace("pi", "π")


def _format_lost_restrictions_cn(
    var: sympy.Symbol,
    dom_s: sympy.Set,
    dom_e: sympy.Set,
    stu_conditions: Sequence[Tuple[str, sympy.Expr]],
) -> Tuple[str, List[str]]:
    """Produce a student-readable Chinese domain warning message and list of lost restrictions."""
    v = var.name
    e_minus_s = _canonicalize_real_set(sympy.Complement(dom_e, dom_s))
    lost_items: List[str] = []

    # 1. Finite excluded points (e.g. {1}, {-1, 1}, {0})
    if isinstance(e_minus_s, sympy.FiniteSet):
        try:
            pts = sorted(list(e_minus_s), key=lambda p: float(p.evalf()))
        except Exception:
            pts = list(e_minus_s)
        for p in pts:
            lost_items.append(f"{v} ≠ {_format_num_cn(p)}")
        joined = " 且 ".join(lost_items)
        return f"化简后定义域扩大，注意原式限制：{joined}", lost_items

    # 2. Periodic trig exclusions (e.g. cos(x) != 0, sin(x) != 0, or division by sin(x))
    if e_minus_s.has(sympy.ImageSet):
        for kind, arg in stu_conditions:
            if kind == "cos_ne0":
                item = f"cos({arg}) ≠ 0"
                if item not in lost_items:
                    lost_items.append(item)
            elif kind == "sin_ne0":
                item = f"sin({arg}) ≠ 0"
                if item not in lost_items:
                    lost_items.append(item)
            elif kind == "ne0":
                item = f"{arg} ≠ 0"
                if item not in lost_items:
                    lost_items.append(item)
        if lost_items:
            joined = " 且 ".join(lost_items)
            return f"化简后定义域扩大，注意原式定义域限制：{joined}", lost_items

    # 3. Single Interval student domain (e.g. [0, oo), (0, oo), [-1, 1], [1, oo))
    if isinstance(dom_s, sympy.Interval):
        a, b = dom_s.start, dom_s.end
        if a == -sympy.oo and b != sympy.oo:
            op = "<" if dom_s.right_open else "≤"
            item = f"{v} {op} {_format_num_cn(b)}"
        elif a != -sympy.oo and b == sympy.oo:
            op = ">" if dom_s.left_open else "≥"
            item = f"{v} {op} {_format_num_cn(a)}"
        elif a != -sympy.oo and b != sympy.oo:
            lop = "<" if dom_s.left_open else "≤"
            rop = "<" if dom_s.right_open else "≤"
            item = f"{_format_num_cn(a)} {lop} {v} {rop} {_format_num_cn(b)}"
        else:
            item = f"{v} ∈ {dom_s}"
        lost_items.append(item)
        return f"化简后定义域扩大，注意原式定义域限制：{item}", lost_items

    # 4. General fallback using readable domain set string
    item = f"原式定义域 {dom_s} 严于化简后定义域 {dom_e}"
    lost_items.append(item)
    return f"化简后定义域扩大，注意原式定义域限制（{dom_s}）", lost_items


def analyze_real_domains(
    student_raw: sympy.Expr,
    expected_raw: sympy.Expr,
    constraints: Optional[Sequence[str]] = None,
    symbols: Optional[Sequence[str]] = None,
) -> Dict[str, Any]:
    """Compare real-number domains of `student_raw` and `expected_raw` under `constraints`.

    Returns dict with keys:
      - relation: 'equal' | 'expanded' | 'narrowed' | 'uncertain'
      - var: Optional[sympy.Symbol] (set for 1-variable problems)
      - student_domain: Optional[sympy.Set]
      - expected_domain: Optional[sympy.Set]
      - common_domain: Optional[sympy.Set]
      - domain_warning: Optional[Dict[str, Any]]
      - detail: Dict[str, Any] (JSON-serializable summary)
    """
    stu_conds, stu_unc = _extract_real_domain_conditions(student_raw)
    exp_conds, exp_unc = _extract_real_domain_conditions(expected_raw)

    all_syms = sorted(
        list(student_raw.free_symbols | expected_raw.free_symbols),
        key=lambda s: s.name,
    )

    if stu_unc or exp_unc:
        return {
            "relation": "uncertain",
            "var": all_syms[0] if len(all_syms) == 1 else None,
            "student_domain": None,
            "expected_domain": None,
            "common_domain": None,
            "domain_warning": None,
            "detail": {
                "relation": "uncertain",
                "reason": "indeterminate_domain_construct",
                "student_uncertain": stu_unc,
                "expected_uncertain": exp_unc,
            },
        }

    # Case 1: Symbol-free constant expressions (e.g. exp(ln(5)) vs 5)
    if not all_syms:
        stu_ok = all(_is_condition_const_satisfied(k, e) is not False for k, e in stu_conds)
        exp_ok = all(_is_condition_const_satisfied(k, e) is not False for k, e in exp_conds)
        if not stu_ok or not exp_ok:
            return {
                "relation": "uncertain",
                "var": None,
                "student_domain": None,
                "expected_domain": None,
                "common_domain": None,
                "domain_warning": None,
                "detail": {
                    "relation": "uncertain",
                    "reason": "constant_domain_undefined",
                    "student_defined": stu_ok,
                    "expected_defined": exp_ok,
                },
            }
        return {
            "relation": "equal",
            "var": None,
            "student_domain": None,
            "expected_domain": None,
            "common_domain": None,
            "domain_warning": None,
            "detail": {
                "relation": "equal",
                "student_domain": "constant_real",
                "expected_domain": "constant_real",
            },
        }

    # Case 2: No domain conditions on either expression -> both are R^n
    if not stu_conds and not exp_conds:
        return {
            "relation": "equal",
            "var": all_syms[0] if len(all_syms) == 1 else None,
            "student_domain": sympy.S.Reals if len(all_syms) == 1 else None,
            "expected_domain": sympy.S.Reals if len(all_syms) == 1 else None,
            "common_domain": sympy.S.Reals if len(all_syms) == 1 else None,
            "domain_warning": None,
            "detail": {
                "relation": "equal",
                "student_domain": "Reals" if len(all_syms) == 1 else f"Reals^{len(all_syms)}",
                "expected_domain": "Reals" if len(all_syms) == 1 else f"Reals^{len(all_syms)}",
            },
        }

    # Case 3: Single variable real-domain set algebra
    if len(all_syms) == 1:
        var = all_syms[0]
        dom_s: Optional[sympy.Set] = sympy.S.Reals
        for kind, cond_expr in stu_conds:
            sol = _solve_real_condition_1var(kind, cond_expr, var)
            if sol is None:
                dom_s = None
                break
            dom_s = _canonicalize_real_set(sympy.Intersection(dom_s, sol))

        dom_e: Optional[sympy.Set] = sympy.S.Reals
        for kind, cond_expr in exp_conds:
            sol = _solve_real_condition_1var(kind, cond_expr, var)
            if sol is None:
                dom_e = None
                break
            dom_e = _canonicalize_real_set(sympy.Intersection(dom_e, sol))

        if dom_s is None or dom_e is None:
            return {
                "relation": "uncertain",
                "var": var,
                "student_domain": dom_s,
                "expected_domain": dom_e,
                "common_domain": None,
                "domain_warning": None,
                "detail": {
                    "relation": "uncertain",
                    "reason": "unsolvable_domain_condition",
                    "student_domain": str(dom_s),
                    "expected_domain": str(dom_e),
                },
            }

        # Apply explicit problem constraints to both sides
        constraint_set: sympy.Set = sympy.S.Reals
        for c in constraints or ():
            if not isinstance(c, str) or not c.strip():
                continue
            c_set = _parse_constraint_to_real_set(c, var, symbols=symbols)
            if c_set is not None:
                constraint_set = _canonicalize_real_set(sympy.Intersection(constraint_set, c_set))

        dom_s = _canonicalize_real_set(sympy.Intersection(dom_s, constraint_set))
        dom_e = _canonicalize_real_set(sympy.Intersection(dom_e, constraint_set))

        # Fast De Morgan path when comparing Complement(Reals, ...) sets (avoids slow ImageSet complement)
        def _as_reals_complement(s: sympy.Set) -> Optional[sympy.Set]:
            if s is sympy.S.Reals:
                return sympy.S.EmptySet
            if isinstance(s, sympy.Complement) and s.args[0] is sympy.S.Reals:
                return s.args[1]
            return None

        exc_s = _as_reals_complement(dom_s)
        exc_e = _as_reals_complement(dom_e)

        if exc_s is not None and exc_e is not None:
            common_dom = (
                sympy.S.Reals
                if exc_s == sympy.S.EmptySet and exc_e == sympy.S.EmptySet
                else sympy.Complement(sympy.S.Reals, sympy.Union(exc_s, exc_e))
            )
            if exc_s == exc_e:
                s_minus_e = sympy.S.EmptySet
                e_minus_s = sympy.S.EmptySet
            elif exc_s == sympy.S.EmptySet:
                s_minus_e = exc_e
                e_minus_s = sympy.S.EmptySet
            elif exc_e == sympy.S.EmptySet:
                s_minus_e = sympy.S.EmptySet
                e_minus_s = exc_s
            else:
                # Two distinct non-empty excluded sets (e.g. cos(x)=0 vs sin(x)=0)
                s_minus_e = _canonicalize_real_set(sympy.Complement(exc_e, exc_s))
                e_minus_s = _canonicalize_real_set(sympy.Complement(exc_s, exc_e))
        else:
            common_dom = _canonicalize_real_set(sympy.Intersection(dom_s, dom_e))
            s_minus_e = _canonicalize_real_set(sympy.Complement(dom_s, dom_e))
            e_minus_s = _canonicalize_real_set(sympy.Complement(dom_e, dom_s))

        if dom_s == dom_e or (s_minus_e == sympy.S.EmptySet and e_minus_s == sympy.S.EmptySet):
            relation = "equal"
            warning = None
        elif (
            s_minus_e == sympy.S.EmptySet
            and e_minus_s != sympy.S.EmptySet
            and not isinstance(e_minus_s, sympy.ConditionSet)
        ):
            relation = "expanded"
            msg, lost = _format_lost_restrictions_cn(var, dom_s, dom_e, stu_conds)
            warning = {
                "type": "domain_expanded",
                "message": msg,
                "student_domain": str(dom_s),
                "expected_domain": str(dom_e),
                "lost_restrictions": lost,
            }
        elif s_minus_e != sympy.S.EmptySet and not isinstance(s_minus_e, sympy.ConditionSet):
            relation = "narrowed"
            warning = None
        else:
            relation = "uncertain"
            warning = None

        return {
            "relation": relation,
            "var": var,
            "student_domain": dom_s,
            "expected_domain": dom_e,
            "common_domain": common_dom,
            "common_conditions": list(stu_conds) + list(exp_conds),
            "domain_warning": warning,
            "detail": {
                "relation": relation,
                "variable": var.name,
                "student_domain": str(dom_s),
                "expected_domain": str(dom_e),
                "common_domain": str(common_dom),
                "constraints_applied": list(constraints or ()),
            },
        }

    # Case 4: Multi-variable expression with non-trivial domain conditions (e.g. parameters)
    # Filter out trivially-true conditions (like positive constants)
    def _nontrivial(conds: Sequence[Tuple[str, sympy.Expr]]) -> List[Tuple[str, sympy.Expr]]:
        out: List[Tuple[str, sympy.Expr]] = []
        for k, e in conds:
            if not e.free_symbols and _is_condition_const_satisfied(k, e) is True:
                continue
            if k == "ne0" and (e.is_nonzero is True or e.is_positive is True or e.is_negative is True):
                continue
            if k == "gt0" and e.is_positive is True:
                continue
            if k == "ge0" and (e.is_nonnegative is True or e.is_positive is True):
                continue
            out.append((k, sympy.simplify(e)))
        return out

    stu_nt = _nontrivial(stu_conds)
    exp_nt = _nontrivial(exp_conds)

    if not stu_nt and not exp_nt:
        return {
            "relation": "equal",
            "var": None,
            "student_domain": None,
            "expected_domain": None,
            "common_domain": None,
            "domain_warning": None,
            "detail": {
                "relation": "equal",
                "student_domain": f"Reals^{len(all_syms)}",
                "expected_domain": f"Reals^{len(all_syms)}",
            },
        }

    if set(stu_nt) == set(exp_nt):
        return {
            "relation": "equal",
            "var": None,
            "student_domain": None,
            "expected_domain": None,
            "common_domain": None,
            "domain_warning": None,
            "detail": {
                "relation": "equal",
                "note": "identical_multivar_domain_conditions",
            },
        }

    return {
        "relation": "uncertain",
        "var": None,
        "student_domain": None,
        "expected_domain": None,
        "common_domain": None,
        "common_conditions": list(stu_conds) + list(exp_conds),
        "domain_warning": None,
        "detail": {
            "relation": "uncertain",
            "reason": "multivar_or_parametric_domain_conditions",
            "student_conditions": [(k, str(e)) for k, e in stu_nt],
            "expected_conditions": [(k, str(e)) for k, e in exp_nt],
        },
    }


def _factor_radicands(expr: sympy.Expr) -> sympy.Expr:
    """Factor polynomial radicands inside even roots so sqrt(x^2+2x+1) -> Abs(x+1)."""
    def _transform(node: sympy.Basic) -> sympy.Basic:
        if isinstance(node, sympy.Pow):
            base, exp = node.args
            if isinstance(exp, sympy.Rational) and exp.q == 2 and base.free_symbols:
                try:
                    factored = sympy.factor(base)
                    if factored != base:
                        return sympy.Pow(factored, exp)
                except Exception:
                    pass
        return node

    try:
        return expr.replace(
            lambda n: isinstance(n, sympy.Pow)
            and isinstance(n.exp, sympy.Rational)
            and n.exp.q == 2,
            _transform,
        )
    except Exception:
        return expr


def _extract_intervals_from_set(domain_set: sympy.Set) -> Optional[List[sympy.Interval]]:
    """Extract a flat list of Intervals from a 1D SymPy Set if representable as finite intervals."""
    if domain_set is sympy.S.Reals:
        return [sympy.Interval.open(-sympy.oo, sympy.oo)]
    if isinstance(domain_set, sympy.Interval):
        return [domain_set]
    if isinstance(domain_set, sympy.Union):
        intervals: List[sympy.Interval] = []
        for arg in domain_set.args:
            if isinstance(arg, sympy.Interval):
                intervals.append(arg)
            else:
                return None
        return intervals
    return None


def _split_intervals_at_points(
    intervals: Sequence[sympy.Interval],
    split_pts: Sequence[sympy.Expr],
) -> Tuple[List[Tuple[sympy.Expr, sympy.Expr]], List[sympy.Expr]]:
    """Split intervals at finite points, returning (open_subintervals, boundary_points_in_domain)."""
    pieces: List[Tuple[sympy.Expr, sympy.Expr]] = []
    boundary_pts: List[sympy.Expr] = []

    numeric_splits: List[Tuple[float, sympy.Expr]] = []
    for pt in split_pts:
        nv = _eval_expr_numeric(pt)
        if nv is not None and abs(nv.imag) < 1e-9:
            numeric_splits.append((nv.real, pt))
    numeric_splits.sort(key=lambda pair: pair[0])

    for iv in intervals:
        a, b = iv.start, iv.end
        if not iv.left_open and a.is_finite:
            boundary_pts.append(a)
        if not iv.right_open and b.is_finite:
            boundary_pts.append(b)

        a_val = -math.inf if a == -sympy.oo else float(a.evalf())
        b_val = math.inf if b == sympy.oo else float(b.evalf())

        cuts: List[sympy.Expr] = [a]
        for sv, se in numeric_splits:
            if a_val + 1e-12 < sv < b_val - 1e-12:
                cuts.append(se)
                boundary_pts.append(se)
        cuts.append(b)

        for i in range(len(cuts) - 1):
            pieces.append((cuts[i], cuts[i + 1]))

    return pieces, boundary_pts


def _check_equivalence_on_real_domain(
    expr_a: sympy.Expr,
    expr_b: sympy.Expr,
    var: sympy.Symbol,
    domain_set: sympy.Set,
) -> Optional[bool]:
    """Prove equivalence of expr_a and expr_b on 1D real `domain_set` via sound positive parameterization."""
    intervals = _extract_intervals_from_set(domain_set)
    if not intervals or len(intervals) > 6:
        return None

    diff = expr_a - expr_b

    # Collect real zeros of Abs(...) inner arguments so Abs collapses cleanly on each piece
    split_pts: List[sympy.Expr] = []
    for abs_node in diff.atoms(sympy.Abs):
        try:
            zeros = sympy.solveset(abs_node.args[0], var, domain=sympy.S.Reals)
            if isinstance(zeros, sympy.FiniteSet):
                split_pts.extend(list(zeros))
        except Exception:
            pass

    # If the only interval is (-oo, oo) and there are Abs/sqrt nodes, split at 0 too
    if len(intervals) == 1 and intervals[0] == sympy.Interval.open(-sympy.oo, sympy.oo):
        if diff.has(sympy.Abs) or diff.has(sympy.Pow):
            split_pts.append(sympy.Integer(0))

    open_pieces, boundary_pts = _split_intervals_at_points(intervals, split_pts)
    if not open_pieces or len(open_pieces) > 8:
        return None

    t_pos = sympy.Symbol("_dom_t", positive=True)

    for lo, hi in open_pieces:
        if lo == -sympy.oo and hi == sympy.oo:
            sub_expr = var
        elif lo != -sympy.oo and hi == sympy.oo:
            sub_expr = lo + t_pos
        elif lo == -sympy.oo and hi != sympy.oo:
            sub_expr = hi - t_pos
        else:
            sub_expr = (lo + hi * t_pos) / (1 + t_pos)

        piece_diff = _factor_radicands(diff.subs(var, sub_expr))
        piece_zero = False
        for fn in (
            lambda e: sympy.simplify(e),
            lambda e: sympy.simplify(sympy.expand_power_base(e, force=False)),
            lambda e: sympy.simplify(sympy.powdenest(e, force=False)),
            lambda e: sympy.simplify(sympy.logcombine(e, force=False)),
            lambda e: sympy.cancel(sympy.expand(e)),
            lambda e: sympy.trigsimp(e),
        ):
            try:
                cand = fn(piece_diff)
                if cand == 0:
                    piece_zero = True
                    break
            except Exception:
                continue

        if not piece_zero and (
            (lo != -sympy.oo and hi == sympy.oo) or (lo == -sympy.oo and hi != sympy.oo)
        ) and piece_diff.has(sympy.Pow):
            # Bijective quadratic reparameterization on half-infinite intervals for nested radicals
            # e.g. x = 1 + u^2 turns sqrt(x + 2*sqrt(x - 1)) into sqrt((u + 1)^2) = u + 1
            quad_sub = (lo + t_pos**2) if (lo != -sympy.oo and hi == sympy.oo) else (hi - t_pos**2)
            quad_diff = _factor_radicands(diff.subs(var, quad_sub))
            for fn in (
                lambda e: sympy.simplify(e),
                lambda e: sympy.simplify(sympy.powdenest(e, force=False)),
            ):
                try:
                    if fn(quad_diff) == 0:
                        piece_zero = True
                        break
                except Exception:
                    continue

        if not piece_zero:
            return None

    # Verify closed/split boundary points contained in domain_set
    for bpt in boundary_pts:
        try:
            if domain_set.contains(bpt) not in (True, sympy.S.true):
                continue
            va = _eval_expr_numeric(expr_a.subs(var, bpt))
            vb = _eval_expr_numeric(expr_b.subs(var, bpt))
            if va is None or vb is None:
                continue
            if abs(va - vb) > 1e-7 * max(1.0, abs(va), abs(vb)):
                return False
        except Exception:
            return None

    return True


def _generate_domain_sample_points(
    var: sympy.Symbol,
    domain_set: sympy.Set,
    constraints: Optional[Sequence[str]] = None,
    domain_conditions: Optional[Sequence[Tuple[str, sympy.Expr]]] = None,
    target_count: int = 5,
) -> List[Dict[sympy.Symbol, float]]:
    """Generate real sample points guaranteed to lie inside `domain_set`."""
    candidates: List[float] = list(SAMPLE_CANDIDATES_REAL)

    intervals = _extract_intervals_from_set(domain_set)
    if intervals:
        for iv in intervals[:4]:
            a_val = -math.inf if iv.start == -sympy.oo else float(iv.start.evalf())
            b_val = math.inf if iv.end == sympy.oo else float(iv.end.evalf())
            if math.isfinite(a_val) and not math.isfinite(b_val):
                candidates.extend([a_val + 0.37, a_val + 1.29, a_val + 2.71, a_val + 4.13])
            elif not math.isfinite(a_val) and math.isfinite(b_val):
                candidates.extend([b_val - 0.37, b_val - 1.29, b_val - 2.71, b_val - 4.13])
            elif math.isfinite(a_val) and math.isfinite(b_val) and b_val > a_val:
                span = b_val - a_val
                candidates.extend([a_val + span * r for r in (0.17, 0.37, 0.61, 0.83)])

    points: List[Dict[sympy.Symbol, float]] = []
    seen: List[float] = []
    for val in candidates:
        if len(points) >= target_count:
            break
        if any(abs(val - prev) < 1e-6 for prev in seen):
            continue
        in_domain = False
        try:
            contained = domain_set.contains(sympy.Float(val))
            if contained in (True, sympy.S.true):
                in_domain = True
            elif contained in (False, sympy.S.false):
                continue
            elif domain_conditions is not None:
                # Unevaluated Contains (e.g. Complement(Reals, ImageSet(...))): verify every condition numerically
                in_domain = all(
                    _is_condition_const_satisfied(k, e.subs(var, val)) is True
                    for k, e in domain_conditions
                )
        except Exception:
            continue
        if not in_domain:
            continue
        ok = True
        for c in constraints or ():
            if _eval_constraint_at_point(c, {var.name: val}) is False:
                ok = False
                break
        if ok:
            seen.append(val)
            points.append({var: val})

    return points


# ---------------------------------------------------------------------------
# Core symbolic + numerical equivalence engine
# ---------------------------------------------------------------------------


def check_expressions_equivalent(
    expr_a: sympy.Expr,
    expr_b: sympy.Expr,
    constraints: Optional[Sequence[str]] = None,
    tolerance: float = DEFAULT_SYMBOLIC_CROSS_CHECK_TOL,
    *,
    domain_var: Optional[sympy.Symbol] = None,
    domain_set: Optional[sympy.Set] = None,
    domain_conditions: Optional[Sequence[Tuple[str, sympy.Expr]]] = None,
) -> Tuple[Optional[bool], Dict[str, Any]]:
    """Compare two SymPy expressions via simplify(a-b)==0 AND numerical cross-check.

    Returns (verdict_bool_or_none, checks_detail):
      - True: symbolically proven equivalent AND numerical cross-check agrees.
      - False: proven non-equivalent (symbolic non-zero or numerical counterexample).
      - None: uncertain (symbolic could not conclude and no counterexample found).
    """
    expr_a_norm = _factor_radicands(expr_a)
    expr_b_norm = _factor_radicands(expr_b)
    diff = expr_a_norm - expr_b_norm
    symbolic_equal: Optional[bool] = None
    symbolic_method = "direct"
    simplified_diff: sympy.Expr = diff

    if diff == 0:
        symbolic_equal = True
        symbolic_method = "direct_zero"
    else:
        for method_name, fn in (
            ("simplify", sympy.simplify),
            ("radsimp", sympy.radsimp),
            ("trigsimp", sympy.trigsimp),
            ("cancel", sympy.cancel),
            ("expand", sympy.expand),
        ):
            try:
                cand = fn(diff)
                if cand == 0:
                    symbolic_equal = True
                    symbolic_method = method_name
                    simplified_diff = cand
                    break
                if method_name == "simplify":
                    simplified_diff = cand
            except Exception:
                continue

        if symbolic_equal is None and diff.has(sympy.Max, sympy.Min):
            try:
                rewritten_mm = _rewrite_binary_max_min_to_abs(diff)
                if rewritten_mm != diff and sympy.simplify(rewritten_mm) == 0:
                    symbolic_equal = True
                    symbolic_method = "binary_max_min_abs_identity"
                    simplified_diff = sympy.Integer(0)
            except Exception:
                pass

        if symbolic_equal is None and domain_var is not None and domain_set is not None:
            dom_eq = _check_equivalence_on_real_domain(
                expr_a_norm, expr_b_norm, domain_var, domain_set
            )
            if dom_eq is True:
                symbolic_equal = True
                symbolic_method = "piecewise_real_domain"
                simplified_diff = sympy.Integer(0)
            elif dom_eq is False:
                symbolic_equal = False
                symbolic_method = "piecewise_real_domain_counterexample"

        if symbolic_equal is None:
            # Check if simplified_diff is a proven non-zero constant
            if simplified_diff.is_number:
                num_val = _eval_expr_numeric(simplified_diff)
                if num_val is not None:
                    if abs(num_val) <= tolerance:
                        # Numerically indistinguishable from 0 for constant; try nsimplify/rewrite
                        try:
                            rewritten = sympy.simplify(simplified_diff.rewrite(sympy.exp))
                            if rewritten == 0:
                                symbolic_equal = True
                                symbolic_method = "rewrite_exp_simplify"
                        except Exception:
                            pass
                    else:
                        symbolic_equal = False
                        symbolic_method = "nonzero_constant"

    # Numerical cross-check
    free_syms = sorted(list(expr_a.free_symbols | expr_b.free_symbols), key=lambda s: s.name)
    numeric_detail: Dict[str, Any] = {
        "checked_points": 0,
        "passed_points": 0,
        "max_abs_error": None,
        "counterexample": None,
        "passed": None,
    }

    numeric_equal: Optional[bool] = None
    if not free_syms:
        va = _eval_expr_numeric(expr_a)
        vb = _eval_expr_numeric(expr_b)
        if va is not None and vb is not None:
            err = abs(va - vb)
            scale = max(1.0, abs(va), abs(vb))
            ok = err <= tolerance * scale
            numeric_equal = ok
            numeric_detail["checked_points"] = 1
            numeric_detail["passed_points"] = 1 if ok else 0
            numeric_detail["max_abs_error"] = err
            numeric_detail["passed"] = ok
            if not ok:
                numeric_detail["counterexample"] = {
                    "expr_a": str(va),
                    "expr_b": str(vb),
                    "abs_error": err,
                }
    else:
        if domain_var is not None and domain_set is not None and free_syms == [domain_var]:
            sample_pts = _generate_domain_sample_points(
                domain_var,
                domain_set,
                constraints=constraints,
                domain_conditions=domain_conditions,
                target_count=5,
            )
        else:
            sample_pts = _generate_sample_points(free_syms, constraints=constraints, target_count=12)

        # For floor/ceiling expressions, include integer discontinuity points (e.g. floor(x)+floor(-x) at x=0)
        if expr_a.has(sympy.floor, sympy.ceiling) or expr_b.has(sympy.floor, sympy.ceiling):
            int_pts: List[Dict[sympy.Symbol, float]] = []
            for iv in SAMPLE_INTEGERS_REAL[:4]:
                ipt = {s: iv for s in free_syms}
                env_str = {s.name: v for s, v in ipt.items()}
                if any(_eval_constraint_at_point(c, env_str) is False for c in (constraints or ())):
                    continue
                int_pts.append(ipt)
            sample_pts = int_pts + sample_pts

        max_err = 0.0
        checked = 0
        passed_pts = 0
        counterexample = None

        for pt in sample_pts:
            if not _is_point_in_real_conditions(pt, domain_conditions):
                continue
            va = _eval_expr_numeric(expr_a, pt)
            vb = _eval_expr_numeric(expr_b, pt)
            if va is None or vb is None:
                continue
            # Ignore points where expressions yield unexpected complex values if real domain assumed
            if (abs(va.imag) > 1e-7 or abs(vb.imag) > 1e-7) and not (
                expr_a.has(sympy.I) or expr_b.has(sympy.I)
            ):
                continue
            checked += 1
            err = abs(va - vb)
            scale = max(1.0, abs(va), abs(vb))
            if err > max_err:
                max_err = err
            if err <= tolerance * scale:
                passed_pts += 1
            else:
                counterexample = {
                    "point": {s.name: v for s, v in pt.items()},
                    "expr_a": va.real if abs(va.imag) < 1e-9 else str(va),
                    "expr_b": vb.real if abs(vb.imag) < 1e-9 else str(vb),
                    "abs_error": err,
                }
                break
            if checked >= 5 and not (expr_a.has(sympy.floor, sympy.ceiling) or expr_b.has(sympy.floor, sympy.ceiling)):
                break

        numeric_detail["checked_points"] = checked
        numeric_detail["passed_points"] = passed_pts
        numeric_detail["max_abs_error"] = max_err if checked > 0 else None
        numeric_detail["counterexample"] = counterexample
        if counterexample is not None:
            numeric_equal = False
            numeric_detail["passed"] = False
        elif checked >= 3:
            numeric_equal = True
            numeric_detail["passed"] = True
        else:
            numeric_equal = None
            numeric_detail["passed"] = None

    checks_detail: Dict[str, Any] = {
        "symbolic_equal": symbolic_equal,
        "symbolic_method": symbolic_method,
        "simplified_diff": str(simplified_diff),
        "numeric_cross_check": numeric_detail,
    }

    # Combine symbolic + numeric verdicts honestly
    if symbolic_equal is True:
        if numeric_equal is False:
            # Domain/branch conflict between symbolic and numeric
            checks_detail["conflict_note"] = "Symbolic simplify returned 0 but numerical point disagreed"
            return None, checks_detail
        return True, checks_detail

    if symbolic_equal is False or numeric_equal is False:
        return False, checks_detail

    return None, checks_detail


# ---------------------------------------------------------------------------
# Solution set parsing & comparison (equation_solve)
# ---------------------------------------------------------------------------


def _parse_solution_set(
    raw_expected: str,
    var_name: str,
    symbols: Optional[Sequence[str]] = None,
    constraints: Optional[Sequence[str]] = None,
) -> Tuple[str, Any]:
    """Parse expected equation solution set.

    Supports:
    - EmptySet / emptyset / 无解 / {} / [] -> ("finite", [])
    - FiniteSet(a, b) / [a, b] / {a, b} / a, b / x = a, x = b -> ("finite", [expr_a, expr_b])
    - Single value: 3 / x = 3 -> ("finite", [expr_3])
    """
    validated = validate_raw_input_security(
        raw_expected,
        allow_brackets=True,
        allow_equals=True,
    )
    cleaned = validated.strip()

    if cleaned.lower() in ("emptyset", "empty", "no solution", "none", "{}", "[]") or cleaned == "无解":
        return "finite", []

    # FiniteSet(a, b, ...)
    m_fs = re.match(r"^FiniteSet\s*\((.*)\)$", cleaned)
    if m_fs:
        inner = m_fs.group(1).strip()
        if not inner:
            return "finite", []
        parts = _split_top_level_commas(inner)
    elif (cleaned.startswith("[") and cleaned.endswith("]")) or (
        cleaned.startswith("{") and cleaned.endswith("}")
    ):
        inner = cleaned[1:-1].strip()
        if not inner:
            return "finite", []
        parts = _split_top_level_commas(inner)
    else:
        # Handle "x = -1, x = 2" or "-1, 2" or "x = 3" or "3"
        parts = _split_top_level_commas(cleaned)

    parsed_elems: List[sympy.Expr] = []
    for part in parts:
        item = part.strip()
        if not item:
            continue
        # Strip leading "x = " or "x == "
        m_assign = re.match(rf"^{re.escape(var_name)}\s*==?\s*(.+)$", item)
        if m_assign:
            item = m_assign.group(1).strip()
        expr = safe_parse_expr(item, symbols=symbols, constraints=constraints)
        parsed_elems.append(expr)

    return "finite", parsed_elems


def _split_top_level_commas(text: str) -> List[str]:
    parts: List[str] = []
    depth = 0
    buf: List[str] = []
    for ch in text:
        if ch in "([{":
            depth += 1
            buf.append(ch)
        elif ch in ")]}":
            depth = max(0, depth - 1)
            buf.append(ch)
        elif ch == "," and depth == 0:
            parts.append("".join(buf))
            buf = []
        else:
            buf.append(ch)
    if buf:
        parts.append("".join(buf))
    return parts


def _dedup_expr_list(exprs: Sequence[sympy.Expr]) -> List[sympy.Expr]:
    unique: List[sympy.Expr] = []
    for e in exprs:
        found = False
        for u in unique:
            eq, _ = check_expressions_equivalent(e, u)
            if eq is True:
                found = True
                break
        if not found:
            unique.append(e)
    return unique


def _compare_finite_solution_lists(
    computed: Sequence[sympy.Expr],
    expected: Sequence[sympy.Expr],
) -> Tuple[Optional[bool], Dict[str, Any]]:
    comp_uniq = _dedup_expr_list(computed)
    exp_uniq = _dedup_expr_list(expected)

    if len(comp_uniq) != len(exp_uniq):
        return False, {
            "computed_count": len(comp_uniq),
            "expected_count": len(exp_uniq),
            "set_equal": False,
        }

    used = [False] * len(comp_uniq)
    uncertain_match = False
    for e in exp_uniq:
        matched = False
        for i, c in enumerate(comp_uniq):
            if used[i]:
                continue
            eq, _ = check_expressions_equivalent(e, c)
            if eq is True:
                used[i] = True
                matched = True
                break
            if eq is None:
                uncertain_match = True
        if not matched:
            if uncertain_match:
                return None, {"set_equal": None, "reason": "ambiguous_root_comparison"}
            return False, {"set_equal": False}

    return True, {"set_equal": True, "matched_count": len(exp_uniq)}


# ---------------------------------------------------------------------------
# Task-specific verification implementations (executed inside worker)
# ---------------------------------------------------------------------------


def _verify_expr_equivalence(spec: Dict[str, Any]) -> Dict[str, Any]:
    symbols = spec.get("symbols") or []
    constraints = list(spec.get("constraints") or [])
    if spec.get("domain"):
        constraints.append(str(spec["domain"]))

    domain_enabled = is_domain_check_enabled(spec)
    expr_a = safe_parse_expr(spec["expr"], symbols=symbols, constraints=constraints)
    expr_b = safe_parse_expr(spec["expected_answer_sympy"], symbols=symbols, constraints=constraints)

    domain_info: Optional[Dict[str, Any]] = None
    if domain_enabled:
        raw_a = safe_parse_expr(
            spec["expr"], symbols=symbols, constraints=constraints, evaluate=False
        )
        raw_b = safe_parse_expr(
            spec["expected_answer_sympy"], symbols=symbols, constraints=constraints, evaluate=False
        )
        domain_info = analyze_real_domains(raw_a, raw_b, constraints=constraints, symbols=symbols)

    eq, detail = check_expressions_equivalent(
        expr_a,
        expr_b,
        constraints=constraints,
        domain_var=domain_info["var"] if domain_info else None,
        domain_set=domain_info["common_domain"] if domain_info else None,
        domain_conditions=domain_info.get("common_conditions") if domain_info else None,
    )
    detail["expr_parsed"] = str(expr_a)
    detail["expected_parsed"] = str(expr_b)
    detail["domain_check_enabled"] = domain_enabled
    detail["domain_check_version"] = DOMAIN_CHECK_VERSION

    domain_warning = None
    if domain_info is not None:
        detail["domain_analysis"] = domain_info["detail"]
        rel = domain_info["relation"]
        if eq is False or rel == "narrowed":
            status = "failed"
            if rel == "narrowed":
                detail["domain_note"] = "化简收缩了原式定义域，丢失了原式有定义的实数点"
        elif rel == "uncertain":
            status = "uncertain"
        elif eq is True:
            status = "passed"
            if rel == "expanded":
                domain_warning = domain_info["domain_warning"]
        else:
            status = "uncertain"
    else:
        if eq is True:
            status = "passed"
        elif eq is False:
            status = "failed"
        else:
            status = "uncertain"

    return {
        "level": spec.get("level") or "A",
        "status": status,
        "domain_warning": domain_warning,
        "checks_detail": detail,
        "error_code": None if status != "uncertain" else "EQUIVALENCE_UNCERTAIN",
    }


def _verify_derivative(spec: Dict[str, Any]) -> Dict[str, Any]:
    symbols = list(spec.get("symbols") or ["x"])
    constraints = list(spec.get("constraints") or [])
    if spec.get("domain"):
        constraints.append(str(spec["domain"]))
    params = spec.get("params") or {}

    diff_var_name = _validate_symbol_name(symbols[0] if symbols else "x")
    order = int(params.get("order", 1)) if isinstance(params, dict) and "order" in params else 1
    if order < 1 or order > 5:
        raise UnsafeExpressionError(f"Derivative order {order} out of safe range [1, 5]")

    f_expr = safe_parse_expr(spec["expr"], symbols=symbols, constraints=constraints)
    expected_expr = safe_parse_expr(
        spec["expected_answer_sympy"], symbols=symbols, constraints=constraints
    )

    sym_map = _infer_symbol_assumptions(symbols, constraints=constraints)
    diff_sym = sym_map.get(diff_var_name, sympy.Symbol(diff_var_name, real=True))
    # Match exact Symbol instance inside f_expr if present
    for s in f_expr.free_symbols:
        if s.name == diff_var_name:
            diff_sym = s
            break

    computed_deriv = sympy.diff(f_expr, diff_sym, order)

    eval_point = _extract_point_binding(diff_var_name, constraints=constraints, params=params)
    if eval_point is not None:
        computed_target = sympy.simplify(computed_deriv.subs(diff_sym, eval_point))
    else:
        computed_target = computed_deriv

    eq, detail = check_expressions_equivalent(computed_target, expected_expr, constraints=constraints)
    detail["diff_var"] = diff_var_name
    detail["order"] = order
    detail["eval_point"] = str(eval_point) if eval_point is not None else None
    detail["computed_derivative"] = str(computed_deriv)
    detail["computed_target"] = str(computed_target)
    detail["expected_parsed"] = str(expected_expr)

    if eq is True:
        status = "passed"
    elif eq is False:
        status = "failed"
    else:
        status = "uncertain"

    return {
        "level": spec.get("level") or "A",
        "status": status,
        "checks_detail": detail,
        "error_code": None if status != "uncertain" else "DERIVATIVE_UNCERTAIN",
    }


def _verify_equation_solve(spec: Dict[str, Any]) -> Dict[str, Any]:
    symbols = list(spec.get("symbols") or ["x"])
    constraints = list(spec.get("constraints") or [])
    if spec.get("domain"):
        constraints.append(str(spec["domain"]))

    var_name = _validate_symbol_name(symbols[0] if symbols else "x")
    raw_eq = validate_raw_input_security(
        spec["expr"], allow_brackets=False, allow_equals=True
    )

    if "==" in raw_eq:
        parts = raw_eq.split("==")
        if len(parts) != 2:
            raise ParseExpressionError("Equation must contain at most one '=='")
        lhs = safe_parse_expr(parts[0], symbols=symbols, constraints=constraints)
        rhs = safe_parse_expr(parts[1], symbols=symbols, constraints=constraints)
        eq_expr = lhs - rhs
    elif "=" in raw_eq:
        parts = raw_eq.split("=")
        if len(parts) != 2:
            raise ParseExpressionError("Equation must contain at most one '='")
        lhs = safe_parse_expr(parts[0], symbols=symbols, constraints=constraints)
        rhs = safe_parse_expr(parts[1], symbols=symbols, constraints=constraints)
        eq_expr = lhs - rhs
    else:
        eq_expr = safe_parse_expr(raw_eq, symbols=symbols, constraints=constraints)

    solve_sym = sympy.Symbol(var_name, real=True)
    for s in eq_expr.free_symbols:
        if s.name == var_name:
            solve_sym = s
            break

    # Independent solve over Reals
    sol_set = sympy.solveset(eq_expr, solve_sym, domain=sympy.S.Reals)
    computed_roots: Optional[List[sympy.Expr]] = None

    if sol_set is sympy.S.EmptySet:
        computed_roots = []
    elif isinstance(sol_set, sympy.FiniteSet):
        computed_roots = list(sol_set)
    elif isinstance(sol_set, sympy.Union) and all(
        isinstance(arg, sympy.FiniteSet) for arg in sol_set.args
    ):
        computed_roots = [r for arg in sol_set.args for r in arg]
    else:
        # Fallback to sympy.solve keeping real roots only
        try:
            raw_roots = sympy.solve(eq_expr, solve_sym)
            real_roots: List[sympy.Expr] = []
            for r in raw_roots:
                num = _eval_expr_numeric(r)
                if num is not None and abs(num.imag) < 1e-9:
                    real_roots.append(r)
                elif r.is_real is True:
                    real_roots.append(r)
            computed_roots = real_roots
        except Exception:
            computed_roots = None

    if computed_roots is None:
        return {
            "level": spec.get("level") or "A",
            "status": "uncertain",
            "checks_detail": {
                "equation_expr": str(eq_expr),
                "solveset_raw": str(sol_set),
                "reason": "Unable to reduce equation solution set to finite real set",
            },
            "error_code": "SOLVE_UNCERTAIN",
        }

    # Filter computed roots by constraints (e.g., x > 0, x != 1)
    filtered_computed: List[sympy.Expr] = []
    for r in computed_roots:
        num = _eval_expr_numeric(r)
        if num is None or abs(num.imag) > 1e-9:
            continue
        env = {var_name: num.real}
        keep = True
        for c in constraints:
            c_res = _eval_constraint_at_point(c, env)
            if c_res is False:
                keep = False
                break
        if keep:
            filtered_computed.append(r)

    kind, expected_roots = _parse_solution_set(
        spec["expected_answer_sympy"], var_name, symbols=symbols, constraints=constraints
    )
    assert kind == "finite"

    # Substitution check for every expected root
    sub_checks: List[Dict[str, Any]] = []
    all_subs_ok = True
    for r in expected_roots:
        res_expr = sympy.simplify(eq_expr.subs(solve_sym, r))
        res_num = _eval_expr_numeric(res_expr)
        zero_ok = (res_expr == 0) or (res_num is not None and abs(res_num) <= 1e-9)
        domain_ok = True
        r_num = _eval_expr_numeric(r)
        if r_num is not None and abs(r_num.imag) < 1e-9:
            for c in constraints:
                if _eval_constraint_at_point(c, {var_name: r_num.real}) is False:
                    domain_ok = False
        sub_ok = zero_ok and domain_ok
        if not sub_ok:
            all_subs_ok = False
        sub_checks.append(
            {
                "root": str(r),
                "residual": str(res_expr),
                "satisfies_equation": zero_ok,
                "satisfies_constraints": domain_ok,
            }
        )

    set_eq, cmp_detail = _compare_finite_solution_lists(filtered_computed, expected_roots)
    checks_detail = {
        "equation_expr": str(eq_expr),
        "solve_var": var_name,
        "computed_solutions": [str(r) for r in filtered_computed],
        "expected_solutions": [str(r) for r in expected_roots],
        "comparison": cmp_detail,
        "substitution_checks": sub_checks,
        "all_substitutions_valid": all_subs_ok,
    }

    if set_eq is True and all_subs_ok:
        status = "passed"
    elif set_eq is False or not all_subs_ok:
        status = "failed"
    else:
        status = "uncertain"

    return {
        "level": spec.get("level") or "A",
        "status": status,
        "checks_detail": checks_detail,
        "error_code": None if status != "uncertain" else "SOLVE_UNCERTAIN",
    }


def _verify_sequence_sum(spec: Dict[str, Any]) -> Dict[str, Any]:
    symbols = list(spec.get("symbols") or ["n"])
    constraints = list(spec.get("constraints") or [])
    params = spec.get("params") or {}

    idx_name = "n" if "n" in symbols else _validate_symbol_name(symbols[0] if symbols else "n")
    if idx_name not in symbols:
        symbols.append(idx_name)

    term_expr = safe_parse_expr(
        spec["expr"],
        symbols=symbols,
        constraints=constraints,
        integer_symbols=[idx_name],
    )
    expected_sum_expr = safe_parse_expr(
        spec["expected_answer_sympy"],
        symbols=symbols,
        constraints=constraints,
        integer_symbols=[idx_name],
    )

    n_sym = sympy.Symbol(idx_name, integer=True, positive=True)
    for s in term_expr.free_symbols | expected_sum_expr.free_symbols:
        if s.name == idx_name:
            n_sym = s
            break

    # Check if fixed upper bound n == N was provided (constant sum target)
    fixed_n_expr = _extract_point_binding(idx_name, constraints=constraints, params=params)
    fixed_n: Optional[int] = None
    if fixed_n_expr is not None and fixed_n_expr.is_integer:
        fixed_n = int(fixed_n_expr)

    # 1. Explicit boundary checks for n = 1, 2, 3
    boundary_checks: Dict[str, Any] = {}
    partial_sum = sympy.Integer(0)
    boundaries_all_passed = True

    for k in (1, 2, 3):
        a_k = sympy.simplify(term_expr.subs(n_sym, k))
        partial_sum = sympy.simplify(partial_sum + a_k)
        if fixed_n is None:
            exp_k = sympy.simplify(expected_sum_expr.subs(n_sym, k))
            eq_k, _ = check_expressions_equivalent(partial_sum, exp_k, constraints=constraints)
            boundary_checks[f"n={k}"] = {
                "a_k": str(a_k),
                "direct_partial_sum": str(partial_sum),
                "expected_S_k": str(exp_k),
                "passed": eq_k is True,
            }
            if eq_k is not True:
                boundaries_all_passed = False
        else:
            boundary_checks[f"n={k}"] = {
                "a_k": str(a_k),
                "direct_partial_sum": str(partial_sum),
                "passed": True,
            }

    if fixed_n is not None:
        if fixed_n < 1 or fixed_n > 10_000:
            raise UnsafeExpressionError(f"Sequence upper bound n={fixed_n} out of safe range")
        k_dummy = sympy.Symbol("_k_seq", integer=True, positive=True)
        computed_val = sympy.summation(term_expr.subs(n_sym, k_dummy), (k_dummy, 1, fixed_n))
        if computed_val.has(sympy.Sum) and fixed_n <= 500:
            computed_val = sum(term_expr.subs(n_sym, i) for i in range(1, fixed_n + 1))
        eq_fixed, eq_detail = check_expressions_equivalent(
            computed_val, expected_sum_expr, constraints=constraints
        )
        status = "passed" if eq_fixed is True else ("failed" if eq_fixed is False else "uncertain")
        return {
            "level": spec.get("level") or "A",
            "status": status,
            "checks_detail": {
                "index_var": idx_name,
                "fixed_n": fixed_n,
                "term_parsed": str(term_expr),
                "computed_sum": str(computed_val),
                "expected_sum": str(expected_sum_expr),
                "boundary_checks_1_2_3": boundary_checks,
                "equivalence": eq_detail,
            },
            "error_code": None if status != "uncertain" else "SEQUENCE_SUM_UNCERTAIN",
        }

    # 2. General closed-form S_n verification
    # 2a. Independent symbolic summation
    k_dummy = sympy.Symbol("_k_seq", integer=True, positive=True)
    computed_sum = sympy.summation(term_expr.subs(n_sym, k_dummy), (k_dummy, 1, n_sym))
    symbolic_sum_equal: Optional[bool] = None
    if not computed_sum.has(sympy.Sum) and not computed_sum.has(sympy.Piecewise):
        symbolic_sum_equal, _ = check_expressions_equivalent(
            computed_sum, expected_sum_expr, constraints=constraints
        )
    elif isinstance(computed_sum, sympy.Piecewise):
        # Test each piecewise branch (e.g., geometric ratio q != 1)
        for branch_expr, _cond in computed_sum.args:
            b_eq, _ = check_expressions_equivalent(
                branch_expr, expected_sum_expr, constraints=constraints
            )
            if b_eq is True:
                symbolic_sum_equal = True
                break

    # 2b. Induction recurrence check: S(n) - S(n-1) == a(n)
    recurrence_diff = expected_sum_expr - expected_sum_expr.subs(n_sym, n_sym - 1)
    recurrence_equal, recurrence_detail = check_expressions_equivalent(
        recurrence_diff, term_expr, constraints=constraints
    )

    # 2c. Extended numeric cross-check at n = 4, 5, 10
    extra_checks: Dict[str, Any] = {}
    extra_all_ok = True
    running = partial_sum
    for k in range(4, 11):
        running = running + term_expr.subs(n_sym, k)
        if k in (4, 5, 10):
            exp_k = expected_sum_expr.subs(n_sym, k)
            eq_k, _ = check_expressions_equivalent(running, exp_k, constraints=constraints)
            extra_checks[f"n={k}"] = {"passed": eq_k is True}
            if eq_k is False:
                extra_all_ok = False

    checks_detail = {
        "index_var": idx_name,
        "term_parsed": str(term_expr),
        "expected_sum_parsed": str(expected_sum_expr),
        "computed_symbolic_sum": str(computed_sum),
        "boundary_checks_1_2_3": boundary_checks,
        "boundaries_1_2_3_passed": boundaries_all_passed,
        "symbolic_summation_equal": symbolic_sum_equal,
        "recurrence_check_equal": recurrence_equal,
        "recurrence_detail": recurrence_detail,
        "extended_checks": extra_checks,
    }

    if not boundaries_all_passed or not extra_all_ok or recurrence_equal is False or symbolic_sum_equal is False:
        status = "failed"
    elif boundaries_all_passed and (symbolic_sum_equal is True or recurrence_equal is True):
        status = "passed"
    else:
        status = "uncertain"

    return {
        "level": spec.get("level") or "A",
        "status": status,
        "checks_detail": checks_detail,
        "error_code": None if status != "uncertain" else "SEQUENCE_SUM_UNCERTAIN",
    }


def _verify_numeric_tolerance(spec: Dict[str, Any]) -> Dict[str, Any]:
    symbols = list(spec.get("symbols") or [])
    constraints = list(spec.get("constraints") or [])
    if spec.get("domain"):
        constraints.append(str(spec["domain"]))
    params = spec.get("params") or {}

    tol_raw = spec.get("tolerance", DEFAULT_NUMERIC_TOLERANCE)
    try:
        tolerance = float(tol_raw)
    except (TypeError, ValueError) as exc:
        raise ParseExpressionError(f"Invalid tolerance value: {tol_raw!r}") from exc
    if not math.isfinite(tolerance) or tolerance < 0:
        raise ParseExpressionError(f"Tolerance must be a non-negative finite number: {tolerance}")

    # Determine numeric candidate & expected values
    if (
        isinstance(spec.get("numeric_candidate"), (int, float))
        and isinstance(spec.get("numeric_expected"), (int, float))
    ):
        cand_val = float(spec["numeric_candidate"])
        exp_val = float(spec["numeric_expected"])
    else:
        cand_expr = safe_parse_expr(spec["expr"], symbols=symbols, constraints=constraints)
        exp_expr = safe_parse_expr(
            spec["expected_answer_sympy"], symbols=symbols, constraints=constraints
        )
        subs_map: Dict[sympy.Symbol, float] = {}
        if isinstance(params, dict):
            for s in cand_expr.free_symbols | exp_expr.free_symbols:
                if s.name in params:
                    subs_map[s] = float(params[s.name])
        cand_c = _eval_expr_numeric(cand_expr, subs_map)
        exp_c = _eval_expr_numeric(exp_expr, subs_map)
        if cand_c is None or exp_c is None or abs(cand_c.imag) > 1e-9 or abs(exp_c.imag) > 1e-9:
            return {
                "level": "B",
                "status": "uncertain",
                "checks_detail": {
                    "reason": "Unable to evaluate candidate or expected expression to finite real number",
                    "tolerance": tolerance,
                },
                "error_code": "NUMERIC_EVAL_FAILED",
            }
        cand_val = cand_c.real
        exp_val = exp_c.real

    if not (math.isfinite(cand_val) and math.isfinite(exp_val)):
        return {
            "level": "B",
            "status": "failed",
            "checks_detail": {"reason": "Non-finite numeric value"},
            "error_code": "NON_FINITE_NUMERIC",
        }

    abs_err = abs(cand_val - exp_val)
    within_tol = abs_err <= tolerance

    constraint_results: List[Dict[str, Any]] = []
    constraints_ok = True
    if isinstance(params, dict) and params and constraints:
        num_env = {k: float(v) for k, v in params.items() if isinstance(v, (int, float))}
        for c in constraints:
            c_res = _eval_constraint_at_point(c, num_env, tol=tolerance)
            if c_res is not None:
                constraint_results.append({"constraint": c, "passed": c_res})
                if not c_res:
                    constraints_ok = False

    passed = within_tol and constraints_ok
    return {
        "level": "B",
        "status": "passed" if passed else "failed",
        "checks_detail": {
            "candidate_value": cand_val,
            "expected_value": exp_val,
            "abs_error": abs_err,
            "tolerance": tolerance,
            "within_tolerance": within_tol,
            "constraints_checked": constraint_results,
            "constraints_passed": constraints_ok,
        },
        "error_code": None,
    }


def _verify_worker_impl(spec: Dict[str, Any]) -> Dict[str, Any]:
    task_type = str(spec.get("task_type") or "").strip()
    if not task_type:
        raise SympyServiceError("INVALID_REQUEST", "Missing required field: task_type", 400)

    if task_type == "expr_equivalence":
        return _verify_expr_equivalence(spec)
    if task_type in ("derivative", "derivative_at_point"):
        return _verify_derivative(spec)
    if task_type == "equation_solve":
        return _verify_equation_solve(spec)
    if task_type == "sequence_sum":
        return _verify_sequence_sum(spec)
    if task_type == "numeric_tolerance":
        return _verify_numeric_tolerance(spec)

    return {
        "level": spec.get("level") or "C",
        "status": "uncertain",
        "checks_detail": {
            "unsupported_task_type": task_type,
            "supported_task_types": list(SUPPORTED_TASK_TYPES),
        },
        "error_code": "UNSUPPORTED_TASK_TYPE",
    }


def _grade_worker_impl(payload: Dict[str, Any]) -> Dict[str, Any]:
    student_raw = payload.get("student_answer")
    if student_raw is None:
        student_raw = payload.get("user_answer")

    expected_raw = payload.get("expected_answer_sympy")
    if expected_raw is None:
        expected_raw = payload.get("expected_answer")

    spec_obj = payload.get("verification_spec") if isinstance(payload.get("verification_spec"), dict) else {}
    symbols = list(payload.get("symbols") or spec_obj.get("symbols") or [])
    constraints = list(payload.get("constraints") or spec_obj.get("constraints") or [])
    if payload.get("domain"):
        constraints.append(str(payload["domain"]))
    elif spec_obj.get("domain"):
        constraints.append(str(spec_obj["domain"]))
    task_type = str(payload.get("task_type") or spec_obj.get("task_type") or "expr_equivalence").strip()
    tolerance = float(payload.get("tolerance", DEFAULT_SYMBOLIC_CROSS_CHECK_TOL))
    domain_enabled = is_domain_check_enabled(payload)

    if expected_raw is None or not isinstance(expected_raw, str) or not expected_raw.strip():
        return {
            "verdict": "uncertain",
            "grade_source": "self_checked_fallback",
            "is_certain": False,
            "checks_detail": {"reason": "Missing expected_answer_sympy"},
            "error_code": "MISSING_EXPECTED_ANSWER",
            "http_status": 400,
        }

    if student_raw is None or not isinstance(student_raw, str) or not student_raw.strip():
        return {
            "verdict": "uncertain",
            "grade_source": "self_checked_fallback",
            "is_certain": False,
            "checks_detail": {"reason": "Empty student answer; cannot grade definitively"},
            "error_code": "EMPTY_ANSWER",
            "http_status": 200,
        }

    # Security checks on both inputs (raise UnsafeExpressionError / ExpressionTooLongError)
    is_set_mode = task_type == "equation_solve" or (
        expected_raw.strip().startswith(("[", "{", "FiniteSet"))
    )

    validate_raw_input_security(
        student_raw, allow_brackets=is_set_mode, allow_equals=is_set_mode
    )
    validate_raw_input_security(
        expected_raw, allow_brackets=is_set_mode, allow_equals=is_set_mode
    )

    if is_set_mode:
        var_name = _validate_symbol_name(symbols[0] if symbols else "x")
        try:
            _, exp_roots = _parse_solution_set(expected_raw, var_name, symbols=symbols, constraints=constraints)
        except ParseExpressionError as exc:
            return {
                "verdict": "uncertain",
                "grade_source": "self_checked_fallback",
                "is_certain": False,
                "checks_detail": {"parse_error": exc.message},
                "error_code": "EXPECTED_PARSE_ERROR",
                "http_status": 200,
            }
        try:
            _, stu_roots = _parse_solution_set(student_raw, var_name, symbols=symbols, constraints=constraints)
        except ParseExpressionError as exc:
            return {
                "verdict": "uncertain",
                "grade_source": "self_checked_fallback",
                "is_certain": False,
                "checks_detail": {"parse_error": exc.message, "student_raw": student_raw},
                "error_code": "PARSE_ERROR",
                "http_status": 200,
            }
        eq, detail = _compare_finite_solution_lists(stu_roots, exp_roots)
        detail["student_solutions"] = [str(r) for r in stu_roots]
        detail["expected_solutions"] = [str(r) for r in exp_roots]
        if eq is True:
            return {
                "verdict": "correct",
                "grade_source": "sympy_a",
                "is_certain": True,
                "checks_detail": detail,
                "error_code": None,
                "http_status": 200,
            }
        if eq is False:
            return {
                "verdict": "incorrect",
                "grade_source": "sympy_a",
                "is_certain": True,
                "checks_detail": detail,
                "error_code": None,
                "http_status": 200,
            }
        return {
            "verdict": "uncertain",
            "grade_source": "self_checked_fallback",
            "is_certain": False,
            "checks_detail": detail,
            "error_code": "EQUIVALENCE_UNCERTAIN",
            "http_status": 200,
        }

    # Standard expression equivalence grading (with bare-log dual-base disambiguation when domain check enabled)
    def _grade_single_base(log_base: Optional[int] = None) -> Dict[str, Any]:
        try:
            expected_expr = safe_parse_expr(
                expected_raw, symbols=symbols, constraints=constraints, log_base=log_base
            )
            expected_raw_expr = (
                safe_parse_expr(
                    expected_raw,
                    symbols=symbols,
                    constraints=constraints,
                    evaluate=False,
                    log_base=log_base,
                )
                if domain_enabled
                else None
            )
        except ParseExpressionError as exc:
            return {
                "verdict": "uncertain",
                "grade_source": "self_checked_fallback",
                "is_certain": False,
                "domain_warning": None,
                "domain_note": None,
                "checks_detail": {"parse_error": exc.message},
                "error_code": "EXPECTED_PARSE_ERROR",
                "http_status": 200,
            }

        try:
            student_expr = safe_parse_expr(
                student_raw, symbols=symbols, constraints=constraints, log_base=log_base
            )
            student_raw_expr = (
                safe_parse_expr(
                    student_raw,
                    symbols=symbols,
                    constraints=constraints,
                    evaluate=False,
                    log_base=log_base,
                )
                if domain_enabled
                else None
            )
        except ParseExpressionError as exc:
            # CRITICAL RULE: parse failure MUST return uncertain, NEVER incorrect
            return {
                "verdict": "uncertain",
                "grade_source": "self_checked_fallback",
                "is_certain": False,
                "domain_warning": None,
                "domain_note": None,
                "checks_detail": {"parse_error": exc.message, "student_raw": student_raw},
                "error_code": "PARSE_ERROR",
                "http_status": 200,
            }

        domain_info: Optional[Dict[str, Any]] = None
        if domain_enabled and student_raw_expr is not None and expected_raw_expr is not None:
            domain_info = analyze_real_domains(
                student_raw_expr,
                expected_raw_expr,
                constraints=constraints,
                symbols=symbols,
            )

        # Fast path: if simplification strictly narrows the real domain (drops valid points from student's domain),
        # verdict is deterministically 'incorrect' under §5.1 without running expensive redundant symbolic passes.
        if domain_info is not None and domain_info["relation"] == "narrowed":
            note = "化简收缩了原式定义域，丢失了原式有定义的实数点"
            detail_narrowed: Dict[str, Any] = {
                "student_parsed": str(student_expr),
                "expected_parsed": str(expected_expr),
                "domain_check_enabled": domain_enabled,
                "domain_check_version": DOMAIN_CHECK_VERSION,
                "domain_analysis": domain_info["detail"],
                "domain_note": note,
            }
            return {
                "verdict": "incorrect",
                "grade_source": "sympy_a",
                "is_certain": True,
                "domain_warning": None,
                "domain_note": note,
                "checks_detail": detail_narrowed,
                "error_code": None,
                "http_status": 200,
            }

        eq, detail = check_expressions_equivalent(
            student_expr,
            expected_expr,
            constraints=constraints,
            tolerance=tolerance,
            domain_var=domain_info["var"] if domain_info else None,
            domain_set=domain_info["common_domain"] if domain_info else None,
            domain_conditions=domain_info.get("common_conditions") if domain_info else None,
        )
        detail["student_parsed"] = str(student_expr)
        detail["expected_parsed"] = str(expected_expr)
        detail["domain_check_enabled"] = domain_enabled
        detail["domain_check_version"] = DOMAIN_CHECK_VERSION

        # Phase 2B four-state domain-aware grading (§5.1)
        if domain_info is not None:
            detail["domain_analysis"] = domain_info["detail"]
            rel = domain_info["relation"]

            # 1. Mathematically unequal on common real domain
            if eq is False:
                # Before returning incorrect, check if conditional equivalence holds identically
                # on a standard unconstrained parameter regime (sign/order/bound/integrality)
                param_ambig, param_detail = _is_parametric_regime_ambiguous(
                    student_expr,
                    expected_expr,
                    student_raw_expr,
                    expected_raw_expr,
                    constraints=constraints,
                    domain_conditions=domain_info.get("common_conditions"),
                    tolerance=tolerance,
                )
                if param_ambig:
                    detail["parametric_regime_analysis"] = param_detail
                    return {
                        "verdict": "uncertain",
                        "grade_source": "self_checked_fallback",
                        "is_certain": False,
                        "domain_warning": None,
                        "domain_note": "表达式含未约束参数，其等价性依赖参数符号、大小关系或整数性条件，保守降级为 uncertain",
                        "checks_detail": detail,
                        "error_code": "PARAMETRIC_CONDITION_UNCERTAIN",
                        "http_status": 200,
                    }

                return {
                    "verdict": "incorrect",
                    "grade_source": "sympy_a",
                    "is_certain": True,
                    "domain_warning": None,
                    "domain_note": None,
                    "checks_detail": detail,
                    "error_code": None,
                    "http_status": 200,
                }

            # 2. Simplification narrows real domain (drops valid points from student domain) -> incorrect
            if rel == "narrowed":
                note = "化简收缩了原式定义域，丢失了原式有定义的实数点"
                detail["domain_note"] = note
                return {
                    "verdict": "incorrect",
                    "grade_source": "sympy_a",
                    "is_certain": True,
                    "domain_warning": None,
                    "domain_note": note,
                    "checks_detail": detail,
                    "error_code": None,
                    "http_status": 200,
                }

            # 3. Uncertain domain inference (e.g. parametric denominator, 0^0, x^(1/3)) -> uncertain (never misjudge)
            if rel == "uncertain":
                return {
                    "verdict": "uncertain",
                    "grade_source": "self_checked_fallback",
                    "is_certain": False,
                    "domain_warning": None,
                    "domain_note": "定义域推断存在不确定性（如含参或约定未定），不判错",
                    "checks_detail": detail,
                    "error_code": "DOMAIN_UNCERTAIN",
                    "http_status": 200,
                }

            # 4. Equivalent on student's real domain
            if eq is True:
                if rel == "expanded":
                    warning = domain_info["domain_warning"]
                    msg = warning["message"] if isinstance(warning, dict) else "化简后定义域扩大，请注意原式定义域限制"
                    return {
                        "verdict": "correct",
                        "grade_source": "sympy_a",
                        "is_certain": True,
                        "domain_warning": warning,
                        "domain_note": msg,
                        "checks_detail": detail,
                        "error_code": None,
                        "http_status": 200,
                    }
                return {
                    "verdict": "correct",
                    "grade_source": "sympy_a",
                    "is_certain": True,
                    "domain_warning": None,
                    "domain_note": None,
                    "checks_detail": detail,
                    "error_code": None,
                    "http_status": 200,
                }

            return {
                "verdict": "uncertain",
                "grade_source": "self_checked_fallback",
                "is_certain": False,
                "domain_warning": None,
                "domain_note": None,
                "checks_detail": detail,
                "error_code": "EQUIVALENCE_UNCERTAIN",
                "http_status": 200,
            }

        # Legacy 2A fallback mode (when domain check switch is disabled)
        if eq is True:
            return {
                "verdict": "correct",
                "grade_source": "sympy_a",
                "is_certain": True,
                "domain_warning": None,
                "domain_note": None,
                "checks_detail": detail,
                "error_code": None,
                "http_status": 200,
            }
        if eq is False:
            return {
                "verdict": "incorrect",
                "grade_source": "sympy_a",
                "is_certain": True,
                "domain_warning": None,
                "domain_note": None,
                "checks_detail": detail,
                "error_code": None,
                "http_status": 200,
            }
        return {
            "verdict": "uncertain",
            "grade_source": "self_checked_fallback",
            "is_certain": False,
            "domain_warning": None,
            "domain_note": None,
            "checks_detail": detail,
            "error_code": "EQUIVALENCE_UNCERTAIN",
            "http_status": 200,
        }

    if domain_enabled and (
        _has_bare_single_arg_log(student_raw) or _has_bare_single_arg_log(expected_raw)
    ):
        res_e = _grade_single_base(log_base=None)
        res_10 = _grade_single_base(log_base=10)
        same_verdict = res_e["verdict"] == res_10["verdict"]
        same_warn = bool(res_e.get("domain_warning")) == bool(res_10.get("domain_warning"))
        if same_verdict and same_warn and res_e["verdict"] in ("correct", "incorrect"):
            res_e.setdefault("checks_detail", {})["bare_log_dual_base"] = {
                "base_e_verdict": res_e["verdict"],
                "base_10_verdict": res_10["verdict"],
                "agreed": True,
            }
            return res_e
        return {
            "verdict": "uncertain",
            "grade_source": "self_checked_fallback",
            "is_certain": False,
            "domain_warning": None,
            "domain_note": "裸 log 记号底数约定未定（自然对数 ln 与常用对数 lg 口径结论不一致），保守降级为 uncertain",
            "checks_detail": {
                "bare_log_dual_base": {
                    "base_e_verdict": res_e["verdict"],
                    "base_10_verdict": res_10["verdict"],
                    "agreed": False,
                },
                "base_e_detail": res_e.get("checks_detail"),
                "base_10_detail": res_10.get("checks_detail"),
            },
            "error_code": "LOG_BASE_AMBIGUOUS",
            "http_status": 200,
        }

    return _grade_single_base(log_base=None)


# ---------------------------------------------------------------------------
# Subprocess timeout sandbox
# ---------------------------------------------------------------------------


def _mp_worker_entry(
    conn: Any,
    fn_name: str,
    payload: Dict[str, Any],
) -> None:
    """Isolated worker entrypoint with recursion limit and soft resource guard."""
    try:
        sys.setrecursionlimit(500)
        try:
            # 512 MiB virtual memory cap on Linux when supported
            limit_bytes = 512 * 1024 * 1024
            soft, hard = resource.getrlimit(resource.RLIMIT_AS)
            if hard == resource.RLIM_INFINITY or hard >= limit_bytes:
                resource.setrlimit(resource.RLIMIT_AS, (limit_bytes, hard))
        except Exception:
            pass

        if fn_name == "verify":
            res = _verify_worker_impl(payload)
        elif fn_name == "grade":
            res = _grade_worker_impl(payload)
        else:
            raise ValueError(f"Unknown worker action: {fn_name}")
        conn.send(("ok", res))
    except SympyServiceError as exc:
        conn.send(
            (
                "service_error",
                {
                    "cls": type(exc).__name__,
                    "error_code": exc.error_code,
                    "message": exc.message,
                    "http_status": exc.http_status,
                },
            )
        )
    except MemoryError:
        conn.send(
            (
                "service_error",
                {
                    "cls": "SympyServiceError",
                    "error_code": "MEMORY_LIMIT",
                    "message": "Symbolic computation exceeded memory limit",
                    "http_status": 408,
                },
            )
        )
    except Exception as exc:
        conn.send(
            (
                "unexpected_error",
                {
                    "message": str(exc),
                    "traceback": traceback.format_exc(limit=5),
                },
            )
        )
    finally:
        try:
            conn.close()
        except Exception:
            pass


_MP_CTX: Optional[multiprocessing.context.BaseContext] = None


def _get_mp_context() -> multiprocessing.context.BaseContext:
    """Obtain a safe multiprocessing context (forkserver preferred on POSIX)."""
    global _MP_CTX
    if _MP_CTX is not None:
        return _MP_CTX
    try:
        # Ensure module directory is on sys.path so forkserver can import sympy_service
        module_dir = os.path.dirname(os.path.abspath(__file__))
        if module_dir not in sys.path:
            sys.path.insert(0, module_dir)
        ctx = multiprocessing.get_context("forkserver")
        ctx.set_forkserver_preload(["sympy"])
        _MP_CTX = ctx
        return ctx
    except Exception:
        _MP_CTX = multiprocessing.get_context("spawn")
        return _MP_CTX


def _get_worker_target() -> Callable[..., Any]:
    """Return an importable module-level worker function for forkserver/spawn."""
    module_dir = os.path.dirname(os.path.abspath(__file__))
    if module_dir not in sys.path:
        sys.path.insert(0, module_dir)
    if __name__ == "__main__":
        mod = importlib.import_module("sympy_service")
        return mod._mp_worker_entry
    return _mp_worker_entry


def _run_in_sandbox(
    action: str,
    payload: Dict[str, Any],
    timeout_seconds: float = DEFAULT_TIMEOUT_SECONDS,
) -> Dict[str, Any]:
    """Run verification or grading inside a timeout-protected isolated worker process."""
    ctx = _get_mp_context()
    parent_conn, child_conn = ctx.Pipe(duplex=False)
    target_fn = _get_worker_target()
    proc = ctx.Process(target=target_fn, args=(child_conn, action, payload))
    proc.start()
    child_conn.close()

    try:
        if parent_conn.poll(max(0.001, float(timeout_seconds))):
            try:
                tag, data = parent_conn.recv()
            except EOFError as exc:
                raise SympyServiceError(
                    "WORKER_CRASHED",
                    "Symbolic computation worker exited unexpectedly",
                    500,
                ) from exc
        else:
            proc.terminate()
            proc.join(timeout=0.3)
            if proc.is_alive():
                proc.kill()
                proc.join(timeout=0.3)
            raise ComputationTimeoutError(timeout_seconds)
    finally:
        parent_conn.close()
        proc.join(timeout=0.5)
        if proc.is_alive():
            proc.kill()
            proc.join(timeout=0.2)

    if tag == "ok":
        return data
    if tag == "service_error":
        cls_name = data["cls"]
        if cls_name == "UnsafeExpressionError":
            raise UnsafeExpressionError(data["message"], data["error_code"])
        if cls_name == "ExpressionTooLongError":
            err = ExpressionTooLongError(MAX_EXPR_LENGTH + 1, MAX_EXPR_LENGTH)
            err.message = data["message"]
            raise err
        if cls_name == "ParseExpressionError":
            raise ParseExpressionError(data["message"], data["error_code"])
        raise SympyServiceError(data["error_code"], data["message"], data["http_status"])

    raise SympyServiceError(
        "INTERNAL_COMPUTATION_ERROR",
        data.get("message", "Unexpected symbolic engine error"),
        500,
    )


# ---------------------------------------------------------------------------
# Public API functions (usable both directly in Python and via HTTP)
# ---------------------------------------------------------------------------


def get_health_info(host: str = DEFAULT_HOST, port: int = DEFAULT_PORT) -> Dict[str, Any]:
    return {
        "status": "ok",
        "service": SERVICE_NAME,
        "sympy_version": SYMPY_VERSION,
        "engine_version": ENGINE_VERSION,
        "domain_check_enabled": is_domain_check_enabled(),
        "domain_check_version": DOMAIN_CHECK_VERSION,
        "host": host,
        "port": port,
        "timeout_seconds": DEFAULT_TIMEOUT_SECONDS,
        "max_expr_length": MAX_EXPR_LENGTH,
        "supported_task_types": list(SUPPORTED_TASK_TYPES),
    }


def verify_spec(
    request_data: Dict[str, Any],
    *,
    timeout_seconds: float = DEFAULT_TIMEOUT_SECONDS,
) -> Tuple[int, Dict[str, Any]]:
    """Verify a VerificationSpec. Returns (http_status, response_body)."""
    start = time.perf_counter()
    if not isinstance(request_data, dict):
        return 400, {
            "level": "C",
            "status": "failed",
            "engine_version": ENGINE_VERSION,
            "checks_detail": {"reason": "Request body must be a JSON object"},
            "latency_ms": round((time.perf_counter() - start) * 1000.0, 2),
            "error_code": "INVALID_REQUEST",
        }

    spec = (
        request_data["verification_spec"]
        if isinstance(request_data.get("verification_spec"), dict)
        else request_data
    )
    level = str(spec.get("level") or ("B" if spec.get("task_type") == "numeric_tolerance" else "A"))

    # Fast pre-validation in parent process before spawning subprocess
    task_type = str(spec.get("task_type") or "").strip()
    if not task_type:
        return 400, {
            "level": level,
            "status": "failed",
            "engine_version": ENGINE_VERSION,
            "checks_detail": {"reason": "Missing required field: task_type"},
            "latency_ms": round((time.perf_counter() - start) * 1000.0, 2),
            "error_code": "INVALID_REQUEST",
        }

    # Check required fields & fast security/length rejection before subprocess fork
    try:
        if task_type != "numeric_tolerance" or (
            spec.get("numeric_candidate") is None or spec.get("numeric_expected") is None
        ):
            if "expr" not in spec or "expected_answer_sympy" not in spec:
                return 400, {
                    "level": level,
                    "status": "failed",
                    "engine_version": ENGINE_VERSION,
                    "checks_detail": {
                        "reason": "Missing required fields: expr and/or expected_answer_sympy"
                    },
                    "latency_ms": round((time.perf_counter() - start) * 1000.0, 2),
                    "error_code": "INVALID_REQUEST",
                }
            allow_eq = task_type == "equation_solve"
            validate_raw_input_security(
                spec["expr"], allow_brackets=False, allow_equals=allow_eq
            )
            validate_raw_input_security(
                spec["expected_answer_sympy"],
                allow_brackets=allow_eq,
                allow_equals=allow_eq,
            )
        for s in spec.get("symbols") or ():
            _validate_symbol_name(s)
    except UnsafeExpressionError as exc:
        return exc.http_status, {
            "level": level,
            "status": "failed",
            "engine_version": ENGINE_VERSION,
            "checks_detail": {"rejected_reason": exc.message},
            "latency_ms": round((time.perf_counter() - start) * 1000.0, 2),
            "error_code": exc.error_code,
        }
    except ExpressionTooLongError as exc:
        return exc.http_status, {
            "level": level,
            "status": "failed",
            "engine_version": ENGINE_VERSION,
            "checks_detail": {"rejected_reason": exc.message, "max_expr_length": MAX_EXPR_LENGTH},
            "latency_ms": round((time.perf_counter() - start) * 1000.0, 2),
            "error_code": exc.error_code,
        }
    except ParseExpressionError as exc:
        return 200, {
            "level": level,
            "status": "uncertain",
            "engine_version": ENGINE_VERSION,
            "checks_detail": {"parse_error": exc.message},
            "latency_ms": round((time.perf_counter() - start) * 1000.0, 2),
            "error_code": exc.error_code,
        }

    try:
        result = _run_in_sandbox("verify", spec, timeout_seconds=timeout_seconds)
        latency_ms = round((time.perf_counter() - start) * 1000.0, 2)
        resp_body: Dict[str, Any] = {
            "level": result.get("level", level),
            "status": result["status"],
            "engine_version": ENGINE_VERSION,
            "checks_detail": result.get("checks_detail", {}),
            "latency_ms": latency_ms,
            "error_code": result.get("error_code"),
        }
        if result.get("domain_warning") is not None:
            resp_body["domain_warning"] = result["domain_warning"]
        return 200, resp_body
    except ComputationTimeoutError as exc:
        return exc.http_status, {
            "level": level,
            "status": "timeout",
            "engine_version": ENGINE_VERSION,
            "checks_detail": {"timeout_seconds": timeout_seconds, "reason": exc.message},
            "latency_ms": round((time.perf_counter() - start) * 1000.0, 2),
            "error_code": exc.error_code,
        }
    except UnsafeExpressionError as exc:
        return exc.http_status, {
            "level": level,
            "status": "failed",
            "engine_version": ENGINE_VERSION,
            "checks_detail": {"rejected_reason": exc.message},
            "latency_ms": round((time.perf_counter() - start) * 1000.0, 2),
            "error_code": exc.error_code,
        }
    except ExpressionTooLongError as exc:
        return exc.http_status, {
            "level": level,
            "status": "failed",
            "engine_version": ENGINE_VERSION,
            "checks_detail": {"rejected_reason": exc.message, "max_expr_length": MAX_EXPR_LENGTH},
            "latency_ms": round((time.perf_counter() - start) * 1000.0, 2),
            "error_code": exc.error_code,
        }
    except ParseExpressionError as exc:
        return 200, {
            "level": level,
            "status": "uncertain",
            "engine_version": ENGINE_VERSION,
            "checks_detail": {"parse_error": exc.message},
            "latency_ms": round((time.perf_counter() - start) * 1000.0, 2),
            "error_code": exc.error_code,
        }
    except SympyServiceError as exc:
        return exc.http_status, {
            "level": level,
            "status": "uncertain" if exc.http_status == 500 else "failed",
            "engine_version": ENGINE_VERSION,
            "checks_detail": {"reason": exc.message},
            "latency_ms": round((time.perf_counter() - start) * 1000.0, 2),
            "error_code": exc.error_code,
        }


def grade_answer(
    request_data: Dict[str, Any],
    *,
    timeout_seconds: float = DEFAULT_TIMEOUT_SECONDS,
) -> Tuple[int, Dict[str, Any]]:
    """Grade student_answer vs expected_answer_sympy. Returns (http_status, response_body).

    CRITICAL GUARANTEE: Parse failures, timeouts, and uncertain simplifications
    MUST return verdict='uncertain' and NEVER 'incorrect'.
    """
    start = time.perf_counter()
    if not isinstance(request_data, dict):
        return 400, {
            "verdict": "uncertain",
            "grade_source": "self_checked_fallback",
            "is_certain": False,
            "engine_version": ENGINE_VERSION,
            "checks_detail": {"reason": "Request body must be a JSON object"},
            "latency_ms": round((time.perf_counter() - start) * 1000.0, 2),
            "error_code": "INVALID_REQUEST",
        }

    student_raw = request_data.get("student_answer")
    if student_raw is None:
        student_raw = request_data.get("user_answer")
    expected_raw = request_data.get("expected_answer_sympy")
    if expected_raw is None:
        expected_raw = request_data.get("expected_answer")

    if expected_raw is None or not isinstance(expected_raw, str) or not expected_raw.strip():
        return 400, {
            "verdict": "uncertain",
            "grade_source": "self_checked_fallback",
            "is_certain": False,
            "engine_version": ENGINE_VERSION,
            "checks_detail": {"reason": "Missing required field: expected_answer_sympy"},
            "latency_ms": round((time.perf_counter() - start) * 1000.0, 2),
            "error_code": "MISSING_EXPECTED_ANSWER",
        }

    if student_raw is None or not isinstance(student_raw, str) or not student_raw.strip():
        return 200, {
            "verdict": "uncertain",
            "grade_source": "self_checked_fallback",
            "is_certain": False,
            "engine_version": ENGINE_VERSION,
            "checks_detail": {"reason": "Empty student answer"},
            "latency_ms": round((time.perf_counter() - start) * 1000.0, 2),
            "error_code": "EMPTY_ANSWER",
        }

    # Fast security & length pre-check
    task_type = str(request_data.get("task_type") or "expr_equivalence").strip()
    is_set_mode = task_type == "equation_solve" or expected_raw.strip().startswith(
        ("[", "{", "FiniteSet")
    )
    try:
        validate_raw_input_security(
            student_raw, allow_brackets=is_set_mode, allow_equals=is_set_mode
        )
        validate_raw_input_security(
            expected_raw, allow_brackets=is_set_mode, allow_equals=is_set_mode
        )
        for s in request_data.get("symbols") or ():
            _validate_symbol_name(s)
    except UnsafeExpressionError as exc:
        return exc.http_status, {
            "verdict": "uncertain",
            "grade_source": "self_checked_fallback",
            "is_certain": False,
            "engine_version": ENGINE_VERSION,
            "checks_detail": {"rejected_reason": exc.message},
            "latency_ms": round((time.perf_counter() - start) * 1000.0, 2),
            "error_code": exc.error_code,
        }
    except ExpressionTooLongError as exc:
        return exc.http_status, {
            "verdict": "uncertain",
            "grade_source": "self_checked_fallback",
            "is_certain": False,
            "engine_version": ENGINE_VERSION,
            "checks_detail": {"rejected_reason": exc.message, "max_expr_length": MAX_EXPR_LENGTH},
            "latency_ms": round((time.perf_counter() - start) * 1000.0, 2),
            "error_code": exc.error_code,
        }
    except ParseExpressionError as exc:
        return 200, {
            "verdict": "uncertain",
            "grade_source": "self_checked_fallback",
            "is_certain": False,
            "engine_version": ENGINE_VERSION,
            "checks_detail": {"parse_error": exc.message},
            "latency_ms": round((time.perf_counter() - start) * 1000.0, 2),
            "error_code": exc.error_code,
        }

    try:
        result = _run_in_sandbox("grade", request_data, timeout_seconds=timeout_seconds)
        latency_ms = round((time.perf_counter() - start) * 1000.0, 2)
        http_status = int(result.pop("http_status", 200))
        return http_status, {
            "verdict": result["verdict"],
            "grade_source": result["grade_source"],
            "is_certain": result["is_certain"],
            "domain_warning": result.get("domain_warning"),
            "domain_note": result.get("domain_note"),
            "engine_version": ENGINE_VERSION,
            "checks_detail": result.get("checks_detail", {}),
            "latency_ms": latency_ms,
            "error_code": result.get("error_code"),
        }
    except ComputationTimeoutError as exc:
        return exc.http_status, {
            "verdict": "uncertain",
            "grade_source": "self_checked_fallback",
            "is_certain": False,
            "engine_version": ENGINE_VERSION,
            "checks_detail": {"timeout_seconds": timeout_seconds, "reason": exc.message},
            "latency_ms": round((time.perf_counter() - start) * 1000.0, 2),
            "error_code": exc.error_code,
        }
    except UnsafeExpressionError as exc:
        return exc.http_status, {
            "verdict": "uncertain",
            "grade_source": "self_checked_fallback",
            "is_certain": False,
            "engine_version": ENGINE_VERSION,
            "checks_detail": {"rejected_reason": exc.message},
            "latency_ms": round((time.perf_counter() - start) * 1000.0, 2),
            "error_code": exc.error_code,
        }
    except ExpressionTooLongError as exc:
        return exc.http_status, {
            "verdict": "uncertain",
            "grade_source": "self_checked_fallback",
            "is_certain": False,
            "engine_version": ENGINE_VERSION,
            "checks_detail": {"rejected_reason": exc.message},
            "latency_ms": round((time.perf_counter() - start) * 1000.0, 2),
            "error_code": exc.error_code,
        }
    except SympyServiceError as exc:
        return exc.http_status, {
            "verdict": "uncertain",
            "grade_source": "self_checked_fallback",
            "is_certain": False,
            "engine_version": ENGINE_VERSION,
            "checks_detail": {"reason": exc.message},
            "latency_ms": round((time.perf_counter() - start) * 1000.0, 2),
            "error_code": exc.error_code,
        }


# ---------------------------------------------------------------------------
# Standard library HTTP Server (strictly 127.0.0.1)
# ---------------------------------------------------------------------------


class SympyHTTPServer(HTTPServer):
    allow_reuse_address = True

    def __init__(
        self,
        port: int = DEFAULT_PORT,
        timeout_seconds: float = DEFAULT_TIMEOUT_SECONDS,
        handler_cls: type[BaseHTTPRequestHandler] | None = None,
    ):
        # Strictly bind to loopback 127.0.0.1 only
        self.bind_host = DEFAULT_HOST
        self.bind_port = int(port)
        self.request_timeout_seconds = float(timeout_seconds)
        super().__init__(
            (self.bind_host, self.bind_port),
            handler_cls or SympyRequestHandler,
        )


class SympyRequestHandler(BaseHTTPRequestHandler):
    server_version = f"CosmoSympyHTTP/{SYMPY_VERSION}"

    def log_message(self, format: str, *args: Any) -> None:
        if os.environ.get("COSMO_SYMPY_QUIET", "").lower() in ("1", "true", "yes"):
            return
        sys.stderr.write(f"[sympy_service] {self.address_string()} - {format % args}\n")

    def _send_cors_headers_if_loopback(self) -> None:
        origin = (self.headers.get("Origin") or "").strip()
        if re.match(r"^https?://(127\.0\.0\.1|localhost)(:\d+)?$", origin):
            self.send_header("Access-Control-Allow-Origin", origin)
            self.send_header("Vary", "Origin")
            self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
            self.send_header("Access-Control-Allow-Headers", "Content-Type, Idempotency-Key")

    def do_OPTIONS(self) -> None:
        self.send_response(HTTPStatus.NO_CONTENT)
        self._send_cors_headers_if_loopback()
        self.send_header("Content-Length", "0")
        self.end_headers()

    def _send_json(self, status_code: int, payload: Dict[str, Any]) -> None:
        body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        self.send_response(status_code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("X-Content-Type-Options", "nosniff")
        self._send_cors_headers_if_loopback()
        self.end_headers()
        self.wfile.write(body)

    def _read_json_body(self) -> Tuple[Optional[Dict[str, Any]], Optional[Tuple[int, Dict[str, Any]]]]:
        content_len_raw = self.headers.get("Content-Length")
        if content_len_raw is None:
            return None, (
                HTTPStatus.BAD_REQUEST,
                {
                    "error_code": "MISSING_CONTENT_LENGTH",
                    "message": "Missing Content-Length header",
                    "engine_version": ENGINE_VERSION,
                },
            )
        try:
            content_len = int(content_len_raw)
        except ValueError:
            return None, (
                HTTPStatus.BAD_REQUEST,
                {
                    "error_code": "INVALID_CONTENT_LENGTH",
                    "message": "Invalid Content-Length header",
                    "engine_version": ENGINE_VERSION,
                },
            )
        if content_len < 0 or content_len > MAX_REQUEST_BODY_BYTES:
            return None, (
                HTTPStatus.REQUEST_ENTITY_TOO_LARGE,
                {
                    "error_code": "PAYLOAD_TOO_LARGE",
                    "message": f"Request body exceeds {MAX_REQUEST_BODY_BYTES} bytes",
                    "engine_version": ENGINE_VERSION,
                },
            )

        raw_bytes = self.rfile.read(content_len)
        try:
            parsed = json.loads(raw_bytes.decode("utf-8"))
        except Exception as exc:
            return None, (
                HTTPStatus.BAD_REQUEST,
                {
                    "error_code": "INVALID_JSON",
                    "message": f"Invalid JSON body: {exc}",
                    "engine_version": ENGINE_VERSION,
                },
            )
        if not isinstance(parsed, dict):
            return None, (
                HTTPStatus.BAD_REQUEST,
                {
                    "error_code": "INVALID_JSON",
                    "message": "JSON body must be an object",
                    "engine_version": ENGINE_VERSION,
                },
            )
        return parsed, None

    def do_GET(self) -> None:
        path = urlparse(self.path).path.rstrip("/") or "/"
        if path == "/health":
            host = getattr(self.server, "bind_host", DEFAULT_HOST)
            port = getattr(self.server, "server_port", DEFAULT_PORT)
            self._send_json(HTTPStatus.OK, get_health_info(host=host, port=port))
            return

        self._send_json(
            HTTPStatus.NOT_FOUND,
            {
                "error_code": "NOT_FOUND",
                "message": f"Unknown endpoint: GET {path}",
                "engine_version": ENGINE_VERSION,
            },
        )

    def do_POST(self) -> None:
        path = urlparse(self.path).path.rstrip("/") or "/"
        if path not in ("/verify", "/grade"):
            self._send_json(
                HTTPStatus.NOT_FOUND,
                {
                    "error_code": "NOT_FOUND",
                    "message": f"Unknown endpoint: POST {path}",
                    "engine_version": ENGINE_VERSION,
                },
            )
            return

        body, err_resp = self._read_json_body()
        if err_resp is not None or body is None:
            status_code, payload = err_resp  # type: ignore[misc]
            self._send_json(status_code, payload)
            return

        timeout_sec = getattr(
            self.server, "request_timeout_seconds", DEFAULT_TIMEOUT_SECONDS
        )
        if path == "/verify":
            status_code, payload = verify_spec(body, timeout_seconds=timeout_sec)
            self._send_json(status_code, payload)
            return

        status_code, payload = grade_answer(body, timeout_seconds=timeout_sec)
        self._send_json(status_code, payload)


def create_server(
    port: Optional[int] = None,
    timeout_seconds: float = DEFAULT_TIMEOUT_SECONDS,
) -> SympyHTTPServer:
    resolved_port = (
        int(port)
        if port is not None
        else int(os.environ.get("COSMO_SYMPY_PORT", str(DEFAULT_PORT)))
    )
    return SympyHTTPServer(port=resolved_port, timeout_seconds=timeout_seconds)


def main() -> None:
    port = int(os.environ.get("COSMO_SYMPY_PORT", str(DEFAULT_PORT)))
    server = create_server(port=port, timeout_seconds=DEFAULT_TIMEOUT_SECONDS)
    actual_port = server.server_port
    sys.stderr.write(
        f"[sympy_service] Listening on http://{DEFAULT_HOST}:{actual_port} "
        f"(engine={ENGINE_VERSION}, timeout={DEFAULT_TIMEOUT_SECONDS}s)\n"
    )
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        sys.stderr.write("\n[sympy_service] Shutting down...\n")
    finally:
        server.server_close()


if __name__ == "__main__":
    main()
