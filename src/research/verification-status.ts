import { createHash } from "node:crypto"
import { closeSync, constants, fstatSync, openSync, readSync, realpathSync } from "node:fs"
import { join } from "node:path"
import { childPath } from "../compute/state"

export interface Coverage { accepted: number; total: number; fallback?: number; unit: string }

export function checkedCoverage(value: unknown): Coverage | undefined {
  if (!value || typeof value !== "object") return
  const { accepted, total, fallback, unit } = value as Coverage
  if (![accepted, total].every(n => Number.isSafeInteger(n) && n >= 0) || accepted > total) return
  if (fallback !== undefined && (!Number.isSafeInteger(fallback) || fallback < 0 || accepted + fallback > total)) return
  if (typeof unit !== "string" || !unit.trim() || unit.length > 60 || /[\u0000-\u001f]/.test(unit)) return
  return { accepted, total, fallback, unit: unit.trim() }
}

/** Preserve a partial check for inspection. A stated total must be accounted
 * for before a score can end the work. Tasks with no count omit coverage. */
export function completeCoverage(coverage?: Coverage) {
  if (coverage === undefined) return true
  const counts = checkedCoverage(coverage)
  return !!counts && counts.total > 0 && counts.accepted + (counts.fallback ?? 0) === counts.total
}

// The Board polls while a window is open. Hash an unchanged artifact once, keyed by its file identity and timestamps.
const digests = new Map<string, { stamp: string; digest: string }>()
export function currentDigest(path: string) {
  const fd = openSync(path, constants.O_RDONLY | constants.O_NONBLOCK)
  try {
    const stat = fstatSync(fd, { bigint: true })
    if (!stat.isFile()) return
    const stamp = [stat.dev, stat.ino, stat.size, stat.mtimeNs, stat.ctimeNs].join("/")
    const cached = digests.get(path)
    if (cached?.stamp === stamp) return cached.digest
    const hash = createHash("sha256"), buffer = Buffer.alloc(65536)
    for (let size; (size = readSync(fd, buffer)) > 0;) hash.update(buffer.subarray(0, size))
    const after = fstatSync(fd, { bigint: true })
    if (after.ctimeNs !== stat.ctimeNs || after.size !== stat.size) return
    const digest = hash.digest("hex")
    if (digests.size >= 512) digests.delete(digests.keys().next().value!)
    digests.set(path, { stamp, digest })
    return digest
  } finally { closeSync(fd) }
}

export function artifactsStillMatch(outputDir: string, evidence: Record<string, string>) {
  try {
    const files = Object.entries(evidence)
    return files.length > 0 && files.every(([name, digest]) => {
      const path = join(outputDir, childPath(name))
      return realpathSync(path) === path && currentDigest(path) === digest
    })
  } catch { return false }
}
