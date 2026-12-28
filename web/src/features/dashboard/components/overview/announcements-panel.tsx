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
  CheckCheck,
  ChevronRight,
  ExternalLink,
  History,
  Megaphone,
  Pin,
} from 'lucide-react'
import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { StatusBadge } from '@/components/status-badge'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { IconBadge } from '@/components/ui/icon-badge'
import { ScrollArea } from '@/components/ui/scroll-area'
import { useAnnouncements } from '@/features/dashboard/hooks/use-status-data'
import type { AnnouncementItem } from '@/features/dashboard/types'
import {
  extractAnnouncementPreview,
  formatAnnouncementRelativeTime,
  getAnnouncementKey,
  getAnnouncementTypeMeta,
  partitionAnnouncementsForDisplay,
  sanitizeAnnouncementLink,
} from '@/lib/announcement'
import { formatDateTimeObject } from '@/lib/time'
import { cn } from '@/lib/utils'
import { useNotificationStore } from '@/stores/notification-store'

import { PanelWrapper } from '../ui/panel-wrapper'
import { AnnouncementDetailModal } from './announcement-detail-dialog'

type AnnouncementFilter = 'all' | 'unread'

interface IndexedAnnouncementEntry {
  item: AnnouncementItem
  originalIndex: number
  key: string
}

export function AnnouncementsPanel() {
  const { t } = useTranslation()
  const { items: rawList, loading } = useAnnouncements()
  const readAnnouncementKeys = useNotificationStore(
    (s) => s.readAnnouncementKeys
  )
  const markAnnouncementsRead = useNotificationStore(
    (s) => s.markAnnouncementsRead
  )
  const [filterMode, setFilterMode] = useState<AnnouncementFilter>('all')
  const [selectedIndex, setSelectedIndex] = useState<number | null>(null)

  const partitioned = useMemo(
    () => partitionAnnouncementsForDisplay(rawList),
    [rawList]
  )
  const list = partitioned.all

  const readKeySet = useMemo(
    () => new Set(readAnnouncementKeys),
    [readAnnouncementKeys]
  )

  const unreadKeys = useMemo(() => {
    return list
      .map((item) => getAnnouncementKey(item))
      .filter((key) => Boolean(key) && !readKeySet.has(key))
  }, [list, readKeySet])

  const effectiveFilter: AnnouncementFilter =
    filterMode === 'unread' && unreadKeys.length > 0 ? 'unread' : 'all'

  const { pinnedEntries, pastEntries } = useMemo(() => {
    const entries: IndexedAnnouncementEntry[] = list.map(
      (item, originalIndex) => ({
        item,
        originalIndex,
        key: getAnnouncementKey(item) || `announcement-${originalIndex}`,
      })
    )
    const filtered =
      effectiveFilter === 'unread'
        ? entries.filter(
            (entry) => Boolean(entry.key) && !readKeySet.has(entry.key)
          )
        : entries
    return {
      pinnedEntries: filtered.filter((entry) => Boolean(entry.item.pinned)),
      pastEntries: filtered.filter((entry) => !entry.item.pinned),
    }
  }, [effectiveFilter, list, readKeySet])

  const selectedAnnouncement =
    selectedIndex !== null ? (list[selectedIndex] ?? null) : null
  const isDialogOpen = selectedAnnouncement !== null

  const openAnnouncementAt = (index: number) => {
    const item = list[index]
    if (!item) {
      return
    }
    const key = getAnnouncementKey(item)
    if (key) {
      markAnnouncementsRead([key])
    }
    setSelectedIndex(index)
  }

  const handleMarkAllRead = () => {
    if (unreadKeys.length > 0) {
      markAnnouncementsRead(unreadKeys)
    }
  }

  const renderEntryCard = (entry: IndexedAnnouncementEntry) => {
    const item = entry.item
    const isUnread = Boolean(entry.key) && !readKeySet.has(entry.key)
    const typeMeta = getAnnouncementTypeMeta(item.type)
    const preview = extractAnnouncementPreview(item.content, 120, item.title)
    const extraPreview = item.extra
      ? extractAnnouncementPreview(item.extra, 88).headline
      : ''
    const secondaryText = preview.summary || extraPreview
    const safeLink = sanitizeAnnouncementLink(item.link)
    const publishDate = item.publishDate ? new Date(item.publishDate) : null
    const validDate =
      publishDate && !Number.isNaN(publishDate.getTime()) ? publishDate : null
    const relativeTime = validDate
      ? formatAnnouncementRelativeTime(validDate, t)
      : ''
    const absoluteTime = validDate ? formatDateTimeObject(validDate) : ''

    return (
      <button
        key={entry.key}
        type='button'
        onClick={() => openAnnouncementAt(entry.originalIndex)}
        className={cn(
          'group relative w-full overflow-hidden rounded-xl border px-3.5 py-3 text-start transition-all outline-none',
          'hover:border-border hover:bg-muted/35 focus-visible:ring-ring focus-visible:ring-2',
          item.pinned
            ? 'border-amber-500/30 bg-amber-500/[0.035]'
            : 'border-border/60 bg-card/60',
          isUnread && !item.pinned && 'border-primary/25 bg-primary/[0.035]'
        )}
      >
        <span
          className={cn(
            'absolute inset-y-0 start-0 w-1 transition-opacity',
            typeMeta.accentBarClassName,
            !isUnread && !item.pinned && 'opacity-55 group-hover:opacity-100'
          )}
          aria-hidden='true'
        />

        <div className='flex items-start gap-2.5 ps-1.5'>
          <div className='flex min-w-0 flex-1 flex-col gap-1.5'>
            <div className='flex flex-wrap items-center justify-between gap-2'>
              <div className='flex flex-wrap items-center gap-1.5'>
                <StatusBadge
                  label={t(typeMeta.labelKey)}
                  variant={typeMeta.badgeVariant}
                  size='sm'
                  showDot
                  copyable={false}
                  className={cn(
                    'h-5 rounded-md border px-1.5 text-[11px]',
                    typeMeta.badgeClassName
                  )}
                />
                {item.pinned ? (
                  <Badge
                    variant='outline'
                    className='h-5 gap-0.5 rounded-md border-amber-500/35 bg-amber-500/10 px-1.5 text-[10px] font-medium text-amber-700 dark:text-amber-300'
                  >
                    <Pin className='size-2.5' aria-hidden='true' />
                    {t('Pinned')}
                  </Badge>
                ) : null}
                {isUnread ? (
                  <span
                    className='bg-primary inline-block size-2 rounded-full'
                    aria-label={t('New')}
                  />
                ) : null}
              </div>

              <div className='text-muted-foreground flex items-center gap-1.5 text-[11px] tabular-nums'>
                {safeLink ? (
                  <ExternalLink
                    className='size-3 shrink-0 opacity-70'
                    aria-hidden='true'
                  />
                ) : null}
                {absoluteTime ? (
                  <time title={absoluteTime}>
                    {relativeTime || absoluteTime}
                  </time>
                ) : null}
              </div>
            </div>

            <p
              className={cn(
                'line-clamp-1 text-sm leading-snug',
                isUnread
                  ? 'text-foreground font-semibold'
                  : 'text-foreground/90 font-medium'
              )}
            >
              {preview.headline || t('Announcement Details')}
            </p>

            {secondaryText ? (
              <p className='text-muted-foreground line-clamp-1 text-xs leading-relaxed'>
                {secondaryText}
              </p>
            ) : null}
          </div>

          <ChevronRight
            className='text-muted-foreground/55 group-hover:text-foreground mt-0.5 size-4 shrink-0 transition-transform group-hover:translate-x-0.5'
            aria-hidden='true'
          />
        </div>
      </button>
    )
  }

  return (
    <PanelWrapper
      title={
        <span className='flex items-center gap-2'>
          <IconBadge tone='warning' size='sm'>
            <Megaphone />
          </IconBadge>
          <span>{t('Announcements')}</span>
          {unreadKeys.length > 0 ? (
            <Badge
              variant='destructive'
              className='h-5 min-w-5 px-1.5 text-[11px] font-semibold tabular-nums'
            >
              {unreadKeys.length > 99 ? '99+' : unreadKeys.length}
            </Badge>
          ) : null}
        </span>
      }
      description={t('Latest platform updates and notices')}
      headerActions={
        unreadKeys.length > 0 ? (
          <div className='flex flex-wrap items-center gap-1.5'>
            <div
              className='bg-muted/65 inline-flex items-center rounded-lg border p-0.5'
              role='group'
              aria-label={t('Filter announcements')}
            >
              <button
                type='button'
                onClick={() => setFilterMode('all')}
                className={cn(
                  'rounded-md px-2 py-0.5 text-[11px] font-medium transition-colors',
                  effectiveFilter === 'all'
                    ? 'bg-background text-foreground shadow-2xs'
                    : 'text-muted-foreground hover:text-foreground'
                )}
              >
                {t('All')}
              </button>
              <button
                type='button'
                onClick={() => setFilterMode('unread')}
                className={cn(
                  'rounded-md px-2 py-0.5 text-[11px] font-medium transition-colors',
                  effectiveFilter === 'unread'
                    ? 'bg-background text-foreground shadow-2xs'
                    : 'text-muted-foreground hover:text-foreground'
                )}
              >
                {t('Unread')}
              </button>
            </div>

            <Button
              type='button'
              variant='ghost'
              size='sm'
              className='text-muted-foreground hover:text-foreground h-7 gap-1 px-2 text-xs'
              onClick={handleMarkAllRead}
            >
              <CheckCheck className='size-3.5' aria-hidden='true' />
              {t('Mark all as read')}
            </Button>
          </div>
        ) : undefined
      }
      loading={loading}
      empty={!list.length}
      emptyMessage={t('No announcements at this time')}
      height='h-80'
      contentClassName='p-0'
    >
      <ScrollArea className='h-80'>
        <div className='space-y-3 p-3 sm:p-4'>
          {pinnedEntries.length > 0 ? (
            <section className='space-y-2'>
              <div className='flex items-center justify-between gap-2 px-0.5'>
                <div className='flex items-center gap-1.5 text-[11px] font-semibold text-amber-700 dark:text-amber-300'>
                  <Pin className='size-3' aria-hidden='true' />
                  <span>{t('Pinned Announcements')}</span>
                </div>
                <span className='font-mono text-[11px] text-amber-700/80 tabular-nums dark:text-amber-300/80'>
                  {pinnedEntries.length}
                </span>
              </div>
              <div className='space-y-2'>
                {pinnedEntries.map((entry) => renderEntryCard(entry))}
              </div>
            </section>
          ) : null}

          {pastEntries.length > 0 ? (
            <section className='space-y-2'>
              <div className='flex items-center justify-between gap-2 px-0.5'>
                <div className='text-muted-foreground flex items-center gap-1.5 text-[11px] font-semibold'>
                  <History className='size-3' aria-hidden='true' />
                  <span>{t('Past Announcements')}</span>
                </div>
                <span className='text-muted-foreground font-mono text-[11px] tabular-nums'>
                  {pastEntries.length}
                </span>
              </div>
              <div className='space-y-2'>
                {pastEntries.map((entry) => renderEntryCard(entry))}
              </div>
            </section>
          ) : null}
        </div>
      </ScrollArea>

      <AnnouncementDetailModal
        open={isDialogOpen}
        onOpenChange={(open) => {
          if (!open) {
            setSelectedIndex(null)
          }
        }}
        announcement={selectedAnnouncement}
        currentIndex={selectedIndex ?? undefined}
        totalCount={list.length}
        onPrevious={
          selectedIndex !== null && selectedIndex > 0
            ? () => openAnnouncementAt(selectedIndex - 1)
            : undefined
        }
        onNext={
          selectedIndex !== null && selectedIndex < list.length - 1
            ? () => openAnnouncementAt(selectedIndex + 1)
            : undefined
        }
      />
    </PanelWrapper>
  )
}
