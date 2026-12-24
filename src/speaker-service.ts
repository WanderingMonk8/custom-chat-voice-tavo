import type { CastMember, ChatVoiceState, PluginConfig, VocalTagMode } from './config'
import type { TavoCharacter, TavoDecisionAnswer, TavoMessage } from './tavo-types'
import { splitTextIntoSegments, type SpeechSegment } from './audio-player'
import { resolveUnnamedGhostVoices } from './ghost-casting'
import type { CatalogVoice } from './voice-catalog'
import {
  USER_SPEAKER_ID,
  UNCAST_SPEAKER_ID,
  UNRESOLVED_SPEAKER_ID,
  applyAssistantUserSpeakerReview,
  applyBestAvailableSpeakerReview,
  applyContestedDialogueChain,
  applyContextualUserReconciliation,
  applyExplicitPostQuoteVoiceAttributions,
  applyNarrativeExchangeSpeakerReview,
  applyNarrativeLocalEvidenceReview,
  applyNarrativeRoleSpeakerReview,
  applyOpeningBacklinkReview,
  applyOpeningExchangeReview,
  applyRelationshipSpeakerReview,
  applySelfIntroductionReview,
  applySpeakerSwitchContradictionReview,
  assessSpeakerDiscourseEscalation,
  buildAssistantUserSpeakerReview,
  buildBestAvailableSpeakerReview,
  buildContextualUserReconciliation,
  buildOpeningBacklinkReview,
  buildOpeningSpeakerReview,
  buildRelationshipSpeakerReview,
  buildSelfIntroductionReview,
  buildSpeakerDecisionPlan,
  buildSpeakerSwitchContradictionReview,
  buildTtsTagPlan,
  invalidSpeakerReviewAnswers,
  parseRosterVoiceSegments,
  resolveSpeakerDecisionSegments,
  resolveTtsTagAnswers,
  speakersForMessageRole,
  suppressUngroundedSpeakerChoices,
  type CharacterLike,
  type PlaybackSegment,
  type RelationshipReviewContext,
  type SpeakerDecisionChoice,
  type SpeakerDecisionPlan,
  type TtsTagSelection,
  type TtsTagStyle,
} from './engine/core'

export interface AttributionDebugEntry {
  speaker: string
  voice: string
  source: string
  preview: string
  debugPath?: string[]
}

export interface PreparedMessage {
  segments: SpeechSegment[]
  debug: AttributionDebugEntry[]
  updatedGhosts?: unknown[]
  voiceNames?: Record<string, string>
}

export interface PrepareMessageOptions {
  isUserMessage?: boolean
  userName?: string
  messageId?: string
  assistantMessageIds?: string[]
  previousMessages?: Array<{ id: string; text: string; role?: 'user' | 'assistant' }>
  autoCastUnnamed?: boolean
  voicePool?: CatalogVoice[]
  ghostLifetime?: number
}

export function extractMessageText(message: TavoMessage | null | undefined): string {
  if (!message) return ''
  for (const field of [message.content, message.mes, message.text]) {
    if (typeof field === 'string' && field.trim()) return field
  }
  return ''
}

function escapeRegex(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

export function stripTrackerAndHtml(raw: string, skippedTrackerTags: string): string {
  let text = raw

  // Apply user-configured tracker tag exclusions FIRST (especially comment-marker pairs <!-- A --><!-- B -->)
  const entries = skippedTrackerTags
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)

  for (const entry of entries) {
    const commentPair = /^(<!--[\s\S]*?-->)\s*(<!--[\s\S]*?-->)$/.exec(entry)
    if (commentPair) {
      const start = escapeRegex(commentPair[1])
      const end = escapeRegex(commentPair[2])
      text = text.replace(new RegExp(`${start}[\\s\\S]*?${end}`, 'gi'), ' ')
      continue
    }
    const asymPair = /^<([a-zA-Z0-9_:-]+)[^>]*>\s*<\/([a-zA-Z0-9_:-]+)>$/.exec(entry)
    if (asymPair) {
      const open = escapeRegex(asymPair[1])
      const close = escapeRegex(asymPair[2])
      text = text.replace(new RegExp(`<${open}\\b[^>]*>[\\s\\S]*?<\\/${close}>`, 'gi'), ' ')
      continue
    }
    const tag = escapeRegex(entry.replace(/^<\/?|>$/g, ''))
    if (tag) {
      text = text.replace(new RegExp(`<${tag}\\b[^>]*>[\\s\\S]*?<\\/${tag}>`, 'gi'), ' ')
    }
  }

  // Strip remaining standalone HTML comments, HTML tags, and markdown emphasis markers
  text = text.replace(/<!--[\s\S]*?-->/g, ' ')
  text = text.replace(/<[^>]+>/g, ' ')
  text = text.replace(/\*{1,3}([^*]+)\*{1,3}/g, '$1')
  text = text.replace(/_{1,3}([^_]+)_{1,3}/g, '$1')
  text = text.replace(/`{1,3}[^`]*`{1,3}/g, ' ')
  text = text.replace(/[ \t]{2,}/g, ' ')
  text = text.replace(/\n{3,}/g, '\n\n')
  return text.trim()
}

export function memberAliases(member: CastMember): string[] {
  return member.name
    .split('/')
    .map((s) => s.trim())
    .filter(Boolean)
}

function characterField(card: TavoCharacter, key: string): string {
  const direct = (card as any)[key]
  if (typeof direct === 'string' && direct.trim()) return direct.trim()
  const nested = (card.data as any)?.[key]
  if (typeof nested === 'string' && nested.trim()) return nested.trim()
  return ''
}

export async function scanActiveCardCast(existingCast: CastMember[]): Promise<CastMember[]> {
  const canGen = await tavo.text.isAvailable().catch(() => false)
  if (!canGen) {
    throw new Error('No text generation model is bound to the current chat.')
  }

  const chat = await tavo.chat.current()
  const ids: Array<number | string> = []
  if (Array.isArray(chat?.characterIds)) {
    ids.push(...chat.characterIds)
  } else if (Array.isArray(chat?.characters)) {
    for (const entry of chat.characters) {
      if (typeof entry === 'string' || typeof entry === 'number') ids.push(entry)
      else if (entry && typeof entry === 'object' && entry.id != null) ids.push(entry.id)
    }
  }

  if (!ids.length) {
    throw new Error('Could not find an active character card in this chat.')
  }

  const cards: string[] = []
  for (const id of ids) {
    const card = await tavo.character.get(id).catch(() => null)
    if (!card) continue
    const name = characterField(card, 'name') || `Character ${id}`
    const parts = [
      `Name: ${name}`,
      characterField(card, 'description') ? `Description: ${characterField(card, 'description')}` : '',
      characterField(card, 'personality') ? `Personality: ${characterField(card, 'personality')}` : '',
      characterField(card, 'scenario') ? `Scenario: ${characterField(card, 'scenario')}` : '',
      characterField(card, 'first_mes') || characterField(card, 'firstMessage')
        ? `Greeting: ${characterField(card, 'first_mes') || characterField(card, 'firstMessage')}`
        : '',
      characterField(card, 'mes_example') || characterField(card, 'exampleDialogue')
        ? `Examples: ${characterField(card, 'mes_example') || characterField(card, 'exampleDialogue')}`
        : '',
    ].filter(Boolean)
    cards.push(parts.join('\n').slice(0, 6000))
  }

  if (!cards.length) {
    throw new Error('Active character card data could not be loaded.')
  }

  const prompt = [
    'Extract the speaking cast from the following roleplay character card(s).',
    'Include the primary character(s) and recurring named NPCs who are likely to speak.',
    'Return ONLY a JSON array of objects like [{"name":"Full Name","alias":"FirstName","note":"short role"}].',
    'Do not include markdown fences or commentary.',
    '',
    cards.join('\n\n---\n\n'),
  ].join('\n')

  const raw = await tavo.text.generate(prompt, {
    context: false,
    timeout: 45_000,
    settings: { temperature: 0.1, maxCompletionTokens: 600 },
  })

  const jsonMatch = /\[[\s\S]*\]/.exec(raw)
  if (!jsonMatch) {
    throw new Error('Cast scan returned invalid JSON.')
  }
  const parsed = JSON.parse(jsonMatch[0]) as Array<{ name?: string; alias?: string; note?: string }>

  // Preserve manual NPCs and existing voice assignments
  const manual = existingCast.filter((m) => m.source === 'manual')
  const voiceByKey = new Map<string, string>()
  for (const m of existingCast) {
    for (const a of memberAliases(m)) voiceByKey.set(a.toLowerCase(), m.voice)
  }

  const nextCard: CastMember[] = []
  const seenNames = new Set<string>()
  const firstNameCounts = new Map<string, number>()
  for (const item of parsed) {
    const n = String(item?.name || '').trim()
    if (!n) continue
    const first = n.split(/\s+/)[0].toLowerCase()
    firstNameCounts.set(first, (firstNameCounts.get(first) ?? 0) + 1)
  }

  for (const item of parsed) {
    const baseName = String(item?.name || '').trim()
    if (!baseName) continue
    const key = baseName.toLowerCase()
    if (seenNames.has(key)) continue
    seenNames.add(key)

    const aliases = [baseName]
    const parts = baseName.split(/\s+/)
    if (parts.length > 1 && firstNameCounts.get(parts[0].toLowerCase()) === 1) {
      aliases.push(parts[0])
    }
    const extraAlias = String(item?.alias || '').trim()
    if (extraAlias && !aliases.some((a) => a.toLowerCase() === extraAlias.toLowerCase())) {
      aliases.push(extraAlias)
    }

    const existingVoice =
      aliases.map((a) => voiceByKey.get(a.toLowerCase())).find((v) => typeof v === 'string' && v.length > 0) ?? ''

    nextCard.push({
      id: `card_${baseName.toLowerCase().replace(/[^a-z0-9]+/g, '_')}_${nextCard.length}`,
      name: aliases.join(' / '),
      voice: existingVoice,
      source: 'card',
      ...(item?.note ? { description: String(item.note).slice(0, 120) } : {}),
    })
  }

  return [...nextCard, ...manual]
}

function mapVocalTagMode(mode: VocalTagMode): TtsTagStyle {
  if (mode === 'fish_s2') return 'fish'
  if (mode === 'gemini38') return 'gemini38'
  if (mode === 'gemini') return 'gemini'
  return 'off'
}

function convertDecisionAnswers(
  raw: Record<string, TavoDecisionAnswer> | undefined,
): Record<string, SpeakerDecisionChoice> {
  const out: Record<string, SpeakerDecisionChoice> = {}
  if (!raw) return out
  for (const [id, ans] of Object.entries(raw)) {
    if (ans?.type !== 'choice' || typeof ans.choice !== 'string') continue
    out[id] = {
      choice: ans.choice,
      probabilities: ans.probabilities ?? {},
      confidence: typeof (ans as any).confidence === 'number' ? (ans as any).confidence : 1,
    }
  }
  return out
}

async function evaluateDecisionBatch(
  state: Record<string, unknown>,
  questions: SpeakerDecisionPlan['questions'],
  timeoutMs = 30_000,
): Promise<Record<string, SpeakerDecisionChoice>> {
  if (!tavo.decision?.evaluate || !Object.keys(questions).length) return {}
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    const result = await Promise.race([
      tavo.decision.evaluate({ state, questions: questions as any }, { timeout: timeoutMs }),
      new Promise<null>((_, reject) => {
        timer = setTimeout(() => reject(new Error(`Decision timed out after ${timeoutMs}ms`)), timeoutMs)
      }),
    ])
    return convertDecisionAnswers(result?.answers)
  } finally {
    if (timer) clearTimeout(timer)
  }
}

async function evaluateJevVocalTags(
  plan: SpeakerDecisionPlan,
  tagStyle: Exclude<TtsTagStyle, 'off'>,
  onLog?: (msg: string) => void,
): Promise<Map<string, TtsTagSelection>> {
  const selections = new Map<string, TtsTagSelection>()
  const speechIds = plan.state.speeches.map((s) => s.id)
  if (!speechIds.length) return selections

  // Batch speeches 2 at a time to stay safely within Decision model response limits
  for (let i = 0; i < speechIds.length; i += 2) {
    const batchIds = speechIds.slice(i, i + 2)
    const tagPlan = buildTtsTagPlan(plan, batchIds, undefined, tagStyle, false, 'all')
    if (!Object.keys(tagPlan.questions).length) continue
    try {
      const answers = await evaluateDecisionBatch(tagPlan.state as any, tagPlan.questions, 20_000)
      const resolved = resolveTtsTagAnswers(tagPlan, answers, tagStyle)
      for (const [id, sel] of resolved.entries()) {
        selections.set(id, sel)
      }
    } catch (err) {
      onLog?.(`Jev vocal-tag batch failed: ${err instanceof Error ? err.message : String(err)}`)
      // Retry individually on batch failure
      for (const id of batchIds) {
        try {
          const singlePlan = buildTtsTagPlan(plan, [id], undefined, tagStyle, false, 'all')
          const answers = await evaluateDecisionBatch(singlePlan.state as any, singlePlan.questions, 15_000)
          const resolved = resolveTtsTagAnswers(singlePlan, answers, tagStyle)
          for (const [k, v] of resolved.entries()) selections.set(k, v)
        } catch {
          // Safe fallback: leave speech untagged
        }
      }
    }
  }
  return selections
}

function applySimpleFallbackTag(text: string, mode: VocalTagMode): string {
  if (mode === 'off') return text
  const lower = text.toLowerCase()
  let tag = ''
  if (/[!]{1,}|shout|yell|fury|angry/.test(lower)) tag = mode === 'gemini38' ? '<angry>' : '[angry]'
  else if (/whisper|softly|quiet/.test(lower)) tag = mode === 'gemini38' ? '<whisper>' : '[whispering]'
  else if (/haha|laugh|chuckle/.test(lower)) tag = mode === 'gemini38' ? '<chuckle>' : '[laughing]'
  else if (/sigh|tired|sad|sorrow/.test(lower)) tag = mode === 'gemini38' ? '<sigh>' : '[sigh]'
  else if (mode !== 'gemini38') tag = '[calm]'

  if (!tag) return text
  if (mode === 'fish_s2') {
    return text.replace(/(^|[.!?…]\s+)([A-Z])/g, `$1${tag} $2`)
  }
  return `${tag} ${text}`
}

function mapSegmentsToOutput(
  playbackSegments: PlaybackSegment[],
  state: ChatVoiceState,
  config: PluginConfig,
  tagSelections: Map<string, TtsTagSelection>,
  tagMode: VocalTagMode,
  usedJev: boolean,
  ghostVoices?: Map<number, string>,
  ghostLabels?: Map<number, string>,
  updatedGhosts?: unknown[],
  voiceNames?: Record<string, string>,
): PreparedMessage {
  const narratorVoice = state.narratorVoice || config.narratorVoice
  const userVoice = state.userVoice || config.userVoice || narratorVoice
  const castById = new Map(state.cast.map((m) => [m.id, m]))
  const rawSegments: Array<{ speaker: string; voice: string; text: string; isNarration: boolean }> = []
  const debug: AttributionDebugEntry[] = []
  const tagList = [...tagSelections.values()]
  let speechCursor = 0

  for (let idx = 0; idx < playbackSegments.length; idx += 1) {
    const seg = playbackSegments[idx]
    const isNarration = !seg.speakerId
    let speaker = 'Narrator'
    let voice = narratorVoice

    const ghostVoice = ghostVoices?.get(idx)
    if (ghostVoice) {
      speaker = ghostLabels?.get(idx) || 'Unnamed'
      voice = ghostVoice
    } else if (seg.speakerId === USER_SPEAKER_ID) {
      speaker = 'User'
      voice = userVoice
    } else if (seg.speakerId && castById.has(seg.speakerId)) {
      const member = castById.get(seg.speakerId)!
      speaker = memberAliases(member)[0] || member.name
      voice = member.voice || narratorVoice
    } else if (seg.speakerId === UNCAST_SPEAKER_ID || seg.speakerId === UNRESOLVED_SPEAKER_ID) {
      speaker = seg.speakerId === UNCAST_SPEAKER_ID ? 'Uncast' : 'Unresolved'
      voice = narratorVoice
    }

    let text = seg.ttsText || seg.text
    if (!isNarration && tagMode !== 'off' && !seg.ttsText) {
      const sel = tagList[speechCursor]
      speechCursor += 1
      if (sel?.ttsText) {
        text = sel.ttsText
      } else if (!usedJev) {
        text = applySimpleFallbackTag(text, tagMode)
      }
    }

    rawSegments.push({ speaker, voice, text, isNarration })
    debug.push({
      speaker,
      voice,
      source: ghostVoice ? 'ghost-auto' : isNarration ? 'narrator' : usedJev ? 'jev-core' : 'local-core',
      preview: text.slice(0, 80),
      ...(seg.debugPath ? { debugPath: seg.debugPath } : {}),
    })
  }

  return {
    segments: splitTextIntoSegments(rawSegments, 360),
    debug,
    ...(updatedGhosts ? { updatedGhosts } : {}),
    ...(voiceNames ? { voiceNames } : {}),
  }
}

export async function prepareMessageForPlayback(
  rawText: string,
  state: ChatVoiceState,
  config: PluginConfig,
  onLog?: (msg: string) => void,
  opts?: PrepareMessageOptions,
): Promise<PreparedMessage> {
  const isUserMessage = opts?.isUserMessage === true
  const cleaned = stripTrackerAndHtml(rawText, config.skippedTrackerTags)
  if (!cleaned) return { segments: [], debug: [] }

  const baseSpeakers: CharacterLike[] = state.cast.map((m) => ({
    id: m.id,
    name: m.name,
  }))
  const speakers = speakersForMessageRole(baseSpeakers, isUserMessage, opts?.userName || 'User')
  const cardSpeakerId = state.cast.length === 1 ? state.cast[0].id : null
  const tagStyle = mapVocalTagMode(config.vocalTagMode)

  const relationshipContext: RelationshipReviewContext = {
    previousMessages: (opts?.previousMessages ?? []).slice(-6).map((m) => ({
      id: m.id,
      text: stripTrackerAndHtml(m.text, config.skippedTrackerTags).slice(0, 1200),
      ...(m.role ? { role: m.role } : {}),
    })),
    ghosts: [],
  }

  const finalizeWithGhosts = async (
    segs: PlaybackSegment[],
    tagSelections: Map<string, TtsTagSelection>,
    usedJev: boolean,
  ): Promise<PreparedMessage> => {
    if (!opts?.autoCastUnnamed || !opts.voicePool?.length) {
      return mapSegmentsToOutput(segs, state, config, tagSelections, config.vocalTagMode, usedJev)
    }
    const reserved = [
      state.narratorVoice || config.narratorVoice,
      state.userVoice || config.userVoice,
      ...state.cast.map((m) => m.voice),
    ].filter(Boolean)
    const ghostRes = await resolveUnnamedGhostVoices({
      messageId: opts.messageId || `msg_${Date.now()}`,
      messageText: cleaned,
      playbackSegments: segs,
      cast: state.cast,
      reservedVoices: reserved,
      voicePool: opts.voicePool,
      existingGhosts: state.ghosts ?? [],
      assistantMessageIds: opts.assistantMessageIds ?? [],
      previousMessages: relationshipContext.previousMessages,
      ghostLifetime: opts.ghostLifetime ?? 10,
      useJevDecisions: config.useJevDecisions,
      onLog,
    })
    return mapSegmentsToOutput(
      segs,
      state,
      config,
      tagSelections,
      config.vocalTagMode,
      usedJev,
      ghostRes.voiceBySegmentIndex,
      ghostRes.labelBySegmentIndex,
      ghostRes.assignedCount > 0 ? ghostRes.updatedGhosts : undefined,
      ghostRes.voiceNames,
    )
  }

  // Deterministic core.ts baseline (confidence-scored subjects, speech verbs, aliases, turn chains, anonymous roles)
  const runDeterministic = async () => {
    const defaultSpeakerId = isUserMessage ? USER_SPEAKER_ID : cardSpeakerId
    const segs = parseRosterVoiceSegments(
      cleaned,
      defaultSpeakerId,
      speakers,
      config.skippedTrackerTags,
      null,
      config.debugLog,
    )
    return await finalizeWithGhosts(segs, new Map(), false)
  }

  const canUseDecisions =
    config.useJevDecisions &&
    typeof tavo !== 'undefined' &&
    Boolean(tavo.decision?.isAvailable && tavo.decision?.evaluate) &&
    (await tavo.decision!.isAvailable().catch(() => false))

  if (!canUseDecisions) {
    return runDeterministic()
  }

  try {
    const decisionPlan = buildSpeakerDecisionPlan(
      cleaned,
      speakers,
      isUserMessage,
      config.skippedTrackerTags,
    )
    const questionCount = Object.keys(decisionPlan.questions).length
    if (!decisionPlan.state.speeches.length || questionCount === 0 || questionCount > 256) {
      return runDeterministic()
    }

    // Run Jev vocal-tag ranking in parallel with first-pass speaker attribution
    const tagPromise = tagStyle !== 'off'
      ? evaluateJevVocalTags(decisionPlan, tagStyle, onLog)
      : Promise.resolve(new Map<string, TtsTagSelection>())

    // 1. First-pass Jev speaker & turn-chain decision
    const answers = await evaluateDecisionBatch(
      {
        ...decisionPlan.state,
        previousMessages: relationshipContext.previousMessages,
        cardSpeakerPrior: cardSpeakerId,
        contextPolicy:
          'Earlier messages are context, not assignments. The single-character card is a weak preference, not proof. Respect names, actions, pronouns, roles, and channel changes; choose unclear when uncertain.',
      },
      decisionPlan.questions,
    )

    suppressUngroundedSpeakerChoices(decisionPlan, answers, relationshipContext, cardSpeakerId)

    // 2. Assistant/User speaker review
    let userReviewFailed = false
    const userReview = buildAssistantUserSpeakerReview(decisionPlan, answers)
    if (userReview && Object.keys(userReview.questions).length) {
      try {
        const reviewed = await evaluateDecisionBatch(userReview.state as any, userReview.questions, 15_000)
        applyAssistantUserSpeakerReview(decisionPlan, answers, reviewed)
      } catch (err) {
        userReviewFailed = true
        onLog?.(`User speaker review failed: ${err instanceof Error ? err.message : String(err)}`)
      }
    }

    // 3. Discourse escalation & relationship review
    let relationshipReviewFailed = false
    const discourseAssessment = assessSpeakerDiscourseEscalation(decisionPlan, answers)
    const relationshipReview = buildRelationshipSpeakerReview(
      decisionPlan,
      answers,
      relationshipContext,
      null,
      {
        cardSpeakerId,
        targets: [...new Set(discourseAssessment.runs.flatMap((r) => r.targets))],
        strategy: 'run',
      },
    )
    if (relationshipReview && Object.keys(relationshipReview.questions).length) {
      try {
        const reviewed = await evaluateDecisionBatch(
          relationshipReview.state as any,
          relationshipReview.questions,
          20_000,
        )
        const invalid = invalidSpeakerReviewAnswers(relationshipReview.questions, reviewed)
        if (invalid.length) {
          relationshipReviewFailed = true
          for (const id of invalid) {
            if (id.startsWith('relationship_s')) reviewed[id] = { choice: 'no_clear_identity', probabilities: {}, confidence: 0 }
            else delete reviewed[id]
          }
        }
        applyRelationshipSpeakerReview(decisionPlan, answers, reviewed, relationshipReview.ghostOptions, null, null, true)
      } catch (err) {
        relationshipReviewFailed = true
        onLog?.(`Relationship review failed: ${err instanceof Error ? err.message : String(err)}`)
      }
    }

    // 4. Contextual user reconciliation
    const personaReview = buildContextualUserReconciliation(decisionPlan, answers, relationshipContext)
    if (personaReview && Object.keys(personaReview.questions).length) {
      try {
        const reviewed = await evaluateDecisionBatch(personaReview.state as any, personaReview.questions, 15_000)
        const invalid = invalidSpeakerReviewAnswers(personaReview.questions, reviewed)
        for (const id of invalid) delete reviewed[id]
        applyContextualUserReconciliation(decisionPlan, answers, reviewed, personaReview.questions)
      } catch {
        userReviewFailed = true
      }
    }
    answers.persona_phase_complete = { choice: 'complete', probabilities: {}, confidence: 0 }
    applyExplicitPostQuoteVoiceAttributions(decisionPlan, answers)

    // 5. Opening speaker review
    if (!relationshipReviewFailed) {
      const openingReview = buildOpeningSpeakerReview(decisionPlan, answers, relationshipContext, cardSpeakerId)
      if (openingReview && Object.keys(openingReview.questions).length) {
        try {
          const reviewed = await evaluateDecisionBatch(openingReview.state as any, openingReview.questions, 15_000)
          if (!invalidSpeakerReviewAnswers(openingReview.questions, reviewed).length) {
            applyRelationshipSpeakerReview(decisionPlan, answers, reviewed, openingReview.ghostOptions, null, null, true)
            applyOpeningExchangeReview(decisionPlan, answers, reviewed)
          }
        } catch {
          relationshipReviewFailed = true
        }
      }
    }

    // 6. Opening backlink review
    if (!relationshipReviewFailed) {
      const backlinkReview = buildOpeningBacklinkReview(decisionPlan, answers, relationshipContext, cardSpeakerId)
      if (backlinkReview && Object.keys(backlinkReview.questions).length) {
        try {
          const reviewed = await evaluateDecisionBatch(backlinkReview.state as any, backlinkReview.questions, 15_000)
          if (!invalidSpeakerReviewAnswers(backlinkReview.questions, reviewed).length) {
            applyOpeningBacklinkReview(decisionPlan, answers, reviewed, backlinkReview.links)
          }
        } catch {
          relationshipReviewFailed = true
        }
      }
    }

    // 7. Self-introduction review
    if (!relationshipReviewFailed && !userReviewFailed) {
      const introReview = buildSelfIntroductionReview(decisionPlan, relationshipContext)
      if (introReview && Object.keys(introReview.questions).length) {
        try {
          const reviewed = await evaluateDecisionBatch(introReview.state as any, introReview.questions, 8_000)
          if (!invalidSpeakerReviewAnswers(introReview.questions, reviewed).length) {
            applySelfIntroductionReview(decisionPlan, answers, introReview, reviewed)
          }
        } catch {
          // non-fatal
        }
      }
    }

    // 8. Contested switch, narrative role, exchange, local evidence, and joint chain reviews
    if (!relationshipReviewFailed && !userReviewFailed) {
      const switchReview = buildSpeakerSwitchContradictionReview(decisionPlan, answers, relationshipContext, cardSpeakerId)
      if (switchReview && Object.keys(switchReview.questions).length) {
        try {
          const reviewed = await evaluateDecisionBatch(switchReview.state as any, switchReview.questions, 10_000)
          if (!invalidSpeakerReviewAnswers(switchReview.questions, reviewed).length) {
            applySpeakerSwitchContradictionReview(decisionPlan, answers, switchReview, reviewed)
            applyNarrativeRoleSpeakerReview(decisionPlan, answers, switchReview, reviewed)
            applyNarrativeExchangeSpeakerReview(decisionPlan, answers, switchReview, reviewed)
            applyNarrativeLocalEvidenceReview(decisionPlan, answers, switchReview, reviewed)
            applyContestedDialogueChain(decisionPlan, answers, switchReview, reviewed)
          }
        } catch {
          // non-fatal
        }
      }
    }

    // 9. Best-available speaker guess for unresolved lines
    if (!relationshipReviewFailed && !userReviewFailed) {
      const bestReview = buildBestAvailableSpeakerReview(decisionPlan, answers, relationshipContext, cardSpeakerId)
      if (bestReview && Object.keys(bestReview.questions).length) {
        try {
          const reviewed = await evaluateDecisionBatch(bestReview.state as any, bestReview.questions, 8_000)
          if (!invalidSpeakerReviewAnswers(bestReview.questions, reviewed).length) {
            applyBestAvailableSpeakerReview(decisionPlan, answers, bestReview, reviewed)
          }
        } catch {
          // non-fatal
        }
      }
    }

    const segments = resolveSpeakerDecisionSegments(
      cleaned,
      decisionPlan,
      answers,
      speakers,
      {
        isUserMessage,
        cardSpeakerId: null,
        historicalSpeakerId: null,
        evidenceOnly: true,
        skippedTrackerTagPairs: config.skippedTrackerTags,
        includeDebug: config.debugLog,
        discourse: {
          assessment: discourseAssessment,
          answers: null,
          status: relationshipReviewFailed
            ? 'global-context review failed; no forced inheritance'
            : 'handled by targeted global-context review',
        },
      },
    )

    const tagSelections = await tagPromise
    onLog?.(`core.ts Jev pipeline complete: ${segments.length} segment(s), ${tagSelections.size} tagged speech(es).`)
    return await finalizeWithGhosts(segments, tagSelections, true)
  } catch (err) {
    onLog?.(`core.ts Jev fallback to deterministic core parser: ${err instanceof Error ? err.message : String(err)}`)
    return runDeterministic()
  }
}
