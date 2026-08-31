/* HONEYBOUND 2.0 — original procedural asset builders + canonical bee.
   No external runtime assets (all textures generated in-code via canvas).
   Exposes window.HONEYB_ASSETS. */
(function (root) {
  'use strict';

  /* Deterministic seeded RNG (mulberry32) so procedural textures are stable
     across reloads — no shimmer or texture reshuffle on phone. */
  function makeRng(seed) {
    var a = seed >>> 0;
    return function () {
      a |= 0; a = a + 0x6D2B79F5 | 0;
      var t = Math.imul(a ^ a >>> 15, 1 | a);
      t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
      return ((t ^ t >>> 14) >>> 0) / 4294967296;
    };
  }

  /* ---------- procedural textures ---------- */
  // Repeat-spawn collectibles and effects reuse their GPU texture. Creating a
  // fresh 256px canvas/Texture for every 4–6 coin row caused visible upload
  // stalls on phones even though the artwork itself was identical.
  var glowCache = Object.create(null);
  function glowTexture(color, size, falloff) {
    var key = color + '|' + size + '|' + (falloff || 0.35);
    if (glowCache[key]) return glowCache[key];
    var c = document.createElement('canvas'); c.width = c.height = size;
    var ctx = c.getContext('2d');
    var g = ctx.createRadialGradient(size/2, size/2, 0, size/2, size/2, size/2);
    g.addColorStop(0, color);
    g.addColorStop(falloff || 0.35, 'rgba(0,0,0,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, size, size);
    var t = new THREE.CanvasTexture(c);
    t.needsUpdate = true;
    glowCache[key] = t;
    return t;
  }

  // Shadow ownership is explicit. Only opaque structural meshes enter the
  // directional-light shadow map; transparent/additive planes stay out.
  function markSolidShadow(mesh) {
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.userData.staticShadowCaster = true;
    return mesh;
  }
  function markNoShadow(mesh) {
    mesh.castShadow = false;
    mesh.receiveShadow = false;
    mesh.userData.noShadow = true;
    return mesh;
  }
  function markRoadStencil(material) {
    // Pit masks write stencil ref 1 before the bridge. Road-owned materials
    // render everywhere except those footprints, creating an actual opening.
    material.stencilWrite = true;
    material.stencilRef = 1;
    material.stencilFunc = THREE.NotEqualStencilFunc;
    material.stencilFail = THREE.KeepStencilOp;
    material.stencilZFail = THREE.KeepStencilOp;
    material.stencilZPass = THREE.KeepStencilOp;
    return material;
  }

  var bannerTex = null;
  // Decorative honeycomb gate banner: replaces the old solid navy panel that
  // read as a dead void. Warm amber field, hex pattern, gold border + drop.
  function bannerTexture() {
    if (bannerTex) return bannerTex;
    var w = 256, h = 512, c = document.createElement('canvas');
    c.width = w; c.height = h;
    var ctx = c.getContext('2d');
    // warm amber field
    var g = ctx.createLinearGradient(0, 0, 0, h);
    g.addColorStop(0, '#5a3d12'); g.addColorStop(0.5, '#7a5317'); g.addColorStop(1, '#4a300d');
    ctx.fillStyle = g; ctx.fillRect(0, 0, w, h);
    // honeycomb pattern
    var R = 22;
    ctx.strokeStyle = 'rgba(255,205,90,0.5)'; ctx.lineWidth = 2.5;
    for (var row = 0; row < h / (R * 1.54); row++) {
      for (var col = 0; col < w / (R * 1.74); col++) {
        var x = col * R * 1.74 + (row % 2 ? R * 0.87 : 0);
        var y = row * R * 1.54;
        ctx.beginPath();
        for (var k = 0; k < 6; k++) {
          var a = Math.PI / 3 * k;
          var px = x + R * 0.9 * Math.cos(a), py = y + R * 0.9 * Math.sin(a);
          if (k === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
        }
        ctx.closePath(); ctx.stroke();
        // occasional filled hex (honey cell)
        if ((row * 7 + col * 3) % 5 === 0) {
          ctx.fillStyle = 'rgba(255,190,60,0.35)'; ctx.fill();
        }
      }
    }
    // gold border
    ctx.strokeStyle = '#d4a017'; ctx.lineWidth = 14; ctx.strokeRect(7, 7, w - 14, h - 14);
    ctx.strokeStyle = 'rgba(255,230,160,0.65)'; ctx.lineWidth = 3;
    ctx.strokeRect(16, 16, w - 32, h - 32);
    // banner drop (triangle bottom)
    ctx.fillStyle = '#4a300d';
    ctx.beginPath();
    ctx.moveTo(0, h - 26); ctx.lineTo(w / 2, h + 40); ctx.lineTo(w, h - 26); ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = '#d4a017'; ctx.lineWidth = 10;
    ctx.beginPath(); ctx.moveTo(4, h - 26); ctx.lineTo(w / 2, h + 30); ctx.lineTo(w - 4, h - 26); ctx.stroke();
    var t = new THREE.CanvasTexture(c);
    t.anisotropy = 4;
    bannerTex = t;
    return t;
  }

  var bannerSkinPaths = [
    'assets/banners/synthara.png?v=07ab3a97d9309ad8',
    'assets/banners/x1x.png?v=038301384dbd2399',
    'assets/banners/agi.png?v=107029ae436f7876',
    'assets/banners/moltlab.png?v=bea56ff334aa1bc2',
    'assets/banners/honeybound.png?v=d09596c48936dede'
  ];
  var bannerSkinCache = [];
  var bannerSkinLoader = new THREE.TextureLoader();
  function bannerTextureFor(style) {
    var index = ((style | 0) % bannerSkinPaths.length + bannerSkinPaths.length) % bannerSkinPaths.length;
    if (bannerSkinCache[index]) return bannerSkinCache[index];
    var texture = bannerSkinLoader.load(bannerSkinPaths[index]);
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.anisotropy = 8;
    bannerSkinCache[index] = texture;
    return texture;
  }

  // User-supplied low-poly honey-temple panorama for campaign zone 0 only
  // (Waves 1–10). It is a real distant scene plane—not a screen overlay—so
  // track geometry, hazards, particles and the Bee remain in front of it.
  function firstZoneBackdrop() {
    var texture = new THREE.TextureLoader().load(
      'assets/backgrounds/honey-temple-waves-1-10.jpg?v=3edaae6895c1a0e5');
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.anisotropy = 4;
    var material = new THREE.MeshBasicMaterial({
      map: texture, side: THREE.FrontSide, depthWrite: false,
      depthTest: true, fog: false, toneMapped: false
    });
    // Exact 3:2 source composition, behind the 96m active spawn corridor.
    var mesh = new THREE.Mesh(new THREE.PlaneGeometry(270, 180), material);
    mesh.position.set(0, 18, -145);
    mesh.renderOrder = -1000;
    mesh.frustumCulled = false;
    markNoShadow(mesh);
    mesh.userData.firstZoneBackdrop = true;
    return mesh;
  }

  function stoneTexture() {
    var s = 256, c = document.createElement('canvas'); c.width = c.height = s;
    var ctx = c.getContext('2d');
    // Warm sandstone base
    ctx.fillStyle = '#8a7a62';
    ctx.fillRect(0, 0, s, s);
    // stone block seams (grid)
    ctx.strokeStyle = 'rgba(40,30,20,0.55)'; ctx.lineWidth = 2;
    for (var i = 0; i <= 4; i++) {
      ctx.beginPath(); ctx.moveTo(i*64, 0); ctx.lineTo(i*64, s); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(0, i*64); ctx.lineTo(s, i*64); ctx.stroke();
    }
    // weathering / cracks
    ctx.strokeStyle = 'rgba(30,22,15,0.4)'; ctx.lineWidth = 1;
    for (var k = 0; k < 24; k++) {
      var x = Math.random()*s, y = Math.random()*s;
      ctx.beginPath(); ctx.moveTo(x, y);
      for (var sg = 0; sg < 3; sg++) { x += (Math.random()-0.5)*40; y += (Math.random()-0.5)*40; ctx.lineTo(x, y); }
      ctx.stroke();
    }
    // moss specks (green)
    for (var m = 0; m < 120; m++) {
      ctx.fillStyle = 'rgba(' + (70+Math.floor(Math.random()*40)) + ',' + (120+Math.floor(Math.random()*40)) + ',60,0.35)';
      ctx.fillRect(Math.random()*s, Math.random()*s, 2 + Math.random()*3, 2 + Math.random()*3);
    }
    // highlights
    ctx.fillStyle = 'rgba(220,200,150,0.12)';
    for (var h = 0; h < 40; h++) ctx.fillRect(Math.random()*s, Math.random()*s, 4, 4);
    var t = new THREE.CanvasTexture(c);
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.repeat.set(3, 6);
    t.needsUpdate = true;
    return t;
  }

  /* Original warm dirt/stone road texture: mottled warm base, embedded
     pebbles, worn streaks, broken irregular edges, and moss/grass breakup
     blending the path into the surrounding jungle/temple. Deterministic via
     seeded RNG so it never reshuffles between frames or reloads. */
  function dirtTexture() {
    var s = 512, c = document.createElement('canvas'); c.width = c.height = s;
    var ctx = c.getContext('2d');
    var rng = makeRng(0x686f6431);

    // Warm worn dirt base — not a flat untextured strip.
    var base = ctx.createLinearGradient(0, 0, s, 0);
    base.addColorStop(0, '#a47b4c');
    base.addColorStop(0.18, '#b88c58');
    base.addColorStop(0.5, '#c19a63');
    base.addColorStop(0.82, '#b48755');
    base.addColorStop(1, '#9e7448');
    ctx.fillStyle = base;
    ctx.fillRect(0, 0, s, s);

    // Broad low-frequency mottling: dry soil, packed earth, sun-worn patches.
    for (var i = 0; i < 72; i++) {
      var x = rng() * s, y = rng() * s;
      var w = 42 + rng() * 108, h = 24 + rng() * 76;
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate((rng() - 0.5) * 0.95);
      ctx.globalAlpha = 0.035 + rng() * 0.065;
      var warm = rng() < 0.62;
      var g = ctx.createRadialGradient(0, 0, 0, 0, 0, Math.max(w, h) * 0.72);
      if (warm) {
        g.addColorStop(0, 'rgba(224,188,128,0.78)');
        g.addColorStop(0.45, 'rgba(176,132,82,0.32)');
        g.addColorStop(1, 'rgba(116,82,50,0)');
      } else {
        g.addColorStop(0, 'rgba(148,110,72,0.62)');
        g.addColorStop(0.45, 'rgba(114,84,58,0.28)');
        g.addColorStop(1, 'rgba(78,55,36,0)');
      }
      ctx.fillStyle = g;
      ctx.fillRect(-w, -h, w * 2, h * 2);
      ctx.restore();
    }

    // Fine grain / dust, kept subtle so it does not shimmer on mobile.
    for (i = 0; i < 1150; i++) {
      x = rng() * s; y = rng() * s;
      var dot = 0.8 + rng() * 1.9;
      ctx.globalAlpha = 0.035 + rng() * 0.08;
      ctx.fillStyle = rng() < 0.54 ? 'rgba(84,58,38,0.95)' : 'rgba(246,222,178,0.82)';
      ctx.fillRect(x, y, dot, dot);
    }

    // Embedded pebbles: warm gray stones with highlight + shadow.
    for (i = 0; i < 84; i++) {
      x = 20 + rng() * (s - 40); y = 14 + rng() * (s - 28);
      var px = 1.7 + rng() * 5.4;
      var py = px * (0.58 + rng() * 0.55);
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(rng() * Math.PI);
      ctx.globalAlpha = 0.72 + rng() * 0.22;
      ctx.fillStyle = 'rgba(58,42,30,0.28)';
      ctx.beginPath(); ctx.ellipse(0.55, 0.95, px * 1.08, py * 1.12, 0, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = 'rgba(210,185,150,0.78)';
      ctx.beginPath(); ctx.ellipse(0, 0, px, py, 0, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = 'rgba(123,94,68,0.34)';
      ctx.beginPath(); ctx.ellipse(px * 0.16, py * 0.22, px * 0.58, py * 0.52, 0, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = 'rgba(255,238,205,0.55)';
      ctx.beginPath(); ctx.ellipse(-px * 0.28, -py * 0.26, px * 0.18, py * 0.16, 0, 0, Math.PI * 2); ctx.fill();
      ctx.restore();
    }

    // Worn streaks following the path — motion cues without a plank grid.
    ctx.lineCap = 'round';
    for (i = 0; i < 56; i++) {
      x = 16 + rng() * (s - 32);
      var len = 34 + rng() * 155;
      ctx.strokeStyle = rng() < 0.52 ? 'rgba(83,57,38,0.10)' : 'rgba(238,210,164,0.075)';
      ctx.lineWidth = 1.2 + rng() * 3.2;
      ctx.globalAlpha = 0.45 + rng() * 0.45;
      ctx.beginPath();
      ctx.moveTo(x, -6);
      ctx.quadraticCurveTo(x + (rng() - 0.5) * 34, len * 0.52, x + (rng() - 0.5) * 22, len + 6);
      ctx.stroke();
    }

    // Broken irregular edges: the road does not end in a hard straight line.
    ctx.globalAlpha = 0.82;
    ctx.fillStyle = 'rgba(70,48,32,0.46)';
    for (i = 0; i < 78; i++) {
      var edge = rng() < 0.5 ? 0 : 1;
      var ex = edge ? s - rng() * 46 : rng() * 46;
      var ey = rng() * s;
      var ew = 9 + rng() * 38, eh = 6 + rng() * 26;
      ctx.beginPath();
      ctx.ellipse(ex, ey, ew, eh, (rng() - 0.5) * 1.45, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.fillStyle = 'rgba(244,224,188,0.22)';
    for (i = 0; i < 48; i++) {
      edge = rng() < 0.5 ? 0 : 1;
      ex = edge ? s - 6 - rng() * 34 : 6 + rng() * 34;
      ey = rng() * s;
      ew = 7 + rng() * 26, eh = 5 + rng() * 18;
      ctx.beginPath();
      ctx.ellipse(ex, ey, ew, eh, (rng() - 0.5) * 1.7, 0, Math.PI * 2);
      ctx.fill();
    }

    // Short grass / moss breakup, biased toward the edges.
    for (i = 0; i < 190; i++) {
      x = rng() * s; y = rng() * s;
      var edgeDist = Math.min(x, s - x) / s;
      if (edgeDist > 0.28 && rng() > 0.42) continue;
      var bladeCount = 5 + Math.floor(rng() * 9);
      for (var b = 0; b < bladeCount; b++) {
        var bx = x + (rng() - 0.5) * 12;
        var by = y + (rng() - 0.5) * 9;
        var bend = (rng() - 0.5) * 5;
        var height = 4 + rng() * 10;
        ctx.strokeStyle = rng() < 0.58 ? 'rgba(76,104,54,0.62)' : 'rgba(121,143,68,0.50)';
        ctx.lineWidth = 0.9 + rng() * 1.7;
        ctx.globalAlpha = 0.38 + rng() * 0.42;
        ctx.beginPath();
        ctx.moveTo(bx, by + height * 0.35);
        ctx.quadraticCurveTo(bx + bend, by, bx + bend * 1.4, by - height * 0.55);
        ctx.stroke();
      }
    }

    // Moss patches: soft green-gray ellipses, not a heavy overlay.
    for (i = 0; i < 42; i++) {
      x = rng() < 0.58 ? (rng() < 0.5 ? rng() * 58 : s - rng() * 58) : rng() * s;
      y = rng() * s;
      ctx.globalAlpha = 0.10 + rng() * 0.16;
      ctx.fillStyle = 'rgba(88,111,58,0.65)';
      ctx.beginPath();
      ctx.ellipse(x, y, 10 + rng() * 28, 7 + rng() * 16, (rng() - 0.5) * 1.8, 0, Math.PI * 2);
      ctx.fill();
    }

    // Subtle safe-route readability: faint warm center glow, no UI stripes.
    var guide = ctx.createRadialGradient(s * 0.5, s * 0.5, 18, s * 0.5, s * 0.5, s * 0.62);
    guide.addColorStop(0, 'rgba(255,236,194,0.055)');
    guide.addColorStop(0.55, 'rgba(255,236,194,0.018)');
    guide.addColorStop(1, 'rgba(62,42,28,0.085)');
    ctx.globalAlpha = 1;
    ctx.fillStyle = guide;
    ctx.fillRect(0, 0, s, s);

    // Edge darkening so the road blends into jungle/temple sides.
    var edgeFade = ctx.createLinearGradient(0, 0, s, 0);
    edgeFade.addColorStop(0, 'rgba(35,55,27,0.24)');
    edgeFade.addColorStop(0.12, 'rgba(35,55,27,0.06)');
    edgeFade.addColorStop(0.88, 'rgba(35,55,27,0.06)');
    edgeFade.addColorStop(1, 'rgba(35,55,27,0.24)');
    ctx.fillStyle = edgeFade;
    ctx.fillRect(0, 0, s, s);

    ctx.globalAlpha = 1;
    var t = new THREE.CanvasTexture(c);
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.repeat.set(1, 8); // 1 tile across road width, 8 repeats over bridge length
    t.anisotropy = 4;
    t.needsUpdate = true;
    return t;
  }

  var zoneGroundCache = [];
  var zoneGroundTints = [
    null, '#4c8a58', '#4d608e', '#c36f3d', '#5a93bd',
    '#9b4b4b', '#63717e', '#b8dce4', '#4b3d64', '#d2a33f'
  ];
  function groundTextureForZone(zone) {
    zone = zone | 0;
    if (zone < 0 || zone > 9) throw new RangeError('Invalid environment zone');
    if (zoneGroundCache[zone]) return zoneGroundCache[zone];
    if (zone === 0) {
      zoneGroundCache[zone] = dirtTexture();
      return zoneGroundCache[zone];
    }
    var base = dirtTexture();
    var s = 512, c = document.createElement('canvas'); c.width = c.height = s;
    var ctx = c.getContext('2d');
    ctx.drawImage(base.image, 0, 0, s, s);
    ctx.save();
    ctx.globalCompositeOperation = 'overlay';
    ctx.globalAlpha = 0.46;
    ctx.fillStyle = zoneGroundTints[zone];
    ctx.fillRect(0, 0, s, s);
    ctx.restore();
    // A restrained deterministic surface motif makes each ten-wave zone read
    // as a changed ground material without changing road geometry or collision.
    var r = makeRng((0x5a4f4e45 ^ Math.imul(zone, 0x9e3779b1)) >>> 0);
    ctx.save();
    ctx.globalAlpha = 0.16;
    ctx.strokeStyle = zone === 7 ? '#e9fbff' : zone === 8 ? '#c8a6ff' : '#fff1b8';
    ctx.lineWidth = 1.2 + (zone % 3) * 0.7;
    for (var i = 0; i < 38 + zone * 2; i++) {
      var x = r() * s, y = r() * s, len = 12 + r() * (20 + zone * 2);
      ctx.beginPath(); ctx.moveTo(x, y);
      ctx.lineTo(x + (r() - 0.5) * len, y + (r() - 0.5) * len);
      ctx.stroke();
    }
    ctx.restore();
    var t = new THREE.CanvasTexture(c);
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.repeat.set(3, 6);
    t.needsUpdate = true;
    zoneGroundCache[zone] = t;
    return t;
  }

  function mossTexture() {
    var s = 128, c = document.createElement('canvas'); c.width = c.height = s;
    var ctx = c.getContext('2d');
    ctx.fillStyle = '#4a6a3a'; ctx.fillRect(0, 0, s, s);
    for (var i = 0; i < 200; i++) {
      ctx.fillStyle = 'rgba(' + (60+Math.floor(Math.random()*50)) + ',' + (110+Math.floor(Math.random()*50)) + ',50,0.5)';
      ctx.beginPath();
      ctx.arc(Math.random()*s, Math.random()*s, 1 + Math.random()*3, 0, Math.PI*2);
      ctx.fill();
    }
    var t = new THREE.CanvasTexture(c);
    t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(2, 2); t.needsUpdate = true;
    return t;
  }

  function waterTexture() {
    var s = 256, c = document.createElement('canvas'); c.width = c.height = s;
    var ctx = c.getContext('2d');
    ctx.fillStyle = '#1a4a55'; ctx.fillRect(0, 0, s, s);
    // ripples
    for (var i = 0; i < 60; i++) {
      var x = Math.random()*s, y = Math.random()*s;
      var r = 5 + Math.random()*20;
      var g = ctx.createRadialGradient(x, y, 0, x, y, r);
      g.addColorStop(0, 'rgba(120,220,230,0.25)');
      g.addColorStop(1, 'rgba(120,220,230,0)');
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, s, s);
    }
    var t = new THREE.CanvasTexture(c);
    t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(4, 8); t.needsUpdate = true;
    return t;
  }

  function furTexture() {
    var s = 128, c = document.createElement('canvas'); c.width = c.height = s;
    var ctx = c.getContext('2d');
    ctx.fillStyle = 'rgba(0,0,0,0)'; ctx.fillRect(0,0,s,s);
    for (var i = 0; i < 400; i++) {
      ctx.fillStyle = 'rgba(80,60,40,' + (0.05 + Math.random()*0.08) + ')';
      ctx.fillRect(Math.random()*s, Math.random()*s, 1, 2 + Math.random()*2);
    }
    var t = new THREE.CanvasTexture(c); t.needsUpdate = true; return t;
  }

  /* ---------- sky ---------- */
  function skydome() {
    var g = new THREE.SphereGeometry(400, 32, 16, 0, Math.PI*2, 0, Math.PI*0.55);
    var c = document.createElement('canvas'); c.width = 32; c.height = 256;
    var ctx = c.getContext('2d');
    var grad = ctx.createLinearGradient(0, 0, 0, 256);
    grad.addColorStop(0.0, '#0d1a3a');   // deep indigo zenith
    grad.addColorStop(0.35, '#1d3560');
    grad.addColorStop(0.55, '#2d5a6a'); // cool teal
    grad.addColorStop(0.72, '#3a7a6a');
    grad.addColorStop(0.88, '#6a9a5a');
    grad.addColorStop(1.0, '#2a4a3a');
    ctx.fillStyle = grad; ctx.fillRect(0,0,32,256);
    var tex = new THREE.CanvasTexture(c);
    var m = new THREE.MeshBasicMaterial({ map: tex, side: THREE.BackSide, fog: false });
    var dome = new THREE.Mesh(g, m);
    dome.position.y = -40;
    return dome;
  }

  /* ---------- temple path (3 lanes) ---------- */
  function templeSegment(len, opts) {
    opts = opts || {};
    var g = new THREE.Group();
    var stoneTex = opts.floorTex || stoneTexture();
    var floorMat = new THREE.MeshStandardMaterial({
      map: stoneTex, color: 0x9a8870, roughness: 0.88, metalness: 0.04
    });
    markRoadStencil(floorMat);
    var floor = new THREE.Mesh(new THREE.BoxGeometry(8, 0.28, len), floorMat);
    floor.position.y = -0.14;
    floor.renderOrder = -10;
    floor.receiveShadow = true;
    floor.userData.campaignSurface = 'road';
    g.add(floor);
    // Ground material: the raised stone-block field from the original build
    // read as a repetitive plank bridge and fought the dirt texture for
    // attention. The road now carries its own material (pebbles, mottling,
    // worn streaks), so the per-block detail meshes are dropped. The curbs
    // and lane seams below stay as the structural/legibility layer.
    // edge curbs / walls
    var curbMat = new THREE.MeshStandardMaterial({ map: stoneTex, color: 0x6a5a48, roughness: 0.95 });
    markRoadStencil(curbMat);
    var curbL = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.6, len), curbMat);
    curbL.position.set(-4.0, 0.15, 0);
    curbL.renderOrder = -10;
    curbL.userData.campaignSurface = 'curb';
    g.add(curbL);
    var curbR = curbL.clone(); curbR.position.x = 4.0; curbR.renderOrder = -10;
    curbR.userData.campaignSurface = 'curb';
    g.add(curbR);
    // Lane dividers are shallow sandstone inlays. They should read as part of
    // the bridge construction, never as glowing green navigation lines.
    var seamMat = new THREE.MeshStandardMaterial({ color: 0x776650, roughness: 0.96, metalness: 0.02 });
    markRoadStencil(seamMat);
    [-2, 2].forEach(function (s) {
      var seam = new THREE.Mesh(new THREE.BoxGeometry(0.075, 0.018, len), seamMat);
      seam.position.set(s, 0.018, 0);
      seam.renderOrder = -10;
      seam.userData.tag = 'lane_divider_stone';
      seam.userData.campaignSurface = 'seam';
      g.add(seam);
    });
    // water on both sides
    var waterMat = new THREE.MeshStandardMaterial({
      map: opts.waterTex || waterTexture(), color: 0x1f6a78, roughness: 0.15, metalness: 0.1,
      transparent: true, opacity: 0.9
    });
    var waterL = new THREE.Mesh(new THREE.PlaneGeometry(6, len), waterMat);
    waterL.rotation.x = -Math.PI/2;
    waterL.position.set(-7.0, 0.05, 0);
    waterL.userData.campaignSurface = 'water';
    g.add(waterL);
    var waterR = waterL.clone(); waterR.position.x = 7.0;
    waterR.userData.campaignSurface = 'water';
    g.add(waterR);
    return g;
  }

  function gateArch() {
    var g = new THREE.Group();
    // Cache the cloth assembly once. The renderer can toggle these exact parts
    // only when a seeded banner changes state instead of traversing the arch.
    var bannerParts = [];
    g.userData.bannerParts = bannerParts;
    var mat = new THREE.MeshStandardMaterial({ map: stoneTexture(), color: 0x7a6a55, roughness: 0.9 });
    var pL = new THREE.Mesh(new THREE.BoxGeometry(0.9, 6, 0.9), mat);
    markSolidShadow(pL);
    pL.position.set(-3.5, 3, 0); g.add(pL);
    var pR = new THREE.Mesh(new THREE.BoxGeometry(0.9, 6, 0.9), mat);
    markSolidShadow(pR);
    pR.position.set(3.5, 3, 0); g.add(pR);
    var beam = new THREE.Mesh(new THREE.BoxGeometry(8.5, 0.7, 1.1), mat);
    markSolidShadow(beam);
    beam.position.y = 6.0; g.add(beam);
    // One premium vertical ad hangs in one seeded lane. The arch remains
    // centred; render.js moves this exact assembly to the authoritative plan
    // lane. Visual quality changes never alter its collision/clearance contract.
    var hang = new THREE.Group();
    g.userData.bannerHang = hang;
    g.add(hang);
    var bannerMat = new THREE.MeshBasicMaterial({
      map: bannerTextureFor(0), side: THREE.DoubleSide,
      toneMapped: false
    });
    var banner = new THREE.Mesh(new THREE.PlaneGeometry(1.7, 3.4), bannerMat);
    // Bottom at 1.30: standing Bee overlaps, 1.1-high slide clears.
    banner.position.set(0, 3.0, 0.6);
    markNoShadow(banner);
    banner.userData.bannerSway = true;
    banner.userData.bannerPart = true;
    bannerParts.push(banner);
    g.userData.bannerPanel = banner;
    hang.add(banner);
    // Thin attached display back and emissive metal bezel. These are children
    // of the panel, so the existing bounded impact/sway animation remains one
    // cohesive object instead of the artwork twisting inside a static frame.
    var adBackMat = new THREE.MeshStandardMaterial({
      color: 0x071018, metalness: 0.72, roughness: 0.28
    });
    var adBack = new THREE.Mesh(new THREE.BoxGeometry(1.82, 3.52, 0.07), adBackMat);
    adBack.position.z = -0.055;
    markNoShadow(adBack);
    banner.add(adBack);
    var adFrameMat = new THREE.MeshStandardMaterial({
      color: 0xa9e8ff, emissive: 0x39a9d8, emissiveIntensity: 1.8,
      metalness: 0.72, roughness: 0.20
    });
    var adFrameTop = new THREE.Mesh(new THREE.BoxGeometry(1.86, 0.055, 0.07), adFrameMat);
    var adFrameBottom = adFrameTop.clone();
    adFrameTop.position.set(0, 1.73, 0.025);
    adFrameBottom.position.set(0, -1.73, 0.025);
    var adFrameLeft = new THREE.Mesh(new THREE.BoxGeometry(0.055, 3.45, 0.07), adFrameMat);
    var adFrameRight = adFrameLeft.clone();
    adFrameLeft.position.set(-0.88, 0, 0.025);
    adFrameRight.position.set(0.88, 0, 0.025);
    [adFrameTop, adFrameBottom, adFrameLeft, adFrameRight].forEach(function (edge) {
      markNoShadow(edge); banner.add(edge);
    });
    var bannerGold = new THREE.Mesh(new THREE.PlaneGeometry(1.92, 0.09),
      new THREE.MeshStandardMaterial({ color: 0xa9e8ff, emissive: 0x277ca1, emissiveIntensity: 1.2, metalness: 0.7, roughness: 0.25, side: THREE.DoubleSide }));
    bannerGold.position.set(0, 4.72, 0.61);
    bannerGold.userData.bannerPart = true;
    bannerParts.push(bannerGold);
    hang.add(bannerGold);
    for (var rs = -1; rs <= 1; rs += 2) {
      var rope = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.035, 0.85, 6), bannerGold.material);
      rope.position.set(rs * 0.58, 5.18, 0.58);
      rope.userData.bannerPart = true;
      bannerParts.push(rope);
      hang.add(rope);
    }
    // gold trim
    var trimMat = new THREE.MeshStandardMaterial({ color: 0xd4a017, emissive: 0x5a4000, emissiveIntensity: 0.4, metalness: 0.5, roughness: 0.4 });
    var trim = new THREE.Mesh(new THREE.BoxGeometry(8.5, 0.15, 1.2), trimMat);
    markSolidShadow(trim);
    trim.position.y = 6.4; g.add(trim);
    return g;
  }

  function towerColumn() {
    var g = new THREE.Group();
    var mat = new THREE.MeshStandardMaterial({ map: stoneTexture(), color: 0x6a5a45, roughness: 0.9 });
    var col = new THREE.Mesh(new THREE.CylinderGeometry(0.8, 1.0, 5, 10), mat);
    markSolidShadow(col);
    col.position.y = 2.5; g.add(col);
    var cap = new THREE.Mesh(new THREE.BoxGeometry(1.4, 0.4, 1.4), mat);
    markSolidShadow(cap);
    cap.position.y = 5.1; g.add(cap);
    var trimMat = new THREE.MeshStandardMaterial({ color: 0xc08a10, emissive: 0x4a3500, emissiveIntensity: 0.3, metalness: 0.5 });
    var band = new THREE.Mesh(new THREE.CylinderGeometry(0.85, 0.85, 0.2, 10), trimMat);
    markSolidShadow(band);
    band.position.y = 3.2; g.add(band);
    return g;
  }

  function hiveLandmark() {
    // Traditional rounded skep silhouette: broad stacked straw body, domed
    // crown, horizontal coils, and one unmistakable dark entrance facing the
    // approaching player. The former box/roof read as a honeycomb wall.
    var g = new THREE.Group();
    var gold = new THREE.MeshPhysicalMaterial({
      color: 0xe7a916, emissive: 0x4a2700, emissiveIntensity: 0.18,
      roughness: 0.62, metalness: 0.04, clearcoat: 0.18
    });
    var rope = new THREE.MeshStandardMaterial({
      color: 0xf4c348, roughness: 0.74, metalness: 0.02
    });
    var profile = [
      new THREE.Vector2(0.18, 0.0), new THREE.Vector2(3.45, 0.0),
      new THREE.Vector2(4.05, 0.55), new THREE.Vector2(4.35, 1.45),
      new THREE.Vector2(4.42, 2.55), new THREE.Vector2(4.28, 3.65),
      new THREE.Vector2(4.02, 4.75), new THREE.Vector2(3.62, 5.78),
      new THREE.Vector2(3.08, 6.72), new THREE.Vector2(2.35, 7.52),
      new THREE.Vector2(1.38, 8.14), new THREE.Vector2(0.22, 8.48)
    ];
    var body = new THREE.Mesh(new THREE.LatheGeometry(profile, 48), gold);
    markSolidShadow(body);
    body.userData.tag = 'rounded_beehive_body';
    g.add(body);

    // Raised straw coils preserve the iconic stacked skep construction at
    // phone scale without turning the face into a grid of honeycomb cells.
    [[0.72,3.96],[1.72,4.34],[2.78,4.38],[3.86,4.22],[4.94,3.92],[6.00,3.45],[7.00,2.82]].forEach(function (r) {
      var coil = new THREE.Mesh(new THREE.TorusGeometry(r[1], 0.115, 8, 56), rope);
      coil.rotation.x = Math.PI / 2;
      coil.position.y = r[0];
      g.add(coil);
    });

    // Draw the true-black doorway as the front-most hive feature so the yellow
    // straw body can never cover it at a shallow phone-camera angle.
    var entranceMat = new THREE.MeshBasicMaterial({ color: 0x000000, fog: false, depthTest: false, depthWrite: false });
    var entrance = new THREE.Mesh(new THREE.CircleGeometry(1, 32), entranceMat);
    entrance.scale.set(0.82, 1.12, 1);
    entrance.position.set(0, 1.72, 4.48);
    entrance.renderOrder = 20;
    entrance.userData.tag = 'beehive_entrance';
    g.add(entrance);
    var entranceRim = new THREE.Mesh(new THREE.TorusGeometry(1.0, 0.16, 10, 40), rope);
    entranceRim.scale.set(0.84, 1.14, 1);
    entranceRim.position.set(0, 1.72, 4.18);
    g.add(entranceRim);
    var landing = new THREE.Mesh(new THREE.BoxGeometry(2.35, 0.20, 1.15), rope);
    markSolidShadow(landing);
    landing.position.set(0, 0.72, 4.35);
    g.add(landing);

    var glowLight = new THREE.PointLight(0xffa52e, 1.25, 16);
    glowLight.position.set(0, 1.7, 5.0);
    g.add(glowLight);
    g.userData.landmarkIdentity = 'traditional_beehive_skep';
    return g;
  }

  function waterfall() {
    var g = new THREE.Group();
    var cliffMat = new THREE.MeshStandardMaterial({ map: stoneTexture(), color: 0x5a4a40, roughness: 0.95 });
    var cliff = new THREE.Mesh(new THREE.BoxGeometry(5, 3, 1.5), cliffMat);
    markSolidShadow(cliff);
    cliff.position.set(0, 1.5, 0); g.add(cliff);
    var waterMat = new THREE.MeshBasicMaterial({ color: 0x88ccee, transparent: true, opacity: 0.65, side: THREE.DoubleSide });
    for (var i = 0; i < 3; i++) {
      var w = new THREE.Mesh(new THREE.PlaneGeometry(3.5 - i*0.6, 9), waterMat.clone());
      markNoShadow(w);
      w.position.set(0, -2 - i*0.6, -0.3 - i*0.2);
      w.material.opacity = 0.55 - i*0.12;
      g.add(w);
    }
    var mist = new THREE.Mesh(new THREE.PlaneGeometry(6, 3),
      new THREE.MeshBasicMaterial({ map: glowTexture('rgba(200,235,255,0.4)', 128, 0.5), transparent: true, blending: THREE.AdditiveBlending, depthWrite: false }));
    markNoShadow(mist);
    mist.position.y = -6; mist.rotation.x = -Math.PI/2;
    g.add(mist);
    return g;
  }

  function torch() {
    var g = new THREE.Group();
    var poleMat = new THREE.MeshStandardMaterial({ map: stoneTexture(), color: 0x3a2a1f, roughness: 0.85 });
    var pole = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.12, 3.2, 8), poleMat);
    markSolidShadow(pole);
    pole.position.y = 1.6; g.add(pole);
    var bowl = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.18, 0.3, 10),
      new THREE.MeshStandardMaterial({ color: 0x6a4a2a, roughness: 0.8, metalness: 0.2 }));
    markSolidShadow(bowl);
    bowl.position.y = 3.25; g.add(bowl);
    var flameMat = new THREE.MeshBasicMaterial({ color: 0xff7722, transparent: true, opacity: 0.9 });
    var flame = new THREE.Mesh(new THREE.ConeGeometry(0.18, 0.5, 8), flameMat);
    markNoShadow(flame);
    flame.position.y = 3.5; g.add(flame);
    var glow = new THREE.Mesh(new THREE.PlaneGeometry(2.2, 2.2),
      new THREE.MeshBasicMaterial({ map: glowTexture('rgba(255,150,50,0.7)', 128, 0.4), transparent: true, blending: THREE.AdditiveBlending, depthWrite: false }));
    markNoShadow(glow);
    glow.position.y = 3.5; g.add(glow);
    var light = new THREE.PointLight(0xff8833, 0.9, 10);
    light.position.y = 3.5; g.add(light);
    g.userData.flame = flame;
    g.userData.glow = glow;
    return g;
  }

  var forestKit = null;
  function getForestKit() {
    if (forestKit) return forestKit;
    var bankTexture = mossTexture();
    bankTexture.repeat.set(4, 48);
    forestKit = {
      trunkGeo: new THREE.CylinderGeometry(0.34, 0.52, 4.2, 9),
      branchGeo: new THREE.CylinderGeometry(0.11, 0.20, 1.65, 7),
      roundedCrownGeo: new THREE.DodecahedronGeometry(1, 1),
      trunkMat: new THREE.MeshStandardMaterial({ color: 0x69472d, roughness: 0.96 }),
      birchMat: new THREE.MeshStandardMaterial({ color: 0xc8c2aa, roughness: 0.94 }),
      leafDark: new THREE.MeshStandardMaterial({ color: 0x245b31, roughness: 0.90 }),
      leafMid: new THREE.MeshStandardMaterial({ color: 0x39783a, roughness: 0.88 }),
      leafLight: new THREE.MeshStandardMaterial({ color: 0x5b8f42, roughness: 0.88 }),
      mushroomStemGeo: new THREE.CylinderGeometry(0.08, 0.12, 0.38, 7),
      mushroomCapGeo: new THREE.SphereGeometry(0.25, 8, 5),
      mushroomStemMat: new THREE.MeshStandardMaterial({ color: 0xd7c9aa, roughness: 0.95 }),
      mushroomCapMat: new THREE.MeshStandardMaterial({ color: 0x9a3d2a, roughness: 0.88 }),
      rockGeo: new THREE.DodecahedronGeometry(0.48, 0),
      rockMat: new THREE.MeshStandardMaterial({ color: 0x6e746c, roughness: 0.98 }),
      bankGeo: new THREE.BoxGeometry(8.0, 1.2, 400),
      bankMat: new THREE.MeshStandardMaterial({ map: bankTexture, color: 0x45613a, roughness: 0.98 })
    };
    return forestKit;
  }

  function vegetation(variant) {
    var kit = getForestKit();
    var roundedCrownGeo = kit.roundedCrownGeo;
    var g = new THREE.Group();
    variant = variant === 1 ? 1 : 0;
    g.userData.plantIdentity = 'forest_tree';
    g.userData.treeIdentity = variant ? 'forest_tree_birch' : 'forest_tree_oak';
    g.userData.groundY = 0;

    // Both variants are literal woodland trees: a complete trunk from the soil
    // to a rounded leafy crown. No bare stump, flower spike, paddle, or alien
    // silhouette is used.
    var trunk = new THREE.Mesh(kit.trunkGeo, variant ? kit.birchMat : kit.trunkMat);
    trunk.position.y = variant ? 2.52 : 2.10;
    if (variant) trunk.scale.set(0.64, 1.20, 0.64);
    markSolidShadow(trunk);
    g.add(trunk);

    if (!variant) {
      // Broad oak: two visible limbs supporting a low, wide crown.
      for (var b = -1; b <= 1; b += 2) {
        var branch = new THREE.Mesh(kit.branchGeo, kit.trunkMat);
        branch.position.set(b * 0.45, 3.45, 0);
        branch.rotation.z = -b * 0.64;
        markSolidShadow(branch);
        g.add(branch);
      }
      [[-1.05,4.65,0.10,1.35,kit.leafDark],[0.10,5.25,-0.10,1.55,kit.leafMid],[1.18,4.70,0.08,1.28,kit.leafLight]].forEach(function (c) {
        var crown = new THREE.Mesh(roundedCrownGeo, c[4]);
        crown.position.set(c[0], c[1], c[2]);
        crown.scale.set(c[3] * 1.12, c[3] * 0.88, c[3]);
        markSolidShadow(crown);
        g.add(crown);
      });
    } else {
      // Taller light-barked woodland tree: visible limbs and a narrow crown.
      for (var bb = -1; bb <= 1; bb += 2) {
        var birchBranch = new THREE.Mesh(kit.branchGeo, kit.birchMat);
        birchBranch.position.set(bb * 0.34, 4.18, 0);
        birchBranch.rotation.z = -bb * 0.54;
        markSolidShadow(birchBranch);
        g.add(birchBranch);
      }
      [[-0.62,5.35,0.05,1.00,kit.leafDark],[0.55,5.48,-0.08,1.08,kit.leafMid],[-0.04,6.35,0.02,1.10,kit.leafLight]].forEach(function (c) {
        var crown = new THREE.Mesh(roundedCrownGeo, c[4]);
        crown.position.set(c[0], c[1], c[2]);
        crown.scale.set(c[3] * 0.90, c[3] * 1.12, c[3] * 0.92);
        markSolidShadow(crown);
        g.add(crown);
      });
    }
    return g;
  }

  function forestBank() {
    var kit = getForestKit();
    var bank = new THREE.Mesh(kit.bankGeo, kit.bankMat);
    bank.position.y = -0.60; // top face is exactly y=0
    bank.receiveShadow = true;
    bank.userData.forestGround = true;
    bank.userData.groundTop = 0;
    return bank;
  }

  function forestDetail(kind) {
    var kit = getForestKit();
    var g = new THREE.Group();
    g.userData.groundY = 0;
    if (kind === 'mushroom') {
      var mushroomStem = new THREE.Mesh(kit.mushroomStemGeo, kit.mushroomStemMat);
      mushroomStem.position.y = 0.19;
      markSolidShadow(mushroomStem);
      g.add(mushroomStem);
      var mushroomCap = new THREE.Mesh(kit.mushroomCapGeo, kit.mushroomCapMat);
      mushroomCap.scale.set(1.0, 0.46, 1.0);
      mushroomCap.position.y = 0.43;
      markSolidShadow(mushroomCap);
      g.add(mushroomCap);
      g.userData.detailIdentity = 'forest_mushroom';
    } else {
      var rock = new THREE.Mesh(kit.rockGeo, kit.rockMat);
      rock.scale.set(1.0, 0.58, 0.78);
      rock.position.y = 0.27;
      rock.rotation.set(0.08, 0.42, -0.06);
      markSolidShadow(rock);
      g.add(rock);
      g.userData.detailIdentity = 'forest_rock';
    }
    return g;
  }

  /* ---------- obstacles (authored, setting-specific) ---------- */
  function obstaclePit() {
    // Curb-to-curb Mario-style chasm. A stencil mask removes the continuous
    // bridge floor, curbs, and lane seams before they render; recessed geometry
    // below road level supplies the actual void and cliff depth.
    var g = new THREE.Group();

    var maskMat = new THREE.MeshBasicMaterial({
      colorWrite: false, depthWrite: false, depthTest: false,
      side: THREE.DoubleSide, stencilWrite: true, stencilRef: 1,
      stencilFunc: THREE.AlwaysStencilFunc,
      stencilFail: THREE.KeepStencilOp,
      stencilZFail: THREE.KeepStencilOp,
      stencilZPass: THREE.ReplaceStencilOp
    });
    var mask = new THREE.Mesh(new THREE.PlaneGeometry(9.0, 10.0), maskMat);
    mask.rotation.x = -Math.PI / 2;
    mask.position.y = 0.03;
    mask.renderOrder = -20;
    mask.userData.tag = 'pit_stencil_mask';
    markNoShadow(mask);
    g.add(mask);

    // True-black abyss with only a trace of warm tone on the recessed walls.
    // Keep the authored lips bright so jump timing remains readable on phones.
    var voidMat = new THREE.MeshBasicMaterial({ color: 0x000000, fog: false });
    var faceMat = new THREE.MeshBasicMaterial({ color: 0x070203, fog: false });
    var nearEdgeMat = new THREE.MeshBasicMaterial({ color: 0xe07824, fog: false });
    var farEdgeMat = new THREE.MeshBasicMaterial({ color: 0xffc45a, fog: false });
    var farLandingLineMat = new THREE.MeshBasicMaterial({ color: 0xfff2a6, fog: false });

    // The visible floor is well below the road. The Bee can visibly descend
    // through the stencil opening rather than landing on a painted black patch.
    var surface = new THREE.Mesh(new THREE.PlaneGeometry(9.0, 10.0), voidMat);
    surface.rotation.x = -Math.PI / 2;
    surface.position.y = -1.58;
    surface.userData.tag = 'pit_surface';
    markNoShadow(surface);
    g.add(surface);

    for (var side = -1; side <= 1; side += 2) {
      var isTakeoff = side > 0;
      var edge = new THREE.Mesh(new THREE.BoxGeometry(9.0,
        isTakeoff ? 0.18 : 0.16, isTakeoff ? 0.46 : 0.42),
        isTakeoff ? nearEdgeMat : farEdgeMat);
      edge.position.set(0, isTakeoff ? 0.10 : 0.105, side * 5.02);
      edge.userData.tag = isTakeoff ? 'pit_near_edge' : 'pit_far_edge';
      markNoShadow(edge);
      g.add(edge);

      var cliff = new THREE.Mesh(new THREE.BoxGeometry(9.0, 1.58, 0.22), faceMat);
      cliff.position.set(0, -0.72, side * 4.90);
      cliff.userData.tag = isTakeoff ? 'pit_near_wall' : 'pit_far_wall';
      markNoShadow(cliff);
      g.add(cliff);

      // The landing side is a single straight, high-contrast boundary. Keep
      // decorative broken chips on the takeoff side only, where they cannot
      // obscure the point the player must clear and land beyond.
      if (!isTakeoff) {
        var landingLine = new THREE.Mesh(
          new THREE.BoxGeometry(9.0, 0.055, 0.14), farLandingLineMat);
        landingLine.position.set(0, 0.19, side * 5.24);
        landingLine.userData.tag = 'pit_far_landing_line';
        markNoShadow(landingLine);
        g.add(landingLine);
        continue;
      }

      for (var i = 0; i < 7; i++) {
        var chip = new THREE.Mesh(new THREE.BoxGeometry(1.0 + (i % 3) * 0.11,
          isTakeoff ? 0.12 : 0.07, 0.48 + (i % 2) * 0.16),
          isTakeoff ? nearEdgeMat : farEdgeMat);
        chip.position.set(-3.75 + i * 1.25, isTakeoff ? 0.16 : 0.115,
          side * (4.86 + ((i * 7) % 3) * 0.11));
        chip.rotation.y = side * (i - 3) * 0.025;
        chip.userData.tag = 'pit_broken_edge';
        markNoShadow(chip);
        g.add(chip);
      }
    }
    for (var wallSide = -1; wallSide <= 1; wallSide += 2) {
      var sideWall = new THREE.Mesh(new THREE.BoxGeometry(0.24, 1.58, 9.7), faceMat);
      sideWall.position.set(wallSide * 4.38, -0.72, 0);
      sideWall.userData.tag = 'pit_side_wall';
      markNoShadow(sideWall);
      g.add(sideWall);
    }
    g.userData.obstacleIdentity = 'full_width_chasm';
    return g;
  }

  function obstacleLow() {
    // Stinger Bar — a clearly mechanical jump obstacle. Honeycomb and the
    // canonical hive remain decorative/chase art and are never collidable.
    var g = new THREE.Group();
    var dark = new THREE.MeshStandardMaterial({ color: 0x3b2b1c, roughness: 0.7, metalness: 0.28 });
    var gold = new THREE.MeshStandardMaterial({ color: 0xe5a91d, emissive: 0x5b3600, emissiveIntensity: 0.38, roughness: 0.42, metalness: 0.5 });
    var bar = new THREE.Mesh(new THREE.BoxGeometry(1.75, 0.24, 0.34), dark);
    bar.position.y = 0.82;
    g.add(bar);
    for (var i = -2; i <= 2; i++) {
      var spike = new THREE.Mesh(new THREE.ConeGeometry(0.14, 0.58, 6), gold);
      spike.position.set(i * 0.38, 1.20, 0);
      g.add(spike);
    }
    // Two short legs and broad feet make the jump bar visibly road-mounted;
    // it must not read as a random prop hovering above the track.
    for (var s = -1; s <= 1; s += 2) {
      var support = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.72, 0.30), dark);
      support.position.set(s * 0.72, 0.36, 0);
      support.userData.tag = 'ground_support';
      g.add(support);
      var foot = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.10, 0.48), gold);
      foot.position.set(s * 0.72, 0.05, 0);
      foot.userData.tag = 'ground_support';
      g.add(foot);
    }
    g.userData.obstacleIdentity = 'stinger_bar';
    return g;
  }

  function obstacleHigh() {
    // Suspended stinger gate — a stable, physical slide-under obstacle. Side
    // uprights sit outside the lane and the lowest spike tips match the core's
    // HIGH_CLEARANCE, so the picture and collision window agree.
    var g = new THREE.Group();
    var wood = new THREE.MeshStandardMaterial({ color: 0x39291b, roughness: 0.78, metalness: 0.18 });
    var gold = new THREE.MeshStandardMaterial({ color: 0xe5a91d, emissive: 0x553000, emissiveIntensity: 0.32, roughness: 0.40, metalness: 0.52 });
    for (var side = -1; side <= 1; side += 2) {
      var post = new THREE.Mesh(new THREE.BoxGeometry(0.22, 2.65, 0.38), wood);
      post.position.set(side * 1.18, 1.325, 0);
      g.add(post);
      var foot = new THREE.Mesh(new THREE.BoxGeometry(0.52, 0.12, 0.62), gold);
      foot.position.set(side * 1.18, 0.06, 0);
      g.add(foot);
    }
    var beam = new THREE.Mesh(new THREE.BoxGeometry(2.58, 0.28, 0.44), wood);
    beam.position.y = 2.52;
    g.add(beam);
    for (var i = -2; i <= 2; i++) {
      var tip = new THREE.Mesh(new THREE.ConeGeometry(0.13, 1.02, 7), gold);
      tip.rotation.z = Math.PI;
      tip.position.set(i * 0.46, 1.76, 0);
      g.add(tip);
    }
    g.userData.obstacleIdentity = 'overhead_stinger_gate';
    g.userData.clearance = 1.25;
    return g;
  }

  function obstacleBlock() {
    // Canonical: Razor Wasp — must SWITCH
    return buildEnemySprite('assets/characters/razor-wasp.png', 2.6, 2.6, 'razor_wasp');
  }

  function obstacleDouble() {
    // Canonical: Brute Hornet (named wasp variant) — must SWITCH
    return buildEnemySprite('assets/characters/brute-hornet.png', 3.0, 3.0, 'brute_hornet');
  }

  function obstaclePepe() {
    // Canonical: Pepe — must SWITCH
    return buildEnemySprite('assets/characters/evil-frog-front.png', 2.4, 2.6, 'pepe');
  }

  function obstacleBamboo() {
    // User-supplied four-pose BAMBOO ape. The renderer switches these planes
    // discretely across patrol, windup, strike, and recovery.
    return buildAnimatedEnemySprite([
      'assets/characters/bamboo-ape/frame-1.png',
      'assets/characters/bamboo-ape/frame-2.png',
      'assets/characters/bamboo-ape/frame-3.png',
      'assets/characters/bamboo-ape/frame-4.png'
    ], 3.4, 2.9, 'bamboo_ape');
  }

  var X1X_TRAIL_COUNT = 3;
  function obstacleX1X() {
    // Exact user-supplied four-pose neon robot. All effect meshes are created
    // once with the actor and toggled by render.js; no particle allocation.
    var g = buildAnimatedEnemySprite([
      'assets/characters/x1x-elite/frame-1.png',
      'assets/characters/x1x-elite/frame-2.png',
      'assets/characters/x1x-elite/frame-3.png',
      'assets/characters/x1x-elite/frame-4.png'
    ], 3.55, 3.55, 'x1x_elite');
    var frames = g.userData.spriteFrames;
    var glow = new THREE.Mesh(new THREE.PlaneGeometry(4.5, 4.5),
      new THREE.MeshBasicMaterial({
        map: glowTexture('rgba(36,184,255,0.72)', 128, 0.48),
        color: 0x46c8ff, transparent: true, opacity: 0.34,
        blending: THREE.AdditiveBlending, depthWrite: false,
        side: THREE.DoubleSide
      }));
    glow.position.z = -0.08;
    glow.visible = false;
    glow.userData.noShadow = true;
    g.add(glow);
    g.userData.x1xGlow = glow;
    var trail = [];
    for (var i = 0; i < X1X_TRAIL_COUNT; i++) {
      var echo = new THREE.Mesh(frames[0].geometry,
        new THREE.MeshBasicMaterial({
          map: frames[0].material.map, color: 0x55d8ff,
          transparent: true, opacity: 0.16 / (i + 1),
          blending: THREE.AdditiveBlending, depthWrite: false,
          side: THREE.DoubleSide
        }));
      echo.visible = false;
      echo.userData.noShadow = true;
      echo.userData.x1xTrail = true;
      g.add(echo);
      trail.push(echo);
    }
    g.userData.x1xTrail = trail;
    return g;
  }

  function obstacleMolt(variant) {
    // Exact user-supplied red axe / blue trident Moltling families. Both use
    // guard, sweep, strike, and powered recovery on one shared baseline.
    variant = variant === 'red-axe' ? 'red-axe' : 'blue-trident';
    var red = [
      'assets/characters/moltlings/red-axe/frame-1.png',
      'assets/characters/moltlings/red-axe/frame-2.png',
      'assets/characters/moltlings/red-axe/frame-3.png',
      'assets/characters/moltlings/red-axe/frame-4.png'
    ];
    var blue = [
      'assets/characters/moltlings/blue-trident/frame-1.png',
      'assets/characters/moltlings/blue-trident/frame-2.png',
      'assets/characters/moltlings/blue-trident/frame-3.png',
      'assets/characters/moltlings/blue-trident/frame-4.png'
    ];
    return buildAnimatedEnemySprite(variant === 'red-axe' ? red : blue,
      3.2, 3.2, 'moltling_' + variant);
  }

  /* ---------- collectibles ---------- */
  var jarLabelCache = Object.create(null);
  function jarLabelTexture(text, fill, ink) {
    var key = text + '|' + fill + '|' + ink;
    if (jarLabelCache[key]) return jarLabelCache[key];
    var c = document.createElement('canvas'); c.width = 256; c.height = 112;
    var ctx = c.getContext('2d');
    ctx.fillStyle = fill; ctx.beginPath(); ctx.roundRect(5, 5, 246, 102, 24); ctx.fill();
    ctx.strokeStyle = '#ffe6a2'; ctx.lineWidth = 7; ctx.stroke();
    ctx.fillStyle = ink; ctx.font = '900 64px system-ui, sans-serif';
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText(text, 128, 58);
    var texture = new THREE.CanvasTexture(c);
    texture.colorSpace = THREE.SRGBColorSpace;
    jarLabelCache[key] = texture;
    return texture;
  }

  function buildHoneyJar(label, multiplier) {
    // HB1's recognizable profile: broad glass body, narrower shoulders/neck,
    // visible honey fill and a dark lid. The label stays camera-facing while
    // the round glass still catches the world lighting.
    var g = new THREE.Group();
    var glass = new THREE.MeshPhysicalMaterial({
      color: 0xdaefff, transparent: true, opacity: 0.34,
      roughness: 0.06, metalness: 0.02, clearcoat: 1,
      transmission: 0.30, thickness: 0.20, depthWrite: false
    });
    var honey = new THREE.MeshPhysicalMaterial({
      color: 0xffa90d, emissive: 0x7c3400, emissiveIntensity: 0.46,
      transparent: true, opacity: 0.92, roughness: 0.16, clearcoat: 0.86
    });
    var profile = [
      new THREE.Vector2(0.28, -0.50), new THREE.Vector2(0.43, -0.46),
      new THREE.Vector2(0.52, -0.29), new THREE.Vector2(0.53, 0.12),
      new THREE.Vector2(0.46, 0.30), new THREE.Vector2(0.32, 0.38)
    ];
    var fillProfile = [
      new THREE.Vector2(0.25, -0.43), new THREE.Vector2(0.39, -0.39),
      new THREE.Vector2(0.46, -0.24), new THREE.Vector2(0.46, 0.11),
      new THREE.Vector2(0.40, 0.22)
    ];
    var fill = new THREE.Mesh(new THREE.LatheGeometry(fillProfile, 24), honey);
    var body = new THREE.Mesh(new THREE.LatheGeometry(profile, 28), glass);
    var neck = new THREE.Mesh(new THREE.CylinderGeometry(0.30, 0.34, 0.16, 22), glass);
    neck.position.y = 0.43;
    var lidMat = new THREE.MeshStandardMaterial({
      color: multiplier ? 0x4d2c85 : 0x6d4623, roughness: 0.50, metalness: 0.24
    });
    var lid = new THREE.Mesh(new THREE.CylinderGeometry(0.38, 0.38, 0.13, 22), lidMat);
    lid.position.y = 0.54;
    var honeyLine = new THREE.Mesh(new THREE.CylinderGeometry(0.40, 0.40, 0.055, 24), honey);
    honeyLine.position.y = 0.25;
    var labelPlane = new THREE.Mesh(new THREE.PlaneGeometry(0.72, 0.32),
      new THREE.MeshBasicMaterial({
        map: jarLabelTexture(label, multiplier ? '#4b1f72' : '#4a1e05', '#fff4cf'),
        transparent: true, alphaTest: 0.03, depthWrite: false
      }));
    labelPlane.position.set(0, -0.05, 0.535);
    labelPlane.userData.jarLabel = label;
    g.add(fill, body, neck, lid, honeyLine, labelPlane);

    var halo = new THREE.Mesh(new THREE.TorusGeometry(multiplier ? 0.68 : 0.60, 0.045, 8, 30),
      new THREE.MeshBasicMaterial({
        color: multiplier ? 0xbb73ff : 0xffc94a, transparent: true,
        opacity: multiplier ? 0.90 : 0.60, blending: THREE.AdditiveBlending,
        depthWrite: false
      }));
    halo.rotation.x = Math.PI / 2; halo.position.y = -0.52; g.add(halo);
    if (multiplier) {
      var upperRing = halo.clone(); upperRing.scale.setScalar(0.82); upperRing.position.y = 0.42;
      g.add(upperRing); g.scale.setScalar(1.30);
    } else {
      g.scale.setScalar(1.14);
    }
    g.userData.isJar = true;
    g.userData.jarLabel = labelPlane;
    return g;
  }

  function x1xJar() {
    var g = buildHoneyJar('X1X', false);
    g.userData.collectibleIdentity = 'x1x_honey_jar';
    return g;
  }

  function honeyJar() {
    var g = buildHoneyJar('2×', true);
    g.userData.collectibleIdentity = 'multiplier_honey_jar';
    g.userData.multiplierJar = true;
    return g;
  }

  /* ---------- canonical sprite-based characters ---------- */
  var texLoader = new THREE.TextureLoader();
  var textureCache = Object.create(null);

  function loadTex(path) {
    if (textureCache[path]) return textureCache[path];
    var t = texLoader.load(path);
    t.colorSpace = THREE.NoColorSpace;
    textureCache[path] = t;
    return t;
  }

  function spritePlane(tex, w, h, opts) {
    opts = opts || {};
    var mat = new THREE.MeshBasicMaterial({
      map: tex, transparent: true, alphaTest: 0.025,
      side: opts.doubleSide ? THREE.DoubleSide : THREE.FrontSide,
      depthWrite: false
    });
    var m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), mat);
    m.userData.isSprite = true;
    // Transparent billboards cast their rectangular plane into Three.js'
    // shadow map. Characters use a separate soft contact shadow instead.
    m.userData.noShadow = true;
    if (opts.tag) m.userData.spriteTag = opts.tag;
    return m;
  }

  function healthHeart() {
    var tex = loadTex('assets/collectibles/health-heart.png');
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.magFilter = THREE.NearestFilter;
    var g = new THREE.Group();
    var heart = spritePlane(tex, 1.72, 1.60, {
      tag: 'health_heart', doubleSide: true
    });
    g.add(heart);
    g.userData.isSprite = true;
    g.userData.collectibleIdentity = 'health_heart';
    return g;
  }

  function powerStar() {
    var tex = loadTex('assets/collectibles/power-star.png');
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.magFilter = THREE.NearestFilter;
    var g = new THREE.Group();
    g.add(spritePlane(tex, 1.65, 1.56, {
      tag: 'power_star', doubleSide: true
    }));
    g.userData.isSprite = true;
    g.userData.collectibleIdentity = 'power_star';
    return g;
  }

  function shieldDrop() {
    var tex = loadTex('assets/collectibles/shield-drop.png');
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.magFilter = THREE.NearestFilter;
    var g = new THREE.Group();
    g.add(spritePlane(tex, 1.34, 1.72, {
      tag: 'shield_drop', doubleSide: true
    }));
    g.userData.isSprite = true;
    g.userData.collectibleIdentity = 'shield_drop';
    return g;
  }

  /* ---------- canonical Honeybound bee (rear-view chase rig) ---------- */
  /* Physical playtest correction (definitive, supersedes earlier inference):
     in a chase-camera forward-runner the bee must FACE AWAY from the camera,
     down the route. The canonical back-view PNG (honeybound-bee-back.png) is
     the verified rear source and is the primary body during ordinary play.
     Lane 0 (left) shows the left side view, lane 2 (right) the right side view.
     The front portrait is never the player body during ordinary play; it is
     reserved for the post-run turnaround and hive-door parking sequence.
     The four canonical wings are painted INTO each source sprite; the old
     procedural translucent wing planes (the "white blocks on the head") are
     gone. The 4-wing identity compliance is now satisfied by the canonical
     sprites themselves (see tests/assets.test.js, which verifies the sprite
     assets + the four wing glyphs they contain). */
  function buildBee() {
    var g = new THREE.Group();
    var backTex  = loadTex('assets/characters/honeybound-bee-back.png');
    var sideTex  = loadTex('assets/characters/honeybound-bee-side.png');
    var rightTex = loadTex('assets/characters/honeybound-bee-right.png');
    var frontTex = loadTex('assets/characters/honeybound-bee.png');

    // main billboard: back view is primary; only one view visible at a time
    var beeW = 2.6, beeH = 2.6;
    var planeBack  = spritePlane(backTex,  beeW, beeH, { tag: 'bee_back' });
    var planeSide  = spritePlane(sideTex,  beeW, beeH, { tag: 'bee_side' });
    var planeRight = spritePlane(rightTex, beeW, beeH, { tag: 'bee_right' });
    var planeFront = spritePlane(frontTex, beeW, beeH, { tag: 'bee_front' });
    planeFront.visible = false;
    g.add(planeBack, planeSide, planeRight, planeFront);
    g.userData.beeViews = { back: planeBack, side: planeSide, right: planeRight, front: planeFront };

    // No procedural wing planes: the canonical sprites carry all 4 wings.
    // Kept as an empty array so render.js' wing-flap loop stays a safe no-op.
    g.userData.wings = [];

    // shadow
    var shadow = new THREE.Mesh(
      new THREE.PlaneGeometry(1.4, 1.4),
      new THREE.MeshBasicMaterial({
        map: glowTexture('rgba(0,0,0,0.55)', 64, 0.8),
        transparent: true, depthWrite: false
      })
    );
    shadow.rotation.x = -Math.PI / 2;
    shadow.position.y = 0.02;
    shadow.userData.noShadow = true;
    g.add(shadow);
    g.userData.shadow = shadow;

    return g;
  }

  /* ---------- canonical enemy sprites (billboard portraits) ---------- */
  function buildEnemySprite(texPath, w, h, tag) {
    var tex = loadTex(texPath);
    var g = new THREE.Group();
    var m = spritePlane(tex, w, h, { tag: tag, doubleSide: true });
    g.add(m);
    var c = document.createElement('canvas'); c.width = c.height = 128;
    var ctx = c.getContext('2d');
    ctx.strokeStyle = 'rgba(255,82,28,0.95)'; ctx.lineWidth = 7;
    ctx.beginPath(); ctx.arc(64, 64, 48, 0, Math.PI * 2); ctx.stroke();
    ctx.strokeStyle = 'rgba(255,210,72,0.88)'; ctx.lineWidth = 3;
    ctx.beginPath(); ctx.arc(64, 64, 37, 0, Math.PI * 2); ctx.stroke();
    var markerTex = new THREE.CanvasTexture(c);
    var marker = new THREE.Mesh(new THREE.PlaneGeometry(w * 1.28, h * 1.28),
      new THREE.MeshBasicMaterial({ map: markerTex, transparent: true,
        blending: THREE.AdditiveBlending, depthWrite: false,
        side: THREE.DoubleSide, opacity: 0.78 }));
    marker.position.z = -0.03;
    marker.visible = false;
    marker.userData.tag = 'enemy_marker';
    marker.userData.noShadow = true;
    g.add(marker);
    g.userData.isSprite = true;
    g.userData.spriteTag = tag;
    g.userData.marker = marker;
    // One cheap body-shaped contact shadow: reuse the already-loaded character
    // alpha as a flattened black silhouette. No extra texture or light.
    var shadow = new THREE.Mesh(
      new THREE.PlaneGeometry(w * 0.95, h * 0.38),
      new THREE.MeshBasicMaterial({
        map: tex, color: 0x000000, opacity: 0.30, alphaTest: 0.025,
        transparent: true, depthWrite: false, side: THREE.DoubleSide
      }));
    shadow.rotation.x = -Math.PI / 2;
    shadow.position.y = 0; // render.js pins this to road height each frame
    shadow.userData.isContactShadow = true;
    shadow.userData.noShadow = true;
    g.add(shadow);
    g.userData.contactShadow = shadow;
    return g;
  }

  function buildAnimatedEnemySprite(texPaths, w, h, tag) {
    var g = buildEnemySprite(texPaths[0], w, h, tag);
    var frames = [g.children[0]];
    for (var i = 1; i < texPaths.length; i++) {
      var frame = spritePlane(loadTex(texPaths[i]), w, h,
        { tag: tag + '_frame_' + (i + 1), doubleSide: true });
      frame.visible = false;
      g.add(frame);
      frames.push(frame);
    }
    g.userData.spriteFrames = frames;
    g.userData.activeSpriteFrame = 0;
    return g;
  }

  function makeParticle(color) {
    return new THREE.Mesh(
      new THREE.BoxGeometry(0.1, 0.1, 0.1),
      new THREE.MeshBasicMaterial({ color: color, transparent: true, opacity: 1 })
    );
  }

  /* ---------- canonical Hive Swarm pursuit entity ---------- */
  /* HB1-inspired Hive Swarm: rotating groups of hornets/drones trail the
     player. The swarm is built only from the canonical active enemy sprites
     (razor-wasp, brute-hornet, stinger-ace). Hive/honeycomb artwork is scenery,
     never a pursuer body or collision threat. */
  function buildSwarm() {
    var g = new THREE.Group();
    // HB1 opening chase contract: six substantial pursuers in a staggered
    // formation. Each unit keeps an immutable formation pose and its own phase
    // so the renderer can bob, feint, track, and lunge it independently.
    var waspKinds = [
      'assets/characters/razor-wasp.png',
      'assets/characters/brute-hornet.png',
      'assets/characters/stinger-ace.png'
    ];
    var count = 6;
    var waspList = [];
    for (var i = 0; i < count; i++) {
      var tex = loadTex(waspKinds[i % waspKinds.length]);
      var size = i % 2 ? 1.08 : 1.16;
      var m = spritePlane(tex, size, size, { tag: 'swarm_wasp', doubleSide: true });
      var baseX = (i - (count - 1) / 2) * 0.86;
      var baseY = (i % 2 - 0.5) * 0.58;
      var baseZ = (i % 3) * 0.24;
      m.position.set(baseX, baseY, baseZ);
      g.add(m);
      waspList.push({
        mesh: m,
        chaseBaseX: baseX,
        chaseBaseY: baseY,
        chaseBaseZ: baseZ,
        phase: i * 1.37
      });
    }
    g.userData.wasps = waspList;
    g.userData.isHiveSwarm = true;
    return g;
  }

  root.HONEYB_ASSETS = {
    glowTexture: glowTexture,
    stoneTexture: stoneTexture,
    dirtTexture: dirtTexture,
    groundTextureForZone: groundTextureForZone,
    mossTexture: mossTexture,
    waterTexture: waterTexture,
    furTexture: furTexture,
    skydome: skydome,
    firstZoneBackdrop: firstZoneBackdrop,
    templeSegment: templeSegment,
    gateArch: gateArch,
    bannerTextureFor: bannerTextureFor,
    towerColumn: towerColumn,
    hiveLandmark: hiveLandmark,
    waterfall: waterfall,
    torch: torch,
    vegetation: vegetation,
    forestBank: forestBank,
    forestDetail: forestDetail,
    obstacleLow: obstacleLow,
    obstacleHigh: obstacleHigh,
    obstaclePit: obstaclePit,
    obstacleBlock: obstacleBlock,
    obstacleDouble: obstacleDouble,
    obstaclePepe: obstaclePepe,
    obstacleBamboo: obstacleBamboo,
    obstacleX1X: obstacleX1X,
    obstacleMolt: obstacleMolt,
    obstacleFor: function (kind, variant) {
      if (kind === 'pit') return obstaclePit();
      if (kind === 'low') return obstacleLow();
      if (kind === 'high') return obstacleHigh();
      if (kind === 'double') return obstacleDouble();
      if (kind === 'pepe') return obstaclePepe();
      if (kind === 'bamboo') return obstacleBamboo();
      if (kind === 'x1x') return obstacleX1X();
      if (kind === 'molt') return obstacleMolt(variant);
      return obstacleBlock();
    },
    pkFor: function (kind) {
      if (kind === 'health') return healthHeart();
      if (kind === 'star') return powerStar();
      if (kind === 'shield') return shieldDrop();
      return kind === 'honey' ? honeyJar() : x1xJar();
    },
    buildEnemySprite: buildEnemySprite,
    buildAnimatedEnemySprite: buildAnimatedEnemySprite,
    x1xJar: x1xJar,
    honeyJar: honeyJar,
    healthHeart: healthHeart,
    powerStar: powerStar,
    shieldDrop: shieldDrop,
    buildBee: buildBee,
    makeParticle: makeParticle,
    buildSwarm: buildSwarm,
  // 4-wing canonical contract: the four wing identities are painted into the
  // canonical bee source sprites (back/side/right views). No procedural
  // wing planes remain. The buildBee group keeps a userData.wings array
  // (empty — sprites carry the wings) for renderer compatibility.
  wings: [ 'wing_front_l', 'wing_front_r', 'wing_back_l', 'wing_back_r' ]
  };
})(typeof self !== 'undefined' ? self : this);
