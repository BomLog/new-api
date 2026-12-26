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
import { AlertCircle, Bug, CheckCircle2, Clock, X } from 'lucide-react'
import { useTranslation } from 'react-i18next'

import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { IconBadge } from '@/components/ui/icon-badge'
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from '@/components/ui/tooltip'
import { toIntlLocale } from '@/i18n/languages'
import { formatNumber, formatTimestampToDate } from '@/lib/format'
import { cn } from '@/lib/utils'

import { formatRelativeTime } from '../lib'
import {
  formatErrorCodeLabel,
  formatErrorFrequency,
  formatHealthPercent,
  getErrorCodeTone,
} from '../lib/channel-health'
import type { ChannelHealthErrorCodeStat } from '../types'

interface ChannelHealthErrorCodesPanelProps {
  errorCodes: ChannelHealthErrorCodeStat[]
  selectedErrorCodeKey: string | null
  onSelectErrorCodeKey: (key: string | null) => void
}

export function ChannelHealthErrorCodesPanel(
  props: ChannelHealthErrorCodesPanelProps
) {
  const { t, i18n } = useTranslation()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)

  if (props.errorCodes.length === 0) {
    return (
      <section className='bg-card flex items-center justify-between gap-3 rounded-2xl border px-4 py-3.5 shadow-xs sm:px-5'>
        <div className='flex min-w-0 items-center gap-2.5'>
          <IconBadge tone='success' size='sm'>
            <CheckCircle2 />
          </IconBadge>
          <div className='min-w-0'>
            <h3 className='text-foreground text-sm font-semibold'>
              {t('Error Code Statistics')}
            </h3>
            <p className='text-muted-foreground text-xs'>
              {t('No channel errors recorded in this window')}
            </p>
          </div>
        </div>
        <Badge
          variant='outline'
          className='h-6 shrink-0 border-emerald-500/25 bg-emerald-500/10 px-2 font-mono text-xs text-emerald-700 dark:text-emerald-300'
        >
          0
        </Badge>
      </section>
    )
  }

  return (
    <section className='bg-card overflow-hidden rounded-2xl border shadow-xs'>
      {/* Section Header */}
      <div className='border-border/70 flex flex-wrap items-center justify-between gap-2 border-b px-4 py-3 sm:px-5'>
        <div className='flex min-w-0 items-center gap-2.5'>
          <IconBadge tone='destructive' size='sm'>
            <Bug />
          </IconBadge>
          <div className='min-w-0'>
            <div className='flex items-center gap-2'>
              <h3 className='text-foreground text-sm font-semibold'>
                {t('Error Code Statistics')}
              </h3>
              <Badge
                variant='secondary'
                className='h-5 rounded-md px-1.5 font-mono text-[11px] tabular-nums'
              >
                {formatNumber(props.errorCodes.length, locale)}
              </Badge>
            </div>
            <p className='text-muted-foreground text-xs'>
              {t('Click an error code to filter affected models below')}
            </p>
          </div>
        </div>

        {props.selectedErrorCodeKey && (
          <Button
            type='button'
            variant='secondary'
            size='sm'
            className='h-7 gap-1 px-2.5 text-xs'
            onClick={() => props.onSelectErrorCodeKey(null)}
          >
            <X className='size-3.5' />
            {t('Clear filter')}
          </Button>
        )}
      </div>

      {/* Multi-Segment Error Distribution Bar */}
      <div className='px-4 pt-3.5 sm:px-5'>
        <TooltipProvider delay={80}>
          <div
            className='bg-muted/60 flex h-2 w-full gap-0.5 overflow-hidden rounded-full'
            role='presentation'
          >
            {props.errorCodes.map((stat) => {
              const tone = getErrorCodeTone(stat.status_code, stat.error_code)
              const isSelected = props.selectedErrorCodeKey === stat.key
              const isDimmed =
                props.selectedErrorCodeKey != null && !isSelected
              const widthPct = Math.max(2, stat.share * 100)
              return (
                <Tooltip key={stat.key}>
                  <TooltipTrigger
                    render={
                      <span
                        className={cn(
                          'h-full cursor-pointer transition-opacity first:rounded-l-full last:rounded-r-full',
                          tone.barClass,
                          isDimmed ? 'opacity-25' : 'opacity-90 hover:opacity-100'
                        )}
                        style={{ width: `${widthPct}%` }}
                        onClick={() =>
                          props.onSelectErrorCodeKey(
                            isSelected ? null : stat.key
                          )
                        }
                      />
                    }
                  />
                  <TooltipContent side='top' className='text-xs'>
                    <span className='font-mono font-medium'>
                      {formatErrorCodeLabel(stat)}
                    </span>{' '}
                    · {formatNumber(stat.count, locale)} (
                    {formatHealthPercent(stat.share, locale)})
                  </TooltipContent>
                </Tooltip>
              )
            })}
          </div>
        </TooltipProvider>
      </div>

      {/* Interactive Error Code Grid */}
      <div className='grid grid-cols-1 gap-2.5 p-4 sm:px-5 md:grid-cols-2'>
        {props.errorCodes.map((stat) => {
          const isSelected = props.selectedErrorCodeKey === stat.key
          const tone = getErrorCodeTone(stat.status_code, stat.error_code)
          const freq = formatErrorFrequency(
            stat.errors_per_hour,
            stat.errors_per_minute,
            locale
          )
          const sharePercent = Math.max(
            3,
            Math.min(100, Math.round(stat.share * 100))
          )

          return (
            <button
              key={stat.key}
              type='button'
              aria-pressed={isSelected}
              onClick={() =>
                props.onSelectErrorCodeKey(isSelected ? null : stat.key)
              }
              className={cn(
                'flex flex-col gap-2 rounded-xl border p-3 text-left transition-all',
                isSelected
                  ? 'border-primary/70 bg-primary/[0.04] ring-primary/20 shadow-xs ring-1'
                  : 'border-border/60 bg-background/60 hover:border-border hover:bg-muted/35'
              )}
            >
              <div className='flex flex-wrap items-center justify-between gap-2'>
                <div className='flex min-w-0 items-center gap-2'>
                  <Badge
                    variant='outline'
                    className={cn(
                      'h-6 max-w-full rounded-md px-2 font-mono text-xs font-medium',
                      tone.badgeClass
                    )}
                  >
                    <span className='truncate'>
                      {formatErrorCodeLabel(stat)}
                    </span>
                  </Badge>
                  {stat.affected_models != null && stat.affected_models > 0 && (
                    <span className='text-muted-foreground shrink-0 text-xs'>
                      {t('{{count}} models', {
                        count: stat.affected_models,
                      })}
                    </span>
                  )}
                </div>

                <div className='flex shrink-0 items-baseline gap-2.5 text-xs tabular-nums'>
                  <span className='text-foreground font-mono text-sm font-semibold'>
                    {formatNumber(stat.count, locale)}
                  </span>
                  <span className='text-muted-foreground font-mono'>
                    {formatHealthPercent(stat.share, locale)}
                  </span>
                  <span className='text-muted-foreground'>
                    {freq.value}
                    {t(freq.unitKey)}
                  </span>
                </div>
              </div>

              <div className='bg-muted/80 h-1 w-full overflow-hidden rounded-full'>
                <div
                  className={cn('h-full rounded-full', tone.barClass)}
                  style={{ width: `${sharePercent}%` }}
                />
              </div>

              <div className='text-muted-foreground flex items-center justify-between gap-3 text-[11px]'>
                {stat.sample_message ? (
                  <span
                    className='flex min-w-0 items-center gap-1.5 truncate font-mono'
                    title={stat.sample_message}
                  >
                    <AlertCircle className='size-3 shrink-0 opacity-75' />
                    <span className='truncate'>{stat.sample_message}</span>
                  </span>
                ) : (
                  <span />
                )}
                {stat.last_occurred_at > 0 && (
                  <span
                    className='inline-flex shrink-0 items-center gap-1 whitespace-nowrap'
                    title={formatTimestampToDate(stat.last_occurred_at)}
                  >
                    <Clock className='size-3 opacity-75' />
                    {formatRelativeTime(stat.last_occurred_at, locale)}
                  </span>
                )}
              </div>
            </button>
          )
        })}
      </div>
    </section>
  )
}
