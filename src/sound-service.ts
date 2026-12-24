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
import {
  addExplicitAmbienceStops,
  alignSoundSourceSegments,
  competingSoundCueIndexes,
  localOpeningAmbience,
  mapSoundCueBoundaries,
  mergeOpeningSoundCues,
  parseMissingSoundSuggestions,
  parseSoundScenePlan,
  shortlistSoundPlannerAssets,
  soundOpeningExcerpt,
  type SoundSceneCue,
} from './engine/sound-scene'
import type { FavoriteSound as CoreFavoriteSound } from './engine/sound-library'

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
  openingWaitSeconds: number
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
  openingWaitSeconds: 0,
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
        openingWaitSeconds: typeof raw.openingWaitSeconds === 'number' && Number.isFinite(raw.openingWaitSeconds)
          ? Math.max(0, Math.min(10, Math.round(raw.openingWaitSeconds)))
          : 0,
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

function toCoreSoundLibrary(library: readonly FavoriteSound[]): CoreFavoriteSound[] {
  return library.map((s) => ({
    id: s.assetId,
    name: s.name,
    description: s.description || '',
    tags: [...(s.tags || []), ...(s.triggers || [])],
    kind: s.kind,
    duration: s.duration,
    source: s.source,
    license: s.license,
    username: s.username,
    url: s.url,
  }))
}

async function resolveCompetingCuesWithJev(
  cues: SoundSceneCue[],
  message: string,
  library: readonly CoreFavoriteSound[],
  onLog?: (msg: string) => void,
): Promise<SoundSceneCue[]> {
  const competing = competingSoundCueIndexes(cues)
  if (!competing.length || typeof tavo === 'undefined' || !tavo.decision?.isAvailable || !tavo.decision?.evaluate) {
    return cues
  }
  const avail = await tavo.decision.isAvailable().catch(() => false)
  if (!avail) return cues

  const libMap = new Map(library.map((s) => [s.id, s]))
  const criteria: Record<string, string> = { keep_all: 'Keep both cues' }
  competing.slice(0, 6).forEach((idx, pos) => {
    const c = cues[idx]
    const asset = c.assetId ? libMap.get(c.assetId) : undefined
    criteria[`drop_${pos}`] = `Drop ${c.kind} "${asset?.name || c.action}" at "${c.anchor.slice(0, 60)}"`
  })

  try {
    const res = await tavo.decision.evaluate(
      {
        state: {
          message: message.slice(0, 3000),
          competingCues: competing.slice(0, 6).map((idx) => ({
            kind: cues[idx].kind,
            action: cues[idx].action,
            anchor: cues[idx].anchor,
            name: cues[idx].assetId ? libMap.get(cues[idx].assetId)?.name : undefined,
          })),
        },
        questions: {
          resolve_overlap: {
            type: 'choice',
            instructions: 'Two or more sound cues overlap. Choose whether to keep both or drop the weaker/redundant cue.',
            criteria,
          },
        },
      },
      { timeout: 12_000 },
    )
    const ans = res?.answers?.resolve_overlap
    if (ans?.type === 'choice' && ans.choice?.startsWith('drop_')) {
      const dropPos = Number(ans.choice.slice(5))
      const dropIdx = competing[dropPos]
      if (typeof dropIdx === 'number') {
        onLog?.(`Jev SFX review dropped overlapping cue #${dropIdx + 1}`)
        return cues.filter((_, i) => i !== dropIdx)
      }
    }
  } catch (err) {
    onLog?.(`Jev SFX competing-cue review skipped: ${err instanceof Error ? err.message : String(err)}`)
  }
  return cues
}

export async function planSceneSoundCues(opts: {
  rawMessage: string
  segmentTexts: readonly string[]
  library: readonly FavoriteSound[]
  settings: SoundSettings
  freesoundKey?: string
  useJev?: boolean
  onLog?: (msg: string) => void
}): Promise<SceneSoundPlan> {
  const { rawMessage, segmentTexts, library, settings, freesoundKey, useJev = true, onLog } = opts
  const empty: SceneSoundPlan = { cues: [], missing: [] }
  if (!settings.enableEvents && !settings.enableAmbience) return empty
  const canGen = await tavo.text.isAvailable().catch(() => false)
  if (!canGen) return empty

  const allowedKinds = new Set<SoundKind>()
  if (settings.enableEvents) allowedKinds.add('event')
  if (settings.enableAmbience) allowedKinds.add('ambience')

  const eligible = library.filter((s) => allowedKinds.has(s.kind))
  const coreLib = toCoreSoundLibrary(eligible)
  const shortlisted = shortlistSoundPlannerAssets(rawMessage, coreLib, 32)
  const libSummary = shortlisted.map((s) => ({
    id: s.id,
    kind: s.kind,
    name: s.name,
    tags: s.tags.slice(0, 10),
    description: s.description,
  }))

  const buildPrompt = (text: string, maxCues: number) => [
    'Plan scene-grounded sound cues for this roleplay message.',
    `Enabled kinds: ${[...allowedKinds].join(', ')}.`,
    'Only propose sounds actually happening in the present scene (not metaphors, memories, or hypotheticals).',
    'Return ONLY JSON with shape:',
    '{"cues":[{"kind":"event"|"ambience","action":"play"|"stop"|"scene","assetId":"<id from library>","anchor":"exact unique phrase from message","position":"before"|"after"}],"missing":[{"kind":"event"|"ambience","query":"short generic freesound query","anchor":"exact unique phrase from message"}]}',
    `Limit: at most ${maxCues} cues and at most 2 missing suggestions. If no sound fits, return {"cues":[],"missing":[]}.`,
    '',
    'Library:',
    JSON.stringify(libSummary),
    '',
    'Message:',
    text,
  ].join('\n')

  try {
    // Run bounded opening-only plan concurrently with the full message plan
    const excerpt = soundOpeningExcerpt(rawMessage, 420)
    const openingPromise = excerpt.length > 0 && excerpt.length < rawMessage.length
      ? tavo.text.generate(buildPrompt(excerpt, 4), {
          context: false,
          timeout: 12_000,
          settings: { temperature: 0.1, maxCompletionTokens: 320 },
        }).then((r) => parseSoundScenePlan(r, rawMessage, coreLib)).catch(() => [])
      : Promise.resolve<SoundSceneCue[]>([])

    const fullPromise = tavo.text.generate(buildPrompt(rawMessage.slice(0, 4500), 8), {
      context: false,
      timeout: 20_000,
      settings: { temperature: 0.1, maxCompletionTokens: 600 },
    })

    const waitMs = Math.max(0, Math.min(10, settings.openingWaitSeconds)) * 1000
    let openingCues: SoundSceneCue[] = []
    if (waitMs > 0) {
      openingCues = await Promise.race([
        openingPromise,
        new Promise<SoundSceneCue[]>((resolve) => setTimeout(() => resolve([]), waitMs)),
      ])
    } else {
      openingCues = await openingPromise
    }

    const alignedSegs = alignSoundSourceSegments(rawMessage, segmentTexts)
    const rawFull = await fullPromise
    const fullCues = parseSoundScenePlan(rawFull, rawMessage, coreLib)
    let merged: SoundSceneCue[] = mergeOpeningSoundCues(
      openingCues,
      fullCues,
      alignedSegs,
      rawMessage.length,
      segmentTexts.length,
    )

    // Conservative local opening ambience fast-path when no ambience cue is planned yet
    if (settings.enableAmbience && !merged.some((c) => c.kind === 'ambience')) {
      const localAmb = localOpeningAmbience(rawMessage, coreLib)
      if (localAmb) merged.unshift(localAmb)
    }

    // Add explicit scene-change ambience stop cues from sound-scene.ts
    const assetNameMap = new Map(coreLib.map((s) => [s.id, s.name]))
    merged = addExplicitAmbienceStops(rawMessage, merged, assetNameMap)

    // Resolve competing/overlapping cues via Jev Decisions when enabled
    if (useJev && competingSoundCueIndexes(merged).length > 0) {
      merged = await resolveCompetingCuesWithJev(merged, rawMessage, coreLib, onLog)
    }

    // Align cues to exact speech segment boundaries via sound-scene.ts
    const mapped = mapSoundCueBoundaries(merged, alignedSegs, rawMessage.length, rawMessage)
    const cues: PlannedSoundCue[] = mapped
      .filter((m) => allowedKinds.has(m.cue.kind))
      .map((m) => ({
        kind: m.cue.kind,
        action: m.cue.action,
        ...(m.cue.assetId ? { assetId: m.cue.assetId } : {}),
        boundaryIndex: Math.max(0, Math.min(segmentTexts.length, m.boundary)),
        anchor: m.cue.anchor,
      }))

    const missing: MissingSoundCue[] = parseMissingSoundSuggestions(rawFull, rawMessage)
      .filter((s) => allowedKinds.has(s.kind))
      .slice(0, 2)

    // Optional automatic Freesound lookup (separate cache, CC0/CC-BY only, max 2 searches)
    if (settings.autoFreesound && freesoundKey?.trim() && missing.length > 0) {
      const autoCache = await loadAutoSoundCache()
      let added = 0
      for (const sug of missing) {
        try {
          const found = await searchFreesound(sug.query, freesoundKey, 1)
          const ranked = rankAutomaticFreesoundResults(sug.query, sug.kind, found)
          const pick = ranked[0]
          if (!pick) continue
          const existing = autoCache.find((c) => c.id === pick.id)
          if (existing) {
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

    onLog?.(`sound-scene.ts plan: ${cues.length} cue(s) (opening=${openingCues.length}, full=${fullCues.length}), ${missing.length} missing suggestion(s).`)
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
