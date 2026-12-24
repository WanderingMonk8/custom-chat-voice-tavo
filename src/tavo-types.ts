export interface TavoMessage {
  id: number | string
  role?: string
  name?: string
  is_user?: boolean
  isUser?: boolean
  content?: string
  mes?: string
  text?: string
  createdAt?: string
  updatedAt?: string
  [key: string]: unknown
}

export interface TavoChat {
  id: number | string
  name?: string
  characterIds?: Array<number | string>
  characters?: Array<number | string | { id?: number | string; name?: string }>
  personaId?: number | string | null
  [key: string]: unknown
}

export interface TavoCharacter {
  id: number | string
  name?: string
  description?: string
  personality?: string
  scenario?: string
  first_mes?: string
  firstMessage?: string
  mes_example?: string
  exampleDialogue?: string
  data?: {
    name?: string
    description?: string
    personality?: string
    scenario?: string
    first_mes?: string
    mes_example?: string
    [key: string]: unknown
  }
  [key: string]: unknown
}

export interface TavoPersona {
  id: number | string
  name?: string
  description?: string
  [key: string]: unknown
}

export interface TavoDecisionQuestion {
  type: 'noul' | 'choice' | 'score' | 'box'
  instructions?: string | Record<string, unknown> | unknown[]
  criteria?: Record<string, string> | string[]
}

export interface TavoDecisionAnswer {
  type: 'noul' | 'choice' | 'score' | 'box' | 'refusal'
  noul?: number
  choice?: string
  score?: number
  probabilities?: Record<string, number>
  legend?: Record<string, string>
}

export interface TavoDecisionResult {
  model?: string
  answers: Record<string, TavoDecisionAnswer>
  usage?: unknown
}

export interface TavoPluginEvent {
  type: string
  pluginId: string
  at: string
  chatId?: number | string
  chat?: TavoChat
  change?: string
  message?: TavoMessage
}

export interface TavoLastMessageActionPayload {
  chatId: number | string
  messageId: number | string
  role: string
}

export interface TavoApi {
  variable: {
    get: (key: string, opts?: { scope?: 'chat' | 'global' }) => Promise<unknown>
    set: (key: string, value: unknown, opts?: { scope?: 'chat' | 'global' }) => Promise<void>
    delete?: (key: string, opts?: { scope?: 'chat' | 'global' }) => Promise<void>
  }
  message: {
    current: () => Promise<TavoMessage | null>
    get: (id: number | string) => Promise<TavoMessage | null>
    count?: () => Promise<number>
    find?: (query?: Record<string, unknown>) => Promise<TavoMessage[]>
  }
  chat: {
    current: () => Promise<TavoChat | null>
    get?: (id: number | string) => Promise<TavoChat | null>
  }
  character: {
    get: (id: number | string) => Promise<TavoCharacter | null>
    all?: () => Promise<TavoCharacter[]>
    find?: (name: string) => Promise<TavoCharacter[]>
  }
  persona?: {
    get?: (id: number | string) => Promise<TavoPersona | null>
    all?: () => Promise<TavoPersona[]>
  }
  text: {
    isAvailable: () => Promise<boolean>
    generate: (
      prompt: string,
      options?: {
        timeout?: number
        context?: boolean
        preset?: number | { id: number }
        settings?: Record<string, unknown>
      },
    ) => Promise<string>
  }
  decision?: {
    isAvailable: () => Promise<boolean>
    evaluate: (
      request: {
        state: string | Record<string, unknown> | unknown[]
        questions: Record<string, TavoDecisionQuestion>
      },
      options?: { timeout?: number },
    ) => Promise<TavoDecisionResult | null>
  }
  file: {
    save: (
      name: string,
      data: ArrayBuffer | Uint8Array | string,
      options?: { scope?: 'chat' | 'global'; encoding?: string; mimeType?: string },
    ) => Promise<{ path: string; name?: string } | string>
    load: (
      path: string,
      options?: { scope?: 'chat' | 'global'; encoding?: string },
    ) => Promise<ArrayBuffer | Uint8Array | string>
    delete: (path: string, options?: { scope?: 'chat' | 'global' }) => Promise<unknown>
    exists?: (path: string, options?: { scope?: 'chat' | 'global' }) => Promise<boolean>
  }
  utils?: {
    toast?: (message: string, opts?: Record<string, unknown>) => void
  }
  plugin: {
    config: {
      get: (key: string) => unknown
      all: () => Record<string, unknown>
    }
    on: (type: string, handler: (event: any) => void | Promise<void>) => () => void
    emit: (type: string, data?: unknown) => void
    onSidebarAction: (id: string, handler: () => void | Promise<void>) => void
    onLastMessageAction: (
      id: string,
      handler: (payload: TavoLastMessageActionPayload) => void | Promise<void>,
    ) => void
    i18n?: {
      t: (key: string, params?: Record<string, unknown>) => string
      locale?: string
      onChange?: (handler: () => void) => () => void
    }
  }
}

declare global {
  const tavo: TavoApi
}
