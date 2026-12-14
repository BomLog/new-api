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
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { STATUS_QUERY_KEY, type StatusData } from '@/lib/status-query'

import { MagpieDialog } from '../magpie-dialog'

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
  options: {
    models?: string[]
    status?: StatusData
    onOpenChange?: (open: boolean) => void
  } = {}
) {
  queryClient.setQueryData(['user-models-ccswitch'], {
    success: true,
    data: options.models ?? ['gpt-5.4', 'claude-sonnet-4-6'],
  })
  queryClient.setQueryData(
    STATUS_QUERY_KEY,
    options.status ?? {
      system_name: 'Acme Relay',
      server_address: 'https://console.example.com',
      logo: 'https://console.example.com/logo.png',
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
    }
  )

  return render(
    <QueryClientProvider client={queryClient}>
      <MagpieDialog
        open
        onOpenChange={options.onOpenChange ?? vi.fn()}
        tokenKey='my-secret-token'
      />
    </QueryClientProvider>
  )
}

describe('MagpieDialog', () => {
  it('prefills site info and opens a spec-compliant magpie:// import link for selected route and protocols', async () => {
    const openSpy = vi.spyOn(window, 'open').mockReturnValue(null)
    const onOpenChange = vi.fn()
    renderDialog({ onOpenChange })

    const user = userEvent.setup()
    expect(screen.getByRole('textbox', { name: /^Name/ })).toHaveValue(
      'Acme Relay'
    )

    // Switch route to Asia
    await user.click(screen.getByRole('combobox', { name: 'API Address' }))
    await user.click(await screen.findByRole('option', { name: /Asia/ }))

    // Uncheck Google Gemini protocol
    await user.click(screen.getByRole('checkbox', { name: /Google Gemini/ }))

    // Verify web handoff link stays aligned with current configuration
    const webLink = screen.getByRole('link', { name: /Open via Web/ })
    expect(webLink.getAttribute('href')).toMatch(
      /^https:\/\/usemagpie\.ai\/import#/
    )

    await user.click(screen.getByRole('button', { name: 'Open Magpie' }))

    expect(openSpy).toHaveBeenCalledTimes(1)
    const appUrl = String(openSpy.mock.calls[0]?.[0])
    expect(appUrl.startsWith('magpie://import?')).toBe(true)

    const params = new URLSearchParams(appUrl.slice('magpie://import?'.length))
    expect(params.get('name')).toBe('Acme Relay')
    expect(params.get('chat')).toBe('https://asia.example.com/v1')
    expect(params.get('responses')).toBe('https://asia.example.com/v1')
    expect(params.get('anthropic')).toBe('https://asia.example.com')
    expect(params.get('gemini')).toBeNull()
    expect(params.get('key')).toBe('sk-my-secret-token')
    expect(params.get('website')).toBe('https://console.example.com')
    expect(params.get('keys')).toBe('https://console.example.com/keys')
    expect(params.get('icon')).toBe('https://console.example.com/logo.png')
    expect(onOpenChange).toHaveBeenCalledWith(false)
  })

  it('warns and blocks import when a non-local HTTP custom URL is entered', async () => {
    const openSpy = vi.spyOn(window, 'open').mockReturnValue(null)
    renderDialog()

    const user = userEvent.setup()
    await user.click(screen.getByRole('combobox', { name: 'API Address' }))
    await user.click(await screen.findByRole('option', { name: 'Custom URL' }))

    const customInput = screen.getByRole('textbox', {
      name: 'Custom API Address',
    })
    await user.clear(customInput)
    await user.type(customInput, 'http://public.example.com')

    expect(
      screen.getByText('Magpie requires HTTPS for non-local API addresses')
    ).toBeVisible()
    expect(
      screen.queryByRole('link', { name: /Open via Web/ })
    ).not.toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Open Magpie' }))
    expect(openSpy).not.toHaveBeenCalled()
  })

  it('copies the magpie:// link and supports latency testing', async () => {
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(new Response(null, { status: 200 }))
    const writeText = vi.spyOn(navigator.clipboard, 'writeText')
    renderDialog()

    const user = userEvent.setup()
    await user.click(screen.getByRole('button', { name: 'Test Address' }))
    await waitFor(() =>
      expect(fetchSpy).toHaveBeenCalledWith(
        'https://global.example.com/v1',
        expect.objectContaining({ mode: 'no-cors' })
      )
    )
    expect(await screen.findByText(/\d+ms/)).toBeVisible()

    await user.click(
      screen.getByRole('button', { name: 'Copy Magpie import link' })
    )
    expect(writeText).toHaveBeenCalledWith(
      expect.stringMatching(/^magpie:\/\/import\?/)
    )
  })

  it('blocks import when all protocols are unchecked and includes selected models when provided', async () => {
    const openSpy = vi.spyOn(window, 'open').mockReturnValue(null)
    renderDialog()

    const user = userEvent.setup()

    // Uncheck all four protocols
    for (const label of [
      /OpenAI Chat/,
      /OpenAI Responses/,
      /Anthropic Messages/,
      /Google Gemini/,
    ]) {
      await user.click(screen.getByRole('checkbox', { name: label }))
    }

    expect(
      screen.queryByRole('link', { name: /Open via Web/ })
    ).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Open Magpie' }))
    expect(openSpy).not.toHaveBeenCalled()

    // Re-enable OpenAI Chat and choose a model
    await user.click(screen.getByRole('checkbox', { name: /OpenAI Chat/ }))
    const modelsInput = screen.getByRole('combobox', {
      name: 'Auto-discover from /v1/models',
    })
    await user.click(modelsInput)
    await user.click(await screen.findByRole('option', { name: 'gpt-5.4' }))
    await user.keyboard('{Escape}')

    await user.click(screen.getByRole('button', { name: 'Open Magpie' }))
    expect(openSpy).toHaveBeenCalledTimes(1)
    const appUrl = String(openSpy.mock.calls[0]?.[0])
    const params = new URLSearchParams(appUrl.slice('magpie://import?'.length))
    expect(params.get('models')).toBe('gpt-5.4')
    expect(params.get('chat')).toBe('https://global.example.com/v1')
    expect(params.get('anthropic')).toBeNull()
  })
})
