import assert from 'node:assert/strict'
import test from 'node:test'
import { stripTrackerAndHtml, prepareMessageForPlayback } from './speaker-service.ts'
import { splitTextIntoSegments } from './audio-player.ts'
import type { ChatVoiceState, PluginConfig } from './config.ts'
import { translate } from './i18n.ts'
import enCatalog from '../plugin/locales/en.json'
import zhCNCatalog from '../plugin/locales/zh-CN.json'
import { filterVoices } from './voice-catalog.ts'
import { inferSoundKind, normalizeSoundAsset } from './sound-service.ts'
import { assignDistinctFallback, collectMissingVoiceTargets } from './auto-cast.ts'
import { resolveUnnamedGhostVoices, toCoreFavoriteVoices } from './ghost-casting.ts'
import { UNCAST_SPEAKER_ID } from './engine/core.ts'

const baseConfig: PluginConfig = {
  uiLanguage: 'system',
  provider: 'openai',
  baseUrl: '',
  apiKey: '',
  model: '',
  narratorVoice: 'alloy',
  userVoice: '',
  enabled: true,
  autoplay: false,
  autoplayDelaySeconds: 0,
  useJevDecisions: false,
  autoVoiceCasting: true,
  autoVoiceCastingPool: 'favorite',
  vocalTagMode: 'off',
  skippedTrackerTags: 'tracker, <o_ledger></o_l>, <!-- GFX_START --><!-- GFX_END -->',
  prebufferSegments: 2,
  maxConcurrency: 4,
  rateLimitBudgetSeconds: 60,
  normalizeVolume: true,
  saveAudio: false,
  maxSavedRecordings: 50,
  debugLog: false,
}

const baseState: ChatVoiceState = {
  narratorVoice: 'narrator-v',
  userVoice: 'user-v',
  cast: [
    { id: '1', name: 'Alice Vance / Alice', voice: 'alice-v', source: 'card' },
    { id: '2', name: 'Bob / The guard', voice: 'bob-v', source: 'card' },
  ],
}

test('stripTrackerAndHtml removes HTML comments, tracker tags, asymmetric tags, and comment markers', () => {
  const raw = [
    '<!-- hidden comment -->',
    '<tracker>HP: 100</tracker>',
    '<o_ledger>gold: 5</o_l>',
    '<!-- GFX_START -->scene info<!-- GFX_END -->',
    'Alice: "*Hello* **world**."',
  ].join('\n')
  const cleaned = stripTrackerAndHtml(raw, baseConfig.skippedTrackerTags)
  assert.equal(cleaned.includes('hidden comment'), false)
  assert.equal(cleaned.includes('HP: 100'), false)
  assert.equal(cleaned.includes('gold: 5'), false)
  assert.equal(cleaned.includes('scene info'), false)
  assert.equal(cleaned, 'Alice: "Hello world."')
})

test('prepareMessageForPlayback routes explicit labels, dialogue tags, and narration via core.ts', async () => {
  const text = [
    'The lamps flickered as the door opened.',
    'Alice: "I was wondering when you would arrive."',
    'Bob: "We should leave before midnight."',
  ].join('\n')
  const prepared = await prepareMessageForPlayback(text, baseState, baseConfig)
  const voices = prepared.segments.map((s) => s.voice)
  assert.ok(voices.includes('narrator-v'))
  assert.ok(voices.includes('alice-v'))
  assert.ok(voices.includes('bob-v'))
  const aliceSeg = prepared.segments.find((s) => s.speaker === 'Alice Vance')
  const bobSeg = prepared.segments.find((s) => s.speaker === 'Bob')
  assert.equal(aliceSeg?.voice, 'alice-v')
  assert.equal(bobSeg?.voice, 'bob-v')
})

test('prepareMessageForPlayback resolves slash-separated aliases and dialogue tags via core.ts', async () => {
  const text = [
    '"First line," Alice said.',
    '"Second line," the guard replied.',
  ].join('\n')
  const prepared = await prepareMessageForPlayback(text, baseState, baseConfig)
  const spokenVoices = prepared.segments
    .filter((s) => s.voice === 'alice-v' || s.voice === 'bob-v')
    .map((s) => s.voice)
  assert.deepEqual(spokenVoices, ['alice-v', 'bob-v'])
})

test('prepareMessageForPlayback injects Gemini 3.8 angle tags and Fish S2 repeated sentence cues on quoted speech', async () => {
  const g38 = await prepareMessageForPlayback(
    'Alice: "Wait! Stop right there!"',
    baseState,
    { ...baseConfig, vocalTagMode: 'gemini38' },
  )
  const g38Speech = g38.segments.find((s) => s.voice === 'alice-v')
  assert.ok(g38Speech?.text.startsWith('<angry>'))

  const fish = await prepareMessageForPlayback(
    'Alice: "Be quiet. Stay still."',
    baseState,
    { ...baseConfig, vocalTagMode: 'fish_s2' },
  )
  const fishSpeech = fish.segments.find((s) => s.voice === 'alice-v')
  assert.equal((fishSpeech?.text.match(/\[whispering\]/g) ?? []).length, 2)
})

test('splitTextIntoSegments chunks long paragraphs below maxChars', () => {
  const longText = Array.from({ length: 12 }, (_, i) => `Sentence number ${i + 1} is moderately long for splitting.`).join(' ')
  const chunks = splitTextIntoSegments([{ speaker: 'Narrator', voice: 'v', text: longText, isNarration: true }], 160)
  assert.ok(chunks.length >= 4)
  for (const c of chunks) {
    assert.ok(c.text.length <= 160)
  }
})

function collectKeys(obj: Record<string, unknown>, prefix = ''): string[] {
  const out: string[] = []
  for (const [k, v] of Object.entries(obj)) {
    const path = prefix ? `${prefix}.${k}` : k
    if (v && typeof v === 'object' && !Array.isArray(v)) {
      out.push(...collectKeys(v as Record<string, unknown>, path))
    } else {
      out.push(path)
    }
  }
  return out.sort()
}

test('en and zh-CN locale catalogs are strictly flat with identical keys', () => {
  const enObj = enCatalog as Record<string, unknown>
  const zhObj = zhCNCatalog as Record<string, unknown>
  for (const [k, v] of Object.entries(enObj)) {
    assert.equal(typeof v, 'string', `en.json key "${k}" must be a flat string`)
  }
  for (const [k, v] of Object.entries(zhObj)) {
    assert.equal(typeof v, 'string', `zh-CN.json key "${k}" must be a flat string`)
  }
  assert.deepEqual(Object.keys(zhObj).sort(), Object.keys(enObj).sort())
})

test('translate resolves explicit zh-CN/en overrides and interpolates params', () => {
  assert.equal(translate('settings.sectionMain', 'Main', undefined, 'en'), 'Main')
  assert.equal(translate('settings.sectionMain', 'Main', undefined, 'zh-CN'), '主要')
  assert.equal(
    translate('ui.scanSuccessToast', 'fallback', { count: 3 }, 'zh-CN'),
    'Chat Voice：共识别到 3 个角色。',
  )
})

test('filterVoices matches by name, id, description, author, or tag case-insensitively', () => {
  const sample = [
    { id: 'v1', name: 'Warm Narrator', provider: 'fish' as const, author: 'Alice', tags: ['calm', 'story'] },
    { id: 'v2', name: 'Bright Hero', provider: 'fish' as const, description: 'Energetic voice' },
  ]
  assert.equal(filterVoices(sample, 'story').length, 1)
  assert.equal(filterVoices(sample, 'alice')[0].id, 'v1')
  assert.equal(filterVoices(sample, 'energetic')[0].id, 'v2')
  assert.equal(filterVoices(sample, '').length, 2)
})

test('inferSoundKind distinguishes event vs ambience sounds and normalizeSoundAsset defaults safely', () => {
  assert.equal(inferSoundKind({ name: 'Soft rain on window', duration: 30, tags: ['rain'] }), 'ambience')
  assert.equal(inferSoundKind({ name: 'Door knock', duration: 1.8, tags: ['wood', 'knock'] }), 'event')
  const normalized = normalizeSoundAsset({ id: 42, name: 'Thunderclap' })
  assert.equal(normalized.kind, 'event')
  assert.equal(normalized.assetId, 'snd_42')
})

test('auto-cast collects missing voice targets and assigns distinct candidate voices', () => {
  const state: ChatVoiceState = {
    narratorVoice: '',
    userVoice: '',
    useGlobalNarrator: true,
    useGlobalUser: true,
    cast: [
      { id: 'c1', name: 'Alice', voice: 'already-set', source: 'card' },
      { id: 'c2', name: 'Bob', voice: '', source: 'card' },
    ],
  }
  const missing = collectMissingVoiceTargets(state, { narratorVoice: 'n-global', userVoice: '' }, { ...baseConfig, narratorVoice: '', userVoice: '' })
  assert.deepEqual(missing.map((t) => t.key), ['user', 'c2'])
  const assigned = assignDistinctFallback(missing, [
    { id: 'v1', name: 'Voice 1', provider: 'fish' },
    { id: 'v2', name: 'Voice 2', provider: 'fish' },
  ])
  assert.deepEqual(assigned, { user: 'v1', c2: 'v2' })
})

test('resolveUnnamedGhostVoices assigns persistent ghost voice to unnamed speaker', async () => {
  const coreFavs = toCoreFavoriteVoices([
    { id: 'fv1', name: 'Guard Voice', provider: 'fish', gender: 'male' },
    { id: 'fv2', name: 'Alice Voice', provider: 'fish', gender: 'female' },
  ])
  assert.equal(coreFavs[0].gender, 'male')
  const res = await resolveUnnamedGhostVoices({
    messageId: 'm2',
    messageText: '"State your business," the guard said.',
    playbackSegments: [
      { text: 'State your business,', speakerId: UNCAST_SPEAKER_ID },
      { text: ' the guard said.', speakerId: null },
    ],
    cast: [{ id: 'c1', name: 'Alice', voice: 'fv2', source: 'card' }],
    reservedVoices: ['fv2'],
    voicePool: [{ id: 'fv1', name: 'Guard Voice', provider: 'fish', gender: 'male' }],
    existingGhosts: [],
    assistantMessageIds: ['m1', 'm2'],
    previousMessages: [],
    ghostLifetime: 10,
    useJevDecisions: false,
  })
  assert.equal(res.assignedCount, 1)
  assert.equal(res.voiceBySegmentIndex.get(0), 'fv1')
  assert.equal(res.updatedGhosts.length, 1)
  assert.equal(res.updatedGhosts[0].voiceId, 'fv1')
})
