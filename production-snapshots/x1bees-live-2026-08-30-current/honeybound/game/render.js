/* HONEYBOUND 2.0 — Three.js renderer + input + HUD + audio.
   Simulation lives in core.js (window.HONEYB2); assets in assets.js (window.HONEYB_ASSETS). */
(function () {
  'use strict';
  var A = window.HONEYB2, L = A.L, K = A.K, P = A.P, AS = window.HONEYB_ASSETS;

  /* ---------------- reduced motion ---------------- */
  var reduced = false;
  try { reduced = window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches; } catch (e) {}

  /* ---------------- audio ---------------- */
  var AC = null, muted = false, noiseBuf = null;
  window.__HB2_MUTED = false;
  function actx() {
    if (!AC) {
      try {
        AC = new (window.AudioContext || window.webkitAudioContext)();
        // Felix improvements: a reusable white-noise buffer for impact/crackle
        // layers (hit thump, death burst, coin sparkle).
        var len = Math.floor(AC.sampleRate * 0.5);
        noiseBuf = AC.createBuffer(1, len, AC.sampleRate);
        var d = noiseBuf.getChannelData(0);
        for (var ni = 0; ni < len; ni++) d[ni] = Math.random() * 2 - 1;
      } catch (e) { return null; }
    }
    if (AC && AC.state === 'suspended') AC.resume();
    return AC;
  }
  function beep(freq, dur, type, vol, slideTo) {
    if (muted) return;
    var c = actx(); if (!c) return;
    var o = c.createOscillator(), g = c.createGain(), t0 = c.currentTime;
    o.type = type || 'sine';
    o.frequency.setValueAtTime(freq, t0);
    if (slideTo) o.frequency.exponentialRampToValueAtTime(slideTo, t0 + dur);
    g.gain.setValueAtTime(vol || 0.05, t0);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    o.connect(g); g.connect(c.destination);
    o.start(t0); o.stop(t0 + dur + 0.02);
  }
  // Felix improvements: filtered noise burst — the "body" behind impacts.
  function noiseHit(dur, vol, freq, q) {
    if (muted || !noiseBuf) return;
    var c = actx(); if (!c) return;
    try {
      var s = c.createBufferSource(), g = c.createGain(), f = c.createBiquadFilter(), t0 = c.currentTime;
      s.buffer = noiseBuf;
      f.type = 'bandpass'; f.frequency.value = freq; f.Q.value = q;
      g.gain.setValueAtTime(vol, t0);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
      s.connect(f); f.connect(g); g.connect(c.destination);
      s.start(t0); s.stop(t0 + dur + 0.02);
    } catch (e) {}
  }
  var snd = {
    jump:   function () { beep(320, 0.14, 'sine', 0.05, 660); },
    slide:  function () { beep(480, 0.12, 'triangle', 0.04, 220); },
    switch: function () { beep(440, 0.07, 'sine', 0.03, 560); },
    coin:   function (chain) {
      var c = Math.min(24, (chain || 1) - 1);
      var base = 880 + c * 42;               // chain rises ~a major third per 8
      beep(base, 0.09, 'sine', 0.05, base * 1.5);
      setTimeout(function () { beep(base * 1.5, 0.1, 'sine', 0.04, base * 2); }, 60);
      noiseHit(0.05, 0.015, 5200, 3);
    },
    honey:  function () { beep(523, 0.1, 'sine', 0.05, 784); setTimeout(function(){ beep(784, 0.12, 'sine', 0.05, 1046); }, 90); setTimeout(function(){ beep(1046, 0.14, 'sine', 0.04, 1318); }, 180); },
    clean:  function () { beep(988, 0.09, 'triangle', 0.05, 1318); setTimeout(function(){ beep(1568, 0.12, 'triangle', 0.045, 1760); }, 70); },
    hit:    function () { beep(190, 0.18, 'sawtooth', 0.055, 78); noiseHit(0.16, 0.06, 420, 0.9); },
    gateBump: function () { // honey-sticky "squelch" — soft, distinct from a hit
      beep(360, 0.16, 'sine', 0.06, 140); noiseHit(0.12, 0.04, 900, 1.2);
    },
    death:  function () { beep(300, 0.55, 'sawtooth', 0.06, 60); noiseHit(0.45, 0.07, 300, 0.8); },
    start:  function () { beep(392, 0.09, 'sine', 0.04, 523); setTimeout(function(){ beep(659, 0.12, 'sine', 0.04, 784); }, 80); },
    best:   function () { beep(660, 0.1, 'sine', 0.05, 990); }
  };

  /* ---------------- three.js setup ---------------- */
  var stage = document.getElementById('stage');
  var renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
  // Portrait phones were rendering up to 780x1688 backing pixels at DPR 2.
  // A conservative 1.5 cap removes ~44% of that fill cost while desktop
  // keeps its existing 2x ceiling.
  var portraitRenderCap = window.innerHeight > window.innerWidth * 1.2;
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, portraitRenderCap ? 1.5 : 2));
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  stage.appendChild(renderer.domElement);

  var scene = new THREE.Scene();
  scene.fog = new THREE.FogExp2(0x2a4a45, 0.013);

  var camera = new THREE.PerspectiveCamera(58, 1, 0.1, 400);

  // Warm golden-hour lighting balanced with cool jungle
  scene.add(new THREE.AmbientLight(0x556655, 1.3));
  var sun = new THREE.DirectionalLight(0xffd080, 2.2);
  // High up and BEHIND the camera, aimed down the track:
  //  · near/far span the whole visible track (z ≈ +15 … -SPAWN_AHEAD 96),
  //    so every obstacle/tree casts a shadow from frame one — no pop-in
  //    (the old light at z=-8 looking +z put the readable track behind the
  //    shadow frustum, so shadows appeared only in the last few meters).
  //  · steep angle keeps shadow lengths short (~1x object height) instead of
  //    long grazing streaks across the lanes.
  sun.position.set(10, 95, 24);
  sun.castShadow = true;
  // Bounds measured in the light's shadow-camera space against the track box
  // x[±16] y[0,20] z[−100,16]: view x[−25,19] · y[−62,37] · depth[−155,−74].
  // The whole visible track is inside the frustum from frame one — no pop-in.
  sun.target.position.set(0, 0, -70);
  scene.add(sun.target);
  sun.shadow.mapSize.set(2048, 2048);
  sun.shadow.camera.left = -26; sun.shadow.camera.right = 21;
  sun.shadow.camera.top = 38; sun.shadow.camera.bottom = -64;
  sun.shadow.camera.near = 64; sun.shadow.camera.far = 166;
  sun.shadow.bias = -0.0005;
  scene.add(sun);
  var rim = new THREE.PointLight(0xff8a30, 0.7, 45);
  rim.position.set(0, 6, -20);
  scene.add(rim);
  var fill = new THREE.PointLight(0x4a9a8a, 0.5, 70);
  fill.position.set(0, 4, 18);
  scene.add(fill);

  /* ---------------- environment (built once) ---------------- */
  var LANE_X = [A.laneXOf(0), A.laneXOf(1), A.laneXOf(2)];

  /* HB1 port (Slice 1): authoritative Bee vertical transform.
     Composed ONCE per frame from measured sprite geometry (see measured
     opaque PNG bounds in the header note below); no later code may assign
     player.position.y for the alive Bee.
       baselineY = BEE_BASE_Y   flight baseline above road plane (y=0 top)
       bob       = sin(S.time*9) * 0.06, gated off while airborne
       jump      = core.jumpHeight(S)
       slideDrop = BEE_SLIDE_DROP when sliding (HB1 duckDrop * 0.46)
       hitDip    = BEE_HIT_DIP when S.stagger > 0, scaled by remaining
                   stagger so the impact visibly interrupts forward motion
                   and recovers smoothly without breaking lane control.
     Measured opaque bounds (assets/characters/honeybound-bee-*.png, 1254px
     canvas, alpha > 40): back  bottom pad 150px / top pad 120px
                           side bottom pad 275px / top pad 166px
                           right bottom pad 270px / top pad 140px
     Opaque body bottom of the back view at BEE_BASE_Y:
       plane bottom = 1.50 - 1.30 = 0.20
       opaque bottom = 0.20 + (150/1254) * 2.6 = 0.51  > 0.0  -> no clip
     The soft shadow at plane y=0.02 reads as the flight shadow. The 1.50
     baseline is the user-directed slightly lower hover while retaining clear
     separation between the opaque Bee body and the road. */
  var BEE_BASE_Y = 1.50;
  var BEE_BOB_AMP = 0.06;
  var BEE_BOB_FREQ = 9;
  var BEE_SLIDE_DROP = 0.46;
  var BEE_HIT_DIP = 0.34;
  // Motion-comfort camera: keep the horizon mostly stable on desktop while
  // retaining a small amount of intentional lane/jump feedback. Impacts use a
  // short deterministic horizontal impulse—never random vertical shake.
  var CAMERA_LANE_FOLLOW = 0.12;
  var CAMERA_JUMP_FOLLOW = 0.08;
  var CAMERA_LOOK_FOLLOW = 0.06;
  var CAMERA_SHAKE_X = 0.08;
  var CAMERA_SHAKE_FREQ = 42;
  var CAMERA_SHAKE_DECAY = 0.82;
  var env = new THREE.Group();
  scene.add(env);

  var skyDome = AS.skydome();
  env.add(skyDome);
  var firstZoneBackdrop = AS.firstZoneBackdrop();
  env.add(firstZoneBackdrop);

  // temple bridge: one long stone floor. Keep the floor and water textures
  // as module variables so the frame loop can scroll their .offset each frame
  // — this is what makes the track surface visibly flow toward the camera.
  var floorTex = AS.dirtTexture ? AS.dirtTexture() : AS.stoneTexture();
  var waterTex = AS.waterTexture();
  var bridge = AS.templeSegment(400, { floorTex: floorTex, waterTex: waterTex });
  bridge.userData.isScenery = true;
  bridge.traverse(function (n) { if (n.isMesh) n.receiveShadow = true; });
  env.add(bridge);

  var appliedCampaignZone = -1;
  function applyCampaignTheme(campaign) {
    if (!campaign || campaign.zone === appliedCampaignZone) return;
    var theme = campaign.theme;
    appliedCampaignZone = campaign.zone;
    scene.fog.color.setHex(theme.fog);
    firstZoneBackdrop.visible = campaign.zone === 0;
    skyDome.visible = campaign.zone !== 0;
    skyDome.material.color.setHex(theme.sky);
    sun.color.setHex(theme.sun);
    rim.color.setHex(theme.rim);
    fill.color.setHex(theme.fill);
    floorTex = AS.groundTextureForZone(campaign.zone);
    bridge.traverse(function (node) {
      if (!node.isMesh || !node.material) return;
      var surface = node.userData.campaignSurface;
      if (surface === 'road' || surface === 'curb') {
        node.material.map = floorTex;
        node.material.color.setHex(theme.road);
        if (surface === 'curb') node.material.color.multiplyScalar(0.72);
        node.material.needsUpdate = true;
      } else if (surface === 'seam') {
        node.material.color.setHex(theme.road).multiplyScalar(0.62);
      } else if (surface === 'water') {
        node.material.color.setHex(theme.water);
      }
    });
  }

  // destination hive landmark far ahead
  var hive = AS.hiveLandmark();
  hive.position.set(0, 0, -L.LEVEL1_GOAL);
  hive.userData.isScenery = true;
  env.add(hive);

  // waterfalls on the cliff sides
  var waterfalls = [];
  [-1, 1].forEach(function (s, idx) {
    var wf = AS.waterfall();
    wf.position.set(s * 9.5, 0, -90 + idx * 30);
    wf.userData.isScenery = true;
    waterfalls.push(wf);
    env.add(wf);
  });

  // torches along the bridge (alternating sides)
  var torches = [];
  for (var ti = 0; ti < 14; ti++) {
    var t = AS.torch();
    var tside = ti % 2 ? 1 : -1;
    t.position.set(tside * 4.6, 0, -ti * 26 - 12);
    t.userData.isScenery = true;
    torches.push(t);
    env.add(t);
  }

  // Seeded banner gates. Core owns the route plan; this bounded pool projects
  // those exact crossings without allocating/recycling during gameplay.
  var MAX_BANNER_GATES = 16;
  var gates = [];
  for (var gi = 0; gi < MAX_BANNER_GATES; gi++) {
    var ga = AS.gateArch();
    ga.position.set(0, 0, -9999);
    ga.visible = false;
    ga.userData.isScenery = true;
    gates.push(ga);
    env.add(ga);
  }

  // temple columns / towers framing the path
  var columns = [];
  for (var ci = 0; ci < 12; ci++) {
    var col = AS.towerColumn();
    var cside = ci % 2 ? 1 : -1;
    col.position.set(cside * (5.6 + (ci % 3) * 0.5), 0, -ci * 30 - 18);
    col.userData.isScenery = true;
    columns.push(col);
    env.add(col);
  }

  // layered forest: two ordinary tree families rooted on continuous banks
  // beyond the river. Every model base is y=0, matching the bank top exactly.
  var TREE_GROUND_Y = 0;
  var forestBanks = [];
  [-1, 1].forEach(function (side) {
    var bank = AS.forestBank();
    bank.position.set(side * 14.0, -0.60, -90);
    bank.userData.isScenery = true;
    forestBanks.push(bank);
    env.add(bank);
  });

  var veg = [];
  for (var vi = 0; vi < 20; vi++) {
    var vt = AS.vegetation(vi % 2);
    var vside = vi % 2 ? 1 : -1;
    vt.position.set(vside * (10.7 + (vi % 3) * 1.15), TREE_GROUND_Y, -vi * 19 - 8);
    vt.scale.setScalar(0.88 + (vi % 4) * 0.05);
    vt.userData.isScenery = true;
    veg.push(vt);
    env.add(vt);
  }

  // Occasional natural ground details, kept outside the gameplay corridor.
  var forestDetails = [];
  for (var di = 0; di < 12; di++) {
    var detail = AS.forestDetail(di % 3 === 0 ? 'mushroom' : 'rock');
    var dside = di % 2 ? 1 : -1;
    detail.position.set(dside * (10.4 + (di % 4) * 0.72), TREE_GROUND_Y, -di * 31 - 16);
    detail.scale.setScalar(di % 3 === 0 ? 1.25 : 1.45 + (di % 2) * 0.18);
    detail.userData.isScenery = true;
    forestDetails.push(detail);
    env.add(detail);
  }

  // Immutable descriptors reused by the frame loop. Keeping these outside
  // frame() removes temporary objects and arrays from every rendered frame.
  var sceneryScrollLists = [
    { list: torches, spacing: 26 },
    { list: columns, spacing: 30 },
    { list: veg, spacing: 19 },
    { list: forestDetails, spacing: 31 }
  ];

  // Far tree line uses the same grounded banks and deterministic placement.
  var farTrees = [];
  for (var fi = 0; fi < 16; fi++) {
    var ft = AS.vegetation((fi + 1) % 2);
    ft.scale.setScalar(1.28 + (fi % 4) * 0.10);
    var fside = fi % 2 ? 1 : -1;
    ft.position.set(fside * (11.8 + (fi % 4) * 1.45), TREE_GROUND_Y,
      -40 - fi * 14 - ((fi * 7) % 9));
    ft.userData.isScenery = true;
    ft.userData.far = true;
    farTrees.push(ft);
    env.add(ft);
  }

  /* ---------------- particle pool ---------------- */
  var partGeo = new THREE.BoxGeometry(0.12, 0.12, 0.12);
  // A narrow, longitudinal streak used only for the Bee's active boost trail.
  // It shares the existing particle lifecycle and streak pool, so the effect
  // remains allocation-free after warm-up and inexpensive on phones.
  var boostStreakGeo = new THREE.BoxGeometry(0.035, 0.025, 0.65);
  var particles = [];
  // Narrow performance pass: particle visuals are unchanged, but their Mesh
  // and Vector3 containers are recycled to avoid allocation/GC spikes during
  // boost streaks, coin chains, and hit bursts.
  var particleMeshPool = [];
  var streakMeshPool = [];
  // Felix 2.0 perf: pool particle materials. A fresh MeshBasicMaterial per
  // particle forced shader/GPU-state churn + GC pressure on every burst;
  // refcounted material reuse keeps bursts hitch-free.
  var partMats = [];
  function partMat(color, opacity) {
    var m = null;
    for (var i = partMats.length - 1; i >= 0; i--) {
      if (partMats[i].userData.users === 0) { m = partMats[i]; partMats.splice(i, 1); break; }
    }
    if (!m) m = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: opacity });
    m.userData.users = (m.userData.users || 0) + 1;
    m.color.set(color);
    m.opacity = opacity;
    return m;
  }
  function partMatRelease(m) {
    if (!m || !m.userData) return;
    m.userData.users = Math.max(0, m.userData.users - 1);
    if (m.userData.users === 0) partMats.push(m);
  }
  function acquireParticle(geometry, pool, color, opacity) {
    var m = pool.length ? pool.pop() : null;
    if (!m) {
      m = new THREE.Mesh(geometry, partMat(color, opacity));
      m.userData.v = new THREE.Vector3();
    } else {
      m.geometry = geometry;
      m.material = partMat(color, opacity);
    }
    m.userData.pool = pool;
    m.userData.trailOpacity = 0;
    m.visible = true;
    m.scale.setScalar(1);
    return m;
  }
  function releaseParticle(m) {
    if (!m) return;
    scene.remove(m);
    partMatRelease(m.material);
    m.visible = false;
    var pool = m.userData.pool || particleMeshPool;
    pool.push(m);
  }
  function burst(x, y, z, color, n, life) {
    for (var i = 0; i < n && particles.length < L.MAX_PARTICLES; i++) {
      var m = acquireParticle(partGeo, particleMeshPool, color, 1);
      m.position.set(x + (Math.random() - 0.5) * 0.5, y + (Math.random() - 0.5) * 0.4, z + (Math.random() - 0.5) * 0.4);
      m.userData.v.set(
        (Math.random() - 0.5) * 5, Math.random() * 4 + 1, (Math.random() - 0.5) * 5
      );
      m.userData.life = (life || 0.6) + Math.random() * 0.3;
      m.userData.maxLife = m.userData.life;
      scene.add(m);
      particles.push(m);
    }
  }
  var dustTimer = 0;
  var boostTrailTimer = 0;
  function spawnBoostTrail() {
    if (particles.length >= L.MAX_PARTICLES) return;
    var warm = Math.random() < 0.55;
    var m = acquireParticle(boostStreakGeo, streakMeshPool,
      warm ? 0xffc030 : 0xfff0ad, 0.22);
    // Travel is toward negative Z; a positive-Z origin and velocity leaves the
    // streak clearly behind the Bee rather than drawing over its face/body.
    m.position.set(
      player.position.x + (Math.random() - 0.5) * 0.34,
      player.position.y + 0.10 + (Math.random() - 0.5) * 0.36,
      player.position.z + 0.58 + Math.random() * 0.28
    );
    m.userData.v.set(
      (Math.random() - 0.5) * 0.28,
      (Math.random() - 0.5) * 0.10,
      2.1 + Math.random() * 0.55
    );
    m.userData.life = 0.16 + Math.random() * 0.05;
    m.userData.maxLife = m.userData.life;
    m.userData.trailOpacity = 0.22;
    scene.add(m);
    particles.push(m);
  }
  function spawnDust() {
    if (particles.length >= L.MAX_PARTICLES) return;
    var m = acquireParticle(partGeo, particleMeshPool, 0xa89070, 0.4);
    m.position.set(player.position.x + (Math.random() - 0.5) * 0.3, 0.05, player.position.z + 0.4);
    m.userData.v.set((Math.random() - 0.5) * 1.5, Math.random() * 0.8, 1.2);
    m.userData.life = 0.4;
    m.userData.maxLife = 0.4;
    scene.add(m);
    particles.push(m);
  }

  /* ---------------- player: the Honeybound bee ---------------- */
  var player = AS.buildBee();
  var PLAYER_SCALE = 0.85;
  var HIVE_TURN_DUR = 0.55;
  var HIVE_PARK_DUR = 1.25;
  var HIVE_SETTLE_DUR = 0.45;
  var HIVE_FINISH_TOTAL = HIVE_TURN_DUR + HIVE_PARK_DUR + HIVE_SETTLE_DUR;
  // The entrance is local z=+4.22 on a hive held at -HIVE_APPROACH_Z.
  var HIVE_DOOR_Z = -L.HIVE_APPROACH_Z + 4.22;
  var HIVE_DOOR_Y = 1.72;
  // The entrance rim projects 0.16 units in front of the black door. Parking
  // 0.62 forward keeps the full Bee visibly clear while remaining on the
  // 1.15-deep landing platform.
  var HIVE_PARK_FRONT_CLEARANCE = 0.62;
  var HIVE_PARK_Z = HIVE_DOOR_Z + HIVE_PARK_FRONT_CLEARANCE;
  player.position.set(0, 0.35, 0);
  player.scale.setScalar(PLAYER_SCALE);
  scene.add(player);

  var shieldField = new THREE.Mesh(
    new THREE.SphereGeometry(1.48, 28, 18),
    new THREE.ShaderMaterial({
      uniforms: { uTime: { value: 0 } },
      vertexShader: [
        'varying vec3 vNormal;',
        'void main(){',
        '  vNormal = normalize(normalMatrix * normal);',
        '  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);',
        '}'
      ].join('\n'),
      fragmentShader: [
        'uniform float uTime;',
        'varying vec3 vNormal;',
        'void main(){',
        '  float fresnel = pow(1.0 - abs(vNormal.z), 2.2);',
        '  float breathe = 0.88 + 0.12 * sin(uTime * 4.2);',
        '  float alpha = (0.035 + fresnel * 0.34) * breathe;',
        '  gl_FragColor = vec4(0.12, 0.58, 1.0, alpha);',
        '}'
      ].join('\n'),
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending
    })
  );
  shieldField.visible = false;
  shieldField.renderOrder = 72;
  shieldField.userData.noShadow = true;
  scene.add(shieldField);

  // Reusable, non-textual damage indicator. A sharp red/amber ring expands
  // from the Bee only when the authoritative hit counter advances. It is
  // built once and animated without per-hit geometry/material allocation.
  var DAMAGE_PULSE_DUR = 0.42;
  var damagePulseT = 0;
  var damageCanvas = document.createElement('canvas');
  damageCanvas.width = damageCanvas.height = 256;
  var damageCtx = damageCanvas.getContext('2d');
  var damageGlow = damageCtx.createRadialGradient(128, 128, 35, 128, 128, 116);
  damageGlow.addColorStop(0, 'rgba(255,54,24,0)');
  damageGlow.addColorStop(0.48, 'rgba(255,54,24,0.08)');
  damageGlow.addColorStop(0.72, 'rgba(255,54,24,0.95)');
  damageGlow.addColorStop(0.82, 'rgba(255,184,48,0.82)');
  damageGlow.addColorStop(1, 'rgba(255,42,18,0)');
  damageCtx.fillStyle = damageGlow;
  damageCtx.fillRect(0, 0, 256, 256);
  damageCtx.strokeStyle = 'rgba(255,235,190,0.95)';
  damageCtx.lineWidth = 5;
  damageCtx.beginPath();
  damageCtx.arc(128, 128, 91, -0.22, 1.02);
  damageCtx.arc(128, 128, 91, 1.38, 2.58);
  damageCtx.arc(128, 128, 91, 2.95, 4.18);
  damageCtx.arc(128, 128, 91, 4.55, 5.76);
  damageCtx.stroke();
  var damagePulse = new THREE.Mesh(
    new THREE.PlaneGeometry(3.25, 3.25),
    new THREE.MeshBasicMaterial({
      map: new THREE.CanvasTexture(damageCanvas), transparent: true,
      blending: THREE.AdditiveBlending, depthWrite: false, depthTest: false,
      side: THREE.DoubleSide, opacity: 0
    })
  );
  damagePulse.visible = false;
  damagePulse.renderOrder = 80;
  damagePulse.userData.noShadow = true;
  scene.add(damagePulse);
  var beeDamageMaterials = [];
  var beeViews = player.userData.beeViews || {};
  Object.keys(beeViews).forEach(function (key) {
    if (beeViews[key] && beeViews[key].material) beeDamageMaterials.push(beeViews[key].material);
  });
  var damageTintActive = false;
  function resetBeeDamageTint() {
    if (!damageTintActive) return;
    for (var i = 0; i < beeDamageMaterials.length; i++) beeDamageMaterials[i].color.setHex(0xffffff);
    damageTintActive = false;
  }
  // Contact shadows belong to the road, not to flying/billboard actors.
  var playerShadow = player.userData.shadow;
  if (playerShadow) {
    player.remove(playerShadow);
    playerShadow.scale.setScalar(PLAYER_SCALE);
    scene.add(playerShadow);
  }
  var roadShadowQuaternion = new THREE.Quaternion().setFromEuler(
    new THREE.Euler(-Math.PI / 2, 0, 0));

  var swarm = AS.buildSwarm();
  swarm.visible = false;
  scene.add(swarm);

  // Debug hook for QA automation (exposes scene + player for 4-wing / mesh counting)
  if (typeof window !== 'undefined') {
    window.__debug = {
      getScene: function () { return scene; },
      getCamera: function () { return camera; },
      getPlayer: function () { return player; },
      getShieldField: function () { return shieldField; },
      getHive: function () { return hive; },
      getGates: function () { return gates; },
      getState: function () { return S; },
      getSwarm: function () { return swarm; },
      setFinishT: function (value) {
        if (!S || !S.levelComplete || !S.deliveryComplete) return null;
        S.finishT = Math.max(0, Math.min(HIVE_FINISH_TOTAL, Number(value) || 0));
        applyHiveFinishPose();
        return S.finishPhase;
      },
      getWorldProbe: function () {
        // Two-frame displacement proof: capture track texture offset, scenery z
        // positions, and player x. Two spaced calls must show advancing track
        // offset and scenery that recycles (far objects moving past camera).
        return {
          trackOffsetY: floorTex ? floorTex.offset.y : null,
          waterOffsetY: waterTex ? waterTex.offset.y : null,
          sceneryZ: torches.map(function (t) { return t.position.z; }),
          playerX: player.position.x,
          distance: S ? S.distance : null,
          time: S ? S.time : null
        };
      },
      forceDeath: function () {
        if (S && !S.dead) {
          S.dead = true; S.deadT = 0; S.stats.deaths++; S.deathBy = 'test';
        }
      },
      isLevelComplete: function () {
        return !!(S && S.levelComplete);
      }
    };
  }

  /* ---------------- state mapping ---------------- */
  var S = null;
  // Core removes collected pickups from S.pickups immediately. Keep an
  // independent render registry so their meshes are also removed that frame
  // instead of appearing to follow the Bee forever.
  var pickupMeshes = new Set();
  var livePickupMeshes = new Set();
  var prevCoins = 0, prevMulti = false, prevHits = 0;
  var prevJumps = 0, prevSlides = 0, prevSwitches = 0, prevSwarmCatches = 0;
  var coinChain = 0, chainT = 0;   // Felix 2.0: musical coin chain
  var paused = false, overShown = false;
  var hitFlashEl = null;
  var lastHitPulse = 0;
  function showHitFlash() {
    if (!hitFlashEl) {
      hitFlashEl = document.createElement('div');
      hitFlashEl.id = 'hit-flash';
      hitFlashEl.setAttribute('aria-hidden', 'true');
      hitFlashEl.style.cssText = 'position:fixed;inset:0;z-index:18;pointer-events:none;opacity:0;' +
        'background:radial-gradient(circle at 50% 62%, rgba(255,42,26,0) 38%, rgba(255,42,26,0.16) 68%, rgba(255,42,26,0.42) 100%);' +
        'box-shadow:inset 0 0 38px rgba(255,42,26,0.55);transition:opacity .18s ease-out;';
      document.body.appendChild(hitFlashEl);
    }
    hitFlashEl.style.transition = 'none';
    hitFlashEl.style.opacity = '1';
    requestAnimationFrame(function () {
      if (!hitFlashEl) return;
      hitFlashEl.style.transition = 'opacity .18s ease-out';
      hitFlashEl.style.opacity = '0';
    });
  }
  function showSwarmCatchBanner() {
    var old = document.getElementById('swarm-catch-banner');
    if (old) old.remove();
    var banner = document.createElement('div');
    banner.id = 'swarm-catch-banner';
    banner.textContent = 'SWARM CAUGHT YOU · BOOST TO ESCAPE';
    banner.style.cssText =
      'position:fixed;left:50%;top:38%;transform:translateX(-50%) scale(.92);' +
      'z-index:45;padding:9px 13px;border-radius:12px;pointer-events:none;' +
      'font:900 clamp(12px,3.4vw,18px)/1.1 system-ui;color:#fff3b0;white-space:nowrap;' +
      'background:rgba(83,20,8,.88);border:2px solid rgba(255,179,42,.78);' +
      'box-shadow:0 6px 24px rgba(0,0,0,.42);letter-spacing:.04em;' +
      'opacity:1;transition:opacity .22s ease,transform .22s ease;';
    document.body.appendChild(banner);
    setTimeout(function () {
      banner.style.opacity = '0';
      banner.style.transform = 'translateX(-50%) scale(.98)';
    }, 1050);
    setTimeout(function () { if (banner.parentNode) banner.remove(); }, 1350);
  }
  function applyObstacleHitState(ob, mesh) {
    if (!mesh || !ob || !ob.hit) return;
    var isSprite = !!mesh.userData.isSprite;
    var targetOpacity = ob.spent ? (isSprite ? 0.35 : 0.7) : (isSprite ? 0.55 : 0.85);
    mesh.traverse(function (n) {
      if (!n.material) return;
      if (n.material.userData && n.material.userData.hitTint) return;
      if (n.material.emissive && !n.material.userData.hitTint) {
        n.material.emissive.setHex(0x7b1408);
        n.material.emissiveIntensity = 0.38;
      }
      if (n.material.color && ob.kind !== 'low') n.material.color.multiplyScalar(0.86);
      if (isSprite && n.material.transparent !== false && !n.material.userData.hitTint) {
        n.material.opacity = Math.min(n.material.opacity === undefined ? 1 : n.material.opacity, targetOpacity);
      }
      n.material.userData = n.material.userData || {};
      n.material.userData.hitTint = true;
    });
    var s = mesh.scale.x * 0.86;
    mesh.scale.setScalar(Math.max(0.55, s));
    if (mesh.position.y < 0.25) mesh.position.y = Math.max(0.12, mesh.position.y + 0.08);
  }
  function meshOpacity(mesh, opacity) {
    mesh.traverse(function (n) {
      if (n.material && n.material.transparent !== false) n.material.opacity = opacity;
    });
  }

  function syncEnemySpriteFrame(mesh, ob) {
    var frames = mesh && mesh.userData ? mesh.userData.spriteFrames : null;
    if (!frames || !(ob.kind === 'bamboo' || ob.kind === 'x1x' || ob.kind === 'molt')) return;
    var index = 0;
    if (ob.state === 'windup') index = 1;
    else if (ob.state === 'lunge') index = 2;
    else if (ob.state === 'recover' || ob.state === 'done') index = 3;
    else if (ob.kind === 'bamboo') index = Math.floor((S.time * 4 + (ob.phaseSeed || 0)) % 2);
    if (mesh.userData.activeSpriteFrame === index) return;
    for (var i = 0; i < frames.length; i++) frames[i].visible = i === index;
    var contactShadow = mesh.userData.contactShadow;
    if (contactShadow) contactShadow.material.map = frames[index].material.map;
    mesh.userData.activeSpriteFrame = index;
  }

  function syncX1XEffects(mesh, ob) {
    if (!mesh || ob.kind !== 'x1x') return;
    var frames = mesh.userData.spriteFrames || [];
    var active = frames[mesh.userData.activeSpriteFrame || 0];
    var glow = mesh.userData.x1xGlow;
    var charged = ob.state === 'windup' || ob.state === 'lunge';
    if (glow) {
      glow.visible = charged;
      if (charged) {
        var pulse = 1 + Math.sin(S.time * 24 + (ob.phaseSeed || 0)) * 0.08;
        glow.scale.setScalar(pulse);
        glow.material.opacity = ob.state === 'lunge' ? 0.48 : 0.26 + pulse * 0.08;
      }
    }
    var trail = mesh.userData.x1xTrail || [];
    var showTrail = !reduced && ob.state === 'lunge';
    var moveDir = ob.atkLane === ob.lane ? 0 : (ob.atkLane > ob.lane ? 1 : -1);
    for (var i = 0; i < trail.length; i++) {
      var echo = trail[i];
      echo.visible = showTrail;
      if (!showTrail) continue;
      echo.material.map = active ? active.material.map : echo.material.map;
      echo.position.set(-moveDir * (i + 1) * 0.24, 0, -(i + 1) * 0.035);
      echo.material.opacity = 0.18 / (i + 1);
    }
  }

  function setBeeView(name) {
    var views = player.userData.beeViews;
    if (!views) return;
    for (var key in views) views[key].visible = key === name;
  }

  function finishEase(t) {
    t = Math.max(0, Math.min(1, t));
    return t * t * (3 - 2 * t);
  }

  function applyHiveFinishPose() {
    if (!S || !S.levelComplete) return;
    if (!S.deliveryComplete) return;
    var t = Math.max(0, S.finishT || 0);
    var startX = S.finishStartX || 0;
    var startY = S.finishStartY === undefined ? 1.45 : S.finishStartY;
    var startZ = S.finishStartZ || 0;
    // Use the live hive transform: the final fixed simulation step can pass the
    // exact 1000m boundary by a fraction, shifting the rendered landmark too.
    var liveParkZ = hive.position.z + 4.22 + HIVE_PARK_FRONT_CLEARANCE;
    var shadow = player.userData.shadow;
    if (shadow) shadow.visible = false;
    swarm.visible = false;

    if (t < HIVE_TURN_DUR) {
      S.finishPhase = 'turning';
      var turn = finishEase(t / HIVE_TURN_DUR);
      player.position.set(A.lerp(startX, 0, turn), A.lerp(startY, 1.45, turn), startZ);
      player.scale.setScalar(PLAYER_SCALE);
      setBeeView(turn < 0.58 ? (startX < 0 ? 'side' : 'right') : 'front');
      return;
    }

    var parkAge = t - HIVE_TURN_DUR;
    if (parkAge < HIVE_PARK_DUR) {
      S.finishPhase = 'parking';
      var park = finishEase(parkAge / HIVE_PARK_DUR);
      player.position.set(0, A.lerp(1.45, HIVE_DOOR_Y, park), A.lerp(startZ, liveParkZ, park));
      player.scale.setScalar(A.lerp(PLAYER_SCALE, PLAYER_SCALE * 0.82, park));
      setBeeView('front');
      return;
    }

    S.finishPhase = 'parked';
    player.position.set(0, HIVE_DOOR_Y + Math.sin(t * 5) * 0.025, liveParkZ);
    player.scale.setScalar(PLAYER_SCALE * 0.82);
    setBeeView('front');
  }

  function syncWorld() {
    var i;
    // The landmark is a destination in world space, not a second pursuer.
    // Keep it out of the opening chase and approach it only with level progress.
    var hiveRemaining = L.LEVEL1_GOAL - S.distance;
    // Complete with Bee still in front of the entrance instead of letting the
    // large landmark pass through the camera/player plane as a golden wall.
    hive.position.z = -(L.LEVEL1_GOAL - S.distance) - L.HIVE_APPROACH_Z;
    hive.visible = hiveRemaining <= 320 && hiveRemaining > -20;
    // Project the core-owned seeded plan. The same distance drives collision,
    // so a visible banner and its slide/honey response can never disagree.
    for (var gi = 0; gi < gates.length; gi++) {
      var hasBanner = gi < S.bannerPlan.length;
      var bannerRel = hasBanner ? S.bannerPlan[gi].distance - S.distance : 9999;
      gates[gi].position.z = -bannerRel;
      gates[gi].visible = hasBanner && bannerRel > -12 && bannerRel < 360 && hiveRemaining > 125;
      var bannerPanel = gates[gi].userData.bannerPanel;
      var bannerHang = gates[gi].userData.bannerHang;
      if (hasBanner && S.bannerPlan[gi].active) {
        bannerHang.position.x = LANE_X[S.bannerPlan[gi].lane];
      }
      if (hasBanner && S.bannerPlan[gi].active &&
          gates[gi].userData.bannerStyle !== S.bannerPlan[gi].style) {
        bannerPanel.material.map = AS.bannerTextureFor(S.bannerPlan[gi].style);
        bannerPanel.material.needsUpdate = true;
        gates[gi].userData.bannerStyle = S.bannerPlan[gi].style;
      }
      var bannerActive = hasBanner && S.bannerPlan[gi].active;
      if (bannerActive !== gates[gi].userData.bannerActive) {
        var bannerParts = gates[gi].userData.bannerParts || [];
        for (var bp = 0; bp < bannerParts.length; bp++) bannerParts[bp].visible = bannerActive;
        gates[gi].userData.bannerActive = bannerActive;
      }
      // Bounded fabric response owned by the impacted banner only. The arch
      // stays rigid; the hanging assembly swings while the cloth twists and
      // briefly compresses, then deterministically settles to its rest pose.
      var impactActive = gi === S.gateImpactIndex && S.gateImpactT > 0;
      var ambientSway = Math.sin(S.time * 1.1 + gi * 1.3) * 0.012;
      if (impactActive) {
        var impactAge = 1 - S.gateImpactT / L.GATE_IMPACT_DUR;
        var impactEnvelope = Math.max(0, 1 - impactAge);
        impactEnvelope *= impactEnvelope;
        var impactWave = Math.cos(impactAge * Math.PI * 5.2) * impactEnvelope;
        bannerHang.rotation.z = ambientSway + S.gateImpactSide * impactWave * 0.32;
        bannerPanel.rotation.y = S.gateImpactSide * impactWave * 0.24;
        bannerPanel.scale.set(1 + Math.abs(impactWave) * 0.16,
          1 - Math.abs(impactWave) * 0.11, 1);
      } else {
        bannerHang.rotation.z = ambientSway;
        bannerPanel.rotation.y = 0;
        bannerPanel.scale.set(1, 1, 1);
      }
    }
    // obstacles
    for (i = 0; i < S.obstacles.length; i++) {
      var ob = S.obstacles[i];
      if (!ob.mesh) {
        ob.mesh = AS.obstacleFor(ob.kind, ob.moltVariant);
        ob.mesh.traverse(function (n) { if (n.isMesh && !n.userData.noShadow) { n.castShadow = true; n.receiveShadow = true; } });
        scene.add(ob.mesh);
      }
      var rel = ob.z - S.distance;
      var ezOff = (A.enemyZOffset && A.ENEMY && A.ENEMY.ATTACK_KINDS.indexOf(ob.kind) >= 0)
        ? A.enemyZOffset(ob, S) : 0;
      var isEnemy = A.ENEMY && A.ENEMY.ATTACK_KINDS.indexOf(ob.kind) >= 0;
      // HB1 port (Slice 3): switch-lane hazards use their enemy-owned x/y
      // (patrol, telegraph, commit, exit) so the rendered body matches the
      // collision lane box exactly.
      var ex = isEnemy ? A.enemyXOf(S, ob) : LANE_X[ob.lane];
      var ey = 0;
      if (isEnemy) ey = A.enemyYOf(S, ob);
      else if (ob.mesh && ob.mesh.userData.isSprite) {
        if (ob.kind === 'low') ey = 0.8;       // jump over
        else if (ob.kind === 'high') ey = 1.4; // slide under
      }
      ob.mesh.position.set(ex, ey, -rel + ezOff);
      var escale = isEnemy ? A.enemyScaleFor(S, ob) : 1;
      ob.mesh.scale.setScalar(escale);
      syncEnemySpriteFrame(ob.mesh, ob);
      if (ob.kind === 'x1x') syncX1XEffects(ob.mesh, ob);
      // Felix 2.0: keep the contact shadow pinned to road height even as the
      // sprite hovers/scales (local y = (road - worldY)/groupScale).
      if (ob.mesh.userData.contactShadow) {
        ob.mesh.userData.contactShadow.position.y =
          (0.03 - (ey || 0)) / (escale || 1);
      }
      if (isEnemy && ob.state === 'done') {
        // Spent enemy: dim and sink into the road so it reads as
        // "cleared", not a phantom re-approaching from the front.
        if (!ob.mesh.userData.doneVisualApplied) {
          meshOpacity(ob.mesh, 0.30);
          if (ob.mesh.userData.marker) ob.mesh.userData.marker.visible = false;
          ob.mesh.userData.doneVisualApplied = true;
        }
        ob.mesh.position.y = Math.max(-0.35, ob.mesh.position.y - 0.05);
      }
      if (isEnemy && ob.hit && !ob.state) {
        // Struck by the Bee (non-enemy FSM kind): dim + dim marker.
        if (!ob.mesh.userData.hitVisualApplied) {
          meshOpacity(ob.mesh, 0.45);
          if (ob.mesh.userData.marker) ob.mesh.userData.marker.visible = false;
          ob.mesh.userData.hitVisualApplied = true;
        }
      }
      if (isEnemy && ob.mesh.userData.marker) {
        var attackMarker = ob.mesh.userData.marker;
        var markerActive = ob.state === 'windup' || ob.state === 'lunge';
        attackMarker.visible = markerActive;
        if (markerActive) {
          var markerPulse = 1 + Math.sin(S.time * 18 + (ob.phaseSeed || 0)) * 0.09;
          attackMarker.scale.setScalar(markerPulse);
          attackMarker.material.opacity = ob.state === 'lunge' ? 0.96 : 0.62 + markerPulse * 0.12;
        }
      }
      if (rel < -8) { scene.remove(ob.mesh); disposeGroup(ob.mesh); delete ob.mesh; }
    }
    // pickups
    livePickupMeshes.clear();
    for (i = 0; i < S.pickups.length; i++) {
      var pk = S.pickups[i];
      if (!pk.mesh) {
        pk.mesh = AS.pkFor(pk.kind);
        pickupMeshes.add(pk.mesh);
        scene.add(pk.mesh);
      }
      livePickupMeshes.add(pk.mesh);
      var rel2 = pk.z - S.distance;
      var pickupY = (pk.kind === P.HEALTH || pk.kind === P.STAR || pk.kind === P.SHIELD) ? 1.05 : 0.8;
      pk.mesh.position.set(LANE_X[pk.lane], pickupY + Math.sin(S.time * 2.4 + pk.z * 0.15) * 0.18, -rel2);
      // Keep the premium X1X face readable: a restrained metallic wobble gives
      // motion and highlight variation without turning the label edge-on.
      if (pk.kind === P.HEALTH || pk.kind === P.STAR || pk.kind === P.SHIELD) {
        pk.mesh.rotation.y = 0;
        pk.mesh.scale.setScalar(1 + Math.sin(S.time * 5 + pk.z) * 0.07);
      } else {
        pk.mesh.rotation.y = pk.kind === P.COIN ? Math.sin(S.time * 2.2 + pk.z) * 0.10 : S.time * 2 + pk.z;
      }
      if (rel2 < -8) {
        scene.remove(pk.mesh); disposeGroup(pk.mesh);
        pickupMeshes.delete(pk.mesh); livePickupMeshes.delete(pk.mesh);
        delete pk.mesh;
      }
    }
    pickupMeshes.forEach(function (mesh) {
      if (livePickupMeshes.has(mesh)) return;
      scene.remove(mesh);
      disposeGroup(mesh);
      pickupMeshes.delete(mesh);
    });
    // player pose
    var px = A.lanePositionOf(S);
    player.position.x = px;
    // HB1 port (Slice 1): single authoritative vertical composition.
    // baseline + bob + jump - slideDrop - hitDip - pitFallDrop.
    // hitDip comes from the authoritative core stagger, so the Bee visibly
    // absorbs a nonfatal impact and recovers inside the same transform path.
    // Nothing else assigns player.position.y for the alive Bee (death overlay aside).
    var h = A.jumpHeight(S);
    var slideBlend = S.sliding ? 1 : 0;
    var bob = (S.airborne ? 0 : Math.sin(S.time * BEE_BOB_FREQ) * BEE_BOB_AMP);
    var stagger = (S.stagger > 0 && !S.dead) ? S.stagger : 0;
    var hitDip = BEE_HIT_DIP * Math.min(1, stagger / L.HIT_STAGGER);
    var fallActive = S.pitFalling || S.pitFallComplete;
    var fallP = S.pitFallComplete ? 1 : (S.pitFalling ?
      Math.min(1, S.pitFallT / L.PIT_FALL_DUR) : 0);
    var pitFallDrop = L.PIT_FALL_DEPTH * fallP * fallP;
    player.position.y = BEE_BASE_Y + bob + h - slideBlend * BEE_SLIDE_DROP - hitDip - pitFallDrop;
    if (playerShadow) {
      playerShadow.position.set(player.position.x, 0.025, player.position.z);
      playerShadow.visible = !fallActive;
    }

    if (!S.dead) {
      var runPhase = S.distance * 0.75;
      var swing = Math.sin(runPhase) * 0.35;
      var bob = Math.abs(Math.sin(runPhase)) * 0.07;
      player.rotation.z = swing * 0.12;
      if (S.pitFalling) player.rotation.z += fallP * 1.35;
      // Physical playtest correction (definitive): the bee faces AWAY from the
      // camera. Back view is the primary running view; lane 0 shows the left
      // side, lane 2 the right side. The front portrait is never the body.
      var views = player.userData.beeViews;
      if (views) {
        var active = S.lane === 0 ? 'side' : (S.lane === 2 ? 'right' : 'back');
        for (var vk in views) {
          views[vk].visible = (vk === active);
        }
      }
      // Wing flap: the canonical sprites carry all 4 wings, so this loop is
      // a safe no-op when userData.wings is empty (defect 2 root cause).
      var wings = player.userData.wings;
      if (wings) {
        var flapSpeed = S.airborne ? 26 : 16;
        var flap = Math.sin(S.time * flapSpeed);
        for (var wi = 0; wi < wings.length; wi++) {
          var w = wings[wi];
          var base = w.userData.rear ? -0.42 : -0.28;
          var amp = w.userData.rear ? 0.35 : 0.5;
          w.rotation.z = w.userData.side * (base + flap * amp * (S.sliding ? 0.3 : 1));
        }
      }
      if (!S.sliding) {
        player.scale.y += (PLAYER_SCALE - player.scale.y) * 0.2;
        var sh = player.userData.shadow;
        if (sh) {
          sh.scale.setScalar(PLAYER_SCALE * (1 - h * 0.15));
          sh.material.opacity = Math.max(0.15, 0.55 - h * 0.15);
        }
      } else {
        player.scale.y += (PLAYER_SCALE * 0.6 - player.scale.y) * 0.3;
        var sh2 = player.userData.shadow;
        if (sh2) { sh2.scale.setScalar(PLAYER_SCALE * 1.3); sh2.material.opacity = 0.5; }
      }
      // A very slight boost-only speed trail. Resetting the cadence outside
      // boost prevents delayed streaks after the player releases the control.
      if (S.boosting && !reduced && !S.pitFalling && !S.dead) {
        boostTrailTimer -= 0.016;
        if (boostTrailTimer <= 0) {
          spawnBoostTrail();
          boostTrailTimer = 0.055;
        }
      } else {
        boostTrailTimer = 0;
      }
      // running dust
      dustTimer -= 0.016;
      if (dustTimer <= 0 && !S.pitFalling && !S.sliding && h === 0) {
        spawnDust();
        dustTimer = 0.15 + Math.random() * 0.1;
      }
    }

    // event side-effects
    if (S.stats.jumps > prevJumps) { snd.jump(); burst(player.position.x, 0.3, 0, 0xccb890, 6, 0.35); }
    if (S.stats.slides > prevSlides) snd.slide();
    if (S.stats.switches > prevSwitches) snd.switch();
    if ((S.swarmCatchCount || 0) > prevSwarmCatches) {
      prevSwarmCatches = S.swarmCatchCount;
      showSwarmCatchBanner();
      camShake = Math.max(camShake, 0.78);
      burst(player.position.x, 1.1, 0.4, 0xff8a24, 20, 0.8);
    }
    if (S.stats.hits > prevHits) coinChain = 0;   // a hit breaks the chain
    if (S.healthCollected) {
      var healthGain = Number(S.healthGained) || 0;
      showArcadeCallout(healthGain > 0 ? '+' + healthGain + ' HEALTH' : 'HEALTH FULL', 'green', 1100);
      burst(player.position.x, 1.15, 0, 0xff3048, 12, 0.65);
      snd.coin(1);
      S.healthCollected = false;
      S.healthGained = 0;
    }
    if (S.starCollected) {
      showArcadeCallout('+ INVINCIBILITY · 15 SEC', 'gold', 1250);
      burst(player.position.x, 1.15, 0, 0xffdf28, 22, 0.8);
      snd.coin(2);
      S.starCollected = false;
    }
    if (S.shieldCollected) {
      showArcadeCallout('+ SHIELD · 30 SEC', 'blue', 1250);
      burst(player.position.x, 1.15, 0, 0x36a8ff, 20, 0.78);
      snd.coin(1.5);
      S.shieldCollected = false;
    }
    if (S.powerBlocked) {
      burst(player.position.x, 1.15, 0, S.shieldT > 0 ? 0x36a8ff : 0xffdf28, 12, 0.5);
      S.powerBlocked = false;
    }
    if (S.coins > prevCoins) {
      // Felix 2.0: coin pickups pitch up with the running chain — the run
      // gets *musical*. Chain decays after 1.6s of no coins, resets on hit.
      coinChain++; chainT = 1.6;
      snd.coin(coinChain);
      burst(player.position.x, 1, 0, 0xffc030, 8, 0.5);
      // Felix improvements: only pop the HUD for meaningful events —
      // 2x-multiplier coins and clean-run-style payouts read as feedback;
      // single-coin ticks would spam the panel.
      var gained = S.coins - prevCoins;
      if (S.multiActive) scorePop(25 * gained * 2);
      popScore();
      prevCoins = S.coins;
    }
    chainT -= 1 / 120;
    if (chainT <= 0) coinChain = 0;
    // Felix improvements: clean-run payout event from core (4 clean dodges).
    if (S.dodgeFlash) {
      S.dodgeFlash = false;
      snd.clean();
      showCleanRunBanner();
      scorePop(A.L.CLEAN_RUN_BONUS);
      burst(player.position.x, 1.4, 0, 0xffe080, 10, 0.55);
    }
    if (S.multiActive && !prevMulti) { snd.honey(); burst(0, 1.5, 0, 0xffd870, 14, 0.7); }
    if (S.stats.hits > prevHits) {
      if (S.pitFalling) {
        snd.slide();
        camShake = Math.max(camShake, 0.28);
      } else if (!S.dead) {
        snd.hit();
        camShake = Math.max(camShake, 0.55); // Felix 2.0: hits should sting
        burst(player.position.x, 1, 0, 0xff321d, 14, 0.65);
        damagePulseT = DAMAGE_PULSE_DUR;
        // HB1-style impact: Bee-centered damage pulse + red vignette and
        // obstacle hit state. No textual callout.
        showHitFlash();
        for (var hi = 0; hi < S.obstacles.length; hi++) {
          var hob = S.obstacles[hi];
          if (hob.hit && hob.mesh) applyObstacleHitState(hob, hob.mesh);
        }
        // Stagger recoil: kick the camera on the impact frame (bounded
        // impulse; the *0.5 is applied at the camera application site).
        // The bee dip is composed in the authoritative vertical transform.
        lastHitPulse = S.lastHitPulse || 0;
      }
      prevHits = S.stats.hits;
    }
    if (S.dead && !overShown) onDeath();
    if (S.levelComplete && !overShown) onLevelComplete();

    // Felix 2.0: segment goal banked (authoritative event from core).
    if (S.segGoalComplete) {
      S.segGoalComplete = false;
      snd.clean();
      showGoalBanner(S.segGoalBonus || A.L.SEG_GOAL_BONUS);
      scorePop(S.segGoalBonus || A.L.SEG_GOAL_BONUS);
      burst(player.position.x, 1.6, 0, 0x7be0a8, 16, 0.6);
    }
    // HB1 port (Slice 4): full-row completion feedback — a brief banner over
    // the HUD when a coin formation is fully collected.
    if (S.rowComplete) {
      // Preserve the calm hive reveal; a large row banner must not cover the
      // destination during the final approach.
      if (L.LEVEL1_GOAL - S.distance > 125) showRowCompleteBanner(S.rowCompleteId);
      S.rowComplete = false;
    }

    // Felix 2.0 gate honey-bump: passing through a banner standing slows the
    // Bee (core applies GATE_BUMP_DROP). Soft SFX + a teach-once cue.
    if (S.gateBump) {
      S.gateBump = false;
      snd.gateBump();
      if ((S.stats.gateBumps || 0) <= 2) showGateCue('SLIDE UNDER THE BANNERS!');
    }

    // HB1-style reactive Hive Swarm pursuit. The six pursuers hold a readable
    // staggered formation, follow the Bee laterally, and independently bob,
    // feint, and lunge as pressure rises. The authoritative swarmDistance still
    // owns catch/boost/reward behavior; this block changes presentation only.
    if (S.swarmDistance !== undefined) {
      swarm.visible = !S.dead && S.swarmOnscreen;
      var trailRatio = Math.max(0, Math.min(1,
        (S.swarmDistance - L.SWARM_MIN_DIST) / (L.SWARM_MAX_DIST - L.SWARM_MIN_DIST)));
      var trailZ = L.SWARM_TRAIL_MIN + trailRatio * (L.SWARM_TRAIL_MAX - L.SWARM_TRAIL_MIN);
      var t = S.time;
      var pressure = Math.max(0, Math.min(1, 1 - trailRatio));
      var desiredSwarmX = player.position.x;
      swarm.position.x += (desiredSwarmX - swarm.position.x) * 0.10;
      swarm.position.set(
        swarm.position.x,
        1.45 + pressure * 0.42 + Math.sin(t * 5) * 0.10,
        trailZ);
      var sc = L.SWARM_SCALE_MIN + pressure * (L.SWARM_SCALE_MAX - L.SWARM_SCALE_MIN);
      swarm.scale.setScalar(sc);
      var localTarget = player.position.x - swarm.position.x;
      for (var wi2 = 0; wi2 < swarm.userData.wasps.length; wi2++) {
        var wrec = swarm.userData.wasps[wi2];
        var attackPulse = Math.sin(t * (1.35 + wi2 % 3 * 0.12) + wrec.phase);
        var attackRaw = Math.max(0, Math.min(1, (attackPulse - 0.58) / 0.42));
        var lunge = attackRaw * attackRaw * pressure;
        var chaseX = wrec.chaseBaseX +
          (localTarget * 0.72 - wrec.chaseBaseX) * lunge;
        wrec.mesh.position.set(
          chaseX,
          wrec.chaseBaseY + Math.sin(t * 11 + wi2) * 0.12 + Math.sin(lunge * Math.PI) * 0.22,
          wrec.chaseBaseZ - lunge * (1.2 + pressure * 0.9)
        );
        wrec.mesh.rotation.z = (localTarget - chaseX) * -0.08 +
          Math.sin(lunge * Math.PI) * (wi2 % 2 ? -0.24 : 0.24);
        var unitPulse = 1 + Math.sin(t * 18 + wrec.phase) * 0.035 + lunge * 0.10;
        wrec.mesh.scale.setScalar(unitPulse);
      }
    }

    applyHiveFinishPose();
    prevJumps = S.stats.jumps; prevSlides = S.slides; prevSwitches = S.stats.switches; prevMulti = S.multiActive;
  }

  function disposeGroup(g) {
    g.traverse(function (n) {
      if (n.material) {
        if (Array.isArray(n.material)) n.material.forEach(function (m) { m.dispose(); });
        else n.material.dispose();
      }
      if (n.geometry) n.geometry.dispose();
    });
  }

  /* Recycle a scenery list: when an object has drifted past the camera
     (z > +6), snap it far ahead (z -= count * spacing) so the world keeps
     flowing and objects stream past the player continuously. */
  function recycleScenery(list, spacing, count) {
    var period = count * spacing;
    for (var i = 0; i < list.length; i++) {
      var o = list[i];
      if (o.position.z > 6) {
        o.position.z -= period;
      }
    }
  }

  function onDeath() {
    overShown = true;
    snd.death();
    burst(player.position.x, 1, 0, 0xffb020, 20, 0.8);
    burst(player.position.x, 0.5, 0, 0x555040, 12, 0.6);
    var deadT0 = performance.now();
    setTimeout(function () {
      if (!S || !S.dead) return;
      var newRunOver = document.getElementById('btn-new-run-over');
      newRunOver.hidden = currentWave === 1;
      show('ov-over');
      if (window.HONEYB_AUDIO) window.HONEYB_AUDIO.playGameOver();
      var settlement = window.HB2Settlement;
      var continuePolicy = settlement && settlement.armDeath ? settlement.armDeath(currentWave) : null;
      if (continuePolicy) {
        document.getElementById('btn-restart').textContent = continuePolicy.label;
        document.getElementById('continue-detail').textContent = continuePolicy.detail;
      }
      document.getElementById('g-score').textContent = Math.floor(S.score);
      document.getElementById('g-dist').textContent = Math.floor(S.distance) + ' m';
      document.getElementById('g-coins').textContent = S.coins;
      var best = getBest();
      var nb = Math.floor(S.score) > best;
      if (nb) setBest(Math.floor(S.score));
      document.getElementById('g-best').textContent = Math.floor(S.score) > best ? Math.floor(S.score) : best;
      // Felix improvements: pulsing NEW BEST chip when the run sets the record
      var old = document.getElementById('newbest-chip');
      if (old) old.remove();
      if (nb) {
        var chip = document.createElement('div');
        chip.id = 'newbest-chip';
        chip.className = 'newbest-chip';
        chip.textContent = '★ New Best!';
        var over = document.getElementById('ov-over');
        over.insertBefore(chip, document.getElementById('death-cause'));
      }
      document.getElementById('death-cause').textContent = deathCauseText(S.deathBy);
      addRun();
      if (nb) snd.best();
    }, reduced ? 350 : 900);
  }

  function deathCauseText(kind) {
    if (kind === K.LOW) return 'Stinger Bar tripped the Bee — jump over it';
    if (kind === K.HIGH) return 'Smacked by Stinger Ace — slide under it';
    if (kind === K.BLOCK) return 'Razor Wasp blocked your lane — switch lanes early';
    if (kind === K.DOUBLE) return 'Brute Hornet cut you off — switch lanes early';
    if (kind === K.PEPE) return 'Pepe cornered you — switch lanes early';
    if (kind === K.BAMBOO) return 'BAMBOO ape swept your lane — dodge the staff early';
    if (kind === K.MOLT) return 'A Moltling blocked the path — switch lanes early';
    if (kind === K.SWARM) return 'The Hive Swarm caught the Bee — boost to create distance';
    return 'Blocked the lane — switch lanes early';
  }

  /* ---------------- Felix improvements: juice ---------------- */
  // Felix 2.0: the honey counter itself does a quick scale pop on gain.
  function popScore() {
    var el = document.getElementById('score');
    if (!el) return;
    el.style.transition = 'none';
    el.style.transform = 'scale(1.28)';
    requestAnimationFrame(function () {
      el.style.transition = 'transform .18s ease-out';
      el.style.transform = 'scale(1)';
    });
  }
  // Floating "+N" pop next to the score HUD.
  var lastPopScore = 0, popTimer = null;
  function scorePop(amount) {
    var host = document.querySelector('.hud-left');
    if (!host) return;
    var d = document.createElement('span');
    d.className = 'score-pop';
    d.textContent = '+' + amount;
    host.appendChild(d);
    setTimeout(function () { if (d.parentNode) d.remove(); }, 950);
  }
  // Shared HB1-style top callout. One compact strip owns all transient gameplay
  // feedback, so events replace each other instead of stacking over the road.
  var arcadeCalloutEl = null, arcadeCalloutTimer = null;
  function showArcadeCallout(text, tone, duration) {
    if (!arcadeCalloutEl) {
      arcadeCalloutEl = document.createElement('div');
      arcadeCalloutEl.id = 'arcade-callout';
      arcadeCalloutEl.setAttribute('aria-live', 'polite');
      document.body.appendChild(arcadeCalloutEl);
    }
    arcadeCalloutEl.className = 'arcade-callout ' + (tone || 'gold');
    arcadeCalloutEl.textContent = text;
    // Restart the compact entrance animation when one event replaces another.
    void arcadeCalloutEl.offsetWidth;
    arcadeCalloutEl.classList.add('on');
    if (arcadeCalloutTimer) clearTimeout(arcadeCalloutTimer);
    arcadeCalloutTimer = setTimeout(function () {
      arcadeCalloutEl.classList.remove('on');
    }, duration || 900);
  }

  function showCleanRunBanner() {
    showArcadeCallout('CLEAN RUN  +100', 'gold', 900);
  }

  function showGoalBanner(bonus) {
    showArcadeCallout('SEGMENT GOAL  +' + bonus, 'green', 1050);
  }

  function showRowCompleteBanner(fid) {
    showArcadeCallout('PERFECT ROW  +' + (S.rowCompleteBonus || 0), 'gold', 850);
  }

  function showGateCue(text) {
    showArcadeCallout(text, 'warning', 1150);
  }

  /* ---------------- HUD (HB1-style arcade frame) ----------------
     Lost-life pip styling: .life-pips i.lost { background: rgba(255,255,255,.07); } */
  var elScore = document.getElementById('score'),
      elWave = document.getElementById('wave-val'),
      elCoins = document.getElementById('coins'), elMult = document.getElementById('mult'),
      elLifePips = document.getElementById('life-pips'),
      elMile = document.getElementById('mile-val'), elMileBar = document.getElementById('mile-bar'),
      elGoalVal = document.getElementById('goal-val'), elGoalBar = document.getElementById('goal-bar'),
      elBoostFill = document.getElementById('boost-fill'),
      elHint = document.getElementById('hint');

  var MILE_STEP = 500;
  var jarLabel = ' jars';
  var hudCache = Object.create(null);
  function writeText(el, key, value) {
    if (!el || hudCache[key] === value) return;
    hudCache[key] = value;
    el.textContent = value;
  }
  function writeHTML(el, key, value) {
    if (!el || hudCache[key] === value) return;
    hudCache[key] = value;
    el.innerHTML = value;
  }
  function writeWidth(el, key, value) {
    if (!el || hudCache[key] === value) return;
    hudCache[key] = value;
    el.style.width = value;
  }
  function toggleClass(el, key, name, enabled) {
    enabled = !!enabled;
    if (!el || hudCache[key] === enabled) return;
    hudCache[key] = enabled;
    el.classList.toggle(name, enabled);
  }
  function updateHUD() {
    if (!S) return;
    writeText(elScore, 'score', Math.floor(S.score).toLocaleString());
    writeHTML(elWave, 'wave', currentWave + ' <small>/ 100</small>');
    writeHTML(elCoins, 'coins', S.coins + '<span class="honey-ic"></span>');
    if (elLifePips && hudCache.lifeCount !== S.lives) {
      hudCache.lifeCount = S.lives;
      var pips = elLifePips.children;
      for (var pi = 0; pi < pips.length; pi++) {
        pips[pi].classList.toggle('lost', pi >= S.lives);
      }
    }
    // Felix improvements: one life left = critical pulse on the remaining pip
    toggleClass(elLifePips, 'lifeCritical', 'critical', S.lives === 1 && !S.dead);
    toggleClass(elMult, 'multActive', 'on', S.multiActive);
    // milestone: progress toward next 500m marker
    var mIdx = Math.floor(S.distance / MILE_STEP);
    var mProg = (S.distance % MILE_STEP) / MILE_STEP;
    writeText(elMile, 'mile', Math.floor(S.distance) + ' m  ·  ' + (mIdx + 1) * MILE_STEP);
    writeWidth(elMileBar, 'mileWidth', Math.round(mProg * 100) + '%');
    // Authoritative Level 1 delivery progress. Segment bonuses remain internal
    // score goals and must never replace the visible 100-jar hive contract.
    if (elGoalVal && elGoalBar) {
      var gNeed = L.LEVEL_HONEY_REQUIRED;
      var gGot = Math.min(gNeed, S.coins || 0);
      writeText(elGoalVal, 'goal', gGot + ' / ' + gNeed + ' jars');
      writeWidth(elGoalBar, 'goalWidth', Math.round(gGot / gNeed * 100) + '%');
    }
    // HB1-style persistent boost meter (energy), driven by the authoritative
    // core boost value (0..BOOST_MAX).
    if (elBoostFill) {
      var bf = S.boost !== undefined ? S.boost / L.BOOST_MAX : 0;
      writeWidth(elBoostFill, 'boostWidth', Math.round(Math.max(0, Math.min(1, bf)) * 100) + '%');
      toggleClass(elBoostFill, 'boostActive', 'boosting', S.boosting);
    }
  }

  /* ---------------- page-memory gameplay records ---------------- */
  var pageBest = 0, pageRuns = 0;
  function getBest() { return pageBest; }
  function setBest(v) { pageBest = Number(v) || 0; }
  function getRuns() { return pageRuns; }
  function addRun() { pageRuns += 1; }

  /* ---------------- game flow ---------------- */
  var currentWave = 1;
  function startGame(seed, wave) {
    currentWave = wave || currentWave || 1;
    running = true;
    S = A.newState(seed, currentWave);
    applyCampaignTheme(S.campaign);
    prevCoins = 0; prevJumps = 0; prevSlides = 0; prevSwitches = 0; prevMulti = false; prevHits = 0;
    overShown = false;
    player.position.set(0, 0.35, 0);
    player.scale.setScalar(PLAYER_SCALE);
    if (player.userData.shadow) player.userData.shadow.visible = true;
    setBeeView('back');
    // reset swarm to full retreat (fresh start)
    if (swarm) swarm.visible = false;
    damagePulseT = 0;
    damagePulse.visible = false;
    damagePulse.material.opacity = 0;
    resetBeeDamageTint();
    // clear leftover obstacle/pickup meshes
    scene.children.slice().forEach(function (c) {
      if (c === player || c === playerShadow || c === damagePulse || c === env || c === camera) return;
      if (c === swarm) return;
      if (c.userData.isScenery) return;
      if (c.type === 'Light') return;
      if (particles.indexOf(c) >= 0) return; // Felix 2.0: particles clean up via the pool below
      if (c.type === 'Group' || c.type === 'Mesh') { scene.remove(c); disposeGroup(c); }
    });
    particles.forEach(function (p) { releaseParticle(p); });
    particles.length = 0;
    hideOverlays();
    showArcadeCallout('WAVE ' + currentWave + ' · ' + S.campaign.themeName, 'gold', 1500);
    paused = false;
    snd.start();
    if (elHint) elHint.classList.add('on');
    setTimeout(function () { if (elHint) elHint.classList.remove('on'); }, 3500);
  }

  function hideOverlays() {
    ['ov-start', 'ov-over', 'ov-pause', 'ov-level'].forEach(function (id) {
      document.getElementById(id).classList.add('off');
    });
  }
  function show(id) {
    hideOverlays();
    document.getElementById(id).classList.remove('off');
  }

  var running = false;
  function onLevelComplete() {
    overShown = true;
    clearHeldKeys();
    var claimCard = document.getElementById('claim-card');
    claimCard.hidden = true;
    if (S.deliveryComplete) {
      if (window.HONEYB_AUDIO) window.HONEYB_AUDIO.playWaveClear();
      snd.best();
      burst(player.position.x, 1.5, 0, 0xffd870, 16, 0.8);
      S.finishT = 0;
      S.finishPhase = 'turning';
      S.finishStartX = player.position.x;
      S.finishStartY = player.position.y;
      S.finishStartZ = player.position.z;
      if (window.HB2Settlement && window.HB2Settlement.completeWave) {
        window.HB2Settlement.completeWave(currentWave);
      }
    } else {
      S.finishPhase = 'delivery-short';
      if (window.HB2Settlement && window.HB2Settlement.armDeath) {
        window.HB2Settlement.armDeath(currentWave);
      }
    }
    document.getElementById('lvl-title').textContent = S.deliveryComplete ?
      'Wave ' + currentWave + ' Complete!' : 'Wave ' + currentWave + ' Delivery Short';
    document.getElementById('lvl-sub').textContent = S.deliveryComplete ?
      '100 Jars Delivered' : (S.coins + ' / ' + L.LEVEL_HONEY_REQUIRED + jarLabel + ' — collect 100 to clear');
    document.getElementById('lvl-score').textContent = Math.floor(S.score);
    document.getElementById('lvl-dist').textContent = Math.floor(S.distance) + ' m';
    document.getElementById('lvl-coins').textContent = S.coins + ' / ' + L.LEVEL_HONEY_REQUIRED;
    document.getElementById('lvl-time').textContent = 'Run time: ' + Math.floor(S.time) + 's';
    var levelAction = document.getElementById('btn-level-restart');
    levelAction.textContent = S.deliveryComplete ? 'Run Again' : 'Retry Level';
    levelAction.hidden = S.deliveryComplete;
    levelAction.disabled = S.deliveryComplete;

    function revealLevelOverlay() {
      if (!S || !S.levelComplete) return;
      if (S.deliveryComplete && S.finishPhase !== 'parked') {
        setTimeout(revealLevelOverlay, 80);
        return;
      }
      show('ov-level');
    }
    setTimeout(revealLevelOverlay, S.deliveryComplete ? HIVE_FINISH_TOTAL * 1000 : (reduced ? 350 : 600));
  }

  document.getElementById('btn-level-restart').addEventListener('click', function () {
    actx();
    var launch = function (wave) { startGame(A.campaignSeed, wave || currentWave); };
    if (S && !S.deliveryComplete && window.HB2Settlement) {
      if (currentWave === 1 && window.HB2Settlement.requestRestart) {
        window.HB2Settlement.requestRestart(function () { launch(1); });
      } else if (window.HB2Settlement.requestContinue) {
        window.HB2Settlement.requestContinue(currentWave, function () { launch(currentWave); });
      }
    } else if (window.HB2Settlement && window.HB2Settlement.requestNextWave) {
      window.HB2Settlement.requestNextWave(launch);
    }
  });

  document.getElementById('btn-start').addEventListener('click', function () {
    actx();
    if (window.HB2Settlement && window.HB2Settlement.requestStart) {
      window.HB2Settlement.requestStart(function (wave) {
        startGame(A.campaignSeed, wave || 1);
      });
    }
  });
  document.getElementById('btn-restart').addEventListener('click', function () {
    actx();
    if (!window.HB2Settlement) return;
    if (currentWave === 1 && window.HB2Settlement.requestRestart) {
      window.HB2Settlement.requestRestart(function () {
        startGame(A.campaignSeed, 1);
      });
    } else if (window.HB2Settlement.requestContinue) {
      window.HB2Settlement.requestContinue(currentWave, function () {
        startGame(A.campaignSeed, currentWave);
      });
    }
  });
  function requestFreshRun() {
    actx();
    if (window.HB2Settlement && window.HB2Settlement.requestFreshRun) {
      window.HB2Settlement.requestFreshRun(function (wave) {
        startGame(A.campaignSeed, wave || 1);
      });
    }
  }
  document.getElementById('btn-new-run-start').addEventListener('click', requestFreshRun);
  document.getElementById('btn-new-run-over').addEventListener('click', requestFreshRun);
  document.getElementById('btn-new-run-pause').addEventListener('click', requestFreshRun);
  document.getElementById('btn-resume').addEventListener('click', togglePause);
  document.getElementById('btn-pause').addEventListener('click', function () {
    if (running && !S.dead) togglePause();
  });
  document.getElementById('btn-sound').addEventListener('click', function () {
    muted = !muted;
    window.__HB2_MUTED = muted;
    this.textContent = muted ? '\uD83D\uDD07' : '\uD83D\uDD0A';
  });
  // Mute state is intentionally page-memory only.
  (function () {
    var b = document.getElementById('btn-sound');
    if (b && muted) b.textContent = '\uD83D\uDD07';
  })();

  function togglePause() {
    paused = !paused;
    if (paused) show('ov-pause');
    else { hideOverlays(); document.getElementById('btn-pause').textContent = '\u23F8'; }
  }

  /* ---------------- input (HB1 parity) ----------------
     HB1 contract (see docs/movement-parity-matrix.md):
     - Desktop: ArrowLeft/a, ArrowRight/d, Space/ArrowUp/w (jump),
       ArrowDown/s (dive), Shift (boost, HELD), P/Escape (pause).
       Edge-triggered actions respect e.repeat; boost is held-state.
     - Mobile/touch: swipe threshold = 38 - sensitivity*0.22 (default
       sensitivity 64 -> 23.92px). One gesture per touch. Hold >=180ms =
       boost. pointerup/pointercancel reset boost + gesture state.
     - blur / visibilitychange clear all held keys. */
  var mobileSensitivity = 64;           // slightly more responsive on phone
  function swipeThreshold() { return 38 - mobileSensitivity * 0.22; }
  var keys = { left: false, right: false, jump: false, slide: false, boost: false };

  function clearHeldKeys() {
    keys.left = keys.right = keys.jump = keys.slide = keys.boost = false;
  }
  window.addEventListener('blur', clearHeldKeys);
  document.addEventListener('visibilitychange', function () {
    if (document.hidden) {
      clearHeldKeys();
      // Felix improvements: auto-pause when the tab is hidden so the Bee
      // never runs blind and the player comes back to a stable state.
      if (running && S && !S.dead && !S.levelComplete && !paused) togglePause();
    }
  });

  window.addEventListener('keydown', function (e) {
    var k = (e.key || '').toLowerCase();
    if (k === 'arrowleft' || k === 'a') {
      if (!e.repeat) keys.left = true;   // edge-triggered: one press = one lane
    }
    else if (k === 'arrowright' || k === 'd') {
      if (!e.repeat) keys.right = true;  // edge-triggered: one press = one lane
    }
    else if (k === ' ' || k === 'arrowup' || k === 'w') {
      if (!e.repeat) keys.jump = true;   // edge-triggered
    }
    else if (k === 'arrowdown' || k === 's') {
      if (!e.repeat) keys.slide = true;  // edge-triggered
    }
    else if (k === 'shift') { keys.boost = true; }
    else if (k === 'p' || k === 'escape') {
      if (running && S && !S.dead) togglePause();
      if (k === 'escape') e.preventDefault();
    }
    if (['arrowleft','arrowright','arrowup','arrowdown',' '].indexOf(k) >= 0) e.preventDefault();
  }, { passive: false });

  window.addEventListener('keyup', function (e) {
    var k = (e.key || '').toLowerCase();
    if (k === 'arrowleft' || k === 'a') keys.left = false;
    else if (k === 'arrowright' || k === 'd') keys.right = false;
    else if (k === ' ') keys.jump = false;
    else if (k === 'arrowup' || k === 'w') keys.jump = false;
    else if (k === 'arrowdown' || k === 's') keys.slide = false;
    else if (k === 'shift') keys.boost = false;
  }, { passive: true });

  // touch: swipe to switch/jump/slide, hold-to-boost. Pause has its own HUD
  // button; ordinary taps must never interrupt a live run.
  var tS = null, tMoved = false, tHoldTimer = null, tBoosting = false, tGestureFired = false;
  function clearTouch() {
    if (tHoldTimer !== null) { clearTimeout(tHoldTimer); tHoldTimer = null; }
    tS = null; tMoved = false; tBoosting = false; tGestureFired = false;
  }
  stage.addEventListener('touchstart', function (e) {
    e.preventDefault();
    if (e.touches.length === 1) {
      tS = { x: e.touches[0].clientX, y: e.touches[0].clientY };
      tMoved = false; tGestureFired = false; tBoosting = false;
      if (running && S && !S.dead && !paused) {
        tHoldTimer = setTimeout(function () { tBoosting = true; keys.boost = true; }, 180);
      }
    }
  }, { passive: false, capture: true });
  stage.addEventListener('touchmove', function (e) {
    e.preventDefault();
    if (!tS || e.touches.length !== 1) return;
    tMoved = true;
    var dx = e.touches[0].clientX - tS.x, dy = e.touches[0].clientY - tS.y;
    var travel = Math.max(Math.abs(dx), Math.abs(dy));
    // Any deliberate movement cancels hold-to-boost, even when a slow frame
    // allowed the 180ms timer to fire before the first touchmove arrived.
    // Without this, slower devices can become locked in boost and ignore the
    // swipe that the player is visibly making.
    if (travel > 12) {
      if (tHoldTimer !== null) { clearTimeout(tHoldTimer); tHoldTimer = null; }
      if (tBoosting) { keys.boost = false; tBoosting = false; }
    }
    if (!tGestureFired && travel > swipeThreshold()) {
      tGestureFired = true;
      if (Math.abs(dx) > Math.abs(dy)) {
        if (dx > 0) keys.right = true; else keys.left = true;
      } else if (dy < 0) {
        keys.jump = true;
      } else {
        keys.slide = true;
      }
    }
  }, { passive: false, capture: true });
  stage.addEventListener('touchend', function (e) {
    e.preventDefault();
    if (!tS) return;
    if (tHoldTimer !== null) { clearTimeout(tHoldTimer); tHoldTimer = null; }
    if (tBoosting) { keys.boost = false; tBoosting = false; clearTouch(); return; }
    if (tGestureFired) {
      // simulate() consumes the one-shot action and clears its key. Do not
      // add two render frames of latency on a phone or clear it before a slow
      // frame gets one simulation step.
      clearTouch();
      return;
    }
    // A small/no-motion touch is intentionally inert. The explicit HUD pause
    // button remains available and cannot be confused with normal steering.
    clearTouch();
  }, { passive: false, capture: true });
  stage.addEventListener('touchcancel', clearTouch, { passive: true });

  // mouse drag (desktop fallback): swipe gestures only, no hold-to-boost
  var mS = null;
  stage.addEventListener('mousedown', function (e) { mS = { x: e.clientX, y: e.clientY }; });
  window.addEventListener('mouseup', function (e) {
    if (!mS) return;
    var dx = e.clientX - mS.x, dy = e.clientY - mS.y;
    if (Math.abs(dx) > 30 && Math.abs(dx) > Math.abs(dy)) { if (dx > 0) keys.right = true; else keys.left = true; }
    else if (Math.abs(dy) > 30) { if (dy < 0) keys.jump = true; else keys.slide = true; }
    setTimeout(function () { keys.left = keys.right = keys.jump = keys.slide = false; }, 60);
    mS = null;
  });
  window.addEventListener('pointercancel', function () {
    clearHeldKeys();
    clearTouch();
    mS = null;
  }, { passive: true });

  /* ---------------- main loop ---------------- */
  var last = 0, acc = 0;
  var DT = 1 / 120;
  var camShake = 0;
  // Felix improvements: boost speed streaks — short motion lines streamed
  // past the Bee while boosting. Pure particles, bounded by the pool.
  var streakTimer = 0;
  // Felix 2.0 perf: streak geometry is static — cache it. Materials come from
  // the refcounted pool (they were .clone()'d + a new BoxGeometry per call,
  // which churned the GC while boosting).
  var streakGeo = null;
  function boostStreak() {
    if (particles.length >= L.MAX_PARTICLES - 2) return;
    if (!streakGeo) streakGeo = new THREE.BoxGeometry(0.05, 0.05, 1.6);
    var m = acquireParticle(streakGeo, streakMeshPool, 0xffe9a8, 0.55);
    var side = Math.random() < 0.5 ? -1 : 1;
    m.position.set(
      player.position.x + side * (0.9 + Math.random() * 1.4),
      0.6 + Math.random() * 1.6,
      1.2 + Math.random() * 1.5
    );
    m.userData.v.set(0, 0, 26 + Math.random() * 8);
    m.userData.life = 0.32;
    m.userData.maxLife = 0.32;
    m.material.opacity = 0.5;
    scene.add(m);
    particles.push(m);
  }
  function frame(now) {
    requestAnimationFrame(frame);
    if (!last) last = now;
    var dtMs = now - last; last = now;
    if (dtMs > 100) dtMs = 100;
    var dtSec = dtMs / 1000;

    if (running && S && !paused) {
      if (!S.dead && !S.levelComplete) {
        acc += dtSec;
        var steps = 0;
        while (acc >= DT && steps < 12) {
          A.simulate(S, DT, keys);
          acc -= DT;
          steps++;
          if (S.dead || S.levelComplete) { acc = 0; break; }
        }
      } else if (S.dead) {
        S.deadT += dtSec;
      }
      if (S.levelComplete && S.deliveryComplete) {
        S.finishT = Math.min(HIVE_FINISH_TOTAL, (S.finishT || 0) + dtSec);
      }
    }

    if (S) {
      var cx = S.laneAnim < 1 ? A.lerp(S.laneFrom, LANE_X[S.lane], S.laneAnim) : LANE_X[S.lane];
      var targetX = cx * CAMERA_LANE_FOLLOW;
      var portraitViewport = window.innerHeight > window.innerWidth * 1.2;
      var targetY = (portraitViewport ? 6.85 : 6.3) + A.jumpHeight(S) * CAMERA_JUMP_FOLLOW;
      var targetZ = portraitViewport ? 13.4 : 10.5;
      camera.position.x += (targetX - camera.position.x) * 0.08;
      camera.position.y += (targetY - camera.position.y) * 0.08;
      camera.position.z = targetZ;
      if (camShake > 0.01) {
        // Motion comfort: preserve a short impact cue without random X/Y
        // horizon displacement. The Bee dip, flash, burst, and audio remain.
        camera.position.x += Math.sin(S.time * CAMERA_SHAKE_FREQ) *
          camShake * CAMERA_SHAKE_X;
        camShake *= CAMERA_SHAKE_DECAY;
      }
      camera.lookAt(cx * CAMERA_LOOK_FOLLOW, 1.0, -13);

      // Felix improvements: boost speed streaks while boosting (not reduced-motion)
      if (S.boosting && !reduced && !S.dead) {
        streakTimer -= dtSec;
        if (streakTimer <= 0) { boostStreak(); streakTimer = 0.045; }
      } else {
        streakTimer = 0;
      }

      // billboard all sprites toward the camera each frame
      for (var bi = 0; bi < S.obstacles.length; bi++) {
        var obm = S.obstacles[bi].mesh;
        if (obm && obm.userData.isSprite) {
          obm.quaternion.copy(camera.quaternion);
          var contactShadow = obm.userData.contactShadow;
          if (contactShadow) contactShadow.quaternion.copy(obm.quaternion).invert().multiply(roadShadowQuaternion);
        }
      }
      for (var pi2 = 0; pi2 < S.pickups.length; pi2++) {
        var pkm = S.pickups[pi2].mesh;
        if (pkm && pkm.userData.isSprite) pkm.quaternion.copy(camera.quaternion);
      }
      if (player.userData.isSprite) player.quaternion.copy(camera.quaternion);

      // scenery animation: torch flames flicker, banners/veg sway
      if (!reduced && !S.dead && !S.levelComplete) {
        // ---- world scroll: scenery physically advances toward the camera ----
        // Each frame the looping scenery moves +z by speed*dt. Seeded gates are
        // projected from absolute run distance in syncWorld and are not recycled.
        var scrollStep = S.speed * dtSec;
        for (var li = 0; li < sceneryScrollLists.length; li++) {
          var sl = sceneryScrollLists[li];
          var period = sl.list.length * sl.spacing;
          for (var si = 0; si < sl.list.length; si++) {
            sl.list[si].position.z += scrollStep;
            if (sl.list[si].position.z > 8) sl.list[si].position.z -= period;
          }
        }
        // Track + water surface texture scroll (slabs/ripples flow toward camera)
        if (floorTex) floorTex.offset.y = S.distance * 0.05;
        if (waterTex) waterTex.offset.y = S.distance * 0.0425;
        for (var ti2 = 0; ti2 < torches.length; ti2++) {
          var torchNode = torches[ti2];
          if (torchNode.userData.flame) {
            torchNode.userData.flame.scale.y = 0.9 + Math.sin(now * 0.02 + ti2 * 1.7) * 0.25;
            torchNode.userData.flame.scale.x = 0.9 + Math.cos(now * 0.017 + ti2) * 0.15;
          }
          if (torchNode.userData.glow) {
            torchNode.userData.glow.material.opacity = 0.7 + Math.sin(now * 0.003 + ti2 * 1.7) * 0.2;
          }
        }
        for (var vi2 = 0; vi2 < veg.length; vi2++) {
          veg[vi2].rotation.z = Math.sin(now * 0.001 + vi2) * 0.02;
        }
        // Banner sway is already projected from simulation time in syncWorld;
        // do not perform a second hierarchy pass here.
        for (var wfi = 0; wfi < waterfalls.length; wfi++) {
          var waterChildren = waterfalls[wfi].children;
          for (var wfj = 1; wfj <= 3 && wfj < waterChildren.length; wfj++) {
            waterChildren[wfj].position.y = (-2 - wfj * 0.6) +
              Math.sin(now * 0.004 + wfi + wfj) * 0.15;
          }
        }
      }

      // particles
      for (var i = particles.length - 1; i >= 0; i--) {
        var p = particles[i];
        p.userData.life -= dtSec;
        if (p.userData.life <= 0) { releaseParticle(p); particles.splice(i, 1); continue; }
        p.userData.v.y -= 5 * dtSec;
        p.position.addScaledVector(p.userData.v, dtSec);
        var t = p.userData.life / p.userData.maxLife;
        p.material.opacity = t * (p.userData.trailOpacity || 1);
        p.scale.setScalar(Math.max(0.3, t));
      }

      syncWorld();

      shieldField.visible = S.shieldT > 0 && !S.dead;
      if (shieldField.visible) {
        shieldField.position.set(player.position.x, player.position.y + 0.72, player.position.z);
        shieldField.material.uniforms.uTime.value = S.time;
        shieldField.scale.setScalar(1 + Math.sin(S.time * 4.2) * 0.025);
      }
      var starFlash = S.starT > 0 && Math.floor(S.time * 15) % 4 === 0;
      player.visible = !starFlash;

      // Bee-centered damage animation runs after the authoritative pose so the
      // ring, tint, and squash-recoil stay locked to the final Bee transform.
      // Snapshot that authoritative scale and restore it immediately after
      // rendering: recoil is a one-frame visual layer, never cumulative state.
      var damageBaseScaleX = player.scale.x;
      var damageBaseScaleY = player.scale.y;
      var damageBaseScaleZ = player.scale.z;
      if (damagePulseT > 0) {
        damagePulseT = Math.max(0, damagePulseT - dtSec);
        var damageAge = 1 - damagePulseT / DAMAGE_PULSE_DUR;
        var damageRecoil = Math.sin(Math.min(1, damageAge) * Math.PI);
        damagePulse.visible = true;
        damagePulse.position.set(player.position.x, player.position.y, player.position.z + 0.16);
        damagePulse.quaternion.copy(camera.quaternion);
        damagePulse.scale.setScalar(0.78 + damageAge * 1.08);
        damagePulse.material.opacity = Math.pow(1 - damageAge, 1.2) * 0.98;
        var damageTint = Math.floor(damageAge * 10) % 2 === 0 ? 0xff3a26 : 0xffffff;
        for (var dmi = 0; dmi < beeDamageMaterials.length; dmi++) {
          beeDamageMaterials[dmi].color.setHex(damageTint);
        }
        damageTintActive = true;
        player.scale.x = damageBaseScaleX * (1 + damageRecoil * 0.14);
        player.scale.y = damageBaseScaleY * (1 - damageRecoil * 0.12);
      } else {
        if (damagePulse.visible) {
          damagePulse.visible = false;
          damagePulse.material.opacity = 0;
        }
        resetBeeDamageTint();
      }
      updateHUD();
    }

    renderer.render(scene, camera);
    if (S) player.scale.set(damageBaseScaleX, damageBaseScaleY, damageBaseScaleZ);
  }

  /* ---------------- resize ---------------- */
  function resize() {
    var w = window.innerWidth, h = window.innerHeight;
    portraitRenderCap = h > w * 1.2;
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, portraitRenderCap ? 1.5 : 2));
    renderer.setSize(w, h);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
  }
  window.addEventListener('resize', resize);

  /* ---------------- boot ---------------- */
  resize();
  requestAnimationFrame(frame);
})();
