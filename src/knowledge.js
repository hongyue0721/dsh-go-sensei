// 仅索引插件内的静态资料。棋谱、会话和用户目录都不参与建索引。
import { readFileSync } from 'node:fs'
import MiniSearch from 'minisearch'
import { compactBoard, parseGame } from './sgf.js'
import { pointLabel, startBoard, validateSequence } from './board.js'

const normalize = s => s.normalize('NFKC').trim().toLowerCase()
const read = name => readFileSync(new URL('../knowledge/' + name, import.meta.url), 'utf8')
const catalogs = new Map()

function principles() {
  return JSON.parse(read('principles.json')).map(({ title, aliases = [], summary, sources }) => ({
    id: sources[0].id, title, summary, sources, aliases,
  }))
}

function examples() {
  return read('ANCHORS.jsonl').trim().split(/\r?\n/).map(line => {
    const a = JSON.parse(line)
    const book = a.gn || a.set.replace(/_+sgf_$/, '')
    return {
      id: a.id, title: a.figure, summary: a.quote, aliases: [a.kind, book],
      source: [book, a.file, a.figure].join(' · '), anchor: a,
    }
  })
}

// 分词器识别普通中文，词表保住“二子头”“空三角”等容易拆错的棋语。
// 歧义单字只响应明确的短词，避免“打电话”命中“打”。
function catalog(kind) {
  if (catalogs.has(kind)) return catalogs.get(kind)
  const vocabulary = JSON.parse(read('vocabulary.json'))
  const rows = kind === 'example' ? examples() : principles()
  const byId = new Map()
  const names = new Set(kind === 'example' ? catalog('principle').names : [])
  if (kind === 'example') {
    for (const term of vocabulary.exampleTerms) names.add(term)
  }
  for (const row of rows) {
    for (const id of row.sources?.map(s => s.id) ?? [row.id]) {
      if (byId.has(id)) throw new Error('资料编号重复 ' + id)
      byId.set(id, row)
    }
    for (const term of [row.title, ...row.aliases]) names.add(normalize(term))
  }
  const segmenter = new Intl.Segmenter('zh', { granularity: 'word' })
  const tokenize = (input, field) => {
    const s = normalize(input)
    const terms = new Set()
    const single = field === 'alias' || (kind === 'example' && field === 'summary')
    for (const name of names) {
      if (name === s || ((name.length > 1 || single || vocabulary.distinctMoves.includes(name)) && s.includes(name))) terms.add(name)
    }
    for (const { segment, isWordLike } of segmenter.segment(s)) {
      if (isWordLike && segment.length > 1 && /\p{Script=Han}/u.test(segment)) terms.add(segment)
    }
    return [...terms]
  }
  const index = new MiniSearch({ fields: ['title', 'alias', 'summary'], tokenize })
  index.addAll(rows.map(row => ({ ...row, alias: row.aliases.join(' ') })))
  const result = { byId, index, names, vocabulary }
  catalogs.set(kind, result)
  return result
}

function principle(row, exactId) {
  const { id, title, summary, sources } = row
  return {
    id: exactId ?? id, title, summary,
    sources: sources.map(({ excerpt, ...source }) => ({
      ...source, ...(source.id === exactId && excerpt ? { excerpt } : {}),
    })),
  }
}

// 书中的手数可能跳号，SGF 节点序号只取实际主线。遇到示意分支只返回文字。
function example({ id, title, summary, source, anchor }, includeSgf) {
  const result = { id, title, summary, source }
  try {
    const c = compactBoard(parseGame(anchor.sgf))
    const m = c.moves[anchor.anchorLineIndex]
    if (anchor.move) {
      if (!m) throw new Error('书例缺少对应手数')
      const point = pointLabel(m, c.size)
      if (point !== anchor.move.coord || (m.c === 'W' ? '白' : '黑') !== anchor.move.color) {
        throw new Error('书例着点不一致')
      }
      result.move = { number: anchor.anchorLineIndex + 1, color: m.c, point }
    }
    validateSequence(startBoard(c), c.moves[0]?.c, c.moves.map(m => ({ ...m, color: m.c })))
    return { ...result, replayable: true, ...(includeSgf ? { sgf: anchor.sgf } : {}) }
  } catch (err) {
    return { id, title, summary, source, replayable: false, warning: '仅供阅读，' + err.message }
  }
}

export function lookupKnowledge({ query, kind, limit = 3, includeSgf = false }) {
  if (typeof query !== 'string' || !query.trim() || query.length > 120) throw new Error('请输入 1 到 120 字的棋语或编号')
  if (!Number.isInteger(limit) || limit < 1 || limit > 5) throw new Error('limit 必须是 1 到 5 的整数')
  const q = normalize(query)
  const id = /^(?:v[a-z]|sg|tg)-\d{3}$/.test(q) ? q.toUpperCase() : undefined
  kind ??= id?.startsWith('SG-') ? 'example' : 'principle'
  if (!['example', 'principle'].includes(kind)) throw new Error('未知棋理资料类型')
  if (includeSgf && !(kind === 'example' && id?.startsWith('SG-'))) throw new Error('请按 SG 编号取单个书例的 SGF')
  const { byId, index, names, vocabulary } = catalog(kind)
  let search = q
  if (kind === 'example') {
    for (const [alias, original] of Object.entries(vocabulary.exampleSynonyms)) search = search.replaceAll(alias, original)
  }
  // “连接失败”等通用说法不能单凭一个歧义词召回棋理。
  const relevant = term => names.has(term) && (
    search === term || !vocabulary.ambiguous.includes(term) || /棋|黑方|白方/.test(search)
  )
  const ids = id ? [id] : index.search(search, {
    boost: { title: 4, alias: 5 },
    boostDocument: key => {
      const row = byId.get(key)
      const labels = [row.title, ...row.aliases].map(normalize)
      if (labels.includes(q)) return 10
      if (labels.some(t => t.length > 1 && q.includes(t))) return 4
      return vocabulary.distinctMoves.includes(row.title) && q.includes(row.title) ? 2 : 1
    },
  }).filter(hit => hit.terms.some(relevant)).map(hit => hit.id)
  const hits = ids.filter(key => byId.has(key)).slice(0, limit).map(key =>
    kind === 'example' ? example(byId.get(key), includeSgf) : principle(byId.get(key), id))
  return { kind, hits }
}

// 只从规则库已验证的前后事实挑选阅读线索。书中判据不替代引擎结论。
export function positionKnowledge(facts) {
  const topics = new Map()
  function add(id, reason) {
    if (!topics.has(id)) topics.set(id, reason)
  }
  for (const [role, p] of [['指定点', facts.probe], ['实战', facts.played], ['首选', facts.recommended]]) {
    if (!p?.legal || !p.group) continue
    const label = role + ' ' + p.label
    const saved = p.adjacentBefore.find(g => g.color === p.color && g.atari)
    if (saved && p.group.liberties > 1) {
      add('VA-010', label + ' 使含 ' + saved.stones[0] + ' 的棋串从 1 气增至 ' + p.group.liberties + ' 气')
    }
    if (p.group.atari) add('TG-001', label + ' 落子后己方仅剩 ' + p.group.libertyPoints[0] + ' 一气')
    if (p.captured.length) add('VI-011', label + ' 提掉 ' + p.captured.length + ' 子')
    if (p.joinedGroups > 1) add('VB-003', label + ' 连起己方 ' + p.joinedGroups + ' 串棋')
    const target = p.adjacentOpponentsAfter.find(g => g.atari)
    if (target) add('VB-001', label + ' 后对方含 ' + target.stones[0] + ' 的棋串只剩一气')
  }
  if (!topics.size) return []
  const { byId } = catalog('principle')
  return [...topics].slice(0, 3).map(([id, observation]) => ({ ...principle(byId.get(id)), observation }))
}

export function knowledgeText(hit) {
  if (hit.source) {
    const at = hit.move ? '书例 SGF 第 ' + hit.move.number + ' 手 ' + hit.move.color + ' ' + hit.move.point : ''
    return ['[' + hit.id + '] ' + hit.source, at, hit.summary, hit.warning, hit.sgf].filter(Boolean).join('\n')
  }
  const source = hit.sources.map(s => s.note || '《' + s.book + '》PDF 第 ' + s.page + ' 页').join('、')
  const quote = hit.sources.find(s => s.excerpt)?.excerpt
  return [hit.observation, '[' + hit.id + '] ' + hit.title + '（' + source + '）', hit.summary,
    quote && 'OCR 原文（可能有识别误差）' + quote].filter(Boolean).join('\n')
}
