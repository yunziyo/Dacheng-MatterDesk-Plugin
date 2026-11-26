/**
 * Builds the browser half of the plugin.
 *
 * Harness loads a Client plugin as a classic script that registers a lazy
 * CommonJS factory under the package name, and supplies React through the
 * factory's `require`. esbuild bundles the sources to CommonJS with React left
 * external, and this script wraps the result in that registration.
 */
import { build } from 'esbuild'
import { mkdir, readFile, writeFile } from 'node:fs/promises'

const pkg = JSON.parse(await readFile(new URL('./package.json', import.meta.url), 'utf8'))

const result = await build({
  entryPoints: ['src/client/index.jsx'],
  bundle: true,
  format: 'cjs',
  platform: 'browser',
  target: 'es2022',
  jsx: 'automatic',
  external: ['react', 'react-dom', 'react/jsx-runtime'],
  loader: { '.css': 'text' },
  write: false,
  legalComments: 'none',
})

const code = result.outputFiles[0].text
const wrapped = [
  'window.__ModuleLoader__.load({',
  `  id: ${JSON.stringify(pkg.name)},`,
  '  factory(require) {',
  '    const module = { exports: {} };',
  '    const exports = module.exports;',
  code,
  '    return module.exports;',
  '  },',
  '});',
  '',
].join('\n')

await mkdir(new URL('./dist/', import.meta.url), { recursive: true })
await writeFile(new URL('./dist/client.js', import.meta.url), wrapped)
console.log(`built dist/client.js (${(wrapped.length / 1024).toFixed(1)} KB)`)
