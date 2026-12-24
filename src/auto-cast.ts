import type { ChatVoiceState, GlobalDefaultVoices, PluginConfig } from './config'
import { searchFishCommunityCatalog, type CatalogVoice } from './voice-catalog'

export interface AutoCastTarget {
  key: 'narrator' | 'user' | string
  label: string
  description: string
}

export interface AutoCastResult {
  assignments: Record<string, string>
  voiceNames: Record<string, string>
  poolSize: number
  method: 'decision' | 'llm' | 'fallback' | 'none'
}

export function collectMissingVoiceTargets(
  state: ChatVoiceState,
  globalVoices: GlobalDefaultVoices,
  config: PluginConfig,
): AutoCastTarget[] {
  const targets: AutoCastTarget[] = []
  const effNarrator = state.useGlobalNarrator !== false
    ? (globalVoices.narratorVoice || config.narratorVoice)
    : state.narratorVoice
  const effUser = state.useGlobalUser !== false
    ? (globalVoices.userVoice || config.userVoice)
    : state.userVoice

  if (!effNarrator.trim()) {
    targets.push({ key: 'narrator', label: 'Narrator', description: 'Neutral storytelling narrator voice' })
  }
  if (!effUser.trim()) {
    targets.push({ key: 'user', label: 'User', description: 'Player / user persona voice' })
  }
  for (const m of state.cast) {
    if (!m.voice.trim()) {
      targets.push({
        key: m.id,
        label: m.name,
        description: m.description || `Character named ${m.name}`,
      })
    }
  }
  return targets
}

export function collectUsedVoices(
  state: ChatVoiceState,
  globalVoices: GlobalDefaultVoices,
  config: PluginConfig,
): Set<string> {
  const used = new Set<string>()
  const add = (v: string) => { if (v.trim()) used.add(v.trim()) }
  add(state.useGlobalNarrator !== false ? (globalVoices.narratorVoice || config.narratorVoice) : state.narratorVoice)
  add(state.useGlobalUser !== false ? (globalVoices.userVoice || config.userVoice) : state.userVoice)
  for (const m of state.cast) add(m.voice)
  return used
}

export function assignDistinctFallback(
  targets: AutoCastTarget[],
  candidates: CatalogVoice[],
): Record<string, string> {
  const out: Record<string, string> = {}
  const taken = new Set<string>()
  for (const target of targets) {
    const pick = candidates.find((c) => !taken.has(c.id))
    if (!pick) break
    out[target.key] = pick.id
    taken.add(pick.id)
  }
  return out
}

export async function runAutoVoiceCasting(opts: {
  state: ChatVoiceState
  globalVoices: GlobalDefaultVoices
  favoriteVoices: CatalogVoice[]
  config: PluginConfig
  fishApiKey?: string
  onLog?: (msg: string) => void
}): Promise<AutoCastResult> {
  const { state, globalVoices, favoriteVoices, config, fishApiKey, onLog } = opts
  const targets = collectMissingVoiceTargets(state, globalVoices, config)
  if (!targets.length) {
    return { assignments: {}, voiceNames: {}, poolSize: 0, method: 'none' }
  }

  const used = collectUsedVoices(state, globalVoices, config)
  let pool: CatalogVoice[] = favoriteVoices.filter((v) => !used.has(v.id))

  if (config.autoVoiceCastingPool === 'community') {
    const key = (fishApiKey || (config.provider === 'fish' ? config.apiKey : '')).trim()
    if (key) {
      try {
        const res = await searchFishCommunityCatalog(key, { sortBy: 'score', pageNumber: 1, pageSize: 40 })
        const communityFiltered = res.items.filter((v) => !used.has(v.id))
        if (communityFiltered.length > 0) pool = communityFiltered
      } catch (err) {
        onLog?.(`Auto-cast community fetch failed, falling back to favorites: ${err instanceof Error ? err.message : String(err)}`)
      }
    }
  }

  if (!pool.length) {
    onLog?.('Auto-cast skipped: no unused candidate voices available in pool.')
    return { assignments: {}, voiceNames: {}, poolSize: 0, method: 'none' }
  }

  // Cap menu to 20 candidates for Decision / LLM reliability
  const candidates = pool.slice(0, 20)
  const nameMap: Record<string, string> = {}
  for (const c of candidates) nameMap[c.id] = c.name

  // 1. Try Tavo Decisions API (Jev) first
  const canDecision =
    config.useJevDecisions &&
    typeof tavo !== 'undefined' &&
    Boolean(tavo.decision?.isAvailable && tavo.decision?.evaluate) &&
    (await tavo.decision!.isAvailable().catch(() => false))

  if (canDecision) {
    try {
      const criteria: Record<string, string> = {}
      candidates.forEach((v, idx) => {
        const tags = (v.tags || []).slice(0, 5).join(', ')
        criteria[`v${idx}`] = `${v.name}${v.language ? ` [${v.language}]` : ''}${tags ? ` (${tags})` : ''}${v.description ? ` — ${v.description.slice(0, 80)}` : ''}`
      })
      const questions: Record<string, any> = {}
      for (const target of targets) {
        questions[`cast_${target.key}`] = {
          type: 'choice',
          instructions: `Choose the best distinct voice for "${target.label}" (${target.description}).`,
          criteria,
        }
      }
      const res = await tavo.decision!.evaluate(
        {
          state: {
            targets: targets.map((t) => ({ id: t.key, label: t.label, description: t.description })),
          },
          questions,
        },
        { timeout: 25_000 },
      )
      if (res?.answers) {
        const assignments: Record<string, string> = {}
        const taken = new Set<string>()
        for (const target of targets) {
          const ans = res.answers[`cast_${target.key}`]
          if (ans?.type === 'choice' && ans.choice) {
            const m = /^v(\d+)$/.exec(ans.choice)
            const picked = m ? candidates[Number(m[1])] : undefined
            if (picked && !taken.has(picked.id)) {
              assignments[target.key] = picked.id
              taken.add(picked.id)
              continue
            }
          }
          const fallback = candidates.find((c) => !taken.has(c.id))
          if (fallback) {
            assignments[target.key] = fallback.id
            taken.add(fallback.id)
          }
        }
        onLog?.(`Auto-cast (Jev) assigned ${Object.keys(assignments).length}/${targets.length} voice(s).`)
        return { assignments, voiceNames: nameMap, poolSize: candidates.length, method: 'decision' }
      }
    } catch (err) {
      onLog?.(`Auto-cast Jev failed, trying LLM fallback: ${err instanceof Error ? err.message : String(err)}`)
    }
  }

  // 2. Fallback to Tavo text generation (JSON mapping)
  const canText =
    typeof tavo !== 'undefined' &&
    Boolean(tavo.text?.isAvailable && tavo.text?.generate) &&
    (await tavo.text.isAvailable().catch(() => false))

  if (canText) {
    try {
      const prompt = [
        'Match each target speaker to a distinct voice ID from the candidate list.',
        'Return ONLY a JSON object mapping each target key to a chosen voice id string.',
        'Targets:',
        JSON.stringify(targets),
        'Candidates:',
        JSON.stringify(candidates.map((c) => ({ id: c.id, name: c.name, lang: c.language, tags: (c.tags || []).slice(0, 6), desc: (c.description || '').slice(0, 80) }))),
      ].join('\n')
      const raw = await tavo.text.generate(prompt, {
        context: false,
        timeout: 25_000,
        settings: { temperature: 0.2, maxCompletionTokens: 400 },
      })
      const match = /\{[\s\S]*\}/.exec(raw)
      if (match) {
        const parsed = JSON.parse(match[0]) as Record<string, string>
        const validIds = new Set(candidates.map((c) => c.id))
        const taken = new Set<string>()
        const assignments: Record<string, string> = {}
        for (const target of targets) {
          const picked = parsed[target.key]
          if (typeof picked === 'string' && validIds.has(picked) && !taken.has(picked)) {
            assignments[target.key] = picked
            taken.add(picked)
          }
        }
        if (Object.keys(assignments).length > 0) {
          onLog?.(`Auto-cast (LLM) assigned ${Object.keys(assignments).length}/${targets.length} voice(s).`)
          return { assignments, voiceNames: nameMap, poolSize: candidates.length, method: 'llm' }
        }
      }
    } catch (err) {
      onLog?.(`Auto-cast LLM failed, using deterministic distinct assignment: ${err instanceof Error ? err.message : String(err)}`)
    }
  }

  // 3. Deterministic distinct fallback
  const assignments = assignDistinctFallback(targets, candidates)
  onLog?.(`Auto-cast (fallback) assigned ${Object.keys(assignments).length}/${targets.length} voice(s).`)
  return { assignments, voiceNames: nameMap, poolSize: candidates.length, method: 'fallback' }
}
