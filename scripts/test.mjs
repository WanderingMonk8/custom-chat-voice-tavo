import { execFileSync } from 'node:child_process'
import * as esbuild from 'esbuild'

await esbuild.build({
  entryPoints: ['src/speaker-service.test.ts'],
  bundle: true,
  platform: 'node',
  format: 'esm',
  outfile: 'dist/speaker-service.test.mjs',
})

execFileSync(process.execPath, ['--test', 'dist/speaker-service.test.mjs'], {
  stdio: 'inherit',
})
