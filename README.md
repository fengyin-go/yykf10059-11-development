# 巡检随手记

巡检员在厂区离线记录设备检查、隐患拍照和读数抄表，回到办公区后核对本机留存的巡检日志。

界面使用 Vue 3 + Vite + TypeScript。业务数据由
`frontend/src/data/` 下的本地数据层提供：首次打开用示例数据播种，之后的登记、筛选与状态流转
结果都持久化在浏览器 `localStorage` 里，刷新或重开浏览器都还在。dev server 已关掉自动打开页面，
启动后按终端打印的地址手工打开。

## 目录结构

```text
.
├── frontend/                 Vue 3 + Vite + TypeScript 前端（唯一运行单元）
│   ├── src/views/WorkbenchView.vue|tsx  全部模块共享工作台
│   ├── src/views/ProxyPatrolView.vue    代巡凭据·离线核销专用办理入口（/proxy，别名 /daixun）
│   ├── src/domain/           每个模块独立数据计算与状态逻辑
│   ├── src/domain/proxy/     代巡授权/名额/幂等/见证/时钟采信/授权追溯纯引擎与场景种子
│   ├── src/api/local-service.ts   本地数据服务：列表、筛选、动作流转、导出
│   ├── src/api/proxy-service.ts  代巡台账持久化（patrol-notes:proxy-ledger:v1）与 window.__PROXY_PATROL__ 桥
│   ├── src/data/             模块元数据 / 示例数据 / localStorage 持久化
│   └── vite.config.ts        dev server 配置（open: false，无 /api 代理）
├── .gitignore
└── docker-compose.yml
```

## 启动

```bash
cd frontend
npm ci
npm run dev
```

前端默认监听 `http://127.0.0.1:5173/`，dev server 不会自动打开浏览器，需要自己访问。

生产构建：

```bash
cd frontend
npm run build
```

## 业务模块

| 模块 | 目录 | 业务对象 | 主要字段 |
| --- | --- | --- | --- |
| 巡检区域 | `area` | 巡检区域 | 区域编号、区域名称、所属厂区 |
| 巡检路线 | `route` | 巡检路线 | 路线名称、起始点位、终点点位 |
| 设备清册 | `equipment` | 设备 | 设备编号、设备名称、型号规格 |
| 签到记录 | `checkin` | 签到记录 | 签到时间、签到位点、巡检人员 |
| 读数抄表 | `reading` | 读数记录 | 抄表时间、仪表编号、当前读数 |
| 缺陷登记 | `defect` | 缺陷记录 | 发现时间、缺陷部位、严重等级 |
| 现场拍照 | `photo` | 照片索引 | 拍摄时间、拍摄对象、所在区域 |
| 温度记录 | `temp` | 温度记录 | 测量时间、测点位置、温度数值 |
| 振动检测 | `vibration` | 振动检测 | 检测时间、测点编号、振动值 |
| 润滑记录 | `lubrication` | 润滑记录 | 润滑时间、润滑点号、油脂型号 |
| 清洁记录 | `clean` | 清洁记录 | 清洁时间、清洁对象、清洁方式 |
| 备件核对 | `spare` | 备件核对 | 核对时间、备件编号、账面数量 |
| 工具借还 | `tool` | 工具借还 | 工具编号、借出时间、借出人员 |
| 随手笔记 | `note` | 随手笔记 | 记录时间、记录地点、简要描述 |
| 离线草稿 | `draft` | 离线草稿 | 草稿标题、创建时间、关联区域 |
| 日志复核 | `review` | 日志复核 | 记录编号、复核人员、复核意见 |
| 巡检日报 | `report` | 巡检日报 | 日报日期、巡检区域、异常项数 |
| 班次交接 | `handover` | 班次交接 | 交出人员、接班人员、未完成项 |
| 告警推送 | `alert` | 告警推送 | 告警级别、告警内容、涉及设备 |
| 巡检汇总 | `bundle` | 巡检汇总 | 汇总日期、覆盖区域、完成率 |

## 代巡凭据与离线核销（/proxy）

新增独立办理入口「代巡核销」（侧边栏与运营概览均有入口，路由 `/proxy`，别名 `/daixun`、`/proxy-patrol`、`/daixun-hexiao`），
解决区域台账缺少可核销离线签到的代巡凭据问题。领域逻辑全部在 `src/domain/proxy/`（纯 TypeScript 引擎，可脱离 Vue/浏览器自检），
持久化在 `src/api/proxy-service.ts` 的 `localStorage` 键 `patrol-notes:proxy-ledger:v1`，首次打开播种 2026-12-08 的完整场景。

覆盖的业务规则：

- **按区域 + 班段授权**：主管登记凭据（关联路线、归属持有人、额度站数）；核销时冻结当时授权快照，班长可从已销项目查回授权范围与现场作业时间。
- **一个名额一站**：额度以名额槽位计，槽位与站次双重唯一；泵房、阀室争抢唯一名额时，先签发兑付者锁定为最终销项，另一方真实到场自动/手动暂收为「现场见证」并可查回。
- **离线最终有效 + 不可倒改**：持有人现场签发即 `已核销/immutable`；改派、撤销在离线设备上的送达延迟不影响旧副本签发；联网对账只同步状态，绝不改写已兑付名额。
- **原签号幂等**：手机重复提交同一原签号只返回已有销项、只抵一站；审计弹窗列出该签号全部提交记录。
- **跨区同名门岗**：乙持北区·上午凭据在南区相邻同名东门岗签到，现场记录（含照片）永久保留，但核销返回 `AREA_MISMATCH`，不得核销北区任务。
- **时钟采信**：纸签 `clockTrusted=false`、`arrivalAt=null`；到场先后只比较可信时刻，绝不使用回传/回执到达时刻。工作台「到场先后核对」组件可直接演示旧手机迟到回执（08:31 时刻 / 10:12 回传）与新照片（08:36 / 09:05）的排序差异。
- **材料确认与重开**：撤销后主管可重开凭据（`-R1`，血缘指向原凭据），简报列出哪位有权接着核泵房、哪些材料尚欠确认（门房纸签 PAPER-NO-077、迟到回执）；确认材料后即可在重开凭据下完成泵房核销。
- **离线派站与追溯**：两台手机无法互联时主管仍可按凭据派出下一站；派单保存完整授权链 `原凭据 → 重开件 → 派单`，审计/追溯弹窗可逐环查回原授权与冻结快照。
- **照片共享不扩权**：照片可共享给另一方查看，但签署人仍须在凭据授权归属内，外人或越权签署返回 `UNAUTHORIZED`。
- **双机演练页签**：内置甲（地上旧手机 v2）/乙（地下新手机旧副本 v1）两侧操作，可按任意顺序重演名额竞速并对账裁决。

程序化驱动：浏览器控制台或自动化中可用 `window.__PROXY_PATROL__`，其方法与 `proxyApi` 一致
（`load/reset/registerCredential/reassignHolder/revokeCredential/reopenCredential/dispatchNextStation/addEvidence/confirmMaterial/sharePhoto/recordWitness/submitWriteOff/repeatSignNo/reconcile/buildRuling/reopenBrief/traceDispatch/auditWriteOff/startDrillRace/exportAuditJson`）。
场景不变量自检：`tsc -p /workspace/proxy-check/tsconfig.check.json && node /workspace/proxy-check/scenario-check.cjs`（14 组断言）。

## 约定

- 所有模块共享 `frontend/src/views/WorkbenchView.vue|tsx`，读写统一走
  `frontend/src/api/local-service.ts`。
- 字段、状态、动作与流转目标集中在 `frontend/src/data/modules.ts`；示例数据在
  `frontend/src/data/seed.ts`。
- 状态流转由 `local-service.ts` 统一落盘，模块级字段校验和动作规则在
  `frontend/src/domain/<模块>.ts`，共享页面不写业务判断。
- 想回到初始数据：清掉浏览器里 `patrol-notes:entries` 这一项，或调用 `resetModule(模块)`。

## 工作台使用

移动入口 /desk/index.html。使用 HTTPS 或 localhost 首次在线打开。草稿存于 localStorage，确认的日志存于 IndexedDB。支持定位、离线重开及 JSON 导出，数据按设备及站点保留。
