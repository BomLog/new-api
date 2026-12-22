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
import type { StatusBadgeProps } from '@/components/status-badge'
import {
  BILLING_PRICING_VARS,
  normalizeTierLabel,
  parseTiersFromExpr,
  splitBillingExprAndRequestRules,
  type ParsedTier,
} from '@/features/pricing/lib/billing-expr'
import {
  getCachePriceLabels,
  getTierCachePricingMode,
} from '@/features/pricing/lib/cache-pricing'
import { translateServerText } from '@/lib/server-error-message'

import type { UsageLog } from '../data/schema'
import type { LogOtherData } from '../types'
import { buildQuotaAuditOperation } from './quota-audit-operation'

export { normalizeTierLabel }

const PARAM_OVERRIDE_ACTION_MAP: Record<string, string> = {
  set: 'Set',
  delete: 'Delete',
  copy: 'Copy',
  move: 'Move',
  append: 'Append',
  prepend: 'Prepend',
  trim_prefix: 'Trim Prefix',
  trim_suffix: 'Trim Suffix',
  ensure_prefix: 'Ensure Prefix',
  ensure_suffix: 'Ensure Suffix',
  trim_space: 'Trim Space',
  to_lower: 'To Lower',
  to_upper: 'To Upper',
  replace: 'Replace',
  regex_replace: 'Regex Replace',
  set_header: 'Set Header',
  delete_header: 'Delete Header',
  copy_header: 'Copy Header',
  move_header: 'Move Header',
  pass_headers: 'Pass Headers',
  sync_fields: 'Sync Fields',
  return_error: 'Return Error',
}

/**
 * Get localized label for a param override action
 */
export function getParamOverrideActionLabel(
  action: string,
  t: (key: string) => string
): string {
  const key = PARAM_OVERRIDE_ACTION_MAP[action.toLowerCase()]
  return key ? t(key) : action
}

/**
 * Parse a param override audit line into action and content
 */
export function parseAuditLine(
  line: string
): { action: string; content: string } | null {
  if (typeof line !== 'string') return null
  const firstSpace = line.indexOf(' ')
  if (firstSpace <= 0) return { action: line, content: line }
  return {
    action: line.slice(0, firstSpace),
    content: line.slice(firstSpace + 1),
  }
}

/**
 * Check if the log is a violation fee log
 */
export function isViolationFeeLog(other: LogOtherData | null): boolean {
  if (!other) return false
  return (
    other.violation_fee === true ||
    Boolean(other.violation_fee_code) ||
    Boolean(other.violation_fee_marker)
  )
}

function isPositiveFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0
}

function hasLegacySearchSurcharge(
  enabled: boolean | undefined,
  count: number | undefined,
  price: number | undefined
): boolean {
  return (
    enabled === true &&
    isPositiveFiniteNumber(count) &&
    isPositiveFiniteNumber(price)
  )
}

/**
 * Check whether a consume log includes an actual tool-call surcharge.
 * Structured surcharge items cover current logs, while the legacy fields keep
 * historical Web Search, File Search, and Image Generation logs visible.
 */
export function hasToolSurcharge(other: LogOtherData | null): boolean {
  if (!other) return false

  const hasStructuredSurcharge =
    Array.isArray(other.tool_surcharges) &&
    other.tool_surcharges.some(
      (item) =>
        typeof item?.name === 'string' &&
        item.name.trim() !== '' &&
        isPositiveFiniteNumber(item.count) &&
        isPositiveFiniteNumber(item.price)
    )
  if (hasStructuredSurcharge) return true

  if (
    hasLegacySearchSurcharge(
      other.web_search,
      other.web_search_call_count,
      other.web_search_price
    )
  ) {
    return true
  }

  if (
    hasLegacySearchSurcharge(
      other.file_search,
      other.file_search_call_count,
      other.file_search_price
    )
  ) {
    return true
  }

  return (
    other.image_generation_call === true &&
    isPositiveFiniteNumber(other.image_generation_call_price)
  )
}

/**
 * Parse the 'other' field from JSON string to object
 */
export function parseLogOther(other: string): LogOtherData | null {
  if (!other) return null
  try {
    return JSON.parse(other) as LogOtherData
  } catch (error) {
    // eslint-disable-next-line no-console
    console.error('Failed to parse log other field:', error)
    return null
  }
}

const REASONING_EFFORT_LABEL_KEYS: Record<string, string> = {
  none: 'Off',
  minimal: 'Minimal',
  low: 'Low',
  medium: 'Medium',
  high: 'High',
  xhigh: 'Extra high',
  max: 'Max',
}

export function formatReasoningEffort(
  effort: string | undefined,
  t: (key: string) => string
): string {
  const trimmed = effort?.trim() ?? ''
  if (!trimmed) return ''
  const labelKey = REASONING_EFFORT_LABEL_KEYS[trimmed.toLowerCase()]
  return labelKey ? t(labelKey) : trimmed
}

export function getReasoningEffortVariant(
  effort: string | undefined
): StatusBadgeProps['variant'] {
  switch (effort?.trim().toLowerCase()) {
    case 'max':
      return 'danger'
    case 'xhigh':
      return 'purple'
    case 'high':
      return 'orange'
    case 'medium':
      return 'blue'
    case 'low':
      return 'cyan'
    case 'minimal':
      return 'green'
    case 'none':
      return 'grey'
    default:
      return effort?.trim() ? 'info' : 'grey'
  }
}

export function getReasoningEffortBadgeClass(
  effort: string | undefined
): string {
  switch (effort?.trim().toLowerCase()) {
    case 'max':
      return 'border-destructive/30 bg-destructive/10'
    case 'xhigh':
      return 'border-chart-4/30 bg-chart-4/10'
    case 'high':
      return 'border-warning/30 bg-warning/10'
    case 'medium':
      return 'border-chart-1/30 bg-chart-1/10'
    case 'low':
      return 'border-chart-2/30 bg-chart-2/10'
    case 'minimal':
      return 'border-success/30 bg-success/10'
    case 'none':
      return 'border-border/70 bg-muted/50'
    default:
      return 'border-info/30 bg-info/10'
  }
}

/**
 * Get time color based on duration (in seconds)
 */
export function getTimeColor(
  seconds: number
): 'success' | 'warning' | 'danger' {
  if (seconds < 10) return 'success'
  if (seconds < 30) return 'warning'
  return 'danger'
}

/**
 * Get first-response-token color based on latency (in seconds)
 */
export function getFirstResponseTimeColor(
  seconds: number
): 'success' | 'warning' | 'danger' {
  if (seconds < 5) return 'success'
  if (seconds < 10) return 'warning'
  return 'danger'
}

/**
 * Get throughput color based on generated tokens per second
 */
export function getThroughputColor(
  tokensPerSecond: number
): 'success' | 'warning' | 'danger' {
  if (tokensPerSecond >= 30) return 'success'
  if (tokensPerSecond >= 15) return 'warning'
  return 'danger'
}

export type TimingTier = 'excellent' | 'good' | 'warning' | 'danger' | 'neutral'

/**
 * Get 4-tier color level for first-response latency (seconds).
 */
export function getFirstResponseTimeTier(seconds: number): TimingTier {
  if (seconds < 1.5) return 'excellent'
  if (seconds < 5) return 'good'
  if (seconds < 10) return 'warning'
  return 'danger'
}

/**
 * Get 4-tier color level for total response time (uses throughput once enough
 * output tokens exist, otherwise raw elapsed seconds).
 */
export function getResponseTimeTier(
  seconds: number,
  completionTokens: number
): TimingTier {
  if (completionTokens < 100 || seconds <= 0) {
    if (seconds < 3) return 'excellent'
    if (seconds < 10) return 'good'
    if (seconds < 30) return 'warning'
    return 'danger'
  }
  const tokensPerSecond = completionTokens / seconds
  if (tokensPerSecond >= 80) return 'excellent'
  if (tokensPerSecond >= 30) return 'good'
  if (tokensPerSecond >= 15) return 'warning'
  return 'danger'
}

/**
 * Get response color using throughput only when enough output tokens exist.
 */
export function getResponseTimeColor(
  seconds: number,
  completionTokens: number
): 'success' | 'warning' | 'danger' {
  if (completionTokens < 100 || seconds <= 0) return getTimeColor(seconds)
  return getThroughputColor(completionTokens / seconds)
}

/**
 * Format model name with mapping indicator
 */
export function formatModelName(log: UsageLog): {
  name: string
  isMapped: boolean
  actualModel?: string
  responseModel?: LogOtherData['response_model']
} {
  const other = parseLogOther(log.other)
  const isMapped = !!(
    other?.is_model_mapped &&
    other?.upstream_model_name &&
    other.upstream_model_name !== ''
  )

  return {
    name: log.model_name,
    isMapped,
    actualModel: isMapped ? other.upstream_model_name : undefined,
    responseModel: other?.response_model,
  }
}

/**
 * Decode a base64-encoded billing expression. Safely returns an empty string
 * when the input is missing or malformed (e.g. legacy logs without expr_b64).
 */
export function decodeBillingExprB64(exprB64: string | undefined): string {
  if (!exprB64) return ''
  try {
    const binaryString =
      typeof window !== 'undefined'
        ? window.atob(exprB64)
        : Buffer.from(exprB64, 'base64').toString('binary')
    const bytes = new Uint8Array(binaryString.length)

    for (let i = 0; i < binaryString.length; i++) {
      bytes[i] = binaryString.charCodeAt(i)
    }

    if (typeof TextDecoder !== 'undefined') {
      return new TextDecoder().decode(bytes)
    }

    return decodeURIComponent(
      Array.prototype.map
        .call(bytes, (byte: number) => `%${byte.toString(16).padStart(2, '0')}`)
        .join('')
    )
  } catch {
    return ''
  }
}

/**
 * Resolve which parsed tier corresponds to the matched_tier label in a log
 * entry. Missing or unknown labels do not fall back to another tier because
 * that would display guessed unit prices.
 */
export function resolveMatchedTier(
  tiers: ParsedTier[],
  matchedLabel: string | undefined
): ParsedTier | null {
  if (tiers.length === 0) return null
  if (!matchedLabel) return null
  const found = tiers.find((tier) => {
    const l1 = normalizeTierLabel(tier.label)
    const l2 = normalizeTierLabel(matchedLabel)
    return l1 === l2 && l1 !== ''
  })
  return found || null
}

/**
 * Tiered pricing summary derived from an `other` log payload using the
 * billing-expression library. Returns null when the entry is not a tiered
 * billing log or the expression failed to parse.
 */
export interface TieredBillingSummary {
  tiers: ParsedTier[]
  tier: ParsedTier
  priceEntries: Array<{
    field: string
    shortLabel: string
    price: number
    unit?: 'request' | 'image'
  }>
}

/**
 * Whether the request payload reports any cache-related token usage. Used to
 * suppress cache pricing rows from the tiered breakdown when the request did
 * not exercise the cache path.
 */
export function hasAnyCacheTokens(
  other: LogOtherData | null | undefined
): boolean {
  if (!other) return false
  return (
    (other.cache_tokens || 0) > 0 ||
    (other.image_cache_tokens || 0) > 0 ||
    (other.cache_creation_tokens || 0) > 0 ||
    (other.cache_creation_tokens_5m || 0) > 0 ||
    (other.cache_creation_tokens_1h || 0) > 0 ||
    (other.cache_creation_tokens_12h || 0) > 0
  )
}

export type CacheHitRateTone = 'excellent' | 'good' | 'fair' | 'low' | 'zero'

export type CacheHitRateMetrics = {
  cacheReadTokens: number
  cacheWriteTokens: number
  totalInputTokens: number
  hitRatePercent: number | null
  formattedPercent: string | null
  tone: CacheHitRateTone
}

/**
 * Computes normalized cache read/write totals and actual cache hit percentage
 * (`cacheReadTokens / totalInputTokens * 100`) across both OpenAI-style
 * (cache_tokens included in prompt_tokens) and Claude/Anthropic-style
 * (cache tokens reported separately) usage semantics.
 */
export function getCacheHitRateMetrics(
  promptTokens: number,
  other: LogOtherData | null | undefined
): CacheHitRateMetrics {
  const safePrompt =
    Number.isFinite(promptTokens) && promptTokens > 0 ? promptTokens : 0
  const cacheReadTokens = Math.max(0, other?.cache_tokens || 0)
  const cacheWrite5m = Math.max(0, other?.cache_creation_tokens_5m || 0)
  const cacheWrite1h = Math.max(0, other?.cache_creation_tokens_1h || 0)
  const splitCacheWrite = cacheWrite5m + cacheWrite1h
  let cacheWriteTokens = Math.max(0, other?.cache_creation_tokens || 0)
  if ((other?.cache_write_tokens || 0) > 0) {
    cacheWriteTokens = Math.max(0, other?.cache_write_tokens || 0)
  } else if (splitCacheWrite > 0) {
    cacheWriteTokens = Math.max(cacheWriteTokens, splitCacheWrite)
  }

  const isClaudeSemantic =
    other?.claude === true || other?.usage_semantic === 'anthropic'

  let totalInputTokens = safePrompt
  if ((other?.input_tokens_total || 0) > 0) {
    totalInputTokens = Math.max(other?.input_tokens_total || 0, cacheReadTokens)
  } else if (isClaudeSemantic) {
    totalInputTokens = safePrompt + cacheReadTokens + cacheWriteTokens
  } else if (cacheReadTokens > safePrompt) {
    // Fallback when an upstream reports Claude-style separate cache counts
    // without flagging claude=true.
    totalInputTokens = safePrompt + cacheReadTokens + cacheWriteTokens
  }

  if (totalInputTokens <= 0) {
    return {
      cacheReadTokens,
      cacheWriteTokens,
      totalInputTokens,
      hitRatePercent: null,
      formattedPercent: null,
      tone: 'zero',
    }
  }

  const rawPercent = Math.min(100, (cacheReadTokens / totalInputTokens) * 100)
  const rounded = Math.round(rawPercent * 10) / 10
  const formattedPercent = `${Number.isInteger(rounded) ? rounded : rounded.toFixed(1)}%`

  let tone: CacheHitRateTone = 'zero'
  if (rounded >= 80) {
    tone = 'excellent'
  } else if (rounded >= 50) {
    tone = 'good'
  } else if (rounded >= 20) {
    tone = 'fair'
  } else if (rounded > 0) {
    tone = 'low'
  }

  return {
    cacheReadTokens,
    cacheWriteTokens,
    totalInputTokens,
    hitRatePercent: rounded,
    formattedPercent,
    tone,
  }
}

export function getCacheHitRateTextClass(tone: CacheHitRateTone): string {
  switch (tone) {
    case 'excellent':
      return 'text-emerald-600 dark:text-emerald-400 font-semibold'
    case 'good':
      return 'text-sky-600 dark:text-sky-400 font-semibold'
    case 'fair':
      return 'text-amber-600 dark:text-amber-400 font-medium'
    case 'low':
      return 'text-rose-600 dark:text-rose-400 font-medium'
    default:
      return 'text-muted-foreground/65 font-normal'
  }
}

export function getCacheHitRateBadgeClass(tone: CacheHitRateTone): string {
  switch (tone) {
    case 'excellent':
      return 'border-emerald-500/30 bg-emerald-500/12 text-emerald-700 dark:text-emerald-300'
    case 'good':
      return 'border-sky-500/30 bg-sky-500/12 text-sky-700 dark:text-sky-300'
    case 'fair':
      return 'border-amber-500/30 bg-amber-500/12 text-amber-700 dark:text-amber-300'
    case 'low':
      return 'border-rose-500/30 bg-rose-500/12 text-rose-700 dark:text-rose-300'
    default:
      return 'border-border/70 bg-muted/60 text-muted-foreground'
  }
}

export function getCacheHitRateBarClass(tone: CacheHitRateTone): string {
  switch (tone) {
    case 'excellent':
      return 'bg-emerald-500'
    case 'good':
      return 'bg-sky-500'
    case 'fair':
      return 'bg-amber-500'
    case 'low':
      return 'bg-rose-500'
    default:
      return 'bg-muted-foreground/30'
  }
}

export function getCacheHitRateFillClass(tone: CacheHitRateTone): string {
  switch (tone) {
    case 'excellent':
      return 'bg-emerald-500/18 dark:bg-emerald-400/22'
    case 'good':
      return 'bg-sky-500/18 dark:bg-sky-400/22'
    case 'fair':
      return 'bg-amber-500/20 dark:bg-amber-400/24'
    case 'low':
      return 'bg-rose-500/18 dark:bg-rose-400/22'
    default:
      return 'bg-transparent'
  }
}

export function getTimingSegmentClass(
  tier: TimingTier,
  role: 'primary' | 'secondary'
): string {
  switch (tier) {
    case 'excellent':
      return role === 'primary'
        ? 'bg-emerald-500/15 text-emerald-700 dark:bg-emerald-400/18 dark:text-emerald-300'
        : 'bg-emerald-500/8 text-emerald-700/85 dark:bg-emerald-400/10 dark:text-emerald-300/85'
    case 'good':
      return role === 'primary'
        ? 'bg-sky-500/15 text-sky-700 dark:bg-sky-400/18 dark:text-sky-300'
        : 'bg-sky-500/8 text-sky-700/85 dark:bg-sky-400/10 dark:text-sky-300/85'
    case 'warning':
      return role === 'primary'
        ? 'bg-amber-500/16 text-amber-700 dark:bg-amber-400/18 dark:text-amber-300'
        : 'bg-amber-500/8 text-amber-700/85 dark:bg-amber-400/10 dark:text-amber-300/85'
    case 'danger':
      return role === 'primary'
        ? 'bg-rose-500/16 text-rose-700 dark:bg-rose-400/18 dark:text-rose-300'
        : 'bg-rose-500/8 text-rose-700/85 dark:bg-rose-400/10 dark:text-rose-300/85'
    default:
      return role === 'primary'
        ? 'bg-muted/75 text-foreground'
        : 'bg-muted/40 text-muted-foreground'
  }
}

export function getTimingTextClass(tier: TimingTier): string {
  switch (tier) {
    case 'excellent':
      return 'text-emerald-600 dark:text-emerald-400'
    case 'good':
      return 'text-sky-600 dark:text-sky-400'
    case 'warning':
      return 'text-amber-600 dark:text-amber-400'
    case 'danger':
      return 'text-rose-600 dark:text-rose-400'
    default:
      return 'text-muted-foreground'
  }
}

export function getTieredBillingSummary(
  other: LogOtherData | null,
  modelName?: string
): TieredBillingSummary | null {
  if (!other || other.billing_mode !== 'tiered_expr') return null
  const exprStr = decodeBillingExprB64(other.expr_b64)
  if (!exprStr) return null
  const tiers = parseTiersFromExpr(
    splitBillingExprAndRequestRules(exprStr).billingExpr
  )
  const tier = resolveMatchedTier(tiers, other.matched_tier)
  if (
    other.billing_unit === 'request' &&
    typeof other.fixed_price === 'number' &&
    Number.isFinite(other.fixed_price) &&
    other.fixed_price >= 0
  ) {
    const fixedPrice = other.fixed_price
    const actualTier = tiers.find(
      (entry) =>
        normalizeTierLabel(entry.label) ===
          normalizeTierLabel(other.matched_tier) &&
        entry.billingUnit === 'request' &&
        entry.fixedPrice === fixedPrice
    ) ?? {
      label: other.matched_tier || '',
      conditions: [],
      billingUnit: 'request' as const,
      fixedPrice,
    }
    return {
      tiers,
      tier: actualTier,
      priceEntries: [
        {
          field: 'fixedPrice',
          shortLabel:
            other.image_count !== undefined ? 'Per image' : 'Per-call',
          price: fixedPrice,
          unit: other.image_count !== undefined ? 'image' : 'request',
        },
      ],
    }
  }
  if (!tier) return null
  if (tier.billingUnit === 'request' && typeof tier.fixedPrice === 'number') {
    return {
      tiers,
      tier,
      priceEntries: [
        {
          field: 'fixedPrice',
          shortLabel: tier.imageCount ? 'Per image' : 'Per-call',
          price: tier.fixedPrice,
          unit: tier.imageCount ? 'image' : 'request',
        },
      ],
    }
  }

  const cacheTokensPresent = hasAnyCacheTokens(other)
  const cacheMode = getTierCachePricingMode(tiers, modelName)

  const priceEntries: TieredBillingSummary['priceEntries'] = []
  for (const v of BILLING_PRICING_VARS) {
    if (!v.field) continue
    if (v.group === 'cache' && !cacheTokensPresent) continue
    const raw = tier[v.field as keyof ParsedTier]
    const price = Number(raw)
    if (Number.isFinite(price) && price >= 0) {
      priceEntries.push({
        field: v.field,
        shortLabel: getCachePriceLabels(v, cacheMode).shortLabel,
        price,
      })
    }
  }
  return { tiers, tier, priceEntries }
}

/**
 * Calculate duration and return formatted result with color variant
 * @param submitTime - Submit timestamp
 * @param finishTime - Finish timestamp
 * @param unit - Unit of the timestamps ('seconds' or 'milliseconds')
 */
export function formatDuration(
  submitTime?: number,
  finishTime?: number,
  unit: 'seconds' | 'milliseconds' = 'milliseconds'
): { durationSec: number; variant: StatusBadgeProps['variant'] } | null {
  if (!submitTime || !finishTime) return null

  const durationSec =
    unit === 'milliseconds'
      ? (finishTime - submitTime) / 1000
      : finishTime - submitTime

  return { durationSec, variant: durationSec > 60 ? 'red' : 'green' }
}

/**
 * Maps a language-independent audit/login operation `action` to an i18n
 * template string (the template itself is the i18n key, with {{placeholders}}).
 *
 * The backend stores only `action` + structured `params` in `other.op`; the UI
 * renders localized content at display time so audit/login logs are fully
 * translatable instead of being frozen to whatever language was written to DB.
 */
const AUDIT_TEMPLATES: Record<string, string> = {
  'token.create': 'API token creation',
  'token.update': 'API token configuration update',
  'token.status_update': 'API token status update',
  'token.delete': 'API token deletion',
  'token.delete_batch': 'API token batch deletion',
  'token.key_view': 'API token key access',
  'token.key_view_batch': 'API token batch key access',
  'access_token.generate': 'Created an access token',
  'access_token.revoke': 'Revoked an access token',
  'access_token.rename': 'Renamed an access token',
  'access_token.update': 'Changed access token permissions',
  'user.2fa_setup': 'Started two-factor authentication setup',
  'user.2fa_enable': 'Enabled two-factor authentication',
  'user.2fa_disable_self': 'Disabled two-factor authentication',
  'user.2fa_backup_codes': 'Regenerated two-factor backup codes',
  'user.security_verify': 'Completed security verification',
  'user.password_change': 'Account password change',
  'user.binding_start': 'Account binding request',
  'user.binding_bind': 'Account binding',
  'user.binding_unbind': 'Account unlinking',
  'user.email_binding_resend': 'Email confirmation code resend',

  login: 'Logged in successfully via {{method}}',
  // User management
  'user.create': 'Created user {{username}} (role {{role}})',
  'user.update': 'Updated user {{username}} (ID: {{id}})',
  'user.delete': 'Deleted user {{username}} (ID: {{id}})',
  'user.account_delete': 'Account deletion',
  'user.manage': 'Performed {{action}} on user {{username}} (ID: {{id}})',
  'user.quota_add': 'Increased user quota by {{quota}}',
  'user.quota_subtract': 'Decreased user quota by {{quota}}',
  'user.quota_override': 'Overrode user quota from {{from}} to {{to}}',
  'user.binding_clear': 'Cleared {{bindingType}} binding for user {{username}}',
  'user.2fa_disable': 'Force-disabled two-factor authentication for the user',
  'user.passkey_register': 'Registered a passkey',
  'user.passkey_delete': 'Deleted a passkey',
  'user.topup_complete': 'Completed top-up order for the user',
  'user.reset_passkey': 'Reset the user passkey',
  'user.oauth_unbind': 'Removed an OAuth binding for the user',
  // System settings
  'option.update': 'Updated system setting {{key}}',
  'option.passkey_domains':
    'Updated Passkey domains: removed {{domains}}; affected {{known}}; unknown {{unknown}}',
  'option.passkey_domains_confirmed':
    'Confirmed removal of Passkey domains: {{domains}}; affected {{known}}; unknown {{unknown}}',
  'option.passkey_domains_blocked':
    'Passkey domain change blocked: {{domains}}; affected {{known}}; unknown {{unknown}}',
  'option.passkey_domains_failed': 'Passkey domain update failed',
  'option.payment_compliance': 'Confirmed payment compliance',
  'option.reset_ratio': 'Reset model ratios',
  'option.clear_affinity_cache': 'Cleared channel affinity cache',
  // Custom OAuth
  'custom_oauth.create': 'Created a custom OAuth provider',
  'custom_oauth.update': 'Updated a custom OAuth provider',
  'custom_oauth.delete': 'Deleted a custom OAuth provider',
  // Performance / cache
  'performance.clear_disk_cache': 'Cleared disk cache',
  'performance.gc': 'Triggered garbage collection',
  'performance.clear_logs': 'Cleared log files',
  // Channel
  'channel.create': 'Created channel {{name}} (type {{type}}, count {{count}})',
  'channel.update': 'Updated channel {{name}} (ID: {{id}})',
  'channel.status_update': 'Updated channel status (ID: {{id}})',
  'channel.status_update_batch':
    'Batch updated channel status ({{count}}/{{total}} changed)',
  'channel.delete': 'Deleted channel {{name}} (ID: {{id}})',
  'channel.delete_batch': 'Batch deleted {{count}} channels',
  'channel.delete_disabled': 'Deleted all disabled channels ({{count}})',
  'channel.key_view': 'Viewed channel key {{name}} (ID: {{id}})',
  'channel.tag_disable': 'Disabled channels with tag {{tag}}',
  'channel.tag_enable': 'Enabled channels with tag {{tag}}',
  'channel.tag_edit': 'Edited channels with tag {{tag}}',
  'channel.tag_batch_set': 'Batch set tag for {{count}} channels',
  'channel.copy':
    'Copied channel (source ID: {{sourceId}}) to {{name}} (new ID: {{id}})',
  'channel.multi_key_manage':
    'Multi-key management {{action}} on channel (ID: {{id}})',
  'channel.upstream_apply':
    'Applied upstream model changes to channel (ID: {{id}})',
  'channel.upstream_apply_all':
    'Applied upstream model changes to {{count}} channels',
  // Redemption codes
  'redemption.create':
    'Created {{count}} redemption codes named {{name}} ({{quota}} each)',
  'redemption.update': 'Updated a redemption code',
  'redemption.delete': 'Deleted a redemption code',
  'redemption.delete_invalid': 'Deleted invalid redemption codes',
  // Prefill groups
  'prefill_group.create': 'Created a prefill group',
  'prefill_group.update': 'Updated a prefill group',
  'prefill_group.delete': 'Deleted a prefill group',
  // Vendors
  'vendor.create': 'Created a vendor',
  'vendor.update': 'Updated a vendor',
  'vendor.delete': 'Deleted a vendor',
  // Model metadata
  'model.create': 'Created a model',
  'model.update': 'Updated a model',
  'model.delete': 'Deleted a model',
  'model.sync_upstream': 'Synced upstream models',
  // Deployments
  'deployment.create': 'Created a deployment',
  'deployment.update': 'Updated a deployment',
  'deployment.delete': 'Deleted a deployment',
  // Subscriptions
  'subscription.plan_create': 'Created a subscription plan',
  'subscription.plan_update': 'Updated a subscription plan',
  'subscription.bind': 'Bound a subscription',
  'subscription.user_quota_reset':
    'Administrator reset the quota of subscription plan {{plan_title}} (ID: {{plan_id}})',
  // Logs
  'log.clear': 'Cleared historical logs',
  'log.cleanup_start': 'Log cleanup task started.',
  // Generic middleware fallback
  generic: '{{method}} {{route}}',
}

/**
 * Render a log's `other.content_parts`, which the backend stores as English
 * source keys plus params so the text follows the viewer's language. Returns
 * null for logs written before structured content, letting callers fall back
 * to the raw `content` field.
 */
export function renderLogContent(
  other: LogOtherData | null | undefined,
  t: (key: string, opts?: Record<string, unknown>) => string
): string | null {
  const parts = other?.content_parts
  if (!Array.isArray(parts) || parts.length === 0) return null
  return parts.map((part) => t(part.key, part.params)).join(', ')
}

/**
 * The token name to show for a log. A log written without a token, such as a
 * channel test, carries a name the gateway stored as an English source key.
 */
export function logTokenName(
  log: Pick<UsageLog, 'token_id' | 'token_name'>,
  t: (key: string, opts?: Record<string, unknown>) => string
): string {
  return log.token_id === 0
    ? translateServerText(t, log.token_name)
    : log.token_name
}

/**
 * Render the localized content of an operation log from its structured
 * `other.op` descriptor. Returns null when the log has no recognized action,
 * letting callers fall back to the raw `content` field.
 */
export function renderAuditContent(
  other: LogOtherData | null | undefined,
  t: (key: string, opts?: Record<string, unknown>) => string
): string | null {
  const op = other?.op
  if (!op?.action) return null
  if (
    op.action === 'redemption.delete_batch' ||
    (op.action === 'redemption.delete' &&
      other?.audit_info?.route === '/api/redemption/batch')
  ) {
    if (other?.audit_info?.success === false) {
      return t('Failed to batch delete redemption codes')
    }
    const count = op.params?.count
    if (
      typeof count === 'number' &&
      Number.isSafeInteger(count) &&
      count >= 0
    ) {
      return t('Batch deleted {{count}} redemption codes', { count })
    }
    return t('Batch deleted redemption codes (count not recorded)')
  }
  const template = AUDIT_TEMPLATES[op.action]
  if (!template) return null
  const quotaOperation = buildQuotaAuditOperation(
    op.action,
    op.params ?? {},
    other?.audit_info?.success !== false,
    t
  )
  if (quotaOperation) {
    return `${quotaOperation.summary} · ${quotaOperation.description}`
  }
  const params = { ...op.params }
  return t(template, params)
}
