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
import { ChevronRight, Server } from 'lucide-react'
import { useTranslation } from 'react-i18next'

import { GroupBadge } from '@/components/group-badge'
import { Badge } from '@/components/ui/badge'
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@/components/ui/tooltip'
import { formatNumber, formatTimestampToDate } from '@/lib/format'
import { getLobeIcon } from '@/lib/lobe-icon'
import { cn } from '@/lib/utils'

import { CHANNEL_STATUS } from '../constants'
import { getChannelTypeIcon, getChannelTypeLabel } from '../lib'
import {
  formatCompactErrorCode,
  formatErrorFrequency,
  formatHealthLatency,
  formatHealthPercent,
  getErrorCodeTone,
  getHealthStatusMeta,
  getLatencyToneClass,
  getPulseCellStyle,
  getSummaryChannelGroups,
} from '../lib/channel-health'
import type { ChannelHealthSummary, ChannelHealthTimelinePoint } from '../types'

const PLACEHOLDER_PULSE_SLOTS = 24

export const MATRIX_GRID_COLS =
  'grid-cols-[minmax(240px,1.75fr)_84px_118px_82px_162px_minmax(200px,1.65fr)_20px]'

export function ChannelPulseStrip(props: {
  timeline?: ChannelHealthTimelinePoint[]
  locale: string
  compact?: boolean
}) {
  const { t } = useTranslation()
  const points = props.timeline ?? []

  if (points.length === 0) {
    return (
      <div
        className={cn(
          'flex w-full items-end gap-[2px]',
          props.compact ? 'h-4' : 'h-6'
        )}
        aria-hidden='true'
      >
        {Array.from({ length: PLACEHOLDER_PULSE_SLOTS }, (_, index) => (
          <span
            key={index}
            className='bg-muted-foreground/15 h-[28%] min-w-0 flex-1 rounded-[2px]'
          />
        ))}
      </div>
    )
  }

  return (
    <div
      className={cn(
        'flex w-full items-end gap-[2px]',
        props.compact ? 'h-4' : 'h-6'
      )}
    >
      {points.map((point) => {
        const style = getPulseCellStyle(point)
        return (
          <Tooltip key={point.ts}>
            <TooltipTrigger
              render={
                <span className='group/cell flex h-full min-w-0 flex-1 items-end' />
              }
            >
              <span
                className={cn(
                  'w-full origin-bottom rounded-[2px] transition-all duration-150 group-hover/cell:scale-y-110',
                  style.colorClass
                )}
                style={{ height: `${style.heightPercent}%` }}
              />
            </TooltipTrigger>
            <TooltipContent side='top' className='space-y-1 text-xs'>
              <div className='font-mono font-medium'>
                {formatTimestampToDate(point.ts)}
              </div>
              {point.total_requests > 0 ? (
                <div className='space-y-0.5 tabular-nums'>
                  <div>
                    {t('Success Rate')}:{' '}
                    <span className='font-semibold'>
                      {formatHealthPercent(point.success_rate, props.locale)}
                    </span>
                  </div>
                  <div>
                    {t('Requests')}:{' '}
                    {formatNumber(point.total_requests, props.locale)} (
                    {t('Success')}:{' '}
                    {formatNumber(point.success_count, props.locale)} /{' '}
                    {t('Errors')}:{' '}
                    {formatNumber(point.error_count, props.locale)})
                  </div>
                </div>
              ) : (
                <div className='text-muted-foreground'>
                  {t('No traffic in this interval')}
                </div>
              )}
            </TooltipContent>
          </Tooltip>
        )
      })}
    </div>
  )
}

export function ChannelMatrixRow(props: {
  item: ChannelHealthSummary
  selected: boolean
  locale: string
  onSelect: () => void
  indent?: boolean
  fixedHeight?: boolean
}) {
  const { t } = useTranslation()
  const item = props.item
  const statusMeta = getHealthStatusMeta(item.status)
  const hasTraffic = item.total_requests > 0
  const freq = formatErrorFrequency(
    item.errors_per_hour,
    item.errors_per_minute,
    props.locale
  )
  const progressWidth = hasTraffic
    ? Math.max(2, Math.round(item.success_rate * 100))
    : 0
  const channelType = item.channel_type ?? 0
  const iconName = getChannelTypeIcon(channelType)
  const providerIcon =
    channelType > 0 ? getLobeIcon(`${iconName}.Color`, 15) : null
  const typeName = channelType > 0 ? t(getChannelTypeLabel(channelType)) : ''
  const isDisabled =
    item.channel_status != null &&
    item.channel_status !== CHANNEL_STATUS.ENABLED
  const topCodeTone = item.top_error_code
    ? getErrorCodeTone(item.top_status_code ?? 0, item.top_error_code)
    : null
  const avgLatency = item.avg_latency_ms ?? 0
  const groups = item.groups?.length ? getSummaryChannelGroups(item) : []

  return (
    <button
      type='button'
      aria-current={props.selected ? 'true' : undefined}
      onClick={props.onSelect}
      className={cn(
        'group/row border-border/50 relative grid w-full min-w-[860px] items-center gap-3 border-b px-3.5 py-2.5 text-left transition-colors last:border-b-0',
        MATRIX_GRID_COLS,
        props.indent && 'pl-7',
        props.fixedHeight && 'h-[62px] py-0',
        props.selected
          ? 'bg-primary/[0.055] hover:bg-primary/[0.075]'
          : 'bg-background/40 hover:bg-muted/40'
      )}
    >
      {/* Active left accent bar */}
      <span
        aria-hidden='true'
        className={cn(
          'bg-primary absolute inset-y-1 left-0 w-[3px] rounded-r-full transition-opacity',
          props.selected ? 'opacity-100' : 'opacity-0'
        )}
      />

      {/* Col 1: Channel identity + group & models */}
      <div className='flex min-w-0 items-center gap-2.5'>
        <span
          aria-hidden='true'
          className={cn('size-2 shrink-0 rounded-full', statusMeta.dotClass)}
        />
        <span
          aria-hidden='true'
          className='border-border/60 bg-background flex size-7 shrink-0 items-center justify-center rounded-lg border shadow-2xs'
        >
          {providerIcon ?? (
            <Server className='text-muted-foreground size-3.5' />
          )}
        </span>
        <div className='min-w-0 flex-1'>
          <div className='flex items-center gap-1.5'>
            <span
              className={cn(
                'truncate text-[13px] leading-snug font-semibold',
                props.selected ? 'text-primary' : 'text-foreground'
              )}
              title={item.channel_name || `#${item.channel_id}`}
            >
              {item.channel_name || `#${item.channel_id}`}
            </span>
            <span className='text-muted-foreground/80 shrink-0 font-mono text-[11px]'>
              #{item.channel_id}
            </span>
            {isDisabled && (
              <Badge
                variant='outline'
                className='border-border/70 bg-muted/70 text-muted-foreground h-4 shrink-0 rounded px-1 text-[10px]'
              >
                {t('Disabled')}
              </Badge>
            )}
          </div>
          <div className='text-muted-foreground mt-0.5 flex flex-wrap items-center gap-1.5 text-[11px]'>
            {groups.slice(0, 2).map((groupName) => (
              <GroupBadge
                key={groupName}
                group={groupName}
                className='h-4 px-1 text-[10px]'
              />
            ))}
            {groups.length > 2 && (
              <span className='text-muted-foreground/75 font-mono text-[10px]'>
                +{groups.length - 2}
              </span>
            )}
            {typeName && <span className='truncate'>{typeName}</span>}
            {item.total_models != null && item.total_models > 0 && (
              <>
                <span className='text-muted-foreground/45'>·</span>
                <span className='font-mono tabular-nums'>
                  {formatNumber(item.active_models, props.locale)}/
                  {formatNumber(item.total_models, props.locale)} {t('Models')}
                </span>
              </>
            )}
            {(item.disabled_models_count ?? 0) > 0 && (
              <Badge
                variant='outline'
                className='h-4 shrink-0 rounded border-rose-500/30 bg-rose-500/10 px-1 text-[10px] font-medium text-rose-700 dark:text-rose-300'
              >
                {t('{{count}} banned', {
                  count: item.disabled_models_count ?? 0,
                })}
              </Badge>
            )}
          </div>
        </div>
      </div>

      {/* Col 2: Health status */}
      <div>
        <Badge
          variant='outline'
          className={cn(
            'h-5 gap-1 rounded-md px-1.5 text-[11px] font-medium',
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

      {/* Col 3: Success rate + request volume */}
      <div className='space-y-1 tabular-nums'>
        <div className='flex items-baseline justify-between gap-1.5'>
          <span
            className={cn(
              'font-mono text-xs leading-none font-bold',
              hasTraffic ? statusMeta.textClass : 'text-muted-foreground/60'
            )}
          >
            {hasTraffic
              ? formatHealthPercent(item.success_rate, props.locale)
              : '--'}
          </span>
          <span className='text-muted-foreground font-mono text-[10px]'>
            {hasTraffic
              ? `${formatNumber(item.success_count, props.locale)}/${formatNumber(item.total_requests, props.locale)}`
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

      {/* Col 4: Avg latency */}
      <div
        className={cn(
          'font-mono text-xs font-medium whitespace-nowrap tabular-nums',
          getLatencyToneClass(avgLatency)
        )}
      >
        {avgLatency > 0 ? formatHealthLatency(avgLatency, props.locale) : '--'}
      </div>

      {/* Col 5: Error frequency & top error code */}
      <div className='min-w-0 space-y-1 tabular-nums'>
        {item.error_count > 0 ? (
          <>
            <div className='flex items-center gap-1.5'>
              {item.top_error_code && topCodeTone && (
                <Badge
                  variant='outline'
                  className={cn(
                    'h-4.5 max-w-[100px] shrink-0 rounded px-1.5 font-mono text-[10px] font-medium',
                    topCodeTone.badgeClass
                  )}
                >
                  <span className='truncate'>
                    {formatCompactErrorCode(
                      item.top_status_code ?? 0,
                      item.top_error_code
                    )}{' '}
                    ×{formatNumber(item.top_error_count ?? 0, props.locale)}
                  </span>
                </Badge>
              )}
              <span className='truncate font-mono text-[11px] font-medium text-rose-600 dark:text-rose-400'>
                {freq.value}
                {t(freq.unitKey)}
              </span>
            </div>
            <div className='text-muted-foreground truncate text-[10px]'>
              {t('{{count}} errors', { count: item.error_count })} ·{' '}
              {formatHealthPercent(item.error_rate, props.locale)}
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

      {/* Col 6: Inline multi-stop health pulse track */}
      <div className='min-w-0'>
        <ChannelPulseStrip timeline={item.timeline} locale={props.locale} />
      </div>

      {/* Col 7: Active chevron cue */}
      <div className='flex justify-end'>
        <ChevronRight
          aria-hidden='true'
          className={cn(
            'size-4 transition-transform',
            props.selected
              ? 'text-primary translate-x-0.5'
              : 'text-muted-foreground/40 group-hover/row:text-muted-foreground group-hover/row:translate-x-0.5'
          )}
        />
      </div>
    </button>
  )
}
