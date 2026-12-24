import fs from 'node:fs'
import path from 'node:path'
import archiver from 'archiver'

const srcDir = path.resolve('dist/plugin')
const outFile = path.resolve('dist/custom-chat-voice-tavo.tpg')

if (!fs.existsSync(path.join(srcDir, 'manifest.json'))) {
  throw new Error('Missing dist/plugin/manifest.json. Run npm run build first.')
}

fs.mkdirSync(path.dirname(outFile), { recursive: true })
const output = fs.createWriteStream(outFile)
const archive = archiver('zip', { zlib: { level: 9 } })

await new Promise((resolve, reject) => {
  output.on('close', resolve)
  output.on('error', reject)
  archive.on('error', reject)
  archive.pipe(output)
  archive.directory(srcDir, false)
  void archive.finalize()
})

const bytes = fs.statSync(outFile).size
console.log(`Packaged ${outFile} (${(bytes / 1024).toFixed(1)} KB)`)
