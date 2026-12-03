import { seededRandom } from './config.js';

const pentatonic = [261.63, 293.66, 329.63, 392, 440, 523.25, 587.33];

export function createAudio() {
  const random = seededRandom(612);
  let context;
  let master;
  let windGain;
  let windFilter;
  let noise;
  let paperNoise;
  let muted = false;
  let active = false;
  let resuming;
  let wind = 1;

  function initialize() {
    const Audio = window.AudioContext || window.webkitAudioContext;
    if (!Audio) throw new Error('当前浏览器不支持环境音。');
    context = new Audio();
    master = context.createGain();
    master.gain.value = 0;
    master.connect(context.destination);
    noise = context.createBuffer(1, context.sampleRate * 3, context.sampleRate);
    paperNoise = context.createBuffer(1, Math.ceil(context.sampleRate * .46), context.sampleRate);
    const data = noise.getChannelData(0);
    const paperSamples = paperNoise.getChannelData(0);
    let smooth = 0;
    for (let index = 0; index < data.length; index++) {
      const white = random() * 2 - 1;
      if (index < paperSamples.length) paperSamples[index] = white;
      smooth = smooth * .82 + white * .18;
      data[index] = .68 * smooth + .32 * white;
    }
    const source = context.createBufferSource();
    source.buffer = noise;
    source.loop = true;
    windFilter = context.createBiquadFilter();
    windFilter.type = 'lowpass';
    windFilter.frequency.value = 468;
    const low = context.createBiquadFilter();
    low.type = 'highpass';
    low.frequency.value = 43;
    windGain = context.createGain();
    windGain.gain.value = .30;
    source.connect(low).connect(windFilter).connect(windGain).connect(master);
    const breath = context.createOscillator();
    breath.frequency.value = .15;
    const modulation = context.createGain();
    modulation.gain.value = .095;
    breath.connect(modulation).connect(windGain.gain);
    source.start();
    breath.start();
  }

  function volume() {
    if (!master || context.state !== 'running') return;
    const gain = master.gain;
    const time = context.currentTime;
    const audible = active && !muted && !document.hidden;
    if (gain.cancelAndHoldAtTime) {
      gain.cancelAndHoldAtTime(time);
    } else {
      const current = gain.value;
      gain.cancelScheduledValues(time);
      gain.setValueAtTime(current, time);
    }
    gain.linearRampToValueAtTime(audible ? .43 : 0, time + (audible ? .85 : .04));
  }

  function ready() {
    return active && !muted && !document.hidden && context?.state === 'running';
  }

  async function enable() {
    if (resuming) return resuming;
    if (context?.state === 'running') return true;
    if (navigator.userActivation?.isActive === false) return false;
    try {
      if (!context) initialize();
      resuming = context.resume().then(() => {
        volume();
        return context.state === 'running';
      }).catch(() => false).finally(() => { resuming = undefined; });
      return resuming;
    } catch {
      return false;
    }
  }

  function playNotes(notes, start, spacing, octave, loudness) {
    for (const [index, note] of notes.entries()) {
      const at = start + index * spacing;
      const voice = context.createOscillator();
      const over = context.createOscillator();
      voice.frequency.value = pentatonic[note] * octave;
      over.frequency.value = voice.frequency.value * 2.005;
      const gain = context.createGain();
      const overtone = context.createGain();
      overtone.gain.value = .18;
      over.connect(overtone).connect(gain);
      voice.connect(gain).connect(master);
      gain.gain.setValueAtTime(.0005, at);
      gain.gain.exponentialRampToValueAtTime(loudness / (1 + index * .18), at + .014);
      gain.gain.exponentialRampToValueAtTime(.0005, at + .85);
      voice.start(at);
      over.start(at);
      voice.stop(at + .88);
      over.stop(at + .88);
    }
  }

  document.addEventListener('visibilitychange', volume);

  return {
    enable,
    get muted() { return muted; },
    setMuted(value) {
      muted = Boolean(value);
      volume();
    },
    setActive(value) {
      if (active === value) return;
      active = value;
      volume();
    },
    setWind(strength) {
      if (Math.abs(wind - strength) < .015 || !context) return;
      wind = strength;
      const time = context.currentTime;
      windGain.gain.setTargetAtTime(.19 + wind * .12, time, .55);
      windFilter.frequency.setTargetAtTime(280 + wind * 340, time, .66);
    },
    step(weight) {
      if (!ready()) return;
      const time = context.currentTime;
      const source = context.createBufferSource();
      source.buffer = noise;
      const filter = context.createBiquadFilter();
      filter.type = 'bandpass';
      filter.frequency.value = 730 + random() * 1300;
      filter.Q.value = .7;
      const gain = context.createGain();
      gain.gain.setValueAtTime(.001, time);
      gain.gain.exponentialRampToValueAtTime(.24 * weight, time + .022);
      gain.gain.exponentialRampToValueAtTime(.001, time + .19);
      source.connect(filter).connect(gain).connect(master);
      source.start(time, random() * 2.4, .23);
    },
    chime(melody = false) {
      if (!ready()) return;
      playNotes(melody ? [2, 4, 6, 5, 3] : [3, 5, 6], context.currentTime, .103, 2, .064);
    },
    playPaperUnfold() {
      if (!ready()) return;
      const time = context.currentTime;
      const source = context.createBufferSource();
      source.buffer = paperNoise;
      const filter = context.createBiquadFilter();
      filter.type = 'bandpass';
      filter.Q.value = .65;
      filter.frequency.setValueAtTime(1460, time);
      filter.frequency.exponentialRampToValueAtTime(740, time + .45);
      const gain = context.createGain();
      gain.gain.setValueAtTime(.0005, time);
      gain.gain.exponentialRampToValueAtTime(.115, time + .068);
      gain.gain.exponentialRampToValueAtTime(.042, time + .168);
      gain.gain.linearRampToValueAtTime(.081, time + .245);
      gain.gain.exponentialRampToValueAtTime(.0005, time + .45);
      source.connect(filter).connect(gain).connect(master);
      source.start(time);
      playNotes([0, 2, 3], time + .44, .145, 1, .045);
    },
    playPaperFold() {
      if (!ready()) return;
      playNotes([3, 2], context.currentTime, .15, 1, .035);
    },
  };
}
