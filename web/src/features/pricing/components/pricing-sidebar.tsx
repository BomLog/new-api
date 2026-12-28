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
  Building2,
  Check,
  ChevronDown,
  ChevronUp,
  Coins,
  Hash,
  Layers,
  Maximize2,
  Plug,
  RotateCcw,
  Search,
  SlidersHorizontal,
  Sparkles,
  Tag,
  X,
} from 'lucide-react'
import {
  memo,
  useMemo,
  useState,
  type ComponentType,
  type ReactNode,
} from 'react'
import { useTranslation } from 'react-i18next'

import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '@/components/ui/collapsible'
import { Input } from '@/components/ui/input'
import { getLobeIcon } from '@/lib/lobe-icon'
import { cn } from '@/lib/utils'

import {
  CAPABILITY_PRIORITY_ORDER,
  CONTEXT_LENGTH_FILTERS,
  CONTEXT_LENGTH_THRESHOLDS,
  ENDPOINT_TYPES,
  FILTER_ALL,
  QUOTA_TYPES,
  getCapabilityFilterLabels,
  getContextLengthFilterLabels,
  getEndpointTypeLabels,
  getQuotaTypeLabels,
} from '../constants'
import { filterByGroup, getModelQuotaType, parseTags } from '../lib/filters'
import {
  formatGroupRatio,
  getGroupRatioBadgeClass,
  getGroupRatioDotClass,
  sortGroupsForDisplay,
} from '../lib/group-display'
import type { ModelCapability, PricingModel, PricingVendor } from '../types'

type FilterOption = {
  value: string
  label: string
  count?: number
  suffix?: string
  ratio?: number
  description?: string
  searchText?: string
  icon?: ReactNode
  dotClass?: string
}

type FilterSectionLayout = 'list' | 'grid2' | 'pills' | 'groupList'

type FilterSectionProps = {
  title: string
  icon: ComponentType<{ className?: string }>
  iconClassName?: string
  value: string
  allValue?: string
  layout: FilterSectionLayout
  options: FilterOption[]
  onChange: (value: string) => void
  totalCount?: number
  maxVisible?: number
  searchThreshold?: number
  searchPlaceholder?: string
  emptySearchText?: string
  footer?: ReactNode
}

export interface PricingSidebarProps {
  quotaTypeFilter: string
  endpointTypeFilter: string
  vendorFilter: string
  groupFilter: string
  tagFilter: string
  capabilityFilter?: string
  minContextFilter?: string
  onQuotaTypeChange: (value: string) => void
  onEndpointTypeChange: (value: string) => void
  onVendorChange: (value: string) => void
  onGroupChange: (value: string) => void
  onTagChange: (value: string) => void
  onCapabilityChange?: (value: string) => void
  onMinContextChange?: (value: string) => void
  vendors: PricingVendor[]
  groups: string[]
  groupRatios?: Record<string, number>
  groupDescriptions?: Record<string, string>
  tags: string[]
  capabilities?: ModelCapability[]
  models: PricingModel[]
  hasActiveFilters: boolean
  onClearFilters: () => void
  className?: string
}

function getCapabilityDotClass(cap: ModelCapability): string {
  switch (cap) {
    case 'reasoning':
      return 'bg-violet-500'
    case 'vision':
      return 'bg-indigo-500'
    case 'tools':
    case 'function_calling':
      return 'bg-emerald-500'
    case 'web_search':
      return 'bg-amber-500'
    case 'caching':
      return 'bg-cyan-500'
    case 'structured_output':
    case 'json_mode':
      return 'bg-teal-500'
    case 'code_interpreter':
    case 'embeddings':
      return 'bg-rose-500'
    default:
      return 'bg-muted-foreground/50'
  }
}

function renderSidebarItemIndicator(option: FilterOption, active: boolean) {
  if (option.icon) {
    return (
      <span
        aria-hidden
        className={cn(
          'flex size-5 shrink-0 items-center justify-center rounded-md border transition-colors',
          active
            ? 'border-primary/25 bg-background shadow-2xs'
            : 'border-border/55 bg-muted/45 group-hover/item:bg-background'
        )}
      >
        {option.icon}
      </span>
    )
  }
  if (option.dotClass) {
    return (
      <span
        aria-hidden
        className={cn('size-2 shrink-0 rounded-full', option.dotClass)}
      />
    )
  }
  return (
    <span
      aria-hidden
      className={cn(
        'flex size-4 shrink-0 items-center justify-center rounded-full border transition-colors',
        active
          ? 'border-primary bg-primary text-primary-foreground'
          : 'border-border/75 bg-background/60'
      )}
    >
      {active && <Check className='size-2.5 stroke-[3]' />}
    </span>
  )
}

function getSidebarBadgeClass(active: boolean, option: FilterOption): string {
  if (option.suffix) {
    return getGroupRatioBadgeClass(active, option.ratio)
  }
  if (active) {
    return 'bg-primary/15 text-primary font-semibold'
  }
  return 'bg-muted/80 text-muted-foreground'
}

function formatGroupChipTooltip(option: FilterOption): string {
  const parts = [option.label]
  if (option.suffix) parts.push(`(${option.suffix})`)
  if (option.description && option.description !== option.label) {
    parts.push(`· ${option.description}`)
  }
  return parts.join(' ')
}

function SidebarListItem(props: {
  option: FilterOption
  active: boolean
  onClick: () => void
}) {
  const badgeText = props.option.suffix ?? props.option.count

  return (
    <button
      type='button'
      onClick={props.onClick}
      aria-pressed={props.active}
      title={props.option.label}
      className={cn(
        'group/item relative flex w-full min-w-0 items-center justify-between gap-2 rounded-xl border px-2.5 py-1.5 text-left text-xs transition-all',
        props.active
          ? 'border-primary/35 bg-primary/10 text-primary font-medium shadow-2xs'
          : 'border-transparent bg-transparent text-foreground/85 hover:border-border/60 hover:bg-muted/55 hover:text-foreground'
      )}
    >
      <span className='flex min-w-0 flex-1 items-center gap-2 transition-transform duration-150 group-hover/item:translate-x-0.5'>
        {renderSidebarItemIndicator(props.option, props.active)}
        <span className='truncate'>{props.option.label}</span>
      </span>

      {badgeText != null && (
        <span
          className={cn(
            'shrink-0 rounded-md px-1.5 py-0.5 font-mono text-[11px] leading-none tabular-nums transition-colors',
            getSidebarBadgeClass(props.active, props.option)
          )}
        >
          {badgeText}
        </span>
      )}
    </button>
  )
}

function SidebarGroupRow(props: {
  option: FilterOption
  active: boolean
  onClick: () => void
}) {
  return (
    <button
      type='button'
      onClick={props.onClick}
      aria-pressed={props.active}
      title={formatGroupChipTooltip(props.option)}
      className={cn(
        'group/item flex w-full min-w-0 items-center justify-between gap-2 rounded-lg border px-2 py-1 text-left text-xs transition-all',
        props.active
          ? 'border-primary/40 bg-primary/10 text-primary font-medium shadow-2xs'
          : 'border-transparent bg-transparent text-foreground/85 hover:border-border/60 hover:bg-muted/55 hover:text-foreground'
      )}
    >
      <span className='flex min-w-0 flex-1 items-center gap-2 transition-transform duration-150 group-hover/item:translate-x-0.5'>
        <span
          aria-hidden
          className={cn(
            'size-1.5 shrink-0 rounded-full transition-transform duration-200 group-hover/item:scale-125',
            getGroupRatioDotClass(props.active, props.option.ratio)
          )}
        />
        <span className='truncate'>{props.option.label}</span>
      </span>

      <span className='flex shrink-0 items-center gap-1.5'>
        {props.option.suffix && (
          <span
            className={cn(
              'rounded px-1.5 py-0.5 font-mono text-[10px] leading-none tabular-nums transition-colors',
              getGroupRatioBadgeClass(props.active, props.option.ratio)
            )}
          >
            {props.option.suffix}
          </span>
        )}
        {props.option.count != null && props.option.count > 0 && (
          <span
            className={cn(
              'min-w-[1.25rem] text-right font-mono text-[10px] leading-none tabular-nums',
              props.active
                ? 'text-primary/80 font-medium'
                : 'text-muted-foreground/75'
            )}
          >
            {props.option.count}
          </span>
        )}
      </span>
    </button>
  )
}

function SidebarGridItem(props: {
  option: FilterOption
  active: boolean
  fullWidth?: boolean
  onClick: () => void
}) {
  const badgeText = props.option.suffix ?? props.option.count

  return (
    <button
      type='button'
      onClick={props.onClick}
      aria-pressed={props.active}
      title={props.option.label}
      className={cn(
        'flex min-w-0 items-center justify-between gap-1.5 rounded-xl border px-2.5 py-1.5 text-left text-xs transition-all',
        props.fullWidth && 'col-span-2',
        props.active
          ? 'border-primary/35 bg-primary/10 text-primary font-medium shadow-2xs'
          : 'border-border/55 bg-background/65 text-foreground/85 hover:border-border hover:bg-muted/60 hover:text-foreground'
      )}
    >
      <span className='flex min-w-0 items-center gap-1.5'>
        {props.option.dotClass && (
          <span
            aria-hidden
            className={cn(
              'size-1.5 shrink-0 rounded-full',
              props.option.dotClass
            )}
          />
        )}
        <span className='truncate'>{props.option.label}</span>
      </span>
      {badgeText != null && (
        <span
          className={cn(
            'shrink-0 font-mono text-[11px] leading-none tabular-nums',
            props.active
              ? 'text-primary font-semibold'
              : 'text-muted-foreground'
          )}
        >
          {badgeText}
        </span>
      )}
    </button>
  )
}

function SidebarTagPill(props: {
  option: FilterOption
  active: boolean
  showHash?: boolean
  onClick: () => void
}) {
  const badgeText = props.option.suffix ?? props.option.count

  return (
    <button
      type='button'
      onClick={props.onClick}
      aria-pressed={props.active}
      title={props.option.label}
      className={cn(
        'inline-flex max-w-full items-center gap-1 rounded-full border px-2.5 py-1 text-xs transition-all',
        props.active
          ? 'border-primary/40 bg-primary/12 text-primary font-medium shadow-2xs'
          : 'border-border/65 bg-background/70 text-foreground/80 hover:border-border hover:bg-muted/65 hover:text-foreground'
      )}
    >
      {props.showHash && (
        <Hash
          aria-hidden
          className={cn(
            'size-3 shrink-0',
            props.active ? 'text-primary/80' : 'text-muted-foreground/60'
          )}
        />
      )}
      <span className='truncate'>{props.option.label}</span>
      {badgeText != null && (
        <span
          className={cn(
            'ml-0.5 rounded-full px-1.5 py-0.5 font-mono text-[10px] leading-none tabular-nums',
            props.active
              ? 'bg-primary/15 text-primary'
              : 'bg-muted/90 text-muted-foreground'
          )}
        >
          {badgeText}
        </span>
      )}
    </button>
  )
}

function buildVisibleOptions(
  options: FilterOption[],
  activeValue: string,
  maxVisible: number | undefined,
  expanded: boolean
): FilterOption[] {
  if (expanded || maxVisible == null || options.length <= maxVisible) {
    return options
  }
  const initialSlice = options.slice(0, maxVisible)
  const activeOption = options.find((opt) => opt.value === activeValue)
  if (
    activeOption &&
    !initialSlice.some((opt) => opt.value === activeOption.value)
  ) {
    return [activeOption, ...options.slice(0, Math.max(0, maxVisible - 1))]
  }
  return initialSlice
}

function FilterSection(props: FilterSectionProps) {
  const { t } = useTranslation()
  const [searchQuery, setSearchQuery] = useState('')
  const [expanded, setExpanded] = useState(false)

  const defaultAll = props.allValue ?? FILTER_ALL
  const hasSelection = props.value !== defaultAll
  const SectionIcon = props.icon

  const hasAllOption = props.options[0]?.value === defaultAll
  const allOption = hasAllOption ? props.options[0] : undefined
  const itemOptions = hasAllOption ? props.options.slice(1) : props.options

  const showSearch =
    props.searchThreshold != null && itemOptions.length > props.searchThreshold
  const normalizedQuery = searchQuery.trim().toLowerCase()

  const filteredItems = useMemo(() => {
    if (!normalizedQuery) return itemOptions
    return itemOptions.filter((option) => {
      const haystack = [
        option.label,
        option.description ?? '',
        option.suffix ?? '',
        option.searchText ?? '',
      ]
        .join(' ')
        .toLowerCase()
      return haystack.includes(normalizedQuery)
    })
  }, [itemOptions, normalizedQuery])

  const isSearching = normalizedQuery.length > 0
  const visibleItems = isSearching
    ? filteredItems
    : buildVisibleOptions(
        filteredItems,
        props.value,
        props.maxVisible,
        expanded
      )
  const canToggleExpand =
    !isSearching &&
    props.maxVisible != null &&
    itemOptions.length > props.maxVisible
  const useScrollTray =
    (expanded || isSearching) &&
    props.maxVisible != null &&
    visibleItems.length > props.maxVisible

  const renderSearchBar = () => {
    if (!showSearch) return null
    return (
      <div className='relative mb-2'>
        <Search
          aria-hidden
          className='text-muted-foreground/70 pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2'
        />
        <Input
          type='text'
          value={searchQuery}
          onChange={(event) => setSearchQuery(event.target.value)}
          placeholder={props.searchPlaceholder ?? t('Search...')}
          aria-label={props.searchPlaceholder ?? t('Search...')}
          className='border-border/60 bg-muted/30 placeholder:text-muted-foreground/70 h-7.5 rounded-lg pr-7 pl-8 text-xs md:text-xs'
        />
        {searchQuery && (
          <button
            type='button'
            onClick={() => setSearchQuery('')}
            aria-label={t('Clear search')}
            className='text-muted-foreground hover:text-foreground absolute top-1/2 right-1.5 flex size-5 -translate-y-1/2 items-center justify-center rounded-md transition-colors'
          >
            <X className='size-3' />
          </button>
        )}
      </div>
    )
  }

  const renderExpandToggle = () => {
    if (!canToggleExpand) return null
    return (
      <button
        type='button'
        onClick={() => setExpanded((prev) => !prev)}
        aria-expanded={expanded}
        className='text-muted-foreground hover:bg-muted/60 hover:text-foreground mt-1.5 flex h-7 w-full items-center justify-center gap-1 rounded-lg text-[11px] font-medium transition-colors'
      >
        {expanded ? (
          <>
            <span>{t('Show less')}</span>
            <ChevronUp aria-hidden className='size-3.5' />
          </>
        ) : (
          <>
            <span>
              {t('Show all ({{count}})', { count: itemOptions.length })}
            </span>
            <ChevronDown aria-hidden className='size-3.5' />
          </>
        )}
      </button>
    )
  }

  const renderEmptyNotice = () => (
    <p className='text-muted-foreground py-3 text-center text-[11px]'>
      {props.emptySearchText ?? t('No matching items')}
    </p>
  )

  return (
    <Collapsible
      defaultOpen
      className='border-border/55 border-b pb-3.5 last:border-b-0 last:pb-0'
    >
      <CollapsibleTrigger className='group flex w-full items-center justify-between py-2.5 text-left'>
        <span className='flex min-w-0 items-center gap-2'>
          <SectionIcon
            aria-hidden
            className={cn(
              'text-muted-foreground size-3.5 shrink-0',
              props.iconClassName
            )}
          />
          <span className='text-foreground truncate text-xs font-semibold tracking-wide'>
            {props.title}
          </span>
          {props.totalCount != null && props.totalCount > 0 && (
            <span className='bg-muted/80 text-muted-foreground rounded-full px-1.5 py-0.5 font-mono text-[10px] leading-none tabular-nums'>
              {props.totalCount}
            </span>
          )}
          {hasSelection && (
            <span aria-hidden className='bg-primary size-1.5 rounded-full' />
          )}
        </span>
        <ChevronDown className='text-muted-foreground/80 size-3.5 shrink-0 transition-transform group-data-[panel-open]:rotate-180' />
      </CollapsibleTrigger>

      <CollapsibleContent>
        {props.layout === 'groupList' && (
          <div className='pt-0.5'>
            {allOption && (
              <div className={cn(showSearch ? 'mb-2' : 'mb-1')}>
                <SidebarListItem
                  option={allOption}
                  active={props.value === allOption.value}
                  onClick={() => props.onChange(allOption.value)}
                />
              </div>
            )}
            {renderSearchBar()}
            {visibleItems.length === 0 ? (
              renderEmptyNotice()
            ) : (
              <div
                className={cn(
                  'space-y-0.5',
                  useScrollTray &&
                    'hover-scrollbar border-border/50 bg-muted/15 max-h-[216px] overflow-y-auto rounded-xl border p-1'
                )}
              >
                {visibleItems.map((option) => (
                  <SidebarGroupRow
                    key={option.value}
                    option={option}
                    active={props.value === option.value}
                    onClick={() => props.onChange(option.value)}
                  />
                ))}
              </div>
            )}
            {renderExpandToggle()}
            {props.footer}
          </div>
        )}

        {props.layout === 'list' && (
          <div className='pt-0.5'>
            {allOption && (
              <div className={cn(showSearch ? 'mb-2' : 'mb-1')}>
                <SidebarListItem
                  option={allOption}
                  active={props.value === allOption.value}
                  onClick={() => props.onChange(allOption.value)}
                />
              </div>
            )}
            {renderSearchBar()}
            {visibleItems.length === 0 ? (
              renderEmptyNotice()
            ) : (
              <div
                className={cn(
                  'space-y-1',
                  useScrollTray &&
                    'hover-scrollbar max-h-[220px] overflow-y-auto pr-0.5'
                )}
              >
                {visibleItems.map((option) => (
                  <SidebarListItem
                    key={option.value}
                    option={option}
                    active={props.value === option.value}
                    onClick={() => props.onChange(option.value)}
                  />
                ))}
              </div>
            )}
            {renderExpandToggle()}
            {props.footer}
          </div>
        )}

        {props.layout === 'grid2' && (
          <div className='grid grid-cols-2 gap-1.5 pt-0.5'>
            {props.options.map((option, index) => (
              <SidebarGridItem
                key={option.value}
                option={option}
                active={props.value === option.value}
                fullWidth={index === 0 && option.value === defaultAll}
                onClick={() => props.onChange(option.value)}
              />
            ))}
          </div>
        )}

        {props.layout === 'pills' && (
          <div className='pt-1'>
            {showSearch && allOption && (
              <div className='mb-2'>
                <SidebarTagPill
                  option={allOption}
                  active={props.value === allOption.value}
                  onClick={() => props.onChange(allOption.value)}
                />
              </div>
            )}
            {renderSearchBar()}
            {visibleItems.length === 0 && isSearching ? (
              renderEmptyNotice()
            ) : (
              <div
                className={cn(
                  'flex flex-wrap gap-1.5',
                  useScrollTray &&
                    'hover-scrollbar border-border/50 bg-muted/20 max-h-[200px] overflow-y-auto rounded-xl border p-2'
                )}
              >
                {!showSearch && allOption && (
                  <SidebarTagPill
                    option={allOption}
                    active={props.value === allOption.value}
                    onClick={() => props.onChange(allOption.value)}
                  />
                )}
                {visibleItems.map((option) => (
                  <SidebarTagPill
                    key={option.value}
                    option={option}
                    active={props.value === option.value}
                    showHash
                    onClick={() => props.onChange(option.value)}
                  />
                ))}
              </div>
            )}
            {renderExpandToggle()}
            {props.footer}
          </div>
        )}
      </CollapsibleContent>
    </Collapsible>
  )
}

export const PricingSidebar = memo(function PricingSidebar(
  props: PricingSidebarProps
) {
  const { t } = useTranslation()
  const counts = useMemo(() => {
    const vendors = new Map<string, number>()
    const groups = new Map<string, number>()
    const tags = new Map<string, number>()
    const endpoints = new Map<string, number>()
    const capabilities = new Map<string, number>()
    const contextCounts = { '32k': 0, '128k': 0, '200k': 0, '1m': 0 }
    let hasContextData = false
    for (const model of props.models) {
      if (model.vendor_name) {
        vendors.set(
          model.vendor_name,
          (vendors.get(model.vendor_name) ?? 0) + 1
        )
      }
      for (const group of new Set(model.enable_groups ?? [])) {
        groups.set(group, (groups.get(group) ?? 0) + 1)
      }
      for (const tag of new Set(
        parseTags(model.tags).map((tag) => tag.toLowerCase())
      )) {
        tags.set(tag, (tags.get(tag) ?? 0) + 1)
      }
      for (const endpoint of new Set(model.supported_endpoint_types ?? [])) {
        endpoints.set(endpoint, (endpoints.get(endpoint) ?? 0) + 1)
      }
      for (const cap of new Set(model.capabilities ?? [])) {
        capabilities.set(cap, (capabilities.get(cap) ?? 0) + 1)
      }
      const ctx = model.context_length ?? 0
      if (ctx > 0) {
        hasContextData = true
        if (ctx >= CONTEXT_LENGTH_THRESHOLDS['32k']) contextCounts['32k']++
        if (ctx >= CONTEXT_LENGTH_THRESHOLDS['128k']) contextCounts['128k']++
        if (ctx >= CONTEXT_LENGTH_THRESHOLDS['200k']) contextCounts['200k']++
        if (ctx >= CONTEXT_LENGTH_THRESHOLDS['1m']) contextCounts['1m']++
      }
    }
    return {
      vendors,
      groups,
      tags,
      endpoints,
      capabilities,
      contextCounts,
      hasContextData,
    }
  }, [props.models])
  const quotas = useMemo(() => {
    const models = filterByGroup(props.models, props.groupFilter)
    const totals = { all: models.length, token: 0, request: 0, task: 0 }
    for (const model of models) {
      const type = getModelQuotaType(model, props.groupFilter)
      if (type) totals[type]++
    }
    return totals
  }, [props.models, props.groupFilter])
  const quotaTypeLabels = getQuotaTypeLabels(t)
  const endpointTypeLabels = getEndpointTypeLabels(t)
  const capabilityLabels = getCapabilityFilterLabels(t)
  const contextLabels = getContextLengthFilterLabels(t)
  const availableCapabilities = useMemo(
    () =>
      props.capabilities ??
      CAPABILITY_PRIORITY_ORDER.filter(
        (cap) => (counts.capabilities.get(cap) ?? 0) > 0
      ),
    [props.capabilities, counts.capabilities]
  )

  const vendorOptions: FilterOption[] = [
    {
      value: FILTER_ALL,
      label: t('All Vendors'),
      count: props.models.length,
    },
    ...props.vendors
      .map((vendor) => ({
        value: vendor.name,
        label: vendor.name,
        count: counts.vendors.get(vendor.name) ?? 0,
        icon: vendor.icon ? getLobeIcon(vendor.icon, 14) : undefined,
      }))
      .filter((vendor) => vendor.count > 0),
  ]

  const orderedGroups = useMemo(
    () => sortGroupsForDisplay(props.groups),
    [props.groups]
  )

  const groupOptions: FilterOption[] = [
    {
      value: FILTER_ALL,
      label: t('All Groups'),
    },
    ...orderedGroups.map((group) => {
      const ratio = props.groupRatios?.[group]
      const description = props.groupDescriptions?.[group]
      return {
        value: group,
        label: group,
        ratio,
        count: counts.groups.get(group),
        suffix: formatGroupRatio(ratio),
        description,
        searchText: ratio != null ? String(ratio) : undefined,
      }
    }),
  ]

  const selectedGroupDesc =
    props.groupFilter !== FILTER_ALL
      ? props.groupDescriptions?.[props.groupFilter]
      : undefined
  const selectedGroupModelCount =
    props.groupFilter !== FILTER_ALL
      ? counts.groups.get(props.groupFilter)
      : undefined
  const groupFooter =
    selectedGroupDesc && selectedGroupDesc !== props.groupFilter ? (
      <div className='pricing-slide-fade border-primary/20 bg-primary/5 mt-2 flex items-start justify-between gap-2 rounded-lg border px-2.5 py-1.5 text-[11px] leading-relaxed'>
        <span className='text-foreground/85 line-clamp-2 min-w-0'>
          {selectedGroupDesc}
        </span>
        {selectedGroupModelCount != null && (
          <span className='text-muted-foreground shrink-0 font-mono text-[10px] tabular-nums'>
            {t('{{count}} models', { count: selectedGroupModelCount })}
          </span>
        )}
      </div>
    ) : null

  const quotaOptions: FilterOption[] = [
    {
      value: QUOTA_TYPES.ALL,
      label: quotaTypeLabels[QUOTA_TYPES.ALL],
      count: quotas.all,
    },
    {
      value: QUOTA_TYPES.TOKEN,
      label: quotaTypeLabels[QUOTA_TYPES.TOKEN],
      count: quotas.token,
      dotClass: 'bg-sky-500',
    },
    {
      value: QUOTA_TYPES.REQUEST,
      label: quotaTypeLabels[QUOTA_TYPES.REQUEST],
      count: quotas.request,
      dotClass: 'bg-amber-500',
    },
    {
      value: QUOTA_TYPES.TASK,
      label: quotaTypeLabels[QUOTA_TYPES.TASK],
      count: quotas.task,
      dotClass: 'bg-violet-500',
    },
  ]

  const tagOptions: FilterOption[] = [
    {
      value: FILTER_ALL,
      label: t('All Tags'),
      count: props.models.length,
    },
    ...props.tags.map((tag) => ({
      value: tag,
      label: tag,
      count: counts.tags.get(tag.toLowerCase()) ?? 0,
    })),
  ]

  const endpointOptions: FilterOption[] = [
    {
      value: ENDPOINT_TYPES.ALL,
      label: endpointTypeLabels[ENDPOINT_TYPES.ALL],
      count: props.models.length,
    },
    ...Object.entries(endpointTypeLabels)
      .filter(([value]) => value !== ENDPOINT_TYPES.ALL)
      .map(([value, label]) => ({
        value,
        label,
        count: counts.endpoints.get(value) ?? 0,
      })),
  ]

  const capabilityOptions: FilterOption[] = [
    {
      value: FILTER_ALL,
      label: t('All Capabilities'),
      count: props.models.length,
    },
    ...availableCapabilities.map((cap) => ({
      value: cap,
      label: capabilityLabels[cap] ?? cap,
      count: counts.capabilities.get(cap) ?? 0,
      dotClass: getCapabilityDotClass(cap),
    })),
  ]

  const contextOptions: FilterOption[] = [
    {
      value: CONTEXT_LENGTH_FILTERS.ALL,
      label: contextLabels[CONTEXT_LENGTH_FILTERS.ALL],
      count: props.models.length,
    },
    {
      value: CONTEXT_LENGTH_FILTERS.CTX_32K,
      label: contextLabels[CONTEXT_LENGTH_FILTERS.CTX_32K],
      count: counts.contextCounts['32k'],
    },
    {
      value: CONTEXT_LENGTH_FILTERS.CTX_128K,
      label: contextLabels[CONTEXT_LENGTH_FILTERS.CTX_128K],
      count: counts.contextCounts['128k'],
    },
    {
      value: CONTEXT_LENGTH_FILTERS.CTX_200K,
      label: contextLabels[CONTEXT_LENGTH_FILTERS.CTX_200K],
      count: counts.contextCounts['200k'],
    },
    {
      value: CONTEXT_LENGTH_FILTERS.CTX_1M,
      label: contextLabels[CONTEXT_LENGTH_FILTERS.CTX_1M],
      count: counts.contextCounts['1m'],
    },
  ]

  return (
    <aside
      className={cn(
        'border-border/70 bg-card/95 rounded-2xl border p-4 shadow-xs backdrop-blur-sm',
        props.className
      )}
    >
      <div className='border-border/60 mb-2 flex items-center justify-between gap-2 border-b pb-3'>
        <div className='flex min-w-0 items-center gap-2'>
          <span
            aria-hidden
            className='border-border/70 bg-muted/60 text-foreground/80 flex size-7 shrink-0 items-center justify-center rounded-lg border'
          >
            <SlidersHorizontal className='size-3.5' />
          </span>
          <h2 className='text-foreground truncate text-sm font-semibold tracking-tight'>
            {t('Filter')}
          </h2>
          {props.hasActiveFilters && (
            <Badge
              variant='outline'
              className='border-primary/30 bg-primary/10 text-primary h-5 rounded-full px-1.5 text-[10px] font-medium'
            >
              {t('Filters active')}
            </Badge>
          )}
        </div>
        <Button
          type='button'
          variant='ghost'
          size='sm'
          onClick={props.onClearFilters}
          disabled={!props.hasActiveFilters}
          className='group/reset text-muted-foreground hover:text-foreground h-7 shrink-0 gap-1 rounded-lg px-2 text-xs'
        >
          <RotateCcw className='size-3 transition-transform duration-200 group-hover/reset:-rotate-45' />
          {t('Reset')}
        </Button>
      </div>

      <div className='space-y-0.5'>
        <FilterSection
          title={t('Groups')}
          icon={Layers}
          iconClassName='text-sky-500'
          value={props.groupFilter}
          layout='groupList'
          options={groupOptions}
          onChange={props.onGroupChange}
          totalCount={props.groups.length}
          maxVisible={5}
          searchThreshold={5}
          searchPlaceholder={t('Search groups...')}
          emptySearchText={t('No group found.')}
          footer={groupFooter}
        />
        <FilterSection
          title={t('Provider')}
          icon={Building2}
          iconClassName='text-indigo-500'
          value={props.vendorFilter}
          layout='list'
          options={vendorOptions}
          onChange={props.onVendorChange}
          totalCount={
            vendorOptions.length > 9 ? vendorOptions.length - 1 : undefined
          }
          maxVisible={8}
          searchThreshold={8}
          searchPlaceholder={t('Filter providers...')}
        />
        {availableCapabilities.length > 0 && props.onCapabilityChange && (
          <FilterSection
            title={t('Capabilities')}
            icon={Sparkles}
            iconClassName='text-violet-500'
            value={props.capabilityFilter ?? FILTER_ALL}
            layout='grid2'
            options={capabilityOptions}
            onChange={props.onCapabilityChange}
          />
        )}
        {counts.hasContextData && props.onMinContextChange && (
          <FilterSection
            title={t('Context length')}
            icon={Maximize2}
            iconClassName='text-cyan-500'
            value={props.minContextFilter ?? CONTEXT_LENGTH_FILTERS.ALL}
            allValue={CONTEXT_LENGTH_FILTERS.ALL}
            layout='grid2'
            options={contextOptions}
            onChange={props.onMinContextChange}
          />
        )}
        <FilterSection
          title={t('Pricing Type')}
          icon={Coins}
          iconClassName='text-emerald-500'
          value={props.quotaTypeFilter}
          allValue={QUOTA_TYPES.ALL}
          layout='list'
          options={quotaOptions}
          onChange={props.onQuotaTypeChange}
        />
        <FilterSection
          title={t('Model Tags')}
          icon={Tag}
          iconClassName='text-amber-500'
          value={props.tagFilter}
          layout='pills'
          options={tagOptions}
          onChange={props.onTagChange}
          totalCount={props.tags.length > 12 ? props.tags.length : undefined}
          maxVisible={12}
          searchThreshold={12}
          searchPlaceholder={t('Filter tags...')}
        />
        <FilterSection
          title={t('Endpoint Type')}
          icon={Plug}
          iconClassName='text-rose-500'
          value={props.endpointTypeFilter}
          allValue={ENDPOINT_TYPES.ALL}
          layout='grid2'
          options={endpointOptions}
          onChange={props.onEndpointTypeChange}
        />
      </div>
    </aside>
  )
})
