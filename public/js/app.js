// 闲庭纸牌 — 主入口、游戏大厅、全局弹窗（设置/战绩/规则/安装）、主题与 PWA 注册

import { audio } from './audio.js';
import { storage } from './storage.js';
import {
  TABLE_THEMES,
  CARD_BACKS,
  rankLabel,
  suitClass,
  renderCardInner,
  uiIcon,
} from './cards.js';
import { SPIDER_DIFFICULTIES, getSpiderDiff } from './spider-core.js';
import { SJ_DIFFICULTIES, getSjDiff } from './shengji-ai.js';
import { SpiderUI, formatDuration } from './spider-ui.js';
import { ShengjiUI } from './shengji-ui.js';

const el = {
  lobby: document.getElementById('view-lobby'),
  spider: document.getElementById('view-spider'),
  shengji: document.getElementById('view-shengji'),
  modalRoot: document.getElementById('modal-root'),
  toastRoot: document.getElementById('toast-root'),
  confettiRoot: document.getElementById('confetti-root'),
  metaTheme: document.getElementById('meta-theme-color'),
};

let currentView = 'lobby';
let activeModalClose = null;
let toastTimer = null;
let deferredInstallPrompt = null;

function isStandalone() {
  return Boolean(
    window.matchMedia?.('(display-mode: standalone)').matches ||
    window.navigator.standalone === true
  );
}

function applyAppearance() {
  const p = storage.prefs;
  const html = document.documentElement;
  const theme = TABLE_THEMES.find((t) => t.id === p.theme) || TABLE_THEMES[0];
  html.dataset.theme = theme.id;
  html.dataset.back = CARD_BACKS.some((b) => b.id === p.cardBack) ? p.cardBack : 'jade';
  html.dataset.fourColor = p.fourColor ? 'true' : 'false';
  html.dataset.largeText = p.largeText ? 'true' : 'false';
  if (el.metaTheme) el.metaTheme.setAttribute('content', theme.metaColor);
  audio.configure({ enabled: Boolean(p.sound), volume: Number(p.volume) });
}

function toast(msg, kind = 'info', ms = 2200) {
  if (toastTimer) clearTimeout(toastTimer);
  el.toastRoot.innerHTML = `<div class="toast is-${kind}">${msg}</div>`;
  const node = el.toastRoot.firstElementChild;
  void node.offsetWidth;
  node.classList.add('is-show');
  toastTimer = window.setTimeout(() => {
    node.classList.remove('is-show');
    window.setTimeout(() => {
      if (el.toastRoot.firstElementChild === node) el.toastRoot.innerHTML = '';
    }, 240);
  }, ms);
}

function confetti(count = 48) {
  const colors = ['#D9B462', '#F3DF9E', '#C24646', '#F8F2E4', '#86B89A', '#B88D3B'];
  const frag = document.createDocumentFragment();
  for (let i = 0; i < count; i++) {
    const piece = document.createElement('span');
    piece.className = 'confetti-piece';
    const left = 6 + Math.random() * 88;
    const delay = Math.random() * 0.45;
    const dur = 1.8 + Math.random() * 1.4;
    const drift = (Math.random() - 0.5) * 180;
    const rot = (Math.random() > 0.5 ? 1 : -1) * (360 + Math.random() * 540);
    const w = 6 + Math.random() * 5;
    const h = 9 + Math.random() * 7;
    piece.style.cssText = `left:${left}%;width:${w}px;height:${h}px;background:${colors[i % colors.length]};--dx:${drift}px;--rot:${rot}deg;animation-delay:${delay}s;animation-duration:${dur}s;`;
    frag.appendChild(piece);
  }
  el.confettiRoot.innerHTML = '';
  el.confettiRoot.appendChild(frag);
  window.setTimeout(() => { el.confettiRoot.innerHTML = ''; }, 3800);
}

function closeModal() {
  if (el.modalRoot.hidden) return;
  const cb = activeModalClose;
  activeModalClose = null;
  el.modalRoot.classList.remove('is-open');
  el.modalRoot.hidden = true;
  el.modalRoot.innerHTML = '';
  if (typeof cb === 'function') cb();
}

function openModal({ title, bodyHtml, width = 500, dismissible = true, onMount = null, onClose = null }) {
  activeModalClose = onClose;
  el.modalRoot.innerHTML = `
    <div class="modal-backdrop" data-backdrop>
      <div class="modal-card" role="dialog" aria-modal="true" aria-labelledby="modal-title" style="--mw:${width}px">
        <div class="modal-head">
          <h2 class="modal-title" id="modal-title">${title}</h2>
          ${dismissible ? `<button type="button" class="modal-close" data-close aria-label="关闭">${uiIcon('close', 20)}</button>` : ''}
        </div>
        <div class="modal-body">${bodyHtml}</div>
      </div>
    </div>
  `;
  el.modalRoot.hidden = false;
  void el.modalRoot.offsetWidth;
  el.modalRoot.classList.add('is-open');

  if (dismissible) {
    el.modalRoot.querySelector('[data-close]')?.addEventListener('click', () => {
      audio.play('click');
      closeModal();
    });
    el.modalRoot.querySelector('[data-backdrop]')?.addEventListener('click', (e) => {
      if (e.target.hasAttribute('data-backdrop')) closeModal();
    });
  }
  if (typeof onMount === 'function') {
    onMount(el.modalRoot.querySelector('.modal-card'));
  }
}

window.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && !el.modalRoot.hidden) {
    if (el.modalRoot.querySelector('[data-close]')) closeModal();
  }
});

const host = {
  goLobby: () => showView('lobby'),
  openSettings: () => openSettingsModal(),
  openModal,
  closeModal,
  toast,
  confetti,
  onSaveChanged: () => {
    if (currentView === 'lobby') renderLobby();
  },
};

const spiderUI = new SpiderUI(el.spider, host);
const shengjiUI = new ShengjiUI(el.shengji, host);

function showView(name) {
  currentView = name;
  document.documentElement.dataset.view = name;
  const map = { lobby: el.lobby, spider: el.spider, shengji: el.shengji };
  for (const [k, node] of Object.entries(map)) {
    const on = k === name;
    node.hidden = !on;
    node.classList.toggle('is-active', on);
  }
  spiderUI.setActive(name === 'spider');
  shengjiUI.setActive(name === 'shengji');
  if (name === 'lobby') renderLobby();
}

function fanCardHtml(card, cls, opts = {}) {
  if (!card) return `<div class="pcard is-back fan-card ${cls}" aria-hidden="true"></div>`;
  return `<div class="pcard is-hand fan-card ${suitClass(card.suit, card.rank)} ${cls}" aria-hidden="true">${renderCardInner(card, { layout: 'hand', ...opts })}</div>`;
}

function renderLobby() {
  const p = storage.prefs;
  const spDiff = getSpiderDiff(p.spiderDiff);
  const sjDiff = getSjDiff(p.sjDiff);
  const spSave = storage.data.spiderSave;
  const sjSave = storage.data.sjSave;
  const showInstall = !isStandalone();

  const spSaveLabel = spSave && Array.isArray(spSave.cols)
    ? `${getSpiderDiff(spSave.diff).name} · ${spSave.moves || 0} 步 · 已收 ${(spSave.completed || []).length}/8`
    : null;
  const sjSaveLabel = sjSave && Array.isArray(sjSave.hands)
    ? `${getSjDiff(sjSave.diff).name} · 我方 ${rankLabel(sjSave.levels?.[0] || 2)} vs 对方 ${rankLabel(sjSave.levels?.[1] || 2)}`
    : null;

  const spStat = storage.data.spiderStats[spDiff.id];
  const sjStat = storage.data.sjStats[sjDiff.id];

  const spTiers = SPIDER_DIFFICULTIES.map((d) => `
    <button type="button" class="seg-btn is-${d.id}${d.id === spDiff.id ? ' is-active' : ''}" data-sp-diff="${d.id}" aria-pressed="${d.id === spDiff.id}">${d.name}</button>
  `).join('');

  const sjTiers = SJ_DIFFICULTIES.map((d) => `
    <button type="button" class="seg-btn is-${d.id}${d.id === sjDiff.id ? ' is-active' : ''}" data-sj-diff="${d.id}" aria-pressed="${d.id === sjDiff.id}">${d.name}</button>
  `).join('');

  const gridHtml = `
        <article class="game-card" aria-labelledby="gc-spider-title">
          <div class="gc-stage">
            <div class="card-fan">
              ${fanCardHtml(null, 'fc-1')}
              ${fanCardHtml({ suit: 'D', rank: 10 }, 'fc-2')}
              ${fanCardHtml({ suit: 'C', rank: 11 }, 'fc-3')}
              ${fanCardHtml({ suit: 'H', rank: 12 }, 'fc-4')}
              ${fanCardHtml({ suit: 'S', rank: 13 }, 'fc-5')}
            </div>
          </div>
          <div class="gc-body">
            <div class="gc-head">
              <div>
                <h2 class="gc-title" id="gc-spider-title">蜘蛛纸牌</h2>
                <p class="gc-meta">两副 104 张 · 拖拽/单击 · 编号复盘</p>
              </div>
              <span class="gc-badge is-${spDiff.id}">${spDiff.badge}</span>
            </div>

            <div class="seg-group" role="group" aria-label="蜘蛛纸牌难度">${spTiers}</div>
            <p class="gc-desc">${spDiff.desc}</p>
            <p class="gc-rec">${spStat.played > 0 ? `本档战绩：${spStat.won}/${spStat.played} 胜 · 最高 ${spStat.bestScore} 分` : '支持单色、双色、四色，以及高阻挡大师与炼狱局'}</p>

            <div class="gc-actions">
              ${spSaveLabel ? `
                <button type="button" class="btn btn-primary btn-lg" data-go="sp-resume">
                  <span class="btn-main">${uiIcon('play', 16)}继续上局</span>
                  <span class="btn-sub">${spSaveLabel}</span>
                </button>
                <button type="button" class="btn btn-table btn-lg" data-go="sp-new">开始新局</button>
              ` : `
                <button type="button" class="btn btn-primary btn-lg is-full" data-go="sp-new">
                  ${uiIcon('play', 16)}<span>开始新局</span>
                </button>
              `}
            </div>
          </div>
        </article>

        <article class="game-card" aria-labelledby="gc-sj-title">
          <div class="gc-stage">
            <div class="card-fan">
              ${fanCardHtml({ suit: 'D', rank: 13 }, 'fc-1', { showPoints: true })}
              ${fanCardHtml({ suit: 'H', rank: 14 }, 'fc-2')}
              ${fanCardHtml({ suit: 'S', rank: 2 }, 'fc-3', { isLevel: true })}
              ${fanCardHtml({ suit: 'J', rank: 15 }, 'fc-4')}
              ${fanCardHtml({ suit: 'J', rank: 16 }, 'fc-5')}
            </div>
          </div>
          <div class="gc-body">
            <div class="gc-head">
              <div>
                <h2 class="gc-title" id="gc-sj-title">升级 · 80分</h2>
                <p class="gc-meta">两副 108 张 · 拖拉机 · 反主 · 甩牌 · 抠底</p>
              </div>
              <span class="gc-badge is-${sjDiff.id}">${sjDiff.badge}</span>
            </div>

            <div class="seg-group" role="group" aria-label="升级难度">${sjTiers}</div>
            <p class="gc-desc">${sjDiff.desc}</p>
            <p class="gc-rec">${sjStat.rounds > 0 ? `本档战绩：${sjStat.won}/${sjStat.rounds} 局胜 · 最高打到 ${rankLabel(sjStat.maxLevel)}` : (p.sjUnderdog ? '已开启可选「逆风牌局」· 可在自定义中关闭' : '100% 公平发牌 · AI 绝不偷看暗牌')}</p>

            <div class="gc-actions">
              ${sjSaveLabel ? `
                <button type="button" class="btn btn-primary btn-lg" data-go="sj-resume">
                  <span class="btn-main">${uiIcon('play', 16)}继续上局</span>
                  <span class="btn-sub">${sjSaveLabel}</span>
                </button>
                <button type="button" class="btn btn-table btn-lg" data-go="sj-new">开始新局</button>
              ` : `
                <button type="button" class="btn btn-primary btn-lg is-grow" data-go="sj-new">
                  ${uiIcon('play', 16)}<span>开始新局</span>
                </button>
                <button type="button" class="btn btn-table btn-lg" data-go="sj-custom" title="设置起始级数、必打级、抠底倍率与逆风挑战">自定义</button>
              `}
            </div>
          </div>
        </article>
  `;

  let gridEl = el.lobby.querySelector('#lobby-grid');
  if (!gridEl) {
    el.lobby.innerHTML = `
      <div class="lobby-inner">
        <header class="lobby-header">
          <div class="brand">
            <img src="./icons/icon-96.png" alt="闲庭纸牌图标" class="brand-icon" width="56" height="56">
            <div class="brand-text">
              <h1 class="brand-title">闲庭纸牌</h1>
              <p class="brand-sub">离线单机 · 无广告 · 自动存档</p>
            </div>
          </div>
          <nav class="lobby-nav" aria-label="功能菜单">
            <button type="button" class="bar-btn" data-nav="stats" aria-label="战绩统计">
              ${uiIcon('trophy', 18)}<span class="btn-lbl">战绩</span>
            </button>
            <button type="button" class="bar-btn" data-nav="rules" aria-label="规则与难度说明">
              ${uiIcon('book', 18)}<span class="btn-lbl">规则</span>
            </button>
            ${showInstall ? `
            <button type="button" class="bar-btn" data-nav="install" aria-label="安装到主屏幕">
              ${uiIcon('download', 18)}<span class="btn-lbl">安装</span>
            </button>` : ''}
            <button type="button" class="bar-btn" data-nav="settings" aria-label="设置">
              ${uiIcon('gear', 18)}<span class="btn-lbl">设置</span>
            </button>
          </nav>
        </header>

        <div class="lobby-grid" id="lobby-grid"></div>

        <footer class="lobby-footer">
          <span>进度与战绩仅保存在本机浏览器 · 首次加载后断网亦可畅玩</span>
          <span class="lf-dot">·</span>
          <button type="button" class="link-btn" data-go="sj-custom">升级规则与逆风挑战设置</button>
        </footer>
      </div>
    `;
    gridEl = el.lobby.querySelector('#lobby-grid');
    el.lobby.addEventListener('click', (e) => {
      const spBtn = e.target.closest('[data-sp-diff]');
      if (spBtn) {
        audio.play('click');
        storage.setPref('spiderDiff', spBtn.dataset.spDiff);
        renderLobby();
        return;
      }
      const sjBtn = e.target.closest('[data-sj-diff]');
      if (sjBtn) {
        audio.play('click');
        storage.setPref('sjDiff', sjBtn.dataset.sjDiff);
        renderLobby();
        return;
      }
      const navBtn = e.target.closest('[data-nav]');
      if (navBtn) {
        audio.play('click');
        const k = navBtn.dataset.nav;
        if (k === 'stats') openStatsModal();
        else if (k === 'rules') openRulesModal();
        else if (k === 'install') openInstallModal();
        else if (k === 'settings') openSettingsModal();
        return;
      }
      const goBtn = e.target.closest('[data-go]');
      if (goBtn) {
        audio.play('click');
        const k = goBtn.dataset.go;
        if (k === 'sp-new') {
          showView('spider');
          spiderUI.startNew(storage.prefs.spiderDiff);
        } else if (k === 'sp-resume') {
          showView('spider');
          spiderUI.resume();
        } else if (k === 'sj-new') {
          showView('shengji');
          shengjiUI.startNew(storage.prefs.sjDiff);
        } else if (k === 'sj-resume') {
          showView('shengji');
          shengjiUI.resume();
        } else if (k === 'sj-custom') {
          shengjiUI.openNewMatchModal({
            onStarted: (diff, opts) => {
              showView('shengji');
              shengjiUI.startNew(diff, opts);
            },
          });
        }
      }
    });
  }
  gridEl.innerHTML = gridHtml;
}

function notifyPrefs() {
  applyAppearance();
  spiderUI.onPrefsChanged();
  shengjiUI.onPrefsChanged();
  if (currentView === 'lobby') renderLobby();
}

function openSettingsModal() {
  const p = storage.prefs;
  const themesHtml = TABLE_THEMES.map((t) => `
    <button type="button" class="theme-opt${p.theme === t.id ? ' is-active' : ''}" data-theme="${t.id}">
      <span class="theme-swatch" style="background:radial-gradient(circle at 35% 30%, ${t.swatch[0]}, ${t.swatch[1]});border-color:${t.swatch[2]}">
        <i style="border-color:${t.swatch[3]}"></i>
      </span>
      <span class="theme-name">${t.name}</span>
      <span class="theme-desc">${t.desc.split(' · ')[0]}</span>
    </button>
  `).join('');

  const backsHtml = CARD_BACKS.map((b) => `
    <button type="button" class="back-opt${p.cardBack === b.id ? ' is-active' : ''}" data-back="${b.id}">
      <span class="pcard is-back back-preview" data-back-preview="${b.id}"></span>
      <span>${b.name}</span>
    </button>
  `).join('');

  openModal({
    title: '外观与偏好设置',
    width: 540,
    bodyHtml: `
      <div class="set-sec">
        <h3 class="set-hd">桌面主题</h3>
        <div class="theme-grid">${themesHtml}</div>
      </div>

      <div class="set-sec">
        <h3 class="set-hd">牌背花纹</h3>
        <div class="back-grid">${backsHtml}</div>
      </div>

      <div class="set-sec">
        <h3 class="set-hd">护眼与显示</h3>
        <label class="toggle-row">
          <div class="tr-text">
            <span class="tr-title">四色护眼牌面</span>
            <span class="tr-sub">梅花改深松绿、方块改靛蓝，四花色局一眼分清</span>
          </div>
          <input type="checkbox" class="switch" data-pref="fourColor"${p.fourColor ? ' checked' : ''}>
        </label>
        <label class="toggle-row">
          <div class="tr-text">
            <span class="tr-title">超大字号</span>
            <span class="tr-sub">放大牌面点数、花色角标与常用文字</span>
          </div>
          <input type="checkbox" class="switch" data-pref="largeText"${p.largeText ? ' checked' : ''}>
        </label>
      </div>

      <div class="set-sec">
        <h3 class="set-hd">声音</h3>
        <label class="toggle-row">
          <div class="tr-text">
            <span class="tr-title">纸牌音效</span>
            <span class="tr-sub">温润离线拟真音效（发牌、落牌、收牌、毙牌）</span>
          </div>
          <input type="checkbox" class="switch" data-pref="sound"${p.sound ? ' checked' : ''}>
        </label>
        <div class="range-row">
          <span>音量</span>
          <input type="range" min="0" max="100" value="${Math.round((p.volume ?? 0.72) * 100)}" id="set-vol" aria-label="音量">
          <span class="range-val" id="set-vol-val">${Math.round((p.volume ?? 0.72) * 100)}%</span>
        </div>
      </div>

      <div class="set-sec">
        <h3 class="set-hd">对局操作</h3>
        <label class="toggle-row">
          <div class="tr-text">
            <span class="tr-title">蜘蛛纸牌 · 单击自动移牌</span>
            <span class="tr-sub">轻点即可移至最佳落点；关闭后改为先点选再点目标列（均支持拖拽）</span>
          </div>
          <input type="checkbox" class="switch" data-pref="spiderTapMove"${p.spiderTapMove ? ' checked' : ''}>
        </label>
        <label class="toggle-row">
          <div class="tr-text">
            <span class="tr-title">升级 · 分牌角标</span>
            <span class="tr-sub">在 5、10、K 左侧显示小分值标记</span>
          </div>
          <input type="checkbox" class="switch" data-pref="sjShowPoints"${p.sjShowPoints ? ' checked' : ''}>
        </label>
        <div class="toggle-row">
          <div class="tr-text">
            <span class="tr-title">升级 · 发牌与出牌节奏</span>
            <span class="tr-sub">调整发牌、亮主等待与电脑出牌速度（发牌中可随时暂停或一键发完）</span>
          </div>
          <div class="mini-seg" id="set-speed">
            ${[['slow', '舒缓'], ['normal', '适中'], ['fast', '轻快']].map(([id, lbl]) =>
              `<button type="button" class="${p.sjSpeed === id ? 'is-active' : ''}" data-spd="${id}">${lbl}</button>`
            ).join('')}
          </div>
        </div>
      </div>

      <div class="modal-actions is-between">
        <button type="button" class="btn btn-ghost btn-sm" id="set-install">安装到 iPad / 手机</button>
        <button type="button" class="btn btn-ghost btn-sm" id="set-sj-rules">升级规则与新局</button>
        <button type="button" class="btn btn-primary" id="set-done">完成</button>
      </div>
    `,
    onMount: (box) => {
      box.querySelectorAll('[data-theme]').forEach((b) => {
        b.addEventListener('click', () => {
          storage.setPref('theme', b.dataset.theme);
          box.querySelectorAll('[data-theme]').forEach((x) => x.classList.toggle('is-active', x === b));
          audio.play('click');
          notifyPrefs();
        });
      });
      box.querySelectorAll('[data-back]').forEach((b) => {
        b.addEventListener('click', () => {
          storage.setPref('cardBack', b.dataset.back);
          box.querySelectorAll('[data-back]').forEach((x) => x.classList.toggle('is-active', x === b));
          audio.play('click');
          notifyPrefs();
        });
      });
      box.querySelectorAll('[data-pref]').forEach((inp) => {
        inp.addEventListener('change', () => {
          storage.setPref(inp.dataset.pref, inp.checked);
          notifyPrefs();
          if (inp.dataset.pref === 'sound' && inp.checked) audio.play('card');
          else audio.play('click');
        });
      });
      const vol = box.querySelector('#set-vol');
      const volVal = box.querySelector('#set-vol-val');
      vol?.addEventListener('input', () => {
        const v = Number(vol.value);
        volVal.textContent = `${v}%`;
        storage.setPref('volume', v / 100);
        audio.configure({ volume: v / 100 });
      });
      vol?.addEventListener('change', () => audio.play('card'));

      box.querySelectorAll('[data-spd]').forEach((b) => {
        b.addEventListener('click', () => {
          storage.setPref('sjSpeed', b.dataset.spd);
          box.querySelectorAll('[data-spd]').forEach((x) => x.classList.toggle('is-active', x === b));
          audio.play('click');
        });
      });
      box.querySelector('#set-install')?.addEventListener('click', () => openInstallModal());
      box.querySelector('#set-sj-rules')?.addEventListener('click', () => {
        shengjiUI.openNewMatchModal({
          onStarted: (diff, opts) => {
            showView('shengji');
            shengjiUI.startNew(diff, opts);
          },
        });
      });
      box.querySelector('#set-done')?.addEventListener('click', () => {
        audio.play('click');
        closeModal();
      });
    },
  });
}

function openStatsModal(initTab = 'spider') {
  let tab = initTab;
  let confirmReset = false;

  const renderBody = () => {
    if (tab === 'spider') {
      const rows = SPIDER_DIFFICULTIES.map((d) => {
        const s = storage.data.spiderStats[d.id];
        const rate = s.played ? `${Math.round((s.won / s.played) * 100)}%` : '—';
        return `
          <tr>
            <td><b>${d.name}</b> <small class="muted">${d.badge}</small></td>
            <td class="num">${s.won}/${s.played}</td>
            <td class="num">${rate}</td>
            <td class="num">${s.bestScore || '—'}</td>
            <td class="num">${s.bestTime !== null ? formatDuration(s.bestTime) : '—'}</td>
            <td class="num">${s.maxStreak}</td>
          </tr>
        `;
      }).join('');
      return `
        <div class="table-scroll">
          <table class="data-table">
            <thead><tr><th>难度</th><th class="num">胜/局</th><th class="num">胜率</th><th class="num">最高分</th><th class="num">最快</th><th class="num">连胜</th></tr></thead>
            <tbody>${rows}</tbody>
          </table>
        </div>
      `;
    }
    const rows = SJ_DIFFICULTIES.map((d) => {
      const s = storage.data.sjStats[d.id];
      const rate = s.rounds ? `${Math.round((s.won / s.rounds) * 100)}%` : '—';
      return `
        <tr>
          <td><b>${d.name}</b> <small class="muted">${d.badge.split('·')[0]}</small></td>
          <td class="num">${s.won}/${s.rounds}</td>
          <td class="num">${rate}</td>
          <td class="num">${rankLabel(s.maxLevel || 2)}</td>
          <td class="num">${s.matchesWon}</td>
          <td class="num">${s.kouDi}</td>
        </tr>
      `;
    }).join('');
    return `
      <div class="table-scroll">
        <table class="data-table">
          <thead><tr><th>难度</th><th class="num">胜/局</th><th class="num">胜率</th><th class="num">最高级</th><th class="num">过A</th><th class="num">抠底</th></tr></thead>
          <tbody>${rows}</tbody>
        </table>
      </div>
    `;
  };

  openModal({
    title: '本地战绩统计',
    width: 560,
    bodyHtml: `
      <div class="tabs" id="st-tabs">
        <button type="button" class="tab-btn${tab === 'spider' ? ' is-active' : ''}" data-t="spider">蜘蛛纸牌</button>
        <button type="button" class="tab-btn${tab === 'sj' ? ' is-active' : ''}" data-t="sj">升级 · 80分</button>
      </div>
      <div id="st-content">${renderBody()}</div>
      <div class="modal-actions is-between">
        <button type="button" class="btn btn-ghost btn-sm is-danger" id="st-reset">清空战绩</button>
        <button type="button" class="btn btn-primary" id="st-close">关闭</button>
      </div>
    `,
    onMount: (box) => {
      const content = box.querySelector('#st-content');
      const resetBtn = box.querySelector('#st-reset');
      box.querySelectorAll('[data-t]').forEach((b) => {
        b.addEventListener('click', () => {
          tab = b.dataset.t;
          audio.play('click');
          box.querySelectorAll('[data-t]').forEach((x) => x.classList.toggle('is-active', x === b));
          content.innerHTML = renderBody();
        });
      });
      resetBtn?.addEventListener('click', () => {
        if (!confirmReset) {
          confirmReset = true;
          resetBtn.textContent = '再次点击确认清空';
          audio.play('warn');
          return;
        }
        storage.resetStats();
        confirmReset = false;
        resetBtn.textContent = '清空战绩';
        content.innerHTML = renderBody();
        if (currentView === 'lobby') renderLobby();
        toast('已清空全部本地战绩', 'info', 1800);
      });
      box.querySelector('#st-close')?.addEventListener('click', closeModal);
    },
  });
}

function openRulesModal() {
  let tab = 'spider';
  const bodies = {
    spider: `
      <div class="rules-text">
        <p><b>目标：</b>使用两副共 104 张牌，在十列牌区中按<b>同花色从 K 到 A</b> 依次排齐 8 组并自动收起，即可通关。</p>
        <ul>
          <li><b>移牌：</b>任意明牌可接到点数大 1 的牌下方（不限花色）；但只有<b>同花色且连续递减</b>的一叠牌才能整叠移动。空列可放任意单张或同色顺降牌叠。</li>
          <li><b>发牌：</b>点击右上角发牌堆，每列各发 1 张（共 5 轮）。按标准规则，<b>存在空列时不能发牌</b>（桌面总牌数不足 10 张除外）。</li>
          <li><b>计分：</b>初始 500 分，每移动一步 -1 分，每收齐一组 +100 分；困难/大师/炼狱撤销分别扣 1/2/5 分。</li>
          <li><b>小技巧：</b>在「设置」开启<b>四色护眼牌面</b>，打四花色时更容易区分黑桃与梅花、红桃与方块。电脑端支持 <code>Ctrl/⌘+Z</code> 撤销、<code>H</code> 提示、<code>D</code> 发牌。</li>
        </ul>
      </div>
    `,
    sj: `
      <div class="rules-text">
        <p><b>人数与阵营：</b>两副牌共 108 张（总分 200 分：5=5分，10/K=10分）。你（南）与对家（北）一队，对抗东、西两家，逆时针出牌。</p>
        <ul>
          <li><b>亮主与反主：</b>首局由最终亮主者坐庄。单张级牌可亮主；自己可补同色第二张<b>加固</b>；他家可用对子级牌<b>反主</b>（大小：♣ &lt; ♦ &lt; ♥ &lt; ♠ &lt; 双小王无主 &lt; 双大王无主）。发牌结束后的亮/反主窗口<b>不限时</b>，无人亮主则翻底定主。</li>
          <li><b>埋底：</b>庄家收入 8 张底牌（共 33 张），再任选 8 张扣下。出牌中仅庄家可点击「底牌」回看。</li>
          <li><b>拖拉机：</b>同门相邻连对（自动跳过级牌，如打 5 时 44-66 为拖拉机）。主牌顺序：主花色 A &lt; 副级牌 &lt; 主级牌 &lt; 小王 &lt; 大王（不同花色的两对副级牌不相连，但副级牌对可与主 A 对、主级牌对相连）。</li>
          <li><b>跟牌与毙牌：</b>必须先跟首出花色，有对跟对、有连对跟连对；该门不足时可垫他门，完全断门时可用<b>同结构主牌毙牌</b>，更大主牌可超毙。</li>
          <li><b>甩牌：</b>首出可同时出同门多组大牌；若其余任一家（含对家）能管住其中任一组，则甩牌失败，强制改出被管住的最小一组（默认罚 10 分，可改）。</li>
          <li><b>抠底与升级：</b>最后一轮若闲家赢下，底牌分翻倍计入闲家（标准：单张×2、对子×4、两连对×8、三连对×16）。闲家 0 分大光（庄升 3）、&lt;40 小光（庄升 2）、&lt;80 保庄（庄升 1）、80~115 闲家上台、此后每多 40 分多升 1 级。默认 A 必打且需己方坐庄打过 A 通关。</li>
        </ul>
      </div>
    `,
    diff: `
      <div class="rules-text">
        <p><b>蜘蛛纸牌（5 档）：</b>全部为完整合法的 104 张随机牌局筛选，绝不缺牌。</p>
        <ul>
          <li><b>简单 / 普通 / 困难：</b>单花色 / 双花色 / 纯正四花色随机局，无限撤销与提示。</li>
          <li><b>大师：</b>从多副四色牌局中挑选高阻挡交错局（K/Q 压浅层、短列藏 K、极少自然顺连），保留无限撤销供深度推演，每局限 3 次提示（同一局面反复点击不重复扣次）。</li>
          <li><b>炼狱：</b>从 360 副四色牌局中筛选极限高阻挡局（开局 0 同色直连），<b>禁用提示且每局仅限 3 次撤销</b>。</li>
        </ul>
        <p><b>升级 · 80分（5 档 · 严格公平）：</b>AI 仅能读取公开出牌、亮主记录与自己手牌，<b>绝不偷看任何暗牌</b>。</p>
        <ul>
          <li><b>简单 / 普通：</b>适合放松与日常休闲，开放记牌器、提示与推荐埋底。</li>
          <li><b>困难：</b>精确记牌、断门与无对推断、安全甩牌、留 A 造准绝门、吊主与喂对家绝门；对家同为高手。</li>
          <li><b>宗师：</b>对手启用约束采样蒙特卡洛前瞻、80 分生死档位算分与尾盘拆对防抠底；关闭记牌器、提示与推荐埋底。</li>
          <li><b>炼狱：</b>双对手进行更深层前瞻与残局直算抠底，同时<b>对家仅为普通水平</b>，需你独自掌控全局。</li>
          <li><b>逆风牌局（可选，默认关闭）：</b>仅在「自定义 / 新局」中手动开启后，发牌才会给对手略好起手；AI 依然不偷看暗牌。</li>
        </ul>
      </div>
    `,
  };

  openModal({
    title: '规则与难度说明',
    width: 580,
    bodyHtml: `
      <div class="tabs">
        <button type="button" class="tab-btn is-active" data-rt="spider">蜘蛛纸牌</button>
        <button type="button" class="tab-btn" data-rt="sj">升级 · 80分</button>
        <button type="button" class="tab-btn" data-rt="diff">难度与公平</button>
      </div>
      <div id="rt-body">${bodies[tab]}</div>
      <div class="modal-actions">
        <button type="button" class="btn btn-primary" id="rt-close">知道了</button>
      </div>
    `,
    onMount: (box) => {
      const body = box.querySelector('#rt-body');
      box.querySelectorAll('[data-rt]').forEach((b) => {
        b.addEventListener('click', () => {
          tab = b.dataset.rt;
          audio.play('click');
          box.querySelectorAll('[data-rt]').forEach((x) => x.classList.toggle('is-active', x === b));
          body.innerHTML = bodies[tab];
        });
      });
      box.querySelector('#rt-close')?.addEventListener('click', closeModal);
    },
  });
}

function openInstallModal() {
  openModal({
    title: '安装到 iPad / 手机主屏幕',
    width: 460,
    bodyHtml: `
      <p class="modal-lead">添加到主屏幕后即可像原生 App 一样<b>全屏打开、没有地址栏、断网也能随时玩</b>。</p>
      <ol class="install-steps">
        <li>
          <span class="step-num">1</span>
          <div>用 <b>Safari 浏览器</b> 打开本页面（iPad / iPhone 请勿在微信内置窗口直接添加）。</div>
        </li>
        <li>
          <span class="step-num">2</span>
          <div>点击右上角或底部的<b>分享按钮</b> <span class="inline-ico">${uiIcon('share', 16)}</span>（方框加向上箭头）。</div>
        </li>
        <li>
          <span class="step-num">3</span>
          <div>下滑选择<b>「添加到主屏幕」</b>，再点右上角<b>「添加」</b>即可。</div>
        </li>
      </ol>
      ${deferredInstallPrompt ? '<div class="install-cta"><button type="button" class="btn btn-primary is-full" id="pwa-install-now">立即安装到本设备</button></div>' : ''}
      <p class="modal-note">小贴士：若在 iPad 上听不到纸牌音效，请检查控制中心的静音模式或适当调高媒体音量；首次点触牌面后音效会自动启用。</p>
      <div class="modal-actions">
        <button type="button" class="btn btn-ghost" id="ins-close">关闭</button>
      </div>
    `,
    onMount: (box) => {
      box.querySelector('#ins-close')?.addEventListener('click', closeModal);
      box.querySelector('#pwa-install-now')?.addEventListener('click', async () => {
        if (!deferredInstallPrompt) return;
        deferredInstallPrompt.prompt();
        await deferredInstallPrompt.userChoice.catch(() => {});
        deferredInstallPrompt = null;
        closeModal();
      });
    },
  });
}

window.addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault();
  deferredInstallPrompt = e;
});

// 首次交互解锁 Web Audio
const unlockOnce = () => audio.unlock();
window.addEventListener('pointerdown', unlockOnce, { passive: true });
window.addEventListener('keydown', unlockOnce, { passive: true });

// 安全注册 Service Worker（仅 https / localhost / 127.0.0.1）
function registerSW() {
  if (!('serviceWorker' in navigator)) return;
  const { protocol, hostname } = window.location;
  if (protocol === 'https:' || hostname === 'localhost' || hostname === '127.0.0.1') {
    navigator.serviceWorker.register('./sw.js').catch(() => {});
  }
}

applyAppearance();
renderLobby();
registerSW();
