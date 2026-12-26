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
import { ChevronsUpDown, Layers } from 'lucide-react'
import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { Button } from '@/components/ui/button'
import {
  Command,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  CommandSeparator,
} from '@/components/ui/command'
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from '@/components/ui/popover'
import { toIntlLocale } from '@/i18n/languages'
import { formatNumber } from '@/lib/format'
import { cn } from '@/lib/utils'

import { FILTER_ALL } from '../constants'
import {
  formatGroupRatio,
  getGroupRatioBadgeClass,
  sortGroupsForDisplay,
} from '../lib/group-display'

export interface PricingGroupSwitcherProps {
  groups: string[]
  groupFilter: string
  groupRatios?: Record<string, number>
  groupDescriptions?: Record<string, string>
  groupModelCounts?: Map<string, number>
  totalModelsCount: number
  onGroupChange: (value: string) => void
}

export function PricingGroupSwitcher(props: PricingGroupSwitcherProps) {
  const { t, i18n } = useTranslation()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  const [open, setOpen] = useState(false)
  const [searchQuery, setSearchQuery] = useState('')

  const isFiltered = props.groupFilter !== FILTER_ALL
  const activeRatio = isFiltered
    ? props.groupRatios?.[props.groupFilter]
    : undefined
  const activeRatioLabel = formatGroupRatio(activeRatio)

  const orderedGroups = useMemo(
    () => sortGroupsForDisplay(props.groups),
    [props.groups]
  )

  const filteredGroups = useMemo(() => {
    const query = searchQuery.trim().toLowerCase()
    if (!query) return orderedGroups

    return orderedGroups.filter((group) => {
      const desc = props.groupDescriptions?.[group] ?? ''
      const ratio = props.groupRatios?.[group]
      const ratioStr = formatGroupRatio(ratio) ?? ''
      const searchable =
        `${group} ${desc} ${ratioStr} ${ratio ?? ''}`.toLowerCase()
      return searchable.includes(query)
    })
  }, [orderedGroups, props.groupDescriptions, props.groupRatios, searchQuery])

  const handleOpenChange = (nextOpen: boolean) => {
    setOpen(nextOpen)
    if (!nextOpen) {
      setSearchQuery('')
    }
  }

  const handleSelect = (value: string) => {
    props.onGroupChange(value)
    setOpen(false)
    setSearchQuery('')
  }

  if (props.groups.length === 0) {
    return null
  }

  return (
    <Popover open={open} onOpenChange={handleOpenChange}>
      <PopoverTrigger
        render={
          <Button
            type='button'
            variant='outline'
            role='combobox'
            size='sm'
            aria-expanded={open}
            aria-label={t('Select pricing group')}
            className={cn(
              'h-8 max-w-[210px] gap-1.5 rounded-lg px-2.5 text-xs font-medium transition-colors',
              isFiltered &&
                'border-primary/40 bg-primary/10 text-primary hover:bg-primary/15 hover:text-primary'
            )}
          />
        }
      >
        <Layers
          aria-hidden
          className={cn(
            'size-3.5 shrink-0',
            isFiltered ? 'text-primary' : 'text-sky-500'
          )}
        />
        <span className='truncate'>
          {isFiltered ? props.groupFilter : t('All Groups')}
        </span>
        {activeRatioLabel && (
          <span
            className={cn(
              'shrink-0 rounded px-1 py-0.5 font-mono text-[10px] leading-none tabular-nums',
              getGroupRatioBadgeClass(true, activeRatio)
            )}
          >
            {activeRatioLabel}
          </span>
        )}
        {!isFiltered && props.groups.length > 1 && (
          <span className='bg-muted text-muted-foreground shrink-0 rounded px-1 py-0.5 font-mono text-[10px] leading-none tabular-nums'>
            {formatNumber(props.groups.length, locale)}
          </span>
        )}
        <ChevronsUpDown
          aria-hidden
          className='text-muted-foreground/70 size-3 shrink-0'
        />
      </PopoverTrigger>

      <PopoverContent
        align='end'
        sideOffset={6}
        className='border-border/80 bg-popover w-72 rounded-xl border p-0 shadow-lg'
      >
        <Command shouldFilter={false} className='rounded-xl p-1'>
          <CommandInput
            value={searchQuery}
            onValueChange={setSearchQuery}
            placeholder={t('Search groups...')}
            className='h-8 text-xs'
          />
          <CommandList className='hover-scrollbar max-h-[280px]'>
            {!searchQuery.trim() && (
              <>
                <CommandGroup>
                  <CommandItem
                    value={FILTER_ALL}
                    data-checked={!isFiltered}
                    onSelect={() => handleSelect(FILTER_ALL)}
                    className='rounded-lg px-2 py-1.5 text-xs'
                  >
                    <Layers
                      aria-hidden
                      className='text-muted-foreground size-3.5 shrink-0'
                    />
                    <span className='min-w-0 flex-1 truncate font-medium'>
                      {t('All Groups')}
                    </span>
                    <span className='text-muted-foreground shrink-0 font-mono text-[11px] tabular-nums'>
                      {formatNumber(props.totalModelsCount, locale)}
                    </span>
                  </CommandItem>
                </CommandGroup>
                <CommandSeparator className='my-1' />
              </>
            )}

            {filteredGroups.length === 0 ? (
              <div className='text-muted-foreground py-6 text-center text-xs'>
                {t('No group found.')}
              </div>
            ) : (
              <CommandGroup
                heading={`${t('Groups')} (${formatNumber(filteredGroups.length, locale)})`}
              >
                {filteredGroups.map((group) => {
                  const active = props.groupFilter === group
                  const ratio = props.groupRatios?.[group]
                  const ratioLabel = formatGroupRatio(ratio)
                  const desc = props.groupDescriptions?.[group]
                  const modelCount = props.groupModelCounts?.get(group)

                  return (
                    <CommandItem
                      key={group}
                      value={group}
                      data-checked={active}
                      onSelect={() => handleSelect(group)}
                      className='items-center gap-2 rounded-lg px-2 py-1.5 text-xs'
                    >
                      <div className='min-w-0 flex-1'>
                        <div className='truncate font-medium'>{group}</div>
                        {desc && desc !== group && (
                          <div className='text-muted-foreground truncate text-[11px]'>
                            {desc}
                          </div>
                        )}
                      </div>
                      <div className='flex shrink-0 items-center gap-1.5'>
                        {ratioLabel && (
                          <span
                            className={cn(
                              'rounded px-1.5 py-0.5 font-mono text-[10px] leading-none tabular-nums',
                              getGroupRatioBadgeClass(active, ratio)
                            )}
                          >
                            {ratioLabel}
                          </span>
                        )}
                        {modelCount != null && (
                          <span className='text-muted-foreground/80 min-w-[1.5rem] text-right font-mono text-[11px] tabular-nums'>
                            {formatNumber(modelCount, locale)}
                          </span>
                        )}
                      </div>
                    </CommandItem>
                  )
                })}
              </CommandGroup>
            )}
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  )
}
