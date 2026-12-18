(function () {
  if (window.QAgentWebVoice) { return; }
  var SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  var synth = window.speechSynthesis;
  var st = {
    rec: null, listening: false,
    wakeRec: null, wakeOn: false, wakeTimer: null, wakeOpts: null,
    speaking: false, audioEl: null, token: 0,
    voices: [], voiceFns: [], lang: "en-IN", gender: "female", voiceName: ""
  };
  var LANGS = [
    ["en-IN", "English (India)"], ["en-US", "English (US)"],
    ["hi-IN", "Hindi"], ["kn-IN", "Kannada"],
    ["ta-IN", "Tamil"], ["te-IN", "Telugu"]
  ];

  function store(key, value) {
    try {
      if (value === undefined) { return window.localStorage.getItem(key) || ""; }
      window.localStorage.setItem(key, value);
      return value;
    } catch (e) { return ""; }
  }
  function csrfToken() {
    var f = window.frappe || {};
    var token = f.csrf_token || "";
    if (!token || token === "None" || token === "null" || token === "undefined") { return ""; }
    return String(token);
  }
  function norm(value) {
    var text = String(value || "").toLowerCase();
    try {
      return text.replace(/[^\p{L}\p{N}\s]/gu, " ").replace(/\s+/g, " ").trim();
    } catch (e) {
      return text.replace(/[^a-z0-9\s]/g, " ").replace(/\s+/g, " ").trim();
    }
  }
  function collapseWord(word) { return String(word || "").replace(/(.)\1+/g, "$1"); }
  function wakeWordMatch(token, wanted) {
    if (token === wanted) { return true; }
    if (collapseWord(token) === collapseWord(wanted)) { return true; }
    if (wanted === "hi" && (token === "hey" || token === "hai" || token === "hiya" || token === "heya" || token === "heyy")) { return true; }
    return false;
  }
  function phraseMatch(transcript, phrase) {
    var text = norm(transcript);
    var wanted = norm(phrase);
    if (!text || !wanted) { return false; }
    var said = text.split(" ").filter(Boolean);
    var need = wanted.split(" ").filter(Boolean);
    if (!said.length || !need.length) { return false; }
    var pos = 0;
    for (var i = 0; i < need.length; i++) {
      var found = -1;
      for (var j = pos; j < said.length; j++) {
        if (wakeWordMatch(said[j], need[i])) { found = j; break; }
      }
      if (found < 0) { return false; }
      pos = found + 1;
    }
    return true;
  }
  function canListen() { return !!SR && window.isSecureContext === true; }
  function canSpeak() { return true; }
  function validLang(code) {
    for (var i = 0; i < LANGS.length; i++) { if (LANGS[i][0] === code) { return true; } }
    return false;
  }
  function getLang() { return validLang(st.lang) ? st.lang : "en-IN"; }
  function setLang(code) {
    if (!validLang(code)) { return getLang(); }
    st.lang = code;
    store("qagent_web_voice_lang", code);
    return code;
  }
  function setDefaultLang(code) { if (!store("qagent_web_voice_lang") && validLang(code)) { st.lang = code; } }
  function getGender() { return st.gender === "male" ? "male" : "female"; }
  function setGender(value) {
    st.gender = String(value || "").toLowerCase() === "male" ? "male" : "female";
    store("qagent_web_voice_gender", st.gender);
    return st.gender;
  }
  function setDefaultGender(value) {
    if (!store("qagent_web_voice_gender")) { st.gender = String(value || "").toLowerCase() === "male" ? "male" : "female"; }
  }
  function getVoiceName() { return st.voiceName || store("qagent_web_voice_name") || ""; }
  function setVoiceName(name) {
    st.voiceName = String(name || "");
    store("qagent_web_voice_name", st.voiceName);
    return st.voiceName;
  }
  st.lang = store("qagent_web_voice_lang") || "en-IN";
  st.gender = store("qagent_web_voice_gender") || "female";
  st.voiceName = store("qagent_web_voice_name") || "";

  function refreshVoices() {
    if (!synth || !synth.getVoices) { return st.voices; }
    var list = synth.getVoices() || [];
    if (list.length) { st.voices = list; }
    for (var i = 0; i < st.voiceFns.length; i++) { st.voiceFns[i](st.voices); }
    return st.voices;
  }
  function onVoices(fn) {
    if (typeof fn !== "function") { return; }
    st.voiceFns.push(fn);
    fn(refreshVoices());
  }
  if (synth && synth.addEventListener) { synth.addEventListener("voiceschanged", refreshVoices); }
  else if (synth) { synth.onvoiceschanged = refreshVoices; }
  refreshVoices();

  function aliases(base) {
    if (base === "hi") { return ["hindi", "हिन्दी", "हिंदी"]; }
    if (base === "kn") { return ["kannada", "ಕನ್ನಡ"]; }
    if (base === "ta") { return ["tamil", "தமிழ்"]; }
    if (base === "te") { return ["telugu", "తెలుగు"]; }
    if (base === "en") { return ["english"]; }
    return [];
  }
  function voicesFor(lang) {
    var list = refreshVoices();
    var code = String(lang || getLang()).toLowerCase().replace(/_/g, "-");
    var base = code.split("-")[0];
    var names = aliases(base);
    var out = [];
    for (var i = 0; i < list.length; i++) {
      var vc = String(list[i].lang || "").toLowerCase().replace(/_/g, "-");
      var found = vc === code || vc === base || vc.indexOf(base + "-") === 0;
      if (!found && names.length) {
        var label = String(list[i].name || "") + " " + String(list[i].voiceURI || "");
        label = label.toLowerCase();
        for (var j = 0; j < names.length; j++) {
          if (label.indexOf(names[j]) > -1) { found = true; break; }
        }
      }
      if (found) { out.push(list[i]); }
    }
    return out;
  }

  function plain(value) {
    var text = String(value || "");
    text = text.replace(/```[\s\S]*?```/g, " ");
    text = text.replace(/!\[[^\]]*\]\([^)]*\)/g, " ");
    text = text.replace(/\[([^\]]+)\]\([^)]*\)/g, "$1");
    text = text.replace(/(^|\n)[ \t]*\|[^\n]*/g, " ");
    text = text.replace(/(^|\n)[ \t]*(#{1,6}|>|[-*+]|\d+[.)])[ \t]+/g, "$1");
    text = text.replace(/`([^`]+)`/g, "$1");
    text = text.replace(/[*_~]/g, "");
    text = text.replace(/https?:\/\/\S+/g, " ");
    return text.replace(/\s+/g, " ").trim();
  }
  function speechText(value) {
    var text = plain(value);
    if (text.length > 700) {
      var cut = text.slice(0, 700);
      var end = Math.max(cut.lastIndexOf(". "), cut.lastIndexOf("? "), cut.lastIndexOf("! "), cut.lastIndexOf("\u0964"));
      if (end > 200) { cut = cut.slice(0, end + 1); }
      text = cut + " The rest is on screen.";
    }
    return text;
  }
  function chunks(text, max) {
    var parts = text.match(/[^.!?\u0964]+[.!?\u0964]*\s*/g) || [text];
    var out = [];
    var cur = "";
    for (var i = 0; i < parts.length; i++) {
      var part = parts[i];
      while (part.length > max) {
        var cut = part.lastIndexOf(" ", max);
        if (cut < 40) { cut = max; }
        if (cur) { out.push(cur); cur = ""; }
        out.push(part.slice(0, cut));
        part = part.slice(cut);
      }
      if ((cur + part).length > max) { out.push(cur); cur = part; } else { cur += part; }
    }
    if (cur) { out.push(cur); }
    var clean = [];
    for (var j = 0; j < out.length; j++) {
      if (out[j].replace(/\s+/g, "")) { clean.push(out[j].trim()); }
    }
    return clean;
  }
  function unlockAudio() {
    var Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) { return; }
    try {
      if (!st.audioCtx) { st.audioCtx = new Ctx(); }
      if (st.audioCtx.state === "suspended" && st.audioCtx.resume) {
        var p = st.audioCtx.resume();
        if (p && p.then) { p.then(function () {}, function () {}); }
      }
    } catch (e) { /* no audio context */ }
  }
  function stopSpeaking() {
    st.token += 1;
    st.speaking = false;
    if (st.audioEl) {
      try { st.audioEl.pause(); st.audioEl.src = ""; } catch (e) {}
      st.audioEl = null;
    }
    if (synth && synth.cancel) { try { synth.cancel(); } catch (e) {} }
  }
  function finish(opts, token) {
    if (token !== st.token || !st.speaking) { return; }
    st.speaking = false;
    st.audioEl = null;
    if (opts && opts.onEnd) { opts.onEnd(); }
  }
  function speakBrowser(text, opts, token) {
    if (!synth || !window.SpeechSynthesisUtterance) { finish(opts, token); return false; }
    var parts = chunks(text, 200);
    if (!parts.length) { finish(opts, token); return false; }
    var code = opts.lang || getLang();
    var gender = getGender();
    var voice = null;
    var wanted = getVoiceName();
    var list = voicesFor(code);
    var i;
    for (i = 0; i < list.length; i++) { if (list[i].name === wanted) { voice = list[i]; break; } }
    if (!voice && list.length) { voice = list[0]; }
    try { synth.cancel(); } catch (e) {}
    for (i = 0; i < parts.length; i++) {
      var u = new window.SpeechSynthesisUtterance(parts[i]);
      u.lang = code;
      u.rate = 0.96;
      u.pitch = gender === "male" ? 0.95 : 1.05;
      if (voice) { u.voice = voice; }
      if (i === parts.length - 1) {
        u.onend = function () { finish(opts, token); };
        u.onerror = function () { finish(opts, token); };
      }
      synth.speak(u);
    }
    return true;
  }
  function speakServer(text, opts, token) {
    var headers = {
      "Content-Type": "application/json",
      "Accept": "application/json",
      "X-Requested-With": "XMLHttpRequest"
    };
    var csrf = csrfToken();
    if (csrf) { headers["X-Frappe-CSRF-Token"] = csrf; }
    return fetch("/api/method/ai_frontend_bot.voice_tts.synthesize", {
      method: "POST",
      credentials: "same-origin",
      headers: headers,
      body: JSON.stringify({ text: text, lang: opts.lang || getLang(), gender: opts.gender || getGender() })
    }).then(function (res) { return res.json(); }).then(function (data) {
      if (token !== st.token || !st.speaking) { return; }
      var out = data && data.message !== undefined ? data.message : data;
      if (!out || !out.ok || !out.audio) { speakBrowser(text, opts, token); return; }
      var audio = new Audio("data:" + (out.mime || "audio/mpeg") + ";base64," + out.audio);
      st.audioEl = audio;
      audio.onended = function () { finish(opts, token); };
      audio.onerror = function () { st.audioEl = null; speakBrowser(text, opts, token); };
      var played = audio.play();
      if (played && played.catch) {
        played.catch(function () { st.audioEl = null; speakBrowser(text, opts, token); });
      }
    }).catch(function () {
      if (token === st.token && st.speaking) { speakBrowser(text, opts, token); }
    });
  }
  function speak(text, opts) {
    opts = opts || {};
    var content = speechText(text);
    if (!content) { if (opts.onEnd) { opts.onEnd(); } return Promise.resolve(); }
    stopSpeaking();
    unlockAudio();
    var token = st.token;
    st.speaking = true;
    if (!window.fetch) { speakBrowser(content, opts, token); return Promise.resolve(); }
    return speakServer(content, opts, token);
  }

  function listen(opts) {
    opts = opts || {};
    if (!canListen() || st.listening) { return false; }
    var rec = new SR();
    var finalText = "";
    var lastText = "";
    st.rec = rec;
    st.listening = true;
    rec.lang = opts.lang || getLang();
    rec.continuous = false;
    rec.interimResults = true;
    rec.maxAlternatives = 1;
    rec.onresult = function (ev) {
      var interim = "";
      for (var i = ev.resultIndex; i < ev.results.length; i++) {
        var result = ev.results[i];
        var text = result[0] ? result[0].transcript : "";
        if (result.isFinal) { finalText += text; } else { interim += text; }
      }
      lastText = (finalText + " " + interim).trim();
      if (opts.onInterim) { opts.onInterim(lastText); }
    };
    rec.onerror = function (ev) { if (opts.onError) { opts.onError(ev && ev.error); } };
    rec.onend = function () {
      st.listening = false;
      st.rec = null;
      if (opts.onEnd) { opts.onEnd(((finalText || "").trim() || lastText || "").trim()); }
    };
    try { rec.start(); return true; } catch (e) {
      st.listening = false;
      st.rec = null;
      return false;
    }
  }
  function stopListening() {
    if (st.rec) { try { st.rec.stop(); } catch (e) {} }
    st.listening = false;
  }

  function status(opts, value) { if (opts && opts.onStatus) { opts.onStatus(value); } }
  function scheduleWake(delay) {
    if (!st.wakeOn || st.wakeTimer) { return; }
    var opts = st.wakeOpts || {};
    st.wakeTimer = window.setTimeout(function () {
      st.wakeTimer = null;
      if (!st.wakeOn) { return; }
      var rec = new SR();
      st.wakeRec = rec;
      var phrase = norm(opts.phrase || "hi") || "hi";
      rec.lang = opts.lang || getLang();
      rec.continuous = true;
      rec.interimResults = true;
      rec.onresult = function (ev) {
        var text = "";
        for (var i = Math.max(0, ev.resultIndex); i < ev.results.length; i++) {
          text += (ev.results[i][0] ? ev.results[i][0].transcript : "") + " ";
        }
        if (!phraseMatch(text, phrase)) { return; }
        var heard = text;
        st.wakeOn = false;
        if (st.wakeTimer) { window.clearTimeout(st.wakeTimer); st.wakeTimer = null; }
        if (rec) {
          rec.onresult = null;
          rec.onerror = null;
          rec.onend = null;
          try { rec.stop(); } catch (e) {}
          if (st.wakeRec === rec) { st.wakeRec = null; }
        }
        status(opts, "woken");
        if (opts.onWake) { opts.onWake(heard); }
      };
      rec.onerror = function (ev) {
        var code = (ev && ev.error) || "error";
        status(opts, code);
        if (code === "not-allowed" || code === "service-not-allowed") {
          stopWake();
          return;
        }
      };
      rec.onend = function () {
        if (st.wakeRec === rec) { st.wakeRec = null; }
        if (st.wakeOn && !st.wakeTimer) { scheduleWake(700); }
      };
      try {
        rec.start();
        status(opts, "listening");
      } catch (e) {
        status(opts, "error");
        if (st.wakeOn) { scheduleWake(1500); }
      }
    }, delay || 100);
  }
  function startWake(opts) {
    if (!canListen()) { status(opts, "unsupported"); return false; }
    stopWake();
    st.wakeOpts = opts || {};
    st.wakeOn = true;
    scheduleWake(100);
    return true;
  }
  function stopWake() {
    st.wakeOn = false;
    st.wakeOpts = null;
    if (st.wakeTimer) { window.clearTimeout(st.wakeTimer); st.wakeTimer = null; }
    if (st.wakeRec) {
      var rec = st.wakeRec;
      st.wakeRec = null;
      rec.onresult = null;
      rec.onerror = null;
      rec.onend = null;
      try { rec.stop(); } catch (e) {}
    }
  }

  window.QAgentWebVoice = {
    canListen: canListen, canSpeak: canSpeak,
    langs: function () { return LANGS.slice(); },
    getLang: getLang, setLang: setLang, setDefaultLang: setDefaultLang,
    getGender: getGender, setGender: setGender, setDefaultGender: setDefaultGender,
    getVoiceName: getVoiceName, setVoiceName: setVoiceName,
    voicesFor: voicesFor, onVoices: onVoices, refreshVoices: refreshVoices,
    store: store,
    listen: listen, stopListening: stopListening, isListening: function () { return st.listening; },
    speak: speak, stopSpeaking: stopSpeaking, isSpeaking: function () { return st.speaking; },
    startWake: startWake, stopWake: stopWake, isWakeOn: function () { return st.wakeOn; }
  };
})();
