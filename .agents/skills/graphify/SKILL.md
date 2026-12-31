---
name: graphify
description: Use the local graph for precise code relationships, bounded queries and canonical Markdown sections.
---

# Graphify

Use the graph before raw source-structure searches. Prefer `rtk graphify def`, `callers`, `callees`, `chain`, `importers`, `tests`, and `outline`. `tests` expects a symbol; a miss is not proof of no coverage. Use `rtk graphify query "question" --budget 1500` for broader questions and `section "path.md::Heading"` for docs. Read returned source ranges to verify behavior. Include this rule in any requested delegated exploration.

Report missing/stale graph or section coverage and use the canonical heading while refreshing. Run `rtk npm run graph:update:history` for code/history, then `rtk npm run graph:docs` for deterministic Markdown extraction and wiki generation. An AST refresh alone does not prove document coverage. Run `graph:docs:check` to verify source hashes, all handbook sections and local wiki links. Keep outputs local and respect `.graphifyignore`.

Read [document extraction and wiki](references/documents.md) only for refresh work; read [query guidance](references/query.md) for complex traversals. The [knowledge workflow](../../../docs/knowledge.md#graphify-and-document-coverage) is the canonical project policy. No API key, semantic model, external upload, or agent delegation is needed for handbook heading extraction.
