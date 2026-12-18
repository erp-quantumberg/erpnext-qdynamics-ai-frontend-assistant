(function() {
if (window.top !== window.self) { return; }
if (window.__QAGENT_WEB_WIDGET__) { return; }
window.__QAGENT_WEB_WIDGET__ = true;
var BUILD = "20261216b3";
var BASE = "/assets/ai_frontend_bot";
var CSS_URL = BASE + "/css/q_agent_web.css";
var TAILWIND_CSS_URL = BASE + "/css/q_agent_web_tailwind.css";
var VOICE_URL = BASE + "/js/q_agent_web_voice.js";
var BOT_URL = BASE + "/images/qbot.gif";
var logoUrl = BOT_URL;
var API_URL = "/api/method/";
var STORE_KEY = "qagent_web_v1";
var dailyResetTimer = null;
var cfg = null;
var status = "loading";
var state = null;
var shell = null;
var fab = null;
var view = "home";
var sending = false;
var submitting = false;
var voice = { ready:false, enabled:true, listening:false, wakeEnabled:false, wakeArmed:false, wakePhrase:'hi', wakeGreeting:'Hi! How can I help you?', lang:'en-IN', gender:'female', readReplies:true };
var intro = null;
var introShown = false;
var introShowTimer = null;
var introHideTimer = null;
var INTRO_TITLE = "Hi! How can I help you today?";
var INTRO_MESSAGE = "Book a demo, ask a question, or request a quote. Our team is ready to help.";
var INTRO_DELAY = 600;
var INTRO_VISIBLE = 5000;
function escapeHtml(value) {
return String(value == null ? "" : value).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}
function trim(value) {
return String(value == null ? "" : value).replace(/^\s+|\s+$/g, "");
}
function cut(value, limit) {
var text = String(value == null ? "" : value);
if (text.length <= limit) { return text; }
return text.slice(0, limit - 1) + "\u2026";
}
function todayKey() {
var now = new Date();
return String(now.getFullYear()) + "-" + pad2(now.getMonth() + 1) + "-" + pad2(now.getDate());
}
function startOfToday() {
var now = new Date();
return new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
}
function resetStoredHistory() {
if (!state) { state = { conversations: [], active: "", day: todayKey() }; }
state.conversations = [];
state.active = "";
state.day = todayKey();
sending = false;
saveState();
renderAll();
if (view !== "home") { setView("home"); }
}
function scheduleDailyReset() {
if (dailyResetTimer) { window.clearTimeout(dailyResetTimer); }
var now = new Date();
var next = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, 0, 0, 0, 50);
var delay = next.getTime() - now.getTime();
if (delay < 1000) { delay = 1000; }
dailyResetTimer = window.setTimeout(function() {
dailyResetTimer = null;
resetStoredHistory();
scheduleDailyReset();
}, delay);
}
function checkDailyReset() {
if (!state || state.day === todayKey()) { return; }
resetStoredHistory();
}
function onVisibilityChange() {
if (document.hidden) { return; }
checkDailyReset();
/* wake word disabled */
}
function csrfToken() {
var f = window.frappe || {};
var token = f.csrf_token || "";
if (!token || token === "None" || token === "null" || token === "undefined") { return ""; }
return String(token);
}
function callApi(method, args) {
var headers = { "Content-Type": "application/json", "Accept": "application/json", "X-Requested-With": "XMLHttpRequest" };
var token = csrfToken();
if (token) { headers["X-Frappe-CSRF-Token"] = token; }
return fetch(API_URL + method, {
method: "POST",
credentials: "same-origin",
headers: headers,
body: JSON.stringify(args || {})
}).then(function(res) {
return res.json().then(function(data) {
var out = data;
if (data && data.message !== undefined) { out = data.message; }
if (!res.ok) {
var message = "Request failed. Please try again.";
if (out && out.error) { message = out.error; }
return { ok: false, error: message };
}
if (!out || typeof out !== "object") { return { ok: false, error: "Unexpected response." }; }
return out;
}, function() {
return { ok: false, error: "Unexpected response." };
});
}, function() {
return { ok: false, error: "Network error. Please try again." };
});
}
function ensureCss() {
var link = document.getElementById("qagent-web-css");
if (link) {
if (String(link.href || "").indexOf("/css/q_agent_web.css") < 0) {
link.href = CSS_URL + "?v=" + BUILD;
}
} else {
link = document.createElement("link");
link.id = "qagent-web-css";
link.rel = "stylesheet";
link.href = CSS_URL + "?v=" + BUILD;
document.head.appendChild(link);
}
var tailwindLink = document.getElementById("qagent-web-tailwind-css");
if (tailwindLink) { return; }
tailwindLink = document.createElement("link");
tailwindLink.id = "qagent-web-tailwind-css";
tailwindLink.rel = "stylesheet";
tailwindLink.href = TAILWIND_CSS_URL + "?v=" + BUILD;
document.head.appendChild(tailwindLink);
}
function ensureVoice() {
return new Promise(function(resolve) {
if (window.QAgentWebVoice) { resolve(window.QAgentWebVoice); return; }
var s = document.getElementById('qagent-web-voice-js');
if (s) {
s.addEventListener('load', function(){ resolve(window.QAgentWebVoice || null); });
s.addEventListener('error', function(){ resolve(null); });
if (window.QAgentWebVoice) resolve(window.QAgentWebVoice);
return;
}
s = document.createElement('script');
s.id = 'qagent-web-voice-js';
s.src = VOICE_URL + '?v=' + BUILD;
s.defer = true;
s.onload = function(){ resolve(window.QAgentWebVoice || null); };
s.onerror = function(){ resolve(null); };
document.head.appendChild(s);
});
}
function textValue(value, fallback) {
var text = trim(value);
return text ? text : fallback;
}
function listValue(value, fallback) {
var out = [];
var index;
if (Array.isArray(value)) {
for (index = 0; index < value.length; index++) {
var item = trim(value[index]);
if (item) { out.push(item); }
}
}
if (!out.length) {
for (index = 0; index < fallback.length; index++) { out.push(fallback[index]); }
}
return out;
}
function defaultConfig() {
return {
title: "Q agent",
company: "Quantumberg",
welcome: "Welcome, let's chat!",
intro: "We're here to help. Send us a message and we'll respond as soon as we can.",
home_points: [
"Instant AI-powered answers from your website and documents",
"Omnichannel conversations across web, WhatsApp, Telegram, Messenger and Instagram",
"A shared inbox with instant human takeover",
"Customer records, analytics and knowledge-gap reports",
"Support for multiple AI models with your own API keys"
],
quick_questions: [
"What is Q agent?",
"Why use Q agent?",
"How much does Q agent cost?",
"How do I get started?"
],
sales_message: "We're here to help you explore new products, pricing options, and assist you with quoting.",
sales_actions: [
"Connect with a Sales Associate",
"Request a Quote",
"Request Pricing Guidance",
"Request Product/Feature guidance"
],
whatsapp: false,
voice: { enabled: 1, wake_enabled: 0, wake_phrase: "hi", wake_greeting: "Hi! How can I help you?", default_language: "en-IN", gender: "female", reply_enabled: 1 }
};
}
function normalizeConfig(raw) {
var base = defaultConfig();
if (!raw || typeof raw !== "object") { return base; }
var v = raw.voice && typeof raw.voice === 'object' ? raw.voice : {};
return {
title: textValue(raw.title, base.title),
company: textValue(raw.company, base.company),
welcome: textValue(raw.welcome, base.welcome),
intro: textValue(raw.intro, base.intro),
logo: textValue(raw.logo, BOT_URL),
home_points: listValue(raw.home_points, base.home_points),
quick_questions: listValue(raw.quick_questions, base.quick_questions),
sales_message: textValue(raw.sales_message, base.sales_message),
sales_actions: listValue(raw.sales_actions, base.sales_actions),
whatsapp: !!raw.whatsapp,
voice: {
enabled: v.enabled === 0 || v.enabled === false ? 0 : 1,
wake_enabled: v.wake_enabled ? 1 : 0,
wake_phrase: textValue(v.wake_phrase, base.voice.wake_phrase),
wake_greeting: textValue(v.wake_greeting, base.voice.wake_greeting),
default_language: textValue(v.default_language, base.voice.default_language),
gender: String(v.gender || base.voice.gender) === 'male' ? 'male' : 'female',
reply_enabled: v.reply_enabled === 0 || v.reply_enabled === false ? 0 : 1
}
};
}
function loadState() {
var raw = window.localStorage.getItem(STORE_KEY);
var data = null;
if (raw) { data = JSON.parse(raw); }
if (!data || typeof data !== "object" || !Array.isArray(data.conversations)) {
data = { conversations: [], active: "" };
}
var today = todayKey();
var storedDay = String(data.day || "");
var stale = storedDay ? storedDay !== today : false;
var out = [];
var index;
for (index = 0; index < data.conversations.length; index++) {
var conv = data.conversations[index];
if (!conv || typeof conv !== "object" || !conv.id) { continue; }
var messages = [];
if (Array.isArray(conv.messages)) {
var m;
for (m = 0; m < conv.messages.length; m++) {
var item = conv.messages[m];
if (!item || typeof item !== "object") { continue; }
var role = item.role === "user" ? "user" : "assistant";
var text = String(item.text == null ? "" : item.text);
if (!text) { continue; }
messages.push({ role: role, text: text, time: String(item.time || ""), error: item.error ? 1 : 0 });
}
}
out.push({
id: String(conv.id),
title: String(conv.title || "Conversation"),
updated: Number(conv.updated || Date.now()),
sales: conv.sales ? 1 : 0,
messages: messages
});
}
if (!storedDay && out.length) {
var newest = 0;
for (index = 0; index < out.length; index++) {
if (out[index].updated > newest) { newest = out[index].updated; }
}
if (newest && newest < startOfToday()) { stale = true; }
}
if (stale) {
out = [];
data.active = "";
}
state = {
conversations: out,
active: typeof data.active === "string" ? data.active : "",
day: today
};
if (stale) { saveState(); }
}
function saveState() {
if (!state) { return; }
if (!state.day) { state.day = todayKey(); }
var list = state.conversations;
var index;
for (index = 0; index < list.length; index++) {
if (list[index].messages.length > 100) {
list[index].messages = list[index].messages.slice(list[index].messages.length - 100);
}
}
if (list.length > 60) {
list.sort(function(a, b) { return b.updated - a.updated; });
list.splice(60);
}
window.localStorage.setItem(STORE_KEY, JSON.stringify(state));
}
function allConversations() {
if (!state) { state = { conversations: [], active: "" }; }
return state.conversations;
}
function findConversation(id) {
var list = allConversations();
var index;
for (index = 0; index < list.length; index++) {
if (list[index].id === id) { return list[index]; }
}
return null;
}
function activeConversation() {
return findConversation(state.active);
}
function latestConversation() {
var current = activeConversation();
if (current && current.messages.length) { return current; }
var list = allConversations();
var best = null;
var index;
for (index = 0; index < list.length; index++) {
if (!list[index].messages.length) { continue; }
if (!best || list[index].updated > best.updated) { best = list[index]; }
}
return best;
}
function newId() {
return String(Date.now()) + "-" + String(Math.floor(Math.random() * 100000));
}
function newConversation() {
var current = activeConversation();
if (current && !current.messages.length) { return current; }
var conv = { id: newId(), title: "New conversation", updated: Date.now(), sales: 0, messages: [] };
state.conversations.push(conv);
state.active = conv.id;
saveState();
return conv;
}
function ensureConversation() {
var current = activeConversation();
if (current) { return current; }
return newConversation();
}
function titleFrom(text) {
return cut(trim(text), 48) || "Conversation";
}
function messagePreview(conv) {
if (!conv || !conv.messages.length) { return "No messages yet"; }
return cut(conv.messages[conv.messages.length - 1].text, 72);
}
function pad2(value) {
return value < 10 ? "0" + String(value) : String(value);
}
function timeLabel(value) {
var date = value ? new Date(value) : new Date();
if (isNaN(date.getTime())) { return ""; }
return pad2(date.getHours()) + ":" + pad2(date.getMinutes());
}
function dayLabel(value) {
var date = new Date(value || Date.now());
if (isNaN(date.getTime())) { return "Earlier"; }
var now = new Date();
var today = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
var that = new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
var days = Math.round((today - that) / 86400000);
if (days === 0) { return "Today"; }
if (days === 1) { return "Yesterday"; }
return date.toLocaleDateString();
}
function salesWanted(text) {
var low = String(text == null ? "" : text).toLowerCase().replace(/[^a-z0-9\s]/g, " ").replace(/\s+/g, " ").trim();
if (!low || low === "hi" || low === "hii" || low === "hey" || low === "hello") { return false; }
var words = ["price", "pricing", "cost", "quote", "sales", "demo", "buy", "purchase", "plan", "contact sales", "discount", "proposal", "license", "subscription", "trial", "book a demo", "talk to sales"];
var index;
for (index = 0; index < words.length; index++) {
if (low.indexOf(words[index]) >= 0) { return true; }
}
return false;
}
function replyInline(text) {
var out = text;
out = out.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
out = out.replace(/`([^`]+)`/g, "<code>$1</code>");
return out;
}
function replyHtml(text) {
var safe = escapeHtml(text);
var lines = safe.split("\n");
var out = [];
var inList = false;
var index;
for (index = 0; index < lines.length; index++) {
var line = lines[index].replace(/^\s+|\s+$/g, "");
var bullet = false;
if (line.indexOf("* ") === 0) {
line = line.slice(2);
bullet = true;
} else if (line.indexOf("- ") === 0) {
line = line.slice(2);
bullet = true;
}
var numbered = /^[0-9]{1,2}\.\s+/.test(line);
if (numbered) { line = line.replace(/^[0-9]{1,2}\.\s+/, ""); }
if (bullet || numbered) {
if (!inList) { out.push("<ul>"); inList = true; }
out.push("<li>" + replyInline(line) + "</li>");
} else {
if (inList) { out.push("</ul>"); inList = false; }
if (line) { out.push("<p>" + replyInline(line) + "</p>"); }
}
}
if (inList) { out.push("</ul>"); }
return out.join("");
}
function botImage(size, className) {
return '<img class="' + className + '" src="' + BOT_URL + "?v=" + BUILD + '" width="' + size + '" height="' + size + '" alt="" aria-hidden="true" decoding="async">';
}
function heroImage(size, className) {
return '<img class="' + className + '" src="' + logoUrl + "?v=" + BUILD + '" width="' + size + '" height="' + size + '" alt="" aria-hidden="true" decoding="async">';
}
function salesCardHtml(compact) {
var actions = cfg.sales_actions;
var html = '<div class="qagent-web-sales qagent-shadow' + (compact ? ' is-compact' : '') + '">';
html += '<p class="qagent-web-sales-label">' + escapeHtml(cfg.sales_message) + '</p>';
html += '<div class="qagent-web-sales-actions">';
var index;
for (index = 0; index < actions.length; index++) {
html += '<button type="button" class="qagent-web-sales-btn" data-act="sales" data-topic="' + escapeHtml(actions[index]) + '">' + escapeHtml(actions[index]) + '</button>';
}
html += '</div></div>';
return html;
}
function buildFab() {
if (fab) { return; }
fab = document.createElement("button");
fab.id = "qagent-web-fab";
fab.type = "button";
fab.className = "qagent-web-fab";
fab.setAttribute("aria-label", "Open Q agent");
fab.setAttribute("title", "Q agent (Alt+Q)");
fab.innerHTML = botImage(53, "qagent-web-fab-img");
fab.addEventListener("click", togglePanel);
document.body.appendChild(fab);
}
function buildShell() {
if (shell) { return; }
shell = document.createElement("div");
shell.id = "qagent-web-shell";
shell.className = "qagent-web-shell";
shell.setAttribute("role", "dialog");
shell.setAttribute("aria-label", "Q agent");
shell.setAttribute("aria-modal", "false");
shell.innerHTML =
'<div class="qagent-web-head">' +
'<div class="qagent-web-brand">' +
botImage(38, "qagent-web-brand-img") +
'<div class="qagent-web-brand-text"><strong data-el="brand-name">Q agent</strong><span class="qagent-web-online"><i></i>Online</span></div>' +
'</div>' +
'<button type="button" class="qagent-web-close" data-act="close" aria-label="Close">' +
'<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M6 6l12 12M18 6L6 18"/></svg>' +
'</button>' +
'</div>' +
'<div class="qagent-web-tabs" data-el="tabs">' +
'<button type="button" class="qagent-web-tab is-active" data-act="tab" data-view="home"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 10.5 12 3l9 7.5"/><path d="M5 9.5V21h14V9.5"/></svg>Home</button>' +
'<button type="button" class="qagent-web-tab" data-act="tab" data-view="chat"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12a8 8 0 0 1-8 8H4l2-3a8 8 0 1 1 15-5z"/></svg>Chat</button>' +
'<button type="button" class="qagent-web-tab" data-act="tab" data-view="history"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 12a9 9 0 1 0 3-6.7"/><path d="M3 4v5h5"/><path d="M12 8v5l3 2"/></svg>History</button>' +
'</div>' +
'<div class="qagent-web-body">' +
'<div class="qagent-web-view is-active qagent-relative qagent-isolate" data-view="home"><div class="qagent-web-home" data-el="home"></div></div>' +
'<div class="qagent-web-view qagent-relative qagent-isolate" data-view="chat">' +
'<div class="qagent-web-thread" data-el="thread"></div>' +
'<div class="qagent-web-composer qagent-relative">' +
'<div class="qagent-web-composer-row">' +
'<button type="button" class="qagent-web-mic qagent-shadow-sm" data-act="voice-dictate" aria-label="Speak message" title="Speak message">' +
'<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3z"/><path d="M19 10v2a7 7 0 0 1-14 0v-2"/><line x1="12" y1="19" x2="12" y2="22"/></svg>' +
'</button>' +
'<textarea class="qagent-web-input qagent-shadow-sm" rows="1" maxlength="2000" placeholder="Type your message..." aria-label="Message"></textarea>' +
'<button type="button" class="qagent-web-send qagent-shadow" data-act="send" aria-label="Send">' +
'<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 12l16-8-6 16-3-6-7-2z"/></svg>' +
'</button>' +
'</div>' +
'<div class="qagent-web-voice-bar" data-el="voice-bar">' +
'<div class="qagent-web-voice-actions">' +
'<select class="qagent-web-voice-lang" data-el="voice-lang" aria-label="Voice language">' +
'<option value="en-IN">English (India)</option><option value="en-US">English (US)</option><option value="hi-IN">Hindi</option><option value="kn-IN">Kannada</option><option value="ta-IN">Tamil</option><option value="te-IN">Telugu</option>' +
'</select>' +
'<select class="qagent-web-voice-name" data-el="voice-name" aria-label="Browser voice" style="display:none"><option value="">Browser voice</option></select>' +
'<button type="button" class="qagent-web-voice-gender" data-act="voice-gender" data-gender="female" aria-label="Female voice">F</button>' +
'<button type="button" class="qagent-web-voice-gender" data-act="voice-gender" data-gender="male" aria-label="Male voice">M</button>' +
'<button type="button" class="qagent-web-mini" data-act="voice-wake" title="Wake word on/off" style="display:none">Wake: Off</button>' +
'</div>' +
'<span class="qagent-web-voice-status" data-el="voice-status"></span>' +
'<span class="qagent-web-chat-note-inline">Ask anything. Book a demo, request a quote, or get product guidance.</span>' +
'</div>' +
'</div>' +
'</div>' +
'<div class="qagent-web-view qagent-relative qagent-isolate" data-view="history"><div class="qagent-web-history" data-el="history"></div></div>' +
'<div class="qagent-web-lead" data-el="lead"></div>' +
'</div>';
document.body.appendChild(shell);
shell.addEventListener("click", onShellClick);
shell.addEventListener("keydown", onShellKey);
var input = shell.querySelector(".qagent-web-input");
input.addEventListener("keydown", onInputKey);
input.addEventListener("input", autoGrow);
var voiceLang = shell.querySelector('[data-el="voice-lang"]');
if (voiceLang) {
voiceLang.addEventListener('change', function(){
voice.lang = voiceLang.value;
if (window.QAgentWebVoice) {
window.QAgentWebVoice.setLang(voice.lang);
if (window.QAgentWebVoice.isWakeOn && window.QAgentWebVoice.isWakeOn()) { stopWakeListening(); }
}
if (voice.wakeArmed) { startWakeListening(); }
});
}
var voiceName = shell.querySelector('[data-el="voice-name"]');
if (voiceName) {
voiceName.addEventListener('change', function(){
if (window.QAgentWebVoice) { window.QAgentWebVoice.setVoiceName(voiceName.value); }
});
}
}
function applyBrand() {
if (!shell) { return; }
var config = cfg || defaultConfig();
var name = shell.querySelector('[data-el="brand-name"]');
if (name) { name.textContent = config.title; }
shell.setAttribute("aria-label", config.title);
if (fab) { fab.setAttribute("aria-label", "Open " + config.title); }
var tabs = shell.querySelector('[data-el="tabs"]');
if (tabs) { tabs.style.display = status === "ready" ? "flex" : "none"; }
var marks = [];
if (fab) { marks.push(fab.querySelector(".qagent-web-fab-img")); }
marks.push(shell.querySelector(".qagent-web-brand-img"));
var index;
for (index = 0; index < marks.length; index++) {
if (marks[index]) { marks[index].src = BOT_URL + "?v=" + BUILD; }
}
}
function aboutIcon() {
return '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 21V5a2 2 0 0 1 2-2h7a2 2 0 0 1 2 2v16"/><path d="M15 9h3a2 2 0 0 1 2 2v10"/><path d="M2 21h20"/><path d="M8 7h2"/><path d="M8 11h2"/><path d="M8 15h2"/></svg>';
}
function chatIcon() {
return '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 12a8 8 0 0 1-8 8H4l2-3a8 8 0 1 1 15-5z"/></svg>';
}
function questionIcon() {
return '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M9.5 9a2.5 2.5 0 1 1 3.5 2.3c-.7.3-1 .9-1 1.7"/><path d="M12 17h.01"/></svg>';
}
function renderHome() {
if (!shell) { return; }
var host = shell.querySelector('[data-el="home"]');
if (!host) { return; }
var config = cfg || defaultConfig();
var html = '<div class="qagent-web-hero-card">';
html += heroImage(85, "qagent-web-hero");
html += '<h2 class="qagent-web-hero-title qagent-drop-shadow-sm">' + escapeHtml(config.welcome) + '</h2>';
html += '<p class="qagent-web-hero-text">' + escapeHtml(config.intro) + '</p>';
html += '</div>';
if (status === "loading") {
html += '<p class="qagent-web-empty">Connecting...</p>';
host.innerHTML = html;
return;
}
if (status !== "ready") {
html += '<div class="qagent-web-disabled"><h3>Chat is unavailable</h3><p>We cannot start a chat right now. Please try again later.</p></div>';
host.innerHTML = html;
return;
}
var last = latestConversation();
if (last) {
html += '<button type="button" class="qagent-web-continue qagent-shadow" data-act="continue" data-id="' + escapeHtml(last.id) + '">';
html += '<span class="qagent-web-continue-label">Continue conversation</span>';
html += '<span class="qagent-web-continue-title">' + escapeHtml(last.title) + '</span>';
html += '<span class="qagent-web-continue-preview">' + escapeHtml(messagePreview(last)) + '</span>';
html += '</button>';
}
if (config.home_points.length) {
html += '<div class="qagent-web-points-card qagent-shadow-sm">';
html += '<div class="qagent-web-section-head"><span class="qagent-web-section-icon">' + aboutIcon() + '</span><h3>About ' + escapeHtml(config.company) + '</h3></div>';
html += '<ul>';
var p;
for (p = 0; p < config.home_points.length; p++) {
html += '<li>' + escapeHtml(config.home_points[p]) + '</li>';
}
html += '</ul></div>';
}
html += '<div class="qagent-web-start-panel">';
html += '<div class="qagent-web-section-head"><span class="qagent-web-section-icon">' + chatIcon() + '</span><h4>Conversations</h4></div>';
html += '<button type="button" class="qagent-web-primary qagent-shadow-lg" data-act="new-chat"><span>Start a new conversation</span></button>';
html += '</div>';
if (config.quick_questions.length) {
html += '<div class="qagent-web-quick"><div class="qagent-web-section-head"><span class="qagent-web-section-icon">' + questionIcon() + '</span><h4>Quick questions</h4></div><div class="qagent-web-chips">';
var q;
for (q = 0; q < config.quick_questions.length; q++) {
html += '<button type="button" class="qagent-web-chip qagent-shadow-sm" data-act="quick" data-text="' + escapeHtml(config.quick_questions[q]) + '">' + escapeHtml(config.quick_questions[q]) + '</button>';
}
html += '</div></div>';
}
html += '<div class="qagent-web-quick">' + salesCardHtml(true) + '</div>';
host.innerHTML = html;
}
function renderChat() {
if (!shell) { return; }
var thread = shell.querySelector('[data-el="thread"]');
if (!thread) { return; }
var conv = activeConversation();
if (!conv) {
thread.innerHTML = '<div class="qagent-web-empty">Send us a message and we will respond as soon as we can.</div>';
return;
}
var html = "";
var index;
for (index = 0; index < conv.messages.length; index++) {
var item = conv.messages[index];
if (item.role === "user") {
html += '<div class="qagent-web-msg is-user"><div class="qagent-web-msg-main"><div class="qagent-web-bubble qagent-shadow-sm">' + replyHtml(item.text) + '</div><span class="qagent-web-time">' + escapeHtml(timeLabel(item.time)) + '</span></div></div>';
} else {
html += '<div class="qagent-web-msg' + (item.error ? " is-error" : "") + '">' + botImage(29, "qagent-web-msg-avatar") + '<div class="qagent-web-msg-main"><div class="qagent-web-bubble qagent-shadow-sm">' + replyHtml(item.text) + '</div><span class="qagent-web-time">' + escapeHtml(timeLabel(item.time)) + '</span></div></div>';
}
}
if (sending) {
html += '<div class="qagent-web-msg">' + botImage(28, "qagent-web-msg-avatar") + '<div class="qagent-web-msg-main"><div class="qagent-web-bubble qagent-web-typing"><i></i><i></i><i></i></div></div></div>';
}
if (conv.sales && !conv.salesShown) { conv.salesShown = 1; }
if (conv.sales) {
html += salesCardHtml(true);
}
thread.innerHTML = html;
thread.scrollTop = thread.scrollHeight;
}
function renderHistory() {
if (!shell) { return; }
var host = shell.querySelector('[data-el="history"]');
if (!host) { return; }
var html = '<div class="qagent-web-hist-head qagent-relative"><h3>History</h3><button type="button" class="qagent-web-mini qagent-shadow-sm" data-act="new-chat">New conversation</button></div>';
var list = allConversations().slice();
list.sort(function(a, b) { return b.updated - a.updated; });
if (!list.length) {
html += '<div class="qagent-web-empty">No conversations yet.</div>';
host.innerHTML = html;
return;
}
var groups = [];
var seen = {};
var index;
for (index = 0; index < list.length; index++) {
var label = dayLabel(list[index].updated);
if (!seen[label]) {
seen[label] = { label: label, items: [] };
groups.push(seen[label]);
}
seen[label].items.push(list[index]);
}
var g;
for (g = 0; g < groups.length; g++) {
html += '<div class="qagent-web-hist-group"><h4>' + escapeHtml(groups[g].label) + '</h4>';
var i;
for (i = 0; i < groups[g].items.length; i++) {
var conv = groups[g].items[i];
html += '<div class="qagent-web-hist-item qagent-shadow-sm" data-act="hist-open" data-id="' + escapeHtml(conv.id) + '" role="button" tabindex="0">';
html += '<div class="qagent-web-hist-main"><strong>' + escapeHtml(conv.title) + '</strong><span>' + escapeHtml(messagePreview(conv)) + '</span></div>';
html += '<span class="qagent-web-hist-time">' + escapeHtml(timeLabel(conv.updated)) + '</span>';
html += '<button type="button" class="qagent-web-hist-del" data-act="hist-del" data-id="' + escapeHtml(conv.id) + '" aria-label="Delete conversation">&times;</button>';
html += '</div>';
}
html += '</div>';
}
host.innerHTML = html;
}
function renderAll() {
renderHome();
renderChat();
renderHistory();
}
function setView(name) {
if (!shell) { return; }
if (name !== "home" && name !== "chat" && name !== "history") { name = "home"; }
if (status !== "ready" && name !== "home") { name = "home"; }
if (isLeadOpen()) { closeLead(); }
view = name;
var tabs = shell.querySelectorAll(".qagent-web-tab");
var index;
for (index = 0; index < tabs.length; index++) {
if (tabs[index].getAttribute("data-view") === name) {
tabs[index].classList.add("is-active");
} else {
tabs[index].classList.remove("is-active");
}
}
var views = shell.querySelectorAll(".qagent-web-view");
for (index = 0; index < views.length; index++) {
if (views[index].getAttribute("data-view") === name) {
views[index].classList.add("is-active");
} else {
views[index].classList.remove("is-active");
}
}
if (name === "chat") {
renderChat();
var input = shell.querySelector(".qagent-web-input");
if (input) { input.focus(); }
} else if (name === "history") {
renderHistory();
} else {
renderHome();
}
}
function autoGrow() {
var input = shell ? shell.querySelector(".qagent-web-input") : null;
if (!input) { return; }
input.style.height = "auto";
var height = input.scrollHeight;
if (height > 120) { height = 120; }
if (height < 44) { height = 44; }
input.style.height = height + "px";
}
function voiceStatus(text) {
var n = shell ? shell.querySelector('[data-el="voice-status"]') : null;
if (n) { n.textContent = text || ''; }
}
function setVoiceControlsVisible(show) {
if (!shell) { return; }
var bar = shell.querySelector('[data-el="voice-bar"]');
var mic = shell.querySelector('[data-act="voice-dictate"]');
if (bar) { bar.style.display = show ? 'flex' : 'none'; }
if (mic) { mic.style.display = show ? 'inline-flex' : 'none'; }
if (!show) { voiceStatus('Voice disabled'); }
}
function populateVoiceNames(V) {
if (!shell || !V || !V.voicesFor) { return; }
var select = shell.querySelector('[data-el="voice-name"]');
if (!select) { return; }
var list = V.voicesFor(voice.lang) || [];
var current = V.getVoiceName ? V.getVoiceName() : '';
var html = '<option value="">Browser voice</option>';
var index;
for (index = 0; index < list.length; index++) {
html += '<option value="' + escapeHtml(list[index].name) + '">' + escapeHtml(list[index].name) + '</option>';
}
select.innerHTML = html;
select.value = current && list.some ? (list.some(function(v) { return v.name === current; }) ? current : '') : '';
}
function updateVoiceUi() {
if (!shell) { return; }
var wake = shell.querySelector('[data-act="voice-wake"]');
if (wake) {
wake.textContent = 'Wake: ' + (voice.wakeArmed ? 'On' : 'Off');
wake.title = 'Wake phrase: ' + voice.wakePhrase + ' (editable in Settings)';
wake.classList.toggle('is-on', !!voice.wakeArmed);
}
var mic = shell.querySelector('[data-act="voice-dictate"]');
if (mic) { mic.classList.toggle('is-on', !!voice.listening); }
var lang = shell.querySelector('[data-el="voice-lang"]');
if (lang) { lang.value = voice.lang || 'en-IN'; }
var buttons = shell.querySelectorAll('[data-act="voice-gender"]');
var index;
for (index = 0; index < buttons.length; index++) {
var on = buttons[index].getAttribute('data-gender') === voice.gender;
buttons[index].classList.toggle('is-on', on);
buttons[index].setAttribute('aria-pressed', on ? 'true' : 'false');
}
}
function applyVoiceConfig() {
if (status !== "ready") {
stopWakeListening();
setVoiceControlsVisible(false);
voice.ready = false;
voiceStatus("Voice unavailable");
return;
}
var v = (cfg && cfg.voice) ? cfg.voice : defaultConfig().voice;
voice.enabled = !!v.enabled;
voice.wakeEnabled = !!v.wake_enabled;
voice.wakePhrase = trim(v.wake_phrase) || 'hi';
voice.wakeGreeting = trim(v.wake_greeting) || 'Hi! How can I help you?';
voice.lang = v.default_language || 'en-IN';
voice.gender = v.gender === 'male' ? 'male' : 'female';
voice.readReplies = !!v.reply_enabled;
if (!voice.enabled) {
stopWakeListening();
setVoiceControlsVisible(false);
voice.ready = false;
return;
}
setVoiceControlsVisible(true);
ensureVoice().then(function(V) {
voice.ready = !!V;
if (!V) { voiceStatus('Voice unavailable'); return; }
if (V.setDefaultLang) { V.setDefaultLang(voice.lang); }
if (V.setDefaultGender) { V.setDefaultGender(voice.gender); }
if (V.getLang) { voice.lang = V.getLang(); }
if (V.getGender) { voice.gender = V.getGender(); }
if (V.onVoices) { V.onVoices(function() { populateVoiceNames(V); }); }
populateVoiceNames(V);
updateVoiceUi();
// Wake word disabled by default; mic button provides voice conversation.
});
}
function startWakeListening() {
if (!voice.enabled || !voice.wakeEnabled) { return; }
ensureVoice().then(function(V) {
if (!V || !V.canListen()) { voiceStatus('Wake needs Chrome/Edge + HTTPS'); return; }
if (V.isWakeOn && V.isWakeOn()) { voice.wakeArmed = true; updateVoiceUi(); return; }
voice.wakeArmed = false;
updateVoiceUi();
V.startWake({
phrase: voice.wakePhrase,
lang: voice.lang,
onStatus: function(s) {
if (s === 'listening') { voiceStatus('Wake word listening...'); }
else if (s === 'woken') { voiceStatus('Wake word heard. Listening...'); }
else { voiceStatus('Wake: ' + s); }
},
onWake: function() {
voice.wakeArmed = false;
updateVoiceUi();
openPanel({ keepWake: true });
setView('chat');
voiceStatus('Wake word heard. Greeting you...');
speakText(voice.wakeGreeting, function() { voiceRound(afterVoiceRound); });
}
});
voice.wakeArmed = true;
updateVoiceUi();
});
}
function stopWakeListening() {
ensureVoice().then(function(V) { if (V) { V.stopWake(); } });
voice.wakeArmed = false;
updateVoiceUi();
if (voice.enabled) { voiceStatus(''); }
}
function toggleWakeMode() {
voice.wakeEnabled = voice.wakeEnabled ? false : true;
if (voice.wakeEnabled) { startWakeListening(); } else { stopWakeListening(); }
updateVoiceUi();
}
function setVoiceGender(gender) {
voice.gender = gender === 'male' ? 'male' : 'female';
ensureVoice().then(function(V) { if (V) { V.setGender(voice.gender); } });
updateVoiceUi();
}
function afterVoiceRound() { /* wake word disabled */ }
function voiceRound(onDone) {
var finished = false;
var done = function() {
if (finished) { return; }
finished = true;
if (onDone) { onDone(); }
};
ensureVoice().then(function(V) {
if (voice.listening && V && V.stopListening) { V.stopListening(); return; }
if (!voice.enabled) { voiceStatus('Voice is disabled in settings'); done(); return; }
if (!V || !V.canListen()) { voiceStatus('Voice needs Chrome/Edge on HTTPS or localhost'); done(); return; }
if (voice.wakeArmed) { stopWakeListening(); }
voiceStatus('Listening...');
voice.listening = true;
updateVoiceUi();
var started = V.listen({
lang: voice.lang,
onInterim: function(text) {
var input = shell ? shell.querySelector('.qagent-web-input') : null;
if (input) { input.value = text; autoGrow(); }
},
onEnd: function(text) {
voice.listening = false;
updateVoiceUi();
var input = shell ? shell.querySelector('.qagent-web-input') : null;
if (input) { input.value = ''; autoGrow(); }
if (!text) { voiceStatus('No voice heard. Tap mic and try again.'); done(); return; }
voiceStatus('Sending...');
if (!sendMessage(text, done, { voice: true })) { done(); }
}
});
if (!started) { voice.listening = false; updateVoiceUi(); voiceStatus('Microphone could not start'); done(); }
});
}
function speakText(text, onDone) {
var finished = false;
var done = function() {
if (finished) { return; }
finished = true;
if (onDone) { onDone(); }
};
if (!voice.enabled || !voice.ready || !text) { done(); return; }
ensureVoice().then(function(V) {
if (!V) { done(); return; }
voiceStatus('Speaking...');
var guard = window.setTimeout(done, 15000);
try {
V.speak(text, {
lang: voice.lang,
gender: voice.gender,
onEnd: function() {
window.clearTimeout(guard);
voiceStatus(voice.wakeArmed ? 'Wake word listening...' : '');
done();
}
});
} catch (e) { window.clearTimeout(guard); voiceStatus('Voice unavailable'); done(); }
});
}
function speakReply(text, onDone) {
if (!voice.readReplies) { if (onDone) { onDone(); } return; }
speakText(text, onDone);
}
function sendMessage(text, onDone, opts) {
var message = trim(text);
var voiceMode = !!(opts && opts.voice);
if (!message || sending || status !== "ready") { return false; }
var conv = ensureConversation();
if (!conv.messages.length) { conv.title = titleFrom(message); }
var history = [];
var index;
for (index = 0; index < conv.messages.length; index++) {
history.push({ role: conv.messages[index].role, content: conv.messages[index].text });
}
conv.messages.push({ role: "user", text: message, time: new Date().toISOString() });
if (salesWanted(message)) { conv.sales = 1; }
conv.updated = Date.now();
saveState();
sending = true;
setView("chat");
renderHome();
renderHistory();
renderChat();
callApi("ai_frontend_bot.frontend.chat", { message: message, history: history, session: conv.id }).then(function(res) {
sending = false;
if (!res || !res.ok) {
conv.messages.push({
role: "assistant",
text: res && res.error ? res.error : "Something went wrong. Please try again.",
time: new Date().toISOString(),
error: 1
});
if (onDone) { onDone(); onDone = null; }
} else {
conv.messages.push({
role: "assistant",
text: res.reply,
time: res.time || new Date().toISOString()
});
if (voiceMode) { speakReply(res.reply, onDone); } else if (onDone) { onDone(); onDone = null; }
}
conv.updated = Date.now();
saveState();
renderHome();
renderHistory();
renderChat();
}, function() {
sending = false;
conv.messages.push({
role: "assistant",
text: "Something went wrong. Please try again.",
time: new Date().toISOString(),
error: 1
});
if (onDone) { onDone(); onDone = null; }
conv.updated = Date.now();
saveState();
renderHome();
renderHistory();
renderChat();
});
return true;
}
function submitComposer() {
var input = shell ? shell.querySelector(".qagent-web-input") : null;
if (!input) { return; }
var text = input.value;
input.value = "";
autoGrow();
sendMessage(text);
}
function onInputKey(ev) {
if (ev.key === "Enter" && !ev.shiftKey) {
ev.preventDefault();
submitComposer();
}
}
function actNode(node) {
while (node && node !== shell) {
if (node.getAttribute && node.getAttribute("data-act")) { return node; }
node = node.parentNode;
}
return null;
}
function onShellClick(ev) {
var node = actNode(ev.target);
if (!node) { return; }
var act = node.getAttribute("data-act");
if (!act) { return; }
ev.preventDefault();
if (act === "close") { closePanel(); return; }
if (act === "voice-dictate") { voiceRound(afterVoiceRound); return; }
if (act === "voice-wake") { toggleWakeMode(); return; }
if (act === "voice-gender") { setVoiceGender(node.getAttribute("data-gender")); return; }
if (act === "tab") { setView(node.getAttribute("data-view")); return; }
if (act === "send") { submitComposer(); return; }
if (act === "new-chat") {
newConversation();
setView("chat");
renderHome();
renderHistory();
return;
}
if (act === "continue") {
var continueId = node.getAttribute("data-id");
if (continueId && findConversation(continueId)) {
state.active = continueId;
saveState();
setView("chat");
}
return;
}
if (act === "quick") { sendMessage(node.getAttribute("data-text")); return; }
if (act === "sales") { openLead(node.getAttribute("data-topic") || "Contact sales"); return; }
if (act === "hist-open") {
var openId = node.getAttribute("data-id");
if (openId && findConversation(openId)) {
state.active = openId;
saveState();
setView("chat");
}
return;
}
if (act === "hist-del") {
var deleteId = node.getAttribute("data-id");
var list = allConversations();
var index;
for (index = 0; index < list.length; index++) {
if (list[index].id === deleteId) {
list.splice(index, 1);
break;
}
}
if (state.active === deleteId) { state.active = ""; }
saveState();
renderHome();
renderHistory();
renderChat();
return;
}
if (act === "lead-close") { closeLead(); return; }
if (act === "lead-submit") { submitLead(); return; }
}
function isLeadOpen() {
if (!shell) { return false; }
var lead = shell.querySelector('[data-el="lead"]');
return !!(lead && lead.classList.contains("is-open"));
}
function onShellKey(ev) {
if (ev.key !== "Enter" && ev.key !== " ") { return; }
var node = actNode(ev.target);
if (!node) { return; }
var tag = String(node.tagName || "").toLowerCase();
if (tag === "button" || tag === "input" || tag === "textarea") { return; }
ev.preventDefault();
node.click();
}
function renderLead(topic) {
if (!shell) { return; }
var lead = shell.querySelector('[data-el="lead"]');
if (!lead) { return; }
lead.innerHTML =
'<div class="qagent-web-lead-card">' +
'<h4>' + escapeHtml(topic) + '</h4>' +
'<p>' + escapeHtml(cfg.sales_message) + '</p>' +
'<label class="qagent-web-field"><span>Name</span><input type="text" name="full_name" autocomplete="name" maxlength="120"></label>' +
'<label class="qagent-web-field"><span>Email</span><input type="email" name="email" autocomplete="email" maxlength="140"></label>' +
'<label class="qagent-web-field"><span>Phone / WhatsApp</span><input type="tel" name="phone" autocomplete="tel" maxlength="40"></label>' +
'<label class="qagent-web-field"><span>Topic</span><input type="text" name="topic" maxlength="120" value="' + escapeHtml(topic) + '"></label>' +
'<label class="qagent-web-field"><span>Message (optional)</span><textarea name="message" maxlength="2000"></textarea></label>' +
'<div class="qagent-web-lead-note" data-el="lead-note"></div>' +
'<div class="qagent-web-lead-actions"><button type="button" class="qagent-web-lead-cancel" data-act="lead-close">Cancel</button><button type="button" class="qagent-web-lead-submit" data-act="lead-submit">Send request</button></div>' +
'</div>';
lead.classList.add("is-open");
var nameInput = lead.querySelector('[name="full_name"]');
if (nameInput) { nameInput.focus(); }
}
function openLead(topic) {
if (status !== "ready") { return; }
renderLead(topic);
}
function closeLead() {
if (!shell) { return; }
var lead = shell.querySelector('[data-el="lead"]');
if (!lead) { return; }
lead.classList.remove("is-open");
lead.innerHTML = "";
}
function leadNote(message, isError) {
if (!shell) { return; }
var note = shell.querySelector('[data-el="lead-note"]');
if (!note) { return; }
note.textContent = message;
if (isError) {
note.classList.add("is-error");
} else {
note.classList.remove("is-error");
}
}
function submitLead() {
if (!shell || submitting) { return; }
var lead = shell.querySelector('[data-el="lead"]');
if (!lead) { return; }
var nameInput = lead.querySelector('[name="full_name"]');
var emailInput = lead.querySelector('[name="email"]');
var phoneInput = lead.querySelector('[name="phone"]');
var topicInput = lead.querySelector('[name="topic"]');
var messageInput = lead.querySelector('[name="message"]');
var fullName = nameInput ? trim(nameInput.value) : "";
var email = emailInput ? trim(emailInput.value) : "";
var phone = phoneInput ? trim(phoneInput.value) : "";
var topic = topicInput ? trim(topicInput.value) : "Contact sales";
var message = messageInput ? trim(messageInput.value) : "";
if (fullName.length < 2) {
leadNote("Please enter your name.", true);
if (nameInput) { nameInput.focus(); }
return;
}
if (!email && !phone) {
leadNote("Please add an email or phone number.", true);
if (emailInput) { emailInput.focus(); }
return;
}
if (email && email.indexOf("@") < 1) {
leadNote("Please enter a valid email address.", true);
if (emailInput) { emailInput.focus(); }
return;
}
leadNote("Sending...", false);
submitting = true;
var button = lead.querySelector('[data-act="lead-submit"]');
if (button) { button.disabled = true; }
var conv = activeConversation();
var session = conv ? conv.id : "";
callApi("ai_frontend_bot.frontend.lead", {
full_name: fullName,
email: email,
phone: phone,
topic: topic || "Contact sales",
message: message,
session: session
}).then(function(res) {
submitting = false;
if (!res || !res.ok) {
if (button) { button.disabled = false; }
leadNote(res && res.error ? res.error : "Could not send your request. Please try again.", true);
return;
}
var text = res.message || "Thanks for getting in touch! A member of our sales team will reach out shortly.";
var extra = res.whatsapp ? "Your request has also been sent to our sales team on WhatsApp." : "";
lead.innerHTML =
'<div class="qagent-web-lead-card">' +
'<h4>Request sent</h4>' +
'<p>' + escapeHtml(text) + '</p>' +
(extra ? '<p>' + escapeHtml(extra) + '</p>' : "") +
'<div class="qagent-web-lead-actions"><button type="button" class="qagent-web-lead-submit" data-act="lead-close">Done</button></div>' +
'</div>';
lead.classList.add("is-open");
}, function() {
submitting = false;
if (button) { button.disabled = false; }
leadNote("Network error. Please try again.", true);
});
}
function buildIntro() {
if (intro || !document.body) { return; }
intro = document.createElement("div");
intro.id = "qagent-web-intro";
intro.className = "qagent-web-intro";
intro.setAttribute("role", "status");
intro.setAttribute("aria-live", "polite");
intro.innerHTML =
'<button type="button" class="qagent-web-intro-open">' +
'<span class="qagent-web-intro-icon" aria-hidden="true">\uD83D\uDC4B</span>' +
'<span class="qagent-web-intro-copy">' +
'<strong class="qagent-web-intro-title">' + escapeHtml(INTRO_TITLE) + '</strong>' +
'<span class="qagent-web-intro-message">' + escapeHtml(INTRO_MESSAGE) + '</span>' +
'</span>' +
'</button>' +
'<button type="button" class="qagent-web-intro-close" aria-label="Dismiss">&times;</button>';
document.body.appendChild(intro);
var openButton = intro.querySelector(".qagent-web-intro-open");
var closeButton = intro.querySelector(".qagent-web-intro-close");
openButton.addEventListener("click", function() {
hideIntro();
openPanel();
});
closeButton.addEventListener("click", function() {
introShown = true;
hideIntro();
});
}
function hideIntro() {
if (!intro) { return; }
intro.classList.remove("is-visible");
if (introShowTimer) { window.clearTimeout(introShowTimer); introShowTimer = null; }
if (introHideTimer) { window.clearTimeout(introHideTimer); introHideTimer = null; }
}
function showIntro() {
if (!intro || introShown || isOpen()) { return; }
introShown = true;
intro.classList.add("is-visible");
introHideTimer = window.setTimeout(hideIntro, INTRO_VISIBLE);
}
function scheduleIntro() {
if (introShowTimer) { window.clearTimeout(introShowTimer); }
introShowTimer = window.setTimeout(showIntro, INTRO_DELAY);
}
function isOpen() {
return !!(shell && shell.classList.contains("is-open"));
}
function openPanel(opts) {
if (!shell) { return; }
hideIntro();
if (!(opts && opts.keepWake) && voice.wakeArmed) { stopWakeListening(); }
shell.classList.add("is-open");
if (fab) { fab.style.display = "none"; }
setView("home");
}
function closePanel() {
if (!shell) { return; }
shell.classList.remove("is-open");
closeLead();
if (fab) { fab.style.display = "flex"; }
/* wake word disabled */
}
function togglePanel() {
if (isOpen()) { closePanel(); } else { openPanel(); }
}
function onGlobalKey(ev) {
var key = ev.key || "";
if (ev.altKey && (key === "q" || key === "Q" || ev.code === "KeyQ")) {
ev.preventDefault();
togglePanel();
return;
}
if (key === "Escape" && isOpen()) {
if (isLeadOpen()) { closeLead(); } else { closePanel(); }
}
}
function loadConfig() {
callApi("ai_frontend_bot.frontend.config", {}).then(function(res) {
if (res && res.ok) {
status = res.enabled ? "ready" : "disabled";
cfg = normalizeConfig(res.config);
} else {
status = "disabled";
cfg = normalizeConfig(null);
}
logoUrl = cfg.logo || BOT_URL;
applyBrand();
applyVoiceConfig();
renderAll();
}, function() {
status = "disabled";
cfg = normalizeConfig(null);
logoUrl = cfg.logo || BOT_URL;
applyBrand();
applyVoiceConfig();
renderAll();
});
}
function boot() {
if (!document.body) { window.addEventListener("load", boot); return; }
loadState();
cfg = defaultConfig();
ensureCss();
buildFab();
buildShell();
buildIntro();
applyBrand();
renderAll();
document.addEventListener("keydown", onGlobalKey);
document.addEventListener("visibilitychange", onVisibilityChange);
document.addEventListener('pointerdown', function once() {
  document.removeEventListener('pointerdown', once, true);
  /* wake word disabled */
}, true);
loadConfig();
scheduleIntro();
scheduleDailyReset();
}
if (document.readyState === "loading") { document.addEventListener("DOMContentLoaded", boot); } else { boot(); }
})();
