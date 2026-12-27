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
  Check,
  CheckCircle2,
  Copy,
  Download,
  FlaskConical,
  FolderPlus,
  LibraryBig,
  Pencil,
  Plus,
  Sparkles,
  Trash2,
  Upload,
  XCircle,
} from 'lucide-react'
import { useId, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { ConfirmDialog } from '@/components/confirm-dialog'
import { EmptyState } from '@/components/empty-state'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { Switch } from '@/components/ui/switch'
import { Textarea } from '@/components/ui/textarea'
import { formatNumber } from '@/lib/format'
import { cn } from '@/lib/utils'

import {
  buildCasesFromTemplate,
  createCustomIqCase,
  createCustomIqSuite,
  IQ_CATEGORY_META,
  IQ_DIFFICULTY_META,
  IQ_SUITE_TEMPLATES,
  isBuiltinIqTemplateId,
  parseImportedIqBank,
  testLocalAnswerMatch,
} from '../lib/model-iq-presets'
import type {
  ChannelHealthTextTestCase,
  ChannelHealthTextTestCaseCategory,
  ChannelHealthTextTestCaseDifficulty,
  ChannelHealthTextTestMatchMode,
  ChannelHealthTextTestSuite,
} from '../types'
import {
  type IqBankSeedSource,
  ModelIqBankDialog,
} from './model-iq-bank-dialog'

interface ModelIqSuiteEditorProps {
  activeSuiteId: string
  suites: ChannelHealthTextTestSuite[]
  cases: ChannelHealthTextTestCase[]
  failOnMismatch: boolean
  locale: string
  onSelectBuiltinBank: (templateId: string) => void
  onSelectCustomBank: (suiteId: string) => void
  onChangeBankState: (next: {
    activeSuiteId: string
    suites: ChannelHealthTextTestSuite[]
    cases: ChannelHealthTextTestCase[]
  }) => void
  onChangeFailOnMismatch: (checked: boolean) => void
}

const MAX_IQ_CASES = 20
const MAX_IQ_BANKS = 30
const MAX_IMPORT_FILE_BYTES = 1024 * 1024
const WEIGHT_PRESETS = [5, 10, 15, 20, 25] as const

const CATEGORY_KEYS: ReadonlyArray<ChannelHealthTextTestCaseCategory> = [
  'logic',
  'math',
  'code',
  'detail',
  'instruction',
  'needle',
  'custom',
]

const DIFFICULTY_KEYS: ReadonlyArray<ChannelHealthTextTestCaseDifficulty> = [
  'medium',
  'hard',
  'extreme',
]

const MATCH_MODE_OPTIONS: ReadonlyArray<{
  value: ChannelHealthTextTestMatchMode
  labelKey: string
}> = [
  { value: 'exact', labelKey: 'Exact Match' },
  { value: 'contains', labelKey: 'Contains Keyword (| for OR)' },
  { value: 'regex', labelKey: 'Regular Expression' },
  { value: 'none', labelKey: 'Connectivity Only' },
]

function summarizeCases(cases: ChannelHealthTextTestCase[]) {
  let enabled = 0
  let weight = 0
  for (const item of cases) {
    if (item.enabled && item.prompt.trim().length > 0) {
      enabled += 1
      weight += Math.max(item.weight, 1)
    }
  }
  return { enabled, total: cases.length, weight }
}

export function ModelIqSuiteEditor(props: ModelIqSuiteEditorProps) {
  const { t } = useTranslation()
  const idPrefix = useId()
  const fileInputRef = useRef<HTMLInputElement | null>(null)
  const [categoryFilter, setCategoryFilter] = useState<string>('all')
  const [selectedCaseId, setSelectedCaseId] = useState<string | null>(
    props.cases[0]?.id ?? null
  )
  const [sandboxReply, setSandboxReply] = useState('')
  const [bankDialogState, setBankDialogState] = useState<{
    open: boolean
    mode: 'create' | 'edit'
    editingSuiteId?: string
    initialName: string
    initialDescription: string
    initialSource: IqBankSeedSource
    key: number
  }>({
    open: false,
    mode: 'create',
    initialName: '',
    initialDescription: '',
    initialSource: 'blank',
    key: 0,
  })
  const [deletingSuite, setDeletingSuite] =
    useState<ChannelHealthTextTestSuite | null>(null)

  const activeCustomSuite = useMemo(
    () =>
      props.suites.find((suite) => suite.id === props.activeSuiteId) ?? null,
    [props.activeSuiteId, props.suites]
  )

  const activeBuiltinTemplate = useMemo(
    () =>
      IQ_SUITE_TEMPLATES.find((tpl) => tpl.id === props.activeSuiteId) ?? null,
    [props.activeSuiteId]
  )

  let activeBankLabel = t('Custom Question Bank')
  if (activeCustomSuite) {
    activeBankLabel = activeCustomSuite.name
  } else if (activeBuiltinTemplate) {
    activeBankLabel = t(activeBuiltinTemplate.labelKey)
  }

  const isViewingBuiltin =
    activeCustomSuite == null && isBuiltinIqTemplateId(props.activeSuiteId)

  const activeCase =
    props.cases.find((item) => item.id === selectedCaseId) ??
    props.cases[0] ??
    null

  const filteredCases = useMemo(() => {
    if (categoryFilter === 'all') {
      return props.cases
    }
    return props.cases.filter((c) => c.category === categoryFilter)
  }, [props.cases, categoryFilter])

  const activeSummary = useMemo(
    () => summarizeCases(props.cases),
    [props.cases]
  )

  const categoryLabels = useMemo<Record<string, string>>(
    () =>
      Object.fromEntries(
        CATEGORY_KEYS.map((key) => [key, t(IQ_CATEGORY_META[key].labelKey)])
      ),
    [t]
  )

  const difficultyLabels = useMemo<Record<string, string>>(
    () =>
      Object.fromEntries(
        DIFFICULTY_KEYS.map((key) => [key, t(IQ_DIFFICULTY_META[key].labelKey)])
      ),
    [t]
  )

  const matchModeLabels = useMemo<
    Record<ChannelHealthTextTestMatchMode, string>
  >(
    () => ({
      none: t('Connectivity Only'),
      contains: t('Contains Keyword (| for OR)'),
      exact: t('Exact Match'),
      regex: t('Regular Expression'),
    }),
    [t]
  )

  // Updates cases in the active custom bank, or transparently forks a built-in
  // bank into a new custom bank so built-in presets remain pristine.
  const commitCasesChange = (nextCases: ChannelHealthTextTestCase[]) => {
    const nowUnix = Math.floor(Date.now() / 1000)
    if (activeCustomSuite) {
      const nextSuites = props.suites.map((suite) =>
        suite.id === activeCustomSuite.id
          ? { ...suite, cases: nextCases, updated_at: nowUnix }
          : suite
      )
      props.onChangeBankState({
        activeSuiteId: activeCustomSuite.id,
        suites: nextSuites,
        cases: nextCases,
      })
      return
    }

    if (props.suites.length < MAX_IQ_BANKS) {
      const baseName = activeBuiltinTemplate
        ? `${t(activeBuiltinTemplate.labelKey)} (${t('Custom')})`
        : t('Custom Question Bank')
      const forked = createCustomIqSuite({
        name: baseName,
        description: activeBuiltinTemplate
          ? t(activeBuiltinTemplate.descriptionKey)
          : '',
        cases: nextCases,
      })
      props.onChangeBankState({
        activeSuiteId: forked.id,
        suites: [...props.suites, forked],
        cases: nextCases,
      })
      toast.info(
        t('Saved changes as new custom bank: {{name}}', { name: forked.name })
      )
      return
    }

    props.onChangeBankState({
      activeSuiteId: props.activeSuiteId,
      suites: props.suites,
      cases: nextCases,
    })
  }

  const updateCase = (
    caseId: string,
    patch: Partial<ChannelHealthTextTestCase>
  ) => {
    commitCasesChange(
      props.cases.map((item) =>
        item.id === caseId ? { ...item, ...patch } : item
      )
    )
  }

  const handleOpenCreateBank = (seedSource: IqBankSeedSource = 'blank') => {
    if (props.suites.length >= MAX_IQ_BANKS) {
      toast.warning(
        t('Up to {{count}} custom question banks are supported', {
          count: MAX_IQ_BANKS,
        })
      )
      return
    }
    setBankDialogState((prev) => ({
      open: true,
      mode: 'create',
      editingSuiteId: undefined,
      initialName: '',
      initialDescription: '',
      initialSource: seedSource,
      key: prev.key + 1,
    }))
  }

  const handleOpenEditBank = (suite: ChannelHealthTextTestSuite) => {
    setBankDialogState((prev) => ({
      open: true,
      mode: 'edit',
      editingSuiteId: suite.id,
      initialName: suite.name,
      initialDescription: suite.description ?? '',
      initialSource: 'current',
      key: prev.key + 1,
    }))
  }

  const handleSubmitBankDialog = (values: {
    name: string
    description: string
    source: IqBankSeedSource
  }) => {
    if (bankDialogState.mode === 'edit' && bankDialogState.editingSuiteId) {
      const targetId = bankDialogState.editingSuiteId
      const nowUnix = Math.floor(Date.now() / 1000)
      const nextSuites = props.suites.map((suite) =>
        suite.id === targetId
          ? {
              ...suite,
              name: values.name,
              description: values.description,
              updated_at: nowUnix,
            }
          : suite
      )
      props.onChangeBankState({
        activeSuiteId: props.activeSuiteId,
        suites: nextSuites,
        cases: props.cases,
      })
      setBankDialogState((prev) => ({ ...prev, open: false }))
      toast.success(t('Question bank updated'))
      return
    }

    let seedCases: ChannelHealthTextTestCase[]
    if (values.source === 'blank') {
      seedCases = [createCustomIqCase(1)]
    } else if (values.source === 'current') {
      seedCases =
        props.cases.length > 0
          ? props.cases.map((item) => ({ ...item }))
          : [createCustomIqCase(1)]
    } else {
      seedCases = buildCasesFromTemplate(values.source)
    }

    const created = createCustomIqSuite({
      name: values.name,
      description: values.description,
      cases: seedCases,
    })
    props.onChangeBankState({
      activeSuiteId: created.id,
      suites: [...props.suites, created],
      cases: created.cases,
    })
    setSelectedCaseId(created.cases[0]?.id ?? null)
    setCategoryFilter('all')
    setSandboxReply('')
    setBankDialogState((prev) => ({ ...prev, open: false }))
    toast.success(t('Created question bank: {{name}}', { name: created.name }))
  }

  const handleCloneBank = (params: {
    name: string
    description?: string
    cases: ChannelHealthTextTestCase[]
  }) => {
    if (props.suites.length >= MAX_IQ_BANKS) {
      toast.warning(
        t('Up to {{count}} custom question banks are supported', {
          count: MAX_IQ_BANKS,
        })
      )
      return
    }
    const created = createCustomIqSuite({
      name: `${params.name} (${t('Copy')})`,
      description: params.description,
      cases: params.cases,
    })
    props.onChangeBankState({
      activeSuiteId: created.id,
      suites: [...props.suites, created],
      cases: created.cases,
    })
    setSelectedCaseId(created.cases[0]?.id ?? null)
    setCategoryFilter('all')
    setSandboxReply('')
    toast.success(t('Created question bank: {{name}}', { name: created.name }))
  }

  const handleConfirmDeleteBank = () => {
    if (!deletingSuite) return
    const targetId = deletingSuite.id
    const remaining = props.suites.filter((suite) => suite.id !== targetId)
    let nextActiveId = props.activeSuiteId
    let nextCases = props.cases

    if (props.activeSuiteId === targetId) {
      if (remaining.length > 0) {
        nextActiveId = remaining[0].id
        nextCases = remaining[0].cases
      } else {
        nextActiveId = 'comprehensive_6'
        nextCases = buildCasesFromTemplate('comprehensive_6')
      }
      setSelectedCaseId(nextCases[0]?.id ?? null)
      setCategoryFilter('all')
      setSandboxReply('')
    }

    props.onChangeBankState({
      activeSuiteId: nextActiveId,
      suites: remaining,
      cases: nextCases,
    })
    setDeletingSuite(null)
    toast.success(t('Question bank deleted'))
  }

  const handleAddCustomCase = () => {
    if (props.cases.length >= MAX_IQ_CASES) {
      toast.warning(
        t('Up to {{count}} test cases are supported per suite', {
          count: MAX_IQ_CASES,
        })
      )
      return
    }
    const created = createCustomIqCase(props.cases.length + 1)
    commitCasesChange([...props.cases, created])
    setCategoryFilter('all')
    setSelectedCaseId(created.id)
    setSandboxReply('')
  }

  const handleDuplicateCase = (source: ChannelHealthTextTestCase) => {
    if (props.cases.length >= MAX_IQ_CASES) {
      toast.warning(
        t('Up to {{count}} test cases are supported per suite', {
          count: MAX_IQ_CASES,
        })
      )
      return
    }
    const copy: ChannelHealthTextTestCase = {
      ...source,
      id: `${source.id}_copy_${Date.now()}`,
      title: `${source.title} (${t('Copy')})`,
    }
    commitCasesChange([...props.cases, copy])
    setSelectedCaseId(copy.id)
  }

  const handleDeleteCase = (caseId: string) => {
    const remaining = props.cases.filter((c) => c.id !== caseId)
    commitCasesChange(remaining)
    if (selectedCaseId === caseId) {
      setSelectedCaseId(remaining[0]?.id ?? null)
    }
  }

  const handleExportJson = () => {
    const payload = {
      name: activeBankLabel,
      description: activeCustomSuite?.description ?? '',
      cases: props.cases,
    }
    const slug =
      activeBankLabel
        .toLowerCase()
        .replaceAll(/[^a-z0-9\u4e00-\u9fa5]+/gi, '-')
        .replaceAll(/^-+|-+$/g, '') || 'model-iq-bank'
    const blob = new Blob([JSON.stringify(payload, null, 2)], {
      type: 'application/json',
    })
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = url
    link.download = `${slug}.json`
    link.click()
    URL.revokeObjectURL(url)
    toast.success(t('Exported IQ suite JSON'))
  }

  const handleImportFile = async (file: File | undefined) => {
    if (!file) return
    if (file.size > MAX_IMPORT_FILE_BYTES) {
      toast.error(t('Import file is too large (max 1 MB)'))
      return
    }
    if (props.suites.length >= MAX_IQ_BANKS) {
      toast.warning(
        t('Up to {{count}} custom question banks are supported', {
          count: MAX_IQ_BANKS,
        })
      )
      return
    }
    const text = await file.text()
    const fallbackName =
      file.name.replace(/\.json$/i, '').trim() || t('Imported Question Bank')
    const parsed = parseImportedIqBank(text, fallbackName)
    if (parsed.error || parsed.cases.length === 0) {
      toast.error(parsed.error || t('Invalid IQ suite JSON'))
      return
    }
    const created = createCustomIqSuite({
      name: parsed.name,
      description: parsed.description,
      cases: parsed.cases,
    })
    props.onChangeBankState({
      activeSuiteId: created.id,
      suites: [...props.suites, created],
      cases: created.cases,
    })
    setSelectedCaseId(created.cases[0]?.id ?? null)
    setCategoryFilter('all')
    setSandboxReply('')
    toast.success(
      t('Imported question bank "{{name}}" ({{count}} questions)', {
        name: created.name,
        count: created.cases.length,
      })
    )
  }

  const sandboxCheck = useMemo(() => {
    if (!activeCase || !sandboxReply.trim()) {
      return null
    }
    return testLocalAnswerMatch(
      sandboxReply,
      activeCase.expected_answer ?? '',
      activeCase.match_mode
    )
  }, [activeCase, sandboxReply])

  return (
    <div className='space-y-4'>
      {/* Top Question Bank Library */}
      <div className='bg-card space-y-4 rounded-2xl border p-4 shadow-xs'>
        <div className='flex flex-wrap items-center justify-between gap-2.5'>
          <div className='flex flex-wrap items-center gap-2'>
            <LibraryBig className='text-primary size-4' />
            <h3 className='text-foreground text-sm font-semibold'>
              {t('Question Bank Library')}
            </h3>
            <Badge
              variant='secondary'
              className='h-5 rounded-md px-1.5 font-mono text-[11px] tabular-nums'
            >
              {t('{{builtin}} Built-in · {{custom}} Custom', {
                builtin: formatNumber(IQ_SUITE_TEMPLATES.length, props.locale),
                custom: formatNumber(props.suites.length, props.locale),
              })}
            </Badge>
          </div>

          <div className='flex flex-wrap items-center gap-2'>
            <input
              ref={fileInputRef}
              type='file'
              accept='application/json,.json'
              className='hidden'
              onChange={(event) => {
                const file = event.target.files?.[0]
                void handleImportFile(file)
                event.target.value = ''
              }}
            />
            <Button
              type='button'
              variant='outline'
              size='sm'
              className='h-8 gap-1.5 text-xs'
              onClick={() => fileInputRef.current?.click()}
            >
              <Upload className='size-3.5' />
              {t('Import as New Bank')}
            </Button>
            <Button
              type='button'
              variant='outline'
              size='sm'
              className='h-8 gap-1.5 text-xs'
              disabled={props.cases.length === 0}
              onClick={handleExportJson}
            >
              <Download className='size-3.5' />
              {t('Export Bank JSON')}
            </Button>
            <Button
              type='button'
              size='sm'
              className='h-8 gap-1.5 text-xs'
              onClick={() => handleOpenCreateBank('blank')}
            >
              <FolderPlus className='size-3.5' />
              {t('New Question Bank')}
            </Button>
          </div>
        </div>

        {/* Built-in Question Banks */}
        <div className='space-y-2'>
          <div className='text-muted-foreground flex items-center gap-1.5 text-[11px] font-medium'>
            <Sparkles className='text-primary size-3.5' />
            <span>{t('Built-in Benchmark Banks')}</span>
          </div>
          <div className='grid grid-cols-1 gap-2.5 md:grid-cols-3'>
            {IQ_SUITE_TEMPLATES.map((tpl) => {
              const templateCases = buildCasesFromTemplate(tpl.id)
              const stats = summarizeCases(templateCases)
              const isSelected =
                activeCustomSuite == null && props.activeSuiteId === tpl.id
              return (
                <div
                  key={tpl.id}
                  className={cn(
                    'flex flex-col justify-between gap-2 rounded-xl border p-3 transition-all',
                    isSelected
                      ? 'border-primary/60 bg-primary/[0.04] ring-primary/15 ring-1'
                      : 'border-border/70 bg-muted/20 hover:border-primary/35 hover:bg-muted/35'
                  )}
                >
                  <button
                    type='button'
                    onClick={() => {
                      props.onSelectBuiltinBank(tpl.id)
                      setSelectedCaseId(templateCases[0]?.id ?? null)
                      setCategoryFilter('all')
                      setSandboxReply('')
                    }}
                    className='space-y-1.5 text-left'
                  >
                    <div className='flex items-start justify-between gap-2'>
                      <span className='text-foreground text-xs font-semibold'>
                        {t(tpl.labelKey)}
                      </span>
                      {isSelected ? (
                        <Badge className='h-5 shrink-0 gap-1 rounded px-1.5 text-[10px]'>
                          <Check className='size-2.5' />
                          {t('Active')}
                        </Badge>
                      ) : (
                        <Badge
                          variant='outline'
                          className='h-5 shrink-0 rounded px-1.5 font-mono text-[10px]'
                        >
                          {t('Built-in')}
                        </Badge>
                      )}
                    </div>
                    <p className='text-muted-foreground line-clamp-2 text-[11px] leading-relaxed'>
                      {t(tpl.descriptionKey)}
                    </p>
                  </button>

                  <div className='border-border/50 flex items-center justify-between gap-2 border-t pt-2 text-[11px]'>
                    <span className='text-muted-foreground font-mono tabular-nums'>
                      {formatNumber(stats.total, props.locale)} {t('Q')} ·{' '}
                      {formatNumber(stats.weight, props.locale)} {t('pts')}
                    </span>
                    <Button
                      type='button'
                      variant='ghost'
                      size='sm'
                      className='text-muted-foreground hover:text-foreground h-6 gap-1 px-1.5 text-[11px]'
                      onClick={() =>
                        handleCloneBank({
                          name: t(tpl.labelKey),
                          description: t(tpl.descriptionKey),
                          cases: templateCases,
                        })
                      }
                    >
                      <Copy className='size-3' />
                      {t('Save as Custom')}
                    </Button>
                  </div>
                </div>
              )
            })}
          </div>
        </div>

        {/* Custom Question Banks */}
        <div className='space-y-2'>
          <div className='text-muted-foreground flex items-center justify-between gap-2 text-[11px] font-medium'>
            <span>{t('Custom Question Banks')}</span>
            <span className='font-mono tabular-nums'>
              {formatNumber(props.suites.length, props.locale)} /{' '}
              {formatNumber(MAX_IQ_BANKS, props.locale)}
            </span>
          </div>

          <div className='grid grid-cols-1 gap-2.5 md:grid-cols-3'>
            {props.suites.map((suite) => {
              const stats = summarizeCases(suite.cases)
              const isSelected = props.activeSuiteId === suite.id
              return (
                <div
                  key={suite.id}
                  className={cn(
                    'flex flex-col justify-between gap-2 rounded-xl border p-3 transition-all',
                    isSelected
                      ? 'border-primary/60 bg-primary/[0.04] ring-primary/15 ring-1'
                      : 'border-border/70 bg-background hover:border-primary/35 hover:bg-muted/20'
                  )}
                >
                  <button
                    type='button'
                    onClick={() => {
                      props.onSelectCustomBank(suite.id)
                      setSelectedCaseId(suite.cases[0]?.id ?? null)
                      setCategoryFilter('all')
                      setSandboxReply('')
                    }}
                    className='space-y-1.5 text-left'
                  >
                    <div className='flex items-start justify-between gap-2'>
                      <span className='text-foreground truncate text-xs font-semibold'>
                        {suite.name}
                      </span>
                      {isSelected ? (
                        <Badge className='h-5 shrink-0 gap-1 rounded px-1.5 text-[10px]'>
                          <Check className='size-2.5' />
                          {t('Active')}
                        </Badge>
                      ) : (
                        <Badge
                          variant='secondary'
                          className='h-5 shrink-0 rounded px-1.5 text-[10px]'
                        >
                          {t('Custom')}
                        </Badge>
                      )}
                    </div>
                    <p className='text-muted-foreground line-clamp-2 min-h-[2rem] text-[11px] leading-relaxed'>
                      {suite.description ||
                        t('Custom IQ benchmark question bank')}
                    </p>
                  </button>

                  <div className='border-border/50 flex items-center justify-between gap-2 border-t pt-2 text-[11px]'>
                    <span className='text-muted-foreground font-mono tabular-nums'>
                      {formatNumber(stats.enabled, props.locale)}/
                      {formatNumber(stats.total, props.locale)} {t('Q')} ·{' '}
                      {formatNumber(stats.weight, props.locale)} {t('pts')}
                    </span>
                    <div className='flex items-center gap-0.5'>
                      <Button
                        type='button'
                        variant='ghost'
                        size='icon-sm'
                        className='size-6'
                        title={t('Edit Question Bank')}
                        aria-label={t('Edit Question Bank')}
                        onClick={() => handleOpenEditBank(suite)}
                      >
                        <Pencil className='size-3' />
                      </Button>
                      <Button
                        type='button'
                        variant='ghost'
                        size='icon-sm'
                        className='size-6'
                        title={t('Duplicate')}
                        aria-label={t('Duplicate')}
                        onClick={() =>
                          handleCloneBank({
                            name: suite.name,
                            description: suite.description,
                            cases: suite.cases,
                          })
                        }
                      >
                        <Copy className='size-3' />
                      </Button>
                      <Button
                        type='button'
                        variant='ghost'
                        size='icon-sm'
                        className='text-muted-foreground hover:text-destructive size-6'
                        title={t('Delete Question Bank')}
                        aria-label={t('Delete Question Bank')}
                        onClick={() => setDeletingSuite(suite)}
                      >
                        <Trash2 className='size-3' />
                      </Button>
                    </div>
                  </div>
                </div>
              )
            })}

            {/* Quick-Add New Question Bank Card */}
            <button
              type='button'
              onClick={() => handleOpenCreateBank('blank')}
              className='border-border/75 hover:border-primary/50 hover:bg-primary/[0.03] flex min-h-[112px] flex-col items-center justify-center gap-1.5 rounded-xl border border-dashed p-3 text-center transition-all'
            >
              <span className='bg-primary/10 text-primary flex size-8 items-center justify-center rounded-lg'>
                <FolderPlus className='size-4' />
              </span>
              <span className='text-foreground text-xs font-medium'>
                {t('Add Custom Question Bank')}
              </span>
              <span className='text-muted-foreground text-[11px]'>
                {t('Start blank or clone an existing bank')}
              </span>
            </button>
          </div>
        </div>

        {/* Active Bank Summary & Mismatch Policy Strip */}
        <div className='border-border/60 bg-muted/20 flex flex-wrap items-center justify-between gap-3 rounded-xl border px-3.5 py-2.5'>
          <div className='flex flex-wrap items-center gap-2 text-xs'>
            <span className='text-muted-foreground'>{t('Active Bank')}:</span>
            <span className='text-foreground font-semibold'>
              {activeBankLabel}
            </span>
            <Badge
              variant='secondary'
              className='h-5 rounded-md px-1.5 font-mono text-[11px] tabular-nums'
            >
              {t('{{enabled}}/{{total}} active · {{weight}} pts', {
                enabled: formatNumber(activeSummary.enabled, props.locale),
                total: formatNumber(activeSummary.total, props.locale),
                weight: formatNumber(activeSummary.weight, props.locale),
              })}
            </Badge>
            {isViewingBuiltin && (
              <span className='text-muted-foreground text-[11px]'>
                {t('Editing any question automatically saves a custom copy.')}
              </span>
            )}
          </div>

          <div className='flex items-center gap-2'>
            <Label
              htmlFor={`${idPrefix}-fail-mismatch`}
              className='text-muted-foreground cursor-pointer text-xs font-medium'
            >
              {t('Treat Wrong Answer as Health Failure')}
            </Label>
            <Switch
              id={`${idPrefix}-fail-mismatch`}
              checked={props.failOnMismatch}
              onCheckedChange={props.onChangeFailOnMismatch}
            />
          </div>
        </div>
      </div>

      {/* 2-Column Active Bank Questions + Live Question Editor Workbench */}
      <div className='grid grid-cols-1 gap-4 lg:grid-cols-[minmax(320px,1fr)_minmax(380px,1.15fr)]'>
        {/* Left: Question List */}
        <div className='bg-card flex flex-col overflow-hidden rounded-2xl border shadow-xs'>
          <div className='border-border/70 space-y-2.5 border-b p-3'>
            <div className='flex flex-wrap items-center justify-between gap-2'>
              <div className='flex min-w-0 items-center gap-2'>
                <span className='text-foreground truncate text-xs font-semibold'>
                  {activeBankLabel}
                </span>
                <span className='text-muted-foreground font-mono text-[11px] tabular-nums'>
                  ({formatNumber(props.cases.length, props.locale)}/
                  {formatNumber(MAX_IQ_CASES, props.locale)})
                </span>
              </div>
              <Button
                type='button'
                size='sm'
                className='h-7 gap-1 px-2.5 text-xs'
                onClick={handleAddCustomCase}
              >
                <Plus className='size-3.5' />
                {t('Add Custom Question')}
              </Button>
            </div>

            <div className='flex flex-wrap items-center gap-1'>
              <Button
                type='button'
                size='sm'
                variant={categoryFilter === 'all' ? 'secondary' : 'ghost'}
                className='h-6.5 rounded-md px-2 text-[11px]'
                onClick={() => setCategoryFilter('all')}
              >
                {t('All')} ({props.cases.length})
              </Button>
              {CATEGORY_KEYS.map((cat) => {
                const count = props.cases.filter(
                  (c) => c.category === cat
                ).length
                if (count === 0) return null
                const meta = IQ_CATEGORY_META[cat]
                return (
                  <Button
                    key={cat}
                    type='button'
                    size='sm'
                    variant={categoryFilter === cat ? 'secondary' : 'ghost'}
                    className='h-6.5 gap-1 rounded-md px-2 text-[11px]'
                    onClick={() => setCategoryFilter(cat)}
                  >
                    <span
                      className={cn('size-1.5 rounded-full', meta.dotClass)}
                      aria-hidden='true'
                    />
                    <span>{t(meta.labelKey)}</span>
                    <span className='text-muted-foreground font-mono text-[10px]'>
                      {count}
                    </span>
                  </Button>
                )
              })}
            </div>
          </div>

          <div className='hover-scrollbar max-h-[540px] divide-y overflow-y-auto'>
            {filteredCases.length === 0 ? (
              <div className='p-6'>
                <EmptyState
                  title={t('No IQ Questions in Suite')}
                  description={t(
                    'Pick a built-in suite template above or add your own custom benchmark question.'
                  )}
                />
              </div>
            ) : (
              filteredCases.map((item) => {
                const selected = activeCase?.id === item.id
                const catMeta =
                  IQ_CATEGORY_META[item.category] ?? IQ_CATEGORY_META.custom
                const diffMeta =
                  IQ_DIFFICULTY_META[item.difficulty] ?? IQ_DIFFICULTY_META.hard
                return (
                  <div
                    key={item.id}
                    className={cn(
                      'flex items-start gap-2.5 p-3 transition-colors',
                      selected ? 'bg-primary/[0.05]' : 'hover:bg-muted/35',
                      !item.enabled && 'opacity-55'
                    )}
                  >
                    <div className='pt-0.5'>
                      <Switch
                        aria-label={item.title}
                        checked={item.enabled}
                        onCheckedChange={(checked) =>
                          updateCase(item.id, { enabled: checked })
                        }
                      />
                    </div>
                    <button
                      type='button'
                      onClick={() => {
                        setSelectedCaseId(item.id)
                        setSandboxReply('')
                      }}
                      className='min-w-0 flex-1 space-y-1 text-left'
                    >
                      <div className='flex flex-wrap items-center gap-1.5'>
                        <span
                          className={cn(
                            'truncate text-xs font-semibold',
                            selected ? 'text-primary' : 'text-foreground'
                          )}
                        >
                          {item.title || t('Untitled Question')}
                        </span>
                        <Badge
                          variant='outline'
                          className={cn(
                            'h-4.5 rounded px-1.5 text-[10px]',
                            catMeta.badgeClass
                          )}
                        >
                          {t(catMeta.labelKey)}
                        </Badge>
                        <Badge
                          variant='outline'
                          className={cn(
                            'h-4.5 rounded px-1.5 text-[10px]',
                            diffMeta.badgeClass
                          )}
                        >
                          {t(diffMeta.labelKey)}
                        </Badge>
                        <span className='text-muted-foreground font-mono text-[10px]'>
                          {item.weight} {t('pts')}
                        </span>
                      </div>
                      <p className='text-muted-foreground line-clamp-2 text-[11px] leading-relaxed'>
                        {item.prompt || t('Click to write prompt...')}
                      </p>
                      {item.expected_answer && item.match_mode !== 'none' && (
                        <div className='text-muted-foreground truncate font-mono text-[10px]'>
                          {t(
                            MATCH_MODE_OPTIONS.find(
                              (m) => m.value === item.match_mode
                            )?.labelKey ?? 'Contains Keyword (| for OR)'
                          )}
                          :{' '}
                          <span className='text-emerald-700 dark:text-emerald-300'>
                            {item.expected_answer}
                          </span>
                        </div>
                      )}
                    </button>
                    <div className='flex shrink-0 items-center gap-0.5'>
                      <Button
                        type='button'
                        variant='ghost'
                        size='icon-sm'
                        title={t('Duplicate')}
                        aria-label={t('Duplicate')}
                        onClick={() => handleDuplicateCase(item)}
                      >
                        <Copy className='size-3.5' />
                      </Button>
                      <Button
                        type='button'
                        variant='ghost'
                        size='icon-sm'
                        title={t('Delete')}
                        aria-label={t('Delete')}
                        className='text-muted-foreground hover:text-destructive'
                        onClick={() => handleDeleteCase(item.id)}
                      >
                        <Trash2 className='size-3.5' />
                      </Button>
                    </div>
                  </div>
                )
              })
            )}
          </div>
        </div>

        {/* Right: Active Question Live Editor */}
        <div className='bg-card rounded-2xl border p-4 shadow-xs'>
          {!activeCase ? (
            <EmptyState
              className='min-h-[300px]'
              title={t('Select or Create a Question')}
              description={t(
                'Choose any question on the left to customize its prompt, weight, and automated grading rule.'
              )}
            />
          ) : (
            <div className='space-y-3.5'>
              <div className='flex flex-wrap items-center justify-between gap-2 border-b pb-2.5'>
                <div className='flex items-center gap-2'>
                  <FlaskConical className='text-primary size-4' />
                  <h4 className='text-sm font-semibold'>
                    {t('Question Editor')}
                  </h4>
                </div>
                <span className='text-muted-foreground font-mono text-[11px]'>
                  {activeCase.id}
                </span>
              </div>

              <div className='space-y-1.5'>
                <Label htmlFor={`${idPrefix}-case-title`} className='text-xs'>
                  {t('Question Title')}
                </Label>
                <Input
                  id={`${idPrefix}-case-title`}
                  value={activeCase.title}
                  onChange={(event) =>
                    updateCase(activeCase.id, { title: event.target.value })
                  }
                  placeholder={t('e.g. Modular Arithmetic Reasoning')}
                  className='h-8 text-xs'
                />
              </div>

              <div className='grid grid-cols-1 gap-3 sm:grid-cols-3'>
                <div className='space-y-1.5'>
                  <Label
                    htmlFor={`${idPrefix}-case-category`}
                    className='text-xs'
                  >
                    {t('Dimension')}
                  </Label>
                  <Select
                    value={activeCase.category}
                    onValueChange={(value) => {
                      if (value) {
                        updateCase(activeCase.id, {
                          category: value as ChannelHealthTextTestCaseCategory,
                        })
                      }
                    }}
                    items={categoryLabels}
                  >
                    <SelectTrigger
                      id={`${idPrefix}-case-category`}
                      className='h-8 text-xs'
                    >
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {CATEGORY_KEYS.map((key) => (
                        <SelectItem key={key} value={key} className='text-xs'>
                          {categoryLabels[key]}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>

                <div className='space-y-1.5'>
                  <Label
                    htmlFor={`${idPrefix}-case-difficulty`}
                    className='text-xs'
                  >
                    {t('Difficulty')}
                  </Label>
                  <Select
                    value={activeCase.difficulty}
                    onValueChange={(value) => {
                      if (value) {
                        updateCase(activeCase.id, {
                          difficulty:
                            value as ChannelHealthTextTestCaseDifficulty,
                        })
                      }
                    }}
                    items={difficultyLabels}
                  >
                    <SelectTrigger
                      id={`${idPrefix}-case-difficulty`}
                      className='h-8 text-xs'
                    >
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {DIFFICULTY_KEYS.map((key) => (
                        <SelectItem key={key} value={key} className='text-xs'>
                          {difficultyLabels[key]}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>

                <div className='space-y-1.5'>
                  <div className='flex items-center justify-between'>
                    <Label
                      htmlFor={`${idPrefix}-case-weight`}
                      className='text-xs'
                    >
                      {t('Score Weight')}
                    </Label>
                    <div className='flex items-center gap-0.5'>
                      {WEIGHT_PRESETS.map((w) => (
                        <button
                          key={w}
                          type='button'
                          onClick={() =>
                            updateCase(activeCase.id, { weight: w })
                          }
                          className={cn(
                            'rounded px-1 font-mono text-[10px]',
                            activeCase.weight === w
                              ? 'bg-primary text-primary-foreground'
                              : 'text-muted-foreground hover:bg-muted'
                          )}
                        >
                          {w}
                        </button>
                      ))}
                    </div>
                  </div>
                  <Input
                    id={`${idPrefix}-case-weight`}
                    type='number'
                    min={1}
                    max={100}
                    value={activeCase.weight}
                    onChange={(event) => {
                      const val = Number.parseInt(event.target.value, 10)
                      updateCase(activeCase.id, {
                        weight: Number.isFinite(val)
                          ? Math.min(100, Math.max(1, val))
                          : 10,
                      })
                    }}
                    className='h-8 font-mono text-xs'
                  />
                </div>
              </div>

              <div className='space-y-1.5'>
                <Label htmlFor={`${idPrefix}-case-prompt`} className='text-xs'>
                  {t('Question Prompt')}
                </Label>
                <Textarea
                  id={`${idPrefix}-case-prompt`}
                  value={activeCase.prompt}
                  onChange={(event) =>
                    updateCase(activeCase.id, { prompt: event.target.value })
                  }
                  placeholder={t(
                    'Enter the reasoning puzzle, math problem, code snippet, or constraint task...'
                  )}
                  rows={5}
                  maxLength={4000}
                  className='text-xs leading-relaxed'
                />
              </div>

              <div className='space-y-1.5'>
                <Label htmlFor={`${idPrefix}-case-sys`} className='text-xs'>
                  {t('Case System Prompt (Optional)')}
                </Label>
                <Textarea
                  id={`${idPrefix}-case-sys`}
                  value={activeCase.system_prompt ?? ''}
                  onChange={(event) =>
                    updateCase(activeCase.id, {
                      system_prompt: event.target.value,
                    })
                  }
                  placeholder={t(
                    'Overrides global system prompt for this question when set'
                  )}
                  rows={2}
                  maxLength={2000}
                  className='resize-none text-xs'
                />
              </div>

              <div className='grid grid-cols-1 gap-3 sm:grid-cols-2'>
                <div className='space-y-1.5'>
                  <Label htmlFor={`${idPrefix}-case-mode`} className='text-xs'>
                    {t('Verification Mode')}
                  </Label>
                  <Select
                    value={activeCase.match_mode}
                    onValueChange={(value) => {
                      if (
                        value === 'none' ||
                        value === 'contains' ||
                        value === 'exact' ||
                        value === 'regex'
                      ) {
                        updateCase(activeCase.id, { match_mode: value })
                      }
                    }}
                    items={matchModeLabels}
                  >
                    <SelectTrigger
                      id={`${idPrefix}-case-mode`}
                      className='h-8 text-xs'
                    >
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {MATCH_MODE_OPTIONS.map((opt) => (
                        <SelectItem
                          key={opt.value}
                          value={opt.value}
                          className='text-xs'
                        >
                          {t(opt.labelKey)}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>

                <div className='space-y-1.5'>
                  <Label
                    htmlFor={`${idPrefix}-case-expected`}
                    className='text-xs'
                  >
                    {t('Expected Answer')}
                  </Label>
                  <Input
                    id={`${idPrefix}-case-expected`}
                    value={activeCase.expected_answer ?? ''}
                    disabled={activeCase.match_mode === 'none'}
                    onChange={(event) =>
                      updateCase(activeCase.id, {
                        expected_answer: event.target.value,
                      })
                    }
                    placeholder={t('e.g. K,N,N or 16.7%|16.7')}
                    className='h-8 font-mono text-xs'
                  />
                </div>
              </div>

              {/* Local Rule Verification Sandbox */}
              {activeCase.match_mode !== 'none' && (
                <div className='border-border/60 bg-muted/25 space-y-1.5 rounded-xl border p-3'>
                  <div className='flex items-center justify-between gap-2'>
                    <Label
                      htmlFor={`${idPrefix}-sandbox`}
                      className='text-muted-foreground text-[11px] font-medium'
                    >
                      {t('Test Grading Rule Locally')}
                    </Label>
                    {sandboxCheck && (
                      <span
                        className={cn(
                          'inline-flex items-center gap-1 text-[11px] font-medium',
                          sandboxCheck.matched
                            ? 'text-emerald-600 dark:text-emerald-400'
                            : 'text-rose-600 dark:text-rose-400'
                        )}
                      >
                        {sandboxCheck.matched ? (
                          <>
                            <CheckCircle2 className='size-3.5' />
                            {t('Answer Matched')}
                          </>
                        ) : (
                          <>
                            <XCircle className='size-3.5' />
                            {sandboxCheck.error || t('Answer Mismatch')}
                          </>
                        )}
                      </span>
                    )}
                  </div>
                  <Input
                    id={`${idPrefix}-sandbox`}
                    value={sandboxReply}
                    onChange={(event) => setSandboxReply(event.target.value)}
                    placeholder={t(
                      'Type a simulated model reply to verify your exact / regex rule...'
                    )}
                    className='bg-background h-8 font-mono text-xs'
                  />
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Create / Edit Question Bank Dialog */}
      <ModelIqBankDialog
        key={bankDialogState.key}
        open={bankDialogState.open}
        mode={bankDialogState.mode}
        initialName={bankDialogState.initialName}
        initialDescription={bankDialogState.initialDescription}
        initialSource={bankDialogState.initialSource}
        onOpenChange={(open) =>
          setBankDialogState((prev) => ({ ...prev, open }))
        }
        onSubmit={handleSubmitBankDialog}
      />

      {/* Delete Question Bank Confirmation */}
      <ConfirmDialog
        open={deletingSuite != null}
        onOpenChange={(open) => {
          if (!open) {
            setDeletingSuite(null)
          }
        }}
        destructive
        title={t('Delete Question Bank')}
        desc={t(
          'Delete custom question bank "{{name}}"? Its questions will be removed once you save the configuration.',
          { name: deletingSuite?.name ?? '' }
        )}
        confirmText={t('Delete')}
        handleConfirm={handleConfirmDeleteBank}
      />
    </div>
  )
}
