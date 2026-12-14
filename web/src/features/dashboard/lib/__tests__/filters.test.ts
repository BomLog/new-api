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
import { afterEach, describe, expect, test } from 'vitest'

import {
  DEFAULT_DASHBOARD_CHART_PREFERENCES,
  TODAY_RANGE_DAYS,
} from '@/features/dashboard/constants'

import {
  buildDefaultDashboardFilters,
  detectQuickRangeDays,
  getPresetDateRange,
  getSavedChartPreferences,
  granularityForRangeDays,
  saveChartPreferences,
} from '../filters'

afterEach(() => {
  localStorage.clear()
})

describe('dashboard today time range preset', () => {
  test('computes Today range from local midnight to the current moment', () => {
    const now = new Date(2026, 11, 14, 19, 45, 30, 500)
    const { start, end } = getPresetDateRange(TODAY_RANGE_DAYS, now)

    expect(start).toEqual(new Date(2026, 11, 14, 0, 0, 0, 0))
    expect(end).toEqual(now)
    expect(granularityForRangeDays(TODAY_RANGE_DAYS)).toBe('hour')
  })

  test('detects Today even late in the day without confusing it with 1 Day', () => {
    const lateEvening = new Date(2026, 11, 14, 23, 50, 0, 0)
    const todayRange = getPresetDateRange(TODAY_RANGE_DAYS, lateEvening)
    const rollingOneDay = getPresetDateRange(1, lateEvening)

    expect(
      detectQuickRangeDays(
        {
          start_timestamp: todayRange.start,
          end_timestamp: todayRange.end,
        },
        lateEvening
      )
    ).toBe(TODAY_RANGE_DAYS)

    expect(
      detectQuickRangeDays(
        {
          start_timestamp: rollingOneDay.start,
          end_timestamp: rollingOneDay.end,
        },
        lateEvening
      )
    ).toBe(1)
  })

  test('does not misclassify a past single day or partial custom range as Today', () => {
    const now = new Date(2026, 11, 14, 15, 0, 0, 0)

    expect(
      detectQuickRangeDays(
        {
          start_timestamp: new Date(2026, 11, 13, 0, 0, 0, 0),
          end_timestamp: new Date(2026, 11, 13, 15, 0, 0, 0),
        },
        now
      )
    ).toBeNull()

    expect(
      detectQuickRangeDays(
        {
          start_timestamp: new Date(2026, 11, 14, 8, 0, 0, 0),
          end_timestamp: new Date(2026, 11, 14, 12, 0, 0, 0),
        },
        now
      )
    ).toBeNull()
  })

  test('persists Today as the default chart preference and builds today filters', () => {
    saveChartPreferences({
      ...DEFAULT_DASHBOARD_CHART_PREFERENCES,
      defaultTimeRangeDays: TODAY_RANGE_DAYS,
    })

    const saved = getSavedChartPreferences()
    expect(saved.defaultTimeRangeDays).toBe(TODAY_RANGE_DAYS)

    const filters = buildDefaultDashboardFilters(saved)
    expect(filters.start_timestamp?.getHours()).toBe(0)
    expect(filters.start_timestamp?.getMinutes()).toBe(0)
    expect(filters.start_timestamp?.getSeconds()).toBe(0)
    expect(detectQuickRangeDays(filters)).toBe(TODAY_RANGE_DAYS)
  })
})
