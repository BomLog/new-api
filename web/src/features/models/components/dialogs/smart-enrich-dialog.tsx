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
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { CheckCircle2, Sparkles, AlertTriangle } from 'lucide-react'
import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { StaticDataTable } from '@/components/data-table'
import { Dialog } from '@/components/dialog'
import { EmptyState } from '@/components/empty-state'
import { ErrorState } from '@/components/error-state'
import { LoadingState } from '@/components/loading-state'
import { StatusBadge } from '@/components/status-badge'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { Switch } from '@/components/ui/switch'
import { formatContextLengthBadge } from '@/features/keys/lib/model-vendor-icons'
import { handleServerError } from '@/lib/handle-server-error'
import { createServerError } from '@/lib/server-error-message'

import { enrichMissingModels } from '../../api'
import {
  getCapabilityOptions,
  getMetadataSourceLabel,
  getSyncLocaleOptions,
  getSyncSourceOptions,
} from '../../constants'
import type {
  EnrichMissingResult,
  EnrichPreviewItem,
  MetadataSyncField,
  SyncLocale,
  SyncSource,
} from '../../types'

const FIELD_LABEL_KEYS: Record<MetadataSyncField, string> = {
  description: 'Description',
  icon: 'Icon',
  tags: 'Tags',
  vendor: 'Vendor',
  endpoints: 'Custom endpoints',
  name_rule: 'Match Type',
  status: 'Model square visibility',
  specs: 'Specifications & capabilities',
}

function inferDefaultSyncLocale(lang?: string): SyncLocale {
  const lower = (lang ?? '').toLowerCase()
  if (lower.startsWith('ja')) return 'ja'
  if (lower.startsWith('en')) return 'en'
  return 'zh'
}

type SmartEnrichDialogProps = {
  open: boolean
  onOpenChange: (open: boolean) => void
}

export function SmartEnrichDialog(props: SmartEnrichDialogProps) {
  const { t, i18n } = useTranslation()
  const queryClient = useQueryClient()
  const [source, setSource] = useState<SyncSource>('auto')
  const [locale, setLocale] = useState<SyncLocale>(() =>
    inferDefaultSyncLocale(i18n.resolvedLanguage || i18n.language)
  )
  const [onlyFillEmpty, setOnlyFillEmpty] = useState(true)
  const [preview, setPreview] = useState<EnrichMissingResult | null>(null)
  const [applied, setApplied] = useState<EnrichMissingResult | null>(null)

  const capabilityLabels = useMemo(() => {
    const map = new Map<string, string>()
    for (const opt of getCapabilityOptions(t)) {
      map.set(opt.value, opt.label)
    }
    return map
  }, [t])

  const previewMutation = useMutation({
    onMutate: () => {
      setPreview(null)
      setApplied(null)
    },
    mutationFn: async () => {
      const response = await enrichMissingModels({
        source,
        locale,
        dry_run: true,
        only_fill_empty: onlyFillEmpty,
      })
      if (!response.success || !response.data) {
        throw createServerError(response, t('Failed to preview enrichment'))
      }
      return response.data
    },
    onSuccess: (data) => {
      setPreview(data)
    },
    onError: (error) => handleServerError(error),
  })

  const applyMutation = useMutation({
    mutationFn: async () => {
      const response = await enrichMissingModels({
        source,
        locale,
        dry_run: false,
        only_fill_empty: onlyFillEmpty,
      })
      if (!response.success || !response.data) {
        throw createServerError(response, t('Smart enrichment failed'))
      }
      return response.data
    },
    onSuccess: async (data) => {
      setApplied(data)
      await Promise.all(
        ['models', 'vendors', 'pricing'].map((key) =>
          queryClient.invalidateQueries({ queryKey: [key] })
        )
      )
      toast.success(
        t(
          'Smart enrichment completed: {{created}} created, {{updated}} updated.',
          {
            created: data.created_models.length,
            updated: data.updated_models.length,
          }
        )
      )
    },
    onError: (error) => handleServerError(error),
  })

  const busy = previewMutation.isPending || applyMutation.isPending

  const handleOpenChange = (nextOpen: boolean) => {
    if (busy) return
    if (!nextOpen) {
      setPreview(null)
      setApplied(null)
      previewMutation.reset()
      applyMutation.reset()
    }
    props.onOpenChange(nextOpen)
  }

  const actionableItems = useMemo(
    () =>
      (preview?.items ?? []).filter(
        (item) => item.action === 'create' || item.action === 'update'
      ),
    [preview]
  )
  const displayItems = preview?.items ?? []
  const changeCount =
    (preview?.created_models.length ?? 0) +
    (preview?.updated_models.length ?? 0)

  const renderActionBadge = (item: EnrichPreviewItem) => {
    if (item.action === 'create') {
      return <StatusBadge label={t('Create')} variant='success' size='sm' />
    }
    if (item.action === 'update') {
      return <StatusBadge label={t('Enrich')} variant='info' size='sm' />
    }
    if (item.action === 'unmatched') {
      return (
        <StatusBadge label={t('Unmatched')} variant='warning' size='sm' />
      )
    }
    return <StatusBadge label={t('No changes')} variant='neutral' size='sm' />
  }

  const renderSpecsSummary = (item: EnrichPreviewItem) => {
    const specs = item.values?.specs
    if (!specs) {
      return <span className='text-muted-foreground text-xs'>—</span>
    }
    const ctxBadge = formatContextLengthBadge(specs.context_length)
    const outBadge = formatContextLengthBadge(specs.max_output_tokens)
    const caps = specs.capabilities ?? []
    const visibleCaps = caps.slice(0, 3)
    const extraCaps = caps.length - visibleCaps.length

    return (
      <div className='flex flex-wrap items-center gap-1'>
        {ctxBadge && (
          <Badge variant='secondary' className='font-mono text-[11px]'>
            {ctxBadge}
            {outBadge ? ` / ${outBadge}` : ''}
          </Badge>
        )}
        {specs.parameter_count && (
          <Badge variant='outline' className='font-mono text-[11px]'>
            {specs.parameter_count}
          </Badge>
        )}
        {visibleCaps.map((cap) => (
          <Badge key={cap} variant='outline' className='text-[11px]'>
            {capabilityLabels.get(cap) ?? cap}
          </Badge>
        ))}
        {extraCaps > 0 && (
          <span className='text-muted-foreground text-[11px]'>
            +{extraCaps}
          </span>
        )}
      </div>
    )
  }

  return (
    <Dialog
      open={props.open}
      onOpenChange={handleOpenChange}
      title={t('Smart enrich metadata')}
      description={t(
        'Automatically fill missing channel models and empty specifications by aggregating multiple catalogs with fuzzy matching and offline inference.'
      )}
      contentClassName='sm:max-w-5xl'
      contentHeight='min(72vh, 740px)'
      showCloseButton={!busy}
      footer={
        <>
          <div className='text-muted-foreground mr-auto text-sm'>
            {preview && !applied
              ? t('{{count}} models ready to enrich', { count: changeCount })
              : null}
          </div>
          <Button
            variant='outline'
            disabled={busy}
            onClick={() => handleOpenChange(false)}
          >
            {t('Close')}
          </Button>
          {!applied && (
            <Button
              disabled={busy || !preview || changeCount === 0}
              onClick={() => applyMutation.mutate()}
            >
              <Sparkles className='h-4 w-4' aria-hidden='true' />
              {applyMutation.isPending
                ? t('Applying...')
                : t('Apply enrichment ({{count}})', { count: changeCount })}
            </Button>
          )}
        </>
      }
    >
      <div className='space-y-4'>
        {/* Controls bar */}
        <div className='bg-muted/30 flex flex-wrap items-end justify-between gap-3 rounded-lg border p-3'>
          <div className='flex flex-wrap items-end gap-3'>
            <div className='space-y-1'>
              <Label>{t('Metadata source')}</Label>
              <Select
                value={source}
                disabled={busy}
                items={getSyncSourceOptions(t)}
                onValueChange={(value) => {
                  if (value) {
                    setSource(value as SyncSource)
                    setPreview(null)
                    setApplied(null)
                  }
                }}
              >
                <SelectTrigger
                  className='w-60'
                  aria-label={t('Metadata source')}
                >
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {getSyncSourceOptions(t).map((option) => (
                    <SelectItem key={option.value} value={option.value}>
                      {option.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className='space-y-1'>
              <Label>{t('Metadata language')}</Label>
              <Select
                value={locale}
                disabled={busy}
                items={getSyncLocaleOptions(t)}
                onValueChange={(value) => {
                  if (value) {
                    setLocale(value as SyncLocale)
                    setPreview(null)
                    setApplied(null)
                  }
                }}
              >
                <SelectTrigger
                  className='w-36'
                  aria-label={t('Metadata language')}
                >
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {getSyncLocaleOptions(t).map((option) => (
                    <SelectItem key={option.value} value={option.value}>
                      {option.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className='flex items-center gap-2 pb-1.5'>
              <Switch
                id='smart-enrich-only-empty'
                checked={onlyFillEmpty}
                disabled={busy}
                onCheckedChange={(checked) => {
                  setOnlyFillEmpty(checked)
                  setPreview(null)
                  setApplied(null)
                }}
              />
              <Label
                htmlFor='smart-enrich-only-empty'
                className='cursor-pointer text-sm font-normal'
              >
                {t('Only fill empty fields')}
              </Label>
            </div>
          </div>

          <Button
            variant='default'
            disabled={busy}
            onClick={() => previewMutation.mutate()}
          >
            <Sparkles className='h-4 w-4' aria-hidden='true' />
            {previewMutation.isPending
              ? t('Scanning...')
              : t('Scan & preview')}
          </Button>
        </div>

        {/* Source statuses */}
        {preview?.source_statuses && preview.source_statuses.length > 0 && (
          <div className='flex flex-wrap items-center gap-2 text-xs'>
            <span className='text-muted-foreground font-medium'>
              {t('Data sources')}:
            </span>
            {preview.source_statuses.map((st) => (
              <Badge
                key={st.source}
                variant={st.status === 'ok' ? 'secondary' : 'outline'}
                className={
                  st.status === 'error'
                    ? 'border-warning/50 text-warning gap-1'
                    : 'gap-1'
                }
                title={st.error || undefined}
              >
                {st.status === 'error' && (
                  <AlertTriangle className='h-3 w-3' aria-hidden='true' />
                )}
                <span>{getMetadataSourceLabel(t, st.source)}</span>
                {st.status === 'ok' && st.count > 0 && (
                  <span className='text-muted-foreground font-mono'>
                    ({st.count})
                  </span>
                )}
                {st.status === 'error' && <span>· {t('Failed to load')}</span>}
              </Badge>
            ))}
          </div>
        )}

        {previewMutation.isPending && <LoadingState />}

        {previewMutation.isError && (
          <ErrorState
            description={
              previewMutation.error instanceof Error
                ? previewMutation.error.message
                : t('Failed to preview enrichment')
            }
            onRetry={() => previewMutation.mutate()}
          />
        )}

        {!preview && !previewMutation.isPending && !previewMutation.isError && (
          <EmptyState
            className='min-h-48'
            title={t('Ready to scan site models')}
            description={t(
              'Click "Scan & preview" to detect missing channel models and incomplete metadata fields. Hand-edited fields are preserved when "Only fill empty fields" is enabled.'
            )}
          />
        )}

        {/* Applied summary */}
        {applied && (
          <div
            className='border-success/40 bg-success/5 flex items-start gap-3 rounded-lg border p-4'
            role='status'
          >
            <CheckCircle2
              className='text-success mt-0.5 h-5 w-5 shrink-0'
              aria-hidden='true'
            />
            <div className='space-y-1 text-sm'>
              <p className='font-semibold'>
                {t('Smart enrichment completed')}
              </p>
              <p className='text-muted-foreground'>
                {t(
                  '{{created}} models created, {{updated}} models updated, {{vendors}} vendors created.',
                  {
                    created: applied.created_models.length,
                    updated: applied.updated_models.length,
                    vendors: applied.created_vendors.length,
                  }
                )}
              </p>
            </div>
          </div>
        )}

        {/* Preview KPI cards + table */}
        {preview && !applied && (
          <>
            <div className='grid grid-cols-2 gap-3 sm:grid-cols-4'>
              <div className='rounded-lg border p-3'>
                <div className='text-muted-foreground text-xs'>
                  {t('New models')}
                </div>
                <div className='mt-1 text-xl font-semibold tabular-nums'>
                  {preview.created_models.length}
                </div>
              </div>
              <div className='rounded-lg border p-3'>
                <div className='text-muted-foreground text-xs'>
                  {t('Models to enrich')}
                </div>
                <div className='mt-1 text-xl font-semibold tabular-nums'>
                  {preview.updated_models.length}
                </div>
              </div>
              <div className='rounded-lg border p-3'>
                <div className='text-muted-foreground text-xs'>
                  {t('New vendors')}
                </div>
                <div className='mt-1 text-xl font-semibold tabular-nums'>
                  {preview.created_vendors.length}
                </div>
              </div>
              <div className='rounded-lg border p-3'>
                <div className='text-muted-foreground text-xs'>
                  {t('Unmatched')}
                </div>
                <div className='mt-1 text-xl font-semibold tabular-nums'>
                  {preview.unmatched_models.length}
                </div>
              </div>
            </div>

            {actionableItems.length === 0 && displayItems.length === 0 ? (
              <EmptyState
                className='min-h-40'
                title={t('All models are already enriched')}
                description={t(
                  'No missing models or empty metadata fields were found with the current settings.'
                )}
              />
            ) : (
              <StaticDataTable
                data={displayItems}
                getRowKey={(item) => item.model_name}
                columns={[
                  {
                    id: 'model',
                    header: t('Model'),
                    cell: (item) => (
                      <div className='max-w-60 space-y-0.5'>
                        <div className='font-mono text-sm break-all whitespace-normal'>
                          {item.model_name}
                        </div>
                        {item.matched_from && (
                          <div className='text-muted-foreground font-mono text-[11px] break-all whitespace-normal'>
                            ← {item.matched_from}
                          </div>
                        )}
                      </div>
                    ),
                  },
                  {
                    id: 'action',
                    header: t('Action'),
                    cell: (item) => (
                      <div className='flex flex-wrap items-center gap-1.5'>
                        {renderActionBadge(item)}
                        {item.matched_source && (
                          <Badge variant='outline' className='text-[11px]'>
                            {getMetadataSourceLabel(t, item.matched_source)}
                          </Badge>
                        )}
                      </div>
                    ),
                  },
                  {
                    id: 'specs',
                    header: t('Specifications & capabilities'),
                    cell: (item) => renderSpecsSummary(item),
                  },
                  {
                    id: 'fields',
                    header: t('Fields to fill'),
                    cell: (item) =>
                      item.filled_fields.length > 0 ? (
                        <span className='text-muted-foreground text-xs whitespace-normal'>
                          {item.filled_fields
                            .map((f) => t(FIELD_LABEL_KEYS[f]))
                            .join(', ')}
                        </span>
                      ) : (
                        <span className='text-muted-foreground text-xs'>—</span>
                      ),
                  },
                ]}
              />
            )}
          </>
        )}
      </div>
    </Dialog>
  )
}
