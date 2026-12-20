import type { Store } from "../store/db"
import type { SessionBusy } from "./now"

// One machine-wide sample per home. Every UI window sees the same process
// table. Never add one window's sample to another or save process arguments.
const KEY = "compute:outside"
export const SAMPLE_MS = 5000
type Sample = { at: number; rows: [string, SessionBusy][] }

export function outsideNow(store: Store, now: number): Map<string, SessionBusy> {
  const sample = store.get<Sample | null>(KEY, null)
  // One missed poll is tolerable. A closed window must not hold capacity.
  return new Map(sample && sample.at <= now && now - sample.at < 2 * SAMPLE_MS ? sample.rows : [])
}

export function recordOutside(store: Store, sample: Map<string, SessionBusy>, at: number) {
  const rows: Sample["rows"] = []
  for (const [id, use] of sample) {
    if (!use.outside || !Number.isFinite(use.outsideCores) || use.outsideCores < 0.05 || !store.session(id)) continue
    rows.push([id, use])
  }
  store.atomic(() => {
    const previous = store.get<Sample | null>(KEY, null)
    if (previous && previous.at >= at) return
    if (rows.length || previous?.rows.length) store.set(KEY, { at, rows })
  })
  return rows
}
