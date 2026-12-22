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
import { type AnnouncementRecord, getAnnouncementKey } from '@/lib/announcement'
import { getNotice } from '@/lib/api'
import { requireServerSuccess } from '@/lib/server-error-message'
import { useNotificationStore } from '@/stores/notification-store'

/**
 * Hook to manage notifications (Notice + Announcements)
 * Provides unread counts and read status management
 */
export function useNotifications() {
  const [popoverOpen, setPopoverOpen] = useState(false)
  const [todayDateKey] = useState(() => new Date().toDateString())
  const [activeTab, setActiveTab] = useState<'notice' | 'announcements'>(
    'notice'
  )

  // Fetch Notice from API
  const {
    data: noticeResponse,
    isLoading: noticeLoading,
    refetch: refetchNotice,
  } = useQuery({
    queryKey: ['notice'],
    queryFn: async () => requireServerSuccess(await getNotice()),
    staleTime: 1000 * 60 * 5, // 5 minutes
  })

  // Fetch Announcements from status
  const { status, loading: statusLoading } = useStatus()
  const announcementsEnabled = status?.announcements_enabled ?? false
  const announcements = useMemo<AnnouncementRecord[]>(() => {
    if (!announcementsEnabled) return []
    return ((status?.announcements || []) as AnnouncementRecord[]).slice(0, 20)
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

  // Extract notice content
  const noticeContent = noticeResponse?.success
    ? (noticeResponse.data || '').trim()
    : ''

  const isAnnouncementUnread = useCallback(
    (item: AnnouncementRecord) => {
      const key = getAnnouncementKey(item)
      return Boolean(key) && !readAnnouncementKeySet.has(key)
    },
    [readAnnouncementKeySet]
  )

  // Calculate unread counts
  const unreadCounts = useMemo(() => {
    const noticeUnread =
      noticeContent && noticeContent !== lastReadNotice ? 1 : 0

    const announcementsUnread = announcements.filter((item) =>
      isAnnouncementUnread(item)
    ).length

    return {
      notice: noticeUnread,
      announcements: announcementsUnread,
      total: noticeUnread + announcementsUnread,
    }
  }, [noticeContent, lastReadNotice, announcements, isAnnouncementUnread])

  const isNoticeClosedToday =
    Boolean(closedUntilDate) && closedUntilDate === todayDateKey

  const markAnnouncementsAsRead = useCallback(() => {
    if (announcements.length > 0) {
      const allKeys = announcements
        .map((item) => getAnnouncementKey(item))
        .filter(Boolean)
      if (allKeys.length > 0) {
        markAnnouncementsRead(allKeys)
      }
    }
  }, [announcements, markAnnouncementsRead])

  const markAnnouncementAsRead = useCallback(
    (item: AnnouncementRecord) => {
      const key = getAnnouncementKey(item)
      if (key) {
        markAnnouncementsRead([key])
      }
    },
    [markAnnouncementsRead]
  )

  const markCurrentNoticeAsRead = useCallback(() => {
    if (noticeContent) {
      markNoticeRead(noticeContent)
    }
  }, [noticeContent, markNoticeRead])

  const markAllRead = useCallback(() => {
    markCurrentNoticeAsRead()
    markAnnouncementsAsRead()
  }, [markCurrentNoticeAsRead, markAnnouncementsAsRead])

  const dismissNoticeForToday = useCallback(() => {
    setClosedUntilDate(new Date().toDateString())
  }, [setClosedUntilDate])

  // Choose the most relevant tab when opening the notification popover
  const resolveDefaultTab = useCallback(
    (preferred?: 'notice' | 'announcements'): 'notice' | 'announcements' => {
      if (preferred) return preferred
      if (unreadCounts.notice > 0) return 'notice'
      if (unreadCounts.announcements > 0) return 'announcements'
      if (!noticeContent && announcements.length > 0) return 'announcements'
      return activeTab
    },
    [
      activeTab,
      announcements.length,
      noticeContent,
      unreadCounts.announcements,
      unreadCounts.notice,
    ]
  )

  const handleOpenPopover = useCallback(
    (tab?: 'notice' | 'announcements') => {
      setActiveTab(resolveDefaultTab(tab))
      setPopoverOpen(true)
    },
    [resolveDefaultTab]
  )

  // Mark the viewed tab as read when closing the popover so unread highlights
  // remain visible while reading and clear cleanly once dismissed.
  const handlePopoverOpenChange = useCallback(
    (open: boolean) => {
      if (open) {
        handleOpenPopover()
        return
      }
      if (activeTab === 'notice') {
        markCurrentNoticeAsRead()
      } else {
        markAnnouncementsAsRead()
      }
      setPopoverOpen(false)
    },
    [
      activeTab,
      handleOpenPopover,
      markAnnouncementsAsRead,
      markCurrentNoticeAsRead,
    ]
  )

  // Mark the tab being left as read when switching tabs
  const handleTabChange = useCallback(
    (tab: 'notice' | 'announcements') => {
      if (tab !== activeTab) {
        if (activeTab === 'notice') {
          markCurrentNoticeAsRead()
        } else {
          markAnnouncementsAsRead()
        }
      }
      setActiveTab(tab)
    },
    [activeTab, markAnnouncementsAsRead, markCurrentNoticeAsRead]
  )

  return {
    // Data
    notice: noticeContent,
    announcements,
    loading: noticeLoading || statusLoading,

    // Unread counts & status
    unreadCount: unreadCounts.total,
    unreadNoticeCount: unreadCounts.notice,
    unreadAnnouncementsCount: unreadCounts.announcements,
    isNoticeClosedToday,
    isAnnouncementUnread,

    // Popover state
    popoverOpen,
    setPopoverOpen: handlePopoverOpenChange,
    activeTab,
    setActiveTab: handleTabChange,

    // Actions
    openPopover: handleOpenPopover,
    closePopover: () => handlePopoverOpenChange(false),
    markNoticeAsRead: markCurrentNoticeAsRead,
    markAnnouncementAsRead,
    markAnnouncementsAsRead,
    markAllRead,
    dismissNoticeForToday,
    refetchNotice,
  }
}
