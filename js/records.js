// 学習記録のページ。表示する値はすべて esc() を通すか textContent で入れる
(function () {
  var $ = function (id) { return document.getElementById(id); };
  function esc(s) {
    return String(s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }
  function pct(ok, n) { return n ? Math.round(ok / n * 100) + "%" : "—"; }
  function num(v) { return Number.isFinite(Number(v)) ? Number(v) : 0; }
  function table(head, rows) {
    return "<table><thead><tr>" + head.map(function (h) { return "<th>" + esc(h) + "</th>"; }).join("") + "</tr></thead><tbody>" +
      (rows.length ? rows.join("") : '<tr><td colspan="' + head.length + '" class="muted">まだ記録がありません。</td></tr>') + "</tbody></table>";
  }
  function row(cells) { return "<tr>" + cells.map(function (c) { return "<td>" + esc(c) + "</td>"; }).join("") + "</tr>"; }
  function dayKey(t) {
    var d = new Date(t);
    return d.getFullYear() + "-" + ("0" + (d.getMonth() + 1)).slice(-2) + "-" + ("0" + d.getDate()).slice(-2);
  }
  function fmtTime(t) {
    var d = new Date(t);
    return dayKey(t) + " " + ("0" + d.getHours()).slice(-2) + ":" + ("0" + d.getMinutes()).slice(-2);
  }

  function renderStore() {
    var s = window.AipStore.state();
    var info;
    if (s.mode === "cloud") info = "クラウド（AWS）に保存しています。ログインすれば、どの端末からでも同じ記録を見られます。" + (s.pending ? "未送信：" + s.pending + " 件。" : "");
    else if (s.mode === "expired") info = s.error;
    else if (s.api) info = "このブラウザにだけ保存しています。ログインすると、記録をクラウドに保存できます。";
    else info = "このブラウザにだけ保存しています（このサイトではログインの機能を使えません）。";
    if (s.error && s.mode !== "expired") info += " " + s.error;
    $("storeInfo").textContent = info;
    $("loginBtn").hidden = !s.api || s.mode === "cloud";
    $("importBtn").hidden = !(s.mode === "cloud" && Object.keys(window.AipStore.localHistory()).length);
  }

  function renderHistory() {
    var h = window.AipStore.history();
    var Q = window.QUESTIONS;
    var done = Q.filter(function (q) { return h[q.id]; });
    var ok = done.filter(function (q) { return h[q.id].last; }).length;
    var tries = done.reduce(function (a, q) { return a + num(h[q.id].tries); }, 0);
    $("overall").innerHTML = '<p><span class="score">' + done.length + " / " + Q.length + "</span> 問を解答済み（前回正解 " + ok +
      " 問、正答率 " + pct(ok, done.length) + "、のべ " + tries + " 回解答）</p>";

    var sets = [];
    for (var k = 1; k <= window.SET_COUNT; k++) {
      var qs = Q.filter(function (q) { return q.set === k; });
      if (!qs.length) continue;
      var d = qs.filter(function (q) { return h[q.id]; });
      var o = d.filter(function (q) { return h[q.id].last; }).length;
      sets.push(row(["第" + k + "回", qs.length, d.length, o, pct(o, d.length)]));
    }
    $("setTable").innerHTML = table(["回", "問題数", "解答済み", "前回正解", "正答率"], sets);

    $("domainTable").innerHTML = table(["分野", "解答済み", "前回正解", "正答率"], Object.keys(window.DOMAINS).map(function (dm) {
      var d = done.filter(function (q) { return String(q.domain) === dm; });
      var o = d.filter(function (q) { return h[q.id].last; }).length;
      return row(["第" + dm + "分野　" + window.DOMAINS[dm].name, d.length, o, pct(o, d.length)]);
    }));

    var weak = done.filter(function (q) { return !h[q.id].last; }).sort(function (a, b) {
      return num(h[a.id].correct) / Math.max(1, num(h[a.id].tries)) - num(h[b.id].correct) / Math.max(1, num(h[b.id].tries));
    }).slice(0, 20);
    $("weakTable").innerHTML = table(["問題", "知識分野", "正解 / 解答"], weak.map(function (q) {
      return row([q.id, q.topic, num(h[q.id].correct) + " / " + num(h[q.id].tries)]);
    }));
  }

  function renderSessions(list) {
    list = list.filter(function (s) { return s && Number.isFinite(s.at); }).sort(function (a, b) { return b.at - a.at; });
    var days = [];
    var today = new Date();
    for (var i = 13; i >= 0; i--) days.push(dayKey(new Date(today.getFullYear(), today.getMonth(), today.getDate() - i).getTime()));
    var byDay = {};
    list.forEach(function (s) {
      var k = dayKey(s.at);
      var b = byDay[k] || (byDay[k] = { n: 0, total: 0, ok: 0 });
      b.n += 1; b.total += num(s.total); b.ok += num(s.correct);
    });
    var max = days.reduce(function (m, k) { return Math.max(m, byDay[k] ? byDay[k].total : 0); }, 0);
    $("dailyTable").innerHTML = "<table><thead><tr><th>日付</th><th>演習</th><th>問題数</th><th>正答率</th><th>量</th></tr></thead><tbody>" +
      days.slice().reverse().map(function (k) {
        var b = byDay[k] || { n: 0, total: 0, ok: 0 };
        var w = max ? Math.round(b.total / max * 100) : 0;
        return "<tr><td>" + esc(k) + "</td><td>" + b.n + "</td><td>" + b.total + "</td><td>" + pct(b.ok, b.total) +
          '</td><td class="daybar"><div style="width:' + w + '%"></div></td></tr>';
      }).join("") + "</tbody></table>";

    $("sessionTable").innerHTML = table(["日時", "回", "出題", "結果", "正答率"], list.slice(0, 50).map(function (s) {
      var mode = s.mode === "ten" ? "10 問" + (s.label ? "（" + s.label + "）" : "") : s.label || "すべて";
      return row([fmtTime(s.at), "第" + num(s.set) + "回", mode, num(s.correct) + " / " + num(s.total), pct(num(s.correct), num(s.total))]);
    }));
  }

  function loadSessions() {
    window.AipStore.sessions().then(renderSessions, function () {
      $("sessionTable").textContent = "演習の履歴を読み込めませんでした。";
      renderSessions([]);
    });
  }

  document.addEventListener("DOMContentLoaded", function () {
    var flash = { "#signed-in": "ログインしました。記録はクラウドに保存されます。", "#login-failed": "ログインできませんでした。もう一度試してください。" }[location.hash];
    if (flash) { $("flash").textContent = flash; $("flash").hidden = false; history.replaceState(null, "", location.pathname); }
    renderStore();
    renderHistory();
    window.AipStore.onChange(renderStore);
    window.AipStore.ready.then(function () { renderStore(); renderHistory(); loadSessions(); });
    $("loginBtn").addEventListener("click", window.AipStore.login);
    $("importBtn").addEventListener("click", function () {
      var n = Object.keys(window.AipStore.localHistory()).length;
      if (!confirm("このブラウザの記録（" + n + " 問分）をクラウドの記録に加えます。取り込んだあと、このブラウザの記録は消去します。よろしいですか？")) return;
      $("importBtn").disabled = true;
      window.AipStore.importLocal().then(function (k) {
        $("flash").textContent = k + " 問分の記録を取り込みました。"; $("flash").hidden = false;
        renderStore(); renderHistory();
      }, function () {
        alert("取り込みに失敗しました。時間をおいてもう一度試してください。");
      }).then(function () { $("importBtn").disabled = false; });
    });
  });
})();
