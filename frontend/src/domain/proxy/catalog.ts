import type { AreaCode, AreaDef, Person, RouteDef, ShiftSegment, StationDef } from './types'

/** 场景日期固定为任务所述的 2026-12-08（与运行环境日期一致）。 */
export const SCENARIO_DATE = '2026-12-08'

export const SHIFTS: ShiftSegment[] = ['上午', '下午', '夜间']

export const AREAS: AreaDef[] = [
  { code: 'NORTH', name: '北区' },
  { code: 'SOUTH', name: '南区' },
]

export const AREA_NAME: Record<AreaCode, string> = {
  NORTH: '北区',
  SOUTH: '南区',
}

export function areaName(code: AreaCode | string | undefined | null): string {
  if (code === 'NORTH' || code === 'SOUTH') return AREA_NAME[code]
  return code ?? '—'
}

export const STATIONS: StationDef[] = [
  {
    code: 'gate-e-n',
    name: '东门（北区东门岗）',
    areaCode: 'NORTH',
    kind: 'gate',
    note: '北区东门，手机签到带设备可信时刻',
  },
  {
    code: 'pump',
    name: '泵房（东门附近）',
    areaCode: 'NORTH',
    kind: 'pump-house',
    note: '东门附近泵房，门房可开具无时钟纸签',
  },
  {
    code: 'valve',
    name: '阀室（东门附近）',
    areaCode: 'NORTH',
    kind: 'valve-chamber',
    note: '东门附近地下阀室，手机可能无法互联',
  },
  {
    code: 'gate-e-s',
    name: '东门岗（南区相邻同名门岗）',
    areaCode: 'SOUTH',
    kind: 'gate',
    aliasOf: 'gate-e-n',
    note: '与北区东门同名、地理相邻，但行政区域属南区',
  },
]

export const STATION_MAP: Map<string, StationDef> = new Map(STATIONS.map((s) => [s.code, s]))

export const ROUTES: RouteDef[] = [
  {
    id: 'rt-north-east',
    name: '北区东门巡检线',
    areaCode: 'NORTH',
    stationCodes: ['gate-e-n', 'pump', 'valve'],
  },
  {
    id: 'rt-south-east',
    name: '南区同名东门相邻线',
    areaCode: 'SOUTH',
    stationCodes: ['gate-e-s'],
  },
]

export const ROUTE_MAP: Map<string, RouteDef> = new Map(ROUTES.map((r) => [r.id, r]))

/** 场景角色：甲=原班员（地上旧手机），乙=新代巡人（地下新手机）。 */
export const PEOPLE: Person[] = [
  { id: 'p-monitor', name: '陈河', role: '班长' },
  { id: 'p-supervisor', name: '周衡', role: '主管' },
  { id: 'p-foreman', name: '刘岭', role: '领班' },
  { id: 'p-jia', name: '张守班（甲·原班员）', role: '班员', deviceId: 'DEV-OLD-01', deviceName: '地上旧手机' },
  { id: 'p-yi', name: '李乙（乙·新代巡人）', role: '班员', deviceId: 'DEV-NEW-02', deviceName: '地下新手机' },
  { id: 'p-gatekeeper', name: '老钱（泵房门房）', role: '门房' },
  { id: 'p-system', name: '系统（可信时钟）', role: '系统' },
]

export const PERSON_MAP: Map<string, Person> = new Map(PEOPLE.map((p) => [p.id, p]))

export const KIND_LABEL: Record<string, string> = {
  timed_checkin: '带时刻签到',
  paper_slip: '门房纸签',
  photo: '现场照片',
  receipt: '手机回执',
}

export const SHIFT_CODE: Record<ShiftSegment, string> = {
  上午: 'AM',
  下午: 'PM',
  夜间: 'NT',
}

/** 解析时间入参：数字按毫秒时间戳，字符串按 ISO；空值返回 undefined。 */
export function toTimestamp(value: number | string | Date | null | undefined): number | undefined {
  if (value === null || value === undefined || value === '') return undefined
  if (value instanceof Date) return value.getTime()
  if (typeof value === 'number') return value
  const parsed = Date.parse(value)
  return Number.isNaN(parsed) ? undefined : parsed
}

/** 统一按东八区显示，避免运行环境时区影响场景核对。 */
export function formatDateTime(ts: number | null | undefined): string {
  if (ts === null || ts === undefined || Number.isNaN(ts)) return '—'
  const d = new Date(ts + 8 * 3600 * 1000)
  const p = (n: number) => String(n).padStart(2, '0')
  return `${d.getUTCFullYear()}-${p(d.getUTCMonth() + 1)}-${p(d.getUTCDate())} ${p(d.getUTCHours())}:${p(d.getUTCMinutes())}:${p(d.getUTCSeconds())}`
}

export function formatTime(ts: number | null | undefined): string {
  if (ts === null || ts === undefined || Number.isNaN(ts)) return '无 trusted 时刻'
  const d = new Date(ts + 8 * 3600 * 1000)
  const p = (n: number) => String(n).padStart(2, '0')
  return `${p(d.getUTCHours())}:${p(d.getUTCMinutes())}:${p(d.getUTCSeconds())}`
}

/** datetime-local 输入值（东八区墙钟）转毫秒时间戳。 */
export function fromLocalInput(value: string): number | undefined {
  if (!value) return undefined
  // datetime-local 形如 2026-12-08T08:05；补上东八区偏移
  const withZone = value.length === 16 ? `${value}:00+08:00` : value
  return toTimestamp(withZone)
}

export function toLocalInput(ts: number | null | undefined): string {
  if (ts === null || ts === undefined) return ''
  const d = new Date(ts + 8 * 3600 * 1000)
  const p = (n: number) => String(n).padStart(2, '0')
  return `${d.getUTCFullYear()}-${p(d.getUTCMonth() + 1)}-${p(d.getUTCDate())}T${p(d.getUTCHours())}:${p(d.getUTCMinutes())}`
}
