// 闲庭纸牌 — 升级（两副牌 · 经典 80 分 / 拖拉机）四人桌交互界面
// 支持：发牌与一键发完、不限时亮主/反主/加固、33张埋底、滑动连选、自动单/双/三排手牌、上轮/底牌/记牌器、断点续玩

import { audio } from './audio.js';
import { storage } from './storage.js';
import {
  SUIT_NAME,
  SUIT_SYMBOL,
  rankLabel,
  suitClass,
  suitSvg,
  renderCardInner,
  cardAriaLabel,
  uiIcon,
} from './cards.js';
import {
  SEAT_NAMES,
  teamOf,
  nextSeat,
  dealShengji,
  isTrump,
  effectiveSuit,
  sumPoints,
  sortHand,
  decomposeSameSuit,
  validateFollow,
  resolveLead,
  determineTrickWinner,
  formatBidLabel,
  getValidBids,
  determineTrumpFromBottom,
  computeRoundOutcome,
} from './shengji-rules.js';
import {
  SJ_DIFFICULTIES,
  getSjDiff,
  buildCardCounterSummary,
  chooseBid,
  chooseBottom,
  choosePlay,
} from './shengji-ai.js';

const SPEED_CFG = {
  slow: { deal: 800, dealBidPause: 1700, bid: 1400, bury: 1300, ai: 820, trick: 1650 },
  normal: { deal: 550, dealBidPause: 1350, bid: 1100, bury: 1050, ai: 540, trick: 1200 },
  fast: { deal: 300, dealBidPause: 900, bid: 700, bury: 600, ai: 300, trick: 800 },
};

function bidKey(b) {
  return `${b.suit}-${b.count}-${b.jokerRank || 0}`;
}

function suitBadgeHtml(suit) {
  if (!suit) return '待定';
  if (suit === 'NT') return '<span class="suit-nt">无主</span>';
  const cls = suit === 'H' || suit === 'D' ? 'is-red' : 'is-blk';
  return `<span class="suit-sym ${cls} ${suitClass(suit, 2)}">${SUIT_SYMBOL[suit]}</span>`;
}

export class ShengjiUI {
  constructor(root, host) {
    this.root = root;
    this.host = host;
    this.state = null;
    this.active = false;
    this.runToken = 0;
    this.timers = new Set();
    this.selected = new Set();
    this.swipe = null;
    this.calloutTimer = null;
    this.resizeObs = null;
    this._lastHandKey = '';
    this._lastHandW = 0;
    this._lastBtnsKey = '';
    this._lastStatusHtml = '';
    this._lastMeKey = '';
    this._arenaKeys = ['', '', '', ''];

    this._onSwipeMove = this._handleSwipeMove.bind(this);
    this._onSwipeEnd = this._handleSwipeEnd.bind(this);
    this._onResize = () => { if (this.active && this.state) this._renderHand(); };
    this._onVisChange = () => {
      if (document.visibilityState === 'hidden' && this.active && this.state) {
        this._persist();
      }
    };

    this._buildShell();
  }

  _speed() {
    return SPEED_CFG[storage.prefs.sjSpeed] || SPEED_CFG.normal;
  }

  _tierOf(seat) {
    const cfg = getSjDiff(this.state.diff);
    return seat === 2 ? cfg.partnerTier : cfg.oppTier;
  }

  _schedule(fn, ms) {
    const token = this.runToken;
    const id = window.setTimeout(() => {
      this.timers.delete(id);
      if (!this.active || this.runToken !== token) return;
      fn();
    }, ms);
    this.timers.add(id);
    return id;
  }

  _clearTimers() {
    for (const id of this.timers) clearTimeout(id);
    this.timers.clear();
  }

  _buildShell() {
    this.root.innerHTML = `
      <div class="sj-shell">
        <header class="game-bar sj-bar">
          <div class="bar-group bar-left">
            <button type="button" class="bar-btn" data-act="back" aria-label="返回大厅">
              ${uiIcon('back', 18)}<span class="btn-lbl">大厅</span>
            </button>
            <button type="button" class="diff-chip" data-act="new" id="sj-diff-btn" title="切换难度或规则"></button>
          </div>

          <div class="sj-hud" id="sj-hud">
            <div class="sj-pill sj-levels" id="sj-levels"></div>
            <div class="sj-pill sj-trump" id="sj-trump"></div>
            <div class="sj-score-box" id="sj-score-box">
              <div class="sj-score-top">
                <span class="sj-role-tag" id="sj-role-tag">抢庄</span>
                <span class="sj-score-txt" id="sj-score-txt">闲家 0 / 80</span>
              </div>
              <div class="sj-meter" aria-hidden="true">
                <div class="sj-meter-fill" id="sj-meter-fill"></div>
                <span class="sj-tick" style="left:25%" title="40分"></span>
                <span class="sj-tick is-key" style="left:50%" title="80分上台"></span>
                <span class="sj-tick" style="left:75%" title="120分"></span>
              </div>
            </div>
          </div>

          <div class="bar-group bar-right">
            <button type="button" class="bar-btn" data-act="last" id="sj-last-btn" aria-label="查看上轮">
              ${uiIcon('history', 17)}<span class="btn-lbl">上轮</span>
            </button>
            <button type="button" class="bar-btn" data-act="bottom" id="sj-bottom-btn" aria-label="查看底牌">
              ${uiIcon('layers', 17)}<span class="btn-lbl">底牌</span>
            </button>
            <button type="button" class="bar-btn" data-act="counter" id="sj-counter-btn" aria-label="记牌器">
              ${uiIcon('eye', 17)}<span class="btn-lbl">记牌</span><span class="btn-badge" id="sj-counter-lock" hidden>锁</span>
            </button>
            <button type="button" class="bar-btn" data-act="new" aria-label="新局">
              ${uiIcon('plus', 17)}<span class="btn-lbl">新局</span>
            </button>
            <button type="button" class="bar-btn" data-act="settings" aria-label="设置">
              ${uiIcon('gear', 18)}<span class="btn-lbl sj-wide-lbl">设置</span>
            </button>
          </div>
        </header>

        <div class="sj-table" id="sj-table">
          <div class="sj-inlay" aria-hidden="true">
            <div class="sj-watermark" id="sj-watermark">闲庭 · 八十分</div>
          </div>

          <div class="sj-seat sj-seat-n" id="sj-seat-2"></div>
          <div class="sj-seat sj-seat-w" id="sj-seat-3"></div>
          <div class="sj-seat sj-seat-e" id="sj-seat-1"></div>

          <div class="sj-arena" id="sj-arena">
            <div class="sj-play sj-play-n" id="sj-play-2"></div>
            <div class="sj-play sj-play-w" id="sj-play-3"></div>
            <div class="sj-play sj-play-e" id="sj-play-1"></div>
            <div class="sj-play sj-play-s" id="sj-play-0"></div>
          </div>

          <div class="sj-callout" id="sj-callout" hidden></div>
        </div>

        <div class="sj-south">
          <div class="sj-action-bar" id="sj-action-bar"></div>
          <div class="sj-hand-wrap" id="sj-hand-wrap" aria-label="你的手牌"></div>
        </div>
      </div>
    `;

    this.el = {
      diffBtn: this.root.querySelector('#sj-diff-btn'),
      levels: this.root.querySelector('#sj-levels'),
      trump: this.root.querySelector('#sj-trump'),
      roleTag: this.root.querySelector('#sj-role-tag'),
      scoreTxt: this.root.querySelector('#sj-score-txt'),
      meterFill: this.root.querySelector('#sj-meter-fill'),
      lastBtn: this.root.querySelector('#sj-last-btn'),
      bottomBtn: this.root.querySelector('#sj-bottom-btn'),
      counterBtn: this.root.querySelector('#sj-counter-btn'),
      counterLock: this.root.querySelector('#sj-counter-lock'),
      table: this.root.querySelector('#sj-table'),
      watermark: this.root.querySelector('#sj-watermark'),
      seats: {
        1: this.root.querySelector('#sj-seat-1'),
        2: this.root.querySelector('#sj-seat-2'),
        3: this.root.querySelector('#sj-seat-3'),
      },
      plays: {
        0: this.root.querySelector('#sj-play-0'),
        1: this.root.querySelector('#sj-play-1'),
        2: this.root.querySelector('#sj-play-2'),
        3: this.root.querySelector('#sj-play-3'),
      },
      callout: this.root.querySelector('#sj-callout'),
      actionBar: this.root.querySelector('#sj-action-bar'),
      handWrap: this.root.querySelector('#sj-hand-wrap'),
    };

    this.root.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-act]');
      if (!btn || btn.disabled) return;
      const act = btn.dataset.act;
      audio.play('click');
      if (act === 'back') {
        this._persist();
        this.host.goLobby();
      } else if (act === 'last') {
        this.openLastTrickModal();
      } else if (act === 'bottom') {
        this.openBottomModal();
      } else if (act === 'counter') {
        this.openCounterModal();
      } else if (act === 'new') {
        this.openNewMatchModal();
      } else if (act === 'settings') {
        this.host.openSettings();
      }
    });

    // 轮间停顿时点击桌面可立即进入下一轮
    this.el.table.addEventListener('click', () => {
      if (this.active && this.state && this.state.phase === 'trickPause') {
        this._clearTimers();
        this._finishTrickPause();
      }
    });

    this.el.handWrap.addEventListener('pointerdown', (e) => this._handleSwipeStart(e));
    // 阻止 iOS/iPadOS Safari 在手牌区触控/滑动时触发整页橡皮筋回弹
    this.el.handWrap.addEventListener('touchmove', (e) => {
      if (e.cancelable) e.preventDefault();
    }, { passive: false });

    // 操作栏事件委托（配合原地更新，避免发牌/选牌时销毁按钮导致丢点击或抖动）
    this.el.actionBar.addEventListener('click', (e) => {
      const bidBtn = e.target.closest('[data-bid-key]');
      if (bidBtn && !bidBtn.disabled) {
        this._userBid(bidBtn.dataset.bidKey);
        return;
      }
      const btn = e.target.closest('[data-sj]');
      if (!btn || btn.disabled) return;
      const act = btn.dataset.sj;
      if (act === 'deal-all') this._dealAllNow();
      else if (act === 'toggle-pause') this._toggleDealPause();
      else if (act === 'pass-bid') { audio.play('click'); this._userPassBid(); }
      else if (act === 'auto-bury') this._userAutoBury();
      else if (act === 'confirm-bury') this._userConfirmBury();
      else if (act === 'hint') this._userHint();
      else if (act === 'play') this._userPlay();
      else if (act === 'clear') {
        this.selected.clear();
        audio.play('click');
        this._renderActions();
        this._syncHandSelection();
      } else if (act === 'show-end') this._openRoundEndModal();
      else if (act === 'next-round') this._nextRound();
    });

    if (typeof ResizeObserver !== 'undefined') {
      this.resizeObs = new ResizeObserver((entries) => {
        if (!this.active || !this.state) return;
        const w = entries[0]?.contentRect?.width ?? this.el.handWrap.clientWidth;
        if (w >= 100 && Math.abs(w - this._lastHandW) >= 1) {
          this._renderHand();
        }
      });
      this.resizeObs.observe(this.el.handWrap);
    }
  }

  _resetRenderCaches() {
    this._lastHandKey = null;
    this._lastBtnsKey = null;
    this._lastStatusHtml = null;
    this._lastMeKey = null;
    this._arenaKeys = [null, null, null, null];
    if (this.el?.plays) {
      for (const s of [0, 1, 2, 3]) {
        if (this.el.plays[s]) this.el.plays[s].innerHTML = '';
      }
    }
  }

  setActive(active) {
    if (this.active === active) return;
    this.active = active;
    if (active) {
      this.runToken++;
      window.addEventListener('resize', this._onResize);
      document.addEventListener('visibilitychange', this._onVisChange);
      if (this.state) {
        requestAnimationFrame(() => {
          if (this.active && this.state) this._renderHand();
        });
      }
    } else {
      this.runToken++;
      this._clearTimers();
      this._endSwipe();
      this._persist();
      window.removeEventListener('resize', this._onResize);
      document.removeEventListener('visibilitychange', this._onVisChange);
    }
  }

  onPrefsChanged() {
    if (!this.state || !this.active) return;
    this.render();
  }

  _currentRules() {
    const p = storage.prefs;
    return {
      throwPenalty: Number(p.sjThrowPenalty) === 0 ? 0 : 10,
      mustPlayMode: p.sjMustPlay || 'A',
      kouDiMode: p.sjKouDiMode || 'standard',
      underdog: Boolean(p.sjUnderdog),
    };
  }

  startNew(diffId = storage.prefs.sjDiff, opts = {}) {
    const cfg = getSjDiff(diffId);
    storage.setPref('sjDiff', cfg.id);
    const startLv = Math.max(2, Math.min(14, Number(opts.startLevel ?? storage.prefs.sjStartLevel) || 2));
    const rules = { ...this._currentRules(), ...(opts.rules || {}) };
    this._startRound({
      diff: cfg.id,
      rules,
      levels: [startLv, startLv],
      dealerSeat: null,
      isFirstRound: true,
      roundNo: 1,
    });
  }

  _startRound({ diff, rules, levels, dealerSeat, isFirstRound, roundNo }) {
    this.runToken++;
    this._clearTimers();
    this.selected.clear();
    const level = isFirstRound || dealerSeat === null ? levels[0] : levels[teamOf(dealerSeat)];
    const deal = dealShengji(level, { underdog: Boolean(rules.underdog) });

    this.state = {
      diff,
      rules,
      levels: levels.slice(),
      level,
      dealerSeat,
      isFirstRound,
      roundNo,
      phase: 'dealing',
      drawOrder: deal.drawOrder,
      dealIdx: 0,
      dealPaused: false,
      seenUserBidKeys: [],
      aiBidHoldUntil: 0,
      aiBidReadyAt: {},
      hands: [[], [], [], []],
      bottom: deal.bottom,
      bottomNewIds: [],
      buriedDone: false,
      currentBid: null,
      bidHistory: [],
      bidAiQueue: [],
      bidWaitUser: false,
      bidUserPassed: false,
      trumpSuit: null,
      flipInfo: null,
      defenderPoints: 0,
      penaltyDelta: 0,
      turn: null,
      currentTrick: null, // { leader, leadSpec, plays: [{ seat, cards }], tags: [] }
      trickHistory: [],
      pendingTrickWin: null,
      outcome: null,
      roundRecorded: false,
    };

    this._resetRenderCaches();
    audio.play('shuffle');
    this._hideCallout();
    this._persist();
    this.render();
    this._schedule(() => this._stepDeal(), 280);
  }

  resume() {
    const saved = storage.data.sjSave;
    if (!saved || !Array.isArray(saved.hands) || saved.hands.length !== 4) {
      this.startNew(storage.prefs.sjDiff);
      return;
    }
    this.runToken++;
    this._clearTimers();
    this.selected.clear();
    this.state = {
      ...saved,
      rules: { ...this._currentRules(), ...(saved.rules || {}) },
      dealPaused: Boolean(saved.dealPaused),
      seenUserBidKeys: Array.isArray(saved.seenUserBidKeys) ? saved.seenUserBidKeys : [],
      aiBidHoldUntil: Number(saved.aiBidHoldUntil) || 0,
      aiBidReadyAt: saved.aiBidReadyAt && typeof saved.aiBidReadyAt === 'object' ? saved.aiBidReadyAt : {},
      bidHistory: Array.isArray(saved.bidHistory) ? saved.bidHistory : [],
      bidAiQueue: Array.isArray(saved.bidAiQueue) ? saved.bidAiQueue : [],
      trickHistory: Array.isArray(saved.trickHistory) ? saved.trickHistory : [],
      bottomNewIds: Array.isArray(saved.bottomNewIds) ? saved.bottomNewIds : [],
    };
    this._resetRenderCaches();
    this._hideCallout();
    this.render();
    this._continuePhase();
  }

  _continuePhase() {
    const st = this.state;
    if (!st || !this.active) return;
    const sp = this._speed();
    if (st.phase === 'dealing') {
      if (!st.dealPaused) this._schedule(() => this._stepDeal(), sp.deal);
    } else if (st.phase === 'bidding') {
      if (!st.bidWaitUser) this._schedule(() => this._stepBidding(), Math.min(600, sp.bid));
    } else if (st.phase === 'burying') {
      if (st.dealerSeat !== 0) this._schedule(() => this._doAiBury(), sp.bury);
    } else if (st.phase === 'playing') {
      if (st.turn !== 0) this._schedule(() => this._doAiPlay(), sp.ai);
    } else if (st.phase === 'trickPause') {
      this._schedule(() => this._finishTrickPause(), sp.trick);
    } else if (st.phase === 'roundEnd' && st.outcome) {
      this._openRoundEndModal();
    }
  }

  _persist() {
    const st = this.state;
    if (!st) return;
    if (st.phase === 'roundEnd' && st.outcome?.matchWon) {
      storage.clearShengjiSave();
      this.host.onSaveChanged();
      return;
    }
    storage.saveShengji(st);
    this.host.onSaveChanged();
  }

  _showCallout(text, kind = 'gold', ms = 1350) {
    if (this.calloutTimer) clearTimeout(this.calloutTimer);
    const el = this.el.callout;
    el.textContent = text;
    el.className = `sj-callout is-${kind}`;
    el.hidden = false;
    void el.offsetWidth;
    el.classList.add('is-show');
    this.calloutTimer = window.setTimeout(() => this._hideCallout(), ms);
  }

  _hideCallout() {
    if (this.calloutTimer) {
      clearTimeout(this.calloutTimer);
      this.calloutTimer = null;
    }
    this.el.callout.classList.remove('is-show');
    this.el.callout.hidden = true;
  }

  // ---------------- 阶段 1：发牌 ----------------

  _stepDeal() {
    const st = this.state;
    if (!st || st.phase !== 'dealing' || st.dealPaused) return;
    if (st.dealIdx >= 25) {
      this._enterBidding();
      return;
    }
    const base = st.dealIdx * 4;
    for (let s = 0; s < 4; s++) {
      st.hands[s].push(st.drawOrder[base + s]);
    }
    st.dealIdx += 1;
    audio.play('deal');

    // 若玩家刚摸到新的可亮/可反/可加固牌，留出 3 张牌的看牌与反应缓冲，避免 AI 瞬间抢亮
    const userBids = getValidBids(st.hands[0], 0, st.level, st.currentBid);
    const seen = new Set(st.seenUserBidKeys || []);
    let gotNewUserBid = false;
    for (const ub of userBids) {
      const k = bidKey(ub);
      if (!seen.has(k)) {
        seen.add(k);
        gotNewUserBid = true;
      }
    }
    if (gotNewUserBid) {
      st.seenUserBidKeys = Array.from(seen);
      st.aiBidHoldUntil = Math.max(st.aiBidHoldUntil || 0, st.dealIdx + 3);
    }

    // 轮转顺序检查 AI 亮主/反主，并加入拟人化 2 张牌思考延迟，避免 0ms 抢跑
    let bidHappened = false;
    const minAiDeal = st.isFirstRound ? 8 : 11;
    if (st.dealIdx >= minAiDeal && st.dealIdx >= (st.aiBidHoldUntil || 0)) {
      const order = [1, 2, 3];
      const rot = st.dealIdx % 3;
      const ready = st.aiBidReadyAt || (st.aiBidReadyAt = {});
      for (let i = 0; i < 3; i++) {
        const s = order[(i + rot) % 3];
        const b = chooseBid(st.hands[s], s, st.level, st.currentBid, {
          tier: this._tierOf(s),
          isFirstRound: st.isFirstRound,
          dealerSeat: st.dealerSeat,
          isFinalWindow: false,
        });
        if (!b) {
          delete ready[s];
          continue;
        }
        if (ready[s] == null) {
          ready[s] = st.dealIdx + 2;
        } else if (st.dealIdx >= ready[s]) {
          this._applyBid(b);
          bidHappened = true;
          break;
        }
      }
    }

    this.render();
    const sp = this._speed();
    if (st.dealIdx >= 25) {
      this._enterBidding();
    } else {
      this._schedule(() => this._stepDeal(), bidHappened ? sp.dealBidPause : sp.deal);
    }
  }

  _toggleDealPause() {
    const st = this.state;
    if (!st || st.phase !== 'dealing') return;
    audio.play('click');
    st.dealPaused = !st.dealPaused;
    this._clearTimers();
    this._persist();
    this._renderActions();
    if (!st.dealPaused) {
      this._schedule(() => this._stepDeal(), Math.min(320, this._speed().deal));
    }
  }

  _dealAllNow() {
    const st = this.state;
    if (!st || st.phase !== 'dealing') return;
    this._clearTimers();
    st.dealPaused = false;
    while (st.dealIdx < 25) {
      const base = st.dealIdx * 4;
      for (let s = 0; s < 4; s++) {
        st.hands[s].push(st.drawOrder[base + s]);
      }
      st.dealIdx += 1;
    }
    audio.play('deal');
    this._enterBidding();
  }

  _applyBid(bid) {
    const st = this.state;
    st.currentBid = bid;
    st.bidHistory.push(bid);
    st.aiBidReadyAt = {};
    audio.play('trump');
    this._showCallout(`${SEAT_NAMES[bid.seat]} ${bid.action} ${formatBidLabel(bid, st.level)}`, 'gold', 1750);
  }

  // ---------------- 阶段 2：最终亮主 / 反主确认 ----------------

  _enterBidding() {
    const st = this.state;
    st.phase = 'bidding';
    st.dealPaused = false;
    st.bidAiQueue = [1, 2, 3];
    st.bidUserPassed = false;
    const userBids = getValidBids(st.hands[0], 0, st.level, st.currentBid);
    // 发完牌后若玩家可亮主、加固或反主，优先不限时等待玩家决定（绝不抢跑）
    if (userBids.length > 0) {
      st.bidWaitUser = true;
      this._persist();
      this.render();
      return;
    }
    st.bidWaitUser = false;
    this._persist();
    this.render();
    this._schedule(() => this._stepBidding(), this._speed().bid);
  }

  _stepBidding() {
    const st = this.state;
    if (!st || st.phase !== 'bidding') return;
    if (st.bidWaitUser) {
      this.render();
      return;
    }

    while (st.bidAiQueue.length > 0) {
      const s = st.bidAiQueue.shift();
      if (s === 0) continue;
      const b = chooseBid(st.hands[s], s, st.level, st.currentBid, {
        tier: this._tierOf(s),
        isFirstRound: st.isFirstRound,
        dealerSeat: st.dealerSeat,
        isFinalWindow: true,
      });
      if (b) {
        this._applyBid(b);
        st.bidAiQueue = [1, 2, 3].filter((x) => x !== s);
        st.bidUserPassed = false;
        this._persist();
        this.render();
        this._schedule(() => this._stepBidding(), this._speed().bid);
        return;
      }
    }

    const userBids = getValidBids(st.hands[0], 0, st.level, st.currentBid);
    if (!st.bidUserPassed && userBids.length > 0) {
      st.bidWaitUser = true;
      this._persist();
      this.render();
      return;
    }

    this._finishBidding();
  }

  _userBid(key) {
    const st = this.state;
    if (!st || (st.phase !== 'dealing' && st.phase !== 'bidding')) return;
    const valid = getValidBids(st.hands[0], 0, st.level, st.currentBid);
    const bid = valid.find((b) => bidKey(b) === key);
    if (!bid) return;
    this._applyBid(bid);
    if (st.phase === 'bidding') {
      this._clearTimers();
      st.bidWaitUser = false;
      st.bidUserPassed = false;
      st.bidAiQueue = [1, 2, 3];
      this._persist();
      this.render();
      this._schedule(() => this._stepBidding(), this._speed().bid);
    } else {
      // 发牌中玩家亮主/反主后稍作停顿，方便看清重新理顺的主牌
      this._clearTimers();
      this._persist();
      this.render();
      if (!st.dealPaused) {
        this._schedule(() => this._stepDeal(), this._speed().dealBidPause);
      }
    }
  }

  _userPassBid() {
    const st = this.state;
    if (!st || st.phase !== 'bidding' || !st.bidWaitUser) return;
    st.bidWaitUser = false;
    st.bidUserPassed = true;
    this._persist();
    this.render();
    this._schedule(() => this._stepBidding(), 180);
  }

  _finishBidding() {
    const st = this.state;
    if (st.currentBid) {
      st.trumpSuit = st.currentBid.suit;
      if (st.isFirstRound || st.dealerSeat === null) {
        st.dealerSeat = st.currentBid.seat;
      }
    } else {
      const flip = determineTrumpFromBottom(st.bottom, st.level);
      st.trumpSuit = flip.suit;
      st.flipInfo = flip;
      let extra = '';
      if (st.isFirstRound || st.dealerSeat === null) {
        st.dealerSeat = 0;
        extra = '，由你坐庄';
      }
      this._showCallout(`无人亮主 · ${flip.reason}${extra}`, 'gold', 2200);
      this.host.toast(`无人亮主：${flip.reason}${extra}`, 'info', 2800);
    }

    // 进入埋底阶段
    st.phase = 'burying';
    st.buriedDone = false;
    st.bottomNewIds = st.bottom.map((c) => c.id);
    st.hands[st.dealerSeat].push(...st.bottom);
    this.selected.clear();
    this._persist();
    this.render();

    if (st.dealerSeat === 0) {
      this.host.toast('你坐庄！已收进 8 张底牌（标「底」），请选 8 张埋底', 'info', 2600);
    } else {
      this._schedule(() => this._doAiBury(), this._speed().bury);
    }
  }

  // ---------------- 阶段 3：埋底 ----------------

  _doAiBury() {
    const st = this.state;
    if (!st || st.phase !== 'burying' || st.dealerSeat === 0) return;
    const d = st.dealerSeat;
    const buried = chooseBottom(st.hands[d], st.level, st.trumpSuit, this._tierOf(d));
    const ids = new Set(buried.map((c) => c.id));
    st.hands[d] = st.hands[d].filter((c) => !ids.has(c.id));
    st.bottom = buried;
    st.bottomNewIds = [];
    st.buriedDone = true;
    this._enterPlaying();
  }

  _userAutoBury() {
    const st = this.state;
    const cfg = getSjDiff(st.diff);
    if (!st || st.phase !== 'burying' || st.dealerSeat !== 0 || !cfg.allowAutoBury) return;
    const pick = chooseBottom(st.hands[0], st.level, st.trumpSuit, 'hard');
    this.selected = new Set(pick.map((c) => c.id));
    audio.play('select');
    this._renderActions();
    this._renderHand();
  }

  _userConfirmBury() {
    const st = this.state;
    if (!st || st.phase !== 'burying' || st.dealerSeat !== 0) return;
    if (this.selected.size !== 8) {
      audio.play('warn');
      this.host.toast(`请选择恰好 8 张底牌（当前已选 ${this.selected.size} 张）`, 'warn', 1800);
      return;
    }
    const buried = st.hands[0].filter((c) => this.selected.has(c.id));
    if (buried.length !== 8) return;
    st.hands[0] = st.hands[0].filter((c) => !this.selected.has(c.id));
    st.bottom = buried;
    st.bottomNewIds = [];
    st.buriedDone = true;
    this.selected.clear();
    audio.play('card');
    this.host.toast(`已埋底 8 张（含 ${sumPoints(buried)} 分），请首出`, 'good', 1800);
    this._enterPlaying();
  }

  // ---------------- 阶段 4：出牌 ----------------

  _enterPlaying() {
    const st = this.state;
    st.phase = 'playing';
    st.turn = st.dealerSeat;
    st.currentTrick = null;
    st.pendingTrickWin = null;
    this._persist();
    this.render();
    if (st.turn !== 0) {
      this._schedule(() => this._doAiPlay(), this._speed().ai);
    }
  }

  _buildView(seat) {
    const st = this.state;
    return {
      seat,
      hand: st.hands[seat],
      level: st.level,
      trumpSuit: st.trumpSuit,
      dealerSeat: st.dealerSeat,
      defenderPoints: st.defenderPoints + st.penaltyDelta,
      currentBid: st.currentBid,
      bidHistory: st.bidHistory,
      trickHistory: st.trickHistory,
      currentTrick: st.currentTrick && st.currentTrick.plays.length ? st.currentTrick : null,
      handCounts: st.hands.map((h) => h.length),
      knownBottom: seat === st.dealerSeat && st.buriedDone ? st.bottom : null,
      kouDiMode: st.rules.kouDiMode,
      throwPenalty: st.rules.throwPenalty,
      levels: st.levels.slice(),
    };
  }

  _doAiPlay() {
    const st = this.state;
    if (!st || st.phase !== 'playing' || st.turn === 0) return;
    const s = st.turn;
    const view = this._buildView(s);
    const chosen = choosePlay(view, this._tierOf(s));
    this._commitPlay(s, chosen);
  }

  _userHint() {
    const st = this.state;
    const cfg = getSjDiff(st.diff);
    if (!st || st.phase !== 'playing' || st.turn !== 0 || !cfg.allowHint) return;
    const chosen = choosePlay(this._buildView(0), 'hard');
    this.selected = new Set(chosen.map((c) => c.id));
    audio.play('select');
    this._renderActions();
    this._renderHand();
  }

  _userPlay() {
    const st = this.state;
    if (!st || st.phase !== 'playing' || st.turn !== 0) return;
    const chosen = st.hands[0].filter((c) => this.selected.has(c.id));
    if (!chosen.length) {
      audio.play('warn');
      this.host.toast('请先选择要出的牌', 'warn', 1600);
      return;
    }
    const isLead = !st.currentTrick || st.currentTrick.plays.length === 0;
    if (isLead) {
      const spec = decomposeSameSuit(chosen, st.level, st.trumpSuit);
      if (!spec) {
        audio.play('warn');
        this.host.toast('首出必须为同一门花色（主牌与副牌不能混出）', 'warn', 2200);
        return;
      }
    } else {
      const chk = validateFollow(st.hands[0], chosen, st.currentTrick.leadSpec, st.level, st.trumpSuit);
      if (!chk.ok) {
        audio.play('warn');
        this.host.toast(chk.reason, 'warn', 2300);
        return;
      }
    }
    this.selected.clear();
    this._commitPlay(0, chosen);
  }

  _commitPlay(seat, chosen) {
    const st = this.state;
    const isLead = !st.currentTrick || st.currentTrick.plays.length === 0;
    const defTeam = 1 - teamOf(st.dealerSeat);

    if (isLead) {
      const res = resolveLead(seat, chosen, st.hands, st.level, st.trumpSuit);
      if (!res.ok) {
        if (seat === 0) this.host.toast(res.reason, 'warn', 2200);
        return;
      }
      const actual = sortHand(res.actualCards, st.level, st.trumpSuit);
      const ids = new Set(actual.map((c) => c.id));
      st.hands[seat] = st.hands[seat].filter((c) => !ids.has(c.id));
      st.currentTrick = {
        leader: seat,
        leadSpec: res.spec,
        plays: [{ seat, cards: actual }],
        tags: [res.spec.kind === 'tractor' ? res.spec.label : res.spec.kind === 'throw' ? '甩牌' : null],
      };

      if (res.failedThrow) {
        const pen = st.rules.throwPenalty || 0;
        let penTxt = '';
        if (pen > 0) {
          st.penaltyDelta += teamOf(seat) === defTeam ? -pen : pen;
          penTxt = teamOf(seat) === defTeam ? `（闲家 -${pen} 分）` : `（闲家 +${pen} 分）`;
        }
        audio.play('warn');
        this._showCallout(`${SEAT_NAMES[seat]}甩牌失败！`, 'warn', 1700);
        this.host.toast(`${SEAT_NAMES[seat]}${res.message}${penTxt}`, 'warn', 2800);
      } else if (res.spec.kind === 'tractor') {
        audio.play('tractor');
        this._showCallout(`${res.spec.label}！`, 'gold', 1100);
      } else if (res.spec.kind === 'throw') {
        audio.play('tractor');
        this._showCallout(`甩牌！(${actual.length}张)`, 'gold', 1200);
      } else {
        audio.play('card');
      }
    } else {
      const sorted = sortHand(chosen, st.level, st.trumpSuit);
      const ids = new Set(sorted.map((c) => c.id));
      st.hands[seat] = st.hands[seat].filter((c) => !ids.has(c.id));
      st.currentTrick.plays.push({ seat, cards: sorted });
      const win = determineTrickWinner(st.currentTrick.plays, st.currentTrick.leadSpec, st.level, st.trumpSuit);
      const tag = win.tags[win.tags.length - 1];
      st.currentTrick.tags.push(tag === 'overkill' ? '超毙' : tag === 'kill' ? '毙' : null);

      if (tag === 'overkill') {
        audio.play('kill');
        this._showCallout('超毙！', 'kill', 1050);
      } else if (tag === 'kill') {
        audio.play('kill');
        this._showCallout('毙！', 'kill', 950);
      } else {
        audio.play('card');
      }
    }

    // 清理玩家预选中已不存在的牌
    const myIds = new Set(st.hands[0].map((c) => c.id));
    for (const id of Array.from(this.selected)) {
      if (!myIds.has(id)) this.selected.delete(id);
    }

    if (st.currentTrick.plays.length < 4) {
      st.turn = nextSeat(seat);
      this._persist();
      this.render();
      if (st.turn !== 0) {
        this._schedule(() => this._doAiPlay(), this._speed().ai);
      }
      return;
    }

    // 一轮 4 家出齐
    const win = determineTrickWinner(st.currentTrick.plays, st.currentTrick.leadSpec, st.level, st.trumpSuit);
    const trickPts = st.currentTrick.plays.reduce((s, p) => s + sumPoints(p.cards), 0);
    const defWon = teamOf(win.winnerSeat) === defTeam;
    if (defWon && trickPts > 0) {
      st.defenderPoints += trickPts;
      audio.play('score');
      const weAreDef = defTeam === 0;
      this._showCallout(`闲家 +${trickPts} 分`, weAreDef ? 'good' : 'warn', 1150);
    } else if (!defWon && trickPts >= 15) {
      this._showCallout(`庄家逃分 ${trickPts}`, defTeam === 1 ? 'good' : 'gold', 1000);
    }

    st.pendingTrickWin = { winnerSeat: win.winnerSeat, trickPts, defWon };
    st.phase = 'trickPause';
    st.turn = null;
    this._persist();
    this.render();
    this._schedule(() => this._finishTrickPause(), this._speed().trick);
  }

  _finishTrickPause() {
    const st = this.state;
    if (!st || st.phase !== 'trickPause' || !st.currentTrick) return;
    const winSeat = st.pendingTrickWin
      ? st.pendingTrickWin.winnerSeat
      : determineTrickWinner(st.currentTrick.plays, st.currentTrick.leadSpec, st.level, st.trumpSuit).winnerSeat;
    const lastSpec = st.currentTrick.leadSpec;

    st.trickHistory.push({
      leader: st.currentTrick.leader,
      leadSpec: lastSpec,
      plays: st.currentTrick.plays,
      tags: st.currentTrick.tags,
      winner: winSeat,
      points: st.pendingTrickWin?.trickPts ?? st.currentTrick.plays.reduce((s, p) => s + sumPoints(p.cards), 0),
    });
    st.currentTrick = null;
    st.pendingTrickWin = null;

    if (st.hands[0].length === 0) {
      this._finishRound(winSeat, lastSpec);
      return;
    }

    st.phase = 'playing';
    st.turn = winSeat;
    this._persist();
    this.render();
    if (st.turn !== 0) {
      this._schedule(() => this._doAiPlay(), this._speed().ai);
    }
  }

  // ---------------- 阶段 5：本局结算 ----------------

  _finishRound(lastWinnerSeat, lastLeadSpec) {
    const st = this.state;
    const out = computeRoundOutcome({
      dealerSeat: st.dealerSeat,
      levels: st.levels,
      defenderPoints: st.defenderPoints,
      penaltyDelta: st.penaltyDelta,
      bottom: st.bottom,
      lastWinnerSeat,
      lastLeadSpec,
      kouDiMode: st.rules.kouDiMode,
      mustPlayMode: st.rules.mustPlayMode,
    });
    st.phase = 'roundEnd';
    st.outcome = out;

    if (!st.roundRecorded) {
      st.roundRecorded = true;
      storage.recordSjRound(st.diff, {
        won: out.winnerTeam === 0,
        matchWon: out.matchWon && out.matchWinnerTeam === 0,
        ourLevel: out.nextLevels[0],
        kouDi: out.isKouDi && out.defTeam === 0,
        daGuang: out.daGuang && out.dealerTeam === 0,
      });
    }

    if (out.matchWon && out.matchWinnerTeam === 0) {
      audio.play('win');
      this.host.confetti(68);
    } else if (out.winnerTeam === 0) {
      audio.play('win');
      this.host.confetti(28);
    } else {
      audio.play('lose');
    }

    this._persist();
    this.render();
    this._openRoundEndModal();
  }

  _nextRound() {
    const st = this.state;
    if (!st || !st.outcome) return;
    if (st.outcome.matchWon) {
      this.startNew(st.diff, { rules: st.rules });
      return;
    }
    this._startRound({
      diff: st.diff,
      rules: st.rules,
      levels: st.outcome.nextLevels,
      dealerSeat: st.outcome.nextDealer,
      isFirstRound: false,
      roundNo: st.roundNo + 1,
    });
  }

  // ---------------- 渲染 ----------------

  render() {
    if (!this.state) return;
    this._renderHud();
    this._renderSeats();
    this._renderArena();
    this._renderActions();
    this._renderHand();
  }

  _renderHud() {
    const st = this.state;
    const cfg = getSjDiff(st.diff);
    this.el.diffBtn.className = `diff-chip is-${cfg.id}`;
    this.el.diffBtn.innerHTML = `<span>${cfg.name}</span>${st.rules.underdog ? '<span class="diff-sub is-warn">逆风</span>' : `<span class="diff-sub">${cfg.badge.split('·')[0]}</span>`}`;

    const dTeam = st.dealerSeat !== null ? teamOf(st.dealerSeat) : -1;
    this.el.levels.innerHTML = `
      <span class="lv-side${dTeam === 0 ? ' is-dealer' : ''}">我方 <b>${rankLabel(st.levels[0])}</b></span>
      <span class="lv-sep">·</span>
      <span class="lv-side${dTeam === 1 ? ' is-dealer' : ''}">对方 <b>${rankLabel(st.levels[1])}</b></span>
    `;

    const shownTrump = st.trumpSuit || st.currentBid?.suit || null;
    if (shownTrump) {
      const lbl = shownTrump === 'NT'
        ? `无主 <b>${rankLabel(st.level)}</b>`
        : `主 ${suitBadgeHtml(shownTrump)}<b>${rankLabel(st.level)}</b>`;
      this.el.trump.innerHTML = lbl;
    } else {
      this.el.trump.innerHTML = `打 <b>${rankLabel(st.level)}</b> · 待亮`;
    }

    const total = Math.max(0, st.defenderPoints + st.penaltyDelta);
    if (dTeam === -1) {
      this.el.roleTag.textContent = '首局抢庄';
      this.el.roleTag.className = 'sj-role-tag';
    } else if (dTeam === 0) {
      this.el.roleTag.textContent = '我方坐庄';
      this.el.roleTag.className = 'sj-role-tag is-dealer';
    } else {
      this.el.roleTag.textContent = '我方抓分';
      this.el.roleTag.className = 'sj-role-tag is-def';
    }
    this.el.scoreTxt.innerHTML = `闲家 <b>${total}</b>/80`;
    const pct = Math.min(100, (total / 160) * 100);
    this.el.meterFill.style.width = `${pct.toFixed(1)}%`;
    this.el.meterFill.classList.toggle('is-over', total >= 80);
    this.el.meterFill.classList.toggle('is-ours', dTeam === 1);

    this.el.lastBtn.disabled = st.trickHistory.length === 0;
    this.el.bottomBtn.disabled = !(st.dealerSeat === 0 && st.buriedDone);
    this.el.bottomBtn.title = st.dealerSeat === 0 && st.buriedDone ? '查看你埋下的 8 张底牌' : '仅自己坐庄埋底后可查看';

    if (!cfg.allowCounter) {
      this.el.counterBtn.disabled = true;
      this.el.counterBtn.classList.add('is-locked');
      this.el.counterBtn.title = `${cfg.name}难度已关闭记牌器`;
      this.el.counterLock.hidden = false;
    } else {
      this.el.counterBtn.disabled = !st.buriedDone;
      this.el.counterBtn.classList.remove('is-locked');
      this.el.counterBtn.title = '查看剩余关键牌与断门';
      this.el.counterLock.hidden = true;
    }

    const roundInfo = st.dealerSeat !== null
      ? `第 ${st.roundNo} 局 · 庄：${SEAT_NAMES[st.dealerSeat]}`
      : `第 ${st.roundNo} 局 · 抢庄`;
    this.el.watermark.innerHTML = `<span>闲庭 · 八十分</span><small>${roundInfo}</small>`;
  }

  _renderSeats() {
    const st = this.state;
    const showBid = st.phase === 'dealing' || st.phase === 'bidding';
    for (const s of [1, 2, 3]) {
      const el = this.el.seats[s];
      const isPartner = s === 2;
      const isDealer = st.dealerSeat === s;
      const isTurn = (st.phase === 'playing' && st.turn === s) || (st.phase === 'burying' && st.dealerSeat === s);
      const isBidder = showBid && st.currentBid && st.currentBid.seat === s;
      el.className = `sj-seat sj-seat-${s === 2 ? 'n' : s === 3 ? 'w' : 'e'}${isPartner ? ' is-partner' : ''}${isTurn ? ' is-turn' : ''}`;
      el.innerHTML = `
        <div class="seat-plate">
          <div class="seat-top">
            <span class="seat-name">${SEAT_NAMES[s]}</span>
            ${isDealer ? '<span class="seat-dealer">庄</span>' : ''}
            ${isTurn ? '<span class="seat-dot" aria-label="思考中"></span>' : ''}
          </div>
          <div class="seat-meta">
            <span class="seat-rel">${isPartner ? '队友' : '对手'}</span>
            <span class="seat-cnt">${st.hands[s].length} 张</span>
          </div>
        </div>
        ${isBidder ? `<div class="seat-bid">${st.currentBid.action} ${formatBidLabel(st.currentBid, st.level)}</div>` : ''}
      `;
    }
  }

  _renderMiniCards(cards, { showPoints = true, isWinner = false, tag = null } = {}) {
    const st = this.state;
    const tr = st.trumpSuit || st.currentBid?.suit || 'NT';
    const showPt = showPoints && storage.prefs.sjShowPoints;
    const html = cards.map((c, i) => {
      const t = isTrump(c, st.level, tr);
      const lv = c.suit !== 'J' && c.rank === st.level;
      return `<div class="pcard is-hand is-played ${suitClass(c.suit, c.rank)}${t ? ' is-trump' : ''}" style="z-index:${i + 1}" aria-label="${cardAriaLabel(c)}">${renderCardInner(c, { layout: 'hand', isTrump: t, isLevel: lv, showPoints: showPt })}</div>`;
    }).join('');
    return `
      <div class="sj-play-stack${isWinner ? ' is-win' : ''}">
        ${html}
        ${isWinner ? `<span class="play-crown" title="当前最大">${uiIcon('crown', 12)}大</span>` : ''}
        ${tag ? `<span class="play-tag${tag.includes('毙') ? ' is-kill' : ''}">${tag}</span>` : ''}
      </div>
    `;
  }

  _setArenaSlot(seat, cards, { showPoints = true, isWinner = false, tag = null } = {}) {
    const slot = this.el.plays[seat];
    if (!cards || !cards.length) {
      if (this._arenaKeys[seat] !== '') {
        slot.innerHTML = '';
        this._arenaKeys[seat] = '';
      }
      return;
    }
    const st = this.state;
    const tr = st.trumpSuit || st.currentBid?.suit || 'NT';
    const showPt = showPoints && storage.prefs.sjShowPoints;
    const key = `${cards.map((c) => c.id).join(',')}|${tag || ''}|${showPt ? 1 : 0}|${tr}|${st.level}`;
    if (this._arenaKeys[seat] !== key) {
      slot.innerHTML = this._renderMiniCards(cards, { showPoints, isWinner, tag });
      this._arenaKeys[seat] = key;
      return;
    }
    // 同一手牌已停留在桌面：仅原地切换“大”皇冠，避免重复播放入场缩放动画
    const stack = slot.querySelector('.sj-play-stack');
    if (!stack) return;
    stack.classList.toggle('is-win', isWinner);
    const crown = stack.querySelector('.play-crown');
    if (isWinner && !crown) {
      stack.insertAdjacentHTML('beforeend', `<span class="play-crown" title="当前最大">${uiIcon('crown', 12)}大</span>`);
    } else if (!isWinner && crown) {
      crown.remove();
    }
  }

  _renderArena() {
    const st = this.state;
    // 亮主/反主阶段，在亮主家位置展示亮出的牌
    if ((st.phase === 'dealing' || st.phase === 'bidding') && st.currentBid?.cards) {
      for (const s of [0, 1, 2, 3]) {
        if (s === st.currentBid.seat) {
          this._setArenaSlot(s, st.currentBid.cards, { showPoints: false, tag: st.currentBid.action });
        } else {
          this._setArenaSlot(s, null);
        }
      }
      return;
    }

    const tr = st.currentTrick;
    if (!tr || !tr.plays.length) {
      for (const s of [0, 1, 2, 3]) this._setArenaSlot(s, null);
      return;
    }
    const win = determineTrickWinner(tr.plays, tr.leadSpec, st.level, st.trumpSuit);
    const bySeat = {};
    tr.plays.forEach((p, idx) => { bySeat[p.seat] = { cards: p.cards, tag: tr.tags?.[idx] || null }; });
    for (const s of [0, 1, 2, 3]) {
      const info = bySeat[s];
      if (info) {
        this._setArenaSlot(s, info.cards, { isWinner: win.winnerSeat === s, tag: info.tag });
      } else {
        this._setArenaSlot(s, null);
      }
    }
  }

  _selectionPreview() {
    const st = this.state;
    const chosen = st.hands[0].filter((c) => this.selected.has(c.id));
    const isLead = !st.currentTrick || st.currentTrick.plays.length === 0;
    if (isLead) {
      if (!chosen.length) return '轮到你首出（点击或滑动选牌）';
      const spec = decomposeSameSuit(chosen, st.level, st.trumpSuit);
      if (!spec) return `已选 ${chosen.length} 张 · 不可混花色`;
      return `已选：${spec.label}（${chosen.length} 张）`;
    }
    const need = st.currentTrick.leadSpec.total;
    const sName = SUIT_NAME[st.currentTrick.leadSpec.suit] || '';
    if (!chosen.length) return `请跟 ${need} 张${sName}`;
    return `已选 ${chosen.length}/${need} 张`;
  }

  _renderActions() {
    const st = this.state;
    const cfg = getSjDiff(st.diff);
    const bar = this.el.actionBar;
    const isBidPhase = st.phase === 'dealing' || st.phase === 'bidding';
    bar.classList.toggle('is-bid-phase', isBidPhase);

    // 首次挂载固定三个子槽位，后续仅原地更新变化部分
    let meEl = bar.querySelector('.sj-me');
    let statusEl = bar.querySelector('.sj-status');
    let btnsEl = bar.querySelector('.sj-btns');
    if (!meEl || !statusEl || !btnsEl) {
      bar.innerHTML = '<div class="sj-me"></div><div class="sj-status"></div><div class="sj-btns"></div>';
      meEl = bar.querySelector('.sj-me');
      statusEl = bar.querySelector('.sj-status');
      btnsEl = bar.querySelector('.sj-btns');
      this._lastMeKey = '';
      this._lastStatusHtml = '';
      this._lastBtnsKey = '';
    }

    const meTurn = (st.phase === 'playing' && st.turn === 0) || (st.phase === 'burying' && st.dealerSeat === 0) || (st.phase === 'bidding' && st.bidWaitUser);
    const meKey = `${meTurn ? 1 : 0}|${st.dealerSeat === 0 ? 1 : 0}|${st.hands[0].length}`;
    if (meKey !== this._lastMeKey) {
      meEl.className = `sj-me${meTurn ? ' is-turn' : ''}`;
      meEl.innerHTML = `<span>你</span>${st.dealerSeat === 0 ? '<span class="seat-dealer">庄</span>' : ''}<small>${st.hands[0].length}张</small>`;
      this._lastMeKey = meKey;
    }

    const bidBtnsHtml = (bids) => bids.map((b) => {
      const lbl = b.suit === 'NT'
        ? `${b.action} ${b.jokerRank === 16 ? '双大王' : '双小王'}`
        : `${b.action} ${suitBadgeHtml(b.suit)}${b.count === 2 ? rankLabel(st.level).repeat(2) : rankLabel(st.level)}`;
      return `<button type="button" class="btn btn-bid" data-bid-key="${bidKey(b)}">${lbl}</button>`;
    }).join('');

    let statusHtml = '';
    let btnsKey = '';
    let btnsHtml = '';
    let syncDisabled = null;

    if (st.phase === 'dealing') {
      const bids = getValidBids(st.hands[0], 0, st.level, st.currentBid);
      const paused = Boolean(st.dealPaused);
      statusHtml = paused
        ? `已暂停发牌 ${st.dealIdx}/25（可看牌或亮主）`
        : (bids.length ? `正在发牌 ${st.dealIdx}/25 · 可亮主` : `正在发牌 ${st.dealIdx}/25…`);
      btnsKey = `deal|${bids.map((b) => `${bidKey(b)}:${b.action}`).join(',')}|${paused ? 'p' : 'r'}`;
      btnsHtml = `${bidBtnsHtml(bids)}<button type="button" class="btn btn-table" data-sj="toggle-pause">${uiIcon(paused ? 'play' : 'pause', 14)}<span>${paused ? '继续' : '暂停'}</span></button><button type="button" class="btn btn-table" data-sj="deal-all">${uiIcon('fast', 15)}<span>一键发完</span></button>`;
    } else if (st.phase === 'bidding') {
      if (st.bidWaitUser) {
        const bids = getValidBids(st.hands[0], 0, st.level, st.currentBid);
        const passLbl = !st.currentBid ? '不亮 / 过' : (st.currentBid.seat === 0 ? '不加固 / 开始' : '不反 / 过');
        statusHtml = !st.currentBid ? '请选择是否亮主（不限时）' : `当前 ${SEAT_NAMES[st.currentBid.seat]} ${formatBidLabel(st.currentBid, st.level)}，是否操作？`;
        btnsKey = `bid-wait|${bids.map((b) => `${bidKey(b)}:${b.action}`).join(',')}|${passLbl}`;
        btnsHtml = `${bidBtnsHtml(bids)}<button type="button" class="btn btn-table" data-sj="pass-bid">${passLbl}</button>`;
      } else {
        statusHtml = '等待他家确认是否亮主/反主…';
        btnsKey = 'bid-ai';
      }
    } else if (st.phase === 'burying') {
      if (st.dealerSeat === 0) {
        const chosen = st.hands[0].filter((c) => this.selected.has(c.id));
        const pts = sumPoints(chosen);
        const cnt = chosen.length;
        const extra = cnt > 8 ? `（多 ${cnt - 8}）` : '';
        statusHtml = `埋底：已选 <b>${cnt}/8</b> 张${extra} · 含 <b>${pts}</b> 分`;
        btnsKey = `bury-me|${cfg.allowAutoBury ? 1 : 0}`;
        btnsHtml = `
          ${cfg.allowAutoBury ? '<button type="button" class="btn btn-table" data-sj="auto-bury">推荐埋底</button>' : ''}
          <button type="button" class="btn btn-table" data-sj="clear">重选</button>
          <button type="button" class="btn btn-primary" data-sj="confirm-bury">确认埋底</button>
        `;
        syncDisabled = () => {
          const clr = btnsEl.querySelector('[data-sj="clear"]');
          const ok = btnsEl.querySelector('[data-sj="confirm-bury"]');
          if (clr) clr.disabled = cnt === 0;
          if (ok) ok.disabled = cnt !== 8;
        };
      } else {
        statusHtml = `${SEAT_NAMES[st.dealerSeat]}正在埋底…`;
        btnsKey = 'bury-ai';
      }
    } else if (st.phase === 'playing') {
      if (st.turn === 0) {
        const cnt = this.selected.size;
        statusHtml = this._selectionPreview();
        btnsKey = `play-me|${cfg.allowHint ? 1 : 0}`;
        btnsHtml = `
          ${cfg.allowHint ? `<button type="button" class="btn btn-table" data-sj="hint">${uiIcon('hint', 15)}<span>提示</span></button>` : ''}
          <button type="button" class="btn btn-table" data-sj="clear">重选</button>
          <button type="button" class="btn btn-primary" data-sj="play">出牌</button>
        `;
        syncDisabled = () => {
          const clr = btnsEl.querySelector('[data-sj="clear"]');
          const play = btnsEl.querySelector('[data-sj="play"]');
          if (clr) clr.disabled = cnt === 0;
          if (play) play.disabled = cnt === 0;
        };
      } else {
        const cnt = this.selected.size;
        statusHtml = `${SEAT_NAMES[st.turn]}思考中…`;
        btnsKey = cnt > 0 ? 'play-ai-pre' : 'play-ai-none';
        if (cnt > 0) {
          btnsHtml = `<button type="button" class="btn btn-table btn-sm" data-sj="clear">取消预选 (${cnt})</button>`;
          syncDisabled = () => {
            const clr = btnsEl.querySelector('[data-sj="clear"]');
            if (clr) clr.textContent = `取消预选 (${cnt})`;
          };
        }
      }
    } else if (st.phase === 'trickPause') {
      const w = st.pendingTrickWin;
      statusHtml = w ? `${SEAT_NAMES[w.winnerSeat]}大${w.trickPts ? `（${w.trickPts} 分）` : ''} · 点桌面继续` : '本轮结束…';
      btnsKey = 'trick-pause';
    } else if (st.phase === 'roundEnd') {
      statusHtml = st.outcome ? st.outcome.title : '本局结束';
      const nextLbl = st.outcome?.matchWon ? '再开一场' : '下一局';
      btnsKey = `end|${nextLbl}`;
      btnsHtml = `
        <button type="button" class="btn btn-table" data-sj="show-end">查看结算</button>
        <button type="button" class="btn btn-primary" data-sj="next-round">${nextLbl}</button>
      `;
    }

    if (statusHtml !== this._lastStatusHtml) {
      statusEl.innerHTML = statusHtml;
      this._lastStatusHtml = statusHtml;
    }
    if (btnsKey !== this._lastBtnsKey) {
      btnsEl.innerHTML = btnsHtml;
      this._lastBtnsKey = btnsKey;
    }
    if (syncDisabled) syncDisabled();
  }

  /** 按花色边界将手牌均衡拆分为 targetRows 排（尽量不拆散同门与对子） */
  _splitRows(sorted, tr, targetRows) {
    if (targetRows <= 1 || sorted.length <= 1) return [sorted];
    const groups = [];
    for (const c of sorted) {
      const es = effectiveSuit(c, this.state.level, tr);
      if (!groups.length || groups[groups.length - 1].suit !== es) {
        groups.push({ suit: es, cards: [c] });
      } else {
        groups[groups.length - 1].cards.push(c);
      }
    }

    if (targetRows === 2) {
      const half = sorted.length / 2;
      let bestIdx = -1;
      let bestDiff = Infinity;
      let acc = 0;
      for (let i = 0; i < groups.length - 1; i++) {
        acc += groups[i].cards.length;
        const diff = Math.abs(acc - half);
        if (diff < bestDiff) {
          bestDiff = diff;
          bestIdx = i;
        }
      }
      if (bestIdx >= 0 && bestDiff <= Math.max(4, sorted.length * 0.18)) {
        const r1 = groups.slice(0, bestIdx + 1).flatMap((g) => g.cards);
        const r2 = groups.slice(bestIdx + 1).flatMap((g) => g.cards);
        return [r1, r2];
      }
      // 某单门过长时按中点切分，但避免把同一对子切到两排
      let cut = Math.ceil(sorted.length / 2);
      if (cut > 0 && cut < sorted.length && sorted[cut - 1].suit === sorted[cut].suit && sorted[cut - 1].rank === sorted[cut].rank) {
        cut = cut + 1 < sorted.length ? cut + 1 : cut - 1;
      }
      return [sorted.slice(0, cut), sorted.slice(cut)];
    }

    // 3 排（仅窄屏手机 28~33 张埋底时启用）
    const rows = [];
    const per = Math.ceil(sorted.length / 3);
    let p = 0;
    for (let r = 0; r < 3 && p < sorted.length; r++) {
      let end = r === 2 ? sorted.length : Math.min(sorted.length, p + per);
      if (end < sorted.length && end > p && sorted[end - 1].suit === sorted[end].suit && sorted[end - 1].rank === sorted[end].rank) {
        end = Math.min(sorted.length, end + 1);
      }
      rows.push(sorted.slice(p, end));
      p = end;
    }
    return rows;
  }

  _syncHandSelection() {
    this.el.handWrap.querySelectorAll('.sj-card').forEach((el) => {
      const id = Number(el.dataset.cid);
      const sel = this.selected.has(id);
      el.classList.toggle('is-selected', sel);
      el.setAttribute('aria-pressed', String(sel));
    });
  }

  _renderHand() {
    const st = this.state;
    const wrap = this.el.handWrap;
    const wrapW = Math.round(wrap.clientWidth || wrap.getBoundingClientRect().width || 0);
    if (wrapW < 100) return;
    this._lastHandW = wrapW;

    const availW = Math.max(280, wrapW - 16);
    const isPhone = availW < 520;
    const isShortH = window.innerHeight < 700;
    const large = storage.prefs.largeText;

    const cardW = isPhone ? (large ? 56 : 52) : (availW < 860 ? (large ? 74 : 68) : (large ? 80 : 74));
    const cardH = Math.round(cardW * (isShortH && !isPhone ? 1.36 : 1.42));
    const groupGap = isPhone ? 6 : 16;
    const minStep = isPhone ? (large ? 25 : 23) : (large ? 32 : 28);
    const maxStep = isPhone ? 34 : 44;
    const lift = isPhone ? 11 : 14;
    const topPad = lift + 4;

    // 发牌/亮主阶段预先保留 25 张牌所需排数高度，防止发牌中途亮主按钮突然向上跳动
    const isDealOrBid = st.phase === 'dealing' || st.phase === 'bidding';
    const est25Step = (availW - cardW - 4 * groupGap) / 24;
    const minRows = isDealOrBid ? (est25Step < minStep ? 2 : 1) : 1;

    const tr = st.trumpSuit || st.currentBid?.suit || 'NT';
    const sorted = sortHand(st.hands[0], st.level, tr);
    if (!sorted.length) {
      const rowOverlapEmpty = Math.round(cardH * 0.62);
      const emptyH = isDealOrBid ? (topPad + cardH + (minRows - 1) * rowOverlapEmpty + 6) : 18;
      if (this._lastHandKey !== `empty|${emptyH}`) {
        wrap.innerHTML = '';
        wrap.style.height = `${emptyH}px`;
        this._lastHandKey = `empty|${emptyH}`;
      }
      return;
    }

    const countGaps = (cards) => {
      let g = 0;
      for (let i = 1; i < cards.length; i++) {
        if (effectiveSuit(cards[i], st.level, tr) !== effectiveSuit(cards[i - 1], st.level, tr)) g++;
      }
      return g;
    };
    const calcStep = (cards) => {
      if (cards.length <= 1) return maxStep;
      const g = countGaps(cards);
      const raw = (availW - cardW - g * groupGap) / (cards.length - 1);
      return Math.min(maxStep, raw);
    };

    let rows = [sorted];
    if (sorted.length > 1 && calcStep(sorted) < minStep) {
      rows = this._splitRows(sorted, tr, 2);
      if (isPhone && sorted.length >= 26 && rows.some((r) => calcStep(r) < 21)) {
        rows = this._splitRows(sorted, tr, 3);
      }
    }

    const reservedRows = Math.max(rows.length, minRows);
    const rowOverlap = reservedRows === 3 ? Math.round(cardH * 0.56) : Math.round(cardH * 0.62);
    const totalH = topPad + cardH + (reservedRows - 1) * rowOverlap + 6;
    const isBuryMe = st.phase === 'burying' && st.dealerSeat === 0;
    const newIds = isBuryMe ? st.bottomNewIds : [];
    const showPt = storage.prefs.sjShowPoints;

    // 手牌结构与尺寸未变时（如 AI 出牌、点提示/重选），仅原地同步选中态，彻底避免整排重建闪烁
    const handKey = `${wrapW}|${isShortH ? 1 : 0}|${large ? 1 : 0}|${showPt ? 1 : 0}|${st.level}|${tr}|${reservedRows}|${newIds.join(',')}|${sorted.map((c) => c.id).join(',')}`;
    if (handKey === this._lastHandKey) {
      this._syncHandSelection();
      return;
    }
    this._lastHandKey = handKey;

    const newSet = new Set(newIds);
    wrap.style.setProperty('--sj-cw', `${cardW}px`);
    wrap.style.setProperty('--sj-ch', `${cardH}px`);
    wrap.style.setProperty('--sj-lift', `${lift}px`);
    wrap.style.height = `${totalH}px`;
    wrap.classList.toggle('is-phone-hand', isPhone);
    wrap.classList.toggle('is-multi-row', rows.length > 1);

    let html = '';
    rows.forEach((rCards, ri) => {
      const gaps = countGaps(rCards);
      let step = rCards.length <= 1 ? 0 : Math.max(15, Math.min(maxStep, (availW - cardW - gaps * groupGap) / (rCards.length - 1)));
      let gGap = groupGap;
      if (rCards.length > 1 && cardW + (rCards.length - 1) * step + gaps * gGap > availW) {
        gGap = Math.max(2, gGap * 0.5);
        step = Math.max(12, (availW - cardW - gaps * gGap) / (rCards.length - 1));
      }
      // 使用整数像素定位居中（不用 transform: translateX(-50%)），避免 Safari 选牌时整排亚像素抖动
      const rowW = Math.round(cardW + Math.max(0, rCards.length - 1) * step + gaps * gGap);
      const rowLeft = Math.max(0, Math.round((wrapW - rowW) / 2));
      const topY = topPad + ri * rowOverlap;

      let x = 0;
      let rHtml = '';
      for (let i = 0; i < rCards.length; i++) {
        const c = rCards[i];
        if (i > 0 && effectiveSuit(c, st.level, tr) !== effectiveSuit(rCards[i - 1], st.level, tr)) {
          x += gGap;
        }
        const t = isTrump(c, st.level, tr);
        const lv = c.suit !== 'J' && c.rank === st.level;
        const sel = this.selected.has(c.id);
        const isBot = newSet.has(c.id);
        rHtml += `<div class="pcard is-hand sj-card ${suitClass(c.suit, c.rank)}${t ? ' is-trump' : ''}${sel ? ' is-selected' : ''}" data-cid="${c.id}" style="left:${Math.round(x)}px;z-index:${i + 1}" role="button" aria-pressed="${sel}" aria-label="${cardAriaLabel(c)}">${renderCardInner(c, { layout: 'hand', isTrump: t, isLevel: lv, showPoints: showPt, isBottomNew: isBot })}</div>`;
        x += step;
      }
      html += `<div class="sj-hand-row" style="left:${rowLeft}px;width:${rowW}px;height:${cardH}px;top:${topY}px;z-index:${ri + 1}">${rHtml}</div>`;
    });

    wrap.innerHTML = html;
  }

  // ---------------- 点击与滑动连选 ----------------

  _canSelectCards() {
    const st = this.state;
    if (!st) return false;
    return st.phase === 'playing' || (st.phase === 'burying' && st.dealerSeat === 0);
  }

  _applyCardSelect(el, makeSelected) {
    const id = Number(el.dataset.cid);
    if (!Number.isFinite(id)) return;
    const had = this.selected.has(id);
    if (makeSelected && !had) {
      this.selected.add(id);
      el.classList.add('is-selected');
      el.setAttribute('aria-pressed', 'true');
      audio.play('select');
    } else if (!makeSelected && had) {
      this.selected.delete(id);
      el.classList.remove('is-selected');
      el.setAttribute('aria-pressed', 'false');
      audio.play('select');
    }
  }

  _handleSwipeStart(e) {
    if (!this.active || !this._canSelectCards()) return;
    if (e.button !== undefined && e.button !== 0 && e.pointerType === 'mouse') return;
    const cardEl = e.target.closest('.sj-card');
    if (!cardEl) return;
    if (e.cancelable) e.preventDefault();
    const id = Number(cardEl.dataset.cid);
    const mode = !this.selected.has(id);
    this.swipe = {
      pointerId: e.pointerId,
      mode,
      startX: e.clientX,
      startY: e.clientY,
      moved: false,
      visited: new Set([id]),
    };
    this._applyCardSelect(cardEl, mode);
    this._renderActions();
    window.addEventListener('pointermove', this._onSwipeMove, { passive: false });
    window.addEventListener('pointerup', this._onSwipeEnd);
    window.addEventListener('pointercancel', this._onSwipeEnd);
  }

  _handleSwipeMove(e) {
    const sw = this.swipe;
    if (!sw || e.pointerId !== sw.pointerId) return;
    if (e.cancelable) e.preventDefault();
    // 超过 10px 才进入滑动连选，避免单点时手指轻微晃动误带起邻牌
    if (!sw.moved) {
      if (Math.hypot(e.clientX - sw.startX, e.clientY - sw.startY) < 10) return;
      sw.moved = true;
    }
    const hit = document.elementFromPoint(e.clientX, e.clientY);
    const cardEl = hit?.closest?.('.sj-card');
    if (!cardEl || !this.el.handWrap.contains(cardEl)) return;
    const id = Number(cardEl.dataset.cid);
    if (sw.visited.has(id)) return;
    sw.visited.add(id);
    this._applyCardSelect(cardEl, sw.mode);
    this._renderActions();
  }

  _handleSwipeEnd(e) {
    if (this.swipe && e.pointerId !== this.swipe.pointerId) return;
    this._endSwipe();
  }

  _endSwipe() {
    if (!this.swipe) return;
    this.swipe = null;
    window.removeEventListener('pointermove', this._onSwipeMove);
    window.removeEventListener('pointerup', this._onSwipeEnd);
    window.removeEventListener('pointercancel', this._onSwipeEnd);
  }

  // ---------------- 弹窗：上轮 / 底牌 / 记牌器 / 结算 / 新局 ----------------

  openLastTrickModal() {
    const st = this.state;
    if (!st || !st.trickHistory.length) return;
    const last = st.trickHistory[st.trickHistory.length - 1];
    const bySeat = {};
    last.plays.forEach((p, i) => { bySeat[p.seat] = { cards: p.cards, tag: last.tags?.[i] || null, isLead: i === 0 }; });
    const cell = (s) => {
      const info = bySeat[s];
      if (!info) return '';
      const isWin = last.winner === s;
      return `
        <div class="lt-cell lt-${s}${isWin ? ' is-win' : ''}">
          <div class="lt-lbl">${SEAT_NAMES[s]}${info.isLead ? ' · 首出' : ''}${isWin ? ' · 大' : ''}</div>
          ${this._renderMiniCards(info.cards, { isWinner: false, tag: info.tag })}
        </div>
      `;
    };
    this.host.openModal({
      title: `上一轮出牌（第 ${st.trickHistory.length} 轮 · ${last.points} 分）`,
      width: 520,
      bodyHtml: `
        <div class="lt-grid">
          ${cell(2)}
          <div class="lt-mid">${cell(3)}${cell(1)}</div>
          ${cell(0)}
        </div>
        <p class="modal-note is-center">本轮由 <b>${SEAT_NAMES[last.winner]}</b> 赢下${last.points ? `，共 ${last.points} 分` : '（无分）'}。</p>
      `,
    });
  }

  openBottomModal() {
    const st = this.state;
    if (!st || st.dealerSeat !== 0 || !st.buriedDone) return;
    const sorted = sortHand(st.bottom, st.level, st.trumpSuit);
    this.host.openModal({
      title: `本局底牌（共 ${sumPoints(sorted)} 分）`,
      width: 520,
      bodyHtml: `
        <div class="bottom-row">${this._renderMiniCards(sorted, { showPoints: true })}</div>
        <p class="modal-note is-center">仅庄家本人可见。若最后一轮被闲家赢下，底牌分将按牌型翻倍计入闲家总分。</p>
      `,
    });
  }

  openCounterModal() {
    const st = this.state;
    const cfg = getSjDiff(st.diff);
    if (!st || !cfg.allowCounter || !st.buriedDone) return;
    const sum = buildCardCounterSummary(this._buildView(0));
    const nt = st.trumpSuit === 'NT';
    const rows = sum.suits.map((r) => {
      const name = r.suit === 'T' ? `主牌${nt ? '(无主)' : suitBadgeHtml(st.trumpSuit)}` : `${suitBadgeHtml(r.suit)} ${SUIT_NAME[r.suit]}`;
      const voids = r.voids.length ? r.voids.map((s) => SEAT_NAMES[s]).join('、') : '—';
      return `
        <tr>
          <td>${name}</td>
          <td class="num"><b>${r.rem}</b></td>
          <td class="num">${r.suit === 'T' && nt ? '—' : r.topLeft}</td>
          <td class="void-cell">${voids}</td>
        </tr>
      `;
    }).join('');

    this.host.openModal({
      title: '记牌器（场外未知牌）',
      width: 480,
      bodyHtml: `
        <div class="cnt-strip">
          <div class="cnt-box"><span>大王</span><b>${sum.bigJ}</b></div>
          <div class="cnt-box"><span>小王</span><b>${sum.smallJ}</b></div>
          ${nt ? '' : `<div class="cnt-box"><span>主${rankLabel(st.level)}</span><b>${sum.mainLvl}</b></div>`}
          <div class="cnt-box"><span>${nt ? '级牌' : '副'}${rankLabel(st.level)}</span><b>${sum.subLvl}</b></div>
          <div class="cnt-box is-pt"><span>未出分</span><b>${sum.unseenPoints}</b></div>
        </div>
        <table class="data-table">
          <thead><tr><th>花色</th><th class="num">外余</th><th class="num">余${sum.topLabel}</th><th>已确认断门</th></tr></thead>
          <tbody>${rows}</tbody>
        </table>
        <p class="modal-note">仅统计已公开出牌与你本人手牌${st.dealerSeat === 0 ? '（已扣除你埋的底牌）' : '（含未知 8 张底牌）'}。宗师与炼狱难度自动关闭。</p>
      `,
    });
  }

  _openRoundEndModal() {
    const st = this.state;
    const out = st.outcome;
    if (!out) return;
    const weWon = out.winnerTeam === 0;
    const weDealer = out.dealerTeam === 0;
    const sortedBot = sortHand(st.bottom, st.level, st.trumpSuit);
    const title = out.matchWon
      ? (out.matchWinnerTeam === 0 ? '整场通关！打过 A！' : '对方抢先过 A · 本场结束')
      : out.title;
    const lvChange = (tm) => {
      const a = rankLabel(out.prevLevels[tm]);
      const b = rankLabel(out.nextLevels[tm]);
      if (out.matchWon && out.matchWinnerTeam === tm) return `${a} → 通关`;
      return a === b ? a : `${a} → <b>${b}</b>`;
    };

    this.host.openModal({
      title,
      width: 540,
      bodyHtml: `
        <div class="result-hero ${weWon ? 'is-win' : 'is-lose'}">
          <div class="result-emblem">${uiIcon(weWon ? 'crown' : 'layers', 32)}</div>
          <p class="result-sub">
            第 ${st.roundNo} 局 · 我方为<b>${weDealer ? '庄家' : '闲家'}</b> · ${weWon ? '本局我方胜出' : '本局对方胜出'}
          </p>
        </div>

        <div class="result-grid">
          <div class="rg-cell"><span class="rg-k">闲家抓分</span><span class="rg-v">${out.defenderPoints}</span></div>
          <div class="rg-cell"><span class="rg-k">甩牌罚分</span><span class="rg-v">${out.penaltyDelta > 0 ? `+${out.penaltyDelta}` : out.penaltyDelta}</span></div>
          <div class="rg-cell"><span class="rg-k">${out.isKouDi ? `抠底 ×${out.kouDiMult}` : '保底成功'}</span><span class="rg-v">${out.isKouDi ? `+${out.kouDiBonus}` : '0'}</span></div>
          <div class="rg-cell is-hi"><span class="rg-k">闲家总分</span><span class="rg-v">${out.totalDefPoints}</span></div>
        </div>

        <div class="end-bottom">
          <div class="end-bottom-hd">本局底牌（原分 ${out.bottomRaw} 分${out.isKouDi ? `，抠底 ×${out.kouDiMult} = +${out.kouDiBonus} 分` : '，庄家守住'}）</div>
          <div class="bottom-row">${this._renderMiniCards(sortedBot, { showPoints: true })}</div>
        </div>

        <div class="end-levels">
          <div class="el-item${out.winnerTeam === 0 ? ' is-up' : ''}"><span>我方级数</span><span>${lvChange(0)}</span></div>
          <div class="el-item${out.winnerTeam === 1 ? ' is-up' : ''}"><span>对方级数</span><span>${lvChange(1)}</span></div>
        </div>
        ${out.cappedAt ? `<p class="modal-note is-center">已停在必打级 <b>${rankLabel(out.cappedAt)}</b>（${out.cappedAt === 14 ? '需己方坐庄打过 A 方可通关' : '不可跳级'}）。</p>` : ''}
        ${!out.matchWon ? `<p class="modal-note is-center">下一局由 <b>${SEAT_NAMES[out.nextDealer]}</b> 坐庄，打 <b>${rankLabel(out.nextLevels[teamOf(out.nextDealer)])}</b>。</p>` : ''}

        <div class="modal-actions">
          <button type="button" class="btn btn-ghost" data-e="lobby">返回大厅</button>
          <button type="button" class="btn btn-primary" data-e="next">${out.matchWon ? '再开一场' : '下一局'}</button>
        </div>
      `,
      onMount: (box) => {
        box.querySelector('[data-e="lobby"]')?.addEventListener('click', () => {
          this.host.closeModal();
          this.host.goLobby();
        });
        box.querySelector('[data-e="next"]')?.addEventListener('click', () => {
          this.host.closeModal();
          this._nextRound();
        });
      },
    });
  }

  openNewMatchModal({ onStarted = null } = {}) {
    const p = storage.prefs;
    let pickDiff = (this.active && this.state) ? this.state.diff : p.sjDiff;
    const lvOpts = [];
    for (let r = 2; r <= 14; r++) {
      lvOpts.push(`<option value="${r}"${Number(p.sjStartLevel) === r ? ' selected' : ''}>从 ${rankLabel(r)} 开始</option>`);
    }

    const renderTiers = () => SJ_DIFFICULTIES.map((d) => `
      <button type="button" class="tier-option is-${d.id}${d.id === pickDiff ? ' is-active' : ''}" data-diff="${d.id}">
        <div class="to-head">
          <span class="to-name">${d.name}</span>
          <span class="to-badge">${d.badge}</span>
        </div>
        <p class="to-desc">${d.desc}</p>
      </button>
    `).join('');

    this.host.openModal({
      title: '升级 · 80分 · 新开一场',
      width: 540,
      bodyHtml: `
        <div class="tier-list" id="sj-modal-tiers">${renderTiers()}</div>

        <div class="form-grid">
          <label class="field">
            <span class="field-lbl">起始级数</span>
            <select id="sj-f-lv" class="select-input">${lvOpts.join('')}</select>
          </label>
          <label class="field">
            <span class="field-lbl">必打级</span>
            <select id="sj-f-must" class="select-input">
              <option value="A"${p.sjMustPlay === 'A' ? ' selected' : ''}>仅 A（推荐）</option>
              <option value="510KA"${p.sjMustPlay === '510KA' ? ' selected' : ''}>5 · 10 · K · A</option>
              <option value="2510JKA"${p.sjMustPlay === '2510JKA' ? ' selected' : ''}>2 · 5 · 10 · J · K · A</option>
              <option value="none"${p.sjMustPlay === 'none' ? ' selected' : ''}>无（可跳级过 A）</option>
            </select>
          </label>
          <label class="field">
            <span class="field-lbl">甩牌失败罚分</span>
            <select id="sj-f-pen" class="select-input">
              <option value="10"${Number(p.sjThrowPenalty) !== 0 ? ' selected' : ''}>罚 10 分</option>
              <option value="0"${Number(p.sjThrowPenalty) === 0 ? ' selected' : ''}>不罚分（仅强出小牌）</option>
            </select>
          </label>
          <label class="field">
            <span class="field-lbl">抠底翻倍</span>
            <select id="sj-f-kd" class="select-input">
              <option value="standard"${p.sjKouDiMode === 'standard' ? ' selected' : ''}>标准（2/4/8/16 倍）</option>
              <option value="mild"${p.sjKouDiMode === 'mild' ? ' selected' : ''}>温和（2/4/6/8 倍）</option>
            </select>
          </label>
        </div>

        <label class="toggle-row is-subtle">
          <div class="tr-text">
            <span class="tr-title">逆风牌局（可选极限挑战）</span>
            <span class="tr-sub">默认关闭（100% 纯随机公平发牌）。开启后发牌时给对手略好起手，AI 仍不偷看暗牌。</span>
          </div>
          <input type="checkbox" class="switch" id="sj-f-underdog"${p.sjUnderdog ? ' checked' : ''}>
        </label>

        <div class="modal-actions">
          <button type="button" class="btn btn-ghost" data-m="cancel">取消</button>
          <button type="button" class="btn btn-primary" data-m="start">开始新一场</button>
        </div>
      `,
      onMount: (box) => {
        const list = box.querySelector('#sj-modal-tiers');
        list.addEventListener('click', (e) => {
          const btn = e.target.closest('[data-diff]');
          if (!btn) return;
          pickDiff = btn.dataset.diff;
          audio.play('click');
          list.innerHTML = renderTiers();
        });
        box.querySelector('[data-m="cancel"]')?.addEventListener('click', () => this.host.closeModal());
        box.querySelector('[data-m="start"]')?.addEventListener('click', () => {
          const startLevel = Number(box.querySelector('#sj-f-lv').value) || 2;
          const mustPlayMode = box.querySelector('#sj-f-must').value;
          const throwPenalty = Number(box.querySelector('#sj-f-pen').value);
          const kouDiMode = box.querySelector('#sj-f-kd').value;
          const underdog = box.querySelector('#sj-f-underdog').checked;

          storage.setPref('sjDiff', pickDiff);
          storage.setPref('sjStartLevel', startLevel);
          storage.setPref('sjMustPlay', mustPlayMode);
          storage.setPref('sjThrowPenalty', throwPenalty);
          storage.setPref('sjKouDiMode', kouDiMode);
          storage.setPref('sjUnderdog', underdog);

          this.host.closeModal();
          if (onStarted) onStarted(pickDiff, { startLevel, rules: { mustPlayMode, throwPenalty, kouDiMode, underdog } });
          else this.startNew(pickDiff, { startLevel, rules: { mustPlayMode, throwPenalty, kouDiMode, underdog } });
        });
      },
    });
  }
}
