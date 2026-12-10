// @ts-nocheck
/**
 * CL-1 / CL-10 精确标准交接与 M1/M2 方法适用性的领域断言。
 */
import { describe, it, expect, beforeEach } from 'vitest'
import { filterRows, confirmAnalysisEntry } from '@/api/local-service'
import { listRows, saveRows } from '@/data/local-store'
import {
  STANDARDS_STORAGE_KEY,
  checkMethodApplicable,
  loadStandardCatalog,
  applyCatalogOverride,
} from '@/data/standards'
import {
  resolveProjectContext,
  groupAnalysesForContext,
  planAnalysisConfirmation,
  isSameStandard,
} from './handoff'

function row(over: Record<string, unknown> & { id: number }): any {
  return { status: '已确认', pending: false, abnormal: false, ...over }
}

const SAMPLE = 'S-CL-1-CASE'

const projects = [
  // 298 笔填充数据，模拟 300 笔长列表
  ...Array.from({ length: 298 }, (_, i) =>
    row({ id: i + 1, '样品编号': `FILL-${i + 1}`, '检测指标': `指标${i + 1}`, '检测标准': 'CL-9' })),
  row({ id: 299, status: '待确认', '样品编号': SAMPLE, '检测指标': 'COD', '检测标准': 'CL-10', '登记编号': 'PROJ-CL10' }),
  row({ id: 300, status: '已确认', '样品编号': SAMPLE, '检测指标': 'COD', '检测标准': 'CL-1', '登记编号': 'PROJ-CL1' }),
]

const analyses = [
  row({ id: 101, status: '待确认', '样品编号': SAMPLE, '检测值': '12.6', '方法编号': 'M1', '检测标准': 'CL-1', '登记编号': 'AN-CL1-M1' }),
  row({ id: 102, status: '待确认', '样品编号': SAMPLE, '检测值': '33.1', '方法编号': 'M10', '检测标准': 'CL-10', '登记编号': 'AN-CL10' }),
  row({ id: 103, status: '已确认', '样品编号': SAMPLE, '检测值': '11.9', '方法编号': 'M1', '检测标准': 'CL-1', '登记编号': 'AN-CL1-DONE' }),
]

beforeEach(() => {
  localStorage.clear()
  saveRows('project', projects)
  saveRows('analysis', analyses)
})

describe('精确标准检索', () => {
  it('CL-1 整值匹配不会带出 CL-10', () => {
    const matched = filterRows(projects, { 检测标准: 'CL-1' })
    expect(matched.map((r) => r.id)).toEqual([300])
    expect(matched.every((r) => r['检测标准'] === 'CL-1')).toBe(true)
  })

  it('带空白/大小写折叠后仍是精确相等，且 CL-1 ≠ CL-10', () => {
    expect(isSameStandard(' cl-1 ', 'CL-1')).toBe(true)
    expect(isSameStandard('CL-1', 'CL-10')).toBe(false)
    expect(isSameStandard('CL-10', 'CL-1')).toBe(false)
    const matched = filterRows(projects, { 检测标准: ' cl-1 ' })
    expect(matched.map((r) => r.id)).toEqual([300])
  })

  it('其他自由文本字段仍保持包含检索', () => {
    const matched = filterRows(projects, { 样品编号: 'FILL-1' })
    expect(matched.length).toBeGreaterThan(1)
  })
})

describe('项目→分析上下文身份', () => {
  it('按 projectId 解析始终锁定 CL-1 项目，不被同一样品的 CL-10 顶替', () => {
    const ctx = resolveProjectContext({ projectId: 300 }, projects)
    expect(ctx.projectId).toBe(300)
    expect(ctx.standardCode).toBe('CL-1')
    expect(ctx.sampleNo).toBe(SAMPLE)
    expect(ctx.siblingProjects.map((p) => p.id)).toEqual([299])
  })

  it('链接标准与项目真实标准冲突时标记 mismatch，但仍以项目 id 为准', () => {
    const ctx = resolveProjectContext({ projectId: 300, standard: 'CL-10', sample: SAMPLE }, projects)
    expect(ctx.projectId).toBe(300)
    expect(ctx.standardCode).toBe('CL-1')
    expect(ctx.identityMismatch).toBe(true)
  })

  it('只有样品条件且存在两个标准时不默认选择，返回候选', () => {
    const ctx = resolveProjectContext({ sample: SAMPLE }, projects)
    expect(ctx.project).toBeNull()
    expect(ctx.candidateProjects.map((p) => p.id).sort()).toEqual([299, 300])
  })
})

describe('分析记录按标准归组', () => {
  it('CL-1 上下文只把 CL-1/M1 记录放入 linked，CL-10 记录进入 otherStandard', () => {
    const ctx = resolveProjectContext({ projectId: 300 }, projects)
    const grouping = groupAnalysesForContext(analyses, ctx)
    expect(grouping.linked.map((a) => a.row.id).sort()).toEqual([101, 103])
    expect(grouping.otherStandard.map((a) => a.row.id)).toEqual([102])
    expect(grouping.linked.every((a) => a.check.allowed)).toBe(true)
  })

  it('CL-10 上下文归组到 CL-10 记录', () => {
    const ctx = resolveProjectContext({ projectId: 299 }, projects)
    const grouping = groupAnalysesForContext(analyses, ctx)
    expect(grouping.linked.map((a) => a.row.id)).toEqual([102])
    expect(grouping.otherStandard.map((a) => a.row.id)).toEqual([101, 103])
  })
})

describe('M1/M2 方法适用与确认', () => {
  it('首选已从 M1 改为 M2 时，M1 仍在 CL-1 允许清单内，核对通过并给出依据', () => {
    const check = checkMethodApplicable('CL-1', 'M1', loadStandardCatalog())
    expect(check.allowed).toBe(true)
    expect(check.preferredMethod).toBe('M2')
    expect(check.allowedMethods).toEqual(['M1', 'M2'])
    expect(check.basis).toContain('M1')
  })

  it('确认计划为 M1 记录固化 CL-1 标准与依据，且不改写方法编号', () => {
    const ctx = resolveProjectContext({ projectId: 300 }, projects)
    const pending = analyses.find((a) => a.id === 101)
    const plan = planAnalysisConfirmation(pending, ctx)
    expect(plan.ok).toBe(true)
    expect(plan.stamps['检测标准']).toBe('CL-1')
    expect(plan.stamps['方法依据版本']).toBe('CL-1-V2026.2')
    const result = confirmAnalysisEntry(101, plan.stamps)
    expect(result.ok).toBe(true)
    const confirmed = listRows('analysis').find((a) => a.id === 101)
    expect(confirmed.status).toBe('已确认')
    expect(confirmed['方法编号']).toBe('M1')
    expect(confirmed['检测标准']).toBe('CL-1')
    expect(confirmed['方法适用性依据']).toContain('M1')
  })

  it('标准修订后不再允许 M1 时计划阻断，调用方不得确认，记录保持待确认且方法仍为 M1', () => {
    const override = {
      'CL-1': {
        code: 'CL-1',
        currentVersion: 'CL-1-V2027.1',
        current: { version: 'CL-1-V2027.1', preferredMethod: 'M2', allowedMethods: ['M2'], note: 'M1 已停用' },
        history: [],
      },
    }
    localStorage.setItem(STANDARDS_STORAGE_KEY, JSON.stringify(override))
    const catalog = loadStandardCatalog()
    const check = checkMethodApplicable('CL-1', 'M1', catalog)
    expect(check.allowed).toBe(false)
    expect(check.blockingReason).toContain('M1')
    expect(check.blockingReason).toContain('M2')

    const ctx = resolveProjectContext({ projectId: 300 }, projects)
    const plan = planAnalysisConfirmation(analyses.find((a) => a.id === 101), ctx, catalog)
    expect(plan.ok).toBe(false)

    // 视图层契约：plan.ok 为 false 时不调用 confirmAnalysisEntry
    const stillPending = listRows('analysis').find((a) => a.id === 101)
    expect(stillPending.status).toBe('待确认')
    expect(stillPending['方法编号']).toBe('M1')
  })

  it('覆盖目录合并函数能按精确编号替换允许清单且不影响 CL-10', () => {
    const catalog = applyCatalogOverride(loadStandardCatalog(), JSON.stringify({
      catalog: { 'CL-1': { current: { version: 'X', preferredMethod: 'M2', allowedMethods: ['M2'] } } },
    }))
    expect(catalog['CL-1'].current.allowedMethods).toEqual(['M2'])
    expect(catalog['CL-10'].code).toBe('CL-10')
  })

  it('项目行上显式登记"只允许 M2"时，即使内置目录允许 M1 也阻断 M1 确认', () => {
    const strictProjects = projects.map((p) => (p.id === 300 ? { ...p, 允许方法: 'M2' } : p))
    saveRows('project', strictProjects)
    const ctx = resolveProjectContext({ projectId: 300 }, listRows('project'))
    const plan = planAnalysisConfirmation(analyses.find((a) => a.id === 101), ctx)
    expect(plan.ok).toBe(false)
    expect(plan.message).toContain('M1')
    const grouping = groupAnalysesForContext(analyses, ctx)
    const linked101 = grouping.linked.find((i) => i.row.id === 101)
    expect(linked101?.check.allowed).toBe(false)
  })
})
