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
import type { UseFormReturn } from 'react-hook-form'
import { useTranslation } from 'react-i18next'

import { SideDrawerSection } from '@/components/drawer-layout'
import { Button } from '@/components/ui/button'
import {
  FormControl,
  FormDescription,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from '@/components/ui/form'
import { Input } from '@/components/ui/input'

import {
  CONTEXT_LENGTH_PRESETS,
  MAX_OUTPUT_PRESETS,
  getCapabilityOptions,
  getModalityOptions,
} from '../../constants'
import type { ModelFormInput, ModelFormValues } from '../../lib/model-form'

function toggleItem(current: string[], value: string): string[] {
  if (current.includes(value)) {
    return current.filter((item) => item !== value)
  }
  return [...current, value]
}

export function ModelSpecsSection(props: {
  form: UseFormReturn<ModelFormInput, unknown, ModelFormValues>
}) {
  const { t } = useTranslation()
  const modalityOptions = getModalityOptions(t)
  const capabilityOptions = getCapabilityOptions(t)

  return (
    <SideDrawerSection>
      <div className='space-y-0.5'>
        <h3 className='text-sm font-semibold'>
          {t('Specifications & capabilities')}
        </h3>
        <p className='text-muted-foreground text-xs'>
          {t(
            'Displayed in the model square cards, filters, and details drawer.'
          )}
        </p>
      </div>

      <div className='grid gap-4 sm:grid-cols-2'>
        <FormField
          control={props.form.control}
          name='context_length'
          render={({ field }) => (
            <FormItem>
              <FormLabel>{t('Context length')}</FormLabel>
              <FormControl>
                <Input
                  type='number'
                  min={0}
                  step={1024}
                  placeholder='128000'
                  value={field.value ? String(field.value) : ''}
                  onChange={(event) => {
                    const parsed = Number.parseInt(event.target.value, 10)
                    field.onChange(
                      Number.isFinite(parsed) && parsed > 0 ? parsed : 0
                    )
                  }}
                />
              </FormControl>
              <div className='flex flex-wrap gap-1.5 pt-1'>
                {CONTEXT_LENGTH_PRESETS.map((preset) => (
                  <Button
                    key={preset.label}
                    type='button'
                    size='xs'
                    variant={
                      field.value === preset.value ? 'default' : 'outline'
                    }
                    onClick={() =>
                      props.form.setValue('context_length', preset.value, {
                        shouldDirty: true,
                      })
                    }
                  >
                    {preset.label}
                  </Button>
                ))}
              </div>
              <FormMessage />
            </FormItem>
          )}
        />

        <FormField
          control={props.form.control}
          name='max_output_tokens'
          render={({ field }) => (
            <FormItem>
              <FormLabel>{t('Max output tokens')}</FormLabel>
              <FormControl>
                <Input
                  type='number'
                  min={0}
                  step={1024}
                  placeholder='16384'
                  value={field.value ? String(field.value) : ''}
                  onChange={(event) => {
                    const parsed = Number.parseInt(event.target.value, 10)
                    field.onChange(
                      Number.isFinite(parsed) && parsed > 0 ? parsed : 0
                    )
                  }}
                />
              </FormControl>
              <div className='flex flex-wrap gap-1.5 pt-1'>
                {MAX_OUTPUT_PRESETS.map((preset) => (
                  <Button
                    key={preset.label}
                    type='button'
                    size='xs'
                    variant={
                      field.value === preset.value ? 'default' : 'outline'
                    }
                    onClick={() =>
                      props.form.setValue('max_output_tokens', preset.value, {
                        shouldDirty: true,
                      })
                    }
                  >
                    {preset.label}
                  </Button>
                ))}
              </div>
              <FormMessage />
            </FormItem>
          )}
        />
      </div>

      <div className='grid gap-4 sm:grid-cols-3'>
        <FormField
          control={props.form.control}
          name='knowledge_cutoff'
          render={({ field }) => (
            <FormItem>
              <FormLabel>{t('Knowledge cutoff')}</FormLabel>
              <FormControl>
                <Input placeholder='2025-07' {...field} />
              </FormControl>
              <FormMessage />
            </FormItem>
          )}
        />

        <FormField
          control={props.form.control}
          name='release_date'
          render={({ field }) => (
            <FormItem>
              <FormLabel>{t('Release date')}</FormLabel>
              <FormControl>
                <Input placeholder='2025-09-29' {...field} />
              </FormControl>
              <FormMessage />
            </FormItem>
          )}
        />

        <FormField
          control={props.form.control}
          name='parameter_count'
          render={({ field }) => (
            <FormItem>
              <FormLabel>{t('Parameter count')}</FormLabel>
              <FormControl>
                <Input placeholder='70B / 235B-A22B' {...field} />
              </FormControl>
              <FormMessage />
            </FormItem>
          )}
        />
      </div>

      <div className='grid gap-4 sm:grid-cols-2'>
        <FormField
          control={props.form.control}
          name='input_modalities'
          render={({ field }) => {
            const selected = field.value ?? []
            return (
              <FormItem>
                <FormLabel>{t('Input modalities')}</FormLabel>
                <div className='flex flex-wrap gap-1.5'>
                  {modalityOptions.map((option) => {
                    const active = selected.includes(option.value)
                    return (
                      <Button
                        key={option.value}
                        type='button'
                        size='xs'
                        variant={active ? 'default' : 'outline'}
                        aria-pressed={active}
                        onClick={() =>
                          field.onChange(toggleItem(selected, option.value))
                        }
                      >
                        {option.label}
                      </Button>
                    )
                  })}
                </div>
                <FormMessage />
              </FormItem>
            )
          }}
        />

        <FormField
          control={props.form.control}
          name='output_modalities'
          render={({ field }) => {
            const selected = field.value ?? []
            return (
              <FormItem>
                <FormLabel>{t('Output modalities')}</FormLabel>
                <div className='flex flex-wrap gap-1.5'>
                  {modalityOptions.map((option) => {
                    const active = selected.includes(option.value)
                    return (
                      <Button
                        key={option.value}
                        type='button'
                        size='xs'
                        variant={active ? 'default' : 'outline'}
                        aria-pressed={active}
                        onClick={() =>
                          field.onChange(toggleItem(selected, option.value))
                        }
                      >
                        {option.label}
                      </Button>
                    )
                  })}
                </div>
                <FormMessage />
              </FormItem>
            )
          }}
        />
      </div>

      <FormField
        control={props.form.control}
        name='capabilities'
        render={({ field }) => {
          const selected = field.value ?? []
          return (
            <FormItem>
              <FormLabel>{t('Capabilities')}</FormLabel>
              <div className='flex flex-wrap gap-1.5'>
                {capabilityOptions.map((option) => {
                  const active = selected.includes(option.value)
                  return (
                    <Button
                      key={option.value}
                      type='button'
                      size='xs'
                      variant={active ? 'default' : 'outline'}
                      aria-pressed={active}
                      onClick={() =>
                        field.onChange(toggleItem(selected, option.value))
                      }
                    >
                      {option.label}
                    </Button>
                  )
                })}
              </div>
              <FormDescription>
                {t('Select supported capabilities to highlight in the catalog')}
              </FormDescription>
              <FormMessage />
            </FormItem>
          )
        }}
      />
    </SideDrawerSection>
  )
}
