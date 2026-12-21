import { rowHash } from "./row-identity"
import type { ScoreRow } from "./score"

/** A compact view of the ledger, never a second copy of the evidence.
 * A question stays visible until an active finding cites it as answered.
 * Withdrawing that answer makes the question visible again. */
export function findings(rows: readonly ScoreRow[], after = 0, exceptPath?: string): string {
  const text = (v: unknown) => typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, 120) : ""
  const answered = new Set<number>(), notes: string[] = [], questions: string[] = []
  for (let i = rows.length - 1; i >= 0; i--) {
    const r = rows[i]!
    if (r.n <= after) break
    if (r.out || r.outside || r.row.retracts !== undefined) continue
    const { hypothesis, finding, question, answers, path } = r.row
    const answer = text(finding) && typeof answers === "number" && Number.isSafeInteger(answers) && answers > 0 && answers < r.n ? answers : undefined
    if (answer) answered.add(answer)
    if (exceptPath !== undefined && text(path) === exceptPath) continue
    const label = `row ${r.n}${text(path) ? " by " + text(path) : ""}`
    if (text(question) && !answered.has(r.n) && questions.length < 2) questions.push(`${label} asks ${text(question)}`)
    if ((text(finding) || text(hypothesis)) && notes.length < 3) {
      const state = r.none ? "unscored" : Number.isFinite(r.score) ? `score ${r.score}` : "failed check"
      notes.push([`${label} (${state})`, text(hypothesis) && "hypothesis " + text(hypothesis),
        text(finding) && (answer ? `answer to row ${answer} ` : "finding ") + text(finding)].filter(Boolean).join(", "))
    }
    if (notes.length === 3 && questions.length === 2) break
  }
  return notes.length || questions.length ? "Researcher reports, unverified. " + [...notes, ...questions].join(" | ") : ""
}

/** Count exact re-logs only. Equal scores alone prove nothing. Keep all
 * diagnostics, including seed, job, artifact, author and negative results.
 * Bound comparisons even on a long ledger. An incomplete read is inconclusive. */
export function onlyRepeats(rows: readonly ScoreRow[], after: number, through: number): boolean {
  if (through <= after || !after || rows.at(-1)?.n !== through || through - after > 64) return false
  const recent = rows.slice(-(through - after + 64))
  const seen = new Set<string>()
  let next = after + 1
  for (const r of recent) {
    if (r.out || r.outside || r.row.retracts !== undefined) continue
    const { time, ...record } = r.row
    if (!Object.keys(record).some(k => !["score", "goal", "name", "baseline", "noise", "path"].includes(k))) continue
    const key = rowHash(record)
    if (r.n > after) {
      if (r.n !== next || !seen.has(key)) return false
      next++
    }
    seen.add(key)
  }
  return next === through + 1
}
