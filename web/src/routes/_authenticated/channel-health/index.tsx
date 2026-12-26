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
import { createFileRoute, redirect } from '@tanstack/react-router'
import z from 'zod'

import { ChannelHealthPage } from '@/features/channels/channel-health-page'
import { ROLE } from '@/lib/roles'
import { useAuthStore } from '@/stores/auth-store'

const channelHealthSearchSchema = z.object({
  channelId: z.coerce.number().int().positive().optional().catch(undefined),
  window: z
    .enum(['15m', '1h', '6h', '24h', '7d'])
    .optional()
    .catch(undefined),
})

function ChannelHealthRouteComponent() {
  const search = Route.useSearch()
  return (
    <ChannelHealthPage
      initialChannelId={search.channelId}
      initialWindow={search.window}
    />
  )
}

export const Route = createFileRoute('/_authenticated/channel-health/')({
  beforeLoad: () => {
    const { auth } = useAuthStore.getState()

    if (!auth.user || auth.user.role < ROLE.ADMIN) {
      throw redirect({
        to: '/403',
      })
    }
  },
  validateSearch: channelHealthSearchSchema,
  component: ChannelHealthRouteComponent,
})
