#!/bin/bash
#
# Full dev setup. The env render is two-phase because the halves need each other:
# compose reads the root .env before it can start, and the resolvers need the containers
# running before they can answer.
set -euo pipefail
cd "$(dirname "$0")/.."
source ./tools/shared.sh

./tools/check-deps.sh
./tools/setup-env.sh --only-root
./tools/setup-docker.sh
./tools/setup-env.sh
yarn install

ok "Dev environment setup complete"
