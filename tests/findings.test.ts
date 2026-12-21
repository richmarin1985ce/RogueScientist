import { expect, test } from "bun:test"
import { writeFileSync } from "node:fs"
import { join } from "node:path"
import { tempDir } from "./helpers"
import { findings, onlyRepeats } from "../src/board/findings"
import { readScore } from "../src/board/score"
import { SCORE_FILE } from "../src/core/name"
import { addedByOthers, triedHere } from "../src/board/memory"

test("research loop: an unscored finding survives newer wins and reaches peers", () => {
  const cwd = tempDir("rs-findings-")
  const rows = [
    {score: 5, goal:"min", name:"side"},
    {path:"other", note:"negative trial", hypothesis:"tilt", finding:"overlap at corner", question:"Does spacing help?"},
    ...[4.95,4.94,4.93,4.92].map(score => ({path:"other", score, note:"better"})),
  ]
  writeFileSync(join(cwd, SCORE_FILE), rows.map(r => JSON.stringify(r)).join("\n"))
  for (const text of [triedHere(cwd), addedByOthers(cwd, 1, "mine").line]) {
    expect(text).toContain("overlap at corner")
    expect(text).toContain("Does spacing help?")
    expect(text).toContain("row 2")
  }
})

const ledger = (...rows: Record<string, unknown>[]) => readScore(rows.map((row,i) => ({ n:i+1, row }))).rows

test("answers are attributed to their row, withdrawing an answer reopens the question", () => {
  const q = {name:"side", goal:"min", score:5, question:"Will it pack?"}
  const a = {note:"trial", path:"rotate", answers:1, finding:"rotated"}
  const said = findings(ledger(q,a))
  expect(said).toContain("row 2 by rotate")
  expect(said).toContain("answer to row 1")
  expect(said).not.toContain("Will it pack?")
  const corrected = findings(ledger(q,a,{retracts:2,note:"invalid"}))
  expect(corrected).toContain("Will it pack?")
  expect(corrected).not.toContain("rotated")
  expect(findings(ledger(q,{score:4,origin:"outside",source:"public",finding:"published"}))).not.toContain("published")
  expect(findings(ledger(q,{score:Number.NaN,finding:"collision",note:"invalid layout"}))).toContain("failed check")
})

test("the same score is insufficient to infer an exact repeat", () => {
  const base = {score:5, goal:"min", note:"test", parameters:{seed:1, k:2}}
  const again = {...base, time:1234, parameters:{k:2,seed:1}}
  expect(onlyRepeats(ledger(base, again),1,2)).toBe(true)
  for (const change of [{job:"j2"}, {parameters:{seed:2,k:2}}, {finding:"failed"}, {note:"new"}, {path:"other"}]) {
    expect(onlyRepeats(ledger(base,{...again,...change}),1,2)).toBe(false)
  }
  expect(onlyRepeats(ledger(base, again),1,3)).toBe(false)
  expect(onlyRepeats(ledger({score:5},{score:5}),1,2)).toBe(false)
  expect(onlyRepeats(ledger(base, again, {note:"new"}),1,3)).toBe(false)
})

test("an exploratory question can be shared before a metric exists", () => {
  const cwd = tempDir("rs-findings-")
  writeFileSync(join(cwd, SCORE_FILE), JSON.stringify({note:"plan", question:"Can this be measured?"})+"\n")
  expect(triedHere(cwd)).toContain("Can this be measured?")
  expect(addedByOthers(cwd,0,"other").line).toContain("Can this be measured?")
})
