/**
 * Zero-dependency Web Audio API procedural cyberpunk sound synthesizer.
 * Gracefully handles muted state & autoplay unlock on first user interaction.
 */

class CyberSfx {
  constructor() {
    this.ctx = null;
    this.muted = false;
    this.lastShotAt = 0;
  }

  unlock() {
    if (this.muted) return;
    if (!this.ctx) {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (AudioCtx) this.ctx = new AudioCtx();
    }
    if (this.ctx && this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
  }

  toggleMute() {
    this.muted = !this.muted;
    return this.muted;
  }

  tone(freq, endFreq, duration, type = 'sine', gainPeak = 0.08, delay = 0) {
    if (this.muted || !this.ctx) return;
    const now = this.ctx.currentTime + delay;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, now);
    if (endFreq !== freq) {
      osc.frequency.exponentialRampToValueAtTime(Math.max(20, endFreq), now + duration);
    }
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(gainPeak, now + 0.01);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);
    osc.connect(gain);
    gain.connect(this.ctx.destination);
    osc.start(now);
    osc.stop(now + duration + 0.02);
  }

  pickup(comboCount = 1) {
    const base = 480 + Math.min(10, comboCount) * 55;
    this.tone(base, base * 1.35, 0.11, 'triangle', 0.09);
  }

  bank(cars = 1) {
    const notes = [523.25, 659.25, 783.99, 1046.5];
    const count = Math.min(notes.length, Math.max(2, cars));
    for (let i = 0; i < count; i++) {
      this.tone(notes[i], notes[i] * 1.02, 0.14, 'sine', 0.09, i * 0.055);
    }
  }

  blockSurge() {
    this.tone(220, 880, 0.32, 'sawtooth', 0.08, 0);
    this.tone(440, 1320, 0.28, 'triangle', 0.09, 0.06);
  }

  cargoBurst() {
    this.tone(180, 42, 0.35, 'sawtooth', 0.14, 0);
    this.tone(310, 68, 0.24, 'square', 0.08, 0.03);
  }

  build() {
    this.tone(320, 640, 0.12, 'triangle', 0.09, 0);
    this.tone(640, 960, 0.12, 'sine', 0.07, 0.06);
  }

  upgrade() {
    this.tone(420, 840, 0.11, 'triangle', 0.08, 0);
    this.tone(630, 1260, 0.15, 'sine', 0.08, 0.07);
  }

  shoot(kind) {
    const now = performance.now();
    if (now - this.lastShotAt < 55) return;
    this.lastShotAt = now;
    if (kind === 'railgun') {
      this.tone(860, 190, 0.14, 'sawtooth', 0.055);
    } else if (kind === 'tesla') {
      this.tone(1200, 380, 0.09, 'square', 0.04);
    } else {
      this.tone(720, 320, 0.07, 'triangle', 0.04);
    }
  }

  hqHit() {
    this.tone(140, 52, 0.28, 'sawtooth', 0.14);
  }

  waveStart() {
    this.tone(280, 420, 0.18, 'triangle', 0.08, 0);
    this.tone(420, 560, 0.22, 'triangle', 0.08, 0.12);
  }

  thermalPing(on = true) {
    if (on) {
      this.tone(540, 1080, 0.12, 'sine', 0.06, 0);
      this.tone(920, 1280, 0.09, 'triangle', 0.04, 0.04);
    } else {
      this.tone(680, 340, 0.09, 'sine', 0.05, 0);
    }
  }

  uiClick() {
    this.tone(620, 740, 0.045, 'triangle', 0.035, 0);
  }
}

export const sfx = new CyberSfx();
