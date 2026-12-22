// Sudoku UI: state, input, rendering and persistence.
(function () {
  'use strict';

  const S = window.Sudoku;
  const $ = (id) => document.getElementById(id);
  const root = document.querySelector('.game');
  const DIGITS = [1, 2, 3, 4, 5, 6, 7, 8, 9];
  const PAUSE_ICON = 'M4 3h3v10H4zM9 3h3v10H9z';
  const PLAY_ICON = 'M4 2.5v11l9-5.5z';

  // ---- Storage ------------------------------------------------------------

  // Storage can be unavailable (private mode, blocked cookies); the game
  // still works then, it just won't be remembered.
  const store = {
    get(key) {
      try {
        return JSON.parse(localStorage.getItem('sudoku.' + key));
      } catch {
        return null;
      }
    },
    set(key, value) {
      try {
        localStorage.setItem('sudoku.' + key, JSON.stringify(value));
      } catch { /* not remembered */ }
    },
  };

  const best = store.get('best') || {};
  const settings = { showMistakes: false, ...store.get('settings') };

  // ---- State --------------------------------------------------------------

  let game = null; // { puzzle, solution, difficulty, values, notes, seconds, hints, done }
  let undoStack = [];
  let redoStack = [];
  let selected = 40;
  let notesMode = false;
  let paused = false;

  const save = () => store.set('game', game);
  const canPlay = () => !paused && !game.done;

  function isValidSave(g) {
    const isBoard = (b) => Array.isArray(b) && b.length === 81;
    return Boolean(
      g && isBoard(g.puzzle) && isBoard(g.solution) && isBoard(g.values) && isBoard(g.notes) &&
      S.DIFFICULTIES[g.difficulty]
    );
  }

  function newGame(difficulty) {
    const { puzzle, solution } = S.generate(difficulty);
    game = {
      puzzle, solution, difficulty,
      values: puzzle.slice(),
      notes: new Array(81).fill(0),
      seconds: 0, hints: 0, done: false,
    };
    undoStack = [];
    redoStack = [];
    notesMode = false;
    paused = false;
    selected = puzzle.indexOf(0);
    save();
    say('');
    render();
  }

  // ---- Moves --------------------------------------------------------------

  const snapshot = () => ({ values: game.values.slice(), notes: game.notes.slice(), selected });

  // Runs a change to the board as one undoable step.
  function commit(change) {
    undoStack.push(snapshot());
    redoStack = [];
    change();
    say('');
    checkFinished();
    save();
    render();
  }

  function travel(from, to) {
    if (!canPlay() || !from.length) return;
    to.push(snapshot());
    const state = from.pop();
    game.values = state.values;
    game.notes = state.notes;
    selected = state.selected;
    say('');
    save();
    render();
  }
  const undo = () => travel(undoStack, redoStack);
  const redo = () => travel(redoStack, undoStack);

  function place(index, digit) {
    game.values[index] = digit;
    game.notes[index] = 0;
    for (const p of S.PEERS[index]) game.notes[p] &= ~S.bit(digit);
  }

  function enter(digit, asNote) {
    if (!canPlay() || game.puzzle[selected]) return;
    if (asNote) {
      if (game.values[selected]) return;
      commit(() => { game.notes[selected] ^= S.bit(digit); });
    } else if (game.values[selected] === digit) {
      erase();
    } else {
      commit(() => place(selected, digit));
    }
  }

  function erase() {
    if (!canPlay() || game.puzzle[selected]) return;
    if (!game.values[selected] && !game.notes[selected]) return;
    commit(() => {
      game.values[selected] = 0;
      game.notes[selected] = 0;
    });
  }

  function hint() {
    if (!canPlay()) return;
    const wrong = game.values.findIndex((v, i) => v && v !== game.solution[i]);
    if (wrong !== -1) {
      selected = wrong;
      say(`The ${game.values[wrong]} here is wrong. Fix it before going on.`);
      render();
      return;
    }

    // Prefer a cell the player could work out next, and say why.
    const cand = S.candidates(game.values);
    const single = S.findSingle(game.values, cand);
    let index;
    let reason;
    if (single) {
      index = single.index;
      reason = single.kind === 'naked'
        ? `Only ${single.digit} can go in this cell.`
        : `This is the only place for ${single.digit} in its ${single.kind}.`;
    } else {
      index = game.values[selected] ? game.values.indexOf(0) : selected;
      reason = `This cell is ${game.solution[index]}. It takes more than one step to work out.`;
    }
    game.hints++;
    commit(() => {
      selected = index;
      place(index, game.solution[index]);
    });
    if (!game.done) say(reason);
  }

  function checkFinished() {
    if (game.values.includes(0)) return;
    if (game.values.some((v, i) => v !== game.solution[i])) {
      say('The board is full, but something is wrong.');
      return;
    }
    game.done = true;
    const time = formatTime(game.seconds);
    const { label } = S.DIFFICULTIES[game.difficulty];
    if (game.hints) {
      say(`Solved in ${time} with ${game.hints} ${game.hints === 1 ? 'hint' : 'hints'}.`);
      return;
    }
    const previous = best[game.difficulty];
    if (previous === undefined || game.seconds < previous) {
      best[game.difficulty] = game.seconds;
      store.set('best', best);
      say(`Solved in ${time}. That's your best ${label} time.`);
    } else {
      say(`Solved in ${time}. Your best ${label} time is ${formatTime(previous)}.`);
    }
  }

  function setPaused(value) {
    if (game.done) return;
    paused = value;
    save();
    render();
  }

  // ---- Rendering ----------------------------------------------------------

  const say = (text) => { $('message').textContent = text; };

  function formatTime(total) {
    const pad = (n) => String(n).padStart(2, '0');
    const hours = Math.floor(total / 3600);
    const minutes = Math.floor(total / 60) % 60;
    const seconds = pad(total % 60);
    return hours ? `${hours}:${pad(minutes)}:${seconds}` : `${minutes}:${seconds}`;
  }

  const cells = [];
  const padButtons = [];

  function build() {
    for (let r = 0; r < 9; r++) {
      const row = document.createElement('div');
      row.className = 'row';
      row.setAttribute('role', 'row');
      for (let c = 0; c < 9; c++) {
        const index = r * 9 + c;
        const cell = document.createElement('button');
        cell.type = 'button';
        cell.setAttribute('role', 'gridcell');
        cell.style.setProperty('--d', r + c);
        cell.addEventListener('click', () => select(index));
        row.append(cell);
        cells.push(cell);
      }
      $('board').append(row);
    }
    for (const d of DIGITS) {
      const button = document.createElement('button');
      button.type = 'button';
      button.addEventListener('click', () => enter(d, notesMode));
      $('pad').append(button);
      padButtons.push(button);
    }
  }

  function renderCell(i, active, bad) {
    const cell = cells[i];
    const value = game.values[i];
    const notes = DIGITS.filter((d) => game.notes[i] & S.bit(d));

    const classes = ['cell'];
    if (game.puzzle[i]) classes.push('given');
    if (bad) classes.push('bad');
    if (i === selected) classes.push('selected');
    else if (active && value === active) classes.push('same');
    else if (S.PEER_SETS[selected].has(i)) classes.push('peer');
    cell.className = classes.join(' ');
    cell.tabIndex = i === selected ? 0 : -1;
    cell.setAttribute('aria-selected', i === selected);

    let content = value ? String(value) : 'empty';
    if (!value && notes.length) content = `notes ${notes.join(' ')}`;
    if (game.puzzle[i]) content += ', given';
    if (bad) content += ', wrong';
    cell.setAttribute('aria-label', `Row ${S.rowOf(i) + 1}, column ${S.colOf(i) + 1}, ${content}`);

    if (value || !notes.length) {
      cell.textContent = value || '';
      return;
    }
    const grid = document.createElement('span');
    grid.className = 'cell-notes';
    for (const d of DIGITS) {
      const note = document.createElement('span');
      if (notes.includes(d)) note.textContent = d;
      if (d === active) note.className = 'match';
      grid.append(note);
    }
    cell.replaceChildren(grid);
  }

  function render() {
    const active = game.values[selected];
    const bad = S.conflicts(game.values);
    // Clues are always right, so only the player's own digits get marked.
    const isBad = (i) => !game.puzzle[i] && (
      bad.has(i) ||
      (settings.showMistakes && game.values[i] !== 0 && game.values[i] !== game.solution[i])
    );
    for (let i = 0; i < 81; i++) renderCell(i, active, isBad(i));

    const playable = canPlay();
    padButtons.forEach((button, k) => {
      const d = k + 1;
      const left = Math.max(0, 9 - game.values.filter((v) => v === d).length);
      const count = document.createElement('small');
      count.textContent = left;
      button.replaceChildren(String(d), count);
      button.setAttribute('aria-label', `${d}, ${left} left`);
      button.disabled = !playable || left === 0;
    });

    $('undo').disabled = !playable || !undoStack.length;
    $('redo').disabled = !playable || !redoStack.length;
    $('erase').disabled = $('notes').disabled = $('hint').disabled = !playable;
    $('notes').setAttribute('aria-pressed', notesMode);
    $('mistakes').checked = settings.showMistakes;
    $('difficulty').textContent = S.DIFFICULTIES[game.difficulty].label;

    $('pause').disabled = game.done;
    $('pause').setAttribute('aria-label', paused ? 'Resume' : 'Pause');
    $('pause-icon').setAttribute('d', paused ? PLAY_ICON : PAUSE_ICON);
    $('resume').hidden = !paused;
    root.classList.toggle('paused', paused);
    root.classList.toggle('won', game.done);
    renderTime();
  }

  const renderTime = () => { $('time').textContent = formatTime(game.seconds); };

  function select(index) {
    if (paused) return;
    selected = index;
    render();
    cells[index].focus({ preventScroll: true });
  }

  // ---- Input --------------------------------------------------------------

  const MOVES = { ArrowUp: [-1, 0], ArrowDown: [1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1] };

  function toggleNotes() {
    if (!canPlay()) return;
    notesMode = !notesMode;
    render();
  }

  function onKey(event) {
    if ($('new-dialog').open || event.altKey) return;
    const key = event.key.toLowerCase();

    if (event.ctrlKey || event.metaKey) {
      if (key === 'z') (event.shiftKey ? redo : undo)();
      else if (key === 'y' && event.ctrlKey) redo();
      else return;
      event.preventDefault();
      return;
    }

    // Read digits from the physical key so Shift+digit works on any layout.
    const digit = /^(?:Digit|Numpad)([1-9])$/.exec(event.code);
    if (MOVES[event.key]) {
      const [dr, dc] = MOVES[event.key];
      select(((S.rowOf(selected) + dr + 9) % 9) * 9 + ((S.colOf(selected) + dc + 9) % 9));
    } else if (/^[1-9]$/.test(event.key)) {
      enter(Number(event.key), notesMode);
    } else if (event.shiftKey && digit) {
      enter(Number(digit[1]), true);
    } else if (key === 'backspace' || key === 'delete' || key === '0') {
      erase();
    } else if (key === 'n') {
      toggleNotes();
    } else if (key === 'h') {
      hint();
    } else if (key === 'p') {
      setPaused(!paused);
    } else {
      return;
    }
    event.preventDefault();
  }

  function openNewDialog() {
    const started = !game.done && game.values.some((v, i) => v !== game.puzzle[i]);
    $('new-note').textContent = started ? 'This replaces your current game.' : 'Choose a difficulty.';
    $('levels').replaceChildren(
      ...Object.entries(S.DIFFICULTIES).map(([id, { label }]) => {
        const button = document.createElement('button');
        button.value = id;
        const name = document.createElement('span');
        name.textContent = label;
        const time = document.createElement('span');
        time.textContent = best[id] === undefined ? '' : `Best ${formatTime(best[id])}`;
        button.append(name, time);
        return button;
      })
    );
    $('new-dialog').returnValue = '';
    $('new-dialog').showModal();
  }

  // ---- Start --------------------------------------------------------------

  build();
  document.addEventListener('keydown', onKey);
  $('undo').addEventListener('click', undo);
  $('redo').addEventListener('click', redo);
  $('erase').addEventListener('click', erase);
  $('notes').addEventListener('click', toggleNotes);
  $('hint').addEventListener('click', hint);
  $('pause').addEventListener('click', () => setPaused(!paused));
  $('resume').addEventListener('click', () => setPaused(false));
  $('new').addEventListener('click', openNewDialog);
  $('new-dialog').addEventListener('close', () => {
    const choice = $('new-dialog').returnValue;
    if (S.DIFFICULTIES[choice]) newGame(choice);
  });
  $('mistakes').addEventListener('change', (event) => {
    settings.showMistakes = event.target.checked;
    store.set('settings', settings);
    render();
  });

  const saved = store.get('game');
  if (isValidSave(saved)) {
    game = saved;
    selected = Math.max(0, game.values.indexOf(0));
    render();
  } else {
    newGame('easy');
  }

  // The clock only runs while the board is on screen and in play.
  setInterval(() => {
    if (!canPlay() || document.hidden || $('new-dialog').open) return;
    game.seconds++;
    renderTime();
  }, 1000);
  document.addEventListener('visibilitychange', () => { if (document.hidden) save(); });
  window.addEventListener('pagehide', save);
})();
