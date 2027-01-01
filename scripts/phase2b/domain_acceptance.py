#!/usr/bin/env python3
"""Phase 2B Module C: Real HTTP Acceptance & REG-110 Dual-Mode Verification.

Starts the local SymPy HTTP service on a scratch loopback port (8795) and runs,
over real HTTP POST /grade:
1. C-DOM special suite (35 frozen cases from scripts/phase2b/domain_cases.json)
2. REG-110 regression suite (imported read-only from scripts/closure/sympy_acceptance.py,
   re-labeled per phase2b-evidence/C-REG-relabel.md) in BOTH modes:
   - Phase 2B domain-aware mode (default ON)
   - Rollback mode (enable_domain_check=False, verifying clean fallback to 2A behavior)

Writes real execution evidence to phase2b-evidence/C-* without touching
scripts/closure/sympy_acceptance.py or phase2a-closure-evidence/.
"""

from __future__ import annotations

import hashlib
import importlib.util
import json
import os
import subprocess
import sys
import time
import urllib.error
import urllib.request
from collections import Counter
from typing import Any, Dict, List, Tuple

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
EVIDENCE_DIR = os.path.join(ROOT, "phase2b-evidence")
DOMAIN_CASES_PATH = os.path.join(ROOT, "scripts", "phase2b", "domain_cases.json")
CLOSURE_ACCEPTANCE_PATH = os.path.join(ROOT, "scripts", "closure", "sympy_acceptance.py")
PORT = int(os.environ.get("COSMO_PHASE2B_C_PORT", "8795"))
BASE = f"http://127.0.0.1:{PORT}"

REG_WARNING_IDS = frozenset({"REG-027", "REG-039"})


def file_md5(path: str) -> str:
    h = hashlib.md5()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(65536), b""):
            h.update(chunk)
    return h.hexdigest()


def post_json(path: str, payload: Dict[str, Any]) -> Tuple[int, Dict[str, Any], float]:
    t0 = time.perf_counter()
    req = urllib.request.Request(
        BASE + path,
        data=json.dumps(payload).encode("utf-8"),
        headers={"Content-Type": "application/json"},
        method="POST",
    )
    try:
        with urllib.request.urlopen(req, timeout=10) as resp:
            body = json.loads(resp.read().decode("utf-8"))
            return resp.status, body, round((time.perf_counter() - t0) * 1000.0, 2)
    except urllib.error.HTTPError as exc:
        raw = exc.read().decode("utf-8")
        try:
            body = json.loads(raw)
        except Exception:
            body = {"raw": raw}
        return exc.code, body, round((time.perf_counter() - t0) * 1000.0, 2)


def classify_four_state(body: Dict[str, Any]) -> str:
    verdict = body.get("verdict")
    dw = body.get("domain_warning")
    if verdict == "correct" and isinstance(dw, dict) and dw.get("message"):
        return "correct+warning"
    return str(verdict)


def is_false_incorrect(expected: str, actual: str) -> bool:
    """误判错：应 correct/correct+warning/uncertain 却判 incorrect。"""
    return expected in ("correct", "correct+warning", "uncertain") and actual == "incorrect"


def is_false_correct(expected: str, actual: str) -> bool:
    """误判对：应 incorrect/uncertain 却判 correct/correct+warning。"""
    return expected in ("incorrect", "uncertain") and actual in ("correct", "correct+warning")


def load_reg_cases() -> List[Dict[str, str]]:
    spec = importlib.util.spec_from_file_location("closure_sympy_acceptance", CLOSURE_ACCEPTANCE_PATH)
    assert spec and spec.loader
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)

    cases: List[Dict[str, str]] = []
    for idx, (stu, exp) in enumerate(mod.equivalent_pairs(), 1):
        rid = f"REG-{idx:03d}"
        cases.append(
            {
                "id": rid,
                "student_answer": stu,
                "expected_answer": exp,
                "old_expected": "correct",
                "new_expected": "correct+warning" if rid in REG_WARNING_IDS else "correct",
            }
        )
    for idx, (stu, exp) in enumerate(mod.nonequivalent_pairs(), 51):
        cases.append(
            {
                "id": f"REG-{idx:03d}",
                "student_answer": stu,
                "expected_answer": exp,
                "old_expected": "incorrect",
                "new_expected": "incorrect",
            }
        )
    for idx, stu in enumerate(mod.UNPARSEABLE, 101):
        cases.append(
            {
                "id": f"REG-{idx:03d}",
                "student_answer": stu,
                "expected_answer": "2*x + 1",
                "old_expected": "uncertain",
                "new_expected": "uncertain",
            }
        )
    assert len(cases) == 110
    return cases


def main() -> int:
    os.makedirs(EVIDENCE_DIR, exist_ok=True)
    env = dict(os.environ, COSMO_SYMPY_PORT=str(PORT), COSMO_SYMPY_QUIET="1")
    proc = subprocess.Popen(
        [sys.executable, os.path.join(ROOT, "server", "sympy_service.py")],
        env=env,
        stdout=subprocess.PIPE,
        stderr=subprocess.STDOUT,
        text=True,
    )

    try:
        health: Dict[str, Any] = {}
        for _ in range(50):
            try:
                with urllib.request.urlopen(BASE + "/health", timeout=2) as r:
                    health = json.loads(r.read().decode("utf-8"))
                break
            except Exception:
                time.sleep(0.2)
        else:
            print("ERROR: SymPy service failed to start")
            return 1

        # ------------------------------------------------------------------
        # Part 1: C-DOM 35 special suite
        # ------------------------------------------------------------------
        with open(DOMAIN_CASES_PATH, encoding="utf-8") as f:
            domain_data = json.load(f)
        c_cases = domain_data["cases"]

        c_records: List[Dict[str, Any]] = []
        c_exact = 0
        c_false_incorrect = 0
        c_false_correct = 0
        c_cat_stats: Dict[str, Dict[str, int]] = {}
        c_dist = Counter()

        for item in c_cases:
            http_code, body, wall_ms = post_json(
                "/grade",
                {
                    "student_answer": item["student_answer"],
                    "expected_answer_sympy": item["expected_answer"],
                    "symbols": ["x"],
                },
            )
            actual = classify_four_state(body)
            exp = item["expected_result"]
            matched = actual == exp
            fi = is_false_incorrect(exp, actual)
            fc = is_false_correct(exp, actual)
            c_exact += int(matched)
            c_false_incorrect += int(fi)
            c_false_correct += int(fc)
            c_dist[actual] += 1

            cat = item["category"]
            c_cat_stats.setdefault(cat, {"total": 0, "matched": 0, "false_incorrect": 0, "false_correct": 0})
            c_cat_stats[cat]["total"] += 1
            c_cat_stats[cat]["matched"] += int(matched)
            c_cat_stats[cat]["false_incorrect"] += int(fi)
            c_cat_stats[cat]["false_correct"] += int(fc)

            c_records.append(
                {
                    "id": item["id"],
                    "category": cat,
                    "student_answer": item["student_answer"],
                    "expected_answer": item["expected_answer"],
                    "expected_result": exp,
                    "actual_result": actual,
                    "matched": matched,
                    "false_incorrect": fi,
                    "false_correct": fc,
                    "http": http_code,
                    "wall_ms": wall_ms,
                    "response": body,
                }
            )

        c_summary = {
            "total": len(c_cases),
            "exact_match": c_exact,
            "exact_match_rate": round(c_exact / len(c_cases), 4),
            "false_incorrect": c_false_incorrect,
            "false_correct": c_false_correct,
            "actual_distribution": dict(c_dist),
            "by_category": c_cat_stats,
            "ln_exp_contrast": {
                "C-DOM-015": next(r["actual_result"] for r in c_records if r["id"] == "C-DOM-015"),
                "C-DOM-016": next(r["actual_result"] for r in c_records if r["id"] == "C-DOM-016"),
            },
        }

        c_payload = {
            "suite": "C-domain-special",
            "domain_cases_md5": file_md5(DOMAIN_CASES_PATH),
            "sympy_service_md5": file_md5(os.path.join(ROOT, "server", "sympy_service.py")),
            "health": health,
            "summary": c_summary,
            "records": c_records,
        }
        with open(os.path.join(EVIDENCE_DIR, "C-domain-acceptance.json"), "w", encoding="utf-8") as f:
            json.dump(c_payload, f, ensure_ascii=False, indent=2)

        # ------------------------------------------------------------------
        # Part 2: REG-110 dual-mode rerun (domain ON vs rollback OFF)
        # ------------------------------------------------------------------
        reg_cases = load_reg_cases()
        reg_records: List[Dict[str, Any]] = []
        reg_new_exact = 0
        reg_new_fi = 0
        reg_new_fc = 0
        reg_old_exact_rollback = 0
        reg_new_dist = Counter()
        reg_rollback_dist = Counter()

        for item in reg_cases:
            # Mode 1: Phase 2B domain-aware mode (default ON)
            http_new, body_new, wall_new = post_json(
                "/grade",
                {
                    "student_answer": item["student_answer"],
                    "expected_answer_sympy": item["expected_answer"],
                    "symbols": ["x", "n", "a", "b", "y"],
                },
            )
            actual_new = classify_four_state(body_new)
            matched_new = actual_new == item["new_expected"]
            fi_new = is_false_incorrect(item["new_expected"], actual_new)
            fc_new = is_false_correct(item["new_expected"], actual_new)
            reg_new_exact += int(matched_new)
            reg_new_fi += int(fi_new)
            reg_new_fc += int(fc_new)
            reg_new_dist[actual_new] += 1

            # Mode 2: Rollback mode (enable_domain_check=False -> 2A behavior)
            http_rb, body_rb, wall_rb = post_json(
                "/grade",
                {
                    "student_answer": item["student_answer"],
                    "expected_answer_sympy": item["expected_answer"],
                    "symbols": ["x", "n", "a", "b", "y"],
                    "enable_domain_check": False,
                },
            )
            actual_rb = classify_four_state(body_rb)
            matched_rb = actual_rb == item["old_expected"]
            reg_old_exact_rollback += int(matched_rb)
            reg_rollback_dist[actual_rb] += 1

            reg_records.append(
                {
                    "id": item["id"],
                    "student_answer": item["student_answer"],
                    "expected_answer": item["expected_answer"],
                    "old_expected": item["old_expected"],
                    "new_expected": item["new_expected"],
                    "actual_2b": actual_new,
                    "matched_2b": matched_new,
                    "false_incorrect_2b": fi_new,
                    "false_correct_2b": fc_new,
                    "domain_warning_2b": body_new.get("domain_warning"),
                    "http_2b": http_new,
                    "wall_ms_2b": wall_new,
                    "actual_rollback_2a": actual_rb,
                    "matched_rollback_2a": matched_rb,
                    "http_rollback_2a": http_rb,
                    "wall_ms_rollback_2a": wall_rb,
                }
            )

        reg_summary = {
            "total": len(reg_cases),
            "mode_2b_domain_on": {
                "exact_match_vs_new_expected": reg_new_exact,
                "exact_match_rate": round(reg_new_exact / len(reg_cases), 4),
                "false_incorrect": reg_new_fi,
                "false_correct": reg_new_fc,
                "distribution": dict(reg_new_dist),
                "changed_from_old_expected_ids": [
                    r["id"] for r in reg_records if r["actual_2b"] != r["old_expected"]
                ],
            },
            "mode_rollback_2a_domain_off": {
                "exact_match_vs_old_expected": reg_old_exact_rollback,
                "exact_match_rate": round(reg_old_exact_rollback / len(reg_cases), 4),
                "distribution": dict(reg_rollback_dist),
            },
        }

        reg_payload = {
            "suite": "REG-110-dual-mode",
            "closure_script_md5": file_md5(CLOSURE_ACCEPTANCE_PATH),
            "health": health,
            "summary": reg_summary,
            "records": reg_records,
        }
        with open(os.path.join(EVIDENCE_DIR, "C-reg110-rerun.json"), "w", encoding="utf-8") as f:
            json.dump(reg_payload, f, ensure_ascii=False, indent=2)

        # Write markdown comparison report for REG-110
        md_lines = [
            "# Phase 2B 模块 C：REG 110 组重标注双口径实测对照表",
            "",
            f"- SymPy 服务健康状态：`{health.get('engine_version')}`，`domain_check_version={health.get('domain_check_version')}`",
            f"- 源脚本 `scripts/closure/sympy_acceptance.py` md5：`{file_md5(CLOSURE_ACCEPTANCE_PATH)}`（只读导入、零修改，旧 Closure 证据未覆盖）",
            "",
            "## 汇总统计（如实报告口径变化）",
            "",
            "| 统计项 | 2A 旧口径（回滚开关关闭实测） | 2B 四态新口径（默认开启实测） | 变化说明 |",
            "| :--- | ---: | ---: | :--- |",
            f"| `correct` | {reg_rollback_dist.get('correct', 0)} | {reg_new_dist.get('correct', 0)} | REG-027、REG-039 转入 `correct+warning`（-2） |",
            f"| `correct+warning` | {reg_rollback_dist.get('correct+warning', 0)} | {reg_new_dist.get('correct+warning', 0)} | 定义域扩大触发 warning（+2） |",
            f"| `incorrect` | {reg_rollback_dist.get('incorrect', 0)} | {reg_new_dist.get('incorrect', 0)} | 不变 |",
            f"| `uncertain` | {reg_rollback_dist.get('uncertain', 0)} | {reg_new_dist.get('uncertain', 0)} | 不变 |",
            f"| 与对应口径期望一致 | {reg_old_exact_rollback}/110 | {reg_new_exact}/110 | 2B 误判错={reg_new_fi}，误判对={reg_new_fc} |",
            "",
            "## 口径变化样本明细",
            "",
            "| ID | student_answer | expected_answer | 旧期望 | 新期望 | 2B 实测 | 回滚模式实测 | warning 提示 |",
            "| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |",
        ]
        for r in reg_records:
            if r["old_expected"] != r["new_expected"] or r["id"] == "REG-030":
                w_msg = (r["domain_warning_2b"] or {}).get("message", "—")
                md_lines.append(
                    f"| {r['id']} | `{r['student_answer']}` | `{r['expected_answer']}` | `{r['old_expected']}` | `{r['new_expected']}` | `{r['actual_2b']}` | `{r['actual_rollback_2a']}` | {w_msg} |"
                )
        md_lines.append("")
        md_lines.append("注：`REG-030`（`ln(exp(x))` vs `x`）特意列入上表作实数域对照，确认保持 `correct` 且无 warning；完整 110 组逐组原始记录见 `phase2b-evidence/C-reg110-rerun.json`。")
        with open(os.path.join(EVIDENCE_DIR, "C-reg110-comparison.md"), "w", encoding="utf-8") as f:
            f.write("\n".join(md_lines) + "\n")

        # Console + text summary output
        out_lines = [
            "=== Phase 2B Module C Real HTTP Acceptance ===",
            f"Health: {json.dumps(health, ensure_ascii=False)}",
            f"C-DOM 35 Summary: {json.dumps(c_summary, ensure_ascii=False, indent=2)}",
            f"REG-110 Dual-Mode Summary: {json.dumps(reg_summary, ensure_ascii=False, indent=2)}",
        ]
        out_text = "\n".join(out_lines) + "\n"
        with open(os.path.join(EVIDENCE_DIR, "C-domain-acceptance-output.txt"), "w", encoding="utf-8") as f:
            f.write(out_text)
        print(out_text)

        ok = (
            c_exact == len(c_cases)
            and c_false_incorrect == 0
            and c_false_correct == 0
            and reg_new_exact == len(reg_cases)
            and reg_new_fi == 0
            and reg_new_fc == 0
            and reg_old_exact_rollback == len(reg_cases)
        )
        return 0 if ok else 1
    finally:
        proc.terminate()
        try:
            proc.wait(timeout=5)
        except Exception:
            proc.kill()


if __name__ == "__main__":
    raise SystemExit(main())
