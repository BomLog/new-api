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
import { describe, expect, it } from 'vitest'

import {
  buildCCSwitchURL,
  buildMagpieImportURLs,
  isLocalHost,
  isPublicHttpsUrl,
  isValidHttpUrl,
  MAGPIE_PROTOCOLS,
  normalizeApiRootUrl,
  normalizeTokenKey,
  slugifyMagpieId,
  truncateUtf8Bytes,
  validateMagpieBaseUrl,
} from '../import-links'

describe('normalizeApiRootUrl', () => {
  it.each([
    ['https://api.example.com/', 'https://api.example.com'],
    ['https://api.example.com/v1', 'https://api.example.com'],
    ['https://api.example.com/v1/', 'https://api.example.com'],
    ['https://api.example.com/v1beta/', 'https://api.example.com'],
    [
      'https://asia.example.com/gateway/v1/',
      'https://asia.example.com/gateway',
    ],
    ['https://api.example.com/proxy/', 'https://api.example.com/proxy'],
    ['', ''],
  ])('normalizes %s -> %s', (input, expected) => {
    expect(normalizeApiRootUrl(input)).toBe(expected)
  })
})

describe('URL validation helpers', () => {
  it('validates HTTP/HTTPS URLs without embedded credentials', () => {
    expect(isValidHttpUrl('https://api.example.com')).toBe(true)
    expect(isValidHttpUrl('http://localhost:3000')).toBe(true)
    expect(isValidHttpUrl('ftp://api.example.com')).toBe(false)
    expect(isValidHttpUrl('https://user:pass@api.example.com')).toBe(false)
    expect(isValidHttpUrl('not-a-url')).toBe(false)
  })

  it('distinguishes local/private hosts from public domains', () => {
    expect(isLocalHost('localhost')).toBe(true)
    expect(isLocalHost('gateway.local')).toBe(true)
    expect(isLocalHost('127.0.0.1')).toBe(true)
    expect(isLocalHost('10.0.0.5')).toBe(true)
    expect(isLocalHost('172.16.0.1')).toBe(true)
    expect(isLocalHost('192.168.1.10')).toBe(true)
    expect(isLocalHost('[::1]')).toBe(true)
    expect(isLocalHost('fd00::1')).toBe(true)
    expect(isLocalHost('fc.example.com')).toBe(false)
    expect(isLocalHost('fd.ai')).toBe(false)
    expect(isLocalHost('api.example.com')).toBe(false)
  })

  it('validates Magpie base URL rules (HTTPS required except local/LAN hosts)', () => {
    expect(validateMagpieBaseUrl('https://api.example.com/v1')).toEqual({
      valid: true,
    })
    expect(validateMagpieBaseUrl('http://localhost:3000')).toEqual({
      valid: true,
    })
    expect(validateMagpieBaseUrl('http://127.0.0.1:8080')).toEqual({
      valid: true,
    })
    expect(validateMagpieBaseUrl('http://192.168.1.20:3000')).toEqual({
      valid: true,
    })
    expect(validateMagpieBaseUrl('http://api.example.com')).toEqual({
      valid: false,
      reason: 'https_required',
    })
    expect(validateMagpieBaseUrl('http://fc.example.com')).toEqual({
      valid: false,
      reason: 'https_required',
    })
    expect(validateMagpieBaseUrl('https://api.example.com?foo=1')).toEqual({
      valid: false,
      reason: 'invalid',
    })
    expect(validateMagpieBaseUrl('https://api.example.com#frag')).toEqual({
      valid: false,
      reason: 'invalid',
    })
  })

  it('accepts only public HTTPS URLs for Magpie icon', () => {
    expect(isPublicHttpsUrl('https://cdn.example.com/logo.png')).toBe(true)
    expect(isPublicHttpsUrl('https://fc.example.com/logo.png')).toBe(true)
    expect(isPublicHttpsUrl('http://cdn.example.com/logo.png')).toBe(false)
    expect(isPublicHttpsUrl('https://localhost/logo.png')).toBe(false)
    expect(isPublicHttpsUrl('https://192.168.1.10/logo.png')).toBe(false)
    expect(isPublicHttpsUrl('/logo.png')).toBe(false)
  })
})

describe('buildCCSwitchURL', () => {
  it('builds endpoints for claude, codex, and gemini using the chosen API address', () => {
    const claudeUrl = new URL(
      buildCCSwitchURL({
        app: 'claude',
        name: 'My Claude',
        models: { model: 'claude-sonnet-4-6', haikuModel: 'claude-haiku-4-5' },
        apiKey: 'abc123',
        apiAddress: 'https://asia.example.com/v1/',
        homepage: 'https://console.example.com/',
      })
    )
    expect(claudeUrl.protocol).toBe('ccswitch:')
    expect(claudeUrl.searchParams.get('app')).toBe('claude')
    expect(claudeUrl.searchParams.get('endpoint')).toBe(
      'https://asia.example.com'
    )
    expect(claudeUrl.searchParams.get('homepage')).toBe(
      'https://console.example.com'
    )
    expect(claudeUrl.searchParams.get('apiKey')).toBe('sk-abc123')
    expect(claudeUrl.searchParams.get('model')).toBe('claude-sonnet-4-6')
    expect(claudeUrl.searchParams.get('haikuModel')).toBe('claude-haiku-4-5')

    const codexUrl = new URL(
      buildCCSwitchURL({
        app: 'codex',
        name: 'My Codex',
        models: { model: 'gpt-5.4' },
        apiKey: 'sk-already',
        apiAddress: 'https://asia.example.com/gateway/v1/',
      })
    )
    expect(codexUrl.searchParams.get('endpoint')).toBe(
      'https://asia.example.com/gateway/v1'
    )
    expect(codexUrl.searchParams.get('apiKey')).toBe('sk-already')

    const geminiUrl = new URL(
      buildCCSwitchURL({
        app: 'gemini',
        name: 'My Gemini',
        models: { model: 'gemini-2.5-pro' },
        apiKey: 'gem-key',
        apiAddress: 'https://api.example.com/v1beta',
      })
    )
    expect(geminiUrl.searchParams.get('endpoint')).toBe(
      'https://api.example.com'
    )
  })
})

describe('buildMagpieImportURLs', () => {
  it('generates both magpie:// deep link and usemagpie.ai fragment link with all 4 protocols', () => {
    const { appUrl, webUrl } = buildMagpieImportURLs({
      name: 'Acme AI',
      apiAddress: 'https://api.example.com/gateway/v1/',
      apiKey: 'test-token',
      protocols: MAGPIE_PROTOCOLS,
      website: 'https://console.example.com/',
      icon: 'https://console.example.com/logo.png',
    })

    expect(appUrl.startsWith('magpie://import?')).toBe(true)
    expect(webUrl.startsWith('https://usemagpie.ai/import#')).toBe(true)
    expect(appUrl.slice('magpie://import?'.length)).toBe(
      webUrl.slice('https://usemagpie.ai/import#'.length)
    )

    const params = new URLSearchParams(appUrl.slice('magpie://import?'.length))
    expect(params.get('name')).toBe('Acme AI')
    expect(params.get('id')).toBeNull()
    expect(params.get('chat')).toBe('https://api.example.com/gateway/v1')
    expect(params.get('responses')).toBe('https://api.example.com/gateway/v1')
    expect(params.get('anthropic')).toBe('https://api.example.com/gateway')
    expect(params.get('gemini')).toBe('https://api.example.com/gateway/v1beta')
    expect(params.get('key')).toBe('sk-test-token')
    expect(params.get('models')).toBeNull()
    expect(params.get('website')).toBe('https://console.example.com')
    expect(params.get('keys')).toBe('https://console.example.com/keys')
    expect(params.get('icon')).toBe('https://console.example.com/logo.png')
    expect(params.get('balance')).toBeNull()
  })

  it('adds a safe fallback id when name is non-ASCII or resolves to reserved "magpie"', () => {
    const zh = buildMagpieImportURLs({
      name: '公益中转站',
      apiAddress: 'https://relay.example.com',
      apiKey: 'sk-1',
      protocols: ['chat'],
    })
    const zhParams = new URLSearchParams(
      zh.appUrl.slice('magpie://import?'.length)
    )
    expect(zhParams.get('id')).toBe('relay-example-com')
    expect(zhParams.get('chat')).toBe('https://relay.example.com/v1')
    expect(zhParams.get('responses')).toBeNull()
    expect(zhParams.get('anthropic')).toBeNull()
    expect(zhParams.get('gemini')).toBeNull()

    const reserved = buildMagpieImportURLs({
      name: 'Magpie',
      apiAddress: 'https://magpie',
      apiKey: 'sk-1',
      protocols: ['anthropic'],
    })
    const reservedParams = new URLSearchParams(
      reserved.appUrl.slice('magpie://import?'.length)
    )
    expect(reservedParams.get('id')).toBe('new-api')
  })

  it('truncates long UTF-8 provider names to 80 bytes and caps models at 200 unique entries', () => {
    const longChineseName = '中'.repeat(40) // 120 UTF-8 bytes
    const models = Array.from({ length: 210 }, (_, idx) => `model-${idx}`)
    models.push('model-0', '  ')

    const { appUrl } = buildMagpieImportURLs({
      name: longChineseName,
      apiAddress: 'https://api.example.com',
      apiKey: 'sk-1',
      protocols: ['chat'],
      models,
      website: 'http://localhost:3000',
      icon: '/logo.png',
    })
    const params = new URLSearchParams(appUrl.slice('magpie://import?'.length))
    const nameValue = params.get('name') ?? ''
    expect(new TextEncoder().encode(nameValue).length).toBeLessThanOrEqual(80)
    expect(params.get('models')?.split(',')).toHaveLength(200)
    expect(params.get('website')).toBeNull()
    expect(params.get('keys')).toBeNull()
    expect(params.get('icon')).toBeNull()
  })

  it('exposes clean helper utilities', () => {
    expect(normalizeTokenKey('abc')).toBe('sk-abc')
    expect(normalizeTokenKey('sk-abc')).toBe('sk-abc')
    expect(slugifyMagpieId('My Provider_01')).toBe('my-provider-01')
    expect(truncateUtf8Bytes('abcdef', 4)).toBe('abcd')
  })
})
