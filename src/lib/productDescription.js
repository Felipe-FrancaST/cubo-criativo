// Keep the administrator’s text layout; normalize only platform line endings.
export function normalizeProductDescription(value) {
  if (value === null || value === undefined) return ''
  const text = String(value).replace(/\r\n?/g, '\n')
  const trimmed = text.trim()
  // Older records may contain a placeholder rather than a description.
  return !trimmed || trimmed.toUpperCase() === 'EMPTY' ? '' : text
}
