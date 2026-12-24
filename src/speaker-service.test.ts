import assert from 'node:assert/strict'
import test from 'node:test'
import { stripTrackerAndHtml, prepareMessageForPlayback } from './speaker-service.ts'
import { splitTextIntoSegments } from './audio-player.ts'
import type { ChatVoiceState, PluginConfig } from './config.ts'
import { translate } from './i18n.ts'
import enCatalog from '../plugin/locales/en.json'
import zhCNCatalog from '../plugin/locales/zh-CN.json'
import { filterVoices } from './voice-catalog.ts'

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

test('prepareMessageForPlayback routes explicit labels, dialogue tags, and narration separately', async () => {
  const text = [
    'The lamps flickered as the door opened.',
    'Alice: "I was wondering when you would arrive."',
    'Bob: "We should leave before midnight."',
  ].join('\n')
  const prepared = await prepareMessageForPlayback(text, baseState, baseConfig)
  assert.equal(prepared.segments.length, 3)
  assert.equal(prepared.segments[0].voice, 'narrator-v')
  assert.equal(prepared.segments[0].isNarration, true)
  assert.equal(prepared.segments[1].speaker, 'Alice Vance')
  assert.equal(prepared.segments[1].voice, 'alice-v')
  assert.equal(prepared.segments[2].speaker, 'Bob')
  assert.equal(prepared.segments[2].voice, 'bob-v')
})

test('prepareMessageForPlayback alternates unattributed two-speaker dialogue and resolves aliases', async () => {
  const text = [
    '"First line," Alice said.',
    '"Second line," the guard replied.',
    '"Third line."',
    '"Fourth line."',
  ].join('\n')
  const prepared = await prepareMessageForPlayback(text, baseState, baseConfig)
  const quotes = prepared.segments.filter((s) => !s.isNarration)
  assert.deepEqual(
    quotes.map((q) => q.voice),
    ['alice-v', 'bob-v', 'alice-v', 'bob-v'],
  )
})

test('prepareMessageForPlayback injects Gemini 3.8 angle tags and Fish S2 repeated sentence cues', async () => {
  const g38 = await prepareMessageForPlayback(
    'Alice: "Wait! Stop right there!"',
    baseState,
    { ...baseConfig, vocalTagMode: 'gemini38' },
  )
  assert.equal(g38.segments[0].text.startsWith('<angry>'), true)

  const fish = await prepareMessageForPlayback(
    'Alice: "Be quiet. Stay still."',
    baseState,
    { ...baseConfig, vocalTagMode: 'fish_s2' },
  )
  assert.equal((fish.segments[0].text.match(/\[whispering\]/g) ?? []).length, 2)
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

test('filterVoices matches by name, id, description, or tag case-insensitively', () => {
  const sample = [
    { id: 'v1', name: 'Warm Narrator', provider: 'fish' as const, tags: ['calm', 'story'] },
    { id: 'v2', name: 'Bright Hero', provider: 'elevenlabs' as const, description: 'Energetic voice' },
  ]
  assert.equal(filterVoices(sample, 'story').length, 1)
  assert.equal(filterVoices(sample, 'energetic')[0].id, 'v2')
  assert.equal(filterVoices(sample, '').length, 2)
})
