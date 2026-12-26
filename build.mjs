import { build } from 'esbuild'
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
const version = process.argv[2] || 'local'
if (!/^(?:[0-9a-f]{40}|local|[0-9]+\.[0-9]+\.[0-9]+)$/.test(version)) throw Error('版本无效')
const options = {
  bundle: true,
  minify: true,
  write: false,
  legalComments: 'inline',
  define: { 'process.env.NODE_ENV': '"production"' },
  tsconfigRaw: { compilerOptions: { jsx: 'react-jsx' } },
}
const b = await build({
  ...options,
  entryPoints: ['src/app/index.tsx'],
  outfile: 'bundle.js',
  platform: 'browser',
  target: ['ios15.4', 'es2021'],
  format: 'iife',
  alias: { '@': process.cwd() + '/src' },
})
const assets = { '/favicon.svg': readFileSync('./src/public/favicon.svg', 'utf8') }
for (const output of b.outputFiles)
  assets[output.path.endsWith('.js') ? '/app.js' : '/app.css'] = output.text
const nodeOptions = {
  ...options,
  format: 'esm',
  platform: 'node',
  target: 'node24',
}
const nodeRequire =
  'import {createRequire as createNodeRequire} from "node:module";const require=createNodeRequire(import.meta.url);'
const srv = await build({
  ...nodeOptions,
  entryPoints: ['src/server/service.mjs'],
  banner: {
    js:
      nodeRequire +
      'const BUNDLE_ASSETS=' +
      JSON.stringify(assets) +
      ', RELEASE=' +
      JSON.stringify(version) +
      ';',
  },
})
mkdirSync('dist', { recursive: true })
writeFileSync('dist/rent.mjs', srv.outputFiles[0].contents)
const check = await build({
  ...nodeOptions,
  entryPoints: ['src/server/check-cli.mjs'],
  banner: { js: nodeRequire },
})
writeFileSync('dist/check-mysql.mjs', check.outputFiles[0].contents)
console.log('Built', version)
