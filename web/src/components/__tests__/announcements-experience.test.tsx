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
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  test,
  vi,
} from 'vitest'

import { NotificationPopover } from '@/components/notification-popover'
import { SystemNoticeDialog } from '@/components/system-notice-dialog'
import { AnnouncementsPanel } from '@/features/dashboard/components/overview/announcements-panel'
import {
  extractAnnouncementPreview,
  mergeAnnouncementsWithLegacyNotice,
  partitionAnnouncementsForDisplay,
  sanitizeAnnouncementLink,
  sortAnnouncementsForDisplay,
} from '@/lib/announcement'
import { useNotificationStore } from '@/stores/notification-store'

const mockGetNotice = vi.fn()
const mockUseStatus = vi.fn()

vi.mock('@/lib/api', () => ({
  getNotice: (...args: unknown[]) => mockGetNotice(...args),
}))

vi.mock('@/hooks/use-status', () => ({
  useStatus: () => mockUseStatus(),
}))

function resetNotificationStore() {
  useNotificationStore.setState({
    lastReadNotice: '',
    readAnnouncementKeys: [],
    closedUntilDate: null,
  })
}

function renderWithQuery(ui: React.ReactElement) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  return render(<QueryClientProvider client={client}>{ui}</QueryClientProvider>)
}

describe('unified announcements experience (pinned + past)', () => {
  const originalGetAnimations = Element.prototype.getAnimations

  beforeAll(() => {
    if (typeof Element.prototype.getAnimations !== 'function') {
      Object.defineProperty(Element.prototype, 'getAnimations', {
        configurable: true,
        writable: true,
        value: () => [],
      })
    }
  })

  afterAll(() => {
    Object.defineProperty(Element.prototype, 'getAnimations', {
      configurable: true,
      writable: true,
      value: originalGetAnimations,
    })
  })

  beforeEach(() => {
    resetNotificationStore()
    mockGetNotice.mockReset()
    mockUseStatus.mockReset()
  })

  test('extractAnnouncementPreview strips markdown links, headings and html cleanly', () => {
    const result = extractAnnouncementPreview(
      '### Maintenance [Status Page](https://status.example.com)\nPlease check `v2` **updates** <br/> soon.'
    )

    expect(result.headline).toBe('Maintenance Status Page')
    expect(result.summary).toBe('Please check v2 updates soon.')

    const withExplicitTitle = extractAnnouncementPreview(
      'Line one details\nLine two details',
      120,
      'Official Release v2.5'
    )
    expect(withExplicitTitle.headline).toBe('Official Release v2.5')
    expect(withExplicitTitle.summary).toBe('Line one details Line two details')
  })

  test('sanitizeAnnouncementLink and partitionAnnouncementsForDisplay split pinned and past items safely', () => {
    expect(sanitizeAnnouncementLink('/status')).toEqual({
      href: '/status',
      isExternal: false,
    })
    expect(sanitizeAnnouncementLink('https://docs.example.com/guide')).toEqual({
      href: 'https://docs.example.com/guide',
      isExternal: true,
    })
    expect(sanitizeAnnouncementLink('javascript:alert(1)')).toBeNull()
    expect(sanitizeAnnouncementLink('//evil.example.com')).toBeNull()

    const items = [
      { id: 1, content: 'Newer normal', publishDate: '2026-12-28T10:00:00Z' },
      {
        id: 2,
        content: 'Older pinned',
        publishDate: '2026-12-20T10:00:00Z',
        pinned: true,
      },
    ]
    const sorted = sortAnnouncementsForDisplay(items)
    expect(sorted.map((x) => x.id)).toEqual([2, 1])

    const merged = mergeAnnouncementsWithLegacyNotice(items, 'Legacy notice')
    const partitioned = partitionAnnouncementsForDisplay(merged)
    expect(partitioned.pinned).toHaveLength(2)
    expect(partitioned.past).toHaveLength(1)
    expect(partitioned.past[0].id).toBe(1)
  })

  test('SystemNoticeDialog renders unified Pinned and Past sections without tabs and supports Close Today', async () => {
    const user = userEvent.setup()
    mockGetNotice.mockResolvedValue({
      success: true,
      data: 'Scheduled maintenance tonight at 23:00.',
    })
    mockUseStatus.mockReturnValue({
      loading: false,
      status: {
        announcements_enabled: true,
        announcements: [
          {
            id: 101,
            type: 'warning',
            content: 'Provider latency notice',
            publishDate: '2026-12-21T10:00:00Z',
          },
        ],
      },
    })

    const { rerender } = renderWithQuery(<SystemNoticeDialog />)

    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).queryByRole('tablist')).not.toBeInTheDocument()
    expect(within(dialog).getByText('Pinned Announcements')).toBeVisible()
    expect(within(dialog).getByText('Past Announcements')).toBeVisible()
    expect(
      within(dialog).getByText('Scheduled maintenance tonight at 23:00.')
    ).toBeVisible()
    expect(within(dialog).getByText('Provider latency notice')).toBeVisible()

    await user.click(
      within(dialog).getByRole('button', { name: 'Close Today' })
    )

    await waitFor(() => {
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    })
    expect(useNotificationStore.getState().isNoticeClosed()).toBe(true)
    expect(useNotificationStore.getState().lastReadNotice).toBe('')

    rerender(
      <QueryClientProvider
        client={
          new QueryClient({ defaultOptions: { queries: { retry: false } } })
        }
      >
        <SystemNoticeDialog />
      </QueryClientProvider>
    )
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  test('SystemNoticeDialog marks legacy notice and announcements read when clicking Got it', async () => {
    const user = userEvent.setup()
    mockGetNotice.mockResolvedValue({
      success: true,
      data: 'New Gemini models are live.',
    })
    mockUseStatus.mockReturnValue({
      loading: false,
      status: {
        announcements_enabled: true,
        announcements: [
          {
            id: 202,
            type: 'success',
            content: 'Gemini 3.0 released',
            publishDate: '2026-12-21T11:00:00Z',
          },
        ],
      },
    })

    renderWithQuery(<SystemNoticeDialog />)

    const dialog = await screen.findByRole('dialog')
    await user.click(within(dialog).getByRole('button', { name: 'Got it' }))

    await waitFor(() => {
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    })
    expect(useNotificationStore.getState().lastReadNotice).toBe(
      'New Gemini models are live.'
    )
    expect(useNotificationStore.getState().readAnnouncementKeys).toContain(
      'id:202'
    )
  })

  test('NotificationPopover displays unified Pinned and Past sections and triggers mark all as read', async () => {
    const user = userEvent.setup()
    const onMarkAllRead = vi.fn()

    render(
      <NotificationPopover
        open
        onOpenChange={vi.fn()}
        unreadCount={2}
        onMarkAllRead={onMarkAllRead}
        isAnnouncementUnread={(item) => item.id === 1 || item.id === 2}
        announcements={[
          {
            id: 1,
            type: 'ongoing',
            title: 'Core Gateway Upgrade',
            content: 'API upgrade in progress',
            extra: 'Estimated 10 minutes',
            publishDate: '2026-12-21T12:00:00Z',
            pinned: true,
          },
          {
            id: 2,
            type: 'success',
            content: 'Previous capacity expansion finished',
            publishDate: '2026-12-19T12:00:00Z',
          },
        ]}
        loading={false}
      />
    )

    expect(
      screen.getByRole('button', { name: 'Notifications' })
    ).toHaveTextContent('2')
    expect(screen.queryByRole('tablist')).not.toBeInTheDocument()
    expect(screen.getByText('Pinned Announcements')).toBeInTheDocument()
    expect(screen.getByText('Past Announcements')).toBeInTheDocument()
    expect(screen.getByText('Ongoing')).toBeInTheDocument()
    expect(screen.getByText('Core Gateway Upgrade')).toBeInTheDocument()
    expect(screen.getByText('API upgrade in progress')).toBeInTheDocument()
    expect(screen.getByText('Estimated 10 minutes')).toBeInTheDocument()
    expect(
      screen.getByText('Previous capacity expansion finished')
    ).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Mark all as read' }))
    expect(onMarkAllRead).toHaveBeenCalledTimes(1)
  })

  test('AnnouncementsPanel groups pinned and past sections, marks read on click and navigates in details modal', async () => {
    const user = userEvent.setup()
    mockUseStatus.mockReturnValue({
      loading: false,
      status: {
        announcements_enabled: true,
        announcements: [
          {
            id: 11,
            title: 'First announcement headline',
            type: 'warning',
            pinned: true,
            link: '/status',
            content: 'First announcement details',
            extra: 'Watch status page',
            publishDate: '2026-12-21T12:00:00Z',
          },
          {
            id: 12,
            type: 'success',
            content: 'Second announcement headline',
            publishDate: '2026-12-20T12:00:00Z',
          },
        ],
      },
    })

    render(<AnnouncementsPanel />)

    expect(screen.getByText('Pinned Announcements')).toBeVisible()
    expect(screen.getByText('Past Announcements')).toBeVisible()
    expect(screen.getByText('Pinned')).toBeVisible()
    expect(
      screen.getByRole('button', { name: 'Mark all as read' })
    ).toBeVisible()

    await user.click(
      screen.getByRole('button', { name: /First announcement headline/i })
    )

    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).getByText('Warning')).toBeVisible()
    expect(within(dialog).getByText('1 / 2')).toBeVisible()
    expect(within(dialog).getByText('Watch status page')).toBeVisible()
    expect(
      within(dialog).getByRole('link', { name: /View Link/i })
    ).toHaveAttribute('href', '/status')
    expect(useNotificationStore.getState().readAnnouncementKeys).toContain(
      'id:11'
    )

    await user.click(
      within(dialog).getByRole('button', { name: 'Next announcement' })
    )
    expect(within(dialog).getByText('2 / 2')).toBeVisible()
    expect(within(dialog).getByText('Success')).toBeVisible()
    expect(useNotificationStore.getState().readAnnouncementKeys).toContain(
      'id:12'
    )
  })

  test('AnnouncementsPanel unread filter narrows visible items to unread entries only', async () => {
    const user = userEvent.setup()
    useNotificationStore.setState({
      lastReadNotice: '',
      readAnnouncementKeys: ['id:31'],
      closedUntilDate: null,
    })
    mockUseStatus.mockReturnValue({
      loading: false,
      status: {
        announcements_enabled: true,
        announcements: [
          {
            id: 31,
            title: 'Already Read Item',
            content: 'Old update',
            publishDate: '2026-12-22T10:00:00Z',
          },
          {
            id: 32,
            title: 'Fresh Unread Item',
            content: 'New update',
            publishDate: '2026-12-23T10:00:00Z',
          },
        ],
      },
    })

    render(<AnnouncementsPanel />)
    expect(screen.getByText('Already Read Item')).toBeVisible()
    expect(screen.getByText('Fresh Unread Item')).toBeVisible()

    const filterGroup = screen.getByRole('group', {
      name: 'Filter announcements',
    })
    await user.click(
      within(filterGroup).getByRole('button', { name: 'Unread' })
    )

    expect(screen.queryByText('Already Read Item')).not.toBeInTheDocument()
    expect(screen.getByText('Fresh Unread Item')).toBeVisible()
  })
})
