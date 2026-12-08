// 既有页面回归冒烟：Overview / 通用工作台 / 离线同步 / 移动 desk 入口
import { chromium } from 'playwright'

const LIB = '/workspace/proxy-check/libs/usr/lib/aarch64-linux-gnu:/workspace/proxy-check/libs/lib/aarch64-linux-gnu'
const browser = await chromium.launch({
  headless: true,
  executablePath: '/home/node/.cache/ms-playwright/chromium-1148/chrome-linux/chrome',
  args: ['--no-sandbox', '--disable-dev-shm-usage', '--disable-gpu'],
})
const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, locale: 'zh-CN' })
const errors = []
page.on('pageerror', (e) => errors.push(String(e)))

const targets = [
  ['http://127.0.0.1:5173/', '运营概览', 'text=运营概览'],
  ['http://127.0.0.1:5173/checkin', '签到记录工作台', '[data-testid="open-create"]'],
  ['http://127.0.0.1:5173/sync', '离线同步中心', 'text=离线同步中心'],
  ['http://127.0.0.1:5173/desk/index.html', '移动 desk 页', '#form'],
  ['http://127.0.0.1:5173/area', '区域工作台', '[data-testid="open-create"]'],
]
let ok = 0
for (const [url, name, selector] of targets) {
  try {
    await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 20000 })
    await page.waitForSelector(selector, { timeout: 10000 })
    console.log(`PASS  ${name} (${url})`)
    ok++
  } catch (e) {
    console.log(`FAIL  ${name}: ${e.message.split('\n')[0]}`)
  }
}
// 通用工作台创建一条签到记录，确认既有 CRUD 未受影响
try {
  await page.goto('http://127.0.0.1:5173/checkin', { waitUntil: 'domcontentloaded' })
  await page.click('[data-testid="open-create"]')
  await page.fill('[data-testid="create-签到时间"]', '2026-12-08 11:30')
  await page.fill('[data-testid="create-签到位点"]', '回归测试点')
  await page.fill('[data-testid="create-巡检人员"]', '回归员')
  await page.click('[data-testid="submit-create"]')
  await page.waitForSelector('.modal-backdrop', { state: 'hidden', timeout: 8000 })
  await page.waitForSelector('text=回归测试点', { timeout: 8000 })
  console.log('PASS  通用工作台签到 CRUD 正常（新行已入表）')
  ok++
} catch (e) {
  console.log(`FAIL  通用工作台 CRUD: ${e.message.split('\n')[0]}`)
}
console.log(`\n${ok}/6 既有页面冒烟通过；pageerrors=${errors.length}`, errors.slice(0, 3).join(' | '))
await browser.close()
process.exit(ok === 6 && errors.length === 0 ? 0 : 1)
