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
import { CheckCheck, ChevronRight, Megaphone } from 'lucide-react'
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
} from '@/lib/announcement'
import { formatDateTimeObject } from '@/lib/time'
import { cn } from '@/lib/utils'
import { useNotificationStore } from '@/stores/notification-store'

import { PanelWrapper } from '../ui/panel-wrapper'
import { AnnouncementDetailModal } from './announcement-detail-dialog'

export function AnnouncementsPanel() {
  const { t } = useTranslation()
  const { items: list, loading } = useAnnouncements()
  const readAnnouncementKeys = useNotificationStore(
    (s) => s.readAnnouncementKeys
  )
  const markAnnouncementsRead = useNotificationStore(
    (s) => s.markAnnouncementsRead
  )
  const [selectedIndex, setSelectedIndex] = useState<number | null>(null)

  const readKeySet = useMemo(
    () => new Set(readAnnouncementKeys),
    [readAnnouncementKeys]
  )

  const unreadKeys = useMemo(() => {
    return list
      .map((item) => getAnnouncementKey(item))
      .filter((key) => Boolean(key) && !readKeySet.has(key))
  }, [list, readKeySet])

  const selectedAnnouncement =
    selectedIndex !== null ? (list[selectedIndex] ?? null) : null
  const isDialogOpen = selectedAnnouncement !== null

  const openAnnouncementAt = (index: number) => {
    const item = list[index]
    if (!item) return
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

  return (
    <PanelWrapper
      title={
        <span className='flex items-center gap-2'>
          <IconBadge tone='warning' size='sm'>
            <Megaphone />
          </IconBadge>
          <span>{t('Announcements')}</span>
          {unreadKeys.length > 0 && (
            <Badge
              variant='destructive'
              className='h-5 min-w-5 px-1.5 text-[11px] font-semibold tabular-nums'
            >
              {unreadKeys.length > 99 ? '99+' : unreadKeys.length}
            </Badge>
          )}
        </span>
      }
      description={t('Latest platform updates and notices')}
      headerActions={
        unreadKeys.length > 0 ? (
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
        ) : undefined
      }
      loading={loading}
      empty={!list.length}
      emptyMessage={t('No announcements at this time')}
      height='h-72'
      contentClassName='p-0'
    >
      <ScrollArea className='h-72'>
        <div>
          {list.map((item: AnnouncementItem, idx: number) => {
            const key = getAnnouncementKey(item) || `announcement-${idx}`
            const isUnread = Boolean(key) && !readKeySet.has(key)
            const typeMeta = getAnnouncementTypeMeta(item.type)
            const { headline, summary } = extractAnnouncementPreview(
              item.content,
              120
            )
            const secondaryText =
              summary ||
              (item.extra
                ? extractAnnouncementPreview(item.extra, 100).headline
                : '')
            const publishDate = item.publishDate
              ? new Date(item.publishDate)
              : null
            const relativeTime = publishDate
              ? formatAnnouncementRelativeTime(publishDate, t)
              : ''
            const absoluteTime = publishDate
              ? formatDateTimeObject(publishDate)
              : ''

            return (
              <button
                key={key}
                type='button'
                onClick={() => openAnnouncementAt(idx)}
                className={cn(
                  'group hover:bg-muted/40 focus-visible:ring-ring w-full px-3.5 py-3 text-left transition-colors outline-none focus-visible:ring-2 focus-visible:ring-inset sm:px-5 sm:py-3.5',
                  isUnread && 'bg-primary/[0.035]',
                  idx < list.length - 1 && 'border-border/60 border-b'
                )}
              >
                <div className='flex items-start gap-2.5'>
                  <div className='flex min-w-0 flex-1 flex-col gap-1.5'>
                    <div className='flex flex-wrap items-center justify-between gap-2'>
                      <div className='flex items-center gap-1.5'>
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
                        {isUnread && (
                          <span
                            className='bg-primary inline-block size-2 rounded-full'
                            aria-label={t('Unread')}
                          />
                        )}
                      </div>
                      {absoluteTime && (
                        <time
                          className='text-muted-foreground/75 text-xs tabular-nums'
                          title={absoluteTime}
                        >
                          {relativeTime || absoluteTime}
                        </time>
                      )}
                    </div>

                    <p
                      className={cn(
                        'line-clamp-1 text-sm',
                        isUnread
                          ? 'text-foreground font-semibold'
                          : 'text-foreground/90 font-medium'
                      )}
                    >
                      {headline}
                    </p>

                    {secondaryText && (
                      <p className='text-muted-foreground line-clamp-1 text-xs'>
                        {secondaryText}
                      </p>
                    )}
                  </div>
                  <ChevronRight
                    className='text-muted-foreground/40 group-hover:text-foreground mt-1 size-4 shrink-0 transition-transform group-hover:translate-x-0.5'
                    aria-hidden='true'
                  />
                </div>
              </button>
            )
          })}
        </div>
      </ScrollArea>

      <AnnouncementDetailModal
        open={isDialogOpen}
        onOpenChange={(nextOpen) => {
          if (!nextOpen) {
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
