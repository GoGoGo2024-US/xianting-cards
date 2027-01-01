#!/usr/bin/env node
// 验证蜘蛛纸牌 5 档难度的真实阻挡度与启发式 AI 通关/翻牌梯度

import {
  createSpiderGame,
  evaluateDealHardness,
  getRankedMoves,
  applyMove,
  canDealStock,
  dealStock,
  countHiddenCards,
  getMovableStartIndex,
} from '../public/js/spider-core.js';

function stateKey(g) {
  return g.cols.map((col) => col.map((c) => (c.faceUp ? `${c.suit}${c.rank}` : '#')).join(',')).join('|') + ':' + g.stock.length;
}

function playGreedy(g, maxSteps = 450) {
  const seen = new Set();
  for (let step = 0; step < maxSteps && !g.won; step++) {
    seen.add(stateKey(g));
    const moves = getRankedMoves(g);
    let moved = false;
    for (const m of moves) {
      if (m.weight < 30 && g.stock.length > 0 && canDealStock(g).ok) break;
      // 试探是否重复局面
      const src = g.cols[m.fromCol];
      const dst = g.cols[m.toCol];
      const snapSrc = src.slice();
      const snapDst = dst.slice();
      const piece = src.splice(m.fromIdx);
      dst.push(...piece);
      const k = stateKey(g);
      g.cols[m.fromCol] = snapSrc;
      g.cols[m.toCol] = snapDst;
      if (seen.has(k)) continue;
      applyMove(g, m.fromCol, m.fromIdx, m.toCol, false);
      moved = true;
      break;
    }
    if (moved) continue;

    // 尝试发牌（若有空列先从最长列挪一张填满）
    if (g.stock.length > 0) {
      let chk = canDealStock(g);
      let guard = 0;
      while (!chk.ok && chk.reason === 'empty-col' && guard++ < 10) {
        const emptyC = chk.emptyCols[0];
        let donor = -1;
        let bestLen = 1;
        for (let c = 0; c < 10; c++) {
          if (g.cols[c].length > bestLen) { bestLen = g.cols[c].length; donor = c; }
        }
        if (donor === -1) break;
        const idx = Math.max(getMovableStartIndex(g.cols[donor]), g.cols[donor].length - 1);
        applyMove(g, donor, idx, emptyC, false);
        chk = canDealStock(g);
      }
      if (canDealStock(g).ok) {
        dealStock(g, false);
        continue;
      }
    }
    break;
  }
  return {
    won: g.won,
    completed: g.completed.length,
    revealed: 44 - countHiddenCards(g),
  };
}

const N = 40;
console.log(`蜘蛛纸牌 5 档难度压测（每档 ${N} 局，同一启发式玩家）：`);
console.log('难度    | 平均阻挡分 | 开局步数 | 同色直连 | 表层K | 平均翻暗牌(/44) | 平均收组(/8) | 胜率   | 耗时/局');
for (const diff of ['easy', 'normal', 'hard', 'master', 'hell']) {
  let hSum = 0, mSum = 0, ssSum = 0, kSum = 0, revSum = 0, compSum = 0, wins = 0;
  const t0 = performance.now();
  for (let i = 0; i < N; i++) {
    const g = createSpiderGame(diff, 500000 + i * 37);
    const m = evaluateDealHardness(g.cols, g.stock);
    hSum += m.score;
    mSum += m.anyMoves;
    ssSum += m.sameSuitMoves;
    kSum += m.topKings;
    const r = playGreedy(g);
    revSum += r.revealed;
    compSum += r.completed;
    if (r.won) wins++;
  }
  const ms = ((performance.now() - t0) / N).toFixed(1);
  console.log(
    `${diff.padEnd(7)} | ${(hSum / N).toFixed(1).padStart(10)} | ${(mSum / N).toFixed(2).padStart(8)} | ${(ssSum / N).toFixed(2).padStart(8)} | ${(kSum / N).toFixed(2).padStart(5)} | ${(revSum / N).toFixed(1).padStart(15)} | ${(compSum / N).toFixed(2).padStart(12)} | ${((wins / N) * 100).toFixed(0).padStart(4)}%  | ${ms}ms`
  );
}
