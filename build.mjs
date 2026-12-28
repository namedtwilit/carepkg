import { execSync } from "node:child_process"
import { cp, readdir, readFile, rm, writeFile } from "node:fs/promises"

import { build } from "esbuild"

const SRC = "web"
const OUT = "dist"

const commit = execSync("git rev-parse --short HEAD").toString().trim()

await rm(OUT, { recursive: true, force: true })
await cp(SRC, OUT, { recursive: true })

const files = await readdir(SRC)
const code = files.filter(f => f.endsWith(".js") || f.endsWith(".css")).map(f => `${SRC}/${f}`)
await build({ entryPoints: code, outdir: OUT, minify: true, allowOverwrite: true, logLevel: "warning" })

for (const f of files.filter(f => f.endsWith(".html"))) {
  const html = await readFile(`${SRC}/${f}`, "utf8")
  const small = html.replace("<html ", `<html data-git-hash="${commit}" `).replace(/\n\s*/g, "")
  await writeFile(`${OUT}/${f}`, small)
}

console.log(`build    ${code.length} files minified    commit ${commit}`)
