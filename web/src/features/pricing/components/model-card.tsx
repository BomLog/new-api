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
import { ChevronRight } from 'lucide-react'
import {
  memo,
  useCallback,
  useMemo,
  type PointerEvent,
  type ReactNode,
} from 'react'
import { useTranslation } from 'react-i18next'

import { CopyButton } from '@/components/copy-button'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardFooter, CardHeader } from '@/components/ui/card'
import { formatContextLengthBadge } from '@/features/keys/lib/model-vendor-icons'
import { getLobeIcon } from '@/lib/lobe-icon'
import { cn } from '@/lib/utils'
import { useSystemConfigStore } from '@/stores/system-config-store'

import {
  CAPABILITY_PRIORITY_ORDER,
  DEFAULT_TOKEN_UNIT,
  FILTER_ALL,
  getCapabilityFilterLabels,
} from '../constants'
import { useBillingTime } from '../hooks/use-billing-time'
import {
  getCardExamplePrice,
  getDynamicDisplayGroupRatio,
  getDynamicPriceUnitLabelKey,
  getDynamicPricingSummary,
  isUnconfiguredTaskUsageModel,
} from '../lib/dynamic-price'
import { parseTags } from '../lib/filters'
import { isTokenBasedModel } from '../lib/model-helpers'
import { withBasePricing } from '../lib/plugin-pricing'
import { formatPrice, formatRequestPrice } from '../lib/price'
import { taskPriceLabel, taskUsageUnitLabel } from '../lib/task-price-display'
import type {
  ModelCapability,
  PricingModel,
  PriceType,
  TokenUnit,
} from '../types'
import { ModelBillingModeBadge } from './model-billing-mode-badge'
import { ModelPerfBadge, type ModelPerfBadgeData } from './model-perf-badge'

export interface ModelCardProps {
  model: PricingModel
  onClick: (modelName: string) => void
  priceRate?: number
  usdExchangeRate?: number
  tokenUnit?: TokenUnit
  showRechargePrice?: boolean
  selectedGroup?: string
  perf?: ModelPerfBadgeData
}

function getCapabilityPillClass(cap: ModelCapability): string {
  switch (cap) {
    case 'reasoning':
      return 'border-violet-500/25 bg-violet-500/10 text-violet-700 dark:text-violet-300'
    case 'vision':
      return 'border-indigo-500/25 bg-indigo-500/10 text-indigo-700 dark:text-indigo-300'
    case 'tools':
    case 'function_calling':
      return 'border-emerald-500/25 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
    case 'web_search':
      return 'border-amber-500/25 bg-amber-500/10 text-amber-700 dark:text-amber-300'
    case 'caching':
      return 'border-cyan-500/25 bg-cyan-500/10 text-cyan-700 dark:text-cyan-300'
    case 'structured_output':
    case 'json_mode':
      return 'border-teal-500/25 bg-teal-500/10 text-teal-700 dark:text-teal-300'
    case 'code_interpreter':
    case 'embeddings':
      return 'border-rose-500/25 bg-rose-500/10 text-rose-700 dark:text-rose-300'
    default:
      return 'border-border/70 bg-muted/50 text-muted-foreground'
  }
}

export const ModelCard = memo(function ModelCard(props: ModelCardProps) {
  const { t, i18n } = useTranslation()
  const tokenUnit = props.tokenUnit ?? DEFAULT_TOKEN_UNIT
  const priceRate = props.priceRate ?? 1
  const usdExchangeRate = props.usdExchangeRate ?? 1
  const showRechargePrice = props.showRechargePrice ?? false
  // Prices summarise the model-level price when ordinary requests pay it.
  const model = useMemo(
    () => withBasePricing(props.model, props.selectedGroup),
    [props.model, props.selectedGroup]
  )
  const isTokenBased = isTokenBasedModel(model)
  const tokenUnitLabel = tokenUnit === 'K' ? '1K' : '1M'
  const tags = parseTags(props.model.tags)
  const rawGroups = props.model.enable_groups || []
  const groups =
    props.selectedGroup &&
    props.selectedGroup !== 'all' &&
    rawGroups.includes(props.selectedGroup)
      ? [
          props.selectedGroup,
          ...rawGroups.filter((group) => group !== props.selectedGroup),
        ]
      : rawGroups
  const endpoints = props.model.supported_endpoint_types || []
  const contextBadge = formatContextLengthBadge(props.model.context_length)
  const maxOutputBadge = formatContextLengthBadge(props.model.max_output_tokens)
  const capabilityLabels = getCapabilityFilterLabels(t)
  const orderedCapabilities = useMemo(() => {
    const caps = props.model.capabilities ?? []
    if (caps.length === 0) return []
    const set = new Set(caps)
    const prioritized = CAPABILITY_PRIORITY_ORDER.filter((cap) => set.has(cap))
    // Deduplicate overlapping aliases on compact cards so higher-signal
    // capabilities (web search, code interpreter, caching, structured output)
    // are not crowded out by redundant synonym pairs.
    const compact = prioritized.filter((cap) => {
      if (cap === 'tools' && set.has('function_calling')) return false
      if (cap === 'json_mode' && set.has('structured_output')) return false
      return true
    })
    const highSignal = compact.filter(
      (cap) => cap !== 'streaming' && cap !== 'system_prompt'
    )
    return highSignal.length > 0 ? highSignal : compact
  }, [props.model.capabilities])
  const visibleCapabilities = orderedCapabilities.slice(0, 4)
  const hiddenCapabilityCount =
    orderedCapabilities.length - visibleCapabilities.length
  const hasCardSpecs = Boolean(
    contextBadge ||
    props.model.parameter_count ||
    visibleCapabilities.length > 0
  )
  const modelIconKey = props.model.icon || props.model.vendor_icon
  const modelIcon = modelIconKey ? getLobeIcon(modelIconKey, 26) : null
  const initial = props.model.model_name?.charAt(0).toUpperCase() || '?'
  const isUnconfiguredTaskUsage = isUnconfiguredTaskUsageModel(model)
  const billingTime = useBillingTime(model.billing_expr)
  const currency = useSystemConfigStore((state) => state.config.currency)
  const dynamicPriceOptions = useMemo(
    () => ({
      now: billingTime === undefined ? undefined : new Date(billingTime),
      tokenUnit,
      showRechargePrice,
      priceRate,
      usdExchangeRate,
      useProviderGroups:
        !props.selectedGroup || props.selectedGroup === FILTER_ALL,
      groupRatioMultiplier: getDynamicDisplayGroupRatio(
        model,
        props.selectedGroup
      ),
    }),
    [
      model,
      props.selectedGroup,
      billingTime,
      tokenUnit,
      showRechargePrice,
      priceRate,
      usdExchangeRate,
    ]
  )
  const dynamicSummary = useMemo(
    () => getDynamicPricingSummary(model, dynamicPriceOptions),
    // Currency is read indirectly by the price formatter.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [model, dynamicPriceOptions, currency]
  )
  const cardExamplePrice = useMemo(
    () => getCardExamplePrice(model, dynamicPriceOptions),
    // Currency is read indirectly by the price formatter.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [model, dynamicPriceOptions, currency]
  )
  let priceSummary: ReactNode
  if (dynamicSummary) {
    const cacheReadEntries = dynamicSummary.secondaryEntries.filter(
      (entry) => entry.field === 'cacheReadPrice' && entry.unit === 'token'
    )
    if (dynamicSummary.isSpecialExpression) {
      priceSummary = (
        <div className='col-span-full min-w-0'>
          <span className='text-warning text-xs font-medium'>
            {t('Special billing expression')}
          </span>
          <code className='text-muted-foreground mt-1 line-clamp-2 block font-mono text-xs break-all'>
            {dynamicSummary.rawExpression}
          </code>
        </div>
      )
    } else if (
      dynamicSummary.primaryEntries.length > 0 ||
      cacheReadEntries.length > 0
    ) {
      priceSummary = (
        <>
          {[
            dynamicSummary.primaryEntries.slice(
              0,
              dynamicSummary.providerCount ? 2 : undefined
            ),
            cacheReadEntries,
          ]
            .flat()
            .map((entry) => {
              const unitLabelKey = getDynamicPriceUnitLabelKey(entry)
              const unitLabel = taskUsageUnitLabel(
                entry,
                i18n.language,
                unitLabelKey ? t(unitLabelKey) : tokenUnitLabel
              )
              let label: ReactNode = null
              if (entry.labelKind !== 'schema') {
                label = t(entry.shortLabel)
              } else {
                label = taskPriceLabel(
                  entry.description,
                  entry.shortLabel,
                  i18n.language
                )
              }
              return (
                <div
                  key={entry.key}
                  className={cn(
                    'flex min-w-0 flex-col gap-0.5',
                    dynamicSummary.isTaskUsage && 'col-span-full'
                  )}
                >
                  {label && (
                    <span className='text-muted-foreground text-[11px] font-medium break-words whitespace-normal'>
                      {label}
                    </span>
                  )}
                  <span className='text-foreground flex flex-wrap items-baseline gap-x-1 font-mono text-[15px] font-semibold tracking-tight tabular-nums'>
                    <span>{entry.formattedRange ?? entry.formatted}</span>
                    <span className='text-muted-foreground text-[11px] font-normal whitespace-nowrap'>
                      {' '}
                      / {unitLabel}
                    </span>
                  </span>
                </div>
              )
            })}
          {dynamicSummary.isTimePricing && (
            <span className='text-muted-foreground col-span-full text-[11px]'>
              {t('Current period price')}
            </span>
          )}
          {dynamicSummary.isMixedBilling && (
            <span className='text-muted-foreground col-span-full text-[11px]'>
              {t('Token or per-call pricing')}
            </span>
          )}
          {cardExamplePrice && (
            <span className='text-muted-foreground col-span-full text-[11px] break-words'>
              {cardExamplePrice.label} ≈ {cardExamplePrice.formatted}
            </span>
          )}
          {dynamicSummary.isTaskUsage &&
            dynamicSummary.tierCount > 1 &&
            dynamicSummary.tier?.label &&
            !dynamicSummary.primaryEntries.some(
              (entry) => entry.formattedRange
            ) && (
              <span className='text-muted-foreground col-span-full text-[11px] break-words'>
                ({dynamicSummary.tier.label})
              </span>
            )}
        </>
      )
    } else {
      priceSummary = (
        <span className='text-muted-foreground col-span-full text-xs'>
          {dynamicSummary.hasUnconfiguredProviders
            ? t('Usage-based billing · price not configured')
            : t('Dynamic Pricing')}
        </span>
      )
    }
  } else if (isUnconfiguredTaskUsage) {
    priceSummary = (
      <span className='text-muted-foreground col-span-full text-xs'>
        {model.price_unavailable
          ? t('No available price')
          : t('Usage-based billing · price not configured')}
      </span>
    )
  } else if (isTokenBased) {
    const prices: { type: PriceType; label: string }[] = [
      { type: 'input', label: t('Input') },
      { type: 'output', label: t('Output') },
      ...(model.cache_ratio != null
        ? [{ type: 'cache' as const, label: t('Cached') }]
        : []),
    ]
    priceSummary = prices.map((price) => (
      <div key={price.type} className='flex min-w-0 flex-col gap-0.5'>
        <span className='text-muted-foreground text-[11px] font-medium'>
          {price.label}
        </span>
        <span className='text-foreground font-mono text-[15px] font-semibold tracking-tight tabular-nums'>
          {formatPrice(
            model,
            price.type,
            tokenUnit,
            showRechargePrice,
            priceRate,
            usdExchangeRate,
            props.selectedGroup
          )}
          <span className='text-muted-foreground text-[11px] font-normal'>
            {' '}
            / {tokenUnitLabel}
          </span>
        </span>
      </div>
    ))
  } else {
    priceSummary = (
      <div className='col-span-full flex min-w-0 flex-col gap-0.5'>
        <span className='text-foreground font-mono text-[15px] font-semibold tracking-tight tabular-nums'>
          {formatRequestPrice(
            model,
            showRechargePrice,
            priceRate,
            usdExchangeRate,
            props.selectedGroup
          )}
          <span className='text-muted-foreground text-[11px] font-normal'>
            {' '}
            / {t('request')}
          </span>
        </span>
      </div>
    )
  }

  const handlePointerMove = useCallback(
    (event: PointerEvent<HTMLDivElement>) => {
      const rect = event.currentTarget.getBoundingClientRect()
      event.currentTarget.style.setProperty(
        '--card-x',
        `${event.clientX - rect.left}px`
      )
      event.currentTarget.style.setProperty(
        '--card-y',
        `${event.clientY - rect.top}px`
      )
    },
    []
  )

  const priceAnimKey = `${props.selectedGroup ?? 'all'}-${tokenUnit}-${showRechargePrice ? 'r' : 's'}`

  return (
    <Card
      data-card-hover='false'
      onPointerMove={handlePointerMove}
      className='group border-border/70 hover:border-primary/35 hover:shadow-primary/[0.06] relative h-full min-w-0 gap-3 overflow-hidden rounded-2xl shadow-2xs transition-all duration-300 ease-out hover:-translate-y-1 hover:shadow-lg'
    >
      {/* Cursor-Tracking Radial Spotlight */}
      <div
        aria-hidden
        className='pricing-card-spotlight pointer-events-none absolute inset-0 opacity-0 transition-opacity duration-300 group-hover:opacity-100'
      />
      {/* Subtle Top Hover Accent Hairline */}
      <div
        aria-hidden
        className='via-primary/60 pointer-events-none absolute inset-x-0 top-0 h-[2px] origin-center scale-x-0 bg-gradient-to-r from-transparent to-transparent opacity-0 transition-all duration-300 ease-out group-hover:scale-x-100 group-hover:opacity-100'
      />

      <CardHeader className='relative z-10 flex flex-row items-start gap-3 pb-0'>
        <div
          aria-hidden
          className='border-border/65 from-muted/75 to-muted/25 group-hover:border-primary/30 flex size-11 shrink-0 items-center justify-center rounded-xl border bg-gradient-to-br shadow-2xs transition-all duration-300 ease-out group-hover:scale-105 group-hover:-rotate-2 group-hover:shadow-sm'
        >
          {modelIcon || (
            <span className='text-muted-foreground text-sm font-bold'>
              {initial}
            </span>
          )}
        </div>
        <div className='min-w-0 flex-1'>
          <h3
            className='text-foreground group-hover:text-primary line-clamp-2 font-mono text-[15px] leading-snug font-semibold tracking-tight [overflow-wrap:anywhere] transition-colors duration-200'
            title={props.model.model_name}
          >
            {props.model.model_name}
          </h3>
          {props.model.vendor_name && (
            <p
              className='text-muted-foreground mt-0.5 truncate text-xs font-medium'
              title={props.model.vendor_name}
            >
              {props.model.vendor_name}
            </p>
          )}
        </div>
        <CopyButton
          value={props.model.model_name}
          tooltip={t('Copy model name')}
          className='hover:bg-muted/80 size-7 rounded-lg opacity-70 transition-opacity duration-200 group-hover:opacity-100 focus-visible:opacity-100'
          iconClassName='size-3.5'
        />
      </CardHeader>

      <CardContent className='relative z-10 flex flex-1 flex-col gap-3'>
        <div className='flex min-w-0 flex-col gap-2'>
          <p className='text-muted-foreground/90 line-clamp-2 text-[13px] leading-relaxed break-words'>
            {props.model.description || t('No description available.')}
          </p>

          {hasCardSpecs && (
            <div
              role='group'
              aria-label={t('Specifications & capabilities')}
              className='flex flex-wrap items-center gap-1.5'
            >
              {contextBadge && (
                <Badge
                  variant='outline'
                  className='h-5 rounded-md border-sky-500/25 bg-sky-500/10 px-1.5 font-mono text-[11px] font-medium text-sky-700 dark:text-sky-300'
                  title={
                    maxOutputBadge
                      ? `${t('Context length')}: ${contextBadge} · ${t('Max output tokens')}: ${maxOutputBadge}`
                      : `${t('Context length')}: ${contextBadge}`
                  }
                >
                  {contextBadge}
                </Badge>
              )}
              {props.model.parameter_count && (
                <Badge
                  variant='outline'
                  className='border-border/70 bg-muted/60 text-foreground/80 h-5 rounded-md px-1.5 font-mono text-[11px] font-medium'
                >
                  {props.model.parameter_count}
                </Badge>
              )}
              {visibleCapabilities.map((cap) => (
                <Badge
                  key={cap}
                  variant='outline'
                  className={cn(
                    'h-5 rounded-md px-1.5 text-[11px] font-medium',
                    getCapabilityPillClass(cap)
                  )}
                >
                  {capabilityLabels[cap] ?? cap}
                </Badge>
              ))}
              {hiddenCapabilityCount > 0 && (
                <span
                  className='border-border/60 bg-muted/50 text-muted-foreground inline-flex h-5 items-center rounded-md border px-1.5 font-mono text-[10px]'
                  title={orderedCapabilities
                    .slice(4)
                    .map((cap) => capabilityLabels[cap] ?? cap)
                    .join(', ')}
                >
                  +{hiddenCapabilityCount}
                </span>
              )}
            </div>
          )}

          {tags.length > 0 && (
            <div
              role='group'
              aria-label={t('Tags')}
              className='text-muted-foreground flex min-w-0 items-baseline gap-1.5 text-xs'
            >
              <span className='text-muted-foreground/75 shrink-0 text-[11px]'>
                {t('Tags')}
              </span>
              <span className='truncate' title={tags.join(', ')}>
                {tags.slice(0, 2).join(', ')}
              </span>
              {tags.length > 2 && (
                <span
                  className='text-muted-foreground/80 shrink-0 font-mono text-[11px]'
                  title={tags.slice(2).join(', ')}
                >
                  +{tags.length - 2}
                </span>
              )}
            </div>
          )}
        </div>

        {/* Dedicated Recessed Pricing Surface */}
        <div
          role='group'
          aria-label={t('Pricing')}
          className='border-border/55 bg-muted/30 group-hover:border-primary/20 group-hover:bg-muted/40 dark:bg-muted/20 mt-auto flex min-w-0 flex-col gap-2 rounded-xl border p-3 transition-colors duration-200'
        >
          <div className='flex flex-wrap items-center justify-between gap-1.5'>
            <ModelBillingModeBadge model={model} appearance='caption' />
            {dynamicSummary?.providerCount && (
              <span className='text-muted-foreground text-[11px] break-words'>
                {t('{{count}} providers', {
                  count: dynamicSummary.providerCount,
                })}
                {dynamicSummary.hasUnconfiguredProviders &&
                  ` · ${t('Not configured for some providers')}`}
              </span>
            )}
          </div>
          <div
            key={priceAnimKey}
            className='pricing-price-swap grid grid-cols-[repeat(auto-fit,minmax(88px,1fr))] gap-x-3 gap-y-2'
          >
            {priceSummary}
          </div>
        </div>

        {(groups.length > 0 || endpoints.length > 0) && (
          <dl
            className={cn(
              'grid min-w-0 grid-cols-2 gap-3 text-xs',
              (groups.length === 0 || endpoints.length === 0) && 'grid-cols-1'
            )}
          >
            {groups.length > 0 && (
              <div className='flex min-w-0 items-baseline gap-1.5'>
                <dt className='text-muted-foreground/80 shrink-0 text-[11px]'>
                  {t('Groups')}
                </dt>
                <dd className='flex min-w-0 items-baseline gap-1'>
                  <span
                    className='bg-muted/60 text-foreground/85 truncate rounded px-1.5 py-0.5 font-mono text-[11px]'
                    title={groups.join(', ')}
                  >
                    {groups[0]}
                  </span>
                  {groups.length > 1 && (
                    <span
                      className='text-muted-foreground shrink-0 font-mono text-[11px]'
                      title={groups.slice(1).join(', ')}
                    >
                      +{groups.length - 1}
                    </span>
                  )}
                </dd>
              </div>
            )}
            {endpoints.length > 0 && (
              <div className='flex min-w-0 items-baseline gap-1.5'>
                <dt className='text-muted-foreground/80 shrink-0 text-[11px]'>
                  {t('Endpoints')}
                </dt>
                <dd className='flex min-w-0 items-baseline gap-1'>
                  <span
                    className='text-foreground/80 truncate font-mono text-[11px]'
                    title={endpoints.join(', ')}
                  >
                    {endpoints.slice(0, 2).join(', ')}
                  </span>
                  {endpoints.length > 2 && (
                    <span
                      className='text-muted-foreground shrink-0 font-mono text-[11px]'
                      title={endpoints.slice(2).join(', ')}
                    >
                      +{endpoints.length - 2}
                    </span>
                  )}
                </dd>
              </div>
            )}
          </dl>
        )}
      </CardContent>

      <CardFooter className='relative z-10 mt-auto border-0 bg-transparent pt-0'>
        <ModelPerfBadge
          perf={props.perf}
          className='border-border/55 border-t pt-2.5'
        >
          <Button
            variant='ghost'
            size='sm'
            className='text-muted-foreground group-hover:bg-primary/10 group-hover:text-primary h-7 gap-1 rounded-lg px-2.5 text-xs font-medium transition-all duration-200'
            onClick={() => props.onClick(props.model.model_name || '')}
          >
            {t('Details')}
            <ChevronRight
              aria-hidden
              className='size-3.5 transition-transform duration-200 group-hover:translate-x-1'
            />
          </Button>
        </ModelPerfBadge>
      </CardFooter>
    </Card>
  )
})
