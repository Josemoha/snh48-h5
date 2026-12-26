/* ======================================================================
   js/debug-panel.js — SNH48 打工人生 · 调试面板（独立插件，不入部署包）
   ======================================================================
   【接入方式】本地实测时在 index.html 的 </body> 前手动加一行：
     <script src="js/debug-panel.js"></script>
   【安全口径】
     · 本文件不加入部署包/上传包（sync-staging.js 已排除）——玩家侧无此文件，
       零渲染零报错，无从作弊；
     · 双保险：即使文件被引入，URL 不带 ?debug=1 也不渲染任何东西；
   【功能】
     · 状态总览 / 跳年月（本线直跳 · 真实链快进跨年）/ 自动过月 N 月
     · 资金 / 行动点 / 热度 / 士气 / 培训 / 负担 修改
     · 成员卡编辑：状态（在籍/分团/暂休/预备生/离团）、队籍、人气、羁绊、
       失格值、殿堂标记、备注追加
     · 决策(decisions) / 旗标(flags) JSON 注入 + 载入当前值
   底层走 Game.fastForward（引擎真实链快进器）与直改 st，改完自动 renderGame。
   ====================================================================== */
(function () {
  "use strict";
  if (typeof window === "undefined" || typeof document === "undefined") return;
  if ((location.search || "").indexOf("debug=1") < 0) return;   // 二次保险：仅显式开启

  function boot() {
    if (typeof Game === "undefined" || typeof UI === "undefined") return false;   // 游戏未就绪则继续等
    if (document.getElementById("dbg-panel")) return true;
    mount();
    return true;
  }

  function mount() {
    /* ---------- 面板骨架 ---------- */
    var root = document.createElement("div");
    root.id = "dbg-panel";
    root.style.cssText = "position:fixed;right:10px;bottom:10px;z-index:99999;width:340px;"
      + "font:12px/1.5 'Segoe UI',sans-serif;color:#dde3ea;background:rgba(24,28,36,.96);"
      + "border:1px solid #4a5568;border-radius:10px;box-shadow:0 6px 24px rgba(0,0,0,.45);"
      + "max-height:86vh;display:flex;flex-direction:column;";
    root.innerHTML =
      '<div id="dbg-head" style="cursor:pointer;padding:7px 10px;font-weight:700;color:#f0c86e;border-bottom:1px solid #4a5568;user-select:none;">'
      + '🛠 调试面板 <span id="dbg-state" style="float:right;font-weight:400;color:#9aa4b2;"></span></div>'
      + '<div id="dbg-body" style="padding:8px 10px;overflow-y:auto;display:flex;flex-direction:column;gap:8px;">'
      /* 跳转 */
      + '<fieldset style="border:1px solid #3a4352;border-radius:6px;padding:6px 8px;margin:0;"><legend style="color:#f0c86e;padding:0 4px;">跳转 / 过月</legend>'
      +   '<div style="display:flex;gap:4px;align-items:center;flex-wrap:wrap;">'
      +     '<select id="dbg-era" class="dbg-in"></select>'
      +     '<select id="dbg-month" class="dbg-in"></select>'
      +     '<button data-act="jump-real" class="dbg-btn">真实链快进</button>'
      +     '<button data-act="jump-direct" class="dbg-btn">本线直跳</button>'
      +   '</div>'
      +   '<div style="display:flex;gap:4px;align-items:center;margin-top:5px;">'
      +     '自动过月 <input id="dbg-pass-n" type="number" value="1" min="1" max="120" style="width:44px;" class="dbg-in"> 月'
      +     '<button data-act="pass-months" class="dbg-btn">▶ 过月</button>'
      +   '</div>'
      + '</fieldset>'
      /* 数值 */
      + '<fieldset style="border:1px solid #3a4352;border-radius:6px;padding:6px 8px;margin:0;"><legend style="color:#f0c86e;padding:0 4px;">经营数值</legend>'
      +   '<div style="display:flex;gap:4px;flex-wrap:wrap;align-items:center;">'
      +     '资金 <input id="dbg-money" type="number" class="dbg-in" style="width:70px;">'
      +     '<button data-act="set-money" class="dbg-btn">设</button>'
      +     '<button data-act="add-money" class="dbg-btn">+该值</button>'
      +     '行动点 <input id="dbg-ap" type="number" class="dbg-in" style="width:40px;">'
      +     '<button data-act="set-ap" class="dbg-btn">设</button>'
      +   '</div>'
      +   '<div style="display:flex;gap:4px;flex-wrap:wrap;align-items:center;margin-top:5px;">'
      +     '热度 <input id="dbg-heat" type="number" class="dbg-in" style="width:52px;">'
      +     '士气 <input id="dbg-morale" type="number" class="dbg-in" style="width:52px;">'
      +     '培训 <input id="dbg-train" type="number" class="dbg-in" style="width:52px;">'
      +     '负担 <input id="dbg-burden" type="number" class="dbg-in" style="width:52px;">'
      +     '<button data-act="set-vitals" class="dbg-btn">设</button>'
      +   '</div>'
      + '</fieldset>'
      /* 成员 */
      + '<fieldset style="border:1px solid #3a4352;border-radius:6px;padding:6px 8px;margin:0;"><legend style="color:#f0c86e;padding:0 4px;">成员卡编辑</legend>'
      +   '<select id="dbg-member" style="width:100%;" class="dbg-in"></select>'
      +   '<div style="display:flex;gap:4px;flex-wrap:wrap;align-items:center;margin-top:5px;">'
      +     '状态 <select id="dbg-m-status" class="dbg-in">'
      +       '<option value="active">在籍</option><option value="branch">分团</option>'
      +       '<option value="rest">暂休</option><option value="prep">预备生</option>'
      +       '<option value="left">离团</option></select>'
      +     '队籍 <input id="dbg-m-team" list="dbg-team-list" class="dbg-in" style="width:76px;">'
      +     '<datalist id="dbg-team-list"></datalist>'
      +     '分团 <input id="dbg-m-br" class="dbg-in" style="width:76px;" placeholder="BEJ48 等">'
      +   '</div>'
      +   '<div style="display:flex;gap:4px;flex-wrap:wrap;align-items:center;margin-top:5px;">'
      +     '人气 <input id="dbg-m-pop" type="number" class="dbg-in" style="width:52px;">'
      +     '羁绊 <input id="dbg-m-bond" type="number" class="dbg-in" style="width:52px;">'
      +     '失格 <input id="dbg-m-dq" type="number" class="dbg-in" style="width:52px;">'
      +     '<label style="color:#9aa4b2;">殿堂 <input id="dbg-m-hall" type="checkbox"></label>'
      +     '<button data-act="apply-member" class="dbg-btn">应用</button>'
      +   '</div>'
      +   '<div style="display:flex;gap:4px;align-items:center;margin-top:5px;">'
      +     '备注追加 <input id="dbg-m-note" class="dbg-in" style="flex:1;">'
      +     '<button data-act="add-note" class="dbg-btn">加</button>'
      +   '</div>'
      + '</fieldset>'
      /* 注入 */
      + '<fieldset style="border:1px solid #3a4352;border-radius:6px;padding:6px 8px;margin:0;"><legend style="color:#f0c86e;padding:0 4px;">决策 / 旗标注入（JSON）</legend>'
      +   '<textarea id="dbg-decisions" rows="2" class="dbg-in" style="width:100%;" placeholder=\'{"sxzxy25":"ban"}\'></textarea>'
      +   '<textarea id="dbg-flags" rows="2" class="dbg-in" style="width:100%;margin-top:4px;" placeholder=\'{"liuTape26Done":true}\'></textarea>'
      +   '<div style="display:flex;gap:4px;margin-top:5px;">'
      +     '<button data-act="inject" class="dbg-btn">注入</button>'
      +     '<button data-act="load-cur" class="dbg-btn">载入当前值</button>'
      +   '</div>'
      + '</fieldset>'
      /* 输出 */
      + '<div id="dbg-log" style="background:#12161d;border:1px solid #3a4352;border-radius:6px;'
      + 'padding:5px 7px;min-height:52px;max-height:130px;overflow-y:auto;color:#9aa4b2;white-space:pre-wrap;"></div>'
      + '</div>';
    document.body.appendChild(root);

    var style = document.createElement("style");
    style.textContent =
      "#dbg-panel .dbg-in{background:#1c222c;color:#dde3ea;border:1px solid #3a4352;border-radius:4px;padding:2px 5px;font:12px 'Segoe UI',sans-serif;}"
      + "#dbg-panel .dbg-btn{background:#2d3644;color:#f0c86e;border:1px solid #4a5568;border-radius:4px;padding:2px 8px;cursor:pointer;font:12px 'Segoe UI',sans-serif;}"
      + "#dbg-panel .dbg-btn:hover{background:#3a4352;}"
      + "#dbg-panel fieldset legend{font-size:12px;}";
    document.head.appendChild(style);

    /* ---------- 工具 ---------- */
    var $ = function (id) { return root.querySelector("#" + id); };
    var logEl = $("dbg-log");
    function log(msg, tone) {
      var line = document.createElement("div");
      line.style.color = tone === "bad" ? "#e07070" : tone === "good" ? "#7ec97e" : "#9aa4b2";
      line.textContent = "· " + msg;
      logEl.appendChild(line);
      logEl.scrollTop = logEl.scrollHeight;
    }
    function st() {
      var s = Game.st;
      if (!s) { log("请先开局或读档（当前无存档状态）", "bad"); return null; }
      return s;
    }
    function refreshUI() { try { UI.renderGame(); } catch (e) { /* 结算/结局屏等场景下忽略 */ } }
    function parseJSON(id) {
      var t = $(id).value.trim();
      if (!t) return {};
      try { return JSON.parse(t); }
      catch (e) { log(id + " JSON 解析失败：" + e.message, "bad"); return null; }
    }

    /* ---------- 控件填充 ---------- */
    var ERAS = ["2016","2017","2018","2019","2020","2021","2022","2023","2024","2025","2026","2027"];
    var STATUS_LABEL = { active: "在籍", branch: "分团", rest: "暂休", prep: "预备生", left: "离团", graduated: "毕业" };
    function fillEraMonth() {
      var eraSel = $("dbg-era"), monSel = $("dbg-month");
      if (eraSel.options.length) return;
      ERAS.forEach(function (e) {
        var o = document.createElement("option"); o.value = e; o.textContent = e + " 年"; eraSel.appendChild(o);
      });
      for (var m = 1; m <= 12; m++) {
        var o2 = document.createElement("option"); o2.value = m; o2.textContent = m + " 月"; monSel.appendChild(o2);
      }
    }
    function curMemberIdx() {
      var v = $("dbg-member").value;
      return v === "" ? -1 : parseInt(v, 10);
    }
    function fillMembers() {
      var s = Game.st;
      var sel = $("dbg-member");
      var keep = sel.value;
      sel.innerHTML = "";
      if (!s) { var o = document.createElement("option"); o.value = ""; o.textContent = "（无存档）"; sel.appendChild(o); return; }
      s.members.forEach(function (m, i) {
        var o = document.createElement("option");
        o.value = i;
        o.textContent = m.name + "（" + (m.team || "?") + " · " + (STATUS_LABEL[m.status] || m.status || "?") + "）";
        sel.appendChild(o);
      });
      if (keep && keep < sel.options.length) sel.value = keep;
      /* 队伍 datalist：现役全部 team 取值（动态，不硬编码） */
      var dl = $("dbg-team-list"); dl.innerHTML = "";
      var teams = {};
      s.members.forEach(function (m) { if (m.team) teams[m.team] = 1; });
      Game.headTeams(s).forEach(function (t) { teams[t] = 1; });
      Object.keys(teams).sort().forEach(function (t) {
        var o = document.createElement("option"); o.value = t; dl.appendChild(o);
      });
    }
    function syncState() {
      var s = Game.st;
      $("dbg-state").textContent = s ? (s.era + " · " + s.month + "月 · ¥" + s.money + " · AP" + s.ap) : "未开局";
      if (!s) return;
      $("dbg-money").value = s.money;
      $("dbg-ap").value = s.ap;
      $("dbg-heat").value = s.heat; $("dbg-morale").value = s.morale;
      $("dbg-train").value = s.train; $("dbg-burden").value = s.burden;
      var idx = curMemberIdx();
      if (idx >= 0 && idx < s.members.length) {
        var m = s.members[idx];
        $("dbg-m-status").value = STATUS_LABEL[m.status] ? m.status : "active";
        $("dbg-m-team").value = m.team || "";
        $("dbg-m-br").value = m.branchTeam || "";
        $("dbg-m-pop").value = m.pop != null ? m.pop : "";
        $("dbg-m-bond").value = m.bond != null ? m.bond : "";
        $("dbg-m-dq").value = m.dq != null ? m.dq : "";
        $("dbg-m-hall").checked = !!m.hall;
      }
    }
    function refresh() { fillMembers(); syncState(); }

    /* ---------- 动作 ---------- */
    function targetYm() {
      return { era: $("dbg-era").value, month: parseInt($("dbg-month").value, 10) || 1 };
    }
    function runFF(era, month, extra) {
      var opts = extra || {};
      opts.resume = true;
      opts.choiceMap = opts.choiceMap || { "*": 0 };
      var r = Game.fastForward(era, month, opts);
      (r.trace || []).forEach(function (tr) {
        if (tr.errors.length) log(tr.era + "-" + tr.month + "月 拍板异常：" + tr.errors.join("；"), "bad");
        if (tr.blocked.length) log(tr.era + "-" + tr.month + "月 过月门禁拦截：" + tr.blocked.join("；"), "bad");
      });
      var s = r.st;
      log("快进完成 → " + s.era + " · " + s.month + "月 · ¥" + s.money, "good");
      refreshUI(); refresh();
    }
    var ACTS = {
      "jump-real": function () {
        var s = st(); if (!s) return;
        var t = targetYm();
        runFF(t.era, t.month);
      },
      "jump-direct": function () {
        var s = st(); if (!s) return;
        var m = parseInt($("dbg-month").value, 10) || 1;
        if ($("dbg-era").value !== s.era) { log("跨年请用「真实链快进」（直跳不携带跨年交接）", "bad"); return; }
        s.month = m;
        s.flags.monthStarted = null;            // 解除月初守卫，重放 monthStart（AP 续发等）
        try { Game.monthStart(); } catch (e) { log("monthStart 异常：" + e.message, "bad"); }
        log("直跳 → " + s.era + " · " + s.month + "月（月初事件已静默结算，如需播剧情用真实链）", "good");
        refreshUI(); refresh();
      },
      "pass-months": function () {
        var s = st(); if (!s) return;
        var n = Math.max(1, parseInt($("dbg-pass-n").value, 10) || 1);
        var y = parseInt(s.era, 10), m = s.month + n;
        while (m > 12) { m -= 12; y++; }
        runFF(String(y), m);
      },
      "set-money": function () { var s = st(); if (!s) return; s.money = parseInt($("dbg-money").value, 10) || 0; log("资金 → ¥" + s.money, "good"); refreshUI(); refresh(); },
      "add-money": function () { var s = st(); if (!s) return; s.money += parseInt($("dbg-money").value, 10) || 0; log("资金 → ¥" + s.money, "good"); refreshUI(); refresh(); },
      "set-ap": function () { var s = st(); if (!s) return; s.ap = Math.max(0, parseInt($("dbg-ap").value, 10) || 0); log("行动点 → " + s.ap, "good"); refreshUI(); refresh(); },
      "set-vitals": function () {
        var s = st(); if (!s) return;
        s.heat = parseInt($("dbg-heat").value, 10) || 0;
        s.morale = parseInt($("dbg-morale").value, 10) || 0;
        s.train = parseInt($("dbg-train").value, 10) || 0;
        s.burden = parseInt($("dbg-burden").value, 10) || 0;
        log("热度/士气/培训/负担 → " + s.heat + "/" + s.morale + "/" + s.train + "/" + s.burden, "good");
        refreshUI(); refresh();
      },
      "apply-member": function () {
        var s = st(); if (!s) return;
        var idx = curMemberIdx(); if (idx < 0) { log("未选中成员", "bad"); return; }
        var m = s.members[idx];
        m.status = $("dbg-m-status").value;
        m.team = $("dbg-m-team").value.trim() || m.team;
        m.branchTeam = $("dbg-m-br").value.trim() || null;
        if ($("dbg-m-pop").value !== "") m.pop = parseInt($("dbg-m-pop").value, 10) || 0;
        if ($("dbg-m-bond").value !== "") m.bond = parseInt($("dbg-m-bond").value, 10) || 0;
        if ($("dbg-m-dq").value !== "") m.dq = parseInt($("dbg-m-dq").value, 10) || 0;
        m.hall = $("dbg-m-hall").checked;
        if (m.status === "left") m.liveBan = false, m.liveBanUntil = null;   // 离团清封禁（同引擎口径）
        log(m.name + " → " + (STATUS_LABEL[m.status] || m.status) + " · " + m.team
          + " · 人气" + m.pop + " 羁绊" + m.bond + " 失格" + (m.dq || 0), "good");
        refreshUI(); refresh();
      },
      "add-note": function () {
        var s = st(); if (!s) return;
        var idx = curMemberIdx(); if (idx < 0) { log("未选中成员", "bad"); return; }
        var m = s.members[idx];
        var t = $("dbg-m-note").value.trim();
        if (!t) return;
        m.note = (m.note ? m.note + "；" : "") + t;
        $("dbg-m-note").value = "";
        log(m.name + " 备注 ← " + t, "good"); refresh();
      },
      "inject": function () {
        var s = st(); if (!s) return;
        var d = parseJSON("dbg-decisions"), f = parseJSON("dbg-flags");
        if (d === null || f === null) return;
        Object.assign(s.decisions, d);
        Object.assign(s.flags, f);
        log("已注入 decisions(" + Object.keys(d).length + ") / flags(" + Object.keys(f).length + ")", "good");
        refresh();
      },
      "load-cur": function () {
        var s = st(); if (!s) return;
        $("dbg-decisions").value = JSON.stringify(s.decisions);
        $("dbg-flags").value = JSON.stringify(s.flags);
        log("已载入当前 decisions/flags（" + Object.keys(s.decisions).length + " / " + Object.keys(s.flags).length + " 项）");
      },
    };

    /* ---------- 事件绑定 ---------- */
    root.addEventListener("click", function (ev) {
      var btn = ev.target.closest ? ev.target.closest("[data-act]") : null;
      if (btn && ACTS[btn.getAttribute("data-act")]) { ev.stopPropagation(); ACTS[btn.getAttribute("data-act")](); }
    });
    $("dbg-head").onclick = function () {
      var b = $("dbg-body");
      b.style.display = b.style.display === "none" ? "flex" : "none";
    };
    $("dbg-member").addEventListener("change", syncState);

    fillEraMonth();
    fillMembers(); syncState();
    /* 存档异步就绪/过月后自动刷新（轻轮询，仅调试面板自身） */
    setInterval(function () { fillMembers(); syncState(); }, 1500);
    log("调试面板就绪（?debug=1）。改动即时生效，建议改前先导出存档。");
  }

  /* 等游戏脚本与存档就绪（Game/UI 为顶层 const，用 typeof 探测） */
  if (!boot()) {
    var timer = setInterval(function () { if (boot()) clearInterval(timer); }, 600);
    setTimeout(function () { clearInterval(timer); }, 20000);
  }
})();
