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
import { cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { afterEach, expect, test } from 'vitest'

import { RequestPluginConfigForm } from '../components/request-plugin-config-form'
import {
  fromRequestPluginConfigDraft,
  requestPluginConfigDefaults,
  toRequestPluginConfigDraft,
} from '../lib/request-plugins'
import type { RequestPluginConfigSchema } from '../types'

const universalModerationSchema: RequestPluginConfigSchema = {
  type: 'object',
  properties: {
    actionMode: {
      type: 'string',
      title: 'Action mode',
      enum: ['reject', 'audit'],
      default: 'reject',
    },
    cloudTriggerMode: {
      type: 'string',
      title: 'Cloud moderation trigger',
      enum: ['always', 'smart', 'local_only'],
      default: 'always',
    },
    routingStrategy: {
      type: 'string',
      title: 'Moderation channel routing',
      enum: ['domestic_primary', 'omni_primary', 'both'],
      default: 'domestic_primary',
      visibleWhen: {
        cloudTriggerMode: ['always', 'smart'],
        enableDomestic: [true],
        enableOmni: [true],
      },
    },
    enableDomestic: {
      type: 'boolean',
      title: 'Enable domestic moderation',
      default: false,
    },
    domesticProvider: {
      type: 'string',
      title: 'Domestic moderation provider',
      enum: ['aliyun_green', 'tencent_tms'],
      default: 'aliyun_green',
      visibleWhen: { enableDomestic: [true] },
    },
    aliyunUrl: {
      type: 'string',
      format: 'url',
      title: 'Aliyun endpoint URL',
      default: 'https://green-cip.cn-shanghai.aliyuncs.com/',
      visibleWhen: {
        enableDomestic: [true],
        domesticProvider: ['aliyun_green'],
      },
    },
    enableOmni: {
      type: 'boolean',
      title: 'Enable OpenAI Omni moderation',
      default: true,
    },
    omniUrl: {
      type: 'string',
      format: 'url',
      title: 'OpenAI Omni URL',
      default: 'https://api.openai.com/v1/moderations',
      visibleWhen: { enableOmni: [true] },
    },
    localJailbreakGuard: {
      type: 'boolean',
      title: 'Local anti-jailbreak pre-filter',
      default: true,
    },
    replies: {
      type: 'boolean',
      title: 'Moderate model replies',
      default: false,
    },
    emailNotifyEnabled: {
      type: 'boolean',
      title: 'Email user on violation',
      default: false,
    },
  },
}

function Harness(props: { initial?: Record<string, unknown> }) {
  const [draft, setDraft] = useState(() =>
    toRequestPluginConfigDraft(
      universalModerationSchema,
      props.initial ?? requestPluginConfigDefaults(universalModerationSchema)
    )
  )
  const parsed = fromRequestPluginConfigDraft(universalModerationSchema, draft)
  return (
    <RequestPluginConfigForm
      pluginKey='universal-moderation'
      schema={universalModerationSchema}
      draft={draft}
      errors={parsed.errors}
      showAllErrors
      onChange={setDraft}
    />
  )
}

afterEach(() => {
  cleanup()
})

test('separates domestic and OpenAI Omni settings into dedicated tabs and supports single or dual channel enablement', async () => {
  const user = userEvent.setup()
  render(<Harness />)

  // Default state: only OpenAI Omni enabled -> routingStrategy stays hidden in General tab.
  expect(screen.getByRole('tab', { name: /General/i })).toBeInTheDocument()
  expect(screen.getByRole('tab', { name: /Domestic/i })).toBeInTheDocument()
  expect(screen.getByRole('tab', { name: /OpenAI Omni/i })).toBeInTheDocument()
  expect(screen.getByRole('tab', { name: /Local guard/i })).toBeInTheDocument()
  expect(
    screen.getByRole('tab', { name: /Reply & email/i })
  ).toBeInTheDocument()
  expect(screen.getByText('OpenAI Omni only')).toBeInTheDocument()
  expect(screen.queryByText('Moderation channel routing')).toBeNull()
  expect(screen.queryByText('Aliyun endpoint URL')).toBeNull()
  expect(screen.queryByText('OpenAI Omni URL')).toBeNull()

  // Domestic tab shows only domestic controls (never mixes Omni fields).
  await user.click(screen.getByRole('tab', { name: /Domestic/i }))
  expect(screen.getByText('Enable domestic moderation')).toBeInTheDocument()
  expect(screen.queryByText('OpenAI Omni URL')).toBeNull()
  expect(screen.queryByText('Aliyun endpoint URL')).toBeNull()

  // Turn on domestic moderation -> both channels active!
  await user.click(
    screen.getByRole('switch', { name: /Enable domestic moderation/i })
  )
  expect(screen.getByText('Aliyun endpoint URL')).toBeInTheDocument()
  expect(screen.getByText('Dual channels active')).toBeInTheDocument()

  // Switching to General now shows channel routing because both channels are enabled.
  await user.click(screen.getByRole('tab', { name: /General/i }))
  expect(screen.getByText('Moderation channel routing')).toBeInTheDocument()

  // OpenAI Omni tab shows only Omni controls and can be turned off for domestic-only mode.
  await user.click(screen.getByRole('tab', { name: /OpenAI Omni/i }))
  expect(screen.getByText('OpenAI Omni URL')).toBeInTheDocument()
  expect(screen.queryByText('Aliyun endpoint URL')).toBeNull()
  await user.click(
    screen.getByRole('switch', { name: /Enable OpenAI Omni moderation/i })
  )
  expect(screen.queryByText('OpenAI Omni URL')).toBeNull()
  expect(screen.getByText('Domestic only')).toBeInTheDocument()
})
