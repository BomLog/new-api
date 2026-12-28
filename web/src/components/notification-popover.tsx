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
import type { TFunction } from 'i18next'
import {
  ArrowUpRight,
  Bell,
  CheckCheck,
  ExternalLink,
  History,
  Info,
  Megaphone,
  Pin,
} from 'lucide-react'
import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'

import { RichContent } from '@/components/rich-content'
import { StatusBadge } from '@/components/status-badge'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from '@/components/ui/empty'
import {
  Popover,
  PopoverContent,
  PopoverHeader,
  PopoverTitle,
  PopoverTrigger,
} from '@/components/ui/popover'
import {
  type AnnouncementRecord,
  formatAnnouncementRelativeTime,
  getAnnouncementKey,
  getAnnouncementTypeMeta,
  mergeAnnouncementsWithLegacyNotice,
  partitionAnnouncementsForDisplay,
  sanitizeAnnouncementLink,
} from '@/lib/announcement'
import { formatDateTimeObject } from '@/lib/time'
import { cn } from '@/lib/utils'

export interface NotificationPopoverProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  unreadCount: number
  onMarkAllRead?: () => void
  isAnnouncementUnread?: (item: AnnouncementRecord) => boolean
  announcements: AnnouncementRecord[]
  notice?: string
  loading: boolean
  className?: string
}

function EmptyState(props: {
  icon: React.ReactNode
  title: string
  description?: string
}) {
  return (
    <Empty className='min-h-44 border-0 p-4'>
      <EmptyHeader>
        <EmptyMedia variant='icon'>{props.icon}</EmptyMedia>
        <EmptyTitle>{props.title}</EmptyTitle>
        {props.description ? (
          <EmptyDescription>{props.description}</EmptyDescription>
        ) : null}
      </EmptyHeader>
    </Empty>
  )
}

function AnnouncementFeedCard(props: {
  item: AnnouncementRecord
  index: number
  unread: boolean
  t: TFunction
}) {
  const item = props.item
  const announcementKey =
    getAnnouncementKey(item) || `announcement-${props.index}`
  const typeMeta = getAnnouncementTypeMeta(item.type)
  const safeLink = sanitizeAnnouncementLink(item.link)
  const explicitTitle = (item.title ?? '').trim()
  const publishDate = item.publishDate ? new Date(item.publishDate) : null
  const validDate =
    publishDate && !Number.isNaN(publishDate.getTime()) ? publishDate : null
  const relativeTime = validDate
    ? formatAnnouncementRelativeTime(validDate, props.t)
    : ''
  const absoluteTime = validDate ? formatDateTimeObject(validDate) : ''

  return (
    <article
      key={announcementKey}
      className={cn(
        'relative overflow-hidden rounded-xl border p-3 transition-colors',
        item.pinned
          ? 'border-amber-500/30 bg-gradient-to-br from-amber-500/[0.07] via-amber-500/[0.02] to-transparent'
          : 'border-border/65 bg-card/70',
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

      <div className='space-y-1.5 ps-1.5'>
        <div className='flex flex-wrap items-center justify-between gap-2'>
          <div className='flex flex-wrap items-center gap-1.5'>
            <StatusBadge
              label={props.t(typeMeta.labelKey)}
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
                {props.t('Pinned')}
              </Badge>
            ) : null}
            {props.unread ? (
              <Badge
                variant='secondary'
                className='bg-primary/12 text-primary h-5 px-1.5 text-[11px] font-medium'
              >
                {props.t('New')}
              </Badge>
            ) : null}
          </div>

          {absoluteTime ? (
            <time
              className='text-muted-foreground font-mono text-[11px] tabular-nums'
              title={absoluteTime}
            >
              {relativeTime || absoluteTime}
            </time>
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
          <div className='bg-muted/45 text-muted-foreground flex items-start gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs'>
            <Info className='mt-0.5 size-3.5 shrink-0' aria-hidden='true' />
            <div className='min-w-0 flex-1'>
              <RichContent breaks content={item.extra} />
            </div>
          </div>
        ) : null}

        {safeLink || (absoluteTime && relativeTime) ? (
          <div className='flex flex-wrap items-center justify-between gap-2 pt-0.5'>
            {absoluteTime && relativeTime ? (
              <span className='text-muted-foreground/75 font-mono text-[11px] tabular-nums'>
                {absoluteTime}
              </span>
            ) : (
              <span />
            )}
            {safeLink ? (
              <a
                href={safeLink.href}
                target={safeLink.isExternal ? '_blank' : undefined}
                rel={safeLink.isExternal ? 'noopener noreferrer' : undefined}
                className='text-primary inline-flex items-center gap-1 text-xs font-medium hover:underline'
              >
                <span>{props.t('View Link')}</span>
                {safeLink.isExternal ? (
                  <ExternalLink className='size-3' aria-hidden='true' />
                ) : (
                  <ArrowUpRight className='size-3' aria-hidden='true' />
                )}
              </a>
            ) : null}
          </div>
        ) : null}
      </div>
    </article>
  )
}

/**
 * Unified notification popover presenting Pinned Announcements on top and
 * Past Announcements below in a single scrollable view.
 */
export function NotificationPopover(props: NotificationPopoverProps) {
  const { t } = useTranslation()

  const partitioned = useMemo(() => {
    const merged = mergeAnnouncementsWithLegacyNotice(
      props.announcements,
      props.notice
    )
    return partitionAnnouncementsForDisplay(merged)
  }, [props.announcements, props.notice])

  let bodyContent: React.ReactNode
  if (props.loading) {
    bodyContent = (
      <EmptyState
        icon={<Megaphone />}
        title={t('Loading...')}
        description={t('Latest platform updates and notices')}
      />
    )
  } else if (partitioned.all.length === 0) {
    bodyContent = (
      <EmptyState
        icon={<Megaphone />}
        title={t('No announcements at this time')}
      />
    )
  } else {
    bodyContent = (
      <div className='max-h-[min(56vh,28rem)] space-y-3.5 overflow-y-auto overscroll-contain pr-1'>
        {partitioned.pinned.length > 0 ? (
          <section className='space-y-2'>
            <div className='flex items-center justify-between gap-2 px-0.5'>
              <div className='flex items-center gap-1.5 text-xs font-semibold text-amber-700 dark:text-amber-300'>
                <Pin className='size-3.5' aria-hidden='true' />
                <span>{t('Pinned Announcements')}</span>
              </div>
              <Badge
                variant='outline'
                className='h-4.5 border-amber-500/35 bg-amber-500/10 px-1.5 font-mono text-[10px] text-amber-700 tabular-nums dark:text-amber-300'
              >
                {partitioned.pinned.length}
              </Badge>
            </div>
            <div className='flex flex-col gap-2'>
              {partitioned.pinned.map((item, idx) => (
                <AnnouncementFeedCard
                  key={getAnnouncementKey(item) || `pinned-${idx}`}
                  item={item}
                  index={idx}
                  unread={props.isAnnouncementUnread?.(item) ?? false}
                  t={t}
                />
              ))}
            </div>
          </section>
        ) : null}

        {partitioned.past.length > 0 ? (
          <section className='space-y-2'>
            <div className='flex items-center justify-between gap-2 px-0.5'>
              <div className='text-muted-foreground flex items-center gap-1.5 text-xs font-semibold'>
                <History className='size-3.5' aria-hidden='true' />
                <span>{t('Past Announcements')}</span>
              </div>
              <Badge
                variant='secondary'
                className='h-4.5 px-1.5 font-mono text-[10px] tabular-nums'
              >
                {partitioned.past.length}
              </Badge>
            </div>
            <div className='flex flex-col gap-2'>
              {partitioned.past.map((item, idx) => (
                <AnnouncementFeedCard
                  key={getAnnouncementKey(item) || `past-${idx}`}
                  item={item}
                  index={idx}
                  unread={props.isAnnouncementUnread?.(item) ?? false}
                  t={t}
                />
              ))}
            </div>
          </section>
        ) : null}
      </div>
    )
  }

  return (
    <Popover open={props.open} onOpenChange={props.onOpenChange}>
      <PopoverTrigger
        render={
          <Button
            variant='ghost'
            size='icon'
            className={cn('relative size-9', props.className)}
            aria-label={t('Notifications')}
          />
        }
      >
        <Bell className='size-[1.2rem]' aria-hidden='true' />
        {props.unreadCount > 0 ? (
          <Badge
            variant='destructive'
            className='absolute -top-1 -right-1 flex h-5 min-w-5 items-center justify-center px-1 text-[10px] font-semibold tabular-nums'
          >
            {props.unreadCount > 99 ? '99+' : props.unreadCount}
          </Badge>
        ) : null}
      </PopoverTrigger>

      <PopoverContent
        align='end'
        sideOffset={8}
        className='w-[min(30rem,calc(100vw-1rem))] gap-3 p-3.5'
      >
        <div className='flex items-start justify-between gap-2 px-0.5'>
          <PopoverHeader className='gap-1 p-0'>
            <PopoverTitle className='flex items-center gap-2'>
              <span>{t('System Announcements')}</span>
              {props.unreadCount > 0 ? (
                <Badge
                  variant='secondary'
                  className='bg-primary/10 text-primary h-4.5 px-1.5 text-[10px] font-semibold tabular-nums'
                >
                  {props.unreadCount > 99 ? '99+' : props.unreadCount}
                </Badge>
              ) : null}
            </PopoverTitle>
            <p className='text-muted-foreground text-xs'>
              {t('Latest platform updates and notices')}
            </p>
          </PopoverHeader>
          {props.unreadCount > 0 && props.onMarkAllRead ? (
            <Button
              type='button'
              variant='ghost'
              size='sm'
              className='text-muted-foreground hover:text-foreground h-7 shrink-0 gap-1 px-2 text-xs'
              onClick={props.onMarkAllRead}
            >
              <CheckCheck className='size-3.5' aria-hidden='true' />
              {t('Mark all as read')}
            </Button>
          ) : null}
        </div>

        {bodyContent}

        <div className='flex justify-end'>
          <Button size='sm' onClick={() => props.onOpenChange(false)}>
            {t('Close')}
          </Button>
        </div>
      </PopoverContent>
    </Popover>
  )
}
