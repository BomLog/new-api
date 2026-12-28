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
import { zodResolver } from '@hookform/resolvers/zod'
import {
  AlertCircle,
  ArrowDownToLine,
  Eye,
  History,
  Link2,
  PencilLine,
  Pin,
  PinOff,
  Plus,
  Save,
  Sparkles,
  Trash2,
} from 'lucide-react'
import { useMemo, useState } from 'react'
import { useForm, useWatch } from 'react-hook-form'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import * as z from 'zod'

import { ConfirmDialog } from '@/components/confirm-dialog'
import { StaticDataTable } from '@/components/data-table/static/static-data-table'
import { StaticRowActions } from '@/components/data-table/static/static-row-actions'
import { DateTimePicker } from '@/components/datetime-picker'
import { Dialog } from '@/components/dialog'
import { RichContent } from '@/components/rich-content'
import { StatusBadge } from '@/components/status-badge'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import {
  Form,
  FormControl,
  FormDescription,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from '@/components/ui/form'
import { Input } from '@/components/ui/input'
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { Switch } from '@/components/ui/switch'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { Textarea } from '@/components/ui/textarea'
import { toIntlLocale } from '@/i18n/languages'
import {
  extractAnnouncementPreview,
  getAnnouncementTypeMeta,
  partitionAnnouncementsForDisplay,
  sanitizeAnnouncementLink,
} from '@/lib/announcement'
import dayjs from '@/lib/dayjs'
import { formatTimestampRelative } from '@/lib/format'
import { handleServerError } from '@/lib/handle-server-error'
import { cn } from '@/lib/utils'

import { SettingsSwitchField } from '../components/settings-form-layout'
import { SettingsSection } from '../components/settings-section'
import { useUpdateOption } from '../hooks/use-update-option'

type AnnouncementTypeValue =
  | 'default'
  | 'ongoing'
  | 'success'
  | 'warning'
  | 'error'

type Announcement = {
  id: number
  title?: string
  content: string
  publishDate: string
  type: AnnouncementTypeValue
  extra?: string
  link?: string
  pinned?: boolean
}

type AnnouncementsSectionProps = {
  enabled: boolean
  data: string
  legacyNotice?: string
}

const announcementSchema = z.object({
  title: z.string().max(120, 'Title must be at most 120 characters').optional(),
  content: z
    .string()
    .trim()
    .min(1, 'Content is required')
    .max(2000, 'Content must be at most 2000 characters'),
  publishDate: z.string().min(1, 'Publish date is required'),
  type: z.enum(['default', 'ongoing', 'success', 'warning', 'error']),
  extra: z.string().max(300, 'Extra must be at most 300 characters').optional(),
  link: z
    .string()
    .max(500, 'Link must be at most 500 characters')
    .refine(
      (val) => !val || !val.trim() || sanitizeAnnouncementLink(val) !== null,
      'Enter a valid http(s):// URL or internal /path'
    )
    .optional(),
  pinned: z.boolean().optional(),
})

type AnnouncementFormValues = z.infer<typeof announcementSchema>

const ANNOUNCEMENT_FORM_ID = 'announcement-form'

const TYPE_OPTIONS: ReadonlyArray<{
  value: AnnouncementTypeValue
  labelKey: string
  dotClassName: string
}> = [
  { value: 'default', labelKey: 'Default', dotClassName: 'bg-slate-400' },
  { value: 'ongoing', labelKey: 'Ongoing', dotClassName: 'bg-sky-500' },
  { value: 'success', labelKey: 'Success', dotClassName: 'bg-emerald-500' },
  { value: 'warning', labelKey: 'Warning', dotClassName: 'bg-amber-500' },
  { value: 'error', labelKey: 'Error', dotClassName: 'bg-rose-500' },
]

const QUICK_TEMPLATES: ReadonlyArray<{
  id: string
  labelKey: string
  title: string
  type: AnnouncementTypeValue
  content: string
}> = [
  {
    id: 'maintenance',
    labelKey: 'Scheduled Maintenance',
    title: 'Scheduled Maintenance Notice',
    type: 'warning',
    content:
      '**Maintenance Window:** 02:00 - 03:00 (UTC+8)\n\n- Upstream API relay continues with automatic failover.\n- Brief latency fluctuations may occur during database maintenance.',
  },
  {
    id: 'new-model',
    labelKey: 'New Model Launch',
    title: 'New Models Available Now',
    type: 'success',
    content:
      'We have added new flagship models to our routing pool:\n\n- Check **Model Square** for pricing and capability tags.\n- Test directly in **Playground**.',
  },
]

function parseAnnouncementsJson(raw: string): Announcement[] {
  try {
    const parsed: unknown = JSON.parse(raw || '[]')
    if (!Array.isArray(parsed)) {
      return []
    }
    return parsed
      .filter(
        (item): item is Record<string, unknown> =>
          Boolean(item) && typeof item === 'object'
      )
      .map((item, idx) => {
        const rawType = typeof item.type === 'string' ? item.type : 'default'
        const normalizedType: AnnouncementTypeValue =
          rawType === 'ongoing' ||
          rawType === 'success' ||
          rawType === 'warning' ||
          rawType === 'error'
            ? rawType
            : 'default'
        return {
          id:
            typeof item.id === 'number' && Number.isFinite(item.id)
              ? item.id
              : idx + 1,
          title: typeof item.title === 'string' ? item.title : '',
          content: typeof item.content === 'string' ? item.content : '',
          publishDate:
            typeof item.publishDate === 'string' && item.publishDate
              ? item.publishDate
              : new Date().toISOString(),
          type: normalizedType,
          extra: typeof item.extra === 'string' ? item.extra : '',
          link: typeof item.link === 'string' ? item.link : '',
          pinned: Boolean(item.pinned),
        }
      })
  } catch {
    return []
  }
}

function AnnouncementLivePreview(props: {
  control: ReturnType<typeof useForm<AnnouncementFormValues>>['control']
}) {
  const { t } = useTranslation()
  const values = useWatch({ control: props.control })
  const typeMeta = getAnnouncementTypeMeta(values.type)
  const titleText = (values.title ?? '').trim()
  const contentText = (values.content ?? '').trim()
  const extraText = (values.extra ?? '').trim()
  const safeLink = sanitizeAnnouncementLink(values.link)

  return (
    <div
      className={cn(
        'relative overflow-hidden rounded-xl border p-4',
        typeMeta.bannerClassName
      )}
    >
      <span
        className={cn(
          'absolute inset-y-0 start-0 w-1',
          typeMeta.accentBarClassName
        )}
        aria-hidden='true'
      />
      <div className='space-y-2.5 ps-1.5'>
        <div className='flex flex-wrap items-center gap-1.5'>
          <StatusBadge
            label={t(typeMeta.labelKey)}
            variant={typeMeta.badgeVariant}
            size='sm'
            showDot
            copyable={false}
            className={cn(
              'h-5 rounded-md border px-1.5 text-xs',
              typeMeta.badgeClassName
            )}
          />
          {values.pinned ? (
            <Badge
              variant='outline'
              className='h-5 gap-1 rounded-md border-amber-500/35 bg-amber-500/10 px-1.5 text-[11px] font-medium text-amber-700 dark:text-amber-300'
            >
              <Pin className='size-2.5' aria-hidden='true' />
              {t('Pinned')}
            </Badge>
          ) : null}
          <Badge variant='secondary' className='h-5 px-1.5 text-[11px]'>
            {t('Preview')}
          </Badge>
        </div>

        {titleText ? (
          <h4 className='text-foreground text-base leading-snug font-semibold'>
            {titleText}
          </h4>
        ) : null}

        {contentText ? (
          <div className='bg-background/70 rounded-lg border px-3.5 py-2.5 text-sm leading-relaxed'>
            <RichContent breaks content={contentText} />
          </div>
        ) : (
          <p className='text-muted-foreground text-xs italic'>
            {t('Enter announcement content to preview how users will see it.')}
          </p>
        )}

        {extraText ? (
          <div className='bg-muted/55 text-muted-foreground rounded-lg border px-3 py-2 text-xs'>
            <RichContent breaks content={extraText} />
          </div>
        ) : null}

        {safeLink ? (
          <div className='text-primary inline-flex items-center gap-1 text-xs font-medium'>
            <Link2 className='size-3.5' aria-hidden='true' />
            <span className='truncate'>{safeLink.href}</span>
          </div>
        ) : null}
      </div>
    </div>
  )
}

export function AnnouncementsSection(props: AnnouncementsSectionProps) {
  const { t, i18n } = useTranslation()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  const updateOption = useUpdateOption()

  const [syncedData, setSyncedData] = useState(props.data)
  const [announcements, setAnnouncements] = useState<Announcement[]>(() =>
    parseAnnouncementsJson(props.data)
  )
  const [syncedEnabled, setSyncedEnabled] = useState(props.enabled)
  const [isEnabled, setIsEnabled] = useState(props.enabled)
  const [syncedLegacyNotice, setSyncedLegacyNotice] = useState(
    props.legacyNotice ?? ''
  )
  const [pendingLegacyClear, setPendingLegacyClear] = useState(false)
  const [hasChanges, setHasChanges] = useState(false)
  const [selectedIds, setSelectedIds] = useState<number[]>([])
  const [showDialog, setShowDialog] = useState(false)
  const [editorTab, setEditorTab] = useState<'write' | 'preview'>('write')
  const [showDeleteDialog, setShowDeleteDialog] = useState(false)
  const [editingAnnouncement, setEditingAnnouncement] =
    useState<Announcement | null>(null)
  const [deleteTarget, setDeleteTarget] = useState<'single' | 'batch'>('single')

  if (props.data !== syncedData) {
    setSyncedData(props.data)
    setAnnouncements(parseAnnouncementsJson(props.data))
    setHasChanges(false)
    setSelectedIds([])
  }

  if (props.enabled !== syncedEnabled) {
    setSyncedEnabled(props.enabled)
    setIsEnabled(props.enabled)
  }

  if ((props.legacyNotice ?? '') !== syncedLegacyNotice) {
    setSyncedLegacyNotice(props.legacyNotice ?? '')
    setPendingLegacyClear(false)
  }

  const trimmedLegacyNotice = pendingLegacyClear
    ? ''
    : syncedLegacyNotice.trim()

  const form = useForm<AnnouncementFormValues>({
    resolver: zodResolver(announcementSchema),
    defaultValues: {
      title: '',
      content: '',
      publishDate: '',
      type: 'default',
      extra: '',
      link: '',
      pinned: false,
    },
  })

  const handleToggleEnabled = async (checked: boolean) => {
    try {
      await updateOption.mutateAsync({
        key: 'console_setting.announcements_enabled',
        value: checked,
      })
      setIsEnabled(checked)
      toast.success(t('Setting saved'))
    } catch (error) {
      handleServerError(error, t('Failed to update setting'))
    }
  }

  const handleAdd = (defaultPinned = false) => {
    setEditingAnnouncement(null)
    setEditorTab('write')
    form.reset({
      title: '',
      content: '',
      publishDate: new Date().toISOString(),
      type: defaultPinned ? 'ongoing' : 'default',
      extra: '',
      link: '',
      pinned: defaultPinned,
    })
    setShowDialog(true)
  }

  const handleEdit = (announcement: Announcement) => {
    setEditingAnnouncement(announcement)
    setEditorTab('write')
    form.reset({
      title: announcement.title || '',
      content: announcement.content,
      publishDate: announcement.publishDate,
      type: announcement.type,
      extra: announcement.extra || '',
      link: announcement.link || '',
      pinned: Boolean(announcement.pinned),
    })
    setShowDialog(true)
  }

  const handleImportLegacyNotice = () => {
    if (!trimmedLegacyNotice) {
      return
    }
    const alreadyExists = announcements.some(
      (item) => item.content.trim() === trimmedLegacyNotice
    )
    if (!alreadyExists) {
      const nextId = Math.max(...announcements.map((item) => item.id), 0) + 1
      setAnnouncements((prev) => [
        {
          id: nextId,
          content: trimmedLegacyNotice.slice(0, 2000),
          publishDate: new Date().toISOString(),
          type: 'warning',
          pinned: true,
        },
        ...prev,
      ])
    }
    setPendingLegacyClear(true)
    setHasChanges(true)
    toast.success(t('Announcement added. Click "Save Settings" to apply.'))
  }

  const handleApplyTemplate = (template: (typeof QUICK_TEMPLATES)[number]) => {
    if (!form.getValues('title')) {
      form.setValue('title', template.title, { shouldDirty: true })
    }
    form.setValue('type', template.type, { shouldDirty: true })
    form.setValue('content', template.content, {
      shouldDirty: true,
      shouldValidate: true,
    })
  }

  const handleTogglePinRow = (announcement: Announcement) => {
    setAnnouncements((prev) =>
      prev.map((item) =>
        item.id === announcement.id ? { ...item, pinned: !item.pinned } : item
      )
    )
    setHasChanges(true)
  }

  const handleDelete = (announcement: Announcement) => {
    setEditingAnnouncement(announcement)
    setDeleteTarget('single')
    setShowDeleteDialog(true)
  }

  const handleBatchDelete = () => {
    if (selectedIds.length === 0) {
      toast.error(t('Please select items to delete'))
      return
    }
    setDeleteTarget('batch')
    setShowDeleteDialog(true)
  }

  const confirmDelete = () => {
    if (deleteTarget === 'single' && editingAnnouncement) {
      setAnnouncements((prev) =>
        prev.filter((item) => item.id !== editingAnnouncement.id)
      )
      setSelectedIds((prev) =>
        prev.filter((id) => id !== editingAnnouncement.id)
      )
      setHasChanges(true)
      toast.success(t('Announcement deleted. Click "Save Settings" to apply.'))
    } else if (deleteTarget === 'batch') {
      const removedCount = selectedIds.length
      setAnnouncements((prev) =>
        prev.filter((item) => !selectedIds.includes(item.id))
      )
      setSelectedIds([])
      setHasChanges(true)
      toast.success(
        t('{{count}} announcements deleted. Click "Save Settings" to apply.', {
          count: removedCount,
        })
      )
    }
    setShowDeleteDialog(false)
    setEditingAnnouncement(null)
  }

  const handleSubmitForm = (values: AnnouncementFormValues) => {
    const cleaned = {
      title: (values.title ?? '').trim(),
      content: values.content.trim(),
      publishDate: values.publishDate,
      type: values.type,
      extra: (values.extra ?? '').trim(),
      link: (values.link ?? '').trim(),
      pinned: Boolean(values.pinned),
    }

    if (editingAnnouncement) {
      setAnnouncements((prev) =>
        prev.map((item) =>
          item.id === editingAnnouncement.id ? { ...item, ...cleaned } : item
        )
      )
      toast.success(t('Announcement updated. Click "Save Settings" to apply.'))
    } else {
      const newId = Math.max(...announcements.map((item) => item.id), 0) + 1
      setAnnouncements((prev) => [...prev, { id: newId, ...cleaned }])
      toast.success(t('Announcement added. Click "Save Settings" to apply.'))
    }
    setHasChanges(true)
    setShowDialog(false)
  }

  const handleSaveAll = async () => {
    try {
      const serialized = announcements.map((item) => {
        const out: Record<string, unknown> = {
          id: item.id,
          content: item.content,
          publishDate: item.publishDate,
          type: item.type,
        }
        if (item.title && item.title.trim()) {
          out.title = item.title.trim()
        }
        if (item.extra && item.extra.trim()) {
          out.extra = item.extra.trim()
        }
        if (item.link && item.link.trim()) {
          out.link = item.link.trim()
        }
        if (item.pinned) {
          out.pinned = true
        }
        return out
      })
      await updateOption.mutateAsync({
        key: 'console_setting.announcements',
        value: JSON.stringify(serialized),
      })
      if (pendingLegacyClear) {
        await updateOption.mutateAsync({
          key: 'Notice',
          value: '',
        })
        setSyncedLegacyNotice('')
        setPendingLegacyClear(false)
      }
      setHasChanges(false)
      toast.success(t('Announcements saved successfully'))
    } catch (error) {
      handleServerError(error, t('Failed to save announcements'))
    }
  }

  const toggleSelectGroup = (items: Announcement[], checked: boolean) => {
    const groupIds = new Set(items.map((item) => item.id))
    setSelectedIds((prev) => {
      if (checked) {
        return [...new Set([...prev, ...groupIds])]
      }
      return prev.filter((id) => !groupIds.has(id))
    })
  }

  const toggleSelectOne = (id: number, checked: boolean) => {
    setSelectedIds((prev) =>
      checked ? [...prev, id] : prev.filter((item) => item !== id)
    )
  }

  const partitioned = useMemo(
    () => partitionAnnouncementsForDisplay(announcements),
    [announcements]
  )

  const buildColumns = (groupItems: Announcement[]) => {
    const allGroupSelected =
      groupItems.length > 0 &&
      groupItems.every((item) => selectedIds.includes(item.id))

    return [
      {
        id: 'select',
        header: (
          <Checkbox
            checked={allGroupSelected}
            onCheckedChange={(checked) =>
              toggleSelectGroup(groupItems, Boolean(checked))
            }
          />
        ),
        className: 'w-11',
        cell: (announcement: Announcement) => (
          <Checkbox
            checked={selectedIds.includes(announcement.id)}
            onCheckedChange={(checked) =>
              toggleSelectOne(announcement.id, Boolean(checked))
            }
          />
        ),
      },
      {
        id: 'content',
        header: t('Content'),
        cellClassName: 'max-w-md',
        cell: (announcement: Announcement) => {
          const preview = extractAnnouncementPreview(
            announcement.content,
            96,
            announcement.title
          )
          return (
            <div className='min-w-0 space-y-0.5'>
              <div className='flex items-center gap-1.5'>
                {announcement.pinned ? (
                  <Badge
                    variant='outline'
                    className='h-4.5 shrink-0 gap-0.5 rounded border-amber-500/35 bg-amber-500/10 px-1 text-[10px] font-medium text-amber-700 dark:text-amber-300'
                  >
                    <Pin className='size-2.5' aria-hidden='true' />
                    {t('Pinned')}
                  </Badge>
                ) : null}
                <span className='text-foreground truncate text-sm font-medium'>
                  {preview.headline}
                </span>
              </div>
              {preview.summary ? (
                <p className='text-muted-foreground truncate text-xs'>
                  {preview.summary}
                </p>
              ) : null}
              {announcement.link ? (
                <div className='text-primary inline-flex max-w-full items-center gap-1 text-[11px]'>
                  <Link2 className='size-3 shrink-0' aria-hidden='true' />
                  <span className='truncate'>{announcement.link}</span>
                </div>
              ) : null}
            </div>
          )
        },
      },
      {
        id: 'type',
        header: t('Type'),
        cell: (announcement: Announcement) => {
          const meta = getAnnouncementTypeMeta(announcement.type)
          return (
            <StatusBadge
              label={t(meta.labelKey)}
              variant={meta.badgeVariant}
              showDot
              copyable={false}
            />
          )
        },
      },
      {
        id: 'publish-date',
        header: t('Publish Date'),
        cell: (announcement: Announcement) => (
          <div className='flex flex-col gap-0.5'>
            <span className='text-sm font-medium'>
              {formatTimestampRelative(
                new Date(announcement.publishDate).getTime(),
                'milliseconds',
                locale
              )}
            </span>
            <span className='text-muted-foreground font-mono text-xs tabular-nums'>
              {dayjs(announcement.publishDate).format('YYYY-MM-DD HH:mm:ss')}
            </span>
          </div>
        ),
      },
      {
        id: 'extra',
        header: t('Extra'),
        cellClassName: 'text-muted-foreground max-w-52 truncate text-xs',
        cell: (announcement: Announcement) => announcement.extra || '-',
      },
      {
        id: 'actions',
        header: t('Actions'),
        cell: (announcement: Announcement) => (
          <div className='flex items-center gap-1'>
            <Button
              type='button'
              variant='ghost'
              size='icon'
              className='size-8'
              title={
                announcement.pinned
                  ? t('Unpin announcement')
                  : t('Pin announcement')
              }
              aria-label={
                announcement.pinned
                  ? t('Unpin announcement')
                  : t('Pin announcement')
              }
              onClick={() => handleTogglePinRow(announcement)}
            >
              {announcement.pinned ? (
                <PinOff
                  className='size-3.5 text-amber-600 dark:text-amber-400'
                  aria-hidden='true'
                />
              ) : (
                <Pin
                  className='text-muted-foreground size-3.5'
                  aria-hidden='true'
                />
              )}
            </Button>
            <StaticRowActions
              editLabel={t('Edit')}
              deleteLabel={t('Delete')}
              menuLabel={t('Open menu')}
              onEdit={() => handleEdit(announcement)}
              onDelete={() => handleDelete(announcement)}
            />
          </div>
        ),
      },
    ]
  }

  return (
    <SettingsSection title={t('Announcements')}>
      <div className='space-y-5'>
        <div className='flex flex-wrap items-center justify-between gap-2'>
          <div className='flex flex-wrap items-center gap-2'>
            <Button onClick={() => handleAdd(true)} size='sm'>
              <Pin className='mr-1.5 size-3.5' aria-hidden='true' />
              {t('Add Pinned Announcement')}
            </Button>
            <Button
              onClick={() => handleAdd(false)}
              size='sm'
              variant='outline'
            >
              <Plus className='mr-1.5 size-4' aria-hidden='true' />
              {t('Add Announcement')}
            </Button>
            <Button
              onClick={handleBatchDelete}
              size='sm'
              variant='destructive'
              disabled={selectedIds.length === 0}
            >
              <Trash2 className='mr-1.5 size-4' aria-hidden='true' />
              {t('Delete (')}
              {selectedIds.length})
            </Button>
            <Button
              onClick={handleSaveAll}
              size='sm'
              variant={hasChanges ? 'default' : 'secondary'}
              disabled={!hasChanges || updateOption.isPending}
            >
              <Save className='mr-1.5 size-4' aria-hidden='true' />
              {updateOption.isPending ? t('Saving...') : t('Save Settings')}
            </Button>
          </div>
          <SettingsSwitchField
            checked={isEnabled}
            onCheckedChange={handleToggleEnabled}
            label={t('Enabled')}
            className='py-0'
          />
        </div>

        {trimmedLegacyNotice ? (
          <div className='border-primary/30 bg-primary/[0.06] flex flex-wrap items-center justify-between gap-3 rounded-xl border px-3.5 py-2.5 text-xs'>
            <span className='text-foreground flex items-center gap-2'>
              <AlertCircle
                className='text-primary size-4 shrink-0'
                aria-hidden='true'
              />
              <span>
                {t(
                  'Detected legacy System Notice content. Import it into Pinned Announcements to manage everything in one place.'
                )}
              </span>
            </span>
            <Button
              type='button'
              size='sm'
              variant='outline'
              className='h-7 gap-1.5 px-2.5 text-xs'
              onClick={handleImportLegacyNotice}
            >
              <ArrowDownToLine className='size-3.5' aria-hidden='true' />
              {t('Import to Pinned Announcements')}
            </Button>
          </div>
        ) : null}

        {hasChanges ? (
          <div className='flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-500/35 bg-amber-500/[0.07] px-3.5 py-2.5 text-xs'>
            <span className='flex items-center gap-2 font-medium text-amber-800 dark:text-amber-300'>
              <AlertCircle className='size-4 shrink-0' aria-hidden='true' />
              {t(
                'You have unsaved announcement changes. Click "Save Settings" to publish.'
              )}
            </span>
            <Button
              type='button'
              size='sm'
              className='h-7 px-2.5 text-xs'
              disabled={updateOption.isPending}
              onClick={() => void handleSaveAll()}
            >
              {t('Save Settings')}
            </Button>
          </div>
        ) : null}

        {/* Section 1: Pinned Announcements */}
        <section className='space-y-2.5'>
          <div className='flex flex-wrap items-center justify-between gap-2'>
            <div className='space-y-0.5'>
              <div className='flex items-center gap-2'>
                <span className='flex items-center gap-1.5 text-sm font-semibold text-amber-700 dark:text-amber-300'>
                  <Pin className='size-4' aria-hidden='true' />
                  {t('Pinned Announcements')}
                </span>
                <Badge
                  variant='outline'
                  className='h-5 border-amber-500/35 bg-amber-500/10 px-1.5 font-mono text-xs text-amber-700 tabular-nums dark:text-amber-300'
                >
                  {partitioned.pinned.length}
                </Badge>
              </div>
              <p className='text-muted-foreground text-xs'>
                {t(
                  'Highlighted at the top of the post-login dialog, notification bell, and overview panel.'
                )}
              </p>
            </div>
          </div>

          <StaticDataTable
            data={partitioned.pinned}
            getRowKey={(announcement) => announcement.id}
            emptyContent={t(
              'No pinned announcements. Pin an item below or add a new pinned announcement.'
            )}
            columns={buildColumns(partitioned.pinned)}
          />
        </section>

        {/* Section 2: Past Announcements */}
        <section className='space-y-2.5'>
          <div className='flex flex-wrap items-center justify-between gap-2'>
            <div className='space-y-0.5'>
              <div className='flex items-center gap-2'>
                <span className='text-foreground flex items-center gap-1.5 text-sm font-semibold'>
                  <History
                    className='text-muted-foreground size-4'
                    aria-hidden='true'
                  />
                  {t('Past Announcements')}
                </span>
                <Badge
                  variant='secondary'
                  className='h-5 px-1.5 font-mono text-xs tabular-nums'
                >
                  {partitioned.past.length}
                </Badge>
              </div>
              <p className='text-muted-foreground text-xs'>
                {t(
                  'Historical announcements displayed below pinned items in reverse chronological order.'
                )}
              </p>
            </div>
          </div>

          <StaticDataTable
            data={partitioned.past}
            getRowKey={(announcement) => announcement.id}
            emptyContent={t(
              'No past announcements yet. Click "Add Announcement" to create one.'
            )}
            columns={buildColumns(partitioned.past)}
          />
        </section>
      </div>

      <Dialog
        open={showDialog}
        onOpenChange={setShowDialog}
        title={
          editingAnnouncement ? t('Edit Announcement') : t('Add Announcement')
        }
        description={t(
          'Create or update system announcements for the dashboard'
        )}
        contentClassName='sm:max-w-2xl'
        contentHeight='auto'
        bodyClassName='space-y-4'
        footer={
          <>
            <Button
              type='button'
              variant='outline'
              onClick={() => setShowDialog(false)}
            >
              {t('Cancel')}
            </Button>
            <Button type='submit' form={ANNOUNCEMENT_FORM_ID}>
              {editingAnnouncement ? t('Update') : t('Add')}
            </Button>
          </>
        }
      >
        <Form {...form}>
          <form
            id={ANNOUNCEMENT_FORM_ID}
            onSubmit={form.handleSubmit(handleSubmitForm)}
            className='space-y-4'
          >
            <Tabs
              value={editorTab}
              onValueChange={(val) => setEditorTab(val as 'write' | 'preview')}
            >
              <TabsList className='grid w-full grid-cols-2'>
                <TabsTrigger value='write' className='gap-1.5'>
                  <PencilLine className='size-3.5' aria-hidden='true' />
                  {t('Edit')}
                </TabsTrigger>
                <TabsTrigger value='preview' className='gap-1.5'>
                  <Eye className='size-3.5' aria-hidden='true' />
                  {t('Preview')}
                </TabsTrigger>
              </TabsList>

              <TabsContent value='write' className='mt-3.5 space-y-4'>
                <div className='flex flex-wrap items-center gap-1.5'>
                  <span className='text-muted-foreground mr-1 inline-flex items-center gap-1 text-xs'>
                    <Sparkles className='size-3.5' aria-hidden='true' />
                    {t('Quick Templates')}:
                  </span>
                  {QUICK_TEMPLATES.map((tpl) => (
                    <Button
                      key={tpl.id}
                      type='button'
                      variant='outline'
                      size='sm'
                      className='h-7 px-2.5 text-xs'
                      onClick={() => handleApplyTemplate(tpl)}
                    >
                      {t(tpl.labelKey)}
                    </Button>
                  ))}
                </div>

                <div className='grid gap-4 sm:grid-cols-2'>
                  <FormField
                    control={form.control}
                    name='title'
                    render={({ field }) => (
                      <FormItem>
                        <FormLabel>{t('Title (Optional)')}</FormLabel>
                        <FormControl>
                          <Input
                            maxLength={120}
                            placeholder={t(
                              'e.g. Claude 4.6 & GPT-5 Models Now Available'
                            )}
                            {...field}
                          />
                        </FormControl>
                        <FormMessage />
                      </FormItem>
                    )}
                  />

                  <FormField
                    control={form.control}
                    name='type'
                    render={({ field }) => (
                      <FormItem>
                        <FormLabel>{t('Type')}</FormLabel>
                        <Select
                          items={TYPE_OPTIONS.map((option) => ({
                            value: option.value,
                            label: (
                              <div className='flex items-center gap-2'>
                                <span
                                  className={cn(
                                    'size-2.5 rounded-full',
                                    option.dotClassName
                                  )}
                                />
                                <span>{t(option.labelKey)}</span>
                              </div>
                            ),
                          }))}
                          onValueChange={field.onChange}
                          value={field.value}
                        >
                          <FormControl>
                            <SelectTrigger>
                              <SelectValue
                                placeholder={t('Select announcement type')}
                              />
                            </SelectTrigger>
                          </FormControl>
                          <SelectContent alignItemWithTrigger={false}>
                            <SelectGroup>
                              {TYPE_OPTIONS.map((option) => (
                                <SelectItem
                                  key={option.value}
                                  value={option.value}
                                >
                                  <div className='flex items-center gap-2'>
                                    <span
                                      className={cn(
                                        'size-2.5 rounded-full',
                                        option.dotClassName
                                      )}
                                    />
                                    <span>{t(option.labelKey)}</span>
                                  </div>
                                </SelectItem>
                              ))}
                            </SelectGroup>
                          </SelectContent>
                        </Select>
                        <FormMessage />
                      </FormItem>
                    )}
                  />
                </div>

                <FormField
                  control={form.control}
                  name='content'
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>{t('Content')}</FormLabel>
                      <FormControl>
                        <Textarea
                          placeholder={t(
                            'Enter announcement content (supports Markdown)'
                          )}
                          rows={5}
                          maxLength={2000}
                          {...field}
                        />
                      </FormControl>
                      <FormDescription>
                        {t(
                          'Up to 2000 characters. Supports Markdown formatting.'
                        )}
                      </FormDescription>
                      <FormMessage />
                    </FormItem>
                  )}
                />

                <div className='grid gap-4 sm:grid-cols-2'>
                  <FormField
                    control={form.control}
                    name='publishDate'
                    render={({ field }) => (
                      <FormItem>
                        <FormLabel>{t('Publish Date')}</FormLabel>
                        <FormControl>
                          <DateTimePicker
                            value={
                              field.value ? new Date(field.value) : undefined
                            }
                            onChange={(date) =>
                              field.onChange(date ? date.toISOString() : '')
                            }
                            placeholder={t('Select publish date')}
                          />
                        </FormControl>
                        <FormMessage />
                      </FormItem>
                    )}
                  />

                  <FormField
                    control={form.control}
                    name='link'
                    render={({ field }) => (
                      <FormItem>
                        <FormLabel>{t('Action Link (Optional)')}</FormLabel>
                        <FormControl>
                          <Input
                            maxLength={500}
                            placeholder='/status or https://docs.example.com'
                            {...field}
                          />
                        </FormControl>
                        <FormMessage />
                      </FormItem>
                    )}
                  />
                </div>

                <div className='grid gap-4 sm:grid-cols-[1fr_auto] sm:items-end'>
                  <FormField
                    control={form.control}
                    name='extra'
                    render={({ field }) => (
                      <FormItem>
                        <FormLabel>{t('Extra Notes (Optional)')}</FormLabel>
                        <FormControl>
                          <Input
                            maxLength={300}
                            placeholder={t('Additional information')}
                            {...field}
                          />
                        </FormControl>
                        <FormMessage />
                      </FormItem>
                    )}
                  />

                  <FormField
                    control={form.control}
                    name='pinned'
                    render={({ field }) => (
                      <FormItem className='bg-muted/40 flex h-9 items-center gap-2.5 rounded-lg border px-3'>
                        <FormControl>
                          <Switch
                            checked={Boolean(field.value)}
                            onCheckedChange={field.onChange}
                          />
                        </FormControl>
                        <FormLabel className='!mt-0 cursor-pointer text-xs font-medium'>
                          {t('Pin to top')}
                        </FormLabel>
                      </FormItem>
                    )}
                  />
                </div>
              </TabsContent>

              <TabsContent value='preview' className='mt-3.5'>
                <AnnouncementLivePreview control={form.control} />
              </TabsContent>
            </Tabs>
          </form>
        </Form>
      </Dialog>

      <ConfirmDialog
        open={showDeleteDialog}
        onOpenChange={setShowDeleteDialog}
        title={t('Are you sure?')}
        desc={
          deleteTarget === 'single'
            ? t('This announcement will be removed from the list.')
            : t('{{count}} announcements will be removed from the list.', {
                count: selectedIds.length,
              })
        }
        destructive
        confirmText={t('Delete')}
        handleConfirm={confirmDelete}
      />
    </SettingsSection>
  )
}
