import assert from "node:assert/strict"
import { test } from "node:test"
import { isExactIgnoreRule, toggleExactIgnoreRule } from "../../src/node/gitIgnorePattern.js"

test("isExactIgnoreRule distinguishes exact rules from globs, comments, negations, dirs, and basenames", () => {
  assert.equal(isExactIgnoreRule("/sub/file.txt", "sub/file.txt"), true)
  assert.equal(isExactIgnoreRule("sub/file.txt", "sub/file.txt"), true)
  assert.equal(isExactIgnoreRule("/sub/file \\[x\\].txt", "sub/file [x].txt"), true)
  assert.equal(isExactIgnoreRule("/sub/trail\\   ", "sub/trail "), true)

  assert.equal(isExactIgnoreRule("file.txt", "file.txt"), false)
  assert.equal(isExactIgnoreRule("# /sub/file.txt", "sub/file.txt"), false)
  assert.equal(isExactIgnoreRule("!/sub/file.txt", "sub/file.txt"), false)
  assert.equal(isExactIgnoreRule("/sub/file.txt/", "sub/file.txt"), false)
  assert.equal(isExactIgnoreRule("/sub/*.txt", "sub/file.txt"), false)
  assert.equal(isExactIgnoreRule("/sub/file?.txt", "sub/file.txt"), false)
  assert.equal(isExactIgnoreRule("/sub/file[x].txt", "sub/filex.txt"), false)
})

test("toggleExactIgnoreRule preserves UTF-8 BOM, CRLF, and raw non-UTF-8 bytes", () => {
  const bom = Buffer.from([0xef, 0xbb, 0xbf])
  const rawLegacyLine = Buffer.from([0x23, 0x20, 0x80, 0xff, 0x0d, 0x0a])
  const otherRule = Buffer.from("*.log\r\n")
  const initial = Buffer.concat([bom, rawLegacyLine, otherRule])

  const added = toggleExactIgnoreRule(initial, "sub/a [b]*? c  ")
  assert.equal(added.removed, false)
  assert.ok(added.contents.equals(Buffer.concat([initial, Buffer.from("/sub/a \\[b\\]\\*\\? c\\ \\ \r\n")])))

  const removed = toggleExactIgnoreRule(added.contents, "sub/a [b]*? c  ")
  assert.equal(removed.removed, true)
  assert.ok(removed.contents.equals(initial))
})

test("toggleExactIgnoreRule handles undefined file and missing trailing newline", () => {
  const created = toggleExactIgnoreRule(undefined, "dir/item.txt")
  assert.equal(created.removed, false)
  assert.equal(created.contents.toString("utf8"), "/dir/item.txt\n")

  const appended = toggleExactIgnoreRule(Buffer.from("*.tmp"), "dir/item.txt")
  assert.equal(appended.removed, false)
  assert.equal(appended.contents.toString("utf8"), "*.tmp\n/dir/item.txt\n")

  const removed = toggleExactIgnoreRule(Buffer.from("*.tmp\n/dir/item.txt\n"), "dir/item.txt")
  assert.equal(removed.removed, true)
  assert.equal(removed.contents.toString("utf8"), "*.tmp\n")
})
