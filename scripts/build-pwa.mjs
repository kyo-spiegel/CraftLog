import { createHash } from 'node:crypto'
import { copyFile, readdir, readFile, writeFile } from 'node:fs/promises'

// Online entry point for setup, even if an older offline shell still controls the root URL.
await copyFile('dist/index.html', 'dist/connect.html')

const files = (await readdir('dist', { recursive: true })).map(file => file.replaceAll('\\', '/'))
  .filter(file => file === 'index.html' || /\.(js|css|svg|png|webmanifest)$/.test(file) && file !== 'sw.js')
  .sort()
const hash = createHash('sha256')
for (const path of files) hash.update(await readFile('dist/' + path))
const version = hash.digest('hex').slice(0, 16)
const source = await readFile(new URL('./sw.js', import.meta.url), 'utf8')
await writeFile('dist/sw.js', `const VERSION = '${version}'\nconst FILES = ${JSON.stringify(files)}\n` + source)
await writeFile('dist/.nojekyll', '')
