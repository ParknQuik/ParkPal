# Manual Relay workflow for selected ParknQuik tasks

Relay is opt-in. Use it for one reviewed task at a time in a disposable, clean
clone. The primary ParkPal checkout may contain unrelated work and must not be
registered as the Relay project.

## Prepare the isolated project

Choose a separate `RELAY_HOME` outside both checkouts. Set `RELAY_BIN` to the
current Relay binary and `PARKPAL_CLONE` to a clean, isolated clone of ParkPal.
Do not copy uncommitted files or local secrets into that clone. The commands
below assume these three variables are set in your shell.

```sh
export RELAY_HOME="$HOME/.relay-parknquik"
export RELAY_BIN="/path/to/Relay/bin/relay"
export PARKPAL_CLONE="/path/to/clean/ParkPal"
rtk git -C "$PARKPAL_CLONE" status --short
rtk proxy "$RELAY_BIN" init
```

Confirm the Git status is empty. In `$RELAY_HOME/config.yaml`, set
`workspace: worktree`; Relay defaults to `copy`. Keep the other generated
settings unless the task needs a reviewed limit change. Validate the config:

```sh
rtk proxy "$RELAY_BIN" doctor
rtk proxy "$RELAY_BIN" register parknquik "$PARKPAL_CLONE"
```

## Review one task and its checks

Register a narrow objective, then write a JSON plan with `schema_version: 1`,
the exact objective text, task IDs, instructions, acceptance criteria,
dependencies, and checks. For a docs-only task, choose checks that run locally
in the isolated workspace. Approve each exact command string in the plan; Relay
does not execute checks that have not been approved for this project. For
example, if the plan contains `rtk git diff --check`:

```sh
rtk proxy "$RELAY_BIN" objective add parknquik 'Add the reviewed documentation'
rtk proxy "$RELAY_BIN" projects approve parknquik 'rtk git diff --check'
rtk proxy "$RELAY_BIN" plan validate /path/to/reviewed-plan.json
rtk proxy "$RELAY_BIN" start parknquik OBJECTIVE_ID /path/to/reviewed-plan.json --provider codex --dry-run
```

Replace `OBJECTIVE_ID` with the ID returned by `objective add`. Approve all
other plan checks with separate `projects approve` commands using their exact
strings. Check commands are argument lists, not shell scripts: do not use
redirection, pipes, command substitution, or shell expansion in them. Review
the plan and dry-run result before manually starting the run:

```sh
rtk proxy "$RELAY_BIN" start parknquik OBJECTIVE_ID /path/to/reviewed-plan.json --provider codex
rtk proxy "$RELAY_BIN" status RUN_ID
rtk proxy "$RELAY_BIN" logs RUN_ID
rtk proxy "$RELAY_BIN" report RUN_ID
rtk git -C "$PARKPAL_CLONE" diff --check
rtk git -C "$PARKPAL_CLONE" diff
rtk git -C "$PARKPAL_CLONE" status --short
```

Relay may promote accepted changes into the isolated clone. Inspect its report
and the full clone diff before using any result. If promotion is interrupted,
opening Relay state attempts to restore the original files and blocks the run.
If it reports an external promotion conflict, preserve the clone and Relay
home, inspect the named file against the report, and resolve the conflict
before retrying recovery. Do not overwrite external edits to force recovery.

Commits, PRs, deployment, account provisioning, and cloud changes are separate
manual actions. A Relay report does not authorize them. Keep seed apply
disabled for a documentation pilot.
