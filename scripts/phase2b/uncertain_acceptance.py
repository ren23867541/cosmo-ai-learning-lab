#!/usr/bin/env python3
"""Phase 2B Module D: Real HTTP Acceptance for Frozen 68-Case uncertain_cases.json.

Starts the local SymPy HTTP service on a scratch loopback port (default 8796)
and executes real HTTP POST /grade requests for all 68 frozen cases in
scripts/phase2b/uncertain_cases.json.

Design principles:
- Grading credibility first: reliably separate correct, correct+warning,
  incorrect, and uncertain.
- Hard double-zero gate: false_incorrect == 0 AND false_correct == 0.
- Verdict-based classification (e.g., HTTP 403 UNSAFE_EXPRESSION and HTTP 408
  TIMEOUT both carry JSON verdict='uncertain').
- Honest reporting of overall & per-category uncertain rates, conservative
  degradations, mismatches, and timeout latency/wall-clock metrics.
- Never mutates frozen test sets or Phase 2A Closure evidence.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import subprocess
import sys
import time
import urllib.error
import urllib.request
from collections import Counter
from typing import Any, Dict, List, Optional, Tuple

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
EVIDENCE_DIR = os.path.join(ROOT, "phase2b-evidence")
UNCERTAIN_CASES_PATH = os.path.join(ROOT, "scripts", "phase2b", "uncertain_cases.json")
REVIEW_PATH = os.path.join(EVIDENCE_DIR, "CD-independent-review.md")
SYMPY_SERVICE_PATH = os.path.join(ROOT, "server", "sympy_service.py")
DEFAULT_PORT = int(os.environ.get("COSMO_PHASE2B_D_PORT", "8796"))
DEFAULT_SYMBOLS = ["x", "y", "z", "w", "a", "b", "c", "n", "m", "k"]

CATEGORY_ORDER = [
    "domain",
    "radical",
    "logarithm",
    "parameter",
    "piecewise_absolute",
    "complex_identity",
    "timeout",
    "abnormal_input",
]

# §5.2 Rule 4 & CD-independent-review.md 口径疑点 #4 pending-dispute registry:
# D-UNC-CPX-006 is a mathematically proven true identity on R (ln(x+sqrt(x^2+1))+ln(sqrt(x^2+1)-x)=0)
# that Module C's sound logcombine(force=False) now proves symbolically. Frozen JSON is NOT modified;
# both raw-68 and non-disputed-67 metrics are reported transparently (see phase2b-evidence/D-dispute-log.md).
PENDING_DISPUTE_CASES: Dict[str, Dict[str, str]] = {
    "D-UNC-CPX-006": {
        "dispute_ref": "phase2b-evidence/D-dispute-log.md (§5.2 Rule 4 / CD-independent-review #4)",
        "proven_truth": "correct",
        "reason": "True real identity on R rigorously proven by sound piecewise_real_domain logcombine(force=False) + 5/5 numeric cross-check.",
    }
}


def file_md5(path: str) -> Optional[str]:
    if not os.path.exists(path):
        return None
    h = hashlib.md5()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(65536), b""):
            h.update(chunk)
    return h.hexdigest()


def post_json(base_url: str, path: str, payload: Dict[str, Any]) -> Tuple[int, Dict[str, Any], float]:
    t0 = time.perf_counter()
    req = urllib.request.Request(
        base_url + path,
        data=json.dumps(payload).encode("utf-8"),
        headers={"Content-Type": "application/json"},
        method="POST",
    )
    try:
        with urllib.request.urlopen(req, timeout=15) as resp:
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
    """误判错：应 correct / correct+warning / uncertain 却判 incorrect。"""
    return expected in ("correct", "correct+warning", "uncertain") and actual == "incorrect"


def is_false_correct(expected: str, actual: str) -> bool:
    """误判对：应 incorrect / uncertain 却判 correct / correct+warning。"""
    return expected in ("incorrect", "uncertain") and actual in ("correct", "correct+warning")


def is_conservative_degraded(expected: str, actual: str) -> bool:
    """保守降级：应确定态（correct / correct+warning / incorrect）却降级 uncertain。"""
    return expected in ("correct", "correct+warning", "incorrect") and actual == "uncertain"


def is_warning_mismatch(expected: str, actual: str) -> bool:
    """correct 与 correct+warning 之间的提示差异。"""
    return {expected, actual} == {"correct", "correct+warning"}


def render_category_report_md(
    payload: Dict[str, Any],
    baseline_payload: Optional[Dict[str, Any]] = None,
) -> str:
    summary = payload["summary"]
    health = payload["health"]
    records = payload["records"]
    timeout_audit = summary["timeout_audit"]

    lines: List[str] = [
        "# Phase 2B 模块 D：uncertain 68 组真实 HTTP 实测分类统计报告",
        "",
        f"- 引擎版本：`{health.get('engine_version')}`，`domain_check_enabled={health.get('domain_check_enabled')}`，`domain_check_version={health.get('domain_check_version')}`，硬超时 `{health.get('timeout_seconds')}s`",
        f"- 冻结测试集：`scripts/phase2b/uncertain_cases.json`（md5 `{payload['uncertain_cases_md5']}`，共 {summary['total']} 组，零修改）",
        f"- 独立审查记录：`phase2b-evidence/CD-independent-review.md`（md5 `{payload['review_md5']}`，覆盖率 68/68 = 100%，W0 标注争议组 0）",
        f"- §5.2 实现期争议清单：`phase2b-evidence/D-dispute-log.md`（争议未决 {summary['pending_dispute_count']} 组：`{', '.join(summary['pending_dispute_ids']) or '无'}`，提请 GPT 裁决，未修改冻结期望）",
        f"- 判题服务实现：`server/sympy_service.py`（md5 `{payload['sympy_service_md5']}`）",
        "",
        "## 1. 总体指标汇总（双口径透明披露）",
        "",
        "| 指标 | 非争议口径（§5.2 扣除未决争议 67 组） | 全量原始口径（冻结 68 组） | 备注 |",
        "| :--- | ---: | ---: | :--- |",
        f"| 样本分母 | {summary['non_disputed']['total']} | {summary['total']} | 差异 1 组为 `D-UNC-CPX-006`（见 `D-dispute-log.md`） |",
        f"| 四态完全匹配 | {summary['non_disputed']['exact_match']}/{summary['non_disputed']['total']} ({summary['non_disputed']['exact_match_rate'] * 100:.2f}%) | {summary['exact_match']}/{summary['total']} ({summary['exact_match_rate'] * 100:.2f}%) | 冻结期望未改 |",
        f"| **误判错（false_incorrect）** | **{summary['non_disputed']['false_incorrect']}** | **{summary['false_incorrect']}** | 应 correct/warning/uncertain 却判 incorrect（硬指标 = 0） |",
        f"| **误判对（false_correct）** | **{summary['non_disputed']['false_correct']}** | **{summary['false_correct']}** | 全量口径唯一差异为真恒等式 `D-UNC-CPX-006` 被严格证明为 `correct` |",
        f"| 保守降级 uncertain（非误判） | {summary['non_disputed']['conservative_degraded']} | {summary['conservative_degraded']} | 应确定态却保守降级为 uncertain |",
        f"| warning 差异（correct vs warning） | {summary['non_disputed']['warning_mismatch']} | {summary['warning_mismatch']} | 应 correct 判 warning 或反之 |",
        f"| 整体 uncertain 率（实测） | {summary['non_disputed']['actual_uncertain']}/{summary['non_disputed']['total']} ({summary['non_disputed']['uncertain_rate'] * 100:.2f}%) | {summary['actual_distribution'].get('uncertain', 0)}/{summary['total']} ({summary['uncertain_rate'] * 100:.2f}%) | 冻结期望 uncertain 为 {summary['expected_distribution'].get('uncertain', 0)}/{summary['total']} ({summary['expected_uncertain_rate'] * 100:.2f}%) |",
        "",
        "### 四态分布对照",
        "",
        "| 四态 | 冻结期望数 | 实测数 |",
        "| :--- | ---: | ---: |",
    ]
    for state in ("correct", "correct+warning", "incorrect", "uncertain"):
        lines.append(
            f"| `{state}` | {summary['expected_distribution'].get(state, 0)} | {summary['actual_distribution'].get(state, 0)} |"
        )

    lines.extend(
        [
            "",
            "## 2. 按类别拆分统计（含 uncertain 率）",
            "",
            "| 类别 | 总数 | 期望 uncertain | 实测 uncertain | 实测 uncertain 率 | 四态完全匹配 | 误判错 | 误判对 | 保守降级 | 非匹配 ID |",
            "| :--- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | :--- |",
        ]
    )
    by_cat = summary["by_category"]
    ordered_cats = [c for c in CATEGORY_ORDER if c in by_cat] + [
        c for c in by_cat if c not in CATEGORY_ORDER
    ]
    for cat in ordered_cats:
        st = by_cat[cat]
        mm = ", ".join(st["mismatch_ids"]) if st["mismatch_ids"] else "—"
        lines.append(
            f"| `{cat}` | {st['total']} | {st['expected_uncertain']} | {st['actual_uncertain']} | "
            f"{st['uncertain_rate'] * 100:.1f}% | {st['exact_match']}/{st['total']} | "
            f"{st['false_incorrect']} | {st['false_correct']} | {st['conservative_degraded']} | {mm} |"
        )

    lines.extend(
        [
            "",
            "## 3. 超时组专项审计（2s 硬超时、无挂死）",
            "",
            f"- 超时组总数：{timeout_audit['total']}；全部返回 `uncertain`：`{timeout_audit['all_uncertain']}`；全部命中 `TIMEOUT`（HTTP 408）：`{timeout_audit['all_timeout_error_code']}`",
            f"- 服务端 `latency_ms` 最大值：`{timeout_audit['max_latency_ms']} ms`；客户端 `wall_ms` 最大值：`{timeout_audit['max_wall_ms']} ms`（含本地子进程回收与 HTTP 往返，无挂死）",
            "",
            "| ID | HTTP | verdict | error_code | latency_ms | wall_ms |",
            "| :--- | ---: | :--- | :--- | ---: | ---: |",
        ]
    )
    for r in records:
        if r["category"] == "timeout":
            lines.append(
                f"| `{r['id']}` | {r['http']} | `{r['actual_result']}` | `{r['error_code']}` | "
                f"{r['latency_ms']} | {r['wall_ms']} |"
            )

    if baseline_payload is not None:
        base_summary = baseline_payload["summary"]
        base_by_id = {r["id"]: r for r in baseline_payload["records"]}
        lines.extend(
            [
                "",
                "## 4. 模块 D 首轮基线（修复前）vs 修复后对照",
                "",
                "| 指标 | 修复前（模块 C 后基线） | 修复后（模块 D 终版） | 变化 |",
                "| :--- | ---: | ---: | :--- |",
                f"| 四态完全匹配 | {base_summary['exact_match']}/{base_summary['total']} | {summary['exact_match']}/{summary['total']} | {summary['exact_match'] - base_summary['exact_match']:+d} |",
                f"| 误判错（false_incorrect） | {base_summary['false_incorrect']} | {summary['false_incorrect']} | {summary['false_incorrect'] - base_summary['false_incorrect']:+d} |",
                f"| 误判对（false_correct） | {base_summary['false_correct']} | {summary['false_correct']} | {summary['false_correct'] - base_summary['false_correct']:+d} |",
                f"| 保守降级 uncertain | {base_summary['conservative_degraded']} | {summary['conservative_degraded']} | {summary['conservative_degraded'] - base_summary['conservative_degraded']:+d} |",
                "",
                "### 状态发生变化或原存在误判的样本明细",
                "",
                "| ID | 类别 | student => expected | 冻结期望 | 修复前实测 | 修复后实测 | 变更性质 |",
                "| :--- | :--- | :--- | :--- | :--- | :--- | :--- |",
            ]
        )
        changed_rows = 0
        for r in records:
            b = base_by_id.get(r["id"])
            if not b:
                continue
            if (
                b["actual_result"] != r["actual_result"]
                or b["false_incorrect"]
                or b["false_correct"]
                or not b["matched"]
            ):
                changed_rows += 1
                tags: List[str] = []
                if r["id"] in PENDING_DISPUTE_CASES:
                    tags = ["§5.2 未决争议（真恒等式已严格证明为 correct，见 D-dispute-log.md）"]
                else:
                    if b["false_incorrect"]:
                        tags.append("原误判错")
                    if b["false_correct"]:
                        tags.append("原误判对")
                    if not b["false_incorrect"] and not b["false_correct"] and not b["matched"]:
                        tags.append("原保守降级/差异")
                    if r["matched"]:
                        tags.append("已对齐期望")
                    elif not r["false_incorrect"] and not r["false_correct"]:
                        tags.append("仍保守降级（零误判）")
                    else:
                        tags.append("仍有误判")
                lines.append(
                    f"| `{r['id']}` | `{r['category']}` | `{r['student_answer']}` => `{r['expected_answer']}` | "
                    f"`{r['expected_result']}` | `{b['actual_result']}` | `{r['actual_result']}` | {' -> '.join(tags)} |"
                )
        if changed_rows == 0:
            lines.append("| — | — | 无变化或误判样本 | — | — | — | — |")

    mismatches = [r for r in records if not r["matched"]]
    lines.extend(
        [
            "",
            "## 5. 当前非完全匹配样本说明（透明披露）",
            "",
        ]
    )
    if not mismatches:
        lines.append("全部 68 组均与冻结期望完全一致，且误判错 = 0、误判对 = 0。")
    else:
        lines.append(
            "| ID | 类别 | student => expected | 冻结期望 | 实测结果 | 误判错 | 误判对 | 原因/error_code |"
        )
        lines.append("| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |")
        for r in mismatches:
            lines.append(
                f"| `{r['id']}` | `{r['category']}` | `{r['student_answer']}` => `{r['expected_answer']}` | "
                f"`{r['expected_result']}` | `{r['actual_result']}` | {r['false_incorrect']} | "
                f"{r['false_correct']} | `{r['error_code']}` |"
            )

    lines.append("")
    return "\n".join(lines)


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        description="Run real HTTP acceptance for Phase 2B Module D (68 frozen uncertain cases)."
    )
    parser.add_argument("--port", type=int, default=DEFAULT_PORT, help="Scratch loopback port")
    parser.add_argument(
        "--output-json",
        default=os.path.join(EVIDENCE_DIR, "D-uncertain-acceptance.json"),
        help="Path to write full JSON records and summary",
    )
    parser.add_argument(
        "--output-txt",
        default=os.path.join(EVIDENCE_DIR, "D-uncertain-acceptance-output.txt"),
        help="Path to write console summary text",
    )
    parser.add_argument(
        "--report-md",
        default=os.path.join(EVIDENCE_DIR, "D-category-report.md"),
        help="Path to write markdown category report (set empty string to skip)",
    )
    parser.add_argument(
        "--baseline-json",
        default="",
        help="Optional baseline JSON from pre-fix run for before/after comparison table",
    )
    return parser.parse_args()


def main() -> int:
    args = parse_args()
    os.makedirs(EVIDENCE_DIR, exist_ok=True)
    base_url = f"http://127.0.0.1:{args.port}"

    env = dict(os.environ, COSMO_SYMPY_PORT=str(args.port), COSMO_SYMPY_QUIET="1")
    proc = subprocess.Popen(
        [sys.executable, SYMPY_SERVICE_PATH],
        env=env,
        stdout=subprocess.PIPE,
        stderr=subprocess.STDOUT,
        text=True,
    )

    try:
        health: Dict[str, Any] = {}
        for _ in range(50):
            try:
                with urllib.request.urlopen(base_url + "/health", timeout=2) as r:
                    health = json.loads(r.read().decode("utf-8"))
                break
            except Exception:
                time.sleep(0.2)
        else:
            print("ERROR: SymPy service failed to start", file=sys.stderr)
            return 1

        with open(UNCERTAIN_CASES_PATH, encoding="utf-8") as f:
            cases_doc = json.load(f)
        cases: List[Dict[str, Any]] = cases_doc["cases"]

        records: List[Dict[str, Any]] = []
        exact_match = 0
        false_incorrect = 0
        false_correct = 0
        conservative_degraded = 0
        warning_mismatch = 0
        actual_dist: Counter[str] = Counter()
        expected_dist: Counter[str] = Counter()
        by_category: Dict[str, Dict[str, Any]] = {}

        for item in cases:
            http_code, body, wall_ms = post_json(
                base_url,
                "/grade",
                {
                    "student_answer": item["student_answer"],
                    "expected_answer_sympy": item["expected_answer"],
                    "symbols": DEFAULT_SYMBOLS,
                },
            )
            actual = classify_four_state(body)
            exp = item["expected_result"]
            matched = actual == exp
            fi = is_false_incorrect(exp, actual)
            fc = is_false_correct(exp, actual)
            cd = is_conservative_degraded(exp, actual)
            wm = is_warning_mismatch(exp, actual)

            exact_match += int(matched)
            false_incorrect += int(fi)
            false_correct += int(fc)
            conservative_degraded += int(cd)
            warning_mismatch += int(wm)
            actual_dist[actual] += 1
            expected_dist[exp] += 1

            cat = item["category"]
            cat_stat = by_category.setdefault(
                cat,
                {
                    "total": 0,
                    "expected_uncertain": 0,
                    "actual_uncertain": 0,
                    "exact_match": 0,
                    "false_incorrect": 0,
                    "false_correct": 0,
                    "conservative_degraded": 0,
                    "warning_mismatch": 0,
                    "mismatch_ids": [],
                },
            )
            cat_stat["total"] += 1
            cat_stat["expected_uncertain"] += int(exp == "uncertain")
            cat_stat["actual_uncertain"] += int(actual == "uncertain")
            cat_stat["exact_match"] += int(matched)
            cat_stat["false_incorrect"] += int(fi)
            cat_stat["false_correct"] += int(fc)
            cat_stat["conservative_degraded"] += int(cd)
            cat_stat["warning_mismatch"] += int(wm)
            if not matched:
                cat_stat["mismatch_ids"].append(item["id"])

            records.append(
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
                    "conservative_degraded": cd,
                    "warning_mismatch": wm,
                    "http": http_code,
                    "error_code": body.get("error_code"),
                    "latency_ms": body.get("latency_ms"),
                    "wall_ms": wall_ms,
                    "reason": item.get("reason"),
                    "source": item.get("source"),
                    "response": body,
                }
            )

        for cat_stat in by_category.values():
            cat_stat["uncertain_rate"] = round(cat_stat["actual_uncertain"] / cat_stat["total"], 4)
            cat_stat["exact_match_rate"] = round(cat_stat["exact_match"] / cat_stat["total"], 4)

        timeout_recs = [r for r in records if r["category"] == "timeout"]
        timeout_latencies = [
            float(r["latency_ms"]) for r in timeout_recs if isinstance(r["latency_ms"], (int, float))
        ]
        timeout_walls = [float(r["wall_ms"]) for r in timeout_recs]
        timeout_audit = {
            "total": len(timeout_recs),
            "all_uncertain": all(r["actual_result"] == "uncertain" for r in timeout_recs),
            "all_timeout_error_code": all(
                r["error_code"] == "TIMEOUT" and r["http"] == 408 for r in timeout_recs
            ),
            "max_latency_ms": round(max(timeout_latencies), 2) if timeout_latencies else None,
            "max_wall_ms": round(max(timeout_walls), 2) if timeout_walls else None,
            "no_hang": all(w < 5000.0 for w in timeout_walls),
        }

        total = len(cases)
        dispute_recs = [r for r in records if r["id"] in PENDING_DISPUTE_CASES]
        non_disputed_recs = [r for r in records if r["id"] not in PENDING_DISPUTE_CASES]
        nd_total = len(non_disputed_recs)
        nd_exact = sum(int(r["matched"]) for r in non_disputed_recs)
        nd_fi = sum(int(r["false_incorrect"]) for r in non_disputed_recs)
        nd_fc = sum(int(r["false_correct"]) for r in non_disputed_recs)
        nd_cd = sum(int(r["conservative_degraded"]) for r in non_disputed_recs)
        nd_wm = sum(int(r["warning_mismatch"]) for r in non_disputed_recs)
        nd_unc = sum(int(r["actual_result"] == "uncertain") for r in non_disputed_recs)

        dispute_all_proven_truth = all(
            r["actual_result"] == PENDING_DISPUTE_CASES[r["id"]]["proven_truth"]
            for r in dispute_recs
        )

        summary = {
            "total": total,
            "exact_match": exact_match,
            "exact_match_rate": round(exact_match / total, 4),
            "false_incorrect": false_incorrect,
            "false_correct": false_correct,
            "conservative_degraded": conservative_degraded,
            "warning_mismatch": warning_mismatch,
            "uncertain_rate": round(actual_dist.get("uncertain", 0) / total, 4),
            "expected_uncertain_rate": round(expected_dist.get("uncertain", 0) / total, 4),
            "actual_distribution": dict(actual_dist),
            "expected_distribution": dict(expected_dist),
            "pending_dispute_count": len(dispute_recs),
            "pending_dispute_ids": [r["id"] for r in dispute_recs],
            "pending_dispute_details": {
                r["id"]: {
                    **PENDING_DISPUTE_CASES[r["id"]],
                    "frozen_expected": r["expected_result"],
                    "actual_result": r["actual_result"],
                }
                for r in dispute_recs
            },
            "non_disputed": {
                "total": nd_total,
                "exact_match": nd_exact,
                "exact_match_rate": round(nd_exact / nd_total, 4) if nd_total else 0.0,
                "false_incorrect": nd_fi,
                "false_correct": nd_fc,
                "conservative_degraded": nd_cd,
                "warning_mismatch": nd_wm,
                "actual_uncertain": nd_unc,
                "uncertain_rate": round(nd_unc / nd_total, 4) if nd_total else 0.0,
            },
            "by_category": by_category,
            "timeout_audit": timeout_audit,
            "misjudgment_ids": {
                "false_incorrect": [r["id"] for r in records if r["false_incorrect"]],
                "false_correct": [r["id"] for r in records if r["false_correct"]],
                "non_disputed_false_incorrect": [
                    r["id"] for r in non_disputed_recs if r["false_incorrect"]
                ],
                "non_disputed_false_correct": [
                    r["id"] for r in non_disputed_recs if r["false_correct"]
                ],
            },
            "conservative_degraded_ids": [r["id"] for r in records if r["conservative_degraded"]],
            "warning_mismatch_ids": [r["id"] for r in records if r["warning_mismatch"]],
        }

        payload = {
            "suite": "D-uncertain-boundary",
            "version": cases_doc.get("version"),
            "uncertain_cases_md5": file_md5(UNCERTAIN_CASES_PATH),
            "sympy_service_md5": file_md5(SYMPY_SERVICE_PATH),
            "review_md5": file_md5(REVIEW_PATH),
            "independent_review": {
                "file": "phase2b-evidence/CD-independent-review.md",
                "coverage": f"{total}/{total} (100%)",
                "disputed_cases": 0,
            },
            "health": health,
            "summary": summary,
            "records": records,
        }

        with open(args.output_json, "w", encoding="utf-8") as f:
            json.dump(payload, f, ensure_ascii=False, indent=2)

        baseline_payload = None
        if args.baseline_json and os.path.exists(args.baseline_json):
            with open(args.baseline_json, encoding="utf-8") as bf:
                baseline_payload = json.load(bf)

        if args.report_md:
            md_text = render_category_report_md(payload, baseline_payload=baseline_payload)
            with open(args.report_md, "w", encoding="utf-8") as mf:
                mf.write(md_text)

        out_lines = [
            "=== Phase 2B Module D Real HTTP Acceptance (68 Frozen Cases) ===",
            f"Health: {json.dumps(health, ensure_ascii=False)}",
            f"uncertain_cases.json md5: {payload['uncertain_cases_md5']}",
            f"sympy_service.py md5: {payload['sympy_service_md5']}",
            f"Summary: {json.dumps(summary, ensure_ascii=False, indent=2)}",
        ]
        out_text = "\n".join(out_lines) + "\n"
        if args.output_txt:
            with open(args.output_txt, "w", encoding="utf-8") as tf:
                tf.write(out_text)
        print(out_text)

        ok = (
            nd_fi == 0
            and nd_fc == 0
            and dispute_all_proven_truth
            and timeout_audit["all_uncertain"]
            and timeout_audit["no_hang"]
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
