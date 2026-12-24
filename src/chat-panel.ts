import './tavo-types'
import {
  GLOBAL_FAB_POS_KEY,
  loadAutoCastPrefs,
  loadChatState,
  loadGlobalVoices,
  loadSavedRecordings,
  loadVoiceNameMap,
  readPluginConfig,
  saveAutoCastPrefs,
  saveChatState,
  saveGlobalVoices,
  saveSavedRecordings,
  saveVoiceNameMap,
  type AutoCastPrefs,
  type CastMember,
  type ChatVoiceState,
  type GlobalDefaultVoices,
  type SavedRecordingEntry,
} from './config'
import { ChatVoiceAudioPlayer, type PlaybackProgress } from './audio-player'
import {
  extractMessageText,
  prepareMessageForPlayback,
  scanActiveCardCast,
} from './speaker-service'
import { translate } from './i18n'
import {
  FISH_CATALOG_LANGUAGES,
  inferVoiceGender,
  loadFavoriteVoices,
  loadFishApiKey,
  saveFavoriteVoices,
  saveFishApiKey,
  searchFishCommunityCatalog,
  type CatalogVoice,
} from './voice-catalog'
import {
  cacheSoundPreview,
  clearAutoSoundCache,
  DEFAULT_SOUND_SETTINGS,
  inferSoundKind,
  loadAutoSoundCache,
  loadFavoriteSounds,
  loadFreesoundKey,
  loadSoundSettings,
  normalizeSoundAsset,
  planSceneSoundCues,
  saveFavoriteSounds,
  saveFreesoundKey,
  saveSoundSettings,
  searchFreesound,
  SoundPreviewPlayer,
  uploadLocalSound,
  type FavoriteSound,
  type SoundKind,
  type SoundSettings,
} from './sound-service'
import type { FreesoundSearchResult } from './engine/freesound'
import { runAutoVoiceCasting } from './auto-cast'

interface FabPosition {
  left: number
  top: number
}

function t(key: string, fallback: string, params?: Record<string, string | number>): string {
  return translate(key, fallback, params)
}

function mount() {
  const root = document.getElementById('cv-root')
  const fab = document.getElementById('cv-fab') as HTMLButtonElement | null
  const fabDot = document.getElementById('cv-fab-dot')
  const closeBtn = document.getElementById('cv-close')
  const statusBadge = document.getElementById('cv-status-badge')
  const playLatestBtn = document.getElementById('cv-play-latest') as HTMLButtonElement | null
  const stopBtn = document.getElementById('cv-stop') as HTMLButtonElement | null
  const resetFabBtn = document.getElementById('cv-reset-fab')
  const scanBtn = document.getElementById('cv-scan') as HTMLButtonElement | null
  const addCharBtn = document.getElementById('cv-add-char')
  const autoCastToggle = document.getElementById('cv-auto-cast-toggle') as HTMLInputElement | null
  const autoCastPoolSel = document.getElementById('cv-auto-cast-pool') as HTMLSelectElement | null
  const autoCastBtn = document.getElementById('cv-auto-cast') as HTMLButtonElement | null
  const narratorInput = document.getElementById('cv-narrator-voice') as HTMLInputElement | null
  const narratorNameEl = document.getElementById('cv-narrator-name')
  const narratorFavSel = document.getElementById('cv-narrator-fav') as HTMLSelectElement | null
  const narratorGlobalCb = document.getElementById('cv-narrator-global') as HTMLInputElement | null
  const userInput = document.getElementById('cv-user-voice') as HTMLInputElement | null
  const userNameEl = document.getElementById('cv-user-name')
  const userFavSel = document.getElementById('cv-user-fav') as HTMLSelectElement | null
  const userGlobalCb = document.getElementById('cv-user-global') as HTMLInputElement | null
  const castListEl = document.getElementById('cv-cast-list')
  const savedListEl = document.getElementById('cv-saved-list')
  const debugListEl = document.getElementById('cv-debug-list')
  const speakerLabel = document.getElementById('cv-speaker-label')
  const progressCount = document.getElementById('cv-progress-count')
  const progressFill = document.getElementById('cv-progress-fill') as HTMLElement | null
  const detailEl = document.getElementById('cv-detail')

  // Catalog elements
  const catBrowseBtn = document.getElementById('cv-cat-mode-browse')
  const catFavsBtn = document.getElementById('cv-cat-mode-favs')
  const catToolbar = document.getElementById('cv-cat-toolbar')
  const catFavToolbar = document.getElementById('cv-cat-fav-toolbar')
  const catFavGenderSel = document.getElementById('cv-cat-fav-gender') as HTMLSelectElement | null
  const favToggleAddBtn = document.getElementById('cv-fav-toggle-add')
  const favAddForm = document.getElementById('cv-fav-add-form')
  const favNameInput = document.getElementById('cv-fav-name') as HTMLInputElement | null
  const favIdInput = document.getElementById('cv-fav-id') as HTMLInputElement | null
  const favGenderInput = document.getElementById('cv-fav-gender') as HTMLSelectElement | null
  const favCategoryInput = document.getElementById('cv-fav-category') as HTMLInputElement | null
  const favDescInput = document.getElementById('cv-fav-desc') as HTMLInputElement | null
  const favTagsInput = document.getElementById('cv-fav-tags') as HTMLInputElement | null
  const favLangsInput = document.getElementById('cv-fav-langs') as HTMLInputElement | null
  const favSubmitBtn = document.getElementById('cv-fav-submit')
  const catKeyInput = document.getElementById('cv-cat-key') as HTMLInputElement | null
  const catQueryInput = document.getElementById('cv-cat-query') as HTMLInputElement | null
  const catSortSel = document.getElementById('cv-cat-sort') as HTMLSelectElement | null
  const catLangSel = document.getElementById('cv-cat-lang') as HTMLSelectElement | null
  const catTagsInput = document.getElementById('cv-cat-tags') as HTMLInputElement | null
  const catSearchBtn = document.getElementById('cv-cat-search') as HTMLButtonElement | null
  const catListEl = document.getElementById('cv-cat-list')
  const catPager = document.getElementById('cv-cat-pager')
  const catPrevBtn = document.getElementById('cv-cat-prev') as HTMLButtonElement | null
  const catNextBtn = document.getElementById('cv-cat-next') as HTMLButtonElement | null
  const catPageInfo = document.getElementById('cv-cat-page-info')

  // Sound elements
  const sndEffectsTabBtn = document.getElementById('cv-snd-mode-effects')
  const sndFavsTabBtn = document.getElementById('cv-snd-mode-favs')
  const sndSearchTabBtn = document.getElementById('cv-snd-mode-search')
  const sndEffectsBox = document.getElementById('cv-snd-effects-box')
  const sndLibraryBox = document.getElementById('cv-snd-library-box')
  const sndSearchBox = document.getElementById('cv-snd-search-box')
  const sndEnableEventsCb = document.getElementById('cv-snd-enable-events') as HTMLInputElement | null
  const sndEnableAmbCb = document.getElementById('cv-snd-enable-ambience') as HTMLInputElement | null
  const sndAutoLookupCb = document.getElementById('cv-snd-auto-lookup') as HTMLInputElement | null
  const sndEvtVolInput = document.getElementById('cv-snd-evt-vol') as HTMLInputElement | null
  const sndEvtVolVal = document.getElementById('cv-snd-evt-vol-val')
  const sndAmbVolInput = document.getElementById('cv-snd-amb-vol') as HTMLInputElement | null
  const sndAmbVolVal = document.getElementById('cv-snd-amb-vol-val')
  const sndWaitInput = document.getElementById('cv-snd-wait') as HTMLInputElement | null
  const sndWaitVal = document.getElementById('cv-snd-wait-val')
  const sndSuggestionsEl = document.getElementById('cv-snd-suggestions')
  const sndClearCacheBtn = document.getElementById('cv-snd-clear-cache')
  const sndUploadKindSel = document.getElementById('cv-snd-upload-kind') as HTMLSelectElement | null
  const sndUploadInput = document.getElementById('cv-snd-upload') as HTMLInputElement | null
  const sndKeyInput = document.getElementById('cv-snd-key') as HTMLInputElement | null
  const sndQueryInput = document.getElementById('cv-snd-query') as HTMLInputElement | null
  const sndSearchBtn = document.getElementById('cv-snd-search') as HTMLButtonElement | null
  const sndStopBtn = document.getElementById('cv-snd-stop')
  const sndListEl = document.getElementById('cv-snd-list')

  if (!root || !fab) return

  const player = new ChatVoiceAudioPlayer()
  const soundPlayer = new SoundPreviewPlayer()
  let state: ChatVoiceState = { narratorVoice: '', userVoice: '', useGlobalNarrator: true, useGlobalUser: true, cast: [] }
  let globalVoices: GlobalDefaultVoices = { narratorVoice: '', userVoice: '' }
  let autoCastPrefs: AutoCastPrefs = { enabled: true, pool: 'favorite' }
  let saved: SavedRecordingEntry[] = []
  let debugEntries: string[] = []
  let activeChatId = ''
  let lastProgress: PlaybackProgress = { status: 'idle', currentSegment: 0, totalSegments: 0 }

  let catalogMode: 'browse' | 'favs' = 'browse'
  let favGenderFilter: 'all' | 'male' | 'female' = 'all'
  const editingFavIds = new Set<string>()
  let catalogResults: CatalogVoice[] = []
  let catalogPage = 1
  let catalogTotal = 0
  let catalogHasMore = false
  let favoriteVoices: CatalogVoice[] = []
  let voiceNameMap: Record<string, string> = {}

  const resolveVoiceLabel = (voiceId: string): string => {
    const id = voiceId.trim()
    if (!id) return ''
    const fav = favoriteVoices.find((f) => f.id === id)
    if (fav) return fav.name
    const cat = catalogResults.find((c) => c.id === id)
    if (cat) return cat.name
    return voiceNameMap[id] || ''
  }

  const rememberVoiceName = (voiceId: string, name: string) => {
    if (!voiceId || !name || voiceNameMap[voiceId] === name) return
    voiceNameMap[voiceId] = name
    void saveVoiceNameMap(voiceNameMap).catch(() => undefined)
  }

  let soundMode: 'effects' | 'favs' | 'search' = 'effects'
  let soundFilter: 'all' | SoundKind = 'all'
  let soundResults: FreesoundSearchResult[] = []
  let favoriteSounds: FavoriteSound[] = []
  let autoSounds: FavoriteSound[] = []
  let soundSettings: SoundSettings = { ...DEFAULT_SOUND_SETTINGS }
  let lastMissingSuggestions: Array<{ kind: SoundKind; query: string; anchor: string }> = []

  const pushDebug = (line: string) => {
    const stamped = `[${new Date().toLocaleTimeString()}] ${line}`
    debugEntries.unshift(stamped)
    if (debugEntries.length > 80) debugEntries.length = 80
    renderDebug()
  }

  const updateTranslations = () => {
    root.querySelectorAll<HTMLElement>('[data-i18n]').forEach((el) => {
      const key = el.dataset.i18n
      if (key) el.textContent = t(key, el.textContent || key)
    })
    fab.setAttribute('aria-label', t('ui.fabAria', 'Open Chat Voice'))
    fab.setAttribute('title', t('ui.fabTitle', 'Chat Voice (drag to move)'))
    closeBtn?.setAttribute('aria-label', t('ui.closeAria', 'Close'))
    if (narratorInput) {
      narratorInput.placeholder = t('ui.voicePlaceholder', 'Voice ID / name')
    }
    if (userInput) {
      userInput.placeholder = t('ui.voicePlaceholder', 'Voice ID / name')
    }
    if (catQueryInput) catQueryInput.placeholder = t('ui.catalogPlaceholder', 'Search Fish voices...')
    if (catKeyInput) catKeyInput.placeholder = t('ui.fishKeyPlaceholder', 'Paste Fish Audio API key')
    if (catTagsInput) catTagsInput.placeholder = t('ui.tagsPlaceholder', 'Tags (comma-separated, e.g. female, calm)')
    if (favNameInput) favNameInput.placeholder = t('ui.favNamePlaceholder', 'Name (optional)')
    if (favIdInput) favIdInput.placeholder = t('ui.favIdPlaceholder', 'Voice ID (required)')
    if (favCategoryInput) favCategoryInput.placeholder = t('ui.favCategoryPlaceholder', 'Category (optional)')
    if (favDescInput) favDescInput.placeholder = t('ui.favDescPlaceholder', 'Description (e.g. gentle, tired)')
    if (favTagsInput) favTagsInput.placeholder = t('ui.tagsPlaceholder', 'Tags (comma-separated, e.g. female, calm)')
    if (favLangsInput) favLangsInput.placeholder = t('ui.favLangsPlaceholder', 'Languages (e.g. en, zh)')
    if (sndQueryInput) sndQueryInput.placeholder = t('ui.soundPlaceholder', 'Search sounds (e.g. rain, fireplace)...')
    if (sndKeyInput) sndKeyInput.placeholder = t('ui.freesoundKeyPlaceholder', 'Paste Freesound API key')
    renderProgress(lastProgress)
    renderCast()
    renderCatalog()
    renderSounds()
    renderCast()
    renderSaved()
    renderDebug()
  }

  const renderProgress = (p: PlaybackProgress) => {
    lastProgress = p
    if (fabDot) fabDot.dataset.status = p.status
    if (statusBadge) {
      statusBadge.dataset.status = p.status
      const labelMap: Record<PlaybackProgress['status'], string> = {
        idle: t('ui.statusIdle', 'Ready'),
        synthesizing: t('ui.statusSynthesizing', 'Synthesizing'),
        playing: t('ui.statusPlaying', 'Playing'),
        stopped: t('ui.statusStopped', 'Stopped'),
        error: t('ui.statusError', 'Error'),
      }
      statusBadge.textContent = labelMap[p.status]
    }
    if (speakerLabel) speakerLabel.textContent = p.currentSpeaker || '—'
    if (progressCount) progressCount.textContent = `${p.currentSegment} / ${p.totalSegments}`
    if (progressFill) {
      const pct = p.totalSegments > 0 ? Math.min(100, Math.round((p.currentSegment / p.totalSegments) * 100)) : 0
      progressFill.style.width = `${pct}%`
    }
    if (detailEl) detailEl.textContent = p.detail || ''
  }

  const persistState = async () => {
    await saveChatState(state).catch(() => undefined)
  }

  const populateFavoriteSelect = (
    sel: HTMLSelectElement,
    currentVoice: string,
    onPick: (voiceId: string) => void,
  ) => {
    sel.innerHTML = ''
    if (!favoriteVoices.length) {
      sel.style.display = 'none'
      return
    }
    sel.style.display = ''
    const placeholder = document.createElement('option')
    placeholder.value = ''
    placeholder.textContent = t('ui.pickFavorite', '★ Pick from favorites...')
    sel.appendChild(placeholder)
    for (const fv of favoriteVoices) {
      const opt = document.createElement('option')
      opt.value = fv.id
      opt.textContent = `★ ${fv.name}`
      if (fv.id === currentVoice) opt.selected = true
      sel.appendChild(opt)
    }
    sel.onchange = () => {
      if (!sel.value) return
      onPick(sel.value)
    }
  }

  const wireRevealVoiceField = (
    nameBtn: HTMLElement | null,
    input: HTMLInputElement | null,
    voiceId: string,
  ) => {
    if (!input) return
    const label = resolveVoiceLabel(voiceId)
    if (nameBtn && label) {
      nameBtn.textContent = `★ ${label}`
      nameBtn.title = `Click to view/edit ID: ${voiceId}`
      nameBtn.style.display = ''
      input.style.display = 'none'
      nameBtn.onclick = () => {
        nameBtn.style.display = 'none'
        input.style.display = ''
        input.focus()
        input.select()
      }
      input.onblur = () => {
        if (resolveVoiceLabel(input.value.trim())) {
          input.style.display = 'none'
          nameBtn.style.display = ''
        }
      }
    } else {
      if (nameBtn) nameBtn.style.display = 'none'
      input.style.display = ''
      input.onblur = null
    }
  }

  const renderCast = () => {
    if (!castListEl) return
    if (autoCastToggle) autoCastToggle.checked = autoCastPrefs.enabled
    if (autoCastPoolSel) {
      autoCastPoolSel.value = autoCastPrefs.pool
      autoCastPoolSel.disabled = !autoCastPrefs.enabled
    }
    const cfg = readPluginConfig()
    const useGN = state.useGlobalNarrator !== false
    const useGU = state.useGlobalUser !== false
    const effNarrator = useGN ? (globalVoices.narratorVoice || cfg.narratorVoice) : state.narratorVoice
    const effUser = useGU ? (globalVoices.userVoice || cfg.userVoice) : state.userVoice

    if (narratorGlobalCb) narratorGlobalCb.checked = useGN
    if (narratorInput) narratorInput.value = effNarrator
    wireRevealVoiceField(narratorNameEl, narratorInput, effNarrator)
    if (narratorFavSel) {
      populateFavoriteSelect(narratorFavSel, effNarrator, (voiceId) => {
        if (state.useGlobalNarrator !== false) {
          globalVoices.narratorVoice = voiceId
          void saveGlobalVoices(globalVoices).catch(() => undefined)
        } else {
          state.narratorVoice = voiceId
          void persistState()
        }
        renderCast()
      })
    }
    if (userGlobalCb) userGlobalCb.checked = useGU
    if (userInput) userInput.value = effUser
    wireRevealVoiceField(userNameEl, userInput, effUser)
    if (userFavSel) {
      populateFavoriteSelect(userFavSel, effUser, (voiceId) => {
        if (state.useGlobalUser !== false) {
          globalVoices.userVoice = voiceId
          void saveGlobalVoices(globalVoices).catch(() => undefined)
        } else {
          state.userVoice = voiceId
          void persistState()
        }
        renderCast()
      })
    }
    const ghosts = Array.isArray(state.ghosts) ? (state.ghosts as Array<Record<string, any>>) : []
    castListEl.innerHTML = ''
    if (!state.cast.length && !ghosts.length) {
      const empty = document.createElement('div')
      empty.className = 'cv-empty'
      empty.textContent = t('ui.noCast', 'No cast yet. Click Scan Card or add a character manually.')
      castListEl.appendChild(empty)
      return
    }
    for (const member of state.cast) {
      const card = document.createElement('div')
      card.className = 'cv-card'

      const topRow = document.createElement('div')
      topRow.className = 'cv-card-row'

      const nameInput = document.createElement('input')
      nameInput.className = 'cv-input'
      nameInput.value = member.name
      nameInput.placeholder = t('ui.aliasPlaceholder', 'Name / Alias (slash-separated)')
      nameInput.addEventListener('change', () => {
        member.name = nameInput.value.trim() || member.name
        void persistState()
      })

      const delBtn = document.createElement('button')
      delBtn.className = 'cv-del-btn'
      delBtn.type = 'button'
      delBtn.textContent = '×'
      delBtn.addEventListener('click', () => {
        state.cast = state.cast.filter((m) => m.id !== member.id)
        void persistState()
        renderCast()
      })

      topRow.appendChild(nameInput)
      topRow.appendChild(delBtn)

      const voiceInput = document.createElement('input')
      voiceInput.className = 'cv-input'
      voiceInput.value = member.voice
      voiceInput.placeholder = t('ui.voicePlaceholder', 'Voice ID / name')
      voiceInput.addEventListener('change', () => {
        member.voice = voiceInput.value.trim()
        void persistState()
        renderCast()
      })

      const favSel = document.createElement('select')
      favSel.className = 'cv-input cv-select'
      populateFavoriteSelect(favSel, member.voice, (voiceId) => {
        member.voice = voiceId
        void persistState()
        renderCast()
      })

      card.appendChild(topRow)
      const nameBtn = document.createElement('button')
      nameBtn.type = 'button'
      nameBtn.className = 'cv-input'
      nameBtn.style.textAlign = 'left'
      nameBtn.style.color = '#c7d2fe'
      nameBtn.style.cursor = 'pointer'
      nameBtn.style.display = 'none'
      card.appendChild(nameBtn)
      card.appendChild(voiceInput)
      wireRevealVoiceField(nameBtn, voiceInput, member.voice)
      card.appendChild(favSel)
      castListEl.appendChild(card)
    }

    // Active temporary (ghost) voices — shown in red; double-click promotes to full cast
    for (const ghost of ghosts) {
      if (!ghost || typeof ghost.id !== 'string' || typeof ghost.voiceId !== 'string') continue
      const card = document.createElement('div')
      card.className = 'cv-card cv-card-ghost'
      card.title = t('ui.ghostHint', 'Double-click to promote to full cast')

      const displayName =
        (typeof ghost.label === 'string' && ghost.label.trim()) ||
        (Array.isArray(ghost.aliases) && ghost.aliases.length > 0 ? String(ghost.aliases[0]) : '') ||
        'Unnamed speaker'

      const topRow = document.createElement('div')
      topRow.className = 'cv-card-row'

      const nameEl = document.createElement('div')
      nameEl.className = 'cv-ghost-name'
      nameEl.textContent = displayName
      nameEl.title = t('ui.ghostHint', 'Double-click to promote to full cast')

      const promote = () => {
        const aliasList = [
          displayName,
          ...(Array.isArray(ghost.aliases) ? ghost.aliases.map((a: unknown) => String(a).trim()) : []),
        ].filter((a, i, arr) => a && arr.findIndex((x) => x.toLowerCase() === a.toLowerCase()) === i)
        const promoted: CastMember = {
          id: `manual_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          name: aliasList.join(' / '),
          voice: ghost.voiceId,
          source: 'manual',
        }
        state.cast.push(promoted)
        state.ghosts = ghosts.filter((g) => g.id !== ghost.id)
        void persistState()
        renderCast()
        tavo.utils?.toast?.(t('ui.ghostPromotedToast', `Promoted ${displayName} to full cast.`, { name: displayName }))
      }
      card.addEventListener('dblclick', promote)

      const delBtn = document.createElement('button')
      delBtn.className = 'cv-del-btn'
      delBtn.type = 'button'
      delBtn.textContent = '×'
      delBtn.addEventListener('click', (e) => {
        e.stopPropagation()
        state.ghosts = ghosts.filter((g) => g.id !== ghost.id)
        void persistState()
        renderCast()
      })

      topRow.appendChild(nameEl)
      topRow.appendChild(delBtn)
      card.appendChild(topRow)

      const voiceInput = document.createElement('input')
      voiceInput.className = 'cv-input'
      voiceInput.value = ghost.voiceId
      voiceInput.addEventListener('change', () => {
        ghost.voiceId = voiceInput.value.trim()
        void persistState()
        renderCast()
      })

      const nameBtn = document.createElement('button')
      nameBtn.type = 'button'
      nameBtn.className = 'cv-input'
      nameBtn.style.textAlign = 'left'
      nameBtn.style.color = '#fca5a5'
      nameBtn.style.cursor = 'pointer'
      nameBtn.style.display = 'none'

      card.appendChild(nameBtn)
      card.appendChild(voiceInput)
      wireRevealVoiceField(nameBtn, voiceInput, ghost.voiceId)
      castListEl.appendChild(card)
    }
  }

  const renderCatalog = () => {
    if (!catListEl) return
    if (catToolbar) catToolbar.style.display = catalogMode === 'browse' ? '' : 'none'
    if (catFavToolbar) catFavToolbar.style.display = catalogMode === 'favs' ? 'flex' : 'none'
    if (catFavToolbar) catFavToolbar.style.flexDirection = 'column'
    catListEl.innerHTML = ''
    const items = catalogMode === 'favs'
      ? favoriteVoices.filter((v) => {
          if (favGenderFilter === 'all') return true
          return inferVoiceGender(v) === favGenderFilter
        })
      : catalogResults
    if (catPager) {
      const showPager = catalogMode === 'browse' && items.length > 0
      catPager.style.display = showPager ? 'flex' : 'none'
      if (catPrevBtn) catPrevBtn.disabled = catalogPage <= 1
      if (catNextBtn) catNextBtn.disabled = !catalogHasMore
      if (catPageInfo) {
        catPageInfo.textContent = catalogTotal > 0
          ? `Page ${catalogPage} · ${catalogTotal} total`
          : `Page ${catalogPage}`
      }
    }
    if (!items.length) {
      const empty = document.createElement('div')
      empty.className = 'cv-empty'
      empty.textContent = catalogMode === 'favs'
        ? t('ui.noFavoriteVoices', 'No favorite voices saved yet.')
        : t('ui.noCatalog', 'Enter your Fish Audio API key and click Search to browse the community library.')
      catListEl.appendChild(empty)
      return
    }

    for (const v of items) {
      const card = document.createElement('div')
      card.className = 'cv-card'

      const top = document.createElement('div')
      top.className = 'cv-card-row'

      const title = document.createElement('div')
      title.className = 'cv-card-title'
      title.textContent = v.name
      title.title = `${v.name} (${v.id})`

      const isFav = favoriteVoices.some((f) => f.id === v.id)
      const favBtn = document.createElement('button')
      favBtn.type = 'button'
      favBtn.className = `cv-mini-btn${isFav ? ' is-fav' : ''}`
      favBtn.textContent = isFav ? '★' : '☆'
      favBtn.addEventListener('click', () => {
        if (isFav) {
          favoriteVoices = favoriteVoices.filter((f) => f.id !== v.id)
        } else {
          favoriteVoices.unshift({ ...v, gender: inferVoiceGender(v) })
        }
        void saveFavoriteVoices(favoriteVoices).catch(() => undefined)
        renderCatalog()
        renderCast()
      })

      top.appendChild(title)
      if (v.previewUrl) {
        const playBtn = document.createElement('button')
        playBtn.type = 'button'
        playBtn.className = 'cv-mini-btn'
        playBtn.textContent = '▶'
        playBtn.addEventListener('click', () => {
          void soundPlayer.playUrl(v.previewUrl!, -Math.abs(hashCode(v.id)), 0.85, false).catch((err) => {
            pushDebug(`Voice preview failed: ${err instanceof Error ? err.message : String(err)}`)
          })
        })
        top.appendChild(playBtn)
      }
      top.appendChild(favBtn)

      card.appendChild(top)

      const statsParts = [
        v.author ? `by ${v.author}` : '',
        v.language || '',
        typeof v.likeCount === 'number' ? `♥ ${v.likeCount}` : '',
        typeof v.taskCount === 'number' ? `▶ ${v.taskCount}` : '',
      ].filter(Boolean)
      const meta = document.createElement('div')
      meta.className = 'cv-card-meta'
      meta.textContent = statsParts.join(' · ') || v.id
      card.appendChild(meta)

      if (v.description) {
        const desc = document.createElement('div')
        desc.className = 'cv-card-desc'
        desc.textContent = v.description
        card.appendChild(desc)
      }

      if (v.tags && v.tags.length > 0) {
        const tagsWrap = document.createElement('div')
        tagsWrap.className = 'cv-tags'
        for (const tag of v.tags.slice(0, 6)) {
          const chip = document.createElement('span')
          chip.className = 'cv-tag'
          chip.textContent = tag
          tagsWrap.appendChild(chip)
        }
        card.appendChild(tagsWrap)
      }

      const assignSel = document.createElement('select')
      assignSel.className = 'cv-input cv-select'
      const placeholderOpt = document.createElement('option')
      placeholderOpt.value = ''
      placeholderOpt.textContent = t('ui.assignTo', 'Assign to...')
      assignSel.appendChild(placeholderOpt)

      const narOpt = document.createElement('option')
      narOpt.value = '__narrator__'
      narOpt.textContent = t('ui.narratorLabel', 'Narrator')
      assignSel.appendChild(narOpt)

      const userOpt = document.createElement('option')
      userOpt.value = '__user__'
      userOpt.textContent = t('ui.userLabel', 'User')
      assignSel.appendChild(userOpt)

      for (const m of state.cast) {
        const opt = document.createElement('option')
        opt.value = m.id
        opt.textContent = m.name
        assignSel.appendChild(opt)
      }

      assignSel.addEventListener('change', () => {
        const target = assignSel.value
        if (!target) return
        rememberVoiceName(v.id, v.name)
        if (target === '__narrator__') {
          if (state.useGlobalNarrator !== false) {
            globalVoices.narratorVoice = v.id
            void saveGlobalVoices(globalVoices).catch(() => undefined)
          } else {
            state.narratorVoice = v.id
            void persistState()
          }
          renderCast()
          tavo.utils?.toast?.(t('ui.assignedToast', `Assigned ${v.name} to Narrator.`, {
            voice: v.name,
            target: t('ui.narratorLabel', 'Narrator'),
          }))
        } else if (target === '__user__') {
          if (state.useGlobalUser !== false) {
            globalVoices.userVoice = v.id
            void saveGlobalVoices(globalVoices).catch(() => undefined)
          } else {
            state.userVoice = v.id
            void persistState()
          }
          renderCast()
          tavo.utils?.toast?.(t('ui.assignedToast', `Assigned ${v.name} to User.`, {
            voice: v.name,
            target: t('ui.userLabel', 'User'),
          }))
        } else {
          const member = state.cast.find((m) => m.id === target)
          if (member) {
            member.voice = v.id
            void persistState()
            renderCast()
            tavo.utils?.toast?.(t('ui.assignedToast', `Assigned ${v.name} to ${member.name}.`, {
              voice: v.name,
              target: member.name,
            }))
          }
        }
        assignSel.value = ''
      })

      if (catalogMode === 'favs') {
        const editToggle = document.createElement('button')
        editToggle.type = 'button'
        editToggle.className = 'cv-mini-btn'
        editToggle.textContent = t('ui.edit', 'Edit')
        const isEditing = editingFavIds.has(v.id)
        editToggle.addEventListener('click', () => {
          if (editingFavIds.has(v.id)) editingFavIds.delete(v.id)
          else editingFavIds.add(v.id)
          renderCatalog()
        })
        top.appendChild(editToggle)

        if (isEditing) {
          const editBox = document.createElement('div')
          editBox.className = 'cv-list'

          const eName = document.createElement('input')
          eName.className = 'cv-input'
          eName.maxLength = 128
          eName.value = v.name
          eName.placeholder = t('ui.favNamePlaceholder', 'Name (optional)')

          const eId = document.createElement('input')
          eId.className = 'cv-input'
          eId.maxLength = 512
          eId.value = v.id
          eId.placeholder = t('ui.favIdPlaceholder', 'Voice ID (required)')

          const eRow = document.createElement('div')
          eRow.className = 'cv-controls-row'
          const eGender = document.createElement('select')
          eGender.className = 'cv-input cv-select'
          const gVal = inferVoiceGender(v)
          for (const optDef of [
            { value: '', label: t('ui.genderAny', 'Unspecified') },
            { value: 'male', label: t('ui.genderMale', 'Male') },
            { value: 'female', label: t('ui.genderFemale', 'Female') },
          ]) {
            const opt = document.createElement('option')
            opt.value = optDef.value
            opt.textContent = optDef.label
            if (optDef.value === gVal) opt.selected = true
            eGender.appendChild(opt)
          }
          const eCat = document.createElement('input')
          eCat.className = 'cv-input'
          eCat.value = v.category || ''
          eCat.placeholder = t('ui.favCategoryPlaceholder', 'Category (optional)')
          eRow.appendChild(eGender)
          eRow.appendChild(eCat)

          const eDesc = document.createElement('input')
          eDesc.className = 'cv-input'
          eDesc.maxLength = 500
          eDesc.value = v.description || ''
          eDesc.placeholder = t('ui.favDescPlaceholder', 'Description (e.g. gentle, tired)')

          const eRow2 = document.createElement('div')
          eRow2.className = 'cv-controls-row'
          const eTags = document.createElement('input')
          eTags.className = 'cv-input'
          eTags.value = (v.tags || []).join(', ')
          eTags.placeholder = t('ui.tagsPlaceholder', 'Tags (comma-separated, e.g. female, calm)')
          const eLangs = document.createElement('input')
          eLangs.className = 'cv-input'
          eLangs.value = (v.languages || (v.language ? v.language.split(',') : [])).map((x) => x.trim()).filter(Boolean).join(', ')
          eLangs.placeholder = t('ui.favLangsPlaceholder', 'Languages (e.g. en, zh)')
          eRow2.appendChild(eTags)
          eRow2.appendChild(eLangs)

          const eSave = document.createElement('button')
          eSave.type = 'button'
          eSave.className = 'cv-btn cv-btn-primary'
          eSave.textContent = t('ui.saveFavorite', 'Save Favorite')
          eSave.addEventListener('click', () => {
            const nextId = eId.value.trim()
            if (!nextId) {
              tavo.utils?.toast?.(t('ui.favIdRequired', 'Voice ID is required.'))
              eId.focus()
              return
            }
            const oldId = v.id
            v.id = nextId
            v.name = eName.value.trim() || nextId
            v.gender = eGender.value === 'male' || eGender.value === 'female' ? eGender.value : ''
            v.category = eCat.value.trim()
            v.description = eDesc.value.trim()
            v.tags = eTags.value.split(',').map((x) => x.trim()).filter(Boolean)
            v.languages = eLangs.value.split(',').map((x) => x.trim()).filter(Boolean)
            v.language = v.languages.join(', ')
            editingFavIds.delete(oldId)
            rememberVoiceName(v.id, v.name)
            void saveFavoriteVoices(favoriteVoices).catch(() => undefined)
            renderCatalog()
            renderCast()
          })

          editBox.appendChild(eName)
          editBox.appendChild(eId)
          editBox.appendChild(eRow)
          editBox.appendChild(eDesc)
          editBox.appendChild(eRow2)
          editBox.appendChild(eSave)
          card.appendChild(editBox)
        }
      }

      card.appendChild(assignSel)
      catListEl.appendChild(card)
    }
  }

  const hashCode = (str: string): number => {
    let h = 0
    for (let i = 0; i < str.length; i += 1) {
      h = (h * 31 + str.charCodeAt(i)) | 0
    }
    return h || 1
  }

  const setSoundMode = (mode: 'effects' | 'favs' | 'search') => {
    soundMode = mode
    sndEffectsTabBtn?.classList.toggle('is-active', mode === 'effects')
    sndFavsTabBtn?.classList.toggle('is-active', mode === 'favs')
    sndSearchTabBtn?.classList.toggle('is-active', mode === 'search')
    if (sndEffectsBox) sndEffectsBox.style.display = mode === 'effects' ? '' : 'none'
    if (sndLibraryBox) sndLibraryBox.style.display = mode === 'favs' ? '' : 'none'
    if (sndSearchBox) sndSearchBox.style.display = mode === 'search' ? '' : 'none'
    renderSounds()
  }

  const renderSounds = () => {
    if (!sndListEl) return
    sndListEl.innerHTML = ''
    if (soundMode === 'effects') {
      if (sndEnableEventsCb) sndEnableEventsCb.checked = soundSettings.enableEvents
      if (sndEnableAmbCb) sndEnableAmbCb.checked = soundSettings.enableAmbience
      if (sndAutoLookupCb) sndAutoLookupCb.checked = soundSettings.autoFreesound
      if (sndEvtVolInput) sndEvtVolInput.value = String(Math.round(soundSettings.eventVolume * 100))
      if (sndEvtVolVal) sndEvtVolVal.textContent = `${Math.round(soundSettings.eventVolume * 100)}%`
      if (sndAmbVolInput) sndAmbVolInput.value = String(Math.round(soundSettings.ambienceVolume * 100))
      if (sndAmbVolVal) sndAmbVolVal.textContent = `${Math.round(soundSettings.ambienceVolume * 100)}%`
      if (sndWaitInput) sndWaitInput.value = String(soundSettings.openingWaitSeconds)
      if (sndWaitVal) sndWaitVal.textContent = `${soundSettings.openingWaitSeconds}s`
      if (sndSuggestionsEl) {
        sndSuggestionsEl.innerHTML = ''
        if (lastMissingSuggestions.length > 0) {
          const hdr = document.createElement('div')
          hdr.className = 'cv-field-label'
          hdr.textContent = t('ui.missingSuggestionsLabel', 'Suggested Freesound searches:')
          sndSuggestionsEl.appendChild(hdr)
          const row = document.createElement('div')
          row.className = 'cv-tags'
          for (const sug of lastMissingSuggestions) {
            const btn = document.createElement('button')
            btn.type = 'button'
            btn.className = 'cv-mini-btn'
            btn.textContent = `${sug.kind === 'ambience' ? '🌧' : '🔔'} ${sug.query}`
            btn.addEventListener('click', () => {
              if (sndQueryInput) sndQueryInput.value = sug.query
              setSoundMode('search')
              void runSoundSearch()
            })
            row.appendChild(btn)
          }
          sndSuggestionsEl.appendChild(row)
        }
      }
      if (sndClearCacheBtn) {
        sndClearCacheBtn.textContent = `${t('ui.clearAutoCache', 'Clear Cache')} (${autoSounds.length})`
      }
      return
    }

    if (soundMode === 'favs') {
      const combined = [...favoriteSounds, ...autoSounds].filter((s) =>
        soundFilter === 'all' ? true : s.kind === soundFilter,
      )
      if (!combined.length) {
        const empty = document.createElement('div')
        empty.className = 'cv-empty'
        empty.textContent = t('ui.noFavoriteSounds', 'No saved sounds yet. Upload local audio or star a Freesound result.')
        sndListEl.appendChild(empty)
        return
      }
      for (const s of combined) {
        const vol = s.kind === 'ambience' ? soundSettings.ambienceVolume : soundSettings.eventVolume
        const card = document.createElement('div')
        card.className = 'cv-card'

        const top = document.createElement('div')
        top.className = 'cv-card-row'

        const nameInput = document.createElement('input')
        nameInput.className = 'cv-input'
        nameInput.value = s.name
        nameInput.addEventListener('change', () => {
          s.name = nameInput.value.trim() || s.name
          if (!s.autoCached) void saveFavoriteSounds(favoriteSounds).catch(() => undefined)
        })

        const playBtn = document.createElement('button')
        playBtn.type = 'button'
        playBtn.className = 'cv-mini-btn'
        playBtn.textContent = '▶'
        playBtn.addEventListener('click', () => {
          const p = s.cachedPath
            ? soundPlayer.playCached(s.cachedPath, s.id, vol, false)
            : s.previewUrl ? soundPlayer.playUrl(s.previewUrl, s.id, vol, false) : Promise.resolve()
          void p.catch((err) => pushDebug(`Sound preview failed: ${err instanceof Error ? err.message : String(err)}`))
        })

        const delBtn = document.createElement('button')
        delBtn.type = 'button'
        delBtn.className = 'cv-del-btn'
        delBtn.textContent = '×'
        delBtn.addEventListener('click', async () => {
          if (s.cachedPath) await tavo.file.delete(s.cachedPath, { scope: 'global' }).catch(() => undefined)
          if (s.autoCached) {
            autoSounds = autoSounds.filter((x) => x.id !== s.id)
            const { saveAutoSoundCache } = await import('./sound-service')
            await saveAutoSoundCache(autoSounds).catch(() => undefined)
          } else {
            favoriteSounds = favoriteSounds.filter((x) => x.id !== s.id)
            await saveFavoriteSounds(favoriteSounds).catch(() => undefined)
          }
          renderSounds()
        })

        top.appendChild(nameInput)
        top.appendChild(playBtn)
        top.appendChild(delBtn)

        const mid = document.createElement('div')
        mid.className = 'cv-card-row'

        const kindSel = document.createElement('select')
        kindSel.className = 'cv-input cv-select'
        kindSel.style.flex = '0 0 112px'
        for (const k of ['event', 'ambience'] as const) {
          const opt = document.createElement('option')
          opt.value = k
          opt.textContent = k === 'event' ? t('ui.soundKindEvent', 'Event') : t('ui.soundKindAmbience', 'Ambience')
          if (s.kind === k) opt.selected = true
          kindSel.appendChild(opt)
        }
        kindSel.addEventListener('change', () => {
          s.kind = kindSel.value === 'ambience' ? 'ambience' : 'event'
          if (!s.autoCached) void saveFavoriteSounds(favoriteSounds).catch(() => undefined)
        })

        const meta = document.createElement('div')
        meta.className = 'cv-card-meta'
        meta.style.flex = '1'
        meta.textContent = [
          `${Math.round(s.duration * 10) / 10}s`,
          s.autoCached ? t('ui.autoBadge', 'Auto') : '',
          s.cachedPath ? t('ui.cachedBadge', 'Cached') : '',
        ].filter(Boolean).join(' · ')

        mid.appendChild(kindSel)
        mid.appendChild(meta)
        if (s.autoCached) {
          const promoteBtn = document.createElement('button')
          promoteBtn.type = 'button'
          promoteBtn.className = 'cv-mini-btn is-fav'
          promoteBtn.textContent = t('ui.promoteBadge', 'Save')
          promoteBtn.addEventListener('click', async () => {
            autoSounds = autoSounds.filter((x) => x.id !== s.id)
            const promoted = { ...s, autoCached: undefined }
            delete (promoted as any).autoCached
            favoriteSounds.unshift(promoted)
            await saveFavoriteSounds(favoriteSounds).catch(() => undefined)
            const { saveAutoSoundCache } = await import('./sound-service')
            await saveAutoSoundCache(autoSounds).catch(() => undefined)
            renderSounds()
          })
          mid.appendChild(promoteBtn)
        }

        const trigInput = document.createElement('input')
        trigInput.className = 'cv-input'
        trigInput.value = (s.triggers || []).join(', ')
        trigInput.placeholder = t('ui.triggersPlaceholder', 'Triggers (comma-separated, e.g. door knock, slam)')
        trigInput.addEventListener('change', () => {
          s.triggers = trigInput.value.split(',').map((x) => x.trim()).filter(Boolean)
          if (!s.autoCached) void saveFavoriteSounds(favoriteSounds).catch(() => undefined)
        })

        card.appendChild(top)
        card.appendChild(mid)
        card.appendChild(trigInput)
        sndListEl.appendChild(card)
      }
      return
    }

    // Freesound search results
    if (!soundResults.length) {
      const empty = document.createElement('div')
      empty.className = 'cv-empty'
      empty.textContent = t('ui.noSounds', 'Enter your Freesound API key and click Search.')
      sndListEl.appendChild(empty)
      return
    }

    for (const s of soundResults) {
      const fav = favoriteSounds.find((f) => f.id === s.id)
      const selectedKind: SoundKind = fav?.kind ?? inferSoundKind(s)
      const vol = selectedKind === 'ambience' ? soundSettings.ambienceVolume : soundSettings.eventVolume
      const card = document.createElement('div')
      card.className = 'cv-card'

      const top = document.createElement('div')
      top.className = 'cv-card-row'

      const title = document.createElement('div')
      title.className = 'cv-card-title'
      title.textContent = s.name
      title.title = s.name

      const playBtn = document.createElement('button')
      playBtn.type = 'button'
      playBtn.className = 'cv-mini-btn'
      playBtn.textContent = '▶'
      playBtn.addEventListener('click', () => {
        const p = s.previewUrl ? soundPlayer.playUrl(s.previewUrl, s.id, vol, false) : Promise.resolve()
        void p.catch((err) => pushDebug(`Sound preview failed: ${err instanceof Error ? err.message : String(err)}`))
      })

      const kindSel = document.createElement('select')
      kindSel.className = 'cv-input cv-select'
      kindSel.style.flex = '0 0 96px'
      for (const k of ['event', 'ambience'] as const) {
        const opt = document.createElement('option')
        opt.value = k
        opt.textContent = k === 'event' ? t('ui.soundKindEvent', 'Event') : t('ui.soundKindAmbience', 'Ambience')
        if (selectedKind === k) opt.selected = true
        kindSel.appendChild(opt)
      }

      const favBtn = document.createElement('button')
      favBtn.type = 'button'
      favBtn.className = `cv-mini-btn${fav ? ' is-fav' : ''}`
      favBtn.textContent = fav ? '★' : '☆'
      favBtn.addEventListener('click', async () => {
        if (fav) {
          if (fav.cachedPath) await tavo.file.delete(fav.cachedPath, { scope: 'global' }).catch(() => undefined)
          favoriteSounds = favoriteSounds.filter((f) => f.id !== s.id)
          await saveFavoriteSounds(favoriteSounds).catch(() => undefined)
          renderSounds()
        } else {
          let cachedPath: string | undefined
          try {
            cachedPath = await cacheSoundPreview(s)
          } catch (err) {
            pushDebug(`Sound cache failed (saving metadata only): ${err instanceof Error ? err.message : String(err)}`)
          }
          const chosenKind: SoundKind = kindSel.value === 'ambience' ? 'ambience' : 'event'
          favoriteSounds.unshift(
            normalizeSoundAsset({
              ...s,
              kind: chosenKind,
              source: 'freesound',
              cachedPath,
              savedAt: new Date().toISOString(),
            }),
          )
          await saveFavoriteSounds(favoriteSounds).catch(() => undefined)
          renderSounds()
        }
      })

      top.appendChild(title)
      top.appendChild(playBtn)
      top.appendChild(favBtn)

      const row2 = document.createElement('div')
      row2.className = 'cv-card-row'
      row2.appendChild(kindSel)

      const meta = document.createElement('div')
      meta.className = 'cv-card-meta'
      meta.style.flex = '1'
      meta.textContent = `${Math.round(s.duration * 10) / 10}s · ${s.username}`
      row2.appendChild(meta)

      card.appendChild(top)
      card.appendChild(row2)
      sndListEl.appendChild(card)
    }
  }

  const runCatalogSearch = async (page = 1) => {
    if (!catSearchBtn) return
    catSearchBtn.disabled = true
    catSearchBtn.textContent = t('ui.searching', 'Searching...')
    try {
      if (autoCastToggle) autoCastToggle.checked = autoCastPrefs.enabled
    if (autoCastPoolSel) {
      autoCastPoolSel.value = autoCastPrefs.pool
      autoCastPoolSel.disabled = !autoCastPrefs.enabled
    }
    const cfg = readPluginConfig()
      const key = (catKeyInput?.value?.trim() || (cfg.provider === 'fish' ? cfg.apiKey : '')).trim()
      if (catKeyInput?.value?.trim()) {
        await saveFishApiKey(catKeyInput.value.trim()).catch(() => undefined)
      }
      const tags = (catTagsInput?.value || '')
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean)
      const sortRaw = catSortSel?.value || 'score'
      const sortBy = sortRaw === 'task_count' || sortRaw === 'created_at' ? sortRaw : 'score'
      const res = await searchFishCommunityCatalog(
        key,
        {
          title: catQueryInput?.value || '',
          tags,
          language: catLangSel?.value || '',
          sortBy,
          pageNumber: page,
          pageSize: 20,
        },
        cfg.provider === 'fish' ? cfg.baseUrl : '',
      )
      catalogResults = res.items
      catalogPage = res.pageNumber
      catalogTotal = res.total
      catalogHasMore = res.hasMore
      catalogMode = 'browse'
      catBrowseBtn?.classList.add('is-active')
      catFavsBtn?.classList.remove('is-active')
      renderCatalog()
      pushDebug(`Fish catalog page ${catalogPage}: ${catalogResults.length}/${catalogTotal} voice(s).`)
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      pushDebug(`Catalog search failed: ${msg}`)
      tavo.utils?.toast?.(msg)
    } finally {
      catSearchBtn.disabled = false
      catSearchBtn.textContent = t('ui.search', 'Search')
    }
  }

  const runSoundSearch = async () => {
    if (!sndSearchBtn) return
    sndSearchBtn.disabled = true
    sndSearchBtn.textContent = t('ui.searching', 'Searching...')
    try {
      const key = sndKeyInput?.value?.trim() || ''
      await saveFreesoundKey(key)
      soundResults = await searchFreesound(sndQueryInput?.value || '', key)
      setSoundMode('search')
      pushDebug(`Freesound search: ${soundResults.length} sound(s).`)
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      pushDebug(`Freesound search failed: ${msg}`)
      tavo.utils?.toast?.(msg)
    } finally {
      sndSearchBtn.disabled = false
      sndSearchBtn.textContent = t('ui.search', 'Search')
    }
  }

  const renderSaved = () => {
    if (!savedListEl) return
    savedListEl.innerHTML = ''
    if (!saved.length) {
      const empty = document.createElement('div')
      empty.className = 'cv-empty'
      empty.textContent = t(
        'ui.noSaved',
        'No saved recordings yet. Enable Save completed WAV recordings in plugin settings.',
      )
      savedListEl.appendChild(empty)
      return
    }
    for (const entry of saved) {
      const card = document.createElement('div')
      card.className = 'cv-card'

      const row = document.createElement('div')
      row.className = 'cv-card-row'

      const label = document.createElement('div')
      label.style.flex = '1'
      label.style.fontSize = '11.5px'
      label.textContent = t('ui.savedItemMeta', `Msg ${entry.messageId} · ${entry.durationSeconds}s · ${Math.round(entry.bytes / 1024)} KB`, {
        id: entry.messageId,
        duration: entry.durationSeconds,
        size: Math.round(entry.bytes / 1024),
      })

      const playBtn = document.createElement('button')
      playBtn.className = 'cv-btn'
      playBtn.style.flex = '0 0 auto'
      playBtn.textContent = '▶'
      playBtn.addEventListener('click', () => {
        void player.unlock()
        void player.playSavedFile(entry.filePath, renderProgress)
      })

      const delBtn = document.createElement('button')
      delBtn.className = 'cv-del-btn'
      delBtn.textContent = '×'
      delBtn.addEventListener('click', async () => {
        await tavo.file.delete(entry.filePath, { scope: 'global' }).catch(() => undefined)
        saved = saved.filter((e) => e.id !== entry.id)
        await saveSavedRecordings(saved).catch(() => undefined)
        renderSaved()
      })

      row.appendChild(label)
      row.appendChild(playBtn)
      row.appendChild(delBtn)
      card.appendChild(row)
      if (entry.attributions && entry.attributions.length > 0) {
        const attr = document.createElement('div')
        attr.className = 'cv-card-meta'
        attr.textContent = `SFX: ${entry.attributions.join(' · ')}`
        card.appendChild(attr)
      }
      savedListEl.appendChild(card)
    }
  }

  const renderDebug = () => {
    if (!debugListEl) return
    debugListEl.innerHTML = ''
    if (!debugEntries.length) {
      const empty = document.createElement('div')
      empty.className = 'cv-empty'
      empty.textContent = t('ui.noDebug', 'No debug entries yet.')
      debugListEl.appendChild(empty)
      return
    }
    for (const line of debugEntries) {
      const el = document.createElement('div')
      el.className = 'cv-debug-item'
      el.textContent = line
      debugListEl.appendChild(el)
    }
  }

  const setOpen = (open: boolean) => {
    root.dataset.open = open ? 'true' : 'false'
    if (open) {
      updateTranslations()
      void refreshSaved()
    }
  }

  const switchTab = (name: string) => {
    root.querySelectorAll<HTMLButtonElement>('.cv-tab').forEach((btn) => {
      btn.classList.toggle('is-active', btn.dataset.tab === name)
    })
    root.querySelectorAll<HTMLElement>('.cv-pane').forEach((pane) => {
      pane.classList.toggle('is-active', pane.dataset.pane === name)
    })
    if (name === 'saved') void refreshSaved()
  }

  const refreshSaved = async () => {
    saved = await loadSavedRecordings()
    renderSaved()
  }

  const refreshChatState = async () => {
    try {
      const chat = await tavo.chat.current()
      activeChatId = chat?.id != null ? String(chat.id) : ''
    } catch {
      activeChatId = ''
    }
    state = await loadChatState()
    renderCast()
  }

  const getLatestMessage = async () => {
    if (tavo.message.find) {
      const list = await tavo.message.find({ limit: 10 }).catch(() => [])
      for (let i = list.length - 1; i >= 0; i -= 1) {
        const m = list[i]
        if (!m?.is_user && !m?.isUser && m?.role !== 'user') return m
      }
      if (list.length) return list[list.length - 1]
    }
    return await tavo.message.current().catch(() => null)
  }

  const playMessageById = async (chatId: string, messageId: string, fromAutoplay = false) => {
    if (autoCastToggle) autoCastToggle.checked = autoCastPrefs.enabled
    if (autoCastPoolSel) {
      autoCastPoolSel.value = autoCastPrefs.pool
      autoCastPoolSel.disabled = !autoCastPrefs.enabled
    }
    const cfg = readPluginConfig()
    if (!cfg.enabled) return
    if (!fromAutoplay) await player.unlock()

    if (autoCastPrefs.enabled) {
      await executeAutoCast(true)
    }

    renderProgress({
      status: 'synthesizing',
      messageId,
      currentSegment: 0,
      totalSegments: 0,
      detail: t('ui.attributing', 'Attributing speakers...'),
    })

    const msg =
      messageId
        ? await tavo.message.get(messageId).catch(() => null)
        : await getLatestMessage()

    const rawText = extractMessageText(msg)
    if (!rawText) {
      renderProgress({
        status: 'error',
        messageId,
        currentSegment: 0,
        totalSegments: 0,
        detail: t('ui.noMessageText', 'No message text found.'),
      })
      return
    }

    const effectiveChatId = chatId || activeChatId || 'chat'
    const effectiveMessageId = String(msg?.id ?? messageId ?? 'latest')
    const isUserMessage = Boolean(msg?.is_user || msg?.isUser || msg?.role === 'user')
    let previousMessages: Array<{ id: string; text: string; role?: 'user' | 'assistant' }> = []
    let assistantMessageIds: string[] = []
    if (tavo.message.find) {
      const recent = await tavo.message.find({ limit: 30 }).catch(() => [])
      assistantMessageIds = recent
        .filter((m) => !m?.is_user && !m?.isUser && m?.role !== 'user')
        .map((m) => String(m.id ?? ''))
        .filter(Boolean)
      previousMessages = recent
        .filter((m) => String(m?.id ?? '') !== effectiveMessageId)
        .slice(-6)
        .map((m) => ({
          id: String(m.id ?? ''),
          text: extractMessageText(m),
          role: (m.is_user || m.isUser || m.role === 'user') ? 'user' as const : 'assistant' as const,
        }))
        .filter((m) => m.text.trim().length > 0)
    }

    const effectiveState: ChatVoiceState = {
      ...state,
      narratorVoice: state.useGlobalNarrator !== false ? (globalVoices.narratorVoice || cfg.narratorVoice) : state.narratorVoice,
      userVoice: state.useGlobalUser !== false ? (globalVoices.userVoice || cfg.userVoice) : state.userVoice,
    }
    const ghostPool = favoriteVoices.length > 0
      ? favoriteVoices
      : catalogResults
    const prepared = await prepareMessageForPlayback(
      rawText,
      effectiveState,
      cfg,
      (m) => {
        if (cfg.debugLog) pushDebug(m)
      },
      {
        isUserMessage,
        messageId: effectiveMessageId,
        assistantMessageIds,
        previousMessages,
        autoCastUnnamed: autoCastPrefs.enabled,
        voicePool: ghostPool,
        ghostLifetime: 10,
      },
    )
    if (prepared.updatedGhosts) {
      state.ghosts = prepared.updatedGhosts
      void persistState()
    }
    if (prepared.voiceNames && Object.keys(prepared.voiceNames).length > 0) {
      voiceNameMap = { ...voiceNameMap, ...prepared.voiceNames }
      void saveVoiceNameMap(voiceNameMap).catch(() => undefined)
    }

    if (cfg.debugLog) {
      for (const d of prepared.debug) {
        pushDebug(`[${d.source}] ${d.speaker} (${d.voice || 'default'}): ${d.preview}`)
      }
    }

    // Optional scene-aware SFX plan (events between clips + continuous looping ambience)
    let sfxPlan = undefined
    if (soundSettings.enableEvents || soundSettings.enableAmbience) {
      const library = [...favoriteSounds, ...autoSounds]
      const plan = await planSceneSoundCues({
        rawMessage: rawText,
        segmentTexts: prepared.segments.map((s) => s.text),
        library,
        settings: soundSettings,
        freesoundKey: sndKeyInput?.value || '',
        useJev: cfg.useJevDecisions,
        onLog: (m) => { if (cfg.debugLog) pushDebug(m) },
      })
      lastMissingSuggestions = plan.missing
      if (soundMode === 'effects') renderSounds()
      if (soundSettings.autoFreesound) {
        autoSounds = await loadAutoSoundCache()
      }
      const assetMap = new Map([...favoriteSounds, ...autoSounds].map((s) => [s.assetId, s]))
      sfxPlan = { cues: plan.cues, assets: assetMap, settings: soundSettings }
    }

    await player.playSegments({
      chatId: effectiveChatId,
      messageId: effectiveMessageId,
      segments: prepared.segments,
      config: cfg,
      sfxPlan,
      onProgress: (p) => {
        renderProgress(p)
        if (p.status === 'idle' && cfg.saveAudio) {
          void refreshSaved()
        }
      },
      onLog: (m) => pushDebug(m),
    })
  }

  const executeAutoCast = async (silent = false) => {
    if (autoCastToggle) autoCastToggle.checked = autoCastPrefs.enabled
    if (autoCastPoolSel) {
      autoCastPoolSel.value = autoCastPrefs.pool
      autoCastPoolSel.disabled = !autoCastPrefs.enabled
    }
    const cfg = readPluginConfig()
    if (autoCastBtn && !silent) {
      autoCastBtn.disabled = true
      autoCastBtn.textContent = t('ui.autoCasting', 'Casting...')
    }
    try {
      const result = await runAutoVoiceCasting({
        state,
        globalVoices,
        favoriteVoices,
        config: { ...cfg, autoVoiceCasting: autoCastPrefs.enabled, autoVoiceCastingPool: autoCastPrefs.pool },
        fishApiKey: catKeyInput?.value || '',
        onLog: (m) => pushDebug(m),
      })
      const entries = Object.entries(result.assignments)
      if (!entries.length) {
        if (!silent) {
          tavo.utils?.toast?.(t('ui.autoCastNoneToast', 'No missing voices or no unused voices available in the selected pool.'))
        }
        return
      }
      if (result.voiceNames && Object.keys(result.voiceNames).length > 0) {
        voiceNameMap = { ...voiceNameMap, ...result.voiceNames }
        void saveVoiceNameMap(voiceNameMap).catch(() => undefined)
      }
      let touchedGlobal = false
      let touchedChat = false
      for (const [key, voiceId] of entries) {
        if (key === 'narrator') {
          if (state.useGlobalNarrator !== false) {
            globalVoices.narratorVoice = voiceId
            touchedGlobal = true
          } else {
            state.narratorVoice = voiceId
            touchedChat = true
          }
        } else if (key === 'user') {
          if (state.useGlobalUser !== false) {
            globalVoices.userVoice = voiceId
            touchedGlobal = true
          } else {
            state.userVoice = voiceId
            touchedChat = true
          }
        } else {
          const member = state.cast.find((m) => m.id === key)
          if (member) {
            member.voice = voiceId
            touchedChat = true
          }
        }
      }
      if (touchedGlobal) await saveGlobalVoices(globalVoices).catch(() => undefined)
      if (touchedChat) await persistState()
      renderCast()
      if (!silent) {
        tavo.utils?.toast?.(t('ui.autoCastDoneToast', `Auto-cast assigned ${entries.length} voice(s).`, { count: entries.length }))
      }
    } finally {
      if (autoCastBtn && !silent) {
        autoCastBtn.disabled = false
        autoCastBtn.textContent = t('ui.autoCastRunNow', 'Run')
      }
    }
  }

  const runScan = async () => {
    if (scanBtn) {
      scanBtn.disabled = true
      scanBtn.textContent = t('ui.scanning', 'Scanning...')
    }
    try {
      const nextCast = await scanActiveCardCast(state.cast)
      state.cast = nextCast
      state.lastScannedAt = new Date().toISOString()
      await persistState()
      renderCast()
      pushDebug(`Scanned card cast: ${nextCast.length} member(s).`)
      tavo.utils?.toast?.(t('ui.scanSuccessToast', `Chat Voice: found ${nextCast.length} character(s).`, { count: nextCast.length }))
      if (autoCastPrefs.enabled) {
        await executeAutoCast(true)
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      pushDebug(`Card scan failed: ${msg}`)
      tavo.utils?.toast?.(t('ui.scanFailedToast', `Scan failed: ${msg}`, { error: msg }))
    } finally {
      if (scanBtn) {
        scanBtn.disabled = false
        scanBtn.textContent = t('ui.scan', 'Scan Card')
      }
    }
  }

  // ---- Draggable FAB (mouse / touch / pen, persisted & clamped) ----
  const clampFab = (pos: FabPosition): FabPosition => {
    const size = 46
    const maxLeft = Math.max(8, window.innerWidth - size - 8)
    const maxTop = Math.max(8, window.innerHeight - size - 8)
    return {
      left: Math.min(maxLeft, Math.max(8, Math.round(pos.left))),
      top: Math.min(maxTop, Math.max(8, Math.round(pos.top))),
    }
  }

  const applyFabPos = (pos: FabPosition | null) => {
    if (!pos) {
      fab.style.left = ''
      fab.style.top = ''
      fab.style.right = ''
      fab.style.bottom = ''
      return
    }
    const c = clampFab(pos)
    fab.style.left = `${c.left}px`
    fab.style.top = `${c.top}px`
    fab.style.right = 'auto'
    fab.style.bottom = 'auto'
  }

  const loadFabPos = async () => {
    try {
      const raw = (await tavo.variable.get(GLOBAL_FAB_POS_KEY, 'global')) as FabPosition | null
      if (raw && Number.isFinite(raw.left) && Number.isFinite(raw.top)) {
        applyFabPos(raw)
      }
    } catch {
      // ignore
    }
  }

  let dragActive = false
  let dragMoved = false
  let dragStartX = 0
  let dragStartY = 0
  let originLeft = 0
  let originTop = 0

  fab.addEventListener('pointerdown', (e) => {
    const rect = fab.getBoundingClientRect()
    dragActive = true
    dragMoved = false
    dragStartX = e.clientX
    dragStartY = e.clientY
    originLeft = rect.left
    originTop = rect.top
    fab.setPointerCapture(e.pointerId)
  })

  fab.addEventListener('pointermove', (e) => {
    if (!dragActive) return
    const dx = e.clientX - dragStartX
    const dy = e.clientY - dragStartY
    if (Math.hypot(dx, dy) > 5) dragMoved = true
    if (!dragMoved) return
    applyFabPos({ left: originLeft + dx, top: originTop + dy })
  })

  const endDrag = () => {
    if (!dragActive) return
    dragActive = false
    if (dragMoved) {
      const rect = fab.getBoundingClientRect()
      const savedPos = clampFab({ left: rect.left, top: rect.top })
      applyFabPos(savedPos)
      void tavo.variable.set(GLOBAL_FAB_POS_KEY, savedPos, 'global').catch(() => undefined)
    } else {
      void player.unlock()
      setOpen(root.dataset.open !== 'true')
    }
  }
  fab.addEventListener('pointerup', endDrag)
  fab.addEventListener('pointercancel', () => {
    dragActive = false
  })

  window.addEventListener('resize', () => {
    if (fab.style.left && fab.style.top) {
      applyFabPos({ left: parseFloat(fab.style.left), top: parseFloat(fab.style.top) })
    }
  })

  // ---- Wire UI controls ----
  closeBtn?.addEventListener('click', () => setOpen(false))
  resetFabBtn?.addEventListener('click', () => {
    applyFabPos(null)
    void tavo.variable.unset?.(GLOBAL_FAB_POS_KEY, 'global').catch(() => undefined)
  })

  root.querySelectorAll<HTMLButtonElement>('.cv-tab').forEach((btn) => {
    btn.addEventListener('click', () => switchTab(btn.dataset.tab || 'playback'))
  })

  playLatestBtn?.addEventListener('click', () => {
    void playMessageById(activeChatId, '', false)
  })
  stopBtn?.addEventListener('click', () => player.stop(renderProgress))
  scanBtn?.addEventListener('click', () => void runScan())
  autoCastBtn?.addEventListener('click', () => void executeAutoCast(false))
  autoCastToggle?.addEventListener('change', () => {
    autoCastPrefs.enabled = autoCastToggle.checked
    if (autoCastPoolSel) autoCastPoolSel.disabled = !autoCastPrefs.enabled
    void saveAutoCastPrefs(autoCastPrefs).catch(() => undefined)
  })
  autoCastPoolSel?.addEventListener('change', () => {
    autoCastPrefs.pool = autoCastPoolSel.value === 'community' ? 'community' : 'favorite'
    void saveAutoCastPrefs(autoCastPrefs).catch(() => undefined)
  })

  addCharBtn?.addEventListener('click', () => {
    const member: CastMember = {
      id: `manual_${Date.now()}`,
      name: t('ui.newCharacterName', 'New Character'),
      voice: '',
      source: 'manual',
    }
    state.cast.push(member)
    void persistState()
    renderCast()
  })

  narratorGlobalCb?.addEventListener('change', () => {
    state.useGlobalNarrator = narratorGlobalCb.checked
    void persistState()
    renderCast()
  })
  narratorInput?.addEventListener('change', () => {
    const val = narratorInput.value.trim()
    if (state.useGlobalNarrator !== false) {
      globalVoices.narratorVoice = val
      void saveGlobalVoices(globalVoices).catch(() => undefined)
    } else {
      state.narratorVoice = val
      void persistState()
    }
  })
  userGlobalCb?.addEventListener('change', () => {
    state.useGlobalUser = userGlobalCb.checked
    void persistState()
    renderCast()
  })
  userInput?.addEventListener('change', () => {
    const val = userInput.value.trim()
    if (state.useGlobalUser !== false) {
      globalVoices.userVoice = val
      void saveGlobalVoices(globalVoices).catch(() => undefined)
    } else {
      state.userVoice = val
      void persistState()
    }
  })

  // Catalog listeners
  catBrowseBtn?.addEventListener('click', () => {
    catalogMode = 'browse'
    catBrowseBtn.classList.add('is-active')
    catFavsBtn?.classList.remove('is-active')
    renderCatalog()
  })
  catFavsBtn?.addEventListener('click', () => {
    catalogMode = 'favs'
    catFavsBtn.classList.add('is-active')
    catBrowseBtn?.classList.remove('is-active')
    renderCatalog()
  })
  catFavGenderSel?.addEventListener('change', () => {
    const val = catFavGenderSel.value
    favGenderFilter = val === 'male' || val === 'female' ? val : 'all'
    renderCatalog()
  })
  favToggleAddBtn?.addEventListener('click', () => {
    if (!favAddForm) return
    favAddForm.style.display = favAddForm.style.display === 'none' ? '' : 'none'
  })
  favSubmitBtn?.addEventListener('click', () => {
    const id = favIdInput?.value.trim() || ''
    if (!id) {
      tavo.utils?.toast?.(t('ui.favIdRequired', 'Voice ID is required.'))
      favIdInput?.focus()
      return
    }
    const langs = (favLangsInput?.value || '').split(',').map((s) => s.trim()).filter(Boolean)
    const tags = (favTagsInput?.value || '').split(',').map((s) => s.trim()).filter(Boolean)
    const genderRaw = favGenderInput?.value || ''
    const nextVoice: CatalogVoice = {
      id,
      name: favNameInput?.value.trim() || id,
      provider: 'fish',
      gender: genderRaw === 'male' || genderRaw === 'female' ? genderRaw : '',
      category: favCategoryInput?.value.trim() || '',
      description: favDescInput?.value.trim() || '',
      tags,
      languages: langs,
      language: langs.join(', '),
    }
    favoriteVoices = favoriteVoices.filter((f) => f.id !== id)
    favoriteVoices.unshift(nextVoice)
    rememberVoiceName(nextVoice.id, nextVoice.name)
    void saveFavoriteVoices(favoriteVoices).catch(() => undefined)
    if (favNameInput) favNameInput.value = ''
    if (favIdInput) favIdInput.value = ''
    if (favCategoryInput) favCategoryInput.value = ''
    if (favDescInput) favDescInput.value = ''
    if (favTagsInput) favTagsInput.value = ''
    if (favLangsInput) favLangsInput.value = ''
    if (favAddForm) favAddForm.style.display = 'none'
    renderCatalog()
    renderCast()
  })
  catSearchBtn?.addEventListener('click', () => void runCatalogSearch(1))
  catPrevBtn?.addEventListener('click', () => {
    if (catalogPage > 1) void runCatalogSearch(catalogPage - 1)
  })
  catNextBtn?.addEventListener('click', () => {
    if (catalogHasMore) void runCatalogSearch(catalogPage + 1)
  })
  catKeyInput?.addEventListener('change', () => {
    void saveFishApiKey(catKeyInput.value).catch(() => undefined)
  })
  catQueryInput?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') void runCatalogSearch(1)
  })
  catTagsInput?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') void runCatalogSearch(1)
  })
  catSortSel?.addEventListener('change', () => {
    if (catalogResults.length > 0) void runCatalogSearch(1)
  })
  catLangSel?.addEventListener('change', () => {
    if (catalogResults.length > 0) void runCatalogSearch(1)
  })

  // Sound listeners
  sndEffectsTabBtn?.addEventListener('click', () => setSoundMode('effects'))
  sndFavsTabBtn?.addEventListener('click', () => setSoundMode('favs'))
  sndSearchTabBtn?.addEventListener('click', () => setSoundMode('search'))
  sndEnableEventsCb?.addEventListener('change', () => {
    soundSettings.enableEvents = sndEnableEventsCb.checked
    void saveSoundSettings(soundSettings).catch(() => undefined)
  })
  sndEnableAmbCb?.addEventListener('change', () => {
    soundSettings.enableAmbience = sndEnableAmbCb.checked
    void saveSoundSettings(soundSettings).catch(() => undefined)
  })
  sndAutoLookupCb?.addEventListener('change', () => {
    soundSettings.autoFreesound = sndAutoLookupCb.checked
    void saveSoundSettings(soundSettings).catch(() => undefined)
  })
  sndEvtVolInput?.addEventListener('input', () => {
    const pct = Number(sndEvtVolInput.value)
    soundSettings.eventVolume = Math.max(0, Math.min(1, pct / 100))
    if (sndEvtVolVal) sndEvtVolVal.textContent = `${pct}%`
    void saveSoundSettings(soundSettings).catch(() => undefined)
  })
  sndAmbVolInput?.addEventListener('input', () => {
    const pct = Number(sndAmbVolInput.value)
    soundSettings.ambienceVolume = Math.max(0, Math.min(1, pct / 100))
    if (sndAmbVolVal) sndAmbVolVal.textContent = `${pct}%`
    void saveSoundSettings(soundSettings).catch(() => undefined)
  })
  sndWaitInput?.addEventListener('input', () => {
    const sec = Math.max(0, Math.min(10, Math.round(Number(sndWaitInput.value) || 0)))
    soundSettings.openingWaitSeconds = sec
    if (sndWaitVal) sndWaitVal.textContent = `${sec}s`
    void saveSoundSettings(soundSettings).catch(() => undefined)
  })
  sndClearCacheBtn?.addEventListener('click', async () => {
    await clearAutoSoundCache().catch(() => undefined)
    autoSounds = []
    renderSounds()
  })
  sndUploadInput?.addEventListener('change', async () => {
    const file = sndUploadInput.files?.[0]
    sndUploadInput.value = ''
    if (!file) return
    try {
      const kind: SoundKind = sndUploadKindSel?.value === 'ambience' ? 'ambience' : 'event'
      const added = await uploadLocalSound(file, kind)
      favoriteSounds.unshift(added)
      await saveFavoriteSounds(favoriteSounds).catch(() => undefined)
      renderSounds()
      pushDebug(`Uploaded ${kind} sound: ${added.name} (${added.duration}s)`)
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      pushDebug(`Upload failed: ${msg}`)
      tavo.utils?.toast?.(msg)
    }
  })
  root.querySelectorAll<HTMLButtonElement>('[data-snd-filter]').forEach((btn) => {
    btn.addEventListener('click', () => {
      soundFilter = (btn.dataset.sndFilter as 'all' | SoundKind) || 'all'
      root.querySelectorAll<HTMLButtonElement>('[data-snd-filter]').forEach((b) => {
        b.classList.toggle('is-active', b === btn)
      })
      renderSounds()
    })
  })
  sndKeyInput?.addEventListener('change', () => {
    void saveFreesoundKey(sndKeyInput.value).catch(() => undefined)
  })
  sndSearchBtn?.addEventListener('click', () => void runSoundSearch())
  sndQueryInput?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') void runSoundSearch()
  })
  sndStopBtn?.addEventListener('click', () => soundPlayer.stop())

  // Load persisted catalog & sound preferences
  const hydrateExtras = async () => {
    if (autoCastToggle) autoCastToggle.checked = autoCastPrefs.enabled
    if (autoCastPoolSel) {
      autoCastPoolSel.value = autoCastPrefs.pool
      autoCastPoolSel.disabled = !autoCastPrefs.enabled
    }
    const cfg = readPluginConfig()
    if (catLangSel && !catLangSel.options.length) {
      for (const lang of FISH_CATALOG_LANGUAGES) {
        const opt = document.createElement('option')
        opt.value = lang.value
        opt.textContent = lang.label
        catLangSel.appendChild(opt)
      }
    }
    const savedFishKey = await loadFishApiKey()
    if (catKeyInput) {
      catKeyInput.value = savedFishKey || (cfg.provider === 'fish' ? cfg.apiKey : '')
    }
    favoriteVoices = await loadFavoriteVoices()
    voiceNameMap = await loadVoiceNameMap()
    globalVoices = await loadGlobalVoices()
    autoCastPrefs = await loadAutoCastPrefs({
      enabled: cfg.autoVoiceCasting,
      pool: cfg.autoVoiceCastingPool,
    })
    favoriteSounds = await loadFavoriteSounds()
    autoSounds = await loadAutoSoundCache()
    soundSettings = await loadSoundSettings()
    if (sndKeyInput) sndKeyInput.value = await loadFreesoundKey()
    renderCatalog()
    setSoundMode(soundMode)
    renderCast()
  }

  // ---- Wire custom events from entry.ts ----
  tavo.plugin.on('cv-open-panel', (data: { tab?: string }) => {
    setOpen(true)
    if (data?.tab) switchTab(data.tab)
  })
  tavo.plugin.on('cv-scan-cast', () => {
    setOpen(true)
    switchTab('cast')
    void runScan()
  })
  tavo.plugin.on('cv-play-message', (data: { chatId?: string; messageId?: string; autoplay?: boolean }) => {
    void playMessageById(String(data?.chatId || ''), String(data?.messageId || ''), Boolean(data?.autoplay))
  })
  tavo.plugin.on('cv-stop-playback', () => player.stop(renderProgress))
  tavo.plugin.on('cv-chat-changed', () => {
    player.stop(renderProgress)
    void refreshChatState()
  })

  tavo.plugin.i18n?.onChange?.(updateTranslations)

  // Initial load
  updateTranslations()
  void loadFabPos()
  void refreshChatState()
  void refreshSaved()
  void hydrateExtras()
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', mount, { once: true })
} else {
  mount()
}
