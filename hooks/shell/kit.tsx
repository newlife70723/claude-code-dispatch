import type { EngineInterface } from 'claude-code'
import { MUTED } from '../core/constants'
import { centredOf, shortPathOf } from '../core/draw'
import { fit } from '../core/util'
import { CALM, INK, TRACK } from '../core/constants'

/** Every framed key's inside, in cells (README, Design: rows and width): ' + NEW TASK ' and ' ▸ HAND-OFF ', the longest labels, with a cell each side. */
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
     * A key, as the dashboard draws its HAND-OFF tab: a dim round frame, the
     * label bold in its tint, no fill (#1079: no key has a background). The whole label is the press.
     */
    const keyButton = (key: string, name: string, label: string, tint: string, press: () => void) => keyOf([{ key, name, text: label, press }], tint)
    /** The cells inside the keys of one row (README, Design): the row's widest label and one cell each side, so it never touches the frame. */
    /** A framed key's inside: one width for every framed key in the pane (KEY_INNER: the longest of + NEW TASK, ≡ RESTORE, SNAPSHOT, ARCHIVE, DELETE, ▸ HAND-OFF and a cell each side), wider only for a longer label. */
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
     * ground is the card's faint colour, its top and bottom edges half a row
     * (▄ / ▀ in the ground's colour), square corners (#2114). Two cells each side, as a framed panel's
     * frame and padding, so the rows inside keep their width. `cells`: the panel's width.
     */
    const groundPanelOf = (key: string, title: string | PanelTab[], rows: unknown, ground: string, cells: number) => {
      const span = Math.max(0, cells)

      return (
        <Box key={key} flexDirection="column" width={cells}>
          <Text color={ground}>{'▄'.repeat(span)}</Text>
          <Box flexDirection="column" backgroundColor={ground} paddingX={2}>
            {titleOf(title)}
            {rows as never}
          </Box>
          <Text color={ground}>{'▀'.repeat(span)}</Text>
        </Box>
      )
    }
    /**
     * A panel row: its name (9 cells), the value cut to fit (a path keeps its
     * end), and ✎ at the right end where it can be changed. `outer`: the cells
     * the panel itself has.
     */
    const panelLine = (name: string, value: string, outer: number, edit?: { key: string; label: string; press: () => void }, ink: string = MUTED, isPath = true) => (
      <Box key={`${edit?.key ?? `${name}-${value}`}-line`} flexDirection="row" justifyContent="space-between">
        {/* A path is cut to fit, its end kept; any other value wraps. */}
        <Text color={ink} wrap={isPath ? 'truncate-end' : 'wrap'}>{`${name.padEnd(9)}${isPath ? shortPathOf(value, Math.max(8, outer - 4 - 9 - 4)) : value}`}</Text>
        {edit !== undefined && (
          <Button key={edit.key} plain label={edit.label} onPress={edit.press}>
            <Text color={CALM} weight="bold">
              {' ✎ '}
            </Text>
          </Button>
        )}
      </Box>
    )

    return { chip, keyButton, keyCellsOf, labelIn, keyOf, panelOf, groundPanelOf, panelLine }
}

/** What designKitOf gives. */
export type DesignKit = ReturnType<typeof designKitOf>
