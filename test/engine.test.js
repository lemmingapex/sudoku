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
