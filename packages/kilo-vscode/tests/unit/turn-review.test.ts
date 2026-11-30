import { execFileSync } from "node:child_process"
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync, rmSync, statSync, chmodSync, existsSync } from "node:fs"
import { tmpdir } from "node:os"
import { resolve } from "node:path"
import assert from "node:assert/strict"
import { test } from "bun:test"
import { TurnReview } from "../../src/diff/shared/turn-review"
import { getReviewLines } from "../../src/diff/shared/review-lines"

test("rejects agent changes without changing pre-existing working-tree edits or the index", async () => {
  const root = mkdtempSync(resolve(tmpdir(), "turn-review-test-"))
  const git = (...args: string[]) => execFileSync("git", args, { cwd: root, encoding: "utf8" })
  const path = (f: string) => resolve(root,f)
  const put = (f: string, s: string) => writeFileSync(path(f),s)
  const read = (f: string) => readFileSync(path(f),"utf8")
  const commit = () => { git("add","-A");git("commit","-qm","fixture") }
  try {
    git("init","-q"); git("config","user.name","Test");git("config","user.email","fixture@example.invalid")
    put("first.txt","base\na\nb\nc\n"); put("second file.txt","one\ntwo\n"); put("removed.sh","#!/bin/sh\nexit 0\n"); chmodSync(path("removed.sh"),0o755); commit()
    const head=git("rev-parse","HEAD").trim()
    put("first.txt","user staged\na\nb\nc\n");git("add","first.txt")
    const staged=git("diff","--cached")
    put("first.txt","user staged\na\nb\nuser unstaged\n")
    put("existing-untracked.txt","keep me\n"); commit()
    const before=git("rev-parse","HEAD").trim()
    put("first.txt","user staged\nagent A\na\nagent B\nuser unstaged\n");put("second file.txt","agent one\ntwo\n");put("added.txt","agent new\n");rmSync(path("removed.sh"));commit()
    const after=git("rev-parse","HEAD").trim()
    const files=[["first.txt","modified"],["second file.txt","modified"],["added.txt","added"],["removed.sh","deleted"]].map(([file,status])=>({file,status,patch:git("diff","--no-renames",before,after,"--",file)}))
    git("reset","--mixed",head);git("update-index","--cacheinfo","100644,"+git("rev-parse",before+":first.txt").trim()+",first.txt")
    put("first.txt","user staged\na\nb\nc\n");git("add","first.txt");put("first.txt","user staged\nagent A\na\nagent B\nuser unstaged\n")
    assert.equal(git("diff","--cached"),staged)
    const review=new TurnReview(root,files)
    const lines=getReviewLines(files[0])
    await review.decide({action:"accept",file:"first.txt",line:lines.find(l=>l.text==="agent A")!.id},()=>false)
    await review.decide({action:"reject",file:"first.txt",line:lines.find(l=>l.text==="agent B")!.id},()=>false)
    assert.equal(read("first.txt"),"user staged\nagent A\na\nuser unstaged\n")
    await review.decide({action:"reject",file:"second file.txt"},()=>false)
    assert.equal(read("second file.txt"),"one\ntwo\n")
    await assert.rejects(review.decide({action:"reject"},f=>f.endsWith("added.txt")),/unsaved/)
    assert.equal(read("added.txt"),"agent new\n")
    put("added.txt","agent new\nuser newer\n")
    await assert.rejects(review.decide({action:"reject"},()=>false),/changed since/)
    assert(!existsSync(path("removed.sh")))
    put("added.txt","agent new\n")
    await review.decide({action:"reject"},()=>false)
    assert.equal(read("first.txt"),"user staged\nagent A\na\nb\nuser unstaged\n")
    assert(!existsSync(path("added.txt")))
    assert.equal(read("removed.sh"),"#!/bin/sh\nexit 0\n")
    assert(statSync(path("removed.sh")).mode&0o100)
    assert.equal(read("existing-untracked.txt"),"keep me\n")
    assert.equal(git("diff","--cached"),staged)
  } finally {
    rmSync(root,{recursive:true,force:true})
  }
})

test("restores a removed final line without adding a newline", async () => {
  const root = mkdtempSync(resolve(tmpdir(), "turn-review-eof-"))
  try {
    const git = (...args: string[]) => execFileSync("git", args, { cwd: root, encoding: "utf8" })
    const file = "file.txt"
    const path = resolve(root, file)
    git("init", "-q")
    git("config", "user.name", "Test")
    git("config", "user.email", "fixture@example.invalid")
    writeFileSync(path, "unchanged\noriginal")
    git("add", file)
    git("commit", "-qm", "fixture")
    writeFileSync(path, "unchanged\nreplacement")
    const patch = git("diff", "--", file)
    const review = new TurnReview(root, [{ file, patch, status: "modified" }])
    await review.decide({ action: "reject", file }, () => false)
    assert.equal(readFileSync(path, "utf8"), "unchanged\noriginal")
    assert.equal(git("diff"), "")
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test("applies rejection inside a nested workspace without changing a same-name file at the repository root", async () => {
  const root = mkdtempSync(resolve(tmpdir(), "turn-review-nested-"))
  try {
    const git = (...args: string[]) => execFileSync("git", args, { cwd: root, encoding: "utf8" })
    const nested = resolve(root, "nested")
    mkdirSync(nested)
    const file = "file.txt"
    const path = resolve(nested, file)
    git("init", "-q")
    git("config", "user.name", "Test")
    git("config", "user.email", "fixture@example.invalid")
    writeFileSync(resolve(root, file), "original\n")
    writeFileSync(path, "original\n")
    git("add", ".")
    git("commit", "-qm", "fixture")
    writeFileSync(resolve(root, file), "replacement\n")
    writeFileSync(path, "replacement\n")
    const patch = git("-C", nested, "diff", "--relative", "--", file)
    const review = new TurnReview(nested, [{ file, patch, status: "modified" }])
    await review.decide({ action: "reject", file }, () => false)
    assert.equal(readFileSync(path, "utf8"), "original\n")
    assert.equal(readFileSync(resolve(root, file), "utf8"), "replacement\n")
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})
