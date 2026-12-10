/**
 * 检测标准与分析方法的适用目录（跨模块办理的"依据"）。
 *
 * 业务约束：
 * - 标准编号是精确身份：CL-1 与 CL-10 即使只多一个数字，也是两张不同材料的标准，
 *   检索、定位、交接、确认全程都必须按完整编号匹配，不能做前缀/包含推断。
 * - 每个标准的每个版本登记"明确允许的方法清单"和"当前首选方法"。
 * - 办理期间首选方法可能从 M1 变更为 M2；只要实测方法仍在当前允许清单内，
 *   就可以按实测方法确认，并把当时适用的依据快照记录在分析记录上。
 * - 若修订后已不允许某方法，原实测结果不得改用其他方法（如 M2）的名义确认。
 *
 * 目录可被浏览器本地覆盖（评测/演练用）：
 *   localStorage['lab-analysis-desk:standards'] = JSON.stringify(override)
 * 也支持写在 lab-analysis-desk:entries 负载里的 standards / standardCatalog 字段。
 */

export interface StandardVersionRule {
  /** 依据版本号，确认时快照到分析记录 */
  version: string
  /** 该版本下的首选分析方法 */
  preferredMethod: string
  /** 该版本明确允许的全部方法（精确方法编号） */
  allowedMethods: string[]
  /** 版本说明 */
  note?: string
}

export interface StandardRule {
  /** 精确标准编号，如 CL-1 */
  code: string
  /** 标准名称 */
  name: string
  /** 适用材料/对象，用于说明 CL-1 与 CL-10 是两张不同材料 */
  material: string
  /** 当前生效版本号 */
  currentVersion: string
  /** 当前生效规则 */
  current: StandardVersionRule
  /** 历史版本（含办理期间发生的首选方法变更），按时间从旧到新 */
  history: StandardVersionRule[]
}

export const STANDARDS_STORAGE_KEY = 'lab-analysis-desk:standards'
export const ENTRIES_STORAGE_KEY = 'lab-analysis-desk:entries'

/** 内置标准目录：CL-1 在办理期间首选方法由 M1 变为 M2，但 M1、M2 始终都被允许。 */
export const STANDARD_CATALOG: Record<string, StandardRule> = {
  'CL-1': {
    code: 'CL-1',
    name: 'CL-1 检测标准（同一材料的现行依据）',
    material: 'CL-1 适用材料（项目员按样品实际材料受理）',
    currentVersion: 'CL-1-V2026.2',
    current: {
      version: 'CL-1-V2026.2',
      preferredMethod: 'M2',
      allowedMethods: ['M1', 'M2'],
      note: '2026 年修订：首选分析方法由 M1 调整为 M2；M1 仍在标准明确允许的方法清单内。',
    },
    history: [
      {
        version: 'CL-1-V2025.1',
        preferredMethod: 'M1',
        allowedMethods: ['M1', 'M2'],
        note: '项目员选中检测项目时适用的版本，当时首选方法为 M1。',
      },
      {
        version: 'CL-1-V2026.2',
        preferredMethod: 'M2',
        allowedMethods: ['M1', 'M2'],
        note: '交到分析员办理时已生效的版本，首选方法变更为 M2。',
      },
    ],
  },
  'CL-10': {
    code: 'CL-10',
    name: 'CL-10 检测标准（另一张材料的依据）',
    material: 'CL-10 适用的另一张材料，与 CL-1 不是同一受理对象',
    currentVersion: 'CL-10-V2026.1',
    current: {
      version: 'CL-10-V2026.1',
      preferredMethod: 'M10',
      allowedMethods: ['M10', 'M11'],
      note: 'CL-10 是独立标准，不能用 CL-1 的方法依据受理。',
    },
    history: [
      {
        version: 'CL-10-V2025.4',
        preferredMethod: 'M10',
        allowedMethods: ['M10', 'M11'],
      },
    ],
  },
}

/**
 * 标准/方法编号的比较折叠：仅做 NFKC、去空白、大写与 trim，
 * 绝不做前缀截断或包含匹配——'CL-1' 折叠后仍然不等于 'CL-10'。
 */
export function foldCode(value: unknown): string {
  return String(value ?? '')
    .normalize('NFKC')
    .trim()
    .toUpperCase()
    .replace(/\s+/g, '')
}

export function findStandardRule(
  code: string | undefined | null,
  catalog: Record<string, StandardRule> = STANDARD_CATALOG,
): StandardRule | undefined {
  const folded = foldCode(code)
  if (!folded) return undefined
  if (catalog[folded]) return catalog[folded]
  return Object.values(catalog).find((rule) => foldCode(rule.code) === folded)
}

type OverrideMap = Record<string, Partial<StandardRule> | StandardRule>

function isRule(value: unknown): value is StandardRule {
  return !!value && typeof value === 'object' && 'code' in value && 'current' in value
}

/** 把外部覆盖合并进内置目录（按精确编号）。 */
export function applyCatalogOverride(
  base: Record<string, StandardRule>,
  raw: string | null | undefined,
): Record<string, StandardRule> {
  if (!raw) return base
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    return base
  }
  const map: OverrideMap = {}
  const collect = (node: unknown) => {
    if (!node || typeof node !== 'object') return
    if (Array.isArray(node)) {
      for (const item of node) {
        if (isRule(item)) map[foldCode(item.code)] = item
      }
      return
    }
    const obj = node as Record<string, unknown>
    // 形如 { catalog: { 'CL-1': rule } } 或 { standards: [...] }
    if (obj.catalog && typeof obj.catalog === 'object') collect(obj.catalog)
    if (obj.standards && typeof obj.standards === 'object') collect(obj.standards)
    for (const [key, value] of Object.entries(obj)) {
      if (key === 'catalog' || key === 'standards' || key === 'standardCatalog') continue
      if (isRule(value)) map[foldCode(value.code)] = value
      else if (value && typeof value === 'object' && ('current' in value || 'currentVersion' in value)) {
        map[foldCode(key)] = value as Partial<StandardRule>
      }
    }
  }
  collect(parsed)

  const merged = { ...base }
  for (const [key, override] of Object.entries(map)) {
    const existing = merged[key] ?? merged[foldCode(override.code ?? key)]
    if (!existing) {
      if (isRule(override)) merged[key] = override
      continue
    }
    const current = (override as Partial<StandardRule>).current
    merged[key] = {
      ...existing,
      ...(override as Partial<StandardRule>),
      code: existing.code,
      currentVersion: (override as Partial<StandardRule>).currentVersion ?? existing.currentVersion,
      current: current
        ? { ...existing.current, ...current }
        : existing.current,
      history: (override as Partial<StandardRule>).history ?? existing.history,
    }
  }
  return merged
}

/** 读取当前生效目录：内置目录 + localStorage 覆盖（两个可能的注入位置）。 */
export function loadStandardCatalog(): Record<string, StandardRule> {
  if (typeof window === 'undefined' || !window.localStorage) {
    return STANDARD_CATALOG
  }
  let catalog = applyCatalogOverride(STANDARD_CATALOG, window.localStorage.getItem(STANDARDS_STORAGE_KEY))
  try {
    const entriesRaw = window.localStorage.getItem(ENTRIES_STORAGE_KEY)
    if (entriesRaw) {
      const entries = JSON.parse(entriesRaw) as Record<string, unknown>
      const embedded = entries?.standards ?? entries?.standardCatalog ?? entries?.methodCatalog
      if (embedded) catalog = applyCatalogOverride(catalog, JSON.stringify(embedded))
    }
  } catch {
    // 覆盖数据损坏时退回内置目录，不阻断办理
  }
  return catalog
}

export interface MethodCheck {
  standardCode: string
  methodCode: string
  knownStandard: boolean
  allowed: boolean
  /** 判定所依据的版本 */
  basisVersion: string
  preferredMethod: string
  allowedMethods: string[]
  /** 给分析员/审计看的依据说明 */
  basis: string
  /** 不允许时的阻断原因（允许时为空） */
  blockingReason?: string
}

/**
 * 核对某条分析记录的方法在其真实检测标准下是否仍可用于确认。
 * 只按"当前生效版本的允许清单"判定；任何情况下都不会把 M1 改写成 M2。
 */
export function checkMethodApplicable(
  standardCode: string | undefined | null,
  methodCode: string | undefined | null,
  catalog: Record<string, StandardRule> = loadStandardCatalog(),
): MethodCheck {
  const std = findStandardRule(standardCode, catalog)
  const method = String(methodCode ?? '').trim()
  const code = String(standardCode ?? '').trim()

  if (!std) {
    return {
      standardCode: code,
      methodCode: method,
      knownStandard: false,
      allowed: true,
      basisVersion: '',
      preferredMethod: '',
      allowedMethods: [],
      basis: code
        ? `标准 ${code} 未登记方法目录，按分析记录原方法「${method || '（空）'}」人工核对`
        : `未关联检测标准，按分析记录原方法「${method || '（空）'}」核对`,
    }
  }

  const allowedMethods = std.current.allowedMethods.map((m) => String(m).trim())
  const base: MethodCheck = {
    standardCode: std.code,
    methodCode: method,
    knownStandard: true,
    allowed: false,
    allowedMethods,
    basisVersion: std.current.version,
    preferredMethod: std.current.preferredMethod,
    basis: '',
  }

  if (!method) {
    return {
      ...base,
      allowed: false,
      blockingReason: `分析记录缺少方法编号，无法按 ${std.code}（${std.current.version}）核对，不能确认。`,
      basis: `阻断：缺少方法编号；${std.code} 当前允许方法为 ${allowedMethods.join('、')}。`,
    }
  }

  const methodFold = foldCode(method)
  const matched = allowedMethods.some((m) => foldCode(m) === methodFold)
  if (!matched) {
    return {
      ...base,
      allowed: false,
      blockingReason: [
        '方法「' + method + '」不在标准 ' + std.code + ' 当前版本 ' + std.current.version + ' 的允许清单内（允许：' + allowedMethods.join('、') + '）。',
        '原实测结果不能改用首选方法 ' + std.current.preferredMethod + ' 的名义确认；请保留待确认并由分析员重新核对依据。',
      ].join(''),
      basis: `阻断：${std.code} ${std.current.version} 已不允许方法 ${method}；不得按 ${std.current.preferredMethod} 名义确认。`,
    }
  }

  const drifted = foldCode(std.current.preferredMethod) !== methodFold
  base.allowed = true
  base.basis = drifted
    ? `${std.code}（${std.current.version}）明确允许 ${method}；当前首选方法为 ${std.current.preferredMethod}，本次实测沿用已执行的 ${method}，按当时适用依据记录并确认。`
    : `${std.code}（${std.current.version}）允许方法 ${method}（当前首选），核对通过。`
  return base
}
