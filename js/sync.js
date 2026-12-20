// 学習記録の保存先。ログインしていればクラウド（AWS の API）、そうでなければこのブラウザ（localStorage）。
// API がない環境（GitHub Pages など）では、これまでどおりブラウザに保存する。
// ログインのトークンは JavaScript から触れない HttpOnly の Cookie にあり、このファイルでは扱わない。
(function () {
  var HIST = "aip-quiz-history";
  var SES = "aip-quiz-sessions";
  var PEND = "aip-sync-pending";
  var MAX_LOCAL_SESSIONS = 200;
  var listeners = [];

  var st = { api: false, mode: "local", uid: null, cloud: {}, pending: 0, error: "" };

  function readJson(key, fallback) {
    try { var v = JSON.parse(localStorage.getItem(key)); return v == null ? fallback : v; } catch (e) { return fallback; }
  }
  function writeJson(key, v) { try { localStorage.setItem(key, JSON.stringify(v)); } catch (e) {} }
  function notify() { listeners.forEach(function (f) { try { f(st); } catch (e) {} }); }
  function newId() {
    var b = new Uint8Array(16);
    crypto.getRandomValues(b);
    return Array.prototype.map.call(b, function (x) { return ("0" + x.toString(16)).slice(-2); }).join("");
  }

  function api(method, path, body) {
    var ctrl = new AbortController();
    var timer = setTimeout(function () { ctrl.abort(); }, 8000);
    var opt = { method: method, credentials: "same-origin", cache: "no-store", redirect: "error", signal: ctrl.signal, headers: {} };
    if (body !== undefined) { opt.headers["Content-Type"] = "application/json"; opt.body = JSON.stringify(body); }
    return fetch("/api/" + path, opt).then(function (r) {
      clearTimeout(timer);
      var ct = r.headers.get("content-type") || "";
      if (ct.indexOf("application/json") !== 0) { var e = new Error("no_api"); e.status = r.status; throw e; }
      return r.json().then(function (j) {
        if (!r.ok) { var err = new Error(j && j.error || "error"); err.status = r.status; throw err; }
        return j;
      });
    }, function (e) { clearTimeout(timer); throw e; });
  }

  // ---- 未送信の記録（通信に失敗しても消えないように localStorage に置く） ----
  function pendingList() {
    var p = readJson(PEND, []);
    return Array.isArray(p) ? p.filter(function (x) { return x && x.uid === st.uid; }) : [];
  }
  function setPending(list) { writeJson(PEND, list); st.pending = list.length; }

  var flushing = null;
  function flush() {
    if (st.mode !== "cloud") return Promise.resolve();
    if (flushing) return flushing;
    flushing = (function loop() {
      var list = pendingList();
      if (!list.length) { st.pending = 0; return Promise.resolve(); }
      var head = list[0];
      var batch, req;
      if (head.kind === "a") {
        batch = list.filter(function (x) { return x.kind === "a"; }).slice(0, 50);
        req = api("POST", "answers", { answers: batch.map(function (x) { return x.data; }) });
      } else {
        batch = [head];
        req = api("POST", "sessions", head.data);
      }
      return req.then(function () {
        var sent = batch.map(function (x) { return x.data.id; });
        setPending(pendingList().filter(function (x) { return sent.indexOf(x.data.id) < 0; }));
        st.error = "";
        return loop();
      }, function (e) {
        if (e.status === 401) { st.mode = "expired"; st.error = "ログインの有効期限が切れました。もう一度ログインすると、未送信の記録を送ります。"; }
        else if (e.status === 400) {
          // 受け付けられない記録は送り直しても通らないので捨てる
          var bad = batch.map(function (x) { return x.data.id; });
          setPending(pendingList().filter(function (x) { return bad.indexOf(x.data.id) < 0; }));
          return loop();
        } else st.error = "記録をクラウドに送れませんでした。次に解答したときに送り直します。";
      });
    })().then(function () { flushing = null; notify(); }, function () { flushing = null; notify(); });
    return flushing;
  }
  function enqueue(kind, data) {
    var all = readJson(PEND, []);
    if (!Array.isArray(all)) all = [];
    all.push({ uid: st.uid, kind: kind, data: data });
    writeJson(PEND, all.slice(-2000));
    st.pending = pendingList().length;
    return flush();
  }

  // ---- 起動時：API があるか、ログインしているかを確かめる ----
  var ready = api("GET", "me").then(function (me) {
    st.api = true;
    if (!me.signedIn) return;
    st.uid = typeof me.uid === "string" ? me.uid : null;
    // 別の利用者の未送信の記録は送らない
    setPending(pendingList());
    return api("GET", "history").then(function (h) {
      st.cloud = h.items && typeof h.items === "object" ? h.items : {};
      st.mode = "cloud";
      // 未送信の記録を画面の表示に反映してから送る
      pendingList().forEach(function (x) { if (x.kind === "a") applyAnswer(st.cloud, x.data.q, x.data.ok); });
      st.pending = pendingList().length;
      flush();
    });
  }).catch(function (e) {
    if (st.api) st.error = "クラウドの記録を読み込めませんでした。このブラウザに保存します。";
  }).then(notify);

  function applyAnswer(h, qid, ok) {
    var r = h[qid] || { tries: 0, correct: 0 };
    r.tries += 1; if (ok) r.correct += 1; r.last = ok;
    h[qid] = r;
  }

  // ログインの期限が切れたあとも、記録はクラウド向けに未送信として残す（再ログインで送る）
  function cloudish() { return st.mode === "cloud" || st.mode === "expired"; }
  function localHistory() { var h = readJson(HIST, {}); return h && typeof h === "object" && !Array.isArray(h) ? h : {}; }
  function localSessions() { var s = readJson(SES, []); return Array.isArray(s) ? s : []; }

  window.AipStore = {
    ready: ready,
    state: function () { return st; },
    onChange: function (f) { listeners.push(f); },
    history: function () { return cloudish() ? st.cloud : localHistory(); },
    localHistory: localHistory,
    record: function (qid, ok) {
      if (cloudish()) {
        applyAnswer(st.cloud, qid, ok);
        enqueue("a", { id: newId(), q: qid, ok: ok, at: Date.now() });
      } else {
        var h = localHistory();
        applyAnswer(h, qid, ok);
        writeJson(HIST, h);
      }
    },
    addSession: function (s) {
      var rec = { id: newId(), at: Date.now(), set: s.set, mode: s.mode, label: String(s.label || "").slice(0, 40),
        total: s.total, correct: s.correct, domains: s.domains };
      if (cloudish()) enqueue("s", rec);
      else writeJson(SES, [rec].concat(localSessions()).slice(0, MAX_LOCAL_SESSIONS));
    },
    sessions: function () {
      if (st.mode !== "cloud") return Promise.resolve(localSessions());
      return flush().then(function () { return api("GET", "sessions"); }).then(function (r) { return r.items || []; });
    },
    reset: function () {
      if (st.mode !== "cloud") {
        try { localStorage.removeItem(HIST); localStorage.removeItem(SES); } catch (e) {}
        return Promise.resolve();
      }
      setPending([]);
      return api("DELETE", "records").then(function () { st.cloud = {}; notify(); });
    },
    // このブラウザの記録をクラウドに取り込む（1 回だけ。取り込んだらブラウザの記録は消す）
    importLocal: function () {
      var h = localHistory();
      var keys = Object.keys(h).filter(function (k) {
        var r = h[k];
        return /^[0-9]{1,2}-[0-9]{2,3}$/.test(k) && r && r.tries > 0 && r.correct >= 0 && r.correct <= r.tries;
      });
      var chunks = [];
      for (var i = 0; i < keys.length; i += 100) chunks.push(keys.slice(i, i + 100));
      return chunks.reduce(function (p, ks) {
        return p.then(function () {
          var items = {};
          ks.forEach(function (k) { items[k] = { tries: Math.floor(h[k].tries), correct: Math.floor(h[k].correct), last: !!h[k].last }; });
          return api("POST", "import", { items: items });
        });
      }, Promise.resolve()).then(function () {
        try { localStorage.removeItem(HIST); } catch (e) {}
        return api("GET", "history");
      }).then(function (r) { st.cloud = r.items || {}; notify(); return keys.length; });
    },
    login: function () { location.href = "/api/auth/login"; },
    logout: function () {
      return api("POST", "auth/logout", {}).then(function (r) {
        try { localStorage.removeItem(PEND); } catch (e) {}
        var u = r && r.logoutUrl;
        location.href = typeof u === "string" && /^https:\/\/[a-z0-9.-]+\.amazoncognito\.com\/logout\?/.test(u) ? u : "/";
      });
    },
  };

  // ---- ヘッダーのログイン表示 ----
  function renderAccount() {
    var bar = document.querySelector(".topbar");
    if (!bar || !st.api) return;
    var box = document.getElementById("account");
    if (!box) {
      box = document.createElement("span");
      box.id = "account";
      box.className = "account";
      var theme = document.getElementById("themeBtn");
      bar.insertBefore(box, theme);
    }
    box.textContent = "";
    var btn = document.createElement("button");
    btn.type = "button";
    btn.className = "icon-btn";
    if (st.mode === "cloud") {
      btn.textContent = "ログアウト";
      btn.addEventListener("click", function () { btn.disabled = true; window.AipStore.logout().catch(function () { btn.disabled = false; }); });
    } else {
      btn.textContent = "ログイン";
      btn.addEventListener("click", window.AipStore.login);
    }
    box.appendChild(btn);
  }
  document.addEventListener("DOMContentLoaded", function () { ready.then(renderAccount); });
  listeners.push(function () { if (document.readyState !== "loading") renderAccount(); });
})();
