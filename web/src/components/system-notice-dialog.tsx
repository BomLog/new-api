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
  ArrowUpRight,
  Clock,
  ExternalLink,
  History,
  Info,
  Megaphone,
  Pin,
} from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import { Dialog } from '@/components/dialog'
import { RichContent } from '@/components/rich-content'
import { StatusBadge } from '@/components/status-badge'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { IconBadge } from '@/components/ui/icon-badge'
import { useNotifications } from '@/hooks/use-notifications'
import {
  type AnnouncementRecord,
  formatAnnouncementRelativeTime,
  getAnnouncementKey,
  getAnnouncementTypeMeta,
  sanitizeAnnouncementLink,
} from '@/lib/announcement'
import { formatDateTimeObject } from '@/lib/time'
import { cn } from '@/lib/utils'

function PopupAnnouncementCard(props: {
  item: AnnouncementRecord
  unread: boolean
}) {
  const { t } = useTranslation()
  const item = props.item
  const typeMeta = getAnnouncementTypeMeta(item.type)
  const safeLink = sanitizeAnnouncementLink(item.link)
  const explicitTitle = (item.title ?? '').trim()
  const publishDate = item.publishDate ? new Date(item.publishDate) : null
  const validDate =
    publishDate && !Number.isNaN(publishDate.getTime()) ? publishDate : null
  const relativeTime = validDate
    ? formatAnnouncementRelativeTime(validDate, t)
    : ''
  const absoluteTime = validDate ? formatDateTimeObject(validDate) : ''

  return (
    <article
      className={cn(
        'relative overflow-hidden rounded-xl border p-3.5 transition-colors',
        item.pinned
          ? 'border-amber-500/30 bg-gradient-to-br from-amber-500/[0.08] via-amber-500/[0.02] to-transparent'
          : 'border-border/70 bg-card/70',
        props.unread && !item.pinned && 'border-primary/25 bg-primary/[0.04]'
      )}
    >
      <span
        className={cn(
          'absolute inset-y-0 start-0 w-1',
          typeMeta.accentBarClassName
        )}
        aria-hidden='true'
      />

      <div className='space-y-2 ps-1.5'>
        <div className='flex flex-wrap items-center justify-between gap-2'>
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
            {item.pinned ? (
              <Badge
                variant='outline'
                className='h-5 gap-1 rounded-md border-amber-500/35 bg-amber-500/10 px-1.5 text-[11px] font-medium text-amber-700 dark:text-amber-300'
              >
                <Pin className='size-2.5' aria-hidden='true' />
                {t('Pinned')}
              </Badge>
            ) : null}
            {props.unread ? (
              <Badge
                variant='secondary'
                className='bg-primary/12 text-primary h-5 px-1.5 text-[11px] font-medium'
              >
                {t('New')}
              </Badge>
            ) : null}
          </div>

          {absoluteTime ? (
            <span className='text-muted-foreground inline-flex items-center gap-1 text-xs tabular-nums'>
              <Clock className='size-3 shrink-0' aria-hidden='true' />
              <span>
                {relativeTime
                  ? `${relativeTime} · ${absoluteTime}`
                  : absoluteTime}
              </span>
            </span>
          ) : null}
        </div>

        {explicitTitle ? (
          <h4 className='text-foreground text-sm leading-snug font-semibold'>
            {explicitTitle}
          </h4>
        ) : null}

        <div className='text-sm leading-relaxed'>
          <RichContent breaks content={item.content || ''} />
        </div>

        {item.extra ? (
          <div className='bg-muted/45 text-muted-foreground flex items-start gap-2 rounded-lg border px-3 py-2 text-xs'>
            <Info className='mt-0.5 size-3.5 shrink-0' aria-hidden='true' />
            <div className='min-w-0 flex-1'>
              <RichContent breaks content={item.extra} />
            </div>
          </div>
        ) : null}

        {safeLink ? (
          <div className='pt-0.5'>
            <a
              href={safeLink.href}
              target={safeLink.isExternal ? '_blank' : undefined}
              rel={safeLink.isExternal ? 'noopener noreferrer' : undefined}
              className='text-primary inline-flex items-center gap-1 text-xs font-medium hover:underline'
            >
              <span>{t('View Link')}</span>
              {safeLink.isExternal ? (
                <ExternalLink className='size-3' aria-hidden='true' />
              ) : (
                <ArrowUpRight className='size-3' aria-hidden='true' />
              )}
            </a>
          </div>
        ) : null}
      </div>
    </article>
  )
}

/**
 * Automatically surfaces unread announcements once after sign-in in a unified
 * view with Pinned Announcements on top and Past Announcements below.
 */
export function SystemNoticeDialog() {
  const { t } = useTranslation()
  const notifications = useNotifications()
  const [sessionDismissed, setSessionDismissed] = useState(false)

  const totalUnread = notifications.unreadCount
  const hasAnnouncements = notifications.announcements.length > 0

  const open =
    !notifications.loading &&
    !notifications.isNoticeClosedToday &&
    !sessionDismissed &&
    totalUnread > 0 &&
    hasAnnouncements

  if (!open) {
    return null
  }

  const handleCloseToday = () => {
    notifications.dismissNoticeForToday()
    setSessionDismissed(true)
  }

  const handleAcknowledge = () => {
    notifications.markAllRead()
    setSessionDismissed(true)
  }

  const handleOpenChange = (nextOpen: boolean) => {
    if (!nextOpen) {
      setSessionDismissed(true)
    }
  }

  return (
    <Dialog
      open={open}
      onOpenChange={handleOpenChange}
      title={
        <span className='flex items-center gap-2.5'>
          <IconBadge tone='warning' size='sm'>
            <Megaphone />
          </IconBadge>
          <span>{t('System Announcements')}</span>
          <Badge
            variant='secondary'
            className='bg-primary/10 text-primary h-5 px-2 text-[11px] font-semibold tabular-nums'
          >
            {totalUnread > 99 ? '99+' : totalUnread}
          </Badge>
        </span>
      }
      description={t('Latest platform updates and notices')}
      contentClassName='sm:max-w-2xl'
      contentHeight='auto'
      bodyClassName='space-y-3.5'
      footer={
        <div className='flex w-full flex-wrap items-center justify-between gap-2'>
          <Button
            type='button'
            variant='outline'
            size='sm'
            onClick={handleCloseToday}
          >
            {t('Close Today')}
          </Button>
          <Button type='button' size='sm' onClick={handleAcknowledge}>
            {t('Got it')}
          </Button>
        </div>
      }
    >
      <div className='max-h-[min(58vh,30rem)] space-y-4 overflow-y-auto overscroll-contain pr-1'>
        {notifications.pinnedAnnouncements.length > 0 ? (
          <section className='space-y-2.5'>
            <div className='flex items-center justify-between gap-2 px-0.5'>
              <div className='flex items-center gap-1.5 text-xs font-semibold text-amber-700 dark:text-amber-300'>
                <Pin className='size-3.5' aria-hidden='true' />
                <span>{t('Pinned Announcements')}</span>
              </div>
              <Badge
                variant='outline'
                className='h-5 border-amber-500/35 bg-amber-500/10 px-1.5 font-mono text-[10px] text-amber-700 tabular-nums dark:text-amber-300'
              >
                {notifications.pinnedAnnouncements.length}
              </Badge>
            </div>
            <div className='flex flex-col gap-2.5'>
              {notifications.pinnedAnnouncements.map((item, idx) => (
                <PopupAnnouncementCard
                  key={getAnnouncementKey(item) || `popup-pinned-${idx}`}
                  item={item}
                  unread={notifications.isAnnouncementUnread(item)}
                />
              ))}
            </div>
          </section>
        ) : null}

        {notifications.pastAnnouncements.length > 0 ? (
          <section className='space-y-2.5'>
            <div className='flex items-center justify-between gap-2 px-0.5'>
              <div className='text-muted-foreground flex items-center gap-1.5 text-xs font-semibold'>
                <History className='size-3.5' aria-hidden='true' />
                <span>{t('Past Announcements')}</span>
              </div>
              <Badge
                variant='secondary'
                className='h-5 px-1.5 font-mono text-[10px] tabular-nums'
              >
                {notifications.pastAnnouncements.length}
              </Badge>
            </div>
            <div className='flex flex-col gap-2.5'>
              {notifications.pastAnnouncements.map((item, idx) => (
                <PopupAnnouncementCard
                  key={getAnnouncementKey(item) || `popup-past-${idx}`}
                  item={item}
                  unread={notifications.isAnnouncementUnread(item)}
                />
              ))}
            </div>
          </section>
        ) : null}
      </div>
    </Dialog>
  )
}
