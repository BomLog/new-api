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
  Ban,
  ChevronDown,
  ChevronRight,
  Clock,
  Cpu,
  RotateCcw,
  Search,
  X,
} from 'lucide-react'
import { Fragment, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { EmptyState } from '@/components/empty-state'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { IconBadge } from '@/components/ui/icon-badge'
import { Input } from '@/components/ui/input'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from '@/components/ui/tooltip'
import { resolveModelIconKey } from '@/features/keys/lib/model-vendor-icons'
import { toIntlLocale } from '@/i18n/languages'
import { formatNumber, formatTimestampToDate } from '@/lib/format'
import { getLobeIcon } from '@/lib/lobe-icon'
import { cn } from '@/lib/utils'

import { formatRelativeTime } from '../lib'
import {
  filterAndSortHealthModels,
  formatErrorCodeLabel,
  formatErrorFrequency,
  formatHealthLatency,
  formatHealthPercent,
  getErrorCodeTone,
  getHealthStatusMeta,
  type ChannelHealthModelFilter,
  type ChannelHealthModelSort,
} from '../lib/channel-health'
import type { ChannelModelHealth } from '../types'

interface ChannelHealthModelsTableProps {
  models: ChannelModelHealth[]
  selectedErrorCodeKey: string | null
  selectedErrorCodeLabel: string | null
  onClearErrorCodeFilter: () => void
  pendingModelName?: string | null
  onToggleModelStatus?: (modelName: string, disabled: boolean) => void
}

const STATUS_FILTER_OPTIONS: ReadonlyArray<{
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

function ModelStatusActionButton(props: {
  configured: boolean
  disabled: boolean
  pending: boolean
  onToggle: (nextDisabled: boolean) => void
}) {
  const { t } = useTranslation()
  if (!props.configured) {
    return <span className='text-muted-foreground text-xs'>-</span>
  }
  if (props.disabled) {
    return (
      <Button
        type='button'
        variant='outline'
        size='sm'
        className='h-7 gap-1 border-emerald-500/30 bg-emerald-500/10 px-2 text-xs text-emerald-700 hover:bg-emerald-500/20 dark:text-emerald-300'
        disabled={props.pending}
        onClick={(event) => {
          event.stopPropagation()
          props.onToggle(false)
        }}
      >
        <RotateCcw className='size-3' />
        {t('Restore')}
      </Button>
    )
  }
  return (
    <Button
      type='button'
      variant='ghost'
      size='sm'
      className='text-muted-foreground h-7 gap-1 px-2 text-xs hover:bg-rose-500/10 hover:text-rose-600 dark:hover:text-rose-400'
      disabled={props.pending}
      onClick={(event) => {
        event.stopPropagation()
        props.onToggle(true)
      }}
    >
      <Ban className='size-3' />
      {t('Ban')}
    </Button>
  )
}

const INITIAL_VISIBLE_MODELS = 50

export function ChannelHealthModelsTable(props: ChannelHealthModelsTableProps) {
  const { t, i18n } = useTranslation()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  const [search, setSearch] = useState('')
  const [statusFilter, setStatusFilter] =
    useState<ChannelHealthModelFilter>('all')
  const [sortBy, setSortBy] = useState<ChannelHealthModelSort>('severity')
  const [showAllModels, setShowAllModels] = useState(false)
  const [expandedModels, setExpandedModels] = useState<Record<string, boolean>>(
    {}
  )

  const sortLabels: Record<ChannelHealthModelSort, string> = useMemo(
    () => ({
      severity: t('Sort: Severity'),
      success_rate_asc: t('Sort: Lowest Success Rate'),
      errors_desc: t('Sort: Most Errors'),
      requests_desc: t('Sort: Most Requests'),
      name_asc: t('Sort: Model Name'),
    }),
    [t]
  )

  const statusCounts = useMemo(() => {
    const counts: Record<ChannelHealthModelFilter, number> = {
      all: props.models.length,
      unhealthy: 0,
      degraded: 0,
      healthy: 0,
      idle: 0,
    }
    for (const model of props.models) {
      counts[model.status] += 1
    }
    return counts
  }, [props.models])

  const visibleModels = useMemo(
    () =>
      filterAndSortHealthModels(props.models, {
        search,
        statusFilter,
        errorCodeKey: props.selectedErrorCodeKey,
        sortBy,
      }),
    [props.models, search, statusFilter, props.selectedErrorCodeKey, sortBy]
  )

  const canToggleAllModels = visibleModels.length > INITIAL_VISIBLE_MODELS
  const displayedModels = useMemo(
    () =>
      showAllModels || !canToggleAllModels
        ? visibleModels
        : visibleModels.slice(0, INITIAL_VISIBLE_MODELS),
    [visibleModels, showAllModels, canToggleAllModels]
  )

  const toggleExpand = (modelName: string) => {
    setExpandedModels((prev) => ({
      ...prev,
      [modelName]: !prev[modelName],
    }))
  }

  return (
    <section className='bg-card overflow-hidden rounded-2xl border shadow-xs'>
      {/* Header & Controls */}
      <div className='border-border/70 flex flex-col gap-3 border-b px-4 py-3.5 sm:px-5 lg:flex-row lg:items-center lg:justify-between'>
        <div className='flex flex-wrap items-center gap-2'>
          <div className='mr-1 flex items-center gap-2'>
            <IconBadge tone='info' size='sm'>
              <Cpu />
            </IconBadge>
            <h3 className='text-foreground text-sm font-semibold whitespace-nowrap'>
              {t('All Channel Models')}
            </h3>
          </div>

          <div className='bg-muted/50 inline-flex flex-wrap items-center gap-0.5 rounded-lg p-0.5'>
            {STATUS_FILTER_OPTIONS.map((option) => {
              const active = statusFilter === option.value
              const count = statusCounts[option.value]
              return (
                <Button
                  key={option.value}
                  type='button'
                  size='sm'
                  variant='ghost'
                  className={cn(
                    'h-7 gap-1.5 rounded-md px-2 text-xs whitespace-nowrap',
                    active
                      ? 'bg-background text-foreground font-medium shadow-2xs hover:bg-background'
                      : 'text-muted-foreground hover:text-foreground'
                  )}
                  onClick={() => {
                    setStatusFilter(option.value)
                    setShowAllModels(false)
                  }}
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
        </div>

        <div className='flex flex-wrap items-center gap-2'>
          {props.selectedErrorCodeKey && props.selectedErrorCodeLabel && (
            <Button
              type='button'
              size='sm'
              variant='secondary'
              className='border-primary/30 bg-primary/10 text-primary hover:bg-primary/15 h-8 gap-1.5 border px-2.5 font-mono text-xs'
              onClick={props.onClearErrorCodeFilter}
            >
              <span className='max-w-[180px] truncate'>
                {props.selectedErrorCodeLabel}
              </span>
              <X className='size-3.5 shrink-0' />
            </Button>
          )}
          <div className='relative w-44 sm:w-48'>
            <Search className='text-muted-foreground pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2' />
            <Input
              value={search}
              onChange={(event) => {
                setSearch(event.target.value)
                setShowAllModels(false)
              }}
              placeholder={t('Filter models...')}
              className='h-8 pl-8 text-xs'
            />
          </div>
          <Select
            value={sortBy}
            onValueChange={(value) => {
              if (value) {
                setSortBy(value as ChannelHealthModelSort)
              }
            }}
            items={sortLabels}
          >
            <SelectTrigger size='sm' className='h-8 min-w-[152px] text-xs'>
              <SelectValue />
            </SelectTrigger>
            <SelectContent align='end'>
              {(Object.keys(sortLabels) as Array<ChannelHealthModelSort>).map(
                (key) => (
                  <SelectItem key={key} value={key}>
                    {sortLabels[key]}
                  </SelectItem>
                )
              )}
            </SelectContent>
          </Select>
        </div>
      </div>

      {/* Seamless Full-Width Table */}
      {visibleModels.length === 0 ? (
        <EmptyState
          className='min-h-[160px] py-8'
          title={t('No matching models')}
          description={t(
            'Try clearing the model search or status and error code filters.'
          )}
        />
      ) : (
        <TooltipProvider delay={100}>
          <div className='overflow-x-auto'>
            <Table className='[&_td]:px-4 [&_th]:px-4'>
              <TableHeader>
                <TableRow className='bg-muted/30 hover:bg-muted/30 border-b'>
                  <TableHead className='min-w-[200px] text-xs font-medium'>
                    {t('Model')}
                  </TableHead>
                  <TableHead className='w-[92px] text-xs font-medium whitespace-nowrap'>
                    {t('Status')}
                  </TableHead>
                  <TableHead className='w-[164px] text-xs font-medium whitespace-nowrap'>
                    {t('Success Rate')}
                  </TableHead>
                  <TableHead className='w-[156px] text-xs font-medium whitespace-nowrap'>
                    {t('Error Frequency')}
                  </TableHead>
                  <TableHead className='w-[96px] text-xs font-medium whitespace-nowrap'>
                    {t('Avg Latency')}
                  </TableHead>
                  <TableHead className='min-w-[210px] text-xs font-medium'>
                    {t('Error Codes')}
                  </TableHead>
                  <TableHead className='w-[92px] text-right text-xs font-medium whitespace-nowrap'>
                    {t('Last Error')}
                  </TableHead>
                  {props.onToggleModelStatus && (
                    <TableHead className='w-[88px] text-right text-xs font-medium whitespace-nowrap'>
                      {t('Actions')}
                    </TableHead>
                  )}
                </TableRow>
              </TableHeader>
              <TableBody className='[&>tr]:h-auto'>
                {displayedModels.map((model) => {
                  const statusMeta = getHealthStatusMeta(model.status)
                  const hasErrors = model.error_codes.length > 0
                  const isExpanded = Boolean(expandedModels[model.model_name])
                  const freq = formatErrorFrequency(
                    model.errors_per_hour,
                    model.errors_per_minute,
                    locale
                  )
                  const progressWidth =
                    model.total_requests > 0
                      ? Math.max(2, Math.round(model.success_rate * 100))
                      : 0
                  const modelIconKey = resolveModelIconKey(model.model_name)
                  const modelIcon = modelIconKey
                    ? getLobeIcon(modelIconKey, 14)
                    : null

                  return (
                    <Fragment key={model.model_name}>
                      <TableRow
                        className={cn(
                          'transition-colors',
                          hasErrors && 'cursor-pointer',
                          isExpanded && 'bg-muted/35'
                        )}
                        onClick={() => {
                          if (hasErrors) {
                            toggleExpand(model.model_name)
                          }
                        }}
                      >
                        <TableCell className='py-3'>
                          <div className='flex items-center gap-2'>
                            {hasErrors ? (
                              <Button
                                type='button'
                                variant='ghost'
                                size='icon-sm'
                                className='-ml-1.5 size-6 shrink-0 rounded-md'
                                aria-label={t('Toggle error details')}
                                aria-expanded={isExpanded}
                                onClick={(event) => {
                                  event.stopPropagation()
                                  toggleExpand(model.model_name)
                                }}
                              >
                                {isExpanded ? (
                                  <ChevronDown className='size-3.5' />
                                ) : (
                                  <ChevronRight className='size-3.5' />
                                )}
                              </Button>
                            ) : (
                              <span className='-ml-1.5 inline-block w-6 shrink-0' />
                            )}
                            <span
                              aria-hidden='true'
                              className='border-border/60 bg-background flex size-6 shrink-0 items-center justify-center rounded-md border'
                            >
                              {modelIcon ?? (
                                <Cpu className='text-muted-foreground size-3.5' />
                              )}
                            </span>
                            <div className='flex min-w-0 flex-wrap items-center gap-1.5'>
                              <span
                                className={cn(
                                  'font-mono text-xs font-medium',
                                  model.disabled
                                    ? 'text-muted-foreground line-through'
                                    : 'text-foreground'
                                )}
                              >
                                {model.model_name}
                              </span>
                              {model.disabled && (
                                <Tooltip>
                                  <TooltipTrigger
                                    render={<span className='inline-flex' />}
                                  >
                                    <Badge
                                      variant='outline'
                                      className='h-4 gap-1 rounded border-rose-500/30 bg-rose-500/10 px-1.5 text-[10px] font-medium text-rose-700 dark:text-rose-300'
                                    >
                                      <Ban className='size-2.5' />
                                      {t('Banned')}
                                    </Badge>
                                  </TooltipTrigger>
                                  <TooltipContent
                                    side='top'
                                    className='max-w-xs space-y-1 text-xs'
                                  >
                                    <div className='font-semibold'>
                                      {t('Model disabled on this channel')}
                                    </div>
                                    {model.disabled_reason && (
                                      <div className='text-muted-foreground break-words'>
                                        {model.disabled_reason}
                                      </div>
                                    )}
                                    {(model.auto_enable_at ?? 0) > 0 && (
                                      <div className='font-mono text-[11px]'>
                                        {t('Auto-restore at {{time}}', {
                                          time: formatTimestampToDate(
                                            model.auto_enable_at ?? 0
                                          ),
                                        })}
                                      </div>
                                    )}
                                  </TooltipContent>
                                </Tooltip>
                              )}
                              {!model.configured && (
                                <Badge
                                  variant='outline'
                                  className='border-border/70 bg-muted/60 text-muted-foreground h-4 rounded px-1.5 text-[10px] font-normal'
                                >
                                  {t('Unconfigured')}
                                </Badge>
                              )}
                            </div>
                          </div>
                        </TableCell>

                        <TableCell className='py-3'>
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
                        </TableCell>

                        <TableCell className='py-3'>
                          {model.total_requests > 0 ? (
                            <div className='space-y-1.5'>
                              <div className='flex items-baseline justify-between gap-2 text-xs tabular-nums'>
                                <span
                                  className={cn(
                                    'font-mono font-semibold',
                                    statusMeta.textClass
                                  )}
                                >
                                  {formatHealthPercent(
                                    model.success_rate,
                                    locale
                                  )}
                                </span>
                                <span
                                  data-table-text='secondary'
                                  className='text-muted-foreground font-mono text-[11px]'
                                >
                                  {formatNumber(model.success_count, locale)}/
                                  {formatNumber(model.total_requests, locale)}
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
                          ) : (
                            <span className='text-muted-foreground font-mono text-xs'>
                              --
                            </span>
                          )}
                        </TableCell>

                        <TableCell className='py-3'>
                          {model.error_count > 0 ? (
                            <div className='space-y-0.5 text-xs tabular-nums'>
                              <div className='font-mono font-semibold text-rose-600 dark:text-rose-400'>
                                {freq.value}
                                <span className='font-sans text-[11px] font-normal'>
                                  {t(freq.unitKey)}
                                </span>
                              </div>
                              <div
                                data-table-text='secondary'
                                className='text-muted-foreground text-[11px]'
                              >
                                {t('{{count}} errors', {
                                  count: model.error_count,
                                })}{' '}
                                ·{' '}
                                {formatHealthPercent(model.error_rate, locale)}
                              </div>
                            </div>
                          ) : (
                            <span className='text-muted-foreground font-mono text-xs'>
                              0
                            </span>
                          )}
                        </TableCell>

                        <TableCell className='py-3 font-mono text-xs tabular-nums'>
                          {formatHealthLatency(model.avg_latency_ms, locale)}
                        </TableCell>

                        <TableCell className='py-3'>
                          {model.error_codes.length === 0 ? (
                            <span className='text-muted-foreground text-xs'>
                              -
                            </span>
                          ) : (
                            <div className='flex flex-wrap items-center gap-1.5'>
                              {model.error_codes.slice(0, 3).map((codeStat) => {
                                const codeFreq = formatErrorFrequency(
                                  codeStat.errors_per_hour,
                                  codeStat.errors_per_minute,
                                  locale
                                )
                                const tone = getErrorCodeTone(
                                  codeStat.status_code,
                                  codeStat.error_code
                                )
                                return (
                                  <Tooltip key={codeStat.key}>
                                    <TooltipTrigger
                                      render={<span className='inline-flex' />}
                                    >
                                      <Badge
                                        variant='outline'
                                        className={cn(
                                          'h-5 max-w-[230px] rounded-md px-1.5 font-mono text-[11px] font-medium',
                                          tone.badgeClass
                                        )}
                                      >
                                        <span className='truncate'>
                                          {formatErrorCodeLabel(codeStat)} ×
                                          {formatNumber(codeStat.count, locale)}
                                        </span>
                                      </Badge>
                                    </TooltipTrigger>
                                    <TooltipContent
                                      side='top'
                                      className='max-w-xs space-y-1 text-xs'
                                    >
                                      <div className='font-mono font-semibold'>
                                        {formatErrorCodeLabel(codeStat)}
                                      </div>
                                      <div>
                                        {t('Count')}:{' '}
                                        {formatNumber(codeStat.count, locale)} (
                                        {formatHealthPercent(
                                          codeStat.share,
                                          locale
                                        )}
                                        ) · {codeFreq.value}
                                        {t(codeFreq.unitKey)}
                                      </div>
                                      {codeStat.sample_message && (
                                        <div className='text-muted-foreground break-words'>
                                          {codeStat.sample_message}
                                        </div>
                                      )}
                                    </TooltipContent>
                                  </Tooltip>
                                )
                              })}
                              {model.error_codes.length > 3 && (
                                <Badge
                                  variant='secondary'
                                  className='h-5 rounded-md px-1.5 font-mono text-[11px]'
                                >
                                  +{model.error_codes.length - 3}
                                </Badge>
                              )}
                            </div>
                          )}
                        </TableCell>

                        <TableCell className='py-3 text-right text-xs whitespace-nowrap'>
                          {model.last_error_at > 0 ? (
                            <span
                              className='text-muted-foreground'
                              title={formatTimestampToDate(model.last_error_at)}
                            >
                              {formatRelativeTime(model.last_error_at, locale)}
                            </span>
                          ) : (
                            <span className='text-muted-foreground'>-</span>
                          )}
                        </TableCell>

                        {props.onToggleModelStatus && (
                          <TableCell className='py-3 text-right whitespace-nowrap'>
                            <ModelStatusActionButton
                              configured={model.configured}
                              disabled={Boolean(model.disabled)}
                              pending={
                                props.pendingModelName === model.model_name
                              }
                              onToggle={(nextDisabled) =>
                                props.onToggleModelStatus?.(
                                  model.model_name,
                                  nextDisabled
                                )
                              }
                            />
                          </TableCell>
                        )}
                      </TableRow>

                      {isExpanded && hasErrors && (
                        <TableRow className='bg-muted/20 hover:bg-muted/20'>
                          <TableCell
                            colSpan={props.onToggleModelStatus ? 8 : 7}
                            className='px-5 py-3.5'
                          >
                            <div className='border-primary/40 space-y-2.5 border-l-2 pl-3.5'>
                              <div className='flex items-center justify-between gap-2'>
                                <span className='text-foreground text-xs font-semibold'>
                                  {t('Error Code Breakdown')} ·{' '}
                                  <span className='font-mono'>
                                    {model.model_name}
                                  </span>
                                </span>
                                <span className='text-muted-foreground text-[11px] tabular-nums'>
                                  {t('{{count}} distinct error codes', {
                                    count: model.error_codes.length,
                                  })}
                                </span>
                              </div>
                              <div className='grid grid-cols-1 gap-2 md:grid-cols-2'>
                                {model.error_codes.map((codeStat) => {
                                  const codeFreq = formatErrorFrequency(
                                    codeStat.errors_per_hour,
                                    codeStat.errors_per_minute,
                                    locale
                                  )
                                  const tone = getErrorCodeTone(
                                    codeStat.status_code,
                                    codeStat.error_code
                                  )
                                  return (
                                    <div
                                      key={codeStat.key}
                                      className='border-border/70 bg-card space-y-1.5 rounded-xl border p-3 text-xs'
                                    >
                                      <div className='flex flex-wrap items-center justify-between gap-2'>
                                        <Badge
                                          variant='outline'
                                          className={cn(
                                            'h-5 rounded-md px-1.5 font-mono text-[11px] font-medium',
                                            tone.badgeClass
                                          )}
                                        >
                                          {formatErrorCodeLabel(codeStat)}
                                        </Badge>
                                        <div className='text-muted-foreground flex items-center gap-2 text-[11px] tabular-nums'>
                                          <span className='text-foreground font-mono font-semibold'>
                                            {formatNumber(
                                              codeStat.count,
                                              locale
                                            )}
                                          </span>
                                          <span>
                                            (
                                            {formatHealthPercent(
                                              codeStat.share,
                                              locale
                                            )}
                                            )
                                          </span>
                                          <span>·</span>
                                          <span>
                                            {codeFreq.value}
                                            {t(codeFreq.unitKey)}
                                          </span>
                                          {codeStat.last_occurred_at > 0 && (
                                            <span
                                              className='inline-flex items-center gap-1'
                                              title={formatTimestampToDate(
                                                codeStat.last_occurred_at
                                              )}
                                            >
                                              <Clock className='size-3' />
                                              {formatRelativeTime(
                                                codeStat.last_occurred_at,
                                                locale
                                              )}
                                            </span>
                                          )}
                                        </div>
                                      </div>
                                      {codeStat.sample_message && (
                                        <p className='text-muted-foreground bg-muted/40 rounded-lg px-2.5 py-1.5 font-mono text-[11px] break-words'>
                                          {codeStat.sample_message}
                                        </p>
                                      )}
                                    </div>
                                  )
                                })}
                              </div>
                            </div>
                          </TableCell>
                        </TableRow>
                      )}
                    </Fragment>
                  )
                })}
              </TableBody>
            </Table>
          </div>
          {canToggleAllModels && (
            <div className='border-border/60 bg-muted/20 flex items-center justify-between gap-2 border-t px-4 py-2.5 text-xs'>
              <span className='text-muted-foreground font-mono tabular-nums'>
                {formatNumber(displayedModels.length, locale)} /{' '}
                {formatNumber(visibleModels.length, locale)}
              </span>
              <Button
                type='button'
                variant='outline'
                size='sm'
                className='h-7 text-xs'
                onClick={() => setShowAllModels((prev) => !prev)}
              >
                {showAllModels
                  ? t('Show less')
                  : t('Show all ({{count}})', {
                      count: visibleModels.length,
                    })}
              </Button>
            </div>
          )}
        </TooltipProvider>
      )}
    </section>
  )
}
