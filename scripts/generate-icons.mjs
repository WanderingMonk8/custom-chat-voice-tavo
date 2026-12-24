import fs from 'node:fs'
import path from 'node:path'
import zlib from 'node:zlib'

function crc32(buf) {
  let crc = 0xffffffff
  for (let i = 0; i < buf.length; i += 1) {
    crc ^= buf[i]
    for (let j = 0; j < 8; j += 1) {
      crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1))
    }
  }
  return (crc ^ 0xffffffff) >>> 0
}

function chunk(type, data) {
  const typeBuf = Buffer.from(type, 'ascii')
  const lenBuf = Buffer.alloc(4)
  lenBuf.writeUInt32BE(data.length, 0)
  const crcInput = Buffer.concat([typeBuf, data])
  const crcBuf = Buffer.alloc(4)
  crcBuf.writeUInt32BE(crc32(crcInput), 0)
  return Buffer.concat([lenBuf, typeBuf, data, crcBuf])
}

function encodePng(width, height, rgba) {
  const stride = width * 4
  const raw = Buffer.alloc((stride + 1) * height)
  for (let y = 0; y < height; y += 1) {
    raw[y * (stride + 1)] = 0
    rgba.copy(raw, y * (stride + 1) + 1, y * stride, (y + 1) * stride)
  }
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(width, 0)
  ihdr.writeUInt32BE(height, 4)
  ihdr[8] = 8 // bit depth
  ihdr[9] = 6 // RGBA
  ihdr[10] = 0
  ihdr[11] = 0
  ihdr[12] = 0
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])
  return Buffer.concat([
    sig,
    chunk('IHDR', ihdr),
    chunk('IDAT', zlib.deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ])
}

function blend(rgba, idx, r, g, b, a) {
  const sa = a / 255
  const da = rgba[idx + 3] / 255
  const oa = sa + da * (1 - sa)
  if (oa <= 0) return
  rgba[idx] = Math.round((r * sa + rgba[idx] * da * (1 - sa)) / oa)
  rgba[idx + 1] = Math.round((g * sa + rgba[idx + 1] * da * (1 - sa)) / oa)
  rgba[idx + 2] = Math.round((b * sa + rgba[idx + 2] * da * (1 - sa)) / oa)
  rgba[idx + 3] = Math.round(oa * 255)
}

function drawRoundedIcon(size, bgCircle) {
  const rgba = Buffer.alloc(size * size * 4)
  const cx = size / 2
  const cy = size / 2
  const radius = size * (bgCircle ? 0.46 : 0.48)

  const bars = [
    { x: -0.26, h: 0.16, w: 0.068 },
    { x: -0.13, h: 0.30, w: 0.068 },
    { x: 0.0, h: 0.40, w: 0.072 },
    { x: 0.13, h: 0.28, w: 0.068 },
    { x: 0.26, h: 0.15, w: 0.068 },
  ]

  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const idx = (y * size + x) * 4
      const dx = x + 0.5 - cx
      const dy = y + 0.5 - cy
      const nx = dx / size
      const ny = dy / size

      if (bgCircle) {
        const dist = Math.hypot(dx, dy)
        const edge = Math.max(0, Math.min(1, radius - dist + 0.7))
        if (edge > 0) {
          const t = (x / size + y / size) * 0.5
          const r = Math.round(98 + (56 - 98) * t)
          const g = Math.round(82 + (189 - 82) * t)
          const b = Math.round(246 + (248 - 246) * t)
          blend(rgba, idx, r, g, b, Math.round(edge * 255))
        }
      } else {
        const t = (x / size + y / size) * 0.5
        rgba[idx] = Math.round(24 + (15 - 24) * t)
        rgba[idx + 1] = Math.round(22 + (32 - 22) * t)
        rgba[idx + 2] = Math.round(52 + (68 - 52) * t)
        rgba[idx + 3] = 255
        const dist = Math.hypot(dx, dy)
        const glow = Math.max(0, 1 - dist / (size * 0.42))
        if (glow > 0) {
          blend(rgba, idx, 108, 92, 246, Math.round(glow * glow * 130))
        }
      }

      for (const bar of bars) {
        const bx = Math.abs(nx - bar.x)
        const halfW = bar.w / 2
        const halfH = bar.h / 2
        const rCap = halfW
        const innerH = Math.max(0, halfH - rCap)
        const ay = Math.abs(ny)
        const dist = ay <= innerH
          ? bx - halfW
          : Math.hypot(bx, ay - innerH) - rCap
        const alpha = Math.max(0, Math.min(1, -dist * size + 0.7))
        if (alpha > 0) {
          blend(rgba, idx, 255, 255, 255, Math.round(alpha * 255))
        }
      }
    }
  }
  return encodePng(size, size, rgba)
}

fs.mkdirSync(path.resolve('plugin/icons'), { recursive: true })
fs.writeFileSync(path.resolve('plugin/icons/voice.png'), drawRoundedIcon(128, true))
fs.writeFileSync(path.resolve('plugin/cover.png'), drawRoundedIcon(512, false))
console.log('Generated plugin/icons/voice.png (128x128) and plugin/cover.png (512x512)')
