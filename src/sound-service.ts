import {
  isFreesoundImportLicense,
  parseFreesoundSearch,
  rankAutomaticFreesoundResults,
  type FreesoundSearchResult,
} from './engine/freesound'
import {
  DEFAULT_AMBIENCE_VOLUME,
  soundCategoryGain,
} from './engine/sound-mix'

export type SoundKind = 'event' | 'ambience'

export interface FavoriteSound {
  id: number
  assetId: string
  kind: SoundKind
  name: string
  username: string
  license: string
  duration: number
  url: string
  previewUrl?: string
  tags?: string[]
  description?: string
  triggers?: string[]
  source: 'freesound' | 'upload'
  cachedPath?: string
  savedAt: string
  autoCached?: boolean
}

export interface SoundSettings {
  enableEvents: boolean
  enableAmbience: boolean
  autoFreesound: boolean
  eventVolume: number
  ambienceVolume: number
}

export interface PlannedSoundCue {
  kind: SoundKind
  action: 'play' | 'stop' | 'scene'
  assetId?: string
  boundaryIndex: number
  anchor: string
}

export interface MissingSoundCue {
  kind: SoundKind
  query: string
  anchor: string
}

export interface SceneSoundPlan {
  cues: PlannedSoundCue[]
  missing: MissingSoundCue[]
}

export const GLOBAL_FREESOUND_KEY = 'chatVoice.freesoundApiKey'
export const GLOBAL_FAVORITE_SOUNDS_KEY = 'chatVoice.favoriteSounds'
export const GLOBAL_AUTO_SOUNDS_KEY = 'chatVoice.autoSoundCache'
export const GLOBAL_SOUND_SETTINGS_KEY = 'chatVoice.soundSettings'

export const DEFAULT_SOUND_SETTINGS: SoundSettings = {
  enableEvents: false,
  enableAmbience: false,
  autoFreesound: false,
  eventVolume: 0.8,
  ambienceVolume: DEFAULT_AMBIENCE_VOLUME,
}

const MAX_AUTO_CACHE_ITEMS = 40
const MAX_UPLOAD_BYTES = 48 * 1024 * 1024
const MAX_UPLOAD_SECONDS = 180

export function normalizeSoundAsset(raw: Partial<FavoriteSound> & { id: number; name: string }): FavoriteSound {
  const kind: SoundKind = raw.kind === 'ambience' ? 'ambience' : 'event'
  return {
    id: raw.id,
    assetId: typeof raw.assetId === 'string' && raw.assetId ? raw.assetId : `snd_${raw.id}`,
    kind,
    name: raw.name,
    username: typeof raw.username === 'string' ? raw.username : 'Local',
    license: typeof raw.license === 'string' ? raw.license : 'User upload',
    duration: Number.isFinite(raw.duration) ? Number(raw.duration) : 0,
    url: typeof raw.url === 'string' ? raw.url : '',
    ...(raw.previewUrl ? { previewUrl: raw.previewUrl } : {}),
    ...(Array.isArray(raw.tags) ? { tags: raw.tags } : {}),
    ...(typeof raw.description === 'string' ? { description: raw.description } : {}),
    ...(Array.isArray(raw.triggers) ? { triggers: raw.triggers } : {}),
    source: raw.source === 'upload' ? 'upload' : 'freesound',
    ...(raw.cachedPath ? { cachedPath: raw.cachedPath } : {}),
    savedAt: typeof raw.savedAt === 'string' ? raw.savedAt : new Date().toISOString(),
    ...(raw.autoCached ? { autoCached: true } : {}),
  }
}

export async function loadFreesoundKey(): Promise<string> {
  try {
    const raw = await tavo.variable.get(GLOBAL_FREESOUND_KEY, 'global')
    return typeof raw === 'string' ? raw : ''
  } catch {
    return ''
  }
}

export async function saveFreesoundKey(key: string): Promise<void> {
  await tavo.variable.set(GLOBAL_FREESOUND_KEY, key.trim(), 'global')
}

export async function loadSoundSettings(): Promise<SoundSettings> {
  try {
    const raw = (await tavo.variable.get(GLOBAL_SOUND_SETTINGS_KEY, 'global')) as Partial<SoundSettings> | null
    if (raw && typeof raw === 'object') {
      const clamp = (v: unknown, fallback: number) =>
        typeof v === 'number' && Number.isFinite(v) ? Math.max(0, Math.min(1, v)) : fallback
      return {
        enableEvents: raw.enableEvents === true,
        enableAmbience: raw.enableAmbience === true,
        autoFreesound: raw.autoFreesound === true,
        eventVolume: clamp(raw.eventVolume, DEFAULT_SOUND_SETTINGS.eventVolume),
        ambienceVolume: clamp(raw.ambienceVolume, DEFAULT_SOUND_SETTINGS.ambienceVolume),
      }
    }
  } catch {
    // ignore
  }
  return { ...DEFAULT_SOUND_SETTINGS }
}

export async function saveSoundSettings(settings: SoundSettings): Promise<void> {
  await tavo.variable.set(GLOBAL_SOUND_SETTINGS_KEY, settings, 'global')
}

export async function loadFavoriteSounds(): Promise<FavoriteSound[]> {
  try {
    const raw = await tavo.variable.get(GLOBAL_FAVORITE_SOUNDS_KEY, 'global')
    if (!Array.isArray(raw)) return []
    return raw
      .filter((r): r is Partial<FavoriteSound> & { id: number; name: string } =>
        Boolean(r && typeof r === 'object' && typeof (r as any).id === 'number' && typeof (r as any).name === 'string'),
      )
      .map(normalizeSoundAsset)
  } catch {
    return []
  }
}

export async function saveFavoriteSounds(list: FavoriteSound[]): Promise<void> {
  await tavo.variable.set(GLOBAL_FAVORITE_SOUNDS_KEY, list, 'global')
}

export async function loadAutoSoundCache(): Promise<FavoriteSound[]> {
  try {
    const raw = await tavo.variable.get(GLOBAL_AUTO_SOUNDS_KEY, 'global')
    if (!Array.isArray(raw)) return []
    return raw
      .filter((r): r is Partial<FavoriteSound> & { id: number; name: string } =>
        Boolean(r && typeof r === 'object' && typeof (r as any).id === 'number' && typeof (r as any).name === 'string'),
      )
      .map((r) => normalizeSoundAsset({ ...r, autoCached: true }))
  } catch {
    return []
  }
}

export async function saveAutoSoundCache(list: FavoriteSound[]): Promise<void> {
  const kept = list.slice(0, MAX_AUTO_CACHE_ITEMS)
  const evicted = list.slice(MAX_AUTO_CACHE_ITEMS)
  for (const old of evicted) {
    if (old.cachedPath) await tavo.file.delete(old.cachedPath, { scope: 'global' }).catch(() => undefined)
  }
  await tavo.variable.set(GLOBAL_AUTO_SOUNDS_KEY, kept, 'global')
}

export async function clearAutoSoundCache(): Promise<void> {
  const existing = await loadAutoSoundCache()
  for (const item of existing) {
    if (item.cachedPath) await tavo.file.delete(item.cachedPath, { scope: 'global' }).catch(() => undefined)
  }
  await tavo.variable.set(GLOBAL_AUTO_SOUNDS_KEY, [], 'global')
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

export async function cacheSoundPreview(
  sound: FreesoundSearchResult,
  prefix = 'cv-sfx',
): Promise<string | undefined> {
  if (!sound.previewUrl) return undefined
  const res = await fetch(sound.previewUrl, { method: 'GET' })
  if (!res.ok) throw new Error(`Preview download HTTP ${res.status}`)
  const bytes = new Uint8Array(await res.arrayBuffer())
  const fileName = `${prefix}-${sound.id}.mp3`
  const saved = await tavo.file.save(fileName, bytes, { scope: 'global', mimeType: 'audio/mpeg' })
  return typeof saved === 'string' ? saved : saved.path
}

export async function uploadLocalSound(file: File, kind: SoundKind): Promise<FavoriteSound> {
  if (file.size > MAX_UPLOAD_BYTES) {
    throw new Error('Audio file exceeds the 48 MiB limit.')
  }
  const buf = await file.arrayBuffer()
  const Ctx = window.AudioContext || (window as any).webkitAudioContext
  const ctx = new Ctx()
  let duration = 0
  try {
    const decoded = await ctx.decodeAudioData(buf.slice(0))
    duration = decoded.duration
  } finally {
    await ctx.close().catch(() => undefined)
  }
  if (!Number.isFinite(duration) || duration <= 0 || duration > MAX_UPLOAD_SECONDS) {
    throw new Error(`Audio duration must be between 0 and ${MAX_UPLOAD_SECONDS} seconds.`)
  }
  const safeExt = (file.name.split('.').pop() || 'mp3').replace(/[^a-zA-Z0-9]/g, '').toLowerCase() || 'mp3'
  const id = Date.now()
  const fileName = `cv-upload-${id}.${safeExt}`
  const saved = await tavo.file.save(fileName, new Uint8Array(buf), {
    scope: 'global',
    mimeType: file.type || 'audio/mpeg',
  })
  const filePath = typeof saved === 'string' ? saved : saved.path
  return normalizeSoundAsset({
    id,
    assetId: `upload_${id}`,
    kind,
    name: file.name.replace(/\.[^.]+$/, '').slice(0, 120),
    username: 'Local',
    license: 'User upload',
    duration: Math.round(duration * 10) / 10,
    url: '',
    source: 'upload',
    cachedPath: filePath,
    savedAt: new Date().toISOString(),
  })
}

export function inferSoundKind(item: Pick<FreesoundSearchResult, 'name' | 'duration' | 'tags'>): SoundKind {
  const hay = `${item.name} ${(item.tags || []).join(' ')}`.toLowerCase()
  if (
    item.duration >= 12 ||
    /\b(ambience|ambient|background|loop|rain|wind|forest|creek|fireplace|ocean|waves|crowd|city|traffic|room tone|hum|drone|cafe|storm)\b/.test(hay)
  ) {
    return 'ambience'
  }
  return 'event'
}

export function computeSoundCategoryGain(buffer: AudioBuffer, kind: SoundKind): number {
  const channels: Float32Array[] = []
  for (let c = 0; c < Math.min(2, buffer.numberOfChannels); c += 1) {
    channels.push(buffer.getChannelData(c))
  }
  try {
    return soundCategoryGain(channels, kind)
  } catch {
    return kind === 'ambience' ? 0.5 : 1
  }
}

export function isLicensedForAutoCache(license: string): boolean {
  return isFreesoundImportLicense(license)
}

function findBoundaryIndexForAnchor(
  anchor: string,
  segmentTexts: readonly string[],
  position: 'before' | 'after' = 'after',
): number {
  const needle = anchor.trim().toLowerCase()
  if (!needle || !segmentTexts.length) return 0
  for (let i = 0; i < segmentTexts.length; i += 1) {
    if (segmentTexts[i].toLowerCase().includes(needle)) {
      return position === 'before' ? i : Math.min(segmentTexts.length - 1, i + 1)
    }
  }
  // Fuzzy word-overlap fallback
  const words = needle.split(/\s+/).filter((w) => w.length > 3)
  let bestIdx = 0
  let bestScore = 0
  for (let i = 0; i < segmentTexts.length; i += 1) {
    const low = segmentTexts[i].toLowerCase()
    const score = words.reduce((acc, w) => acc + (low.includes(w) ? 1 : 0), 0)
    if (score > bestScore) {
      bestScore = score
      bestIdx = i
    }
  }
  return bestScore > 0
    ? (position === 'before' ? bestIdx : Math.min(segmentTexts.length - 1, bestIdx + 1))
    : 0
}

export async function planSceneSoundCues(opts: {
  rawMessage: string
  segmentTexts: readonly string[]
  library: readonly FavoriteSound[]
  settings: SoundSettings
  freesoundKey?: string
  onLog?: (msg: string) => void
}): Promise<SceneSoundPlan> {
  const { rawMessage, segmentTexts, library, settings, freesoundKey, onLog } = opts
  const empty: SceneSoundPlan = { cues: [], missing: [] }
  if (!settings.enableEvents && !settings.enableAmbience) return empty
  const canGen = await tavo.text.isAvailable().catch(() => false)
  if (!canGen) return empty

  const allowedKinds = new Set<SoundKind>()
  if (settings.enableEvents) allowedKinds.add('event')
  if (settings.enableAmbience) allowedKinds.add('ambience')

  const eligible = library.filter((s) => allowedKinds.has(s.kind)).slice(0, 32)
  const libSummary = eligible.map((s) => ({
    id: s.assetId,
    kind: s.kind,
    name: s.name,
    tags: (s.tags || []).slice(0, 8),
    triggers: (s.triggers || []).slice(0, 8),
    description: s.description || '',
  }))

  const prompt = [
    'Plan scene-grounded sound cues for this roleplay message.',
    `Enabled kinds: ${[...allowedKinds].join(', ')}.`,
    'Only propose sounds actually happening in the present scene (not metaphors, memories, or hypotheticals).',
    'Return ONLY JSON with shape:',
    '{"cues":[{"kind":"event"|"ambience","action":"play"|"stop"|"scene","assetId":"<id from library>","anchor":"exact short phrase from message","position":"before"|"after"}],"missing":[{"kind":"event"|"ambience","query":"short generic freesound query","anchor":"exact short phrase from message"}]}',
    'Limit: at most 4 cues and at most 2 missing suggestions. If no sound fits, return {"cues":[],"missing":[]}.',
    '',
    'Library:',
    JSON.stringify(libSummary),
    '',
    'Message:',
    rawMessage.slice(0, 4000),
  ].join('\n')

  try {
    const raw = await tavo.text.generate(prompt, {
      context: false,
      timeout: 20_000,
      settings: { temperature: 0.1, maxCompletionTokens: 500 },
    })
    const cleaned = raw.trim().replace(/^```(?:json)?\s*/iu, '').replace(/\s*```$/u, '')
    const match = /\{[\s\S]*\}/.exec(cleaned)
    if (!match) return empty
    const parsed = JSON.parse(match[0]) as { cues?: unknown[]; missing?: unknown[] }

    const assetIds = new Set(eligible.map((s) => s.assetId))
    const cues: PlannedSoundCue[] = []
    for (const row of Array.isArray(parsed.cues) ? parsed.cues.slice(0, 8) : []) {
      if (!row || typeof row !== 'object') continue
      const item = row as Record<string, unknown>
      const kind = item.kind === 'ambience' ? 'ambience' : item.kind === 'event' ? 'event' : null
      if (!kind || !allowedKinds.has(kind)) continue
      const action = item.action === 'stop' || item.action === 'scene' ? item.action : 'play'
      const anchor = typeof item.anchor === 'string' ? item.anchor.trim() : ''
      if (action === 'play') {
        const assetId = typeof item.assetId === 'string' ? item.assetId : ''
        if (!assetIds.has(assetId)) continue
        const pos = item.position === 'before' ? 'before' : 'after'
        cues.push({
          kind,
          action: 'play',
          assetId,
          anchor,
          boundaryIndex: findBoundaryIndexForAnchor(anchor, segmentTexts, pos),
        })
      } else if (kind === 'ambience') {
        cues.push({
          kind: 'ambience',
          action,
          ...(typeof item.assetId === 'string' && assetIds.has(item.assetId) ? { assetId: item.assetId } : {}),
          anchor,
          boundaryIndex: findBoundaryIndexForAnchor(anchor, segmentTexts, 'after'),
        })
      }
    }

    const missing: MissingSoundCue[] = []
    for (const row of Array.isArray(parsed.missing) ? parsed.missing.slice(0, 2) : []) {
      if (!row || typeof row !== 'object') continue
      const item = row as Record<string, unknown>
      const kind = item.kind === 'ambience' ? 'ambience' : item.kind === 'event' ? 'event' : null
      const query = typeof item.query === 'string' ? item.query.trim() : ''
      const anchor = typeof item.anchor === 'string' ? item.anchor.trim() : ''
      if (kind && allowedKinds.has(kind) && query.length >= 3 && query.length <= 60) {
        missing.push({ kind, query, anchor })
      }
    }

    // Optional automatic Freesound lookup (separate cache, CC0/CC-BY only, max 2 searches)
    if (settings.autoFreesound && freesoundKey?.trim() && missing.length > 0) {
      const autoCache = await loadAutoSoundCache()
      let added = 0
      for (const sug of missing.slice(0, 2)) {
        try {
          const found = await searchFreesound(sug.query, freesoundKey, 1)
          const ranked = rankAutomaticFreesoundResults(sug.query, sug.kind, found)
          const pick = ranked[0]
          if (!pick) continue
          if (autoCache.some((c) => c.id === pick.id)) {
            const existing = autoCache.find((c) => c.id === pick.id)!
            cues.push({
              kind: sug.kind,
              action: 'play',
              assetId: existing.assetId,
              anchor: sug.anchor,
              boundaryIndex: findBoundaryIndexForAnchor(sug.anchor, segmentTexts, sug.kind === 'event' ? 'after' : 'before'),
            })
            continue
          }
          const cachedPath = await cacheSoundPreview(pick, 'cv-auto')
          const asset = normalizeSoundAsset({
            ...pick,
            assetId: `auto_${pick.id}`,
            kind: sug.kind,
            source: 'freesound',
            cachedPath,
            autoCached: true,
            savedAt: new Date().toISOString(),
          })
          autoCache.unshift(asset)
          added += 1
          cues.push({
            kind: sug.kind,
            action: 'play',
            assetId: asset.assetId,
            anchor: sug.anchor,
            boundaryIndex: findBoundaryIndexForAnchor(sug.anchor, segmentTexts, sug.kind === 'event' ? 'after' : 'before'),
          })
          onLog?.(`Auto-cached Freesound ${sug.kind}: ${asset.name}`)
        } catch (err) {
          onLog?.(`Auto Freesound lookup failed for "${sug.query}": ${err instanceof Error ? err.message : String(err)}`)
        }
      }
      if (added > 0) {
        await saveAutoSoundCache(autoCache)
      }
    }

    onLog?.(`SFX scene plan: ${cues.length} cue(s), ${missing.length} missing suggestion(s).`)
    return { cues, missing }
  } catch (err) {
    onLog?.(`SFX scene plan failed: ${err instanceof Error ? err.message : String(err)}`)
    return empty
  }
}

export async function decodeSoundAsset(
  sound: FavoriteSound,
  ctx: AudioContext,
): Promise<AudioBuffer | null> {
  try {
    let ab: ArrayBuffer | null = null
    if (sound.cachedPath) {
      const raw = await tavo.file.load(sound.cachedPath, { scope: 'global' })
      ab = raw instanceof ArrayBuffer
        ? raw
        : raw instanceof Uint8Array
          ? new Uint8Array(raw).buffer
          : null
    } else if (sound.previewUrl) {
      const res = await fetch(sound.previewUrl, { method: 'GET' })
      if (res.ok) ab = await res.arrayBuffer()
    }
    if (!ab || ab.byteLength === 0) return null
    return await ctx.decodeAudioData(ab.slice(0))
  } catch {
    return null
  }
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
