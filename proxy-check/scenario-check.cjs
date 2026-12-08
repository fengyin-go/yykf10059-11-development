/* 代巡核销场景规则自检：直接驱动编译后的领域引擎，覆盖题目全部不变量。 */
const assert = require('node:assert/strict')
const { ProxyEngine, compareArrivalOrder } = require('/tmp/proxy-check-build/engine.js')
const { buildSeedLedger } = require('/tmp/proxy-check-build/seed.js')

let passed = 0
function check(name, fn) {
  try {
    fn()
    passed++
    console.log(`  ✓ ${name}`)
  } catch (err) {
    console.error(`  ✗ ${name}`)
    console.error(err && err.stack ? err.stack : err)
    process.exitCode = 1
  }
}

const B = Date.parse('2026-12-08T11:00:00+08:00')

// ── 1. 种子台账完整承载两条主线 ──
const seed = buildSeedLedger()
const e0 = new ProxyEngine(seed)
check('种子：3 张凭据 / 2 张已核销 / 1 条见证 / 10 条现场记录 / 6 站次', () => {
  assert.equal(e0.state.credentials.length, 3)
  assert.equal(e0.state.writeOffs.length, 2)
  assert.equal(e0.state.witnesses.length, 1)
  assert.equal(e0.state.evidence.length, 10)
  assert.equal(e0.state.occurrences.length, 6)
  assert.equal(e0.state.dispatches.length, 1)
  assert.equal(e0.state.rulings.length, 1)
})

check('东门可信签到核销快照冻结为北区·上午·乙，且重复签号幂等', () => {
  const wo = e0.state.writeOffs.find((w) => w.id === 'wo-b-gate')
  assert.equal(wo.signNo, 'SIGN-B-GATE-01')
  assert.equal(wo.authSnapshot.areaCode, 'NORTH')
  assert.equal(wo.authSnapshot.shift, '上午')
  assert.equal(wo.authSnapshot.holderId, 'p-yi')
  assert.equal(wo.siteOperationTime, Date.parse('2026-12-08T08:05:00+08:00'))
  const dup = e0.repeatSignNo('wo-b-gate', B)
  assert.equal(dup.ok, true)
  assert.equal(dup.duplicated, true)
  assert.equal(e0.state.writeOffs.length, 2, '重复提交不得新增销项')
  const attempts = e0.state.submissions.filter((s) => s.signNo === 'SIGN-B-GATE-01')
  assert.ok(attempts.some((s) => s.outcome === 'duplicate'))
})

check('A 案：甲泵房已兑付且不可变，乙阀室转为见证', () => {
  const a = e0.getCredential('crd-east-race')
  assert.equal(a.slots[0].status, 'consumed')
  assert.equal(a.slots[0].consumedByWriteOffId, 'wo-a-pump')
  assert.equal(e0.state.occurrences.find((o) => o.id === 'occ-a-pump').status, '已核销')
  const valve = e0.state.occurrences.find((o) => o.id === 'occ-a-valve')
  assert.equal(valve.status, '见证暂收')
  assert.equal(valve.witnessIds[0], 'wit-a-yi-valve')
  const wit = e0.state.witnesses[0]
  assert.equal(wit.person.id, 'p-yi')
  assert.ok(wit.evidenceIds.length === 2)
  // 对账不改变销项
  const before = JSON.stringify(e0.state.writeOffs.map((w) => [w.id, w.signNo, w.quotaSlotNo]))
  e0.reconcile(B)
  const after = JSON.stringify(e0.state.writeOffs.map((w) => [w.id, w.signNo, w.quotaSlotNo]))
  assert.equal(before, after)
})

check('纸签无时钟：回传先后不能当到场先后；纸签 vs 照片不可排序', () => {
  const receipt = e0.state.evidence.find((x) => x.id === 'ev-b-pump-receipt') // 回执时刻08:31，回传10:12
  const photo = e0.state.evidence.find((x) => x.id === 'ev-b-pump-photo') // 拍摄08:36，回传09:05
  const order = compareArrivalOrder(receipt, photo)
  assert.equal(order.result, 'a-first', '按可信时刻回执08:31早于照片08:36，尽管照片回传更早')
  const paper = e0.state.evidence.find((x) => x.id === 'ev-b-pump-paper')
  assert.equal(compareArrivalOrder(paper, photo).result, 'unknown')
  assert.equal(paper.arrivalAt, null)
  assert.equal(paper.clockTrusted, false)
})

check('南区同名门岗：记录保留，用北区凭据核销被拒（AREA_MISMATCH）', () => {
  const south = e0.state.evidence.find((x) => x.id === 'ev-b-south-time')
  assert.equal(south.areaCode, 'SOUTH')
  const r = e0.submitWriteOff({
    signNo: 'SIGN-B-SOUTH-GATE-RETRY',
    credentialId: 'crd-nam-01',
    occurrenceId: 'occ-s-gate',
    writerPersonId: 'p-yi',
    evidenceIds: ['ev-b-south-time'],
    at: B,
  })
  assert.equal(r.ok, false)
  assert.equal(r.code, 'AREA_MISMATCH')
  assert.equal(e0.state.writeOffs.length, 2)
  assert.ok(e0.state.evidence.some((x) => x.id === 'ev-b-south-time'), '现场记录仍在')
})

check('重开简报：乙有权接着核泵房、纸签/迟到回执欠确认、下一站可追溯原授权', () => {
  const brief = e0.reopenBrief('crd-nam-01')
  assert.equal(brief.ok, true)
  const b = brief.data
  assert.equal(b.continuation.id, 'crd-nam-01-r1')
  assert.equal(b.targetStation.code, 'pump')
  const yiSigner = b.eligibleSigners.find((s) => s.person.id === 'p-yi')
  assert.ok(yiSigner)
  assert.equal(yiSigner.quotaRemaining, 1)
  const pendingIds = b.pendingMaterials.map((m) => m.id)
  assert.ok(pendingIds.includes('ev-b-pump-paper'))
  assert.ok(pendingIds.includes('ev-b-pump-receipt'))
  assert.ok(b.dispatches.some((d) => d.id === 'disp-r1-valve'))
  assert.deepEqual(b.lineage.map((c) => c.id), ['crd-nam-01', 'crd-nam-01-r1'])
  const trace = e0.traceDispatch('disp-r1-valve')
  assert.equal(trace.data.chain[0].credential.id, 'crd-nam-01')
  assert.equal(trace.data.chain[1].credential.id, 'crd-nam-01-r1')
  assert.equal(trace.data.dispatch.rootCredentialId, 'crd-nam-01')
  const audit = e0.auditWriteOff('wo-b-gate')
  assert.ok(audit.data.duplicateAttempts.length >= 2)
  assert.equal(audit.data.writeOff.authSnapshot.areaName, '北区')
})

check('领班裁决按原凭据给出两方结论', () => {
  const r = e0.buildRuling('crd-east-race', 'p-foreman', B)
  assert.equal(r.ok, true)
  assert.equal(r.data.decisions.length, 2)
  assert.ok(r.data.decisions.some((d) => d.stationCode === 'pump' && d.decision === '仍可签（已兑付）' && d.writeOffId === 'wo-a-pump'))
  assert.ok(r.data.decisions.some((d) => d.stationCode === 'valve' && d.decision === '暂收现场见证' && d.witnessId === 'wit-a-yi-valve'))
})

check('外人凭共享照片不能越权签署', () => {
  const r = e0.submitWriteOff({
    signNo: 'SIGN-OUTSIDER-1',
    credentialId: 'crd-east-race',
    occurrenceId: 'occ-a-valve',
    writerPersonId: 'p-gatekeeper',
    evidenceIds: ['ev-a-jia-pump-photo'], // 甲共享出来的照片
    at: B,
  })
  assert.equal(r.ok, false)
  assert.equal(r.code, 'UNAUTHORIZED')
})

// ── 2. 现场完成 B 案泵房接续核销 ──
const e1 = new ProxyEngine(buildSeedLedger())
check('确认纸签后，乙凭 R1 接续核销泵房，作业时间取可信照片/回执而非回传顺序', () => {
  const conf = e1.confirmMaterial('ev-b-pump-paper', { byPersonId: 'p-foreman', at: B })
  assert.equal(conf.ok, true)
  const r = e1.submitWriteOff({
    signNo: 'SIGN-B-PUMP-FINAL',
    credentialId: 'crd-nam-01-r1',
    occurrenceId: 'occ-b-pump',
    writerPersonId: 'p-yi',
    deviceId: 'DEV-NEW-02',
    evidenceIds: ['ev-b-pump-paper', 'ev-b-pump-receipt', 'ev-b-pump-photo'],
    at: B + 600000,
  })
  assert.equal(r.ok, true, r.message)
  assert.equal(r.data.stationCode, 'pump')
  assert.equal(r.data.quotaSlotNo, 'Q-DX-NA-AM-20261208-01-R1-1')
  // 最早可信时刻 = 旧回执 08:31（照片 08:36）；纸签无时钟不参与
  assert.equal(r.data.operationTime, Date.parse('2026-12-08T08:31:00+08:00'))
  assert.ok(r.data.pendingConfirmationIds.includes('ev-b-pump-receipt'), '迟到回执仍欠确认时应被标记')
  assert.equal(e1.getCredential('crd-nam-01-r1').slots[0].status, 'consumed')
  assert.equal(e1.state.occurrences.find((o) => o.id === 'occ-b-pump').status, '已核销')
  // 再次重复同一签号
  const again = e1.submitWriteOff({
    signNo: 'SIGN-B-PUMP-FINAL', credentialId: 'crd-nam-01-r1', occurrenceId: 'occ-b-pump',
    writerPersonId: 'p-yi', evidenceIds: ['ev-b-pump-photo'], at: B + 700000,
  })
  assert.equal(again.duplicated, true)
  assert.equal(e1.state.writeOffs.length, 3)
})

// ── 3. 全新演练案：甲先签泵房 → 乙阀室被名额挡下转见证 ──
const e2 = new ProxyEngine(buildSeedLedger())
check('双机竞速分支一：甲（地上 v2）先兑付，乙（地下 v1）阀室转见证，仅 1 张新销项', () => {
  const drill = e2.startDrillRace({ at: B })
  assert.equal(drill.ok, true, drill.message)
  const { credentialId, pumpOccurrenceId, valveOccurrenceId } = drill.data
  e2.addEvidence({ kind: 'timed_checkin', personId: 'p-jia', stationCode: 'pump', occurrenceId: pumpOccurrenceId, arrivalAt: B + 120000, at: B + 120000, signNo: 'SIGN-D-JIA-TIME' })
  const jia = e2.submitWriteOff({
    signNo: 'SIGN-D-JIA-PUMP', credentialId, occurrenceId: pumpOccurrenceId, writerPersonId: 'p-jia',
    deviceId: 'DEV-OLD-01', evidenceIds: e2.state.evidence.filter((x) => x.occurrenceId === pumpOccurrenceId).map((x) => x.id),
    knownCredentialVersion: 2, at: B + 300000,
  })
  assert.equal(jia.ok, true, jia.message)
  const yiEv = e2.addEvidence({ kind: 'timed_checkin', personId: 'p-yi', stationCode: 'valve', occurrenceId: valveOccurrenceId, arrivalAt: B + 180000, at: B + 180000 })
  const yi = e2.submitWriteOff({
    signNo: 'SIGN-D-YI-VALVE', credentialId, occurrenceId: valveOccurrenceId, writerPersonId: 'p-yi',
    deviceId: 'DEV-NEW-02', evidenceIds: [yiEv.data.id], knownCredentialVersion: 1, at: B + 400000,
  })
  assert.equal(yi.ok, false)
  assert.equal(yi.code, 'QUOTA_EXHAUSTED')
  assert.ok(yi.witnessId)
  const drillWos = e2.state.writeOffs.filter((w) => w.credentialId === credentialId)
  assert.equal(drillWos.length, 1)
  const wit = e2.state.witnesses.find((w) => w.id === yi.witnessId)
  assert.equal(wit.person.id, 'p-yi')
  const rec = e2.reconcile(B + 500000)
  assert.equal(rec.ok, true)
  const ruling = e2.buildRuling(credentialId, 'p-foreman', B + 510000)
  assert.equal(ruling.ok, true)
  assert.ok(ruling.data.decisions.some((d) => d.decision === '仍可签（已兑付）'))
  assert.ok(ruling.data.decisions.some((d) => d.decision === '暂收现场见证'))
})

// ── 4. 镜像分支：乙（地下旧副本）先签阀室成功，甲泵房转见证 ──
const e3 = new ProxyEngine(buildSeedLedger())
check('双机竞速分支二：乙旧副本先签也能拿到可兑现名额；甲后到只能见证；规则与顺序无关', () => {
  const drill = e3.startDrillRace({ at: B + 86400000 }) // 次日同一时刻，避免与分支一混
  assert.equal(drill.ok, true, drill.message)
  const { credentialId, pumpOccurrenceId, valveOccurrenceId } = drill.data
  const yiEv = e3.addEvidence({ kind: 'photo', personId: 'p-yi', stationCode: 'valve', occurrenceId: valveOccurrenceId, arrivalAt: B + 86400000 + 180000, at: B + 86400000 + 180000 })
  const yi = e3.submitWriteOff({
    signNo: 'SIGN-D2-YI-VALVE', credentialId, occurrenceId: valveOccurrenceId, writerPersonId: 'p-yi',
    deviceId: 'DEV-NEW-02', evidenceIds: [yiEv.data.id], knownCredentialVersion: 1, at: B + 86400000 + 400000,
  })
  assert.equal(yi.ok, true, yi.message)
  assert.equal(yi.data.writer.id, 'p-yi')
  assert.equal(yi.data.authSnapshot.staleOfflineCopy, true)
  const jiaEv = e3.addEvidence({ kind: 'timed_checkin', personId: 'p-jia', stationCode: 'pump', occurrenceId: pumpOccurrenceId, arrivalAt: B + 86400000 + 200000, at: B + 86400000 + 200000 })
  const jia = e3.submitWriteOff({
    signNo: 'SIGN-D2-JIA-PUMP', credentialId, occurrenceId: pumpOccurrenceId, writerPersonId: 'p-jia',
    deviceId: 'DEV-OLD-01', evidenceIds: [jiaEv.data.id], knownCredentialVersion: 2, at: B + 86400000 + 420000,
  })
  assert.equal(jia.ok, false)
  assert.equal(jia.code, 'QUOTA_EXHAUSTED')
  assert.ok(jia.witnessId)
  assert.equal(e3.state.writeOffs.filter((w) => w.credentialId === credentialId).length, 1)
})

// ── 5. 撤销窗口：撤销前签发有效；撤销且送达后拒绝 ──
const e4 = new ProxyEngine(buildSeedLedger())
check('撤销时间线：撤销前的当场签发有效并冻结快照；撤销送达后的新签发被拒', () => {
  const reg = e4.registerCredential({
    requestedByPersonId: 'p-monitor', registeredByPersonId: 'p-supervisor',
    areaCode: 'NORTH', shift: '下午', routeId: 'rt-north-east', holderPersonId: 'p-jia', quotaTotal: 1, at: B,
  })
  const cid = reg.data.id
  const ev = e4.addEvidence({ kind: 'timed_checkin', personId: 'p-jia', stationCode: 'valve', arrivalAt: B + 1000, at: B + 1000, signNo: 'SIGN-REV-1' })
  const before = e4.submitWriteOff({ signNo: 'SIGN-REV-1', credentialId: cid, stationCode: 'valve', writerPersonId: 'p-jia', evidenceIds: [ev.data.id], at: B + 4000 })
  assert.equal(before.ok, true, before.message)
  const rev = e4.revokeCredential(cid, { byPersonId: 'p-supervisor', reason: '临时撤销', deliveredToHolder: true, at: B + 5000 })
  assert.equal(rev.ok, true)
  const ev2 = e4.addEvidence({ kind: 'timed_checkin', personId: 'p-jia', stationCode: 'pump', arrivalAt: B + 6000, at: B + 6000, signNo: 'SIGN-REV-2' })
  const after = e4.submitWriteOff({ signNo: 'SIGN-REV-2', credentialId: cid, stationCode: 'pump', writerPersonId: 'p-jia', evidenceIds: [ev2.data.id], at: B + 7000, knownCredentialVersion: 2 })
  assert.equal(after.ok, false)
  assert.equal(after.code, 'CREDENTIAL_REVOKED')
  // 旧签销项仍在且不可变
  assert.equal(e4.state.writeOffs.find((w) => w.signNo === 'SIGN-REV-1').status, '已核销')
})

// ── 6. 派站规则：跨区拒绝；重开件派站带链；只有主管能登记/派站 ──
const e5 = new ProxyEngine(buildSeedLedger())
check('派下一站：跨区同名岗被拒；R1 派东门沿链追溯；角色校验生效', () => {
  const cross = e5.dispatchNextStation('crd-nam-01-r1', { byPersonId: 'p-supervisor', stationCode: 'gate-e-s', at: B })
  assert.equal(cross.ok, false)
  assert.equal(cross.code, 'AREA_MISMATCH')
  const ok = e5.dispatchNextStation('crd-nam-01-r1', { byPersonId: 'p-supervisor', stationCode: 'gate-e-n', assigneePersonId: 'p-yi', at: B + 1000 })
  assert.equal(ok.ok, true, ok.message)
  assert.deepEqual(ok.data.chainCredentialIds, ['crd-nam-01', 'crd-nam-01-r1'])
  const badRole = e5.registerCredential({
    requestedByPersonId: 'p-monitor', registeredByPersonId: 'p-yi',
    areaCode: 'NORTH', shift: '上午', routeId: 'rt-north-east', holderPersonId: 'p-yi', at: B,
  })
  assert.equal(badRole.ok, false)
  const noRoute = e5.dispatchNextStation('crd-east-race', { byPersonId: 'p-supervisor', stationCode: 'gate-e-s', at: B })
  assert.equal(noRoute.ok, false)
})

// ── 7. 同一站次两人：先核销者胜，第二人自动见证 ──
const e6 = new ProxyEngine(buildSeedLedger())
check('同一站次只核销一人：第二次不同签号提交触发 OCCURRENCE_TAKEN 并建见证', () => {
  // occ-a-pump 已由 wo-a-pump 在有效凭据 crd-east-race 下核销；乙（原始持有人）用另一签号再提交
  const r = e6.submitWriteOff({
    signNo: 'SIGN-PUMP-SECOND', credentialId: 'crd-east-race', occurrenceId: 'occ-a-pump',
    writerPersonId: 'p-yi', evidenceIds: ['ev-a-jia-pump-photo'], at: B,
  })
  assert.equal(r.ok, false)
  assert.equal(r.code, 'OCCURRENCE_TAKEN')
  assert.ok(r.witnessId)
  assert.equal(e6.state.writeOffs.filter((w) => w.occurrenceId === 'occ-a-pump').length, 1)
})

console.log(`\n${passed} 组场景断言全部通过`)
