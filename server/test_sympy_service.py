#!/usr/bin/env python3
"""Unit and local HTTP integration tests for server/sympy_service.py."""

from __future__ import annotations

import json
import os
import sys
import threading
import unittest
import urllib.error
import urllib.request
from typing import Any, Dict, Tuple

import sympy

# Ensure server/ directory is importable regardless of cwd
SERVER_DIR = os.path.dirname(os.path.abspath(__file__))
if SERVER_DIR not in sys.path:
    sys.path.insert(0, SERVER_DIR)

import sympy_service as svc  # noqa: E402


class TestSympyServiceFunctions(unittest.TestCase):
    """Direct function-layer tests for verification, grading, security, and timeout."""

    def test_01_health_info_reports_real_sympy_version(self) -> None:
        info = svc.get_health_info()
        self.assertEqual(info["status"], "ok")
        self.assertEqual(info["sympy_version"], sympy.__version__)
        self.assertEqual(info["engine_version"], f"sympy-{sympy.__version__}")
        self.assertEqual(info["host"], "127.0.0.1")
        self.assertEqual(info["port"], 8765)

    def test_02_derivative_correct_passed(self) -> None:
        code, body = svc.verify_spec(
            {
                "verification_spec": {
                    "task_type": "derivative",
                    "symbols": ["x"],
                    "expr": "x^3 + 2*x^2 - 5*x + 1",
                    "expected_answer_sympy": "3*x^2 + 4*x - 5",
                    "constraints": [],
                    "level": "A",
                }
            }
        )
        self.assertEqual(code, 200)
        self.assertEqual(body["status"], "passed")
        self.assertEqual(body["level"], "A")
        self.assertEqual(body["engine_version"], f"sympy-{sympy.__version__}")
        self.assertIsNone(body["error_code"])
        self.assertTrue(body["checks_detail"]["symbolic_equal"])
        self.assertTrue(body["checks_detail"]["numeric_cross_check"]["passed"])
        self.assertGreaterEqual(body["latency_ms"], 0.0)

    def test_03_derivative_at_point_passed(self) -> None:
        code, body = svc.verify_spec(
            {
                "verification_spec": {
                    "task_type": "derivative_at_point",
                    "symbols": ["x"],
                    "expr": "exp(2*x) + 3*ln(x)",
                    "expected_answer_sympy": "2*exp(2) + 3",
                    "constraints": ["x > 0", "x == 1"],
                    "level": "A",
                    "params": {"x": 1},
                }
            }
        )
        self.assertEqual(code, 200)
        self.assertEqual(body["status"], "passed")
        self.assertTrue(body["checks_detail"]["symbolic_equal"])

    def test_04_derivative_wrong_intercepted(self) -> None:
        code, body = svc.verify_spec(
            {
                "verification_spec": {
                    "task_type": "derivative",
                    "symbols": ["x"],
                    "expr": "x^3 + 2*x^2 - 5*x + 1",
                    "expected_answer_sympy": "3*x^2 + 2*x - 5",  # Wrong coefficient (2 instead of 4)
                    "constraints": [],
                    "level": "A",
                }
            }
        )
        self.assertEqual(code, 200)
        self.assertEqual(body["status"], "failed")
        self.assertFalse(body["checks_detail"]["numeric_cross_check"]["passed"])
        self.assertIsNotNone(body["checks_detail"]["numeric_cross_check"]["counterexample"])

    def test_05_expr_equivalence_radical_shorthand_passed(self) -> None:
        """Equivalent radicals: 4sqrt6/3 vs 4sqrt2/sqrt3."""
        code, body = svc.verify_spec(
            {
                "verification_spec": {
                    "task_type": "expr_equivalence",
                    "symbols": [],
                    "expr": "4sqrt6/3",
                    "expected_answer_sympy": "4sqrt2/sqrt3",
                    "constraints": [],
                    "level": "A",
                }
            }
        )
        self.assertEqual(code, 200)
        self.assertEqual(body["status"], "passed")
        self.assertTrue(body["checks_detail"]["symbolic_equal"])
        self.assertTrue(body["checks_detail"]["numeric_cross_check"]["passed"])

    def test_06_grade_equivalent_radicals_and_trig_correct(self) -> None:
        code, body = svc.grade_answer(
            {
                "student_answer": "4sqrt2/sqrt3",
                "expected_answer_sympy": "4sqrt6/3",
                "symbols": [],
            }
        )
        self.assertEqual(code, 200)
        self.assertEqual(body["verdict"], "correct")
        self.assertEqual(body["grade_source"], "sympy_a")
        self.assertTrue(body["is_certain"])
        self.assertIsNone(body["error_code"])

        # Trigonometric identity equivalence
        code2, body2 = svc.grade_answer(
            {
                "student_answer": "1 - cos(x)^2",
                "expected_answer_sympy": "sin(x)**2",
                "symbols": ["x"],
            }
        )
        self.assertEqual(code2, 200)
        self.assertEqual(body2["verdict"], "correct")
        self.assertTrue(body2["is_certain"])

    def test_07_grade_non_equivalent_incorrect(self) -> None:
        code, body = svc.grade_answer(
            {
                "student_answer": "4sqrt6/5",
                "expected_answer_sympy": "4sqrt6/3",
                "symbols": [],
            }
        )
        self.assertEqual(code, 200)
        self.assertEqual(body["verdict"], "incorrect")
        self.assertEqual(body["grade_source"], "sympy_a")
        self.assertTrue(body["is_certain"])

        code2, body2 = svc.grade_answer(
            {
                "student_answer": "2*x + 3",
                "expected_answer_sympy": "2*x + 1",
                "symbols": ["x"],
            }
        )
        self.assertEqual(code2, 200)
        self.assertEqual(body2["verdict"], "incorrect")

    def test_08_grade_parse_failure_must_be_uncertain_never_incorrect(self) -> None:
        bad_inputs = [
            "大概等于3吧",
            "sin(",
            "2*x +* 1",
            "unknownfunc(x) + 1",
            "hello_world",
            "   ",
        ]
        for student_input in bad_inputs:
            with self.subTest(student_input=student_input):
                code, body = svc.grade_answer(
                    {
                        "student_answer": student_input,
                        "expected_answer_sympy": "2*x + 1",
                        "symbols": ["x"],
                    }
                )
                self.assertEqual(code, 200)
                self.assertEqual(
                    body["verdict"],
                    "uncertain",
                    f"Parse failure for {student_input!r} must NEVER return incorrect!",
                )
                self.assertFalse(body["is_certain"])
                self.assertEqual(body["grade_source"], "self_checked_fallback")
                self.assertIsNotNone(body["error_code"])

    def test_09_dangerous_inputs_rejected(self) -> None:
        dangerous_payloads = [
            "__import__('os').system('echo pwn')",
            "x.__class__.__base__.__subclasses__()",
            "open('/etc/passwd').read()",
            "eval('1+1')",
            "exec('import os')",
            "(lambda y: y)(2)",
            "os.system('id')",
            "getattr(x, '__dict__')",
        ]
        for payload in dangerous_payloads:
            with self.subTest(payload=payload):
                code_v, body_v = svc.verify_spec(
                    {
                        "verification_spec": {
                            "task_type": "expr_equivalence",
                            "symbols": ["x"],
                            "expr": payload,
                            "expected_answer_sympy": "1",
                            "constraints": [],
                            "level": "A",
                        }
                    }
                )
                self.assertEqual(code_v, 403)
                self.assertEqual(body_v["status"], "failed")
                self.assertEqual(body_v["error_code"], "UNSAFE_EXPRESSION")

                code_g, body_g = svc.grade_answer(
                    {
                        "student_answer": payload,
                        "expected_answer_sympy": "1",
                        "symbols": ["x"],
                    }
                )
                self.assertEqual(code_g, 403)
                self.assertEqual(body_g["verdict"], "uncertain")
                self.assertEqual(body_g["error_code"], "UNSAFE_EXPRESSION")

    def test_10_equation_solve_passed_and_failed(self) -> None:
        # Correct quadratic solution set (order independent)
        code, body = svc.verify_spec(
            {
                "verification_spec": {
                    "task_type": "equation_solve",
                    "symbols": ["x"],
                    "expr": "x^2 - x - 2 = 0",
                    "expected_answer_sympy": "[2, -1]",
                    "constraints": [],
                    "level": "A",
                }
            }
        )
        self.assertEqual(code, 200)
        self.assertEqual(body["status"], "passed")
        self.assertTrue(body["checks_detail"]["all_substitutions_valid"])

        # With domain constraint x > 0 filtering out x = -1
        code_dom, body_dom = svc.verify_spec(
            {
                "verification_spec": {
                    "task_type": "equation_solve",
                    "symbols": ["x"],
                    "expr": "x^2 - x - 2 = 0",
                    "expected_answer_sympy": "{2}",
                    "constraints": ["x > 0"],
                    "level": "A",
                }
            }
        )
        self.assertEqual(code_dom, 200)
        self.assertEqual(body_dom["status"], "passed")

        # Missing root must fail
        code_bad, body_bad = svc.verify_spec(
            {
                "verification_spec": {
                    "task_type": "equation_solve",
                    "symbols": ["x"],
                    "expr": "x^2 - x - 2 = 0",
                    "expected_answer_sympy": "[2]",
                    "constraints": [],
                    "level": "A",
                }
            }
        )
        self.assertEqual(code_bad, 200)
        self.assertEqual(body_bad["status"], "failed")

    def test_11_sequence_sum_passed_and_boundary_trap_caught(self) -> None:
        # Arithmetic sequence a_n = 2n - 1 -> S_n = n^2 (n=1,2,3 all pass)
        code, body = svc.verify_spec(
            {
                "verification_spec": {
                    "task_type": "sequence_sum",
                    "symbols": ["n"],
                    "expr": "2*n - 1",
                    "expected_answer_sympy": "n^2",
                    "constraints": [],
                    "level": "A",
                }
            }
        )
        self.assertEqual(code, 200)
        self.assertEqual(body["status"], "passed")
        b = body["checks_detail"]["boundary_checks_1_2_3"]
        self.assertTrue(b["n=1"]["passed"])
        self.assertTrue(b["n=2"]["passed"])
        self.assertTrue(b["n=3"]["passed"])
        self.assertTrue(body["checks_detail"]["boundaries_1_2_3_passed"])

        # Constant offset trap: S_n = n^2 + 1 has S_n - S_{n-1} == 2n - 1,
        # BUT fails n=1,2,3 boundary check (S_1 = 2 != a_1 = 1)!
        code_trap, body_trap = svc.verify_spec(
            {
                "verification_spec": {
                    "task_type": "sequence_sum",
                    "symbols": ["n"],
                    "expr": "2*n - 1",
                    "expected_answer_sympy": "n^2 + 1",
                    "constraints": [],
                    "level": "A",
                }
            }
        )
        self.assertEqual(code_trap, 200)
        self.assertEqual(body_trap["status"], "failed")
        self.assertFalse(body_trap["checks_detail"]["boundaries_1_2_3_passed"])
        self.assertFalse(body_trap["checks_detail"]["boundary_checks_1_2_3"]["n=1"]["passed"])

    def test_12_numeric_tolerance_level_b(self) -> None:
        # Within tolerance (1e-4)
        code_ok, body_ok = svc.verify_spec(
            {
                "verification_spec": {
                    "task_type": "numeric_tolerance",
                    "symbols": [],
                    "expr": "pi",
                    "expected_answer_sympy": "3.14159",
                    "constraints": [],
                    "level": "B",
                    "tolerance": 1e-4,
                }
            }
        )
        self.assertEqual(code_ok, 200)
        self.assertEqual(body_ok["level"], "B")
        self.assertEqual(body_ok["status"], "passed")
        self.assertTrue(body_ok["checks_detail"]["within_tolerance"])

        # Outside tolerance (1e-6)
        code_fail, body_fail = svc.verify_spec(
            {
                "verification_spec": {
                    "task_type": "numeric_tolerance",
                    "symbols": [],
                    "expr": "pi",
                    "expected_answer_sympy": "3.14",
                    "constraints": [],
                    "level": "B",
                    "tolerance": 1e-4,
                }
            }
        )
        self.assertEqual(code_fail, 200)
        self.assertEqual(body_fail["level"], "B")
        self.assertEqual(body_fail["status"], "failed")
        self.assertFalse(body_fail["checks_detail"]["within_tolerance"])

    def test_13_expression_too_long_rejected(self) -> None:
        long_expr = " + ".join(["x"] * 300)  # > 500 chars
        self.assertGreater(len(long_expr), svc.MAX_EXPR_LENGTH)

        code_v, body_v = svc.verify_spec(
            {
                "verification_spec": {
                    "task_type": "expr_equivalence",
                    "symbols": ["x"],
                    "expr": long_expr,
                    "expected_answer_sympy": "300*x",
                    "constraints": [],
                    "level": "A",
                }
            }
        )
        self.assertEqual(code_v, 400)
        self.assertEqual(body_v["status"], "failed")
        self.assertEqual(body_v["error_code"], "EXPR_TOO_LONG")

        code_g, body_g = svc.grade_answer(
            {
                "student_answer": long_expr,
                "expected_answer_sympy": "300*x",
                "symbols": ["x"],
            }
        )
        self.assertEqual(code_g, 400)
        self.assertEqual(body_g["verdict"], "uncertain")
        self.assertEqual(body_g["error_code"], "EXPR_TOO_LONG")

    def test_14_timeout_protection_triggers_cleanly(self) -> None:
        # Heavy multivariate expansion + simplification with tight timeout
        heavy_expr = "(x + y + z + 1)^18 - (x + y + z + 1)^17*(x + y + z + 1)"
        code, body = svc.verify_spec(
            {
                "verification_spec": {
                    "task_type": "expr_equivalence",
                    "symbols": ["x", "y", "z"],
                    "expr": heavy_expr,
                    "expected_answer_sympy": "sin(x + y + z)^12 + cos(x + y + z)^12",
                    "constraints": [],
                    "level": "A",
                }
            },
            timeout_seconds=0.02,
        )
        self.assertEqual(code, 408)
        self.assertEqual(body["status"], "timeout")
        self.assertEqual(body["error_code"], "TIMEOUT")


class TestSympyServiceHTTP(unittest.TestCase):
    """End-to-end tests against a real local 127.0.0.1 HTTP server instance."""

    server: svc.SympyHTTPServer
    thread: threading.Thread
    base_url: str

    @classmethod
    def setUpClass(cls) -> None:
        os.environ["COSMO_SYMPY_QUIET"] = "1"
        # Port 0 lets OS assign an ephemeral free loopback port
        cls.server = svc.create_server(port=0, timeout_seconds=2.0)
        cls.base_url = f"http://{cls.server.bind_host}:{cls.server.server_port}"
        cls.thread = threading.Thread(target=cls.server.serve_forever, daemon=True)
        cls.thread.start()

    @classmethod
    def tearDownClass(cls) -> None:
        cls.server.shutdown()
        cls.server.server_close()
        cls.thread.join(timeout=2.0)

    def _request_json(
        self,
        method: str,
        path: str,
        payload: Dict[str, Any] | None = None,
    ) -> Tuple[int, Dict[str, Any]]:
        url = f"{self.base_url}{path}"
        data = None
        headers = {}
        if payload is not None:
            data = json.dumps(payload).encode("utf-8")
            headers["Content-Type"] = "application/json"
        req = urllib.request.Request(url, data=data, headers=headers, method=method)
        try:
            with urllib.request.urlopen(req, timeout=5.0) as resp:
                return resp.status, json.loads(resp.read().decode("utf-8"))
        except urllib.error.HTTPError as err:
            raw = err.read().decode("utf-8")
            return err.code, json.loads(raw)

    def test_15_http_health_endpoint(self) -> None:
        self.assertEqual(self.server.bind_host, "127.0.0.1")
        status, body = self._request_json("GET", "/health")
        self.assertEqual(status, 200)
        self.assertEqual(body["status"], "ok")
        self.assertEqual(body["sympy_version"], sympy.__version__)
        self.assertEqual(body["engine_version"], f"sympy-{sympy.__version__}")
        self.assertEqual(body["host"], "127.0.0.1")

    def test_16_http_verify_endpoint_derivative_and_equivalence(self) -> None:
        status, body = self._request_json(
            "POST",
            "/verify",
            {
                "verification_spec": {
                    "task_type": "derivative",
                    "symbols": ["x"],
                    "expr": "sin(2*x) + x^2",
                    "expected_answer_sympy": "2*cos(2*x) + 2*x",
                    "constraints": [],
                    "level": "A",
                }
            },
        )
        self.assertEqual(status, 200)
        self.assertEqual(body["status"], "passed")
        self.assertEqual(body["engine_version"], f"sympy-{sympy.__version__}")
        self.assertIsNone(body["error_code"])

    def test_17_http_grade_endpoint_correct_incorrect_uncertain(self) -> None:
        # Correct equivalent radical expression
        s1, b1 = self._request_json(
            "POST",
            "/grade",
            {
                "student_answer": "4sqrt6/3",
                "expected_answer_sympy": "4sqrt2/sqrt3",
                "symbols": [],
            },
        )
        self.assertEqual(s1, 200)
        self.assertEqual(b1["verdict"], "correct")

        # Incorrect expression
        s2, b2 = self._request_json(
            "POST",
            "/grade",
            {
                "student_answer": "x^2 + 2*x + 2",
                "expected_answer_sympy": "(x + 1)^2",
                "symbols": ["x"],
            },
        )
        self.assertEqual(s2, 200)
        self.assertEqual(b2["verdict"], "incorrect")

        # Parse failure -> strictly uncertain
        s3, b3 = self._request_json(
            "POST",
            "/grade",
            {
                "student_answer": "这题我不会算",
                "expected_answer_sympy": "(x + 1)^2",
                "symbols": ["x"],
            },
        )
        self.assertEqual(s3, 200)
        self.assertEqual(b3["verdict"], "uncertain")
        self.assertFalse(b3["is_certain"])

    def test_18_http_unsafe_input_rejected(self) -> None:
        status, body = self._request_json(
            "POST",
            "/verify",
            {
                "verification_spec": {
                    "task_type": "expr_equivalence",
                    "symbols": ["x"],
                    "expr": "__import__('os').popen('ls').read()",
                    "expected_answer_sympy": "0",
                    "constraints": [],
                    "level": "A",
                }
            },
        )
        self.assertEqual(status, 403)
        self.assertEqual(body["status"], "failed")
        self.assertEqual(body["error_code"], "UNSAFE_EXPRESSION")

    def test_19_domain_four_state_fraction_and_radical(self) -> None:
        """Phase 2B Module C: four-state domain grading for fraction and radical families."""
        # Equal domain + equivalent -> correct, no domain_warning
        c1, b1 = svc.grade_answer(
            {
                "student_answer": "(x^3 + x)/(x^2 + 1)",
                "expected_answer_sympy": "x",
                "symbols": ["x"],
            }
        )
        self.assertEqual(c1, 200)
        self.assertEqual(b1["verdict"], "correct")
        self.assertIsNone(b1["domain_warning"])

        c2, b2 = svc.grade_answer(
            {
                "student_answer": "sqrt(x^2 + 2*x + 1)",
                "expected_answer_sympy": "abs(x + 1)",
                "symbols": ["x"],
            }
        )
        self.assertEqual(c2, 200)
        self.assertEqual(b2["verdict"], "correct")
        self.assertIsNone(b2["domain_warning"])

        # Expanded domain -> correct + domain_warning
        c3, b3 = svc.grade_answer(
            {
                "student_answer": "(x^2 - 4)/(x - 2)",
                "expected_answer_sympy": "x + 2",
                "symbols": ["x"],
            }
        )
        self.assertEqual(c3, 200)
        self.assertEqual(b3["verdict"], "correct")
        self.assertIsNotNone(b3["domain_warning"])
        self.assertEqual(b3["domain_warning"]["type"], "domain_expanded")
        self.assertIn("2", b3["domain_warning"]["message"])

        c4, b4 = svc.grade_answer(
            {
                "student_answer": "sqrt(x - 1)*sqrt(x + 1)",
                "expected_answer_sympy": "sqrt(x^2 - 1)",
                "symbols": ["x"],
            }
        )
        self.assertEqual(c4, 200)
        self.assertEqual(b4["verdict"], "correct")
        self.assertIsNotNone(b4["domain_warning"])
        self.assertEqual(b4["domain_warning"]["type"], "domain_expanded")

        # Narrowed domain or value mismatch -> incorrect, no domain_warning
        for stu, exp in (
            ("x^2 + 1", "(x^3 + x)/x"),
            ("sqrt(x^2)", "x"),
            ("sqrt(x/(x - 1))", "sqrt(x)/sqrt(x - 1)"),
        ):
            with self.subTest(stu=stu, exp=exp):
                code, body = svc.grade_answer(
                    {
                        "student_answer": stu,
                        "expected_answer_sympy": exp,
                        "symbols": ["x"],
                    }
                )
                self.assertEqual(code, 200)
                self.assertEqual(body["verdict"], "incorrect")
                self.assertIsNone(body["domain_warning"])

    def test_20_domain_ln_exp_contrast(self) -> None:
        """Explicit §2.3 / §5.1 contrast: ln(exp(x))=correct vs exp(ln(x))=correct+warning."""
        c1, b1 = svc.grade_answer(
            {
                "student_answer": "ln(exp(x))",
                "expected_answer_sympy": "x",
                "symbols": ["x"],
            }
        )
        self.assertEqual(c1, 200)
        self.assertEqual(b1["verdict"], "correct")
        self.assertIsNone(b1["domain_warning"])

        c2, b2 = svc.grade_answer(
            {
                "student_answer": "exp(ln(x))",
                "expected_answer_sympy": "x",
                "symbols": ["x"],
            }
        )
        self.assertEqual(c2, 200)
        self.assertEqual(b2["verdict"], "correct")
        self.assertIsNotNone(b2["domain_warning"])
        self.assertEqual(b2["domain_warning"]["type"], "domain_expanded")
        self.assertIn("x > 0", b2["domain_warning"]["message"])

        c3, b3 = svc.grade_answer(
            {
                "student_answer": "ln(x^2)",
                "expected_answer_sympy": "2*ln(x)",
                "symbols": ["x"],
            }
        )
        self.assertEqual(c3, 200)
        self.assertEqual(b3["verdict"], "incorrect")
        self.assertIsNone(b3["domain_warning"])

    def test_21_domain_trig_and_abs(self) -> None:
        """Trig and absolute-value domain equivalence, warning, and narrowing."""
        for stu, exp, want_verdict, want_warn in (
            ("tan(atan(x))", "x", "correct", False),
            ("1 + tan(x)^2", "1/cos(x)^2", "correct", False),
            ("tan(x)*cos(x)", "sin(x)", "correct", True),
            ("sin(asin(x))", "x", "correct", True),
            ("(1 - cos(x)^2)/sin(x)", "sin(x)", "correct", True),
            ("sin(2*x)", "2*tan(x)/(1 + tan(x)^2)", "incorrect", False),
            ("abs(x - 1)/abs(x - 1)", "1", "correct", True),
            ("abs(x)/x", "1", "incorrect", False),
        ):
            with self.subTest(stu=stu, exp=exp):
                code, body = svc.grade_answer(
                    {
                        "student_answer": stu,
                        "expected_answer_sympy": exp,
                        "symbols": ["x"],
                    }
                )
                self.assertEqual(code, 200)
                self.assertEqual(body["verdict"], want_verdict)
                if want_warn:
                    self.assertIsNotNone(body["domain_warning"])
                    self.assertEqual(body["domain_warning"]["type"], "domain_expanded")
                else:
                    self.assertIsNone(body["domain_warning"])

    def test_22_domain_constraints_applied(self) -> None:
        """Explicit constraints eliminate domain expansion warning when already enforced."""
        for stu, exp, constraints in (
            ("exp(ln(x))", "x", ["x > 0"]),
            ("(x^2 - 1)/(x - 1)", "x + 1", ["x != 1"]),
            ("sqrt(x^2)", "x", ["x > 0"]),
        ):
            with self.subTest(stu=stu, constraints=constraints):
                code, body = svc.grade_answer(
                    {
                        "student_answer": stu,
                        "expected_answer_sympy": exp,
                        "symbols": ["x"],
                        "constraints": constraints,
                    }
                )
                self.assertEqual(code, 200)
                self.assertEqual(body["verdict"], "correct")
                self.assertIsNone(body["domain_warning"])

    def test_23_domain_check_rollback_switch(self) -> None:
        """Disabling enable_domain_check cleanly reverts to 2A grading behavior."""
        code, body = svc.grade_answer(
            {
                "student_answer": "(x^2 - 1)/(x - 1)",
                "expected_answer_sympy": "x + 1",
                "symbols": ["x"],
                "enable_domain_check": False,
            }
        )
        self.assertEqual(code, 200)
        self.assertEqual(body["verdict"], "correct")
        self.assertIsNone(body["domain_warning"])
        self.assertFalse(body["checks_detail"]["domain_check_enabled"])

        health = svc.get_health_info()
        self.assertIn("domain_check_enabled", health)
        self.assertEqual(health["domain_check_version"], svc.DOMAIN_CHECK_VERSION)

    def test_24_domain_uncertain_never_misjudges(self) -> None:
        """Parametric denominator and 0^0 must degrade to uncertain, never false correct/incorrect."""
        for stu, exp, syms in (
            ("((x^2 + a)*(x - 1))/(x^2 + a)", "x - 1", ["x", "a"]),
            ("x^0", "1", ["x"]),
        ):
            with self.subTest(stu=stu, exp=exp):
                code, body = svc.grade_answer(
                    {
                        "student_answer": stu,
                        "expected_answer_sympy": exp,
                        "symbols": syms,
                    }
                )
                self.assertEqual(code, 200)
                self.assertEqual(body["verdict"], "uncertain")
                self.assertFalse(body["is_certain"])
                self.assertIsNone(body["domain_warning"])

    def test_25_http_grade_domain_warning_and_loopback_cors(self) -> None:
        """Real HTTP /grade returns domain_warning; CORS allows loopback only."""
        status, body = self._request_json(
            "POST",
            "/grade",
            {
                "student_answer": "exp(ln(x))",
                "expected_answer_sympy": "x",
                "symbols": ["x"],
            },
        )
        self.assertEqual(status, 200)
        self.assertEqual(body["verdict"], "correct")
        self.assertIsNotNone(body["domain_warning"])
        self.assertEqual(body["domain_warning"]["type"], "domain_expanded")

        # Loopback origin gets CORS header
        req_local = urllib.request.Request(
            f"{self.base_url}/grade",
            method="OPTIONS",
            headers={"Origin": "http://127.0.0.1:4173"},
        )
        with urllib.request.urlopen(req_local, timeout=5.0) as resp:
            self.assertEqual(resp.status, 204)
            self.assertEqual(
                resp.headers.get("Access-Control-Allow-Origin"),
                "http://127.0.0.1:4173",
            )

        # Non-loopback origin must NOT get CORS header
        req_ext = urllib.request.Request(
            f"{self.base_url}/grade",
            method="OPTIONS",
            headers={"Origin": "https://evil.example.com"},
        )
        with urllib.request.urlopen(req_ext, timeout=5.0) as resp:
            self.assertEqual(resp.status, 204)
            self.assertIsNone(resp.headers.get("Access-Control-Allow-Origin"))

    def test_26_module_d_bare_log_dual_base_disambiguation(self) -> None:
        """Module D: bare 1-arg log() degrades to uncertain when base e vs 10 disagree, stays definite when both agree."""
        # Disagree between ln and lg -> uncertain
        for stu, exp in (("log(x)", "ln(x)"), ("log(10)", "1")):
            with self.subTest(stu=stu, exp=exp):
                code, body = svc.grade_answer(
                    {"student_answer": stu, "expected_answer_sympy": exp, "symbols": ["x"]}
                )
                self.assertEqual(code, 200)
                self.assertEqual(body["verdict"], "uncertain")
                self.assertEqual(body["error_code"], "LOG_BASE_AMBIGUOUS")

        # Both ln(100)!=3 and log10(100)=2!=3 -> genuinely incorrect (REG-097)
        c_neq, b_neq = svc.grade_answer(
            {"student_answer": "log(100)", "expected_answer_sympy": "3", "symbols": ["x"]}
        )
        self.assertEqual(c_neq, 200)
        self.assertEqual(b_neq["verdict"], "incorrect")

        # Both ln(1)==0 and log10(1)==0 -> genuinely correct
        c_eq, b_eq = svc.grade_answer(
            {"student_answer": "log(1)", "expected_answer_sympy": "0", "symbols": ["x"]}
        )
        self.assertEqual(c_eq, 200)
        self.assertEqual(b_eq["verdict"], "correct")

    def test_27_module_d_odd_fractional_root_and_complex_cancellation_guard(self) -> None:
        """Module D: ((x-1)^3)^(1/3) and sqrt(a-x)*sqrt(a+x) degrade cleanly to uncertain."""
        for stu, exp, syms in (
            ("((x - 1)^3)^(1/3)", "x - 1", ["x"]),
            ("x^(1/3)", "cbrt(x)", ["x"]),
            ("sqrt(a - x)*sqrt(a + x)", "sqrt(a^2 - x^2)", ["a", "x"]),
        ):
            with self.subTest(stu=stu, exp=exp):
                code, body = svc.grade_answer(
                    {"student_answer": stu, "expected_answer_sympy": exp, "symbols": syms}
                )
                self.assertEqual(code, 200)
                self.assertEqual(body["verdict"], "uncertain")
                self.assertIsNone(body["domain_warning"])

    def test_28_module_d_parametric_regime_ambiguity_vs_true_errors(self) -> None:
        """Module D: unconstrained parameter regime ambiguity -> uncertain; true errors and primary-var errors -> incorrect."""
        # Conditional parameter identities without constraints -> uncertain
        for stu, exp, syms in (
            ("sqrt(a^2)", "a", ["a"]),
            ("sqrt(a^2*(x^2 + 1))", "a*sqrt(x^2 + 1)", ["a", "x"]),
            ("abs(a - b)", "a - b", ["a", "b"]),
            ("Max(a, b)", "a", ["a", "b"]),
            ("abs(x^2 + k)", "x^2 + k", ["x", "k"]),
            ("Max(x^2 + c, 0)", "x^2 + c", ["x", "c"]),
            ("floor(x + m)", "floor(x) + m", ["x", "m"]),
            ("Min(sin(x), k)", "sin(x)", ["x", "k"]),
            ("abs(sin(x) + c)", "sin(x) + c", ["x", "c"]),
        ):
            with self.subTest(kind="uncertain", stu=stu, exp=exp):
                code, body = svc.grade_answer(
                    {"student_answer": stu, "expected_answer_sympy": exp, "symbols": syms}
                )
                self.assertEqual(code, 200)
                self.assertEqual(body["verdict"], "uncertain")

        # Genuinely wrong formulas even with parameters, plus primary-variable errors -> MUST stay incorrect
        for stu, exp, syms, constraints in (
            ("sqrt(x^2)", "x", ["x"], []),
            ("sqrt(a^2)", "a", ["a"], ["a < 0"]),
            ("(a + b)^2 - a^2", "b^2", ["a", "b"], []),
            ("abs(a + 1)", "a + 2", ["a"], []),
            ("Max(a, b)", "a + 1", ["a", "b"], []),
            ("floor(x + m)", "floor(x) + m + 1", ["x", "m"], []),
        ):
            with self.subTest(kind="incorrect", stu=stu, exp=exp, constraints=constraints):
                code, body = svc.grade_answer(
                    {
                        "student_answer": stu,
                        "expected_answer_sympy": exp,
                        "symbols": syms,
                        "constraints": constraints,
                    }
                )
                self.assertEqual(code, 200)
                self.assertEqual(body["verdict"], "incorrect")

    def test_29_module_d_nested_radical_max_min_and_floor_integer_counterexample(self) -> None:
        """Module D: nested radical & Max+Min proven correct; floor(x)+floor(-x)=-1 caught at integer point."""
        c1, b1 = svc.grade_answer(
            {
                "student_answer": "sqrt(x + 2*sqrt(x - 1))",
                "expected_answer_sympy": "sqrt(x - 1) + 1",
                "symbols": ["x"],
            }
        )
        self.assertEqual(c1, 200)
        self.assertEqual(b1["verdict"], "correct")
        self.assertIsNone(b1["domain_warning"])

        c2, b2 = svc.grade_answer(
            {
                "student_answer": "Max(x, y) + Min(x, y)",
                "expected_answer_sympy": "x + y",
                "symbols": ["x", "y"],
            }
        )
        self.assertEqual(c2, 200)
        self.assertEqual(b2["verdict"], "correct")

        c3, b3 = svc.grade_answer(
            {
                "student_answer": "floor(x) + floor(-x)",
                "expected_answer_sympy": "-1",
                "symbols": ["x"],
            }
        )
        self.assertEqual(c3, 200)
        self.assertEqual(b3["verdict"], "incorrect")


if __name__ == "__main__":
    unittest.main(verbosity=2)
