/** `text` centred in `cells` (the extra cell, where odd, on the right). */
export const centredOf = (text: string, cells: number): string => {
  const left = Math.max(0, Math.floor((cells - text.length) / 2))

  return `${' '.repeat(left)}${text}`.padEnd(cells)
}

/** A path made to fit `room` cells: its end kept, `…` in front where it is cut. */
export function shortPathOf(path: string, room: number): string {
  if (path.length <= room) return path
  const tail = path.slice(path.length - Math.max(1, room - 1))
  const cut = tail.search(/[\\/]/)

  // Cut at a folder boundary where one is near, so the end reads as whole folders.
  return `…${cut > 0 && cut < tail.length - 4 ? tail.slice(cut) : tail}`
}

/**
 * Framed keys packed into rows that fit `room` cells: each key takes its
 * label and a frame cell each side, one cell between keys; a key never splits.
 */
export function keyRowsOf<T extends { label: string }>(keys: readonly T[], room: number): T[][] {
  const rows: T[][] = []
  let used = 0
  for (const key of keys) {
    const width = key.label.length + 2
    const row = rows.at(-1)
    if (row !== undefined && used + 1 + width <= room) {
      row.push(key)
      used += 1 + width
    } else {
      rows.push([key])
      used = width
    }
  }

  return rows
}

// ---- pixel icons ------------------------------------------------------------------
//
// A tab's icon as pixel art: rows of palette letters ('.' is no pixel), two
// pixel rows to a terminal row through half blocks (▀ ▄ █, the upper pixel the
// foreground, the lower the background), so an 8×8 icon takes 8 cells × 4 rows.

export type PixelIcon = { palette: Record<string, string>; rows: string[] }
export type PixelCell = { char: string; fg?: string; bg?: string }

/** A #rrggbb colour mixed toward `toward` by `amount` (0: as is, 1: all `toward`). */
export function mixColour(colour: string, toward: string, amount: number): string {
  const parse = (hex: string): number[] => [1, 3, 5].map(at => parseInt(hex.slice(at, at + 2), 16))
  const [a, b] = [parse(colour), parse(toward)]
  if (a.some(Number.isNaN) || b.some(Number.isNaN)) return colour

  return `#${a.map((one, at) => Math.round(one + ((b[at] ?? one) - one) * amount).toString(16).padStart(2, '0')).join('')}`
}

/** The icon as terminal rows of cells: each cell the two pixels above each other; dimmed toward `dimTo` where given. */
export function pixelCellsOf(icon: PixelIcon, dimTo?: string): PixelCell[][] {
  const colourOf = (key: string | undefined): string | undefined => {
    const colour = key === undefined || key === '.' ? undefined : icon.palette[key]

    return colour === undefined || dimTo === undefined ? colour : mixColour(colour, dimTo, 0.6)
  }
  const width = Math.max(0, ...icon.rows.map(row => row.length))
  const cells: PixelCell[][] = []
  for (let at = 0; at < icon.rows.length; at += 2) {
    const [upper, lower] = [icon.rows[at] ?? '', icon.rows[at + 1] ?? '']
    const row: PixelCell[] = []
    for (let x = 0; x < width; x++) {
      const [top, bottom] = [colourOf(upper[x]), colourOf(lower[x])]
      if (top === undefined && bottom === undefined) row.push({ char: ' ' })
      else if (bottom === undefined) row.push({ char: '▀', fg: top })
      else if (top === undefined) row.push({ char: '▄', fg: bottom })
      else if (top === bottom) row.push({ char: '█', fg: top })
      else row.push({ char: '▀', fg: top, bg: bottom })
    }
    cells.push(row)
  }

  return cells
}
