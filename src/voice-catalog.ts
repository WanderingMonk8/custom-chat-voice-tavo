import type { PluginConfig, TtsProviderId } from './config'

export interface CatalogVoice {
  id: string
  name: string
  provider: TtsProviderId
  description?: string
  language?: string
  previewUrl?: string
  tags?: string[]
}

export const GLOBAL_FAVORITE_VOICES_KEY = 'chatVoice.favoriteVoices'

const GEMINI_VOICES: CatalogVoice[] = [
  'Kore', 'Puck', 'Charon', 'Fenrir', 'Aoede', 'Leda', 'Orus', 'Zephyr',
  'Autonoe', 'Callirrhoe', 'Enceladus', 'Iapetus', 'Umbriel', 'Algieba',
  'Despina', 'Erinome', 'Algenib', 'Rasalgethi', 'Laomedeia', 'Achernar',
  'Alnilam', 'Schedar', 'Gacrux', 'Pulcherrima', 'Achird', 'Zubenelgenubi',
  'Vindemiatrix', 'Sadachbia', 'Sadaltager', 'Sulafat',
].map((name) => ({
  id: name,
  name,
  provider: 'gemini' as const,
  description: 'Gemini prebuilt voice',
}))

const OPENAI_VOICES: CatalogVoice[] = [
  'alloy', 'ash', 'ballad', 'coral', 'echo', 'fable', 'nova', 'onyx', 'sage', 'shimmer', 'verse',
].map((name) => ({
  id: name,
  name,
  provider: 'openai' as const,
  description: 'OpenAI standard voice',
}))

const OPENROUTER_VOICES: CatalogVoice[] = [
  'en_paul_neutral', 'en_claire_neutral', 'alloy', 'coral', 'echo', 'nova', 'onyx', 'sage', 'shimmer',
].map((name) => ({
  id: name,
  name,
  provider: 'openrouter' as const,
  description: 'OpenRouter TTS voice',
}))

export function filterVoices(voices: CatalogVoice[], query: string): CatalogVoice[] {
  const q = query.trim().toLowerCase()
  if (!q) return voices
  return voices.filter((v) =>
    v.name.toLowerCase().includes(q) ||
    v.id.toLowerCase().includes(q) ||
    (v.description || '').toLowerCase().includes(q) ||
    (v.tags || []).some((t) => t.toLowerCase().includes(q)),
  )
}

export async function searchVoiceCatalog(
  provider: TtsProviderId,
  query: string,
  config: PluginConfig,
): Promise<CatalogVoice[]> {
  if (provider === 'gemini') return filterVoices(GEMINI_VOICES, query)
  if (provider === 'openai') return filterVoices(OPENAI_VOICES, query)
  if (provider === 'openrouter') return filterVoices(OPENROUTER_VOICES, query)

  if (provider === 'elevenlabs') {
    const base = (config.baseUrl || 'https://api.elevenlabs.io').replace(/\/+$/, '')
    const headers: Record<string, string> = {}
    if (config.apiKey) headers['xi-api-key'] = config.apiKey
    const res = await fetch(`${base}/v1/voices`, { method: 'GET', headers })
    if (!res.ok) {
      throw new Error(`ElevenLabs voices HTTP ${res.status}`)
    }
    const json = (await res.json()) as { voices?: Array<Record<string, any>> }
    const list: CatalogVoice[] = (json.voices || []).map((v) => ({
      id: String(v.voice_id || ''),
      name: String(v.name || v.voice_id || 'Voice'),
      provider: 'elevenlabs' as const,
      description: String(v.labels?.description || v.category || ''),
      language: typeof v.labels?.accent === 'string' ? v.labels.accent : undefined,
      previewUrl: typeof v.preview_url === 'string' ? v.preview_url : undefined,
    })).filter((v) => v.id)
    return filterVoices(list, query)
  }

  // Fish Audio Community models (https://api.fish.audio/model)
  const params = new URLSearchParams({
    page_size: '20',
    page_number: '1',
    sort_by: 'score',
  })
  if (query.trim()) params.set('title', query.trim())
  const base = (config.baseUrl || 'https://api.fish.audio').replace(/\/+$/, '')
  const headers: Record<string, string> = {}
  if (config.apiKey) headers.Authorization = `Bearer ${config.apiKey}`
  const res = await fetch(`${base}/model?${params}`, { method: 'GET', headers })
  if (!res.ok) {
    throw new Error(`Fish Audio catalog HTTP ${res.status}`)
  }
  const json = (await res.json()) as { items?: Array<Record<string, any>> }
  return (json.items || []).map((item) => {
    const sample = Array.isArray(item.samples) ? item.samples[0] : undefined
    const langs = Array.isArray(item.languages) ? item.languages.join(', ') : undefined
    const tags = Array.isArray(item.tags) ? item.tags.filter((t): t is string => typeof t === 'string') : []
    return {
      id: String(item._id || item.id || ''),
      name: String(item.title || item.name || item._id || 'Voice'),
      provider: 'fish' as const,
      description: typeof item.description === 'string' ? item.description.slice(0, 120) : '',
      language: langs,
      previewUrl: typeof sample?.audio === 'string' ? sample.audio : undefined,
      tags,
    }
  }).filter((v) => v.id)
}

const FAVORITE_VOICES_BACKUP_FILE = 'chat-voice-favorite-voices.json'

export async function loadFavoriteVoices(): Promise<CatalogVoice[]> {
  try {
    const raw = await tavo.variable.get(GLOBAL_FAVORITE_VOICES_KEY, 'global')
    if (Array.isArray(raw) && raw.length > 0) return raw as CatalogVoice[]
  } catch {
    // Fall through to file backup.
  }
  try {
    const rawFile = await tavo.file.load(FAVORITE_VOICES_BACKUP_FILE, { scope: 'global', encoding: 'utf8' })
    if (typeof rawFile === 'string') {
      const parsed = JSON.parse(rawFile)
      if (Array.isArray(parsed)) return parsed as CatalogVoice[]
    }
  } catch {
    // No backup yet.
  }
  return []
}

export async function saveFavoriteVoices(voices: CatalogVoice[]): Promise<void> {
  await Promise.allSettled([
    tavo.variable.set(GLOBAL_FAVORITE_VOICES_KEY, voices, 'global'),
    tavo.file.save(FAVORITE_VOICES_BACKUP_FILE, JSON.stringify(voices), {
      scope: 'global',
      encoding: 'utf8',
      mimeType: 'application/json',
    }),
  ])
}
