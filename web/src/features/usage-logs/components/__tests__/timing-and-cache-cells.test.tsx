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
import { render, screen } from '@testing-library/react'
import { describe, expect, test } from 'vitest'

import { CacheHitRateCell } from '../cache-hit-rate-cell'
import { TimingMetricsCell } from '../timing-metrics-cell'

describe('CacheHitRateCell', () => {
  test('renders dash placeholder when total input tokens are zero', () => {
    render(<CacheHitRateCell promptTokens={0} other={{}} />)

    expect(screen.getByText('-')).toBeVisible()
    expect(
      document.querySelector('[data-slot="cache-hit-rate-fill"]')
    ).toBeNull()
  })

  test('renders inline proportional fill bar for cache hits', () => {
    render(
      <CacheHitRateCell promptTokens={10000} other={{ cache_tokens: 8000 }} />
    )

    const percent = screen.getByText('80%')
    expect(percent).toBeVisible()
    expect(percent).not.toHaveClass('z-10')
    expect(percent.parentElement).toHaveClass('isolate')
    const fill = document.querySelector('[data-slot="cache-hit-rate-fill"]')
    expect(fill).not.toBeNull()
    expect(fill).toHaveStyle({ width: '80%' })
  })

  test('renders plain muted 0% without fill container when hit rate is zero', () => {
    render(<CacheHitRateCell promptTokens={2000} other={{}} />)

    expect(screen.getByText('0%')).toBeVisible()
    expect(
      document.querySelector('[data-slot="cache-hit-rate-fill"]')
    ).toBeNull()
  })

  test('renders compact mobile fill badge with label and percentage', () => {
    render(
      <CacheHitRateCell
        compact
        promptTokens={10000}
        other={{ cache_tokens: 6500 }}
      />
    )

    expect(screen.getByText('Cache Hit Rate')).toBeVisible()
    expect(screen.getByText('65%')).toBeVisible()
    expect(
      document.querySelector('[data-slot="cache-hit-rate-fill"]')
    ).toHaveStyle({ width: '65%' })
  })
})

describe('TimingMetricsCell', () => {
  test('renders split duration and first-token segments with 4-tier speed classification', () => {
    render(
      <TimingMetricsCell
        useTimeSec={10}
        completionTokens={500}
        frtMs={2000}
        isStream
      />
    )

    expect(screen.getByText('10.0s')).toBeVisible()
    expect(screen.getByText('2.0s')).toBeVisible()
    expect(
      document.querySelector('[data-slot="timing-duration-segment"]')
    ).toHaveAttribute('data-tier', 'good')
    expect(
      document.querySelector('[data-slot="timing-frt-segment"]')
    ).toHaveAttribute('data-tier', 'good')
  })

  test('classifies fast streaming latency as excellent emerald tier', () => {
    render(
      <TimingMetricsCell
        useTimeSec={2}
        completionTokens={260}
        frtMs={400}
        isStream
      />
    )

    expect(
      document.querySelector('[data-slot="timing-duration-segment"]')
    ).toHaveAttribute('data-tier', 'excellent')
    expect(
      document.querySelector('[data-slot="timing-frt-segment"]')
    ).toHaveAttribute('data-tier', 'excellent')
  })

  test('omits first-token segment when streaming log has no FRT', () => {
    render(<TimingMetricsCell useTimeSec={2} completionTokens={0} isStream />)

    expect(screen.getByText('2.0s')).toBeVisible()
    expect(
      document.querySelector('[data-slot="timing-frt-segment"]')
    ).toBeNull()
    expect(screen.queryByText('N/A')).not.toBeInTheDocument()
  })

  test('omits first-token segment for non-streaming requests', () => {
    render(
      <TimingMetricsCell
        useTimeSec={1}
        completionTokens={140}
        isStream={false}
      />
    )

    expect(screen.getByText('1.0s')).toBeVisible()
    expect(
      document.querySelector('[data-slot="timing-frt-segment"]')
    ).toBeNull()
  })
})
