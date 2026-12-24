import type { PluginConfig } from './config'

export interface SynthesisRequest {
  text: string
  voice: string
  config: PluginConfig
  signal?: AbortSignal
  onRateLimitWait?: (waitMs: number, spentMs: number, budgetMs: number) => void
}

export interface RateLimitBudgetTracker {
  spentMs: number
  budgetMs: number
  hitRateLimit: boolean
}

export function createRateLimitTracker(budgetSeconds: number): RateLimitBudgetTracker {
  return {
    spentMs: 0,
    budgetMs: Math.max(0, budgetSeconds) * 1000,
    hitRateLimit: false,
  }
}

function parseRetryAfterMs(headerValue: string | null, attempt: number): number {
  if (headerValue) {
    const trimmed = headerValue.trim()
    const seconds = Number(trimmed)
    if (Number.isFinite(seconds) && seconds >= 0) {
      return Math.min(60_000, Math.max(500, Math.round(seconds * 1000)))
    }
    const dateMs = Date.parse(trimmed)
    if (Number.isFinite(dateMs)) {
      return Math.min(60_000, Math.max(500, dateMs - Date.now()))
    }
  }
  return Math.min(15_000, 1000 * 2 ** Math.min(attempt, 4))
}

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(signal.reason ?? new DOMException('Aborted', 'AbortError'))
      return
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort)
      resolve()
    }, ms)
    const onAbort = () => {
      clearTimeout(timer)
      reject(signal?.reason ?? new DOMException('Aborted', 'AbortError'))
    }
    signal?.addEventListener('abort', onAbort, { once: true })
  })
}

function wrapPcm16AsWav(pcm: Uint8Array, sampleRate = 24000, channels = 1): ArrayBuffer {
  const byteRate = sampleRate * channels * 2
  const blockAlign = channels * 2
  const buf = new ArrayBuffer(44 + pcm.byteLength)
  const view = new DataView(buf)
  const writeStr = (offset: number, s: string) => {
    for (let i = 0; i < s.length; i += 1) view.setUint8(offset + i, s.charCodeAt(i))
  }
  writeStr(0, 'RIFF')
  view.setUint32(4, 36 + pcm.byteLength, true)
  writeStr(8, 'WAVE')
  writeStr(12, 'fmt ')
  view.setUint32(16, 16, true)
  view.setUint16(20, 1, true) // PCM
  view.setUint16(22, channels, true)
  view.setUint32(24, sampleRate, true)
  view.setUint32(28, byteRate, true)
  view.setUint16(32, blockAlign, true)
  view.setUint16(34, 16, true)
  writeStr(36, 'data')
  view.setUint32(40, pcm.byteLength, true)
  new Uint8Array(buf, 44).set(pcm)
  return buf
}

function base64ToUint8Array(base64: string): Uint8Array {
  const binary = atob(base64)
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i)
  return bytes
}

function trimTrailingSlash(url: string): string {
  return url.replace(/\/+$/, '')
}

function buildProviderRequest(req: SynthesisRequest): { url: string; init: RequestInit } {
  const { config, text, voice, signal } = req
  const apiKey = config.apiKey
  const customBase = config.baseUrl ? trimTrailingSlash(config.baseUrl) : ''

  if (config.provider === 'elevenlabs') {
    if (!voice) throw new Error('ElevenLabs requires a voice ID.')
    const base = customBase || 'https://api.elevenlabs.io'
    const url = `${base}/v1/text-to-speech/${encodeURIComponent(voice)}`
    return {
      url,
      init: {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'audio/mpeg',
          ...(apiKey ? { 'xi-api-key': apiKey } : {}),
        },
        body: JSON.stringify({
          text,
          model_id: config.model || 'eleven_multilingual_v2',
        }),
        signal,
      },
    }
  }

  if (config.provider === 'fish') {
    const base = customBase || 'https://api.fish.audio'
    const url = `${base}/v1/tts`
    return {
      url,
      init: {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}),
          model: config.model || 's2-pro',
        },
        body: JSON.stringify({
          text,
          format: 'wav',
          ...(voice ? { reference_id: voice } : {}),
        }),
        signal,
      },
    }
  }

  if (config.provider === 'gemini') {
    if (!apiKey) throw new Error('Gemini TTS requires an API key.')
    const base = customBase || 'https://generativelanguage.googleapis.com'
    const model = config.model || 'gemini-2.5-flash-preview-tts'
    const url = `${base}/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`
    return {
      url,
      init: {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contents: [{ parts: [{ text }] }],
          generationConfig: {
            responseModalities: ['AUDIO'],
            speechConfig: {
              voiceConfig: {
                prebuiltVoiceConfig: { voiceName: voice || 'Kore' },
              },
            },
          },
        }),
        signal,
      },
    }
  }

  // OpenRouter TTS (OpenAI-compatible /audio/speech)
  if (config.provider === 'openrouter') {
    if (!apiKey) throw new Error('OpenRouter TTS requires an API key.')
    const base = customBase || 'https://openrouter.ai/api/v1'
    const url = base.endsWith('/audio/speech') ? base : `${base}/audio/speech`
    return {
      url,
      init: {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${apiKey}`,
        },
        body: JSON.stringify({
          model: config.model || 'mistralai/voxtral-mini-tts-2603',
          input: text,
          ...(voice ? { voice } : {}),
          response_format: 'mp3',
        }),
        signal,
      },
    }
  }

  // OpenAI-compatible TTS
  const base = customBase || 'https://api.openai.com/v1'
  const url = base.endsWith('/audio/speech') ? base : `${base}/audio/speech`
  return {
    url,
    init: {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}),
      },
      body: JSON.stringify({
        model: config.model || 'tts-1',
        input: text,
        voice: voice || 'alloy',
        response_format: 'mp3',
      }),
      signal,
    },
  }
}

export async function synthesizeSpeech(
  req: SynthesisRequest,
  budget: RateLimitBudgetTracker,
): Promise<ArrayBuffer> {
  let attempt = 0
  while (true) {
    const { url, init } = buildProviderRequest(req)
    let res: Response
    try {
      res = await fetch(url, init)
    } catch (err) {
      if (req.signal?.aborted) throw err
      const msg = err instanceof Error ? err.message : String(err)
      throw new Error(
        `Network/CORS error calling ${req.config.provider} TTS (${url}): ${msg}. ` +
          'Tavo Route B plugins make direct browser requests, so the endpoint must allow CORS.',
      )
    }

    if (res.status === 429) {
      budget.hitRateLimit = true
      const waitMs = parseRetryAfterMs(res.headers.get('retry-after'), attempt)
      if (budget.spentMs + waitMs > budget.budgetMs) {
        throw new Error(
          `TTS rate-limited (HTTP 429) and retry budget (${Math.round(budget.budgetMs / 1000)}s) exhausted.`,
        )
      }
      budget.spentMs += waitMs
      req.onRateLimitWait?.(waitMs, budget.spentMs, budget.budgetMs)
      await sleep(waitMs, req.signal)
      attempt += 1
      continue
    }

    if (!res.ok) {
      const detail = await res.text().catch(() => '')
      throw new Error(
        `${req.config.provider} TTS HTTP ${res.status}: ${detail.slice(0, 240) || res.statusText}`,
      )
    }

    if (req.config.provider === 'gemini') {
      const json = (await res.json()) as any
      const part = json?.candidates?.[0]?.content?.parts?.[0]?.inlineData
      const b64: string | undefined = part?.data
      if (!b64) {
        throw new Error('Gemini TTS returned no inline audio data.')
      }
      const bytes = base64ToUint8Array(b64)
      const mime: string = part?.mimeType || ''
      if (mime.includes('wav')) return new Uint8Array(bytes).buffer
      const rateMatch = /rate=(\d+)/i.exec(mime)
      const sampleRate = rateMatch ? Number(rateMatch[1]) : 24000
      return wrapPcm16AsWav(bytes, sampleRate, 1)
    }

    return await res.arrayBuffer()
  }
}
