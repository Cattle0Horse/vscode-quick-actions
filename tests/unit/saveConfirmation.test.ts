import assert from "node:assert/strict"
import { test } from "node:test"
import { SAVE_CONFIRMATION_WINDOW_MS, SaveConfirmationGate } from "../../src/node/saveConfirmation.js"

test("SaveConfirmationGate arms on first press, confirms identical retry within 3s, and consumes state", () => {
  let now = 10_000
  const gate = new SaveConfirmationGate(SAVE_CONFIRMATION_WINDOW_MS, () => now)
  const key = { command: "hunk", uri: "file:///repo/a.ts", version: 3 }

  assert.equal(gate.confirmOrArm(key), false)
  now += SAVE_CONFIRMATION_WINDOW_MS
  assert.equal(gate.confirmOrArm(key), true)
  // Confirmation is single-use; a third immediate press starts a fresh confirmation window.
  assert.equal(gate.confirmOrArm(key), false)
})

test("SaveConfirmationGate expires after window and re-arms a fresh window", () => {
  let now = 10_000
  const gate = new SaveConfirmationGate(SAVE_CONFIRMATION_WINDOW_MS, () => now)
  const key = { command: "file", uri: "file:///repo/a.ts", version: 1 }

  assert.equal(gate.confirmOrArm(key), false)
  now += SAVE_CONFIRMATION_WINDOW_MS + 1
  assert.equal(gate.confirmOrArm(key), false)

  now += 1500
  assert.equal(gate.confirmOrArm(key), true)
})

test("SaveConfirmationGate rejects mismatched command, file URI, or edited document version", () => {
  let now = 10_000
  const gate = new SaveConfirmationGate(SAVE_CONFIRMATION_WINDOW_MS, () => now)
  const hunkA = { command: "hunk", uri: "file:///repo/a.ts", version: 2 }

  assert.equal(gate.confirmOrArm(hunkA), false)
  now += 500
  assert.equal(gate.confirmOrArm({ ...hunkA, command: "file" }), false)
  // Switching command replaced the previous pending key, so returning to hunkA must re-arm.
  assert.equal(gate.confirmOrArm(hunkA), false)

  now += 500
  assert.equal(gate.confirmOrArm({ ...hunkA, uri: "file:///repo/b.ts" }), false)
  assert.equal(gate.confirmOrArm(hunkA), false)

  now += 500
  assert.equal(gate.confirmOrArm({ ...hunkA, version: 3 }), false)
  assert.equal(gate.confirmOrArm({ ...hunkA, version: 3 }), true)
})

test("SaveConfirmationGate clear cancels any armed confirmation", () => {
  let now = 10_000
  const gate = new SaveConfirmationGate(SAVE_CONFIRMATION_WINDOW_MS, () => now)
  const key = { command: "hunk", uri: "file:///repo/a.ts", version: 4 }

  assert.equal(gate.confirmOrArm(key), false)
  gate.clear()
  now += 200
  assert.equal(gate.confirmOrArm(key), false)
})
