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
import { Search, Server } from 'lucide-react'
import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { EmptyState } from '@/components/empty-state'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { toIntlLocale } from '@/i18n/languages'
import { formatNumber } from '@/lib/format'
import { getLobeIcon } from '@/lib/lobe-icon'
import { cn } from '@/lib/utils'

import { CHANNEL_STATUS } from '../constants'
import { getChannelTypeIcon, getChannelTypeLabel } from '../lib'
import {
  formatCompactErrorCode,
  formatErrorFrequency,
  formatHealthPercent,
  getErrorCodeTone,
  getHealthStatusMeta,
  summarizeFleetHealth,
  type ChannelHealthModelFilter,
} from '../lib/channel-health'
import type { ChannelHealthSummary } from '../types'

interface ChannelHealthSelectorProps {
  channels: ChannelHealthSummary[]
  selectedChannelId: number | null
  onSelectChannel: (channelId: number) => void
}

const FILTER_OPTIONS: ReadonlyArray<{
  value: ChannelHealthModelFilter
  labelKey: string
  dotClass?: string
}> = [
  { value: 'all', labelKey: 'All' },
  { value: 'unhealthy', labelKey: 'Unhealthy', dotClass: 'bg-rose-500' },
  { value: 'degraded', labelKey: 'Degraded', dotClass: 'bg-amber-500' },
  { value: 'healthy', labelKey: 'Healthy', dotClass: 'bg-emerald-500' },
  { value: 'idle', labelKey: 'No Traffic', dotClass: 'bg-muted-foreground/50' },
]

export function ChannelHealthSelector(props: ChannelHealthSelectorProps) {
  const { t, i18n } = useTranslation()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  const [search, setSearch] = useState('')
  const [statusFilter, setStatusFilter] =
    useState<ChannelHealthModelFilter>('all')

  const fleet = useMemo(
    () => summarizeFleetHealth(props.channels),
    [props.channels]
  )
  const fleetMeta = getHealthStatusMeta(fleet.status)

  const counts = useMemo<Record<ChannelHealthModelFilter, number>>(
    () => ({
      all: fleet.totalChannels,
      unhealthy: fleet.unhealthy,
      degraded: fleet.degraded,
      healthy: fleet.healthy,
      idle: fleet.idle,
    }),
    [fleet]
  )

  const filteredChannels = useMemo(() => {
    const keyword = search.trim().toLowerCase()
    return props.channels.filter((item) => {
      if (statusFilter !== 'all' && item.status !== statusFilter) {
        return false
      }
      if (!keyword) {
        return true
      }
      const name = (item.channel_name ?? '').toLowerCase()
      return name.includes(keyword) || String(item.channel_id).includes(keyword)
    })
  }, [props.channels, search, statusFilter])

  const shouldScrollGrid = filteredChannels.length > 8

  return (
    <section className='bg-card overflow-hidden rounded-2xl border shadow-xs'>
      {/* Fleet Overview & Filter Bar */}
      <div className='border-border/70 flex flex-col gap-3 border-b px-4 py-3 sm:px-5 lg:flex-row lg:items-center lg:justify-between'>
        <div className='flex flex-wrap items-center gap-x-3 gap-y-1.5'>
          <div className='flex items-center gap-2'>
            <span className='relative flex size-2.5 shrink-0'>
              {fleet.totalRequests > 0 && (
                <span
                  className={cn(
                    'absolute inline-flex h-full w-full animate-ping rounded-full opacity-55',
                    fleetMeta.dotClass
                  )}
                />
              )}
              <span
                className={cn(
                  'relative inline-flex size-2.5 rounded-full',
                  fleetMeta.dotClass
                )}
              />
            </span>
            <h2 className='text-foreground text-sm font-semibold'>
              {t('All Channels')}
            </h2>
            <Badge
              variant='secondary'
              className='h-5 rounded-md px-1.5 font-mono text-[11px] tabular-nums'
            >
              {formatNumber(fleet.totalChannels, locale)}
            </Badge>
          </div>

          {fleet.totalRequests > 0 && (
            <div className='text-muted-foreground flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs tabular-nums'>
              <span className='bg-border hidden h-3.5 w-px sm:inline-block' />
              <span className='inline-flex items-baseline gap-1'>
                <span>{t('Success Rate')}</span>
                <span
                  className={cn(
                    'font-mono text-sm font-semibold',
                    fleetMeta.textClass
                  )}
                >
                  {formatHealthPercent(fleet.successRate, locale)}
                </span>
              </span>
              <span className='text-muted-foreground/50'>·</span>
              <span className='font-mono'>
                {formatNumber(fleet.successCount, locale)}/
                {formatNumber(fleet.totalRequests, locale)}
              </span>
              {fleet.errorCount > 0 && (
                <>
                  <span className='text-muted-foreground/50'>·</span>
                  <span className='font-medium text-rose-600 dark:text-rose-400'>
                    {t('{{count}} errors', { count: fleet.errorCount })}
                  </span>
                </>
              )}
            </div>
          )}
        </div>

        <div className='flex flex-wrap items-center gap-2'>
          <div className='bg-muted/50 inline-flex flex-wrap items-center gap-0.5 rounded-lg p-0.5'>
            {FILTER_OPTIONS.map((option) => {
              const active = statusFilter === option.value
              const count = counts[option.value]
              return (
                <Button
                  key={option.value}
                  type='button'
                  size='sm'
                  variant='ghost'
                  className={cn(
                    'h-7 gap-1.5 rounded-md px-2 text-xs',
                    active
                      ? 'bg-background text-foreground font-medium shadow-2xs hover:bg-background'
                      : 'text-muted-foreground hover:text-foreground'
                  )}
                  onClick={() => setStatusFilter(option.value)}
                >
                  {option.dotClass && (
                    <span
                      className={cn(
                        'size-1.5 shrink-0 rounded-full',
                        option.dotClass
                      )}
                      aria-hidden='true'
                    />
                  )}
                  <span>{t(option.labelKey)}</span>
                  <span className='text-muted-foreground font-mono text-[11px] tabular-nums'>
                    {count}
                  </span>
                </Button>
              )
            })}
          </div>

          <div className='relative w-full sm:w-52'>
            <Search className='text-muted-foreground pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2' />
            <Input
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder={t('Filter channels by name or ID...')}
              className='h-8 pl-8 text-xs'
            />
          </div>
        </div>
      </div>

      {/* Responsive Channel Cards Grid */}
      <div className='p-3 sm:p-4'>
        {filteredChannels.length === 0 ? (
          <EmptyState
            className='min-h-[120px] py-4'
            title={t('No matching channels')}
            description={t(
              'Try clearing the channel search or health status filter.'
            )}
          />
        ) : (
          <div
            className={cn(
              'grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4',
              shouldScrollGrid && 'max-h-[268px] overflow-y-auto pr-1'
            )}
          >
            {filteredChannels.map((item) => {
              const isSelected = props.selectedChannelId === item.channel_id
              const statusMeta = getHealthStatusMeta(item.status)
              const hasTraffic = item.total_requests > 0
              const freq = formatErrorFrequency(
                item.errors_per_hour,
                item.errors_per_minute,
                locale
              )
              const progressWidth = hasTraffic
                ? Math.max(2, Math.round(item.success_rate * 100))
                : 0
              const channelType = item.channel_type ?? 0
              const iconName = getChannelTypeIcon(channelType)
              const providerIcon =
                channelType > 0 ? getLobeIcon(`${iconName}.Color`, 14) : null
              const typeName =
                channelType > 0 ? t(getChannelTypeLabel(channelType)) : ''
              const isDisabled =
                item.channel_status != null &&
                item.channel_status !== CHANNEL_STATUS.ENABLED
              const topCodeTone = item.top_error_code
                ? getErrorCodeTone(
                    item.top_status_code ?? 0,
                    item.top_error_code
                  )
                : null

              return (
                <button
                  key={item.channel_id}
                  type='button'
                  aria-current={isSelected ? 'true' : undefined}
                  onClick={() => props.onSelectChannel(item.channel_id)}
                  className={cn(
                    'group relative flex flex-col justify-between gap-2.5 rounded-xl border p-3 text-left transition-all',
                    isSelected
                      ? 'border-primary/70 bg-primary/[0.04] ring-primary/20 shadow-xs ring-1'
                      : 'border-border/60 bg-background/60 hover:border-border hover:bg-muted/35'
                  )}
                >
                  {/* Top Row: Provider Icon + Name + Status Pill */}
                  <div className='flex items-start justify-between gap-1.5'>
                    <div className='flex min-w-0 items-center gap-2'>
                      <span
                        aria-hidden='true'
                        className='border-border/60 bg-background flex size-6 shrink-0 items-center justify-center rounded-md border shadow-2xs'
                      >
                        {providerIcon ?? (
                          <Server className='text-muted-foreground size-3.5' />
                        )}
                      </span>
                      <div className='min-w-0'>
                        <div
                          className='text-foreground truncate text-[13px] leading-snug font-semibold'
                          title={item.channel_name || `#${item.channel_id}`}
                        >
                          {item.channel_name || `#${item.channel_id}`}
                        </div>
                        <div className='text-muted-foreground flex items-center gap-1 text-[11px]'>
                          {typeName && (
                            <span className='truncate'>{typeName}</span>
                          )}
                          {typeName && (
                            <span className='text-muted-foreground/50'>·</span>
                          )}
                          <span className='shrink-0 font-mono'>
                            #{item.channel_id}
                          </span>
                          {isDisabled && (
                            <Badge
                              variant='outline'
                              className='border-border/70 bg-muted/60 text-muted-foreground ml-0.5 h-4 rounded px-1 text-[10px]'
                            >
                              {t('Disabled')}
                            </Badge>
                          )}
                        </div>
                      </div>
                    </div>

                    <Badge
                      variant='outline'
                      className={cn(
                        'h-5 shrink-0 gap-1 rounded-md px-1.5 text-[10px] font-medium',
                        statusMeta.badgeClass
                      )}
                    >
                      <span
                        className={cn(
                          'size-1.5 shrink-0 rounded-full',
                          statusMeta.dotClass
                        )}
                        aria-hidden='true'
                      />
                      {t(statusMeta.labelKey)}
                    </Badge>
                  </div>

                  {/* Middle Row: Success Rate + Sleek Bar */}
                  <div className='space-y-1.5'>
                    <div className='flex items-baseline justify-between gap-2 tabular-nums'>
                      <span
                        className={cn(
                          'font-mono text-lg leading-none font-bold tracking-tight',
                          hasTraffic
                            ? statusMeta.textClass
                            : 'text-muted-foreground/60'
                        )}
                      >
                        {hasTraffic
                          ? formatHealthPercent(item.success_rate, locale)
                          : '--'}
                      </span>
                      <span className='text-muted-foreground font-mono text-[11px]'>
                        {hasTraffic
                          ? `${formatNumber(item.success_count, locale)}/${formatNumber(item.total_requests, locale)}`
                          : t('No traffic in this interval')}
                      </span>
                    </div>
                    <div className='bg-muted/80 h-1.5 w-full overflow-hidden rounded-full'>
                      <div
                        className={cn(
                          'h-full rounded-full transition-all',
                          statusMeta.barClass
                        )}
                        style={{ width: `${progressWidth}%` }}
                      />
                    </div>
                  </div>

                  {/* Bottom Row: Error Frequency + Top Error / Banned Models Chip */}
                  <div className='flex min-h-[20px] items-center justify-between gap-2 text-[11px] tabular-nums'>
                    {hasTraffic ? (
                      <>
                        <span
                          className={cn(
                            'truncate',
                            item.error_count > 0
                              ? 'font-medium text-rose-600 dark:text-rose-400'
                              : 'text-emerald-600 dark:text-emerald-400'
                          )}
                        >
                          {item.error_count > 0
                            ? `${freq.value}${t(freq.unitKey)} · ${t('{{count}} errors', { count: item.error_count })}`
                            : t('No errors')}
                        </span>
                        <div className='flex shrink-0 items-center gap-1'>
                          {(item.disabled_models_count ?? 0) > 0 && (
                            <Badge
                              variant='outline'
                              className='h-5 shrink-0 rounded border-rose-500/30 bg-rose-500/10 px-1.5 text-[10px] font-medium text-rose-700 dark:text-rose-300'
                            >
                              {t('{{count}} banned', {
                                count: item.disabled_models_count ?? 0,
                              })}
                            </Badge>
                          )}
                          {item.top_error_code && topCodeTone && (
                            <Badge
                              variant='outline'
                              className={cn(
                                'h-5 shrink-0 rounded px-1.5 font-mono text-[10px] font-medium',
                                topCodeTone.badgeClass
                              )}
                            >
                              {formatCompactErrorCode(
                                item.top_status_code ?? 0,
                                item.top_error_code
                              )}{' '}
                              ×{formatNumber(item.top_error_count ?? 0, locale)}
                            </Badge>
                          )}
                        </div>
                      </>
                    ) : (
                      <>
                        <span className='text-muted-foreground/80 truncate'>
                          {item.total_models != null && item.total_models > 0
                            ? t('{{count}} models', {
                                count: item.total_models,
                              })
                            : t('No traffic in this interval')}
                        </span>
                        {(item.disabled_models_count ?? 0) > 0 && (
                          <Badge
                            variant='outline'
                            className='h-5 shrink-0 rounded border-rose-500/30 bg-rose-500/10 px-1.5 text-[10px] font-medium text-rose-700 dark:text-rose-300'
                          >
                            {t('{{count}} banned', {
                              count: item.disabled_models_count ?? 0,
                            })}
                          </Badge>
                        )}
                      </>
                    )}
                  </div>
                </button>
              )
            })}
          </div>
        )}
      </div>
    </section>
  )
}
