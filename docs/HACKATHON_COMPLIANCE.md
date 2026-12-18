# Hackathon Compliance Tracker

## Sources examined
| Source | Version / status |
|---|---|
| cognizant-ai-labs/agentic-web (spec, skill, runtime, conformance, examples) | First read at `9ab1b8dbf614b955f06590a7889e5350e040a531` (2026-12-18 12:09 PT). Re-verified 2026-12-19: `origin/main` = `2f48717b20013d326015627a2c9d73f2f98c99ef` (2026-12-18 12:14 PT). The only difference is 3 lines in `docs/agentic_websites.md` (directory listing), so the spec, checker, runtime and skill are **identical** at both commits. Last change to `conformance/`: `5ff3dab` (2026-12-16). Last change to `skills/agentify-website/runtime/`: `f4d6edb` (2026-12-16). Phase 2 must re-check `origin/main` before copying the runtime. |
| `docs/worldwide_agentic_web_mvp_spec.md` | §3.3 (public files) and §3.4 (origins) read in Phase 0. §1–2, §3.1–3.2 and §4–6 are **not yet read** (Phase 2). |
| Official rules | The Devpost page returns HTTP 403 to automated fetch. Read instead from `docs/HACKATHON_RULES_SOURCE.md`: an **entrant-written summary, not verbatim**, which now covers dates, eligibility, mandatory components, submission materials (§9.3), judging (§10) and optional elements (§11). The official text is authoritative. |

## Applicable specification (rules §5 Req. 1: "as of the beginning of the submission period")
- Submission period: 2026-11-11 20:00 PT to 2027-01-11 08:00 PT. Judging: 2027-01-11 10:00 PT to 2027-01-18 17:00 PT. The site must stay up throughout judging.
- Repo state at the period start: commit `e4a8727d5c6807233b8976f28494bbdac7bc1c6e` (2026-11-11 19:57 PT). Its spec is **MVP Profile 0.2** (6 Nov 2026, spec commit `fd872b9`).
- Current spec: **Profile 0.3** (`a0ceda3`, 2026-11-18). The diff from 0.2 is editorial only: two links fixed, two typos fixed, version line. **No normative change**, so we implement 0.2 normative content using the 0.3 text.
- **Conformance checker:** absent at `e4a8727` (0 files under `conformance/`). Added later, and judges run the current one (conformance/README.md). We target the **current checker**.
- **Runtime:** changed substantially since the period start (61 files, about 49.7k lines added in runtime and conformance). We use the **current** runtime copied unchanged, because the checker's findings reference the current reference runtime. Re-check before submission.

## Rules-derived obligations (from the summary)
| Rule | Project action | Phase |
|---|---|---|
| Public URL working in a current browser, matching the description and video. Localhost-only is insufficient. | Deploy on HTTPS and keep it up through 2027-01-18 | 18 |
| Existing project allowed only with **significant improvements during the period**, explained | Real git history, CHANGELOG, before/after comparison. No fabricated dates. | all, 19 |
| Third-party use per terms and licenses | Dependency and service license inventory | 10, 19 |
| Public agent network JSON, browser runtime, interaction UI, real agent-to-site actions | Spec §3.3 files, runtime, `website_*` actions | 2 |
| Model and key configuration UI: optional per the rules, required by our project | BYOK through runtime (OpenRouter/Otari) | 9 |
| Cross-site agent interaction: optional | Defer | after 17 |
| Judges, sponsor and admin: free, unrestricted access through judging | Secure evaluator entitlement and sponsored capacity | 8 |
| Otari credits: not assumed until confirmed | Use `CONFORMANCE_OTARI_API_KEY` only if provided | 17 |
| Personal eligibility | Entrant verifies (manual) | n/a |

## Submission materials (rules summary §9.3)
| Item | Owner | Status | Phase |
|---|---|---|---|
| Public, functioning OAW website URL | engineering | not started | 18 |
| Description of features and functionality | engineering draft, entrant final | not started | 19 |
| One or more website screenshots | entrant (engineering provides a checklist) | not started | 19 |
| Demo video under 2 min: real app in a browser, entrant explains, **public YouTube** link on Devpost | entrant (engineering provides the script) | not started | 19 |
| Third-party copyrighted material, trademarks and music only with permission | entrant | manual | 19 |
| English (or English translations) | both | met by default | 19 |
| Explanation of significant improvements during the period (baseline `f89be55`, 2026-10-17) | engineering | CHANGELOG started | all, 19 |
| License, API-terms, ownership and IP compliance | engineering inventory, entrant attests | not started | 10, 19 |
| Unrestricted free judge, sponsor and admin access through 2027-01-18 17:00 PT | engineering | not started | 8, 18 |

## Judging criteria (rules summary §10) and how the plan addresses them
| Stage / criterion | Weight | Plan response |
|---|---|---|
| Stage One: OAW spec conformity | pass/fail, gating | Phase 2 early vertical slice; Phase 17 full local and deployed checker runs |
| Technological implementation | 25% | Real `website_*` actions, local ML, evidence verification, router, measured token savings |
| Design | 25% | Phase 13 UX pass, responsive and accessible |
| Potential impact | 25% | Clear audience (students, hackathon builders), honest coverage and evidence. Optional community contribution (§11) only if time allows. |
| Quality of the idea | 25% | Evidence-backed Innovation Gap Map; never claims an idea is unique |

## Optional elements (rules summary §11)
Visitor LLM and key configuration (**adopted**: our project requires it, Phase 9) · cross-website agent communication (deferred until after Phase 17) · community tools or services (deferred).

## Requirement map (status at Phase 0)
| Requirement | Source | Implementation file | Verification command | Result | Remaining work |
|---|---|---|---|---|---|
| `agent-manifest.json` public GET from the site base, CORS for callers | spec §3.3 | none | `node conformance/check_site.mjs <url> --files-only` | not run | Phase 2 |
| Network definition (Neuro SAN schema, JSON), public | spec §3.3 | none | same | not run | Phase 2 |
| `links.json` peer link map | spec §3.3 | none | same | not run | Phase 2 (minimal or empty map) |
| Browser-executed runtime (reference: `skills/agentify-website/runtime/`, copied unchanged) | spec §3, SKILL.md | none | page check | not run | Phase 2 |
| Site actions exposed as `website_*` tools grounded in real app functions | SKILL.md | none | page check | not run | Phase 2 |
| BYOK / pluggable inference (OpenRouter, Otari connect in runtime) | spec §4, runtime | none | page check, real model request with `CONFORMANCE_OTARI_API_KEY` | not run | Phases 2 and 9 |
| HTTPS in production | spec §3.3, checker README | none | deployed check | not run | Phase 18 |
| Public cross-origin artifacts without caller credentials | spec §3.4 | none | file check | not run | Phase 2 |
| Security and privacy requirements | spec §5 | none | not yet determined | not read | Phase 2 must read |
| Judge free access through judging | rules (unread) | none | manual | unverified | Phase 8, after the rules are read |
| Video, description and submission materials | rules (unread) | none | manual | unverified | Phase 19 |

## Checker notes (from conformance/README.md)
- Needs Node 22+ and Chrome or Chromium, with no npm packages. **Windows is untested** by the organizers.
- The file check requires https. Loopback http needs `--local-site`.
- The page check answers model requests from a script, plus **one real model request** when `CONFORMANCE_OTARI_API_KEY` is set. Without the key, that step is skipped and must be labelled as skipped.
- Judges run `--batch` on all submissions after the deadline.
