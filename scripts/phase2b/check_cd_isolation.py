#!/usr/bin/env python3
"""Phase 2B W0: C/D test set isolation, deduplication & REG overlap checker.

Reads:
  - scripts/phase2b/domain_cases.json (C set)
  - scripts/phase2b/uncertain_cases.json (D set)
  - scripts/closure/sympy_acceptance.py (REG 110 pairs, via import)

Checks (a)-(d) for C x D, C internal, and D internal:
  (a) Exact match of normalized (student_answer, expected_answer) pairs
  (b) Swapped match of normalized (student_answer, expected_answer) pairs
  (c) Constant-skeleton match (numeric literals replaced by <NUM>)
  (d) Swapped constant-skeleton match

Also reports exact matches against REG 110 (informational, with the §2.3
mandated contrast exception C-DOM-015 / REG-030 `ln(exp(x))` vs `x` listed
separately).

Exit code: 0 on PASS, 1 on FAIL.
"""
from __future__ import annotations

import argparse
import importlib.util
import json
import os
import re
import sys
from collections import Counter
from typing import Any, Dict, List, Tuple

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
DEFAULT_C_PATH = os.path.join(ROOT, "scripts", "phase2b", "domain_cases.json")
DEFAULT_D_PATH = os.path.join(ROOT, "scripts", "phase2b", "uncertain_cases.json")
REG_SCRIPT_PATH = os.path.join(ROOT, "scripts", "closure", "sympy_acceptance.py")

REQUIRED_CASE_FIELDS = {
    "id",
    "category",
    "student_answer",
    "expected_answer",
    "expected_result",
    "reason",
    "source",
}
VALID_RESULTS = ("correct", "correct+warning", "incorrect", "uncertain")

# §2.3 mandated contrast exception allowed to match REG-030
ALLOWED_REG_EXCEPTIONS = {
    ("C-DOM-015", "REG-030", "ln(exp(x))", "x"),
}


def strip_outer_parens(s: str) -> str:
    """Iteratively remove matching redundant outermost parentheses."""
    while len(s) >= 2 and s[0] == "(" and s[-1] == ")":
        depth = 0
        encloses_all = True
        for i, ch in enumerate(s):
            if ch == "(":
                depth += 1
            elif ch == ")":
                depth -= 1
                if depth == 0 and i < len(s) - 1:
                    encloses_all = False
                    break
        if encloses_all and depth == 0:
            s = s[1:-1]
        else:
            break
    return s


def normalize_expr(expr: str) -> str:
    """Normalize expression: remove spaces, unify ^/**, lowercase multi-letter
    function/constant names, strip redundant outer parentheses."""
    s = re.sub(r"\s+", "", expr)
    s = s.replace("**", "^")
    # Lowercase multi-letter identifiers (function names like Abs/Max/Min/Sqrt)
    s = re.sub(r"[A-Za-z]{2,}", lambda m: m.group(0).lower(), s)
    s = strip_outer_parens(s)
    return s


def skeleton_expr(norm_expr: str) -> str:
    """Replace numeric literals with <NUM> placeholder to detect constant-only near-duplicates."""
    return re.sub(r"(?<![A-Za-z_])[0-9]+(?:\.[0-9]+)?", "<NUM>", norm_expr)


def load_json_set(path: str) -> Dict[str, Any]:
    with open(path, "r", encoding="utf-8") as f:
        return json.load(f)


def load_reg_pairs() -> List[Dict[str, str]]:
    """Dynamically import REG 110 pairs from scripts/closure/sympy_acceptance.py."""
    spec = importlib.util.spec_from_file_location("sympy_acceptance", REG_SCRIPT_PATH)
    if spec is None or spec.loader is None:
        raise RuntimeError(f"Cannot load REG script: {REG_SCRIPT_PATH}")
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)

    reg: List[Dict[str, str]] = []
    idx = 1
    for student, expected in mod.equivalent_pairs():
        reg.append(
            {
                "id": f"REG-{idx:03d}",
                "kind": "equivalent",
                "student_answer": student,
                "expected_answer": expected,
            }
        )
        idx += 1
    for student, expected in mod.nonequivalent_pairs():
        reg.append(
            {
                "id": f"REG-{idx:03d}",
                "kind": "nonequivalent",
                "student_answer": student,
                "expected_answer": expected,
            }
        )
        idx += 1
    for student in mod.UNPARSEABLE:
        reg.append(
            {
                "id": f"REG-{idx:03d}",
                "kind": "unparseable",
                "student_answer": student,
                "expected_answer": "2*x + 1",
            }
        )
        idx += 1
    return reg


def enrich_cases(cases: List[Dict[str, Any]]) -> List[Dict[str, Any]]:
    enriched = []
    for c in cases:
        ns = normalize_expr(c["student_answer"])
        ne = normalize_expr(c["expected_answer"])
        enriched.append(
            {
                **c,
                "_norm_s": ns,
                "_norm_e": ne,
                "_skel_s": skeleton_expr(ns),
                "_skel_e": skeleton_expr(ne),
            }
        )
    return enriched


def compare_pair(a: Dict[str, Any], b: Dict[str, Any]) -> List[str]:
    """Return list of matched check codes among ['a', 'b', 'c', 'd']."""
    hits = []
    if a["_norm_s"] == b["_norm_s"] and a["_norm_e"] == b["_norm_e"]:
        hits.append("a")
    if a["_norm_s"] == b["_norm_e"] and a["_norm_e"] == b["_norm_s"]:
        hits.append("b")
    if a["_skel_s"] == b["_skel_s"] and a["_skel_e"] == b["_skel_e"]:
        hits.append("c")
    if a["_skel_s"] == b["_skel_e"] and a["_skel_e"] == b["_skel_s"]:
        hits.append("d")
    return hits


def check_cross(
    set_a: List[Dict[str, Any]], set_b: List[Dict[str, Any]]
) -> Dict[str, List[Tuple[Dict[str, Any], Dict[str, Any]]]]:
    res: Dict[str, List[Tuple[Dict[str, Any], Dict[str, Any]]]] = {
        "a": [],
        "b": [],
        "c": [],
        "d": [],
    }
    for ca in set_a:
        for cb in set_b:
            for code in compare_pair(ca, cb):
                res[code].append((ca, cb))
    return res


def check_internal(
    cases: List[Dict[str, Any]],
) -> Dict[str, List[Tuple[Dict[str, Any], Dict[str, Any]]]]:
    res: Dict[str, List[Tuple[Dict[str, Any], Dict[str, Any]]]] = {
        "a": [],
        "b": [],
        "c": [],
        "d": [],
    }
    n = len(cases)
    for i in range(n):
        for j in range(i + 1, n):
            for code in compare_pair(cases[i], cases[j]):
                res[code].append((cases[i], cases[j]))
    return res


def validate_cases(label: str, data: Dict[str, Any]) -> List[str]:
    errors: List[str] = []
    cases = data.get("cases", [])
    seen_ids = set()
    for idx, c in enumerate(cases):
        keys = set(c.keys())
        if keys != REQUIRED_CASE_FIELDS:
            errors.append(
                f"[{label}] case #{idx+1} ({c.get('id')}) fields mismatch: {sorted(keys)}"
            )
        cid = c.get("id", "")
        if cid in seen_ids:
            errors.append(f"[{label}] duplicate id: {cid}")
        seen_ids.add(cid)
        if c.get("expected_result") not in VALID_RESULTS:
            errors.append(
                f"[{label}] {cid} invalid expected_result: {c.get('expected_result')!r}"
            )
        if len(c.get("student_answer", "")) > 500 or len(c.get("expected_answer", "")) > 500:
            errors.append(f"[{label}] {cid} expression length > 500")
    return errors


def format_hits(
    title: str, hits_map: Dict[str, List[Tuple[Dict[str, Any], Dict[str, Any]]]]
) -> Tuple[List[str], int]:
    labels = {
        "a": "(a) 规范化表达式对完全相同",
        "b": "(b) 交换 student/expected 后完全相同",
        "c": "(c) 常数骨架对相同（仅改常数近重复）",
        "d": "(d) 交换后常数骨架对相同",
    }
    lines = [f"### {title}"]
    total = 0
    for code in ("a", "b", "c", "d"):
        items = hits_map[code]
        total += len(items)
        lines.append(f"- {labels[code]}: {len(items)} 组")
        for ca, cb in items:
            lines.append(
                f"  * {ca['id']} ({ca['student_answer']} => {ca['expected_answer']}) "
                f"<-> {cb['id']} ({cb['student_answer']} => {cb['expected_answer']}) "
                f"[skel: ({ca['_skel_s']}, {ca['_skel_e']}) vs ({cb['_skel_s']}, {cb['_skel_e']})]"
            )
    return lines, total


def check_reg_exact(
    cases: List[Dict[str, Any]], reg_cases: List[Dict[str, Any]]
) -> Tuple[List[Tuple[Dict[str, Any], Dict[str, Any], str]], List[Tuple[Dict[str, Any], Dict[str, Any], str]]]:
    exceptions = []
    non_exceptions = []
    for c in cases:
        for r in reg_cases:
            kind = None
            if c["_norm_s"] == r["_norm_s"] and c["_norm_e"] == r["_norm_e"]:
                kind = "direct"
            elif c["_norm_s"] == r["_norm_e"] and c["_norm_e"] == r["_norm_s"]:
                kind = "swapped"
            if kind is not None:
                key = (c["id"], r["id"], c["_norm_s"], c["_norm_e"])
                if key in ALLOWED_REG_EXCEPTIONS and kind == "direct":
                    exceptions.append((c, r, kind))
                else:
                    non_exceptions.append((c, r, kind))
    return exceptions, non_exceptions


def main() -> int:
    parser = argparse.ArgumentParser(description="Check C/D test set isolation and deduplication.")
    parser.add_argument("--c-path", default=DEFAULT_C_PATH)
    parser.add_argument("--d-path", default=DEFAULT_D_PATH)
    parser.add_argument("--output", default=None, help="Optional file path to write report.")
    args = parser.parse_args()

    c_data = load_json_set(args.c_path)
    d_data = load_json_set(args.d_path)
    reg_raw = load_reg_pairs()

    schema_errors = validate_cases("C", c_data) + validate_cases("D", d_data)

    c_cases = enrich_cases(c_data["cases"])
    d_cases = enrich_cases(d_data["cases"])
    reg_cases = enrich_cases(reg_raw)

    lines: List[str] = []
    lines.append("# COSMO Phase 2B W0 C/D 测试集隔离与去重检查报告")
    lines.append("")
    lines.append(f"- C 集文件: {os.path.relpath(args.c_path, ROOT)}")
    lines.append(f"- D 集文件: {os.path.relpath(args.d_path, ROOT)}")
    lines.append(f"- REG 源文件: {os.path.relpath(REG_SCRIPT_PATH, ROOT)} (共 {len(reg_cases)} 组)")
    lines.append("")

    # Summary statistics
    lines.append("## 1. 组数、类别配额与四态分布")
    for label, cases in (("C 专项集", c_cases), ("D 集", d_cases)):
        cat_counts = Counter(c["category"] for c in cases)
        res_counts = Counter(c["expected_result"] for c in cases)
        lines.append(f"### {label}（共 {len(cases)} 组）")
        lines.append(
            "- 类别配额: " + ", ".join(f"{k}={v}" for k, v in cat_counts.items())
        )
        lines.append(
            "- 四态分布: "
            + ", ".join(f"{r}={res_counts.get(r, 0)}" for r in VALID_RESULTS)
        )
        # Per-category state breakdown
        lines.append("- 各类别四态明细:")
        for cat in cat_counts:
            sub = Counter(
                c["expected_result"] for c in cases if c["category"] == cat
            )
            detail = ", ".join(f"{r}={sub.get(r, 0)}" for r in VALID_RESULTS)
            lines.append(f"  * {cat} ({cat_counts[cat]}): {detail}")
        lines.append("")

    # Schema validation
    lines.append("## 2. 结构与字段校验")
    lines.append(f"- 结构错误数: {len(schema_errors)}")
    for err in schema_errors:
        lines.append(f"  * {err}")
    lines.append("")

    # Isolation checks
    lines.append("## 3. 隔离与近重复检查（a-d 四项口径）")
    cd_hits = check_cross(c_cases, d_cases)
    c_int_hits = check_internal(c_cases)
    d_int_hits = check_internal(d_cases)

    sec_cd, cd_total = format_hits("C x D 跨集检查", cd_hits)
    sec_c, c_int_total = format_hits("C 集内部检查", c_int_hits)
    sec_d, d_int_total = format_hits("D 集内部检查", d_int_hits)

    lines.extend(sec_cd)
    lines.append("")
    lines.extend(sec_c)
    lines.append("")
    lines.extend(sec_d)
    lines.append("")

    # REG informational check
    lines.append("## 4. 与 REG 110 组完全相同对检查（信息项）")
    c_reg_exc, c_reg_non = check_reg_exact(c_cases, reg_cases)
    d_reg_exc, d_reg_non = check_reg_exact(d_cases, reg_cases)

    lines.append(f"- §2.3 计划要求对照例外命中数: {len(c_reg_exc) + len(d_reg_exc)}")
    for c, r, kind in c_reg_exc + d_reg_exc:
        lines.append(
            f"  * [§2.3例外] {c['id']} ({c['student_answer']} => {c['expected_answer']}) "
            f"== {r['id']} ({r['student_answer']} => {r['expected_answer']}) [{kind}]"
        )
    lines.append(f"- 非例外 C x REG 完全相同对: {len(c_reg_non)}")
    for c, r, kind in c_reg_non:
        lines.append(
            f"  * {c['id']} ({c['student_answer']} => {c['expected_answer']}) "
            f"== {r['id']} ({r['student_answer']} => {r['expected_answer']}) [{kind}]"
        )
    lines.append(f"- 非例外 D x REG 完全相同对: {len(d_reg_non)}")
    for c, r, kind in d_reg_non:
        lines.append(
            f"  * {c['id']} ({c['student_answer']} => {c['expected_answer']}) "
            f"== {r['id']} ({r['student_answer']} => {r['expected_answer']}) [{kind}]"
        )
    lines.append("")

    # Final verdict
    failed_reasons = []
    if schema_errors:
        failed_reasons.append(f"结构错误={len(schema_errors)}")
    if cd_total > 0:
        failed_reasons.append(f"CxD命中={cd_total}")
    if c_int_total > 0:
        failed_reasons.append(f"C内部命中={c_int_total}")
    if d_int_total > 0:
        failed_reasons.append(f"D内部命中={d_int_total}")
    if len(c_reg_non) + len(d_reg_non) > 0:
        failed_reasons.append(f"非例外REG复制={len(c_reg_non)+len(d_reg_non)}")

    lines.append("## 5. 最终结论")
    if not failed_reasons:
        lines.append(
            "CONCLUSION: PASS（C×D 零重叠零近重复，C/D 各自内部零重复，非例外 REG 复制为 0，结构校验全通过；§2.3 对照例外 C-DOM-015==REG-030 已单列说明）"
        )
        exit_code = 0
    else:
        lines.append(f"CONCLUSION: FAIL（{'; '.join(failed_reasons)}）")
        exit_code = 1

    report = "\n".join(lines) + "\n"
    if args.output:
        os.makedirs(os.path.dirname(os.path.abspath(args.output)), exist_ok=True)
        with open(args.output, "w", encoding="utf-8") as f:
            f.write(report)
    sys.stdout.write(report)
    return exit_code


if __name__ == "__main__":
    raise SystemExit(main())
