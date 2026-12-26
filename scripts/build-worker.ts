import { createHash } from 'node:crypto'
import { readFile, readdir, writeFile } from 'node:fs/promises'

// Pin the production worker to this exact Vite build, including hashed fonts and bundles.
const assets = (await readdir('dist/assets')).map((name) => '/assets/' + name)
const paths = [
  '/index.html',
  '/manifest.webmanifest',
  '/icon-192.png',
  '/icon-512.png',
  '/ball.svg',
  '/stadium.svg',
  ...assets.sort(),
]
const source = await readFile('public/sw.js', 'utf8')
const hash = createHash('sha256').update(source)
for (const path of paths) hash.update(path).update(await readFile('dist' + path))
const build = { name: 'krikbuzz-shell-' + hash.digest('hex').slice(0, 16), paths }
await writeFile('dist/sw.js', 'self.build = ' + JSON.stringify(build) + '\n' + source)
