### GLOBAL MANDATORY WORKFLOW:
1. **Git Safety:**
   - Before modifying any file, make sure you are on branch `ai-dev`: if it exists, run `git switch ai-dev`; if not, run `git switch -c ai-dev`. Then run `git merge main` to pick up merged changes.
   - NEVER use `git checkout -B`, `git reset --hard`, or `git push --force`.
   - NEVER commit or push to `main`.
2. **Credentials:** NEVER put tokens or passwords in remote URLs, files, or commits. If `git push` fails with an authentication error, stop and tell the user; do not try workarounds.
3. **Context First:** Read `ARCHITECTURE.md` before planning or editing to respect module boundaries, load order, and data schemas.
4. **Planning & Execution:**
   - Work sequentially on `ai-dev` (avoid spawning parallel worktrees/swarms unless explicitly requested).
   - For non-trivial tasks, plan first (list files and changes), then implement, then verify until clean.
   - Keep code comments minimal and factual (never leave progress logs, wave/task IDs, or justifications for workarounds).
5. **Zero-Bug Verification:**
   - Run `node --check` on every changed JS file.
   - Confirm every file referenced in `index.html` and `sw.js` exists and shares the same `?v=` version.
   - Run `node tests/lint.js` — must be clean. Fix the code instead of adding exceptions to `tests/lint-allow.json`.
   - Run `node tests/run.js --tz=Asia/Ho_Chi_Minh` — must pass in Vietnam timezone (while iterating, use `--only=<text>`). Never set `TZ=` in Git Bash.
   - For performance work, compare with `node tests/bench.js --compare`.
   - Add new unit tests in `tests/cases/<name>.js` (`module.exports = function (t) { t.test(name, fn); }`).
6. **Documentation & Git Sync:**
   - Update `ARCHITECTURE.md` and `README.md` when modules, schemas, or user-facing behavior change.
   - Stage changed files explicitly, commit with a Conventional Commit message (`feat:`, `fix:`, `style:`, `refactor:`, `chore:`), and run `git push -u origin ai-dev`.
7. **Language:** Summarize final results and instructions to the user in concise Vietnamese.
