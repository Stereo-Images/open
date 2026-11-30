// --- START OF SCRIPT ---
/* ============================================================
   OPEN — v1.1.0
   - Lifecycle: bounded voice tracking, tail-aware completion, and cancellable
     teardown; retains the existing mobile background stop policy.
   - Music Updates Applied: 110Hz Floor/415.30Hz Ceiling, 
     0.20 runDensity cap, and Anti-Doubling FM math.
   - Export: live and offline rendering share a planned performance, including
     the live ending and the complete decay of its longest voice.
   ============================================================ */

(() => {
  "use strict";

  // --- ANTI-DOUBLING KILL SWITCH ---
  if (window.__OPEN_PLAYER_KILL__) {
    console.log("Open Player: Stopping previous instance...");
    window.__OPEN_PLAYER_KILL__();
  }

  let disposed = false;
  const removeListeners = [];
  const pendingRecordings = new Map();
  const cancelEncoders = new Set();
  const pendingDownloads = new Set();
  const idleTitle = document.title;
  // Resolve assets from this script, so every listening page shares one player.
  const playerSourceUrl = document.currentScript?.src || new URL('player.js', window.location.href).href;
  const workerUrl = new URL('wav-worker.js?v=1.1.0', playerSourceUrl).href;
  const playerPageUrl = new URL('player.html', playerSourceUrl).href;
  let sharedPerformance = null;
  let exportTitleTimer = null;
  let cancelToneDrag = () => {};
  function listen(target, type, handler, options) {
    if (!target || disposed) return;
    target.addEventListener(type, handler, options);
    removeListeners.push(() => target.removeEventListener(type, handler, options));
  }
  function dispose() {
    if (disposed) return;
    disposed = true;
    removeListeners.splice(0).forEach(remove => remove());
    stopAllManual(true);
    for (const cleanup of pendingRecordings.values()) cleanup();
    for (const cancel of [...cancelEncoders]) cancel();
    for (const cleanup of [...pendingDownloads]) cleanup();
    clearTimeout(exportTitleTimer);
    document.title = idleTitle;
    if (audioContext) {
      try { audioContext.close().catch(() => {}); } catch {}
      audioContext = null;
    }
    cachedImpulseBuffer = null;
    sessionSnapshot = null;
    bridgeAudioEl?.remove();
    bridgeAudioEl = null;
  }
  window.__OPEN_PLAYER_KILL__ = dispose;

  const STATE_KEY = "open_player_settings"; // schema-stable key: don't tie this to the script version
  // Bump when musical planning or synthesis changes. UI-only releases keep this
  // version; unknown versions must never silently play with a different engine.
  // Engine 2 is reserved for the separate tempo experiment. Musical engine
  // identifiers are independent of the public v1.1.0 release number.
  const ENGINE_VERSION = "3";
  const LONG_STUDY_ENGINE = "5";
  const FIXED_COLLECTION_ENGINE = "6";
  const DOMINANT_PEDAL_ENGINE = "7";
  const LOW_PEDAL_ENGINE = "8";
  const BELLS_ONLY_ENGINE = "9";
  const RESTORED_DRONE_ENGINE = "10";
  const DRONE_ARCH_ENGINE = "11";
  const LOUDER_DRONE_ARCH_ENGINE = "12";
  const GRANULAR_DRONE_ENGINE = "13";
  const VARIED_GRANULAR_ENGINE = "14";
  const TEXTURED_DRONE_ENGINE = "15";
  const CONTEXTUAL_DRONE_ENGINE = "16";
  const QUIETER_INTERLUDE_ENGINE = "17";
  const EXACT_MELODY_ENGINE = "18";
  const EVOLVING_INTERLUDE_ENGINE = "19";
  const SWEPT_INTERLUDE_ENGINE = "20";
  const RESTORED_TEMPO_ENGINE = "21";
  const PER_PASS_ARCH_ENGINE = "22";
  const SMOOTH_ORGAN_ENGINE = "23";
  const ORGAN_CHORUS_ENGINE = "24";
  const MIRRORED_STUDY_ENGINE = "25";
  const LONG_ORGAN_ROOM_ENGINE = "26";
  const AUDIBLE_ORGAN_ROOM_ENGINE = "27";
  const PRINCIPAL_PLENUM_ENGINE = "28";
  const SPECTRAL_ORGAN_ENGINE = "29";
  const SUSPENDED_ORGAN_ENGINE = "30";
  const INHERITED_OPENING_ENGINE = "31";
  const GENTLER_OPENING_ENGINE = "32";
  const SLOW_BEATING_ENGINE = "33";
  const SEEDED_OPENING_ENGINE = "34";
  const THEME_PAIR_ENGINE = "35";
  const REFERENCE_THEME_PAIR_ENGINE = "36";
  const SPARSE_THEME_PAIR_ENGINE = "37";
  const ORDINARY_THEME_ENGINE = "38";
  const SEPARATED_MIRROR_ENGINE = "39";
  const GLOBAL_FM_MIRROR_ENGINE = "41";
  const ORDINARY_THEME_ENGINES = new Set([ORDINARY_THEME_ENGINE, SEPARATED_MIRROR_ENGINE, GLOBAL_FM_MIRROR_ENGINE]);
  const THEME_PAIR_ENGINES = new Set([THEME_PAIR_ENGINE, REFERENCE_THEME_PAIR_ENGINE, SPARSE_THEME_PAIR_ENGINE, ...ORDINARY_THEME_ENGINES]);
  const G22_OPTIONS = Object.freeze({wideTempo: true, maxBpm: 15, separatedInterludes: true,
    perPassInterludes: true, fixedInterludeHarmony: true, preserveBackgroundDrones: true});
  const G21_OPTIONS = Object.freeze({wideTempo: true, maxBpm: 15, separatedInterludes: true});
  const G20_OPTIONS = Object.freeze({wideTempo: true, separatedInterludes: true});
  const DRONE_TEXTURES = Object.freeze({
    cloud: Object.freeze({ family: "cloud", name: "Slow cloud",
      grainMin: 0.25, grainMax: 0.45, density: 24, densityDepth: 0, densityRate: 0,
      timingJitter: 0.8, attackFraction: 0.5, positionCenter: 8, positionDepth: 3,
      positionRate: 0.025, spray: 0.5, width: 0.35, amplitudeVariation: 0.15,
      phaseAligned: false, playbackRate: 1, outputGain: 10 ** (-3.0128377749274318 / 20) }),
    breathing: Object.freeze({ family: "breathing", name: "Breathing ribbons",
      grainMin: 0.18, grainMax: 0.32, density: 15, densityDepth: 0.6, densityRate: 0.18,
      timingJitter: 0.35, attackFraction: 0.8, positionCenter: 9, positionDepth: 5,
      positionRate: 0.045, spray: 1, width: 0.65, amplitudeVariation: 0.2,
      phaseAligned: false, playbackRate: 1, outputGain: 10 ** (-2.0113701522015623 / 20) })
  });
  const GRANULAR_DRONE_PROFILE = Object.freeze({ grainMin: 0.08, grainMax: 0.15,
    density: 64, positionRate: 0.035, positionDepth: 1.5, spray: 0.025,
    window: "hann", playbackRate: 1 });
  const GRANULAR_OCCURRENCE_VARIATION = Object.freeze({
    grainRanges: Object.freeze([[0.08, 0.11], [0.10, 0.13], [0.12, 0.15]].map(Object.freeze)),
    positionMin: 8, positionMax: 11, sprayMin: 0.015, sprayMax: 0.035
  });
  const SUPPORTED_ENGINES = new Set(["1", ENGINE_VERSION, "4", LONG_STUDY_ENGINE, FIXED_COLLECTION_ENGINE, DOMINANT_PEDAL_ENGINE, LOW_PEDAL_ENGINE, BELLS_ONLY_ENGINE, RESTORED_DRONE_ENGINE, DRONE_ARCH_ENGINE, LOUDER_DRONE_ARCH_ENGINE, GRANULAR_DRONE_ENGINE, VARIED_GRANULAR_ENGINE, TEXTURED_DRONE_ENGINE, CONTEXTUAL_DRONE_ENGINE, QUIETER_INTERLUDE_ENGINE, EXACT_MELODY_ENGINE, EVOLVING_INTERLUDE_ENGINE, SWEPT_INTERLUDE_ENGINE, RESTORED_TEMPO_ENGINE, PER_PASS_ARCH_ENGINE, SMOOTH_ORGAN_ENGINE, ORGAN_CHORUS_ENGINE, MIRRORED_STUDY_ENGINE, LONG_ORGAN_ROOM_ENGINE, AUDIBLE_ORGAN_ROOM_ENGINE, PRINCIPAL_PLENUM_ENGINE, SPECTRAL_ORGAN_ENGINE, SUSPENDED_ORGAN_ENGINE, INHERITED_OPENING_ENGINE, GENTLER_OPENING_ENGINE, SLOW_BEATING_ENGINE, SEEDED_OPENING_ENGINE]);

  for (const engine of THEME_PAIR_ENGINES) SUPPORTED_ENGINES.add(engine);

  // New performances hold one collection for every duration. Versioned replays
  // select their original engine, independently of the current length control.
  function defaultEngine(duration, seed = null) {
    return duration === "long"
      ? seed == null || /^5[0-9a-f]{16}$/i.test(seedHex(seed))
        ? GLOBAL_FM_MIRROR_ENGINE : SEPARATED_MIRROR_ENGINE
      : SLOW_BEATING_ENGINE;
  }

  function seedHex(seed) { return typeof seed === "string" ? seed.toLowerCase() : seed.toString(16).padStart(8, "0"); }

  // One text seed carries the form marker and two complete 32-bit words.
  // 0: compact immediate mirror; 1: saved walking immediate mirror;
  // 2: walking theme with an organ interlude before its mirror.
  // Keep it as text: converting the complete seed to Number loses information.
  function decodeLongSeed(seed) {
    const text = seedHex(seed);
    if (/^[0-9a-f]{8}$/.test(text)) {
      const word = parseInt(text, 16);
      return {construction:0, melodySeed:word, performanceSeed:word};
    }
    if (!/^[012][0-9a-f]{16}$/.test(text)) throw new Error("Invalid Long seed");
    return {construction:Number(text[0]), melodySeed:parseInt(text.slice(1,9),16),
      performanceSeed:parseInt(text.slice(9),16)};
  }

  function drawPerformanceSeed(duration) {
    // Ordinary Long performances use compact eleven-note themes only.
    // Both independent 32-bit words remain unrestricted. Marker 5 selects
    // the whole-piece FM arch; saved markers 0/1/2 keep their original form.
    const words = new Uint32Array(duration === "long" ? 2 : 1);
    if (globalThis.crypto?.getRandomValues) globalThis.crypto.getRandomValues(words);
    else for (let i=0;i<words.length;i++) words[i]=Math.floor(Math.random()*0x100000000);
    return duration === "long" ? `5${seedHex(words[0])}${seedHex(words[1])}` : words[0];
  }

  function validateReplay(record) {
    if (!SUPPORTED_ENGINES.has(record.engine))
      throw new Error("This saved performance is not supported. Check that you copied the complete replay link or filename.");
    if (record.baseEngine != null && (record.engine !== SLOW_BEATING_ENGINE
        || record.baseEngine === SLOW_BEATING_ENGINE || !SUPPORTED_ENGINES.has(record.baseEngine)))
      throw new Error("The saved performance's original recipe is invalid. Copy the complete replay link or filename.");
    const extendedSeed = /^[0125][0-9a-f]{16}$/i.test(record.seed || "");
    if (!/^[0-9a-f]{8}$/i.test(record.seed || "") && !extendedSeed)
      throw new Error("Enter a complete eight- or seventeen-character seed.");
    if (extendedSeed && (!ORDINARY_THEME_ENGINES.has(record.baseEngine ?? record.engine)
        || (record.seed[0] === "2" && (record.baseEngine ?? record.engine) !== SEPARATED_MIRROR_ENGINE)
        || ((record.seed[0] === "5") !== ((record.baseEngine ?? record.engine) === GLOBAL_FM_MIRROR_ENGINE))))
      throw new Error("This Long seed requires its complete current replay settings.");
    const tone = Number(record.tone), sampleRate = Number(record.sampleRate);
    if (!Number.isInteger(tone) || tone < 110 || tone > 200)
      throw new Error("The replay root tone must be a whole number from 110 to 200 Hz.");
    if (!["short", "long"].includes(record.duration))
      throw new Error("The replay length must be short or long.");
    if ((["4", LONG_STUDY_ENGINE, INHERITED_OPENING_ENGINE, GENTLER_OPENING_ENGINE, SEEDED_OPENING_ENGINE].includes(record.baseEngine ?? record.engine)
        || THEME_PAIR_ENGINES.has(record.baseEngine ?? record.engine)) && record.duration !== "long")
      throw new Error("This saved performance requires Long. Check its original replay link or filename.");
    if (record.sampleRate != null && (!Number.isInteger(sampleRate) || sampleRate < 3000 || sampleRate > 384000))
      throw new Error("The replay sample rate is invalid.");
    return { seed: extendedSeed ? record.seed.toLowerCase() : parseInt(record.seed, 16), tone, duration: record.duration,
      engine: record.engine, sampleRate: record.sampleRate == null ? null : sampleRate,
      ...(record.baseEngine != null ? {baseEngine: record.baseEngine} : {}) };
  }

  function parseReplayQuery(params) {
    const keys = ["seed", "tone", "length", "engine", "rate"];
    if (keys.some(key => params.getAll(key).length !== 1) || params.getAll("base").length > 1)
      throw new Error("The replay link is incomplete or contains duplicate settings. Copy the complete original link.");
    return validateReplay({ seed: params.get("seed"), tone: params.get("tone"),
      duration: params.get("length"), engine: params.get("engine"), sampleRate: params.get("rate"), baseEngine: params.get("base") });
  }

  function parseReplayInput(value) {
    const input = value.trim();
    if (/^(?:https?|file):\/\//i.test(input)) {
      let url;
      try { url = new URL(input); } catch { throw new Error("The replay link is invalid."); }
      return parseReplayQuery(url.searchParams);
    }
    // A new export is its own compact replay record. Accept names with or
    // without .wav and browser download suffixes; keep seed/settings strict.
    const filename = input.replace(/\.(?:wav|mp3|flac|m4a)$/i, "");
    const file = filename.match(/^open-run-([0125][0-9a-f]{16}|[0-9a-f]{8})-[0-9a-z]+-g([0-9]+)(?:-b([0-9]+))?-([0-9]+)hz-(short|long|infinite)-([0-9]+)sr-[0-9]+(?: ?\([0-9]+\))?$/i);
    if (file) return validateReplay({ seed: file[1], engine: file[2], baseEngine: file[3], tone: file[4],
      duration: file[5].toLowerCase(), sampleRate: file[6] });
    const legacy = filename.match(/^open-run-([0-9a-f]{8})-[0-9a-z]+-[0-9]+(?: ?\([0-9]+\))?$/i);
    const seed = legacy ? legacy[1] : input;
    const extended = /^[0125][0-9a-f]{16}$/i.test(seed);
    if (!/^[0-9a-f]{8}$/i.test(seed) && !extended)
      throw new Error("Paste a complete seed, an Open WAV filename, or a replay link.");
    // Older open-run names use engine 1 by convention. Complete seed markers
    // preserve the form, even without the engine stored in a filename or link.
    return { ...validateReplay({ seed, engine: legacy ? "1" : extended
        ? seed[0] === "5" ? GLOBAL_FM_MIRROR_ENGINE
          : seed[0] === "2" ? SEPARATED_MIRROR_ENGINE : ORDINARY_THEME_ENGINE
        : $("songDuration")?.value === "long" ? THEME_PAIR_ENGINE : SLOW_BEATING_ENGINE,
      tone: $("tone")?.value ?? "110",
      duration: extended ? "long" : $("songDuration")?.value ?? "short" }),
      partial: true, legacy: !!legacy };
  }

  function replayLink(snapshot) {
    const url = new URL(playerPageUrl);
    url.search = new URLSearchParams({ seed: seedHex(snapshot.seed), tone: String(snapshot.tone),
      length: snapshot.duration, engine: snapshot.engine, rate: String(snapshot.sampleRate),
      ...(snapshot.baseEngine != null ? {base: snapshot.baseEngine} : {}) }).toString();
    return url.href;
  }

  function exportFilename(snapshot, timestamp) {
    const base = snapshot.baseEngine != null ? `-b${snapshot.baseEngine}` : "";
    return `open-run-${snapshot.runId}-g${snapshot.engine}${base}-${snapshot.tone}hz-${snapshot.duration}-${snapshot.sampleRate}sr-${timestamp}.wav`;
  }

  function replayStatus(message) {
    if (disposed) return;
    const status = $("replayStatus");
    if (status) status.textContent = message;
    announce(message);
  }

  function updateReplayControls() {
    if ($("replayLast")) $("replayLast").disabled = !sessionSnapshot;
    if ($("copyReplay")) $("copyReplay").disabled = !sessionSnapshot;
    if ($("exportWav")) $("exportWav").disabled = !sessionSnapshot || isExporting;
  }

  async function replayFromUI() {
    try {
      const record = parseReplayInput($("replayInput")?.value || "");
      await startPerformance(record);
    } catch (error) { replayStatus(error.message); }
  }

  async function replayLastPerformance() {
    if (disposed || !sessionSnapshot) return;
    const { seed, tone, duration, sampleRate, engine, baseEngine } = sessionSnapshot;
    // Rebuild from the saved settings and seed. Edited controls and the
    // Revisit field belong to other runs.
    return startPerformance({ seed, tone, duration, sampleRate, engine, baseEngine });
  }

  async function copyReplayLink() {
    if (disposed || !sessionSnapshot) return;
    const snapshot = sessionSnapshot, link = replayLink(snapshot);
    try {
      await navigator.clipboard.writeText(link);
      if (!disposed && snapshot === sessionSnapshot) {
        $("replayLinkFallback").hidden = true;
        replayStatus("Replay link copied.");
      }
    } catch {
      if (disposed || snapshot !== sessionSnapshot) return;
      const fallback = $("replayLink");
      $("replayLinkFallback").hidden = false;
      fallback.value = link;
      fallback.focus();
      fallback.select();
      replayStatus("Copy the selected replay link.");
    }
  }

  function loadReplayLink() {
    const params = new URLSearchParams(window.location.search);
    if (!["seed", "tone", "length", "engine", "rate", "base"].some(key => params.has(key))) return;
    $("revisit").open = true;
    $("replayInput").value = window.location.href;
    try {
      const record = parseReplayQuery(params);
      applyControls({ tone: record.tone, songDuration: record.duration });
      sharedPerformance = record;
      updateSharedControls();
      replayStatus(`Shared performance ${seedHex(record.seed)} ready. Press Play this performance to listen.`);
    } catch (error) { replayStatus(error.message); }
  }

  function updateSharedControls() {
    const pending = !!sharedPerformance;
    const form = $("songForm"), actions = $("playActions");
    // A shared performance is the first action, before editable settings.
    // Move the actual controls so visual and keyboard order stay together.
    if (form && actions) {
      if (pending) form.prepend(actions);
      else if (actions.classList.contains("shared-ready")) form.append(actions);
    }
    if ($("playNow")) $("playNow").textContent = pending ? "Play this performance" : "Play";
    if ($("playActions")) $("playActions").classList.toggle("shared-ready", pending);
    if ($("newPerformance")) $("newPerformance").hidden = !pending;
    if ($("sharedHelp")) $("sharedHelp").hidden = !pending;
    if ($("replayLast")) $("replayLast").hidden = pending;
    if ($("stop")) $("stop").hidden = pending;
  }

  // =========================
  // TUNING
  // =========================
  const MELODY_FLOOR_HZ   = 110.00; // A2 
  const MELODY_CEILING_HZ = 415.30; // G#4 
  const DRONE_FLOOR_HZ    = 87.31;  // F2
  const DRONE_GAIN_MULT   = 0.70;
  const MASTER_VOL        = 0.30;
  const REVERB_RETURN_LEVEL = 0.80;

  // Scheduler
  const LOOKAHEAD = 1.5;
  const SCHEDULER_INTERVAL_MS = 80;
  const MAX_EVENTS_PER_TICK = 900;

  // Global flag for mobile hard reset
  let closeCtxAfterStop = false;

  // =========================
  // UTILS
  // =========================
  const $ = (id) => document.getElementById(id);

  function clampFreqMin(freq, floorHz) {
    while (freq < floorHz) freq *= 2;
    return freq;
  }
  function clamp01(x) { return Math.max(0, Math.min(1, x)); }

  function announce(msg) {
    if (disposed) return;
    const live = $("playerStatus");
    if (!live) return;
    if (live._lastMsg === msg) return;
    live._lastMsg = msg;
    live.textContent = msg;
  }

  function isTypingTarget(el) {
    if (!el) return false;
    const tag = (el.tagName || "").toUpperCase();
    return (tag === "INPUT" && el.type !== "range") || tag === "TEXTAREA" || el.isContentEditable === true;
  }

  // =========================
  // DEVICE DETECTION
  // =========================
  function isPlayerPage() { return !!$("playNow"); }

  function isMobileDevice() {
    const ua = navigator.userAgent || "";
    const isBasicMobile = /iPhone|iPad|iPod|Android/i.test(ua);
    const isIPadOS = (navigator.maxTouchPoints > 0) && /Macintosh/i.test(ua);
    return isBasicMobile || isIPadOS;
  }

  // =========================
  // STATE & CONTROLS
  // =========================
  function loadState() { try { return JSON.parse(localStorage.getItem(STATE_KEY)); } catch { return null; } }
  function saveState(state) { try { localStorage.setItem(STATE_KEY, JSON.stringify(state)); } catch {} }

  function readControls() {
    return {
      songDuration: $("songDuration")?.value ?? "short",
      tone: $("tone")?.value ?? "110",
      updatedAt: Date.now()
    };
  }

  function applyControls(state) {
    const sd = $("songDuration");
    const tone = $("tone");

    if (sd) {
      const saved = state?.songDuration != null ? String(state.songDuration) : "short";
      const migrated = ({ "60": "short", "300": "short", "600": "long", "1800": "long" })[saved];
      const v = migrated || saved;
      sd.value = new Set(["short", "long"]).has(v) ? v : "short";
    }

    let toneVal = 110;
    if (state?.tone != null) {
      const n = Number(state.tone);
      if (Number.isFinite(n)) toneVal = Math.max(110, Math.min(200, n));
    }
    if (tone) tone.value = String(toneVal);
    syncToneControl();
  }

  function syncToneControl() {
    const tone = $("tone");
    if (!tone) return;
    const value = Number(tone.value);
    if ($("hzReadout")) $("hzReadout").textContent = tone.value;
    tone.setAttribute("aria-valuetext", `${tone.value} hertz`);
    const angle = -135 + ((value - 110) / 90) * 270;
    $("toneDial")?.style.setProperty("--tone-angle", `${angle}deg`);
  }

  function toneChanged() {
    syncToneControl();
    saveState(readControls());
  }

  function initializeToneDial() {
    const tone = $("tone");
    if (!tone || !$("toneDial")) return;
    let drag = null;
    const finish = (event) => {
      if (!drag || (event?.pointerId != null && event.pointerId !== drag.id)) return;
      const id = drag.id;
      drag = null;
      if (tone.hasPointerCapture(id)) tone.releasePointerCapture(id);
    };
    cancelToneDrag = finish;
    removeListeners.push(finish);
    listen(tone, "pointerdown", (event) => {
      if (tone.disabled || drag || event.isPrimary === false || event.button !== 0) return;
      // Suppress the native horizontal range jump; keep its keyboard/AT behavior.
      event.preventDefault();
      tone.focus({ preventScroll: true });
      tone.setPointerCapture(event.pointerId);
      drag = { id: event.pointerId, y: event.clientY, value: Number(tone.value) };
    });
    listen(tone, "pointermove", (event) => {
      if (!drag || event.pointerId !== drag.id) return;
      if (tone.disabled) { finish(event); return; }
      event.preventDefault();
      // Two vertical CSS pixels per hertz, clamped to the existing tone range.
      const value = Math.max(110, Math.min(200, Math.round(drag.value + (drag.y - event.clientY) / 2)));
      if (String(value) === tone.value) return;
      tone.value = String(value);
      toneChanged();
    });
    for (const type of ["pointerup", "pointercancel", "lostpointercapture", "blur"])
      listen(tone, type, finish);
    listen(tone, "click", (event) => event.preventDefault());
  }

  function setButtonState(state) {
    const playBtn = $("playNow");
    const stopBtn = $("stop");
    const toneInput = $("tone");
    const durationInput = $("songDuration");
    const playing = (state === "playing");

    if (playBtn) {
      playBtn.classList.toggle("filled", playing);
      playBtn.setAttribute("aria-pressed", playing ? "true" : "false");
    }
    if (stopBtn) {
      stopBtn.classList.toggle("filled", !playing);
      stopBtn.setAttribute("aria-pressed", playing ? "false" : "true");
    }
    if (playing) cancelToneDrag();
    if (toneInput) toneInput.disabled = playing;
    if (durationInput) durationInput.disabled = playing;

    announce(playing ? "Playing" : "Stopped");
  }

  // =========================
  // AUDIO CORE
  // =========================
  let audioContext = null;
  let bus = null;
  let bridgeAudioEl = null;
  let teardownTimer = null;
  let cleanupInterval = null;
  let startRequest = 0;
  const activeVoices = new Set();
  // Allow the per-voice lowpass to settle before disconnecting its output.
  const VOICE_SETTLE_SECONDS = 0.1;

  function registerVoice(ctx, nodes, endTime) {
    if (ctx !== audioContext || !bus) return;
    activeVoices.add({ nodes, releaseAt: endTime + VOICE_SETTLE_SECONDS });
    bus.lastVoiceEnd = Math.max(bus.lastVoiceEnd, endTime + VOICE_SETTLE_SECONDS);
  }

  function cleanupFinishedVoices() {
    if (!audioContext || !bus) return;
    const now = audioContext.currentTime;
    for (const voice of activeVoices) {
      if (now < voice.releaseAt) continue;
      for (const node of voice.nodes) {
        try { node.disconnect(); } catch {}
        activeNodes.delete(node);
      }
      activeVoices.delete(voice);
    }
    // Use the audio clock: a suspended context must not lose its pending tail.
    if (isEndingNaturally && now >= bus.lastVoiceEnd + bus.tailSeconds) {
      stopAllManual(true);
    }
  }

  // Active node tracking
  const activeNodes = new Set();

  function trackNode(ctx, n) {
    if (n && ctx === audioContext) activeNodes.add(n);
    return n;
  }

  function killAllActiveNodes(now = 0) {
    for (const n of Array.from(activeNodes)) {
      try { n.stop?.(now); } catch {}
      try { n.disconnect?.(); } catch {}
      activeNodes.delete(n);
    }
    activeVoices.clear();
  }

  let cachedImpulseBuffer = null;

  function ensureAudioContext() {
    if (audioContext && audioContext.state !== "closed") return;
    const Ctx = window.AudioContext || window.webkitAudioContext;
    audioContext = new Ctx();
  }

  function ensureBridge() {
    if (bridgeAudioEl) return;
    bridgeAudioEl = document.createElement("audio");
    bridgeAudioEl.id = "open-airplay-bridge";
    bridgeAudioEl.setAttribute("playsinline", "true");
    bridgeAudioEl.setAttribute("aria-hidden", "true");
    bridgeAudioEl.loop = true;
    bridgeAudioEl.muted = false; // Keep the audio bridge active.
    Object.assign(bridgeAudioEl.style, {
      position: "fixed", width: "1px", height: "1px", opacity: "0.01",
      left: "-9999px", zIndex: "-1", pointerEvents: "none"
    });
    document.body.appendChild(bridgeAudioEl);
  }

  function createImpulseResponse(ctx, seed = 0, cache = true) {
    if (cache && cachedImpulseBuffer && cachedImpulseBuffer.sampleRate === ctx.sampleRate) return cachedImpulseBuffer;

    const duration = 10.0; // same tail length on mobile and desktop, per artist preference

    const decay = 2.8, rate = ctx.sampleRate;
    const length = Math.floor(rate * duration);
    const impulse = ctx.createBuffer(2, length, rate);
    const r = mulberry32((seed ^ 0xC0FFEE) >>> 0);
    for (let ch = 0; ch < 2; ch++) {
      const data = impulse.getChannelData(ch);
      for (let i = 0; i < length; i++) {
        data[i] = (r() * 2 - 1) * Math.pow(1 - i / length, decay);
      }
    }
    if (cache) cachedImpulseBuffer = impulse;
    return impulse;
  }

  // Parallel coloration, upstream of the existing reverb.
  // Slow independent LFOs move the filter centers throughout each note.
  function createMovingResonators(ctx, input, output, endTime, directOutput, startTime = ctx.currentTime) {
    const nodes = [], lfos = [];
    const own = node => { nodes.push(node); return node; };
    const dispose = () => {
      for (const lfo of lfos) { try { lfo.stop(ctx.currentTime); } catch {} }
      for (const node of nodes) { try { node.disconnect(); } catch {} }
    };
    try {
      const blend = own(ctx.createGain());
      blend.gain.value = 0.18; // Per band; bandpass peaks remain unity at their centers.
      blend.connect(output);
      // Expose the same moving overtones directly, without adding a second bank
      // or changing the original pre-reverb route. Both follow the existing send.
      if (directOutput) blend.connect(directOutput);
      const start = startTime;
      for (const [frequency, speed, depth] of [
        [420, 0.037, 480], [1050, 0.023, 600], [2400, 0.017, 420]
      ]) {
        const filter = own(ctx.createBiquadFilter());
        filter.type = "bandpass";
        filter.frequency.value = frequency;
        filter.Q.value = 3;
        const lfo = own(ctx.createOscillator());
        lfos.push(lfo);
        lfo.type = "sine";
        lfo.frequency.value = speed;
        const modulation = own(ctx.createGain());
        modulation.gain.value = depth; // Cents, so movement is proportional to pitch.
        lfo.connect(modulation);
        modulation.connect(filter.detune);
        input.connect(filter);
        filter.connect(blend);
        lfo.start(start);
        if (Number.isFinite(endTime)) lfo.stop(endTime);
      }
      return {
        // At the lowest center (~318 Hz), Q=3 rings out well within this allowance.
        tailSeconds: 0.1,
        dispose
      };
    } catch (error) {
      dispose();
      throw error;
    }
  }

  const spatialStates = new WeakMap();
  function initializeNoteDrift(ctx, seed) {
    spatialStates.set(ctx, { random: mulberry32((seed ^ 0x57E2E0) >>> 0), nodes: [] });
  }

  // One trajectory per note, shared by its FM partials and both output paths.
  function createNoteDrift(ctx, destination, wetSend, time, duration, plannedPan) {
    const state = spatialStates.get(ctx);
    const random = state.random;
    const pan = trackNode(ctx, ctx.createStereoPanner());
    const level = trackNode(ctx, ctx.createGain());
    level.gain.value = Math.SQRT2; // Preserve the mono voice's centered level.
    pan.pan.setValueAtTime(0, time);
    const target = plannedPan === undefined ? choosePan(random) : plannedPan;
    if (target !== null) pan.pan.linearRampToValueAtTime(target, time + duration);
    pan.connect(level);
    level.connect(destination);
    level.connect(wetSend);
    registerVoice(ctx, [pan, level], time + duration);
    if (ctx !== audioContext) state.nodes.push(pan, level);
    return pan;
  }

  function disposeNoteDrift(ctx) {
    const state = spatialStates.get(ctx);
    if (state) for (const node of state.nodes) node.disconnect();
    spatialStates.delete(ctx);
    interludeEffectStates.delete(ctx);
    organEffectStates.delete(ctx);
    longOrganEffectStates.delete(ctx);
    audibleOrganEffectStates.delete(ctx);
  }

  function teardownBusHard() {
    clearTimeout(teardownTimer);
    teardownTimer = null;
    clearInterval(cleanupInterval);
    cleanupInterval = null;
    if (!audioContext || !bus) return;
    try { bus.masterGain.gain.cancelScheduledValues(audioContext.currentTime); } catch {}
    try { bus.masterGain.gain.setValueAtTime(0, audioContext.currentTime); } catch {}

    killAllActiveNodes(audioContext.currentTime);
    bus.resonators?.dispose();
    disposeNoteDrift(audioContext);

    try { bus.reverbReturn.disconnect(); } catch {}
    try { bus.reverbSend.disconnect(); } catch {}
    try { bus.reverbPreDelay.disconnect(); } catch {}
    try { bus.reverbNode.disconnect(); } catch {}
    try { bus.reverbLP.disconnect(); } catch {}
    try { bus.masterGain.disconnect(); } catch {}
    try { bus.streamDest.disconnect(); } catch {}
    bus.streamDest.stream.getTracks().forEach(track => track.stop());

    // Release the bridge stream to prevent lingering iOS audio hardware activity.
    if (bridgeAudioEl?.srcObject) {
      try { bridgeAudioEl.pause(); } catch {}
      try { bridgeAudioEl.srcObject.getTracks().forEach(t => t.stop()); } catch {}
      try { bridgeAudioEl.srcObject = null; } catch {}
    }

    bus = null;
  }

  function buildMixBus(seed = sessionSeed) {
    ensureAudioContext();
    teardownBusHard();

    // Own each allocation immediately: setup can fail before `bus` exists.
    const nodes = [];
    const own = node => { nodes.push(node); return node; };
    let resonators;
    try {
      const masterGain = own(audioContext.createGain());
      masterGain.gain.value = MASTER_VOL;
      masterGain.connect(audioContext.destination);

      const streamDest = own(audioContext.createMediaStreamDestination());
      masterGain.connect(streamDest);

      const reverbPreDelay = own(audioContext.createDelay(0.1));
      reverbPreDelay.delayTime.value = 0.015;

      const reverbNode = own(audioContext.createConvolver());
      reverbNode.buffer = createImpulseResponse(audioContext);

      const reverbLP = own(audioContext.createBiquadFilter());
      reverbLP.type = "lowpass";
      reverbLP.frequency.value = 4200;
      reverbLP.Q.value = 0.7;

      const reverbSend = own(audioContext.createGain());
      reverbSend.gain.value = 0.0;

      const reverbReturn = own(audioContext.createGain());
      reverbReturn.gain.value = REVERB_RETURN_LEVEL;

      // Schedule the whole performance ahead of the current render quantum.
      const origin = audioContext.currentTime + 0.05;
      initializeNoteDrift(audioContext, seed);
      reverbSend.connect(reverbPreDelay);
      resonators = createMovingResonators(audioContext, reverbSend, reverbPreDelay, undefined, masterGain, origin);
      reverbPreDelay.connect(reverbNode);
      reverbNode.connect(reverbLP);
      reverbLP.connect(reverbReturn);
      reverbReturn.connect(masterGain);

      bus = {
        origin, masterGain, reverbSend, reverbReturn, streamDest,
        reverbPreDelay, reverbNode, reverbLP, resonators,
        lastVoiceEnd: audioContext.currentTime,
        tailSeconds: reverbNode.buffer.duration + reverbPreDelay.delayTime.value + 0.25 + resonators.tailSeconds
      };
      cleanupInterval = setInterval(cleanupFinishedVoices, 250);

      ensureBridge();
      bridgeAudioEl.srcObject = streamDest.stream;
    } catch (error) {
      clearInterval(cleanupInterval);
      cleanupInterval = null;
      resonators?.dispose();
      disposeNoteDrift(audioContext);
      for (const node of nodes) {
        try { node.disconnect(); } catch {}
        if (node.stream) for (const track of node.stream.getTracks()) track.stop();
      }
      bus = null;
      throw error;
    }
  }

  // =========================
  // LIVE RECORDING
  // =========================
  let mediaRecorder = null;
  let isRecording = false;

  function stopRecording() {
    const recorder = mediaRecorder;
    mediaRecorder = null;
    isRecording = false;
    if (recorder && recorder.state !== "inactive") {
      try { recorder.stop(); } catch {
        pendingRecordings.get(recorder)?.();
        announce("Recording could not be saved");
      }
    }
  }

  function setRecordUI(on) {
    // Recording is a keyboard-only feature (Shift+R), documented in README.md.
    // Feedback stays on the same invisible aria-live channel as everything else
    // rather than adding any visible UI.
    announce(on ? "Recording started" : "Recording saved");
  }

  function toggleRecording() {
    if (disposed || !bus?.streamDest?.stream) return;

    if (isRecording) {
      stopRecording();
      return;
    }
    if (!isPlaying && !isEndingNaturally) return;

    // Each recording owns its asynchronous callbacks, chunks, and MIME type.
    const recordedChunks = [];
    let recorder;
    try {
      const types = ["audio/webm;codecs=opus", "audio/webm", "audio/ogg"];
      const mimeType = types.find(t => window.MediaRecorder && MediaRecorder.isTypeSupported(t)) || "";
      recorder = new MediaRecorder(bus.streamDest.stream, mimeType ? { mimeType } : undefined);
    } catch (e) {
      announce("Recording unavailable in this browser");
      return;
    }

    let failed = false;
    const cleanup = () => {
      recordedChunks.length = 0;
      recorder.ondataavailable = recorder.onerror = recorder.onstop = null;
      pendingRecordings.delete(recorder);
    };
    pendingRecordings.set(recorder, cleanup);
    recorder.ondataavailable = e => { if (e.data.size > 0) recordedChunks.push(e.data); };
    recorder.onerror = () => {
      failed = true;
      if (mediaRecorder === recorder) {
        stopRecording();
        announce("Recording failed");
      }
    };
    recorder.onstop = () => {
      if (mediaRecorder === recorder) {
        mediaRecorder = null;
        isRecording = false;
      }
      if (disposed || !recordedChunks.length) {
        cleanup();
        if (!disposed && !isRecording) announce(failed ? "Recording failed" : "Recording contained no audio");
        return;
      }
      const blob = new Blob(recordedChunks, { type: recorder.mimeType || recordedChunks[0].type || "audio/webm" });
      cleanup();
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      const extension = blob.type.includes("ogg") ? "ogg" : blob.type.includes("mp4") ? "m4a" : "webm";
      a.download = `open-live-${Date.now()}.${extension}`;
      document.body.appendChild(a);
      a.click();
      if (!isRecording) {
        if (failed) announce("Recording failed; partial audio saved");
        else setRecordUI(false);
      }
      setTimeout(() => { try { document.body.removeChild(a); } catch {} URL.revokeObjectURL(url); }, 100);
    };

    try { recorder.start(250); } catch {
      cleanup();
      announce("Recording could not start");
      return;
    }
    mediaRecorder = recorder;
    isRecording = true;
    setRecordUI(true);
  }

  // =========================
  // RNG
  // =========================
  let sessionSeed = 0;
  let rng = Math.random;
  function mulberry32(seed) {
    let a = seed >>> 0;
    return function() {
      a |= 0; a = (a + 0x6D2B79F5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  function setSeed(seed) { sessionSeed = (seed >>> 0); rng = mulberry32(sessionSeed); }
  function rand() { return rng(); }
  function chance(p) { return rand() < p; }

  // =========================
  // MUSICAL STRUCTURE
  // =========================
  function circDist(a, b) { const d = Math.abs(a - b); return Math.min(d, 7 - d); }

  let isPlaying = false;
  let isEndingNaturally = false;
  let timerInterval = null;

  let sessionStartTime = 0;
  let sessionSnapshot = null;
  let liveCursor = 0;
  let liveNextGroup = null;
  let liveTimeShift = 0;

  // Conservative compositional eligibility, evaluated on already planned notes.
  // This consumes no random numbers and does not alter the approach to an ending.
  function qualifiedEnding(history, degree, isMinor, atClimax, droneNotes, time) {
    if (history.length < 4 || atClimax || (degree !== 4 && degree !== 5)) return null;
    if (degree === 5 && isMinor) return null;
    const current = history.at(-1), previous = history.at(-2);
    const tensionLimit = degree === 5 ? 0.15 : 0.25;
    if (!history.slice(-4).every(n => n.key === current.key && n.tension <= tensionLimit)) return null;
    const interval = (a, b) => 12 * Math.log2(a / b);
    const step = Math.abs(interval(current.freq, previous.freq));
    if (step > 2.01) return null;
    const earlier = history.slice(0, -1);
    const returnAt = earlier.findIndex(n => n.key === current.key && Math.abs(interval(n.freq, current.freq)) < 0.01);
    if (returnAt < 0) return null;
    if (degree === 5) {
      // A sixth must complete a small excursion back to a known pitch, rather
      // than simply repeat or end a new upward run. No particular melody is prescribed.
      const gesture = history.slice(returnAt);
      if (gesture.length < 3 || step < 0.01 || !gesture.every((n, i) =>
        n.key === current.key && n.tension <= tensionLimit &&
        (i === 0 || Math.abs(interval(n.freq, gesture[i - 1].freq)) <= 2.01))) return null;
    }
    // Include drone release and room decay. Avoid a fresh drone attack and
    // semitone, major-seventh, or tritone clashes with its nominal pitches.
    // FM partials remain inharmonic; this is a harmonic safeguard, not an audition.
    for (const drone of droneNotes) {
      if (time < drone.time + 2) return null;
      const pitchClass = ((Math.round(interval(current.freq, drone.freq)) % 12) + 12) % 12;
      if ([1, 6, 11].includes(pitchClass)) return null;
    }
    return degree === 5 ? "sixth" : "fifth";
  }

  // The live musical rules have one owner. Planning draws all musical and
  // spatial choices before rendering; neither renderer consumes these streams.
  function createPerformanceGenerator(seed, baseFreq, duration, engine = ENGINE_VERSION, holdHarmony = false, options = null) {
    const rand = mulberry32(seed);
    const chance = p => rand() < p;
    const spatialRandom = mulberry32((seed ^ 0x57E2E0) >>> 0);
    let nextTimeA = 0.05, patternIdxA = 0, notesSinceModulation = 0;
    let circlePosition = 0, isMinor = false;
    // g20 retains its original 3–63 BPM draw. g21 restores 3–15 BPM.
    const runDensity = 0.05 + rand() * (options?.wideTempo ? (options.maxBpm ?? 63) / 60 - 0.05 : 0.20);
    const noteDur = (1 / runDensity) * 2.5;
    let phraseStep = 0, phraseCount = 0, arcLen = 6, arcPos = -1, arcClimaxAt = 4;
    let tension = 0, lastCadenceType = "none", currentCadenceType = "none";
    let lastDroneStart = -9999, lastDroneDur = 0, finished = false;
    const allowOpenEnding = engine === ENGINE_VERSION && duration !== Infinity;
    const endingHistory = [];
    let endingDrones = [];
    function startNewArc() {
      arcLen = 4 + Math.floor(rand() * 5);
      arcClimaxAt = Math.max(2, arcLen - 2 - Math.floor(rand() * 2));
      arcPos = -1;
      tension = clamp01(tension * 0.4 + 0.05);
    }

    function cadenceRepeatPenalty(type) {
      if (type !== lastCadenceType) return 0.0;
      if (type === "authentic") return 0.30;
      return 0.18;
    }

    function pickCadenceTypeForPhrase() {
      const nearClimax = (arcPos === arcClimaxAt);
      const lateArc = (arcPos >= arcLen - 2);
      let w = { evaded: 0.20, half: 0.28, plagal: 0.12, deceptive: 0.18, authentic: 0.22 };

      if (arcPos < arcClimaxAt) { w.authentic = 0.05; w.evaded += 0.2; w.half += 0.1; }
      w.authentic += tension * 0.25; w.deceptive += tension * 0.10; w.evaded -= tension * 0.18;

      if (nearClimax) { w.authentic += 0.25; w.deceptive += 0.10; w.evaded -= 0.20; }
      if (lateArc && tension > 0.45) { w.authentic += 0.22; w.evaded -= 0.15; }
      if (isMinor) { w.deceptive += 0.05; w.plagal -= 0.02; }

      for (const k of Object.keys(w)) w[k] = Math.max(0.001, w[k] - cadenceRepeatPenalty(k));

      const keys = Object.keys(w);
      const sum = keys.reduce((a, k) => a + w[k], 0);
      let r = rand() * sum;
      for (const k of keys) { r -= w[k]; if (r <= 0) return k; }
      return "authentic";
    }

    function cadenceTargets(type) {
      switch (type) {
        case "authentic": return { pre: 6, end: 0, wantLT: true };
        case "half":      return { pre: 1, end: 4, wantLT: false };
        case "plagal":    return { pre: 3, end: 0, wantLT: false };
        case "deceptive": return { pre: 6, end: 5, wantLT: true };
        case "evaded":    return { pre: 6, end: 2, wantLT: true };
        default:          return { pre: 2, end: 0, wantLT: false };
      }
    }

    function getScaleNote(baseFreq, scaleIndex, circlePos, minorMode, opts = {}) {
      let pos = circlePos % 12; if (pos < 0) pos += 12;
      let semitones = (pos * 7) % 12;
      let rootOffset = semitones; if (minorMode) rootOffset = (semitones + 9) % 12;
      const majorIntervals = [0, 2, 4, 5, 7, 9, 11];
      const minorIntervals = [0, 2, 3, 5, 7, 8, 10];
      const len = 7;
      const octave = Math.floor(scaleIndex / len);
      const degree = ((scaleIndex % len) + len) % len;
      let intervals = minorMode ? minorIntervals : majorIntervals;
      if (minorMode && opts.raiseLeadingTone && degree === 6) { intervals = minorIntervals.slice(); intervals[6] = 11; }
      const noteValue = rootOffset + intervals[degree] + (octave * 12);
      return baseFreq * Math.pow(2, noteValue / 12);
    }

    function updateHarmonyState() {
      const r = rand();
      let pressure = Math.min(1.0, notesSinceModulation / 48.0);
      if (arcPos === arcClimaxAt) pressure *= 2.5;
      pressure = Math.min(1.0, pressure);
      if (r < pressure * 0.35) {
         if (chance(0.2)) isMinor = !isMinor;
         else circlePosition += (chance(0.5) ? 1 : -1);
         notesSinceModulation = 0;
      }
    }

    function degreeFromIdx(idx) {
      const base = Math.floor(idx / 7) * 7;
      return ((idx - base) % 7 + 7) % 7;
    }

    function shouldUseThirdDrone({ atCadenceZone, tensionVal, cadenceType, melodyDeg }) {
      if (atCadenceZone) return false;
      if (tensionVal >= 0.55) return false;
      if (cadenceType === "half" || cadenceType === "deceptive" || cadenceType === "evaded") return false;
      return (melodyDeg === 0 || melodyDeg === 2 || melodyDeg === 4);
    }


    startNewArc();
    const initialArcLen = arcLen, initialClimax = arcClimaxAt;
    arcPos++;
    currentCadenceType = pickCadenceTypeForPhrase();

    return {
      density: runDensity, arcLen: initialArcLen, arcClimaxAt: initialClimax,
      get nextTime() { return nextTimeA; },
      next() {
        if (finished) return null;
        const group = { time: nextTimeA, notes: [], ending: false };
        let appliedDur = noteDur;
        let pressure = Math.min(1.0, notesSinceModulation / 48.0);
        updateHarmonyState();
        // Used only to gather engine 4's opening phrase. Keep the legacy draw
        // order, but hold both the circle position and the major/minor state.
        if (holdHarmony) { circlePosition = 0; isMinor = false; }

        if (duration !== Infinity && nextTimeA >= duration + LOOKAHEAD) {
          if (patternIdxA % 7 === 0) {
            let fEnd = getScaleNote(baseFreq, patternIdxA, circlePosition, isMinor);
            while (fEnd > MELODY_CEILING_HZ && patternIdxA > -14) {
                patternIdxA -= 7;
                fEnd = getScaleNote(baseFreq, patternIdxA, circlePosition, isMinor);
            }
            fEnd = clampFreqMin(fEnd, MELODY_FLOOR_HZ);
            group.notes.push(planBell(fEnd, nextTimeA, 25.0, 0.5, 0, 0, rand, spatialRandom));
            finished = true;
            group.ending = true;
            if (allowOpenEnding) group.endingKind = "tonic";
            return group;
          }
        }

        phraseStep = (phraseStep + 1) % 16;
        if (phraseStep === 0) {
          phraseCount++;
          arcPos = (arcPos + 1);
          if (arcPos >= arcLen) startNewArc();
          currentCadenceType = pickCadenceTypeForPhrase();
        }

        const isCadence = (phraseStep >= 13);
        if (chance(phraseStep === 15 ? 0.85 : 0.2)) appliedDur *= 1.2;

        if (isCadence) {
            const cadenceDegrees = [0, 1, 3, 4, 5];
            const currentOctave = Math.floor(patternIdxA / 7) * 7;
            let deg = patternIdxA - currentOctave;
            deg = ((deg % 7) + 7) % 7;
            let best = cadenceDegrees[0];
            let bestD = circDist(deg, best);
            for (let i = 1; i < cadenceDegrees.length; i++) {
              const t = cadenceDegrees[i]; const d = circDist(deg, t);
              if (d < bestD || (d === bestD && chance(0.5))) { best = t; bestD = d; }
            }
            let targetDeg = best;
            if (!chance(0.6)) {
              const dir = chance(0.65) ? -1 : 1;
              targetDeg = (targetDeg + dir + 7) % 7;
            }
            let delta = targetDeg - deg;
            if (delta > 3) delta -= 7; if (delta < -3) delta += 7;
            patternIdxA = currentOctave + deg + delta;

            const ct = currentCadenceType;
            const cadencePlan = cadenceTargets(ct);

            if (phraseStep === 14 && chance(0.70)) {
               const curOct = Math.floor(patternIdxA / 7) * 7;
               const curDeg = ((patternIdxA - curOct) % 7 + 7) % 7;
               let deltaPre = cadencePlan.pre - curDeg;
               if (deltaPre > 3) deltaPre -= 7; if (deltaPre < -3) deltaPre += 7;
               patternIdxA += deltaPre;
            }

            if (phraseStep === 15) {
               const curOct = Math.floor(patternIdxA / 7) * 7;
               const curDeg = ((patternIdxA - curOct) % 7 + 7) % 7;
               let deltaEnd = cadencePlan.end - curDeg;
               if (deltaEnd > 3) deltaEnd -= 7; if (deltaEnd < -3) deltaEnd += 7;

               if (chance(0.35)) {
                  patternIdxA += deltaEnd;
               } else if (chance(0.25)) {
                  patternIdxA += (deltaEnd > 0 ? deltaEnd - 1 : deltaEnd + 1);
               }

               if(ct === "authentic") tension = clamp01(tension - 0.22);
               else tension = clamp01(tension + 0.10);
               lastCadenceType = ct;
            }
        } else {
            let currentEvalFreq = getScaleNote(baseFreq, patternIdxA, circlePosition, isMinor);
            let upChance = 0.5;
            if (currentEvalFreq >= MELODY_CEILING_HZ * 0.8) {
                upChance = 0.15;
            } else if (currentEvalFreq <= MELODY_FLOOR_HZ * 1.2) {
                upChance = 0.85;
            }
            patternIdxA += (rand() < upChance ? 1 : -1);
        }

        const cadencePlan = currentCadenceType ? cadenceTargets(currentCadenceType) : null;
        const wantLT = cadencePlan ? cadencePlan.wantLT : false;
        const degNow = degreeFromIdx(patternIdxA);
        const raiseLT = isMinor && isCadence && wantLT && (degNow === 6);

        let freq = getScaleNote(baseFreq, patternIdxA, circlePosition, isMinor, { raiseLeadingTone: raiseLT });

        while (freq > MELODY_CEILING_HZ && patternIdxA > -14) {
            patternIdxA -= 7;
            freq = getScaleNote(baseFreq, patternIdxA, circlePosition, isMinor, { raiseLeadingTone: raiseLT });
        }
        freq = clampFreqMin(freq, MELODY_FLOOR_HZ);

        const isArcStart = (arcPos === 0 && phraseStep === 0);
        const isClimax = (arcPos === arcClimaxAt && phraseStep === 0);
        const atPhraseStart = (phraseStep === 0);

        let droneProb = 0.04;
        if (atPhraseStart) droneProb = 0.18;

        const canStartDrone = (nextTimeA >= lastDroneStart + lastDroneDur * 0.65);

        if (canStartDrone && (isArcStart || isClimax || chance(droneProb))) {
           const ct = currentCadenceType || "authentic";
           let droneRootDegree = 0;
           if (!isArcStart && !isClimax) {
             if (ct === "half") droneRootDegree = 4;
             else if (ct === "deceptive") droneRootDegree = chance(0.6) ? 0 : 5;
             else if (ct === "plagal") droneRootDegree = chance(0.6) ? 3 : 0;
             else droneRootDegree = 0;
           }

           const melodyDegNow = degreeFromIdx(patternIdxA);
           const useThirdColor = shouldUseThirdDrone({
             atCadenceZone: (phraseStep >= 13),
             tensionVal: tension,
             cadenceType: ct,
             melodyDeg: melodyDegNow
           });

           const curRegister = Math.floor(patternIdxA / 7);
           const droneOct = Math.min(curRegister - 1, 0);
           const droneIdx = droneOct * 7 + droneRootDegree;

           let droneRootFreq = getScaleNote(baseFreq, droneIdx, circlePosition, isMinor);
           droneRootFreq = clampFreqMin(droneRootFreq, DRONE_FLOOR_HZ);

           const t0 = Math.max(nextTimeA - 0.05, 0);
           let droneDur = isArcStart ? 32.0 : 22.0;

           lastDroneStart = t0;
           lastDroneDur = droneDur;

           const baseVol = (isArcStart || isClimax) ? 0.40 : 0.28;
           const quality = isMinor ? "min" : "maj";

           group.notes.push(...planDrone(droneRootFreq, t0, droneDur, baseVol, quality, useThirdColor, rand, spatialRandom));
        }

        const isDroneSolo = (arcPos === 0 && phraseStep < 12 && phraseCount > 0);
        if (!isDroneSolo) {
          group.notes.push(planBell(freq, nextTimeA, appliedDur, 0.4, pressure, tension, rand, spatialRandom));
        }

        notesSinceModulation++;
        const intervalSeconds = (1 / runDensity) * (0.95 + rand() * 0.1);
        nextTimeA += options?.wideTempo ? Math.max(60 / (options.maxBpm ?? 63), intervalSeconds) : intervalSeconds;
        if (allowOpenEnding) {
          endingDrones = endingDrones.filter(n => group.time < n.time + n.duration + 10.465);
          endingDrones.push(...group.notes.filter(n => n.kind === "bass"));
          if (!isDroneSolo) {
            endingHistory.push({ freq, key: `${((circlePosition % 12) + 12) % 12}:${isMinor}`,
              tension });
            if (endingHistory.length > 5) endingHistory.shift();
            // Consider the strike straddling the target, at most six seconds
            // early, and later strikes until the existing tonic fallback wins.
            const earliest = duration - Math.min(6, 1 / runDensity);
            if (group.time >= earliest && nextTimeA >= duration) {
              const kind = qualifiedEnding(endingHistory, degNow, isMinor,
                arcPos === arcClimaxAt, endingDrones, group.time);
              if (kind) {
                finished = true;
                group.ending = true;
                group.endingKind = kind;
              }
            }
          } else {
            // Do not join a remembered contour across a drone-only passage.
            endingHistory.length = 0;
          }
        }
        return group;
      }
    };
  }

  // Long study experiment. The opening comes from Open's existing walk, held
  // in a six-note major collection (1–2–3–4–5–6), with no tritone pairs.
  // Composition, FM and space have separate
  // streams: changing a timbre target cannot change the remembered melody.
  function createFixedStudyGenerator(seed, baseFreq, duration, exactMelody = false, options = null) {
    const phraseRandom = mulberry32((seed ^ 0x50485241) >>> 0);
    const fmRandom = mulberry32((seed ^ 0x464D4452) >>> 0);
    const droneRandom = mulberry32((seed ^ 0x44524F4E) >>> 0);
    const spatialRandom = mulberry32((seed ^ 0x57E2E0) >>> 0);
    const opening = createPerformanceGenerator(seed, baseFreq, Infinity, "3", true, options);
    const theme = [], gaps = [];
    while (theme.length < 11) {
      const group = opening.next();
      const bell = group.notes.find(n => n.kind === "bell");
      // Omit the leading tone, which forms a tritone with degree 4. Resolve it
      // upward to the tonic; octave folding preserves the instrument's range.
      const pc = ((Math.round(12 * Math.log2(bell.freq / baseFreq)) % 12) + 12) % 12;
      let freq = pc === 11 ? bell.freq * Math.pow(2, 1 / 12) : bell.freq;
      if (freq > MELODY_CEILING_HZ) freq /= 2;
      theme.push(freq);
      gaps.push(opening.nextTime - group.time);
    }
    const density = opening.density;
    const noteDuration = 2.5 / density;
    const interval = (a, b) => Math.abs(12 * Math.log2(a / b));
    const pitchClass = freq => ((Math.round(12 * Math.log2(freq / baseFreq)) % 12) + 12) % 12;
    const degree = freq => [0, 2, 4, 5, 7, 9, 11].indexOf(pitchClass(freq));
    const colors = [...new Set(theme.map(pitchClass))];
    const variants = [];
    for (let i = 1; i < theme.length - 1; i++) {
      for (const freq of new Set([theme[i - 1], theme[i + 1]])) {
        if (freq !== theme[i] && interval(freq, theme[i - 1]) <= 4.01 &&
            interval(freq, theme[i + 1]) <= 4.01) variants.push({ slot: i, freq });
      }
    }

    const bounded = (value, lo, hi) => Math.max(lo, Math.min(hi, value));
    const voiceCount = 2 + Math.floor(fmRandom() * 2);
    const weights = Array.from({ length: voiceCount }, () => 0.3 + fmRandom() * 0.7);
    const totalAmp = weights.reduce((a, b) => a + b, 0);
    const indexOffsets = weights.map(() => (fmRandom() - 0.5) * 0.2);
    let fmFrom = {
      ratio: 1.7 + fmRandom() * 1.8,
      index: 1.2 + fmRandom() * 1.2,
      detune: weights.map((_, i) => (i - (voiceCount - 1) / 2) * (0.6 + fmRandom() * 0.4))
    };
    function nextFMTarget(from) {
      return {
        ratio: bounded(from.ratio + (fmRandom() - 0.5) * 0.36, 1.6, 3.6),
        index: bounded(from.index + (fmRandom() - 0.5) * 0.6, 1.1, 2.7),
        detune: from.detune.map(v => bounded(v + (fmRandom() - 0.5) * 0.6, -1.1, 1.1))
      };
    }
    let fmTo = nextFMTarget(fmFrom), fmSegment = 0;
    let nextTime = 0.05, strike = 0, finished = false, variant = null;
    const history = [];
    let drones = [];
    function bellAt(freq, time, volume) {
      const segment = Math.floor(strike / 24);
      if (segment !== fmSegment) {
        fmFrom = fmTo; fmTo = nextFMTarget(fmFrom); fmSegment = segment;
      }
      const phase = (strike % 24) / 24;
      const blend = phase * phase * (3 - 2 * phase);
      const mix = (a, b) => a + (b - a) * blend;
      const ratio = mix(fmFrom.ratio, fmTo.ratio);
      const index = mix(fmFrom.index, fmTo.index);
      return { kind: "bell", freq, time, duration: noteDuration, volume,
        totalAmp, pan: choosePan(spatialRandom),
        voices: weights.map((amp, i) => ({ amp, modRatio: ratio,
          modIndex: index + indexOffsets[i],
          frequency: freq + mix(fmFrom.detune[i], fmTo.detune[i]) })) };
    }
    return {
      density, arcLen: 0, arcClimaxAt: -1,
      study: Object.freeze({ form: "fixed-collection", scale: Object.freeze([0, 2, 4, 5, 7, 9]),
        theme: Object.freeze(theme.slice()),
        ...(exactMelody ? { pitchPolicy: "exact-theme", endingPolicy: "complete-theme" } : {}) }),
      get nextTime() { return nextTime; },
      next() {
        if (finished) return null;
        const slot = strike % theme.length, cycle = Math.floor(strike / theme.length);
        if (slot === 0) {
          // Two complete statements, then a single-note variant alternating
          // with an exact return. Endpoints and the phrase's register stay put.
          variant = !exactMelody && cycle >= 2 && cycle % 2 === 0 && variants.length
            ? variants[Math.floor(phraseRandom() * variants.length)] : null;
        }
        const fallback = !exactMelody && nextTime >= duration && slot === 0;
        const freq = fallback ? baseFreq : variant?.slot === slot ? variant.freq : theme[slot];
        const colorPhase = strike / (theme.length * 4);
        const colorIndex = Math.floor(colorPhase), colorBlend = colorPhase - colorIndex;
        const pc = pitchClass(freq);
        const emphasis = (pc === colors[colorIndex % colors.length] ? 1 - colorBlend : 0)
          + (pc === colors[(colorIndex + 1) % colors.length] ? colorBlend : 0);
        const bell = bellAt(freq, nextTime, 0.4 * (0.96 + 0.08 * emphasis));
        const group = { time: nextTime, notes: [], ending: false,
          study: { cycle, slot, varied: !!variant && variant.slot === slot } };
        drones = drones.filter(n => nextTime < n.time + n.duration + 10.465);
        history.push({ freq, key: "0:false", tension: 0.05 });
        if (history.length > 5) history.shift();
        if (exactMelody && nextTime >= duration && slot === theme.length - 1) {
          // The closing iteration is complete and uses the identical final
          // pitch and register. Keep this bell's normal decay; add no coda note.
          group.ending = finished = true;
          group.endingKind = "theme-end";
        } else if (!exactMelody && nextTime >= duration) {
          const ending = degree(freq) === 0 ? "tonic"
            : qualifiedEnding(history, degree(freq), false, false, drones, nextTime);
          if (ending || fallback) {
            group.ending = finished = true;
            group.endingKind = ending || "tonic";
            bell.duration = 25;
          }
        }
        // Let the solo phrase establish itself before its first root/fifth
        // support. No drone-only blocks or newly inserted empty beats.
        if (!finished && slot === 0 && cycle % 3 === 1) {
          const root = clampFreqMin(baseFreq / 2, DRONE_FLOOR_HZ);
          const added = planDrone(root, Math.max(0, nextTime - 0.05), 22,
            0.28, "maj", false, droneRandom, spatialRandom);
          group.notes.push(...added); drones.push(...added);
        }
        group.notes.push(bell);
        // The original phrase's slight timing irregularity remains recognizable.
        // A slow, small breathing motion avoids metronomic repeated blocks.
        const gap = gaps[slot] * (1 + 0.025 * Math.sin(2 * Math.PI * strike / (theme.length * 8)));
        nextTime += options?.wideTempo ? Math.max(60 / (options.maxBpm ?? 63), gap) : gap;
        strike++;
        return group;
      }
    };
  }

  // Keep engine 4's composition and spatial plan, but borrow each successive
  // bell's complete FM voice recipe from the original engine-3 stream. This
  // restores its strike-specific voice count, weights, ratios, indices and
  // detuning without letting those draws change the recurring melody.
  function createStruckStudyGenerator(seed, baseFreq, duration, exactMelody = false, options = null) {
    const composition = createFixedStudyGenerator(seed, baseFreq, duration, exactMelody, options);
    const original = createPerformanceGenerator(seed, baseFreq, Infinity, "3", false, options);
    return {
      density: composition.density, arcLen: composition.arcLen,
      arcClimaxAt: composition.arcClimaxAt, study: composition.study,
      get nextTime() { return composition.nextTime; },
      next() {
        const group = composition.next();
        if (!group) return null;
        for (const note of group.notes) {
          if (note.kind !== "bell") continue;
          // Original drone-only passages contain no bell recipe. Skip those
          // groups in the timbre source only; the new score's timing is fixed.
          let recipe;
          while (!recipe) recipe = original.next().notes.find(n => n.kind === "bell");
          note.voices = recipe.voices.map(voice => ({ ...voice,
            frequency: note.freq + (voice.frequency - recipe.freq) }));
          note.totalAmp = recipe.totalAmp;
        }
        return group;
      }
    };
  }

  // Short retain the original evolving walk and strike recipes,
  // with its harmonic state held at the starting major center. Consume the
  // legacy random draws so an already-compatible score can remain unchanged.
  // The omitted leading tone resolves upward; its FM carrier offsets follow
  // the nominal pitch. Drone roots and fifths share that same fixed collection.
  function createFixedWalkGenerator(seed, baseFreq, duration, options = null) {
    const original = createPerformanceGenerator(seed, baseFreq, duration, ENGINE_VERSION, true, options);
    const root = clampFreqMin(baseFreq / 2, DRONE_FLOOR_HZ);
    return {
      density: original.density, arcLen: original.arcLen, arcClimaxAt: original.arcClimaxAt,
      study: Object.freeze({ form: "fixed-collection-walk", scale: Object.freeze([0, 2, 4, 5, 7, 9]) }),
      get nextTime() { return original.nextTime; },
      next() {
        const group = original.next();
        if (!group) return null;
        let droneIndex = 0;
        group.notes = group.notes.filter(note => {
          if (note.kind === "bass") {
            const index = droneIndex++;
            if (index >= 2) return false;
            note.freq = index === 0 ? root : root * Math.pow(2, 7 / 12);
          } else {
            const pc = ((Math.round(12 * Math.log2(note.freq / baseFreq)) % 12) + 12) % 12;
            if (pc === 11) {
              const before = note.freq;
              note.freq *= Math.pow(2, 1 / 12);
              if (note.freq > MELODY_CEILING_HZ) note.freq /= 2;
              for (const voice of note.voices) voice.frequency = note.freq + (voice.frequency - before);
            }
          }
          return true;
        });
        return group;
      }
    };
  }

  // Keep every engine-6 Long bell, replacing its chordal drones with a single
  // quiet dominant. Six groups of lookahead define an exact five-strike span
  // without changing the source's timing or random draws. Short
  // keep the fixed walk; in particular the retained Short Study stays exact.
  function createDominantPedalGenerator(seed, baseFreq, duration, lowerOctave = false) {
    const composition = createStruckStudyGenerator(seed, baseFreq, duration);
    // Lower only this new pedal after choosing engine 7's register. Applying
    // the legacy bass floor afterward would fold it straight back up.
    const freq = clampFreqMin(baseFreq * Math.pow(2, -5 / 12), DRONE_FLOOR_HZ)
      * (lowerOctave ? 0.5 : 1);
    const pending = [];
    let exhausted = false, strike = 0, nextPedalStrike = 0;
    return {
      density: composition.density, arcLen: composition.arcLen,
      arcClimaxAt: composition.arcClimaxAt,
      study: Object.freeze({ ...composition.study, form: "dominant-pedal",
        pedalAfter: 120, pedalStrikes: 5, ...(lowerOctave ? { pedalOctave: -1 } : {}) }),
      get nextTime() { return pending.length ? pending[0].time : composition.nextTime; },
      next() {
        while (pending.length < 6 && !exhausted) {
          const group = composition.next();
          if (group) pending.push(group); else exhausted = true;
        }
        const group = pending.shift();
        if (!group) return null;
        group.notes = group.notes.filter(note => note.kind === "bell");
        if (group.time >= 120 && strike >= nextPedalStrike && pending.length === 5 &&
            !group.ending && !pending.some(next => next.ending)) {
          group.notes.push({ kind: "pedal", freq, time: group.time,
            duration: pending[4].time - group.time, volume: lowerOctave ? 0.025 : 0.035,
            attack: 6, release: 8, modRatio: 2, modIndex: 0.16, pan: 0 });
          // Two eleven-note phrases between entries leave a substantial gap.
          nextPedalStrike = strike + 22;
        }
        strike++;
        return group;
      }
    };
  }

  // Retained engine 9 keeps the complete bell performance without accompaniment.
  function createBellsOnlyGenerator(seed, baseFreq, duration) {
    const composition = createStruckStudyGenerator(seed, baseFreq, duration);
    return {
      density: composition.density, arcLen: composition.arcLen,
      arcClimaxAt: composition.arcClimaxAt,
      study: Object.freeze({ ...composition.study, form: "bells-only" }),
      get nextTime() { return composition.nextTime; },
      next() {
        const group = composition.next();
        if (group) group.notes = group.notes.filter(note => note.kind === "bell");
        return group;
      }
    };
  }

  // g22 Long only: one complete theme per section. Interlude statement counts
  // bounce 1,2,3,2,1,2...; endpoints are not duplicated when the arch repeats.
  // Choose the closest complete-theme ending to the seeded total duration,
  // including interludes and the ordinary final decay, within 10–30 minutes.
  function planPerPassArchSource(seed, baseFreq, duration, options, pattern, swellDuration, returnGap) {
    const composition = createStruckStudyGenerator(seed, baseFreq, Infinity, true, options);
    const groups = [], candidates = [];
    const tail = VOICE_SETTLE_SECONDS + 0.1 + 10 + 0.015 + 0.25;
    let offset = 0, lastVoiceEnd = 0, completed = 0;
    for (;;) {
      const group = composition.next();
      if (!group) throw new Error("Per-pass study ended before planning its duration");
      groups.push(group);
      for (const note of group.notes) lastVoiceEnd = Math.max(lastVoiceEnd, note.time + offset + note.duration);
      if (groups.length > 10000) throw new Error("Per-pass study exceeded planning limit");
      if (group.study.slot !== composition.study.theme.length - 1) continue;
      completed++;
      const end = lastVoiceEnd + tail;
      // Six statements allow the first full 1–2–3–2–1 arch and a melodic
      // return. Slow studies retain this whole gesture even at a short target.
      if (completed >= 6 && end >= 600 && end <= 1800) {
        candidates.push({ length: groups.length, end, sourceEnd: group.time });
      }
      if ((end >= duration && candidates.length) || end > 1800) break;
      offset += pattern[(completed - 1) % pattern.length] * swellDuration + returnGap;
    }
    if (!candidates.length) throw new Error("No complete Long-study ending in the duration range");
    const chosen = candidates.reduce((best, candidate) =>
      Math.abs(candidate.end - duration) < Math.abs(best.end - duration) ? candidate : best);
    const sourceGroups = groups.slice(0, chosen.length);
    sourceGroups[sourceGroups.length - 1] = {
      ...sourceGroups.at(-1), ending: true, endingKind: "theme-end"
    };
    const entries = new Map();
    for (let index = 0; index < sourceGroups.length; index++) {
      const group = sourceGroups[index];
      if (group.study.slot === 0 && group.study.cycle > 0) {
        entries.set(index, {
          count: pattern[(group.study.cycle - 1) % pattern.length],
          index: group.study.cycle
        });
      }
    }
    return { composition, sourceGroups, entries, sourceTarget: chosen.sourceEnd };
  }


  // Engines 11–15 insert a complete drone arch at five phrase boundaries. Planning
  // this finite Long form ahead lets even a short Long run finish its contraction.
  // The retained planners and synthesis paths stay untouched for exact replay.
  function createDroneArchGenerator(seed, baseFreq, duration, gain = 1.6, granular = false, varyGrains = false, textures = false, exactMelody = false, options = null) {
    const pattern = Object.freeze(options?.perPassInterludes ? [1, 2, 3, 2] : [1, 2, 3, 2, 1]);
    const swellDuration = 22, returnOverlap = options?.separatedInterludes ? 0 : swellDuration / 2;
    const returnGap = options?.separatedInterludes ? 5 : 0;
    let sourceTarget = duration, composition, sourceGroups, boundaries, entries;
    if (options?.perPassInterludes) {
      ({composition, sourceGroups, entries, sourceTarget} = planPerPassArchSource(
        seed, baseFreq, duration, options, pattern, swellDuration, returnGap));
    } else {
    for (let attempt = 0; attempt < 4; attempt++) {
      composition = createStruckStudyGenerator(seed, baseFreq, sourceTarget, exactMelody, options);
      sourceGroups = [];
      for (let group; (group = composition.next());) {
        sourceGroups.push(group);
        if (sourceGroups.length > 10000) throw new Error("Drone arch exceeded planning limit");
      }
      const returnNotes = Math.ceil(composition.study.theme.length / 2);
      boundaries = sourceGroups.map((group, index) => ({ group, index }))
        .filter(({ group, index }) => group.study.slot === 0 && group.study.cycle > 0
          && !group.ending && sourceGroups.length - index >= returnNotes);
      if (boundaries.length >= pattern.length) break;
      // Very short/sparse Long scores may need one more phrase so the final
      // interlude is followed by a real melodic return, not just a closing note.
      sourceTarget += composition.study.theme.length / composition.density * 1.05;
    }
    if (boundaries.length < pattern.length) throw new Error("Not enough phrases for the drone arch");
    entries = new Map(pattern.map((count, i) => [
      boundaries[Math.round(i * (boundaries.length - 1) / (pattern.length - 1))].index,
      { count, index: i + 1 }
    ]));
    }
    const droneRandom = mulberry32((seed ^ 0x41524344) >>> 0);
    const spatialRandom = mulberry32((seed ^ 0x41524353) >>> 0);
    const grainRandom = mulberry32((seed ^ 0x47524149) >>> 0);
    const profileRandom = mulberry32((seed ^ 0x47525046) >>> 0);
    const familyRandom = mulberry32((seed ^ 0x54455846) >>> 0);
    const textureRandom = mulberry32((seed ^ 0x54455850) >>> 0);
    const heardFamilies = new Set();
    let textureCount = 0, firstFamily = 0;
    let previousRange = -1;
    const root = clampFreqMin(baseFreq / 2, DRONE_FLOOR_HZ);
    const groups = [], interludes = [];
    let offset = 0, position = 0;
    for (let i = 0; i < sourceGroups.length; i++) {
      const original = sourceGroups[i], entry = entries.get(i);
      if (entry) {
        const start = original.time + offset;
        const pause = entry.count * swellDuration - returnOverlap + returnGap;
        interludes.push(Object.freeze({ index: entry.index, swells: entry.count,
          afterCycle: original.study.cycle, start, returnTime: start + pause }));
        for (let swell = 0; swell < entry.count; swell++) {
          const time = start + swell * swellDuration;
          const notes = planDrone(root, time, swellDuration, 0.28 * gain,
            "maj", false, droneRandom, spatialRandom);
          let profile = GRANULAR_DRONE_PROFILE;
          if (varyGrains) {
            const v = GRANULAR_OCCURRENCE_VARIATION;
            // One profile per chord swell, shared by root and fifth. Adjacent
            // swells choose different bands while individual grain seeds stay
            // independent and retain their g13 random stream.
            const range = previousRange < 0 ? Math.floor(profileRandom() * 3)
              : (previousRange + 1 + Math.floor(profileRandom() * 2)) % 3;
            previousRange = range;
            const [grainMin, grainMax] = v.grainRanges[range];
            profile = { ...profile, grainMin, grainMax,
              positionCenter: v.positionMin + profileRandom() * (v.positionMax - v.positionMin),
              spray: v.sprayMin + profileRandom() * (v.sprayMax - v.sprayMin) };
          }
          if (textures) {
            // Shuffle pairs for balanced coverage without rigid alternation.
            // The first occurrence of each family uses the approved audition.
            if (textureCount % 2 === 0) firstFamily = Math.floor(familyRandom() * 2);
            const family = ["cloud", "breathing"][(firstFamily + textureCount % 2) % 2];
            profile = { ...DRONE_TEXTURES[family] };
            if (heardFamilies.has(family)) {
              const between = (lo, hi) => lo + textureRandom() * (hi - lo);
              const size = between(0.9, 1.1);
              profile.grainMin *= size; profile.grainMax *= size;
              profile.density *= between(0.85, 1.15);
              profile.positionCenter += between(-0.75, 0.75);
              profile.positionDepth *= between(0.85, 1.15);
              profile.positionRate *= between(0.8, 1.2);
              profile.spray *= between(0.75, 1.25);
              profile.width += between(-0.08, 0.08);
              if (family === "breathing") {
                profile.densityDepth = between(0.5, 0.65);
                profile.densityRate = between(0.15, 0.21);
                profile.attackFraction = between(0.75, 0.85);
              }
            }
            heardFamilies.add(family); textureCount++;
          }
          if (granular) for (const note of notes) note.granular = Object.freeze({
            ...profile, seed: Math.floor(grainRandom() * 0x100000000) });
          groups.push({ time, ending: false,
            interlude: Object.freeze({ index: entry.index, swell: swell + 1, swells: entry.count }),
            notes });
        }
        offset += pause;
      }
      groups.push({ ...original, time: original.time + offset,
        // Legacy interludes replace the background chord at that boundary.
        // g22 retains quiet accompaniment with the returning melody; these are
        // separate voices from the interlude that has already released.
        notes: original.notes.filter(note => options?.preserveBackgroundDrones || !entry || note.kind !== "bass")
          .map(note => ({ ...note, time: note.time + offset })) });
    }
    return {
      density: composition.density, arcLen: composition.arcLen, arcClimaxAt: composition.arcClimaxAt,
      study: Object.freeze({ ...composition.study, form: "drone-arch",
        droneArch: Object.freeze({ pattern, swellDuration, returnOverlap, gain,
          ...(options?.perPassInterludes ? { placement: "after-every-complete-pass",
            patternRepeats: true, maximumConsecutivePasses: 1, minimumInterludes: 5,
            durationPolicy: "nearest-complete-theme-including-interludes-and-tail",
            targetDurationSeconds: duration, totalDurationRange: Object.freeze([600, 1800]),
            harmonyPerInterlude: "one-chord", backgroundDrones: "retained-with-melody" } : {}),
          ...(options?.separatedInterludes ? {returnGap} : {}),
          ...(granular && !textures ? { granular: GRANULAR_DRONE_PROFILE } : {}),
          ...(varyGrains ? { granularVariation: GRANULAR_OCCURRENCE_VARIATION } : {}),
          ...(textures ? { granularTextures: DRONE_TEXTURES } : {}),
          sourceTargetDuration: sourceTarget, addedDuration: offset,
          interludes: Object.freeze(interludes) }) }),
      get nextTime() { return groups[position]?.time ?? Infinity; },
      next() { return groups[position++] ?? null; }
    };
  }

  // Engine 16 reharmonizes only completed g15 foreground interludes. These are
  // deliberately conservative tonal rules, not universal laws of Western music.
  // Keeping this pass separate preserves every legacy score and random stream.
  function createContextualDroneGenerator(seed, baseFreq, duration, exactMelody = false, options = null) {
    const composition = createDroneArchGenerator(seed, baseFreq, duration, 3.2, true, false, true, exactMelody, options);
    const groups = [];
    for (let group; (group = composition.next());) groups.push(group);
    const pc = freq => ((Math.round(12 * Math.log2(freq / baseFreq)) % 12) + 12) % 12;
    const palette = [
      { name: "I", root: 0, quality: "major", pitches: [0, 4, 7] },
      { name: "ii", root: 2, quality: "minor", pitches: [2, 5, 9] },
      { name: "IV", root: 5, quality: "major", pitches: [5, 9, 0] },
      { name: "vi", root: 9, quality: "minor", pitches: [9, 0, 4] },
      ...[0, 2, 5, 7, 9].map((root, i) => ({ name: ["I", "ii", "IV", "V", "vi"][i] + " (open fifth)",
        root, quality: "open-fifth", pitches: [root, (root + 7) % 12] }))
    ];
    const tail = VOICE_SETTLE_SECONDS + 0.1 + 10 + 0.015 + 0.25;
    const bells = groups.flatMap(g => g.notes).filter(n => n.kind === "bell");
    const choiceRandom = mulberry32((seed ^ 0x4841524D) >>> 0);
    const voiceRandom = mulberry32((seed ^ 0x48415256) >>> 0);
    const grainRandom = mulberry32((seed ^ 0x48415247) >>> 0);
    const spaceRandom = mulberry32((seed ^ 0x48415253) >>> 0);
    const weightedChoice = (items, score) => {
      const weights = items.map(x => Math.exp(score(x)));
      let draw = choiceRandom() * weights.reduce((a, b) => a + b, 0);
      return items.find((_, i) => (draw -= weights[i]) < 0) || items.at(-1);
    };
    const voicings = chord => {
      const result = [];
      const pitches = chord.pitches.flatMap(pitch => [-24, -12, 0, 12, 24].map(octave => pitch + octave))
        .filter(pitch => baseFreq * 2 ** (pitch / 12) >= DRONE_FLOOR_HZ
          && baseFreq * 2 ** (pitch / 12) <= 349.23).sort((a, b) => a - b);
      function add(chosen, start) {
        if (chosen.length === chord.pitches.length) {
          const bassPc = (chosen[0] % 12 + 12) % 12;
          const inversion = chord.pitches.indexOf(bassPc);
          // Root position and first-inversion triads. Avoid unsupported 6/4
          // chords; the two-note fallback remains a root-position open fifth.
          if (inversion > (chord.quality === "open-fifth" ? 0 : 1)) return;
          if (baseFreq * 2 ** (chosen[0] / 12) > 200 || chosen.at(-1) - chosen[0] > 19) return;
          if (baseFreq * 2 ** (chosen[0] / 12) < 130 && chosen[1] - chosen[0] < 5) return;
          result.push({ semitones: chosen, inversion,
            spacing: chosen.at(-1) - chosen[0] > 12 ? "open" : "close" });
          return;
        }
        for (let i = start; i < pitches.length; i++) {
          const pitch = pitches[i];
          if (chosen.some(p => (p - pitch) % 12 === 0)) continue;
          if (chosen.length && pitch - chosen.at(-1) < 3) continue;
          add([...chosen, pitch], i + 1);
        }
      }
      add([], 0);
      return result;
    };
    const chordOptions = palette.map(chord => ({ ...chord, voicings: voicings(chord) }));
    const interludes = [];
    let previous = null;
    for (const entry of composition.study.droneArch.interludes) {
      const swells = groups.filter(g => g.interlude?.index === entry.index);
      const end = swells.at(-1).time + swells.at(-1).notes[0].duration + tail;
      // Check the union of the full swells/tails against both incoming notes
      // and already ringing notes, including quiet accompaniment and other
      // interludes. Never drop a safety condition merely to obtain more variety.
      const overlap = groups.filter(g => g.interlude?.index !== entry.index).flatMap(g => g.notes)
        .filter(n => n.time < end && n.time + n.duration + tail > entry.start);
      const before = bells.filter(n => n.time < entry.start).slice(-4);
      const after = bells.filter(n => n.time >= entry.returnTime - 1e-8).slice(0, 4);
      const context = [...before.map((n, i) => ({ pitch: pc(n.freq), weight: (i + 1) / before.length })),
        ...after.map((n, i) => ({ pitch: pc(n.freq), weight: (after.length - i) / after.length }))];
      const safe = chordOptions.filter(chord => chord.voicings.length && chord.pitches.every(pitch =>
        overlap.every(note => ![1, 6, 11].includes((pitch - pc(note.freq) + 12) % 12))));
      // I's open fifth is compatible with every note of the permitted collection.
      // An empty set signals a planner invariant violation, not a reason to play
      // an unchecked chord or silently delete the interlude.
      if (!safe.length) throw new Error("No compatible interlude chord");
      const chord = weightedChoice(safe, candidate => {
        const coverage = context.reduce((sum, n) => sum + (candidate.pitches.includes(n.pitch) ? n.weight : 0), 0);
        const endpoints = [before.at(-1), after[0]].filter(Boolean)
          .filter(n => candidate.pitches.includes(pc(n.freq))).length;
        const repeat = previous && candidate.name === previous.name ? 1.25 : 0;
        return coverage * 0.45 + endpoints * 0.6 + (candidate.pitches.length === 3 ? 0.65 : 0) - repeat;
      });
      const voicing = weightedChoice(chord.voicings, candidate => {
        if (!previous) return -Math.abs(candidate.semitones[0]) * 0.08;
        const old = previous.semitones, next = candidate.semitones;
        const common = next.filter(pitch => old.includes(pitch)).length;
        const motion = next.reduce((sum, pitch) => sum + Math.min(...old.map(p => Math.abs(p - pitch))), 0) / next.length;
        const bassLeap = Math.abs(next[0] - old[0]);
        return common * 0.55 - motion * 0.12 - bassLeap * 0.12 - Math.max(0, bassLeap - 5) * 0.2;
      });
      const harmony = Object.freeze({ name: chord.name, quality: chord.quality, root: chord.root,
        pitchClasses: Object.freeze(chord.pitches.slice()),
        semitones: Object.freeze(voicing.semitones.slice()), inversion: voicing.inversion,
        spacing: voicing.spacing, voiceCount: voicing.semitones.length,
        precedingPitches: Object.freeze(before.map(n => pc(n.freq))),
        followingPitches: Object.freeze(after.map(n => pc(n.freq))),
        overlappingPitchClasses: Object.freeze([...new Set(overlap.map(n => pc(n.freq)))].sort((a, b) => a - b)) });
      for (const swell of swells) {
        const originals = swell.notes, budget = originals.reduce((sum, n) => sum + n.volume, 0);
        const weights = voicing.semitones.length === 3 ? [0.45, 0.25, 0.30] : [0.625, 0.375];
        swell.notes = voicing.semitones.map((pitch, i) => ({ ...(originals[i] || originals[0]),
          freq: baseFreq * 2 ** (pitch / 12), volume: budget * weights[i],
          detune: originals[i]?.detune ?? (voiceRandom() - 0.5) * 8,
          pan: originals[i] ? originals[i].pan : choosePan(spaceRandom),
          granular: Object.freeze({ ...originals[0].granular,
            seed: originals[i]?.granular.seed ?? Math.floor(grainRandom() * 0x100000000) }) }));
        swell.interlude = Object.freeze({ ...swell.interlude, harmony });
      }
      interludes.push(Object.freeze({ ...entry, harmony }));
      previous = { name: chord.name, semitones: voicing.semitones };
    }
    let position = 0;
    return {
      density: composition.density, arcLen: composition.arcLen, arcClimaxAt: composition.arcClimaxAt,
      study: Object.freeze({ ...composition.study, droneArch: Object.freeze({ ...composition.study.droneArch,
        harmony: Object.freeze({ policy: "melody-context", contextNotes: 4, tailSeconds: tail,
          allowedQualities: Object.freeze(["major", "minor", "open-fifth"]),
          forbiddenOverlapIntervals: Object.freeze([1, 6, 11]),
          maxVoices: 3, maxSpanSemitones: 19, bassCeilingHz: 200, ceilingHz: 349.23,
          gainBudget: "preserve-g15-summed-voice-gain" }), interludes: Object.freeze(interludes) }) }),
      get nextTime() { return groups[position]?.time ?? Infinity; },
      next() { return groups[position++] ?? null; }
    };
  }

  // Engine 17 trims only the interlude signal, before both dry and wet routing.
  // Scaling the grain output preserves the complete attack/decay envelope and
  // every g16 planning decision. The retained g16 path keeps its original mix.
  function createQuieterInterludeGenerator(seed, baseFreq, duration, exactMelody = false, options = null) {
    const composition = createContextualDroneGenerator(seed, baseFreq, duration, exactMelody, options);
    const levelTrim = 0.7;
    return {
      density: composition.density, arcLen: composition.arcLen, arcClimaxAt: composition.arcClimaxAt,
      study: Object.freeze({ ...composition.study, droneArch: Object.freeze({
        ...composition.study.droneArch, levelTrim }) }),
      get nextTime() { return composition.nextTime; },
      next() {
        const group = composition.next();
        if (!group?.interlude) return group;
        return { ...group, notes: group.notes.map(note => ({ ...note,
          granular: Object.freeze({ ...note.granular,
            outputGain: note.granular.outputGain * levelTrim }) })) };
      }
    };
  }

  // Engine 19 changes foreground interludes only. Every decision uses its own
  // seeded stream; it cannot consume the bell or background-drone streams.
  function createEvolvingInterludeGenerator(seed, baseFreq, duration, options = null) {
    const composition = createQuieterInterludeGenerator(seed, baseFreq, duration, true, options);
    const groups = [];
    for (let group; (group = composition.next());) groups.push(group);
    const random = mulberry32((seed ^ 0x45564F4C) >>> 0);
    const between = (lo, hi) => lo + (hi - lo) * random();
    const pc = frequency => ((Math.round(12 * Math.log2(frequency / baseFreq)) % 12) + 12) % 12;
    const clash = (a, b) => [1, 6, 11].includes((pc(a) - pc(b) + 12) % 12);
    const tail = composition.study.droneArch.harmony.tailSeconds;
    const levelTrim = 0.75;
    const palette = [[0, 4, 7], [2, 5, 9], [0, 5, 9], [0, 4, 9],
      [0, 7], [2, 9], [0, 5], [2, 7], [4, 9]];
    const chordKey = pitches => pitches.slice().sort((a, b) => a - b).join(',');
    const allowedChords = new Set(palette.map(chordKey));
    const smooth = x => (1 - Math.cos(Math.PI * clamp01(x))) / 2;
    const evolution = [], movedInterludes = new Set();
    for (const group of groups.filter(g => g.interlude)) {
      const originals = group.notes;
      const span = originals[0].duration;
      const starts = originals.map((_, i) => i === 0 ? 0 : i === 1 ? between(3, 5) : between(6, 8));
      const ends = originals.map((_, i) => i === 0 ? span :
        originals.length === 3 && i === 1 ? span - between(3, 5) : span - between(1, 2));
      const summit = between(9, 11);
      const emphasis = originals.map((note, i) => {
        const relative = (pc(note.freq) - group.interlude.harmony.root + 12) % 12;
        return relative === 3 || relative === 4 ? 1.35 : i === originals.length - 1 ? 1.18 : 0.85;
      });
      const shape = (i, t) => {
        if (t <= starts[i] || t >= ends[i]) return 0;
        const attack = smooth((t - starts[i]) / 2.5);
        const release = smooth((ends[i] - t) / 4);
        const focus = smooth((t - starts[i]) / (summit - starts[i]));
        const retreat = smooth((ends[i] - t) / (ends[i] - summit));
        return attack * release * (0.65 + (emphasis[i] - 0.65) * focus * retreat);
      };
      const profiles = originals.map((note, i) => {
        const family = i === 0 ? 'cloud' : i === originals.length - 1 ? 'breathing'
          : random() < 0.5 ? 'cloud' : 'breathing';
        const preset = DRONE_TEXTURES[family], size = between(0.85, 1.15);
        return { ...preset, seed: Math.floor(random() * 0x100000000),
          grainMin: preset.grainMin * size, grainMax: preset.grainMax * size,
          density: preset.density * between(0.85, 1.15),
          positionCenter: preset.positionCenter + between(-1, 1),
          positionDepth: preset.positionDepth * between(0.8, 1.2),
          positionRate: preset.positionRate * between(0.75, 1.25),
          spray: preset.spray * between(0.75, 1.25), width: preset.width + between(-0.05, 0.05),
          ...(family === 'breathing' ? { densityDepth: between(0.5, 0.65),
            densityRate: between(0.15, 0.21), attackFraction: between(0.75, 0.85) } : {}),
          // The g17 trim remains; the additional g19 trim follows below.
          outputGain: preset.outputGain * composition.study.droneArch.levelTrim };
      });
      // An occasional single voice moves to another permitted consonant chord.
      // Check the entire new note plus its room tail, and the old voice during
      // the crossfade. A failed candidate stays still; no chromatic pitch glide.
      const turn = between(10, 12), candidates = [];
      if (random() < 0.4 && !options?.fixedInterludeHarmony && !movedInterludes.has(group.interlude.index)) for (let i = 0; i < originals.length; i++) {
        const oldPitch = Math.round(12 * Math.log2(originals[i].freq / baseFreq));
        for (const step of [-4, -3, -2, 2, 3, 4]) {
          const pitch = oldPitch + step, freq = baseFreq * 2 ** (pitch / 12);
          const pitches = originals.map((note, j) => j === i ? pitch : Math.round(12 * Math.log2(note.freq / baseFreq)));
          const classes = pitches.map(p => (p % 12 + 12) % 12);
          if (!allowedChords.has(chordKey(classes)) || freq < DRONE_FLOOR_HZ || freq > 349.23 ||
              pitches.some((p, j) => j && p - pitches[j - 1] < 3) ||
              pitches.at(-1) - pitches[0] > 19 || baseFreq * 2 ** (pitches[0] / 12) > 200 ||
              (baseFreq * 2 ** (pitches[0] / 12) < 130 && pitches[1] - pitches[0] < 5)) continue;
          const start = group.time + turn, end = group.time + ends[i] + tail;
          const ringing = groups.flatMap(g => g.notes).filter(n =>
            n.time < end && n.time + n.duration + tail > start);
          if (ringing.some(n => clash(freq, n.freq))) continue;
          candidates.push({ voice: i, from: oldPitch, to: pitch, freq,
            start: turn, crossfade: 2, pitchClasses: classes });
        }
      }
      const movement = candidates.length ? candidates[Math.floor(random() * candidates.length)] : null;
      if (movement) movedInterludes.add(group.interlude.index);
      const notes = [];
      const addVoice = (i, start, end, freq, part) => {
        const points = [];
        const count = Math.ceil((end - start) / 0.25);
        for (let k = 0; k <= count; k++) {
          const local = (end - start) * k / count, t = start + local;
          let value = shape(i, t);
          if (part === 'out') value *= 1 - smooth((t - turn) / movement.crossfade);
          if (part === 'in') value *= smooth((t - turn) / movement.crossfade);
          points.push({ time: local, value: k === 0 || k === count ? 0 : value });
        }
        notes.push({ ...originals[i], freq, time: group.time + start, duration: end - start,
          granular: { ...profiles[i], ...(part === 'in' ? {
            seed: Math.floor(random() * 0x100000000) } : {}) },
          envelope: points, interludeVoice: i,
          ...(part ? { chordMotion: part } : {}) });
      };
      for (let i = 0; i < originals.length; i++) {
        if (movement?.voice === i) {
          addVoice(i, starts[i], turn + movement.crossfade, originals[i].freq, 'out');
          addVoice(i, turn, ends[i], movement.freq, 'in');
        } else addVoice(i, starts[i], ends[i], originals[i].freq, null);
      }
      // Equalize the *planned envelope power*, not the finished recording.
      // Longer swells must not gain energy just because their attack is slower.
      // Family calibration and the old 0.7 trim are included on both sides;
      // the requested 0.75 multiplier is applied afterwards, dry AND wet.
      const integral = points => points.slice(1).reduce((sum, p, i) => {
        const a = points[i];
        return sum + (p.time - a.time) * (a.value ** 2 + a.value * p.value + p.value ** 2) / 3;
      }, 0);
      const oldEnergy = originals.reduce((sum, n) => {
        const ratio = Math.log(n.volume / 0.0001);
        const energy = Math.abs(ratio) < 1e-9 ? n.duration * n.volume ** 2
          : n.duration * (n.volume ** 2 - 0.0001 ** 2) / (2 * ratio);
        return sum + energy * n.granular.outputGain ** 2;
      }, 0);
      const newEnergy = notes.reduce((sum, n) => sum + integral(n.envelope) *
        (n.volume * n.granular.outputGain) ** 2, 0);
      const envelopeScale = Math.sqrt(oldEnergy / newEnergy);
      group.notes = notes.map(n => ({ ...n,
        envelope: Object.freeze(n.envelope.map(p => Object.freeze({ ...p, value: p.value * envelopeScale }))),
        granular: Object.freeze({ ...n.granular, outputGain: n.granular.outputGain * levelTrim }) }));
      const detail = Object.freeze({ index: group.interlude.index, swell: group.interlude.swell,
        stages: Object.freeze(['emergence', 'fullness', 'withdrawal']),
        entrances: Object.freeze(starts), exits: Object.freeze(ends),
        families: Object.freeze(profiles.map(p => p.family)),
        movement: movement ? Object.freeze({ ...movement, pitchClasses: Object.freeze(movement.pitchClasses) }) : null,
        envelopeScale, envelopePowerRatio: levelTrim ** 2 });
      group.interlude = Object.freeze({ ...group.interlude, evolution: detail });
      evolution.push(detail);
    }
    let position = 0;
    return {
      density: composition.density, arcLen: composition.arcLen, arcClimaxAt: composition.arcClimaxAt,
      study: Object.freeze({ ...composition.study, droneArch: Object.freeze({ ...composition.study.droneArch,
        levelTrim: composition.study.droneArch.levelTrim * levelTrim,
        additionalLevelTrim: levelTrim, evolution: Object.freeze(evolution) }) }),
      get nextTime() { return groups[position]?.time ?? Infinity; },
      next() { return groups[position++] ?? null; }
    };
  }


  // g20's interlude room is separate from the bells' existing room: no serial
  // or parallel double-reverb accumulation. Only flagged foreground drones
  // enter this bus. A bounded IR fits completely inside the five-second gap.
  const interludeEffectStates = new WeakMap();
  function getInterludeEffects(ctx, destination) {
    if (interludeEffectStates.has(ctx)) return interludeEffectStates.get(ctx);
    const nodes = [], own = node => { nodes.push(trackNode(ctx, node)); return node; };
    const input = own(ctx.createGain()), dry = own(ctx.createGain());
    const pre = own(ctx.createDelay(0.1)), reverb = own(ctx.createConvolver());
    const shelf = own(ctx.createBiquadFilter()), wet = own(ctx.createGain());
    const silentSend = own(ctx.createGain());
    const ir = ctx.createBuffer(2, Math.ceil(ctx.sampleRate * 4), ctx.sampleRate);
    const random = mulberry32(0x47323052);
    for (let channel = 0; channel < 2; channel++) {
      const data = new Float32Array(ir.length);
      for (let i = 0; i < data.length; i++) {
        const t = i / ctx.sampleRate, attack = Math.min(1, t / 0.025);
        data[i] = (random() * 2 - 1) * attack * Math.pow(1 - i / data.length, 2.6);
      }
      ir.copyToChannel(data, channel);
    }
    reverb.buffer = ir;
    dry.gain.value = 0.9; wet.gain.value = 0.26; silentSend.gain.value = 0;
    pre.delayTime.value = 0.025;
    shelf.type = 'highshelf'; shelf.frequency.value = 1600; shelf.gain.value = 1.5;
    input.connect(dry); dry.connect(destination);
    input.connect(pre); pre.connect(reverb); reverb.connect(shelf);
    shelf.connect(wet); wet.connect(destination);
    // No output from silentSend: g20 interludes do not feed the older room.
    spatialStates.get(ctx).nodes.push(...nodes);
    const state = {input, silentSend}; interludeEffectStates.set(ctx, state);
    return state;
  }

  function createG20LongGenerator(seed, baseFreq, duration, options = G20_OPTIONS) {
    const composition = createEvolvingInterludeGenerator(seed, baseFreq, duration, options);
    const random = mulberry32((seed ^ 0x53574550) >>> 0);
    return {
      density: composition.density, arcLen: composition.arcLen, arcClimaxAt: composition.arcClimaxAt,
      study: Object.freeze({...composition.study, droneArch: Object.freeze({
        ...composition.study.droneArch,
        effects: Object.freeze({roomSeconds: 4, preDelaySeconds: 0.025, dryGain: 0.9,
          wetGain: 0.26, wetShelfHz: 1600, wetShelfDb: 1.5, sweepQ: 0.45,
          tailAllowanceSeconds: 4.325, minimumDryGapSeconds: 5})})}),
      get nextTime() { return composition.nextTime; },
      next() {
        const group = composition.next();
        if (!group?.interlude) return group;
        return {...group, notes: group.notes.map(note => ({...note,
          interludeEffects: Object.freeze({startHz: 480 + random() * 70,
            peakHz: 640 + random() * 80, endHz: 460 + random() * 70,
            peakFraction: 0.45 + random() * 0.15})}))};
      }
    };
  }


  // g24 voices Long-study foreground chords as Principal/Diapason and adds
  // one slow stereo chorus. Feedback stays inside short, low-pass damped taps.
  const ORGAN_CHORUS_PROFILE = Object.freeze({
    dryGain: 0.92, wetGainPerSide: 0.18, feedback: 0.10,
    feedbackCutoffHz: 850, feedbackQ: 0.45, releaseSeconds: 0.5,
    left: Object.freeze({delaySeconds: 0.020, depthSeconds: 0.0030, rateHz: 0.060, pan: -1}),
    right: Object.freeze({delaySeconds: 0.028, depthSeconds: -0.0034, rateHz: 0.080, pan: 1})
  });

  function createChorusedOrganGenerator(seed, baseFreq, duration) {
    const composition = createSmoothOrganGenerator(seed, baseFreq, duration);
    const random = mulberry32((seed ^ 0x5052494E) >>> 0);
    return {
      density: composition.density, arcLen: composition.arcLen, arcClimaxAt: composition.arcClimaxAt,
      study: Object.freeze({ ...composition.study, droneArch: Object.freeze({ ...composition.study.droneArch,
        instrument: "principal-organ", organChorus: ORGAN_CHORUS_PROFILE,
        evolution: Object.freeze(composition.study.droneArch.evolution.map(detail => Object.freeze({
          ...detail, families: Object.freeze(detail.families.map(() => "principal-organ")) }))),
        effectOrder: Object.freeze(['registration', 'envelope', 'filter', 'chorus-with-feedback', 'room']) }) }),
      get nextTime() { return composition.nextTime; },
      next() {
        const group = composition.next();
        if (!group?.interlude) return group;
        // A firm foundation with a fuller sequence of upper harmonics. This is
        // a gently voiced Principal model, not a mixture/reed registration or
        // a claim to reproduce a particular recorded acoustic pipe rank.
        const harmonics = Object.freeze([1, 0.58 + random() * 0.06,
          0.36 + random() * 0.04, 0.28 + random() * 0.04,
          0.10 + random() * 0.03, 0.08 + random() * 0.02, 0.045, 0.055]);
        return { ...group,
          interlude: Object.freeze({ ...group.interlude, instrument: "principal-organ",
            evolution: Object.freeze({ ...group.interlude.evolution,
              families: Object.freeze(group.interlude.evolution.families.map(() => "principal-organ")) }) }),
          notes: group.notes.map(note => ({ ...note,
            organ: Object.freeze({ ...note.organ, registration: "principal-diapason",
              harmonics, chorus: ORGAN_CHORUS_PROFILE }) })) };
      }
    };
  }

  function createOrganChorus(ctx, destination, note, time) {
    const p = note.organ.chorus, end = time + note.duration;
    const nodes = [], own = node => { nodes.push(trackNode(ctx, node)); return node; };
    try {
      const input = own(ctx.createGain()), dry = own(ctx.createGain());
      const mono = own(ctx.createGain());
      // Preserve the dry stop placement. A common wet source feeds the two
      // independently moving taps; full-width outputs carry their difference.
      mono.channelCount = 1; mono.channelCountMode = 'explicit'; mono.channelInterpretation = 'speakers';
      dry.gain.value = p.dryGain;
      input.connect(dry); dry.connect(destination); input.connect(mono);
      for (const side of [p.left, p.right]) {
        const delay = own(ctx.createDelay(0.08)), lfo = own(ctx.createOscillator());
        const depth = own(ctx.createGain()), feedback = own(ctx.createGain());
        const damping = own(ctx.createBiquadFilter()), wet = own(ctx.createGain());
        const pan = own(ctx.createStereoPanner());
        delay.delayTime.setValueAtTime(side.delaySeconds, time);
        lfo.type = 'sine'; lfo.frequency.value = side.rateHz;
        depth.gain.value = side.depthSeconds;
        lfo.connect(depth); depth.connect(delay.delayTime);
        damping.type = 'lowpass'; damping.frequency.value = p.feedbackCutoffHz; damping.Q.value = p.feedbackQ;
        feedback.gain.setValueAtTime(p.feedback, time);
        feedback.gain.setValueAtTime(p.feedback, end - p.releaseSeconds);
        feedback.gain.linearRampToValueAtTime(0, end);
        const level = p.wetGainPerSide * (1 - p.feedback);
        wet.gain.setValueAtTime(level, time);
        wet.gain.setValueAtTime(level, end - p.releaseSeconds);
        wet.gain.linearRampToValueAtTime(0, end);
        pan.pan.value = side.pan;
        mono.connect(delay);
        delay.connect(damping); damping.connect(feedback); feedback.connect(delay);
        delay.connect(wet); wet.connect(pan); pan.connect(destination);
        lfo.start(time); lfo.stop(end);
      }
      registerVoice(ctx, nodes, end);
      if (ctx !== audioContext) spatialStates.get(ctx).nodes.push(...nodes);
      return input;
    } catch (error) {
      for (const node of nodes) {
        try { node.stop?.(time); } catch {}
        try { node.disconnect(); } catch {}
        activeNodes.delete(node);
      }
      throw error;
    }
  }


  function scheduleChorusedOrgan(ctx, destination, note, time) {
    const nodes = [], own = node => { nodes.push(trackNode(ctx, node)); return node; };
    try {
      const amp = own(ctx.createGain()), lp = own(ctx.createBiquadFilter());
      const partials = note.organ.harmonics;
      // Hold oscillator power constant as the registration varies. Octave
      // stops provide body; the subdued higher partials avoid a sharp edge.
      const normalization = 1 / Math.sqrt(partials.reduce((sum, level) => sum + level * level, 0));
      amp.gain.setValueAtTime(0, time);
      for (const point of note.envelope) {
        amp.gain.linearRampToValueAtTime(note.volume * note.organ.outputGain * point.value,
          time + point.time);
      }
      const fx = note.interludeEffects, room = getOrganEffects(ctx, destination, note.organ.room);
      lp.type = "lowpass"; lp.Q.value = 0.45;
      lp.frequency.setValueAtTime(fx.startHz, time);
      lp.frequency.exponentialRampToValueAtTime(fx.peakHz, time + note.duration * fx.peakFraction);
      lp.frequency.exponentialRampToValueAtTime(fx.endHz, time + note.duration);
      amp.connect(lp);
      const output = createNoteDrift(ctx, room.input, room.silentSend, time, note.duration, note.pan);
      lp.connect(createOrganChorus(ctx, output, note, time));
      partials.forEach((level, i) => {
        const oscillator = own(ctx.createOscillator()), stop = own(ctx.createGain());
        const position = own(ctx.createStereoPanner());
        oscillator.type = "sine";
        oscillator.frequency.value = note.freq * (i + 1);
        stop.gain.value = level * normalization;
        position.pan.value = note.organ.stopPans[i];
        oscillator.connect(stop); stop.connect(position); position.connect(amp);
        oscillator.start(time); oscillator.stop(time + note.duration);
      });
      registerVoice(ctx, nodes, time + note.duration);
      if (ctx !== audioContext) spatialStates.get(ctx).nodes.push(...nodes);
    } catch (error) {
      for (const node of nodes) {
        try { node.stop?.(time); } catch {}
        try { node.disconnect(); } catch {}
        activeNodes.delete(node);
      }
      throw error;
    }
  }



  // g23 changes only the foreground interlude instrument. Retain g22's score,
  // harmonic choices, voice envelopes, timing, filter sweep and dedicated room.
  // A separate random stream selects full, softly voiced pipe registrations.
  function createSmoothOrganGenerator(seed, baseFreq, duration) {
    const composition = createG20LongGenerator(seed, baseFreq, duration, G22_OPTIONS);
    const random = mulberry32((seed ^ 0x4F52474E) >>> 0);
    const organEvolution = detail => Object.freeze({ ...detail,
      families: Object.freeze(detail.families.map(() => "rich-pipe-organ")) });
    const { granularTextures, ...arch } = composition.study.droneArch;
    return {
      density: composition.density, arcLen: composition.arcLen, arcClimaxAt: composition.arcClimaxAt,
      study: Object.freeze({ ...composition.study, droneArch: Object.freeze({ ...arch,
        instrument: "rich-pipe-organ", synthesis: "additive-harmonic",
        organLevelCalibration: 1.4,
        effects: Object.freeze({ ...arch.effects, wetGain: 0.32 }),
        evolution: Object.freeze(arch.evolution.map(organEvolution)) }) }),
      get nextTime() { return composition.nextTime; },
      next() {
        const group = composition.next();
        if (!group?.interlude) return group;
        // One registration for the whole chord. Variation is static per
        // statement, without beating, tremolo, percussion or a rotary effect.
        const harmonics = Object.freeze([1, 0.58 + random() * 0.06,
          0.24 + random() * 0.04, 0.20 + random() * 0.04,
          0.045 + random() * 0.015, 0.05 + random() * 0.015, 0.008, 0.025]);
        const stopPans = Object.freeze([0, -0.42, 0.24, 0.42, -0.22, 0.22, -0.3, 0.3]);
        return { ...group,
          interlude: Object.freeze({ ...group.interlude,
            instrument: "rich-pipe-organ", evolution: organEvolution(group.interlude.evolution) }),
          notes: group.notes.map(note => {
            const { granular, detune, ...retained } = note;
            return { ...retained, organ: Object.freeze({
              registration: "warm-foundation-and-octaves", harmonics, stopPans,
              outputGain: granular.outputGain * 1.4,
              pitchModulation: 0, tremolo: 0, percussion: false, rotary: false
            }) };
          }) };
      }
    };
  }

  // A broader organ room, with no second send into the bells' reverb. The
  // impulse still ends at four seconds, inside the existing five-second gap.
  const organEffectStates = new WeakMap();
  function getOrganEffects(ctx, destination, room) {
    if (room === 'audible-convolution-g27') return getAudibleOrganEffects(ctx, destination);
    if (room === 'long-convolution-g26') return getLongOrganEffects(ctx, destination);
    if (organEffectStates.has(ctx)) return organEffectStates.get(ctx);
    const nodes = [], own = node => { nodes.push(trackNode(ctx, node)); return node; };
    const input = own(ctx.createGain()), dry = own(ctx.createGain());
    const pre = own(ctx.createDelay(0.1)), reverb = own(ctx.createConvolver());
    const shelf = own(ctx.createBiquadFilter()), wet = own(ctx.createGain());
    const silentSend = own(ctx.createGain());
    const ir = ctx.createBuffer(2, Math.ceil(ctx.sampleRate * 4), ctx.sampleRate);
    const random = mulberry32(0x47323352);
    for (let channel = 0; channel < 2; channel++) {
      const data = new Float32Array(ir.length);
      for (let i = 0; i < data.length; i++) {
        const t = i / ctx.sampleRate, attack = Math.min(1, t / 0.025);
        data[i] = (random() * 2 - 1) * attack * Math.pow(1 - i / data.length, 1.9);
      }
      ir.copyToChannel(data, channel);
    }
    reverb.buffer = ir;
    dry.gain.value = 0.9; wet.gain.value = 0.32; silentSend.gain.value = 0;
    pre.delayTime.value = 0.025;
    shelf.type = 'highshelf'; shelf.frequency.value = 1600; shelf.gain.value = 1.5;
    input.connect(dry); dry.connect(destination);
    input.connect(pre); pre.connect(reverb); reverb.connect(shelf);
    shelf.connect(wet); wet.connect(destination);
    spatialStates.get(ctx).nodes.push(...nodes);
    const state = {input, silentSend}; organEffectStates.set(ctx, state);
    return state;
  }

  function scheduleSmoothOrgan(ctx, destination, note, time) {
    const nodes = [], own = node => { nodes.push(trackNode(ctx, node)); return node; };
    try {
      const amp = own(ctx.createGain()), lp = own(ctx.createBiquadFilter());
      const partials = note.organ.harmonics;
      // Hold oscillator power constant as the registration varies. Octave
      // stops provide body; the subdued higher partials avoid a sharp edge.
      const normalization = 1 / Math.sqrt(partials.reduce((sum, level) => sum + level * level, 0));
      amp.gain.setValueAtTime(0, time);
      for (const point of note.envelope) {
        amp.gain.linearRampToValueAtTime(note.volume * note.organ.outputGain * point.value,
          time + point.time);
      }
      const fx = note.interludeEffects, room = getOrganEffects(ctx, destination, note.organ.room);
      lp.type = "lowpass"; lp.Q.value = 0.45;
      lp.frequency.setValueAtTime(fx.startHz, time);
      lp.frequency.exponentialRampToValueAtTime(fx.peakHz, time + note.duration * fx.peakFraction);
      lp.frequency.exponentialRampToValueAtTime(fx.endHz, time + note.duration);
      amp.connect(lp);
      lp.connect(createNoteDrift(ctx, room.input, room.silentSend, time, note.duration, note.pan));
      partials.forEach((level, i) => {
        const oscillator = own(ctx.createOscillator()), stop = own(ctx.createGain());
        const position = own(ctx.createStereoPanner());
        oscillator.type = "sine";
        oscillator.frequency.value = note.freq * (i + 1);
        stop.gain.value = level * normalization;
        position.pan.value = note.organ.stopPans[i];
        oscillator.connect(stop); stop.connect(position); position.connect(amp);
        oscillator.start(time); oscillator.stop(time + note.duration);
      });
      registerVoice(ctx, nodes, time + note.duration);
      if (ctx !== audioContext) spatialStates.get(ctx).nodes.push(...nodes);
    } catch (error) {
      for (const node of nodes) {
        try { node.stop?.(time); } catch {}
        try { node.disconnect(); } catch {}
        activeNodes.delete(node);
      }
      throw error;
    }
  }


  // g25 reflects events and recipes, not sampled audio. Natural decays run forward.
  function createMirroredStudyGenerator(seed, baseFreq, duration, compositionOptions = {}) {
    const clone = value => JSON.parse(JSON.stringify(value));
    const suspendedHarmony = compositionOptions.suspendedHarmony === true;
    const completePairs = compositionOptions.completeThemePairs === true;
    const separatedMirror = completePairs && compositionOptions.separateMirror === true;
    const raw = createStruckStudyGenerator(seed, baseFreq, Infinity, true, G22_OPTIONS);
    const originalTheme = (compositionOptions.sourceTheme?.pitches ?? raw.study.theme).slice();
    const forwardSlots = originalTheme.map((_, i) => i);
    const slots = completePairs ? [...forwardSlots, ...forwardSlots.slice().reverse()] : [0,1,2,3,4,5,4,3,2,1,0];
    const theme = slots.map(i => originalTheme[i]);
    const tail = VOICE_SETTLE_SECONDS + 0.1 + 10 + 0.015 + 0.25;
    const startTime = 0.05, sectionGap = compositionOptions.sectionGapSeconds ?? 5, statementDuration = 22;
    const maximumDuration = compositionOptions.maximumDurationSeconds ?? 1800;
    const halves = [], candidates = [];
    // One expanding/contracting arch, stretched for the selected total length.
    const countsFor = h => completePairs
      ? Array.from({length:h-1}, (_,i) => h === 2 ? 3 :
          1 + Math.floor(2*Math.min(i,h-2-i)/Math.max(1,Math.floor((h-2)/2))))
      : Array.from({length: 2*h-1}, (_, i) => h === 1 ? 3 :
          1 + Math.floor(2*Math.min(i, 2*h-2-i)/(h-1)));
    for (let h = 1; h <= 64; h++) {
      const source = Array.from({length: completePairs ? originalTheme.length : 11}, () => raw.next());
      const originals = source.map((g,i) => {
        const n = g.notes.find(n => n.kind === 'bell');
        if (!completePairs) return n;
        const freq = originalTheme[i];
        return {...n, freq, voices:n.voices.map(v => ({...v, frequency:freq+(v.frequency-n.freq)}))};
      });
      const gaps = originals.slice(1,completePairs ? originals.length : 6)
        .map((n,i) => Math.max(4,n.time-originals[i].time));
      // Keep both occurrences of the turning note, one seeded beat apart.
      // The return reuses every forward recipe and reflects its inter-onset gaps.
      const reflectedGaps = completePairs
        ? [...gaps,Math.max(4,raw.nextTime-originals.at(-1).time),...gaps.slice().reverse()]
        : [...gaps,...gaps.slice().reverse()];
      const offsets = [0];
      reflectedGaps.forEach(gap => offsets.push(offsets.at(-1)+gap));
      const bells = slots.map((slot,i) => ({...clone(originals[slot]),time:offsets[i]}));
      const directSpan = offsets.at(-1)+bells.at(-1).duration;
      // Begin the interlude while the final bell is fading, rather than
      // waiting through the nearly inaudible end of its exponential decay.
      const hold = compositionOptions.bellTailHandoff
        ? Math.max(4, Math.min(12, bells.at(-1).duration*.35)) : bells.at(-1).duration;
      let span = offsets.at(-1)+hold;
      const finalTailExtension = directSpan-span;
      let forwardSpan = null;
      if (separatedMirror) {
        const turningBell = bells[originalTheme.length-1];
        const forwardHold = compositionOptions.bellTailHandoff
          ? Math.max(4, Math.min(12, turningBell.duration*.35)) : turningBell.duration;
        forwardSpan = turningBell.time+forwardHold;
        // Replace only the turning interval with a handoff and organ passage.
        // The return retains every internal gap and corresponding strike recipe.
        span = forwardSpan+span-bells[originalTheme.length].time;
      }
      // Retain the quiet accompaniment's voice count and gain. In the separated
      // form it sits inside the forward statement, away from the organ passage.
      const background = source.flatMap(g=>g.notes).filter(n=>n.kind==='bass')
        .map(n=>({...clone(n),time:((forwardSpan??span)-n.duration)/2}));
      halves.push({bells,background,span,gaps:reflectedGaps,finalTailExtension,forwardSpan});
      const counts=countsFor(separatedMirror?2*h:h);
      const end=startTime+(completePairs?1:2)*halves.reduce((sum,p)=>sum+p.span,0)
        +statementDuration*counts.reduce((a,b)=>a+b,0)+sectionGap*(separatedMirror?2*(2*h-1):completePairs?2*(h-1):4*h-2)
        +halves[completePairs?h-1:0].finalTailExtension;
      if(h>=(completePairs?(compositionOptions.minimumPairCount??2):(compositionOptions.minimumHalfCount??3))&&
        end+tail>=(compositionOptions.minimumDurationSeconds??600)&&end+tail<=maximumDuration)
        candidates.push({halfCount:h,counts,end,exportDuration:end+tail});
      if(end+tail>maximumDuration)break;
    }
    if(!candidates.length) {
      const error = new Error(completePairs
        ? 'This reference theme needs a faster seed to fit two complete theme–mirror pairs within 30 minutes.'
        : 'No complete mirrored Long form in the duration range');
      if (completePairs) error.code = 'LONG_FORM_DURATION';
      throw error;
    }
    const chosen=candidates.reduce((best,c)=>Math.abs(c.exportDuration-duration)<Math.abs(best.exportDuration-duration)?c:best);
    const h=chosen.halfCount,passCount=completePairs?h:2*h;
    const paletteOrder=completePairs?[...Array(h).keys()]
      :[...Array(h).keys(),...Array(h).keys()].map((i,j)=>j<h?i:h-1-i);
    const groups=[],entries=[],passes=[];
    let cursor=startTime;
    const appendInterlude = () => {
      cursor+=sectionGap;
      const swells=chosen.counts[entries.length],end=cursor+swells*statementDuration;
      const entry={index:entries.length+1,start:cursor,end,returnTime:end+sectionGap,
        swells,pairedIndex:chosen.counts.length-entries.length};
      entries.push(entry);
      cursor=end+sectionGap;
      return entry;
    };
    for(let cycle=0;cycle<passCount;cycle++){
      const palette=paletteOrder[cycle],pass=halves[palette],start=cursor;
      let mirrorShift=0,turningInterlude=null;
      for(let slot=0;slot<pass.bells.length;slot++){
        if(separatedMirror&&slot===originalTheme.length){
          cursor=start+pass.forwardSpan;
          turningInterlude=appendInterlude();
          mirrorShift=cursor-(start+pass.bells[slot].time);
        }
        const bell={...clone(pass.bells[slot]),time:start+pass.bells[slot].time+mirrorShift};
        const ending=cycle===passCount-1&&slot===pass.bells.length-1;
        groups.push({time:bell.time,notes:[bell],ending,
          ...(ending?{endingKind:'mirrored-theme-end'}:{}),
          study:{cycle,slot,palette,mirroredSlot:slots.length-1-slot,varied:false,
            ...(completePairs?{direction:slot<originalTheme.length?'forward':'reverse',sourceSlot:slots[slot]}:{})}});
      }
      if(pass.background.length){
        const notes=pass.background.map(n=>({...clone(n),time:start+n.time}));
        groups.push({time:Math.min(...notes.map(n=>n.time)),notes,ending:false,
          background:{cycle,palette,centered:true}});
      }
      const span = pass.span+(cycle===passCount-1?pass.finalTailExtension:0)
        +(turningInterlude?turningInterlude.end-turningInterlude.start+2*sectionGap:0);
      cursor=start+span;passes.push({cycle,palette,start,end:cursor,span,
        ...(completePairs?{forwardEnd:start+pass.bells[originalTheme.length-1].time,
          mirrorStart:start+pass.bells[originalTheme.length].time+mirrorShift,forwardStrikeCount:originalTheme.length}:{}),
        ...(turningInterlude?{turningInterlude:turningInterlude.index}:{}),
        ...(compositionOptions.bellTailHandoff?{bellDirectEnd:separatedMirror
          ?start+span+(cycle===passCount-1?0:pass.finalTailExtension)
          :start+pass.span+pass.finalTailExtension}: {})});
      if(cycle===passCount-1)continue;
      appendInterlude();
    }
    // g24 supplies the quiet Principal registration, chorus and energy budget.
    const organSource=createChorusedOrganGenerator(seed,baseFreq,1800),organTemplates=[];
    for(let g;(g=organSource.next());)if(g.interlude)organTemplates.push(g);
    const pc=f=>((Math.round(12*Math.log2(f/baseFreq))%12)+12)%12;
    const palette=[
      {name:'I',root:0,quality:'major',pitches:[0,4,7]},
      {name:'ii',root:2,quality:'minor',pitches:[2,5,9]},
      {name:'IV',root:5,quality:'major',pitches:[5,9,0]},
      {name:'vi',root:9,quality:'minor',pitches:[9,0,4]},
      ...[0,2,5,7,9].map((root,i)=>({name:['I','ii','IV','V','vi'][i]+' (open fifth)',
        root,quality:'open-fifth',pitches:[root,(root+7)%12]}))];
    if(suspendedHarmony){
      const collection=[0,2,4,5,7,9];
      for(const [quality,interval] of [['sus2',2],['sus4',5]]){
        for(const [index,root] of [0,2,5,7,9].entries()){
          const pitches=[root,(root+interval)%12,(root+7)%12];
          if(pitches.every(p=>collection.includes(p)))
            palette.push({name:['I','ii','IV','V','vi'][index]+' '+quality,root,quality,pitches});
        }
      }
    }
    const voicings=chord=>{
      const result=[],pitches=chord.pitches.flatMap(p=>[-24,-12,0,12,24].map(o=>p+o))
        .filter(p=>baseFreq*2**(p/12)>=DRONE_FLOOR_HZ&&baseFreq*2**(p/12)<=349.23).sort((a,b)=>a-b);
      function add(chosen,start){
        if(chosen.length===chord.pitches.length){
          const inversion=chord.pitches.indexOf((chosen[0]%12+12)%12);
          if(inversion>(chord.quality==='open-fifth'?0:1)||baseFreq*2**(chosen[0]/12)>200||
            chosen.at(-1)-chosen[0]>19||(baseFreq*2**(chosen[0]/12)<130&&chosen[1]-chosen[0]<5))return;
          // Keep a suspension above its root and fifth: no low-register seconds.
          if(chord.quality.startsWith('sus')&&(inversion!==0||chosen.at(-1)-chosen[0]<=12))return;
          result.push({semitones:chosen,inversion,spacing:chosen.at(-1)-chosen[0]>12?'open':'close'});return;
        }
        for(let i=start;i<pitches.length;i++){
          const p=pitches[i];if(chosen.some(q=>(p-q)%12===0)||(chosen.length&&p-chosen.at(-1)<3))continue;
          add([...chosen,p],i+1);
        }
      }
      add([],0);return result;
    };
    const options=palette.map(c=>({...c,voicings:voicings(c)})),random=mulberry32((seed^0x4D495252)>>>0);
    const suspensionRandom=mulberry32((seed^0x53555350)>>>0);
    const choose=(items,score)=>{
      const weights=items.map(x=>Math.exp(score(x)));let draw=random()*weights.reduce((a,b)=>a+b,0);
      return items.find((_,i)=>(draw-=weights[i])<0)||items.at(-1);
    };
    const bells=groups.flatMap(g=>g.notes).filter(n=>n.kind==='bell');
    const contextFor=entry=>({
      before:bells.filter(n=>n.time<entry.start).slice(-4),
      after:bells.filter(n=>n.time>=entry.returnTime-1e-8).slice(0,4),
      overlap:groups.flatMap(g=>g.notes).filter(n=>n.time<entry.end+(compositionOptions.organTailSeconds??tail)&&n.time+n.duration+tail>entry.start)
    });
    const power=points=>points.slice(1).reduce((sum,p,i)=>{
      const a=points[i];return sum+(p.time-a.time)*(a.value**2+a.value*p.value+p.value**2)/3;
    },0);
    const valueAt=(points,t)=>{
      const j=points.findIndex(p=>p.time>=t);if(j<=0)return points[0].value;
      const a=points[j-1],b=points[j];return a.value+(b.value-a.value)*(t-a.time)/(b.time-a.time);
    };
    function statement(template,semitones){
      const originals=template.notes,budget=originals.reduce((sum,n)=>sum+n.volume,0);
      const weights=semitones.length===3?[.45,.25,.30]:[.625,.375],registration=clone(originals[0].organ);
      const notes=semitones.map((pitch,i)=>{
        const sourceIndex=i===semitones.length-1?originals.length-1:Math.min(i,originals.length-1);
        const source=originals[sourceIndex],n=clone(source),d=n.duration,count=Math.ceil(d/.25);
        n.envelope=Array.from({length:count+1},(_,k)=>{
          const t=d*k/count;return {time:t,value:k===0||k===count?0:(valueAt(source.envelope,t)+valueAt(source.envelope,d-t))/2};
        });
        n.freq=baseFreq*2**(pitch/12);n.time=(statementDuration-d)/2;n.volume=budget*weights[i];n.interludeVoice=i;
        n.organ={...registration,outputGain:source.organ.outputGain};
        const edgeHz=Math.sqrt(n.interludeEffects.startHz*n.interludeEffects.endHz);
        n.interludeEffects={...n.interludeEffects,startHz:edgeHz,endHz:edgeHz,peakFraction:.5};return n;
      });
      // Preserve quiet planned chord energy when voice count/envelope changes.
      const energy=ns=>ns.reduce((sum,n)=>sum+power(n.envelope)*(n.volume*n.organ.outputGain)**2,0);
      const scale=Math.sqrt(energy(originals)/energy(notes));
      notes.forEach(n=>n.envelope.forEach(p=>{p.value*=scale;}));return notes;
    }
    let previous=null,templateCursor=0;
    for(let i=0;i<(completePairs?Math.ceil(entries.length/2):h);i++){
      const pair=[entries[i]];if(i!==entries.length-1-i)pair.push(entries[entries.length-1-i]);
      const contexts=pair.map(contextFor);
      const safe=options.filter(c=>c.voicings.length&&c.pitches.every(p=>contexts.every(ctx=>
        ctx.overlap.every(n=>![1,6,11].includes((p-pc(n.freq)+12)%12)))));
      if(!safe.length)throw new Error('No chord compatible with both reflected interludes');
      let choices=safe;
      if(suspendedHarmony){
        const suspended=safe.filter(c=>c.quality.startsWith('sus'));
        // An occasional color, with no consecutive suspended choices outward.
        const useSuspension=!previous?.quality.startsWith('sus')&&suspensionRandom()<.28&&suspended.length;
        choices=useSuspension?suspended:safe.filter(c=>!c.quality.startsWith('sus'));
      }
      const chord=choose(choices,c=>{
        let coverage=0,endpoints=0;
        for(const ctx of contexts){
          ctx.before.forEach((n,j)=>{if(c.pitches.includes(pc(n.freq)))coverage+=(j+1)/ctx.before.length;});
          ctx.after.forEach((n,j)=>{if(c.pitches.includes(pc(n.freq)))coverage+=(ctx.after.length-j)/ctx.after.length;});
          endpoints+=[ctx.before.at(-1),ctx.after[0]].filter(n=>n&&c.pitches.includes(pc(n.freq))).length;
        }
        return .45*coverage/pair.length+.6*endpoints/pair.length+(c.pitches.length===3?.65:0)-(previous?.name===c.name?1.25:0)
          +(c.quality==='sus2'?Math.log(3):0);
      });
      const voicing=choose(chord.voicings,c=>{
        if(!previous)return -Math.abs(c.semitones[0])*.08;
        const old=previous.semitones,next=c.semitones,common=next.filter(p=>old.includes(p)).length;
        const motion=next.reduce((sum,p)=>sum+Math.min(...old.map(q=>Math.abs(p-q))),0)/next.length;
        const bassLeap=Math.abs(next[0]-old[0]);
        return common*.55-motion*.12-bassLeap*.12-Math.max(0,bassLeap-5)*.2;
      });
      const count=pair[0].swells;
      const left=Array.from({length:Math.ceil(count/2)},()=>statement(organTemplates[templateCursor++%organTemplates.length],voicing.semitones));
      let resolution=null;
      // Only a middle statement may resolve, preserving reflected statements.
      // Many suspensions remain open; the target must also fit lingering bells.
      if(chord.quality.startsWith('sus')&&count%2===1&&suspensionRandom()<.4){
        const target=safe.find(c=>c.root===chord.root&&['major','minor'].includes(c.quality));
        if(target){
          const voice=voicing.semitones.findIndex(p=>(p%12+12)%12===chord.pitches[1]);
          const step=(target.quality==='major'?4:3)-(chord.quality==='sus2'?2:5);
          const pitches=voicing.semitones.map((p,j)=>p+(j===voice?step:0));
          const freq=baseFreq*2**(pitches[voice]/12);
          if(freq>=DRONE_FLOOR_HZ&&freq<=349.23&&pitches.at(-1)-pitches[0]<=19&&
             pitches.every((p,j)=>j===0||p-pitches[j-1]>=3)){
            const note=left.at(-1)[voice];
            note.organResolution=Object.freeze({freq,at:note.duration*.58,crossfadeSeconds:1.5});
            resolution={name:target.name,quality:target.quality,voice,statement:(count+1)/2,
              semitones:pitches,pitchClasses:target.pitches.slice()};
          }
        }
      }
      const statements=Array.from({length:count},(_,j)=>left[Math.min(j,count-1-j)]);
      pair.forEach((entry,pairIndex)=>{
        const ctx=contexts[pairIndex];
        entry.harmony={name:chord.name,quality:chord.quality,root:chord.root,pitchClasses:chord.pitches.slice(),
          semitones:voicing.semitones.slice(),inversion:voicing.inversion,spacing:voicing.spacing,voiceCount:voicing.semitones.length,
          precedingPitches:ctx.before.map(n=>pc(n.freq)),followingPitches:ctx.after.map(n=>pc(n.freq)),
          overlappingPitchClasses:[...new Set(ctx.overlap.map(n=>pc(n.freq)))].sort((a,b)=>a-b),
          ...(resolution?{resolution:clone(resolution)}:{})};
        for(let j=0;j<count;j++){
          const time=entry.start+j*statementDuration;
          groups.push({time,ending:false,interlude:{index:entry.index,swell:j+1,swells:count,harmony:entry.harmony,
            instrument:'principal-organ',pairedIndex:entry.pairedIndex,
            evolution:{movement:null,symmetricEnvelope:true,families:statements[j].map(()=>'principal-organ')}},
            notes:statements[j].map(n=>({...clone(n),time:time+n.time}))});
        }
      });
      previous={name:chord.name,quality:chord.quality,semitones:voicing.semitones};
    }
    groups.sort((a,b)=>a.time-b.time);let position=0;
    return {
      density:raw.density,arcLen:0,arcClimaxAt:-1,
      study:Object.freeze({form:separatedMirror?'theme-organ-mirror':completePairs?'theme-mirror-pairs':'nested-mirror',scale:compositionOptions.sourceTheme?.reference?.construction==='walk-28'?[0,2,4,5,7,9,11]:[0,2,4,5,7,9],theme,sourceTheme:originalTheme,
        pitchPolicy:completePairs?'complete-theme-then-retrograde':'exact-mirrored-theme',endingPolicy:'complete-mirror',
        ...(completePairs?{sourceReference:compositionOptions.sourceTheme?.reference??null}:{}),
        mirror:{slotOrder:slots,paletteOrder,passCount,halfCount:h,passes,start:startTime,end:cursor,
          ...(completePairs?{pairCount:passCount,forwardStrikeCount:originalTheme.length,
            strikesPerPair:slots.length,repeatTurningNote:true,globalPaletteMirror:false}:{}),
          ...(separatedMirror?{turningInterval:'organ-interlude'}:{}),
          midpoint:(startTime+cursor)/2,sectionGapSeconds:sectionGap,eventSymmetry:!compositionOptions.bellTailHandoff,reverseAudio:false,
          ...(compositionOptions.bellTailHandoff?{handoff:'bell-tail-overlap',orderSymmetry:true}: {})},
        droneArch:{...clone(organSource.study.droneArch),pattern:chosen.counts,form:'single-mirrored-arch',interludes:entries,
          ...(completePairs?{placement:separatedMirror?'between-theme-and-mirror-and-between-pairs':'after-every-complete-theme-mirror-pair',minimumInterludes:separatedMirror?3:1,
            targetDurationSeconds:duration,sourceTargetDuration:duration,
            addedDuration:entries.reduce((sum,e)=>sum+e.end-e.start+2*sectionGap,0)}:{}),
          evolution:groups.filter(g=>g.interlude).map(g=>g.interlude.evolution),
          harmony:{...clone(organSource.study.droneArch.harmony),policy:'paired-melody-context',
            ...(suspendedHarmony?{allowedQualities:['major','minor','open-fifth','sus2','sus4'],
              suspensionChance:.28,sus2Weight:3,sus4Weight:1,resolutionChance:.4,
              suspensionVoicing:'open-root-position',resolution:'single-voice-crossfade'}:{})},minimumDryGapSeconds:sectionGap}}),
      get nextTime(){return groups[position]?.time??Infinity;},next(){return groups[position++]??null;}
    };
  }


  // g26 changes the interlude room only; melody accompaniment stays on the
  // original scheduleBassVoice FM path. The longer gaps also reflect in time.
  const LONG_ORGAN_ROOM = Object.freeze({
    kind: 'convolution', impulseSeconds: 12, preDelaySeconds: .025,
    roomSeconds: 12, tailAllowanceSeconds: 12.325, minimumDryGapSeconds: 13,
    dryGain: .9, wetGain: .48, wetShelfHz: 1600, wetShelfDb: 1.5,
    sectionGapSeconds: 13, backgroundInstrument: 'legacy-fm-drone'
  });
  function createLongOrganRoomGenerator(seed, baseFreq, duration) {
    const composition = createMirroredStudyGenerator(seed, baseFreq, duration,
      {sectionGapSeconds: LONG_ORGAN_ROOM.sectionGapSeconds});
    return {
      density: composition.density, arcLen: composition.arcLen, arcClimaxAt: composition.arcClimaxAt,
      study: Object.freeze({...composition.study,
        backgroundInstrument: LONG_ORGAN_ROOM.backgroundInstrument,
        droneArch: Object.freeze({...composition.study.droneArch,
          effects: Object.freeze({...composition.study.droneArch.effects, ...LONG_ORGAN_ROOM})})}),
      get nextTime() { return composition.nextTime; },
      next() {
        const group = composition.next();
        if (!group?.interlude) return group;
        return {...group, notes: group.notes.map(note => ({...note,
          organ: Object.freeze({...note.organ, room:'long-convolution-g26'})}))};
      }
    };
  }

  const longOrganEffectStates = new WeakMap();
  function getLongOrganEffects(ctx, destination) {
    if (longOrganEffectStates.has(ctx)) return longOrganEffectStates.get(ctx);
    const p = LONG_ORGAN_ROOM;
    const nodes = [], own = node => { nodes.push(trackNode(ctx, node)); return node; };
    try {
      const input = own(ctx.createGain()), dry = own(ctx.createGain());
      const pre = own(ctx.createDelay(.1)), reverb = own(ctx.createConvolver());
      const shelf = own(ctx.createBiquadFilter()), wet = own(ctx.createGain());
      const silentSend = own(ctx.createGain());
      const ir = ctx.createBuffer(2, Math.ceil(ctx.sampleRate*p.impulseSeconds), ctx.sampleRate);
      const random = mulberry32(0x47323652);
      for (let channel = 0; channel < 2; channel++) {
        const data = new Float32Array(ir.length);
        for (let i = 0; i < data.length; i++) {
          const t = i/ctx.sampleRate, attack = Math.min(1, t/.025);
          data[i] = (random()*2-1)*attack*Math.pow(1-i/data.length, 1.9);
        }
        ir.copyToChannel(data,channel);
      }
      reverb.buffer = ir;
      dry.gain.value = p.dryGain; wet.gain.value = p.wetGain; silentSend.gain.value = 0;
      pre.delayTime.value = p.preDelaySeconds;
      shelf.type = 'highshelf'; shelf.frequency.value = p.wetShelfHz; shelf.gain.value = p.wetShelfDb;
      input.connect(dry); dry.connect(destination);
      input.connect(pre); pre.connect(reverb); reverb.connect(shelf);
      shelf.connect(wet); wet.connect(destination);
      spatialStates.get(ctx).nodes.push(...nodes);
      const state = {input,silentSend}; longOrganEffectStates.set(ctx,state);
      return state;
    } catch (error) {
      for (const node of nodes) {try {node.disconnect();} catch {} activeNodes.delete(node);}
      throw error;
    }
  }


  // g27 exposes a fuller organ tail and removes the long empty handoffs.
  // Only reverb may overlap the returning bells; all direct voices finish first.
  const AUDIBLE_ORGAN_ROOM = Object.freeze({
    kind: 'convolution', impulseSeconds: 12, preDelaySeconds: .025,
    roomSeconds: 12, impulseDecayExponent: .9, tailAllowanceSeconds: 12.325, minimumDryGapSeconds: 2,
    dryGain: .8, wetGain: 1.1, wetShelfHz: 1600, wetShelfDb: 1.5,
    sectionGapSeconds: 2, bellTailHandoff: true, tailMayOverlapBells: true,
    bellHoldFraction: .35, bellHoldMinimumSeconds: 4, bellHoldMaximumSeconds: 12,
    backgroundInstrument: 'legacy-fm-drone'
  });
  function createAudibleOrganRoomGenerator(seed, baseFreq, duration, suspendedHarmony = false, compositionOptions = {}) {
    const composition = createMirroredStudyGenerator(seed, baseFreq, duration,
      {...compositionOptions, sectionGapSeconds: AUDIBLE_ORGAN_ROOM.sectionGapSeconds,
        organTailSeconds: AUDIBLE_ORGAN_ROOM.tailAllowanceSeconds, bellTailHandoff: true, suspendedHarmony});
    return {
      density: composition.density, arcLen: composition.arcLen, arcClimaxAt: composition.arcClimaxAt,
      study: Object.freeze({...composition.study,
        backgroundInstrument: AUDIBLE_ORGAN_ROOM.backgroundInstrument,
        droneArch: Object.freeze({...composition.study.droneArch,
          effects: Object.freeze({...composition.study.droneArch.effects, ...AUDIBLE_ORGAN_ROOM})})}),
      get nextTime() { return composition.nextTime; },
      next() {
        const group = composition.next();
        if (!group?.interlude) return group;
        return {...group, notes: group.notes.map(note => ({...note,
          organ: Object.freeze({...note.organ, room:'audible-convolution-g27'})}))};
      }
    };
  }

  const audibleOrganEffectStates = new WeakMap();
  function getAudibleOrganEffects(ctx, destination) {
    if (audibleOrganEffectStates.has(ctx)) return audibleOrganEffectStates.get(ctx);
    const p = AUDIBLE_ORGAN_ROOM;
    const nodes = [], own = node => { nodes.push(trackNode(ctx, node)); return node; };
    try {
      const input = own(ctx.createGain()), dry = own(ctx.createGain());
      const pre = own(ctx.createDelay(.1)), reverb = own(ctx.createConvolver());
      const shelf = own(ctx.createBiquadFilter()), wet = own(ctx.createGain());
      const silentSend = own(ctx.createGain());
      const ir = ctx.createBuffer(2, Math.ceil(ctx.sampleRate*p.impulseSeconds), ctx.sampleRate);
      const random = mulberry32(0x47323652);
      for (let channel = 0; channel < 2; channel++) {
        const data = new Float32Array(ir.length);
        for (let i = 0; i < data.length; i++) {
          const t = i/ctx.sampleRate, attack = Math.min(1, t/.025);
          data[i] = (random()*2-1)*attack*Math.pow(1-i/data.length, p.impulseDecayExponent);
        }
        ir.copyToChannel(data,channel);
      }
      reverb.buffer = ir;
      dry.gain.value = p.dryGain; wet.gain.value = p.wetGain; silentSend.gain.value = 0;
      pre.delayTime.value = p.preDelaySeconds;
      shelf.type = 'highshelf'; shelf.frequency.value = p.wetShelfHz; shelf.gain.value = p.wetShelfDb;
      input.connect(dry); dry.connect(destination);
      input.connect(pre); pre.connect(reverb); reverb.connect(shelf);
      shelf.connect(wet); wet.connect(destination);
      spatialStates.get(ctx).nodes.push(...nodes);
      const state = {input,silentSend}; audibleOrganEffectStates.set(ctx,state);
      return state;
    } catch (error) {
      for (const node of nodes) {try {node.disconnect();} catch {} activeNodes.delete(node);}
      throw error;
    }
  }


  // g28: a voiced Principal chorus, not a sample of a particular Bach recording.
  // Stops have their own harmonic spectra and stable, seeded pipe phases.
  // The g27 score, bell FM, quiet accompaniment, envelopes and room are retained.
  const PRINCIPAL_PLENUM = Object.freeze({
    registration: 'principal-plenum-g28', outputScale: 1.12,
    filterEdgeHz: 2400, filterPeakHz: 3100, filterQ: .45,
    bass16Gain: .26,
    ranks: Object.freeze([
      {name: "Principal 8′", ratio: 1, gain: 1, pan: -.18,
        harmonics: [1,.65,.42,.24,.13,.10,.055,.045,.022,.017,.010,.008]},
      {name: "Octave 4′", ratio: 2, gain: .60, pan: .28,
        harmonics: [1,.45,.20,.10,.05,.025,.012,.008]},
      {name: "Superoctave 2′", ratio: 4, gain: .30, pan: -.32,
        harmonics: [1,.28,.08,.025,.01]},
      {name: "Mixture III — 2⅔′", ratio: 3, gain: .065, pan: .18,
        harmonics: [1,.12,.025]},
      {name: "Mixture III — 1⅓′", ratio: 6, gain: .045, pan: -.25,
        harmonics: [1,.10,.015]},
      {name: "Mixture III — 1′", ratio: 8, gain: .030, pan: .35,
        harmonics: [1,.08]}
    ].map(rank => Object.freeze({...rank, harmonics:Object.freeze(rank.harmonics)}))),
    chorus: ORGAN_CHORUS_PROFILE
  });

  function createPrincipalPlenumGenerator(seed, baseFreq, duration, suspendedHarmony = false, compositionOptions = {}) {
    const composition = createAudibleOrganRoomGenerator(seed, baseFreq, duration, suspendedHarmony, compositionOptions);
    return {
      density:composition.density, arcLen:composition.arcLen, arcClimaxAt:composition.arcClimaxAt,
      study:Object.freeze({...composition.study, droneArch:Object.freeze({...composition.study.droneArch,
        instrument:'principal-plenum-organ', registration:PRINCIPAL_PLENUM,
        organChorus:PRINCIPAL_PLENUM.chorus,
        evolution:Object.freeze(composition.study.droneArch.evolution.map(detail => Object.freeze({
          ...detail, families:Object.freeze(detail.families.map(()=>'principal-plenum-organ')) }))) })}),
      get nextTime(){return composition.nextTime;},
      next(){
        const group=composition.next();
        if(!group?.interlude)return group;
        const e=group.interlude;
        // Paired interludes and reflected statements use identical recipes.
        const pair=Math.min(e.index,e.pairedIndex), statement=Math.min(e.swell,e.swells+1-e.swell);
        const pipeRandom=mulberry32((seed^0x504C454E^Math.imul(pair,0x9E3779B1)^Math.imul(statement,0x85EBCA6B))>>>0);
        const edge=PRINCIPAL_PLENUM.filterEdgeHz*(.97+pipeRandom()*.06);
        const peak=PRINCIPAL_PLENUM.filterPeakHz*(.97+pipeRandom()*.06);
        const lowest=Math.min(...group.notes.map(n=>n.freq));
        const notes=group.notes.map(note=>{
          const ranks=PRINCIPAL_PLENUM.ranks.map(rank=>({...rank}));
          // A quiet octave doubling of the lowest chord voice supplies weight;
          // this is part of the interlude chord, not an independent pedal line.
          if(note.freq===lowest)ranks.unshift({name:"Foundation 16′",ratio:.5,
            gain:PRINCIPAL_PLENUM.bass16Gain,pan:0,harmonics:[1,.20,.065,.025]});
          const pipes=Object.freeze(ranks.map(rank=>Object.freeze({...rank,
            detuneCents:(pipeRandom()-.5)*1.2,phase:pipeRandom()*Math.PI*2})));
          return {...note,
            interludeEffects:Object.freeze({startHz:edge,peakHz:peak,endHz:edge,peakFraction:.5}),
            organ:Object.freeze({...note.organ,registration:PRINCIPAL_PLENUM.registration,
              synthesis:'independent-periodic-pipe-ranks',ranks:pipes,
              outputGain:note.organ.outputGain*PRINCIPAL_PLENUM.outputScale,
              chorus:PRINCIPAL_PLENUM.chorus})};
        });
        return {...group,interlude:Object.freeze({...e,instrument:'principal-plenum-organ',
          evolution:Object.freeze({...e.evolution,families:Object.freeze(notes.map(()=>'principal-plenum-organ'))})}),notes};
      }
    };
  }

  function schedulePrincipalPlenum(ctx,destination,note,time) {
    const nodes=[],own=node=>{nodes.push(trackNode(ctx,node));return node;};
    try {
      const amp=own(ctx.createGain()),lp=own(ctx.createBiquadFilter());
      const ranks=note.organ.ranks;
      const normalization=1/Math.sqrt(ranks.reduce((sum,rank)=>sum+rank.gain**2,0));
      amp.gain.setValueAtTime(0,time);
      for(const point of note.envelope)
        amp.gain.linearRampToValueAtTime(note.volume*note.organ.outputGain*point.value,time+point.time);
      const fx=note.interludeEffects,room=getOrganEffects(ctx,destination,note.organ.room);
      lp.type='lowpass';lp.Q.value=PRINCIPAL_PLENUM.filterQ;
      lp.frequency.setValueAtTime(fx.startHz,time);
      lp.frequency.exponentialRampToValueAtTime(fx.peakHz,time+note.duration*fx.peakFraction);
      lp.frequency.exponentialRampToValueAtTime(fx.endHz,time+note.duration);
      amp.connect(lp);
      const output=createNoteDrift(ctx,room.input,room.silentSend,time,note.duration,note.pan);
      lp.connect(note.organ.spectralChorus
        ? createSpectralOrganChorus(ctx,output,note,time)
        : createOrganChorus(ctx,output,note,time));
      for(const rank of ranks)for(const resolving of note.organResolution?[false,true]:[false]){
        const change=note.organResolution,freq=resolving?change.freq:note.freq;
        const oscillator=own(ctx.createOscillator()),gain=own(ctx.createGain()),pan=own(ctx.createStereoPanner());
        const real=new Float32Array(rank.harmonics.length+1),imag=new Float32Array(real.length);
        const levelScale=1/Math.sqrt(rank.harmonics.reduce((sum,a)=>sum+a*a,0));
        rank.harmonics.forEach((level,index)=>{
          const harmonic=index+1,phase=rank.phase*harmonic;
          if(freq*rank.ratio*harmonic<ctx.sampleRate*.45){
            real[harmonic]=level*levelScale*Math.sin(phase);
            imag[harmonic]=level*levelScale*Math.cos(phase);
          }
        });
        oscillator.setPeriodicWave(ctx.createPeriodicWave(real,imag,{disableNormalization:true}));
        oscillator.frequency.value=freq*rank.ratio;oscillator.detune.value=rank.detuneCents;
        gain.gain.value=rank.gain*normalization;pan.pan.value=rank.pan;
        oscillator.connect(gain);gain.connect(pan);pan.connect(amp);
        if(change){
          // Complementary fades move one voice without a pitch glide or a
          // doubled gain. Both pitches share the same envelope and effects.
          const start=time+change.at,end=start+change.crossfadeSeconds,level=rank.gain*normalization;
          gain.gain.setValueAtTime(resolving?0:level,start);
          gain.gain.linearRampToValueAtTime(resolving?level:0,end);
          oscillator.start(resolving?start:time);oscillator.stop(resolving?time+note.duration:end);
        }else{
          oscillator.start(time);oscillator.stop(time+note.duration);
        }
      }
      registerVoice(ctx,nodes,time+note.duration);
      if(ctx!==audioContext)spatialStates.get(ctx).nodes.push(...nodes);
    } catch(error) {
      for(const node of nodes){try{node.stop?.(time);}catch{}try{node.disconnect();}catch{}activeNodes.delete(node);}
      throw error;
    }
  }


  // g29 spectral chorus is frequency-selective delay modulation, not FFT
  // resynthesis or pitch transposition. Only wet paths are band-filtered;
  // a single unchanged dry path preserves the filtered organ's tonal center.
  const SPECTRAL_ORGAN_CHORUS=Object.freeze({
    kind:'three-band-spectral-chorus',dryGain:.92,feedback:.10,
    feedbackCutoffHz:850,feedbackQ:.45,releaseSeconds:.5,
    bands:Object.freeze([
      {name:'foundation',lowHz:null,highHz:180,wetGainPerSide:.055,
        left:{delaySeconds:.031,depthSeconds:.0012,rateHz:.023,pan:-.35},
        right:{delaySeconds:.039,depthSeconds:-.0015,rateHz:.029,pan:.35}},
      {name:'body',lowHz:180,highHz:500,wetGainPerSide:.22,
        left:{delaySeconds:.025,depthSeconds:.0035,rateHz:.037,pan:-1},
        right:{delaySeconds:.034,depthSeconds:-.0041,rateHz:.043,pan:1}},
      {name:'upper-partials',lowHz:500,highHz:null,wetGainPerSide:.24,
        left:{delaySeconds:.022,depthSeconds:.0042,rateHz:.053,pan:-1},
        right:{delaySeconds:.031,depthSeconds:-.0048,rateHz:.061,pan:1}}
    ].map(b=>Object.freeze({...b,left:Object.freeze(b.left),right:Object.freeze(b.right)})))
  });

  function createSpectralOrganGenerator(seed,baseFreq,duration,suspendedHarmony=false,compositionOptions={}){
    const composition=createPrincipalPlenumGenerator(seed,baseFreq,duration,suspendedHarmony,compositionOptions);
    // The retained g27 planner supplies the exact per-voice filter sweep.
    // Its independent seeded stream does not alter the g28 pipe recipes.
    const filterSource=createAudibleOrganRoomGenerator(seed,baseFreq,duration,suspendedHarmony,compositionOptions);
    const {filterEdgeHz,filterPeakHz,chorus,...registration}=PRINCIPAL_PLENUM;
    return {
      density:composition.density,arcLen:composition.arcLen,arcClimaxAt:composition.arcClimaxAt,
      study:Object.freeze({...composition.study,droneArch:Object.freeze({...composition.study.droneArch,
        instrument:'filtered-spectral-principal-organ',organChorus:SPECTRAL_ORGAN_CHORUS,
        registration:Object.freeze({...registration,filterSourceEngine:'27',chorus:SPECTRAL_ORGAN_CHORUS}),
        effectOrder:Object.freeze(['pipe-ranks','envelope','g27-filter','spectral-chorus','convolution-room'])})}),
      get nextTime(){return composition.nextTime;},
      next(){
        const group=composition.next(),filtered=filterSource.next();
        if(!group?.interlude)return group;
        return {...group,interlude:Object.freeze({...group.interlude,instrument:'filtered-spectral-principal-organ'}),
          notes:group.notes.map((note,index)=>({...note,
            interludeEffects:Object.freeze({...filtered.notes[index].interludeEffects}),
            organ:Object.freeze({...note.organ,registration:'filtered-spectral-plenum-g29',
              chorus:SPECTRAL_ORGAN_CHORUS,spectralChorus:SPECTRAL_ORGAN_CHORUS})}))};
      }
    };
  }

  function createSpectralOrganChorus(ctx,destination,note,time){
    const p=note.organ.spectralChorus,end=time+note.duration;
    const nodes=[],own=node=>{nodes.push(trackNode(ctx,node));return node;};
    try{
      const input=own(ctx.createGain()),dry=own(ctx.createGain()),mono=own(ctx.createGain());
      mono.channelCount=1;mono.channelCountMode='explicit';mono.channelInterpretation='speakers';
      dry.gain.value=p.dryGain;input.connect(dry);dry.connect(destination);input.connect(mono);
      for(const band of p.bands){
        let bandInput=mono;
        for(const [type,hz] of [['highpass',band.lowHz],['lowpass',band.highHz]]){
          if(hz==null)continue;
          const filter=own(ctx.createBiquadFilter());filter.type=type;
          filter.frequency.value=hz;filter.Q.value=Math.SQRT1_2;
          bandInput.connect(filter);bandInput=filter;
        }
        for(const side of [band.left,band.right]){
          const delay=own(ctx.createDelay(.08)),lfo=own(ctx.createOscillator()),depth=own(ctx.createGain());
          const feedback=own(ctx.createGain()),damping=own(ctx.createBiquadFilter());
          const wet=own(ctx.createGain()),pan=own(ctx.createStereoPanner());
          delay.delayTime.setValueAtTime(side.delaySeconds,time);
          lfo.type='sine';lfo.frequency.value=side.rateHz;depth.gain.value=side.depthSeconds;
          lfo.connect(depth);depth.connect(delay.delayTime);
          damping.type='lowpass';damping.frequency.value=p.feedbackCutoffHz;damping.Q.value=p.feedbackQ;
          feedback.gain.setValueAtTime(p.feedback,time);
          feedback.gain.setValueAtTime(p.feedback,end-p.releaseSeconds);
          feedback.gain.linearRampToValueAtTime(0,end);
          const level=band.wetGainPerSide*(1-p.feedback);
          wet.gain.setValueAtTime(level,time);wet.gain.setValueAtTime(level,end-p.releaseSeconds);
          wet.gain.linearRampToValueAtTime(0,end);pan.pan.value=side.pan;
          bandInput.connect(delay);delay.connect(damping);damping.connect(feedback);feedback.connect(delay);
          delay.connect(wet);wet.connect(pan);pan.connect(destination);
          lfo.start(time);lfo.stop(end);
        }
      }
      registerVoice(ctx,nodes,end);
      if(ctx!==audioContext)spatialStates.get(ctx).nodes.push(...nodes);
      return input;
    }catch(error){
      for(const node of nodes){try{node.stop?.(time);}catch{}try{node.disconnect();}catch{}activeNodes.delete(node);}
      throw error;
    }
  }


  function resolveDuration(seed, durationInput) {
    if (durationInput === "short") return 60;
    if (durationInput === "long") {
      // Keep duration selection independent of the musical and spatial streams.
      const durationRandom = mulberry32((seed ^ 0x4C454E47) >>> 0);
      return 600 + Math.floor(durationRandom() * 1201);
    }
    throw new Error("Invalid duration");
  }

  // Explicit replay family: retain the original 08b0195e opening, including
  // accompaniment and stereo recipes, before a new suspended-organ study.
  // This path is never selected by Play's default duration controls.
  function createInheritedOpeningGenerator(seed, baseFreq, duration, softenTritone = false) {
    const parentSeed = 0x08b0195e, throughSeconds = 120;
    const parent = createPerformanceGenerator(parentSeed, baseFreq, Infinity, "3");
    const groups = [];
    while (parent.nextTime <= throughSeconds) groups.push(parent.next());
    const prefix = groups.flatMap(group => group.notes);
    let adjustment = null;
    if (softenTritone) {
      const bells = prefix.filter(note => note.kind === 'bell');
      const note = bells[22], previous = bells[21];
      if (Math.abs(Math.round(12 * Math.log2(note.freq / previous.freq))) === 6) {
        const originalFrequency = note.freq, frequency = originalFrequency / 2 ** (1 / 12);
        const shift = frequency - originalFrequency;
        note.freq = frequency;
        note.voices = note.voices.map(voice => ({...voice, frequency: voice.frequency + shift}));
        adjustment = {strike: 23, time: note.time, originalFrequency, frequency,
          semitoneShift: -1, reason: 'replace-tritone-landing'};
      }
    }
    const offset = Math.max(throughSeconds, ...prefix.map(note => note.time + note.duration)) + 2 - .05;
    const body = createSpectralOrganGenerator(seed, baseFreq, duration - offset, true,
      {maximumDurationSeconds: 1800 - offset});
    for (let group; (group = body.next());) groups.push({...group, time: group.time + offset,
      notes: group.notes.map(note => ({...note, time: note.time + offset}))});
    const study = JSON.parse(JSON.stringify(body.study));
    study.form = 'inherited-opening-and-nested-mirror';
    study.inheritedOpening = {seed: seedHex(parentSeed), engine: '3', throughSeconds,
      bellCount: prefix.filter(note => note.kind === 'bell').length,
      nextOriginalStrikeTime: parent.nextTime, bodyStartSeconds: offset + .05,
      ...(adjustment ? {adjustment} : {})};
    for (const key of ['start', 'end', 'midpoint']) study.mirror[key] += offset;
    for (const pass of study.mirror.passes) {
      for (const key of ['start', 'end', 'bellDirectEnd']) if (key in pass) pass[key] += offset;
    }
    for (const entry of study.droneArch.interludes) {
      for (const key of ['start', 'end', 'returnTime']) entry[key] += offset;
    }
    let position = 0;
    // Keep the original room send throughout; changing it is not part of the
    // requested variation, and a shared room makes the handoff continuous.
    return {density: parent.density, continuationDensity: body.density, audioSeed: parentSeed,
      arcLen: parent.arcLen, arcClimaxAt: parent.arcClimaxAt, study: Object.freeze(study),
      get nextTime() { return groups[position]?.time ?? Infinity; },
      next() { return groups[position++] ?? null; }};
  }

  // Pitch-only family: the source's first two minutes select 28 pitches, not
  // two minutes on the new clock. Timing, bell recipes and room use the child
  // seed from the first strike. Old g31/g32 recordings remain reproducible.
  function createSeededOpeningGenerator(seed, baseFreq, duration) {
    const parentSeed = 0x08b0195e, sourceThroughSeconds = 120;
    const parent = createPerformanceGenerator(parentSeed, baseFreq, Infinity, "3");
    const reference = [];
    while (parent.nextTime <= sourceThroughSeconds) reference.push(parent.next());
    const sourceBells = reference.flatMap(group => group.notes).filter(note => note.kind === 'bell');
    const landing = sourceBells[22], previous = sourceBells[21];
    let adjustment = null;
    if (Math.abs(Math.round(12 * Math.log2(landing.freq / previous.freq))) === 6) {
      const originalFrequency = landing.freq;
      landing.freq /= 2 ** (1 / 12);
      adjustment = {strike: 23, sourceTime: landing.time, originalFrequency,
        frequency: landing.freq, semitoneShift: -1, reason: 'replace-tritone-landing'};
    }
    const opening = createStruckStudyGenerator(seed, baseFreq, Infinity, true, G22_OPTIONS);
    const droneRandom = mulberry32((seed ^ 0x4F504452) >>> 0);
    const spatialRandom = mulberry32((seed ^ 0x4F505350) >>> 0);
    const scale = parent.density / opening.density, groups = [];
    for (const group of reference) {
      const sourceBell = group.notes.find(note => note.kind === 'bell');
      if (!sourceBell) throw new Error('Reference opening contains a missing strike');
      const planned = opening.next(), recipe = planned.notes.find(note => note.kind === 'bell');
      const bell = {...recipe, freq: sourceBell.freq,
        voices: recipe.voices.map(voice => ({...voice,
          frequency: sourceBell.freq + (voice.frequency - recipe.freq)}))};
      // The accompaniment's pitches are part of the inherited notes. Align it
      // to the new strike clock; its detuning and placement use the child seed.
      const bass = group.notes.filter(note => note.kind === 'bass').map(note => ({...note,
        time: Math.max(0, bell.time + (note.time - sourceBell.time) * scale),
        duration: note.duration * scale, detune: (droneRandom() - .5) * 8,
        pan: choosePan(spatialRandom)}));
      groups.push({time: bell.time, notes: [...bass, bell], ending: false});
    }
    // Continue on the next seeded beat, letting natural bell tails overlap.
    const offset = opening.nextTime - .05;
    const body = createSpectralOrganGenerator(seed, baseFreq, duration - offset, true,
      {maximumDurationSeconds: 1800 - offset,
        minimumDurationSeconds: Math.max(0, 600 - offset), minimumHalfCount: 2});
    for (let group; (group = body.next());) groups.push({...group, time: group.time + offset,
      notes: group.notes.map(note => ({...note, time: note.time + offset}))});
    const study = JSON.parse(JSON.stringify(body.study));
    study.form = 'inherited-pitches-and-nested-mirror';
    study.inheritedOpening = {seed: seedHex(parentSeed), engine: '3', sourceThroughSeconds,
      inheritance: 'pitches-only', timingSeed: seedHex(seed), nominalBpm: opening.density * 60,
      bellCount: sourceBells.length, bodyStartSeconds: offset + .05,
      lastStrikeSeconds: groups[sourceBells.length - 1].time,
      ...(adjustment ? {adjustment: {...adjustment, time: groups[22].time}} : {})};
    for (const key of ['start', 'end', 'midpoint']) study.mirror[key] += offset;
    for (const pass of study.mirror.passes) {
      for (const key of ['start', 'end', 'bellDirectEnd']) if (key in pass) pass[key] += offset;
    }
    for (const entry of study.droneArch.interludes) {
      for (const key of ['start', 'end', 'returnTime']) entry[key] += offset;
    }
    let position = 0;
    return {density: opening.density, arcLen: opening.arcLen, arcClimaxAt: opening.arcClimaxAt,
      study: Object.freeze(study),
      get nextTime() { return groups[position]?.time ?? Infinity; },
      next() { return groups[position++] ?? null; }};
  }

  function createOrdinaryTheme(recipe, baseFreq) {
    const {construction, melodySeed} = recipe;
    if (construction === 0) return createStruckStudyGenerator(melodySeed, baseFreq, Infinity, true, G22_OPTIONS).study.theme.slice();
    // Gather a complete 28-strike walk. Project its pitches into the root's
    // major collection, retaining the contour and register of compatible notes.
    // Correct any melodic tritone by nearest allowed pitch, with a lower tie.
    // This is the same rule for every seed; no reference IDs or strike numbers.
    const original = createPerformanceGenerator(melodySeed, baseFreq, Infinity, "3");
    const pitches = [], allowed = [];
    for(let n=-24;n<=36;n++) {
      const freq=baseFreq*2**(n/12),pc=(n%12+12)%12;
      if(freq>=MELODY_FLOOR_HZ&&freq<=MELODY_CEILING_HZ&&[0,2,4,5,7,9,11].includes(pc))allowed.push(n);
    }
    while(pitches.length<28) {
      for(const bell of original.next().notes.filter(n=>n.kind==='bell')) {
        const nominal=Math.round(12*Math.log2(bell.freq/baseFreq));
        const previous=pitches.length?Math.round(12*Math.log2(pitches.at(-1)/baseFreq)):null;
        const candidates=allowed.filter(n=>previous===null||Math.abs(n-previous)%12!==6)
          .sort((a,b)=>Math.abs(a-nominal)-Math.abs(b-nominal)||a-b);
        const shift=candidates[0]-nominal;
        pitches.push(shift<0?bell.freq/2**(-shift/12):shift>0?bell.freq*2**(shift/12):bell.freq);
        if(pitches.length===28)break;
      }
    }
    return pitches;
  }

  function createThemePairGenerator(seed, baseFreq, duration, engine, seedRecipe = null) {
    let sourceTheme;
    if (ORDINARY_THEME_ENGINES.has(engine)) {
      const pitches=createOrdinaryTheme(seedRecipe,baseFreq);
      sourceTheme={pitches,reference:{construction:seedRecipe.construction===0?'compact-11':'walk-28',
        melodySeed:seedHex(seedRecipe.melodySeed),performanceSeed:seedHex(seedRecipe.performanceSeed),
        inheritance:'ordinary-seeded-theme',bellCount:pitches.length}};
    } else if (engine === REFERENCE_THEME_PAIR_ENGINE) {
      const parent = createPerformanceGenerator(0x08b0195e, baseFreq, Infinity, "3");
      const bells = [];
      while (parent.nextTime <= 120) bells.push(...parent.next().notes.filter(n => n.kind === 'bell'));
      const pitches = bells.map(n => n.freq);
      let adjustment = null;
      if (Math.abs(Math.round(12*Math.log2(pitches[22]/pitches[21]))) === 6) {
        const originalFrequency = pitches[22];
        pitches[22] /= 2**(1/12);
        adjustment = {strike:23,sourceTime:bells[22].time,originalFrequency,
          frequency:pitches[22],semitoneShift:-1,reason:'replace-tritone-landing'};
      }
      sourceTheme = {pitches,reference:{seed:'08b0195e',engine:'3',sourceThroughSeconds:120,
        inheritance:'pitches-only',bellCount:pitches.length,timingSeed:seedHex(seed),
        ...(adjustment?{adjustment}:{})}};
    } else if (engine === SPARSE_THEME_PAIR_ENGINE) {
      const parent = createStruckStudyGenerator(0x4850166b, baseFreq, Infinity, true, G22_OPTIONS);
      sourceTheme = {pitches:parent.study.theme.slice(),reference:{seed:'4850166b',
        source:'complete-original-theme-before-palindrome',inheritance:'pitches-only',
        bellCount:parent.study.theme.length,timingSeed:seedHex(seed)}};
    }
    return createSpectralOrganGenerator(seed, baseFreq, duration, true,
      {completeThemePairs:true,separateMirror:seedRecipe?.construction===2,...(sourceTheme?{sourceTheme}:{})});
  }

  // Mirror only the bell synthesis recipes across complete theme/mirror pairs.
  // The underlying score retains all original timing, dynamics, panning,
  // accompaniment and organ choices, including the whole first half.
  function mirrorBellPalettes(original, seed) {
    const mirror = original.study.mirror;
    const paletteOrder = Array.from({length: mirror.pairCount}, (_, cycle) =>
      Math.min(cycle, mirror.pairCount - 1 - cycle));
    const recipes = new Map(original.groups.filter(group => group.study)
      .map(group => [`${group.study.cycle}:${group.study.slot}`, group.notes[0]]));
    const groups = original.groups.map(group => {
      if (!group.study) return group;
      const {cycle, slot} = group.study, palette = paletteOrder[cycle];
      if (palette === cycle) return group;
      const recipe = recipes.get(`${palette}:${slot}`);
      return Object.freeze({...group,
        study: Object.freeze({...group.study, palette}),
        notes: Object.freeze(group.notes.map(note => Object.freeze({...note,
          voices: recipe.voices, totalAmp: recipe.totalAmp}))) });
    });
    return Object.freeze({...original, seed, groups: Object.freeze(groups),
      study: Object.freeze({...original.study,
        mirror: Object.freeze({...mirror, globalPaletteMirror: true,
          paletteOrder: Object.freeze(paletteOrder),
          passes: Object.freeze(mirror.passes.map(pass => Object.freeze({...pass,
            palette: paletteOrder[pass.cycle]}))),
          paletteMirrorScope: 'bell-voices-only',
          paletteTurnCycle: Math.ceil(mirror.pairCount / 2)})})});
  }

  function createPerformance(seed, tone, durationInput, engine = defaultEngine(durationInput, seed), baseEngine = null) {
    if (!SUPPORTED_ENGINES.has(engine)) throw new Error("Unsupported musical engine");
    if (baseEngine != null && (engine !== SLOW_BEATING_ENGINE
        || baseEngine === SLOW_BEATING_ENGINE || !SUPPORTED_ENGINES.has(baseEngine)))
      throw new Error("Unsupported original performance recipe");
    if (engine === GLOBAL_FM_MIRROR_ENGINE) {
      if (durationInput !== "long") throw new Error(`Engine ${engine} requires Long duration`);
      const code = seedHex(seed);
      if (!/^5[0-9a-f]{16}$/.test(code))
        throw new Error("This FM-mirrored Long performance requires its complete marker-5 seed.");
      return mirrorBellPalettes(createPerformance(`0${code.slice(1)}`, tone, durationInput,
        SEPARATED_MIRROR_ENGINE), code);
    }
    if (engine === SLOW_BEATING_ENGINE) {
      // Rebuild the original score first. An explicit base preserves an older
      // performance's entire form; it is never replanned with today's defaults.
      const original = createPerformance(seed, tone, durationInput,
        baseEngine ?? (durationInput === "long" ? SUSPENDED_ORGAN_ENGINE : RESTORED_TEMPO_ENGINE));
      const groups = original.groups.map(group => Object.freeze({...group,
        notes: Object.freeze(group.notes.map(refineBellFM))}));
      return Object.freeze({...original, groups: Object.freeze(groups)});
    }
    if ((["4", LONG_STUDY_ENGINE, INHERITED_OPENING_ENGINE, GENTLER_OPENING_ENGINE, SEEDED_OPENING_ENGINE].includes(engine)
        || THEME_PAIR_ENGINES.has(engine)) && durationInput !== "long")
      throw new Error(`Engine ${engine} requires Long duration`);
    const replaySeed = seed;
    const seedRecipe = ORDINARY_THEME_ENGINES.has(engine) ? decodeLongSeed(seed) : null;
    if(seedRecipe?.construction===2&&engine!==SEPARATED_MIRROR_ENGINE)
      throw new Error("This Long seed requires its complete current replay settings.");
    if(seedRecipe) seed = seedRecipe.performanceSeed;
    const duration = resolveDuration(seed, durationInput);
    // Engine 18 changes Long's pitch repetition and phrase-boundary ending.
    // Short and every explicit legacy version retain their old paths.
    const generator = THEME_PAIR_ENGINES.has(engine)
      ? createThemePairGenerator(seed, tone, duration, engine, seedRecipe)
      : engine === SEEDED_OPENING_ENGINE
      ? createSeededOpeningGenerator(seed, tone, duration)
      : [INHERITED_OPENING_ENGINE, GENTLER_OPENING_ENGINE].includes(engine)
      ? createInheritedOpeningGenerator(seed, tone, duration, engine === GENTLER_OPENING_ENGINE)
      : [SPECTRAL_ORGAN_ENGINE, SUSPENDED_ORGAN_ENGINE].includes(engine)
      ? (durationInput === "long" ? createSpectralOrganGenerator(seed, tone, duration, engine === SUSPENDED_ORGAN_ENGINE)
        : createFixedWalkGenerator(seed, tone, duration, G21_OPTIONS))
      : engine === PRINCIPAL_PLENUM_ENGINE
      ? (durationInput === "long" ? createPrincipalPlenumGenerator(seed, tone, duration)
        : createFixedWalkGenerator(seed, tone, duration, G21_OPTIONS))
      : engine === AUDIBLE_ORGAN_ROOM_ENGINE
      ? (durationInput === "long" ? createAudibleOrganRoomGenerator(seed, tone, duration)
        : createFixedWalkGenerator(seed, tone, duration, G21_OPTIONS))
      : engine === LONG_ORGAN_ROOM_ENGINE
      ? (durationInput === "long" ? createLongOrganRoomGenerator(seed, tone, duration)
        : createFixedWalkGenerator(seed, tone, duration, G21_OPTIONS))
      : engine === MIRRORED_STUDY_ENGINE
      ? (durationInput === "long" ? createMirroredStudyGenerator(seed, tone, duration)
        : createFixedWalkGenerator(seed, tone, duration, G21_OPTIONS))
      : engine === ORGAN_CHORUS_ENGINE
      ? (durationInput === "long" ? createChorusedOrganGenerator(seed, tone, duration)
        : createFixedWalkGenerator(seed, tone, duration, G21_OPTIONS))
      : engine === SMOOTH_ORGAN_ENGINE
      ? (durationInput === "long" ? createSmoothOrganGenerator(seed, tone, duration)
        : createFixedWalkGenerator(seed, tone, duration, G21_OPTIONS))
      : engine === PER_PASS_ARCH_ENGINE
      ? (durationInput === "long" ? createG20LongGenerator(seed, tone, duration, G22_OPTIONS)
        : createFixedWalkGenerator(seed, tone, duration, G21_OPTIONS))
      : engine === RESTORED_TEMPO_ENGINE
      ? (durationInput === "long" ? createG20LongGenerator(seed, tone, duration, G21_OPTIONS)
        : createFixedWalkGenerator(seed, tone, duration, G21_OPTIONS))
      : engine === SWEPT_INTERLUDE_ENGINE
      ? (durationInput === "long" ? createG20LongGenerator(seed, tone, duration)
        : createFixedWalkGenerator(seed, tone, duration, G20_OPTIONS))
      : engine === EVOLVING_INTERLUDE_ENGINE
      ? (durationInput === "long" ? createEvolvingInterludeGenerator(seed, tone, duration)
        : createFixedWalkGenerator(seed, tone, duration))
      : engine === EXACT_MELODY_ENGINE
      ? (durationInput === "long" ? createQuieterInterludeGenerator(seed, tone, duration, true)
        : createFixedWalkGenerator(seed, tone, duration))
      : engine === QUIETER_INTERLUDE_ENGINE
      ? (durationInput === "long" ? createQuieterInterludeGenerator(seed, tone, duration)
        : createFixedWalkGenerator(seed, tone, duration))
      : engine === CONTEXTUAL_DRONE_ENGINE
      ? (durationInput === "long" ? createContextualDroneGenerator(seed, tone, duration)
        : createFixedWalkGenerator(seed, tone, duration))
      : [DRONE_ARCH_ENGINE, LOUDER_DRONE_ARCH_ENGINE, GRANULAR_DRONE_ENGINE, VARIED_GRANULAR_ENGINE, TEXTURED_DRONE_ENGINE].includes(engine)
      ? (durationInput === "long" ? createDroneArchGenerator(seed, tone, duration,
          engine === DRONE_ARCH_ENGINE ? 1.6 : 3.2,
          [GRANULAR_DRONE_ENGINE, VARIED_GRANULAR_ENGINE, TEXTURED_DRONE_ENGINE].includes(engine),
          engine === VARIED_GRANULAR_ENGINE, engine === TEXTURED_DRONE_ENGINE)
        : createFixedWalkGenerator(seed, tone, duration))
      : engine === BELLS_ONLY_ENGINE
      ? (durationInput === "long" ? createBellsOnlyGenerator(seed, tone, duration)
        : createFixedWalkGenerator(seed, tone, duration))
      : [DOMINANT_PEDAL_ENGINE, LOW_PEDAL_ENGINE].includes(engine)
      ? (durationInput === "long" ? createDominantPedalGenerator(seed, tone, duration, engine === LOW_PEDAL_ENGINE)
        : createFixedWalkGenerator(seed, tone, duration))
      // Restore the original sparse root/fifth drones without changing any
      // bell, timing, gain or ending. Engine 9 remains bells-only on replay.
      : [FIXED_COLLECTION_ENGINE, RESTORED_DRONE_ENGINE].includes(engine)
      ? (durationInput === "long" ? createStruckStudyGenerator(seed, tone, duration)
        : createFixedWalkGenerator(seed, tone, duration))
      : engine === LONG_STUDY_ENGINE
      ? createStruckStudyGenerator(seed, tone, duration)
      : engine === "4" ? createFixedStudyGenerator(seed, tone, duration)
      : createPerformanceGenerator(seed, tone, duration, engine);
    const groups = [];
    let lastVoiceEnd = 0;
    while (true) {
      let group = generator.next();
      if (!group) break;
      if (THEME_PAIR_ENGINES.has(engine)) group = {...group,notes:group.notes.map(refineBellFM)};
      for (const note of group.notes) {
        lastVoiceEnd = Math.max(lastVoiceEnd, note.time + note.duration);
        if (note.voices) {
          note.voices.forEach(Object.freeze);
          Object.freeze(note.voices);
        }
        Object.freeze(note);
      }
      Object.freeze(group.notes);
      groups.push(Object.freeze(group));
      if (groups.length > 10000) throw new Error("Performance exceeded planning limit");
    }
    return Object.freeze({
      seed:replaySeed, tone, duration: durationInput, targetDuration: duration, density: generator.density,
      ...(seedRecipe ? {audioSeed:seed} : {}),
      ...(generator.audioSeed !== undefined ? {audioSeed: generator.audioSeed} : {}),
      arcLen: generator.arcLen, arcClimaxAt: generator.arcClimaxAt,
      ...([SWEPT_INTERLUDE_ENGINE, RESTORED_TEMPO_ENGINE, PER_PASS_ARCH_ENGINE, SMOOTH_ORGAN_ENGINE, ORGAN_CHORUS_ENGINE, MIRRORED_STUDY_ENGINE, LONG_ORGAN_ROOM_ENGINE, AUDIBLE_ORGAN_ROOM_ENGINE, PRINCIPAL_PLENUM_ENGINE, SPECTRAL_ORGAN_ENGINE, SUSPENDED_ORGAN_ENGINE, INHERITED_OPENING_ENGINE, GENTLER_OPENING_ENGINE, SEEDED_OPENING_ENGINE].includes(engine) || THEME_PAIR_ENGINES.has(engine) ? {tempo: Object.freeze({nominalBpm: (generator.continuationDensity ?? generator.density) * 60,
        lowerBpm: 3, upperBpm: engine === SWEPT_INTERLUDE_ENGINE ? 63 : 15,
        minimumStrikeInterval: engine === SWEPT_INTERLUDE_ENGINE ? 60 / 63 : 4})} : {}),
      ...(generator.study ? { study: generator.study } : {}),
      groups: Object.freeze(groups),
      // Include per-voice settling, resonator settling, the full IR and pre-delay.
      exportDuration: (([PER_PASS_ARCH_ENGINE, SMOOTH_ORGAN_ENGINE, ORGAN_CHORUS_ENGINE, MIRRORED_STUDY_ENGINE, LONG_ORGAN_ROOM_ENGINE, AUDIBLE_ORGAN_ROOM_ENGINE, PRINCIPAL_PLENUM_ENGINE, SPECTRAL_ORGAN_ENGINE, SUSPENDED_ORGAN_ENGINE, INHERITED_OPENING_ENGINE, GENTLER_OPENING_ENGINE, SEEDED_OPENING_ENGINE].includes(engine) || THEME_PAIR_ENGINES.has(engine)) && durationInput === "long"
        ? lastVoiceEnd : Math.max(duration, lastVoiceEnd))
        + VOICE_SETTLE_SECONDS + 0.1 + 10 + 0.015 + 0.25,
      continuation: null
    });
  }

  // Only plain note data is retained. Audio nodes are created near playback time.
  function choosePan(random) { return random() < 0.65 ? (random() * 2 - 1) * 0.22 : null; }

  // A selective timbre rule, calibrated to listening comparison E. These are
  // engineering thresholds for one FM pattern, not a general roughness score.
  // The carrier and its reflected first sideband are |fm - 2*fc| Hz apart.
  // Work on the finished plan without drawing randomness or changing pitches,
  // timing, carrier detuning, amplitudes, decay lengths, drones or organ voices.
  function refineBellFM(note) {
    if (note.kind !== "bell" || !(note.totalAmp > 0)) return note;
    const prominent = note.voices.filter(v => v.amp / note.totalAmp >= 0.10);
    const trigger = prominent.filter(v => {
      const gap = Math.abs(note.freq * v.modRatio - 2 * v.frequency);
      return v.amp / note.totalAmp >= 0.20 && v.modIndex / v.modRatio >= 1.2
        && gap >= 12 && gap <= 45;
    }).sort((a, b) => b.amp - a.amp)[0];
    if (!trigger) return note;

    // Prefer a 2% offset from 2:1, capped at 4 Hz in the upper register. Keep
    // every prominent layer within 6 Hz, allowing its original carrier detune.
    const lower = Math.max(...prominent.map(v => 2 * v.frequency - 6));
    const upper = Math.min(...prominent.map(v => 2 * v.frequency + 6));
    if (lower > upper) return note; // Wide layers need a separate listening test.
    const side = note.freq * trigger.modRatio < 2 * trigger.frequency ? -1 : 1;
    const preferred = note.freq * (2 + side * Math.min(0.02, 4 / note.freq));
    const ratio = Math.min(upper, Math.max(lower, preferred)) / note.freq;
    const voices = note.voices.map(voice => {
      const beta = voice.modIndex / voice.modRatio;
      return {...voice, modRatio: ratio,
        modIndex: (voice.amp / note.totalAmp >= 0.10 ? Math.min(beta, 1.2) : beta) * ratio,
        // Preserve the normalized FM endpoint when changing modulator frequency.
        terminalModIndex: (voice.terminalModIndex ?? 0.01) * (ratio / voice.modRatio)};
    });
    return Object.freeze({...note, voices: Object.freeze(voices.map(Object.freeze))});
  }

  function planBell(freq, time, duration, volume, instability, tensionAmt, rand, spatialRandom) {
    freq = clampFreqMin(freq, MELODY_FLOOR_HZ);

    const numVoices = 2 + Math.floor(rand() * 2);
    let totalAmp = 0;
    const isFractured = (tensionAmt > 0.75);
    const FRACTURE_RATIOS = [Math.SQRT2, 1.618, 2.414, 2.718, 3.1415];
    const ratioFuzz = isFractured ? 0.08 : 0.0;

    const baseRatio = isFractured
      ? FRACTURE_RATIOS[Math.floor(rand() * FRACTURE_RATIOS.length)]
      : (1.5 + rand() * 2.5);

    const voices = Array.from({ length: numVoices }, () => {
      let mRatio = baseRatio;
      if (isFractured) mRatio += (rand() - 0.5) * ratioFuzz;
      const mIndex = 1.0 + (tensionAmt * 2.0) + (rand() * 3.0);
      const v = { modRatio: mRatio, modIndex: mIndex, amp: rand() };
      totalAmp += v.amp;
      return v;
    });


    for (const voice of voices) {
      voice.frequency = freq + (rand() - 0.5) * (2 + instability * (isFractured ? 15 : 10));
    }
    return { kind: "bell", freq, time, duration, volume, voices, totalAmp, pan: choosePan(spatialRandom) };
  }

  function planDrone(rootFreq, time, duration, baseVolume, quality, includeThird, random, spatialRandom) {
    const f0 = clampFreqMin(rootFreq, DRONE_FLOOR_HZ);
    const pitches = [[f0, 0.50], [f0 * Math.pow(2, 7 / 12), 0.30]];
    if (includeThird) pitches.push([f0 * Math.pow(2, (quality === "min" ? 3 : 4) / 12), 0.20]);
    return pitches.map(([freq, level]) => ({
      kind: "bass", freq, time, duration, volume: baseVolume * DRONE_GAIN_MULT * level,
      detune: (random() - 0.5) * 8, pan: choosePan(spatialRandom)
    }));
  }

  // =========================
  // SYNTH
  // =========================
  function scheduleNote(ctx, destination, wetSend, freq, time, duration, volume, instability = 0, tensionAmt = 0, planned = null) {
    const note = planned || planBell(freq, time, duration, volume, instability, tensionAmt, rand, spatialStates.get(ctx).random);
    freq = note.freq;
    const { voices, totalAmp } = note;

    const spatialInput = createNoteDrift(ctx, destination, wetSend, time, duration, note.pan);
    voices.forEach(voice => {
      const carrier = trackNode(ctx, ctx.createOscillator());
      const modulator = trackNode(ctx, ctx.createOscillator());
      const modGain = trackNode(ctx, ctx.createGain());
      const ampGain = trackNode(ctx, ctx.createGain());
      const filter = trackNode(ctx, ctx.createBiquadFilter());

      filter.type = "lowpass";
      filter.frequency.value = Math.min(freq * 3.5, 6000);
      filter.Q.value = 0.6;

      carrier.frequency.value = voice.frequency;
      modulator.frequency.value = freq * voice.modRatio;

      modGain.gain.setValueAtTime(freq * voice.modIndex, time);
      modGain.gain.exponentialRampToValueAtTime(freq * (voice.terminalModIndex ?? 0.01), time + (duration * 0.3));

      ampGain.gain.setValueAtTime(0.0001, time);
      ampGain.gain.exponentialRampToValueAtTime((voice.amp / totalAmp) * volume, time + 0.01);
      ampGain.gain.exponentialRampToValueAtTime(0.0001, time + duration);

      modulator.connect(modGain);
      modGain.connect(carrier.frequency);
      carrier.connect(ampGain);
      ampGain.connect(filter);
      filter.connect(spatialInput);

      modulator.start(time); carrier.start(time);
      modulator.stop(time + duration); carrier.stop(time + duration);
      registerVoice(ctx, [carrier, modulator, modGain, ampGain, filter], time + duration);
    });
  }

  function scheduleBassVoice(ctx, destination, wetSend, freq, time, duration, volume, random = rand, planned = null) {
    const carrier = trackNode(ctx, ctx.createOscillator());
    const modulator = trackNode(ctx, ctx.createOscillator());
    const modGain = trackNode(ctx, ctx.createGain());
    const ampGain = trackNode(ctx, ctx.createGain());
    const lp = trackNode(ctx, ctx.createBiquadFilter());

    carrier.type = "sine";
    modulator.type = "sine";
    carrier.frequency.value = freq;
    modulator.frequency.value = freq * 2.0; 
    modulator.detune.value = planned ? planned.detune : (random() - 0.5) * 8;

    modGain.gain.setValueAtTime(0, time);
    modGain.gain.linearRampToValueAtTime(freq * 1.8, time + (duration * 0.5)); 
    modGain.gain.linearRampToValueAtTime(0, time + duration);

    ampGain.gain.setValueAtTime(0.0001, time);
    ampGain.gain.exponentialRampToValueAtTime(volume, time + 2.0); 
    ampGain.gain.exponentialRampToValueAtTime(0.0001, time + duration);

    lp.type = "lowpass";
    lp.frequency.setValueAtTime(600, time);
    lp.Q.value = 0.6;

    modulator.connect(modGain); modGain.connect(carrier.frequency);
    carrier.connect(ampGain); ampGain.connect(lp);
    lp.connect(createNoteDrift(ctx, destination, wetSend, time, duration, planned?.pan));

    modulator.start(time); carrier.start(time);
    modulator.stop(time + duration); carrier.stop(time + duration);
    registerVoice(ctx, [carrier, modulator, modGain, ampGain, lp], time + duration);
  }

  // Only engine-13/14 interlude notes carry this recipe. Position changes select
  // different source regions; every grain still reads at its original pitch.
  function planDroneGrains(note) {
    const p = note.granular, random = mulberry32(p.seed);
    const phase = random() * Math.PI * 2, grains = [];
    for (let i = 0; i < Math.ceil(note.duration * p.density); i++) {
      const time = i / p.density;
      const duration = p.grainMin + random() * (p.grainMax - p.grainMin);
      const target = (p.positionCenter ?? note.duration / 2) + p.positionDepth * Math.sin(phase +
        2 * Math.PI * p.positionRate * time) + (random() * 2 - 1) * p.spray;
      // Align carrier cycles to avoid random fundamental cancellation. The FM
      // detail still varies with position and the source's original detuning.
      const aligned = time + Math.round((target - time) * note.freq) / note.freq;
      const position = Math.max(0, Math.min(note.duration - duration, aligned));
      grains.push({ time, duration, position });
    }
    return grains;
  }

  function createGranularDroneBuffer(ctx, note) {
    const rate = ctx.sampleRate, length = Math.ceil(note.duration * rate);
    const source = new Float32Array(length + 1);
    const output = new Float32Array(length), weights = new Float32Array(length);
    const tau = Math.PI * 2, sin = Math.sin;
    const modFrequency = note.freq * 2 * 2 ** (note.detune / 1200);
    let phase = 0;
    // Sample the original sine/FM source before its amplitude envelope and LPF.
    // The independent grain stream never consumes melodic or spatial randomness.
    for (let i = 0; i <= length; i++) {
      const t = i / rate;
      source[i] = sin(phase);
      const triangle = t < note.duration / 2 ? 2 * t / note.duration : 2 - 2 * t / note.duration;
      const depth = note.freq * 1.8 * (triangle > 0 ? triangle : 0);
      phase += tau * (note.freq + depth * sin(tau * modFrequency * t)) / rate;
    }
    const window = new Float32Array(1025);
    for (let i = 0; i < window.length; i++) window[i] = 0.5 - 0.5 * Math.cos(tau * i / 1024);
    for (const grain of planDroneGrains(note)) {
      const start = Math.round(grain.time * rate), size = Math.max(2, Math.round(grain.duration * rate));
      const read = Math.min(length - size, grain.position * rate);
      for (let j = 0; j < size && start + j < length; j++) {
        const w = j * 1024 / (size - 1), wi = w >= 1024 ? 1023 : w | 0;
        const weight = window[wi] + (window[wi + 1] - window[wi]) * (w - wi);
        const at = read + j, index = at | 0, fraction = at - index;
        output[start + j] += weight * (source[index] + (source[index + 1] - source[index]) * fraction);
        weights[start + j] += weight;
      }
    }
    for (let i = 0; i < length; i++) {
      // Normalize overlap, not the finished recording. The envelope retains the
      // g12 peak gain; tiny edge fades prevent truncating a grain at either end.
      output[i] = weights[i] > 1e-8 ? output[i] / weights[i] : 0;
    }
    const fade = Math.min(Math.ceil(rate * 0.01), Math.floor(length / 2));
    for (let i = 0; i < fade; i++) {
      output[i] *= i / fade;
      output[length - 1 - i] *= i / fade;
    }
    output[0] = output[length - 1] = 0;
    const buffer = ctx.createBuffer(1, length, rate);
    buffer.copyToChannel(output, 0);
    return buffer;
  }

  // Engine 15 keeps asynchronous grain timing and phase, so overlap can breathe
  // instead of reconstructing the source through instantaneous normalization.
  function planTexturedDroneGrains(note) {
    const p = note.granular, random = mulberry32((p.seed ^ 0x41554449) >>> 0);
    const tau = 2 * Math.PI, scanPhase = random() * tau, grains = [];
    for (let time = -p.grainMax; time < note.duration;) {
      const duration = p.grainMin + random() * (p.grainMax - p.grainMin);
      const position = Math.max(0, Math.min(note.duration - duration,
        p.positionCenter + p.positionDepth * Math.sin(scanPhase + tau * p.positionRate * time)
        + (random() * 2 - 1) * p.spray));
      const pan = (random() * 2 - 1) * p.width;
      const amplitude = 1 - p.amplitudeVariation + random() * 2 * p.amplitudeVariation;
      grains.push({ time, duration, position, pan, amplitude });
      const density = p.density * (1 + p.densityDepth * Math.sin(tau * p.densityRate * time));
      time += (1 + (random() * 2 - 1) * p.timingJitter) / density;
    }
    return grains;
  }

  function createTexturedDroneBuffer(ctx, note) {
    const p = note.granular, rate = ctx.sampleRate, length = Math.ceil(note.duration * rate);
    const source = new Float32Array(length + 1);
    const channels = [new Float32Array(length), new Float32Array(length)];
    const tau = 2 * Math.PI, sin = Math.sin, cos = Math.cos;
    const modFrequency = note.freq * 2 * 2 ** (note.detune / 1200);
    let phase = 0;
    // The same un-enveloped FM source as g13/g14, at the original pitch.
    for (let i = 0; i <= length; i++) {
      const t = i / rate;
      source[i] = sin(phase);
      const triangle = t < note.duration / 2 ? 2 * t / note.duration : 2 - 2 * t / note.duration;
      const depth = note.freq * 1.8 * (triangle > 0 ? triangle : 0);
      phase += tau * (note.freq + depth * sin(tau * modFrequency * t)) / rate;
    }
    const table = new Float32Array(2049);
    for (let i = 0; i < table.length; i++) {
      const u = i / 2048;
      table[i] = u <= p.attackFraction ? 0.5 - 0.5 * cos(Math.PI * u / p.attackFraction)
        : 0.5 + 0.5 * cos(Math.PI * (u - p.attackFraction) / (1 - p.attackFraction));
    }
    const nominalOverlap = p.density * (p.grainMin + p.grainMax) / 2;
    const scale = Math.sqrt(2 / (nominalOverlap * 0.375));
    for (const grain of planTexturedDroneGrains(note)) {
      const gains = [cos((grain.pan + 1) * Math.PI / 4) * grain.amplitude * scale,
        sin((grain.pan + 1) * Math.PI / 4) * grain.amplitude * scale];
      const start = Math.round(grain.time * rate), size = Math.max(2, Math.round(grain.duration * rate));
      const read = Math.min(length - size, grain.position * rate);
      for (let j = Math.max(0, -start); j < size && start + j < length; j++) {
        const w = j * 2048 / (size - 1), wi = w >= 2048 ? 2047 : w | 0;
        const window = table[wi] + (table[wi + 1] - table[wi]) * (w - wi);
        const at = read + j, index = at | 0, fraction = at - index;
        const value = window * (source[index] + (source[index + 1] - source[index]) * fraction);
        channels[0][start + j] += value * gains[0];
        channels[1][start + j] += value * gains[1];
      }
    }
    const fade = Math.min(Math.ceil(0.01 * rate), Math.floor(length / 2));
    const buffer = ctx.createBuffer(2, length, rate);
    channels.forEach((channel, index) => {
      for (let i = 0; i < fade; i++) {
        channel[i] *= i / fade; channel[length - 1 - i] *= i / fade;
      }
      // Fixed family trims reproduce the approved audition's level calibration.
      // No samplewise normalization or limiter erases the moving grain envelope.
      for (let i = 0; i < length; i++) channel[i] *= p.outputGain;
      channel[0] = channel[length - 1] = 0;
      buffer.copyToChannel(channel, index);
    });
    return buffer;
  }

  function scheduleGranularDrone(ctx, destination, wetSend, note, time) {
    // Bake the overlapping grains into one bounded buffer per voice. Live and
    // export use identical samples without thousands of simultaneous audio nodes.
    const buffer = note.granular.family ? createTexturedDroneBuffer(ctx, note)
      : createGranularDroneBuffer(ctx, note);
    const nodes = [];
    const own = node => { nodes.push(trackNode(ctx, node)); return node; };
    try {
      const source = own(ctx.createBufferSource());
      const amp = own(ctx.createGain()), lp = own(ctx.createBiquadFilter());
      source.buffer = buffer;
      source.playbackRate.value = note.granular.playbackRate;
      if (note.envelope) {
        amp.gain.setValueAtTime(0, time);
        for (const point of note.envelope) {
          amp.gain.linearRampToValueAtTime(note.volume * point.value, time + point.time);
        }
      } else {
        amp.gain.setValueAtTime(0.0001, time);
        amp.gain.exponentialRampToValueAtTime(note.volume, time + 2);
        amp.gain.exponentialRampToValueAtTime(0.0001, time + note.duration);
      }
      lp.type = "lowpass";
      if (note.interludeEffects) {
        const fx = note.interludeEffects, bus = getInterludeEffects(ctx, destination);
        lp.Q.value = 0.45;
        lp.frequency.setValueAtTime(fx.startHz, time);
        lp.frequency.exponentialRampToValueAtTime(fx.peakHz, time + note.duration * fx.peakFraction);
        lp.frequency.exponentialRampToValueAtTime(fx.endHz, time + note.duration);
        lp.connect(createNoteDrift(ctx, bus.input, bus.silentSend, time, note.duration, note.pan));
      } else {
        lp.frequency.setValueAtTime(600, time); lp.Q.value = 0.6;
        lp.connect(createNoteDrift(ctx, destination, wetSend, time, note.duration, note.pan));
      }
      source.connect(amp); amp.connect(lp);
      source.start(time); source.stop(time + note.duration);
      registerVoice(ctx, nodes, time + note.duration);
      // Offline nodes have no live cleanup clock. Release them on either render
      // success or failure using the same context-scoped owner as spatial nodes.
      if (ctx !== audioContext) spatialStates.get(ctx).nodes.push(...nodes);
    } catch (error) {
      for (const node of nodes) {
        try { node.stop?.(time); } catch {}
        try { node.disconnect(); } catch {}
        activeNodes.delete(node);
      }
      throw error;
    }
  }

  // A soft sustained voice for engines 7 and 8. Exact 2:1 modulation and a low
  // index keep the pedal dark; a light flanger feeds a wide stereo chorus.
  function schedulePedalVoice(ctx, destination, wetSend, note, time) {
    const carrier = trackNode(ctx, ctx.createOscillator());
    const modulator = trackNode(ctx, ctx.createOscillator());
    const modGain = trackNode(ctx, ctx.createGain());
    const ampGain = trackNode(ctx, ctx.createGain());
    const lp = trackNode(ctx, ctx.createBiquadFilter());
    carrier.type = modulator.type = "sine";
    carrier.frequency.value = note.freq;
    modulator.frequency.value = note.freq * note.modRatio;
    modGain.gain.setValueAtTime(0, time);
    modGain.gain.linearRampToValueAtTime(note.freq * note.modIndex, time + note.duration / 2);
    modGain.gain.linearRampToValueAtTime(0, time + note.duration);
    const attack = Math.min(note.attack, note.duration / 3);
    const release = Math.min(note.release, note.duration / 3);
    ampGain.gain.setValueAtTime(0, time);
    ampGain.gain.linearRampToValueAtTime(note.volume, time + attack);
    ampGain.gain.setValueAtTime(note.volume, time + note.duration - release);
    ampGain.gain.linearRampToValueAtTime(0, time + note.duration);
    lp.type = "lowpass";
    lp.frequency.setValueAtTime(450, time);
    lp.Q.value = 0.6;
    modulator.connect(modGain); modGain.connect(carrier.frequency);
    carrier.connect(ampGain); ampGain.connect(lp);
    lp.connect(createPedalEffects(ctx, destination, wetSend, time, note.duration));
    modulator.start(time); carrier.start(time);
    modulator.stop(time + note.duration); carrier.stop(time + note.duration);
    registerVoice(ctx, [carrier, modulator, modGain, ampGain, lp], time + note.duration);
  }

  function createPedalEffects(ctx, destination, wetSend, time, duration) {
    const nodes = [];
    const own = node => { nodes.push(trackNode(ctx, node)); return node; };
    const gain = value => { const node = own(ctx.createGain()); node.gain.value = value; return node; };
    const modulatedDelay = (seconds, depth, rate) => {
      const delay = own(ctx.createDelay(0.05));
      delay.delayTime.setValueAtTime(seconds, time);
      const lfo = own(ctx.createOscillator()), amount = gain(depth);
      lfo.type = "sine"; lfo.frequency.value = rate;
      lfo.connect(amount); amount.connect(delay.delayTime);
      lfo.start(time); lfo.stop(time + duration);
      return delay;
    };
    const input = gain(1), flanged = gain(1);
    const flangeDry = gain(0.9), flangeWet = gain(0.1);
    const flange = modulatedDelay(0.0015, 0.0009, 0.07);
    input.connect(flangeDry); flangeDry.connect(flanged);
    input.connect(flange); flange.connect(flangeWet); flangeWet.connect(flanged);
    const output = createNoteDrift(ctx, destination, wetSend, time, duration, 0);
    const center = gain(0.4);
    flanged.connect(center); center.connect(output);
    for (const [pan, delay, rate] of [[-1, 0.012, 0.11], [1, 0.018, 0.137]]) {
      const chorus = modulatedDelay(delay, 0.003, rate);
      const level = gain(0.3), panner = own(ctx.createStereoPanner());
      panner.pan.setValueAtTime(pan, time);
      flanged.connect(chorus); chorus.connect(level);
      level.connect(panner); panner.connect(output);
    }
    // The maximum combined delay is below 24 ms, within the existing 100 ms
    // voice-settling allowance. No feedback path can outlive the planned tail.
    registerVoice(ctx, nodes, time + duration);
    return input;
  }

  // =========================
  // SCHEDULER
  // =========================
  function renderGroup(ctx, master, wetSend, group, origin) {
    for (const note of group.notes) {
      const time = origin + note.time;
      if (note.kind === "bell") {
        scheduleNote(ctx, master, wetSend, note.freq, time, note.duration, note.volume, 0, 0, note);
      } else if (note.kind === "pedal") {
        schedulePedalVoice(ctx, master, wetSend, note, time);
      } else if (['principal-plenum-g28','filtered-spectral-plenum-g29'].includes(note.organ?.registration)) {
        schedulePrincipalPlenum(ctx, master, note, time);
      } else if (note.organ?.chorus) {
        scheduleChorusedOrgan(ctx, master, note, time);
      } else if (note.organ) {
        scheduleSmoothOrgan(ctx, master, note, time);
      } else if (note.granular) {
        scheduleGranularDrone(ctx, master, wetSend, note, time);
      } else {
        scheduleBassVoice(ctx, master, wetSend, note.freq, time, note.duration, note.volume, rand, note);
      }
    }
  }

  function nextLiveGroup() {
    if (liveCursor < sessionSnapshot.groups.length) return sessionSnapshot.groups[liveCursor++];
    return null;
  }

  function scheduler() {
    if (!isPlaying || !audioContext || !bus) return;
    const now = audioContext.currentTime;
    const boundary = now + LOOKAHEAD;
    let events = 0;
    while (liveNextGroup && events++ < MAX_EVENTS_PER_TICK) {
      // Keep the next phrase event after a stall, with no overdue-node backlog.
      // This shift belongs only to live playback, never to the stored score.
      const earliest = Math.min(liveNextGroup.time, ...liveNextGroup.notes.map(n => n.time));
      const start = sessionStartTime + liveTimeShift + earliest;
      if (start < now) liveTimeShift += now + 0.05 - start;
      if (sessionStartTime + liveTimeShift + liveNextGroup.time >= boundary) break;
      renderGroup(audioContext, bus.masterGain, bus.reverbSend, liveNextGroup, sessionStartTime + liveTimeShift);
      if (liveNextGroup.ending) { liveNextGroup = null; beginNaturalEnd(); return; }
      liveNextGroup = nextLiveGroup();
    }
  }

  function handleVisibilityChange(e) {
    if (!isMobileDevice()) return;

    const type = e?.type || "";
    const isBackgrounding =
      document.hidden ||
      type === "pagehide" ||
      type === "freeze" ||
      type === "blur";

    if (!isBackgrounding) return;

    if (isPlaying || isEndingNaturally || bus || audioContext) {
      closeCtxAfterStop = true;
      stopAllManual(true, "Stopped (background)");
      closeCtxAfterStop = false;
    }
  }

  // =========================
  // CONTROLS
  // =========================
  async function startFromUI() {
    return startPerformance(sharedPerformance);
  }

  async function startPerformance(replay = null) {
    if (disposed) return;
    let request = ++startRequest;
    let performance;
    try {
      ensureAudioContext();
      const ctx = audioContext;
      if (ctx.state === "suspended") await ctx.resume();
      if (request !== startRequest || audioContext !== ctx) return;
      if (ctx.state !== "running") throw new Error("Audio context is not running");

      let seed = replay?.seed;
      let tone = replay ? replay.tone : Number($("tone")?.value ?? 110);
      if (!Number.isFinite(tone)) tone = 110;
      tone = Math.round(Math.max(110, Math.min(200, tone)));
      const duration = replay ? replay.duration : $("songDuration")?.value ?? "short";
      const engine = replay?.engine ?? defaultEngine(duration);
      const baseEngine = replay?.baseEngine;
      // Structural rejection only (retained for compatible saved recipes).
      // Ordinary Long draws use the eleven-note form. Replays never redraw,
      // and no quality or fit score is consulted.
      for(let attempt=0;attempt<32;attempt++) {
        if(!replay) seed=drawPerformanceSeed(duration);
        try { performance=createPerformance(seed,tone,duration,engine,baseEngine);break; }
        catch(error) {
          if(replay||!ORDINARY_THEME_ENGINES.has(engine)||error.code!=='LONG_FORM_DURATION'||attempt===31)throw error;
        }
      }
      // An unplayable seed should leave the current music and recording running.
      stopAllManual(true);
      request = startRequest;
      buildMixBus(performance.audioSeed ?? seed);
      setSeed(performance.audioSeed ?? seed);
      // Created once per run; exports keep this ID even after Stop or a new Play.
      const runId = `${seedHex(seed)}-${Date.now().toString(36)}`;
      sessionSnapshot = Object.freeze({ ...performance, sampleRate: replay?.sampleRate ?? ctx.sampleRate,
        runId, engine, ...(baseEngine != null ? {baseEngine} : {}) });
      sharedPerformance = null;
      updateSharedControls();
      if (replay) {
        applyControls({ tone, songDuration: duration });
        saveState(readControls());
      }
      if ($("replayLinkFallback")) $("replayLinkFallback").hidden = true;
      updateReplayControls();
      liveCursor = 0;
      liveTimeShift = 0;
      liveNextGroup = nextLiveGroup();
      isPlaying = true;
      sessionStartTime = bus.origin;
      automateMix(bus.masterGain, bus.reverbSend, sessionStartTime, performance.density);
      if (bridgeAudioEl) bridgeAudioEl.play().catch(()=>{});

      setButtonState("playing");
      replayStatus(replay?.partial
        ? `Playing seed ${seedHex(seed)} with the selected root tone and length. Keep a complete replay link or export filename to preserve this performance; a seed or older filename may omit the original settings.`
        : `${replay ? "Replaying" : "Playing"} seed ${seedHex(seed)}. You can copy its replay link or export it below.`);

      if (timerInterval) clearInterval(timerInterval);
      timerInterval = setInterval(scheduler, SCHEDULER_INTERVAL_MS);
      scheduler();
    } catch (error) {
      if (request === startRequest) {
        if (performance) stopAllManual(true);
        replayStatus(error.code === 'LONG_FORM_DURATION' ? error.message : "Playback could not start. Try again.");
      }
    }
  }

  function stopAllManual(instant = false, statusMsg = "Stopped") {
    startRequest++;
    clearTimeout(teardownTimer);
    teardownTimer = null;
    isPlaying = false; 
    isEndingNaturally = false;
    liveNextGroup = null;
    if (timerInterval) clearInterval(timerInterval);

    stopRecording();

    if (!instant && bus?.masterGain && audioContext) {
        const t = audioContext.currentTime;
        try {
            bus.masterGain.gain.cancelScheduledValues(t);
            bus.masterGain.gain.setValueAtTime(bus.masterGain.gain.value, t);
            bus.masterGain.gain.linearRampToValueAtTime(0, t + 0.10);
        } catch {}
        const stoppedBus = bus;
        teardownTimer = setTimeout(() => {
          if (bus === stoppedBus) teardownBusHard();
        }, 150);
    } else {
        teardownBusHard();
    }

    if (instant && closeCtxAfterStop && audioContext) {
        try { audioContext.close(); } catch {}
        audioContext = null; 
    }

    setButtonState("stopped");
    announce(statusMsg);
    if (!isExporting && sessionSnapshot && $("replayStatus"))
      $("replayStatus").textContent = `${statusMsg}. Seed ${seedHex(sessionSnapshot.seed)} remains available to share or export.`;
  }

  function beginNaturalEnd() {
    isEndingNaturally = true;
    isPlaying = false; 
    if (timerInterval) clearInterval(timerInterval);
    // The final notes and reverb are still audible. Keep the playing UI and
    // controls locked until cleanupFinishedVoices completes the audio tail.
  }

  // =========================
  // EXPORT WAV (The current performance)
  // =========================
  let isExporting = false;
  function exportStatus(message, finished = false) {
    if (disposed) return;
    replayStatus(message);
    clearTimeout(exportTitleTimer);
    document.title = `${message} — ${idleTitle}`;
    if (finished) exportTitleTimer = setTimeout(() => {
      document.title = idleTitle;
      exportTitleTimer = null;
    }, 10000);
  }

  async function renderWavExport() {
    if (disposed) return;
    if (!sessionSnapshot) { exportStatus("Press Play once before exporting", true); return; }
    if (isExporting) { announce("WAV export already in progress"); return; }
    isExporting = true;
    updateReplayControls();
    exportStatus("Preparing WAV");
    try {
      await renderWavSession({ ...sessionSnapshot });
    } catch (error) {
      exportStatus("WAV export failed. Retry or start a shorter run", true);
      console.error("WAV export failed", error);
    } finally {
      isExporting = false;
      if (!disposed) updateReplayControls();
    }
  }

  function automateMix(master, send, origin, density) {
    master.gain.setValueAtTime(0, origin);
    master.gain.linearRampToValueAtTime(MASTER_VOL, origin + 0.1);
    const targetSend = 0.65 - 0.25 * clamp01((density - 0.05) / 0.20);
    send.gain.setTargetAtTime(targetSend, origin, 2.5);
  }

  async function renderWavSession(sessionSnapshot) {
    const sampleRate = sessionSnapshot.sampleRate;
    const exportDuration = sessionSnapshot.exportDuration;
    const offlineCtx = new OfflineAudioContext(2, Math.ceil(sampleRate * exportDuration), sampleRate);
    const offlineMaster = offlineCtx.createGain();
    offlineMaster.gain.value = MASTER_VOL;
    offlineMaster.connect(offlineCtx.destination);

    const offlinePreDelay = offlineCtx.createDelay(0.1);
    offlinePreDelay.delayTime.value = 0.015;
    const offlineReverb = offlineCtx.createConvolver();
    // The same deterministic room at the session's native sample rate.
    offlineReverb.buffer = createImpulseResponse(offlineCtx, 0, false);
    const offlineReverbLP = offlineCtx.createBiquadFilter();
    offlineReverbLP.type = "lowpass";
    offlineReverbLP.frequency.value = 4200;
    offlineReverbLP.Q.value = 0.7;
    const offlineSend = offlineCtx.createGain();
    offlineSend.gain.value = 0;
    const offlineReturn = offlineCtx.createGain();
    offlineReturn.gain.value = REVERB_RETURN_LEVEL;

    let renderedBuffer, offlineResonators;
    try {
      initializeNoteDrift(offlineCtx, sessionSnapshot.audioSeed ?? sessionSnapshot.seed);
      offlineSend.connect(offlinePreDelay);
      offlineResonators = createMovingResonators(offlineCtx, offlineSend, offlinePreDelay, exportDuration, offlineMaster, 0);
      offlinePreDelay.connect(offlineReverb);
      offlineReverb.connect(offlineReverbLP);
      offlineReverbLP.connect(offlineReturn);
      offlineReturn.connect(offlineMaster);
      automateMix(offlineMaster, offlineSend, 0, sessionSnapshot.density);
      for (const group of sessionSnapshot.groups) renderGroup(offlineCtx, offlineMaster, offlineSend, group, 0);
      exportStatus("Rendering WAV");
      renderedBuffer = await offlineCtx.startRendering();
    } finally {
      offlineResonators?.dispose();
      disposeNoteDrift(offlineCtx);
    }
    if (disposed) return;
    exportStatus("Encoding WAV");
    const wavBlob = await bufferToWave(renderedBuffer);
    if (disposed) return;
    const url = URL.createObjectURL(wavBlob);
    const a = document.createElement("a");
    a.style.display = "none";
    a.href = url;
    a.download = exportFilename(sessionSnapshot, Date.now());
    let cleanupTimer;
    const cleanup = () => {
      clearTimeout(cleanupTimer);
      pendingDownloads.delete(cleanup);
      try { document.body.removeChild(a); } catch {}
      URL.revokeObjectURL(url);
    };
    pendingDownloads.add(cleanup);
    try {
      document.body.appendChild(a);
      a.click();
    } catch (error) { cleanup(); throw error; }
    // Give browsers time to acquire large downloads before releasing the Blob.
    cleanupTimer = setTimeout(cleanup, 60000);
    exportStatus("WAV downloaded", true);
  }

  function bufferToWave(abuffer) {
    return new Promise((resolve, reject) => {
      if (disposed) { reject(new Error("Player disposed")); return; }
      const worker = new Worker(workerUrl);
      let offset = 0;
      let finished = false;
      let idleTicks = 0;
      // Count foreground checks, not elapsed wall time: a frozen/background tab
      // must not turn a healthy encoder into a timeout when it resumes.
      const watchdog = setInterval(() => {
        if (document.hidden) { idleTicks = 0; return; }
        if (++idleTicks >= 30) finish(new Error("WAV encoder stopped responding"));
      }, 1000);
      const cancel = () => finish(new Error("Player disposed"));
      cancelEncoders.add(cancel);
      function finish(error, blob) {
        if (finished) return;
        finished = true;
        clearInterval(watchdog);
        cancelEncoders.delete(cancel);
        worker.onmessage = worker.onerror = worker.onmessageerror = null;
        worker.terminate();
        if (error) reject(error);
        else resolve(blob);
      }
      worker.onerror = (event) => {
        event.preventDefault();
        finish(new Error("WAV encoder failed"));
      };
      worker.onmessageerror = () => finish(new Error("WAV encoder message failed"));
      worker.onmessage = ({ data }) => {
        if (finished) return;
        idleTicks = 0;
        if (data.type === "error") { finish(new Error(data.message)); return; }
        if (data.type === "done") { finish(null, data.blob); return; }
        if (data.type !== "ready") { finish(new Error("Invalid WAV encoder response")); return; }
        try {
          // Copy and transfer one small chunk at a time. AudioBuffer-owned
          // storage stays intact; the UI never scans the entire recording.
          const count = Math.min(65536, abuffer.length - offset);
          if (count <= 0) throw new Error("Unexpected WAV encoder request");
          const channels = Array.from({ length: abuffer.numberOfChannels }, (_, ch) => {
            const samples = new Float32Array(count);
            abuffer.copyFromChannel(samples, ch, offset);
            return samples;
          });
          worker.postMessage({ type: "samples", offset, channels }, channels.map(ch => ch.buffer));
          offset += count;
        } catch (error) { finish(error); }
      };
      try {
        worker.postMessage({ type: "start", length: abuffer.length,
          sampleRate: abuffer.sampleRate, channels: abuffer.numberOfChannels });
      } catch (error) { finish(error); }
    });
  }

  // =========================
  // INIT & LISTENERS
  // =========================
  function initialize() {
    // The main player and studies page share this runtime and WAV encoder.
    if (!isPlayerPage()) return;

    listen($("playNow"), "click", startFromUI);
    listen($("newPerformance"), "click", () => startPerformance());
    listen($("replayLast"), "click", replayLastPerformance);
    listen($("stop"), "click", () => stopAllManual(false));
    listen($("replayRun"), "click", replayFromUI);
    listen($("copyReplay"), "click", copyReplayLink);
    listen($("exportWav"), "click", renderWavExport);
    listen($("replayInput"), "keydown", (event) => {
      if (event.key !== "Enter" || event.isComposing || event.repeat) return;
      event.preventDefault();
      replayFromUI();
    });

    applyControls(loadState());
    initializeToneDial();

    listen($("tone"), "input", toneChanged);
    listen($("songDuration"), "change", () => saveState(readControls()));

    // Keep the desktop shortcuts alongside the optional Revisit controls.
    // Live recording remains keyboard-only.
    listen(document, "keydown", (e) => {
      if (e.repeat || e.isComposing || e.ctrlKey || e.metaKey || e.altKey || isTypingTarget(e.target)) return;
      const k = (e.key || "").toLowerCase();
      if (!e.shiftKey || (k !== "r" && k !== "e")) return;
      e.preventDefault();
      if (k === "r") toggleRecording();
      else renderWavExport();
    });

    listen(document, "visibilitychange", handleVisibilityChange);
    listen(window, "pagehide", handleVisibilityChange, { capture: true });
    listen(window, "blur", handleVisibilityChange);
    if (document.addEventListener) listen(document, "freeze", handleVisibilityChange, { capture: true });

    listen(window, "pageshow", (e) => {
      if (isMobileDevice() && e.persisted) {
        closeCtxAfterStop = true;
        stopAllManual(true, "Reset (restore)");
        closeCtxAfterStop = false;
      }
    }, { capture: true });

    setButtonState("stopped");
    updateReplayControls();
    loadReplayLink();
  }
  if (document.readyState === "loading") listen(document, "DOMContentLoaded", initialize, { once: true });
  else initialize();

})();
// --- END OF SCRIPT ---


