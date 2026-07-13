const UNITS = ['B', 'KB', 'MB', 'GB', 'TB']

export function formatBytes(bytes: number): string {
  if (bytes <= 0) return '0 B'
  const i = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), UNITS.length - 1)
  const value = bytes / 1024 ** i
  return `${value >= 100 ? Math.round(value) : value.toFixed(1)} ${UNITS[i]}`
}

/** Splits a formatted size into [number, unit] for separate styling. */
export function formatBytesParts(bytes: number): [string, string] {
  const [num, unit] = formatBytes(bytes).split(' ')
  return [num, unit]
}
