/* HoneyBound 1 music + layered buzz behavior, adapted to HB2 state.
   One AudioContext, one graph, one music element: no overlapping loops. */
(function (root) {
  'use strict';

  var context = null;
  var beeBuzz = null, enemyBuzz = null, swarmBuzz = null;
  var levelMusic = new Audio();
  var introMusic = new Audio('assets/audio/hb1/intro.mp3');
  var endLevel1 = new Audio('assets/audio/hb2/end-level-1.mp3');
  var endLevel2 = new Audio('assets/audio/hb2/end-level-2.mp3');
  var endLevelSounds = [endLevel1, endLevel2];
  var gameOverContinue = new Audio('assets/audio/hb2/game-over-continue.mp3');
  var mintSuccess = new Audio('assets/audio/hb2/x1x-minted.mp3');
  var lastTrack = 0, endLevelIndex = 0, activeState = null, started = false, destroyed = false;
  var lastEndLevelSrc = '', gameOverPlayCount = 0;
  var tickHandle = null;

  introMusic.preload = 'metadata';
  introMusic.loop = false;
  introMusic.volume = 0.13;
  levelMusic.preload = 'metadata';
  levelMusic.loop = true;
  levelMusic.volume = 0.13;
  endLevel1.preload = endLevel2.preload = 'auto';
  endLevel1.volume = 0.55;
  endLevel2.volume = 0.70;
  gameOverContinue.preload = 'auto';
  gameOverContinue.volume = 0.85;
  mintSuccess.preload = 'auto';
  mintSuccess.volume = 0.58;

  function muted() {
    return root.__HB2_MUTED === true;
  }

  function gameState() {
    return root.__debug && root.__debug.getState ? root.__debug.getState() : null;
  }

  function paused() {
    var overlay = document.getElementById('ov-pause');
    return !!(overlay && !overlay.classList.contains('off'));
  }

  function createBeeBuzz(ac) {
    var osc = ac.createOscillator();
    var harmonic = ac.createOscillator();
    var gain = ac.createGain();
    var harmonicGain = ac.createGain();
    var filter = ac.createBiquadFilter();
    osc.type = 'sawtooth'; osc.frequency.value = 105;
    harmonic.type = 'triangle'; harmonic.frequency.value = 214;
    filter.type = 'bandpass'; filter.frequency.value = 430; filter.Q.value = 0.72;
    gain.gain.value = 0.0001; harmonicGain.gain.value = 0.0001;
    osc.connect(filter); harmonic.connect(harmonicGain); harmonicGain.connect(filter);
    filter.connect(gain); gain.connect(ac.destination);
    osc.start(); harmonic.start();
    return { osc: osc, harmonic: harmonic, gain: gain, harmonicGain: harmonicGain };
  }

  function createEnemyBuzz(ac) {
    var osc = ac.createOscillator();
    var filter = ac.createBiquadFilter();
    var gain = ac.createGain();
    var pan = ac.createStereoPanner();
    osc.type = 'sawtooth'; osc.frequency.value = 148;
    filter.type = 'bandpass'; filter.frequency.value = 520; filter.Q.value = 1.1;
    gain.gain.value = 0.0001;
    osc.connect(filter); filter.connect(gain); gain.connect(pan); pan.connect(ac.destination);
    osc.start();
    return { osc: osc, filter: filter, gain: gain, pan: pan };
  }

  function createSwarmBuzz(ac) {
    var low = ac.createOscillator();
    var high = ac.createOscillator();
    var highGain = ac.createGain();
    var filter = ac.createBiquadFilter();
    var gain = ac.createGain();
    low.type = 'sawtooth'; low.frequency.value = 76;
    high.type = 'triangle'; high.frequency.value = 154;
    highGain.gain.value = 0.18;
    filter.type = 'lowpass'; filter.frequency.value = 320; filter.Q.value = 0.9;
    gain.gain.value = 0.0001;
    low.connect(filter); high.connect(highGain); highGain.connect(filter);
    filter.connect(gain); gain.connect(ac.destination);
    low.start(); high.start();
    return { low: low, high: high, highGain: highGain, filter: filter, gain: gain };
  }

  function ensureGraph() {
    if (!context) return;
    if (!beeBuzz) beeBuzz = createBeeBuzz(context);
    if (!enemyBuzz) enemyBuzz = createEnemyBuzz(context);
    if (!swarmBuzz) swarmBuzz = createSwarmBuzz(context);
  }

  function unlock() {
    if (destroyed) return null;
    var AC = root.AudioContext || root.webkitAudioContext;
    if (!AC) return null;
    if (!context) context = new AC();
    ensureGraph();
    if (context.state === 'suspended') void context.resume();
    var source = context.createBufferSource();
    source.buffer = context.createBuffer(1, 1, 22050);
    source.connect(context.destination);
    source.start(0);
    return context;
  }

  function playLevelMusic() {
    if (muted()) return;
    var next = 1 + Math.floor(Math.random() * 16);
    if (next === lastTrack) next = next % 16 + 1;
    lastTrack = next;
    introMusic.pause();
    levelMusic.pause();
    levelMusic.src = 'assets/audio/hb1/tracks/' + next + '.mp3';
    levelMusic.currentTime = 0;
    void levelMusic.play().catch(function () {});
  }

  function playWaveClear() {
    // This is the authoritative music-stop boundary at successful completion.
    levelMusic.pause();
    if (muted()) return;
    unlock();
    var clip = endLevelSounds[endLevelIndex % endLevelSounds.length];
    endLevelIndex += 1;
    clip.pause();
    clip.currentTime = 0;
    lastEndLevelSrc = clip.src;
    void clip.play().catch(function () {});
  }

  function playGameOver() {
    if (muted()) return;
    unlock();
    gameOverContinue.pause();
    gameOverContinue.currentTime = 0;
    gameOverPlayCount += 1;
    void gameOverContinue.play().catch(function () {});
  }

  function playMintSuccess() {
    if (muted()) return;
    unlock();
    mintSuccess.pause();
    mintSuccess.currentTime = 0;
    void mintSuccess.play().catch(function () {});
  }

  function quietGraph(now) {
    if (beeBuzz) {
      beeBuzz.gain.gain.setTargetAtTime(0.0001, now, 0.08);
      beeBuzz.harmonicGain.gain.setTargetAtTime(0.0001, now, 0.08);
    }
    if (enemyBuzz) enemyBuzz.gain.gain.setTargetAtTime(0.0001, now, 0.08);
    if (swarmBuzz) swarmBuzz.gain.gain.setTargetAtTime(0.0001, now, 0.10);
  }

  function updateBuzz(state) {
    if (!context || !beeBuzz || !enemyBuzz || !swarmBuzz) return;
    var now = context.currentTime;
    var quiet = muted() || document.hidden || paused() || !state ||
      state.dead || state.levelComplete || context.state !== 'running';
    if (quiet) { quietGraph(now); return; }

    var boosting = !!state.boosting;
    var speed = state.speed || 0;
    var pitch = (boosting ? 165 : 100) + speed * 1.35;
    beeBuzz.gain.gain.setTargetAtTime(boosting ? 0.022 : 0.006, now, 0.09);
    beeBuzz.harmonicGain.gain.setTargetAtTime(boosting ? 0.34 : 0.16, now, 0.11);
    beeBuzz.osc.frequency.setTargetAtTime(pitch, now, 0.08);
    beeBuzz.harmonic.frequency.setTargetAtTime(pitch * 2.04 + Math.sin(state.time * 17) * 7, now, 0.06);

    var nearest = Infinity, enemyPan = 0;
    var attackKinds = root.HONEYB2 && root.HONEYB2.ENEMY ? root.HONEYB2.ENEMY.ATTACK_KINDS : [];
    var laneXOf = root.HONEYB2 && root.HONEYB2.laneXOf;
    for (var i = 0; i < state.obstacles.length; i++) {
      var candidate = state.obstacles[i];
      if (attackKinds.indexOf(candidate.kind) < 0 || candidate.spent) continue;
      var distance = Math.abs(candidate.z - state.distance);
      if (distance < nearest) {
        nearest = distance;
        var candidateX = laneXOf ? laneXOf(candidate.atkLane === undefined ? candidate.lane : candidate.atkLane) : 0;
        var playerX = laneXOf ? laneXOf(state.lane) : 0;
        enemyPan = Math.max(-0.8, Math.min(0.8, (candidateX - playerX) / 4.8));
      }
    }
    var enemyProximity = Math.max(0, Math.min(1, (15 - nearest) / 13));
    enemyBuzz.gain.gain.setTargetAtTime(0.016 * enemyProximity * enemyProximity, now, 0.12);
    enemyBuzz.pan.pan.setTargetAtTime(enemyPan, now, 0.10);
    enemyBuzz.osc.frequency.setTargetAtTime(132 + enemyProximity * 54, now, 0.09);
    enemyBuzz.filter.frequency.setTargetAtTime(420 + enemyProximity * 360, now, 0.12);

    var L = root.HONEYB2.L;
    var swarmDistance = state.swarmDistance === undefined ? L.SWARM_START_DIST : state.swarmDistance;
    var swarmProximity = 1 - Math.max(0, Math.min(1,
      (swarmDistance - L.SWARM_MIN_DIST) / (L.SWARM_MAX_DIST - L.SWARM_MIN_DIST)));
    var swarmIntensity = Math.pow(swarmProximity, 1.35);
    swarmBuzz.gain.gain.setTargetAtTime(0.032 * swarmIntensity, now, 0.16);
    swarmBuzz.low.frequency.setTargetAtTime(72 + swarmProximity * 68, now, 0.14);
    swarmBuzz.high.frequency.setTargetAtTime(147 + swarmProximity * 141 + Math.sin(state.time * 9) * 4, now, 0.10);
    swarmBuzz.highGain.gain.setTargetAtTime(0.12 + swarmProximity * 0.30, now, 0.16);
    swarmBuzz.filter.frequency.setTargetAtTime(260 + swarmProximity * 760, now, 0.18);
  }

  function update() {
    if (destroyed) return;
    var state = gameState();
    var active = !!(state && state.time > 0 && !state.dead && !state.levelComplete);
    if (state && state !== activeState) {
      activeState = state;
      started = false;
    }
    if (active && !started && context) {
      started = true;
      playLevelMusic();
    }
    if (!active || paused() || document.hidden || muted()) {
      if (!levelMusic.paused) levelMusic.pause();
    } else if (started && levelMusic.src && levelMusic.paused) {
      void levelMusic.play().catch(function () {});
    }
    levelMusic.volume = muted() ? 0 : 0.13;
    updateBuzz(state);
  }

  function stopNode(node) { try { if (node) node.stop(); } catch (e) {} }
  function destroy() {
    if (destroyed) return;
    destroyed = true;
    if (tickHandle) clearInterval(tickHandle);
    levelMusic.pause(); introMusic.pause(); endLevel1.pause(); endLevel2.pause();
    gameOverContinue.pause(); mintSuccess.pause();
    stopNode(beeBuzz && beeBuzz.osc); stopNode(beeBuzz && beeBuzz.harmonic);
    stopNode(enemyBuzz && enemyBuzz.osc);
    stopNode(swarmBuzz && swarmBuzz.low); stopNode(swarmBuzz && swarmBuzz.high);
    if (context) void context.close();
  }

  function status() {
    return {
      contextState: context ? context.state : 'locked',
      graphCount: (beeBuzz ? 1 : 0) + (enemyBuzz ? 1 : 0) + (swarmBuzz ? 1 : 0),
      musicSrc: levelMusic.src,
      musicPaused: levelMusic.paused,
      endLevelIndex: endLevelIndex,
      lastEndLevelSrc: lastEndLevelSrc,
      gameOverPlayCount: gameOverPlayCount,
      beeGain: beeBuzz ? beeBuzz.gain.gain.value : 0,
      enemyGain: enemyBuzz ? enemyBuzz.gain.gain.value : 0,
      swarmGain: swarmBuzz ? swarmBuzz.gain.gain.value : 0
    };
  }

  document.addEventListener('pointerdown', unlock, { capture: true, passive: true });
  document.addEventListener('keydown', unlock, { capture: true, passive: true });
  root.addEventListener('pagehide', destroy, { once: true });
  tickHandle = setInterval(update, 33);

  root.HONEYB_AUDIO = {
    unlock: unlock,
    update: update,
    destroy: destroy,
    playWaveClear: playWaveClear,
    playGameOver: playGameOver,
    playMintSuccess: playMintSuccess,
    getStatus: status,
    createBeeBuzz: createBeeBuzz,
    createEnemyBuzz: createEnemyBuzz,
    createSwarmBuzz: createSwarmBuzz
  };
})(window);
