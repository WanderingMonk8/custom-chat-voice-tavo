import fs from 'node:fs'
import path from 'node:path'
import * as esbuild from 'esbuild'

const outRoot = path.resolve('dist/plugin')
fs.rmSync(outRoot, { recursive: true, force: true })
fs.mkdirSync(outRoot, { recursive: true })

// Copy static plugin assets
fs.cpSync(path.resolve('plugin'), outRoot, { recursive: true })

const common = {
  bundle: true,
  platform: 'browser',
  format: 'iife',
  target: ['es2022'],
  sourcemap: false,
  minify: true,
  logLevel: 'info',
  define: {
    'process.env.NODE_ENV': '"production"',
  },
}

await Promise.all([
  esbuild.build({
    ...common,
    entryPoints: ['src/entry.ts'],
    outfile: 'dist/plugin/entry.js',
  }),
  esbuild.build({
    ...common,
    entryPoints: ['src/chat-panel.ts'],
    outfile: 'dist/plugin/ui/chat-panel.js',
  }),
])

console.log('Built Tavo plugin bundles into dist/plugin/')
