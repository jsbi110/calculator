const UNLOCK_TARGET = -5.1947;
const EXCLUDED_RESULT = -5.1947;

const SEARCH_ENGINES = {
  Google: "https://www.google.com/search?q=",
  DuckDuckGo: "https://duckduckgo.com/?q=",
  Bing: "https://www.bing.com/search?q=",
  Naver: "https://search.naver.com/search.naver?query=",
};

const AD_DOMAINS = [
  "doubleclick.net",
  "googlesyndication.com",
  "googleadservices.com",
  "adservice.google.com",
  "googletagmanager.com",
  "googletagservices.com",
  "pagead2.googlesyndication.com",
  "adnxs.com",
  "criteo.com",
  "taboola.com",
  "outbrain.com",
  "zedo.com",
  "pubmatic.com",
  "rubiconproject.com",
  "openx.net",
  "scorecardresearch.com",
  "quantserve.com",
  "popads.net",
  "propellerads.com",
  "adroll.com",
  "hotjar.com",
  "mixpanel.com",
];

const AD_PATTERNS = [
  "/pagead/",
  "/ads/",
  "/adserver",
  "/adv/",
  "/banner",
  "/sponsor",
  "/tracking",
];

const STORAGE_KEYS = {
  settings: "calc_gate_settings_v1",
  calcHistory: "calc_gate_calc_history_v1",
  webHistory: "calc_gate_web_history_v1",
  passwords: "calc_gate_passwords_v1",
};

let state = {
  settings: {
    openMode: "iframe", // "iframe" | "webview" | "browser"
    engine: "Google",
    theme: "dark",
    adblock: true,
    pwSave: true,
    devtools: true,
    background: true,
  },
  calcHistory: [],
  webHistory: [],
  passwords: {},
  blockedCount: 0,
  tabs: [],
  activeTabId: null,
  pendingCredential: null,
};

function loadJson(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : fallback;
  } catch {
    return fallback;
  }
}

function saveJson(key, val) {
  try {
    localStorage.setItem(key, JSON.stringify(val));
  } catch {}
}

function applyTheme(theme) {
  document.documentElement.setAttribute("data-theme", theme === "light" ? "light" : "dark");
}

function safeEval(expr) {
  const cleaned = expr.trim().replace(/×/g, "*").replace(/÷/g, "/");
  if (!cleaned) throw new Error("빈 수식");
  if (!/^[0-9+\-*/().%\s]+$/.test(cleaned)) {
    throw new Error("허용되지 않은 문자");
  }
  const fn = new Function(`"use strict"; return (${cleaned});`);
  const res = Number(fn());
  if (!Number.isFinite(res)) throw new Error("유효하지 않은 결과");
  return res;
}

function formatNumber(num) {
  return Number(num.toPrecision(12)).toString();
}

function recordCalcHistory(expr, resultNum) {
  if (Math.abs(resultNum - EXCLUDED_RESULT) < 1e-9) return;
  const now = new Date().toLocaleString("ko-KR", { hour12: false });
  state.calcHistory.push({ expr, result: formatNumber(resultNum), time: now });
  state.calcHistory = state.calcHistory.slice(-500);
  saveJson(STORAGE_KEYS.calcHistory, state.calcHistory);
  renderCalcHistory();
}

function renderCalcHistory() {
  const ul = document.getElementById("calc-history-list");
  if (!ul) return;
  ul.innerHTML = "";
  [...state.calcHistory].reverse().forEach((item) => {
    const li = document.createElement("li");
    li.textContent = `[${item.time}] ${item.expr} = ${item.result}`;
    li.addEventListener("click", () => {
      const disp = document.getElementById("calc-display");
      if (disp) disp.value = item.result;
    });
    ul.appendChild(li);
  });
}

function switchScreen(screenId) {
  document.querySelectorAll(".screen").forEach((s) => s.classList.remove("active"));
  const target = document.getElementById(screenId);
  if (target) target.classList.add("active");
}

function handleCalcEvaluate() {
  const display = document.getElementById("calc-display");
  if (!display) return;
  const rawExpr = display.value;
  try {
    const res = safeEval(rawExpr);
    if (Math.abs(res - UNLOCK_TARGET) < 1e-9) {
      display.value = "";
      switchScreen("browser-screen");
      if (state.tabs.length === 0) {
        createTab("https://www.google.com", { autoNavigate: false });
      }
      return;
    }
    const formatted = formatNumber(res);
    display.value = formatted;
    recordCalcHistory(rawExpr, res);
  } catch (err) {
    alert(`계산 오류: ${err.message}`);
  }
}

function isAdUrl(urlStr) {
  if (!state.settings.adblock || !urlStr) return false;
  const lower = urlStr.toLowerCase();
  try {
    const u = new URL(lower);
    const host = u.hostname;
    if (AD_DOMAINS.some((d) => host === d || host.endsWith("." + d))) {
      state.blockedCount += 1;
      return true;
    }
  } catch {}
  if (AD_PATTERNS.some((p) => lower.includes(p))) {
    state.blockedCount += 1;
    return true;
  }
  return false;
}

function buildTargetUrl(input) {
  const trimmed = (input || "").trim();
  if (!trimmed) return "";
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  if (/^[a-z0-9.-]+\.[a-z]{2,}(\/.*)?$/i.test(trimmed) && !trimmed.includes(" ")) {
    return "https://" + trimmed;
  }
  const base = SEARCH_ENGINES[state.settings.engine] || SEARCH_ENGINES.Google;
  return base + encodeURIComponent(trimmed);
}

function recordWebHistory(url, title) {
  if (!url || url.startsWith("about:") || url.startsWith("data:")) return;
  const now = new Date().toLocaleString("ko-KR", { hour12: false });
  const last = state.webHistory[state.webHistory.length - 1];
  if (last && last.url === url) {
    last.title = title || url;
    last.time = now;
  } else {
    state.webHistory.push({ url, title: title || url, time: now });
  }
  state.webHistory = state.webHistory.slice(-1000);
  saveJson(STORAGE_KEYS.webHistory, state.webHistory);
}

async function openInCapacitorBrowser(url) {
  const Browser = window.Capacitor?.Plugins?.Browser;
  if (Browser && typeof Browser.open === "function") {
    try {
      await Browser.open({ url });
      return true;
    } catch {}
  }
  return false;
}

function injectHelpersIntoFrame(iframe) {
  try {
    const doc = iframe.contentDocument;
    if (!doc || !doc.head) return;

    if (state.settings.devtools && !doc.getElementById("eruda-script")) {
      const s = doc.createElement("script");
      s.id = "eruda-script";
      s.src = "https://cdn.jsdelivr.net/npm/eruda";
      s.onload = () => {
        try {
          iframe.contentWindow.eruda?.init();
        } catch {}
      };
      doc.head.appendChild(s);
    }

    if (state.settings.pwSave && !doc.getElementById("pw-hook-script")) {
      const hook = doc.createElement("script");
      hook.id = "pw-hook-script";
      hook.textContent = `
        (function() {
          const host = location.hostname;
          const saved = window.parent.__getSavedCred?.(host);
          if (saved) {
            const pw = document.querySelector('input[type="password"]');
            const usr = document.querySelector('input[type="text"], input[type="email"], input[type="tel"]');
            if (usr && !usr.value && saved.username) usr.value = saved.username;
            if (pw && !pw.value && saved.password) pw.value = saved.password;
          }
          document.addEventListener('submit', function(e) {
            const form = e.target || document;
            const pw = form.querySelector('input[type="password"]');
            const usr = form.querySelector('input[type="text"], input[type="email"], input[type="tel"]');
            if (pw && pw.value) {
              window.parent.__onCredCaptured?.({
                host: location.hostname,
                username: usr ? usr.value.trim() : '',
                password: pw.value
              });
            }
          }, true);
        })();
      `;
      doc.head.appendChild(hook);
    }
  } catch {}
}

window.__getSavedCred = function (host) {
  return state.passwords[(host || "").toLowerCase()] || null;
};

window.__onCredCaptured = function (cred) {
  if (!state.settings.pwSave || !cred || !cred.host || !cred.password) return;
  const host = cred.host.toLowerCase();
  const existing = state.passwords[host];
  if (existing && existing.username === cred.username && existing.password === cred.password) {
    return;
  }
  state.pendingCredential = { host, username: cred.username || "", password: cred.password };
  const promptText = document.getElementById("pw-prompt-text");
  const promptBar = document.getElementById("pw-prompt-bar");
  if (promptText) {
    promptText.textContent = `[${host}] ${cred.username ? `(${cred.username}) ` : ""}비밀번호를 저장하시겠습니까?`;
  }
  if (promptBar) promptBar.classList.remove("hidden");
};

function createTab(initialUrl = "https://www.google.com", options = { autoNavigate: true }) {
  const id = "tab_" + Date.now() + "_" + Math.random().toString(36).slice(2, 6);
  const iframe = document.createElement("iframe");
  iframe.className = "tab-frame";
  iframe.id = id;
  iframe.setAttribute("sandbox", "allow-forms allow-modals allow-popups allow-scripts allow-same-origin");

  iframe.addEventListener("load", () => {
    injectHelpersIntoFrame(iframe);
    let title = initialUrl;
    try {
      title = iframe.contentDocument?.title || initialUrl;
    } catch {}
    const tabObj = state.tabs.find((t) => t.id === id);
    if (tabObj) {
      tabObj.title = title;
      recordWebHistory(tabObj.url, title);
    }
    if (state.activeTabId === id) {
      const addr = document.getElementById("address-bar");
      if (addr) addr.value = tabObj?.url || "";
    }
    renderTabs();
  });

  const viewport = document.getElementById("viewport-container");
  if (viewport) viewport.appendChild(iframe);
  const tabObj = { id, url: initialUrl, title: "새 탭", iframe };
  state.tabs.push(tabObj);
  setActiveTab(id);

  if (options && options.autoNavigate !== false) {
    navigateTab(tabObj, initialUrl);
  } else {
    tabObj.url = initialUrl;
    const addr = document.getElementById("address-bar");
    if (addr) addr.value = initialUrl;
    renderTabs();
  }
}

function setActiveTab(id) {
  state.activeTabId = id;
  state.tabs.forEach((t) => {
    const isAct = t.id === id;
    t.iframe.classList.toggle("active", isAct);
    if (isAct) {
      const addr = document.getElementById("address-bar");
      if (addr) addr.value = t.url;
    }
  });
  renderTabs();
}

function closeTab(id) {
  if (state.tabs.length <= 1) return;
  const idx = state.tabs.findIndex((t) => t.id === id);
  if (idx === -1) return;
  const [removed] = state.tabs.splice(idx, 1);
  removed.iframe.remove();
  if (state.activeTabId === id) {
    const next = state.tabs[Math.max(0, idx - 1)];
    setActiveTab(next.id);
  } else {
    renderTabs();
  }
}

function renderTabs() {
  const bar = document.getElementById("tab-bar");
  if (!bar) return;
  bar.innerHTML = "";
  state.tabs.forEach((t) => {
    const div = document.createElement("div");
    div.className = "tab-item" + (t.id === state.activeTabId ? " active" : "");
    div.addEventListener("click", () => setActiveTab(t.id));

    const label = document.createElement("span");
    label.textContent = (t.title || "새 탭").slice(0, 16);

    const closeBtn = document.createElement("button");
    closeBtn.type = "button";
    closeBtn.className = "tab-close";
    closeBtn.textContent = "×";
    closeBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      closeTab(t.id);
    });

    div.appendChild(label);
    div.appendChild(closeBtn);
    bar.appendChild(div);
  });
}

async function navigateTab(tabObj, rawInput) {
  if (!tabObj) return;
  const target = buildTargetUrl(rawInput);
  if (!target) return;
  if (isAdUrl(target)) {
    alert("광고/트래커 URL이 차단되었습니다.");
    return;
  }
  tabObj.url = target;
  tabObj.title = target;
  const addr = document.getElementById("address-bar");
  if (addr) addr.value = target;
  recordWebHistory(target, target);
  renderTabs();

  const mode = state.settings.openMode || "iframe";

  if (mode === "webview") {
    // 2. 앱 전체 화면 이동 (메인 웹뷰)
    window.location.href = target;
    return;
  }

  if (mode === "browser") {
    // 3. 인앱 브라우저 창 (Capacitor Browser)
    const opened = await openInCapacitorBrowser(target);
    if (!opened) {
      window.open(target, "_blank");
    }
    return;
  }

  // 1. 기본값: 앱 내부 탭 (iframe)
  tabObj.iframe.src = target;
}

function getActiveTab() {
  return state.tabs.find((t) => t.id === state.activeTabId) || null;
}

async function viewPageSource() {
  const tab = getActiveTab();
  if (!tab) return;
  try {
    const res = await fetch(tab.url);
    const htmlText = await res.text();
    const escaped = htmlText
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;");
    const srcDoc = `<!DOCTYPE html><html><body style="background:#0f1117;color:#e2e8f0;font-family:monospace;padding:12px;white-space:pre-wrap;">${escaped}</body></html>`;
    tab.iframe.srcdoc = srcDoc;
    tab.title = "소스 보기";
    renderTabs();
  } catch {
    alert("크로스오리진 제한으로 직접 소스 fetch가 막힌 사이트입니다. DevTools(Elements)에서 소스를 확인하세요.");
  }
}

function openMobileDevTools() {
  const tab = getActiveTab();
  if (!tab) return;
  try {
    const win = tab.iframe.contentWindow;
    if (win && win.eruda) {
      win.eruda.init();
      win.eruda.show();
      return;
    }
  } catch {}
  injectHelpersIntoFrame(tab.iframe);
  setTimeout(() => {
    try {
      tab.iframe.contentWindow?.eruda?.show();
    } catch {
      alert("현재 페이지에서 DevTools 오버레이를 열 수 없습니다.");
    }
  }, 500);
}

function renderWebHistory(filterText = "") {
  const ul = document.getElementById("web-history-list");
  if (!ul) return;
  ul.innerHTML = "";
  const q = filterText.trim().toLowerCase();
  [...state.webHistory]
    .reverse()
    .filter((item) => !q || item.title.toLowerCase().includes(q) || item.url.toLowerCase().includes(q))
    .forEach((item) => {
      const li = document.createElement("li");
      li.textContent = `[${item.time}] ${item.title} — ${item.url}`;
      li.addEventListener("click", () => {
        const modal = document.getElementById("history-modal");
        if (modal) modal.classList.add("hidden");
        createTab(item.url, { autoNavigate: true });
      });
      ul.appendChild(li);
    });
}

let __eventsBound = false;

function initEvents() {
  if (__eventsBound) return;
  __eventsBound = true;

  document.addEventListener("click", (e) => {
    const valBtn = e.target.closest("[data-val]");
    if (valBtn) {
      const d = document.getElementById("calc-display");
      if (d) d.value = (d.value || "") + valBtn.dataset.val;
      return;
    }

    if (e.target.closest("#btn-clear")) {
      const d = document.getElementById("calc-display");
      if (d) d.value = "";
      return;
    }

    if (e.target.closest("#btn-backspace")) {
      const d = document.getElementById("calc-display");
      if (d) d.value = (d.value || "").slice(0, -1);
      return;
    }

    if (e.target.closest("#btn-eval")) {
      handleCalcEvaluate();
      return;
    }

    if (e.target.closest("#btn-clear-calc-hist")) {
      state.calcHistory = [];
      saveJson(STORAGE_KEYS.calcHistory, []);
      renderCalcHistory();
      return;
    }

    if (e.target.closest("#btn-lock-calc")) {
      switchScreen("calc-gate");
      return;
    }

    if (e.target.closest("#btn-new-tab")) {
      createTab("https://www.google.com", { autoNavigate: false });
      return;
    }

    if (e.target.closest("#btn-go")) {
      const addr = document.getElementById("address-bar");
      navigateTab(getActiveTab(), addr ? addr.value : "");
      return;
    }

    if (e.target.closest("#btn-home")) {
      navigateTab(getActiveTab(), "https://www.google.com");
      return;
    }

    if (e.target.closest("#btn-reload")) {
      const t = getActiveTab();
      if (t) navigateTab(t, t.url);
      return;
    }

    if (e.target.closest("#btn-back")) {
      try {
        getActiveTab()?.iframe.contentWindow?.history.back();
      } catch {}
      return;
    }

    if (e.target.closest("#btn-forward")) {
      try {
        getActiveTab()?.iframe.contentWindow?.history.forward();
      } catch {}
      return;
    }

    if (e.target.closest("#btn-source")) {
      viewPageSource();
      return;
    }

    if (e.target.closest("#btn-devtools")) {
      openMobileDevTools();
      return;
    }

    if (e.target.closest("#btn-pw-save")) {
      if (state.pendingCredential) {
        state.passwords[state.pendingCredential.host] = {
          username: state.pendingCredential.username,
          password: state.pendingCredential.password,
        };
        saveJson(STORAGE_KEYS.passwords, state.passwords);
        state.pendingCredential = null;
      }
      const bar = document.getElementById("pw-prompt-bar");
      if (bar) bar.classList.add("hidden");
      return;
    }

    if (e.target.closest("#btn-pw-dismiss")) {
      state.pendingCredential = null;
      const bar = document.getElementById("pw-prompt-bar");
      if (bar) bar.classList.add("hidden");
      return;
    }

    if (e.target.closest("#btn-history")) {
      renderWebHistory("");
      const modal = document.getElementById("history-modal");
      if (modal) modal.classList.remove("hidden");
      return;
    }

    if (e.target.closest("#btn-close-history")) {
      const modal = document.getElementById("history-modal");
      if (modal) modal.classList.add("hidden");
      return;
    }

    if (e.target.closest("#btn-clear-history")) {
      state.webHistory = [];
      saveJson(STORAGE_KEYS.webHistory, []);
      renderWebHistory("");
      return;
    }

    if (e.target.closest("#btn-settings")) {
      const setOpenMode = document.getElementById("set-open-mode");
      const setEngine = document.getElementById("set-engine");
      const setTheme = document.getElementById("set-theme");
      const setAdblock = document.getElementById("set-adblock");
      const setPwsave = document.getElementById("set-pwsave");
      const setDevtools = document.getElementById("set-devtools");
      const setBg = document.getElementById("set-bg");
      const pwCount = document.getElementById("pw-count");
      const adStats = document.getElementById("adblock-stats");
      const modal = document.getElementById("settings-modal");

      if (setOpenMode) setOpenMode.value = state.settings.openMode || "iframe";
      if (setEngine) setEngine.value = state.settings.engine;
      if (setTheme) setTheme.value = state.settings.theme;
      if (setAdblock) setAdblock.value = String(state.settings.adblock);
      if (setPwsave) setPwsave.value = String(state.settings.pwSave);
      if (setDevtools) setDevtools.value = String(state.settings.devtools);
      if (setBg) setBg.value = String(state.settings.background);
      if (pwCount) pwCount.textContent = String(Object.keys(state.passwords).length);
      if (adStats) adStats.textContent = `차단된 요청: ${state.blockedCount}건`;
      if (modal) modal.classList.remove("hidden");
      return;
    }

    if (e.target.closest("#btn-close-settings")) {
      const modal = document.getElementById("settings-modal");
      if (modal) modal.classList.add("hidden");
      return;
    }

    if (e.target.closest("#btn-clear-passwords")) {
      state.passwords = {};
      saveJson(STORAGE_KEYS.passwords, {});
      const pwCount = document.getElementById("pw-count");
      if (pwCount) pwCount.textContent = "0";
      return;
    }

    if (e.target.closest("#btn-save-settings")) {
      const setOpenMode = document.getElementById("set-open-mode");
      const setEngine = document.getElementById("set-engine");
      const setTheme = document.getElementById("set-theme");
      const setAdblock = document.getElementById("set-adblock");
      const setPwsave = document.getElementById("set-pwsave");
      const setDevtools = document.getElementById("set-devtools");
      const setBg = document.getElementById("set-bg");
      const modal = document.getElementById("settings-modal");

      state.settings = {
        openMode: setOpenMode ? setOpenMode.value : (state.settings.openMode || "iframe"),
        engine: setEngine ? setEngine.value : state.settings.engine,
        theme: setTheme ? setTheme.value : state.settings.theme,
        adblock: setAdblock ? setAdblock.value === "true" : state.settings.adblock,
        pwSave: setPwsave ? setPwsave.value === "true" : state.settings.pwSave,
        devtools: setDevtools ? setDevtools.value === "true" : state.settings.devtools,
        background: setBg ? setBg.value === "true" : state.settings.background,
      };
      saveJson(STORAGE_KEYS.settings, state.settings);
      applyTheme(state.settings.theme);
      if (modal) modal.classList.add("hidden");
    }
  });

  document.addEventListener("keydown", (e) => {
    if (e.key !== "Enter") return;
    if (e.target && e.target.id === "calc-display") {
      handleCalcEvaluate();
    } else if (e.target && e.target.id === "address-bar") {
      navigateTab(getActiveTab(), e.target.value);
    }
  });

  document.addEventListener("input", (e) => {
    if (e.target && e.target.id === "history-search") {
      renderWebHistory(e.target.value);
    }
  });
}

let __calcAppInitialized = false;

function bootCalculatorApp() {
  if (__calcAppInitialized) return;
  __calcAppInitialized = true;

  try {
    state.settings = { ...state.settings, ...loadJson(STORAGE_KEYS.settings, {}) };
  } catch {}
  try {
    state.calcHistory = loadJson(STORAGE_KEYS.calcHistory, []);
  } catch {}
  try {
    state.webHistory = loadJson(STORAGE_KEYS.webHistory, []);
  } catch {}
  try {
    state.passwords = loadJson(STORAGE_KEYS.passwords, {});
  } catch {}
  try {
    applyTheme(state.settings.theme);
  } catch {}
  try {
    renderCalcHistory();
  } catch {}
  try {
    initEvents();
  } catch (err) {
    alert("초기화 오류: " + err.message);
  }
}

document.addEventListener("DOMContentLoaded", bootCalculatorApp);
window.addEventListener("load", bootCalculatorApp);
if (document.readyState === "interactive" || document.readyState === "complete") {
  bootCalculatorApp();
}
