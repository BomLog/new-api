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
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'

import { ModelCard } from '../components/model-card'
import { PricingSidebar } from '../components/pricing-sidebar'
import {
  PricingToolbar,
  type PricingToolbarProps,
} from '../components/pricing-toolbar'
import {
  extractAllCapabilities,
  filterAndSortModels,
  filterByCapability,
  filterByMinContext,
  filterByQuotaType,
} from '../lib/filters'
import {
  extractGroupDescription,
  sortGroupsForDisplay,
} from '../lib/group-display'
import type { PricingModel } from '../types'

function toolbarProps(): PricingToolbarProps {
  return {
    filteredCount: 2,
    totalCount: 2,
    sortBy: 'name',
    tokenUnit: 'M',
    showRechargePrice: false,
    viewMode: 'card',
    quotaTypeFilter: 'all',
    endpointTypeFilter: 'all',
    vendorFilter: 'all',
    groupFilter: 'all',
    tagFilter: 'all',
    onSortChange: vi.fn(),
    onTokenUnitChange: vi.fn(),
    onRechargePriceChange: vi.fn(),
    onViewModeChange: vi.fn(),
    onQuotaTypeChange: vi.fn(),
    onEndpointTypeChange: vi.fn(),
    onVendorChange: vi.fn(),
    onGroupChange: vi.fn(),
    onTagChange: vi.fn(),
    vendors: [],
    groups: ['default', 'premium'],
    groupRatios: { default: 1, premium: 3 },
    tags: [],
    models: [],
    hasActiveFilters: false,
    activeFilterCount: 0,
    onClearFilters: vi.fn(),
  }
}

describe('pricing controls', () => {
  it.each<{
    name: string
    pricing: Partial<PricingModel>
    matches: string[]
  }>([
    { name: 'legacy token pricing', pricing: {}, matches: ['token'] },
    {
      name: 'legacy per-request pricing',
      pricing: { quota_type: 1, model_price: 0.01 },
      matches: ['request'],
    },
    {
      name: 'dynamic fixed pricing with a legacy token quota type',
      pricing: {
        billing_mode: 'tiered_expr',
        billing_expr: 'tier("request", fixed(0.01))',
      },
      matches: ['request'],
    },
    {
      name: 'free dynamic per-request pricing',
      pricing: {
        billing_mode: 'tiered_expr',
        billing_expr: 'v1:tier("free", fixed(0))',
      },
      matches: ['request'],
    },
    {
      name: 'request-dependent fixed tiers with an extra multiplier',
      pricing: {
        billing_mode: 'tiered_expr',
        billing_expr:
          '(param("quality") == "hd" ? tier("hd", fixed(0.02)) : tier("base", fixed(0.01))) * (header("x-fast") == "true" ? 2 : 1)',
      },
      matches: ['request'],
    },
    {
      name: 'mixed pricing across nested time tiers classified only as token-based',
      pricing: {
        billing_mode: 'tiered_expr',
        billing_expr:
          'hour("UTC") < 12 ? (len < 1000 ? tier("short", fixed(0.01)) : tier("long", p * 2 + c * 8)) : tier("night", fixed(0.02))',
      },
      matches: ['token'],
    },
    {
      name: 'mixed pricing overriding a legacy request quota type',
      pricing: {
        quota_type: 1,
        billing_mode: 'tiered_expr',
        billing_expr:
          'len < 1000 ? tier("short", fixed(0.01)) : tier("long", p * 2 + c * 8)',
      },
      matches: ['token'],
    },
    {
      name: 'dynamic token pricing overriding a legacy request quota type',
      pricing: {
        quota_type: 1,
        billing_mode: 'tiered_expr',
        billing_expr: 'tier("base", p * 2 + c * 8)',
      },
      matches: ['token'],
    },
    {
      name: 'token pricing with fixed syntax only in its tier label',
      pricing: {
        billing_mode: 'tiered_expr',
        billing_expr: 'tier("fixed(0.01)", p * 2)',
      },
      matches: ['token'],
    },
    {
      name: 'task usage retaining its separate category',
      pricing: {
        billing_mode: 'tiered_expr',
        billing_expr: 'tier("base", u("seconds") * 0.4)',
        billing_usage_schema: { seconds: { type: 'number', unit: 'second' } },
      },
      matches: ['task'],
    },
    {
      name: 'a plugin model whose ordinary requests pay a token ratio',
      pricing: {
        billing_usage_schema: { seconds: { type: 'number', unit: 'second' } },
        ordinary_pricing: true,
        billing_plugin_variants: [
          {
            plugin_key: 'alpha',
            plugin_name: 'Alpha',
            billing_mode: 'tiered_expr',
            billing_expr: '',
            billing_usage_schema: {
              seconds: { type: 'number', unit: 'second' },
            },
          },
        ],
      },
      matches: ['token'],
    },
    {
      name: 'a plugin model without ordinary requests retaining the task category',
      pricing: {
        billing_usage_schema: { seconds: { type: 'number', unit: 'second' } },
        billing_plugin_variants: [
          {
            plugin_key: 'alpha',
            plugin_name: 'Alpha',
            billing_mode: 'tiered_expr',
            billing_expr: '',
            billing_usage_schema: {
              seconds: { type: 'number', unit: 'second' },
            },
          },
        ],
      },
      matches: ['task'],
    },
    {
      name: 'unparseable dynamic pricing retaining its legacy category',
      pricing: {
        quota_type: 1,
        billing_mode: 'tiered_expr',
        billing_expr: 'tier("request", fixed(',
      },
      matches: ['request'],
    },
  ])(
    'keeps filter results and sidebar counts consistent for $name',
    ({ pricing, matches }) => {
      const model: PricingModel = {
        id: 1,
        model_name: 'pricing-model',
        quota_type: 0,
        model_ratio: 1,
        completion_ratio: 1,
        enable_groups: ['default'],
        ...pricing,
      }
      const models = [model]
      render(<PricingSidebar {...toolbarProps()} models={models} />)

      for (const [quotaType, label] of [
        ['token', 'Token-based'],
        ['request', 'Per Request'],
        ['task', 'Task billing'],
      ]) {
        const included = matches.includes(quotaType)
        expect(filterByQuotaType(models, quotaType)).toEqual(
          included ? [model] : []
        )
        expect(
          screen.getByRole('button', {
            name: new RegExp(`^${label}\\s*${included ? 1 : 0}$`),
          })
        ).toBeVisible()
      }
      expect(filterByQuotaType(models, 'all')).toEqual([model])
      expect(
        screen.getByRole('button', { name: /^All Models\s*1$/ })
      ).toBeVisible()
    }
  )

  it('matches the type filter and counts to the selected group when a model has both token and task prices', () => {
    const schema = { seconds: { type: 'number', unit: 'second' } } as const
    const ordinary: PricingModel = {
      id: 2,
      model_name: 'text',
      quota_type: 0,
      model_ratio: 1,
      completion_ratio: 1,
      enable_groups: ['default'],
    }
    const shared: PricingModel = {
      ...ordinary,
      id: 1,
      model_name: 'shared',
      enable_groups: ['default', 'premium'],
      ordinary_pricing: true,
      ordinary_pricing_groups: ['default'],
      billing_usage_schema: schema,
      billing_plugin_variants: [
        {
          plugin_key: 'video',
          plugin_name: 'Video',
          enable_groups: ['premium'],
          billing_expr: 'tier("video", u("seconds") * 0.4)',
          billing_usage_schema: schema,
        },
      ],
    }
    const models = [shared, ordinary]
    const props = { ...toolbarProps(), models }
    const filters = {
      group: 'premium',
      search: '',
      vendor: 'all',
      endpointType: 'all',
      tag: 'all',
      sortBy: 'name',
    }
    const { rerender } = render(<PricingSidebar {...props} />)
    expect(
      screen.getByRole('button', { name: /^Token-based\s*2$/ })
    ).toBeVisible()
    rerender(<PricingSidebar {...props} groupFilter='premium' />)
    expect(
      filterAndSortModels(models, { ...filters, quotaType: 'task' })
    ).toEqual([shared])
    expect(
      filterAndSortModels(models, { ...filters, quotaType: 'token' })
    ).toEqual([])
    expect(
      screen.getByRole('button', { name: /^Task billing\s*1$/ })
    ).toBeVisible()
    expect(
      screen.getByRole('button', { name: /^Token-based\s*0$/ })
    ).toBeVisible()
    expect(
      screen.getByRole('button', { name: /^All Models\s*1$/ })
    ).toBeVisible()
  })

  it('counts each model once per filter and updates counts when the catalog changes', () => {
    const props = toolbarProps()
    const base: PricingModel = {
      id: 1,
      model_name: 'text-model',
      vendor_name: 'Vendor A',
      quota_type: 0,
      model_ratio: 1,
      completion_ratio: 1,
      enable_groups: ['default'],
      tags: 'Chat,chat',
      supported_endpoint_types: ['openai', 'openai'],
    }
    const models: PricingModel[] = [
      base,
      {
        ...base,
        id: 2,
        model_name: 'image-model',
        quota_type: 1,
        tags: 'chat,Image',
        supported_endpoint_types: ['image-generation'],
      },
      {
        ...base,
        id: 3,
        model_name: 'task-model',
        vendor_name: 'Vendor B',
        tags: 'Video',
        supported_endpoint_types: ['openai-video'],
        billing_usage_schema: { seconds: { type: 'number', unit: 'second' } },
      },
    ]
    const sidebarProps = {
      ...props,
      vendors: [
        { id: 1, name: 'Vendor A' },
        { id: 2, name: 'Vendor B' },
      ],
      tags: ['Chat', 'Image', 'Video'],
    }
    const { rerender } = render(
      <PricingSidebar {...sidebarProps} models={models} />
    )

    expect(
      screen.getByRole('button', { name: /^All Vendors\s*3$/ })
    ).toBeVisible()
    expect(screen.getByRole('button', { name: /^Vendor A\s*2$/ })).toBeVisible()
    expect(screen.getByRole('button', { name: /^Vendor B\s*1$/ })).toBeVisible()
    expect(screen.getByRole('button', { name: /^Chat\s*2$/ })).toBeVisible()
    expect(screen.getByRole('button', { name: /^Chat\s*1$/ })).toBeVisible()
    expect(
      screen.getByRole('button', { name: /^Token-based\s*1$/ })
    ).toBeVisible()
    expect(
      screen.getByRole('button', { name: /^Per Request\s*1$/ })
    ).toBeVisible()
    expect(
      screen.getByRole('button', { name: /^Task billing\s*1$/ })
    ).toBeVisible()

    rerender(<PricingSidebar {...sidebarProps} models={[models[1]]} />)
    expect(
      screen.getByRole('button', { name: /^All Vendors\s*1$/ })
    ).toBeVisible()
    expect(screen.getByRole('button', { name: /^Vendor A\s*1$/ })).toBeVisible()
    expect(screen.queryByRole('button', { name: /^Vendor B\s*1$/ })).toBeNull()
    expect(screen.getByRole('button', { name: /^Chat\s*1$/ })).toBeVisible()
    expect(screen.getByRole('button', { name: /^Chat\s*0$/ })).toBeVisible()
    expect(
      screen.getByRole('button', { name: /^Token-based\s*0$/ })
    ).toBeVisible()
    expect(
      screen.getByRole('button', { name: /^Task billing\s*0$/ })
    ).toBeVisible()
  })

  it('changes the token unit and keeps the selected unit pressed when clicked again', async () => {
    const props = toolbarProps()
    const user = userEvent.setup()
    const { rerender } = render(<PricingToolbar {...props} />)
    await user.click(screen.getByRole('button', { name: '/1K' }))
    expect(props.onTokenUnitChange).toHaveBeenCalledWith('K')
    rerender(<PricingToolbar {...props} tokenUnit='K' />)
    const selected = screen.getByRole('button', { name: '/1K' })
    expect(selected).toHaveAttribute('aria-pressed', 'true')
    await user.click(selected)
    expect(selected).toHaveAttribute('aria-pressed', 'true')
    expect(props.onTokenUnitChange).toHaveBeenCalledTimes(1)
  })

  it('changes the recharge display mode with an accessible selected state', async () => {
    const props = toolbarProps()
    const user = userEvent.setup()
    const { rerender } = render(<PricingToolbar {...props} />)
    await user.click(screen.getByRole('button', { name: 'Recharge' }))
    expect(props.onRechargePriceChange).toHaveBeenCalledWith(true)
    rerender(<PricingToolbar {...props} showRechargePrice />)
    expect(screen.getByRole('button', { name: 'Recharge' })).toHaveAttribute(
      'aria-pressed',
      'true'
    )
    expect(screen.getByRole('button', { name: 'Standard' })).toHaveAttribute(
      'aria-pressed',
      'false'
    )
  })

  it('switches to table view with the keyboard and exposes the selected view', async () => {
    const props = toolbarProps()
    const user = userEvent.setup()
    const { rerender } = render(<PricingToolbar {...props} />)
    const tableButton = screen.getByRole('button', { name: 'Table view' })
    tableButton.focus()
    await user.keyboard('{Enter}')
    expect(props.onViewModeChange).toHaveBeenCalledWith('table')
    rerender(<PricingToolbar {...props} viewMode='table' />)
    expect(tableButton).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByRole('button', { name: 'Card view' })).toHaveAttribute(
      'aria-pressed',
      'false'
    )
  })

  it('selects price sorting from the shared dropdown', async () => {
    const props = toolbarProps()
    const user = userEvent.setup()
    render(<PricingToolbar {...props} />)
    await user.click(screen.getByRole('button', { name: 'Name' }))
    await user.click(
      screen.getByRole('menuitem', { name: 'Input Price: Low to High' })
    )
    expect(props.onSortChange).toHaveBeenCalledWith('input-price-low')
  })

  it('lists the model order sorts above the name and price sorts', async () => {
    const props = { ...toolbarProps(), sortBy: 'recommended' }
    const user = userEvent.setup()
    render(<PricingToolbar {...props} />)
    await user.click(screen.getByRole('button', { name: 'Recommended' }))
    const [orderGroup, otherGroup] = within(
      await screen.findByRole('menu')
    ).getAllByRole('group')
    expect(
      within(orderGroup)
        .getAllByRole('menuitem')
        .map((item) => item.textContent)
    ).toEqual(['Recommended', 'Most requests', 'Most tokens'])
    expect(within(otherGroup).getAllByRole('menuitem')[0]).toHaveTextContent(
      'Name'
    )
    await user.click(
      within(orderGroup).getByRole('menuitem', { name: 'Most requests' })
    )
    expect(props.onSortChange).toHaveBeenCalledWith('requests')
  })

  it('opens mobile filters from the left, selects a group, and restores focus on close', async () => {
    const props = toolbarProps()
    const user = userEvent.setup()
    const { rerender } = render(<PricingToolbar {...props} />)
    await user.click(screen.getByRole('button', { name: 'Filter' }))
    const dialog = await screen.findByRole('dialog', { name: 'Filter' })
    expect(dialog).toHaveAttribute('data-side', 'left')
    expect(within(dialog).getByRole('button', { name: 'Reset' })).toBeDisabled()
    await user.click(within(dialog).getByRole('button', { name: /premium/ }))
    expect(props.onGroupChange).toHaveBeenCalledWith('premium')
    rerender(
      <PricingToolbar
        {...props}
        groupFilter='premium'
        hasActiveFilters
        activeFilterCount={1}
      />
    )
    expect(
      within(dialog).getByRole('button', { name: /premium/ })
    ).toHaveAttribute('aria-pressed', 'true')
    await user.click(within(dialog).getByRole('button', { name: 'Reset' }))
    expect(props.onClearFilters).toHaveBeenCalledOnce()
    await user.keyboard('{Escape}')
    expect(await screen.findByRole('button', { name: /Filter/ })).toHaveFocus()
  })

  it('filters by capabilities and minimum context length and renders card spec pills', async () => {
    const models: PricingModel[] = [
      {
        id: 1,
        model_name: 'claude-sonnet-4-5',
        quota_type: 0,
        model_ratio: 1.5,
        completion_ratio: 5,
        enable_groups: ['default'],
        context_length: 200_000,
        max_output_tokens: 64_000,
        capabilities: [
          'reasoning',
          'vision',
          'tools',
          'caching',
          'structured_output',
        ],
      },
      {
        id: 2,
        model_name: 'gemini-2.5-pro',
        quota_type: 0,
        model_ratio: 1,
        completion_ratio: 4,
        enable_groups: ['default'],
        context_length: 1_048_576,
        capabilities: ['vision', 'web_search'],
      },
      {
        id: 3,
        model_name: 'legacy-chat',
        quota_type: 0,
        model_ratio: 0.5,
        completion_ratio: 2,
        enable_groups: ['default'],
        context_length: 16_000,
      },
    ]

    expect(extractAllCapabilities(models)).toEqual([
      'reasoning',
      'vision',
      'tools',
      'web_search',
      'structured_output',
      'caching',
    ])
    expect(
      filterByCapability(models, 'reasoning').map((m) => m.model_name)
    ).toEqual(['claude-sonnet-4-5'])
    expect(filterByMinContext(models, '200k').map((m) => m.model_name)).toEqual(
      ['claude-sonnet-4-5', 'gemini-2.5-pro']
    )
    expect(filterByMinContext(models, '1m').map((m) => m.model_name)).toEqual([
      'gemini-2.5-pro',
    ])

    const onCapabilityChange = vi.fn()
    const onMinContextChange = vi.fn()
    const user = userEvent.setup()
    render(
      <>
        <PricingSidebar
          {...toolbarProps()}
          models={models}
          capabilityFilter='all'
          minContextFilter='all'
          onCapabilityChange={onCapabilityChange}
          onMinContextChange={onMinContextChange}
        />
        <ModelCard model={models[0]} onClick={vi.fn()} />
      </>
    )

    await user.click(screen.getByRole('button', { name: /Reasoning\s*1/ }))
    expect(onCapabilityChange).toHaveBeenCalledWith('reasoning')
    await user.click(screen.getByRole('button', { name: /≥ 1M\s*1/ }))
    expect(onMinContextChange).toHaveBeenCalledWith('1m')

    const specsGroup = screen.getByRole('group', {
      name: 'Specifications & capabilities',
    })
    expect(within(specsGroup).getByText('200K')).toBeVisible()
    expect(within(specsGroup).getByText('Reasoning')).toBeVisible()
    expect(within(specsGroup).getByText('Vision')).toBeVisible()
    expect(within(specsGroup).getByText('Tools')).toBeVisible()
    expect(within(specsGroup).getByText('Structured output')).toBeVisible()
    expect(within(specsGroup).getByText('+1')).toBeVisible()
  })

  it('displays active filter pills in toolbar and clears individual or all filters', async () => {
    const props = {
      ...toolbarProps(),
      vendorFilter: 'OpenAI',
      groupFilter: 'premium',
      hasActiveFilters: true,
      activeFilterCount: 2,
    }
    const user = userEvent.setup()
    render(<PricingToolbar {...props} />)

    await user.click(screen.getByRole('button', { name: /Provider: OpenAI/ }))
    expect(props.onVendorChange).toHaveBeenCalledWith('all')

    await user.click(screen.getByRole('button', { name: 'Clear all' }))
    expect(props.onClearFilters).toHaveBeenCalledOnce()
  })

  it('keeps many groups compact in sidebar with pinned active selection, inline search, and expand/collapse toggle', async () => {
    const groups = Array.from(
      { length: 16 },
      (_, idx) => `tier-group-${idx + 1}`
    )
    const groupRatios = Object.fromEntries(
      groups.map((group, idx) => [group, [0.5, 1, 2][idx % 3]])
    )
    const groupDescriptions = {
      'tier-group-14': 'Anthropic discounted fast lane',
    }
    const onGroupChange = vi.fn()
    const user = userEvent.setup()

    const { rerender } = render(
      <PricingSidebar
        {...toolbarProps()}
        groups={groups}
        groupRatios={groupRatios}
        groupDescriptions={groupDescriptions}
        groupFilter='tier-group-14'
        onGroupChange={onGroupChange}
        hasActiveFilters
      />
    )

    // Pinned selected group + description strip remain visible while collapsed
    expect(
      screen.getByRole('button', { name: /tier-group-14/ })
    ).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByText('Anthropic discounted fast lane')).toBeVisible()
    expect(screen.queryByRole('button', { name: /tier-group-16/ })).toBeNull()

    // Expand all groups and collapse back
    const expandButton = screen.getByRole('button', { name: 'Show all (16)' })
    expect(expandButton).toHaveAttribute('aria-expanded', 'false')
    await user.click(expandButton)
    expect(screen.getByRole('button', { name: /tier-group-16/ })).toBeVisible()
    await user.click(screen.getByRole('button', { name: 'Show less' }))
    expect(screen.queryByRole('button', { name: /tier-group-16/ })).toBeNull()

    // Filter groups by description or name via inline search
    const searchInput = screen.getByRole('textbox', {
      name: 'Search groups...',
    })
    await user.type(searchInput, 'discounted')
    expect(screen.getByRole('button', { name: /tier-group-14/ })).toBeVisible()
    expect(screen.queryByRole('button', { name: /tier-group-1\b/ })).toBeNull()

    await user.clear(searchInput)
    await user.type(searchInput, 'non-existent-group')
    expect(screen.getByText('No group found.')).toBeVisible()

    await user.click(screen.getByRole('button', { name: 'Clear search' }))
    await user.click(screen.getByRole('button', { name: 'All Groups' }))
    expect(onGroupChange).toHaveBeenCalledWith('all')

    rerender(
      <PricingSidebar
        {...toolbarProps()}
        groups={groups}
        groupRatios={groupRatios}
        groupDescriptions={groupDescriptions}
        groupFilter='all'
        onGroupChange={onGroupChange}
      />
    )
    expect(screen.queryByText('Anthropic discounted fast lane')).toBeNull()
  })

  it('switches pricing group from the toolbar searchable combobox', async () => {
    const groups = Array.from({ length: 12 }, (_, idx) => `route-${idx + 1}`)
    const groupRatios = { 'route-11': 0.5, 'route-1': 1 }
    const groupDescriptions = { 'route-11': 'Economy Claude route' }
    const props = {
      ...toolbarProps(),
      groups,
      groupRatios,
      groupDescriptions,
    }
    const user = userEvent.setup()

    render(<PricingToolbar {...props} />)

    const trigger = screen.getByRole('combobox', {
      name: 'Select pricing group',
    })
    await user.click(trigger)
    const search = await screen.findByPlaceholderText('Search groups...')
    await user.type(search, 'Economy')
    await user.click(screen.getByRole('option', { name: /route-11/ }))
    expect(props.onGroupChange).toHaveBeenCalledWith('route-11')
  })

  it('extracts group descriptions from both backend string values and object shapes and prioritizes default/vip groups', () => {
    expect(extractGroupDescription('Anthropic 特惠线路')).toBe(
      'Anthropic 特惠线路'
    )
    expect(extractGroupDescription({ desc: 'Legacy desc' })).toBe('Legacy desc')
    expect(extractGroupDescription('   ')).toBeUndefined()
    expect(
      sortGroupsForDisplay([
        'backup-eu',
        'svip',
        'claude-eco',
        'default',
        'vip',
      ])
    ).toEqual(['default', 'vip', 'svip', 'backup-eu', 'claude-eco'])
  })
})
