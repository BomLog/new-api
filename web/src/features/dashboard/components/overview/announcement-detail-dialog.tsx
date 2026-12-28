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
  ChevronLeft,
  ChevronRight,
  Clock,
  ExternalLink,
  Info,
  Megaphone,
  Pin,
} from 'lucide-react'
import { useEffect } from 'react'
import { useTranslation } from 'react-i18next'

import { Dialog } from '@/components/dialog'
import { RichContent } from '@/components/rich-content'
import { StatusBadge } from '@/components/status-badge'
import { Badge } from '@/components/ui/badge'
import { Button, buttonVariants } from '@/components/ui/button'
import {
  type AnnouncementRecord,
  extractAnnouncementPreview,
  formatAnnouncementRelativeTime,
  getAnnouncementTypeMeta,
  sanitizeAnnouncementLink,
} from '@/lib/announcement'
import { formatDateTimeObject } from '@/lib/time'
import { cn } from '@/lib/utils'

export interface AnnouncementDetailModalProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  announcement: AnnouncementRecord | null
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
  const validDate =
    publishDate && !Number.isNaN(publishDate.getTime()) ? publishDate : null
  const relativeTime = validDate
    ? formatAnnouncementRelativeTime(validDate, t)
    : ''
  const absoluteTime = validDate ? formatDateTimeObject(validDate) : ''
  const safeLink = sanitizeAnnouncementLink(announcement?.link)

  const explicitTitle = (announcement?.title ?? '').trim()
  const preview = extractAnnouncementPreview(
    announcement?.content,
    80,
    explicitTitle
  )
  const resolvedTitle =
    explicitTitle || preview.headline || t('Announcement Details')

  const showPager =
    props.currentIndex !== undefined &&
    props.totalCount !== undefined &&
    props.totalCount > 1

  const onPrevious = props.onPrevious
  const onNext = props.onNext

  useEffect(() => {
    if (!props.open || !showPager) {
      return
    }
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'ArrowLeft' && onPrevious) {
        event.preventDefault()
        onPrevious()
      } else if (event.key === 'ArrowRight' && onNext) {
        event.preventDefault()
        onNext()
      }
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [props.open, showPager, onPrevious, onNext])

  return (
    <Dialog
      open={props.open}
      onOpenChange={props.onOpenChange}
      title={
        <span className='flex items-center gap-2'>
          <Megaphone
            className='text-primary size-4 shrink-0'
            aria-hidden='true'
          />
          <span>{t('Announcement Details')}</span>
        </span>
      }
      contentClassName='sm:max-w-xl'
      contentHeight='auto'
      bodyClassName='space-y-4'
      footer={
        <div
          className={cn(
            'flex w-full flex-wrap items-center gap-2',
            showPager ? 'justify-between' : 'justify-end'
          )}
        >
          {showPager ? (
            <div className='flex items-center gap-1.5'>
              <Button
                type='button'
                variant='outline'
                size='icon'
                className='size-7 rounded-lg'
                disabled={!props.onPrevious}
                onClick={props.onPrevious}
                aria-label={t('Previous announcement')}
                title={t('Previous announcement')}
              >
                <ChevronLeft className='size-4' aria-hidden='true' />
              </Button>
              <span className='text-muted-foreground min-w-12 text-center font-mono text-xs tabular-nums'>
                {(props.currentIndex ?? 0) + 1} / {props.totalCount}
              </span>
              <Button
                type='button'
                variant='outline'
                size='icon'
                className='size-7 rounded-lg'
                disabled={!props.onNext}
                onClick={props.onNext}
                aria-label={t('Next announcement')}
                title={t('Next announcement')}
              >
                <ChevronRight className='size-4' aria-hidden='true' />
              </Button>
            </div>
          ) : null}

          <div className='flex items-center gap-2'>
            {safeLink ? (
              <a
                href={safeLink.href}
                target={safeLink.isExternal ? '_blank' : undefined}
                rel={safeLink.isExternal ? 'noopener noreferrer' : undefined}
                className={cn(
                  buttonVariants({ variant: 'outline', size: 'sm' }),
                  'gap-1.5'
                )}
              >
                <span>{t('View Link')}</span>
                {safeLink.isExternal ? (
                  <ExternalLink className='size-3.5' aria-hidden='true' />
                ) : (
                  <ArrowUpRight className='size-3.5' aria-hidden='true' />
                )}
              </a>
            ) : null}
            <Button
              type='button'
              size='sm'
              onClick={() => props.onOpenChange(false)}
            >
              {t('Close')}
            </Button>
          </div>
        </div>
      }
    >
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
              {announcement?.pinned ? (
                <Badge
                  variant='outline'
                  className='h-5 gap-1 rounded-md border-amber-500/35 bg-amber-500/10 px-1.5 text-[11px] font-medium text-amber-700 dark:text-amber-300'
                >
                  <Pin className='size-3' aria-hidden='true' />
                  {t('Pinned')}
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
            <h3 className='text-foreground text-base leading-snug font-semibold'>
              {resolvedTitle}
            </h3>
          ) : null}
        </div>
      </div>

      <div className='max-h-[min(54vh,460px)] overflow-y-auto overscroll-contain pr-1'>
        <div className='space-y-3.5'>
          {announcement?.content ? (
            <div className='bg-card/50 rounded-xl border px-4 py-3.5 text-sm leading-relaxed'>
              <RichContent breaks content={announcement.content} />
            </div>
          ) : null}

          {announcement?.extra ? (
            <div className='bg-muted/45 flex items-start gap-2.5 rounded-xl border px-3.5 py-2.5'>
              <Info
                className='text-muted-foreground mt-0.5 size-4 shrink-0'
                aria-hidden='true'
              />
              <div className='min-w-0 flex-1 space-y-1'>
                <h4 className='text-muted-foreground text-xs font-semibold'>
                  {t('Additional Information')}
                </h4>
                <RichContent
                  breaks
                  content={announcement.extra}
                  className='text-muted-foreground text-xs leading-relaxed'
                />
              </div>
            </div>
          ) : null}
        </div>
      </div>
    </Dialog>
  )
}
