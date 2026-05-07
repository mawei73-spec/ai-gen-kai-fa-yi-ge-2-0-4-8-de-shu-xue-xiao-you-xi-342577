'use client'

import { useState, useEffect, useCallback, useRef } from 'react'

// ─── Types ────────────────────────────────────────────────────────────────────
type Grid = (number | null)[][]
type Direction = 'left' | 'right' | 'up' | 'down'

// ─── Grid helpers ─────────────────────────────────────────────────────────────
function createEmptyGrid(): Grid {
  return Array(4).fill(null).map(() => Array(4).fill(null))
}

function addRandomTile(grid: Grid): Grid {
  const next = grid.map(row => [...row])
  const empty: [number, number][] = []
  for (let r = 0; r < 4; r++)
    for (let c = 0; c < 4; c++)
      if (!next[r][c]) empty.push([r, c])
  if (!empty.length) return next
  const [r, c] = empty[Math.floor(Math.random() * empty.length)]
  next[r][c] = Math.random() < 0.9 ? 2 : 4
  return next
}

function initGrid(): Grid {
  return addRandomTile(addRandomTile(createEmptyGrid()))
}

// Slide one row to the left, merge equal neighbours
function slideRow(row: (number | null)[]): { row: (number | null)[], score: number } {
  const tiles = row.filter(Boolean) as number[]
  let score = 0
  const merged: number[] = []
  let i = 0
  while (i < tiles.length) {
    if (i + 1 < tiles.length && tiles[i] === tiles[i + 1]) {
      const val = tiles[i] * 2
      merged.push(val)
      score += val
      i += 2
    } else {
      merged.push(tiles[i])
      i++
    }
  }
  while (merged.length < 4) merged.push(null as any)
  return { row: merged as (number | null)[], score }
}

function moveLeft(grid: Grid): { grid: Grid; score: number; moved: boolean } {
  let score = 0
  let moved = false
  const newGrid = grid.map(row => {
    const before = row.join(',')
    const { row: newRow, score: s } = slideRow(row)
    if (newRow.join(',') !== before) moved = true
    score += s
    return newRow
  })
  return { grid: newGrid, score, moved }
}

// Rotations
function rotateCW(grid: Grid): Grid {
  return grid[0].map((_, col) => grid.map(row => row[col]).reverse())
}
function rotateCCW(grid: Grid): Grid {
  return grid[0].map((_, col) => grid.map(row => row[3 - col]))
}

function applyMove(grid: Grid, dir: Direction) {
  if (dir === 'left') return moveLeft(grid)
  if (dir === 'right') {
    const rev = grid.map(r => [...r].reverse())
    const { grid: g, score, moved } = moveLeft(rev)
    return { grid: g.map(r => [...r].reverse()), score, moved }
  }
  if (dir === 'up') {
    const { grid: g, score, moved } = moveLeft(rotateCCW(grid))
    return { grid: rotateCW(g), score, moved }
  }
  // down
  const { grid: g, score, moved } = moveLeft(rotateCW(grid))
  return { grid: rotateCCW(g), score, moved }
}

function hasWon(grid: Grid) {
  return grid.some(row => row.some(v => v === 2048))
}

function hasLost(grid: Grid) {
  for (let r = 0; r < 4; r++)
    for (let c = 0; c < 4; c++) {
      if (!grid[r][c]) return false
      if (r + 1 < 4 && grid[r + 1][c] === grid[r][c]) return false
      if (c + 1 < 4 && grid[r][c + 1] === grid[r][c]) return false
    }
  return true
}

// ─── Tile styling ─────────────────────────────────────────────────────────────
const TILE_COLORS: Record<number, { bg: string; fg: string }> = {
  2:    { bg: '#eee4da', fg: '#776e65' },
  4:    { bg: '#ede0c8', fg: '#776e65' },
  8:    { bg: '#f2b179', fg: '#f9f6f2' },
  16:   { bg: '#f59563', fg: '#f9f6f2' },
  32:   { bg: '#f67c5f', fg: '#f9f6f2' },
  64:   { bg: '#f65e3b', fg: '#f9f6f2' },
  128:  { bg: '#edcf72', fg: '#f9f6f2' },
  256:  { bg: '#edcc61', fg: '#f9f6f2' },
  512:  { bg: '#edc850', fg: '#f9f6f2' },
  1024: { bg: '#edc53f', fg: '#f9f6f2' },
  2048: { bg: '#edc22e', fg: '#f9f6f2' },
}

function tileStyle(value: number | null) {
  if (!value) return { backgroundColor: 'rgba(255,255,255,0.05)', color: 'transparent' }
  const c = TILE_COLORS[value] ?? { bg: '#3c3a32', fg: '#f9f6f2' }
  return { backgroundColor: c.bg, color: c.fg, boxShadow: value === 2048 ? '0 0 20px #edc22e88' : undefined }
}

function tileFontSize(value: number | null): string {
  if (!value) return '2rem'
  if (value >= 1024) return '1.1rem'
  if (value >= 128)  return '1.5rem'
  return '2rem'
}

// ─── Component ────────────────────────────────────────────────────────────────
export default function Game2048() {
  const [grid, setGrid]           = useState<Grid>(initGrid)
  const [score, setScore]         = useState(0)
  const [best, setBest]           = useState(0)
  const [won, setWon]             = useState(false)
  const [lost, setLost]           = useState(false)
  const [keepPlaying, setKeepPlaying] = useState(false)
  const [scoreAnim, setScoreAnim] = useState<number | null>(null)
  const touchRef = useRef<{ x: number; y: number } | null>(null)

  // Persist best score
  useEffect(() => {
    const stored = localStorage.getItem('2048-best')
    if (stored) setBest(Number(stored))
  }, [])
  useEffect(() => {
    localStorage.setItem('2048-best', String(best))
  }, [best])

  const handleMove = useCallback((dir: Direction) => {
    if (lost || (won && !keepPlaying)) return

    const { grid: newGrid, score: gained, moved } = applyMove(grid, dir)
    if (!moved) return

    const withNew = addRandomTile(newGrid)
    const newScore = score + gained

    setGrid(withNew)
    setScore(newScore)
    if (gained > 0) {
      setBest(b => Math.max(b, newScore))
      setScoreAnim(gained)
      setTimeout(() => setScoreAnim(null), 600)
    }
    if (!won && !keepPlaying && hasWon(withNew)) setWon(true)
    if (hasLost(withNew)) setLost(true)
  }, [grid, score, lost, won, keepPlaying])

  // Keyboard control
  useEffect(() => {
    const MAP: Record<string, Direction> = {
      ArrowLeft: 'left', ArrowRight: 'right',
      ArrowUp: 'up',     ArrowDown: 'down',
    }
    const onKey = (e: KeyboardEvent) => {
      if (MAP[e.key]) { e.preventDefault(); handleMove(MAP[e.key]) }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [handleMove])

  // Touch / swipe control
  const onTouchStart = (e: React.TouchEvent) => {
    const { clientX, clientY } = e.touches[0]
    touchRef.current = { x: clientX, y: clientY }
  }
  const onTouchEnd = (e: React.TouchEvent) => {
    if (!touchRef.current) return
    const dx = e.changedTouches[0].clientX - touchRef.current.x
    const dy = e.changedTouches[0].clientY - touchRef.current.y
    touchRef.current = null
    if (Math.abs(dx) < 30 && Math.abs(dy) < 30) return
    if (Math.abs(dx) > Math.abs(dy)) handleMove(dx > 0 ? 'right' : 'left')
    else handleMove(dy > 0 ? 'down' : 'up')
  }

  const restart = () => {
    setGrid(initGrid())
    setScore(0)
    setWon(false)
    setLost(false)
    setKeepPlaying(false)
    setScoreAnim(null)
  }

  return (
    <div className="min-h-screen flex flex-col items-center justify-center p-4"
         style={{ background: 'linear-gradient(135deg, #0f172a 0%, #1a1035 100%)' }}>
      <div className="w-full" style={{ maxWidth: 420 }}>

        {/* ── Title + Scores ── */}
        <div className="flex items-start justify-between mb-5">
          <div>
            <h1 className="font-black text-text-primary leading-none"
                style={{ fontSize: '3rem', letterSpacing: '-2px' }}>
              2048
            </h1>
            <p className="text-text-tertiary text-sm mt-1">合并方块，达到&nbsp;<span className="text-yellow-400 font-semibold">2048</span>！</p>
          </div>

          <div className="flex gap-2 mt-1">
            {/* Score */}
            <div className="relative rounded-xl px-4 py-2 text-center min-w-[72px]"
                 style={{ background: '#1e293b', border: '1px solid #334155' }}>
              <div className="text-text-tertiary text-xs uppercase tracking-widest mb-1">得分</div>
              <div className="text-text-primary font-bold text-xl leading-none">{score}</div>
              {scoreAnim && (
                <div key={scoreAnim + Date.now()}
                     className="absolute -top-5 left-1/2 -translate-x-1/2 text-yellow-400 font-bold text-sm animate-bounce pointer-events-none">
                  +{scoreAnim}
                </div>
              )}
            </div>
            {/* Best */}
            <div className="rounded-xl px-4 py-2 text-center min-w-[72px]"
                 style={{ background: '#1e293b', border: '1px solid #334155' }}>
              <div className="text-text-tertiary text-xs uppercase tracking-widest mb-1">最佳</div>
              <div className="text-yellow-400 font-bold text-xl leading-none">{best}</div>
            </div>
          </div>
        </div>

        {/* ── New game button ── */}
        <div className="flex justify-end mb-3">
          <button onClick={restart}
                  className="text-sm font-semibold px-5 py-2 rounded-xl transition-all active:scale-95"
                  style={{ background: '#6366f1', color: '#fff' }}>
            新游戏
          </button>
        </div>

        {/* ── Game board ── */}
        <div className="relative rounded-2xl p-3 select-none"
             style={{ background: '#1e293b', border: '2px solid #334155' }}
             onTouchStart={onTouchStart}
             onTouchEnd={onTouchEnd}>

          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4,1fr)', gap: 10 }}>
            {grid.flat().map((cell, i) => (
              <div key={i}
                   className="flex items-center justify-center font-black rounded-xl transition-all duration-100"
                   style={{
                     aspectRatio: '1',
                     fontSize: tileFontSize(cell),
                     ...tileStyle(cell),
                   }}>
                {cell ?? ''}
              </div>
            ))}
          </div>

          {/* ── Win overlay ── */}
          {won && !keepPlaying && (
            <div className="absolute inset-0 rounded-2xl flex flex-col items-center justify-center gap-4"
                 style={{ background: 'rgba(237,194,46,0.93)' }}>
              <div className="text-5xl">🎉</div>
              <div className="text-3xl font-black" style={{ color: '#78350f' }}>恭喜你赢了！</div>
              <div className="font-medium" style={{ color: '#92400e' }}>你达到了 2048！</div>
              <div className="flex gap-3 mt-1">
                <button onClick={() => setKeepPlaying(true)}
                        className="px-5 py-2 rounded-xl font-semibold text-white transition-all active:scale-95"
                        style={{ background: '#92400e' }}>
                  继续游戏
                </button>
                <button onClick={restart}
                        className="px-5 py-2 rounded-xl font-semibold transition-all active:scale-95"
                        style={{ background: '#fff', color: '#92400e' }}>
                  再来一局
                </button>
              </div>
            </div>
          )}

          {/* ── Lose overlay ── */}
          {lost && (
            <div className="absolute inset-0 rounded-2xl flex flex-col items-center justify-center gap-4"
                 style={{ background: 'rgba(15,23,42,0.92)' }}>
              <div className="text-5xl">😢</div>
              <div className="text-3xl font-black text-text-primary">游戏结束</div>
              <div className="text-text-secondary">最终得分：<span className="text-yellow-400 font-bold">{score}</span></div>
              <button onClick={restart}
                      className="mt-1 px-8 py-3 rounded-xl font-bold text-white transition-all active:scale-95"
                      style={{ background: '#6366f1' }}>
                再来一局
              </button>
            </div>
          )}
        </div>

        {/* ── D-pad for non-keyboard users ── */}
        <div className="flex flex-col items-center gap-2 mt-6">
          <button onClick={() => handleMove('up')}   className="dpad-btn">↑</button>
          <div className="flex gap-2">
            <button onClick={() => handleMove('left')}  className="dpad-btn">←</button>
            <button onClick={() => handleMove('down')}  className="dpad-btn">↓</button>
            <button onClick={() => handleMove('right')} className="dpad-btn">→</button>
          </div>
        </div>

        {/* ── Rules ── */}
        <div className="mt-6 rounded-xl p-4 text-sm"
             style={{ background: '#1e293b', border: '1px solid #334155' }}>
          <p className="font-semibold text-text-secondary mb-2">📖 玩法说明</p>
          <ul className="text-text-tertiary space-y-1 list-none">
            <li>• 使用 <span className="text-text-secondary">方向键</span> 或屏幕上的箭头按钮移动方块</li>
            <li>• 移动设备可 <span className="text-text-secondary">滑动</span> 屏幕来控制</li>
            <li>• 相同数字相撞会 <span className="text-text-secondary">合并</span> 并翻倍</li>
            <li>• 合并后获得对应分数，目标达到 <span className="text-yellow-400 font-semibold">2048</span></li>
          </ul>
        </div>

      </div>

      <style>{`
        .dpad-btn {
          width: 52px; height: 52px;
          display: flex; align-items: center; justify-content: center;
          border-radius: 12px;
          background: #1e293b;
          border: 2px solid #334155;
          color: #f8fafc;
          font-size: 1.25rem;
          cursor: pointer;
          transition: all 0.1s;
          user-select: none;
        }
        .dpad-btn:hover  { background: #334155; }
        .dpad-btn:active { transform: scale(0.92); }
      `}</style>
    </div>
  )
}
