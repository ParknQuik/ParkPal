# ParkPal Startup Card

Only this file is loaded automatically; detailed guidance is in
`.claude/session-start-instructions.md` (do not load it at plain startup).

When the user says `start` or gives a compact startup intent:

1. Rebuild only if stale: `rtk npm run knowledge:rebuild-if-stale`.
2. Run `rtk npm run knowledge:context -- "<intent>" --limit 1` (default intent:
   `current project status`).
3. Verify `rtk git status --short --branch --untracked-files=normal` and
   `rtk git log -1 --oneline --decorate`.
4. Stop and ask what to work on.

Startup is routing only: don't open `STATUS_REPORT.md`, broad docs, or cited
ranges unless verified status is requested or a task is chosen. Then use
`rtk npm run knowledge:context -- "<intent>" --limit 3` or cited ranges. Use
`rtk git status --short --branch --untracked-files=all` only when diagnostics
need every untracked path.

For plans and cross-agent handoffs, copy `knowledge:context` routing metadata
into `<proposed_plan>` as `Model Routing`. Substantial handoffs include:

- `Recommended model: <model>`
- `Reasoning effort: <effort>`
- `Tier: <tier>`
- `Confidence: <conf>`
- `Reason: <top router reason>`

Every implementation plan also includes `Required skills` and `Required agents`
inside `<proposed_plan>`: list applicable skills and when used; assign specialist
agents a scoped implementation/review role or write `None`. This documents the
handoff; it doesn't launch agents during planning. If a needed resource is
unavailable, state that and the best fallback. Keep `Model Routing` alongside.

Generate it with `rtk npm run knowledge:model-routing -- "<intent>"`. Routing is
advisory: Codex cannot self-switch from repo code; ParkPal has no app/server LLM
routing.

When explicitly asked to start a new Codex task from a completed plan, follow
`docs/agent-knowledge/CODEX_TASK_HANDOFF.md`. Presenting a plan alone does not
authorize creating a task.

Before committing or pushing, summarize the changes and ask for approval.

After implementation, summarize the result and show up to three recommended
next steps in priority order. If no follow-up is needed, say so.

## graphify

This project uses a local-only knowledge graph at `graphify-out/` (gitignored) with god nodes, community structure, cross-file relationships, and bitemporal history (`graphify-out/history.json`). Keep `.graphifyignore` tracked in Git.

Role split with `knowledge:*`:
- `npm run knowledge:context` / `knowledge:model-routing` / `knowledge:rebuild-if-stale` → docs, project status, decisions, learnings, and model routing metadata.
- `graphify` (`def`, `callers`, `callees`, `chain`, `importers`, `tests`, `outline`, `query`, `path`, `explain`, `section`) → code structure, cross-file dependencies, callers/tests, and token-lean lookup before grep or raw reads.

When the user types `/graphify`, use the installed graphify skill or instructions before doing anything else.

Rules:
- When `graphify-out/graph.json` exists, use `graphify` before your first grep, search, or source-file read for a code-structure question, and put this rule in every subagent prompt that explores code. For a precise structural lookup, run a terse `file:line` command — `graphify def NAME`, `graphify callers NAME` / `graphify callees NAME` (add `--depth 3` for callers of callers), `graphify chain FROM TO`, `graphify importers FILE`, `graphify tests NAME`, or `graphify outline FILE`; `callers` already cross-checks with `rg`, so do not grep again to confirm. Use `graphify query "<question>" --budget 1500` for a broad question about how a feature spans files. Read raw files only for the lines these commands point to. Use `graphify path "<A>" "<B>"` for relationships and `graphify explain "<concept>"` for focused concepts. When the answer is under a Markdown heading, `graphify section "<heading>"` prints that section's text, so the `.md` need not be opened.
- If `graphify-out/wiki/index.md` exists, use it for broad navigation instead of raw source browsing.
- Read `graphify-out/GRAPH_REPORT.md` only for broad architecture review or when `query`/`path`/`explain` do not surface enough context.
- After modifying code, run `graphify update . --history` (or `npm run graph:update:history`) to keep both `graph.json` and `history.json` current (AST-only, no API cost). Installed git hooks (`post-commit`/`post-checkout`/`post-merge`/`post-rewrite`) also refresh the graph automatically on local git operations; the local `post-commit` hook is patched to ingest `history.json` after each rebuild (re-running `graphify hook install` overwrites that custom block).
- Do not commit `graphify-out/`. In a new session, if `graphify-out/graph.json` is missing or stale after pulling, run `npm run graph:update:history` (or skip `graphify` only if the task is about stale/incorrect graph output or the user explicitly asks to skip it).
