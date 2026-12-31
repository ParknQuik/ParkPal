# Document extraction and wiki

The installed Graphify package supports `graphify.extract.extract` for Markdown headings and explicit links, `graphify.build.build_merge` for source replacement, and `graphify export wiki` for local navigation. `scripts/knowledge/graph-docs.py` uses those APIs with an explicit repository root and the seven canonical manifest sources, keeps graph direction, writes the graph atomically, exports wiki, and tests every heading with `graphify section`. It records document hashes locally only after verification.

Run `rtk npm run graph:update:history` after code changes, then `rtk npm run graph:docs`; `rtk npm run graph:docs:check` verifies without refresh. The launcher uses the installed Graphify interpreter (or `GRAPHIFY_PYTHON`) and reports a concrete missing-dependency error. Inspect the installed API if it changes; do not simulate success. Code update may drop document nodes: always perform document verification after it. Use the canonical Markdown section directly if refresh is unavailable.

Extraction covers structural headings and explicit links, not inferred semantic relationships. Keep the distinction in reports. Wiki files and hashes are under ignored `graphify-out/`. Do not commit graph/cache/history output or load all wiki articles into context.
