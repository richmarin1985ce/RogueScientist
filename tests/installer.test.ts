import { expect, test } from "bun:test"
import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { tempDir } from "./helpers"

const install = readFileSync(join(import.meta.dir, "../install.sh"), "utf8")
const workflow = readFileSync(join(import.meta.dir, "../.github/workflows/pages.yml"), "utf8")

test("the page builds only the revision that passed checks on main", () => {
  expect(workflow).toContain("workflow_run:")
  expect(workflow).toContain("github.event.workflow_run.conclusion == 'success'")
  expect(workflow).toContain("github.event.workflow_run.event == 'push'")
  expect(workflow).toContain("github.event.workflow_run.head_sha == github.sha")
  expect(workflow).toContain("packaged_revision=")
})

test("the installer selects one exact revision, refuses local edits and restores the last build on package failure", () => {
  const home = tempDir("rs-install-"), bin = join(home, "bin"), dir = join(home, "app")
  const fixture = (name: string, contents: string) => {
    const file = join(bin,name)
    writeFileSync(file, "#!/bin/bash\nset -eu\n" + contents + "\n")
    chmodSync(file, 0o755)
  }
  try {
    mkdirSync(bin)
    fixture("uname", "echo Darwin")
    fixture("bun", 'test "$*" = "install --frozen-lockfile --silent"; test "$(cat .git/head)" != "$FAIL_ON"')
    fixture("git", `
      echo "$*" >> "$HOME/log"
      if [ "$1" = "-C" ]; then cd "$2"; shift 2; fi
      case "$1" in
        init) mkdir -p "$3/.git" "$3/bin"; touch "$3/bin/roguescientist";;
        remote) :;;
        config) echo "https://github.com/Venkat-RJ/RogueScientist.git";;
        fetch) :;;
        rev-parse) cat .git/head;;
        status) if [ -e "$HOME/dirty" ]; then echo " M work"; fi;;
        checkout) echo "${"$"}{!#}" > .git/head;;
        *) exit 50;;
      esac
    `)
    const a = "a".repeat(40), b = "b".repeat(40), script = join(home, "install.sh")
    writeFileSync(script, install.replace('packaged_revision=""', 'packaged_revision="' + a + '"'))
    const run = (revision = "", failOn = "") => Bun.spawnSync(["/bin/bash", script], {
      env: { HOME: home, PATH: bin + ":/usr/bin:/bin", SHELL: "/bin/bash", FAIL_ON: failOn,
        ROGUESCIENTIST_DIR: dir, ROGUESCIENTIST_BIN: bin, ROGUESCIENTIST_REVISION: revision },
    })
    const head = () => readFileSync(join(dir, ".git/head"), "utf8").trim()
    expect(run("main").success).toBe(false)
    expect(existsSync(dir)).toBe(false)
    expect(run().success).toBe(true)
    expect(head()).toBe(a)
    expect(run(b, b).success).toBe(false)
    expect(head()).toBe(a)
    expect(run(b).success).toBe(true)
    expect(head()).toBe(b)
    writeFileSync(join(home, "dirty"), "edits")
    expect(run(a).success).toBe(false)
    expect(head()).toBe(b)
    expect(readFileSync(join(home, "log"), "utf8")).not.toContain("pull")
  } finally { rmSync(home, { recursive: true, force: true }) }
})
