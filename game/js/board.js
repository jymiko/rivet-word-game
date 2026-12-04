// 2D Blueprint Board: manages spatial word placement, horizontal/vertical steering,
// glowing Bonus Relay Pads, overlap rivets, and branching from any placed word.

export const GRID_COLS = 16;
export const GRID_ROWS = 10;

export const RELAY_TYPES = {
  DOUBLE: { id: 'x2', label: '×2', title: 'Double Word Score', color: '#f59e0b' },
  TIME: { id: '+5s', label: '+5s', title: 'Time Capacitor', color: '#22d3ee' },
  BONUS: { id: '+25', label: '+25', title: 'Bonus Relay', color: '#34d399' },
  SPARK: { id: '⚡', label: '⚡', title: 'Flux Charge', color: '#fb7185' },
};

export function createRng(seed) {
  let state = (seed >>> 0) || 1;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

export class BlueprintBoard {
  constructor(seed = 42) {
    this.seed = seed;
    this.rng = createRng(seed);
    this.words = [];
    this.cells = new Map(); // "r,c" -> { letter, wordIds: Set, welded: boolean }
    this.relays = new Map(); // "r,c" -> { type, triggered: boolean }
    this.activeWordId = null;
    this.direction = 'H'; // 'H' (right) or 'V' (down)
    this.nextId = 1;
    this._generateRelays();
  }

  _key(r, c) {
    return `${r},${c}`;
  }

  _generateRelays() {
    this.relays.clear();
    const layout = [
      { r: 1, c: 9, type: RELAY_TYPES.BONUS },
      { r: 1, c: 13, type: RELAY_TYPES.DOUBLE },
      { r: 3, c: 4, type: RELAY_TYPES.TIME },
      { r: 3, c: 11, type: RELAY_TYPES.SPARK },
      { r: 5, c: 2, type: RELAY_TYPES.DOUBLE },
      { r: 5, c: 8, type: RELAY_TYPES.TIME },
      { r: 5, c: 13, type: RELAY_TYPES.BONUS },
      { r: 7, c: 5, type: RELAY_TYPES.SPARK },
      { r: 7, c: 10, type: RELAY_TYPES.DOUBLE },
    ];
    // Deterministic jitter around anchor positions so each seed feels fresh yet balanced
    for (const item of layout) {
      const dr = Math.floor(this.rng() * 3) - 1;
      const dc = Math.floor(this.rng() * 3) - 1;
      const r = Math.max(0, Math.min(GRID_ROWS - 1, item.r + dr));
      const c = Math.max(0, Math.min(GRID_COLS - 1, item.c + dc));
      if (r === 1 && c >= 1 && c <= 6) continue; // Keep seed row clear
      const k = this._key(r, c);
      if (!this.relays.has(k)) {
        this.relays.set(k, { type: item.type, triggered: false, r, c });
      }
    }
  }

  placeSeedWord(text, row = 1, col = 1, dir = 'H') {
    const word = text.toUpperCase();
    const coords = [];
    for (let i = 0; i < word.length; i++) {
      coords.push({
        r: dir === 'V' ? row + i : row,
        c: dir === 'H' ? col + i : col,
        letter: word[i],
      });
    }
    const entry = {
      id: this.nextId++,
      text: word,
      dir,
      coords,
      overlapLen: 0,
      parentId: null,
      score: 0,
      relaysHit: [],
      weldPins: [],
    };
    this._commitWord(entry);
    this.activeWordId = entry.id;
    this.direction = dir;
    return entry;
  }

  getActiveWord() {
    return this.words.find((w) => w.id === this.activeWordId) ?? this.words[this.words.length - 1] ?? null;
  }

  setActiveWord(wordId) {
    const found = this.words.find((w) => w.id === wordId);
    if (!found) return null;
    this.activeWordId = found.id;
    return found;
  }

  toggleDirection() {
    this.direction = this.direction === 'H' ? 'V' : 'H';
    return this.direction;
  }

  setDirection(dir) {
    if (dir === 'H' || dir === 'V') this.direction = dir;
    return this.direction;
  }

  // Compute where a welded word would land on the 2D blueprint grid
  computePlacement(anchorWord, candidateText, overlapLen, dir = this.direction) {
    const word = candidateText.toUpperCase();
    const tailStartIdx = anchorWord.coords.length - overlapLen;
    const anchorTail = anchorWord.coords.slice(tailStartIdx);

    let startR;
    let startC;
    const weldPins = [];

    if (anchorWord.dir === dir) {
      // Continuing along the same axis: step 1 lane sideways or snap directly onto the overlap cells
      const directStart = anchorTail[0];
      const directCoords = this._buildCoords(word, directStart.r, directStart.c, dir);
      if (this._fitsAndCompatible(directCoords, anchorWord.id, overlapLen)) {
        for (let i = 0; i < overlapLen; i++) {
          weldPins.push({ from: anchorTail[i], to: directCoords[i], shared: true });
        }
        return { ok: true, coords: directCoords, weldPins, dir, relays: this._collectRelays(directCoords) };
      }

      // Fallback: step 1 row down (for H) or 1 col right (for V) with glowing copper weld pins
      const stepR = dir === 'H' ? directStart.r + 1 : directStart.r;
      const stepC = dir === 'V' ? directStart.c + 1 : directStart.c;
      const steppedCoords = this._buildCoords(word, stepR, stepC, dir);
      if (this._fitsAndCompatible(steppedCoords, null, 0)) {
        for (let i = 0; i < overlapLen; i++) {
          weldPins.push({ from: anchorTail[i], to: steppedCoords[i], shared: false });
        }
        return { ok: true, coords: steppedCoords, weldPins, dir, relays: this._collectRelays(steppedCoords) };
      }
      return { ok: false, reason: 'Blocked at board edge — press Shift to turn!' };
    } else {
      // Turning 90 degrees! Pivot cleanly from the anchor's last letter or 1 step beside it
      const pivot = anchorTail[anchorTail.length - 1];
      const candidates = [
        dir === 'V'
          ? { r: pivot.r + 1, c: anchorTail[0].c }
          : { r: anchorTail[0].r, c: pivot.c + 1 },
        dir === 'V'
          ? { r: pivot.r + 1, c: pivot.c }
          : { r: pivot.r, c: pivot.c + 1 },
        dir === 'V'
          ? { r: Math.max(0, GRID_ROWS - word.length), c: anchorTail[0].c }
          : { r: anchorTail[0].r, c: Math.max(0, GRID_COLS - word.length) },
        dir === 'V'
          ? { r: Math.max(0, GRID_ROWS - word.length), c: pivot.c }
          : { r: pivot.r, c: Math.max(0, GRID_COLS - word.length) },
      ];

      for (const start of candidates) {
        startR = start.r;
        startC = start.c;
        const coords = this._buildCoords(word, startR, startC, dir);
        if (this._fitsAndCompatible(coords, null, 0)) {
          for (let i = 0; i < overlapLen; i++) {
            weldPins.push({ from: anchorTail[i], to: coords[i], shared: false });
          }
          return { ok: true, coords, weldPins, dir, relays: this._collectRelays(coords) };
        }
      }
      return { ok: false, reason: 'No room in that direction — switch direction or branch!' };
    }
  }

  _buildCoords(word, startR, startC, dir) {
    const coords = [];
    for (let i = 0; i < word.length; i++) {
      coords.push({
        r: dir === 'V' ? startR + i : startR,
        c: dir === 'H' ? startC + i : startC,
        letter: word[i],
      });
    }
    return coords;
  }

  _fitsAndCompatible(coords, allowAnchorId, overlapLen) {
    for (let i = 0; i < coords.length; i++) {
      const { r, c, letter } = coords[i];
      if (r < 0 || r >= GRID_ROWS || c < 0 || c >= GRID_COLS) return false;
      const existing = this.cells.get(this._key(r, c));
      if (existing) {
        // Shared overlap cells with the anchor or matching crossing letters are allowed
        if (existing.letter !== letter) return false;
        if (allowAnchorId && i < overlapLen && existing.wordIds.has(allowAnchorId)) continue;
      }
    }
    return true;
  }

  _collectRelays(coords) {
    const hit = [];
    for (const { r, c } of coords) {
      const relay = this.relays.get(this._key(r, c));
      if (relay && !relay.triggered) hit.push(relay);
    }
    return hit;
  }

  placeWeldedWord(anchorWord, text, overlapLen, dir, score) {
    let plan = this.computePlacement(anchorWord, text, overlapLen, dir);
    // Auto-try perpendicular direction if chosen direction is blocked at board edge
    if (!plan.ok) {
      const altDir = dir === 'H' ? 'V' : 'H';
      const altPlan = this.computePlacement(anchorWord, text, overlapLen, altDir);
      if (altPlan.ok) plan = altPlan;
    }
    // If the board is very dense, clear oldest non-anchor words or shift cleanly to an open lane
    if (!plan.ok) {
      const openSpot = this._findOpenFallback(text, dir);
      if (!openSpot) return null;
      const tail = anchorWord.coords.slice(anchorWord.coords.length - overlapLen);
      const pins = [];
      for (let i = 0; i < overlapLen; i++) {
        pins.push({ from: tail[i], to: openSpot.coords[i], shared: false });
      }
      plan = {
        ok: true,
        coords: openSpot.coords,
        weldPins: pins,
        dir: openSpot.dir,
        relays: this._collectRelays(openSpot.coords),
      };
    }

    const triggeredRelays = [];
    for (const relay of plan.relays) {
      relay.triggered = true;
      triggeredRelays.push(relay);
    }

    const entry = {
      id: this.nextId++,
      text: text.toUpperCase(),
      dir: plan.dir,
      coords: plan.coords,
      overlapLen,
      parentId: anchorWord.id,
      score,
      relaysHit: triggeredRelays,
      weldPins: plan.weldPins,
    };

    this._commitWord(entry);
    this.activeWordId = entry.id;
    this.direction = plan.dir;
    return entry;
  }

  _findOpenFallback(text, preferredDir) {
    const word = text.toUpperCase();
    for (const dir of [preferredDir, preferredDir === 'H' ? 'V' : 'H']) {
      for (let r = 0; r < GRID_ROWS; r++) {
        for (let c = 0; c < GRID_COLS; c++) {
          const coords = this._buildCoords(word, r, c, dir);
          if (this._fitsAndCompatible(coords, null, 0)) {
            return { coords, dir };
          }
        }
      }
    }
    return null;
  }

  _commitWord(entry) {
    this.words.push(entry);
    for (let i = 0; i < entry.coords.length; i++) {
      const { r, c, letter } = entry.coords[i];
      const k = this._key(r, c);
      const existing = this.cells.get(k);
      const isWelded = i < entry.overlapLen || (existing !== undefined);
      if (existing) {
        existing.wordIds.add(entry.id);
        existing.welded = true;
      } else {
        this.cells.set(k, { letter, wordIds: new Set([entry.id]), welded: isWelded });
      }
    }
  }

  findFreshSeedSpot(wordLen) {
    for (let r = 0; r < GRID_ROWS; r++) {
      for (let c = 0; c <= GRID_COLS - wordLen; c++) {
        let clear = true;
        for (let i = 0; i < wordLen; i++) {
          if (this.cells.has(this._key(r, c + i))) {
            clear = false;
            break;
          }
        }
        if (clear) return { r, c, dir: 'H' };
      }
    }
    // Board full: reset grid layout cleanly while keeping score
    this.cells.clear();
    this.words = [];
    this._generateRelays();
    return { r: 1, c: 1, dir: 'H' };
  }
}
