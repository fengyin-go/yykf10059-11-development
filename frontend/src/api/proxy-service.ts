import { listRows, saveRows } from '@/data/local-store'
import type { EntryRow } from '@/data/types'
import { formatDateTime } from '@/domain/proxy/catalog'
import {
  ProxyEngine,
  computeStats,
  compareArrivalOrder,
  type AddEvidenceInput,
  type ConfirmMaterialInput,
  type DispatchInput,
  type DrillRaceInput,
  type ReassignInput,
  type ReopenInput,
  type RegisterCredentialInput,
  type RecordWitnessInput,
  type RevokeInput,
  type SharePhotoInput,
  type SubmitWriteOffInput,
} from '@/domain/proxy/engine'
import { buildSeedLedger } from '@/domain/proxy/seed'
import type { Ledger, OpResult, WriteOff } from '@/domain/proxy/types'

/**
 * 代巡核销台账的本地服务：
 * - 独立持久化键 patrol-notes:proxy-ledger:v1（首次打开播种题目场景）；
 * - 所有动作走纯领域引擎，落盘后返回 OpResult；
 * - 浏览器下挂 window.__PROXY_PATROL__，供外部自检/自动化直接驱动。
 */
const STORAGE_KEY = 'patrol-notes:proxy-ledger:v1'

function readRaw(): Ledger | null {
  if (typeof window === 'undefined' || !window.localStorage) return null
  const raw = window.localStorage.getItem(STORAGE_KEY)
  if (!raw) return null
  try {
    const parsed = JSON.parse(raw) as Ledger
    if (!parsed || parsed.schema !== 1 || !Array.isArray(parsed.credentials)) return null
    return parsed
  } catch {
    return null
  }
}

export function loadProxyLedger(): Ledger {
  const existing = readRaw()
  if (existing) return existing
  const seeded = buildSeedLedger()
  saveProxyLedger(seeded)
  return seeded
}

export function saveProxyLedger(ledger: Ledger): void {
  if (typeof window === 'undefined' || !window.localStorage) return
  window.localStorage.setItem(STORAGE_KEY, JSON.stringify(ledger))
}

export function resetProxyLedger(): Ledger {
  const seeded = buildSeedLedger()
  saveProxyLedger(seeded)
  return seeded
}

/** 在当前台账上执行一次引擎命令并落盘。 */
function run<T>(fn: (engine: ProxyEngine) => OpResult<T>): OpResult<T> {
  const ledger = loadProxyLedger()
  const engine = new ProxyEngine(ledger)
  const result = fn(engine)
  saveProxyLedger(engine.state)
  return result
}

/** 核销成功后把结果回写（镜像）到既有「签到记录」模块，体现跨模块路线/台账联动。 */
async function mirrorWriteOffToCheckin(wo: WriteOff): Promise<void> {
  try {
    const rows = await listRows('checkin')
    if (rows.some((r) => String(r['登记编号'] ?? '') === wo.id)) return
    const id = Math.max(0, ...rows.map((r) => Number(r.id) || 0)) + 1
    const row: EntryRow = {
      id,
      status: '已确认',
      pending: false,
      abnormal: false,
      '签到时间': formatDateTime(wo.siteOperationTime ?? wo.signedAt),
      '签到位点': wo.stationName,
      '巡检人员': wo.writer.name,
      '设备编号': wo.credentialNo,
      '登记编号': wo.id,
      '负责人': wo.authSnapshot.registeredBy.name,
      '生效版本': `v${wo.authSnapshot.version}`,
      '附注': `代巡核销回写路线待办 ${wo.occurrenceCode}｜授权 ${wo.areaName}·${wo.shift}｜原签号 ${wo.signNo}｜名额 ${wo.quotaSlotNo}`,
    }
    await saveRows('checkin', [...rows, row])
  } catch {
    // 镜像失败不影响代巡台账本身的最终有效性
  }
}

export const proxyApi = {
  storageKey: STORAGE_KEY,
  load: loadProxyLedger,
  reset: resetProxyLedger,
  stats: (ledger?: Ledger) => computeStats(ledger ?? loadProxyLedger()),
  compareArrivalOrder,
  registerCredential: (input: RegisterCredentialInput) => run((e) => e.registerCredential(input)),
  reassignHolder: (id: string, input: ReassignInput) => run((e) => e.reassignHolder(id, input)),
  deliverChange: (id: string, kind: 'reassignment' | 'revocation', at?: number | string) =>
    run((e) => e.deliverChange(id, kind, at)),
  revokeCredential: (id: string, input: RevokeInput) => run((e) => e.revokeCredential(id, input)),
  reopenCredential: (id: string, input: ReopenInput) => run((e) => e.reopenCredential(id, input)),
  dispatchNextStation: (id: string, input: DispatchInput) => run((e) => e.dispatchNextStation(id, input)),
  addEvidence: (input: AddEvidenceInput) => run((e) => e.addEvidence(input)),
  confirmMaterial: (id: string, input: ConfirmMaterialInput = {}) => run((e) => e.confirmMaterial(id, input)),
  sharePhoto: (id: string, input: SharePhotoInput) => run((e) => e.sharePhoto(id, input)),
  recordWitness: (input: RecordWitnessInput) => run((e) => e.recordWitness(input)),
  submitWriteOff: (input: SubmitWriteOffInput) => {
    const result = run((e) => e.submitWriteOff(input))
    if (result.ok && result.data && !result.duplicated) {
      void mirrorWriteOffToCheckin(result.data as WriteOff)
    }
    return result
  },
  repeatSignNo: (writeOffId: string, at?: number | string) => {
    const result = run((e) => e.repeatSignNo(writeOffId, at))
    if (result.ok && result.data && !result.duplicated) {
      void mirrorWriteOffToCheckin(result.data as WriteOff)
    }
    return result
  },
  reconcile: (at?: number | string) => run((e) => e.reconcile(at)),
  buildRuling: (id: string, foremanId?: string, at?: number | string) =>
    run((e) => e.buildRuling(id, foremanId, at)),
  reopenBrief: (id: string) => run((e) => e.reopenBrief(id)),
  traceDispatch: (id: string) => run((e) => e.traceDispatch(id)),
  auditWriteOff: (id: string) => run((e) => e.auditWriteOff(id)),
  startDrillRace: (input: DrillRaceInput = {}) => run((e) => e.startDrillRace(input)),
  /** 导出审计 JSON 文本 */
  exportAuditJson: (): string => JSON.stringify(loadProxyLedger(), null, 2),
}

export type ProxyApi = typeof proxyApi

// 程序化对接桥（自动化自检 / 外部测试可通过 window.__PROXY_PATROL__ 驱动）
if (typeof globalThis !== 'undefined') {
  ;(globalThis as unknown as { __PROXY_PATROL__?: ProxyApi }).__PROXY_PATROL__ = proxyApi
}
