// Interactive DOM renderer for the 2D Blueprint Board, Magnetic Tile Tray,
// Open Welds Radar, Contracts, Thread Strip, and Start/End overlays.

import { GRID_COLS, GRID_ROWS } from './board.js';

const KEYBOARD_ROWS = [
  ['Q', 'W', 'E', 'R', 'T', 'Y', 'U', 'I', 'O', 'P'],
  ['A', 'S', 'D', 'F', 'G', 'H', 'J', 'K', 'L'],
  ['Z', 'X', 'C', 'V', 'B', 'N', 'M'],
];

export class WorkshopUI {
  constructor(handlers) {
    this.handlers = handlers;
    this.els = {
      score: document.getElementById('hud-score'),
      welds: document.getElementById('hud-welds'),
      best: document.getElementById('hud-best'),
      timer: document.getElementById('hud-timer'),
      timerBar: document.getElementById('hud-timer-bar'),
      sparks: document.getElementById('hud-sparks'),
      threadStrip: document.getElementById('thread-strip'),
      threadMeta: document.getElementById('thread-meta'),
      boardGrid: document.getElementById('blueprint-grid'),
      boardSvg: document.getElementById('circuit-svg'),
      contractsList: document.getElementById('contracts-list'),
      openWeldsList: document.getElementById('open-welds-list'),
      openWeldsTitle: document.getElementById('open-welds-title'),
      feedbackBanner: document.getElementById('feedback-banner'),
      tileTray: document.getElementById('tile-tray'),
      dirBtn: document.getElementById('btn-dir'),
      fluxBtn: document.getElementById('btn-flux'),
      weldBtn: document.getElementById('btn-weld'),
      muteBtn: document.getElementById('btn-mute'),
      pauseBtn: document.getElementById('btn-pause'),
      startOverlay: document.getElementById('start-overlay'),
      endOverlay: document.getElementById('end-overlay'),
      endStats: document.getElementById('end-stats'),
      endChain: document.getElementById('end-chain'),
      endBadge: document.getElementById('end-badge'),
    };
  }

  renderHud(state) {
    this.els.score.textContent = state.score;
    this.els.welds.textContent = state.weldsCount;
    this.els.best.textContent = state.bestScore;
    if (state.mode === 'zen') {
      this.els.timer.textContent = '∞';
      this.els.timerBar.style.width = '100%';
    } else {
      const secs = Math.max(0, Math.ceil(state.timeLeft));
      this.els.timer.textContent = `${secs}s`;
      const pct = Math.max(0, Math.min(100, (state.timeLeft / state.maxTime) * 100));
      this.els.timerBar.style.width = `${pct}%`;
      this.els.timerBar.classList.toggle('low', state.timeLeft <= 15);
    }
    this.els.sparks.textContent = `${state.sparkCharges}`;
    this.els.dirBtn.innerHTML = state.board.direction === 'H'
      ? '<span class="key-cap">Shift</span> STEER <strong>→ RIGHT</strong>'
      : '<span class="key-cap">Shift</span> STEER <strong>↓ DOWN</strong>';
    this.els.fluxBtn.disabled = state.sparkCharges <= 0;
    this.els.fluxBtn.innerHTML = `<span class="key-cap">Space</span> FLUX HINT <strong>⚡${state.sparkCharges}</strong>`;
    this.els.muteBtn.textContent = state.muted ? '🔇' : '🔊';
  }

  renderThread(state) {
    const words = state.board.words;
    const totalLetters = words.reduce((acc, w) => acc + (w.text.length - w.overlapLen), 0);
    this.els.threadMeta.textContent = `${totalLetters} LETTERS · ${words.length} WORDS · CLICK ANY BOARD WORD TO BRANCH`;
    const frag = document.createDocumentFragment();
    words.forEach((w, idx) => {
      const chip = document.createElement('button');
      chip.type = 'button';
      chip.className = 'thread-word' + (w.id === state.board.activeWordId ? ' active' : '');
      chip.title = `Click to branch from ${w.text}`;
      const seam = w.overlapLen > 0 ? `<span class="tw-seam">${w.text.slice(0, w.overlapLen)}</span>` : '';
      const rest = `<span class="tw-rest">${w.text.slice(w.overlapLen)}</span>`;
      const dirIcon = w.dir === 'V' ? '↓' : '→';
      chip.innerHTML = `${idx > 0 ? '<span class="tw-link">•</span>' : ''}${seam}${rest}<span class="tw-dir">${dirIcon}</span>`;
      chip.addEventListener('click', () => this.handlers.onSelectAnchor(w.id));
      frag.appendChild(chip);
    });
    this.els.threadStrip.innerHTML = '';
    this.els.threadStrip.appendChild(frag);
  }

  renderBoard(state, previewPlan) {
    const grid = this.els.boardGrid;
    grid.style.gridTemplateColumns = `repeat(${GRID_COLS}, 1fr)`;
    grid.style.gridTemplateRows = `repeat(${GRID_ROWS}, 1fr)`;

    const activeWord = state.board.getActiveWord();
    const activeCoords = new Map();
    if (activeWord) {
      activeWord.coords.forEach((pt, idx) => {
        activeCoords.set(`${pt.r},${pt.c}`, { idx, len: activeWord.coords.length });
      });
    }

    // Build preview map (either player's typed word or Flux Pulse ghost word)
    const previewMap = new Map();
    if (previewPlan && previewPlan.ok) {
      previewPlan.coords.forEach((pt, idx) => {
        previewMap.set(`${pt.r},${pt.c}`, {
          letter: pt.letter,
          isOverlap: idx < state.lockedOverlap,
          isGhost: Boolean(state.fluxWord && state.typedTail.length === 0),
          isCursor: idx === previewPlan.coords.length - 1,
        });
      });
    }

    const frag = document.createDocumentFragment();
    for (let r = 0; r < GRID_ROWS; r++) {
      for (let c = 0; c < GRID_COLS; c++) {
        const key = `${r},${c}`;
        const cell = document.createElement('div');
        cell.className = 'grid-cell';
        cell.dataset.r = r;
        cell.dataset.c = c;

        const relay = state.board.relays.get(key);
        const placed = state.board.cells.get(key);
        const prev = previewMap.get(key);
        const activeInfo = activeCoords.get(key);

        if (relay && !relay.triggered) {
          cell.classList.add('has-relay', `relay-${relay.type.id.replace(/[^a-z0-9]/gi, 'spark')}`);
          cell.title = relay.type.title;
          if (!placed && !prev) {
            cell.innerHTML = `<span class="relay-badge">${relay.type.label}</span>`;
          }
        }

        if (placed) {
          cell.classList.add('filled');
          if (placed.welded) cell.classList.add('welded');
          if (activeInfo) {
            cell.classList.add('active-word');
            const distFromEnd = activeInfo.len - activeInfo.idx;
            if (distFromEnd <= state.lockedOverlap) {
              cell.classList.add('locked-suffix');
            }
            if (distFromEnd >= 2 && distFromEnd <= Math.min(5, activeInfo.len - 1)) {
              cell.classList.add('clickable-suffix');
              cell.title = `Click to lock ${distFromEnd}-letter overlap (${activeWord.text.slice(-distFromEnd)})`;
              cell.addEventListener('click', (e) => {
                e.stopPropagation();
                this.handlers.onLockOverlap(distFromEnd);
              });
            }
          } else {
            // Clicking any non-active placed word branches directly from it!
            const targetWordId = Array.from(placed.wordIds)[placed.wordIds.size - 1];
            cell.classList.add('branchable');
            cell.title = 'Click to branch from this word';
            cell.addEventListener('click', () => this.handlers.onSelectAnchor(targetWordId));
          }
          cell.innerHTML = `<span class="tile-letter">${placed.letter}</span>${placed.welded ? '<span class="rivet-dot"></span>' : ''}`;
        }

        if (prev) {
          cell.classList.add(prev.isGhost ? 'ghost-tile' : 'preview-tile');
          if (prev.isOverlap) cell.classList.add('preview-overlap');
          if (prev.isCursor && !prev.isGhost) cell.classList.add('preview-cursor');
          if (relay && !relay.triggered) cell.classList.add('preview-hits-relay');
          if (prev.isGhost) {
            cell.title = `Click to auto-weld ${state.fluxWord}!`;
            cell.addEventListener('click', () => this.handlers.onAcceptFlux());
          }
          const relayTag = relay && !relay.triggered ? `<span class="mini-relay">${relay.type.label}</span>` : '';
          cell.innerHTML = `<span class="tile-letter">${prev.letter}</span>${relayTag}`;
        }

        frag.appendChild(cell);
      }
    }

    grid.innerHTML = '';
    grid.appendChild(frag);
    this._renderCircuitTraces(state, previewPlan);
  }

  _renderCircuitTraces(state, previewPlan) {
    const svg = this.els.boardSvg;
    const grid = this.els.boardGrid;
    const w = grid.clientWidth || 780;
    const h = grid.clientHeight || 420;
    svg.setAttribute('viewBox', `0 0 ${w} ${h}`);
    const cellW = w / GRID_COLS;
    const cellH = h / GRID_ROWS;
    const cx = (c) => (c + 0.5) * cellW;
    const cy = (r) => (r + 0.5) * cellH;

    const lines = [];
    for (const word of state.board.words) {
      if (!word.weldPins || word.weldPins.length === 0) continue;
      for (const pin of word.weldPins) {
        if (pin.shared) continue;
        lines.push(
          `<line x1="${cx(pin.from.c)}" y1="${cy(pin.from.r)}" x2="${cx(pin.to.c)}" y2="${cy(pin.to.r)}" class="trace-line" />`
        );
      }
    }

    if (previewPlan && previewPlan.ok && previewPlan.weldPins) {
      for (const pin of previewPlan.weldPins) {
        if (pin.shared) continue;
        lines.push(
          `<line x1="${cx(pin.from.c)}" y1="${cy(pin.from.r)}" x2="${cx(pin.to.c)}" y2="${cy(pin.to.r)}" class="trace-line preview" />`
        );
      }
    }
    svg.innerHTML = lines.join('');
  }

  renderOpenWelds(state, openWelds) {
    const active = state.board.getActiveWord();
    this.els.openWeldsTitle.textContent = active ? `after ${active.text}` : '';
    const maxCount = Math.max(1, ...openWelds.map((w) => w.count));

    if (openWelds.length === 0) {
      this.els.openWeldsList.innerHTML = '<div class="empty-welds">Dead end! Click any board word to branch, or press Reforge.</div>';
      return;
    }

    const frag = document.createDocumentFragment();
    for (const item of openWelds) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'open-weld-row' + (item.len === state.lockedOverlap ? ' selected' : '');
      const pct = Math.max(12, Math.round((item.count / maxCount) * 100));
      const bonus = item.len > 2 ? `+${(item.len - 2) * 2}s` : '';
      btn.innerHTML = `
        <span class="ow-suffix">…${item.suffix}</span>
        <span class="ow-bar-wrap"><span class="ow-bar" style="width:${pct}%"></span></span>
        <span class="ow-count">${item.count} ${bonus ? `<em>${bonus}</em>` : ''}</span>
      `;
      btn.addEventListener('click', () => this.handlers.onLockOverlap(item.len));
      frag.appendChild(btn);
    }
    this.els.openWeldsList.innerHTML = '';
    this.els.openWeldsList.appendChild(frag);
  }

  renderContracts(contracts) {
    const frag = document.createDocumentFragment();
    for (const c of contracts) {
      const row = document.createElement('div');
      row.className = 'contract-row' + (c.done ? ' done' : '');
      const pct = Math.min(100, Math.round((c.progress / c.target) * 100));
      row.innerHTML = `
        <span class="contract-check">${c.done ? '✓' : ''}</span>
        <div class="contract-body">
          <div class="contract-top">
            <span class="contract-title">${c.title}</span>
            <span class="contract-reward">+${c.reward}</span>
          </div>
          <div class="contract-meter"><span style="width:${pct}%"></span></div>
        </div>
      `;
      frag.appendChild(row);
    }
    this.els.contractsList.innerHTML = '';
    this.els.contractsList.appendChild(frag);
  }

  renderTileTray(state, validNextLetters, candidateValid) {
    const frag = document.createDocumentFragment();
    for (const rowLetters of KEYBOARD_ROWS) {
      const rowEl = document.createElement('div');
      rowEl.className = 'tray-row';
      for (const ch of rowLetters) {
        const count = validNextLetters.get(ch) ?? 0;
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'tray-key' + (count > 0 ? ' hot' : ' dim');
        btn.innerHTML = `<span class="tk-char">${ch}</span>${count > 0 ? `<span class="tk-cnt">${count > 99 ? '99+' : count}</span>` : ''}`;
        btn.addEventListener('click', () => this.handlers.onTypeLetter(ch));
        rowEl.appendChild(btn);
      }
      frag.appendChild(rowEl);
    }
    this.els.tileTray.innerHTML = '';
    this.els.tileTray.appendChild(frag);
    this.els.weldBtn.classList.toggle('ready', candidateValid);
  }

  renderFeedback(feedback) {
    const el = this.els.feedbackBanner;
    el.className = `feedback-banner ${feedback.kind || 'info'}`;
    el.innerHTML = `
      <span class="fb-icon">${feedback.icon || '⚡'}</span>
      <span class="fb-text">${feedback.text}</span>
      ${feedback.delta ? `<span class="fb-delta">${feedback.delta}</span>` : ''}
    `;
  }

  showStartOverlay(show) {
    this.els.startOverlay.classList.toggle('hidden', !show);
  }

  showEndOverlay(show, state) {
    this.els.endOverlay.classList.toggle('hidden', !show);
    if (!show || !state) return;

    const rankTitle = state.score >= 300 ? 'MASTER WELDER'
      : state.score >= 180 ? 'CIRCUIT ARCHITECT'
      : state.score >= 90 ? 'BENCH APPRENTICE'
      : 'FIRST SPARK';
    this.els.endBadge.textContent = rankTitle;

    const completedContracts = state.contracts.filter((c) => c.done).length;
    this.els.endStats.innerHTML = `
      <div class="end-stat"><span>FINAL SCORE</span><strong>${state.score}</strong></div>
      <div class="end-stat"><span>WORDS WELDED</span><strong>${state.weldsCount}</strong></div>
      <div class="end-stat"><span>BEST OVERLAP</span><strong>${state.maxOverlap} letters</strong></div>
      <div class="end-stat"><span>RELAYS HIT</span><strong>${state.stats.relaysTriggered}</strong></div>
      <div class="end-stat"><span>CONTRACTS</span><strong>${completedContracts} / ${state.contracts.length}</strong></div>
      <div class="end-stat"><span>PERSONAL BEST</span><strong>${state.bestScore}</strong></div>
    `;

    this.els.endChain.innerHTML = state.board.words
      .map((w) => {
        const seam = w.overlapLen > 0 ? `<em>${w.text.slice(0, w.overlapLen)}</em>` : '';
        return `<span class="end-chip">${seam}${w.text.slice(w.overlapLen)}</span>`;
      })
      .join('<span class="end-arrow">→</span>');
  }

  getCellCenter(r, c) {
    const grid = this.els.boardGrid;
    const cellW = grid.clientWidth / GRID_COLS;
    const cellH = grid.clientHeight / GRID_ROWS;
    return { x: (c + 0.5) * cellW, y: (r + 0.5) * cellH };
  }
}
