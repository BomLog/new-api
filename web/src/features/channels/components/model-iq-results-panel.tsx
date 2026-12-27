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
  AlertTriangle,
  Brain,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  History,
  Medal,
  ShieldAlert,
  Trophy,
  X,
  XCircle,
} from 'lucide-react'
import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { EmptyState } from '@/components/empty-state'
import { GroupBadge } from '@/components/group-badge'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { resolveModelIconKey } from '@/features/keys/lib/model-vendor-icons'
import { formatNumber, formatTimestampToDate } from '@/lib/format'
import { getLobeIcon } from '@/lib/lobe-icon'
import { cn } from '@/lib/utils'

import { formatRelativeTime } from '../lib'
import { formatHealthLatency, getLatencyToneClass } from '../lib/channel-health'
import { IQ_CATEGORY_META, IQ_DIFFICULTY_META } from '../lib/model-iq-presets'
import type {
  ChannelHealthTextTestCaseCategory,
  ChannelHealthTextTestCaseDifficulty,
  ChannelHealthTextTestItemResult,
  ChannelHealthTextTestRun,
  ChannelHealthTextTestScoreRow,
} from '../types'

interface ModelIqResultsPanelProps {
  runs: ChannelHealthTextTestRun[]
  selectedRunId: string | null
  onSelectRunId: (id: string) => void
  channelGroupsById: Map<number, string[]>
  locale: string
  onJumpToSuite: () => void
}

type ItemStatusFilter = 'all' | 'failed' | 'passed'

function getScoreTone(score: number): {
  textClass: string
  barClass: string
  badgeClass: string
  labelKey: string
} {
  if (score >= 85) {
    return {
      textClass: 'text-emerald-600 dark:text-emerald-400',
      barClass: 'bg-emerald-500',
      badgeClass:
        'border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300',
      labelKey: 'Excellent',
    }
  }
  if (score >= 60) {
    return {
      textClass: 'text-amber-600 dark:text-amber-400',
      barClass: 'bg-amber-500',
      badgeClass:
        'border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-300',
      labelKey: 'Average',
    }
  }
  return {
    textClass: 'text-rose-600 dark:text-rose-400',
    barClass: 'bg-rose-500',
    badgeClass:
      'border-rose-500/30 bg-rose-500/10 text-rose-700 dark:text-rose-300',
    labelKey: 'Suspected Downgrade',
  }
}

function renderResultIcon(success: boolean, isMismatch: boolean) {
  if (success) {
    return <CheckCircle2 className='size-4 shrink-0 text-emerald-500' />
  }
  if (isMismatch) {
    return <AlertTriangle className='size-4 shrink-0 text-amber-500' />
  }
  return <XCircle className='size-4 shrink-0 text-rose-500' />
}

function buildFallbackScoreboard(
  items: ChannelHealthTextTestItemResult[],
  channelGroupsById: Map<number, string[]>
): ChannelHealthTextTestScoreRow[] {
  const map = new Map<
    string,
    {
      row: ChannelHealthTextTestScoreRow
      totalLatency: number
      totalReasoning: number
    }
  >()
  for (const item of items) {
    const key = `${item.channel_id}:${item.model_name}`
    let entry = map.get(key)
    if (!entry) {
      const groups =
        item.channel_groups && item.channel_groups.length > 0
          ? item.channel_groups
          : (channelGroupsById.get(item.channel_id) ?? ['default'])
      entry = {
        row: {
          channel_id: item.channel_id,
          channel_groups: groups,
          channel_type: item.channel_type,
          model_name: item.model_name,
          total_cases: 0,
          passed_cases: 0,
          failed_cases: 0,
          mismatched_cases: 0,
          score: 0,
          earned_weight: 0,
          total_weight: 0,
          avg_latency_ms: 0,
          avg_reasoning_tokens: 0,
          total_tokens: 0,
          suspected_degrade: false,
        },
        totalLatency: 0,
        totalReasoning: 0,
      }
      map.set(key, entry)
    }
    const weight = Math.max(item.case_weight ?? 10, 1)
    entry.row.total_cases += 1
    entry.row.total_weight += weight
    entry.totalLatency += item.latency_ms
    entry.totalReasoning += item.reasoning_tokens ?? 0
    entry.row.total_tokens +=
      (item.prompt_tokens ?? 0) + (item.completion_tokens ?? 0)
    if (item.success) {
      entry.row.passed_cases += 1
      entry.row.earned_weight += weight
    } else {
      entry.row.failed_cases += 1
    }
    if (item.answer_matched === false) {
      entry.row.mismatched_cases += 1
    }
  }
  const rows: ChannelHealthTextTestScoreRow[] = []
  for (const entry of map.values()) {
    const row = entry.row
    row.score =
      row.total_weight > 0
        ? Math.round((row.earned_weight / row.total_weight) * 1000) / 10
        : 0
    row.avg_latency_ms =
      row.total_cases > 0 ? Math.round(entry.totalLatency / row.total_cases) : 0
    row.avg_reasoning_tokens =
      row.total_cases > 0
        ? Math.round(entry.totalReasoning / row.total_cases)
        : 0
    row.suspected_degrade = row.score < 60
    rows.push(row)
  }
  return rows.sort(
    (a, b) => b.score - a.score || a.avg_latency_ms - b.avg_latency_ms
  )
}

export function ModelIqResultsPanel(props: ModelIqResultsPanelProps) {
  const { t } = useTranslation()
  const [itemFilter, setItemFilter] = useState<ItemStatusFilter>('all')
  const [selectedTargetKey, setSelectedTargetKey] = useState<string | null>(
    null
  )
  const [expandedThinkingKeys, setExpandedThinkingKeys] = useState<Set<string>>(
    () => new Set()
  )

  const activeRun =
    props.runs.find((item) => item.id === props.selectedRunId) ??
    props.runs[0] ??
    null

  const scoreboard = useMemo(() => {
    if (!activeRun) return []
    if (activeRun.scoreboard && activeRun.scoreboard.length > 0) {
      return activeRun.scoreboard
    }
    return buildFallbackScoreboard(activeRun.items, props.channelGroupsById)
  }, [activeRun, props.channelGroupsById])

  const filteredItems = useMemo(() => {
    if (!activeRun) return []
    return activeRun.items.filter((item) => {
      if (selectedTargetKey) {
        const key = `${item.channel_id}:${item.model_name}`
        if (key !== selectedTargetKey) return false
      }
      if (itemFilter === 'failed' && item.success) return false
      if (itemFilter === 'passed' && !item.success) return false
      return true
    })
  }, [activeRun, itemFilter, selectedTargetKey])

  const toggleThinking = (key: string) => {
    setExpandedThinkingKeys((prev) => {
      const next = new Set(prev)
      if (next.has(key)) {
        next.delete(key)
      } else {
        next.add(key)
      }
      return next
    })
  }

  if (props.runs.length === 0 || !activeRun) {
    return (
      <div className='bg-card rounded-2xl border py-12 shadow-xs'>
        <EmptyState
          icon={Trophy}
          title={t('No Model IQ Benchmarks Yet')}
          description={t(
            'Configure your IQ question suite, select target groups & models, and click "Run Evaluation Now" to generate the leaderboard and thinking trace comparison.'
          )}
          action={
            <Button
              type='button'
              size='sm'
              variant='outline'
              onClick={props.onJumpToSuite}
            >
              {t('Configure IQ Suite')}
            </Button>
          }
        />
      </div>
    )
  }

  return (
    <div className='space-y-4'>
      {/* Recent Run History Switcher */}
      <div className='bg-card flex flex-wrap items-center justify-between gap-2 rounded-2xl border px-4 py-3 shadow-xs'>
        <div className='flex flex-wrap items-center gap-1.5'>
          <span className='text-muted-foreground mr-1 inline-flex items-center gap-1 text-xs font-medium'>
            <History className='size-3.5' />
            {t('Recent Runs')}:
          </span>
          {props.runs.slice(0, 10).map((run) => {
            const selected = activeRun.id === run.id
            const runScore =
              run.score ??
              (run.total > 0
                ? Math.round((run.succeeded / run.total) * 1000) / 10
                : 0)
            const tone = getScoreTone(runScore)
            return (
              <button
                key={run.id}
                type='button'
                onClick={() => {
                  props.onSelectRunId(run.id)
                  setSelectedTargetKey(null)
                }}
                className={cn(
                  'inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs transition-colors',
                  selected
                    ? 'border-primary/50 bg-primary/10 text-foreground font-medium'
                    : 'border-border/70 bg-muted/25 text-muted-foreground hover:text-foreground'
                )}
              >
                <span
                  className={cn('size-1.5 rounded-full', tone.barClass)}
                  aria-hidden='true'
                />
                <span>
                  {run.trigger === 'scheduled' ? t('Scheduled') : t('Manual')}
                </span>
                <span className={cn('font-mono font-semibold', tone.textClass)}>
                  {formatNumber(runScore, props.locale)}
                </span>
                <span className='font-mono text-[11px] opacity-80'>
                  ({run.succeeded}/{run.total})
                </span>
                <span className='text-muted-foreground text-[10px]'>
                  {formatRelativeTime(run.finished_at, props.locale)}
                </span>
              </button>
            )
          })}
        </div>

        <div className='text-muted-foreground flex flex-wrap items-center gap-2 font-mono text-[11px] tabular-nums'>
          {activeRun.reasoning_effort && (
            <Badge
              variant='outline'
              className='h-5 gap-1 border-violet-500/30 bg-violet-500/10 px-1.5 text-[10px] text-violet-700 dark:text-violet-300'
            >
              <Brain className='size-3' />
              {activeRun.reasoning_effort}
            </Badge>
          )}
          <span>{formatTimestampToDate(activeRun.started_at)}</span>
          <span>·</span>
          <span>
            {formatHealthLatency(activeRun.duration_ms, props.locale)}
          </span>
        </div>
      </div>

      {/* Section A: Group x Model IQ Leaderboard */}
      <div className='bg-card overflow-hidden rounded-2xl border shadow-xs'>
        <div className='border-border/70 flex flex-wrap items-center justify-between gap-2 border-b px-4 py-3'>
          <div className='flex items-center gap-2'>
            <Trophy className='size-4 text-amber-500' />
            <h3 className='text-foreground text-sm font-semibold'>
              {t('Group × Model IQ Leaderboard')}
            </h3>
            <Badge
              variant='secondary'
              className='h-5 rounded-md px-1.5 font-mono text-[11px]'
            >
              {formatNumber(scoreboard.length, props.locale)}
            </Badge>
          </div>
          <span className='text-muted-foreground text-[11px]'>
            {t(
              'Click any leaderboard row to inspect its question answers & thinking trace below'
            )}
          </span>
        </div>

        <div className='hover-scrollbar overflow-x-auto'>
          <div className='border-border/70 bg-muted/40 text-muted-foreground grid min-w-[880px] grid-cols-[52px_minmax(150px,1.1fr)_minmax(180px,1.2fr)_140px_minmax(160px,1.2fr)_84px_92px_84px_116px] items-center gap-3 border-b px-4 py-2 text-[11px] font-medium'>
            <span>{t('Rank')}</span>
            <span>{t('Group & ID')}</span>
            <span>{t('Model')}</span>
            <span>{t('IQ Score')}</span>
            <span>{t('Dimensions')}</span>
            <span>{t('Pass Rate')}</span>
            <span>{t('Avg Think')}</span>
            <span>{t('Avg Latency')}</span>
            <span>{t('Verdict')}</span>
          </div>

          <div className='divide-y'>
            {scoreboard.map((row, idx) => {
              const rowKey = `${row.channel_id}:${row.model_name}`
              const selected = selectedTargetKey === rowKey
              const tone = getScoreTone(row.score)
              const modelIconKey = resolveModelIconKey(row.model_name)
              const modelIcon = modelIconKey
                ? getLobeIcon(`${modelIconKey}.Color`, 15)
                : null
              const groups =
                row.channel_groups && row.channel_groups.length > 0
                  ? row.channel_groups
                  : (props.channelGroupsById.get(row.channel_id) ?? ['default'])
              const categoryEntries = Object.entries(row.category_scores ?? {})

              return (
                <button
                  key={rowKey}
                  type='button'
                  aria-current={selected ? 'true' : undefined}
                  onClick={() =>
                    setSelectedTargetKey((prev) =>
                      prev === rowKey ? null : rowKey
                    )
                  }
                  className={cn(
                    'grid w-full min-w-[880px] grid-cols-[52px_minmax(150px,1.1fr)_minmax(180px,1.2fr)_140px_minmax(160px,1.2fr)_84px_92px_84px_116px] items-center gap-3 px-4 py-2.5 text-left transition-colors',
                    selected
                      ? 'bg-primary/[0.06] hover:bg-primary/[0.08]'
                      : 'hover:bg-muted/35'
                  )}
                >
                  {/* Rank */}
                  <div className='flex items-center gap-1 font-mono text-xs font-bold tabular-nums'>
                    {idx === 0 && (
                      <Medal className='size-4 text-amber-500' aria-hidden />
                    )}
                    {idx === 1 && (
                      <Medal className='size-4 text-slate-400' aria-hidden />
                    )}
                    {idx === 2 && (
                      <Medal className='size-4 text-amber-700' aria-hidden />
                    )}
                    <span>#{idx + 1}</span>
                  </div>

                  {/* Group badges + #ID (NEVER channel name) */}
                  <div className='flex min-w-0 flex-wrap items-center gap-1'>
                    {groups.slice(0, 2).map((groupName) => (
                      <GroupBadge
                        key={groupName}
                        group={groupName}
                        className='h-5 px-1.5 text-[11px]'
                      />
                    ))}
                    <span className='text-muted-foreground font-mono text-[11px]'>
                      #{row.channel_id}
                    </span>
                  </div>

                  {/* Model */}
                  <div className='flex min-w-0 items-center gap-1.5'>
                    {modelIcon && (
                      <span className='shrink-0' aria-hidden='true'>
                        {modelIcon}
                      </span>
                    )}
                    <span
                      className='text-foreground truncate font-mono text-xs font-medium'
                      title={row.model_name}
                    >
                      {row.model_name}
                    </span>
                  </div>

                  {/* Weighted IQ Score */}
                  <div className='space-y-1 tabular-nums'>
                    <div className='flex items-baseline justify-between gap-1'>
                      <span
                        className={cn(
                          'font-mono text-sm leading-none font-bold',
                          tone.textClass
                        )}
                      >
                        {formatNumber(row.score, props.locale)}
                      </span>
                      <span className='text-muted-foreground font-mono text-[10px]'>
                        {row.earned_weight}/{row.total_weight}
                      </span>
                    </div>
                    <div className='bg-muted/80 h-1.5 w-full overflow-hidden rounded-full'>
                      <div
                        className={cn('h-full rounded-full', tone.barClass)}
                        style={{
                          width: `${Math.min(100, Math.max(2, row.score))}%`,
                        }}
                      />
                    </div>
                  </div>

                  {/* Category breakdown badges */}
                  <div className='flex flex-wrap items-center gap-1'>
                    {categoryEntries.map(([cat, catScore]) => {
                      const meta =
                        IQ_CATEGORY_META[
                          cat as ChannelHealthTextTestCaseCategory
                        ] ?? IQ_CATEGORY_META.custom
                      return (
                        <span
                          key={cat}
                          className={cn(
                            'inline-flex items-center gap-1 rounded border px-1.5 py-0.5 font-mono text-[10px] tabular-nums',
                            catScore >= 80
                              ? 'border-emerald-500/25 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                              : 'border-rose-500/25 bg-rose-500/10 text-rose-700 dark:text-rose-300'
                          )}
                        >
                          <span>{t(meta.labelKey)}</span>
                          <span>{Math.round(catScore)}</span>
                        </span>
                      )
                    })}
                  </div>

                  {/* Pass fraction */}
                  <div className='font-mono text-xs tabular-nums'>
                    {row.passed_cases}/{row.total_cases}
                  </div>

                  {/* Avg Thinking Tokens */}
                  <div className='font-mono text-xs text-violet-700 tabular-nums dark:text-violet-300'>
                    {row.avg_reasoning_tokens > 0
                      ? `${formatNumber(row.avg_reasoning_tokens, props.locale)} tok`
                      : '--'}
                  </div>

                  {/* Avg Latency */}
                  <div
                    className={cn(
                      'font-mono text-xs whitespace-nowrap tabular-nums',
                      getLatencyToneClass(row.avg_latency_ms)
                    )}
                  >
                    {formatHealthLatency(row.avg_latency_ms, props.locale)}
                  </div>

                  {/* Verdict */}
                  <div>
                    {row.suspected_degrade ? (
                      <Badge
                        variant='outline'
                        className='h-5 gap-1 rounded-md border-rose-500/35 bg-rose-500/10 px-1.5 text-[10px] font-semibold text-rose-700 dark:text-rose-300'
                      >
                        <ShieldAlert className='size-3' />
                        {t('Suspected Downgrade')}
                      </Badge>
                    ) : (
                      <Badge
                        variant='outline'
                        className={cn(
                          'h-5 rounded-md px-1.5 text-[10px] font-medium',
                          tone.badgeClass
                        )}
                      >
                        {t(tone.labelKey)}
                      </Badge>
                    )}
                  </div>
                </button>
              )
            })}
          </div>
        </div>
      </div>

      {/* Section B: Question-by-Question Answer & Thinking Trace Inspector */}
      <div className='bg-card overflow-hidden rounded-2xl border shadow-xs'>
        <div className='border-border/70 flex flex-wrap items-center justify-between gap-2 border-b px-4 py-3'>
          <div className='flex flex-wrap items-center gap-2'>
            <Brain className='size-4 text-violet-600 dark:text-violet-400' />
            <h3 className='text-foreground text-sm font-semibold'>
              {t('Question Answers & Thinking Traces')}
            </h3>
            <Badge
              variant='secondary'
              className='h-5 rounded-md px-1.5 font-mono text-[11px]'
            >
              {formatNumber(filteredItems.length, props.locale)}
            </Badge>
            {selectedTargetKey && (
              <Button
                type='button'
                variant='outline'
                size='sm'
                className='h-6 gap-1 px-2 font-mono text-[11px]'
                onClick={() => setSelectedTargetKey(null)}
              >
                <span>{selectedTargetKey}</span>
                <X className='size-3' />
              </Button>
            )}
          </div>

          <div className='bg-muted/60 inline-flex items-center gap-0.5 rounded-lg p-0.5'>
            {(
              [
                { value: 'all', labelKey: 'All' },
                { value: 'failed', labelKey: 'Wrong & Failed' },
                { value: 'passed', labelKey: 'Passed' },
              ] as const
            ).map((opt) => (
              <Button
                key={opt.value}
                type='button'
                size='sm'
                variant='ghost'
                className={cn(
                  'h-7 rounded-md px-2.5 text-xs',
                  itemFilter === opt.value
                    ? 'bg-background text-foreground font-medium shadow-2xs hover:bg-background'
                    : 'text-muted-foreground hover:text-foreground'
                )}
                onClick={() => setItemFilter(opt.value)}
              >
                {t(opt.labelKey)}
              </Button>
            ))}
          </div>
        </div>

        <div className='divide-y'>
          {filteredItems.length === 0 ? (
            <div className='p-6'>
              <EmptyState
                className='min-h-[120px]'
                title={t('No matching evaluation results')}
                description={t('Try clearing the status or target filter.')}
              />
            </div>
          ) : (
            filteredItems.map((item, idx) => {
              const itemKey = `${item.channel_id}:${item.model_name}:${item.case_id ?? idx}`
              const isMismatch = item.answer_matched === false
              const hasTokens =
                (item.prompt_tokens ?? 0) > 0 ||
                (item.completion_tokens ?? 0) > 0 ||
                (item.reasoning_tokens ?? 0) > 0
              const itemGroups =
                item.channel_groups && item.channel_groups.length > 0
                  ? item.channel_groups
                  : (props.channelGroupsById.get(item.channel_id) ?? [
                      'default',
                    ])
              const catMeta =
                IQ_CATEGORY_META[
                  (item.case_category as ChannelHealthTextTestCaseCategory) ||
                    'custom'
                ] ?? IQ_CATEGORY_META.custom
              const diffMeta =
                IQ_DIFFICULTY_META[
                  (item.case_difficulty as ChannelHealthTextTestCaseDifficulty) ||
                    'hard'
                ] ?? IQ_DIFFICULTY_META.hard
              const thinkingExpanded =
                expandedThinkingKeys.has(itemKey) || !item.success

              return (
                <div key={itemKey} className='space-y-2.5 p-4 text-xs'>
                  <div className='flex flex-wrap items-center justify-between gap-2'>
                    <div className='flex min-w-0 flex-wrap items-center gap-1.5'>
                      {renderResultIcon(item.success, isMismatch)}
                      {item.case_title && (
                        <span className='text-foreground font-semibold'>
                          {item.case_title}
                        </span>
                      )}
                      {item.case_category && (
                        <Badge
                          variant='outline'
                          className={cn(
                            'h-4.5 rounded px-1.5 text-[10px]',
                            catMeta.badgeClass
                          )}
                        >
                          {t(catMeta.labelKey)}
                        </Badge>
                      )}
                      {item.case_difficulty && (
                        <Badge
                          variant='outline'
                          className={cn(
                            'h-4.5 rounded px-1.5 text-[10px]',
                            diffMeta.badgeClass
                          )}
                        >
                          {t(diffMeta.labelKey)}
                        </Badge>
                      )}
                      {item.case_weight != null && item.case_weight > 0 && (
                        <span className='text-muted-foreground font-mono text-[10px]'>
                          {item.case_weight} {t('pts')}
                        </span>
                      )}
                      <span className='text-muted-foreground/45'>|</span>
                      {itemGroups.map((groupName) => (
                        <GroupBadge
                          key={groupName}
                          group={groupName}
                          className='h-5 text-[11px]'
                        />
                      ))}
                      <span className='text-muted-foreground font-mono text-[11px]'>
                        #{item.channel_id}
                      </span>
                      <Badge
                        variant='outline'
                        className='h-5 rounded-md px-1.5 font-mono text-[11px]'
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

                    <div className='text-muted-foreground flex items-center gap-2.5 font-mono text-[11px] tabular-nums'>
                      {hasTokens && (
                        <span>
                          {t('Tokens')}:{' '}
                          {formatNumber(item.prompt_tokens ?? 0, props.locale)}/
                          {formatNumber(
                            item.completion_tokens ?? 0,
                            props.locale
                          )}
                          {(item.reasoning_tokens ?? 0) > 0 && (
                            <span className='ml-1 text-violet-600 dark:text-violet-400'>
                              ({t('Think')}{' '}
                              {formatNumber(
                                item.reasoning_tokens ?? 0,
                                props.locale
                              )}
                              )
                            </span>
                          )}
                        </span>
                      )}
                      <span className={getLatencyToneClass(item.latency_ms)}>
                        {formatHealthLatency(item.latency_ms, props.locale)}
                      </span>
                    </div>
                  </div>

                  {/* Side-by-side Expected vs Actual Answer */}
                  {(item.expected_answer || item.reply_preview) && (
                    <div className='ml-5 grid grid-cols-1 gap-2 sm:grid-cols-2'>
                      {item.expected_answer && (
                        <div className='border-border/60 bg-muted/30 rounded-lg border px-2.5 py-1.5'>
                          <div className='text-muted-foreground mb-0.5 text-[10px] font-medium'>
                            {t('Expected Answer')}
                          </div>
                          <div className='text-foreground font-mono text-[11px] break-all'>
                            {item.expected_answer}
                          </div>
                        </div>
                      )}
                      {item.reply_preview && (
                        <div
                          className={cn(
                            'rounded-lg border px-2.5 py-1.5',
                            isMismatch
                              ? 'border-amber-500/35 bg-amber-500/[0.05]'
                              : 'border-emerald-500/25 bg-emerald-500/[0.04]'
                          )}
                        >
                          <div className='text-muted-foreground mb-0.5 text-[10px] font-medium'>
                            {t('Model Reply')}
                          </div>
                          <div className='text-foreground font-mono text-[11px] break-words'>
                            {item.reply_preview}
                          </div>
                        </div>
                      )}
                    </div>
                  )}

                  {/* Collapsible Thinking Trace */}
                  {item.reasoning_preview && (
                    <div className='ml-5 rounded-lg border border-violet-500/25 bg-violet-500/[0.04]'>
                      <button
                        type='button'
                        onClick={() => toggleThinking(itemKey)}
                        className='flex w-full items-center justify-between gap-2 px-2.5 py-1.5 text-left text-[11px] font-medium text-violet-800 dark:text-violet-200'
                      >
                        <span className='inline-flex items-center gap-1'>
                          <Brain className='size-3.5' />
                          {t('Thinking Trace')}
                        </span>
                        {thinkingExpanded ? (
                          <ChevronDown className='size-3.5' />
                        ) : (
                          <ChevronRight className='size-3.5' />
                        )}
                      </button>
                      {thinkingExpanded && (
                        <p className='border-t border-violet-500/15 px-2.5 py-2 text-[11px] leading-relaxed break-words text-violet-900 dark:text-violet-100'>
                          {item.reasoning_preview}
                        </p>
                      )}
                    </div>
                  )}

                  {/* Error Detail */}
                  {!item.success && !isMismatch && (
                    <p className='pl-5 text-[11px] break-words text-rose-600 dark:text-rose-400'>
                      {item.status_code ? `[${item.status_code}] ` : ''}
                      {item.error_message ||
                        item.error_code ||
                        t('Test failed')}
                    </p>
                  )}
                </div>
              )
            })
          )}
        </div>
      </div>
    </div>
  )
}
