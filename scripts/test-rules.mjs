#!/usr/bin/env node
// 闲庭纸牌 — 蜘蛛纸牌 & 升级（80分）核心规则单元测试

import assert from 'node:assert/strict';
import {
  createSpiderGame,
  canPickUp,
  canDropOn,
  applyMove,
  canDealStock,
  dealStock,
  undoMove,
  getRankedMoves,
} from '../public/js/spider-core.js';
import {
  createDoubleDeck,
  effectiveSuit,
  orderRank,
  decomposeSameSuit,
  validateFollow,
  resolveLead,
  determineTrickWinner,
  getValidBids,
  determineTrumpFromBottom,
  computeRoundOutcome,
  generateLegalFollows,
  sumPoints,
} from '../public/js/shengji-rules.js';

let nextId = 1000;
const C = (suit, rank) => ({ id: nextId++, suit, rank });

// ========== 1. 蜘蛛纸牌测试 ==========
for (const diff of ['easy', 'normal', 'hard', 'master', 'hell']) {
  const g1 = createSpiderGame(diff, 123456);
  const g2 = createSpiderGame(diff, 123456);
  const total = g1.cols.reduce((s, c) => s + c.length, 0) + g1.stock.reduce((s, b) => s + b.length, 0);
  assert.equal(total, 104, `${diff} 应为 104 张`);
  assert.equal(g1.stock.length, 5);
  assert.deepEqual(g1.cols.map((c) => c.length), [6, 6, 6, 6, 5, 5, 5, 5, 5, 5]);
  // 同一 seed 确定性一致
  assert.deepEqual(g1.cols, g2.cols, `${diff} 同 seed 应完全一致`);
  // 每列仅最后一张翻开
  for (const col of g1.cols) {
    assert.equal(col.filter((c) => c.faceUp).length, 1);
    assert.equal(col[col.length - 1].faceUp, true);
  }
  assert.ok(getRankedMoves(g1, { allowNeutral: true }).length >= 1, `${diff} 开局应有合法活路`);
}

// 蜘蛛收牌 + 空列禁发 + 炼狱撤销上限
{
  const g = createSpiderGame('hell', 202701);
  // 构造 K..2 在 col0，A 在 col1
  g.cols[0] = [];
  for (let r = 13; r >= 2; r--) g.cols[0].push({ id: nextId++, suit: 'S', rank: r, faceUp: true });
  g.cols[1] = [{ id: nextId++, suit: 'H', rank: 9, faceUp: false }, { id: nextId++, suit: 'S', rank: 1, faceUp: true }];
  assert.equal(canPickUp(g, 1, 1), true);
  assert.equal(canDropOn(g, 1, 1, 0), true);
  const res = applyMove(g, 1, 1, 0);
  assert.equal(res.ok, true);
  assert.equal(res.completedRun?.suit, 'S');
  assert.equal(g.completed.length, 1);
  assert.equal(g.cols[0].length, 0);
  assert.equal(g.cols[1][0].faceUp, true);
  // 有空列时不能发牌
  assert.equal(canDealStock(g).ok, false);
  assert.equal(canDealStock(g).reason, 'empty-col');
  // 撤销可恢复刚收掉的 13 张，且炼狱仅限 3 次撤销
  assert.equal(undoMove(g).ok, true);
  assert.equal(g.completed.length, 0);
  assert.equal(g.cols[0].length, 12);
  applyMove(g, 1, 1, 0);
  assert.equal(undoMove(g).ok, true);
  applyMove(g, 1, 1, 0);
  assert.equal(undoMove(g).ok, true);
  applyMove(g, 1, 1, 0);
  assert.equal(undoMove(g).ok, false);
  assert.equal(undoMove(g).reason, 'limit');
  // 发牌测试（无空列时）
  const g2 = createSpiderGame('easy', 999);
  assert.equal(dealStock(g2).ok, true);
  assert.equal(g2.stock.length, 4);
}
console.log('✓ 蜘蛛纸牌核心规则测试全部通过');

// ========== 2. 升级（80分）测试 ==========
{
  const deck = createDoubleDeck();
  assert.equal(deck.length, 108);
  assert.equal(sumPoints(deck), 200);
}

// 拖拉机相邻：打 5、主 ♠
{
  // 副牌 44-66 跨级牌构成拖拉机！
  const d1 = decomposeSameSuit([C('H', 4), C('H', 4), C('H', 6), C('H', 6)], 5, 'S');
  assert.equal(d1.kind, 'tractor');
  assert.deepEqual(d1.pairLens, [2]);

  // 主 AA + 副 55(♥) + 主 55(♠) + 小王对 + 大王对 = 5 连拖拉机！
  const d2 = decomposeSameSuit([
    C('S', 14), C('S', 14),
    C('H', 5), C('H', 5),
    C('S', 5), C('S', 5),
    C('J', 15), C('J', 15),
    C('J', 16), C('J', 16),
  ], 5, 'S');
  assert.equal(d2.kind, 'tractor');
  assert.deepEqual(d2.pairLens, [5]);

  // 不同花色副级牌 ♥5 + ♣5 不是对子！
  const d3 = decomposeSameSuit([C('H', 5), C('C', 5)], 5, 'S');
  assert.equal(d3.kind, 'throw');
  assert.equal(d3.pairLens.length, 0);

  // 不同花色副级牌对子 ♥55 + ♣55 不是拖拉机，而是两个散对（甩牌）！
  const d4 = decomposeSameSuit([C('H', 5), C('H', 5), C('C', 5), C('C', 5)], 5, 'S');
  assert.equal(d4.kind, 'throw');
  assert.deepEqual(d4.pairLens, [1, 1]);

  // 主 AA + ♥55 + ♣55 + 主 55 → 应拆成 3连对 + 1散对！
  const d5 = decomposeSameSuit([
    C('S', 14), C('S', 14),
    C('H', 5), C('H', 5),
    C('C', 5), C('C', 5),
    C('S', 5), C('S', 5),
  ], 5, 'S');
  assert.deepEqual(d5.pairLens, [3, 1]);

  // 打 A、主 ♥：主 KK + 副 AA(♠) 构成拖拉机！
  const d6 = decomposeSameSuit([C('H', 13), C('H', 13), C('S', 14), C('S', 14)], 14, 'H');
  assert.equal(d6.kind, 'tractor');

  // 无主：♥55 + 小王对 + 大王对 = 3连对
  const d7 = decomposeSameSuit([C('H', 5), C('H', 5), C('J', 15), C('J', 15), C('J', 16), C('J', 16)], 5, 'NT');
  assert.equal(d7.kind, 'tractor');
  assert.deepEqual(d7.pairLens, [3]);
  assert.equal(effectiveSuit(C('H', 5), 5, 'NT'), 'T');
  assert.equal(orderRank(C('J', 16), 5, 'NT'), 2);
}

// 跟牌校验：有拖必跟拖、有对必跟对、缺门先出完
{
  const lead2 = decomposeSameSuit([C('H', 7), C('H', 7), C('H', 8), C('H', 8)], 2, 'S');
  const h3a = C('H', 3), h3b = C('H', 3), h4a = C('H', 4), h4b = C('H', 4), h9a = C('H', 9), h9b = C('H', 9), hJ = C('H', 11);
  const hand = [h3a, h3b, h4a, h4b, h9a, h9b, hJ];
  assert.equal(validateFollow(hand, [h3a, h3b, h4a, h4b], lead2, 2, 'S').ok, true);
  assert.equal(validateFollow(hand, [h3a, h3b, h9a, h9b], lead2, 2, 'S').ok, false, '有拖拉机不能出散对');
  assert.equal(validateFollow(hand, [h3a, h3b, h4a, hJ], lead2, 2, 'S').ok, false, '不能少出对子');

  // 首出 3连对，手有 2连对 + 2个散对 → 必须出 2连对 + 1散对
  const lead3 = decomposeSameSuit([C('H', 9), C('H', 9), C('H', 10), C('H', 10), C('H', 11), C('H', 11)], 2, 'S');
  const h6a = C('H', 6), h6b = C('H', 6), hKa = C('H', 13), hKb = C('H', 13);
  const hand3 = [h3a, h3b, h4a, h4b, h6a, h6b, hKa, hKb];
  assert.equal(validateFollow(hand3, [h3a, h3b, h4a, h4b, h6a, h6b], lead3, 2, 'S').ok, true);
  assert.equal(validateFollow(hand3, [h3a, h3b, h6a, h6b, hKa, hKb], lead3, 2, 'S').ok, false);
  for (const f of generateLegalFollows(hand3, lead3, 2, 'S')) {
    assert.equal(validateFollow(hand3, f, lead3, 2, 'S').ok, true);
  }

  // 首出甩两个散对 [1,1]，手有 33 44 99 → 出 33 99 合法（不强制出拖拉机）
  const leadTwoPairs = decomposeSameSuit([C('H', 10), C('H', 10), C('H', 14), C('H', 14)], 2, 'S');
  assert.equal(validateFollow(hand, [h3a, h3b, h9a, h9b], leadTwoPairs, 2, 'S').ok, true);
}

// 甩牌失败 & 成功 & 毙牌/超毙/先出为大
{
  const h0 = [C('D', 14), C('D', 14), C('D', 11)]; // AA + J
  const h1 = [C('D', 12)]; // 有 Q 能管 J！
  const h2 = [C('C', 3)];
  const h3 = [C('C', 4)];
  const rFail = resolveLead(0, h0, [h0, h1, h2, h3], 2, 'S');
  assert.equal(rFail.failedThrow, true);
  assert.equal(rFail.actualCards.length, 1);
  assert.equal(rFail.actualCards[0].rank, 11);

  const rOk = resolveLead(0, h0, [h0, [C('D', 10)], h2, h3], 2, 'S');
  assert.equal(rOk.failedThrow, false);
  assert.equal(rOk.spec.kind, 'throw');

  // 毙牌与超毙（主 ♠，打 2）
  const leadP = decomposeSameSuit([C('D', 14), C('D', 14)], 2, 'S');
  const win = determineTrickWinner([
    { seat: 0, cards: [C('D', 14), C('D', 14)] },
    { seat: 1, cards: [C('S', 3), C('S', 3)] }, // 毙
    { seat: 2, cards: [C('S', 9), C('S', 10)] }, // 主散牌不能毙对子！
    { seat: 3, cards: [C('H', 2), C('H', 2)] }, // 副级牌对子超毙！
  ], leadP, 2, 'S');
  assert.equal(win.winnerSeat, 3);
  assert.deepEqual(win.tags, [null, 'kill', null, 'overkill']);

  // 同大先出为大（两家都出副级牌对子）
  const winTie = determineTrickWinner([
    { seat: 0, cards: [C('H', 2), C('H', 2)] },
    { seat: 1, cards: [C('C', 2), C('C', 2)] },
  ], decomposeSameSuit([C('H', 2), C('H', 2)], 2, 'S'), 2, 'S');
  assert.equal(winTie.winnerSeat, 0);
}

// 亮主 / 反主 / 加固 / 翻底
{
  const hand0 = [C('H', 2), C('H', 2), C('C', 2)];
  const b0 = getValidBids(hand0, 0, 2, null);
  assert.ok(b0.some((b) => b.suit === 'H' && b.count === 1));
  const cur = { seat: 0, suit: 'H', count: 1, strength: 10 };
  const selfBids = getValidBids(hand0, 0, 2, cur);
  assert.equal(selfBids.length, 1);
  assert.equal(selfBids[0].isReinforce, true);
  // 东家有 ♣22 可反单张 ♥2，但不能反加固后的 ♥22
  const hand1 = [C('C', 2), C('C', 2), C('J', 15), C('J', 15)];
  assert.ok(getValidBids(hand1, 1, 2, cur).some((b) => b.suit === 'C'));
  const curPair = { seat: 0, suit: 'H', count: 2, strength: 23 };
  const oppBids = getValidBids(hand1, 1, 2, curPair);
  assert.equal(oppBids.length, 1);
  assert.equal(oppBids[0].suit, 'NT');

  assert.equal(determineTrumpFromBottom([C('C', 7), C('D', 2), C('J', 16)], 2).suit, 'D');
  assert.equal(determineTrumpFromBottom([C('C', 7), C('D', 9), C('J', 15)], 2).suit, 'NT');
}

// 抠底与升级（含必打级 A）
{
  const bottom = [C('S', 10), C('H', 13), C('C', 5), C('D', 3), C('D', 4), C('D', 6), C('D', 7), C('D', 8)]; // 25分
  const lastPair = decomposeSameSuit([C('S', 7), C('S', 7)], 2, 'S');
  const out = computeRoundOutcome({
    dealerSeat: 0,
    levels: [2, 13], // 闲家打 K
    defenderPoints: 30,
    bottom,
    lastWinnerSeat: 1, // 闲家对子抠底：25 * 4 = 100 → 总 130 分，上台升 1 级到 A
    lastLeadSpec: lastPair,
    mustPlayMode: 'A',
  });
  assert.equal(out.kouDiBonus, 100);
  assert.equal(out.totalDefPoints, 130);
  assert.equal(out.winnerTeam, 1);
  assert.equal(out.nextLevels[1], 14);
  assert.equal(out.matchWon, false);
  assert.equal(out.nextDealer, 1);

  // 庄家打 A 大光 → 整场胜利！
  const outA = computeRoundOutcome({
    dealerSeat: 0,
    levels: [14, 10],
    defenderPoints: 0,
    bottom,
    lastWinnerSeat: 2, // 庄家对家保底
    lastLeadSpec: lastPair,
    mustPlayMode: 'A',
  });
  assert.equal(outA.daGuang, true);
  assert.equal(outA.matchWon, true);
  assert.equal(outA.matchWinnerTeam, 0);

  // 闲家在 A 级时靠别人坐庄连升不能直接赢全场，必须停在 A
  const outCap = computeRoundOutcome({
    dealerSeat: 0,
    levels: [5, 14],
    defenderPoints: 160,
    bottom,
    lastWinnerSeat: 0,
    lastLeadSpec: lastPair,
    mustPlayMode: 'A',
  });
  assert.equal(outCap.matchWon, false);
  assert.equal(outCap.nextLevels[1], 14);
}
console.log('✓ 升级（80分/拖拉机）核心规则测试全部通过');
