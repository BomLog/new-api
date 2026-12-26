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
import { Card, CardContent, CardFooter, CardHeader } from '@/components/ui/card'
import { Skeleton } from '@/components/ui/skeleton'

import { VIEW_MODES, type ViewMode } from '../constants'

export interface LoadingSkeletonProps {
  viewMode?: ViewMode
}

export function LoadingSkeleton(props: LoadingSkeletonProps) {
  return (
    <div aria-busy='true'>
      <div className='mx-auto mb-6 flex max-w-4xl flex-col items-center pt-4 sm:mb-8 sm:pt-8'>
        <div className='mb-4 flex items-center gap-2'>
          <Skeleton className='h-6 w-44 rounded-full' />
          <Skeleton className='h-6 w-24 rounded-full' />
        </div>
        <Skeleton className='h-[clamp(2.2rem,5vw,3.5rem)] w-52 max-w-full rounded-xl sm:w-64' />
        <Skeleton className='mt-3 h-4 w-full max-w-xl' />
        <Skeleton className='mt-5 h-12 w-full max-w-2xl rounded-2xl' />
        <div className='mt-4 flex flex-wrap justify-center gap-1.5'>
          {Array.from({ length: 6 }, (_, index) => (
            <Skeleton key={index} className='h-8 w-24 rounded-full' />
          ))}
        </div>
      </div>

      <div className='grid gap-5 xl:grid-cols-[276px_minmax(0,1fr)]'>
        <div className='border-border/70 hidden self-start rounded-2xl border p-4 xl:block'>
          <div className='mb-3 flex items-center justify-between border-b pb-3'>
            <Skeleton className='h-6 w-20 rounded-lg' />
            <Skeleton className='h-6 w-14 rounded-lg' />
          </div>
          <div className='space-y-3 border-b py-3'>
            <Skeleton className='h-4 w-16' />
            <div className='space-y-1.5'>
              <Skeleton className='h-8 w-full rounded-xl' />
              <Skeleton className='h-8 w-full rounded-xl' />
              <Skeleton className='h-8 w-full rounded-xl' />
            </div>
          </div>
          <div className='space-y-3 border-b py-3'>
            <Skeleton className='h-4 w-20' />
            <div className='space-y-1.5'>
              <Skeleton className='h-8 w-full rounded-xl' />
              <Skeleton className='h-8 w-full rounded-xl' />
              <Skeleton className='h-8 w-full rounded-xl' />
            </div>
          </div>
          <div className='space-y-3 pt-3'>
            <Skeleton className='h-4 w-16' />
            <div className='grid grid-cols-2 gap-1.5'>
              <Skeleton className='col-span-2 h-8 rounded-xl' />
              <Skeleton className='h-8 rounded-xl' />
              <Skeleton className='h-8 rounded-xl' />
              <Skeleton className='h-8 rounded-xl' />
              <Skeleton className='h-8 rounded-xl' />
            </div>
          </div>
        </div>

        <div className='flex min-w-0 flex-col gap-4'>
          <div className='border-border/70 flex flex-wrap items-center justify-between gap-3 rounded-2xl border px-4 py-3'>
            <Skeleton className='h-7 w-24' />
            <div className='flex flex-wrap gap-2'>
              <Skeleton className='h-8 w-32 rounded-lg' />
              <Skeleton className='h-8 w-20 rounded-lg' />
              <Skeleton className='h-8 w-24 rounded-lg' />
            </div>
          </div>

          {props.viewMode === VIEW_MODES.TABLE ? (
            <div className='border-border/70 overflow-hidden rounded-2xl border'>
              {Array.from({ length: 10 }, (_, index) => (
                <div
                  key={index}
                  className='flex gap-4 border-b p-4 last:border-0'
                >
                  <Skeleton className='h-5 w-40 max-w-full' />
                  <Skeleton className='h-5 flex-1' />
                  <Skeleton className='h-5 w-20' />
                </div>
              ))}
            </div>
          ) : (
            <div className='grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3'>
              {Array.from({ length: 6 }, (_, index) => (
                <Card
                  key={index}
                  className='border-border/70 gap-3 rounded-2xl'
                >
                  <CardHeader className='flex flex-row gap-3 pb-0'>
                    <Skeleton className='size-11 shrink-0 rounded-xl' />
                    <div className='flex min-w-0 flex-1 flex-col gap-2'>
                      <Skeleton className='h-5 w-40 max-w-full' />
                      <Skeleton className='h-3 w-20' />
                    </div>
                    <Skeleton className='size-7 shrink-0 rounded-lg' />
                  </CardHeader>
                  <CardContent className='flex flex-1 flex-col gap-3'>
                    <div className='flex flex-col gap-2'>
                      <Skeleton className='h-3.5 w-full' />
                      <Skeleton className='h-3.5 w-4/5' />
                      <div className='flex gap-1.5 pt-0.5'>
                        <Skeleton className='h-5 w-14 rounded-md' />
                        <Skeleton className='h-5 w-16 rounded-md' />
                        <Skeleton className='h-5 w-14 rounded-md' />
                      </div>
                    </div>
                    <div className='border-border/55 bg-muted/25 mt-auto flex flex-col gap-2 rounded-xl border p-3'>
                      <Skeleton className='h-4 w-16' />
                      <div className='grid grid-cols-3 gap-3'>
                        <Skeleton className='h-9 rounded-md' />
                        <Skeleton className='h-9 rounded-md' />
                        <Skeleton className='h-9 rounded-md' />
                      </div>
                    </div>
                    <div className='grid grid-cols-2 gap-3'>
                      <Skeleton className='h-4 w-28 max-w-full' />
                      <Skeleton className='h-4 w-28 max-w-full' />
                    </div>
                  </CardContent>
                  <CardFooter className='border-0 bg-transparent pt-0'>
                    <div className='border-border/55 flex w-full items-center justify-between gap-3 border-t pt-2.5'>
                      <div className='flex items-start gap-5'>
                        <div className='flex w-24 shrink-0 flex-col gap-1'>
                          <Skeleton className='h-4 w-10' />
                          <div className='flex h-3 items-center justify-between'>
                            {Array.from({ length: 24 }, (_, bar) => (
                              <Skeleton
                                key={bar}
                                className='h-full w-[3px] rounded-xs'
                              />
                            ))}
                          </div>
                        </div>
                        <Skeleton className='h-8 w-6' />
                        <Skeleton className='h-8 w-8' />
                      </div>
                      <Skeleton className='h-7 w-14 rounded-lg' />
                    </div>
                  </CardFooter>
                </Card>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
