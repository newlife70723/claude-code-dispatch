const sepOf = (path: string): string => (path.includes('\\') ? '\\' : '/')

/** A Windows path (a backslash or a drive letter), so this PC is Windows; else macOS or Linux. */
export const isWindowsPath = (path: string): boolean => path.includes('\\') || /^[a-zA-Z]:/.test(path)

export const keyOf = (path: string): string => path.replace(/[\\/]+/g, '/').replace(/\/+$/, '').toLowerCase()

export const join = (folder: string, ...parts: string[]): string => [folder.replace(/[\\/]+$/, ''), ...parts].join(sepOf(folder))

export const fit = (text: string, room: number): string => (text.length > room ? `${text.slice(0, Math.max(0, room - 1))}…` : text)

/** The terminal cells a character takes: two for CJK, Hangul, full-width forms and emoji, none for a combining mark or variation selector, else one. */
export function cellOf(char: string): number {
  const code = char.codePointAt(0) ?? 0
  if ((code >= 0x300 && code <= 0x36f) || (code >= 0xfe00 && code <= 0xfe0f) || code === 0x200d) return 0
  const isWide =
    (code >= 0x1100 && code <= 0x115f) ||
    (code >= 0x2e80 && code <= 0x303e) ||
    (code >= 0x3041 && code <= 0x33ff) ||
    (code >= 0x3400 && code <= 0x4dbf) ||
    (code >= 0x4e00 && code <= 0x9fff) ||
    (code >= 0xa000 && code <= 0xa4cf) ||
    (code >= 0xac00 && code <= 0xd7a3) ||
    (code >= 0xf900 && code <= 0xfaff) ||
    (code >= 0xfe30 && code <= 0xfe4f) ||
    (code >= 0xff00 && code <= 0xff60) ||
    (code >= 0xffe0 && code <= 0xffe6) ||
    (code >= 0x1f300 && code <= 0x1faff) ||
    (code >= 0x20000 && code <= 0x3fffd)

  return isWide ? 2 : 1
}

/** The terminal cells a text takes in one row. */
export const cellsOf = (text: string): number => [...text].reduce((sum, char) => sum + cellOf(char), 0)

/** A text cut to `room` terminal cells, `…` at the end where it is cut. */
export function fitCells(text: string, room: number): string {
  if (cellsOf(text) <= room) return text
  let used = 0
  let kept = ''
  for (const char of text) {
    if (used + cellOf(char) > room - 1) break
    used += cellOf(char)
    kept += char
  }

  return `${kept}…`
}

/** A text cut to `cap` characters at a line or word end, with … where cut. */
export function cappedOf(text: string, cap: number): string {
  if (text.length <= cap) return text
  const cut = text.slice(0, cap)
  const at = Math.max(cut.lastIndexOf('\n'), cut.lastIndexOf(' '))

  return `${(at > cap / 2 ? cut.slice(0, at) : cut).trimEnd()} …`
}

/** Whether a path is full (a drive, a UNC share or a root), not relative. */
export const isFullPath = (path: string): boolean => /^(?:[A-Za-z]:[\\/]|\\\\|\/)/.test(path)

/** A path's last name (a trailing slash left out). */
export const folderNameOf = (path: string): string => path.replace(/[\\/]+$/, '').split(/[\\/]/).pop() ?? ''

/** Words as a sentence lists them: `a`, `a and b`, `a, b and c`. */
export const listOf = (words: readonly string[]): string => (words.length < 2 ? (words[0] ?? '') : `${words.slice(0, -1).join(', ')} and ${words.at(-1) ?? ''}`)

/** UTF-8 bytes from base64 as text. */
export function textOfBase64(base64: string): string {
  const table = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'
  const bytes: number[] = []
  let bits = 0
  let value = 0
  for (const char of base64.replace(/[^A-Za-z0-9+/]/g, '')) {
    value = (value << 6) | table.indexOf(char)
    bits += 6
    if (bits >= 8) {
      bits -= 8
      bytes.push((value >> bits) & 255)
    }
  }
  let out = ''
  for (let at = 0; at < bytes.length; ) {
    const a = bytes[at] ?? 0
    const n = a < 0x80 ? 1 : a < 0xe0 ? 2 : a < 0xf0 ? 3 : 4
    let code = n === 1 ? a : a & (0xff >> (n + 1))
    for (let k = 1; k < n; k++) code = (code << 6) | ((bytes[at + k] ?? 0) & 63)
    out += String.fromCodePoint(code)
    at += n
  }

  return out.replace(/^\uFEFF/, '')
}
