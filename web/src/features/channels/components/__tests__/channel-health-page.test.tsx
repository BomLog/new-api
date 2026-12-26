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
import { cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, test, vi } from 'vitest'

import { api } from '@/lib/api'

import { ChannelHealthPage } from '../../channel-health-page'
import type {
  ChannelHealthAutoBanPayload,
  ChannelHealthReport,
  ChannelHealthTextTestPayload,
  ChannelsHealthSummaryPayload,
} from '../../types'

function buildTextTestPayload(): ChannelHealthTextTestPayload {
  return {
    config: {
      enabled: false,
      prompt: 'hi',
      system_prompt: '',
      max_tokens: 1024,
      reasoning_effort: '',
      thinking_budget: null,
      temperature: null,
      top_p: null,
      stream_mode: 'auto',
      endpoint_type: '',
      expected_answer: '',
      match_mode: 'contains',
      fail_on_mismatch: true,
      models: [],
      channel_ids: [],
      schedule_mode: 'interval',
      interval_minutes: 60,
      daily_time: '09:00',
      run_at: 0,
      timezone_offset: 480,
      concurrency: 4,
      timeout_seconds: 60,
      record_to_health: true,
    },
    running: false,
    next_run_at: 0,
    runs: [],
    available_models: ['gemini-2.5-pro', 'gpt-4o', 'gpt-4o-mini'],
    channels: [
      {
        id: 3,
        name: 'Gemini Backup',
        type: 24,
        status: 1,
        models: ['gemini-2.5-pro'],
      },
      {
        id: 1,
        name: 'Primary OpenAI',
        type: 1,
        status: 1,
        test_model: 'gpt-4o-mini',
        models: ['gpt-4o', 'gpt-4o-mini'],
      },
    ],
  }
}

function buildAutoBanPayload(): ChannelHealthAutoBanPayload {
  return {
    config: {
      window: '15m',
      model_auto_ban_enabled: false,
      model_min_requests: 10,
      model_min_errors: 5,
      model_success_rate_threshold: 50,
      model_cooldown_minutes: 30,
      channel_auto_ban_enabled: false,
      channel_min_requests: 20,
      channel_min_errors: 10,
      channel_success_rate_threshold: 40,
      disable_channel_when_all_models_banned: false,
      channel_cooldown_minutes: 0,
      respect_channel_auto_ban: true,
    },
    events: [],
  }
}

function buildSummaryPayload(
  window: ChannelsHealthSummaryPayload['window'] = '24h'
): ChannelsHealthSummaryPayload {
  const channels = [
    {
      channel_id: 3,
      channel_name: 'Gemini Backup',
      channel_type: 24,
      channel_status: 1,
      auto_ban: true,
      disabled_models_count: 0,
      total_models: 2,
      status: 'unhealthy' as const,
      total_requests: 30,
      success_count: 15,
      error_count: 15,
      success_rate: 0.5,
      error_rate: 0.5,
      errors_per_hour: 0.63,
      errors_per_minute: 0.01,
      active_models: 2,
      unhealthy_models: 2,
      degraded_models: 0,
      top_error_code: 'resource_exhausted',
      top_status_code: 429,
      top_error_count: 10,
      last_error_at: 1_766_686_200,
    },
    {
      channel_id: 1,
      channel_name: 'Primary OpenAI',
      channel_type: 1,
      channel_status: 1,
      auto_ban: true,
      disabled_models_count: 0,
      total_models: 3,
      status: 'degraded' as const,
      total_requests: 120,
      success_count: 105,
      error_count: 15,
      success_rate: 0.875,
      error_rate: 0.125,
      errors_per_hour: 0.63,
      errors_per_minute: 0.01,
      active_models: 2,
      unhealthy_models: 1,
      degraded_models: 1,
      top_error_code: 'rate_limit_exceeded',
      top_status_code: 429,
      top_error_count: 10,
      last_error_at: 1_766_686_200,
    },
  ]
  return {
    window,
    channels,
    items: Object.fromEntries(channels.map((c) => [String(c.channel_id), c])),
  }
}

function buildReport(channelId: number): ChannelHealthReport {
  if (channelId === 3) {
    return {
      channel_id: 3,
      channel_name: 'Gemini Backup',
      channel_status: 1,
      auto_ban: true,
      disabled_models_count: 0,
      window: '24h',
      window_seconds: 86400,
      window_start: 1_766_600_000,
      window_end: 1_766_686_400,
      generated_at: 1_766_686_400,
      status: 'unhealthy',
      total_requests: 30,
      success_count: 15,
      error_count: 15,
      success_rate: 0.5,
      error_rate: 0.5,
      errors_per_hour: 0.63,
      errors_per_minute: 0.01,
      avg_latency_ms: 950,
      last_request_at: 1_766_686_300,
      last_error_at: 1_766_686_200,
      total_models: 2,
      active_models: 2,
      healthy_models: 0,
      degraded_models: 0,
      unhealthy_models: 2,
      idle_models: 0,
      error_log_enabled: true,
      has_historical_backfill: false,
      error_codes: [
        {
          key: '429:resource_exhausted',
          status_code: 429,
          error_code: 'resource_exhausted',
          count: 10,
          share: 10 / 15,
          errors_per_hour: 0.42,
          errors_per_minute: 0.01,
          affected_models: 1,
          last_occurred_at: 1_766_686_200,
          sample_message: 'Quota exceeded for Gemini project',
        },
      ],
      timeline: [
        {
          ts: 1_766_600_000,
          total_requests: 30,
          success_count: 15,
          error_count: 15,
          success_rate: 0.5,
        },
      ],
      models: [
        {
          model_name: 'gemini-2.5-pro',
          configured: true,
          disabled: false,
          status: 'unhealthy',
          total_requests: 30,
          success_count: 15,
          error_count: 15,
          success_rate: 0.5,
          error_rate: 0.5,
          errors_per_hour: 0.63,
          errors_per_minute: 0.01,
          avg_latency_ms: 950,
          last_request_at: 1_766_686_300,
          last_error_at: 1_766_686_200,
          error_codes: [
            {
              key: '429:resource_exhausted',
              status_code: 429,
              error_code: 'resource_exhausted',
              count: 10,
              share: 10 / 15,
              errors_per_hour: 0.42,
              errors_per_minute: 0.01,
              last_occurred_at: 1_766_686_200,
              sample_message: 'Quota exceeded for Gemini project',
            },
          ],
          timeline: [],
        },
      ],
    }
  }

  return {
    channel_id: 1,
    channel_name: 'Primary OpenAI',
    channel_status: 1,
    auto_ban: true,
    disabled_models_count: 0,
    window: '24h',
    window_seconds: 86400,
    window_start: 1_766_600_000,
    window_end: 1_766_686_400,
    generated_at: 1_766_686_400,
    status: 'degraded',
    total_requests: 120,
    success_count: 105,
    error_count: 15,
    success_rate: 0.875,
    error_rate: 0.125,
    errors_per_hour: 0.63,
    errors_per_minute: 0.01,
    avg_latency_ms: 820,
    last_request_at: 1_766_686_300,
    last_error_at: 1_766_686_200,
    total_models: 2,
    active_models: 2,
    healthy_models: 0,
    degraded_models: 1,
    unhealthy_models: 1,
    idle_models: 0,
    error_log_enabled: false,
    has_historical_backfill: true,
    error_codes: [
      {
        key: '429:rate_limit_exceeded',
        status_code: 429,
        error_code: 'rate_limit_exceeded',
        count: 10,
        share: 10 / 15,
        errors_per_hour: 0.42,
        errors_per_minute: 0.01,
        affected_models: 1,
        last_occurred_at: 1_766_686_200,
        sample_message: 'Upstream rate limit reached',
      },
      {
        key: '503:overloaded_error',
        status_code: 503,
        error_code: 'overloaded_error',
        count: 5,
        share: 5 / 15,
        errors_per_hour: 0.21,
        errors_per_minute: 0,
        affected_models: 1,
        last_occurred_at: 1_766_685_000,
        sample_message: 'Service temporarily overloaded',
      },
    ],
    timeline: [
      {
        ts: 1_766_600_000,
        total_requests: 120,
        success_count: 105,
        error_count: 15,
        success_rate: 0.875,
      },
    ],
    models: [
      {
        model_name: 'gpt-4o-mini',
        configured: true,
        disabled: false,
        status: 'unhealthy',
        total_requests: 20,
        success_count: 15,
        error_count: 5,
        success_rate: 0.75,
        error_rate: 0.25,
        errors_per_hour: 0.21,
        errors_per_minute: 0,
        avg_latency_ms: 910,
        last_request_at: 1_766_686_100,
        last_error_at: 1_766_685_000,
        error_codes: [
          {
            key: '503:overloaded_error',
            status_code: 503,
            error_code: 'overloaded_error',
            count: 5,
            share: 1,
            errors_per_hour: 0.21,
            errors_per_minute: 0,
            last_occurred_at: 1_766_685_000,
            sample_message: 'Service temporarily overloaded',
          },
        ],
        timeline: [],
      },
      {
        model_name: 'gpt-4o',
        configured: true,
        disabled: false,
        status: 'degraded',
        total_requests: 100,
        success_count: 90,
        error_count: 10,
        success_rate: 0.9,
        error_rate: 0.1,
        errors_per_hour: 0.42,
        errors_per_minute: 0.01,
        avg_latency_ms: 800,
        last_request_at: 1_766_686_300,
        last_error_at: 1_766_686_200,
        error_codes: [
          {
            key: '429:rate_limit_exceeded',
            status_code: 429,
            error_code: 'rate_limit_exceeded',
            count: 10,
            share: 1,
            errors_per_hour: 0.42,
            errors_per_minute: 0.01,
            last_occurred_at: 1_766_686_200,
            sample_message: 'Upstream rate limit reached',
          },
        ],
        timeline: [],
      },
    ],
  }
}

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

describe('ChannelHealthPage', () => {
  test('shows fleet summary, selects most severe channel, switches channels, filters by error code, expands model errors, and switches windows', async () => {
    const getSpy = vi.spyOn(api, 'get').mockImplementation(async (url, cfg) => {
      if (url === '/api/channel/health/summary') {
        const win =
          ((cfg?.params as { window?: string })
            ?.window as ChannelsHealthSummaryPayload['window']) ?? '24h'
        return { data: { success: true, data: buildSummaryPayload(win) } }
      }
      if (url === '/api/channel/health/auto-ban') {
        return { data: { success: true, data: buildAutoBanPayload() } }
      }
      if (url === '/api/channel/health/text-test') {
        return { data: { success: true, data: buildTextTestPayload() } }
      }
      if (url === '/api/channel/3/health') {
        return { data: { success: true, data: buildReport(3) } }
      }
      if (url === '/api/channel/1/health') {
        return { data: { success: true, data: buildReport(1) } }
      }
      throw new Error(`Unexpected GET ${url}`)
    })

    const user = userEvent.setup()

    render(
      <QueryClientProvider client={new QueryClient()}>
        <ChannelHealthPage />
      </QueryClientProvider>
    )

    // Defaults to first (unhealthy) channel and displays fleet summary
    expect(await screen.findByText('gemini-2.5-pro')).toBeVisible()
    expect(screen.getByText('120/150')).toBeVisible()

    // Switch to Primary OpenAI channel via selector card
    const primaryCard = screen.getByRole('button', { name: /Primary OpenAI/i })
    await user.click(primaryCard)
    expect(await screen.findByText('gpt-4o-mini')).toBeVisible()
    expect(screen.getByText('gpt-4o')).toBeVisible()
    expect(primaryCard).toHaveAttribute('aria-current', 'true')

    // Click 429 error code stat to filter models
    const rateLimitStat = screen.getByRole('button', {
      name: /429 · rate_limit_exceeded.*Upstream rate limit reached/i,
    })
    await user.click(rateLimitStat)
    expect(rateLimitStat).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByText('gpt-4o')).toBeVisible()
    expect(screen.queryByText('gpt-4o-mini')).not.toBeInTheDocument()

    // Expand model error breakdown row
    const expandButton = screen.getByRole('button', {
      name: 'Toggle error details',
    })
    await user.click(expandButton)
    expect(expandButton).toHaveAttribute('aria-expanded', 'true')
    expect(screen.getByText(/Error Code Breakdown/)).toBeVisible()

    // Switch time window to Last 1h and verify summary + detail refetch
    await user.click(screen.getByRole('button', { name: 'Last 1h' }))
    await vi.waitFor(() =>
      expect(getSpy).toHaveBeenCalledWith(
        '/api/channel/health/summary',
        expect.objectContaining({ params: { window: '1h' } })
      )
    )
    expect(await screen.findByText('gpt-4o-mini')).toBeVisible()

    // Switch time window to Today and verify tz_offset is passed
    await user.click(screen.getByRole('button', { name: 'Today' }))
    await vi.waitFor(() =>
      expect(getSpy).toHaveBeenCalledWith(
        '/api/channel/health/summary',
        expect.objectContaining({
          params: expect.objectContaining({
            window: 'today',
            tz_offset: expect.any(String),
          }),
        })
      )
    )
  })

  test('supports configuring auto-ban policy, previewing matches, and banning a model directly', async () => {
    vi.spyOn(api, 'get').mockImplementation(async (url) => {
      if (url === '/api/channel/health/summary') {
        return { data: { success: true, data: buildSummaryPayload('24h') } }
      }
      if (url === '/api/channel/health/auto-ban') {
        return { data: { success: true, data: buildAutoBanPayload() } }
      }
      if (url === '/api/channel/health/text-test') {
        return { data: { success: true, data: buildTextTestPayload() } }
      }
      if (url === '/api/channel/3/health') {
        return { data: { success: true, data: buildReport(3) } }
      }
      throw new Error(`Unexpected GET ${url}`)
    })
    const putSpy = vi.spyOn(api, 'put').mockResolvedValue({
      data: { success: true, data: buildAutoBanPayload() },
    })
    const postSpy = vi.spyOn(api, 'post').mockImplementation(async (url) => {
      if (url === '/api/channel/health/auto-ban/evaluate') {
        return {
          data: {
            success: true,
            data: {
              dry_run: true,
              window: '15m',
              evaluated_at: 1_766_686_400,
              checked_channels: 2,
              banned_models: [
                {
                  scope: 'model',
                  channel_id: 3,
                  channel_name: 'Gemini Backup',
                  model_name: 'gemini-2.5-pro',
                  total_requests: 30,
                  success_count: 15,
                  error_count: 15,
                  success_rate: 0.5,
                  reason: 'Health auto-ban match',
                  applied: false,
                },
              ],
              banned_channels: [],
            },
          },
        }
      }
      if (url === '/api/channel/3/health/models/status') {
        return { data: { success: true, data: { changed: true } } }
      }
      throw new Error(`Unexpected POST ${url}`)
    })

    const user = userEvent.setup()

    render(
      <QueryClientProvider client={new QueryClient()}>
        <ChannelHealthPage />
      </QueryClientProvider>
    )

    expect(await screen.findByText('gemini-2.5-pro')).toBeVisible()

    // Click direct model Ban button
    await user.click(screen.getByRole('button', { name: 'Ban' }))
    await vi.waitFor(() =>
      expect(postSpy).toHaveBeenCalledWith(
        '/api/channel/3/health/models/status',
        { model: 'gemini-2.5-pro', disabled: true },
        expect.anything()
      )
    )

    // Open Auto-Ban policy dialog, enable Model Auto-Ban, preview matches, then save
    await user.click(screen.getByRole('button', { name: 'Auto-Ban' }))
    expect(await screen.findByText('Health Auto-Ban Policy')).toBeVisible()

    await user.click(screen.getByRole('switch', { name: 'Model Auto-Ban' }))
    await user.click(screen.getByRole('button', { name: 'Preview Matches' }))
    expect(await screen.findByText('Preview Results')).toBeVisible()

    await user.click(screen.getByRole('button', { name: 'Save Policy' }))
    await vi.waitFor(() =>
      expect(putSpy).toHaveBeenCalledWith(
        '/api/channel/health/auto-ban',
        expect.objectContaining({ model_auto_ban_enabled: true }),
        expect.anything()
      )
    )
  })

  test('supports configuring scheduled text test (prompt, schedule mode, save, and immediate run)', async () => {
    const initialTextTest = buildTextTestPayload()
    vi.spyOn(api, 'get').mockImplementation(async (url) => {
      if (url === '/api/channel/health/summary') {
        return { data: { success: true, data: buildSummaryPayload('24h') } }
      }
      if (url === '/api/channel/health/auto-ban') {
        return { data: { success: true, data: buildAutoBanPayload() } }
      }
      if (url === '/api/channel/health/text-test') {
        return { data: { success: true, data: initialTextTest } }
      }
      if (url === '/api/channel/3/health') {
        return { data: { success: true, data: buildReport(3) } }
      }
      throw new Error(`Unexpected GET ${url}`)
    })
    const putSpy = vi.spyOn(api, 'put').mockImplementation(async (url, body) => {
      if (url === '/api/channel/health/text-test') {
        return {
          data: {
            success: true,
            data: {
              ...initialTextTest,
              config: body,
            },
          },
        }
      }
      throw new Error(`Unexpected PUT ${url}`)
    })
    const postSpy = vi.spyOn(api, 'post').mockImplementation(async (url) => {
      if (url === '/api/channel/health/text-test/run') {
        const run = {
          id: 'tt_1',
          trigger: 'manual',
          prompt:
            'Which number is larger: 9.11 or 9.9? Reply with only the larger number.',
          reasoning_effort: 'high',
          expected_answer: '9.9',
          match_mode: 'contains',
          started_at: 1_766_686_400,
          finished_at: 1_766_686_401,
          duration_ms: 210,
          total: 2,
          succeeded: 2,
          failed: 0,
          mismatched: 0,
          items: [
            {
              channel_id: 1,
              channel_name: 'Primary OpenAI',
              channel_type: 1,
              model_name: 'gpt-4o-mini',
              success: true,
              answer_matched: true,
              latency_ms: 190,
              prompt_tokens: 20,
              completion_tokens: 45,
              reasoning_tokens: 32,
              reasoning_effort: 'high',
              reply_preview: '9.9',
              reasoning_preview: '0.9 is greater than 0.11',
              status_code: 200,
              tested_at: 1_766_686_401,
            },
          ],
        }
        return {
          data: {
            success: true,
            data: {
              ...initialTextTest,
              run,
              runs: [run],
            },
          },
        }
      }
      throw new Error(`Unexpected POST ${url}`)
    })

    const user = userEvent.setup()

    render(
      <QueryClientProvider client={new QueryClient()}>
        <ChannelHealthPage />
      </QueryClientProvider>
    )

    expect(await screen.findByText('gemini-2.5-pro')).toBeVisible()

    await user.click(screen.getByRole('button', { name: 'Scheduled Test' }))
    expect(
      await screen.findByText('Scheduled Model Intelligence Test')
    ).toBeVisible()

    // Select IQ preset (auto-fills prompt, expected answer & reasoning effort)
    await user.click(screen.getByRole('button', { name: 'Decimal Compare' }))

    // Switch to Thinking & Params tab and choose High reasoning effort
    await user.click(screen.getByRole('tab', { name: /Thinking & Params/i }))
    await user.click(screen.getByRole('button', { name: 'High' }))

    // Switch to Models & Schedule tab and configure Daily Time 08:00
    await user.click(screen.getByRole('tab', { name: /Models & Schedule/i }))
    await user.click(screen.getByRole('button', { name: 'Daily Time' }))
    await user.click(screen.getByRole('button', { name: '08:00' }))
    await user.click(
      screen.getByRole('switch', { name: 'Enable Scheduled Text Test' })
    )

    await user.click(screen.getByRole('button', { name: 'Save Schedule' }))
    await vi.waitFor(() =>
      expect(putSpy).toHaveBeenCalledWith(
        '/api/channel/health/text-test',
        expect.objectContaining({
          enabled: true,
          expected_answer: '9.9',
          reasoning_effort: 'high',
          schedule_mode: 'daily',
          daily_time: '08:00',
        }),
        expect.anything()
      )
    )

    // Trigger immediate test and verify Run History switches to show thinking preview & matched verdict
    await user.click(screen.getByRole('button', { name: 'Run Test Now' }))
    await vi.waitFor(() =>
      expect(postSpy).toHaveBeenCalledWith(
        '/api/channel/health/text-test/run',
        expect.anything(),
        expect.anything()
      )
    )
    expect(await screen.findByText('0.9 is greater than 0.11')).toBeVisible()
    expect(screen.getByText('Answer Matched')).toBeVisible()
  })

  test('shows error state with retry when overview fails', async () => {
    vi.spyOn(api, 'get').mockImplementation(async (url) => {
      if (url === '/api/channel/health/auto-ban') {
        return { data: { success: true, data: buildAutoBanPayload() } }
      }
      if (url === '/api/channel/health/text-test') {
        return { data: { success: true, data: buildTextTestPayload() } }
      }
      throw new Error('Backend unreachable')
    })

    render(
      <QueryClientProvider client={new QueryClient()}>
        <ChannelHealthPage />
      </QueryClientProvider>
    )

    expect(
      await screen.findByText('Failed to load channel health')
    ).toBeVisible()
    expect(screen.getByRole('button', { name: 'Retry' })).toBeVisible()
  })
})
