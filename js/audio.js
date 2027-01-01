// 闲庭纸牌 — 温润拟真 Web Audio 纸牌音效引擎（100% 离线，无外部音频）

class CardAudio {
  constructor() {
    this.ctx = null;
    this.noiseBuf = null;
    this.enabled = true;
    this.volume = 0.72;
    this.unlocked = false;

    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible' && this.ctx && this.ctx.state === 'suspended' && this.unlocked) {
          this.ctx.resume().catch(() => {});
        }
      });
    }
  }

  _ensure() {
    if (this.ctx) return this.ctx;
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return null;
    try {
      if (navigator.audioSession && 'type' in navigator.audioSession) {
        navigator.audioSession.type = 'playback';
      }
    } catch (_) { /* ignore */ }

    const ctx = new AC({ latencyHint: 'interactive' });
    this.ctx = ctx;
    const len = Math.floor(ctx.sampleRate * 0.25);
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const d = buf.getChannelData(0);
    let last = 0;
    for (let i = 0; i < len; i++) {
      const w = Math.random() * 2 - 1;
      // 柔和偏暖的纸张摩擦噪声
      last = last * 0.32 + w * 0.68;
      d[i] = last;
    }
    this.noiseBuf = buf;
    return ctx;
  }

  unlock() {
    const ctx = this._ensure();
    if (!ctx) return;
    if (ctx.state === 'suspended' || ctx.state === 'interrupted') {
      ctx.resume().catch(() => {});
    }
    if (!this.unlocked) {
      try {
        const b = ctx.createBuffer(1, 1, ctx.sampleRate);
        const s = ctx.createBufferSource();
        s.buffer = b;
        s.connect(ctx.destination);
        s.start(0);
        this.unlocked = true;
      } catch (_) { /* ignore */ }
    }
  }

  configure({ enabled, volume } = {}) {
    if (typeof enabled === 'boolean') this.enabled = enabled;
    if (typeof volume === 'number') this.volume = Math.max(0, Math.min(1, volume));
  }

  _noise(freq, q, dur, gain, delay = 0) {
    const ctx = this.ctx;
    if (!ctx || !this.noiseBuf) return;
    const t0 = ctx.currentTime + delay;
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuf;
    const f = ctx.createBiquadFilter();
    f.type = 'bandpass';
    f.frequency.setValueAtTime(freq, t0);
    f.Q.value = q;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.linearRampToValueAtTime(gain * this.volume, t0 + 0.006);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    src.connect(f);
    f.connect(g);
    g.connect(ctx.destination);
    src.start(t0);
    src.stop(t0 + dur + 0.015);
  }

  _tone(freq, dur, gain, type = 'sine', delay = 0, endFreq = null) {
    const ctx = this.ctx;
    if (!ctx) return;
    const t0 = ctx.currentTime + delay;
    const osc = ctx.createOscillator();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, t0);
    if (endFreq) osc.frequency.exponentialRampToValueAtTime(endFreq, t0 + dur);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.linearRampToValueAtTime(gain * this.volume, t0 + 0.008);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    osc.connect(g);
    g.connect(ctx.destination);
    osc.start(t0);
    osc.stop(t0 + dur + 0.02);
  }

  play(kind) {
    if (!this.enabled || this.volume <= 0.01) return;
    const ctx = this._ensure();
    if (!ctx || ctx.state !== 'running') return;
    const jitter = 0.92 + Math.random() * 0.16;

    switch (kind) {
      case 'select':
        this._noise(2600 * jitter, 2.2, 0.032, 0.08);
        this._tone(420 * jitter, 0.035, 0.03, 'triangle', 0, 520);
        break;
      case 'card':
        this._noise(1650 * jitter, 1.3, 0.075, 0.18);
        this._tone(160 * jitter, 0.055, 0.06, 'sine', 0, 88);
        break;
      case 'deal':
        this._noise(2100 * jitter, 1.5, 0.055, 0.12);
        break;
      case 'flip':
        this._noise(2400 * jitter, 1.8, 0.06, 0.13);
        this._tone(300, 0.04, 0.025, 'sine', 0.01, 410);
        break;
      case 'shuffle':
        for (let i = 0; i < 6; i++) {
          this._noise((1500 + i * 160) * jitter, 1.4, 0.05, 0.1, i * 0.038);
        }
        break;
      case 'complete': {
        // 温润五声上行琶音（宫商角徵羽）
        const notes = [523.25, 587.33, 659.25, 783.99, 880, 1046.5];
        notes.forEach((f, i) => this._tone(f, 0.42, 0.085, 'triangle', i * 0.055));
        break;
      }
      case 'score':
        this._tone(659.25, 0.2, 0.07, 'sine', 0);
        this._tone(987.77, 0.3, 0.075, 'triangle', 0.065);
        break;
      case 'trump':
        this._tone(392, 0.38, 0.09, 'triangle', 0);
        this._tone(587.33, 0.45, 0.08, 'sine', 0.06);
        break;
      case 'kill':
        this._noise(1200, 0.9, 0.11, 0.26);
        this._tone(135, 0.16, 0.16, 'sine', 0, 52);
        this._tone(523.25, 0.18, 0.06, 'triangle', 0.03);
        break;
      case 'tractor':
        this._noise(1700, 1.2, 0.08, 0.18, 0);
        this._noise(1950, 1.2, 0.08, 0.18, 0.07);
        this._tone(440, 0.18, 0.065, 'triangle', 0);
        this._tone(554.37, 0.22, 0.065, 'triangle', 0.07);
        this._tone(659.25, 0.28, 0.07, 'triangle', 0.14);
        break;
      case 'warn':
        this._tone(210, 0.13, 0.09, 'sine', 0, 155);
        this._tone(175, 0.14, 0.06, 'sine', 0.08, 135);
        break;
      case 'win': {
        const chord = [261.63, 329.63, 392.0, 523.25, 659.25, 783.99, 1046.5];
        chord.forEach((f, i) => this._tone(f, 0.72, 0.09, 'triangle', i * 0.07));
        break;
      }
      case 'lose':
        this._tone(392, 0.28, 0.07, 'sine', 0);
        this._tone(329.63, 0.42, 0.07, 'sine', 0.14);
        break;
      case 'click':
        this._tone(520, 0.04, 0.04, 'triangle', 0, 620);
        break;
      default:
        break;
    }
  }
}

export const audio = new CardAudio();
