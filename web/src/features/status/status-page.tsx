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
import { keepPreviousData, useQuery } from '@tanstack/react-query'
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  Code2,
  ExternalLink,
  Layers,
  RefreshCw,
  Search,
  ShieldAlert,
  Timer,
  X,
} from 'lucide-react'
import { useId, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { CopyButton } from '@/components/copy-button'
import { EmptyState } from '@/components/empty-state'
import { ErrorState } from '@/components/error-state'
import { PublicLayout } from '@/components/layout'
import { LoadingState } from '@/components/loading-state'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from '@/components/ui/tooltip'
import { getPublicGroupHealthSummary } from '@/features/channels/api'
import {
  CHANNEL_HEALTH_WINDOWS,
  formatHealthLatency,
  formatHealthPercent,
  formatTimelineTick,
} from '@/features/channels/lib/channel-health'
import type {
  ChannelHealthStatus,
  ChannelHealthWindow,
  PublicGroupHealthItem,
  PublicGroupHealthTimelinePoint,
} from '@/features/channels/types'
import { toIntlLocale } from '@/i18n/languages'
import { formatNumber } from '@/lib/format'
import { getServerErrorMessage } from '@/lib/server-error-message'
import { cn } from '@/lib/utils'
import { useSystemConfigStore } from '@/stores/system-config-store'

type StatusFilterValue = 'all' | 'issues' | 'operational'

interface PublicStatusPageProps {
  initialWindow?: ChannelHealthWindow
  initialGroupFilter?: string
}

const POLL_INTERVAL_MS = 30_000

function getCommercialStatusStyle(status: ChannelHealthStatus) {
  if (status === 'unhealthy') {
    return {
      labelKey: 'Disruption',
      headlineKey: 'Service Disruption Detected',
      bannerClass:
        'border-rose-500/30 bg-gradient-to-br from-rose-500/[0.11] via-rose-500/[0.04] to-card',
      iconWrapClass: 'bg-rose-500/15 text-rose-600 dark:text-rose-400',
      textClass: 'text-rose-600 dark:text-rose-400',
      dotClass: 'bg-rose-500',
      badgeClass:
        'border-rose-500/30 bg-rose-500/10 text-rose-700 dark:text-rose-300',
      Icon: ShieldAlert,
    }
  }
  if (status === 'degraded') {
    return {
      labelKey: 'Degraded',
      headlineKey: 'Partial Service Degradation',
      bannerClass:
        'border-amber-500/30 bg-gradient-to-br from-amber-500/[0.11] via-amber-500/[0.04] to-card',
      iconWrapClass: 'bg-amber-500/15 text-amber-600 dark:text-amber-400',
      textClass: 'text-amber-600 dark:text-amber-400',
      dotClass: 'bg-amber-500',
      badgeClass:
        'border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-300',
      Icon: AlertTriangle,
    }
  }
  return {
    labelKey: 'Operational',
    headlineKey: 'All Systems Operational',
    bannerClass:
      'border-emerald-500/30 bg-gradient-to-br from-emerald-500/[0.11] via-emerald-500/[0.04] to-card',
    iconWrapClass: 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400',
    textClass: 'text-emerald-600 dark:text-emerald-400',
    dotClass: 'bg-emerald-500',
    badgeClass:
      'border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300',
    Icon: CheckCircle2,
  }
}

function getTimelineBarClass(point: PublicGroupHealthTimelinePoint): string {
  if (point.status === 'unhealthy') {
    return 'bg-rose-500 hover:bg-rose-400'
  }
  if (point.status === 'degraded') {
    return 'bg-amber-500 hover:bg-amber-400'
  }
  return 'bg-emerald-500 hover:bg-emerald-400'
}

function formatStatusTick(
  unixSeconds: number,
  windowValue: ChannelHealthWindow,
  locale: string
): string {
  if (!unixSeconds || !Number.isFinite(unixSeconds)) return ''
  if (windowValue === '24h' || windowValue === '7d') {
    const d = new Date(unixSeconds * 1000)
    const datePart = d.toLocaleDateString(locale, {
      month: '2-digit',
      day: '2-digit',
    })
    const timePart = d.toLocaleTimeString(locale, {
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    })
    return `${datePart} ${timePart}`
  }
  return formatTimelineTick(unixSeconds, windowValue, locale)
}

function formatUpdatedClock(unixSeconds: number, locale: string): string {
  if (!unixSeconds || !Number.isFinite(unixSeconds)) return ''
  return new Date(unixSeconds * 1000).toLocaleTimeString(locale, {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  })
}

function UptimeBarStrip(props: {
  points: PublicGroupHealthTimelinePoint[]
  windowValue: ChannelHealthWindow
  locale: string
  barHeightClass?: string
}) {
  const { t } = useTranslation()
  const heightClass = props.barHeightClass ?? 'h-7'

  if (props.points.length === 0) {
    return (
      <div className={cn('flex w-full items-center gap-[3px]', heightClass)}>
        <div className='h-full flex-1 rounded-[3px] bg-emerald-500' />
      </div>
    )
  }

  return (
    <div
      className={cn('flex w-full items-stretch gap-[3px]', heightClass)}
      role='img'
      aria-label={t('Availability timeline')}
    >
      {props.points.map((point) => {
        const tick = formatStatusTick(point.ts, props.windowValue, props.locale)
        const rateText = formatHealthPercent(point.success_rate, props.locale)
        const pointStyle = getCommercialStatusStyle(point.status)
        return (
          <Tooltip key={point.ts}>
            <TooltipTrigger
              render={
                <span
                  tabIndex={0}
                  className={cn(
                    'block h-full flex-1 cursor-pointer rounded-[3px] transition-all duration-150 hover:scale-y-110 focus-visible:ring-2 focus-visible:outline-none',
                    getTimelineBarClass(point)
                  )}
                />
              }
            />
            <TooltipContent
              side='top'
              className='space-y-1 px-2.5 py-2 text-xs'
            >
              <div className='font-mono text-[11px] font-medium'>{tick}</div>
              <div className='flex items-center justify-between gap-4'>
                <span className='opacity-80'>{t(pointStyle.labelKey)}</span>
                <span className='font-mono font-semibold tabular-nums'>
                  {rateText}
                </span>
              </div>
            </TooltipContent>
          </Tooltip>
        )
      })}
    </div>
  )
}

function ServiceGroupRow(props: {
  item: PublicGroupHealthItem
  windowValue: ChannelHealthWindow
  axisStart: string
  axisEnd: string
  locale: string
}) {
  const { t } = useTranslation()
  const statusStyle = getCommercialStatusStyle(props.item.status)
  const rateText = formatHealthPercent(props.item.success_rate, props.locale)
  const timeline = props.item.timeline ?? []

  return (
    <div className='hover:bg-muted/25 space-y-2.5 px-5 py-4 transition-colors'>
      {/* Top Info Line */}
      <div className='flex flex-wrap items-center justify-between gap-2'>
        <div className='flex min-w-0 flex-wrap items-center gap-2.5'>
          <span className='relative flex size-2.5 shrink-0'>
            {props.item.status !== 'healthy' && (
              <span
                className={cn(
                  'absolute inline-flex size-full animate-ping rounded-full opacity-60',
                  statusStyle.dotClass
                )}
              />
            )}
            <span
              className={cn(
                'relative inline-flex size-2.5 rounded-full',
                statusStyle.dotClass
              )}
            />
          </span>

          <span className='text-foreground font-mono text-sm font-semibold tracking-tight'>
            {props.item.group}
          </span>

          {props.item.description && (
            <span className='text-muted-foreground truncate text-xs'>
              {props.item.description}
            </span>
          )}
        </div>

        <div className='flex flex-wrap items-center gap-3 text-xs'>
          {props.item.avg_latency_ms > 0 && (
            <span className='text-muted-foreground font-mono text-[11px] tabular-nums'>
              {formatHealthLatency(props.item.avg_latency_ms, props.locale)}
            </span>
          )}

          <span
            className={cn(
              'min-w-[58px] text-right font-mono text-sm font-semibold tabular-nums',
              statusStyle.textClass
            )}
          >
            {rateText}
          </span>

          <Badge
            variant='outline'
            className={cn(
              'h-5 min-w-[78px] justify-center rounded-full px-2 text-[11px] font-medium',
              statusStyle.badgeClass
            )}
          >
            {t(statusStyle.labelKey)}
          </Badge>
        </div>
      </div>

      {/* Commercial Uptime Bar Strip */}
      <UptimeBarStrip
        points={timeline}
        windowValue={props.windowValue}
        locale={props.locale}
      />

      {/* Hairline Axis Legend */}
      <div className='text-muted-foreground/80 flex items-center gap-3 text-[11px]'>
        <span className='shrink-0 font-mono tabular-nums'>
          {props.axisStart}
        </span>
        <span className='bg-border/70 h-px flex-1' aria-hidden='true' />
        <span className='shrink-0 font-mono tabular-nums'>
          {t('{{rate}} uptime', { rate: rateText })}
        </span>
        <span className='bg-border/70 h-px flex-1' aria-hidden='true' />
        <span className='shrink-0 font-mono tabular-nums'>
          {props.axisEnd || t('Now')}
        </span>
      </div>
    </div>
  )
}

export function PublicStatusPage(props: PublicStatusPageProps = {}) {
  const { t, i18n } = useTranslation()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language) ?? 'en'
  const systemName = useSystemConfigStore((state) => state.config.systemName)
  const autoRefreshId = useId()

  const [windowValue, setWindowValue] = useState<ChannelHealthWindow>(
    props.initialWindow ?? '24h'
  )
  const [autoRefresh, setAutoRefresh] = useState(true)
  const [search, setSearch] = useState(props.initialGroupFilter ?? '')
  const [statusFilter, setStatusFilter] = useState<StatusFilterValue>('all')

  const query = useQuery({
    queryKey: ['public-status', 'groups', windowValue],
    queryFn: ({ signal }) =>
      getPublicGroupHealthSummary(windowValue, undefined, signal),
    staleTime: 10_000,
    placeholderData: keepPreviousData,
    refetchInterval: autoRefresh ? POLL_INTERVAL_MS : false,
    refetchIntervalInBackground: false,
    retry: false,
    meta: { errorToast: false },
  })

  const data = query.data
  const groups = useMemo(() => data?.groups ?? [], [data?.groups])

  const filteredGroups = useMemo(() => {
    const q = search.trim().toLowerCase()
    return groups.filter((item) => {
      if (statusFilter === 'issues' && item.status === 'healthy') {
        return false
      }
      if (statusFilter === 'operational' && item.status !== 'healthy') {
        return false
      }
      if (q) {
        const matchGroup = item.group.toLowerCase().includes(q)
        const matchDesc = (item.description ?? '').toLowerCase().includes(q)
        if (!matchGroup && !matchDesc) {
          return false
        }
      }
      return true
    })
  }, [groups, search, statusFilter])

  const issueGroups = useMemo(
    () => groups.filter((g) => g.status !== 'healthy'),
    [groups]
  )

  const overallStyle = getCommercialStatusStyle(
    data?.overall_status ?? 'healthy'
  )
  const OverallIcon = overallStyle.Icon

  const axisStart = data?.window_start
    ? formatStatusTick(data.window_start, windowValue, locale)
    : ''
  const axisEnd = data?.window_end
    ? formatStatusTick(data.window_end, windowValue, locale)
    : t('Now')

  const endpointPath = `/api/channel/health/groups?window=${windowValue}`
  const origin = typeof window !== 'undefined' ? window.location.origin : ''
  const endpointUrl = origin ? `${origin}${endpointPath}` : endpointPath

  const overallLatency = data?.overall_avg_latency_ms ?? 0

  return (
    <PublicLayout>
      <TooltipProvider delay={120}>
        <div className='mx-auto max-w-5xl space-y-6 pb-14'>
          {/* Commercial Top Bar */}
          <header className='flex flex-wrap items-end justify-between gap-4'>
            <div className='space-y-1'>
              <div className='flex items-center gap-2'>
                <span className='relative flex size-2.5'>
                  <span
                    className={cn(
                      'absolute inline-flex size-full animate-ping rounded-full opacity-60',
                      overallStyle.dotClass
                    )}
                  />
                  <span
                    className={cn(
                      'relative inline-flex size-2.5 rounded-full',
                      overallStyle.dotClass
                    )}
                  />
                </span>
                <span className='text-muted-foreground text-xs font-medium tracking-wide uppercase'>
                  {systemName || 'New API'} · {t('Live Telemetry')}
                </span>
              </div>
              <h1 className='text-foreground text-2xl font-bold tracking-tight sm:text-3xl'>
                {t('Service Status')}
              </h1>
              <p className='text-muted-foreground text-sm'>
                {t(
                  'Real-time API group availability, uptime history, and latency status.'
                )}
              </p>
            </div>

            {/* Window Selector & Live Refresh */}
            <div className='flex flex-wrap items-center gap-2'>
              <div
                className='bg-muted/65 inline-flex flex-wrap items-center gap-0.5 rounded-xl border p-0.5'
                role='group'
                aria-label={t('Time Window')}
              >
                {CHANNEL_HEALTH_WINDOWS.map((item) => {
                  const active = windowValue === item.value
                  return (
                    <Button
                      key={item.value}
                      type='button'
                      size='sm'
                      variant='ghost'
                      className={cn(
                        'h-7 rounded-lg px-2.5 text-xs',
                        active
                          ? 'bg-background text-foreground font-medium shadow-2xs hover:bg-background'
                          : 'text-muted-foreground hover:text-foreground'
                      )}
                      onClick={() => setWindowValue(item.value)}
                    >
                      {t(item.labelKey)}
                    </Button>
                  )
                })}
              </div>

              <div className='border-border/70 bg-card flex h-8 items-center gap-2 rounded-xl border px-2.5'>
                <Switch
                  id={autoRefreshId}
                  checked={autoRefresh}
                  onCheckedChange={setAutoRefresh}
                />
                <Label
                  htmlFor={autoRefreshId}
                  className='text-muted-foreground cursor-pointer text-xs whitespace-nowrap'
                >
                  {t('Auto refresh')}
                </Label>
              </div>

              <Button
                type='button'
                variant='outline'
                size='sm'
                className='h-8 gap-1.5 rounded-xl text-xs'
                disabled={query.isFetching}
                onClick={() => void query.refetch()}
              >
                <RefreshCw
                  className={cn('size-3.5', query.isFetching && 'animate-spin')}
                />
                {t('Refresh')}
              </Button>
            </div>
          </header>

          {query.isLoading && (
            <LoadingState message={t('Loading service status...')} />
          )}

          {query.isError && (
            <ErrorState
              title={t('Failed to load group health')}
              description={getServerErrorMessage(query.error)}
              onRetry={() => void query.refetch()}
            />
          )}

          {data && (
            <>
              {/* Hero Global System Status Banner */}
              <section
                className={cn(
                  'overflow-hidden rounded-2xl border shadow-xs',
                  overallStyle.bannerClass
                )}
              >
                <div className='space-y-5 p-6'>
                  <div className='flex flex-wrap items-center justify-between gap-4'>
                    <div className='flex items-center gap-4'>
                      <div
                        className={cn(
                          'flex size-12 shrink-0 items-center justify-center rounded-2xl',
                          overallStyle.iconWrapClass
                        )}
                      >
                        <OverallIcon className='size-6' />
                      </div>
                      <div className='space-y-1'>
                        <h2 className='text-foreground text-xl font-bold tracking-tight'>
                          {t(overallStyle.headlineKey)}
                        </h2>
                        <p className='text-muted-foreground flex flex-wrap items-center gap-2 text-xs'>
                          <span>
                            {t(
                              '{{healthy}} of {{total}} service groups operational',
                              {
                                healthy: formatNumber(
                                  data.healthy_groups,
                                  locale
                                ),
                                total: formatNumber(data.total_groups, locale),
                              }
                            )}
                          </span>
                          <span aria-hidden='true'>·</span>
                          <span className='inline-flex items-center gap-1 font-mono tabular-nums'>
                            <Clock className='size-3' />
                            {t('Updated {{time}}', {
                              time: formatUpdatedClock(
                                data.generated_at,
                                locale
                              ),
                            })}
                          </span>
                        </p>
                      </div>
                    </div>

                    <div className='text-right'>
                      <div className='text-muted-foreground text-[11px] font-medium uppercase'>
                        {t('Overall Availability')}
                      </div>
                      <div
                        className={cn(
                          'font-mono text-3xl font-bold tracking-tight tabular-nums',
                          overallStyle.textClass
                        )}
                      >
                        {formatHealthPercent(data.overall_success_rate, locale)}
                      </div>
                    </div>
                  </div>

                  {/* Platform Global Uptime Strip */}
                  {data.overall_timeline &&
                    data.overall_timeline.length > 0 && (
                      <div className='space-y-1.5'>
                        <UptimeBarStrip
                          points={data.overall_timeline}
                          windowValue={windowValue}
                          locale={locale}
                          barHeightClass='h-8'
                        />
                        <div className='text-muted-foreground flex items-center justify-between font-mono text-[11px] tabular-nums'>
                          <span>{axisStart}</span>
                          <span>{axisEnd}</span>
                        </div>
                      </div>
                    )}
                </div>

                {/* 3-Column Commercial Metrics Footer */}
                <div className='border-border/60 bg-background/60 grid grid-cols-1 divide-y border-t backdrop-blur-xs sm:grid-cols-3 sm:divide-x sm:divide-y-0'>
                  <div className='space-y-0.5 px-5 py-3.5'>
                    <div className='text-muted-foreground flex items-center gap-1.5 text-[11px]'>
                      <Layers className='size-3.5' />
                      <span>{t('Operational Groups')}</span>
                    </div>
                    <div className='text-foreground font-mono text-lg font-semibold tabular-nums'>
                      {formatNumber(data.healthy_groups, locale)}
                      <span className='text-muted-foreground text-xs font-normal'>
                        {' '}
                        / {formatNumber(data.total_groups, locale)}
                      </span>
                    </div>
                  </div>

                  <div className='space-y-0.5 px-5 py-3.5'>
                    <div className='text-muted-foreground flex items-center gap-1.5 text-[11px]'>
                      <AlertTriangle className='size-3.5' />
                      <span>{t('Affected Groups')}</span>
                    </div>
                    <div className='font-mono text-lg font-semibold tabular-nums'>
                      <span
                        className={
                          data.unhealthy_groups + data.degraded_groups > 0
                            ? 'text-amber-600 dark:text-amber-400'
                            : 'text-emerald-600 dark:text-emerald-400'
                        }
                      >
                        {formatNumber(
                          data.unhealthy_groups + data.degraded_groups,
                          locale
                        )}
                      </span>
                    </div>
                  </div>

                  <div className='space-y-0.5 px-5 py-3.5'>
                    <div className='text-muted-foreground flex items-center gap-1.5 text-[11px]'>
                      <Timer className='size-3.5' />
                      <span>{t('Avg Response Time')}</span>
                    </div>
                    <div className='text-foreground font-mono text-lg font-semibold tabular-nums'>
                      {overallLatency > 0
                        ? formatHealthLatency(overallLatency, locale)
                        : '--'}
                    </div>
                  </div>
                </div>
              </section>

              {/* Active Advisories Banner (only when issues exist) */}
              {issueGroups.length > 0 && (
                <section className='flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-amber-500/30 bg-amber-500/[0.06] px-5 py-3.5'>
                  <div className='flex min-w-0 items-center gap-3'>
                    <AlertTriangle className='size-4 shrink-0 text-amber-600 dark:text-amber-400' />
                    <div className='min-w-0 text-xs'>
                      <span className='text-foreground font-semibold'>
                        {t('Active Service Advisories')}:
                      </span>{' '}
                      <span className='text-muted-foreground'>
                        {issueGroups
                          .slice(0, 5)
                          .map(
                            (g) =>
                              `${g.group} (${formatHealthPercent(g.success_rate, locale)})`
                          )
                          .join(' · ')}
                        {issueGroups.length > 5
                          ? ` +${issueGroups.length - 5}`
                          : ''}
                      </span>
                    </div>
                  </div>
                  <Button
                    type='button'
                    size='sm'
                    variant={statusFilter === 'issues' ? 'default' : 'outline'}
                    className='h-7 shrink-0 rounded-lg text-xs'
                    onClick={() =>
                      setStatusFilter(
                        statusFilter === 'issues' ? 'all' : 'issues'
                      )
                    }
                  >
                    {statusFilter === 'issues'
                      ? t('Show All Groups')
                      : t('Filter Affected Groups')}
                  </Button>
                </section>
              )}

              {/* Service Group Components Matrix */}
              <section className='bg-card overflow-hidden rounded-2xl border shadow-xs'>
                <div className='border-border/70 space-y-3 border-b px-5 py-4'>
                  <div className='flex flex-wrap items-center justify-between gap-3'>
                    <div className='flex items-center gap-2'>
                      <h3 className='text-foreground text-base font-semibold'>
                        {t('Service Groups')}
                      </h3>
                      <Badge
                        variant='secondary'
                        className='h-5 rounded-full px-2 font-mono text-[11px] tabular-nums'
                      >
                        {formatNumber(filteredGroups.length, locale)} /{' '}
                        {formatNumber(groups.length, locale)}
                      </Badge>
                    </div>

                    {/* Legend */}
                    <div className='text-muted-foreground flex flex-wrap items-center gap-3 text-[11px]'>
                      <span className='inline-flex items-center gap-1.5'>
                        <span className='size-2 rounded-xs bg-emerald-500' />
                        {t('Operational')}
                      </span>
                      <span className='inline-flex items-center gap-1.5'>
                        <span className='size-2 rounded-xs bg-amber-500' />
                        {t('Degraded')}
                      </span>
                      <span className='inline-flex items-center gap-1.5'>
                        <span className='size-2 rounded-xs bg-rose-500' />
                        {t('Disruption')}
                      </span>
                    </div>
                  </div>

                  {/* Filter Bar */}
                  <div className='flex flex-wrap items-center justify-between gap-2.5'>
                    <div className='relative min-w-[220px] flex-1 sm:max-w-xs'>
                      <Search className='text-muted-foreground pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2' />
                      <Input
                        value={search}
                        onChange={(event) => setSearch(event.target.value)}
                        placeholder={t('Search service groups...')}
                        className='h-8 pr-7 pl-8 text-xs'
                      />
                      {search && (
                        <button
                          type='button'
                          aria-label={t('Clear')}
                          onClick={() => setSearch('')}
                          className='text-muted-foreground hover:text-foreground absolute top-1/2 right-2 -translate-y-1/2'
                        >
                          <X className='size-3.5' />
                        </button>
                      )}
                    </div>

                    <div className='flex flex-wrap items-center gap-2'>
                      <div
                        className='bg-muted/60 inline-flex items-center gap-0.5 rounded-lg p-0.5'
                        role='group'
                        aria-label={t('Status Filter')}
                      >
                        <Button
                          type='button'
                          size='sm'
                          variant='ghost'
                          className={cn(
                            'h-7 rounded-md px-2.5 text-xs',
                            statusFilter === 'all'
                              ? 'bg-background text-foreground font-medium shadow-2xs hover:bg-background'
                              : 'text-muted-foreground'
                          )}
                          onClick={() => setStatusFilter('all')}
                        >
                          {t('All')} ({formatNumber(groups.length, locale)})
                        </Button>
                        <Button
                          type='button'
                          size='sm'
                          variant='ghost'
                          className={cn(
                            'h-7 rounded-md px-2.5 text-xs',
                            statusFilter === 'issues'
                              ? 'bg-background text-foreground font-medium shadow-2xs hover:bg-background'
                              : 'text-muted-foreground'
                          )}
                          onClick={() => setStatusFilter('issues')}
                        >
                          {t('Issues Only')} (
                          {formatNumber(issueGroups.length, locale)})
                        </Button>
                        <Button
                          type='button'
                          size='sm'
                          variant='ghost'
                          className={cn(
                            'h-7 rounded-md px-2.5 text-xs',
                            statusFilter === 'operational'
                              ? 'bg-background text-foreground font-medium shadow-2xs hover:bg-background'
                              : 'text-muted-foreground'
                          )}
                          onClick={() => setStatusFilter('operational')}
                        >
                          {t('Operational')} (
                          {formatNumber(data.healthy_groups, locale)})
                        </Button>
                      </div>
                    </div>
                  </div>
                </div>

                {/* Group List */}
                {filteredGroups.length === 0 ? (
                  <div className='p-8'>
                    <EmptyState
                      title={t('No matching service groups')}
                      description={t(
                        'Adjust your search or status filter to view other service groups.'
                      )}
                    />
                  </div>
                ) : (
                  <div className='divide-border/60 divide-y'>
                    {filteredGroups.map((item) => (
                      <ServiceGroupRow
                        key={item.group}
                        item={item}
                        windowValue={windowValue}
                        axisStart={axisStart}
                        axisEnd={axisEnd}
                        locale={locale}
                      />
                    ))}
                  </div>
                )}
              </section>

              {/* Developer / Status JSON API Footer Card */}
              <section className='bg-card/80 flex flex-col gap-3 rounded-2xl border p-5 shadow-2xs sm:flex-row sm:items-center sm:justify-between'>
                <div className='space-y-1'>
                  <div className='flex items-center gap-2'>
                    <Code2 className='text-primary size-4' />
                    <h3 className='text-foreground text-sm font-semibold'>
                      {t('Public Status JSON API')}
                    </h3>
                  </div>
                  <p className='text-muted-foreground text-xs'>
                    {t(
                      'Integrate real-time group availability into external dashboards or monitoring alerts. No authentication required.'
                    )}
                  </p>
                </div>

                <div className='border-border/70 bg-muted/40 flex max-w-full min-w-0 items-center gap-1.5 rounded-xl border px-2.5 py-1.5'>
                  <Badge
                    variant='secondary'
                    className='h-5 shrink-0 rounded px-1.5 font-mono text-[10px]'
                  >
                    GET
                  </Badge>
                  <code className='text-foreground max-w-[260px] truncate font-mono text-xs sm:max-w-[320px]'>
                    {endpointPath}
                  </code>
                  <CopyButton
                    value={endpointUrl}
                    tooltip={t('Copy API URL')}
                    className='size-7 shrink-0 rounded-lg'
                    iconClassName='size-3.5'
                  />
                  <Button
                    type='button'
                    variant='ghost'
                    size='icon'
                    className='size-7 shrink-0 rounded-lg'
                    title={t('Open JSON')}
                    aria-label={t('Open JSON')}
                    onClick={() =>
                      window.open(endpointUrl, '_blank', 'noopener')
                    }
                  >
                    <ExternalLink className='size-3.5' />
                  </Button>
                </div>
              </section>
            </>
          )}
        </div>
      </TooltipProvider>
    </PublicLayout>
  )
}
