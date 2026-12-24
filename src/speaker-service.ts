import type { CastMember, ChatVoiceState, PluginConfig, VocalTagMode } from './config'
import type { TavoCharacter, TavoMessage } from './tavo-types'
import { splitTextIntoSegments, type SpeechSegment } from './audio-player'

export interface AttributionDebugEntry {
  speaker: string
  voice: string
  source: 'explicit' | 'jev' | 'tag' | 'turn' | 'narrator'
  preview: string
}

export interface PreparedMessage {
  segments: SpeechSegment[]
  debug: AttributionDebugEntry[]
}

export function extractMessageText(message: TavoMessage | null | undefined): string {
  if (!message) return ''
  for (const field of [message.content, message.mes, message.text]) {
    if (typeof field === 'string' && field.trim()) return field
  }
  return ''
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

function escapeRegex(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

export function memberAliases(member: CastMember): string[] {
  return member.name
    .split('/')
    .map((s) => s.trim())
    .filter(Boolean)
}

function findMemberByName(name: string, cast: CastMember[]): CastMember | undefined {
  const needle = name.trim().toLowerCase()
  if (!needle) return undefined
  for (const member of cast) {
    for (const alias of memberAliases(member)) {
      if (alias.toLowerCase() === needle) return member
    }
  }
  for (const member of cast) {
    for (const alias of memberAliases(member)) {
      const low = alias.toLowerCase()
      if (low.includes(needle) || needle.includes(low)) return member
    }
  }
  return undefined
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

interface RawChunk {
  text: string
  isQuote: boolean
  explicitSpeaker?: string
  paragraphIndex: number
}

function splitIntoChunks(cleaned: string, cast: CastMember[]): RawChunk[] {
  const paragraphs = cleaned.split(/\n+/).map((p) => p.trim()).filter(Boolean)
  const chunks: RawChunk[] = []
  const quoteRegex = /(["“])([\s\S]*?)(["”])/g

  paragraphs.forEach((para, pIdx) => {
    // Check explicit leading "Name: ..." label
    let paraLabel: string | undefined
    let body = para
    const labelMatch = /^([A-Za-z][A-Za-z0-9 '._-]{0,36}):\s+([\s\S]+)$/.exec(para)
    if (labelMatch && findMemberByName(labelMatch[1], cast)) {
      paraLabel = labelMatch[1].trim()
      body = labelMatch[2].trim()
    }

    let lastIndex = 0
    quoteRegex.lastIndex = 0
    let match: RegExpExecArray | null
    while ((match = quoteRegex.exec(body)) !== null) {
      if (match.index > lastIndex) {
        const nar = body.slice(lastIndex, match.index).trim()
        if (nar) chunks.push({ text: nar, isQuote: false, paragraphIndex: pIdx })
      }
      const speech = match[2].trim()
      if (speech) {
        chunks.push({
          text: speech,
          isQuote: true,
          ...(paraLabel ? { explicitSpeaker: paraLabel } : {}),
          paragraphIndex: pIdx,
        })
      }
      lastIndex = match.index + match[0].length
    }
    if (lastIndex < body.length) {
      const tail = body.slice(lastIndex).trim()
      if (tail) chunks.push({ text: tail, isQuote: false, paragraphIndex: pIdx })
    }
  })

  return chunks
}

const SPEECH_VERBS =
  '(?:said|asked|replied|whispered|murmured|shouted|yelled|called|laughed|sighed|muttered|answered|cried|added|continued|breathed|snapped|teased|groaned|growled|hissed|chimed|spoke|told|warned|promised|exclaimed|interrupted|blurted|stammered|chuckled)'

function detectLocalSpeaker(
  chunkIndex: number,
  chunks: RawChunk[],
  cast: CastMember[],
  lastSpeaker: string | undefined,
  prevSpeaker: string | undefined,
): { speaker: string; source: 'explicit' | 'tag' | 'turn' | 'narrator' } {
  const chunk = chunks[chunkIndex]
  if (chunk.explicitSpeaker) {
    const matched = findMemberByName(chunk.explicitSpeaker, cast)
    if (matched) return { speaker: matched.name.split('/')[0].trim(), source: 'explicit' }
  }

  // Check narration in the same paragraph (before & after the quote)
  const neighbors = [chunks[chunkIndex - 1], chunks[chunkIndex + 1]].filter(
    (c) => c && !c.isQuote && c.paragraphIndex === chunk.paragraphIndex,
  )
  for (const n of neighbors) {
    for (const member of cast) {
      for (const alias of memberAliases(member)) {
        const esc = escapeRegex(alias)
        const re = new RegExp(`\\b${esc}\\b[^.!?]{0,40}\\b${SPEECH_VERBS}\\b|\\b${SPEECH_VERBS}\\b[^.!?]{0,20}\\b${esc}\\b`, 'i')
        if (re.test(n.text)) {
          return { speaker: memberAliases(member)[0], source: 'tag' }
        }
      }
    }
  }

  // Fallback: single character mentioned in same paragraph narration
  for (const n of neighbors) {
    const hits = cast.filter((m) =>
      memberAliases(m).some((a) => new RegExp(`\\b${escapeRegex(a)}\\b`, 'i').test(n.text)),
    )
    if (hits.length === 1) {
      return { speaker: memberAliases(hits[0])[0], source: 'tag' }
    }
  }

  // Two-character turn alternation when unattributed
  if (prevSpeaker && lastSpeaker && prevSpeaker !== lastSpeaker) {
    return { speaker: prevSpeaker, source: 'turn' }
  }
  if (lastSpeaker) return { speaker: lastSpeaker, source: 'turn' }
  if (cast.length === 1) return { speaker: memberAliases(cast[0])[0], source: 'turn' }
  return { speaker: 'Narrator', source: 'narrator' }
}

async function evaluateJevSpeakers(
  chunks: RawChunk[],
  cast: CastMember[],
  onLog?: (msg: string) => void,
): Promise<Map<number, string>> {
  const result = new Map<number, string>()
  if (!cast.length || !tavo.decision?.evaluate || !tavo.decision?.isAvailable) return result
  const available = await tavo.decision.isAvailable().catch(() => false)
  if (!available) return result

  const quoteIndices = chunks
    .map((c, idx) => (c.isQuote && !c.explicitSpeaker ? idx : -1))
    .filter((i) => i >= 0)
    .slice(0, 24)
  if (!quoteIndices.length) return result

  const criteria: Record<string, string> = {}
  cast.forEach((m, i) => {
    criteria[`c${i}`] = memberAliases(m).join(' / ')
  })
  criteria.unknown = 'Unknown or ambiguous speaker'

  const questions: Record<string, any> = {}
  for (const idx of quoteIndices) {
    questions[`q${idx}`] = {
      type: 'choice',
      instructions: `Who speaks quote #${idx}: "${chunks[idx].text.slice(0, 140)}"?`,
      criteria,
    }
  }

  try {
    const stateText = chunks
      .map((c, idx) => `[${idx}${c.isQuote ? ' QUOTE' : ' NARR'}] ${c.text}`)
      .join('\n')
      .slice(0, 8000)

    const evalRes = await tavo.decision.evaluate(
      {
        state: {
          cast: cast.map((m) => m.name),
          message: stateText,
        },
        questions,
      },
      { timeout: 30_000 },
    )
    if (!evalRes?.answers) return result
    for (const idx of quoteIndices) {
      const ans = evalRes.answers[`q${idx}`]
      if (ans?.type === 'choice' && ans.choice && ans.choice !== 'unknown') {
        const conf = ans.probabilities?.[ans.choice] ?? 1
        const match = /^c(\d+)$/.exec(ans.choice)
        if (match && conf >= 0.45) {
          const member = cast[Number(match[1])]
          if (member) result.set(idx, memberAliases(member)[0])
        }
      }
    }
    onLog?.(`Jev attributed ${result.size}/${quoteIndices.length} quote(s).`)
  } catch (err) {
    onLog?.(`Jev decision fallback to local parser: ${err instanceof Error ? err.message : String(err)}`)
  }
  return result
}

function applyVocalTag(text: string, mode: VocalTagMode): string {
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
    // Repeat leading cue per sentence to respect Fish S2 sentence-level scoping
    return text.replace(/(^|[.!?…]\s+)([A-Z])/g, `$1${tag} $2`)
  }
  return `${tag} ${text}`
}

export async function prepareMessageForPlayback(
  rawText: string,
  state: ChatVoiceState,
  config: PluginConfig,
  onLog?: (msg: string) => void,
): Promise<PreparedMessage> {
  const cleaned = stripTrackerAndHtml(rawText, config.skippedTrackerTags)
  if (!cleaned) return { segments: [], debug: [] }

  const narratorVoice = state.narratorVoice || config.narratorVoice
  const userVoice = state.userVoice || config.userVoice || narratorVoice
  const chunks = splitIntoChunks(cleaned, state.cast)
  if (!chunks.length) {
    return {
      segments: splitTextIntoSegments([{ speaker: 'Narrator', voice: narratorVoice, text: cleaned, isNarration: true }]),
      debug: [{ speaker: 'Narrator', voice: narratorVoice, source: 'narrator', preview: cleaned.slice(0, 80) }],
    }
  }

  const jevMap =
    config.useJevDecisions && state.cast.length > 0
      ? await evaluateJevSpeakers(chunks, state.cast, onLog)
      : new Map<number, string>()

  const rawSegments: Array<{ speaker: string; voice: string; text: string; isNarration: boolean }> = []
  const debug: AttributionDebugEntry[] = []
  let lastSpeaker: string | undefined
  let prevSpeaker: string | undefined

  for (let i = 0; i < chunks.length; i += 1) {
    const chunk = chunks[i]
    if (!chunk.isQuote) {
      rawSegments.push({
        speaker: 'Narrator',
        voice: narratorVoice,
        text: chunk.text,
        isNarration: true,
      })
      debug.push({
        speaker: 'Narrator',
        voice: narratorVoice,
        source: 'narrator',
        preview: chunk.text.slice(0, 80),
      })
      continue
    }

    let speaker: string
    let source: AttributionDebugEntry['source']
    const jevSpeaker = jevMap.get(i)
    if (jevSpeaker) {
      speaker = jevSpeaker
      source = 'jev'
    } else {
      const local = detectLocalSpeaker(i, chunks, state.cast, lastSpeaker, prevSpeaker)
      speaker = local.speaker
      source = local.source
    }

    const member = findMemberByName(speaker, state.cast)
    const voice = member?.voice || (speaker.toLowerCase() === 'user' ? userVoice : narratorVoice)
    const spokenText = applyVocalTag(chunk.text, config.vocalTagMode)

    rawSegments.push({
      speaker,
      voice,
      text: spokenText,
      isNarration: false,
    })
    debug.push({
      speaker,
      voice,
      source,
      preview: spokenText.slice(0, 80),
    })

    if (speaker !== 'Narrator' && speaker !== lastSpeaker) {
      prevSpeaker = lastSpeaker
      lastSpeaker = speaker
    }
  }

  return {
    segments: splitTextIntoSegments(rawSegments, 360),
    debug,
  }
}
