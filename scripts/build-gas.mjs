import { copyFile, mkdir } from 'node:fs/promises'
import { build } from 'esbuild'

await mkdir('dist-gas', { recursive: true })
await build({
  entryPoints: ['gas/src/main.ts'], bundle: true, platform: 'browser', target: 'es2020', minify: true,
  format: 'iife', globalName: 'CraftLog', outfile: 'dist-gas/CraftLog.gs',
})
await Promise.all(['Entry.gs', 'appsscript.json'].map(file => copyFile('gas/' + file, 'dist-gas/' + file)))
