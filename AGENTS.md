### GLOBAL MANDATORY WORKFLOW:
1. **Git Safety:**
   - Before modifying any file, make sure you are on branch `ai-dev`: if it exists, run `git switch ai-dev`; if not, run `git switch -c ai-dev`. Then run `git merge main` to pick up merged changes.
   - NEVER use `git checkout -B`, `git reset --hard`, or `git push --force`.
   - NEVER commit or push to `main`.
   - Exception: a task running in parallel with others follows **Parallel tasks** below instead of working on `ai-dev` directly.
2. **Credentials:** NEVER put tokens or passwords in remote URLs, files, or commits. If `git push` fails with an authentication error, stop and tell the user; do not try workarounds.
3. **Context First:** If `ARCHITECTURE.md` exists, read it first to understand module boundaries and the data schema before planning or editing.
4. **Planning & Debugging:**
   - For non-trivial tasks, plan first (list files and changes), then implement, then debug until clean.
5. **Zero-Bug Verification:**
   - Before committing, run `node --check` on every changed JS file.
   - Confirm every file referenced in `index.html` exists.
   - Run `node tests/lint.js`, must be clean. Fix the code; do not add to `tests/lint-allow.json` to get past it.
   - Run `node tests/run.js --tz=all`, phải pass (all 3 time zones). While iterating, use `--only=<text>`.
   - Fix all errors before proceeding.
6. **Documentation & Git Sync:**
   - Update `ARCHITECTURE.md` when files or structures change.
   - Then `git add -A`, commit with a Conventional Commit message (`feat:`, `fix:`, `style:`, `refactor:`), and run `git push -u origin ai-dev`.
7. **Language:** Summarize final results and instructions to the user in concise Vietnamese.

### PARALLEL TASKS (SWARM):
1. **One worktree and one branch per task**, cut from `ai-dev`: `git worktree add -b swarm/<ID> ../calendar-worktrees/<ID> ai-dev`. Never name a branch `ai-dev/<ID>`: git cannot store it next to `ai-dev`.
2. Work only inside your own worktree and only on the files your task lists. Two tasks in the same wave never share a file.
3. Stage files by name. NEVER run `git add -A` while other tasks are running, and never merge, switch branch or push from a task.
4. New tests go in `tests/cases/<ID>.js` (`module.exports = function (t) { t.test(name, fn); }`), loaded by `tests/run.js`. Write the failing test first; a bug that is known but not fixed yet uses `t.test.knownFailing`.
5. Only the **integrator** edits `index.html` `?v=`, `ARCHITECTURE.md`, `README.md`, the module list in `tests/helpers.js` and `tests/lint-allow.json`. A task that needs one of these says so in its commit message.
6. The integrator merges each finished `swarm/<ID>` into `ai-dev` with `git merge --no-ff`, in this order: pure modules and store, sync, UI, `index.html` last. Then it runs every check in **Zero-Bug Verification**, bumps `?v=` once per wave, and removes the merged worktrees.
7. A branch that still fails after 3 attempts is not merged. Keep it, and report why. `ai-dev` stays green.
8. Performance work: compare with `node tests/bench.js --compare` before and after (temporary Chrome profile, no network). Only the integrator rewrites `tests/baseline.json`.
