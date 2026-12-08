// 端到端 UI 自检：驱动 /proxy 工作台走完题目关键流程，并检查控制台错误。
import { chromium } from 'playwright'
import { mkdirSync } from 'node:fs'

const BASE = process.env.BASE_URL ?? 'http://127.0.0.1:5173'
const SHOT_DIR = '/workspace/proxy-check/shots'
mkdirSync(SHOT_DIR, { recursive: true })

const results = []
function record(name, ok, detail = '') {
  results.push({ name, ok, detail })
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`)
}

const browser = await chromium.launch({
  headless: true,
  executablePath: '/home/node/.cache/ms-playwright/chromium-1148/chrome-linux/chrome',
  args: ['--no-sandbox', '--disable-dev-shm-usage', '--disable-gpu'],
})
const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, locale: 'zh-CN' })
const page = await context.newPage()
const consoleErrors = []
const pageErrors = []
page.on('console', (msg) => {
  if (msg.type() === 'error') consoleErrors.push(`${msg.text()} @ ${msg.location()?.url ?? ''}`)
})
page.on('pageerror', (err) => pageErrors.push(String(err)))

try {
  await page.goto(`${BASE}/proxy`, { waitUntil: 'networkidle' })
  await page.waitForSelector('[data-testid="proxy-page"]', { timeout: 15000 })
  await page.screenshot({ path: `${SHOT_DIR}/01-credentials.png`, fullPage: true })

  // 1. 种子渲染
  await page.waitForSelector('[data-testid="cred-card-crd-nam-01"]')
  await page.waitForSelector('[data-testid="cred-card-crd-east-race"]')
  await page.waitForSelector('[data-testid="cred-card-crd-nam-01-r1"]')
  const statWo = await page.locator('[data-testid="proxy-stat-writeoff"] .stat-value').innerText()
  record('种子台账渲染 2 张已核销', statWo.trim().startsWith('2'), `stat=${statWo.trim()}`)
  const navProxy = await page.locator('[data-testid="nav-proxy"]').count()
  record('侧边栏存在代巡核销入口', navProxy === 1)

  // 2. 桥接 API 可用
  const bridgeStats = await page.evaluate(() => window.__PROXY_PATROL__?.stats())
  record('window.__PROXY_PATROL__ 桥可用', !!bridgeStats && bridgeStats.writeOffCount === 2, JSON.stringify(bridgeStats))

  // 3. 时钟核对组件：默认旧回执 vs 新照片 → A 更早（尽管回传更晚）
  await page.click('[data-testid="proxy-tab-evidence"]')
  await page.waitForSelector('[data-testid="clock-order-result"]')
  const clockText = await page.locator('[data-testid="clock-order-result"]').innerText()
  record('时钟排序：可信时刻判定回执08:31早于照片08:36', clockText.includes('A 到场更早'), clockText.replace(/\n/g, ' | ').slice(0, 160))
  await page.screenshot({ path: `${SHOT_DIR}/02-evidence-clock.png`, fullPage: true })

  // 4. 完成 B 案泵房接续核销（R1 + 纸签/回执/照片）
  await page.click('[data-testid="proxy-tab-todos"]')
  await page.click('[data-testid="occ-writeoff-occ-b-pump"]')
  await page.waitForSelector('[data-testid="form-writeoff"]')
  const credSelected = await page.inputValue('[data-testid="form-wo-credential"]')
  record('泵房核销弹窗默认选中重开凭据 R1', credSelected === 'crd-nam-01-r1', credSelected)
  const checkedCount = await page.locator('[data-testid^="wo-ev-check-"]:checked').count()
  record('泵房材料默认勾选（纸签/回执/照片）', checkedCount >= 3, `checked=${checkedCount}`)
  await page.click('[data-testid="modal-submit"]')
  await page.waitForSelector('[data-testid="proxy-message"].is-ok', { timeout: 5000 })
  const msg1 = await page.locator('[data-testid="proxy-message"]').innerText()
  record('R1 接续核销泵房成功并回写待办', msg1.includes('销项成功') && msg1.includes('泵房'), msg1.slice(0, 120))
  const pumpStatus = await page.locator(`[data-testid="occ-row-occ-b-pump"]`).getAttribute('data-status')
  record('泵房站次状态回写为已核销', pumpStatus === '已核销', pumpStatus)
  const statWo3 = (await page.locator('[data-testid="proxy-stat-writeoff"] .stat-value').innerText()).trim()
  record('核销总数变为 3', statWo3.startsWith('3'), statWo3)
  await page.screenshot({ path: `${SHOT_DIR}/03-pump-written.png`, fullPage: true })

  // 5. 重复提交东门原签号 → 幂等
  await page.click('[data-testid="proxy-tab-audit"]')
  await page.click('[data-testid="wo-repeat-wo-b-gate"]')
  await page.waitForFunction(() => {
    const el = document.querySelector('[data-testid="proxy-message"]')
    return el && el.textContent.includes('重复提交只抵一站')
  }, { timeout: 5000 })
  const dupMsg = await page.locator('[data-testid="proxy-message"]').innerText()
  record('重复原签号只抵一站', dupMsg.includes('SIGN-B-GATE-01') && dupMsg.includes('只抵一站'), dupMsg.slice(0, 140))
  const statWoAfterDup = (await page.locator('[data-testid="proxy-stat-writeoff"] .stat-value').innerText()).trim()
  record('重复提交后销项数仍为 3', statWoAfterDup.startsWith('3'), statWoAfterDup)

  // 6. 跨区同名门岗核销被拒，弹窗内显示原因，记录保留
  await page.click('[data-testid="proxy-tab-todos"]')
  await page.click('[data-testid="occ-writeoff-occ-s-gate"]')
  await page.waitForSelector('[data-testid="form-writeoff"]')
  await page.click('[data-testid="modal-submit"]')
  await page.waitForSelector('[data-testid="proxy-modal-error"]', { timeout: 5000 })
  const crossErr = await page.locator('[data-testid="proxy-modal-error"]').innerText()
  record('南区同名门岗跨区核销被拒且文案明确', crossErr.includes('区域资格不匹配') && crossErr.includes('南区'), crossErr.slice(0, 160))
  const southRow = await page.locator('[data-testid="ev-row-ev-b-south-time"]').count()
  // 证据在另一个页签；直接查桥接数据
  const southKept = await page.evaluate(() => window.__PROXY_PATROL__.load().evidence.some((e) => e.id === 'ev-b-south-time'))
  record('南区现场记录仍保留', southKept === true)
  await page.keyboard.press('Escape')
  await page.locator('[data-testid="proxy-modal-backdrop"]').click({ position: { x: 10, y: 10 } }).catch(() => {})
  // 若 Escape 未关，点取消
  if (await page.locator('[data-testid="form-writeoff"]').count()) {
    await page.locator('.proxy-modal .btn', { hasText: '取消' }).first().click().catch(() => {})
  }

  // 7. 审计弹窗：查回东门当时授权范围
  await page.click('[data-testid="proxy-tab-audit"]')
  await page.click('[data-testid="wo-audit-wo-b-gate"]')
  await page.waitForSelector('[data-testid="audit-detail"]')
  const auditText = await page.locator('[data-testid="audit-detail"]').innerText()
  record('审计查回当时授权范围（北区·上午·乙·主管/班长）',
    auditText.includes('北区') && auditText.includes('上午') && auditText.includes('李乙') && auditText.includes('陈河') && auditText.includes('周衡'),
    auditText.slice(0, 200).replace(/\n/g, ' | '))
  await page.screenshot({ path: `${SHOT_DIR}/04-audit.png`, fullPage: true })
  await page.locator('[data-testid="audit-detail"] .btn.primary').click()

  // 8. 重开简报
  await page.click('[data-testid="proxy-tab-credentials"]')
  await page.click('[data-testid="cred-brief-crd-nam-01"]')
  await page.waitForSelector('[data-testid="brief-detail"]')
  const briefText = await page.locator('[data-testid="brief-detail"]').innerText()
  record('重开简报指出乙有权接泵房、纸签编号欠确认、下一站可追溯',
    briefText.includes('泵房') && briefText.includes('PAPER-NO-077') && briefText.includes('DISP-20261208-001') && briefText.includes('李乙') && briefText.includes('DX-NA-AM-20261208-01-R1'),
    briefText.replace(/\n/g, ' | ').slice(0, 300))
  await page.screenshot({ path: `${SHOT_DIR}/05-brief.png`, fullPage: true })
  await page.locator('[data-testid="brief-detail"] .btn.primary').click()

  // 9. 双机演练：新开案 → 甲先签泵房成功 → 乙签阀室被名额挡下 → 对账裁决
  await page.click('[data-testid="proxy-tab-drill"]')
  await page.click('[data-testid="drill-new-case"]')
  await page.waitForFunction(() => {
    const el = document.querySelector('[data-testid="proxy-message"]')
    return el && el.textContent.includes('演练案已创建')
  }, { timeout: 5000 })
  const drillCred = await page.inputValue('[data-testid="drill-cred-select"]')
  record('演练新案凭据已选中', drillCred.startsWith('crd-'), drillCred)
  await page.click('[data-testid="drill-jia-arrive-pump"]')
  await page.waitForFunction(() => document.querySelector('[data-testid="proxy-message"]')?.textContent.includes('现场记录 EV-'), { timeout: 5000 })
  await page.click('[data-testid="drill-jia-sign-pump"]')
  await page.waitForFunction(() => document.querySelector('[data-testid="proxy-message"]')?.textContent.includes('销项成功'), { timeout: 5000 })
  const jiaMsg = await page.locator('[data-testid="proxy-message"]').innerText()
  record('演练：甲先签泵房兑付唯一名额', jiaMsg.includes('泵房') && jiaMsg.includes('剩余额度 0 站'), jiaMsg.slice(0, 150))
  await page.click('[data-testid="drill-yi-arrive-valve"]')
  await page.waitForFunction(() => document.querySelector('[data-testid="proxy-message"]')?.textContent.includes('现场记录 EV-'), { timeout: 5000 })
  await page.click('[data-testid="drill-yi-sign-valve"]')
  await page.waitForFunction(() => {
    const t = document.querySelector('[data-testid="proxy-message"]')?.textContent ?? ''
    return t.includes('不能再签销项') || t.includes('OCCURRENCE')
  }, { timeout: 5000 })
  const yiMsg = await page.locator('[data-testid="proxy-message"]').innerText()
  record('演练：乙阀室被唯一名额挡下并转见证', yiMsg.includes('名额') && yiMsg.includes('见证'), yiMsg.slice(0, 180))
  await page.click('[data-testid="drill-reconcile"]')
  await page.waitForSelector('[data-testid="drill-ruling"]', { timeout: 5000 })
  const rulingText = await page.locator('[data-testid="drill-ruling"]').innerText()
  record('演练对账裁决含两种结论', rulingText.includes('仍可签（已兑付）') && rulingText.includes('暂收现场见证'), rulingText.replace(/\n/g, ' | ').slice(0, 200))
  await page.screenshot({ path: `${SHOT_DIR}/06-drill.png`, fullPage: true })

  // 10. 导航与 Overview 入口
  await page.goto(`${BASE}/`, { waitUntil: 'networkidle' })
  await page.click('[data-testid="overview-proxy-entry"]')
  await page.waitForSelector('[data-testid="proxy-page"]', { timeout: 10000 })
  record('Overview 快捷入口可进入 /proxy', page.url().includes('/proxy'), page.url())
  await page.goto(`${BASE}/daixun`, { waitUntil: 'networkidle' })
  await page.waitForSelector('[data-testid="proxy-page"]', { timeout: 10000 })
  record('别名 /daixun 可访问', page.url().includes('/daixun'))

  // 11. 重置恢复种子
  await page.click('[data-testid="proxy-reset"]')
  await page.waitForSelector('[data-testid="proxy-reset-confirm"]')
  await page.click('[data-testid="proxy-reset-confirm"]')
  await page.waitForFunction(() => {
    const v = document.querySelector('[data-testid="proxy-stat-writeoff"] .stat-value')?.textContent
    return v?.trim().startsWith('2')
  }, { timeout: 5000 })
  record('重置后恢复种子（2 张销项）', true)
  await page.screenshot({ path: `${SHOT_DIR}/07-reset.png`, fullPage: true })

  record('浏览器控制台无未捕获错误', pageErrors.length === 0, pageErrors.join(' | ').slice(0, 300))
  const realConsoleErrors = consoleErrors.filter((t) => !t.includes('Service Worker') && !t.includes('favicon') && !t.includes('Download the React'))
  record('控制台无业务报错', realConsoleErrors.length === 0, realConsoleErrors.slice(0, 3).join(' | ').slice(0, 300))
} catch (err) {
  record('UI 自检执行异常', false, err && err.stack ? err.stack.split('\n').slice(0, 4).join(' / ') : String(err))
  await page.screenshot({ path: `${SHOT_DIR}/error.png`, fullPage: true }).catch(() => {})
} finally {
  await browser.close()
}

const failed = results.filter((r) => !r.ok)
console.log(`\n${results.length - failed.length}/${results.length} UI 检查通过`)
if (failed.length) {
  console.log('失败项：', failed.map((f) => f.name).join('；'))
  process.exit(1)
}
