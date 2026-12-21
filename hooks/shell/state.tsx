// ---- the shell's own state (step B2) ----------------------------------------------
//
// What the shell keeps for itself, apart from the Manager's `here`
// (hooks/core/constants.tsx): which tab is chosen, which modules the settings
// switch on or off, each module's own settings, and the modules' errors. A
// module keeps its own state itself.

/** The $.store key of the chosen tab. */
export const TAB_CHOICE = 'pane-tab'

/** The $.store keys the shell keeps (a module declares its own in its manifest's `state`). */
export const SHELL_STORE_KEYS: readonly string[] = [TAB_CHOICE]

/** The shell's state: rebuilt on reload from the store and the settings. */
export const shell = {
  /** The chosen tab of the pane (a module id), kept in the store; read from there once. */
  tab: 'manager',
  isTabRead: false,
  /** Which modules the settings switch on or off (dispatch.json "modules"), as last read; a module not named takes its default. */
  switches: {} as Record<string, boolean>,
  /** Each module's own settings (dispatch.json "settings": { "<module>": { ... } }), as last read; read through moduleSettingOf. */
  settings: {} as Record<string, Record<string, unknown>>,
  /** The modules' hooks that threw or rejected (the newest 20): the registry left their part out and went on. */
  moduleErrors: [] as { module: string; hook: string; error: string; at: string }[],
}
