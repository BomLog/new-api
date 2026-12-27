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
  ChevronDown,
  ChevronRight,
  ExternalLink,
  Layers,
  LayoutGrid,
  Server,
  Tag,
} from 'lucide-react'
import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { GroupBadge } from '@/components/group-badge'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { formatNumber } from '@/lib/format'
import { getLobeIcon } from '@/lib/lobe-icon'
import { cn } from '@/lib/utils'

import { getChannelTypeIcon, getChannelTypeLabel } from '../lib'
import {
  buildChannelHealthRollups,
  formatCompactErrorCode,
  formatHealthLatency,
  formatHealthPercent,
  getErrorCodeTone,
  getHealthStatusMeta,
  getLatencyToneClass,
  UNTAGGED_ROLLUP_KEY,
  type ChannelHealthChannelSort,
  type ChannelHealthRollupDimension,
  type ChannelHealthRollupRow,
} from '../lib/channel-health'
import type { ChannelHealthSummary } from '../types'
import {
  ChannelMatrixRow,
  ChannelPulseStrip,
} from './channel-health-pulse-strip'

interface ChannelHealthGroupRollupProps {
  channels: ChannelHealthSummary[]
  selectedChannelId: number | null
  sortBy: ChannelHealthChannelSort
  locale: string
  axisStartLabel: string
  axisEndLabel: string
  onSelectChannel: (channelId: number) => void
  onDrillDown: (
    dimension: ChannelHealthRollupDimension,
    key: string,
    targetView: 'matrix' | 'heatmap'
  ) => void
}

const INLINE_PREVIEW_LIMIT = 10

const ROLLUP_GRID_COLS =
  'grid-cols-[minmax(200px,1.5fr)_170px_118px_82px_138px_minmax(190px,1.55fr)_24px]'

function RollupIdentityCell(props: {
  row: ChannelHealthRollupRow
  locale: string
}) {
  const { t } = useTranslation()
  const row = props.row

  if (row.dimension === 'provider') {
    const typeNum = row.providerType ?? 0
    const iconName = getChannelTypeIcon(typeNum)
    const icon = typeNum > 0 ? getLobeIcon(`${iconName}.Color`, 15) : null
    const label = typeNum > 0 ? t(getChannelTypeLabel(typeNum)) : t('Unknown')
    return (
      <div className='flex min-w-0 items-center gap-2'>
        <span
          aria-hidden='true'
          className='border-border/60 bg-background flex size-7 shrink-0 items-center justify-center rounded-lg border shadow-2xs'
        >
          {icon ?? <Server className='text-muted-foreground size-3.5' />}
        </span>
        <div className='min-w-0'>
          <div className='text-foreground truncate text-[13px] font-semibold'>
            {label}
          </div>
          <div className='text-muted-foreground font-mono text-[11px] tabular-nums'>
            {t('{{count}} channels', {
              count: formatNumber(row.totalChannels, props.locale),
            })}
          </div>
        </div>
      </div>
    )
  }

  if (row.dimension === 'tag') {
    const isUntagged = row.key === UNTAGGED_ROLLUP_KEY
    return (
      <div className='flex min-w-0 items-center gap-2'>
        <span
          aria-hidden='true'
          className='border-border/60 bg-muted/50 flex size-7 shrink-0 items-center justify-center rounded-lg border'
        >
          <Tag className='text-muted-foreground size-3.5' />
        </span>
        <div className='min-w-0'>
          <div
            className={cn(
              'truncate text-[13px] font-semibold',
              isUntagged ? 'text-muted-foreground italic' : 'text-foreground'
            )}
          >
            {isUntagged ? t('Untagged') : row.key}
          </div>
          <div className='text-muted-foreground font-mono text-[11px] tabular-nums'>
            {t('{{count}} channels', {
              count: formatNumber(row.totalChannels, props.locale),
            })}
          </div>
        </div>
      </div>
    )
  }

  return (
    <div className='flex min-w-0 items-center gap-2'>
      <GroupBadge group={row.key} className='h-6 px-2 text-xs font-semibold' />
      <span className='text-muted-foreground shrink-0 font-mono text-[11px] tabular-nums'>
        {t('{{count}} channels', {
          count: formatNumber(row.totalChannels, props.locale),
        })}
      </span>
    </div>
  )
}

function RollupDistributionCell(props: {
  row: ChannelHealthRollupRow
  locale: string
}) {
  const { t } = useTranslation()
  const row = props.row
  const total = Math.max(row.totalChannels, 1)
  const unhealthyPct = (row.unhealthyChannels / total) * 100
  const degradedPct = (row.degradedChannels / total) * 100
  const healthyPct = (row.healthyChannels / total) * 100
  const idlePct = (row.idleChannels / total) * 100

  return (
    <div className='space-y-1.5'>
      <div className='bg-muted/70 flex h-2 w-full overflow-hidden rounded-full'>
        {row.unhealthyChannels > 0 && (
          <span
            className='h-full bg-rose-500'
            style={{ width: `${unhealthyPct}%` }}
          />
        )}
        {row.degradedChannels > 0 && (
          <span
            className='h-full bg-amber-500'
            style={{ width: `${degradedPct}%` }}
          />
        )}
        {row.healthyChannels > 0 && (
          <span
            className='h-full bg-emerald-500'
            style={{ width: `${healthyPct}%` }}
          />
        )}
        {row.idleChannels > 0 && (
          <span
            className='bg-muted-foreground/30 h-full'
            style={{ width: `${idlePct}%` }}
          />
        )}
      </div>
      <div className='flex flex-wrap items-center gap-x-2 gap-y-0.5 font-mono text-[10px] tabular-nums'>
        {row.unhealthyChannels > 0 && (
          <span className='font-semibold text-rose-600 dark:text-rose-400'>
            {formatNumber(row.unhealthyChannels, props.locale)} {t('Unhealthy')}
          </span>
        )}
        {row.degradedChannels > 0 && (
          <span className='font-medium text-amber-600 dark:text-amber-400'>
            {formatNumber(row.degradedChannels, props.locale)} {t('Degraded')}
          </span>
        )}
        {row.healthyChannels > 0 && (
          <span className='text-emerald-600 dark:text-emerald-400'>
            {formatNumber(row.healthyChannels, props.locale)} {t('Healthy')}
          </span>
        )}
        {row.unhealthyChannels === 0 &&
          row.degradedChannels === 0 &&
          row.healthyChannels === 0 && (
            <span className='text-muted-foreground'>
              {formatNumber(row.idleChannels, props.locale)} {t('No Traffic')}
            </span>
          )}
      </div>
    </div>
  )
}

export function ChannelHealthGroupRollup(props: ChannelHealthGroupRollupProps) {
  const { t } = useTranslation()
  const [dimension, setDimension] =
    useState<ChannelHealthRollupDimension>('group')
  const [expandedKeys, setExpandedKeys] = useState<Set<string>>(() => new Set())

  const hasAnyTags = useMemo(
    () => props.channels.some((ch) => Boolean(ch.tag?.trim())),
    [props.channels]
  )

  const effectiveDimension: ChannelHealthRollupDimension =
    dimension === 'tag' && !hasAnyTags ? 'group' : dimension

  const rollups = useMemo(
    () =>
      buildChannelHealthRollups(
        props.channels,
        effectiveDimension,
        props.sortBy
      ),
    [props.channels, effectiveDimension, props.sortBy]
  )

  const toggleExpand = (key: string) => {
    setExpandedKeys((prev) => {
      const next = new Set(prev)
      if (next.has(key)) {
        next.delete(key)
      } else {
        next.add(key)
      }
      return next
    })
  }

  const dimensionTabs: Array<{
    value: ChannelHealthRollupDimension
    labelKey: string
  }> = [
    { value: 'group', labelKey: 'By Group' },
    { value: 'provider', labelKey: 'By Provider' },
  ]
  if (hasAnyTags) {
    dimensionTabs.push({ value: 'tag', labelKey: 'By Tag' })
  }

  let dimensionColumnLabel = t('Group')
  if (effectiveDimension === 'provider') {
    dimensionColumnLabel = t('Provider')
  } else if (effectiveDimension === 'tag') {
    dimensionColumnLabel = t('Tag')
  }

  return (
    <div>
      {/* Rollup Dimension Bar */}
      <div className='border-border/60 bg-muted/25 flex flex-wrap items-center justify-between gap-2 border-b px-4 py-2'>
        <div className='flex flex-wrap items-center gap-2'>
          <div className='bg-muted/70 inline-flex items-center gap-0.5 rounded-lg p-0.5'>
            {dimensionTabs.map((tab) => {
              const active = effectiveDimension === tab.value
              return (
                <Button
                  key={tab.value}
                  type='button'
                  size='sm'
                  variant='ghost'
                  className={cn(
                    'h-6.5 rounded-md px-2.5 text-xs',
                    active
                      ? 'bg-background text-foreground font-medium shadow-2xs hover:bg-background'
                      : 'text-muted-foreground hover:text-foreground'
                  )}
                  onClick={() => {
                    setDimension(tab.value)
                    setExpandedKeys(new Set())
                  }}
                >
                  {t(tab.labelKey)}
                </Button>
              )
            })}
          </div>
          <span className='text-muted-foreground flex items-center gap-1 text-xs tabular-nums'>
            <Layers className='size-3.5' />
            {t('{{groups}} clusters · {{channels}} channels', {
              groups: formatNumber(rollups.length, props.locale),
              channels: formatNumber(props.channels.length, props.locale),
            })}
          </span>
        </div>

        <span className='text-muted-foreground text-[11px]'>
          {t('Click any row to inspect top failing channels or drill down')}
        </span>
      </div>

      {/* Rollup Table */}
      <div className='hover-scrollbar max-h-[440px] overflow-auto'>
        <div
          className={cn(
            'border-border/70 bg-muted/40 text-muted-foreground sticky top-0 z-10 grid min-w-[860px] items-center gap-3 border-b px-3.5 py-2 text-[11px] font-medium backdrop-blur-sm',
            ROLLUP_GRID_COLS
          )}
        >
          <span>{dimensionColumnLabel}</span>
          <span>{t('Channel Health Mix')}</span>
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

        <div>
          {rollups.map((row) => {
            const expanded = expandedKeys.has(row.key)
            const statusMeta = getHealthStatusMeta(row.status)
            const hasTraffic = row.totalRequests > 0
            const progressWidth = hasTraffic
              ? Math.max(2, Math.round(row.successRate * 100))
              : 0
            const topCodeTone = row.topErrorCode
              ? getErrorCodeTone(row.topStatusCode, row.topErrorCode)
              : null
            const previewChannels = row.channels.slice(0, INLINE_PREVIEW_LIMIT)
            const hasMoreInCluster = row.channels.length > INLINE_PREVIEW_LIMIT
            const containsSelected = row.channels.some(
              (ch) => ch.channel_id === props.selectedChannelId
            )
            let accentBarClass = 'opacity-0'
            if (row.unhealthyChannels > 0) {
              accentBarClass = 'bg-rose-500 opacity-100'
            } else if (row.degradedChannels > 0) {
              accentBarClass = 'bg-amber-500 opacity-100'
            } else if (containsSelected) {
              accentBarClass = 'bg-primary opacity-100'
            }

            return (
              <div
                key={`${row.dimension}:${row.key}`}
                className='border-border/50 border-b last:border-b-0'
              >
                <button
                  type='button'
                  aria-expanded={expanded}
                  onClick={() => toggleExpand(row.key)}
                  className={cn(
                    'group/rollup relative grid w-full min-w-[860px] items-center gap-3 px-3.5 py-3 text-left transition-colors',
                    ROLLUP_GRID_COLS,
                    expanded || containsSelected
                      ? 'bg-primary/[0.035] hover:bg-primary/[0.06]'
                      : 'bg-background/40 hover:bg-muted/40'
                  )}
                >
                  <span
                    aria-hidden='true'
                    className={cn(
                      'absolute inset-y-1 left-0 w-[3px] rounded-r-full transition-opacity',
                      accentBarClass
                    )}
                  />

                  <RollupIdentityCell row={row} locale={props.locale} />

                  <RollupDistributionCell row={row} locale={props.locale} />

                  {/* Aggregate Success Rate */}
                  <div className='space-y-1 tabular-nums'>
                    <div className='flex items-baseline justify-between gap-1.5'>
                      <span
                        className={cn(
                          'font-mono text-xs leading-none font-bold',
                          hasTraffic
                            ? statusMeta.textClass
                            : 'text-muted-foreground/60'
                        )}
                      >
                        {hasTraffic
                          ? formatHealthPercent(row.successRate, props.locale)
                          : '--'}
                      </span>
                      <span className='text-muted-foreground font-mono text-[10px]'>
                        {hasTraffic
                          ? `${formatNumber(row.successCount, props.locale)}/${formatNumber(row.totalRequests, props.locale)}`
                          : '0'}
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

                  {/* Weighted Avg Latency */}
                  <div
                    className={cn(
                      'font-mono text-xs font-medium whitespace-nowrap tabular-nums',
                      getLatencyToneClass(row.avgLatencyMs)
                    )}
                  >
                    {row.avgLatencyMs > 0
                      ? formatHealthLatency(row.avgLatencyMs, props.locale)
                      : '--'}
                  </div>

                  {/* Aggregate Errors / Top Error */}
                  <div className='min-w-0 space-y-1 tabular-nums'>
                    {row.errorCount > 0 ? (
                      <>
                        {row.topErrorCode && topCodeTone && (
                          <Badge
                            variant='outline'
                            className={cn(
                              'h-4.5 max-w-[124px] rounded px-1.5 font-mono text-[10px] font-medium',
                              topCodeTone.badgeClass
                            )}
                          >
                            <span className='truncate'>
                              {formatCompactErrorCode(
                                row.topStatusCode,
                                row.topErrorCode
                              )}{' '}
                              ×{formatNumber(row.topErrorCount, props.locale)}
                            </span>
                          </Badge>
                        )}
                        <div className='text-muted-foreground truncate text-[10px]'>
                          {t('{{count}} errors', {
                            count: formatNumber(row.errorCount, props.locale),
                          })}{' '}
                          · {formatHealthPercent(row.errorRate, props.locale)}
                        </div>
                      </>
                    ) : (
                      <span
                        className={cn(
                          'text-xs',
                          hasTraffic
                            ? 'text-emerald-600 dark:text-emerald-400'
                            : 'text-muted-foreground/65'
                        )}
                      >
                        {hasTraffic ? t('No errors') : '--'}
                      </span>
                    )}
                  </div>

                  {/* Merged Group Pulse Strip */}
                  <div className='min-w-0'>
                    <ChannelPulseStrip
                      timeline={row.timeline}
                      locale={props.locale}
                    />
                  </div>

                  <div className='flex justify-end'>
                    {expanded ? (
                      <ChevronDown className='text-muted-foreground size-4' />
                    ) : (
                      <ChevronRight className='text-muted-foreground/60 size-4' />
                    )}
                  </div>
                </button>

                {expanded && (
                  <div className='border-border/60 bg-muted/15 border-t'>
                    <div className='border-border/50 flex flex-wrap items-center justify-between gap-2 border-b px-4 py-2 text-xs'>
                      <span className='text-muted-foreground tabular-nums'>
                        {hasMoreInCluster
                          ? t('Showing top {{shown}} of {{total}} channels', {
                              shown: formatNumber(
                                previewChannels.length,
                                props.locale
                              ),
                              total: formatNumber(
                                row.channels.length,
                                props.locale
                              ),
                            })
                          : t('Showing all {{total}} channels', {
                              total: formatNumber(
                                row.channels.length,
                                props.locale
                              ),
                            })}
                      </span>

                      <div className='flex flex-wrap items-center gap-1.5'>
                        {row.dimension !== 'tag' && (
                          <>
                            <Button
                              type='button'
                              variant='outline'
                              size='sm'
                              className='h-6.5 gap-1 px-2 text-[11px]'
                              onClick={() =>
                                props.onDrillDown(
                                  row.dimension,
                                  row.key,
                                  'heatmap'
                                )
                              }
                            >
                              <LayoutGrid className='size-3' />
                              {t('Open in Heatmap')}
                            </Button>
                            <Button
                              type='button'
                              variant='outline'
                              size='sm'
                              className='h-6.5 gap-1 px-2 text-[11px]'
                              onClick={() =>
                                props.onDrillDown(
                                  row.dimension,
                                  row.key,
                                  'matrix'
                                )
                              }
                            >
                              <ExternalLink className='size-3' />
                              {t('View All in Matrix')}
                            </Button>
                          </>
                        )}
                      </div>
                    </div>

                    <div>
                      {previewChannels.map((ch) => (
                        <ChannelMatrixRow
                          key={ch.channel_id}
                          item={ch}
                          selected={props.selectedChannelId === ch.channel_id}
                          locale={props.locale}
                          onSelect={() => props.onSelectChannel(ch.channel_id)}
                          indent
                        />
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )
          })}
        </div>
      </div>
    </div>
  )
}
