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
import { describe, expect, test } from 'vitest'

import { toIntlLocale } from '@/i18n/languages'

import type { ChannelHealthSummary, ChannelModelHealth } from '../../types'
import {
  aggregateFleetErrorClusters,
  buildChannelHealthRollups,
  countMatchedTextTestTargets,
  filterAndSortHealthModels,
  formatCompactErrorCode,
  formatErrorCodeLabel,
  formatErrorFrequency,
  formatHealthLatency,
  formatHealthPercent,
  formatTimelineTick,
  getErrorCodeTone,
  getErrorCodeVariant,
  getHealthStatusMeta,
  getHeatmapTileClass,
  getLatencyToneClass,
  getPulseCellStyle,
  sortChannelHealthSummaries,
  summarizeFleetHealth,
} from '../channel-health'
import {
  buildCasesFromTemplate,
  parseImportedIqCases,
  testLocalAnswerMatch,
} from '../model-iq-presets'

function makeModel(
  overrides: Partial<ChannelModelHealth> & { model_name: string }
): ChannelModelHealth {
  return {
    configured: true,
    status: 'healthy',
    total_requests: 100,
    success_count: 100,
    error_count: 0,
    success_rate: 1,
    error_rate: 0,
    errors_per_hour: 0,
    errors_per_minute: 0,
    avg_latency_ms: 420,
    last_request_at: 1_700_000_000,
    last_error_at: 0,
    error_codes: [],
    timeline: [],
    ...overrides,
  }
}

function makeChannelSummary(
  overrides: Partial<ChannelHealthSummary> & { channel_id: number }
): ChannelHealthSummary {
  return {
    status: 'healthy',
    total_requests: 100,
    success_count: 100,
    error_count: 0,
    success_rate: 1,
    error_rate: 0,
    errors_per_hour: 0,
    errors_per_minute: 0,
    active_models: 1,
    unhealthy_models: 0,
    degraded_models: 0,
    last_error_at: 0,
    ...overrides,
  }
}

describe('channel health formatting and classification helpers', () => {
  test('classifies status metadata and error code tones accurately', () => {
    expect(getHealthStatusMeta('healthy').variant).toBe('success')
    expect(getHealthStatusMeta('degraded').variant).toBe('warning')
    expect(getHealthStatusMeta('unhealthy').variant).toBe('danger')
    expect(getHealthStatusMeta('idle').variant).toBe('neutral')

    expect(getErrorCodeVariant(429, 'rate_limit_exceeded')).toBe('amber')
    expect(getErrorCodeVariant(503, 'overloaded_error')).toBe('danger')
    expect(getErrorCodeVariant(401, 'invalid_api_key')).toBe('orange')
    expect(getErrorCodeVariant(0, 'stream_timeout')).toBe('purple')

    expect(getErrorCodeTone(429, 'rate_limit_exceeded').barClass).toContain(
      'amber'
    )
    expect(getErrorCodeTone(503, 'overloaded_error').barClass).toContain('rose')
    expect(getErrorCodeTone(0, 'stream_timeout').barClass).toContain('violet')
  })

  test('formats error labels, percentages, frequency, latency, and ticks across locales', () => {
    expect(
      formatErrorCodeLabel({
        status_code: 429,
        error_code: 'rate_limit_exceeded',
      })
    ).toBe('429 · rate_limit_exceeded')
    expect(
      formatErrorCodeLabel({ status_code: 502, error_code: 'http_502' })
    ).toBe('HTTP 502')
    expect(
      formatErrorCodeLabel({ status_code: 0, error_code: 'stream_timeout' })
    ).toBe('stream_timeout')
    expect(formatCompactErrorCode(429, 'rate_limit_exceeded')).toBe('429')
    expect(formatCompactErrorCode(0, 'stream_timeout')).toBe('stream_timeout')

    for (const rawLang of ['en', 'zhCN', 'zhTW', 'fr', 'ja', 'ru', 'vi']) {
      const locale = toIntlLocale(rawLang)
      expect(formatHealthPercent(0.954, locale)).toMatch(/95/)
      expect(formatHealthLatency(1500, locale)).toContain('s')
      expect(formatHealthLatency(320, locale)).toContain('ms')
      expect(formatTimelineTick(1_766_600_000, '24h', locale)).toMatch(
        /\d{2}:\d{2}/
      )
      expect(
        formatTimelineTick(1_766_600_000, '7d', locale).length
      ).toBeGreaterThan(5)
    }

    expect(formatErrorFrequency(12.5, 0.21, 'en-US')).toEqual({
      value: '12.5',
      unitKey: '/h',
    })
    expect(formatErrorFrequency(120, 2, 'en-US')).toEqual({
      value: '2',
      unitKey: '/min',
    })
  })

  test('summarizes fleet health totals and aggregate status', () => {
    const fleet = summarizeFleetHealth([
      makeChannelSummary({
        channel_id: 1,
        status: 'unhealthy',
        total_requests: 40,
        success_count: 20,
        error_count: 20,
      }),
      makeChannelSummary({
        channel_id: 2,
        status: 'degraded',
        total_requests: 100,
        success_count: 90,
        error_count: 10,
      }),
      makeChannelSummary({
        channel_id: 3,
        status: 'healthy',
        total_requests: 60,
        success_count: 60,
        error_count: 0,
      }),
      makeChannelSummary({
        channel_id: 4,
        status: 'idle',
        total_requests: 0,
        success_count: 0,
        error_count: 0,
      }),
    ])

    expect(fleet.totalChannels).toBe(4)
    expect(fleet.unhealthy).toBe(1)
    expect(fleet.degraded).toBe(1)
    expect(fleet.healthy).toBe(1)
    expect(fleet.idle).toBe(1)
    expect(fleet.totalRequests).toBe(200)
    expect(fleet.successCount).toBe(170)
    expect(fleet.errorCount).toBe(30)
    expect(fleet.successRate).toBeCloseTo(0.85)
    expect(fleet.status).toBe('unhealthy')
  })

  test('filters by search, status, and error code and sorts deterministically', () => {
    const models = [
      makeModel({
        model_name: 'gpt-4o',
        status: 'degraded',
        total_requests: 50,
        success_count: 45,
        error_count: 5,
        success_rate: 0.9,
        error_codes: [
          {
            key: '429:rate_limit_exceeded',
            status_code: 429,
            error_code: 'rate_limit_exceeded',
            count: 5,
            share: 1,
            errors_per_hour: 5,
            errors_per_minute: 0.08,
            last_occurred_at: 1_700_000_000,
          },
        ],
      }),
      makeModel({
        model_name: 'gpt-4o-mini',
        status: 'unhealthy',
        total_requests: 20,
        success_count: 10,
        error_count: 10,
        success_rate: 0.5,
        error_codes: [
          {
            key: '503:overloaded_error',
            status_code: 503,
            error_code: 'overloaded_error',
            count: 10,
            share: 1,
            errors_per_hour: 10,
            errors_per_minute: 0.17,
            last_occurred_at: 1_700_000_000,
          },
        ],
      }),
      makeModel({
        model_name: 'o3-mini',
        status: 'idle',
        total_requests: 0,
        success_count: 0,
        success_rate: 0,
      }),
    ]

    expect(
      filterAndSortHealthModels(models, {
        search: '',
        statusFilter: 'all',
        errorCodeKey: null,
        sortBy: 'severity',
      }).map((m) => m.model_name)
    ).toEqual(['gpt-4o-mini', 'gpt-4o', 'o3-mini'])

    expect(
      filterAndSortHealthModels(models, {
        search: 'gpt',
        statusFilter: 'all',
        errorCodeKey: '429:rate_limit_exceeded',
        sortBy: 'severity',
      }).map((m) => m.model_name)
    ).toEqual(['gpt-4o'])

    expect(
      filterAndSortHealthModels(models, {
        search: '',
        statusFilter: 'all',
        errorCodeKey: null,
        sortBy: 'success_rate_asc',
      }).map((m) => m.model_name)
    ).toEqual(['gpt-4o-mini', 'gpt-4o', 'o3-mini'])
  })

  test('counts matched scheduled text test targets across enabled groups and models', () => {
    const channels = [
      {
        id: 1,
        type: 1,
        status: 1,
        groups: ['default', 'vip'],
        test_model: 'gpt-4o-mini',
        models: ['gpt-4o', 'gpt-4o-mini'],
      },
      {
        id: 2,
        type: 14,
        status: 1,
        groups: ['claude-pro'],
        models: ['claude-sonnet-4-5', 'gpt-4o-mini'],
      },
      {
        id: 3,
        type: 1,
        status: 2,
        groups: ['vip'],
        models: ['gpt-4o-mini'],
      },
    ]

    expect(countMatchedTextTestTargets(channels, [], [])).toEqual({
      channels: 2,
      groups: 3,
      targets: 2,
    })
    expect(
      countMatchedTextTestTargets(
        channels,
        [],
        ['gpt-4o-mini', 'claude-sonnet-4-5']
      )
    ).toEqual({
      channels: 2,
      groups: 3,
      targets: 3,
    })
    expect(
      countMatchedTextTestTargets(channels, ['vip'], ['gpt-4o-mini'])
    ).toEqual({
      channels: 1,
      groups: 1,
      targets: 1,
    })
    expect(
      countMatchedTextTestTargets(channels, ['vip'], ['claude-sonnet-4-5'])
    ).toEqual({
      channels: 0,
      groups: 0,
      targets: 0,
    })
  })

  test('computes multi-stop pulse cell styles, latency tones, and channel sorting', () => {
    const emptyPulse = getPulseCellStyle({
      ts: 1,
      total_requests: 0,
      success_count: 0,
      error_count: 0,
      success_rate: 0,
    })
    expect(emptyPulse.heightPercent).toBe(28)
    expect(emptyPulse.colorClass).toContain('muted-foreground')

    expect(
      getPulseCellStyle({
        ts: 2,
        total_requests: 10,
        success_count: 10,
        error_count: 0,
        success_rate: 1,
      }).heightPercent
    ).toBe(100)

    expect(
      getPulseCellStyle({
        ts: 3,
        total_requests: 10,
        success_count: 9,
        error_count: 1,
        success_rate: 0.9,
      }).colorClass
    ).toContain('lime')

    expect(
      getPulseCellStyle({
        ts: 31,
        total_requests: 10,
        success_count: 8,
        error_count: 2,
        success_rate: 0.82,
      }).colorClass
    ).toContain('amber')

    expect(
      getPulseCellStyle({
        ts: 4,
        total_requests: 10,
        success_count: 5,
        error_count: 5,
        success_rate: 0.5,
      }).colorClass
    ).toContain('rose')

    expect(getLatencyToneClass(0)).toContain('muted')
    expect(getLatencyToneClass(600)).toContain('emerald')
    expect(getLatencyToneClass(2200)).toContain('amber')
    expect(getLatencyToneClass(6200)).toContain('rose')

    const channels = [
      makeChannelSummary({
        channel_id: 1,
        status: 'healthy',
        total_requests: 200,
        success_count: 200,
        error_count: 0,
        success_rate: 1,
        avg_latency_ms: 3500,
      }),
      makeChannelSummary({
        channel_id: 2,
        status: 'unhealthy',
        total_requests: 20,
        success_count: 10,
        error_count: 10,
        success_rate: 0.5,
        avg_latency_ms: 800,
      }),
      makeChannelSummary({
        channel_id: 3,
        status: 'degraded',
        total_requests: 100,
        success_count: 85,
        error_count: 15,
        success_rate: 0.85,
        avg_latency_ms: 1900,
      }),
    ]

    expect(
      sortChannelHealthSummaries(channels, 'severity').map((c) => c.channel_id)
    ).toEqual([2, 3, 1])
    expect(
      sortChannelHealthSummaries(channels, 'latency_desc').map(
        (c) => c.channel_id
      )
    ).toEqual([1, 3, 2])
    expect(
      sortChannelHealthSummaries(channels, 'errors_desc').map(
        (c) => c.channel_id
      )
    ).toEqual([3, 2, 1])
    expect(
      sortChannelHealthSummaries(channels, 'requests_desc').map(
        (c) => c.channel_id
      )
    ).toEqual([1, 3, 2])
  })

  test('aggregates fleet error clusters, group/provider rollups, merged timelines, and heatmap tile colors', () => {
    const fleet = [
      makeChannelSummary({
        channel_id: 1,
        channel_type: 1,
        groups: ['default', 'vip'],
        tag: 'us-east',
        status: 'unhealthy',
        total_requests: 100,
        success_count: 50,
        error_count: 50,
        success_rate: 0.5,
        avg_latency_ms: 2000,
        top_status_code: 429,
        top_error_code: 'rate_limit_exceeded',
        top_error_count: 40,
        timeline: [
          {
            ts: 100,
            total_requests: 100,
            success_count: 50,
            error_count: 50,
            success_rate: 0.5,
          },
        ],
      }),
      makeChannelSummary({
        channel_id: 2,
        channel_type: 1,
        groups: ['vip'],
        tag: 'us-east',
        status: 'healthy',
        total_requests: 100,
        success_count: 100,
        error_count: 0,
        success_rate: 1,
        avg_latency_ms: 400,
        timeline: [
          {
            ts: 100,
            total_requests: 100,
            success_count: 100,
            error_count: 0,
            success_rate: 1,
          },
        ],
      }),
      makeChannelSummary({
        channel_id: 3,
        channel_type: 14,
        groups: ['claude-pro'],
        status: 'degraded',
        total_requests: 50,
        success_count: 45,
        error_count: 5,
        success_rate: 0.9,
        avg_latency_ms: 1200,
        top_status_code: 429,
        top_error_code: 'rate_limit_exceeded',
        top_error_count: 5,
      }),
    ]

    const clusters = aggregateFleetErrorClusters(fleet)
    expect(clusters).toHaveLength(1)
    expect(clusters[0]).toMatchObject({
      key: '429:rate_limit_exceeded',
      affectedChannels: 2,
      totalErrorCount: 45,
    })

    const groupRollups = buildChannelHealthRollups(fleet, 'group', 'severity')
    expect(groupRollups.map((r) => r.key)).toEqual([
      'vip',
      'default',
      'claude-pro',
    ])
    const vip = groupRollups[0]
    expect(vip.totalChannels).toBe(2)
    expect(vip.unhealthyChannels).toBe(1)
    expect(vip.healthyChannels).toBe(1)
    expect(vip.avgLatencyMs).toBe(1200)
    expect(vip.timeline).toHaveLength(1)
    expect(vip.timeline[0].total_requests).toBe(200)
    expect(vip.timeline[0].success_rate).toBeCloseTo(0.75)

    const providerRollups = buildChannelHealthRollups(
      fleet,
      'provider',
      'severity'
    )
    expect(providerRollups.map((r) => r.key)).toEqual(['1', '14'])

    expect(
      getHeatmapTileClass({
        status: 'idle',
        total_requests: 0,
        success_rate: 0,
      })
    ).toContain('muted-foreground')
    expect(
      getHeatmapTileClass({
        status: 'healthy',
        total_requests: 50,
        success_rate: 0.99,
      })
    ).toContain('emerald')
    expect(
      getHeatmapTileClass({
        status: 'unhealthy',
        total_requests: 50,
        success_rate: 0.4,
      })
    ).toContain('rose')
  })

  test('verifies built-in IQ suite templates, local answer matching, and JSON import validation', () => {
    const suite6 = buildCasesFromTemplate('comprehensive_6')
    expect(suite6).toHaveLength(6)
    expect(suite6.reduce((acc, c) => acc + c.weight, 0)).toBe(100)

    const suite12 = buildCasesFromTemplate('hardcore_12')
    expect(suite12).toHaveLength(12)

    expect(testLocalAnswerMatch('K,N,N', 'K,N,N', 'exact').matched).toBe(true)
    expect(testLocalAnswerMatch('K,K,N', 'K,N,N', 'exact').matched).toBe(false)
    expect(
      testLocalAnswerMatch(
        '{"nums":[9,5,2],"sum":16,"ok":true}',
        '^\\{"nums":\\s*\\[9,\\s*5,\\s*2\\],\\s*"sum":\\s*16,\\s*"ok":\\s*true\\}$',
        'regex'
      ).matched
    ).toBe(true)
    expect(testLocalAnswerMatch('abc', '[invalid', 'regex').valid).toBe(false)
    expect(testLocalAnswerMatch('aaaaaaaaaaaaaaaaa!', '(a+)+$', 'regex').valid).toBe(
      false
    )
    expect(
      testLocalAnswerMatch('abc', 'a'.repeat(1001), 'regex').valid
    ).toBe(false)

    const imported = parseImportedIqCases(
      JSON.stringify([
        {
          title: 'My Custom Logic',
          category: 'logic',
          difficulty: 'extreme',
          weight: 25,
          prompt: 'Solve X',
          expected_answer: '42',
          match_mode: 'exact',
        },
      ])
    )
    expect(imported.error).toBeUndefined()
    expect(imported.cases).toHaveLength(1)
    expect(imported.cases[0].weight).toBe(25)
    expect(parseImportedIqCases('not-json').error).toBeDefined()
    expect(parseImportedIqCases('x'.repeat(1024 * 1024 + 8)).error).toBeDefined()
  })
})
