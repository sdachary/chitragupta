// ponytail: single home for whole-number/price validators shared by the
// billing and purchase flows (previously byte-identical copies).
export const validateWholeNumber = (value: string): number => {
  const parsed = parseInt(value, 10)
  return isNaN(parsed) ? 0 : Math.max(1, parsed)
}

export const validatePrice = (value: string): string => {
  const parsed = parseFloat(value)
  return isNaN(parsed) ? '' : value
}
