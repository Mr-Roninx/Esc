/** Refuses a value that is not one of the choices, instead of quietly using another. */
export function oneOf<T extends string>(option: string, value: string, choices: readonly T[]): T {
  if ((choices as readonly string[]).includes(value)) return value as T
  throw new Error(`Unknown ${option} "${value}". Use one of: ${choices.join(', ')}.`)
}
