<template>
  <section v-if="hasQuery" class="handoff-panel" data-testid="analysis-context-panel">
    <!-- 无法唯一确定项目时：给出标准选择，绝不默认顶替 -->
    <div v-if="!ctx.project" class="handoff-choose" data-testid="context-choose">
      <h3>请选择本次办理对应的检测项目标准</h3>
      <p class="handoff-sub">
        样品「{{ query.sample || '—' }}」下存在多个检测标准记录，CL-1 与 CL-10 是不同材料的标准，不能互相顶替。
      </p>
      <div class="choose-list">
        <button
          v-for="candidate in ctx.candidateProjects"
          :key="candidate.id"
          type="button"
          class="btn choose-btn"
          :data-testid="`choose-project-${candidate.id}`"
          @click="chooseProject(candidate)"
        >
          <span class="standard-badge">{{ candidate['检测标准'] }}</span>
          <span>项目 {{ candidate['登记编号'] || candidate.id }} · {{ candidate['检测指标'] }}</span>
        </button>
      </div>
    </div>

    <template v-else>
      <header class="handoff-head">
        <div>
          <h3>分析办理依据</h3>
          <p class="handoff-sub">从检测项目 <strong>{{ ctx.project['登记编号'] || `#${ctx.projectId}` }}</strong> 转入，身份按项目编号锁定</p>
        </div>
        <button type="button" class="btn ghost" data-testid="context-back-project" @click="backToProject">
          返回检测项目
        </button>
      </header>

      <div class="context-grid">
        <article class="context-card" data-testid="context-main">
          <dl class="context-facts">
            <div><dt>样品编号</dt><dd data-testid="ctx-sample">{{ ctx.sampleNo || '—' }}</dd></div>
            <div>
              <dt>实际检测标准</dt>
              <dd>
                <span class="standard-badge exact" data-testid="ctx-standard">{{ ctx.standardCode || '—' }}</span>
                <span class="standard-name">{{ rule?.name ?? '目录未登记' }}</span>
              </dd>
            </div>
            <div><dt>检测指标</dt><dd>{{ ctx.project['检测指标'] ?? '—' }}</dd></div>
            <div><dt>项目登记编号</dt><dd>{{ ctx.project['登记编号'] ?? '—' }}（id={{ ctx.projectId }}）</dd></div>
            <div v-if="projectPreferredMethod"><dt>项目选中时首选方法</dt><dd data-testid="ctx-project-preferred">{{ projectPreferredMethod }}</dd></div>
          </dl>
          <p v-if="ctx.identityMismatch" class="warn-box" data-testid="context-mismatch">
            链接查询携带的标准「{{ ctx.queryStandard }}」与项目 #{{ ctx.projectId }} 的真实标准「{{ ctx.standardCode }}」不一致；
            已按项目编号对应的真实标准办理，不用同一样品的其他标准记录顶替。
          </p>
        </article>

        <article class="context-card method-card" data-testid="context-method-rule">
          <h4>标准方法依据（当前生效）</h4>
          <dl class="context-facts">
            <div><dt>依据版本</dt><dd data-testid="ctx-basis-version">{{ rule?.current.version ?? '—' }}</dd></div>
            <div><dt>当前首选方法</dt><dd><span class="method-chip preferred" data-testid="ctx-preferred-method">{{ rule?.current.preferredMethod ?? '—' }}</span></dd></div>
            <div>
              <dt>明确允许方法</dt>
              <dd>
                <span v-for="m in rule?.current.allowedMethods ?? []" :key="m" class="method-chip" :data-testid="`ctx-allowed-${m}`">{{ m }}</span>
              </dd>
            </div>
          </dl>
          <p class="basis-note" v-if="rule?.current.note">{{ rule.current.note }}</p>
          <p class="basis-note" v-if="driftNote" data-testid="ctx-drift-note">{{ driftNote }}</p>
        </article>
      </div>

      <div v-if="ctx.siblingProjects.length" class="sibling-box" data-testid="context-siblings">
        <h4>同一样品的其他标准记录（另一张材料，不属于本办件）</h4>
        <ul class="sibling-list">
          <li v-for="sib in ctx.siblingProjects" :key="sib.id" class="sibling-item">
            <span class="standard-badge other">{{ sib['检测标准'] }}</span>
            <span class="sibling-meta">{{ sib['登记编号'] || `#${sib.id}` }} · {{ sib['检测指标'] }} · 状态 {{ sib.status }}</span>
            <button type="button" class="btn linklike" :data-testid="`switch-context-${sib.id}`" @click="chooseProject(sib)">
              切换到 {{ sib['检测标准'] }} 办件
            </button>
          </li>
        </ul>
      </div>

      <div v-if="message" class="desk-message" :class="messageKind" data-testid="desk-message" role="status">
        {{ message }}
      </div>
      <div v-if="errorMessage" class="desk-message error" data-testid="confirm-error" role="alert">
        {{ errorMessage }}
      </div>

      <section class="case-section" data-testid="linked-cases">
        <h4>本标准（{{ ctx.standardCode }}）的分析记录 · {{ grouping.linked.length }} 笔</h4>
        <p v-if="!grouping.linked.length" class="empty-inline">
          尚未找到与该项目标准绑定的分析记录，可在下方「登记分析记录」中按样品与方法办理。
        </p>
        <article
          v-for="item in grouping.linked"
          :key="item.row.id"
          class="case-card"
          :class="{ 'is-confirmed': item.row.status === '已确认', 'is-blocked': item.row.status !== '已确认' && !item.check.allowed }"
          :data-testid="`case-card-${item.row.id}`"
        >
          <header class="case-head">
            <span class="case-id">分析 #{{ item.row.id }} · {{ item.row['登记编号'] ?? '—' }}</span>
            <span class="status-pill" :data-status="item.row.status">{{ item.row.status }}</span>
            <span class="link-tier">{{ tierLabel(item.tier) }}</span>
          </header>
          <div class="case-facts">
            <span><label>样品</label><b :data-testid="`case-sample-${item.row.id}`">{{ item.row['样品编号'] ?? '—' }}</b></span>
            <span><label>检测值</label><b>{{ item.row['检测值'] ?? '—' }}</b></span>
            <span>
              <label>本次方法</label>
              <b class="method-chip" :class="{ blocked: !item.check.allowed && item.row.status !== '已确认' }" :data-testid="`case-method-${item.row.id}`">
                {{ item.row['方法编号'] ?? '—' }}
              </b>
            </span>
          </div>

          <!-- 已确认：按当时快照的真实标准与依据查阅 -->
          <div v-if="item.row.status === '已确认'" class="confirmed-basis" :data-testid="`confirmed-basis-${item.row.id}`">
            <p>✅ 已确认分析，查阅依据（按确认时真实标准留存）：</p>
            <ul>
              <li>检测标准：<b>{{ item.row['检测标准'] || ctx.standardCode }}</b></li>
              <li>方法编号：<b>{{ item.row['方法编号'] }}</b>（未被改写为其他方法）</li>
              <li v-if="item.row['方法依据版本']">依据版本：{{ item.row['方法依据版本'] }}</li>
              <li v-if="item.row['方法适用性依据']">{{ item.row['方法适用性依据'] }}</li>
            </ul>
          </div>

          <!-- 待办：核对方法适用性 -->
          <div v-else class="check-area">
            <p class="check-line" :class="item.check.allowed ? 'ok' : 'bad'" :data-testid="`case-check-${item.row.id}`">
              {{ item.check.allowed ? '✔ ' : '⛔ ' }}{{ item.check.basis }}
            </p>
            <p v-if="!item.check.allowed" class="block-reason" data-testid="case-blocked-reason">{{ item.check.blockingReason }}</p>
            <div class="case-actions">
              <button
                type="button"
                class="btn"
                :data-testid="`recheck-method-${item.row.id}`"
                @click="recheck(item)"
              >重新核对方法适用性</button>
              <button
                type="button"
                class="btn primary"
                :data-testid="`confirm-analysis-${item.row.id}`"
                @click="confirm(item)"
              >核对并确认</button>
            </div>
            <p v-if="recheckNotes[item.row.id]" class="recheck-note" :data-testid="`recheck-note-${item.row.id}`">{{ recheckNotes[item.row.id] }}</p>
          </div>
        </article>
      </section>

      <section v-if="grouping.otherStandard.length" class="other-section" data-testid="other-standard-cases">
        <h4>同一样品的其他标准分析记录（只读对照，不能在本办件确认）</h4>
        <article v-for="item in grouping.otherStandard" :key="item.row.id" class="case-card other">
          <header class="case-head">
            <span class="case-id">分析 #{{ item.row.id }} · {{ item.row['登记编号'] ?? '—' }}</span>
            <span class="standard-badge other">{{ rowStandard(item.row) || '标准未标注' }}</span>
            <span class="status-pill" :data-status="item.row.status">{{ item.row.status }}</span>
          </header>
          <div class="case-facts">
            <span><label>样品</label><b>{{ item.row['样品编号'] ?? '—' }}</b></span>
            <span><label>检测值</label><b>{{ item.row['检测值'] ?? '—' }}</b></span>
            <span><label>方法</label><b>{{ item.row['方法编号'] ?? '—' }}</b></span>
          </div>
          <p class="basis-note">该记录属于 {{ rowStandard(item.row) }} 的另一张材料，保留可查看；请从对应标准的项目入口进入办理。</p>
        </article>
      </section>

      <section v-if="grouping.unmarked.length" class="other-section" data-testid="unmarked-cases">
        <h4>同样品未标注标准的分析记录（需人工核对归属）</h4>
        <article v-for="row in grouping.unmarked" :key="row.id" class="case-card other">
          <header class="case-head">
            <span class="case-id">分析 #{{ row.id }} · {{ row['登记编号'] ?? '—' }}</span>
            <span class="status-pill" :data-status="row.status">{{ row.status }}</span>
          </header>
          <div class="case-facts">
            <span><label>样品</label><b>{{ row['样品编号'] ?? '—' }}</b></span>
            <span><label>检测值</label><b>{{ row['检测值'] ?? '—' }}</b></span>
            <span><label>方法</label><b>{{ row['方法编号'] ?? '—' }}</b></span>
          </div>
        </article>
      </section>
    </template>
  </section>
</template>

<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'

import { listRows } from '@/data/local-store'
import type { EntryRow } from '@/data/types'
import { loadStandardCatalog, type StandardRule } from '@/data/standards'
import {
  groupAnalysesForContext,
  planAnalysisConfirmation,
  resolveProjectContext,
  type LinkedAnalysis,
  type ProjectContext,
} from '@/domain/handoff'
import { confirmAnalysisEntry, patchEntry } from '@/api/local-service'

const props = defineProps<{
  projectId?: string
  sample?: string
  standard?: string
}>()

const route = useRoute()
const router = useRouter()

const query = computed(() => ({
  projectId: props.projectId ?? (route.query.projectId as string | undefined),
  sample: props.sample ?? (route.query.sample as string | undefined),
  standard: props.standard ?? (route.query.standard as string | undefined),
}))
const hasQuery = computed(() => Boolean(query.value.projectId || query.value.sample || query.value.standard))

const projects = ref<EntryRow[]>([])
const analyses = ref<EntryRow[]>([])
const catalog = ref<Record<string, StandardRule>>({})
const ctx = ref<ProjectContext>(resolveProjectContext(query.value, []))
const grouping = computed(() => groupAnalysesForContext(analyses.value, ctx.value, catalog.value))

const message = ref('')
const messageKind = ref<'ok' | 'error'>('ok')
const errorMessage = ref('')
const recheckNotes = ref<Record<number, string>>({})

const rule = computed<StandardRule | undefined>(() =>
  ctx.value.standardCode ? catalog.value[ctx.value.standardCode] ?? Object.values(catalog.value).find(r => r.code === ctx.value.standardCode) : undefined,
)

const projectPreferredMethod = computed(() => {
  const raw = ctx.value.project?.['首选方法'] ?? ctx.value.project?.['选中首选方法']
  if (raw !== undefined && String(raw).trim() !== '') return String(raw).trim()
  // 项目选中时适用的历史版本首选方法（目录中最早版本）
  const history = rule.value?.history ?? []
  return history.length ? history[0].preferredMethod : ''
})

const driftNote = computed(() => {
  const r = rule.value
  if (!r) return ''
  const oldPreferred = r.history[0]?.preferredMethod
  if (oldPreferred && oldPreferred !== r.current.preferredMethod) {
    return `办理期间首选方法已由 ${oldPreferred} 变更为 ${r.current.preferredMethod}；标准同时允许 ${r.current.allowedMethods.join('、')}，已实测的旧首选方法仍可沿用并记录依据。`
  }
  return ''
})

function rowStandard(row: EntryRow): string {
  return String(row['检测标准'] ?? row['标准编号'] ?? '').trim()
}

function tierLabel(tier: LinkedAnalysis['tier']): string {
  switch (tier) {
    case 'explicit': return '项目链接锁定'
    case 'snapshot': return '标准快照一致'
    case 'method-inferred': return '按允许方法归入'
    default: return ''
  }
}

async function load() {
  projects.value = listRows('project')
  analyses.value = listRows('analysis')
  catalog.value = loadStandardCatalog()
  ctx.value = resolveProjectContext(query.value, projects.value)
}

function chooseProject(project: EntryRow) {
  message.value = ''
  errorMessage.value = ''
  router.push({
    path: '/analysis',
    query: { projectId: String(project.id), sample: String(project['样品编号'] ?? ''), standard: String(project['检测标准'] ?? '') },
  })
}

function backToProject() {
  router.push({ path: '/project', query: { 检测标准: ctx.value.standardCode } })
}

function recheck(item: LinkedAnalysis) {
  // 重新读取目录（演练中可能刚调整过方法清单），只核对、不落状态
  catalog.value = loadStandardCatalog()
  ctx.value = resolveProjectContext(query.value, projects.value)
  const fresh = grouping.value.linked.find((i) => i.row.id === item.row.id) ?? item
  if (fresh.check.allowed) {
    recheckNotes.value[item.row.id] = `重新核对通过：${fresh.check.basis}`
    void patchEntry('analysis', Number(item.row.id), { 方法重新核对结论: `方法 ${fresh.check.methodCode} 仍适用（${fresh.check.basisVersion}）` })
    messageKind.value = 'ok'
    message.value = `分析 #${item.row.id} 的方法 ${fresh.check.methodCode} 在 ${fresh.check.standardCode} 当前依据下仍适用，可以确认。`
    errorMessage.value = ''
  } else {
    recheckNotes.value[item.row.id] = `重新核对未通过：${fresh.check.blockingReason}`
    errorMessage.value = fresh.check.blockingReason ?? '方法适用性核对未通过'
    message.value = ''
  }
}

function confirm(item: LinkedAnalysis) {
  message.value = ''
  errorMessage.value = ''
  catalog.value = loadStandardCatalog()
  ctx.value = resolveProjectContext(query.value, projects.value)
  const plan = planAnalysisConfirmation(item.row, ctx.value, catalog.value)
  if (!plan.ok) {
    errorMessage.value = plan.message
    return
  }
  const result = confirmAnalysisEntry(Number(item.row.id), plan.stamps)
  if (!result.ok) {
    errorMessage.value = result.message
    return
  }
  messageKind.value = 'ok'
  message.value = result.message
  void load()
}

defineExpose({ refresh: load })

watch(query, () => {
  message.value = ''
  errorMessage.value = ''
  recheckNotes.value = {}
  void load()
})

onMounted(load)
</script>
