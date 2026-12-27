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
import { ExternalLink, Grid2x2, Layers } from 'lucide-react'
import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { GroupBadge } from '@/components/group-badge'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { formatNumber } from '@/lib/format'
import { cn } from '@/lib/utils'

import {
  buildChannelHealthRollups,
  formatCompactErrorCode,
  formatHealthLatency,
  formatHealthPercent,
  getErrorCodeTone,
  getHealthStatusMeta,
  getHeatmapTileClass,
  getLatencyToneClass,
  getSummaryChannelGroups,
  type ChannelHealthChannelSort,
} from '../lib/channel-health'
import type { ChannelHealthSummary } from '../types'

interface ChannelHealthHeatmapProps {
  channels: ChannelHealthSummary[]
  selectedChannelId: number | null
  sortBy: ChannelHealthChannelSort
  locale: string
  onSelectChannel: (channelId: number) => void
  onFilterGroup: (groupName: string) => void
}

type HeatmapLayoutMode = 'grouped' | 'flat'

function getTileSizeClass(totalChannels: number): string {
  if (totalChannels <= 60) {
    return 'h-6 min-w-6 px-1 text-[10px] rounded-[5px]'
  }
  if (totalChannels <= 300) {
    return 'size-4 rounded-[3px]'
  }
  return 'size-3 rounded-[2px]'
}

function HeatmapInspectionRibbon(props: {
  item: ChannelHealthSummary | null
  isHovered: boolean
  locale: string
}) {
  const { t } = useTranslation()
  const item = props.item

  if (!item) {
    return (
      <div className='text-muted-foreground flex min-h-8 items-center text-xs'>
        {t('Hover any tile to preview metrics; click to open channel details')}
      </div>
    )
  }

  const statusMeta = getHealthStatusMeta(item.status)
  const hasTraffic = item.total_requests > 0
  const groups = getSummaryChannelGroups(item)
  const topCodeTone = item.top_error_code
    ? getErrorCodeTone(item.top_status_code ?? 0, item.top_error_code)
    : null
  const avgLatency = item.avg_latency_ms ?? 0

  return (
    <div className='flex min-h-8 flex-wrap items-center justify-between gap-x-3 gap-y-1 text-xs tabular-nums'>
      <div className='flex min-w-0 flex-wrap items-center gap-2'>
        <span
          className={cn('size-2 shrink-0 rounded-full', statusMeta.dotClass)}
          aria-hidden='true'
        />
        <span className='text-foreground max-w-[220px] truncate font-semibold'>
          {item.channel_name || `#${item.channel_id}`}
        </span>
        <span className='text-muted-foreground font-mono text-[11px]'>
          #{item.channel_id}
        </span>
        {groups.slice(0, 2).map((groupName) => (
          <GroupBadge
            key={groupName}
            group={groupName}
            className='h-4.5 px-1.5 text-[10px]'
          />
        ))}
        <Badge
          variant='outline'
          className={cn('h-4.5 px-1.5 text-[10px]', statusMeta.badgeClass)}
        >
          {t(statusMeta.labelKey)}
        </Badge>
      </div>

      <div className='flex flex-wrap items-center gap-2.5 font-mono text-[11px]'>
        <span className={cn('font-semibold', statusMeta.textClass)}>
          {hasTraffic
            ? formatHealthPercent(item.success_rate, props.locale)
            : '--'}
        </span>
        <span className='text-muted-foreground'>
          {hasTraffic
            ? `${formatNumber(item.success_count, props.locale)}/${formatNumber(item.total_requests, props.locale)}`
            : '0'}
        </span>
        {avgLatency > 0 && (
          <span className={getLatencyToneClass(avgLatency)}>
            {formatHealthLatency(avgLatency, props.locale)}
          </span>
        )}
        {item.error_count > 0 && (
          <span className='text-rose-600 dark:text-rose-400'>
            {t('{{count}} errors', {
              count: formatNumber(item.error_count, props.locale),
            })}
          </span>
        )}
        {item.top_error_code && topCodeTone && (
          <Badge
            variant='outline'
            className={cn(
              'h-4.5 rounded px-1.5 font-mono text-[10px]',
              topCodeTone.badgeClass
            )}
          >
            {formatCompactErrorCode(
              item.top_status_code ?? 0,
              item.top_error_code
            )}{' '}
            ×{formatNumber(item.top_error_count ?? 0, props.locale)}
          </Badge>
        )}
        {!props.isHovered && (
          <span className='text-muted-foreground/75 font-sans text-[10px]'>
            ({t('Selected')})
          </span>
        )}
      </div>
    </div>
  )
}

export function ChannelHealthHeatmap(props: ChannelHealthHeatmapProps) {
  const { t } = useTranslation()
  const [layoutMode, setLayoutMode] = useState<HeatmapLayoutMode>('grouped')
  const [hoveredId, setHoveredId] = useState<number | null>(null)

  const channelById = useMemo(() => {
    const map = new Map<number, ChannelHealthSummary>()
    for (const ch of props.channels) {
      map.set(ch.channel_id, ch)
    }
    return map
  }, [props.channels])

  const groupRollups = useMemo(
    () => buildChannelHealthRollups(props.channels, 'group', props.sortBy),
    [props.channels, props.sortBy]
  )

  const hoveredChannel =
    hoveredId != null ? (channelById.get(hoveredId) ?? null) : null
  const selectedChannel =
    props.selectedChannelId != null
      ? (channelById.get(props.selectedChannelId) ?? null)
      : null
  const inspectedChannel = hoveredChannel ?? selectedChannel

  const showTileId = props.channels.length <= 60
  const tileSizeClass = getTileSizeClass(props.channels.length)

  return (
    <div>
      {/* Heatmap Mode & Live Inspection Ribbon */}
      <div className='border-border/60 bg-muted/25 space-y-2 border-b px-4 py-2.5'>
        <div className='flex flex-wrap items-center justify-between gap-2'>
          <div className='bg-muted/70 inline-flex items-center gap-0.5 rounded-lg p-0.5'>
            <Button
              type='button'
              size='sm'
              variant='ghost'
              className={cn(
                'h-6.5 gap-1 rounded-md px-2.5 text-xs',
                layoutMode === 'grouped'
                  ? 'bg-background text-foreground font-medium shadow-2xs hover:bg-background'
                  : 'text-muted-foreground hover:text-foreground'
              )}
              onClick={() => setLayoutMode('grouped')}
            >
              <Layers className='size-3' />
              {t('Grouped by Group')}
            </Button>
            <Button
              type='button'
              size='sm'
              variant='ghost'
              className={cn(
                'h-6.5 gap-1 rounded-md px-2.5 text-xs',
                layoutMode === 'flat'
                  ? 'bg-background text-foreground font-medium shadow-2xs hover:bg-background'
                  : 'text-muted-foreground hover:text-foreground'
              )}
              onClick={() => setLayoutMode('flat')}
            >
              <Grid2x2 className='size-3' />
              {t('Flat Grid')}
            </Button>
          </div>

          <span className='text-muted-foreground font-mono text-[11px] tabular-nums'>
            {t('{{count}} channels mapped', {
              count: formatNumber(props.channels.length, props.locale),
            })}
          </span>
        </div>

        <div className='border-border/60 bg-background/85 rounded-lg border px-3 py-1.5'>
          <HeatmapInspectionRibbon
            item={inspectedChannel}
            isHovered={hoveredChannel != null}
            locale={props.locale}
          />
        </div>
      </div>

      {/* Tile Wall */}
      <div className='hover-scrollbar max-h-[420px] overflow-auto p-3.5 sm:p-4'>
        {layoutMode === 'grouped' ? (
          <div className='grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3'>
            {groupRollups.map((group) => {
              const statusMeta = getHealthStatusMeta(group.status)
              const hasTraffic = group.totalRequests > 0
              let groupCardToneClass = 'border-border/60 bg-background/60'
              if (group.unhealthyChannels > 0) {
                groupCardToneClass = 'border-rose-500/25 bg-rose-500/[0.02]'
              } else if (group.degradedChannels > 0) {
                groupCardToneClass = 'border-amber-500/25 bg-amber-500/[0.02]'
              }
              return (
                <div
                  key={group.key}
                  className={cn(
                    'flex flex-col gap-2.5 rounded-xl border p-3',
                    groupCardToneClass
                  )}
                >
                  <div className='flex items-center justify-between gap-2'>
                    <div className='flex min-w-0 items-center gap-1.5'>
                      <GroupBadge
                        group={group.key}
                        className='h-5 px-1.5 text-[11px] font-semibold'
                      />
                      <span className='text-muted-foreground font-mono text-[11px] tabular-nums'>
                        {formatNumber(group.totalChannels, props.locale)}
                      </span>
                    </div>

                    <div className='flex shrink-0 items-center gap-1.5 font-mono text-[11px] tabular-nums'>
                      {group.unhealthyChannels > 0 && (
                        <span className='font-semibold text-rose-600 dark:text-rose-400'>
                          {formatNumber(group.unhealthyChannels, props.locale)}{' '}
                          {t('Unhealthy')}
                        </span>
                      )}
                      {group.degradedChannels > 0 && (
                        <span className='text-amber-600 dark:text-amber-400'>
                          {formatNumber(group.degradedChannels, props.locale)}{' '}
                          {t('Degraded')}
                        </span>
                      )}
                      <span
                        className={cn(
                          'font-semibold',
                          hasTraffic
                            ? statusMeta.textClass
                            : 'text-muted-foreground/60'
                        )}
                      >
                        {hasTraffic
                          ? formatHealthPercent(group.successRate, props.locale)
                          : '--'}
                      </span>
                      <button
                        type='button'
                        title={t('Filter by this group')}
                        aria-label={t('Filter by this group')}
                        onClick={() => props.onFilterGroup(group.key)}
                        className='text-muted-foreground hover:text-foreground rounded p-0.5 transition-colors'
                      >
                        <ExternalLink className='size-3' />
                      </button>
                    </div>
                  </div>

                  <div className='flex flex-wrap gap-1'>
                    {group.channels.map((ch) => {
                      const isSelected =
                        props.selectedChannelId === ch.channel_id
                      const label = `${ch.channel_name || `#${ch.channel_id}`} (#${ch.channel_id})`
                      return (
                        <button
                          key={`${group.key}:${ch.channel_id}`}
                          type='button'
                          aria-label={label}
                          aria-current={isSelected ? 'true' : undefined}
                          onMouseEnter={() => setHoveredId(ch.channel_id)}
                          onFocus={() => setHoveredId(ch.channel_id)}
                          onMouseLeave={() =>
                            setHoveredId((prev) =>
                              prev === ch.channel_id ? null : prev
                            )
                          }
                          onClick={() => props.onSelectChannel(ch.channel_id)}
                          className={cn(
                            'inline-flex shrink-0 items-center justify-center font-mono text-white/95 transition-transform hover:z-10 hover:scale-115 focus-visible:z-10 focus-visible:ring-2 focus-visible:outline-none',
                            tileSizeClass,
                            getHeatmapTileClass(ch),
                            isSelected &&
                              'ring-primary ring-offset-background z-10 ring-2 ring-offset-1'
                          )}
                        >
                          {showTileId ? `#${ch.channel_id}` : null}
                        </button>
                      )
                    })}
                  </div>
                </div>
              )
            })}
          </div>
        ) : (
          <div className='flex flex-wrap gap-1'>
            {props.channels.map((ch) => {
              const isSelected = props.selectedChannelId === ch.channel_id
              const label = `${ch.channel_name || `#${ch.channel_id}`} (#${ch.channel_id})`
              return (
                <button
                  key={ch.channel_id}
                  type='button'
                  aria-label={label}
                  aria-current={isSelected ? 'true' : undefined}
                  onMouseEnter={() => setHoveredId(ch.channel_id)}
                  onFocus={() => setHoveredId(ch.channel_id)}
                  onMouseLeave={() =>
                    setHoveredId((prev) =>
                      prev === ch.channel_id ? null : prev
                    )
                  }
                  onClick={() => props.onSelectChannel(ch.channel_id)}
                  className={cn(
                    'inline-flex shrink-0 items-center justify-center font-mono text-white/95 transition-transform hover:z-10 hover:scale-115 focus-visible:z-10 focus-visible:ring-2 focus-visible:outline-none',
                    tileSizeClass,
                    getHeatmapTileClass(ch),
                    isSelected &&
                      'ring-primary ring-offset-background z-10 ring-2 ring-offset-1'
                  )}
                >
                  {showTileId ? `#${ch.channel_id}` : null}
                </button>
              )
            })}
          </div>
        )}
      </div>
    </div>
  )
}
