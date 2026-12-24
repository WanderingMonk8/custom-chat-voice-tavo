export type TtsProviderId = 'openrouter' | 'openai' | 'elevenlabs' | 'fish' | 'gemini'
export type VocalTagMode = 'off' | 'gemini' | 'gemini38' | 'fish_s2'
export type UiLanguage = 'system' | 'en' | 'zh-CN'

export interface PluginConfig {
  uiLanguage: UiLanguage
  provider: TtsProviderId
  baseUrl: string
  apiKey: string
  model: string
  narratorVoice: string
  userVoice: string
  enabled: boolean
  autoplay: boolean
  autoplayDelaySeconds: number
  useJevDecisions: boolean
  autoVoiceCasting: boolean
  autoVoiceCastingPool: 'favorite' | 'community'
  vocalTagMode: VocalTagMode
  skippedTrackerTags: string
  prebufferSegments: number
  maxConcurrency: number
  rateLimitBudgetSeconds: number
  normalizeVolume: boolean
  saveAudio: boolean
  maxSavedRecordings: number
  debugLog: boolean
}

export interface CastMember {
  id: string
  name: string // slash-separated aliases supported, e.g. "Scott / The sergeant"
  voice: string
  source: 'card' | 'manual'
  description?: string
}

export interface ChatVoiceState {
  narratorVoice: string
  userVoice: string
  useGlobalNarrator?: boolean
  useGlobalUser?: boolean
  cast: CastMember[]
  ghosts?: unknown[]
  lastScannedAt?: string
}

export interface GlobalDefaultVoices {
  narratorVoice: string
  userVoice: string
}

export interface SavedRecordingEntry {
  id: string
  chatId: string
  messageId: string
  filePath: string
  fileName: string
  createdAt: string
  speakerCount: number
  segmentCount: number
  durationSeconds: number
  bytes: number
  attributions?: string[]
}

export const CHAT_STATE_KEY = 'chatVoice.state'
export const GLOBAL_VOICES_KEY = 'chatVoice.globalVoices'
export const GLOBAL_VOICE_NAMES_KEY = 'chatVoice.voiceNames'
export const GLOBAL_AUTO_CAST_KEY = 'chatVoice.autoCastPrefs'
export const GLOBAL_SAVED_KEY = 'chatVoice.savedRecordings'
export const GLOBAL_FAB_POS_KEY = 'chatVoice.fabPosition'

export interface AutoCastPrefs {
  enabled: boolean
  pool: 'favorite' | 'community'
}

export function readPluginConfig(): PluginConfig {
  const raw = tavo.plugin.config.all()
  const str = (key: string, fallback = '') =>
    typeof raw[key] === 'string' ? (raw[key] as string).trim() : fallback
  const bool = (key: string, fallback: boolean) =>
    typeof raw[key] === 'boolean' ? (raw[key] as boolean) : fallback
  const num = (key: string, fallback: number, min: number, max: number) => {
    const val = Number(raw[key])
    if (!Number.isFinite(val)) return fallback
    return Math.min(max, Math.max(min, val))
  }

  const langRaw = str('uiLanguage', 'system')
  const uiLanguage: UiLanguage =
    langRaw === 'en' || langRaw === 'zh-CN' ? langRaw : 'system'

  const providerRaw = str('provider', 'openai')
  const provider: TtsProviderId =
    providerRaw === 'openrouter' ||
    providerRaw === 'elevenlabs' ||
    providerRaw === 'fish' ||
    providerRaw === 'gemini'
      ? providerRaw
      : 'openai'

  const vocalRaw = str('vocalTagMode', 'off')
  const vocalTagMode: VocalTagMode =
    vocalRaw === 'gemini' || vocalRaw === 'gemini38' || vocalRaw === 'fish_s2'
      ? vocalRaw
      : 'off'

  return {
    uiLanguage,
    provider,
    baseUrl: str('baseUrl'),
    apiKey: str('apiKey'),
    model: str('model'),
    narratorVoice: str('narratorVoice'),
    userVoice: str('userVoice'),
    enabled: bool('enabled', true),
    autoplay: bool('autoplay', false),
    autoplayDelaySeconds: num('autoplayDelaySeconds', 0, 0, 30),
    useJevDecisions: bool('useJevDecisions', true),
    autoVoiceCasting: bool('autoVoiceCasting', true),
    autoVoiceCastingPool: str('autoVoiceCastingPool', 'favorite') === 'community' ? 'community' : 'favorite',
    vocalTagMode,
    skippedTrackerTags: typeof raw.skippedTrackerTags === 'string' ? raw.skippedTrackerTags : '',
    prebufferSegments: Math.round(num('prebufferSegments', 2, 1, 8)),
    maxConcurrency: Math.round(num('maxConcurrency', 4, 1, 6)),
    rateLimitBudgetSeconds: Math.round(num('rateLimitBudgetSeconds', 60, 0, 3600)),
    normalizeVolume: bool('normalizeVolume', true),
    saveAudio: bool('saveAudio', false),
    maxSavedRecordings: Math.round(num('maxSavedRecordings', 50, 1, 500)),
    debugLog: bool('debugLog', false),
  }
}

export async function loadChatState(): Promise<ChatVoiceState> {
  try {
    const stored = (await tavo.variable.get(CHAT_STATE_KEY, 'chat')) as
      | Partial<ChatVoiceState>
      | null
    if (stored && typeof stored === 'object') {
      return {
        narratorVoice: typeof stored.narratorVoice === 'string' ? stored.narratorVoice : '',
        userVoice: typeof stored.userVoice === 'string' ? stored.userVoice : '',
        useGlobalNarrator: typeof stored.useGlobalNarrator === 'boolean' ? stored.useGlobalNarrator : !(typeof stored.narratorVoice === 'string' && stored.narratorVoice.trim()),
        useGlobalUser: typeof stored.useGlobalUser === 'boolean' ? stored.useGlobalUser : !(typeof stored.userVoice === 'string' && stored.userVoice.trim()),
        cast: Array.isArray(stored.cast)
          ? stored.cast
              .filter((item): item is CastMember => Boolean(item && typeof item.name === 'string'))
              .map((item) => ({
                id: String(item.id || `member_${Math.random().toString(36).slice(2, 9)}`),
                name: item.name,
                voice: typeof item.voice === 'string' ? item.voice : '',
                source: item.source === 'manual' ? 'manual' : 'card',
                ...(item.description ? { description: item.description } : {}),
              }))
          : [],
        ghosts: Array.isArray(stored.ghosts) ? stored.ghosts : [],
        ...(typeof stored.lastScannedAt === 'string' ? { lastScannedAt: stored.lastScannedAt } : {}),
      }
    }
  } catch {
    // Fall back to empty state during chat transitions.
  }
  return { narratorVoice: '', userVoice: '', useGlobalNarrator: true, useGlobalUser: true, cast: [], ghosts: [] }
}

export async function saveChatState(state: ChatVoiceState): Promise<void> {
  await tavo.variable.set(CHAT_STATE_KEY, state, 'chat')
}

export async function loadGlobalVoices(): Promise<GlobalDefaultVoices> {
  try {
    const raw = (await tavo.variable.get(GLOBAL_VOICES_KEY, 'global')) as Partial<GlobalDefaultVoices> | null
    if (raw && typeof raw === 'object') {
      return {
        narratorVoice: typeof raw.narratorVoice === 'string' ? raw.narratorVoice : '',
        userVoice: typeof raw.userVoice === 'string' ? raw.userVoice : '',
      }
    }
  } catch {
    // ignore
  }
  return { narratorVoice: '', userVoice: '' }
}

export async function saveGlobalVoices(voices: GlobalDefaultVoices): Promise<void> {
  await tavo.variable.set(GLOBAL_VOICES_KEY, voices, 'global')
}

export async function loadVoiceNameMap(): Promise<Record<string, string>> {
  try {
    const raw = await tavo.variable.get(GLOBAL_VOICE_NAMES_KEY, 'global')
    if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
      return raw as Record<string, string>
    }
  } catch {
    // ignore
  }
  return {}
}

export async function saveVoiceNameMap(map: Record<string, string>): Promise<void> {
  await tavo.variable.set(GLOBAL_VOICE_NAMES_KEY, map, 'global')
}

export async function loadAutoCastPrefs(defaults: AutoCastPrefs): Promise<AutoCastPrefs> {
  try {
    const raw = (await tavo.variable.get(GLOBAL_AUTO_CAST_KEY, 'global')) as Partial<AutoCastPrefs> | null
    if (raw && typeof raw === 'object') {
      return {
        enabled: typeof raw.enabled === 'boolean' ? raw.enabled : defaults.enabled,
        pool: raw.pool === 'community' || raw.pool === 'favorite' ? raw.pool : defaults.pool,
      }
    }
  } catch {
    // ignore
  }
  return defaults
}

export async function saveAutoCastPrefs(prefs: AutoCastPrefs): Promise<void> {
  await tavo.variable.set(GLOBAL_AUTO_CAST_KEY, prefs, 'global')
}

export async function loadSavedRecordings(): Promise<SavedRecordingEntry[]> {
  try {
    const stored = await tavo.variable.get(GLOBAL_SAVED_KEY, 'global')
    return Array.isArray(stored) ? (stored as SavedRecordingEntry[]) : []
  } catch {
    return []
  }
}

export async function saveSavedRecordings(entries: SavedRecordingEntry[]): Promise<void> {
  await tavo.variable.set(GLOBAL_SAVED_KEY, entries, 'global')
}
