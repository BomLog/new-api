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
  createMemoryHistory,
  createRootRoute,
  createRouter,
  RouterProvider,
} from '@tanstack/react-router'
import { cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, test, vi } from 'vitest'

import { DirectionProvider } from '@/context/direction-provider'
import { PublicStatusPage } from '@/features/status/status-page'
import { api } from '@/lib/api'

import { ChannelHealthPage } from '../../channel-health-page'
import { ModelIqPage } from '../../model-iq-page'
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
      groups: [],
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
    available_groups: ['default', 'gemini-backup', 'vip'],
    channels: [
      {
        id: 3,
        type: 24,
        status: 1,
        groups: ['gemini-backup'],
        models: ['gemini-2.5-pro'],
      },
      {
        id: 1,
        type: 1,
        status: 1,
        groups: ['default', 'vip'],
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
      groups: ['gemini-backup'],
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
      avg_latency_ms: 1850,
      active_models: 2,
      unhealthy_models: 2,
      degraded_models: 0,
      top_error_code: 'resource_exhausted',
      top_status_code: 429,
      top_error_count: 10,
      last_error_at: 1_766_686_200,
      timeline: [
        {
          ts: 1_766_600_000,
          total_requests: 15,
          success_count: 10,
          error_count: 5,
          success_rate: 10 / 15,
        },
        {
          ts: 1_766_643_200,
          total_requests: 15,
          success_count: 5,
          error_count: 10,
          success_rate: 5 / 15,
        },
      ],
    },
    {
      channel_id: 1,
      channel_name: 'Primary OpenAI',
      channel_type: 1,
      channel_status: 1,
      groups: ['default', 'vip'],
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
      avg_latency_ms: 420,
      active_models: 2,
      unhealthy_models: 1,
      degraded_models: 1,
      top_error_code: 'rate_limit_exceeded',
      top_status_code: 429,
      top_error_count: 10,
      last_error_at: 1_766_686_200,
      timeline: [
        {
          ts: 1_766_600_000,
          total_requests: 60,
          success_count: 55,
          error_count: 5,
          success_rate: 55 / 60,
        },
        {
          ts: 1_766_643_200,
          total_requests: 60,
          success_count: 50,
          error_count: 10,
          success_rate: 50 / 60,
        },
      ],
    },
  ]
  return {
    window,
    window_start: 1_766_600_000,
    window_end: 1_766_686_400,
    window_seconds: 86400,
    bucket_seconds: 3600,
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

  test('renders standalone Model IQ Studio with complex suites, custom case editor, leaderboard, and thinking traces', async () => {
    const initialTextTest = buildTextTestPayload()
    vi.spyOn(api, 'get').mockImplementation(async (url) => {
      if (url === '/api/channel/health/text-test') {
        return { data: { success: true, data: initialTextTest } }
      }
      throw new Error(`Unexpected GET ${url}`)
    })
    const putSpy = vi
      .spyOn(api, 'put')
      .mockImplementation(async (url, body) => {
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
          id: 'tt_iq_1',
          trigger: 'manual',
          prompt: '7^2025 mod 13',
          case_count: 2,
          score: 66.7,
          suspected_degrades: 1,
          reasoning_effort: 'high',
          started_at: 1_766_686_400,
          finished_at: 1_766_686_402,
          duration_ms: 420,
          total: 2,
          succeeded: 1,
          failed: 1,
          mismatched: 1,
          scoreboard: [
            {
              channel_id: 1,
              channel_groups: ['default', 'vip'],
              channel_type: 1,
              model_name: 'gpt-4o-mini',
              total_cases: 2,
              passed_cases: 1,
              failed_cases: 1,
              mismatched_cases: 1,
              score: 50,
              earned_weight: 10,
              total_weight: 20,
              avg_latency_ms: 210,
              avg_reasoning_tokens: 45,
              total_tokens: 130,
              suspected_degrade: true,
              category_scores: { math: 0, code: 100 },
            },
          ],
          items: [
            {
              channel_id: 1,
              channel_name: 'Primary OpenAI',
              channel_groups: ['default', 'vip'],
              channel_type: 1,
              model_name: 'gpt-4o-mini',
              case_id: 'math_modular_power',
              case_title: 'Fermat Modular Exponentiation',
              case_category: 'math',
              case_difficulty: 'extreme',
              case_weight: 20,
              expected_answer: '8',
              success: false,
              answer_matched: false,
              latency_ms: 210,
              prompt_tokens: 20,
              completion_tokens: 45,
              reasoning_tokens: 45,
              reasoning_effort: 'high',
              reply_preview: '7',
              reasoning_preview: '7^12 = 1 mod 13 so guessing 7',
              status_code: 0,
              error_code: 'iq_answer_mismatch',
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
        <ModelIqPage />
      </QueryClientProvider>
    )

    // Defaults to IQ Suite tab with 6-Dim Anti-Downgrade Suite loaded
    expect(await screen.findByText('Question Bank Library')).toBeVisible()
    expect(screen.getByText('Knights & Knaves 3-Agent Deduction')).toBeVisible()

    // Load 12-question Hardcore Stress Suite and add a custom question
    await user.click(
      screen.getByRole('button', {
        name: /Full Hardcore Stress Suite \(12Q\)/i,
      })
    )
    expect(screen.getByText('Bitwise XOR & Branching Recursion')).toBeVisible()

    await user.click(
      screen.getByRole('button', { name: 'Add Custom Question' })
    )
    expect(screen.getByDisplayValue('Custom IQ Case #13')).toBeVisible()

    // Save Suite & Schedule
    await user.click(
      screen.getByRole('button', { name: 'Save Suite & Schedule' })
    )
    await vi.waitFor(() =>
      expect(putSpy).toHaveBeenCalledWith(
        '/api/channel/health/text-test',
        expect.objectContaining({
          cases: expect.arrayContaining([
            expect.objectContaining({ id: 'logic_knights_knaves' }),
          ]),
        }),
        expect.anything()
      )
    )

    // Run evaluation and inspect Leaderboard + Thinking Trace (strictly group badges, NO channel name)
    await user.click(screen.getByRole('button', { name: 'Run Evaluation Now' }))
    await vi.waitFor(() =>
      expect(postSpy).toHaveBeenCalledWith(
        '/api/channel/health/text-test/run',
        expect.anything(),
        expect.anything()
      )
    )
    expect(
      await screen.findByText('Group × Model IQ Leaderboard')
    ).toBeVisible()
    expect(screen.getByText('Suspected Downgrade')).toBeVisible()
    expect(screen.getByText('7^12 = 1 mod 13 so guessing 7')).toBeVisible()
    expect(screen.getAllByText('default').length).toBeGreaterThan(0)
    expect(screen.getAllByText('vip').length).toBeGreaterThan(0)
    expect(screen.queryByText('Primary OpenAI')).not.toBeInTheDocument()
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

  test('progressively caps large model lists at 50 rows with show-all toggle', async () => {
    const manyModels = Array.from({ length: 65 }, (_, idx) => ({
      model_name: `model-${String(idx + 1).padStart(2, '0')}`,
      configured: true,
      disabled: false,
      status: 'healthy' as const,
      total_requests: 10,
      success_count: 10,
      error_count: 0,
      success_rate: 1,
      error_rate: 0,
      errors_per_hour: 0,
      errors_per_minute: 0,
      avg_latency_ms: 200,
      last_request_at: 1_766_686_300,
      last_error_at: 0,
      error_codes: [],
      timeline: [],
    }))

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
        return {
          data: {
            success: true,
            data: {
              ...buildReport(3),
              total_models: manyModels.length,
              active_models: manyModels.length,
              models: manyModels,
            },
          },
        }
      }
      throw new Error(`Unexpected GET ${url}`)
    })

    const user = userEvent.setup()
    render(
      <QueryClientProvider client={new QueryClient()}>
        <ChannelHealthPage />
      </QueryClientProvider>
    )

    expect(await screen.findByText('model-01')).toBeVisible()
    expect(screen.queryByText('model-65')).not.toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Show all (65)' }))
    expect(screen.getByText('model-65')).toBeVisible()

    await user.click(screen.getByRole('button', { name: 'Show less' }))
    expect(screen.queryByText('model-65')).not.toBeInTheDocument()
  })

  test('renders pulse matrix, group rollup, heatmap, and auto-groups large channel fleets', async () => {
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

    expect(await screen.findByText('Health Pulse')).toBeVisible()
    expect(screen.getByText('Poor')).toBeVisible()
    expect(screen.getByText('Good')).toBeVisible()
    expect(screen.getByText('1.85 s')).toBeVisible()
    expect(screen.getByText('420 ms')).toBeVisible()
    expect(screen.getByText(/Top Fleet Errors/)).toBeVisible()

    // Switch to Group Rollup view and expand a group row
    await user.click(screen.getByRole('button', { name: 'Group Rollup' }))
    expect(screen.getByText('By Group')).toBeVisible()
    const geminiGroupRow = screen.getByRole('button', {
      name: /gemini-backup/i,
    })
    await user.click(geminiGroupRow)
    expect(
      screen.getByRole('button', { name: 'Open in Heatmap' })
    ).toBeVisible()

    // Switch to Heatmap view and toggle Flat Grid
    await user.click(screen.getByRole('button', { name: 'Heatmap' }))
    expect(screen.getByText('Grouped by Group')).toBeVisible()
    await user.click(screen.getByRole('button', { name: 'Flat Grid' }))
    expect(
      screen.getByRole('button', { name: /Primary OpenAI \(#1\)/i })
    ).toBeVisible()

    // Switch back to Matrix view
    await user.click(screen.getByRole('button', { name: 'Matrix view' }))
    expect(screen.getByText('Health Pulse')).toBeVisible()
  })

  test('auto-defaults to Group Rollup for large fleets (120 channels) with issues-only triage and heatmap mapping', async () => {
    const groupNames = [
      'openai-prod',
      'claude-pro',
      'gemini-fast',
      'deepseek-pool',
      'vip-direct',
      'backup-pool',
    ]
    const largeChannels = Array.from({ length: 120 }, (_, idx) => {
      const id = idx + 1
      const group = groupNames[idx % groupNames.length]
      let status: 'unhealthy' | 'degraded' | 'healthy' | 'idle' = 'healthy'
      let total = 100
      let ok = 99
      let err = 1
      if (idx < 6) {
        status = 'unhealthy'
        ok = 40
        err = 60
      } else if (idx < 18) {
        status = 'degraded'
        ok = 88
        err = 12
      } else if (idx >= 100) {
        status = 'idle'
        total = 0
        ok = 0
        err = 0
      }
      return {
        channel_id: id,
        channel_name: `Node-${id}`,
        channel_type: 1,
        channel_status: 1,
        groups: [group],
        auto_ban: true,
        disabled_models_count: 0,
        total_models: 3,
        status,
        total_requests: total,
        success_count: ok,
        error_count: err,
        success_rate: total > 0 ? ok / total : 0,
        error_rate: total > 0 ? err / total : 0,
        errors_per_hour: err / 24,
        errors_per_minute: 0,
        avg_latency_ms: total > 0 ? 500 + (idx % 5) * 300 : 0,
        active_models: total > 0 ? 3 : 0,
        unhealthy_models: status === 'unhealthy' ? 2 : 0,
        degraded_models: status === 'degraded' ? 1 : 0,
        top_error_code: err > 0 ? 'rate_limit_exceeded' : undefined,
        top_status_code: err > 0 ? 429 : undefined,
        top_error_count: err,
        last_error_at: err > 0 ? 1_766_686_200 : 0,
      }
    })

    vi.spyOn(api, 'get').mockImplementation(async (url) => {
      if (url === '/api/channel/health/summary') {
        return {
          data: {
            success: true,
            data: {
              window: '24h',
              window_start: 1_766_600_000,
              window_end: 1_766_686_400,
              channels: largeChannels,
            },
          },
        }
      }
      if (url === '/api/channel/health/auto-ban') {
        return { data: { success: true, data: buildAutoBanPayload() } }
      }
      if (url === '/api/channel/health/text-test') {
        return { data: { success: true, data: buildTextTestPayload() } }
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

    // Large fleet defaults directly to Group Rollup with 6 clusters
    expect(await screen.findByText('6 clusters · 120 channels')).toBeVisible()

    // One-click Issues Only filters down to 18 problematic channels
    await user.click(screen.getByRole('button', { name: /Issues Only/i }))
    expect(screen.getByText('Showing 18 of 120 channels')).toBeVisible()

    // Switch to Heatmap and verify all 18 issue channels are mapped
    await user.click(screen.getByRole('button', { name: 'Heatmap' }))
    expect(screen.getByText('18 channels mapped')).toBeVisible()
  })

  test('renders standalone Public Status Page with commercial uptime bars and zero-traffic default healthy groups', async () => {
    vi.spyOn(api, 'get').mockImplementation(async (url) => {
      if (url === '/api/channel/health/groups') {
        return {
          data: {
            success: true,
            data: {
              window: '24h',
              window_start: 1_766_600_000,
              window_end: 1_766_686_400,
              window_seconds: 86400,
              bucket_seconds: 3600,
              generated_at: 1_766_686_400,
              overall_status: 'degraded',
              overall_success_rate: 0.92,
              overall_success_rate_percent: 92,
              overall_avg_latency_ms: 420,
              total_groups: 2,
              healthy_groups: 1,
              degraded_groups: 1,
              unhealthy_groups: 0,
              overall_timeline: [
                {
                  ts: 1_766_682_800,
                  status: 'degraded',
                  success_rate: 0.92,
                  success_rate_percent: 92,
                },
              ],
              groups: [
                {
                  group: 'vip',
                  description: 'VIP Priority Pool',
                  status: 'degraded',
                  success_rate: 0.92,
                  success_rate_percent: 92,
                  avg_latency_ms: 420,
                  timeline: [
                    {
                      ts: 1_766_682_800,
                      status: 'degraded',
                      success_rate: 0.92,
                      success_rate_percent: 92,
                    },
                  ],
                },
                {
                  group: 'idle-pool',
                  status: 'healthy',
                  success_rate: 1,
                  success_rate_percent: 100,
                  avg_latency_ms: 0,
                  timeline: [
                    {
                      ts: 1_766_682_800,
                      status: 'healthy',
                      success_rate: 1,
                      success_rate_percent: 100,
                    },
                  ],
                },
              ],
            },
          },
        }
      }
      throw new Error(`Unexpected GET ${url}`)
    })

    const user = userEvent.setup()
    const rootRoute = createRootRoute({
      component: () => <PublicStatusPage />,
    })
    const testRouter = createRouter({
      routeTree: rootRoute,
      history: createMemoryHistory({ initialEntries: ['/status'] }),
    })
    render(
      <QueryClientProvider client={new QueryClient()}>
        <DirectionProvider>
          <RouterProvider router={testRouter} />
        </DirectionProvider>
      </QueryClientProvider>
    )

    expect(await screen.findByText('Partial Service Degradation')).toBeVisible()
    expect(screen.getByText('VIP Priority Pool')).toBeVisible()
    expect(screen.getByText('idle-pool')).toBeVisible()
    expect(
      screen.queryByText('No Traffic · Default OK')
    ).not.toBeInTheDocument()
    expect(screen.queryByText('Requests Observed')).not.toBeInTheDocument()
    expect(screen.getByText('100%')).toBeVisible()
    expect(screen.getByText('Public Status JSON API')).toBeVisible()

    // Filter to affected groups hides operational idle-pool
    await user.click(
      screen.getByRole('button', { name: /Filter Affected Groups/i })
    )
    expect(screen.queryByText('idle-pool')).not.toBeInTheDocument()
    expect(screen.getByText('VIP Priority Pool')).toBeVisible()
  })

  test('supports creating, switching, saving, and deleting custom IQ question banks', async () => {
    let currentPayload = buildTextTestPayload()
    vi.spyOn(api, 'get').mockImplementation(async (url) => {
      if (url === '/api/channel/health/text-test') {
        return { data: { success: true, data: currentPayload } }
      }
      throw new Error(`Unexpected GET ${url}`)
    })
    const putSpy = vi
      .spyOn(api, 'put')
      .mockImplementation(async (_url, body) => {
        const cfg = body as ChannelHealthTextTestPayload['config']
        currentPayload = { ...currentPayload, config: cfg }
        return {
          data: {
            success: true,
            data: currentPayload,
          },
        }
      })

    const user = userEvent.setup()
    render(
      <QueryClientProvider client={new QueryClient()}>
        <ModelIqPage />
      </QueryClientProvider>
    )

    // Open New Question Bank modal and create a custom bank
    await user.click(
      await screen.findByRole('button', { name: /New Question Bank/i })
    )
    const nameInput = await screen.findByLabelText('Question Bank Name')
    await user.type(nameInput, 'Coding Anti-Downgrade Bank')
    await user.click(screen.getByRole('button', { name: 'Create Bank' }))

    // New custom bank appears and becomes active
    expect(
      (await screen.findAllByText('Coding Anti-Downgrade Bank')).length
    ).toBeGreaterThanOrEqual(1)

    // Save sends active_suite_id and suites array to backend
    await user.click(
      screen.getByRole('button', { name: /Save Suite & Schedule/i })
    )
    expect(putSpy).toHaveBeenCalledTimes(1)
    const savedCfg = putSpy.mock.calls[0]?.[1] as {
      active_suite_id?: string
      suites?: Array<{ id: string; name: string }>
    }
    expect(savedCfg.suites).toHaveLength(1)
    expect(savedCfg.suites?.[0]?.name).toBe('Coding Anti-Downgrade Bank')
    expect(savedCfg.active_suite_id).toBe(savedCfg.suites?.[0]?.id)

    // Delete the custom bank via confirmation dialog
    await user.click(
      screen.getByRole('button', { name: 'Delete Question Bank' })
    )
    await user.click(screen.getByRole('button', { name: 'Delete' }))
    expect(
      screen.queryByText('Coding Anti-Downgrade Bank')
    ).not.toBeInTheDocument()
  })
})
