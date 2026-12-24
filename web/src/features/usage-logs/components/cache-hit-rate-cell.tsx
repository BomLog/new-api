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
import { useTranslation } from 'react-i18next'

import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from '@/components/ui/tooltip'
import { cn } from '@/lib/utils'

import {
  type CacheHitRateTone,
  getCacheHitRateFillClass,
  getCacheHitRateMetrics,
  getCacheHitRateTextClass,
} from '../lib/format'
import type { LogOtherData } from '../types'

interface CacheHitRateCellProps {
  promptTokens: number
  other: LogOtherData | null | undefined
  compact?: boolean
  className?: string
}

export function CacheHitRateCell(props: CacheHitRateCellProps) {
  const { t } = useTranslation()
  const metrics = getCacheHitRateMetrics(props.promptTokens, props.other)
  const hasInput = metrics.formattedPercent != null
  const hitRate = metrics.hitRatePercent ?? 0
  const hasHit = hasInput && hitRate > 0
  const effectiveTone: CacheHitRateTone = hasHit ? metrics.tone : 'zero'

  if (props.compact) {
    const compactPercent = metrics.formattedPercent ?? '0%'
    return (
      <span
        data-slot='cache-hit-rate-cell'
        className={cn('inline-flex items-center gap-1.5', props.className)}
      >
        <span className='text-muted-foreground'>{t('Cache Hit Rate')}</span>
        {hasHit ? (
          <span className='bg-muted/50 relative isolate inline-flex h-5 min-w-11 items-center justify-center overflow-hidden rounded px-1.5 font-mono text-[11px] font-medium tabular-nums'>
            <span
              data-slot='cache-hit-rate-fill'
              aria-hidden='true'
              className={cn(
                'pointer-events-none absolute inset-y-0 left-0',
                getCacheHitRateFillClass(effectiveTone)
              )}
              style={{ width: `${Math.min(100, Math.max(hitRate, 8))}%` }}
            />
            <span
              className={cn(
                'relative',
                getCacheHitRateTextClass(effectiveTone)
              )}
            >
              {compactPercent}
            </span>
          </span>
        ) : (
          <span className='text-muted-foreground/55 font-mono text-xs tabular-nums'>
            {compactPercent}
          </span>
        )}
      </span>
    )
  }

  if (!hasInput) {
    return (
      <span
        data-slot='cache-hit-rate-cell'
        className={cn('text-muted-foreground/45 text-xs', props.className)}
      >
        -
      </span>
    )
  }

  const fillWidth = hasHit ? Math.min(100, Math.max(hitRate, 8)) : 0

  return (
    <TooltipProvider delay={200}>
      <Tooltip>
        <TooltipTrigger
          render={
            <div
              data-slot='cache-hit-rate-cell'
              className={cn('inline-flex items-center', props.className)}
            />
          }
        >
          {hasHit ? (
            <span className='bg-muted/50 relative isolate inline-flex h-6 w-[64px] items-center justify-center overflow-hidden rounded-md'>
              <span
                data-slot='cache-hit-rate-fill'
                aria-hidden='true'
                className={cn(
                  'pointer-events-none absolute inset-y-0 left-0 transition-all',
                  getCacheHitRateFillClass(effectiveTone)
                )}
                style={{ width: `${fillWidth}%` }}
              />
              <span
                className={cn(
                  'relative font-mono text-xs tabular-nums',
                  getCacheHitRateTextClass(effectiveTone)
                )}
              >
                {metrics.formattedPercent}
              </span>
            </span>
          ) : (
            <span className='text-muted-foreground/45 px-1 font-mono text-xs tabular-nums'>
              {metrics.formattedPercent}
            </span>
          )}
        </TooltipTrigger>
        <TooltipContent side='top' className='space-y-1 text-xs'>
          <div className='flex items-center justify-between gap-4'>
            <span className='text-muted-foreground'>{t('Cache Hit Rate')}</span>
            <span
              className={cn(
                'font-mono font-semibold tabular-nums',
                getCacheHitRateTextClass(effectiveTone)
              )}
            >
              {metrics.formattedPercent}
            </span>
          </div>
          <div className='flex items-center justify-between gap-4'>
            <span className='text-muted-foreground'>{t('Cache Read')}</span>
            <span className='font-mono tabular-nums'>
              {metrics.cacheReadTokens.toLocaleString()} /{' '}
              {metrics.totalInputTokens.toLocaleString()}
            </span>
          </div>
          {metrics.cacheWriteTokens > 0 && (
            <div className='flex items-center justify-between gap-4'>
              <span className='text-muted-foreground'>{t('Cache Write')}</span>
              <span className='font-mono tabular-nums'>
                {metrics.cacheWriteTokens.toLocaleString()}
              </span>
            </div>
          )}
        </TooltipContent>
      </Tooltip>
    </TooltipProvider>
  )
}
