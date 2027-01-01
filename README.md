# COSMO — Wrong-Problem Variant Assistant (COSMO AI Learning Lab)

> **One-Sentence Positioning**: COSMO is a high-school mathematics wrong-problem variant assistant built as the first step toward **COSMO AI Learning Lab**—an extensible learning lab starting with high-school math and expanding gradually across subjects, learning systems, and agent capabilities; Cosmo Hacks 2026 is a milestone opportunity rather than the final goal.
>
> **Non-Production Status**: COSMO 3.0 is currently a **local-first, non-production prototype & research submission build**. Production cloud deployment, real external AI/LLM integration, real OCR integration, cloud-hosted SymPy, and production cloud database wiring are **NOT live / NOT deployed**.

---

## 1. Competition Information

| Field | Value |
| :--- | :--- |
| **Hackathon** | Cosmo Hacks 2026 (*Theme: Tech for Student & Community Life*) |
| **Track / Division** | Middle & High School Division (Ages 13–18) |
| **Team Format** | Solo |
| **Author (Public Handle)** | `ren23867541` |
| **Public Git Init Date** | `2026-12-31` BJT *(clean public repository initialized in real time under G-PUB-3; no backdated commits)* |
| **Public Repository** | Pending public repository approval & creation *(G-PUB-6)* |
| **Devpost Submission** | Pending Devpost submission after all compliance gates pass *(G-SUB-1)* |
| **Demo Video (2–3 min)** | Pending demo hosting & privacy review *(G-PRV-2)* |
| **Submission Snapshot Date** | Pending final submission *(target: 2027-01-18 evening BJT; official deadline: 2027-01-19 06:00 BJT / 2027-01-18 16:00 CST)* |

---

## 2. What COSMO Does (Verified Local Core Loop)

COSMO helps high-school math students turn mistakes into verified, structured practice instead of passively re-reading old problems:

- **Home (Due Review Queue)**: Surfaces up to 5 actually due wrong problems (`next_review_at <= now`) with an explicit honesty footer summarizing real two-dimensional topic coverage and unconnected boundaries.
- **Core (Wrong-Problem Intake & Local Rule Diagnosis)**: Captures high-school math wrong problems with KaTeX math shortcuts, topic taxonomy tagging (16 core sub-topics across Derivatives, Trigonometry, Sequences, and Conic Sections + 1 fallback bucket), local browser-only image preview (**no real OCR**), and deterministic local rule-based error diagnosis (`本地规则诊断·非AI`) that never overwrites user-edited error categories.
- **Lab (L1–L4 Rule-Based Variant Practice & 4-State Domain-Aware Grading)**: Generates L1–L4 practice variants using local deterministic parameterized templates (`规则生成·非AI模型`), renders formulas via KaTeX, and supports optional **local Python SymPy** (`127.0.0.1:8765`) symbolic verification and 4-state real-domain grading (`correct` / `correct + domain warning` / `incorrect` / `uncertain`). When SymPy is offline or an expression cannot be reliably decided, COSMO explicitly displays unverified / `uncertain` fallback status (`self_checked_fallback`) and returns `uncertain` for guided self-check rather than issuing a false verdict.
- **Knowledge (Conservative Mastery Tracking & Archive)**: Tracks topic mastery using conservative anti-grinding rules (sample thresholds, cross-day `>= 18h` spacing, self-assessment cap at `待巩固`, and domain-warning non-penalty tracking), displays pure local weak-topic statistics (`纯本地统计 · 非AI分析`), and provides JSON/Markdown export plus preview-based incremental JSON import.
- **Zero-Config Local Demo Mode**: Runs out-of-the-box in the browser with no `.env` or backend credentials required, preloaded with 2 fictional demo problems in `localStorage` (`cosmo-3-phase1`).

---

## 3. Honest Disclosures (Seven Mandatory Items)

COSMO strictly separates verified local capabilities from unintegrated or non-deployed components. These seven disclosures are kept 100% consistent across this `README.md`, our Devpost submission, and our 2–3 minute demo video:

| # | Disclosure Area | Mandatory Honest Statement | Verified Implementation & Current Status |
| :---: | :--- | :--- | :--- |
| **1** | **Local Rule-Based Generation & Diagnosis (Not AI)** | Variant generation and error diagnosis are powered by **local deterministic rules and parameterized templates**, NOT by an external LLM or AI model. | Core UI explicitly labels rule output as `本地规则诊断·非AI`; Lab UI explicitly labels generated variants as `规则生成·非AI模型`; Knowledge weak-node stats explicitly display `纯本地统计 · 非AI分析`. External LLM adapters remain unconfigured ($0 budget, zero API credentials, NOT live). |
| **2** | **No Real OCR Integration** | **No real OCR service is connected.** Image upload in Core provides local browser preview only (`<= 2 MB`) and degrades gracefully to manual text/LaTeX entry. | Uploading an image triggers local browser preview and returns an honest fallback notice (`OCR 未接入`); status chips distinguish `手动录入` / `用户已确认` without claiming automated formula extraction. |
| **3** | **Local-Only SymPy Verification (`127.0.0.1`)** | The Python SymPy symbolic verification & grading service runs **locally on `127.0.0.1:8765` only**. It is **NOT cloud-deployed** and is **unavailable on physical mobile devices**. | When `VITE_SYMPY_ENDPOINT=http://127.0.0.1:8765` is configured and running locally, A-level symbolic verification (`A 级 · SymPy 表达式已验算`) and 4-state domain-aware `/grade` are active. When offline or unconfigured, the UI honestly displays `A 级 · 验算服务未连接·未验证` and falls back to `self_checked_fallback` without faking verification. |
| **4** | **Two-Dimensional Real Coverage Reporting** | Topic coverage is reported strictly in **two separate dimensions** (Generation Tier and Verification Tier) alongside **three separate headline numbers** (see Section 5). We do NOT merge them into a single coverage percentage or claim `"16/16 full coverage"`. | Independently re-verified & accepted with formal errata (`2026-12-31`, frozen): Full Parameterized `16/16`, Grade A/B `16/16` (`A: 11`, `B: 5`), Intersection `16/16` + `1` Grade C fallback (`math-other-00`). Formal errata (`phase2b-evidence/B-trig02-errata-20261231.md`): `math-trig-02` L2 = **47/48 symbolic passed + 1/48 safe `uncertain`** (`0/48 failed`, zero misgrading); we do NOT revert to `48/48`. |
| **5** | **Project Origin & Long-Term Positioning** | COSMO originated as a wrong-problem variant assistant and is positioned long-term as **COSMO AI Learning Lab**—focusing on high-school math first before gradually expanding. Cosmo Hacks 2026 is a milestone opportunity, not the final goal. | Current build delivers the local core loop, 4-state domain-aware SymPy grading, and quantified quality evidence; production cloud launch, real AI/OCR integration, production cloud data-layer wiring, and multi-subject expansion are **NOT live** and remain explicitly gated post-hackathon. |
| **6** | **Strict Pre-Event vs. In-Window Work Separation** | Pre-event conceptualization and in-window deliverables are strictly divided at the build window boundary (`2026-12-20 00:00 BJT` / `2026-12-19 10:00 CST`), as detailed in Section 4. | Only topic selection & role division occurred pre-event (`2026-12-18`, no code/prototype). All code and product iterations—including COSMO 2.0 and COSMO 3.0—were built in-window. Public Git history note included transparently in Section 4. |
| **7** | **AI Tool Usage & Human-AI Division of Labor** | **GPT**: planning & technical acceptance/review; **Muse**: coordination, task decomposition & independent re-verification; **Antigravity (Gemini)**: scoped small-chunk execution; **Ren**: project owner & final decision-maker (understands and can explain all submitted work). | **AI scope**: architecture/spec drafting, scoped code/test implementation, secret/privacy scanning scripts, and documentation drafting. **Human decision checkpoints (Ren)**: topic & product direction, solo division entry, scope/red-line approval, public repository content & privacy sign-off, demo recording & final submission approval. |

---

## 4. Project Origin & Build-Window Timeline

### Official Build Window

- **Beijing Time (UTC+8)**: `2026-12-20 00:00` – `2027-01-19 06:00 BJT`
- **Official Time (CST, UTC-6)**: `2026-12-19 10:00 CST` – `2027-01-18 16:00 CST` *(+14h offset)*

### Part A: Pre-Event Work (Before `2026-12-20 00:00 BJT` / `2026-12-19 10:00 CST`)

| Deliverable / Milestone | Date (BJT) | Status & Notes |
| :--- | :--- | :--- |
| Topic selection & conceptualization: confirmed wrong-problem variant assistant direction, decided to enter Cosmo Hacks 2026, and established GPT / Muse / Antigravity / Ren division of labor | `2026-12-18` | Conceptualization and role-division decision only; **no runnable code and no prototype pages existed**. |
| *(No other pre-event work exists)* | — | **Explicit Declaration**: Prior to `2026-12-20 00:00 BJT`, there was no COSMO code, prototype, or demoable product. |

### Part B: In-Window New Work (`2026-12-20 00:00 BJT` – `2027-01-19 06:00 BJT`)

| Deliverable / Milestone | Actual Date (BJT) | Status & Notes |
| :--- | :--- | :--- |
| Build window opens (`2026-12-19 10:00 CST`, UTC-6) | `2026-12-20 00:00` | Start of official build period. |
| Prototype v1 (initial single-file prototype) | `2026-12-20` (daytime) | Completed in-window; superseded by COSMO 2.0. |
| COSMO 2.0 single-file edition | `2026-12-20` (daytime) | Completed in-window and frozen as read-only baseline (`md5: 8ec9e7923184300207ccab5ae05ef0dd`). **COSMO 2.0 is in-window work, NOT pre-event work.** |
| COSMO 3.0 standalone project — Phase 1 (React + TS; Core / Lab / Knowledge local loop) | `2026-12-20` | Completed in-window; technically reviewed by GPT. |
| G1 Gate (local PGlite RLS, KaTeX, migration compatibility, backup drill, 390×844 mobile E2E) & isolated test-project cloud verification | `2026-12-20` | Completed in-window; G1 gate closed after GPT review. (Isolated test project config and cloud test scripts excluded from public repo; NOT a production launch.) |
| Phase 2A (4-layer AI Engine, local SymPy service, rule diagnosis/generation, Data Layer) & Closure supplementary checks | `2026-12-20` | Completed in-window; conditional pass / phase closure by GPT (**NOT production launch acceptance**). |
| Devpost registration & project draft creation | `2026-12-20` | Draft created in-window; unsubmitted until all submission gates pass. |
| Phase 2B planning, GPT review & W0 baseline skeletons (A/B/C/D/F) | `2026-12-20` | Completed in-window; zero interruption during Ren's exam week (`2026-12-21`–`12-27`). |
| Phase 2B — Module C (4-state real-domain SymPy grading + 35-case domain suite + REG-110 dual-mode re-run + 390×844 UI warning) | `2026-12-31` | Implemented and tested in-window (`35/35` C-DOM exact match, `0` `false_incorrect` / `0` `false_correct`; REG-110 `110/110` under 4-state; Phase 2B overall remains open pending submission & post-event GPT closure). |
| Phase 2B — Module D (68-case `uncertain` boundary suite + 100% independent review + 2s hard-timeout audit) | `2026-12-31` | Implemented and tested in-window (`67/67` non-disputed `0` `false_incorrect` / `0` `false_correct`; `D-UNC-CPX-006` adjudicated by GPT to remain logged as a disclosed dispute without altering the frozen test set or weakening the prover; `5/5` timeout cases cleanly `uncertain` <= 2s; Phase 2B overall remains open). |
| Phase 2B — Module B (Tiered rule coverage expansion for 5 remaining core topics + two-dimensional audit + independent re-verification) | `2026-12-31` | **Independently re-verified & accepted with formal errata (`2026-12-31`, frozen; Phase 2B overall remains open pending submission & post-event GPT closure).** `math-trig-02` L2 formally corrected to `47/48` symbolic passed + `1/48` safe `uncertain` (`0/48` failed). |
| Phase 2B — Module A (Compliance review, 102-file repo manifest, privacy audit, eligibility & guardian gate, README/Devpost/Demo prep) | `2026-12-31` *(in progress)* | Pre-publish compliance, 102-file clean staging working copy, `.gitignore`, and `README.md` finalized in working copy; Git initialization, public repository creation, demo recording, and Devpost submission remain gated by full-history scan, independent sign-off, three-layer guardian/platform/organizer compliance, and Ren's final approval. |
| Phase 2B Module E (Local Node.js HTTP gateway + Python SymPy, non-production) | Non-production prep, not launched | Phase 2B Module E (Local Node.js HTTP gateway + Python SymPy, non-production): Non-production prep, not launched. Independent local non-production preparation only; NOT implemented for production, NOT cloud-deployed, and NOT launched. |
| Phase 2B — Module F (Lightweight AI/OCR selection pack, $0 budget) & Module G (Cloud data-layer wiring) | Deferred *(not live)* | Explicitly deferred/paused in Phase 2B (`$0` budget, no external API accounts, no cloud production wiring). |
| Hackathon submission (Target: `2027-01-18` evening BJT) | Pending *(G-SUB-1)* | Prior to official deadline `2027-01-19 06:00 BJT` (`2027-01-18 16:00 CST`), only after all compliance and privacy gates turn green. |
| Phase 2B Independent Closure | Post-submission | **Post-event governance item — NOT counted as a hackathon deliverable**; closure judgment belongs exclusively to GPT. |

> **Commit History Transparency Note**: Early in-window milestones (`2026-12-20`–`2026-12-31`) were developed and audited in a local standalone workspace with timestamped verification reports prior to initializing the clean public Git repository (pending `G-PUB-3` / `G-PUB-6` approval after full secret scanning and privacy review). No commit timestamps will be backdated or fabricated.

---

## 5. Two-Dimensional Coverage & Three-Number Reporting

> **Audit Status & Formal Errata Note**: Independently re-verified on `2026-12-31` (`phase2b-evidence/B-reverify-coverage-and-boundaries.json`, `24/24` seeds invariant; Module B frozen, Phase 2B overall remains open pending submission & post-event GPT closure).
>
> **Formal Errata (`phase2b-evidence/B-trig02-errata-20261231.md`)**: Exhaustive SymPy `1.12` `/verify` check over all `48` reachable parameter combinations of `math-trig-02` L2 yields **47/48 symbolic passed + 1/48 safe `uncertain`** (`a=1, m=3, n=1, sign=-1, kind='cos'`, `seed=36+48k`; `0/48 failed`, zero misgrading). We report `47/48 passed + 1/48 safe uncertain` transparently and **do NOT revert to `48/48`**.

COSMO organizes high-school mathematics into **16 core sub-topics** (4 chapters × 4 sub-topics) plus **1 fallback bucket** (`math-other-00`, total 17 nodes). Every topic is audited on **two independent dimensions**:

- **Generation Tier** *(how variants are produced)*: **Full Parameterized** (L1–L4 parameterized rule templates) / **Template-Only** (fixed or chapter templates) / **Fallback** (`math-other-00`).
- **Verification Tier** *(how answers are verified)*: **Grade A** (independent SymPy symbolic computation) / **Grade B** (documented rule-based / numerical constraint checks) / **Grade C** (format check + manual review prompt).

### Three Mandatory Headline Numbers (Denominator = 16 Core Sub-Topics)

1. **Full Parameterized Generation Count**: `16/16` *(independently re-verified `2026-12-31`)*
2. **Grade A/B Verification Count**: `16/16` — specifically **Grade A**: `11/16`, **Grade B**: `5/16` *(independently re-verified `2026-12-31`; `math-trig-02` L2 formally recorded as `47/48` symbolic passed + `1/48` safe `uncertain`, `0/48` failed)*
3. **Intersection Count (Full Rule-Based Generation = Full Parameterized AND Grade A/B)**: `16/16` *(independently re-verified `2026-12-31`)*

### Generation Tier & Verification Tier Distributions (16 Core + 1 Fallback = 17 Nodes)

| Generation Tier | Count | Verification Tier | Count (16 Core) | Count (All 17 Nodes) |
| :--- | :---: | :--- | :---: | :---: |
| Full Parameterized | `16` | Grade A — Symbolic (SymPy) | `11` | `11` |
| Template-Only | `0` | Grade B — Rule / Numerical | `5` | `5` |
| Fallback (`math-other-00`) | `1` | Grade C — Format / Manual Prompt | `0` | `1` |

### Cross-Tabulation Matrix (Generation Tier × Verification Tier)

| Generation Tier \ Verification Tier | Grade A (SymPy) | Grade B (Rule / Numerical) | Grade C (Format / Manual) | Row Total |
| :--- | :---: | :---: | :---: | :---: |
| **Full Parameterized (Core)** | `11` | `5` | `0` | `16` |
| **Template-Only (Core)** | `0` | `0` | `0` | `0` |
| **Fallback (`math-other-00`)** | `0` | `0` | `1` | `1` |
| **Column Total (17 Nodes)** | `11` | `5` | `1` | `17` |

### Independent Re-Verification Highlights (Module B, `2026-12-31`)

- **Parameter families & full conic space**: `80/80` passed + `math-conic-04` full space `120/120` + `480` seed scan (`100%` valid KaTeX, `100%` within the 6 whitelisted SymPy `task_type` values) — see `phase2b-evidence/B-reverify-param-verify.json`.
- **Adversarial counterexample interception**: `33/33` intercepted (`0` false passes) — see `phase2b-evidence/B-reverify-counterexamples.json`.
- **Degenerate parameter interception**: `125/125` intercepted and safely degraded to Grade C (`custom_human_review`) — see `phase2b-evidence/B-reverify-degenerate-scan.json`.
- **Grading roundtrip (`AiGateway -> SympyServiceAdapter -> POST /grade`)**: `35/35` exact match (`0` false incorrect, `0` false correct) — see `phase2b-evidence/B-reverify-grade-roundtrip.json`.

### Strict Reporting Discipline

- We **never** merge Generation Tier and Verification Tier into a single coverage percentage.
- We **never** claim `"16/16 full coverage"` (`16/16 全覆盖`) or hide that `5` core topics use **Grade B** rule/numerical verification (not full symbolic proof), that `1` fallback node (`math-other-00`) remains **Grade C**, that `math-trig-02` L2 has `1/48` safe `uncertain` degradation under SymPy `1.12`, and that all generation is **local rule-based (non-AI)**.

---

## 6. Quantified Grading Quality Evidence (Modules C & D)

Instead of claiming "100% accurate grading," COSMO quantifies its local SymPy 4-state real-domain grading boundaries (all tests run via real local HTTP against `server/sympy_service.py`, SymPy `1.12`, hard timeout `2.0s`):

| Suite | Scope | Verified Result (2026-12-31) | Honest Boundary Notes |
| :--- | :--- | :--- | :--- |
| **Module C Domain Suite (`C-DOM-*`)** | 35 cases across 5 families (fraction, radical, exp/log inverse incl. `ln(exp(x))` vs `exp(ln(x))`, trig, abs) | **35/35** exact 4-state match (`10 correct`, `15 correct+warning`, `10 incorrect`); **0** `false_incorrect`, **0** `false_correct` | Real-domain default; `domain_warning` preserves mastery credit without marking wrong; rollback toggle verified (`enable_domain_check=false`). |
| **REG-110 Historical Regression** | 110 cases from Phase 2A Closure re-labeled under 4-state domain spec | **110/110** exact match (`48 correct`, `2 correct+warning` [REG-027, REG-039], `50 incorrect`, `10 uncertain`); rollback mode reproduces 2A (`50/50/10`) | Original Closure evidence untouched; both legacy 3-state and new 4-state definitions transparently compared. |
| **Module D `uncertain` Boundary Suite (`D-UNC-*`)** | 68 frozen cases across 8 categories (100% independently reviewed prior to implementation; isolated from C-DOM) | **67/67** non-disputed exact match (**0** `false_incorrect`, **0** `false_correct`, uncertain rate `61.19%`); **67/68** (`98.53%`) on full raw set | **1 GPT-adjudicated dispute (`D-UNC-CPX-006`)** transparently logged: true real identity `ln(x+sqrt(x^2+1))+ln(sqrt(x^2+1)-x)=0` was rigorously proven `correct` by piecewise real-domain `logcombine(force=False)` rather than degraded to `uncertain`. Per GPT ruling, the dispute record is retained, the frozen test set is NOT altered, and the prover is NOT weakened. **5/5 timeout cases** cleanly returned `uncertain` (HTTP 408) within `2.02s` max wall time (no hang). |

---

## 7. Running & Testing Locally

### Verified Environment

- **Node.js**: `>= 20` *(verified on `Node v24.22.1` / `npm 10.9.4`)*
- **Python 3 + SymPy**: *(optional; verified on `Python 3.12.3` / `SymPy 1.12`)*

### Core Commands (from `package.json`)

```bash
# 1. Install dependencies
npm install

# 2. Start local dev server (Zero-config Local Demo Mode; no .env required)
npm run dev

# 3. Type-check and build production bundle
npm run build

# 4. Run Vitest unit & integration test suite
npm test

# 5. Run Python SymPy service unit tests
npm run test:sympy

# 6. Run Playwright mobile E2E tests (390x844; run `npm run build` first)
npm run test:e2e
```

*Latest measured verification baseline on the assembled 102-file Stage-2 working copy (isolated clean test clone, `2026-12-31`, re-verified across all 8 suites on `2027-01-01`)*:
- `npm run build`: **exit 0** (`1664 modules`)
- `npm test`: **11 files, 94/94 passed**
- `npm run test:sympy`: **29/29 OK**
- `npm run test:rls`: **53/53 passed** (`0 failed`)
- `npm run test:backup`: **PASS** (PGlite physical backup/restore + RLS verification)
- `node scripts/g1-cloud/fresh-migration-verify.mjs`: **15/15 passed** (`0 failed`, pure local PGlite)
- `npm run test:e2e`: **2/2 passed** (`390x844` mobile Chromium)
- `python3 scripts/phase2b/check_cd_isolation.py`: **PASS** (C 35 / D 68 / REG 110 isolation & deduplication audit)

### Optional Local SymPy Service (`127.0.0.1:8765`)

```bash
# Start local Python SymPy verification & 4-state grading service
npm run serve:sympy
```

Copy `.env.example` to `.env.local` and set:
```env
VITE_SYMPY_ENDPOINT=http://127.0.0.1:8765
```

- `VITE_SYMPY_ENDPOINT` is a local public URL (not a secret). Leave it empty to observe the default honest `unconnected / unverified` degradation.
- **Security Red Line**: Frontend `VITE_*` variables ONLY accept public/publishable/anon config. **NEVER** place `SUPABASE_SERVICE_ROLE_KEY`, AI/OCR API keys, or database passwords in `.env*` files or frontend code.

---

## 8. Data, Privacy & Compliance

- **Zero Real Student Data**: No real student records, real exam papers, or real homework photos exist anywhere in this repository, test suite, or demo.
- **100% Fictional Demonstration Data**: All preloaded seed problems, evaluation suites, and demo inputs are synthetically constructed fictional math problems.
- **Local-First Storage**: In default Local Demo Mode, all data stays strictly inside the user's browser `localStorage` (`cosmo-3-phase1`), with built-in JSON/Markdown export, incremental import, sample reset, and confirmation-gated local wipe.
- **Minor Privacy & Compliance**: Public repository and demo artifacts undergo secret scanning (including full Git history before publishing) and multi-surface privacy review (no real full name, no school name, no personal email, no fine location, no real student data, no image EXIF). Parental/guardian consent compliance per Devpost Terms of Service and Cosmo Hacks organizer rules is handled offline by the participant and legal guardian and is never uploaded to this public repository or public Devpost fields.

---

## 9. Repository Structure (Approved 102-File Public Layout, `2026-12-31`)

```text
cosmo-3/                                    # 102 files total (clean public layout)
├── .env.example                            # Public placeholder env vars only (no secrets)
├── .gitignore                              # Excludes node_modules, dist, .env & all .env.* variants (preserving .env.example), __pycache__, *.pyc, *.pyo, test-results, playwright-report, *.tsbuildinfo
├── index.html                              # App HTML entry
├── package.json                            # Scripts & dependencies
├── package-lock.json                       # Locked dependency tree
├── playwright.config.ts                    # 390x844 mobile E2E config
├── README.md                               # Finalized public submission README
├── tsconfig.json                           # Root TypeScript project references
├── tsconfig.app.json                       # Frontend TypeScript config
├── tsconfig.node.json                      # Vite config TypeScript config
├── vite.config.ts                          # Vite & Vitest config (11 root config/doc files total)
├── src/                                    # 45 files: React + TypeScript frontend & Vitest tests
├── server/                                 # 3 files: Local Python SymPy service & 29 unit tests (127.0.0.1:8765; __pycache__/*.pyc excluded)
├── supabase/
│   └── migrations/                         # 2 files: Formal applied migrations only (0001_init.sql, 0002_grants.sql); unapplied 0003 proposal excluded
├── e2e/                                    # 2 files: Playwright 390x844 mobile E2E specs
├── scripts/                                # 12 files: Local-only PGlite / audit / acceptance scripts (all 5 cloud-connected test scripts & logical backup script excluded)
│   ├── g1/                                 # Local PGlite RLS & backup drill scripts (3 files)
│   ├── g1-cloud/fresh-migration-verify.mjs # Pure local PGlite migration idempotency check (1 file; zero cloud URL/ref/key)
│   ├── closure/                            # Migration audit & 110-case SymPy regression runner (2 files)
│   └── phase2b/                            # C/D frozen test suites, isolation checker & UI warning capture (6 files)
├── g1-evidence/
│   └── playwright/                         # 4 zero-EXIF mobile PNG screenshots (390x844)
├── phase2a-closure-evidence/               # 5 clean JSON quantitative audit files
└── phase2b-evidence/                       # 17 clean quantitative audit JSON/MD/TXT files (B-reverify, formal errata, C, D, CD isolation) + 1 zero-EXIF PNG screenshot
```
