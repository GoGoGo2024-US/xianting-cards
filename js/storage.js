// 闲庭纸牌 — 安全本地存储（偏好设置、分难度战绩、双游戏断点续玩存档）

const KEY = 'xianting_cards_v1';

const SPIDER_DIFFS = ['easy', 'normal', 'hard', 'master', 'hell'];
const SJ_DIFFS = ['easy', 'normal', 'hard', 'master', 'hell'];

function emptySpiderStat() {
  return { played: 0, won: 0, bestScore: 0, bestMoves: null, bestTime: null, streak: 0, maxStreak: 0 };
}

function emptySjStat() {
  return { rounds: 0, won: 0, matchesWon: 0, maxLevel: 2, kouDi: 0, daGuang: 0 };
}

function defaultData() {
  const spiderStats = {};
  for (const d of SPIDER_DIFFS) spiderStats[d] = emptySpiderStat();
  const sjStats = {};
  for (const d of SJ_DIFFS) sjStats[d] = emptySjStat();

  return {
    version: 1,
    prefs: {
      theme: 'emerald',
      cardBack: 'jade',
      fourColor: false,
      largeText: false,
      sound: true,
      volume: 0.72,
      spiderDiff: 'normal',
      spiderTapMove: true,
      sjDiff: 'normal',
      sjSpeed: 'normal', // 'slow' | 'normal' | 'fast'
      sjShowPoints: true,
      sjThrowPenalty: 10, // 10 | 0
      sjMustPlay: 'A', // 'none' | 'A' | '510KA' | '2510JKA'
      sjKouDiMode: 'standard', // 'standard' (2/4/8/16) | 'mild' (2/4/6/8)
      sjStartLevel: 2,
      sjUnderdog: false, // 明确可选：逆风发牌（给对手略好起手，默认关闭，纯公平）
    },
    spiderStats,
    sjStats,
    spiderSave: null,
    sjSave: null,
  };
}

class Storage {
  constructor() {
    this.mem = null;
    this.data = this._load();
  }

  _load() {
    const base = defaultData();
    try {
      const raw = window.localStorage.getItem(KEY);
      if (!raw) return base;
      const p = JSON.parse(raw);
      if (!p || typeof p !== 'object') return base;
      const spiderStats = { ...base.spiderStats };
      for (const d of SPIDER_DIFFS) {
        if (p.spiderStats?.[d]) spiderStats[d] = { ...emptySpiderStat(), ...p.spiderStats[d] };
      }
      const sjStats = { ...base.sjStats };
      for (const d of SJ_DIFFS) {
        if (p.sjStats?.[d]) sjStats[d] = { ...emptySjStat(), ...p.sjStats[d] };
      }
      return {
        ...base,
        prefs: { ...base.prefs, ...(p.prefs || {}) },
        spiderStats,
        sjStats,
        spiderSave: p.spiderSave || null,
        sjSave: p.sjSave || null,
      };
    } catch (_) {
      return this.mem || base;
    }
  }

  save() {
    this.mem = this.data;
    try {
      window.localStorage.setItem(KEY, JSON.stringify(this.data));
    } catch (_) { /* ignore quota / private mode */ }
  }

  get prefs() {
    return this.data.prefs;
  }

  setPref(k, v) {
    this.data.prefs[k] = v;
    this.save();
  }

  saveSpider(snapshot) {
    this.data.spiderSave = snapshot;
    this.save();
  }

  clearSpiderSave() {
    this.data.spiderSave = null;
    this.save();
  }

  recordSpiderResult(diff, { won, score, moves, timeSec }) {
    const st = this.data.spiderStats[diff] || emptySpiderStat();
    st.played += 1;
    if (won) {
      st.won += 1;
      st.streak += 1;
      st.maxStreak = Math.max(st.maxStreak, st.streak);
      st.bestScore = Math.max(st.bestScore, score);
      if (st.bestMoves === null || moves < st.bestMoves) st.bestMoves = moves;
      if (st.bestTime === null || timeSec < st.bestTime) st.bestTime = timeSec;
    } else {
      st.streak = 0;
    }
    this.data.spiderStats[diff] = st;
    this.save();
  }

  saveShengji(snapshot) {
    this.data.sjSave = snapshot;
    this.save();
  }

  clearShengjiSave() {
    this.data.sjSave = null;
    this.save();
  }

  recordSjRound(diff, { won, matchWon = false, ourLevel = 2, kouDi = false, daGuang = false }) {
    const st = this.data.sjStats[diff] || emptySjStat();
    st.rounds += 1;
    if (won) st.won += 1;
    if (matchWon) st.matchesWon += 1;
    st.maxLevel = Math.max(st.maxLevel, ourLevel);
    if (kouDi) st.kouDi += 1;
    if (daGuang) st.daGuang += 1;
    this.data.sjStats[diff] = st;
    this.save();
  }

  resetStats() {
    const base = defaultData();
    this.data.spiderStats = base.spiderStats;
    this.data.sjStats = base.sjStats;
    this.save();
  }
}

export const storage = new Storage();
