export const DEFAULT_TRAILING_PUNCTUATION = "。！？.!?"

export interface LineSelection {
  start: { line: number }
  end: { line: number; character: number }
  isEmpty: boolean
}

export interface TextSpan {
  start: number
  end: number
}

export function parseTrailingPunctuationCharacters(raw: string): Set<string> {
  const characters = new Set<string>()
  for (const char of raw) {
    if (!/\s/u.test(char)) characters.add(char)
  }
  return characters
}

function isLowSurrogate(code: number): boolean {
  return code >= 0xdc00 && code <= 0xdfff
}

function isHighSurrogate(code: number): boolean {
  return code >= 0xd800 && code <= 0xdbff
}

function previousCodePointWidth(text: string, endOffset: number): number {
  if (endOffset >= 2 && isLowSurrogate(text.charCodeAt(endOffset - 1)) && isHighSurrogate(text.charCodeAt(endOffset - 2))) {
    return 2
  }
  return 1
}

// Skips trailing whitespace on the line and returns the UTF-16 span of consecutive trailing punctuation characters.
export function findTrailingPunctuationSpan(line: string, punctuation: ReadonlySet<string>): TextSpan | undefined {
  if (punctuation.size === 0 || line.length === 0) return undefined

  let end = line.length
  while (end > 0) {
    const width = previousCodePointWidth(line, end)
    if (!/\s/u.test(line.slice(end - width, end))) break
    end -= width
  }

  let start = end
  while (start > 0) {
    const width = previousCodePointWidth(line, start)
    if (!punctuation.has(line.slice(start - width, start))) break
    start -= width
  }

  return start < end ? { start, end } : undefined
}

export function collectSelectedLineNumbers(selections: readonly LineSelection[], lineCount: number): number[] {
  if (lineCount <= 0) return []
  const lines = new Set<number>()
  for (const selection of selections) {
    const first = Math.max(0, Math.min(selection.start.line, lineCount - 1))
    // A multi-line selection ending at column 0 stops before the final line's content.
    const rawLast = !selection.isEmpty && selection.end.line > selection.start.line && selection.end.character === 0 ? selection.end.line - 1 : selection.end.line
    const last = Math.max(first, Math.min(rawLast, lineCount - 1))
    for (let line = first; line <= last; line++) {
      lines.add(line)
    }
  }
  return [...lines].sort((a, b) => a - b)
}
