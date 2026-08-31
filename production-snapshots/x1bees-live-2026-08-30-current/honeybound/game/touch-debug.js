(function(){
  var log = [];
  var registered = false;
  function register(){
    if (registered) return;
    var dbg = window.__debug;
    if (!dbg) return;
    dbg.getTouchLog = function(){ return log; };
    dbg.clearTouchLog = function(){ log.length = 0; };
    // Expose the live swipe threshold the game uses (38 - sensitivity*0.22).
    dbg.getSwipeThreshold = function(){
      try {
        var dbg2 = window.__debug;
        var st = dbg2 && dbg2.getState ? dbg2.getState() : null;
        var sens = 64; // phone sensitivity (render.js internal)
        return { threshold: 38 - sens * 0.22, sensitivity: sens, lane: st ? st.lane : null };
      } catch(e) { return null; }
    };
    registered = true;
  }
  // render.js creates window.__debug; retry a few times after DOMContentLoaded
  function tryRegister(n){
    register();
    if (!registered && n > 0) setTimeout(function(){ tryRegister(n - 1); }, 50);
  }
  tryRegister(40);
  var stage = document.getElementById('stage');
  stage.addEventListener('touchmove', function(e){
    register();
    if (e.touches.length !== 1) return;
    var t = e.touches[0];
    log.push({ x: Math.round(t.clientX), y: Math.round(t.clientY) });
    if (log.length > 200) log.shift();
  }, { passive: true, capture: true });
})();
