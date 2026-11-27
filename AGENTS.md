# AGENTS.md

## Current repo state
- Only `README.md` (a single `# Recall` heading), `LICENSE` (MIT), and `.gitignore` are tracked. There is no manifest, lockfile, source tree, CI, or test/lint/build config in the repo.
- Do not infer a framework or invent project commands from `.gitignore`: it is a generic Node/JS template mentioning Next, Nuxt, Vite, Nx, Turbo, etc., none of which are actually configured. Verify a script or config exists before running it.
- `.env` and `.env.*` are ignored; only `.env.example` is intended to be committed. If env-based config is introduced, add an example file rather than committing real values.
- `README.md` currently documents no setup or workflows, so there are no documented commands to rely on yet.

## Development workflow

The earlier "Current repo state" section is historical. M0 added a TypeScript/Express skeleton; always inspect the repository before relying on that older snapshot.

### Incremental Git commits

- Make small, focused commits after each logically complete piece of work.
- Do not accumulate multiple unrelated features or entire milestones before committing.
- Use Conventional Commits, such as `feat: add document upload endpoint`, `test: add document validation tests`, `fix: handle embedding provider timeouts`, and `chore: configure GitHub Actions`.
- Run relevant tests and checks before each commit.
- Never commit code with known failing tests.
- Keep commits limited to the files relevant to that change.
- Do not create meaningless commits just to increase commit count.
- Do not amend, rewrite, or force-push existing commits unless explicitly instructed.
- At the beginning of each milestone, inspect Git status and preserve existing user changes.
- After completing each logical task, report the commit hash, message, and tests performed.
- Do not push commits unless explicitly instructed.
