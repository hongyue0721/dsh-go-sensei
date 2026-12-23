import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { lookupKnowledge, knowledgeText, positionKnowledge } from '../src/knowledge.js'
import { compactBoard, parseGame } from '../src/sgf.js'
import { positionFacts } from '../src/board.js'
import { buildDiagramSpec } from '../src/diagram-spec.js'

const read = file => readFileSync(new URL('../knowledge/' + file, import.meta.url), 'utf8')
const search = (query, options) => lookupKnowledge({ query, ...options }).hits

test('术语、同义词和简短问句的首条命中，含初学者用语和书中反例', () => {
  const cases = [
    ['空三角一定不好吗', 'VF-005'], ['两子头一定要扳吗', 'VE-003'],
    ['对杀先紧外气还是公气', 'VF-009'], ['什么是急所', 'VI-001'],
    ['先抢急场还是大场', 'VH-004'], ['吃子', 'VI-011'], ['有打必打', 'VB-001'],
    ['为什么不能随便打吃', 'VB-001'], ['倒扑', 'VF-003'], ['搜根', 'VH-010'],
    ['什么叫厚薄', 'TG-005'], ['断点', 'TG-003'], ['几口气', 'TG-001'],
    ['扳还是长', 'VD-010'], ['打入', 'VH-009'], ['托后能不能渡', 'VC-011'],
    ['棋子效率', 'VI-002'], ['连上', 'VB-003'], ['压强不压弱', 'VH-012'],
    ['俗手', 'VA-005'], ['怎么扳', 'VE-001'], ['两边都能打吃怎么选', 'VB-002'],
  ]
  const mismatches = cases.map(([query, want]) => [query, want, search(query)[0]?.id]).filter(([, want, got]) => want !== got)
  assert.deepEqual(mismatches, [])
  assert.match(search('空三角')[0].summary, /好形/)
  assert.match(knowledgeText(search('厚薄')[0]), /教学笔记/)
  assert.doesNotMatch(knowledgeText(search('厚薄')[0]), /PDF/)
})

test('非棋理问题与未知 ID 不凑结果，输入和返回规模受限', () => {
  for (const q of ['明天天气怎么样', '打电话', '写一段 Python', '胜率是多少', '如何润色这段文字', '这里该怎么下', '附近', '常用', '如何修复浏览器连接失败', 'VA-999', 'SG-999']) {
    assert.deepEqual(search(q), [], q)
  }
  assert.equal(search('俗手', { limit: 1 }).length, 1)
  assert.ok(search('俗手').length <= 3)
  for (const q of ['', '  ', 'a'.repeat(121)]) assert.throws(() => search(q))
  for (const limit of [0, 1.2, 6]) assert.throws(() => search('打吃', { limit }))
  assert.throws(() => search('打吃', { kind: 'example', includeSgf: true }), /编号/)
  assert.deepEqual(search('SG-004', { kind: 'principle' }), [])
})

test('按原编号查全量出处，双来源不串页，关键词默认不返回 OCR', () => {
  const terms = JSON.parse(read('principles.json'))
  const sources = terms.flatMap(row => row.sources)
  assert.ok(sources.filter(s => s.excerpt).length >= 72)
  assert.ok(sources.filter(s => s.book).length >= 93)
  for (const { title, sources } of terms) {
    for (const src of sources) {
      const [hit] = search(src.id.toLowerCase())
      assert.equal(hit.title, title)
      assert.equal(hit.id, src.id)
      assert.deepEqual(hit.sources.find(s => s.id === src.id), src)
      if (src.book) assert.ok(Number.isInteger(src.page) && src.page > 0)
    }
  }
  const [a] = search('二子头必扳')
  assert.equal(a.sources.length, 2)
  assert.ok(a.sources.every(s => !s.excerpt))
  const [b] = search('VI-007')
  assert.equal(b.sources[1].page, 20)
  assert.match(b.sources[1].excerpt, /扳住两子头/)
  assert.ok(!b.sources[0].excerpt)
  assert.match(knowledgeText(b), /OCR 原文/)
})

test('书例与判据分开，按别名找书例，按编号才回传 SGF。区分原书和 SGF 手数', () => {
  const [a] = search('空三角', { kind: 'example' })
  assert.equal(a.id, 'SG-004')
  assert.match(a.source, /欺招的攻与防.*06.sgf/)
  assert.ok(!a.sgf)
  assert.match(a.summary, /愚形三角/)
  assert.ok(search('打吃', { kind: 'example' }).some(h => h.id === 'SG-037'))
  const [b] = search('SG-001', { includeSgf: true })
  assert.deepEqual(b.move, { number: 4, point: 'R8', color: 'W' })
  assert.match(b.sgf, /W\[ql\]/)
  assert.match(knowledgeText(b), /SGF 第 4 手 W R8/)
})

test('遍历全部书例，能回放的实际渲染，不能按主线回放的不给 SGF', () => {
  const rows = read('ANCHORS.jsonl').trim().split(/\r?\n/).map(JSON.parse)
  const warnings = []
  let drawn = 0
  for (const a of rows) {
    const [hit] = search(a.id, { includeSgf: true })
    assert.equal(hit.summary, a.quote)
    if (!hit.replayable) {
      assert.ok(!hit.sgf && !hit.move)
      assert.match(hit.warning, /应由|已有棋子/)
      warnings.push(hit.id)
      continue
    }
    assert.equal(hit.sgf, a.sgf)
    const game = parseGame(hit.sgf)
    const spec = buildDiagramSpec({ game, move: hit.move?.number ?? 0 })
    assert.match(spec.svg, /<svg/)
    drawn++
  }
  assert.equal(drawn, 72)
  assert.equal(warnings.length, 17)
  assert.ok(warnings.includes('SG-006') && warnings.includes('SG-014'))
})

test('连接、打吃、自紧气各有可定位观察，开局、虚着、非法着不贴标签', () => {
  const explain = sgf => positionKnowledge(positionFacts(compactBoard(parseGame(sgf)), 0, 'replace'))
  assert.match(explain('(;SZ[9]AB[ab][cb]AW[ba];B[bb])')[0].observation, /B8.*连起己方 2 串/)
  assert.equal(explain('(;SZ[9]AB[ab][cb]AW[bb];B[bc])')[0].id, 'VB-001')
  assert.equal(explain('(;SZ[9]AW[ab];B[aa])')[0].id, 'TG-001')
  for (const sgf of ['(;SZ[9];B[ee])', '(;SZ[9];B[])', '(;SZ[9]AW[ab][ba];B[aa])']) {
    assert.deepEqual(explain(sgf), [])
  }
})
