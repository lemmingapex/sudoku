# sudoku

A sudoku game that runs entirely in the browser. No build step and no dependencies.

**Play:** https://lemmingapex.github.io/sudoku/

- Four difficulty levels. Puzzles are generated on the spot, always have exactly one solution, and never need guessing.
- Notes, one-tap filling of all candidates, undo/redo, hints that show you where to look and name the technique before giving the digit away, and optional mistake checking.
- Hold a number to lock it, then tap cells to fill it in. Double-tap a cell with one note left to fill in that digit.
- Restart the current puzzle from the New game menu.
- Share a puzzle with a link. The link holds the puzzle itself, so it always opens the same one.
- Your game and best times are saved in the browser. Times only count when you use no hints and haven't restarted the puzzle.
- To clear everything it has saved (it asks first), open the page with `?reset` at the end of the address: https://lemmingapex.github.io/sudoku/?reset
- Works with touch, mouse or keyboard, in light and dark mode.
- Set in [Atkinson Hyperlegible Next](https://www.brailleinstitute.org/freefont/), a font made to be easy to read, with a color for each digit.

## Difficulty

| Level | Clues | What it takes |
| --- | --- | --- |
| Easy | 40 | Singles |
| Medium | 31 | Singles |
| Hard | about 25 | Locked candidates or naked pairs |
| Expert | about 25 | Hidden pairs, naked triples, X-wings or XY-wings |

## Development

Open `index.html` in a browser to play locally. Run the engine tests with `node --test`.

- `engine.js`: generating, solving and grading puzzles
- `game.js`: the interface
- `style.css`: the styling
- `fonts/`: the typeface and its license (SIL Open Font License)

## Deployment

GitHub Pages serves the repository root: **Settings → Pages → Deploy from a branch → `main` / `(root)`**.
