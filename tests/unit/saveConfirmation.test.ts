import assert from "node:assert/strict"
import { test } from "node:test"
import { DEFAULT_SAVE_CONFIRMATION_WINDOW_MS, formatSaveConfirmationWindow, resolveSaveConfirmationWindowMs, SaveConfirmationGate } from "../../src/node/saveConfirmation.js"

test("resolveSaveConfirmationWindowMs normalizes defaults, disabled zero/negative values, and positive durations", () => {
  assert.equal(resolveSaveConfirmationWindowMs(undefined), DEFAULT_SAVE_CONFIRMATION_WINDOW_MS)
  assert.equal(resolveSaveConfirmationWindowMs("3000"), DEFAULT_SAVE_CONFIRMATION_WINDOW_MS)
  assert.equal(resolveSaveConfirmationWindowMs(Number.NaN), DEFAULT_SAVE_CONFIRMATION_WINDOW_MS)
  assert.equal(resolveSaveConfirmationWindowMs(Number.POSITIVE_INFINITY), DEFAULT_SAVE_CONFIRMATION_WINDOW_MS)
  assert.equal(resolveSaveConfirmationWindowMs(0), 0)
  assert.equal(resolveSaveConfirmationWindowMs(-500), 0)
  assert.equal(resolveSaveConfirmationWindowMs(0.4), 1)
  assert.equal(resolveSaveConfirmationWindowMs(1500), 1500)
  assert.equal(resolveSaveConfirmationWindowMs(1500.6), 1501)
})

test("formatSaveConfirmationWindow formats clean seconds and sub-second milliseconds", () => {
  assert.equal(formatSaveConfirmationWindow(3000), "3 秒")
  assert.equal(formatSaveConfirmationWindow(1500), "1.5 秒")
  assert.equal(formatSaveConfirmationWindow(500), "500 毫秒")
  assert.equal(formatSaveConfirmationWindow(1250), "1250 毫秒")
})

test("SaveConfirmationGate arms on first press, confirms identical retry within window, and consumes state", () => {
  let now = 10_000
  const gate = new SaveConfirmationGate(DEFAULT_SAVE_CONFIRMATION_WINDOW_MS, () => now)
  const key = { command: "hunk", uri: "file:///repo/a.ts", version: 3 }

  assert.equal(gate.confirmOrArm(key), false)
  now += DEFAULT_SAVE_CONFIRMATION_WINDOW_MS
  assert.equal(gate.confirmOrArm(key), true)
  // Confirmation is single-use; a third immediate press starts a fresh confirmation window.
  assert.equal(gate.confirmOrArm(key), false)
})

test("SaveConfirmationGate expires after window and re-arms a fresh window", () => {
  let now = 10_000
  const gate = new SaveConfirmationGate(DEFAULT_SAVE_CONFIRMATION_WINDOW_MS, () => now)
  const key = { command: "file", uri: "file:///repo/a.ts", version: 1 }

  assert.equal(gate.confirmOrArm(key), false)
  now += DEFAULT_SAVE_CONFIRMATION_WINDOW_MS + 1
  assert.equal(gate.confirmOrArm(key), false)

  now += 1500
  assert.equal(gate.confirmOrArm(key), true)
})

test("SaveConfirmationGate honors dynamic per-call windows and disables on zero", () => {
  let now = 10_000
  const gate = new SaveConfirmationGate(DEFAULT_SAVE_CONFIRMATION_WINDOW_MS, () => now)
  const key = { command: "hunk", uri: "file:///repo/a.ts", version: 5 }

  // Shorter custom window expires at 501ms and is not resurrected by raising the window afterwards.
  assert.equal(gate.confirmOrArm(key, 500), false)
  now += 501
  assert.equal(gate.confirmOrArm(key, 5000), false)

  // Shrinking the window below elapsed time invalidates the previous arm.
  now += 1000
  assert.equal(gate.confirmOrArm(key, 500), false)

  // Setting window to 0 disables confirmation and clears any armed state.
  now += 100
  assert.equal(gate.confirmOrArm(key, 0), false)
  now += 100
  assert.equal(gate.confirmOrArm(key, 5000), false)
})

test("SaveConfirmationGate rejects mismatched command, file URI, or edited document version", () => {
  let now = 10_000
  const gate = new SaveConfirmationGate(DEFAULT_SAVE_CONFIRMATION_WINDOW_MS, () => now)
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
  const gate = new SaveConfirmationGate(DEFAULT_SAVE_CONFIRMATION_WINDOW_MS, () => now)
  const key = { command: "hunk", uri: "file:///repo/a.ts", version: 4 }

  assert.equal(gate.confirmOrArm(key), false)
  gate.clear()
  now += 200
  assert.equal(gate.confirmOrArm(key), false)
})
