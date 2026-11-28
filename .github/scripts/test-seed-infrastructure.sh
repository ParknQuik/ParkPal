#!/usr/bin/env bash
# OpenTofu 1.13 test mocks cannot import. Never change the production import guard.
set -euo pipefail
root=$(cd "$(dirname "$0")/../.." && pwd)
tofu=${TOFU_BIN:-tofu}
fixture=$(mktemp -d)
trap 'rm -rf "$fixture"' EXIT
for file in "$root"/infra/dev-seed/*.tf; do
  [[ "${file##*/}" == imports.tf ]] || cp "$file" "$fixture/"
done
cp -R "$root/infra/dev-seed/tests" "$fixture/tests"
cp "$root/infra/dev-seed/.terraform.lock.hcl" "$fixture/"
# Reuse the verified provider installation; backend initialization is never copied.
mkdir "$fixture/.terraform"
ln -s "$root/infra/dev-seed/.terraform/providers" "$fixture/.terraform/providers"
"$tofu" -chdir="$fixture" test -no-color
