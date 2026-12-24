import assert from "node:assert/strict"
import { join } from "node:path"
import { test } from "node:test"
import { decodeGitGraphPath } from "../../src/node/gitGraph.js"

function encodeQuery(payload: unknown): string {
  return Buffer.from(JSON.stringify(payload), "utf8").toString("base64")
}

test("decodeGitGraphPath decodes valid base64 JSON queries including nested unicode paths", () => {
  const repo = process.platform === "win32" ? "C:\\Repos\\demo" : "/repos/demo"
  const query = encodeQuery({ repo, filePath: "目录/nested/file.json", commitHash: "abc123" })
  assert.equal(decodeGitGraphPath(query), join(repo, "目录/nested/file.json"))
})

test("decodeGitGraphPath returns undefined for empty, malformed, or incomplete queries", () => {
  assert.equal(decodeGitGraphPath(""), undefined)
  assert.equal(decodeGitGraphPath("not-json-base64"), undefined)
  assert.equal(decodeGitGraphPath(encodeQuery({ repo: "/repo" })), undefined)
  assert.equal(decodeGitGraphPath(encodeQuery({ filePath: "a.ts" })), undefined)
  assert.equal(decodeGitGraphPath(encodeQuery({ repo: "", filePath: "a.ts" })), undefined)
  assert.equal(decodeGitGraphPath(encodeQuery({ repo: "/repo", filePath: "" })), undefined)
  assert.equal(decodeGitGraphPath(encodeQuery({ repo: 123, filePath: "a.ts" })), undefined)
})
