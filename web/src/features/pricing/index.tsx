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
import { Layers, Sparkles } from 'lucide-react'
import { motion, useReducedMotion } from 'motion/react'
import { useCallback, useMemo, useState, type CSSProperties } from 'react'
import { useTranslation } from 'react-i18next'

import { CustomButtonsBar } from '@/components/custom-nav-buttons'
import { PublicLayout } from '@/components/layout'
import { PageTransition } from '@/components/page-transition'
import { toIntlLocale } from '@/i18n/languages'
import { formatNumber } from '@/lib/format'
import { getLobeIcon } from '@/lib/lobe-icon'
import { cn } from '@/lib/utils'

import {
  LoadingSkeleton,
  EmptyState,
  SearchBar,
  PricingTable,
  PricingSidebar,
  PricingToolbar,
  ModelCardGrid,
  ModelDetailsDrawer,
} from './components'
import { EXCLUDED_GROUPS, FILTER_ALL, VIEW_MODES } from './constants'
import { useFilters } from './hooks/use-filters'
import { usePricingData } from './hooks/use-pricing-data'
import { extractGroupDescription } from './lib/group-display'

export function Pricing() {
  const { t, i18n } = useTranslation()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  const prefersReducedMotion = useReducedMotion()
  const [selectedModelName, setSelectedModelName] = useState<string | null>(
    null
  )

  const {
    models,
    vendors,
    groupRatio,
    usableGroup,
    endpointMap,
    autoGroups,
    modelOrder,
    isLoading,
    priceRate,
    usdExchangeRate,
  } = usePricingData()

  const {
    searchInput,
    sortBy,
    vendorFilter,
    groupFilter,
    quotaTypeFilter,
    endpointTypeFilter,
    tagFilter,
    capabilityFilter,
    minContextFilter,
    tokenUnit,
    viewMode,
    showRechargePrice,
    setSearchInput,
    setSortBy,
    setVendorFilter,
    setGroupFilter,
    setQuotaTypeFilter,
    setEndpointTypeFilter,
    setTagFilter,
    setCapabilityFilter,
    setMinContextFilter,
    setTokenUnit,
    setViewMode,
    setShowRechargePrice,
    filteredModels,
    hasActiveFilters,
    activeFilterCount,
    availableTags,
    availableCapabilities,
    clearFilters,
    clearSearch,
  } = useFilters(models || [], modelOrder)

  const handleModelClick = useCallback(
    (modelName: string) => {
      setSelectedModelName(modelName)
    },
    [setSelectedModelName]
  )

  const selectedModel = useMemo(
    () =>
      selectedModelName
        ? (models || []).find(
            (model) => model.model_name === selectedModelName
          ) || null
        : null,
    [models, selectedModelName]
  )

  const availableGroups = useMemo(
    () =>
      Object.keys(usableGroup || {}).filter(
        (g) => !EXCLUDED_GROUPS.includes(g)
      ),
    [usableGroup]
  )

  const groupDescriptions = useMemo(() => {
    const descriptions: Record<string, string> = {}
    for (const [group, info] of Object.entries(usableGroup || {})) {
      const desc = extractGroupDescription(info)
      if (desc) {
        descriptions[group] = desc
      }
    }
    return descriptions
  }, [usableGroup])

  const quickVendors = useMemo(() => {
    const counts = new Map<string, number>()
    for (const model of models || []) {
      if (model.vendor_name) {
        counts.set(model.vendor_name, (counts.get(model.vendor_name) ?? 0) + 1)
      }
    }
    return (vendors || [])
      .map((vendor) => ({
        name: vendor.name,
        icon: vendor.icon,
        count: counts.get(vendor.name) ?? 0,
      }))
      .filter((vendor) => vendor.count > 0)
      .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name))
  }, [models, vendors])

  const handleClearAll = useCallback(() => {
    clearFilters()
    clearSearch()
  }, [clearFilters, clearSearch])

  const renderPricingContent = () => {
    if (filteredModels.length === 0) {
      return (
        <EmptyState
          searchQuery={searchInput}
          hasActiveFilters={hasActiveFilters}
          onClearFilters={handleClearAll}
        />
      )
    }

    if (viewMode === VIEW_MODES.CARD) {
      return (
        <div key={VIEW_MODES.CARD} className='pricing-view-enter'>
          <ModelCardGrid
            models={filteredModels}
            onModelClick={handleModelClick}
            priceRate={priceRate}
            usdExchangeRate={usdExchangeRate}
            tokenUnit={tokenUnit}
            showRechargePrice={showRechargePrice}
            selectedGroup={groupFilter}
          />
        </div>
      )
    }

    return (
      <div key={VIEW_MODES.TABLE} className='pricing-view-enter'>
        <PricingTable
          models={filteredModels}
          priceRate={priceRate}
          usdExchangeRate={usdExchangeRate}
          tokenUnit={tokenUnit}
          showRechargePrice={showRechargePrice}
          selectedGroup={groupFilter}
          onModelClick={handleModelClick}
        />
      </div>
    )
  }

  if (isLoading) {
    return (
      <PublicLayout showMainContainer={false}>
        <div className='mx-auto w-full max-w-[1800px] px-3 pt-16 pb-8 sm:px-6 sm:pt-20 sm:pb-10 xl:px-8'>
          <LoadingSkeleton viewMode={viewMode} />
        </div>
      </PublicLayout>
    )
  }

  const totalModelsCount = models?.length || 0

  return (
    <PublicLayout showMainContainer={false}>
      <div className='relative overflow-x-clip'>
        {/* Ambient Mesh & Subtle Dot Grid Backdrop */}
        <div
          aria-hidden
          className='pricing-ambient-drift pointer-events-none absolute inset-x-0 top-0 h-[520px] opacity-25 dark:opacity-[0.14]'
          style={{
            background: [
              'radial-gradient(ellipse 55% 48% at 18% 12%, oklch(0.68 0.19 255 / 70%) 0%, transparent 70%)',
              'radial-gradient(ellipse 48% 42% at 82% 10%, oklch(0.66 0.16 195 / 55%) 0%, transparent 70%)',
              'radial-gradient(ellipse 40% 34% at 50% 62%, oklch(0.68 0.14 295 / 35%) 0%, transparent 70%)',
            ].join(', '),
            maskImage:
              'linear-gradient(to bottom, black 38%, transparent 100%)',
            WebkitMaskImage:
              'linear-gradient(to bottom, black 38%, transparent 100%)',
          }}
        />
        <div
          aria-hidden
          className='pointer-events-none absolute inset-x-0 top-0 h-[420px] opacity-[0.045] dark:opacity-[0.07]'
          style={{
            backgroundImage:
              'radial-gradient(currentColor 1px, transparent 1px)',
            backgroundSize: '24px 24px',
            maskImage:
              'radial-gradient(ellipse 75% 75% at 50% 25%, black 20%, transparent 100%)',
            WebkitMaskImage:
              'radial-gradient(ellipse 75% 75% at 50% 25%, black 20%, transparent 100%)',
          }}
        />

        <PageTransition className='relative mx-auto w-full max-w-[1800px] px-3 pt-16 pb-10 sm:px-6 sm:pt-20 sm:pb-12 xl:px-8'>
          {/* Hero Showcase Header */}
          <header className='mx-auto mb-6 max-w-4xl pt-4 text-center sm:mb-8 sm:pt-8'>
            <div
              className='pricing-hero-enter mb-4 flex flex-wrap items-center justify-center gap-2'
              style={{ '--hero-delay': '0ms' } as CSSProperties}
            >
              <span className='border-border/70 bg-background/80 text-foreground inline-flex items-center gap-2 rounded-full border px-3 py-1 text-xs font-medium shadow-2xs backdrop-blur-md'>
                <span
                  aria-hidden
                  className='relative flex size-2 shrink-0 items-center justify-center'
                >
                  <span className='absolute inline-flex size-full animate-ping rounded-full bg-emerald-500/60' />
                  <span className='relative inline-flex size-1.5 rounded-full bg-emerald-500' />
                </span>
                <span>
                  {t('This site currently has {{count}} models enabled', {
                    count: totalModelsCount,
                  })}
                </span>
              </span>
              {quickVendors.length > 0 && (
                <span className='border-border/60 bg-background/70 text-muted-foreground inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs backdrop-blur-md'>
                  <Layers className='size-3.5 text-sky-500' />
                  <span className='font-mono tabular-nums'>
                    {formatNumber(quickVendors.length, locale)}
                  </span>
                  <span>{t('Providers')}</span>
                </span>
              )}
              {availableCapabilities.length > 0 && (
                <span className='border-border/60 bg-background/70 text-muted-foreground hidden items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs backdrop-blur-md sm:inline-flex'>
                  <Sparkles className='size-3.5 text-violet-500' />
                  <span className='font-mono tabular-nums'>
                    {formatNumber(availableCapabilities.length, locale)}
                  </span>
                  <span>{t('Capabilities')}</span>
                </span>
              )}
            </div>

            <div
              className='pricing-hero-enter'
              style={{ '--hero-delay': '55ms' } as CSSProperties}
            >
              <h1 className='from-foreground via-foreground to-foreground/70 bg-gradient-to-b bg-clip-text text-[clamp(2rem,4.8vw,3.25rem)] leading-[1.12] font-bold tracking-tight text-transparent'>
                {t('Model Square')}
              </h1>
              <p className='text-muted-foreground/80 mx-auto mt-2.5 max-w-2xl text-xs leading-relaxed sm:text-sm'>
                {t(
                  'Discover curated AI models, compare pricing and capabilities, and choose the right model for every scenario.'
                )}
              </p>
            </div>

            <div
              className='pricing-hero-enter'
              style={{ '--hero-delay': '105ms' } as CSSProperties}
            >
              <SearchBar
                value={searchInput}
                onChange={setSearchInput}
                onClear={clearSearch}
                placeholder={t(
                  'Search model name, provider, endpoint, or tag...'
                )}
                className='mx-auto mt-5 max-w-2xl'
              />
            </div>

            {/* Quick Vendor Discovery Strip */}
            {quickVendors.length > 1 && (
              <div
                role='navigation'
                aria-label={t('Quick vendor filter')}
                style={{ '--hero-delay': '155ms' } as CSSProperties}
                className='pricing-hero-enter no-scrollbar mx-auto mt-4 flex max-w-4xl items-center justify-start gap-1.5 overflow-x-auto pb-1 sm:justify-center'
              >
                <button
                  type='button'
                  onClick={() => setVendorFilter(FILTER_ALL)}
                  aria-pressed={vendorFilter === FILTER_ALL}
                  className={cn(
                    'relative inline-flex h-8 shrink-0 items-center gap-1.5 overflow-hidden rounded-full border px-3 text-xs font-medium transition-colors duration-200',
                    vendorFilter === FILTER_ALL
                      ? 'border-primary/40 text-primary-foreground shadow-xs'
                      : 'border-border/70 bg-background/80 text-muted-foreground hover:border-border hover:bg-muted/60 hover:text-foreground backdrop-blur-sm'
                  )}
                >
                  {vendorFilter === FILTER_ALL &&
                    (prefersReducedMotion ? (
                      <span
                        aria-hidden
                        className='bg-primary absolute inset-0 rounded-full'
                      />
                    ) : (
                      <motion.span
                        aria-hidden
                        layoutId='pricing-quick-vendor-pill'
                        transition={{
                          type: 'spring',
                          stiffness: 420,
                          damping: 32,
                        }}
                        className='bg-primary absolute inset-0 rounded-full'
                      />
                    ))}
                  <span className='relative z-10'>{t('All')}</span>
                  <span
                    className={cn(
                      'relative z-10 rounded-full px-1.5 py-0.2 font-mono text-[11px] tabular-nums transition-colors',
                      vendorFilter === FILTER_ALL
                        ? 'bg-primary-foreground/20 text-primary-foreground'
                        : 'bg-muted text-muted-foreground'
                    )}
                  >
                    {formatNumber(totalModelsCount, locale)}
                  </span>
                </button>
                {quickVendors.slice(0, 10).map((vendor) => {
                  const active = vendorFilter === vendor.name
                  return (
                    <button
                      key={vendor.name}
                      type='button'
                      onClick={() =>
                        setVendorFilter(active ? FILTER_ALL : vendor.name)
                      }
                      aria-pressed={active}
                      className={cn(
                        'relative inline-flex h-8 shrink-0 items-center gap-1.5 overflow-hidden rounded-full border px-3 text-xs font-medium transition-colors duration-200',
                        active
                          ? 'border-primary/40 text-primary-foreground shadow-xs'
                          : 'border-border/70 bg-background/80 text-muted-foreground hover:border-border hover:bg-muted/60 hover:text-foreground backdrop-blur-sm'
                      )}
                    >
                      {active &&
                        (prefersReducedMotion ? (
                          <span
                            aria-hidden
                            className='bg-primary absolute inset-0 rounded-full'
                          />
                        ) : (
                          <motion.span
                            aria-hidden
                            layoutId='pricing-quick-vendor-pill'
                            transition={{
                              type: 'spring',
                              stiffness: 420,
                              damping: 32,
                            }}
                            className='bg-primary absolute inset-0 rounded-full'
                          />
                        ))}
                      {vendor.icon && (
                        <span
                          aria-hidden
                          className={cn(
                            'relative z-10 flex shrink-0 items-center justify-center rounded-full transition-transform duration-200',
                            active && 'bg-background/95 p-0.5 shadow-2xs'
                          )}
                        >
                          {getLobeIcon(vendor.icon, 14)}
                        </span>
                      )}
                      <span className='relative z-10 max-w-[110px] truncate'>
                        {vendor.name}
                      </span>
                      <span
                        className={cn(
                          'relative z-10 rounded-full px-1.5 font-mono text-[11px] tabular-nums transition-colors',
                          active
                            ? 'bg-primary-foreground/20 text-primary-foreground'
                            : 'bg-muted/80 text-muted-foreground'
                        )}
                      >
                        {formatNumber(vendor.count, locale)}
                      </span>
                    </button>
                  )
                })}
              </div>
            )}

            <CustomButtonsBar
              placement='pricing'
              size='compact'
              className='mt-3 justify-center'
            />
          </header>

          <div className='grid gap-5 xl:grid-cols-[276px_minmax(0,1fr)]'>
            <PricingSidebar
              quotaTypeFilter={quotaTypeFilter}
              endpointTypeFilter={endpointTypeFilter}
              vendorFilter={vendorFilter}
              groupFilter={groupFilter}
              tagFilter={tagFilter}
              capabilityFilter={capabilityFilter}
              minContextFilter={minContextFilter}
              onQuotaTypeChange={setQuotaTypeFilter}
              onEndpointTypeChange={setEndpointTypeFilter}
              onVendorChange={setVendorFilter}
              onGroupChange={setGroupFilter}
              onTagChange={setTagFilter}
              onCapabilityChange={setCapabilityFilter}
              onMinContextChange={setMinContextFilter}
              vendors={vendors || []}
              groups={availableGroups}
              groupRatios={groupRatio}
              groupDescriptions={groupDescriptions}
              tags={availableTags}
              capabilities={availableCapabilities}
              models={models || []}
              hasActiveFilters={hasActiveFilters}
              onClearFilters={clearFilters}
              className='hover-scrollbar sticky top-20 hidden max-h-[calc(100dvh-6rem)] self-start overflow-y-auto xl:block'
            />

            <main className='min-w-0 space-y-4'>
              <PricingToolbar
                filteredCount={filteredModels.length}
                totalCount={models?.length}
                sortBy={sortBy}
                onSortChange={setSortBy}
                tokenUnit={tokenUnit}
                onTokenUnitChange={setTokenUnit}
                showRechargePrice={showRechargePrice}
                onRechargePriceChange={setShowRechargePrice}
                viewMode={viewMode}
                onViewModeChange={setViewMode}
                quotaTypeFilter={quotaTypeFilter}
                endpointTypeFilter={endpointTypeFilter}
                vendorFilter={vendorFilter}
                groupFilter={groupFilter}
                tagFilter={tagFilter}
                capabilityFilter={capabilityFilter}
                minContextFilter={minContextFilter}
                onQuotaTypeChange={setQuotaTypeFilter}
                onEndpointTypeChange={setEndpointTypeFilter}
                onVendorChange={setVendorFilter}
                onGroupChange={setGroupFilter}
                onTagChange={setTagFilter}
                onCapabilityChange={setCapabilityFilter}
                onMinContextChange={setMinContextFilter}
                vendors={vendors || []}
                groups={availableGroups}
                groupRatios={groupRatio}
                groupDescriptions={groupDescriptions}
                tags={availableTags}
                capabilities={availableCapabilities}
                models={models || []}
                hasActiveFilters={hasActiveFilters}
                activeFilterCount={activeFilterCount}
                onClearFilters={clearFilters}
              />

              {renderPricingContent()}
            </main>
          </div>

          {selectedModel && (
            <ModelDetailsDrawer
              open={Boolean(selectedModel)}
              onOpenChange={(open) => {
                if (!open) setSelectedModelName(null)
              }}
              model={selectedModel}
              groupRatio={groupRatio || {}}
              usableGroup={usableGroup || {}}
              endpointMap={
                (endpointMap as Record<
                  string,
                  { path?: string; method?: string }
                >) || {}
              }
              autoGroups={autoGroups || []}
              priceRate={priceRate ?? 1}
              usdExchangeRate={usdExchangeRate ?? 1}
              tokenUnit={tokenUnit}
              showRechargePrice={showRechargePrice}
            />
          )}
        </PageTransition>
      </div>
    </PublicLayout>
  )
}
