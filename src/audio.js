import { LANDMARKS, seededRandom } from './config.js?v=9';

const pentatonic = [261.63, 293.66, 329.63, 392, 440, 523.25, 587.33];
const windRecording = new URL('../assets/audio/wheat-wind.mp3?v=9', import.meta.url);
const chimeRecording = new URL('../assets/audio/wind-chimes.mp3?v=9', import.meta.url);
const windLevel = strength => .55 + .30 * Math.max(0, Math.min(1, (strength - .60) / .40));
const windBrightness = strength => 1350 + 1450 * strength;

export function createAudio() {
  const random = seededRandom(612);
  let context;
  let master;
  let windGain;
  let windFilter;
  let proceduralMix;
  let proceduralWind;
  let breathingWind;
  let windMusicGain;
  let windMusicFilter;
  let chimes;
  let chimeDecode;
  let noise;
  let paperNoise;
  let muted = false;
  let active = false;
  let unlocked = false;
  let resuming;
  let wind = 1;
  let nextAmbience = 0;
  const ambience = [
    { place: LANDMARKS.garden, reach: 11.8, notes: [5, 6, 4], octave: 2, level: .034, gap: 5.5, chime: .32 },
    { place: LANDMARKS.well, reach: 6.7, notes: [6, 3, 1], octave: 1, level: .032, gap: 4.1 },
    { place: LANDMARKS.lamp, reach: 5.6, notes: [0, 2, 0], octave: .5, level: .034, gap: 4.8, lamp: true },
    { place: LANDMARKS.rose, reach: 5.4, notes: [4, 6, 5], octave: 2, level: .031, gap: 6.0, chime: .27 },
  ];

  function initialize() {
    const Audio = window.AudioContext || window.webkitAudioContext;
    if (!Audio) throw new Error('当前浏览器不支持环境音。');
    context = new Audio();
    master = context.createGain();
    master.gain.value = 0;
    master.connect(context.destination);
    for (const spot of ambience) {
      spot.pan = context.createStereoPanner?.();
      spot.pan?.connect(master);
      if (spot.chime) {
        spot.proximity = context.createGain();
        spot.proximity.gain.value = 0;
        spot.proximity.connect(spot.pan || master);
      }
      spot.next = 0;
    }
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
    proceduralWind = context.createBufferSource();
    proceduralWind.buffer = noise;
    proceduralWind.loop = true;
    windFilter = context.createBiquadFilter();
    windFilter.type = 'lowpass';
    windFilter.frequency.value = 280 + wind * 340;
    const low = context.createBiquadFilter();
    low.type = 'highpass';
    low.frequency.value = 43;
    windGain = context.createGain();
    windGain.gain.value = .19 + wind * .12;
    proceduralMix = context.createGain();
    proceduralWind.connect(low).connect(windFilter).connect(windGain).connect(proceduralMix).connect(master);
    breathingWind = context.createOscillator();
    breathingWind.frequency.value = .15;
    const modulation = context.createGain();
    modulation.gain.value = .095;
    breathingWind.connect(modulation).connect(windGain.gain);
    proceduralWind.start();
    breathingWind.start();
  }

  async function decodeRecording(url) {
    const response = await fetch(url);
    if (!response.ok) throw new Error('Audio recording unavailable');
    return context.decodeAudioData(await response.arrayBuffer());
  }

  function startRecordedWind(buffer) {
    const source = context.createBufferSource();
    source.buffer = buffer;
    source.loop = true;
    windMusicFilter = context.createBiquadFilter();
    windMusicFilter.type = 'lowpass';
    windMusicFilter.frequency.value = windBrightness(wind);
    windMusicGain = context.createGain();
    windMusicGain.gain.value = windLevel(wind);
    const fade = context.createGain();
    source.connect(windMusicFilter).connect(windMusicGain).connect(fade).connect(master);
    const at = context.currentTime;
    fade.gain.setValueAtTime(0, at);
    fade.gain.linearRampToValueAtTime(1, at + 1.2);
    source.start(at);
    proceduralMix.gain.setValueAtTime(1, at);
    proceduralMix.gain.linearRampToValueAtTime(0, at + 1.2);
    proceduralWind.stop(at + 1.22);
    breathingWind.stop(at + 1.22);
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
    if (document.hidden) return false;
    if (unlocked && context?.state === 'running') return true;
    if (!unlocked && navigator.userActivation?.isActive === false) return false;
    try {
      if (!context) initialize();
      resuming = context.resume().then(() => {
        if (context.state !== 'running') return false;
        if (!unlocked) {
          unlocked = true;
          void decodeRecording(windRecording).then(startRecordedWind).catch(() => {});
          chimeDecode = decodeRecording(chimeRecording).then(buffer => { chimes = buffer; }).catch(() => {});
        }
        if (document.hidden) syncVisibility();
        else volume();
        return !document.hidden;
      }).catch(() => false).finally(() => { resuming = undefined; });
      return resuming;
    } catch {
      return false;
    }
  }

  function syncVisibility() {
    if (!unlocked) return;
    if (document.hidden) {
      volume();
      void context.suspend().catch(() => {});
    } else {
      void context.resume().then(volume).catch(() => {});
    }
  }

  function playChimeClip(min, max, level, fadeIn, fadeOut, destination = master) {
    if (!chimes) return false;
    const rate = .97 + random() * .06;
    const duration = Math.min(min + random() * (max - min), chimes.duration / rate);
    if (duration < fadeIn + fadeOut) return false;
    const offset = random() * Math.min(10, Math.max(0, chimes.duration - duration * rate));
    const at = context.currentTime;
    const source = context.createBufferSource();
    source.buffer = chimes;
    source.playbackRate.value = rate;
    const gain = context.createGain();
    gain.gain.setValueAtTime(0, at);
    gain.gain.linearRampToValueAtTime(level, at + fadeIn);
    gain.gain.setValueAtTime(level, at + duration - fadeOut);
    gain.gain.linearRampToValueAtTime(0, at + duration);
    source.connect(gain).connect(destination);
    source.start(at, offset, duration * rate);
    return true;
  }

  function playNotes(notes, start, spacing, octave, loudness, duration = .85, destination = master) {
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
      voice.connect(gain).connect(destination);
      gain.gain.setValueAtTime(.0005, at);
      gain.gain.exponentialRampToValueAtTime(loudness / (1 + index * .18), at + .014);
      gain.gain.exponentialRampToValueAtTime(.0005, at + duration);
      voice.start(at);
      over.start(at);
      voice.stop(at + duration + .03);
      over.stop(at + duration + .03);
    }
  }

  function chime(melody = false) {
    if (!ready()) return;
    if (melody ? playChimeClip(3.8, 4.8, .70, .15, .9) : playChimeClip(1.8, 2.4, .48, .12, .7)) return;
    playNotes(melody ? [2, 4, 6, 5, 3] : [3, 5, 6], context.currentTime, .103, 2, .064);
  }

  document.addEventListener('visibilitychange', syncVisibility);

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
      if (Math.abs(wind - strength) < .015) return;
      wind = strength;
      if (!context) return;
      const time = context.currentTime;
      windGain.gain.setTargetAtTime(.19 + wind * .12, time, .55);
      windFilter.frequency.setTargetAtTime(280 + wind * 340, time, .66);
      windMusicGain?.gain.setTargetAtTime(windLevel(wind), time, .55);
      windMusicFilter?.frequency.setTargetAtTime(windBrightness(wind), time, .66);
    },
    updateLandmarks(position, forward, elapsed, lampLit) {
      if (!ready() || elapsed < nextAmbience) return;
      nextAmbience = elapsed + .18;
      for (const spot of ambience) {
        if (spot.lamp && !lampLit) continue;
        const dx = spot.place.x - position.x, dz = spot.place.z - position.z;
        const distance = Math.hypot(dx, dz);
        const gain = (1 - Math.min(1, distance / spot.reach)) ** 2;
        const at = context.currentTime;
        spot.proximity?.gain.setTargetAtTime(gain, at, .26);
        if (gain < .014) continue;
        spot.pan?.pan.setTargetAtTime((dx * -forward.z + dz * forward.x) / Math.max(1, distance) * .76, at, .28);
        if (elapsed < spot.next) continue;
        spot.next = elapsed + spot.gap + random() * 3.0;
        if (spot.chime && playChimeClip(2.4, 3.1, spot.chime, .22, .9, spot.proximity)) continue;
        const level = spot.proximity ? spot.level : Math.max(.001, spot.level * gain);
        playNotes(spot.notes, at, .20, spot.octave, level, .70, spot.proximity || spot.pan || master);
      }
    },
    shootingStar() {
      if (ready()) playNotes([2, 5, 6, 4], context.currentTime, .11, 2, .031, 1.2);
    },
    drawWater() {
      if (!ready()) return;
      const at = context.currentTime;
      playNotes([6, 4, 2], at, .13, 1.5, .038, .38);
      playNotes([6, 4, 2], at + .31, .15, 1, .014, .53);
    },
    hearSheep() {
      if (ready()) playNotes([1, 4, 3], context.currentTime, .17, 1, .044, .64);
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
    chime,
    openingChime() {
      if (chimes || !chimeDecode) {
        chime();
        return;
      }
      let timer;
      const delay = new Promise(resolve => { timer = setTimeout(resolve, 320); });
      void Promise.race([chimeDecode, delay]).then(() => {
        clearTimeout(timer);
        chime();
      });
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
