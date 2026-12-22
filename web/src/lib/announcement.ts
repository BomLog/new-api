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

import type { StatusVariant } from '@/components/status-badge'
import { ANNOUNCEMENT_TYPE_COLORS, type AnnouncementType } from '@/lib/colors'
import { formatDateTimeObject } from '@/lib/time'

export interface AnnouncementRecord {
  id?: number | string
  type?: string
  title?: string
  content?: string
  extra?: string
  publishDate?: string | Date
  link?: string
}

export interface AnnouncementTypeMeta {
  type: AnnouncementType
  labelKey: string
  badgeVariant: StatusVariant
  badgeClassName: string
  dotClassName: string
}

const ANNOUNCEMENT_TYPE_META: Record<AnnouncementType, AnnouncementTypeMeta> = {
  default: {
    type: 'default',
    labelKey: 'Default',
    badgeVariant: 'neutral',
    badgeClassName: 'border-border/70 bg-muted/50',
    dotClassName: ANNOUNCEMENT_TYPE_COLORS.default,
  },
  ongoing: {
    type: 'ongoing',
    labelKey: 'Ongoing',
    badgeVariant: 'info',
    badgeClassName: 'border-info/30 bg-info/10',
    dotClassName: ANNOUNCEMENT_TYPE_COLORS.ongoing,
  },
  success: {
    type: 'success',
    labelKey: 'Success',
    badgeVariant: 'success',
    badgeClassName: 'border-success/30 bg-success/10',
    dotClassName: ANNOUNCEMENT_TYPE_COLORS.success,
  },
  warning: {
    type: 'warning',
    labelKey: 'Warning',
    badgeVariant: 'warning',
    badgeClassName: 'border-warning/30 bg-warning/10',
    dotClassName: ANNOUNCEMENT_TYPE_COLORS.warning,
  },
  error: {
    type: 'error',
    labelKey: 'Error',
    badgeVariant: 'danger',
    badgeClassName: 'border-destructive/30 bg-destructive/10',
    dotClassName: ANNOUNCEMENT_TYPE_COLORS.error,
  },
}

function hashString(input: string): string {
  let hash = 0
  if (!input) return '0'

  for (let i = 0; i < input.length; i += 1) {
    const chr = input.charCodeAt(i)
    hash = (hash << 5) - hash + chr
    hash |= 0
  }

  return hash.toString(36)
}

export function getAnnouncementTypeMeta(type?: string): AnnouncementTypeMeta {
  const normalized = (type || 'default')
    .trim()
    .toLowerCase() as AnnouncementType
  return ANNOUNCEMENT_TYPE_META[normalized] ?? ANNOUNCEMENT_TYPE_META.default
}

/**
 * Generates a stable key for read-state tracking and list rendering.
 * Prefers backend id, falling back to a content fingerprint.
 */
export function getAnnouncementKey(
  item: AnnouncementRecord | Record<string, unknown> | null | undefined
): string {
  if (!item) return ''

  const record = item as AnnouncementRecord
  if (record.id !== undefined && record.id !== null) {
    return `id:${record.id}`
  }

  const fingerprint = JSON.stringify({
    publishDate:
      record.publishDate instanceof Date
        ? record.publishDate.toISOString()
        : (record.publishDate ?? ''),
    content: (record.content ?? '').trim(),
    extra: (record.extra ?? '').trim(),
    type: record.type ?? '',
    title: (record.title ?? '').trim(),
    link: (record.link ?? '').trim(),
  })
  return `hash:${hashString(fingerprint)}`
}

export function formatAnnouncementRelativeTime(
  publishDate: string | Date | undefined,
  t: TFunction
): string {
  if (!publishDate) return ''

  const now = new Date()
  const pubDate = new Date(publishDate)

  if (Number.isNaN(pubDate.getTime())) {
    return typeof publishDate === 'string' ? publishDate : ''
  }

  const diffMs = now.getTime() - pubDate.getTime()
  const diffSeconds = Math.floor(diffMs / 1000)
  const diffMinutes = Math.floor(diffSeconds / 60)
  const diffHours = Math.floor(diffMinutes / 60)
  const diffDays = Math.floor(diffHours / 24)
  const diffWeeks = Math.floor(diffDays / 7)
  const diffMonths = Math.floor(diffDays / 30)
  const diffYears = Math.floor(diffDays / 365)

  if (diffMs < 0) return formatDateTimeObject(pubDate)

  if (diffSeconds < 60) return t('Just now')
  if (diffMinutes < 60) {
    return diffMinutes === 1
      ? t('1 minute ago')
      : t('{{count}} minutes ago', { count: diffMinutes })
  }
  if (diffHours < 24) {
    return diffHours === 1
      ? t('1 hour ago')
      : t('{{count}} hours ago', { count: diffHours })
  }
  if (diffDays < 7) {
    return diffDays === 1
      ? t('1 day ago')
      : t('{{count}} days ago', { count: diffDays })
  }
  if (diffWeeks < 4) {
    return diffWeeks === 1
      ? t('1 week ago')
      : t('{{count}} weeks ago', { count: diffWeeks })
  }
  if (diffMonths < 12) {
    return diffMonths === 1
      ? t('1 month ago')
      : t('{{count}} months ago', { count: diffMonths })
  }
  if (diffYears < 2) return t('1 year ago')

  return formatDateTimeObject(pubDate)
}

function stripRichSyntax(text: string): string {
  return text
    .replaceAll(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replaceAll(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replaceAll(/<[^>]*>/g, ' ')
    .replaceAll(/`([^`]*)`/g, '$1')
    .replaceAll(/^\s{0,3}(?:#{1,6}\s+|>\s+|[-*+]\s+|\d+\.\s+)/gm, '')
    .replaceAll(/[*_~]/g, '')
}

export function extractAnnouncementPreview(
  content?: string,
  maxLength = 120
): { headline: string; summary: string } {
  if (!content) return { headline: '', summary: '' }

  const lines = stripRichSyntax(content)
    .split(/\r?\n/)
    .map((line) => line.replaceAll(/\s+/g, ' ').trim())
    .filter(Boolean)

  if (lines.length === 0) {
    return { headline: '', summary: '' }
  }

  const [firstLine, ...restLines] = lines
  const headline =
    firstLine.length > maxLength
      ? `${firstLine.slice(0, maxLength).trimEnd()}...`
      : firstLine

  const joinedRest = restLines.join(' ').trim()
  const summary =
    joinedRest.length > maxLength
      ? `${joinedRest.slice(0, maxLength).trimEnd()}...`
      : joinedRest

  return { headline, summary }
}
