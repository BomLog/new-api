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
  ArrowRightLeft,
  Bird,
  CheckCircle2,
  ChevronDown,
  ExternalLink,
  Eye,
  EyeOff,
  KeyRound,
  Link,
  Loader2,
  MessageSquare,
  Terminal,
  Zap,
} from 'lucide-react'
import { useCallback, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { CopyButton } from '@/components/copy-button'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuShortcut,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { useChatPresets } from '@/features/chat/hooks/use-chat-presets'
import { resolveChatUrl, type ChatPreset } from '@/features/chat/lib/chat-links'
import { sendToFluent } from '@/features/chat/lib/send-to-fluent'
import { useCopyToClipboard } from '@/hooks/use-copy-to-clipboard'
import { useStatus } from '@/hooks/use-status'
import { getUserModels } from '@/lib/api'
import { encodeChannelConnectionInfo } from '@/lib/channel-connection-info'
import { handleServerError } from '@/lib/handle-server-error'
import { useAuthStore } from '@/stores/auth-store'

import { fetchTokenKey, getApiKeys } from '../api'
import { buildAstrLinkImportUrl, getAstrLinkModelGroups } from '../lib'
import { normalizeApiRootUrl } from '../lib/import-links'
import type { ApiKey } from '../types'
import { CCSwitchDialog } from './dialogs/cc-switch-dialog'
import { MagpieDialog } from './dialogs/magpie-dialog'

export type CreatedApiKeySummary = {
  name: string
  count: number
  group: string
  quotaLabel: string
  expiryLabel: string
}

type ApiKeyCreatedViewProps = {
  summary: CreatedApiKeySummary
  baseUrl: string
  onCreateAnother: () => void
  onDone: () => void
}

type CreatedKeyAction =
  | 'reveal'
  | 'cc-switch'
  | 'magpie'
  | 'astrlink'
  | 'connection'
  | 'chat'

type ActiveImportDialog = 'cc-switch' | 'magpie' | null

function normalizeBaseUrl(raw: string): string {
  const trimmed = raw.trim().replace(/\/+$/, '')
  if (!trimmed) return 'https://api.example.com/v1'
  return trimmed.endsWith('/v1') ? trimmed : `${trimmed}/v1`
}

export function ApiKeyCreatedView(props: ApiKeyCreatedViewProps) {
  const { t } = useTranslation()
  const { copyToClipboard } = useCopyToClipboard({ notify: false })
  const { status } = useStatus()
  const { chatPresets, serverAddress } = useChatPresets()
  const userGroup = useAuthStore((s) => s.auth.user?.group) ?? ''
  const [createdToken, setCreatedToken] = useState<ApiKey | null>(null)
  const [revealedKey, setRevealedKey] = useState<string | null>(null)
  const [keyVisible, setKeyVisible] = useState(true)
  const [pendingAction, setPendingAction] = useState<CreatedKeyAction | null>(
    null
  )
  const [activeImportDialog, setActiveImportDialog] =
    useState<ActiveImportDialog>(null)
  const [snippetTab, setSnippetTab] = useState<'curl' | 'python' | 'js'>('curl')

  const apiBaseUrl = useMemo(
    () => normalizeBaseUrl(props.baseUrl),
    [props.baseUrl]
  )

  const resolvedServerAddress = useMemo(
    () => serverAddress || normalizeApiRootUrl(props.baseUrl),
    [props.baseUrl, serverAddress]
  )

  const systemName =
    (typeof status?.system_name === 'string' && status.system_name) ||
    (typeof status?.data?.system_name === 'string' &&
      status.data.system_name) ||
    ''

  const ensureCreatedKey = useCallback(
    async (
      action: CreatedKeyAction
    ): Promise<{ token: ApiKey | null; fullKey: string } | null> => {
      if (revealedKey) {
        return { token: createdToken, fullKey: revealedKey }
      }
      if (pendingAction !== null) return null

      setPendingAction(action)
      try {
        const listRes = await getApiKeys({ p: 1, size: 10 })
        const items = listRes.data?.items ?? []
        const match =
          items.find((item) => item.name === props.summary.name) ?? items[0]
        if (!match) {
          toast.error(t('Could not locate the newly created API key'))
          return null
        }
        const keyRes = await fetchTokenKey(match.id)
        const rawKey = keyRes.data?.key
        if (!keyRes.success || !rawKey) {
          handleServerError(keyRes, t('Failed to reveal API key'))
          return null
        }
        const fullKey = rawKey.startsWith('sk-') ? rawKey : `sk-${rawKey}`
        setCreatedToken(match)
        setRevealedKey(fullKey)
        setKeyVisible(true)
        return { token: match, fullKey }
      } catch (error) {
        handleServerError(error, t('Failed to reveal API key'))
        return null
      } finally {
        setPendingAction(null)
      }
    },
    [createdToken, pendingAction, props.summary.name, revealedKey, t]
  )

  const handleRevealAndCopy = async () => {
    const resolved = await ensureCreatedKey('reveal')
    if (!resolved) return
    await copyToClipboard(resolved.fullKey)
    toast.success(t('API key copied to clipboard'))
  }

  const handleOpenImportDialog = async (dialog: 'cc-switch' | 'magpie') => {
    const resolved = await ensureCreatedKey(dialog)
    if (!resolved) return
    setActiveImportDialog(dialog)
  }

  const handleCopyConnectionInfo = async () => {
    const resolved = await ensureCreatedKey('connection')
    if (!resolved) return
    const connStr = encodeChannelConnectionInfo(
      resolved.fullKey,
      resolvedServerAddress
    )
    const ok = await copyToClipboard(connStr)
    if (ok) {
      toast.success(t('Copied'))
    }
  }

  const handleOpenAstrLink = async () => {
    if (pendingAction !== null) return
    const resolved = await ensureCreatedKey('astrlink')
    if (!resolved) return

    setPendingAction('astrlink')
    try {
      const token = resolved.token
      const hasExplicitLimits =
        Boolean(token?.model_limits_enabled) &&
        Boolean(token?.model_limits?.split(',').some((item) => item.trim()))

      let fetchedModels: string[] = []
      if (!hasExplicitLimits) {
        const groups = getAstrLinkModelGroups({
          tokenGroup: token?.group ?? props.summary.group,
          autoGroups: token?.auto_groups,
          userGroup,
        })
        const request =
          groups === null
            ? getUserModels().then((res) => [res])
            : Promise.all(groups.map((group) => getUserModels(group)))
        fetchedModels = await request
          .then((results) =>
            results.flatMap((res) =>
              res.success && Array.isArray(res.data) ? res.data : []
            )
          )
          .catch(() => [])
      }

      const fallbackOrigin =
        typeof window !== 'undefined' ? window.location.origin : undefined
      const astrLinkUrl = buildAstrLinkImportUrl({
        serverAddress: resolvedServerAddress,
        apiKey: resolved.fullKey,
        systemName,
        tokenName: token?.name ?? props.summary.name,
        models: fetchedModels,
        modelLimitsEnabled: token?.model_limits_enabled,
        modelLimits: token?.model_limits,
        fallbackOrigin,
      })

      if (!astrLinkUrl) {
        toast.error(
          t('Invalid AstrLink import link. Please contact your administrator.')
        )
        return
      }

      if (typeof window === 'undefined') return

      try {
        window.open(astrLinkUrl, '_blank', 'noopener')
      } catch {
        window.location.href = astrLinkUrl
      }
    } finally {
      setPendingAction(null)
    }
  }

  const handleOpenChatPreset = async (preset: ChatPreset) => {
    const resolved = await ensureCreatedKey('chat')
    if (!resolved) return

    if (preset.type === 'fluent') {
      const success = sendToFluent(resolved.fullKey, resolvedServerAddress)
      if (success) {
        toast.success(t('Sent the API key to FluentRead.'))
      } else {
        toast.info(
          t(
            'FluentRead extension not detected. Please ensure it is installed and active.'
          )
        )
      }
      return
    }

    const resolvedUrl = resolveChatUrl({
      template: preset.url,
      apiKey: resolved.fullKey,
      serverAddress: resolvedServerAddress,
    })

    if (!resolvedUrl) {
      toast.error(t('Invalid chat link. Please contact your administrator.'))
      return
    }

    if (typeof window === 'undefined') return

    try {
      window.open(resolvedUrl, '_blank', 'noopener')
    } catch {
      window.location.href = resolvedUrl
    }
  }

  const isBusy = pendingAction !== null

  const snippetKey = revealedKey && keyVisible ? revealedKey : 'YOUR_API_KEY'

  const snippets = useMemo(
    () => ({
      curl: `curl ${apiBaseUrl}/chat/completions \\
  -H "Authorization: Bearer ${snippetKey}" \\
  -H "Content-Type: application/json" \\
  -d '{
    "model": "gpt-4o-mini",
    "messages": [{"role": "user", "content": "Hello!"}]
  }'`,
      python: `from openai import OpenAI

client = OpenAI(
    base_url="${apiBaseUrl}",
    api_key="${snippetKey}",
)

response = client.chat.completions.create(
    model="gpt-4o-mini",
    messages=[{"role": "user", "content": "Hello!"}],
)
print(response.choices[0].message.content)`,
      js: `import OpenAI from "openai";

const client = new OpenAI({
  baseURL: "${apiBaseUrl}",
  apiKey: "${snippetKey}",
});

const response = await client.chat.completions.create({
  model: "gpt-4o-mini",
  messages: [{ role: "user", content: "Hello!" }],
});
console.log(response.choices[0].message.content);`,
    }),
    [apiBaseUrl, snippetKey]
  )

  let maskedDisplay = 'sk-••••••••••••••••••••••••••••••••••••••••'
  if (revealedKey) {
    maskedDisplay = keyVisible
      ? revealedKey
      : `${revealedKey.slice(0, 7)}••••••••••••••••••••••••${revealedKey.slice(-4)}`
  }

  return (
    <div className='space-y-5' data-slot='api-key-created-view'>
      <div className='flex items-start gap-3 rounded-xl border border-emerald-500/25 bg-emerald-500/8 p-4'>
        <CheckCircle2
          className='mt-0.5 size-5 shrink-0 text-emerald-500'
          aria-hidden='true'
        />
        <div className='min-w-0 flex-1 space-y-1.5'>
          <p className='text-base font-semibold'>
            {props.summary.count > 1
              ? t('Successfully created {{count}} API Key(s)', {
                  count: props.summary.count,
                })
              : t('API Key created successfully')}
          </p>
          <div className='text-muted-foreground flex flex-wrap items-center gap-2 text-sm'>
            <Badge variant='secondary' className='font-medium'>
              {props.summary.name}
            </Badge>
            <span>·</span>
            <span>{props.summary.group}</span>
            <span>·</span>
            <span>{props.summary.quotaLabel}</span>
            <span>·</span>
            <span>{props.summary.expiryLabel}</span>
          </div>
        </div>
      </div>

      {props.summary.count === 1 ? (
        <>
          <div className='space-y-2'>
            <div className='flex flex-wrap items-center justify-between gap-2'>
              <span className='flex items-center gap-1.5 text-sm font-medium'>
                <KeyRound
                  className='text-muted-foreground size-4'
                  aria-hidden='true'
                />
                {t('Secret Key')}
              </span>
              <span className='text-muted-foreground text-xs'>
                {t('Keep your secret key private and never commit it to code.')}
              </span>
            </div>
            <div className='border-border/80 bg-muted/40 flex items-center gap-2 rounded-lg border px-3.5 py-2.5'>
              <code className='min-w-0 flex-1 truncate font-mono text-sm select-all'>
                {maskedDisplay}
              </code>
              {revealedKey ? (
                <>
                  <Button
                    type='button'
                    size='icon'
                    variant='ghost'
                    className='size-8'
                    onClick={() => setKeyVisible((v) => !v)}
                    aria-label={keyVisible ? t('Hide key') : t('Show key')}
                  >
                    {keyVisible ? (
                      <EyeOff className='size-4' aria-hidden='true' />
                    ) : (
                      <Eye className='size-4' aria-hidden='true' />
                    )}
                  </Button>
                  <CopyButton
                    value={revealedKey}
                    variant='outline'
                    size='sm'
                    className='h-8 gap-1.5 px-3 text-sm'
                  >
                    {t('Copy')}
                  </CopyButton>
                </>
              ) : (
                <Button
                  type='button'
                  size='sm'
                  variant='default'
                  className='h-8 gap-1.5 px-3 text-sm'
                  disabled={isBusy}
                  onClick={() => void handleRevealAndCopy()}
                >
                  {pendingAction === 'reveal' ? (
                    <Loader2
                      className='size-4 animate-spin'
                      aria-hidden='true'
                    />
                  ) : null}
                  {t('Reveal & Copy Key')}
                </Button>
              )}
            </div>
          </div>

          <div className='space-y-2' data-slot='api-key-quick-import'>
            <div className='flex flex-wrap items-center justify-between gap-2'>
              <span className='flex items-center gap-1.5 text-sm font-medium'>
                <Zap
                  className='text-muted-foreground size-4'
                  aria-hidden='true'
                />
                {t('Quick Import')}
              </span>
              <span className='text-muted-foreground text-xs'>
                {t('Import this key directly into supported clients.')}
              </span>
            </div>
            <div className='flex flex-wrap items-center gap-2'>
              <Button
                type='button'
                size='sm'
                variant='outline'
                className='h-8 gap-1.5 px-3 text-xs sm:text-sm'
                disabled={isBusy}
                onClick={() => void handleOpenImportDialog('cc-switch')}
              >
                {pendingAction === 'cc-switch' ? (
                  <Loader2
                    className='size-3.5 animate-spin'
                    aria-hidden='true'
                  />
                ) : (
                  <ArrowRightLeft className='size-3.5' aria-hidden='true' />
                )}
                {t('CC Switch')}
              </Button>
              <Button
                type='button'
                size='sm'
                variant='outline'
                className='h-8 gap-1.5 px-3 text-xs sm:text-sm'
                disabled={isBusy}
                onClick={() => void handleOpenImportDialog('magpie')}
              >
                {pendingAction === 'magpie' ? (
                  <Loader2
                    className='size-3.5 animate-spin'
                    aria-hidden='true'
                  />
                ) : (
                  <Bird className='size-3.5' aria-hidden='true' />
                )}
                {t('Magpie')}
              </Button>
              <Button
                type='button'
                size='sm'
                variant='outline'
                className='h-8 gap-1.5 px-3 text-xs sm:text-sm'
                disabled={isBusy}
                onClick={() => void handleOpenAstrLink()}
              >
                {pendingAction === 'astrlink' ? (
                  <Loader2
                    className='size-3.5 animate-spin'
                    aria-hidden='true'
                  />
                ) : (
                  <ExternalLink className='size-3.5' aria-hidden='true' />
                )}
                {t('AstrLink')}
              </Button>
              <Button
                type='button'
                size='sm'
                variant='outline'
                className='h-8 gap-1.5 px-3 text-xs sm:text-sm'
                disabled={isBusy}
                onClick={() => void handleCopyConnectionInfo()}
              >
                {pendingAction === 'connection' ? (
                  <Loader2
                    className='size-3.5 animate-spin'
                    aria-hidden='true'
                  />
                ) : (
                  <Link className='size-3.5' aria-hidden='true' />
                )}
                {t('Copy Connection Info')}
              </Button>
              {chatPresets.length > 0 ? (
                <DropdownMenu>
                  <DropdownMenuTrigger
                    render={
                      <Button
                        type='button'
                        size='sm'
                        variant='outline'
                        className='h-8 gap-1.5 px-3 text-xs sm:text-sm'
                        disabled={isBusy}
                      />
                    }
                  >
                    {pendingAction === 'chat' ? (
                      <Loader2
                        className='size-3.5 animate-spin'
                        aria-hidden='true'
                      />
                    ) : (
                      <MessageSquare className='size-3.5' aria-hidden='true' />
                    )}
                    {t('Chat')}
                    <ChevronDown
                      className='size-3.5 opacity-70'
                      aria-hidden='true'
                    />
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align='start'>
                    {chatPresets.map((preset) => (
                      <DropdownMenuItem
                        key={preset.id}
                        onClick={() => void handleOpenChatPreset(preset)}
                      >
                        {preset.name}
                        {preset.type !== 'web' ? (
                          <DropdownMenuShortcut>
                            <ExternalLink size={16} aria-hidden='true' />
                          </DropdownMenuShortcut>
                        ) : null}
                      </DropdownMenuItem>
                    ))}
                  </DropdownMenuContent>
                </DropdownMenu>
              ) : null}
            </div>
          </div>
        </>
      ) : (
        <div className='border-border/70 bg-muted/30 text-muted-foreground rounded-lg border px-4 py-3 text-sm'>
          {t(
            'All {{count}} keys have been added to your API Keys list. You can copy each key directly from the table.',
            { count: props.summary.count }
          )}
        </div>
      )}

      <div className='space-y-2'>
        <span className='text-sm font-medium'>{t('API Base URL')}</span>
        <div className='border-border/80 bg-muted/40 flex items-center gap-2 rounded-lg border px-3.5 py-2.5'>
          <code className='min-w-0 flex-1 truncate font-mono text-sm select-all'>
            {apiBaseUrl}
          </code>
          <CopyButton
            value={apiBaseUrl}
            variant='outline'
            size='sm'
            className='h-8 gap-1.5 px-3 text-sm'
          >
            {t('Copy')}
          </CopyButton>
        </div>
      </div>

      <div className='space-y-2'>
        <Tabs
          value={snippetTab}
          onValueChange={(value) =>
            setSnippetTab(value as 'curl' | 'python' | 'js')
          }
        >
          <div className='flex items-center justify-between gap-2'>
            <div className='flex items-center gap-2'>
              <Terminal
                className='text-muted-foreground size-4'
                aria-hidden='true'
              />
              <span className='text-sm font-medium'>{t('Quickstart')}</span>
              <TabsList className='h-8 p-0.5'>
                <TabsTrigger value='curl' className='h-7 px-2.5 text-xs'>
                  cURL
                </TabsTrigger>
                <TabsTrigger value='python' className='h-7 px-2.5 text-xs'>
                  Python
                </TabsTrigger>
                <TabsTrigger value='js' className='h-7 px-2.5 text-xs'>
                  JavaScript
                </TabsTrigger>
              </TabsList>
            </div>
            <CopyButton
              value={snippets[snippetTab]}
              variant='ghost'
              size='sm'
              className='h-8 gap-1.5 px-2.5 text-sm'
            >
              {t('Copy')}
            </CopyButton>
          </div>
          {(['curl', 'python', 'js'] as const).map((lang) => (
            <TabsContent key={lang} value={lang} className='mt-2'>
              <pre className='border-border/70 bg-muted/50 max-h-56 overflow-auto rounded-lg border p-3.5 font-mono text-xs leading-relaxed sm:text-sm'>
                <code>{snippets[lang]}</code>
              </pre>
            </TabsContent>
          ))}
        </Tabs>
      </div>

      <div className='border-border/60 flex flex-col-reverse gap-2 border-t pt-4 sm:flex-row sm:justify-end'>
        <Button type='button' variant='outline' onClick={props.onCreateAnother}>
          {t('Create another')}
        </Button>
        <Button type='button' onClick={props.onDone}>
          {t('Done')}
        </Button>
      </div>

      <CCSwitchDialog
        open={activeImportDialog === 'cc-switch'}
        onOpenChange={(isOpen) => {
          if (!isOpen) setActiveImportDialog(null)
        }}
        tokenKey={revealedKey ?? ''}
      />
      <MagpieDialog
        open={activeImportDialog === 'magpie'}
        onOpenChange={(isOpen) => {
          if (!isOpen) setActiveImportDialog(null)
        }}
        tokenKey={revealedKey ?? ''}
      />
    </div>
  )
}
