<template>
  <section class="proxy-page" data-testid="proxy-page" data-module="proxy">
    <header class="page-head">
      <div>
        <h2>代巡凭据 · 离线核销</h2>
        <p class="page-desc">
          主管按「区域 + 班段」登记离线核销权限；持有人到现场后即使见不到另一台手机，也可当场签发最终有效的销项，
          核销结果回写路线待办。原签号重复只抵一站，一个名额/一个站次只核销一人；纸签无可信时钟，回传先后不作到场先后。
        </p>
      </div>
      <div class="page-actions">
        <button class="btn" data-testid="proxy-export" type="button" @click="exportJson">导出审计 JSON</button>
        <button class="btn" data-testid="proxy-reset" type="button" @click="openModal('reset')">恢复场景种子</button>
      </div>
    </header>

    <div v-if="message" class="proxy-banner" :class="message.ok ? 'is-ok' : 'is-err'" data-testid="proxy-message" role="status">
      <span>{{ message.text }}</span>
      <button class="banner-close" type="button" aria-label="关闭提示" @click="message = null">×</button>
    </div>

    <div class="stat-row" data-testid="proxy-stats">
      <article class="stat-card" data-testid="proxy-stat-credential-active">
        <span class="stat-label">有效代巡凭据</span>
        <strong class="stat-value">{{ stats.credentialActive }}</strong>
      </article>
      <article class="stat-card" data-testid="proxy-stat-quota-remaining">
        <span class="stat-label">代巡名额剩余（站）</span>
        <strong class="stat-value">{{ stats.quotaRemaining }}<small>/{{ stats.quotaTotal }}</small></strong>
      </article>
      <article class="stat-card" data-testid="proxy-stat-writeoff">
        <span class="stat-label">已核销销项</span>
        <strong class="stat-value">{{ stats.writeOffCount }}</strong>
      </article>
      <article class="stat-card" data-testid="proxy-stat-pending-todo">
        <span class="stat-label">路线待办待核销</span>
        <strong class="stat-value">{{ stats.occurrencePending }}</strong>
      </article>
      <article class="stat-card" data-testid="proxy-stat-witness">
        <span class="stat-label">现场见证暂收</span>
        <strong class="stat-value">{{ stats.witnessCount }}</strong>
      </article>
      <article class="stat-card" data-testid="proxy-stat-pending-material">
        <span class="stat-label">材料待确认</span>
        <strong class="stat-value">{{ stats.pendingMaterialCount }}</strong>
      </article>
    </div>

    <nav class="proxy-tabs" role="tablist" aria-label="代巡核销功能页签">
      <button
        v-for="t in TABS"
        :key="t.key"
        type="button"
        role="tab"
        :aria-selected="tab === t.key"
        class="proxy-tab"
        :class="{ active: tab === t.key }"
        :data-testid="`proxy-tab-${t.key}`"
        @click="tab = t.key"
      >
        {{ t.label }}
        <span v-if="t.key === 'credentials' && stats.credentialRevoked" class="tab-badge">{{ stats.credentialRevoked }} 撤销</span>
        <span v-if="t.key === 'evidence' && stats.pendingMaterialCount" class="tab-badge">{{ stats.pendingMaterialCount }}</span>
      </button>
    </nav>

    <!-- ═══════════ 页签一：授权凭据（办理入口） ═══════════ -->
    <div v-show="tab === 'credentials'" class="tab-panel" data-testid="proxy-panel-credentials">
      <div class="panel toolbar-panel">
        <button class="btn primary" data-testid="proxy-open-create-credential" type="button" @click="openCreateCredential">
          主管登记代巡凭据（按区域 + 班段授权）
        </button>
        <span class="hint-text">办理入口：登记归属持有人与额度站数；出发前完成授权，现场离线签发同样最终有效。</span>
      </div>

      <div class="rule-strip" data-testid="proxy-rule-strip">
        <span>① 授权维度：区域 × 班段 × 关联路线</span>
        <span>② 名额：一个名额只兑付一个站次</span>
        <span>③ 改派/撤销未送达：旧手机离线副本仍可当场签</span>
        <span>④ 重开凭据沿授权链可追溯原授权</span>
      </div>

      <div class="cred-grid">
        <article
          v-for="c in ledger.credentials"
          :key="c.id"
          class="cred-card"
          :class="{ 'is-revoked': c.status === '已撤销' }"
          :data-testid="`cred-card-${c.id}`"
          :data-status="c.status"
        >
          <header class="cred-head">
            <div>
              <h3>{{ c.title }}</h3>
              <code class="cred-no">{{ c.no }}</code>
            </div>
            <span class="badge" :class="c.status === '有效' ? 'badge-ok' : 'badge-danger'" data-testid="cred-status">
              {{ c.status }} · v{{ c.version }}
            </span>
          </header>

          <dl class="cred-meta">
            <div><dt>授权范围</dt><dd data-testid="cred-scope">{{ areaName(c.areaCode) }} · {{ c.shift }} · {{ c.routeName }}</dd></div>
            <div><dt>当前持有人</dt><dd>{{ c.holder.name }}</dd></div>
            <div><dt>原始归属</dt><dd>{{ c.originalHolder.name }}</dd></div>
            <div><dt>请托班长 / 登记主管</dt><dd>{{ c.requestedBy.name }} / {{ c.registeredBy.name }}</dd></div>
            <div>
              <dt>代巡额度</dt>
              <dd>
                <span class="quota-track">
                  <span class="quota-fill" :style="{ width: `${(consumedSlots(c) / c.quotaTotal) * 100}%` }"></span>
                </span>
                <strong data-testid="cred-quota">已兑付 {{ consumedSlots(c) }} / {{ c.quotaTotal }}（剩余 {{ quotaRemaining(c) }} 站）</strong>
              </dd>
            </div>
            <div v-if="c.purposeStationCode"><dt>重开接续站点</dt><dd class="text-warn">{{ stationName(c.purposeStationCode) }}</dd></div>
            <div v-if="c.note"><dt>备注</dt><dd>{{ c.note }}</dd></div>
          </dl>

          <div class="chain-line" data-testid="cred-chain">
            <span class="chain-label">授权链：</span>
            <template v-for="(id, idx) in chainIds(c.id)" :key="id">
              <span class="chain-node" :class="{ root: idx === 0 }">{{ credNoById(id) }}</span>
              <span v-if="idx < chainIds(c.id).length - 1" class="chain-arrow">→</span>
            </template>
          </div>

          <div v-if="c.reassignment" class="change-box" data-testid="cred-reassignment">
            <strong>地面改派 {{ formatDateTime(c.reassignment.at) }}</strong>
            <p>{{ c.reassignment.fromHolder.name }} → {{ c.reassignment.toHolder.name }}：{{ c.reassignment.reason }}</p>
            <span class="badge" :class="c.reassignment.delivery === 'delivered' ? 'badge-ok' : 'badge-warn'">
              变更送达原持有人设备：{{ c.reassignment.delivery === 'delivered' ? `已送达 ${formatDateTime(c.reassignment.deliveredAt)}` : '未送达（离线窗口）' }}
            </span>
          </div>

          <div v-if="c.revocation" class="change-box change-revoke" data-testid="cred-revocation">
            <strong>临时撤销 {{ formatDateTime(c.revocation.at) }}</strong>
            <p>{{ c.revocation.reason }}</p>
            <span class="badge" :class="c.revocation.delivery === 'delivered' ? 'badge-ok' : 'badge-warn'">
              撤销送达持有人设备：{{ c.revocation.delivery === 'delivered' ? `已送达 ${formatDateTime(c.revocation.deliveredAt)}` : '未送达' }}
            </span>
          </div>

          <footer class="cred-actions">
            <button v-if="c.status === '有效'" class="link" type="button" :data-testid="`cred-reassign-${c.id}`" @click="openReassign(c)">地面改派</button>
            <button v-if="c.status === '有效'" class="link link-danger" type="button" :data-testid="`cred-revoke-${c.id}`" @click="openRevoke(c)">临时撤销</button>
            <button v-if="c.status === '已撤销'" class="link" type="button" :data-testid="`cred-reopen-${c.id}`" @click="openReopen(c)">重开凭据</button>
            <button class="link" type="button" :data-testid="`cred-dispatch-${c.id}`" @click="openDispatch(c)">派下一站</button>
            <button class="link" type="button" :data-testid="`cred-ruling-${c.id}`" @click="makeRuling(c)">领班裁决</button>
            <button class="link" type="button" :data-testid="`cred-brief-${c.id}`" @click="openBrief(c)">重开/授权简报</button>
            <button
              v-if="hasPendingChange(c)"
              class="link"
              type="button"
              :data-testid="`cred-deliver-${c.id}`"
              @click="deliverChange(c)"
            >
              联网送达变更
            </button>
          </footer>
        </article>
      </div>
    </div>

    <!-- ═══════════ 页签二：路线待办与核销 ═══════════ -->
    <div v-show="tab === 'todos'" class="tab-panel" data-testid="proxy-panel-todos">
      <div class="panel">
        <div class="panel-head">
          <h3>路线待办站次</h3>
          <span class="hint-text">核销成功即把对应站次回写为「已核销」；同一站次只核销一人。</span>
        </div>
        <div class="table-scroll">
          <table class="data-table" data-testid="todo-table">
            <thead>
              <tr>
                <th>站次号</th><th>路线 / 站点</th><th>区域·班段</th><th>状态</th><th>授权凭据</th><th>负责人</th><th>核销单</th><th>办理</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="o in sortedOccurrences" :key="o.id" :data-testid="`occ-row-${o.id}`" :data-status="o.status">
                <td><code>{{ o.code }}</code></td>
                <td>{{ o.routeName }}<br /><strong>{{ o.stationName }}</strong></td>
                <td>{{ areaName(o.areaCode) }} · {{ o.shift }}</td>
                <td><span class="badge" :class="occStatusClass(o.status)">{{ o.status }}</span></td>
                <td>{{ credNoById(o.credentialId ?? '') || '—' }}</td>
                <td>{{ o.assignee?.name ?? '—' }}</td>
                <td>
                  <button v-if="o.writeOffId" class="link" type="button" :data-testid="`occ-view-wo-${o.id}`" @click="o.writeOffId && openAudit(o.writeOffId)">
                    {{ woById(o.writeOffId)?.no ?? o.writeOffId }}
                  </button>
                  <span v-else>—</span>
                </td>
                <td class="row-actions">
                  <button class="link" type="button" :data-testid="`occ-evidence-${o.id}`" @click="openEvidence(o)">登记现场记录</button>
                  <button
                    v-if="o.status !== '已核销'"
                    class="link link-primary"
                    type="button"
                    :data-testid="`occ-writeoff-${o.id}`"
                    @click="openWriteOff(o)"
                  >当场核销</button>
                  <button class="link" type="button" :data-testid="`occ-witness-${o.id}`" @click="openWitness(o)">暂收见证</button>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>
    </div>

    <!-- ═══════════ 页签三：现场记录与材料 ═══════════ -->
    <div v-show="tab === 'evidence'" class="tab-panel" data-testid="proxy-panel-evidence">
      <div class="panel clock-panel" data-testid="clock-order-widget">
        <div class="panel-head">
          <h3>到场先后核对（纸签无时钟，回传先后不作数）</h3>
          <button class="btn small" data-testid="proxy-open-evidence-global" type="button" @click="openEvidence(undefined)">补登现场记录</button>
        </div>
        <div class="clock-picker">
          <label>
            <span>材料 A</span>
            <select v-model="clockA" data-testid="clock-select-a">
              <option v-for="e in ledger.evidence" :key="e.id" :value="e.id">{{ e.code }} {{ KIND_LABEL[e.kind] }}·{{ e.stationName }}·{{ e.person.name }}</option>
            </select>
          </label>
          <span class="clock-vs">VS</span>
          <label>
            <span>材料 B</span>
            <select v-model="clockB" data-testid="clock-select-b">
              <option v-for="e in ledger.evidence" :key="e.id" :value="e.id">{{ e.code }} {{ KIND_LABEL[e.kind] }}·{{ e.stationName }}·{{ e.person.name }}</option>
            </select>
          </label>
          <div class="clock-result" data-testid="clock-order-result">
            <p>
              可信到场：A {{ formatDateTime(clockOrder.aTime) }}（{{ clockAEv?.clockTrusted ? '有时钟' : '无可信时钟' }}）
              ／ B {{ formatDateTime(clockOrder.bTime) }}（{{ clockBEv?.clockTrusted ? '有时钟' : '无可信时钟' }}）
            </p>
            <p>回传时刻：A {{ formatDateTime(clockAEv?.transmittedAt) }} ／ B {{ formatDateTime(clockBEv?.transmittedAt) }}（不参与排序）</p>
            <strong :class="clockOrder.result === 'unknown' ? 'text-warn' : 'text-ok'">
              裁决：{{ clockOrder.result === 'unknown' ? '无法判定到场先后' : clockOrder.result === 'a-first' ? 'A 到场更早' : 'B 到场更早' }}
              —— {{ clockOrder.reason }}
            </strong>
          </div>
        </div>
      </div>

      <div class="panel">
        <div class="filter-bar inline-filter">
          <label class="filter-item">
            <span>材料类型</span>
            <select v-model="evKindFilter" data-testid="ev-filter-kind">
              <option value="all">全部类型</option>
              <option v-for="(label, key) in KIND_LABEL" :key="key" :value="key">{{ label }}</option>
            </select>
          </label>
          <label class="filter-item">
            <span>所属区域</span>
            <select v-model="evAreaFilter" data-testid="ev-filter-area">
              <option value="all">全部区域</option>
              <option v-for="a in AREAS" :key="a.code" :value="a.code">{{ a.name }}</option>
            </select>
          </label>
          <span class="hint-text">真实现场记录一律保留；跨区同名门岗记录带警示，但不能核销授权区域任务。</span>
        </div>
        <div class="table-scroll">
          <table class="data-table" data-testid="evidence-table">
            <thead>
              <tr>
                <th>记录号</th><th>类型</th><th>人员/设备</th><th>站点</th><th>区域</th><th>可信到场时刻</th><th>回传时刻</th><th>签号/纸号</th><th>材料状态</th><th>操作</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="e in filteredEvidence" :key="e.id" :data-testid="`ev-row-${e.id}`" :data-area="e.areaCode">
                <td><code>{{ e.code }}</code></td>
                <td>{{ KIND_LABEL[e.kind] }}<span v-if="e.photoRef" class="photo-ref">📷 照片</span></td>
                <td>{{ e.person.name }}<br /><small>{{ e.deviceName ?? e.deviceId ?? '—' }}</small></td>
                <td>{{ e.stationName }}<span v-if="STATION_MAP.get(e.stationCode)?.aliasOf" class="cross-flag">同名跨区</span></td>
                <td :class="isOutOfScopeEvidence(e) ? 'text-warn' : ''">{{ areaName(e.areaCode) }}</td>
                <td>
                  <span :class="e.clockTrusted ? 'text-ok' : 'text-warn'">
                    {{ e.clockTrusted ? formatDateTime(e.arrivalAt) : '无可信时钟' }}
                  </span>
                  <br /><small v-if="e.arrivalTimeText">{{ e.arrivalTimeText }}</small>
                </td>
                <td>{{ formatDateTime(e.transmittedAt) }}</td>
                <td><code>{{ evidenceIdentifier(e) }}</code></td>
                <td>
                  <span class="badge" :class="e.confirmation.status === 'confirmed' ? 'badge-ok' : e.confirmation.status === 'rejected' ? 'badge-danger' : 'badge-warn'">
                    {{ e.confirmation.status === 'confirmed' ? '已确认' : e.confirmation.status === 'rejected' ? '已驳回' : '待确认' }}
                  </span>
                  <span v-if="e.sharedWith.length" class="shared-flag">已共享给 {{ e.sharedWith.map((p) => p.name).join('、') }}</span>
                </td>
                <td class="row-actions">
                  <button class="link" type="button" :data-testid="`ev-confirm-${e.id}`" @click="openMaterial(e)">确认材料</button>
                  <button v-if="e.kind === 'photo'" class="link" type="button" :data-testid="`ev-share-${e.id}`" @click="openShare(e)">共享照片</button>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>
    </div>

    <!-- ═══════════ 页签四：核销台账与追溯 ═══════════ -->
    <div v-show="tab === 'audit'" class="tab-panel" data-testid="proxy-panel-audit">
      <div class="panel">
        <div class="panel-head">
          <h3>已销项目台账（不可变）</h3>
          <span class="hint-text">班长可从已销项目查回当时授权范围与现场作业时间；重复提交原签号只抵一站。</span>
        </div>
        <div class="table-scroll">
          <table class="data-table" data-testid="writeoff-table">
            <thead>
              <tr><th>核销单号</th><th>原签号</th><th>站点</th><th>区域·班段</th><th>签发人</th><th>现场作业时间</th><th>名额</th><th>同步</th><th>操作</th></tr>
            </thead>
            <tbody>
              <tr v-for="w in sortedWriteOffs" :key="w.id" :data-testid="`wo-row-${w.id}`">
                <td><code>{{ w.no }}</code></td>
                <td><code>{{ w.signNo }}</code></td>
                <td>{{ w.stationName }}</td>
                <td>{{ w.areaName }} · {{ w.shift }}</td>
                <td>{{ w.writer.name }}</td>
                <td>{{ w.siteOperationTimeText }}<br /><small>{{ w.operationTimeBasis }}</small></td>
                <td><code>{{ w.quotaSlotNo }}</code></td>
                <td><span class="badge" :class="w.syncState === 'reconciled' ? 'badge-ok' : 'badge-warn'">{{ w.syncState === 'reconciled' ? '已对账' : '本机最终' }}</span></td>
                <td class="row-actions">
                  <button class="link" type="button" :data-testid="`wo-audit-${w.id}`" @click="openAudit(w.id)">查回授权范围</button>
                  <button class="link" type="button" :data-testid="`wo-repeat-${w.id}`" @click="repeatSignNo(w.id)">重复提交原签号</button>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>

      <div class="audit-grid">
        <div class="panel">
          <h3>现场见证查回</h3>
          <div v-for="w in ledger.witnesses" :key="w.id" class="witness-card" :data-testid="`wit-card-${w.id}`">
            <div class="witness-head"><code>{{ w.code }}</code><span class="badge badge-warn">{{ w.status }}</span></div>
            <p><strong>{{ w.person.name }}</strong> 在「{{ w.stationName }}」的实际到场（{{ formatTime(w.createdAt) }} 入账）</p>
            <p class="muted">{{ w.reason }}</p>
            <p class="muted">材料：{{ w.evidenceIds.map((id) => evCode(id)).join('、') || '—' }}</p>
          </div>
          <p v-if="!ledger.witnesses.length" class="empty-state">暂无见证记录</p>
        </div>

        <div class="panel">
          <h3>领班裁决</h3>
          <div v-for="r in ledger.rulings" :key="r.id" class="ruling-card" :data-testid="`rul-card-${r.id}`">
            <div class="witness-head"><code>依据 {{ r.credentialNo }}</code><span class="badge badge-ok">{{ r.foreman.name }} 裁决</span></div>
            <p class="ruling-conclusion">{{ r.conclusion }}</p>
            <ul class="decision-list">
              <li v-for="d in r.decisions" :key="d.occurrenceId">
                <strong>{{ d.stationName }} · {{ d.signer.name }}</strong>
                <span class="badge" :class="d.decision === '暂收现场见证' ? 'badge-warn' : 'badge-ok'">{{ d.decision }}</span>
                <span class="muted">{{ d.reason }}</span>
              </li>
            </ul>
          </div>
          <p v-if="!ledger.rulings.length" class="empty-state">暂无裁决，可在凭据卡片上发起「领班裁决」</p>
        </div>
      </div>

      <div class="panel">
        <h3>主管派出的下一站 · 授权链追溯</h3>
        <div v-for="d in ledger.dispatches" :key="d.id" class="dispatch-row" :data-testid="`disp-row-${d.id}`">
          <div>
            <code>{{ d.code }}</code>
            按凭据 <strong>{{ credNoById(d.credentialId) }}</strong> 派出「{{ d.stationName }}」给 {{ d.assignee?.name ?? '—' }}
            <span class="muted">（{{ formatDateTime(d.at) }} · {{ d.note }}）</span>
          </div>
          <button class="link" type="button" :data-testid="`disp-trace-${d.id}`" @click="openTrace(d.id)">追溯到原授权</button>
        </div>
        <p v-if="!ledger.dispatches.length" class="empty-state">暂无派站记录</p>
      </div>
    </div>

    <!-- ═══════════ 页签五：双机离线演练 ═══════════ -->
    <div v-show="tab === 'drill'" class="tab-panel" data-testid="proxy-panel-drill">
      <div class="panel toolbar-panel">
        <button class="btn primary" data-testid="drill-new-case" type="button" @click="drillNewCase">开演新的「一站名额之争」</button>
        <label class="drill-cred-pick">
          <span>演练凭据</span>
          <select v-model="drillCredId" data-testid="drill-cred-select">
            <option v-for="c in ledger.credentials" :key="c.id" :value="c.id">{{ c.no }}｜{{ c.title }}｜{{ c.status }}</option>
          </select>
        </label>
        <button class="btn" data-testid="drill-reconcile" type="button" @click="drillReconcile">两台手机联网对账 / 领班裁决</button>
      </div>

      <div class="phone-grid">
        <article class="phone-card phone-ground" data-testid="drill-phone-jia">
          <header>
            <h3>地上手机 · 甲（原班员）</h3>
            <p>DEV-OLD-01 ｜ 已收到主管 07:55 地面改派（凭据 v{{ drillCred?.version ?? '—' }}，持有人 {{ drillCred?.holder.name ?? '—' }}）</p>
          </header>
          <div class="phone-actions">
            <button class="btn" data-testid="drill-jia-arrive-pump" type="button" @click="drillArrive('jia')">甲记录到达泵房（带时刻）</button>
            <button class="btn primary" data-testid="drill-jia-sign-pump" type="button" @click="drillSign('jia')">甲当场签发泵房销项</button>
          </div>
          <p class="phone-hint">甲在地面，改派已送达；签发即最终有效，占用唯一名额。</p>
        </article>

        <article class="phone-card phone-under" data-testid="drill-phone-yi">
          <header>
            <h3>地下手机 · 乙（新代巡人）</h3>
            <p>DEV-NEW-02 ｜ 地下无互联，仍持改派前旧副本 v{{ Math.max(1, (drillCred?.version ?? 1) - 1) }}（未收到撤销/改派）</p>
          </header>
          <div class="phone-actions">
            <button class="btn" data-testid="drill-yi-arrive-valve" type="button" @click="drillArrive('yi')">乙记录到达阀室（带时刻）</button>
            <button class="btn primary" data-testid="drill-yi-sign-valve" type="button" @click="drillSign('yi')">乙凭旧凭据当场签发阀室销项</button>
          </div>
          <p class="phone-hint">乙见不到另一台手机也有权当场签；但名额只有一个，对账后先兑付者锁定，另一方转见证。可按任意顺序点击，验证规则与点击顺序无关。</p>
        </article>
      </div>

      <div v-if="drillRuling" class="panel ruling-card" data-testid="drill-ruling">
        <h3>对账裁决（{{ drillRuling.credentialNo }}）</h3>
        <p class="ruling-conclusion">{{ drillRuling.conclusion }}</p>
        <ul class="decision-list">
          <li v-for="d in drillRuling.decisions" :key="d.occurrenceId">
            <strong>{{ d.stationName }} · {{ d.signer.name }}</strong>
            <span class="badge" :class="d.decision === '暂收现场见证' ? 'badge-warn' : 'badge-ok'">{{ d.decision }}</span>
            <span class="muted">{{ d.reason }}</span>
          </li>
        </ul>
      </div>
    </div>

    <!-- ═══════════ 通用弹窗 ═══════════ -->
    <div v-if="modal" class="modal-backdrop" data-testid="proxy-modal-backdrop" @click.self="closeModal">
      <div class="modal proxy-modal" :class="{ 'modal-wide': wideModal }" data-testid="proxy-modal">
        <h3>{{ modalTitle }}</h3>
        <p v-if="modalError" class="error-text modal-error" data-testid="proxy-modal-error">{{ modalError }}</p>

        <!-- 登记凭据 -->
        <form v-if="modal === 'create-credential'" @submit.prevent="submitModal" data-testid="form-create-credential">
          <label class="create-field"><span>凭据标题</span><input v-model="form.title" data-testid="form-cred-title" placeholder="例如：东门一站名额之争" /></label>
          <div class="form-grid">
            <label class="create-field"><span>请托班长</span>
              <select v-model="form.requestedByPersonId" data-testid="form-cred-requested">
                <option v-for="p in peopleByRole('班长')" :key="p.id" :value="p.id">{{ p.name }}</option>
              </select>
            </label>
            <label class="create-field"><span>登记主管</span>
              <select v-model="form.registeredByPersonId" data-testid="form-cred-registered">
                <option v-for="p in peopleByRole('主管')" :key="p.id" :value="p.id">{{ p.name }}</option>
              </select>
            </label>
            <label class="create-field"><span>授权区域</span>
              <select v-model="form.areaCode" data-testid="form-cred-area">
                <option v-for="a in AREAS" :key="a.code" :value="a.code">{{ a.name }}</option>
              </select>
            </label>
            <label class="create-field"><span>授权班段</span>
              <select v-model="form.shift" data-testid="form-cred-shift">
                <option v-for="s in SHIFTS" :key="s" :value="s">{{ s }}</option>
              </select>
            </label>
            <label class="create-field"><span>关联路线</span>
              <select v-model="form.routeId" data-testid="form-cred-route">
                <option v-for="r in routeOptions" :key="r.id" :value="r.id">{{ r.name }}（{{ areaName(r.areaCode) }}）</option>
              </select>
            </label>
            <label class="create-field"><span>归属持有人</span>
              <select v-model="form.holderPersonId" data-testid="form-cred-holder">
                <option v-for="p in PEOPLE" :key="p.id" :value="p.id">{{ p.name }}（{{ p.role }}）</option>
              </select>
            </label>
            <label class="create-field"><span>代巡额度（站）</span><input v-model="form.quotaTotal" type="number" min="1" max="99" data-testid="form-cred-quota" /></label>
          </div>
          <label class="create-field"><span>备注</span><input v-model="form.note" data-testid="form-cred-note" /></label>
          <div class="page-actions">
            <button class="btn" type="button" @click="closeModal">取消</button>
            <button class="btn primary" type="submit" data-testid="modal-submit">登记凭据</button>
          </div>
        </form>

        <!-- 改派 -->
        <form v-else-if="modal === 'reassign' && targetCred" @submit.prevent="submitModal" data-testid="form-reassign">
          <p class="muted">凭据 {{ targetCred.no }}：当前持有人 {{ targetCred.holder.name }}（v{{ targetCred.version }}）。</p>
          <div class="form-grid">
            <label class="create-field"><span>操作主管</span>
              <select v-model="form.byPersonId" data-testid="form-reassign-by"><option v-for="p in peopleByRole('主管')" :key="p.id" :value="p.id">{{ p.name }}</option></select>
            </label>
            <label class="create-field"><span>改派给</span>
              <select v-model="form.newHolderPersonId" data-testid="form-reassign-holder"><option v-for="p in PEOPLE" :key="p.id" :value="p.id">{{ p.name }}（{{ p.role }}）</option></select>
            </label>
            <label class="create-field"><span>变更是否送达原持有人手机</span>
              <select v-model="form.deliveredToOldHolder" data-testid="form-reassign-delivered">
                <option value="false">未送达（乙在地下离线窗口）</option>
                <option value="true">已送达（联网）</option>
              </select>
            </label>
          </div>
          <label class="create-field"><span>改派原因</span><input v-model="form.reason" data-testid="form-reassign-reason" placeholder="例如：唯一随军名额改由原班员兑付泵房" /></label>
          <div class="page-actions">
            <button class="btn" type="button" @click="closeModal">取消</button>
            <button class="btn primary" type="submit" data-testid="modal-submit">确认地面改派</button>
          </div>
        </form>

        <!-- 撤销 -->
        <form v-else-if="modal === 'revoke' && targetCred" @submit.prevent="submitModal" data-testid="form-revoke">
          <p class="muted">撤销 {{ targetCred.no }} 不会删除现场记录，也不会倒改已核销销项。</p>
          <div class="form-grid">
            <label class="create-field"><span>操作主管</span>
              <select v-model="form.byPersonId" data-testid="form-revoke-by"><option v-for="p in peopleByRole('主管')" :key="p.id" :value="p.id">{{ p.name }}</option></select>
            </label>
            <label class="create-field"><span>撤销是否送达持有人设备</span>
              <select v-model="form.deliveredToHolder" data-testid="form-revoke-delivered">
                <option value="false">未送达（持有人离线）</option>
                <option value="true">已送达</option>
              </select>
            </label>
          </div>
          <label class="create-field"><span>撤销原因</span><input v-model="form.reason" data-testid="form-revoke-reason" /></label>
          <div class="page-actions">
            <button class="btn" type="button" @click="closeModal">取消</button>
            <button class="btn primary" type="submit" data-testid="modal-submit">确认临时撤销</button>
          </div>
        </form>

        <!-- 重开 -->
        <form v-else-if="modal === 'reopen' && targetCred" @submit.prevent="submitModal" data-testid="form-reopen">
          <p class="muted">原凭据 {{ targetCred.no }}（{{ areaName(targetCred.areaCode) }}·{{ targetCred.shift }}）将生成带 R 编号的新凭据，授权链保留到原凭据。</p>
          <div class="form-grid">
            <label class="create-field"><span>操作主管</span>
              <select v-model="form.byPersonId" data-testid="form-reopen-by"><option v-for="p in peopleByRole('主管')" :key="p.id" :value="p.id">{{ p.name }}</option></select>
            </label>
            <label class="create-field"><span>接续持有人</span>
              <select v-model="form.holderPersonId" data-testid="form-reopen-holder"><option v-for="p in PEOPLE" :key="p.id" :value="p.id">{{ p.name }}（{{ p.role }}）</option></select>
            </label>
            <label class="create-field"><span>新额度（站）</span><input v-model="form.quotaTotal" type="number" min="1" max="99" data-testid="form-reopen-quota" /></label>
            <label class="create-field"><span>接着核验的站点</span>
              <select v-model="form.purposeStationCode" data-testid="form-reopen-station">
                <option value="">不指定</option>
                <option v-for="code in routeStationCodes(targetCred.routeId)" :key="code" :value="code">{{ stationName(code) }}</option>
              </select>
            </label>
          </div>
          <label class="create-field"><span>重开说明</span><input v-model="form.title" data-testid="form-reopen-title" placeholder="例如：重开·接着核泵房" /></label>
          <label class="create-field"><span>备注</span><input v-model="form.note" data-testid="form-reopen-note" /></label>
          <div class="page-actions">
            <button class="btn" type="button" @click="closeModal">取消</button>
            <button class="btn primary" type="submit" data-testid="modal-submit">重开凭据</button>
          </div>
        </form>

        <!-- 派下一站 -->
        <form v-else-if="modal === 'dispatch' && targetCred" @submit.prevent="submitModal" data-testid="form-dispatch">
          <p class="muted">依据 {{ targetCred.no }}（{{ targetCred.status }}）派站；两台手机无法互联时主管仍可直接派出，派单带授权链。</p>
          <div class="form-grid">
            <label class="create-field"><span>操作主管</span>
              <select v-model="form.byPersonId" data-testid="form-dispatch-by"><option v-for="p in peopleByRole('主管')" :key="p.id" :value="p.id">{{ p.name }}</option></select>
            </label>
            <label class="create-field"><span>下一站</span>
              <select v-model="form.stationCode" data-testid="form-dispatch-station">
                <option v-for="code in routeStationCodes(targetCred.routeId)" :key="code" :value="code">{{ stationName(code) }}（{{ areaName(stationOf(code)?.areaCode ?? 'NORTH') }}）</option>
              </select>
            </label>
            <label class="create-field"><span>接收人</span>
              <select v-model="form.assigneePersonId" data-testid="form-dispatch-assignee"><option v-for="p in PEOPLE" :key="p.id" :value="p.id">{{ p.name }}（{{ p.role }}）</option></select>
            </label>
          </div>
          <label class="create-field"><span>派站说明</span><input v-model="form.note" data-testid="form-dispatch-note" /></label>
          <div class="page-actions">
            <button class="btn" type="button" @click="closeModal">取消</button>
            <button class="btn primary" type="submit" data-testid="modal-submit">派出下一站</button>
          </div>
        </form>

        <!-- 登记现场记录 -->
        <form v-else-if="modal === 'evidence'" @submit.prevent="submitModal" data-testid="form-evidence">
          <div class="form-grid">
            <label class="create-field"><span>材料类型</span>
              <select v-model="form.kind" data-testid="form-ev-kind">
                <option v-for="(label, key) in KIND_LABEL" :key="key" :value="key">{{ label }}</option>
              </select>
            </label>
            <label class="create-field"><span>现场人员</span>
              <select v-model="form.personId" data-testid="form-ev-person"><option v-for="p in PEOPLE" :key="p.id" :value="p.id">{{ p.name }}（{{ p.role }}）</option></select>
            </label>
            <label class="create-field"><span>站点</span>
              <select v-model="form.stationCode" data-testid="form-ev-station">
                <option v-for="s in STATIONS" :key="s.code" :value="s.code">{{ s.name }}（{{ areaName(s.areaCode) }}）</option>
              </select>
            </label>
            <label class="create-field"><span>班段</span>
              <select v-model="form.shift" data-testid="form-ev-shift"><option v-for="s in SHIFTS" :key="s" :value="s">{{ s }}</option></select>
            </label>
            <label class="create-field"><span>可信到场时刻（纸签留空）</span>
              <input v-model="form.arrivalAt" type="datetime-local" step="1" data-testid="form-ev-arrival" />
            </label>
            <label class="create-field"><span>回传时刻（仅记录，不参与到场排序）</span>
              <input v-model="form.transmittedAt" type="datetime-local" step="1" data-testid="form-ev-transmitted" />
            </label>
            <label class="create-field"><span>原签号</span><input v-model="form.signNo" data-testid="form-ev-signno" placeholder="手机重复提交的幂等键" /></label>
            <label class="create-field"><span>纸签编号</span><input v-model="form.paperNo" data-testid="form-ev-paperno" placeholder="如 PAPER-NO-077" /></label>
            <label class="create-field"><span>照片索引</span><input v-model="form.photoRef" data-testid="form-ev-photo" placeholder="photo://..." /></label>
            <label class="create-field"><span>设备 / 备注</span><input v-model="form.deviceName" data-testid="form-ev-device" /></label>
          </div>
          <label class="create-field"><span>情况说明</span><input v-model="form.note" data-testid="form-ev-note" /></label>
          <p class="hint-text" v-if="form.kind === 'paper_slip'">门房纸签没有可信时钟：系统不会采信手写时间戳，到场先后须由带时刻签到/照片佐证。</p>
          <div class="page-actions">
            <button class="btn" type="button" @click="closeModal">取消</button>
            <button class="btn primary" type="submit" data-testid="modal-submit">留存现场记录</button>
          </div>
        </form>

        <!-- 当场核销 -->
        <form v-else-if="modal === 'writeoff' && targetOcc" @submit.prevent="submitModal" data-testid="form-writeoff">
          <p class="muted">站次 {{ targetOcc.code }} · {{ targetOcc.stationName }}（{{ areaName(targetOcc.areaCode) }}·{{ targetOcc.shift }}）。签发后销项最终有效、不可倒改。</p>
          <div class="form-grid">
            <label class="create-field"><span>原签号（幂等键）</span><input v-model="form.signNo" data-testid="form-wo-signno" /></label>
            <label class="create-field"><span>使用凭据（须与区域班段匹配）</span>
              <select v-model="form.credentialId" data-testid="form-wo-credential">
                <option v-for="c in writeoffCredOptions" :key="c.id" :value="c.id">{{ c.no }}｜{{ c.status }}｜{{ areaName(c.areaCode) }}·{{ c.shift }}｜持有人 {{ c.holder.name }}</option>
              </select>
            </label>
            <label class="create-field"><span>签发人</span>
              <select v-model="form.writerPersonId" data-testid="form-wo-writer"><option v-for="p in PEOPLE" :key="p.id" :value="p.id">{{ p.name }}（{{ p.role }}）</option></select>
            </label>
            <label class="create-field"><span>签发设备</span><input v-model="form.deviceId" data-testid="form-wo-device" placeholder="DEV-..." /></label>
            <label class="create-field"><span>签发时刻（留空=现在）</span><input v-model="form.at" type="datetime-local" step="1" data-testid="form-wo-at" /></label>
            <label class="create-field"><span>设备知晓凭据版本（旧副本填旧版本）</span><input v-model="form.knownCredentialVersion" type="number" min="1" data-testid="form-wo-version" placeholder="如 1" /></label>
          </div>
          <div class="material-check">
            <span class="check-title">勾选核销材料（至少一条；共享照片可引用，但不扩展签署权）</span>
            <label v-for="ev in writeoffEvidenceOptions" :key="ev.id" class="check-row">
              <input type="checkbox" :checked="checks.includes(ev.id)" :data-testid="`wo-ev-check-${ev.id}`" @change="toggleCheck(ev.id)" />
              <span>{{ ev.code }} · {{ KIND_LABEL[ev.kind] }} · {{ ev.person.name }} · {{ formatTime(ev.arrivalAt) }}{{ ev.clockTrusted ? '' : '（无可信时钟）' }} · 材料{{ ev.confirmation.status === 'confirmed' ? '已确认' : '待确认' }}</span>
            </label>
            <p v-if="!writeoffEvidenceOptions.length" class="hint-text">该站次暂无现场记录，请先「登记现场记录」。</p>
          </div>
          <div class="page-actions">
            <button class="btn" type="button" @click="closeModal">取消</button>
            <button class="btn primary" type="submit" data-testid="modal-submit">当场签发核销</button>
          </div>
        </form>

        <!-- 暂收见证 -->
        <form v-else-if="modal === 'witness' && targetOcc" @submit.prevent="submitModal" data-testid="form-witness">
          <p class="muted">为「{{ targetOcc.stationName }}」暂收另一方的真实到场；不占用名额、不核销站次，可随时查回。</p>
          <div class="form-grid">
            <label class="create-field"><span>到场人员</span>
              <select v-model="form.personId" data-testid="form-wit-person"><option v-for="p in PEOPLE" :key="p.id" :value="p.id">{{ p.name }}（{{ p.role }}）</option></select>
            </label>
            <label class="create-field"><span>设备</span><input v-model="form.deviceId" data-testid="form-wit-device" /></label>
          </div>
          <div class="material-check">
            <span class="check-title">见证材料</span>
            <label v-for="ev in writeoffEvidenceOptions" :key="ev.id" class="check-row">
              <input type="checkbox" :checked="checks.includes(ev.id)" :data-testid="`wit-ev-check-${ev.id}`" @change="toggleCheck(ev.id)" />
              <span>{{ ev.code }} · {{ KIND_LABEL[ev.kind] }} · {{ ev.person.name }} · {{ formatTime(ev.arrivalAt) }}</span>
            </label>
          </div>
          <label class="create-field"><span>见证说明</span><input v-model="form.reason" data-testid="form-wit-reason" /></label>
          <div class="page-actions">
            <button class="btn" type="button" @click="closeModal">取消</button>
            <button class="btn primary" type="submit" data-testid="modal-submit">暂收现场见证</button>
          </div>
        </form>

        <!-- 材料确认 -->
        <form v-else-if="modal === 'material' && targetEv" @submit.prevent="submitModal" data-testid="form-material">
          <p class="muted">{{ targetEv.code }}（{{ KIND_LABEL[targetEv.kind] }}·{{ targetEv.stationName }}）：{{ targetEv.note ?? targetEv.clockNote ?? '无补充说明' }}</p>
          <div class="form-grid">
            <label class="create-field"><span>确认人</span>
              <select v-model="form.byPersonId" data-testid="form-mat-by"><option v-for="p in PEOPLE" :key="p.id" :value="p.id">{{ p.name }}（{{ p.role }}）</option></select>
            </label>
            <label class="create-field"><span>核对结果</span>
              <select v-model="form.status" data-testid="form-mat-status">
                <option value="confirmed">确认（可佐证到场）</option>
                <option value="rejected">驳回（材料不实）</option>
              </select>
            </label>
          </div>
          <label class="create-field"><span>核对意见</span><input v-model="form.note" data-testid="form-mat-note" /></label>
          <div class="page-actions">
            <button class="btn" type="button" @click="closeModal">取消</button>
            <button class="btn primary" type="submit" data-testid="modal-submit">提交材料确认</button>
          </div>
        </form>

        <!-- 共享照片 -->
        <form v-else-if="modal === 'share' && targetEv" @submit.prevent="submitModal" data-testid="form-share">
          <p class="muted">共享 {{ targetEv.code }} 照片给另一方查看；共享不转移凭据归属，对方不能越权再签一个站。</p>
          <label class="create-field"><span>共享给</span>
            <select v-model="form.withPersonId" data-testid="form-share-to">
              <option v-for="p in PEOPLE" :key="p.id" :value="p.id">{{ p.name }}（{{ p.role }}）</option>
            </select>
          </label>
          <div class="page-actions">
            <button class="btn" type="button" @click="closeModal">取消</button>
            <button class="btn primary" type="submit" data-testid="modal-submit">共享照片</button>
          </div>
        </form>

        <!-- 重置确认 -->
        <div v-else-if="modal === 'reset'" data-testid="form-reset">
          <p>将清空本机代巡台账的全部操作，恢复为题目场景种子（东门名额之争 + 北区上午撤销/重开）。确定继续？</p>
          <div class="page-actions">
            <button class="btn" type="button" @click="closeModal">取消</button>
            <button class="btn primary" data-testid="proxy-reset-confirm" type="button" @click="confirmReset">恢复种子数据</button>
          </div>
        </div>

        <!-- 审计视图 -->
        <div v-else-if="modal === 'audit' && auditView" class="audit-detail" data-testid="audit-detail">
          <h4>{{ auditView.writeOff.no }} ｜ {{ auditView.writeOff.stationName }}</h4>
          <dl class="snapshot-grid">
            <div><dt>原签号</dt><dd><code>{{ auditView.writeOff.signNo }}</code></dd></div>
            <div><dt>核销时间</dt><dd>{{ formatDateTime(auditView.writeOff.signedAt) }}</dd></div>
            <div><dt>现场作业时间</dt><dd data-testid="audit-operation-time">{{ auditView.writeOff.siteOperationTimeText }}<br /><small>{{ auditView.writeOff.operationTimeBasis }}</small></dd></div>
            <div><dt>签发人 / 设备</dt><dd>{{ auditView.writeOff.writer.name }} / {{ auditView.writeOff.deviceId ?? '—' }}</dd></div>
            <div><dt>授权区域·班段</dt><dd>{{ auditView.writeOff.authSnapshot.areaName }} · {{ auditView.writeOff.authSnapshot.shift }}</dd></div>
            <div><dt>授权路线</dt><dd>{{ auditView.writeOff.authSnapshot.routeName }}</dd></div>
            <div><dt>当时持有人</dt><dd>{{ auditView.writeOff.authSnapshot.holderName }}（凭据 {{ auditView.writeOff.authSnapshot.credentialNo }} v{{ auditView.writeOff.authSnapshot.version }}）</dd></div>
            <div><dt>登记主管 / 请托班长</dt><dd>{{ auditView.writeOff.authSnapshot.registeredBy.name }} / {{ auditView.writeOff.authSnapshot.requestedBy.name }}</dd></div>
            <div><dt>名额槽位</dt><dd><code>{{ auditView.writeOff.quotaSlotNo }}</code></dd></div>
            <div><dt>回写路线待办</dt><dd>{{ auditView.writeOff.occurrenceCode }} → 已核销（{{ formatDateTime(auditView.writeOff.writeBack.at) }}）</dd></div>
            <div v-if="auditView.writeOff.authSnapshot.staleOfflineCopy"><dt>离线副本</dt><dd class="text-warn">签发设备停留在改派/撤销送达前版本</dd></div>
          </dl>
          <h5>核销材料（{{ auditView.evidence.length }}）</h5>
          <ul class="audit-ev-list">
            <li v-for="ev in auditView.evidence" :key="ev.id">{{ ev.code }} {{ KIND_LABEL[ev.kind] }}｜{{ ev.person.name }}｜到场 {{ formatDateTime(ev.arrivalAt) }}{{ ev.clockTrusted ? '' : '（无可信时钟）' }}｜材料{{ ev.confirmation.status }}</li>
          </ul>
          <h5>同一原签号的提交记录（{{ auditView.duplicateAttempts.length }}）</h5>
          <ul class="audit-ev-list">
            <li v-for="s in auditView.duplicateAttempts" :key="s.id">
              {{ formatDateTime(s.at) }} ｜ <span :class="s.outcome === 'accepted' ? 'text-ok' : s.outcome === 'duplicate' ? 'text-warn' : 'text-danger'">{{ s.outcome }}</span> ｜ {{ s.message }}
            </li>
          </ul>
          <h5>授权链</h5>
          <div class="chain-line">
            <template v-for="(c, idx) in auditView.chain" :key="c.id">
              <span class="chain-node" :class="{ root: idx === 0 }">{{ c.no }}（{{ c.status }}）</span>
              <span v-if="idx < auditView.chain.length - 1" class="chain-arrow">→</span>
            </template>
          </div>
          <div v-if="auditView.ruling" class="ruling-card">
            <h5>领班裁决</h5>
            <p class="ruling-conclusion">{{ auditView.ruling.conclusion }}</p>
          </div>
          <div class="page-actions"><button class="btn primary" type="button" @click="closeModal">关闭</button></div>
        </div>

        <!-- 重开简报 -->
        <div v-else-if="modal === 'brief' && brief" class="audit-detail" data-testid="brief-detail">
          <h4>重开授权简报：{{ brief.credential.no }}</h4>
          <div class="chain-line">
            <span class="chain-label">授权链：</span>
            <template v-for="(c, idx) in brief.lineage" :key="c.id">
              <span class="chain-node" :class="{ root: idx === 0 }">{{ c.no }}（{{ c.status }}）</span>
              <span v-if="idx < brief.lineage.length - 1" class="chain-arrow">→</span>
            </template>
          </div>
          <h5>哪位有权接着核{{ brief.targetStation ? `「${brief.targetStation.name}」` : '未完成站次' }}</h5>
          <table class="data-table">
            <thead><tr><th>有权签署人</th><th>依据凭据</th><th>授权范围</th><th>剩余名额</th><th>关系</th></tr></thead>
            <tbody>
              <tr v-for="s in brief.eligibleSigners" :key="`${s.credentialId}-${s.person.id}`" :data-testid="`brief-signer-${s.person.id}`">
                <td>{{ s.person.name }}</td><td><code>{{ s.credentialNo }}</code></td><td>{{ s.scopeText }}</td><td>{{ s.quotaRemaining }} 站</td><td>{{ s.relation }}</td>
              </tr>
            </tbody>
          </table>
          <h5>尚欠确认的材料（{{ brief.pendingMaterials.length }}）</h5>
          <ul class="audit-ev-list" data-testid="brief-pending-materials">
            <li v-for="m in brief.pendingMaterials" :key="m.id" :data-testid="`brief-pending-${m.id}`">
              {{ m.code }} {{ KIND_LABEL[m.kind] }}｜{{ m.stationName }}｜{{ m.person.name }}｜标识 {{ evidenceIdentifier(m) }}｜{{ m.note ?? m.clockNote ?? '待确认' }}
            </li>
            <li v-if="!brief.pendingMaterials.length" class="empty-state">材料均已确认</li>
          </ul>
          <h5>已按该授权派出的下一站（可追到原授权）</h5>
          <ul class="audit-ev-list">
            <li v-for="d in brief.dispatches" :key="d.id">{{ d.code }}｜{{ d.stationName }}｜{{ d.assignee?.name ?? '—' }}｜授权链 {{ d.chainCredentialIds.map((id) => credNoById(id)).join(' → ') }}</li>
            <li v-if="!brief.dispatches.length" class="empty-state">暂无派单</li>
          </ul>
          <div class="page-actions"><button class="btn primary" type="button" @click="closeModal">关闭</button></div>
        </div>

        <!-- 派单追溯 -->
        <div v-else-if="modal === 'trace' && trace" class="audit-detail" data-testid="trace-detail">
          <h4>{{ trace.dispatch.code }} 授权追溯</h4>
          <p>{{ trace.dispatch.by.name }} 于 {{ formatDateTime(trace.dispatch.at) }} 派出「{{ trace.dispatch.stationName }}」给 {{ trace.dispatch.assignee?.name ?? '—' }}。</p>
          <ol class="trace-chain">
            <li v-for="(item, idx) in trace.chain" :key="item.credential.id" :data-testid="`trace-chain-${item.credential.id}`">
              <strong>{{ item.credential.no }}</strong>（{{ item.credential.status }} v{{ item.credential.version }}）
              <span>授权 {{ item.snapshot.areaName }}·{{ item.snapshot.shift }}·{{ item.snapshot.routeName }}｜持有人 {{ item.snapshot.holderName }}｜登记主管 {{ item.snapshot.registeredBy.name }}</span>
              <span v-if="idx === 0" class="badge badge-ok">原授权根</span>
            </li>
          </ol>
          <p v-if="trace.writeOff">该派单站次已核销：{{ trace.writeOff.no }}（{{ trace.writeOff.writer.name }}，{{ trace.writeOff.siteOperationTimeText }}）。</p>
          <div class="page-actions"><button class="btn primary" type="button" @click="closeModal">关闭</button></div>
        </div>
      </div>
    </div>

    <footer class="page-foot">
      <span>代巡核销台账存于本机 localStorage（{{ proxyApi.storageKey }}），首次打开播种题目场景</span>
      <span v-if="message" :class="message.ok ? 'text-ok' : 'error-text'">{{ message.ok ? '操作成功' : '操作被规则拦截' }}</span>
    </footer>
  </section>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue'

import { proxyApi } from '@/api/proxy-service'
import {
  AREAS,
  KIND_LABEL,
  PEOPLE,
  ROUTES,
  SHIFTS,
  STATIONS,
  STATION_MAP,
  areaName,
  formatDateTime,
  formatTime,
  fromLocalInput,
  toLocalInput,
} from '@/domain/proxy/catalog'
import { compareArrivalOrder, quotaRemaining } from '@/domain/proxy/engine'
import type {
  AuditView,
  Credential,
  DispatchTrace,
  ForemanRuling,
  Ledger,
  OpResult,
  ReopenBrief,
  SiteEvidence,
  StationOccurrence,
  WriteOff,
} from '@/domain/proxy/types'

const TABS = [
  { key: 'credentials', label: '授权凭据' },
  { key: 'todos', label: '路线待办核销' },
  { key: 'evidence', label: '现场记录/材料' },
  { key: 'audit', label: '核销台账/追溯' },
  { key: 'drill', label: '双机离线演练' },
] as const

type TabKey = (typeof TABS)[number]['key']
type ModalKind =
  | 'create-credential'
  | 'reassign'
  | 'revoke'
  | 'reopen'
  | 'dispatch'
  | 'evidence'
  | 'writeoff'
  | 'witness'
  | 'material'
  | 'share'
  | 'reset'
  | 'audit'
  | 'brief'
  | 'trace'

const tab = ref<TabKey>('credentials')
const ledger = ref<Ledger>(proxyApi.load())
const message = ref<{ ok: boolean; text: string } | null>(null)

const modal = ref<ModalKind | null>(null)
const activeTargetId = ref('')
const form = ref<Record<string, string>>({})
const checks = ref<string[]>([])
const modalError = ref('')
const auditView = ref<AuditView | null>(null)
const brief = ref<ReopenBrief | null>(null)
const trace = ref<DispatchTrace | null>(null)

const clockA = ref('ev-b-pump-receipt')
const clockB = ref('ev-b-pump-photo')
const evKindFilter = ref('all')
const evAreaFilter = ref('all')
const drillCredId = ref('crd-east-race')
const drillRuling = ref<ForemanRuling | null>(null)

const stats = computed(() => proxyApi.stats(ledger.value))

function refresh(): void {
  ledger.value = proxyApi.load()
}

function flash(result: OpResult): void {
  message.value = { ok: result.ok, text: result.message }
  refresh()
}

function closeModal(): void {
  modal.value = null
  modalError.value = ''
  checks.value = []
}

function openModal(kind: ModalKind): void {
  modalError.value = ''
  // 注意：checks 由各打开入口（如 openWriteOff）按站次材料预填，这里不能清空
  modal.value = kind
}

function peopleByRole(role: string) {
  return PEOPLE.filter((p) => p.role === role)
}

function stationName(code: string): string {
  return STATION_MAP.get(code)?.name ?? code
}

function stationOf(code: string) {
  return STATION_MAP.get(code)
}

function credNoById(id: string): string {
  return ledger.value.credentials.find((c) => c.id === id)?.no ?? id
}

function woById(id: string): WriteOff | undefined {
  return ledger.value.writeOffs.find((w) => w.id === id)
}

function evById(id: string): SiteEvidence | undefined {
  return ledger.value.evidence.find((e) => e.id === id)
}

function evCode(id: string): string {
  return evById(id)?.code ?? id
}

/** 材料上的业务标识：纸签优先显示纸签编号，其余显示原签号。 */
function evidenceIdentifier(e: SiteEvidence): string {
  if (e.kind === 'paper_slip') return e.paperNo || e.signNo || '—'
  return e.signNo || e.paperNo || '—'
}

function consumedSlots(c: Credential): number {
  return c.slots.filter((s) => s.status === 'consumed').length
}

function chainIds(credentialId: string): string[] {
  const ids: string[] = []
  let current: Credential | undefined = ledger.value.credentials.find((c) => c.id === credentialId)
  const guard = new Set<string>()
  while (current && !guard.has(current.id)) {
    guard.add(current.id)
    ids.unshift(current.id)
    current = current.reopenedFromId
      ? ledger.value.credentials.find((c) => c.id === current!.reopenedFromId)
      : undefined
  }
  return ids
}

function hasPendingChange(c: Credential): boolean {
  return c.reassignment?.delivery === 'pending' || c.revocation?.delivery === 'pending'
}

function occStatusClass(status: StationOccurrence['status']): string {
  if (status === '已核销') return 'badge-ok'
  if (status === '见证暂收') return 'badge-warn'
  return 'badge-muted'
}

const sortedOccurrences = computed(() =>
  [...ledger.value.occurrences].sort((a, b) => {
    if (a.routeId !== b.routeId) return a.routeId.localeCompare(b.routeId)
    return a.seq - b.seq || a.createdAt - b.createdAt
  }),
)

const sortedWriteOffs = computed(() => [...ledger.value.writeOffs].sort((a, b) => b.signedAt - a.signedAt))

const filteredEvidence = computed(() =>
  [...ledger.value.evidence]
    .filter((e) => evKindFilter.value === 'all' || e.kind === evKindFilter.value)
    .filter((e) => evAreaFilter.value === 'all' || e.areaCode === evAreaFilter.value)
    .sort((a, b) => a.createdAt - b.createdAt),
)

/** 跨区留证高亮：关联站次的授权凭据区域与记录区域不一致，或本身就是南区同名门岗。 */
function isOutOfScopeEvidence(e: SiteEvidence): boolean {
  if (e.occurrenceId) {
    const occ = ledger.value.occurrences.find((o) => o.id === e.occurrenceId)
    if (occ?.credentialId) {
      const cred = ledger.value.credentials.find((c) => c.id === occ.credentialId)
      if (cred && cred.areaCode !== e.areaCode) return true
    }
  }
  return e.stationCode === 'gate-e-s'
}

const clockAEv = computed(() => evById(clockA.value) ?? null)
const clockBEv = computed(() => evById(clockB.value) ?? null)
const clockOrder = computed(() => {
  const a = clockAEv.value
  const b = clockBEv.value
  if (!a || !b) return { result: 'unknown' as const, reason: '请选择两条材料', aTime: null, bTime: null }
  return compareArrivalOrder(a, b)
})

const routeOptions = computed(() => ROUTES.filter((r) => r.areaCode === (form.value.areaCode as Credential['areaCode'])))

function routeStationCodes(routeId: string): string[] {
  return ROUTES.find((r) => r.id === routeId)?.stationCodes ?? []
}

const targetCred = computed<Credential | null>(() => ledger.value.credentials.find((c) => c.id === activeTargetId.value) ?? null)
const targetOcc = computed<StationOccurrence | null>(() => ledger.value.occurrences.find((o) => o.id === activeTargetId.value) ?? null)
const targetEv = computed<SiteEvidence | null>(() => ledger.value.evidence.find((e) => e.id === activeTargetId.value) ?? null)

const wideModal = computed(() => modal.value === 'audit' || modal.value === 'brief' || modal.value === 'trace')

const modalTitle = computed(() => {
  switch (modal.value) {
    case 'create-credential': return '主管登记代巡凭据'
    case 'reassign': return '主管地面改派'
    case 'revoke': return '临时撤销代巡凭据'
    case 'reopen': return '重开代巡凭据'
    case 'dispatch': return '主管派出下一站'
    case 'evidence': return '登记现场记录 / 材料'
    case 'writeoff': return '现场当场核销销项'
    case 'witness': return '暂收现场见证'
    case 'material': return '确认现场材料'
    case 'share': return '共享已采照片'
    case 'reset': return '恢复场景种子数据'
    case 'audit': return '已销项目审计'
    case 'brief': return '重开凭据授权简报'
    case 'trace': return '派单授权链追溯'
    default: return ''
  }
})

// ── 弹窗打开时的默认表单 ──
function openCreateCredential(): void {
  form.value = {
    title: '',
    requestedByPersonId: 'p-monitor',
    registeredByPersonId: 'p-supervisor',
    areaCode: 'NORTH',
    shift: '上午',
    routeId: 'rt-north-east',
    holderPersonId: 'p-yi',
    quotaTotal: '1',
    note: '',
  }
  activeTargetId.value = ''
  openModal('create-credential')
}

function openReassign(c: Credential): void {
  activeTargetId.value = c.id
  form.value = {
    byPersonId: 'p-supervisor',
    newHolderPersonId: c.holder.id === 'p-jia' ? 'p-yi' : 'p-jia',
    reason: '',
    deliveredToOldHolder: 'false',
  }
  openModal('reassign')
}

function openRevoke(c: Credential): void {
  activeTargetId.value = c.id
  form.value = { byPersonId: 'p-supervisor', reason: '北区上午的代巡临时撤销', deliveredToHolder: 'false' }
  openModal('revoke')
}

function openReopen(c: Credential): void {
  activeTargetId.value = c.id
  form.value = {
    byPersonId: 'p-supervisor',
    holderPersonId: c.holder.id,
    quotaTotal: '1',
    purposeStationCode: c.routeId === 'rt-north-east' ? 'pump' : routeStationCodes(c.routeId)[0] ?? '',
    title: '',
    note: '',
  }
  openModal('reopen')
}

function openDispatch(c: Credential): void {
  activeTargetId.value = c.id
  const codes = routeStationCodes(c.routeId)
  form.value = {
    byPersonId: 'p-supervisor',
    stationCode: codes[0] ?? '',
    assigneePersonId: c.holder.id,
    note: '',
  }
  openModal('dispatch')
}

function openEvidence(occ: StationOccurrence | undefined): void {
  activeTargetId.value = occ?.id ?? ''
  form.value = {
    kind: 'timed_checkin',
    personId: occ?.assignee?.id ?? 'p-yi',
    stationCode: occ?.stationCode ?? 'pump',
    shift: occ?.shift ?? '上午',
    arrivalAt: toLocalInput(Date.now()),
    transmittedAt: '',
    signNo: '',
    paperNo: '',
    photoRef: '',
    deviceName: '',
    note: '',
  }
  checks.value = []
  openModal('evidence')
}

function pickWriteOffCred(occ: StationOccurrence): Credential | undefined {
  const direct = ledger.value.credentials.find((c) => c.id === occ.credentialId)
  if (direct && direct.status === '有效') return direct
  const rootId = direct?.rootId ?? direct?.id
  const continuation = ledger.value.credentials
    .filter((c) => c.status === '有效' && c.rootId === rootId && c.purposeStationCode === occ.stationCode)
    .sort((a, b) => b.createdAt - a.createdAt)[0]
  return continuation ?? direct ?? ledger.value.credentials.find((c) => c.areaCode === occ.areaCode && c.shift === occ.shift && c.status === '有效')
}

const writeoffCredOptions = computed<Credential[]>(() => {
  const occ = targetOcc.value
  if (!occ) return []
  return ledger.value.credentials.filter((c) => c.areaCode === occ.areaCode && c.shift === occ.shift)
})

const writeoffEvidenceOptions = computed<SiteEvidence[]>(() => {
  const occ = targetOcc.value
  if (!occ) return []
  // 只列本站次关联的材料，避免把其他凭据/案例下同站点的记录混入本次核销
  return ledger.value.evidence
    .filter((e) => e.occurrenceId === occ.id)
    .sort((a, b) => a.createdAt - b.createdAt)
})

function openWriteOff(occ: StationOccurrence): void {
  activeTargetId.value = occ.id
  const cred = pickWriteOffCred(occ)
  const evIds = ledger.value.evidence.filter((e) => e.occurrenceId === occ.id).map((e) => e.id)
  checks.value = evIds
  form.value = {
    signNo: `SIGN-${occ.code.replace(/[^A-Z0-9]/g, '')}-${Date.now().toString(36).toUpperCase()}`,
    credentialId: cred?.id ?? occ.credentialId ?? ledger.value.credentials[0]?.id ?? '',
    writerPersonId: cred?.holder.id ?? occ.assignee?.id ?? 'p-yi',
    deviceId: PEOPLE.find((p) => p.id === (cred?.holder.id ?? ''))?.deviceId ?? '',
    at: '',
    knownCredentialVersion: cred ? String(cred.version) : '',
  }
  openModal('writeoff')
}

function openWitness(occ: StationOccurrence): void {
  activeTargetId.value = occ.id
  const evIds = ledger.value.evidence.filter((e) => e.occurrenceId === occ.id).map((e) => e.id)
  checks.value = evIds
  form.value = { personId: occ.assignee?.id ?? 'p-yi', deviceId: '', reason: '' }
  openModal('witness')
}

function openMaterial(ev: SiteEvidence): void {
  activeTargetId.value = ev.id
  form.value = { byPersonId: 'p-foreman', status: 'confirmed', note: '' }
  openModal('material')
}

function openShare(ev: SiteEvidence): void {
  activeTargetId.value = ev.id
  form.value = { withPersonId: ev.person.id === 'p-yi' ? 'p-jia' : 'p-yi' }
  openModal('share')
}

function openAudit(woId: string): void {
  const result = proxyApi.auditWriteOff(woId)
  if (result.ok && result.data) {
    auditView.value = result.data
    activeTargetId.value = woId
    openModal('audit')
  } else {
    flash(result)
  }
}

function openBrief(c: Credential): void {
  const result = proxyApi.reopenBrief(c.id)
  if (result.ok && result.data) {
    brief.value = result.data
    activeTargetId.value = c.id
    openModal('brief')
  } else {
    flash(result)
  }
}

function openTrace(dispatchId: string): void {
  const result = proxyApi.traceDispatch(dispatchId)
  if (result.ok && result.data) {
    trace.value = result.data
    activeTargetId.value = dispatchId
    openModal('trace')
  } else {
    flash(result)
  }
}

function makeRuling(c: Credential): void {
  const result = proxyApi.buildRuling(c.id, 'p-foreman')
  flash(result)
  if (result.ok) tab.value = 'audit'
}

function deliverChange(c: Credential): void {
  const kind = c.reassignment?.delivery === 'pending' ? 'reassignment' : 'revocation'
  flash(proxyApi.deliverChange(c.id, kind))
}

function repeatSignNo(woId: string): void {
  flash(proxyApi.repeatSignNo(woId))
}

function confirmReset(): void {
  ledger.value = proxyApi.reset()
  message.value = { ok: true, text: '已恢复题目场景种子数据（两条主线完整呈现）' }
  drillRuling.value = null
  drillCredId.value = 'crd-east-race'
  closeModal()
  tab.value = 'credentials'
}

function toggleCheck(id: string): void {
  if (checks.value.includes(id)) checks.value = checks.value.filter((x) => x !== id)
  else checks.value = [...checks.value, id]
}

function exportJson(): void {
  const content = proxyApi.exportAuditJson()
  const blob = new Blob([content], { type: 'application/json;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = `proxy-ledger-audit-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')}.json`
  document.body.appendChild(anchor)
  anchor.click()
  document.body.removeChild(anchor)
  URL.revokeObjectURL(url)
  message.value = { ok: true, text: '审计 JSON 已导出（含凭据快照、销项、材料、提交日志与授权链）' }
}

// ── 弹窗提交分发 ──
function submitModal(): void {
  modalError.value = ''
  try {
    let result: OpResult | null = null
    switch (modal.value) {
      case 'create-credential':
        result = proxyApi.registerCredential({
          title: form.value.title,
          requestedByPersonId: form.value.requestedByPersonId,
          registeredByPersonId: form.value.registeredByPersonId,
          areaCode: form.value.areaCode as Credential['areaCode'],
          shift: form.value.shift as Credential['shift'],
          routeId: form.value.routeId,
          holderPersonId: form.value.holderPersonId,
          quotaTotal: Number(form.value.quotaTotal || 1),
          note: form.value.note,
        })
        break
      case 'reassign':
        result = proxyApi.reassignHolder(activeTargetId.value, {
          byPersonId: form.value.byPersonId,
          newHolderPersonId: form.value.newHolderPersonId,
          reason: form.value.reason,
          deliveredToOldHolder: form.value.deliveredToOldHolder === 'true',
        })
        break
      case 'revoke':
        result = proxyApi.revokeCredential(activeTargetId.value, {
          byPersonId: form.value.byPersonId,
          reason: form.value.reason,
          deliveredToHolder: form.value.deliveredToHolder === 'true',
        })
        break
      case 'reopen':
        result = proxyApi.reopenCredential(activeTargetId.value, {
          byPersonId: form.value.byPersonId,
          holderPersonId: form.value.holderPersonId,
          quotaTotal: Number(form.value.quotaTotal || 1),
          purposeStationCode: form.value.purposeStationCode || undefined,
          title: form.value.title,
          note: form.value.note,
        })
        break
      case 'dispatch':
        result = proxyApi.dispatchNextStation(activeTargetId.value, {
          byPersonId: form.value.byPersonId,
          stationCode: form.value.stationCode,
          assigneePersonId: form.value.assigneePersonId,
          note: form.value.note,
        })
        break
      case 'evidence':
        result = proxyApi.addEvidence({
          kind: form.value.kind as SiteEvidence['kind'],
          personId: form.value.personId,
          stationCode: form.value.stationCode,
          shift: form.value.shift as Credential['shift'],
          arrivalAt: fromLocalInput(form.value.arrivalAt) ?? null,
          transmittedAt: fromLocalInput(form.value.transmittedAt) ?? undefined,
          signNo: form.value.signNo,
          paperNo: form.value.paperNo,
          photoRef: form.value.photoRef,
          deviceName: form.value.deviceName,
          note: form.value.note,
          occurrenceId: activeTargetId.value || undefined,
        })
        break
      case 'writeoff':
        result = proxyApi.submitWriteOff({
          signNo: form.value.signNo,
          credentialId: form.value.credentialId,
          occurrenceId: activeTargetId.value || undefined,
          writerPersonId: form.value.writerPersonId,
          deviceId: form.value.deviceId || undefined,
          evidenceIds: checks.value,
          at: fromLocalInput(form.value.at) ?? undefined,
          knownCredentialVersion: form.value.knownCredentialVersion ? Number(form.value.knownCredentialVersion) : undefined,
        })
        break
      case 'witness':
        result = proxyApi.recordWitness({
          occurrenceId: activeTargetId.value,
          personId: form.value.personId,
          deviceId: form.value.deviceId || undefined,
          evidenceIds: checks.value,
          reason: form.value.reason,
        })
        break
      case 'material':
        result = proxyApi.confirmMaterial(activeTargetId.value, {
          byPersonId: form.value.byPersonId,
          status: form.value.status === 'rejected' ? 'rejected' : 'confirmed',
          note: form.value.note,
        })
        break
      case 'share':
        result = proxyApi.sharePhoto(activeTargetId.value, { withPersonId: form.value.withPersonId })
        break
      default:
        result = null
    }
    if (result) {
      flash(result)
      if (result.ok) closeModal()
      else modalError.value = result.message
    }
  } catch (error) {
    modalError.value = error instanceof Error ? error.message : '操作失败'
  }
}

// ── 双机演练 ──
const drillCred = computed<Credential | null>(() => ledger.value.credentials.find((c) => c.id === drillCredId.value) ?? null)

function drillNewCase(): void {
  const result = proxyApi.startDrillRace({})
  flash(result)
  if (result.ok && result.data) drillCredId.value = result.data.credentialId
  drillRuling.value = null
}

function drillOccurrence(side: 'jia' | 'yi'): StationOccurrence | undefined {
  const cred = drillCred.value
  if (!cred) return undefined
  const station = side === 'jia' ? 'pump' : 'valve'
  return ledger.value.occurrences.find((o) => o.credentialId === cred.id && o.stationCode === station)
}

function drillArrive(side: 'jia' | 'yi'): void {
  const occ = drillOccurrence(side)
  const cred = drillCred.value
  if (!occ || !cred) {
    message.value = { ok: false, text: '当前演练凭据缺少泵房/阀室站次，请先点击「开演新的一站名额之争」' }
    return
  }
  const personId = side === 'jia' ? 'p-jia' : 'p-yi'
  const now = Date.now()
  const result = proxyApi.addEvidence({
    kind: 'timed_checkin',
    personId,
    stationCode: occ.stationCode,
    shift: cred.shift,
    occurrenceId: occ.id,
    arrivalAt: now,
    at: now,
    signNo: `SIGN-DRILL-ARRIVE-${cred.id}-${side}-${ledger.value.seq.ev + 1}`,
  })
  flash(result)
}

function drillSign(side: 'jia' | 'yi'): void {
  const occ = drillOccurrence(side)
  const cred = drillCred.value
  if (!occ || !cred) {
    message.value = { ok: false, text: '当前演练凭据缺少泵房/阀室站次，请先点击「开演新的一站名额之争」' }
    return
  }
  const personId = side === 'jia' ? 'p-jia' : 'p-yi'
  const evidenceIds = ledger.value.evidence.filter((e) => e.occurrenceId === occ.id).map((e) => e.id)
  const result = proxyApi.submitWriteOff({
    signNo: `SIGN-DRILL-${cred.id}-${occ.stationCode}-${side}`,
    credentialId: cred.id,
    occurrenceId: occ.id,
    writerPersonId: personId,
    deviceId: side === 'jia' ? 'DEV-OLD-01' : 'DEV-NEW-02',
    evidenceIds: evidenceIds.length ? evidenceIds : [],
    knownCredentialVersion: side === 'jia' ? cred.version : Math.max(1, cred.version - 1),
    at: Date.now(),
  })
  flash(result)
}

function drillReconcile(): void {
  const rec = proxyApi.reconcile()
  const ruling = proxyApi.buildRuling(drillCredId.value, 'p-foreman')
  drillRuling.value = ruling.ok && ruling.data ? ruling.data : null
  flash(rec)
}
</script>

<style scoped>
.proxy-page { padding-bottom: 40px; }
.proxy-banner {
  display: flex; align-items: center; justify-content: space-between; gap: 12px;
  border-radius: 10px; padding: 12px 16px; margin: 12px 0; font-size: 14px; line-height: 1.6;
  border: 1px solid;
}
.proxy-banner.is-ok { background: #eef7f0; border-color: #b7dcc4; color: #166534; }
.proxy-banner.is-err { background: #fef2f2; border-color: #f3c2c2; color: #991b1b; }
.banner-close { border: none; background: transparent; font-size: 18px; cursor: pointer; color: inherit; }

.proxy-tabs { display: flex; flex-wrap: wrap; gap: 6px; margin: 18px 0 14px; border-bottom: 2px solid var(--border); }
.proxy-tab {
  border: 1px solid transparent; border-bottom: none; background: transparent; cursor: pointer;
  padding: 10px 16px; font-size: 14px; color: var(--muted); border-radius: 8px 8px 0 0; min-height: 40px;
  display: inline-flex; align-items: center; gap: 6px;
}
.proxy-tab.active { background: #fff; border-color: var(--border); color: #173c32; font-weight: 700; box-shadow: 0 -2px 0 var(--brand) inset; }
.tab-badge { background: #e6ede7; color: #344e40; border-radius: 999px; font-size: 11px; padding: 1px 8px; }
.tab-panel { animation: fadeIn 0.18s ease; }
@keyframes fadeIn { from { opacity: 0; transform: translateY(4px); } to { opacity: 1; transform: none; } }

.panel { background: #fff; border: 1px solid var(--border); border-radius: 10px; padding: 16px; margin-bottom: 16px; }
.panel-head { display: flex; align-items: center; justify-content: space-between; gap: 12px; flex-wrap: wrap; margin-bottom: 10px; }
.panel-head h3, .panel h3 { margin: 0 0 10px; font-size: 17px; color: #173c32; }
.toolbar-panel { display: flex; align-items: center; gap: 14px; flex-wrap: wrap; }
.hint-text { color: var(--muted); font-size: 12.5px; line-height: 1.6; }
.inline-filter { margin: 0 0 12px; }
.btn.small { min-height: 32px; padding: 4px 10px; font-size: 12px; }

.rule-strip { display: flex; flex-wrap: wrap; gap: 8px; margin: 0 0 16px; }
.rule-strip span { background: #e6ede7; color: #2f4a3d; border-radius: 999px; padding: 5px 12px; font-size: 12.5px; }

.cred-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(420px, 1fr)); gap: 14px; }
.cred-card { background: #fff; border: 1px solid var(--border); border-radius: 12px; padding: 16px; display: flex; flex-direction: column; gap: 10px; border-top: 3px solid #708c70; }
.cred-card.is-revoked { border-top-color: #b42318; opacity: 0.92; }
.cred-head { display: flex; justify-content: space-between; align-items: flex-start; gap: 10px; }
.cred-head h3 { margin: 0 0 4px; font-size: 16px; color: #173c32; }
.cred-no { font-size: 12px; color: var(--muted); background: #f2f5f0; padding: 2px 6px; border-radius: 4px; }
.cred-meta { margin: 0; display: grid; grid-template-columns: 1fr; gap: 6px; }
.cred-meta > div { display: grid; grid-template-columns: 110px 1fr; gap: 8px; font-size: 13px; }
.cred-meta dt { color: var(--muted); }
.cred-meta dd { margin: 0; }
.quota-track { display: inline-block; width: 120px; height: 8px; background: #e5ebe6; border-radius: 999px; overflow: hidden; vertical-align: middle; margin-right: 8px; }
.quota-fill { display: block; height: 100%; background: linear-gradient(90deg, #708c70, #175849); }
.chain-line { display: flex; flex-wrap: wrap; align-items: center; gap: 4px; font-size: 12px; }
.chain-label { color: var(--muted); }
.chain-node { background: #eef2f7; border: 1px solid var(--border); border-radius: 6px; padding: 2px 8px; font-family: monospace; }
.chain-node.root { background: #dce9cc; border-color: #b7cf9e; color: #163e32; font-weight: 700; }
.chain-arrow { color: #94a3b8; }
.change-box { background: #fffbeb; border: 1px solid #f0dfae; border-radius: 8px; padding: 10px; font-size: 12.5px; }
.change-box.change-revoke { background: #fef2f2; border-color: #f3c2c2; }
.change-box p { margin: 6px 0; line-height: 1.6; }
.cred-actions { display: flex; flex-wrap: wrap; gap: 10px; border-top: 1px dashed var(--border); padding-top: 10px; margin-top: auto; }
.link-danger { color: #b42318; }
.link-primary { color: #175849; font-weight: 700; }

.badge { display: inline-block; border-radius: 999px; padding: 2px 10px; font-size: 12px; white-space: nowrap; }
.badge-ok { background: #dcfce7; color: #166534; }
.badge-warn { background: #fef3c7; color: #92400e; }
.badge-danger { background: #fee2e2; color: #991b1b; }
.badge-muted { background: #eef2f7; color: #475569; }
.text-ok { color: #166534; }
.text-warn { color: #92400e; }
.text-danger { color: #b42318; }
.muted { color: var(--muted); font-size: 12.5px; line-height: 1.6; }
.small { font-size: 12px; }

.photo-ref, .cross-flag, .shared-flag { display: inline-block; margin-left: 6px; font-size: 11px; color: #92400e; background: #fef3c7; border-radius: 4px; padding: 0 6px; }
.cross-flag { background: #fee2e2; color: #991b1b; }
.shared-flag { display: block; margin: 4px 0 0; background: #e0f2fe; color: #075985; }

.clock-picker { display: grid; grid-template-columns: 1fr auto 1fr; gap: 12px; align-items: end; }
.clock-picker label span { display: block; font-size: 12px; color: var(--muted); margin-bottom: 4px; }
.clock-picker select { width: 100%; padding: 8px; border: 1px solid #9eafa4; border-radius: 6px; font: inherit; }
.clock-vs { font-weight: 700; color: var(--brand); padding-bottom: 10px; }
.clock-result { grid-column: 1 / -1; background: #f6f8f5; border: 1px solid var(--border); border-radius: 8px; padding: 10px 12px; font-size: 13px; line-height: 1.8; }
.clock-result p { margin: 0; }

.audit-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 16px; }
.witness-card, .ruling-card, .dispatch-row { background: #fafbf9; border: 1px solid var(--border); border-radius: 8px; padding: 12px; margin-bottom: 10px; font-size: 13px; }
.witness-head { display: flex; justify-content: space-between; align-items: center; margin-bottom: 6px; }
.ruling-conclusion { line-height: 1.8; }
.decision-list { list-style: none; margin: 8px 0 0; padding: 0; display: flex; flex-direction: column; gap: 8px; }
.decision-list li { display: grid; grid-template-columns: auto auto; gap: 4px 10px; align-items: center; background: #fff; border: 1px solid var(--border); border-radius: 8px; padding: 8px 10px; }
.decision-list li .muted { grid-column: 1 / -1; }
.dispatch-row { display: flex; justify-content: space-between; align-items: center; gap: 12px; flex-wrap: wrap; }

.phone-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 16px; margin-bottom: 16px; }
.phone-card { border-radius: 12px; padding: 18px; border: 1px solid var(--border); background: #fff; }
.phone-ground { border-top: 4px solid #175849; }
.phone-under { border-top: 4px solid #b45309; }
.phone-card h3 { margin: 0 0 6px; font-size: 16px; }
.phone-card header p { margin: 0 0 12px; font-size: 12.5px; color: var(--muted); line-height: 1.6; }
.phone-actions { display: flex; flex-direction: column; gap: 8px; }
.phone-hint { font-size: 12px; color: var(--muted); line-height: 1.7; margin: 12px 0 0; }
.drill-cred-pick { display: flex; align-items: center; gap: 8px; font-size: 13px; }
.drill-cred-pick select { padding: 8px; border: 1px solid #9eafa4; border-radius: 6px; font: inherit; min-width: 280px; }

.proxy-modal { width: min(720px, 100%); }
.modal-wide { width: min(980px, 100%); }
.modal-error { margin: 0 0 10px; padding: 8px 10px; background: #fef2f2; border-radius: 6px; }
.form-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 0 14px; }
.create-field select, .create-field input { width: 100%; box-sizing: border-box; }
.material-check { border: 1px solid var(--border); border-radius: 8px; padding: 10px; margin: 6px 0 12px; max-height: 240px; overflow-y: auto; background: #fafbf9; }
.check-title { display: block; font-size: 12.5px; color: var(--muted); margin-bottom: 8px; }
.check-row { display: flex; gap: 8px; align-items: flex-start; font-size: 12.5px; padding: 4px 0; cursor: pointer; }
.check-row input { margin-top: 3px; }
.audit-detail h4 { margin: 0 0 10px; font-size: 17px; color: #173c32; }
.audit-detail h5 { margin: 16px 0 8px; font-size: 14px; color: #344e40; }
.snapshot-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 8px 16px; margin: 0; }
.snapshot-grid > div { background: #f6f8f5; border-radius: 8px; padding: 8px 10px; font-size: 12.5px; }
.snapshot-grid dt { color: var(--muted); font-size: 11.5px; }
.snapshot-grid dd { margin: 2px 0 0; line-height: 1.6; }
.audit-ev-list { margin: 0; padding-left: 18px; font-size: 12.5px; line-height: 1.9; }
.trace-chain { margin: 0; padding-left: 20px; display: flex; flex-direction: column; gap: 8px; }
.trace-chain li { background: #f6f8f5; border: 1px solid var(--border); border-radius: 8px; padding: 8px 12px; font-size: 13px; display: flex; flex-direction: column; gap: 4px; }
.page-foot { display: flex; justify-content: space-between; gap: 12px; flex-wrap: wrap; }

@media (max-width: 900px) {
  .cred-grid { grid-template-columns: 1fr; }
  .audit-grid, .phone-grid { grid-template-columns: 1fr; }
  .clock-picker { grid-template-columns: 1fr; }
  .clock-vs { padding-bottom: 0; text-align: center; }
  .form-grid, .snapshot-grid { grid-template-columns: 1fr; }
}
</style>
