#!/usr/bin/env node
// 升级（80分）AI 合法性压测 + 复式同牌局对抗赛（消除发牌运气，验证难度梯度与单步耗时）

import assert from 'node:assert/strict';
import { makeRng } from '../public/js/spider-core.js';
import {
  dealShengji,
  teamOf,
  nextSeat,
  sumPoints,
  validateFollow,
  resolveLead,
  determineTrickWinner,
  determineTrumpFromBottom,
  computeRoundOutcome,
} from '../public/js/shengji-rules.js';
import { chooseBid, chooseBottom, choosePlay } from '../public/js/shengji-ai.js';

function cloneDeal(deal) {
  return {
    hands: deal.hands.map((h) => h.map((c) => ({ ...c }))),
    bottom: deal.bottom.map((c) => ({ ...c })),
  };
}

function playOneRound(deal, tiers, level, dealerSeat, rng) {
  const { hands, bottom: initBottom } = cloneDeal(deal);
  let currentBid = null;
  const bidHistory = [];
  // 模拟两轮亮主/反主窗口
  for (let pass = 0; pass < 2; pass++) {
    for (let s = 0; s < 4; s++) {
      const b = chooseBid(hands[s], s, level, currentBid, {
        tier: tiers[s],
        isFirstRound: false,
        dealerSeat,
        isFinalWindow: true,
        rng,
      });
      if (b) {
        currentBid = b;
        bidHistory.push(b);
      }
    }
  }
  const trumpSuit = currentBid ? currentBid.suit : determineTrumpFromBottom(initBottom, level).suit;

  // 庄家拿底扣底
  hands[dealerSeat].push(...initBottom);
  const buried = chooseBottom(hands[dealerSeat], level, trumpSuit, tiers[dealerSeat]);
  assert.equal(buried.length, 8, '埋底必须 8 张');
  const bIds = new Set(buried.map((c) => c.id));
  assert.equal(bIds.size, 8, '埋底不能重复');
  hands[dealerSeat] = hands[dealerSeat].filter((c) => !bIds.has(c.id));
  for (let s = 0; s < 4; s++) assert.equal(hands[s].length, 25);

  const defTeam = 1 - teamOf(dealerSeat);
  let defPts = 0;
  let dlrPts = 0;
  let penaltyDelta = 0;
  const trickHistory = [];
  let leader = dealerSeat;
  let lastSpec = null;
  let maxMoveMs = 0;
  let failedThrows = 0;

  while (hands[0].length > 0) {
    const plays = [];
    let leadSpec = null;
    for (let k = 0; k < 4; k++) {
      const s = (leader + k) % 4;
      const view = {
        seat: s,
        hand: hands[s],
        level,
        trumpSuit,
        dealerSeat,
        defenderPoints: defPts + penaltyDelta,
        currentBid,
        bidHistory,
        trickHistory,
        currentTrick: k === 0 ? null : { leader, leadSpec, plays },
        handCounts: hands.map((h) => h.length),
        knownBottom: s === dealerSeat ? buried : null,
        kouDiMode: 'standard',
        throwPenalty: 10,
        levels: [level, level],
      };
      const t0 = performance.now();
      const chosen = choosePlay(view, tiers[s], rng);
      const dt = performance.now() - t0;
      if (dt > maxMoveMs) maxMoveMs = dt;

      if (k === 0) {
        const res = resolveLead(s, chosen, hands, level, trumpSuit);
        assert.equal(res.ok, true, `首出非法: ${res.reason}`);
        if (res.failedThrow) {
          failedThrows++;
          penaltyDelta += teamOf(s) === defTeam ? -10 : 10;
        }
        leadSpec = res.spec;
        const ids = new Set(res.actualCards.map((c) => c.id));
        hands[s] = hands[s].filter((c) => !ids.has(c.id));
        plays.push({ seat: s, cards: res.actualCards });
      } else {
        const chk = validateFollow(hands[s], chosen, leadSpec, level, trumpSuit);
        assert.equal(chk.ok, true, `座位${s}(${tiers[s]})跟牌非法: ${chk.reason}`);
        const ids = new Set(chosen.map((c) => c.id));
        hands[s] = hands[s].filter((c) => !ids.has(c.id));
        plays.push({ seat: s, cards: chosen });
      }
    }
    const win = determineTrickWinner(plays, leadSpec, level, trumpSuit);
    const tp = plays.reduce((acc, p) => acc + sumPoints(p.cards), 0);
    if (teamOf(win.winnerSeat) === defTeam) defPts += tp;
    else dlrPts += tp;
    trickHistory.push({ leader, leadSpec, plays, winner: win.winnerSeat });
    leader = win.winnerSeat;
    lastSpec = leadSpec;
  }

  // 严格守恒校验：108 张总分恒等于 200！
  assert.equal(defPts + dlrPts + sumPoints(buried), 200, '总分必须恒等于 200');
  const out = computeRoundOutcome({
    dealerSeat,
    levels: [level, level],
    defenderPoints: defPts,
    penaltyDelta,
    bottom: buried,
    lastWinnerSeat: leader,
    lastLeadSpec: lastSpec,
  });
  return { out, maxMoveMs, failedThrows };
}

function runDuplicateMatch(teamA, teamB, pairs = 20, seedBase = 1000, label = null) {
  const [a0, a1] = Array.isArray(teamA) ? teamA : [teamA, teamA];
  const [b0, b1] = Array.isArray(teamB) ? teamB : [teamB, teamB];
  const nameA = Array.isArray(teamA) ? `${a0}+${a1}` : a0;
  const nameB = Array.isArray(teamB) ? `${b0}+${b1}` : b0;
  let aWins = 0, bWins = 0, aNetLv = 0, aDefDiff = 0, maxMs = 0, throwsFail = 0;
  for (let i = 0; i < pairs; i++) {
    const level = 2 + (i % 13);
    const deal = dealShengji(level, { rng: makeRng(seedBase + i * 97) });
    // 第 1 盘：A 坐南北(庄), B 坐东西(闲)
    const r1 = playOneRound(deal, [a0, b0, a1, b1], level, 0, makeRng(seedBase + i * 13 + 1));
    // 第 2 盘（完全同一副牌互换队伍！）：B 坐南北(庄), A 坐东西(闲)
    const r2 = playOneRound(deal, [b0, a0, b1, a1], level, 0, makeRng(seedBase + i * 13 + 2));

    maxMs = Math.max(maxMs, r1.maxMoveMs, r2.maxMoveMs);
    throwsFail += r1.failedThrows + r2.failedThrows;

    // 复式净分：A 当闲家抓分 - B 当闲家抓分（正数表示 A 明显更强！）
    aDefDiff += r2.out.totalDefPoints - r1.out.totalDefPoints;
    const scoreTeam = (out, team) => (out.winnerTeam === team ? (out.rawDelta + 0.5) : -(out.rawDelta + 0.5));
    aNetLv += scoreTeam(r1.out, 0) + scoreTeam(r2.out, 1);
    if (r1.out.winnerTeam === 0) aWins++; else bWins++;
    if (r2.out.winnerTeam === 1) aWins++; else bWins++;
  }
  const games = pairs * 2;
  const title = (label || `${nameA} vs ${nameB}`).padEnd(24);
  console.log(
    `${title} (${String(games).padStart(2)}局复式) | A胜率: ${((aWins / games) * 100).toFixed(1).padStart(5)}% | 复式净胜分/副: ${(aDefDiff / pairs).toFixed(1).padStart(6)} | 净胜级/局: ${(aNetLv / games).toFixed(2).padStart(5)} | 甩错:${throwsFail} | 最大单步:${maxMs.toFixed(0)}ms`
  );
}

console.log('升级（80分）AI 复式对抗与合法性压测：');
runDuplicateMatch('normal', 'easy', 30, 1000);
runDuplicateMatch('hard', 'normal', 30, 2000);
runDuplicateMatch('master', 'normal', 20, 3000);
runDuplicateMatch('master', 'hard', 25, 4000);
runDuplicateMatch('hell', 'hard', 20, 5000);
runDuplicateMatch(['hell', 'hell'], ['hard', 'normal'], 20, 6000, 'hell模式(2hell vs H+N)');
console.log('✓ 全部对弈 0 非法出牌、0 丢牌、每局总分恒等于 200！');
