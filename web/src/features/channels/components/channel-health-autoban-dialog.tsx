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
import { useMutation } from '@tanstack/react-query'
import {
  CheckCircle2,
  Clock,
  Cpu,
  Eye,
  Play,
  ShieldAlert,
  ShieldBan,
  ShieldCheck,
} from 'lucide-react'
import { useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { Dialog } from '@/components/dialog'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { IconBadge } from '@/components/ui/icon-badge'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { Switch } from '@/components/ui/switch'
import { toIntlLocale } from '@/i18n/languages'
import { formatNumber, formatTimestampToDate } from '@/lib/format'
import { handleServerError } from '@/lib/handle-server-error'
import { cn } from '@/lib/utils'

import {
  evaluateChannelHealthAutoBan,
  updateChannelHealthAutoBanConfig,
} from '../api'
import { formatRelativeTime } from '../lib'
import { formatHealthPercent } from '../lib/channel-health'
import type {
  ChannelHealthAutoBanConfig,
  ChannelHealthAutoBanEvaluationResult,
  ChannelHealthAutoBanWindow,
  ChannelHealthBanEvent,
} from '../types'

interface ChannelHealthAutoBanDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  config: ChannelHealthAutoBanConfig | undefined
  events: ChannelHealthBanEvent[]
  onUpdated: () => void
}

const DEFAULT_CONFIG: ChannelHealthAutoBanConfig = {
  window: '15m',
  model_auto_ban_enabled: false,
  model_min_requests: 10,
  model_min_errors: 5,
  model_success_rate_threshold: 50,
  model_cooldown_minutes: 30,
  channel_auto_ban_enabled: false,
  channel_min_requests: 20,
  channel_min_errors: 10,
  channel_success_rate_threshold: 40,
  disable_channel_when_all_models_banned: false,
  channel_cooldown_minutes: 0,
  respect_channel_auto_ban: true,
}

const EVAL_WINDOWS: ReadonlyArray<{
  value: ChannelHealthAutoBanWindow
  labelKey: string
}> = [
  { value: '15m', labelKey: 'Last 15m' },
  { value: '1h', labelKey: 'Last 1h' },
  { value: '6h', labelKey: 'Last 6h' },
  { value: '24h', labelKey: 'Last 24h' },
]

function getEventBadgeMeta(action: string): {
  labelKey: string
  className: string
} {
  switch (action) {
    case 'model_auto_banned':
      return {
        labelKey: 'Model Auto-Banned',
        className:
          'border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-300',
      }
    case 'channel_auto_banned':
      return {
        labelKey: 'Channel Auto-Banned',
        className:
          'border-rose-500/30 bg-rose-500/10 text-rose-700 dark:text-rose-300',
      }
    case 'model_auto_restored':
      return {
        labelKey: 'Model Auto-Restored',
        className:
          'border-emerald-500/25 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300',
      }
    case 'channel_auto_restored':
      return {
        labelKey: 'Channel Auto-Restored',
        className:
          'border-emerald-500/25 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300',
      }
    case 'model_manual_banned':
      return {
        labelKey: 'Model Disabled',
        className:
          'border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-300',
      }
    case 'channel_manual_banned':
      return {
        labelKey: 'Channel Disabled',
        className:
          'border-rose-500/30 bg-rose-500/10 text-rose-700 dark:text-rose-300',
      }
    case 'model_manual_restored':
      return {
        labelKey: 'Model Restored',
        className:
          'border-emerald-500/25 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300',
      }
    case 'channel_manual_restored':
      return {
        labelKey: 'Channel Restored',
        className:
          'border-emerald-500/25 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300',
      }
    default:
      return {
        labelKey: action,
        className: 'border-border/70 bg-muted/60 text-muted-foreground',
      }
  }
}

function parseIntField(raw: string, fallback: number): number {
  const parsed = Number.parseInt(raw, 10)
  if (!Number.isFinite(parsed)) {
    return fallback
  }
  return parsed
}

function parseFloatField(raw: string, fallback: number): number {
  const parsed = Number.parseFloat(raw)
  if (!Number.isFinite(parsed)) {
    return fallback
  }
  return parsed
}

export function ChannelHealthAutoBanDialog(
  props: ChannelHealthAutoBanDialogProps
) {
  const { t, i18n } = useTranslation()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  const [draftOverride, setDraftOverride] =
    useState<ChannelHealthAutoBanConfig | null>(null)
  const [evalResult, setEvalResult] =
    useState<ChannelHealthAutoBanEvaluationResult | null>(null)

  const idPrefix = useId()
  const draft = draftOverride ?? props.config ?? DEFAULT_CONFIG

  const handleOpenChange = (nextOpen: boolean) => {
    if (!nextOpen) {
      setDraftOverride(null)
      setEvalResult(null)
    }
    props.onOpenChange(nextOpen)
  }

  const windowLabels: Record<ChannelHealthAutoBanWindow, string> = {
    '15m': t('Last 15m'),
    '1h': t('Last 1h'),
    '6h': t('Last 6h'),
    '24h': t('Last 24h'),
  }

  const saveMutation = useMutation({
    mutationFn: (cfg: ChannelHealthAutoBanConfig) =>
      updateChannelHealthAutoBanConfig(cfg),
    onSuccess: () => {
      toast.success(t('Auto-ban policy saved'))
      props.onUpdated()
      handleOpenChange(false)
    },
    onError: (error) => {
      handleServerError(error, t('Failed to save auto-ban policy'))
    },
  })

  const evaluateMutation = useMutation({
    mutationFn: (params: {
      dry_run: boolean
      config: ChannelHealthAutoBanConfig
    }) => evaluateChannelHealthAutoBan(params),
    onSuccess: (result) => {
      setEvalResult(result)
      if (!result.dry_run) {
        const totalBanned =
          result.banned_models.length + result.banned_channels.length
        if (totalBanned > 0) {
          toast.success(
            t('Auto-ban executed: {{models}} models, {{channels}} channels banned', {
              models: result.banned_models.length,
              channels: result.banned_channels.length,
            })
          )
        } else {
          toast.info(t('No models or channels matched the auto-ban rules'))
        }
        props.onUpdated()
      }
    },
    onError: (error) => {
      handleServerError(error, t('Failed to evaluate auto-ban rules'))
    },
  })

  const anyRuleEnabled =
    draft.model_auto_ban_enabled || draft.channel_auto_ban_enabled
  const isBusy = saveMutation.isPending || evaluateMutation.isPending

  const handleFieldChange = <K extends keyof ChannelHealthAutoBanConfig>(
    key: K,
    value: ChannelHealthAutoBanConfig[K]
  ) => {
    setDraftOverride((prev) => ({
      ...(prev ?? props.config ?? DEFAULT_CONFIG),
      [key]: value,
    }))
  }

  return (
    <Dialog
      open={props.open}
      onOpenChange={handleOpenChange}
      title={
        <span className='flex items-center gap-2'>
          <IconBadge
            tone={anyRuleEnabled ? 'warning' : 'neutral'}
            size='sm'
          >
            {anyRuleEnabled ? <ShieldCheck /> : <ShieldAlert />}
          </IconBadge>
          <span>{t('Health Auto-Ban Policy')}</span>
        </span>
      }
      description={t(
        'Automatically disable unhealthy models or channels based on real-time success rate and error thresholds, with optional cooldown auto-recovery.'
      )}
      contentClassName='sm:max-w-2xl'
      contentHeight='min(72vh, 640px)'
      footer={
        <div className='flex w-full flex-wrap items-center justify-between gap-2'>
          <div className='flex flex-wrap items-center gap-2'>
            <Button
              type='button'
              variant='outline'
              size='sm'
              className='gap-1.5'
              disabled={!anyRuleEnabled || isBusy}
              onClick={() =>
                evaluateMutation.mutate({ dry_run: true, config: draft })
              }
            >
              <Eye className='size-3.5' />
              {t('Preview Matches')}
            </Button>
            <Button
              type='button'
              variant='secondary'
              size='sm'
              className='gap-1.5'
              disabled={!anyRuleEnabled || isBusy}
              onClick={() =>
                evaluateMutation.mutate({ dry_run: false, config: draft })
              }
            >
              <Play className='size-3.5' />
              {t('Run Now')}
            </Button>
          </div>
          <div className='flex items-center gap-2'>
            <Button
              type='button'
              variant='ghost'
              size='sm'
              disabled={isBusy}
              onClick={() => handleOpenChange(false)}
            >
              {t('Cancel')}
            </Button>
            <Button
              type='button'
              size='sm'
              disabled={isBusy}
              onClick={() => saveMutation.mutate(draft)}
            >
              {t('Save Policy')}
            </Button>
          </div>
        </div>
      }
    >
      <div className='space-y-4'>
        {/* Global Window & Safety Guard */}
        <div className='bg-muted/40 grid grid-cols-1 gap-3 rounded-xl p-3.5 sm:grid-cols-2 sm:items-center'>
          <div className='space-y-1.5'>
            <Label htmlFor={`${idPrefix}-window`} className='text-xs font-medium'>
              {t('Evaluation Window')}
            </Label>
            <Select
              value={draft.window}
              onValueChange={(value) => {
                if (value) {
                  handleFieldChange(
                    'window',
                    value as ChannelHealthAutoBanWindow
                  )
                }
              }}
              items={windowLabels}
            >
              <SelectTrigger
                id={`${idPrefix}-window`}
                size='sm'
                className='bg-background h-8 w-full text-xs'
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {EVAL_WINDOWS.map((item) => (
                  <SelectItem key={item.value} value={item.value}>
                    {t(item.labelKey)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <div className='bg-background/80 border-border/60 flex items-center justify-between gap-3 rounded-lg border px-3 py-2.5'>
            <div className='min-w-0 space-y-0.5'>
              <Label
                htmlFor={`${idPrefix}-respect-autoban`}
                className='cursor-pointer text-xs font-medium'
              >
                {t('Respect Channel Auto-Ban Flag')}
              </Label>
              <p className='text-muted-foreground text-[11px]'>
                {t('Skip channels with automatic disabling turned off')}
              </p>
            </div>
            <Switch
              id={`${idPrefix}-respect-autoban`}
              checked={draft.respect_channel_auto_ban}
              onCheckedChange={(checked) =>
                handleFieldChange('respect_channel_auto_ban', checked)
              }
            />
          </div>
        </div>

        {/* Model-Level Auto-Ban Section */}
        <div className='border-border/70 bg-card space-y-3.5 rounded-xl border p-4'>
          <div className='flex items-start justify-between gap-3'>
            <div className='flex min-w-0 items-start gap-2.5'>
              <IconBadge tone='warning' size='sm' className='mt-0.5'>
                <Cpu />
              </IconBadge>
              <div className='min-w-0 space-y-0.5'>
                <Label
                  htmlFor={`${idPrefix}-model-enabled`}
                  className='cursor-pointer text-sm font-semibold'
                >
                  {t('Model Auto-Ban')}
                </Label>
                <p className='text-muted-foreground text-xs'>
                  {t(
                    'Automatically disable individual failing models on a channel without affecting other healthy models.'
                  )}
                </p>
              </div>
            </div>
            <Switch
              id={`${idPrefix}-model-enabled`}
              checked={draft.model_auto_ban_enabled}
              onCheckedChange={(checked) =>
                handleFieldChange('model_auto_ban_enabled', checked)
              }
            />
          </div>

          <div
            className={cn(
              'grid grid-cols-2 gap-3 sm:grid-cols-4',
              !draft.model_auto_ban_enabled && 'opacity-55'
            )}
          >
            <div className='space-y-1'>
              <Label
                htmlFor={`${idPrefix}-model-min-req`}
                className='text-muted-foreground text-[11px]'
              >
                {t('Min Requests')}
              </Label>
              <Input
                id={`${idPrefix}-model-min-req`}
                type='number'
                min={1}
                max={100000}
                value={draft.model_min_requests}
                onChange={(event) =>
                  handleFieldChange(
                    'model_min_requests',
                    parseIntField(event.target.value, draft.model_min_requests)
                  )
                }
                className='h-8 font-mono text-xs'
              />
            </div>

            <div className='space-y-1'>
              <Label
                htmlFor={`${idPrefix}-model-min-err`}
                className='text-muted-foreground text-[11px]'
              >
                {t('Min Errors')}
              </Label>
              <Input
                id={`${idPrefix}-model-min-err`}
                type='number'
                min={1}
                max={100000}
                value={draft.model_min_errors}
                onChange={(event) =>
                  handleFieldChange(
                    'model_min_errors',
                    parseIntField(event.target.value, draft.model_min_errors)
                  )
                }
                className='h-8 font-mono text-xs'
              />
            </div>

            <div className='space-y-1'>
              <Label
                htmlFor={`${idPrefix}-model-rate`}
                className='text-muted-foreground text-[11px]'
              >
                {t('Success Rate < (%)')}
              </Label>
              <Input
                id={`${idPrefix}-model-rate`}
                type='number'
                min={1}
                max={99}
                step={1}
                value={draft.model_success_rate_threshold}
                onChange={(event) =>
                  handleFieldChange(
                    'model_success_rate_threshold',
                    parseFloatField(
                      event.target.value,
                      draft.model_success_rate_threshold
                    )
                  )
                }
                className='h-8 font-mono text-xs'
              />
            </div>

            <div className='space-y-1'>
              <Label
                htmlFor={`${idPrefix}-model-cooldown`}
                className='text-muted-foreground text-[11px]'
              >
                {t('Cooldown (min)')}
              </Label>
              <Input
                id={`${idPrefix}-model-cooldown`}
                type='number'
                min={0}
                max={10080}
                value={draft.model_cooldown_minutes}
                onChange={(event) =>
                  handleFieldChange(
                    'model_cooldown_minutes',
                    parseIntField(
                      event.target.value,
                      draft.model_cooldown_minutes
                    )
                  )
                }
                className='h-8 font-mono text-xs'
              />
            </div>
          </div>
          <p className='text-muted-foreground text-[11px]'>
            {t(
              'Set cooldown to 0 to keep models disabled until manually restored.'
            )}
          </p>
        </div>

        {/* Channel-Level Auto-Ban Section */}
        <div className='border-border/70 bg-card space-y-3.5 rounded-xl border p-4'>
          <div className='flex items-start justify-between gap-3'>
            <div className='flex min-w-0 items-start gap-2.5'>
              <IconBadge tone='destructive' size='sm' className='mt-0.5'>
                <ShieldBan />
              </IconBadge>
              <div className='min-w-0 space-y-0.5'>
                <Label
                  htmlFor={`${idPrefix}-channel-enabled`}
                  className='cursor-pointer text-sm font-semibold'
                >
                  {t('Channel Auto-Ban')}
                </Label>
                <p className='text-muted-foreground text-xs'>
                  {t(
                    'Automatically disable the entire channel when overall success rate drops below the configured threshold.'
                  )}
                </p>
              </div>
            </div>
            <Switch
              id={`${idPrefix}-channel-enabled`}
              checked={draft.channel_auto_ban_enabled}
              onCheckedChange={(checked) =>
                handleFieldChange('channel_auto_ban_enabled', checked)
              }
            />
          </div>

          <div
            className={cn(
              'space-y-3',
              !draft.channel_auto_ban_enabled && 'opacity-55'
            )}
          >
            <div className='grid grid-cols-2 gap-3 sm:grid-cols-4'>
              <div className='space-y-1'>
                <Label
                  htmlFor={`${idPrefix}-channel-min-req`}
                  className='text-muted-foreground text-[11px]'
                >
                  {t('Min Requests')}
                </Label>
                <Input
                  id={`${idPrefix}-channel-min-req`}
                  type='number'
                  min={1}
                  max={100000}
                  value={draft.channel_min_requests}
                  onChange={(event) =>
                    handleFieldChange(
                      'channel_min_requests',
                      parseIntField(
                        event.target.value,
                        draft.channel_min_requests
                      )
                    )
                  }
                  className='h-8 font-mono text-xs'
                />
              </div>

              <div className='space-y-1'>
                <Label
                  htmlFor={`${idPrefix}-channel-min-err`}
                  className='text-muted-foreground text-[11px]'
                >
                  {t('Min Errors')}
                </Label>
                <Input
                  id={`${idPrefix}-channel-min-err`}
                  type='number'
                  min={1}
                  max={100000}
                  value={draft.channel_min_errors}
                  onChange={(event) =>
                    handleFieldChange(
                      'channel_min_errors',
                      parseIntField(
                        event.target.value,
                        draft.channel_min_errors
                      )
                    )
                  }
                  className='h-8 font-mono text-xs'
                />
              </div>

              <div className='space-y-1'>
                <Label
                  htmlFor={`${idPrefix}-channel-rate`}
                  className='text-muted-foreground text-[11px]'
                >
                  {t('Success Rate < (%)')}
                </Label>
                <Input
                  id={`${idPrefix}-channel-rate`}
                  type='number'
                  min={1}
                  max={99}
                  step={1}
                  value={draft.channel_success_rate_threshold}
                  onChange={(event) =>
                    handleFieldChange(
                      'channel_success_rate_threshold',
                      parseFloatField(
                        event.target.value,
                        draft.channel_success_rate_threshold
                      )
                    )
                  }
                  className='h-8 font-mono text-xs'
                />
              </div>

              <div className='space-y-1'>
                <Label
                  htmlFor={`${idPrefix}-channel-cooldown`}
                  className='text-muted-foreground text-[11px]'
                >
                  {t('Cooldown (min)')}
                </Label>
                <Input
                  id={`${idPrefix}-channel-cooldown`}
                  type='number'
                  min={0}
                  max={10080}
                  value={draft.channel_cooldown_minutes}
                  onChange={(event) =>
                    handleFieldChange(
                      'channel_cooldown_minutes',
                      parseIntField(
                        event.target.value,
                        draft.channel_cooldown_minutes
                      )
                    )
                  }
                  className='h-8 font-mono text-xs'
                />
              </div>
            </div>

            <div className='bg-muted/40 flex items-center justify-between gap-3 rounded-lg px-3 py-2'>
              <div className='min-w-0'>
                <Label
                  htmlFor={`${idPrefix}-all-models-banned`}
                  className='cursor-pointer text-xs font-medium'
                >
                  {t('Disable channel when all configured models are banned')}
                </Label>
              </div>
              <Switch
                id={`${idPrefix}-all-models-banned`}
                checked={draft.disable_channel_when_all_models_banned}
                onCheckedChange={(checked) =>
                  handleFieldChange(
                    'disable_channel_when_all_models_banned',
                    checked
                  )
                }
              />
            </div>
          </div>
        </div>

        {/* Dry-Run / Immediate Evaluation Result */}
        {evalResult && (
          <div className='border-border/70 bg-muted/30 space-y-2.5 rounded-xl border p-3.5'>
            <div className='flex flex-wrap items-center justify-between gap-2 text-xs'>
              <div className='flex items-center gap-2 font-semibold'>
                {evalResult.banned_models.length === 0 &&
                evalResult.banned_channels.length === 0 ? (
                  <CheckCircle2 className='size-4 text-emerald-500' />
                ) : (
                  <ShieldAlert className='size-4 text-amber-500' />
                )}
                <span>
                  {evalResult.dry_run
                    ? t('Preview Results')
                    : t('Execution Results')}
                </span>
              </div>
              <span className='text-muted-foreground tabular-nums'>
                {t(
                  'Checked {{checked}} channels · {{models}} models / {{channels}} channels matched',
                  {
                    checked: formatNumber(evalResult.checked_channels, locale),
                    models: formatNumber(
                      evalResult.banned_models.length,
                      locale
                    ),
                    channels: formatNumber(
                      evalResult.banned_channels.length,
                      locale
                    ),
                  }
                )}
              </span>
            </div>

            {evalResult.banned_models.length === 0 &&
            evalResult.banned_channels.length === 0 ? (
              <p className='text-muted-foreground text-xs'>
                {t('No models or channels matched the auto-ban rules')}
              </p>
            ) : (
              <div className='max-h-40 space-y-1.5 overflow-y-auto pr-1'>
                {evalResult.banned_channels.map((hit) => (
                  <div
                    key={`ch-${hit.channel_id}`}
                    className='border-rose-500/25 bg-rose-500/[0.05] flex flex-wrap items-center justify-between gap-2 rounded-lg border px-2.5 py-2 text-xs'
                  >
                    <div className='flex min-w-0 items-center gap-2'>
                      <Badge
                        variant='outline'
                        className='h-5 shrink-0 border-rose-500/30 bg-rose-500/10 px-1.5 text-[10px] text-rose-700 dark:text-rose-300'
                      >
                        {t('Channel')}
                      </Badge>
                      <span className='truncate font-medium'>
                        {hit.channel_name} #{hit.channel_id}
                      </span>
                    </div>
                    <span className='text-muted-foreground font-mono text-[11px] tabular-nums'>
                      {hit.total_requests > 0
                        ? `${formatHealthPercent(hit.success_rate, locale)} · ${hit.error_count}/${hit.total_requests}`
                        : hit.reason}
                    </span>
                  </div>
                ))}
                {evalResult.banned_models.map((hit) => (
                  <div
                    key={`m-${hit.channel_id}-${hit.model_name}`}
                    className='border-amber-500/25 bg-amber-500/[0.05] flex flex-wrap items-center justify-between gap-2 rounded-lg border px-2.5 py-2 text-xs'
                  >
                    <div className='flex min-w-0 items-center gap-2'>
                      <Badge
                        variant='outline'
                        className='h-5 shrink-0 border-amber-500/30 bg-amber-500/10 px-1.5 text-[10px] text-amber-700 dark:text-amber-300'
                      >
                        {t('Model')}
                      </Badge>
                      <span className='truncate font-medium'>
                        {hit.channel_name}
                      </span>
                      <span className='text-muted-foreground font-mono'>
                        {hit.model_name}
                      </span>
                    </div>
                    <span className='text-muted-foreground font-mono text-[11px] tabular-nums'>
                      {formatHealthPercent(hit.success_rate, locale)} ·{' '}
                      {hit.error_count}/{hit.total_requests}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* Recent Auto-Ban & Recovery Events */}
        {props.events.length > 0 && (
          <div className='space-y-2'>
            <div className='flex items-center justify-between'>
              <h4 className='text-foreground text-xs font-semibold'>
                {t('Recent Ban & Recovery Activity')}
              </h4>
              <span className='text-muted-foreground font-mono text-[11px] tabular-nums'>
                {formatNumber(props.events.length, locale)}
              </span>
            </div>
            <div className='border-border/60 max-h-40 divide-y overflow-y-auto rounded-xl border'>
              {props.events.slice(0, 10).map((ev) => {
                const badge = getEventBadgeMeta(ev.action)
                return (
                  <div
                    key={`${ev.timestamp}-${ev.action}-${ev.channel_id}-${ev.model_name ?? ''}-${ev.reason ?? ''}`}
                    className='flex flex-col gap-1 px-3 py-2 text-xs'
                  >
                    <div className='flex flex-wrap items-center justify-between gap-2'>
                      <div className='flex min-w-0 items-center gap-1.5'>
                        <Badge
                          variant='outline'
                          className={cn(
                            'h-5 shrink-0 rounded-md px-1.5 text-[10px] font-medium',
                            badge.className
                          )}
                        >
                          {t(badge.labelKey)}
                        </Badge>
                        <span className='truncate font-medium'>
                          {ev.channel_name || `#${ev.channel_id}`}
                        </span>
                        {ev.model_name && (
                          <span className='text-muted-foreground truncate font-mono text-[11px]'>
                            · {ev.model_name}
                          </span>
                        )}
                      </div>
                      <span
                        className='text-muted-foreground inline-flex shrink-0 items-center gap-1 text-[11px]'
                        title={formatTimestampToDate(ev.timestamp)}
                      >
                        <Clock className='size-3' />
                        {formatRelativeTime(ev.timestamp, locale)}
                      </span>
                    </div>
                    {ev.reason && (
                      <p className='text-muted-foreground truncate text-[11px]'>
                        {ev.reason}
                      </p>
                    )}
                  </div>
                )
              })}
            </div>
          </div>
        )}
      </div>
    </Dialog>
  )
}
