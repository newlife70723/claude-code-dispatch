import type { EngineInterface } from 'claude-code'
import type { ExportFile, Kept } from './logic'
import { EXPORT_FILES, exportDateOf, exportFileOf, isExportName, keptFromText, keptOf } from './logic'
import { readText } from '../../core/config'
import { isCompanyMachine } from '../../core/proxy'
import { isWindowsPath, join } from '../../core/util'

// LINKEDIN's reader and storage (0.1.52): IMPORT reads the newest export the person dropped in
// <manager>/modules/linkedin/export/ (a ZIP, or the ZIP unzipped into a folder) and keeps only what the tab shows in
// <manager>/modules/linkedin/linkedin.json. From a ZIP only the three files are taken out (unzip -p on macOS, tar -xOf on
// Windows), straight into memory: nothing else of the export is opened or written anywhere. FORGET deletes linkedin.json;
// the export itself is the person's file and stays where they put it. Nothing on the company PC. Nothing goes to linkedin.com.

/** The module's folder, its drop folder and its one kept file. */
export const linkedinDirOf = (folder: string): string => join(folder, 'modules', 'linkedin')
export const exportDirOf = (folder: string): string => join(linkedinDirOf(folder), 'export')
export const keptPathOf = (folder: string): string => join(linkedinDirOf(folder), 'linkedin.json')

/** What an import did, in a line for the tab and a toast. */
export type ImportResult = { kept?: Kept; said: string }

/** The newest export in the drop folder: by the date in its name (A1), else its time on disk. */
async function newestExportOf($: EngineInterface, dir: string): Promise<{ name: string; path: string; isDir: boolean; madeAt: number } | undefined> {
  const entries = await $.fs.list(dir).catch(() => [])
  const found: { name: string; path: string; isDir: boolean; madeAt: number }[] = []
  for (const one of entries) {
    const isDir = one.kind === 'dir'
    if (!isExportName(one.name, isDir)) continue
    found.push({ name: one.name, path: join(dir, one.name), isDir, madeAt: exportDateOf(one.name) ?? one.mtimeMs })
  }

  return found.sort((a, b) => b.madeAt - a.madeAt)[0]
}

/** The three files from an unzipped folder: each found at its top or one folder down (A1); nothing else is read. */
async function textsFromFolder($: EngineInterface, dir: string): Promise<Partial<Record<ExportFile, string>>> {
  const texts: Partial<Record<ExportFile, string>> = {}
  const places = [dir, ...(await $.fs.list(dir).catch(() => [])).filter(one => one.kind === 'dir').map(one => join(dir, one.name))]
  for (const place of places) {
    for (const one of await $.fs.list(place).catch(() => [])) {
      const file = one.kind === 'file' ? exportFileOf(one.name) : undefined
      if (file === undefined || texts[file] !== undefined) continue
      const text = await readText($, join(place, one.name))
      if (text !== undefined) texts[file] = text
    }
  }

  return texts
}

/** The three files from a ZIP, each piped to memory; the ZIP's listing is read to find them, nothing else is extracted. */
async function textsFromZip($: EngineInterface, zip: string): Promise<{ texts: Partial<Record<ExportFile, string>>; problem?: string }> {
  const isWindows = isWindowsPath(zip)
  const listing = await $.process.run(isWindows ? ['tar', '-tf', zip] : ['/usr/bin/unzip', '-Z1', zip], { timeoutMs: 30_000 }).catch(() => undefined)
  if (listing === undefined || listing.exitCode !== 0) return { texts: {}, problem: `could not list ${zip}${listing === undefined ? '' : `: ${listing.stderr.trim().split('\n')[0] ?? ''}`}` }
  const members = listing.stdout.split(/\r?\n/).filter(one => one.trim() !== '')
  const texts: Partial<Record<ExportFile, string>> = {}
  for (const member of members) {
    const file = exportFileOf(member)
    if (file === undefined || texts[file] !== undefined) continue
    const out = await $.process.run(isWindows ? ['tar', '-xOf', zip, member] : ['/usr/bin/unzip', '-p', zip, member], { timeoutMs: 60_000 }).catch(() => undefined)
    if (out === undefined || out.exitCode !== 0) return { texts, problem: `could not read ${file} from the ZIP` }
    if (out.isStdoutTruncated) return { texts, problem: `${file} is too large to read whole` }
    texts[file] = out.stdout
  }

  return { texts }
}

/** IMPORT / REFRESH: reads the newest export and keeps what the tab shows; never on the company PC. */
export async function importExport($: EngineInterface, folder: string, now: number, isCompany = isCompanyMachine()): Promise<ImportResult> {
  if (isCompany) return { said: 'LINKEDIN is not used on the company PC: nothing read.' }
  const dir = exportDirOf(folder)
  const found = await newestExportOf($, dir)
  if (found === undefined) return { said: `No export found. Put your LinkedIn export (the ZIP, or its folder) in ${dir}, then IMPORT.` }
  const { texts, problem } = found.isDir ? { texts: await textsFromFolder($, found.path), problem: undefined } : await textsFromZip($, found.path)
  if (Object.keys(texts).length === 0) return { said: `${found.name}: ${problem ?? `none of ${EXPORT_FILES.join(', ')} in it`}; nothing kept.` }
  const kept = keptOf({ name: found.name, madeAt: found.madeAt }, now, texts)
  if (problem !== undefined) kept.problems.push(problem)
  await $.fs.write(keptPathOf(folder), `${JSON.stringify(kept, null, 2)}\n`)
  const missing = EXPORT_FILES.filter(one => !kept.read.includes(one))
  const said = [`Imported ${found.name}: ${kept.posts.length} post${kept.posts.length === 1 ? '' : 's'}`, ...(kept.connections === undefined ? [] : [`${kept.connections} connections`]), ...(missing.length === 0 ? [] : [`not in it: ${missing.join(', ')}`]), ...kept.problems].join('; ')

  return { kept, said: `${said}.` }
}

/** What is kept now (linkedin.json), or undefined. */
export async function readKept($: EngineInterface, folder: string): Promise<Kept | undefined> {
  return keptFromText(await readText($, keptPathOf(folder)))
}

/** FORGET: deletes linkedin.json only; the export stays where the person put it (said). */
export async function forgetKept($: EngineInterface, folder: string): Promise<string> {
  const path = keptPathOf(folder)
  if (!(await $.fs.exists(path).catch(() => false))) return 'Nothing kept.'
  await $.fs.remove(path)

  return `Forgotten: ${path} deleted. Your export in ${exportDirOf(folder)} is yours and stays; delete it there if you want it gone.`
}
