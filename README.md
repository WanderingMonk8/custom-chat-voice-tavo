# Chat Voice for Tavo (`.tpg` Plugin — Route B)

Multi-speaker AI roleplay TTS plugin for **Tavo**, ported from [WanderingMonk8/custom_voice](https://github.com/WanderingMonk8/custom_voice) using **Route B** (direct BYOK HTTP synthesis + Web Audio playback inside Tavo's `/chat/body/end` HTML fragment).

> Packaged plugin artifact: [`dist/custom-chat-voice-tavo.tpg`](dist/custom-chat-voice-tavo.tpg)

## What's Included

- **Automatic cast scanning**: Click **Scan Card** in the drawer (or sidebar action) to extract speaking characters and unambiguous first-name aliases via `tavo.text.generate` (chat history is never sent).
- **Manual cast management**: Add, rename (slash-separated aliases like `Scott / The sergeant`), assign voices, or delete characters per chat.
- **Speaker attribution**: Uses **Tavo Decisions API** (`tavo.decision.evaluate`, Jev-style `choice` questions) when available, with deterministic local fallback (explicit `Name:` labels, dialogue tags, quote/narration splitting, two-speaker turn alternation).
- **Direct BYOK TTS providers**:
  - OpenAI-compatible (`/audio/speech`)
  - ElevenLabs (`/v1/text-to-speech/{voiceId}`)
  - Fish Audio S2 (`/v1/tts`)
  - Google Gemini TTS (`generateContent` with `responseModalities: ["AUDIO"]`, PCM16→WAV wrapper)
- **Audio engine**:
  - Paragraph/sentence chunking (≤ 360 chars)
  - Dynamic concurrency ramp (starts at 1, respects configured max, locks to 1 on HTTP 429)
  - HTTP 429 `Retry-After` handling with cumulative wait budget
  - Silence-gated RMS volume normalization (±6 dB limits, -1 dBFS peak ceiling, per-voice rolling profile)
  - Optional local WAV recording persistence via `tavo.file.save` with global FIFO cap
- **Vocal tags**: Optional `gemini` (`[...]`), `gemini38` (`<...>`), and `fish_s2` (sentence-level cue repetition).
- **Tracker stripping**: Automatically strips HTML comments, Markdown emphasis, HTML tags, and user-configured tracker tags (supports single names, asymmetric `<open></close>`, and `<!-- A --><!-- B -->` marker pairs).
- **Draggable floating UI**: Safe-area aware floating button (mouse/touch/pen drag, click vs. drag detection, persisted position, clamped to viewport, reset button inside drawer).
- **Autoplay**: Optional autoplay on new assistant messages (`message:added`) with configurable delay.
- **Reusable Lumiverse engine modules**: Core pure TypeScript modules from `WanderingMonk8/custom_voice` are vendored under `src/engine/`.

## Route B Trade-offs & Requirements

1. **Advanced Rendering must be enabled** in Tavo for the plugin UI and scripts to run.
2. **CORS**: Tavo has no built-in CORS proxy for plugins. Direct browser `fetch()` calls to TTS endpoints must be permitted by the provider's CORS headers and platform WebView policy.
3. **API key storage**: Tavo does not expose an encrypted enclave API; BYOK API keys are stored in Tavo plugin settings.
4. **Native integration limits**:
   - Cannot hijack Tavo's built-in message TTS button or context menu — use the floating **Chat Voice** button, **Open Chat Voice** sidebar action, or the **Chat Voice** last-message action bar button.
   - Saved recordings are stored in `tavo.file.*` global storage and played back from the **Saved** tab (not attached as native swipe audio attachments).
   - Mobile background / lock-screen Web Audio playback is governed by the platform WebView rather than Tavo's native TTS background setting.

## Installation in Tavo

1. Download or build `dist/custom-chat-voice-tavo.tpg`.
2. In Tavo, open **Settings → Plugins → Import / Install** and select `custom-chat-voice-tavo.tpg`.
3. Enable **Chat Voice** and ensure **Advanced Rendering** is turned on for your chat.
4. Configure your TTS provider, API key, and default narrator voice in plugin settings.
5. Open a chat, tap the floating waveform button, go to **Cast**, and click **Scan Card**.

## Development

```bash
npm install
npm run typecheck
npm test
npm run build
npm run pack
```

Outputs:
- `dist/plugin/` — unpacked Tavo `specVersion: 2` plugin folder
- `dist/custom-chat-voice-tavo.tpg` — ready-to-import plugin archive
