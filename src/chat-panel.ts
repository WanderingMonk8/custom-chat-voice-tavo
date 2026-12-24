import './tavo-types'
import {
  GLOBAL_FAB_POS_KEY,
  loadChatState,
  loadSavedRecordings,
  readPluginConfig,
  saveChatState,
  saveSavedRecordings,
  type CastMember,
  type ChatVoiceState,
  type SavedRecordingEntry,
} from './config'
import { ChatVoiceAudioPlayer, type PlaybackProgress } from './audio-player'
import {
  extractMessageText,
  prepareMessageForPlayback,
  scanActiveCardCast,
} from './speaker-service'
import { translate } from './i18n'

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
  const narratorInput = document.getElementById('cv-narrator-voice') as HTMLInputElement | null
  const castListEl = document.getElementById('cv-cast-list')
  const savedListEl = document.getElementById('cv-saved-list')
  const debugListEl = document.getElementById('cv-debug-list')
  const speakerLabel = document.getElementById('cv-speaker-label')
  const progressCount = document.getElementById('cv-progress-count')
  const progressFill = document.getElementById('cv-progress-fill') as HTMLElement | null
  const detailEl = document.getElementById('cv-detail')

  if (!root || !fab) return

  const player = new ChatVoiceAudioPlayer()
  let state: ChatVoiceState = { narratorVoice: '', cast: [] }
  let saved: SavedRecordingEntry[] = []
  let debugEntries: string[] = []
  let activeChatId = ''
  let lastProgress: PlaybackProgress = { status: 'idle', currentSegment: 0, totalSegments: 0 }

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
    renderProgress(lastProgress)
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

  const renderCast = () => {
    if (!castListEl) return
    if (narratorInput) narratorInput.value = state.narratorVoice
    castListEl.innerHTML = ''
    if (!state.cast.length) {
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
      })

      card.appendChild(topRow)
      card.appendChild(voiceInput)
      castListEl.appendChild(card)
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
    const cfg = readPluginConfig()
    if (!cfg.enabled) return
    if (!fromAutoplay) await player.unlock()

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
    const prepared = await prepareMessageForPlayback(rawText, state, cfg, (m) => {
      if (cfg.debugLog) pushDebug(m)
    })

    if (cfg.debugLog) {
      for (const d of prepared.debug) {
        pushDebug(`[${d.source}] ${d.speaker} (${d.voice || 'default'}): ${d.preview}`)
      }
    }

    await player.playSegments({
      chatId: effectiveChatId,
      messageId: effectiveMessageId,
      segments: prepared.segments,
      config: cfg,
      onProgress: (p) => {
        renderProgress(p)
        if (p.status === 'idle' && cfg.saveAudio) {
          void refreshSaved()
        }
      },
      onLog: (m) => pushDebug(m),
    })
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
      const raw = (await tavo.variable.get(GLOBAL_FAB_POS_KEY, { scope: 'global' })) as FabPosition | null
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
      void tavo.variable.set(GLOBAL_FAB_POS_KEY, savedPos, { scope: 'global' }).catch(() => undefined)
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
    void tavo.variable.delete?.(GLOBAL_FAB_POS_KEY, { scope: 'global' }).catch(() => undefined)
  })

  root.querySelectorAll<HTMLButtonElement>('.cv-tab').forEach((btn) => {
    btn.addEventListener('click', () => switchTab(btn.dataset.tab || 'playback'))
  })

  playLatestBtn?.addEventListener('click', () => {
    void playMessageById(activeChatId, '', false)
  })
  stopBtn?.addEventListener('click', () => player.stop(renderProgress))
  scanBtn?.addEventListener('click', () => void runScan())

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

  narratorInput?.addEventListener('change', () => {
    state.narratorVoice = narratorInput.value.trim()
    void persistState()
  })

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
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', mount, { once: true })
} else {
  mount()
}
