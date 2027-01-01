// 闲庭纸牌 — 升级（两副牌 · 经典 80 分 / 拖拉机）完整规则引擎
// 座位：0=南(你), 1=东(右家/对手), 2=北(对家), 3=西(左家/对手)，逆时针出牌 (seat+1)%4

import { cardPoints, formatCardShort, rankLabel, SUIT_NAME, SUIT_SYMBOL } from './cards.js';

export const SEAT_NAMES = ['你', '东家', '对家', '西家'];
export const SUITS = ['S', 'H', 'C', 'D'];
export const BID_SUIT_ORDER = { C: 1, D: 2, H: 3, S: 4 };

export function teamOf(seat) {
  return seat % 2; // 0 = 我方(南北), 1 = 对方(东西)
}

export function partnerOf(seat) {
  return (seat + 2) % 4;
}

export function nextSeat(seat) {
  return (seat + 1) % 4;
}

export function createDoubleDeck() {
  const deck = [];
  let id = 0;
  for (let d = 0; d < 2; d++) {
    for (const suit of SUITS) {
      for (let rank = 2; rank <= 14; rank++) {
        deck.push({ id: id++, deck: d, suit, rank });
      }
    }
    deck.push({ id: id++, deck: d, suit: 'J', rank: 15 }); // 小王
    deck.push({ id: id++, deck: d, suit: 'J', rank: 16 }); // 大王
  }
  return deck;
}

export function shuffleDeck(deck, rng = Math.random) {
  const arr = deck.slice();
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    const t = arr[i];
    arr[i] = arr[j];
    arr[j] = t;
  }
  return arr;
}

function handPower(cards, level) {
  let s = 0;
  const seen = new Set();
  for (const c of cards) {
    if (c.rank === 16) s += 14;
    else if (c.rank === 15) s += 10;
    else if (c.rank === level) s += 7;
    else if (c.rank === 14) s += 4.5;
    else if (c.rank === 13) s += 2;
    const k = `${c.suit}-${c.rank}`;
    if (seen.has(k)) s += 3.5; // 对子加成
    seen.add(k);
  }
  return s;
}

/**
 * 发牌：默认 100% 公平纯随机；仅当玩家主动开启 underdog（逆风挑战）时挑选对方略强的起手。
 */
export function dealShengji(level, { rng = Math.random, underdog = false } = {}) {
  const tries = underdog ? 7 : 1;
  let best = null;
  let bestGap = -Infinity;
  for (let t = 0; t < tries; t++) {
    const deck = shuffleDeck(createDoubleDeck(), rng);
    const hands = [[], [], [], []];
    for (let i = 0; i < 100; i++) {
      hands[i % 4].push(deck[i]);
    }
    const bottom = deck.slice(100, 108);
    if (!underdog) return { hands, bottom, drawOrder: deck.slice(0, 100) };
    const opp = handPower(hands[1], level) + handPower(hands[3], level);
    const ours = handPower(hands[0], level) + handPower(hands[2], level);
    const gap = opp - ours;
    if (gap > bestGap) {
      bestGap = gap;
      best = { hands, bottom, drawOrder: deck.slice(0, 100) };
    }
  }
  return best;
}

export function pairKey(card) {
  return `${card.suit}-${card.rank}`;
}

export function isTrump(card, level, trumpSuit) {
  if (card.suit === 'J') return true;
  if (card.rank === level) return true;
  return trumpSuit && trumpSuit !== 'NT' && card.suit === trumpSuit;
}

export function effectiveSuit(card, level, trumpSuit) {
  return isTrump(card, level, trumpSuit) ? 'T' : card.suit;
}

function nonLevelIndex(rank, level) {
  return rank < level ? rank - 2 : rank - 3; // 0..11
}

/**
 * 连续顺序等级（用于比大小与拖拉机相邻判定）
 * 副牌：0..11
 * 有主主牌：0..11(主花色非级牌), 12(副级牌), 13(主级牌), 14(小王), 15(大王)
 * 无主主牌：0(全部级牌), 1(小王), 2(大王)
 */
export function orderRank(card, level, trumpSuit) {
  const nt = !trumpSuit || trumpSuit === 'NT';
  if (card.suit === 'J') {
    if (nt) return card.rank === 16 ? 2 : 1;
    return card.rank === 16 ? 15 : 14;
  }
  if (card.rank === level) {
    if (nt) return 0;
    return card.suit === trumpSuit ? 13 : 12;
  }
  return nonLevelIndex(card.rank, level);
}

export function maxOrderRank(effSuit, trumpSuit) {
  if (effSuit !== 'T') return 11;
  return !trumpSuit || trumpSuit === 'NT' ? 2 : 15;
}

export function sumPoints(cards) {
  let s = 0;
  for (const c of cards) s += cardPoints(c);
  return s;
}

/**
 * 副牌红黑交替显示顺序（主牌永远排在最左）
 */
export function displaySuitOrder(trumpSuit) {
  if (trumpSuit === 'S') return ['T', 'H', 'C', 'D'];
  if (trumpSuit === 'H') return ['T', 'S', 'D', 'C'];
  if (trumpSuit === 'C') return ['T', 'H', 'S', 'D'];
  if (trumpSuit === 'D') return ['T', 'S', 'H', 'C'];
  return ['T', 'S', 'H', 'C', 'D'];
}

export function sortHand(cards, level, trumpSuit) {
  const order = displaySuitOrder(trumpSuit);
  const sIdx = {};
  order.forEach((s, i) => { sIdx[s] = i; });
  const rawSuitOrder = { J: 0, S: 1, H: 2, C: 3, D: 4 };
  return cards.slice().sort((a, b) => {
    const ea = effectiveSuit(a, level, trumpSuit);
    const eb = effectiveSuit(b, level, trumpSuit);
    if (ea !== eb) return sIdx[ea] - sIdx[eb];
    const ra = orderRank(a, level, trumpSuit);
    const rb = orderRank(b, level, trumpSuit);
    if (ra !== rb) return rb - ra; // 大牌在左
    if (a.suit !== b.suit) return rawSuitOrder[a.suit] - rawSuitOrder[b.suit];
    return a.id - b.id;
  });
}

export function extractPairsAndSingles(cards, level, trumpSuit) {
  const byKey = new Map();
  for (const c of cards) {
    const k = pairKey(c);
    let list = byKey.get(k);
    if (!list) { list = []; byKey.set(k, list); }
    list.push(c);
  }
  const pairs = [];
  const singles = [];
  for (const [key, list] of byKey.entries()) {
    const r = orderRank(list[0], level, trumpSuit);
    let i = 0;
    while (i + 1 < list.length) {
      pairs.push({ key, rank: r, cards: [list[i], list[i + 1]] });
      i += 2;
    }
    if (i < list.length) {
      singles.push({ key, rank: r, card: list[i] });
    }
  }
  pairs.sort((a, b) => a.rank - b.rank || a.key.localeCompare(b.key));
  singles.sort((a, b) => a.rank - b.rank || a.key.localeCompare(b.key));
  return { pairs, singles };
}

/**
 * 将同逻辑花色的一组牌拆解为最大结构（优先最长拖拉机 → 对子 → 单张）
 */
export function decomposeSameSuit(cards, level, trumpSuit) {
  if (!cards || !cards.length) return null;
  const suit = effectiveSuit(cards[0], level, trumpSuit);
  for (let i = 1; i < cards.length; i++) {
    if (effectiveSuit(cards[i], level, trumpSuit) !== suit) return null;
  }

  const { pairs, singles } = extractPairsAndSingles(cards, level, trumpSuit);
  const buckets = new Map(); // rank -> Pair[]
  for (const p of pairs) {
    let arr = buckets.get(p.rank);
    if (!arr) { arr = []; buckets.set(p.rank, arr); }
    arr.push(p);
  }

  const units = [];
  let remainingPairs = pairs.length;
  while (remainingPairs > 0) {
    // 找当前最长的连续 orderRank 区间（同长取高点）
    let bestStart = -1;
    let bestLen = 0;
    let curStart = -1;
    let curLen = 0;
    for (let r = 0; r <= 16; r++) {
      const has = (buckets.get(r)?.length || 0) > 0;
      if (has) {
        if (curLen === 0) curStart = r;
        curLen++;
        if (curLen > bestLen || (curLen === bestLen && r > bestStart + bestLen - 1)) {
          bestLen = curLen;
          bestStart = curStart;
        }
      } else {
        curLen = 0;
      }
    }
    const uCards = [];
    for (let r = bestStart; r < bestStart + bestLen; r++) {
      const p = buckets.get(r).pop();
      uCards.push(p.cards[0], p.cards[1]);
    }
    remainingPairs -= bestLen;
    units.push({
      len: bestLen, // 1=对子, >=2=拖拉机
      count: bestLen * 2,
      lowRank: bestStart,
      topRank: bestStart + bestLen - 1,
      cards: uCards,
    });
  }

  for (const s of singles) {
    units.push({
      len: 0,
      count: 1,
      lowRank: s.rank,
      topRank: s.rank,
      cards: [s.card],
    });
  }

  units.sort((a, b) => b.len - a.len || b.topRank - a.topRank);
  const pairLens = units.filter((u) => u.len >= 1).map((u) => u.len);
  const singleCount = units.filter((u) => u.len === 0).length;

  let kind = 'throw';
  let label = '甩牌';
  if (units.length === 1) {
    if (units[0].len === 0) { kind = 'single'; label = '单张'; }
    else if (units[0].len === 1) { kind = 'pair'; label = '对子'; }
    else { kind = 'tractor'; label = units[0].len === 2 ? '拖拉机' : `${units[0].len}连拖拉机`; }
  }

  return {
    suit,
    total: cards.length,
    units,
    pairLens,
    singleCount,
    kind,
    label,
  };
}

function pairCountsArray(cards, level, trumpSuit) {
  const counts = new Int8Array(16);
  const { pairs } = extractPairsAndSingles(cards, level, trumpSuit);
  for (const p of pairs) counts[p.rank]++;
  return { counts, total: pairs.length };
}

function compareChains(a, b) {
  const n = Math.max(a.length, b.length);
  for (let i = 0; i < n; i++) {
    const av = a[i] || 0;
    const bv = b[i] || 0;
    if (av !== bv) return av - bv;
  }
  return 0;
}

/**
 * 精确计算一组同门牌在面对需求对子结构 reqPairLens（降序）时能达到的最优匹配特征：
 * { totalPairs, chains }（chains 为所有匹配到的长度 >= 2 的连对段，降序）
 * 同时若完全匹配，返回主核心（最长需求组）的最大 topRank。
 */
export function computeMatchProfile(cards, reqPairLens, level, trumpSuit) {
  if (!reqPairLens.length) {
    let top = -1;
    for (const c of cards) {
      const r = orderRank(c, level, trumpSuit);
      if (r > top) top = r;
    }
    return { totalPairs: 0, chains: [], exact: true, primaryTop: top };
  }

  const reqTotal = reqPairLens.reduce((s, x) => s + x, 0);
  const { counts, total: availPairs } = pairCountsArray(cards, level, trumpSuit);
  const totalPairs = Math.min(availPairs, reqTotal);
  const tractorSlots = reqPairLens.filter((x) => x >= 2); // 降序

  if (!tractorSlots.length) {
    let top = -1;
    for (let r = 15; r >= 0; r--) {
      if (counts[r] > 0) { top = r; break; }
    }
    return { totalPairs, chains: [], exact: totalPairs === reqTotal, primaryTop: top };
  }

  // 快速路径：单个拖拉机需求 [L]
  const maxSlot = tractorSlots[0];
  let bestChains = [];
  let bestPrimaryTop = -1;
  const slots = tractorSlots.slice();
  const chosen = [];

  function dfs(maxLenAllowed, minStartForSameLen, primaryTopSoFar) {
    // 尝试再放一个长度 >= 2 的连续段到某个剩余容量 >= len 的槽位
    let extended = false;
    let curMaxCap = 0;
    for (let i = 0; i < slots.length; i++) if (slots[i] > curMaxCap) curMaxCap = slots[i];
    const upper = Math.min(maxLenAllowed, curMaxCap);

    for (let len = upper; len >= 2; len--) {
      // 找一个能容纳 len 的最小合适槽位（去重）
      let slotIdx = -1;
      for (let i = 0; i < slots.length; i++) {
        if (slots[i] >= len && (slotIdx === -1 || slots[i] < slots[slotIdx])) {
          slotIdx = i;
        }
      }
      if (slotIdx === -1) continue;

      const startLimit = len === maxLenAllowed ? minStartForSameLen : 16 - len;
      for (let s = Math.min(16 - len, startLimit); s >= 0; s--) {
        let ok = true;
        for (let k = 0; k < len; k++) {
          if (counts[s + k] <= 0) { ok = false; break; }
        }
        if (!ok) continue;
        extended = true;
        for (let k = 0; k < len; k++) counts[s + k]--;
        slots[slotIdx] -= len;
        chosen.push(len);
        const nextPrimary = len === maxSlot ? Math.max(primaryTopSoFar, s + len - 1) : primaryTopSoFar;
        dfs(len, s, nextPrimary);
        chosen.pop();
        slots[slotIdx] += len;
        for (let k = 0; k < len; k++) counts[s + k]++;
        // 若当前是单槽且已找到最高点的完整匹配，无需继续搜更低的
        if (tractorSlots.length === 1 && len === maxSlot) break;
      }
      if (tractorSlots.length === 1 && bestChains[0] === maxSlot) break;
    }

    if (!extended || chosen.length) {
      const cmp = compareChains(chosen, bestChains);
      if (cmp > 0) {
        bestChains = chosen.slice();
        bestPrimaryTop = primaryTopSoFar;
      } else if (cmp === 0 && primaryTopSoFar > bestPrimaryTop) {
        bestPrimaryTop = primaryTopSoFar;
      }
    }
  }

  dfs(maxSlot, 15, -1);
  const exact = totalPairs === reqTotal && compareChains(bestChains, tractorSlots) === 0;
  return { totalPairs, chains: bestChains, exact, primaryTop: bestPrimaryTop };
}

/**
 * 校验跟牌是否合法，返回 { ok, reason }
 */
export function validateFollow(hand, chosen, leadSpec, level, trumpSuit) {
  if (!chosen || chosen.length !== leadSpec.total) {
    return { ok: false, reason: `请出 ${leadSpec.total} 张牌` };
  }
  const handIds = new Set(hand.map((c) => c.id));
  const seen = new Set();
  for (const c of chosen) {
    if (!handIds.has(c.id) || seen.has(c.id)) return { ok: false, reason: '所选牌无效' };
    seen.add(c.id);
  }

  const S = leadSpec.suit;
  const suitName = SUIT_NAME[S] || '该门';
  const handSuit = hand.filter((c) => effectiveSuit(c, level, trumpSuit) === S);
  const chosenSuit = chosen.filter((c) => effectiveSuit(c, level, trumpSuit) === S);

  if (handSuit.length <= leadSpec.total) {
    if (chosenSuit.length < handSuit.length) {
      return { ok: false, reason: `请先出完手中的${suitName}（还剩 ${handSuit.length} 张）` };
    }
    return { ok: true, reason: '' };
  }

  if (chosenSuit.length < leadSpec.total) {
    return { ok: false, reason: `必须跟出${suitName}` };
  }

  if (leadSpec.pairLens.length > 0) {
    const reqProf = computeMatchProfile(handSuit, leadSpec.pairLens, level, trumpSuit);
    const gotProf = computeMatchProfile(chosenSuit, leadSpec.pairLens, level, trumpSuit);
    if (gotProf.totalPairs < reqProf.totalPairs) {
      return { ok: false, reason: `本门还有对子，必须优先跟对子（需出 ${reqProf.totalPairs} 对）` };
    }
    if (compareChains(gotProf.chains, reqProf.chains) < 0) {
      return { ok: false, reason: `本门还有${reqProf.chains[0]}连拖拉机，必须优先跟连对` };
    }
  }
  return { ok: true, reason: '' };
}

/**
 * 校验某家手牌是否能管住首出甩牌中的某个单元
 */
export function canHandBeatUnit(hand, suit, unit, level, trumpSuit) {
  const same = hand.filter((c) => effectiveSuit(c, level, trumpSuit) === suit);
  if (unit.len === 0) {
    return same.some((c) => orderRank(c, level, trumpSuit) > unit.topRank);
  }
  const { counts } = pairCountsArray(same, level, trumpSuit);
  const len = unit.len;
  for (let top = unit.topRank + 1; top <= 15; top++) {
    const start = top - len + 1;
    if (start < 0) continue;
    let ok = true;
    for (let k = 0; k < len; k++) {
      if (counts[start + k] <= 0) { ok = false; break; }
    }
    if (ok) return true;
  }
  return false;
}

/**
 * 校验首出（含甩牌判定）。
 * 若甩牌失败，返回 { ok: true, failedThrow: true, actualCards, spec, beatenUnit, message }
 */
export function resolveLead(leaderSeat, chosen, allHands, level, trumpSuit) {
  if (!chosen || !chosen.length) return { ok: false, reason: '请选择要出的牌' };
  const spec = decomposeSameSuit(chosen, level, trumpSuit);
  if (!spec) return { ok: false, reason: '首出必须为同一门花色（主牌与副牌不能混出）' };

  if (spec.kind !== 'throw') {
    return { ok: true, failedThrow: false, actualCards: chosen.slice(), spec };
  }

  // 检查其余三家（含对家）是否能管住任意一个单元
  const beaten = [];
  for (const u of spec.units) {
    for (let s = 0; s < 4; s++) {
      if (s === leaderSeat) continue;
      if (canHandBeatUnit(allHands[s], spec.suit, u, level, trumpSuit)) {
        beaten.push(u);
        break;
      }
    }
  }

  if (!beaten.length) {
    return { ok: true, failedThrow: false, actualCards: chosen.slice(), spec };
  }

  // 甩牌失败：强制改出被管住单元中最小的一组（先按张数少，再按点数小）
  beaten.sort((a, b) => a.count - b.count || a.topRank - b.topRank);
  const forced = beaten[0];
  const actualCards = forced.cards.slice();
  const actualSpec = decomposeSameSuit(actualCards, level, trumpSuit);
  const desc = actualCards.map(formatCardShort).join('');
  return {
    ok: true,
    failedThrow: true,
    actualCards,
    spec: actualSpec,
    beatenUnit: forced,
    message: `甩牌失败！强制改出 ${desc}`,
  };
}

/**
 * 评估一轮中某次跟牌相对于首出的有效战斗力
 * 返回 { valid, isKill, primaryTop }
 */
export function evaluatePlayAgainstLead(cards, leadSpec, level, trumpSuit) {
  const firstSuit = effectiveSuit(cards[0], level, trumpSuit);
  for (let i = 1; i < cards.length; i++) {
    if (effectiveSuit(cards[i], level, trumpSuit) !== firstSuit) {
      return { valid: false, isKill: false, primaryTop: -1 };
    }
  }
  const isSame = firstSuit === leadSpec.suit;
  const isKill = leadSpec.suit !== 'T' && firstSuit === 'T';
  if (!isSame && !isKill) return { valid: false, isKill: false, primaryTop: -1 };

  const prof = computeMatchProfile(cards, leadSpec.pairLens, level, trumpSuit);
  if (!prof.exact) return { valid: false, isKill: false, primaryTop: -1 };
  return { valid: true, isKill, primaryTop: prof.primaryTop };
}

/**
 * 判断一轮（1..4 手，按出牌先后排列）的当前赢家
 * plays: [{ seat, cards }]
 */
export function determineTrickWinner(plays, leadSpec, level, trumpSuit) {
  let winIdx = 0;
  let winEval = evaluatePlayAgainstLead(plays[0].cards, leadSpec, level, trumpSuit);
  const tags = [null]; // 每手附加标签：'kill' | 'overkill' | null

  for (let i = 1; i < plays.length; i++) {
    const ev = evaluatePlayAgainstLead(plays[i].cards, leadSpec, level, trumpSuit);
    let beats = false;
    let tag = null;
    if (ev.valid) {
      if (ev.isKill && !winEval.isKill) {
        beats = true;
        tag = 'kill';
      } else if (ev.isKill === winEval.isKill && ev.primaryTop > winEval.primaryTop) {
        beats = true;
        if (ev.isKill) tag = 'overkill';
      }
    }
    tags.push(tag);
    if (beats) {
      winIdx = i;
      winEval = ev;
    }
  }
  return { winnerSeat: plays[winIdx].seat, winIdx, winEval, tags };
}

// ---------------- 亮主 / 反主 / 翻底 ----------------

export function bidStrength(suit, count, jokerRank = 0) {
  if (suit === 'NT') return jokerRank === 16 ? 40 : 30;
  if (count === 1) return 10;
  return 20 + (BID_SUIT_ORDER[suit] || 0);
}

export function formatBidLabel(bid, level) {
  if (!bid) return '未亮主';
  if (bid.suit === 'NT') return bid.jokerRank === 16 ? '双大王·无主' : '双小王·无主';
  const sym = SUIT_SYMBOL[bid.suit];
  const r = rankLabel(level);
  return bid.count === 2 ? `${sym}${r}${r}` : `${sym}${r}`;
}

export function getValidBids(hand, seat, level, currentBid) {
  const bids = [];
  const lvlBySuit = { C: [], D: [], H: [], S: [] };
  const smallJ = [];
  const bigJ = [];
  for (const c of hand) {
    if (c.rank === 15) smallJ.push(c);
    else if (c.rank === 16) bigJ.push(c);
    else if (c.rank === level) lvlBySuit[c.suit].push(c);
  }

  const curStr = currentBid ? currentBid.strength : 0;
  const isSelf = currentBid && currentBid.seat === seat;

  if (!currentBid) {
    for (const s of ['C', 'D', 'H', 'S']) {
      if (lvlBySuit[s].length >= 1) {
        bids.push({ seat, suit: s, count: 1, cards: [lvlBySuit[s][0]], strength: bidStrength(s, 1), action: '亮主' });
      }
      if (lvlBySuit[s].length >= 2) {
        bids.push({ seat, suit: s, count: 2, cards: lvlBySuit[s].slice(0, 2), strength: bidStrength(s, 2), action: '对亮' });
      }
    }
    if (smallJ.length === 2) {
      bids.push({ seat, suit: 'NT', count: 2, jokerRank: 15, cards: smallJ.slice(), strength: 30, action: '亮无主' });
    }
    if (bigJ.length === 2) {
      bids.push({ seat, suit: 'NT', count: 2, jokerRank: 16, cards: bigJ.slice(), strength: 40, action: '亮无主' });
    }
    return bids;
  }

  if (isSelf) {
    // 自己亮了单张时可补同色对子加固（自保）
    if (currentBid.count === 1 && currentBid.suit !== 'NT' && lvlBySuit[currentBid.suit].length === 2) {
      const s = currentBid.suit;
      bids.push({ seat, suit: s, count: 2, cards: lvlBySuit[s].slice(0, 2), strength: bidStrength(s, 2), action: '加固', isReinforce: true });
    }
    if (smallJ.length === 2 && 30 > curStr) {
      bids.push({ seat, suit: 'NT', count: 2, jokerRank: 15, cards: smallJ.slice(), strength: 30, action: '改无主' });
    }
    if (bigJ.length === 2 && 40 > curStr) {
      bids.push({ seat, suit: 'NT', count: 2, jokerRank: 16, cards: bigJ.slice(), strength: 40, action: '改无主' });
    }
    return bids;
  }

  // 他家反主：必须用对子且强度严格高于当前
  for (const s of ['C', 'D', 'H', 'S']) {
    if (lvlBySuit[s].length === 2) {
      const str = bidStrength(s, 2);
      if (str > curStr) {
        bids.push({ seat, suit: s, count: 2, cards: lvlBySuit[s].slice(0, 2), strength: str, action: '反主' });
      }
    }
  }
  if (smallJ.length === 2 && 30 > curStr) {
    bids.push({ seat, suit: 'NT', count: 2, jokerRank: 15, cards: smallJ.slice(), strength: 30, action: '反无主' });
  }
  if (bigJ.length === 2 && 40 > curStr) {
    bids.push({ seat, suit: 'NT', count: 2, jokerRank: 16, cards: bigJ.slice(), strength: 40, action: '反无主' });
  }
  return bids;
}

export function determineTrumpFromBottom(bottom, level) {
  for (const c of bottom) {
    if (c.rank === level) return { suit: c.suit, card: c, reason: `翻底见级牌 ${formatCardShort(c)}` };
  }
  let best = bottom[0];
  for (let i = 1; i < bottom.length; i++) {
    if (bottom[i].rank > best.rank) best = bottom[i];
  }
  if (best.suit === 'J') {
    return { suit: 'NT', card: best, reason: `翻底最大为 ${formatCardShort(best)}，打无主` };
  }
  return { suit: best.suit, card: best, reason: `翻底无级牌，取最大 ${formatCardShort(best)}` };
}

// ---------------- 抠底与升级结算 ----------------

export function kouDiMultiplier(leadSpec, mode = 'standard') {
  const maxLen = leadSpec.pairLens.length ? leadSpec.pairLens[0] : 0;
  if (maxLen === 0) return 2;
  if (mode === 'mild') return maxLen === 1 ? 4 : 2 * (maxLen + 1);
  return Math.pow(2, maxLen + 1); // 对4, 2连对8, 3连对16...
}

function getMustPlaySet(mode) {
  if (mode === 'none') return new Set();
  if (mode === '510KA') return new Set([5, 10, 13, 14]);
  if (mode === '2510JKA') return new Set([2, 5, 10, 11, 13, 14]);
  return new Set([14]); // 默认仅 A 必打
}

export function advanceLevel(curLevel, delta, mustPlayMode, isDealerTeam) {
  if (delta <= 0) return { level: curLevel, matchWon: false, cappedAt: null };
  const must = getMustPlaySet(mustPlayMode);
  if (curLevel === 14) {
    // 经典规则：必须己方坐庄打过 A 才算整场通关（除非关闭必打级）
    if (isDealerTeam || mustPlayMode === 'none') {
      return { level: 14, matchWon: true, cappedAt: null };
    }
    return { level: 14, matchWon: false, cappedAt: 14 };
  }
  let lv = curLevel;
  for (let i = 0; i < delta; i++) {
    lv += 1;
    if (lv >= 14) {
      if (mustPlayMode === 'none' && i < delta - 1) {
        return { level: 14, matchWon: true, cappedAt: null };
      }
      return { level: 14, matchWon: false, cappedAt: i < delta - 1 ? 14 : null };
    }
    if (must.has(lv) && i < delta - 1) {
      return { level: lv, matchWon: false, cappedAt: lv };
    }
  }
  return { level: lv, matchWon: false, cappedAt: null };
}

export function computeRoundOutcome({
  dealerSeat,
  levels, // [team0Level, team1Level]
  defenderPoints, // 已含甩牌罚分调整前的抓分或已含调整后的总抓分
  penaltyDelta = 0, // 对闲家总分的罚分增减（庄家甩错+10，闲家甩错-10）
  bottom,
  lastWinnerSeat,
  lastLeadSpec,
  kouDiMode = 'standard',
  mustPlayMode = 'A',
}) {
  const dealerTeam = teamOf(dealerSeat);
  const defTeam = 1 - dealerTeam;
  const bottomRaw = sumPoints(bottom);
  const isKouDi = teamOf(lastWinnerSeat) === defTeam;
  const mult = isKouDi ? kouDiMultiplier(lastLeadSpec, kouDiMode) : 0;
  const kouDiBonus = isKouDi ? bottomRaw * mult : 0;
  const totalDefPoints = Math.max(0, defenderPoints + penaltyDelta + kouDiBonus);

  let winnerTeam;
  let delta = 0;
  let title = '';
  let nextDealer;
  let daGuang = false;

  if (totalDefPoints === 0) {
    winnerTeam = dealerTeam;
    delta = 3;
    title = '大光！庄家连升 3 级';
    nextDealer = partnerOf(dealerSeat);
    daGuang = true;
  } else if (totalDefPoints < 40) {
    winnerTeam = dealerTeam;
    delta = 2;
    title = '小光！庄家连升 2 级';
    nextDealer = partnerOf(dealerSeat);
  } else if (totalDefPoints < 80) {
    winnerTeam = dealerTeam;
    delta = 1;
    title = '保庄成功！庄家升 1 级';
    nextDealer = partnerOf(dealerSeat);
  } else {
    winnerTeam = defTeam;
    delta = Math.floor((totalDefPoints - 80) / 40);
    nextDealer = nextSeat(dealerSeat);
    if (delta === 0) title = '破 80 分！闲家上台';
    else title = `大胜！闲家上台并升 ${delta} 级`;
  }

  const nextLevels = levels.slice();
  const adv = advanceLevel(levels[winnerTeam], delta, mustPlayMode, winnerTeam === dealerTeam);
  nextLevels[winnerTeam] = adv.level;

  return {
    dealerTeam,
    defTeam,
    winnerTeam,
    defenderPoints,
    penaltyDelta,
    bottomRaw,
    isKouDi,
    kouDiMult: mult,
    kouDiBonus,
    totalDefPoints,
    rawDelta: delta,
    prevLevels: levels.slice(),
    nextLevels,
    nextDealer,
    matchWon: adv.matchWon,
    matchWinnerTeam: adv.matchWon ? winnerTeam : null,
    cappedAt: adv.cappedAt,
    daGuang,
    title,
  };
}

// ---------------- 合法跟牌候选生成器（供 AI 与提示使用） ----------------

function comboSig(cards) {
  return cards.map(pairKey).sort().join('|');
}

function pickK(arr, k, limit = 40) {
  const res = [];
  const cur = [];
  function rec(idx) {
    if (res.length >= limit) return;
    if (cur.length === k) { res.push(cur.slice()); return; }
    if (arr.length - idx < k - cur.length) return;
    for (let i = idx; i < arr.length; i++) {
      cur.push(arr[i]);
      rec(i + 1);
      cur.pop();
      if (res.length >= limit) return;
    }
  }
  rec(0);
  return res;
}

/**
 * 从同门牌中提取所有满足 (reqChains, reqTotalPairs) 的对子集合（每个元素是 card[]）
 */
function findPairSelections(suitCards, reqChains, reqTotalPairs, level, trumpSuit, limit = 36) {
  if (reqTotalPairs === 0) return [[]];
  const { pairs } = extractPairsAndSingles(suitCards, level, trumpSuit);
  const byRank = new Map();
  for (const p of pairs) {
    let arr = byRank.get(p.rank);
    if (!arr) { arr = []; byRank.set(p.rank, arr); }
    arr.push(p);
  }

  const results = [];
  const seen = new Set();
  const usedPairs = new Set();
  const chosenPairs = [];

  function finishSingles(need) {
    if (results.length >= limit) return;
    const rem = pairs.filter((p) => !usedPairs.has(p));
    if (need === 0) {
      const cards = [];
      for (const p of chosenPairs) cards.push(p.cards[0], p.cards[1]);
      const sig = comboSig(cards);
      if (!seen.has(sig)) { seen.add(sig); results.push(cards); }
      return;
    }
    // 优先尝试低点、高点、以及含分对子
    const ordered = rem.slice();
    const picks = pickK(ordered, need, Math.max(8, limit - results.length));
    for (const pk of picks) {
      const cards = [];
      for (const p of chosenPairs) cards.push(p.cards[0], p.cards[1]);
      for (const p of pk) cards.push(p.cards[0], p.cards[1]);
      const sig = comboSig(cards);
      if (!seen.has(sig)) { seen.add(sig); results.push(cards); }
      if (results.length >= limit) break;
    }
    // 补充最大几对（确保抢大牌候选不被截断）
    if (ordered.length > need && results.length < limit + 6) {
      const hi = ordered.slice(ordered.length - need);
      const cards = [];
      for (const p of chosenPairs) cards.push(p.cards[0], p.cards[1]);
      for (const p of hi) cards.push(p.cards[0], p.cards[1]);
      const sig = comboSig(cards);
      if (!seen.has(sig)) { seen.add(sig); results.push(cards); }
    }
  }

  function placeChain(ci) {
    if (results.length >= limit) return;
    if (ci >= reqChains.length) {
      const usedCount = chosenPairs.length;
      finishSingles(reqTotalPairs - usedCount);
      return;
    }
    const len = reqChains[ci];
    for (let s = 0; s <= 16 - len; s++) {
      // 检查每个 rank 是否有未用对子
      const opts = [];
      let ok = true;
      for (let k = 0; k < len; k++) {
        const avail = (byRank.get(s + k) || []).filter((p) => !usedPairs.has(p));
        if (!avail.length) { ok = false; break; }
        opts.push(avail[0]); // 同 rank 副级牌取第一可用对，避免冗余爆炸
      }
      if (!ok) continue;
      for (const p of opts) { usedPairs.add(p); chosenPairs.push(p); }
      placeChain(ci + 1);
      for (const p of opts) { usedPairs.delete(p); chosenPairs.pop(); }
      if (results.length >= limit) break;
    }
  }

  placeChain(0);
  return results;
}

/**
 * 从候选池中挑选 k 张补牌（生成：最小非分、最大分牌、最小任意、最大任意、短门优先等代表性组合）
 */
function pickFillerCombos(pool, k, level, trumpSuit, suitCounts, keepPairs = true) {
  if (k === 0) return [[]];
  if (pool.length <= k) return [pool.slice()];

  const { pairs } = extractPairsAndSingles(pool, level, trumpSuit);
  const pairIds = new Set();
  for (const p of pairs) { pairIds.add(p.cards[0].id); pairIds.add(p.cards[1].id); }

  const out = [];
  const seen = new Set();
  const add = (list) => {
    if (list.length !== k) return;
    const sig = comboSig(list);
    if (!seen.has(sig)) { seen.add(sig); out.push(list); }
  };

  const val = (c) => {
    const es = effectiveSuit(c, level, trumpSuit);
    const r = orderRank(c, level, trumpSuit);
    return (es === 'T' ? 40 : 0) + r;
  };
  const pairPen = (c) => (keepPairs && pairIds.has(c.id) ? 14 : 0);

  // 1. 最小无分废牌（尽量不拆对、不垫主）
  const lowNoPt = pool.slice().sort((a, b) =>
    (cardPoints(a) * 4 + val(a) + pairPen(a)) - (cardPoints(b) * 4 + val(b) + pairPen(b))
  );
  add(lowNoPt.slice(0, k));

  // 2. 造绝门优先：优先垫最短非主花色的小无分牌
  const shortFirst = pool.slice().sort((a, b) => {
    const ea = effectiveSuit(a, level, trumpSuit);
    const eb = effectiveSuit(b, level, trumpSuit);
    const sa = ea === 'T' ? 99 : (suitCounts[ea] || 9);
    const sb = eb === 'T' ? 99 : (suitCounts[eb] || 9);
    const wa = sa * 5 + cardPoints(a) * 4 + orderRank(a, level, trumpSuit) + pairPen(a);
    const wb = sb * 5 + cardPoints(b) * 4 + orderRank(b, level, trumpSuit) + pairPen(b);
    return wa - wb;
  });
  add(shortFirst.slice(0, k));

  // 3. 倾倒最大分牌（给对家送分：优先副牌 10/K/5，其次主牌分）
  const dumpPts = pool.slice().sort((a, b) => {
    const pa = cardPoints(a);
    const pb = cardPoints(b);
    if (pa !== pb) return pb - pa;
    const ea = effectiveSuit(a, level, trumpSuit) === 'T' ? 1 : 0;
    const eb = effectiveSuit(b, level, trumpSuit) === 'T' ? 1 : 0;
    if (ea !== eb) return ea - eb;
    return (pairPen(a) + orderRank(a, level, trumpSuit)) - (pairPen(b) + orderRank(b, level, trumpSuit));
  });
  add(dumpPts.slice(0, k));

  // 4. 送分但尽量保留对子
  const dumpPtsKeepPair = pool.slice().sort((a, b) => {
    const wa = cardPoints(a) * 3 - pairPen(a) - (effectiveSuit(a, level, trumpSuit) === 'T' ? 18 : 0);
    const wb = cardPoints(b) * 3 - pairPen(b) - (effectiveSuit(b, level, trumpSuit) === 'T' ? 18 : 0);
    return wb - wa;
  });
  add(dumpPtsKeepPair.slice(0, k));

  // 5. 纯最小牌 / 纯最大牌（用于单门跟牌抢大）
  const byAsc = pool.slice().sort((a, b) => val(a) - val(b));
  add(byAsc.slice(0, k));
  add(byAsc.slice(byAsc.length - k));

  // 6. 若 k === 1，补充每个不同 pairKey 的单张（最多 18 张）
  if (k === 1) {
    for (const c of lowNoPt) {
      add([c]);
      if (out.length >= 20) break;
    }
    for (const c of byAsc.slice().reverse()) {
      add([c]);
      if (out.length >= 24) break;
    }
  } else if (k === 2 && pool.length <= 8) {
    for (const pk of pickK(lowNoPt, 2, 16)) add(pk);
  }

  return out;
}

/**
 * 生成某手牌面对 leadSpec 的高质量去重合法跟牌集合（全部 100% 合法）
 */
export function generateLegalFollows(hand, leadSpec, level, trumpSuit) {
  const N = leadSpec.total;
  const S = leadSpec.suit;
  if (hand.length <= N) return [hand.slice()];

  const suitCounts = { T: 0, S: 0, H: 0, C: 0, D: 0 };
  const handSuit = [];
  const other = [];
  for (const c of hand) {
    const es = effectiveSuit(c, level, trumpSuit);
    suitCounts[es]++;
    if (es === S) handSuit.push(c);
    else other.push(c);
  }

  const out = [];
  const seen = new Set();
  const push = (cards) => {
    if (cards.length !== N) return;
    const sig = comboSig(cards);
    if (!seen.has(sig)) {
      seen.add(sig);
      out.push(cards);
    }
  };

  // 情况 A：本门不足或恰好等于 N
  if (handSuit.length === N) return [handSuit.slice()];
  if (handSuit.length < N) {
    const need = N - handSuit.length;
    // 若本门完全断门且首出为副牌，先生成所有可行的主牌毙牌组合！
    if (handSuit.length === 0 && S !== 'T') {
      const trumps = other.filter((c) => effectiveSuit(c, level, trumpSuit) === 'T');
      if (trumps.length >= N) {
        const reqTotal = leadSpec.pairLens.reduce((s, x) => s + x, 0);
        const reqChains = leadSpec.pairLens.filter((x) => x >= 2);
        const prof = computeMatchProfile(trumps, leadSpec.pairLens, level, trumpSuit);
        if (prof.exact) {
          const pairSels = findPairSelections(trumps, reqChains, reqTotal, level, trumpSuit, 24);
          for (const ps of pairSels) {
            const used = new Set(ps.map((c) => c.id));
            const remT = trumps.filter((c) => !used.has(c.id));
            const remNeed = N - ps.length;
            const fillers = pickFillerCombos(remT, remNeed, level, trumpSuit, suitCounts, true);
            for (const fl of fillers) push([...ps, ...fl]);
          }
        }
      }
    }
    // 再生成各种垫牌组合（低废牌、造绝门、送分等）
    const fillers = pickFillerCombos(other, need, level, trumpSuit, suitCounts, true);
    for (const fl of fillers) push([...handSuit, ...fl]);
    return out;
  }

  // 情况 B：本门足够（必须全出本门，且满足最优结构匹配）
  if (leadSpec.pairLens.length === 0) {
    if (N === 1) {
      for (const c of handSuit) push([c]);
      return out;
    }
    const fillers = pickFillerCombos(handSuit, N, level, trumpSuit, suitCounts, true);
    for (const fl of fillers) push(fl);
    return out;
  }

  const reqProf = computeMatchProfile(handSuit, leadSpec.pairLens, level, trumpSuit);
  const pairSels = findPairSelections(handSuit, reqProf.chains, reqProf.totalPairs, level, trumpSuit, 32);
  for (const ps of pairSels) {
    const used = new Set(ps.map((c) => c.id));
    const rem = handSuit.filter((c) => !used.has(c.id));
    const remNeed = N - ps.length;
    if (remNeed === 0) {
      push(ps);
    } else {
      const fillers = pickFillerCombos(rem, remNeed, level, trumpSuit, suitCounts, true);
      for (const fl of fillers) push([...ps, ...fl]);
    }
  }
  return out;
}

/**
 * 保证快速返回一个合法默认跟牌（兜底/提示用）
 */
export function getAnyLegalFollow(hand, leadSpec, level, trumpSuit) {
  const list = generateLegalFollows(hand, leadSpec, level, trumpSuit);
  return list[0] || hand.slice(0, leadSpec.total);
}
