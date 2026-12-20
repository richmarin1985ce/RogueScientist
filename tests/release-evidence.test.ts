import { afterEach, beforeEach, expect, test } from "bun:test"
import { closeSync, ftruncateSync, openSync, readFileSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { makeLab, tempDir, until } from "./helpers"
import { boot } from "../src/boot"
import { readScoreFile, judgedHolds, runJudge, setJudge } from "../src/board/judge"
import { goalCommand, keeping, kept, savedOpen, targetMet } from "../src/board/keep"
import { appendScoreRow } from "../src/board/score-write"
import { FEED_LIMITS } from "../src/board/feed"
import { SCORE_FILE } from "../src/core/name"
import { codexUsageLimit } from "../src/providers/codex-model"
import { fixture, roguescientist } from "./cli-helpers"

const env = ["ROGUESCIENTIST_HOME", "ROGUESCIENTIST_PROVIDERS", "ROGUESCIENTIST_DISCOVERY"]
const before = env.map(k => process.env[k])
let cwd: string
beforeEach(() => {
  cwd = tempDir("rs-measure-")
  Object.assign(process.env, { ROGUESCIENTIST_HOME: tempDir("rs-home-"), ROGUESCIENTIST_PROVIDERS: "sim", ROGUESCIENTIST_DISCOVERY: "off" })
})
afterEach(() => env.forEach((k,i) => { if (before[i] === undefined) delete process.env[k]; else process.env[k] = before[i] }))

const base = { name: "val_auc", score: 0.8, baseline: 0.8, noise: 0.002, goal: "max" as const }
const target = { value: 0.9, way: "max" as const }
const ledger = (...rows: object[]) => writeFileSync(join(cwd, SCORE_FILE), rows.map(r => JSON.stringify(r)).join("\n") + "\n")
const open = () => savedOpen({ until: Date.now() + 3600000, target }, cwd, Date.now())

test("paths, imports, references and unrelated notes cannot redefine the lead's measurement", () => {
  for (const other of [
    { score: 0.96, baseline: 0.92, origin: "outside", source: "import" },
    { score: 0.7, name: "val_auc", path: "another", goal: "min", baseline: 0.7 },
    { name: "val_auc", note: "paper", origin: "reference", noise: 0.4 },
    { name: "ms", note: "latency", baseline: 230, goal: "min" },
    { score: 32, name: "speed", origin: "outside", source: "other" },
  ]) {
    ledger(base, other)
    expect(readScoreFile(cwd)).toMatchObject({ name: base.name, goal: base.goal, baseline: base.baseline, noise: base.noise })
  }
  ledger(base, { score: 32, name: "speed", goal: "max", baseline: 32, noise: 0 }, { name: "val_auc", score: 0.82 })
  expect(readScoreFile(cwd)).toMatchObject({ name: base.name, baseline: 0.8, noise: base.noise, best: { score: 0.82 } })
})

test("exploratory results remain visible while only eligible rows end the goal", async () => {
  const flagged = { score: 0.98, breaks: "uses future labels" }
  const absent = { score: 0.96, job: "job-0000000000000000" }
  ledger(base, flagged)
  expect(open()).toBe(true)
  ledger(base, absent)
  expect(open()).toBe(true)
  ledger(base, flagged, absent, { score: 0.91 })
  expect(readScoreFile(cwd)?.best?.score).toBe(0.98)
  expect(targetMet(cwd, target)).toMatchObject({ n: 4, score: 0.91 })
  expect(open()).toBe(false)
  setJudge(cwd, '/bin/echo {score}')
  await runJudge(cwd)
  expect(open()).toBe(true)
  await runJudge(cwd, 5000, 4)
  expect(open()).toBe(false)
})

test("score status reports restrictions on the best and own rows in JSON", async () => {
  const f = fixture()
  writeFileSync(join(f.cwd, SCORE_FILE), JSON.stringify({ ...base, breaks: "uses future labels" }) + "\n")
  const status = await roguescientist(f, ["score", "status", "--json"])
  expect(JSON.parse(status.stdout)).toMatchObject({ best: { breaks: "uses future labels" }, own: { breaks: "uses future labels" } })
})

test("a ledger above the read limit is distinguished from a missing ledger", async () => {
  const f = fixture(), file = join(f.cwd, SCORE_FILE)
  const fd = openSync(file, "w")
  try { ftruncateSync(fd, FEED_LIMITS.score + 1) } finally { closeSync(fd) }
  const status = await roguescientist(f, ["score", "status", "--json"])
  expect(JSON.parse(status.stdout)).toMatchObject({ exists: true, readable: false })
  expect(status.code).not.toBe(0)
  const added = await roguescientist(f, ["score", "add", "--score", "2", "--json"])
  expect(added.code).toBe(0)
  expect(JSON.parse(added.stdout)).toMatchObject({ n: 2, readable: false, row: { score: 2 } })
  expect(JSON.parse(added.stdout)).not.toHaveProperty("tried")
}, 15000)

test("the evaluator, fixed inputs and project data named by the evaluator invalidate the verdict", async () => {
  const put = (name: string, text: string) => writeFileSync(join(cwd, name), text + "\n")
  for (const input of ["measure.sh", "predictions.txt", "correction.txt"]) {
    put("measure.sh", "awk 'NR == FNR {a=$1; next} {print a - $1}' \"$1\" correction.txt")
    put("predictions.txt", "0.95")
    put("correction.txt", "0")
    ledger({ ...base, score: 0.95 })
    setJudge(cwd, "/bin/sh measure.sh predictions.txt")
    const check = await runJudge(cwd, 5000)
    expect(check?.value).toBe(0.95)
    expect(open()).toBe(false)
    put(input, input === "measure.sh" ? "echo 0.60" : input === "predictions.txt" ? "0.60" : "0.35")
    expect(judgedHolds(cwd, check!)).toBe(false)
    expect(open()).toBe(true)
    expect((await runJudge(cwd, 5000))?.value).toBe(0.6)
  }
}, 20000)

test("time-only Codex refusals expire at the next occurrence on the local clock", () => {
  const now = new Date(2026, 11, 31, 18).getTime()
  const limit = (time: string) => codexUsageLimit("You've hit your usage limit. Try again at " + time + ".", now)
  expect(limit("6:00 AM")?.resetsAt).toBe(new Date(2027, 0, 1, 6).getTime())
  expect(limit("12:05 AM")?.resetsAt).toBe(new Date(2027, 0, 1, 0, 5).getTime())
  expect(limit("21:30")?.resetsAt).toBe(new Date(2026, 11, 31, 21, 30).getTime())
  expect(limit("25:70")).toEqual({})
})

test("a new goal cannot inherit a throughput baseline and an ended goal cannot authorize paths", async () => {
  await appendScoreRow(cwd, { name: "images_per_second", goal: "max", baseline: 32, score: 32, noise: 0 })
  const core = boot({ cwd, ui: true })
  const lead = core.lab.createSession({ target: { provider: "sim" }, cwd, space: "laboratory" }), id = lead.record.id
  const writeBrief = (objective: string, known?: number) => {
    const brief = { type: "brief", problem: "Classify images", measure: "validation ROC AUC", goal: { objective, known } }
    const text = ["```roguescientist", JSON.stringify(brief), "```"].join("\n")
    lead.items.push({ kind: "assistant", id: "answer" + lead.items.length, ts: Date.now(), text, streaming: false })
  }
  const gate = () => core.helpers!.gate!(lead, [])
  try {
    const keeper = keeping.keeper!
    expect(keeper.start(id, { turns: 2, minutes: 15 }, Date.now(), { objective: "Achieve validation ROC AUC 0.90", target, quiet: true })).toBeUndefined()
    writeBrief("Improve ROC AUC")
    expect(gate().join(" ")).toContain("baseline")
    await appendScoreRow(cwd, { ...base, name: "validation ROC AUC" })
    expect(gate()).toEqual([])
    await appendScoreRow(cwd, { name: "images_per_second", score: 35, goal: "max", noise: 0 })
    expect(targetMet(cwd, kept.get(id)!.target!)).toBeUndefined()
    expect(gate().join(" ")).toContain("baseline")
    await appendScoreRow(cwd, { ...base, name: "validation ROC AUC" })
    const deadline = kept.get(id)!.until
    keeper.stop(id, "Stopped by user", undefined, "person")
    expect(gate().join(" ")).toContain("goal")
    expect(kept.has(id)).toBe(false)
    writeBrief("Improve ROC AUC", 0.96)
    expect(gate().join(" ")).toContain("goal")
    expect(kept.has(id)).toBe(false)
    expect(goalCommand(keeper, core.lab, id, "resume").set?.objective).toBe("Achieve validation ROC AUC 0.90")
    // Resume asks for its first turn immediately, consuming one of the two left.
    expect(kept.get(id)).toMatchObject({ until: deadline, turns: 1, asked: 1 })
    expect(gate()).toEqual([])
    keeper.stop(id, "Stopped again", undefined, "person")
    writeBrief("Measure the new classifier")
    expect(gate()).toEqual([])
    expect(kept.get(id)?.objective).toBe("Measure the new classifier")
    expect(readFileSync(join(cwd, SCORE_FILE), "utf8")).toContain("images_per_second")
  } finally { await core.shutdown(); kept.delete(id); core.store.close() }
})

test("a declared dynamic input invalidates the verdict even when the script names no data file", async () => {
  const file = join(cwd, "reference-1")
  writeFileSync(file, "0.95")
  writeFileSync(join(cwd, "roguescientist-judge-inputs.txt"), "reference-1\n")
  ledger({ ...base, score: 0.95 })
  setJudge(cwd, "/bin/echo 0.95")
  const result = await runJudge(cwd, 5000)
  expect(judgedHolds(cwd, result!)).toBe(true)
  writeFileSync(file, "0.60")
  expect(judgedHolds(cwd, result!)).toBe(false)
  expect(open()).toBe(true)
})

test("routine replies from a background agent share one Inbox entry and keep the transcript and decisions", async () => {
  const { lab, store } = await makeLab()
  try {
    const lead = lab.createSession({ cwd, target: { provider: "sim" } })
    const child = lab.createSession({ cwd, target: { provider: "sim" }, parentId: lead.record.id })
    const sessionId = child.record.id
    lab.raise({ sessionId, kind: "question", title: "Confirm the scope" })
    for (const text of ["say hello", "say hello again", "say goodbye"]) {
      await lab.send(sessionId, text)
      await until(() => child.record.status === "idle")
    }
    expect(store.attention().filter(a => a.kind === "question")).toHaveLength(1)
    expect(store.attention().filter(a => a.kind === "completed")).toHaveLength(1)
    expect(child.items.filter(i => i.kind === "user")).toHaveLength(3)
  } finally { await lab.shutdown(); store.close() }
})

test("the same connection wait fills one line of the conversation while new information stays visible", async () => {
  const { reduceItems } = await import("../src/core/reduce")
  const notice = { type: "notice", level: "info", text: "Codex waits and asks again: the connection to its service dropped.", wait: { tooMany: false } } as const
  const first = reduceItems([], notice)
  let items = first
  for (let i = 0; i < 8; i++) items = reduceItems(items, notice)
  expect(items).toHaveLength(1)
  items = reduceItems(items, { ...notice, text: "Retry in 10 seconds.", wait: { seconds: 10, tooMany: true } })
  items = reduceItems(items, { type: "notice", level: "error", text: "The model request failed." })
  expect(items).toHaveLength(3)
  expect(reduceItems(items, notice)).toHaveLength(4)
})
