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
import { Bell, Megaphone } from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import { Dialog } from '@/components/dialog'
import { RichContent } from '@/components/rich-content'
import { StatusBadge } from '@/components/status-badge'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { IconBadge } from '@/components/ui/icon-badge'
import { ScrollArea } from '@/components/ui/scroll-area'
import { Separator } from '@/components/ui/separator'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { useNotifications } from '@/hooks/use-notifications'
import {
  type AnnouncementRecord,
  formatAnnouncementRelativeTime,
  getAnnouncementKey,
  getAnnouncementTypeMeta,
} from '@/lib/announcement'
import { formatDateTimeObject } from '@/lib/time'
import { cn } from '@/lib/utils'

function PopupAnnouncementsList(props: {
  announcements: AnnouncementRecord[]
  isUnread: (item: AnnouncementRecord) => boolean
}) {
  const { t } = useTranslation()

  return (
    <ScrollArea className='max-h-[min(56vh,28rem)] pr-3'>
      <div className='flex flex-col'>
        {props.announcements.map((item, idx) => {
          const itemKey =
            getAnnouncementKey(item) || `popup-announcement-${idx}`
          const typeMeta = getAnnouncementTypeMeta(item.type)
          const unread = props.isUnread(item)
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
            <div key={itemKey}>
              <div
                className={cn(
                  'rounded-lg px-2.5 py-3 transition-colors',
                  unread && 'bg-primary/[0.04]'
                )}
              >
                <div className='mb-2 flex flex-wrap items-center justify-between gap-2'>
                  <div className='flex items-center gap-2'>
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
                    {unread && (
                      <Badge
                        variant='secondary'
                        className='bg-primary/12 text-primary h-5 px-1.5 text-[11px] font-medium'
                      >
                        {t('New')}
                      </Badge>
                    )}
                  </div>
                  {absoluteTime && (
                    <time
                      className='text-muted-foreground text-xs'
                      title={absoluteTime}
                    >
                      {relativeTime ? `${relativeTime} · ` : null}
                      {absoluteTime}
                    </time>
                  )}
                </div>

                <div className='text-sm'>
                  <RichContent breaks content={item.content || ''} />
                </div>

                {item.extra ? (
                  <div className='bg-muted/40 text-muted-foreground mt-2.5 rounded-lg border px-3 py-2 text-xs'>
                    <RichContent breaks content={item.extra} />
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
 * Automatically surfaces unread system notices or announcements once after
 * sign-in, with options to dismiss for today or mark as read.
 */
export function SystemNoticeDialog() {
  const { t } = useTranslation()
  const notifications = useNotifications()
  const [sessionDismissed, setSessionDismissed] = useState(false)
  const [selectedTab, setSelectedTab] = useState<
    'notice' | 'announcements' | null
  >(null)

  const hasNotice = Boolean(notifications.notice)
  const hasAnnouncements = notifications.announcements.length > 0
  const hasUnread =
    notifications.unreadNoticeCount > 0 ||
    notifications.unreadAnnouncementsCount > 0

  const open =
    !notifications.loading &&
    !notifications.isNoticeClosedToday &&
    !sessionDismissed &&
    hasUnread &&
    (hasNotice || hasAnnouncements)

  if (!open) {
    return null
  }

  const defaultTab: 'notice' | 'announcements' =
    notifications.unreadNoticeCount > 0 && hasNotice
      ? 'notice'
      : 'announcements'
  const activeTab = selectedTab ?? defaultTab
  const showTabs = hasNotice && hasAnnouncements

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

  let bodyContent: React.ReactNode
  if (showTabs) {
    bodyContent = (
      <Tabs
        value={activeTab}
        onValueChange={(value) =>
          setSelectedTab(value as 'notice' | 'announcements')
        }
      >
        <TabsList className='grid w-full grid-cols-2'>
          <TabsTrigger value='notice' className='gap-1.5'>
            <Bell className='size-3.5' aria-hidden='true' />
            <span>{t('Notice')}</span>
            {notifications.unreadNoticeCount > 0 && (
              <Badge
                variant='destructive'
                className='h-4 min-w-4 px-1 text-[10px] tabular-nums'
              >
                {notifications.unreadNoticeCount}
              </Badge>
            )}
          </TabsTrigger>
          <TabsTrigger value='announcements' className='gap-1.5'>
            <Megaphone className='size-3.5' aria-hidden='true' />
            <span>{t('Timeline')}</span>
            {notifications.unreadAnnouncementsCount > 0 && (
              <Badge
                variant='destructive'
                className='h-4 min-w-4 px-1 text-[10px] tabular-nums'
              >
                {notifications.unreadAnnouncementsCount > 99
                  ? '99+'
                  : notifications.unreadAnnouncementsCount}
              </Badge>
            )}
          </TabsTrigger>
        </TabsList>

        <TabsContent value='notice' className='mt-3'>
          <ScrollArea className='max-h-[min(56vh,28rem)] pr-3'>
            <RichContent breaks content={notifications.notice} />
          </ScrollArea>
        </TabsContent>

        <TabsContent value='announcements' className='mt-3'>
          <PopupAnnouncementsList
            announcements={notifications.announcements}
            isUnread={notifications.isAnnouncementUnread}
          />
        </TabsContent>
      </Tabs>
    )
  } else if (hasNotice) {
    bodyContent = (
      <ScrollArea className='max-h-[min(56vh,28rem)] pr-3'>
        <RichContent breaks content={notifications.notice} />
      </ScrollArea>
    )
  } else {
    bodyContent = (
      <PopupAnnouncementsList
        announcements={notifications.announcements}
        isUnread={notifications.isAnnouncementUnread}
      />
    )
  }

  return (
    <Dialog
      open={open}
      onOpenChange={handleOpenChange}
      title={
        <span className='flex items-center gap-2'>
          <IconBadge tone='warning' size='sm'>
            <Megaphone />
          </IconBadge>
          {t('System Announcements')}
        </span>
      }
      description={t('Latest platform updates and notices')}
      contentClassName='sm:max-w-xl'
      contentHeight='auto'
      bodyClassName='space-y-3'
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
      {bodyContent}
    </Dialog>
  )
}
