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
import {
  flexRender,
  getCoreRowModel,
  useReactTable,
} from '@tanstack/react-table'
import { render, screen, within } from '@testing-library/react'
import { createInstance } from 'i18next'
import { I18nextProvider } from 'react-i18next'
import { describe, expect, test, vi } from 'vitest'

import zh from '@/i18n/locales/zh.json'

import { usageLogSchema, type UsageLog } from '../../data/schema'
import { useCommonLogsColumns } from '../columns/common-logs-columns'
import { DetailsDialog } from '../dialogs/details-dialog'
import { UsageLogsProvider } from '../usage-logs-provider'

vi.mock('@lobehub/icons', () => ({}))

function makeLog(overrides: Partial<UsageLog> = {}): UsageLog {
  return usageLogSchema.parse({
    id: 1,
    user_id: 7,
    created_at: 1788840000,
    type: 2,
    content: '',
    model_name: 'claude-opus-4-6',
    username: 'alice',
    channel: 12,
    channel_name: 'anthropic',
    token_name: 'main-key',
    group: 'default',
    quota: 1000,
    use_time: 2,
    prompt_tokens: 100,
    completion_tokens: 50,
    other: JSON.stringify({}),
    ...overrides,
  })
}

function ThinkingLevelTableFixture(props: {
  logs: UsageLog[]
  isAdmin: boolean
}) {
  const columns = useCommonLogsColumns(props.isAdmin, false)
  // oxlint-disable-next-line react/incompatible-library
  const table = useReactTable({
    data: props.logs,
    columns,
    getCoreRowModel: getCoreRowModel(),
  })

  return (
    <table>
      <thead>
        {table.getHeaderGroups().map((group) => (
          <tr key={group.id}>
            {group.headers.map((header) => (
              <th key={header.id}>
                {flexRender(
                  header.column.columnDef.header,
                  header.getContext()
                )}
              </th>
            ))}
          </tr>
        ))}
      </thead>
      <tbody>
        {table.getRowModel().rows.map((row) => (
          <tr key={row.id}>
            {row.getVisibleCells().map((cell) => (
              <td key={cell.id} data-column={cell.column.id}>
                {flexRender(cell.column.columnDef.cell, cell.getContext())}
              </td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  )
}

async function createChineseI18n() {
  const instance = createInstance()
  await instance.init({
    lng: 'zh',
    resources: { zh },
  })
  return instance
}

function renderWithProviders(
  ui: React.ReactElement,
  i18nInstance?: Awaited<ReturnType<typeof createChineseI18n>>
) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  const content = (
    <QueryClientProvider client={client}>
      <UsageLogsProvider>{ui}</UsageLogsProvider>
    </QueryClientProvider>
  )
  return render(
    i18nInstance ? (
      <I18nextProvider i18n={i18nInstance}>{content}</I18nextProvider>
    ) : (
      content
    )
  )
}

describe('usage log thinking level column and details', () => {
  test.each([false, true])(
    'renders the Thinking Level column in the table for isAdmin=%s across consume, error, empty and top-up logs',
    async (isAdmin) => {
      const i18n = await createChineseI18n()
      const logs = [
        makeLog({
          id: 1,
          type: 2,
          other: JSON.stringify({ reasoning_effort: 'high' }),
        }),
        makeLog({
          id: 2,
          type: 5,
          other: JSON.stringify({ reasoning_effort: 'xhigh' }),
        }),
        makeLog({
          id: 3,
          type: 2,
          other: JSON.stringify({}),
        }),
        makeLog({
          id: 4,
          type: 1,
          other: JSON.stringify({ reasoning_effort: 'max' }),
        }),
      ]

      renderWithProviders(
        <ThinkingLevelTableFixture logs={logs} isAdmin={isAdmin} />,
        i18n
      )

      expect(
        screen.getByRole('columnheader', { name: '思考等级' })
      ).toBeVisible()

      const rows = screen.getAllByRole('row').slice(1)
      const cellOf = (rowIndex: number) => {
        const cell = rows[rowIndex].querySelector(
          '[data-column="reasoning_effort"]'
        )
        expect(cell).not.toBeNull()
        return cell as HTMLElement
      }

      expect(within(cellOf(0)).getByText('高')).toBeVisible()
      expect(within(cellOf(1)).getByText('极高')).toBeVisible()
      expect(within(cellOf(2)).getByText('-')).toBeVisible()
      expect(cellOf(3)).toBeEmptyDOMElement()
    }
  )

  test('renders localized thinking level and raw token in log details dialog', async () => {
    const i18n = await createChineseI18n()
    const log = makeLog({
      other: JSON.stringify({ reasoning_effort: 'max' }),
    })

    renderWithProviders(
      <DetailsDialog
        log={log}
        isAdmin={false}
        isRoot={false}
        open
        onOpenChange={vi.fn()}
      />,
      i18n
    )

    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).getByText('思考等级')).toBeVisible()
    expect(within(dialog).getByText('最高')).toBeVisible()
    expect(within(dialog).getByText('(max)')).toBeVisible()
  })
})
