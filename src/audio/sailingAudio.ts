import {
  computeLineCreakCooldownSec,
  playFenderThumpSound,
  playLineCreakSound,
  playVhfChimeSound,
} from '../harbour/harbourAudio';

export class SailingAudioEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private windFilter: BiquadFilterNode | null = null;
  private windGain: GainNode | null = null;
  private waveFilter: BiquadFilterNode | null = null;
  private waveGain: GainNode | null = null;
  private sailFilter: BiquadFilterNode | null = null;
  private sailGain: GainNode | null = null;
  private heelFilter: BiquadFilterNode | null = null;
  private heelGain: GainNode | null = null;
  private engineOsc: OscillatorNode | null = null;
  private engineSubOsc: OscillatorNode | null = null;
  private engineFilter: BiquadFilterNode | null = null;
  private engineGain: GainNode | null = null;
  private muted = false;
  private started = false;
  private lastWinchSoundTime = Number.NEGATIVE_INFINITY;
  private lastCoastalCueTime = Number.NEGATIVE_INFINITY;
  private lastHarbourCreakTime = Number.NEGATIVE_INFINITY;
  private lastFenderBumpTime = Number.NEGATIVE_INFINITY;

  public isMuted(): boolean {
    return this.muted;
  }

  public setMuted(mute: boolean): void {
    this.muted = mute;
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(mute ? 0 : 0.45, this.ctx.currentTime, 0.08);
    }
  }

  public ensureStarted(): void {
    if (this.started) {
      if (this.ctx && this.ctx.state === 'suspended') {
        void this.ctx.resume();
      }
      return;
    }

    try {
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return;

      const ctx = new AudioCtx();
      this.ctx = ctx;

      const master = ctx.createGain();
      master.gain.value = this.muted ? 0 : 0.45;
      master.connect(ctx.destination);
      this.masterGain = master;

      // Create pink/brownish noise buffer for wind & hull wash
      const bufferSize = ctx.sampleRate * 3;
      const noiseBuffer = ctx.createBuffer(1, bufferSize, ctx.sampleRate);
      const output = noiseBuffer.getChannelData(0);
      let lastOut = 0;
      for (let i = 0; i < bufferSize; i++) {
        const white = Math.random() * 2 - 1;
        output[i] = (lastOut + 0.03 * white) / 1.03;
        lastOut = output[i];
        output[i] *= 2.8;
      }

      // Wind channel
      const windSource = ctx.createBufferSource();
      windSource.buffer = noiseBuffer;
      windSource.loop = true;

      const windFilter = ctx.createBiquadFilter();
      windFilter.type = 'bandpass';
      windFilter.frequency.value = 340;
      windFilter.Q.value = 1.6;

      const windGain = ctx.createGain();
      windGain.gain.value = 0.08;

      windSource.connect(windFilter);
      windFilter.connect(windGain);
      windGain.connect(master);
      windSource.start();

      // Hull / Ocean wave wash channel
      const waveSource = ctx.createBufferSource();
      waveSource.buffer = noiseBuffer;
      waveSource.loop = true;

      const waveFilter = ctx.createBiquadFilter();
      waveFilter.type = 'lowpass';
      waveFilter.frequency.value = 260;

      const waveGain = ctx.createGain();
      waveGain.gain.value = 0.1;

      waveSource.connect(waveFilter);
      waveFilter.connect(waveGain);
      waveGain.connect(master);
      waveSource.start();

      // Dacron luff flutter: a soft band of wind noise that follows the sail state.
      const sailSource = ctx.createBufferSource();
      sailSource.buffer = noiseBuffer;
      sailSource.loop = true;
      const sailFilter = ctx.createBiquadFilter();
      sailFilter.type = 'bandpass';
      sailFilter.frequency.value = 1450;
      sailFilter.Q.value = 0.75;
      const sailGain = ctx.createGain();
      sailGain.gain.value = 0;
      sailSource.connect(sailFilter);
      sailFilter.connect(sailGain);
      sailGain.connect(master);
      sailSource.start();

      // Low, quiet hull and rig creak that rises when the boat heels hard.
      const heelSource = ctx.createBufferSource();
      heelSource.buffer = noiseBuffer;
      heelSource.loop = true;
      const heelFilter = ctx.createBiquadFilter();
      heelFilter.type = 'bandpass';
      heelFilter.frequency.value = 125;
      heelFilter.Q.value = 0.7;
      const heelGain = ctx.createGain();
      heelGain.gain.value = 0;
      heelSource.connect(heelFilter);
      heelFilter.connect(heelGain);
      heelGain.connect(master);
      heelSource.start();

      // Auxiliary engine voice (outboard buzz or inboard diesel rumble)
      const engineFilter = ctx.createBiquadFilter();
      engineFilter.type = 'lowpass';
      engineFilter.frequency.value = 180;
      engineFilter.Q.value = 1.4;

      const engineGain = ctx.createGain();
      engineGain.gain.value = 0;

      const engineOsc = ctx.createOscillator();
      engineOsc.type = 'sawtooth';
      engineOsc.frequency.value = 34;

      const engineSubOsc = ctx.createOscillator();
      engineSubOsc.type = 'triangle';
      engineSubOsc.frequency.value = 17;

      engineOsc.connect(engineFilter);
      engineSubOsc.connect(engineFilter);
      engineFilter.connect(engineGain);
      engineGain.connect(master);
      engineOsc.start();
      engineSubOsc.start();

      this.windFilter = windFilter;
      this.windGain = windGain;
      this.waveFilter = waveFilter;
      this.waveGain = waveGain;
      this.sailFilter = sailFilter;
      this.sailGain = sailGain;
      this.heelFilter = heelFilter;
      this.heelGain = heelGain;
      this.engineOsc = engineOsc;
      this.engineSubOsc = engineSubOsc;
      this.engineFilter = engineFilter;
      this.engineGain = engineGain;
      this.started = true;
    } catch {
      // AudioContext unavailable in headless/sandbox environments
    }
  }

  public updateAtmosphere(
    windKts: number,
    boatSpeedKts: number,
    rainIntensity: number,
    paused: boolean,
    heelDeg = 0,
    isLuffing = false,
  ): void {
    if (
      !this.ctx || !this.windFilter || !this.windGain || !this.waveFilter || !this.waveGain ||
      !this.sailFilter || !this.sailGain || !this.heelFilter || !this.heelGain
    ) return;
    const now = this.ctx.currentTime;

    if (paused || this.muted) {
      this.windGain.gain.setTargetAtTime(0, now, 0.1);
      this.waveGain.gain.setTargetAtTime(0, now, 0.1);
      this.sailGain.gain.setTargetAtTime(0, now, 0.1);
      this.heelGain.gain.setTargetAtTime(0, now, 0.1);
      return;
    }

    const windNorm = Math.min(1.5, windKts / 28);
    this.windFilter.frequency.setTargetAtTime(240 + windNorm * 580 + rainIntensity * 300, now, 0.2);
    this.windGain.gain.setTargetAtTime(0.03 + windNorm * 0.16 + rainIntensity * 0.08, now, 0.2);

    const speedNorm = Math.min(1.4, boatSpeedKts / 7.5);
    this.waveFilter.frequency.setTargetAtTime(180 + speedNorm * 420, now, 0.2);
    this.waveGain.gain.setTargetAtTime(0.04 + speedNorm * 0.18, now, 0.2);

    this.sailFilter.frequency.setTargetAtTime(1250 + Math.sin(now * 18) * (isLuffing ? 280 : 28), now, 0.04);
    this.sailGain.gain.setTargetAtTime(isLuffing ? 0.07 + windNorm * 0.035 : 0, now, 0.08);
    const heelLoad = Math.max(0, Math.min(1, (Math.abs(heelDeg) - 10) / 18));
    this.heelFilter.frequency.setTargetAtTime(105 + heelLoad * 55, now, 0.22);
    this.heelGain.gain.setTargetAtTime(heelLoad * (0.018 + windNorm * 0.025), now, 0.3);
  }

  public updateEngineAudio(
    running: boolean,
    rpm: number,
    maxRpm: number,
    engineType: 'outboard' | 'inboard',
    paused: boolean,
  ): void {
    if (!this.ctx || !this.engineOsc || !this.engineSubOsc || !this.engineFilter || !this.engineGain) {
      return;
    }
    const now = this.ctx.currentTime;
    if (!running || paused || this.muted || rpm <= 0) {
      this.engineGain.gain.setTargetAtTime(0, now, 0.09);
      return;
    }

    const rpmNorm = Math.max(0, Math.min(1, rpm / Math.max(1000, maxRpm)));
    const baseHz = engineType === 'outboard' ? 30 + rpmNorm * 62 : 21 + rpmNorm * 36;
    const cutoffHz = engineType === 'outboard' ? 160 + rpmNorm * 280 : 105 + rpmNorm * 165;
    const level = (engineType === 'outboard' ? 0.042 : 0.052) + rpmNorm * 0.045;

    this.engineOsc.frequency.setTargetAtTime(baseHz, now, 0.08);
    this.engineSubOsc.frequency.setTargetAtTime(baseHz * 0.5, now, 0.08);
    this.engineFilter.frequency.setTargetAtTime(cutoffHz, now, 0.1);
    this.engineGain.gain.setTargetAtTime(level, now, 0.12);
  }

  public playSwitchClick(): void {
    this.ensureStarted();
    if (!this.ctx || !this.masterGain || this.muted) return;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(920, this.ctx.currentTime);
    osc.frequency.exponentialRampToValueAtTime(340, this.ctx.currentTime + 0.045);
    gain.gain.setValueAtTime(0.18, this.ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, this.ctx.currentTime + 0.05);
    osc.connect(gain);
    gain.connect(this.masterGain);
    osc.start();
    osc.stop(this.ctx.currentTime + 0.055);
  }

  public playWinchRatchet(): void {
    this.ensureStarted();
    if (!this.ctx || !this.masterGain || this.muted) return;
    const base = this.ctx.currentTime;
    if (base - this.lastWinchSoundTime < 0.11) return;
    this.lastWinchSoundTime = base;
    for (let i = 0; i < 3; i++) {
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = 'square';
      osc.frequency.setValueAtTime(620 + i * 95, base + i * 0.035);
      gain.gain.setValueAtTime(0.08, base + i * 0.035);
      gain.gain.exponentialRampToValueAtTime(0.001, base + i * 0.035 + 0.025);
      osc.connect(gain);
      gain.connect(this.masterGain);
      osc.start(base + i * 0.035);
      osc.stop(base + i * 0.035 + 0.03);
    }
  }

  public playVhfChime(): void {
    this.ensureStarted();
    if (!this.ctx || !this.masterGain || this.muted) return;
    playVhfChimeSound(this.ctx, this.masterGain);
  }

  public playAnchorDrop(): void {
    this.ensureStarted();
    if (!this.ctx || !this.masterGain || this.muted) return;
    const now = this.ctx.currentTime;
    for (let i = 0; i < 6; i++) {
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(180 - i * 16, now + i * 0.06);
      gain.gain.setValueAtTime(0.09, now + i * 0.06);
      gain.gain.exponentialRampToValueAtTime(0.001, now + i * 0.06 + 0.05);
      osc.connect(gain);
      gain.connect(this.masterGain);
      osc.start(now + i * 0.06);
      osc.stop(now + i * 0.06 + 0.055);
    }
  }

  public setCoastalProximity(
    nearShore01: number,
    timeOfDayHours: number,
    paused: boolean,
  ): void {
    if (!this.ctx || !this.masterGain || paused || this.muted || nearShore01 <= 0.15) return;
    const now = this.ctx.currentTime;
    if (now - this.lastCoastalCueTime < 11.5) return;
    this.lastCoastalCueTime = now;

    // Subtle distant gull cry when coast is close during daylight
    const isDaylight = timeOfDayHours >= 6 && timeOfDayHours <= 20;
    if (isDaylight && Math.random() < 0.62 * nearShore01) {
      const f0 = 1520 + Math.random() * 260;
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(f0, now + 0.05);
      osc.frequency.exponentialRampToValueAtTime(f0 * 0.72, now + 0.28);
      gain.gain.setValueAtTime(0.0005, now + 0.05);
      gain.gain.linearRampToValueAtTime(0.018 * nearShore01, now + 0.09);
      gain.gain.exponentialRampToValueAtTime(0.0005, now + 0.34);
      osc.connect(gain);
      gain.connect(this.masterGain);
      osc.start(now + 0.05);
      osc.stop(now + 0.36);
    } else if (nearShore01 > 0.52) {
      // Faint moored rigging / harbor bell chime near Riva quays
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(587.3, now + 0.08);
      gain.gain.setValueAtTime(0.0005, now + 0.08);
      gain.gain.linearRampToValueAtTime(0.014 * nearShore01, now + 0.1);
      gain.gain.exponentialRampToValueAtTime(0.0005, now + 0.75);
      osc.connect(gain);
      gain.connect(this.masterGain);
      osc.start(now + 0.08);
      osc.stop(now + 0.78);
    }
  }


  public playLineStrain(tensionRatio: number): void {
    if (!this.ctx || !this.masterGain || this.muted || tensionRatio < 0.62) return;
    const now = this.ctx.currentTime;
    if (now - this.lastHarbourCreakTime < computeLineCreakCooldownSec(tensionRatio)) return;
    this.lastHarbourCreakTime = now;
    playLineCreakSound(this.ctx, this.masterGain, tensionRatio);
  }

  public playFenderThump(impactMs: number): void {
    if (!this.ctx || !this.masterGain || this.muted || impactMs <= 0.4) return;
    const now = this.ctx.currentTime;
    if (now - this.lastFenderBumpTime < 0.75) return;
    this.lastFenderBumpTime = now;
    playFenderThumpSound(this.ctx, this.masterGain, impactMs);
  }

  public dispose(): void {
    if (this.ctx) {
      void this.ctx.close();
      this.ctx = null;
    }
  }
}
