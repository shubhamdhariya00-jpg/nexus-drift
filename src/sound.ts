export class Sound {
  private ctx?: AudioContext;
  private master?: GainNode;
  private engine?: OscillatorNode;
  private engineGain?: GainNode;
  private squeal?: BiquadFilterNode;
  private squealGain?: GainNode;

  start() {
    if (this.ctx) {
      void this.ctx.resume();
      return;
    }
    const ctx = this.ctx = new AudioContext();
    const master = this.master = ctx.createGain();
    master.gain.value = 0;
    master.connect(ctx.destination);
    this.engine = ctx.createOscillator();
    this.engine.type = 'sawtooth';
    const low = ctx.createBiquadFilter();
    low.type = 'lowpass';
    low.frequency.value = 235;
    this.engineGain = ctx.createGain();
    this.engineGain.gain.value = 0;
    this.engine.connect(low).connect(this.engineGain).connect(master);
    this.engine.start();
    const noise = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
    const data = noise.getChannelData(0);
    for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
    const source = ctx.createBufferSource();
    source.buffer = noise;
    source.loop = true;
    this.squeal = ctx.createBiquadFilter();
    this.squeal.type = 'bandpass';
    this.squeal.Q.value = 5;
    this.squealGain = ctx.createGain();
    this.squealGain.gain.value = 0;
    source.connect(this.squeal).connect(this.squealGain).connect(master);
    source.start();
  }

  update(mute: boolean, driving: boolean, speed: number, slip: number, throttle: number) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    this.master!.gain.setTargetAtTime(mute ? 0 : .5, t, .045);
    this.engine!.frequency.setTargetAtTime(39 + speed * 3.3 + throttle * 12, t, .06);
    this.engineGain!.gain.setTargetAtTime(driving ? .035 + throttle * .065 : 0, t, .075);
    this.squeal!.frequency.setTargetAtTime(830 + speed * 22, t, .08);
    this.squealGain!.gain.setTargetAtTime(driving && speed > 8 ? Math.min(.16, Math.max(0, slip - .16) * .22) : 0, t, .07);
  }

  beep(high = false, impact = false) {
    if (!this.ctx || !this.master) return;
    const ctx = this.ctx;
    const oscillator = ctx.createOscillator();
    const gain = ctx.createGain();
    const t = ctx.currentTime;
    oscillator.type = impact ? 'triangle' : 'sine';
    oscillator.frequency.setValueAtTime(impact ? 98 : high ? 860 : 460, t);
    if (impact) oscillator.frequency.exponentialRampToValueAtTime(35, t + .14);
    gain.gain.setValueAtTime(.25, t);
    gain.gain.exponentialRampToValueAtTime(.001, t + .2);
    oscillator.connect(gain).connect(this.master);
    oscillator.start(t);
    oscillator.stop(t + .21);
  }
}
