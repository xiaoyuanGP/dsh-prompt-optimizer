import { build } from 'esbuild'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('..', import.meta.url))

await build({
  entryPoints: [`${root}src/host/index.ts`],
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node20',
  outfile: `${root}index.js`,
  legalComments: 'none',
  logLevel: 'info',
})

await build({
  entryPoints: [`${root}src/client/index.ts`],
  bundle: true,
  platform: 'browser',
  format: 'iife',
  target: 'es2022',
  outfile: `${root}client.js`,
  legalComments: 'none',
  logLevel: 'info',
})
