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
  CheckCircle2,
  Clock,
  Layers,
  RotateCcw,
  Server,
  ShieldAlert,
  ShieldBan,
  Timer,
} from 'lucide-react'
import { useId, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { ConfirmDialog } from '@/components/confirm-dialog'
import { EmptyState } from '@/components/empty-state'
import { ErrorState } from '@/components/error-state'
import { LoadingState } from '@/components/loading-state'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { IconBadge } from '@/components/ui/icon-badge'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from '@/components/ui/tooltip'
import { toIntlLocale } from '@/i18n/languages'
import { formatNumber, formatTimestampToDate } from '@/lib/format'
import { getLobeIcon } from '@/lib/lobe-icon'
import { getServerErrorMessage } from '@/lib/server-error-message'
import { cn } from '@/lib/utils'

import { CHANNEL_STATUS, CHANNEL_STATUS_CONFIG } from '../constants'
import { getChannelTypeIcon, getChannelTypeLabel } from '../lib'
import {
  formatErrorCodeLabel,
  formatErrorFrequency,
  formatHealthLatency,
  formatHealthPercent,
  formatTimelineTick,
  getErrorCodeTone,
  getHealthStatusMeta,
} from '../lib/channel-health'
import type {
  ChannelHealthReport,
  ChannelHealthSummary,
  ChannelHealthTimelinePoint,
  ChannelHealthWindow,
} from '../types'
import { ChannelHealthErrorCodesPanel } from './channel-health-error-codes-panel'
import { ChannelHealthModelsTable } from './channel-health-models-table'

interface ChannelHealthDetailPanelProps {
  report: ChannelHealthReport | undefined
  selectedChannel: ChannelHealthSummary | undefined
  windowValue: ChannelHealthWindow
  isLoading: boolean
  isError: boolean
  error: unknown
  onRetry: () => void
  selectedErrorCodeKey: string | null
  onSelectErrorCodeKey: (key: string | null) => void
  pendingModelName?: string | null
  isChannelStatusUpdating?: boolean
  onToggleModelStatus?: (modelName: string, disabled: boolean) => void
  onToggleChannelStatus?: (enabled: boolean, restoreModels?: boolean) => void
}

function getTimelineBarColor(point: ChannelHealthTimelinePoint): string {
  if (point.total_requests <= 0) {
    return 'bg-muted-foreground/20 group-hover/bar:bg-muted-foreground/35'
  }
  if (point.success_rate >= 0.95) {
    return 'bg-emerald-500/85 group-hover/bar:bg-emerald-500'
  }
  if (point.success_rate >= 0.8) {
    return 'bg-amber-500/85 group-hover/bar:bg-amber-500'
  }
  return 'bg-rose-500/85 group-hover/bar:bg-rose-500'
}

export function ChannelHealthDetailPanel(props: ChannelHealthDetailPanelProps) {
  const { t, i18n } = useTranslation()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  const report = props.report
  const [channelActionConfirm, setChannelActionConfirm] = useState<
    'disable' | 'restore' | null
  >(null)
  const [restoreAllModels, setRestoreAllModels] = useState(true)
  const restoreModelsSwitchId = useId()

  const selectedErrorCodeLabel = useMemo(() => {
    if (!props.selectedErrorCodeKey || !report) {
      return null
    }
    const found = report.error_codes.find(
      (item) => item.key === props.selectedErrorCodeKey
    )
    return found ? formatErrorCodeLabel(found) : null
  }, [report, props.selectedErrorCodeKey])

  if (props.isLoading) {
    return (
      <div className='bg-card rounded-2xl border p-8 shadow-xs'>
        <LoadingState message={t('Loading health metrics...')} />
      </div>
    )
  }

  if (props.isError) {
    return (
      <div className='bg-card rounded-2xl border p-8 shadow-xs'>
        <ErrorState
          title={t('Failed to load channel health')}
          description={getServerErrorMessage(props.error)}
          onRetry={props.onRetry}
        />
      </div>
    )
  }

  if (!report) {
    return (
      <div className='bg-card rounded-2xl border p-8 shadow-xs'>
        <EmptyState
          icon={Activity}
          title={t('Select a channel')}
          description={t(
            'Select a channel above to inspect all model success rates, error frequency, and error code statistics.'
          )}
        />
      </div>
    )
  }

  const statusMeta = getHealthStatusMeta(report.status)
  const channelStatusCfg =
    CHANNEL_STATUS_CONFIG[
      report.channel_status as keyof typeof CHANNEL_STATUS_CONFIG
    ] ?? CHANNEL_STATUS_CONFIG[0]
  const isChannelEnabled = report.channel_status === CHANNEL_STATUS.ENABLED
  const channelType = props.selectedChannel?.channel_type ?? 0
  const iconName = getChannelTypeIcon(channelType)
  const providerIcon =
    channelType > 0 ? getLobeIcon(`${iconName}.Color`, 20) : null
  const providerTypeName =
    channelType > 0 ? t(getChannelTypeLabel(channelType)) : ''

  const topErrorCode = report.error_codes[0]
  const topErrorTone = topErrorCode
    ? getErrorCodeTone(topErrorCode.status_code, topErrorCode.error_code)
    : null
  const overallFreq = formatErrorFrequency(
    report.errors_per_hour,
    report.errors_per_minute,
    locale
  )
  const progressWidth =
    report.total_requests > 0
      ? Math.max(2, Math.round(report.success_rate * 100))
      : 0

  const totalModelDenominator = Math.max(1, report.total_models)
  const maxTimelineRequests = Math.max(
    1,
    ...report.timeline.map((point) => point.total_requests)
  )
  const hasTimelineTraffic = report.timeline.some(
    (point) => point.total_requests > 0
  )
  const midPoint =
    report.timeline.length >= 3
      ? report.timeline[Math.floor(report.timeline.length / 2)]
      : null
  const lastPoint = report.timeline.at(-1)

  return (
    <div className='space-y-4'>
      {/* Unified Active Channel Hero Card */}
      <section className='bg-card overflow-hidden rounded-2xl border shadow-xs'>
        {/* Hero Status Banner */}
        <div
          className={cn(
            'flex flex-wrap items-center justify-between gap-3 border-b px-4 py-3.5 sm:px-5',
            statusMeta.bannerClass
          )}
        >
          <div className='flex min-w-0 items-center gap-3'>
            <span
              aria-hidden='true'
              className='border-border/70 bg-background flex size-9 shrink-0 items-center justify-center rounded-xl border shadow-2xs'
            >
              {providerIcon ?? (
                <Server className='text-muted-foreground size-4' />
              )}
            </span>
            <div className='min-w-0'>
              <div className='flex flex-wrap items-center gap-2'>
                <h2 className='text-foreground truncate text-base font-semibold tracking-tight'>
                  {report.channel_name}
                </h2>
                <span className='text-muted-foreground font-mono text-xs'>
                  #{report.channel_id}
                </span>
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
                <Badge
                  variant='outline'
                  className={cn(
                    'h-5 rounded-md px-1.5 text-[11px] font-medium',
                    isChannelEnabled
                      ? 'border-emerald-500/25 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                      : 'border-border/70 bg-muted/60 text-muted-foreground'
                  )}
                >
                  {t(channelStatusCfg.label)}
                </Badge>
              </div>
              {providerTypeName && (
                <p className='text-muted-foreground mt-0.5 text-xs'>
                  {providerTypeName}
                </p>
              )}
            </div>
          </div>

          <div className='flex flex-wrap items-center gap-2 text-xs tabular-nums'>
            {report.avg_latency_ms > 0 && (
              <span className='border-border/60 bg-background/80 text-muted-foreground inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 font-mono'>
                <Timer className='size-3.5 opacity-75' aria-hidden='true' />
                {formatHealthLatency(report.avg_latency_ms, locale)}
              </span>
            )}
            <span className='border-border/60 bg-background/80 text-muted-foreground inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1'>
              {t('{{active}} / {{total}} models active', {
                active: formatNumber(report.active_models, locale),
                total: formatNumber(report.total_models, locale),
              })}
            </span>
            {props.onToggleChannelStatus &&
              (isChannelEnabled ? (
                <Button
                  type='button'
                  variant='outline'
                  size='sm'
                  className='h-7 gap-1.5 border-rose-500/30 bg-background/80 px-2.5 text-xs text-rose-600 hover:bg-rose-500/10 hover:text-rose-700 dark:text-rose-400'
                  disabled={props.isChannelStatusUpdating}
                  onClick={() => setChannelActionConfirm('disable')}
                >
                  <ShieldBan className='size-3.5' />
                  {t('Disable Channel')}
                </Button>
              ) : (
                <Button
                  type='button'
                  variant='outline'
                  size='sm'
                  className='h-7 gap-1.5 border-emerald-500/30 bg-emerald-500/10 px-2.5 text-xs text-emerald-700 hover:bg-emerald-500/20 dark:text-emerald-300'
                  disabled={props.isChannelStatusUpdating}
                  onClick={() => {
                    setRestoreAllModels((report.disabled_models_count ?? 0) > 0)
                    setChannelActionConfirm('restore')
                  }}
                >
                  <RotateCcw className='size-3.5' />
                  {t('Restore Channel')}
                </Button>
              ))}
          </div>
        </div>

        {/* Disabled Reason / Cooldown Strip */}
        {!isChannelEnabled &&
          (report.status_reason || (report.auto_enable_at ?? 0) > 0) && (
            <div className='flex flex-wrap items-center justify-between gap-2 border-b border-rose-500/15 bg-rose-500/[0.04] px-4 py-2 text-xs sm:px-5'>
              <div className='flex min-w-0 items-center gap-2 text-rose-700 dark:text-rose-300'>
                <ShieldBan className='size-3.5 shrink-0' aria-hidden='true' />
                <span className='truncate font-medium'>
                  {report.status_reason || t('Channel is currently disabled')}
                </span>
              </div>
              {(report.auto_enable_at ?? 0) > 0 && (
                <span className='text-muted-foreground inline-flex shrink-0 items-center gap-1 font-mono text-[11px]'>
                  <Clock className='size-3' aria-hidden='true' />
                  {t('Auto-restore at {{time}}', {
                    time: formatTimestampToDate(report.auto_enable_at ?? 0),
                  })}
                </span>
              )}
            </div>
          )}

        {/* 4 Inset KPI Tiles */}
        <div className='grid grid-cols-1 gap-3 p-4 sm:grid-cols-2 sm:p-5 xl:grid-cols-4'>
          {/* 1. Recent Success Rate */}
          <div className='bg-muted/40 flex flex-col justify-between gap-2.5 rounded-xl p-3.5'>
            <div className='text-muted-foreground flex items-center gap-2 text-xs font-medium'>
              <IconBadge tone={statusMeta.iconTone} size='xs'>
                <Activity />
              </IconBadge>
              <span>{t('Recent Success Rate')}</span>
            </div>
            <div className='space-y-2'>
              <div className='flex items-baseline justify-between gap-2 tabular-nums'>
                <span
                  className={cn(
                    'font-mono text-2xl leading-none font-bold tracking-tight',
                    statusMeta.textClass
                  )}
                >
                  {report.total_requests > 0
                    ? formatHealthPercent(report.success_rate, locale)
                    : '--'}
                </span>
              </div>
              <div className='bg-background/80 h-1.5 w-full overflow-hidden rounded-full'>
                <div
                  className={cn(
                    'h-full rounded-full transition-all',
                    statusMeta.barClass
                  )}
                  style={{ width: `${progressWidth}%` }}
                />
              </div>
              <div className='text-muted-foreground text-xs tabular-nums'>
                {t('{{success}} / {{total}} requests succeeded', {
                  success: formatNumber(report.success_count, locale),
                  total: formatNumber(report.total_requests, locale),
                })}
              </div>
            </div>
          </div>

          {/* 2. Error Frequency */}
          <div className='bg-muted/40 flex flex-col justify-between gap-2.5 rounded-xl p-3.5'>
            <div className='text-muted-foreground flex items-center gap-2 text-xs font-medium'>
              <IconBadge
                tone={report.error_count > 0 ? 'destructive' : 'success'}
                size='xs'
              >
                <AlertTriangle />
              </IconBadge>
              <span>{t('Error Frequency')}</span>
            </div>
            <div className='space-y-1.5'>
              <div className='flex items-baseline gap-1.5 tabular-nums'>
                <span
                  className={cn(
                    'font-mono text-2xl leading-none font-bold tracking-tight',
                    report.error_count > 0
                      ? 'text-rose-600 dark:text-rose-400'
                      : 'text-emerald-600 dark:text-emerald-400'
                  )}
                >
                  {overallFreq.value}
                </span>
                <span className='text-muted-foreground text-xs'>
                  {t(overallFreq.unitKey)}
                </span>
              </div>
              <div className='text-foreground/85 text-xs font-medium tabular-nums'>
                {t('{{count}} errors', { count: report.error_count })} ·{' '}
                {report.total_requests > 0
                  ? formatHealthPercent(report.error_rate, locale)
                  : '0%'}
              </div>
              <div className='text-muted-foreground font-mono text-[11px] tabular-nums'>
                {new Intl.NumberFormat(locale, {
                  maximumFractionDigits: 2,
                }).format(report.errors_per_minute)}
                {t('/min')} ·{' '}
                {new Intl.NumberFormat(locale, {
                  maximumFractionDigits: 2,
                }).format(report.errors_per_hour)}
                {t('/h')}
              </div>
            </div>
          </div>

          {/* 3. Model Health Distribution */}
          <div className='bg-muted/40 flex flex-col justify-between gap-2.5 rounded-xl p-3.5'>
            <div className='text-muted-foreground flex items-center gap-2 text-xs font-medium'>
              <IconBadge tone='info' size='xs'>
                <Layers />
              </IconBadge>
              <span>{t('Model Health Overview')}</span>
            </div>
            <div className='space-y-2'>
              <div className='flex items-baseline gap-1.5 tabular-nums'>
                <span className='text-foreground font-mono text-2xl leading-none font-bold tracking-tight'>
                  {formatNumber(report.active_models, locale)}
                </span>
                <span className='text-muted-foreground text-xs'>
                  / {formatNumber(report.total_models, locale)}{' '}
                  {t('models active')}
                </span>
              </div>

              {/* Proportional Health Bar */}
              <div className='bg-background/80 flex h-1.5 w-full gap-0.5 overflow-hidden rounded-full'>
                {report.healthy_models > 0 && (
                  <span
                    className='h-full bg-emerald-500'
                    style={{
                      width: `${(report.healthy_models / totalModelDenominator) * 100}%`,
                    }}
                  />
                )}
                {report.degraded_models > 0 && (
                  <span
                    className='h-full bg-amber-500'
                    style={{
                      width: `${(report.degraded_models / totalModelDenominator) * 100}%`,
                    }}
                  />
                )}
                {report.unhealthy_models > 0 && (
                  <span
                    className='h-full bg-rose-500'
                    style={{
                      width: `${(report.unhealthy_models / totalModelDenominator) * 100}%`,
                    }}
                  />
                )}
                {report.idle_models > 0 && (
                  <span
                    className='bg-muted-foreground/30 h-full'
                    style={{
                      width: `${(report.idle_models / totalModelDenominator) * 100}%`,
                    }}
                  />
                )}
              </div>

              <div className='flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[11px] tabular-nums'>
                <span className='inline-flex items-center gap-1 text-emerald-700 dark:text-emerald-300'>
                  <span className='size-1.5 rounded-full bg-emerald-500' />
                  {t('Healthy')} {report.healthy_models}
                </span>
                <span className='inline-flex items-center gap-1 text-amber-700 dark:text-amber-300'>
                  <span className='size-1.5 rounded-full bg-amber-500' />
                  {t('Degraded')} {report.degraded_models}
                </span>
                <span className='inline-flex items-center gap-1 text-rose-700 dark:text-rose-300'>
                  <span className='size-1.5 rounded-full bg-rose-500' />
                  {t('Unhealthy')} {report.unhealthy_models}
                </span>
                {report.idle_models > 0 && (
                  <span className='text-muted-foreground inline-flex items-center gap-1'>
                    <span className='bg-muted-foreground/45 size-1.5 rounded-full' />
                    {t('No Traffic')} {report.idle_models}
                  </span>
                )}
              </div>
            </div>
          </div>

          {/* 4. Top Error Code */}
          <div className='bg-muted/40 flex flex-col justify-between gap-2.5 rounded-xl p-3.5'>
            <div className='text-muted-foreground flex items-center gap-2 text-xs font-medium'>
              <IconBadge
                tone={topErrorCode ? 'warning' : 'success'}
                size='xs'
              >
                {topErrorCode ? <ShieldAlert /> : <CheckCircle2 />}
              </IconBadge>
              <span>{t('Top Error Code')}</span>
            </div>
            {topErrorCode && topErrorTone ? (
              <div className='space-y-1.5'>
                <div>
                  <Badge
                    variant='outline'
                    className={cn(
                      'h-6 max-w-full rounded-md px-2 font-mono text-xs font-medium',
                      topErrorTone.badgeClass
                    )}
                  >
                    <span className='truncate'>
                      {formatErrorCodeLabel(topErrorCode)}
                    </span>
                  </Badge>
                </div>
                <div className='text-foreground/85 text-xs font-medium tabular-nums'>
                  {t('{{count}} occurrences ({{share}})', {
                    count: formatNumber(topErrorCode.count, locale),
                    share: formatHealthPercent(topErrorCode.share, locale),
                  })}
                </div>
                <div className='text-muted-foreground text-[11px] tabular-nums'>
                  {t('{{count}} distinct error codes', {
                    count: report.error_codes.length,
                  })}
                </div>
              </div>
            ) : (
              <div className='space-y-1'>
                <div className='font-mono text-2xl leading-none font-bold text-emerald-600 dark:text-emerald-400'>
                  0
                </div>
                <div className='text-muted-foreground text-xs'>
                  {t('No errors in selected window')}
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Integrated Full-Width Health Trend Timeline */}
        <div className='border-border/70 border-t px-4 py-4 sm:px-5'>
          <div className='mb-3 flex flex-wrap items-center justify-between gap-2'>
            <div className='flex flex-wrap items-baseline gap-x-2.5 gap-y-0.5'>
              <h3 className='text-foreground text-sm font-semibold'>
                {t('Health Trend')}
              </h3>
              <span className='text-muted-foreground text-xs'>
                {t('Success rate and traffic volume over the selected window')}
              </span>
            </div>

            <div className='text-muted-foreground flex flex-wrap items-center gap-3 text-[11px]'>
              {hasTimelineTraffic && (
                <span className='font-mono tabular-nums'>
                  {t('Peak: {{count}} reqs', {
                    count: formatNumber(maxTimelineRequests, locale),
                  })}
                </span>
              )}
              <span className='inline-flex items-center gap-1 whitespace-nowrap'>
                <span className='size-2 shrink-0 rounded-full bg-emerald-500' />
                {t('Healthy')}
              </span>
              <span className='inline-flex items-center gap-1 whitespace-nowrap'>
                <span className='size-2 shrink-0 rounded-full bg-amber-500' />
                {t('Degraded')}
              </span>
              <span className='inline-flex items-center gap-1 whitespace-nowrap'>
                <span className='size-2 shrink-0 rounded-full bg-rose-500' />
                {t('Unhealthy')}
              </span>
              <span className='inline-flex items-center gap-1 whitespace-nowrap'>
                <span className='bg-muted-foreground/30 size-2 shrink-0 rounded-full' />
                {t('No Traffic')}
              </span>
            </div>
          </div>

          <TooltipProvider delay={60}>
            <div className='relative'>
              {/* Subtle reference lines */}
              <div
                aria-hidden='true'
                className='pointer-events-none absolute inset-x-0 top-0 flex h-24 flex-col justify-between'
              >
                <div className='border-border/40 border-b border-dashed' />
                <div className='border-border/40 border-b border-dashed' />
                <div className='border-border/70 border-b' />
              </div>

              <div
                className='relative flex h-24 items-end gap-1 pt-1'
                role='img'
                aria-label={t('Health Trend')}
              >
                {report.timeline.map((point) => {
                  const heightPercent =
                    point.total_requests > 0
                      ? Math.max(
                          14,
                          Math.round(
                            (point.total_requests / maxTimelineRequests) * 100
                          )
                        )
                      : 6
                  return (
                    <Tooltip key={point.ts}>
                      <TooltipTrigger
                        render={
                          <div className='group/bar hover:bg-muted/40 flex h-full min-w-0 flex-1 items-end rounded-t-md px-[1px] transition-colors' />
                        }
                      >
                        <div
                          className={cn(
                            'w-full origin-bottom rounded-t-[4px] transition-all group-hover/bar:scale-y-[1.03]',
                            getTimelineBarColor(point)
                          )}
                          style={{ height: `${heightPercent}%` }}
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
                                {formatHealthPercent(
                                  point.success_rate,
                                  locale
                                )}
                              </span>
                            </div>
                            <div>
                              {t('Requests')}:{' '}
                              {formatNumber(point.total_requests, locale)} (
                              {t('Success')}:{' '}
                              {formatNumber(point.success_count, locale)} /{' '}
                              {t('Errors')}:{' '}
                              {formatNumber(point.error_count, locale)})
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
            </div>
          </TooltipProvider>

          {report.timeline.length >= 2 && lastPoint && (
            <div className='text-muted-foreground mt-2 flex items-center justify-between font-mono text-[11px]'>
              <span title={formatTimestampToDate(report.timeline[0].ts)}>
                {formatTimelineTick(
                  report.timeline[0].ts,
                  props.windowValue,
                  locale
                )}
              </span>
              {midPoint && (
                <span
                  className='hidden sm:inline'
                  title={formatTimestampToDate(midPoint.ts)}
                >
                  {formatTimelineTick(midPoint.ts, props.windowValue, locale)}
                </span>
              )}
              <span title={formatTimestampToDate(lastPoint.ts)}>
                {formatTimelineTick(lastPoint.ts, props.windowValue, locale)}
              </span>
            </div>
          )}
        </div>
      </section>

      {/* Error Code Statistics Section */}
      <ChannelHealthErrorCodesPanel
        errorCodes={report.error_codes}
        selectedErrorCodeKey={props.selectedErrorCodeKey}
        onSelectErrorCodeKey={props.onSelectErrorCodeKey}
      />

      {/* All Channel Models Breakdown Table */}
      <ChannelHealthModelsTable
        models={report.models}
        selectedErrorCodeKey={props.selectedErrorCodeKey}
        selectedErrorCodeLabel={selectedErrorCodeLabel}
        onClearErrorCodeFilter={() => props.onSelectErrorCodeKey(null)}
        pendingModelName={props.pendingModelName}
        onToggleModelStatus={props.onToggleModelStatus}
      />

      {/* Historical backfill info when ERROR_LOG_ENABLED is off */}
      {report.has_historical_backfill && !report.error_log_enabled && (
        <Alert>
          <AlertDescription className='text-xs'>
            {t(
              'Requests since server startup are tracked in real time regardless of error log settings. Earlier history in this window is backfilled from stored logs, which may omit some failures when ERROR_LOG_ENABLED is off.'
            )}
          </AlertDescription>
        </Alert>
      )}

      <ConfirmDialog
        open={channelActionConfirm === 'disable'}
        onOpenChange={(open) => {
          if (!open) setChannelActionConfirm(null)
        }}
        destructive
        title={t('Disable Channel')}
        desc={t(
          'Disable "{{name}}" immediately? Routing will stop sending requests to this channel until restored.',
          { name: report.channel_name }
        )}
        confirmText={t('Disable Channel')}
        isLoading={props.isChannelStatusUpdating}
        handleConfirm={() => {
          props.onToggleChannelStatus?.(false)
          setChannelActionConfirm(null)
        }}
      />

      <ConfirmDialog
        open={channelActionConfirm === 'restore'}
        onOpenChange={(open) => {
          if (!open) setChannelActionConfirm(null)
        }}
        title={t('Restore Channel')}
        desc={t(
          'Re-enable "{{name}}" and reset its health auto-ban evaluation baseline?',
          { name: report.channel_name }
        )}
        confirmText={t('Restore Channel')}
        isLoading={props.isChannelStatusUpdating}
        handleConfirm={() => {
          props.onToggleChannelStatus?.(true, restoreAllModels)
          setChannelActionConfirm(null)
        }}
      >
        {(report.disabled_models_count ?? 0) > 0 && (
          <div className='bg-muted/40 flex items-center justify-between gap-3 rounded-lg px-3 py-2.5'>
            <Label
              htmlFor={restoreModelsSwitchId}
              className='cursor-pointer text-xs font-medium'
            >
              {t('Also restore {{count}} banned models on this channel', {
                count: report.disabled_models_count ?? 0,
              })}
            </Label>
            <Switch
              id={restoreModelsSwitchId}
              checked={restoreAllModels}
              onCheckedChange={setRestoreAllModels}
            />
          </div>
        )}
      </ConfirmDialog>
    </div>
  )
}
