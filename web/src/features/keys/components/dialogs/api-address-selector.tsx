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
import { Loader2, Zap } from 'lucide-react'
import { type ReactNode, useCallback, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { StatusBadge } from '@/components/status-badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import {
  getDefaultPingStatus,
  getLatencyColorClass,
  testUrlLatency,
} from '@/features/dashboard/lib/api-info'
import type { PingStatusMap } from '@/features/dashboard/types'
import { getBgColorClass } from '@/lib/colors'
import { cn } from '@/lib/utils'

import type { ApiAddressOption } from '../../hooks/use-available-api-addresses'
import { isValidHttpUrl } from '../../lib/import-links'

const CUSTOM_ADDRESS_VALUE = '__custom__'

interface ApiAddressSelectorProps {
  id: string
  value: string
  onChange: (url: string) => void
  addresses: readonly ApiAddressOption[]
  label?: string
  validationWarning?: string | null
}

export function ApiAddressSelector(props: ApiAddressSelectorProps) {
  const { t } = useTranslation()
  const [customMode, setCustomMode] = useState(false)
  const [pingStatus, setPingStatus] = useState<PingStatusMap>({})
  const [testingAll, setTestingAll] = useState(false)

  const matchedOption = useMemo(
    () => props.addresses.find((item) => item.url === props.value),
    [props.addresses, props.value]
  )
  const isCustom = customMode || (!matchedOption && Boolean(props.value))
  const selectValue = isCustom ? CUSTOM_ADDRESS_VALUE : props.value
  const currentUrl = props.value.trim()
  const currentPing =
    (currentUrl ? pingStatus[currentUrl] : undefined) || getDefaultPingStatus()

  const selectItems = useMemo(
    () => [
      ...props.addresses.map((item) => ({
        value: item.url,
        label: item.route,
      })),
      {
        value: CUSTOM_ADDRESS_VALUE,
        label: t('Custom URL'),
      },
    ],
    [props.addresses, t]
  )

  const handleTestSingle = useCallback(
    async (urlToTest: string) => {
      const trimmed = urlToTest.trim()
      if (!isValidHttpUrl(trimmed)) {
        toast.warning(t('Please enter a valid API address'))
        return
      }
      setPingStatus((prev) => ({
        ...prev,
        [trimmed]: { latency: null, testing: true, error: false },
      }))
      const result = await testUrlLatency(trimmed)
      setPingStatus((prev) => ({ ...prev, [trimmed]: result }))
    },
    [t]
  )

  const handleTestAll = useCallback(async () => {
    const urls = props.addresses
      .map((item) => item.url.trim())
      .filter((url) => isValidHttpUrl(url))
    if (urls.length === 0) return

    setTestingAll(true)
    setPingStatus((prev) => {
      const next = { ...prev }
      for (const url of urls) {
        next[url] = { latency: null, testing: true, error: false }
      }
      return next
    })

    try {
      await Promise.all(
        urls.map(async (url) => {
          const result = await testUrlLatency(url)
          setPingStatus((prev) => ({ ...prev, [url]: result }))
        })
      )
    } finally {
      setTestingAll(false)
    }
  }, [props.addresses])

  const handleSelectChange = (nextValue: string | null) => {
    if (!nextValue) return
    if (nextValue === CUSTOM_ADDRESS_VALUE) {
      setCustomMode(true)
      return
    }
    setCustomMode(false)
    props.onChange(nextValue)
  }

  let statusIndicator: ReactNode = null
  if (currentPing.testing) {
    statusIndicator = (
      <StatusBadge
        label={t('Testing...')}
        variant='warning'
        pulse
        copyable={false}
      />
    )
  } else if (currentPing.latency !== null) {
    statusIndicator = (
      <StatusBadge
        variant='success'
        label={`${currentPing.latency}${t('ms')}`}
        className={cn(
          'font-mono font-medium',
          getLatencyColorClass(currentPing.latency)
        )}
        copyable={false}
      />
    )
  } else if (currentPing.error) {
    statusIndicator = (
      <StatusBadge label={t('Unreachable')} variant='danger' copyable={false} />
    )
  }

  return (
    <div className='space-y-2'>
      <div className='flex items-center justify-between gap-2'>
        <Label htmlFor={props.id}>{props.label ?? t('API Address')}</Label>
        <div className='flex items-center gap-1.5'>
          {statusIndicator}
          {props.addresses.length > 1 && (
            <Button
              type='button'
              variant='ghost'
              size='sm'
              onClick={() => void handleTestAll()}
              disabled={testingAll}
              className='text-muted-foreground hover:text-foreground h-6 px-2 text-xs'
            >
              {testingAll ? (
                <Loader2 className='size-3 animate-spin' aria-hidden='true' />
              ) : (
                <Zap className='size-3' aria-hidden='true' />
              )}
              {t('Test All')}
            </Button>
          )}
        </div>
      </div>

      <div className='flex items-center gap-2'>
        <Select
          items={selectItems}
          value={selectValue}
          onValueChange={handleSelectChange}
        >
          <SelectTrigger
            id={props.id}
            aria-label={props.label ?? t('API Address')}
            className='min-w-0 flex-1'
          >
            <SelectValue placeholder={t('Select API address')} />
          </SelectTrigger>
          <SelectContent alignItemWithTrigger={false}>
            <SelectGroup>
              {props.addresses.map((item) => {
                const itemPing = pingStatus[item.url]
                return (
                  <SelectItem key={item.url} value={item.url}>
                    <span className='flex min-w-0 flex-1 items-center gap-2'>
                      {item.color && (
                        <span
                          className={cn(
                            'inline-block size-2 shrink-0 rounded-full',
                            getBgColorClass(item.color)
                          )}
                          aria-hidden='true'
                        />
                      )}
                      <span className='truncate'>{item.route}</span>
                      {itemPing?.latency !== null &&
                        itemPing?.latency !== undefined &&
                        !itemPing.testing && (
                          <span
                            className={cn(
                              'ml-auto shrink-0 font-mono text-xs',
                              getLatencyColorClass(itemPing.latency)
                            )}
                          >
                            {`${itemPing.latency}${t('ms')}`}
                          </span>
                        )}
                      {itemPing?.error && !itemPing.testing && (
                        <span className='text-destructive ml-auto shrink-0 text-xs'>
                          {t('Unreachable')}
                        </span>
                      )}
                    </span>
                  </SelectItem>
                )
              })}
              <SelectItem value={CUSTOM_ADDRESS_VALUE}>
                {t('Custom URL')}
              </SelectItem>
            </SelectGroup>
          </SelectContent>
        </Select>

        <Button
          type='button'
          variant='outline'
          size='sm'
          onClick={() => void handleTestSingle(props.value)}
          disabled={currentPing.testing || !currentUrl}
          className='shrink-0'
        >
          {currentPing.testing ? (
            <Loader2 className='size-3.5 animate-spin' aria-hidden='true' />
          ) : (
            <Zap className='size-3.5' aria-hidden='true' />
          )}
          {t('Test Address')}
        </Button>
      </div>

      {isCustom ? (
        <Input
          id={`${props.id}-custom`}
          type='url'
          aria-label={t('Custom API Address')}
          value={props.value}
          onChange={(event) => props.onChange(event.target.value)}
          placeholder='https://api.example.com'
        />
      ) : (
        matchedOption && (
          <div className='text-muted-foreground space-y-0.5 text-xs'>
            <div className='font-mono break-all'>{matchedOption.url}</div>
            {matchedOption.description && (
              <div className='break-words'>{matchedOption.description}</div>
            )}
          </div>
        )
      )}

      {props.validationWarning && (
        <p className='text-destructive text-xs'>{props.validationWarning}</p>
      )}
    </div>
  )
}
