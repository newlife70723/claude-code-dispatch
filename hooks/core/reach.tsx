// ---- what the map knows of each machine's reach -----------------------------------------------
//
// No probe of its own: the MAP block in the DISPATCH pane (hooks/manager/mapblock.tsx) draws a
// machine lit or dim from what SYNC and ⇄ SWITCH last saw when they ran ssh to it (README,
// Network map: the MAP block). ssh exits 255 when it could not connect (and a run that could not
// start is -1): the machine was not reached. Any other exit means ssh got there, whatever the
// command did on it.

/** Per machine id: whether the last ssh to it got there; absent: nothing tried since Claude started. */
const reach = new Map<string, boolean>()

/** Whether an ssh run reached its machine: anything but ssh's own connection failure (255) or no start (-1). */
export const isReachedBy = (exitCode: number): boolean => exitCode !== 255 && exitCode !== -1

/** Records what an ssh run to a machine said of its reach. */
export function markReach(id: string, exitCode: number): void {
  reach.set(id, isReachedBy(exitCode))
}

/** What is known of a machine's reach: true, false, or undefined (not tried yet). */
export const reachOf = (id: string): boolean | undefined => reach.get(id)

/** For the tests: forgets every machine's reach. */
export function forgetReach(): void {
  reach.clear()
}
