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
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  Brain,
  CalendarClock,
  Clock,
  Cpu,
  FlaskConical,
  Loader2,
  Play,
  RefreshCw,
  Save,
  ShieldAlert,
  SlidersHorizontal,
  Trophy,
} from 'lucide-react'
import { useId, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { DateTimePicker } from '@/components/datetime-picker'
import { ErrorState } from '@/components/error-state'
import { SectionPageLayout } from '@/components/layout'
import { LoadingState } from '@/components/loading-state'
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
import { getServerErrorMessage } from '@/lib/server-error-message'
import { cn } from '@/lib/utils'

import {
  getChannelHealthTextTestConfig,
  runChannelHealthTextTestNow,
  updateChannelHealthTextTestConfig,
} from './api'
import { ModelIqResultsPanel } from './components/model-iq-results-panel'
import { ModelIqSuiteEditor } from './components/model-iq-suite-editor'
import {
  countMatchedTextTestTargets,
  formatHealthLatency,
  getTextTestChannelGroups,
} from './lib/channel-health'
import {
  buildCasesFromTemplate,
  getEffectiveIqCases,
  getEnabledIqCaseCount,
  IQ_SUITE_TEMPLATES,
} from './lib/model-iq-presets'
import type {
  ChannelHealthTextTestCase,
  ChannelHealthTextTestConfig,
  ChannelHealthTextTestReasoningEffort,
  ChannelHealthTextTestRun,
  ChannelHealthTextTestScheduleMode,
  ChannelHealthTextTestStreamMode,
  ChannelHealthTextTestSuite,
} from './types'

type StudioTabId = 'results' | 'suite' | 'reasoning' | 'schedule'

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
  { value: 32768, labelKey: '32K' },
]

const MAX_TOKEN_PRESETS = [512, 1024, 2048, 4096, 8192] as const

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

function getDefaultStudioConfig(): ChannelHealthTextTestConfig {
  const defaultCases = buildCasesFromTemplate('comprehensive_6')
  return {
    enabled: false,
    prompt: defaultCases[0]?.prompt ?? 'hi',
    system_prompt: defaultCases[0]?.system_prompt ?? '',
    max_tokens: 2048,
    reasoning_effort: 'high',
    thinking_budget: null,
    temperature: null,
    top_p: null,
    stream_mode: 'auto',
    endpoint_type: '',
    expected_answer: defaultCases[0]?.expected_answer ?? '',
    match_mode: defaultCases[0]?.match_mode ?? 'exact',
    fail_on_mismatch: true,
    active_suite_id: 'comprehensive_6',
    suites: [],
    cases: defaultCases,
    models: [],
    groups: [],
    channel_ids: [],
    schedule_mode: 'interval',
    interval_minutes: 60,
    daily_time: '09:00',
    run_at: 0,
    timezone_offset: -new Date().getTimezoneOffset(),
    concurrency: 4,
    timeout_seconds: 90,
    record_to_health: true,
  }
}

function parseIntField(raw: string, fallback: number): number {
  const parsed = Number.parseInt(raw, 10)
  return Number.isFinite(parsed) ? parsed : fallback
}

function parseNullableInt(raw: string): number | null {
  const trimmed = raw.trim()
  if (!trimmed) return null
  const parsed = Number.parseInt(trimmed, 10)
  return Number.isFinite(parsed) ? parsed : null
}

function parseNullableFloat(raw: string): number | null {
  const trimmed = raw.trim()
  if (!trimmed) return null
  const parsed = Number.parseFloat(trimmed)
  return Number.isFinite(parsed) ? parsed : null
}

function formatUtcOffsetLabel(offsetMinutes: number): string {
  const sign = offsetMinutes >= 0 ? '+' : '-'
  const abs = Math.abs(offsetMinutes)
  const hours = Math.floor(abs / 60)
  const mins = abs % 60
  return mins === 0
    ? `UTC${sign}${hours}`
    : `UTC${sign}${hours}:${String(mins).padStart(2, '0')}`
}

export function ModelIqPage() {
  const { t, i18n } = useTranslation()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language) ?? 'en'
  const idPrefix = useId()
  const queryClient = useQueryClient()

  const [manualTab, setManualTab] = useState<StudioTabId | null>(null)
  const [draftOverride, setDraftOverride] =
    useState<ChannelHealthTextTestConfig | null>(null)
  const [localRuns, setLocalRuns] = useState<ChannelHealthTextTestRun[] | null>(
    null
  )
  const [selectedRunId, setSelectedRunId] = useState<string | null>(null)

  const configQuery = useQuery({
    queryKey: ['channel-health', 'text-test'],
    queryFn: ({ signal }) => getChannelHealthTextTestConfig(signal),
    refetchInterval: (query) => (query.state.data?.running ? 4_000 : 30_000),
    refetchIntervalInBackground: false,
    retry: false,
    meta: { errorToast: false },
  })

  const payload = configQuery.data
  const baseConfig = useMemo<ChannelHealthTextTestConfig>(() => {
    const def = getDefaultStudioConfig()
    if (!payload?.config) return def
    const remote = payload.config
    const suites = remote.suites ?? []
    const activeSuiteId =
      remote.active_suite_id && remote.active_suite_id.trim().length > 0
        ? remote.active_suite_id
        : 'comprehensive_6'
    const matchedCustomSuite = suites.find(
      (suite) => suite.id === activeSuiteId
    )
    let effectiveCases: ChannelHealthTextTestCase[]
    if (matchedCustomSuite) {
      effectiveCases = matchedCustomSuite.cases
    } else if (remote.cases && remote.cases.length > 0) {
      effectiveCases = remote.cases
    } else {
      effectiveCases = getEffectiveIqCases(remote)
    }
    return {
      ...def,
      ...remote,
      active_suite_id: activeSuiteId,
      suites,
      cases: effectiveCases,
      models: remote.models ?? [],
      groups: remote.groups ?? [],
      channel_ids: remote.channel_ids ?? [],
    }
  }, [payload?.config])

  const draft = draftOverride ?? baseConfig
  const activeCases = draft.cases ?? getEffectiveIqCases(draft)
  const customSuites = draft.suites ?? []
  const activeSuiteId = draft.active_suite_id ?? 'comprehensive_6'
  const runs = localRuns ?? payload?.runs ?? []
  const latestRun = runs[0] ?? null
  const activeTab: StudioTabId =
    manualTab ?? (runs.length > 0 ? 'results' : 'suite')

  const channels = useMemo(() => payload?.channels ?? [], [payload?.channels])
  const availableModels = useMemo(
    () => payload?.available_models ?? [],
    [payload?.available_models]
  )
  const availableGroups = useMemo(
    () => payload?.available_groups ?? [],
    [payload?.available_groups]
  )
  const isRemoteRunning = Boolean(payload?.running)
  const nextRunAt = payload?.next_run_at ?? 0

  const channelGroupsById = useMemo(() => {
    const map = new Map<number, string[]>()
    for (const ch of channels) {
      map.set(ch.id, getTextTestChannelGroups(ch))
    }
    return map
  }, [channels])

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

  const updateBankState = (next: {
    activeSuiteId: string
    suites: ChannelHealthTextTestSuite[]
    cases: ChannelHealthTextTestCase[]
  }) => {
    const firstActive =
      next.cases.find((c) => c.enabled && c.prompt.trim()) ?? next.cases[0]
    setDraftOverride((prev) => ({
      ...(prev ?? baseConfig),
      timezone_offset: -new Date().getTimezoneOffset(),
      active_suite_id: next.activeSuiteId,
      suites: next.suites,
      cases: next.cases,
      prompt: firstActive?.prompt || (prev ?? baseConfig).prompt || 'hi',
      expected_answer: firstActive?.expected_answer ?? '',
      match_mode: firstActive?.match_mode ?? 'contains',
    }))
  }

  const selectBuiltinBank = (templateId: string) => {
    const tpl =
      IQ_SUITE_TEMPLATES.find((item) => item.id === templateId) ??
      IQ_SUITE_TEMPLATES[0]
    const nextCases = buildCasesFromTemplate(templateId)
    setDraftOverride((prev) => ({
      ...(prev ?? baseConfig),
      timezone_offset: -new Date().getTimezoneOffset(),
      active_suite_id: tpl.id,
      cases: nextCases,
      prompt: nextCases[0]?.prompt ?? 'hi',
      system_prompt: nextCases[0]?.system_prompt ?? '',
      expected_answer: nextCases[0]?.expected_answer ?? '',
      match_mode: nextCases[0]?.match_mode ?? 'exact',
      reasoning_effort: tpl.recommendedEffort,
      max_tokens: tpl.recommendedMaxTokens,
    }))
    toast.success(t('Loaded IQ suite: {{name}}', { name: t(tpl.labelKey) }))
  }

  const selectCustomBank = (suiteId: string) => {
    const found = customSuites.find((suite) => suite.id === suiteId)
    if (!found) return
    const firstActive =
      found.cases.find((c) => c.enabled && c.prompt.trim()) ?? found.cases[0]
    setDraftOverride((prev) => ({
      ...(prev ?? baseConfig),
      timezone_offset: -new Date().getTimezoneOffset(),
      active_suite_id: found.id,
      cases: found.cases,
      prompt: firstActive?.prompt || (prev ?? baseConfig).prompt || 'hi',
      expected_answer: firstActive?.expected_answer ?? '',
      match_mode: firstActive?.match_mode ?? 'contains',
    }))
    toast.success(
      t('Switched to question bank: {{name}}', { name: found.name })
    )
  }

  const modelOptions = useMemo<Option[]>(() => {
    const groupFilter = new Set(draft.groups)
    const legacyChannelFilter = new Set(draft.channel_ids)
    const supportGroupsByModel = new Map<string, Set<string>>()
    for (const ch of channels) {
      if (ch.status !== 1) continue
      const chGroups = getTextTestChannelGroups(ch)
      if (groupFilter.size > 0 && !chGroups.some((g) => groupFilter.has(g))) {
        continue
      }
      if (legacyChannelFilter.size > 0 && !legacyChannelFilter.has(ch.id)) {
        continue
      }
      const matchedGroups =
        groupFilter.size > 0
          ? chGroups.filter((g) => groupFilter.has(g))
          : chGroups
      for (const m of ch.models) {
        let groupSet = supportGroupsByModel.get(m)
        if (!groupSet) {
          groupSet = new Set<string>()
          supportGroupsByModel.set(m, groupSet)
        }
        for (const g of matchedGroups) {
          groupSet.add(g)
        }
      }
    }

    const allModels = new Set<string>([
      ...availableModels,
      ...supportGroupsByModel.keys(),
      ...draft.models,
    ])
    return [...allModels]
      .sort((a, b) => a.localeCompare(b))
      .map((modelName) => {
        const iconKey = resolveModelIconKey(modelName)
        const count = supportGroupsByModel.get(modelName)?.size ?? 0
        return {
          value: modelName,
          label: modelName,
          icon: iconKey ? getLobeIcon(`${iconKey}.Color`, 14) : undefined,
          hint:
            count > 0
              ? t('{{count}} groups', { count: formatNumber(count, locale) })
              : undefined,
        }
      })
  }, [
    availableModels,
    channels,
    draft.channel_ids,
    draft.groups,
    draft.models,
    locale,
    t,
  ])

  const groupOptions = useMemo<Option[]>(() => {
    const modelsByGroup = new Map<string, Set<string>>()
    for (const g of availableGroups) {
      const trimmed = g.trim()
      if (trimmed && !modelsByGroup.has(trimmed)) {
        modelsByGroup.set(trimmed, new Set<string>())
      }
    }
    for (const ch of channels) {
      if (ch.status !== 1) continue
      for (const g of getTextTestChannelGroups(ch)) {
        let modelSet = modelsByGroup.get(g)
        if (!modelSet) {
          modelSet = new Set<string>()
          modelsByGroup.set(g, modelSet)
        }
        for (const m of ch.models) {
          modelSet.add(m)
        }
      }
    }
    for (const g of draft.groups) {
      const trimmed = g.trim()
      if (trimmed && !modelsByGroup.has(trimmed)) {
        modelsByGroup.set(trimmed, new Set<string>())
      }
    }
    return [...modelsByGroup.entries()]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([groupName, modelSet]) => ({
        value: groupName,
        label: groupName,
        hint: t('{{count}} models', {
          count: formatNumber(modelSet.size, locale),
        }),
      }))
  }, [availableGroups, channels, draft.groups, locale, t])

  const matchedSummary = useMemo(
    () =>
      countMatchedTextTestTargets(
        channels,
        draft.groups,
        draft.models,
        draft.channel_ids
      ),
    [channels, draft.channel_ids, draft.groups, draft.models]
  )
  const activeCaseCount = useMemo(() => getEnabledIqCaseCount(draft), [draft])
  const totalScheduledJobs = matchedSummary.targets * activeCaseCount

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
        cases: cfg.cases ?? getEffectiveIqCases(cfg),
        timezone_offset: -new Date().getTimezoneOffset(),
      }),
    onSuccess: (data) => {
      setDraftOverride(null)
      setLocalRuns(data.runs)
      toast.success(t('IQ evaluation suite & schedule saved'))
      void queryClient.invalidateQueries({
        queryKey: ['channel-health', 'text-test'],
      })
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
          cases: cfg.cases ?? getEffectiveIqCases(cfg),
          timezone_offset: -new Date().getTimezoneOffset(),
        },
      }),
    onSuccess: (data) => {
      setLocalRuns(data.runs)
      setSelectedRunId(data.run.id)
      setManualTab('results')
      if (data.run.total === 0) {
        toast.info(t('No enabled groups matched the selected models'))
      } else {
        toast.success(
          t('IQ evaluation finished: {{succeeded}}/{{total}} passed', {
            succeeded: data.run.succeeded,
            total: data.run.total,
          })
        )
      }
      void queryClient.invalidateQueries({
        queryKey: ['channel-health', 'text-test'],
      })
      void queryClient.invalidateQueries({
        queryKey: ['channel-health', 'overview'],
      })
    },
    onError: (error) => {
      handleServerError(error, t('Failed to run text test'))
    },
  })

  const isBusy =
    saveMutation.isPending || runNowMutation.isPending || isRemoteRunning
  const onceDateValue =
    draft.run_at > 0 ? new Date(draft.run_at * 1000) : undefined

  const scheduleSummaryText = useMemo(() => {
    if (isRemoteRunning || runNowMutation.isPending) {
      return t('Running IQ evaluation batch...')
    }
    if (!draft.enabled) {
      return t('Manual mode — enable schedule for automated patrols')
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
    if (draft.schedule_mode === 'once' && draft.run_at > 0) {
      return t('Scheduled once at {{time}}', {
        time: formatTimestampToDate(draft.run_at),
      })
    }
    return t('Runs every {{minutes}} minutes', {
      minutes: formatNumber(draft.interval_minutes, locale),
    })
  }, [
    draft.daily_time,
    draft.enabled,
    draft.interval_minutes,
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

  const latestAvgReasoningTokens = useMemo(() => {
    if (!latestRun || latestRun.items.length === 0) return 0
    const withThink = latestRun.items.filter(
      (i) => (i.reasoning_tokens ?? 0) > 0
    )
    if (withThink.length === 0) return 0
    const sum = withThink.reduce(
      (acc, item) => acc + (item.reasoning_tokens ?? 0),
      0
    )
    return Math.round(sum / withThink.length)
  }, [latestRun])

  const latestAvgLatencyMs = useMemo(() => {
    if (!latestRun || latestRun.items.length === 0) return 0
    const sum = latestRun.items.reduce((acc, item) => acc + item.latency_ms, 0)
    return Math.round(sum / latestRun.items.length)
  }, [latestRun])

  const latestScore = useMemo(() => {
    if (!latestRun) return null
    if (latestRun.score != null) return latestRun.score
    if (latestRun.total <= 0) return 0
    return Math.round((latestRun.succeeded / latestRun.total) * 1000) / 10
  }, [latestRun])

  const currentReasoningEffortLabel = useMemo(() => {
    const matched = REASONING_EFFORT_OPTIONS.find(
      (opt) => opt.value === draft.reasoning_effort
    )
    return t(matched?.labelKey ?? 'Default')
  }, [draft.reasoning_effort, t])

  let scoreColorClass = 'text-muted-foreground'
  if (latestScore != null) {
    if (latestScore >= 85) {
      scoreColorClass = 'text-emerald-600 dark:text-emerald-400'
    } else if (latestScore >= 60) {
      scoreColorClass = 'text-amber-600 dark:text-amber-400'
    } else {
      scoreColorClass = 'text-rose-600 dark:text-rose-400'
    }
  }

  return (
    <SectionPageLayout>
      <SectionPageLayout.Title>
        <span className='flex min-w-0 items-center gap-2.5'>
          <IconBadge tone='primary' size='sm'>
            <Brain />
          </IconBadge>
          <span className='truncate'>{t('Model IQ Test')}</span>
        </span>
      </SectionPageLayout.Title>

      <SectionPageLayout.Actions>
        <div className='flex flex-wrap items-center gap-2'>
          <Badge
            variant='outline'
            className={cn(
              'h-8 gap-1.5 rounded-lg px-2.5 text-xs font-normal',
              draft.enabled
                ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                : 'border-border/70 bg-muted/40 text-muted-foreground'
            )}
          >
            <Clock className='size-3.5 shrink-0' />
            <span className='max-w-[260px] truncate'>
              {scheduleSummaryText}
            </span>
          </Badge>

          <Button
            type='button'
            variant='outline'
            size='sm'
            className='h-8 gap-1.5 text-xs'
            disabled={saveMutation.isPending || configQuery.isLoading}
            onClick={() => saveMutation.mutate(draft)}
          >
            <Save className='size-3.5' />
            {t('Save Suite & Schedule')}
          </Button>

          <Button
            type='button'
            size='sm'
            className='h-8 gap-1.5 text-xs'
            disabled={isBusy || totalScheduledJobs === 0}
            onClick={() => runNowMutation.mutate(draft)}
          >
            {runNowMutation.isPending || isRemoteRunning ? (
              <Loader2 className='size-3.5 animate-spin' />
            ) : (
              <Play className='size-3.5' />
            )}
            {t('Run Evaluation Now')}
          </Button>

          <Button
            type='button'
            variant='outline'
            size='icon-sm'
            className='size-8'
            title={t('Refresh')}
            aria-label={t('Refresh')}
            disabled={configQuery.isFetching}
            onClick={() => void configQuery.refetch()}
          >
            <RefreshCw
              className={cn(
                'size-3.5',
                configQuery.isFetching && 'animate-spin'
              )}
            />
          </Button>
        </div>
      </SectionPageLayout.Actions>

      <SectionPageLayout.Content>
        {configQuery.isLoading && (
          <LoadingState message={t('Loading Model IQ Benchmark Studio...')} />
        )}

        {configQuery.isError && (
          <ErrorState
            title={t('Failed to load Model IQ configuration')}
            description={getServerErrorMessage(configQuery.error)}
            onRetry={() => void configQuery.refetch()}
          />
        )}

        {!configQuery.isLoading && !configQuery.isError && (
          <div className='space-y-4'>
            {/* 4 Executive KPI Cards */}
            <div className='grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4'>
              <div className='bg-card rounded-2xl border p-4 shadow-xs'>
                <div className='text-muted-foreground flex items-center justify-between text-xs'>
                  <span>{t('Latest Avg IQ Score')}</span>
                  <Trophy className='size-4 text-amber-500' />
                </div>
                <div className='mt-2 flex items-baseline gap-2 tabular-nums'>
                  <span
                    className={cn(
                      'font-mono text-2xl font-bold',
                      scoreColorClass
                    )}
                  >
                    {latestScore != null
                      ? formatNumber(latestScore, locale)
                      : '--'}
                  </span>
                  <span className='text-muted-foreground text-xs'>/ 100</span>
                </div>
                <p className='text-muted-foreground mt-1 text-[11px] tabular-nums'>
                  {latestRun
                    ? t('{{passed}}/{{total}} passed in latest run', {
                        passed: formatNumber(latestRun.succeeded, locale),
                        total: formatNumber(latestRun.total, locale),
                      })
                    : t('No completed evaluation run yet')}
                </p>
              </div>

              <div className='bg-card rounded-2xl border p-4 shadow-xs'>
                <div className='text-muted-foreground flex items-center justify-between text-xs'>
                  <span>{t('Evaluation Matrix')}</span>
                  <FlaskConical className='text-primary size-4' />
                </div>
                <div className='text-foreground mt-2 flex items-baseline gap-2 font-mono text-2xl font-bold tabular-nums'>
                  {formatNumber(totalScheduledJobs, locale)}
                  <span className='text-muted-foreground font-sans text-xs font-normal'>
                    {t('requests / run')}
                  </span>
                </div>
                <p className='text-muted-foreground mt-1 text-[11px] tabular-nums'>
                  {t('{{groups}} groups · {{targets}} targets × {{cases}} Q', {
                    groups: formatNumber(matchedSummary.groups, locale),
                    targets: formatNumber(matchedSummary.targets, locale),
                    cases: formatNumber(activeCaseCount, locale),
                  })}
                </p>
              </div>

              <div className='bg-card rounded-2xl border p-4 shadow-xs'>
                <div className='text-muted-foreground flex items-center justify-between text-xs'>
                  <span>{t('Downgrade & Wrong Alerts')}</span>
                  <ShieldAlert className='size-4 text-rose-500' />
                </div>
                <div className='mt-2 flex items-baseline gap-2 font-mono text-2xl font-bold tabular-nums'>
                  <span
                    className={cn(
                      (latestRun?.suspected_degrades ?? 0) > 0
                        ? 'text-rose-600 dark:text-rose-400'
                        : 'text-emerald-600 dark:text-emerald-400'
                    )}
                  >
                    {latestRun
                      ? formatNumber(latestRun.suspected_degrades ?? 0, locale)
                      : '--'}
                  </span>
                  <span className='text-muted-foreground font-sans text-xs font-normal'>
                    {t('suspected')}
                  </span>
                </div>
                <p className='text-muted-foreground mt-1 text-[11px] tabular-nums'>
                  {latestRun
                    ? t('{{wrong}} wrong answers · {{failed}} total failed', {
                        wrong: formatNumber(latestRun.mismatched ?? 0, locale),
                        failed: formatNumber(latestRun.failed, locale),
                      })
                    : t(
                        'Auto-flags models scoring <60 or trailing peers ≥25 pts'
                      )}
                </p>
              </div>

              <div className='bg-card rounded-2xl border p-4 shadow-xs'>
                <div className='text-muted-foreground flex items-center justify-between text-xs'>
                  <span>{t('Avg Thinking & Latency')}</span>
                  <Brain className='size-4 text-violet-500' />
                </div>
                <div className='mt-2 flex items-baseline gap-2 font-mono text-2xl font-bold text-violet-700 tabular-nums dark:text-violet-300'>
                  {latestAvgReasoningTokens > 0
                    ? formatNumber(latestAvgReasoningTokens, locale)
                    : '--'}
                  <span className='text-muted-foreground font-sans text-xs font-normal'>
                    {t('think tok')}
                  </span>
                </div>
                <p className='text-muted-foreground mt-1 text-[11px] tabular-nums'>
                  {latestAvgLatencyMs > 0
                    ? `${t('Avg Latency')}: ${formatHealthLatency(latestAvgLatencyMs, locale)}`
                    : `${t('Reasoning Effort')}: ${currentReasoningEffortLabel}`}
                </p>
              </div>
            </div>

            {/* 4 Spacious Studio Workspace Tabs */}
            <Tabs
              value={activeTab}
              onValueChange={(value) => {
                if (
                  value === 'results' ||
                  value === 'suite' ||
                  value === 'reasoning' ||
                  value === 'schedule'
                ) {
                  setManualTab(value)
                }
              }}
              className='space-y-4'
            >
              <TabsList className='grid w-full grid-cols-2 sm:inline-grid sm:w-auto sm:grid-cols-4'>
                <TabsTrigger value='results' className='gap-1.5 text-xs'>
                  <Trophy className='size-3.5 shrink-0' />
                  <span>{t('Leaderboard & Results')}</span>
                  {runs.length > 0 && (
                    <Badge
                      variant='secondary'
                      className='h-4 rounded-full px-1.5 font-mono text-[10px]'
                    >
                      {runs.length}
                    </Badge>
                  )}
                </TabsTrigger>
                <TabsTrigger value='suite' className='gap-1.5 text-xs'>
                  <FlaskConical className='size-3.5 shrink-0' />
                  <span>{t('IQ Suite & Custom Cases')}</span>
                  <Badge
                    variant='secondary'
                    className='h-4 rounded-full px-1.5 font-mono text-[10px]'
                  >
                    {activeCaseCount}
                  </Badge>
                </TabsTrigger>
                <TabsTrigger value='reasoning' className='gap-1.5 text-xs'>
                  <Brain className='size-3.5 shrink-0' />
                  <span>{t('Thinking & Protocol')}</span>
                </TabsTrigger>
                <TabsTrigger value='schedule' className='gap-1.5 text-xs'>
                  <CalendarClock className='size-3.5 shrink-0' />
                  <span>{t('Groups & Schedule')}</span>
                </TabsTrigger>
              </TabsList>

              <TabsContent value='results' className='mt-0'>
                <ModelIqResultsPanel
                  runs={runs}
                  selectedRunId={selectedRunId}
                  onSelectRunId={setSelectedRunId}
                  channelGroupsById={channelGroupsById}
                  locale={locale}
                  onJumpToSuite={() => setManualTab('suite')}
                />
              </TabsContent>

              <TabsContent value='suite' className='mt-0'>
                <ModelIqSuiteEditor
                  activeSuiteId={activeSuiteId}
                  suites={customSuites}
                  cases={activeCases}
                  failOnMismatch={draft.fail_on_mismatch}
                  locale={locale}
                  onSelectBuiltinBank={selectBuiltinBank}
                  onSelectCustomBank={selectCustomBank}
                  onChangeBankState={updateBankState}
                  onChangeFailOnMismatch={(checked) =>
                    updateDraft('fail_on_mismatch', checked)
                  }
                />
              </TabsContent>

              {/* Tab 3: Thinking Intensity, Budget & Protocol Controls */}
              <TabsContent value='reasoning' className='mt-0 space-y-4'>
                <div className='grid grid-cols-1 gap-4 lg:grid-cols-2'>
                  <div className='bg-card space-y-4 rounded-2xl border p-4 shadow-xs'>
                    <div className='flex items-center gap-2'>
                      <Brain className='size-4 text-violet-600 dark:text-violet-400' />
                      <h3 className='text-sm font-semibold'>
                        {t('Reasoning Effort & Thinking Control')}
                      </h3>
                    </div>

                    <div className='space-y-1.5'>
                      <Label className='text-xs'>{t('Reasoning Effort')}</Label>
                      <div
                        className='bg-muted/60 grid grid-cols-4 gap-1 rounded-lg p-1'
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
                            const active =
                              draft.thinking_budget === preset.value
                            return (
                              <Button
                                key={String(preset.value)}
                                type='button'
                                size='sm'
                                variant={active ? 'secondary' : 'outline'}
                                className='h-6 rounded-md px-2 font-mono text-[11px]'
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
                          {MAX_TOKEN_PRESETS.map((tokens) => (
                            <Button
                              key={tokens}
                              type='button'
                              size='sm'
                              variant={
                                draft.max_tokens === tokens
                                  ? 'secondary'
                                  : 'outline'
                              }
                              className='h-6 rounded-md px-2 font-mono text-[11px]'
                              onClick={() => updateDraft('max_tokens', tokens)}
                            >
                              {tokens}
                            </Button>
                          ))}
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
                            parseIntField(event.target.value, 2048)
                          )
                        }
                        className='h-8 font-mono text-xs'
                      />
                    </div>

                    <div className='space-y-1.5'>
                      <Label
                        htmlFor={`${idPrefix}-global-sys`}
                        className='text-xs'
                      >
                        {t('Global System Prompt (Fallback)')}
                      </Label>
                      <Textarea
                        id={`${idPrefix}-global-sys`}
                        value={draft.system_prompt}
                        onChange={(event) =>
                          updateDraft('system_prompt', event.target.value)
                        }
                        rows={2}
                        placeholder={t(
                          'Applied when an individual question does not define its own system prompt'
                        )}
                        className='resize-none text-xs'
                      />
                    </div>
                  </div>

                  <div className='bg-card space-y-4 rounded-2xl border p-4 shadow-xs'>
                    <div className='flex items-center gap-2'>
                      <SlidersHorizontal className='text-primary size-4' />
                      <h3 className='text-sm font-semibold'>
                        {t('Sampling & Protocol Options')}
                      </h3>
                    </div>

                    <div className='grid grid-cols-1 gap-3 sm:grid-cols-2'>
                      <div className='space-y-1.5'>
                        <Label
                          htmlFor={`${idPrefix}-temperature`}
                          className='text-xs'
                        >
                          {t('Temperature (Optional)')}
                        </Label>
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
                        <Label
                          htmlFor={`${idPrefix}-top-p`}
                          className='text-xs'
                        >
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
                            updateDraft(
                              'top_p',
                              parseNullableFloat(event.target.value)
                            )
                          }
                          placeholder={t('Leave empty for model default (0-1)')}
                          className='h-8 font-mono text-xs'
                        />
                      </div>

                      <div className='space-y-1.5'>
                        <Label className='text-xs'>{t('Stream Mode')}</Label>
                        <div className='bg-muted/60 grid grid-cols-3 gap-0.5 rounded-lg p-0.5'>
                          {STREAM_MODE_OPTIONS.map((opt) => (
                            <Button
                              key={opt.value}
                              type='button'
                              size='sm'
                              variant='ghost'
                              className={cn(
                                'h-7 rounded-md px-2 text-xs',
                                draft.stream_mode === opt.value
                                  ? 'bg-background text-foreground font-medium shadow-2xs hover:bg-background'
                                  : 'text-muted-foreground hover:text-foreground'
                              )}
                              onClick={() =>
                                updateDraft('stream_mode', opt.value)
                              }
                            >
                              {t(opt.labelKey)}
                            </Button>
                          ))}
                        </div>
                      </div>

                      <div className='space-y-1.5'>
                        <Label
                          htmlFor={`${idPrefix}-endpoint`}
                          className='text-xs'
                        >
                          {t('Endpoint Protocol')}
                        </Label>
                        <Select
                          value={draft.endpoint_type}
                          onValueChange={(value) =>
                            updateDraft('endpoint_type', value ?? '')
                          }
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

                    {/* Transparent Provider Thinking Mapping Guide */}
                    <div className='border-border/60 bg-muted/25 space-y-2 rounded-xl border p-3 text-[11px]'>
                      <div className='text-foreground font-semibold'>
                        {t('How Thinking Effort Maps Across Providers')}
                      </div>
                      <ul className='text-muted-foreground space-y-1 leading-relaxed'>
                        <li>
                          <span className='text-foreground font-medium'>
                            OpenAI / Responses:
                          </span>{' '}
                          {t(
                            'Sends reasoning_effort directly (or explicit max_tokens budget when set).'
                          )}
                        </li>
                        <li>
                          <span className='text-foreground font-medium'>
                            Claude:
                          </span>{' '}
                          {t(
                            'Maps to adaptive effort or budget_tokens (5%/20%/50%/80%/95% of max_tokens) and auto-raises max_tokens above budget.'
                          )}
                        </li>
                        <li>
                          <span className='text-foreground font-medium'>
                            Gemini:
                          </span>{' '}
                          {t(
                            'Gemini 2.5 maps effort to 1024 / 8192 / 24576 / max budget; Gemini 3+ maps directly to thinkingLevel.'
                          )}
                        </li>
                        <li>
                          <span className='text-foreground font-medium'>
                            {t('Thinking Tokens')}:
                          </span>{' '}
                          {t(
                            'Read directly from upstream usage (completion_tokens_details.reasoning_tokens), never estimated locally.'
                          )}
                        </li>
                      </ul>
                    </div>
                  </div>
                </div>
              </TabsContent>

              {/* Tab 4: Target Groups, Models & Scheduled Patrol */}
              <TabsContent value='schedule' className='mt-0 space-y-4'>
                <div className='grid grid-cols-1 gap-4 lg:grid-cols-2'>
                  <div className='bg-card space-y-4 rounded-2xl border p-4 shadow-xs'>
                    <div className='flex items-center gap-2'>
                      <Cpu className='text-primary size-4' />
                      <h3 className='text-sm font-semibold'>
                        {t('Models & Groups')}
                      </h3>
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
                        maxVisibleChips={8}
                        placeholder={t(
                          'Leave empty to use each group default test model'
                        )}
                      />
                      <p className='text-muted-foreground text-[11px]'>
                        {t(
                          'Select one or more models to test across matching enabled groups; leave empty to test default models.'
                        )}
                      </p>
                    </div>

                    <div className='space-y-1.5'>
                      <Label htmlFor={`${idPrefix}-groups`} className='text-xs'>
                        {t('Target Groups (Optional)')}
                      </Label>
                      <MultiSelect
                        id={`${idPrefix}-groups`}
                        options={groupOptions}
                        selected={draft.groups}
                        onChange={(values) => {
                          setDraftOverride((prev) => ({
                            ...(prev ?? baseConfig),
                            timezone_offset: -new Date().getTimezoneOffset(),
                            groups: values,
                            channel_ids: [],
                          }))
                        }}
                        maxVisibleChips={8}
                        placeholder={t(
                          'Leave empty to test all enabled groups'
                        )}
                      />
                    </div>

                    <div className='border-border/60 bg-muted/25 rounded-xl border p-3 text-xs tabular-nums'>
                      {t(
                        'Current Scope: {{groups}} groups · {{targets}} targets × {{cases}} active questions = {{total}} total requests',
                        {
                          groups: formatNumber(matchedSummary.groups, locale),
                          targets: formatNumber(matchedSummary.targets, locale),
                          cases: formatNumber(activeCaseCount, locale),
                          total: formatNumber(totalScheduledJobs, locale),
                        }
                      )}
                    </div>
                  </div>

                  <div className='bg-card space-y-4 rounded-2xl border p-4 shadow-xs'>
                    <div className='flex flex-wrap items-center justify-between gap-2'>
                      <div className='flex items-center gap-2'>
                        <CalendarClock className='text-primary size-4' />
                        <h3 className='text-sm font-semibold'>
                          {t('Scheduled Patrol')}
                        </h3>
                      </div>
                      <div className='flex items-center gap-2'>
                        <Label
                          htmlFor={`${idPrefix}-enabled`}
                          className='cursor-pointer text-xs font-medium'
                        >
                          {t('Enable Scheduled Text Test')}
                        </Label>
                        <Switch
                          id={`${idPrefix}-enabled`}
                          checked={draft.enabled}
                          onCheckedChange={(checked) =>
                            updateDraft('enabled', checked)
                          }
                        />
                      </div>
                    </div>

                    <div className='bg-muted/60 inline-flex items-center gap-0.5 rounded-lg p-0.5'>
                      {SCHEDULE_MODES.map((mode) => (
                        <Button
                          key={mode.value}
                          type='button'
                          size='sm'
                          variant='ghost'
                          className={cn(
                            'h-7 rounded-md px-2.5 text-xs',
                            draft.schedule_mode === mode.value
                              ? 'bg-background text-foreground font-medium shadow-2xs hover:bg-background'
                              : 'text-muted-foreground hover:text-foreground'
                          )}
                          onClick={() =>
                            updateDraft('schedule_mode', mode.value)
                          }
                        >
                          {t(mode.labelKey)}
                        </Button>
                      ))}
                    </div>

                    {draft.schedule_mode === 'interval' && (
                      <div className='space-y-2.5'>
                        <div className='flex flex-wrap items-center gap-1.5'>
                          {INTERVAL_PRESETS.map((preset) => (
                            <Button
                              key={preset.minutes}
                              type='button'
                              size='sm'
                              variant={
                                draft.interval_minutes === preset.minutes
                                  ? 'secondary'
                                  : 'outline'
                              }
                              className='h-7 rounded-md px-2.5 font-mono text-xs'
                              onClick={() =>
                                updateDraft('interval_minutes', preset.minutes)
                              }
                            >
                              {t(preset.labelKey)}
                            </Button>
                          ))}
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
                      <div className='flex flex-wrap items-center gap-2'>
                        <Input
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
                        {DAILY_TIME_PRESETS.map((presetTime) => (
                          <Button
                            key={presetTime}
                            type='button'
                            size='sm'
                            variant={
                              draft.daily_time === presetTime
                                ? 'secondary'
                                : 'outline'
                            }
                            className='h-7 rounded-md px-2 font-mono text-xs'
                            onClick={() =>
                              updateDraft('daily_time', presetTime)
                            }
                          >
                            {presetTime}
                          </Button>
                        ))}
                      </div>
                    )}

                    {draft.schedule_mode === 'once' && (
                      <DateTimePicker
                        value={onceDateValue}
                        onChange={(date) =>
                          updateDraft(
                            'run_at',
                            date ? Math.floor(date.getTime() / 1000) : 0
                          )
                        }
                        placeholder={t('Select date and time')}
                      />
                    )}

                    <div className='grid grid-cols-1 gap-3 border-t pt-3 sm:grid-cols-2'>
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
                              parseIntField(event.target.value, 90)
                            )
                          }
                          className='h-8 font-mono text-xs'
                        />
                      </div>
                    </div>

                    <div className='flex items-center justify-between gap-2 rounded-xl border px-3 py-2.5'>
                      <Label
                        htmlFor={`${idPrefix}-record-health`}
                        className='cursor-pointer text-xs font-medium'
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
            </Tabs>
          </div>
        )}
      </SectionPageLayout.Content>
    </SectionPageLayout>
  )
}
