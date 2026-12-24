import {
  activeGhostVoices,
  availableUncastVoices,
  buildUncastIdentityReview,
  buildUncastVoiceDecision,
  canReserveAutomaticVoice,
  collectUncastVoiceGroups,
  ghostCastAliases,
  isDescriptiveGhostLabel,
  markGhostVoiceInvoked,
  mergeGhostAliases,
  readGhostVoices,
  recordGhostOccurrence,
  resolveUncastVoiceDecisions,
  updateGhostConversationHistory,
  updateGhostInteractivityTrail,
  type FavoriteVoice,
  type GhostVoice,
  type PlaybackSegment,
  type RelationshipReviewContext,
  type SpeakerDecisionChoice,
} from './engine/core'
import { inferVoiceGender, type CatalogVoice } from './voice-catalog'
import type { CastMember } from './config'

export interface GhostCastingResult {
  voiceBySegmentIndex: Map<number, string>
  labelBySegmentIndex: Map<number, string>
  voiceNames: Record<string, string>
  updatedGhosts: GhostVoice[]
  assignedCount: number
  method: 'jev-ghost' | 'fallback-ghost' | 'none'
}

export function toCoreFavoriteVoices(voices: readonly CatalogVoice[]): FavoriteVoice[] {
  return voices
    .filter((v) => v.id && v.id.trim())
    .map((v) => {
      const g = inferVoiceGender(v)
      return {
        id: v.id,
        name: v.name || v.id,
        category: v.category || g || 'unspecified',
        description: v.description || '',
        ...(g ? { gender: g } : {}),
        ...(v.author ? { author: v.author } : {}),
        ...(v.communityLink ? { communityLink: v.communityLink } : {}),
        ...(v.tags?.length ? { tags: v.tags } : {}),
        ...(v.languages?.length ? { languages: v.languages } : {}),
      }
    })
}

function simpleHash(str: string): string {
  let h = 2166136261
  for (let i = 0; i < str.length; i += 1) {
    h ^= str.charCodeAt(i)
    h = Math.imul(h, 16777619)
  }
  return (h >>> 0).toString(16)
}

function convertAnswers(raw: Record<string, any> | undefined): Record<string, SpeakerDecisionChoice> {
  const out: Record<string, SpeakerDecisionChoice> = {}
  if (!raw) return out
  for (const [id, ans] of Object.entries(raw)) {
    if (ans?.type !== 'choice' || typeof ans.choice !== 'string') continue
    out[id] = {
      choice: ans.choice,
      probabilities: ans.probabilities ?? {},
      confidence: typeof ans.confidence === 'number' ? ans.confidence : 1,
    }
  }
  return out
}

export async function resolveUnnamedGhostVoices(opts: {
  messageId: string
  messageText: string
  playbackSegments: PlaybackSegment[]
  cast: readonly CastMember[]
  reservedVoices: readonly string[]
  voicePool: readonly CatalogVoice[]
  existingGhosts: unknown
  assistantMessageIds: readonly string[]
  previousMessages: RelationshipReviewContext['previousMessages']
  ghostLifetime: number
  useJevDecisions: boolean
  onLog?: (msg: string) => void
}): Promise<GhostCastingResult> {
  const {
    messageId,
    messageText,
    playbackSegments,
    cast,
    reservedVoices,
    voicePool,
    existingGhosts,
    assistantMessageIds,
    previousMessages,
    ghostLifetime,
    useJevDecisions,
    onLog,
  } = opts

  const ghosts = readGhostVoices(existingGhosts)
  const empty: GhostCastingResult = {
    voiceBySegmentIndex: new Map(),
    labelBySegmentIndex: new Map(),
    voiceNames: {},
    updatedGhosts: ghosts,
    assignedCount: 0,
    method: 'none',
  }

  const groups = collectUncastVoiceGroups(playbackSegments)
  if (!groups.length) return empty

  const allAssistantIds = assistantMessageIds.includes(messageId)
    ? [...assistantMessageIds]
    : [...assistantMessageIds, messageId]
  const activeGhosts = activeGhostVoices(ghosts, allAssistantIds, messageId, Math.max(1, ghostLifetime))
  const corePool = toCoreFavoriteVoices(voicePool)
  const voiceNames: Record<string, string> = {}
  for (const v of corePool) voiceNames[v.id] = v.name

  const unavailable = new Set(reservedVoices.filter(Boolean))
  const usedVoices = [...unavailable, ...activeGhosts.map((g) => g.voiceId).filter(Boolean)]
  const available = availableUncastVoices(corePool, usedVoices)
  if (!available.length && !activeGhosts.length) {
    onLog?.(`Unnamed casting skipped: ${groups.length} group(s) found, no unused voices in pool.`)
    return empty
  }

  const canUseJev =
    useJevDecisions &&
    typeof tavo !== 'undefined' &&
    Boolean(tavo.decision?.isAvailable && tavo.decision?.evaluate) &&
    (await tavo.decision!.isAvailable().catch(() => false))

  const voiceBySegmentIndex = new Map<number, string>()
  const labelBySegmentIndex = new Map<number, string>()
  const castSpeakers = cast.map((m) => ({
    id: m.id,
    name: m.name,
    voiceId: m.voice || '',
    ...(m.description ? { description: m.description } : {}),
  }))

  let method: GhostCastingResult['method'] = 'none'
  let acceptedCount = 0

  if (canUseJev) {
    try {
      const decision = buildUncastVoiceDecision(
        groups,
        available,
        messageText,
        activeGhosts,
        previousMessages,
        false,
        castSpeakers,
      )
      const firstResult = await tavo.decision!.evaluate(
        { state: decision.state as any, questions: decision.questions as any },
        { timeout: 25_000 },
      )
      const answers = convertAnswers(firstResult?.answers)

      // Optional identity review pass for linking returning unnamed speakers
      try {
        const identityReview = buildUncastIdentityReview(groups, answers, messageText, activeGhosts, messageId, previousMessages)
        if (identityReview && Object.keys(identityReview.questions).length) {
          const revRes = await tavo.decision!.evaluate(
            { state: identityReview.state as any, questions: identityReview.questions as any },
            { timeout: 18_000 },
          )
          Object.assign(answers, convertAnswers(revRes?.answers))
        }
      } catch (err) {
        onLog?.(`Ghost identity review skipped: ${err instanceof Error ? err.message : String(err)}`)
      }

      const assignments = resolveUncastVoiceDecisions(
        groups,
        available,
        answers,
        activeGhosts,
        [...unavailable],
        messageId,
        messageText,
        previousMessages.map((m) => m.id),
        Math.random,
        castSpeakers,
        corePool,
      )

      const pendingIds = new Map<string, string>()
      const msgHash = simpleHash(messageText)

      for (const assignment of assignments) {
        const group = groups.find((g) => g.id === assignment.groupId)
        if (!group) continue

        if (assignment.castSpeakerId) {
          const member = cast.find((m) => m.id === assignment.castSpeakerId)
          if (member?.voice) {
            for (const idx of group.segmentIndexes) {
              voiceBySegmentIndex.set(idx, member.voice)
              labelBySegmentIndex.set(idx, member.name.split('/')[0].trim())
            }
            acceptedCount += 1
          }
          continue
        }

        let ghostId = assignment.ghostId ?? ''
        if (ghostId.startsWith('pending:') || !ghostId) {
          const key = ghostId || group.id
          const existing = pendingIds.get(key)
          if (existing) ghostId = existing
          else {
            ghostId = `ghost-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`
            pendingIds.set(key, ghostId)
          }
        }

        let ghost = ghosts.find((g) => g.id === ghostId)
        const voiceId = ghost?.voiceId ?? assignment.voiceId
        if (!voiceId) continue
        if (!canReserveAutomaticVoice(voiceId, unavailable, ghost ? activeGhosts.filter((g) => g.id === ghostId) : activeGhosts, ghostId)) {
          continue
        }

        if (!ghost) {
          ghost = {
            id: ghostId,
            speakerId: group.speakerId,
            voiceId,
            context: '',
            occurrenceKeys: [],
            lastSeenMessageId: messageId,
            createdAtMessageId: messageId,
          }
          ghosts.push(ghost)
          activeGhosts.push(ghost)
        }

        markGhostVoiceInvoked(ghost, allAssistantIds, messageId)
        ghost.aliases = mergeGhostAliases(ghostCastAliases(ghost), assignment.aliases ?? [])
        const revealedName = (assignment.aliases ?? []).find((a) => !isDescriptiveGhostLabel(a))
        if (revealedName && (!ghost.label || isDescriptiveGhostLabel(ghost.label))) {
          ghost.label = revealedName
        } else if (!ghost.label && assignment.label) {
          ghost.label = assignment.label
        }
        updateGhostConversationHistory(ghost, messageId, messageText, allAssistantIds)
        updateGhostInteractivityTrail(ghost, messageId, messageText, allAssistantIds)
        const speechHash = simpleHash(group.speeches.join('\n'))
        const occKey = `${messageId}:${speechHash}`
        if (!ghost.occurrenceKeys.includes(occKey)) {
          ghost.occurrenceKeys = [...ghost.occurrenceKeys, occKey].slice(-100)
        }
        recordGhostOccurrence(ghost, messageId, msgHash, speechHash, assignment.matchReason ?? 'unspecified')
        ghost.lastSeenMessageId = messageId
        ghost.context = [ghost.context, ...group.context].filter(Boolean).join(' ').slice(-2000)

        for (const idx of group.segmentIndexes) {
          voiceBySegmentIndex.set(idx, voiceId)
          labelBySegmentIndex.set(idx, ghost.label || 'Unnamed')
        }
        acceptedCount += 1
      }

      if (acceptedCount > 0) {
        method = 'jev-ghost'
        onLog?.(`Ghost auto-cast (Jev): assigned ${acceptedCount}/${groups.length} unnamed group(s), ${ghosts.length} total ghost(s).`)
      }
    } catch (err) {
      onLog?.(`Ghost auto-cast Jev failed, using fallback: ${err instanceof Error ? err.message : String(err)}`)
    }
  }

  // Fallback: assign distinct unused voices to any remaining uncast groups
  if (method === 'none' && available.length > 0) {
    const taken = new Set<string>(usedVoices)
    for (const group of groups) {
      const pick = available.find((v) => !taken.has(v.id))
      if (!pick) break
      taken.add(pick.id)
      const ghostId = `ghost-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`
      const ghost: GhostVoice = {
        id: ghostId,
        speakerId: group.speakerId,
        voiceId: pick.id,
        context: group.context.join(' ').slice(-1000),
        occurrenceKeys: [`${messageId}:${simpleHash(group.speeches.join('\n'))}`],
        lastSeenMessageId: messageId,
        createdAtMessageId: messageId,
        label: pick.name,
      }
      ghosts.push(ghost)
      for (const idx of group.segmentIndexes) {
        voiceBySegmentIndex.set(idx, pick.id)
        labelBySegmentIndex.set(idx, pick.name)
      }
      acceptedCount += 1
    }
    if (acceptedCount > 0) {
      method = 'fallback-ghost'
      onLog?.(`Ghost auto-cast (fallback): assigned ${acceptedCount}/${groups.length} unnamed group(s).`)
    }
  }

  return {
    voiceBySegmentIndex,
    labelBySegmentIndex,
    voiceNames,
    updatedGhosts: ghosts.slice(-200),
    assignedCount: acceptedCount,
    method,
  }
}
