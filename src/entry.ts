import './tavo-types'
import { readPluginConfig } from './config'
import { translate } from './i18n'

let autoplayTimer: ReturnType<typeof setTimeout> | null = null

function clearAutoplayTimer() {
  if (autoplayTimer) {
    clearTimeout(autoplayTimer)
    autoplayTimer = null
  }
}

tavo.plugin.onSidebarAction('open-panel', () => {
  tavo.plugin.emit('cv-open-panel', { tab: 'playback' })
})

tavo.plugin.onSidebarAction('scan-cast', () => {
  tavo.plugin.emit('cv-scan-cast', {})
})

tavo.plugin.onLastMessageAction('play-last', async (payload) => {
  const cfg = readPluginConfig()
  if (!cfg.enabled) {
    tavo.utils?.toast?.(translate('ui.disabledToast', 'Chat Voice is disabled in plugin settings.'))
    return
  }
  tavo.plugin.emit('cv-play-message', {
    chatId: String(payload.chatId),
    messageId: String(payload.messageId),
    autoplay: false,
  })
})

tavo.plugin.on('chat:opened', (event) => {
  clearAutoplayTimer()
  tavo.plugin.emit('cv-chat-changed', {
    chatId: event?.chatId != null ? String(event.chatId) : '',
  })
})

tavo.plugin.on('chat:closed', () => {
  clearAutoplayTimer()
  tavo.plugin.emit('cv-stop-playback', {})
})

tavo.plugin.on('message:added', async (event) => {
  const cfg = readPluginConfig()
  if (!cfg.enabled || !cfg.autoplay) return
  const msg = event?.message
  if (!msg) return
  const isUser = Boolean(msg.is_user || msg.isUser || msg.role === 'user')
  if (isUser) return

  clearAutoplayTimer()
  const delayMs = Math.max(0, cfg.autoplayDelaySeconds) * 1000
  const payload = {
    chatId: String(event.chatId ?? ''),
    messageId: String(msg.id ?? ''),
    autoplay: true,
  }
  if (delayMs > 0) {
    autoplayTimer = setTimeout(() => {
      autoplayTimer = null
      tavo.plugin.emit('cv-play-message', payload)
    }, delayMs)
  } else {
    tavo.plugin.emit('cv-play-message', payload)
  }
})
