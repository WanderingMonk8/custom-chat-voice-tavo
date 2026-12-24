import type { PluginConfig, SavedRecordingEntry } from './config'
import { loadSavedRecordings, saveSavedRecordings } from './config'
import {
  createRateLimitTracker,
  synthesizeSpeech,
} from './tts-providers'

export interface SpeechSegment {
  index: number
  speaker: string
  voice: string
  text: string
  isNarration: boolean
}

export interface PlaybackProgress {
  status: 'idle' | 'synthesizing' | 'playing' | 'stopped' | 'error'
  messageId?: string
  currentSegment: number
  totalSegments: number
  currentSpeaker?: string
  detail?: string
}

export interface VoiceGainProfile {
  samples: number[]
}

const TARGET_RMS = Math.pow(10, -18 / 20) // -18 dBFS target speech loudness
const MAX_GAIN_DB = 6
const PEAK_CEILING = Math.pow(10, -1 / 20) // -1 dBFS ceiling

export function splitTextIntoSegments(
  rawSegments: Array<{ speaker: string; voice: string; text: string; isNarration: boolean }>,
  maxChars = 360,
): SpeechSegment[] {
  const out: SpeechSegment[] = []
  const pushChunk = (seg: { speaker: string; voice: string; isNarration: boolean }, chunk: string) => {
    const clean = chunk.trim()
    if (!clean) return
    out.push({
      index: out.length,
      speaker: seg.speaker,
      voice: seg.voice,
      text: clean,
      isNarration: seg.isNarration,
    })
  }

  for (const seg of rawSegments) {
    const text = seg.text.trim()
    if (!text) continue
    if (text.length <= maxChars) {
      pushChunk(seg, text)
      continue
    }
    const sentences = text.split(/(?<=[.!?…])\s+/)
    let acc = ''
    for (const sentence of sentences) {
      if (!acc) {
        if (sentence.length <= maxChars) {
          acc = sentence
        } else {
          // Split long sentence at clause or word boundaries
          let rem = sentence
          while (rem.length > maxChars) {
            let cut = rem.lastIndexOf(',', maxChars)
            if (cut < maxChars * 0.4) cut = rem.lastIndexOf(' ', maxChars)
            if (cut < 1) cut = maxChars
            pushChunk(seg, rem.slice(0, cut))
            rem = rem.slice(cut).trimStart()
          }
          acc = rem
        }
      } else if (acc.length + 1 + sentence.length <= maxChars) {
        acc = `${acc} ${sentence}`
      } else {
        pushChunk(seg, acc)
        acc = sentence
      }
    }
    if (acc) pushChunk(seg, acc)
  }
  return out
}

function measureSilenceGatedRms(buffer: AudioBuffer): { rms: number; peak: number } {
  const channels = buffer.numberOfChannels
  const length = buffer.length
  let peak = 0
  let sumSq = 0
  let count = 0
  const gate = 0.008 // ~ -42 dBFS noise gate
  for (let i = 0; i < length; i += 1) {
    let mono = 0
    for (let c = 0; c < channels; c += 1) {
      mono += buffer.getChannelData(c)[i]
    }
    mono /= channels
    const abs = Math.abs(mono)
    if (abs > peak) peak = abs
    if (abs >= gate) {
      sumSq += mono * mono
      count += 1
    }
  }
  const rms = count > 0 ? Math.sqrt(sumSq / count) : 0
  return { rms, peak }
}

function computeGain(
  voiceKey: string,
  buffer: AudioBuffer,
  profiles: Map<string, VoiceGainProfile>,
): number {
  const { rms, peak } = measureSilenceGatedRms(buffer)
  if (rms <= 0 || peak <= 0) return 1
  const profile = profiles.get(voiceKey) ?? { samples: [] }
  profile.samples.push(rms)
  if (profile.samples.length > 12) profile.samples.shift()
  profiles.set(voiceKey, profile)
  const avgRms = profile.samples.reduce((a, b) => a + b, 0) / profile.samples.length
  const rawGain = TARGET_RMS / avgRms
  const maxLin = Math.pow(10, MAX_GAIN_DB / 20)
  const minLin = Math.pow(10, -MAX_GAIN_DB / 20)
  const clamped = Math.min(maxLin, Math.max(minLin, rawGain))
  return Math.min(clamped, PEAK_CEILING / peak)
}

function encodeBuffersAsWav(
  items: Array<{ buffer: AudioBuffer; gain: number }>,
  sampleRate: number,
): Uint8Array {
  const totalFrames = items.reduce((sum, it) => sum + it.buffer.length, 0)
  const pcm = new Int16Array(totalFrames)
  let offset = 0
  for (const { buffer, gain } of items) {
    const ch = buffer.numberOfChannels
    for (let i = 0; i < buffer.length; i += 1) {
      let s = 0
      for (let c = 0; c < ch; c += 1) s += buffer.getChannelData(c)[i]
      s = (s / ch) * gain
      const clamped = Math.max(-1, Math.min(1, s))
      pcm[offset + i] = clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff
    }
    offset += buffer.length
  }
  const byteLength = pcm.byteLength
  const wav = new ArrayBuffer(44 + byteLength)
  const view = new DataView(wav)
  const writeStr = (o: number, str: string) => {
    for (let i = 0; i < str.length; i += 1) view.setUint8(o + i, str.charCodeAt(i))
  }
  writeStr(0, 'RIFF')
  view.setUint32(4, 36 + byteLength, true)
  writeStr(8, 'WAVE')
  writeStr(12, 'fmt ')
  view.setUint32(16, 16, true)
  view.setUint16(20, 1, true)
  view.setUint16(22, 1, true)
  view.setUint32(24, sampleRate, true)
  view.setUint32(28, sampleRate * 2, true)
  view.setUint16(32, 2, true)
  view.setUint16(34, 16, true)
  writeStr(36, 'data')
  view.setUint32(40, byteLength, true)
  new Uint8Array(wav, 44).set(new Uint8Array(pcm.buffer))
  return new Uint8Array(wav)
}

export class ChatVoiceAudioPlayer {
  private audioCtx: AudioContext | null = null
  private activeSource: AudioBufferSourceNode | null = null
  private controller: AbortController | null = null
  private voiceProfiles = new Map<string, VoiceGainProfile>()
  private runId = 0

  private ensureContext(): AudioContext {
    if (!this.audioCtx || this.audioCtx.state === 'closed') {
      const Ctx = window.AudioContext || (window as any).webkitAudioContext
      this.audioCtx = new Ctx()
    }
    return this.audioCtx
  }

  async unlock(): Promise<void> {
    try {
      const ctx = this.ensureContext()
      if (ctx.state === 'suspended') await ctx.resume()
    } catch {
      // Autoplay policies may block resume until a user gesture.
    }
  }

  stop(onProgress?: (p: PlaybackProgress) => void): void {
    this.runId += 1
    this.controller?.abort()
    this.controller = null
    if (this.activeSource) {
      try {
        this.activeSource.stop()
      } catch {
        // Ignore already-stopped source.
      }
      this.activeSource = null
    }
    onProgress?.({ status: 'stopped', currentSegment: 0, totalSegments: 0 })
  }

  async playSegments(opts: {
    chatId: string
    messageId: string
    segments: SpeechSegment[]
    config: PluginConfig
    onProgress: (p: PlaybackProgress) => void
    onLog?: (msg: string) => void
  }): Promise<void> {
    this.stop()
    const myRun = this.runId
    const controller = new AbortController()
    this.controller = controller
    const { segments, config, onProgress, onLog, chatId, messageId } = opts

    if (!segments.length) {
      onProgress({ status: 'idle', messageId, currentSegment: 0, totalSegments: 0, detail: 'Nothing to speak.' })
      return
    }

    const ctx = this.ensureContext()
    if (ctx.state === 'suspended') {
      await ctx.resume().catch(() => undefined)
    }

    const budget = createRateLimitTracker(config.rateLimitBudgetSeconds)
    const decoded = new Array<{ buffer: AudioBuffer; gain: number } | undefined>(segments.length)
    const readyWaiters = new Map<number, () => void>()
    const errors = new Map<number, Error>()

    let nextToFetch = 0
    let inFlight = 0
    let dynamicConcurrency = 1
    const maxConcurrency = Math.max(1, config.maxConcurrency)
    let completed = 0
    let recentShortCount = 0

    const notifyReady = (idx: number) => {
      const w = readyWaiters.get(idx)
      if (w) {
        readyWaiters.delete(idx)
        w()
      }
    }

    const pump = () => {
      const cap = budget.hitRateLimit ? 1 : Math.min(maxConcurrency, dynamicConcurrency)
      while (inFlight < cap && nextToFetch < segments.length && !controller.signal.aborted) {
        const idx = nextToFetch
        nextToFetch += 1
        inFlight += 1
        const seg = segments[idx]
        void (async () => {
          try {
            const bytes = await synthesizeSpeech(
              {
                text: seg.text,
                voice: seg.voice,
                config,
                signal: controller.signal,
                onRateLimitWait: (waitMs, spentMs, budgetMs) => {
                  onLog?.(
                    `HTTP 429 on seg ${idx + 1}: waiting ${Math.round(waitMs / 1000)}s ` +
                      `(${Math.round(spentMs / 1000)}/${Math.round(budgetMs / 1000)}s budget)`,
                  )
                  onProgress({
                    status: 'synthesizing',
                    messageId,
                    currentSegment: idx + 1,
                    totalSegments: segments.length,
                    currentSpeaker: seg.speaker,
                    detail: `Rate limited — retrying in ${Math.round(waitMs / 1000)}s`,
                  })
                },
              },
              budget,
            )
            const audioBuf = await ctx.decodeAudioData(bytes.slice(0))
            const gain = config.normalizeVolume
              ? computeGain(`${config.provider}:${seg.voice || 'default'}`, audioBuf, this.voiceProfiles)
              : 1
            decoded[idx] = { buffer: audioBuf, gain }
            completed += 1
            if (seg.text.length < 120) recentShortCount += 1
            if (completed >= 6 && recentShortCount <= 2 && !budget.hitRateLimit) {
              dynamicConcurrency = Math.min(maxConcurrency, dynamicConcurrency + 1)
            }
          } catch (err) {
            if (!controller.signal.aborted) {
              errors.set(idx, err instanceof Error ? err : new Error(String(err)))
            }
          } finally {
            inFlight -= 1
            notifyReady(idx)
            pump()
          }
        })()
      }
    }

    onProgress({
      status: 'synthesizing',
      messageId,
      currentSegment: 0,
      totalSegments: segments.length,
      detail: `Synthesizing ${segments.length} segment(s)...`,
    })
    pump()

    try {
      for (let i = 0; i < segments.length; i += 1) {
        if (this.runId !== myRun || controller.signal.aborted) return
        while (!decoded[i] && !errors.has(i)) {
          await new Promise<void>((resolve) => {
            readyWaiters.set(i, resolve)
          })
          if (this.runId !== myRun || controller.signal.aborted) return
        }
        const err = errors.get(i)
        if (err) throw err
        const item = decoded[i]!
        const seg = segments[i]
        onProgress({
          status: 'playing',
          messageId,
          currentSegment: i + 1,
          totalSegments: segments.length,
          currentSpeaker: seg.speaker,
        })
        await this.playOneBuffer(ctx, item.buffer, item.gain, controller.signal)
      }

      if (config.saveAudio && this.runId === myRun) {
        const allItems = decoded.filter(Boolean) as Array<{ buffer: AudioBuffer; gain: number }>
        if (allItems.length === segments.length) {
          await this.saveRecording(chatId, messageId, segments, allItems, ctx.sampleRate, config, onLog)
        }
      }

      if (this.runId === myRun) {
        onProgress({ status: 'idle', messageId, currentSegment: segments.length, totalSegments: segments.length })
      }
    } catch (err) {
      if (this.runId === myRun && !controller.signal.aborted) {
        const msg = err instanceof Error ? err.message : String(err)
        onLog?.(`Playback error: ${msg}`)
        onProgress({ status: 'error', messageId, currentSegment: 0, totalSegments: segments.length, detail: msg })
      }
    }
  }

  private playOneBuffer(
    ctx: AudioContext,
    buffer: AudioBuffer,
    gainValue: number,
    signal: AbortSignal,
  ): Promise<void> {
    return new Promise((resolve) => {
      if (signal.aborted) {
        resolve()
        return
      }
      const source = ctx.createBufferSource()
      const gain = ctx.createGain()
      source.buffer = buffer
      gain.gain.value = gainValue
      source.connect(gain)
      gain.connect(ctx.destination)
      this.activeSource = source
      const onAbort = () => {
        try {
          source.stop()
        } catch {
          // ignore
        }
        resolve()
      }
      signal.addEventListener('abort', onAbort, { once: true })
      source.onended = () => {
        signal.removeEventListener('abort', onAbort)
        if (this.activeSource === source) this.activeSource = null
        resolve()
      }
      source.start(0)
    })
  }

  async playSavedFile(filePath: string, onProgress: (p: PlaybackProgress) => void): Promise<void> {
    this.stop()
    const myRun = this.runId
    const controller = new AbortController()
    this.controller = controller
    const ctx = this.ensureContext()
    if (ctx.state === 'suspended') await ctx.resume().catch(() => undefined)
    try {
      const data = await tavo.file.load(filePath, { scope: 'global' })
      const ab: ArrayBuffer =
        data instanceof ArrayBuffer
          ? data
          : data instanceof Uint8Array
            ? new Uint8Array(data).buffer
            : new ArrayBuffer(0)
      const buf = await ctx.decodeAudioData(ab.slice(0))
      if (this.runId !== myRun) return
      onProgress({ status: 'playing', currentSegment: 1, totalSegments: 1, currentSpeaker: 'Saved WAV' })
      await this.playOneBuffer(ctx, buf, 1, controller.signal)
      if (this.runId === myRun) {
        onProgress({ status: 'idle', currentSegment: 1, totalSegments: 1 })
      }
    } catch (err) {
      if (this.runId === myRun) {
        onProgress({
          status: 'error',
          currentSegment: 0,
          totalSegments: 1,
          detail: err instanceof Error ? err.message : String(err),
        })
      }
    }
  }

  private async saveRecording(
    chatId: string,
    messageId: string,
    segments: SpeechSegment[],
    items: Array<{ buffer: AudioBuffer; gain: number }>,
    sampleRate: number,
    config: PluginConfig,
    onLog?: (msg: string) => void,
  ): Promise<void> {
    try {
      const wav = encodeBuffersAsWav(items, sampleRate)
      const fileName = `chat-voice-${chatId}-${messageId}-${Date.now()}.wav`.replace(/[^a-zA-Z0-9._-]/g, '_')
      const saved = await tavo.file.save(fileName, wav, { scope: 'global', mimeType: 'audio/wav' })
      const filePath = typeof saved === 'string' ? saved : saved.path
      const durationSeconds = items.reduce((s, it) => s + it.buffer.duration, 0)
      const speakers = new Set(segments.map((s) => s.speaker))

      const entry: SavedRecordingEntry = {
        id: `${chatId}:${messageId}:${Date.now()}`,
        chatId: String(chatId),
        messageId: String(messageId),
        filePath,
        fileName,
        createdAt: new Date().toISOString(),
        speakerCount: speakers.size,
        segmentCount: segments.length,
        durationSeconds: Math.round(durationSeconds * 10) / 10,
        bytes: wav.byteLength,
      }

      const existing = await loadSavedRecordings()
      const filtered = existing.filter((e) => !(e.chatId === entry.chatId && e.messageId === entry.messageId))
      filtered.unshift(entry)
      const max = Math.max(1, config.maxSavedRecordings)
      const removed = filtered.splice(max)
      for (const old of removed) {
        await tavo.file.delete(old.filePath, { scope: 'global' }).catch(() => undefined)
      }
      await saveSavedRecordings(filtered)
      onLog?.(`Saved recording ${fileName} (${Math.round(wav.byteLength / 1024)} KB)`)
    } catch (err) {
      onLog?.(`Failed to save recording: ${err instanceof Error ? err.message : String(err)}`)
    }
  }
}
