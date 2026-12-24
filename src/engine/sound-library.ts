export interface FavoriteSound {
  id: string
  name: string
  description: string
  tags: string[]
  kind: 'event' | 'ambience'
  duration: number
  source?: string
  license?: string
  username?: string
  url?: string
}
