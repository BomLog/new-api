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
  keepPreviousData,
  useMutation,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query'
import { useRouter } from '@tanstack/react-router'
import {
  Brain,
  ExternalLink,
  Globe,
  HeartPulse,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
} from 'lucide-react'
import { useId, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { EmptyState } from '@/components/empty-state'
import { ErrorState } from '@/components/error-state'
import { SectionPageLayout } from '@/components/layout'
import { LoadingState } from '@/components/loading-state'
import { Button } from '@/components/ui/button'
import { IconBadge } from '@/components/ui/icon-badge'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import { handleServerError } from '@/lib/handle-server-error'
import { getServerErrorMessage } from '@/lib/server-error-message'
import { cn } from '@/lib/utils'

import {
  getChannelHealth,
  getChannelHealthAutoBanConfig,
  getChannelHealthTextTestConfig,
  getChannelsHealthSummary,
  updateChannelHealthChannelStatus,
  updateChannelHealthModelStatus,
} from './api'
import { ChannelHealthAutoBanDialog } from './components/channel-health-autoban-dialog'
import { ChannelHealthDetailPanel } from './components/channel-health-detail-panel'
import { ChannelHealthSelector } from './components/channel-health-selector'
import { CHANNEL_HEALTH_WINDOWS } from './lib/channel-health'
import type { ChannelHealthWindow } from './types'

interface ChannelHealthPageProps {
  initialChannelId?: number
  initialWindow?: ChannelHealthWindow
}

const HEALTH_POLL_INTERVAL_MS = 30_000
const HEALTH_STALE_TIME_MS = 10_000
const HEALTH_CONFIG_STALE_TIME_MS = 60_000
const TEXT_TEST_RUNNING_POLL_MS = 5_000

export function ChannelHealthPage(props: ChannelHealthPageProps = {}) {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const router = useRouter({ warn: false })
  const [windowValue, setWindowValue] = useState<ChannelHealthWindow>(
    props.initialWindow ?? '24h'
  )
  const [autoRefresh, setAutoRefresh] = useState(true)
  const [manualChannelId, setManualChannelId] = useState<number | null>(
    props.initialChannelId ?? null
  )
  const [selectedErrorCodeKey, setSelectedErrorCodeKey] = useState<
    string | null
  >(null)
  const [autoBanDialogOpen, setAutoBanDialogOpen] = useState(false)
  const [pendingModelName, setPendingModelName] = useState<string | null>(null)
  const autoRefreshId = useId()

  const summaryQuery = useQuery({
    queryKey: ['channel-health', 'overview', windowValue],
    queryFn: ({ signal }) =>
      getChannelsHealthSummary(windowValue, undefined, signal),
    staleTime: HEALTH_STALE_TIME_MS,
    placeholderData: keepPreviousData,
    refetchInterval: autoRefresh ? HEALTH_POLL_INTERVAL_MS : false,
    refetchIntervalInBackground: false,
    refetchOnWindowFocus: false,
    retry: false,
    meta: { errorToast: false },
  })

  const autoBanQuery = useQuery({
    queryKey: ['channel-health', 'auto-ban'],
    queryFn: ({ signal }) => getChannelHealthAutoBanConfig(signal),
    staleTime: HEALTH_CONFIG_STALE_TIME_MS,
    refetchInterval:
      autoRefresh && autoBanDialogOpen ? HEALTH_POLL_INTERVAL_MS : false,
    refetchIntervalInBackground: false,
    refetchOnWindowFocus: false,
    retry: false,
    meta: { errorToast: false },
  })

  const textTestQuery = useQuery({
    queryKey: ['channel-health', 'text-test'],
    queryFn: ({ signal }) => getChannelHealthTextTestConfig(signal),
    staleTime: HEALTH_CONFIG_STALE_TIME_MS,
    refetchInterval: (query) => {
      if (query.state.data?.running) {
        return TEXT_TEST_RUNNING_POLL_MS
      }
      return false
    },
    refetchIntervalInBackground: false,
    refetchOnWindowFocus: false,
    retry: false,
    meta: { errorToast: false },
  })

  const channels = useMemo(
    () => summaryQuery.data?.channels ?? [],
    [summaryQuery.data]
  )

  const selectedChannelId = useMemo(() => {
    if (
      manualChannelId != null &&
      channels.some((item) => item.channel_id === manualChannelId)
    ) {
      return manualChannelId
    }
    return channels[0]?.channel_id ?? null
  }, [channels, manualChannelId])

  const selectedChannel = useMemo(
    () => channels.find((item) => item.channel_id === selectedChannelId),
    [channels, selectedChannelId]
  )

  const detailQuery = useQuery({
    queryKey: ['channel-health', 'detail', selectedChannelId, windowValue],
    queryFn: ({ signal }) =>
      getChannelHealth(selectedChannelId as number, windowValue, signal),
    enabled: selectedChannelId != null,
    staleTime: HEALTH_STALE_TIME_MS,
    placeholderData: keepPreviousData,
    refetchInterval: autoRefresh ? HEALTH_POLL_INTERVAL_MS : false,
    refetchIntervalInBackground: false,
    refetchOnWindowFocus: false,
    retry: false,
    meta: { errorToast: false },
  })

  const invalidateAllHealthQueries = () => {
    void queryClient.invalidateQueries({ queryKey: ['channel-health'] })
  }

  const toggleModelMutation = useMutation({
    mutationFn: (params: {
      channelId: number
      model: string
      disabled: boolean
    }) =>
      updateChannelHealthModelStatus(params.channelId, {
        model: params.model,
        disabled: params.disabled,
      }),
    onMutate: (params) => {
      setPendingModelName(params.model)
    },
    onSuccess: (_data, params) => {
      toast.success(
        params.disabled
          ? t('Model {{model}} disabled on this channel', {
              model: params.model,
            })
          : t('Model {{model}} restored on this channel', {
              model: params.model,
            })
      )
      invalidateAllHealthQueries()
    },
    onError: (error) => {
      handleServerError(error, t('Failed to update model status'))
    },
    onSettled: () => {
      setPendingModelName(null)
    },
  })

  const toggleChannelMutation = useMutation({
    mutationFn: (params: {
      channelId: number
      enabled: boolean
      restoreModels?: boolean
    }) =>
      updateChannelHealthChannelStatus(params.channelId, {
        enabled: params.enabled,
        restore_models: params.restoreModels,
      }),
    onSuccess: (_data, params) => {
      toast.success(
        params.enabled ? t('Channel restored') : t('Channel disabled')
      )
      invalidateAllHealthQueries()
    },
    onError: (error) => {
      handleServerError(error, t('Failed to update channel status'))
    },
  })

  const isRefreshing = summaryQuery.isFetching || detailQuery.isFetching
  const autoBanConfig = autoBanQuery.data?.config
  const autoBanActive = Boolean(
    autoBanConfig?.model_auto_ban_enabled ||
    autoBanConfig?.channel_auto_ban_enabled
  )
  const textTestActive = Boolean(textTestQuery.data?.config?.enabled)
  const textTestRunning = Boolean(textTestQuery.data?.running)

  const handleRefresh = () => {
    void summaryQuery.refetch()
    void autoBanQuery.refetch()
    void textTestQuery.refetch()
    if (selectedChannelId != null) {
      void detailQuery.refetch()
    }
  }

  return (
    <>
      <SectionPageLayout>
        <SectionPageLayout.Title>
          <span className='flex shrink-0 items-center gap-2.5 whitespace-nowrap'>
            <IconBadge tone='primary' size='sm'>
              <HeartPulse />
            </IconBadge>
            <span>{t('Channel Health')}</span>
          </span>
        </SectionPageLayout.Title>

        <SectionPageLayout.Actions>
          <div className='flex flex-wrap items-center gap-2'>
            <div
              className='bg-muted/60 inline-flex flex-wrap items-center gap-0.5 rounded-lg p-0.5'
              role='group'
              aria-label={t('Time Window')}
            >
              {CHANNEL_HEALTH_WINDOWS.map((item) => {
                const active = windowValue === item.value
                return (
                  <Button
                    key={item.value}
                    type='button'
                    size='sm'
                    variant='ghost'
                    className={cn(
                      'h-7 rounded-md px-2.5 text-xs',
                      active
                        ? 'bg-background text-foreground font-medium shadow-2xs hover:bg-background'
                        : 'text-muted-foreground hover:text-foreground'
                    )}
                    onClick={() => {
                      setWindowValue(item.value)
                      setSelectedErrorCodeKey(null)
                    }}
                  >
                    {t(item.labelKey)}
                  </Button>
                )
              })}
            </div>

            <Button
              type='button'
              variant='outline'
              size='sm'
              className='h-8 gap-1.5 text-xs'
              onClick={() => {
                if (router) {
                  void router.navigate({
                    to: '/status',
                    search: { window: windowValue },
                  })
                }
              }}
            >
              <Globe className='size-3.5' />
              <span>{t('Public Status Page')}</span>
              <ExternalLink className='size-3 opacity-65' />
            </Button>

            <Button
              type='button'
              variant='outline'
              size='sm'
              className={cn(
                'h-8 gap-1.5 text-xs',
                (textTestActive || textTestRunning) &&
                  'border-emerald-500/35 bg-emerald-500/10 text-emerald-700 hover:bg-emerald-500/15 dark:text-emerald-300'
              )}
              onClick={() => {
                if (router) {
                  void router.navigate({ to: '/model-iq' })
                }
              }}
            >
              <Brain className='size-3.5' />
              <span>{t('Model IQ Test')}</span>
              {(textTestActive || textTestRunning) && (
                <span
                  className={cn(
                    'size-1.5 rounded-full bg-emerald-500',
                    textTestRunning && 'animate-pulse'
                  )}
                  aria-hidden='true'
                />
              )}
            </Button>

            <Button
              type='button'
              variant='outline'
              size='sm'
              className={cn(
                'h-8 gap-1.5 text-xs',
                autoBanActive &&
                  'border-amber-500/35 bg-amber-500/10 text-amber-700 hover:bg-amber-500/15 dark:text-amber-300'
              )}
              onClick={() => setAutoBanDialogOpen(true)}
            >
              {autoBanActive ? (
                <ShieldCheck className='size-3.5' />
              ) : (
                <ShieldAlert className='size-3.5' />
              )}
              <span>{t('Auto-Ban')}</span>
              {autoBanActive && (
                <span
                  className='size-1.5 rounded-full bg-amber-500'
                  aria-hidden='true'
                />
              )}
            </Button>

            <div className='border-border/60 bg-muted/40 flex h-8 items-center gap-2 rounded-lg border px-2.5'>
              <Switch
                id={autoRefreshId}
                checked={autoRefresh}
                onCheckedChange={setAutoRefresh}
              />
              <Label
                htmlFor={autoRefreshId}
                className='text-muted-foreground cursor-pointer text-xs whitespace-nowrap'
              >
                {t('Auto refresh')}
              </Label>
            </div>

            <Button
              type='button'
              variant='outline'
              size='sm'
              className='h-8 gap-1.5 text-xs'
              disabled={isRefreshing}
              onClick={handleRefresh}
            >
              <RefreshCw
                className={cn('size-3.5', isRefreshing && 'animate-spin')}
              />
              {t('Refresh')}
            </Button>
          </div>
        </SectionPageLayout.Actions>

        <SectionPageLayout.Content>
          {summaryQuery.isLoading && (
            <LoadingState message={t('Loading health metrics...')} />
          )}

          {summaryQuery.isError && (
            <ErrorState
              title={t('Failed to load channel health')}
              description={getServerErrorMessage(summaryQuery.error)}
              onRetry={() => void summaryQuery.refetch()}
            />
          )}

          {!summaryQuery.isLoading &&
            !summaryQuery.isError &&
            channels.length === 0 && (
              <EmptyState
                icon={HeartPulse}
                title={t('No Channels Found')}
                description={t(
                  'Create a channel first to track model success rates, error frequency, and error code statistics.'
                )}
              />
            )}

          {!summaryQuery.isLoading &&
            !summaryQuery.isError &&
            channels.length > 0 && (
              <div className='space-y-4'>
                <ChannelHealthSelector
                  channels={channels}
                  selectedChannelId={selectedChannelId}
                  windowValue={windowValue}
                  windowStart={summaryQuery.data?.window_start}
                  windowEnd={summaryQuery.data?.window_end}
                  onSelectChannel={(channelId) => {
                    setManualChannelId(channelId)
                    setSelectedErrorCodeKey(null)
                  }}
                />

                <ChannelHealthDetailPanel
                  report={detailQuery.data}
                  selectedChannel={selectedChannel}
                  windowValue={windowValue}
                  isLoading={detailQuery.isLoading}
                  isError={detailQuery.isError}
                  error={detailQuery.error}
                  onRetry={() => void detailQuery.refetch()}
                  selectedErrorCodeKey={selectedErrorCodeKey}
                  onSelectErrorCodeKey={setSelectedErrorCodeKey}
                  pendingModelName={pendingModelName}
                  isChannelStatusUpdating={toggleChannelMutation.isPending}
                  onToggleModelStatus={(modelName, disabled) => {
                    if (selectedChannelId == null) return
                    toggleModelMutation.mutate({
                      channelId: selectedChannelId,
                      model: modelName,
                      disabled,
                    })
                  }}
                  onToggleChannelStatus={(enabled, restoreModels) => {
                    if (selectedChannelId == null) return
                    toggleChannelMutation.mutate({
                      channelId: selectedChannelId,
                      enabled,
                      restoreModels,
                    })
                  }}
                />
              </div>
            )}
        </SectionPageLayout.Content>
      </SectionPageLayout>

      <ChannelHealthAutoBanDialog
        open={autoBanDialogOpen}
        onOpenChange={setAutoBanDialogOpen}
        config={autoBanConfig}
        events={autoBanQuery.data?.events ?? []}
        onUpdated={invalidateAllHealthQueries}
      />
    </>
  )
}
