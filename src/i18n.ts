import enCatalog from '../plugin/locales/en.json'
import zhCNCatalog from '../plugin/locales/zh-CN.json'
import { readPluginConfig, type UiLanguage } from './config'

type Catalog = Record<string, unknown>

const catalogs: Record<'en' | 'zh-CN', Catalog> = {
  en: enCatalog as Catalog,
  'zh-CN': zhCNCatalog as Catalog,
}

function lookupPath(catalog: Catalog, key: string): string | undefined {
  const parts = key.split('.')
  let cur: unknown = catalog
  for (const part of parts) {
    if (!cur || typeof cur !== 'object' || !(part in cur)) return undefined
    cur = (cur as Record<string, unknown>)[part]
  }
  return typeof cur === 'string' ? cur : undefined
}

function interpolate(template: string, params?: Record<string, string | number>): string {
  if (!params) return template
  return template.replace(/\{(\w+)\}/g, (match, name) =>
    Object.prototype.hasOwnProperty.call(params, name) ? String(params[name]) : match,
  )
}

export function resolveActiveLocale(setting: UiLanguage): 'en' | 'zh-CN' {
  if (setting === 'en' || setting === 'zh-CN') return setting
  const sys = String(tavo.plugin.i18n?.locale || '').toLowerCase()
  if (sys.startsWith('zh')) return 'zh-CN'
  return 'en'
}

export function translate(
  key: string,
  fallback: string,
  params?: Record<string, string | number>,
  overrideLanguage?: UiLanguage,
): string {
  const pref = overrideLanguage ?? readPluginConfig().uiLanguage
  if (pref === 'system') {
    try {
      const val = tavo.plugin.i18n?.t(key, params)
      if (typeof val === 'string' && val && val !== key) return interpolate(val, params)
    } catch {
      // Fall through to bundled catalog lookup.
    }
  }
  const locale = resolveActiveLocale(pref)
  const fromCatalog = lookupPath(catalogs[locale], key) ?? lookupPath(catalogs.en, key)
  return interpolate(fromCatalog ?? fallback, params)
}
