<template>
  <section class="page" :data-module="meta.key">
    <header class="page-head">
      <div>
        <h2>{{ meta.name }}</h2>
        <p class="page-desc">{{ meta.desc }}</p>
      </div>
      <div class="page-actions">
        <button class="btn primary" data-testid="open-create" type="button" @click="openCreate">
          登记{{ meta.entity }}
        </button>
        <button class="btn" data-testid="export" type="button" @click="exportRows">
          导出{{ meta.name }}清单
        </button>
      </div>
    </header>

    <!-- 检测项目 → 分析办理 的上下文工作台（仅分析模块且带项目交接上下文时出现） -->
    <AnalysisContextDesk ref="deskRef" v-if="meta.key === 'analysis' && handoffActive" />

    <div class="stat-row">
      <article v-for="item in stats" :key="item.label" class="stat-card">
        <span class="stat-label">{{ item.label }}</span>
        <strong class="stat-value">{{ item.value }}</strong>
      </article>
    </div>

    <p class="status-legend">
      <span v-for="item in statusSummary" :key="item.status" class="legend-item">
        {{ item.status }}：{{ item.count }}
      </span>
    </p>

    <form class="filter-bar" @submit.prevent="submitQuery">
      <label v-for="field in filterFields" :key="field" class="filter-item">
        <span>{{ field }}</span>
        <input v-model="filters[field]" :data-testid="`filter-${field}`" :placeholder="`按${field}检索`" />
      </label>
      <label v-if="meta.key === 'project'" class="filter-item exact-standard-item">
        <span>精确标准筛选（CL-1 不含 CL-10）</span>
        <select
          v-model="filters['检测标准']"
          class="exact-standard-select"
          data-testid="standard-exact-select"
          @change="submitQuery"
        >
          <option value="">全部标准</option>
          <option v-for="code in standardOptions" :key="code" :value="code">{{ code }}</option>
        </select>
      </label>
      <button class="btn" data-testid="query" type="submit">查询</button>
      <button class="btn ghost" data-testid="reset" type="button" @click="resetFilters">重置条件</button>
    </form>

    <p v-if="contextHint" class="context-hint" data-testid="context-hint">{{ contextHint }}</p>

    <div class="table-scroll"><table class="data-table">
      <thead>
        <tr>
          <th v-for="column in meta.fields" :key="column">{{ column }}</th>
          <th>当前状态</th>
          <th>可执行动作</th>
          <th v-if="meta.key === 'project'" class="handoff-col">办理</th>
        </tr>
      </thead>
      <tbody>
        <tr v-for="row in rows" :key="String(row.id)" :data-testid="`row-${row.id}`" :data-status="String(row.status)">
          <td v-for="column in meta.fields" :key="column">{{ row[column] ?? '—' }}</td>
          <td>{{ row.status }}</td>
          <td class="row-actions">
            <button
              v-for="action in meta.actions"
              :key="action"
              class="link"
              type="button"
              :data-testid="`action-${row.id}-${action}`"
              @click="runAction(action, row)"
            >
              {{ action }}
            </button>
          </td>
          <td v-if="meta.key === 'project'" class="handoff-cell">
            <button
              class="btn primary handoff-btn"
              type="button"
              :data-testid="`action-${row.id}-转入分析`"
              data-handoff="project-to-analysis"
              @click="goToAnalysis(row)"
            >
              转入分析
            </button>
          </td>
        </tr>
        <tr v-if="!rows.length">
          <td :colspan="meta.fields.length + (meta.key === 'project' ? 3 : 2)" class="empty-state">
            暂无{{ meta.name }}数据，可先登记{{ meta.entity }}
          </td>
        </tr>
      </tbody>
    </table></div>

    <div v-if="showCreate" class="modal-backdrop" data-testid="create-modal">
      <form class="modal" @submit.prevent="submitCreate">
        <h3>登记{{ meta.entity }}</h3>
        <label v-for="field in meta.fields" :key="field" class="create-field">
          <span>{{ field }}</span>
          <input v-model="createValues[field]" :data-testid="`create-${field}`" :required="meta.fields.slice(0, 3).includes(field)" />
        </label>
        <div class="page-actions">
          <button class="btn" type="button" @click="showCreate = false">取消</button>
          <button class="btn primary" data-testid="submit-create" type="submit" :disabled="creating">
            {{ creating ? '提交中…' : '确认登记' }}
          </button>
        </div>
      </form>
    </div>

    <footer class="page-foot">
      <span>共 {{ total }} 条{{ meta.name }}记录</span>
      <span v-if="errorMessage" class="error-text">{{ errorMessage }}</span>
    </footer>

    <!-- 跨模块数据流面板 -->
    <section class="cross-panel" data-testid="cross-panel">
      <header class="cross-panel-head">
        <h3>跨模块数据流分析</h3>
        <div class="cross-actions">
          <button class="btn primary" data-testid="cross-run-all" @click="runAllCrossChecks">
            执行全部检查
          </button>
          <button
            class="btn"
            data-testid="cross-apply-mark"
            :disabled="!crossResult || !crossResult.hasFailed"
            @click="applyCrossMark"
          >
            标记受影响记录
          </button>
          <button class="btn ghost" data-testid="cross-clear" @click="clearCrossResult">
            清除结果
          </button>
        </div>
      </header>

      <div class="cross-check-list">
        <button
          v-for="action in crossActions"
          :key="action.label"
          class="link cross-check-btn"
          data-testid="cross-action-btn"
          @click="runSingleCrossCheck(action)"
        >
          {{ action.label }}
        </button>
      </div>

      <div v-if="crossResult" class="cross-result-area">
        <div class="cross-result-head">
          <span v-if="crossResult.hasFailed" class="cross-status-badge failed">
            异常：{{ crossResult.checks.filter(c => !c.ok).length }} 项
          </span>
          <span v-else class="cross-status-badge ok">全部通过</span>
          <span class="cross-mark-summary" v-if="crossMarkResult.marked > 0">
            已标记 {{ crossMarkResult.marked }} 条受影响的记录
          </span>
        </div>

        <div class="cross-module-grid">
          <article
            v-for="(info, modKey) in crossResult.moduleSummary"
            :key="modKey"
            class="cross-module-card"
            :class="{ 'has-fail': info.failed > 0 }"
          >
            <span class="cross-module-key">{{ modKey }}</span>
            <span class="cross-module-stat">{{ info.failed }}/{{ info.total }} 项异常</span>
          </article>
        </div>

        <div v-if="crossResult.checks.length" class="cross-check-detail-list">
          <article
            v-for="check in crossResult.checks"
            :key="check.id"
            class="cross-check-item"
            :class="{ 'check-fail': !check.ok, 'check-pass': check.ok }"
          >
            <header class="check-item-head">
              <span class="check-type-badge" :class="check.type">{{ check.type }}</span>
              <span class="check-trigger">{{ check.triggerModule }} → {{ check.targetModule }}</span>
              <span class="check-status">{{ check.ok ? '通过' : '异常' }}</span>
            </header>
            <p class="check-summary">{{ check.summary }}</p>
            <p class="check-detail" v-if="!check.ok">{{ check.detail }}</p>
            <p class="check-meta" v-if="check.affectedRowIds.length">
              影响 {{ check.affectedRowIds.length }} 条 {{ check.targetModule }} 记录
            </p>
          </article>
        </div>
      </div>
    </section>
  </section>
</template>

<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'

import {
  confirmAnalysisEntry,
  createEntry,
  downloadEntries,
  listEntries,
  moduleMeta,
  patchEntry,
  runAction as applyAction,
} from '@/api/local-service'
import { listRows } from '@/data/local-store'
import type { EntryRow } from '@/data/types'
import { loadStandardCatalog } from '@/data/standards'
import AnalysisContextDesk from '@/components/AnalysisContextDesk.vue'
import {
  buildHandoffQuery,
  planAnalysisConfirmation,
  resolveProjectContext,
  type HandoffQuery,
  type ProjectContext,
} from '@/domain/handoff'
import {
  type CrossFlowAction,
  type CrossFlowResult,
  applyCrossModuleMark,
  getCrossFlowActions,
  runAllChecks,
} from '@/domain/cross-module'

const props = defineProps<{ moduleKey: string; projectId?: string }>()
const route = useRoute()
const router = useRouter()
const meta = moduleMeta(props.moduleKey)
const rows = ref<EntryRow[]>([])
const total = ref(0)
const errorMessage = ref('')
const filters = ref<Record<string, string>>({})
const filterFields = meta.fields.slice(0, 3)
const showCreate = ref(false)
const creating = ref(false)
const createValues = ref<Record<string, string>>({})
const deskRef = ref<InstanceType<typeof AnalysisContextDesk> | null>(null)

// 检测项目页的精确标准下拉选项（来自全部项目，不受当前筛选影响）
const standardOptions = ref<string[]>([])

// 分析办理上下文（按项目 id 锁定的真实标准）
const handoffQuery = computed<HandoffQuery>(() => ({
  projectId: (route.query.projectId as string | undefined) ?? props.projectId,
  sample: (route.query.sample as string | undefined) ?? undefined,
  standard: (route.query.standard as string | undefined) ?? undefined,
}))
const handoffActive = computed(
  () => meta.key === 'analysis'
    && Boolean(handoffQuery.value.projectId || handoffQuery.value.sample || handoffQuery.value.standard),
)
const analysisCtx = ref<ProjectContext | null>(null)
const contextHint = computed(() => {
  if (meta.key !== 'analysis' || !handoffActive.value) return ''
  const ctx = analysisCtx.value
  if (!ctx?.project) return '已按交接条件筛选同样品分析记录；若存在多个标准请在上方办理依据中选择。'
  return `正在办理项目 #${ctx.projectId} 的 ${ctx.standardCode} 标准（样品 ${ctx.sampleNo}），列表已锁定该样品。`
})

const stats = computed(() => [
  { label: meta.metrics[0], value: total.value },
  { label: meta.metrics[1], value: rows.value.filter((row) => row.status === meta.statuses[1]).length },
  {
    label: meta.metrics[2],
    value: rows.value.filter((row) => row.status === (meta.statuses.includes('已确认') ? '已确认' : meta.statuses[meta.statuses.length - 1])).length,
  },
])
const statusSummary = computed(() =>
  meta.statuses.map((status) => ({
    status,
    count: rows.value.filter((row) => String(row.status) === status).length,
  })),
)

// 跨模块数据流
const crossActions = ref<CrossFlowAction[]>(getCrossFlowActions())
const crossResult = ref<CrossFlowResult | null>(null)
const crossMarkResult = ref<{ marked: number; byModule: Record<string, number> }>({ marked: 0, byModule: {} })

function runAllCrossChecks() {
  crossMarkResult.value = { marked: 0, byModule: {} }
  crossResult.value = runAllChecks()
}

function runSingleCrossCheck(action: CrossFlowAction) {
  crossMarkResult.value = { marked: 0, byModule: {} }
  crossResult.value = action.execute()
}

function clearCrossResult() {
  crossResult.value = null
  crossMarkResult.value = { marked: 0, byModule: {} }
}

function applyCrossMark() {
  if (!crossResult.value) return
  crossMarkResult.value = applyCrossModuleMark(crossResult.value)
  void reload()
}

/** 用路由 query 初始化筛选：浏览器返回项目页时恢复刚才的 CL-1 精确检索 */
function initFiltersFromRoute() {
  for (const field of filterFields) {
    const value = route.query[field]
    if (typeof value === 'string' && value.trim() !== '') {
      filters.value[field] = value
    }
  }
  // 分析交接链接用的是 sample 别名，落到「样品编号」筛选上，不再丢掉选中样品
  if (meta.key === 'analysis' && !filters.value['样品编号']) {
    const sample = route.query.sample
    if (typeof sample === 'string' && sample.trim() !== '') {
      filters.value['样品编号'] = sample
    }
  }
}

function syncFiltersToRoute() {
  if (meta.key !== 'project') return
  const query: Record<string, string> = {}
  for (const field of filterFields) {
    const value = filters.value[field] ?? ''
    if (value.trim() !== '') query[field] = value.trim()
  }
  void router.replace({ path: '/project', query })
}

function refreshStandardOptions() {
  if (meta.key !== 'project') return
  const codes = new Set<string>()
  for (const row of listRows('project')) {
    const code = String(row['检测标准'] ?? '').trim()
    if (code) codes.add(code)
  }
  standardOptions.value = [...codes].sort((a, b) => a.localeCompare(b, 'zh-Hans-CN'))
}

async function refreshAnalysisContext() {
  if (meta.key !== 'analysis') return
  loadStandardCatalog()
  analysisCtx.value = resolveProjectContext(handoffQuery.value, listRows('project'))
}

async function submitQuery() {
  syncFiltersToRoute()
  await reload()
}

function resetFilters() {
  filters.value = {}
  if (meta.key === 'project') void router.replace({ path: '/project', query: {} })
  void reload()
}

async function exportRows() {
  errorMessage.value = ''
  try {
    await downloadEntries(meta.key, filters.value)
  } catch (error) {
    errorMessage.value = error instanceof Error ? error.message : '导出失败'
  }
}

function openCreate() {
  createValues.value = Object.fromEntries(meta.fields.map((field) => [field, '']))
  // 从项目交接进入分析时，登记表单直接带上选中样品，避免再丢一次
  if (meta.key === 'analysis' && analysisCtx.value?.sampleNo) {
    createValues.value['样品编号'] = analysisCtx.value.sampleNo
  }
  errorMessage.value = ''
  showCreate.value = true
}

async function submitCreate() {
  creating.value = true
  errorMessage.value = ''
  try {
    const result = await createEntry(meta.key, createValues.value)
    if (!result.ok) throw new Error(result.message)
    // 交接上下文里新建的分析记录，立即绑定项目 id 与真实标准快照
    if (meta.key === 'analysis' && analysisCtx.value?.project && result.id) {
      const ctx = analysisCtx.value
      patchEntry('analysis', result.id, {
        来源项目ID: String(ctx.projectId),
        检测标准: ctx.standardCode,
        办理项目ID: String(ctx.projectId ?? ''),
      })
      deskRef.value?.refresh()
    }
    if (meta.key === 'project') refreshStandardOptions()
    showCreate.value = false
    await reload()
  } catch (error) {
    errorMessage.value = error instanceof Error ? error.message : '登记失败'
  } finally {
    creating.value = false
  }
}

/** 从某个检测项目行实际转入分析办理台，身份用项目 id 锁定 */
function goToAnalysis(row: EntryRow) {
  errorMessage.value = ''
  void router.push({ path: '/analysis', query: buildHandoffQuery(row) })
}

/** 项目员点「设定项目」：先落定项目状态，再带着同一项目身份转入分析 */
async function setProjectAndHandoff(row: EntryRow) {
  errorMessage.value = ''
  try {
    const result = await applyAction(meta.key, Number(row.id), '设定项目')
    if (!result.ok) throw new Error(result.message)
    goToAnalysis(row)
  } catch (error) {
    errorMessage.value = error instanceof Error ? error.message : '设定项目失败'
  }
}

/** 分析模块行内动作：带交接上下文时，确认类动作先做标准/方法核对 */
async function runAnalysisRowAction(action: string, row: EntryRow) {
  const ctx = analysisCtx.value
  if (ctx?.project && (action === '提交分析' || action === '提交确认')) {
    const plan = planAnalysisConfirmation(row, ctx)
    if (!plan.ok) {
      errorMessage.value = plan.message
      return
    }
    if (action === '提交分析') {
      const result = confirmAnalysisEntry(Number(row.id), plan.stamps)
      if (!result.ok) {
        errorMessage.value = result.message
        return
      }
      deskRef.value?.refresh()
      await reload()
      return
    }
    // 「提交确认」进入待确认队列：核对通过才流转，并留存核对依据
    const result = await applyAction(meta.key, Number(row.id), action)
    if (!result.ok) {
      errorMessage.value = result.message
      return
    }
    patchEntry('analysis', Number(row.id), plan.stamps)
    deskRef.value?.refresh()
    await reload()
    return
  }
  const result = await applyAction(meta.key, Number(row.id), action)
  if (!result.ok) throw new Error(result.message)
  await reload()
}

async function runAction(action: string, row: EntryRow) {
  errorMessage.value = ''
  try {
    if (meta.key === 'project' && action === '设定项目') {
      await setProjectAndHandoff(row)
      return
    }
    if (meta.key === 'analysis') {
      await runAnalysisRowAction(action, row)
      return
    }
    const result = await applyAction(meta.key, Number(row.id), action)
    if (!result.ok) throw new Error(result.message)
    await reload()
  } catch (error) {
    errorMessage.value = error instanceof Error ? error.message : '操作失败'
  }
}

let requestNumber = 0
async function reload() {
  const current = ++requestNumber
  errorMessage.value = ''
  try {
    const payload = await listEntries(meta.key, filters.value)
    if (current !== requestNumber) return
    rows.value = payload.items
    total.value = payload.total
  } catch (error) {
    if (current === requestNumber) errorMessage.value = error instanceof Error ? error.message : '业务列表读取失败'
  }
}

watch(handoffQuery, async () => {
  if (meta.key !== 'analysis') return
  await refreshAnalysisContext()
  const sample = analysisCtx.value?.sampleNo || handoffQuery.value.sample || ''
  if (sample) filters.value['样品编号'] = sample
  await reload()
})

onMounted(async () => {
  initFiltersFromRoute()
  refreshStandardOptions()
  await refreshAnalysisContext()
  await reload()
})
</script>
