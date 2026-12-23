// 宿主棋盘统一使用 Sabaki。compactBoard 和 SVG 用 0/1/2，Sabaki 用 0/+1/-1。
import GoBoard from '@sabaki/go-board'

export const COLUMNS = 'ABCDEFGHJKLMNOPQRSTUVWXYZ'
export const pointLabel = ({ x, y }, size) => (COLUMNS[x] ?? String(x)) + String(size - y)
const sign = color => color === 'B' ? 1 : -1
const colorOf = stone => stone === 1 ? 'B' : 'W'

export function boardFromGrid(grid, size) {
  return new GoBoard(Array.from({ length: size }, (_, y) =>
    Array.from({ length: size }, (_, x) => [0, 1, -1][grid[y * size + x]] ?? 0)))
}

export function asGrid(board, target = []) {
  let i = 0
  for (const row of board.signMap) for (const v of row) target[i++] = v === -1 ? 2 : v
  return target
}

function pass(board) {
  // Sabaki 的盘外着法会原样 clone（保留劫禁）。虚着后应解除简单劫禁，保留提子数。
  return new GoBoard(board.signMap).setCaptures(1, board.getCaptures(1)).setCaptures(-1, board.getCaptures(-1))
}

export function startBoard(compact) {
  const board = GoBoard.fromDimensions(compact.size)
  for (const [key, value] of [['black', 1], ['white', -1]]) {
    for (const p of compact.setup?.[key] ?? []) {
      if (Array.isArray(p) && Number.isInteger(p[0]) && Number.isInteger(p[1])) board.set(p, value)
    }
  }
  return board
}

export function replayMove(board, m) {
  if (m.pass || (m.x === -1 && m.y === -1)) return pass(board)
  const vertex = [m.x, m.y]
  if (!Number.isInteger(m.x) || !Number.isInteger(m.y) || !board.has(vertex)) return board
  return board.makeMove(sign(m.c), vertex)
}

export function boardAt(compact, upto) {
  let board = startBoard(compact)
  const end = Math.min(Math.trunc(upto), compact.moves?.length ?? 0)
  for (let i = 0; i < end; i++) board = replayMove(board, compact.moves[i])
  return board
}

export function playerAt(compact, baseMove) {
  if (compact.moves[baseMove]) return compact.moves[baseMove].c
  if (baseMove > 0) return compact.moves[baseMove - 1].c === 'B' ? 'W' : 'B'
  return compact.initialPlayer ?? (compact.handicap >= 2 ? 'W' : 'B')
}

function group(board, vertex) {
  const liberties = board.getLiberties(vertex)
  return {
    color: colorOf(board.get(vertex)),
    stones: board.getChain(vertex).map(v => board.stringifyVertex(v)),
    liberties: liberties.length,
    libertyPoints: liberties.map(v => board.stringifyVertex(v)),
    atari: liberties.length === 1,
  }
}

function adjacent(board, vertex) {
  const groups = []
  const seen = new Set()
  for (const v of board.getNeighbors(vertex)) {
    if (!board.get(v) || seen.has(board.stringifyVertex(v))) continue
    const chain = group(board, v)
    groups.push(chain)
    for (const label of chain.stones) seen.add(label)
  }
  return groups
}

function illegalReason(board, color, vertex) {
  if (!board.has(vertex)) return 'offBoard'
  const { overwrite, suicide, ko } = board.analyzeMove(sign(color), vertex)
  return overwrite ? 'occupied' : ko ? 'ko' : suicide ? 'suicide' : undefined
}

// 仅报告可由规则直接验证的事实。连接指同一棋串，不推测能否切断或死活。
export function inspectPoint(board, color, label) {
  if (label.toLowerCase() === 'pass') return { color, label, legal: true, captured: [] }
  const v = board.parseVertex(label)
  const reason = illegalReason(board, color, v)
  if (reason) return {
    color, label, legal: false, reason,
    ...(reason === 'occupied' ? { group: group(board, v) } : {}),
  }
  const nearby = adjacent(board, v)
  const after = board.makeMove(sign(color), v)
  const captured = board.diff(after).filter(p => after.get(p) === 0).map(p => board.stringifyVertex(p))
  return {
    color, label: board.stringifyVertex(v), legal: true, captured,
    joinedGroups: nearby.filter(g => g.color === color).length,
    adjacentBefore: nearby, group: group(after, v),
    adjacentOpponentsAfter: adjacent(after, v).filter(g => g.color !== color),
  }
}

export function positionFacts(compact, baseMove, mode, point, recommended) {
  const board = boardAt(compact, baseMove)
  const toPlay = playerAt(compact, baseMove)
  const m = compact.moves[baseMove]
  const result = { baseMove, toPlay, mode }
  if (mode === 'replace' && m) {
    result.played = inspectPoint(board, toPlay, m.x < 0 ? 'pass' : pointLabel(m, compact.size))
  }
  if (point) result.probe = inspectPoint(board, toPlay, point)
  if (recommended) result.recommended = inspectPoint(board, toPlay, recommended)
  return result
}

export function validateSequence(board, firstColor, sequence) {
  let current = board
  let expected = firstColor
  for (const [i, p] of sequence.entries()) {
    const prefix = '变化第 ' + (i + 1) + ' 手'
    if (p.color !== expected) throw new RangeError(prefix + ' 应由' + (expected === 'B' ? '黑' : '白') + '方落子')
    const v = [p.x, p.y]
    const reason = illegalReason(current, expected, v)
    if (reason) {
      const detail = { occupied: '已有棋子', suicide: '自杀', ko: '违反简单劫禁', offBoard: '在盘外' }
      throw new RangeError(prefix + ' ' + pointLabel(p, board.width) + ' ' + detail[reason])
    }
    current = current.makeMove(sign(expected), v)
    expected = expected === 'B' ? 'W' : 'B'
  }
}
