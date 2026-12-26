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
  Globe,
  Mail,
  ShieldCheck,
  SlidersHorizontal,
} from 'lucide-react'
import { type ReactNode, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { Badge } from '@/components/ui/badge'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { cn } from '@/lib/utils'

import {
  requestPluginFieldVisible,
  type RequestPluginConfigDraft,
  type RequestPluginFieldError,
} from '../lib/request-plugins'
import type { RequestPluginConfigField } from '../types'

type ModerationTabId = 'general' | 'domestic' | 'omni' | 'local' | 'notify'

const GENERAL_FIELDS = [
  'actionMode',
  'cloudTriggerMode',
  'routingStrategy',
  'fallbackOnError',
  'onModerationError',
  'returnRejectedPrompt',
  'message',
] as const

const DOMESTIC_FIELDS = [
  'enableDomestic',
  'domesticProvider',
  'domesticBlockLevel',
  'aliyunUrl',
  'aliyunAccessKeyId',
  'aliyunAccessKeySecret',
  'aliyunService',
  'aliyunReplyService',
  'tencentUrl',
  'tencentRegion',
  'tencentSecretId',
  'tencentSecretKey',
  'tencentBizType',
  'baiduUrl',
  'baiduAccessToken',
  'baiduApiKey',
  'baiduSecretKey',
  'chatGuardUrl',
  'chatGuardApiKey',
  'chatGuardModel',
  'chatGuardPrompt',
  'webhookUrl',
  'webhookAuthHeader',
  'webhookToken',
  'webhookExtraBody',
  'webhookVerdictPath',
] as const

const OMNI_FIELDS = [
  'enableOmni',
  'omniUrl',
  'omniApiKey',
  'omniModel',
  'omniScoreThreshold',
  'omniCategories',
  'omniCheckImages',
] as const

const LOCAL_FIELDS = [
  'localJailbreakGuard',
  'sensitivity',
  'scope',
  'checkToolOutputs',
  'checkAttachments',
  'allowKeywords',
  'extraBlockKeywords',
] as const

const REPLY_FIELDS = ['replies', 'canaryTokens', 'replyCloudCheck'] as const

const EMAIL_FIELDS = [
  'emailNotifyEnabled',
  'emailIncludePrompt',
  'emailNotifyOnAudit',
  'emailCooldownMinutes',
  'emailSubject',
  'emailExtraNote',
  'emailAdminCC',
] as const

const KNOWN_FIELDS = new Set<string>([
  ...GENERAL_FIELDS,
  ...DOMESTIC_FIELDS,
  ...OMNI_FIELDS,
  ...LOCAL_FIELDS,
  ...REPLY_FIELDS,
  ...EMAIL_FIELDS,
])

const DOMESTIC_PROVIDER_LABELS: Record<string, string> = {
  aliyun_green: 'Aliyun',
  tencent_tms: 'Tencent TMS',
  baidu_censor: 'Baidu',
  chat_guard: 'Guard LLM',
  custom_webhook: 'Webhook',
}

type UniversalModerationConfigTabsProps = {
  properties: Record<string, RequestPluginConfigField>
  draft: RequestPluginConfigDraft
  errors: Record<string, RequestPluginFieldError>
  showAllErrors?: boolean
  touched: ReadonlySet<string>
  renderField: (name: string) => ReactNode
}

function isFieldErrorShown(
  name: string,
  errors: Record<string, RequestPluginFieldError>,
  touched: ReadonlySet<string>,
  showAllErrors?: boolean
): boolean {
  if (showAllErrors) {
    return Object.keys(errors).some(
      (path) => path === name || path.startsWith(`${name}.`)
    )
  }
  return Object.keys(errors).some(
    (path) =>
      (path === name || path.startsWith(`${name}.`)) && touched.has(path)
  )
}

function getChannelModeLabel(
  domesticOn: boolean,
  omniOn: boolean,
  cloudMode: string
): string {
  if (cloudMode === 'local_only') return 'Local only'
  if (domesticOn && omniOn) return 'Dual channels active'
  if (domesticOn) return 'Domestic only'
  if (omniOn) return 'OpenAI Omni only'
  return 'Local only'
}

export function UniversalModerationConfigTabs(
  props: UniversalModerationConfigTabsProps
) {
  const { t } = useTranslation()
  const [activeTab, setActiveTab] = useState<ModerationTabId>('general')

  const extraGeneralFields = useMemo(
    () =>
      Object.keys(props.properties).filter((name) => !KNOWN_FIELDS.has(name)),
    [props.properties]
  )

  const generalFieldList = useMemo(
    () => [...GENERAL_FIELDS, ...extraGeneralFields],
    [extraGeneralFields]
  )

  const domesticEnabled = props.draft.enableDomestic === true
  const omniEnabled = props.draft.enableOmni === true
  const localEnabled = props.draft.localJailbreakGuard !== false
  const notifyEnabled =
    props.draft.replies === true || props.draft.emailNotifyEnabled === true
  const cloudMode =
    typeof props.draft.cloudTriggerMode === 'string'
      ? props.draft.cloudTriggerMode
      : 'always'
  const domesticProvider =
    typeof props.draft.domesticProvider === 'string'
      ? props.draft.domesticProvider
      : 'aliyun_green'

  const tabErrorState = useMemo(() => {
    const hasTabError = (fields: readonly string[]) =>
      fields.some((name) => {
        const field = props.properties[name]
        if (!field) return false
        if (!requestPluginFieldVisible(field, props.properties, props.draft)) {
          return false
        }
        return isFieldErrorShown(
          name,
          props.errors,
          props.touched,
          props.showAllErrors
        )
      })
    return {
      general: hasTabError(generalFieldList),
      domestic: hasTabError(DOMESTIC_FIELDS),
      omni: hasTabError(OMNI_FIELDS),
      local: hasTabError(LOCAL_FIELDS),
      notify: hasTabError([...REPLY_FIELDS, ...EMAIL_FIELDS]),
    }
  }, [
    generalFieldList,
    props.draft,
    props.errors,
    props.properties,
    props.showAllErrors,
    props.touched,
  ])

  const renderFieldGroup = (fields: readonly string[]) => {
    const rendered = fields
      .map((name) => props.renderField(name))
      .filter(Boolean)
    if (rendered.length === 0) return null
    return <div className='divide-y rounded-xl border'>{rendered}</div>
  }

  const tabs: {
    id: ModerationTabId
    label: string
    icon: typeof SlidersHorizontal
    active: boolean
    hasError: boolean
  }[] = [
    {
      id: 'general',
      label: t('General'),
      icon: SlidersHorizontal,
      active: false,
      hasError: tabErrorState.general,
    },
    {
      id: 'domestic',
      label: t('Domestic'),
      icon: Building2,
      active: domesticEnabled && cloudMode !== 'local_only',
      hasError: tabErrorState.domestic,
    },
    {
      id: 'omni',
      label: t('OpenAI Omni'),
      icon: Globe,
      active: omniEnabled && cloudMode !== 'local_only',
      hasError: tabErrorState.omni,
    },
    {
      id: 'local',
      label: t('Local guard'),
      icon: ShieldCheck,
      active: localEnabled,
      hasError: tabErrorState.local,
    },
    {
      id: 'notify',
      label: t('Reply & email'),
      icon: Mail,
      active: notifyEnabled,
      hasError: tabErrorState.notify,
    },
  ]

  const modeLabel = getChannelModeLabel(domesticEnabled, omniEnabled, cloudMode)
  const domesticProviderShort =
    DOMESTIC_PROVIDER_LABELS[domesticProvider] ?? domesticProvider

  return (
    <div className='space-y-3'>
      <div className='bg-muted/30 flex flex-wrap items-center justify-between gap-2 rounded-xl border px-3.5 py-2.5'>
        <div className='flex flex-wrap items-center gap-2'>
          <button
            type='button'
            className='hover:bg-muted inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-medium transition-colors'
            onClick={() => setActiveTab('domestic')}
          >
            <span
              aria-hidden='true'
              className={cn(
                'size-2 rounded-full',
                domesticEnabled && cloudMode !== 'local_only'
                  ? 'bg-emerald-500'
                  : 'bg-muted-foreground/40'
              )}
            />
            <span>{t('Domestic')}</span>
            <span className='text-muted-foreground'>
              {domesticEnabled && cloudMode !== 'local_only'
                ? t(domesticProviderShort)
                : t('Off')}
            </span>
          </button>
          <button
            type='button'
            className='hover:bg-muted inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-medium transition-colors'
            onClick={() => setActiveTab('omni')}
          >
            <span
              aria-hidden='true'
              className={cn(
                'size-2 rounded-full',
                omniEnabled && cloudMode !== 'local_only'
                  ? 'bg-emerald-500'
                  : 'bg-muted-foreground/40'
              )}
            />
            <span>{t('OpenAI Omni')}</span>
            <span className='text-muted-foreground'>
              {omniEnabled && cloudMode !== 'local_only'
                ? t('On')
                : t('Off')}
            </span>
          </button>
        </div>
        <Badge
          variant={
            domesticEnabled && omniEnabled && cloudMode !== 'local_only'
              ? 'default'
              : 'secondary'
          }
        >
          {t(modeLabel)}
        </Badge>
      </div>

      <Tabs
        value={activeTab}
        onValueChange={(value) => setActiveTab(value as ModerationTabId)}
        className='gap-3'
      >
        <TabsList className='h-auto w-full flex-wrap justify-start gap-1 p-1'>
          {tabs.map((tab) => (
            <TabsTrigger
              key={tab.id}
              value={tab.id}
              className='h-8 flex-none px-2.5 text-xs sm:text-sm'
            >
              <tab.icon aria-hidden='true' className='size-3.5' />
              <span>{tab.label}</span>
              {tab.hasError && (
                <span
                  aria-label={t('Has errors')}
                  className='bg-destructive size-1.5 rounded-full'
                />
              )}
              {!tab.hasError && tab.active && (
                <span
                  aria-hidden='true'
                  className='size-1.5 rounded-full bg-emerald-500'
                />
              )}
            </TabsTrigger>
          ))}
        </TabsList>

        <TabsContent value='general' className='space-y-3'>
          {renderFieldGroup(generalFieldList)}
        </TabsContent>

        <TabsContent value='domestic' className='space-y-3'>
          <div className='bg-muted/25 rounded-xl border px-3.5 py-2.5 text-xs leading-relaxed text-muted-foreground'>
            {t(
              'Configure domestic compliance moderation independently. It can run standalone or together with OpenAI Omni.'
            )}
          </div>
          {renderFieldGroup(DOMESTIC_FIELDS)}
          {!domesticEnabled && (
            <p className='text-muted-foreground px-1 text-xs'>
              {t(
                'Enable domestic moderation above to select Aliyun, Tencent TMS, Baidu, a domestic Guard LLM, or a custom webhook.'
              )}
            </p>
          )}
        </TabsContent>

        <TabsContent value='omni' className='space-y-3'>
          <div className='bg-muted/25 rounded-xl border px-3.5 py-2.5 text-xs leading-relaxed text-muted-foreground'>
            {t(
              'Configure OpenAI Omni moderation independently for text and image safety checks. It can run standalone or together with domestic moderation.'
            )}
          </div>
          {renderFieldGroup(OMNI_FIELDS)}
          {!omniEnabled && (
            <p className='text-muted-foreground px-1 text-xs'>
              {t(
                'Enable OpenAI Omni moderation above to configure endpoint URL, API key, score thresholds, categories, and image checks.'
              )}
            </p>
          )}
        </TabsContent>

        <TabsContent value='local' className='space-y-3'>
          <div className='bg-muted/25 rounded-xl border px-3.5 py-2.5 text-xs leading-relaxed text-muted-foreground'>
            {t(
              'Sub-millisecond local engine that blocks jailbreaks, prompt injections, and obfuscated payloads before calling any cloud API.'
            )}
          </div>
          {renderFieldGroup(LOCAL_FIELDS)}
        </TabsContent>

        <TabsContent value='notify' className='space-y-4'>
          <div className='space-y-2'>
            <p className='text-muted-foreground px-1 text-xs font-medium'>
              {t('Reply guard')}
            </p>
            {renderFieldGroup(REPLY_FIELDS)}
          </div>
          <div className='space-y-2'>
            <p className='text-muted-foreground px-1 text-xs font-medium'>
              {t('Violation email notification')}
            </p>
            {renderFieldGroup(EMAIL_FIELDS)}
          </div>
        </TabsContent>
      </Tabs>
    </div>
  )
}
