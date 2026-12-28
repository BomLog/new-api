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
  pinned?: boolean
}

export interface AnnouncementTypeMeta {
  type: AnnouncementType
  labelKey: string
  badgeVariant: StatusVariant
  badgeClassName: string
  dotClassName: string
  accentBarClassName: string
  bannerClassName: string
}

const ANNOUNCEMENT_TYPE_META: Record<AnnouncementType, AnnouncementTypeMeta> = {
  default: {
    type: 'default',
    labelKey: 'Default',
    badgeVariant: 'neutral',
    badgeClassName: 'border-border/70 bg-muted/50',
    dotClassName: ANNOUNCEMENT_TYPE_COLORS.default,
    accentBarClassName: 'bg-slate-400 dark:bg-slate-500',
    bannerClassName: 'border-border/70 bg-muted/35',
  },
  ongoing: {
    type: 'ongoing',
    labelKey: 'Ongoing',
    badgeVariant: 'info',
    badgeClassName: 'border-info/30 bg-info/10',
    dotClassName: ANNOUNCEMENT_TYPE_COLORS.ongoing,
    accentBarClassName: 'bg-sky-500',
    bannerClassName:
      'border-sky-500/25 bg-gradient-to-br from-sky-500/[0.09] via-sky-500/[0.03] to-transparent',
  },
  success: {
    type: 'success',
    labelKey: 'Success',
    badgeVariant: 'success',
    badgeClassName: 'border-success/30 bg-success/10',
    dotClassName: ANNOUNCEMENT_TYPE_COLORS.success,
    accentBarClassName: 'bg-emerald-500',
    bannerClassName:
      'border-emerald-500/25 bg-gradient-to-br from-emerald-500/[0.09] via-emerald-500/[0.03] to-transparent',
  },
  warning: {
    type: 'warning',
    labelKey: 'Warning',
    badgeVariant: 'warning',
    badgeClassName: 'border-warning/30 bg-warning/10',
    dotClassName: ANNOUNCEMENT_TYPE_COLORS.warning,
    accentBarClassName: 'bg-amber-500',
    bannerClassName:
      'border-amber-500/25 bg-gradient-to-br from-amber-500/[0.1] via-amber-500/[0.03] to-transparent',
  },
  error: {
    type: 'error',
    labelKey: 'Error',
    badgeVariant: 'danger',
    badgeClassName: 'border-destructive/30 bg-destructive/10',
    dotClassName: ANNOUNCEMENT_TYPE_COLORS.error,
    accentBarClassName: 'bg-rose-500',
    bannerClassName:
      'border-rose-500/25 bg-gradient-to-br from-rose-500/[0.1] via-rose-500/[0.03] to-transparent',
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

export function sanitizeAnnouncementLink(
  raw?: string
): { href: string; isExternal: boolean } | null {
  if (!raw) return null
  const trimmed = raw.trim()
  if (!trimmed) return null
  if (
    trimmed.startsWith('/') &&
    !trimmed.startsWith('//') &&
    !trimmed.startsWith('/\\')
  ) {
    return { href: trimmed, isExternal: false }
  }
  try {
    const parsed = new URL(trimmed)
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return { href: parsed.toString(), isExternal: true }
    }
  } catch {
    return null
  }
  return null
}

export interface PartitionedAnnouncements<T extends AnnouncementRecord> {
  pinned: T[]
  past: T[]
  all: T[]
}

const LEGACY_NOTICE_KEY_PREFIX = 'legacy-notice:'

export function isLegacyNoticeAnnouncement(
  item: AnnouncementRecord | null | undefined
): boolean {
  if (!item || typeof item.id !== 'string') {
    return false
  }
  return item.id.startsWith(LEGACY_NOTICE_KEY_PREFIX)
}

export function mergeAnnouncementsWithLegacyNotice(
  items: readonly AnnouncementRecord[],
  legacyNotice?: string | null
): AnnouncementRecord[] {
  const trimmedNotice = (legacyNotice ?? '').trim()
  if (!trimmedNotice) {
    return [...items]
  }
  const alreadyPresent = items.some(
    (item) => (item.content ?? '').trim() === trimmedNotice
  )
  if (alreadyPresent) {
    return [...items]
  }
  const noticeRecord: AnnouncementRecord = {
    id: `${LEGACY_NOTICE_KEY_PREFIX}${hashString(trimmedNotice)}`,
    type: 'warning',
    content: trimmedNotice,
    pinned: true,
  }
  return [noticeRecord, ...items]
}

export function sortAnnouncementsForDisplay<T extends AnnouncementRecord>(
  items: readonly T[]
): T[] {
  return [...items].sort((a, b) => {
    const pinA = Boolean(a.pinned)
    const pinB = Boolean(b.pinned)
    if (pinA !== pinB) {
      return pinA ? -1 : 1
    }
    const legacyA = isLegacyNoticeAnnouncement(a)
    const legacyB = isLegacyNoticeAnnouncement(b)
    if (legacyA !== legacyB) {
      return legacyA ? -1 : 1
    }
    const timeA = a.publishDate ? new Date(a.publishDate).getTime() : 0
    const timeB = b.publishDate ? new Date(b.publishDate).getTime() : 0
    const safeA = Number.isNaN(timeA) ? 0 : timeA
    const safeB = Number.isNaN(timeB) ? 0 : timeB
    return safeB - safeA
  })
}

export function partitionAnnouncementsForDisplay<T extends AnnouncementRecord>(
  items: readonly T[]
): PartitionedAnnouncements<T> {
  const sorted = sortAnnouncementsForDisplay(items)
  const pinned: T[] = []
  const past: T[] = []
  for (const item of sorted) {
    if (item.pinned) {
      pinned.push(item)
    } else {
      past.push(item)
    }
  }
  return {
    pinned,
    past,
    all: [...pinned, ...past],
  }
}

export function extractAnnouncementPreview(
  content?: string,
  maxLength = 120,
  explicitTitle?: string
): { headline: string; summary: string } {
  const cleanTitle = (explicitTitle ?? '').trim()
  if (!content) {
    return {
      headline:
        cleanTitle.length > maxLength
          ? `${cleanTitle.slice(0, maxLength).trimEnd()}...`
          : cleanTitle,
      summary: '',
    }
  }

  const lines = stripRichSyntax(content)
    .split(/\r?\n/)
    .map((line) => line.replaceAll(/\s+/g, ' ').trim())
    .filter(Boolean)

  if (cleanTitle) {
    const headline =
      cleanTitle.length > maxLength
        ? `${cleanTitle.slice(0, maxLength).trimEnd()}...`
        : cleanTitle
    const fullText = lines.join(' ').trim()
    const summary =
      fullText.length > maxLength
        ? `${fullText.slice(0, maxLength).trimEnd()}...`
        : fullText
    return { headline, summary }
  }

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
