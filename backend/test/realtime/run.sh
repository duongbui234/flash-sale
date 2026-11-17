#!/usr/bin/env bash
set -euo pipefail

script_dir=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)
repo_root=$(cd -- "$script_dir/../../.." && pwd)
mkdir -p "$repo_root/.superpowers/evidence"
artifact_dir=$(mktemp -d "$repo_root/.superpowers/evidence/socketio-redis-ci.XXXXXX")
container_name="flash-sale-realtime-$(basename -- "$artifact_dir")"

cleanup() {
  status=$?
  trap - EXIT
  cleanup_status=0
  # Chỉ xoá container có nhãn sở hữu khớp lượt chạy này.
  if owner=$(timeout 10s docker inspect --format '{{ index .Config.Labels "flash-sale.realtime-test" }}' "$container_name" 2>"$artifact_dir/cleanup.log"); then
    if [[ "$owner" == "$container_name" ]]; then
      timeout 10s docker logs "$container_name" >"$artifact_dir/redis.log" 2>&1 || cleanup_status=1
      timeout 10s docker rm --force "$container_name" >>"$artifact_dir/cleanup.log" 2>&1 || cleanup_status=1
    else
      cleanup_status=1
    fi
  elif [[ -f "$artifact_dir/container-id.txt" ]]; then
    cleanup_status=1
  fi
  if [[ "$cleanup_status" != 0 && "$status" == 0 ]]; then status=1; fi
  printf '%s\n' "$cleanup_status" >"$artifact_dir/cleanup-exit-code.txt"
  printf '%s\n' "$status" >"$artifact_dir/exit-code.txt"
  printf 'Artifacts: %s\n' "$artifact_dir"
  exit "$status"
}
trap cleanup EXIT
trap 'exit 143' TERM
trap 'exit 130' INT

# Watchdog giết cả process group, gồm driver và hai worker; EXIT trap dọn Redis.
status=0
timeout --signal=KILL 150s node "$script_dir/run.cjs" "$artifact_dir" "$container_name" >"$artifact_dir/run.log" 2>&1 || status=$?
cat "$artifact_dir/run.log"
exit "$status"
