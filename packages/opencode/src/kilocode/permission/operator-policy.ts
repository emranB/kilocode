import { PermissionV1 } from "@opencode-ai/core/v1/permission"

// Only the permission reply service creates this error, after locating the
// original pending request. A model tool cannot label its result as policy.
export class OperatorPolicyDenied extends PermissionV1.DeniedError {
  override get message() {
    return (
      "Operator policy declined this specific action. It did not run. Choose a different permitted action. " +
      JSON.stringify(this.ruleset)
    )
  }
}
