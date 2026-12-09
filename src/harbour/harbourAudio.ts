export function computeVhfChimeFreqs(): readonly [number, number] {
  return [880, 1174.66];
}

export function computeLineCreakCooldownSec(tensionRatio: number): number {
  const clamped = Math.max(0.6, Math.min(1.0, tensionRatio));
  return 4.5 - (clamped - 0.6) * 7.5;
}

export function playVhfChimeSound(ctx: AudioContext, dest: AudioNode): void {
  const now = ctx.currentTime;
  const [f1, f2] = computeVhfChimeFreqs();
  [f1, f2].forEach((freq, idx) => {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(freq, now + idx * 0.11);
    gain.gain.setValueAtTime(0.0005, now + idx * 0.11);
    gain.gain.linearRampToValueAtTime(0.055, now + idx * 0.11 + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0005, now + idx * 0.11 + 0.24);
    osc.connect(gain);
    gain.connect(dest);
    osc.start(now + idx * 0.11);
    osc.stop(now + idx * 0.11 + 0.26);
  });
}

export function playLineCreakSound(
  ctx: AudioContext,
  dest: AudioNode,
  tensionRatio: number,
): void {
  const now = ctx.currentTime;
  const osc = ctx.createOscillator();
  const filter = ctx.createBiquadFilter();
  const gain = ctx.createGain();

  osc.type = 'triangle';
  const baseHz = 135 + Math.min(1, Math.max(0, tensionRatio)) * 95;
  osc.frequency.setValueAtTime(baseHz, now);
  osc.frequency.exponentialRampToValueAtTime(baseHz * 0.72, now + 0.19);

  filter.type = 'bandpass';
  filter.frequency.value = 340;
  filter.Q.value = 3.2;

  gain.gain.setValueAtTime(0.0005, now);
  gain.gain.linearRampToValueAtTime(0.045 * Math.min(1, tensionRatio), now + 0.03);
  gain.gain.exponentialRampToValueAtTime(0.0005, now + 0.22);

  osc.connect(filter);
  filter.connect(gain);
  gain.connect(dest);
  osc.start(now);
  osc.stop(now + 0.24);
}

export function playFenderThumpSound(
  ctx: AudioContext,
  dest: AudioNode,
  impactMs: number,
): void {
  const now = ctx.currentTime;
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  const weight = Math.min(1, Math.max(0.25, impactMs / 1.8));

  osc.type = 'sine';
  osc.frequency.setValueAtTime(86, now);
  osc.frequency.exponentialRampToValueAtTime(36, now + 0.16);

  gain.gain.setValueAtTime(0.11 * weight, now);
  gain.gain.exponentialRampToValueAtTime(0.0008, now + 0.18);

  osc.connect(gain);
  gain.connect(dest);
  osc.start(now);
  osc.stop(now + 0.2);
}
