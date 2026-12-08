/**
 * 代巡凭据 / 离线核销领域模型。
 *
 * 业务主线（见 /proxy 工作台与 scripts 场景自检）：
 * - 主管按「区域 + 班段」登记代巡离线核销权限，额度以「名额站次」计；
 * - 持有人在现场（含两台手机无法互联）可当场签发最终有效的销项；
 * - 核销以原签号幂等、以名额槽位与站次唯一约束保证「一站只核销一人/一名额」；
 * - 现场记录（带时刻签到、门房纸签、照片、迟到回执）永远保留；
 * - 纸签没有可信时钟，回传先后不得当作到场先后；
 * - 撤销/改派的离线送达延迟不影响已兑付名额，重连不可倒改；
 * - 重开凭据可继续核验指定站点，派出的下一站沿授权链追溯到原凭据。
 */

export type ShiftSegment = '上午' | '下午' | '夜间'

export type AreaCode = 'NORTH' | 'SOUTH'

export type PersonRole = '班长' | '主管' | '领班' | '班员' | '门房' | '系统'

export interface Person {
  id: string
  name: string
  role: PersonRole
  /** 常用设备编号（用于双机演练与回执归属） */
  deviceId?: string
  deviceName?: string
}

export interface HolderRef {
  id: string
  name: string
  role?: PersonRole
}

export interface AreaDef {
  code: AreaCode
  name: string
}

export type StationKind = 'gate' | 'pump-house' | 'valve-chamber' | 'checkpoint'

export interface StationDef {
  code: string
  name: string
  areaCode: AreaCode
  kind: StationKind
  /** 跨区同名站点（如南区相邻的同名东门岗） */
  aliasOf?: string
  note?: string
}

export interface RouteDef {
  id: string
  name: string
  areaCode: AreaCode
  stationCodes: string[]
}

export type CredentialStatus = '有效' | '已撤销'

export type DeliveryState = 'pending' | 'delivered'

/** 代巡额度的一个「名额」：一个名额只能兑付一个站次 */
export interface QuotaSlot {
  no: string
  status: 'free' | 'consumed'
  holderId: string
  holderName: string
  consumedByWriteOffId?: string
  consumedAt?: number
}

/** 主管在地面的改派记录（旧持有人设备可能仍未收到） */
export interface Reassignment {
  id: string
  at: number
  by: HolderRef
  fromHolder: HolderRef
  toHolder: HolderRef
  reason: string
  /** 改派变更是否已送达原持有人手机 */
  delivery: DeliveryState
  deliveredAt?: number
  /** 改派前凭据版本（地下旧手机可能仍停留在该版本） */
  previousVersion: number
}

export interface Revocation {
  at: number
  by: HolderRef
  reason: string
  delivery: DeliveryState
  deliveredAt?: number
}

/** 核销时冻结的授权范围快照：班长可从已销项目查回「当时」的资格 */
export interface AuthSnapshot {
  credentialId: string
  credentialNo: string
  version: number
  title: string
  areaCode: AreaCode
  areaName: string
  shift: ShiftSegment
  routeId: string
  routeName: string
  holderId: string
  holderName: string
  originalHolderId: string
  originalHolderName: string
  quotaTotal: number
  registeredAt: number
  registeredBy: HolderRef
  requestedBy: HolderRef
  rootId: string
  reopenedFromId?: string
  deviceKnownVersion?: number
  staleOfflineCopy?: boolean
}

export interface Credential {
  id: string
  no: string
  title: string
  kind: 'proxy-credential'
  status: CredentialStatus
  /** 登记为 v1；改派/撤销等变更递增 */
  version: number
  createdAt: number
  registeredBy: HolderRef
  requestedBy: HolderRef
  areaCode: AreaCode
  shift: ShiftSegment
  routeId: string
  routeName: string
  /** 当前登记归属的核销权限持有人 */
  holder: HolderRef
  /** 出发前登记的原始归属 */
  originalHolder: HolderRef
  quotaTotal: number
  slots: QuotaSlot[]
  reassignment?: Reassignment
  revocation?: Revocation
  /** 重开链：本凭据由哪张凭据重开而来 */
  reopenedFromId?: string
  /** 授权根凭据（重开链顶端） */
  rootId: string
  /** 重开时指定要接着核验的站点（如泵房） */
  purposeStationCode?: string
  note?: string
}

export type EvidenceKind = 'timed_checkin' | 'paper_slip' | 'photo' | 'receipt'

export type MaterialConfirmStatus = 'unconfirmed' | 'confirmed' | 'rejected'

export interface MaterialConfirmation {
  status: MaterialConfirmStatus
  by?: HolderRef
  at?: number
  note?: string
}

/** 现场记录 / 证据材料：只增不删，跨区、失败的记录也保留 */
export interface SiteEvidence {
  id: string
  code: string
  kind: EvidenceKind
  person: HolderRef
  deviceId?: string
  deviceName?: string
  stationCode: string
  stationName: string
  areaCode: AreaCode
  shift?: ShiftSegment
  /** 可信到场/作业时刻；纸签为 null（没有可信时钟） */
  arrivalAt: number | null
  /** 纸签上手写的时间原文（不可作为可信时钟） */
  arrivalTimeText?: string
  clockTrusted: boolean
  clockNote?: string
  /** 本机记录时刻 */
  recordedAt?: number
  /** 回执/记录回传到达时刻——不能用来判定到场先后 */
  transmittedAt?: number
  /** 原签号（重复提交幂等键） */
  signNo?: string
  /** 纸签编号 */
  paperNo?: string
  /** 照片索引（本实现以引用串保存，可替换为上传后的 URL） */
  photoRef?: string
  /** 照片由哪条记录共享而来 */
  photoSharedFromId?: string
  /** 已共享给哪些人 */
  sharedWith: HolderRef[]
  confirmation: MaterialConfirmation
  occurrenceId?: string
  credentialId?: string
  note?: string
  retained: true
  createdAt: number
}

export type OccurrenceStatus = '待核销' | '已核销' | '见证暂收' | '已取消'

/** 路线待办中的一个站次（核销结果回写目标） */
export interface StationOccurrence {
  id: string
  code: string
  routeId: string
  routeName: string
  stationCode: string
  stationName: string
  areaCode: AreaCode
  shift: ShiftSegment
  seq: number
  status: OccurrenceStatus
  /** 授权/派出该站次的凭据 */
  credentialId?: string
  dispatchId?: string
  assignee?: HolderRef
  createdAt: number
  writeOffId?: string
  completedAt?: number
  witnessIds: string[]
  note?: string
}

export type SyncState = 'local-final' | 'reconciled'

/** 已核销销项：签发即最终有效、不可变，重连/撤销/改派均不得倒改 */
export interface WriteOff {
  id: string
  no: string
  signNo: string
  status: '已核销'
  final: true
  immutable: true
  credentialId: string
  credentialNo: string
  authSnapshot: AuthSnapshot
  occurrenceId: string
  occurrenceCode: string
  stationCode: string
  stationName: string
  areaCode: AreaCode
  areaName: string
  shift: ShiftSegment
  routeId: string
  routeName: string
  writer: HolderRef
  deviceId?: string
  evidenceIds: string[]
  pendingConfirmationIds: string[]
  operationTime: number | null
  operationTimeBasis: string
  quotaSlotNo: string
  signedAt: number
  siteOperationTime: number | null
  siteOperationTimeText: string
  syncState: SyncState
  syncedAt?: number
  writeBack: {
    target: 'route-todo'
    occurrenceId: string
    status: '已核销'
    at: number
  }
  createdAt: number
}

/** 同一站次/同一名额下未获核销一方的真实到场，暂收为现场见证并可查回 */
export interface WitnessRecord {
  id: string
  code: string
  occurrenceId: string
  occurrenceCode: string
  stationCode: string
  stationName: string
  areaCode: AreaCode
  shift?: ShiftSegment
  person: HolderRef
  deviceId?: string
  evidenceIds: string[]
  relatedWriteOffId?: string
  reason: string
  status: '见证暂收'
  note?: string
  createdAt: number
}

export type SubmissionOutcome = 'accepted' | 'duplicate' | 'rejected'

export interface SubmissionAttempt {
  id: string
  at: number
  signNo: string
  credentialId?: string
  occurrenceId?: string
  writer: HolderRef
  deviceId?: string
  knownCredentialVersion?: number
  outcome: SubmissionOutcome
  writeOffId?: string
  message: string
}

/** 主管在两台手机无法互联时派出的下一站，带完整授权链 */
export interface Dispatch {
  id: string
  code: string
  credentialId: string
  rootCredentialId: string
  /** 从原授权根到直接依据凭据的 id 链 */
  chainCredentialIds: string[]
  occurrenceId: string
  occurrenceCode: string
  stationCode: string
  stationName: string
  assignee?: HolderRef
  by: HolderRef
  at: number
  note?: string
}

export type RulingDecisionKind = '仍可签（已兑付）' | '仍可签（待签发）' | '暂收现场见证'

export interface RulingDecision {
  occurrenceId: string
  occurrenceCode: string
  stationCode: string
  stationName: string
  signer: HolderRef
  decision: RulingDecisionKind
  writeOffId?: string
  witnessId?: string
  reason: string
}

/** 领班依据原代巡凭据与送达状态作出的裁决 */
export interface ForemanRuling {
  id: string
  credentialId: string
  credentialNo: string
  foreman: HolderRef
  at: number
  conclusion: string
  decisions: RulingDecision[]
}

export interface LedgerEvent {
  id: string
  at: number
  type: '登记' | '改派' | '撤销' | '重开' | '派站' | '记录' | '确认' | '共享' | '核销' | '见证' | '对账' | '裁决' | '提交'
  message: string
  refId?: string
}

export interface Ledger {
  schema: 1
  scenarioDate: string
  people: Person[]
  credentials: Credential[]
  occurrences: StationOccurrence[]
  evidence: SiteEvidence[]
  writeOffs: WriteOff[]
  witnesses: WitnessRecord[]
  submissions: SubmissionAttempt[]
  dispatches: Dispatch[]
  rulings: ForemanRuling[]
  events: LedgerEvent[]
  seq: Record<string, number>
  updatedAt: number
}

export interface OpResult<T = unknown> {
  ok: boolean
  message: string
  data?: T
  /** 重复原签号命中已有核销 */
  duplicated?: boolean
  /** 冲突时自动暂收的见证记录 id */
  witnessId?: string
  /** 机器可读错误码，便于自检与外部对接 */
  code?:
    | 'VALIDATION'
    | 'AREA_MISMATCH'
    | 'SHIFT_MISMATCH'
    | 'CREDENTIAL_REVOKED'
    | 'UNAUTHORIZED'
    | 'QUOTA_EXHAUSTED'
    | 'OCCURRENCE_TAKEN'
    | 'SIGN_NO_DUPLICATE'
    | 'NOT_FOUND'
}

export interface ProxyStats {
  credentialTotal: number
  credentialActive: number
  credentialRevoked: number
  quotaTotal: number
  quotaConsumed: number
  quotaRemaining: number
  occurrenceTotal: number
  occurrenceDone: number
  occurrencePending: number
  witnessCount: number
  evidenceCount: number
  pendingMaterialCount: number
  writeOffCount: number
  duplicateCount: number
  rejectedCount: number
}

export interface ReopenBrief {
  credential: Credential
  root: Credential
  lineage: Credential[]
  continuation?: Credential
  eligibleSigners: Array<{
    person: HolderRef
    credentialId: string
    credentialNo: string
    scopeText: string
    quotaRemaining: number
    relation: '当前持有人' | '原始持有人'
  }>
  targetStation?: StationDef
  pendingMaterials: SiteEvidence[]
  dispatches: Dispatch[]
}

export interface DispatchTrace {
  dispatch: Dispatch
  chain: Array<{ credential: Credential; snapshot: AuthSnapshot }>
  occurrence?: StationOccurrence
  writeOff?: WriteOff
}

export interface AuditView {
  writeOff: WriteOff
  credential?: Credential
  evidence: SiteEvidence[]
  duplicateAttempts: SubmissionAttempt[]
  ruling?: ForemanRuling
  chain: Credential[]
}
