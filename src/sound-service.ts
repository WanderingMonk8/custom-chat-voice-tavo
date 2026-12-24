import {
  parseFreesoundSearch,
  type FreesoundSearchResult,
} from './engine/freesound'

export interface FavoriteSound extends FreesoundSearchResult {
  cachedPath?: string
  savedAt: string
}

export const GLOBAL_FREESOUND_KEY = 'chatVoice.freesoundApiKey'
export const GLOBAL_FAVORITE_SOUNDS_KEY = 'chatVoice.favoriteSounds'
export const GLOBAL_SFX_VOLUME_KEY = 'chatVoice.sfxVolume'

export async function loadFreesoundKey(): Promise<string> {
  try {
    const raw = await tavo.variable.get(GLOBAL_FREESOUND_KEY, { scope: 'global' })
    return typeof raw === 'string' ? raw : ''
  } catch {
    return ''
  }
}

export async function saveFreesoundKey(key: string): Promise<void> {
  await tavo.variable.set(GLOBAL_FREESOUND_KEY, key.trim(), { scope: 'global' })
}

export async function loadFavoriteSounds(): Promise<FavoriteSound[]> {
  try {
    const raw = await tavo.variable.get(GLOBAL_FAVORITE_SOUNDS_KEY, { scope: 'global' })
    return Array.isArray(raw) ? (raw as FavoriteSound[]) : []
  } catch {
    return []
  }
}

export async function saveFavoriteSounds(list: FavoriteSound[]): Promise<void> {
  await tavo.variable.set(GLOBAL_FAVORITE_SOUNDS_KEY, list, { scope: 'global' })
}

export async function loadSfxVolume(): Promise<number> {
  try {
    const raw = Number(await tavo.variable.get(GLOBAL_SFX_VOLUME_KEY, { scope: 'global' }))
    return Number.isFinite(raw) ? Math.max(0, Math.min(1, raw)) : 0.35
  } catch {
    return 0.35
  }
}

export async function saveSfxVolume(vol: number): Promise<void> {
  const clamped = Math.max(0, Math.min(1, vol))
  await tavo.variable.set(GLOBAL_SFX_VOLUME_KEY, clamped, { scope: 'global' })
}

export async function searchFreesound(
  query: string,
  apiKey: string,
  page = 1,
): Promise<FreesoundSearchResult[]> {
  const key = apiKey.trim()
  if (!key) throw new Error('Enter a Freesound API key first.')
  const trimmed = query.trim()
  if (!trimmed) return []

  const params = new URLSearchParams({
    query: trimmed,
    page: String(Math.max(1, Math.min(50, page))),
    page_size: '15',
    fields: 'id,name,username,license,duration,previews,tags',
  })

  const res = await fetch(`https://freesound.org/apiv2/search/text/?${params}`, {
    method: 'GET',
    headers: { Authorization: `Token ${key}` },
  })
  if (res.status === 401 || res.status === 403) {
    throw new Error('Freesound rejected the API key.')
  }
  if (!res.ok) {
    throw new Error(`Freesound HTTP ${res.status}`)
  }
  const json = await res.json()
  return parseFreesoundSearch(json)
}

export async function cacheSoundPreview(sound: FreesoundSearchResult): Promise<string | undefined> {
  if (!sound.previewUrl) return undefined
  const res = await fetch(sound.previewUrl, { method: 'GET' })
  if (!res.ok) throw new Error(`Preview download HTTP ${res.status}`)
  const bytes = new Uint8Array(await res.arrayBuffer())
  const fileName = `cv-sfx-${sound.id}.mp3`
  const saved = await tavo.file.save(fileName, bytes, { scope: 'global', mimeType: 'audio/mpeg' })
  return typeof saved === 'string' ? saved : saved.path
}

export class SoundPreviewPlayer {
  private audio: HTMLAudioElement | null = null
  private activeId: number | null = null

  stop(): void {
    if (this.audio) {
      this.audio.pause()
      this.audio.src = ''
      this.audio = null
    }
    this.activeId = null
  }

  async playUrl(url: string, id: number, volume = 0.5, loop = false): Promise<void> {
    if (this.activeId === id && this.audio) {
      this.stop()
      return
    }
    this.stop()
    const el = new Audio(url)
    el.volume = Math.max(0, Math.min(1, volume))
    el.loop = loop
    this.audio = el
    this.activeId = id
    el.onended = () => {
      if (this.audio === el) {
        this.audio = null
        this.activeId = null
      }
    }
    await el.play()
  }

  async playCached(filePath: string, id: number, volume = 0.5, loop = false): Promise<void> {
    if (this.activeId === id && this.audio) {
      this.stop()
      return
    }
    this.stop()
    const raw = await tavo.file.load(filePath, { scope: 'global' })
    const bytes =
      raw instanceof ArrayBuffer
        ? new Uint8Array(raw)
        : raw instanceof Uint8Array
          ? new Uint8Array(raw)
          : new Uint8Array(0)
    const blob = new Blob([bytes], { type: 'audio/mpeg' })
    const url = URL.createObjectURL(blob)
    const el = new Audio(url)
    el.volume = Math.max(0, Math.min(1, volume))
    el.loop = loop
    this.audio = el
    this.activeId = id
    const cleanup = () => {
      URL.revokeObjectURL(url)
      if (this.audio === el) {
        this.audio = null
        this.activeId = null
      }
    }
    el.onended = cleanup
    el.onerror = cleanup
    await el.play()
  }
}
