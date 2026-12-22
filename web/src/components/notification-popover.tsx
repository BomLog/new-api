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
import { Bell, CheckCheck, Megaphone } from 'lucide-react'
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
import { ScrollArea } from '@/components/ui/scroll-area'
import { Separator } from '@/components/ui/separator'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import {
  type AnnouncementRecord,
  formatAnnouncementRelativeTime,
  getAnnouncementKey,
  getAnnouncementTypeMeta,
} from '@/lib/announcement'
import { formatDateTimeObject } from '@/lib/time'
import { cn } from '@/lib/utils'

interface NotificationPopoverProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  unreadCount: number
  unreadNoticeCount?: number
  unreadAnnouncementsCount?: number
  activeTab: 'notice' | 'announcements'
  onTabChange: (tab: 'notice' | 'announcements') => void
  onMarkAllRead?: () => void
  isAnnouncementUnread?: (item: AnnouncementRecord) => boolean
  notice: string
  announcements: AnnouncementRecord[]
  loading: boolean
  className?: string
}

function EmptyState(props: {
  icon: React.ReactNode
  title: string
  description?: string
}) {
  return (
    <Empty className='min-h-48 border-0 p-4'>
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

function NoticeContent(props: {
  notice: string
  loading: boolean
  t: TFunction
}) {
  if (props.loading) {
    return (
      <EmptyState
        icon={<Bell />}
        title={props.t('Loading...')}
        description={props.t('Latest platform updates and notices')}
      />
    )
  }

  if (!props.notice) {
    return (
      <EmptyState
        icon={<Bell />}
        title={props.t('No announcements at this time')}
      />
    )
  }

  return (
    <ScrollArea className='h-[min(52vh,28rem)] pr-3'>
      <div className='px-1 py-1'>
        <RichContent breaks content={props.notice} />
      </div>
    </ScrollArea>
  )
}

function AnnouncementsContent(props: {
  announcements: AnnouncementRecord[]
  loading: boolean
  isAnnouncementUnread?: (item: AnnouncementRecord) => boolean
  t: TFunction
}) {
  if (props.loading) {
    return (
      <EmptyState
        icon={<Megaphone />}
        title={props.t('Loading...')}
        description={props.t('Latest platform updates and notices')}
      />
    )
  }

  if (props.announcements.length === 0) {
    return (
      <EmptyState
        icon={<Megaphone />}
        title={props.t('No system announcements')}
      />
    )
  }

  return (
    <ScrollArea className='h-[min(52vh,28rem)] pr-3'>
      <div className='flex flex-col'>
        {props.announcements.map((item, idx) => {
          const announcementKey =
            getAnnouncementKey(item) || `announcement-${idx}`
          const typeMeta = getAnnouncementTypeMeta(item.type)
          const unread = props.isAnnouncementUnread?.(item) ?? false
          const publishDate = item.publishDate
            ? new Date(item.publishDate)
            : null
          const relativeTime = publishDate
            ? formatAnnouncementRelativeTime(publishDate, props.t)
            : ''
          const absoluteTime = publishDate
            ? formatDateTimeObject(publishDate)
            : ''

          return (
            <div key={announcementKey}>
              <div
                className={cn(
                  'rounded-lg px-2 py-3 transition-colors',
                  unread && 'bg-primary/[0.04]'
                )}
              >
                <div className='mb-1.5 flex flex-wrap items-center justify-between gap-2'>
                  <div className='flex items-center gap-1.5'>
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
                    {unread && (
                      <Badge
                        variant='secondary'
                        className='bg-primary/12 text-primary h-5 px-1.5 text-[11px] font-medium'
                      >
                        {props.t('New')}
                      </Badge>
                    )}
                  </div>
                  {absoluteTime ? (
                    <time
                      className='text-muted-foreground text-xs'
                      title={absoluteTime}
                    >
                      {relativeTime || absoluteTime}
                    </time>
                  ) : null}
                </div>

                <div className='text-sm'>
                  <RichContent breaks content={item.content || ''} />
                </div>

                {item.extra ? (
                  <div className='bg-muted/40 text-muted-foreground mt-2 rounded-lg border px-2.5 py-1.5 text-xs'>
                    <RichContent breaks content={item.extra} />
                  </div>
                ) : null}

                {absoluteTime && relativeTime ? (
                  <div className='text-muted-foreground/75 mt-1.5 text-[11px] tabular-nums'>
                    {absoluteTime}
                  </div>
                ) : null}
              </div>
              {idx < props.announcements.length - 1 ? <Separator /> : null}
            </div>
          )
        })}
      </div>
    </ScrollArea>
  )
}

/**
 * Notification popover with Notice and Announcements tabs
 */
export function NotificationPopover(props: NotificationPopoverProps) {
  const { t } = useTranslation()
  const unreadNoticeCount = props.unreadNoticeCount ?? 0
  const unreadAnnouncementsCount = props.unreadAnnouncementsCount ?? 0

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
        className='w-[min(28rem,calc(100vw-1rem))] gap-3 p-3'
      >
        <div className='flex items-start justify-between gap-2 px-1'>
          <PopoverHeader className='gap-1 p-0'>
            <PopoverTitle>{t('System Announcements')}</PopoverTitle>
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

        <Tabs
          value={props.activeTab}
          onValueChange={props.onTabChange as (value: string) => void}
        >
          <TabsList className='grid w-full grid-cols-2'>
            <TabsTrigger value='notice' className='gap-1.5'>
              <Bell className='size-3.5' aria-hidden='true' />
              <span>{t('Notice')}</span>
              {unreadNoticeCount > 0 ? (
                <Badge
                  variant='destructive'
                  className='h-4 min-w-4 px-1 text-[10px] tabular-nums'
                >
                  {unreadNoticeCount}
                </Badge>
              ) : null}
            </TabsTrigger>
            <TabsTrigger value='announcements' className='gap-1.5'>
              <Megaphone className='size-3.5' aria-hidden='true' />
              <span>{t('Timeline')}</span>
              {unreadAnnouncementsCount > 0 ? (
                <Badge
                  variant='destructive'
                  className='h-4 min-w-4 px-1 text-[10px] tabular-nums'
                >
                  {unreadAnnouncementsCount > 99
                    ? '99+'
                    : unreadAnnouncementsCount}
                </Badge>
              ) : null}
            </TabsTrigger>
          </TabsList>

          <TabsContent value='notice' className='mt-2'>
            <NoticeContent
              notice={props.notice}
              loading={props.loading}
              t={t}
            />
          </TabsContent>

          <TabsContent value='announcements' className='mt-2'>
            <AnnouncementsContent
              announcements={props.announcements}
              loading={props.loading}
              isAnnouncementUnread={props.isAnnouncementUnread}
              t={t}
            />
          </TabsContent>
        </Tabs>

        <div className='flex justify-end'>
          <Button size='sm' onClick={() => props.onOpenChange(false)}>
            {t('Close')}
          </Button>
        </div>
      </PopoverContent>
    </Popover>
  )
}
