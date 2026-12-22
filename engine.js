// Sudoku engine: generation, solving and difficulty grading. No DOM access.
// A board is an array of 81 numbers, row by row, with 0 for an empty cell.
// Candidates are bitmasks: bit (d - 1) is set when digit d is still possible.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.Sudoku = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const ALL = 0x1ff;
  const range = (n) => Array.from({ length: n }, (_, i) => i);
  const rowOf = (i) => Math.floor(i / 9);
  const colOf = (i) => i % 9;
  const boxOf = (i) => Math.floor(rowOf(i) / 3) * 3 + Math.floor(colOf(i) / 3);
  const bit = (d) => 1 << (d - 1);
  const digitOf = (mask) => 32 - Math.clz32(mask);

  function popcount(mask) {
    let n = 0;
    for (; mask; mask &= mask - 1) n++;
    return n;
  }

  const ROWS = range(9).map((r) => range(81).filter((i) => rowOf(i) === r));
  const COLS = range(9).map((c) => range(81).filter((i) => colOf(i) === c));
  const BOXES = range(9).map((b) => range(81).filter((i) => boxOf(i) === b));
  const UNITS = [...ROWS, ...COLS, ...BOXES];
  const PEERS = range(81).map((i) =>
    range(81).filter(
      (j) => j !== i && (rowOf(i) === rowOf(j) || colOf(i) === colOf(j) || boxOf(i) === boxOf(j))
    )
  );
  const PEER_SETS = PEERS.map((p) => new Set(p));

  // Every ordered (box, line) and (line, box) pair that overlaps, split into
  // the shared cells and the cells belonging to only one side.
  const OVERLAPS = [];
  for (const box of BOXES) {
    for (const line of [...ROWS, ...COLS]) {
      const shared = box.filter((i) => line.includes(i));
      if (!shared.length) continue;
      const boxOnly = box.filter((i) => !shared.includes(i));
      const lineOnly = line.filter((i) => !shared.includes(i));
      OVERLAPS.push({ shared, from: boxOnly, to: lineOnly });
      OVERLAPS.push({ shared, from: lineOnly, to: boxOnly });
    }
  }

  function combinations(items, n) {
    if (n === 0) return [[]];
    const out = [];
    for (let i = 0; i <= items.length - n; i++) {
      for (const rest of combinations(items.slice(i + 1), n - 1)) out.push([items[i], ...rest]);
    }
    return out;
  }

  function candidates(board) {
    return board.map((v, i) => {
      if (v) return 0;
      let mask = ALL;
      for (const p of PEERS[i]) if (board[p]) mask &= ~bit(board[p]);
      return mask;
    });
  }

  // ---- Brute-force search -------------------------------------------------

  function shuffle(items, rng) {
    const a = items.slice();
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
  }

  // Finds up to `limit` solutions, always branching on the most constrained
  // cell. Passing an rng randomises digit order, which is how grids are made.
  function search(board, limit, rng) {
    const work = board.slice();
    const found = [];
    const step = () => {
      let best = -1;
      let bestMask = 0;
      let bestCount = 10;
      for (let i = 0; i < 81; i++) {
        if (work[i]) continue;
        let mask = ALL;
        for (const p of PEERS[i]) if (work[p]) mask &= ~bit(work[p]);
        const n = popcount(mask);
        if (n < bestCount) {
          best = i;
          bestMask = mask;
          bestCount = n;
          if (n <= 1) break;
        }
      }
      if (best === -1) {
        found.push(work.slice());
        return;
      }
      let digits = range(9).map((d) => d + 1).filter((d) => bestMask & bit(d));
      if (rng) digits = shuffle(digits, rng);
      for (const d of digits) {
        work[best] = d;
        step();
        if (found.length >= limit) break;
      }
      work[best] = 0;
    };
    step();
    return found;
  }

  const countSolutions = (board, limit = 2) => search(board, limit).length;
  const solve = (board) => search(board, 1)[0] || null;

  // ---- Logical techniques -------------------------------------------------

  function findSingle(board, cand) {
    for (let i = 0; i < 81; i++) {
      if (!board[i] && popcount(cand[i]) === 1) {
        return { index: i, digit: digitOf(cand[i]), kind: 'naked' };
      }
    }
    for (let u = 0; u < 27; u++) {
      let once = 0;
      let twice = 0;
      for (const i of UNITS[u]) {
        twice |= once & cand[i];
        once |= cand[i];
      }
      const unique = once & ~twice;
      if (unique) {
        const mask = unique & -unique;
        return {
          index: UNITS[u].find((i) => cand[i] & mask),
          digit: digitOf(mask),
          kind: u < 9 ? 'row' : u < 18 ? 'column' : 'box',
        };
      }
    }
    return null;
  }

  // Clears `mask` from the given cells; reports whether anything changed.
  function eliminate(cand, cells, mask) {
    let changed = false;
    for (const i of cells) {
      if (cand[i] & mask) {
        cand[i] &= ~mask;
        changed = true;
      }
    }
    return changed;
  }

  function lockedCandidates(cand) {
    for (const { shared, from, to } of OVERLAPS) {
      let mask = 0;
      for (const i of shared) mask |= cand[i];
      for (const i of from) mask &= ~cand[i];
      if (mask && eliminate(cand, to, mask)) return true;
    }
    return false;
  }

  function nakedSubset(cand, n) {
    for (const unit of UNITS) {
      const cells = unit.filter((i) => cand[i] && popcount(cand[i]) <= n);
      for (const combo of combinations(cells, n)) {
        const mask = combo.reduce((m, i) => m | cand[i], 0);
        if (popcount(mask) !== n) continue;
        if (eliminate(cand, unit.filter((i) => !combo.includes(i)), mask)) return true;
      }
    }
    return false;
  }

  function hiddenPair(cand) {
    for (const unit of UNITS) {
      const places = [];
      for (let d = 1; d <= 9; d++) {
        const cells = unit.filter((i) => cand[i] & bit(d));
        if (cells.length === 2) places.push({ d, cells });
      }
      for (const [a, b] of combinations(places, 2)) {
        if (a.cells[0] !== b.cells[0] || a.cells[1] !== b.cells[1]) continue;
        if (eliminate(cand, a.cells, ALL & ~(bit(a.d) | bit(b.d)))) return true;
      }
    }
    return false;
  }

  function xWing(cand) {
    for (const [lines, crossOf, crosses] of [[ROWS, colOf, COLS], [COLS, rowOf, ROWS]]) {
      for (let d = 1; d <= 9; d++) {
        const pairs = lines
          .map((line) => line.filter((i) => cand[i] & bit(d)))
          .filter((cells) => cells.length === 2);
        for (const [a, b] of combinations(pairs, 2)) {
          if (crossOf(a[0]) !== crossOf(b[0]) || crossOf(a[1]) !== crossOf(b[1])) continue;
          const corners = [...a, ...b];
          const targets = [...crosses[crossOf(a[0])], ...crosses[crossOf(a[1])]];
          if (eliminate(cand, targets.filter((i) => !corners.includes(i)), bit(d))) return true;
        }
      }
    }
    return false;
  }

  function xyWing(cand) {
    const isPair = (i) => popcount(cand[i]) === 2;
    for (let pivot = 0; pivot < 81; pivot++) {
      if (!isPair(pivot)) continue;
      const wings = PEERS[pivot].filter((i) => isPair(i) && popcount(cand[i] & cand[pivot]) === 1);
      for (const [a, b] of combinations(wings, 2)) {
        const z = cand[a] & cand[b] & ~cand[pivot];
        if (!z || (cand[a] | cand[b] | cand[pivot]) !== (cand[pivot] | z)) continue;
        if ((cand[a] & cand[pivot]) === (cand[b] & cand[pivot])) continue;
        if (eliminate(cand, PEERS[a].filter((i) => PEER_SETS[b].has(i)), z)) return true;
      }
    }
    return false;
  }

  // Eliminations grouped by tier. Tier 1 is singles only, handled separately.
  const TECHNIQUES = [
    { tier: 2, apply: lockedCandidates },
    { tier: 2, apply: (c) => nakedSubset(c, 2) },
    { tier: 3, apply: hiddenPair },
    { tier: 3, apply: (c) => nakedSubset(c, 3) },
    { tier: 3, apply: xWing },
    { tier: 3, apply: xyWing },
  ];

  // Solves without guessing, using techniques up to `maxTier`. Returns the
  // hardest tier needed, or null when logic alone gets stuck. Because no step
  // guesses, a puzzle solved this way has exactly one solution.
  function grade(puzzle, maxTier = 3) {
    const board = puzzle.slice();
    const cand = candidates(board);
    let left = board.filter((v) => !v).length;
    let hardest = 1;
    while (left) {
      const single = findSingle(board, cand);
      if (single) {
        const { index, digit } = single;
        board[index] = digit;
        cand[index] = 0;
        for (const p of PEERS[index]) cand[p] &= ~bit(digit);
        left--;
        continue;
      }
      const used = TECHNIQUES.find((t) => t.tier <= maxTier && t.apply(cand));
      if (!used) return null;
      hardest = Math.max(hardest, used.tier);
    }
    return hardest;
  }

  // ---- Generation ---------------------------------------------------------

  // `tier` is the technique level a puzzle must require; `clues` is where
  // digging stops (0 means keep going until nothing else can be removed).
  const DIFFICULTIES = {
    easy: { label: 'Easy', tier: 1, clues: 40 },
    medium: { label: 'Medium', tier: 1, clues: 31 },
    hard: { label: 'Hard', tier: 2, clues: 0 },
    expert: { label: 'Expert', tier: 3, clues: 0 },
  };

  function generate(difficulty, rng = Math.random) {
    const { tier, clues } = DIFFICULTIES[difficulty];
    for (;;) {
      const solution = search(new Array(81).fill(0), 1, rng)[0];
      const puzzle = solution.slice();
      let left = 81;
      for (const i of shuffle(range(81), rng)) {
        if (left <= clues) break;
        puzzle[i] = 0;
        if (grade(puzzle, tier) === null) puzzle[i] = solution[i];
        else left--;
      }
      const reachedClues = !clues || left === clues;
      if (reachedClues && grade(puzzle, tier) === tier) return { puzzle, solution, difficulty };
    }
  }

  // Cells whose digit is repeated in the same row, column or box.
  function conflicts(board) {
    const bad = new Set();
    for (let i = 0; i < 81; i++) {
      if (board[i] && PEERS[i].some((p) => board[p] === board[i])) bad.add(i);
    }
    return bad;
  }

  return {
    DIFFICULTIES, PEERS, PEER_SETS, rowOf, colOf, boxOf, bit,
    candidates, conflicts, countSolutions, solve, findSingle, grade, generate,
  };
});
