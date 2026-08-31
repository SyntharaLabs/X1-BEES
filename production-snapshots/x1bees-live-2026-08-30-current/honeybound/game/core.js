/* HONEYBOUND 2.0 — deterministic simulation core (no DOM, no THREE).
   Lane-space constants; renderer maps lanes to world X.
   Adapted from the proven Aetherfall runner core, renamed for Honeybound. */
(function (root) {
  'use strict';

  var TAU = Math.PI * 2;

  var LANE_DEBOUNCE = 0.12;
  var L = {
    LANES: 3,
    LANE_WIDTH: 2,
    LANE_DEBOUNCE: LANE_DEBOUNCE,
    LANE_SWITCH_DUR: 0.14,
    LANE_BUFFER_DUR: 0.20,
    SWARM_START_DIST: 18,
    SWARM_LAUNCH_START_DIST: 2.2,
    SWARM_LAUNCH_DUR: 2.4,
    SWARM_MIN_DIST: 0,
    SWARM_MAX_DIST: 28,
    SWARM_REENTER_DIST: 15.5,
    SWARM_EXIT_DIST: 17.5,
    SWARM_CATCH_DIST: 1.15,
    SWARM_RESET_DIST: 8.5,
    SWARM_CATCH_INVULN: 2,
    SWARM_CATCH_STAGGER: 1.15,
    SWARM_CATCH_SCORE_PENALTY: 300,
    // HB1 port (Slice 2): the wider authoritative band the renderer maps to.
    // 3.0 = swarm close behind the Bee; 5.0 = visibly separated while still
    // safely between the Bee and the chase camera (desktop z=10.5; phone
    // z=13.4). The core simulates that economy across [0, 28], including
    // HB1's catch boundary at 1.15, while the renderer compresses it into a
    // readable camera-safe trail.
    SWARM_TRAIL_MIN: 2.6,
    SWARM_TRAIL_MAX: 5.2,
    SWARM_SCALE_MIN: 0.48,
    SWARM_SCALE_MAX: 0.82,
    SWARM_CHASE_RATE: 23,
    RUN_SPEED: 24,
    ACCEL: 0.6,
    SPEED_MAX: 56,
    SPEED_FLOOR: 22,
    JUMP_DUR: 0.62,
    JUMP_H: 2.6,
    SLIDE_DUR: 0.6,
    LANE_SWITCH_DUR: 0.14,
    JUMP_BUFFER: 0.22,
    JUMP_CANCEL_MAX: 0.22,
    BOOST_MULTIPLIER: 1.55,
    BOOST_DRAIN_RATE: 34,
    BOOST_REGEN_RATE: 12,
    BOOST_MAX: 100,
    PICKUP_R: 1.15,
    JUMP_TOL: 0.25,
    SLIDE_TOL: 0.3,
    MIN_CLEAR_DIST: 32,
    DOUBLE_OBST_MIN_GAP: 56,
    // Felix 2.0: per-action clear-time guarantee. The time gap between two
    // consecutive obstacle rows must be long enough to *finish* the previous
    // row's required action before the next row's danger zone arrives.
    //   base            ~0.60s  (reaction + a short jump's airborne phase)
    //   afterSlide      ~0.92s  (a slide lasts SLIDE_DUR 0.6s; add buffer so
    //                            you are flat on the ground before the next
    //                            row — so a duck is ALWAYS clearable before a
    //                            jump/wall behind it. No HIGH→LOW trap.)
    GAP_TIME_BASE: 0.60,
    GAP_TIME_AFTER_SLIDE: 0.92,
    MAX_SPEED_FOR_GAP: 56,
    SEG_LEN: 96,
    MAX_SEGMENTS: 4,
    MAX_OBST_PER_ROW: 2,
    MAX_CONSEC_FULL: 0,
    MAX_WIDE_ROWS: 2,
    MAX_PICKUPS: 48,
    MAX_ACTIVE_OBST: 24,
    MAX_PARTICLES: 60,
    DEATH_PAUSE: 0.4,
    MAX_LIVES: 5,
    HEALTH_ROW_MIN: 1,
    HEALTH_ROW_MAX: 4,
    HEALTH_ROW_SPACING: 2.6,
    HEALTH_ROW_AHEAD: 36,
    HEALTH_ROW_FIRST_MIN: 140,
    HEALTH_ROW_FIRST_MAX: 260,
    HEALTH_ROW_MIN_GAP: 190,
    HEALTH_ROW_MAX_GAP: 310,
    HEALTH_ROW_HAZARD_CLEAR: 8,
    SPECIAL_DROP_AHEAD: 36,
    SPECIAL_DROP_HAZARD_CLEAR: 8,
    SUPPORT_FIRST_Z: 120,
    SUPPORT_LAST_Z: 820,
    SUPPORT_SPAWN_AHEAD: 120,
    // A delayed support schedule must be replanned this far in front of the
    // Bee. Never materialize a heart/power-up at or behind the player.
    SUPPORT_MIN_LEAD: 36,
    FINAL_HEART_Z: 970,
    STAR_DURATION: 15,
    SHIELD_DURATION: 30,
    HIT_INVULN: 1.6,
    HIT_STAGGER: 0.42,
    HIT_SPEED_DROP: 0.55,
    HIT_RECOVER_RATE: 2.6,
    SPAWN_AHEAD: 144,
    LEVEL1_GOAL: 1000,
    // Authoritative Level 1 delivery contract. The route offers 25 more
    // ordinary X1X honey jars than the player must deliver, so a few misses
    // never make the level mathematically unwinnable.
    LEVEL_HONEY_REQUIRED: 100,
    LEVEL_HONEY_OFFERED: 125,
    FINAL_RUNWAY: 110,
    X1X_ELITE_MIN_DIST: 300,
    X1X_BASE_Y: 1.58,
    // 3.55-unit plane × (470px opaque baseline - centre) / 512px.
    X1X_OPAQUE_HALF_HEIGHT: 1.484,
    BAMBOO_BASE_Y: 1.46,
    // 2.9-unit plane × (340px opaque baseline - centre) / 350px.
    BAMBOO_OPAQUE_HALF_HEIGHT: 1.367,
    PEPE_BASE_Y: 1.37,
    PEPE_OPAQUE_HALF_HEIGHT: 1.147,
    MOLT_BASE_Y: 1.43,
    // Shared 512px canvas, 470px opaque baseline, 3.2-unit runtime plane.
    MOLT_OPAQUE_HALF_HEIGHT: 1.338,
    DOUBLE_BASE_Y: 1.56,
    DOUBLE_OPAQUE_HALF_HEIGHT: 1.203,
    BLOCK_BASE_Y: 1.16,
    BLOCK_OPAQUE_HALF_HEIGHT: 0.958,
    HIVE_APPROACH_Z: 10,
    // Pass 5: LOW is now a stinger bar (canonical obstacle 'low', sprite
    // replaced — see assets.js). barTop = 1.4 stays exactly as before, so the
    // jump response and all fairness math are preserved unchanged.
    LOW_BAR_TOP: 1.4,
    HIGH_CLEARANCE: 1.25,
    /* HB1 port (Slice 4): strategic coin rows for the whole finite Level 1.
       HB1 cadence = 1.15 s (honeyBatchDue interval). Distance-based
       scheduling at speed 24..56 lands each row 27.6..64.8 units apart with
       no long barren gaps. Rows are deterministic 4-6 same-lane coins with
       stable formation ids (rowSeq), threat-free lane selection in the
       approach band (push-forward retry if all lanes blocked), and lane
       guidance that alternates away from the previous row's lane so rows
       steer the player through encounters. */
    COIN_ROW_MIN: 6,
    COIN_ROW_MAX: 10,
    COIN_ROW_SPACING: 2.0,
    COIN_ROW_CADENCE: 0.82,
    COIN_ROW_AHEAD: 80,
    COIN_ROW_SWITCH_GAP: 20, // two max-speed lane changes + reaction margin
    COIN_ROW_LANES: 3,
    COIN_ROW_MAX_GAP: 4,  // max pushes before a row is placed anywhere open
    // Felix improvements (2026-08-20): clean-run reward + pickup magnet.
    CLEAN_RUN_EVERY: 4,   // every N consecutive unhit obstacle clears...
    CLEAN_RUN_BONUS: 100, // ...awards this much score. Hit resets streak.
    MAGNET_RANGE: 0.8,    // z-band (±) where the pickup magnet may act
    MAGNET_X: 1.4,        // world-x distance that counts as "grazing"
    MULTI_MAX_T: 9,       // 2x honey multiplier cap when jars are stacked
    // Felix 2.0: gate honey-bump — the landmark banners hang low over the
    // run path. Passing through one while NOT sliding sticks the Bee in
    // honey: an unmistakable bounded near-stop, no life lost. Sliding under is safe.
    GATE_BUMP_DROP: 0.08,  // near-stop while fabric drags across the Bee
    GATE_BUMP_DUR: 0.85,   // long enough to read during forward motion
    GATE_IMPACT_DUR: 1.25, // bounded cloth deformation/swing response
    GATE_BUMP_RECOVER: 3.2,
    GATE_MIN_GAP: 58,      // enough recovery time after every slide response
    GATE_MAX_GAP: 104,     // varied rhythm without long empty stretches
    GATE_FIRST_MIN: 36,
    GATE_FIRST_MAX: 64,
    GATE_OMIT_CHANCE: 0.18,// some candidate arches are omitted entirely
    GATE_FINAL_CLEAR: 125, // preserve the calm hive approach
    GATE_HAZARD_CLEAR: 16, // no jump/attack row can overlap a slide banner
    GATE_PANEL_Z: 0.6,     // render-local forward offset of the cloth plane
    GATE_HIT_HALF_WIDTH: 1.55, // banner half-width + Bee body half-width
    GATE_HIT_HALF_DEPTH: 0.7,  // swept body depth; never a zero-width plane
    // Full-road temple chasms. Every gap spans all three lanes and must be
    // jumped; no enemy row or banner shares its complete jump/landing band.
    PIT_FIRST_MIN: 150,
    PIT_FIRST_MAX: 205,
    PIT_MIN_GAP: 118,
    PIT_MAX_GAP: 168,
    PIT_FINAL_CLEAR: 150,
    PIT_BANNER_CLEAR: 25,
    PIT_HAZARD_CLEAR: 40,
    PIT_HIT_HALF_DEPTH: 5.0,
    PIT_JUMP_CLEARANCE: 0.62,
    // Slight late-arc forgiveness after the Bee reaches the pit centre.
    // Takeoff and the first half retain the full mandatory-jump clearance.
    PIT_LANDING_GRACE: 0.06,
    PIT_FALL_DUR: 0.82,
    PIT_FALL_DEPTH: 7.5,
    PIT_RESPAWN_CLEAR: 2.5,
    // Felix 2.0: segment goals — a reachable, legible objective every 250 m
    // instead of an endless run. Collect N coins inside the segment to bank
    // the bonus; N scales up gently as the run goes on.
    SEG_GOAL_DIST: 250,
    SEG_GOAL_COINS: 8,     // base coins per segment
    SEG_GOAL_RAMP: 2,      // +N coins per segment index
    SEG_GOAL_MAX: 24,      // ceiling so late segments stay reachable
    SEG_GOAL_BONUS: 200,   // base bonus
    SEG_GOAL_BONUS_RAMP: 50,
  };

  var K = {
    PIT: 'pit',      // full-road floor gap — every lane must jump
    LOW: 'low',      // Stinger Bar — low physical barrier, jump over
    HIGH: 'high',    // Stinger Ace — canonical wasp/hornet, slide under
    BLOCK: 'block',  // Razor Wasp — canonical wasp, switch lanes
    DOUBLE: 'double',// Brute Hornet — canonical hornet, switch lanes
    PEPE: 'pepe',    // Pepe — canonical frog character, switch lanes
    BAMBOO: 'bamboo',// BAMBOO ape — delayed staff-sweep lane attacker
    X1X: 'x1x',      // X1X robot — fast plasma-intercept elite
    MOLT: 'molt',    // Moltling — canonical Moltling character, switch lanes
    SWARM: 'swarm',  // Hive Swarm — HB1 catch consequence
  };

  var P = { COIN: 'coin', HONEY: 'honey', HEALTH: 'health', STAR: 'star', SHIELD: 'shield' };

  /* ---------------- enemy-owned tactical behavior (Pass 4) ----------------
     Superseded by the HB1 port block below: per-family state machines
     (idle/patrol, notice, windup/telegraph, lunge/commit, recover/exit,
     done) with enemy-owned X/Y/scale motion and adaptive targeting.
     The old windup/lunge/recover description is retained only as history. */
  /* HB1 port (Slice 3): per-family tactical behavior.
     Every switch-lane hazard (BLOCK=razor wasp, DOUBLE=brute hornet,
     PEPE=frog, MOLT=moltling) owns a finite state machine with distinct
     per-family motion (X patrol/feint, Y hover, scale), adaptive targeting,
     a readable telegraph -> commit -> attack -> spent/exit path, and one
     guaranteed safe route (the spawn lane is never the target lane).

     State machine (all families, with family-flavored motion between states):
       idle      -> enemy-owned patrol (X sweep around spawn lane, Y hover)
       windup    -> TELEGRAPH: sweep narrows + blends toward the predicted
                    player lane; growth + Y oscillation (HB1 "notice/lock")
       lunge     -> COMMIT: complete the approach + forward Z surge (the
                    readable attack; collision tracks enemyXOf during this)
       recover   -> EXIT: ease back to the spawn lane (HB1 "spent")
       done      -> retired (renderer culls behind the player)

     Fairness invariants (HB1 contracts):
       - Target lane = adaptiveTargetLane (lane + recent move direction +
         lead), never the spawn lane, never a sibling's lane in the column.
         At least one lane is ALWAYS open in the target column.
       - Total attack (windup+lunge = 0.80s) finishes before the obstacle
         reaches the collision plane at every supported speed.
       - Collision is evaluated against the enemy's CURRENT effective x,
         so a mid-telegraph enemy in the player's lane is exactly what the
         player sees. No damage is added by the behavior. */
  var ENEMY = {
    ATTACK_KINDS: [K.BLOCK, K.DOUBLE, K.PEPE, K.BAMBOO, K.X1X, K.MOLT],
    REACTION_DIST: 72,   // enough for the complete 1.1s attack at max speed
    PATROL_DIST: 72,     // patrol/notice band (HB1 hornet notice at z>-32)
    WINDUP: 0.42,        // telegraph duration (Felix 2.0: snappier = more reactive)
    LUNGE: 0.25,         // attack duration
    RECOVER: 0.22,       // exit duration (Felix 2.0: quicker exit = denser field)
    LUNGE_Z: 1.4,        // forward surge distance during the lunge
    PATROL_AMP: 0.62,    // idle X sweep amplitude (units around spawn lane)
    PATROL_FREQ: 1.1,    // idle sweep base frequency
  };

  function enemyAggressionFor(st) {
    if (!st) return 1;
    var pressure = st.campaign && Number.isFinite(st.campaign.pressure)
      ? st.campaign.pressure
      : clamp(((st.wave || 1) - 1) / 99, 0, 1);
    // Wave 1 commits at 68% of the established attack rate (about 47% more
    // telegraph/movement time), then scales smoothly to the original Wave 100
    // timing. Attack reach, target lanes, and collision geometry do not change.
    return 0.68 + clamp(pressure, 0, 1) * 0.32;
  }

  function enemyTimingFor(ob, st) {
    var base;
    if (ob && ob.kind === K.BLOCK)
      base = { windup: 0.32, lunge: 0.22, recover: 0.18, lungeZ: 1.8 };
    else if (ob && ob.kind === K.DOUBLE)
      base = { windup: 0.50, lunge: 0.30, recover: 0.38, lungeZ: 1.0 };
    else if (ob && ob.kind === K.PEPE)
      base = { windup: 0.42, lunge: 0.25, recover: 0.30, lungeZ: 1.6 };
    else if (ob && ob.kind === K.BAMBOO)
      base = { windup: 0.48, lunge: 0.27, recover: 0.36, lungeZ: 1.2 };
    // X1X attack pose stays readable through its complete plasma intercept.
    else if (ob && ob.kind === K.X1X)
      base = { windup: 0.48, lunge: 0.36, recover: 0.32, lungeZ: 2.1 };
    else if (ob && ob.kind === K.MOLT)
      base = { windup: 0.38, lunge: 0.23, recover: 0.24, lungeZ: 1.7 };
    else base = { windup: ENEMY.WINDUP, lunge: ENEMY.LUNGE,
      recover: ENEMY.RECOVER, lungeZ: ENEMY.LUNGE_Z };
    var timeScale = 1 / enemyAggressionFor(st);
    return {
      windup: base.windup * timeScale,
      lunge: base.lunge * timeScale,
      recover: base.recover * timeScale,
      lungeZ: base.lungeZ
    };
  }


  function enemyStateOf(ob) {
    if (!ob) return 'idle';
    if (ob.state) return ob.state;
    // Unsimulated fixtures: treat as notice/patrol
    return 'notice';
  }

  /* HB1 adaptiveTarget (78035-78041): player lane position + recent move
     direction * lead, clamped to playable bounds. Port: lastMoveDir +
     lastLaneSwitchAt live on state; the result is snapped to the nearest
     lane so the enemy commits to a concrete lane, exactly like HB1's
     clamped continuous target. */
  function adaptiveTargetLane(st, lead) {
    var recentDir = (st.time - st.lastLaneSwitchAt) < 0.9 ? st.lastMoveDir : 0;
    var predictedX = laneXOf(st.lane) + recentDir * lead;
    var lane = Math.round(predictedX / L.LANE_WIDTH) + 1;
    return clamp(lane, 0, L.LANES - 1);
  }

  function activeCoinLaneAt(st, z) {
    var lanes = activeCoinLanesAt(st, z);
    return lanes.length ? lanes[0] : -1;
  }

  // Felix 2.0: consecutive rows (~20 apart) can overlap in z, so a band may
  // be occupied by coins in MORE than one lane. Return ALL of them.
  function activeCoinLanesAt(st, z) {
    var out = [];
    if (!st || !st.coinRows) return out;
    for (var fid in st.coinRows) {
      var row = st.coinRows[fid];
      if (!row || row.complete) continue;
      var zEnd = row.zEnd === undefined ? row.z : row.zEnd;
      if (zEnd < st.distance - 10) continue;
      if (z >= row.z - 6 && z <= zEnd + 6 && out.indexOf(row.lane) < 0) out.push(row.lane);
    }
    return out;
  }

  // True if the blend from lane A to lane B passes through a lane in the
  // blocked set (the continuous sweep, not just the endpoints).
  function corridorSweepCrosses(a, b, blockedLanes) {
    if (!blockedLanes || !blockedLanes.length) return false;
    var lo = Math.min(a, b), hi = Math.max(a, b);
    for (var c = lo; c <= hi; c++) if (blockedLanes.indexOf(c) >= 0) return true;
    return false;
  }

  function updateEnemyAttacks(st, dt) {
    // Per-row dedup: at most one enemy per z-column attacks (set by spawn-time
    // assignment), so solvability is preserved even if an enemy shifts lanes.
    var i, ob, rel;
    for (i = 0; i < st.obstacles.length; i++) {
      ob = st.obstacles[i];
      if (ob.hit || ENEMY.ATTACK_KINDS.indexOf(ob.kind) < 0) continue;
      if (!ob.state) { ob.state = 'idle'; ob.atkLane = ob.lane; ob.attackT = 0; }
      if (ob.phaseSeed === undefined) ob.phaseSeed = ob.id * 0.37;
      var timing = enemyTimingFor(ob, st);
      if (ob.state === 'done') {
        // A spent enemy exits under its own motion instead of becoming a
        // static world-scrolling obstacle.
        ob.exitT = (ob.exitT || 0) + dt;
        continue;
      }
      if (ob.state === 'idle') {
        // Only the row's pre-assigned attacker activates; others hold
        // (their lane is the safe route for the column).
        if (ob.attackable !== true) continue;
        rel = ob.z - st.distance;
        if (rel <= 0) { ob.state = 'done'; continue; }
        // HB1 attacks become readable near the player: patrol first, then
        // predict/lock, then commit. Speed lead lets fast runs begin sooner
        // without completing the whole attack off-screen.
        // Slower early-wave commits begin farther ahead so every family still
        // completes its readable path before reaching the collision plane.
        // Wave 100 retains the established approach distance.
        var establishedReaction = clamp((st.speed || L.RUN_SPEED) * 0.86, 32, 48);
        var fullPathDistance = (st.speed || L.RUN_SPEED) *
          (timing.windup + timing.lunge + timing.recover) + 6;
        var earlyBlend = clamp((1 - enemyAggressionFor(st)) / 0.32, 0, 1);
        var visibleReaction = clamp(lerp(establishedReaction,
          Math.max(establishedReaction, fullPathDistance), earlyBlend),
          32, ENEMY.REACTION_DIST);
        if (rel <= visibleReaction) {
          // Predict the player's lane + recent movement. A sibling or reserved
          // coin corridor can invalidate that lane, but enemies otherwise aim
          // AT the prediction rather than deliberately choosing away from it.
          var predicted = adaptiveTargetLane(st, 0.9);
          var activeLanes = activeCoinLanesAt(st, ob.z); // ALL lanes in z-band
          ob.reservedLane = activeLanes.length ? activeLanes[0] : -1;
          var candidates = [], lane, j;
          for (lane = 0; lane < 3; lane++) {
            if (activeLanes.indexOf(lane) >= 0) continue; // standing on a live row
            var sweeps = false;
            for (j = 0; j < activeLanes.length; j++) {
              // Lane changes are continuous, so an endpoint on the far side of
              // a reserved corridor would still sweep through its coins.
              var bl = activeLanes[j];
              if ((ob.lane < bl && lane > bl) || (ob.lane > bl && lane < bl)) { sweeps = true; break; }
            }
            if (sweeps) continue;
            var occupied = false;
            for (j = 0; j < st.obstacles.length; j++) {
              var sibling = st.obstacles[j];
              if (sibling.id !== ob.id && sibling.lane === lane &&
                  Math.abs(sibling.z - ob.z) < 0.5 && !sibling.hit) {
                occupied = true; break;
              }
            }
            if (!occupied) candidates.push(lane);
          }
          var target = candidates.indexOf(predicted) >= 0 ? predicted :
            (candidates.length ? candidates.reduce(function (best, candidate) {
              return Math.abs(candidate - predicted) < Math.abs(best - predicted) ? candidate : best;
            }, candidates[0]) : ob.lane);
          ob.atkLane = target;
          ob.state = 'windup';
          ob.attackT = 0;
        }
        continue;
      }
      if (ob.state === 'windup') {
        ob.attackT += dt;
        // Felix 2.0: reactive commit. Every windup frame the enemy re-checks
        // its target against the LIVE coin corridors (rows can spawn after the
        // enemy locked, and two rows may overlap in z) and re-aims if the
        // player moved or a corridor now covers the target.
        var predNow = adaptiveTargetLane(st, 0.9);
        var liveLanes = activeCoinLanesAt(st, ob.z);
        var curLegal = liveLanes.indexOf(ob.atkLane) < 0 && ob.atkLane !== ob.lane &&
          !corridorSweepCrosses(ob.lane, ob.atkLane, liveLanes);
        if (!curLegal || predNow !== ob.atkLane) {
          var cands = [], lane;
          for (lane = 0; lane < 3; lane++) {
            if (lane === ob.lane) continue;
            if (liveLanes.indexOf(lane) >= 0) continue;
            if (corridorSweepCrosses(ob.lane, lane, liveLanes)) continue;
            var occ = false;
            for (var q2 = 0; q2 < st.obstacles.length; q2++) {
              var sib2 = st.obstacles[q2];
              if (sib2.id !== ob.id && sib2.lane === lane &&
                  Math.abs(sib2.z - ob.z) < 0.5 && !sib2.hit) { occ = true; break; }
            }
            if (!occ) cands.push(lane);
          }
          if (cands.length) {
            ob.atkLane = cands.indexOf(predNow) >= 0 ? predNow :
              cands.reduce(function (best, c) {
                return Math.abs(c - predNow) < Math.abs(best - predNow) ? c : best;
              }, cands[0]);
            ob.attackT = 0; // re-wind: readable, never commits into a corridor
          } else if (!curLegal) {
            // The target lane is now illegal and NO lane is legal. HOLD the
            // windup (never commit into a coin corridor). Rare edge: rows are
            // spawn-blocked against windup enemies, so this is belt-and-braces
            // — the enemy simply attacks a beat late instead of crossing coins.
            ob.attackT = Math.min(ob.attackT, timing.windup * 0.75);
          }
        }
        if (ob.attackT >= timing.windup) { ob.state = 'lunge'; ob.attackT = 0; }
      } else if (ob.state === 'lunge') {
        ob.attackT += dt;
        if (ob.attackT >= timing.lunge) { ob.state = 'recover'; ob.attackT = 0; }
      } else if (ob.state === 'recover') {
        ob.attackT += dt;
        if (ob.attackT >= timing.recover) {
          ob.state = 'done';
          ob.spent = true;
          ob.exitT = 0;
          // Retire through world-Z cleanup. Never flee laterally off the track.
          ob.exitX = 0;
        }
      }
    }
  }

  /* HB1 port (Slice 3): enemy-owned X (lateral) motion.
     idle/notice: sinusoidal patrol sweep around the spawn lane (player-
     independent, so every enemy visibly moves during ordinary play).
     windup/lunge: blend from patrol toward the target lane (telegraph ->
     commit). recover: ease back to the spawn lane (spent/exit).
     Static fixtures (unit tests that call collides() on a hand-built
     obstacle with no sim clock) fall back to the exact spawn-lane center:
     no patrol offset, so collision semantics are unchanged for them. */
  function safeFeintX(ob, x0, desired) {
    desired = clamp(desired, laneXOf(0), laneXOf(2));
    if (!ob || ob.reservedLane === undefined || ob.reservedLane < 0) return desired;
    var reservedX = laneXOf(ob.reservedLane);
    // Telegraph motion may approach a protected jar corridor but never sweep
    // through it. Keep a visible body-width margin on the spawn side.
    if (x0 < reservedX) return Math.min(desired, reservedX - 1.15);
    if (x0 > reservedX) return Math.max(desired, reservedX + 1.15);
    return x0;
  }

  function enemyXOf(st, ob) {
    if (!ob) return 0;
    var x0 = laneXOf(ob.lane);
    // No sim clock (unit-test fixtures / static collision probes):
    // deterministic lane-center x, no patrol offset.
    if (!st || st.time === 0 && !ob.state) return x0;
    var phase = st.time;
    var kind = ob.kind;
    var timing = enemyTimingFor(ob, st);
    var familyAmp = kind === K.BLOCK ? 0.96 : kind === K.DOUBLE ? 0.57 :
      kind === K.PEPE ? 0.76 : kind === K.BAMBOO ? 0.46 :
      kind === K.X1X ? 0.63 : kind === K.MOLT ? 1.00 : ENEMY.PATROL_AMP;
    var familyFreq = kind === K.BLOCK ? 1.52 : kind === K.DOUBLE ? 0.97 :
      kind === K.PEPE ? 1.84 : kind === K.BAMBOO ? 1.16 :
      kind === K.X1X ? 2.18 : kind === K.MOLT ? 2.82 : ENEMY.PATROL_FREQ;
    var patrol = Math.sin(phase * familyFreq + (ob.phaseSeed || 0)) * familyAmp;
    if (ob.state === 'windup' || ob.state === 'lunge') {
      var x1 = laneXOf(ob.atkLane);
      var e = ob.state === 'windup' ? ob.attackT / timing.windup : 1;
      var tc = clamp(e, 0, 1);
      var ease = tc * tc * (3 - 2 * tc);
      var attackX;
      if (kind === K.PEPE && ob.state === 'windup') {
        // Pepe: double false-side feint — jump out, recoil, then pounce.
        var fakeDir = x1 >= x0 ? -1 : 1;
        var fakeX = safeFeintX(ob, x0, x0 + fakeDir * L.LANE_WIDTH * 0.86);
        attackX = tc < 0.35 ? lerp(x0, fakeX, clamp(tc / 0.35, 0, 1)) :
          tc < 0.58 ? lerp(fakeX, x0, clamp((tc - 0.35) / 0.23, 0, 1)) :
          lerp(x0, x1, clamp((tc - 0.58) / 0.42, 0, 1));
      } else if (kind === K.BAMBOO && ob.state === 'windup') {
        // BAMBOO: staff-side fake, then commits in one broad opposite arc.
        var staffDir = x1 >= x0 ? -1 : 1;
        var staffFake = safeFeintX(ob, x0, x0 + staffDir * 0.72);
        var staffT = clamp((tc - 0.42) / 0.58, 0, 1);
        var staffEase = staffT * staffT * (3 - 2 * staffT);
        attackX = tc < 0.42 ? lerp(x0, staffFake, Math.sin(tc / 0.42 * Math.PI)) : lerp(x0, x1, staffEase);
      } else if (kind === K.X1X && ob.state === 'windup') {
        // X1X: plasma overshoot fake — flashes toward the lock, recoils, then corrects.
        var plasmaDir = x1 >= x0 ? 1 : -1;
        var plasmaLock = safeFeintX(ob, x0, lerp(x0, x1, 0.86));
        var plasmaRecoil = safeFeintX(ob, x0, x0 - plasmaDir * 0.58);
        attackX = tc < 0.38 ? lerp(x0, plasmaLock, clamp(tc / 0.38, 0, 1)) :
          tc < 0.62 ? lerp(plasmaLock, plasmaRecoil, clamp((tc - 0.38) / 0.24, 0, 1)) :
          lerp(plasmaRecoil, x1, clamp((tc - 0.62) / 0.38, 0, 1));
        attackX += Math.sin(ob.attackT * 24) * 0.10 * (1 - tc);
      } else if (kind === K.MOLT && ob.state === 'windup') {
        // Moltling: zig-zag scuttle fake before its fast intercept.
        var moltDir = x1 >= x0 ? -1 : 1;
        var moltFake = safeFeintX(ob, x0, x0 + moltDir * 0.82);
        var moltCommit = Math.round(clamp((tc - 0.50) / 0.50, 0, 1) * 4) / 4;
        attackX = tc < 0.28 ? lerp(x0, moltFake, tc / 0.28) :
          tc < 0.50 ? lerp(moltFake, x0, (tc - 0.28) / 0.22) : lerp(x0, x1, moltCommit);
      } else if (kind === K.DOUBLE) {
        // Brute: shoulder-check fake opposite the target, then a heavy lock.
        var bruteDir = x1 >= x0 ? -1 : 1;
        var bruteFake = safeFeintX(ob, x0, x0 + bruteDir * 0.88);
        attackX = tc < 0.48 ? lerp(x0, bruteFake, Math.sin(tc / 0.48 * Math.PI * 0.5)) :
          lerp(bruteFake, x1, clamp((tc - 0.48) / 0.52, 0, 1));
      } else if (kind === K.BLOCK) {
        // Razor: crossing buzz fake that narrows hard into the strike.
        var razorDir = x1 >= x0 ? -1 : 1;
        var razorFake = Math.sin(clamp(tc / 0.58, 0, 1) * Math.PI) * razorDir * 0.86;
        attackX = safeFeintX(ob, x0, lerp(x0, x1, ease) + razorFake +
          Math.sin(ob.attackT * 20 + (ob.phaseSeed || 0)) * 0.32 * (1 - tc));
      } else {
        attackX = lerp(x0, x1, ease);
      }
      if (ob.state === 'lunge') attackX = x1;
      return clamp(attackX, laneXOf(0), laneXOf(2));
    }
    if (ob.state === 'recover') {
      var r = clamp(ob.attackT / timing.recover, 0, 1);
      var re = r * r * (3 - 2 * r);
      var xL = laneXOf(ob.atkLane);
      return clamp(xL + (x0 - xL) * re + patrol * 0.25, laneXOf(0), laneXOf(2));
    }
    if (ob.state === 'done' && ob.spent) return clamp(x0, laneXOf(0), laneXOf(2));
    return clamp(x0 + patrol, laneXOf(0), laneXOf(2));
  }

  /* HB1 port (Slice 3): enemy-owned Y (vertical) motion — per-family hover
     so the enemies read as living insects, not static billboards. */
  function enemyYOf(st, ob) {
    if (!ob) return 0;
    var t = st ? st.time : 0;
    var ph = ob.phaseSeed || 0;
    var kind = ob.kind;
    var timing = enemyTimingFor(ob, st);
    if (kind === K.X1X) {
      // All four extracted poses share pixel baseline 470. Compensate for the
      // FSM scale so feet/plasma never dip through the road during the punch.
      var scale = enemyScaleFor(st, ob);
      return L.X1X_BASE_Y + (scale - 1) * L.X1X_OPAQUE_HALF_HEIGHT;
    }
    if (kind === K.BAMBOO) {
      // All monkey poses remain above the road, including scaled lunges.
      var bambooScale = enemyScaleFor(st, ob);
      return L.BAMBOO_BASE_Y + (bambooScale - 1) * L.BAMBOO_OPAQUE_HALF_HEIGHT;
    }
    if (kind === K.PEPE) {
      // frog: low chase bounce, crouches into the pounce
      var pepeScale = enemyScaleFor(st, ob);
      var base = L.PEPE_BASE_Y;
      if (ob.state === 'windup' || ob.state === 'lunge') {
        var e = ob.state === 'windup' ? ob.attackT / timing.windup : 1;
        base = L.PEPE_BASE_Y - 0.14 * clamp(e, 0, 1);
      }
      if (ob.state === 'lunge') {
        var s = clamp(ob.attackT / timing.lunge, 0, 1);
        base += Math.sin(s * Math.PI) * 0.28; // pounce arc
      }
      return base + Math.abs(Math.sin(t * 5 + ph)) * 0.12 +
        (pepeScale - 1) * L.PEPE_OPAQUE_HALF_HEIGHT;
    }
    if (kind === K.MOLT) {
      // moltling: low scuttle, fast little hop on the lunge
      var moltScale = enemyScaleFor(st, ob);
      var mbase = L.MOLT_BASE_Y;
      if (ob.state === 'lunge') {
        var ms = clamp(ob.attackT / timing.lunge, 0, 1);
        mbase += Math.sin(ms * Math.PI) * 0.34;
      }
      return mbase + Math.abs(Math.sin(t * 8 + ph)) * 0.07 +
        (moltScale - 1) * L.MOLT_OPAQUE_HALF_HEIGHT;
    }
    if (kind === K.DOUBLE) {
      // brute hornet: high, broad hover with slow deep oscillation
      var doubleScale = enemyScaleFor(st, ob);
      var dbase = L.DOUBLE_BASE_Y;
      if (ob.state === 'windup') {
        var de = clamp(ob.attackT / timing.windup, 0, 1);
        dbase = L.DOUBLE_BASE_Y - 0.10 * de; // lowers posture into the strike
      }
      return dbase + Math.sin(t * 3 + ph) * 0.16 +
        (doubleScale - 1) * L.DOUBLE_OPAQUE_HALF_HEIGHT;
    }
    // razor wasp (block): mid hover, fast wing buzz
    var blockScale = enemyScaleFor(st, ob);
    return L.BLOCK_BASE_Y + Math.sin(t * 11 + ph) * 0.10 +
      (blockScale - 1) * L.BLOCK_OPAQUE_HALF_HEIGHT;
  }

  function enemyScaleFor(st, ob) {
    if (!ob) return 1;
    var timing = enemyTimingFor(ob, st);
    if (ob.state === 'windup') {
      var t = clamp(ob.attackT / timing.windup, 0, 1);
      return 1 + 0.10 * t; // readable telegraph growth
    }
    if (ob.state === 'lunge') return 1.14 + Math.sin((st ? st.time : 0) * 16) * 0.03;
    if (ob.state === 'recover') {
      var r = clamp(ob.attackT / timing.recover, 0, 1);
      return 1.14 - 0.14 * r;
    }
    // idle patrol micro-breath so even un-engaged enemies feel alive
    var t2 = st ? st.time : 0;
    return 1 + Math.sin(t2 * 2.1 + (ob.phaseSeed || 0)) * 0.02;
  }

  function enemyZOffset(ob, st) {
    if (!ob || ob.state !== 'lunge') return 0;
    var timing = enemyTimingFor(ob, st);
    var p = ob.attackT;
    var s = Math.max(0, Math.min(1, p / timing.lunge));
    // Each family owns a bounded surge and settles back over its lunge.
    return timing.lungeZ * 4 * s * (1 - s);
  }

  function rng(seed) {
    var a = seed >>> 0;
    return function () {
      a |= 0; a = (a + 0x6D2B79F5) | 0;
      var t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  var CAMPAIGN_THEMES = [
    { name: 'Lost Temple', fog: 0x2a4a45, sky: 0xffffff, sun: 0xffd080, rim: 0xff8a30, fill: 0x4a9a8a, road: 0x9a8870, water: 0x1f6a78 },
    { name: 'Emerald Ruins', fog: 0x173f32, sky: 0xc8ffd7, sun: 0xd9ff9a, rim: 0x6ad66f, fill: 0x1f8f72, road: 0x7f9068, water: 0x176f62 },
    { name: 'Moonlit Marsh', fog: 0x182744, sky: 0xa8bfff, sun: 0xb9c9ff, rim: 0x768cff, fill: 0x335d8c, road: 0x667181, water: 0x244a73 },
    { name: 'Sunstone Canyon', fog: 0x70432b, sky: 0xffd0a0, sun: 0xffc36b, rim: 0xff6f35, fill: 0x8a6042, road: 0xb7784f, water: 0x2d7485 },
    { name: 'Crystal Grotto', fog: 0x243a58, sky: 0xc9e8ff, sun: 0xaee8ff, rim: 0x73c9ff, fill: 0x496da5, road: 0x718aa4, water: 0x286aa0 },
    { name: 'Crimson Grove', fog: 0x4b2028, sky: 0xffbdad, sun: 0xffaa76, rim: 0xe54c4c, fill: 0x75404f, road: 0x86635d, water: 0x4f415e },
    { name: 'Storm Citadel', fog: 0x26313b, sky: 0xb9c9d8, sun: 0xd8e4ee, rim: 0x6d86a0, fill: 0x40576c, road: 0x727b82, water: 0x34586d },
    { name: 'Frost Shrine', fog: 0x9bb7c3, sky: 0xe4f8ff, sun: 0xf2fbff, rim: 0x8cd8ff, fill: 0x6aa4bd, road: 0xa9b9bd, water: 0x65b8d2 },
    { name: 'Obsidian Depths', fog: 0x201c2b, sky: 0x9d8ab8, sun: 0xd3a5ff, rim: 0xb044ff, fill: 0x4d3765, road: 0x534b5b, water: 0x342b50 },
    { name: 'Golden Hive', fog: 0x6a4c20, sky: 0xffe8a5, sun: 0xffe27a, rim: 0xffa51f, fill: 0xa87428, road: 0xc39a55, water: 0x4f8f86 }
  ];

  function campaignForWave(wave) {
    if (!Number.isSafeInteger(wave) || wave < 1 || wave > 100) throw new RangeError('Invalid gameplay wave');
    var pressure = (wave - 1) / 99;
    var zone = Math.floor((wave - 1) / 10);
    var theme = CAMPAIGN_THEMES[zone];
    return {
      wave: wave, zone: zone, waveInZone: (wave - 1) % 10 + 1,
      themeName: theme.name, theme: theme, pressure: pressure,
      // Open below the old baseline, then rise linearly to the unchanged Wave 100 cap.
      speedBonus: -2 + 6 * pressure,
      rowGapScale: 1.10 - 0.22 * pressure,
      pitGapScale: 1 - 0.30 * pressure,
      // Two waves with pits, then one pit-free breather; Wave 1 opens pit-free.
      pitsEnabled: wave % 3 !== 1
    };
  }

  function waveSeed(seed, wave) {
    seed = seed >>> 0;
    if (wave === 1) return seed;
    var x = (seed ^ Math.imul(wave, 0x9E3779B1)) >>> 0;
    x = Math.imul(x ^ (x >>> 16), 0x85EBCA6B) >>> 0;
    x = Math.imul(x ^ (x >>> 13), 0xC2B2AE35) >>> 0;
    return (x ^ (x >>> 16)) >>> 0;
  }

  function makeBannerPlan(seed) {
    // Separate deterministic stream: changing banner placement must not shift
    // enemy, obstacle, or collectible generation for the same run seed.
    var r = rng((seed ^ 0x42414E52) >>> 0);
    var plan = [];
    var distance = L.GATE_FIRST_MIN + r() * (L.GATE_FIRST_MAX - L.GATE_FIRST_MIN);
    var style = 0;
    while (distance < L.LEVEL1_GOAL - L.GATE_FINAL_CLEAR) {
      var active = r() >= L.GATE_OMIT_CHANCE;
      plan.push({ distance: Math.round(distance * 10) / 10, active: active,
        style: active ? style++ % 5 : -1,
        lane: active ? Math.floor(r() * L.LANES) : -1 });
      distance += L.GATE_MIN_GAP + r() * (L.GATE_MAX_GAP - L.GATE_MIN_GAP);
    }
    return plan;
  }

  function makePitPlan(seed, bannerPlan, campaign) {
    // Every third wave is a deterministic pit-free breather. The independent
    // pit stream remains unchanged on enabled waves.
    if (campaign && !campaign.pitsEnabled) return [];
    // Independent stream: pits never perturb obstacle, banner, or jar RNG.
    var r = rng((seed ^ 0x50495453) >>> 0);
    var plan = [];
    var distance = L.PIT_FIRST_MIN + r() * (L.PIT_FIRST_MAX - L.PIT_FIRST_MIN);
    while (distance < L.LEVEL1_GOAL - L.PIT_FINAL_CLEAR && plan.length < 6) {
      // Empty and active arches both occupy the track. The banner plan is
      // distance-sorted, so one monotonic forward scan reaches a fixed point;
      // avoid a floating-point equality loop at exactly PIT_BANNER_CLEAR.
      for (var b = 0; b < bannerPlan.length; b++) {
        if (Math.abs(distance - bannerPlan[b].distance) < L.PIT_BANNER_CLEAR)
          distance = bannerPlan[b].distance + L.PIT_BANNER_CLEAR;
      }
      if (distance >= L.LEVEL1_GOAL - L.PIT_FINAL_CLEAR) break;
      // Renderer centers one mesh across the complete road. `lane: 1` is only
      // the road-centre anchor; collision intentionally ignores lane position.
      plan.push({ distance: Math.round(distance * 10) / 10, lane: 1 });
      var pitGapScale = campaign ? campaign.pitGapScale : 1;
      distance += (L.PIT_MIN_GAP + r() * (L.PIT_MAX_GAP - L.PIT_MIN_GAP)) * pitGapScale;
    }
    return plan;
  }

  function clamp(v, lo, hi) { return v < lo ? lo : v > hi ? hi : v; }
  function lerp(a, b, t) { return a + (b - a) * t; }

  function makeSupportPlan(routeSeed, wave) {
    var supportRng = rng(routeSeed ^ 0x53555050);
    var heartRows = wave <= 10 ? 3 : wave <= 30 ? 2 : 1;
    var heartMin = wave <= 30 ? 2 : 1;
    var heartMax = wave <= 10 ? 4 : wave <= 30 ? 3 : wave <= 60 ? 3 : 2;
    var span = (L.SUPPORT_LAST_Z - L.SUPPORT_FIRST_Z) / heartRows;
    var plan = [];
    for (var i = 0; i < heartRows; i++) {
      var center = L.SUPPORT_FIRST_Z + span * (i + 0.5);
      var jitter = (supportRng() - 0.5) * span * 0.36;
      plan.push({
        kind: P.HEALTH,
        z: Math.round(center + jitter),
        min: heartMin,
        max: heartMax,
        spawned: false,
        finalHeart: false
      });
    }

    var powerChance = wave <= 5 ? 1 : wave <= 10 ? 0.9 :
      wave <= 30 ? 0.72 : wave <= 60 ? 0.46 : 0.24;
    if (supportRng() < powerChance) {
      var firstKind = supportRng() < 0.5 ? P.STAR : P.SHIELD;
      plan.push({
        kind: firstKind,
        z: Math.round(175 + supportRng() * 650),
        spawned: false,
        finalHeart: false
      });
      var secondChance = wave <= 10 ? 0.45 : wave <= 30 ? 0.20 : 0;
      if (supportRng() < secondChance) {
        plan.push({
          kind: firstKind === P.STAR ? P.SHIELD : P.STAR,
          z: Math.round(235 + supportRng() * 540),
          spawned: false,
          finalHeart: false
        });
      }
    }

    plan.push({
      kind: P.HEALTH,
      z: L.FINAL_HEART_Z,
      min: 1,
      max: 1,
      spawned: false,
      finalHeart: true
    });
    plan.sort(function (a, b) { return a.z - b.z; });
    return plan;
  }

  function newState(seed, wave) {
    wave = wave === undefined ? 1 : wave;
    if (!Number.isSafeInteger(wave) || wave < 1 || wave > 100) throw new RangeError('Invalid gameplay wave');
    var campaign = campaignForWave(wave);
    var routeSeed = waveSeed(seed, wave);
    var bannerPlan = makeBannerPlan(routeSeed);
    var pitPlan = makePitPlan(routeSeed, bannerPlan, campaign);
    // Support drops use separate deterministic streams so recovery never
    // changes obstacle, pit, banner, or ordinary jar generation.
    var healthRng = rng(routeSeed ^ 0x4845414c);
    var pitObstacles = pitPlan.map(function (pit, index) {
      return { id: -(index + 1), z: pit.distance, lane: pit.lane,
        kind: K.PIT, hit: false, spent: false, state: 'none',
        attackable: false, pitIndex: index };
    });
    var st = {
      seed: seed >>> 0,
      routeSeed: routeSeed,
      wave: wave,
      campaign: campaign,
      time: 0,
      distance: 0,
      speed: speedForDistance(0, campaign),
      score: 0,
      coins: 0,
      honeyOffered: 0,
      lane: 1,
      laneX: 0,
      laneAnim: 1,
      laneFrom: 1,
      laneSwitchAt: -999,
      laneBufferDir: 0,
      laneBufferT: 0,
      lastLaneSwitchAt: -999,
      lastMoveDir: 0,
      lastSwitchAt: -999,
      airborne: false,
      airT: 0,
      jumpBuffer: 0,
      sliding: false,
      slideT: 0,
      multiActive: false,
      multiT: 0,
      // Felix improvements (2026-08-20): consecutive-dodge "clean run" streak.
      // Every CLEAN_RUN_EVERY successful unhit clears (dodges) in a row
      // awards CLEAN_RUN_BONUS score. A hit resets the streak to 0.
      dodgeStreak: 0,
      dodgeFlash: false,   // renderer consumes once: banner + ding
      boost: L.BOOST_MAX,
      boostTime: 0,
      boosting: false,
      dead: false,
      deadT: 0,
      lives: L.MAX_LIVES,
      damageTaken: 0,
      pitFalling: false,
      pitFallT: 0,
      pitFallZ: 0,
      pitFallFatal: false,
      pitFallComplete: false,
      hitInvuln: 0,
      stagger: 0,
      speedScale: 1,
      lastHitPulse: 0,
      levelComplete: false,
      deliveryComplete: false,
      deliveryFailed: false,
      // Start with usable chase separation. Beginning at the minimum made
      // pursuit, boost, hits, and good-play rewards indistinguishable.
      // HB1 opening: the swarm begins close, then the Bee visibly escapes to
      // the ordinary 18 m chase separation during the first 2.4 seconds.
      swarmDistance: L.SWARM_LAUNCH_START_DIST,
      swarmOnscreen: true,
      swarmLaunchT: L.SWARM_LAUNCH_DUR,
      swarmCatchCount: 0,
      swarmCaught: false,
      obstacles: pitObstacles,
      pickups: [],
      supportPlan: makeSupportPlan(routeSeed, wave),
      starT: 0,
      starCollected: false,
      shieldT: 0,
      shieldCollected: false,
      powerBlocked: false,
      healthRowSeq: 0,
      healthRng: healthRng,
      healthCollected: false,
      healthGained: 0,
      nextSpawnZ: 60,
      widePending: 0,
      consecutiveFull: 0,
      wideInSegment: 0,
      segStart: 0,
      // Felix 2.0 segment goals
      segGoalStart: 0,     // distance where the active goal segment began
      segGoalCoins: 0,     // coins collected inside it
      bannerPlan: bannerPlan,
      pitPlan: pitPlan,
      x1xEliteSpawned: false,
      gateBumpT: 0,        // remaining honey-bump slowdown
      lastGateBumpAt: -999,
      gateBump: false,     // one-shot event: renderer reads + clears (SFX/flash)
      gateImpactIndex: -1, // banner currently carrying the fabric response
      gateImpactT: 0,
      gateImpactSide: 0,
      obstacleSeq: 0,
      pickupSeq: 0,
      coinRowTimer: 0,
      rowSeq: 0,
      lastCoinRowLane: 1,
      coinRows: {},
            stats: { rows: 0, wide: 0, deaths: 0, jumps: 0, slides: 0, switches: 0, coins: 0, health: 0, dodges: 0, hits: 0 },
      rng: rng(routeSeed)
    };
    return st;
  }

  function laneXOf(lane) { return (lane - 1) * L.LANE_WIDTH; }

  function lanePositionOf(st) {
    if (!st || st.laneAnim >= 1) return laneXOf(st ? st.lane : 1);
    var t = clamp(st.laneAnim, 0, 1);
    // Front-load response, then land exactly on the authoritative lane—no
    // second renderer smoothing tail and no collision/visual disagreement.
    var easeOut = 1 - Math.pow(1 - t, 3);
    return lerp(st.laneFrom, laneXOf(st.lane), easeOut);
  }

  function speedForDistance(distance, campaign) {
    var s = L.RUN_SPEED + (campaign ? campaign.speedBonus : 0) + L.ACCEL * (distance / 600);
    return clamp(s, L.SPEED_FLOOR, L.SPEED_MAX);
  }

  /* Authoritative run-speed composition (no boost): bounded base speed scaled
     by the hit-recovery factor. Kept in one place so kill() can stamp the
     exact post-impact speed on the collision tick, not the next one. */
  function runSpeedAt(st) {
    return speedForDistance(st.distance, st.campaign) * (st.speedScale || 1);
  }

  function difficulty(distance, campaign) {
    return clamp((distance / 1200) + (campaign ? campaign.pressure * 0.22 : 0), 0, 1);
  }

  function tryJump(st) {
    if (st.dead || st.pitFalling) return false;
    if (st.airborne) {
      // HB1: jump pressed while airborne sets a 0.22s buffer; fires on landing
      st.jumpBuffer = L.JUMP_BUFFER;
      return false;
    }
    if (st.sliding) return false;
    st.airborne = true; st.airT = 0;
    st.stats.jumps++;
    return true;
  }
  function trySlide(st) {
    if (st.dead || st.pitFalling || st.sliding) return false;
    if (st.airborne) {
      // HB1: dive fast-falls — clamp the jump arc so the bee drops to the ground
      st.airT = 1;
      st.airborne = false;
      st.jumpBuffer = 0;
    }
    st.sliding = true; st.slideT = 0;
    st.stats.slides++;
    return true;
  }
  function trySwitch(st, dir) {
    if (st.dead || st.pitFalling) return false;
    var target = clamp(st.lane + dir, 0, L.LANES - 1);
    if (target === st.lane) return false;
    // Preserve a deliberate second tap that arrives during debounce. It fires
    // as soon as the first accepted change clears, enabling responsive two-
    // lane traversal without key-repeat producing unbounded moves.
    if (st.time - st.laneSwitchAt < LANE_DEBOUNCE) {
      st.laneBufferDir = dir;
      st.laneBufferT = L.LANE_BUFFER_DUR;
      return false;
    }
    st.laneFrom = lanePositionOf(st);
    st.lane = target;
    st.laneAnim = 0;
    st.laneSwitchAt = st.time;
    st.laneBufferDir = 0;
    st.laneBufferT = 0;
    st.stats.switches++;
    // HB1 adaptiveTarget: record recent move direction for enemy prediction.
    st.lastMoveDir = dir;
    st.lastLaneSwitchAt = st.time;
    st.lastSwitchAt = st.time;
    return true;
  }

  function flushLaneBuffer(st, dt) {
    if (!st.laneBufferDir || st.laneBufferT <= 0) return;
    st.laneBufferT = Math.max(0, st.laneBufferT - dt);
    if (st.time - st.laneSwitchAt >= LANE_DEBOUNCE) {
      var dir = st.laneBufferDir;
      st.laneBufferDir = 0; st.laneBufferT = 0;
      trySwitch(st, dir);
    } else if (st.laneBufferT <= 0) st.laneBufferDir = 0;
  }

  function jumpHeight(st) {
    if (!st.airborne) return 0;
    return L.JUMP_H * 4 * st.airT * (1 - st.airT);
  }
  function slideCrouch(st) {
    return st.sliding ? 1 : 0;
  }

  function playerBox(st) {
    var top = st.sliding ? 1.1 : 2.2;
    var bottom = jumpHeight(st);
    var px = lanePositionOf(st);
    return { x: px, top: top + bottom, bottom: bottom, slide: st.sliding };
  }

  function collides(st, ob) {
    var px = lanePositionOf(st);
    if (ob.kind === K.PIT) {
      // Keep the takeoff half exact; soften only a nearly completed landing.
      var landingGrace = st.distance >= ob.z ? L.PIT_LANDING_GRACE : 0;
      return jumpHeight(st) < L.PIT_JUMP_CLEARANCE - landingGrace;
    }
    if (ob.kind === K.LOW) {
      var inLane = Math.abs(px - laneXOf(ob.lane)) < L.LANE_WIDTH * 0.5;
      if (!inLane) return false;
      var bottom = jumpHeight(st);
      var barTop = L.LOW_BAR_TOP;
      return bottom < barTop;
    }
    if (ob.kind === K.HIGH) {
      var inLane2 = Math.abs(px - laneXOf(ob.lane)) < L.LANE_WIDTH * 0.5;
      if (!inLane2) return false;
      var topNow = st.sliding ? 1.1 : 2.2 + jumpHeight(st);
      var archBottom = L.HIGH_CLEARANCE;
      return topNow > archBottom;
    }
    // Pass 4: switch-lane hazards collide against the enemy's CURRENT
    // effective x (its mid-telegraph position during windup/lunge/recover),
    // not just its static spawn lane — the lane box tracks the body.
    var ox = ENEMY.ATTACK_KINDS.indexOf(ob.kind) >= 0 ? enemyXOf(st, ob) : laneXOf(ob.lane);
    return Math.abs(px - ox) < L.LANE_WIDTH * 0.45;
  }

  function makeRow(st, absZ) {
    var r = st.rng;
    var d = difficulty(st.distance, st.campaign);
    var lanes = [0, 1, 2];
    var nBlock = 1;
    var roll = r();
    var pWide = 0.18 + 0.34 * d;
    var pDouble = 0.10 + 0.22 * d;
    if (roll < pWide && st.wideInSegment < L.MAX_WIDE_ROWS) nBlock = 2;

    for (var i = lanes.length - 1; i > 0; i--) {
      var j = Math.floor(r() * (i + 1));
      var tmp = lanes[i]; lanes[i] = lanes[j]; lanes[j] = tmp;
    }
    // Coin lines are route guidance, not bait. Keep their active lane out of
    // obstacle occupancy when an obstacle row shares the approach band.
    var reservedCoinLane = activeCoinLaneAt(st, absZ);
    if (reservedCoinLane >= 0) {
      lanes = lanes.filter(function (lane) { return lane !== reservedCoinLane; }).concat([reservedCoinLane]);
    }

    var row = [];
    for (var k = 0; k < nBlock; k++) {
      var lane = lanes[k];
      var kindRoll = r();
      var kind;
      // Felix 2.0: jump-over (LOW) and slide-under (HIGH) get a STABLE share
      // at every difficulty, so the run always mixes true jump + duck
      // obstacles instead of collapsing to lane-switchers late in the level.
      //   LOW 18% · HIGH 18% · remaining 64% split across the enemy cast.
      var pLow = 0.18, pHigh = 0.18;
      if (kindRoll < pLow) kind = K.LOW;
      else if (kindRoll < pLow + pHigh) kind = K.HIGH;
      else {
        var er = (kindRoll - pLow - pHigh) / (1 - pLow - pHigh); // 0..1
        if (er < 0.25) kind = K.DOUBLE;
        else if (er < 0.45) kind = K.BLOCK;
        else if (er < 0.65) kind = K.PEPE;
        else if (er < 0.82) kind = K.BAMBOO;
        else kind = K.MOLT;
      }
      var spawned = { id: st.obstacleSeq++, z: absZ, lane: lane, kind: kind, hit: false,
        phaseSeed: st.obstacleSeq * 0.37 };
      if (kind === K.MOLT) {
        // Reuse the existing Moltling slot: deterministic visual family only,
        // never an extra actor or denser row.
        spawned.moltVariant = (spawned.id % 2 === 0) ? 'red-axe' : 'blue-trident';
      }
      row.push(spawned);
    }

    if (nBlock === 2) {
      // Guarantee at least one open lane: if both cells are switch-lane walls
      // (BLOCK/DOUBLE/PEPE/BAMBOO/MOLT), demote one to a jumpable stinger bar.
      var wallKinds = [K.BLOCK, K.DOUBLE, K.PEPE, K.BAMBOO, K.MOLT];
      var wallCount = row.filter(function (o) {
        return wallKinds.indexOf(o.kind) >= 0;
      }).length;
      if (wallCount === 2) {
        row[0].kind = K.LOW;
      }
    }
    // Exactly one switch-lane enemy per z-column may attack. Assign this only
    // after row normalization so demoted jump hazards cannot remain attackers.
    var attackerAssigned = false;
    row.forEach(function (ob) {
      var eligible = ENEMY.ATTACK_KINDS.indexOf(ob.kind) >= 0;
      ob.state = eligible ? 'idle' : 'none';
      ob.atkLane = ob.lane;
      ob.attackT = 0;
      ob.attackable = eligible && !attackerAssigned;
      if (ob.attackable) attackerAssigned = true;
    });
    return row;
  }

  function routeSafeSpawnZ(st, absZ) {
    // Resolve both response bands to a fixed point. Pits are already in the
    // obstacle list for jar routing; this keeps generated enemy/static rows
    // out of the complete pit approach as well.
    for (var pass = 0; pass < 12; pass++) {
      var before = absZ;
      for (var i = 0; i < st.bannerPlan.length; i++) {
        if (!st.bannerPlan[i].active) continue;
        var gateDistance = st.bannerPlan[i].distance;
        if (Math.abs(absZ - gateDistance) < L.GATE_HAZARD_CLEAR)
          absZ = gateDistance + L.GATE_HAZARD_CLEAR;
      }
      for (var p = 0; p < st.pitPlan.length; p++) {
        var pitDistance = st.pitPlan[p].distance;
        if (Math.abs(absZ - pitDistance) < L.PIT_HAZARD_CLEAR)
          absZ = pitDistance + L.PIT_HAZARD_CLEAR;
      }
      if (absZ === before) break;
    }
    return absZ;
  }

  function spawnNext(st) {
    if (st.distance - st.segStart >= L.SEG_LEN) {
      st.segStart = st.distance;
      st.wideInSegment = 0;
      st.consecutiveFull = 0;
    }
    if (st.nextSpawnZ < st.distance) st.nextSpawnZ = st.distance + 10;
    var absZ = st.nextSpawnZ;
    absZ = routeSafeSpawnZ(st, absZ);
    st.nextSpawnZ = absZ;
    // The last stretch belongs to the destination. Stop every hostile producer
    // early enough for existing actors to pass visibly before the hive arrives.
    if (absZ >= L.LEVEL1_GOAL - L.FINAL_RUNWAY) {
      st.nextSpawnZ = L.LEVEL1_GOAL + L.SPAWN_AHEAD + 1;
      return;
    }
    var row = makeRow(st, absZ);
    // One signature elite replaces an existing actor: no extra row or density.
    // Prefer a single-actor beat; after 760 m, reduce a wide row rather than
    // risking a run with no elite encounter.
    if (!st.x1xEliteSpawned && absZ >= L.X1X_ELITE_MIN_DIST &&
        (row.length === 1 || absZ >= 760)) {
      if (row.length > 1) row = row.slice(0, 1);
      row[0].kind = K.X1X;
      row[0].state = 'idle';
      row[0].atkLane = row[0].lane;
      row[0].attackT = 0;
      row[0].attackable = true;
      st.x1xEliteSpawned = true;
    }
    row.forEach(function (o) { st.stats.rows++; });
    st.obstacles = st.obstacles.concat(row);

    var wide = row.length >= L.MAX_OBST_PER_ROW;
    if (wide) {
      st.wideInSegment++;
      st.consecutiveFull++;
    } else {
      st.consecutiveFull = 0;
    }

    // Felix 2.0: fair, action-aware spacing. The gap between rows is computed
    // in TIME (converted to distance at top speed), so a duck can always be
    // cleared before a jump/wall behind it arrives. A row containing HIGH
    // (slide) needs the longer recovery; a wide row needs a little more.
    var needsSlide = row.some(function (o) { return o.kind === K.HIGH; });
    var gapTime = needsSlide ? L.GAP_TIME_AFTER_SLIDE : L.GAP_TIME_BASE;
    if (wide) gapTime += 0.12;
    var gap = Math.max(L.MIN_CLEAR_DIST, gapTime * L.MAX_SPEED_FOR_GAP *
      (st.campaign ? st.campaign.rowGapScale : 1));
    st.lastRowNeedsSlide = needsSlide;
    st.nextSpawnZ = absZ + gap;

    while (st.obstacles.length > 0 && st.obstacles[0].z < st.distance - 10) st.obstacles.shift();
  }

  function update(st, dt) {
    if (st.dead) {
      st.deadT += dt;
      return;
    }
    if (st.pitFalling) {
      // Dedicated Mario-style fall: freeze the route at the chasm edge while
      // the renderer drops the Bee below road level. Only after the animation
      // finishes do we respawn beyond the far lip or enter game over.
      st.time += dt;
      st.pitFallT = Math.min(L.PIT_FALL_DUR, st.pitFallT + dt);
      st.speed = 0;
      st.boosting = false;
      if (st.pitFallT >= L.PIT_FALL_DUR) {
        st.pitFalling = false;
        if (st.pitFallFatal) {
          st.pitFallComplete = true;
          st.dead = true;
          st.deadT = 0;
          st.stats.deaths++;
          st.deathBy = K.PIT;
        } else {
          st.distance = Math.max(st.distance,
            st.pitFallZ + L.PIT_HIT_HALF_DEPTH + L.PIT_RESPAWN_CLEAR);
          st.pitFallT = 0;
          st.hitInvuln = Math.max(st.hitInvuln, L.HIT_INVULN);
          st.speedScale = 1;
          st.speed = runSpeedAt(st);
        }
      }
      return;
    }
    if (st.levelComplete) {
      // Level finished: freeze the sim (world stops, no more spawning,
      // no more collisions). The renderer shows the completion overlay.
      return;
    }
    st.time += dt;
    flushLaneBuffer(st, dt);
    if (st.hitInvuln > 0) st.hitInvuln = Math.max(0, st.hitInvuln - dt);
    if (st.starT > 0) st.starT = Math.max(0, st.starT - dt);
    if (st.shieldT > 0) st.shieldT = Math.max(0, st.shieldT - dt);
    if (st.stagger > 0) st.stagger = Math.max(0, st.stagger - dt);
    if (st.lastHitPulse > 0) st.lastHitPulse = Math.max(0, st.lastHitPulse - dt);
    updateEnemyAttacks(st, dt);
    // HB1: speed 14 * difficulty ramp (ramp = progress^1.45, progress = dist/4900);
    // prototype uses dist/600 with ACCEL 0.6 -> same floor 24, cap 56.
    var baseSpeed = speedForDistance(st.distance, st.campaign);
    // HB1 parity: boost = held key + meter > 0. Boosting during a hit
    // stagger still drains the meter but does NOT override the impact
    // slowdown — the hit response is authoritative.
    var boostHeld = !!(st._actions && st._actions.boost);
    st.boosting = boostHeld && !st.dead && st.boost > 0;
    if (st.stagger > 0) {
      // Authoritative hit impact: briefly interrupt forward momentum and keep
      // the Bee in a short, bounded stagger. Lane control, jump, and slide remain
      // available, but the visible run speed is reduced for the hit.
      st.speedScale = L.HIT_SPEED_DROP;
      st.speed = runSpeedAt(st);
      if (st.boosting) st.boost = Math.max(0, st.boost - L.BOOST_DRAIN_RATE * dt);
      else st.boost = Math.min(L.BOOST_MAX, st.boost + L.BOOST_REGEN_RATE * dt);
    } else if (st.speedScale > 1) {
      // Smooth recovery back to the current bounded running speed.
      st.speedScale = Math.max(1, st.speedScale - L.HIT_RECOVER_RATE * dt);
      if (st.speedScale < 1.0005) st.speedScale = 1;
      st.speed = runSpeedAt(st);
      if (st.boosting) st.speed *= L.BOOST_MULTIPLIER;
      if (st.boosting) { st.boostTime += dt; st.boost = Math.max(0, st.boost - L.BOOST_DRAIN_RATE * dt); }
      else st.boost = Math.min(L.BOOST_MAX, st.boost + L.BOOST_REGEN_RATE * dt);
    } else if (st.boosting) {
      st.speed = baseSpeed * L.BOOST_MULTIPLIER;
      st.boostTime += dt;
      st.boost = Math.max(0, st.boost - L.BOOST_DRAIN_RATE * dt);
    } else {
      st.speed = baseSpeed;
      st.boost = Math.min(L.BOOST_MAX, st.boost + L.BOOST_REGEN_RATE * dt);
    }
    // Banner honey drag is authoritative after ordinary speed composition.
    // It nearly stops forward motion but never enters the damage/life path.
    if (st.gateBumpT > 0) st.speed *= L.GATE_BUMP_DROP;
    var prevDist = st.distance;
    st.distance += st.speed * dt;
    st.gateBumpT = Math.max(0, st.gateBumpT - dt);
    st.gateImpactT = Math.max(0, st.gateImpactT - dt);
    if (st.gateImpactT <= 0) st.gateImpactIndex = -1;
    // Seeded banners are shared with the renderer. Standing/jumping through a
    // crossing causes the honey slowdown; sliding under remains safe.
    if (!st.dead && !st.sliding && st.gateBumpT <= 0) {
      for (var gk = 0; gk < st.bannerPlan.length; gk++) {
        if (!st.bannerPlan[gk].active) continue;
        var gz = st.bannerPlan[gk].distance;
        var gateX = laneXOf(st.bannerPlan[gk].lane);
        var contactDistance = gz - L.GATE_PANEL_Z;
        var crossedBannerBody =
          contactDistance + L.GATE_HIT_HALF_DEPTH >= prevDist &&
          contactDistance - L.GATE_HIT_HALF_DEPTH <= st.distance;
        if (crossedBannerBody &&
            Math.abs(lanePositionOf(st) - gateX) < L.GATE_HIT_HALF_WIDTH) {
          // Hold at the fabric's leading face on the contact tick instead of
          // visually stepping through it before the slowdown begins.
          var bannerFront = contactDistance - L.GATE_HIT_HALF_DEPTH;
          st.distance = Math.min(st.distance, Math.max(prevDist, bannerFront));
          st.speed *= L.GATE_BUMP_DROP;
          st.gateBumpT = L.GATE_BUMP_DUR;
          st.lastGateBumpAt = st.time;
          st.gateBump = true;
          st.gateImpactIndex = gk;
          st.gateImpactT = L.GATE_IMPACT_DUR;
          st.gateImpactSide = st.lastMoveDir || (gk % 2 ? 1 : -1);
          st.stats.gateBumps = (st.stats.gateBumps || 0) + 1;
          break;
        }
      }
    }

    // Felix 2.0 segment goals: crossing a 250 m boundary banks the bonus when
    // enough coins were collected inside it; then the next (harder) goal starts.
    if (!st.levelComplete) {
      var gSeg = (L.SEG_GOAL_COINS + L.SEG_GOAL_RAMP * Math.floor(st.segGoalStart / L.SEG_GOAL_DIST));
      gSeg = Math.min(L.SEG_GOAL_MAX, gSeg);
      while (st.distance >= st.segGoalStart + L.SEG_GOAL_DIST) {
        var gBonus = L.SEG_GOAL_BONUS + L.SEG_GOAL_BONUS_RAMP * Math.floor(st.segGoalStart / L.SEG_GOAL_DIST);
        if ((st.segGoalCoins || 0) >= gSeg) {
          st.score += gBonus;
          st.segGoalComplete = true;       // renderer reads + clears
          st.segGoalBonus = gBonus;
        }
        st.segGoalStart += L.SEG_GOAL_DIST;
        st.segGoalCoins = 0;
      }
    }

    // Reaching the hive ends the run, but it is only a successful delivery
    // when at least 100 ordinary jars were actually collected. Score bonuses
    // and the 2x power-up never inflate this authoritative count.
    if (st.distance >= L.LEVEL1_GOAL && !st.levelComplete) {
      st.levelComplete = true;
      st.deliveryComplete = st.coins >= L.LEVEL_HONEY_REQUIRED;
      st.deliveryFailed = !st.deliveryComplete;
      // Completion is an immediate simulation boundary. Do not continue into
      // spawning, collision, pickup, or score work on the crossing tick. This
      // also preserves spawn-cursor monotonicity when a test or lag recovery
      // supplies an unusually large dt.
      return;
    }

    if (st.laneAnim < 1) st.laneAnim = clamp(st.laneAnim + dt / L.LANE_SWITCH_DUR, 0, 1);
    if (st.airborne) {
      st.airT += dt / L.JUMP_DUR;
      if (st.airT >= 1) {
        st.airT = 0; st.airborne = false;
        // HB1: buffered jump fires on landing
        if (st.jumpBuffer > 0 && !st.sliding) {
          st.airborne = true; st.airT = 0;
          st.jumpBuffer = 0;
          st.stats.jumps++;
        }
      }
    }
    // HB1: jump buffer decays; expired buffer is dropped
    if (st.jumpBuffer > 0 && !st.airborne) {
      st.jumpBuffer -= dt;
      if (st.jumpBuffer <= 0) st.jumpBuffer = 0;
    }
    if (st.sliding) {
      st.slideT += dt;
      if (st.slideT >= L.SLIDE_DUR) st.sliding = false;
    }
    if (st.multiActive) {
      st.multiT -= dt;
      if (st.multiT <= 0) st.multiActive = false;
    }

    while (st.nextSpawnZ < st.distance + L.SPAWN_AHEAD) {
      spawnNext(st);
    }

    var px = lanePositionOf(st);
    // Felix improvements: pickup magnet. Free (non-formation) pickups that are
    // inside the collection z-band and nearly touching the Bee (within 1.4
    // world units of the player's current x) snap onto the lane the Bee is
    // currently occupying, so a coin the Bee visibly "grazes" is collected on
    // the same tick instead of slipping past. Snapping only inside the z-band
    // keeps distant spawns on their authored lane and leaves full-row
    // formation strategy untouched.
    for (var pm = st.pickups.length - 1; pm >= 0; pm--) {
      var pmk = st.pickups[pm];
      if (pmk.row || pmk.healthRow || pmk.specialDrop || pmk.got) continue;
      var ahead = pmk.z - st.distance;
      if (Math.abs(ahead) <= L.MAGNET_RANGE) {
        var near = Math.abs(px - laneXOf(pmk.lane));
        if (near < L.MAGNET_X) {
          // Lanes sit at x = -2, 0, +2 (laneXOf(l) = (l-1)*2)
          var snapLane = clamp(Math.round((px - laneXOf(0)) / L.LANE_WIDTH), 0, L.LANES - 1);
          pmk.lane = snapLane;
        }
      }
    }
    for (var i = st.obstacles.length - 1; i >= 0; i--) {
      var ob = st.obstacles[i];
      if (ob.hit || ob.spent) continue;
      // HB1 port (Slice 2): successful dodge/clear — an unhit obstacle that
      // has fully passed behind the player grants swarm separation (+1.05).
      // Evaluated first so obstacles just behind the player are credited
      // even on the same tick they exit the collision band.
      if (!ob.cleared && ob.z < st.distance - 0.9) {
        ob.cleared = true;
        st.stats.dodges++;
        // Felix improvements: consecutive clean dodges pay out. Each CLEAR
        // (an unhit obstacle that passes behind the Bee) advances the streak;
        // every CLEAN_RUN_EVERY in a row awards CLEAN_RUN_BONUS. The hit path
        // in kill() resets the streak, so the reward only accrues for
        // genuinely clean running.
        st.dodgeStreak++;
        if (st.dodgeStreak >= L.CLEAN_RUN_EVERY) {
          st.dodgeStreak = 0;
          st.score += L.CLEAN_RUN_BONUS;
          st.dodgeFlash = true; // renderer: banner + ding, then clears
        }
        // HB1 port (Slice 2): credit separation only for obstacles that were
        // actually close enough to threaten the player (reaction band), not
        // for obstacles that spawn far ahead and simply pass behind.
        if (ob.z > st.distance - ENEMY.REACTION_DIST - 10) {
          st.swarmDistance = clamp(st.swarmDistance + 1.05,
            L.SWARM_MIN_DIST, L.SWARM_MAX_DIST);
        }
        continue;
      }
      var inObstacleBand = ob.kind === K.PIT
        ? (ob.z + L.PIT_HIT_HALF_DEPTH >= prevDist &&
           ob.z - L.PIT_HIT_HALF_DEPTH <= st.distance)
        : Math.abs(ob.z - st.distance) <= 0.7;
      if (inObstacleBand) {
        if (st.hitInvuln > 0 && ob.kind !== K.PIT) {
          // A same-row sibling may overlap during HB1's recovery window. Spend
          // it without draining another life or awarding a dodge.
          if (collides(st, ob)) { ob.hit = true; ob.spent = true; }
          continue;
        }
        if (collides(st, ob)) {
          ob.hit = true;
          ob.spent = true; // explicit hit/cleared response: no more threats
          if (ob.kind === K.PIT) beginPitFall(st, ob);
          else if (hasPowerProtection(st)) st.powerBlocked = true;
          else kill(st, ob);
          return;
        }
      }
    }

    for (var p = st.pickups.length - 1; p >= 0; p--) {
      var pk = st.pickups[p];
      if (!pk.got && Math.abs(pk.z - st.distance) <= 0.8) {
        var pkx = laneXOf(pk.lane);
        var dx = px - pkx;
        var dh = jumpHeight(st) - (pk.y || 0);
        if (Math.abs(dx) < L.PICKUP_R && Math.abs(dh) < L.PICKUP_R) {
          pk.got = true;
          st.pickups.splice(p, 1);
          if (pk.kind === P.COIN) {
            var mult = st.multiActive ? 2 : 1;
            st.score += 25 * mult;
            st.coins++;
            st.stats.coins++;
            st.segGoalCoins = (st.segGoalCoins || 0) + 1;
          } else if (pk.kind === P.HONEY) {
            // Felix improvements: stacking jars extend the 2x window instead
            // of resetting it — each jar tops the timer back up to 6s, capped
            // at MULTI_MAX_T so the multiplier can't be farmed indefinitely.
            st.multiActive = true;
            st.multiT = Math.min(L.MULTI_MAX_T,
              (st.multiT || 0) + 6);
            st.score += 50;
          } else if (pk.kind === P.HEALTH) {
            var livesBeforeHealth = st.lives;
            st.lives = Math.min(L.MAX_LIVES, st.lives + 1);
            st.stats.health = (st.stats.health || 0) + 1;
            st.healthCollected = true;
            if (st.lives > livesBeforeHealth) {
              st.healthGained = (st.healthGained || 0) + 1;
            }
          } else if (pk.kind === P.STAR) {
            st.starT = L.STAR_DURATION;
            st.starCollected = true;
          } else if (pk.kind === P.SHIELD) {
            st.shieldT = L.SHIELD_DURATION;
            st.shieldCollected = true;
          }
          // HB1 port (Slice 2+4): per-coin swarm separation + full-row
          // completion event. Completing a formation's coins grants a
          // visible swarm retreat (+1.5) and the rowComplete flag for the
          // renderer (banner + burst).
          if (pk.row && pk.formationId) {
            st.swarmDistance = clamp(st.swarmDistance + 0.12,
              L.SWARM_MIN_DIST, L.SWARM_MAX_DIST);
            var fr = st.coinRows && st.coinRows[pk.formationId];
            if (fr && pk.kind === P.COIN) {
              fr.got++;
              if (fr.got >= fr.total && !fr.complete) {
                fr.complete = true;
                st.rowComplete = true;      // renderer clears after reading
                st.rowCompleteId = pk.formationId;
                st.rowCompleteT = st.time;
                // Felix 2.0: full rows pay a bonus — the toast shows it.
                var rowBonus = 25 * fr.total * (st.multiActive ? 2 : 1);
                st.score += rowBonus;
                st.rowCompleteBonus = rowBonus;
                st.swarmDistance = clamp(st.swarmDistance + 1.5,
                  L.SWARM_MIN_DIST, L.SWARM_MAX_DIST);
              }
            }
          }
        }
      }
      if (pk.z < st.distance - 10) st.pickups.splice(p, 1);
    }

    st.score += st.speed * dt * (st.multiActive ? 2 : 1) * 0.5;

    /* ---------------- Pass 5: deliberate aligned coin rows ----------------
       Replaces the random 3-5 coin trickle with aligned rows of 4-6 coins:
       - Each row occupies ONE lane for its entire length (aligned, no lane
         drift across the row).
       - Cadence: one row every COIN_ROW_CADENCE seconds (distance-based so
         it is deterministic at any speed).
       - The lane is chosen so the row sits on a SAFE route: it avoids any
         lane holding an obstacle in the row's z-window, and falls back to
         an open lane of the nearest obstacle row. With MAX_OBST_PER_ROW=2
         at most 2 lanes can be blocked, so a safe lane always exists.
       - The window ends before the next obstacle row so the row reaches the
         interaction band (pickup radius ~1.15 + travel time > 0.4s at max
         speed) and is collectable through trusted steering.
       Local score collectibles only — no token/reward economics changed. */
    if (st.coinRowTimer === undefined) st.coinRowTimer = 0;
    st.coinRowTimer -= dt;
    // Distance pacing distributes the finite offer across the whole route.
    // The explicit first row remains the steering tutorial; later rows become
    // due only as route progress catches up with the 125-jar budget.
    var deliveryWindow = Math.max(1, L.LEVEL1_GOAL - L.FINAL_RUNWAY);
    var pacedOffer = Math.min(L.LEVEL_HONEY_OFFERED,
      Math.floor(clamp((st.distance + L.COIN_ROW_AHEAD) / deliveryWindow, 0, 1) *
        L.LEVEL_HONEY_OFFERED));
    var firstRowDue = !(st.rowSeq > 0);
    if ((firstRowDue || st.honeyOffered < pacedOffer) &&
        st.honeyOffered < L.LEVEL_HONEY_OFFERED) {
      if (spawnCoinRow(st)) st.coinRowTimer = L.COIN_ROW_CADENCE;
    }

    // Seeded support is generous early and tapers with campaign difficulty.
    // Hearts remain visible at full health; collecting at the cap is harmless.
    for (var supportIndex = 0; supportIndex < st.supportPlan.length; supportIndex++) {
      var support = st.supportPlan[supportIndex];
      if (support.spawned || st.distance + L.SUPPORT_SPAWN_AHEAD < support.z) continue;
      var supportZ = Math.max(support.z, st.distance + L.SUPPORT_MIN_LEAD);
      // Once a readable forward placement would pass the final support point,
      // expire the schedule. A missed drop is preferable to pop-in behind the
      // player or a pickup that appears after the destination hive.
      if (supportZ > L.FINAL_HEART_Z) {
        support.spawned = true;
        support.expired = true;
        continue;
      }
      var spawned = support.kind === P.HEALTH
        ? spawnHealthRow(st, support, supportZ)
        : spawnSpecialDrop(st, support.kind, supportZ);
      if (spawned) support.spawned = true;
    }
  }

  function safeSpecialLane(st, baseZ, endZ) {
    var blocked = [false, false, false];
    for (var i = 0; i < st.obstacles.length; i++) {
      var ob = st.obstacles[i];
      if (ob.hit || ob.spent || ob.z < baseZ - L.SPECIAL_DROP_HAZARD_CLEAR ||
          ob.z > endZ + L.SPECIAL_DROP_HAZARD_CLEAR) continue;
      if (ob.kind === K.PIT || ENEMY.ATTACK_KINDS.indexOf(ob.kind) >= 0) {
        blocked[0] = blocked[1] = blocked[2] = true;
      } else if (ob.lane >= 0 && ob.lane < L.LANES) blocked[ob.lane] = true;
    }
    var startLane = Math.floor(st.healthRng() * L.LANES);
    for (var step = 0; step < L.LANES; step++) {
      var candidate = (startLane + step) % L.LANES;
      if (!blocked[candidate]) return candidate;
    }
    return -1;
  }

  function spawnSpecialDrop(st, kind, targetZ) {
    if (st.pickups.length >= L.MAX_PICKUPS) return false;
    var baseZ = targetZ === undefined ? st.distance + L.SPECIAL_DROP_AHEAD : targetZ;
    var lane = safeSpecialLane(st, baseZ, baseZ);
    if (lane < 0) return false;
    st.pickups.push({
      id: st.pickupSeq++, z: baseZ, lane: lane, kind: kind,
      y: 0, got: false, specialDrop: true
    });
    return true;
  }

  function spawnHealthRow(st, support, targetZ) {
    support = support || {};
    var min = support.min === undefined ? L.HEALTH_ROW_MIN : support.min;
    var max = support.max === undefined ? L.HEALTH_ROW_MAX : support.max;
    var count = min + Math.floor(st.healthRng() * (max - min + 1));
    if (L.MAX_PICKUPS - st.pickups.length < count) return false;
    var baseZ = targetZ !== undefined ? targetZ :
      (support.z === undefined ? st.distance + L.HEALTH_ROW_AHEAD : support.z);
    var endZ = baseZ + (count - 1) * L.HEALTH_ROW_SPACING;
    var blocked = [false, false, false];
    for (var i = 0; i < st.obstacles.length; i++) {
      var ob = st.obstacles[i];
      if (ob.hit || ob.spent || ob.z < baseZ - L.HEALTH_ROW_HAZARD_CLEAR ||
          ob.z > endZ + L.HEALTH_ROW_HAZARD_CLEAR) continue;
      if (ob.kind === K.PIT || ENEMY.ATTACK_KINDS.indexOf(ob.kind) >= 0) {
        blocked[0] = blocked[1] = blocked[2] = true;
      } else if (ob.lane >= 0 && ob.lane < L.LANES) {
        blocked[ob.lane] = true;
      }
    }
    var startLane = Math.floor(st.healthRng() * L.LANES);
    var lane = -1;
    for (var step = 0; step < L.LANES; step++) {
      var candidate = (startLane + step) % L.LANES;
      if (!blocked[candidate]) { lane = candidate; break; }
    }
    if (lane < 0) return false;
    var formationId = 'h' + (++st.healthRowSeq);
    for (var h = 0; h < count; h++) {
      st.pickups.push({
        id: st.pickupSeq++, z: baseZ + h * L.HEALTH_ROW_SPACING,
        lane: lane, kind: P.HEALTH, y: 0, got: false,
        healthRow: true, finalHeart: !!support.finalHeart,
        formationId: formationId
      });
    }
    return true;
  }

  function offerCanPartition(total) {
    if (total === 0) return true;
    for (var rows = Math.ceil(total / L.COIN_ROW_MAX);
         rows <= Math.floor(total / L.COIN_ROW_MIN); rows++) {
      if (total >= rows * L.COIN_ROW_MIN && total <= rows * L.COIN_ROW_MAX) return true;
    }
    return false;
  }

  // Deterministically spawn one aligned coin row on a safe lane.
  // HB1 port (Slice 4): formation id + threat-free approach band + push-forward
  // retry + lane guidance + full-row completion event.
  function spawnCoinRow(st) {
    // HB1 cadence: rows are scheduled in the update loop by distance; here we
    // only pick lane + length + place. The approach band must be threat-free.
    var remainingOffer = L.LEVEL_HONEY_OFFERED - (st.honeyOffered || 0);
    if (remainingOffer <= 0) return;
    var validCounts = [];
    for (var count = L.COIN_ROW_MIN; count <= L.COIN_ROW_MAX && count <= remainingOffer; count++) {
      if (offerCanPartition(remainingOffer - count)) validCounts.push(count);
    }
    if (!validCounts.length) return false;
    var n = validCounts[Math.floor(st.rng() * validCounts.length)];
    // Formation creation is atomic. Never consume an id, advance the route,
    // or record a partial row while old pickups still occupy the bounded pool.
    if (L.MAX_PICKUPS - st.pickups.length < n) return false;
    var rowLen = (n - 1) * L.COIN_ROW_SPACING;
    // Reserve through the furthest possible optional bonus jar too; otherwise
    // a safe mandatory row could still append a bonus over the chasm edge.
    var routeLen = rowLen + L.COIN_ROW_SPACING + 3.5;

    // Threat-free lane selection: scan the approach band starting well ahead,
    // advancing (pushing forward) until a lane with NO obstacle in the row's
    // z-window is found. With MAX_OBST_PER_ROW=2 at most 2 lanes are blocked,
    // so a safe lane always exists within a few bands.
    var firstRow = !st.rowSeq;
    var baseZ = st.distance + (firstRow ? 22 : L.COIN_ROW_AHEAD);
    if (st.lastCoinRowEnd !== undefined) {
      baseZ = Math.max(baseZ, st.lastCoinRowEnd + L.COIN_ROW_SWITCH_GAP);
    }
    var lane = -1;
    var tries = 0;
    // Lane guidance: alternate away from the previous row's lane so rows
    // steer the player through encounters (strategic variation).
    var prevLane = st.lastCoinRowLane;
    var preferredOrder = firstRow ? [1, 0, 2] :
      [0, 1, 2].filter(function (l) { return l !== prevLane; })
        .concat([prevLane === undefined ? 1 : prevLane]);
    for (tries = 0; tries < L.COIN_ROW_MAX_GAP * 3 && lane < 0; tries++) {
      var z0 = baseZ + tries * 8;
      var z1 = z0 + routeLen;
      // `nextSpawnZ` is the authored obstacle horizon. Deferring here prevents
      // a future enemy row from being generated through a jar corridor.
      if (Number.isFinite(st.nextSpawnZ) && z1 + 6 > st.nextSpawnZ) break;
      var blocked = {};
      for (var q = 0; q < st.obstacles.length; q++) {
        var o2 = st.obstacles[q];
        // Reserve a full ±6-unit approach margin. Enemy bodies can begin a
        // feint from their spawn lane before locking another lane; the wider
        // band prevents that readable windup from crossing the coin corridor.
        // A roaming attacker can choose or revise its target after this row is
        // scheduled. Treat its complete z-band as unavailable and push the
        // jar corridor forward. A full-road pit also blocks every lane; other
        // static jump/slide hazards block only their actual lane. This makes
        // the 100-jar route independent of future attacks and forced gaps.
        var pitRouteMargin = L.PIT_HIT_HALF_DEPTH + 2;
        var inRouteBand = o2.kind === K.PIT
          ? (o2.z >= z0 - pitRouteMargin && o2.z < z1 + pitRouteMargin)
          : (o2.z >= z0 - 6 && o2.z < z1 + 6);
        if (inRouteBand) {
          if (o2.kind === K.PIT) {
            for (var pitLane = 0; pitLane < L.LANES; pitLane++) blocked[pitLane] = true;
          } else if (ENEMY.ATTACK_KINDS.indexOf(o2.kind) >= 0) {
            for (var enemyLane = 0; enemyLane < L.LANES; enemyLane++) blocked[enemyLane] = true;
          } else blocked[o2.lane] = true;
        }
      }
      for (var pi = 0; pi < preferredOrder.length && lane < 0; pi++) {
        if (!blocked[preferredOrder[pi]]) lane = preferredOrder[pi];
      }
      if (lane >= 0) baseZ = z0;
    }
    if (lane < 0) return false;
    st.lastCoinRowLane = lane;

    // Stable formation id: every coin in this row shares rowSeq.
    var fid = st.rowSeq = (st.rowSeq || 0) + 1;
    var spawned = 0;
    for (var g = 0; g < n; g++) {
      st.pickups.push({
        id: st.pickupSeq++,
        z: baseZ + g * L.COIN_ROW_SPACING,
        lane: lane,
        kind: P.COIN,
        y: 0,
        got: false,
        row: true,
        formationId: 'f' + fid
      });
      st.honeyOffered++;
      spawned++;
    }
    // Occasionally append bonus honey jars after the row. Deliberately not
    // part of the coin formation (row readability/completion = coins only).
    // Two jars ride long rows; one jar on short rows, at a higher roll.
    var jarChance = n >= 8 ? 0.4 : 0.22;
    if (st.rng() < jarChance && st.pickups.length < L.MAX_PICKUPS) {
      st.pickups.push({
        id: st.pickupSeq++,
        z: baseZ + n * L.COIN_ROW_SPACING,
        lane: lane,
        kind: P.HONEY,
        y: 0,
        got: false,
        row: false
      });
      // Long rows earn a second jar a little further out.
      if (n >= 8 && st.pickups.length < L.MAX_PICKUPS) {
        st.pickups.push({
          id: st.pickupSeq++,
          z: baseZ + n * L.COIN_ROW_SPACING + 3.5,
          lane: lane,
          kind: P.HONEY,
          y: 0,
          got: false,
          row: false
        });
      }
    }
    // Track formation size for completion detection.
    if (!st.coinRows) st.coinRows = {};
    var rowEnd = baseZ + Math.max(0, spawned - 1) * L.COIN_ROW_SPACING;
    st.lastCoinRowEnd = rowEnd;
    st.coinRows['f' + fid] = {
      total: spawned, got: 0, lane: lane, z: baseZ, zEnd: rowEnd,
      spawnDistance: st.distance
    };
    // NB: honey jar (if spawned) is tracked separately; completion counts coins.
    return true;
  }

  function hasPowerProtection(st) {
    return st.starT > 0 || st.shieldT > 0;
  }

  function beginPitFall(st, ob) {
    st.lives = Math.max(0, st.lives - 1);
    st.damageTaken++;
    st.stats.hits++;
    st.lastHitBy = K.PIT;
    st.hitInvuln = L.HIT_INVULN;
    st.lastHitPulse = 0;
    st.stagger = 0;
    st.speedScale = 1;
    st.speed = 0;
    st.boosting = false;
    st.airborne = false;
    st.airT = 0;
    st.jumpBuffer = 0;
    st.sliding = false;
    st.pitFalling = true;
    st.pitFallT = 0;
    st.pitFallZ = ob.z;
    st.pitFallFatal = st.lives <= 0;
    st.pitFallComplete = false;
    st.stats.hitStreak = 0;
    st.dodgeStreak = 0;
    var penalty = 2.8 + difficulty(st.distance) * 1.42;
    st.swarmDistance = clamp(st.swarmDistance - penalty,
      L.SWARM_MIN_DIST, L.SWARM_MAX_DIST);
  }

  function kill(st, ob) {
    st.lives = Math.max(0, st.lives - 1);
    st.damageTaken++;
    st.stats.hits++;
    st.hitInvuln = L.HIT_INVULN;
    st.lastHitPulse = L.HIT_STAGGER; // renderer impact feedback window
    st.lastHitBy = ob.kind;
    if (st.lives > 0) {
      // Nonfatal collision response: the Bee visibly absorbs the impact.
      // The stagger only affects forward speed; lane switching, jump, and
      // slide continue to work while the recovery timer runs.
      st.stagger = L.HIT_STAGGER;
      st.speedScale = L.HIT_SPEED_DROP;
      st.speed = runSpeedAt(st);
      if (st.boosting) st.boost = Math.max(0, st.boost - L.BOOST_DRAIN_RATE * (1 / 120));
    } else {
      // Death is still handled by the existing death overlay/camera logic.
      st.stagger = 0;
      st.speedScale = 1;
      st.lastHitPulse = 0;
    }
    // HB1 port (Slice 2): unshielded collision sharply closes the swarm.
    var penalty = 2.8 + difficulty(st.distance) * 1.42;
    st.swarmDistance = clamp(st.swarmDistance - penalty,
      L.SWARM_MIN_DIST, L.SWARM_MAX_DIST);
    st.stats.hitStreak = 0;
    // Felix improvements: a hit breaks the clean-run streak.
    st.dodgeStreak = 0;
    if (st.lives <= 0) {
      st.dead = true;
      st.deadT = 0;
      st.stats.deaths++;
      st.deathBy = ob.kind;
    }
  }

  function applySwarmCatch(st) {
    if (st.dead || st.levelComplete || st.hitInvuln > 0) return false;
    if (hasPowerProtection(st)) {
      st.powerBlocked = true;
      st.swarmCaught = false;
      st.swarmDistance = Math.max(st.swarmDistance, L.SWARM_RESET_DIST);
      return false;
    }
    st.lives = Math.max(0, st.lives - 1);
    st.damageTaken++;
    st.stats.hits++;
    st.swarmCatchCount++;
    st.swarmCaught = true;
    st.hitInvuln = L.SWARM_CATCH_INVULN;
    st.lastHitPulse = L.SWARM_CATCH_STAGGER;
    st.lastHitBy = K.SWARM;
    st.combo = 1;
    st.score = Math.max(0, st.score - L.SWARM_CATCH_SCORE_PENALTY);
    st.swarmDistance = L.SWARM_RESET_DIST;
    st.dodgeStreak = 0;
    st.stats.hitStreak = 0;
    if (st.lives > 0) {
      st.stagger = L.SWARM_CATCH_STAGGER;
      st.speedScale = L.HIT_SPEED_DROP;
      st.speed = runSpeedAt(st);
    } else {
      st.dead = true;
      st.deadT = 0;
      st.stagger = 0;
      st.speedScale = 1;
      st.lastHitPulse = 0;
      st.stats.deaths++;
      st.deathBy = K.SWARM;
    }
    return true;
  }

  /* HB1 port (Slice 2): swarm-distance economy.
     One authoritative swarmDistance, updated by explicit gameplay events:
       - natural pursuit: closes over time (0.18 + pursuit*0.38 units/s)
       - boost: escape speed 4.1 (retreats)
       - collision/hit: sharp close (kill() applies the penalty)
       - successful dodge/clear: +1.05 separation
       - full coin row: +1.5 separation (rowComplete event)
       - per-coin: +0.12 (HB1 parity, minor)
       - catch at 1.15: life loss, 2s immunity, stagger, score penalty,
         then reset to 8.5 separation (authoritative HB1 consequence)
     Clamped to [SWARM_MIN_DIST, SWARM_MAX_DIST].
     The renderer renders position/scale/lateral-follow from this value. */
  function swarmVisibilityFor(distance, wasOnscreen) {
    return wasOnscreen
      ? distance < L.SWARM_EXIT_DIST
      : distance <= L.SWARM_REENTER_DIST;
  }

  function updateSwarm(st, dt) {
    if (st.dead || st.levelComplete || st.pitFalling) return;
    st.swarmCaught = false;
    if (st.swarmLaunchT > 0) {
      // Gameplay events run earlier in this tick. Preserve their delta from the
      // prior authored launch baseline instead of overwriting hits/rewards with
      // the next absolute interpolation sample.
      var priorLaunchT = 1 - st.swarmLaunchT / L.SWARM_LAUNCH_DUR;
      var priorLaunchEase = priorLaunchT * priorLaunchT * (3 - 2 * priorLaunchT);
      var priorLaunchDistance = lerp(L.SWARM_LAUNCH_START_DIST, L.SWARM_START_DIST, priorLaunchEase);
      var eventDelta = st.swarmDistance - priorLaunchDistance;
      st.swarmLaunchT = Math.max(0, st.swarmLaunchT - dt);
      var launchT = 1 - st.swarmLaunchT / L.SWARM_LAUNCH_DUR;
      var launchEase = launchT * launchT * (3 - 2 * launchT);
      st.swarmDistance = clamp(
        lerp(L.SWARM_LAUNCH_START_DIST, L.SWARM_START_DIST, launchEase) + eventDelta,
        L.SWARM_MIN_DIST, L.SWARM_MAX_DIST
      );
      st.swarmOnscreen = swarmVisibilityFor(st.swarmDistance, st.swarmOnscreen !== false);
      st.swarmClosing = false;
      return;
    }
    // HB1 difficultyProfiles: pursuit scales with run progress 0.5 -> 1.0.
    var pursuitRate = 0.5 + difficulty(st.distance) * 0.5;
    // Reward events push the swarm away, but a spring toward the authored start
    // distance prevents good play from parking it at the far clamp for the rest
    // of the run. This preserves HB1's visible close/retreat rhythm.
    var rewardOvershoot = Math.max(0, st.swarmDistance - L.SWARM_START_DIST);
    var closingSpeed = 0.18 + pursuitRate * 0.38 + rewardOvershoot * 0.72;
    var boostEscape = st.boosting ? 4.1 : 0;
    st.swarmDistance = clamp(
      st.swarmDistance + (boostEscape - closingSpeed) * dt,
      L.SWARM_MIN_DIST, L.SWARM_MAX_DIST
    );
    st.swarmOnscreen = swarmVisibilityFor(st.swarmDistance, st.swarmOnscreen !== false);
    if (st.swarmDistance <= L.SWARM_CATCH_DIST && st.hitInvuln <= 0) {
      applySwarmCatch(st);
    }
    st.swarmClosing = st.swarmDistance < L.SWARM_CATCH_DIST + 4;
  }

  function simulate(st, dt, actions) {
    st._actions = actions || {};
    if (actions && actions.left) { trySwitch(st, -1); actions.left = false; }
    if (actions && actions.right) { trySwitch(st, +1); actions.right = false; }
    if (actions && actions.jump) { tryJump(st); actions.jump = false; }
    if (actions && actions.slide) { trySlide(st); actions.slide = false; }
    update(st, dt);
    st._actions = undefined;

    /* HB1 port (Slice 2): swarm distance economy.
       One authoritative st.swarmDistance drives the Hive Swarm pursuit.
       Events that modify it:
         - ordinary run: net closure over time (0.18+pursuit*0.38 u/s closing
           vs boost escape 4.1 u/s)
         - successful obstacle dodge/clear: +1.05 separation
         - unshielded hit (kill): sharp closure via difficulty-scaled penalty
         - full coin row completion: +1.5 separation (rowComplete event)
       The renderer maps this single value to position/scale/lateral-follow
       so every event is perceptible in ordinary play. */
    if (st.swarmDistance === undefined) st.swarmDistance = L.SWARM_START_DIST;
    updateSwarm(st, dt);
  }

  function rowIsSolvable(st, row) {
    var states = [];
    for (var lane = 0; lane < 3; lane++) {
      states.push({ lane: lane, airborne: false, sliding: false });
      states.push({ lane: lane, airborne: true, airT: 0.5, sliding: false });
      states.push({ lane: lane, airborne: false, sliding: true });
    }
    for (var i = 0; i < states.length; i++) {
      var s = states[i];
      var fake = {
        dead: false, lane: s.lane, laneAnim: 1, laneFrom: 0,
        airborne: s.airborne, airT: s.airT || 0, sliding: s.sliding, slideT: 0
      };
      var ok = true;
      for (var j = 0; j < row.length; j++) {
        if (collides(fake, row[j])) { ok = false; break; }
      }
      if (ok) return true;
    }
    return false;
  }

  function verifyNoImpossibleRows(st, rows) {
    for (var i = 0; i < rows.length; i++) {
      if (!rowIsSolvable(st, rows[i])) return { ok: false, index: i, row: rows[i] };
    }
    return { ok: true };
  }

  var api = {
    L: L, K: K, P: P, ENEMY: ENEMY, campaignSeed: 0x48423230,
    rng: rng, clamp: clamp, lerp: lerp, campaignForWave: campaignForWave,
    waveSeed: waveSeed, makeBannerPlan: makeBannerPlan,
    makePitPlan: makePitPlan,
    newState: newState, laneXOf: laneXOf, lanePositionOf: lanePositionOf,
    enemyXOf: enemyXOf, enemyZOffset: enemyZOffset, enemyScaleFor: enemyScaleFor,
    enemyYOf: enemyYOf, enemyStateOf: enemyStateOf, adaptiveTargetLane: adaptiveTargetLane,
    updateEnemyAttacks: updateEnemyAttacks, enemyTimingFor: enemyTimingFor,
    enemyAggressionFor: enemyAggressionFor,
    swarmVisibilityFor: swarmVisibilityFor,
    speedForDistance: speedForDistance, difficulty: difficulty,
    tryJump: tryJump, trySlide: trySlide, trySwitch: trySwitch,
    jumpHeight: jumpHeight, collides: collides, playerBox: playerBox,
    makeRow: makeRow, spawnNext: spawnNext, update: update, simulate: simulate,
    rowIsSolvable: rowIsSolvable, verifyNoImpossibleRows: verifyNoImpossibleRows,
    TAU: TAU
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.HONEYB2 = api;
})(typeof self !== 'undefined' ? self : this);
