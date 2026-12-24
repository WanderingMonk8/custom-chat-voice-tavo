import { readCommunityVoiceList, type CommunityVoice } from './engine/core'

export interface CatalogVoice {
  id: string
  name: string
  provider: 'fish'
  gender?: '' | 'male' | 'female'
  description?: string
  category?: string
  language?: string
  languages?: string[]
  author?: string
  likeCount?: number
  taskCount?: number
  licensed?: boolean
  licensedNote?: string | null
  communityLink?: string
  previewUrl?: string
  tags?: string[]
}

export interface FishCatalogQuery {
  title?: string
  tags?: string[]
  language?: string
  sortBy?: 'score' | 'task_count' | 'created_at'
  pageNumber?: number
  pageSize?: number
}

export interface FishCatalogResponse {
  items: CatalogVoice[]
  total: number
  hasMore: boolean
  pageNumber: number
}

export const GLOBAL_FAVORITE_VOICES_KEY = 'chatVoice.favoriteVoices'
export const GLOBAL_FISH_KEY = 'chatVoice.fishApiKey'
const FAVORITE_VOICES_BACKUP_FILE = 'chat-voice-favorite-voices.json'
const FISH_AUDIO_MODEL_URL = 'https://api.fish.audio/model'

export const FISH_CATALOG_LANGUAGES = [
  { value: '', label: 'Any language' },
  { value: 'en', label: 'English' },
  { value: 'zh', label: 'Chinese' },
  { value: 'ja', label: 'Japanese' },
  { value: 'ko', label: 'Korean' },
  { value: 'es', label: 'Spanish' },
  { value: 'fr', label: 'French' },
  { value: 'de', label: 'German' },
  { value: 'pt', label: 'Portuguese' },
  { value: 'ru', label: 'Russian' },
  { value: 'it', label: 'Italian' },
  { value: 'ar', label: 'Arabic' },
  { value: 'hi', label: 'Hindi' },
  { value: 'vi', label: 'Vietnamese' },
  { value: 'th', label: 'Thai' },
  { value: 'id', label: 'Indonesian' },
] as const

export function inferVoiceGender(voice: Pick<CatalogVoice, 'name' | 'description' | 'tags' | 'gender'>): '' | 'male' | 'female' {
  if (voice.gender === 'male' || voice.gender === 'female') return voice.gender
  const hay = `${voice.name} ${voice.description || ''} ${(voice.tags || []).join(' ')}`.toLowerCase()
  const hasFemale = /\b(female|woman|women|girl|girls|lady|actress|she|her)\b/.test(hay)
  const hasMale = /\b(male|man|men|boy|boys|gentleman|actor|deep voice|he|his)\b/.test(hay)
  if (hasFemale && !hasMale) return 'female'
  if (hasMale && !hasFemale) return 'male'
  return ''
}

export function filterVoices(voices: CatalogVoice[], query: string): CatalogVoice[] {
  const q = query.trim().toLowerCase()
  if (!q) return voices
  return voices.filter((v) =>
    v.name.toLowerCase().includes(q) ||
    v.id.toLowerCase().includes(q) ||
    (v.author || '').toLowerCase().includes(q) ||
    (v.description || '').toLowerCase().includes(q) ||
    (v.tags || []).some((t) => t.toLowerCase().includes(q)),
  )
}

export async function loadFishApiKey(): Promise<string> {
  try {
    const raw = await tavo.variable.get(GLOBAL_FISH_KEY, 'global')
    return typeof raw === 'string' ? raw : ''
  } catch {
    return ''
  }
}

export async function saveFishApiKey(key: string): Promise<void> {
  await tavo.variable.set(GLOBAL_FISH_KEY, key.trim(), 'global')
}

function extractSampleUrls(rawPayload: unknown): Map<string, string> {
  const map = new Map<string, string>()
  const root = rawPayload && typeof rawPayload === 'object' ? (rawPayload as Record<string, any>) : null
  const list = Array.isArray(root?.items)
    ? root.items
    : Array.isArray(root?.data)
      ? root.data
      : Array.isArray(root?.models)
        ? root.models
        : []
  for (const item of list) {
    const id = String(item?._id || item?.id || '')
    const sample = Array.isArray(item?.samples) ? item.samples[0] : null
    if (id && typeof sample?.audio === 'string' && sample.audio) {
      map.set(id, sample.audio)
    }
  }
  return map
}

function toCatalogVoice(voice: CommunityVoice, previewUrl?: string): CatalogVoice {
  return {
    id: voice.id,
    name: voice.title || voice.id,
    provider: 'fish',
    description: voice.description || '',
    category: voice.category || '',
    languages: voice.languages || [],
    language: (voice.languages || []).join(', '),
    author: voice.author || '',
    likeCount: voice.likeCount,
    taskCount: voice.taskCount,
    licensed: voice.licensed,
    licensedNote: voice.licensedNote,
    communityLink: voice.communityLink,
    tags: voice.tags || [],
    ...(previewUrl ? { previewUrl } : {}),
  }
}

export async function searchFishCommunityCatalog(
  apiKey: string,
  query: FishCatalogQuery,
  baseUrl = '',
): Promise<FishCatalogResponse> {
  const key = apiKey.trim()
  if (!key) {
    throw new Error('Add your Fish Audio API key in the Catalog tab first.')
  }

  const params = new URLSearchParams()
  const title = (query.title ?? '').trim()
  if (title) params.set('title', title.slice(0, 128))
  for (const tag of (query.tags ?? []).map((t) => t.trim()).filter(Boolean).slice(0, 8)) {
    params.append('tag', tag.slice(0, 64))
  }
  const lang = (query.language ?? '').trim()
  if (lang) params.append('language', lang.slice(0, 32))

  const sortBy = query.sortBy === 'task_count' || query.sortBy === 'created_at' ? query.sortBy : 'score'
  const pageNumber = Math.max(1, Math.round(query.pageNumber ?? 1))
  const pageSize = Math.min(100, Math.max(1, Math.round(query.pageSize ?? 20)))
  params.set('sort_by', sortBy)
  params.set('page_number', String(pageNumber))
  params.set('page_size', String(pageSize))
  params.set('self', 'false')

  const endpoint = baseUrl.trim()
    ? `${baseUrl.replace(/\/+$/, '')}/model`
    : FISH_AUDIO_MODEL_URL
  const res = await fetch(`${endpoint}?${params}`, {
    method: 'GET',
    headers: { Authorization: `Bearer ${key}` },
  })

  if (res.status === 401 || res.status === 403) {
    throw new Error(`Fish Audio rejected the API key (${res.status}).`)
  }
  if (res.status === 429) {
    throw new Error('Fish Audio rate limited the catalog request. Wait a moment and retry.')
  }
  if (!res.ok) {
    throw new Error(`Fish Audio catalog HTTP ${res.status}`)
  }

  const payload = await res.json()
  const parsed = readCommunityVoiceList(payload)
  if (!parsed) {
    throw new Error('Fish Audio returned an unexpected catalog response.')
  }
  const sampleUrls = extractSampleUrls(payload)
  return {
    items: parsed.items.map((v) => toCatalogVoice(v, sampleUrls.get(v.id))),
    total: parsed.total,
    hasMore: parsed.hasMore,
    pageNumber,
  }
}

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
