import type { EngineInterface } from 'claude-code'
import type { Config } from './types'
import { join } from './util'

export async function envFolder($: EngineInterface): Promise<string | undefined> {
  const value = await $.env.get('DISPATCH_FOLDER').catch(() => undefined)

  return typeof value === 'string' && value.trim() !== '' ? value.trim().replace(/^"(.*)"$/, '$1').replace(/[\\/]+$/, '') : undefined
}

async function configFile($: EngineInterface): Promise<string | undefined> {
  const folder = await envFolder($)
  if (folder !== undefined) return join(folder, '.dispatch', 'config.json')
  const home = (await $.env.get('USERPROFILE')) ?? (await $.env.get('HOME'))

  return home === undefined ? undefined : join(home, '.claude', 'dispatch.json')
}

export async function readText($: EngineInterface, path: string): Promise<string | undefined> {
  try {
    const read = await $.fs.read(path)

    return typeof read === 'string' ? read : undefined
  } catch {
    return undefined
  }
}

export async function readConfig($: EngineInterface): Promise<Config> {
  const pinned = await envFolder($)
  const kept = await readKeptConfig($)

  return pinned === undefined ? kept : { ...kept, folder: pinned }
}

async function readKeptConfig($: EngineInterface): Promise<Config> {
  const file = await configFile($)
  const text = file === undefined ? undefined : await readText($, file)

  return text === undefined ? {} : configOf(text)
}

/** dispatch.json's text as the mod reads it (and keeps it when it writes the file); {} where it is not JSON. */
export function configOf(text: string): Config {
  try {
    const kept = JSON.parse(text) as Record<string, unknown>
    const word = (value: unknown): string | undefined => (typeof value === 'string' && value.trim() !== '' ? value.trim() : undefined)
    const roots = Array.isArray(kept.taskRoots) ? kept.taskRoots.flatMap(one => (word(one) === undefined ? [] : [word(one) as string])) : []
    const folder = word(kept.folder)
    const taskRoot = word(kept.taskRoot)
    // Which modules are on: { "<id>": true | false }; a module not named takes its default.
    const switches = typeof kept.modules === 'object' && kept.modules !== null && !Array.isArray(kept.modules) ? Object.entries(kept.modules as Record<string, unknown>).filter(([, on]) => typeof on === 'boolean') : []
    const modules = Object.fromEntries(switches.map(([id, on]) => [id.toLowerCase(), on as boolean]))
    // Each module's own settings: { "<id>": { "<key>": value } }; an entry that is not an object is left out. Kept as they are when the mod writes the file.
    const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)
    const owned = isObject(kept.settings) ? Object.entries(kept.settings).filter(([, one]) => isObject(one)) : []
    const settings = Object.fromEntries(owned.map(([id, one]) => [id.toLowerCase(), one as Record<string, unknown>]))

    return { ...(folder === undefined ? {} : { folder }), ...(taskRoot === undefined ? {} : { taskRoot }), ...(roots.length > 0 ? { taskRoots: roots } : {}), ...(switches.length > 0 ? { modules } : {}), ...(owned.length > 0 ? { settings } : {}) }
  } catch {
    return {}
  }
}

/** Changes some of dispatch.json, keeping the rest; false where there is no home folder to keep it in. */
export async function writeConfig($: EngineInterface, change: Config): Promise<boolean> {
  const file = await configFile($)
  if (file === undefined) return false
  await $.fs.write(file, `${JSON.stringify({ ...(await readKeptConfig($)), ...change }, null, 2)}\n`)

  return true
}

async function folderOf($: EngineInterface): Promise<string | undefined> {
  return (await readConfig($)).folder
}

export async function rootOf($: EngineInterface): Promise<string> {
  return $.session.root().catch(() => $.session.cwd())
}
