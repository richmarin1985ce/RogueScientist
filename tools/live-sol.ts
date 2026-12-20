/** Manual subscription smoke test. Run with bun tools/live-sol.ts. --check makes no model request. */
import { mkdtempSync, realpathSync, writeFileSync } from "node:fs"
import { join } from "node:path"

const home = realpathSync(mkdtempSync("/tmp/rs-home."))
const cwd = realpathSync(mkdtempSync("/tmp/rs-squares."))
const provider = "codex-cli", model = "gpt-6.2-sol"
Object.assign(process.env, {
  ROGUESCIENTIST_HOME: home, ROGUESCIENTIST_PROVIDERS: provider,
  ROGUESCIENTIST_DISCOVERY: "off", ROGUESCIENTIST_LOCAL_CPU_ONLY: "1", ROGUESCIENTIST_SEARCH: "off",
})
delete process.env.ROGUESCIENTIST_SESSION_ID
delete process.env.ROGUESCIENTIST_SIM_STANDINS
writeFileSync(join(home, "config.yaml"), `default_agent: ${provider}
default_model: ${model}
default_mode: laboratory
reasoning_effort: low
compute_manager:
  provider: ${provider}
  model: ${model}
research_roles:
  codex-cli: both
keep_awake: false
`)
writeFileSync(join(cwd, "measure.ts"), String.raw`
// Place four non-overlapping unit squares at integer coordinates in the first quadrant.
const coords: number[][] = JSON.parse(process.argv[2] ?? "[[0,0],[1,0],[2,0],[3,0]]")
if (coords.length !== 4 || !coords.every(p => p.length === 2 && p.every(n => Number.isSafeInteger(n) && n >= 0))
  || new Set(coords.map(pair => JSON.stringify(pair))).size !== 4) throw Error("Invalid packing")
const score = 1 + Math.max(...coords.flat())
await Bun.write("packing.json", JSON.stringify(coords))
await Bun.write(process.env.ROGUESCIENTIST_METRICS_FILE!, JSON.stringify({score}) + "\n")
console.log(score)
`)
const { boot } = await import("../src/boot")
const { managerTarget } = await import("../src/collab/manager")
const { MANAGER_TITLE } = await import("../src/core/name")
const { useBin } = await import("../src/core/process")
const { pinCode } = await import("../src/core/pin")
const { sharesOf, asksOf } = await import("../src/compute/share")
const { kept } = await import("../src/board/keep")
const { readScoreFile } = await import("../src/board/judge")
useBin(pinCode())
const { lab, store, compute, helpers, workspace, shutdown } = boot({ cwd, ui: true })
console.log("Temporary project", cwd, "and run records", home)
const same = (t?: { provider: string; model?: string }) => t?.provider === provider && t.model === model
async function run() {
  await lab.refreshProviders()
  if (!same(lab.defaultTarget()) || !same(managerTarget(lab, provider)) || !lab.modelsFor(provider, "paths").includes(model))
    throw Error("The requested Codex subscription and Sol roles are unavailable. No model request made.")
  console.log("Selected", model, "for the lead and compute manager.")
  if (process.argv.includes("--check")) return console.log("Configuration only. No model was called.")
  const lead = lab.createSession({ cwd, target: { provider, model }, space: "laboratory" })
  const id = lead.record.id
  workspace.openSession(id, "current")
  const start = Date.now()
  await lab.send(id, "Pack four axis-aligned unit squares at distinct nonnegative integer coordinates into a square of side at most 2. Minimize side length with the supplied measure.ts. It takes no arguments for the baseline or a JSON array of [x,y] pairs for a candidate. Run the local baseline job, then give one independent research path to Codex gpt-6.2-sol. Have it ask the compute manager for one local core and run a candidate job. Save packing.json as output and record the scores with job IDs. Use only local CPU, no web or cloud compute. End at the target or after five minutes.")
  let last = "", granted = false
  try {
    while (Date.now() - start < 330000) {
      const sessions = store.sessions(100)
      const manager = sessions.find(s => s.parentId === id && s.title === MANAGER_TITLE)
      if (manager && !same(manager)) throw Error("Manager fallback detected.")
      const jobs = compute.listJobs(cwd)
      const paths = sharesOf(store, id)
      const answered = asksOf(store, id).filter(a => a.answeredAt)
      const by = (sessionId: string) => jobs.filter(j => j.sessionId === sessionId && j.status === "completed" && j.provider === "local")
      const path = paths.find(p => answered.some(a => a.from === p.sessionId))
      if (manager && path && [...path.share.machines, ...path.share.freed ?? []].some(m => m.id === "local" && m.cores === 1)) granted = true
      const read = readScoreFile(cwd)
      const status = [lead.record.status, manager?.status ?? "manager pending", paths.length + " paths", jobs.length + " jobs", read?.tried ?? 0, "scores"].join(" ")
      if (last !== status) { console.log(status); last = status }
      if (lead.record.status === "error") throw Error(lead.record.error || "Lead failed.")
      const baseline = by(id).find(j => j.name === "baseline")
      const candidate = path && by(path.sessionId).find(j => read?.rows.some(r => r.row.job === j.id && !r.out && !r.outside && !r.row.breaks && r.score === 2))
      if (manager && granted && baseline && candidate && read?.rows.some(r => r.row.job === baseline.id && r.score === 4)
        && store.events({ sessionId: manager.id, type: "tool.end" }).length && !kept.has(id) && lead.record.status === "idle"
        && jobs.every(j => j.status === "completed")) {
        const points: unknown = await Bun.file(join(candidate.outputDir, "packing.json")).json()
        if (!Array.isArray(points) || points.length !== 4 || new Set(points.map(p => JSON.stringify(p))).size !== 4 ||
            !points.every(p => Array.isArray(p) && p.length === 2 && p.every(v => v === 0 || v === 1))) throw Error("Invalid candidate artifact.")
        console.log("Passed. Sol led and managed a one-core grant. The local baseline was 4 and the verified candidate was 2.")
        return
      }
      await Bun.sleep(500)
    }
    throw Error("Run ended without all required evidence.")
  } finally {
    await helpers.stop(id)
    for (const j of compute.listJobs(cwd)) if (j.status === "running" || j.status === "queued") await compute.stop(j.id)
  }
}
try { await run() }
catch (e) { console.error(e instanceof Error ? e.message : "Test failed."); process.exitCode = 1 }
finally { await shutdown(); store.close() }
