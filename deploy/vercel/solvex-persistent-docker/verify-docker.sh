#!/usr/bin/env bash
set -euo pipefail

DOCKER_HOST_LOCAL="${DOCKER_HOST_LOCAL:-unix:///var/run/docker.sock}"
HELLO_WORLD_IMAGE="${HELLO_WORLD_IMAGE:-hello-world@sha256:8c1bdbe92e92a6c632bd8ece95b3547a40c7607df1e44fd91f649a030a4abdd1}"

docker --host "$DOCKER_HOST_LOCAL" info >/dev/null
docker --host "$DOCKER_HOST_LOCAL" image inspect "$HELLO_WORLD_IMAGE" >/dev/null

output="$(docker --host "$DOCKER_HOST_LOCAL" run --rm --network none "$HELLO_WORLD_IMAGE" 2>&1)"
grep -q "Hello from Docker!" <<<"$output"

echo "PERSISTENT_DOCKER_SMOKE_TEST=PASS"
docker --host "$DOCKER_HOST_LOCAL" info --format 'engine={{.ID}} version={{.ServerVersion}} storage={{.Driver}}'
