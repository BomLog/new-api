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
import {
  Activity,
  AlertTriangle,
  Layers,
  LayoutGrid,
  LayoutList,
  Search,
  X,
} from 'lucide-react'
import { type ReactNode, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { EmptyState } from '@/components/empty-state'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { TooltipProvider } from '@/components/ui/tooltip'
import { toIntlLocale } from '@/i18n/languages'
import { formatNumber } from '@/lib/format'
import { cn } from '@/lib/utils'

import { getChannelTypeLabel } from '../lib'
import {
  aggregateFleetErrorClusters,
  formatCompactErrorCode,
  formatHealthPercent,
  formatTimelineTick,
  getErrorCodeTone,
  getHealthStatusMeta,
  getSummaryChannelGroups,
  getSummaryTopErrorKey,
  sortChannelHealthSummaries,
  summarizeFleetHealth,
  type ChannelHealthChannelSort,
  type ChannelHealthFleetFilter,
  type ChannelHealthRollupDimension,
} from '../lib/channel-health'
import type { ChannelHealthSummary, ChannelHealthWindow } from '../types'
import { ChannelHealthGroupRollup } from './channel-health-group-rollup'
import { ChannelHealthHeatmap } from './channel-health-heatmap'
import {
  ChannelMatrixRow,
  MATRIX_GRID_COLS,
} from './channel-health-pulse-strip'

interface ChannelHealthSelectorProps {
  channels: ChannelHealthSummary[]
  selectedChannelId: number | null
  windowValue?: ChannelHealthWindow
  windowStart?: number
  windowEnd?: number
  onSelectChannel: (channelId: number) => void
}

type SelectorViewMode = 'groups' | 'heatmap' | 'matrix'

const ALL_FILTER = 'all'
const LARGE_FLEET_THRESHOLD = 25
const VIRTUALIZE_ROW_THRESHOLD = 50
const MATRIX_ROW_HEIGHT_PX = 62
const MATRIX_VIEWPORT_HEIGHT_PX = 420
const MATRIX_OVERSCAN_ROWS = 6

const STATUS_FILTER_OPTIONS: ReadonlyArray<{
  value: ChannelHealthFleetFilter
  labelKey: string
  dotClass?: string
}> = [
  { value: 'all', labelKey: 'All' },
  { value: 'issues', labelKey: 'Issues Only' },
  { value: 'unhealthy', labelKey: 'Unhealthy', dotClass: 'bg-rose-500' },
  { value: 'degraded', labelKey: 'Degraded', dotClass: 'bg-amber-500' },
  { value: 'healthy', labelKey: 'Healthy', dotClass: 'bg-emerald-500' },
  { value: 'idle', labelKey: 'No Traffic', dotClass: 'bg-muted-foreground/50' },
]

function VirtualizedPulseMatrix(props: {
  channels: ChannelHealthSummary[]
  selectedChannelId: number | null
  locale: string
  axisStartLabel: string
  axisEndLabel: string
  onSelectChannel: (channelId: number) => void
}) {
  const { t } = useTranslation()
  const [scrollTop, setScrollTop] = useState(0)
  const shouldVirtualize = props.channels.length > VIRTUALIZE_ROW_THRESHOLD

  const totalHeight = props.channels.length * MATRIX_ROW_HEIGHT_PX
  const maxScrollTop = Math.max(0, totalHeight - MATRIX_VIEWPORT_HEIGHT_PX)
  const clampedScrollTop = Math.min(scrollTop, maxScrollTop)

  const startIndex = shouldVirtualize
    ? Math.max(
        0,
        Math.floor(clampedScrollTop / MATRIX_ROW_HEIGHT_PX) -
          MATRIX_OVERSCAN_ROWS
      )
    : 0
  const visibleCount =
    Math.ceil(MATRIX_VIEWPORT_HEIGHT_PX / MATRIX_ROW_HEIGHT_PX) +
    MATRIX_OVERSCAN_ROWS * 2
  const endIndex = shouldVirtualize
    ? Math.min(props.channels.length, startIndex + visibleCount)
    : props.channels.length
  const visibleSlice = shouldVirtualize
    ? props.channels.slice(startIndex, endIndex)
    : props.channels

  return (
    <div
      className='hover-scrollbar max-h-[420px] overflow-auto'
      onScroll={
        shouldVirtualize
          ? (event) => setScrollTop(event.currentTarget.scrollTop)
          : undefined
      }
    >
      {/* Sticky Column Headers */}
      <div
        className={cn(
          'border-border/70 bg-muted/40 text-muted-foreground sticky top-0 z-10 grid min-w-[860px] items-center gap-3 border-b px-3.5 py-2 text-[11px] font-medium backdrop-blur-sm',
          MATRIX_GRID_COLS
        )}
      >
        <span>{t('Channel')}</span>
        <span>{t('Status')}</span>
        <span>{t('Success Rate')}</span>
        <span>{t('Avg Latency')}</span>
        <span>
          {t('Errors')} / {t('Top Error')}
        </span>
        <span className='flex items-center justify-between gap-2'>
          <span className='inline-flex items-center gap-1'>
            <Activity className='size-3 text-emerald-500' />
            {t('Health Pulse')}
          </span>
          {props.axisStartLabel && props.axisEndLabel && (
            <span className='text-muted-foreground/75 font-mono text-[10px] font-normal tabular-nums'>
              {props.axisStartLabel} → {props.axisEndLabel}
            </span>
          )}
        </span>
        <span />
      </div>

      {shouldVirtualize ? (
        <div
          className='relative min-w-[860px]'
          style={{ height: `${totalHeight}px` }}
        >
          <div
            className='absolute top-0 left-0 w-full'
            style={{
              transform: `translateY(${startIndex * MATRIX_ROW_HEIGHT_PX}px)`,
            }}
          >
            {visibleSlice.map((item) => (
              <ChannelMatrixRow
                key={item.channel_id}
                item={item}
                selected={props.selectedChannelId === item.channel_id}
                locale={props.locale}
                onSelect={() => props.onSelectChannel(item.channel_id)}
                fixedHeight
              />
            ))}
          </div>
        </div>
      ) : (
        <div>
          {props.channels.map((item) => (
            <ChannelMatrixRow
              key={item.channel_id}
              item={item}
              selected={props.selectedChannelId === item.channel_id}
              locale={props.locale}
              onSelect={() => props.onSelectChannel(item.channel_id)}
            />
          ))}
        </div>
      )}
    </div>
  )
}

export function ChannelHealthSelector(props: ChannelHealthSelectorProps) {
  const { t, i18n } = useTranslation()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language) ?? 'en'
  const [search, setSearch] = useState('')
  const [statusFilter, setStatusFilter] =
    useState<ChannelHealthFleetFilter>('all')
  const [groupFilter, setGroupFilter] = useState<string>(ALL_FILTER)
  const [typeFilter, setTypeFilter] = useState<string>(ALL_FILTER)
  const [errorFilter, setErrorFilter] = useState<string | null>(null)
  const [sortBy, setSortBy] = useState<ChannelHealthChannelSort>('severity')
  const [manualViewMode, setManualViewMode] = useState<SelectorViewMode | null>(
    null
  )

  const defaultViewMode: SelectorViewMode =
    props.channels.length >= LARGE_FLEET_THRESHOLD ? 'groups' : 'matrix'
  const viewMode: SelectorViewMode = manualViewMode ?? defaultViewMode

  const fleet = useMemo(
    () => summarizeFleetHealth(props.channels),
    [props.channels]
  )
  const fleetMeta = getHealthStatusMeta(fleet.status)
  const issueCount = fleet.unhealthy + fleet.degraded

  const counts = useMemo<Record<ChannelHealthFleetFilter, number>>(
    () => ({
      all: fleet.totalChannels,
      issues: issueCount,
      unhealthy: fleet.unhealthy,
      degraded: fleet.degraded,
      healthy: fleet.healthy,
      idle: fleet.idle,
    }),
    [fleet, issueCount]
  )

  const errorClusters = useMemo(
    () => aggregateFleetErrorClusters(props.channels, 6),
    [props.channels]
  )

  const groupOptions = useMemo(() => {
    const map = new Map<string, number>()
    for (const ch of props.channels) {
      for (const g of getSummaryChannelGroups(ch)) {
        map.set(g, (map.get(g) ?? 0) + 1)
      }
    }
    return [...map.entries()]
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .map(([name, count]) => ({
        value: name,
        label: `${name} (${count})`,
      }))
  }, [props.channels])

  const groupSelectItems = useMemo(() => {
    const items: Record<string, string> = {
      [ALL_FILTER]: t('All Groups'),
    }
    for (const opt of groupOptions) {
      items[opt.value] = opt.label
    }
    return items
  }, [groupOptions, t])

  const providerTypeOptions = useMemo(() => {
    const map = new Map<number, number>()
    for (const ch of props.channels) {
      const chType = ch.channel_type ?? 0
      if (chType > 0) {
        map.set(chType, (map.get(chType) ?? 0) + 1)
      }
    }
    return [...map.entries()]
      .sort((a, b) => b[1] - a[1] || a[0] - b[0])
      .map(([type, count]) => ({
        value: String(type),
        label: `${t(getChannelTypeLabel(type))} (${count})`,
      }))
  }, [props.channels, t])

  const typeSelectItems = useMemo(() => {
    const items: Record<string, string> = {
      [ALL_FILTER]: t('All Types'),
    }
    for (const opt of providerTypeOptions) {
      items[opt.value] = opt.label
    }
    return items
  }, [providerTypeOptions, t])

  const sortLabels: Record<ChannelHealthChannelSort, string> = useMemo(
    () => ({
      severity: t('Sort: Severity'),
      success_rate_asc: t('Sort: Lowest Success Rate'),
      errors_desc: t('Sort: Most Errors'),
      latency_desc: t('Sort: Highest Latency'),
      requests_desc: t('Sort: Most Requests'),
    }),
    [t]
  )

  const filteredChannels = useMemo(() => {
    const keyword = search.trim().toLowerCase()
    const matched = props.channels.filter((item) => {
      if (statusFilter === 'issues') {
        if (item.status !== 'unhealthy' && item.status !== 'degraded') {
          return false
        }
      } else if (statusFilter !== 'all' && item.status !== statusFilter) {
        return false
      }
      if (
        groupFilter !== ALL_FILTER &&
        !getSummaryChannelGroups(item).includes(groupFilter)
      ) {
        return false
      }
      if (
        typeFilter !== ALL_FILTER &&
        String(item.channel_type ?? 0) !== typeFilter
      ) {
        return false
      }
      if (errorFilter && getSummaryTopErrorKey(item) !== errorFilter) {
        return false
      }
      if (!keyword) {
        return true
      }
      const name = (item.channel_name ?? '').toLowerCase()
      const tag = (item.tag ?? '').toLowerCase()
      const groupsMatch = getSummaryChannelGroups(item).some((g) =>
        g.toLowerCase().includes(keyword)
      )
      return (
        name.includes(keyword) ||
        tag.includes(keyword) ||
        groupsMatch ||
        String(item.channel_id).includes(keyword)
      )
    })
    return sortChannelHealthSummaries(matched, sortBy)
  }, [
    props.channels,
    search,
    statusFilter,
    groupFilter,
    typeFilter,
    errorFilter,
    sortBy,
  ])

  const hasActiveFilters = Boolean(
    search.trim() ||
    statusFilter !== 'all' ||
    groupFilter !== ALL_FILTER ||
    typeFilter !== ALL_FILTER ||
    errorFilter
  )

  const resetAllFilters = () => {
    setSearch('')
    setStatusFilter('all')
    setGroupFilter(ALL_FILTER)
    setTypeFilter(ALL_FILTER)
    setErrorFilter(null)
  }

  const handleDrillDown = (
    dimension: ChannelHealthRollupDimension,
    key: string,
    targetView: 'matrix' | 'heatmap'
  ) => {
    if (dimension === 'group') {
      setGroupFilter(key)
    } else if (dimension === 'provider') {
      setTypeFilter(key)
    }
    setManualViewMode(targetView)
  }

  const sampleTimeline = useMemo(
    () =>
      filteredChannels.find((ch) => (ch.timeline?.length ?? 0) > 0)?.timeline ??
      [],
    [filteredChannels]
  )
  const axisStartTs = props.windowStart ?? sampleTimeline[0]?.ts ?? 0
  const axisEndTs = props.windowEnd ?? sampleTimeline.at(-1)?.ts ?? 0
  const windowValue = props.windowValue ?? '24h'
  const axisStartLabel = formatTimelineTick(axisStartTs, windowValue, locale)
  const axisEndLabel = formatTimelineTick(axisEndTs, windowValue, locale)

  const totalForBar = Math.max(fleet.totalChannels, 1)
  const proportionSegments: Array<{
    status: ChannelHealthFleetFilter
    count: number
    pct: number
    barClass: string
    labelKey: string
  }> = [
    {
      status: 'unhealthy',
      count: fleet.unhealthy,
      pct: (fleet.unhealthy / totalForBar) * 100,
      barClass: 'bg-rose-500 hover:bg-rose-400',
      labelKey: 'Unhealthy',
    },
    {
      status: 'degraded',
      count: fleet.degraded,
      pct: (fleet.degraded / totalForBar) * 100,
      barClass: 'bg-amber-500 hover:bg-amber-400',
      labelKey: 'Degraded',
    },
    {
      status: 'healthy',
      count: fleet.healthy,
      pct: (fleet.healthy / totalForBar) * 100,
      barClass: 'bg-emerald-500 hover:bg-emerald-400',
      labelKey: 'Healthy',
    },
    {
      status: 'idle',
      count: fleet.idle,
      pct: (fleet.idle / totalForBar) * 100,
      barClass: 'bg-muted-foreground/30 hover:bg-muted-foreground/45',
      labelKey: 'No Traffic',
    },
  ]

  let selectorBody: ReactNode
  if (filteredChannels.length === 0) {
    selectorBody = (
      <div className='p-4'>
        <EmptyState
          className='min-h-[120px] py-4'
          title={t('No matching channels')}
          description={t(
            'Try clearing the channel search or health status filter.'
          )}
        />
      </div>
    )
  } else if (viewMode === 'groups') {
    selectorBody = (
      <ChannelHealthGroupRollup
        channels={filteredChannels}
        selectedChannelId={props.selectedChannelId}
        sortBy={sortBy}
        locale={locale}
        axisStartLabel={axisStartLabel}
        axisEndLabel={axisEndLabel}
        onSelectChannel={props.onSelectChannel}
        onDrillDown={handleDrillDown}
      />
    )
  } else if (viewMode === 'heatmap') {
    selectorBody = (
      <ChannelHealthHeatmap
        channels={filteredChannels}
        selectedChannelId={props.selectedChannelId}
        sortBy={sortBy}
        locale={locale}
        onSelectChannel={props.onSelectChannel}
        onFilterGroup={(groupName) => setGroupFilter(groupName)}
      />
    )
  } else {
    selectorBody = (
      <VirtualizedPulseMatrix
        channels={filteredChannels}
        selectedChannelId={props.selectedChannelId}
        locale={locale}
        axisStartLabel={axisStartLabel}
        axisEndLabel={axisEndLabel}
        onSelectChannel={props.onSelectChannel}
      />
    )
  }

  return (
    <section className='bg-card overflow-hidden rounded-2xl border shadow-xs'>
      {/* Fleet Overview, Proportion Bar & Filter Controls */}
      <div className='border-border/70 space-y-2.5 border-b px-4 py-3 sm:px-5'>
        {/* Row 1: Fleet KPIs + 3-View Mode Switcher */}
        <div className='flex flex-col gap-2.5 xl:flex-row xl:items-center xl:justify-between'>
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
                      {t('{{count}} errors', {
                        count: formatNumber(fleet.errorCount, locale),
                      })}
                    </span>
                  </>
                )}
              </div>
            )}
          </div>

          {/* 3-View Mode Switcher: Group Rollup | Heatmap | Pulse Matrix */}
          <ToggleGroup
            value={[viewMode]}
            onValueChange={(values) => {
              const next = values[0]
              if (
                next === 'groups' ||
                next === 'heatmap' ||
                next === 'matrix'
              ) {
                setManualViewMode(next)
              }
            }}
            variant='outline'
            size='sm'
            aria-label={t('Health Pulse')}
          >
            <ToggleGroupItem
              value='groups'
              aria-label={t('Group Rollup')}
              className='h-8 gap-1.5 px-2.5 text-xs'
            >
              <Layers className='size-3.5' />
              <span>{t('Group Rollup')}</span>
            </ToggleGroupItem>
            <ToggleGroupItem
              value='heatmap'
              aria-label={t('Heatmap')}
              className='h-8 gap-1.5 px-2.5 text-xs'
            >
              <LayoutGrid className='size-3.5' />
              <span>{t('Heatmap')}</span>
            </ToggleGroupItem>
            <ToggleGroupItem
              value='matrix'
              aria-label={t('Matrix view')}
              className='h-8 gap-1.5 px-2.5 text-xs'
            >
              <LayoutList className='size-3.5' />
              <span>{t('Matrix view')}</span>
            </ToggleGroupItem>
          </ToggleGroup>
        </div>

        {/* Row 2: Interactive Fleet Health Proportion Bar */}
        <div
          className='bg-muted/70 flex h-2 w-full overflow-hidden rounded-full'
          role='group'
          aria-label={t('Channel Health Mix')}
        >
          {proportionSegments.map((seg) => {
            if (seg.count <= 0) return null
            const active = statusFilter === seg.status
            return (
              <button
                key={seg.status}
                type='button'
                title={`${t(seg.labelKey)}: ${formatNumber(seg.count, locale)} (${Math.round(seg.pct)}%)`}
                aria-label={`${t(seg.labelKey)} ${seg.count}`}
                onClick={() =>
                  setStatusFilter((prev) =>
                    prev === seg.status ? 'all' : seg.status
                  )
                }
                className={cn(
                  'h-full transition-all',
                  seg.barClass,
                  statusFilter !== 'all' && !active && 'opacity-35'
                )}
                style={{ width: `${seg.pct}%` }}
              />
            )
          })}
        </div>

        {/* Row 3: Status Filter Pills + Search / Group / Type / Sort */}
        <div className='flex flex-col gap-2 xl:flex-row xl:items-center xl:justify-between'>
          <div className='bg-muted/50 inline-flex flex-wrap items-center gap-0.5 rounded-lg p-0.5'>
            {STATUS_FILTER_OPTIONS.map((option) => {
              const active = statusFilter === option.value
              const count = counts[option.value]
              if (option.value === 'issues' && issueCount === 0 && !active) {
                return null
              }
              let pillToneClass = 'text-muted-foreground hover:text-foreground'
              if (active) {
                pillToneClass =
                  'bg-background text-foreground font-medium shadow-2xs hover:bg-background'
              } else if (option.value === 'issues') {
                pillToneClass =
                  'text-rose-700 hover:bg-rose-500/10 hover:text-rose-700 dark:text-rose-300'
              }
              return (
                <Button
                  key={option.value}
                  type='button'
                  size='sm'
                  variant='ghost'
                  className={cn(
                    'h-7 gap-1.5 rounded-md px-2 text-xs',
                    pillToneClass
                  )}
                  onClick={() => setStatusFilter(option.value)}
                >
                  {option.value === 'issues' && (
                    <AlertTriangle
                      className='size-3 shrink-0 text-rose-500'
                      aria-hidden='true'
                    />
                  )}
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
                    {formatNumber(count, locale)}
                  </span>
                </Button>
              )
            })}
          </div>

          <div className='flex flex-wrap items-center gap-2'>
            <div className='relative w-full sm:w-48'>
              <Search className='text-muted-foreground pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2' />
              <Input
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                placeholder={t('Filter channels by name or ID...')}
                className='h-8 pl-8 text-xs'
              />
            </div>

            {groupOptions.length > 1 && (
              <Select
                value={groupFilter}
                onValueChange={(value) => {
                  if (value) {
                    setGroupFilter(value)
                  }
                }}
                items={groupSelectItems}
              >
                <SelectTrigger size='sm' className='h-8 min-w-[122px] text-xs'>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent align='end'>
                  <SelectItem value={ALL_FILTER}>{t('All Groups')}</SelectItem>
                  {groupOptions.map((opt) => (
                    <SelectItem key={opt.value} value={opt.value}>
                      {opt.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}

            {providerTypeOptions.length > 1 && (
              <Select
                value={typeFilter}
                onValueChange={(value) => {
                  if (value) {
                    setTypeFilter(value)
                  }
                }}
                items={typeSelectItems}
              >
                <SelectTrigger size='sm' className='h-8 min-w-[120px] text-xs'>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent align='end'>
                  <SelectItem value={ALL_FILTER}>{t('All Types')}</SelectItem>
                  {providerTypeOptions.map((opt) => (
                    <SelectItem key={opt.value} value={opt.value}>
                      {opt.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}

            <Select
              value={sortBy}
              onValueChange={(value) => {
                if (value) {
                  setSortBy(value as ChannelHealthChannelSort)
                }
              }}
              items={sortLabels}
            >
              <SelectTrigger size='sm' className='h-8 min-w-[146px] text-xs'>
                <SelectValue />
              </SelectTrigger>
              <SelectContent align='end'>
                {(
                  Object.keys(sortLabels) as Array<ChannelHealthChannelSort>
                ).map((key) => (
                  <SelectItem key={key} value={key}>
                    {sortLabels[key]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        </div>

        {/* Row 4: Fleet Top Error Clusters & Active Filter Reset */}
        {(errorClusters.length > 0 || hasActiveFilters) && (
          <div className='flex flex-wrap items-center justify-between gap-2 pt-0.5'>
            <div className='flex flex-wrap items-center gap-1.5'>
              {errorClusters.length > 0 && (
                <span className='text-muted-foreground text-[11px]'>
                  {t('Top Fleet Errors')}:
                </span>
              )}
              {errorClusters.map((cluster) => {
                const active = errorFilter === cluster.key
                const tone = getErrorCodeTone(
                  cluster.statusCode,
                  cluster.errorCode
                )
                return (
                  <button
                    key={cluster.key}
                    type='button'
                    aria-pressed={active}
                    onClick={() =>
                      setErrorFilter((prev) =>
                        prev === cluster.key ? null : cluster.key
                      )
                    }
                    className={cn(
                      'inline-flex h-6 items-center gap-1.5 rounded-md border px-2 font-mono text-[11px] tabular-nums transition-all',
                      active
                        ? 'border-primary bg-primary/10 text-primary ring-primary/25 font-semibold ring-1'
                        : tone.badgeClass
                    )}
                  >
                    <span>
                      {formatCompactErrorCode(
                        cluster.statusCode,
                        cluster.errorCode
                      )}
                    </span>
                    <span className='opacity-75'>
                      ×{formatNumber(cluster.totalErrorCount, locale)}
                    </span>
                    <span className='opacity-65'>
                      ·{' '}
                      {t('{{count}} ch', {
                        count: formatNumber(cluster.affectedChannels, locale),
                      })}
                    </span>
                  </button>
                )
              })}
            </div>

            {hasActiveFilters && (
              <Button
                type='button'
                variant='ghost'
                size='sm'
                className='text-muted-foreground hover:text-foreground h-6 gap-1 px-2 text-[11px]'
                onClick={resetAllFilters}
              >
                <X className='size-3' />
                {t('Reset filters')}
              </Button>
            )}
          </div>
        )}
      </div>

      {/* Body: Group Rollup | Heatmap | Virtualized Pulse Matrix */}
      <TooltipProvider delay={80}>{selectorBody}</TooltipProvider>

      {/* Unified Bottom Legend & Match Count */}
      {filteredChannels.length > 0 && (
        <div className='border-border/60 bg-muted/20 flex flex-wrap items-center justify-between gap-3 border-t px-4 py-2 text-[11px]'>
          <div className='flex flex-wrap items-center gap-3'>
            <div className='flex items-center gap-1.5'>
              <span className='text-muted-foreground'>{t('Poor')}</span>
              <span
                aria-hidden='true'
                className='h-2 w-24 rounded-full bg-gradient-to-r from-rose-500 via-amber-500 to-emerald-600'
              />
              <span className='text-muted-foreground'>{t('Good')}</span>
            </div>
            <span className='text-muted-foreground inline-flex items-center gap-1'>
              <span className='size-2 rounded-full bg-emerald-500' />
              {t('Healthy')}
            </span>
            <span className='text-muted-foreground inline-flex items-center gap-1'>
              <span className='size-2 rounded-full bg-amber-500' />
              {t('Degraded')}
            </span>
            <span className='text-muted-foreground inline-flex items-center gap-1'>
              <span className='size-2 rounded-full bg-rose-500' />
              {t('Unhealthy')}
            </span>
            <span className='text-muted-foreground inline-flex items-center gap-1'>
              <span className='bg-muted-foreground/30 size-2 rounded-full' />
              {t('No Traffic')}
            </span>
          </div>

          <span className='text-muted-foreground font-mono tabular-nums'>
            {hasActiveFilters
              ? t('Showing {{shown}} of {{total}} channels', {
                  shown: formatNumber(filteredChannels.length, locale),
                  total: formatNumber(props.channels.length, locale),
                })
              : t('{{count}} channels', {
                  count: formatNumber(filteredChannels.length, locale),
                })}
          </span>
        </div>
      )}
    </section>
  )
}
