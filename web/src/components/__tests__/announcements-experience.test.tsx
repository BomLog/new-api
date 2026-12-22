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
import { extractAnnouncementPreview } from '@/lib/announcement'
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

describe('announcements and system notice experience', () => {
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
  })

  test('SystemNoticeDialog auto-opens for unread notice and supports Close Today without clearing unread state', async () => {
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
    expect(
      within(dialog).getByText('Scheduled maintenance tonight at 23:00.')
    ).toBeVisible()
    expect(within(dialog).getByRole('tab', { name: /Notice/i })).toBeVisible()
    expect(within(dialog).getByRole('tab', { name: /Timeline/i })).toBeVisible()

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

  test('SystemNoticeDialog marks notice and announcements read when clicking Got it', async () => {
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

  test('NotificationPopover shows per-tab unread counts, type badges and triggers mark all as read', async () => {
    const user = userEvent.setup()
    const onMarkAllRead = vi.fn()

    render(
      <NotificationPopover
        open
        onOpenChange={vi.fn()}
        unreadCount={3}
        unreadNoticeCount={1}
        unreadAnnouncementsCount={2}
        activeTab='announcements'
        onTabChange={vi.fn()}
        onMarkAllRead={onMarkAllRead}
        isAnnouncementUnread={(item) => item.id === 1}
        notice='Important notice'
        announcements={[
          {
            id: 1,
            type: 'ongoing',
            content: 'API upgrade in progress',
            extra: 'Estimated 10 minutes',
            publishDate: '2026-12-21T12:00:00Z',
          },
        ]}
        loading={false}
      />
    )

    expect(
      screen.getByRole('button', { name: 'Notifications' })
    ).toHaveTextContent('3')
    expect(screen.getByRole('tab', { name: /Notice/i })).toHaveTextContent('1')
    expect(screen.getByRole('tab', { name: /Timeline/i })).toHaveTextContent(
      '2'
    )
    expect(screen.getByText('Ongoing')).toBeInTheDocument()
    expect(screen.getByText('New')).toBeInTheDocument()
    expect(screen.getByText('API upgrade in progress')).toBeInTheDocument()
    expect(screen.getByText('Estimated 10 minutes')).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Mark all as read' }))
    expect(onMarkAllRead).toHaveBeenCalledTimes(1)
  })

  test('AnnouncementsPanel tracks unread count, marks read on click and navigates between announcements in details modal', async () => {
    const user = userEvent.setup()
    mockUseStatus.mockReturnValue({
      loading: false,
      status: {
        announcements_enabled: true,
        announcements: [
          {
            id: 11,
            type: 'warning',
            content: 'First announcement headline\nFirst announcement details',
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

    expect(screen.getByText('2')).toBeVisible()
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
})
