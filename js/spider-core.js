// 闲庭纸牌 — 蜘蛛纸牌核心逻辑（5 档难度、高阻挡极难发牌、智能提示、撤销、自动收牌）

export const SPIDER_DIFFICULTIES = [
  {
    id: 'easy',
    name: '简单',
    badge: '单花色',
    suits: ['S'],
    maxUndo: Infinity,
    maxHints: Infinity,
    undoPenalty: 0,
    candidates: 18,
    desc: '全黑桃顺畅牌局，轻松上手，无限撤销与提示',
  },
  {
    id: 'normal',
    name: '普通',
    badge: '双花色',
    suits: ['S', 'H'],
    maxUndo: Infinity,
    maxHints: Infinity,
    undoPenalty: 0,
    candidates: 10,
    desc: '黑红双色经典手感，兼顾趣味与腾挪策略',
  },
  {
    id: 'hard',
    name: '困难',
    badge: '四花色',
    suits: ['S', 'H', 'C', 'D'],
    maxUndo: Infinity,
    maxHints: Infinity,
    undoPenalty: 1,
    candidates: 8,
    desc: '纯正四花色随机局，考验空列规划与拆借',
  },
  {
    id: 'master',
    name: '大师',
    badge: '四色·极难',
    suits: ['S', 'H', 'C', 'D'],
    maxUndo: Infinity,
    maxHints: 3,
    undoPenalty: 2,
    candidates: 45,
    desc: '高阻挡交错四色局（K/Q 压浅层、极少自然顺连），保留撤销供深度推演，限 3 次提示',
  },
  {
    id: 'hell',
    name: '炼狱',
    badge: '四色·绝境',
    suits: ['S', 'H', 'C', 'D'],
    maxUndo: 3,
    maxHints: 0,
    undoPenalty: 5,
    candidates: 360,
    desc: '极限高阻挡四色局 · 禁用提示 · 每局仅限 3 次撤销，一步错步步险',
  },
];

export function getSpiderDiff(id) {
  return SPIDER_DIFFICULTIES.find((d) => d.id === id) || SPIDER_DIFFICULTIES[1];
}

export function makeRng(seed) {
  let a = (Number(seed) >>> 0) || 1;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function randomSeed() {
  return 100000 + Math.floor(Math.random() * 899999);
}

function buildShuffledDeck(suits, rng) {
  const setsPerSuit = 8 / suits.length;
  const deck = [];
  let id = 1;
  for (const suit of suits) {
    for (let s = 0; s < setsPerSuit; s++) {
      for (let rank = 1; rank <= 13; rank++) {
        deck.push({ id: id++, suit, rank, faceUp: false });
      }
    }
  }
  for (let i = deck.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    const tmp = deck[i];
    deck[i] = deck[j];
    deck[j] = tmp;
  }
  return deck;
}

function dealFromDeck(deck) {
  const cols = Array.from({ length: 10 }, () => []);
  let p = 0;
  // 前 4 列 6 张，后 6 列 5 张，共 54 张；每列最后一张翻开
  for (let c = 0; c < 10; c++) {
    const count = c < 4 ? 6 : 5;
    for (let i = 0; i < count; i++) {
      const card = { ...deck[p++], faceUp: i === count - 1 };
      cols[c].push(card);
    }
  }
  // 剩余 50 张分成 5 组，每组 10 张
  const stock = [];
  for (let g = 0; g < 5; g++) {
    stock.push(deck.slice(p, p + 10).map((c) => ({ ...c, faceUp: false })));
    p += 10;
  }
  return { cols, stock };
}

/**
 * 评估一局蜘蛛纸牌的真实阻挡难度（分数越高越难）。
 * 全部为合法完整 104 张随机牌局筛选，绝不缺牌或修改规则。
 */
export function evaluateDealHardness(cols, stock) {
  const tops = cols.map((c) => c[c.length - 1]);
  let sameSuitMoves = 0;
  let anyMoves = 0;
  let topKings = 0;
  let topAces = 0;
  let secondKings = 0;

  for (let i = 0; i < 10; i++) {
    const a = tops[i];
    if (a.rank === 13) topKings++;
    if (a.rank === 1) topAces++;
    const sec = cols[i][cols[i].length - 2];
    if (sec && sec.rank === 13) secondKings++;
    for (let j = 0; j < 10; j++) {
      if (i === j) continue;
      const b = tops[j];
      if (b.rank === a.rank + 1) {
        anyMoves++;
        if (b.suit === a.suit) sameSuitMoves++;
      }
    }
  }

  let score = 0;
  // 开局同色直连越少越难
  score -= sameSuitMoves * 32;
  score -= anyMoves * 6.5;
  // K 占列与 A 封底
  score += topKings * 15;
  score += topAces * 5.5;

  // 列内结构：浅层高牌堵门、短列（后6列）藏 K 阻碍腾空列、花色高度交错、少自然同色顺降
  let shortColsWithK = 0;
  let colsWithK = 0;
  for (let c = 0; c < 10; c++) {
    const col = cols[c];
    const len = col.length;
    const isShort = c >= 4;
    if (col.some((x) => x.rank === 13)) {
      colsWithK++;
      if (isShort) shortColsWithK++;
    }
    for (let i = 0; i < len - 1; i++) {
      const cur = col[i];
      const nxt = col[i + 1];
      if (cur.suit !== nxt.suit) score += 2.4;
      if (cur.rank === nxt.rank + 1) {
        score -= cur.suit === nxt.suit ? 16 : 4.5;
      }
      // 浅层暗牌（离顶 1~2 张）
      const depthFromTop = len - 1 - i;
      if (depthFromTop === 1) {
        if (cur.rank === 13) score += isShort ? 16 : 11;
        else if (cur.rank === 12) score += 6.5;
        else if (cur.rank === 11) score += 3;
      } else if (depthFromTop === 2) {
        if (cur.rank === 13) score += isShort ? 11 : 7;
        else if (cur.rank === 12) score += 4;
      }
      // 短列里藏 K 极难开出第一个空列
      if (isShort && cur.rank === 13) score += 6;
      // 底层深埋 A/2/3 与关键低牌
      if (i <= 1 && cur.rank <= 3) score += 3.8;
      // 同列中大牌压在小牌上方（逆序阻挡）
      if (nxt.rank > cur.rank && depthFromTop <= 3) score += 1.6;
    }
  }
  score += shortColsWithK * 9 + colsWithK * 4;

  // 发牌堆前 3 轮的打断度（高牌 K/Q 与 A 密集、花色分散、少同色顺接）
  for (let g = 0; g < stock.length; g++) {
    const batch = stock[g];
    const w = g < 3 ? 1.25 : 0.65;
    const suitCounts = { S: 0, H: 0, C: 0, D: 0 };
    for (let i = 0; i < batch.length; i++) {
      const card = batch[i];
      suitCounts[card.suit] = (suitCounts[card.suit] || 0) + 1;
      if (card.rank === 13) score += 4.2 * w;
      else if (card.rank === 1) score += 2.8 * w;
      // 第一轮发牌若正好同色接在开局明牌上，会显著变简单
      if (g === 0 && tops[i].rank === card.rank + 1) {
        score -= tops[i].suit === card.suit ? 18 : 5;
      }
    }
    const distinct = Object.values(suitCounts).filter((v) => v > 0).length;
    score += distinct * 2.5 * w;
  }

  return { score, anyMoves, sameSuitMoves, topKings, secondKings, shortColsWithK };
}

/**
 * 按难度与牌局编号生成确定性牌局
 */
export function createSpiderGame(diffId = 'normal', seedInput = null) {
  const cfg = getSpiderDiff(diffId);
  const seed = seedInput !== null && Number.isFinite(Number(seedInput))
    ? Math.max(1, Math.floor(Math.abs(Number(seedInput))) % 10000000)
    : randomSeed();

  let diffHash = 2166136261;
  for (let i = 0; i < cfg.id.length; i++) {
    diffHash = Math.imul(diffHash ^ cfg.id.charCodeAt(i), 16777619) >>> 0;
  }
  const masterRng = makeRng((seed ^ diffHash) >>> 0);
  let chosen = null;
  let chosenMetric = null;

  for (let i = 0; i < cfg.candidates; i++) {
    const subSeed = Math.floor(masterRng() * 0xffffffff) >>> 0;
    const deck = buildShuffledDeck(cfg.suits, makeRng(subSeed));
    const deal = dealFromDeck(deck);
    const m = evaluateDealHardness(deal.cols, deal.stock);

    if (cfg.id === 'easy') {
      // 选最顺畅、开局有效步多且 K 少的局
      if (!chosen || m.score < chosenMetric.score) {
        chosen = deal;
        chosenMetric = m;
      }
    } else if (cfg.id === 'normal') {
      // 均衡偏顺，确保开局至少 3 步
      const ok = m.anyMoves >= 3 && m.topKings <= 2;
      if (!chosen || (ok && (chosenMetric.anyMoves < 3 || m.score < chosenMetric.score))) {
        chosen = deal;
        chosenMetric = m;
      }
    } else if (cfg.id === 'hard') {
      // 经典四色随机，仅避开开局完全 0~1 步的枯燥局
      if (m.anyMoves >= 2) {
        chosen = deal;
        chosenMetric = m;
        break;
      }
      if (!chosen) { chosen = deal; chosenMetric = m; }
    } else if (cfg.id === 'master') {
      // 高阻挡四色极难局：保留至少 2 步开局活路，避免 8 张 K 全封顶的畸形局
      const ok = m.anyMoves >= 2 && m.anyMoves <= 5 && m.sameSuitMoves <= 1 && m.topKings <= 3 && (m.topKings + m.secondKings) <= 5;
      if (ok && (!chosen || !chosenMetric._ok || m.score > chosenMetric.score)) {
        chosen = deal;
        chosenMetric = { ...m, _ok: true };
      } else if (!chosen) {
        chosen = deal;
        chosenMetric = { ...m, _ok: false };
      }
    } else {
      // 'hell'：极限阻挡四色绝境局（开局 0 同色直连、1~4 步跨色挪动、从 360 副中挑阻挡分最高者）
      const ok = m.anyMoves >= 1 && m.anyMoves <= 4 && m.sameSuitMoves === 0 && m.topKings >= 1 && m.topKings <= 4 && (m.topKings + m.secondKings) <= 6;
      const rank = ok ? 1 : (m.anyMoves >= 1 ? 0 : -1);
      const curRank = chosenMetric ? chosenMetric._rank : -2;
      if (!chosen || rank > curRank || (rank === curRank && m.score > chosenMetric.score)) {
        chosen = deal;
        chosenMetric = { ...m, _rank: rank };
      }
    }
  }

  return {
    diff: cfg.id,
    seed,
    hardness: Math.round(chosenMetric.score),
    cols: chosen.cols,
    stock: chosen.stock,
    completed: [], // 已收齐的花色数组，长度 8 即通关
    score: 500,
    moves: 0,
    undosUsed: 0,
    hintsUsed: 0,
    elapsedSec: 0,
    won: false,
    history: [],
    lastMove: null, // { fromCol, toCol, cardId }
  };
}

/** 返回某列中从底部开始可整叠移动的最小下标（同花色严格递减明牌） */
export function getMovableStartIndex(col) {
  if (!col.length) return 0;
  let i = col.length - 1;
  while (i > 0) {
    const prev = col[i - 1];
    const cur = col[i];
    if (!prev.faceUp || prev.suit !== cur.suit || prev.rank !== cur.rank + 1) break;
    i--;
  }
  return i;
}

export function canPickUp(state, colIdx, cardIdx) {
  const col = state.cols[colIdx];
  if (!col || cardIdx < 0 || cardIdx >= col.length) return false;
  if (!col[cardIdx].faceUp) return false;
  return cardIdx >= getMovableStartIndex(col);
}

export function canDropOn(state, fromCol, fromIdx, toCol) {
  if (fromCol === toCol || toCol < 0 || toCol >= 10) return false;
  if (!canPickUp(state, fromCol, fromIdx)) return false;
  const movingTop = state.cols[fromCol][fromIdx];
  const dst = state.cols[toCol];
  if (dst.length === 0) return true;
  const dstTop = dst[dst.length - 1];
  return dstTop.faceUp && dstTop.rank === movingTop.rank + 1;
}

function cloneSnapshot(state) {
  return {
    cols: state.cols.map((col) => col.map((c) => ({ ...c }))),
    stock: state.stock.map((grp) => grp.map((c) => ({ ...c }))),
    completed: state.completed.slice(),
    score: state.score,
    moves: state.moves,
    lastMove: state.lastMove ? { ...state.lastMove } : null,
  };
}

function checkAndRemoveComplete(state, colIdx) {
  const col = state.cols[colIdx];
  if (col.length < 13) return null;
  const start = col.length - 13;
  const suit = col[start].suit;
  if (!col[start].faceUp || col[start].rank !== 13) return null;
  for (let k = 0; k < 13; k++) {
    const c = col[start + k];
    if (!c.faceUp || c.suit !== suit || c.rank !== 13 - k) return null;
  }
  col.splice(start, 13);
  state.completed.push(suit);
  state.score += 100;
  let flipped = false;
  if (col.length > 0 && !col[col.length - 1].faceUp) {
    col[col.length - 1].faceUp = true;
    flipped = true;
  }
  if (state.completed.length === 8) {
    state.won = true;
  }
  return { colIdx, suit, flipped };
}

export function applyMove(state, fromCol, fromIdx, toCol, recordHistory = true) {
  if (state.won || !canDropOn(state, fromCol, fromIdx, toCol)) {
    return { ok: false };
  }
  if (recordHistory) {
    state.history.push(cloneSnapshot(state));
    if (state.history.length > 200) state.history.shift();
  }
  const src = state.cols[fromCol];
  const moving = src.splice(fromIdx);
  state.cols[toCol].push(...moving);

  let flippedSrc = false;
  if (src.length > 0 && !src[src.length - 1].faceUp) {
    src[src.length - 1].faceUp = true;
    flippedSrc = true;
  }

  state.moves += 1;
  state.score = Math.max(0, state.score - 1);
  state.lastMove = { fromCol, toCol, cardId: moving[0].id };

  const completedRun = checkAndRemoveComplete(state, toCol);
  return {
    ok: true,
    movedCount: moving.length,
    flippedSrc,
    completedRun,
    won: state.won,
  };
}

export function canDealStock(state) {
  if (state.won || state.stock.length === 0) {
    return { ok: false, reason: 'no-stock', emptyCols: [] };
  }
  const emptyCols = [];
  let totalCards = 0;
  for (let c = 0; c < 10; c++) {
    const n = state.cols[c].length;
    totalCards += n;
    if (n === 0) emptyCols.push(c);
  }
  // 标准规则：有空列不可发牌（除非桌面剩余总牌数不足 10 张）
  if (emptyCols.length > 0 && totalCards >= 10) {
    return { ok: false, reason: 'empty-col', emptyCols };
  }
  return { ok: true, reason: null, emptyCols: [] };
}

export function dealStock(state, recordHistory = true) {
  const chk = canDealStock(state);
  if (!chk.ok) return chk;
  if (recordHistory) {
    state.history.push(cloneSnapshot(state));
    if (state.history.length > 200) state.history.shift();
  }
  const batch = state.stock.shift();
  const completedRuns = [];
  for (let c = 0; c < 10 && c < batch.length; c++) {
    state.cols[c].push({ ...batch[c], faceUp: true });
  }
  for (let c = 0; c < 10; c++) {
    const res = checkAndRemoveComplete(state, c);
    if (res) completedRuns.push(res);
  }
  state.moves += 1;
  state.lastMove = null;
  return { ok: true, completedRuns, won: state.won };
}

export function canUndo(state) {
  const cfg = getSpiderDiff(state.diff);
  return !state.won && state.history.length > 0 && state.undosUsed < cfg.maxUndo;
}

export function undoMove(state) {
  const cfg = getSpiderDiff(state.diff);
  if (state.won || state.history.length === 0) return { ok: false, reason: 'empty' };
  if (state.undosUsed >= cfg.maxUndo) return { ok: false, reason: 'limit' };
  const snap = state.history.pop();
  state.cols = snap.cols;
  state.stock = snap.stock;
  state.completed = snap.completed;
  state.moves = snap.moves + 1;
  state.score = Math.max(0, snap.score - cfg.undoPenalty);
  state.lastMove = snap.lastMove;
  state.undosUsed += 1;
  return { ok: true };
}

function sameSuitTailLen(col) {
  if (!col.length) return 0;
  return col.length - getMovableStartIndex(col);
}

/**
 * 智能提示：按策略价值排序，过滤无意义拆同色串与原地横跳
 */
export function getRankedMoves(state, { allowNeutral = false } = {}) {
  const moves = [];
  const emptyCols = [];
  for (let c = 0; c < 10; c++) if (state.cols[c].length === 0) emptyCols.push(c);

  for (let fromCol = 0; fromCol < 10; fromCol++) {
    const src = state.cols[fromCol];
    if (!src.length) continue;
    const minIdx = getMovableStartIndex(src);

    for (let fromIdx = minIdx; fromIdx < src.length; fromIdx++) {
      const top = src[fromIdx];
      const runLen = src.length - fromIdx;
      const under = fromIdx > 0 ? src[fromIdx - 1] : null;
      const splitsSameSuit = under && under.faceUp && under.suit === top.suit && under.rank === top.rank + 1;
      const revealsHidden = under && !under.faceUp;
      const freesCol = fromIdx === 0;
      const underIsOffSeq = under && under.faceUp && under.rank === top.rank + 1 && under.suit !== top.suit;

      let addedEmpty = false;
      for (let toCol = 0; toCol < 10; toCol++) {
        if (toCol === fromCol) continue;
        const dst = state.cols[toCol];
        if (dst.length === 0) {
          if (addedEmpty || freesCol || splitsSameSuit) continue;
          addedEmpty = true;
          let weight = revealsHidden ? 135 : 18;
          // 优先把 K 放入空列以腾出下方暗牌或牌列
          if (top.rank === 13 && revealsHidden) weight += 30;
          if (!revealsHidden && !allowNeutral) {
            // 若下方不是暗牌，只有能把下方同色串露出来接别处时才算有意义
            const underCanMove = under && state.cols.some((oc, oi) =>
              oi !== fromCol && oc.length > 0 && oc[oc.length - 1].rank === under.rank + 1
            );
            if (!underCanMove) continue;
            weight = 52;
          }
          moves.push({ fromCol, fromIdx, toCol, weight, kind: 'empty', revealsHidden, freesCol });
          continue;
        }

        const dstTop = dst[dst.length - 1];
        if (dstTop.rank !== top.rank + 1) continue;
        const sameSuit = dstTop.suit === top.suit;
        const dstRun = sameSuitTailLen(dst);

        if (splitsSameSuit) {
          // 只有能立刻凑齐 13 张，或合并成严格更长的同色串时才考虑拆同色串
          if (!sameSuit) continue;
          const srcParentRun = src.length - minIdx;
          if (dstRun + runLen < 13 && dstRun + runLen <= srcParentRun) continue;
        }

        if (!sameSuit && !revealsHidden && !freesCol && underIsOffSeq && !allowNeutral) {
          // 避免在两张异色大1点牌之间毫无意义地横跳（除非能解放下方牌去同色合并）
          const underSameSuitTarget = state.cols.some((oc, oi) =>
            oi !== fromCol && oi !== toCol && oc.length > 0 &&
            oc[oc.length - 1].suit === under.suit && oc[oc.length - 1].rank === under.rank + 1
          );
          if (!underSameSuitTarget) continue;
        }

        let weight = 0;
        if (sameSuit && dstRun + runLen === 13) {
          weight = 1200;
        } else if (sameSuit) {
          weight = 260 + (dstRun + runLen) * 9 + (revealsHidden ? 150 : 0) + (freesCol ? 120 : 0);
        } else {
          weight = (revealsHidden ? 190 : freesCol ? 155 : 42) + runLen * 2 - dstRun * 3;
          if (revealsHidden) {
            // 优先翻开暗牌较少的列，更快开出空列
            const hiddenCnt = src.filter((c) => !c.faceUp).length;
            weight += Math.max(0, 6 - hiddenCnt) * 6;
          }
        }

        // 轻度惩罚刚走完立刻退回原位
        if (state.lastMove && state.lastMove.cardId === top.id && state.lastMove.fromCol === toCol) {
          weight -= 220;
        }

        moves.push({ fromCol, fromIdx, toCol, weight, kind: sameSuit ? 'same' : 'off', revealsHidden, freesCol });
      }
    }
  }

  moves.sort((a, b) => b.weight - a.weight);
  return moves;
}

/** 单击某张牌时的最佳自动落点 */
export function findBestTapTarget(state, fromCol, fromIdx) {
  if (!canPickUp(state, fromCol, fromIdx)) return -1;
  const top = state.cols[fromCol][fromIdx];
  const src = state.cols[fromCol];
  const candidates = [];

  for (let toCol = 0; toCol < 10; toCol++) {
    if (!canDropOn(state, fromCol, fromIdx, toCol)) continue;
    const dst = state.cols[toCol];
    let score = 0;
    if (dst.length === 0) {
      score = fromIdx === 0 ? -50 : 10;
    } else {
      const dstTop = dst[dst.length - 1];
      const dstRun = sameSuitTailLen(dst);
      if (dstTop.suit === top.suit) {
        score = 500 + dstRun * 15;
        if (dstRun + (src.length - fromIdx) === 13) score += 1000;
      } else {
        // 异色时优先压在较短、非长同色龙的列上，减少破坏
        score = 120 - dstRun * 8;
      }
    }
    if (state.lastMove && state.lastMove.cardId === top.id && state.lastMove.fromCol === toCol) {
      score -= 80;
    }
    candidates.push({ toCol, score });
  }
  if (!candidates.length) return -1;
  candidates.sort((a, b) => b.score - a.score);
  return candidates[0].toCol;
}

export function countHiddenCards(state) {
  let n = 0;
  for (const col of state.cols) for (const c of col) if (!c.faceUp) n++;
  return n;
}
