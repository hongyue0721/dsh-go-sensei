import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { asGrid, boardAt, positionFacts, inspectPoint } from '../src/board.js'
import { buildKataJsonQuery } from '../src/engine.js'
import { coordLabel, compactBoard, parseGame } from '../src/sgf.js'
import { buildDiagramSpec } from '../src/diagram-spec.js'
import { parsePointLabel } from '../src/diagram.js'
import { createReplayer } from '../src/territory.js'

test('SGF、Sabaki、图解、引擎坐标逐点一致，跳过 I 列', () => {
  for (const size of [9, 13, 19]) {
    const board = boardAt({ size }, 0)
    const moves = []
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
      const coord = String.fromCharCode(97 + x, 97 + y)
      const expected = 'ABCDEFGHJKLMNOPQRST'[x] + String(size - y)
      assert.equal(coordLabel(coord, size).label, expected)
      assert.deepEqual(parsePointLabel(expected, size), { x, y })
      assert.equal(board.stringifyVertex([x, y]), expected)
      assert.deepEqual(board.parseVertex(expected), [x, y])
      moves.push({ color: 'B', coord })
    }
    const query = JSON.parse(buildKataJsonQuery({ info: { size }, moves }, 1, moves.length, 5))
    assert.deepEqual(query.moves.map(m => m[1]), moves.map(m => coordLabel(m.coord, size).label))
  }
})

test('单手连接两串、紧气、提子，气点、被提坐标及相邻关系可复核', () => {
  const board = compactBoard(parseGame('(;SZ[9]AB[ab][cb][ba]AW[bb];B[bc])'))
  const r = positionFacts(board, 0, 'replace', 'B8')
  assert.deepEqual(r.played.captured, ['B8'])
  assert.equal(r.played.group.liberties, 4)
  assert.ok(r.played.group.libertyPoints.includes('B8'))
  assert.equal(r.probe.reason, 'occupied')
  assert.equal(r.probe.group.atari, true)
  assert.deepEqual(r.probe.group.libertyPoints, ['B7'])
  const join = compactBoard(parseGame('(;SZ[9]AB[ab][cb]AW[ba];B[bb])'))
  const connected = positionFacts(join, 0, 'replace').played
  assert.equal(connected.joinedGroups, 2)
  assert.deepEqual(connected.group.stones.sort(), ['A8', 'B8', 'C8'])
  assert.equal(connected.adjacentOpponentsAfter[0].liberties, 2)
})

test('盘外、自杀、立即回提与虚着后的劫禁，图解按手顺检查', () => {
  const game = parseGame('(;SZ[9]AB[ab][ba][cb]AW[bb][ac][cc][bd];B[bc];W[];B[])')
  const compact = compactBoard(game)
  const board = boardAt(compact, 1)
  assert.equal(inspectPoint(board, 'W', 'I7').reason, 'offBoard')
  assert.equal(inspectPoint(board, 'W', 'B8').reason, 'ko')
  assert.equal(inspectPoint(boardAt(compact, 3), 'W', 'B8').legal, true)
  assert.throws(() => buildDiagramSpec({ game, move: 0, seqTokens: ['B7', 'B8'] }), /简单劫禁/)
  const suicide = parseGame('(;SZ[9]AW[ab][ba];B[bb])')
  assert.throws(() => buildDiagramSpec({ game: suicide, move: 0, seqTokens: ['A9'] }), /自杀/)
  assert.throws(() => buildDiagramSpec({ game: suicide, move: 0, seqTokens: ['A8', 'I4'] }), /I4/)
})

test('真实棋谱每一手的提子数和逐点盘面一致', () => {
  const compact = compactBoard(parseGame(readFileSync(new URL('./fixtures/real-analysis.sgf', import.meta.url), 'utf8')))
  const replay = createReplayer(compact)
  for (const [i, m] of compact.moves.entries()) {
    replay.step(m)
    const board = boardAt(compact, i + 1)
    assert.deepEqual([...replay.board], asGrid(board))
    assert.deepEqual(replay.captures(), { capturedBlack: board.getCaptures(-1), capturedWhite: board.getCaptures(1) })
  }
})

test('非标准 AB/AW 摆子和让子不偏移手数，首手白下，从 turn 0 开始', () => {
  const game = parseGame('(;SZ[19]HA[2]AB[cc][qq]AW[dc]PL[W];W[dd];B[ee])')
  const query = JSON.parse(buildKataJsonQuery(game, 0, 2, 8))
  assert.deepEqual(query.initialStones, [['B', 'C17'], ['B', 'R3'], ['W', 'D17']])
  assert.deepEqual(query.moves, [['W', 'D16'], ['B', 'E15']])
  assert.deepEqual(query.analyzeTurns, [0, 1, 2])
  assert.equal(query.initialPlayer, 'W')
  assert.equal(buildDiagramSpec({ game, move: 0, seqTokens: ['Q16'] }).sequence.points[0].color, 'W')
})

test('真实分析的 315 条候选变化：从实战前一手逐步验证颜色、坐标和合法性', () => {
  const game = parseGame(readFileSync(new URL('./fixtures/real-analysis.sgf', import.meta.url), 'utf8'))
  let count = 0
  for (const m of game.moves) {
    const candidates = game.moves[m.number - 2]?.analysis?.lz?.candidates ?? []
    for (const candidate of candidates.slice(0, 3)) {
      const seqTokens = candidate.pv.slice(0, 6)
      const { sequence } = buildDiagramSpec({ game, move: m.number - 1, seqTokens })
      assert.equal(sequence.points[0].color, m.color)
      assert.equal(sequence.points.length, seqTokens.length)
      assert.equal(seqTokens[0], candidate.coord)
      count++
    }
  }
  assert.equal(count, 315)
})
