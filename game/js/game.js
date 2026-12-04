// Main RIVET game controller: orchestrates keyboard + mouse interactivity,
// live overlap steering, branching, Flux Pulse hints, timer, and screenshot seeds.

import { Dictionary } from './dictionary.js';
import { BlueprintBoard, createRng } from './board.js';
import { createContracts, evaluateWeldScore, updateContracts } from './scoring.js';
import { SoundEngine } from './sound.js';
import { SparkCanvas } from './particles.js';
import { WorkshopUI } from './ui.js';

const ROUND_SECONDS = 90;
const BEST_KEY = 'rivet_best_score_v1';

export class RivetGame {
  constructor() {
    this.dict = new Dictionary();
    this.sound = new SoundEngine();
    this.sparks = new SparkCanvas(document.getElementById('spark-canvas'));
    this.ui = new WorkshopUI({
      onSelectAnchor: (id) => this.selectAnchor(id),
      onLockOverlap: (len) => this.lockOverlap(len),
      onTypeLetter: (ch) => this.typeLetter(ch),
      onAcceptFlux: () => this.acceptFluxWord(),
    });

    this.state = {
      phase: 'start', // 'start' | 'playing' | 'paused' | 'ended'
      mode: 'timed', // 'timed' | 'zen'
      seed: 42,
      board: null,
      usedWords: new Set(),
      score: 0,
      bestScore: Number(localStorage.getItem(BEST_KEY) || 0),
      weldsCount: 0,
      maxOverlap: 0,
      timeLeft: ROUND_SECONDS,
      maxTime: ROUND_SECONDS,
      sparkCharges: 2,
      lockedOverlap: 2,
      typedTail: '',
      fluxWord: null,
      contracts: createContracts(),
      stats: {
        streak3Plus: 0,
        relaysTriggered: 0,
        turnsAndBranches: 0,
      },
      feedback: {
        kind: 'info',
        icon: '⚡',
        text: 'Click a suffix or type letters to weld your next word onto the circuit.',
        delta: '',
      },
      muted: false,
    };

    this._lastTick = null;
    this._raf = null;
    this._bindControls();
    this._initFromQuery();
  }

  _bindControls() {
    window.addEventListener('keydown', (e) => this._handleKeydown(e));
    window.addEventListener('resize', () => {
      this.sparks.resize();
      this.render();
    });

    document.getElementById('btn-start-timed').addEventListener('click', () => this.startNewGame('timed'));
    document.getElementById('btn-start-zen').addEventListener('click', () => this.startNewGame('zen'));
    document.getElementById('btn-play-again').addEventListener('click', () => this.startNewGame(this.state.mode));
    document.getElementById('btn-dir').addEventListener('click', () => this.toggleDirection());
    document.getElementById('btn-flux').addEventListener('click', () => this.triggerFluxHint());
    document.getElementById('btn-reforge').addEventListener('click', () => this.reforgeSeed());
    document.getElementById('btn-erase').addEventListener('click', () => this.eraseLetter());
    document.getElementById('btn-weld').addEventListener('click', () => this.submitWeld());
    document.getElementById('btn-mute').addEventListener('click', () => {
      this.state.muted = this.sound.toggleMute();
      this.render();
    });
    document.getElementById('btn-pause').addEventListener('click', () => this.togglePause());
  }

  _initFromQuery() {
    const params = new URLSearchParams(window.location.search);
    const shot = params.get('shot');
    const seed = Number(params.get('seed') || 42);

    if (shot === 'play') {
      this._setupShowcaseBoard(seed, 'play');
    } else if (shot === 'branch') {
      this._setupShowcaseBoard(seed, 'branch');
    } else if (shot === 'end') {
      this._setupShowcaseBoard(seed, 'end');
    } else if (shot === 'start') {
      this._setupShowcaseBoard(seed, 'start');
    } else {
      this._setupShowcaseBoard(seed, 'start');
    }
  }

  startNewGame(mode = 'timed', customSeed = null) {
    const seed = customSeed ?? Math.floor(Math.random() * 100000);
    this.state.mode = mode;
    this.state.seed = seed;
    this.state.phase = 'playing';
    this.state.board = new BlueprintBoard(seed);
    this.state.usedWords = new Set();
    this.state.score = 0;
    this.state.weldsCount = 0;
    this.state.maxOverlap = 0;
    this.state.timeLeft = ROUND_SECONDS;
    this.state.maxTime = ROUND_SECONDS;
    this.state.sparkCharges = 2;
    this.state.typedTail = '';
    this.state.fluxWord = null;
    this.state.contracts = createContracts();
    this.state.stats = { streak3Plus: 0, relaysTriggered: 0, turnsAndBranches: 0 };

    const rng = createRng(seed + 7);
    const seedWord = this.dict.pickSeed(rng, this.state.usedWords);
    this.state.board.placeSeedWord(seedWord, 1, 1, 'H');
    this.state.usedWords.add(seedWord);
    this._pickDefaultOverlap();

    this.state.feedback = {
      kind: 'info',
      icon: '⚡',
      text: `Anchor ready: ${seedWord}. Type letters or click a glowing tile to weld!`,
      delta: '',
    };

    this.ui.showStartOverlay(false);
    this.ui.showEndOverlay(false);
    this.sparks.resize();
    this.render();
    this._startTimerLoop();
  }

  _pickDefaultOverlap() {
    const active = this.state.board.getActiveWord();
    if (!active) return;
    const open = this.dict.getOpenWelds(active.text, this.state.usedWords);
    const preferred = open.find((w) => w.len === 3) ?? open[0];
    this.state.lockedOverlap = preferred ? preferred.len : 2;
  }

  _getCurrentPrefix() {
    const active = this.state.board.getActiveWord();
    if (!active) return '';
    return active.text.slice(-this.state.lockedOverlap) + this.state.typedTail;
  }

  selectAnchor(wordId) {
    if (this.state.phase !== 'playing') return;
    const prevId = this.state.board.activeWordId;
    const chosen = this.state.board.setActiveWord(wordId);
    if (!chosen) return;
    this.state.typedTail = '';
    this.state.fluxWord = null;
    this._pickDefaultOverlap();
    if (prevId !== wordId) {
      this.sound.playLock(this.state.lockedOverlap);
      this.state.feedback = {
        kind: 'info',
        icon: '⑂',
        text: `Branched to ${chosen.text} — pick a direction (Shift) and weld off its tail!`,
        delta: '',
      };
    }
    this.render();
  }

  lockOverlap(len) {
    if (this.state.phase !== 'playing') return;
    const active = this.state.board.getActiveWord();
    if (!active || len < 2 || len >= active.text.length) return;
    this.state.lockedOverlap = len;
    this.state.typedTail = '';
    this.state.fluxWord = null;
    this.sound.playLock(len);
    const suffix = active.text.slice(-len);
    const bonus = len > 2 ? ` · +${(len - 2) * 2}s bonus` : '';
    this.state.feedback = {
      kind: 'info',
      icon: '🧲',
      text: `Locked ${len}-letter weld …${suffix} (×${len} score${bonus})`,
      delta: '',
    };
    this.render();
  }

  toggleDirection() {
    if (this.state.phase !== 'playing') return;
    const dir = this.state.board.toggleDirection();
    this.sound.playKey(true);
    this.state.feedback = {
      kind: 'info',
      icon: dir === 'H' ? '→' : '↓',
      text: dir === 'H' ? 'Steering RIGHT (→) across the blueprint.' : 'Steering DOWN (↓) across the blueprint.',
      delta: '',
    };
    this.render();
  }

  typeLetter(ch) {
    if (this.state.phase !== 'playing') return;
    const letter = ch.toUpperCase();
    if (!/^[A-Z]$/.test(letter)) return;
    if (this.state.lockedOverlap + this.state.typedTail.length >= 12) return;

    this.state.fluxWord = null;
    const nextPrefix = this._getCurrentPrefix() + letter;
    const validNext = this.dict.getValidNextLetters(this._getCurrentPrefix(), this.state.usedWords);
    const isHot = validNext.has(letter) || this.dict.has(nextPrefix);
    this.state.typedTail += letter;
    this.sound.playKey(isHot);
    this.render();
  }

  eraseLetter() {
    if (this.state.phase !== 'playing') return;
    if (this.state.typedTail.length > 0) {
      this.state.typedTail = this.state.typedTail.slice(0, -1);
      this.sound.playKey(true);
      this.render();
    } else if (this.state.fluxWord) {
      this.state.fluxWord = null;
      this.render();
    }
  }

  triggerFluxHint() {
    if (this.state.phase !== 'playing') return;
    if (this.state.sparkCharges <= 0) {
      this.sound.playError();
      this.state.feedback = { kind: 'error', icon: '!', text: 'No Flux Charges left — land a 3+ letter weld to earn one!', delta: '' };
      this.render();
      return;
    }

    const active = this.state.board.getActiveWord();
    const open = this.dict.getOpenWelds(active.text, this.state.usedWords);
    // Prefer a high-overlap continuation if available
    const bestWeld = open.slice().reverse().find((w) => w.sample) ?? open[0];
    if (!bestWeld || !bestWeld.sample) {
      this.sound.playError();
      this.state.feedback = { kind: 'error', icon: '!', text: 'No open welds on this word — click another word to branch!', delta: '' };
      this.render();
      return;
    }

    this.state.sparkCharges -= 1;
    this.state.lockedOverlap = bestWeld.len;
    this.state.typedTail = '';
    this.state.fluxWord = bestWeld.sample;
    this.sound.playFlux();
    this.state.feedback = {
      kind: 'flux',
      icon: '⚡',
      text: `Flux Blueprint projected: ${bestWeld.sample} (${bestWeld.len}-letter weld). Click it or press Enter to weld!`,
      delta: '-1 ⚡',
    };
    this.render();
  }

  acceptFluxWord() {
    if (!this.state.fluxWord || this.state.phase !== 'playing') return;
    const active = this.state.board.getActiveWord();
    const tail = this.state.fluxWord.slice(this.state.lockedOverlap);
    this.state.typedTail = tail;
    this.state.fluxWord = null;
    if (active) this.submitWeld();
  }

  reforgeSeed() {
    if (this.state.phase !== 'playing') return;
    const rng = createRng(this.state.seed + this.state.board.words.length * 31);
    const fresh = this.dict.pickSeed(rng, this.state.usedWords);
    const spot = this.state.board.findFreshSeedSpot(fresh.length);
    this.state.board.placeSeedWord(fresh, spot.r, spot.c, spot.dir);
    this.state.usedWords.add(fresh);
    this.state.typedTail = '';
    this.state.fluxWord = null;
    if (this.state.mode === 'timed') {
      this.state.timeLeft = Math.max(1, this.state.timeLeft - 4);
    }
    this._pickDefaultOverlap();
    this.sound.playError();
    this.state.feedback = {
      kind: 'warn',
      icon: '✂',
      text: `Reforged fresh anchor: ${fresh}`,
      delta: this.state.mode === 'timed' ? '-4s' : '',
    };
    this.render();
  }

  submitWeld() {
    if (this.state.phase !== 'playing') return;
    if (this.state.fluxWord && this.state.typedTail.length === 0) {
      this.acceptFluxWord();
      return;
    }

    const active = this.state.board.getActiveWord();
    if (!active) return;

    const candidate = this._getCurrentPrefix().toUpperCase();
    if (candidate.length <= this.state.lockedOverlap) {
      this.sound.playError();
      this.state.feedback = { kind: 'error', icon: '✕', text: 'Add at least one new letter past the overlap.', delta: '' };
      this.render();
      return;
    }

    if (this.state.usedWords.has(candidate)) {
      this.sound.playError();
      this.state.feedback = { kind: 'error', icon: '✕', text: `${candidate} was already welded this round.`, delta: '' };
      this.render();
      return;
    }

    if (!this.dict.has(candidate)) {
      this.sound.playError();
      this.state.feedback = { kind: 'error', icon: '✕', text: `${candidate} is not in the workshop lexicon.`, delta: '' };
      this.render();
      return;
    }

    const bestOverlap = Math.max(this.state.lockedOverlap, this.dict.findOverlap(active.text, candidate));
    const didTurnOrBranch = (active.dir !== this.state.board.direction) ||
      (active.id !== this.state.board.words[this.state.board.words.length - 1].id);

    const previewPlan = this.state.board.computePlacement(active, candidate, bestOverlap, this.state.board.direction);
    const previewRelays = previewPlan.ok ? previewPlan.relays : [];
    const evalScore = evaluateWeldScore(candidate, bestOverlap, previewRelays);

    const placed = this.state.board.placeWeldedWord(active, candidate, bestOverlap, this.state.board.direction, evalScore.total);
    if (!placed) {
      this.sound.playError();
      this.state.feedback = { kind: 'error', icon: '✕', text: 'Blueprint is full — press Reforge for a fresh board!', delta: '' };
      this.render();
      return;
    }

    // Recalculate exact score in case fallback direction hit different relays
    const finalScore = evaluateWeldScore(candidate, bestOverlap, placed.relaysHit);
    placed.score = finalScore.total;

    this.state.usedWords.add(candidate);
    this.state.score += finalScore.total;
    this.state.weldsCount += 1;
    this.state.maxOverlap = Math.max(this.state.maxOverlap, bestOverlap);
    this.state.sparkCharges = Math.min(5, this.state.sparkCharges + finalScore.sparkGain);
    if (this.state.mode === 'timed' && finalScore.timeBonus > 0) {
      this.state.timeLeft = Math.min(this.state.maxTime, this.state.timeLeft + finalScore.timeBonus);
    }

    this.state.stats.streak3Plus = bestOverlap >= 3 ? this.state.stats.streak3Plus + 1 : 0;
    this.state.stats.relaysTriggered += placed.relaysHit.length;
    if (didTurnOrBranch) this.state.stats.turnsAndBranches += 1;

    const doneContracts = updateContracts(this.state.contracts, this.state.stats, finalScore);
    let contractBonus = 0;
    for (const c of doneContracts) {
      contractBonus += c.reward;
      this.state.score += c.reward;
    }

    if (this.state.score > this.state.bestScore) {
      this.state.bestScore = this.state.score;
      localStorage.setItem(BEST_KEY, String(this.state.bestScore));
    }

    this.state.typedTail = '';
    this.state.fluxWord = null;
    this._pickDefaultOverlap();

    // Sparks + sound feedback
    const weldPt = placed.coords[Math.min(bestOverlap - 1, placed.coords.length - 1)];
    const center = this.ui.getCellCenter(weldPt.r, weldPt.c);
    this.sparks.burst(center.x, center.y, placed.relaysHit.length > 0 ? '#22d3ee' : '#f59e0b', 22);
    if (doneContracts.length > 0) {
      this.sound.playContract();
    } else {
      this.sound.playWeld(bestOverlap, placed.relaysHit.length > 0);
    }

    const parts = [`${candidate} on ${active.text}: ${candidate.length}×${bestOverlap}`];
    if (finalScore.multiplier > 1) parts.push(`×${finalScore.multiplier} RELAY`);
    if (finalScore.flatBonus > 0) parts.push(`+${finalScore.flatBonus} PAD`);
    if (finalScore.timeBonus > 0 && this.state.mode === 'timed') parts.push(`+${finalScore.timeBonus}s`);
    if (doneContracts.length > 0) parts.push(`Contract +${contractBonus}: ${doneContracts[0].title}`);

    this.state.feedback = {
      kind: 'success',
      icon: '✓',
      text: parts.join(' · '),
      delta: `+${finalScore.total + contractBonus}`,
    };
    this.render();
  }

  togglePause() {
    if (this.state.phase === 'playing') {
      this.state.phase = 'paused';
      this.state.feedback = { kind: 'warn', icon: '⏸', text: 'Paused — press Esc or Pause to resume.', delta: '' };
      this.render();
    } else if (this.state.phase === 'paused') {
      this.state.phase = 'playing';
      this._lastTick = performance.now();
      this.state.feedback = { kind: 'info', icon: '▶', text: 'Resumed! Keep welding the circuit.', delta: '' };
      this.render();
    }
  }

  _handleKeydown(e) {
    if (this.state.phase === 'start' && e.key === 'Enter') {
      e.preventDefault();
      this.startNewGame('timed');
      return;
    }
    if (this.state.phase === 'ended' && e.key === 'Enter') {
      e.preventDefault();
      this.startNewGame(this.state.mode);
      return;
    }
    if (e.key === 'Escape') {
      e.preventDefault();
      this.togglePause();
      return;
    }
    if (this.state.phase !== 'playing') return;

    if (e.key === 'Enter') {
      e.preventDefault();
      this.submitWeld();
    } else if (e.key === 'Backspace') {
      e.preventDefault();
      this.eraseLetter();
    } else if (e.key === 'Shift') {
      e.preventDefault();
      this.toggleDirection();
    } else if (e.key === ' ') {
      e.preventDefault();
      this.triggerFluxHint();
    } else if (e.key === 'Tab') {
      e.preventDefault();
      this.reforgeSeed();
    } else if (/^[a-zA-Z]$/.test(e.key) && !e.ctrlKey && !e.metaKey && !e.altKey) {
      e.preventDefault();
      this.typeLetter(e.key);
    }
  }

  _startTimerLoop() {
    if (this._raf) cancelAnimationFrame(this._raf);
    this._lastTick = performance.now();
    const loop = (now) => {
      if (this.state.phase === 'playing' && this.state.mode === 'timed') {
        const dt = (now - this._lastTick) / 1000;
        this.state.timeLeft -= dt;
        if (this.state.timeLeft <= 0) {
          this.state.timeLeft = 0;
          this.state.phase = 'ended';
          this.ui.showEndOverlay(true, this.state);
        }
        this.ui.renderHud(this.state);
      }
      this._lastTick = now;
      this._raf = requestAnimationFrame(loop);
    };
    this._raf = requestAnimationFrame(loop);
  }

  render() {
    const active = this.state.board?.getActiveWord();
    const openWelds = active ? this.dict.getOpenWelds(active.text, this.state.usedWords) : [];
    const currentPrefix = this._getCurrentPrefix();
    const validNextLetters = active ? this.dict.getValidNextLetters(currentPrefix, this.state.usedWords) : new Map();

    let previewWord = '';
    if (this.state.typedTail.length > 0) {
      previewWord = currentPrefix;
    } else if (this.state.fluxWord) {
      previewWord = this.state.fluxWord;
    }

    const previewPlan = (active && previewWord.length > this.state.lockedOverlap)
      ? this.state.board.computePlacement(active, previewWord, this.state.lockedOverlap, this.state.board.direction)
      : null;

    const candidateValid = this.state.typedTail.length > 0 &&
      this.dict.has(currentPrefix) &&
      !this.state.usedWords.has(currentPrefix);

    this.ui.renderHud(this.state);
    this.ui.renderThread(this.state);
    this.ui.renderBoard(this.state, previewPlan);
    this.ui.renderOpenWelds(this.state, openWelds);
    this.ui.renderContracts(this.state.contracts);
    this.ui.renderTileTray(this.state, validNextLetters, candidateValid);
    this.ui.renderFeedback(this.state.feedback);
  }

  // Deterministic real game states for genuine browser screenshot captures (?shot=...)
  _setupShowcaseBoard(seed, shotKind) {
    this.state.mode = 'timed';
    this.state.seed = seed;
    this.state.phase = 'playing';
    this.state.board = new BlueprintBoard(seed);
    this.state.usedWords = new Set();
    this.state.score = 0;
    this.state.bestScore = 248;
    this.state.weldsCount = 0;
    this.state.maxOverlap = 0;
    this.state.timeLeft = 64;
    this.state.maxTime = ROUND_SECONDS;
    this.state.sparkCharges = 3;
    this.state.contracts = createContracts();
    this.state.stats = { streak3Plus: 0, relaysTriggered: 0, turnsAndBranches: 0 };

    const script = [
      { word: 'PLANET', dir: 'H', seed: true },
      { word: 'NETWORK', dir: 'H' },
      { word: 'WORKSHOP', dir: 'V' },
      { word: 'SHOPPING', dir: 'H' },
    ];

    for (const step of script) {
      if (step.seed) {
        this.state.board.placeSeedWord(step.word, 1, 1, 'H');
        this.state.usedWords.add(step.word);
      } else {
        this.state.board.setDirection(step.dir);
        const active = this.state.board.getActiveWord();
        const ov = this.dict.findOverlap(active.text, step.word);
        this.state.lockedOverlap = ov;
        this.state.typedTail = step.word.slice(ov);
        this.submitWeld();
      }
    }

    if (shotKind === 'play') {
      this.state.timeLeft = 62;
      this.state.board.setDirection('H');
      this.state.lockedOverlap = 3; // ING -> INGEST
      this.state.typedTail = 'EST';
      this.state.feedback = {
        kind: 'success',
        icon: '✓',
        text: 'SHOPPING on WORKSHOP: 8×4 ×2 RELAY · +9s · Contract +25: Score 30+ on one weld',
        delta: '+89',
      };
      this.ui.showStartOverlay(false);
      this.ui.showEndOverlay(false);
      this.render();
      const latest = this.state.board.getActiveWord();
      const pt = latest.coords[2];
      const c = this.ui.getCellCenter(pt.r, pt.c);
      this.sparks.seedStaticSparks([{ x: c.x, y: c.y, color: '#f59e0b' }]);
    } else if (shotKind === 'branch') {
      // Showcase clicking an earlier word (PLANET) to branch vertically + Flux Pulse ghost blueprint!
      this.state.timeLeft = 51;
      const planet = this.state.board.words[0];
      this.state.board.setActiveWord(planet.id);
      this.state.board.setDirection('V');
      this.state.lockedOverlap = 3; // NET -> NETHER
      this.state.typedTail = '';
      this.state.fluxWord = 'NETHER';
      this.state.feedback = {
        kind: 'flux',
        icon: '⑂',
        text: 'Branched from PLANET ↓ · Flux Blueprint: NETHER (3-letter weld) — click ghost tiles to weld!',
        delta: '⚡ HINT',
      };
      this.ui.showStartOverlay(false);
      this.ui.showEndOverlay(false);
      this.render();
      const pt = planet.coords[planet.coords.length - 1];
      const c = this.ui.getCellCenter(pt.r, pt.c);
      this.sparks.seedStaticSparks([{ x: c.x, y: c.y, color: '#22d3ee' }]);
    } else if (shotKind === 'end') {
      this.state.timeLeft = 0;
      this.state.phase = 'ended';
      this.state.bestScore = Math.max(this.state.bestScore, this.state.score);
      this.render();
      this.ui.showStartOverlay(false);
      this.ui.showEndOverlay(true, this.state);
    } else {
      // 'start'
      this.state.phase = 'start';
      this.render();
      this.ui.showEndOverlay(false);
      this.ui.showStartOverlay(true);
    }
  }
}

window.addEventListener('DOMContentLoaded', () => {
  window.__rivet = new RivetGame();
});
