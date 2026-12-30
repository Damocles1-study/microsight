export type Health = { service: 'MicroSight', status: 'ok', version: string, checked_at: string }

export function isHealthy(data: Partial<Health> | null): data is Health {
  return data?.service === 'MicroSight' && data.status === 'ok'
    && typeof data.version === 'string' && data.version.length > 0
    && typeof data.checked_at === 'string' && Number.isFinite(Date.parse(data.checked_at))
}

export async function checkHealth(signal: AbortSignal) {
  const response = await fetch('/api/v1/health', { signal, cache: 'no-store' })
  if (!response.ok) throw Error('HTTP ' + response.status)
  const data = await response.json()
  if (!isHealthy(data)) throw Error('Invalid service response')
  return data
}
