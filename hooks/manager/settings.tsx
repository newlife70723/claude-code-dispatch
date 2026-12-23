// ---- SETTINGS: the gear's tab and the view's heading ------------------------------------------
//
// README, Settings (0.1.22). A gear in half blocks, 10 × 10 pixels (5 rows, as the module
// figures and the MAP block's computers), stands in the tab row beside the modules' figures
// (hooks/shell/pane.tsx); pressed, the Manager's view shows SETTINGS: what is set once and rarely
// touched (proxy mode, the FOLDER panel, the executors' model, the modules), drawn by
// managerViewOf. A module's figure, pressed, leaves it.
import type { EngineInterface, RenderElement, RenderInput } from 'claude-code'
import type { PixelIcon } from '../core/draw'
import { MUTED, PANE } from '../core/constants'

/** The gear (0.1.26, redrawn; Eric's option 2): eight teeth (two at the top, two at the bottom, two each side) standing off a thick ring round a 4-pixel hole, one colour, 10 × 10 pixels. */
export const GEAR_ICON: PixelIcon = {
  rows: [
    '..g.gg.g..',
    '.gggggggg.',
    'ggg....ggg',
    '.gg....gg.',
    'ggg....ggg',
    'ggg....ggg',
    '.gg....gg.',
    'ggg....ggg',
    '.gggggggg.',
    '..g.gg.g..',
  ],
  palette: { g: '#9aa3b5' },
}

/** The SETTINGS heading: one quiet line (the gear is its tab, the rule under the tabs names it). */
export function drawSettingsHeading($: EngineInterface, e: RenderInput<'Pane'>): RenderElement {
  const { Box, Text } = $.ui.resolve(e)

  return (
    <Box key="settings-heading" marginBottom={1}>
      <Text color={MUTED} wrap="wrap">Set once, rarely touched: proxy mode, the folders, the executors' model, the modules.</Text>
    </Box>
  )
}

/** Escape in the DISPATCH pane (0.1.24): from SETTINGS, the view to show (DISPATCH); undefined where the key should go on. */
export const escapeTargetOf = (requestId: string, view: string): 'dispatch' | undefined => (requestId === PANE && (view === 'settings' || view === 'mousetest' || view === 'network') ? 'dispatch' : undefined)
