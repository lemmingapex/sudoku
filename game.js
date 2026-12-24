// Sudoku UI: state, input, rendering and persistence.
(function () {
  'use strict';

  const S = window.Sudoku;
  const $ = (id) => document.getElementById(id);
  const root = document.querySelector('.game');
  const DIGITS = [1, 2, 3, 4, 5, 6, 7, 8, 9];
  const PAUSE_ICON = 'M4 3h3v10H4zM9 3h3v10H9z';
  const PLAY_ICON = 'M4 2.5v11l9-5.5z';
  const SHARE_ICON = $('share-icon').getAttribute('d');
  const CHECK_ICON = 'M4 10.5l4 4 8-9';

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
    // Says whether it worked.
    set(key, value) {
      try {
        localStorage.setItem('sudoku.' + key, JSON.stringify(value));
        return true;
      } catch {
        return false;
      }
    },
    // Only this game's keys: other pages on the same site share the storage.
    clear() {
      try {
        for (const key of ['game', 'best', 'settings']) localStorage.removeItem('sudoku.' + key);
      } catch { /* nothing was saved */ }
    },
  };

  const loadSettings = () => ({ showMistakes: true, ...store.get('settings') });

  let best = store.get('best') || {};
  let settings = loadSettings();

  // ---- State --------------------------------------------------------------

  let game = null; // { puzzle, solution, difficulty, values, notes, seconds, hints, done }
  let undoStack = [];
  let redoStack = [];
  let selected = 40;
  let notesMode = false;
  let paused = false;
  let locked = 0; // digit that cell taps place, or 0
  let justPlaced = -1; // cell to animate in the next render, or -1
  let justPointed = -1; // cell a hint points at, to animate in the next render, or -1
  let hintPlan = null; // { steps, single, shown, looked, ownNotes }; see hint()

  let unsaved = false; // whether this tab has anything the saved game lacks

  const save = () => { unsaved = !store.set('game', game); };
  const canPlay = () => !paused && !game.done;

  function isValidSave(g) {
    const isBoard = (b) => Array.isArray(b) && b.length === 81;
    return Boolean(
      g && isBoard(g.puzzle) && isBoard(g.solution) && isBoard(g.values) && isBoard(g.notes) &&
      S.DIFFICULTIES[g.difficulty]
    );
  }

  // Switches to the saved game, which another tab may have played on. Returns
  // whether there was one.
  function loadGame() {
    const saved = store.get('game');
    if (!isValidSave(saved)) return false;
    const old = game;
    const isSame = (key) => old !== null && String(old[key]) === String(saved[key]);
    game = saved;
    unsaved = false;
    if (['puzzle', 'values', 'notes', 'done'].every(isSame)) {
      renderTime();
      return true;
    }
    undoStack = [];
    redoStack = [];
    hintPlan = null;
    locked = 0;
    if (!isSame('puzzle')) {
      paused = false;
      selected = Math.max(0, game.values.indexOf(0));
    }
    if (game.done) paused = false;
    say('');
    render();
    return true;
  }

  const newGame = (difficulty) => startGame(S.generate(difficulty));

  // `replay` marks a restarted puzzle, whose time can't count as a best.
  function startGame({ puzzle, solution, difficulty }, replay = false) {
    game = {
      puzzle, solution, difficulty,
      values: puzzle.slice(),
      notes: new Array(81).fill(0),
      seconds: 0, hints: 0, done: false, replay,
    };
    undoStack = [];
    redoStack = [];
    notesMode = false;
    paused = false;
    selected = puzzle.indexOf(0);
    hintPlan = null;
    locked = 0;
    save();
    say('');
    render();
  }

  // ---- Moves --------------------------------------------------------------

  const snapshot = () => ({ values: game.values.slice(), notes: game.notes.slice(), selected });

  // Runs a change to the board as one undoable step.
  function commit(change) {
    const before = snapshot();
    undoStack.push(before);
    redoStack = [];
    change();
    refreshHint(before.values);
    releaseIfUsedUp();
    checkFinished();
    save();
    render();
  }

  function travel(from, to) {
    if (!canPlay() || !from.length) return;
    const before = snapshot();
    to.push(before);
    const state = from.pop();
    game.values = state.values;
    game.notes = state.notes;
    selected = state.selected;
    refreshHint(before.values);
    releaseIfUsedUp();
    save();
    render();
  }
  const undo = () => travel(undoStack, redoStack);
  const redo = () => travel(redoStack, undoStack);

  function place(index, digit) {
    game.values[index] = digit;
    justPlaced = index;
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

  const canErase = () => canPlay() && !game.puzzle[selected] &&
    Boolean(game.values[selected] || game.notes[selected]);

  function erase() {
    if (!canErase()) return;
    commit(() => {
      game.values[selected] = 0;
      game.notes[selected] = 0;
    });
  }

  // ---- Number lock --------------------------------------------------------

  // With a digit locked, tapping empty cells places it (or notes it, in notes
  // mode) without going back to the number buttons.
  const countLeft = (digit) => Math.max(0, 9 - game.values.filter((v) => v === digit).length);

  function setLock(digit) {
    if (!canPlay() || (digit && !countLeft(digit))) return;
    locked = digit;
    if (!hintPlan) say(digit ? `${digit} is locked. Tap cells to fill it in.` : '');
    render();
  }

  function releaseIfUsedUp() {
    if (locked && !countLeft(locked)) locked = 0;
  }

  const canFill = () => canPlay() &&
    S.candidates(game.values).some((mask, i) => mask !== game.notes[i]);

  // Notes every digit that still fits in each empty cell, going by the digits
  // on the board. Replaces existing notes, as a single undoable step.
  function fillNotes() {
    if (!canFill()) return;
    const hadNotes = game.notes.some(Boolean);
    commit(() => { game.notes = S.candidates(game.values); });
    if (!hintPlan) say(`Filled in all candidates.${hadNotes ? ' Undo brings back your own notes.' : ''}`);
  }

  // A hint stays up while the player edits notes, so they can act on it, but
  // any change to the digits makes it out of date.
  function refreshHint(previousValues) {
    if (hintPlan && game.values.every((v, i) => v === previousValues[i])) {
      hintPlan.ownNotes = true;
      return;
    }
    hintPlan = null;
    say('');
  }

  const activeStep = () => (hintPlan && hintPlan.shown ? hintPlan.steps[hintPlan.shown - 1] : null);

  // Each press shows the next step towards a digit. Then one points at the cell
  // without giving the digit away, and the last one fills it in.
  function hint() {
    if (!canPlay()) return;
    const wrong = game.values.findIndex((v, i) => v && v !== game.solution[i]);
    if (wrong !== -1) {
      selected = wrong;
      say(`The ${game.values[wrong]} here is wrong. Fix it before going on.`);
      render();
      return;
    }

    if (!hintPlan) hintPlan = { ...S.explain(game.values), shown: 0 };
    const { steps = [], single } = hintPlan;
    if (hintPlan.shown < steps.length) {
      game.hints++;
      hintPlan.shown++;
      hintPlan.ownNotes = false;
      say(`${describeStep(activeStep())} Press Hint for the next step.`);
      save();
      render();
      $('message').scrollIntoView({ block: 'nearest' }); // small screens
      return;
    }

    // Points again if the player has moved to another cell since.
    if (single && !(hintPlan.looked && selected === single.index)) {
      if (!hintPlan.looked) game.hints++;
      hintPlan.looked = true;
      pointAt(single, steps.length > 0);
      return;
    }

    let index;
    let reason;
    if (single) { // already counted as a hint when it was pointed at
      index = single.index;
      const [name, why] = single.kind === 'naked'
        ? ['Naked single', `only ${single.digit} can go in this cell.`]
        : ['Hidden single', `this is the only place for ${single.digit} in its ${single.kind}.`];
      reason = `${name}: ${steps.length ? 'with those digits ruled out, ' : ''}${why}`;
    } else {
      game.hints++;
      index = game.values[selected] ? game.values.indexOf(0) : selected;
      reason = `This cell is ${game.solution[index]}.`;
    }
    commit(() => {
      selected = index;
      place(index, game.solution[index]);
    });
    if (!game.done) say(reason);
  }

  function pointAt({ index, kind }, afterSteps) {
    selected = index;
    justPointed = index;
    const place = `row ${S.rowOf(index) + 1}, column ${S.colOf(index) + 1}`;
    const clue = kind === 'naked'
      ? `only one digit can go in ${place}.`
      : `${place} is the only place for one of the digits in its ${kind}.`;
    say(`Look here: ${afterSteps ? 'with those digits ruled out, ' : ''}${clue} Press Hint again to fill it in.`);
    save();
    render();
    if (cells.includes(document.activeElement)) cells[index].focus({ preventScroll: true });
    $('message').scrollIntoView({ block: 'nearest' }); // small screens
  }

  function describeStep(step) {
    const digits = DIGITS.filter((d) => step.digits & S.bit(d));
    const list = (word) => digits.join(', ').replace(/, (\d)$/, ` ${word} $1`);
    const { name, kind, otherKind } = step;
    switch (name) {
      case 'Locked candidates':
        return `${name}: in one ${kind}, ${digits[0]} can only go in the highlighted cells. ` +
          `They share a ${otherKind}, so ${digits[0]} can't go anywhere else in that ${otherKind}.`;
      case 'Naked pair':
      case 'Naked triple':
        return `${name}: the highlighted cells can only be ${list('or')}. ` +
          `They use up those digits, so no other cell in their ${kind} can have them.`;
      case 'Hidden pair':
        return `${name}: in one ${kind}, ${list('and')} can only go in the highlighted cells, ` +
          `so nothing else can go there.`;
      case 'X-wing':
        return `${name}: in two ${kind}s, ${digits[0]} can only go in the same two ${otherKind}s. ` +
          `So ${digits[0]} can't go anywhere else in those ${otherKind}s.`;
      case 'XY-wing':
        return `${name}: whatever goes in row ${S.rowOf(step.pivot) + 1}, column ${S.colOf(step.pivot) + 1}, ` +
          `one of the other two highlighted cells must be ${digits[0]}. ` +
          `A crossed-out ${digits[0]} would block both.`;
      default:
        return `${name}.`;
    }
  }

  function checkFinished() {
    if (game.values.includes(0)) return;
    if (game.values.some((v, i) => v !== game.solution[i])) {
      say('The board is full, but something is wrong.');
      return;
    }
    game.done = true;
    locked = 0;
    const time = formatTime(game.seconds);
    const { label } = S.DIFFICULTIES[game.difficulty];
    if (game.hints) {
      say(`Solved in ${time} with ${game.hints} ${game.hints === 1 ? 'hint' : 'hints'}.`);
      return;
    }
    if (game.replay) {
      say(`Solved in ${time}. Restarted puzzles don't count towards best times.`);
      return;
    }
    best = store.get('best') || best; // another tab may have set one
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
        cell.addEventListener('click', () => tapCell(index));
        row.append(cell);
        cells.push(cell);
      }
      $('board').append(row);
    }
    for (const d of DIGITS) {
      const button = document.createElement('button');
      button.type = 'button';
      button.style.setProperty('--tint', `var(--c${d})`);
      onPress(button, () => tapDigit(d), () => setLock(locked === d ? 0 : d));
      $('pad').append(button);
      padButtons.push(button);
    }
  }

  // The cells of any row, column or box that the last digit filled up.
  function justCompleted(bad) {
    if (justPlaced < 0) return new Set();
    const units = [S.rowOf, S.colOf, S.boxOf].map((unitOf) =>
      cells.map((_, i) => i).filter((i) => unitOf(i) === unitOf(justPlaced)));
    return new Set(units.filter((unit) => unit.every((i) => game.values[i] && !bad.has(i))).flat());
  }

  function renderCell(i, active, bad, completed) {
    const cell = cells[i];
    const value = game.values[i];

    // While a hint is up, its cells show every candidate, with the ones it
    // rules out crossed off, until the player starts editing notes.
    const step = activeStep();
    const inPattern = Boolean(step) && step.cells.includes(i);
    const ruledOut = step && step.targets.includes(i) ? step.before[i] & step.remove : 0;
    const showCandidates = (inPattern || ruledOut) && !hintPlan.ownNotes;
    const mask = showCandidates ? step.before[i] : game.notes[i];
    const notes = DIGITS.filter((d) => mask & S.bit(d));

    const classes = ['cell'];
    if (value) classes.push('filled');
    if (game.puzzle[i]) classes.push('given');
    if (bad) classes.push('bad');
    if (step && !(hintPlan.looked && i === selected)) {
      if (inPattern) classes.push('pattern');
      else if (ruledOut) classes.push('target');
      if (i === selected) classes.push('cursor');
    } else {
      if (i === selected) classes.push('selected');
      if (active && value === active) classes.push('same');
      else if (S.PEER_SETS[selected].has(i)) classes.push('peer');
    }
    if (i === justPointed) classes.push('look');
    if (i === justPlaced) classes.push('pop');
    else if (completed.has(i)) {
      classes.push('complete');
      const distance = Math.abs(S.rowOf(i) - S.rowOf(justPlaced)) + Math.abs(S.colOf(i) - S.colOf(justPlaced));
      cell.style.setProperty('--near', distance);
    }
    cell.style.setProperty('--tint', value ? `var(--c${value})` : 'transparent');
    cell.style.setProperty('--strong', value ? `var(--s${value})` : 'transparent');
    cell.className = classes.join(' ');
    cell.tabIndex = i === selected ? 0 : -1;
    cell.setAttribute('aria-selected', i === selected);

    let content = value ? String(value) : 'empty';
    if (!value && notes.length) content = `${showCandidates ? 'candidates' : 'notes'} ${notes.join(' ')}`;
    if (game.puzzle[i]) content += ', given';
    if (bad) content += ', wrong';
    if (inPattern) content += ', highlighted by hint';
    if (ruledOut) content += `, hint rules out ${DIGITS.filter((d) => ruledOut & S.bit(d)).join(' ')}`;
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
      if (ruledOut & S.bit(d)) note.className = 'out';
      else if (step ? inPattern && step.digits & S.bit(d) : d === active) note.className = 'match';
      grid.append(note);
    }
    cell.replaceChildren(grid);
  }

  function render() {
    const active = locked || game.values[selected];
    const bad = S.conflicts(game.values);
    // Clues are always right, so only the player's own digits get marked.
    const isBad = (i) => !game.puzzle[i] && (
      bad.has(i) ||
      (settings.showMistakes && game.values[i] !== 0 && game.values[i] !== game.solution[i])
    );
    const completed = justCompleted(bad);
    for (let i = 0; i < 81; i++) renderCell(i, active, isBad(i), completed);
    justPlaced = -1;
    justPointed = -1;

    const playable = canPlay();
    padButtons.forEach((button, k) => {
      const d = k + 1;
      const left = countLeft(d);
      const count = document.createElement('small');
      count.textContent = left || '✓';
      button.replaceChildren(String(d), count);
      button.setAttribute('aria-label', `${d}, ${left} left`);
      button.setAttribute('aria-pressed', d === locked);
      button.disabled = !playable || left === 0;
    });

    $('undo').disabled = !playable || !undoStack.length;
    $('erase').disabled = !canErase();
    $('fill').disabled = !canFill();
    for (const id of ['notes', 'mistakes', 'hint']) $(id).disabled = !playable;
    $('notes').setAttribute('aria-pressed', notesMode);
    $('mistakes').setAttribute('aria-pressed', settings.showMistakes);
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

  const HOLD_MS = 400;
  const DOUBLE_TAP_MS = 350;

  // Tells a press-and-hold apart from a tap. The click that some browsers
  // send when a hold ends is ignored.
  function onPress(button, tap, hold) {
    let timer;
    let held = false;
    const cancel = () => clearTimeout(timer);
    button.addEventListener('pointerdown', (event) => {
      cancel();
      held = false;
      if (event.button !== 0) return;
      timer = setTimeout(() => {
        held = true;
        // Browsers refuse to vibrate before the first tap on the page.
        if (navigator.vibrate && navigator.userActivation?.hasBeenActive) navigator.vibrate(10);
        hold();
      }, HOLD_MS);
    });
    for (const type of ['pointerup', 'pointercancel', 'pointerleave']) {
      button.addEventListener(type, cancel);
    }
    button.addEventListener('contextmenu', (event) => event.preventDefault());
    button.addEventListener('click', (event) => {
      const ignore = held && event.detail !== 0; // detail is 0 for the keyboard
      held = false;
      if (!ignore) tap();
    });
  }

  function tapDigit(digit) {
    if (locked) setLock(locked === digit ? 0 : digit);
    else enter(digit, notesMode);
  }

  let lastTap = { index: -1, time: 0 };

  function tapCell(index) {
    const now = performance.now();
    const isDouble = lastTap.index === index && now - lastTap.time < DOUBLE_TAP_MS;
    lastTap = { index: isDouble ? -1 : index, time: now };
    select(index);
    if (!canPlay()) return;

    const value = game.values[index];
    if (locked) {
      if (!value) {
        // A quick second tap would take a note straight back out again.
        if (!isDouble) enter(locked, notesMode);
      } else if (value !== locked) setLock(value);
      return;
    }
    const onlyNote = DIGITS.find((d) => game.notes[index] === S.bit(d));
    if (isDouble && !value && onlyNote) enter(onlyNote, false);
  }

  const MOVES = { ArrowUp: [-1, 0], ArrowDown: [1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1] };

  function toggleNotes() {
    if (!canPlay()) return;
    notesMode = !notesMode;
    render();
  }

  function toggleMistakes() {
    settings.showMistakes = !settings.showMistakes;
    store.set('settings', settings);
    if (!hintPlan) {
      say(settings.showMistakes ? 'Wrong digits are marked as you play.' : 'Only digits that clash are marked now.');
    }
    render();
  }

  const dialogOpen = () => Boolean(document.querySelector('dialog[open]'));

  function openHelp() {
    $('help-dialog').showModal();
    $('help-dialog').scrollTop = 0; // opening focuses the button at the bottom
  }

  function onKey(event) {
    if (dialogOpen() || event.altKey) return;
    // Layouts without Latin letters, such as Russian, go by the key's position.
    const position = /^Key([A-Z])$/.exec(event.code);
    const key = (position && /[^\x00-\x7f]/.test(event.key) ? position[1] : event.key).toLowerCase();

    if (event.ctrlKey || event.metaKey) {
      if (key === 'z') (event.shiftKey ? redo : undo)();
      else if (key === 'y' && event.ctrlKey) redo();
      else return;
      event.preventDefault();
      return;
    }

    if (event.repeat && !MOVES[event.key]) return; // held down

    // The number row types symbols with Shift held, or without it on French
    // keyboards, so go by position when the key isn't a digit.
    const digit = /^[1-9]$/.test(event.key) ? event.key : /^(?:Digit([1-9]))?/.exec(event.code)[1];
    if (MOVES[event.key]) {
      const [dr, dc] = MOVES[event.key];
      select(((S.rowOf(selected) + dr + 9) % 9) * 9 + ((S.colOf(selected) + dc + 9) % 9));
    } else if (digit) {
      enter(Number(digit), notesMode || event.shiftKey);
    } else if (key === 'backspace' || key === 'delete' || key === '0') {
      erase();
    } else if (key === 'escape' && locked) {
      setLock(0);
    } else if (key === 'n') {
      toggleNotes();
    } else if (key === 'f') {
      fillNotes();
    } else if (key === 'h') {
      hint();
    } else if (key === 'p') {
      setPaused(!paused);
    } else if (key === '?' || key === 'f1') {
      openHelp();
    } else {
      return;
    }
    event.preventDefault();
  }

  const inProgress = () => !game.done &&
    game.values.some((v, i) => v !== game.puzzle[i] || game.notes[i] !== 0);

  // ---- Sharing ------------------------------------------------------------

  let shareTimer;

  async function share() {
    const url = `${location.href.split('#')[0]}#p=${S.encodePuzzle(game.puzzle)}`;
    // Phones get their own share sheet; elsewhere the link is copied.
    if (navigator.share && matchMedia('(pointer: coarse)').matches) {
      try {
        await navigator.share({ title: 'Sudoku', url });
        return;
      } catch (error) {
        if (error.name === 'AbortError') return; // closed without sharing
      }
    }
    try {
      await navigator.clipboard.writeText(url);
    } catch {
      window.prompt('Copy this link to share the puzzle:', url);
      return;
    }
    if (!hintPlan) say('Link copied.');
    $('share-icon').setAttribute('d', CHECK_ICON);
    clearTimeout(shareTimer);
    shareTimer = setTimeout(() => $('share-icon').setAttribute('d', SHARE_ICON), 2000);
  }

  // Opens the puzzle in the address bar, if any. The code is then dropped from
  // the address so that reloading carries on with the game.
  let sharedPuzzle = null; // what the dialog is asking about

  function openLink() {
    const code = /^#p=(.*)$/.exec(location.hash);
    if (!code) return;
    history.replaceState(null, '', location.href.split('#')[0]);
    const linked = S.decodePuzzle(code[1]);
    if (!linked) {
      say("That link doesn't hold a valid puzzle. It may have been cut short.");
      return;
    }
    const same = linked.puzzle.every((v, i) => v === game.puzzle[i]);
    if (same && !game.done) return;
    if (!inProgress()) {
      startGame(linked, same); // the same puzzle again is a replay
      return;
    }
    sharedPuzzle = linked;
    for (const id of ['new-dialog', 'help-dialog']) if ($(id).open) $(id).close('');
    const { label } = S.DIFFICULTIES[sharedPuzzle.difficulty];
    $('shared-note').textContent = `Playing this puzzle (${label}) replaces your current game.`;
    $('shared-dialog').returnValue = '';
    if (!$('shared-dialog').open) $('shared-dialog').showModal();
  }

  // ---- New game -----------------------------------------------------------

  function openNewDialog() {
    $('new-note').textContent = inProgress() ? 'This replaces your current game.' : 'Choose a difficulty.';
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
    $('restart').hidden = !inProgress() && !game.done;
    $('new-dialog').returnValue = '';
    $('new-dialog').showModal();
  }

  // ---- Reset --------------------------------------------------------------

  // Opening the page with ?reset offers to forget everything saved. It is then
  // dropped from the address so that reloading doesn't ask again.
  function openReset() {
    const address = new URL(location.href);
    if (!address.searchParams.has('reset')) return false;
    address.searchParams.delete('reset');
    history.replaceState(null, '', address.href);
    $('reset-dialog').showModal();
    return true;
  }

  function closeReset() {
    if ($('reset-dialog').returnValue === 'reset') {
      store.clear();
      best = {};
      settings = loadSettings();
      newGame('easy');
      say('Saved game, best times and settings cleared.');
    }
    openLink();
  }

  // ---- Start --------------------------------------------------------------

  build();
  document.addEventListener('keydown', onKey);
  $('undo').addEventListener('click', undo);
  $('erase').addEventListener('click', erase);
  $('notes').addEventListener('click', toggleNotes);
  $('fill').addEventListener('click', fillNotes);
  $('hint').addEventListener('click', hint);
  $('pause').addEventListener('click', () => setPaused(!paused));
  $('resume').addEventListener('click', () => setPaused(false));
  $('new').addEventListener('click', openNewDialog);
  $('new-dialog').addEventListener('close', () => {
    const choice = $('new-dialog').returnValue;
    if (choice === 'restart') startGame(game, true);
    else if (S.DIFFICULTIES[choice]) newGame(choice);
  });
  $('help').addEventListener('click', openHelp);
  $('share').addEventListener('click', share);
  $('shared-dialog').addEventListener('close', () => {
    if ($('shared-dialog').returnValue === 'open') startGame(sharedPuzzle);
  });
  $('mistakes').addEventListener('click', toggleMistakes);
  $('reset-dialog').addEventListener('close', closeReset);

  if (!loadGame()) newGame('easy');
  if (!openReset()) openLink();
  window.addEventListener('hashchange', openLink);

  // The clock only runs while the board is on screen and in play.
  setInterval(() => {
    if (!canPlay() || document.hidden || dialogOpen()) return;
    game.seconds++;
    unsaved = true;
    renderTime();
  }, 1000);

  // With the game open in several tabs, each follows what the others save, and
  // only saves on the way out if it has something new.
  const saveNews = () => { if (unsaved) save(); };
  const catchUp = () => { if (!unsaved) loadGame(); };
  document.addEventListener('visibilitychange', () => (document.hidden ? saveNews : catchUp)());
  window.addEventListener('pagehide', saveNews);
  window.addEventListener('pageshow', (event) => { if (event.persisted) catchUp(); });
  window.addEventListener('storage', ({ key }) => {
    if (key === 'sudoku.game') loadGame();
    else if (key === 'sudoku.best') best = store.get('best') || {};
    else if (key === 'sudoku.settings') {
      settings = loadSettings();
      render();
    }
  });
})();
