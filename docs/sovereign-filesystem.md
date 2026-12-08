# Workspace tools and permissions

The open folder is the base for relative paths. The host resolves the requested operation and target before asking for approval. If several directories match a name, the user chooses one. Full Access can grant permission automatically. Target selection, protected paths and identity checks still apply.

| Operation | What the host verifies |
| --- | --- |
| Read and search | The session can read the resolved path. Shell and ripgrep see only the permitted workspace projection. |
| Create, edit and remove | The target still matches the approved object. A line edit uses the observed source range. Deletion verifies absence before reporting success. |
| Run a command | Approval covers the command and its working directory. Project installs and builds publish only their approved outputs. |
| Delegate work | Workers edit private copies. The controller checks each branch, tests the combined result, and verifies the published files before reporting completion. A later edit reopens the affected checks. |
| Start or stop a service | The session owns the process ID, listener and shutdown. Stopping the service releases its loopback port. |

## Ubuntu process confinement

The Docker launcher installs a per-user systemd socket on the host. The agent and worker must use the same UID. The host needs Python 3, libseccomp2, Bubblewrap, and support for unprivileged user namespaces. For unattended use, keep the user systemd manager available after logout.

The worker accepts approved operations over a mode-0600 Unix socket. It runs commands against a disposable workspace with isolated processes, scratch storage and a filtered filesystem. Package operations use a constrained registry helper. Server verification has private loopback. Chromium checks require a supported, root-owned browser installation on the host.

The nested sandbox probe inside Docker can report unavailable. The Ubuntu deployment uses the host worker for these operations. If the socket or confinement is unavailable, the operation fails. Authenticated editor actions and user-operated terminals have their own permissions.

## Windows

Native file operations verify the identity of the target on a local NTFS volume. Junctions and incompatible open handles are rejected. For confined shell commands and parallel project workers, use the Ubuntu worker deployment.

## Verification

From `packages/opencode`, run `bun test ./test/kilocode/sovereign-dispatch.test.ts ./test/kilocode/sovereign-filesystem.test.ts`. On Windows, include `./test/kilocode/sovereign-windows-edit.test.ts` to exercise NTFS approvals and rejected edits.
