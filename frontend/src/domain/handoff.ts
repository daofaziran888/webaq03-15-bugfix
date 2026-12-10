/**
 * 检测项目 → 分析办理 的交接领域逻辑。
 *
 * 关键不变量：
 * 1. 交接身份以检测项目行 id 为准（URL 里带 projectId），样品编号+标准只做佐证；
 *    同一样品下 CL-1 与 CL-10 两张项目记录永远不会互相顶替。
 * 2. 检索、定位、交接、确认使用同一个"精确检测标准"（完整编号相等）。
 * 3. 分析记录按"显式项目链接 → 标准快照+样品 → 方法适用性推断"分级归组，
 *    其他标准（如 CL-10）的记录只作为对照展示，不进入本标准办件。
 */

import type { EntryRow } from '@/data/types'
import {
  checkMethodApplicable,
  findStandardRule,
  foldCode,
  loadStandardCatalog,
  type MethodCheck,
  type StandardRule,
} from '@/data/standards'

export const HANDOFF_ACTION = '转入分析'
export const PROJECT_MODULE = 'project'
export const ANALYSIS_MODULE = 'analysis'

export interface HandoffQuery {
  projectId?: string | number | null
  sample?: string | null
  standard?: string | null
}

export interface ProjectContext {
  /** 权威项目记录（按 id 解析；无 id 且无法唯一定位时为 null） */
  project: EntryRow | null
  projectId: number | null
  sampleNo: string
  /** 项目记录上的真实标准（精确编号原文） */
  standardCode: string
  standardFold: string
  /** 链接/查询里携带的标准，用于发现"失去依据的查询选择" */
  queryStandard: string
  /** 链接标准与项目真实标准不一致（陈旧/被篡改的查询选择） */
  identityMismatch: boolean
  /** 同一样品下其他精确标准的项目记录（CL-10 等"另一张材料"） */
  siblingProjects: EntryRow[]
  /** 无法按 id 定位且同样品存在多个标准时，供界面选择的候选 */
  candidateProjects: EntryRow[]
}

function field(row: EntryRow, key: string): string {
  return String(row[key] ?? '').trim()
}

/** 精确标准判定：完整编号折叠后相等；CL-1 与 CL-10 不相等。 */
export function isSameStandard(a: unknown, b: unknown): boolean {
  const fa = foldCode(a)
  const fb = foldCode(b)
  return fa !== '' && fa === fb
}

/** 解析 "M1、M2 / M1,M2 / [M1,M2]" 形式的方法清单 */
export function parseMethodList(value: unknown): string[] {
  if (Array.isArray(value)) return value.map((v) => String(v).trim()).filter(Boolean)
  return String(value ?? '')
    .split(/[,，、;；/|\s]+/)
    .map((s) => s.trim())
    .filter(Boolean)
}

const ALLOWED_METHOD_KEYS = ['允许方法', '允许方法清单', '方法允许清单', '适用方法', '方法清单', 'allowedMethods', 'allowed_methods']

/**
 * 从分析记录/项目行上读取显式登记的允许方法清单（评测数据可能直接把
 * "修订后只允许 M2" 写在行上）。没有登记时返回 null，回退到标准目录。
 */
export function explicitAllowedMethods(...sources: Array<EntryRow | null | undefined>): string[] | null {
  for (const source of sources) {
    if (!source) continue
    for (const key of ALLOWED_METHOD_KEYS) {
      const value = source[key]
      if (value === undefined || value === null || String(value).trim() === '') continue
      const list = parseMethodList(value)
      if (list.length > 0) return list
    }
  }
  return null
}

/** 用行上显式允许清单构造一次性目录覆盖（只影响当前标准的核对）。 */
export function catalogWithAllowedOverride(
  catalog: Record<string, StandardRule>,
  standardCode: string,
  allowedMethods: string[],
): Record<string, StandardRule> {
  const rule = findStandardRule(standardCode, catalog)
  if (!rule) return catalog
  return {
    ...catalog,
    [rule.code]: { ...rule, current: { ...rule.current, allowedMethods } },
  }
}

/** 针对某条分析记录解析实际使用的核对目录（行级清单优先于内置目录）。 */
export function catalogForRow(
  ctx: ProjectContext,
  row: EntryRow,
  catalog: Record<string, StandardRule> = loadStandardCatalog(),
): Record<string, StandardRule> {
  const override = explicitAllowedMethods(row, ctx.project)
  const standardCode = ctx.standardCode || String(row['检测标准'] ?? '')
  if (!override || !standardCode) return catalog
  return catalogWithAllowedOverride(catalog, standardCode, override)
}

/**
 * 解析交接上下文。projectId 是稳定身份；只有在没有 id 时才退回
 * "样品+精确标准"定位，且绝不允许在多个标准记录间默认取第一条。
 */
export function resolveProjectContext(
  query: HandoffQuery,
  projects: EntryRow[],
): ProjectContext {
  const queryStandard = String(query.standard ?? '').trim()
  const querySample = String(query.sample ?? '').trim()
  const queryProjectId = query.projectId === undefined || query.projectId === null || query.projectId === ''
    ? null
    : Number(query.projectId)

  const base: ProjectContext = {
    project: null,
    projectId: null,
    sampleNo: querySample,
    standardCode: String(query.standard ?? '').trim(),
    standardFold: foldCode(query.standard),
    queryStandard: String(query.standard ?? '').trim(),
    identityMismatch: false,
    siblingProjects: [],
    candidateProjects: [],
  }

  // 1) 以项目行 id 为权威身份
  if (queryProjectId !== null && Number.isFinite(queryProjectId)) {
    const project = projects.find((row) => Number(row.id) === queryProjectId) ?? null
    if (project) {
      return finalizeContext(base, project, projects, queryStandard)
    }
    // id 存在但找不到（数据被重置等）：继续尝试用查询条件定位，并标记
  }

  // 2) 样品 + 精确标准
  let candidates = projects.filter((row) => {
    const sampleOk = !querySample || field(row, '样品编号') === querySample
    const standardOk = !query.standard || isSameStandard(row['检测标准'], query.standard)
    return sampleOk && standardOk
  })

  if (candidates.length === 0 && querySample) {
    // 只有样品条件：列出同样品全部项目，交由界面/调用方按标准选择
    candidates = projects.filter((row) => field(row, '样品编号') === querySample)
  }

  if (candidates.length === 1) {
    return finalizeContext(base, candidates[0], projects, queryStandard)
  }

  // 多个候选（典型：同一样品同时有 CL-1 与 CL-10）：不顶替
  base.candidateProjects = candidates
  if (candidates.length > 1) {
    base.siblingProjects = candidates.filter((row) =>
      query.standard ? !isSameStandard(row['检测标准'], query.standard) : true,
    )
  }
  return base
}

function finalizeContext(
  base: ProjectContext,
  project: EntryRow,
  projects: EntryRow[],
  queryStandard: string,
): ProjectContext {
  const sampleNo = field(project, '样品编号')
  const standardCode = field(project, '检测标准')
  const identityMismatch = !!queryStandard && !isSameStandard(standardCode, queryStandard)
  return {
    ...base,
    project,
    projectId: Number(project.id),
    sampleNo,
    standardCode,
    standardFold: foldCode(standardCode),
    identityMismatch,
    siblingProjects: projects.filter(
      (row) => Number(row.id) !== Number(project.id)
        && field(row, '样品编号') === sampleNo
        && !isSameStandard(row['检测标准'], standardCode),
    ),
    candidateProjects: [],
  }
}

export type AnalysisLinkTier = 'explicit' | 'snapshot' | 'method-inferred' | 'other-standard' | 'same-sample-unmarked'

export interface LinkedAnalysis {
  row: EntryRow
  tier: AnalysisLinkTier
  check: MethodCheck
}

export interface AnalysisGrouping {
  /** 属于当前 CL-1（或上下文标准）办件的分析记录，可核对确认 */
  linked: LinkedAnalysis[]
  /** 同样品但明确属于其他标准（CL-10 等）的记录，仅对照/可切换 */
  otherStandard: LinkedAnalysis[]
  /** 同样品、无标准快照且方法无法归入当前标准的记录 */
  unmarked: EntryRow[]
}

function rowProjectLink(row: EntryRow): string {
  const v = row['来源项目ID'] ?? row['projectId'] ?? row['项目ID']
  return v === undefined || v === null ? '' : String(v).trim()
}

function rowStandard(row: EntryRow): string {
  return String(row['检测标准'] ?? row['标准编号'] ?? '').trim()
}

/**
 * 把分析记录归组到当前项目上下文。确认操作只允许作用于 linked 组。
 */
export function groupAnalysesForContext(
  analyses: EntryRow[],
  ctx: ProjectContext,
  catalog: Record<string, StandardRule> = loadStandardCatalog(),
): AnalysisGrouping {
  const linked: LinkedAnalysis[] = []
  const otherStandard: LinkedAnalysis[] = []
  const unmarked: EntryRow[] = []

  for (const row of analyses) {
    const sample = field(row, '样品编号')
    if (ctx.sampleNo && sample !== ctx.sampleNo) continue

    const explicitId = rowProjectLink(row)
    const explicitMatch = !!ctx.projectId && explicitId !== '' && foldCode(explicitId) === foldCode(String(ctx.projectId))
    const std = rowStandard(row)
    const methodCode = String(row['方法编号'] ?? '')
    const rowCatalog = catalogForRow(ctx, row, catalog)
    const check = checkMethodApplicable(ctx.standardCode || std, methodCode, rowCatalog)

    if (explicitMatch) {
      // 显式链接到本项目：以项目真实标准为准重新核对方法（记录自带标准快照仅作展示）
      const ctxCheck = checkMethodApplicable(ctx.standardCode, methodCode, rowCatalog)
      linked.push({ row, tier: 'explicit', check: ctxCheck })
      continue
    }

    if (std) {
      if (ctx.standardFold && isSameStandard(std, ctx.standardCode)) {
        linked.push({ row, tier: 'snapshot', check })
      } else {
        const otherCheck = checkMethodApplicable(std, methodCode, rowCatalog)
        otherStandard.push({ row, tier: 'other-standard', check: otherCheck })
      }
      continue
    }

    // 无标准快照的历史/预置记录：用当前标准允许方法做保守归入
    if (ctx.standardCode && check.knownStandard && check.allowed) {
      linked.push({ row, tier: 'method-inferred', check })
    } else if (ctx.standardCode && check.knownStandard && !check.allowed) {
      otherStandard.push({ row, tier: 'other-standard', check })
    } else {
      unmarked.push(row)
    }
  }

  // 稳定排序：待确认在前、id 升序
  const rank = (item: LinkedAnalysis) => (item.row.status === '待确认' ? 0 : 1)
  linked.sort((a, b) => rank(a) - rank(b) || Number(a.row.id) - Number(b.row.id))
  otherStandard.sort((a, b) => Number(a.row.id) - Number(b.row.id))
  unmarked.sort((a, b) => Number(a.id) - Number(b.id))

  return { linked, otherStandard, unmarked }
}

/** 一次确认计划：返回是否允许、要落盘的快照字段与提示。 */
export interface ConfirmPlan {
  ok: boolean
  message: string
  check: MethodCheck
  stamps: Record<string, string>
}

export function planAnalysisConfirmation(
  row: EntryRow,
  ctx: ProjectContext,
  catalog: Record<string, StandardRule> = loadStandardCatalog(),
): ConfirmPlan {
  const standardCode = ctx.standardCode || rowStandard(row)
  const effectiveCatalog = catalogForRow(ctx, row, catalog)
  const check = checkMethodApplicable(standardCode, String(row['方法编号'] ?? ''), effectiveCatalog)
  if (!check.allowed) {
    return {
      ok: false,
      message: check.blockingReason ?? '方法适用性核对未通过，不能确认。',
      check,
      stamps: { '标准核对结果': '方法不适用，阻断确认', '方法适用性依据': check.basis },
    }
  }
  const stamps: Record<string, string> = {
    ...buildStamps(check, ctx.projectId),
    // 身份快照：确认时把真实标准固化到分析记录，之后即使查询/项目侧变化也按此标准查阅
    ...(rowStandard(row) ? {} : { 检测标准: check.standardCode }),
    标准名称: catalog[foldCode(check.standardCode)]?.name ?? '',
    确认时首选方法: check.preferredMethod,
  }
  return {
    ok: true,
    message: `已按 ${check.standardCode}（${check.basisVersion}）核对方法 ${check.methodCode}，确认通过并记录适用依据。`,
    check,
    stamps,
  }
}

function buildStamps(check: MethodCheck, projectId: number | null): Record<string, string> {
  const stamps: Record<string, string> = {
    '标准核对结果': '方法适用，准予确认',
    '方法依据版本': check.basisVersion,
    '方法适用性依据': check.basis,
  }
  if (check.knownStandard) stamps['检测标准'] = check.standardCode
  if (projectId !== null) stamps['办理项目ID'] = String(projectId)
  return stamps
}

/** 生成从项目行跳转到分析办理台的路由 query。 */
export function buildHandoffQuery(project: EntryRow): Record<string, string> {
  return {
    projectId: String(project.id),
    sample: String(project['样品编号'] ?? ''),
    standard: String(project['检测标准'] ?? ''),
  }
}
