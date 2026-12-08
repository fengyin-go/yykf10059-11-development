import {
  AREA_NAME,
  PERSON_MAP,
  ROUTE_MAP,
  STATION_MAP,
  toTimestamp,
} from './catalog'
import { buildSeedLedger } from './seed'
import type {
  AuthSnapshot,
  Credential,
  Dispatch,
  DispatchTrace,
  EvidenceKind,
  ForemanRuling,
  HolderRef,
  Ledger,
  LedgerEvent,
  OpResult,
  ProxyStats,
  ReopenBrief,
  SiteEvidence,
  ShiftSegment,
  StationOccurrence,
  WitnessRecord,
  WriteOff,
  AuditView,
} from './types'

// ── 入参类型 ──
export interface RegisterCredentialInput {
  title?: string
  requestedByPersonId: string
  registeredByPersonId: string
  areaCode: Credential['areaCode']
  shift: ShiftSegment
  routeId: string
  holderPersonId: string
  quotaTotal?: number
  note?: string
  at?: number | string
}

export interface ReassignInput {
  byPersonId: string
  newHolderPersonId: string
  reason?: string
  /** 新归属是否已送达原持有人手机；默认未送达（地下离线窗口） */
  deliveredToOldHolder?: boolean
  at?: number | string
}

export interface RevokeInput {
  byPersonId: string
  reason?: string
  deliveredToHolder?: boolean
  at?: number | string
}

export interface ReopenInput {
  byPersonId: string
  holderPersonId?: string
  quotaTotal?: number
  purposeStationCode?: string
  title?: string
  note?: string
  at?: number | string
}

export interface DispatchInput {
  byPersonId: string
  stationCode: string
  assigneePersonId?: string
  note?: string
  at?: number | string
}

export interface AddEvidenceInput {
  kind: EvidenceKind
  personId: string
  stationCode: string
  shift?: ShiftSegment
  deviceId?: string
  deviceName?: string
  arrivalAt?: number | string | null
  arrivalTimeText?: string
  clockTrusted?: boolean
  clockNote?: string
  recordedAt?: number | string
  transmittedAt?: number | string
  signNo?: string
  paperNo?: string
  photoRef?: string
  occurrenceId?: string
  credentialId?: string
  note?: string
  at?: number | string
}

export interface ConfirmMaterialInput {
  byPersonId?: string
  status?: 'confirmed' | 'rejected'
  note?: string
  at?: number | string
}

export interface SharePhotoInput {
  withPersonId: string
  at?: number | string
}

export interface RecordWitnessInput {
  occurrenceId: string
  personId: string
  deviceId?: string
  evidenceIds?: string[]
  reason?: string
  note?: string
  at?: number | string
}

export interface SubmitWriteOffInput {
  signNo: string
  credentialId: string
  occurrenceId?: string
  stationCode?: string
  shift?: ShiftSegment
  writerPersonId: string
  deviceId?: string
  evidenceIds: string[]
  /** 签发时刻（现场当场签发）；默认当前 */
  at?: number | string
  /** 签发设备所知晓的凭据版本（模拟离线旧副本） */
  knownCredentialVersion?: number
}

export interface DrillRaceInput {
  byPersonId?: string
  title?: string
  at?: number | string
}

const nowOf = (value: number | string | undefined, fallback: number): number =>
  value === undefined ? fallback : (toTimestamp(value) ?? fallback)

const personRef = (personId: string): HolderRef => {
  const p = PERSON_MAP.get(personId)
  if (!p) throw new Error(`没有找到人员 ${personId}`)
  return { id: p.id, name: p.name, role: p.role }
}

const KIND_LABEL: Record<EvidenceKind, string> = {
  timed_checkin: '带时刻签到',
  paper_slip: '门房纸签',
  photo: '现场照片',
  receipt: '手机回执',
}

// ── 纯选择器 ──
export function quotaRemaining(cred: Credential): number {
  return cred.slots.filter((s) => s.status === 'free').length
}

export function credentialChainIds(state: Ledger, credentialId: string): string[] {
  const ids: string[] = []
  let current: Credential | undefined = state.credentials.find((c) => c.id === credentialId)
  const guard = new Set<string>()
  while (current && !guard.has(current.id)) {
    guard.add(current.id)
    ids.unshift(current.id)
    current = current.reopenedFromId
      ? state.credentials.find((c) => c.id === current!.reopenedFromId)
      : undefined
  }
  return ids
}

export function computeStats(state: Ledger): ProxyStats {
  const active = state.credentials.filter((c) => c.status === '有效')
  // 名额 KPI 只统计有效凭据：已撤销凭据的未用名额已冻结，不可再兑付
  const quotaTotal = active.reduce((s, c) => s + c.quotaTotal, 0)
  const quotaConsumed = active.reduce(
    (s, c) => s + c.slots.filter((slot) => slot.status === 'consumed').length,
    0,
  )
  return {
    credentialTotal: state.credentials.length,
    credentialActive: active.length,
    credentialRevoked: state.credentials.filter((c) => c.status === '已撤销').length,
    quotaTotal,
    quotaConsumed,
    quotaRemaining: Math.max(0, quotaTotal - quotaConsumed),
    occurrenceTotal: state.occurrences.length,
    occurrenceDone: state.occurrences.filter((o) => o.status === '已核销').length,
    occurrencePending: state.occurrences.filter((o) => o.status === '待核销').length,
    witnessCount: state.witnesses.length,
    evidenceCount: state.evidence.length,
    pendingMaterialCount: state.evidence.filter((e) => e.confirmation.status === 'unconfirmed').length,
    writeOffCount: state.writeOffs.length,
    duplicateCount: state.submissions.filter((s) => s.outcome === 'duplicate').length,
    rejectedCount: state.submissions.filter((s) => s.outcome === 'rejected').length,
  }
}

/**
 * 比较两条现场记录的真实到场先后。
 * 只采信可信时钟的 arrivalAt；绝不使用 transmittedAt（回传先后）。
 * 任一方是无可信时钟的纸签/缺时刻时，返回 unknown。
 */
export function compareArrivalOrder(
  a: SiteEvidence,
  b: SiteEvidence,
): { result: 'a-first' | 'b-first' | 'unknown'; reason: string; aTime: number | null; bTime: number | null } {
  if (!a.clockTrusted || a.arrivalAt === null) {
    return { result: 'unknown', reason: `${a.code}（${KIND_LABEL[a.kind]}）没有可信时钟，不能判定到场先后`, aTime: a.arrivalAt, bTime: b.arrivalAt }
  }
  if (!b.clockTrusted || b.arrivalAt === null) {
    return { result: 'unknown', reason: `${b.code}（${KIND_LABEL[b.kind]}）没有可信时钟，不能判定到场先后`, aTime: a.arrivalAt, bTime: b.arrivalAt }
  }
  if (a.arrivalAt === b.arrivalAt) {
    return { result: 'unknown', reason: '两条可信记录时刻相同', aTime: a.arrivalAt, bTime: b.arrivalAt }
  }
  return {
    result: a.arrivalAt < b.arrivalAt ? 'a-first' : 'b-first',
    reason: '按可信到场时刻比较（未使用回传时刻）',
    aTime: a.arrivalAt,
    bTime: b.arrivalAt,
  }
}

// ── 引擎 ──
export class ProxyEngine {
  state: Ledger

  constructor(state: Ledger = buildSeedLedger()) {
    this.state = state
  }

  // ── 内部工具 ──
  private fail(message: string, code?: OpResult['code']): OpResult<never> {
    return { ok: false, message, code }
  }

  private nextId(prefix: string): string {
    this.state.seq[prefix] = (this.state.seq[prefix] ?? 0) + 1
    return `${prefix}-${this.state.seq[prefix]}`
  }

  private addEvent(type: LedgerEvent['type'], message: string, at: number, refId?: string): void {
    this.state.events.push({ id: this.nextId('evt'), at, type, message, refId })
    this.state.updatedAt = at
  }

  private logSubmission(input: {
    at: number
    signNo: string
    credentialId?: string
    occurrenceId?: string
    writer: HolderRef
    deviceId?: string
    knownCredentialVersion?: number
    outcome: 'accepted' | 'duplicate' | 'rejected'
    message: string
    writeOffId?: string
  }): void {
    this.state.submissions.push({ id: this.nextId('sub'), ...input })
  }

  getCredential(id: string): Credential | undefined {
    return this.state.credentials.find((c) => c.id === id)
  }

  // ── 1. 主管登记代巡凭据（按区域 + 班段授权） ──
  registerCredential(input: RegisterCredentialInput): OpResult<Credential> {
    const at = nowOf(input.at, Date.now())
    const area = AREA_NAME[input.areaCode]
    const route = ROUTE_MAP.get(input.routeId)
    if (!route) return this.fail('没有找到关联巡检路线，无法按路线登记授权', 'VALIDATION')
    if (route.areaCode !== input.areaCode) {
      return this.fail(`路线「${route.name}」属于${AREA_NAME[route.areaCode]}，不能授权给${area}`, 'AREA_MISMATCH')
    }
    const holder = PERSON_MAP.get(input.holderPersonId)
    if (!holder) return this.fail('请选择凭据归属持有人', 'VALIDATION')
    const registeredBy = PERSON_MAP.get(input.registeredByPersonId)
    if (!registeredBy || registeredBy.role !== '主管') return this.fail('代巡凭据必须由主管登记', 'VALIDATION')
    const requestedBy = PERSON_MAP.get(input.requestedByPersonId)
    if (!requestedBy || requestedBy.role !== '班长') return this.fail('请选择请托代巡的班长', 'VALIDATION')
    const quotaTotal = Math.max(1, Math.min(99, Math.floor(Number(input.quotaTotal ?? 1)) || 1))

    const seq = (this.state.seq.crd ?? 0) + 1
    const id = this.nextId('crd')
    const no = `DX-${input.areaCode === 'NORTH' ? 'NA' : 'SA'}-${input.shift === '上午' ? 'AM' : input.shift === '下午' ? 'PM' : 'NT'}-${new Date(at + 8 * 3600e3).toISOString().slice(0, 10).replace(/-/g, '')}-${String(seq).padStart(2, '0')}`
    const holderRef: HolderRef = { id: holder.id, name: holder.name, role: holder.role }
    const cred: Credential = {
      id,
      no,
      title: input.title?.trim() || `${area}·${input.shift}代巡凭据`,
      kind: 'proxy-credential',
      status: '有效',
      version: 1,
      createdAt: at,
      registeredBy: { id: registeredBy.id, name: registeredBy.name, role: registeredBy.role },
      requestedBy: { id: requestedBy.id, name: requestedBy.name, role: requestedBy.role },
      areaCode: input.areaCode,
      shift: input.shift,
      routeId: route.id,
      routeName: route.name,
      holder: holderRef,
      originalHolder: holderRef,
      quotaTotal,
      slots: Array.from({ length: quotaTotal }, (_, i) => ({
        no: `${no}-Q${i + 1}`,
        status: 'free' as const,
        holderId: holder.id,
        holderName: holder.name,
      })),
      rootId: id,
      note: input.note?.trim() || undefined,
    }
    this.state.credentials.push(cred)
    this.addEvent(
      '登记',
      `主管${registeredBy.name}按${area}·${input.shift}登记代巡凭据 ${no}，关联路线「${route.name}」，归属持有人${holder.name}，代巡额度 ${quotaTotal} 站`,
      at,
      id,
    )
    return { ok: true, message: `代巡凭据 ${no} 已登记：授权范围 ${area}·${input.shift}，额度 ${quotaTotal} 站，持有人 ${holder.name}`, data: cred }
  }

  // ── 2. 主管地面改派（旧持有人可能离线收不到） ──
  reassignHolder(credentialId: string, input: ReassignInput): OpResult<Credential> {
    const cred = this.getCredential(credentialId)
    if (!cred) return this.fail('没有找到代巡凭据', 'NOT_FOUND')
    if (cred.status !== '有效') return this.fail('凭据已撤销，不能改派；如需继续请重开凭据', 'VALIDATION')
    const by = PERSON_MAP.get(input.byPersonId)
    if (!by || by.role !== '主管') return this.fail('只有主管可以改派核销权限归属', 'VALIDATION')
    const next = PERSON_MAP.get(input.newHolderPersonId)
    if (!next) return this.fail('请选择改派后的持有人', 'VALIDATION')
    if (next.id === cred.holder.id) return this.fail('改派对象与当前持有人相同，无需改派', 'VALIDATION')
    const at = nowOf(input.at, Date.now())
    const delivered = input.deliveredToOldHolder === true
    const reassignment = {
      id: this.nextId('rea'),
      at,
      by: { id: by.id, name: by.name, role: by.role } as HolderRef,
      fromHolder: cred.holder,
      toHolder: { id: next.id, name: next.name, role: next.role } as HolderRef,
      reason: input.reason?.trim() || '主管在地面重新指派离线核销权限归属',
      delivery: (delivered ? 'delivered' : 'pending') as 'delivered' | 'pending',
      deliveredAt: delivered ? at : undefined,
      previousVersion: cred.version,
    }
    cred.reassignment = reassignment
    cred.holder = reassignment.toHolder
    cred.version += 1
    // 尚未兑付的名额随权限归属走；已消耗名额不动
    for (const slot of cred.slots) {
      if (slot.status === 'free') {
        slot.holderId = next.id
        slot.holderName = next.name
      }
    }
    this.addEvent(
      '改派',
      `主管${by.name}在地面将凭据 ${cred.no} 的核销归属由${reassignment.fromHolder.name}改派给${next.name}（v${cred.version}）；${delivered ? '已送达原持有人手机' : '原持有人设备未收到，离线旧副本仍有效'}`,
      at,
      reassignment.id,
    )
    return {
      ok: true,
      message: delivered
        ? `已改派给 ${next.name} 并送达原持有人设备（凭据 v${cred.version}）`
        : `已在地面完成改派给 ${next.name}（凭据 v${cred.version}）；原持有人手机未收到，其离线旧凭据副本在对账前仍可当场签发`,
      data: cred,
    }
  }

  /** 把改派/撤销变更送达离线设备（联网后） */
  deliverChange(credentialId: string, kind: 'reassignment' | 'revocation', atInput?: number | string): OpResult<Credential> {
    const cred = this.getCredential(credentialId)
    if (!cred) return this.fail('没有找到代巡凭据', 'NOT_FOUND')
    const at = nowOf(atInput, Date.now())
    if (kind === 'reassignment') {
      if (!cred.reassignment) return this.fail('该凭据没有改派记录', 'VALIDATION')
      cred.reassignment.delivery = 'delivered'
      cred.reassignment.deliveredAt = at
      this.addEvent('对账', `改派变更已送达 ${cred.reassignment.fromHolder.name} 的设备`, at, cred.reassignment.id)
      return { ok: true, message: '改派变更已送达原持有人设备' }
    }
    if (!cred.revocation) return this.fail('该凭据没有撤销记录', 'VALIDATION')
    cred.revocation.delivery = 'delivered'
    cred.revocation.deliveredAt = at
    this.addEvent('对账', `撤销变更已送达 ${cred.originalHolder.name} 的设备`, at, cred.id)
    return { ok: true, message: '撤销变更已送达持有人设备' }
  }

  // ── 3. 临时撤销（不删记录、不倒改已核销） ──
  revokeCredential(credentialId: string, input: RevokeInput): OpResult<Credential> {
    const cred = this.getCredential(credentialId)
    if (!cred) return this.fail('没有找到代巡凭据', 'NOT_FOUND')
    if (cred.status === '已撤销') return this.fail('凭据已是撤销状态', 'VALIDATION')
    const by = PERSON_MAP.get(input.byPersonId)
    if (!by || by.role !== '主管') return this.fail('只有主管可以撤销代巡凭据', 'VALIDATION')
    const at = nowOf(input.at, Date.now())
    const delivered = input.deliveredToHolder === true
    cred.status = '已撤销'
    cred.version += 1
    cred.revocation = {
      at,
      by: { id: by.id, name: by.name, role: by.role },
      reason: input.reason?.trim() || '代巡临时撤销',
      delivery: delivered ? 'delivered' : 'pending',
      deliveredAt: delivered ? at : undefined,
    }
    this.addEvent(
      '撤销',
      `主管${by.name}临时撤销凭据 ${cred.no}（${cred.areaCode === 'NORTH' ? '北区' : '南区'}·${cred.shift}）：${cred.revocation.reason}；已签发销项与现场记录保留，不做倒改`,
      at,
      cred.id,
    )
    return { ok: true, message: `凭据 ${cred.no} 已临时撤销；已核销 ${this.state.writeOffs.filter((w) => w.credentialId === cred.id).length} 项与全部现场记录保留可查`, data: cred }
  }

  // ── 4. 重开凭据（接续指定站点，血缘到原授权） ──
  reopenCredential(credentialId: string, input: ReopenInput): OpResult<Credential> {
    const source = this.getCredential(credentialId)
    if (!source) return this.fail('没有找到代巡凭据', 'NOT_FOUND')
    if (source.status !== '已撤销') return this.fail('只有已撤销的凭据需要重开；有效凭据可直接派站/核销', 'VALIDATION')
    const by = PERSON_MAP.get(input.byPersonId)
    if (!by || by.role !== '主管') return this.fail('只有主管可以重开代巡凭据', 'VALIDATION')
    const holder = PERSON_MAP.get(input.holderPersonId ?? source.holder.id)
    if (!holder) return this.fail('请选择重开后的持有人', 'VALIDATION')
    let purposeStation: string | undefined
    if (input.purposeStationCode) {
      const station = STATION_MAP.get(input.purposeStationCode)
      if (!station) return this.fail('指定接续的站点不存在', 'VALIDATION')
      if (station.areaCode !== source.areaCode) return this.fail('重开凭据不能改变授权区域', 'AREA_MISMATCH')
      purposeStation = station.code
    }
    const at = nowOf(input.at, Date.now())
    const childCount = this.state.credentials.filter((c) => c.reopenedFromId === source.id).length
    const id = this.nextId('crd')
    const no = `${source.no}-R${childCount + 1}`
    const holderRef: HolderRef = { id: holder.id, name: holder.name, role: holder.role }
    const reopened: Credential = {
      id,
      no,
      title: input.title?.trim() || `重开·${source.title}`,
      kind: 'proxy-credential',
      status: '有效',
      version: 1,
      createdAt: at,
      registeredBy: { id: by.id, name: by.name, role: by.role },
      requestedBy: source.requestedBy,
      areaCode: source.areaCode,
      shift: source.shift,
      routeId: source.routeId,
      routeName: source.routeName,
      holder: holderRef,
      originalHolder: source.originalHolder,
      quotaTotal: Math.max(1, Math.floor(Number(input.quotaTotal ?? 1)) || 1),
      slots: Array.from({ length: Math.max(1, Math.floor(Number(input.quotaTotal ?? 1)) || 1) }, (_, i) => ({
        no: `${no}-Q${i + 1}`,
        status: 'free' as const,
        holderId: holder.id,
        holderName: holder.name,
      })),
      reopenedFromId: source.id,
      rootId: source.rootId,
      purposeStationCode: purposeStation,
      note: input.note?.trim() || `重开自 ${source.no}，沿授权链可追溯原授权`,
    }
    this.state.credentials.push(reopened)
    this.addEvent('重开', `主管${by.name}重开凭据 ${source.no} → ${no}，持有人${holder.name}${purposeStation ? `，指定接着核验「${STATION_MAP.get(purposeStation)!.name}」` : ''}`, at, id)
    return { ok: true, message: `凭据已重开为 ${no}：${holder.name} 有权接续${purposeStation ? STATION_MAP.get(purposeStation)!.name : '未完成站次'}；授权链可追溯至原凭据 ${source.no}`, data: reopened }
  }

  // ── 5. 主管派下一站（两台手机无法互联也可派） ──
  dispatchNextStation(credentialId: string, input: DispatchInput): OpResult<Dispatch> {
    const cred = this.getCredential(credentialId)
    if (!cred) return this.fail('没有找到代巡凭据', 'NOT_FOUND')
    if (cred.status !== '有效') return this.fail('凭据已撤销，不能据此派下一站；请先重开', 'CREDENTIAL_REVOKED')
    const by = PERSON_MAP.get(input.byPersonId)
    if (!by || by.role !== '主管') return this.fail('只有主管可以派出下一站', 'VALIDATION')
    const station = STATION_MAP.get(input.stationCode)
    if (!station) return this.fail('站点不存在', 'VALIDATION')
    if (station.areaCode !== cred.areaCode) {
      return this.fail(`站点「${station.name}」属${AREA_NAME[station.areaCode]}，超出凭据 ${cred.no} 的授权区域${AREA_NAME[cred.areaCode]}，不能派出`, 'AREA_MISMATCH')
    }
    const route = ROUTE_MAP.get(cred.routeId)
    if (!route || !route.stationCodes.includes(station.code)) {
      return this.fail(`站点「${station.name}」不在凭据关联路线「${cred.routeName}」上`, 'VALIDATION')
    }
    const assignee = input.assigneePersonId ? PERSON_MAP.get(input.assigneePersonId) : cred.holder
    if (!assignee) return this.fail('请选择派站接收人', 'VALIDATION')
    const at = nowOf(input.at, Date.now())

    const sameRoute = this.state.occurrences.filter((o) => o.routeId === cred.routeId)
    const seq = Math.max(0, ...sameRoute.map((o) => o.seq)) + 1
    const occId = this.nextId('occ')
    const occCode = `OCC-${String(this.state.seq.occ).padStart(4, '0')}`
    const occurrence: StationOccurrence = {
      id: occId,
      code: occCode,
      routeId: cred.routeId,
      routeName: cred.routeName,
      stationCode: station.code,
      stationName: station.name,
      areaCode: station.areaCode,
      shift: cred.shift,
      seq,
      status: '待核销',
      credentialId: cred.id,
      assignee: { id: assignee.id, name: assignee.name, role: assignee.role },
      createdAt: at,
      witnessIds: [],
      note: input.note?.trim() || '主管在手机无法互联时按授权凭据派出的下一站',
    }
    const chainIds = credentialChainIds(this.state, cred.id)
    const dispatchId = this.nextId('disp')
    const dispatch: Dispatch = {
      id: dispatchId,
      code: `DISP-${String(this.state.seq.disp).padStart(4, '0')}`,
      credentialId: cred.id,
      rootCredentialId: cred.rootId,
      chainCredentialIds: chainIds,
      occurrenceId: occId,
      occurrenceCode: occCode,
      stationCode: station.code,
      stationName: station.name,
      assignee: { id: assignee.id, name: assignee.name, role: assignee.role },
      by: { id: by.id, name: by.name, role: by.role },
      at,
      note: input.note?.trim() || undefined,
    }
    occurrence.dispatchId = dispatchId
    this.state.occurrences.push(occurrence)
    this.state.dispatches.push(dispatch)
    this.addEvent(
      '派站',
      `主管${by.name}在两台手机无法互联时按凭据 ${cred.no} 派出下一站「${station.name}」（${occCode}，接收人${assignee.name}）；授权链 ${chainIds.map((id) => this.getCredential(id)?.no ?? id).join(' → ')}`,
      at,
      dispatchId,
    )
    return { ok: true, message: `下一站「${station.name}」已派入路线待办（${occCode}），可沿授权链追溯到原授权`, data: dispatch }
  }

  // ── 6. 现场记录留存（任何区域、任何结果都保留） ──
  addEvidence(input: AddEvidenceInput): OpResult<SiteEvidence> {
    const station = STATION_MAP.get(input.stationCode)
    if (!station) return this.fail('站点不存在，无法登记现场记录', 'VALIDATION')
    const person = PERSON_MAP.get(input.personId)
    if (!person) return this.fail('请选择现场记录人员', 'VALIDATION')
    const at = nowOf(input.at, Date.now())
    const arrivalAtInput = toTimestamp(input.arrivalAt ?? undefined)
    const recordedAt = toTimestamp(input.recordedAt ?? undefined) ?? at
    const transmittedAt = toTimestamp(input.transmittedAt ?? undefined)
    const id = this.nextId('ev')
    const code = `EV-${String(this.state.seq.ev).padStart(3, '0')}`

    let arrivalAt: number | null = arrivalAtInput ?? null
    let clockTrusted = input.clockTrusted
    if (input.kind === 'paper_slip') {
      // 纸签没有可信时钟：强制不采信任何时间戳
      arrivalAt = null
      clockTrusted = false
    } else if (clockTrusted === undefined) {
      clockTrusted = arrivalAt !== null
    }

    if (input.occurrenceId) {
      const occ = this.state.occurrences.find((o) => o.id === input.occurrenceId)
      if (!occ) return this.fail('关联的路线待办站次不存在', 'NOT_FOUND')
      if (occ.stationCode !== station.code) return this.fail('现场记录站点与所选站次不一致', 'VALIDATION')
    }

    const evidence: SiteEvidence = {
      id,
      code,
      kind: input.kind,
      person: { id: person.id, name: person.name, role: person.role },
      deviceId: input.deviceId || person.deviceId,
      deviceName: input.deviceName || person.deviceName,
      stationCode: station.code,
      stationName: station.name,
      areaCode: station.areaCode,
      shift: input.shift,
      arrivalAt,
      arrivalTimeText: input.arrivalTimeText?.trim() || (input.kind === 'paper_slip' ? '纸签手写时间（无可信时钟）' : undefined),
      clockTrusted: clockTrusted === true,
      clockNote: input.clockNote?.trim(),
      recordedAt,
      transmittedAt,
      signNo: input.signNo?.trim() || undefined,
      paperNo: input.paperNo?.trim() || undefined,
      photoRef: input.photoRef?.trim() || (input.kind === 'photo' ? `photo://${station.areaCode}/${station.code}/${id}.jpg` : undefined),
      photoSharedFromId: undefined,
      sharedWith: [],
      confirmation: { status: 'unconfirmed' },
      occurrenceId: input.occurrenceId || undefined,
      credentialId: input.credentialId || undefined,
      note: input.note?.trim() || undefined,
      retained: true,
      createdAt: at,
    }
    this.state.evidence.push(evidence)
    this.addEvent(
      '记录',
      `留存${KIND_LABEL[input.kind]} ${code}：${person.name} 在「${station.name}」${arrivalAt !== null ? `（可信到场 ${new Date(arrivalAt + 8 * 3600e3).toISOString().slice(11, 19)}）` : '（无可信时钟）'}`,
      at,
      id,
    )
    return { ok: true, message: `现场记录 ${code} 已保留（${KIND_LABEL[input.kind]}·${station.name}）；记录永久留存，跨区记录也不会被删除`, data: evidence }
  }

  // ── 7. 材料确认（纸签/回执/照片） ──
  confirmMaterial(evidenceId: string, input: ConfirmMaterialInput = {}): OpResult<SiteEvidence> {
    const ev = this.state.evidence.find((e) => e.id === evidenceId)
    if (!ev) return this.fail('现场材料不存在', 'NOT_FOUND')
    const at = nowOf(input.at, Date.now())
    const by = input.byPersonId ? PERSON_MAP.get(input.byPersonId) : PERSON_MAP.get('p-foreman')
    ev.confirmation = {
      status: input.status ?? 'confirmed',
      by: by ? { id: by.id, name: by.name, role: by.role } : undefined,
      at,
      note: input.note?.trim() || (input.status === 'rejected' ? '材料核对未通过' : '材料已核对确认'),
    }
    this.addEvent('确认', `${ev.code}（${KIND_LABEL[ev.kind]}·${ev.stationName}）材料状态更新为「${ev.confirmation.status === 'confirmed' ? '已确认' : '已驳回'}」`, at, ev.id)
    return { ok: true, message: `材料 ${ev.code} 已${ev.confirmation.status === 'confirmed' ? '确认' : '驳回'}`, data: ev }
  }

  // ── 8. 共享照片（只共享材料，不转移签署权） ──
  sharePhoto(evidenceId: string, input: SharePhotoInput): OpResult<SiteEvidence> {
    const ev = this.state.evidence.find((e) => e.id === evidenceId)
    if (!ev) return this.fail('照片记录不存在', 'NOT_FOUND')
    if (ev.kind !== 'photo' || !ev.photoRef) return this.fail('只有已采到的照片可以共享', 'VALIDATION')
    const target = PERSON_MAP.get(input.withPersonId)
    if (!target) return this.fail('请选择共享对象', 'VALIDATION')
    if (!ev.sharedWith.some((p) => p.id === target.id)) {
      ev.sharedWith.push({ id: target.id, name: target.name, role: target.role })
    }
    const at = nowOf(input.at, Date.now())
    this.addEvent('共享', `照片 ${ev.code}（${ev.stationName}）已共享给${target.name}；共享仅传递现场材料，不扩展任何签署权限`, at, ev.id)
    return { ok: true, message: `照片 ${ev.code} 已共享给 ${target.name}；对方可查看照片，但不能据此越权再签一个站`, data: ev }
  }

  // ── 9. 暂收现场见证（同一站次/名额的另一方真实到场） ──
  recordWitness(input: RecordWitnessInput): OpResult<WitnessRecord> {
    const occ = this.state.occurrences.find((o) => o.id === input.occurrenceId)
    if (!occ) return this.fail('路线待办站次不存在', 'NOT_FOUND')
    const person = PERSON_MAP.get(input.personId)
    if (!person) return this.fail('请选择见证人员', 'VALIDATION')
    const at = nowOf(input.at, Date.now())
    const existing = this.state.witnesses.find((w) => w.occurrenceId === occ.id && w.person.id === person.id)
    if (existing) {
      for (const eid of input.evidenceIds ?? []) {
        if (!existing.evidenceIds.includes(eid)) existing.evidenceIds.push(eid)
      }
      if (input.reason) existing.reason = input.reason
      this.addEvent('见证', `补充${person.name}在「${occ.stationName}」的见证材料至 ${existing.code}`, at, existing.id)
      return { ok: true, message: `已存在 ${person.name} 的见证记录 ${existing.code}，材料已补充`, data: existing, witnessId: existing.id }
    }
    const id = this.nextId('wit')
    const witness: WitnessRecord = {
      id,
      code: `WIT-${String(this.state.seq.wit).padStart(4, '0')}`,
      occurrenceId: occ.id,
      occurrenceCode: occ.code,
      stationCode: occ.stationCode,
      stationName: occ.stationName,
      areaCode: occ.areaCode,
      shift: occ.shift,
      person: { id: person.id, name: person.name, role: person.role },
      deviceId: input.deviceId || person.deviceId,
      evidenceIds: input.evidenceIds ?? [],
      relatedWriteOffId: occ.writeOffId,
      reason: input.reason?.trim() || `同一站次「${occ.stationName}」只核销一人，${person.name} 的实际到场暂收为现场见证，可查回`,
      status: '见证暂收',
      note: input.note?.trim(),
      createdAt: at,
    }
    this.state.witnesses.push(witness)
    if (!occ.witnessIds.includes(witness.id)) occ.witnessIds.push(witness.id)
    if (occ.status === '待核销') occ.status = '见证暂收'
    this.addEvent('见证', `${person.name} 在「${occ.stationName}」的实际到场暂收为现场见证 ${witness.code}`, at, witness.id)
    return { ok: true, message: `已将 ${person.name} 在「${occ.stationName}」的实际到场暂收为现场见证 ${witness.code}（不占用名额、不核销站次）`, data: witness, witnessId: witness.id }
  }

  // ── 10. 当场签发核销（核心：幂等 / 资格 / 名额 / 站次唯一） ──
  submitWriteOff(input: SubmitWriteOffInput): OpResult<WriteOff> {
    const at = nowOf(input.at, Date.now())
    const signNo = input.signNo?.trim()
    if (!signNo) return this.fail('缺少原签号，无法做重复提交幂等校验', 'VALIDATION')

    // ① 原签号幂等：重复提交只抵一站
    const existingBySign = this.state.writeOffs.find((w) => w.signNo === signNo)
    if (existingBySign) {
      const writer = PERSON_MAP.get(input.writerPersonId)
      this.logSubmission({
        at, signNo, credentialId: input.credentialId, occurrenceId: input.occurrenceId,
        writer: writer ? { id: writer.id, name: writer.name, role: writer.role } : existingBySign.writer,
        deviceId: input.deviceId, knownCredentialVersion: input.knownCredentialVersion,
        outcome: 'duplicate', writeOffId: existingBySign.id,
        message: `原签号 ${signNo} 重复提交，命中 ${existingBySign.no}，只抵一站`,
      })
      return {
        ok: true,
        duplicated: true,
        code: 'SIGN_NO_DUPLICATE',
        message: `原签号 ${signNo} 已由 ${existingBySign.no} 核销（${existingBySign.stationName}），手机重复提交只抵一站，不重复销项`,
        data: existingBySign,
      }
    }

    const cred = this.getCredential(input.credentialId)
    if (!cred) return this.fail('没有找到代巡凭据，无法核验班次与区域资格', 'NOT_FOUND')
    const writerPerson = PERSON_MAP.get(input.writerPersonId)
    if (!writerPerson) return this.fail('请选择签发人', 'VALIDATION')
    const writer: HolderRef = { id: writerPerson.id, name: writerPerson.name, role: writerPerson.role }

    // ② 解析站次
    let occ: StationOccurrence | undefined
    if (input.occurrenceId) {
      occ = this.state.occurrences.find((o) => o.id === input.occurrenceId)
      if (!occ) return this.fail('路线待办站次不存在', 'NOT_FOUND')
    } else if (input.stationCode) {
      const station = STATION_MAP.get(input.stationCode)
      if (!station) return this.fail('站点不存在', 'VALIDATION')
      occ = this.state.occurrences.find(
        (o) => o.stationCode === station.code && o.shift === (input.shift ?? cred.shift) && o.credentialId === cred.id,
      )
      if (!occ) {
        const route = ROUTE_MAP.get(cred.routeId)
        if (!route || !route.stationCodes.includes(station.code)) {
          return this.fail(`站点「${station.name}」不在凭据 ${cred.no} 授权路线「${cred.routeName}」上`, 'VALIDATION')
        }
        // 现场直接核销：自动补一条路线待办并回写
        const seq = Math.max(0, ...this.state.occurrences.filter((o) => o.routeId === cred.routeId).map((o) => o.seq)) + 1
        const occId = this.nextId('occ')
        occ = {
          id: occId,
          code: `OCC-${String(this.state.seq.occ).padStart(4, '0')}`,
          routeId: cred.routeId,
          routeName: cred.routeName,
          stationCode: station.code,
          stationName: station.name,
          areaCode: station.areaCode,
          shift: cred.shift,
          seq,
          status: '待核销',
          credentialId: cred.id,
          assignee: writer,
          createdAt: at,
          witnessIds: [],
        }
        this.state.occurrences.push(occ)
      }
    } else {
      return this.fail('请指定要核销的路线站次或站点', 'VALIDATION')
    }

    const station = STATION_MAP.get(occ.stationCode)!

    // ③ 区域 + 班段资格（跨区同名门岗：记录保留，绝不核销）
    if (station.areaCode !== cred.areaCode) {
      const msg = `区域资格不匹配：凭据 ${cred.no} 授权${AREA_NAME[cred.areaCode]}·${cred.shift}，站点「${station.name}」属于${AREA_NAME[station.areaCode]}${station.aliasOf ? '（与北区东门同名的相邻门岗）' : ''}。现场记录已保留，但不得核销${AREA_NAME[cred.areaCode]}任务`
      this.logSubmission({ at, signNo, credentialId: cred.id, occurrenceId: occ.id, writer, deviceId: input.deviceId, outcome: 'rejected', message: msg })
      return this.fail(msg, 'AREA_MISMATCH')
    }
    if (occ.shift !== cred.shift && input.shift !== cred.shift) {
      const msg = `班段资格不匹配：凭据授权班段为${cred.shift}，该站次班段为${occ.shift}`
      this.logSubmission({ at, signNo, credentialId: cred.id, occurrenceId: occ.id, writer, deviceId: input.deviceId, outcome: 'rejected', message: msg })
      return this.fail(msg, 'SHIFT_MISMATCH')
    }

    // 站次若挂在同授权链的另一凭据（如重开接续），允许沿链使用
    if (occ.credentialId && occ.credentialId !== cred.id) {
      const occCred = this.getCredential(occ.credentialId)
      const sameChain = occCred && credentialChainIds(this.state, cred.id).includes(occCred.id)
      if (!sameChain) {
        const msg = `站次 ${occ.code} 由凭据 ${occCred?.no ?? occ.credentialId} 授权，与当前凭据 ${cred.no} 不在同一授权链，不能混用`
        this.logSubmission({ at, signNo, credentialId: cred.id, occurrenceId: occ.id, writer, outcome: 'rejected', message: msg })
        return this.fail(msg, 'UNAUTHORIZED')
      }
    }

    // ④ 撤销/改派的离线送达窗口：签发时刻早于撤销，或设备停留在未收到变更的旧版本，仍可当场签发
    let staleOfflineCopy = false
    let deviceKnownVersion = input.knownCredentialVersion
    if (cred.status === '已撤销') {
      const revokedAt = cred.revocation?.at ?? Infinity
      const knowsRevocation = deviceKnownVersion !== undefined
        ? deviceKnownVersion >= cred.version
        : cred.revocation?.delivery === 'delivered'
      if (at >= revokedAt && knowsRevocation) {
        const msg = `凭据 ${cred.no} 已于 ${new Date(revokedAt + 8 * 3600e3).toISOString().slice(0, 16).replace('T', ' ')} 撤销且该设备已收到撤销，不能再据此核销；真实现场记录保留，可由重开凭据接续`
        this.logSubmission({ at, signNo, credentialId: cred.id, occurrenceId: occ.id, writer, deviceId: input.deviceId, knownCredentialVersion: deviceKnownVersion, outcome: 'rejected', message: msg })
        return this.fail(msg, 'CREDENTIAL_REVOKED')
      }
      if (at >= revokedAt) staleOfflineCopy = true
    }
    if (cred.reassignment && at >= cred.reassignment.at) {
      const changeUndelivered = cred.reassignment.delivery === 'pending'
      const onOldVersion = deviceKnownVersion !== undefined ? deviceKnownVersion < cred.version : true
      if (changeUndelivered && onOldVersion && writer.id === cred.reassignment.fromHolder.id) {
        staleOfflineCopy = true
        if (deviceKnownVersion === undefined) deviceKnownVersion = cred.reassignment.previousVersion
      } else if (writer.id !== cred.holder.id && writer.id !== cred.originalHolder.id) {
        const msg = `越权签署：${writer.name} 不是凭据 ${cred.no} 的授权持有人（当前持有人 ${cred.holder.name}）。共享照片只可作为现场见证，不能据此再签一个站`
        this.logSubmission({ at, signNo, credentialId: cred.id, occurrenceId: occ.id, writer, deviceId: input.deviceId, outcome: 'rejected', message: msg })
        return this.fail(msg, 'UNAUTHORIZED')
      }
    }

    // ⑤ 签署人必须在授权归属集合内（当前持有人 / 原始持有人）
    const authorizedIds = new Set([cred.holder.id, cred.originalHolder.id])
    if (!authorizedIds.has(writer.id)) {
      const msg = `越权签署：${writer.name} 不在凭据 ${cred.no} 的授权归属中（持有人：${cred.holder.name}；原始归属：${cred.originalHolder.name}）。可以共享已采照片，但另一方不能越权再签一个站`
      this.logSubmission({ at, signNo, credentialId: cred.id, occurrenceId: occ.id, writer, deviceId: input.deviceId, knownCredentialVersion: deviceKnownVersion, outcome: 'rejected', message: msg })
      return this.fail(msg, 'UNAUTHORIZED')
    }

    // ⑥ 同一站次只核销一人
    if (occ.writeOffId) {
      const winner = this.state.writeOffs.find((w) => w.id === occ.writeOffId)
      const witnessResult = this.recordWitness({
        occurrenceId: occ.id,
        personId: writer.id,
        deviceId: input.deviceId,
        evidenceIds: input.evidenceIds,
        reason: `同一站次「${occ.stationName}」已由 ${winner?.writer.name ?? '他人'} 凭 ${winner?.no ?? occ.writeOffId} 核销；同一站次只核销一人，${writer.name} 的实际到场作为见证查回`,
        at,
      })
      const msg = `同一站次「${occ.stationName}」已由 ${winner?.writer.name ?? '他人'} 核销（${winner?.no ?? occ.writeOffId}），只核销一人；${writer.name} 的实际到场已暂收为现场见证${witnessResult.witnessId ? `（${witnessResult.witnessId}）` : ''}`
      this.logSubmission({ at, signNo, credentialId: cred.id, occurrenceId: occ.id, writer, deviceId: input.deviceId, knownCredentialVersion: deviceKnownVersion, outcome: 'rejected', message: msg })
      return { ok: false, code: 'OCCURRENCE_TAKEN', message: msg, witnessId: witnessResult.witnessId }
    }

    // ⑦ 名额槽位：一个名额只兑付一站（泵房/阀室争抢的核心）
    const slot = cred.slots.find((s) => s.status === 'free')
    if (!slot) {
      const firstWo = this.state.writeOffs.find((w) => w.credentialId === cred.id)
      const witnessResult = this.recordWitness({
        occurrenceId: occ.id,
        personId: writer.id,
        deviceId: input.deviceId,
        evidenceIds: input.evidenceIds,
        reason: `凭据 ${cred.no} 的 ${cred.quotaTotal} 个代巡名额已全部兑付（首个核销 ${firstWo?.no ?? '—'}）；重新联网不能倒改已兑付名额，${writer.name} 在「${occ.stationName}」的到场作为见证查回`,
        at,
      })
      const msg = `代巡额度只剩 0 站：凭据 ${cred.no} 的名额已被兑付（${firstWo?.no ?? ''}），「${occ.stationName}」不能再签销项；${writer.name} 的真实到场已暂收为现场见证${witnessResult.witnessId ? `（${witnessResult.witnessId}）` : ''}`
      this.logSubmission({ at, signNo, credentialId: cred.id, occurrenceId: occ.id, writer, deviceId: input.deviceId, knownCredentialVersion: deviceKnownVersion, outcome: 'rejected', message: msg })
      return { ok: false, code: 'QUOTA_EXHAUSTED', message: msg, witnessId: witnessResult.witnessId }
    }

    // ⑧ 材料校验与作业时间认定（纸签无时钟 → 不采信回传顺序）
    const evidences = (input.evidenceIds ?? [])
      .map((eid) => this.state.evidence.find((e) => e.id === eid))
      .filter((e): e is SiteEvidence => Boolean(e))
    if (evidences.length === 0) {
      return this.fail('请先登记并勾选至少一条现场记录（带时刻签到 / 纸签 / 照片 / 回执）再当场核销', 'VALIDATION')
    }
    const missing = (input.evidenceIds ?? []).filter((eid) => !this.state.evidence.some((e) => e.id === eid))
    if (missing.length) return this.fail(`勾选的现场材料不存在：${missing.join('、')}`, 'VALIDATION')

    const trusted = evidences.filter((e) => e.clockTrusted && e.arrivalAt !== null)
    const paper = evidences.filter((e) => e.kind === 'paper_slip')
    const pending = evidences.filter((e) => e.confirmation.status === 'unconfirmed')
    let operationTime: number | null = null
    let basis = '无可信时钟材料'
    if (trusted.length > 0) {
      // 取最早的可信到场时刻作为现场作业时间；绝不使用 transmittedAt
      const earliest = trusted.reduce((a, b) => ((a.arrivalAt as number) <= (b.arrivalAt as number) ? a : b))
      operationTime = earliest.arrivalAt
      basis = `按可信到场时刻认定：${earliest.code}（${KIND_LABEL[earliest.kind]}）${paper.length ? '；纸签无时钟，仅作现场凭据' : ''}`
    } else if (paper.length > 0) {
      basis = `仅引用门房纸签 ${paper.map((p) => p.paperNo || p.code).join('、')}：纸签没有可信时钟，现场作业时间暂不锁定，待照片/回执佐证或材料确认`
    } else {
      basis = '材料均无可信到场时刻，现场作业时间待佐证'
    }

    // ⑨ 落销项：签发即最终有效、不可变；冻结当时授权快照
    const woId = this.nextId('wo')
    const woNo = `WO-${new Date(at + 8 * 3600e3).toISOString().slice(0, 10).replace(/-/g, '')}-${String(this.state.seq.wo).padStart(3, '0')}`
    const snapshot: AuthSnapshot = {
      credentialId: cred.id,
      credentialNo: cred.no,
      version: cred.version,
      title: cred.title,
      areaCode: cred.areaCode,
      areaName: AREA_NAME[cred.areaCode],
      shift: cred.shift,
      routeId: cred.routeId,
      routeName: cred.routeName,
      holderId: cred.holder.id,
      holderName: cred.holder.name,
      originalHolderId: cred.originalHolder.id,
      originalHolderName: cred.originalHolder.name,
      quotaTotal: cred.quotaTotal,
      registeredAt: cred.createdAt,
      registeredBy: cred.registeredBy,
      requestedBy: cred.requestedBy,
      rootId: cred.rootId,
      reopenedFromId: cred.reopenedFromId,
      deviceKnownVersion,
      staleOfflineCopy: staleOfflineCopy || undefined,
    }
    const writeOff: WriteOff = {
      id: woId,
      no: woNo,
      signNo,
      status: '已核销',
      final: true,
      immutable: true,
      credentialId: cred.id,
      credentialNo: cred.no,
      authSnapshot: snapshot,
      occurrenceId: occ.id,
      occurrenceCode: occ.code,
      stationCode: station.code,
      stationName: station.name,
      areaCode: station.areaCode,
      areaName: AREA_NAME[station.areaCode],
      shift: occ.shift,
      routeId: cred.routeId,
      routeName: cred.routeName,
      writer,
      deviceId: input.deviceId || writerPerson.deviceId,
      evidenceIds: evidences.map((e) => e.id),
      pendingConfirmationIds: pending.map((e) => e.id),
      operationTime,
      operationTimeBasis: basis,
      quotaSlotNo: slot.no,
      signedAt: at,
      siteOperationTime: operationTime,
      siteOperationTimeText: operationTime !== null
        ? new Date(operationTime + 8 * 3600e3).toISOString().slice(0, 19).replace('T', ' ')
        : '待可信材料佐证（纸签无可信时钟）',
      syncState: 'local-final',
      writeBack: { target: 'route-todo', occurrenceId: occ.id, status: '已核销', at },
      createdAt: at,
    }
    this.state.writeOffs.push(writeOff)

    slot.status = 'consumed'
    slot.consumedByWriteOffId = woId
    slot.consumedAt = at
    occ.status = '已核销'
    occ.writeOffId = woId
    occ.completedAt = at
    if (!occ.credentialId) occ.credentialId = cred.id

    this.logSubmission({
      at, signNo, credentialId: cred.id, occurrenceId: occ.id, writer,
      deviceId: writeOff.deviceId, knownCredentialVersion: deviceKnownVersion,
      outcome: 'accepted', writeOffId: woId,
      message: `${occ.stationName}核销成功 ${woNo}，占用名额 ${slot.no}，路线待办 ${occ.code} 回写已核销`,
    })
    this.addEvent(
      '核销',
      `${writer.name} 当场签发 ${woNo}：${occ.stationName}（签号 ${signNo}，名额 ${slot.no}），核销结果回写路线待办 ${occ.code}=已核销；剩余名额 ${quotaRemaining(cred)} 站`,
      at,
      woId,
    )

    return {
      ok: true,
      data: writeOff,
      message: `销项成功：「${occ.stationName}」已当场签发最终有效核销 ${woNo}，路线待办 ${occ.code} 已回写「已核销」；占用名额 ${slot.no}，凭据 ${cred.no} 剩余额度 ${quotaRemaining(cred)} 站`,
    }
  }

  /** 从已销项目重复提交原签号（班长幂等核查入口） */
  repeatSignNo(writeOffId: string, atInput?: number | string): OpResult<WriteOff> {
    const wo = this.state.writeOffs.find((w) => w.id === writeOffId)
    if (!wo) return this.fail('已销项目不存在', 'NOT_FOUND')
    return this.submitWriteOff({
      signNo: wo.signNo,
      credentialId: wo.credentialId,
      occurrenceId: wo.occurrenceId,
      writerPersonId: wo.writer.id,
      deviceId: wo.deviceId,
      evidenceIds: wo.evidenceIds,
      at: atInput ?? Date.now(),
    })
  }

  // ── 11. 联网对账：只同步状态，绝不倒改已兑付名额 ──
  reconcile(atInput?: number | string): OpResult<{ reconciled: number }> {
    const at = nowOf(atInput, Date.now())
    let count = 0
    for (const wo of this.state.writeOffs) {
      if (wo.syncState !== 'reconciled') {
        wo.syncState = 'reconciled'
        wo.syncedAt = at
        count += 1
      }
    }
    this.addEvent('对账', `联网对账完成：${count} 条本机最终销项标记为已同步；所有已兑付名额与销项保持不变（不可倒改）`, at)
    return { ok: true, message: `对账完成：${count} 条离线销项已同步；已核销的 ${this.state.writeOffs.length} 项与名额兑付结果均未被倒改`, data: { reconciled: count } }
  }

  // ── 12. 领班裁决：按原代巡凭据明确谁仍能签、另一站暂收见证 ──
  buildRuling(credentialId: string, foremanPersonId = 'p-foreman', atInput?: number | string): OpResult<ForemanRuling> {
    const cred = this.getCredential(credentialId)
    if (!cred) return this.fail('没有找到代巡凭据', 'NOT_FOUND')
    const fm = PERSON_MAP.get(foremanPersonId)
    if (!fm || fm.role !== '领班') return this.fail('裁决应由领班作出', 'VALIDATION')
    const at = nowOf(atInput, Date.now())
    const occs = this.state.occurrences.filter((o) => o.credentialId === cred.id)
    const decisions = occs.map((occ) => {
      const wo = occ.writeOffId ? this.state.writeOffs.find((w) => w.id === occ.writeOffId) : undefined
      const wit = occ.witnessIds.map((id) => this.state.witnesses.find((w) => w.id === id)).find(Boolean)
      if (wo) {
        return {
          occurrenceId: occ.id,
          occurrenceCode: occ.code,
          stationCode: occ.stationCode,
          stationName: occ.stationName,
          signer: wo.writer,
          decision: '仍可签（已兑付）' as const,
          writeOffId: wo.id,
          reason: `已由 ${wo.writer.name} 凭 ${wo.no} 当场签发并兑付名额 ${wo.quotaSlotNo}，重连不可倒改`,
        }
      }
      if (wit) {
        return {
          occurrenceId: occ.id,
          occurrenceCode: occ.code,
          stationCode: occ.stationCode,
          stationName: occ.stationName,
          signer: wit.person,
          decision: '暂收现场见证' as const,
          witnessId: wit.id,
          reason: wit.reason,
        }
      }
      return {
        occurrenceId: occ.id,
        occurrenceCode: occ.code,
        stationCode: occ.stationCode,
        stationName: occ.stationName,
        signer: cred.holder,
        decision: '仍可签（待签发）' as const,
        reason: `凭据 ${cred.no} 授权${AREA_NAME[cred.areaCode]}·${cred.shift}，剩余名额 ${quotaRemaining(cred)} 站，持有人 ${cred.holder.name} 可在现场当场签发`,
      }
    })
    const winner = decisions.find((d) => d.decision === '仍可签（已兑付）')
    const witnessDecision = decisions.find((d) => d.decision === '暂收现场见证')
    const conclusion = winner
      ? `按原代巡凭据 ${cred.no}（${AREA_NAME[cred.areaCode]}·${cred.shift}，额度 ${cred.quotaTotal} 站）核对：${winner.signer.name} 在「${winner.stationName}」的销项 ${winner.writeOffId ? `（${this.state.writeOffs.find((w) => w.id === winner.writeOffId)?.no ?? winner.writeOffId}）` : ''}已最终有效、名额已兑付，联网不能倒改；${witnessDecision ? `${witnessDecision.signer.name} 在「${witnessDecision.stationName}」的真实到场由领班暂收为现场见证，可查回` : '其余站次按凭据归属继续办理'}。`
      : `按原代巡凭据 ${cred.no}：当前持有人 ${cred.holder.name} 仍可在授权范围与剩余额度内当场签发；未获名额一方的真实到场暂收为现场见证。`
    const existing = this.state.rulings.find((r) => r.credentialId === cred.id)
    const ruling: ForemanRuling = {
      id: existing?.id ?? this.nextId('rul'),
      credentialId: cred.id,
      credentialNo: cred.no,
      foreman: { id: fm.id, name: fm.name, role: fm.role },
      at,
      conclusion,
      decisions,
    }
    if (existing) {
      Object.assign(existing, ruling)
    } else {
      this.state.rulings.push(ruling)
    }
    this.addEvent('裁决', `领班${fm.name}按原代巡凭据 ${cred.no} 作出裁决：${decisions.map((d) => `${d.stationName}=${d.decision}`).join('；')}`, at, ruling.id)
    return { ok: true, message: '领班裁决已生成：哪位仍能签、另一站由谁暂收见证均已明确', data: ruling }
  }

  // ── 查询：重开简报 ──
  reopenBrief(credentialId: string): OpResult<ReopenBrief> {
    const cred = this.getCredential(credentialId)
    if (!cred) return this.fail('没有找到代巡凭据', 'NOT_FOUND')
    // 若传入的是原凭据，找最新的有效重开件作为接续凭据；若传入的就是重开件，用它自己
    const continuation = cred.reopenedFromId
      ? cred
      : [...this.state.credentials]
          .filter((c) => c.reopenedFromId === cred.id && c.status === '有效')
          .sort((a, b) => b.createdAt - a.createdAt)[0]
    // 展示的授权链取「原根 → … → 接续凭据」完整链路
    const lineageTarget = continuation ?? cred
    const chainIds = credentialChainIds(this.state, lineageTarget.id)
    const lineage = chainIds.map((id) => this.getCredential(id)!).filter(Boolean)
    const targetCode = continuation?.purposeStationCode ?? cred.purposeStationCode
    const targetStation = targetCode ? STATION_MAP.get(targetCode) : undefined
    const targetOccurrences = this.state.occurrences.filter(
      (o) => o.stationCode === targetCode && (o.credentialId === cred.id || (continuation && o.credentialId === continuation.id) || chainIds.includes(o.credentialId ?? '')),
    )
    const targetOccIds = new Set(targetOccurrences.map((o) => o.id))
    const pendingMaterials = this.state.evidence.filter(
      (e) => e.confirmation.status === 'unconfirmed' &&
        (e.stationCode === targetCode || (e.occurrenceId && targetOccIds.has(e.occurrenceId))),
    )
    const chainSet = new Set(chainIds)
    const dispatches = this.state.dispatches.filter((d) => d.chainCredentialIds.some((id) => chainSet.has(id)) || d.credentialId === continuation?.id)
    const signerCandidates: ReopenBrief['eligibleSigners'] = []
    const pushSigner = (c: Credential, relation: '当前持有人' | '原始持有人') => {
      if (!signerCandidates.some((s) => s.person.id === c.holder.id && s.credentialId === c.id)) {
        signerCandidates.push({
          person: c.holder,
          credentialId: c.id,
          credentialNo: c.no,
          scopeText: `${AREA_NAME[c.areaCode]}·${c.shift}·${c.routeName}`,
          quotaRemaining: quotaRemaining(c),
          relation,
        })
      }
    }
    if (continuation) {
      pushSigner(continuation, '当前持有人')
      if (continuation.originalHolder.id !== continuation.holder.id) pushSigner(continuation, '原始持有人')
    }
    if (cred.status === '有效' && !signerCandidates.some((s) => s.credentialId === cred.id)) {
      pushSigner(cred, cred.holder.id === cred.originalHolder.id ? '当前持有人' : '原始持有人')
    }
    const root = lineage[0] ?? cred
    const brief: ReopenBrief = {
      credential: cred,
      root,
      lineage,
      continuation,
      eligibleSigners: signerCandidates,
      targetStation,
      pendingMaterials,
      dispatches,
    }
    return { ok: true, message: '重开简报已生成', data: brief }
  }

  // ── 查询：派单授权追溯 ──
  traceDispatch(dispatchId: string): OpResult<DispatchTrace> {
    const dispatch = this.state.dispatches.find((d) => d.id === dispatchId)
    if (!dispatch) return this.fail('没有找到派下一站记录', 'NOT_FOUND')
    const chain = dispatch.chainCredentialIds
      .map((id) => this.getCredential(id))
      .filter((c): c is Credential => Boolean(c))
      .map((c) => ({ credential: c, snapshot: this.snapshotOf(c) }))
    const occurrence = this.state.occurrences.find((o) => o.id === dispatch.occurrenceId)
    const writeOff = occurrence?.writeOffId ? this.state.writeOffs.find((w) => w.id === occurrence.writeOffId) : undefined
    return { ok: true, message: '授权链可追溯到原凭据', data: { dispatch, chain, occurrence, writeOff } }
  }

  private snapshotOf(c: Credential): AuthSnapshot {
    return {
      credentialId: c.id,
      credentialNo: c.no,
      version: c.version,
      title: c.title,
      areaCode: c.areaCode,
      areaName: AREA_NAME[c.areaCode],
      shift: c.shift,
      routeId: c.routeId,
      routeName: c.routeName,
      holderId: c.holder.id,
      holderName: c.holder.name,
      originalHolderId: c.originalHolder.id,
      originalHolderName: c.originalHolder.name,
      quotaTotal: c.quotaTotal,
      registeredAt: c.createdAt,
      registeredBy: c.registeredBy,
      requestedBy: c.requestedBy,
      rootId: c.rootId,
      reopenedFromId: c.reopenedFromId,
    }
  }

  // ── 查询：已销项目审计（当时授权范围 + 现场作业时间） ──
  auditWriteOff(writeOffId: string): OpResult<AuditView> {
    const wo = this.state.writeOffs.find((w) => w.id === writeOffId)
    if (!wo) return this.fail('已销项目不存在', 'NOT_FOUND')
    const credential = this.getCredential(wo.credentialId)
    const evidence = wo.evidenceIds
      .map((eid) => this.state.evidence.find((e) => e.id === eid))
      .filter((e): e is SiteEvidence => Boolean(e))
    const duplicateAttempts = this.state.submissions.filter((s) => s.signNo === wo.signNo)
    const ruling = this.state.rulings.find((r) => r.credentialId === wo.credentialId)
    const chainIds = credentialChainIds(this.state, wo.credentialId)
    const chain = chainIds.map((id) => this.getCredential(id)!).filter(Boolean)
    return {
      ok: true,
      message: '审计视图已生成：含核销当时冻结的授权范围、现场作业时间依据与全部提交记录',
      data: { writeOff: wo, credential, evidence, duplicateAttempts, ruling, chain },
    }
  }

  /** 演练专用：一键开一个新的「一站名额之争」案（凭据+泵房/阀室两个待办+地面改派） */
  startDrillRace(input: DrillRaceInput = {}): OpResult<{ credentialId: string; pumpOccurrenceId: string; valveOccurrenceId: string }> {
    const at = nowOf(input.at, Date.now())
    const reg = this.registerCredential({
      title: input.title?.trim() || `演练·一站名额之争 ${new Date(at).toLocaleTimeString('zh-CN', { hour12: false })}`,
      requestedByPersonId: 'p-monitor',
      registeredByPersonId: input.byPersonId ?? 'p-supervisor',
      areaCode: 'NORTH',
      shift: '上午',
      routeId: 'rt-north-east',
      holderPersonId: 'p-yi',
      quotaTotal: 1,
      note: '演练案：泵房与阀室共用唯一 1 个代巡名额',
      at,
    })
    if (!reg.ok || !reg.data) return this.fail(reg.message, reg.code)
    const cred = reg.data
    // 补泵房、阀室两个路线待办站次
    const pumpOcc = this.ensureOccurrence(cred, 'pump', at)
    const valveOcc = this.ensureOccurrence(cred, 'valve', at)
    const reassign = this.reassignHolder(cred.id, {
      byPersonId: 'p-supervisor',
      newHolderPersonId: 'p-jia',
      reason: '演练：主管提前在地面改派唯一名额给甲；乙在地下未收到',
      deliveredToOldHolder: false,
      at: at + 1000,
    })
    if (!reassign.ok) return this.fail(reassign.message, reassign.code)
    return {
      ok: true,
      message: '演练案已创建：乙为原始持有人（地下旧副本 v1），主管已在地面把唯一名额改派给甲（地上 v2 已送达）。可分别在两台手机上记录到场并签发，再联网对账。',
      data: { credentialId: cred.id, pumpOccurrenceId: pumpOcc.id, valveOccurrenceId: valveOcc.id },
    }
  }

  private ensureOccurrence(cred: Credential, stationCode: string, at: number): StationOccurrence {
    const existing = this.state.occurrences.find((o) => o.credentialId === cred.id && o.stationCode === stationCode)
    if (existing) return existing
    const station = STATION_MAP.get(stationCode)!
    const seq = Math.max(0, ...this.state.occurrences.filter((o) => o.routeId === cred.routeId).map((o) => o.seq)) + 1
    const id = this.nextId('occ')
    const occ: StationOccurrence = {
      id,
      code: `OCC-${String(this.state.seq.occ).padStart(4, '0')}`,
      routeId: cred.routeId,
      routeName: cred.routeName,
      stationCode: station.code,
      stationName: station.name,
      areaCode: station.areaCode,
      shift: cred.shift,
      seq,
      status: '待核销',
      credentialId: cred.id,
      assignee: cred.holder,
      createdAt: at,
      witnessIds: [],
    }
    this.state.occurrences.push(occ)
    return occ
  }
}

/** 用种子台账创建引擎（供服务层与自检脚本使用） */
export function createSeedEngine(): ProxyEngine {
  return new ProxyEngine(buildSeedLedger())
}
