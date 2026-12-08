#!/usr/bin/env bash
# Install the matching host worker from the agent image without executing the image.
set -euo pipefail
umask 077
[[ $(id -u) != 0 ]] || { echo "Install the workspace worker as the agent's unprivileged user." >&2; exit 1; }
image=$(docker image inspect --format '{{.Id}}' "${1:-sovereign-ide-agent:local}")
lib="$HOME/.local/lib/sovereign-workspace"
ipc="$HOME/.local/share/sovereign-workspace/ipc"
registry="$HOME/.local/share/sovereign-workspace/registry"
units="${XDG_CONFIG_HOME:-$HOME/.config}/systemd/user"
install -d -m 700 "$lib" "$ipc" "$registry" "$units"
exec 9>"$lib/install.lock"
flock 9
stage=$(mktemp -d "$lib/.stage.XXXXXX")
container=$(docker create --entrypoint /bin/true "$image")
trap 'docker rm "$container" >/dev/null; rm -rf -- "$stage"' EXIT
for name in bwrap workspace.py package_registry.py loopback_listener.py sqlite_contract.py unittest_trace.py browser-check.cjs http-check.cjs; do
  if [[ $# == 2 ]]; then
    install -m 0500 "$2/$name" "$stage/$name"
  else
    docker cp "$container:/opt/sovereign/$name" "$stage/$name"
  fi
done
docker cp "$container:/usr/bin/rg" "$stage/rg"
docker cp "$container:/usr/local/bin/node" "$stage/node"
docker cp "$container:/usr/local/lib/node_modules/npm" "$stage/npm"
docker cp "$container:/usr/local/lib/node_modules/playwright-core" "$stage/playwright"
python3 -I - "$stage/browser-path" <<'PY'
from pathlib import Path
import sys
for chrome in (Path("/opt/google/chrome/chrome"), Path("/usr/lib/chromium/chromium")):
    if chrome.is_file() and all(p.stat().st_uid == 0 and not p.stat().st_mode & 0o022 for p in (chrome, *chrome.parents)):
        Path(sys.argv[1]).write_text(str(chrome))
        break
else:
    Path(sys.argv[1]).touch()
PY
chmod 0500 "$stage/node"
chmod 0500 "$stage/bwrap" "$stage/rg"
chmod 0400 "$stage/workspace.py"
# Exercise the actual worker payload and policy before activating a unit.
mkdir "$stage/probe"
"$stage/rg" --version >/dev/null
/usr/bin/python3 -I "$stage/workspace.py" local "$stage/bwrap" "$stage/rg" '{"op":"bash","command":"node --version && npm --version"}' 3<"$stage/probe"
rmdir "$stage/probe"
release=$(cd "$stage" && { sha256sum bwrap rg workspace.py package_registry.py loopback_listener.py sqlite_contract.py unittest_trace.py browser-check.cjs http-check.cjs browser-path; echo "$image"; } | sha256sum | cut -d' ' -f1)
if [[ ! -d "$lib/$release" ]]; then mv -T "$stage" "$lib/$release"; fi

cat >"$units/sovereign-registry.socket" <<'UNIT'
[Socket]
ListenStream=%h/.local/share/sovereign-workspace/registry/fetch.sock
SocketMode=0600
DirectoryMode=0700
Accept=yes
MaxConnections=16

[Install]
WantedBy=sockets.target
UNIT
cat >"$units/sovereign-registry@.service" <<UNIT
[Service]
ExecStart=/usr/bin/python3 -I "%h/.local/lib/sovereign-workspace/$release/package_registry.py"
StandardInput=socket
StandardOutput=journal
StandardError=journal
NoNewPrivileges=yes
CapabilityBoundingSet=
PrivateUsers=yes
PrivateTmp=yes
PrivateDevices=yes
ProtectSystem=strict
ProtectHome=tmpfs
BindReadOnlyPaths="%h/.local/lib/sovereign-workspace/$release/package_registry.py"
RestrictAddressFamilies=AF_UNIX AF_INET AF_INET6
TasksMax=4
MemoryMax=96M
RuntimeMaxSec=120
UNIT
cat >"$units/sovereign-loopback.socket" <<'UNIT'
[Socket]
ListenStream=%h/.local/share/sovereign-workspace/registry/listener.sock
SocketMode=0600
DirectoryMode=0700
Accept=yes
MaxConnections=8
[Install]
WantedBy=sockets.target
UNIT
cat >"$units/sovereign-loopback@.service" <<UNIT
[Service]
ExecStart=/usr/bin/python3 -I "%h/.local/lib/sovereign-workspace/$release/loopback_listener.py"
StandardInput=socket
NoNewPrivileges=yes
CapabilityBoundingSet=
ProtectSystem=strict
ProtectHome=tmpfs
PrivateUsers=yes
PrivateDevices=yes
PrivateTmp=yes
BindReadOnlyPaths="%h/.local/lib/sovereign-workspace/$release/loopback_listener.py"
RestrictAddressFamilies=AF_UNIX AF_INET
RuntimeMaxSec=15
UNIT
cat >"$units/sovereign-workspace.socket" <<'UNIT'
[Socket]
ListenStream=%h/.local/share/sovereign-workspace/ipc/worker.sock
SocketMode=0600
DirectoryMode=0700
Accept=yes
MaxConnections=8

[Install]
WantedBy=sockets.target
UNIT
cat >"$units/sovereign-workspace@.service" <<UNIT
[Service]
ExecStart=/usr/bin/python3 -I "%h/.local/lib/sovereign-workspace/$release/workspace.py" serve
StandardInput=socket
StandardOutput=journal
StandardError=journal
UMask=0077
NoNewPrivileges=yes
CapabilityBoundingSet=
PrivateUsers=yes
PrivateTmp=yes
PrivateNetwork=yes
ProtectSystem=strict
ProtectHome=tmpfs
BindReadOnlyPaths="%h/.local/lib/sovereign-workspace/$release"
BindReadOnlyPaths="%h/.local/share/sovereign-workspace/registry"
TasksMax=128
MemoryMax=1G
RuntimeMaxSec=15min
UNIT
sed 's|/worker.sock|/verify.sock|g' "$units/sovereign-workspace.socket" > "$units/sovereign-verify.socket"
sed -e 's|workspace.py" serve|workspace.py" verify-worker|' -e 's/^TasksMax=128$/TasksMax=256/' \
  "$units/sovereign-workspace@.service" > "$units/sovereign-verify@.service"
systemctl --user daemon-reload
systemctl --user enable --now sovereign-verify.socket sovereign-loopback.socket sovereign-registry.socket sovereign-workspace.socket

# Check socket activation, UID authentication and the service's own namespace policy.
probe=$(mktemp -d)
trap 'docker rm "$container" >/dev/null; rm -rf -- "$stage" "$probe"' EXIT
result=$(/usr/bin/python3 -I "$lib/$release/workspace.py" client "$ipc/worker.sock"   '{"op":"bash","command":"pwd"}' 3<"$probe")
[[ $result == /workspace ]] || { echo "Workspace worker qualification failed." >&2; exit 1; }
