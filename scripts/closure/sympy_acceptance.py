#!/usr/bin/env python3
"""Phase 2A Closure item 1: real SymPy acceptance evidence.

Starts the local SymPy HTTP service on a scratch port and runs, over real HTTP:
- 24 deliberately wrong / invalid variant specs against POST /verify
  (intercepted = HTTP != 200 or status != 'passed')
- 110 grading pairs against POST /grade:
  50 equivalent (expect correct), 50 non-equivalent (expect incorrect),
  10 unparseable (expect uncertain, never incorrect)

Accuracy definitions (stated explicitly, uncertain is never counted as wrong):
- equivalent_correct_rate   = correct / 50
- nonequivalent_incorrect_rate = incorrect / 50
- certain_accuracy = (correct_on_equiv + incorrect_on_nonequiv)
                     / (certain verdicts on the 100 decidable pairs)
- uncertain_rate_decidable = uncertain / 100
- unparseable_uncertain_rate = uncertain / 10
Raw request/response records are written to the evidence JSON.
"""
from __future__ import annotations

import json
import os
import subprocess
import sys
import time
import urllib.error
import urllib.request

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
EVIDENCE = os.path.join(ROOT, "phase2a-closure-evidence")
PORT = 8791
BASE = f"http://127.0.0.1:{PORT}"


def post(path: str, payload: dict) -> tuple[int, dict]:
    req = urllib.request.Request(
        BASE + path,
        data=json.dumps(payload).encode("utf-8"),
        headers={"Content-Type": "application/json"},
        method="POST",
    )
    try:
        with urllib.request.urlopen(req, timeout=10) as resp:
            return resp.status, json.loads(resp.read().decode("utf-8"))
    except urllib.error.HTTPError as e:
        try:
            return e.code, json.loads(e.read().decode("utf-8"))
        except Exception:
            return e.code, {"raw": "non-json error body"}


def spec(task_type, expr, expected, symbols=None, level="A", **kw):
    s = {
        "task_type": task_type,
        "symbols": symbols or ["x"],
        "expr": expr,
        "expected_answer_sympy": expected,
        "constraints": [],
        "level": level,
    }
    s.update(kw)
    return {"verification_spec": s}


# 24 deliberately wrong / invalid variants. Every one must be intercepted.
INVALID_VARIANTS = [
    ("wrong-derivative-coeff", spec("derivative", "x^3 + 2*x^2 - 5*x + 1", "3*x^2 + 2*x - 5")),
    ("wrong-derivative-sign", spec("derivative", "sin(x)", "-cos(x)")),
    ("wrong-derivative-chain", spec("derivative", "exp(3*x)", "exp(3*x)")),
    ("wrong-derivative-quotient", spec("derivative", "ln(x)", "x")),
    ("wrong-derivative-point", spec("derivative_at_point", "x^2", "5", params={"x": 2})),
    ("wrong-equivalence-expand", spec("expr_equivalence", "(x+1)^2", "x^2 + 1")),
    ("wrong-equivalence-trig", spec("expr_equivalence", "sin(x)^2 + cos(x)^2", "2")),
    ("wrong-equivalence-radical", spec("expr_equivalence", "sqrt(8)", "2*sqrt(3)")),
    ("wrong-equation-missing-root", spec("equation_solve", "x^2 - x - 2", "[2]")),
    ("wrong-equation-extra-root", spec("equation_solve", "x^2 - x - 2", "[2, -1, 3]")),
    ("wrong-equation-sign", spec("equation_solve", "2*x - 6", "[-3]")),
    ("wrong-sequence-sum", spec("sequence_sum", "2*n - 1", "n^2 + 1", symbols=["n"])),
    ("wrong-sequence-sum-coeff", spec("sequence_sum", "3*n", "3*n^2/2", symbols=["n"])),
    ("wrong-numeric-pi", spec("numeric_tolerance", "pi", "3.14", symbols=[], level="B", tolerance=1e-6)),
    ("wrong-numeric-sqrt2", spec("numeric_tolerance", "sqrt(2)", "1.41", symbols=[], level="B", tolerance=1e-6)),
    ("invalid-unsafe-import", spec("expr_equivalence", "__import__('os')", "1", symbols=[])),
    ("invalid-unsafe-attr", spec("expr_equivalence", "x.__class__", "1")),
    ("invalid-unsafe-eval", spec("expr_equivalence", "eval('1+1')", "2", symbols=[])),
    ("invalid-too-long", spec("expr_equivalence", "+".join(["x"] * 300), "300*x")),
    ("invalid-unparseable-expr", spec("expr_equivalence", "x +* 2", "x + 2")),
    ("invalid-unparseable-expected", spec("derivative", "x^2", "2x +")),
    ("invalid-unknown-task", spec("prove_theorem", "x^2", "2*x")),
    ("invalid-empty-expr", spec("expr_equivalence", "", "0", symbols=[])),
    ("wrong-derivative-power", spec("derivative", "x^4", "4*x^2")),
]


def equivalent_pairs():
    pairs = []
    # polynomial expansion / factorisation (10)
    for a in range(1, 11):
        pairs.append((f"(x+{a})^2", f"x^2 + {2*a}*x + {a*a}"))
    # trig identities (8)
    pairs += [
        ("1 - cos(x)^2", "sin(x)**2"),
        ("sin(2*x)", "2*sin(x)*cos(x)"),
        ("cos(2*x)", "2*cos(x)^2 - 1"),
        ("cos(2*x)", "1 - 2*sin(x)^2"),
        ("tan(x)", "sin(x)/cos(x)"),
        ("sin(x)^2 + cos(x)^2", "1"),
        ("sin(x + pi)", "-sin(x)"),
        ("cos(-x)", "cos(x)"),
    ]
    # radicals / fractions (10)
    pairs += [
        ("4sqrt2/sqrt3", "4*sqrt(6)/3"),
        ("sqrt(12)", "2*sqrt(3)"),
        ("sqrt(50)", "5*sqrt(2)"),
        ("1/sqrt(2)", "sqrt(2)/2"),
        ("sqrt(2)*sqrt(8)", "4"),
        ("(sqrt(3)+1)*(sqrt(3)-1)", "2"),
        ("2/4", "1/2"),
        ("6*x/3", "2*x"),
        ("(x^2-1)/(x-1)", "x + 1"),
        ("sqrt(18)/3", "sqrt(2)"),
    ]
    # exp / log (8)
    pairs += [
        ("exp(0)", "1"),
        ("ln(exp(x))", "x"),
        ("exp(ln(5))", "5"),
        ("ln(2) + ln(3)", "ln(6)"),
        ("2*ln(3)", "ln(9)"),
        ("exp(x)*exp(2*x)", "exp(3*x)"),
        ("ln(1)", "0"),
        ("exp(2*ln(3))", "9"),
    ]
    # algebra rearrangement (8)
    pairs += [
        ("2*(x+3)", "2*x + 6"),
        ("(x-1)*(x+1)", "x^2 - 1"),
        ("x^3/x", "x^2"),
        ("(2*x)^2", "4*x^2"),
        ("-(-x)", "x"),
        ("x + x", "2*x"),
        ("(x+2)*(x+3)", "x^2 + 5*x + 6"),
        ("3*(x-2) + 6", "3*x"),
    ]
    # numeric / sequence closed forms (6)
    pairs += [
        ("1+2+3+4+5", "15"),
        ("2^10", "1024"),
        ("factorial(5)", "120"),
        ("n*(n+1)/2", "(n^2+n)/2"),
        ("sin(pi/2)", "1"),
        ("cos(pi)", "-1"),
    ]
    return pairs


def nonequivalent_pairs():
    pairs = []
    for a in range(1, 11):
        pairs.append((f"(x+{a})^2", f"x^2 + {a*a}"))  # missing cross term
    pairs += [
        ("sin(x)^2", "cos(x)^2"),
        ("sin(2*x)", "sin(x)*cos(x)"),
        ("cos(2*x)", "2*cos(x) - 1"),
        ("tan(x)", "cos(x)/sin(x)"),
        ("sin(x)", "cos(x)"),
        ("sqrt(8)", "2*sqrt(3)"),
        ("sqrt(2)", "1.41"),
        ("pi", "3.14"),
        ("1/3", "0.33"),
        ("ln(2)+ln(3)", "ln(5)"),
        ("exp(x)", "exp(2*x)"),
        ("x^2", "2*x"),
        ("(x+1)^2", "x^2+1"),
        ("2^x", "2*x"),
        ("ln(x^2)", "ln(x)"),
        ("sqrt(x^2)", "-x"),
        ("1/(x+1)", "1/x + 1"),
        ("sin(x+y)", "sin(x)+sin(y)"),
        ("(a+b)^2", "a^2+b^2"),
        ("x^3", "3*x"),
    ]
    for a in range(2, 12):
        pairs.append((f"{a}*x + {a}", f"{a}*x + {a+1}"))
    pairs += [
        ("n^2", "n^2+1"),
        ("2*n-1", "2*n+1"),
        ("x/2", "2/x"),
        ("exp(2)", "2*exp(1)+1"),
        ("cos(x)^2", "1-sin(x)"),
        ("sqrt(3)", "1.7"),
        ("log(100)", "3"),
        ("x^2-4", "(x-2)^2"),
        ("1+1", "3"),
        ("sin(pi/6)", "1"),
    ]
    return pairs


UNPARSEABLE = [
    "x +* 2", "((x+1)", "x^^2", "根号2", "二分之一", "x +", "*x",
    "sin(", "x..2", "答案是2",
]


def main() -> int:
    env = dict(os.environ, COSMO_SYMPY_PORT=str(PORT))
    proc = subprocess.Popen(
        [sys.executable, os.path.join(ROOT, "server", "sympy_service.py")],
        env=env, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True,
    )
    try:
        for _ in range(50):
            try:
                with urllib.request.urlopen(BASE + "/health", timeout=2) as r:
                    health = json.loads(r.read().decode())
                break
            except Exception:
                time.sleep(0.2)
        else:
            print("SERVICE FAILED TO START")
            return 1

        records = {"health": health, "invalid_variants": [], "grade_pairs": []}

        intercepted = 0
        for name, payload in INVALID_VARIANTS:
            code, body = post("/verify", payload)
            ok = not (code == 200 and body.get("status") == "passed")
            intercepted += ok
            records["invalid_variants"].append(
                {"name": name, "http": code, "status": body.get("status"),
                 "error_code": body.get("error_code"), "intercepted": ok})
            print(f"INVALID {name}: http={code} status={body.get('status')} intercepted={ok}")

        eq = equivalent_pairs()
        ne = nonequivalent_pairs()
        assert len(eq) == 50, len(eq)
        assert len(ne) == 50, len(ne)

        def grade(student, expected):
            code, body = post("/grade", {
                "student_answer": student,
                "expected_answer_sympy": expected,
                "symbols": ["x", "n", "a", "b", "y"],
            })
            return code, body.get("verdict"), body.get("error_code")

        stats = {"eq_correct": 0, "eq_incorrect": 0, "eq_uncertain": 0,
                 "ne_correct": 0, "ne_incorrect": 0, "ne_uncertain": 0,
                 "unp_uncertain": 0, "unp_incorrect": 0, "unp_correct": 0}
        for student, expected in eq:
            code, verdict, err = grade(student, expected)
            stats[f"eq_{verdict}"] = stats.get(f"eq_{verdict}", 0) + 1
            records["grade_pairs"].append(
                {"kind": "equivalent", "student": student, "expected": expected,
                 "http": code, "verdict": verdict, "error_code": err})
        for student, expected in ne:
            code, verdict, err = grade(student, expected)
            stats[f"ne_{verdict}"] = stats.get(f"ne_{verdict}", 0) + 1
            records["grade_pairs"].append(
                {"kind": "nonequivalent", "student": student, "expected": expected,
                 "http": code, "verdict": verdict, "error_code": err})
        for student in UNPARSEABLE:
            code, verdict, err = grade(student, "2*x + 1")
            stats[f"unp_{verdict}"] = stats.get(f"unp_{verdict}", 0) + 1
            records["grade_pairs"].append(
                {"kind": "unparseable", "student": student, "expected": "2*x + 1",
                 "http": code, "verdict": verdict, "error_code": err})

        certain = (stats["eq_correct"] + stats["eq_incorrect"]
                   + stats["ne_correct"] + stats["ne_incorrect"])
        summary = {
            "invalid_variants_total": len(INVALID_VARIANTS),
            "invalid_intercepted": intercepted,
            "invalid_intercept_rate": intercepted / len(INVALID_VARIANTS),
            **stats,
            "equivalent_correct_rate": stats["eq_correct"] / 50,
            "nonequivalent_incorrect_rate": stats["ne_incorrect"] / 50,
            "certain_accuracy": (stats["eq_correct"] + stats["ne_incorrect"]) / certain if certain else None,
            "uncertain_rate_decidable": (stats["eq_uncertain"] + stats["ne_uncertain"]) / 100,
            "unparseable_uncertain_rate": stats["unp_uncertain"] / len(UNPARSEABLE),
        }
        records["summary"] = summary
        print(json.dumps(summary, ensure_ascii=False, indent=2))
        os.makedirs(EVIDENCE, exist_ok=True)
        with open(os.path.join(EVIDENCE, "01-sympy-acceptance.json"), "w") as f:
            json.dump(records, f, ensure_ascii=False, indent=2)
        return 0
    finally:
        proc.terminate()
        try:
            proc.wait(timeout=5)
        except Exception:
            proc.kill()


if __name__ == "__main__":
    raise SystemExit(main())
