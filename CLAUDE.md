# Working in this repository

- Coding style: apply the **ponytail** skill (`.claude/skills/ponytail`, level `full`) on every coding task: the smallest complete change, with nothing left out of validation, security or tests. Use `/ponytail-review` before merging and `/ponytail-audit` for whole-repo checks.
- Product and architecture spec: the `lecture-to-animation-platform` skill. Project state lives in `PROJECT_STATUS.md` and `DECISIONS.md`.
- Tests: `cd backend && python -m pytest -q` must pass before committing.
- The frontend contract is `LessonPackage` (`docs/OUTPUT_PACKAGE.md`): change it only additively.
- Never put student names into any artifact after ingest, and never commit `.env` or real recordings.

<!-- ponytail skills: MIT, (c) DietrichGebert, from npm @dietrichgebert/ponytail 5.3.3 (see .claude/skills/ponytail/LICENSE) -->
