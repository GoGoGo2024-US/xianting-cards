// 闲庭纸牌 — 升级（两副牌 80 分）5 档 AI 引擎
// 严格公平：所有决策仅接收该座位可见的公开信息 view，绝不偷看他人暗牌。
// 宗师/炼狱级采用：精确记牌信念模型 + 档位非线性效用 + 约束采样蒙特卡洛前瞻（残局直算抠底）。

import { cardPoints } from './cards.js';
import {
  SUITS,
  teamOf,
  partnerOf,
  nextSeat,
  createDoubleDeck,
  pairKey,
  effectiveSuit,
  orderRank,
  maxOrderRank,
  sumPoints,
  extractPairsAndSingles,
  decomposeSameSuit,
  computeMatchProfile,
  evaluatePlayAgainstLead,
  determineTrickWinner,
  resolveLead,
  getValidBids,
  generateLegalFollows,
  kouDiMultiplier,
} from './shengji-rules.js';

export const SJ_DIFFICULTIES = [
  {
    id: 'easy',
    name: '简单',
    badge: '休闲',
    oppTier: 'easy',
    partnerTier: 'normal',
    allowCounter: true,
    allowHint: true,
    allowAutoBury: true,
    desc: '对手随性休闲，对家稳健；开放记牌器、出牌提示与推荐埋底',
  },
  {
    id: 'normal',
    name: '普通',
    badge: '进阶',
    oppTier: 'normal',
    partnerTier: 'normal',
    allowCounter: true,
    allowHint: true,
    allowAutoBury: true,
    desc: '对手懂送分抢分、基本毙牌与短门埋底；开放全部辅助',
  },
  {
    id: 'hard',
    name: '困难',
    badge: '高手',
    oppTier: 'hard',
    partnerTier: 'hard',
    allowCounter: true,
    allowHint: true,
    allowAutoBury: true,
    desc: '对手精确记牌、断门推断、吊主、安全甩牌与算抠底；对家同为高手',
  },
  {
    id: 'master',
    name: '宗师',
    badge: '极难·公平',
    oppTier: 'master',
    partnerTier: 'hard',
    allowCounter: false,
    allowHint: false,
    allowAutoBury: false,
    desc: '不看暗牌！对手启用信念采样前瞻与 80 分生死档位算分；关闭记牌器与提示',
  },
  {
    id: 'hell',
    name: '炼狱',
    badge: '绝境·公平',
    oppTier: 'hell',
    partnerTier: 'normal',
    allowCounter: false,
    allowHint: false,
    allowAutoBury: false,
    desc: '不看暗牌！双对手深层推演+残局直算抠底，对家仅普通水平，需你独挑大梁',
  },
];

export function getSjDiff(id) {
  return SJ_DIFFICULTIES.find((d) => d.id === id) || SJ_DIFFICULTIES[1];
}

const FULL_DECK = createDoubleDeck();
const ALL_EFF_SUITS = ['T', 'S', 'H', 'C', 'D'];

/** 闲家总分的非线性升级效用（单位：约等于“级数”，庄家方取负） */
export function defenderUtility(pts) {
  const p = Math.max(0, pts);
  if (p === 0) return -3.1;
  if (p < 40) return -2.0 + (p / 40) * 0.28;
  if (p < 80) return -1.0 + ((p - 40) / 40) * 0.36;
  const extra = Math.floor((p - 80) / 40);
  const rem = (p - 80) % 40;
  return 0.9 + extra * 1.0 + (rem / 40) * 0.3;
}

const SMOOTH_Z = [-1.6, -0.8, 0, 0.8, 1.6];
const SMOOTH_W = [0.08, 0.24, 0.36, 0.24, 0.08];
function smoothDefenderUtility(meanPts, sigma, minPts = 0) {
  if (sigma <= 1) return defenderUtility(meanPts);
  let acc = 0;
  for (let i = 0; i < 5; i++) {
    acc += SMOOTH_W[i] * defenderUtility(Math.max(minPts, meanPts + SMOOTH_Z[i] * sigma));
  }
  return acc;
}

/** 评估当前局面下每 1 分的边际重要度（越靠近 5/40/80/120/160 阈值越高） */
function pointUrgency(curDefPts, remPts, trickPts) {
  const thresholds = [5, 40, 80, 120, 160, 200];
  let mult = 1.0;
  const next = curDefPts + Math.max(5, trickPts);
  for (const th of thresholds) {
    if (curDefPts < th && next >= th) {
      mult = Math.max(mult, th === 80 ? 2.15 : th === 5 ? 1.85 : 1.55);
    } else if (curDefPts < th && th - curDefPts <= 15 && remPts >= th - curDefPts) {
      mult = Math.max(mult, th === 80 ? 1.65 : 1.3);
    }
  }
  // 残局若大局已定（离下一档差太远且剩分很少），略降分值权重、更重保底/抠底
  if (remPts <= 25 && curDefPts >= 80 && curDefPts + remPts < 115) mult = 0.75;
  return mult;
}

// ---------------- 公开信息记牌与信念模型 ----------------

export function buildBelief(view) {
  const { seat, hand, level, trumpSuit, dealerSeat, trickHistory = [], currentTrick, bidHistory = [], knownBottom } = view;
  const knownIds = new Set();
  for (const c of hand) knownIds.add(c.id);
  if (knownBottom) for (const c of knownBottom) knownIds.add(c.id);

  const voidSuits = [new Set(), new Set(), new Set(), new Set()];
  const noPair = [new Set(), new Set(), new Set(), new Set()];
  const noTractor = [new Set(), new Set(), new Set(), new Set()];
  const playedBySeat = [new Map(), new Map(), new Map(), new Map()]; // seat -> pairKey -> count
  const playedCountBySuit = { T: 0, S: 0, H: 0, C: 0, D: 0 };
  const partnerLed = { T: 0, S: 0, H: 0, C: 0, D: 0 };
  const partner = partnerOf(seat);

  const observeTrick = (tr) => {
    if (!tr || !tr.plays || !tr.plays.length) return;
    const spec = tr.leadSpec;
    const S = spec.suit;
    if (tr.plays[0].seat === partner) partnerLed[S] = (partnerLed[S] || 0) + 1;
    const reqTotal = spec.pairLens.reduce((a, b) => a + b, 0);
    const reqMaxLen = spec.pairLens.length ? spec.pairLens[0] : 0;

    for (let i = 0; i < tr.plays.length; i++) {
      const { seat: ps, cards } = tr.plays[i];
      let sameCnt = 0;
      for (const c of cards) {
        knownIds.add(c.id);
        const es = effectiveSuit(c, level, trumpSuit);
        playedCountBySuit[es]++;
        if (es === S) sameCnt++;
        const k = pairKey(c);
        playedBySeat[ps].set(k, (playedBySeat[ps].get(k) || 0) + 1);
      }
      if (i > 0) {
        if (sameCnt < cards.length) {
          voidSuits[ps].add(S);
          noPair[ps].add(S);
          noTractor[ps].add(S);
        } else if (reqTotal > 0) {
          const prof = computeMatchProfile(cards, spec.pairLens, level, trumpSuit);
          if (prof.totalPairs < reqTotal) {
            // 全跟了本门但凑不够所需对子数 → 此门已无剩余对子！
            noPair[ps].add(S);
            noTractor[ps].add(S);
          } else if (reqMaxLen >= 2 && (prof.chains[0] || 0) < reqMaxLen) {
            if (reqMaxLen === 2) noTractor[ps].add(S);
          }
        }
      }
    }
  };

  for (const tr of trickHistory) observeTrick(tr);
  if (currentTrick && currentTrick.plays?.length) observeTrick(currentTrick);

  // 统计未知牌池（仅基于自己手牌、已出牌、以及庄家自己埋的底牌）
  const unseen = [];
  const unseenBySuit = { T: [], S: [], H: [], C: [], D: [] };
  const unseenKeyCount = new Map();
  const unseenRankCount = {
    T: new Int8Array(16),
    S: new Int8Array(16),
    H: new Int8Array(16),
    C: new Int8Array(16),
    D: new Int8Array(16),
  };
  let unseenPoints = 0;

  for (const c of FULL_DECK) {
    if (knownIds.has(c.id)) continue;
    unseen.push(c);
    const es = effectiveSuit(c, level, trumpSuit);
    const r = orderRank(c, level, trumpSuit);
    unseenBySuit[es].push(c);
    unseenRankCount[es][r]++;
    const k = pairKey(c);
    unseenKeyCount.set(k, (unseenKeyCount.get(k) || 0) + 1);
    unseenPoints += cardPoints(c);
  }

  // 每个 (suit, rank) 在未知牌池中可能存在的完整对子个数（仅当某 pairKey 还剩 2 张时！）
  const unseenPairRanks = {
    T: new Int8Array(16),
    S: new Int8Array(16),
    H: new Int8Array(16),
    C: new Int8Array(16),
    D: new Int8Array(16),
  };
  const checkedKeys = new Set();
  for (const c of unseen) {
    const k = pairKey(c);
    if (checkedKeys.has(k)) continue;
    checkedKeys.add(k);
    if (unseenKeyCount.get(k) === 2) {
      const es = effectiveSuit(c, level, trumpSuit);
      unseenPairRanks[es][orderRank(c, level, trumpSuit)]++;
    }
  }

  // 亮主/反主暴露的必持牌（按每个座位最后一次亮主取最大）
  const mustHold = [new Map(), new Map(), new Map(), new Map()];
  for (const b of bidHistory) {
    if (!b || b.seat === seat || !b.cards) continue;
    const cnt = new Map();
    for (const c of b.cards) {
      const k = pairKey(c);
      cnt.set(k, (cnt.get(k) || 0) + 1);
    }
    for (const [k, n] of cnt.entries()) {
      const prev = mustHold[b.seat].get(k) || 0;
      if (n > prev) mustHold[b.seat].set(k, n);
    }
  }
  for (let s = 0; s < 4; s++) {
    for (const [k, n] of Array.from(mustHold[s].entries())) {
      const rem = Math.min(n - (playedBySeat[s].get(k) || 0), unseenKeyCount.get(k) || 0);
      if (rem > 0) mustHold[s].set(k, rem);
      else mustHold[s].delete(k);
    }
  }

  // 若某门在未知牌池已空，则其余三家皆断门
  for (const es of ALL_EFF_SUITS) {
    if (unseenBySuit[es].length === 0) {
      for (let s = 0; s < 4; s++) if (s !== seat) voidSuits[s].add(es);
    }
  }

  const handCounts = view.handCounts || [hand.length, hand.length, hand.length, hand.length];
  const bottomUnknown = knownBottom ? 0 : 8;
  const estBottomPts = knownBottom
    ? sumPoints(knownBottom)
    : Math.min(unseenPoints, Math.round(unseenPoints * (8 / Math.max(8, unseen.length)) * 0.85));

  function higherSingleCount(es, rank) {
    const arr = unseenRankCount[es];
    let n = 0;
    for (let r = rank + 1; r <= 15; r++) n += arr[r];
    return n;
  }

  function higherPairCount(es, rank, len = 1) {
    const arr = unseenPairRanks[es];
    let n = 0;
    for (let top = rank + 1; top <= 15; top++) {
      const st = top - len + 1;
      if (st < 0) continue;
      let ok = true;
      for (let k = 0; k < len; k++) if (arr[st + k] <= 0) { ok = false; break; }
      if (ok) n++;
    }
    return n;
  }

  function activeSeatsForSuit(es, targetSeats) {
    return targetSeats.filter((s) => s !== seat && handCounts[s] > 0 && !voidSuits[s].has(es));
  }

  /** 判断某单元在 targetSeats 中是否 100% 不会被同门压过 */
  function isBossInSuit(es, len, topRank, targetSeats = null) {
    const seats = targetSeats || [0, 1, 2, 3].filter((s) => s !== seat);
    const alive = activeSeatsForSuit(es, seats);
    if (!alive.length) return true;
    if (len === 0) return higherSingleCount(es, topRank) === 0;
    const pairAlive = alive.filter((s) => !noPair[s].has(es) && (len < 2 || !noTractor[s].has(es)) && handCounts[s] >= len * 2);
    if (!pairAlive.length) return true;
    return higherPairCount(es, topRank, len) === 0;
  }

  /** 估算某座位已断某门的概率 */
  function voidProb(s, es) {
    if (s === seat) return 0;
    if (voidSuits[s].has(es)) return 1;
    const remSuit = unseenBySuit[es].length;
    if (remSuit === 0) return 1;
    const hs = handCounts[s];
    if (hs <= 0) return 1;
    const totalPool = Math.max(hs, unseen.length);
    // 排除已确认断该门的座位后，估算可容纳该门的槽位
    let eligibleSlots = bottomUnknown;
    for (let i = 0; i < 4; i++) {
      if (i !== seat && !voidSuits[i].has(es)) eligibleSlots += handCounts[i];
    }
    eligibleSlots = Math.max(hs, eligibleSlots);
    const pNotHere = Math.max(0, 1 - hs / eligibleSlots);
    let prob = Math.pow(pNotHere, remSuit);
    // 庄家埋底容易造副牌绝门（略微上调庄家副牌断门先验）
    if (s === dealerSeat && es !== 'T' && remSuit <= 14) {
      prob = Math.min(0.92, prob * 1.35 + (remSuit <= 6 ? 0.08 : 0.03));
    }
    if (totalPool <= 8 && remSuit <= 2) prob = Math.min(0.95, prob + 0.1);
    return prob;
  }

  /** 估算给定对手集合中有人能毙掉副牌的概率 */
  function killProb(es, oppSeats, needLen = 0) {
    if (es === 'T') return 0;
    let pNone = 1;
    for (const s of oppSeats) {
      if (voidSuits[s].has('T')) continue;
      if (needLen >= 1 && noPair[s].has('T')) continue;
      if (needLen >= 2 && noTractor[s].has('T')) continue;
      const vp = voidProb(s, es);
      const hasTrump = 1 - voidProb(s, 'T');
      const pairFactor = needLen === 0 ? 1 : needLen === 1 ? 0.55 : 0.18;
      pNone *= 1 - vp * hasTrump * pairFactor;
    }
    return 1 - pNone;
  }

  /** 估算给定对手集合中有人能压过当前赢牌 (isKill, primaryTop) 的概率 */
  function beatProb(leadSuit, leadMaxLen, curIsKill, curTop, oppSeats) {
    if (!oppSeats.length) return 0;
    let pNone = 1;
    const cmpSuit = curIsKill ? 'T' : leadSuit;

    for (const s of oppSeats) {
      let pBeat = 0;
      if (!curIsKill) {
        // 1) 同门压过
        if (!voidSuits[s].has(leadSuit)) {
          if (leadMaxLen === 0) {
            const hc = higherSingleCount(leadSuit, curTop);
            if (hc > 0) {
              let elig = bottomUnknown * 0.45; // 大牌不太可能在底牌
              for (let i = 0; i < 4; i++) if (i !== seat && !voidSuits[i].has(leadSuit)) elig += handCounts[i];
              const share = Math.min(0.95, handCounts[s] / Math.max(1, elig));
              pBeat = 1 - Math.pow(1 - share, hc);
            }
          } else if (!noPair[s].has(leadSuit) && (leadMaxLen < 2 || !noTractor[s].has(leadSuit))) {
            const hp = higherPairCount(leadSuit, curTop, leadMaxLen);
            if (hp > 0) {
              // 两张同时落在同一人手里的概率约 share^2
              let elig = bottomUnknown * 0.4;
              for (let i = 0; i < 4; i++) if (i !== seat && !voidSuits[i].has(leadSuit)) elig += handCounts[i];
              const share = Math.min(0.9, handCounts[s] / Math.max(1, elig));
              const onePairP = Math.pow(share, 2 * leadMaxLen);
              pBeat = 1 - Math.pow(1 - onePairP, hp);
            }
          }
        }
        // 2) 断门主牌毙
        if (leadSuit !== 'T' && !voidSuits[s].has('T')) {
          const kp = killProb(leadSuit, [s], leadMaxLen);
          pBeat = 1 - (1 - pBeat) * (1 - kp);
        }
      } else {
        // 当前已被主牌毙，需对手也断 leadSuit 且有更大主牌超毙
        const canMatchT = !voidSuits[s].has('T')
          && (leadMaxLen < 1 || (!noPair[s].has('T') && handCounts[s] >= leadMaxLen * 2))
          && (leadMaxLen < 2 || !noTractor[s].has('T'));
        if (canMatchT) {
          const vp = voidProb(s, leadSuit);
          if (vp > 0.01) {
            const hc = leadMaxLen === 0 ? higherSingleCount('T', curTop) : higherPairCount('T', curTop, leadMaxLen);
            if (hc > 0) {
              let eligT = bottomUnknown * 0.2;
              for (let i = 0; i < 4; i++) if (i !== seat && !voidSuits[i].has('T')) eligT += handCounts[i];
              const share = Math.min(0.9, handCounts[s] / Math.max(1, eligT));
              const pHi = leadMaxLen === 0 ? 1 - Math.pow(1 - share, hc) : 1 - Math.pow(1 - Math.pow(share, 2 * leadMaxLen), hc);
              pBeat = vp * pHi;
            }
          }
        }
      }
      pNone *= 1 - Math.min(0.98, Math.max(0, pBeat));
    }
    return 1 - pNone;
  }

  return {
    unseen,
    unseenBySuit,
    unseenKeyCount,
    unseenRankCount,
    unseenPairRanks,
    unseenPoints,
    estBottomPts,
    voidSuits,
    noPair,
    noTractor,
    mustHold,
    playedCountBySuit,
    partnerLed,
    higherSingleCount,
    higherPairCount,
    isBossInSuit,
    voidProb,
    killProb,
    beatProb,
  };
}

/** 供 UI 记牌器使用（仅简单/普通/困难模式展示） */
export function buildCardCounterSummary(view) {
  const b = buildBelief(view);
  const { level, trumpSuit } = view;
  const nt = trumpSuit === 'NT';
  const bigJ = b.unseenKeyCount.get('J-16') || 0;
  const smallJ = b.unseenKeyCount.get('J-15') || 0;
  const mainLvl = nt ? 0 : (b.unseenKeyCount.get(`${trumpSuit}-${level}`) || 0);
  let subLvl = 0;
  for (const s of SUITS) {
    if (!nt && s === trumpSuit) continue;
    subLvl += b.unseenKeyCount.get(`${s}-${level}`) || 0;
  }
  const suits = ['T', ...SUITS.filter((s) => nt || s !== trumpSuit)].map((es) => {
    const topRank = level === 14 ? 13 : 14;
    const aces = es === 'T'
      ? (nt ? 0 : (b.unseenKeyCount.get(`${trumpSuit}-${topRank}`) || 0))
      : (b.unseenKeyCount.get(`${es}-${topRank}`) || 0);
    return {
      suit: es,
      rem: b.unseenBySuit[es].length,
      topLeft: aces,
      voids: [1, 2, 3].filter((s) => b.voidSuits[s].has(es)),
    };
  });
  return {
    bigJ,
    smallJ,
    mainLvl,
    subLvl,
    unseenPoints: b.unseenPoints,
    suits,
    topLabel: level === 14 ? 'K' : 'A',
  };
}

// ---------------- 亮主 / 反主 AI ----------------

function evalSuitAsTrump(hand, suit, level) {
  if (suit === 'NT') {
    let jokers = 0;
    let lvls = 0;
    let aces = 0;
    const cnt = { S: 0, H: 0, C: 0, D: 0 };
    for (const c of hand) {
      if (c.rank === 16) jokers += 2;
      else if (c.rank === 15) jokers += 1.4;
      else if (c.rank === level) lvls += 1;
      else {
        cnt[c.suit]++;
        if (c.rank === 14 || (level === 14 && c.rank === 13)) aces += 1;
      }
    }
    const maxLen = Math.max(...Object.values(cnt));
    return jokers * 3.8 + lvls * 2.2 + aces * 1.8 + (maxLen >= 7 ? 3 : 0);
  }
  const same = hand.filter((c) => c.suit === suit && c.rank !== level);
  const { pairs } = extractPairsAndSingles(same, level, suit);
  let score = same.length * 2.4 + pairs.length * 2.8;
  for (const c of same) {
    if (c.rank === 14) score += 1.4;
    else if (c.rank === 13) score += 0.9;
  }
  // 其他门有短门/绝门更适合打有主！
  for (const s of SUITS) {
    if (s === suit) continue;
    const n = hand.filter((c) => c.suit === s && c.rank !== level).length;
    if (n === 0) score += 3.5;
    else if (n <= 2) score += 1.6;
  }
  return score;
}

export function chooseBid(hand, seat, level, currentBid, { tier = 'normal', isFirstRound = false, dealerSeat = null, isFinalWindow = false, rng = Math.random } = {}) {
  const valid = getValidBids(hand, seat, level, currentBid);
  if (!valid.length) return null;

  const cardsDrawn = hand.length;
  const progress = cardsDrawn / 25;
  const isStrong = tier === 'hard' || tier === 'master' || tier === 'hell';
  const myTeam = teamOf(seat);

  if (tier === 'easy') {
    if (!currentBid && (progress > 0.7 || isFinalWindow) && rng() < 0.55) {
      return valid[0];
    }
    return null;
  }

  // 抓牌前期（< 10 张）高手除非首局抢庄且已很强，否则先观望避免过早暴露弱主
  if (!isFinalWindow && !currentBid && !isFirstRound && cardsDrawn < (isStrong ? 14 : 10)) {
    const best = valid.find((b) => b.suit !== 'NT' && hand.filter((c) => c.suit === b.suit).length >= 6);
    if (!best) return null;
  }

  const curScore = currentBid ? evalSuitAsTrump(hand, currentBid.suit, level) : 0;
  const curIsPartner = currentBid && teamOf(currentBid.seat) === myTeam && currentBid.seat !== seat;
  const curIsOpp = currentBid && teamOf(currentBid.seat) !== myTeam;
  const curIsSelf = currentBid && currentBid.seat === seat;

  let bestBid = null;
  let bestVal = -Infinity;

  for (const b of valid) {
    const sc = evalSuitAsTrump(hand, b.suit, level);
    let val = -999;

    if (!currentBid) {
      // 首次亮主
      if (b.suit === 'NT') {
        if (isFinalWindow && sc >= (isStrong ? 19 : 21)) val = sc;
      } else {
        const suitLen = hand.filter((c) => c.suit === b.suit && c.rank !== level).length;
        const minLen = isFirstRound ? (isFinalWindow ? 3 : 4) : (isFinalWindow ? 5 : 6);
        if (suitLen >= minLen || (isFirstRound && isFinalWindow && suitLen >= 2 && isStrong)) {
          // 优先单张亮主，保留第二张级牌做自保/隐蔽（除非对亮在末期防被反）
          val = sc + (b.count === 1 ? 2.5 : (isFinalWindow && isStrong && suitLen >= 6 ? 3.2 : -1));
        }
      }
    } else if (curIsSelf && b.isReinforce) {
      // 加固自保：自己这门主确实不错且已接近发完时果断加固
      const suitLen = hand.filter((c) => c.suit === b.suit && c.rank !== level).length;
      if ((isFinalWindow || progress >= 0.8) && suitLen >= (isStrong ? 5 : 6)) {
        val = sc + 4;
      }
    } else if (curIsOpp) {
      // 反对手的主！不仅看自己变强，还看破坏对手主色的收益（以及首局抢庄！）
      const gain = sc - curScore;
      const oppSuitLen = currentBid.suit === 'NT' ? 4 : hand.filter((c) => c.suit === currentBid.suit && c.rank !== level).length;
      const disruptBonus = (isStrong ? 4.2 : 2.0) + (isFirstRound ? 5.5 : 0) + (oppSuitLen <= 3 ? 3.0 : 0);
      if (b.suit === 'NT') {
        // 双王反无主：仅当发牌末期且自己王/级牌/副A够强、且对手主色自己很差时
        if (isFinalWindow && sc >= (tier === 'hell' ? 16 : 18) && (oppSuitLen <= 4 || isFirstRound)) {
          val = sc + disruptBonus;
        }
      } else {
        const myLen = hand.filter((c) => c.suit === b.suit && c.rank !== level).length;
        const threshold = tier === 'hell' ? 4 : isStrong ? 5 : 6;
        if ((isFinalWindow || progress >= 0.76) && myLen >= threshold && gain + disruptBonus >= 5.5) {
          val = gain + disruptBonus + (b.suit === 'S' ? 0.5 : 0);
        }
      }
    } else if (curIsPartner) {
      // 一般不乱反对家主，除非自己某门极其爆炸（>=8张）且对家那门自己几乎全空（<=1张）
      if (isFinalWindow && b.suit !== 'NT') {
        const myLen = hand.filter((c) => c.suit === b.suit && c.rank !== level).length;
        const pLen = currentBid.suit === 'NT' ? 4 : hand.filter((c) => c.suit === currentBid.suit && c.rank !== level).length;
        if (myLen >= 8 && pLen <= 1 && sc - curScore >= 14) val = sc - curScore;
      }
    }

    if (val > bestVal) {
      bestVal = val;
      bestBid = b;
    }
  }

  return bestVal > 0 ? bestBid : null;
}

// ---------------- 扣底（埋底）AI ----------------

export function chooseBottom(hand33, level, trumpSuit, tier = 'hard') {
  if (hand33.length <= 8) return hand33.slice();

  if (tier === 'easy') {
    // 简单：直接埋最小的 8 张非王非级牌（不刻意造绝门）
    return hand33.slice().sort((a, b) => {
      const va = (effectiveSuit(a, level, trumpSuit) === 'T' ? 50 : 0) + orderRank(a, level, trumpSuit) + cardPoints(a);
      const vb = (effectiveSuit(b, level, trumpSuit) === 'T' ? 50 : 0) + orderRank(b, level, trumpSuit) + cardPoints(b);
      return va - vb;
    }).slice(0, 8);
  }

  // 评估主牌保底控制力（决定是否敢埋散分、以及造绝门的价值）
  const trumps = hand33.filter((c) => effectiveSuit(c, level, trumpSuit) === 'T');
  const nt = trumpSuit === 'NT';
  let trumpCtrl = trumps.length * 1.1;
  const tDecomp = trumps.length ? decomposeSameSuit(trumps, level, trumpSuit) : null;
  for (const c of trumps) {
    if (c.rank === 16) trumpCtrl += 5.5;
    else if (c.rank === 15) trumpCtrl += 3.8;
    else if (c.rank === level) trumpCtrl += c.suit === trumpSuit ? 2.8 : 1.8;
  }
  if (tDecomp) {
    for (const u of tDecomp.units) {
      if (u.len >= 2) trumpCtrl += u.len * 3.5;
      else if (u.len === 1) trumpCtrl += 1.6;
    }
  }
  // 主强（如 >= 24）时适度敢埋 5/10 分，主弱（< 16）时极力避免埋分防被抠底翻倍！
  const ptPenalty = trumpCtrl >= 26 ? 0.65 : trumpCtrl >= 20 ? 1.35 : trumpCtrl >= 15 ? 2.2 : 3.2;
  const isStrong = tier === 'hard' || tier === 'master' || tier === 'hell';
  const isElite = tier === 'master' || tier === 'hell';

  const sideSuits = SUITS.filter((s) => nt || s !== trumpSuit);
  const bySuit = {};
  for (const s of sideSuits) bySuit[s] = hand33.filter((c) => effectiveSuit(c, level, trumpSuit) === s);

  // 枚举扣底目标方案：每项为 [{ suit, keepTop }]（清空整门，或仅保留副 A/AA 造“准绝门”）
  const plans = [[]];
  if (!nt) {
    const singleOpts = [];
    for (const s of sideSuits) {
      singleOpts.push({ suit: s, keepTop: false });
      if (isStrong && bySuit[s].some((c) => orderRank(c, level, trumpSuit) === 11)) {
        singleOpts.push({ suit: s, keepTop: true });
      }
    }
    for (let i = 0; i < singleOpts.length; i++) {
      plans.push([singleOpts[i]]);
      if (isStrong) {
        for (let j = i + 1; j < singleOpts.length; j++) {
          if (singleOpts[i].suit !== singleOpts[j].suit) {
            plans.push([singleOpts[i], singleOpts[j]]);
          }
        }
      }
    }
  }

  const cardKeepCost = (c, pairIds, tractorIds, suitLen, isVoidTarget) => {
    const es = effectiveSuit(c, level, trumpSuit);
    const r = orderRank(c, level, trumpSuit);
    const pts = cardPoints(c);
    if (c.suit === 'J') return 900 + r;
    if (c.rank === level) return 700 + r;
    if (es === 'T') {
      return 125 + r * 3.2 + (pairIds.has(c.id) ? 48 : 0) + pts * ptPenalty * 0.85;
    }
    // 副牌
    let cost = r * 1.1 + pts * ptPenalty;
    if (r === 11) cost += 62; // 副 A（或打 A 时的副 K）极少埋！
    else if (r === 10 && suitLen >= 4) cost += 12; // 长套副 K 有跑分价值
    if (tractorIds.has(c.id)) cost += 36;
    else if (pairIds.has(c.id)) cost += r >= 9 ? 26 : 12;
    // 保留极长副套（>=6张）做跑分武器
    if (suitLen >= 6 && !isVoidTarget) cost += 4;
    return cost;
  };

  // 标记全局对子与拖拉机
  const pairIds = new Set();
  const tractorIds = new Set();
  for (const es of ['T', ...sideSuits]) {
    const grp = es === 'T' ? trumps : bySuit[es];
    if (!grp.length) continue;
    const dec = decomposeSameSuit(grp, level, trumpSuit);
    for (const u of dec.units) {
      if (u.len >= 2) for (const c of u.cards) tractorIds.add(c.id);
      else if (u.len === 1) for (const c of u.cards) pairIds.add(c.id);
    }
  }

  let bestPick = null;
  let bestScore = -Infinity;

  for (const plan of plans) {
    const vSet = new Set(plan.map((p) => p.suit));
    const forced = [];
    let tooBig = false;
    for (const { suit: s, keepTop } of plan) {
      const grp = keepTop ? bySuit[s].filter((c) => orderRank(c, level, trumpSuit) < 11) : bySuit[s];
      if (forced.length + grp.length > 8) { tooBig = true; break; }
      forced.push(...grp);
    }
    if (tooBig) continue;

    const forcedIds = new Set(forced.map((c) => c.id));
    const rem = hand33.filter((c) => !forcedIds.has(c.id));
    rem.sort((a, b) => {
      const ea = effectiveSuit(a, level, trumpSuit);
      const eb = effectiveSuit(b, level, trumpSuit);
      const ca = cardKeepCost(a, pairIds, tractorIds, ea === 'T' ? trumps.length : bySuit[ea].length, false);
      const cb = cardKeepCost(b, pairIds, tractorIds, eb === 'T' ? trumps.length : bySuit[eb].length, false);
      return ca - cb;
    });

    const pick = [...forced, ...rem.slice(0, 8 - forced.length)];
    const pickIds = new Set(pick.map((c) => c.id));

    // 评估剩余 25 张手牌 + 底牌安全性（不重复扣减每张牌的绝门折扣）
    let score = 0;
    for (const c of pick) {
      const es = effectiveSuit(c, level, trumpSuit);
      score -= cardKeepCost(c, pairIds, tractorIds, es === 'T' ? trumps.length : bySuit[es].length, vSet.has(es));
    }
    // 若拆散了某对子/拖拉机（只埋其中 1 张），额外惩罚
    const pickKeyCnt = new Map();
    for (const c of pick) pickKeyCnt.set(pairKey(c), (pickKeyCnt.get(pairKey(c)) || 0) + 1);
    for (const c of pick) {
      if (pickKeyCnt.get(pairKey(c)) === 1 && (pairIds.has(c.id) || tractorIds.has(c.id))) {
        score -= 10;
      }
    }
    // 真实造出的绝门与单 A 准绝门奖励（有主且主牌够用时绝门价值极高！）
    if (!nt) {
      const voidBonus = trumps.length >= 10 ? 52 : trumps.length >= 8 ? 42 : trumps.length >= 6 ? 30 : 16;
      for (const s of sideSuits) {
        const left = bySuit[s].filter((c) => !pickIds.has(c.id));
        const allTop = left.length > 0 && left.every((c) => orderRank(c, level, trumpSuit) === 11);
        if (left.length === 0) score += voidBonus;
        else if (allTop) score += voidBonus * 0.85; // 仅留 A 或 AA：首轮冲掉即成绝门！
        else if (left.length === 1) score += 10;
        // 避免留下无 A 保护的裸奔 K/10/5 被对手 A 直接吃掉
        if (isElite && left.length >= 1 && left.length <= 2 && !left.some((c) => orderRank(c, level, trumpSuit) === 11)) {
          const exposedPts = sumPoints(left);
          const safeLow = left.filter((c) => cardPoints(c) === 0).length;
          if (exposedPts >= 10 && safeLow === 0) score -= exposedPts * 1.15;
          else if (exposedPts >= 10 && safeLow === 1) score -= 5;
        } else if (left.length === 1 && cardPoints(left[0]) === 10 && orderRank(left[0], level, trumpSuit) < 11) {
          score -= 9;
        }
      }
    }
    // 底牌总分风险惩罚（防被对子/拖拉机抠底直接翻 4~8 倍！主极强时则适度允许藏分）
    const bPts = sumPoints(pick);
    if (isElite && trumpCtrl >= 28 && bPts <= 25) score += bPts * 0.35;
    if (bPts >= 25 && trumpCtrl < 22) score -= (bPts - 20) * (isElite ? 2.1 : 1.6);
    if (bPts >= 40 && trumpCtrl < 30) score -= (bPts - 35) * 2.4;

    if (score > bestScore) {
      bestScore = score;
      bestPick = pick;
    }
  }

  return bestPick || hand33.slice(0, 8);
}

// ---------------- 单张/手牌静态价值评估 ----------------

function cardKeepValue(card, level, trumpSuit, inPair, inTractor, isLate) {
  const es = effectiveSuit(card, level, trumpSuit);
  const r = orderRank(card, level, trumpSuit);
  const nt = trumpSuit === 'NT';
  let v = 0;
  if (es === 'T') {
    if (nt) {
      v = r === 2 ? 42 : r === 1 ? 30 : 20;
    } else {
      if (r === 15) v = 42; // 大王
      else if (r === 14) v = 32; // 小王
      else if (r === 13) v = 24; // 主级牌
      else if (r === 12) v = 18; // 副级牌
      else v = 9 + r * 0.65;
    }
    if (isLate) v *= 1.25; // 尾盘主牌保底/抠底更贵！
  } else {
    if (r === 11) v = 15; // 副 A
    else if (r === 10) v = 7.5;
    else v = r * 0.42;
  }
  if (inTractor) v += es === 'T' ? 14 : 7;
  else if (inPair) v += es === 'T' ? 8 : 4.2;
  return v;
}

function getStructureSets(hand, level, trumpSuit) {
  const pairIds = new Set();
  const tractorIds = new Set();
  const bySuit = { T: [], S: [], H: [], C: [], D: [] };
  for (const c of hand) bySuit[effectiveSuit(c, level, trumpSuit)].push(c);
  const decomps = {};
  for (const es of ALL_EFF_SUITS) {
    if (!bySuit[es].length) continue;
    const dec = decomposeSameSuit(bySuit[es], level, trumpSuit);
    decomps[es] = dec;
    for (const u of dec.units) {
      if (u.len >= 2) for (const c of u.cards) tractorIds.add(c.id);
      else if (u.len === 1) for (const c of u.cards) pairIds.add(c.id);
    }
  }
  return { pairIds, tractorIds, bySuit, decomps };
}

function evaluateHandPotential(hand, level, trumpSuit, isLate) {
  const { pairIds, tractorIds, bySuit } = getStructureSets(hand, level, trumpSuit);
  let v = 0;
  for (const c of hand) {
    v += cardKeepValue(c, level, trumpSuit, pairIds.has(c.id), tractorIds.has(c.id), isLate);
  }
  if (trumpSuit !== 'NT' && bySuit.T.length > 0) {
    for (const s of SUITS) {
      if (s === trumpSuit) continue;
      if (bySuit[s].length === 0) v += 5.5;
    }
  }
  return v;
}

// ---------------- 首出候选生成与启发式评分 ----------------

function generateLeadCandidates(hand, level, trumpSuit, belief, tier) {
  const { bySuit, decomps } = getStructureSets(hand, level, trumpSuit);
  const cands = [];
  const seen = new Set();
  const add = (cards) => {
    if (!cards.length) return;
    const sig = cards.map(pairKey).sort().join('|');
    if (!seen.has(sig)) { seen.add(sig); cands.push(cards); }
  };

  for (const es of ALL_EFF_SUITS) {
    const dec = decomps[es];
    if (!dec) continue;
    // 1. 每个自然拆分单元（拖拉机、对子、单张）
    for (const u of dec.units) {
      add(u.cards);
      // 3连对以上也允许拆出低端/高端 2连对，对子在必要时也可拆单（仅极少情况如单张吊主）
      if (u.len >= 3) {
        add(u.cards.slice(0, 4));
        add(u.cards.slice(u.cards.length - 4));
      }
    }

    // 2. 高手以上：生成 100% 安全的铁大甩牌！（绝不乱甩被罚分）
    if (tier !== 'easy' && tier !== 'normal' && dec.units.length >= 2 && belief) {
      const bossUnits = dec.units.filter((u) => belief.isBossInSuit(es, u.len, u.topRank));
      if (bossUnits.length >= 2) {
        const allBoss = [];
        for (const u of bossUnits) allBoss.push(...u.cards);
        add(allBoss);
        // 若超过 2 组，也加一个前 2 组组合（防一次甩太多被对手一网毙掉）
        if (bossUnits.length >= 3) {
          add([...bossUnits[0].cards, ...bossUnits[1].cards]);
        }
      }
    }
  }

  // 尾盘允许拆对/拆拖拉机（庄家拆败对防 ×4/×8 抠底，或精准吊主控底）
  if (cands.length === 0 && hand.length > 0) add([hand[0]]);
  if (hand.length <= 6 && tier !== 'easy' && tier !== 'normal') {
    for (const es of ALL_EFF_SUITS) {
      const dec = decomps[es];
      if (!dec) continue;
      for (const u of dec.units) {
        if (u.len >= 1) add([u.cards[0]]);
        if (u.len >= 2) {
          add(u.cards.slice(0, 2));
          add(u.cards.slice(u.cards.length - 2));
        }
      }
    }
  }
  return cands;
}

function scoreLeadHeuristic(cards, view, belief, struct, tier) {
  const { seat, hand, level, trumpSuit, dealerSeat, defenderPoints } = view;
  const myTeam = teamOf(seat);
  const isDealer = myTeam === teamOf(dealerSeat);
  const partner = partnerOf(seat);
  const opps = [(seat + 1) % 4, (seat + 3) % 4];
  const spec = decomposeSameSuit(cards, level, trumpSuit);
  const es = spec.suit;
  const u0 = spec.units[0];
  const pts = sumPoints(cards);
  const isLate = hand.length <= 8;
  const isVeryLate = hand.length <= 4;
  const isLastTrick = cards.length === hand.length;
  const isStrong = tier === 'hard' || tier === 'master' || tier === 'hell';
  const isElite = tier === 'master' || tier === 'hell';
  const urg = isStrong ? pointUrgency(defenderPoints, belief.unseenPoints, pts + 10) : 1.0;

  const myTrumps = struct.bySuit.T.length;
  const oppBothVoidTrump = isStrong && belief.voidSuits[opps[0]].has('T') && belief.voidSuits[opps[1]].has('T');
  const oppVoidSuitCnt = isStrong ? opps.filter((o) => belief.voidSuits[o].has(es)).length : 0;
  const partnerVoidSuit = isStrong && belief.voidSuits[partner].has(es);
  const partnerHasTrump = !belief.voidSuits[partner].has('T');

  const maxRForSuit = maxOrderRank(es, trumpSuit);
  const isBossVsOpp = isStrong
    ? belief.isBossInSuit(es, u0.len, u0.topRank, opps)
    : u0.topRank === maxRForSuit;
  const pOppKill = es === 'T' ? 0 : (isStrong ? belief.killProb(es, opps, u0.len) : 0.12);
  const pOppBeat = isStrong
    ? belief.beatProb(es, u0.len, false, u0.topRank, opps)
    : (u0.topRank === maxRForSuit ? 0.1 : Math.min(0.92, (maxRForSuit - u0.topRank) * 0.16 + 0.18));
  const pWin = 1 - pOppBeat;

  // 最后一手：闲家尽量以赢牌对子/拖拉机翻倍抠底；庄家若败牌对子/拖拉机且底里有分，果断拆单防翻倍！
  if (isLastTrick) {
    if (!isElite || u0.len === 0) return 50;
    const mult = kouDiMultiplier(spec, view.kouDiMode || 'standard');
    const kd = belief.estBottomPts * mult;
    if (isDealer) {
      return pWin > 0.72 ? 65 : 25 - (1 - pWin) * kd * 1.4;
    }
    return 40 + pWin * kd * 1.6 - (1 - pWin) * 10;
  }

  let score = 0;

  // --- 安全甩牌 ---
  if (spec.kind === 'throw') {
    if (es === 'T') {
      // 主牌全大甩牌：若对手已无主或尾盘收割，极强！
      score += 48 + cards.length * 6 + (isLate ? 20 : 0);
    } else {
      // 副牌甩牌：需防范对手断门用主牌同结构毙掉！
      const killRisk = belief.killProb(es, opps, u0.len);
      if (oppBothVoidTrump || killRisk < 0.15) {
        score += 56 + cards.length * 7 + pts * 0.6 * urg;
      } else if (killRisk < 0.42 && pts <= 10) {
        score += 24 + cards.length * 3;
      } else {
        score -= 35 + pts * 2.2; // 对手断门还甩分等于白送！
      }
    }
    return score;
  }

  // --- 副牌首出 ---
  if (es !== 'T') {
    const suitLen = struct.bySuit[es].length;
    const maxR = 11;

    if (u0.len >= 2) {
      // 副牌拖拉机：极难被主牌拖拉机毙掉，强力武器！
      if (isBossVsOpp) {
        score += 52 + u0.len * 8 - pOppKill * 45;
      } else {
        score += 26 + pWin * 28 - pOppKill * 30 - pts * (1 - pWin) * 1.4;
      }
    } else if (u0.len === 1) {
      // 副牌对子
      if (isBossVsOpp && pOppKill < 0.35) {
        score += 44 + (1 - pOppKill) * 16;
      } else if (u0.topRank >= maxR - 1 && pWin > 0.65) {
        score += 28 - pts * (1 - pWin) * 1.5;
      } else {
        // 小对子探路/逼大对（但别送分对！）
        score += 10 + (isStrong && partnerVoidSuit && partnerHasTrump && !belief.noPair[partner].has('T') ? 14 : 0);
        score -= pts * (1 - pWin) * 2.0 * urg;
        if (oppVoidSuitCnt > 0 && !oppBothVoidTrump) score -= 18;
      }
    } else {
      // 副牌单张
      if (u0.topRank === maxR || isBossVsOpp) {
        // 副 A / 铁大单张：趁对手没断门赶紧冲掉！
        if (oppVoidSuitCnt === 0 && pOppKill < 0.35) {
          score += 38 + (1 - pOppKill) * 16 + (isDealer ? 2 : 5);
          // 开局尽早兑现副 A（尤其长门未出过时）
          if (belief.playedCountBySuit[es] <= 4) score += 10;
        } else if (oppBothVoidTrump) {
          score += 46;
        } else {
          // 对手已断门：别轻易拿 A（尤其打 A 时的 K 带分）去撞枪口，除非故意逼主
          score += (pts > 0 ? -24 : 4) - pOppKill * 22;
        }
      } else {
        // 非大副牌单张
        score += 6 - u0.topRank * 0.55;
        // 绝不白送 10/K/5 给对手！
        score -= pts * 2.1 * urg;
        // 高手战术：给已断门且有主的对家“喂牌毙”！（尤其对手没断门时）
        if (isStrong && partnerVoidSuit && partnerHasTrump && oppVoidSuitCnt === 0) {
          score += 24 + (pts > 0 ? pts * 0.9 : 6);
        }
        // 避开对手已断门（除非自己要逼对手主且无分）
        if (isStrong && oppVoidSuitCnt > 0 && !oppBothVoidTrump) {
          score -= 14 + pts * 2.0;
        }
        // 传桥给对家首出过的强门
        if (isStrong && belief.partnerLed[es] > 0 && !partnerVoidSuit && oppVoidSuitCnt === 0) {
          score += 6;
        }
        // 短门小废牌早打出去造绝门（有主时）
        if (trumpSuit !== 'NT' && myTrumps >= 4 && suitLen <= 2 && pts === 0) {
          score += 11;
        }
      }
    }

    // 尾盘（剩 2~4 张）：如果手里有铁大主牌/主对留着保底或抠底，先打掉副牌铁大或废牌！
    if (isVeryLate && isStrong) {
      const hasBossTrump = struct.bySuit.T.some((c) => belief.isBossInSuit('T', 0, orderRank(c, level, trumpSuit), opps));
      if (hasBossTrump && isBossVsOpp && pOppKill < 0.2) score += 22;
      if (!isDealer && !hasBossTrump && oppVoidSuitCnt === 0 && isBossVsOpp) score += 16;
    }
    return score;
  }

  // --- 主牌首出（吊主 / 清主 / 尾盘控底） ---
  const oppRemTrumps = belief.unseenBySuit.T.length;
  const sideBossCount = SUITS.filter((s) => s !== trumpSuit).reduce((acc, s) => {
    const dec = struct.decomps[s];
    if (!dec) return acc;
    return acc + dec.units.filter((u) => belief.isBossInSuit(s, u.len, u.topRank, opps)).length;
  }, 0);

  if (oppBothVoidTrump) {
    // 对手已经全没主了！别浪费主牌去抽对家，除非尾盘收尾或手里只剩主
    if (hand.length === myTrumps) return 20 + (u0.len >= 1 ? 10 : 0);
    return -18 + (isVeryLate && isBossVsOpp ? 25 : 0);
  }

  const maxTR = maxOrderRank('T', trumpSuit);
  const isTopTrump = u0.topRank >= maxTR - 1; // 大小王

  if (isDealer) {
    // 庄家方：主牌强或副牌有大量铁大/长套时，积极吊主清光对手！
    const wantDraw = myTrumps >= 7 || (myTrumps >= 5 && sideBossCount >= 2) || (myTrumps >= oppRemTrumps * 0.55);
    if (u0.len >= 2) {
      score += (isBossVsOpp ? 34 : 18) + (wantDraw ? 14 : -6);
      // 尾盘留最大主拖拉机保底！
      if (isLate && isBossVsOpp && hand.length > cards.length + 2) score -= 18;
    } else if (u0.len === 1) {
      score += (wantDraw ? 24 : 4) + (isBossVsOpp ? 14 : -4) - pts * (1 - pWin) * 1.6;
      if (isLate && isBossVsOpp && belief.estBottomPts >= 10 && hand.length > 2) score -= 20;
    } else {
      // 小主吊主（不轻易开局甩大王！）
      if (isTopTrump && !isLate) {
        score += wantDraw ? 6 : -14;
      } else if (pts === 0 && u0.topRank <= 6) {
        score += wantDraw ? 22 : -4;
      } else {
        score += (wantDraw ? 10 : -8) - pts * (1 - pWin) * 1.8;
      }
    }
  } else {
    // 闲家方：通常不盲目帮庄家清主，除非自己主极强想破庄家主对/抢抠底！
    const myStrongTrump = myTrumps >= 9 || (isLate && isBossVsOpp);
    if (u0.len >= 2) {
      // 闲家尾盘死留主拖拉机抠底（×8）！
      if (isLate && hand.length > cards.length) score -= 28;
      else score += myStrongTrump ? 24 : 4;
    } else if (u0.len === 1) {
      if (isLate && isBossVsOpp && hand.length > 2) score -= 22; // 留着抠底 ×4！
      else score += myStrongTrump ? 16 : -6;
      score -= pts * (1 - pWin) * 1.8;
    } else {
      if (isTopTrump && !isVeryLate) score -= 18; // 留大王抢大分/抠底
      else if (isLate && pts === 0 && u0.topRank <= 8 && myTrumps >= 3) score += 14; // 尾盘小主逼庄家大主
      else score += (myStrongTrump ? 10 : -12) - pts * 1.8;
    }
  }

  // 倒数第二轮：若有绝对最大主牌且只剩主牌，先清对手最后的主
  if (isLate && isStrong && isBossVsOpp && hand.length <= 4 && myTrumps === hand.length) {
    score += 18;
  }

  return score;
}

// ---------------- 跟牌启发式评分 ----------------

function scoreFollowHeuristic(cards, view, belief, struct, tier) {
  const { seat, hand, level, trumpSuit, dealerSeat, defenderPoints, currentTrick } = view;
  const myTeam = teamOf(seat);
  const isDealer = myTeam === teamOf(dealerSeat);
  const partner = partnerOf(seat);
  const plays = currentTrick.plays;
  const leadSpec = currentTrick.leadSpec;
  const pos = plays.length; // 1=第2家, 2=第3家, 3=第4家(关门)
  const isLastInTrick = pos === 3;
  const isLastTrick = cards.length === hand.length;
  const isLate = hand.length <= 8;
  const isStrong = tier === 'hard' || tier === 'master' || tier === 'hell';
  const isElite = tier === 'master' || tier === 'hell';

  const curRes = determineTrickWinner(plays, leadSpec, level, trumpSuit);
  const partnerCurrentlyWinning = teamOf(curRes.winnerSeat) === myTeam;

  const afterPlays = [...plays, { seat, cards }];
  const afterRes = determineTrickWinner(afterPlays, leadSpec, level, trumpSuit);
  const iTakeLead = afterRes.winnerSeat === seat;
  const ourTeamLeading = teamOf(afterRes.winnerSeat) === myTeam;

  // 后面尚未出牌的对手
  const remOpps = [];
  for (let k = pos + 1; k < 4; k++) {
    const s = (plays[0].seat + k) % 4;
    if (teamOf(s) !== myTeam) remOpps.push(s);
  }

  const leadMaxLen = leadSpec.pairLens.length ? leadSpec.pairLens[0] : 0;
  const simpleBeat = (isKill, top, cnt) => {
    if (!cnt) return 0;
    const mx = maxOrderRank(isKill ? 'T' : leadSpec.suit, trumpSuit);
    if (isKill) return Math.min(0.45, (mx - top) * 0.04 + 0.05);
    return top === mx ? 0.1 : Math.min(0.88, (mx - top) * 0.14 + 0.15);
  };
  const pOppOvertake = isLastInTrick
    ? 0
    : (isStrong
      ? belief.beatProb(leadSpec.suit, leadMaxLen, afterRes.winEval.isKill, afterRes.winEval.primaryTop, remOpps)
      : simpleBeat(afterRes.winEval.isKill, afterRes.winEval.primaryTop, remOpps.length));

  // 我方最终赢下本轮的概率
  let pOurWin;
  const partnerAfter = pos === 1;
  if (ourTeamLeading) {
    pOurWin = 1 - pOppOvertake;
  } else {
    // 当前对手领先，若对家在后位（仅 pos === 1 时对家在 pos=3 关门！）还有机会压过
    if (partnerAfter) {
      pOurWin = isStrong
        ? belief.beatProb(leadSpec.suit, leadMaxLen, afterRes.winEval.isKill, afterRes.winEval.primaryTop, [partner]) * 0.55
        : simpleBeat(afterRes.winEval.isKill, afterRes.winEval.primaryTop, 1) * 0.45;
    } else {
      pOurWin = 0;
    }
  }

  const tablePts = plays.reduce((s, p) => s + sumPoints(p.cards), 0);
  const myPts = sumPoints(cards);
  // 宗师/炼狱：预估后位玩家顺势送分（如第 2 家毙掉对手副 A，可阻断第 3 家送分并迎接第 4 家对家送分！）
  let expFuturePts = 0;
  if (isElite && !isLastInTrick && belief.unseenPoints > 0) {
    const ptDensity = Math.min(3.5, belief.unseenPoints / Math.max(8, belief.unseen.length));
    const baseDump = ptDensity * leadSpec.total * 2.1;
    if (ourTeamLeading && pOurWin > 0.72 && partnerAfter) {
      expFuturePts += baseDump * (belief.voidSuits[partner].has(leadSpec.suit) ? 1.45 : 0.9);
    } else if (!ourTeamLeading && pOurWin < 0.3 && remOpps.length > 0) {
      const opp3 = remOpps[0];
      expFuturePts += baseDump * (belief.voidSuits[opp3].has(leadSpec.suit) ? 1.45 : 0.85);
    }
  }
  const totalPts = tablePts + myPts;
  const urg = isStrong ? pointUrgency(defenderPoints, belief.unseenPoints, totalPts + expFuturePts) : 1.0;

  // 1. 本轮分数期望收益（对闲家是抓分，对庄家是防闲家抓分，对称！）
  let score = (2 * pOurWin - 1) * (totalPts + expFuturePts * 0.75) * 2.15 * urg;

  // 2. 最后一轮抠底/保底巨大价值！
  if (isLastTrick) {
    const mult = kouDiMultiplier(leadSpec, view.kouDiMode || 'standard');
    const kdPts = belief.estBottomPts * mult;
    score += (2 * pOurWin - 1) * (kdPts * 2.6 + 18);
    return score;
  }

  // 3. 牌权价值（赢得首出权）
  const initVal = isLate ? 16 : 9.5;
  score += pOurWin * initVal;
  // 若自己抢到牌权且对家本来就稳赢，别浪费大牌“自相残杀”压对家！
  if (partnerCurrentlyWinning && iTakeLead) {
    const pPartnerHold = isLastInTrick
      ? 1
      : 1 - belief.beatProb(leadSpec.suit, leadMaxLen, curRes.winEval.isKill, curRes.winEval.primaryTop, remOpps);
    if (pPartnerHold > 0.72) {
      score -= 34 * pPartnerHold; // 严禁无脑压对家稳赢牌！
    } else if (isStrong && pPartnerHold < 0.45 && totalPts >= 10 && pOurWin > 0.8) {
      score += 8; // 对家牌太小守不住大分，果断替对家护航！
    }
  }

  // 4. 消耗手牌成本（省大牌、省主牌、不拆对/拖拉机！）
  let spentCost = 0;
  let brokePair = 0;
  const chosenIds = new Set(cards.map((c) => c.id));
  const chosenByKey = new Map();
  for (const c of cards) {
    const k = pairKey(c);
    chosenByKey.set(k, (chosenByKey.get(k) || 0) + 1);
    const inP = struct.pairIds.has(c.id);
    const inT = struct.tractorIds.has(c.id);
    spentCost += cardKeepValue(c, level, trumpSuit, inP, inT, isLate);
    if ((inP || inT) && chosenByKey.get(k) === 1) {
      // 稍后检查是否只出了对子中的 1 张
    }
  }
  for (const [k, cnt] of chosenByKey.entries()) {
    if (cnt === 1) {
      const sample = cards.find((c) => pairKey(c) === k);
      if (struct.tractorIds.has(sample.id)) brokePair += 18;
      else if (struct.pairIds.has(sample.id)) brokePair += 11;
    }
  }
  // 赢下本轮时，如果只是用刚好能压过的牌，比用大王省得多！
  score -= spentCost * 0.88 + brokePair;

  // 5. 额外精细战术
  const ev = evaluatePlayAgainstLead(cards, leadSpec, level, trumpSuit);
  if (ev.isKill && iTakeLead) {
    // 毙牌：0 分废轮尽量别用宝贵大主/主对去毙（除非尾盘抢牌权或防对手连续甩牌）
    if (totalPts === 0 && !isLate) {
      score -= leadMaxLen >= 1 ? 12 : 4;
      if (ev.primaryTop >= maxOrderRank('T', trumpSuit) - 2) score -= 24;
    }
    // 闲家/庄家有 15+ 分时果断毙，但若后位对手也可能断门超毙，适当用中等主防被小主超毙！
    if (isStrong && !isLastInTrick && totalPts >= 15 && remOpps.some((o) => belief.voidSuits[o].has(leadSpec.suit) && !belief.voidSuits[o].has('T'))) {
      score += Math.min(10, ev.primaryTop * 0.8);
    }
  }

  // 若我方明显拿不下这一轮：严禁垫分，鼓励垫短门造绝门！
  if (pOurWin < 0.35) {
    score -= myPts * 1.4 * urg;
    if (isStrong && trumpSuit !== 'NT' && struct.bySuit.T.length >= 2) {
      for (const c of cards) {
        const es = effectiveSuit(c, level, trumpSuit);
        if (es !== 'T' && es !== leadSpec.suit) {
          const leftInSuit = struct.bySuit[es].filter((x) => !chosenIds.has(x.id)).length;
          if (leftInSuit === 0) score += 11; // 刚垫成绝门！
          else if (leftInSuit === 1) score += 4.5;
        }
      }
    }
  } else if (pOurWin > 0.82 && !iTakeLead) {
    // 对家稳赢：积极倾倒散分（10/K/5）！
    score += myPts * 0.95 * urg;
    // 但别把副 A（不是分）或主牌王垫掉（已由 spentCost 保护）
  } else if (isStrong && !isLastInTrick && pOurWin >= 0.35 && pOurWin <= 0.72 && myPts >= 10) {
    // 半稳不稳时，谨慎送 10 分以上的大分！
    score -= myPts * (1 - pOurWin) * 1.25;
  }

  // 第 2 家（对手首出）：若对手出小副牌且自己有副 A，积极顶大拿牌权防第 3 家小牌偷分
  if (isStrong && pos === 1 && !partnerCurrentlyWinning && iTakeLead && !ev.isKill && leadSpec.suit !== 'T') {
    if (pOurWin > 0.75) score += 7;
  }

  // 尾盘闲家/庄家：保留最大主对/大王用于最后一轮抠底/保底
  if (isStrong && isLate && hand.length > cards.length && belief.estBottomPts >= 10) {
    const maxTR = maxOrderRank('T', trumpSuit);
    for (const c of cards) {
      if (effectiveSuit(c, level, trumpSuit) === 'T' && orderRank(c, level, trumpSuit) >= maxTR - 1) {
        if (totalPts < 15 && hand.length >= 3) score -= isDealer ? 14 : 16;
      }
    }
  }

  return score;
}

// ---------------- 约束采样蒙特卡洛前瞻（宗师 / 炼狱专属） ----------------

function sampleWorld(view, belief, rng) {
  const { seat, hand, level, trumpSuit, dealerSeat, currentBid, knownBottom } = view;
  const target = view.handCounts.slice();
  const hands = [[], [], [], []];
  hands[seat] = hand.slice();
  const bottom = knownBottom ? knownBottom.slice() : [];
  const bottomNeed = knownBottom ? 0 : 8;
  const trumpBidder = currentBid && currentBid.suit === trumpSuit && trumpSuit !== 'NT' ? currentBid.seat : -1;

  const pool = belief.unseen.slice();
  const used = new Uint8Array(pool.length);

  // 1. 先放入亮主/反主暴露的必持牌（若该家已确认断主则跳过，兼容极端埋级牌情况）
  for (let s = 0; s < 4; s++) {
    if (s === seat || belief.voidSuits[s].has('T')) continue;
    for (const [k, cnt] of belief.mustHold[s].entries()) {
      let need = cnt;
      for (let i = 0; i < pool.length && need > 0 && hands[s].length < target[s]; i++) {
        if (!used[i] && pairKey(pool[i]) === k) {
          used[i] = 1;
          hands[s].push(pool[i]);
          need--;
        }
      }
    }
  }

  // 2. 收集剩余未知牌并洗牌，按“可接收座位越少的花色越优先”分配
  const rem = [];
  for (let i = 0; i < pool.length; i++) if (!used[i]) rem.push(pool[i]);
  for (let i = rem.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    const t = rem[i]; rem[i] = rem[j]; rem[j] = t;
  }

  const others = [0, 1, 2, 3].filter((s) => s !== seat);
  const suitTightness = {};
  for (const es of ALL_EFF_SUITS) {
    suitTightness[es] = others.filter((s) => belief.voidSuits[s].has(es)).length;
  }
  rem.sort((a, b) => suitTightness[effectiveSuit(b, level, trumpSuit)] - suitTightness[effectiveSuit(a, level, trumpSuit)]);

  const seatKeyCnt = [new Map(), new Map(), new Map(), new Map()];
  for (const s of others) {
    for (const c of hands[s]) {
      const k = pairKey(c);
      seatKeyCnt[s].set(k, (seatKeyCnt[s].get(k) || 0) + 1);
    }
  }

  for (const c of rem) {
    const es = effectiveSuit(c, level, trumpSuit);
    const k = pairKey(c);
    const r = orderRank(c, level, trumpSuit);
    const pts = cardPoints(c);
    const isBigCard = c.suit === 'J' || c.rank === level || (es !== 'T' && r === 11);

    const slots = [];
    let wSum = 0;
    for (const s of others) {
      const cap = target[s] - hands[s].length;
      if (cap <= 0) continue;
      if (belief.voidSuits[s].has(es)) continue;
      let w = cap;
      // 尽量遵守 noPair 推断
      if (belief.noPair[s].has(es) && (seatKeyCnt[s].get(k) || 0) >= 1) w *= 0.03;
      // 亮主家与庄家持有主牌的先验略高
      if (es === 'T') {
        if (s === trumpBidder) w *= 1.45;
        if (s === dealerSeat) w *= 1.25;
      } else if (s === dealerSeat && r === 11) {
        w *= 1.2;
      }
      slots.push({ kind: s, w });
      wSum += w;
    }
    const bCap = bottomNeed - bottom.length;
    if (bCap > 0) {
      // 庄家几乎不会把王、级牌、副 A 埋底，很少埋主牌，也倾向少埋 10 分牌
      let bf = 1.25;
      if (isBigCard) bf = 0.015;
      else if (es === 'T') bf = 0.14;
      else if (pts === 10) bf = 0.62;
      else if (pts === 5) bf = 0.85;
      const bw = bCap * bf;
      slots.push({ kind: 'B', w: bw });
      wSum += bw;
    }

    if (!slots.length) {
      // 极端约束冲突兜底：放入任意仍有空位的槽
      if (bCap > 0) { bottom.push(c); continue; }
      const any = others.find((s) => hands[s].length < target[s]);
      if (any !== undefined) { hands[any].push(c); continue; }
      bottom.push(c);
      continue;
    }

    let pick = rng() * wSum;
    let chosen = slots[slots.length - 1].kind;
    for (const sl of slots) {
      pick -= sl.w;
      if (pick <= 0) { chosen = sl.kind; break; }
    }
    if (chosen === 'B') {
      bottom.push(c);
    } else {
      hands[chosen].push(c);
      seatKeyCnt[chosen].set(k, (seatKeyCnt[chosen].get(k) || 0) + 1);
    }
  }

  return { hands, bottom };
}

function removeCards(hand, cards) {
  const ids = new Set(cards.map((c) => c.id));
  return hand.filter((c) => !ids.has(c.id));
}

function simCardCost(card, level, trumpSuit, isLate) {
  const es = effectiveSuit(card, level, trumpSuit);
  const r = orderRank(card, level, trumpSuit);
  const nt = trumpSuit === 'NT';
  if (es === 'T') {
    let v;
    if (nt) v = r === 2 ? 42 : r === 1 ? 30 : 20;
    else v = r === 15 ? 42 : r === 14 ? 32 : r === 13 ? 24 : r === 12 ? 18 : 9 + r * 0.65;
    return isLate ? v * 1.25 : v;
  }
  return r === 11 ? 14 : r === 10 ? 7 : r * 0.42;
}

/** 采样世界内判断对手手牌是否能压过某单元（仅用于 PIMC 采样世界，绝非真实暗牌！） */
function worldSeatCanBeat(hand, leadSuit, len, isKill, topRank, level, trumpSuit) {
  let sameCnt = 0;
  let maxSame = -1;
  let trumpCnt = 0;
  let maxTrump = -1;
  for (let i = 0; i < hand.length; i++) {
    const c = hand[i];
    const es = effectiveSuit(c, level, trumpSuit);
    const r = orderRank(c, level, trumpSuit);
    if (es === leadSuit) {
      sameCnt++;
      if (r > maxSame) maxSame = r;
    }
    if (es === 'T') {
      trumpCnt++;
      if (r > maxTrump) maxTrump = r;
    }
  }
  if (len === 0) {
    if (!isKill) {
      if (sameCnt > 0) return maxSame > topRank;
      return leadSuit !== 'T' && trumpCnt > 0;
    }
    return sameCnt === 0 && trumpCnt > 0 && maxTrump > topRank;
  }
  // 对子/拖拉机快速判定
  const checkSuit = (targetSuit, minTop) => {
    const grp = hand.filter((c) => effectiveSuit(c, level, trumpSuit) === targetSuit);
    if (grp.length < len * 2) return false;
    const prof = computeMatchProfile(grp, [len], level, trumpSuit);
    return prof.exact && prof.primaryTop > minTop;
  };
  if (!isKill) {
    if (sameCnt > 0) return checkSuit(leadSuit, topRank);
    return leadSuit !== 'T' && checkSuit('T', -1);
  }
  return sameCnt === 0 && checkSuit('T', topRank);
}

/** 采样世界内的高质量快速首出策略（含防毙、喂对家绝门、尾盘控底与拆对防抠底） */
function fastSimLead(hands, seat, level, trumpSuit, dealerSeat, bottomPts, simVoids) {
  const hand = hands[seat];
  if (hand.length === 1) return hand.slice();
  const struct = getStructureSets(hand, level, trumpSuit);
  const isDealer = teamOf(seat) === teamOf(dealerSeat);
  const partner = partnerOf(seat);
  const o1 = (seat + 1) % 4;
  const o2 = (seat + 3) % 4;
  const isLate = hand.length <= 6;
  const maxTR = maxOrderRank('T', trumpSuit);
  const oppNoTrump = simVoids[o1].has('T') && simVoids[o2].has('T');

  let best = null;
  let bestS = -Infinity;
  for (const es of ALL_EFF_SUITS) {
    const dec = struct.decomps[es];
    if (!dec) continue;
    for (const u of dec.units) {
      const pts = sumPoints(u.cards);
      const oppCanBeat = worldSeatCanBeat(hands[o1], es, u.len, false, u.topRank, level, trumpSuit)
        || worldSeatCanBeat(hands[o2], es, u.len, false, u.topRank, level, trumpSuit);
      const isLast = u.cards.length === hand.length;
      if (isLast) {
        // 庄家最后一手若为必输对子/拖拉机且底里有分，拆单降低抠底倍率！
        if (isDealer && u.len >= 1 && oppCanBeat && bottomPts >= 5) {
          const splitS = 40;
          if (splitS > bestS) { bestS = splitS; best = [u.cards[0]]; }
          continue;
        }
        const s = 55;
        if (s > bestS) { bestS = s; best = u.cards; }
        continue;
      }

      let s = 0;
      if (es !== 'T') {
        const oppVoid = (simVoids[o1].has(es) && !simVoids[o1].has('T')) || (simVoids[o2].has(es) && !simVoids[o2].has('T'));
        const pVoid = simVoids[partner].has(es) && !simVoids[partner].has('T');
        if (!oppCanBeat) {
          s = 44 + u.len * 10 + (isLate ? 12 : 0) + pts * 0.5;
        } else if (pVoid && !oppVoid && u.len === 0) {
          s = 26 + pts * 0.6;
        } else if (u.len >= 2) {
          s = 22 + u.topRank - (oppVoid ? 18 : 0) - pts * 1.4;
        } else if (u.len === 1) {
          s = 8 - pts * 1.8 - (oppVoid ? 16 : 0);
        } else {
          s = 6 - u.topRank * 0.45 - pts * 2.0 - (oppVoid ? 12 : 0);
        }
      } else {
        if (oppNoTrump) {
          s = hand.length === struct.bySuit.T.length ? (25 + (isDealer ? 0 : -u.len * 8)) : -15;
        } else if (u.len >= 1) {
          if (isLate && !oppCanBeat && bottomPts >= 5 && hand.length > u.cards.length) {
            // 留着铁大主对/拖拉机在最后一手抠底或保底！
            s = isDealer ? 8 : -16;
          } else {
            s = (isDealer ? 26 : 6) + (!oppCanBeat ? 14 : -4) - (oppCanBeat ? pts * 1.5 : 0);
          }
        } else {
          const isTop = u.topRank >= maxTR - 1;
          if (isTop && hand.length > 2) {
            s = (isDealer ? 6 : -14) - (isLate && bottomPts >= 10 ? 12 : 0);
          } else {
            s = (isDealer ? 18 : (isLate ? 12 : -6)) - u.topRank * 0.3 - (oppCanBeat ? pts * 1.6 : 0);
          }
        }
      }
      if (s > bestS) { bestS = s; best = u.cards; }
    }
  }
  return best || [hand[0]];
}

function fastSimFollow(hands, seat, plays, leadSpec, level, trumpSuit, bottomPts, kouDiMode, simVoids) {
  const hand = hands[seat];
  const cands = generateLegalFollows(hand, leadSpec, level, trumpSuit);
  if (cands.length === 1) return cands[0];
  const myTeam = teamOf(seat);
  const pos = plays.length;
  const isLast = pos === 3;
  const isLate = hand.length <= 6;
  const cur = determineTrickWinner(plays, leadSpec, level, trumpSuit);
  const partnerWin = teamOf(cur.winnerSeat) === myTeam;
  const tablePts = plays.reduce((s, p) => s + sumPoints(p.cards), 0);
  const leadMaxLen = leadSpec.pairLens.length ? leadSpec.pairLens[0] : 0;
  const maxTR = maxOrderRank('T', trumpSuit);

  // 统计手牌中的对子键，避免模拟中随意拆对
  const keyCnt = new Map();
  for (let i = 0; i < hand.length; i++) {
    const k = pairKey(hand[i]);
    keyCnt.set(k, (keyCnt.get(k) || 0) + 1);
  }

  const remOpps = [];
  for (let k = pos + 1; k < 4; k++) {
    const s = (plays[0].seat + k) % 4;
    if (teamOf(s) !== myTeam) remOpps.push(s);
  }

  // 判断对家当前赢牌是否稳固（避免反压对家小主毙牌，也兼容无主）
  let partnerSafe = false;
  if (partnerWin) {
    if (isLast) {
      partnerSafe = true;
    } else {
      const oppBeatsPartner = remOpps.some((o) =>
        worldSeatCanBeat(hands[o], leadSpec.suit, leadMaxLen, cur.winEval.isKill, cur.winEval.primaryTop, level, trumpSuit)
      );
      partnerSafe = !oppBeatsPartner;
    }
  }

  let best = cands[0];
  let bestS = -Infinity;
  for (let ci = 0; ci < cands.length; ci++) {
    const c = cands[ci];
    const aft = determineTrickWinner([...plays, { seat, cards: c }], leadSpec, level, trumpSuit);
    const iWin = aft.winnerSeat === seat;
    const myPts = sumPoints(c);
    const tot = tablePts + myPts;

    let cost = 0;
    let broke = 0;
    for (let i = 0; i < c.length; i++) {
      const x = c[i];
      cost += simCardCost(x, level, trumpSuit, isLate);
      const k = pairKey(x);
      if (keyCnt.get(k) === 2) {
        // 若只出了其中 1 张则罚拆对
        let cntInC = 0;
        for (let j = 0; j < c.length; j++) if (pairKey(c[j]) === k) cntInC++;
        if (cntInC === 1) broke += 10;
      }
    }

    let s = 0;
    if (partnerSafe) {
      s = iWin ? (-34 - cost - broke) : (myPts * 2.4 - cost * 0.72 - broke);
    } else if (iWin) {
      const oppCanOver = !isLast && remOpps.some((o) =>
        worldSeatCanBeat(hands[o], leadSpec.suit, leadMaxLen, aft.winEval.isKill, aft.winEval.primaryTop, level, trumpSuit)
      );
      const holdP = oppCanOver ? 0.25 : 0.96;
      const initVal = isLate ? (16 + bottomPts * 0.25) : 10;
      // 第 2 家抢下时若稳赢，可阻断对手送分并让对家送分
      const swingBonus = (!isLast && pos === 1 && !oppCanOver) ? 7 : 0;
      s = (2 * holdP - 1) * tot * 2.1 + holdP * (initVal + swingBonus) - cost * 0.82 - broke;
      if (isLate && hand.length >= 3 && tot < 10 && bottomPts >= 10) {
        for (let i = 0; i < c.length; i++) {
          if (effectiveSuit(c[i], level, trumpSuit) === 'T' && orderRank(c[i], level, trumpSuit) >= maxTR - 1) {
            s -= 12;
          }
        }
      }
    } else {
      s = -myPts * 2.4 - cost * 0.68 - broke;
      // 垫牌尽量不乱扔主牌（已含在 cost 中）
      if (pos === 1 && myPts === 0 && simVoids[seat].has(leadSpec.suit)) s += 1;
    }
    if (s > bestS) { bestS = s; best = c; }
  }
  return best;
}

function evaluateWorldTeamPower(hands, level, trumpSuit, isLate) {
  const structs = [0, 1, 2, 3].map((s) => getStructureSets(hands[s], level, trumpSuit));
  const totalPow = [0, 0];
  const trumpPow = [0, 0];
  for (let s = 0; s < 4; s++) {
    const tm = teamOf(s);
    const o1 = (s + 1) % 4;
    const o2 = (s + 3) % 4;
    const st = structs[s];
    let v = 0;
    let tv = 0;
    for (const c of hands[s]) {
      const es = effectiveSuit(c, level, trumpSuit);
      let cv = cardKeepValue(c, level, trumpSuit, st.pairIds.has(c.id), st.tractorIds.has(c.id), isLate);
      if (es === 'T') {
        tv += cv;
      } else {
        // 若对手已断该门且仍有主牌，副牌大牌（如副 A）大幅贬值！
        const oppRuff = (structs[o1].bySuit[es].length === 0 && structs[o1].bySuit.T.length > 0)
          || (structs[o2].bySuit[es].length === 0 && structs[o2].bySuit.T.length > 0);
        if (oppRuff && !st.tractorIds.has(c.id)) {
          cv *= st.pairIds.has(c.id) ? 0.65 : 0.32;
        }
      }
      v += cv;
    }
    if (trumpSuit !== 'NT' && st.bySuit.T.length > 0) {
      for (const su of SUITS) {
        if (su !== trumpSuit && st.bySuit[su].length === 0) v += 6.5;
      }
    }
    totalPow[tm] += v;
    trumpPow[tm] += tv;
  }
  return { totalPow, trumpPow };
}

function simulateCandidate(world, view, belief, firstCards, maxExtraTricks) {
  const { seat, level, trumpSuit, dealerSeat, kouDiMode = 'standard' } = view;
  const defTeam = 1 - teamOf(dealerSeat);
  const myTeam = teamOf(seat);
  const hands = world.hands.map((h) => h.slice());
  const simVoids = belief.voidSuits.map((st) => new Set(st));
  const bottomPts = sumPoints(world.bottom);
  let defPts = view.defenderPoints;

  let plays = view.currentTrick?.plays ? view.currentTrick.plays.map((p) => ({ seat: p.seat, cards: p.cards })) : [];
  let leadSpec = plays.length ? view.currentTrick.leadSpec : null;

  const markVoid = (ps, cards, S) => {
    for (let i = 0; i < cards.length; i++) {
      if (effectiveSuit(cards[i], level, trumpSuit) !== S) { simVoids[ps].add(S); return; }
    }
  };

  // 执行当前候选出牌
  if (!plays.length) {
    const res = resolveLead(seat, firstCards, hands, level, trumpSuit);
    const actual = res.actualCards;
    if (res.failedThrow && view.throwPenalty) {
      defPts += myTeam === defTeam ? -view.throwPenalty : view.throwPenalty;
    }
    leadSpec = res.spec;
    hands[seat] = removeCards(hands[seat], actual);
    plays.push({ seat, cards: actual });
  } else {
    markVoid(seat, firstCards, leadSpec.suit);
    hands[seat] = removeCards(hands[seat], firstCards);
    plays.push({ seat, cards: firstCards });
  }

  let lastWinner = seat;
  let lastSpec = leadSpec;
  let tricksDone = 0;

  while (true) {
    // 补完本轮剩余玩家
    while (plays.length < 4) {
      const curSeat = nextSeat(plays[plays.length - 1].seat);
      const mv = fastSimFollow(hands, curSeat, plays, leadSpec, level, trumpSuit, bottomPts, kouDiMode, simVoids);
      markVoid(curSeat, mv, leadSpec.suit);
      hands[curSeat] = removeCards(hands[curSeat], mv);
      plays.push({ seat: curSeat, cards: mv });
    }
    const win = determineTrickWinner(plays, leadSpec, level, trumpSuit);
    lastWinner = win.winnerSeat;
    lastSpec = leadSpec;
    if (teamOf(lastWinner) === defTeam) {
      for (const p of plays) defPts += sumPoints(p.cards);
    }
    tricksDone++;

    if (hands[0].length === 0) {
      // 终局！精确计入抠底翻倍！
      if (teamOf(lastWinner) === defTeam) {
        defPts += bottomPts * kouDiMultiplier(lastSpec, kouDiMode);
      }
      const u = defenderUtility(defPts);
      return myTeam === defTeam ? u : -u;
    }

    if (tricksDone > maxExtraTricks) {
      // 非终局：当前得分 + 断门修正后的剩余牌力 + 主牌控底估算 + 高斯平滑档位效用
      let remPts = 0;
      for (let s = 0; s < 4; s++) remPts += sumPoints(hands[s]);
      const isLate = hands[0].length <= 8;
      const { totalPow, trumpPow } = evaluateWorldTeamPower(hands, level, trumpSuit, isLate);
      const defPow = totalPow[defTeam];
      const dlrPow = totalPow[1 - defTeam];
      const defTP = trumpPow[defTeam];
      const dlrTP = trumpPow[1 - defTeam];
      const leadBonus = teamOf(lastWinner) === defTeam ? 14 : -14;
      const share = Math.max(0.1, Math.min(0.9, 0.5 + (defPow - dlrPow + leadBonus) / Math.max(110, (defPow + dlrPow) * 0.92)));
      const tShare = Math.max(0.05, Math.min(0.95, 0.5 + (defTP - dlrTP) / Math.max(45, (defTP + dlrTP) * 0.85)));
      const estKouDi = bottomPts * 2.4 * tShare;
      const estFinal = defPts + remPts * share + estKouDi * (isLate ? 0.9 : 0.65);
      const sigma = Math.max(7, Math.sqrt(remPts) * 1.9 + bottomPts * 0.45);
      const u = smoothDefenderUtility(estFinal, sigma, Math.max(0, defPts)) + (estFinal - 80) * 0.0045;
      return myTeam === defTeam ? u : -u;
    }

    // 下一轮由上一轮赢家首出
    const leadCards = fastSimLead(hands, lastWinner, level, trumpSuit, dealerSeat, bottomPts, simVoids);
    leadSpec = decomposeSameSuit(leadCards, level, trumpSuit);
    hands[lastWinner] = removeCards(hands[lastWinner], leadCards);
    plays = [{ seat: lastWinner, cards: leadCards }];
  }
}

// ---------------- 主入口：选择出牌 ----------------

export function choosePlay(view, tier = 'normal', rng = Math.random) {
  const { hand, level, trumpSuit, currentTrick } = view;
  const isLead = !currentTrick || !currentTrick.plays || currentTrick.plays.length === 0;
  if (hand.length === 1) return hand.slice();

  const belief = buildBelief(view);
  const struct = getStructureSets(hand, level, trumpSuit);

  const cands = isLead
    ? generateLeadCandidates(hand, level, trumpSuit, belief, tier)
    : generateLegalFollows(hand, currentTrick.leadSpec, level, trumpSuit);

  if (cands.length === 1) return cands[0];

  // 简单 AI：基础随机+轻度常识（偶尔漏保分，体验轻松）
  if (tier === 'easy') {
    const scored = cands.map((c) => ({
      c,
      s: (isLead
        ? scoreLeadHeuristic(c, view, belief, struct, 'normal')
        : scoreFollowHeuristic(c, view, belief, struct, 'normal')) * 0.35 + (rng() - 0.5) * 48,
    }));
    scored.sort((a, b) => b.s - a.s);
    return scored[0].c;
  }

  // 普通 AI：基础常识启发式（不精确记牌、不做断门喂牌/安全甩牌/尾盘算底）+ 轻微波动
  if (tier === 'normal') {
    const scored = cands.map((c) => ({
      c,
      s: (isLead
        ? scoreLeadHeuristic(c, view, belief, struct, 'normal')
        : scoreFollowHeuristic(c, view, belief, struct, 'normal')) + (rng() - 0.5) * 12,
    }));
    scored.sort((a, b) => b.s - a.s);
    return scored[0].c;
  }

  // 高手 / 宗师 / 炼狱：先做完整精确启发式排序
  const scored = cands.map((c) => ({
    c,
    h: isLead
      ? scoreLeadHeuristic(c, view, belief, struct, tier)
      : scoreFollowHeuristic(c, view, belief, struct, tier),
  }));
  scored.sort((a, b) => b.h - a.h);

  if (tier === 'hard') {
    return scored[0].c;
  }

  // 宗师 / 炼狱：约束采样蒙特卡洛前瞻（PIMC + 公共随机数 CRN）
  const isHell = tier === 'hell';
  const isEndgame = hand.length <= (isHell ? 11 : 9);
  const topK = Math.min(scored.length, isEndgame ? (isHell ? 8 : 6) : (isHell ? 6 : 5));
  const gapLimit = hand.length <= 4 ? 140 : (isEndgame ? 85 : 52);
  const shortlist = scored.slice(0, topK).filter((item, idx) => idx === 0 || scored[0].h - item.h <= gapLimit);
  if (shortlist.length <= 1) return scored[0].c;

  const targetWorlds = isEndgame ? (isHell ? 42 : 24) : (isHell ? 22 : 14);
  const extraTricks = isEndgame ? 99 : (isHell ? 3 : 2);
  const budgetMs = isHell ? 200 : 120;
  const nowFn = typeof performance !== 'undefined' ? () => performance.now() : () => Date.now();
  const tStart = nowFn();

  const sums = new Float64Array(shortlist.length);
  let doneWorlds = 0;

  // 所有候选在“同一批”采样世界里对比（公共随机数 CRN，大幅降低方差！）
  for (let w = 0; w < targetWorlds; w++) {
    if (w >= 6 && nowFn() - tStart > budgetMs) break;
    const world = sampleWorld(view, belief, rng);
    for (let i = 0; i < shortlist.length; i++) {
      sums[i] += simulateCandidate(world, view, belief, shortlist[i].c, extraTricks);
    }
    doneWorlds++;
  }

  if (doneWorlds === 0) return scored[0].c;

  const hWeight = hand.length <= 4 ? 0.0012 : (isEndgame ? 0.0028 : 0.006);
  let bestIdx = 0;
  let bestTotal = -Infinity;
  for (let i = 0; i < shortlist.length; i++) {
    const avgU = sums[i] / doneWorlds;
    const total = avgU + shortlist[i].h * hWeight;
    if (total > bestTotal) {
      bestTotal = total;
      bestIdx = i;
    }
  }
  return shortlist[bestIdx].c;
}
