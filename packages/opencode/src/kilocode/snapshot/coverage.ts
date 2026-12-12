import { Effect } from "effect"
import path from "node:path"

// Snapshot trees can omit ignored, oversized or unsuccessfully staged files.
// Only regular blobs with unchanged live content can witness an item check.
export const coversTree = Effect.fnUntraced(function* (
  tree: string,
  files: string[],
  directory: string,
  worktree: string,
  git: (args: string[]) => Effect.Effect<{ code: number; text: string }>,
) {
  if (!/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(tree) || !files.length) return false
  const names = [...new Set(files)].map((file) => path.relative(worktree, path.resolve(directory, file)))
  const listed = yield* git(["--literal-pathspecs", "ls-tree", "-z", "--full-tree", tree, "--", ...names])
  const blobs = new Set(
    listed.text
      .split("\0")
      .filter((row) => /^100(?:644|755) blob /.test(row))
      .map((row) => row.slice(row.indexOf("\t") + 1)),
  )
  if (listed.code || !names.every((name) => blobs.has(name))) return false
  return (yield* git(["--literal-pathspecs", "diff", "--quiet", "--no-ext-diff", tree, "--", ...names])).code === 0
})
