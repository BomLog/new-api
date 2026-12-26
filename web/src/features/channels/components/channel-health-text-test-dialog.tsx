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
  AlertTriangle,
  Brain,
  CalendarClock,
  CheckCircle2,
  Clock,
  Cpu,
  History,
  Loader2,
  MessageSquareText,
  Play,
  SlidersHorizontal,
  Sparkles,
  XCircle,
} from 'lucide-react'
import { useId, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { DateTimePicker } from '@/components/datetime-picker'
import { Dialog } from '@/components/dialog'
import { EmptyState } from '@/components/empty-state'
import { MultiSelect, type Option } from '@/components/multi-select'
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
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { Textarea } from '@/components/ui/textarea'
import { resolveModelIconKey } from '@/features/keys/lib/model-vendor-icons'
import { toIntlLocale } from '@/i18n/languages'
import { formatNumber, formatTimestampToDate } from '@/lib/format'
import { handleServerError } from '@/lib/handle-server-error'
import { getLobeIcon } from '@/lib/lobe-icon'
import { cn } from '@/lib/utils'

import {
  runChannelHealthTextTestNow,
  updateChannelHealthTextTestConfig,
} from '../api'
import { formatRelativeTime, getChannelTypeIcon } from '../lib'
import {
  countMatchedTextTestTargets,
  formatHealthLatency,
} from '../lib/channel-health'
import type {
  ChannelHealthTextTestConfig,
  ChannelHealthTextTestMatchMode,
  ChannelHealthTextTestPayload,
  ChannelHealthTextTestReasoningEffort,
  ChannelHealthTextTestRun,
  ChannelHealthTextTestScheduleMode,
  ChannelHealthTextTestStreamMode,
} from '../types'

interface ChannelHealthTextTestDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  payload: ChannelHealthTextTestPayload | undefined
  onUpdated: () => void
}

type DialogTabId = 'prompt' | 'reasoning' | 'schedule' | 'history'

interface IQPromptPreset {
  id: string
  labelKey: string
  prompt: string
  systemPrompt: string
  expectedAnswer: string
  matchMode: ChannelHealthTextTestMatchMode
  reasoningEffort: ChannelHealthTextTestReasoningEffort
  maxTokens: number
}

const IQ_PROMPT_PRESETS: ReadonlyArray<IQPromptPreset> = [
  {
    id: 'logic_trap',
    labelKey: 'Logic Trap',
    prompt:
      '一个农夫有17只羊，除了9只以外都跑了，请问农夫现在还剩几只羊？请只输出最终阿拉伯数字。',
    systemPrompt:
      '你正在参加精确逻辑推理评测，请仔细审题后仅输出最终答案，不要附带多余解释。',
    expectedAnswer: '9',
    matchMode: 'contains',
    reasoningEffort: 'medium',
    maxTokens: 1024,
  },
  {
    id: 'letter_count',
    labelKey: 'Letter Count',
    prompt:
      'Count the exact number of letter "r" (case-insensitive) in "strawberry" plus "raspberry". Reply with only the total integer.',
    systemPrompt: 'Reply with only the final integer.',
    expectedAnswer: '6',
    matchMode: 'contains',
    reasoningEffort: 'high',
    maxTokens: 2048,
  },
  {
    id: 'math_reasoning',
    labelKey: 'Math Reasoning',
    prompt:
      '甲、乙两人同时从相距100公里的两地相向而行，甲每小时走6公里，乙每小时走4公里。一只狗从甲出发，以每小时15公里的速度在两人之间来回跑，直到两人相遇。请问这只狗一共跑了多少公里？只回答数字。',
    systemPrompt: '请严谨计算并只输出最终数字。',
    expectedAnswer: '150',
    matchMode: 'contains',
    reasoningEffort: 'medium',
    maxTokens: 2048,
  },
  {
    id: 'code_debug',
    labelKey: 'Code Output',
    prompt:
      'What is the exact stdout of this Python snippet?\n```python\nx = [1, 2, 3]\ny = x[:]\ny.append(4)\nx += [5]\nprint(len(x), len(y), sum(x) - sum(y))\n```\nReply with only the exact output line.',
    systemPrompt:
      'Output only the exact stdout line with no markdown or explanation.',
    expectedAnswer: '4 4 1',
    matchMode: 'contains',
    reasoningEffort: 'medium',
    maxTokens: 2048,
  },
  {
    id: 'version_compare',
    labelKey: 'Decimal Compare',
    prompt:
      'Which number is larger: 9.11 or 9.9? Reply with only the larger number.',
    systemPrompt: 'Reply with only the larger number.',
    expectedAnswer: '9.9',
    matchMode: 'contains',
    reasoningEffort: 'low',
    maxTokens: 1024,
  },
  {
    id: 'ping',
    labelKey: 'Minimal Ping',
    prompt: 'hi',
    systemPrompt: '',
    expectedAnswer: '',
    matchMode: 'none',
    reasoningEffort: '',
    maxTokens: 64,
  },
]

const REASONING_EFFORT_OPTIONS: ReadonlyArray<{
  value: ChannelHealthTextTestReasoningEffort
  labelKey: string
}> = [
  { value: '', labelKey: 'Default' },
  { value: 'none', labelKey: 'Off' },
  { value: 'minimal', labelKey: 'Minimal' },
  { value: 'low', labelKey: 'Low' },
  { value: 'medium', labelKey: 'Medium' },
  { value: 'high', labelKey: 'High' },
  { value: 'xhigh', labelKey: 'Extra High' },
  { value: 'max', labelKey: 'Max' },
]

const THINKING_BUDGET_PRESETS: ReadonlyArray<{
  value: number | null
  labelKey: string
}> = [
  { value: null, labelKey: 'Auto' },
  { value: 0, labelKey: '0 (Off)' },
  { value: 1024, labelKey: '1K' },
  { value: 4096, labelKey: '4K' },
  { value: 8192, labelKey: '8K' },
  { value: 16384, labelKey: '16K' },
]

const MAX_TOKEN_PRESETS = [256, 1024, 2048, 4096, 8192] as const

const STREAM_MODE_OPTIONS: ReadonlyArray<{
  value: ChannelHealthTextTestStreamMode
  labelKey: string
}> = [
  { value: 'auto', labelKey: 'Auto' },
  { value: 'stream', labelKey: 'Stream' },
  { value: 'non_stream', labelKey: 'Non-stream' },
]

const ENDPOINT_OPTIONS: ReadonlyArray<{ value: string; labelKey: string }> = [
  { value: '', labelKey: 'Auto Detect' },
  { value: 'openai', labelKey: 'OpenAI Chat' },
  { value: 'openai-response', labelKey: 'OpenAI Responses' },
  { value: 'anthropic', labelKey: 'Anthropic Claude' },
  { value: 'gemini', labelKey: 'Google Gemini' },
]

const MATCH_MODE_OPTIONS: ReadonlyArray<{
  value: ChannelHealthTextTestMatchMode
  labelKey: string
}> = [
  { value: 'none', labelKey: 'Connectivity Only' },
  { value: 'contains', labelKey: 'Contains Keyword (| for OR)' },
  { value: 'exact', labelKey: 'Exact Match' },
  { value: 'regex', labelKey: 'Regular Expression' },
]

const INTERVAL_PRESETS: ReadonlyArray<{ minutes: number; labelKey: string }> = [
  { minutes: 15, labelKey: '15m' },
  { minutes: 30, labelKey: '30m' },
  { minutes: 60, labelKey: '1h' },
  { minutes: 360, labelKey: '6h' },
  { minutes: 720, labelKey: '12h' },
  { minutes: 1440, labelKey: '24h' },
]

const DAILY_TIME_PRESETS = ['00:00', '08:00', '12:00', '20:00'] as const

const SCHEDULE_MODES: ReadonlyArray<{
  value: ChannelHealthTextTestScheduleMode
  labelKey: string
}> = [
  { value: 'interval', labelKey: 'Interval' },
  { value: 'daily', labelKey: 'Daily Time' },
  { value: 'once', labelKey: 'One-Time' },
]

function getDefaultTextTestConfig(): ChannelHealthTextTestConfig {
  return {
    enabled: false,
    prompt: 'hi',
    system_prompt: '',
    max_tokens: 1024,
    reasoning_effort: '',
    thinking_budget: null,
    temperature: null,
    top_p: null,
    stream_mode: 'auto',
    endpoint_type: '',
    expected_answer: '',
    match_mode: 'contains',
    fail_on_mismatch: true,
    models: [],
    channel_ids: [],
    schedule_mode: 'interval',
    interval_minutes: 60,
    daily_time: '09:00',
    run_at: 0,
    timezone_offset: -new Date().getTimezoneOffset(),
    concurrency: 4,
    timeout_seconds: 60,
    record_to_health: true,
  }
}

function parseIntField(raw: string, fallback: number): number {
  const parsed = Number.parseInt(raw, 10)
  if (!Number.isFinite(parsed)) {
    return fallback
  }
  return parsed
}

function parseNullableInt(raw: string): number | null {
  const trimmed = raw.trim()
  if (trimmed === '') return null
  const parsed = Number.parseInt(trimmed, 10)
  return Number.isFinite(parsed) ? parsed : null
}

function parseNullableFloat(raw: string): number | null {
  const trimmed = raw.trim()
  if (trimmed === '') return null
  const parsed = Number.parseFloat(trimmed)
  return Number.isFinite(parsed) ? parsed : null
}

function formatUtcOffsetLabel(offsetMinutes: number): string {
  const sign = offsetMinutes >= 0 ? '+' : '-'
  const abs = Math.abs(offsetMinutes)
  const hours = Math.floor(abs / 60)
  const mins = abs % 60
  if (mins === 0) {
    return `UTC${sign}${hours}`
  }
  return `UTC${sign}${hours}:${String(mins).padStart(2, '0')}`
}

function renderItemStatusIcon(success: boolean, isMismatch: boolean) {
  if (success) {
    return <CheckCircle2 className='size-3.5 shrink-0 text-emerald-500' />
  }
  if (isMismatch) {
    return <AlertTriangle className='size-3.5 shrink-0 text-amber-500' />
  }
  return <XCircle className='size-3.5 shrink-0 text-rose-500' />
}

export function ChannelHealthTextTestDialog(
  props: ChannelHealthTextTestDialogProps
) {
  const { t, i18n } = useTranslation()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  const idPrefix = useId()

  const [activeTab, setActiveTab] = useState<DialogTabId>('prompt')
  const [draftOverride, setDraftOverride] =
    useState<ChannelHealthTextTestConfig | null>(null)
  const [localRuns, setLocalRuns] = useState<ChannelHealthTextTestRun[] | null>(
    null
  )
  const [selectedRunId, setSelectedRunId] = useState<string | null>(null)

  const baseConfig = useMemo<ChannelHealthTextTestConfig>(
    () => ({
      ...getDefaultTextTestConfig(),
      ...props.payload?.config,
    }),
    [props.payload?.config]
  )
  const draft = draftOverride ?? baseConfig
  const runs = localRuns ?? props.payload?.runs ?? []
  const channels = useMemo(
    () => props.payload?.channels ?? [],
    [props.payload?.channels]
  )
  const availableModels = useMemo(
    () => props.payload?.available_models ?? [],
    [props.payload?.available_models]
  )
  const isRemoteRunning = Boolean(props.payload?.running)
  const nextRunAt = props.payload?.next_run_at ?? 0

  const handleOpenChange = (nextOpen: boolean) => {
    if (!nextOpen) {
      setDraftOverride(null)
      setLocalRuns(null)
      setSelectedRunId(null)
      setActiveTab('prompt')
    }
    props.onOpenChange(nextOpen)
  }

  const updateDraft = <K extends keyof ChannelHealthTextTestConfig>(
    key: K,
    value: ChannelHealthTextTestConfig[K]
  ) => {
    setDraftOverride((prev) => ({
      ...(prev ?? baseConfig),
      timezone_offset: -new Date().getTimezoneOffset(),
      [key]: value,
    }))
  }

  const applyPreset = (preset: IQPromptPreset) => {
    setDraftOverride((prev) => ({
      ...(prev ?? baseConfig),
      timezone_offset: -new Date().getTimezoneOffset(),
      prompt: preset.prompt,
      system_prompt: preset.systemPrompt,
      expected_answer: preset.expectedAnswer,
      match_mode: preset.matchMode,
      reasoning_effort: preset.reasoningEffort,
      max_tokens: preset.maxTokens,
    }))
  }

  const modelOptions = useMemo<Option[]>(() => {
    const channelFilter = new Set(draft.channel_ids)
    const supportCounts = new Map<string, number>()
    for (const ch of channels) {
      if (ch.status !== 1) continue
      if (channelFilter.size > 0 && !channelFilter.has(ch.id)) continue
      for (const m of ch.models) {
        supportCounts.set(m, (supportCounts.get(m) ?? 0) + 1)
      }
    }

    const allModelNames = new Set<string>([
      ...availableModels,
      ...supportCounts.keys(),
      ...draft.models,
    ])
    return [...allModelNames]
      .sort((a, b) => a.localeCompare(b))
      .map((modelName) => {
        const iconKey = resolveModelIconKey(modelName)
        const count = supportCounts.get(modelName) ?? 0
        return {
          value: modelName,
          label: modelName,
          icon: iconKey ? getLobeIcon(`${iconKey}.Color`, 14) : undefined,
          hint:
            count > 0
              ? t('{{count}} ch', { count: formatNumber(count, locale) })
              : undefined,
        }
      })
  }, [availableModels, channels, draft.channel_ids, draft.models, locale, t])

  const channelOptions = useMemo<Option[]>(() => {
    return channels
      .filter((ch) => ch.status === 1)
      .map((ch) => {
        const iconName = getChannelTypeIcon(ch.type)
        return {
          value: String(ch.id),
          label: `${ch.name} (#${ch.id})`,
          icon: ch.type > 0 ? getLobeIcon(`${iconName}.Color`, 14) : undefined,
          hint: t('{{count}} models', {
            count: formatNumber(ch.models.length, locale),
          }),
        }
      })
  }, [channels, locale, t])

  const matchedSummary = useMemo(
    () =>
      countMatchedTextTestTargets(channels, draft.channel_ids, draft.models),
    [channels, draft.channel_ids, draft.models]
  )

  const matchModeLabels = useMemo<Record<ChannelHealthTextTestMatchMode, string>>(
    () => ({
      none: t('Connectivity Only'),
      contains: t('Contains Keyword (| for OR)'),
      exact: t('Exact Match'),
      regex: t('Regular Expression'),
    }),
    [t]
  )

  const endpointLabels = useMemo<Record<string, string>>(
    () =>
      Object.fromEntries(
        ENDPOINT_OPTIONS.map((opt) => [opt.value, t(opt.labelKey)])
      ),
    [t]
  )

  const saveMutation = useMutation({
    mutationFn: (cfg: ChannelHealthTextTestConfig) =>
      updateChannelHealthTextTestConfig({
        ...cfg,
        timezone_offset: -new Date().getTimezoneOffset(),
      }),
    onSuccess: (data) => {
      setDraftOverride(data.config)
      setLocalRuns(data.runs)
      toast.success(t('Scheduled text test saved'))
      props.onUpdated()
    },
    onError: (error) => {
      handleServerError(error, t('Failed to save scheduled text test'))
    },
  })

  const runNowMutation = useMutation({
    mutationFn: (cfg: ChannelHealthTextTestConfig) =>
      runChannelHealthTextTestNow({
        config: {
          ...cfg,
          timezone_offset: -new Date().getTimezoneOffset(),
        },
      }),
    onSuccess: (data) => {
      setLocalRuns(data.runs)
      setSelectedRunId(data.run.id)
      setActiveTab('history')
      if (data.run.total === 0) {
        toast.info(t('No enabled channels matched the selected models'))
      } else {
        toast.success(
          t('Text test finished: {{succeeded}}/{{total}} succeeded', {
            succeeded: data.run.succeeded,
            total: data.run.total,
          })
        )
      }
      props.onUpdated()
    },
    onError: (error) => {
      handleServerError(error, t('Failed to run text test'))
    },
  })

  const isBusy =
    saveMutation.isPending || runNowMutation.isPending || isRemoteRunning
  const activeRun =
    runs.find((item) => item.id === selectedRunId) ?? runs[0] ?? null
  const onceDateValue =
    draft.run_at > 0 ? new Date(draft.run_at * 1000) : undefined

  const hasCustomReasoning = Boolean(
    draft.reasoning_effort ||
      draft.thinking_budget != null ||
      draft.temperature != null ||
      draft.top_p != null ||
      draft.endpoint_type ||
      draft.stream_mode !== 'auto'
  )

  const scheduleSummaryText = useMemo(() => {
    if (isRemoteRunning || runNowMutation.isPending) {
      return t('Running test batch...')
    }
    if (!draft.enabled) {
      if (
        draft.schedule_mode === 'once' &&
        (draft.once_completed_at ?? 0) > 0
      ) {
        return t('One-time test completed at {{time}}', {
          time: formatTimestampToDate(draft.once_completed_at ?? 0),
        })
      }
      return t('Schedule disabled — you can still run tests manually')
    }
    if (nextRunAt > 0 && !draftOverride) {
      return t('Next scheduled run: {{time}}', {
        time: formatTimestampToDate(nextRunAt),
      })
    }
    if (draft.schedule_mode === 'daily') {
      return t('Runs daily at {{time}} ({{tz}})', {
        time: draft.daily_time,
        tz: formatUtcOffsetLabel(draft.timezone_offset),
      })
    }
    if (draft.schedule_mode === 'once') {
      if (draft.run_at > 0) {
        return t('Scheduled once at {{time}}', {
          time: formatTimestampToDate(draft.run_at),
        })
      }
      return t('Select a target date and time to schedule')
    }
    return t('Runs every {{minutes}} minutes', {
      minutes: formatNumber(draft.interval_minutes, locale),
    })
  }, [
    draft.daily_time,
    draft.enabled,
    draft.interval_minutes,
    draft.once_completed_at,
    draft.run_at,
    draft.schedule_mode,
    draft.timezone_offset,
    draftOverride,
    isRemoteRunning,
    locale,
    nextRunAt,
    runNowMutation.isPending,
    t,
  ])

  const applyQuickOnceTime = (targetDate: Date) => {
    updateDraft('run_at', Math.floor(targetDate.getTime() / 1000))
  }

  return (
    <Dialog
      open={props.open}
      onOpenChange={handleOpenChange}
      title={
        <span className='flex items-center gap-2'>
          <IconBadge tone={draft.enabled ? 'success' : 'primary'} size='sm'>
            <CalendarClock />
          </IconBadge>
          <span>{t('Scheduled Model Intelligence Test')}</span>
        </span>
      }
      description={t(
        'Periodically probe model reasoning, thinking effort, and answer accuracy across channels, with results synced into Channel Health.'
      )}
      contentClassName='sm:max-w-3xl'
      contentHeight='min(78vh, 700px)'
      footer={
        <div className='flex w-full flex-wrap items-center justify-between gap-2'>
          <Button
            type='button'
            variant='outline'
            size='sm'
            className='gap-1.5'
            disabled={isBusy || matchedSummary.targets === 0}
            onClick={() => runNowMutation.mutate(draft)}
          >
            {runNowMutation.isPending ? (
              <Loader2 className='size-3.5 animate-spin' />
            ) : (
              <Play className='size-3.5' />
            )}
            {t('Run Test Now')}
          </Button>
          <div className='flex items-center gap-2'>
            <Button
              type='button'
              variant='ghost'
              size='sm'
              disabled={saveMutation.isPending}
              onClick={() => handleOpenChange(false)}
            >
              {t('Cancel')}
            </Button>
            <Button
              type='button'
              size='sm'
              disabled={saveMutation.isPending}
              onClick={() => saveMutation.mutate(draft)}
            >
              {t('Save Schedule')}
            </Button>
          </div>
        </div>
      }
    >
      <div className='space-y-4'>
        {/* Top Schedule Master Switch & Live Parameter Summary */}
        <div
          className={cn(
            'flex flex-wrap items-center justify-between gap-3 rounded-xl border p-3.5',
            draft.enabled
              ? 'border-emerald-500/25 bg-emerald-500/[0.04]'
              : 'border-border/70 bg-muted/30'
          )}
        >
          <div className='min-w-0 space-y-1'>
            <div className='flex flex-wrap items-center gap-2'>
              <Label
                htmlFor={`${idPrefix}-enabled`}
                className='text-foreground cursor-pointer text-sm font-medium'
              >
                {t('Enable Scheduled Text Test')}
              </Label>
              {draft.reasoning_effort && (
                <Badge
                  variant='outline'
                  className='h-5 gap-1 rounded-md border-violet-500/30 bg-violet-500/10 px-1.5 font-mono text-[11px] text-violet-700 dark:text-violet-300'
                >
                  <Brain className='size-3' />
                  {draft.reasoning_effort}
                </Badge>
              )}
              {draft.thinking_budget != null && (
                <Badge
                  variant='outline'
                  className='h-5 rounded-md border-violet-500/30 bg-violet-500/10 px-1.5 font-mono text-[11px] text-violet-700 dark:text-violet-300'
                >
                  {t('Budget')}: {formatNumber(draft.thinking_budget, locale)}
                </Badge>
              )}
              <Badge
                variant='outline'
                className={cn(
                  'h-5 rounded-md px-1.5 font-mono text-[11px]',
                  matchedSummary.targets > 0
                    ? 'border-emerald-500/25 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                    : 'border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-300'
                )}
              >
                {t('Matched {{targets}} targets ({{channels}} ch)', {
                  targets: formatNumber(matchedSummary.targets, locale),
                  channels: formatNumber(matchedSummary.channels, locale),
                })}
              </Badge>
            </div>
            <p className='text-muted-foreground flex items-center gap-1.5 text-xs'>
              <Clock className='size-3 shrink-0' />
              <span>{scheduleSummaryText}</span>
            </p>
          </div>
          <Switch
            id={`${idPrefix}-enabled`}
            checked={draft.enabled}
            onCheckedChange={(checked) => updateDraft('enabled', checked)}
          />
        </div>

        <Tabs
          value={activeTab}
          onValueChange={(value) => {
            if (
              value === 'prompt' ||
              value === 'reasoning' ||
              value === 'schedule' ||
              value === 'history'
            ) {
              setActiveTab(value)
            }
          }}
          className='space-y-4'
        >
          <TabsList className='grid w-full grid-cols-4'>
            <TabsTrigger value='prompt' className='gap-1.5 text-xs'>
              <Sparkles className='size-3.5 shrink-0' />
              <span className='truncate'>{t('IQ Prompt & Check')}</span>
            </TabsTrigger>
            <TabsTrigger value='reasoning' className='gap-1.5 text-xs'>
              <Brain className='size-3.5 shrink-0' />
              <span className='truncate'>{t('Thinking & Params')}</span>
              {hasCustomReasoning && (
                <span
                  className='size-1.5 shrink-0 rounded-full bg-violet-500'
                  aria-hidden='true'
                />
              )}
            </TabsTrigger>
            <TabsTrigger value='schedule' className='gap-1.5 text-xs'>
              <SlidersHorizontal className='size-3.5 shrink-0' />
              <span className='truncate'>{t('Models & Schedule')}</span>
            </TabsTrigger>
            <TabsTrigger value='history' className='gap-1.5 text-xs'>
              <History className='size-3.5 shrink-0' />
              <span className='truncate'>{t('Run History')}</span>
              {runs.length > 0 && (
                <Badge
                  variant='secondary'
                  className='h-4 rounded-full px-1.5 font-mono text-[10px]'
                >
                  {runs.length}
                </Badge>
              )}
            </TabsTrigger>
          </TabsList>

          {/* Tab 1: IQ Prompt Presets, System Prompt & Answer Verification */}
          <TabsContent value='prompt' className='mt-0 space-y-4'>
            <div className='space-y-3 rounded-xl border p-3.5'>
              <div className='flex flex-wrap items-center justify-between gap-2'>
                <div className='flex items-center gap-2'>
                  <MessageSquareText className='text-primary size-4' />
                  <Label
                    htmlFor={`${idPrefix}-prompt`}
                    className='text-sm font-medium'
                  >
                    {t('Test Text Content')}
                  </Label>
                </div>
                <span className='text-muted-foreground text-[11px]'>
                  {t('Quick IQ & Reasoning Presets')}
                </span>
              </div>

              <div className='flex flex-wrap items-center gap-1.5'>
                {IQ_PROMPT_PRESETS.map((preset) => {
                  const selected = draft.prompt.trim() === preset.prompt
                  return (
                    <Button
                      key={preset.id}
                      type='button'
                      size='sm'
                      variant={selected ? 'secondary' : 'outline'}
                      className={cn(
                        'h-7 rounded-md px-2.5 text-xs',
                        selected && 'border-primary/40 font-medium'
                      )}
                      onClick={() => applyPreset(preset)}
                    >
                      {t(preset.labelKey)}
                    </Button>
                  )
                })}
              </div>

              <Textarea
                id={`${idPrefix}-prompt`}
                value={draft.prompt}
                onChange={(event) => updateDraft('prompt', event.target.value)}
                placeholder={t(
                  'Enter custom prompt text to send to models (defaults to "hi")'
                )}
                rows={3}
                maxLength={4000}
                className='resize-none text-sm'
              />

              <div className='space-y-1.5'>
                <Label
                  htmlFor={`${idPrefix}-system-prompt`}
                  className='text-muted-foreground text-xs'
                >
                  {t('System Prompt (Optional)')}
                </Label>
                <Textarea
                  id={`${idPrefix}-system-prompt`}
                  value={draft.system_prompt}
                  onChange={(event) =>
                    updateDraft('system_prompt', event.target.value)
                  }
                  placeholder={t(
                    'Optional system instruction, e.g. require concise final answer only'
                  )}
                  rows={2}
                  maxLength={2000}
                  className='resize-none text-xs'
                />
              </div>
            </div>

            {/* Expected Answer Verification Card */}
            <div className='space-y-3 rounded-xl border p-3.5'>
              <div className='flex flex-wrap items-center justify-between gap-2'>
                <div className='flex items-center gap-2'>
                  <CheckCircle2 className='text-primary size-4' />
                  <span className='text-sm font-medium'>
                    {t('Intelligence Answer Verification')}
                  </span>
                </div>
                <span className='text-muted-foreground text-[11px]'>
                  {t('Detect downgraded or fake upstream models automatically')}
                </span>
              </div>

              <div className='grid grid-cols-1 gap-3 sm:grid-cols-2'>
                <div className='space-y-1.5'>
                  <Label
                    htmlFor={`${idPrefix}-match-mode`}
                    className='text-xs'
                  >
                    {t('Verification Mode')}
                  </Label>
                  <Select
                    value={draft.match_mode}
                    onValueChange={(value) => {
                      if (
                        value === 'none' ||
                        value === 'contains' ||
                        value === 'exact' ||
                        value === 'regex'
                      ) {
                        updateDraft('match_mode', value)
                      }
                    }}
                    items={matchModeLabels}
                  >
                    <SelectTrigger
                      id={`${idPrefix}-match-mode`}
                      className='h-8 text-xs'
                    >
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {MATCH_MODE_OPTIONS.map((opt) => (
                        <SelectItem
                          key={opt.value}
                          value={opt.value}
                          className='text-xs'
                        >
                          {t(opt.labelKey)}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>

                <div className='space-y-1.5'>
                  <Label
                    htmlFor={`${idPrefix}-expected-answer`}
                    className='text-xs'
                  >
                    {t('Expected Answer')}
                  </Label>
                  <Input
                    id={`${idPrefix}-expected-answer`}
                    value={draft.expected_answer}
                    disabled={draft.match_mode === 'none'}
                    onChange={(event) =>
                      updateDraft('expected_answer', event.target.value)
                    }
                    placeholder={t('e.g. 9.9 or 150|150km (leave empty to skip)')}
                    className='h-8 font-mono text-xs'
                  />
                </div>
              </div>

              <div className='flex items-center justify-between gap-3 rounded-lg border px-3 py-2'>
                <div className='space-y-0.5'>
                  <Label
                    htmlFor={`${idPrefix}-fail-mismatch`}
                    className='cursor-pointer text-xs font-medium'
                  >
                    {t('Treat Wrong Answer as Health Failure')}
                  </Label>
                  <p className='text-muted-foreground text-[11px]'>
                    {t(
                      'Records iq_answer_mismatch when HTTP 200 succeeds but the model answers incorrectly.'
                    )}
                  </p>
                </div>
                <Switch
                  id={`${idPrefix}-fail-mismatch`}
                  checked={draft.fail_on_mismatch}
                  disabled={draft.match_mode === 'none'}
                  onCheckedChange={(checked) =>
                    updateDraft('fail_on_mismatch', checked)
                  }
                />
              </div>
            </div>
          </TabsContent>

          {/* Tab 2: Thinking Effort, Token Budget & Sampling Parameters */}
          <TabsContent value='reasoning' className='mt-0 space-y-4'>
            {/* Thinking / Reasoning Effort Control */}
            <div className='space-y-3 rounded-xl border p-3.5'>
              <div className='flex flex-wrap items-center justify-between gap-2'>
                <div className='flex items-center gap-2'>
                  <Brain className='size-4 text-violet-600 dark:text-violet-400' />
                  <span className='text-sm font-medium'>
                    {t('Reasoning Effort & Thinking Control')}
                  </span>
                </div>
                <span className='text-muted-foreground text-[11px]'>
                  {t('Auto-adapted for OpenAI, Claude, Gemini, DeepSeek & Qwen')}
                </span>
              </div>

              <div className='space-y-1.5'>
                <Label className='text-xs'>{t('Reasoning Effort')}</Label>
                <div
                  className='bg-muted/60 grid grid-cols-4 gap-1 rounded-lg p-1 sm:grid-cols-8'
                  role='group'
                  aria-label={t('Reasoning Effort')}
                >
                  {REASONING_EFFORT_OPTIONS.map((opt) => {
                    const active = draft.reasoning_effort === opt.value
                    return (
                      <Button
                        key={opt.value || 'default'}
                        type='button'
                        size='sm'
                        variant='ghost'
                        className={cn(
                          'h-7 rounded-md px-1.5 text-xs',
                          active
                            ? 'bg-background text-foreground font-medium shadow-2xs hover:bg-background'
                            : 'text-muted-foreground hover:text-foreground'
                        )}
                        onClick={() =>
                          updateDraft('reasoning_effort', opt.value)
                        }
                      >
                        {t(opt.labelKey)}
                      </Button>
                    )
                  })}
                </div>
              </div>

              <div className='space-y-1.5'>
                <div className='flex flex-wrap items-center justify-between gap-2'>
                  <Label
                    htmlFor={`${idPrefix}-thinking-budget`}
                    className='text-xs'
                  >
                    {t('Thinking Token Budget (Optional)')}
                  </Label>
                  <div className='flex flex-wrap items-center gap-1'>
                    {THINKING_BUDGET_PRESETS.map((preset) => {
                      const active = draft.thinking_budget === preset.value
                      return (
                        <Button
                          key={String(preset.value)}
                          type='button'
                          size='sm'
                          variant={active ? 'secondary' : 'outline'}
                          className={cn(
                            'h-6 rounded-md px-2 font-mono text-[11px]',
                            active && 'border-primary/40 font-medium'
                          )}
                          onClick={() =>
                            updateDraft('thinking_budget', preset.value)
                          }
                        >
                          {t(preset.labelKey)}
                        </Button>
                      )
                    })}
                  </div>
                </div>
                <Input
                  id={`${idPrefix}-thinking-budget`}
                  type='number'
                  min={0}
                  max={65536}
                  value={draft.thinking_budget ?? ''}
                  onChange={(event) =>
                    updateDraft(
                      'thinking_budget',
                      parseNullableInt(event.target.value)
                    )
                  }
                  placeholder={t(
                    'Leave empty to follow reasoning effort (e.g. 4096 for Claude / Gemini)'
                  )}
                  className='h-8 font-mono text-xs'
                />
              </div>

              <div className='space-y-1.5'>
                <div className='flex flex-wrap items-center justify-between gap-2'>
                  <Label
                    htmlFor={`${idPrefix}-max-tokens`}
                    className='text-xs'
                  >
                    {t('Max Output Tokens')}
                  </Label>
                  <div className='flex flex-wrap items-center gap-1'>
                    {MAX_TOKEN_PRESETS.map((tokens) => {
                      const active = draft.max_tokens === tokens
                      return (
                        <Button
                          key={tokens}
                          type='button'
                          size='sm'
                          variant={active ? 'secondary' : 'outline'}
                          className={cn(
                            'h-6 rounded-md px-2 font-mono text-[11px]',
                            active && 'border-primary/40 font-medium'
                          )}
                          onClick={() => updateDraft('max_tokens', tokens)}
                        >
                          {tokens}
                        </Button>
                      )
                    })}
                  </div>
                </div>
                <Input
                  id={`${idPrefix}-max-tokens`}
                  type='number'
                  min={1}
                  max={65536}
                  value={draft.max_tokens}
                  onChange={(event) =>
                    updateDraft(
                      'max_tokens',
                      parseIntField(event.target.value, 1024)
                    )
                  }
                  className='h-8 font-mono text-xs'
                />
                <p className='text-muted-foreground text-[11px]'>
                  {t(
                    'Use 1024+ tokens when thinking is enabled so reasoning chains are not truncated.'
                  )}
                </p>
              </div>
            </div>

            {/* Sampling & Transport Parameters */}
            <div className='space-y-3 rounded-xl border p-3.5'>
              <div className='flex items-center gap-2'>
                <SlidersHorizontal className='text-primary size-4' />
                <span className='text-sm font-medium'>
                  {t('Sampling & Protocol Options')}
                </span>
              </div>

              <div className='grid grid-cols-1 gap-3 sm:grid-cols-2'>
                <div className='space-y-1.5'>
                  <div className='flex items-center justify-between'>
                    <Label
                      htmlFor={`${idPrefix}-temperature`}
                      className='text-xs'
                    >
                      {t('Temperature (Optional)')}
                    </Label>
                    <div className='flex items-center gap-1'>
                      <Button
                        type='button'
                        size='sm'
                        variant={draft.temperature === 0 ? 'secondary' : 'outline'}
                        className='h-5 rounded px-1.5 font-mono text-[10px]'
                        onClick={() => updateDraft('temperature', 0)}
                      >
                        0
                      </Button>
                      <Button
                        type='button'
                        size='sm'
                        variant={
                          draft.temperature == null ? 'secondary' : 'outline'
                        }
                        className='h-5 rounded px-1.5 text-[10px]'
                        onClick={() => updateDraft('temperature', null)}
                      >
                        {t('Default')}
                      </Button>
                    </div>
                  </div>
                  <Input
                    id={`${idPrefix}-temperature`}
                    type='number'
                    step='0.1'
                    min={0}
                    max={2}
                    value={draft.temperature ?? ''}
                    onChange={(event) =>
                      updateDraft(
                        'temperature',
                        parseNullableFloat(event.target.value)
                      )
                    }
                    placeholder={t('Leave empty for model default (0-2)')}
                    className='h-8 font-mono text-xs'
                  />
                </div>

                <div className='space-y-1.5'>
                  <Label htmlFor={`${idPrefix}-top-p`} className='text-xs'>
                    {t('Top P (Optional)')}
                  </Label>
                  <Input
                    id={`${idPrefix}-top-p`}
                    type='number'
                    step='0.05'
                    min={0}
                    max={1}
                    value={draft.top_p ?? ''}
                    onChange={(event) =>
                      updateDraft('top_p', parseNullableFloat(event.target.value))
                    }
                    placeholder={t('Leave empty for model default (0-1)')}
                    className='h-8 font-mono text-xs'
                  />
                </div>

                <div className='space-y-1.5'>
                  <Label className='text-xs'>{t('Stream Mode')}</Label>
                  <div
                    className='bg-muted/60 grid grid-cols-3 gap-0.5 rounded-lg p-0.5'
                    role='group'
                    aria-label={t('Stream Mode')}
                  >
                    {STREAM_MODE_OPTIONS.map((opt) => {
                      const active = draft.stream_mode === opt.value
                      return (
                        <Button
                          key={opt.value}
                          type='button'
                          size='sm'
                          variant='ghost'
                          className={cn(
                            'h-7 rounded-md px-2 text-xs',
                            active
                              ? 'bg-background text-foreground font-medium shadow-2xs hover:bg-background'
                              : 'text-muted-foreground hover:text-foreground'
                          )}
                          onClick={() => updateDraft('stream_mode', opt.value)}
                        >
                          {t(opt.labelKey)}
                        </Button>
                      )
                    })}
                  </div>
                </div>

                <div className='space-y-1.5'>
                  <Label htmlFor={`${idPrefix}-endpoint`} className='text-xs'>
                    {t('Endpoint Protocol')}
                  </Label>
                  <Select
                    value={draft.endpoint_type}
                    onValueChange={(value) => {
                      updateDraft('endpoint_type', value ?? '')
                    }}
                    items={endpointLabels}
                  >
                    <SelectTrigger
                      id={`${idPrefix}-endpoint`}
                      className='h-8 text-xs'
                    >
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {ENDPOINT_OPTIONS.map((opt) => (
                        <SelectItem
                          key={opt.value || 'auto'}
                          value={opt.value}
                          className='text-xs'
                        >
                          {t(opt.labelKey)}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              </div>
              <p className='text-muted-foreground text-[11px]'>
                {t(
                  'Leave Temperature / Top P empty for reasoning models that reject custom sampling parameters.'
                )}
              </p>
            </div>
          </TabsContent>

          {/* Tab 3: Models, Target Channels & Schedule Time */}
          <TabsContent value='schedule' className='mt-0 space-y-4'>
            <div className='space-y-3 rounded-xl border p-3.5'>
              <div className='flex items-center gap-2'>
                <Cpu className='text-primary size-4' />
                <span className='text-sm font-medium'>
                  {t('Models & Channels')}
                </span>
              </div>

              <div className='space-y-1.5'>
                <Label htmlFor={`${idPrefix}-models`} className='text-xs'>
                  {t('Test Models')}
                </Label>
                <MultiSelect
                  id={`${idPrefix}-models`}
                  options={modelOptions}
                  selected={draft.models}
                  onChange={(values) => updateDraft('models', values)}
                  allowCreate
                  maxVisibleChips={6}
                  placeholder={t(
                    'Leave empty to use each channel default test model'
                  )}
                />
                <p className='text-muted-foreground text-[11px]'>
                  {t(
                    'Select one or more models to test across matching enabled channels; leave empty to test each channel default model.'
                  )}
                </p>
              </div>

              <div className='space-y-1.5'>
                <Label htmlFor={`${idPrefix}-channels`} className='text-xs'>
                  {t('Target Channels (Optional)')}
                </Label>
                <MultiSelect
                  id={`${idPrefix}-channels`}
                  options={channelOptions}
                  selected={draft.channel_ids.map(String)}
                  onChange={(values) => {
                    const ids = values
                      .map((v) => Number.parseInt(v, 10))
                      .filter((n) => Number.isFinite(n) && n > 0)
                    updateDraft('channel_ids', ids)
                  }}
                  maxVisibleChips={5}
                  placeholder={t('Leave empty to test all enabled channels')}
                />
              </div>
            </div>

            <div className='space-y-3 rounded-xl border p-3.5'>
              <div className='flex flex-wrap items-center justify-between gap-2'>
                <div className='flex items-center gap-2'>
                  <Clock className='text-primary size-4' />
                  <span className='text-sm font-medium'>
                    {t('Schedule Time')}
                  </span>
                </div>
                <div
                  className='bg-muted/60 inline-flex items-center gap-0.5 rounded-lg p-0.5'
                  role='group'
                  aria-label={t('Schedule Mode')}
                >
                  {SCHEDULE_MODES.map((mode) => {
                    const active = draft.schedule_mode === mode.value
                    return (
                      <Button
                        key={mode.value}
                        type='button'
                        size='sm'
                        variant='ghost'
                        className={cn(
                          'h-7 rounded-md px-2.5 text-xs',
                          active
                            ? 'bg-background text-foreground font-medium shadow-2xs hover:bg-background'
                            : 'text-muted-foreground hover:text-foreground'
                        )}
                        onClick={() => updateDraft('schedule_mode', mode.value)}
                      >
                        {t(mode.labelKey)}
                      </Button>
                    )
                  })}
                </div>
              </div>

              {draft.schedule_mode === 'interval' && (
                <div className='space-y-2.5'>
                  <div className='flex flex-wrap items-center gap-1.5'>
                    {INTERVAL_PRESETS.map((preset) => {
                      const active = draft.interval_minutes === preset.minutes
                      return (
                        <Button
                          key={preset.minutes}
                          type='button'
                          size='sm'
                          variant={active ? 'secondary' : 'outline'}
                          className={cn(
                            'h-7 rounded-md px-2.5 font-mono text-xs',
                            active && 'border-primary/40 font-medium'
                          )}
                          onClick={() =>
                            updateDraft('interval_minutes', preset.minutes)
                          }
                        >
                          {t(preset.labelKey)}
                        </Button>
                      )
                    })}
                  </div>
                  <div className='flex items-center gap-2'>
                    <Label
                      htmlFor={`${idPrefix}-interval`}
                      className='text-muted-foreground text-xs whitespace-nowrap'
                    >
                      {t('Custom interval (minutes)')}
                    </Label>
                    <Input
                      id={`${idPrefix}-interval`}
                      type='number'
                      min={1}
                      max={10080}
                      value={draft.interval_minutes}
                      onChange={(event) =>
                        updateDraft(
                          'interval_minutes',
                          parseIntField(event.target.value, 60)
                        )
                      }
                      className='h-8 w-28 font-mono text-xs'
                    />
                  </div>
                </div>
              )}

              {draft.schedule_mode === 'daily' && (
                <div className='space-y-2.5'>
                  <div className='flex flex-wrap items-center gap-2'>
                    <Input
                      id={`${idPrefix}-daily-time`}
                      type='time'
                      value={draft.daily_time}
                      onChange={(event) => {
                        if (event.target.value) {
                          updateDraft(
                            'daily_time',
                            event.target.value.slice(0, 5)
                          )
                        }
                      }}
                      className='h-8 w-36 font-mono text-xs'
                    />
                    <Badge
                      variant='secondary'
                      className='font-mono text-[11px]'
                    >
                      {formatUtcOffsetLabel(draft.timezone_offset)}
                    </Badge>
                    <div className='flex flex-wrap items-center gap-1'>
                      {DAILY_TIME_PRESETS.map((presetTime) => {
                        const active = draft.daily_time === presetTime
                        return (
                          <Button
                            key={presetTime}
                            type='button'
                            size='sm'
                            variant={active ? 'secondary' : 'outline'}
                            className={cn(
                              'h-7 rounded-md px-2 font-mono text-xs',
                              active && 'border-primary/40 font-medium'
                            )}
                            onClick={() =>
                              updateDraft('daily_time', presetTime)
                            }
                          >
                            {presetTime}
                          </Button>
                        )
                      })}
                    </div>
                  </div>
                  <p className='text-muted-foreground text-[11px]'>
                    {t('Runs once every day at the configured local time.')}
                  </p>
                </div>
              )}

              {draft.schedule_mode === 'once' && (
                <div className='space-y-2.5'>
                  <DateTimePicker
                    value={onceDateValue}
                    onChange={(date) => {
                      updateDraft(
                        'run_at',
                        date ? Math.floor(date.getTime() / 1000) : 0
                      )
                    }}
                    placeholder={t('Select date and time')}
                  />
                  <div className='flex flex-wrap items-center gap-1.5'>
                    <Button
                      type='button'
                      size='sm'
                      variant='outline'
                      className='h-7 rounded-md px-2.5 text-xs'
                      onClick={() =>
                        applyQuickOnceTime(
                          new Date(Date.now() + 10 * 60 * 1000)
                        )
                      }
                    >
                      {t('In 10m')}
                    </Button>
                    <Button
                      type='button'
                      size='sm'
                      variant='outline'
                      className='h-7 rounded-md px-2.5 text-xs'
                      onClick={() =>
                        applyQuickOnceTime(
                          new Date(Date.now() + 60 * 60 * 1000)
                        )
                      }
                    >
                      {t('In 1h')}
                    </Button>
                    <Button
                      type='button'
                      size='sm'
                      variant='outline'
                      className='h-7 rounded-md px-2.5 text-xs'
                      onClick={() => {
                        const tomorrow = new Date()
                        tomorrow.setDate(tomorrow.getDate() + 1)
                        tomorrow.setHours(9, 0, 0, 0)
                        applyQuickOnceTime(tomorrow)
                      }}
                    >
                      {t('Tomorrow 09:00')}
                    </Button>
                  </div>
                  <p className='text-muted-foreground text-[11px]'>
                    {t(
                      'Runs once at the specified date and time, then marks itself complete automatically.'
                    )}
                  </p>
                </div>
              )}

              <div className='grid grid-cols-1 gap-3 border-t pt-3 sm:grid-cols-3 sm:items-end'>
                <div className='space-y-1'>
                  <Label
                    htmlFor={`${idPrefix}-concurrency`}
                    className='text-muted-foreground text-xs'
                  >
                    {t('Concurrency')}
                  </Label>
                  <Input
                    id={`${idPrefix}-concurrency`}
                    type='number'
                    min={1}
                    max={16}
                    value={draft.concurrency}
                    onChange={(event) =>
                      updateDraft(
                        'concurrency',
                        parseIntField(event.target.value, 4)
                      )
                    }
                    className='h-8 font-mono text-xs'
                  />
                </div>
                <div className='space-y-1'>
                  <Label
                    htmlFor={`${idPrefix}-timeout`}
                    className='text-muted-foreground text-xs'
                  >
                    {t('Timeout (seconds)')}
                  </Label>
                  <Input
                    id={`${idPrefix}-timeout`}
                    type='number'
                    min={5}
                    max={300}
                    value={draft.timeout_seconds}
                    onChange={(event) =>
                      updateDraft(
                        'timeout_seconds',
                        parseIntField(event.target.value, 60)
                      )
                    }
                    className='h-8 font-mono text-xs'
                  />
                </div>
                <div className='flex h-8 items-center justify-between gap-2 rounded-lg border px-2.5'>
                  <Label
                    htmlFor={`${idPrefix}-record-health`}
                    className='text-muted-foreground cursor-pointer text-xs whitespace-nowrap'
                  >
                    {t('Record Results to Channel Health')}
                  </Label>
                  <Switch
                    id={`${idPrefix}-record-health`}
                    checked={draft.record_to_health}
                    onCheckedChange={(checked) =>
                      updateDraft('record_to_health', checked)
                    }
                  />
                </div>
              </div>
            </div>
          </TabsContent>

          {/* Tab 4: Run History with Thinking Trace, Token Breakdown & IQ Verdict */}
          <TabsContent value='history' className='mt-0 space-y-3'>
            {runs.length === 0 ? (
              <div className='rounded-xl border py-8'>
                <EmptyState
                  icon={History}
                  title={t('No Text Test Runs Yet')}
                  description={t(
                    'Save a schedule or click "Run Test Now" to test selected models and inspect response previews here.'
                  )}
                />
              </div>
            ) : (
              <div className='space-y-3'>
                <div className='flex flex-wrap gap-1.5'>
                  {runs.slice(0, 8).map((run) => {
                    const selected = activeRun?.id === run.id
                    const allOk = run.failed === 0 && run.total > 0
                    return (
                      <button
                        key={run.id}
                        type='button'
                        onClick={() => setSelectedRunId(run.id)}
                        className={cn(
                          'flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs transition-colors',
                          selected
                            ? 'border-primary/50 bg-primary/10 text-foreground font-medium'
                            : 'border-border/70 bg-muted/30 text-muted-foreground hover:text-foreground'
                        )}
                      >
                        <span
                          className={cn(
                            'size-1.5 rounded-full',
                            allOk ? 'bg-emerald-500' : 'bg-rose-500'
                          )}
                        />
                        <span>
                          {run.trigger === 'scheduled'
                            ? t('Scheduled')
                            : t('Manual')}
                        </span>
                        <span className='font-mono tabular-nums'>
                          {run.succeeded}/{run.total}
                        </span>
                        <span className='text-muted-foreground text-[11px]'>
                          {formatRelativeTime(run.finished_at, locale)}
                        </span>
                      </button>
                    )
                  })}
                </div>

                {activeRun && (
                  <div className='space-y-3 rounded-xl border p-3.5'>
                    <div className='flex flex-wrap items-center justify-between gap-2 border-b pb-2.5'>
                      <div className='min-w-0 space-y-1'>
                        <div className='flex flex-wrap items-center gap-2'>
                          <Badge variant='secondary' className='text-[11px]'>
                            {activeRun.trigger === 'scheduled'
                              ? t('Scheduled Run')
                              : t('Manual Run')}
                          </Badge>
                          {activeRun.reasoning_effort && (
                            <Badge
                              variant='outline'
                              className='gap-1 border-violet-500/30 bg-violet-500/10 font-mono text-[11px] text-violet-700 dark:text-violet-300'
                            >
                              <Brain className='size-3' />
                              {activeRun.reasoning_effort}
                            </Badge>
                          )}
                          <span className='text-muted-foreground text-xs'>
                            {formatTimestampToDate(activeRun.started_at)}
                          </span>
                          <span className='text-muted-foreground font-mono text-xs'>
                            {formatHealthLatency(activeRun.duration_ms, locale)}
                          </span>
                        </div>
                        <p className='text-muted-foreground truncate text-xs'>
                          {t('Prompt')}: &ldquo;{activeRun.prompt}&rdquo;
                          {activeRun.expected_answer &&
                            activeRun.match_mode !== 'none' && (
                              <span className='ml-2 font-mono text-emerald-700 dark:text-emerald-300'>
                                · {t('Expected')}: {activeRun.expected_answer}
                              </span>
                            )}
                        </p>
                      </div>
                      <div className='flex items-center gap-2.5 font-mono text-xs'>
                        <span className='text-emerald-600 dark:text-emerald-400'>
                          {t('OK')}: {activeRun.succeeded}
                        </span>
                        {(activeRun.mismatched ?? 0) > 0 && (
                          <span className='text-amber-600 dark:text-amber-400'>
                            {t('Wrong Answer')}: {activeRun.mismatched}
                          </span>
                        )}
                        <span className='text-rose-600 dark:text-rose-400'>
                          {t('Failed')}: {activeRun.failed}
                        </span>
                      </div>
                    </div>

                    {activeRun.items.length === 0 ? (
                      <p className='text-muted-foreground py-4 text-center text-xs'>
                        {t('No enabled channels matched the selected models')}
                      </p>
                    ) : (
                      <div className='max-h-72 divide-y overflow-y-auto rounded-lg border'>
                        {activeRun.items.map((item) => {
                          const isMismatch = item.answer_matched === false
                          const hasTokens =
                            (item.prompt_tokens ?? 0) > 0 ||
                            (item.completion_tokens ?? 0) > 0 ||
                            (item.reasoning_tokens ?? 0) > 0
                          return (
                            <div
                              key={`${item.channel_id}:${item.model_name}`}
                              className='space-y-1.5 px-3 py-2.5 text-xs'
                            >
                              <div className='flex flex-wrap items-center justify-between gap-2'>
                                <div className='flex min-w-0 flex-wrap items-center gap-1.5'>
                                  {renderItemStatusIcon(
                                    item.success,
                                    isMismatch
                                  )}
                                  <span className='text-foreground truncate font-medium'>
                                    {item.channel_name}
                                  </span>
                                  <span className='text-muted-foreground font-mono text-[11px]'>
                                    #{item.channel_id}
                                  </span>
                                  <Badge
                                    variant='outline'
                                    className='h-5 max-w-[200px] truncate rounded-md px-1.5 font-mono text-[11px]'
                                  >
                                    {item.model_name}
                                  </Badge>
                                  {item.answer_matched === true && (
                                    <Badge
                                      variant='outline'
                                      className='h-5 rounded-md border-emerald-500/30 bg-emerald-500/10 px-1.5 text-[10px] text-emerald-700 dark:text-emerald-300'
                                    >
                                      {t('Answer Matched')}
                                    </Badge>
                                  )}
                                  {isMismatch && (
                                    <Badge
                                      variant='outline'
                                      className='h-5 rounded-md border-amber-500/30 bg-amber-500/10 px-1.5 text-[10px] text-amber-700 dark:text-amber-300'
                                    >
                                      {t('Answer Mismatch')}
                                    </Badge>
                                  )}
                                </div>
                                <div className='text-muted-foreground flex items-center gap-2 font-mono text-[11px] tabular-nums'>
                                  {hasTokens && (
                                    <span>
                                      {t('Tokens')}:{' '}
                                      {formatNumber(
                                        item.prompt_tokens ?? 0,
                                        locale
                                      )}
                                      /
                                      {formatNumber(
                                        item.completion_tokens ?? 0,
                                        locale
                                      )}
                                      {(item.reasoning_tokens ?? 0) > 0 && (
                                        <span className='ml-1 text-violet-600 dark:text-violet-400'>
                                          ({t('Think')}{' '}
                                          {formatNumber(
                                            item.reasoning_tokens ?? 0,
                                            locale
                                          )}
                                          )
                                        </span>
                                      )}
                                    </span>
                                  )}
                                  <span>
                                    {formatHealthLatency(
                                      item.latency_ms,
                                      locale
                                    )}
                                  </span>
                                </div>
                              </div>

                              {item.reasoning_preview && (
                                <div className='ml-5 rounded-md border border-violet-500/20 bg-violet-500/[0.04] px-2.5 py-1.5 text-[11px] text-violet-800 dark:text-violet-200'>
                                  <span className='mr-1 font-medium'>
                                    {t('Thinking')}:
                                  </span>
                                  <span className='break-words'>
                                    {item.reasoning_preview}
                                  </span>
                                </div>
                              )}

                              {item.reply_preview && (
                                <p className='text-foreground/90 pl-5 text-[11px] break-words'>
                                  <span className='text-muted-foreground mr-1'>
                                    {t('Reply')}:
                                  </span>
                                  {item.reply_preview}
                                </p>
                              )}

                              {!item.success && !isMismatch && (
                                <p className='pl-5 text-[11px] break-words text-rose-600 dark:text-rose-400'>
                                  {item.status_code
                                    ? `[${item.status_code}] `
                                    : ''}
                                  {item.error_message ||
                                    item.error_code ||
                                    t('Test failed')}
                                </p>
                              )}
                            </div>
                          )
                        })}
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}
          </TabsContent>
        </Tabs>
      </div>
    </Dialog>
  )
}
