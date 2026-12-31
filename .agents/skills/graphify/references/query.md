# Focused graph queries

Use `rtk graphify outline FILE` to select valid symbols; then `def SYMBOL`, `callers SYMBOL`, `callees SYMBOL`, `tests SYMBOL`, or `importers FILE`. Follow returned `file:line` evidence. Use `chain A B` for calls, `path A B` for graph relationships. A no-match or ambiguous result is a limitation to report, not proof the relation is absent.

For broader questions use `rtk graphify query "question" --budget 1500`, then narrow using labels, source-qualified symbols, or seeds instead of automatically raising the budget. Read `rtk graphify --help` for options supported by the installed version. Use `section "docs/file.md::Heading"` and `graphify-out/wiki/index.md` for document navigation. Verify source before claiming current behavior.
