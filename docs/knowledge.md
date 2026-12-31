# Knowledge workflow

## Selective retrieval

Startup is orientation: rebuild if stale, request `knowledge:context -- "startup" --limit 1`, verify Git status and HEAD, then ask for a task unless supplied. Keep startup context below 500 estimated tokens. Once selected, request the task intent with `--limit 3` (below 800), then read only cited canonical sections and relevant skill entries. Use `current project status` for dated work and verify Git; a local checkpoint does not prove deployment state.

The SQLite index routes agents; it does not replace source-code or live evidence. Generated compact mirrors contain curated purposes, tags, canonical line ranges, and selective skill names. The context output deduplicates each canonical section and its mirror. `needs-verification`, stale, planned, or historical claims are leads. Runtime rebuilds generate compact records in memory without rewriting tracked mirrors. Skill manuals and archives are not ordinary index sources.

## Canonical ownership and maintenance

The seven canonical documents are [overview](../README.md), [startup](../AGENTS.md), [product](product.md), [development](development.md), [operations](operations.md), [dated state](current-state.md), and this workflow. Give each fact one home and link to its heading. Stable implementation routes and validation commands belong in [source-map](../.agents/knowledge/source-map.json). Curated section routes live in [routes](../.agents/knowledge/routes.json); [sources](../.agents/knowledge/sources.json) declares canonical pages, compact mirrors, and source-map.

After canonical changes run `rtk npm run knowledge:compact`, inspect mirrors, then `rtk npm run knowledge:build`, `rtk npm run knowledge:check`, `rtk npm run knowledge:validate`, and `rtk npm run knowledge:regression`. `knowledge:compact -- --check` checks tracked freshness. `rtk npm run knowledge:docs-check` validates headings, links, skill references, and manifests. Repair lexical routing and add a regression for observed misses before adding a broader retrieval system. The backend product index has its own source config, migrations, evaluation dataset, and package checks.

## Graphify and document coverage

Use the local graph before raw source-structure searches: `rtk graphify def SYMBOL`, `callers SYMBOL`, `callees SYMBOL`, `chain A B`, `importers FILE`, `tests SYMBOL`, or `outline FILE`. Use `rtk graphify query "question" --budget 1500` for cross-file questions and `rtk graphify section "docs/product.md::Parking product distinctions"` for a heading. Navigate locally through `graphify-out/wiki/index.md`; read canonical source for current detail. Include this graph-first rule in delegated exploration when delegation is requested.

Report missing, stale, or absent section coverage honestly. Read the canonical Markdown heading directly while refreshing. `rtk npm run graph:update:history` refreshes code and local history after code changes or pulls; an AST refresh alone does not establish Markdown coverage. Run `rtk npm run graph:docs` to extract canonical Markdown using the installed Graphify Markdown extractor, merge it into the local graph, export the wiki, and verify every canonical heading via `graphify section`. No API key or semantic model is needed for this structural document workflow. `rtk npm run graph:docs:check` detects stale document hashes, missing headings, or broken wiki links without refreshing. See [Graphify skill](../.agents/skills/graphify/SKILL.md) for implementation details.

Keep `graphify-out/`, its cache/history, and generated wiki ignored and local. Maintain `.graphifyignore`; do not include archives, dependencies, generated reports, or skill manuals in ordinary project graph scans. The generated wiki must link back to source and is navigation, not another canonical handbook.

## Skill selection

Load the entry only when its responsibility applies; follow detailed references only as needed. Canonical copies live under `.agents/skills/`.

| Skill | Use |
|---|---|
| [parkpal-knowledge](../.agents/skills/parkpal-knowledge/SKILL.md) | Retrieval, freshness, approved capture, and post-merge next actions |
| [graphify](../.agents/skills/graphify/SKILL.md) | Precise lookups, document extraction, local wiki and verified refresh |
| [test-runner](../.agents/skills/test-runner/SKILL.md) | Relevant package checks and observed outcomes |
| [pr-checker](../.agents/skills/pr-checker/SKILL.md) | Requested diff review; separate local evidence from remote CI |
| [backend-diagnostics](../.agents/skills/backend-diagnostics/SKILL.md) | Available backend scripts and actionable diagnostics |
| [deployment-status](../.agents/skills/deployment-status/SKILL.md) | Read-only live serving revision and health |
| [gcp-cloud-run](../.agents/skills/gcp-cloud-run/SKILL.md) | Candidate validation, promotion, configuration and rollback |
| [gcp-cost-monitor](../.agents/skills/gcp-cost-monitor/SKILL.md) | Actual billing, estimates, exclusions and budget safeguards |

Restore design skills only for a design task after reviewing their references. Existing independent helper scripts can remain usable without loading retired manuals.

## Approved knowledge capture

Propose a reusable lesson only when verified and useful. Wait for user approval before recording it. Then use `rtk npm run knowledge:add-learning -- --section "docs/development.md#Environment and diagnostics" --title "Subject" --lesson "Approved invariant"`. Choose the relevant stable section in product, development, operations, or knowledge; update its guidance without accumulating a dated session transcript. Use `--replace` only for an existing approved capture with the same title. Temporary evidence and remaining acceptance belong in current-state. Refresh mirrors and the index after approved edits; do not store credentials or raw logs.

## Plan and task handoff

Plans include Required skills, Required agents (scopes or None), and Model Routing from `rtk npm run knowledge:model-routing -- "intent"`: recommended model, reasoning effort, tier, confidence, and reason. Routing is advisory and cannot switch this conversation's model or app runtime behavior.

Create a new task only on explicit request. Implementing an approved plan in this conversation does not authorize creating another task. Read the approved plan fully, preserve its exact model recommendation, and verify that model in the active task client's catalog. A different tool's model list is insufficient. Verify checkout path, branch, HEAD, and dirty files. Pass the complete plan verbatim, explicit implementation/verification instruction, checkout context, preservation instructions, and advisory effort. Inspect the active tool schema and UTF-8 byte limit; do not truncate the plan or substitute a path. If unavailable, over limit, or missing the exact model, explain the blocker and provide the full manual handoff. Inspect the creation result before claiming success.

Before commit/push, summarize the concrete diff and ask for approval. After implementation report observed verification and up to three priorities, or none. After a requested merge, verify the actual merge/head and exact-head CI before reporting it; distinguish deployment from outstanding live acceptance. Keep reusable guidance here and dated evidence in current-state.
