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
import type { TFunction } from 'i18next'

import type { NameRule, ModelStatus, SyncSource } from './types'

// ============================================================================
// Pagination
// ============================================================================

export const DEFAULT_PAGE_SIZE = 20

// ============================================================================
// Name Rule Options
// ============================================================================

export function getNameRuleOptions(t: TFunction) {
  return [
    { label: t('Exact Match'), value: 0 as NameRule },
    { label: t('Prefix Match'), value: 1 as NameRule },
    { label: t('Contains Match'), value: 2 as NameRule },
    { label: t('Suffix Match'), value: 3 as NameRule },
  ] as const
}

export function getNameRuleConfig(
  t: TFunction
): Record<NameRule, { label: string; color: string; description: string }> {
  return {
    0: {
      label: t('Exact'),
      color: 'green',
      description: t('Match model name exactly'),
    },
    1: {
      label: t('Prefix'),
      color: 'blue',
      description: t('Match models starting with this name'),
    },
    2: {
      label: t('Contains'),
      color: 'orange',
      description: t('Match models containing this name'),
    },
    3: {
      label: t('Suffix'),
      color: 'purple',
      description: t('Match models ending with this name'),
    },
  }
}

// ============================================================================
// Model Status
// ============================================================================

export function getModelStatusOptions(t: TFunction) {
  return [
    { label: t('All Status'), value: 'all' },
    { label: t('Shown'), value: 'enabled' },
    { label: t('Not shown'), value: 'disabled' },
  ] as const
}

export function getModelStatusConfig(
  t: TFunction
): Record<ModelStatus, { label: string; variant: 'success' | 'neutral' }> {
  return {
    1: { label: t('Shown'), variant: 'success' },
    0: { label: t('Not shown'), variant: 'neutral' },
  }
}

// ============================================================================
// Sync Status Options
// ============================================================================

export function getSyncStatusOptions(t: TFunction) {
  return [
    { label: t('All Sync Status'), value: 'all' },
    { label: t('Official Sync'), value: 'yes' },
    { label: t('No Sync'), value: 'no' },
  ] as const
}

// ============================================================================
// Deployment Status
// ============================================================================

export function getDeploymentStatusOptions(t: TFunction) {
  return [
    { label: t('All Status'), value: 'all' },
    { label: t('Running'), value: 'running' },
    { label: t('Completed'), value: 'completed' },
    { label: t('Failed'), value: 'failed' },
    { label: t('Deployment requested'), value: 'deployment requested' },
    { label: t('Termination requested'), value: 'termination requested' },
    { label: t('Destroyed'), value: 'destroyed' },
  ] as const
}

export function getDeploymentStatusConfig(t: TFunction): Record<
  string,
  {
    label: string
    variant: 'success' | 'neutral' | 'warning' | 'danger'
  }
> {
  return {
    running: { label: t('Running'), variant: 'success' },
    completed: { label: t('Completed'), variant: 'success' },
    failed: { label: t('Failed'), variant: 'danger' },
    error: { label: t('Failed'), variant: 'danger' },
    destroyed: { label: t('Destroyed'), variant: 'danger' },
    'deployment requested': {
      label: t('Deployment requested'),
      variant: 'warning',
    },
    'termination requested': {
      label: t('Termination requested'),
      variant: 'warning',
    },
  }
}

// ============================================================================
// Quota Type
// ============================================================================

export function getQuotaTypeConfig(
  t: TFunction
): Record<number, { label: string; color: string }> {
  return {
    0: { label: t('Usage-based'), color: 'violet' },
    1: { label: t('Per-call'), color: 'teal' },
  }
}

// ============================================================================
// Endpoint Templates
// ============================================================================

export const ENDPOINT_TEMPLATES: Record<
  string,
  { path: string; method: string }
> = {
  openai: { path: '/v1/chat/completions', method: 'POST' },
  'openai-response': { path: '/v1/responses', method: 'POST' },
  anthropic: { path: '/v1/messages', method: 'POST' },
  gemini: { path: '/v1beta/models/{model}:generateContent', method: 'POST' },
  'jina-rerank': { path: '/rerank', method: 'POST' },
  'image-generation': { path: '/v1/images/generations', method: 'POST' },
  embeddings: { path: '/v1/embeddings', method: 'POST' },
}

// ============================================================================
// Sync Locale Options
// ============================================================================

export function getSyncLocaleOptions(t: TFunction) {
  return [
    { label: t('Chinese'), value: 'zh' },
    { label: t('English'), value: 'en' },
    { label: t('Japanese'), value: 'ja' },
  ] as const
}

export function getSyncSourceOptions(t: TFunction) {
  return [
    {
      label: t('Multi-source Auto (Recommended)'),
      value: 'auto' as SyncSource,
      description: t(
        'Aggregate Official, models.dev, OpenRouter, LiteLLM, and local inference with fuzzy matching.'
      ),
      disabled: false,
    },
    {
      label: t('Official Repository'),
      value: 'official' as SyncSource,
      description: t('Sync from the public upstream metadata repository.'),
      disabled: false,
    },
    {
      label: 'models.dev',
      value: 'models_dev' as SyncSource,
      description: t(
        'Structured context limits, modalities, capabilities, and release dates.'
      ),
      disabled: false,
    },
    {
      label: 'OpenRouter',
      value: 'openrouter' as SyncSource,
      description: t(
        'Public model catalog with descriptions, context limits, and supported parameters.'
      ),
      disabled: false,
    },
    {
      label: 'LiteLLM',
      value: 'litellm' as SyncSource,
      description: t(
        'Community model specification table including vision, caching, and web search flags.'
      ),
      disabled: false,
    },
    {
      label: t('Local Smart Inference (Offline)'),
      value: 'local' as SyncSource,
      description: t(
        'Infer vendor, icon, endpoints, and baseline specs offline from model names.'
      ),
      disabled: false,
    },
  ] as const
}

export function getMetadataSourceLabel(t: TFunction, source?: string): string {
  switch (source) {
    case 'auto':
      return t('Multi-source Auto')
    case 'official':
      return t('Official Repository')
    case 'models_dev':
      return 'models.dev'
    case 'openrouter':
      return 'OpenRouter'
    case 'litellm':
      return 'LiteLLM'
    case 'local':
      return t('Local Inference')
    default:
      return source || '—'
  }
}

export const CONTEXT_LENGTH_PRESETS = [
  { label: '32K', value: 32_768 },
  { label: '128K', value: 128_000 },
  { label: '200K', value: 200_000 },
  { label: '1M', value: 1_048_576 },
] as const

export const MAX_OUTPUT_PRESETS = [
  { label: '4K', value: 4_096 },
  { label: '8K', value: 8_192 },
  { label: '16K', value: 16_384 },
  { label: '64K', value: 65_536 },
] as const

export function getModalityOptions(t: TFunction) {
  return [
    { value: 'text', label: t('Text') },
    { value: 'image', label: t('Image') },
    { value: 'audio', label: t('Audio') },
    { value: 'video', label: t('Video') },
    { value: 'file', label: t('File') },
  ] as const
}

export function getCapabilityOptions(t: TFunction) {
  return [
    { value: 'reasoning', label: t('Reasoning') },
    { value: 'vision', label: t('Vision') },
    { value: 'function_calling', label: t('Function calling') },
    { value: 'tools', label: t('Tools') },
    { value: 'structured_output', label: t('Structured output') },
    { value: 'json_mode', label: t('JSON mode') },
    { value: 'streaming', label: t('Streaming') },
    { value: 'caching', label: t('Prompt caching') },
    { value: 'web_search', label: t('Web search') },
    { value: 'code_interpreter', label: t('Code interpreter') },
    { value: 'system_prompt', label: t('System prompt') },
    { value: 'embeddings', label: t('Embeddings') },
  ] as const
}
