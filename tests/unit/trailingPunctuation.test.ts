import assert from "node:assert/strict"
import { test } from "node:test"
import { collectSelectedLineNumbers, DEFAULT_TRAILING_PUNCTUATION, findTrailingPunctuationSpan, parseTrailingPunctuationCharacters } from "../../src/node/trailingPunctuation.js"

function stripLine(line: string, rawChars = DEFAULT_TRAILING_PUNCTUATION): string {
  const span = findTrailingPunctuationSpan(line, parseTrailingPunctuationCharacters(rawChars))
  return span ? line.slice(0, span.start) + line.slice(span.end) : line
}

test("parseTrailingPunctuationCharacters ignores whitespace and preserves astral code points", () => {
  const set = parseTrailingPunctuationCharacters("。 ！\t\n⁉️𖬷。")
  assert.equal(set.has("。"), true)
  assert.equal(set.has("！"), true)
  assert.equal(set.has("𖬷"), true)
  assert.equal(set.has(" "), false)
  assert.equal(set.has("\t"), false)
  assert.equal(set.has("\n"), false)
})

test("findTrailingPunctuationSpan removes consecutive trailing punctuation while preserving trailing spaces", () => {
  assert.equal(stripLine("你好。"), "你好")
  assert.equal(stripLine("你好。！？"), "你好")
  assert.equal(stripLine("hello..."), "hello")
  assert.equal(stripLine("第一条。  "), "第一条  ")
  assert.equal(stripLine("trailing tab!\t\u3000"), "trailing tab\t\u3000")
  assert.equal(stripLine("..."), "")
  assert.equal(stripLine("中间。保留末尾无标点"), "中间。保留末尾无标点")
  assert.equal(findTrailingPunctuationSpan("plain text", parseTrailingPunctuationCharacters(DEFAULT_TRAILING_PUNCTUATION)), undefined)
  assert.equal(findTrailingPunctuationSpan("   ", parseTrailingPunctuationCharacters(DEFAULT_TRAILING_PUNCTUATION)), undefined)
  assert.equal(findTrailingPunctuationSpan("", parseTrailingPunctuationCharacters(DEFAULT_TRAILING_PUNCTUATION)), undefined)
})

test("findTrailingPunctuationSpan respects custom punctuation characters and UTF-16 surrogate offsets", () => {
  assert.equal(stripLine("item；：;", "；：;"), "item")
  assert.equal(stripLine("item。", "；：;"), "item。")
  assert.equal(findTrailingPunctuationSpan("item。", parseTrailingPunctuationCharacters("")), undefined)

  // Astral code point occupies 2 UTF-16 code units; span must align on UTF-16 boundaries.
  const line = "abc𖬷𖬷  "
  const span = findTrailingPunctuationSpan(line, parseTrailingPunctuationCharacters("𖬷"))
  assert.deepEqual(span, { start: 3, end: 7 })
  assert.equal(line.slice(0, span.start) + line.slice(span.end), "abc  ")
})

test("collectSelectedLineNumbers deduplicates multi-cursors and excludes col-0 trailing line of multi-line selection", () => {
  assert.deepEqual(collectSelectedLineNumbers([{ start: { line: 4 }, end: { line: 4, character: 0 }, isEmpty: true }], 10), [4])

  // Multi-line selection ending at column 0 stops before line 5.
  assert.deepEqual(collectSelectedLineNumbers([{ start: { line: 2 }, end: { line: 5, character: 0 }, isEmpty: false }], 10), [2, 3, 4])

  // Multi-line selection ending past column 0 includes line 5.
  assert.deepEqual(collectSelectedLineNumbers([{ start: { line: 2 }, end: { line: 5, character: 3 }, isEmpty: false }], 10), [2, 3, 4, 5])

  // Unsorted and overlapping selections are sorted and deduplicated.
  assert.deepEqual(
    collectSelectedLineNumbers(
      [
        { start: { line: 7 }, end: { line: 7, character: 2 }, isEmpty: false },
        { start: { line: 1 }, end: { line: 3, character: 0 }, isEmpty: false },
        { start: { line: 2 }, end: { line: 2, character: 0 }, isEmpty: true }
      ],
      10
    ),
    [1, 2, 7]
  )

  assert.deepEqual(collectSelectedLineNumbers([{ start: { line: 0 }, end: { line: 0, character: 0 }, isEmpty: true }], 0), [])
})
