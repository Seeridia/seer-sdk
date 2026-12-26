import type { AdmissionAdapter } from '@seeridia/authority-server'
export interface AdmissionOptions {
  serviceOrigin: string
  serviceKey: string
  cert: Buffer | string
  key: Buffer | string
  ca: Buffer | string
  timeoutMs?: number
}
export function createAdmission(
  options: AdmissionOptions,
): AdmissionAdapter & { drainNotices(invalidate: (accessId: string) => Promise<void>): Promise<number> }
