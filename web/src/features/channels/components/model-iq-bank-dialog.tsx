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
import { FolderPlus, Pencil } from 'lucide-react'
import { useId, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { Dialog } from '@/components/dialog'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { Textarea } from '@/components/ui/textarea'

import { IQ_SUITE_TEMPLATES } from '../lib/model-iq-presets'

export type IqBankSeedSource = 'blank' | 'current' | string

interface ModelIqBankDialogProps {
  open: boolean
  mode: 'create' | 'edit'
  initialName?: string
  initialDescription?: string
  initialSource?: IqBankSeedSource
  onOpenChange: (open: boolean) => void
  onSubmit: (values: {
    name: string
    description: string
    source: IqBankSeedSource
  }) => void
}

export function ModelIqBankDialog(props: ModelIqBankDialogProps) {
  const { t } = useTranslation()
  const idPrefix = useId()
  const [name, setName] = useState(props.initialName ?? '')
  const [description, setDescription] = useState(props.initialDescription ?? '')
  const [source, setSource] = useState<IqBankSeedSource>(
    props.initialSource ?? 'blank'
  )

  const sourceLabels: Record<string, string> = {
    blank: t('Blank Bank (1 starter question)'),
    current: t('Clone Current Active Bank'),
    ...Object.fromEntries(
      IQ_SUITE_TEMPLATES.map((tpl) => [tpl.id, t(tpl.labelKey)])
    ),
  }

  const trimmedName = name.trim()
  const isCreate = props.mode === 'create'

  const handleSubmit = (event: React.FormEvent) => {
    event.preventDefault()
    if (!trimmedName) return
    props.onSubmit({
      name: trimmedName,
      description: description.trim(),
      source,
    })
  }

  return (
    <Dialog
      open={props.open}
      onOpenChange={props.onOpenChange}
      title={
        <span className='flex items-center gap-2'>
          {isCreate ? (
            <FolderPlus className='text-primary size-4' />
          ) : (
            <Pencil className='text-primary size-4' />
          )}
          <span>
            {isCreate ? t('Create Question Bank') : t('Edit Question Bank')}
          </span>
        </span>
      }
      description={
        isCreate
          ? t(
              'Create a reusable custom IQ question bank. You can switch between banks anytime without losing questions.'
            )
          : t('Update the name and description of this custom question bank.')
      }
      contentClassName='sm:max-w-lg'
      footer={
        <div className='flex items-center justify-end gap-2'>
          <Button
            type='button'
            variant='outline'
            size='sm'
            onClick={() => props.onOpenChange(false)}
          >
            {t('Cancel')}
          </Button>
          <Button
            type='submit'
            form={`${idPrefix}-bank-form`}
            size='sm'
            disabled={!trimmedName}
          >
            {isCreate ? t('Create Bank') : t('Save Changes')}
          </Button>
        </div>
      }
    >
      <form
        id={`${idPrefix}-bank-form`}
        onSubmit={handleSubmit}
        className='space-y-4'
      >
        <div className='space-y-1.5'>
          <Label htmlFor={`${idPrefix}-bank-name`} className='text-xs'>
            {t('Question Bank Name')}
          </Label>
          <Input
            id={`${idPrefix}-bank-name`}
            value={name}
            onChange={(event) => setName(event.target.value)}
            maxLength={80}
            placeholder={t('e.g. Coding & Debugging Anti-Downgrade Bank')}
            className='h-9 text-xs'
            autoFocus
          />
        </div>

        <div className='space-y-1.5'>
          <Label htmlFor={`${idPrefix}-bank-desc`} className='text-xs'>
            {t('Description (Optional)')}
          </Label>
          <Textarea
            id={`${idPrefix}-bank-desc`}
            value={description}
            onChange={(event) => setDescription(event.target.value)}
            maxLength={300}
            rows={2}
            placeholder={t(
              'Describe what capabilities or downgrade risks this question bank targets...'
            )}
            className='resize-none text-xs'
          />
        </div>

        {isCreate && (
          <div className='space-y-1.5'>
            <Label htmlFor={`${idPrefix}-bank-source`} className='text-xs'>
              {t('Initial Questions')}
            </Label>
            <Select
              value={source}
              onValueChange={(value) => {
                if (value) {
                  setSource(value)
                }
              }}
              items={sourceLabels}
            >
              <SelectTrigger
                id={`${idPrefix}-bank-source`}
                className='h-9 text-xs'
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value='blank' className='text-xs'>
                  {sourceLabels.blank}
                </SelectItem>
                <SelectItem value='current' className='text-xs'>
                  {sourceLabels.current}
                </SelectItem>
                {IQ_SUITE_TEMPLATES.map((tpl) => (
                  <SelectItem key={tpl.id} value={tpl.id} className='text-xs'>
                    {t(tpl.labelKey)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        )}
      </form>
    </Dialog>
  )
}
