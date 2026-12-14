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
import { useQuery } from '@tanstack/react-query'
import { ExternalLink } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { CopyButton } from '@/components/copy-button'
import { Dialog } from '@/components/dialog'
import { MultiSelect, type Option } from '@/components/multi-select'
import { Button, buttonVariants } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { getUserModels } from '@/lib/api'
import { requireServerSuccess } from '@/lib/server-error-message'

import { useAvailableApiAddresses } from '../../hooks/use-available-api-addresses'
import {
  buildMagpieImportURLs,
  MAGPIE_PROTOCOLS,
  normalizeApiRootUrl,
  validateMagpieBaseUrl,
  type MagpieProtocol,
} from '../../lib/import-links'
import { ApiAddressSelector } from './api-address-selector'

const PROTOCOL_CONFIGS: readonly {
  id: MagpieProtocol
  label: string
  suffix: string
}[] = [
  { id: 'chat', label: 'OpenAI Chat', suffix: '/v1' },
  { id: 'responses', label: 'OpenAI Responses', suffix: '/v1' },
  { id: 'anthropic', label: 'Anthropic Messages', suffix: '' },
  { id: 'gemini', label: 'Google Gemini', suffix: '/v1beta' },
]

interface Props {
  open: boolean
  onOpenChange: (open: boolean) => void
  tokenKey: string
}

export function MagpieDialog(props: Props) {
  const { t } = useTranslation()
  const { addresses, serverAddress, status } = useAvailableApiAddresses()
  const defaultAddress = addresses[0]?.url ?? ''
  const defaultName =
    (typeof status?.system_name === 'string' && status.system_name.trim()) ||
    'New API'

  const [selectedAddress, setSelectedAddress] = useState<string | null>(null)
  const [customName, setCustomName] = useState<string | null>(null)
  const [protocols, setProtocols] = useState<MagpieProtocol[]>([
    ...MAGPIE_PROTOCOLS,
  ])
  const [selectedModels, setSelectedModels] = useState<string[]>([])

  const apiAddress = selectedAddress ?? defaultAddress
  const name = customName ?? defaultName

  const { data: modelsData } = useQuery({
    queryKey: ['user-models-ccswitch'],
    queryFn: async () => requireServerSuccess(await getUserModels()),
    enabled: props.open,
    staleTime: 5 * 60 * 1000,
  })

  const modelOptions = useMemo<Option[]>(() => {
    const items = modelsData?.data ?? []
    return items.map((m) => ({ value: m, label: m }))
  }, [modelsData?.data])

  useEffect(() => {
    if (props.open) {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setSelectedAddress(null)
      setCustomName(null)
      setProtocols([...MAGPIE_PROTOCOLS])
      setSelectedModels([])
    }
  }, [props.open])

  const urlCheck = useMemo(
    () => validateMagpieBaseUrl(apiAddress),
    [apiAddress]
  )
  const rootBase = useMemo(() => normalizeApiRootUrl(apiAddress), [apiAddress])

  let addressWarning: string | null = null
  if (apiAddress.trim() && !urlCheck.valid) {
    addressWarning =
      urlCheck.reason === 'https_required'
        ? t('Magpie requires HTTPS for non-local API addresses')
        : t('Please enter a valid API address')
  }

  const siteWebsite =
    serverAddress ||
    (typeof window !== 'undefined' ? window.location.origin : '')
  const siteLogo = typeof status?.logo === 'string' ? status.logo : undefined

  const importUrls = useMemo(() => {
    if (!urlCheck.valid || !name.trim() || protocols.length === 0) {
      return null
    }
    return buildMagpieImportURLs({
      name,
      apiAddress,
      apiKey: props.tokenKey,
      protocols,
      models: selectedModels,
      website: siteWebsite,
      icon: siteLogo,
    })
  }, [
    apiAddress,
    name,
    props.tokenKey,
    protocols,
    selectedModels,
    siteLogo,
    siteWebsite,
    urlCheck.valid,
  ])

  const handleProtocolToggle = (protocol: MagpieProtocol, checked: boolean) => {
    setProtocols((prev) => {
      if (checked) {
        return prev.includes(protocol) ? prev : [...prev, protocol]
      }
      return prev.filter((item) => item !== protocol)
    })
  }

  const validateBeforeAction = (): boolean => {
    if (!urlCheck.valid) {
      toast.warning(
        urlCheck.reason === 'https_required'
          ? t('Magpie requires HTTPS for non-local API addresses')
          : t('Please enter a valid API address')
      )
      return false
    }
    if (!name.trim()) {
      toast.warning(t('Please enter a provider name'))
      return false
    }
    if (protocols.length === 0) {
      toast.warning(t('Please select at least one API protocol'))
      return false
    }
    return true
  }

  const handleOpenApp = () => {
    if (!validateBeforeAction() || !importUrls) return
    window.open(importUrls.appUrl, '_blank')
    props.onOpenChange(false)
  }

  return (
    <Dialog
      open={props.open}
      onOpenChange={props.onOpenChange}
      title={t('Import to Magpie')}
      description={t(
        'Add this API key as a provider in Magpie for Claude Code, Codex, Gemini CLI, and other agents.'
      )}
      contentClassName='sm:max-w-lg'
      contentHeight='auto'
      bodyClassName='space-y-4'
      footer={
        <>
          <Button variant='outline' onClick={() => props.onOpenChange(false)}>
            {t('Cancel')}
          </Button>
          <Button onClick={handleOpenApp}>{t('Open Magpie')}</Button>
        </>
      }
    >
      <div className='space-y-4'>
        <ApiAddressSelector
          id='magpie-api-address'
          value={apiAddress}
          onChange={setSelectedAddress}
          addresses={addresses}
          validationWarning={addressWarning}
        />

        <div className='space-y-2'>
          <Label htmlFor='magpie-name' required>
            {t('Name')}
          </Label>
          <Input
            id='magpie-name'
            value={name}
            onChange={(event) => setCustomName(event.target.value)}
            placeholder={defaultName}
          />
        </div>

        <div className='space-y-2'>
          <Label required>{t('API Protocols')}</Label>
          <div className='grid grid-cols-1 gap-2 sm:grid-cols-2'>
            {PROTOCOL_CONFIGS.map((protocol) => {
              const checked = protocols.includes(protocol.id)
              const endpointPreview = rootBase
                ? `${rootBase}${protocol.suffix}`
                : protocol.suffix || '/'
              return (
                <label
                  key={protocol.id}
                  htmlFor={`magpie-protocol-${protocol.id}`}
                  className='hover:bg-muted/40 flex cursor-pointer items-start gap-2.5 rounded-lg border p-2.5 transition-colors'
                >
                  <Checkbox
                    id={`magpie-protocol-${protocol.id}`}
                    checked={checked}
                    onCheckedChange={(nextChecked) =>
                      handleProtocolToggle(protocol.id, Boolean(nextChecked))
                    }
                    className='mt-0.5'
                  />
                  <span className='min-w-0 flex-1'>
                    <span className='block text-sm font-medium'>
                      {protocol.label}
                    </span>
                    <span className='text-muted-foreground block truncate font-mono text-xs'>
                      {endpointPreview}
                    </span>
                  </span>
                </label>
              )
            })}
          </div>
        </div>

        <div className='space-y-2'>
          <Label htmlFor='magpie-models'>{t('Models (Optional)')}</Label>
          <MultiSelect
            id='magpie-models'
            options={modelOptions}
            selected={selectedModels}
            onChange={setSelectedModels}
            placeholder={t('Auto-discover from /v1/models')}
            emptyText={t('No models found')}
            allowCreate
            maxVisibleChips={4}
          />
          <p className='text-muted-foreground text-xs'>
            {t(
              'Leave empty to let Magpie fetch models automatically from /v1/models.'
            )}
          </p>
        </div>

        {importUrls && (
          <div className='bg-muted/40 flex flex-wrap items-center justify-between gap-2 rounded-lg border px-3 py-2 text-xs'>
            <span className='text-muted-foreground'>
              {t(
                'Need to copy the CLI link or open via usemagpie.ai? Your key stays in the URL fragment.'
              )}
            </span>
            <div className='flex shrink-0 items-center gap-1.5'>
              <CopyButton
                value={importUrls.appUrl}
                variant='outline'
                size='sm'
                tooltip={t('Copy Magpie import link')}
                aria-label={t('Copy Magpie import link')}
              >
                {t('Copy Link')}
              </CopyButton>
              <a
                href={importUrls.webUrl}
                target='_blank'
                rel='noopener noreferrer'
                className={buttonVariants({ variant: 'outline', size: 'sm' })}
              >
                <ExternalLink className='size-3.5' aria-hidden='true' />
                {t('Open via Web')}
              </a>
            </div>
          </div>
        )}
      </div>
    </Dialog>
  )
}
