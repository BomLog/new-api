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
import { useQuery } from '@tanstack/react-query'
import { useCallback, useMemo, useState } from 'react'

import { useStatus } from '@/hooks/use-status'
import {
  type AnnouncementRecord,
  getAnnouncementKey,
  isLegacyNoticeAnnouncement,
  mergeAnnouncementsWithLegacyNotice,
  partitionAnnouncementsForDisplay,
} from '@/lib/announcement'
import { getNotice } from '@/lib/api'
import { requireServerSuccess } from '@/lib/server-error-message'
import { useNotificationStore } from '@/stores/notification-store'

/**
 * Unified hook managing platform announcements (Pinned + Past), while
 * compatibly folding any non-empty legacy `Notice` into Pinned Announcements.
 */
export function useNotifications() {
  const [popoverOpen, setPopoverOpen] = useState(false)
  const [todayDateKey] = useState(() => new Date().toDateString())

  // Fetch legacy Notice from API for backward compatibility
  const {
    data: noticeResponse,
    isLoading: noticeLoading,
    refetch: refetchNotice,
  } = useQuery({
    queryKey: ['notice'],
    queryFn: async () => requireServerSuccess(await getNotice()),
    staleTime: 1000 * 60 * 5,
  })

  // Fetch Announcements from status
  const { status, loading: statusLoading } = useStatus()
  const announcementsEnabled = status?.announcements_enabled ?? false
  const rawAnnouncements = useMemo<AnnouncementRecord[]>(() => {
    if (!announcementsEnabled) return []
    return ((status?.announcements || []) as AnnouncementRecord[]).slice(0, 30)
  }, [announcementsEnabled, status?.announcements])

  // Notification store selectors
  const lastReadNotice = useNotificationStore((s) => s.lastReadNotice)
  const readAnnouncementKeys = useNotificationStore(
    (s) => s.readAnnouncementKeys
  )
  const closedUntilDate = useNotificationStore((s) => s.closedUntilDate)
  const markNoticeRead = useNotificationStore((s) => s.markNoticeRead)
  const markAnnouncementsRead = useNotificationStore(
    (s) => s.markAnnouncementsRead
  )
  const setClosedUntilDate = useNotificationStore((s) => s.setClosedUntilDate)

  const readAnnouncementKeySet = useMemo(
    () => new Set(readAnnouncementKeys),
    [readAnnouncementKeys]
  )

  const noticeContent = noticeResponse?.success
    ? (noticeResponse.data || '').trim()
    : ''

  const partitioned = useMemo(() => {
    const merged = mergeAnnouncementsWithLegacyNotice(
      rawAnnouncements,
      noticeContent
    )
    return partitionAnnouncementsForDisplay(merged)
  }, [rawAnnouncements, noticeContent])

  const isAnnouncementUnread = useCallback(
    (item: AnnouncementRecord) => {
      if (isLegacyNoticeAnnouncement(item)) {
        return Boolean(noticeContent) && noticeContent !== lastReadNotice
      }
      const key = getAnnouncementKey(item)
      return Boolean(key) && !readAnnouncementKeySet.has(key)
    },
    [lastReadNotice, noticeContent, readAnnouncementKeySet]
  )

  const unreadCount = useMemo(
    () => partitioned.all.filter((item) => isAnnouncementUnread(item)).length,
    [isAnnouncementUnread, partitioned.all]
  )

  const isNoticeClosedToday =
    Boolean(closedUntilDate) && closedUntilDate === todayDateKey

  const markAnnouncementsAsRead = useCallback(() => {
    const keys = rawAnnouncements
      .map((item) => getAnnouncementKey(item))
      .filter(Boolean)
    if (keys.length > 0) {
      markAnnouncementsRead(keys)
    }
  }, [markAnnouncementsRead, rawAnnouncements])

  const markCurrentNoticeAsRead = useCallback(() => {
    if (noticeContent) {
      markNoticeRead(noticeContent)
    }
  }, [markNoticeRead, noticeContent])

  const markAnnouncementAsRead = useCallback(
    (item: AnnouncementRecord) => {
      if (isLegacyNoticeAnnouncement(item)) {
        markCurrentNoticeAsRead()
        return
      }
      const key = getAnnouncementKey(item)
      if (key) {
        markAnnouncementsRead([key])
      }
    },
    [markAnnouncementsRead, markCurrentNoticeAsRead]
  )

  const markAllRead = useCallback(() => {
    markCurrentNoticeAsRead()
    markAnnouncementsAsRead()
  }, [markAnnouncementsAsRead, markCurrentNoticeAsRead])

  const dismissNoticeForToday = useCallback(() => {
    setClosedUntilDate(new Date().toDateString())
  }, [setClosedUntilDate])

  const handlePopoverOpenChange = useCallback(
    (open: boolean) => {
      if (open) {
        setPopoverOpen(true)
        return
      }
      markAllRead()
      setPopoverOpen(false)
    },
    [markAllRead]
  )

  return {
    notice: noticeContent,
    announcements: partitioned.all,
    pinnedAnnouncements: partitioned.pinned,
    pastAnnouncements: partitioned.past,
    loading: noticeLoading || statusLoading,

    unreadCount,
    isNoticeClosedToday,
    isAnnouncementUnread,

    popoverOpen,
    setPopoverOpen: handlePopoverOpenChange,

    openPopover: () => setPopoverOpen(true),
    closePopover: () => handlePopoverOpenChange(false),
    markNoticeAsRead: markCurrentNoticeAsRead,
    markAnnouncementAsRead,
    markAnnouncementsAsRead,
    markAllRead,
    dismissNoticeForToday,
    refetchNotice,
  }
}
