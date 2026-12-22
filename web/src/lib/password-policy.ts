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

export const ACCOUNT_PASSWORD_MIN_LENGTH = 8
export const ACCOUNT_PASSWORD_MAX_LENGTH = 128
export const NEW_USER_PASSWORD_MIN_CATEGORIES = 2

export const ACCOUNT_PASSWORD_LENGTH_ERROR =
  'Password must contain between 8 and 128 characters.'
export const NEW_USER_PASSWORD_COMPLEXITY_ERROR =
  'Password must include at least 2 of the following: uppercase letters, lowercase letters, numbers, or symbols.'

const UPPERCASE_PATTERN = /\p{Lu}/u
const LOWERCASE_PATTERN = /\p{Ll}/u
const DIGIT_PATTERN = /\p{N}/u
const SYMBOL_PATTERN = /[\p{P}\p{S}]/u

export type PasswordCharacterCategory =
  | 'uppercase'
  | 'lowercase'
  | 'digit'
  | 'symbol'

export type PasswordCharacterCategories = {
  uppercase: boolean
  lowercase: boolean
  digit: boolean
  symbol: boolean
  count: number
}

// Match the backend's Unicode character count without modifying the password.
export function countPasswordCharacters(password: string): number {
  return [...password].length
}

// Match the backend's Unicode general categories (Lu, Ll, N, P/S).
export function detectPasswordCharacterCategories(
  password: string
): PasswordCharacterCategories {
  const uppercase = UPPERCASE_PATTERN.test(password)
  const lowercase = LOWERCASE_PATTERN.test(password)
  const digit = DIGIT_PATTERN.test(password)
  const symbol = SYMBOL_PATTERN.test(password)
  const count =
    Number(uppercase) + Number(lowercase) + Number(digit) + Number(symbol)
  return { uppercase, lowercase, digit, symbol, count }
}

export function getNewUserPasswordError(password: string): string | null {
  const length = countPasswordCharacters(password)
  if (
    length < ACCOUNT_PASSWORD_MIN_LENGTH ||
    length > ACCOUNT_PASSWORD_MAX_LENGTH
  ) {
    return ACCOUNT_PASSWORD_LENGTH_ERROR
  }
  if (
    detectPasswordCharacterCategories(password).count <
    NEW_USER_PASSWORD_MIN_CATEGORIES
  ) {
    return NEW_USER_PASSWORD_COMPLEXITY_ERROR
  }
  return null
}

export const accountPasswordSchema = z.string().refine((password) => {
  const length = countPasswordCharacters(password)
  return (
    length >= ACCOUNT_PASSWORD_MIN_LENGTH &&
    length <= ACCOUNT_PASSWORD_MAX_LENGTH
  )
}, ACCOUNT_PASSWORD_LENGTH_ERROR)

export const newUserPasswordSchema = z.string().superRefine((password, ctx) => {
  const error = getNewUserPasswordError(password)
  if (error) {
    ctx.addIssue({
      code: 'custom',
      message: error,
    })
  }
})
