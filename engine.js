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

  const KINDS = ['row', 'column', 'box'];
  const kindOf = (u) => KINDS[Math.floor(u / 9)];

  // Every box and line that overlap, in both directions: when a digit's only
  // places in `from` are shared with `to`, the rest of `to` can't have it.
  const OVERLAPS = [];
  for (let box = 18; box < 27; box++) {
    for (let line = 0; line < 18; line++) {
      if (!UNITS[box].some((i) => UNITS[line].includes(i))) continue;
      OVERLAPS.push({ from: box, to: line }, { from: line, to: box });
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

  const without = (cells, excluded) => cells.filter((i) => !excluded.includes(i));

  // Each finder below looks for one pattern and returns a step, or null:
  //   name     technique name
  //   cells    the cells that form the pattern
  //   digits   mask of the digits the pattern is about
  //   targets  cells that lose the candidates in `remove`
  //   needs    [cell, mask] pairs: candidates that had to be gone already for
  //            the pattern to hold, used to trace which steps depend on which
  // plus whatever else is needed to describe it. Patterns that would not
  // remove anything are skipped.
  const removesAny = (cand, targets, mask) => targets.some((i) => cand[i] & mask);
  const absent = (cells, mask) => cells.map((i) => [i, mask]);
  const onlyThese = (cand, cells) => cells.map((i) => [i, ALL & ~cand[i]]);

  function lockedCandidates(cand) {
    for (const { from, to } of OVERLAPS) {
      const shared = UNITS[from].filter((i) => UNITS[to].includes(i));
      let mask = 0;
      for (const i of shared) mask |= cand[i];
      for (const i of UNITS[from]) if (!shared.includes(i)) mask &= ~cand[i];
      const targets = without(UNITS[to], shared);
      for (let d = 1; d <= 9; d++) {
        if (!(mask & bit(d)) || !removesAny(cand, targets, bit(d))) continue;
        const cells = shared.filter((i) => cand[i] & bit(d));
        return {
          name: 'Locked candidates', cells, digits: bit(d), targets, remove: bit(d),
          needs: absent(without(UNITS[from], cells), bit(d)),
          kind: kindOf(from), otherKind: kindOf(to),
        };
      }
    }
    return null;
  }

  function nakedSubset(cand, n) {
    for (let u = 0; u < 27; u++) {
      const options = UNITS[u].filter((i) => cand[i] && popcount(cand[i]) <= n);
      for (const cells of combinations(options, n)) {
        const digits = cells.reduce((m, i) => m | cand[i], 0);
        if (popcount(digits) !== n) continue;
        const targets = without(UNITS[u], cells);
        if (!removesAny(cand, targets, digits)) continue;
        return {
          name: n === 2 ? 'Naked pair' : 'Naked triple', cells, digits, targets, remove: digits,
          needs: onlyThese(cand, cells), kind: kindOf(u),
        };
      }
    }
    return null;
  }

  function hiddenPair(cand) {
    for (let u = 0; u < 27; u++) {
      const places = [];
      for (let d = 1; d <= 9; d++) {
        const cells = UNITS[u].filter((i) => cand[i] & bit(d));
        if (cells.length === 2) places.push({ d, cells });
      }
      for (const [a, b] of combinations(places, 2)) {
        const { cells } = a;
        if (cells[0] !== b.cells[0] || cells[1] !== b.cells[1]) continue;
        const digits = bit(a.d) | bit(b.d);
        if (!removesAny(cand, cells, ALL & ~digits)) continue;
        return {
          name: 'Hidden pair', cells, digits, targets: cells, remove: ALL & ~digits,
          needs: absent(without(UNITS[u], cells), digits), kind: kindOf(u),
        };
      }
    }
    return null;
  }

  function xWing(cand) {
    for (const [lines, crossOf, crosses, kind, otherKind] of [
      [ROWS, colOf, COLS, 'row', 'column'],
      [COLS, rowOf, ROWS, 'column', 'row'],
    ]) {
      for (let d = 1; d <= 9; d++) {
        const pairs = [];
        for (const line of lines) {
          const cells = line.filter((i) => cand[i] & bit(d));
          if (cells.length === 2) pairs.push({ line, cells });
        }
        for (const [a, b] of combinations(pairs, 2)) {
          const [c1, c2] = a.cells.map(crossOf);
          if (c1 !== crossOf(b.cells[0]) || c2 !== crossOf(b.cells[1])) continue;
          const cells = [...a.cells, ...b.cells];
          const targets = without([...crosses[c1], ...crosses[c2]], cells);
          if (!removesAny(cand, targets, bit(d))) continue;
          return {
            name: 'X-wing', cells, digits: bit(d), targets, remove: bit(d),
            needs: absent(without([...a.line, ...b.line], cells), bit(d)), kind, otherKind,
          };
        }
      }
    }
    return null;
  }

  function xyWing(cand) {
    const isPair = (i) => popcount(cand[i]) === 2;
    for (let pivot = 0; pivot < 81; pivot++) {
      if (!isPair(pivot)) continue;
      const wings = PEERS[pivot].filter((i) => isPair(i) && popcount(cand[i] & cand[pivot]) === 1);
      for (const [a, b] of combinations(wings, 2)) {
        const z = cand[a] & cand[b] & ~cand[pivot];
        if (!z || (cand[a] & cand[pivot]) === (cand[b] & cand[pivot])) continue;
        const targets = PEERS[a].filter((i) => PEER_SETS[b].has(i));
        if (!removesAny(cand, targets, z)) continue;
        const cells = [pivot, a, b];
        return {
          name: 'XY-wing', cells, digits: z, targets, remove: z,
          needs: onlyThese(cand, cells), pivot,
        };
      }
    }
    return null;
  }

  // Techniques beyond singles, easiest first. Singles are tier 1.
  const TECHNIQUES = [
    { tier: 2, find: lockedCandidates },
    { tier: 2, find: (c) => nakedSubset(c, 2) },
    { tier: 3, find: hiddenPair },
    { tier: 3, find: (c) => nakedSubset(c, 3) },
    { tier: 3, find: xWing },
    { tier: 3, find: xyWing },
  ];

  function findStep(cand, maxTier) {
    for (const { tier, find } of TECHNIQUES) {
      const step = tier <= maxTier && find(cand);
      if (step) return { ...step, tier };
    }
    return null;
  }

  function applyStep(cand, { targets, remove }) {
    for (const i of targets) cand[i] &= ~remove;
  }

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
      const step = findStep(cand, maxTier);
      if (!step) return null;
      applyStep(cand, step);
      hardest = Math.max(hardest, step.tier);
    }
    return hardest;
  }

  // Works out the next digit on a board and how to get there. Returns
  // { steps, single }: `steps` holds only the eliminations that the single
  // depends on, each with `before`, the candidates just before it applies.
  // Returns null if these techniques can't find another digit.
  function explain(board) {
    const start = candidates(board);
    const cand = start.slice();
    const all = [];
    const removedBy = new Map(); // "cell:digit" -> the step that removed it
    const key = (i, d) => `${i}:${d}`;

    let single;
    while (!(single = findSingle(board, cand))) {
      const step = findStep(cand, 3);
      if (!step) return null;
      for (const i of step.targets) {
        for (let d = 1; d <= 9; d++) {
          if (cand[i] & step.remove & bit(d)) removedBy.set(key(i, d), step);
        }
      }
      applyStep(cand, step);
      all.push(step);
    }

    // Trace back from the single to the steps it relies on.
    const { index, digit, kind } = single;
    const queue = kind === 'naked'
      ? [[index, ALL & ~bit(digit)]]
      : absent(without(UNITS.find((u, n) => kindOf(n) === kind && u.includes(index)), [index]), bit(digit));
    const used = new Set();
    while (queue.length) {
      const [i, mask] = queue.pop();
      for (let d = 1; d <= 9; d++) {
        const step = mask & bit(d) && removedBy.get(key(i, d));
        if (step && !used.has(step)) {
          used.add(step);
          queue.push(...step.needs);
        }
      }
    }

    const replay = start.slice();
    const steps = all.filter((step) => used.has(step)).map((step) => {
      const before = replay.slice();
      applyStep(replay, step);
      return { ...step, before };
    });
    return { steps, single };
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

  // ---- Sharing ------------------------------------------------------------

  function difficultyOf(puzzle) {
    const tier = grade(puzzle);
    const clues = puzzle.filter(Boolean).length;
    const options = Object.keys(DIFFICULTIES).filter((id) => DIFFICULTIES[id].tier === tier);
    return options.find((id) => clues >= DIFFICULTIES[id].clues) || options.pop() || null;
  }

  // A share code is the puzzle's 81 digits read as one number, in base 36. It
  // holds the puzzle itself, so links outlive any change to the generator.
  const encodePuzzle = (puzzle) => BigInt(puzzle.join('')).toString(36);

  // Returns { puzzle, solution, difficulty }, or null if the code isn't a
  // proper puzzle that logic can solve.
  function decodePuzzle(code) {
    if (!/^[0-9a-z]{1,53}$/i.test(code)) return null;
    let number = 0n;
    for (const c of code) number = number * 36n + BigInt(parseInt(c, 36));
    const digits = number.toString().padStart(81, '0');
    if (digits.length > 81) return null;
    const puzzle = [...digits].map(Number);
    if (!puzzle.includes(0) || conflicts(puzzle).size) return null;
    const difficulty = difficultyOf(puzzle);
    const solution = difficulty && solve(puzzle);
    return solution ? { puzzle, solution, difficulty } : null;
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
    candidates, conflicts, countSolutions, solve, grade, explain, generate,
    encodePuzzle, decodePuzzle,
  };
});
