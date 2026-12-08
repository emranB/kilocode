#!/usr/bin/env bash
set -euo pipefail

usage() {
  echo "Usage: bash scripts/Linux/ubuntu22.04/deploy-agent.sh [--repair-mode default|focused|structured] <compiled CLI bin directory>" >&2
  exit 2
}

repair_mode=default
if [[ ${1:-} == --repair-mode ]]; then
  [[ $# -ge 2 ]] || usage
  repair_mode=$2
  shift 2
fi
[[ $# -eq 1 ]] || usage

repair_env=()
case "$repair_mode" in
  default) ;;
  focused) repair_env=(-e SOVEREIGN_REPAIR_EXPERIMENT=focused -e SOVEREIGN_REPAIR_STRUCTURED=) ;;
  structured) repair_env=(-e SOVEREIGN_REPAIR_EXPERIMENT=focused -e SOVEREIGN_REPAIR_STRUCTURED=1) ;;
  *) usage ;;
esac

project=$(cd "$(dirname "$0")/../../../../.." && pwd -P)
source=$(realpath "$1")
version=$("$source/kilo" --version)
[[ "$version" =~ ^[a-zA-Z0-9.-]+$ ]] || { echo "Unexpected CLI version." >&2; exit 1; }

ipc="$HOME/.local/share/sovereign-workspace/ipc"
state="$HOME/.local/share/sovereign-backend"
target="$state/releases/$version/bin"
worker="$project/src/plugins/parallel.mjs"
[[ -r "$worker" ]] || { echo "Missing isolated worker module." >&2; exit 1; }
name=sovereign-ide-agent
image=sovereign-ide-workspace
image_id=$(docker image inspect --format '{{.Id}}' "$image")
previous="$name-before-$(date +%s)"
install -d -m 700 "$state" "$state/state" "$state/data" "$state/releases"
exec 9>"$state/deploy.lock"
flock -n 9 || { echo "Another Sovereign backend deployment is running." >&2; exit 1; }
payloads=(kilo workspace.py package_registry.py package_publish.py loopback_listener.py worker_merge.py sqlite_contract.py unittest_trace.py browser-check.cjs http-check.cjs bwrap)
for payload in "${payloads[@]}"; do
  [[ -f "$source/$payload" && -r "$source/$payload" ]] || {
    echo "Missing release file: $payload" >&2
    exit 1
  }
done
[[ -x "$source/bwrap" ]] || { echo "The release requires an executable bwrap." >&2; exit 1; }
if [[ ! -x "$target/kilo" ]]; then
  if [[ -e "$target" ]]; then
    echo "Incomplete release at $target. Move it aside before retrying." >&2
    exit 1
  fi
  install -d "$(dirname "$target")"
  staging=$(mktemp -d "$state/releases/.stage.XXXXXX")
  trap 'if [[ -n "${staging:-}" ]]; then rm -rf -- "$staging"; fi' EXIT
  cp -a "$source"/. "$staging"/
  install -m 0644 "$worker" "$staging/sovereign-parallel.mjs"
  [[ $("$staging/kilo" --version) == "$version" ]]
  mv -T -- "$staging" "$target"
  staging=
fi
for payload in "${payloads[@]}"; do
  cmp -s "$source/$payload" "$target/$payload" || { echo "Release $version already contains a different $payload." >&2; exit 1; }
done
if ! cmp -s "$worker" "$target/sovereign-parallel.mjs"; then
  echo "Build a new CLI version for this isolated worker module." >&2
  exit 1
fi
if [[ ! -s "$state/agent.env" ]]; then
  umask 077
  printf 'KILO_SERVER_PASSWORD=%s\n' "$(openssl rand -hex 32)" > "$state/agent.env"
fi
routing="$state/state/auto-switch"
legacy=true
if [[ -f "$routing" ]]; then
  legacy=$(<"$routing")
fi
case "$legacy" in
  true|false)
    next=$(mktemp "$state/state/.auto-switch.XXXXXX")
    printf '{"suite":"gemma","autoEscalation":%s}\n' "$legacy" > "$next"
    mv -T -- "$next" "$routing"
    ;;
esac

health() {
  docker exec "$name" sh -c 'curl -fsS --max-time 3 -u "kilo:$KILO_SERVER_PASSWORD" http://127.0.0.1:4096/global/health'
}

# Install from the candidate CLI and the same runtime image used below.
bash "$(dirname "$0")/install-workspace-worker.sh" "$image_id" "$target"

if docker container inspect "$name" >/dev/null 2>&1; then
  policy=$(docker inspect --format '{{index .Config.Labels "sovereign.workspace-policy"}}' "$name")
  current=$(docker inspect --format '{{index .Config.Labels "sovereign.release"}}' "$name")
  current_image=$(docker inspect --format '{{.Image}}' "$name")
  current_repair_mode=$(docker inspect --format '{{with index .Config.Labels "sovereign.repair-mode"}}{{.}}{{else}}default{{end}}' "$name")
  if [[ "$policy" == "1" && "$current" == "$version" && "$current_image" == "$image_id" && "$current_repair_mode" == "$repair_mode" ]] && health; then
    exit 0
  fi
  docker stop "$name" >/dev/null
  docker rename "$name" "$previous"
fi

if docker run -d --name "$name" --restart unless-stopped --init \
  --label "sovereign.workspace-policy=1" --label "sovereign.release=$version" --label "sovereign.repair-mode=$repair_mode" --network sovereign-ide_default \
  --cap-drop ALL --security-opt no-new-privileges --env-file "$state/agent.env" "${repair_env[@]}" \
  -e KILO_CONFIG=/workspace/kilo.jsonc -e KILO_DISABLE_MODELS_FETCH=1 -e KILO_DISABLE_AUTOUPDATE=1 \
  -e KILO_TELEMETRY_LEVEL=off -e OTEL_EXPORTER_OTLP_ENDPOINT= \
  -e XDG_DATA_HOME=/agent-data -e XDG_STATE_HOME=/agent-state \
  -e SOVEREIGN_AGENT_MODE=docker -e SOVEREIGN_WORKSPACE_SOCKET=/run/sovereign-workspace/worker.sock \
  --mount "type=bind,source=$ipc,target=/run/sovereign-workspace,readonly" \
  -e SOVEREIGN_VERIFY=1 -e SOVEREIGN_AUTO_SWITCH_FILE=/agent-state/auto-switch \
  -e SOVEREIGN_PARALLEL_MODULE=/agent/sovereign-parallel.mjs \
  -e KILO_EXPERIMENTAL_BACKGROUND_SUBAGENTS=true -p 127.0.0.1:14096:4096 \
  -v "$target:/agent:ro" -v "$project:/workspace" \
  -v "$state/data:/agent-data" -v "$state/state:/agent-state" \
  -w /workspace --entrypoint /agent/kilo "$image_id" serve --hostname 0.0.0.0 --port 4096; then
  for _ in {1..25}; do
    if health 2>/dev/null; then
      # The previous container is needed only until the new service is healthy.
      if docker container inspect "$previous" >/dev/null 2>&1; then
        docker rm "$previous" >/dev/null
      fi
      exit 0
    fi
    sleep 1
  done
fi

docker logs --tail 16 "$name" >&2 || true
if [[ "$(docker inspect --format '{{index .Config.Labels "sovereign.release"}}' "$name" 2>/dev/null || true)" == "$version" ]]; then
  docker rm -f "$name" >/dev/null
fi
if docker container inspect "$previous" >/dev/null 2>&1; then
  docker rename "$previous" "$name"
  docker start "$name" >/dev/null
fi

echo "Ubuntu backend deployment failed." >&2
exit 1
