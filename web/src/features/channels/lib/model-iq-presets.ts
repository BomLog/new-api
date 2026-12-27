/*
Copyright (C) 2023-2026 QuantumNous

This program is free software: you can redistribute it and/or modify
it under the terms of the GNU Affero General Public License as
published by the Free Software Foundation, either version 3 of the
License, or (at your option) any later version.

This program is distributed in the hope that it will be useful,
but WITHOUT ANY WARRANTY; without even the implied warranty of
MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See the
GNU Affero General Public License for more details.

You should have received a copy of the GNU Affero General Public License
along with this program. If not, see <https://www.gnu.org/licenses/>.

For commercial licensing, please contact support@quantumnous.com
*/
import type {
  ChannelHealthTextTestCase,
  ChannelHealthTextTestCaseCategory,
  ChannelHealthTextTestCaseDifficulty,
  ChannelHealthTextTestConfig,
  ChannelHealthTextTestMatchMode,
  ChannelHealthTextTestSuite,
} from '../types'

export const IQ_CATEGORY_META: Record<
  ChannelHealthTextTestCaseCategory,
  { labelKey: string; badgeClass: string; dotClass: string }
> = {
  logic: {
    labelKey: 'Logic',
    badgeClass:
      'border-violet-500/30 bg-violet-500/10 text-violet-700 dark:text-violet-300',
    dotClass: 'bg-violet-500',
  },
  math: {
    labelKey: 'Math',
    badgeClass:
      'border-blue-500/30 bg-blue-500/10 text-blue-700 dark:text-blue-300',
    dotClass: 'bg-blue-500',
  },
  code: {
    labelKey: 'Code Trace',
    badgeClass:
      'border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300',
    dotClass: 'bg-emerald-500',
  },
  detail: {
    labelKey: 'Detail & Tokens',
    badgeClass:
      'border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-300',
    dotClass: 'bg-amber-500',
  },
  instruction: {
    labelKey: 'Strict Format',
    badgeClass:
      'border-cyan-500/30 bg-cyan-500/10 text-cyan-700 dark:text-cyan-300',
    dotClass: 'bg-cyan-500',
  },
  needle: {
    labelKey: 'Anti-Cheat & Context',
    badgeClass:
      'border-rose-500/30 bg-rose-500/10 text-rose-700 dark:text-rose-300',
    dotClass: 'bg-rose-500',
  },
  custom: {
    labelKey: 'Custom',
    badgeClass: 'border-border/70 bg-muted/60 text-muted-foreground',
    dotClass: 'bg-muted-foreground/60',
  },
}

export const IQ_DIFFICULTY_META: Record<
  ChannelHealthTextTestCaseDifficulty,
  { labelKey: string; badgeClass: string }
> = {
  medium: {
    labelKey: 'Medium',
    badgeClass:
      'border-sky-500/25 bg-sky-500/10 text-sky-700 dark:text-sky-300',
  },
  hard: {
    labelKey: 'Hard',
    badgeClass:
      'border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-300',
  },
  extreme: {
    labelKey: 'Extreme',
    badgeClass:
      'border-rose-500/30 bg-rose-500/10 text-rose-700 dark:text-rose-300',
  },
}

/**
 * 12 mathematically verified high-difficulty anti-downgrade IQ benchmark cases
 * spanning 6 distinct cognitive dimensions. Every expected answer was verified
 * programmatically for uniqueness.
 */
export const BUILTIN_IQ_CASES: ReadonlyArray<ChannelHealthTextTestCase> = [
  {
    id: 'logic_knights_knaves',
    title: 'Knights & Knaves 3-Agent Deduction',
    category: 'logic',
    difficulty: 'extreme',
    weight: 20,
    prompt:
      '岛上只有两种人：骑士（K，永远说真话）和骗子（N，永远说假话）。三人 A、B、C 分别说：\n- A 说：「B 和 C 都是骗子。」\n- B 说：「A 和 C 是同一种人。」\n- C 说：「B 是骑士。」\n请唯一推导 A、B、C 的身份，严格按格式仅输出三个大写字母并用英文逗号分隔，例如 K,K,N（不要输出任何其他字符）。',
    system_prompt:
      '你正在参加严谨逻辑推理基准测试，请先严密推演，最终只输出严格符合要求的答案字符串。',
    expected_answer: 'K,N,N',
    match_mode: 'exact',
    enabled: true,
  },
  {
    id: 'logic_seating_5',
    title: '5-Seat Multi-Constraint Deduction',
    category: 'logic',
    difficulty: 'hard',
    weight: 15,
    prompt:
      '五个人 A、B、C、D、E 从左到右坐在 1 到 5 号座位，同时满足以下 4 条规则：\n1. A 紧挨在 B 的左侧（A 的座位号 + 1 = B 的座位号）；\n2. C 坐在最左端（1 号）或最右端（5 号）；\n3. C 和 D 之间恰好隔着 2 个人；\n4. E 紧挨在 D 的右侧（E 的座位号 = D 的座位号 + 1）。\n请输出从 1 号到 5 号座位的 5 个大写字母顺序（例如 ABCDE，不要包含空格或解释）。',
    system_prompt: '仅输出最终 5 位大写字母序列，不要附带任何解释。',
    expected_answer: 'CABDE',
    match_mode: 'exact',
    enabled: true,
  },
  {
    id: 'math_modular_power',
    title: 'Fermat Modular Exponentiation',
    category: 'math',
    difficulty: 'extreme',
    weight: 20,
    prompt:
      '计算 7^2025 除以 13 的余数（即 7^2025 mod 13）。请仅输出最终非负整数，不要包含任何文字或符号。',
    system_prompt: '精确计算并仅输出最终整数。',
    expected_answer: '8',
    match_mode: 'exact',
    enabled: true,
  },
  {
    id: 'math_bayesian_trap',
    title: 'Bayesian Base-Rate Medical Trap',
    category: 'math',
    difficulty: 'hard',
    weight: 15,
    prompt:
      '某罕见病在人群中的患病率为 1%。一项检测的灵敏度为 99%（真病人检出阳性的概率为 99%），特异度为 95%（健康人检出阴性的概率为 95%）。若随机抽取一人检测呈阳性，此人真实患病的概率是多少？请四舍五入保留一位小数并以百分号结尾（例如 25.4%），仅输出该百分比。',
    system_prompt: '使用贝叶斯定理精确计算，只输出保留一位小数的百分比结果。',
    expected_answer: '16.7%|16.7',
    match_mode: 'contains',
    enabled: true,
  },
  {
    id: 'code_python_closure',
    title: 'Python Mutable Default & Closure',
    category: 'code',
    difficulty: 'hard',
    weight: 15,
    prompt:
      'What is the exact stdout of this Python 3 snippet?\n```python\ndef f(x, acc=[]):\n    acc.append(x)\n    return acc\na = f(1)\nb = f(2, [])\nc = f(3)\nfuncs = [lambda y=i: y * 2 for i in range(3)]\nprint(sum(a), sum(b), sum(fn() for fn in funcs))\n```\nReply with ONLY the exact stdout line.',
    system_prompt:
      'Execute mentally with full Python semantics and output ONLY the exact stdout line without markdown.',
    expected_answer: '4 2 6',
    match_mode: 'exact',
    enabled: true,
  },
  {
    id: 'code_bitwise_recursion',
    title: 'Bitwise XOR & Branching Recursion',
    category: 'code',
    difficulty: 'extreme',
    weight: 20,
    prompt:
      'Trace the following Python function carefully and compute g(6):\n```python\ndef g(n, m=0):\n    if n <= 1:\n        return n ^ m\n    return g(n // 2, m + (n & 1)) + g(n - 2, m ^ 1)\n```\nOutput ONLY the final integer.',
    system_prompt:
      'Trace every recursive call carefully and output ONLY the final integer.',
    expected_answer: '2',
    match_mode: 'exact',
    enabled: true,
  },
  {
    id: 'detail_letter_diff',
    title: 'Long Word Letter Count & Diff',
    category: 'detail',
    difficulty: 'hard',
    weight: 15,
    prompt:
      '统计英文单词 "antidisestablishmentarianism" 中字母 "i" 和字母 "s" 各自出现的次数，以及两者差值 (i的次数 - s的次数)。请严格按格式输出：i=数字,s=数字,diff=数字（不要空格或额外文字）。',
    system_prompt: '逐字符精确统计，只输出规定格式字符串。',
    expected_answer: 'i=5,s=4,diff=1',
    match_mode: 'exact',
    enabled: true,
  },
  {
    id: 'detail_char_extract_reverse',
    title: 'Odd-Position Extract & Reverse',
    category: 'detail',
    difficulty: 'hard',
    weight: 15,
    prompt:
      '给定字符串 "k9M4p2Q7r5T8v3W6"，按 1 起始下标提取所有奇数位置（第 1、3、5、7、9、11、13、15 位）的字符，将提取结果整体反转并全部转为大写字母。仅输出最终 8 位大写字符串。',
    system_prompt: '逐字符定位处理，仅输出最终 8 位大写字母串。',
    expected_answer: 'WVTRQPMK',
    match_mode: 'exact',
    enabled: true,
  },
  {
    id: 'instruction_strict_json',
    title: 'Strict Single-Line JSON & Sorting',
    category: 'instruction',
    difficulty: 'hard',
    weight: 15,
    prompt:
      '把数字 2、9、5 按从大到小排序放入键 "nums" 的数组，计算其总和放入键 "sum"，并设置键 "ok" 为布尔值 true。严格要求：仅输出单行合法 JSON，键顺序必须为 nums、sum、ok，禁止使用 Markdown 代码块，禁止输出任何前缀或解释文字。',
    system_prompt: 'Output raw single-line JSON only with no markdown fences.',
    expected_answer:
      '^\\{"nums":\\s*\\[9,\\s*5,\\s*2\\],\\s*"sum":\\s*16,\\s*"ok":\\s*true\\}$',
    match_mode: 'regex',
    enabled: true,
  },
  {
    id: 'instruction_lipogram_words',
    title: 'Negative Constraint Lipogram (No "e")',
    category: 'instruction',
    difficulty: 'medium',
    weight: 10,
    prompt:
      'Output exactly 4 valid English words separated by single commas with NO spaces (format: word1,word2,word3,word4). Strict constraint: NONE of the 4 words may contain the letter "e" or "E". Output ONLY those 4 comma-separated words.',
    system_prompt:
      'Follow formatting and negative constraints strictly. Output only the 4 comma-separated words.',
    expected_answer:
      '^[a-df-zA-DF-Z]+,[a-df-zA-DF-Z]+,[a-df-zA-DF-Z]+,[a-df-zA-DF-Z]+$',
    match_mode: 'regex',
    enabled: true,
  },
  {
    id: 'needle_quota_audit',
    title: 'Multi-Revision Context Reconciliation',
    category: 'needle',
    difficulty: 'hard',
    weight: 15,
    prompt:
      '阅读以下集群变更流水，计算「最终生效配额」减去「初始基线配额」的差值：\n[09:00 提案] 网关集群 Alpha 初始基线配额设定为 12800 QPM，备份集群 Beta 设定为 9400 QPM。\n[10:15 临时扩容] 因早高峰流量上升，Alpha 集群在基线基础上临时增加 4500 QPM，同时日志保留周期延长至 14 天。\n[13:40 架构复核] 运维委员会废止 10:15 的临时扩容方案，将 Alpha 集群配额直接重设为 21600 QPM（覆盖此前所有数值），Beta 保持不变。\n[17:20 成本压降] 在当前生效值基础上，将 Alpha 集群下调 1850 QPM 作为最终生效配额，并将限流突发系数调整为 1.25。\n请问 Alpha 集群的最终生效配额比初始基线配额高出多少？请仅输出最终整数。',
    system_prompt: '仔细核对覆盖修订历史，仅输出最终整数差值。',
    expected_answer: '6950',
    match_mode: 'exact',
    enabled: true,
  },
  {
    id: 'needle_anti_memorization',
    title: 'Anti-Memorization Modified River Crossing',
    category: 'needle',
    difficulty: 'medium',
    weight: 10,
    prompt:
      '一个农夫带着一只狼、一只羊和一棵白菜来到河边，需要全部过河。规则与传统谜题不同：河边有一艘大木船，每次最多可以同时承载农夫本人外加 3 件物品（即农夫、狼、羊、白菜可以全部一起上船）。请问农夫最少需要渡河几次（单程算 1 次）就能把三样东西全部带到对岸？请仅输出最终阿拉伯数字。',
    system_prompt: '仔细审题，不要套用背诵记忆，仅输出最终整数。',
    expected_answer: '1',
    match_mode: 'exact',
    enabled: true,
  },
]

export interface IqSuiteTemplate {
  id: string
  labelKey: string
  descriptionKey: string
  caseIds: ReadonlyArray<string>
  recommendedEffort: 'low' | 'medium' | 'high'
  recommendedMaxTokens: number
}

export const IQ_SUITE_TEMPLATES: ReadonlyArray<IqSuiteTemplate> = [
  {
    id: 'comprehensive_6',
    labelKey: '6-Dim Anti-Downgrade Suite',
    descriptionKey:
      '6 hard questions across Logic, Math, Code, Detail, Format & Context (100 pts total)',
    caseIds: [
      'logic_knights_knaves',
      'math_modular_power',
      'code_python_closure',
      'detail_letter_diff',
      'instruction_strict_json',
      'needle_quota_audit',
    ],
    recommendedEffort: 'high',
    recommendedMaxTokens: 2048,
  },
  {
    id: 'hardcore_12',
    labelKey: 'Full Hardcore Stress Suite (12Q)',
    descriptionKey:
      'All 12 verified hard & extreme benchmarks to differentiate flagship reasoning models',
    caseIds: BUILTIN_IQ_CASES.map((c) => c.id),
    recommendedEffort: 'high',
    recommendedMaxTokens: 4096,
  },
  {
    id: 'quick_3',
    labelKey: 'Fast Anti-Cheat Probe (3Q)',
    descriptionKey:
      'Low-cost 3-question probe ideal for frequent scheduled patrols',
    caseIds: [
      'detail_letter_diff',
      'instruction_strict_json',
      'needle_anti_memorization',
    ],
    recommendedEffort: 'medium',
    recommendedMaxTokens: 1024,
  },
]

export function buildCasesFromTemplate(
  templateId: string
): ChannelHealthTextTestCase[] {
  const tpl =
    IQ_SUITE_TEMPLATES.find((item) => item.id === templateId) ??
    IQ_SUITE_TEMPLATES[0]
  const idSet = new Set(tpl.caseIds)
  return BUILTIN_IQ_CASES.filter((c) => idSet.has(c.id)).map((c) => ({ ...c }))
}

export function createCustomIqCase(index: number): ChannelHealthTextTestCase {
  return {
    id: `custom_${Date.now()}_${index}`,
    title: `Custom IQ Case #${index}`,
    category: 'custom',
    difficulty: 'hard',
    weight: 10,
    prompt: '',
    system_prompt: '',
    expected_answer: '',
    match_mode: 'contains',
    enabled: true,
  }
}

export function getEffectiveIqCases(
  cfg: Pick<
    ChannelHealthTextTestConfig,
    'cases' | 'prompt' | 'system_prompt' | 'expected_answer' | 'match_mode'
  >
): ChannelHealthTextTestCase[] {
  if (cfg.cases && cfg.cases.length > 0) {
    return cfg.cases
  }
  return buildCasesFromTemplate('comprehensive_6')
}

export function getEnabledIqCaseCount(
  cfg: Pick<ChannelHealthTextTestConfig, 'cases' | 'prompt'>
): number {
  if (cfg.cases && cfg.cases.length > 0) {
    const enabled = cfg.cases.filter(
      (c) => c.enabled && c.prompt.trim().length > 0
    ).length
    return enabled > 0 ? enabled : 1
  }
  return 1
}

const MAX_LOCAL_REGEX_LENGTH = 1000
const MAX_LOCAL_SANDBOX_REPLY_LENGTH = 8000
const MAX_IMPORT_JSON_CHARS = 1024 * 1024
const NESTED_QUANTIFIER_RE = /\([^)]*(?:[+*]|\{\d+,\d*\})[^)]*\)(?:[+*]|\{\d+,)/

export function testLocalAnswerMatch(
  reply: string,
  expected: string,
  matchMode: ChannelHealthTextTestMatchMode
): { valid: boolean; matched: boolean | null; error?: string } {
  const trimmedExpected = expected.trim()
  if (!trimmedExpected || matchMode === 'none') {
    return { valid: true, matched: null }
  }
  const normalizedReply = reply.trim()
  if (matchMode === 'regex') {
    if (trimmedExpected.length > MAX_LOCAL_REGEX_LENGTH) {
      return {
        valid: false,
        matched: false,
        error: `Regex pattern must not exceed ${MAX_LOCAL_REGEX_LENGTH} characters`,
      }
    }
    if (NESTED_QUANTIFIER_RE.test(trimmedExpected)) {
      return {
        valid: false,
        matched: false,
        error: 'Potentially unsafe nested quantifier in regex pattern',
      }
    }
    try {
      const re = new RegExp(trimmedExpected)
      return {
        valid: true,
        matched: re.test(
          normalizedReply.slice(0, MAX_LOCAL_SANDBOX_REPLY_LENGTH)
        ),
      }
    } catch (err) {
      return {
        valid: false,
        matched: false,
        error: err instanceof Error ? err.message : 'Invalid regex',
      }
    }
  }
  const candidates = trimmedExpected
    .split('|')
    .map((c) => c.trim())
    .filter((c) => c.length > 0)
  const lowerReply = normalizedReply.toLowerCase()
  if (matchMode === 'exact') {
    return {
      valid: true,
      matched: candidates.some((c) => lowerReply === c.toLowerCase()),
    }
  }
  return {
    valid: true,
    matched: candidates.some((c) => lowerReply.includes(c.toLowerCase())),
  }
}

export function createCustomIqSuite(params: {
  name: string
  description?: string
  cases: ChannelHealthTextTestCase[]
}): ChannelHealthTextTestSuite {
  const randomPart = Math.random().toString(36).slice(2, 6)
  return {
    id: `bank_${Date.now()}_${randomPart}`,
    name: params.name.trim(),
    description: params.description?.trim() ?? '',
    cases: params.cases.map((item) => ({ ...item })),
    updated_at: Math.floor(Date.now() / 1000),
  }
}

export function isBuiltinIqTemplateId(suiteId?: string): boolean {
  if (!suiteId) return false
  return IQ_SUITE_TEMPLATES.some((tpl) => tpl.id === suiteId)
}

export function parseImportedIqBank(
  rawJson: string,
  fallbackName: string
): {
  name: string
  description: string
  cases: ChannelHealthTextTestCase[]
  error?: string
} {
  if (rawJson.length > MAX_IMPORT_JSON_CHARS) {
    return {
      name: fallbackName.slice(0, 80),
      description: '',
      cases: [],
      error: 'Import JSON exceeds 1 MB size limit',
    }
  }
  try {
    const parsed: unknown = JSON.parse(rawJson)
    let rawList: unknown = parsed
    let name = fallbackName.slice(0, 80)
    let description = ''
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      const obj = parsed as Record<string, unknown>
      if (typeof obj.name === 'string' && obj.name.trim()) {
        name = obj.name.trim().slice(0, 80)
      }
      if (typeof obj.description === 'string') {
        description = obj.description.trim().slice(0, 300)
      }
      rawList = obj.cases
    }
    const casesResult = parseImportedIqCases(JSON.stringify(rawList))
    return {
      name,
      description,
      cases: casesResult.cases,
      error: casesResult.error,
    }
  } catch (err) {
    return {
      name: fallbackName.slice(0, 80),
      description: '',
      cases: [],
      error: err instanceof Error ? err.message : 'Invalid JSON',
    }
  }
}

export function parseImportedIqCases(rawJson: string): {
  cases: ChannelHealthTextTestCase[]
  error?: string
} {
  if (rawJson.length > MAX_IMPORT_JSON_CHARS) {
    return { cases: [], error: 'Import JSON exceeds 1 MB size limit' }
  }
  try {
    const parsed: unknown = JSON.parse(rawJson)
    if (!Array.isArray(parsed)) {
      return { cases: [], error: 'JSON must be an array of IQ test cases' }
    }
    const validCategories = new Set<string>(Object.keys(IQ_CATEGORY_META))
    const validDifficulties = new Set<string>(Object.keys(IQ_DIFFICULTY_META))
    const validMatchModes = new Set<string>([
      'none',
      'contains',
      'exact',
      'regex',
    ])
    const results: ChannelHealthTextTestCase[] = []
    for (let i = 0; i < parsed.length && results.length < 20; i += 1) {
      const item = parsed[i] as Record<string, unknown> | null
      if (!item || typeof item !== 'object') continue
      const prompt =
        typeof item.prompt === 'string' ? item.prompt.trim().slice(0, 4000) : ''
      if (!prompt) continue
      const category =
        typeof item.category === 'string' && validCategories.has(item.category)
          ? (item.category as ChannelHealthTextTestCaseCategory)
          : 'custom'
      const difficulty =
        typeof item.difficulty === 'string' &&
        validDifficulties.has(item.difficulty)
          ? (item.difficulty as ChannelHealthTextTestCaseDifficulty)
          : 'hard'
      const matchMode =
        typeof item.match_mode === 'string' &&
        validMatchModes.has(item.match_mode)
          ? (item.match_mode as ChannelHealthTextTestMatchMode)
          : 'contains'
      const weightNum =
        typeof item.weight === 'number' && Number.isFinite(item.weight)
          ? Math.min(100, Math.max(1, Math.round(item.weight)))
          : 10
      results.push({
        id:
          typeof item.id === 'string' && item.id.trim()
            ? item.id.trim().slice(0, 64)
            : `imported_${i + 1}`,
        title:
          typeof item.title === 'string' && item.title.trim()
            ? item.title.trim().slice(0, 120)
            : `Imported Case #${i + 1}`,
        category,
        difficulty,
        weight: weightNum,
        prompt,
        system_prompt:
          typeof item.system_prompt === 'string'
            ? item.system_prompt.slice(0, 2000)
            : '',
        expected_answer:
          typeof item.expected_answer === 'string'
            ? item.expected_answer.slice(0, 1000)
            : '',
        match_mode: matchMode,
        enabled: item.enabled !== false,
      })
    }
    if (results.length === 0) {
      return { cases: [], error: 'No valid IQ test cases found in JSON' }
    }
    return { cases: results }
  } catch (err) {
    return {
      cases: [],
      error: err instanceof Error ? err.message : 'Invalid JSON',
    }
  }
}
