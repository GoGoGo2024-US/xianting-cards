// 闲庭纸牌 — 高清矢量扑克牌渲染器、主题与图标
// 兼顾蜘蛛纸牌（纵向堆叠→顶栏横排大角标）与升级（横向堆叠→左栏竖排大角标）

export const SUIT_SYMBOL = { S: '♠', H: '♥', C: '♣', D: '♦', NT: '无主', J: '★' };
export const SUIT_NAME = { S: '黑桃', H: '红桃', C: '梅花', D: '方块', NT: '无主', T: '主牌' };

export const TABLE_THEMES = [
  {
    id: 'emerald',
    name: '翠庭暖木',
    desc: '深翠绒布 · 胡桃木边 · 护眼经典',
    swatch: ['#1D523E', '#13392B', '#5A3B24', '#C9A45C'],
    metaColor: '#163F30',
  },
  {
    id: 'celadon',
    name: '青瓷雅韵',
    desc: '黛青瓷蓝 · 乌木淡金 · 新中式',
    swatch: ['#234B5A', '#16333E', '#2D2A28', '#C8AE76'],
    metaColor: '#1A3A46',
  },
  {
    id: 'sage',
    name: '暖茶柔雾',
    desc: '柔和鼠尾草 · 浅橡木 · 明亮日间',
    swatch: ['#4B6E5D', '#375446', '#8B6B4A', '#DFC186'],
    metaColor: '#3D5C4D',
  },
  {
    id: 'burgundy',
    name: '绛绒书房',
    desc: '低饱和酒红 · 深胡桃 · 复古沉稳',
    swatch: ['#5B2632', '#3D1720', '#4A2F1D', '#CFA863'],
    metaColor: '#451B25',
  },
];

export const CARD_BACKS = [
  { id: 'jade', name: '松翠菱格' },
  { id: 'indigo', name: '黛金云纹' },
  { id: 'crimson', name: '暖绛团花' },
];

export function rankLabel(rank) {
  if (rank === 1 || rank === 14) return 'A';
  if (rank === 11) return 'J';
  if (rank === 12) return 'Q';
  if (rank === 13) return 'K';
  if (rank === 15) return '小王';
  if (rank === 16) return '大王';
  return String(rank);
}

export function cardPoints(card) {
  if (!card || card.suit === 'J') return 0;
  if (card.rank === 5) return 5;
  if (card.rank === 10 || card.rank === 13) return 10;
  return 0;
}

export function suitClass(suit, rank) {
  if (suit === 'J') return rank === 16 ? 's-rj' : 's-bj';
  return `s-${suit.toLowerCase()}`;
}

export function suitSvg(suit, cls = 'pip-svg') {
  if (suit === 'S') {
    return `<svg class="${cls}" viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M12 2.2C9.2 6 3.6 9.8 3.6 14.1c0 2.7 2 4.6 4.4 4.6 1.5 0 2.7-.7 3.3-1.8-.2 1.8-.9 3.4-2.4 4.5h6.2c-1.5-1.1-2.2-2.7-2.4-4.5.6 1.1 1.8 1.8 3.3 1.8 2.4 0 4.4-1.9 4.4-4.6C20.4 9.8 14.8 6 12 2.2z"/></svg>`;
  }
  if (suit === 'H') {
    return `<svg class="${cls}" viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M12 21.4C10.5 20.1 3.2 14.4 3.2 8.7 3.2 5.6 5.5 3.3 8.3 3.3c1.7 0 3 .9 3.7 2.2.7-1.3 2-2.2 3.7-2.2 2.8 0 5.1 2.3 5.1 5.4 0 5.7-7.3 11.4-8.8 12.7z"/></svg>`;
  }
  if (suit === 'C') {
    return `<svg class="${cls}" viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M12 2.6a3.9 3.9 0 0 0-3.5 5.6 3.9 3.9 0 1 0 .6 7.7c.9 0 1.7-.3 2.3-.9-.2 2-.9 3.8-2.4 5h6c-1.5-1.2-2.2-3-2.4-5 .6.6 1.4.9 2.3.9a3.9 3.9 0 1 0 .6-7.7A3.9 3.9 0 0 0 12 2.6z"/></svg>`;
  }
  if (suit === 'D') {
    return `<svg class="${cls}" viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M12 2.1c2.4 3.7 5.2 7 8.1 9.9-2.9 2.9-5.7 6.2-8.1 9.9-2.4-3.7-5.2-7-8.1-9.9C6.8 9.1 9.6 5.8 12 2.1z"/></svg>`;
  }
  return '';
}

function courtArtSvg(rank, suit) {
  const letter = rank === 11 ? 'J' : rank === 12 ? 'Q' : 'K';
  const crown = rank === 13
    ? '<path d="M14 22l-3-10 7 5 6-8 6 8 7-5-3 10H14z" fill="#C9A24B" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round"/><circle cx="24" cy="7.5" r="1.8" fill="#C9A24B"/>'
    : rank === 12
      ? '<path d="M15 22l-2-8 5.5 4 5.5-7 5.5 7 5.5-4-2 8H15z" fill="#D4B060" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round"/><circle cx="13" cy="13" r="1.5" fill="currentColor"/><circle cx="35" cy="13" r="1.5" fill="currentColor"/>'
      : '<path d="M16 22l2-8h12l2 8H16z" fill="#C9A24B" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round"/><path d="M18 14c3-3 9-3 12 0" fill="none" stroke="currentColor" stroke-width="1.4"/>';
  return `
    <div class="c-court">
      <svg viewBox="0 0 48 64" class="court-svg" aria-hidden="true">
        <rect x="2" y="2" width="44" height="60" rx="4" fill="rgba(201,162,75,0.09)" stroke="rgba(182,144,64,0.58)" stroke-width="1.3"/>
        <path d="M6 10V6h4M38 6h4v4M6 54v4h4M38 58h4v-4" fill="none" stroke="rgba(182,144,64,0.75)" stroke-width="1.2"/>
        ${crown}
        <path d="M14 25h20v3c0 7-4.5 12-10 12s-10-5-10-12v-3z" fill="currentColor" opacity="0.14"/>
        <path d="M12 52c1.5-8 6-12 12-12s10.5 4 12 12" fill="currentColor" opacity="0.22" stroke="currentColor" stroke-width="1.3"/>
        <path d="M24 40v12M18 44l6 6 6-6" fill="none" stroke="#B8903C" stroke-width="1.3"/>
        <text x="24" y="36" text-anchor="middle" font-size="13" font-weight="800" fill="currentColor" font-family="Georgia, serif">${letter}</text>
      </svg>
      <span class="court-pip">${suitSvg(suit, 'pip-svg')}</span>
    </div>
  `;
}

function jokerArtSvg(isBig) {
  const accent = isBig ? '#C89B3C' : '#6E8296';
  const fill = isBig ? 'rgba(196,50,53,0.1)' : 'rgba(38,56,78,0.09)';
  return `
    <div class="c-joker-art">
      <svg viewBox="0 0 48 68" class="court-svg" aria-hidden="true">
        <rect x="2" y="2" width="44" height="64" rx="5" fill="${fill}" stroke="${accent}" stroke-width="1.3"/>
        <circle cx="24" cy="30" r="14" fill="none" stroke="${accent}" stroke-width="1" stroke-dasharray="2.5 2.5" opacity="0.75"/>
        <path d="M11 35l-2-13 8.5 6.5L24 14l6.5 14.5L39 22l-2 13H11z" fill="${isBig ? '#D4A43E' : '#8BA0B4'}" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"/>
        <circle cx="9" cy="20" r="2.2" fill="currentColor"/>
        <circle cx="24" cy="12" r="2.6" fill="currentColor"/>
        <circle cx="39" cy="20" r="2.2" fill="currentColor"/>
        <rect x="11" y="35" width="26" height="4.5" rx="2" fill="currentColor"/>
        <path d="M16 49l8-6 8 6-8 6-8-6z" fill="${accent}" opacity="0.85"/>
        <text x="24" y="61" text-anchor="middle" font-size="6.8" font-weight="800" letter-spacing="1.2" fill="currentColor">JOKER</text>
      </svg>
    </div>
  `;
}

// 经典扑克牌 2..10 点数对称坐标（百分比 [x, y, flip]）
const PIP_LAYOUTS = {
  2: [[50, 22], [50, 78, 1]],
  3: [[50, 20], [50, 50], [50, 80, 1]],
  4: [[32, 22], [68, 22], [32, 78, 1], [68, 78, 1]],
  5: [[32, 22], [68, 22], [50, 50], [32, 78, 1], [68, 78, 1]],
  6: [[32, 22], [68, 22], [32, 50], [68, 50], [32, 78, 1], [68, 78, 1]],
  7: [[32, 21], [68, 21], [50, 36], [32, 52], [68, 52], [32, 79, 1], [68, 79, 1]],
  8: [[32, 21], [68, 21], [50, 35], [32, 50], [68, 50], [50, 65, 1], [32, 79, 1], [68, 79, 1]],
  9: [[32, 18], [68, 18], [32, 39], [68, 39], [50, 50], [32, 61, 1], [68, 61, 1], [32, 82, 1], [68, 82, 1]],
  10: [[32, 18], [68, 18], [50, 29], [32, 40], [68, 40], [32, 60, 1], [68, 60, 1], [50, 71, 1], [32, 82, 1], [68, 82, 1]],
};

function centerBodyHtml(card) {
  if (card.suit === 'J') return jokerArtSvg(card.rank === 16);
  const r = card.rank === 14 ? 1 : card.rank;
  if (r === 1) {
    return `<div class="c-ace"><span class="ace-ring"></span>${suitSvg(card.suit, 'ace-svg')}</div>`;
  }
  if (r >= 11 && r <= 13) {
    return courtArtSvg(r, card.suit);
  }
  const coords = PIP_LAYOUTS[r] || [[50, 50]];
  const pips = coords.map(([x, y, flip]) =>
    `<span class="c-pip${flip ? ' is-flip' : ''}" style="left:${x}%;top:${y}%">${suitSvg(card.suit, 'pip-svg')}</span>`
  ).join('');
  return `<div class="c-pips">${pips}</div><div class="c-big-pip">${suitSvg(card.suit, 'pip-svg')}</div>`;
}

/**
 * 渲染单张扑克牌内部 HTML
 * layout: 'spider' (顶部横排角标，适合纵向堆叠) | 'hand' (左侧竖排角标，适合横向堆叠)
 */
export function renderCardInner(card, opts = {}) {
  const {
    layout = 'hand',
    isTrump = false,
    isLevel = false,
    showPoints = false,
    isBottomNew = false,
  } = opts;

  if (card.suit === 'J') {
    const isBig = card.rank === 16;
    const ch1 = isBig ? '大' : '小';
    return `
      <div class="c-corner c-corner-joker">
        <span class="c-jtxt">${ch1}</span>
        <span class="c-jtxt">王</span>
        ${isBottomNew ? '<span class="c-tag c-tag-bot">底</span>' : ''}
      </div>
      ${jokerArtSvg(isBig)}
    `;
  }

  const lbl = rankLabel(card.rank);
  const pts = showPoints ? cardPoints(card) : 0;

  if (layout === 'spider') {
    return `
      <div class="c-head">
        <span class="c-head-left">
          <span class="c-rank${lbl === '10' ? ' is-ten' : ''}">${lbl}</span>
          <span class="c-suit-sm">${suitSvg(card.suit, 'pip-svg')}</span>
        </span>
        <span class="c-suit-rt">${suitSvg(card.suit, 'pip-svg')}</span>
      </div>
      <div class="c-body">${centerBodyHtml(card)}</div>
    `;
  }

  // 'hand' layout (升级：左侧竖排，横向重叠时清晰可见)
  return `
    <div class="c-corner">
      <span class="c-rank${lbl === '10' ? ' is-ten' : ''}">${lbl}</span>
      <span class="c-suit-sm">${suitSvg(card.suit, 'pip-svg')}</span>
      ${isLevel ? '<span class="c-tag c-tag-lvl">主</span>' : isTrump ? '<span class="c-tag c-tag-tr">★</span>' : ''}
      ${pts > 0 ? `<span class="c-tag c-tag-pt">${pts}</span>` : ''}
      ${isBottomNew ? '<span class="c-tag c-tag-bot">底</span>' : ''}
    </div>
    <div class="c-body">${centerBodyHtml(card)}</div>
    <div class="c-corner c-corner-br" aria-hidden="true">
      <span class="c-rank${lbl === '10' ? ' is-ten' : ''}">${lbl}</span>
      <span class="c-suit-sm">${suitSvg(card.suit, 'pip-svg')}</span>
    </div>
  `;
}

export function cardAriaLabel(card) {
  if (!card) return '暗牌';
  if (card.suit === 'J') return card.rank === 16 ? '大王' : '小王';
  return `${SUIT_NAME[card.suit] || ''}${rankLabel(card.rank)}`;
}

export function formatCardShort(card) {
  if (!card) return '';
  if (card.suit === 'J') return card.rank === 16 ? '大王' : '小王';
  return `${SUIT_SYMBOL[card.suit]}${rankLabel(card.rank)}`;
}

/** 简洁优雅的 UI 线性图标 */
export function uiIcon(name, size = 18) {
  const m = {
    back: '<path d="M15 5l-7 7 7 7" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"/>',
    undo: '<path d="M9 8L4.5 12.5 9 17M5 12.5h9.5a5 5 0 0 1 0 10H13" transform="translate(0,-2.5)" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>',
    hint: '<path d="M9.5 18h5m-4 3h3M12 3a6 6 0 0 0-3.6 10.8c.7.6 1.1 1.3 1.2 2.2h4.8c.1-.9.5-1.6 1.2-2.2A6 6 0 0 0 12 3z" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"/>',
    refresh: '<path d="M19.5 12a7.5 7.5 0 1 1-2.2-5.3L20 9.4M20 4.5v5h-5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>',
    plus: '<path d="M12 5v14M5 12h14" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/>',
    gear: '<circle cx="12" cy="12" r="3" fill="none" stroke="currentColor" stroke-width="1.9"/><path d="M12 2.8v2.3M12 18.9v2.3M5.5 5.5l1.6 1.6M16.9 16.9l1.6 1.6M2.8 12h2.3M18.9 12h2.3M5.5 18.5l1.6-1.6M16.9 7.1l1.6-1.6" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>',
    trophy: '<path d="M7 4h10v5a5 5 0 0 1-10 0V4zM7 6H4.5a2 2 0 0 0 0 4H7M17 6h2.5a2 2 0 0 1 0 4H17M12 14v4M8 20h8" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"/>',
    book: '<path d="M4 5.5A2.5 2.5 0 0 1 6.5 3H19v16H6.5A2.5 2.5 0 0 0 4 21.5v-16zM4 19.5A2.5 2.5 0 0 1 6.5 17H19" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linejoin="round"/>',
    eye: '<path d="M2.5 12s3.5-6 9.5-6 9.5 6 9.5 6-3.5 6-9.5 6-9.5-6-9.5-6z" fill="none" stroke="currentColor" stroke-width="1.9"/><circle cx="12" cy="12" r="2.8" fill="none" stroke="currentColor" stroke-width="1.9"/>',
    history: '<path d="M4 12a8 8 0 1 0 2.3-5.6L4 8.8M4 4.2v4.6h4.6M12 8v4.2l2.8 1.6" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"/>',
    layers: '<rect x="5" y="4" width="11" height="15" rx="2" fill="none" stroke="currentColor" stroke-width="1.8"/><path d="M9 19v1a1 1 0 0 0 1 1h8a1 1 0 0 0 1-1V8a1 1 0 0 0-1-1h-1" fill="none" stroke="currentColor" stroke-width="1.8"/>',
    volume: '<path d="M4 9.5h3.5L12.5 5v14l-5-4.5H4v-5zm12-1.2a5.2 5.2 0 0 1 0 7.4" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"/>',
    mute: '<path d="M4 9.5h3.5L12.5 5v14l-5-4.5H4v-5zM16 9.5l4.5 5M20.5 9.5l-4.5 5" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"/>',
    close: '<path d="M6 6l12 12M18 6L6 18" stroke="currentColor" stroke-width="2.1" stroke-linecap="round"/>',
    download: '<path d="M12 4v10.5m0 0-3.8-3.8m3.8 3.8 3.8-3.8M5 17v1.5A1.5 1.5 0 0 0 6.5 20h11a1.5 1.5 0 0 0 1.5-1.5V17" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"/>',
    share: '<path d="M12 3v12m0-12-3.5 3.5M12 3l3.5 3.5M6 10.5H5a1.5 1.5 0 0 0-1.5 1.5v7A1.5 1.5 0 0 0 5 20.5h14a1.5 1.5 0 0 0 1.5-1.5v-7a1.5 1.5 0 0 0-1.5-1.5h-1" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"/>',
    crown: '<path d="M3.5 18h17l1.2-9-5 3.6L12 5l-4.7 7.6-5-3.6 1.2 9z" fill="currentColor"/>',
    check: '<path d="M5 12.5l4.5 4.5L19 7.5" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round"/>',
    play: '<path d="M8 5.2v13.6l10.5-6.8L8 5.2z" fill="currentColor"/>',
    pause: '<rect x="6.5" y="5.5" width="4" height="13" rx="1" fill="currentColor"/><rect x="13.5" y="5.5" width="4" height="13" rx="1" fill="currentColor"/>',
    fast: '<path d="M5 6l7 6-7 6V6zm8 0l7 6-7 6V6z" fill="currentColor"/>',
  };
  return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" aria-hidden="true" focusable="false">${m[name] || ''}</svg>`;
}
