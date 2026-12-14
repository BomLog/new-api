/*
Copyright (C) 2023-2026 QuantumNous

This program is free software: you can redistribute it and/or modify
it under the terms of the GNU Affero General Public License as
published by the Free Software Foundation, either version 3 of the
License, or (at your option) any later version.

This program is distributed in the hope that it will be useful,
but WITHOUT ANY WARRANTY; without even the implied warranty of
MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See the
GNU Affero General Public License for more details.

You should have received a copy of the GNU Affero General Public License
along with this program. If not, see <https://www.gnu.org/licenses/>.

For commercial licensing, please contact support@quantumnous.com
*/
export type MagpieProtocol = 'chat' | 'responses' | 'anthropic' | 'gemini'

export const MAGPIE_PROTOCOLS = [
  'chat',
  'responses',
  'anthropic',
  'gemini',
] as const satisfies readonly MagpieProtocol[]

const MAGPIE_MAX_NAME_BYTES = 80
const MAGPIE_MAX_MODELS = 200

/**
 * Normalize an API address into its gateway root URL without trailing slashes
 * or a trailing `/v1` / `/v1beta` suffix.
 */
export function normalizeApiRootUrl(rawUrl: string): string {
  const trimmed = rawUrl.trim().replace(/\/+$/, '')
  if (!trimmed) return ''

  try {
    const parsed = new URL(trimmed)
    const strippedPath = parsed.pathname
      .replace(/\/+$/, '')
      .replace(/\/(v1beta|v1)$/i, '')
    return `${parsed.origin}${strippedPath}`.replace(/\/+$/, '')
  } catch {
    return trimmed.replace(/\/(v1beta|v1)$/i, '').replace(/\/+$/, '')
  }
}

export function normalizeTokenKey(tokenKey: string): string {
  const trimmed = tokenKey.trim()
  if (!trimmed) return ''
  return trimmed.startsWith('sk-') ? trimmed : `sk-${trimmed}`
}

export function isValidHttpUrl(rawUrl: string): boolean {
  const trimmed = rawUrl.trim()
  if (!trimmed) return false
  try {
    const parsed = new URL(trimmed)
    return (
      (parsed.protocol === 'http:' || parsed.protocol === 'https:') &&
      Boolean(parsed.host) &&
      !parsed.username &&
      !parsed.password
    )
  } catch {
    return false
  }
}

function isPrivateOrLoopbackIPv4(hostname: string): boolean {
  const parts = hostname.split('.')
  if (parts.length !== 4) return false
  const nums = parts.map((p) => (/^\d+$/.test(p) ? Number(p) : -1))
  if (nums.some((n) => n < 0 || n > 255)) return false
  const [a, b] = nums
  if (a === 127 || a === 10) return true
  if (a === 192 && b === 168) return true
  if (a === 172 && b >= 16 && b <= 31) return true
  if (a === 169 && b === 254) return true
  return false
}

export function isLocalHost(hostname: string): boolean {
  const lower = hostname.toLowerCase().replaceAll(/^\[|\]$/g, '')
  if (!lower) return false
  if (lower === 'localhost' || lower.endsWith('.local')) return true
  if (lower === '::1' || lower === '0:0:0:0:0:0:0:1') return true
  if (/^(f[cd][0-9a-f]{2}|fe80):/i.test(lower)) {
    return true
  }
  return isPrivateOrLoopbackIPv4(lower)
}

/**
 * Validate a base URL against Magpie's `importurl.go` endpoint rules:
 * HTTPS is required except for localhost / loopback / private LAN hosts, and
 * credentials, query strings, and hash fragments are not allowed.
 */
export function validateMagpieBaseUrl(rawUrl: string): {
  valid: boolean
  reason?: 'invalid' | 'https_required'
} {
  const trimmed = rawUrl.trim()
  if (!trimmed) return { valid: false, reason: 'invalid' }
  try {
    const parsed = new URL(trimmed)
    if (
      !parsed.host ||
      parsed.username ||
      parsed.password ||
      parsed.search ||
      parsed.hash
    ) {
      return { valid: false, reason: 'invalid' }
    }
    if (parsed.protocol === 'https:') {
      return { valid: true }
    }
    if (parsed.protocol === 'http:') {
      if (isLocalHost(parsed.hostname)) {
        return { valid: true }
      }
      return { valid: false, reason: 'https_required' }
    }
    return { valid: false, reason: 'invalid' }
  } catch {
    return { valid: false, reason: 'invalid' }
  }
}

export function isPublicHttpsUrl(rawUrl: string): boolean {
  const trimmed = rawUrl.trim()
  if (!trimmed) return false
  try {
    const parsed = new URL(trimmed)
    return (
      parsed.protocol === 'https:' &&
      Boolean(parsed.host) &&
      !parsed.username &&
      !parsed.password &&
      !parsed.hash &&
      !isLocalHost(parsed.hostname)
    )
  } catch {
    return false
  }
}

export function slugifyMagpieId(value: string): string {
  return value
    .toLowerCase()
    .replaceAll(/[^a-z0-9]+/g, '-')
    .replaceAll(/^-+|-+$/g, '')
}

export function truncateUtf8Bytes(value: string, maxBytes: number): string {
  const encoder = new TextEncoder()
  if (encoder.encode(value).length <= maxBytes) return value

  let result = ''
  let bytes = 0
  for (const ch of value) {
    const chBytes = encoder.encode(ch).length
    if (bytes + chBytes > maxBytes) break
    result += ch
    bytes += chBytes
  }
  return result
}

export function buildCCSwitchURL(options: {
  app: string
  name: string
  models: Record<string, string>
  apiKey: string
  apiAddress: string
  homepage?: string
}): string {
  const rootBase = normalizeApiRootUrl(options.apiAddress)
  const endpoint = options.app === 'codex' ? `${rootBase}/v1` : rootBase
  const homepage = normalizeApiRootUrl(options.homepage || options.apiAddress)
  const params = new URLSearchParams()
  params.set('resource', 'provider')
  params.set('app', options.app)
  params.set('name', options.name)
  params.set('endpoint', endpoint)
  params.set('apiKey', normalizeTokenKey(options.apiKey))
  for (const [k, v] of Object.entries(options.models)) {
    if (v) params.set(k, v)
  }
  params.set('homepage', homepage)
  params.set('enabled', 'true')
  return `ccswitch://v1/import?${params.toString()}`
}

export function buildMagpieImportURLs(options: {
  name: string
  apiAddress: string
  apiKey: string
  protocols: readonly MagpieProtocol[]
  models?: readonly string[]
  website?: string
  icon?: string
}): { appUrl: string; webUrl: string } {
  const rootBase = normalizeApiRootUrl(options.apiAddress)
  const name = truncateUtf8Bytes(
    options.name.trim() || 'New API',
    MAGPIE_MAX_NAME_BYTES
  )
  const params = new URLSearchParams()
  params.set('name', name)

  // Magpie derives provider id from ASCII letters/digits in `name` and rejects
  // links whose derived id is empty (e.g. non-ASCII names) or "magpie".
  const derivedSlug = slugifyMagpieId(name)
  if (!derivedSlug || derivedSlug === 'magpie') {
    let hostSlug = ''
    try {
      hostSlug = slugifyMagpieId(new URL(rootBase).hostname)
    } catch {
      hostSlug = ''
    }
    const fallbackId = hostSlug && hostSlug !== 'magpie' ? hostSlug : 'new-api'
    params.set('id', fallbackId)
  }

  const protocolSet = new Set(options.protocols)
  if (protocolSet.has('chat')) {
    params.set('chat', `${rootBase}/v1`)
  }
  if (protocolSet.has('responses')) {
    params.set('responses', `${rootBase}/v1`)
  }
  if (protocolSet.has('anthropic')) {
    params.set('anthropic', rootBase)
  }
  if (protocolSet.has('gemini')) {
    params.set('gemini', `${rootBase}/v1beta`)
  }

  const normalizedKey = normalizeTokenKey(options.apiKey)
  if (normalizedKey) {
    params.set('key', normalizedKey)
  }

  const uniqueModels = [
    ...new Set((options.models ?? []).map((m) => m.trim()).filter(Boolean)),
  ].slice(0, MAGPIE_MAX_MODELS)
  if (uniqueModels.length > 0) {
    params.set('models', uniqueModels.join(','))
  }

  if (options.website) {
    try {
      const siteUrl = new URL(options.website.trim())
      if (
        siteUrl.protocol === 'https:' &&
        siteUrl.host &&
        !siteUrl.username &&
        !siteUrl.password &&
        !siteUrl.search &&
        !siteUrl.hash
      ) {
        const cleanSite = `${siteUrl.origin}${siteUrl.pathname.replace(/\/+$/, '')}`
        params.set('website', cleanSite)
        params.set('keys', `${siteUrl.origin}/keys`)
      }
    } catch {
      /* ignore invalid website URL */
    }
  }

  if (options.icon && isPublicHttpsUrl(options.icon)) {
    params.set('icon', options.icon.trim())
  }

  const encoded = params.toString()
  return {
    appUrl: `magpie://import?${encoded}`,
    webUrl: `https://usemagpie.ai/import#${encoded}`,
  }
}
