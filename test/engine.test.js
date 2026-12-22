// Run with: node --test
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const S = require('../engine.js');

// Small seeded generator (mulberry32) so failures are reproducible.
function seeded(seed) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const parse = (s) => [...s].map(Number);

test('solves a known puzzle', () => {
  const puzzle = parse('530070000600195000098000060800060003400803001700020006060000280000419005000080079');
  const expected = parse('534678912672195348198342567859761423426853791713924856961537284287419635345286179');
  assert.deepEqual(S.solve(puzzle), expected);
  assert.equal(S.countSolutions(puzzle), 1);
  assert.equal(S.grade(puzzle), 1);
});

test('detects puzzles with several solutions', () => {
  assert.equal(S.countSolutions(new Array(81).fill(0)), 2);
  assert.equal(S.grade(new Array(81).fill(0)), null);
});

test('flags every cell in a conflict', () => {
  const board = new Array(81).fill(0);
  board[0] = board[8] = 5;
  board[40] = 5;
  assert.deepEqual([...S.conflicts(board)], [0, 8]);
});

for (const [name, { tier, clues }] of Object.entries(S.DIFFICULTIES)) {
  test(`${name} puzzles are unique, solvable by logic and correctly graded`, () => {
    for (let seed = 1; seed <= 40; seed++) {
      const { puzzle, solution } = S.generate(name, seeded(seed));
      assert.equal(S.countSolutions(puzzle), 1, `seed ${seed}: not unique`);
      assert.deepEqual(S.solve(puzzle), solution, `seed ${seed}: wrong solution`);
      assert.equal(S.conflicts(solution).size, 0);
      assert.equal(S.grade(puzzle), tier, `seed ${seed}: wrong tier`);
      if (clues) assert.equal(puzzle.filter(Boolean).length, clues);
    }
  });
}

// Plays whole games from hints alone, checking every claim against the solution.
test('hints explain every digit without ruling out a correct one', () => {
  const seen = new Set();
  for (const name of Object.keys(S.DIFFICULTIES)) {
    for (let seed = 1; seed <= 40; seed++) {
      const { puzzle, solution } = S.generate(name, seeded(seed));
      const board = puzzle.slice();
      while (board.includes(0)) {
        const plan = S.explain(board);
        assert.ok(plan, `${name} seed ${seed}: no explanation`);
        const cand = S.candidates(board);
        for (const step of plan.steps) {
          seen.add(step.name);
          assert.deepEqual(step.before, cand);
          for (const [i, mask] of step.needs) {
            assert.equal(cand[i] & mask, 0, `${step.name} relies on a step that was left out`);
          }
          assert.ok(step.targets.some((i) => cand[i] & step.remove), `${step.name} does nothing`);
          for (const i of step.targets) {
            if (!board[i]) assert.equal(step.remove & S.bit(solution[i]), 0, `${step.name} is wrong`);
            cand[i] &= ~step.remove;
          }
        }
        const { index, digit, kind } = plan.single;
        assert.equal(digit, solution[index]);
        if (kind === 'naked') {
          assert.equal(cand[index], S.bit(digit));
        } else {
          const unitOf = { row: S.rowOf, column: S.colOf, box: S.boxOf }[kind];
          const places = cand.filter((m, i) => m & S.bit(digit) && unitOf(i) === unitOf(index));
          assert.equal(places.length, 1);
        }
        board[index] = digit;
      }
    }
  }
  assert.deepEqual([...seen].sort(), [
    'Hidden pair', 'Locked candidates', 'Naked pair', 'Naked triple', 'X-wing', 'XY-wing',
  ]);
});

test('share codes bring back the same puzzle, solution and difficulty', () => {
  for (const name of Object.keys(S.DIFFICULTIES)) {
    for (let seed = 1; seed <= 40; seed++) {
      const game = S.generate(name, seeded(seed));
      const code = S.encodePuzzle(game.puzzle);
      assert.match(code, /^[0-9a-z]{1,53}$/);
      assert.deepEqual(S.decodePuzzle(code), game);
      assert.equal(S.decodePuzzle(code.slice(0, -1)), null, 'cut short');
    }
  }
});

test('bad share codes are rejected', () => {
  const { solution } = S.generate('easy', seeded(1));
  const twice = new Array(81).fill(0);
  twice[0] = twice[1] = 5;
  for (const code of ['', '0', '!!', 'z'.repeat(53), 'z'.repeat(500),
    S.encodePuzzle(solution), S.encodePuzzle(twice)]) {
    assert.equal(S.decodePuzzle(code), null, code);
  }
});
