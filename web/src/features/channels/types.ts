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
import { z } from 'zod'

// ============================================================================
// Channel Schema & Types
// ============================================================================

export const channelInfoSchema = z.object({
  is_multi_key: z.boolean().default(false),
  multi_key_size: z.number().default(0),
  multi_key_status_list: z.record(z.string(), z.number()).optional(),
  multi_key_disabled_reason: z.record(z.string(), z.string()).optional(),
  multi_key_disabled_time: z.record(z.string(), z.number()).optional(),
  multi_key_polling_index: z.number().default(0),
  multi_key_mode: z.enum(['random', 'polling']).default('random'),
})

export type ChannelInfo = z.infer<typeof channelInfoSchema>

/** One limit of a balance, such as a usage window that resets. */
const channelBalanceWindowSchema = z.object({
  name: z.union([z.string(), z.record(z.string(), z.string())]),
  used: z.number(),
  limit: z.number(),
  unit: z.string().nullish(),
  /** Unix seconds. */
  resetAt: z.number().nullish(),
})

const channelBalanceResultSchema = z.object({
  /** In `currency`; null when the upstream reports only windows. */
  amount: z.number().nullish(),
  currency: z.string().nullish(),
  unlimited: z.boolean().nullish(),
  windows: z.array(channelBalanceWindowSchema).nullish(),
  /** The last failed query, kept beside the last good result. */
  error: z.string().nullish(),
})

export const channelBalanceDetailSchema = channelBalanceResultSchema.extend({
  /** The balance of each key of a multi-key channel, by key index. */
  keys: z.record(z.string(), channelBalanceResultSchema).nullish(),
})

export type ChannelBalanceWindow = z.infer<typeof channelBalanceWindowSchema>
export type ChannelBalanceResult = z.infer<typeof channelBalanceResultSchema>
export type ChannelBalanceDetail = z.infer<typeof channelBalanceDetailSchema>

export const channelSchema = z.object({
  id: z.number(),
  type: z.number(),
  key: z.string(),
  openai_organization: z.string().nullish(),
  test_model: z.string().nullish(),
  status: z.number(), // 1: enabled, 0: manual disabled, 2: auto disabled
  name: z.string(),
  weight: z.number().nullish(),
  created_time: z.number(),
  test_time: z.number(),
  response_time: z.number(), // in milliseconds
  base_url: z.string().nullish(),
  other: z.string().default(''),
  balance: z.number().default(0), // in USD
  balance_updated_time: z.number(),
  balance_detail: channelBalanceDetailSchema.nullish(),
  models: z.string().default(''),
  group: z.string().default('default'),
  used_quota: z.number().default(0),
  model_mapping: z.string().nullish(),
  status_code_mapping: z.string().nullish(),
  priority: z.number().nullish(),
  auto_ban: z.number().nullish(),
  other_info: z.string().default(''),
  tag: z.string().nullish(),
  setting: z.string().nullish(),
  param_override: z.string().nullish(),
  has_param_override: z.boolean().optional(),
  header_override: z.string().nullish(),
  remark: z.string().default(''),
  max_input_tokens: z.number().default(0),
  channel_info: channelInfoSchema.default({
    is_multi_key: false,
    multi_key_size: 0,
    multi_key_polling_index: 0,
    multi_key_mode: 'random',
  }),
  settings: z.string().default('{}'), // other_settings JSON
})

export type Channel = z.infer<typeof channelSchema>

// ============================================================================
// Channel Settings Types
// ============================================================================

export interface ChannelSettings {
  task_plugin_key?: string
  task_extend_plugin_keys?: string[]
  /** Request processing instance ids, in the order they run. */
  request_plugins?: string[]
  force_format?: boolean
  thinking_to_content?: boolean
  proxy?: string
  pass_through_body_enabled?: boolean
  responses_websocket_enabled?: boolean
  system_prompt?: string
  system_prompt_override?: boolean
  http_protocol?: 'auto' | 'http1' | string
  http2_connection_shards?: number
  tls_insecure_skip_verify?: boolean
  no_charge_empty_failure?: boolean
}

export interface ChannelOtherSettings {
  azure_responses_version?: string
  vertex_key_type?: 'json' | 'api_key'
  vertex_project_id?: string
  vertex_api_version?: 'v1' | 'v1beta1'
  openrouter_enterprise?: boolean
  aws_key_type?: 'ak_sk' | 'api_key'
  aws_api_type?: 'invoke_model' | 'mantle'
  allow_service_tier?: boolean
  disable_store?: boolean
  allow_safety_identifier?: boolean
  allow_include_obfuscation?: boolean
  allow_inference_geo?: boolean
  allow_speed?: boolean
  claude_beta_query?: boolean
  ollama_openai_chat?: boolean
  disable_task_polling_sleep?: boolean
  upstream_model_update_check_enabled?: boolean
  upstream_model_update_auto_sync_enabled?: boolean
  upstream_model_update_ignored_models?: string[]
  upstream_model_update_last_check_time?: number
  upstream_model_update_last_detected_models?: string[]
  advanced_custom?: AdvancedCustomConfig
  /** The values of the bound plugin's channel settings (type 61). */
  plugin_config?: Record<string, unknown>
  plugin_routes?: Record<string, boolean>
}

export interface AdvancedCustomConfig {
  advanced_routes?: AdvancedCustomRoute[]
}

export interface AdvancedCustomRoute {
  incoming_path?: string
  upstream_path?: string
  converter?: AdvancedCustomConverter
  models?: string[]
  auth?: AdvancedCustomRouteAuth
  pass_through_body_enabled?: boolean
}

export interface AdvancedCustomRouteAuth {
  type?: AdvancedCustomAuthType
  name?: string
  value?: string
}

export type AdvancedCustomConverter =
  | 'none'
  | 'anthropic_messages_to_openai_chat_completions'
  | 'openai_chat_completions_to_anthropic_messages'
  | 'openai_chat_completions_to_openai_responses'
  | 'openai_responses_to_openai_chat_completions'
  | 'openai_responses_to_gemini_generate_content'
  | 'openai_responses_to_claude_messages'
  | 'gemini_generate_content_to_openai_chat_completions'
  | 'openai_chat_completions_to_gemini_generate_content'
  | 'claude_messages_to_openai_responses'
  | 'gemini_generate_content_to_openai_responses'

export type AdvancedCustomAuthType = 'none' | 'header' | 'query'

// ============================================================================
// API Response Types
// ============================================================================

export interface GetChannelsResponse {
  success: boolean
  message?: string
  data?: {
    items: Channel[]
    total: number
    page: number
    page_size: number
    type_counts?: Record<string, number>
  }
}

export interface SearchChannelsResponse {
  success: boolean
  message?: string
  data?: {
    items: Channel[]
    total: number
    type_counts?: Record<string, number>
  }
}

export interface GetChannelResponse {
  success: boolean
  message?: string
  data?: Channel
}

export interface ChannelOpsResponse {
  success: boolean
  message?: string
  data?: {
    retry_times: number
    request_policy?: {
      automatic_disable: boolean
      source: string
    }
  }
}

export interface ChannelTestResponse {
  success: boolean
  message?: string
  error_code?: string
  time?: number
  data?: {
    response_time?: number
    error?: string
  }
}

export interface ChannelBalanceResponse {
  success: boolean
  message?: string
  balance?: number
  balance_detail?: ChannelBalanceDetail | null
  currency?: string
  raw_response?: string
}

export interface FetchModelsResponse {
  success: boolean
  message?: string
  data?: string[]
}

export interface CopyChannelResponse {
  success: boolean
  message?: string
  data?: {
    id: number
  }
}

// ============================================================================
// Multi-Key Management Types
// ============================================================================

export interface KeyStatus {
  index: number
  status: number // 1: enabled, 2: manual disabled, 3: auto disabled
  disabled_time?: number
  reason?: string
  key_preview?: string
}

export type MultiKeyConfirmAction = {
  type:
    | 'enable'
    | 'disable'
    | 'delete'
    | 'enable-all'
    | 'disable-all'
    | 'delete-disabled'
  keyIndex?: number
}

export interface MultiKeyStatusResponse {
  success: boolean
  message?: string
  data?: {
    keys: KeyStatus[]
    total: number
    page: number
    page_size: number
    total_pages: number
    enabled_count: number
    manual_disabled_count: number
    auto_disabled_count: number
  }
}

// ============================================================================
// API Request Parameters
// ============================================================================

export type ChannelSortBy =
  | 'id'
  | 'name'
  | 'priority'
  | 'balance'
  | 'response_time'
  | 'test_time'

export type ChannelSortOrder = 'asc' | 'desc'

export interface GetChannelsParams {
  p?: number
  page_size?: number
  status?: string // 'enabled', 'disabled', or empty for all
  type?: number
  group?: string
  id_sort?: boolean
  tag_mode?: boolean
  sort_by?: ChannelSortBy
  sort_order?: ChannelSortOrder
}

export interface SearchChannelsParams {
  keyword?: string
  group?: string
  model?: string
  status?: string
  type?: number
  id_sort?: boolean
  tag_mode?: boolean
  sort_by?: ChannelSortBy
  sort_order?: ChannelSortOrder
  p?: number
  page_size?: number
}

export interface ChannelTestParams {
  test_model?: string
}

export interface CopyChannelParams {
  suffix?: string
  reset_balance?: boolean
}

export interface MultiKeyManageParams {
  channel_id: number
  action:
    | 'get_key_status'
    | 'disable_key'
    | 'enable_key'
    | 'enable_all_keys'
    | 'disable_all_keys'
    | 'delete_key'
    | 'delete_disabled_keys'
  key_index?: number
  page?: number
  page_size?: number
  status?: number // 1=enabled, 2=manual_disabled, 3=auto_disabled
}

export interface BatchDeleteParams {
  ids: number[]
}

export interface BatchSetTagParams {
  ids: number[]
  tag: string | null
}

export interface TagOperationParams {
  tag: string
  new_tag?: string
  priority?: number
  weight?: number
  model_mapping?: string
  models?: string
  groups?: string
}

// ============================================================================
// Form Data Types
// ============================================================================

export interface ChannelFormData {
  name: string
  type: number
  base_url: string
  key: string
  openai_organization?: string
  models: string
  group: string
  model_mapping?: string
  priority?: number
  weight?: number
  test_model?: string
  auto_ban?: number
  status: number
  status_code_mapping?: string
  tag?: string
  remark?: string
  setting?: string
  param_override?: string
  header_override?: string
  settings?: string
  other?: string
  // Multi-key specific
  multi_key_mode?: 'single' | 'batch' | 'multi_to_single'
  multi_key_type?: 'random' | 'polling'
  batch_add_set_key_prefix_2_name?: boolean
}

// ============================================================================
// Add Channel Request (special structure)
// ============================================================================

export interface AddChannelRequest {
  mode: 'single' | 'batch' | 'multi_to_single'
  multi_key_mode?: 'random' | 'polling'
  batch_add_set_key_prefix_2_name?: boolean
  channel: Partial<Channel>
}

// ============================================================================
// Channel Health Check Types
// ============================================================================

export type ChannelHealthWindow = '15m' | '1h' | '6h' | 'today' | '24h' | '7d'

export type ChannelHealthStatus = 'healthy' | 'degraded' | 'unhealthy' | 'idle'

export interface ChannelHealthErrorCodeStat {
  key: string
  status_code: number
  error_code: string
  error_type?: string
  count: number
  share: number
  errors_per_hour: number
  errors_per_minute: number
  affected_models?: number
  last_occurred_at: number
  sample_message?: string
}

export interface ChannelHealthTimelinePoint {
  ts: number
  total_requests: number
  success_count: number
  error_count: number
  success_rate: number
}

export interface ChannelModelHealth {
  model_name: string
  configured: boolean
  disabled?: boolean
  disabled_reason?: string
  disabled_at?: number
  auto_enable_at?: number
  status: ChannelHealthStatus
  total_requests: number
  success_count: number
  error_count: number
  success_rate: number
  error_rate: number
  errors_per_hour: number
  errors_per_minute: number
  avg_latency_ms: number
  last_request_at: number
  last_error_at: number
  last_error_code?: string
  last_status_code?: number
  last_error_message?: string
  error_codes: ChannelHealthErrorCodeStat[]
  timeline: ChannelHealthTimelinePoint[]
}

export interface ChannelHealthReport {
  channel_id: number
  channel_name: string
  channel_status: number
  auto_ban?: boolean
  status_reason?: string
  auto_enable_at?: number
  disabled_models_count?: number
  window: ChannelHealthWindow
  window_seconds: number
  window_start: number
  window_end: number
  generated_at: number
  status: ChannelHealthStatus
  total_requests: number
  success_count: number
  error_count: number
  success_rate: number
  error_rate: number
  errors_per_hour: number
  errors_per_minute: number
  avg_latency_ms: number
  last_request_at: number
  last_error_at: number
  total_models: number
  active_models: number
  healthy_models: number
  degraded_models: number
  unhealthy_models: number
  idle_models: number
  error_log_enabled: boolean
  has_historical_backfill: boolean
  error_codes: ChannelHealthErrorCodeStat[]
  timeline: ChannelHealthTimelinePoint[]
  models: ChannelModelHealth[]
}

export interface ChannelHealthSummary {
  channel_id: number
  channel_name?: string
  channel_type?: number
  channel_status?: number
  groups?: string[]
  tag?: string
  auto_ban?: boolean
  status_reason?: string
  auto_enable_at?: number
  disabled_models_count?: number
  total_models?: number
  status: ChannelHealthStatus
  total_requests: number
  success_count: number
  error_count: number
  success_rate: number
  error_rate: number
  errors_per_hour: number
  errors_per_minute: number
  avg_latency_ms?: number
  active_models: number
  unhealthy_models: number
  degraded_models: number
  top_error_code?: string
  top_status_code?: number
  top_error_count?: number
  last_error_at: number
  timeline?: ChannelHealthTimelinePoint[]
}

export interface ChannelsHealthSummaryPayload {
  window: ChannelHealthWindow
  window_start?: number
  window_end?: number
  window_seconds?: number
  bucket_seconds?: number
  items?: Record<string, ChannelHealthSummary>
  channels: ChannelHealthSummary[]
}

export interface PublicGroupHealthTimelinePoint {
  ts: number
  status: ChannelHealthStatus
  success_rate: number
  success_rate_percent: number
}

export interface PublicGroupHealthItem {
  group: string
  description?: string
  status: ChannelHealthStatus
  success_rate: number
  success_rate_percent: number
  avg_latency_ms: number
  timeline?: PublicGroupHealthTimelinePoint[]
}

export interface PublicGroupHealthSummaryPayload {
  window: ChannelHealthWindow
  window_start: number
  window_end: number
  window_seconds: number
  bucket_seconds?: number
  generated_at: number
  overall_status: ChannelHealthStatus
  overall_success_rate: number
  overall_success_rate_percent: number
  overall_avg_latency_ms?: number
  total_groups: number
  healthy_groups: number
  degraded_groups: number
  unhealthy_groups: number
  overall_timeline?: PublicGroupHealthTimelinePoint[]
  groups: PublicGroupHealthItem[]
}

export type ChannelHealthAutoBanWindow = '15m' | '1h' | '6h' | '24h'

export interface ChannelHealthAutoBanConfig {
  window: ChannelHealthAutoBanWindow
  model_auto_ban_enabled: boolean
  model_min_requests: number
  model_min_errors: number
  model_success_rate_threshold: number
  model_cooldown_minutes: number
  channel_auto_ban_enabled: boolean
  channel_min_requests: number
  channel_min_errors: number
  channel_success_rate_threshold: number
  disable_channel_when_all_models_banned: boolean
  channel_cooldown_minutes: number
  respect_channel_auto_ban: boolean
}

export interface ChannelHealthBanEvent {
  timestamp: number
  action:
    | 'model_auto_banned'
    | 'channel_auto_banned'
    | 'model_auto_restored'
    | 'channel_auto_restored'
    | 'model_manual_banned'
    | 'model_manual_restored'
    | 'channel_manual_banned'
    | 'channel_manual_restored'
    | string
  channel_id: number
  channel_name: string
  model_name?: string
  reason?: string
  total_requests?: number
  error_count?: number
  success_rate?: number
  auto_enable_at?: number
}

export interface ChannelHealthAutoBanPayload {
  config: ChannelHealthAutoBanConfig
  events: ChannelHealthBanEvent[]
}

export interface ChannelHealthAutoBanHit {
  scope: 'model' | 'channel'
  channel_id: number
  channel_name: string
  model_name?: string
  total_requests: number
  success_count: number
  error_count: number
  success_rate: number
  reason: string
  applied: boolean
  auto_enable_at?: number
}

export interface ChannelHealthAutoBanEvaluationResult {
  dry_run: boolean
  window: string
  evaluated_at: number
  checked_channels: number
  banned_models: ChannelHealthAutoBanHit[]
  banned_channels: ChannelHealthAutoBanHit[]
}

export type ChannelHealthTextTestScheduleMode = 'interval' | 'daily' | 'once'

export type ChannelHealthTextTestReasoningEffort =
  | ''
  | 'none'
  | 'minimal'
  | 'low'
  | 'medium'
  | 'high'
  | 'xhigh'
  | 'max'

export type ChannelHealthTextTestStreamMode = 'auto' | 'stream' | 'non_stream'

export type ChannelHealthTextTestMatchMode =
  | 'none'
  | 'contains'
  | 'exact'
  | 'regex'

export type ChannelHealthTextTestCaseCategory =
  | 'logic'
  | 'math'
  | 'code'
  | 'detail'
  | 'instruction'
  | 'needle'
  | 'custom'

export type ChannelHealthTextTestCaseDifficulty = 'medium' | 'hard' | 'extreme'

export interface ChannelHealthTextTestCase {
  id: string
  title: string
  category: ChannelHealthTextTestCaseCategory
  difficulty: ChannelHealthTextTestCaseDifficulty
  weight: number
  prompt: string
  system_prompt?: string
  expected_answer?: string
  match_mode: ChannelHealthTextTestMatchMode
  enabled: boolean
}

export interface ChannelHealthTextTestSuite {
  id: string
  name: string
  description?: string
  cases: ChannelHealthTextTestCase[]
  updated_at?: number
}

export interface ChannelHealthTextTestConfig {
  enabled: boolean
  prompt: string
  system_prompt: string
  max_tokens: number
  reasoning_effort: ChannelHealthTextTestReasoningEffort
  thinking_budget: number | null
  temperature: number | null
  top_p: number | null
  stream_mode: ChannelHealthTextTestStreamMode
  endpoint_type: string
  expected_answer: string
  match_mode: ChannelHealthTextTestMatchMode
  fail_on_mismatch: boolean
  active_suite_id?: string
  suites?: ChannelHealthTextTestSuite[]
  cases?: ChannelHealthTextTestCase[]
  models: string[]
  groups: string[]
  channel_ids: number[]
  schedule_mode: ChannelHealthTextTestScheduleMode
  interval_minutes: number
  daily_time: string
  run_at: number
  timezone_offset: number
  concurrency: number
  timeout_seconds: number
  record_to_health: boolean
  last_triggered_at?: number
  once_completed_at?: number
}

export interface ChannelHealthTextTestItemResult {
  channel_id: number
  channel_name?: string
  channel_groups?: string[]
  channel_type: number
  model_name: string
  case_id?: string
  case_title?: string
  case_category?: ChannelHealthTextTestCaseCategory | string
  case_difficulty?: ChannelHealthTextTestCaseDifficulty | string
  case_weight?: number
  expected_answer?: string
  success: boolean
  answer_matched?: boolean | null
  latency_ms: number
  prompt_tokens?: number
  completion_tokens?: number
  reasoning_tokens?: number
  reasoning_effort?: string
  reply_preview?: string
  reasoning_preview?: string
  status_code?: number
  error_code?: string
  error_message?: string
  tested_at: number
}

export interface ChannelHealthTextTestScoreRow {
  channel_id: number
  channel_groups: string[]
  channel_type: number
  model_name: string
  total_cases: number
  passed_cases: number
  failed_cases: number
  mismatched_cases: number
  score: number
  earned_weight: number
  total_weight: number
  avg_latency_ms: number
  avg_reasoning_tokens: number
  total_tokens: number
  suspected_degrade: boolean
  category_scores?: Record<string, number>
}

export interface ChannelHealthTextTestRun {
  id: string
  trigger: 'scheduled' | 'manual' | string
  prompt: string
  case_count?: number
  score?: number
  suspected_degrades?: number
  reasoning_effort?: string
  thinking_budget?: number | null
  expected_answer?: string
  match_mode?: string
  started_at: number
  finished_at: number
  duration_ms: number
  total: number
  succeeded: number
  failed: number
  mismatched?: number
  scoreboard?: ChannelHealthTextTestScoreRow[]
  items: ChannelHealthTextTestItemResult[]
}

export interface ChannelHealthTextTestChannelOption {
  id: number
  name?: string
  type: number
  status: number
  groups?: string[]
  test_model?: string
  models: string[]
}

export interface ChannelHealthTextTestPayload {
  config: ChannelHealthTextTestConfig
  running: boolean
  next_run_at: number
  runs: ChannelHealthTextTestRun[]
  available_models: string[]
  available_groups?: string[]
  channels: ChannelHealthTextTestChannelOption[]
}

export interface ChannelHealthTextTestRunPayload extends ChannelHealthTextTestPayload {
  run: ChannelHealthTextTestRun
}
