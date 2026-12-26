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

const GROUP_PRIORITY_ORDER = new Map<string, number>([
  ['default', 0],
  ['auto', 1],
  ['vip', 2],
  ['svip', 3],
])

export function extractGroupDescription(
  info: string | { desc?: string } | undefined
): string | undefined {
  if (typeof info === 'string') {
    const trimmed = info.trim()
    return trimmed || undefined
  }
  if (info && typeof info.desc === 'string') {
    const trimmed = info.desc.trim()
    return trimmed || undefined
  }
  return undefined
}

export function sortGroupsForDisplay(groups: string[]): string[] {
  return [...groups].sort((a, b) => {
    const rankA = GROUP_PRIORITY_ORDER.get(a) ?? Number.POSITIVE_INFINITY
    const rankB = GROUP_PRIORITY_ORDER.get(b) ?? Number.POSITIVE_INFINITY
    if (rankA !== rankB) return rankA - rankB
    return 0
  })
}

export function formatGroupRatio(
  ratio: number | undefined
): string | undefined {
  if (ratio == null) return undefined
  const formatted = Number.isInteger(ratio)
    ? ratio.toString()
    : ratio.toFixed(3).replace(/0+$/, '').replace(/\.$/, '')
  return `x${formatted}`
}

export function getGroupRatioBadgeClass(
  active: boolean,
  ratio?: number
): string {
  if (active) {
    return 'bg-primary/15 text-primary font-semibold'
  }
  if (ratio != null && ratio < 1) {
    return 'bg-emerald-500/12 text-emerald-700 dark:text-emerald-300 font-medium'
  }
  if (ratio != null && ratio > 1) {
    return 'bg-amber-500/12 text-amber-700 dark:text-amber-300 font-medium'
  }
  return 'bg-muted/85 text-muted-foreground'
}

export function getGroupRatioDotClass(active: boolean, ratio?: number): string {
  if (active) {
    return 'bg-primary'
  }
  if (ratio != null && ratio < 1) {
    return 'bg-emerald-500'
  }
  if (ratio != null && ratio > 1) {
    return 'bg-amber-500'
  }
  return 'bg-muted-foreground/45'
}
