// 闲庭纸牌 — 蜘蛛纸牌交互界面（拖拽、单击智能移牌、动态列高压缩、提示循环、编号复盘、自动存档）

import { audio } from './audio.js';
import { storage } from './storage.js';
import {
  SUIT_NAME,
  SUIT_SYMBOL,
  suitClass,
  suitSvg,
  renderCardInner,
  cardAriaLabel,
  uiIcon,
} from './cards.js';
import {
  SPIDER_DIFFICULTIES,
  getSpiderDiff,
  createSpiderGame,
  getMovableStartIndex,
  canPickUp,
  canDropOn,
  applyMove,
  canDealStock,
  dealStock,
  canUndo,
  undoMove,
  getRankedMoves,
  findBestTapTarget,
} from './spider-core.js';

export function formatDuration(sec) {
  const s = Math.max(0, Math.floor(sec || 0));
  const m = Math.floor(s / 60);
  const r = s % 60;
  if (m >= 60) {
    const h = Math.floor(m / 60);
    return `${h}:${String(m % 60).padStart(2, '0')}:${String(r).padStart(2, '0')}`;
  }
  return `${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}`;
}

export class SpiderUI {
  constructor(root, host) {
    this.root = root;
    this.host = host;
    this.state = null;
    this.active = false;
    this.timerId = null;
    this.saveTick = 0;
    this.drag = null;
    this.selected = null; // 仅在关闭单击自动移牌时用于两点移牌 { col, idx }
    this.hintCache = { key: '', moves: [], cursor: 0 };
    this.hintTimer = null;
    this.animMeta = null; // { dealtIds: Set, flippedIds: Set }
    this.cardW = 80;
    this.cardH = 110;
    this.resizeObs = null;

    this._onPointerMove = this._handlePointerMove.bind(this);
    this._onPointerUp = this._handlePointerUp.bind(this);
    this._onKeyDown = this._handleKeyDown.bind(this);
    this._onResize = () => { if (this.active && this.state) this.layout(); };
    this._onVisChange = () => {
      if (document.visibilityState === 'hidden' && this.active && this.state) {
        this._persist();
      }
    };

    this._buildShell();
  }

  _buildShell() {
    this.root.innerHTML = `
      <div class="sp-shell">
        <header class="game-bar sp-bar">
          <div class="bar-group bar-left">
            <button type="button" class="bar-btn" data-act="back" aria-label="返回大厅">
              ${uiIcon('back', 18)}<span class="btn-lbl">大厅</span>
            </button>
            <button type="button" class="diff-chip" data-act="new" id="sp-diff-btn" title="切换难度或开始新局"></button>
            <button type="button" class="seed-chip" data-act="seed" id="sp-seed-btn" title="查看、复制或输入牌局编号"></button>
          </div>

          <div class="sp-stats" aria-label="本局数据">
            <div class="stat-item"><span class="stat-k">得分</span><span class="stat-v" id="sp-score">500</span></div>
            <div class="stat-item"><span class="stat-k">步数</span><span class="stat-v" id="sp-moves">0</span></div>
            <div class="stat-item"><span class="stat-k">用时</span><span class="stat-v" id="sp-time">00:00</span></div>
          </div>

          <div class="bar-group bar-right">
            <button type="button" class="bar-btn sp-desk-only" data-act="undo" id="sp-undo-btn" aria-label="撤销">
              ${uiIcon('undo', 17)}<span class="btn-lbl">撤销</span><span class="btn-badge" data-undo-badge hidden></span>
            </button>
            <button type="button" class="bar-btn sp-desk-only" data-act="hint" id="sp-hint-btn" aria-label="提示">
              ${uiIcon('hint', 17)}<span class="btn-lbl">提示</span><span class="btn-badge" data-hint-badge hidden></span>
            </button>
            <button type="button" class="bar-btn sp-desk-only" data-act="new" aria-label="新局">
              ${uiIcon('plus', 17)}<span class="btn-lbl">新局</span>
            </button>
            <button type="button" class="bar-btn" data-act="settings" aria-label="设置">
              ${uiIcon('gear', 18)}<span class="btn-lbl sp-wide-lbl">设置</span>
            </button>
          </div>
        </header>

        <div class="sp-board" id="sp-board">
          <div class="sp-top-row" id="sp-top-row">
            <div class="sp-foundations" id="sp-foundations" aria-label="已收齐牌组"></div>
            <button type="button" class="sp-stock" id="sp-stock" aria-label="发牌堆"></button>
          </div>
          <div class="sp-tableau" id="sp-tableau" aria-label="十列牌区"></div>
        </div>

        <nav class="sp-mobile-dock" aria-label="快捷操作">
          <button type="button" class="dock-btn" data-act="undo" id="sp-undo-mob">
            ${uiIcon('undo', 18)}<span class="btn-lbl">撤销</span><span class="btn-badge" data-undo-badge hidden></span>
          </button>
          <button type="button" class="dock-btn" data-act="hint" id="sp-hint-mob">
            ${uiIcon('hint', 18)}<span class="btn-lbl">提示</span><span class="btn-badge" data-hint-badge hidden></span>
          </button>
          <button type="button" class="dock-btn" data-act="restart">
            ${uiIcon('refresh', 18)}<span class="btn-lbl">重玩</span>
          </button>
          <button type="button" class="dock-btn" data-act="new">
            ${uiIcon('plus', 18)}<span class="btn-lbl">新局</span>
          </button>
        </nav>

        <div class="sp-drag-layer" id="sp-drag-layer" aria-hidden="true"></div>
      </div>
    `;

    this.el = {
      diffBtn: this.root.querySelector('#sp-diff-btn'),
      seedBtn: this.root.querySelector('#sp-seed-btn'),
      score: this.root.querySelector('#sp-score'),
      moves: this.root.querySelector('#sp-moves'),
      time: this.root.querySelector('#sp-time'),
      undoBtns: [this.root.querySelector('#sp-undo-btn'), this.root.querySelector('#sp-undo-mob')],
      hintBtns: [this.root.querySelector('#sp-hint-btn'), this.root.querySelector('#sp-hint-mob')],
      board: this.root.querySelector('#sp-board'),
      topRow: this.root.querySelector('#sp-top-row'),
      foundations: this.root.querySelector('#sp-foundations'),
      stock: this.root.querySelector('#sp-stock'),
      tableau: this.root.querySelector('#sp-tableau'),
      dragLayer: this.root.querySelector('#sp-drag-layer'),
    };

    this.root.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-act]');
      if (!btn || btn.disabled) return;
      const act = btn.dataset.act;
      audio.play('click');
      if (act === 'back') {
        this._persist();
        this.host.goLobby();
      } else if (act === 'undo') {
        this.doUndo();
      } else if (act === 'hint') {
        this.doHint();
      } else if (act === 'restart') {
        this.restartCurrent();
      } else if (act === 'new') {
        this.openNewGameModal(false);
      } else if (act === 'seed') {
        this.openNewGameModal(true);
      } else if (act === 'settings') {
        this.host.openSettings();
      }
    });

    this.el.stock.addEventListener('click', () => this.doDeal());
    this.el.tableau.addEventListener('pointerdown', (e) => this._handlePointerDown(e));

    if (typeof ResizeObserver !== 'undefined') {
      this.resizeObs = new ResizeObserver(() => {
        if (this.active && this.state) this.layout();
      });
      this.resizeObs.observe(this.el.board);
    }
  }

  setActive(active) {
    if (this.active === active) return;
    this.active = active;
    if (active) {
      window.addEventListener('resize', this._onResize);
      window.addEventListener('keydown', this._onKeyDown);
      document.addEventListener('visibilitychange', this._onVisChange);
      this._startTimer();
      if (this.state) {
        requestAnimationFrame(() => this.layout());
      }
    } else {
      this._cancelDrag();
      this._clearHint();
      this._stopTimer();
      this._persist();
      window.removeEventListener('resize', this._onResize);
      window.removeEventListener('keydown', this._onKeyDown);
      document.removeEventListener('visibilitychange', this._onVisChange);
    }
  }

  onPrefsChanged() {
    if (!this.state) return;
    if (storage.prefs.spiderTapMove) this.selected = null;
    if (this.active) {
      this.render();
    }
  }

  _recordAbandonIfNeeded() {
    const st = this.state;
    if (st && !st.won && !st.recorded && st.moves >= 3) {
      st.recorded = true;
      storage.recordSpiderResult(st.diff, {
        won: false,
        score: st.score,
        moves: st.moves,
        timeSec: st.elapsedSec,
      });
    }
  }

  startNew(diffId = storage.prefs.spiderDiff, { seed = null, isRestart = false } = {}) {
    if (!isRestart) {
      this._recordAbandonIfNeeded();
    }
    const cfg = getSpiderDiff(diffId);
    storage.setPref('spiderDiff', cfg.id);
    this._cancelDrag();
    this._clearHint();
    this.selected = null;
    this.hintCache = { key: '', moves: [], cursor: 0 };
    this.state = createSpiderGame(cfg.id, seed);
    this.state.recorded = false;
    this.animMeta = {
      dealtIds: new Set(this.state.cols.map((c) => c[c.length - 1]?.id).filter(Boolean)),
      flippedIds: new Set(),
    };
    audio.play('shuffle');
    this._persist();
    this.render();
    this._startTimer();
  }

  restartCurrent() {
    if (!this.state) return;
    this.startNew(this.state.diff, { seed: this.state.seed, isRestart: true });
    this.host.toast(`已重开牌局 #${this.state.seed}`, 'info', 1600);
  }

  resume() {
    const saved = storage.data.spiderSave;
    if (!saved || !Array.isArray(saved.cols) || saved.cols.length !== 10) {
      this.startNew(storage.prefs.spiderDiff);
      return;
    }
    this._cancelDrag();
    this._clearHint();
    this.selected = null;
    this.hintCache = { key: '', moves: [], cursor: 0 };
    this.state = {
      ...saved,
      history: Array.isArray(saved.history) ? saved.history : [],
      completed: Array.isArray(saved.completed) ? saved.completed : [],
      stock: Array.isArray(saved.stock) ? saved.stock : [],
      recorded: Boolean(saved.recorded),
    };
    this.animMeta = null;
    this.render();
    this._startTimer();
  }

  _persist() {
    const st = this.state;
    if (!st) return;
    if (st.won) {
      storage.clearSpiderSave();
      this.host.onSaveChanged();
      return;
    }
    const snap = {
      ...st,
      history: st.history.slice(-60),
    };
    storage.saveSpider(snap);
    this.host.onSaveChanged();
  }

  _startTimer() {
    this._stopTimer();
    if (!this.active) return;
    this.timerId = window.setInterval(() => {
      if (!this.active || !this.state || this.state.won) return;
      if (document.visibilityState !== 'visible') return;
      if (this.state.moves === 0 && this.state.undosUsed === 0) return;
      this.state.elapsedSec += 1;
      this.el.time.textContent = formatDuration(this.state.elapsedSec);
      this.saveTick += 1;
      if (this.saveTick >= 10) {
        this.saveTick = 0;
        this._persist();
      }
    }, 1000);
  }

  _stopTimer() {
    if (this.timerId) {
      clearInterval(this.timerId);
      this.timerId = null;
    }
  }

  _boardKey() {
    const st = this.state;
    return st.cols.map((col) => col.map((c) => `${c.id}${c.faceUp ? 'u' : 'd'}`).join(',')).join('|') + `:${st.stock.length}`;
  }

  _updateHud() {
    const st = this.state;
    const cfg = getSpiderDiff(st.diff);
    this.el.diffBtn.className = `diff-chip is-${cfg.id}`;
    this.el.diffBtn.innerHTML = `<span>${cfg.name}</span><span class="diff-sub">${cfg.badge}</span>`;
    this.el.seedBtn.textContent = `#${st.seed}`;
    this.el.score.textContent = String(st.score);
    this.el.moves.textContent = String(st.moves);
    this.el.time.textContent = formatDuration(st.elapsedSec);

    const undoOk = canUndo(st);
    const undoLimited = Number.isFinite(cfg.maxUndo);
    const undoLeft = undoLimited ? Math.max(0, cfg.maxUndo - st.undosUsed) : Infinity;
    for (const b of this.el.undoBtns) {
      b.disabled = !undoOk;
      b.title = undoLimited
        ? (undoLeft === 0 ? '本局撤销次数已用完' : `撤销（剩余 ${undoLeft}/${cfg.maxUndo} 次，每次 -${cfg.undoPenalty} 分）`)
        : (cfg.undoPenalty > 0 ? `撤销（每次 -${cfg.undoPenalty} 分）` : '撤销');
      const badge = b.querySelector('[data-undo-badge]');
      if (undoLimited) {
        badge.hidden = false;
        badge.textContent = `${undoLeft}/${cfg.maxUndo}`;
        badge.classList.toggle('is-empty', undoLeft === 0);
      } else {
        badge.hidden = true;
      }
    }

    const hintDisabledByDiff = cfg.maxHints === 0;
    const hintLimited = Number.isFinite(cfg.maxHints) && cfg.maxHints > 0;
    const hintLeft = hintLimited ? Math.max(0, cfg.maxHints - st.hintsUsed) : (hintDisabledByDiff ? 0 : Infinity);
    const samePos = this.hintCache.key === this._boardKey() && this.hintCache.moves.length > 0;
    for (const b of this.el.hintBtns) {
      b.disabled = st.won || hintDisabledByDiff || (hintLimited && hintLeft === 0 && !samePos);
      b.classList.toggle('is-locked', hintDisabledByDiff);
      b.title = hintDisabledByDiff
        ? '炼狱难度已禁用提示'
        : hintLimited
          ? `提示（剩余 ${hintLeft}/${cfg.maxHints} 次，同一局面可重复查看）`
          : '智能提示';
      const badge = b.querySelector('[data-hint-badge]');
      if (hintDisabledByDiff) {
        badge.hidden = false;
        badge.textContent = '禁';
        badge.classList.add('is-empty');
      } else if (hintLimited) {
        badge.hidden = false;
        badge.textContent = `${hintLeft}/${cfg.maxHints}`;
        badge.classList.toggle('is-empty', hintLeft === 0);
      } else {
        badge.hidden = true;
      }
    }
  }

  render() {
    const st = this.state;
    if (!st) return;
    this._updateHud();

    // 1. 8 个收牌槽
    let fHtml = '';
    for (let i = 0; i < 8; i++) {
      const suit = st.completed[i];
      if (suit) {
        fHtml += `
          <div class="sp-slot is-done" aria-label="已收齐${SUIT_NAME[suit]}">
            <div class="pcard is-spider is-foundation ${suitClass(suit, 13)}">
              ${renderCardInner({ suit, rank: 13 }, { layout: 'spider' })}
            </div>
          </div>
        `;
      } else {
        fHtml += `<div class="sp-slot" aria-hidden="true"><span class="sp-slot-mark">K</span></div>`;
      }
    }
    this.el.foundations.innerHTML = fHtml;

    // 2. 发牌堆（最多 5 叠）
    const nStock = st.stock.length;
    this.el.stock.disabled = nStock === 0 || st.won;
    this.el.stock.setAttribute('aria-label', nStock > 0 ? `发牌，还剩 ${nStock} 轮（${nStock * 10} 张）` : '发牌堆已空');
    if (nStock === 0) {
      this.el.stock.innerHTML = `<div class="sp-slot is-empty-stock"><span class="sp-slot-mark">空</span></div>`;
    } else {
      let sHtml = '';
      for (let i = 0; i < nStock; i++) {
        sHtml += `<div class="pcard is-back sp-stock-card" style="--si:${i}"></div>`;
      }
      sHtml += `<span class="sp-stock-count">×${nStock}</span>`;
      this.el.stock.innerHTML = sHtml;
    }

    // 3. 10 列牌区
    const anim = this.animMeta;
    this.animMeta = null;
    let tHtml = '';
    for (let c = 0; c < 10; c++) {
      const col = st.cols[c];
      const movStart = getMovableStartIndex(col);
      let cHtml = `<div class="sp-slot sp-col-base" data-col="${c}"></div>`;
      for (let i = 0; i < col.length; i++) {
        const card = col[i];
        if (!card.faceUp) {
          cHtml += `<div class="pcard is-back sp-card is-down" data-col="${c}" data-idx="${i}" data-id="${card.id}" style="z-index:${i + 1}"></div>`;
        } else {
          const movable = i >= movStart;
          const isSel = this.selected && this.selected.col === c && i >= this.selected.idx;
          const isDealt = anim?.dealtIds?.has(card.id);
          const isFlip = anim?.flippedIds?.has(card.id);
          const cls = [
            'pcard',
            'is-spider',
            'sp-card',
            suitClass(card.suit, card.rank),
            movable ? 'is-movable' : 'is-blocked',
            isSel ? 'is-selected' : '',
            isDealt ? 'is-dealt' : '',
            isFlip ? 'is-flipped' : '',
          ].filter(Boolean).join(' ');
          const delay = isDealt ? `animation-delay:${c * 28}ms;` : '';
          cHtml += `<div class="${cls}" data-col="${c}" data-idx="${i}" data-id="${card.id}" style="z-index:${i + 1};${delay}" role="button" aria-label="${cardAriaLabel(card)}">${renderCardInner(card, { layout: 'spider' })}</div>`;
        }
      }
      tHtml += `<div class="sp-col" data-col="${c}" aria-label="第 ${c + 1} 列，${col.length} 张">${cHtml}</div>`;
    }
    this.el.tableau.innerHTML = tHtml;
    this.layout();
  }

  /** 动态计算牌尺寸与每列独立纵向间距，确保 18~25 张长列绝不溢出屏幕 */
  layout() {
    const st = this.state;
    if (!st) return;
    const boardRect = this.el.board.getBoundingClientRect();
    if (boardRect.width < 100 || boardRect.height < 100) return;

    const cs = getComputedStyle(this.el.board);
    const padX = (parseFloat(cs.paddingLeft) || 0) + (parseFloat(cs.paddingRight) || 0);
    const padY = (parseFloat(cs.paddingTop) || 0) + (parseFloat(cs.paddingBottom) || 0);
    const innerW = Math.max(260, boardRect.width - padX);
    const innerH = Math.max(240, boardRect.height - padY);

    const isNarrow = innerW < 560;
    const gap = isNarrow ? 3 : innerW < 820 ? 6 : 9;
    const maxByW = Math.floor((innerW - gap * 9) / 10);
    // 兼顾超宽屏/横屏高度，避免牌过高挤占列堆叠空间
    const maxByH = Math.floor((innerH * 0.27) / 1.38);
    const cardW = Math.max(28, Math.min(104, maxByW, Math.max(isNarrow ? 32 : 58, maxByH)));
    const cardH = Math.round(cardW * (isNarrow ? 1.48 : 1.38));
    const rowGap = isNarrow ? 10 : 12;
    const stockStep = Math.max(5, Math.min(16, Math.floor((cardW + gap) * 0.19)));
    const gridW = cardW * 10 + gap * 9;

    this.cardW = cardW;
    this.cardH = cardH;

    this.el.board.style.setProperty('--sp-cw', `${cardW}px`);
    this.el.board.style.setProperty('--sp-ch', `${cardH}px`);
    this.el.board.style.setProperty('--sp-gap', `${gap}px`);
    this.el.board.style.setProperty('--sp-grid-w', `${gridW}px`);
    this.el.board.style.setProperty('--sp-row-gap', `${rowGap}px`);
    this.el.board.style.setProperty('--sp-stock-step', `${stockStep}px`);
    this.el.board.classList.toggle('is-compact-cards', cardW < 56);
    this.el.board.classList.toggle('is-tiny-cards', cardW < 42);

    const availTabH = Math.max(cardH + 40, innerH - cardH - rowGap - 6);
    const large = storage.prefs.largeText;
    const idealDown = Math.max(isNarrow ? 6 : 4, Math.min(13, Math.round(cardH * (isNarrow ? 0.13 : 0.115))));
    const idealUp = Math.max(isNarrow ? (large ? 24 : 21) : 24, Math.min(large ? 36 : 31, Math.round(cardH * (large ? 0.29 : 0.255))));

    const colEls = this.el.tableau.querySelectorAll('.sp-col');
    for (let c = 0; c < 10; c++) {
      const col = st.cols[c];
      const colEl = colEls[c];
      if (!colEl || !col.length) continue;

      let nDown = 0;
      let nUp = 0;
      for (let i = 0; i < col.length - 1; i++) {
        if (col[i].faceUp) nUp++;
        else nDown++;
      }

      let downStep = idealDown;
      let upStep = idealUp;
      const budget = Math.max(0, availTabH - cardH);
      if (nDown * downStep + nUp * upStep > budget) {
        // 先压缩暗牌间距，再按比例压缩明牌间距
        const minDown = isNarrow ? 2.5 : 3.5;
        if (nDown > 0) {
          downStep = Math.max(minDown, Math.min(idealDown, (budget - nUp * idealUp) / nDown));
        }
        const rem = Math.max(0, budget - nDown * downStep);
        if (nUp > 0 && nUp * upStep > rem) {
          upStep = Math.max(isNarrow ? 10 : 12, rem / nUp);
          // 极端超长列（>26张）继续等比压缩确保完全在屏内
          if (nDown * downStep + nUp * upStep > budget) {
            const scale = budget / Math.max(1, nDown * downStep + nUp * upStep);
            downStep *= scale;
            upStep *= scale;
          }
        }
      }

      const cardEls = colEl.querySelectorAll('.sp-card');
      let y = 0;
      for (let i = 0; i < cardEls.length; i++) {
        cardEls[i].style.top = `${y.toFixed(1)}px`;
        if (i < col.length - 1) {
          y += col[i].faceUp ? upStep : downStep;
        }
      }
      colEl.dataset.upStep = String(upStep);
    }
  }

  _shakeEl(el) {
    if (!el) return;
    el.classList.remove('is-shake');
    void el.offsetWidth;
    el.classList.add('is-shake');
    window.setTimeout(() => el.classList.remove('is-shake'), 320);
  }

  _handlePointerDown(e) {
    if (!this.active || !this.state || this.state.won) return;
    if (e.button !== undefined && e.button !== 0 && e.pointerType === 'mouse') return;
    if (this.drag) return;

    const cardEl = e.target.closest('.sp-card');
    const colEl = e.target.closest('.sp-col');

    // 两点移牌模式：点击空列或目标列落牌
    if (!storage.prefs.spiderTapMove && this.selected && colEl) {
      const targetCol = Number(colEl.dataset.col);
      if (targetCol !== this.selected.col && canDropOn(this.state, this.selected.col, this.selected.idx, targetCol)) {
        const { col, idx } = this.selected;
        this.selected = null;
        this._executeMove(col, idx, targetCol);
        return;
      }
    }

    if (!cardEl) {
      if (this.selected) {
        this.selected = null;
        this.render();
      }
      return;
    }

    const col = Number(cardEl.dataset.col);
    const idx = Number(cardEl.dataset.idx);
    if (!canPickUp(this.state, col, idx)) {
      if (this.state.cols[col]?.[idx]?.faceUp) {
        this._shakeEl(cardEl);
        audio.play('warn');
      }
      return;
    }

    this._clearHint();
    const rect = cardEl.getBoundingClientRect();
    const srcColEl = this.el.tableau.querySelector(`.sp-col[data-col="${col}"]`);
    const allCards = Array.from(srcColEl.querySelectorAll('.sp-card'));
    const stackEls = allCards.slice(idx);
    const upStep = Math.max(16, Math.min(30, parseFloat(srcColEl.dataset.upStep) || 24));

    this.drag = {
      pointerId: e.pointerId,
      fromCol: col,
      fromIdx: idx,
      startX: e.clientX,
      startY: e.clientY,
      offsetX: e.clientX - rect.left,
      offsetY: e.clientY - rect.top,
      started: false,
      stackEls,
      upStep,
      targetCol: -1,
      cardEl,
    };

    window.addEventListener('pointermove', this._onPointerMove, { passive: false });
    window.addEventListener('pointerup', this._onPointerUp);
    window.addEventListener('pointercancel', this._onPointerUp);
  }

  _handlePointerMove(e) {
    const d = this.drag;
    if (!d || e.pointerId !== d.pointerId) return;
    const dx = e.clientX - d.startX;
    const dy = e.clientY - d.startY;

    if (!d.started) {
      if (Math.hypot(dx, dy) < 7) return;
      d.started = true;
      this.selected = null;
      // 创建悬浮拖拽牌叠
      const layer = this.el.dragLayer;
      layer.innerHTML = '';
      layer.style.width = `${this.cardW}px`;
      layer.style.height = `${this.cardH + (d.stackEls.length - 1) * d.upStep}px`;
      layer.classList.toggle('is-compact-cards', this.cardW < 56);
      layer.classList.toggle('is-tiny-cards', this.cardW < 42);
      layer.style.setProperty('--sp-cw', `${this.cardW}px`);
      layer.style.setProperty('--sp-ch', `${this.cardH}px`);
      d.stackEls.forEach((el, k) => {
        const clone = el.cloneNode(true);
        clone.classList.remove('is-selected', 'is-dealt', 'is-flipped', 'is-hint-src');
        clone.style.top = `${k * d.upStep}px`;
        clone.style.left = '0px';
        clone.style.zIndex = String(k + 1);
        layer.appendChild(clone);
        el.classList.add('is-dragging-src');
      });
      layer.classList.add('is-active');
      audio.play('select');
    }

    e.preventDefault();
    const x = e.clientX - d.offsetX;
    const y = e.clientY - d.offsetY;
    this.el.dragLayer.style.transform = `translate3d(${x.toFixed(1)}px, ${y.toFixed(1)}px, 0) scale(1.025)`;

    const best = this._findDropCol(x, y);
    if (best !== d.targetCol) {
      this._setDropHighlight(best);
      d.targetCol = best;
    }
  }

  _findDropCol(dragLeft, dragTop) {
    const d = this.drag;
    if (!d) return -1;
    const dragRight = dragLeft + this.cardW;
    const dragCenter = dragLeft + this.cardW / 2;
    const dragBottom = dragTop + this.cardH;
    const colEls = this.el.tableau.querySelectorAll('.sp-col');
    let bestCol = -1;
    let bestScore = -Infinity;

    for (let c = 0; c < 10; c++) {
      if (!canDropOn(this.state, d.fromCol, d.fromIdx, c)) continue;
      const r = colEls[c].getBoundingClientRect();
      if (dragBottom < r.top - 24 || dragTop > r.bottom + 24) continue;
      const overlap = Math.min(dragRight, r.right) - Math.max(dragLeft, r.left);
      const dist = Math.abs(dragCenter - (r.left + r.width / 2));
      if (overlap >= this.cardW * 0.16 || dist <= this.cardW * 0.78) {
        const sc = overlap * 2 - dist;
        if (sc > bestScore) {
          bestScore = sc;
          bestCol = c;
        }
      }
    }
    return bestCol;
  }

  _setDropHighlight(colIdx) {
    this.el.tableau.querySelectorAll('.sp-col.is-drop-target').forEach((el) => el.classList.remove('is-drop-target'));
    if (colIdx >= 0) {
      const el = this.el.tableau.querySelector(`.sp-col[data-col="${colIdx}"]`);
      if (el) el.classList.add('is-drop-target');
    }
  }

  _handlePointerUp(e) {
    const d = this.drag;
    if (!d || e.pointerId !== d.pointerId) return;
    const wasStarted = d.started;
    const { fromCol, fromIdx, targetCol, cardEl } = d;
    this._cancelDrag();

    if (e.type === 'pointercancel') return;

    if (wasStarted) {
      if (targetCol >= 0 && canDropOn(this.state, fromCol, fromIdx, targetCol)) {
        this._executeMove(fromCol, fromIdx, targetCol);
      } else {
        audio.play('card');
      }
      return;
    }

    // 单击
    if (storage.prefs.spiderTapMove) {
      const dst = findBestTapTarget(this.state, fromCol, fromIdx);
      if (dst >= 0) {
        this._executeMove(fromCol, fromIdx, dst);
      } else {
        this._shakeEl(cardEl);
        audio.play('warn');
      }
    } else {
      if (this.selected && this.selected.col === fromCol && this.selected.idx === fromIdx) {
        this.selected = null;
      } else {
        this.selected = { col: fromCol, idx: fromIdx };
        audio.play('select');
      }
      this.render();
    }
  }

  _cancelDrag() {
    if (!this.drag) return;
    for (const el of this.drag.stackEls) el.classList.remove('is-dragging-src');
    this.el.dragLayer.classList.remove('is-active');
    this.el.dragLayer.innerHTML = '';
    this._setDropHighlight(-1);
    this.drag = null;
    window.removeEventListener('pointermove', this._onPointerMove);
    window.removeEventListener('pointerup', this._onPointerUp);
    window.removeEventListener('pointercancel', this._onPointerUp);
  }

  _executeMove(fromCol, fromIdx, toCol) {
    const res = applyMove(this.state, fromCol, fromIdx, toCol, true);
    if (!res.ok) return;
    this._clearHint();
    this.selected = null;

    const flippedIds = new Set();
    if (res.flippedSrc) {
      const src = this.state.cols[fromCol];
      if (src.length) flippedIds.add(src[src.length - 1].id);
    }
    if (res.completedRun?.flipped) {
      const dst = this.state.cols[toCol];
      if (dst.length) flippedIds.add(dst[dst.length - 1].id);
    }
    this.animMeta = { dealtIds: new Set(), flippedIds };

    if (res.completedRun) {
      audio.play('complete');
      this.host.toast(`收齐一组 ${SUIT_SYMBOL[res.completedRun.suit]}${SUIT_NAME[res.completedRun.suit]}！+100 分`, 'good', 2000);
    } else {
      audio.play('card');
      if (res.flippedSrc) window.setTimeout(() => audio.play('flip'), 70);
    }

    this.render();
    if (res.won) {
      this._handleWin();
    } else {
      this._persist();
    }
  }

  doDeal() {
    if (!this.state || this.state.won) return;
    this._clearHint();
    this.selected = null;
    const chk = canDealStock(this.state);
    if (!chk.ok) {
      if (chk.reason === 'empty-col') {
        audio.play('warn');
        this.host.toast('请先填满所有空列再发牌', 'warn', 2200);
        for (const c of chk.emptyCols) {
          const base = this.el.tableau.querySelector(`.sp-col[data-col="${c}"] .sp-col-base`);
          if (base) {
            base.classList.add('is-warn-slot');
            this._shakeEl(base);
            window.setTimeout(() => base.classList.remove('is-warn-slot'), 900);
          }
        }
      }
      return;
    }

    const res = dealStock(this.state, true);
    if (!res.ok) return;
    const dealtIds = new Set();
    const flippedIds = new Set();
    for (let c = 0; c < 10; c++) {
      const col = this.state.cols[c];
      if (col.length) dealtIds.add(col[col.length - 1].id);
    }
    for (const cr of res.completedRuns) {
      if (cr.flipped && this.state.cols[cr.colIdx].length) {
        flippedIds.add(this.state.cols[cr.colIdx][this.state.cols[cr.colIdx].length - 1].id);
      }
    }
    this.animMeta = { dealtIds, flippedIds };

    for (let k = 0; k < 4; k++) {
      window.setTimeout(() => { if (this.active) audio.play('deal'); }, k * 65);
    }
    if (res.completedRuns.length) {
      window.setTimeout(() => audio.play('complete'), 260);
      this.host.toast(`发牌收齐 ${res.completedRuns.length} 组！+${res.completedRuns.length * 100} 分`, 'good', 2200);
    }

    this.render();
    if (res.won) {
      this._handleWin();
    } else {
      this._persist();
    }
  }

  doUndo() {
    if (!this.state) return;
    this._clearHint();
    this.selected = null;
    const res = undoMove(this.state);
    if (!res.ok) {
      if (res.reason === 'limit') {
        audio.play('warn');
        this.host.toast('本局撤销次数已用完', 'warn', 1800);
      }
      return;
    }
    audio.play('flip');
    this.render();
    this._persist();
  }

  doHint() {
    const st = this.state;
    if (!st || st.won) return;
    const cfg = getSpiderDiff(st.diff);
    if (cfg.maxHints === 0) {
      audio.play('warn');
      this.host.toast('炼狱难度已禁用提示', 'warn', 1800);
      return;
    }

    const key = this._boardKey();
    const isNewPos = this.hintCache.key !== key;
    if (isNewPos) {
      if (Number.isFinite(cfg.maxHints) && st.hintsUsed >= cfg.maxHints) {
        audio.play('warn');
        this.host.toast(`本局 ${cfg.maxHints} 次提示已用完`, 'warn', 1800);
        return;
      }
      let moves = getRankedMoves(st, { allowNeutral: false });
      if (!moves.length) moves = getRankedMoves(st, { allowNeutral: true }).filter((m) => m.weight > -100);
      this.hintCache = { key, moves, cursor: 0 };
      if (moves.length && Number.isFinite(cfg.maxHints)) {
        st.hintsUsed += 1;
        this._persist();
      }
    } else if (this.hintCache.moves.length > 0) {
      this.hintCache.cursor = (this.hintCache.cursor + 1) % this.hintCache.moves.length;
    }

    this._clearHint();
    this._updateHud();

    if (!this.hintCache.moves.length) {
      const chk = canDealStock(st);
      if (chk.ok) {
        this.el.stock.classList.add('is-hint-dst');
        this.host.toast('当前无更好移法，建议点击右上角发牌', 'info', 2000);
        this.hintTimer = window.setTimeout(() => this._clearHint(), 2000);
      } else if (chk.reason === 'empty-col') {
        this.host.toast('请先将任意牌移入空列，再点击发牌', 'info', 2200);
      } else {
        audio.play('warn');
        this.host.toast('暂无有效移动，可尝试撤销或重玩本局', 'warn', 2400);
      }
      return;
    }

    const mv = this.hintCache.moves[this.hintCache.cursor];
    const srcColEl = this.el.tableau.querySelector(`.sp-col[data-col="${mv.fromCol}"]`);
    const dstColEl = this.el.tableau.querySelector(`.sp-col[data-col="${mv.toCol}"]`);
    if (srcColEl) {
      const cards = srcColEl.querySelectorAll('.sp-card');
      for (let i = mv.fromIdx; i < cards.length; i++) cards[i].classList.add('is-hint-src');
    }
    if (dstColEl) {
      const dstCards = dstColEl.querySelectorAll('.sp-card');
      const target = dstCards.length ? dstCards[dstCards.length - 1] : dstColEl.querySelector('.sp-col-base');
      if (target) target.classList.add('is-hint-dst');
    }
    if (this.hintCache.moves.length > 1) {
      this.host.toast(`提示 ${this.hintCache.cursor + 1}/${this.hintCache.moves.length}（再次点击切换）`, 'info', 1400);
    }
    this.hintTimer = window.setTimeout(() => this._clearHint(), 2200);
  }

  _clearHint() {
    if (this.hintTimer) {
      clearTimeout(this.hintTimer);
      this.hintTimer = null;
    }
    this.root.querySelectorAll('.is-hint-src, .is-hint-dst').forEach((el) => {
      el.classList.remove('is-hint-src', 'is-hint-dst');
    });
  }

  _handleKeyDown(e) {
    if (!this.active || !this.state) return;
    if (document.querySelector('#modal-root:not([hidden])')) return;
    if (e.target.matches('input, textarea, select')) return;
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z') {
      e.preventDefault();
      this.doUndo();
    } else if (!e.metaKey && !e.ctrlKey && !e.altKey) {
      const k = e.key.toLowerCase();
      if (k === 'h') this.doHint();
      else if (k === 'd') this.doDeal();
    }
  }

  _handleWin() {
    const st = this.state;
    if (!st.recorded) {
      st.recorded = true;
      storage.recordSpiderResult(st.diff, {
        won: true,
        score: st.score,
        moves: st.moves,
        timeSec: st.elapsedSec,
      });
    }
    storage.clearSpiderSave();
    this.host.onSaveChanged();
    audio.play('win');
    this.host.confetti(56);

    const cfg = getSpiderDiff(st.diff);
    const idx = SPIDER_DIFFICULTIES.findIndex((d) => d.id === cfg.id);
    const nextCfg = idx >= 0 && idx < SPIDER_DIFFICULTIES.length - 1 ? SPIDER_DIFFICULTIES[idx + 1] : null;
    const rec = storage.data.spiderStats[cfg.id];

    this.host.openModal({
      title: '恭喜通关！',
      width: 440,
      bodyHtml: `
        <div class="result-hero">
          <div class="result-emblem">${uiIcon('crown', 34)}</div>
          <p class="result-sub">蜘蛛纸牌 · ${cfg.name}（${cfg.badge}）· 牌局 #${st.seed}</p>
        </div>
        <div class="result-grid">
          <div class="rg-cell"><span class="rg-k">本局得分</span><span class="rg-v">${st.score}</span></div>
          <div class="rg-cell"><span class="rg-k">总步数</span><span class="rg-v">${st.moves}</span></div>
          <div class="rg-cell"><span class="rg-k">用时</span><span class="rg-v">${formatDuration(st.elapsedSec)}</span></div>
          <div class="rg-cell"><span class="rg-k">当前连胜</span><span class="rg-v">${rec.streak} 局</span></div>
        </div>
        <div class="modal-actions is-stack-sm">
          <button type="button" class="btn btn-primary" data-w="again">再来一局</button>
          ${nextCfg ? `<button type="button" class="btn btn-gold-outline" data-w="harder">挑战「${nextCfg.name}」</button>` : ''}
          <button type="button" class="btn btn-ghost" data-w="lobby">返回大厅</button>
        </div>
      `,
      onMount: (box) => {
        box.querySelector('[data-w="again"]')?.addEventListener('click', () => {
          this.host.closeModal();
          this.startNew(cfg.id);
        });
        box.querySelector('[data-w="harder"]')?.addEventListener('click', () => {
          this.host.closeModal();
          this.startNew(nextCfg.id);
        });
        box.querySelector('[data-w="lobby"]')?.addEventListener('click', () => {
          this.host.closeModal();
          this.host.goLobby();
        });
      },
    });
  }

  openNewGameModal(focusSeed = false) {
    const cur = this.state;
    let pickDiff = cur ? cur.diff : storage.prefs.spiderDiff;

    const renderList = () => SPIDER_DIFFICULTIES.map((d) => `
      <button type="button" class="tier-option is-${d.id}${d.id === pickDiff ? ' is-active' : ''}" data-diff="${d.id}">
        <div class="to-head">
          <span class="to-name">${d.name}</span>
          <span class="to-badge">${d.badge}</span>
        </div>
        <p class="to-desc">${d.desc}</p>
      </button>
    `).join('');

    this.host.openModal({
      title: '蜘蛛纸牌 · 新局与牌局编号',
      width: 540,
      bodyHtml: `
        <div class="tier-list" id="sp-modal-tiers">${renderList()}</div>
        <div class="seed-box">
          <label class="field-lbl" for="sp-seed-input">指定牌局编号（可选，留空则随机）</label>
          <div class="seed-row">
            <input type="text" inputmode="numeric" pattern="[0-9]*" maxlength="7" id="sp-seed-input" class="text-input" placeholder="例如 ${cur ? cur.seed : 202701}">
            ${cur ? `<button type="button" class="btn btn-ghost btn-sm" id="sp-copy-seed">复制当前 #${cur.seed}</button>` : ''}
          </div>
        </div>
        ${cur && !cur.won && cur.moves >= 3 ? '<p class="modal-note">提示：开启新随机局会将当前未完成对局记为 1 次未通关；「重玩本局」不计负。</p>' : ''}
        <div class="modal-actions">
          ${cur ? '<button type="button" class="btn btn-ghost" id="sp-m-restart">重玩本局</button>' : ''}
          <button type="button" class="btn btn-primary" id="sp-m-start">开始新局</button>
        </div>
      `,
      onMount: (box) => {
        const list = box.querySelector('#sp-modal-tiers');
        const input = box.querySelector('#sp-seed-input');
        list.addEventListener('click', (e) => {
          const btn = e.target.closest('[data-diff]');
          if (!btn) return;
          pickDiff = btn.dataset.diff;
          audio.play('click');
          list.innerHTML = renderList();
        });
        box.querySelector('#sp-copy-seed')?.addEventListener('click', async () => {
          const txt = String(cur.seed);
          try {
            await navigator.clipboard.writeText(txt);
            this.host.toast(`已复制牌局编号 #${txt}`, 'good', 1600);
          } catch (_) {
            input.value = txt;
            input.select();
            this.host.toast(`当前牌局编号：#${txt}`, 'info', 2000);
          }
        });
        box.querySelector('#sp-m-restart')?.addEventListener('click', () => {
          this.host.closeModal();
          this.restartCurrent();
        });
        box.querySelector('#sp-m-start')?.addEventListener('click', () => {
          const raw = input.value.trim().replace(/\D+/g, '');
          const seed = raw ? Number(raw) : null;
          this.host.closeModal();
          this.startNew(pickDiff, { seed });
        });
        if (focusSeed && input) input.focus();
      },
    });
  }
}
