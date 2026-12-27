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
import type { StatusVariant } from '@/components/status-badge'
import type { IconBadgeTone } from '@/components/ui/icon-badge'

import type {
  ChannelHealthErrorCodeStat,
  ChannelHealthStatus,
  ChannelHealthSummary,
  ChannelHealthTextTestChannelOption,
  ChannelHealthTimelinePoint,
  ChannelHealthWindow,
  ChannelModelHealth,
} from '../types'

export const CHANNEL_HEALTH_WINDOWS: ReadonlyArray<{
  value: ChannelHealthWindow
  labelKey: string
}> = [
  { value: '15m', labelKey: 'Last 15m' },
  { value: '1h', labelKey: 'Last 1h' },
  { value: '6h', labelKey: 'Last 6h' },
  { value: 'today', labelKey: 'Today' },
  { value: '24h', labelKey: 'Last 24h' },
  { value: '7d', labelKey: 'Last 7d' },
]

export function getTextTestChannelGroups(
  channel: Pick<ChannelHealthTextTestChannelOption, 'groups'>
): string[] {
  const seen = new Set<string>()
  const groups: string[] = []
  for (const raw of channel.groups ?? []) {
    const trimmed = raw.trim()
    if (!trimmed || seen.has(trimmed)) continue
    seen.add(trimmed)
    groups.push(trimmed)
  }
  return groups.length > 0 ? groups : ['default']
}

export function countMatchedTextTestTargets(
  channels: ChannelHealthTextTestChannelOption[],
  selectedGroups: string[],
  selectedModels: string[],
  selectedChannelIds: number[] = []
): { channels: number; groups: number; targets: number } {
  const groupSet = new Set(
    selectedGroups.map((item) => item.trim()).filter((item) => item.length > 0)
  )
  const channelSet = new Set(selectedChannelIds)
  const wantedModels = selectedModels
    .map((item) => item.trim())
    .filter((item) => item.length > 0)
  const matchedGroupSet = new Set<string>()
  let matchedChannels = 0
  let totalTargets = 0

  for (const ch of channels) {
    if (ch.status !== 1) continue
    const chGroups = getTextTestChannelGroups(ch)
    if (groupSet.size > 0 && !chGroups.some((g) => groupSet.has(g))) continue
    if (channelSet.size > 0 && !channelSet.has(ch.id)) continue

    let matchedForChannel = 0
    if (wantedModels.length === 0) {
      const hasDefault = Boolean(ch.test_model?.trim() || ch.models.length > 0)
      if (hasDefault) {
        matchedForChannel = 1
      }
    } else {
      const supported = new Set(ch.models)
      for (const model of wantedModels) {
        if (supported.has(model)) {
          matchedForChannel += 1
        }
      }
    }

    if (matchedForChannel > 0) {
      matchedChannels += 1
      totalTargets += matchedForChannel
      for (const g of chGroups) {
        if (groupSet.size === 0 || groupSet.has(g)) {
          matchedGroupSet.add(g)
        }
      }
    }
  }

  return {
    channels: matchedChannels,
    groups: matchedGroupSet.size,
    targets: totalTargets,
  }
}

export type ChannelHealthModelFilter = 'all' | ChannelHealthStatus

export type ChannelHealthFleetFilter = ChannelHealthModelFilter | 'issues'

export type ChannelHealthRollupDimension = 'group' | 'provider' | 'tag'

export type ChannelHealthModelSort =
  | 'severity'
  | 'success_rate_asc'
  | 'errors_desc'
  | 'requests_desc'
  | 'name_asc'

export interface HealthStatusMeta {
  labelKey: string
  variant: StatusVariant
  barClass: string
  dotClass: string
  textClass: string
  badgeClass: string
  bannerClass: string
  iconTone: IconBadgeTone
}

export function getHealthStatusMeta(
  status: ChannelHealthStatus
): HealthStatusMeta {
  switch (status) {
    case 'healthy':
      return {
        labelKey: 'Healthy',
        variant: 'success',
        barClass: 'bg-emerald-500',
        dotClass: 'bg-emerald-500',
        textClass: 'text-emerald-600 dark:text-emerald-400',
        badgeClass:
          'border-emerald-500/25 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300',
        bannerClass: 'border-emerald-500/15 bg-emerald-500/[0.04]',
        iconTone: 'success',
      }
    case 'degraded':
      return {
        labelKey: 'Degraded',
        variant: 'warning',
        barClass: 'bg-amber-500',
        dotClass: 'bg-amber-500',
        textClass: 'text-amber-600 dark:text-amber-400',
        badgeClass:
          'border-amber-500/25 bg-amber-500/10 text-amber-700 dark:text-amber-300',
        bannerClass: 'border-amber-500/20 bg-amber-500/[0.05]',
        iconTone: 'warning',
      }
    case 'unhealthy':
      return {
        labelKey: 'Unhealthy',
        variant: 'danger',
        barClass: 'bg-rose-500',
        dotClass: 'bg-rose-500',
        textClass: 'text-rose-600 dark:text-rose-400',
        badgeClass:
          'border-rose-500/25 bg-rose-500/10 text-rose-700 dark:text-rose-300',
        bannerClass: 'border-rose-500/20 bg-rose-500/[0.05]',
        iconTone: 'destructive',
      }
    default:
      return {
        labelKey: 'No Traffic',
        variant: 'neutral',
        barClass: 'bg-muted-foreground/30',
        dotClass: 'bg-muted-foreground/50',
        textClass: 'text-muted-foreground',
        badgeClass: 'border-border/70 bg-muted/60 text-muted-foreground',
        bannerClass: 'border-border/60 bg-muted/25',
        iconTone: 'neutral',
      }
  }
}

export function getErrorCodeVariant(
  statusCode: number,
  errorCode: string
): StatusVariant {
  if (statusCode === 429 || errorCode.includes('rate_limit')) {
    return 'amber'
  }
  if (statusCode >= 500 || errorCode.includes('overloaded')) {
    return 'danger'
  }
  if (statusCode === 401 || statusCode === 403) {
    return 'orange'
  }
  if (statusCode === 404) {
    return 'warning'
  }
  if (errorCode.startsWith('stream_') || errorCode === 'empty_failure') {
    return 'purple'
  }
  return 'danger'
}

export interface ErrorCodeTone {
  badgeClass: string
  barClass: string
  dotClass: string
}

export function getErrorCodeTone(
  statusCode: number,
  errorCode: string
): ErrorCodeTone {
  const variant = getErrorCodeVariant(statusCode, errorCode)
  switch (variant) {
    case 'amber':
      return {
        badgeClass:
          'border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-300',
        barClass: 'bg-amber-500',
        dotClass: 'bg-amber-500',
      }
    case 'orange':
      return {
        badgeClass:
          'border-orange-500/30 bg-orange-500/10 text-orange-700 dark:text-orange-300',
        barClass: 'bg-orange-500',
        dotClass: 'bg-orange-500',
      }
    case 'warning':
      return {
        badgeClass:
          'border-yellow-500/30 bg-yellow-500/10 text-yellow-700 dark:text-yellow-300',
        barClass: 'bg-yellow-500',
        dotClass: 'bg-yellow-500',
      }
    case 'purple':
      return {
        badgeClass:
          'border-violet-500/30 bg-violet-500/10 text-violet-700 dark:text-violet-300',
        barClass: 'bg-violet-500',
        dotClass: 'bg-violet-500',
      }
    default:
      return {
        badgeClass:
          'border-rose-500/30 bg-rose-500/10 text-rose-700 dark:text-rose-300',
        barClass: 'bg-rose-500',
        dotClass: 'bg-rose-500',
      }
  }
}

export function formatErrorCodeLabel(
  stat: Pick<ChannelHealthErrorCodeStat, 'status_code' | 'error_code'>
): string {
  const code = stat.error_code?.trim() ?? ''
  if (stat.status_code > 0) {
    const httpDefault = `http_${stat.status_code}`
    if (!code || code === httpDefault) {
      return `HTTP ${stat.status_code}`
    }
    return `${stat.status_code} · ${code}`
  }
  return code || 'unknown_error'
}

export function formatCompactErrorCode(
  statusCode: number,
  errorCode: string
): string {
  if (statusCode > 0) {
    return `${statusCode}`
  }
  return errorCode?.trim() || 'err'
}

export function formatHealthPercent(rate: number, locale?: string): string {
  const clamped = Math.min(Math.max(rate, 0), 1)
  return new Intl.NumberFormat(locale, {
    style: 'percent',
    minimumFractionDigits: clamped === 0 || clamped === 1 ? 0 : 1,
    maximumFractionDigits: 1,
  }).format(clamped)
}

export function formatErrorFrequency(
  errorsPerHour: number,
  errorsPerMinute: number,
  locale?: string
): { value: string; unitKey: '/min' | '/h' } {
  const formatter = new Intl.NumberFormat(locale, {
    maximumFractionDigits: 2,
  })
  if (errorsPerMinute >= 1) {
    return { value: formatter.format(errorsPerMinute), unitKey: '/min' }
  }
  return { value: formatter.format(errorsPerHour), unitKey: '/h' }
}

export function formatHealthLatency(
  latencyMs: number,
  locale?: string
): string {
  if (!Number.isFinite(latencyMs) || latencyMs <= 0) {
    return '-'
  }
  if (latencyMs >= 1000) {
    const seconds = new Intl.NumberFormat(locale, {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    }).format(latencyMs / 1000)
    return `${seconds} s`
  }
  const ms = new Intl.NumberFormat(locale, {
    maximumFractionDigits: 0,
  }).format(Math.round(latencyMs))
  return `${ms} ms`
}

export function formatTimelineTick(
  ts: number,
  windowValue: ChannelHealthWindow,
  locale?: string
): string {
  if (!ts) {
    return ''
  }
  const date = new Date(ts * 1000)
  if (windowValue === '7d') {
    return new Intl.DateTimeFormat(locale, {
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).format(date)
  }
  return new Intl.DateTimeFormat(locale, {
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(date)
}

export interface FleetHealthSummary {
  totalChannels: number
  healthy: number
  degraded: number
  unhealthy: number
  idle: number
  totalRequests: number
  successCount: number
  errorCount: number
  successRate: number
  status: ChannelHealthStatus
}

export function summarizeFleetHealth(
  channels: ChannelHealthSummary[]
): FleetHealthSummary {
  let healthy = 0
  let degraded = 0
  let unhealthy = 0
  let idle = 0
  let totalRequests = 0
  let successCount = 0
  let errorCount = 0

  for (const channel of channels) {
    if (channel.status === 'healthy') {
      healthy += 1
    } else if (channel.status === 'degraded') {
      degraded += 1
    } else if (channel.status === 'unhealthy') {
      unhealthy += 1
    } else {
      idle += 1
    }
    totalRequests += channel.total_requests
    successCount += channel.success_count
    errorCount += channel.error_count
  }

  const successRate = totalRequests > 0 ? successCount / totalRequests : 0
  let status: ChannelHealthStatus = 'idle'
  if (totalRequests > 0) {
    if (unhealthy > 0 || successRate < 0.8) {
      status = 'unhealthy'
    } else if (degraded > 0 || successRate < 0.95) {
      status = 'degraded'
    } else {
      status = 'healthy'
    }
  }

  return {
    totalChannels: channels.length,
    healthy,
    degraded,
    unhealthy,
    idle,
    totalRequests,
    successCount,
    errorCount,
    successRate,
    status,
  }
}

function getStatusRank(status: ChannelHealthStatus): number {
  switch (status) {
    case 'unhealthy':
      return 0
    case 'degraded':
      return 1
    case 'healthy':
      return 2
    default:
      return 3
  }
}

export type ChannelHealthChannelSort =
  | 'severity'
  | 'success_rate_asc'
  | 'errors_desc'
  | 'latency_desc'
  | 'requests_desc'

export interface PulseCellStyle {
  colorClass: string
  heightPercent: number
}

/**
 * Multi-stop health pulse color + height encoding inspired by sub2api's
 * RelayPulseMatrix and MonitorTimeline: tall deep green = healthy, medium
 * amber/orange = degraded, rose = failing, short gray = no traffic.
 */
export function getPulseCellStyle(
  point: ChannelHealthTimelinePoint
): PulseCellStyle {
  if (point.total_requests <= 0) {
    return {
      colorClass:
        'bg-muted-foreground/22 group-hover/cell:bg-muted-foreground/38',
      heightPercent: 28,
    }
  }
  const rate = point.success_rate
  if (rate >= 0.98) {
    return {
      colorClass: 'bg-emerald-600/90 group-hover/cell:bg-emerald-600',
      heightPercent: 100,
    }
  }
  if (rate >= 0.95) {
    return {
      colorClass: 'bg-emerald-500/90 group-hover/cell:bg-emerald-500',
      heightPercent: 92,
    }
  }
  if (rate >= 0.9) {
    return {
      colorClass: 'bg-lime-500/90 group-hover/cell:bg-lime-500',
      heightPercent: 82,
    }
  }
  if (rate >= 0.8) {
    return {
      colorClass: 'bg-amber-500/90 group-hover/cell:bg-amber-500',
      heightPercent: 72,
    }
  }
  if (rate >= 0.6) {
    return {
      colorClass: 'bg-orange-500/90 group-hover/cell:bg-orange-500',
      heightPercent: 62,
    }
  }
  return {
    colorClass: 'bg-rose-500/90 group-hover/cell:bg-rose-500',
    heightPercent: 54,
  }
}

export function getSummaryChannelGroups(
  summary: Pick<ChannelHealthSummary, 'groups'>
): string[] {
  const seen = new Set<string>()
  const groups: string[] = []
  for (const raw of summary.groups ?? []) {
    const trimmed = raw.trim()
    if (!trimmed || seen.has(trimmed)) continue
    seen.add(trimmed)
    groups.push(trimmed)
  }
  return groups.length > 0 ? groups : ['default']
}

export function getSummaryTopErrorKey(
  summary: Pick<ChannelHealthSummary, 'top_status_code' | 'top_error_code'>
): string | null {
  const code = summary.top_error_code?.trim() ?? ''
  const statusCode = summary.top_status_code ?? 0
  if (!code && statusCode <= 0) {
    return null
  }
  return `${statusCode}:${code}`
}

export interface FleetErrorCluster {
  key: string
  statusCode: number
  errorCode: string
  totalErrorCount: number
  affectedChannels: number
}

export function aggregateFleetErrorClusters(
  channels: ChannelHealthSummary[],
  limit = 6
): FleetErrorCluster[] {
  const map = new Map<string, FleetErrorCluster>()
  for (const ch of channels) {
    const key = getSummaryTopErrorKey(ch)
    if (!key) continue
    const count = ch.top_error_count ?? ch.error_count
    if (count <= 0) continue
    const existing = map.get(key)
    if (existing) {
      existing.totalErrorCount += count
      existing.affectedChannels += 1
    } else {
      map.set(key, {
        key,
        statusCode: ch.top_status_code ?? 0,
        errorCode: ch.top_error_code?.trim() ?? '',
        totalErrorCount: count,
        affectedChannels: 1,
      })
    }
  }
  return [...map.values()]
    .sort((a, b) => {
      if (a.affectedChannels !== b.affectedChannels) {
        return b.affectedChannels - a.affectedChannels
      }
      if (a.totalErrorCount !== b.totalErrorCount) {
        return b.totalErrorCount - a.totalErrorCount
      }
      return a.key.localeCompare(b.key)
    })
    .slice(0, limit)
}

export interface ChannelHealthRollupRow {
  key: string
  dimension: ChannelHealthRollupDimension
  providerType?: number
  totalChannels: number
  unhealthyChannels: number
  degradedChannels: number
  healthyChannels: number
  idleChannels: number
  status: ChannelHealthStatus
  totalRequests: number
  successCount: number
  errorCount: number
  successRate: number
  errorRate: number
  avgLatencyMs: number
  topStatusCode: number
  topErrorCode: string
  topErrorCount: number
  timeline: ChannelHealthTimelinePoint[]
  channels: ChannelHealthSummary[]
}

export const UNTAGGED_ROLLUP_KEY = '__untagged__'

export function buildChannelHealthRollups(
  channels: ChannelHealthSummary[],
  dimension: ChannelHealthRollupDimension,
  sortBy: ChannelHealthChannelSort
): ChannelHealthRollupRow[] {
  const buckets = new Map<
    string,
    {
      providerType?: number
      channels: ChannelHealthSummary[]
    }
  >()

  for (const ch of channels) {
    if (dimension === 'group') {
      for (const groupName of getSummaryChannelGroups(ch)) {
        const entry = buckets.get(groupName)
        if (entry) {
          entry.channels.push(ch)
        } else {
          buckets.set(groupName, { channels: [ch] })
        }
      }
    } else if (dimension === 'provider') {
      const typeNum = ch.channel_type ?? 0
      const key = String(typeNum)
      const entry = buckets.get(key)
      if (entry) {
        entry.channels.push(ch)
      } else {
        buckets.set(key, { providerType: typeNum, channels: [ch] })
      }
    } else {
      const tagKey = ch.tag?.trim() || UNTAGGED_ROLLUP_KEY
      const entry = buckets.get(tagKey)
      if (entry) {
        entry.channels.push(ch)
      } else {
        buckets.set(tagKey, { channels: [ch] })
      }
    }
  }

  const rows: ChannelHealthRollupRow[] = []

  for (const [key, entry] of buckets.entries()) {
    const members = sortChannelHealthSummaries(entry.channels, sortBy)
    let unhealthyChannels = 0
    let degradedChannels = 0
    let healthyChannels = 0
    let idleChannels = 0
    let totalRequests = 0
    let successCount = 0
    let errorCount = 0
    let weightedLatencySum = 0
    let weightedLatencyWeight = 0
    const errorCounts = new Map<
      string,
      { statusCode: number; errorCode: string; count: number }
    >()
    let mergedTimeline: ChannelHealthTimelinePoint[] = []

    for (const ch of members) {
      if (ch.status === 'unhealthy') unhealthyChannels += 1
      else if (ch.status === 'degraded') degradedChannels += 1
      else if (ch.status === 'healthy') healthyChannels += 1
      else idleChannels += 1

      totalRequests += ch.total_requests
      successCount += ch.success_count
      errorCount += ch.error_count

      const lat = ch.avg_latency_ms ?? 0
      if (lat > 0) {
        const weight = ch.total_requests > 0 ? ch.total_requests : 1
        weightedLatencySum += lat * weight
        weightedLatencyWeight += weight
      }

      const errKey = getSummaryTopErrorKey(ch)
      if (errKey) {
        const errCnt = ch.top_error_count ?? ch.error_count
        if (errCnt > 0) {
          const prev = errorCounts.get(errKey)
          if (prev) {
            prev.count += errCnt
          } else {
            errorCounts.set(errKey, {
              statusCode: ch.top_status_code ?? 0,
              errorCode: ch.top_error_code?.trim() ?? '',
              count: errCnt,
            })
          }
        }
      }

      if (ch.timeline && ch.timeline.length > 0) {
        if (mergedTimeline.length === 0) {
          mergedTimeline = ch.timeline.map((pt) => ({ ...pt }))
        } else if (mergedTimeline.length === ch.timeline.length) {
          for (let i = 0; i < ch.timeline.length; i += 1) {
            mergedTimeline[i].total_requests += ch.timeline[i].total_requests
            mergedTimeline[i].success_count += ch.timeline[i].success_count
            mergedTimeline[i].error_count += ch.timeline[i].error_count
          }
        }
      }
    }

    for (const pt of mergedTimeline) {
      pt.success_rate =
        pt.total_requests > 0 ? pt.success_count / pt.total_requests : -1
    }

    const successRate = totalRequests > 0 ? successCount / totalRequests : 0
    const errorRate = totalRequests > 0 ? errorCount / totalRequests : 0
    let status: ChannelHealthStatus = 'idle'
    if (totalRequests > 0) {
      if (unhealthyChannels > 0 || successRate < 0.8) {
        status = 'unhealthy'
      } else if (degradedChannels > 0 || successRate < 0.95) {
        status = 'degraded'
      } else {
        status = 'healthy'
      }
    }

    let topStatusCode = 0
    let topErrorCode = ''
    let topErrorCount = 0
    for (const err of errorCounts.values()) {
      if (err.count > topErrorCount) {
        topStatusCode = err.statusCode
        topErrorCode = err.errorCode
        topErrorCount = err.count
      }
    }

    rows.push({
      key,
      dimension,
      providerType: entry.providerType,
      totalChannels: members.length,
      unhealthyChannels,
      degradedChannels,
      healthyChannels,
      idleChannels,
      status,
      totalRequests,
      successCount,
      errorCount,
      successRate,
      errorRate,
      avgLatencyMs:
        weightedLatencyWeight > 0
          ? Math.round(weightedLatencySum / weightedLatencyWeight)
          : 0,
      topStatusCode,
      topErrorCode,
      topErrorCount,
      timeline: mergedTimeline,
      channels: members,
    })
  }

  return rows.sort((a, b) => {
    switch (sortBy) {
      case 'success_rate_asc': {
        const aHas = a.totalRequests > 0 ? 0 : 1
        const bHas = b.totalRequests > 0 ? 0 : 1
        if (aHas !== bHas) return aHas - bHas
        if (a.successRate !== b.successRate) {
          return a.successRate - b.successRate
        }
        return b.errorCount - a.errorCount
      }
      case 'errors_desc':
        if (a.errorCount !== b.errorCount) return b.errorCount - a.errorCount
        return b.unhealthyChannels - a.unhealthyChannels
      case 'latency_desc':
        if (a.avgLatencyMs !== b.avgLatencyMs) {
          return b.avgLatencyMs - a.avgLatencyMs
        }
        return b.totalRequests - a.totalRequests
      case 'requests_desc':
        if (a.totalRequests !== b.totalRequests) {
          return b.totalRequests - a.totalRequests
        }
        return b.totalChannels - a.totalChannels
      case 'severity':
      default: {
        if (a.unhealthyChannels !== b.unhealthyChannels) {
          return b.unhealthyChannels - a.unhealthyChannels
        }
        if (a.degradedChannels !== b.degradedChannels) {
          return b.degradedChannels - a.degradedChannels
        }
        const rankDiff = getStatusRank(a.status) - getStatusRank(b.status)
        if (rankDiff !== 0) return rankDiff
        if (a.errorCount !== b.errorCount) return b.errorCount - a.errorCount
        if (a.totalRequests !== b.totalRequests) {
          return b.totalRequests - a.totalRequests
        }
        return a.key.localeCompare(b.key)
      }
    }
  })
}

export function getHeatmapTileClass(
  item: Pick<ChannelHealthSummary, 'status' | 'total_requests' | 'success_rate'>
): string {
  if (item.total_requests <= 0 || item.status === 'idle') {
    return 'bg-muted-foreground/22 hover:bg-muted-foreground/40'
  }
  const rate = item.success_rate
  if (rate >= 0.98) {
    return 'bg-emerald-600/90 hover:bg-emerald-500'
  }
  if (rate >= 0.95) {
    return 'bg-emerald-500/85 hover:bg-emerald-400'
  }
  if (rate >= 0.9) {
    return 'bg-lime-500/90 hover:bg-lime-400'
  }
  if (rate >= 0.8) {
    return 'bg-amber-500/90 hover:bg-amber-400'
  }
  if (rate >= 0.6) {
    return 'bg-orange-500/90 hover:bg-orange-400'
  }
  return 'bg-rose-600/95 hover:bg-rose-500'
}

export function getLatencyToneClass(latencyMs?: number): string {
  if (!latencyMs || !Number.isFinite(latencyMs) || latencyMs <= 0) {
    return 'text-muted-foreground'
  }
  if (latencyMs <= 1500) {
    return 'text-emerald-600 dark:text-emerald-400'
  }
  if (latencyMs <= 5000) {
    return 'text-amber-600 dark:text-amber-400'
  }
  return 'text-rose-600 dark:text-rose-400'
}

export function sortChannelHealthSummaries(
  channels: ChannelHealthSummary[],
  sortBy: ChannelHealthChannelSort
): ChannelHealthSummary[] {
  return [...channels].sort((a, b) => {
    switch (sortBy) {
      case 'success_rate_asc': {
        const aHasTraffic = a.total_requests > 0 ? 0 : 1
        const bHasTraffic = b.total_requests > 0 ? 0 : 1
        if (aHasTraffic !== bHasTraffic) {
          return aHasTraffic - bHasTraffic
        }
        if (a.success_rate !== b.success_rate) {
          return a.success_rate - b.success_rate
        }
        return b.error_count - a.error_count
      }
      case 'errors_desc':
        if (a.error_count !== b.error_count) {
          return b.error_count - a.error_count
        }
        return b.total_requests - a.total_requests
      case 'latency_desc': {
        const latA = a.avg_latency_ms ?? 0
        const latB = b.avg_latency_ms ?? 0
        if (latA !== latB) {
          return latB - latA
        }
        return b.total_requests - a.total_requests
      }
      case 'requests_desc':
        if (a.total_requests !== b.total_requests) {
          return b.total_requests - a.total_requests
        }
        return b.error_count - a.error_count
      case 'severity':
      default: {
        const rankDiff = getStatusRank(a.status) - getStatusRank(b.status)
        if (rankDiff !== 0) {
          return rankDiff
        }
        if (a.error_count !== b.error_count) {
          return b.error_count - a.error_count
        }
        if (a.total_requests !== b.total_requests) {
          return b.total_requests - a.total_requests
        }
        return a.channel_id - b.channel_id
      }
    }
  })
}

export function filterAndSortHealthModels(
  models: ChannelModelHealth[],
  options: {
    search: string
    statusFilter: ChannelHealthModelFilter
    errorCodeKey: string | null
    sortBy: ChannelHealthModelSort
  }
): ChannelModelHealth[] {
  const query = options.search.trim().toLowerCase()
  const filtered = models.filter((item) => {
    if (
      options.statusFilter !== 'all' &&
      item.status !== options.statusFilter
    ) {
      return false
    }
    if (query && !item.model_name.toLowerCase().includes(query)) {
      return false
    }
    if (options.errorCodeKey) {
      const matched = item.error_codes.some(
        (code) => code.key === options.errorCodeKey
      )
      if (!matched) {
        return false
      }
    }
    return true
  })

  return [...filtered].sort((a, b) => {
    switch (options.sortBy) {
      case 'success_rate_asc': {
        const aHasTraffic = a.total_requests > 0 ? 0 : 1
        const bHasTraffic = b.total_requests > 0 ? 0 : 1
        if (aHasTraffic !== bHasTraffic) {
          return aHasTraffic - bHasTraffic
        }
        if (a.success_rate !== b.success_rate) {
          return a.success_rate - b.success_rate
        }
        return b.error_count - a.error_count
      }
      case 'errors_desc':
        if (a.error_count !== b.error_count) {
          return b.error_count - a.error_count
        }
        return b.total_requests - a.total_requests
      case 'requests_desc':
        if (a.total_requests !== b.total_requests) {
          return b.total_requests - a.total_requests
        }
        return b.error_count - a.error_count
      case 'name_asc':
        return a.model_name.localeCompare(b.model_name)
      case 'severity':
      default: {
        const rankDiff = getStatusRank(a.status) - getStatusRank(b.status)
        if (rankDiff !== 0) {
          return rankDiff
        }
        if (a.error_count !== b.error_count) {
          return b.error_count - a.error_count
        }
        if (a.total_requests !== b.total_requests) {
          return b.total_requests - a.total_requests
        }
        return a.model_name.localeCompare(b.model_name)
      }
    }
  })
}
