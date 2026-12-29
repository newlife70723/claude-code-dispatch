import type { EngineInterface, RenderChildren } from 'claude-code'
import { MUTED } from '../core/constants'
import { centredOf, labelColumnOf, labelTextOf, shortPathOf, wrapCellsOf } from '../core/draw'
import { cellsOf, fit } from '../core/util'
import { CALM, INK, TRACK } from '../core/constants'

/** Every framed key's inside, and a main key's whole width, in cells (README, Design: rows and width): ' + NEW TASK ' with a cell each side. */
export const KEY_INNER = 12

/** The components the engine gives a render: Box, Text, Button. */
export type Ui = ReturnType<EngineInterface['ui']['resolve']>

/**
 * The design kit of the pane (README, Design): the one way a chip, a key, a
 * row of keys, a panel and a panel row are drawn. Part of the shell; the
 * Manager view and every module draw with it, so new UI follows it.
 */
export function designKitOf(ui: Ui) {
    const { Box, Text, Button } = ui
    /** A colored chip: dark ink on the color, a space each side. */
    const chip = (text: string, color: string) => (
      <Text backgroundColor={color} color={INK} weight="bold">
        {` ${text} `}
      </Text>
    )
    /**
     * A key, as the dashboard draws its tabs: a dim round frame, the
     * label bold in its tint, no fill (a main key is a block: blockKeyOf). The whole label is the press.
     */
    const keyButton = (key: string, name: string, label: string, tint: string, press: () => void) => keyOf([{ key, name, text: label, press }], tint)
    /**
     * A main key (README, Design: main keys): a solid block of its tint, no frame, the label dark and bold on it, as a
     * chip. One Text, so a press anywhere on the block is the key's, and the pointer turns all of it as it does a chip's.
     */
    const blockKeyOf = (key: string, name: string, label: string, tint: string, press: () => void) => (
      <Button key={key} plain label={name} onPress={press}>
        <Text backgroundColor={tint} color={INK} weight="bold">{label}</Text>
      </Button>
    )
    /** The cells inside the keys of one row (README, Design): the row's widest label and one cell each side, so it never touches the frame. */
    /** A framed key's inside: one width for every framed key in the pane (KEY_INNER), as wide as the main keys + NEW TASK and ≡ RESTORE; wider only for a longer label. */
    const keyCellsOf = (texts: string[]): number => Math.max(KEY_INNER, ...texts.map(text => text.trim().length + 2))
    /** A key's label in `cells` (README, Design): with a prefix (≡ opens, + creates, ▸ runs) left, one cell in; a plain label centred. */
    const labelIn = (text: string, cells: number): string => {
      const label = text.trim()

      return /^[≡+▸] /.test(label) ? ` ${label}`.padEnd(cells) : centredOf(label, cells)
    }
    /**
     * The one way a key is drawn (README, Design): a round frame, its label
     * bold in its tint, no fill. Every key the pane draws has one part (one
     * action); a part with no press is dim (TRACK), and a key with no press
     * at all has a dim frame too.
     */
    const keyOf = (parts: { key: string; name: string; text: string; press?: () => void }[], tint: string) => {
      const cells = parts.reduce((sum, one) => sum + one.text.length, 0)
      const isAllDim = parts.every(one => one.press === undefined)
      const edge = (text: string) => (isAllDim ? <Text color={TRACK}>{text}</Text> : <Text dimColor>{text}</Text>)

      return (
        <Box flexDirection="column">
          {edge(`╭${'─'.repeat(cells)}╮`)}
          {isAllDim ? (
            <Text color={TRACK}>{`│${parts.map(one => one.text).join('')}│`}</Text>
          ) : (
          <Box flexDirection="row">
            {edge('│')}
            {parts.map((one, at) =>
              one.press === undefined ? (
                <Text key={`dim-${at}`} color={TRACK}>
                  {one.text}
                </Text>
              ) : (
                <Button key={one.key} plain label={one.name} onPress={one.press}>
                  <Text color={tint} weight="bold">
                    {one.text}
                  </Text>
                </Button>
              ),
            )}
            {edge('│')}
          </Box>
          )}
          {edge(`╰${'─'.repeat(cells)}╯`)}
        </Box>
      )
    }
    /**
     * The one way a panel is drawn (README, Design), as the FOLDER panel is:
     * a round frame in CALM, a filled title chip at its top left, then rows.
     * Given tabs instead of one title, the titles sit side by side: the chosen
     * one a filled chip, each other one plain (CALM, bold) and pressable.
     */
    type PanelTab = { title: string; key: string; name: string; isOn: boolean; press: () => void; tint?: string }
    /** A panel's title: one chip, or its tabs side by side (the chosen one filled, each other plain and pressable). */
    const titleOf = (title: string | PanelTab[]) =>
      typeof title === 'string' ? (
        chip(title, CALM)
      ) : (
        <Box flexDirection="row" columnGap={1}>
          {title.map(one =>
            one.isOn ? (
              <Box key={`${one.key}-on`}>{chip(one.title, one.tint ?? CALM)}</Box>
            ) : (
              <Button key={one.key} plain label={one.name} onPress={one.press}>
                <Text color={one.tint ?? CALM} weight="bold">{` ${one.title} `}</Text>
              </Button>
            ),
          )}
        </Box>
      )
    const panelOf = (key: string, title: string | PanelTab[], rows: unknown) => (
      <Box key={key} flexDirection="column" borderStyle="round" borderColor={CALM} paddingX={1}>
        {titleOf(title)}
        {rows as never}
      </Box>
    )
    /**
     * A panel on a ground (README, Design: a card's panels): no frame line; the
     * ground is the card's faint colour, closed above and below with a whole row of it (no half blocks:
     * a font may draw them short of the cell, and a line shows). Two cells each side, as a framed panel's
     * frame and padding, so the rows inside keep their width. `cells`: the panel's width.
     */
    const groundPanelOf = (key: string, title: string | PanelTab[], rows: unknown, ground: string, cells: number) => {
      return (
        <Box key={key} flexDirection="column" width={cells}>
          <Box flexDirection="column" backgroundColor={ground} paddingX={2} paddingY={1}>
            {titleOf(title)}
            {rows as never}
          </Box>
        </Box>
      )
    }
    /**
     * An action row (README, Design: action rows), drawn as a card row: the action's name as a chip in
     * its tint at the left, a strip on its own ground with the folder it acts on (cut from the left, its
     * end kept), the action's glyph at the right end in the column of a card's keys. No frame. The whole
     * row is one key: a press anywhere on it runs the action. With no press (refused now) the row is dim
     * and no key. `cells`: the row's width; `ground`: the strip's ground.
     */
    const actionRowOf = (row: { key: string; name: string; label: string; tint: string; glyph: string; path: string; cells: number; chipCells: number; ground: string; dimGround: string; ink: string; press?: () => void }) => {
      const press = row.press
      const isDim = press === undefined
      const stripCells = Math.max(4, row.cells - row.chipCells - 3)
      const path = shortPathOf(row.path, stripCells - 2)
      const parts = [
        <Text key="chip" backgroundColor={isDim ? TRACK : row.tint} color={isDim ? MUTED : INK} weight="bold">{` ${row.label}`.padEnd(row.chipCells)}</Text>,
        <Text key="strip" backgroundColor={isDim ? row.dimGround : row.ground} color={isDim ? TRACK : row.ink}>{` ${path}`.padEnd(stripCells)}</Text>,
        <Text key="glyph" color={isDim ? TRACK : row.tint} weight="bold">{` ${row.glyph} `}</Text>,
      ]

      return press === undefined ? (
        <Box key={`${row.key}-dim`} flexDirection="row">{parts}</Box>
      ) : (
        <Button key={row.key} plain label={row.name} onPress={press}>
          {parts}
        </Button>
      )
    }
    /**
     * A table with no lines, of grounds only (README, Design: info tables), as an Office table style:
     * the label column on its own ground (`label`), each value on a band, the rows alternating
     * between `bands` (one band: every row alike). A value of several lines keeps its indent and its
     * label's ground runs down beside all of them. A path is cut from the left to one line.
     * `cells`: the table's width.
     */
    const infoTableOf = (key: string, rows: { name: string; value: string; isPath?: boolean; ink?: string }[], cells: number, look: { labels: readonly string[]; labelInk: string; bands: readonly string[]; ink: string; labelCells: number }) => {
      // 0.1.56: one label column for all rows, as wide as the widest label (never less than the look's), so no label
      // wraps and every value starts in one column, its band ending at the table's edge.
      const labelCells = labelColumnOf(rows.map(row => row.name), cells, look.labelCells)
      const valueCells = Math.max(4, cells - labelCells)

      return (
        <Box key={key} flexDirection="column">
          {rows.map((row, at) => {
            // A checkerboard (README, Design: info tables): the row's label and value grounds, by row; a value of several lines keeps both.
            const ground = look.bands[at % look.bands.length] ?? ''
            const labelGround = look.labels[at % look.labels.length] ?? ground
            const lines = row.isPath === true ? [shortPathOf(row.value, valueCells - 2)] : wrapCellsOf(row.value, valueCells - 2)

            return (
              <Box key={`${key}-${row.name}`} flexDirection="column">
                {lines.map((line, n) => (
                  <Box key={`${key}-${row.name}-${n}`} flexDirection="row">
                    <Text backgroundColor={labelGround} color={look.labelInk}>{n === 0 ? labelTextOf(row.name, labelCells) : ' '.repeat(labelCells)}</Text>
                    <Text backgroundColor={ground} color={row.ink ?? look.ink}>{` ${line}${' '.repeat(Math.max(0, valueCells - 1 - cellsOf(line)))}`}</Text>
                  </Box>
                ))}
              </Box>
            )
          })}
        </Box>
      )
    }
    /**
     * A panel row: its name (9 cells), the value cut to fit (a path keeps its
     * end), and ✎ at the right end where it can be changed. `outer`: the cells
     * the panel itself has.
     */
    const panelLine = (name: string, value: string, outer: number, edit?: { key: string; label: string; press: () => void }, ink: string = MUTED, isPath = true, labelCells = 9) => (
      <Box key={`${edit?.key ?? `${name}-${value}`}-line`} flexDirection="row" justifyContent="space-between">
        {/* The label in its column (0.1.56: the block's widest); a path is cut to fit, its end kept; any other value wraps at its own column. */}
        {isPath ? (
          <Text color={ink} wrap="truncate-end">{`${labelTextOf(name, labelCells, 0)}${shortPathOf(value, Math.max(8, outer - 4 - labelCells - 4))}`}</Text>
        ) : (
          <Box flexDirection="row" flexGrow={1} flexShrink={1}>
            <Text color={ink}>{labelTextOf(name, labelCells, 0)}</Text>
            <Box flexGrow={1} flexShrink={1}>
              <Text color={ink} wrap="wrap">{value}</Text>
            </Box>
          </Box>
        )}
        {edit !== undefined && (
          <Button key={edit.key} plain label={edit.label} onPress={edit.press}>
            <Text color={CALM} weight="bold">
              {' ✎ '}
            </Text>
          </Button>
        )}
      </Box>
    )

    /**
     * A label and its value (0.1.56): the label in its column (`labelCells`, from labelColumnOf over the block's
     * names), the value beside it in its own column, so a value that wraps goes on at that column, never under
     * the label. `value` is any element(s): a Text (give it wrap="wrap"), keys, a row of them. '' as the name: a
     * line that goes on under the value column.
     */
    const labelRowOf = (key: string, name: string, labelCells: number, value: RenderChildren, labelInk: string = MUTED, labelWeight?: 'bold') => (
      <Box key={key} flexDirection="row">
        <Text color={labelInk} weight={labelWeight}>{labelTextOf(name, labelCells, 0)}</Text>
        <Box flexDirection="row" flexGrow={1} flexShrink={1}>
          {value}
        </Box>
      </Box>
    )

    return { chip, keyButton, blockKeyOf, keyCellsOf, labelIn, keyOf, panelOf, groundPanelOf, actionRowOf, infoTableOf, panelLine, labelRowOf }
}

/** What designKitOf gives. */
export type DesignKit = ReturnType<typeof designKitOf>
