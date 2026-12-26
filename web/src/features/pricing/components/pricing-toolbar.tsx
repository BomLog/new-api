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
import { ArrowUpDown, Check, Filter, X } from 'lucide-react'
import { AnimatePresence, motion, useReducedMotion } from 'motion/react'
import { Fragment, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { DataTableViewModeToggle } from '@/components/data-table'
import {
  sideDrawerContentClassName,
  sideDrawerFormClassName,
  sideDrawerHeaderClassName,
} from '@/components/drawer-layout'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { toIntlLocale } from '@/i18n/languages'
import { formatNumber } from '@/lib/format'
import { cn } from '@/lib/utils'

import {
  CONTEXT_LENGTH_FILTERS,
  ENDPOINT_TYPES,
  FILTER_ALL,
  MODEL_ORDER_SORTS,
  QUOTA_TYPES,
  getCapabilityFilterLabels,
  getContextLengthFilterLabels,
  getEndpointTypeLabels,
  getQuotaTypeLabels,
  getSortLabels,
  type SortOption,
  type ViewMode,
} from '../constants'
import type {
  ModelCapability,
  PricingModel,
  PricingVendor,
  TokenUnit,
} from '../types'
import { PricingGroupSwitcher } from './pricing-group-switcher'
import { PricingSidebar } from './pricing-sidebar'

export interface PricingToolbarProps {
  filteredCount: number
  totalCount?: number
  sortBy: string
  onSortChange: (value: string) => void
  tokenUnit: TokenUnit
  onTokenUnitChange: (value: TokenUnit) => void
  showRechargePrice: boolean
  onRechargePriceChange: (value: boolean) => void
  viewMode: ViewMode
  onViewModeChange: (value: ViewMode) => void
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
  activeFilterCount: number
  onClearFilters: () => void
}

type ActiveFilterPill = {
  id: string
  label: string
  onRemove: () => void
}

export function PricingToolbar(props: PricingToolbarProps) {
  const { t, i18n } = useTranslation()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  const prefersReducedMotion = useReducedMotion()
  const [mobileFiltersOpen, setMobileFiltersOpen] = useState(false)
  const sortLabels = getSortLabels(t)
  const sortEntries = Object.entries(sortLabels)
  const sortGroups = [
    {
      id: 'order',
      entries: sortEntries.filter(([value]) => MODEL_ORDER_SORTS.has(value)),
    },
    {
      id: 'other',
      entries: sortEntries.filter(([value]) => !MODEL_ORDER_SORTS.has(value)),
    },
  ]

  const quotaTypeLabels = getQuotaTypeLabels(t)
  const endpointTypeLabels = getEndpointTypeLabels(t)
  const capabilityLabels = getCapabilityFilterLabels(t)
  const contextLabels = getContextLengthFilterLabels(t)

  const groupModelCounts = useMemo(() => {
    const counts = new Map<string, number>()
    for (const model of props.models) {
      for (const group of new Set(model.enable_groups ?? [])) {
        counts.set(group, (counts.get(group) ?? 0) + 1)
      }
    }
    return counts
  }, [props.models])

  const activeFilterPills: ActiveFilterPill[] = []
  if (props.groupFilter !== FILTER_ALL) {
    activeFilterPills.push({
      id: 'group',
      label: `${t('Groups')}: ${props.groupFilter}`,
      onRemove: () => props.onGroupChange(FILTER_ALL),
    })
  }
  if (props.vendorFilter !== FILTER_ALL) {
    activeFilterPills.push({
      id: 'vendor',
      label: `${t('Provider')}: ${props.vendorFilter}`,
      onRemove: () => props.onVendorChange(FILTER_ALL),
    })
  }
  if (
    props.capabilityFilter &&
    props.capabilityFilter !== FILTER_ALL &&
    props.onCapabilityChange
  ) {
    const onCap = props.onCapabilityChange
    activeFilterPills.push({
      id: 'capability',
      label: `${t('Capabilities')}: ${capabilityLabels[props.capabilityFilter as ModelCapability] ?? props.capabilityFilter}`,
      onRemove: () => onCap(FILTER_ALL),
    })
  }
  if (
    props.minContextFilter &&
    props.minContextFilter !== CONTEXT_LENGTH_FILTERS.ALL &&
    props.onMinContextChange
  ) {
    const onCtx = props.onMinContextChange
    activeFilterPills.push({
      id: 'context',
      label: `${t('Context length')}: ${contextLabels[props.minContextFilter as keyof typeof contextLabels] ?? props.minContextFilter}`,
      onRemove: () => onCtx(CONTEXT_LENGTH_FILTERS.ALL),
    })
  }
  if (props.tagFilter !== FILTER_ALL) {
    activeFilterPills.push({
      id: 'tag',
      label: `${t('Tags')}: ${props.tagFilter}`,
      onRemove: () => props.onTagChange(FILTER_ALL),
    })
  }
  if (props.quotaTypeFilter !== QUOTA_TYPES.ALL) {
    activeFilterPills.push({
      id: 'quota',
      label: `${t('Pricing Type')}: ${quotaTypeLabels[props.quotaTypeFilter as keyof typeof quotaTypeLabels] ?? props.quotaTypeFilter}`,
      onRemove: () => props.onQuotaTypeChange(QUOTA_TYPES.ALL),
    })
  }
  if (props.endpointTypeFilter !== ENDPOINT_TYPES.ALL) {
    activeFilterPills.push({
      id: 'endpoint',
      label: `${t('Endpoint Type')}: ${endpointTypeLabels[props.endpointTypeFilter as keyof typeof endpointTypeLabels] ?? props.endpointTypeFilter}`,
      onRemove: () => props.onEndpointTypeChange(ENDPOINT_TYPES.ALL),
    })
  }

  return (
    <div className='border-border/70 bg-card/90 rounded-2xl border px-3.5 py-2.5 shadow-xs backdrop-blur-md sm:px-4 sm:py-3'>
      <div className='flex flex-wrap items-center justify-between gap-3'>
        <div className='flex items-center gap-2.5'>
          <Button
            type='button'
            variant='outline'
            size='sm'
            onClick={() => setMobileFiltersOpen(true)}
            className='h-8 gap-1.5 rounded-lg xl:hidden'
          >
            <Filter className='size-3.5' />
            {t('Filter')}
            {props.activeFilterCount > 0 && (
              <Badge className='ml-0.5 size-5 justify-center rounded-full p-0 text-[10px]'>
                {props.activeFilterCount}
              </Badge>
            )}
          </Button>

          <div className='text-muted-foreground flex items-baseline gap-1.5 text-sm'>
            <span
              key={props.filteredCount}
              className='pricing-count-pop text-foreground font-mono text-base font-semibold tabular-nums'
            >
              {formatNumber(props.filteredCount, locale)}
            </span>
            <span className='text-xs'>
              {props.filteredCount === 1 ? t('model') : t('models')}
            </span>
            {props.totalCount != null &&
              props.filteredCount !== props.totalCount && (
                <span className='text-muted-foreground/65 font-mono text-xs tabular-nums'>
                  / {formatNumber(props.totalCount, locale)}
                </span>
              )}
          </div>
        </div>

        <div className='flex min-w-0 flex-wrap items-center gap-2'>
          <PricingGroupSwitcher
            groups={props.groups}
            groupFilter={props.groupFilter}
            groupRatios={props.groupRatios}
            groupDescriptions={props.groupDescriptions}
            groupModelCounts={groupModelCounts}
            totalModelsCount={props.totalCount ?? props.models.length}
            onGroupChange={props.onGroupChange}
          />
          <ToggleGroup
            value={[props.showRechargePrice ? 'recharge' : 'standard']}
            onValueChange={(values) => {
              if (values.length > 0) {
                props.onRechargePriceChange(values[0] === 'recharge')
              }
            }}
            variant='outline'
            size='sm'
            aria-label={t('Price display mode')}
          >
            <ToggleGroupItem value='standard'>{t('Standard')}</ToggleGroupItem>
            <ToggleGroupItem value='recharge'>{t('Recharge')}</ToggleGroupItem>
          </ToggleGroup>
          <ToggleGroup
            value={[props.tokenUnit]}
            onValueChange={(values) => {
              if (values[0] === 'M' || values[0] === 'K') {
                props.onTokenUnitChange(values[0])
              }
            }}
            variant='outline'
            size='sm'
            aria-label={t('Token unit')}
          >
            <ToggleGroupItem value='M'>/1M</ToggleGroupItem>
            <ToggleGroupItem value='K'>/1K</ToggleGroupItem>
          </ToggleGroup>

          <span
            aria-hidden
            className='bg-border/70 hidden h-5 w-px sm:inline-block'
          />

          <DropdownMenu modal={false}>
            <DropdownMenuTrigger
              render={
                <Button
                  type='button'
                  variant='outline'
                  size='sm'
                  className='h-8 gap-1.5 rounded-lg px-3 text-xs'
                />
              }
            >
              <ArrowUpDown className='size-3.5' />
              <span>{sortLabels[props.sortBy as SortOption] || t('Sort')}</span>
            </DropdownMenuTrigger>
            <DropdownMenuContent align='end' className='w-48'>
              {sortGroups.map((group, index) => (
                <Fragment key={group.id}>
                  {index > 0 && <DropdownMenuSeparator />}
                  <DropdownMenuGroup>
                    {group.entries.map(([value, label]) => (
                      <DropdownMenuItem
                        key={value}
                        onClick={() => props.onSortChange(value)}
                        className='gap-2'
                      >
                        <Check
                          className={cn(
                            'size-4 shrink-0',
                            props.sortBy === value ? 'opacity-100' : 'opacity-0'
                          )}
                        />
                        {label}
                      </DropdownMenuItem>
                    ))}
                  </DropdownMenuGroup>
                </Fragment>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>

          <DataTableViewModeToggle
            value={props.viewMode}
            onChange={props.onViewModeChange}
          />
        </div>
      </div>

      {activeFilterPills.length > 0 && (
        <div className='pricing-slide-fade border-border/55 mt-2.5 flex flex-wrap items-center gap-1.5 border-t pt-2.5'>
          <AnimatePresence initial={false} mode='popLayout'>
            {activeFilterPills.map((pill) =>
              prefersReducedMotion ? (
                <button
                  key={pill.id}
                  type='button'
                  onClick={pill.onRemove}
                  className='border-primary/25 bg-primary/8 text-primary hover:bg-primary/15 inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[11px] font-medium transition-colors'
                >
                  <span className='max-w-[200px] truncate'>{pill.label}</span>
                  <X className='size-3 shrink-0 opacity-75' aria-hidden />
                </button>
              ) : (
                <motion.button
                  key={pill.id}
                  type='button'
                  layout
                  initial={{ opacity: 0, scale: 0.88, y: -2 }}
                  animate={{ opacity: 1, scale: 1, y: 0 }}
                  exit={{ opacity: 0, scale: 0.88 }}
                  transition={{ type: 'spring', stiffness: 460, damping: 30 }}
                  onClick={pill.onRemove}
                  className='border-primary/25 bg-primary/8 text-primary hover:bg-primary/15 inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[11px] font-medium transition-colors'
                >
                  <span className='max-w-[200px] truncate'>{pill.label}</span>
                  <X className='size-3 shrink-0 opacity-75' aria-hidden />
                </motion.button>
              )
            )}
          </AnimatePresence>
          <button
            type='button'
            onClick={props.onClearFilters}
            className='text-muted-foreground hover:text-foreground ml-1 text-[11px] underline-offset-4 hover:underline'
          >
            {t('Clear all')}
          </button>
        </div>
      )}

      <Sheet open={mobileFiltersOpen} onOpenChange={setMobileFiltersOpen}>
        <SheetContent
          side='left'
          className={sideDrawerContentClassName('sm:max-w-md')}
        >
          <SheetHeader className={sideDrawerHeaderClassName()}>
            <SheetTitle>{t('Filter')}</SheetTitle>
            <SheetDescription>
              {t('Filter models by provider, group, type, endpoint, and tags.')}
            </SheetDescription>
          </SheetHeader>
          <div className={sideDrawerFormClassName('gap-0')}>
            <PricingSidebar
              quotaTypeFilter={props.quotaTypeFilter}
              endpointTypeFilter={props.endpointTypeFilter}
              vendorFilter={props.vendorFilter}
              groupFilter={props.groupFilter}
              tagFilter={props.tagFilter}
              capabilityFilter={props.capabilityFilter}
              minContextFilter={props.minContextFilter}
              onQuotaTypeChange={props.onQuotaTypeChange}
              onEndpointTypeChange={props.onEndpointTypeChange}
              onVendorChange={props.onVendorChange}
              onGroupChange={props.onGroupChange}
              onTagChange={props.onTagChange}
              onCapabilityChange={props.onCapabilityChange}
              onMinContextChange={props.onMinContextChange}
              vendors={props.vendors}
              groups={props.groups}
              groupRatios={props.groupRatios}
              groupDescriptions={props.groupDescriptions}
              tags={props.tags}
              capabilities={props.capabilities}
              models={props.models}
              hasActiveFilters={props.hasActiveFilters}
              onClearFilters={props.onClearFilters}
              className='rounded-none border-0 bg-transparent p-0 shadow-none backdrop-blur-none'
            />
          </div>
        </SheetContent>
      </Sheet>
    </div>
  )
}
