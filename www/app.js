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
  ul.innerHTML = "";
  [...state.calcHistory].reverse().forEach((item) => {
    const li = document.createElement("li");
    li.textContent = `[${item.time}] ${item.expr} = ${item.result}`;
    li.addEventListener("click", () => {
      document.getElementById("calc-display").value = item.result;
    });
    ul.appendChild(li);
  });
}

function switchScreen(screenId) {
  document.querySelectorAll(".screen").forEach((s) => s.classList.remove("active"));
  document.getElementById(screenId).classList.add("active");
}

function handleCalcEvaluate() {
  const display = document.getElementById("calc-display");
  try {
    const res = safeEval(display.value);
    if (Math.abs(res - UNLOCK_TARGET) < 1e-9) {
      display.value = "";
      switchScreen("browser-screen");
      if (state.tabs.length === 0) {
        createTab("https://www.google.com", { openExternal: false });
      }
      return;
    }
    display.value = formatNumber(res);
    recordCalcHistory(display.value, res);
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
  document.getElementById("pw-prompt-text").textContent =
    `[${host}] ${cred.username ? `(${cred.username}) ` : ""}비밀번호를 저장하시겠습니까?`;
  document.getElementById("pw-prompt-bar").classList.remove("hidden");
};

function createTab(initialUrl = "https://www.google.com", options = { openExternal: true }) {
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
      document.getElementById("address-bar").value = tabObj?.url || "";
    }
    renderTabs();
  });

  document.getElementById("viewport-container").appendChild(iframe);
  const tabObj = { id, url: initialUrl, title: "새 탭", iframe };
  state.tabs.push(tabObj);
  setActiveTab(id);
  if (options.openExternal !== false) {
    navigateTab(tabObj, initialUrl);
  } else {
    tabObj.url = initialUrl;
    document.getElementById("address-bar").value = initialUrl;
    renderTabs();
  }
}

function setActiveTab(id) {
  state.activeTabId = id;
  state.tabs.forEach((t) => {
    const isAct = t.id === id;
    t.iframe.classList.toggle("active", isAct);
    if (isAct) {
      document.getElementById("address-bar").value = t.url;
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
  bar.innerHTML = "";
  state.tabs.forEach((t) => {
    const div = document.createElement("div");
    div.className = "tab-item" + (t.id === state.activeTabId ? " active" : "");
    div.addEventListener("click", () => setActiveTab(t.id));

    const label = document.createElement("span");
    label.textContent = (t.title || "새 탭").slice(0, 16);

    const closeBtn = document.createElement("button");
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
  document.getElementById("address-bar").value = target;
  recordWebHistory(target, target);
  renderTabs();

  const openedInNativeBrowser = await openInCapacitorBrowser(target);
  if (!openedInNativeBrowser) {
    tabObj.iframe.src = target;
  }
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
  ul.innerHTML = "";
  const q = filterText.trim().toLowerCase();
  [...state.webHistory]
    .reverse()
    .filter((item) => !q || item.title.toLowerCase().includes(q) || item.url.toLowerCase().includes(q))
    .forEach((item) => {
      const li = document.createElement("li");
      li.textContent = `[${item.time}] ${item.title} — ${item.url}`;
      li.addEventListener("click", () => {
        document.getElementById("history-modal").classList.add("hidden");
        createTab(item.url);
      });
      ul.appendChild(li);
    });
}

function initEvents() {
  document.querySelectorAll("[data-val]").forEach((btn) => {
    btn.addEventListener("click", () => {
      document.getElementById("calc-display").value += btn.dataset.val;
    });
  });
  document.getElementById("btn-clear").addEventListener("click", () => {
    document.getElementById("calc-display").value = "";
  });
  document.getElementById("btn-backspace").addEventListener("click", () => {
    const d = document.getElementById("calc-display");
    d.value = d.value.slice(0, -1);
  });
  document.getElementById("btn-eval").addEventListener("click", handleCalcEvaluate);
  document.getElementById("calc-display").addEventListener("keydown", (e) => {
    if (e.key === "Enter") handleCalcEvaluate();
  });
  document.getElementById("btn-clear-calc-hist").addEventListener("click", () => {
    state.calcHistory = [];
    saveJson(STORAGE_KEYS.calcHistory, []);
    renderCalcHistory();
  });

  document.getElementById("btn-lock-calc").addEventListener("click", () => switchScreen("calc-gate"));
  document.getElementById("btn-new-tab").addEventListener("click", () =>
    createTab("https://www.google.com", { openExternal: false })
  );
  document.getElementById("btn-go").addEventListener("click", () => {
    navigateTab(getActiveTab(), document.getElementById("address-bar").value);
  });
  document.getElementById("address-bar").addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      navigateTab(getActiveTab(), document.getElementById("address-bar").value);
    }
  });
  document.getElementById("btn-home").addEventListener("click", () => {
    navigateTab(getActiveTab(), "https://www.google.com");
  });
  document.getElementById("btn-reload").addEventListener("click", () => {
    const t = getActiveTab();
    if (t) navigateTab(t, t.url);
  });
  document.getElementById("btn-back").addEventListener("click", () => {
    try {
      getActiveTab()?.iframe.contentWindow?.history.back();
    } catch {}
  });
  document.getElementById("btn-forward").addEventListener("click", () => {
    try {
      getActiveTab()?.iframe.contentWindow?.history.forward();
    } catch {}
  });
  document.getElementById("btn-source").addEventListener("click", viewPageSource);
  document.getElementById("btn-devtools").addEventListener("click", openMobileDevTools);

  document.getElementById("btn-pw-save").addEventListener("click", () => {
    if (state.pendingCredential) {
      state.passwords[state.pendingCredential.host] = {
        username: state.pendingCredential.username,
        password: state.pendingCredential.password,
      };
      saveJson(STORAGE_KEYS.passwords, state.passwords);
      state.pendingCredential = null;
    }
    document.getElementById("pw-prompt-bar").classList.add("hidden");
  });
  document.getElementById("btn-pw-dismiss").addEventListener("click", () => {
    state.pendingCredential = null;
    document.getElementById("pw-prompt-bar").classList.add("hidden");
  });

  document.getElementById("btn-history").addEventListener("click", () => {
    renderWebHistory("");
    document.getElementById("history-modal").classList.remove("hidden");
  });
  document.getElementById("btn-close-history").addEventListener("click", () => {
    document.getElementById("history-modal").classList.add("hidden");
  });
  document.getElementById("history-search").addEventListener("input", (e) => {
    renderWebHistory(e.target.value);
  });
  document.getElementById("btn-clear-history").addEventListener("click", () => {
    state.webHistory = [];
    saveJson(STORAGE_KEYS.webHistory, []);
    renderWebHistory("");
  });

  document.getElementById("btn-settings").addEventListener("click", () => {
    document.getElementById("set-engine").value = state.settings.engine;
    document.getElementById("set-theme").value = state.settings.theme;
    document.getElementById("set-adblock").value = String(state.settings.adblock);
    document.getElementById("set-pwsave").value = String(state.settings.pwSave);
    document.getElementById("set-devtools").value = String(state.settings.devtools);
    document.getElementById("set-bg").value = String(state.settings.background);
    document.getElementById("pw-count").textContent = String(Object.keys(state.passwords).length);
    document.getElementById("adblock-stats").textContent = `차단된 요청: ${state.blockedCount}건`;
    document.getElementById("settings-modal").classList.remove("hidden");
  });
  document.getElementById("btn-close-settings").addEventListener("click", () => {
    document.getElementById("settings-modal").classList.add("hidden");
  });
  document.getElementById("btn-clear-passwords").addEventListener("click", () => {
    state.passwords = {};
    saveJson(STORAGE_KEYS.passwords, {});
    document.getElementById("pw-count").textContent = "0";
  });
  document.getElementById("btn-save-settings").addEventListener("click", () => {
    state.settings = {
      engine: document.getElementById("set-engine").value,
      theme: document.getElementById("set-theme").value,
      adblock: document.getElementById("set-adblock").value === "true",
      pwSave: document.getElementById("set-pwsave").value === "true",
      devtools: document.getElementById("set-devtools").value === "true",
      background: document.getElementById("set-bg").value === "true",
    };
    saveJson(STORAGE_KEYS.settings, state.settings);
    applyTheme(state.settings.theme);
    document.getElementById("settings-modal").classList.add("hidden");
  });
}

document.addEventListener("DOMContentLoaded", () => {
  state.settings = { ...state.settings, ...loadJson(STORAGE_KEYS.settings, {}) };
  state.calcHistory = loadJson(STORAGE_KEYS.calcHistory, []);
  state.webHistory = loadJson(STORAGE_KEYS.webHistory, []);
  state.passwords = loadJson(STORAGE_KEYS.passwords, {});
  applyTheme(state.settings.theme);
  renderCalcHistory();
  initEvents();
});
```[cite: 10, 14]

`package.json`과 `app.js`를 GitHub에 반영한 뒤 Actions 빌드가 끝나면 새 APK로 다시 설치해 보세요[cite: 10, 12, 13]. 혹시 `www` 폴더 안에 `app.js`가 들어 있는 구조라면 `www/app.js`도 같은 내용으로 맞춰 주셔야 합니다[cite: 13].
