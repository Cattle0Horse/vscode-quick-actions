export function toggleExactIgnoreRule(file: Buffer | undefined, relativePath: string): { contents: Buffer; removed: boolean } {
  // latin1 lets the line edits preserve the original bytes of unrelated rules.
  const original = file?.toString("latin1") ?? ""
  const bom = original.startsWith("\xef\xbb\xbf") ? original.slice(0, 3) : ""
  const contents = original.slice(bom.length)
  const path = Buffer.from(relativePath).toString("latin1")
  const lines = contents.split(/(?<=\n)/)
  const retained = lines.filter((line) => !isExactIgnoreRule(line.replace(/\r?\n$/, ""), path))
  if (retained.length !== lines.length) return { contents: Buffer.from(bom + retained.join(""), "latin1"), removed: true }

  const eol = contents.match(/\r?\n/)?.[0] ?? "\n"
  const pattern = "/" + path.replace(/[\\*?[\]]/g, "\\$&").replace(/ +$/, (spaces) => spaces.replaceAll(" ", "\\ "))
  const separator = contents && !contents.endsWith("\n") ? eol : ""
  return { contents: Buffer.from(original + separator + pattern + eol, "latin1"), removed: false }
}

export function isExactIgnoreRule(rule: string, path: string): boolean {
  // A basename without an anchor also matches at other depths.
  if (!rule.includes("/") || rule.startsWith("#") || rule.startsWith("!") || rule.endsWith("/")) return false
  // Trim until an escaped trailing space, if any.
  let end = rule.length
  while (rule[end - 1] === " ") {
    let escapeStart = end - 1
    while (rule[escapeStart - 1] === "\\") escapeStart--
    if ((end - 1 - escapeStart) % 2 === 1) break
    end--
  }
  const trimmed = rule.slice(0, end)
  const body = trimmed.startsWith("/") ? trimmed.slice(1) : trimmed
  if (!/^(?:\\[\s\S]|[^\\*?[])+$/.test(body)) return false
  return body.replace(/\\([\s\S])/g, "$1") === path
}
