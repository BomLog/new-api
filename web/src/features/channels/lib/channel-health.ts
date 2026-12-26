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

export function countMatchedTextTestTargets(
  channels: ChannelHealthTextTestChannelOption[],
  selectedChannelIds: number[],
  selectedModels: string[]
): { channels: number; targets: number } {
  const channelSet = new Set(selectedChannelIds)
  const wantedModels = selectedModels
    .map((item) => item.trim())
    .filter((item) => item.length > 0)
  let matchedChannels = 0
  let totalTargets = 0

  for (const ch of channels) {
    if (ch.status !== 1) continue
    if (channelSet.size > 0 && !channelSet.has(ch.id)) continue

    if (wantedModels.length === 0) {
      const hasDefault = Boolean(ch.test_model?.trim() || ch.models.length > 0)
      if (hasDefault) {
        matchedChannels += 1
        totalTargets += 1
      }
      continue
    }

    const supported = new Set(ch.models)
    let matchedForChannel = 0
    for (const model of wantedModels) {
      if (supported.has(model)) {
        matchedForChannel += 1
      }
    }
    if (matchedForChannel > 0) {
      matchedChannels += 1
      totalTargets += matchedForChannel
    }
  }

  return { channels: matchedChannels, targets: totalTargets }
}

export type ChannelHealthModelFilter = 'all' | ChannelHealthStatus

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
