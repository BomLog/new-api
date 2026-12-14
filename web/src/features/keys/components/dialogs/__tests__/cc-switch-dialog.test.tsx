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
import { act, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { STATUS_QUERY_KEY, type StatusData } from '@/lib/status-query'

import { CCSwitchDialog } from '../cc-switch-dialog'

let queryClient: QueryClient

beforeEach(() => {
  queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: Infinity } },
  })
})

afterEach(() => {
  queryClient.clear()
  vi.restoreAllMocks()
})

function renderDialog(
  models = ['gpt-5.4', 'claude-sonnet-4-6'],
  status?: StatusData,
  onOpenChange = vi.fn()
) {
  queryClient.setQueryData(['user-models-ccswitch'], {
    success: true,
    data: models,
  })
  if (status) {
    queryClient.setQueryData(STATUS_QUERY_KEY, status)
  }
  render(
    <QueryClientProvider client={queryClient}>
      <CCSwitchDialog open onOpenChange={onOpenChange} tokenKey='test-only' />
    </QueryClientProvider>
  )
}

describe('CC Switch model selection', () => {
  it.each(['Claude', 'Codex', 'Gemini'])(
    'opens %s models outside the clipping dialog and keeps the dialog open after selection',
    async (app) => {
      renderDialog()
      const user = userEvent.setup()
      await user.click(screen.getByRole('radio', { name: app }))
      const input = screen.getByRole('combobox', { name: 'Primary Model' })

      await user.click(input)

      expect(input).toHaveAttribute('aria-expanded', 'true')
      const list = await screen.findByRole('listbox')
      const dialog = screen.getByRole('dialog', { name: 'Import to CC Switch' })
      // The dialog is translated and clips overflow. Its popup must escape
      // that containing block to remain aligned and fully visible.
      expect(dialog).not.toContainElement(list)
      await user.click(screen.getByRole('option', { name: 'gpt-5.4' }))
      await waitFor(() => expect(input).toHaveValue('gpt-5.4'))
      expect(input).toHaveAttribute('aria-expanded', 'false')
      expect(dialog).toBeVisible()
    }
  )

  it('filters model names and supports keyboard selection and Escape without closing the dialog', async () => {
    renderDialog()
    const user = userEvent.setup()
    await user.click(screen.getByRole('radio', { name: 'Codex' }))
    const input = screen.getByRole('combobox', { name: 'Primary Model' })
    await user.click(input)
    await user.type(input, 'sonnet')

    expect(
      screen.queryByRole('option', { name: 'gpt-5.4' })
    ).not.toBeInTheDocument()
    expect(
      screen.getByRole('option', { name: 'claude-sonnet-4-6' })
    ).toBeVisible()
    await user.keyboard('{ArrowDown}{Enter}')
    await waitFor(() => expect(input).toHaveValue('claude-sonnet-4-6'))
    await user.click(input)
    await user.keyboard('{Escape}')

    expect(input).toHaveValue('claude-sonnet-4-6')
    expect(input).toHaveAttribute('aria-expanded', 'false')
    expect(screen.getByRole('dialog')).toBeVisible()
  })

  it('shows an empty result when no models are available and updates an open dropdown when models arrive', async () => {
    renderDialog([])
    const user = userEvent.setup()
    await user.click(screen.getByRole('radio', { name: 'Codex' }))
    const input = screen.getByRole('combobox', { name: 'Primary Model' })
    await user.click(screen.getByRole('button', { name: 'Primary Model' }))

    expect(await screen.findByText('No models found')).toBeVisible()
    await act(async () => {
      queryClient.setQueryData(['user-models-ccswitch'], {
        success: true,
        data: ['gpt-5.4'],
      })
    })
    await user.click(await screen.findByRole('option', { name: 'gpt-5.4' }))
    await waitFor(() => expect(input).toHaveValue('gpt-5.4'))
  })

  it('lets users edit the provider name without opening a model dropdown', async () => {
    renderDialog()
    const user = userEvent.setup()
    const input = screen.getByRole('textbox', { name: 'Name' })

    await user.clear(input)
    await user.type(input, 'Development')

    expect(input).toHaveValue('Development')
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument()
  })

  it('lets users choose a configured API address, test latency, and import with the selected endpoint', async () => {
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(new Response(null, { status: 200 }))
    const openSpy = vi.spyOn(window, 'open').mockReturnValue(null)
    const onOpenChange = vi.fn()

    renderDialog(
      ['gpt-5.4', 'claude-sonnet-4-6'],
      {
        server_address: 'https://console.example.com',
        api_info_enabled: true,
        api_info: [
          {
            route: 'Global',
            description: 'Global route',
            url: 'https://global.example.com/v1',
            color: 'blue',
          },
          {
            route: 'Asia',
            description: 'Asia route',
            url: 'https://asia.example.com/v1',
            color: 'green',
          },
        ],
      },
      onOpenChange
    )

    const user = userEvent.setup()
    expect(screen.getByText('https://global.example.com/v1')).toBeVisible()

    // Switch to the second configured route
    await user.click(screen.getByRole('combobox', { name: 'API Address' }))
    await user.click(await screen.findByRole('option', { name: /Asia/ }))
    expect(screen.getByText('https://asia.example.com/v1')).toBeVisible()

    // Test the selected API address
    await user.click(screen.getByRole('button', { name: 'Test Address' }))
    await waitFor(() =>
      expect(fetchSpy).toHaveBeenCalledWith(
        'https://asia.example.com/v1',
        expect.objectContaining({ mode: 'no-cors' })
      )
    )
    expect(
      (await screen.findAllByText(/\d+ms/)).some((el) => el.isConnected)
    ).toBe(true)

    // Pick a primary model and submit
    const modelInput = screen.getByRole('combobox', { name: 'Primary Model' })
    await user.click(modelInput)
    await user.click(
      await screen.findByRole('option', { name: 'claude-sonnet-4-6' })
    )
    await user.click(screen.getByRole('button', { name: 'Open CC Switch' }))

    expect(openSpy).toHaveBeenCalledTimes(1)
    const openedUrl = new URL(String(openSpy.mock.calls[0]?.[0]))
    expect(openedUrl.protocol).toBe('ccswitch:')
    expect(openedUrl.searchParams.get('endpoint')).toBe(
      'https://asia.example.com'
    )
    expect(openedUrl.searchParams.get('homepage')).toBe(
      'https://console.example.com'
    )
    expect(openedUrl.searchParams.get('apiKey')).toBe('sk-test-only')
    expect(onOpenChange).toHaveBeenCalledWith(false)
  })

  it('supports custom API URL entry and reports unreachable endpoints when testing fails', async () => {
    vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('network error'))
    const openSpy = vi.spyOn(window, 'open').mockReturnValue(null)

    renderDialog(['gpt-5.4'], {
      server_address: 'https://console.example.com',
      api_info: [],
    })

    const user = userEvent.setup()
    await user.click(screen.getByRole('combobox', { name: 'API Address' }))
    await user.click(await screen.findByRole('option', { name: 'Custom URL' }))

    const customInput = screen.getByRole('textbox', {
      name: 'Custom API Address',
    })
    await user.clear(customInput)
    await user.type(customInput, 'https://custom.example.com/proxy')

    await user.click(screen.getByRole('button', { name: 'Test Address' }))
    expect(await screen.findByText('Unreachable')).toBeVisible()

    await user.click(screen.getByRole('radio', { name: 'Codex' }))
    const modelInput = screen.getByRole('combobox', { name: 'Primary Model' })
    await user.click(modelInput)
    await user.click(await screen.findByRole('option', { name: 'gpt-5.4' }))
    await user.click(screen.getByRole('button', { name: 'Open CC Switch' }))

    const openedUrl = new URL(String(openSpy.mock.calls[0]?.[0]))
    expect(openedUrl.searchParams.get('endpoint')).toBe(
      'https://custom.example.com/proxy/v1'
    )
  })

  it('tests all configured routes when Test All is clicked', async () => {
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(new Response(null, { status: 200 }))

    renderDialog(['gpt-5.4'], {
      api_info_enabled: true,
      api_info: [
        {
          route: 'Route A',
          description: '',
          url: 'https://a.example.com',
          color: 'blue',
        },
        {
          route: 'Route B',
          description: '',
          url: 'https://b.example.com',
          color: 'green',
        },
      ],
    })

    const user = userEvent.setup()
    await user.click(screen.getByRole('button', { name: 'Test All' }))

    await waitFor(() => {
      expect(fetchSpy).toHaveBeenCalledWith(
        'https://a.example.com',
        expect.objectContaining({ mode: 'no-cors' })
      )
      expect(fetchSpy).toHaveBeenCalledWith(
        'https://b.example.com',
        expect.objectContaining({ mode: 'no-cors' })
      )
    })
  })
})
