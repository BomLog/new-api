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
import { CircleAlert, Zap } from 'lucide-react'
import { useTranslation } from 'react-i18next'

import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from '@/components/ui/tooltip'
import { formatUseTime } from '@/lib/format'
import { cn } from '@/lib/utils'

import {
  type TimingTier,
  getFirstResponseTimeTier,
  getResponseTimeTier,
  getTimingSegmentClass,
  getTimingTextClass,
} from '../lib/format'
import type { LogOtherData } from '../types'

interface TimingMetricsCellProps {
  useTimeSec: number
  completionTokens: number
  frtMs?: number
  isStream: boolean
  className?: string
  /** Kept for compatibility with mobile card callers. */
  indicator?: 'bar' | 'dot'
  compact?: boolean
}

export function TimingMetricsCell(props: TimingMetricsCellProps) {
  const { t } = useTranslation()
  const firstTokenSeconds =
    props.isStream && props.frtMs != null && props.frtMs > 0
      ? props.frtMs / 1000
      : null
  const firstTokenTier: TimingTier =
    firstTokenSeconds == null
      ? 'neutral'
      : getFirstResponseTimeTier(firstTokenSeconds)
  const totalTimeTier = getResponseTimeTier(
    props.useTimeSec,
    props.completionTokens
  )
  const firstTokenLabel =
    firstTokenSeconds == null ? null : formatUseTime(firstTokenSeconds)
  const totalTimeLabel = formatUseTime(props.useTimeSec)

  const ttftSharePercent =
    firstTokenSeconds != null && props.useTimeSec > 0
      ? Math.min(100, Math.round((firstTokenSeconds / props.useTimeSec) * 100))
      : null
  const tokensPerSecond =
    props.useTimeSec > 0 && props.completionTokens > 0
      ? Math.round(props.completionTokens / props.useTimeSec)
      : null

  if (props.compact) {
    return (
      <div
        data-slot='timing-metrics-cell'
        className={cn(
          'inline-flex h-5 max-w-full min-w-0 items-stretch overflow-hidden rounded-md text-[11px] leading-none',
          props.className
        )}
      >
        <span
          className={cn(
            'inline-flex items-center justify-center gap-1 px-1.5 font-mono leading-none font-medium tabular-nums',
            getTimingSegmentClass(totalTimeTier, 'primary')
          )}
        >
          <span className='font-sans opacity-70'>{t('Duration')}</span>
          <span>{totalTimeLabel}</span>
        </span>
        {firstTokenLabel && (
          <>
            <span
              aria-hidden='true'
              className='bg-background/80 w-px shrink-0'
            />
            <span
              className={cn(
                'inline-flex items-center justify-center gap-0.5 px-1.5 font-mono leading-none tabular-nums',
                getTimingSegmentClass(firstTokenTier, 'secondary')
              )}
            >
              <Zap
                className='size-2.5 shrink-0 opacity-75'
                aria-hidden='true'
              />
              <span className='font-sans opacity-75'>{t('First token')}</span>
              <span>{firstTokenLabel}</span>
            </span>
          </>
        )}
      </div>
    )
  }

  return (
    <TooltipProvider delay={200}>
      <Tooltip>
        <TooltipTrigger
          render={
            <div
              data-slot='timing-metrics-cell'
              className={cn(
                'mx-auto inline-flex h-6 items-stretch justify-center overflow-hidden rounded-md',
                props.className
              )}
            />
          }
        >
          <span
            data-slot='timing-duration-segment'
            data-tier={totalTimeTier}
            className={cn(
              'inline-flex min-w-[50px] items-center justify-center px-2 font-mono text-xs leading-none font-medium tabular-nums',
              getTimingSegmentClass(totalTimeTier, 'primary')
            )}
          >
            {totalTimeLabel}
          </span>
          {firstTokenLabel && (
            <>
              <span
                aria-hidden='true'
                className='bg-background/85 w-px shrink-0'
              />
              <span
                data-slot='timing-frt-segment'
                data-tier={firstTokenTier}
                className={cn(
                  'inline-flex min-w-[54px] items-center justify-center gap-1 px-1.5 font-mono text-[11px] leading-none tabular-nums',
                  getTimingSegmentClass(firstTokenTier, 'secondary')
                )}
              >
                <Zap
                  className='size-2.5 shrink-0 opacity-75'
                  aria-hidden='true'
                />
                <span>{firstTokenLabel}</span>
              </span>
            </>
          )}
        </TooltipTrigger>
        <TooltipContent side='top' className='space-y-1 text-xs'>
          <div className='flex items-center justify-between gap-4'>
            <span className='text-muted-foreground'>{t('Duration')}</span>
            <span
              className={cn(
                'font-mono font-semibold tabular-nums',
                getTimingTextClass(totalTimeTier)
              )}
            >
              {totalTimeLabel}
            </span>
          </div>
          {firstTokenLabel && (
            <div className='flex items-center justify-between gap-4'>
              <span className='text-muted-foreground'>{t('First token')}</span>
              <span
                className={cn(
                  'font-mono font-medium tabular-nums',
                  getTimingTextClass(firstTokenTier)
                )}
              >
                {firstTokenLabel}
                {ttftSharePercent != null ? ` (${ttftSharePercent}%)` : ''}
              </span>
            </div>
          )}
          {tokensPerSecond != null && (
            <div className='flex items-center justify-between gap-4'>
              <span className='text-muted-foreground'>{t('Throughput')}</span>
              <span className='font-mono tabular-nums'>
                {tokensPerSecond} t/s
              </span>
            </div>
          )}
        </TooltipContent>
      </Tooltip>
    </TooltipProvider>
  )
}

interface StreamTpsCellProps {
  isStream: boolean
  compact?: boolean
  /** Task logs are asynchronous jobs; stream vs non-stream does not apply. */
  isTask?: boolean
  /** The task request returned its result inline, so it is a synchronous call. */
  isSyncTask?: boolean
  tokensPerSecond?: number | null
  streamStatus?: LogOtherData['stream_status']
  className?: string
}

export function StreamTpsCell(props: StreamTpsCellProps) {
  const { t } = useTranslation()
  const showStreamError =
    props.isStream && props.streamStatus && props.streamStatus.status !== 'ok'
  const tpsLabel =
    props.tokensPerSecond != null
      ? `${Math.round(props.tokensPerSecond)} t/s`
      : '—'
  let streamLabel = props.isStream ? t('Stream') : t('Non-stream')
  if (props.isTask) {
    streamLabel = props.isSyncTask ? t('Sync') : t('Async')
  }

  return (
    <div
      className={cn(
        'flex shrink-0 flex-col items-start justify-center gap-0.5 text-xs leading-tight',
        props.compact && 'flex-row flex-wrap items-center gap-1.5',
        props.className
      )}
    >
      <span
        className={cn(
          'inline-flex items-center gap-1 font-medium',
          props.isStream ? 'text-info' : 'text-muted-foreground'
        )}
      >
        {streamLabel}
        {showStreamError && (
          <TooltipProvider>
            <Tooltip>
              <TooltipTrigger
                render={<CircleAlert className='text-destructive size-3' />}
              />
              <TooltipContent>
                <div className='space-y-0.5 text-xs'>
                  <p>
                    {t('Stream Status')}: {t('Error')}
                  </p>
                  <p>{props.streamStatus?.end_reason || 'unknown'}</p>
                  {(props.streamStatus?.error_count ?? 0) > 0 && (
                    <p>
                      {t('Soft Errors')}: {props.streamStatus?.error_count}
                    </p>
                  )}
                </div>
              </TooltipContent>
            </Tooltip>
          </TooltipProvider>
        )}
      </span>
      {(!props.compact ||
        (props.isStream && props.tokensPerSecond != null)) && (
        <span className='text-muted-foreground/60 px-0.5 tabular-nums'>
          {tpsLabel}
        </span>
      )}
    </div>
  )
}
