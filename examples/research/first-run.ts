/**
 * Run with bun examples/research/first-run.ts. Real local jobs, fixed proposals,
 * no model, account, network, or files from the caller's project.
 */
import { mkdtempSync, realpathSync } from "node:fs"
import { dirname, join } from "node:path"

const home = realpathSync(mkdtempSync("/tmp/rs-home."))
const cwd = realpathSync(mkdtempSync("/tmp/rs-example."))
const cli = join(import.meta.dir, "../../bin/roguescientist")
const env = {
  HOME: home, ROGUESCIENTIST_HOME: home, ROGUESCIENTIST_PROVIDERS: "sim",
  ROGUESCIENTIST_DISCOVERY: "off", ROGUESCIENTIST_LOCAL_CPU_ONLY: "1",
  PATH: [dirname(process.execPath), "/usr/bin", "/bin", "/usr/sbin", "/sbin"].join(":"),
}
function run(...args: string[]) {
  const r = Bun.spawnSync([cli, ...args], { env, cwd, timeout: 45000 })
  if (!r.success) throw new Error(r.stderr.toString() || r.stdout.toString() || args[0] + " failed")
  return JSON.parse(r.stdout.toString())
}
function job(name: string, code: string, ...files: string[]) {
  const { id } = run("compute", "submit", "--runtime", "local", "--name", name, "--json", ...files, "--", process.execPath, "-e", code)
  const result = run("compute", "wait", id, "--json")
  if (result.status !== "completed") throw new Error(result.error || id + " " + result.status)
  return id as string
}

console.log("Split four tasks of lengths 6, 2, 3 and 1 across two workers. Minimize the last finish time.")
console.log("Three fixed proposals. Each gets a separate local check. No model runs.")
console.log("Project", cwd)
console.log("Temporary home", home)
for (const [name, assignment] of [
  ["Baseline", [0, 1, 0, 1]],
  ["Adjacent pairs", [0, 0, 1, 1]],
  ["Longest task alone", [0, 1, 1, 1]],
] as const) {
  const id = job(name, `
    const tasks = [6, 2, 3, 1], workers = [[], []]
    const assignment = ${JSON.stringify(assignment)}
    assignment.forEach((worker, task) => workers[worker].push(task))
    await Bun.write("schedule.json", JSON.stringify(workers))
  `.replace("[]]\\n", "[]];\\n"), "--output", "schedule.json")
  const input = ".roguescientist-compute/" + id + "/schedule.json"
  const verifier = job("Check " + name, `
    const plan = await Bun.file(${JSON.stringify(input)}).json()
    if (plan.length !== 2 || !plan.every(Array.isArray) ||
        JSON.stringify(plan.flat().sort()) !== "[0,1,2,3]") throw Error("Each task must run exactly once")
    const score = Math.max(...plan.map(tasks => tasks.reduce((sum, task) => sum + [6, 2, 3, 1][task], 0)))
    const metric = {scoreKind: "verified_local", subjectJob: ${JSON.stringify(id)}, subjectFile: "schedule.json",
      score, coverage: {unit: "tasks", accepted: 4, total: 4}}
    await Bun.write(process.env.ROGUESCIENTIST_METRICS_FILE, JSON.stringify(metric) + "\\n")
  `, "--input", input)
  const receipt = run("research", "verify", id, verifier)
  if (!receipt.evidence["schedule.json"] || receipt.coverage?.accepted !== 4) throw Error("Missing schedule or incomplete coverage")
  const args = name === "Baseline" ? ["--baseline", String(receipt.score), "--noise", "0"] : []
  run("score", "add", "--name", "finish_time", "--goal", "min", "--score", String(receipt.score),
    "--job", id, "--note", name, "--json", ...args)
  console.log(name, receipt.score, "time units, checked 4/4 tasks")
}
const status = run("score", "status", "--json")
if (status.tried !== 3 || status.baseline !== 9 || status.own?.score !== 6) throw Error("Unexpected ledger summary")
console.log("Best finish time is 6. The total work is 12, so two workers cannot finish sooner.")
console.log("Replay with bun", import.meta.path)
