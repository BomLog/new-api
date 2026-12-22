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
import { ChevronLeft, ChevronRight } from 'lucide-react'
import { useTranslation } from 'react-i18next'

import { Dialog } from '@/components/dialog'
import { RichContent } from '@/components/rich-content'
import { StatusBadge } from '@/components/status-badge'
import { Button } from '@/components/ui/button'
import { ScrollArea } from '@/components/ui/scroll-area'
import {
  formatAnnouncementRelativeTime,
  getAnnouncementTypeMeta,
} from '@/lib/announcement'
import { formatDateTimeObject } from '@/lib/time'
import { cn } from '@/lib/utils'

interface AnnouncementDetailModalProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  announcement: {
    title?: string
    type?: string
    content?: string
    tag?: string
    publishDate?: string
    extra?: string
  } | null
  currentIndex?: number
  totalCount?: number
  onPrevious?: () => void
  onNext?: () => void
}

export function AnnouncementDetailModal(props: AnnouncementDetailModalProps) {
  const { t } = useTranslation()
  const announcement = props.announcement
  const typeMeta = getAnnouncementTypeMeta(announcement?.type)
  const publishDate = announcement?.publishDate
    ? new Date(announcement.publishDate)
    : null
  const relativeTime = publishDate
    ? formatAnnouncementRelativeTime(publishDate, t)
    : ''
  const absoluteTime = publishDate ? formatDateTimeObject(publishDate) : ''
  const timeSummary = relativeTime
    ? `${relativeTime} · ${absoluteTime}`
    : absoluteTime
  const description = absoluteTime
    ? `${t('Published:')} ${timeSummary}`
    : undefined

  const showPager =
    props.currentIndex !== undefined &&
    props.totalCount !== undefined &&
    props.totalCount > 1

  return (
    <Dialog
      open={props.open}
      onOpenChange={props.onOpenChange}
      title={
        <span className='flex flex-wrap items-center gap-2'>
          <span>{announcement?.title || t('Announcement Details')}</span>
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
        </span>
      }
      description={description}
      contentClassName='sm:max-w-lg'
      contentHeight='auto'
      bodyClassName='space-y-4'
      footer={
        <div
          className={cn(
            'flex w-full items-center gap-2',
            showPager ? 'justify-between' : 'justify-end'
          )}
        >
          {showPager && (
            <div className='flex items-center gap-1'>
              <Button
                type='button'
                variant='outline'
                size='icon'
                className='size-7'
                disabled={!props.onPrevious}
                onClick={props.onPrevious}
                aria-label={t('Previous announcement')}
                title={t('Previous announcement')}
              >
                <ChevronLeft className='size-4' aria-hidden='true' />
              </Button>
              <span className='text-muted-foreground min-w-10 text-center text-xs tabular-nums'>
                {(props.currentIndex ?? 0) + 1} / {props.totalCount}
              </span>
              <Button
                type='button'
                variant='outline'
                size='icon'
                className='size-7'
                disabled={!props.onNext}
                onClick={props.onNext}
                aria-label={t('Next announcement')}
                title={t('Next announcement')}
              >
                <ChevronRight className='size-4' aria-hidden='true' />
              </Button>
            </div>
          )}
          <Button
            type='button'
            size='sm'
            onClick={() => props.onOpenChange(false)}
          >
            {t('Close')}
          </Button>
        </div>
      }
    >
      <ScrollArea className='max-h-[min(58vh,520px)] pr-4'>
        <div className='space-y-4'>
          {announcement?.content && (
            <div className='text-sm'>
              <RichContent breaks content={announcement.content} />
            </div>
          )}
          {announcement?.extra && (
            <div className='bg-muted/40 space-y-1.5 rounded-lg border px-3.5 py-2.5'>
              <h4 className='text-muted-foreground text-xs font-semibold'>
                {t('Additional Information')}
              </h4>
              <RichContent
                breaks
                content={announcement.extra}
                className='text-muted-foreground text-sm'
              />
            </div>
          )}
        </div>
      </ScrollArea>
    </Dialog>
  )
}
