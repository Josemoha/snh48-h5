/* ============================================================================
   ui.js — 界面渲染与交互
   ----------------------------------------------------------------------------
   屏幕流：标题 → 开局 → 序章(VN) → 经营主界面 →(月末步骤队列)→ 结局
   引擎联动：
     - Game.monthStart() 返回的 steps 先播（告别等），再交给玩家行动
     - 玩家 AP 用完（或主动）触发 endMonth()，steps 队列依次播放：
       settle 结算表 → vn 事件 → geResult/rtResult 大事件 → ending 结局
     - 播放完 Game.advanceMonth() + Game.monthStart() 进入新月
   所有弹窗复用 modal-root；VN 页面结构见 data_story.js 头部约定。
============================================================================ */

"use strict";

/* 成员立绘白名单（v0.11.11：与 Maker 移植线共用同一套素材）。
   文件位于 assets/image/portraits/<文件名>.jpg，值=文件名（可与成员 id 不同）。 */
const PORTRAITS = {
  zhaojiamin: "zhaojiamin",   // 赵嘉敏
  jujingyi: "jujingyi",       // 鞴婧祎
  tanganqi: "tanganqi",       // 唐安琪
  zhangyi: "zhangyi",         // 张怡
  suzukimaria: "suzukimaria", // 铃木玛莉亚
  yangbingyi: "yangbingyi",   // 杨冰怡（2026 线 yangbingyi26 复用）
};

const UI = {

  /* ---------------- 基础工具 ---------------- */

  $(id) { return document.getElementById(id); },

  /* 便捷建元素：<tag class=cls>text</tag>
     text 可为：字符串 / Node / 数组（字符串与 Node 混合均可）。
     注意：不能用 textContent 直接赋值非字符串，否则会得到
     "[object HTMLSpanElement]" 之类的占位文本。 */
  el(tag, cls, text) {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text !== undefined && text !== null) {
      const items = Array.isArray(text) ? text : [text];
      for (const it of items) {
        if (it instanceof Node) e.appendChild(it);
        else e.appendChild(document.createTextNode(String(it)));
      }
    }
    return e;
  },

  showScreen(id) {
    document.querySelectorAll(".screen").forEach(s => s.classList.add("hidden"));
    this.$(id).classList.remove("hidden");
  },

  toast(msg, ms) {
    const t = this.$("toast");
    t.textContent = msg;
    t.classList.remove("hidden");
    clearTimeout(this._toastTimer);
    this._toastTimer = setTimeout(() => t.classList.add("hidden"), ms || 2400);
  },

  /* ---------------- 弹窗系统 ---------------- */

  /* show: (card) => void，card 为 .modal-card 元素；返回关闭函数 */
  modal(card) {
    const root = this.$("modal-root");
    root.innerHTML = "";
    root.classList.remove("hidden");
    root.appendChild(card);
    return () => this.closeModal();
  },

  closeModal() {
    const root = this.$("modal-root");
    root.classList.add("hidden");
    root.innerHTML = "";
    /* 【成员详情窗】清掉可能残留的遮罩点击关闭监听（避免泄漏到后续弹窗） */
    if (this._modalBackdrop) {
      root.removeEventListener("click", this._modalBackdrop);
      this._modalBackdrop = null;
    }
  },

  /* 构建通用弹窗卡片 */
  card(title, sub) {
    const c = this.el("div", "modal-card");
    if (title) c.appendChild(this.el("div", "modal-title", title));
    if (sub) c.appendChild(this.el("div", "modal-sub", sub));
    return c;
  },

  /* ---------------- 步骤队列播放器 ---------------- */

  /* 依次播放 steps（月末/月初流程），全部结束后回调 */
  playSteps(steps, onDone) {
    let i = 0;
    const next = () => {
      if (i >= steps.length) { if (onDone) onDone(); return; }
      const step = steps[i++];
      this.playStep(step, next);
    };
    next();
  },

  playStep(step, next) {
    switch (step.type) {
      case "settle": this.stepSettle(step, next); break;
      case "vn": this.stepVN(step, next); break;
      case "chain": this.stepChain(step.events, next); break;
      case "geResult": this.stepGEResult(step, next); break;
      case "geInterim": this.stepGeInterim(step, next); break;
      case "rtResult": this.stepRTResult(step, next); break;
      case "ending": this.showEnding(step.grade); break;   // 终局不再回调
      default: next();
    }
  },

  /* 月末结算表 */
  /* 存档码弹窗：textarea 呈现/粘贴存档码。cfg = { title, sub, code, readonly, confirmLabel, onConfirm(ta, close) } */
  showCodeModal(cfg) {
    const c = this.card(cfg.title, cfg.sub);
    const ta = this.el("textarea", "code-area");
    ta.value = cfg.code || "";
    ta.readOnly = !!cfg.readOnly;
    ta.setAttribute("spellcheck", "false");
    c.appendChild(ta);
    const btn = this.el("button", "btn btn-primary modal-close", cfg.confirmLabel);
    btn.onclick = () => cfg.onConfirm(ta, () => this.closeModal());
    c.appendChild(btn);
    this.modal(c);
  },

  /* 月度事件惰性链：播放每个事件前才评估其 gate——
     同一月末里，前置事件的选择可以解锁后续事件（如 下一站选SHY48/CKG48 → 开拓者点将） */
  stepChain(events, done) {
    const queue = (events || []).slice();
    const playNext = () => {
      let ev;
      while (queue.length) {
        const e = queue.shift();
        if (!e.gate || e.gate(Game.st)) { ev = e; break; }
      }
      if (!ev) { if (done) done(); return; }
      this.stepVN(Game.buildEventStep(ev, Game.st), playNext);
    };
    playNext();
  },

  /* 月末结算表 */
  stepSettle(step, next) {
    const st = Game.st;
    const c = this.card("月末结算 · " + Game.dateLabel(), "剧场的灯每晚都亮着，账本也是");
    const d = step.detail || {};
    const rows = [
      /* 【口袋48直播·新系统】经营收入与直播收益分列展示（income 已含直播收益，此处拆行） */
      ["经营收入（公演/商务/分团）", "+" + (step.income - (d.live || 0)) + " 万", "sr-plus"],
    ];
    if (d.live > 0) rows.push(["口袋48直播收益（" + d.liveCount + " 人）", "+" + d.live + " 万", "sr-plus"]);
    /* 经济系统 v2：支出分项展示（工资随人头变动） */
    if (d.salary != null) {
      rows.push(["本部工资（" + d.hqCount + " 人 × 0.5 万，暂休不计）", "-" + d.salary + " 万", "sr-minus"]);
      if (d.top7Count > 0) rows.push(["总选TOP7分成（" + d.top7Count + " 人）", "-" + d.top7 + " 万", "sr-minus"]);
      if (d.branchCost > 0) rows.push(["分团维系·分团工资（" + d.brCount + " 人）", "-" + d.branchCost + " 万", "sr-minus"]);
      if (d.jpCost > 0) rows.push(["日本模式 · 日方授权分成", "-" + d.jpCost + " 万", "sr-minus"]);   // 【日本模式】复刻线进行中成本上浮（分手后消失）
      /* 【生活中心宿舍（用户口径 2026-12-20）】宿舍月维护费（本部+各分团，按间计费） */
      if (d.dormCost > 0) {
        const dormN = ((st.flags.dorm ? st.flags.dorm.rooms.length : 0)
          + Object.keys(st.flags.dormBr || {}).reduce((n, k) => n + st.flags.dormBr[k].rooms.length, 0));
        rows.push(["生活中心宿舍（" + dormN + " 间）", "-" + d.dormCost + " 万", "sr-minus"]);
      }
      rows.push(["固定运营支出", "-" + d.fixed + " 万", "sr-minus"]);
    } else {
      rows.push(["固定运营支出", "-" + step.expense + " 万", "sr-minus"]);
    }
    rows.push(
      ["本月净收支", (step.net >= 0 ? "+" : "") + step.net + " 万", step.net >= 0 ? "sr-plus" : "sr-minus"],
      ["账面资金", step.money + " 万", ""],
    );
    for (const [k, v, cls] of rows) {
      const r = this.el("div", "settle-row");
      r.appendChild(this.el("span", "", k));
      const val = this.el("span", "sr-val " + cls, v);
      r.appendChild(val);
      c.appendChild(r);
    }
    if (step.money <= 60) c.appendChild(this.el("p", "modal-text", "⚠ 资金见底了——再这样下去，董事会要请你喝茶了。"));
    const btn = this.el("button", "btn btn-primary modal-close", "知道了");
    btn.onclick = () => { this.closeModal(); next(); };
    c.appendChild(btn);
    this.modal(c);
  },

  /* 通用 VN 事件弹窗（含 choices 分支）：逐页点击推进，末页出选项/继续 */
  stepVN(step, next) {
    /* 【来电模拟（2026-XX）】step.call 配置时先走来电界面：
       · 通话内拍板（call.choices）→ 结算文本/公共剧情在通话内播完，直接进入下一步；
       · 通话内不拍板 → 挂断后按普通事件卡继续（剩余剧情 + 选项）。
       含点将窗（pickMode）的事件不走来电路径（通话界面承载不了点将交互）。 */
    if (step.call && !(step.choices || []).some(ch => ch.pickMode)) {
      const call = step.call;
      this.showCallSim({
        mode: call.mode, caller: call.caller, sub: call.sub || "", complaint: call.complaint || "",
        pages: call.pages || step.pages || [],   // call.pages 不填时全部事件页进通话
        refreshBoard: true,   // 月度流程：拒接回拨等待期间刷出经营界面，允许玩家继续其他操作
        choices: call.choices ? (step.choices || []).map(ch => ({
          label: ch.label, hint: ch.hint, gate: ch.gate,
          run: () => { const rt = ch.run(); Game.logTermChoice(step.title, ch.label); return rt; },
        })) : null,
        after: call.choices ? (step.after || []) : [],
      }, () => {
        if (call.choices) { if (next) next(); return; }   // 通话内已拍板
        delete step.call;
        if (!(step.pages || []).length && !(step.choices || []).length) { if (next) next(); return; }
        this.stepVN(step, next);   // 挂断后：剩余剧情 + 选项走普通事件卡
      });
      return;
    }
    const pages = step.pages.slice();
    const c = this.card(step.title || "", "");
    const body = this.el("div", "vn-body");
    body.style.minHeight = "auto";
    body.style.padding = "0 0 6px";
    c.appendChild(body);
    this.modal(c);

    let idx = 0;
    const finish = () => { this.closeModal(); if (next) next(); };

    const showEnd = () => {
      body.innerHTML = "";
      body.onclick = null;
      if (step.choices && step.choices.length) {
        const box = this.el("div", "vn-choices");
        for (const ch of step.choices) {
          if (ch.gate === false) continue;
          /* hint 支持函数形式（动态文本，如 2016 团建链按磨合度点名队伍） */
          const hintTxt = typeof ch.hint === "function" ? ch.hint(Game.st) : (ch.hint || "");
          const b = this.el("button", "vn-choice", ch.label + (hintTxt ? "　—— " + hintTxt : ""));
          b.onclick = (e) => {
            e.stopPropagation();
            /* 特殊交互：pickMode="sii5" → Team SII 五人选将窗（宫泽佐江毕业公演）
                          pickMode="sii5m" → Team SII 五人选将窗（玛莉亚东京毕业公演）
                          pickMode="pioneer6" → 开拓者六人点将窗（2017 移籍名单） */
            if (ch.pickMode === "zhumeng16") {
              this.closeModal();
              this.showZhumeng16Picker(finish);   // 《纯洁心灵·逐梦演艺圈》MV 队伍点将窗（2016·3月）
              return;
            }
            if (ch.pickMode === "sii5") {
              this.closeModal();
              this.showSIIInvitePicker(finish);
              return;
            }
            if (ch.pickMode === "sii5m") {
              this.closeModal();
              this.showMariaInvitePicker(finish);
              return;
            }
            if (ch.pickMode === "pioneer6") {
              this.closeModal();
              this.showPioneerPicker(finish);
              return;
            }
            if (ch.pickMode === "kohaku5") {
              this.closeModal();
              this.showKohakuPicker(finish);
              return;
            }
            if (ch.pickMode === "kitahara5") {
              this.closeModal();
              this.showKitaharaPicker(finish);   // 北原里英东京毕业公演赴日名单（2018 复刻路线专属）
              return;
            }
            if (ch.pickMode === "show19both") {
              this.closeModal();
              this.showShow19Picker("T", null, pickedT => {
                this.showShow19Picker("I", pickedT.ids || [], pickedI => {
                  const res = Game.show19Finalize("both", pickedT, pickedI);
                  this.renderGame();
                  this.toast(res.text);
                  if (finish) finish();
                });
              });
              return;
            }
            if (ch.pickMode === "show19one") {
              this.closeModal();
              this.showShow19OnePicker(finish);
              return;
            }
            if (ch.pickMode === "asiafest7") {
              this.closeModal();
              this.showAsiaFest19Picker(finish);   // AKB48亚洲盛典（2019 复刻线）：曼谷远征七人名单
              return;
            }
            if (ch.pickMode === "guofeng18") {
              this.closeModal();
              this.showGuofeng18Picker(finish);   // 《国风美少年》（2018）：内推名额单人点将
              return;
            }
            if (ch.pickMode === "ckt26sub") {
              this.closeModal();
              this.showCkt26SubPicker(finish);   // 浙江卫视录制顶替（2026·12月曹可甜缺勤案）：单人点将
              return;
            }
            if (ch.pickMode === "zjy16t") {
              this.closeModal();
              this.showZjy16TPicker(finish);   // NⅢ舞蹈教师风波（2016）：替换教师点将
              return;
            }
            if (ch.pickMode === "brstage16") {
              this.closeModal();
              this.showBrStage16Picker(finish);   // 分团三队公演安排（2016·8月）：Team Z / Team J 各选一套
              return;
            }
            if (ch.pickMode === "ho2pick") {
              this.closeModal();
              this.showUnit18Picker("HO2", finish);
              return;
            }
            if (ch.pickMode === "bluevpick") {
              this.closeModal();
              this.showUnit18Picker("BlueV", finish);
              return;
            }
            if (ch.pickMode === "demoonpick") {
              this.closeModal();
              this.showDemoon19Picker(finish);   // DEMOON 成军点将窗（2019 通用·官方钦点，七人）
              return;
            }
            if (ch.pickMode === "unitFill20") {
              this.closeModal();
              this.showUnitFill20Picker(finish); // 小分队补员链式点将窗（2020 通用·疫情固粉）
              return;
            }
            if (ch.pickMode === "aw9pick") {
              this.closeModal();
              this.showAW9Picker(finish);        // 电商女团浪彩少女AW9 预备役点将窗（2020·9月）
              return;
            }
            if (ch.pickMode === "ranye20") {
              this.closeModal();
              this.showRanyePicker(ch.value === "cast2" ? 2 : 1, finish);   // 《燃野少年的天空》选角窗（2020·11月，cast2=争取到 2 个配角 / cast1=龙套历练 1 人）
              return;
            }
            if (ch.pickMode === "bej20") {
              this.closeModal();
              this.showBej20Picker(finish);      // BEJ48 解散编号·逐人拍板窗（2020·9月）
              return;
            }
            if (ch.pickMode === "gnzreorg20") {
              this.closeModal();
              this.showGnzReorg20Picker(finish); // GNZ48 首次分团内大重组窗（2020·10月）
              return;
            }
            if (ch.pickMode === "gnzreorg23") {
              this.closeModal();
              this.showGnzReorg23Picker(finish); // GNZ48 组阁窗（2023·恢复旗号次月来电，必须完成）
              return;
            }
            if (ch.pickMode === "zjr23reorg") {
              this.closeModal();
              this.showZjrReorg23Picker(finish); // 赵佳蕊挽留承诺·所在团体组阁窗（2023·10月，必须完成）
              return;
            }
            if (ch.pickMode === "cgt23squad") {
              this.closeModal();
              this.showCgt23SquadPicker(finish); // CGT48 自主招募成员分队窗（2023·总监兼任，必须完成）
              return;
            }
            if (ch.pickMode === "cgt23draft") {
              this.closeModal();
              this.showCgt23DraftPicker(finish); // CGT48 引援窗（本部与各分团各一人，必须完成）
              return;
            }
            if (ch.pickMode === "yx24pick") {
              this.closeModal();
              this.showYx24Picker(finish);       // 2024 游学计划：预备生兼任 BEJ48 拍板窗（必须完成）
              return;
            }
            /* 【2025 主线一】影视部停用·成员安置窗（修复漏接：pickMode film25pick 未路由
               → 点了没窗，直接落 ch.run() 空转）；落地在 Game.applyFilm25 */
            if (ch.pickMode === "film25pick") {
              this.closeModal();
              this.showFilm25Picker(finish);
              return;
            }
            if (ch.pickMode === "yx25pick") {
              this.closeModal();
              this.showYx25Picker(finish);       // 2025 游学扩展：预备生兼任分团拍板窗（必须完成）
              return;
            }
            if (ch.pickMode === "ge20branch1") {
              this.closeModal();
              this.showGe20Branch1Picker(finish); // 2020总选新机制：分团TOP1兼任本部安排窗
              return;
            }
            if (ch.pickMode === "ge20idft") {
              this.closeModal();
              this.showGe20IdftPicker(finish);    // 2020总选新机制：入榜IDFT升格移籍拍板窗
              return;
            }
            if (ch.pickMode === "reorg18") {
              this.closeModal();
              this.showReorg18Picker(finish);   // 组阁编制会（2018 主线①，两阶段）
              return;
            }
            if (ch.pickMode === "reorg19") {
              this.closeModal();
              this.showReorg19Picker(finish);   // 二次组阁编制会（2019 主线②，两阶段）
              return;
            }
            if (ch.pickMode === "recruit19") {
              this.closeModal();
              this.showRecruit19Picker(finish); // 年度招新拍板窗（2019 主线③）
              return;
            }
            if (ch.pickMode === "cgtPromote") {
              this.closeModal();
              this.showCgtPromotePicker(finish);
              return;
            }
            if (ch.pickMode === "p23Promote") {
              this.closeModal();
              this.showP23PromotePicker(finish);
              return;
            }
            if (ch.pickMode === "p23Review26") {
              this.closeModal();
              this.showP23ReviewPicker(finish);   // 【2026·2月】二十三期三人综合评定逐人拍板窗
              return;
            }
            if (ch.pickMode === "prepStagePromote") {
              this.closeModal();
              this.showPrepStagePromotePicker(finish);
              return;
            }
            if (ch.pickMode === "pickGen2") {
              this.closeModal();
              this.showGen2Picker(finish);   // 【2021】二期生/赵嘉敏安置逐人拍板窗（同一期生口径）
              return;
            }
            if (ch.pickMode === "pickGen324") {
              this.closeModal();
              this.showGen324Picker(finish);   // 【2024】三期生安置逐人拍板窗（同一期二期生口径，含分团在籍）
              return;
            }
            if (ch.pickMode === "pickGrad24") {
              this.closeModal();
              this.showGrad24Picker(finish);   // 【2024】毕业安置四人逐人拍板窗（仅本部或兼任其所在分团者）
              return;
            }
            if (ch.pickMode === "pickGrad25") {
              this.closeModal();
              this.showGrad25Picker(finish);   // 【2025·4月】毕业安置八人逐人拍板窗（同 grad24 口径）
              return;
            }
            if (ch.pickMode === "pickGrad30") {
              this.closeModal();
              this.showGrad30Picker(finish);   // 【全线通用·30岁毕业安置】年满三十仍在籍成员逐人拍板窗
              return;
            }
            if (ch.pickMode === "pickTrio24") {
              this.closeModal();
              this.showTrio24Picker(finish);   // 【2024】三人合约安置逐人拍板窗（同三期生安置同月同口径，含分团在籍）
              return;
            }
            if (ch.pickMode === "reorg20") {
              this.closeModal();
              this.showReorg20Picker();
              return;
            }
            let resultText = ch.run();
            /* 【防御（2026-12-23）】effect 若返回结算对象 {text,tone}，归一化取 text——
               引擎 run 包装器已归一化，此处对未经 buildEventStep 构造的直连 step 兜底 */
            if (resultText && typeof resultText === "object" && typeof resultText.text === "string") resultText = resultText.text;
            // 选择结果作为一段旁白接着播放（再接事件 after 公共剧情），播完再结束本事件
            Game.logTermChoice(step.title, ch.label);   // 总结任期：抉择记录（事件名 + 所选项）
            this.closeModal();
            this.stepVN({ title: "——", pages: [{ nar: true, t: Game.fmt(resultText) }].concat(step.after || []) }, finish);
          };
          box.appendChild(b);
        }
        body.appendChild(box);
      } else {
        const btn = this.el("button", "btn btn-primary modal-close", "继续");
        btn.onclick = finish;
        body.appendChild(btn);
      }
    };

    const renderPage = () => {
      body.innerHTML = "";
      const p = pages[idx];
      if (p.nar) {
        body.appendChild(this.el("div", "vn-text narration", p.t));
      } else {
        const wrap = this.el("div", "vn-page");
        wrap.appendChild(this.el("span", "vn-speaker " + (p.cls || ""), p.s));
        wrap.appendChild(this.el("div", "vn-text", p.t));
        body.appendChild(wrap);
      }
      body.appendChild(this.el("div", "vn-hint", idx < pages.length - 1 ? "点击继续 ▼" : ""));
      body.onclick = () => {
        if (idx < pages.length - 1) { idx++; renderPage(); }
        else showEnd();
      };
    };
    renderPage();
  },

  /* 榜单单行排名（名次 + 队徽 + 姓名 + 展示用票数）——总选/速报/中报共用，公开方式同源 */
  geRankRows(list) {
    const box = this.el("div", "ge-list");
    for (const r of list) {
      const row = this.el("div", "settle-row");
      row.appendChild(this.el("span", "", "第" + r.rank + "名"));
      const right = this.el("span", "sr-val" + (r.rank === 1 ? " sr-plus" : ""), "");
      right.appendChild(this.el("span", "team-badge tb-" + r.team, r.team));
      right.appendChild(document.createTextNode(r.name));
      right.appendChild(this.el("span", "ge-votes", "　" + (r.votes / 10000).toFixed(1) + " 万票"));
      row.appendChild(right);
      box.appendChild(row);
    }
    return box;
  },

  /* 总选速报（5月）/ 中报（6月）——公开方式同当年总选 */
  stepGeInterim(step, next) {
    const c = this.card(step.title, step.sub || "速报与中报：最终总选的风向标");
    c.appendChild(this.el("p", "ge-sub", "═══ 公开前" + (step.list ? step.list.length : 0) + "名 ═══"));
    c.appendChild(this.geRankRows(step.list || []));
    c.appendChild(this.el("p", "modal-text", "速报/中报收入 " + step.money + " 万已入账；最终总选结算时将扣除，不会重复获取。"));
    const btn = this.el("button", "btn btn-primary modal-close", "收下榜单");
    btn.onclick = () => {
      this.closeModal();
      this.stepVN({ title: "——", pages: step.pagesAfter || [] }, next);
    };
    c.appendChild(btn);
    this.modal(c);
  },

  /* 总选举结果 */
  stepGEResult(step, next) {
    const c = this.card(step.title, "打投、应援与一年的经营，都压在这串名字上");

    /* 完整 TOP48 总名单（滚动；组队制为 TOP33，口径由引擎按当年总选给出） */
    c.appendChild(this.el("p", "ge-sub", "═══ TOP" + (step.top48 ? step.top48.length : 48) + " 总名单 ═══"));
    c.appendChild(this.geRankRows(step.top48 || []));

    /* 分团 TOP7（【用户口径 2026-12-03】按实际分团建立情况动态显示——branchTop7
       为引擎按在册分团动态收集；旧存档/旧键 bejTop7/gnzTop7 兜底） */
    const br7 = (step.branchTop7 && step.branchTop7.length) ? step.branchTop7 : [];
    const legacy7 = [];
    if (!br7.length) {
      if (step.bejTop7 && step.bejTop7.length) legacy7.push({ team: "BEJ48", names: step.bejTop7 });
      if (step.gnzTop7 && step.gnzTop7.length) legacy7.push({ team: "GNZ48", names: step.gnzTop7 });
    }
    for (const bt of br7.length ? br7 : legacy7) {
      c.appendChild(this.el("p", "ge-sub", bt.team + " TOP7"));
      const b = this.el("div", "ge-top7");
      bt.names.forEach((n, i) => b.appendChild(this.el("span", "ge-chip", (i + 1) + ". " + n)));
      c.appendChild(b);
    }
    /* 【传统总选·新人TOP7（用户口径 2026-XX）】2021 起传统总选展示：
       含分团的全团范围，入团不满一年算新人，按人气取 7 */
    if (step.newTop7 && step.newTop7.length) {
      c.appendChild(this.el("p", "ge-sub", "新人 TOP7（入团不满一年 · 含分团）"));
      const nb = this.el("div", "ge-top7");
      step.newTop7.forEach((n, i) => nb.appendChild(this.el("span", "ge-chip", (i + 1) + ". " + n)));
      c.appendChild(nb);
    }

    c.appendChild(this.el("p", "modal-text", "打投与门票为账面带来 " + step.money + " 万收入，全团热度大涨。"
      + (step.interimDeduct ? "（已扣减速报/中报先期入账 " + step.interimDeduct + " 万，不重复计收）" : "")));
    const btn = this.el("button", "btn btn-primary modal-close", "见证这一夜");
    btn.onclick = () => {
      this.closeModal();
      this.stepVN({ title: "总选举之夜", pages: step.pagesAfter }, next);
    };
    c.appendChild(btn);
    this.modal(c);
  },

  /* 金曲大赏结果 */
  stepRTResult(step, next) {
    const tierText = { great: "大成功 —— 全场手机灯海，年度舞台没有之一", good: "成功 —— 稳稳的收官，口碑票房双收", normal: "平淡 —— 有惊无险地唱到了最后" }[step.tier];
    const c = this.card(step.title, step.score == null ? "本年不设评审（舞台照常落幕）" : "舞台质量评价：" + step.score + " / 100");
    c.appendChild(this.el("p", "modal-text", tierText + "\n\n门票与周边为账面带来 " + step.money + " 万。"));
    /* 【2016~2019】年度金曲榜单（前三锁史实；4名以外按人气生成；2019 为前8+队歌第一） */
    const gs = step.gold || Game.st.goldSongs;
    if (gs && gs.list) {
      const rows = gs.list.slice().sort((a, b) => (a.last ? 1 : 0) - (b.last ? 1 : 0) || a.rank - b.rank);
      const box = this.el("div", "modal-text");
      box.appendChild(this.el("p", "", "—— 年度金曲榜单 ——"));
      for (const e of rows) {
        box.appendChild(this.el("p", "", e.rank + ".《" + e.song + "》" + Game.goldCastText(e.cast) + (e.tag ? "（" + e.tag + "）" : "")));
      }
      c.appendChild(box);
    }
    const btn = this.el("button", "btn btn-primary modal-close", "落幕");
    btn.onclick = () => {
      this.closeModal();
      this.stepVN({ title: "——", pages: step.pagesAfter }, next);
    };
    c.appendChild(btn);
    this.modal(c);
  },

  /* 年度结算页——金曲榜首摘要（2016~2019） */
  goldTopText(st) {
    if (!st.goldSongs) return "—";
    const t = st.goldSongs.list.find(e => e.rank === 1) || st.goldSongs.list[0];
    return "《" + t.song + "》" + Game.goldCastText(t.cast) + (t.tag ? "（" + t.tag + "）" : "");
  },

  /* ---------------- 标题 / 开局 ---------------- */

  initTitle() {
    this.$("btn-new").onclick = () => this.showStart();
    /* 读档入口：有存档时显示存档详情卡（年代/进度/资金），点击载入 */
    const cont = this.$("btn-continue");
    let info = null;
    try {
      let raw = localStorage.getItem(Game.SAVE_KEY);
      if (!raw) raw = localStorage.getItem(Game.BACKUP_KEY);   // 主档缺失 → 备份
      if (raw) info = JSON.parse(raw);
    } catch (e) { info = null; }
    const eraName = info && info.era === "2027" ? "大河新篇"
      : info && info.era === "2026" ? "革新征程"
      : info && info.era === "2025" ? "启航"
      : info && info.era === "2024" ? "焕新"
      : info && info.era === "2023" ? "交棒"
      : info && info.era === "2022" ? "元宇宙"
      : info && info.era === "2021" ? "春潮"
      : info && info.era === "2017" ? "本部新章" : "开辟分团";
    const ok = !!info && Game.hasSave();
    cont.classList.toggle("hidden", !ok);
    if (ok) {
      this.$("sc-line1").textContent = "读取存档 · " + info.era + "「" + eraName + "」线";
      this.$("sc-line2").textContent = info.year + "年" + info.month + "月 · 资金 " + info.money + " 万 · 热度 " + info.heat + " · 士气 " + info.morale;
    }
    cont.onclick = () => {
      const st = Game.load();
      if (!st) { this.toast("存档读取失败（版本不符或已损坏）"); return; }
      this.enterGame(false);
    };
    /* 「从存档码导入」常驻（无存档时它是找回进度的入口之一） */
    const imp = this.$("btn-import-title");
    imp.classList.remove("hidden");
    imp.onclick = () => {
      this.showCodeModal({
        title: "导入存档码",
        sub: "粘贴之前导出的存档码（以 SG48V1. 开头），确认后即可从标题页读档。",
        code: "",
        readonly: false,
        confirmLabel: "确认导入",
        onConfirm: (ta, close) => {
          const r = Game.importCode(ta.value);
          this.toast(r.msg);
          if (r.ok) { close(); this.showTitle(); }   // 重新初始化标题页，读档卡随即出现
        },
      });
    };
    /* 「从文件恢复进度」常驻（实测 360 本地打开不保留 localStorage，文件是最可靠兜底） */
    this.$("btn-file-title").classList.remove("hidden");
    this.$("btn-file-title").onclick = () => this.pickSaveFile(() => { this.showTitle(); this.toast("进度已从文件恢复，请点「读取存档」继续"); });
  },

  /* 保存进度为文件（触发浏览器下载 .sg48save）；file:// 下可用 */
  downloadSaveFile() {
    const f = Game.exportSaveFile();
    if (!f) { this.toast("还没有可导出的存档"); return; }
    try {
      const blob = new Blob([f.text], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url; a.download = f.name;
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      this.toast("已下载存档文件：" + f.name + "（请勿改名后缀）");
    } catch (e) { this.toast("下载失败，请改用「导出存档码」"); }
  },

  /* 【快速通道·存档直读】导出当前内存盘面存档（年末结算画面/结局界面按钮用） */
  downloadCurrentSaveFile() {
    const f = Game.exportCurrentSaveFile();
    if (!f) { this.toast("当前无盘面可导出"); return; }
    try {
      const blob = new Blob([f.text], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url; a.download = f.name;
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      this.toast("已下载存档文件：" + f.name + "（请勿改名后缀）");
    } catch (e) { this.toast("下载失败"); }
  },

  /* 结算画面·导出存档按钮 + 快速通道提示（showEnding 年度结算画面挂载） */
  appendSaveExportButtons(container) {
    container.appendChild(this.el("p", "modal-text",
      "💡 可先「导出存档」保存本年年末实况：下一年走快速通道开局时，可直接读取本档（跳过模拟与补选，继承决策旗标、数值与成员卡——避免快速通道模拟带来的花名册偏差）。"));
    const btnExport = this.el("button", "btn btn-ghost", "导出存档（下一年快速通道可读取）");
    btnExport.onclick = () => this.downloadCurrentSaveFile();
    container.appendChild(btnExport);
  },

  /* 弹出文件选择器并读回存档文件；done 在成功后回调 */
  pickSaveFile(done) {
    const input = this.$("save-file-input");
    input.onchange = () => {
      const file = input.files && input.files[0];
      input.value = "";   // 允许重复选择同一文件
      if (!file) return;
      const reader = new FileReader();
      reader.onload = () => {
        const r = Game.importSaveText(String(reader.result), "进度已从文件恢复");
        this.toast(r.msg);
        if (r.ok && done) done();
      };
      reader.readAsText(file);
    };
    input.click();
  },

  showStart() {
    this.showScreen("screen-start");
    this._pickedEra = null;
    /* 【经营模式（用户口径 2026-12-22）】开局模式切换：剧情模式（默认）/ 经营模式
       （序章简报+事件概括+难度提升）。每次进开局界面重置为剧情模式。 */
    this._bizMode = false;
    const modeStory = this.$("btn-mode-story"), modeBiz = this.$("btn-mode-biz");
    if (modeStory && modeBiz) {
      modeStory.classList.add("selected"); modeBiz.classList.remove("selected");
      modeStory.onclick = () => { this._bizMode = false; modeStory.classList.add("selected"); modeBiz.classList.remove("selected"); };
      modeBiz.onclick = () => { this._bizMode = true; modeBiz.classList.add("selected"); modeStory.classList.remove("selected"); };
    }
    this.$("btn-start-game").disabled = true;
    this.$("btn-start-game").onclick = () => this.startPrologue();
    this.$("btn-back-title").onclick = () => this.showTitle();
    this.$("input-name").value = "";
    /* 【入口调整（用户口径 2026-12-03 批次）】开局入口：2016 为完整线；2026 归入快速通道
       菜单（直接开局仍执行建卡与序章）；自 2025 线结算画面「进入下一年」可继承存档进入
       2026（carryTo2026，建卡与序章不再执行）。 */
    const MAIN = ["2016"];
    const FAST_YEARS = ["2017", "2018", "2019", "2020", "2021", "2022", "2023", "2024", "2025", "2026", "2027"];
    const cards = {};
    for (const e of MAIN) {
      cards[e] = this.$("era-card-" + e);
      cards[e].classList.remove("selected");
      cards[e].onclick = () => pick(e);
    }
    cards.fast = this.$("era-card-fast");
    cards.fast.classList.remove("selected");
    cards.fast.onclick = () => this.showFastEraMenu(FAST_YEARS, pick);
    this.$("fast-track-warn").classList.add("hidden");
    const pick = era => {
      this._pickedEra = era;
      cards.fast.classList.toggle("selected", FAST_YEARS.indexOf(era) >= 0);
      for (const e of MAIN) cards[e].classList.toggle("selected", e === era);
      this.$("fast-track-warn").classList.toggle("hidden", FAST_YEARS.indexOf(era) < 0);
      this.$("btn-start-game").disabled = this.$("input-name").value.trim() === "";
    };
  },

  /* 【快速通道】二级菜单：并入所有快速通道年份（2017/2018/2019/2027，v0.13.11）。
     选定后回填主界面选中态（快速入口卡亮起 + 显示快速通道警示）；
     实际开局仍走 startPrologue → showFastTrackChoices 补选 → Game.newGameFast。 */
  showFastEraMenu(years, onPick) {
    const INFO = {
      "2017": { name: "本部新章", desc: "双团开设、卫视联动、原创公演。跳过 2016「开辟分团」的剧情。" },
      "2018": { name: "星阵重列", desc: "全团组阁、预备生汇报公演、鹅厂选秀。跳过 2016–2017 的剧情。" },
      "2019": { name: "双岸", desc: "TEB48 跨海筹建、二次组阁、限定团成团。跳过 2016–2018 的剧情。" },
      "2020": { name: "共渡", desc: "疫情停摆、分团安置、云公演、BEJ48 编号谢幕。跳过 2016–2019 的剧情。" },
      "2021": { name: "春潮", desc: "电商直播、疫苗接种、海外选秀、最佳拍档。跳过 2016–2020 的剧情。" },
      "2022": { name: "元宇宙", desc: "元宇宙概念、十周年演唱会、青春盛典/最佳拍档第二季。跳过 2016–2021 的剧情。" },
      "2023": { name: "交棒", desc: "开源节流、虚拟常态化、成都丝芭、恢复旗号、最佳拍档第三季。跳过 2016–2022 的剧情。" },
      "2024": { name: "焕新", desc: "董事会组建、猎星少女、拍档收官季与总选改革、AIGC 探路。跳过 2016–2023 的剧情。" },
      "2025": { name: "启航", desc: "影视部停用与成员安置、粉丝平台更新、香港总选考察。跳过 2016–2024 的剧情。" },
      "2026": { name: "革新征程", desc: "临危受命：末位淘汰、CGT48 去留、鞠婧祎合约风波。跳过 2016–2025 的剧情（直接开局仍执行 2026 建卡与序章；想继承前作经营请自 2025 线结算画面「进入下一年」）。" },
      "2027": { name: "大河新篇", desc: "WHN48 武汉落地、影视部焕新。跳过 2026「革新征程」的剧情。" },
    };
    const c = this.card("快速通道 · 选择开局年份",
      "从中间年份开局将跳过此前年份的剧情——选定年份后，开局前还需补选影响当年的关键决策（按史实默认预选）。想完整体验请选 2016 开局；2026 可自 2025 线结算画面继承进入。");
    /* 快速通道风险警示（2026-10 用户口径）：花名册错乱/未知 bug 等，推荐从头经营 */
    c.appendChild(this.el("div", "fast-warn",
      "⚠ 使用快速通道可能导致花名册错乱、未知 bug 增加等情况——推荐玩家从头开始经营（2016 / 2026 开局），快速通道仅供作者实测与已通关前作的玩家使用。"));
    const box = this.el("div", "modal-choices ft-group");
    for (const y of years) {
      const info = INFO[y];
      const b = this.el("button", "ft-opt", "");
      b.innerHTML = "<b>" + y + " · " + info.name + "</b><span>⚡ " + info.desc + "</span>";
      b.onclick = () => {
        this.closeModal();
        onPick(y);
      };
      box.appendChild(b);
    }
    c.appendChild(box);
    const cancel = this.el("button", "btn btn-ghost modal-close", "返回");
    cancel.onclick = () => this.closeModal();
    c.appendChild(cancel);
    this.modal(c);
  },

  startPrologue() {
    const name = this.$("input-name").value.trim();
    if (!name) { this.toast("先写下你的名字吧"); return; }
    /* 快速通道：开局前补选影响当年的关键决策（缺失决策按史实默认），再伪造年末实况交接
       （2023 在列——与 showStart 的 FAST_YEARS / showFastEraMenu 的 INFO 对齐，漏列=选 2023 后
       「请选择一个开局年代」无法开局，2026-XX 修复） */
    const FAST = ["2017", "2018", "2019", "2020", "2021", "2022", "2023", "2024", "2025", "2027"];
    if (this._pickedEra !== "2016" && this._pickedEra !== "2026" && FAST.indexOf(this._pickedEra) < 0) {
      this.toast("请选择一个开局年代"); return;
    }
    if (FAST.indexOf(this._pickedEra) >= 0) {
      const era = this._pickedEra;
      this.showFastTrackChoices(era, name, choices => {
        Game.newGameFast(name, era, choices);
        this.enterAfterStart();
      });
      return;
    }
    if (this._pickedEra === "2026") {
      /* 【2026 快速通道·存档直读（用户口径 2026-XX）】2026 归入快速通道菜单但为直接开局
         年份（无补选组，不伪造前史）——仍经补选窗承载「读取前一年（2025 年末）存档开局」
         入口（loadFastFromSave → carryTo2026 全量继承决策旗标/数值/成员卡）；
         确认按钮=全新盘面直接开局（建卡与序章照常执行）。 */
      const era26 = this._pickedEra;
      this.showFastTrackChoices(era26, name, () => {
        Game.newGame(name, null, era26);
        this.enterAfterStart();
      });
      return;
    }
    Game.newGame(name, null, this._pickedEra);
    this.enterAfterStart();
  },

  /* 【经营模式（用户口径 2026-12-22）】开局后分流：剧情模式走完整序章；
     经营模式先做开局初始化（资金×0.7 等特则）再走「开局简报」（序章跳过）。 */
  enterAfterStart() {
    if (this._bizMode) {
      Game.applyBizInit(Game.st);
      this.showPrologueBiz();
    } else {
      this.showPrologue();
    }
  },

  /* 【经营模式·开局简报（用户口径 2026-12-22）】序章剧情跳过：单卡呈现「情况简述 +
     本年主线告知 + 经营特则说明」→（序章含路线抉择的年代线）逐轮概括式拍板
     （只出场景名+选项+hint，无剧情页）→ 进入经营主界面。管理风格加成跳过。 */
  showPrologueBiz() {
    const st = Game.st;
    const brief = Game.BIZ_BRIEF[st.era] || { situation: "", mains: [] };
    const c = this.card("经营模式 · 开局简报（" + st.era + " 年）", brief.situation);
    const list = this.el("div", "biz-brief-list");
    for (const m of brief.mains) list.appendChild(this.el("div", "biz-mainline", m));
    c.appendChild(list);
    c.appendChild(this.el("p", "modal-text",
      "经营模式：序章已跳过，月度事件以「简报」呈现（选项效果照常结算）；来电界面保持原样。"
      + "经营特则：开局资金×" + Game.BIZ.START_MONEY_RATE + "、月收入×" + Game.BIZ.INCOME_RATE
      + "、月支出×" + Game.BIZ.EXPENSE_RATE + "。"));
    const btn = this.el("button", "btn btn-primary modal-close", "开始经营 →");
    btn.onclick = () => { this.closeModal(); this.bizPathChoices(() => this.enterGame(true)); };
    c.appendChild(btn);
    this.modal(c);
  },

  /* 【经营模式】序章路线抉择的概括式拍板（pro.pathChoices 多轮 / pathChoice 单轮）：
     每轮一张卡（场景名 + 选项 + hint），登记 tag / 抉择记录 / apply 落地与完整序章同构。
     proOverride【2026-12-26】：外部传入序章对象（2025→2026 继承入口传 prologue26Carry
     ——CGT 路线抉择照走，缺省取本线 prologue）。 */
  bizPathChoices(onDone, proOverride) {
    const st = Game.st;
    const pro = proOverride || Game.prologueOf(st.era);
    const rounds = [];
    if (pro.pathChoices && pro.pathChoices.length) rounds.push(...pro.pathChoices);
    else if (pro.pathChoice) rounds.push(pro.pathChoice);
    const runRound = (i) => {
      if (i >= rounds.length) { if (onDone) onDone(); return; }
      const pc = rounds[i];
      if (pc.gate && !pc.gate(st)) { runRound(i + 1); return; }
      const label = typeof pc.sceneLabel === "function" ? pc.sceneLabel(st) : (pc.sceneLabel || "经营决策");
      const c = this.card(label, "（经营模式 · 概括拍板）请定夺：");
      const box = this.el("div", "modal-choices");
      let any = false;
      for (const ch of pc.choices) {
        if (ch.gate && !ch.gate(st)) continue;
        any = true;
        const hintTxt = typeof ch.hint === "function" ? ch.hint(st) : (ch.hint || "");
        const b = this.el("button", "vn-choice", ch.label + (hintTxt ? "　—— " + hintTxt : ""));
        b.onclick = (e) => {
          e.stopPropagation();
          if (ch.tag) Game.recordDecision(ch.tag, ch.value !== undefined ? ch.value : ch.id);
          Game.logTermChoice(label, ch.label);
          let rt = ch.apply(st);
          /* 【防御（2026-12-23）】apply 返回结算对象 {text,tone} 时归一化取 text */
          if (rt && typeof rt === "object" && typeof rt.text === "string") rt = rt.text;
          this.closeModal();
          if (rt) this.toast(rt);
          runRound(i + 1);
        };
        box.appendChild(b);
      }
      if (!any) { runRound(i + 1); return; }
      c.appendChild(box);
      this.modal(c);
    };
    runRound(0);
  },

  /* 【快速通道】中途年份开局的决策补选窗：按年代列出影响当年的关键决策组，
     每组单选、按史实默认预选；确认后交 Game.newGameFast 伪造年末实况并走真实交接。 */
  showFastTrackChoices(era, name, onDone) {
    const GROUPS = {
      "2017": [
        { key: "branchPost", title: "2016 年末 · 你的下一站（分团兼任）", def: "none", opts: [
          { v: "none", label: "婉拒调任，专注上海总部", d: "不加兼任，先守好本部（默认）" },
          { v: "GNZ48", label: "出任 GNZ48（广州）运营总监", d: "解锁 2017 分团线·广州篇（周马交接）" },
          { v: "CKG48", label: "调任 CKG48（重庆）运营总监", d: "解锁 2017 分团线·重庆篇（孟波交接）" },
          { v: "BEJ48", label: "出任 BEJ48（北京）运营总监", d: "解锁 2017 分团线·北京篇" },
          { v: "SHY48", label: "出任 SHY48（沈阳）运营总监", d: "含开拓者六人（快速通道按人气自动点定）" },
        ] },
        { key: "zhaoMin", title: "2016 年 6 月 · 赵嘉敏的学业与舞台", def: "rest", opts: [
          { v: "rest", label: "保留合约，批准暂休", d: "史实路线（默认）：2017 年 9 月触发后续事件" },
          { v: "study", label: "支持她专注学业（延迟毕业年限）", d: "2017 年 9 月学成归队、恢复在籍" },
          { v: "terminate", label: "尊重她的学业，协商解除合约", d: "违约金+150万；赵嘉敏已离团" },
        ] },
        { key: "jpMode", title: "2016 年末 · 对日合作基调", def: "normal", opts: [
          { v: "normal", label: "正常合作（原创公演路线）", d: "默认：2017 主线⑥为四队原创公演" },
          { v: "replicate", label: "复刻模式（日方授权曲目）", d: "2017 主线⑥变为四套复刻公演；铃木玛莉亚兼任延续" },
        ] },
      ],
      "2018": [
        { key: "branchPost", title: "2016–2017 · 分团兼任（主线⑥分担对象）", def: "none", opts: [
          { v: "none", label: "无分团兼任", d: "主线⑥为「分担叶盛」（默认）" },
          { v: "BEJ48", label: "兼任 BEJ48（北京）", d: "主线⑥为「专注 BEJ48 事务」" },
          { v: "GNZ48", label: "兼任 GNZ48（广州）", d: "主线⑥为「专注 GNZ48 事务」" },
          { v: "SHY48", label: "兼任 SHY48（沈阳）", d: "含开拓者六人已随开业进驻（快速通道自动处理）" },
          { v: "CKG48", label: "兼任 CKG48（重庆）", d: "含开拓者六人已随开业进驻（快速通道自动处理）" },
        ] },
        { key: "xiiKeep18", title: "2018 年 1 月 · Team XII 的去留（张怡的请求）", def: "dissolve", opts: [
          { v: "dissolve", label: "取消 XII 编制", d: "史实路线（默认）：组阁三步完成；XII 成员全员重编；资金+20" },
          { v: "keep", label: "保留 XII 编制", d: "组阁多一步编制确认；XII 参与本次编组；士气+4" },
        ] },
        { key: "zhaoState", title: "赵嘉敏的现状（2016–2017 决策合成）", def: "freeze", opts: [
          { v: "freeze", label: "官司暂休（史实路线）", d: "2018 年 6 月合约期满毕业、专注影视" },
          { v: "study", label: "学业线：已学成归队", d: "在籍至 2020 年 10 月（后续年份实装离团）" },
          { v: "release", label: "2017 无责解约", d: "公司放弃违约金放人；已离团" },
          { v: "terminate", label: "2016 协商解约", d: "违约金已收；已离团" },
        ] },
        { key: "jpMode", title: "2016 年末 · 对日合作基调（2018 复刻路线专属内容的前提）", def: "normal", opts: [
          { v: "normal", label: "正常合作（原创公演路线）", d: "默认：2017 主线⑥为四队原创公演" },
          { v: "replicate", label: "复刻模式（日方授权曲目）", d: "解锁 2018 复刻路线专属：红白歌会中国预赛（4月）；2017 主线⑥为四套复刻公演；《双面偶像》复刻决议自动作废" },
        ] },
        { key: "shuangmian17", title: "2017 年 8 月 · 《双面偶像》复刻决议（对日基调为原创线时生效）", def: "plan", opts: [
          { v: "plan", label: "坚持复刻到本部", d: "开启 2018 主线④「复刻《双面偶像》」（默认）" },
          { v: "giveup", label: "放弃复刻", d: "2018 无复刻主线（复刻模式下此项自动作废）" },
        ] },
        { key: "gejiahui17", title: "2017 年 11 月 · 葛佳慧的辞呈", def: "promise", opts: [
          { v: "promise", label: "承诺音乐规划", d: "开启 2018 个人专辑行动；选秀自动占位（默认）" },
          { v: "release", label: "允许支付违约金解约", d: "葛佳慧已离团；无专辑线" },
        ] },
        { key: "ajiTalk", title: "2017 年 1 月 · 阿吉的方案（卫视资源）", def: "yes", opts: [
          { v: "yes", label: "和阿吉聊到深夜", d: "结识阿吉（卫视资源图谱）；2018 年 5 月他提出辞职时留任概率 75%（默认）" },
          { v: "no", label: "今天太累了，改天再约", d: "未结识阿吉；2018 年 5 月留任概率 50%" },
        ] },
      ],
      "2019": [
        { key: "branchPost", title: "2016–2018 · 分团兼任（主线⑥分担对象）", def: "none", opts: [
          { v: "none", label: "无分团兼任", d: "主线⑥为「分担叶盛」（默认）" },
          { v: "BEJ48", label: "兼任 BEJ48（北京）", d: "主线⑥为「专注 BEJ48 事务」" },
          { v: "GNZ48", label: "兼任 GNZ48（广州）", d: "主线⑥为「专注 GNZ48 事务」" },
          { v: "SHY48", label: "兼任 SHY48（沈阳）", d: "含开拓者六人已随开业进驻（快速通道自动处理）" },
          { v: "CKG48", label: "兼任 CKG48（重庆）", d: "含开拓者六人已随开业进驻（快速通道自动处理）" },
        ] },
        { key: "jpMode", title: "2016 年末 · 对日合作基调（决定 2019 复刻线/TEB48 选项）", def: "normal", opts: [
          { v: "normal", label: "正常合作（原创公演路线）", d: "2019 非复刻线：王婧主持会议、无 TEB48；保分团需年末资金 1/2" },
          { v: "replicate", label: "复刻模式（日方授权曲目）", d: "2019 复刻线：子杰主持、TEB48 提议可拍板；保分团只需年末资金 1/4（日方资助）" },
        ] },
        { key: "xiiKeep18", title: "2018 年 1 月 · Team XII 的去留（张怡的请求）", def: "dissolve", opts: [
          { v: "dissolve", label: "取消 XII 编制", d: "史实路线（默认）：2018 组阁三步完成；2019 二次组阁无 XII" },
          { v: "keep", label: "保留 XII 编制", d: "XII 参与两次编组；2019 二次组阁触发「马跃：排期爆了」文案分支" },
        ] },
        { key: "gejiahui17", title: "2017 年 11 月 · 葛佳慧的辞呈", def: "promise", opts: [
          { v: "promise", label: "承诺音乐规划", d: "2018 专辑自动发行；选秀自动占位；限定团不成团默认顺延（默认）" },
          { v: "release", label: "允许支付违约金解约", d: "葛佳慧已离团；无专辑线" },
        ] },
      ],
      "2020": [
        { key: "branchPost", title: "2016–2018 · 分团兼任（主线⑥分担对象）", def: "none", opts: [
          { v: "none", label: "无分团兼任", d: "主线⑥为「分担叶盛」（默认）" },
          { v: "BEJ48", label: "兼任 BEJ48（北京）", d: "主线⑥为「专注 BEJ48 事务」；2020-03 裁撤补偿金可拍板" },
          { v: "GNZ48", label: "兼任 GNZ48（广州）", d: "主线⑥为「专注 GNZ48 事务」；解锁 2020-10 GNZ48 大重组" },
          { v: "SHY48", label: "兼任 SHY48（沈阳）", d: "含开拓者六人已随开业进驻（快速通道自动处理）" },
          { v: "CKG48", label: "兼任 CKG48（重庆）", d: "含开拓者六人已随开业进驻（快速通道自动处理）" },
        ] },
        { key: "jpMode", title: "2016 年末 · 对日合作基调（决定 2020 主线④和平分手）", def: "normal", opts: [
          { v: "normal", label: "正常合作（原创公演路线）", d: "2020 无 TEB48 分手主线（默认）" },
          { v: "replicate", label: "复刻模式（日方授权曲目）", d: "解锁 2020 主线④「与日方和平分手」；2019 保分团只需年末资金 1/4" },
        ] },
        { key: "xiiKeep18", title: "2018 年 1 月 · Team XII 的去留（张怡的请求）", def: "dissolve", opts: [
          { v: "dissolve", label: "取消 XII 编制", d: "史实路线（默认）：2018/2019 组阁均无 XII" },
          { v: "keep", label: "保留 XII 编制", d: "XII 视同正常本部队伍参与 2020 安置/升格/编制" },
        ] },
        { key: "gejiahui17", title: "2017 年 11 月 · 葛佳慧的辞呈", def: "promise", opts: [
          { v: "promise", label: "承诺音乐规划", d: "2018 专辑已发行；限定团默认顺延（默认）" },
          { v: "release", label: "允许支付违约金解约", d: "葛佳慧已离团；无专辑线" },
        ] },
        { key: "branch19Keep", title: "2019 序章 · 分团撤资危机", def: "giveup", opts: [
          { v: "giveup", label: "放弃分团（史实路线）", d: "SHY48/CKG48 停运；未保旗成员移籍 IDFT；下放名单随撤资离团；孟波保旗按兼任口径落定（默认）" },
          { v: "keep", label: "保住分团", d: "SHY48/CKG48 在册分团卡维持原状；2020 序章需安置两团成员（主线①）；下放名单延迟至安置时离团" },
        ] },
        { key: "teb19Push", title: "2019 主线 · TEB48 筹建（仅复刻模式生效）", def: "none", opts: [
          { v: "none", label: "不推进", d: "台北未开业；2020 无 TEB48 安置（非复刻线强制此项）" },
          { v: "go", label: "拍板推进（史实路线）", d: "台北星梦剧院 2019 年内开业，首批成员 16 人建卡；2020 主线④需先安置台北成员" },
        ] },
        { key: "teb19Majia", title: "2019 主线 · 马嘉伶移籍 TEB48（复刻模式推进 TEB48 时生效）", def: "agree", opts: [
          { v: "agree", label: "批准移籍（默认）", d: "马嘉伶与 TEB48 首批成员一起入册（在册卡移籍/无卡新建卡）；人气+6 羁绊-4" },
          { v: "reject", label: "婉拒留任", d: "马嘉伶留在 SNH48 方面，台北首批名册上没有她" },
        ] },
        { key: "fengXinDuo19", title: "2019 · 冯薪朵的请缨（可选）", def: "none", opts: [
          { v: "none", label: "未触发请缨事件", d: "2020-01 恋爱风波事件不触发（默认）" },
          { v: "bej", label: "同意——兼任 BEJ48，重心分团", d: "触发 2020-01 恋爱风波事件（依例执行/当面恳谈）" },
          { v: "hq", label: "婉拒——留任本部", d: "2020-01 恋爱风波事件不触发" },
        ] },
        { key: "show19Plan", title: "2019 年末 · 双选秀邀约（鹅厂第三季/爱奇艺第二季）", def: "both", opts: [
          { v: "both", label: "两班都接（默认）", d: "各派 7 人封闭集训（人气自动点将）；2020-08 双选秀限定团成团，2021-08 期满归队" },
          { v: "T", label: "只接鹅厂选秀第三季", d: "派 7 人集中资源；2020-08 单班限定团成团，2021-08 期满归队" },
          { v: "I", label: "只接爱奇艺选秀第二季", d: "派 7 人集中资源；2020-08 单班限定团成团，2021-08 期满归队" },
          { v: "none", label: "都不接", d: "2019 无派遣；2020 无限定团成团事件" },
        ] },
      ],
      "2021": [
        { key: "branchPost", title: "2016–2018 · 分团兼任（主线⑥分担对象）", def: "none", opts: [
          { v: "none", label: "无分团兼任", d: "主线⑥为「分担叶盛」（默认）" },
          { v: "BEJ48", label: "兼任 BEJ48（北京）", d: "主线⑥为「专注 BEJ48 事务」；2020-03 裁撤补偿金可拍板" },
          { v: "GNZ48", label: "兼任 GNZ48（广州）", d: "主线⑥为「专注 GNZ48 事务」；解锁 2020-10 GNZ48 大重组" },
          { v: "SHY48", label: "兼任 SHY48（沈阳）", d: "含开拓者六人已随开业进驻（快速通道自动处理）" },
          { v: "CKG48", label: "兼任 CKG48（重庆）", d: "含开拓者六人已随开业进驻（快速通道自动处理）" },
        ] },
        { key: "jpMode", title: "2016 年末 · 对日合作基调（决定 2020 主线④和平分手）", def: "normal", opts: [
          { v: "normal", label: "正常合作（原创公演路线）", d: "2020 无 TEB48 分手主线（默认）" },
          { v: "replicate", label: "复刻模式（日方授权曲目）", d: "解锁 2020 主线④「与日方和平分手」；2019 保分团只需年末资金 1/4" },
        ] },
        { key: "xiiKeep18", title: "2018 年 1 月 · Team XII 的去留（张怡的请求）", def: "dissolve", opts: [
          { v: "dissolve", label: "取消 XII 编制", d: "史实路线（默认）：2018/2019 组阁均无 XII" },
          { v: "keep", label: "保留 XII 编制", d: "XII 视同正常本部队伍参与 2020 安置/升格/编制与 2021 各窗口" },
        ] },
        { key: "gejiahui17", title: "2017 年 11 月 · 葛佳慧的辞呈", def: "promise", opts: [
          { v: "promise", label: "承诺音乐规划", d: "2018 专辑已发行；限定团默认顺延（默认）" },
          { v: "release", label: "允许支付违约金解约", d: "葛佳慧已离团；无专辑线" },
        ] },
        { key: "branch19Keep", title: "2019 序章 · 分团撤资危机", def: "giveup", opts: [
          { v: "giveup", label: "放弃分团（史实路线）", d: "SHY48/CKG48 停运；未保旗成员移籍 IDFT；下放名单随撤资离团；孟波保旗按兼任口径落定（默认）" },
          { v: "keep", label: "保住分团", d: "SHY48/CKG48 在册分团卡维持原状；2021 分团旗号延续（CKG48 五期照常入册）；下放名单延迟至分团解散/安置时离团" },
        ] },
        { key: "teb19Push", title: "2019 主线 · TEB48 筹建（仅复刻模式生效）", def: "none", opts: [
          { v: "none", label: "不推进", d: "台北未开业；2020 无 TEB48 安置（非复刻线强制此项）" },
          { v: "go", label: "拍板推进（史实路线）", d: "台北星梦剧院 2019 年内开业，首批成员 16 人建卡；2021 台北收入延续" },
        ] },
        { key: "teb19Majia", title: "2019 主线 · 马嘉伶移籍 TEB48（复刻模式推进 TEB48 时生效）", def: "agree", opts: [
          { v: "agree", label: "批准移籍（默认）", d: "马嘉伶与 TEB48 首批成员一起入册（在册卡移籍/无卡新建卡）；人气+6 羁绊-4" },
          { v: "reject", label: "婉拒留任", d: "马嘉伶留在 SNH48 方面，台北首批名册上没有她" },
        ] },
        { key: "fengXinDuo19", title: "2019 · 冯薪朵的请缨（可选）", def: "none", opts: [
          { v: "none", label: "未触发请缨事件", d: "2020-01 恋爱风波事件不触发（默认）" },
          { v: "bej", label: "同意——兼任 BEJ48，重心分团", d: "触发 2020-01 恋爱风波事件（依例执行/当面恳谈）" },
          { v: "hq", label: "婉拒——留任本部", d: "2020-01 恋爱风波事件不触发" },
        ] },
        { key: "show19Plan", title: "2019 年末 · 双选秀邀约（鹅厂第三季/爱奇艺第二季）", def: "both", opts: [
          { v: "both", label: "两班都接（默认）", d: "各派 7 人封闭集训（人气自动点将）；2020-08 双选秀限定团成团，2021-08 期满归队" },
          { v: "T", label: "只接鹅厂选秀第三季", d: "派 7 人集中资源；2020-08 单班限定团成团，2021-08 期满归队" },
          { v: "I", label: "只接爱奇艺选秀第二季", d: "派 7 人集中资源；2020-08 单班限定团成团，2021-08 期满归队" },
          { v: "none", label: "都不接", d: "2019 无派遣；2020 无限定团成团事件" },
        ] },
        { key: "gen1", title: "2020 主线⑤ · 一期生合约安置（快速默认）", def: "renew", opts: [
          { v: "renew", label: "全员续约留任", d: "快速通道默认：一期生全部留任（正常游玩为逐人拍板）" },
          { v: "grad", label: "全员谢幕毕业", d: "一期生全员毕业（荣誉毕业生，不再在籍）" },
        ] },
      ],
      "2027": [
        { key: "camp26Final", title: "2026 年末 · 理念阵营结算", def: "balance", opts: [
          { v: "balance", label: "平票（平衡派）", d: "王婧拍板主线一「WHN48 年内落地」（默认）" },
          { v: "wang", label: "王婧遗志派占上风", d: "主线一「WHN48 年内落地」确立" },
          { v: "tao", label: "陶莺实权派占上风", d: "武汉今年不立项（无主线一，守成路线）" },
        ] },
        { key: "cgtPath", title: "2026 年 · 成都 CGT48 的命运", def: "rebuild", opts: [
          { v: "rebuild", label: "重建成效", d: "成都剧院重启，每月继续创收（默认）" },
          { v: "dissolve", label: "撤编留旗·抽调潜力成员", d: "潜力成员上调本部、CGT48 解除建制保留旗号（成员不放弃）；2027 叙事按「停用收尾」口径分叉" },
        ] },
        { key: "jjyEnd", title: "2026 年 6 月 · 鞠婧祎合约官司结局", def: "cinema", opts: [
          { v: "cinema", label: "重新签约·转入影视部", d: "荣誉殿堂·影视部；2027 影视部主线的谈话对象（默认）" },
          { v: "buyout", label: "违约金解约，好聚好散", d: "资金+200万；2027 影视部主线对象为孙珍妮、陆婷玉" },
          { v: "lose", label: "公司败诉，合作关系终止", d: "2027 影视部主线对象为孙珍妮、陆婷玉" },
        ] },
      ],
    };
    /* 【2022】快速通道补选组：继承 2021 组全部历史决策 + 2021 年内两案
       （年度活动方案 geMode21——2022 序章自动沿用；二期生长约安置 gen2）。 */
    GROUPS["2022"] = (GROUPS["2021"] || []).concat([
      { key: "geMode21", title: "2021 年 1 月 · 年度活动方案（邓森林两案，2022 自动沿用）", def: "classic", opts: [
        { v: "classic", label: "传统总选（对外改称「投票给作品」）", d: "快速通道默认：2022 为「青春盛典」＋《最佳拍档》第二季（6月开榜）" },
        { v: "partner", label: "《最佳拍档》改造为本年度总选", d: "2022 继续组合模式「年度最佳拍档」（8月开榜）；双人旅行伏笔同步登记（2022-02 回收）" },
      ] },
      { key: "gen2", title: "2021 主线 · 二期生长约安置（快速默认）", def: "renew", opts: [
        { v: "renew", label: "全员续约丝芭传媒", d: "快速通道默认：二期生全部丝芭签约（剧场名册除名）；成团未回归者延入 2022 池" },
        { v: "grad", label: "全员谢幕毕业", d: "二期生全员荣誉毕业生" },
      ] },
    ]);
    GROUPS["2023"] = (GROUPS["2022"] || []).concat([
      { key: "cgt23Plan", title: "2023 主线二 · 成都丝芭项目拍板（1月决策会）", def: "now", opts: [
        { v: "now", label: "今年就办（追加主线二）", d: "快速通道默认：行动「成都丝芭」三段推进，两年内〔2023~2024〕须开幕（结局评分计分）" },
        { v: "later", label: "明年再说", d: "今年不追加主线二；2024 年自动立项成立" },
      ] },
    ]);
    /* 【2024】补选组继承 2023 组（geMode21/cgt23Plan——成都丝芭两年期限 2023~2024 未完
       跨年续推，2024 为最后一年）；2024 年内关键决策（总选改革三选一/董事会推荐/
       猎星少女点将）均为年内必拍板窗，无需补选。 */
    GROUPS["2024"] = (GROUPS["2023"] || []).concat([]);
    /* 【2025】补选组继承 2024 组（geMode21/cgt23Plan——成都丝芭 2024 最后一年）；
       2024 年内补选为 2025 线直接读取的跨年钩子（4月游学扩展 gate 读 yx24、12月
       鞠婧祎事件 gate 读 jzy24、2025 总选延续读 geReform24），史实默认预选；
       其余 2024 年内决策按史实默认在 newGameFast("2025") → fastSim2024 落地。 */
    GROUPS["2025"] = (GROUPS["2024"] || []).concat([
      { key: "yx24", title: "2024 年 3 月 · 偶像游学计划（BEJ48 试点）", def: "now", opts: [
        { v: "now", label: "同意——BEJ48 先试点，游学计划启动", d: "史实路线（默认）：二十期生兼任 BEJ48；2025-04 可拍板扩展到全团（游学线存续）" },
        { v: "no", label: "婉拒——预备生留在本部体系内", d: "游学计划未启动；2025 游学扩展事件不触发（无游学线）" },
      ] },
      { key: "jzy24", title: "2024 年 6 月 · 鞠婧祎三十岁舆情", def: "bless", opts: [
        { v: "bless", label: "发一条体面的祝福", d: "史实路线（默认）：热度+2 士气+2；《补充协议》签署窗口留存——2025-12 回收事件前置" },
        { v: "spin", label: "想办法留住她——官宣续约", d: "资金-15 热度+6；《补充协议》未签——2025-12 前置分支（spin 案）、2026 合约纠纷伏笔" },
      ] },
      { key: "geReform24", title: "2024 年 5 月 · 总选改革（陶莺谈话三选一）", def: "idftSpare", opts: [
        { v: "idftSpare", label: "移籍 IDFT（新人豁免）", d: "史实路线（默认）：2024 末位 10 位非新人移籍 IDFT；2025 开榜延续此模式" },
        { v: "idftAll", label: "移籍 IDFT（不豁免新人）", d: "2024 末位 10 位（含新人）移籍 IDFT；2025 开榜仍按带新人豁免延续（用户口径）" },
        { v: "elim", label: "《末位淘汰机制》季度评审", d: "2024 末位处置走季度评审（开榜不处置）；2025 开榜仍按移籍 IDFT·带新人豁免延续（用户口径）" },
      ] },
    ]);
    /* 【2026】直接开局年份（无补选组）：归入快速通道菜单但不伪造前史——补选窗仅承载
       「读取前一年（2025 年末）存档开局」入口（用户口径）；确认按钮=全新盘面直接开局
       （startPrologue 2026 分支，建卡与序章照常执行）。 */
    GROUPS["2026"] = [];
    const groups = GROUPS[era] || [];
    const hasGroups = groups.length > 0;
    const state = {};
    for (const g of groups) state[g.key] = g.def;
    const c = this.card("快速通道 · " + (hasGroups ? "补选关键决策" : "开局方式") + "（" + era + " 年开局）",
      hasGroups
        ? "从中间年份开局将跳过此前年份的剧情——以下是影响 " + era + " 年剧情走向的关键决策，已按史实默认预选，可自行调整后开工。"
        : era + " 为直接开局年份——可读取前一年（" + (parseInt(era, 10) - 1) + " 年末）导出的存档开局，继承决策旗标、数值与成员卡（跳过补选）；或以全新盘面直接进入序章。");
    c.appendChild(this.el("div", "fast-warn",
      "⚠ 使用快速通道可能导致花名册错乱、未知 bug 增加等情况——推荐玩家从头开始经营。"));
    /* 【快速通道·存档直读（用户口径 2026-XX）】不模拟的替代开局：直接读取前一年年末
       存档（年末结算画面/结局界面导出的 .sg48save 文件），继承决策旗标、数值、成员卡
       后走真实交接 carryTo{era}，跳过下方全部补选——避免模拟花名册偏差 / 多周目改决策
       不必逐年重玩。 */
    c.appendChild(this.el("div", "fast-warn",
      "📂 也可以不模拟：直接读取前一年（" + (parseInt(era, 10) - 1) + " 年末）导出的存档开局，继承决策旗标、数值与成员卡，跳过下方全部补选。"));
    const btnSave = this.el("button", "btn btn-ghost", "📂 读取前一年年末存档开局（跳过模拟与补选）");
    btnSave.onclick = () => {
      const input = document.createElement("input");
      input.type = "file"; input.accept = ".sg48save,.json,application/json";
      input.onchange = () => {
        const file = input.files && input.files[0];
        if (!file) return;
        const reader = new FileReader();
        reader.onload = () => {
          const r = Game.loadFastFromSave(name, era, String(reader.result));
          this.toast(r.msg);
          /* 2026 存档直读开局同为「继承进入」：播继承序章（prologue26Carry·用户口径
             2026-12-26），与结局画面入口同构；其余年份照走完整序章。 */
          if (r.ok) { this.closeModal(); this.showPrologue(String(era) === "2026"); }
        };
        reader.readAsText(file);
      };
      input.click();
    };
    c.appendChild(btnSave);
    const wrap = this.el("div", "");
    if (hasGroups) wrap.appendChild(this.el("div", "ft-group-title", "—— 或继续下方补选，模拟开局 ——"));
    for (const g of groups) {
      const title = this.el("div", "ft-group-title", g.title);
      wrap.appendChild(title);
      const box = this.el("div", "modal-choices ft-group");
      for (const o of g.opts) {
        const b = this.el("button", "ft-opt" + (state[g.key] === o.v ? " on" : ""), "");
        b.innerHTML = "<b>" + o.label + "</b><span>" + o.d + "</span>";
        b.onclick = () => {
          state[g.key] = o.v;
          for (const x of box.children) x.classList.remove("on");
          b.classList.add("on");
        };
        box.appendChild(b);
      }
      wrap.appendChild(box);
    }
    c.appendChild(wrap);
    const confirm = this.el("button", "btn btn-primary modal-close",
      hasGroups ? "确认补选，进入 " + era + " 序章 →" : "全新盘面，进入 " + era + " 序章 →");
    confirm.onclick = () => {
      this.closeModal();
      onDone(state);
    };
    c.appendChild(confirm);
    this.modal(c);
  },

  /* showPrologue(carry26)【2026-12-26 用户口径】carry26=true 时 2026 线播继承序章
     （STORY.prologue26Carry——结局画面「进入下一年」/快速通道读取 2025 年末存档入口；
     直开 2026 仍走完整 prologue26）。 */
  showPrologue(carry26) {
    this.showScreen("screen-vn");
    /* 按 era 取对应序章（2016 任职会议 / 2017 本部新章 / 2018 星阵重列 / 2019 双岸 / 2026 临危受命 / 2027 年度决策会议） */
    const pro = Game.st.era === "2027" ? STORY.prologue27
      : Game.st.era === "2026" ? (carry26 ? STORY.prologue26Carry : STORY.prologue26)
      : Game.st.era === "2025" ? STORY.prologue25
      : Game.st.era === "2024" ? STORY.prologue24
      : Game.st.era === "2023" ? STORY.prologue23
      : Game.st.era === "2022" ? STORY.prologue22
      : Game.st.era === "2021" ? STORY.prologue21
      : Game.st.era === "2020" ? STORY.prologue20
      : Game.st.era === "2019" ? STORY.prologue19
      : Game.st.era === "2018" ? STORY.prologue18
      : Game.st.era === "2017" ? STORY.prologue17
      : STORY.prologue;
    const rawPages = typeof pro.pages === "function" ? pro.pages(Game.st) : pro.pages;   // 序章页面支持按状态定制（2017 分团线交接）
    const pages = rawPages.map(p => ({ ...p, t: Game.fmt(p.t), s: p.s ? Game.fmt(p.s) : p.s }));
    const label = this.$("vn-scene-label");
    label.textContent = pro.sceneLabel;
    const body = this.$("vn-body");
    const footer = this.$("vn-footer");
    let idx = 0;

    const renderPage = () => {
      body.innerHTML = "";
      footer.innerHTML = "";
      const p = pages[idx];
      const hint = this.el("div", "vn-hint", "点击画面继续 ▼");
      if (p.nar) {
        body.appendChild(this.el("div", "vn-text narration", p.t));
      } else {
        const wrap = this.el("div", "vn-page");
        wrap.appendChild(this.el("span", "vn-speaker " + (p.cls || ""), p.s));
        wrap.appendChild(this.el("div", "vn-text", p.t));
        body.appendChild(wrap);
      }
      footer.appendChild(hint);
    };

    const startClosing = () => {
      /* closing 支持数组或函数（2026 线按会后抉择分支） */
      const rawClosing = typeof pro.closing === "function" ? pro.closing(Game.st) : pro.closing;
      const closing = rawClosing.map(p => ({ ...p, t: Game.fmt(p.t) }));
      this.playVNFull(closing, pro.sceneLabel, () => this.enterGame(true));
    };

    /* 序章后的「路线抉择」：支持单轮（pro.pathChoice，2026/2027 旧格式）与多轮队列
       （pro.pathChoices，2019：TEB48 去留 + 分团撤资危机；每轮可声明 gate 整轮跳过）。
       2016 线无此环节。 */
    const runPathChoices = (queue) => {
      const pc = queue && queue.length ? queue[0] : null;
      if (!pc) { startClosing(); return; }
      const rest = queue.slice(1);
      if (pc.gate && !pc.gate(Game.st)) { runPathChoices(rest); return; }   // 整轮 gate（2019 TEB48 仅复刻线）
      /* 【来电模拟（2026-XX）】pc.call 配置时：来电界面 → 通话内播放引入页 →
         通话内拍板（apply 结算文本作为通话页）→ 挂断 → 下一轮。 */
      if (pc.call) {
        body.onclick = null; footer.innerHTML = "";   // 挂起期间禁止残留点击推进序章
        const callPages = (pc.pages ? (typeof pc.pages === "function" ? pc.pages(Game.st) : pc.pages) : [])
          .map(p => ({ ...p, t: Game.fmt(p.t), s: p.s ? Game.fmt(p.s) : p.s }));
        this.showCallSim({
          mode: pc.call.mode, caller: pc.call.caller, sub: pc.call.sub || "", complaint: pc.call.complaint || "",
          recallSec: (Game.CALL_SIM && Game.CALL_SIM.RECALL_SEC_PROLOGUE) || 5,   // 序章无事可干：拒接后 5 秒重拨
          pages: callPages,
          choices: pc.choices.filter(c => !c.gate || c.gate(Game.st)).map(c => ({
            label: c.label,
            hint: typeof c.hint === "function" ? c.hint(Game.st) : (c.hint || ""),
            run: () => {
              if (c.tag) Game.recordDecision(c.tag, c.value !== undefined ? c.value : c.id);
              Game.logTermChoice((typeof pc.sceneLabel === "function" ? pc.sceneLabel(Game.st) : (pc.sceneLabel || (typeof pro.sceneLabel === "function" ? pro.sceneLabel(Game.st) : pro.sceneLabel))), c.label);
              return c.apply(Game.st);
            },
          })),
        }, () => runPathChoices(rest));
        return;
      }
      body.onclick = null;
      const after = (pc.after || []).map(p => ({ ...p, t: Game.fmt(p.t) }));
      const renderChoices = () => {
        footer.innerHTML = "";
        const box = this.el("div", "vn-choices");
        let any = false;
        for (const c of pc.choices) {
          if (c.gate && !c.gate(Game.st)) continue;   // 单个选项也可声明 gate
          any = true;
          const hintTxt = typeof c.hint === "function" ? c.hint(Game.st) : (c.hint || "");
          const b = this.el("button", "vn-choice", c.label + "　—— " + hintTxt);
          b.onclick = (e) => {
            e.stopPropagation();
            if (c.tag) Game.recordDecision(c.tag, c.value !== undefined ? c.value : c.id);
            Game.logTermChoice((typeof pc.sceneLabel === "function" ? pc.sceneLabel(Game.st) : (pc.sceneLabel || (typeof pro.sceneLabel === "function" ? pro.sceneLabel(Game.st) : pro.sceneLabel))) , c.label);   // 总结任期：抉择记录
            const rt = c.apply(Game.st);
            const resultPages = [{ nar: true, t: rt }].concat(after);
            this.playVNFull(resultPages, pro.sceneLabel, () => runPathChoices(rest));
          };
          box.appendChild(b);
        }
        if (!any) { runPathChoices(rest); return; }   // 全部选项被 gate 掉 → 跳过本轮
        footer.appendChild(box);
      };
      /* 本轮抉择的引入页（可选） */
      if (pc.pages) {
        const pcPages = (typeof pc.pages === "function" ? pc.pages(Game.st) : pc.pages).map(p => ({ ...p, t: Game.fmt(p.t), s: p.s ? Game.fmt(p.s) : p.s }));
        this.playVNFull(pcPages, (typeof pc.sceneLabel === "function" ? pc.sceneLabel(Game.st) : (pc.sceneLabel || pro.sceneLabel)), renderChoices);
      } else renderChoices();
    };

    const showStyleChoice = () => {
      footer.innerHTML = "";
      body.onclick = null;
      const box = this.el("div", "vn-choices");
      for (const s of pro.styles) {
        const b = this.el("button", "vn-choice", s.label + "　—— " + s.hint);
        b.onclick = (e) => {
          e.stopPropagation();
          Game.applyStyle(s.id);
          runPathChoices(pro.pathChoices ? pro.pathChoices.slice() : (pro.pathChoice ? [pro.pathChoice] : []));
        };
        box.appendChild(b);
      }
      footer.appendChild(box);
    };

    body.onclick = () => {
      if (idx < pages.length - 1) { idx++; renderPage(); }
      else {
        /* 序章管理风格加成：styles 缺省/空表（继承序章 prologue26Carry——继承档
           startStyle 已定）时直进路线抉择，不出空选择框 */
        if (pro.styles && pro.styles.length) showStyleChoice();
        else runPathChoices(pro.pathChoices ? pro.pathChoices.slice() : (pro.pathChoice ? [pro.pathChoice] : []));
      }
    };
    renderPage();
  },

  /* 全屏 VN 播放器（序章后半 / 复用屏幕三） */
  playVNFull(pages, sceneLabel, onDone) {
    this.showScreen("screen-vn");
    this.$("vn-scene-label").textContent = sceneLabel || "";
    const body = this.$("vn-body");
    const footer = this.$("vn-footer");
    let idx = 0;
    const render = () => {
      body.innerHTML = ""; footer.innerHTML = "";
      const p = pages[idx];
      if (p.nar) body.appendChild(this.el("div", "vn-text narration", p.t));
      else {
        const wrap = this.el("div", "vn-page");
        wrap.appendChild(this.el("span", "vn-speaker " + (p.cls || ""), p.s));
        wrap.appendChild(this.el("div", "vn-text", p.t));
        body.appendChild(wrap);
      }
      footer.appendChild(this.el("div", "vn-hint", "点击画面继续 ▼"));
    };
    body.onclick = () => {
      if (idx < pages.length - 1) { idx++; render(); }
      else { body.onclick = null; if (onDone) onDone(); }
    };
    render();
  },

  /* ---------------- 来电模拟（手机通话 / 微信视频通话，2026-XX） ----------------
     cfg = { mode:'phone'|'wechat', caller, sub?, complaint?, pages, choices?, after? }
     流程：来电界面（接听/拒接）→ 拒接后 CALL_SIM.RECALL_SEC 秒再次来电；
     累计拒接 ≥ CALL_SIM.COMPLAIN_AT 次后接通，通话开头插入来电者抱怨；
     累计拒接 ≥ CALL_SIM.AUTO_ANSWER_AT 次自动接通（兑底，不再询问）。
     接通后对话嵌入通话界面；choices 存在时在通话内拍板（结算文本作为通话页，
     后接 after 公共剧情页），播完挂断回调；无 choices 挂断后直接回调。 */
  showCallSim(cfg, onDone) {
    const declines = { n: 0 };   // 本次来电累计拒接次数（会话内计数）
    const stAtCall = Game.st;    // 读档/新开局会替换 st 对象：残留倒计时来电作废（防跨档弹出）
    const timers = [];
    const later = (fn, ms, iv) => { const t = iv ? setInterval(fn, ms) : setTimeout(fn, ms); timers.push(t); return t; };
    const clearTimers = () => { while (timers.length) { const t = timers.pop(); clearInterval(t); clearTimeout(t); } };
    const mode = cfg.mode === "wechat" ? "wechat" : "phone";
    const SIM = Game.CALL_SIM || { RECALL_SEC: 60, RECALL_SEC_PROLOGUE: 5, COMPLAIN_AT: 2, AUTO_ANSWER_AT: 5 };
    const recallSec = cfg.recallSec != null ? cfg.recallSec : SIM.RECALL_SEC;   // 序章来电由调用方传短回拨秒数
    const fmtTime = s => Math.floor(s / 60) + ":" + String(s % 60).padStart(2, "0");
    let pill = null;   // 非阻塞回拨倒计时悬浮条

    const finish = () => {
      clearTimers();
      if (pill) { pill.remove(); pill = null; }
      this.closeModal();
      if (onDone) onDone();
    };

    /* —— 来电界面 —— */
    const incoming = () => {
      const c = this.el("div", "modal-card call-sim call-" + mode);
      c.appendChild(this.el("div", "call-tag", mode === "wechat" ? "微信视频通话" : "手机通话"));
      c.appendChild(this.el("div", "call-avatar", (cfg.caller || "?").slice(0, 1)));
      c.appendChild(this.el("div", "call-name", cfg.caller || "未知来电"));
      c.appendChild(this.el("div", "call-sub", (cfg.sub ? cfg.sub + " · " : "") + (declines.n > 0 ? "第 " + (declines.n + 1) + " 次来电" : "来电")));
      c.appendChild(this.el("div", "call-status", mode === "wechat" ? "对方邀请你进行视频通话…" : "来电响铃中…"));
      const btns = this.el("div", "call-btns");
      const refuse = this.el("button", "call-btn call-refuse", "拒接");
      refuse.onclick = (e) => {
        e.stopPropagation();
        declines.n++;
        if (declines.n >= SIM.AUTO_ANSWER_AT) { connected(); return; }   // 兑底：拒接满 5 次自动接通
        hungUp();
      };
      const answer = this.el("button", "call-btn call-answer", "接听");
      answer.onclick = (e) => { e.stopPropagation(); connected(); };
      btns.appendChild(refuse); btns.appendChild(answer);
      c.appendChild(btns);
      this.modal(c);
    };

    /* —— 挂断：非阻塞回拨——关闭来电窗，倒计时悬浮条提示，期间玩家可继续其他操作；
          倒计时结束再次弹出来电（若玩家另有弹窗打开则延后至其关闭）；
          读档/新开局（st 对象被替换）后残留倒计时自动作废。 —— */
    const hungUp = () => {
      clearTimers();
      if (pill) { pill.remove(); pill = null; }
      this.closeModal();
      if (cfg.refreshBoard) { try { this.renderGame(); } catch (e) {} }   // 月度流程挂起期间刷出经营界面，供玩家操作
      let left = recallSec;
      pill = this.el("div", "call-wait", "");
      const tick = () => { pill.textContent = "📵 已拒接 " + (cfg.caller || "来电") + " · 对方将在 " + left + " 秒后再次来电"; };
      tick();
      document.body.appendChild(pill);
      const tryIncoming = () => {
        if (Game.st !== stAtCall) { if (pill) { pill.remove(); pill = null; } clearTimers(); return; }
        const root = this.$("modal-root");
        if (root && !root.classList.contains("hidden") && root.childElementCount > 0) { later(tryIncoming, 3000); return; }   // 另有弹窗：延后 3 秒重试
        if (pill) { pill.remove(); pill = null; }
        incoming();
      };
      later(() => {
        left--;
        if (left <= 0) { tryIncoming(); return; }
        if (Game.st !== stAtCall) { if (pill) { pill.remove(); pill = null; } clearTimers(); return; }
        tick();
      }, 1000, true);
    };

    /* —— 接通：通话界面 + 嵌入对话 —— */
    const connected = () => {
      clearTimers();
      let secs = 0;
      const c = this.el("div", "modal-card call-sim call-" + mode + " call-live");
      const head = this.el("div", "call-head");
      head.appendChild(this.el("div", "call-head-name", (mode === "wechat" ? "微信视频 · " : "手机通话 · ") + (cfg.caller || "")));
      const timer = this.el("div", "call-head-timer", "0:00");
      head.appendChild(timer);
      c.appendChild(head);
      later(() => { secs++; timer.textContent = fmtTime(secs); }, 1000, true);
      const body = this.el("div", "call-body");
      c.appendChild(body);
      this.modal(c);

      const pages = [];
      if (declines.n >= SIM.COMPLAIN_AT) {
        pages.push({ s: cfg.caller, t: cfg.complaint || "（听筒那头传来一声无奈的叹息）总监，可算接了——电话都快被你按成热线了。" });
      }
      for (const p of (cfg.pages || [])) pages.push(p);
      let idx = 0;
      let ended = false;   // 选项已拍板 → 队尾播完直接挂断

      const renderPage = () => {
        body.innerHTML = "";
        const p = pages[idx];
        if (p.nar) {
          const line = this.el("div", "call-line call-nar");
          line.appendChild(this.el("div", "call-text", p.t));
          body.appendChild(line);
        } else {
          const line = this.el("div", "call-line");
          line.appendChild(this.el("span", "call-speaker", p.s || cfg.caller || ""));
          line.appendChild(this.el("div", "call-text", p.t));
          body.appendChild(line);
        }
        body.appendChild(this.el("div", "call-hint", idx < pages.length - 1 ? "点击继续 ▼" : ""));
        body.onclick = () => {
          if (idx < pages.length - 1) { idx++; renderPage(); return; }
          if (ended) { body.onclick = null; finish(); return; }
          showChoicesOrEnd();
        };
      };

      const showChoicesOrEnd = () => {
        body.onclick = null;
        const choices = (cfg.choices || []).filter(ch => ch.gate !== false);
        if (!choices.length) {
          body.innerHTML = "";
          body.appendChild(this.el("div", "call-hint call-end", "—— 通话结束 ——"));
          body.onclick = () => { body.onclick = null; finish(); };
          return;
        }
        body.innerHTML = "";
        const box = this.el("div", "call-choices");
        for (const ch of choices) {
          const b = this.el("button", "vn-choice", ch.label + (ch.hint ? "　—— " + ch.hint : ""));
          b.onclick = (e) => {
            e.stopPropagation();
            const rt = ch.run ? ch.run() : "";
            ended = true;
            pages.length = idx + 1;   // 截断选项页之后的旧队列
            pages.push({ nar: true, t: rt });
            for (const q of (cfg.after || [])) pages.push(q);
            idx++;
            renderPage();
          };
          box.appendChild(b);
        }
        body.appendChild(box);
      };
      renderPage();
    };

    incoming();
  },

  /* 行动剧情场景播放器（分团主线各阶段、走访小剧场共用）。
     scene 结构：{ label, pages, choices?, after? }
       pages  先播放；播完若有 choices 显示选项（apply(st) 返回结算文本，
              会记入日志），结算文本作为旁白页接在 after 页之前播放。
     播放完毕自动回到经营界面再回调 onDone。 */
  playScene(scene, onDone) {
    const st = Game.st;
    /* 【经营模式（用户口径 2026-12-22，同日修订）】剧情场景概括化：多页 VN 压成单卡
       句级概括简报（跨页抽取开局/决策相关/收尾整句，不句中截断；scene 可挂 biz 字段
       手写概括覆盖）；选项照常登记 tag/apply，结算文本 toast 呈现，after 公共剧情省略；
       来电场景保持原样——通话界面本身已是短句形态。 */
    if (st && st.mode === "biz" && !scene.call) {
      const raw = typeof scene.pages === "function" ? scene.pages(st) : (scene.pages || []);
      let brief;
      if (scene.biz != null) {
        brief = typeof scene.biz === "function" ? String(scene.biz(st)) : String(scene.biz);
      } else {
        brief = Game.bizBriefText(raw.map(p => ({ ...p, t: Game.fmt(p.t) })));
      }
      const label = scene.label ? (typeof scene.label === "function" ? scene.label(st) : scene.label) : "剧情场景";
      const c = this.card(label, brief + (raw.length > 1 ? "（详情从略）" : ""));
      const finishBiz = () => { this.closeModal(); this.showScreen("screen-game"); if (onDone) onDone(); };
      if (scene.choices && scene.choices.length) {
        const box = this.el("div", "modal-choices");
        for (const ch of scene.choices) {
          const hintTxt = typeof ch.hint === "function" ? ch.hint(st) : (ch.hint || "");
          const b = this.el("button", "vn-choice", ch.label + (hintTxt ? "　—— " + hintTxt : ""));
          b.onclick = (e) => {
            e.stopPropagation();
            if (ch.tag) Game.recordDecision(ch.tag, ch.value !== undefined ? ch.value : ch.id);
            Game.logTermChoice(label, ch.label);
            let rt = ch.apply(Game.st);
            /* 【防御（2026-12-23）】apply 返回结算对象 {text,tone} 时归一化取 text */
            if (rt && typeof rt === "object" && typeof rt.text === "string") rt = rt.text;
            Game.logChoice(rt);
            finishBiz();
            if (rt) this.toast(rt);
          };
          box.appendChild(b);
        }
        c.appendChild(box);
      } else {
        const btn = this.el("button", "btn btn-primary modal-close", "知道了");
        btn.onclick = finishBiz;
        c.appendChild(btn);
      }
      this.modal(c);
      return;
    }
    /* 2027 线状态无 st.branch（分团筹备是 2016 线字段），取值兜底 */
    const fmt = t => Game.fmt(t, { city: (st.branch && st.branch.city) || "目的地" });
    const rawPages = typeof scene.pages === "function" ? scene.pages(st) : (scene.pages || []);
    const main = rawPages.map(p => ({ ...p, t: fmt(p.t), s: p.s ? fmt(p.s) : p.s }));
    const after = (scene.after || []).map(p => ({ ...p, t: fmt(p.t), s: p.s ? fmt(p.s) : p.s }));
    /* 【来电模拟（2026-XX）】scene.call 配置时：来电界面 → 通话内播放 call.pages
       （不填则全部 pages 进通话）→（有 choices 时通话内拍板）→ 挂断后继续播放剩余
       pages（call.pages 提供时 scene.pages 视为挂断后的剩余剧情）→ 回调。 */
    if (scene.call) {
      const call = scene.call;
      const vb0 = this.$("vn-body"); if (vb0) vb0.onclick = null;   // 挂起期间禁止残留点击推进旧剧情
      const callPages = (typeof call.pages === "function" ? call.pages(st) : (call.pages || main))
        .map(p => ({ ...p, t: fmt(p.t), s: p.s ? fmt(p.s) : p.s }));
      const restPages = call.pages ? main : [];
      this.showCallSim({
        mode: call.mode, caller: call.caller, sub: call.sub || "", complaint: call.complaint || "",
        pages: callPages,
        choices: scene.choices ? scene.choices.map(ch => ({
          label: ch.label,
          hint: typeof ch.hint === "function" ? ch.hint(st) : (ch.hint || ""),
          run: () => {
            if (ch.tag) Game.recordDecision(ch.tag, ch.value !== undefined ? ch.value : ch.id);   // 决策标签登记
            Game.logTermChoice(typeof scene.label === "function" ? scene.label(st) : scene.label, ch.label);   // 总结任期：抉择记录
            const rt = ch.apply(Game.st);   // 选项效果落地
            Game.logChoice(rt);             // 结算文本记入当月日志
            return rt;
          },
        })) : null,
      }, () => {
        if (restPages.length) {
          this.playVNFull(restPages, scene.label ? fmt(scene.label) : "", () => { this.showScreen("screen-game"); if (onDone) onDone(); });
        } else {
          this.showScreen("screen-game");
          if (onDone) onDone();
        }
      });
      return;
    }
    this.showScreen("screen-vn");
    this.$("vn-scene-label").textContent = scene.label ? fmt(scene.label) : "";
    const body = this.$("vn-body");
    const footer = this.$("vn-footer");
    let queue = main, idx = 0;

    const render = () => {
      body.innerHTML = ""; footer.innerHTML = "";
      const p = queue[idx];
      if (p.nar) body.appendChild(this.el("div", "vn-text narration", p.t));
      else {
        const wrap = this.el("div", "vn-page");
        wrap.appendChild(this.el("span", "vn-speaker " + (p.cls || ""), p.s));
        wrap.appendChild(this.el("div", "vn-text", p.t));
        body.appendChild(wrap);
      }
      footer.appendChild(this.el("div", "vn-hint", "点击画面继续 ▼"));
      body.onclick = () => {
        if (idx < queue.length - 1) { idx++; render(); return; }
        if (queue === main && scene.choices && scene.choices.length) { showChoices(); return; }
        if (queue === main && after.length) { queue = after; idx = 0; render(); return; }
        this.showScreen("screen-game");
        if (onDone) onDone();
      };
    };
    const showChoices = () => {
      body.onclick = null; footer.innerHTML = "";
      const box = this.el("div", "vn-choices");
      for (const ch of scene.choices) {
        /* hint 支持函数形式（动态文本） */
        const hintTxt = typeof ch.hint === "function" ? ch.hint(Game.st) : (ch.hint || "");
        const b = this.el("button", "vn-choice", ch.label + (hintTxt ? "　—— " + hintTxt : ""));
        b.onclick = (e) => {
          e.stopPropagation();
          if (ch.tag) Game.recordDecision(ch.tag, ch.value !== undefined ? ch.value : ch.id);   // 决策标签登记
          Game.logTermChoice(typeof scene.label === "function" ? scene.label(st) : scene.label, ch.label);   // 总结任期：抉择记录
          let rt = ch.apply(Game.st);   // 选项效果落地
          /* 【防御（2026-12-23）】apply 返回结算对象 {text,tone} 时归一化取 text */
          if (rt && typeof rt === "object" && typeof rt.text === "string") rt = rt.text;
          Game.logChoice(rt);             // 结算文本记入当月日志
          queue = [{ nar: true, t: rt }, ...after];
          idx = 0;
          render();
        };
        box.appendChild(b);
      }
      footer.appendChild(box);
    };
    render();
  },

  /* ---------------- 经营主界面 ---------------- */

  enterGame(isNew) {
    this.showScreen("screen-game");
    this._memberFilter = "all";
    this._memberGroup = "all";   // 二级分页（用户口径 2026-12-19）：进档重置一级分组
    /* monthStart 有幂等保护：新开局/推进到新月/中途读档三种进入方式都安全 */
    const steps = Game.monthStart();
    this.playSteps(steps, () => this.renderGame());
  },

  renderGame() {
    const st = Game.st;
    this.renderHUD();
    this.renderBoard();
    this.renderMembers();
    this.renderLog();
    this.switchTab("board");
    /* 【生活中心宿舍（用户口径 2026-12-20）】强制首设窗：本部未安排（2016-01 叙事后/
       旧档自愈）或分团成立未安排时自动弹出（无关闭，必须完成；本部优先、分团队列
       逐个——每完成一项 renderGame 再检 pending 弹下一项）。 */
    if (this._dormWinOpen && this.$("modal-root").classList.contains("hidden")) this._dormWinOpen = false;   // 窗被外部关闭 → 重置卫兵
    if (!this._dormWinOpen) {
      const pendHQ = !st.flags.dorm && st.flags.dormPendingHQ;
      const pendBr = (st.flags.dormPendingBr || []).find(bt =>
        !(st.flags.dormBr || {})[bt] && st.members.some(m => m.status === "branch" && m.branchTeam === bt));
      if (pendHQ) this.showDormWindow({ force: true, team: null });
      else if (pendBr) this.showDormWindow({ force: true, team: pendBr });
    }
  },

  renderHUD() {
    const st = Game.st;
    this.$("hud-date").textContent = Game.dateLabel();
    // 行动点（点数按口径动态渲染：剧情模式 4 / 经营模式 5（Game.BIZ.AP_PER_MONTH））
    let apHtml = "";
    const apMax = Game.apPerMonth(st);
    for (let i = 0; i < apMax; i++) apHtml += i < st.ap ? '<span class="ap-on">●</span>' : '<span class="ap-off">○</span>';
    this.$("hud-ap").innerHTML = "行动 " + apHtml;
    // 资源
    const chips = [
      { label: "资金", val: st.money + "万", cls: "v-money", warn: st.money <= 60 },
      { label: "热度", val: st.heat, cls: "v-heat", warn: false },
      { label: "士气", val: st.morale, cls: "v-morale", warn: st.morale < 40 },
      { label: "叶盛负担", val: st.burden, cls: "v-burden", warn: st.burden >= 80 },
      { label: "训练度", val: st.train, cls: "v-train", warn: false },
    ];
    if (st.era === "2017" || st.era === "2027") chips.push({ label: "平均实力", val: Game.avgPwr(st), cls: "v-train", warn: false });
    this.$("hud-res").innerHTML = chips.map(c =>
      '<div class="res-chip"><div class="res-label">' + c.label + '</div><div class="res-value ' + c.cls + (c.warn ? " warn" : "") + '">' + c.val + "</div></div>"
    ).join("");
  },

  renderBoard() {
    const st = Game.st;
    const box = this.$("quest-cards");
    box.innerHTML = "";

    /* 【全线通用】公演站位看板提示（用户口径 2026-10-26）：总选后显示拍板进度 */
    if (st.geDone && st.flags.stageSettled !== st.era && Game.stageTeams(st).length) {
      const teams = Game.stageTeams(st);
      const stg = Game.stageInit(st);
      const doneN = teams.filter(t => stg.done[t]).length;
      const c = this.el("div", "quest-card");
      const head = this.el("div", "quest-head", this.el("span", "quest-name", "公演站位调整"));
      head.appendChild(this.el("span", "quest-tag " + (doneN >= teams.length ? "q-done" : "q-open"), doneN >= teams.length ? "已完成" : "进行中"));
      c.appendChild(head);
      c.appendChild(this.el("div", "quest-detail",
        (st.era === "2021" && !st.flags.orig21Done
          ? "【先官宣本年度原创公演，再安排站位】"
          : "") +
        "已拍板 " + doneN + " / " + teams.length + " 队" +
        (teams.length - doneN > 0 ? "，还有 " + (teams.length - doneN) + " 队未拍板（每队 1 行动点；年末未拍板队伍将按总选成绩自动排站）" : "（可重排，每队 1 行动点）")));
      box.appendChild(c);
    }

    /* 【全线通用·外务平台关系（用户口径 2026-12-30）】合作卫视名录与关系值：
       2016 开档四家；完成阿吉的卫视联动（tv 行动）后扩容常见卫视频道（含浙江卫视）。 */
    {
      const plats = Game.tvPlats(st);
      const c = this.el("div", "quest-card");
      const head = this.el("div", "quest-head", this.el("span", "quest-name", "外务平台"));
      head.appendChild(this.el("span", "quest-tag " + (st.flags.tvExt ? "q-done" : "q-open"),
        st.flags.tvExt ? "名录已扩容 · " + plats.length + " 家" : "合作中 · " + plats.length + " 家"));
      c.appendChild(head);
      c.appendChild(this.el("div", "quest-detail",
        plats.map(p => p + " " + Game.tvRelOf(st, p)).join("　|　")
        + (st.flags.tvExt ? "" : "　|　完成阿吉的卫视联动后，名录将扩容至更多卫视频道")));
      box.appendChild(c);
    }

    /* ============ 2026 线：四条主线看板 ============ */
    if (st.era === "2026") {
      const mkCard = (name, tag, tagCls, body) => {
        const c = this.el("div", "quest-card");
        const head = this.el("div", "quest-head", this.el("span", "quest-name", name));
        head.appendChild(this.el("span", "quest-tag " + tagCls, tag));
        c.appendChild(head);
        if (body) c.appendChild(body);
        return c;
      };
      /* 主线① 年度活动（总选举 + 金曲大赏，营业不佳会取消） */
      const b1 = this.el("div", "quest-desc",
        (st.geDone ? "总选举 ✔（第一名：" + st.geResult.top1 + "）" : "总选举 7月 · 筹备度 " + st.gePlan + "/100")
        + "　|　" +
        (st.rtCancelled ? "金曲大赏 ✘ 已被陶莺取消" : st.rtDone ? "金曲大赏 ✔（" + st.rtScore + "/100）" : "金曲大赏 12月 · 筹备度 " + st.rtPlan + "/100"));
      box.appendChild(mkCard("主线① · 年度活动策划",
        st.geDone && (st.rtDone || st.rtCancelled) ? "✔ 已了结" : "进行中",
        st.geDone && (st.rtDone || st.rtCancelled) ? "q-done" : "q-open", b1));
      /* 主线② 分担叶盛 */
      const b2bar = this.el("div", "mc-bar bond"); b2bar.innerHTML = "<i style=\"width:" + (100 - st.burden) + "%\"></i>";
      const b2 = this.el("div", "");
      b2.appendChild(this.el("div", "mc-bar-label", [this.el("span", "", "叶盛的负担"), this.el("span", "", st.burden + "/100")]));
      b2.appendChild(b2bar);
      box.appendChild(mkCard("主线② · 分担叶盛",
        st.burden <= 30 ? "✔ 负担已减至低位" : st.burden >= 80 ? "⚠ 负担过重" : "进行中",
        st.burden <= 30 ? "q-done" : st.burden >= 80 ? "q-open" : "", b2));
      /* 主线③ 末位淘汰（陶莺机制） */
      const done3 = st.elim.executed + st.elim.transferred;
      const b3 = this.el("div", "quest-desc",
        "已执行 " + st.elim.executed + " 次 · 调往CGT48 " + st.elim.transferred + " 人 · 缓刑 " + st.elim.defied + " 次"
        + (st.elim.defied >= 2 ? "　⚠ 陶莺的耐心正在耗尽" : ""));
      box.appendChild(mkCard("主线③ · 执行末位淘汰",
        done3 >= 3 ? "✔ 陶总认可" : "评审 ×" + Math.max(0, 3 - done3) + " 待执行", done3 >= 3 ? "q-done" : "q-open", b3));
      /* 主线④ CGT48 重建（解散路线变更为「安置前成员」） */
      if (st.cgt.closed) {
        const n4 = st.cgt.settled || 0;
        const bar4b = this.el("div", "mc-bar bond"); bar4b.innerHTML = "<i style=\"width:" + Math.round(n4 / 3 * 100) + "%\"></i>";
        const b4b = this.el("div", "");
        b4b.appendChild(bar4b);
        b4b.appendChild(this.el("div", "mc-bar-label", [this.el("span", "", "安置进度（3批）"), this.el("span", "", n4 + "/3")]));
        b4b.appendChild(this.el("div", "quest-detail",
          st.cgt.settleDone ? "✔ 前成员已全部妥善安置" : "通过「安置CGT48前成员」行动，为前成员安排转型与本部考核"));
        box.appendChild(mkCard("主线④ · 安置CGT48前成员",
          st.cgt.settleDone ? "✔ 安置完成" : "进行中", st.cgt.settleDone ? "q-done" : "q-open", b4b));
        this.renderActions();
        return;
      }
      const dots4 = this.el("div", "quest-progress");
      for (let i = 1; i <= 4; i++) dots4.appendChild(this.el("div", "p-dot" + (st.cgt.stage >= i ? " on" : "")));
      const b4 = this.el("div", "");
      b4.appendChild(dots4);
      b4.appendChild(this.el("div", "quest-detail",
        st.cgt.open ? "✔ 重启首演已于 " + st.cgt.openMonth + " 月落幕" : st.cgt.stage >= 4 ? "重建就绪，本月末重启首演！" : "目标：年内让成都的剧场重新亮灯"));
      box.appendChild(mkCard("主线④ · CGT48 重建",
        st.cgt.open ? "✔ 已重启" : st.cgt.stage >= 4 ? "待首演" : "目标：重启首演", st.cgt.open ? "q-done" : "q-open", b4));
      this.renderActions();
      return;
    }

    /* ============ 2027 线（大河新篇）：五条主线看板 ============ */
    if (st.era === "2027") {
      const mkCard = (name, tag, tagCls, body) => {
        const c = this.el("div", "quest-card");
        const head = this.el("div", "quest-head", this.el("span", "quest-name", name));
        head.appendChild(this.el("span", "quest-tag " + tagCls, tag));
        c.appendChild(head);
        if (body) c.appendChild(body);
        return c;
      };
      /* 主线① WHN48·武汉（仅王婧派/平衡派：flags.wh27Main） */
      if (st.flags.wh27Main) {
        const dots27 = this.el("div", "quest-progress");
        for (let i = 1; i <= 3; i++) dots27.appendChild(this.el("div", "p-dot" + (st.branch27.stage >= i ? " on" : "")));
        const b1 = this.el("div", "");
        b1.appendChild(this.el("div", "quest-detail",
          st.branch27.open ? "✔ " + st.branch27.openMonth + " 月首演亮灯（每月+25万收入）" :
          st.branch27.stage === 0 ? "立项启动 → 剧场改造（需资金≥220万）→ 招募集训（需士气≥55）" :
          st.branch27.stage === 1 ? "剧场改造中（需资金≥220万，投入200万）" :
          st.branch27.stage === 2 ? "招募集训中（需士气≥55）" : "筹备就绪，本月末首演亮灯！"));
        b1.appendChild(dots27);
        box.appendChild(mkCard("主线① · WHN48 年内落地",
          st.branch27.open ? "✔ 江城的灯亮了" : st.branch27.stage >= 3 ? "待首演" : "进行中",
          st.branch27.open ? "q-done" : "q-open", b1));
      } else {
        const b0 = this.el("div", "quest-detail",
          "今年没有新团立项（陶总拍板：把已有的灯守亮）——武汉的档案袋，在王总办公室里留到了下一年");
        box.appendChild(mkCard("主线① · 年度基调 · 守成", "陶莺路线", "q-open", b0));
      }
      /* 主线② 影视部焕新 */
      const filmStageTxt = st.film.done ? "✔ 项目已播出（" + st.film.doneMonth + " 月开播）"
        : st.film.stage === 3 ? "已杀青，本月末开播！" :
        st.film.stage === 2 ? "开机拍摄中（需资金≥120万，投入100万）" :
        st.film.stage === 1 ? "项目遴选（冲奖大制作 60万 / 网剧快跑 30万）" : "立项会谈（谈话对象：" + Game.filmLeadName(st) + "）";
      const b2 = this.el("div", "quest-detail", filmStageTxt);
      box.appendChild(mkCard("主线② · 影视部焕新",
        st.film.done ? "✔ 重新点亮" : st.film.stage >= 3 ? "待开播" : "进行中",
        st.film.done ? "q-done" : "q-open", b2));
      /* 主线③ 提升团队实力 */
      const growth27 = Game.avgPwr(st) - (st.pwrBase || 0);
      const bar3b = this.el("div", "mc-bar pop"); bar3b.innerHTML = "<i style=\"width:" + Game.avgPwr(st) + "%\"></i>";
      const b3 = this.el("div", "");
      b3.appendChild(this.el("div", "mc-bar-label", [this.el("span", "", "全团平均实力"), this.el("span", "", Game.avgPwr(st) + "（较年初 " + (growth27 >= 0 ? "+" : "") + growth27 + "）")]));
      b3.appendChild(bar3b);
      box.appendChild(mkCard("主线③ · 提升团队实力",
        growth27 >= 5 ? "✔ 淬炼有成" : "进行中", growth27 >= 5 ? "q-done" : "q-open", b3));
      /* 主线④ 分担叶盛 */
      const bar4b = this.el("div", "mc-bar bond"); bar4b.innerHTML = "<i style=\"width:" + (100 - st.burden) + "%\"></i>";
      const b4 = this.el("div", "");
      b4.appendChild(this.el("div", "mc-bar-label", [this.el("span", "", "叶盛的负担"), this.el("span", "", st.burden + "/100")]));
      b4.appendChild(bar4b);
      box.appendChild(mkCard("主线④ · 分担叶盛",
        st.burden <= 30 ? "✔ 负担已减至低位" : st.burden >= 80 ? "⚠ 负担过重" : "进行中",
        st.burden <= 30 ? "q-done" : "q-open", b4));
      /* 主线⑤ 年度活动 */
      const b5 = this.el("div", "quest-desc",
        (st.geDone ? "总决选 ✔（第一名：" + st.geResult.top1 + "）" : "总决选 7月 · 筹备度 " + st.gePlan + "/100")
        + "　|　" +
        (st.rtCancelled ? "金曲大赏 ✘ 已被取消" : st.rtDone ? "金曲大赏 ✔（" + st.rtScore + "/100）" : "金曲大赏 12月 · 筹备度 " + st.rtPlan + "/100"));
      box.appendChild(mkCard("主线⑤ · 年度活动筹备",
        st.geDone && (st.rtDone || st.rtCancelled) ? "✔ 已了结" : "进行中",
        st.geDone && (st.rtDone || st.rtCancelled) ? "q-done" : "q-open", b5));
      /* 主线六 剧场去向（仅 2026·12 危楼抉择档 d.theater26 存在时） */
      if (st.decisions.theater26 && st.theater27) {
        const thRepair = st.decisions.theater26 === "repair";
        const th = st.theater27;
        const dotsTh = this.el("div", "quest-progress");
        for (let i = 1; i <= 3; i++) dotsTh.appendChild(this.el("div", "p-dot" + (th.stage >= i ? " on" : "")));
        const thStageTxt = thRepair
          ? (th.done ? "✔ 焕新回归首演礼成——日常公演回到上海本部"
            : th.stage === 0 ? "修复方案立项 → 施工整修（需资金≥120万）→ 焕新回归首演（需资金≥60万）"
            : th.stage === 1 ? "施工整修中（需资金≥120万，投入120万）"
            : "回归首演筹备中（需资金≥60万，投入60万）")
          : (th.done ? "✔ 奠基开工——" + (st.decisions.theater27Site === "oldtown" ? "老城区·音乐街区" : "滨江新区") + "新剧场开工，建设周期跨入后续年份"
            : th.stage === 0 ? "选址评估启动 → 定址拍板（意向金40万）→ 新剧场奠基开工（需资金≥180万）"
            : th.stage === 1 ? "定址拍板中（候选地块二选一，意向金40万）"
            : "奠基开工筹备中（需资金≥180万，投入180万）");
        const b6 = this.el("div", "");
        b6.appendChild(this.el("div", "quest-detail", thStageTxt));
        if (!th.done) b6.appendChild(dotsTh);
        box.appendChild(mkCard(thRepair ? "主线六 · 星梦剧院修复" : "主线六 · 另寻新址",
          th.done ? "✔ 尘埃落定" : "进行中", th.done ? "q-done" : "q-open", b6));
      }
      this.renderActions();
      return;
    }

    /* ============ 2017 线（本部新章）：六条主线看板 ============ */
    if (st.era === "2017") {
      const mkCard = (name, tag, tagCls, body) => {
        const c = this.el("div", "quest-card");
        const head = this.el("div", "quest-head", this.el("span", "quest-name", name));
        head.appendChild(this.el("span", "quest-tag " + tagCls, tag));
        c.appendChild(head);
        if (body) c.appendChild(body);
        return c;
      };
      /* 主线① 双团开设 */
      const b17 = st.branch17;
      const ckgReady = b17.ckg >= 3 && !b17.ckgOpen;   // 筹备完成、按史实节奏等 10 月开业
      const dots17 = this.el("div", "quest-progress");
      for (let i = 1; i <= 3; i++) dots17.appendChild(this.el("div", "p-dot" + (b17.ckg >= i || ckgReady ? " on" : "")));
      const b1 = this.el("div", "");
      b1.appendChild(this.el("div", "quest-detail",
        "SHY48（沈阳）：" + (b17.shyOpen ? "✔ " + b17.shyOpenMonth + " 月开业首演" : b17.shy >= 1 ? "筹备就绪，月末开业" : "剧场筹备中（目标：1月首演）")));
      b1.appendChild(dots17);
      b1.appendChild(this.el("div", "quest-detail",
        "CKG48（重庆）：" + (b17.ckgOpen ? "✔ " + b17.ckgOpenMonth + " 月开业首演"
        : ckgReady ? "✔ 筹备完成——按史实节奏 10 月末开业首演，静待档期"
        : "筹备阶段 " + b17.ckg + "/3（目标：10月末首演）")));
      box.appendChild(mkCard("主线① · 双团开设",
        b17.shyOpen && b17.ckgOpen ? "✔ 四城灯已亮" : ckgReady ? "待开业（10月）" : "进行中",
        b17.shyOpen && b17.ckgOpen ? "q-done" : "q-open", b1));
      /* 主线② 年度活动 */
      const b2 = this.el("div", "quest-desc",
        (st.geDone ? "总决选 ✔（第一名：" + st.geResult.top1 + "）" : "总决选 7月 · 筹备度 " + st.gePlan + "/100")
        + "　|　" +
        (st.rtDone ? "金曲大赏 ✔（" + st.rtScore + "/100）" : "金曲大赏 12月 · 筹备度 " + st.rtPlan + "/100"));
      box.appendChild(mkCard("主线② · 年度大活动",
        st.geDone && st.rtDone ? "✔ 已了结" : "进行中", st.geDone && st.rtDone ? "q-done" : "q-open", b2));
      /* 主线③ 成员实力 */
      const growth = Game.avgPwr(st) - (st.pwrBase || 0);
      const bar3 = this.el("div", "mc-bar pop"); bar3.innerHTML = "<i style=\"width:" + Game.avgPwr(st) + "%\"></i>";
      const b3 = this.el("div", "");
      b3.appendChild(this.el("div", "mc-bar-label", [this.el("span", "", "全团平均实力"), this.el("span", "", Game.avgPwr(st) + "（较年初 " + (growth >= 0 ? "+" : "") + growth + "）")]));
      b3.appendChild(bar3);
      box.appendChild(mkCard("主线③ · 提升成员实力",
        growth >= 5 ? "✔ 淬炼有成" : "进行中", growth >= 5 ? "q-done" : "q-open", b3));
      /* 主线④ 分担叶盛（分团线：专注对应分团事务） */
      const dutyPost = Game.branchDutyPost(st);
      const bar4 = this.el("div", "mc-bar bond"); bar4.innerHTML = "<i style=\"width:" + (100 - st.burden) + "%\"></i>";
      const b4 = this.el("div", "");
      b4.appendChild(this.el("div", "mc-bar-label", [this.el("span", "", dutyPost ? dutyPost + "的事务压力" : "叶盛的负担"), this.el("span", "", st.burden + "/100")]));
      b4.appendChild(bar4);
      box.appendChild(mkCard(dutyPost ? "主线④ · 专注" + dutyPost + "事务" : "主线④ · 分担叶盛",
        st.burden <= 30 ? "✔ 负担已减至低位" : st.burden >= 80 ? "⚠ 负担过重" : "进行中",
        st.burden <= 30 ? "q-done" : "", b4));
      /* 主线⑤ 团体影响力 */
      const marks = [
        st.flags.tvCny ? "卫视春晚×" + st.flags.tvCny : null,
        st.flags.s7 ? "7SENSES" : null,
        st.flags.aji ? "阿吉资源线" : null,
        st.heat >= 80 ? "热度长红" : null,
      ].filter(Boolean);
      const b5 = this.el("div", "quest-detail", "当前热度 " + st.heat + " / 100" + (marks.length ? "　|　里程碑：" + marks.join(" · ") : "　|　提示：会后找工作人员阿吉谈谈"));
      box.appendChild(mkCard("主线⑤ · 提高团体影响力",
        st.heat >= 80 ? "✔ 影响力出圈" : "进行中", st.heat >= 80 ? "q-done" : "q-open", b5));
      /* 主线⑥ 原创公演（复刻模式：新复刻公演；队伍数经 headTeams 动态——XII 实存计入） */
      const rep17 = Game.isReplicate(st);
      const nT6 = Game.headTeams(st).length;
      const b6 = this.el("div", "quest-detail",
        Game.headTeams(st).map(t => (st.orig[t] ? "✔ " : "○ ") + t).join("　")
        + "　|　已完成 " + Game.origCount(st) + "/" + nT6 + " 套（" + (rep17 ? "山本学：让它们像自己的舞台一样立起来" : "王子杰：自己的歌，才是根") + "）");
      box.appendChild(mkCard(rep17 ? "主线⑥ · " + nT6 + "套新复刻公演" : "主线⑥ · 本部原创公演",
        Game.origCount(st) >= nT6 ? "✔ 全部首演" : "进行中", Game.origCount(st) >= nT6 ? "q-done" : "q-open", b6));
      this.renderActions();
      return;
    }

    /* ============ 2018 线（星阵重列）：六条主线看板 ============ */
    if (st.era === "2018") {
      const mkCard = (name, tag, tagCls, body) => {
        const c = this.el("div", "quest-card");
        const head = this.el("div", "quest-head", this.el("span", "quest-name", name));
        head.appendChild(this.el("span", "quest-tag " + tagCls, tag));
        c.appendChild(head);
        if (body) c.appendChild(body);
        return c;
      };
      const r18 = st.reorg18;
      const kept18 = !!st.flags.xiiKept18;
      /* 主线① 全团大重组（保留XII为四步，取消为三步） */
      const steps18 = kept18 ? 4 : 3;
      const dots18 = this.el("div", "quest-progress");
      for (let i = 1; i <= steps18; i++) dots18.appendChild(this.el("div", "p-dot" + (r18.stage >= i ? " on" : "")));
      const b1 = this.el("div", "");
      b1.appendChild(this.el("div", "quest-detail", r18.done
        ? "✔ 新编制名单已公布——" + (kept18 ? "Team XII 保留" : "Team XII 完成历史使命") + " · Team FT 成立，星阵重列"
        : r18.stage >= 2
        ? "编制会待开：逐人定队（每队13~23人）+ 队长队副任命，确认后公布名单"
        : (kept18 ? "编制对象：SII / NII / HII / X / XII / FT / 预备生（含 XII 编制确认）" : "编制对象：SII / NII / HII / X / FT / 预备生")));
      b1.appendChild(dots18);
      box.appendChild(mkCard("主线① · 全团大重组", r18.done ? "✔ 组阁落地" : kept18 ? "保留XII" : "XII谢幕", r18.done ? "q-done" : "q-open", b1));
      /* 主线② 预备生汇报公演 */
      const p18 = st.prep18;
      box.appendChild(mkCard("主线② · 预备生汇报公演",
        p18.promoted >= 5 ? "✔ 新星升格" : p18.sys ? "制度运行中" : "待推行",
        p18.promoted >= 5 ? "q-done" : "q-open",
        this.el("div", "quest-detail", "舞台总监马跃每四个月汇报公演情况：表现优异的预备生由总监定队升格（含分团上调）——年内升格 " + p18.promoted + " / 5 人")));
      /* 主线③ 年度活动筹备 */
      const geTip = "（任意成员完成总选连霸，即升入荣誉殿堂）";
      const b18_3 = this.el("div", "");
      b18_3.appendChild(this.el("div", "quest-desc",
        (st.geDone ? "总决选 ✔（第一名：" + st.geResult.top1 + "）" : "总决选 7月 · 筹备度 " + st.gePlan + "/100")
        + "　|　" +
        (st.rtDone ? "金曲大赏 ✔（" + st.rtScore + "/100）" : "金曲大赏 12月 · 筹备度 " + st.rtPlan + "/100")));
      if (!st.geDone || !st.rtDone) {
        const bar18ge = this.el("div", "mc-bar pop"); bar18ge.innerHTML = "<i style=\"width:" + (st.geDone ? 100 : st.gePlan) + "%\"></i>";
        b18_3.appendChild(this.el("div", "mc-bar-label", [this.el("span", "", "总决选筹备度"), this.el("span", "", st.geDone ? "✔" : st.gePlan + "/100")]));
        b18_3.appendChild(bar18ge);
        const bar18rt = this.el("div", "mc-bar bond"); bar18rt.innerHTML = "<i style=\"width:" + (st.rtDone ? 100 : st.rtPlan) + "%\"></i>";
        b18_3.appendChild(this.el("div", "mc-bar-label", [this.el("span", "", "金曲大赏筹备度"), this.el("span", "", st.rtDone ? "✔" : st.rtPlan + "/100")]));
        b18_3.appendChild(bar18rt);
      }
      b18_3.appendChild(this.el("div", "quest-detail", "总选举（7月「砥砺前行」）+ 金曲大赏（12月）" + geTip));
      box.appendChild(mkCard("主线③ · 年度活动筹备",
        st.geDone && st.rtDone ? "✔ 双活动收官" : st.geDone ? "总选已落幕" : "进行中", st.geDone && st.rtDone ? "q-done" : "q-open",
        b18_3));
      /* 主线④ 复刻双面偶像（仅 shuangmian17=plan） */
      if (st.decisions.shuangmian17 === "plan") {
        const sm = st.sm18;
        box.appendChild(mkCard("主线④ · 复刻《双面偶像》", sm.done ? "✔ 首演落幕" : sm.team ? "承办：" + sm.team : "待立项", sm.done ? "q-done" : "q-open",
          this.el("div", "quest-detail", sm.done ? "✔ " + sm.team + " 承办复刻成功——广州的舞台在上海重生" : sm.team ? "排练推进中（队伍平均实力 " + Game.avgTeamPwr(st, sm.team) + " 影响效果）" : "选定承办队伍后立项（队伍平均实力影响复刻效果）")));
      }
      /* 主线⑤ 备战鹅厂选秀 */
      const s18 = st.show18;
      box.appendChild(mkCard("主线⑤ · 备战鹅厂选秀",
        s18.done && (!st.decisions.gejiahui17 || st.decisions.gejiahui17 !== "promise" || s18.album) ? (st.decisions.gejiahui17 === "promise" ? "✔ 出征+专辑" : "✔ 首轮录制") : s18.done ? "录制完成" : s18.squad ? "集训中" : "待点将",
        s18.done && (st.decisions.gejiahui17 !== "promise" || s18.album) ? "q-done" : "q-open",
        this.el("div", "quest-detail", s18.done
          ? "✔ 派遣 " + (s18.squad ? s18.squad.length : 0) + " 人完成首轮录制" + (st.decisions.gejiahui17 === "promise" && !s18.album ? "——别忘了个人的约定：为葛佳慧发行专辑" : "")
          : s18.squad ? "封闭集训推进中" : "派遣至少 11 人出征" + (st.decisions.gejiahui17 === "promise" ? "（葛佳慧自动占一席）" : ""))));
      /* 主线⑥ 分担叶盛/分担分团 */
      const dutyPost18 = Game.branchDutyPost(st);
      box.appendChild(mkCard(dutyPost18 ? "主线⑥ · 分担分团（" + dutyPost18 + "）" : "主线⑥ · 分担叶盛",
        "常设", "q-open", this.el("div", "quest-detail", dutyPost18 ? "分团巡访与事务值班：兼顾" + dutyPost18 + "的日常" : "走访成员与替叶盛值班，给大管家松绑")));
      this.renderActions();
      return;
    }

    /* ============ 2024 线（焕新）：主线看板 ============ */
    if (st.era === "2024") {
      const mkCard = (name, tag, tagCls, body) => {
        const c = this.el("div", "quest-card");
        const head = this.el("div", "quest-head", this.el("span", "quest-name", name));
        head.appendChild(this.el("span", "quest-tag " + tagCls, tag));
        c.appendChild(head);
        if (body) c.appendChild(body);
        return c;
      };
      const dots = (n, cur) => {
        const d = this.el("div", "quest-progress");
        for (let i = 1; i <= n; i++) d.appendChild(this.el("div", "p-dot" + (cur >= i ? " on" : "")));
        return d;
      };
      /* 经济态势 */
      box.appendChild(mkCard("经济态势 · 融资到位", "王陶体制", "q-open",
        this.el("div", "quest-detail", "陶莺主持台前、王婧退居幕后——子杰的融资到位，董事会组建之年"
          + (st.flags.virt23Done ? "；虚拟常态化每月+" + (STORY.VIRT23_INCOME || 8) + "万" : "")
          + (st.flags.cgt23Open ? "；成都丝芭每月+" + (STORY.CGT23_INCOME || 15) + "万" : "")
          + (st.flags.hx24Done ? "；猎星少女每月+" + (STORY.HX24_INCOME || 6) + "万" : "")
          + (st.flags.aw9Shop21Done ? "；电商常态化每月+15万" : ""))));
      /* 主线一 董事会组建 */
      box.appendChild(mkCard("主线一 · 董事会组建", st.flags.board24Done ? "✔ 已成席" : "进行中", st.flags.board24Done ? "q-done" : "q-open",
        this.el("div", "quest-detail", st.flags.board24Done
          ? "✔ 董事推荐名单过会：" + (st.decisions.board24 || []).join("、")
          : "融资到位——推荐名额按章程：基础 1 人；兼任任意分团 +1；原创路线 +1。当前可推荐 " + (STORY.board24Seats ? STORY.board24Seats(st) : 3) + " 人入董事会（行动「董事会组建」）")));
      /* 主线二 猎星少女（4 场月度比拼 → 获胜队伍点将首发） */
      box.appendChild(mkCard("主线二 · 元宇宙推进（猎星少女）", st.flags.hx24Done ? "✔ 已成团" : "进行中", st.flags.hx24Done ? "q-done" : "q-open",
        this.el("div", "quest-detail", st.flags.hx24Done
          ? "✔ 首发成团：" + (st.decisions.hx24 || []).join("、") + "（每月+" + (STORY.HX24_INCOME || 6) + "万）"
          : (st.hx24 && st.hx24.winner)
            ? "★四场比拼收官，获胜队伍：「" + st.hx24.winner + "」——点将五人作为首发成员"
            : "拍板后共 4 个月：每月选一支队伍（本部/分团，成员>5人）出战比拼（" + (st.hx24 ? st.hx24.rounds.length : 0) + "/4 场）\n比拼因素：队伍磨合度、成员人气总和、成员与总监羁绊总和、成员MC值总和——得分最高的出战队伍获胜")));
      /* 主线三 最佳拍档收官季 + 总选恢复传统 */
      const bBp24 = this.el("div", "");
      bBp24.appendChild(this.el("div", "quest-detail", st.bp24.done ? "✔ 收官特辑已播出（综艺体面收官）" : "综艺两段：收官季立项 → 收官特辑录制"));
      if (!st.bp24.done) bBp24.appendChild(dots(2, st.bp24.stage));
      box.appendChild(mkCard("主线三 · 最佳拍档收官季", st.bp24.done ? "✔ 已收官" : "进行中", st.bp24.done ? "q-done" : "q-open", bBp24));
      const bGe24 = this.el("div", "");
      bGe24.appendChild(this.el("div", "quest-detail",
        "总选恢复传统模式 · 青春盛典（8月开榜）　|　" + (st.geDone ? "开榜 ✔（第一名：" + (st.geResult && st.geResult.top1 || "——") + "）" : "8月开榜")
        + "　|　" + (st.rtDone ? "金曲大赏 ✔（" + st.rtScore + "/100）" : "金曲大赏 12月")));
      if (!st.geDone || !st.rtDone) {
        if (!st.geDone) {
          const bar24ge = this.el("div", "mc-bar pop"); bar24ge.innerHTML = "<i style=\"width:" + st.gePlan + "%\"></i>";
          bGe24.appendChild(this.el("div", "mc-bar-label", [this.el("span", "", "年度活动筹备度"), this.el("span", "", st.gePlan + "/100")]));
          bGe24.appendChild(bar24ge);
        }
        if (!st.rtDone) {
          const bar24rt = this.el("div", "mc-bar bond"); bar24rt.innerHTML = "<i style=\"width:" + st.rtPlan + "%\"></i>";
          bGe24.appendChild(this.el("div", "mc-bar-label", [this.el("span", "", "金曲大赏筹备度"), this.el("span", "", st.rtPlan + "/100")]));
          bGe24.appendChild(bar24rt);
        }
      }
      box.appendChild(mkCard("主线三' · 总选恢复传统",
        st.geDone && st.rtDone ? "✔ 双活动收官" : "进行中", st.geDone && st.rtDone ? "q-done" : "q-open", bGe24));
      /* 主线四 年度活动策划 */
      const bAct24 = this.el("div", "");
      bAct24.appendChild(this.el("div", "quest-detail", st.act24.done ? "✔ 去年TOP16巡演收官（年度活动模板立住）" : "三步：与陶莺谈话·总选章程改革拍板 → 方案定稿 → 去年TOP16巡演落地"));
      if (!st.act24.done) bAct24.appendChild(dots(3, st.act24.stage));
      box.appendChild(mkCard("主线四 · 年度活动策划", st.act24.done ? "✔ 已落地" : "进行中", st.act24.done ? "q-done" : "q-open", bAct24));
      /* 主线五 AIGC 探索 */
      const bAigc = this.el("div", "");
      bAigc.appendChild(this.el("div", "quest-detail", st.aigc24.done ? "✔ 储备白皮书已定稿（移交 2025 规划）" : "三段：行业调研 → 内部试点 → 储备评估（明年发展方向）"));
      if (!st.aigc24.done) bAigc.appendChild(dots(3, st.aigc24.stage));
      box.appendChild(mkCard("主线五 · AIGC 探索", st.aigc24.done ? "✔ 已探路" : "进行中", st.aigc24.done ? "q-done" : "q-open", bAigc));
      /* 延续：成都丝芭（now 未开幕：2023 跨年 / 自动立项；两年期限最后一年） */
      if (st.decisions.cgt23Plan === "now" && !st.flags.cgt23Open) {
        const bCg24 = this.el("div", "");
        bCg24.appendChild(this.el("div", "quest-detail", "两年期限最后一年：立项签约 → 场馆建设 → 开业筹备（开幕后每月+" + (STORY.CGT23_INCOME || 15) + "万）"));
        bCg24.appendChild(dots(3, st.cgt23.stage));
        box.appendChild(mkCard("延续 · 成都丝芭", "两年期限", "q-open", bCg24));
      }
      this.renderActions();
      return;
    }

    /* ============ 2025 线（启航）：主线看板 ============ */
    if (st.era === "2025") {
      const mkCard = (name, tag, tagCls, body) => {
        const c = this.el("div", "quest-card");
        const head = this.el("div", "quest-head", this.el("span", "quest-name", name));
        head.appendChild(this.el("span", "quest-tag " + tagCls, tag));
        c.appendChild(head);
        if (body) c.appendChild(body);
        return c;
      };
      const dots = (n, cur) => {
        const d = this.el("div", "quest-progress");
        for (let i = 1; i <= n; i++) d.appendChild(this.el("div", "p-dot" + (cur >= i ? " on" : "")));
        return d;
      };
      /* 经济态势 */
      box.appendChild(mkCard("经济态势 · 影视部停用", "陶总主持", "q-open",
        this.el("div", "quest-detail", "影视部暂时停用（无投资项目，8月投资收益兑换×80%）"
          + (st.flags.hx24Done ? "；猎星少女每月+" + (STORY.HX24_INCOME || 6) + "万" : "")
          + (st.flags.pf25Done ? "；新平台每月+" + (STORY.PF25_INCOME || 10) + "万" : "")
          + (st.flags.aw9Shop21Done ? "；电商常态化每月+15万" : ""))));
      /* 主线一 影视部成员安置 */
      box.appendChild(mkCard("主线一 · 影视部成员安置", st.flags.film25Done ? "✔ 已安置" : "进行中", st.flags.film25Done ? "q-done" : "q-open",
        this.el("div", "quest-detail", st.flags.film25Done
          ? "✔ 安置名册归档：影视部停用落地（保留合约/体面分手逐人拍板完成）"
          : "影视部在册签约艺人逐人拍板：保留合约（偶像出身75%／参演过项目100%；非偶像50%／参演75%）或体面分开（行动「影视部成员安置」）")));
      /* 主线二 粉丝平台更新 */
      const bPf = this.el("div", "");
      bPf.appendChild(this.el("div", "quest-detail", st.pf25.done
        ? "✔ 新平台上线（口袋48完成迁移，每月+" + (STORY.PF25_INCOME || 10) + "万）"
        : "三段：平台评估与方案（与邓森林）→ 新平台开发内测 → 口袋48用户迁移上线"));
      if (!st.pf25.done) bPf.appendChild(dots(3, st.pf25.stage));
      box.appendChild(mkCard("主线二 · 粉丝交互平台更新", st.pf25.done ? "✔ 已上线" : "进行中", st.pf25.done ? "q-done" : "q-open", bPf));
      /* 主线三 香港总选与开分团考察 */
      const bHk = this.el("div", "");
      bHk.appendChild(this.el("div", "quest-detail", st.hk25.done
        ? "✔ 考察报告归档（结论：" + (st.decisions.hk25Report === "recommend" ? "推荐立项" : "暂缓储备") + "）"
        : "三段：与陶莺谈话 → 赴港考察 → 考察报告拍板（开分团可行性）"));
      if (!st.hk25.done) bHk.appendChild(dots(3, st.hk25.stage));
      box.appendChild(mkCard("主线三 · 香港总选与开分团考察", st.hk25.done ? "✔ 已归档" : "进行中", st.hk25.done ? "q-done" : "q-open", bHk));
      /* 年度活动：总选（香港）+ 金曲大赏——筹备度可视化（2026-XX 修复：此前仅文字无进度条） */
      const bGe25 = this.el("div", "");
      bGe25.appendChild(this.el("div", "quest-detail",
        "第十二届青春盛典 · 移师香港（8月开榜）　|　" + (st.geDone ? "开榜 ✔（第一名：" + (st.geResult && st.geResult.top1 || "——") + "）" : "8月开榜")
        + "　|　" + (st.rtDone ? "金曲大赏 ✔（" + st.rtScore + "/100）" : "金曲大赏 12月")));
      if (!st.geDone) {
        const bar25ge = this.el("div", "mc-bar pop"); bar25ge.innerHTML = "<i style=\"width:" + st.gePlan + "%\"></i>";
        bGe25.appendChild(this.el("div", "mc-bar-label", [this.el("span", "", "总决选筹备度（香港青春盛典）"), this.el("span", "", st.gePlan + "/100")]));
        bGe25.appendChild(bar25ge);
      }
      if (!st.rtDone) {
        const bar25rt = this.el("div", "mc-bar bond"); bar25rt.innerHTML = "<i style=\"width:" + st.rtPlan + "%\"></i>";
        bGe25.appendChild(this.el("div", "mc-bar-label", [this.el("span", "", "金曲大赏筹备度"), this.el("span", "", st.rtPlan + "/100")]));
        bGe25.appendChild(bar25rt);
      }
      if (!st.geDone || !st.rtDone) {
        bGe25.appendChild(this.el("div", "quest-detail", "「筹备青春盛典（香港）」4~7月可用 ·「筹备金曲大赏」10~12月可用"));
      }
      box.appendChild(mkCard("年度活动 · 香港总选与大赏",
        st.geDone && st.rtDone ? "✔ 双活动收官" : "进行中", st.geDone && st.rtDone ? "q-done" : "q-open", bGe25));
      this.renderActions();
      return;
    }

    /* ============ 2023 线（交棒）：主线看板 ============ */
    if (st.era === "2023") {
      const mkCard = (name, tag, tagCls, body) => {
        const c = this.el("div", "quest-card");
        const head = this.el("div", "quest-head", this.el("span", "quest-name", name));
        head.appendChild(this.el("span", "quest-tag " + tagCls, tag));
        c.appendChild(head);
        if (body) c.appendChild(body);
        return c;
      };
      const dots = (n, cur) => {
        const d = this.el("div", "quest-progress");
        for (let i = 1; i <= n; i++) d.appendChild(this.el("div", "p-dot" + (cur >= i ? " on" : "")));
        return d;
      };
      /* 经济态势 */
      box.appendChild(mkCard("经济态势 · 开源节流", "资金收紧", "q-open",
        this.el("div", "quest-detail", "大股东抛售、全资控股更替——开源节流之年"
          + (st.flags.virt23Done ? "；虚拟常态化每月+" + (STORY.VIRT23_INCOME || 8) + "万" : "")
          + (st.flags.cgt23Open ? "；成都丝芭每月+" + (STORY.CGT23_INCOME || 15) + "万" : "")
          + (st.flags.aw9Shop21Done ? "；电商常态化每月+15万" : ""))));
      /* 主线① 虚拟常态化 */
      const vt = st.virt23;
      const bVt = this.el("div", "");
      bVt.appendChild(this.el("div", "quest-detail", vt.done ? "✔ 虚拟形象公演常态化＋虚拟形象直播——常态化运营中" : "三段：常态化机制搭建 → 虚拟直播试运行 → 运营评估"));
      if (!vt.done) bVt.appendChild(dots(3, vt.stage));
      box.appendChild(mkCard("主线① · 虚拟直播、公演的构建", vt.done ? "✔ 已常态化" : "进行中", vt.done ? "q-done" : "q-open", bVt));
      /* 主线二 成都丝芭（cgt23Plan=now 时追加；later 显示 2024 自动立项） */
      if (st.decisions.cgt23Plan === "now") {
        const cg = st.cgt23;
        const bCg = this.el("div", "");
        bCg.appendChild(this.el("div", "quest-detail", cg.done ? "✔ 成都丝芭已开幕（成渝双城·融资资本）" : "两年内〔2023~2024〕须开幕：立项签约 → 场馆建设 → 开业筹备"));
        if (!cg.done) bCg.appendChild(dots(3, cg.stage));
        box.appendChild(mkCard("主线二 · 成都丝芭开幕", cg.done ? "✔ 灯牌已亮" : "进行中（两年期限）", cg.done ? "q-done" : "q-open", bCg));
      } else if (st.decisions.cgt23Plan === "later") {
        box.appendChild(mkCard("主线二 · 成都丝芭", "明年自动立项", "q-open",
          this.el("div", "quest-detail", "今年不追加——2024 年自动立项成立（子杰军令状：两年内开幕）")));
      }
      /* 主线三 恢复旗号 */
      const bRg = this.el("div", "");
      const rgBej = !!st.flags.reorg23BEJ48, rgCkg = !!st.flags.reorg23CKG48;
      bRg.appendChild(this.el("div", "quest-detail", st.flags.reorg23Done
        ? "✔ CKG48/BEJ48 重建队伍建制（BEJ48 Team B/E/J · CKG48 Team K/C）"
        : "小组阁分队：BEJ48（Team B/E/J）" + (rgBej ? " ✔" : "") + " · CKG48（Team K/C）" + (rgCkg ? " ✔" : "")));
      box.appendChild(mkCard("主线三 · 恢复旗号", st.flags.reorg23Done ? "✔ 旗号全复" : "进行中", st.flags.reorg23Done ? "q-done" : "q-open", bRg));
      /* 主线四 两大年度活动 */
      const partner23 = st.decisions.geMode21 === "partner";
      const bAct23 = this.el("div", "");
      bAct23.appendChild(this.el("div", "quest-detail",
        (partner23 ? "组合模式 · 年度最佳拍档（8月开榜 · 公开前33名）" : "青春盛典（8月开榜）＋《最佳拍档》第三季（6月开榜 · 前五）")
        + "　|　" + (st.geDone ? "开榜 ✔（第一名：" + (st.geResult && st.geResult.top1 || "——") + "）" : "8月开榜")
        + "　|　" + (st.rtDone ? "金曲大赏 ✔（" + st.rtScore + "/100）" : "金曲大赏 12月")));
      if (st.decisions.geMode21) {
        const picked23 = (st.decisions.gePicked23 || []).length;
        const auto23 = (st.decisions.geAutoPairs23 || []).length;
        const singles23 = Game.bp23RemainingSingles ? Game.bp23RemainingSingles(st).length : 0;
        bAct23.appendChild(this.el("div", "quest-detail", st.flags.b23Filled23
          ? "第三季拍档名单 ✔（共 " + (st.decisions.gePairs23 || []).length + " 组"
            + ((st.decisions.geB23Dropped || []).length ? "；剔除：" + st.decisions.geB23Dropped.join("、") : "") + "）"
          : "组队：钦点 " + picked23 + "/5 组 · 自动组队 " + auto23 + " 组（避开第二届名单） · 单身赛道 " + singles23 + " 人（补配期限 " + (partner23 ? "7" : "5") + " 月）"));
      }
      if (!st.geDone || !st.rtDone) {
        if (!st.geDone) {
          const bar23ge = this.el("div", "mc-bar pop"); bar23ge.innerHTML = "<i style=\"width:" + st.gePlan + "%\"></i>";
          bAct23.appendChild(this.el("div", "mc-bar-label", [this.el("span", "", "年度活动筹备度"), this.el("span", "", st.gePlan + "/100")]));
          bAct23.appendChild(bar23ge);
        }
        if (!st.rtDone) {
          const bar23rt = this.el("div", "mc-bar bond"); bar23rt.innerHTML = "<i style=\"width:" + st.rtPlan + "%\"></i>";
          bAct23.appendChild(this.el("div", "mc-bar-label", [this.el("span", "", "金曲大赏筹备度"), this.el("span", "", st.rtPlan + "/100")]));
          bAct23.appendChild(bar23rt);
        }
      }
      box.appendChild(mkCard("主线四 · 两大年度活动",
        st.geDone && st.rtDone ? "✔ 双活动收官" : "进行中", st.geDone && st.rtDone ? "q-done" : "q-open", bAct23));
      /* 主线四'（仅 classic）最佳拍档第三季 */
      if (!partner23) {
        box.appendChild(mkCard("《最佳拍档》第三季",
          st.flags.bp23ClassicDone ? "✔ 已开榜" : st.flags.b23Filled23 ? "名单已收口 · 待开榜" : "进行中",
          st.flags.bp23ClassicDone ? "q-done" : "q-open",
          this.el("div", "quest-detail", st.flags.bp23ClassicDone
            ? "✔ 第三季开榜（前五已公布；第一名组合双人旅行待明年回收）"
            : "赛制同去年——除了你点将的，不得出现第二届的配对（第一届的老搭档可以重逢）")));
      }
      /* 主线五 失格值惩戒 */
      const fineN = (st.flags.fine23List || []).length;
      const dqPool = st.members.filter(m => (m.status === "active" || m.status === "branch") && !m.hall && m.dq != null);
      const avgDq = dqPool.length ? Math.round(dqPool.reduce((s, m) => s + (m.dq || 0), 0) / dqPool.length * 10) / 10 : 0;
      box.appendChild(mkCard("主线五 · 控制失格值",
        avgDq && avgDq <= 20 ? "✔ 情势可控" : "盯紧", avgDq && avgDq <= 20 ? "q-done" : "q-open",
        this.el("div", "quest-detail", "开源节流新政：对高失格值成员（≥" + (STORY.DQFINE_MIN || 40) + "）罚款惩戒（月度行动「失格值罚款惩戒」）——本年已惩戒 " + fineN + " 人 · 全团平均失格值 " + avgDq)));
      this.renderActions();
      return;
    }

    /* ============ 2020 线（共渡）：疫情年看板 ============ */
    /* ============ 2022 线（元宇宙）：主线看板 ============ */
    if (st.era === "2022") {
      const mkCard = (name, tag, tagCls, body) => {
        const c = this.el("div", "quest-card");
        const head = this.el("div", "quest-head", this.el("span", "quest-name", name));
        head.appendChild(this.el("span", "quest-tag " + tagCls, tag));
        c.appendChild(head);
        if (body) c.appendChild(body);
        return c;
      };
      const dots = (n, cur) => {
        const d = this.el("div", "quest-progress");
        for (let i = 1; i <= n; i++) d.appendChild(this.el("div", "p-dot" + (cur >= i ? " on" : "")));
        return d;
      };
      /* 经济态势 */
      box.appendChild(mkCard("经济态势 · 元宇宙", "全面恢复", "q-open",
        this.el("div", "quest-detail", "线下全面恢复；元宇宙体系落地后每月+" + (STORY.MV22_INCOME || 10) + "万" + (st.flags.aw9Shop21Done ? "，电商常态化每月+15万" : ""))));
      /* 主线① 元宇宙 */
      const mv = st.mv22;
      const bMv = this.el("div", "");
      bMv.appendChild(this.el("div", "quest-detail", mv.done ? "✔ 元宇宙体系立住——虚拟剧场常态化运营" : "三段：概念立项 → 技术搭建 → 首场元宇宙特别公演"));
      if (!mv.done) bMv.appendChild(dots(3, mv.stage));
      box.appendChild(mkCard("主线① · 打造「元宇宙」概念基础", mv.done ? "✔ 已立住" : "进行中", mv.done ? "q-done" : "q-open", bMv));
      /* 主线③ 十周年演唱会 */
      const cc = st.concert22;
      const bCc = this.el("div", "");
      bCc.appendChild(this.el("div", "quest-detail", cc.done ? "✔ 已落幕（参与 " + cc.n + " 人）" : "定档10月：立项（毕业成员/续约/转岗自动回归，荣誉毕业生50%、影视部75%）→ 彩排合成（9月前）→ 10月正式举办；错过档期扣年度评分"));
      if (!cc.done) bCc.appendChild(dots(3, cc.stage));
      box.appendChild(mkCard("主线③ · 十周年演唱会", cc.done ? "✔ 十年灯全亮" : "进行中", cc.done ? "q-done" : "q-open", bCc));
      /* 主线② 年度活动（模式自动沿用 2021） */
      const partner22 = st.decisions.geMode21 === "partner";
      const bAct = this.el("div", "");
      bAct.appendChild(this.el("div", "quest-detail",
        (partner22 ? "组合模式 · 年度最佳拍档（8月开榜 · 公开前33名）" : "青春盛典（行业规范不再称总选，8月开榜）＋《最佳拍档》第二季（6月开榜 · 前五）")
        + "　|　" + (st.geDone ? "开榜 ✔（第一名：" + (st.geResult && st.geResult.top1 || "——") + "）" : "8月开榜")
        + "　|　" + (st.rtDone ? "金曲大赏 ✔（" + st.rtScore + "/100）" : "金曲大赏 12月")));
      if (st.decisions.geMode21) {
        const picked22 = (st.decisions.gePicked22 || []).length;
        const auto22 = (st.decisions.geAutoPairs22 || []).length;
        const singles22 = Game.bp22RemainingSingles ? Game.bp22RemainingSingles(st).length : 0;
        bAct.appendChild(this.el("div", "quest-detail", st.flags.b22Filled22
          ? "第二季拍档名单 ✔（共 " + (st.decisions.gePairs22 || []).length + " 组"
            + ((st.decisions.geB22Dropped || []).length ? "；剔除：" + st.decisions.geB22Dropped.join("、") : "") + "）"
          : "组队：钦点 " + picked22 + "/5 组 · 自动组队 " + auto22 + " 组（避开去年名单） · 单身赛道 " + singles22 + " 人（补配期限 " + (partner22 ? "7" : "5") + " 月）"));
      }
      if (!st.geDone || !st.rtDone) {
        if (!st.geDone) {
          const bar22ge = this.el("div", "mc-bar pop"); bar22ge.innerHTML = "<i style=\"width:" + st.gePlan + "%\"></i>";
          bAct.appendChild(this.el("div", "mc-bar-label", [this.el("span", "", "年度活动筹备度"), this.el("span", "", st.gePlan + "/100")]));
          bAct.appendChild(bar22ge);
        }
        if (!st.rtDone) {
          const bar22rt = this.el("div", "mc-bar bond"); bar22rt.innerHTML = "<i style=\"width:" + st.rtPlan + "%\"></i>";
          bAct.appendChild(this.el("div", "mc-bar-label", [this.el("span", "", "金曲大赏筹备度"), this.el("span", "", st.rtPlan + "/100")]));
          bAct.appendChild(bar22rt);
        }
      }
      box.appendChild(mkCard("主线② · 两大年度活动",
        st.geDone && st.rtDone ? "✔ 双活动收官" : "进行中", st.geDone && st.rtDone ? "q-done" : "q-open", bAct));
      /* 主线④（仅 classic） */
      if (!partner22) {
        box.appendChild(mkCard("主线④ · 《最佳拍档》第二季",
          st.flags.bp22ClassicDone ? "✔ 已开榜" : st.flags.b22Filled22 ? "名单已收口 · 待开榜" : "进行中",
          st.flags.bp22ClassicDone ? "q-done" : "q-open",
          this.el("div", "quest-detail", st.flags.bp22ClassicDone
            ? "✔ 第二季开榜（前五已公布；第一名组合双人旅行待明年回收）"
            : "赛制同去年，但除了你点将的，不许重复去年的组队（自动组队/收口均避开去年名单）")));
      }
      /* 主线⑤（通用，双模式均可） */
      const ruleDoneN = Object.keys(st.flags.rule22Teams || {}).length;
      box.appendChild(mkCard("主线⑤ · 成员守则培训",
        st.flags.rule22AllDone ? "✔ 全员覆盖" : "进行中", st.flags.rule22AllDone ? "q-done" : "q-open",
        this.el("div", "quest-detail", st.flags.rule22AllDone
          ? "✔ 每队（含分团）至少培训一次——叶盛的台账写满了"
          : "叶盛要求：每队（含分团）今年至少一次——已覆盖 " + ruleDoneN + " 队")));
      this.renderActions();
      return;
    }

    /* ============ 2021 线（春潮）：四条主线看板 ============ */
    if (st.era === "2021") {
      const mkCard = (name, tag, tagCls, body) => {
        const c = this.el("div", "quest-card");
        const head = this.el("div", "quest-head", this.el("span", "quest-name", name));
        head.appendChild(this.el("span", "quest-tag " + tagCls, tag));
        c.appendChild(head);
        if (body) c.appendChild(body);
        return c;
      };
      const dots = (n, cur) => {
        const d = this.el("div", "quest-progress");
        for (let i = 1; i <= n; i++) d.appendChild(this.el("div", "p-dot" + (cur >= i ? " on" : "")));
        return d;
      };
      /* 经济态势 */
      box.appendChild(mkCard("经济态势 · 春潮", st.month <= 3 ? "疫情收尾" : "全面恢复", "q-open",
        this.el("div", "quest-detail", st.month <= 3 ? "1~3 月：收益八折（支出正常）——剧场灯亮了，但账要慢半拍" : "4 月起：线上线下双轨全面恢复")));
      /* 主线① 电商领域 */
      const aw = st.aw9shop21;
      const bAw = this.el("div", "");
      bAw.appendChild(this.el("div", "quest-detail", aw.done ? "✔ AW9 电商直播常态化运营（每月 +15 万）" : "三段：直播间搭建 → 首播 → 常态化运营"));
      if (!aw.done) bAw.appendChild(dots(3, aw.stage));
      bAw.appendChild(this.el("div", "quest-detail", "AW9 满员机制：正式成员 " + (st.decisions.unitsAW9 || []).length + " 人 / 预备役 " + (st.decisions.unitsAW9R || []).length + " 人——正式成员不在籍时预备役最高人气顶上"));
      box.appendChild(mkCard("主线① · 拓展电商领域", aw.done ? "✔ 常态化运营" : "进行中", aw.done ? "q-done" : "q-open", bAw));
      /* 主线② 疫苗 */
      const vac = st.vaccine21;
      const bVac = this.el("div", "");
      bVac.appendChild(this.el("div", "quest-detail", vac.done ? "✔ 全团两针接种 100%——后续月度疫情文案分叉已开" : "两针：集体预约接种 → 第二针收官"));
      if (!vac.done) bVac.appendChild(dots(2, vac.stage));
      box.appendChild(mkCard("主线② · 注射疫苗", vac.done ? "✔ 全员两针" : "进行中", vac.done ? "q-done" : "q-open", bVac));
      /* 主线③ 海外选秀 */
      const gp = st.gp21;
      const bGp = this.el("div", "");
      bGp.appendChild(this.el("div", "quest-detail", gp.done ? "✔ 出征集训完成（" + (st.decisions.gp21Squad || []).join("、") + "）" : gp.stage === 0 ? "名额传达：5 个名额，总监点将" : "出征集训"));
      if (!gp.done) bGp.appendChild(dots(2, gp.stage));
      box.appendChild(mkCard("主线③ · 备战海外选秀", gp.done ? "✔ 征训完成" : "进行中", gp.done ? "q-done" : "q-open", bGp));
      /* 主线④ 年度活动筹备 */
      const ep = st.eventplan21;
      box.appendChild(mkCard("主线④ · 年度活动筹备（邓森林）", ep.done ? "✔ 风险预案与排期定稿" : "待推进", ep.done ? "q-done" : "q-open",
        this.el("div", "quest-detail", ep.done ? "✔ 年度活动风险预案与筹备排期已定稿" : "会后与邓森林商议：风险预案 → 筹备排期")));
      /* 年度活动（总选/金曲/最佳拍档组队） */
      const b21act = this.el("div", "");
      const mode21 = st.decisions.geMode21 === "partner" ? "《最佳拍档》改造总选（组队制，8月开榜·公开前33名）"
        : st.decisions.geMode21 === "classic" ? "传统总选「投票给作品」+《最佳拍档》独立综艺（6月开榜·前五）" : "年度活动方案未拍板";
      b21act.appendChild(this.el("div", "quest-detail",
        mode21 + "　|　" +
        (st.geDone ? "总决选 ✔（第一名：" + (st.geResult && st.geResult.top1 || "——") + "）" : st.decisions.geMode21 === "partner" ? "总决选 8 月开榜" : "总决选 8 月开榜")
        + "　|　" +
        (st.rtDone ? "金曲大赏 ✔（" + st.rtScore + "/100）" : "金曲大赏 12月")));
      if (st.decisions.geMode21) {
        const picked = (st.decisions.gePicked21 || []).length;
        const auto = (st.decisions.geAutoPairs21 || []).length;
        const singles = Game.bp21RemainingSingles ? Game.bp21RemainingSingles(st).length : 0;
        b21act.appendChild(this.el("div", "quest-detail", st.flags.b21Filled21
          ? "最佳拍档拍档名单 ✔（共 " + (st.decisions.gePairs21 || []).length + " 组"
            + ((st.decisions.geB21Dropped || []).length ? "；剔除：" + st.decisions.geB21Dropped.join("、") : "") + "）"
          : "组队：钦点 " + picked + "/5 组 · 自动组队 " + auto + " 组 · 单身赛道 " + singles + " 人（补配期限 " + (st.decisions.geMode21 === "partner" ? "7" : "5") + " 月）"));
      }
      if (!st.geDone || !st.rtDone) {
        if (!st.geDone) {
          const bar21ge = this.el("div", "mc-bar pop"); bar21ge.innerHTML = "<i style=\"width:" + st.gePlan + "%\"></i>";
          b21act.appendChild(this.el("div", "mc-bar-label", [this.el("span", "", "总决选筹备度"), this.el("span", "", st.gePlan + "/100")]));
          b21act.appendChild(bar21ge);
        }
        if (!st.rtDone) {
          const bar21rt = this.el("div", "mc-bar bond"); bar21rt.innerHTML = "<i style=\"width:" + st.rtPlan + "%\"></i>";
          b21act.appendChild(this.el("div", "mc-bar-label", [this.el("span", "", "金曲大赏筹备度"), this.el("span", "", st.rtPlan + "/100")]));
          b21act.appendChild(bar21rt);
        }
      }
      box.appendChild(mkCard("主线 · 年度活动",
        st.geDone && st.rtDone ? "✔ 双活动收官" : "进行中", st.geDone && st.rtDone ? "q-done" : "q-open", b21act));
      /* 分团态势 */
      const brFlags = ["SHY48", "CKG48", "TEB48"].filter(t => st.members.some(m => m.status === "branch" && m.branchTeam === t));
      box.appendChild(mkCard("分团态势", brFlags.length ? "旗号延续" : "无分团在册", "q-open",
        this.el("div", "quest-detail", brFlags.length
          ? brFlags.join("、") + " 在册（" + st.members.filter(m => m.status === "branch").length + " 人）；2021 分团新期生照常入册"
          : "无分团在册（IDFT 训练生池 " + st.members.filter(m => m.status === "idft").length + " 人）")));
      this.renderActions();
      return;
    }

    if (st.era === "2020") {
      const mkCard = (name, tag, tagCls, body) => {
        const c = this.el("div", "quest-card");
        const head = this.el("div", "quest-head", this.el("span", "quest-name", name));
        head.appendChild(this.el("span", "quest-tag " + tagCls, tag));
        c.appendChild(head);
        if (body) c.appendChild(body);
        return c;
      };
      /* 经济态势 */
      const eco20 = st.month <= 3
        ? "1~3 月：收益停止、支出减半（剧场停摆，公司半速运转）"
        : "4 月起：支出恢复正常、收益减半（上座受限，云公演补位）";
      box.appendChild(mkCard("经济态势 · 疫情年", st.month <= 3 ? "停摆中" : "半速运转", st.month <= 3 ? "q-open" : "q-open",
        this.el("div", "quest-detail", eco20)));
      /* 主线① 安置分团成员（仅去年保住分团时显示） */
      if (st.decisions.branch19Keep === "keep") {
        box.appendChild(mkCard("主线① · 安置分团成员", st.reorg20.done ? "✔ 全部归位" : "进行中", st.reorg20.done ? "q-done" : "q-open",
          this.el("div", "quest-detail", st.reorg20.done
            ? "✔ 上调本部/旗号留任/IDFT 全部归位——分团剧场已关停"
            : "CKG48/SHY48 解散：成员逐人拍板去向（上调本部每队13~23人" + (Game.keptBranchFlags20(st).length ? "；保留旗号的分团可留任16人" : "") + "；其余移入 IDFT）")));
      }
      /* 主线② 防疫与返工 */
      const c20 = st.covid20;
      const dotsC = this.el("div", "quest-progress");
      for (let i = 1; i <= 2; i++) dotsC.appendChild(this.el("div", "p-dot" + (c20.done || c20.stage >= i ? " on" : "")));
      const bC = this.el("div", "");
      bC.appendChild(this.el("div", "quest-detail", c20.done ? "✔ 全年零感染零事故——防疫台账归档" : "两段：防疫部署 → 返工安排"));
      bC.appendChild(dotsC);
      box.appendChild(mkCard("主线② · 防疫与返工", c20.done ? "✔ 体系建成" : "进行中", c20.done ? "q-done" : "q-open", bC));
      /* 主线③ 云公演 */
      const cl20 = st.cloud20;
      const dotsL = this.el("div", "quest-progress");
      for (let i = 1; i <= 3; i++) dotsL.appendChild(this.el("div", "p-dot" + (cl20.done || cl20.stage >= i ? " on" : "")));
      const bL = this.el("div", "");
      bL.appendChild(this.el("div", "quest-detail", cl20.done ? "✔ 云公演常态化运行（已开演 " + cl20.held + " 场）——「剧场公演」已替换为线上「云公演」" : "三段：策划案 → 技术测试 → 首场试播；4月起替代剧场公演"));
      bL.appendChild(dotsL);
      box.appendChild(mkCard("主线③ · 策划云公演", cl20.done ? "✔ 线上开演" : "进行中", cl20.done ? "q-done" : "q-open", bL));
      /* 主线④ 和平分手（仅复刻/日本模式） */
      if (Game.isReplicate(st)) {
        box.appendChild(mkCard("主线④ · 与日方和平分手", st.teb20.done ? "✔ 分手达成" : "待推进", st.teb20.done ? "q-done" : "q-open",
          this.el("div", "quest-detail", st.teb20.done
            ? "✔ TEB48 已交还日方，复刻体系授权一并了结——从此按自己的规矩走"
            : "以财政压力为由将 TEB48 还给日方并洽谈分手" + (st.teb19 && st.teb19.open ? "（台北成员需先安置）" : "（TEB48 未成立：婉拒接手并谈妥分手）"))));
      }
      /* 主线⑤ 一期生合约 */
      box.appendChild(mkCard("主线⑤ · 一期生合约", st.gen1.done ? "✔ 逐人拍板归位" : "待推进", st.gen1.done ? "q-done" : "q-open",
        this.el("div", "quest-detail", st.gen1.done
          ? "✔ 续约/毕业/转岗——半部历史的册页已合上"
          : "一期生合约年内全部到期：说服续约 / 影视约续约（需演技达标）/ 让其毕业 / 转为工作人员（赵嘉敏不在安置名单）")));
      /* 主线 · 年度活动筹备（总选8月线上开榜 + 金曲大赏12月线上举行）——筹备度必须展示 */
      const b20act = this.el("div", "");
      b20act.appendChild(this.el("div", "quest-detail",
        (st.geDone ? "总决选 ✔（8月线上开榜 · 第一名：" + (st.geResult && st.geResult.top1 || "——") + "）" : "总决选 8月 · 线上直播")
        + "　|　" +
        (st.rtDone ? "金曲大赏 ✔（" + st.rtScore + "/100）" : "金曲大赏 12月 · 线上直播")));
      if (!st.geDone || !st.rtDone) {
        if (!st.geDone) {
          const bar20ge = this.el("div", "mc-bar pop"); bar20ge.innerHTML = "<i style=\"width:" + st.gePlan + "%\"></i>";
          b20act.appendChild(this.el("div", "mc-bar-label", [this.el("span", "", "总决选筹备度"), this.el("span", "", st.gePlan + "/100")]))
            ; b20act.appendChild(bar20ge);
        }
        if (!st.rtDone) {
          const bar20rt = this.el("div", "mc-bar bond"); bar20rt.innerHTML = "<i style=\"width:" + st.rtPlan + "%\"></i>";
          b20act.appendChild(this.el("div", "mc-bar-label", [this.el("span", "", "金曲大赏筹备度"), this.el("span", "", st.rtPlan + "/100")]))
            ; b20act.appendChild(bar20rt);
        }
        b20act.appendChild(this.el("div", "quest-detail", "「筹备总选举」2~7月可用 ·「筹备金曲大赏」10~12月可用（线上直播收费，收益减半）"));
      }
      box.appendChild(mkCard("主线 · 年度活动筹备",
        st.geDone && st.rtDone ? "✔ 双活动收官" : st.geDone ? "总选已开榜" : "进行中", st.geDone && st.rtDone ? "q-done" : "q-open",
        b20act));
      /* 分团态势 */
      const keptBr = Game.keptBranchFlags20(st);
      const br20Txt = st.reorg20.done
        ? (keptBr.length ? keptBr.join("、") + " 旗号保留（留任16人内，无剧场收入）" : "SHY48/CKG48 已全部解散")
        : st.decisions.branch19Keep === "keep" ? "没了投资方——今年必须解散，安置方案待定"
        : "去年已善后：无分团在册";
      box.appendChild(mkCard("分团态势 · 沈阳与重庆", st.reorg20.done ? "已安置" : "待安置", "q-open",
        this.el("div", "quest-detail", br20Txt)));
      this.renderActions();
      return;
    }

    /* ============ 2019 线（双岸）：五条主线看板 ============ */
    if (st.era === "2019") {
      const mkCard = (name, tag, tagCls, body) => {
        const c = this.el("div", "quest-card");
        const head = this.el("div", "quest-head", this.el("span", "quest-name", name));
        head.appendChild(this.el("span", "quest-tag " + tagCls, tag));
        c.appendChild(head);
        if (body) c.appendChild(body);
        return c;
      };
      /* 主线① 二次组阁（两条线共有） */
      const r19 = st.reorg19;
      box.appendChild(mkCard("主线① · 二次组阁", r19.done ? "✔ 新编制公布" : "进行中", r19.done ? "q-done" : "q-open",
        this.el("div", "quest-detail", r19.done ? "✔ 全团重排完成——本部每队13~23人，预备生≤16" : "全团重排：本部每队13~23人、预备生≤16；行动里随时可以启动编制会")));
      /* 主线② 筹建 TEB48（仅复刻线且序章拍板推进时显示） */
      if (st.decisions.teb19Push === "go") {
        const t19 = st.teb19;
        const dots19 = this.el("div", "quest-progress");
        for (let i = 1; i <= 4; i++) dots19.appendChild(this.el("div", "p-dot" + (t19.stage >= i ? " on" : "")));
        const bT = this.el("div", "");
        bT.appendChild(this.el("div", "quest-detail",
          t19.open ? "✔ " + t19.openMonth + " 月开业首演（每月+25万收入）" : "四步：台北选拔 → 剧场选址（投入200万）→ 招商 → 派遣移籍决定"));
        bT.appendChild(dots19);
        box.appendChild(mkCard("主线② · 筹建 TEB48",
          t19.open ? "✔ 台北的灯亮了" : t19.done ? "待开业" : "进行中", t19.open ? "q-done" : "q-open", bT));
      }
      /* 主线③ 年度招新 */
      const rc19 = st.recruit19;
      box.appendChild(mkCard("主线③ · 年度招新", rc19.done ? "✔ 逐人拍板归位" : "待开考", rc19.done ? "q-done" : "q-open",
        this.el("div", "quest-detail", rc19.done ? "✔ 新成员以预备生身份入池，归属已由总监拍板" : "候选池为 2019 年全部 18 位新入团成员——9 月由总监逐人拍板归属")));
      /* 主线④ 限定团 / 外务布局 */
      if (st.flags.unit19Formed || (st.show18 && Array.isArray(st.show18.squad) && st.show18.squad.length > 0)) {
        box.appendChild(mkCard("主线④ · 限定团", st.flags.unit19Formed ? "✔ 已成团" : "待成团", st.flags.unit19Formed ? "q-done" : "q-open",
          this.el("div", "quest-detail", st.flags.unit19Formed ? "✔ 实力前 3 派遣成员成团（暂休一年，不参加本年总选）——留守者获总选加成" : "总选年特例：2018 派遣成员实力前 3 成团（选秀成团在即）")));
      } else {
        box.appendChild(mkCard("主线④ · 借选秀余温布局外务", st.outreach19.done ? "✔ 打包签约" : "待推进", st.outreach19.done ? "q-done" : "q-open",
          this.el("div", "quest-detail", st.outreach19.done ? "✔ 团综、代言、晚会三线并进，进账落袋" : "打包谈判综艺/代言/晚会（一次性收益 60~90 万）")));
      }
      /* 主线⑤ 年度活动 */
      const b19ge = this.el("div", "quest-desc",
        (st.geDone ? "总决选 ✔（第一名：" + st.geResult.top1 + "）" : "总决选 7月 · 筹备度 " + st.gePlan + "/100")
        + "　|　" +
        (st.rtDone ? "金曲大赏 ✔（" + st.rtScore + "/100）" : "金曲大赏 12月 · 筹备度 " + st.rtPlan + "/100"));
      box.appendChild(mkCard("主线⑤ · 年度活动筹备",
        st.geDone && st.rtDone ? "✔ 双活动收官" : st.geDone ? "总选已落幕" : "进行中", st.geDone && st.rtDone ? "q-done" : "q-open", b19ge));
      /* 分团态势（撤资危机结果，动态文案） */
      const brTag = st.flags.branchesClosed19 ? "善后中" : st.flags.branchesKept19 ? "已保住" : "待决";
      const brTxt = st.flags.branchesClosed19
        ? "沈阳、重庆已停运——成员安置与二次组阁同步进行"
        : st.flags.branchesKept19
        ? "沈阳、重庆保住——维稳专户资金已划拨，月收入延续"
        : "撤资危机的处置结果，将决定沈阳、重庆的命运";
      box.appendChild(mkCard("分团态势 · 沈阳与重庆", brTag, "q-open",
        this.el("div", "quest-detail", brTxt)));
      this.renderActions();
      return;
    }

    /* ============ 2016 线（原版看板） ============ */

    /* 主线① 分团 */
    const q1 = this.el("div", "quest-card");
    q1.appendChild(this.el("div", "quest-head",
      this.el("span", "quest-name", "主线① · 分团筹备")));
    q1.querySelector(".quest-head").appendChild(this.el("span", "quest-tag" + (st.branch.announce ? " q-done" : " q-open"),
      st.branch.announce ? "✔ 已官宣成立（" + st.branch.announceMonth + "月）" : "目标：4月20日官宣"));
    const dots = this.el("div", "quest-progress");
    for (let i = 1; i <= 5; i++) dots.appendChild(this.el("div", "p-dot" + (st.branch.stage >= i ? " on" : "")));
    q1.appendChild(dots);
    const stage = st.branch.stage === 0 ? "尚未启动" : (st.branch.stage >= 5 ? "筹备完成，静待官宣" : (STORY.branchStages[st.branch.stage - 1].stage <= st.branch.stage ? "已完成：" + STORY.branchStages[st.branch.stage - 1].title : ""));
    q1.appendChild(this.el("div", "quest-desc",
      (st.branch.city ? "选址：" + st.branch.city + " · " : "") + stage));
    box.appendChild(q1);

    /* 主线② 总选举 */
    const q2 = this.el("div", "quest-card");
    q2.appendChild(this.el("div", "quest-head",
      this.el("span", "quest-name", "主线② · 总选举")));
    q2.querySelector(".quest-head").appendChild(this.el("span", "quest-tag" + (st.geDone ? " q-done" : " q-open"),
      st.geDone ? "✔ 第一名：" + st.geResult.top1 : "7月30日 · 比翼齐飞"));
    if (!st.geDone) {
      const bar = this.el("div", "mc-bar pop"); bar.innerHTML = "<i style=\"width:" + st.gePlan + "%\"></i>";
      q2.appendChild(this.el("div", "mc-bar-label", [this.el("span", "", "筹备度"), this.el("span", "", st.gePlan + "/100")]));
      q2.appendChild(bar);
    }
    box.appendChild(q2);

    /* 主线③ 金曲大赏 */
    const q3 = this.el("div", "quest-card");
    q3.appendChild(this.el("div", "quest-head",
      this.el("span", "quest-name", "主线③ · 金曲大赏")));
    q3.querySelector(".quest-head").appendChild(this.el("span", "quest-tag" + (st.rtDone ? " q-done" : " q-open"),
      st.rtDone ? "✔ 质量评价 " + st.rtScore : "12月30日 · BEST 50"));
    if (!st.rtDone && st.month >= 10) {
      const bar = this.el("div", "mc-bar pop"); bar.innerHTML = "<i style=\"width:" + st.rtPlan + "%\"></i>";
      q3.appendChild(this.el("div", "mc-bar-label", [this.el("span", "", "筹备度"), this.el("span", "", st.rtPlan + "/100")]));
      q3.appendChild(bar);
    }
    box.appendChild(q3);

    /* 主线④ 叶盛 */
    const q4 = this.el("div", "quest-card");
    q4.appendChild(this.el("div", "quest-head",
      this.el("span", "quest-name", "主线④ · 分担叶盛")));
    q4.querySelector(".quest-head").appendChild(this.el("span", "quest-tag",
      st.burden >= 80 ? "⚠ 事务积压" : st.burden <= 25 ? "运转顺畅" : "正常运转"));
    const bar4 = this.el("div", "mc-bar bond"); bar4.innerHTML = "<i style=\"width:" + st.burden + "%;background:var(--gold)\"></i>";
    q4.appendChild(this.el("div", "mc-bar-label", [this.el("span", "", "叶盛的负担"), this.el("span", "", st.burden + "/100")]));
    q4.appendChild(bar4);
    box.appendChild(q4);
    this.renderActions();
  },

  /* 行动区（两条线共用）：本月行动按钮 + 月末按钮 */
  renderActions() {
    const st = Game.st;
    const grid = this.$("action-grid");
    grid.innerHTML = "";
    for (const a of Game.listActions()) {
      const b = this.el("button", "action-btn" + (a.main ? " q-main" : "") + (st.ap <= 0 ? " ap-zero" : ""));
      b.appendChild(this.el("div", "action-name", a.name));
      b.appendChild(this.el("div", "action-desc", a.disabled && a.disabledTip ? "🔒 " + a.disabledTip : a.desc));
      b.disabled = a.disabled || st.ap <= 0;
      b.onclick = () => this.onAction(a.id);
      grid.appendChild(b);
    }
    this.$("ap-note").textContent = st.ap > 0 ? "（剩余 " + st.ap + " 点）" : "（本日工作已排满）";

    /* 月末按钮（每次重渲染时替换，避免重复追加） */
    const oldEnd = this.$("btn-month-end");
    if (oldEnd) oldEnd.remove();
    const endBtn = this.el("button", "btn " + (st.ap <= 0 ? "btn-primary" : "btn-ghost") + " btn-big");
    endBtn.id = "btn-month-end";
    endBtn.style.marginTop = "14px";
    endBtn.textContent = st.ap <= 0 ? "进入月末结算 →" : "提前进入月末（还有 " + st.ap + " 点行动力）";
    endBtn.onclick = () => this.onMonthEnd();
    grid.parentElement.appendChild(endBtn);
  },

  /* 【2020】疫情裁撤补偿拍板窗（layoff20Pick）：逐批拍板是否支付补偿金（15 万/人）；
     不支付：士气-4 热度-3，涉分团在册成员羁绊-4，涉本部在册成员羁绊-2。 */
  showLayoff20Picker(names) {
    const c = this.card("疫情裁撤 · 补偿金拍板",
      "待裁成员：" + names.join("、") + "。按合同补偿条款，补偿金为 15 万/人——支付，还是不支付？");
    const box = this.el("div", "modal-choices ft-group");
    const mk = (label, hint, pay) => {
      const b = this.el("button", "ft-opt", "");
      b.innerHTML = "<b>" + label + "</b><span>" + hint + "</span>";
      b.onclick = () => {
        this.closeModal();
        const r = Game.applyLayoff20(names, pay);
        Game.st.flags.layoff20Choice = [];
        this.renderGame();
        this.toast(r.text);
      };
      box.appendChild(b);
    };
    mk("「按合同足额支付。」", "资金-" + names.length * 15 + " 万（15 万/人）；士气+2（体面转身）", true);
    mk("「今年没有这笔预算。」", "省下补偿金；士气-4 热度-3，涉分团在册成员羁绊-4，涉本部在册成员羁绊-2", false);
    c.appendChild(box);
    this.modal(c);
  },

  /* 【2021/2022】成员精简补偿拍板窗（layoff21Pick，同 2020 线 layoff20Pick 设计）：
     逐批拍板是否支付补偿金（15 万/人，同 2020 口径）；
     不支付：士气-4 热度-3，涉分团在册成员羁绊-4，涉本部在册成员羁绊-2。 */
  showLayoff21Picker(names) {
    const c = this.card("成员精简 · 补偿金拍板",
      "待精简成员：" + names.join("、") + "。按补偿口径，补偿金为 15 万/人——支付，还是不支付？");
    const box = this.el("div", "modal-choices ft-group");
    const mk = (label, hint, pay) => {
      const b = this.el("button", "ft-opt", "");
      b.innerHTML = "<b>" + label + "</b><span>" + hint + "</span>";
      b.onclick = () => {
        this.closeModal();
        const r = Game.applyLayoff21(names, pay);
        Game.st.flags.layoff21Choice = [];
        this.renderGame();
        this.toast(r.text);
      };
      box.appendChild(b);
    };
    mk("「按合同足额支付。」", "资金-" + names.length * 15 + " 万（15 万/人）；士气+2（体面转身）", true);
    mk("「今年没有这笔预算。」", "省下补偿金；士气-4 热度-3，涉分团在册成员羁绊-4，涉本部在册成员羁绊-2", false);
    c.appendChild(box);
    this.modal(c);
  },

  /* 【2017】名册精简补偿拍板窗（layoff17Pick）：逐批拍板是否支付补偿金（10 万/人，同 2016 线口径）；
     不支付：士气-4 热度-3，涉分团在册成员羁绊-4，涉本部在册成员羁绊-2。 */
  showLayoff17Picker(names) {
    const c = this.card("名册精简 · 补偿金拍板",
      "待裁成员：" + names.join("、") + "。按补偿口径，补偿金为 10 万/人——支付，还是不支付？");
    const box = this.el("div", "modal-choices ft-group");
    const mk = (label, hint, pay) => {
      const b = this.el("button", "ft-opt", "");
      b.innerHTML = "<b>" + label + "</b><span>" + hint + "</span>";
      b.onclick = () => {
        this.closeModal();
        const r = Game.applyLayoff17(names, pay);
        Game.st.flags.layoff17Choice = [];
        this.renderGame();
        this.toast(r.text);
      };
      box.appendChild(b);
    };
    mk("「按补偿口径足额支付。」", "资金-" + names.length * 10 + " 万（10 万/人）；士气+2（体面转身）", true);
    mk("「公司没有义务再出这笔钱。」", "省下补偿金；士气-4 热度-3，涉分团在册成员羁绊-4，涉本部在册成员羁绊-2", false);
    c.appendChild(box);
    this.modal(c);
  },

  onAction(id) {
    if (id === "visit") { this.showMemberPicker(); return; }
    if (id === "coachVo" || id === "coachDa" || id === "coachMc") { this.showCoachPicker(id); return; }   // 特训三项（唱功/舞蹈/MC）：先选对象
    const res = Game.doAction(id);
    if (!res) return;
    this.renderGame();
    /* 安置点将（解散路线）：先播剧情（首批），再弹分批点将窗 */
    if (res.tone === "settlePick") {
      const ids = res.batchList;
      const openPicker = () => this.showSettleBatchPicker(ids);
      if (res.vn) this.playScene(res.vn, openPicker); else openPicker();
      return;
    }
    /* 原创公演（2017）：先弹队伍选择窗，选队后播放制作场景 */
    if (res.tone === "origPick") { this.showOrigPicker(); return; }
    /* 【全线通用·工作人员配置（用户口径 2027-01-02）】弹配置总览窗（槽位即配即生效） */
    if (res.tone === "staffPick") { this.showStaffPicker(); return; }
    /* 【2020】疫情裁撤补偿拍板：弹支付/不支付窗，落地在 Game.applyLayoff20(names, pay) */
    if (res.tone === "layoff20Pick") { this.showLayoff20Picker(res.names); return; }
    /* 【2017】名册精简补偿拍板：弹支付/不支付窗，落地在 Game.applyLayoff17(names, pay) */
    if (res.tone === "layoff17Pick") { this.showLayoff17Picker(res.names); return; }
    /* 【2021】成员精简补偿拍板：弹支付/不支付窗，落地在 Game.applyLayoff21(names, pay) */
    if (res.tone === "layoff21Pick") { this.showLayoff21Picker(res.names); return; }
    /* 【2024·游学计划（用户口径 2026-XX）】预备生兼任 BEJ48 拍板：弹选将窗（去向：
       BEJ48 建制队伍/预备生），落地在 Game.applyYx24(dst) */
    if (res.tone === "yx24pick") { this.showYx24Picker(); return; }
    /* 【2016~2023 通用·演技特训（用户口径批次）】先选学生，再选影视部导师（一对一） */
    if (res.tone === "actTrainPick") { this.showActTrainPicker(); return; }
    if (res.tone === "yx25pick") { this.showYx25Picker(); return; }
    if (res.tone === "yx25upPick") { this.showYx25UpPicker(); return; }
    /* 【口袋48巡查小游戏（用户口径 2026-12-17）】替叶盛值班：弹成员房间巡查窗 */
    if (res.tone === "pocket48") { this.showPocket48Duty(res.game); return; }
    /* 【口袋48·IDFT 代役升格渠道（用户口径 2026-12-17）】代役拍板窗 / 代役升格安排窗 */
    if (res.tone === "idftDeputyPick") { this.showIdftDeputyPicker(); return; }
    if (res.tone === "idftDeputyUpPick") { this.showIdftDeputyUpPicker(); return; }
    /* 【全线通用】公演站位调整：先弹队伍选择窗，选队后进入站位编辑窗 */
    if (res.tone === "stageTeamPick") { this.showStageTeamPicker(); return; }
    if (res.tone === "stageEdit") { this.showStageEditor(res.team); return; }
    /* 复刻《双面偶像》（2018）：先弹承办队伍选择窗 */
    if (res.tone === "pickTeam18") { this.showSm18TeamPicker(); return; }
    /* 队伍团建（全线通用）：弹队伍选择窗，选队后落地（Game.doAction('teamBld', {team})） */
    if (res.tone === "pickTeamBld") { this.showTeamBldPicker(); return; }
    /* 【全线通用·生活中心宿舍（用户口径 2026-12-20）】弹宿舍管理窗（先问标准再调人，
       落地 Game.applyDormSetup；每次调动冷却 4 月由引擎校验） */
    if (res.tone === "dormPick") { this.showDormWindow({ force: false }); return; }
    /* 【成员属性系统 v2】培训成员守则：弹队伍选择窗，选队后落地（Game.doAction('dqTrain', {team})） */
    if (res.tone === "dqTeamPick") { this.showDqRulePicker(); return; }
    /* 【2016~2021 通用·影视投资】弹项目邁选窗，选项目后点将，落地 Game.doAction('filmInvest', {pid,lead,second}) */
    if (res.tone === "filmInvest") { this.showFilmProjectPicker(); return; }
    /* 组阁编制会（2018）：逐人定队 + 队长队副任命，落地在 Game.applyReorg18 */
    if (res.tone === "pickReorg18") { this.showReorg18Picker(); return; }
    /* 二次组阁编制会（2019）：逐人定队 + 队长队副任命，落地在 Game.applyReorg19 */
    if (res.tone === "pickReorg19") { this.showReorg19Picker(); return; }
    /* 分团安置（2020 主线①）：逐人定队/留任/IDFT，落地在 Game.applyReorg20 */
    if (res.tone === "pickReorg20") { this.showReorg20Picker(); return; }
    /* TEB48 成员安置（2020 主线④）：逐人定队/返回日本，落地在 Game.applyTeb20 */
    if (res.tone === "pickTeb20") { this.showTeb20Picker(); return; }
    /* 一期生合约（2020 主线⑤）：逐人续约/毕业/转岗，落地在 Game.applyGen1 */
    if (res.tone === "pickGen1") { this.showGen1Picker(); return; }
    /* 【2021】二期生/赵嘉敏合约安置（同一期生口径）：落地在 Game.applyGen221 */
    if (res.tone === "pickGen2") { this.showGen2Picker(); return; }
    /* 【2022 主线③】十周年特邀点将（不强制全邀，可空确认）；落地在 Game.applyConcert22Invite */
    if (res.tone === "concert22Invite") { this.showConcert22InvitePicker(); return; }
    /* 【2023·两线通用】《最佳拍档》第三季组队窗（钦点 5 队 / 单身赛道补配）；
       落地在 Game.setGePicked23 / Game.setGeSupPairs23 */
    if (res.tone === "bp23pick") { this.showB23PickPicker(); return; }
    if (res.tone === "bp23singles") { this.showB23SinglesPicker(); return; }
    /* 【2024 主线三】《最佳拍档》第四季组队窗（收官季正赛，镜像 B23，键位换 *24）；
       落地在 Game.setGePicked24 / Game.setGeSupPairs24 */
    if (res.tone === "bp24pick") { this.showB24PickPicker(); return; }
    if (res.tone === "bp24singles") { this.showB24SinglesPicker(); return; }
    /* 【2023 主线③】恢复旗号小组阁：分队窗逐团拍板（BEJ48 → CKG48）；落地在 Game.applyReorg23 */
    if (res.tone === "reorg23Bej") { this.showReorg23BejPicker(); return; }
    if (res.tone === "reorg23Ckg") { this.showReorg23CkgPicker(); return; }
    /* 【2023 主线⑤】失格值罚款惩戒·选人窗；落地在 Game.applyDqFine */
    if (res.tone === "dqfinePick") { this.showDqFinePicker(); return; }
    /* 【2025】影视部成员安置逐人拍板窗（保留合约/体面分开，默认预填保留）；落地在 Game.applyFilm25 */
    if (res.tone === "film25pick") { this.showFilm25Picker(); return; }
    /* 【2025 主线三】香港考察报告拍板窗（recommend/hold）；落地在 Game.applyHk25Report */
    if (res.tone === "hk25report") { this.showHk25ReportPick(); return; }
    /* 【2025 主线二】塞纳河48 三阶段拍板窗（阶段1 ai分身／阶段2 网络小总选／阶段3 虚拟公演等） */
    if (res.tone === "pf25s1") { this.showPf25S1(); return; }
    if (res.tone === "pf25s2") { this.showPf25S2(); return; }
    if (res.tone === "pf25s3") { this.showPf25S3(); return; }
    /* 【2026 主线四】提拔CGT48有用之人（撤编留旗路线，分批提拔）；落地在 Game.applyCgtPromote26 */
    if (res.tone === "cgtPromote26") { this.showCgtPromote26Picker(); return; }
    /* 【2023 延续】二期生延迟安置（gen2Defer23 池）逐人拍板窗；落地在 Game.applyGen223 */
    if (res.tone === "pickGen223") { this.showGen223Picker(); return; }
    /* 【2024】三期生安置逐人拍板窗（同一期二期生口径，含分团在籍）；落地在 Game.applyGen324 */
    if (res.tone === "pickGen324") { this.showGen324Picker(); return; }
    /* 【2024】三人合约安置逐人拍板窗（同三期生安置同月同口径，在籍含分团在籍）；
       落地在 Game.applyTrio24 */
    if (res.tone === "pickTrio24") { this.showTrio24Picker(); return; }
    /* 【2024】毕业安置四人逐人拍板窗（仅本部或兼任其所在分团者）；落地在 Game.applyGrad24 */
    if (res.tone === "pickGrad24") { this.showGrad24Picker(); return; }
    if (res.tone === "pickGrad25") { this.showGrad25Picker(); return; }
    /* 【全线通用·30岁毕业安置】年满三十仍在籍成员逐人拍板窗；落地在 Game.applyGrad30 */
    if (res.tone === "pickGrad30") { this.showGrad30Picker(); return; }
    /* 【2024 主线一】董事会组建·推荐窗（多选 3 人）；落地在 Game.applyBoard24 */
    if (res.tone === "board24pick") { this.showBoard24Picker(); return; }   // 董事会推荐窗（名额随兼任/当年放弃日方扶持独立运营变动）
    /* 【2024 主线二】猎星少女·点将窗（多选 5 人）；落地在 Game.applyHx24 */
    if (res.tone === "hx24team") { this.showHx24TeamPicker(); return; }   // 猎星少女·月度比拼选队窗
    if (res.tone === "hx24pick") { this.showHx24Picker(); return; }   // 猎星少女·获胜队伍首发点将窗
    /* TEB48 派遣移籍决定（2019 主线①第四段）：弹 0~5 人可选点将窗 */
    if (res.tone === "pickTeb19") { this.showTeb19Picker(); return; }
    /* 选秀派遣点将（2018）：弹十一人点将窗（葛佳慧承诺自动占位） */
    if (res.tone === "pickSquad18") { this.showShow18Picker(); return; }
    /* 【2021 主线③】海外选秀五人点将窗；落地在 Game.setGp21Squad */
    if (res.tone === "gp21pick") { this.showGp21Picker(); return; }
    /* 【2021·两线通用】《最佳拍档》组队窗（钦点 5 队 / 单身赛道补配）；落地在 Game.setGePicked21 / Game.setGeSupPairs21 */
    if (res.tone === "bp21pick") { this.showB21PickPicker(); return; }
    if (res.tone === "bp21singles") { this.showB21SinglesPicker(); return; }
    /* 【2021·方案一】《最佳拍档》组队窗（链式二人组队）；落地在 Game.setGePairs21 */
    if (res.tone === "gePairs21") { this.showGePairs21Picker(); return; }
    /* 【2022·两线通用】《最佳拍档》第二季组队窗（钦点 5 队 / 单身赛道补配）；
       落地在 Game.setGePicked22 / Game.setGeSupPairs22 */
    if (res.tone === "bp22pick") { this.showB22PickPicker(); return; }
    if (res.tone === "bp22singles") { this.showB22SinglesPicker(); return; }
    /* 【2022 主线⑤·classic】成员守则培训·选队窗；落地在 Game.applyRule22 */
    if (res.tone === "rule22pick") { this.showRule22Picker(); return; }
    /* 【2021·AW9 满员机制】预备役补员点将窗（1 人）；落地在 Game.setAw9r21Pick */
    if (res.tone === "aw9r21pick") { this.showAw9r21Picker(); return; }
    /* 【2021·原创公演】XII 保留时路线选择窗（全套原创 / 原创×复刻拼盘）；落地在 Game.applyOrig21 */
    if (res.tone === "orig21xii") { this.showOrig21XiiPicker(); return; }
    /* 【2021 延续】分团 TOP1 兼任 / IDFT 升格：复用 2020 拍板窗 */
    if (res.tone === "gehost") { this.showGeHostPicker(); return; }   // 【总选主持人】点将窗（用户口径 2026-XX）
    if (res.tone === "ge20branch1") { this.showGe20Branch1Picker(() => { this.renderGame(); }); return; }
    if (res.tone === "ge20idft") { this.showGe20IdftPicker(() => { this.renderGame(); }); return; }
    /* 【全线通用·分团预备生升格（用户口径 2026-XX 批次）】逐分团定队窗（默认留任预备生）；
       落地在 Game.applyBranchPrepUp */
    if (res.tone === "brprepPick") { this.showBrprepPick(); return; }
    /* 【2016/2017·本部预备生 8 个月制升格（用户口径 2026-12-04）】逐人定队窗；落地 Game.applyHqPrepUp */
    if (res.tone === "hqprepPick") { this.showHqPrepPick(); return; }
    /* 【全线通用·战略重组】选队窗 → 补员点将窗；落地在 Game.applyStrategicReorg */
    if (res.tone === "strategicReorgTeam") { this.showStrategicReorgTeamPicker(); return; }
    if (res.tone === "strategicReorgPick") { this.showStrategicReorgPicker(res.team); return; }
    /* 行动附带剧情场景：先播放场景，结束后再弹结算/选址 */
    if (res.vn) {
      this.playScene(res.vn, () => {
        this.renderGame();
        if (res.tone === "pickCity") this.showCityPicker();
        else if (res.tone === "act24reform") this.showAct24ReformPick();   // 【2024 主线四】谈话后总选章程必拍板
        else if (res.text) this.toast(res.text);
      });
      return;
    }
    if (res.tone === "pickCity") { this.showCityPicker(); return; }
    this.toast(res.text);
  },

  showCityPicker() {
    const c = this.card("分团选址", "考察组列出了四座候选城市——这一笔，决定分团未来十年");
    const grid = this.el("div", "modal-choices");
    for (const city of STORY.branchCities) {
      const b = this.el("button", "vn-choice", "");
      b.innerHTML = "<b>" + city.name + "</b>　<span style=\"font-size:12px;color:var(--text-dim)\">" + city.desc + "</span><br><span style=\"font-size:11px;color:var(--gold)\">一次性：资金" + (city.cost + city.moneyBonus >= 0 ? "+" : "") + (city.cost + city.moneyBonus) + "万 · 热度" + (city.heatBonus >= 0 ? "+" : "") + city.heatBonus + "</span>";
      b.onclick = () => {
        const res = Game.pickCity(city.id);
        this.closeModal();
        if (res) { this.toast(res.text); this.renderGame(); }
      };
      grid.appendChild(b);
    }
    c.appendChild(grid);
    this.modal(c);   // 不给关闭按钮——选址必须拍板
  },

  /* Team SII 五人选将窗（复刻路线：宫泽佐江毕业公演赴日名单）。
     多选模式：点选/取消，选满 5 人方可确认；生效逻辑在 engine.miyazawaInvite。 */
  /* 通用多选点将窗：cfg = { title, sub, pool, count, confirmLabel, cardInfo(m), onConfirm(ids) }
     （赴日五人 / 开拓者六人等「选 N 人」交互共用） */
  showMultiPick(cfg) {
    const picked = new Set();
    /* 不限人数模式（cfg.count 省略）：点选任意子集（可空）即可确认，如十周年特邀点将；
       带 cfg.max 的可选模式：0~max 人任意（可不选不满额），如影视投资赦免条款（角色可不点满） */
    const optional = cfg.count == null;
    const cap = optional ? (cfg.max != null ? cfg.max : cfg.pool.length) : cfg.count;
    const c = this.card(cfg.title, cfg.sub);
    const counter = this.el("p", "modal-text", "已选 0" + (optional ? "" : " / " + cap));
    const grid = this.el("div", "pick-grid");
    const confirmBtn = this.el("button", "btn btn-primary modal-close", cfg.confirmLabel);
    confirmBtn.disabled = true;
    const refresh = () => {
      counter.textContent = "已选 " + picked.size + (optional ? (cfg.max != null ? "（至多 " + cap + " 人，可不选不满额）" : "（点选 / 取消；可不选）") : " / " + cap + (picked.size === cap ? "　✔ 可以确认" : "　（点击卡片选择 / 取消）"));
      confirmBtn.disabled = !optional && picked.size !== cap;
    };
    for (const m of cfg.pool) {
      const b = this.el("button", "pick-btn", "");
      b.dataset.name = m.name;
      b.innerHTML = m.name + '<span class="pb-team">' + cfg.cardInfo(m) + "</span>";
      b.onclick = () => {
        if (picked.has(m.id)) { picked.delete(m.id); b.classList.remove("on"); }
        else if (picked.size < cap) { picked.add(m.id); b.classList.add("on"); }
        else { this.toast("至多" + cap + "个人——先取消一位再选"); return; }
        refresh();
      };
      grid.appendChild(b);
    }
    refresh();
    confirmBtn.onclick = () => {
      this.closeModal();
      cfg.onConfirm([...picked]);
    };
    c.appendChild(counter);
    c.appendChild(grid);
    c.insertBefore(this.pickSearchBox(grid), grid);   // 候选人多：姓名搜索框（规范见 AGENTS.md 点将窗节）
    c.appendChild(confirmBtn);
    /* 可选的「提前结束」按钮（cfg.alt = { label, sub, fn }，如最佳拍档钦点不点满 5 组） */
    if (cfg.alt) {
      const altBtn = this.el("button", "ft-opt", "");
      altBtn.innerHTML = "<b>" + cfg.alt.label + "</b><span>" + cfg.alt.sub + "</span>";
      altBtn.onclick = () => { this.closeModal(); cfg.alt.fn(); };
      c.appendChild(altBtn);
    }
    this.modal(c);   // 不给关闭按钮——必须点将才能继续
  },

  /* ========================================================================
     影视投资（2016~2021 线通用·月度行动「filmInvest」，用户口径 2026-XX）：
     8月事件只做「前年回款结算 + 引导」，投资在行动板上拍板：
     ① 项目邁选窗：列出剩余可投项目（点击即选，资金不足置灰）；
     ② 逐部点将：女主角（人气+3 演技+2 羁绊+2），设女二号的项目再点一位女二（+2/+1/+1），
        有女配名额的项目再点女配（人气+1 演技+1，多选一次点齐）；
        赦免条款：各槽位均可空置（女主/女二可不满额、女配可不足额），价格不变、投资照常落地，
        空置槽位无演出收益；2018 慕南枝/小夜曲多女二口径：女二一次多选点齐（至多槽数）；
        荣誉殿堂/影视部（HALL）成员可点将；女主限影视部/殿堂的项目（2017《芸汐传》）
        女主槽仅限 film/hall/HALL 成员；
     ③ 落地 Game.doAction('filmInvest',{pid,lead,second,supports})：每部耗 1 行动点，无上限。
     【延后立项规则（用户口径 2026-XX）】往年未立项的项目在延后窗口内同窗可选：卡面标注
     延后年数/原价/剩余窗口（非主打至多延后 1 年、主打至多 2 年，过期不再出现）。
     低点击量：投 1 部 = 1 次项目点选 + 女主/女二各 1 次 + 女配 1 次多选，无逐人循环。 */
  showFilmProjectPicker() {
    const st = Game.st;
    const rem = Game.filmRemaining(st);
    const c = this.card("影视投资 · 年度项目邁选", "点击项目进入点将——每投资一部消耗 1 行动点（本月余 " + st.ap + "）");
    const grid = this.el("div", "pick-grid");
    for (const p of rem) {
      const b = this.el("button", "pick-btn", "");
      /* 【延后立项规则】往年项目标注：延后年数/原价/折扣、回款缩水与热度士气惩罚、剩余窗口 */
      const carryNote = p.delay
        ? " · " + p.srcEra + "年度项目·延后" + p.delay + "年（原价 " + (p.baseCost || p.cost) + " 万）·回款缩水·热度/士气-" + 3 * p.delay
          + (p.delay >= (p.flagship ? 2 : 1) ? " · 本年为最后立项窗口" : " · 至多还可延后 " + ((p.flagship ? 2 : 1) - p.delay) + " 年")
        : "";
      b.innerHTML = "《" + p.title + "》" + (p.aka ? "（又名《" + p.aka + "》）" : "") + '<span class="pb-team">' + p.type + (p.flagship ? "·年度主打" : "") + carryNote + " · " + (p.outside ? "外戏·免投资无回款" : "投资 " + p.cost + " 万") + " · " + Game.filmSlotDesc(p, st) + (p.bonusMul && p.bonusMul > 1 ? " · 点将加成×" + p.bonusMul : "") + (p.flagship ? " · 主演限影视部/总选前三" : "") + (p.leadHallOnly ? " · 女主限影视部/殿堂偶像" : "") + (p.note ? " · " + p.note : "") + "</span>";
      if (st.money < p.cost) { b.disabled = true; b.title = "资金不足"; }
      b.onclick = () => { this.closeModal(); this.castFilmProjects([p], 0, [], null); };
      grid.appendChild(b);
    }
    const cancelBtn = this.el("button", "btn modal-close", "先不投了");
    cancelBtn.onclick = () => this.closeModal();
    c.appendChild(grid);
    c.appendChild(cancelBtn);
    this.modal(c);
  },

  /* 影视点将递归：逐部点女主角（及女二号），全部点完后经 doAction 落地（每部耗 1 行动点） */
  castFilmProjects(projects, i, acc, onDone) {
    const st = Game.st;
    if (i >= projects.length) {
      const texts = [];
      for (const pk of acc) {
        const r = Game.doAction("filmInvest", pk);
        if (!r) { texts.push("（行动点不足——本月无法继续投资，下月再拍板。）"); break; }
        texts.push(r.text);
      }
      this.renderGame();
      this.toast(texts.join("\n\n"));
      if (onDone) onDone();
      return;
    }
    const p = projects[i];
    /* 点将池（按槽位收紧）：基础池 = 本部/分团在册 + 荣誉殿堂/影视部（HALL，走影视方向）；
       年度主打（flagship）：女主/女二限影视部成员或总选前三；
       女主限殿堂（leadHallOnly，2017《芸汐传》用户口径）：女主限 film/hall/HALL 成员（不含总选前三豁免）；
       女配槽不受限 */
    const flagNames = p.flagship ? Game.filmFlagshipAllowed(st) : null;
    const isFilmStaff = m => m.film || m.hall || m.team === "HALL";
    const pool = () => st.members.filter(m => (m.status === "active" || m.status === "branch") && m.pop != null && m.status !== "left");
    const poolFor = roleKey => {
      let arr = pool();
      if (p.flagship && (roleKey === "lead" || roleKey === "second"))
        arr = arr.filter(m => isFilmStaff(m) || (flagNames && flagNames.has(m.name)));
      if (p.leadHallOnly && roleKey === "lead") arr = arr.filter(isFilmStaff);
      return arr;
    };
    const teamLabel = m => (m.hall || m.team === "HALL") ? "影视部" : (m.status === "branch" ? m.branchTeam : m.team);
    const pickRole = (roleKey, roleLabel, reward, exclude, next) => {
      /* 限制说明按槽位取对应口径：年度主打女主兼 leadHallOnly 时只展示更严的殿堂口径 */
      let limitNote = "";
      if (p.flagship && (roleKey === "lead" || roleKey === "second")) {
        limitNote = (p.leadHallOnly && roleKey === "lead")
          ? "；年度主打——女主限影视部成员/荣誉殿堂偶像"
          : "；年度主打——主演限影视部成员或总选前三";
      } else if (p.leadHallOnly && roleKey === "lead") {
        limitNote = "；女主限影视部成员/荣誉殿堂偶像";
      }
      this.showMultiPick({
        title: "《" + p.title + "》" + (p.aka ? "（又名《" + p.aka + "》）" : "") + " · " + roleLabel + "点将（" + (p.outside ? "外戏·免投资" : "投资 " + p.cost + " 万") + "）",
        sub: "被选中者 " + reward + "（荣誉殿堂/影视部成员亦可出演；可不点——角色空置，不影响落地）" + limitNote,
        pool: poolFor(roleKey).filter(m => m.name !== exclude),
        max: 1,   /* 赦免条款：可不点（角色空置），至多 1 人 */
        confirmLabel: "「" + roleLabel + "」定了 →",
        cardInfo: m => teamLabel(m) + " · 人气" + m.pop + " 羁绊" + m.bond + (m.skills ? " 演技" + m.skills.ac : ""),
        onConfirm: ids => {
          /* showMultiPick 回传成员 id（可为空 = 空置）——归一为姓名存档（engine 按姓名比对，
             修复：误存 id 导致年末清算匹配不上、达标仍扣羁绊） */
          const m = ids.length ? st.members.find(x => x.id === ids[0]) : null;
          next(m ? m.name : null);
        },
      });
    };
    /* 女二槽位（2018 慕南枝/小夜曲多女二口径）：secondRoles 数组为主，兼容旧单值 secondRole；
       role2 但无角色名时给 1 个无名槽 */
    const secSlots = p.role2 ? (p.secondRoles && p.secondRoles.length ? p.secondRoles : [p.secondRole || null]) : [];
    /* 女主槽：仅女二号项目（noLead）不点女主（女主由公司外演员出演）；
       续作（2022《拜托了，姐姐2》）：前作女主在籍 → 自动点将（跳过女主窗，照常结算）；
       前作女主不在籍 → 可重点（换角：回款×0.6，标注在窗副题）；前作未投 → 自由点将 */
    const pickLead = next => {
      if (p.noLead) { next(null); return; }
      if (p.sequelOf) {
        const autoNm = Game.filmSequelAutoCast(st, p);
        const prevNm = Game.filmSequelPrevLead(st, p);
        if (autoNm) { this.toast("《" + p.title + "》女主自动点将前作主角「" + autoNm + "」（原班人马，照常结算）"); next(autoNm); return; }
        pickRole("lead", "女主角（" + (prevNm ? "换角·前作主角「" + prevNm + "」已不在籍·回款×0.6" : "前作未投·自由点将") + "）", "人气+3 演技+2 羁绊+2", null, next);
        return;
      }
      pickRole("lead", "女主角" + (p.leadRole ? "（" + p.leadRole + "）" : ""), "人气+3 演技+2 羁绊+2", null, next);
    };
    /* 女配点将（2017 专属项目书口径）：一次性多选点齐（低点击量），
       赦免条款：可不足额/不点（空置），0~名额 任意；女主/女二/女配互不重复；
       收益 人气+1 演技+1（结算在 filmApplyInvest） */
    const pickSupports = (leadName, secNames) => {
      if (!p.support) { this.castFilmProjects(projects, i + 1, acc, onDone); return; }
      const roles = p.supportRoles && p.supportRoles.length ? "（" + p.supportRoles.join("、") + "）" : "";
      const takenNames = [leadName].concat(secNames || []).filter(Boolean);
      this.showMultiPick({
        title: "《" + p.title + "》" + (p.aka ? "（又名《" + p.aka + "》）" : "") + " · 女配点将（" + (p.outside ? "外戏·免投资" : "投资 " + p.cost + " 万") + "）",
        sub: "女配至多 " + p.support + " 人" + roles + "——被选中者 人气+1 演技+1（荣誉殿堂/影视部成员亦可出演；可不满额——空置角色不影响落地）",
        pool: pool().filter(m => takenNames.indexOf(m.name) < 0),
        max: p.support,   /* 赦免条款：0~名额 任意（可不满额） */
        confirmLabel: "女配名单敲定 →",
        cardInfo: m => teamLabel(m) + " · 人气" + m.pop + " 羁绊" + m.bond + (m.skills ? " 演技" + m.skills.ac : ""),
        onConfirm: ids => {
          /* showMultiPick 回传成员 id——归一为姓名存档（engine 按姓名比对） */
          acc[acc.length - 1].supports = ids.map(id => { const m = st.members.find(x => x.id === id); return m ? m.name : id; });
          this.castFilmProjects(projects, i + 1, acc, onDone);
        },
      });
    };
    pickLead(leadName => {
      acc.push({ pid: p.pid, lead: leadName, second: null, seconds: [], supports: null });
      /* 女二点将（多女二口径）：一次多选点齐（至多 secSlots.length 名，低点击量），
         赦免条款：可不满额/不点（角色空置，不影响落地）；payload.seconds 全量回传 */
      if (!secSlots.length) { pickSupports(leadName, []); return; }
      const secRoleNames = secSlots.filter(Boolean).length ? "（" + secSlots.filter(Boolean).join("、") + "）" : "";
      this.showMultiPick({
        title: "《" + p.title + "》" + (p.aka ? "（又名《" + p.aka + "》）" : "") + " · 女二点将（" + (p.outside ? "外戏·免投资" : "投资 " + p.cost + " 万") + "）",
        sub: "女二 " + secSlots.length + " 名" + secRoleNames + "——被选中者 人气+2 演技+1 羁绊+1（荣誉殿堂/影视部成员亦可出演；可不满额/不点——空置角色不影响落地）"
          + (p.flagship ? "；年度主打——主演限影视部成员或总选前三" : ""),
        pool: poolFor("second").filter(m => m.name !== leadName),
        max: secSlots.length,
        confirmLabel: "女二名单敲定 →",
        cardInfo: m => teamLabel(m) + " · 人气" + m.pop + " 羁绊" + m.bond + (m.skills ? " 演技" + m.skills.ac : ""),
        onConfirm: ids => {
          /* showMultiPick 回传成员 id——归一为姓名存档（engine 按姓名比对） */
          const secNames = ids.map(id => { const m = st.members.find(x => x.id === id); return m ? m.name : id; });
          acc[acc.length - 1].seconds = secNames;
          acc[acc.length - 1].second = secNames[0] || null;
          pickSupports(leadName, secNames);
        },
      });
    });
  },

  /* Team SII 五人选将窗（复刻路线：宫泽佐江毕业公演赴日名单） */
  showSIIInvitePicker(onDone) {
    this.showMultiPick({
      title: "赴日名单 · 点将五人",
      sub: "宫泽佐江的毕业公演——仅限 Team SII 在籍成员，被选中者羁绊+10 人气+3",
      pool: Game.st.members.filter(m => m.status === "active" && m.team === "SII"),
      count: 5,
      confirmLabel: "名单敲定，出发东京 →",
      cardInfo: m => m.team + " · 羁绊" + m.bond + " 人气" + m.pop,
      onConfirm: ids => {
        const res = Game.miyazawaInvite(ids);
        this.renderGame();
        this.toast(res.text);
        if (onDone) onDone();
      },
    });
  },

  /* Team SII 五人选将窗（复刻模式：铃木玛莉亚东京毕业公演赴日名单）。
     生效逻辑在 engine.mariaInvite。 */
  showMariaInvitePicker(onDone) {
    this.showMultiPick({
      title: "铃木玛莉亚毕业公演 · 赴日名单",
      sub: "东京的毕业公演——仅限 Team SII 在籍成员（不含玛莉亚本人），被选中者羁绊+10 人气+3",
      pool: Game.st.members.filter(m => m.status === "active" && m.team === "SII" && m.name !== "铃木玛莉亚"),   // 排除寿星本人
      count: 5,
      confirmLabel: "名单敲定，出发东京 →",
      cardInfo: m => m.team + " · 羁绊" + m.bond + " 人气" + m.pop,
      onConfirm: ids => {
        const res = Game.mariaInvite(ids);
        this.renderGame();
        this.toast(res.text);
        if (onDone) onDone();
      },
    });
  },

  /* 开拓者六人点将窗（2017 分团线伏笔：六人随总监移籍 SHY48/CKG48） */
  /* 小分队成军点将窗（2018 通用·公司选取）：HO2 双人 / BlueV 五人，全团非殿堂成员皆可选；
     生效逻辑在 engine.setUnit18。 */
  showUnit18Picker(unit, onDone) {
    const st = Game.st;
    const count = unit === "HO2" ? 2 : 5;
    this.showMultiPick({
      title: "小分队 " + unit + " · 点将" + count + "人",
      sub: "7SENSES 模式延续——" + unit + "（" + count + " 人）名单由公司（你）指定，全团在册成员皆可入选（非荣誉殿堂/影视部）",
      pool: st.members.filter(m => m.status === "active" && !m.hall && m.team !== "HALL" && m.pop != null),
      count: count,
      confirmLabel: unit + " 名单敲定 →",
      cardInfo: m => m.team + " · 人气" + m.pop,
      onConfirm: ids => {
        const res = Game.setUnit18(unit, ids);
        this.renderGame();
        this.toast(res.text);
        if (onDone) onDone();
      },
    });
  },

  /* 小分队 DEMOON 成军点将窗（2019 通用·官方钦点）：七人，全团在册成员皆可选
     （本部+分团，非荣誉殿堂/影视部）；生效逻辑在 engine.setDemoon19。 */
  showDemoon19Picker(onDone) {
    const st = Game.st;
    this.showMultiPick({
      title: "小分队 DEMOON · 点将7人",
      sub: "DEMOON——七人小分队，走酷飒暗黑的舞台路线，名单由公司（你）指定，全团在册成员皆可入选（非荣誉殿堂/影视部）",
      pool: st.members.filter(m => (m.status === "active" || m.status === "branch") && !m.hall && m.team !== "HALL" && m.pop != null),
      count: 7,
      confirmLabel: "DEMOON 名单敲定 →",
      cardInfo: m => (m.status === "branch" ? m.branchTeam : m.team) + " · 人气" + m.pop + (m.status === "branch" ? " · 分团" : ""),
      onConfirm: ids => {
        const res = Game.setDemoon19(ids);
        this.renderGame();
        this.toast(res.text);
        if (onDone) onDone();
      },
    });
  },

  /* 小分队补员链式点将窗（2020 通用·疫情固粉）：逐队补足空缺至编制上限——
     原成员（粉丝票选/钦点）保留不动，只点新成员；生效逻辑在 engine.applyUnitFill20。 */
  showUnitFill20Picker(onDone) {
    const st = Game.st;
    const info = Game.unitFill20Info(st);
    const assign = {};
    const cap = { HO2: 2, BlueV: 5, DEMOON: 7 };
    const step = i => {
      if (i >= info.length) {
        const res = Game.applyUnitFill20(assign);
        this.renderGame();
        this.toast(res.text);
        if (onDone) onDone();
        return;
      }
      const it = info[i];
      this.showMultiPick({
        title: "小分队 " + it.unit + " · 补员" + it.vac + "人",
        sub: "原成员（粉丝一票一票投出来的，不可替换）保留：" + it.cur.join("、") + "——从在籍成员中补足编制（" + cap[it.unit] + " 人）；非荣誉殿堂/影视部、未属其他小分队",
        pool: st.members.filter(m => m.status === "active" && !m.hall && m.team !== "HALL" && m.pop != null && !Game.memberSubUnit(st, m.name)),
        count: it.vac,
        confirmLabel: it.unit + " 补员名单敲定 →",
        cardInfo: m => (m.status === "branch" ? m.branchTeam : m.team) + " · 人气" + m.pop,
        onConfirm: ids => { assign[it.unit] = ids; step(i + 1); },
      });
    };
    step(0);
  },

  /* 红白歌会·中国预赛出征名单窗（2018 复刻路线专属）：全团（本部+分团在册、非殿堂）
     点将五人；生效逻辑在 engine.setKohakuSquad。 */
  showKohakuPicker(onDone) {
    const st = Game.st;
    this.showMultiPick({
      title: "红白歌会 · 中国预赛 出征名单",
      sub: "全团在册成员皆可点将（本部 + 分团，非殿堂）——预赛表现优异者将获邀赴日参加年末红白决赛（复刻路线专属）",
      pool: st.members.filter(m => (m.status === "active" || m.status === "branch") && !m.hall && m.team !== "HALL" && m.pop != null && m.pop > 0),
      count: 5,
      confirmLabel: "名单敲定，上报东京 →",
      cardInfo: m => (m.status === "branch" ? m.branchTeam : m.team) + " · 人气" + m.pop + (m.status === "branch" ? " · 分团" : ""),
      onConfirm: ids => {
        const res = Game.setKohakuSquad(ids);
        this.renderGame();
        this.toast(res.text);
        if (onDone) onDone();
      },
    });
  },

  /* 北原里英东京毕业公演 · 赴日名单窗（2018 复刻路线专属）：其效力队伍点将五人；
     生效逻辑在 engine.kitaharaSend（五人羁绊+10 人气+3，公演落幕北原里英退团）。 */
  showKitaharaPicker(onDone) {
    const st = Game.st;
    const kh = st.members.find(m => m.name === "北原里英" && m.status === "active");
    const team = kh ? kh.team : "SII";
    this.showMultiPick({
      title: "北原里英毕业公演 · 赴日名单",
      sub: "北原里英效力 Team " + team + "——从该队点将五人，赴东京送她最后一程（复刻路线专属）",
      pool: st.members.filter(m => m.status === "active" && m.team === team && m.pop != null && !m.hall
        && m.name !== "北原里英"),   // 排除寿星本人——毕业公演主角不上赴日名单
      count: 5,
      confirmLabel: "名单敲定，随她赴东京 →",
      cardInfo: m => "Team " + m.team + " · 人气" + m.pop,
      onConfirm: ids => {
        const res = Game.kitaharaSend(ids);
        this.renderGame();
        this.toast(res.text);
        if (onDone) onDone();
      },
    });
  },

  /* 安置分批点将窗（2026 解散路线）：每批名额 上海3 / 广州2 / 重庆2。
     点击卡片循环分配：未定 → 上海 → 广州 → 重庆 → 未定；名额满后不可再选。
     确认时未分配者协商解约离团（备注「解散安置」）。落地逻辑在 engine.settleBatch。 */
  showSettleBatchPicker(batchIds) {
    const st = Game.st;
    const QUOTA = { sh: 3, gz: 2, cq: 2 };
    const DST = [
      { key: "sh", label: "调往上海 · 预备生", cls: "on-sh" },
      { key: "gz", label: "调往广州 GNZ48 · 预备生", cls: "on-gz" },
      { key: "cq", label: "调往重庆 CKG48 · 预备生", cls: "on-cq" },
    ];
    const dst = {};   // id → "sh"|"gz"|"cq"
    const count = key => Object.values(dst).filter(v => v === key).length;
    const cur0 = id => dst[id];
    const c = this.card("安置名单 · 第" + (st.cgt.settled + 1) + "批",
      "点击卡片循环分配去处：上海 3 人 / 广州 2 人 / 重庆 2 人。未分配者将协商解约离团（解散安置）");
    const counter = this.el("p", "modal-text", "");
    const grid = this.el("div", "pick-grid");
    const confirmBtn = this.el("button", "btn btn-primary modal-close", "本批名单敲定 →");
    confirmBtn.disabled = true;
    const refresh = () => {
      counter.textContent = "上海 " + count("sh") + "/" + QUOTA.sh + " · 广州 " + count("gz") + "/" + QUOTA.gz + " · 重庆 " + count("cq") + "/" + QUOTA.cq;
      confirmBtn.disabled = !(count("sh") === QUOTA.sh && count("gz") === QUOTA.gz && count("cq") === QUOTA.cq);
    };
    for (const id of batchIds) {
      const m = st.members.find(x => x.id === id);
      if (!m) continue;
      const b = this.el("button", "pick-btn", "");
      const paint = () => {
        const cur = dst[id];
        DST.forEach(d => { if (d.cls) b.classList.remove(d.cls); });   // 空 cls remove 会抛 SyntaxError（同 showTeamAssignPicker 修复）
        let label;
        if (!cur) { label = "点击分配去处"; }
        else {
          const d = DST.find(x => x.key === cur);
          if (d.cls) b.classList.add(d.cls);
          label = d.label;
        }
        b.innerHTML = m.name + '<span class="pb-team">' + label + "</span>";
      };
      b.onclick = () => {
        let nextIdx = cur0(id) ? DST.findIndex(x => x.key === cur0(id)) + 1 : 0;
        /* 从下一档开始找有空位的档位；全满则重置为未分配 */
        for (; nextIdx < DST.length; nextIdx++) {
          const k = DST[nextIdx].key;
          if (count(k) < QUOTA[k]) { dst[id] = k; paint(); refresh(); return; }
        }
        delete dst[id]; paint(); refresh();
      };
      paint();
      grid.appendChild(b);
    }
    confirmBtn.onclick = () => {
      const dest = { sh: [], gz: [], cq: [] };
      for (const id in dst) dest[dst[id]].push(id);
      const res = Game.settleBatch(dest);
      this.closeModal();
      this.renderGame();
      this.toast(res.text);
    };
    c.appendChild(counter);
    c.appendChild(grid);
    c.appendChild(confirmBtn);
    this.modal(c);   // 不给关闭按钮——本批名单必须敲定
  },

  /* 四队循环分配窗核心（SII→NII→HII→X 点击循环，无名额限制；全员分配后可确认）
     cfg = { title, sub, pool, teams?, confirmLabel, defaultKey?, initial?, onConfirm(dst) }
     defaultKey（点将窗低点击量规范，2026-XX 用户规则）：可选「默认去向」——所有成员预填为
     默认去向，点击卡片仅在「默认 → 各可选去向 → 默认」间循环；确认键立即可用。
     玩家只需点需要变更去向的成员，未点的全部走默认（如 BEJ48 解散：默认留旗，
     仅点上调者）——严禁出现「不逐人点完一圈就无法确认」的设计。 */
  showTeamAssignPicker(cfg) {
    /* 默认去向 = 本部各队（XII 保留时含 XII，keptXiiInRoster 统一口径——用户口径
       2026-12-22：不得硬编码本部四队；此前二十三期点将/CGT 移籍升格窗走默认列表缺 XII） */
    const TEAMS = cfg.teams || ["SII", "NII", "HII", "X"].concat(
      (Game.st && Game.keptXiiInRoster(Game.st)) ? ["XII"] : []
    ).map(t => ({ key: t, label: "升入 Team " + t, cls: "on-" + t.toLowerCase() }));
    const targets = cfg.pool;
    const dst = Object.assign({}, cfg.initial || {});   // id → 预填去向（可选）
    /* 低点击量规范：有 defaultKey 时，未预填的成员统一预填默认去向（确认键立即可用） */
    if (cfg.defaultKey && TEAMS.some(t => t.key === cfg.defaultKey)) {
      for (const m of targets) if (!(m.id in dst)) dst[m.id] = cfg.defaultKey;
    }
    const count = key => Object.values(dst).filter(v => v === key).length;
    const c = this.card(cfg.title, cfg.sub);
    const counter = this.el("p", "modal-text", "");
    const grid = this.el("div", "pick-grid");
    const confirmBtn = this.el("button", "btn btn-primary modal-close", cfg.confirmLabel);
    confirmBtn.disabled = true;
    const refresh = () => {
      /* 【forbidPairs（2023·10 赵佳蕊组阁窗口径）】指定对成员不得同队：命中即警示并禁确认 */
      const badPair = (cfg.forbidPairs || []).find(p => {
        const ma = targets.find(x => x.name === p.a), mb = targets.find(x => x.name === p.b);
        return ma && mb && dst[ma.id] && dst[ma.id] === dst[mb.id];
      });
      counter.textContent = TEAMS.map(t => t.key + " " + count(t.key)).join(" · ") +
        "（共 " + targets.length + " 人）" +
        (badPair ? "　⚠ " + badPair.a + " 与 " + badPair.b + " 不能指定在同一队伍" : "");
      confirmBtn.disabled = Object.keys(dst).length !== targets.length || !!badPair;
    };
    for (const m of targets) {
      const b = this.el("button", "pick-btn", "");
      b.dataset.name = m.name;
      const paint = () => {
        TEAMS.forEach(t => { if (t.cls) b.classList.remove(t.cls); });   // 空 cls 直接 remove 会抛 SyntaxError（2020 安置/一期生窗点击无反应的根因）
        const cur = dst[m.id];
        let label;
        if (!cur) label = "点击选择去向";
        else {
          const t = TEAMS.find(x => x.key === cur);
          if (t && t.cls) b.classList.add(t.cls);
          label = (t ? t.label : cur) + (cfg.defaultKey === cur ? "（默认）" : "");
        }
        b.innerHTML = m.name + (cfg.cardInfo ? '<span class="pb-team">' + cfg.cardInfo(m) + " · </span>" : "") + '<span class="pb-team">' + label + "</span>";
      };
      b.onclick = () => {
        if (cfg.defaultKey) {
          /* 默认去向模式：默认 → 第一个非默认去向 → … → 回到默认（不出现空档） */
          const others = TEAMS.filter(t => t.key !== cfg.defaultKey);
          const idx = others.findIndex(t => t.key === dst[m.id]);
          dst[m.id] = idx < 0 ? others[0].key : (idx + 1 < others.length ? others[idx + 1].key : cfg.defaultKey);
        } else {
          const nextIdx = dst[m.id] ? TEAMS.findIndex(x => x.key === dst[m.id]) + 1 : 0;
          if (nextIdx >= TEAMS.length) delete dst[m.id];
          else dst[m.id] = TEAMS[nextIdx].key;
        }
        paint(); refresh();
      };
      paint();
      grid.appendChild(b);
    }
    refresh();   // 构建后先刷一次（预填 initial 的场景——如分团 TOP1「不兼任」——确认键需立即可用）
    confirmBtn.onclick = () => {
      this.closeModal();
      cfg.onConfirm(dst);
    };
    c.appendChild(counter);
    c.appendChild(grid);
    c.insertBefore(this.pickSearchBox(grid), grid);   // 候选人多：姓名搜索框（规范见 AGENTS.md 点将窗节）
    c.appendChild(confirmBtn);
    this.modal(c);   // 不给关闭按钮——必须完成分配
  },

  /* ==================== 点将窗姓名搜索框（用户口径 2026-12-21，规范见 AGENTS.md 点将窗节） ====================
     候选人数多的点将窗（逐人分配/多选点将/成员选择）统一在候选网格上方挂搜索框：
     实时按姓名过滤 .pick-btn（dataset.name），只影响显示不影响已选状态与确认校验。 */
  pickSearchBox(grid) {
    const wrap = this.el("div", "pick-search");
    const inp = document.createElement("input");
    inp.type = "text";
    inp.placeholder = "🔍 输入姓名筛选候选成员…";
    inp.oninput = () => {
      const q = (inp.value || "").trim().toLowerCase();
      for (const b of grid.querySelectorAll(".pick-btn"))
        b.style.display = !q || ((b.dataset.name || b.textContent || "").toLowerCase().indexOf(q) >= 0) ? "" : "none";
    };
    wrap.appendChild(inp);
    return wrap;
  },

  /* ==================== 生活中心宿舍管理窗（用户口径 2026-12-20，全线通用） ====================
     强制首设（cfg.force，renderGame 检测 pending 自动弹）：本部 2016-01 / 分团成立后，
     无关闭按钮——必须完成安排；月度行动「调整生活中心宿舍安排」（tone dormPick）进本窗。
     交互（低点击量）：先选宿舍标准（2/4/6 人间 radio，默认当前标准；首设预填 4 人间并
     自动均分——直接确认即完成）；点成员 chip 选中 → 点目标房间卡移动（2 次点击/次）；
     「自动分配」一键重排。确认经 Game.applyDormSetup 落地（全员覆盖+每间≤上限校验）。 */
  showDormWindow(cfg) {
    const st = Game.st;
    if (this._dormWinOpen) return;
    this._dormWinOpen = true;
    /* 页签集合：force 只显示待办项；manage = 本部 + 全部在册分团 */
    const inRosterBr = [];
    for (const m of st.members) {
      if (m.status === "branch" && m.branchTeam && inRosterBr.indexOf(m.branchTeam) < 0) inRosterBr.push(m.branchTeam);
    }
    const tabs = cfg.force ? [cfg.team == null ? null : cfg.team]
      : [null].concat(inRosterBr);
    let curTeam = tabs[0], selId = null, std = 4, rooms = [], pool = [];
    const c = this.card(cfg.force ? "生活中心 · 宿舍安排（必须完成）" : "生活中心 · 调整宿舍安排",
      cfg.force ? "总监，本月之内把宿舍安排定下来——点击成员选中，再点目标房间完成移动。" : "先选宿舍标准，再调整每间成员（点击成员选中，再点目标房间移动）。");
    const tabRow = this.el("div", "dorm-tabs");
    const body = this.el("div", "dorm-body");
    const nameOf = id => { const m = st.members.find(x => x.id === id); return m ? m.name : String(id); };
    const infoOf = id => { const m = st.members.find(x => x.id === id); return m ? (m.branchLabel || m.team) + " · 人气" + (m.pop != null ? m.pop : "?") : ""; };
    const loadPage = () => {
      pool = Game.dormPoolOf(st, curTeam);
      const cur = curTeam ? (st.flags.dormBr || {})[curTeam] : st.flags.dorm;
      std = cur ? cur.std : 4;
      selId = null;
      autoFill();
    };
    function autoFill() {
      rooms = [];
      pool.forEach((m, i) => {
        const ri = Math.floor(i / std);
        (rooms[ri] = rooms[ri] || []).push(m.id);
      });
    }
    const paintTabs = () => {
      tabRow.innerHTML = "";
      for (const t of tabs) {
        const b = this.el("button", "dorm-tab" + (t === curTeam ? " dorm-tab-on" : ""), "");
        b.textContent = t ? t + "生活中心" : "本部生活中心";
        b.onclick = () => { curTeam = t; loadPage(); paintTabs(); renderPage(); };
        tabRow.appendChild(b);
      }
    };
    const refresh = () => {
      const flat = [];
      for (const r of rooms) for (const id of r) flat.push(id);
      const unplaced = pool.filter(m => flat.indexOf(m.id) < 0);
      const over = rooms.some(r => r.length > std);
      return { unplaced: unplaced, over: over };
    };
    const confirmBtn = this.el("button", "btn btn-primary", cfg.force ? "确认安排（本月必须完成）" : "确认调整");
    const btnRow = this.el("div", "dorm-btnrow");
    if (!cfg.force) {
      const closeBtn = this.el("button", "btn", "取消");
      closeBtn.onclick = () => { this.closeModal(); this._dormWinOpen = false; this.renderGame(); };
      btnRow.appendChild(closeBtn);
    }
    btnRow.appendChild(confirmBtn);
    confirmBtn.onclick = () => {
      const res = Game.applyDormSetup({ team: curTeam, std: std, rooms: rooms });
      if (res.tone === "blocked") { this.toast(res.text); renderPage(); return; }
      this.closeModal();
      this._dormWinOpen = false;
      this.renderGame();
      this.toast(res.text);
    };
    const renderPage = () => {
      body.innerHTML = "";
      /* ① 宿舍标准（先询问是否调节标准；切换即按新标准自动均分） */
      const stdRow = this.el("div", "dorm-stdrow");
      stdRow.appendChild(this.el("span", "dorm-lab", "宿舍标准："));
      for (const s of Game.DORM_STD) {
        const b = this.el("button", "dorm-std" + (s === std ? " dorm-std-on" : ""),
          s + " 人间（" + Game.DORM_COST[s] + " 万/间·月）");
        b.onclick = () => { std = s; selId = null; autoFill(); renderPage(); };
        stdRow.appendChild(b);
      }
      body.appendChild(stdRow);
      /* ② 房间网格（点击卡头把选中成员移入） */
      const counter = this.el("p", "modal-text", "");
      const grid = this.el("div", "dorm-grid");
      const mkChip = id => {
        const b = this.el("button", "dorm-chip" + (selId === id ? " dorm-chip-sel" : ""), nameOf(id));
        b.title = infoOf(id);
        b.onclick = () => { selId = selId === id ? null : id; renderPage(); };
        return b;
      };
      rooms.forEach((r, ri) => {
        const cardR = this.el("div", "dorm-room" + (r.length > std ? " dorm-room-over" : ""));
        const head = this.el("div", "dorm-room-head", "");
        head.textContent = "宿舍 " + (ri + 1) + "（" + r.length + "/" + std + "）";
        head.title = "点击将选中的成员移入此间";
        head.onclick = () => {
          if (selId == null) { this.toast("先点击一位成员选中，再点目标房间。"); return; }
          const from = rooms.findIndex(x => x.indexOf(selId) >= 0);
          if (from >= 0) rooms[from].splice(rooms[from].indexOf(selId), 1);
          if (rooms[ri].indexOf(selId) < 0) rooms[ri].push(selId);
          rooms = rooms.filter(x => x.length);
          selId = null; renderPage();
        };
        cardR.appendChild(head);
        for (const id of r) cardR.appendChild(mkChip(id));
        grid.appendChild(cardR);
      });
      const st0 = refresh();
      counter.textContent = (curTeam ? curTeam + "生活中心" : "本部生活中心")
        + "：" + std + " 人间 × " + rooms.length + " 间 · 入住 " + (pool.length - st0.unplaced.length) + "/" + pool.length
        + " · 月维护费 " + Math.round(rooms.length * (Game.DORM_COST[std] || 0) * 10) / 10 + " 万 · 同间室友每 " + (Game.DORM_REL[std] || 3) + " 月关系 +1"
        + (st0.unplaced.length ? "　⚠ 待分配 " + st0.unplaced.map(m => m.name).join("、") : "")
        + (st0.over ? "　⚠ 有房间超过 " + std + " 人上限" : "");
      body.appendChild(counter);
      body.appendChild(grid);
      /* ③ 待分配区（跨间移动时临时出现） */
      const poolRow = this.el("div", "dorm-pool", "");
      poolRow.appendChild(this.el("span", "dorm-lab", "待分配（" + st0.unplaced.length + "）："));
      for (const m of st0.unplaced) poolRow.appendChild(mkChip(m.id));
      body.appendChild(poolRow);
      /* ④ 工具行 + 确认行 */
      const toolRow = this.el("div", "dorm-tools");
      const autoBtn = this.el("button", "btn", "自动分配（按 " + std + " 人间均分）");
      autoBtn.onclick = () => { autoFill(); selId = null; renderPage(); };
      toolRow.appendChild(autoBtn);
      body.appendChild(toolRow);
      body.appendChild(btnRow);
      confirmBtn.disabled = st0.unplaced.length > 0 || st0.over || rooms.length === 0;
    };
    loadPage();
    paintTabs();
    renderPage();
    c.appendChild(tabRow);
    c.appendChild(body);
    this.modal(c);   // force 模式无关闭按钮——必须完成；_dormWinOpen 卫兵由确认/取消重置
  },
  /* 预备生汇报公演升格窗（2018/2019）：每场公演升格 2 人（候选不足时按实际人数），
     逐人定队（FT 仅在成立后可选）；落地在 engine.promotePrepStage */
  showPrepStagePromotePicker(onDone) {
    const st = Game.st;
    const targets = Game.prepStageCandidates(st).slice(0, 2);
    const teams = [
      { key: "SII", label: "升入 Team SII", cls: "on-sii" },
      { key: "NII", label: "升入 Team NII", cls: "on-nii" },
      { key: "HII", label: "升入 Team HII", cls: "on-hii" },
      { key: "X",   label: "升入 Team X",   cls: "on-x" },
    ];
    if (Game.keptXiiInRoster(st)) teams.push({ key: "XII", label: "升入 Team XII", cls: "on-xii" });   // XII 保留时视同正常本部队伍
    if (st.flags.ftFormed && st.members.some(m => m.status === "active" && m.team === "FT"))
      teams.push({ key: "FT", label: "升入 Team FT", cls: "on-ft" });
    this.showTeamAssignPicker({
      title: "汇报公演 · 升格定队",
      sub: "本场公演表现优异的预备生（点击卡片循环切换队伍；分团预备生升入本部各队为上调）",
      pool: targets,
      teams: teams,
      confirmLabel: "升格名单敲定 →",
      onConfirm: dst => {
        const res = Game.promotePrepStage(dst);
        this.renderGame();
        this.toast(res.text);
        if (onDone) onDone();
      },
    });
  },

  /* 分团安置窗（2020 主线①，两阶段优化·少点击）：
     有保旗 → 阶段①先勾选留任旗号成员（≤16人）；阶段②统一本部定队，
     各队距满编 23 人的空位标注在选项上，默认全部预填 IDFT，只点想上调的人；
     无保旗 → 直接阶段②。确认后仍未决定的自动落 IDFT（engine.applyReorg20 兼容 null）。
     本部每队 13~23 全校验不变，统一落地在 engine.applyReorg20 */
  showReorg20Picker() {
    const st = Game.st;
    const KEPT = Game.keptBranchFlags20(st);
    const headTeams = Game.headTeams(st);
    const curCnt = {};
    headTeams.forEach(t => { curCnt[t] = st.members.filter(m => m.status === "active" && m.team === t && !m.hall).length; });
    const pool = st.members.filter(m => m.status === "branch" && (m.branchTeam === "SHY48" || m.branchTeam === "CKG48"));
    if (!pool.length) {
      const res = Game.applyReorg20({});
      this.renderGame();
      if (res.vn) this.playScene(res.vn, () => this.toast(res.text));
      else this.toast(res.text);
      return;
    }
    /* 【用户口径 2026-12-19】单窗默认去向制（低点击量规范）：SHY/CKG 原成员可
       上调本部 / 留任·调入任一存续分团（Game.reorg20BranchTargets 同源清单：
       BEJ48/GNZ48/TEB48 无上限；保旗 SHY/CKG 各≤16 人，引擎 applyReorg20 校验）——
       不再拆「留任拍板 → 本部定队」两阶段窗 */
    const BR20 = Game.reorg20BranchTargets(st);
    const flagDesc = KEPT.length
      ? "旗号状态：" + KEPT.map(t => t + " 已保旗（" + (st.decisions.mengbo20 === t ? "孟波个人出资" : "你自费保留") + "）").join("、")
        + "——可留任/转入，各团至多 16 人；其余存续分团（BEJ48/GNZ48" + (BR20.indexOf("TEB48") >= 0 ? "/TEB48" : "") + "）亦可调往（无上限，羁绊-6）"
      : "旗号状态：SHY48/CKG48 两旗均已解散——成员上调本部、调往存续分团（BEJ48/GNZ48"
        + (BR20.indexOf("TEB48") >= 0 ? "/TEB48" : "") + "）或移入 IDFT";
    const teamOpts = headTeams.map(t => ({
      key: t, cls: "on-" + t.toLowerCase(),
      label: "上调 Team " + t + "（空 " + Math.max(0, 23 - curCnt[t]) + " 位）",
    }));
    for (const t of BR20) teamOpts.push({
      key: t, cls: "on-prep",
      label: KEPT.indexOf(t) >= 0 ? "留任/转入 " + t + "（保旗·至多 16 人）" : "调往 " + t + "（分团）",
    });
    teamOpts.push({ key: "idft", label: "移籍 IDFT（默认）", cls: "" });
    const initial = {};
    for (const m of pool) initial[m.id] = "idft";   // 预填 IDFT：可直接确认，只点想改的人
    this.showTeamAssignPicker({
      title: "分团安置名单 · 逐人定去向",
      sub: "点击卡片切换去向（默认全部移籍 IDFT，只点想改的人；确认后未改动的自动落 IDFT）——"
        + "上调本部各队距满编 23 人的空位已标注，享人气羁绊红利；本部每队 13~23 人"
        + (Game.keptXiiInRoster(st) ? "（XII 保留编制，同为去向）" : "")
        + "；" + flagDesc,
      pool: pool,
      teams: teamOpts,
      initial: initial,
      defaultKey: "idft",
      confirmLabel: "安置名单敲定 →",
      cardInfo: m => m.branchTeam,
      onConfirm: dst => {
        const assign = {};
        for (const m of pool) {
          const v = dst[m.id];
          assign[m.id] = (headTeams.indexOf(v) >= 0 || BR20.indexOf(v) >= 0) ? v : "idft";
        }
        const res = Game.applyReorg20(assign);
        this.renderGame();
        if (res.vn) this.playScene(res.vn, () => this.toast(res.text));
        else this.toast(res.text);
      },
    });
  },

  /* 【通用·总选主持人（用户口径 2026-XX）】点将窗：必到池（续约毕业 siba / 转岗工作人员 /
     荣誉殿堂 hallIdol / 影视部签约艺人 film）+ 荣誉毕业生（honorGrad，五成把握）。
     仅一人、可不选；落地 Game.applyGeHost（含 50% 掷签，失败视为未设主持人）。 */
  showGeHostPicker() {
    const st = Game.st;
    const roleLabel = m => m.hallIdol ? "荣誉殿堂偶像" : m.film ? "影视部签约艺人" : m.status === "staff" ? "转岗工作人员" : "续约毕业成员";
    const must = st.members.filter(m => m.siba || m.hallIdol || m.film);
    const half = st.members.filter(m => m.honorGrad && !m.siba);
    const c = this.card("总选主持人 · 点将", "仅一人、可不选——主持人人气将略微提升总选收益");
    const grid = this.el("div", "pick-grid");
    const mk = (m, tag) => {
      const b = this.el("button", "pick-btn", "");
      b.innerHTML = m.name + '<span class="pb-team">' + roleLabel(m) + " · " + tag + " · 人气 " + (m.pop || 0) + "</span>";
      b.onclick = () => { this.closeModal(); const r = Game.applyGeHost(m.name); this.renderGame(); this.toast(r.text); };
      grid.appendChild(b);
    };
    for (const m of must) mk(m, "必到");
    for (const m of half) mk(m, "五成把握");
    if (!must.length && !half.length) grid.appendChild(this.el("div", "", "（当前没有可担任主持人的人选——可直接选「今年不设主持人」）"));
    const skip = this.el("button", "btn modal-close", "今年不设主持人");
    skip.onclick = () => { this.closeModal(); const r = Game.applyGeHost(null); this.renderGame(); this.toast(r.text); };
    c.appendChild(grid);
    c.appendChild(skip);
    this.modal(c);
  },

  /* 2020总选新机制·分团TOP1兼任本部安排窗（用户口径）：每个分团 TOP1 都可安排，
     逐人选定本部队（XII 保留时同队待遇）或「不兼任」（预填，可直接确认）；
     落地在 engine.applyGe20Branch1（兼任不调动） */
  showGe20Branch1Picker(onDone) {
    const st = Game.st;
    const names = Array.isArray(st.flags.ge20BranchTop1) ? st.flags.ge20BranchTop1 : (st.flags.ge20BranchTop1 ? [st.flags.ge20BranchTop1] : []);
    const targets = names.map(n => st.members.find(x => x.name === n && x.status === "branch")).filter(Boolean);
    if (!targets.length) { if (onDone) onDone(); return; }
    const teams = Game.headTeams(st).map(t => ({ key: t, label: "兼任 Team " + t, cls: "on-" + t.toLowerCase() }));
    teams.push({ key: "none", label: "不兼任（留在分团）", cls: "" });
    const initial = {};
    for (const m of targets) initial[m.id] = "none";   // 预填「不兼任」：可直接确认
    this.showTeamAssignPicker({
      title: "分团 TOP1 · 兼任安排",
      sub: "2020总选各分团的第一名——兼不兼、兼到哪支队伍，逐人拍板（兼任不调动，保留分团在册）",
      pool: targets,
      teams: teams,
      initial: initial,
      confirmLabel: "兼任官宣 →",
      cardInfo: m => m.branchTeam + " · 人气" + (m.pop || 0),
      onConfirm: dst => {
        const res = Game.applyGe20Branch1(dst);
        this.renderGame();
        this.toast(res.text);
        if (onDone) onDone();
      },
    });
  },

  /* 2020总选新机制·入榜IDFT升格移籍拍板窗（用户口径）：升格本部（XII 保留时同队待遇）/
     移籍分团（挂分团名）/ 留任 IDFT；落地在 engine.applyGe20Idft */
  showGe20IdftPicker(onDone) {
    const st = Game.st;
    const targets = (st.flags.ge20Idft || [])
      .map(n => st.members.find(m => m.name === n && m.status === "idft"))
      .filter(m => m && !Game.promoBanActive(m, st));   // 升格禁令期内不进拍板窗（2022-03 陈佳莹处罚口径）
    const teams = Game.headTeams(st).map(t => ({ key: t, label: "升格 Team " + t, cls: "on-" + t.toLowerCase() }));
    for (const b of ["BEJ48", "GNZ48", "SHY48", "CKG48"].concat(st.teb19 && st.teb19.open ? ["TEB48"] : []))
      teams.push({ key: b, label: "移籍 分团 " + b + "（挂分团名）", cls: "" });
    teams.push({ key: "stay", label: "留任 IDFT", cls: "" });
    this.showTeamAssignPicker({
      title: "入榜训练生 · 升格移籍拍板",
      sub: "2020总选入榜的 IDFT 成员（点击卡片循环切换；升格本部入编现役，移籍分团挂分团名，或留池继续练）",
      pool: targets,
      teams: teams,
      confirmLabel: "去向名单敲定 →",
      cardInfo: m => "IDFT · 人气" + (m.pop || 0) + (m.pwr != null ? " 实力" + m.pwr : ""),
      onConfirm: dst => {
        const res = Game.applyGe20Idft(dst);
        this.renderGame();
        this.toast(res.text);
        if (onDone) onDone();
      },
    });
  },

  /* BEJ48 解散编号·拍板窗（2020·9月事件②）：上调本部每队≤3（XII 保留时同队待遇，
     预备生队伍不可接收）；其余默认留任挂分团名（低点击量规范：玩家只需点上调者，
     未点的成员一键确认即全部留旗）；落地在 engine.applyBej20 */
  showBej20Picker(onDone) {
    const st = Game.st;
    const targets = st.members.filter(m => m.status === "branch" && m.branchTeam === "BEJ48");
    const teams = Game.headTeams(st).map(t => ({ key: t, label: "上调 Team " + t + "（≤3人）", cls: "on-" + t.toLowerCase() }));
    teams.push({ key: "stay", label: "留任 BEJ48（挂分团名）", cls: "" });
    this.showTeamAssignPicker({
      title: "BEJ48 编号谢幕 · 留旗/上调拍板",
      sub: "默认全员留任 BEJ48（挂分团名，保留旗号）——只需点击要上调本部的成员并循环选队伍（每队至多接收 3 人，预备生队伍不占不接收）；不点的成员确认后全部留旗。",
      pool: targets,
      teams: teams,
      defaultKey: "stay",
      confirmLabel: "名单敲定 →",
      cardInfo: m => m.branchLabel || "成员",
      onConfirm: dst => {
        const res = Game.applyBej20(dst);
        this.renderGame();
        this.toast(res.text);
        if (onDone) onDone();
      },
    });
  },

  /* 队长队副任命窗（通用，2026-XX 用户口径：组阁/分队类流程阶段二）。
     cfg = { title, sub?, byTeam: { [teamKey]: [members] }, teamLabel?: k→显示名,
             confirmLabel?, onConfirm(captains) }；
     captains = { [teamKey]: { captain: 成员id, vice: 成员id|null } }。
     现职预填（仍在该队的队长/队副）；点击循环 未任→队长→队副→未任；
     每队恰一名队长（必须）+ 至多一名队副；无关闭按钮——任命必须完成。 */
  showCaptainsAssignPicker(cfg) {
    const byTeam = cfg.byTeam;
    const keys = Object.keys(byTeam);
    const teamLabel = cfg.teamLabel || (k => k);
    for (const t of keys) byTeam[t].sort((a, b) => (b.pop || 0) - (a.pop || 0));
    const role = {};   // id → "cap" | "vice"
    for (const t of keys) {
      const cap0 = byTeam[t].find(m => m.captain);
      const vice0 = byTeam[t].find(m => m.vice);
      if (cap0) role[cap0.id] = "cap";
      if (vice0) role[vice0.id] = "vice";
      if (!byTeam[t].some(m => role[m.id] === "cap")) {
        const top = byTeam[t][0];
        if (top) role[top.id] = "cap";   // 无现职队长：预填人气最高者，可点击更换
      }
    }
    const c = this.card(cfg.title, cfg.sub || "点击成员卡片循环：未任 → 队长 → 队副 → 未任。每队必须任命一名队长，队副可选（结果在成员卡上显示徽标）");
    const counter = this.el("p", "modal-text", "");
    const grid = this.el("div", "pick-grid");
    const confirmBtn = this.el("button", "btn btn-primary modal-close", cfg.confirmLabel || "名单敲定 →");
    confirmBtn.disabled = true;
    const refresh = () => {
      let bad = false;
      const parts = keys.map(t => {
        const cap = byTeam[t].filter(m => role[m.id] === "cap").length;
        const vice = byTeam[t].filter(m => role[m.id] === "vice").length;
        const out = byTeam[t].length > 0 && (cap !== 1 || vice > 1);   // 空队（无人可任）不要求队长
        if (out) bad = true;
        return teamLabel(t) + (out ? " 队长⚠" : " ✔") + (vice ? "·副×" + vice : "");
      });
      counter.textContent = parts.join(" · ") + (bad ? "　——每队恰一名队长（队副至多一名）" : "　——可以敲定");
      confirmBtn.disabled = bad;
    };
    for (const t of keys) {
      grid.appendChild(this.el("div", "pick-section", "—— " + teamLabel(t) + "（" + byTeam[t].length + " 人）——"));
      for (const m of byTeam[t]) {
        const b = this.el("button", "pick-btn", "");
        const paint = () => {
          b.classList.remove("on-cap", "on-vice");
          const r = role[m.id];
          if (r === "cap") b.classList.add("on-cap");
          if (r === "vice") b.classList.add("on-vice");
          b.innerHTML = m.name + '<span class="pb-team">' + (r === "cap" ? "队长" : r === "vice" ? "队副" : "点击任命") + " · 人气" + (m.pop || 0) + "</span>";
        };
        b.onclick = () => {
          if (role[m.id]) {
            delete role[m.id];   // 已任 → 摘下
          } else {
            const hasCap = byTeam[t].some(x => role[x.id] === "cap");
            const hasVice = byTeam[t].some(x => role[x.id] === "vice");
            role[m.id] = !hasCap ? "cap" : (!hasVice ? "vice" : "cap");   // 无队长授队长；有队长无队副授队副；都满则顶替队长
          }
          /* 每队至多一正一副：新授者顶替同队旧任（保留刚点的这位） */
          const caps = byTeam[t].filter(x => role[x.id] === "cap");
          if (caps.length > 1) { const other = caps.find(x => x.id !== m.id); if (other) delete role[other.id]; }
          const vices = byTeam[t].filter(x => role[x.id] === "vice");
          if (vices.length > 1) { const other = vices.find(x => x.id !== m.id); if (other) delete role[other.id]; }
          paint(); refresh();
        };
        paint();
        grid.appendChild(b);
      }
    }
    confirmBtn.onclick = () => {
      const captains = {};
      for (const t of keys) {
        captains[t] = { captain: null, vice: null };
        for (const m of byTeam[t]) {
          if (role[m.id] === "cap") captains[t].captain = m.id;
          if (role[m.id] === "vice") captains[t].vice = m.id;
        }
      }
      cfg.onConfirm(captains, () => this.closeModal());   // 第二参 close：落地成功时由调用方关闭弹窗（blocked 时保留弹窗，同既有口径）；【2026-XX 修复】CKG48 恢复旗号等终点窗此前无人关闭，确认后弹窗盖住后续 VN/界面——卡死根因
    };
    c.appendChild(counter);
    c.appendChild(grid);
    c.appendChild(confirmBtn);
    this.modal(c);   // 不给关闭按钮——任命必须完成
    refresh();
  },

  /* GNZ48 首次分团内大重组窗（2020·10月事件，用户口径）：分班公演收官、恢复队伍公演，
     Team G / Team NIII / Team Z 重新编成（人数限制同本部队伍 13~23 人），
     未编入队伍者转 GNZ48 预备生；落地在 engine.applyGnzReorg20 */
  showGnzReorg20Picker(onDone) {
    const st = Game.st;
    const targets = st.members.filter(m => m.status === "branch" && m.branchTeam === "GNZ48");
    const teams = [
      { key: "G",    label: "编入 Team G",    cls: "on-g" },
      { key: "NIII", label: "编入 Team NIII", cls: "on-niii" },
      { key: "Z",    label: "编入 Team Z",    cls: "on-z" },
      { key: "prep", label: "转入 GNZ48 预备生", cls: "" },
    ];
    const curKey = { G: "G", NIII: "NIII", Z: "Z" };   // 两形态规范：按 brSubOf 取番号映射
    const initial = {};
    for (const m of targets) { const k = curKey[Game.brSubOf(m)] || "prep"; if (k) initial[m.id] = k; }   // 预填现编队（纯番号→预备生）
    this.showTeamAssignPicker({
      title: "GNZ48 分团内大重组 · 逐人拍板",
      sub: "分班公演落幕、队伍公演回归——为每位广州成员编定队伍（点击卡片循环切换；每队 13~23 人，同本部队伍限制；未编入队伍者转 GNZ48 预备生）",
      pool: targets,
      teams: teams,
      initial: initial,
      confirmLabel: "重组名单敲定 →",
      cardInfo: m => (m.branchLabel || "GNZ48") + (m.captain ? " · 队长" : m.vice ? " · 副队长" : ""),
      onConfirm: dst => {
        /* 【2026-XX（用户口径）】编队窗确认 → 队长队副任命窗（现职预填，仅三队；预备生不任命）
           → 一并落地 */
        const byTeam = { G: [], NIII: [], Z: [] };
        for (const m of targets) { const t = dst[m.id]; if (byTeam[t]) byTeam[t].push(m); }
        this.showCaptainsAssignPicker({
          title: "GNZ48 分团内大重组 · 队长队副任命",
          byTeam: byTeam,
          teamLabel: k => ({ G: "Team G", NIII: "Team NIII", Z: "Team Z" })[k],
          confirmLabel: "重组与任命名单敲定 →",
          onConfirm: (captains, close) => {
            const res = Game.applyGnzReorg20(dst, captains);
            this.renderGame();
            if (res.tone === "blocked") { this.toast(res.text); return; }   // 校验未过：弹窗保留
            if (close) close();   // 【2026-XX 修复】成功落地关窗（此前不关，弹窗盖住后续界面——同 CKG48 卡死根因）
            this.toast(res.text);
            if (onDone) onDone();
          },
        });
      },
    });
  },

  /* GNZ48 组阁窗（2023·恢复旗号小组阁次月来电事件，用户口径 2026-XX）：
     人气与编制重新对表，Team G / Team NIII / Team Z 重新编成（人数限制同 2020 重组
     口径：每队 13~23 人，人手不足放开下限），未编入队伍者转 GNZ48 预备生；
     现编队预填默认（低点击量规范：只点需调整的成员）；必须完成组阁（无跳过项）；
     落地在 engine.applyGnzReorg23 */
  showGnzReorg23Picker(onDone) {
    const st = Game.st;
    const targets = st.members.filter(m => m.status === "branch" && m.branchTeam === "GNZ48");
    const teams = [
      { key: "G",    label: "编入 Team G",    cls: "on-g" },
      { key: "NIII", label: "编入 Team NIII", cls: "on-niii" },
      { key: "Z",    label: "编入 Team Z",    cls: "on-z" },
      { key: "prep", label: "转入 GNZ48 预备生", cls: "" },
    ];
    const curKey = { G: "G", NIII: "NIII", Z: "Z" };   // 两形态规范：按 brSubOf 取番号映射
    const initial = {};
    for (const m of targets) { const k = curKey[Game.brSubOf(m)] || "prep"; if (k) initial[m.id] = k; }   // 预填现编队（纯番号→预备生）
    this.showTeamAssignPicker({
      title: "GNZ48 组阁 · 逐人定队",
      sub: "人气与编制重新对表——为每位广州成员编定队伍（点击卡片循环切换；每队 13~23 人，人手不足放开下限；未编入队伍者转 GNZ48 预备生）",
      pool: targets,
      teams: teams,
      initial: initial,
      confirmLabel: "组阁名单敲定 →",
      cardInfo: m => (m.branchLabel || "GNZ48") + " · 人气" + (m.pop || 0) + (m.captain ? " · 队长" : m.vice ? " · 副队长" : ""),
      onConfirm: dst => {
        /* 【2026-XX（用户口径）】编队窗确认 → 队长队副任命窗（现职预填，仅三队；预备生不任命）
           → 一并落地 */
        const byTeam = { G: [], NIII: [], Z: [] };
        for (const m of targets) { const t = dst[m.id]; if (byTeam[t]) byTeam[t].push(m); }
        this.showCaptainsAssignPicker({
          title: "GNZ48 组阁 · 队长队副任命",
          byTeam: byTeam,
          teamLabel: k => ({ G: "Team G", NIII: "Team NIII", Z: "Team Z" })[k],
          confirmLabel: "组阁与任命名单敲定 →",
          onConfirm: (captains, close) => {
            const res = Game.applyGnzReorg23(dst, captains);
            this.renderGame();
            if (res.tone === "blocked") { this.toast(res.text); return; }   // 校验未过：弹窗保留
            if (close) close();   // 【2026-XX 修复】成功落地关窗（同 CKG48 卡死根因）
            this.toast(res.text);
            if (onDone) onDone();
          },
        });
      },
    });
  },

  /* 【2023·10月赵佳蕊挽留线（用户口径）】所在团体组阁窗：pickMode zjr23reorg → 本函数。
     团体配置在 Game.ZJR23_GROUPS（本部 SNH48：SII/NII/HII/X〔+XII/FT〕+PREP；
     GNZ48：G/NIII/Z；BEJ48：B/E/J；CKG48：K/C；SHY48：SIII/HIII）。
     约束：forbidPairs——刘闲与赵佳蕊不能指定在同一队伍（showTeamAssignPicker 硬拦截）；
     现编队预填（低点击量规范）；落地在 engine.applyZjr23Reorg。 */
  showZjrReorg23Picker(onDone) {
    const st = Game.st;
    const group = st.flags.zjr23ReorgGroup;
    const cfg = Game.ZJR23_GROUPS[group];
    if (!cfg) return;
    const teams = [];
    if (cfg.branch) {
      for (const k of cfg.teams) teams.push({ key: k, label: "编入 " + cfg.labels[k], cls: "" });
      teams.push({ key: cfg.prepKey, label: "转入 " + group + " 预备生", cls: "" });
    } else {
      for (const k of Game.headTeams(st)) teams.push({ key: k, label: "编入 Team " + k, cls: "on-" + k.toLowerCase() });
      if (st.flags.ftFormed && st.members.some(m => m.status === "active" && m.team === "FT"))
        teams.push({ key: "FT", label: "编入 Team FT", cls: "on-ft" });
      teams.push({ key: "PREP", label: "转入预备生", cls: "" });
    }
    const pool = Game.zjr23Pool(st, group);
    const tkeys = teams.map(t => t.key);
    const curKey = m => {
      if (cfg.branch) {
        const k = Game.brSubOf(m) || cfg.prepKey;   // 两形态规范：brSubOf 解析番号，纯番号→预备生
        return cfg.teams.indexOf(k) >= 0 ? k : cfg.prepKey;
      }
      return tkeys.indexOf(m.team) >= 0 ? m.team : "PREP";
    };
    const initial = {};
    for (const m of pool) initial[m.id] = curKey(m);   // 预填现编队
    this.showTeamAssignPicker({
      title: group + " 组阁 · 逐人定队",
      sub: "赵佳蕊留队承诺兑现——为" + (cfg.branch ? group : "本部") + "成员重新编定队伍（点击卡片循环切换；每队 13~23 人，人手不足放开下限）。⚠ 刘闲与赵佳蕊不能指定在同一队伍。",
      pool: pool,
      teams: teams,
      initial: initial,
      forbidPairs: [{ a: "刘闲", b: "赵佳蕊" }],
      confirmLabel: "组阁名单敲定 →",
      cardInfo: m => (cfg.branch ? (m.branchLabel || group) : "Team " + m.team) + " · 人气" + (m.pop || 0) + (m.captain ? " · 队长" : m.vice ? " · 副队长" : ""),
      onConfirm: dst => {
        const res = Game.applyZjr23Reorg(dst);
        this.renderGame();
        if (res.tone === "blocked") { this.toast(res.text); return; }   // 校验未过：下月月末注入重开（同 gnzReorg23 兜底口径）
        this.toast(res.text);
        if (onDone) onDone();
      },
    });
  },

  /* 【2023·CGT48 建制运营（用户口径）】①分队窗（玩家兼任）：自主招募成员分队至
     Team CⅡ/GⅡ/预备生——预填参照 2026 成员卡口径（Game.cgt23SquadAutoAssign），
     可调；落地 engine.applyCgt23Squad */
  showCgt23SquadPicker(onDone) {
    const st = Game.st;
    const pool = Game.cgt23Recruits(st);
    /* 【2026-XX 修复】空池兑底：不开窗直接放行（分队窗由 gate 池非空控制，此为兑底） */
    if (!pool.length) { this.toast("CGT48 当前无自主招募在册成员——分队窗跳过"); if (onDone) onDone(); return; }
    const initial = Game.cgt23SquadAutoAssign(st);
    const teams = [
      { key: "CⅡ", label: "编入 Team CⅡ", cls: "" },
      { key: "GⅡ", label: "编入 Team GⅡ", cls: "" },
      { key: "prep", label: "转入 CGT48 预备生", cls: "" },
    ];
    this.showTeamAssignPicker({
      title: "CGT48 分队 · 逐人定队",
      sub: "自主招募成员分队（Team CⅡ / Team GⅡ / 预备生；预填按成都筹备组预案，点击卡片可调；每队至多 23 人）",
      pool: pool,
      teams: teams,
      initial: initial,
      confirmLabel: "分队名单敲定 →",
      cardInfo: m => (m.branchLabel || "CGT48") + " · 人气" + (m.pop || 0),
      onConfirm: dst => {
        const res = Game.applyCgt23Squad(dst);
        this.renderGame();
        if (res.tone === "blocked") { this.toast(res.text); return; }
        this.toast(res.text);
        if (onDone) onDone();
      },
    });
  },

  /* 【2023·CGT48 建制运营（用户口径）】②引援窗：本部与各分团各调取一人入 CGT48
     （羁绊不减）。玩家兼任=自主调取；非玩家兼任=向对应总监（朱瑞龙/周马）推荐。
     每团点选一人即可确认（低点击量）；落地 engine.applyCgt23Draft */
  showCgt23DraftPicker(onDone) {
    const st = Game.st;
    const groups = Game.cgt23DraftGroups(st);
    const sel = {};   // group key → 人选名
    const dirTxt = st.decisions.cgt23Dir === "player" ? "您兼任 CGT48 总监——自主调取"
      : st.decisions.cgt23Dir === "zrl" ? "向总监朱瑞龙推荐"
      : "向总监周马推荐";
    const c = this.card("CGT48 引援 · " + (st.decisions.cgt23Dir === "player" ? "调取名单" : "推荐名单"),
      dirTxt + "——从本部与各分团各调取一人入成都（点击选择，再点取消；羁绊不减）；每团须各定一人。");
    const body = this.el("div", "");
    const confirmBtn = this.el("button", "btn btn-primary modal-close", "引援名单敲定 →");
    confirmBtn.disabled = true;
    const refresh = () => { confirmBtn.disabled = !groups.every(g => sel[g.key]); };
    for (const g of groups) {
      const row = this.el("div", "ft-group");
      row.style.marginBottom = "10px";
      const head = this.el("p", "modal-text", "【" + g.label + "】（" + g.pool.length + " 人，选 1）");
      row.appendChild(head);
      const grid = this.el("div", "pick-grid");
      for (const m of g.pool) {
        /* 【2026-XX 修复】el() 走 createTextNode（不解析 HTML），此前把含 <span> 的整串
           HTML 传入 el() 第三参 → 按钮上直接显示原始代码文本；改为建空按钮后 innerHTML 赋值
           （同 showTeamAssignPicker/showMultiPick 口径）。 */
        const b = this.el("button", "pick-btn", "");
        b.innerHTML = m.name + '<span class="pb-team">' + (m.branchLabel || m.team || "") + " · 人气" + (m.pop || 0) + "</span>";
        b.onclick = () => {
          if (sel[g.key] === m.name) delete sel[g.key];   // 再点取消
          else sel[g.key] = m.name;                        // 单选：同组重选自动覆盖
          Array.from(grid.children).forEach(x => { x.classList.remove("on-sii"); });
          if (sel[g.key]) b.classList.add("on-sii");
          refresh();
        };
        grid.appendChild(b);
      }
      row.appendChild(grid);
      body.appendChild(row);
    }
    body.appendChild(confirmBtn);
    refresh();
    c.appendChild(body);
    confirmBtn.onclick = () => {
      this.closeModal();
      const res = Game.applyCgt23Draft(sel);
      this.renderGame();
      if (res.tone === "blocked") { this.toast(res.text); return; }
      this.toast(res.text);
      if (onDone) onDone();
    };
    this.modal(c);   // 不给关闭按钮——必须完成引援名单
  },

  /* 【2024·游学计划（用户口径 2026-XX）】预备生兼任 BEJ48 拍板窗：为待拍板的本部预备生
     选择兼任去向（BEJ48 建制队伍按卡面实况 branchLabel / BEJ48 预备生）。默认去向=
     BEJ48 预备生（低点击量规范：只点需编入建制队伍的成员）；正式队伍调动后不得超限 23
     （落地时 Game.applyYx24 兑底：建制队不在册或超限自动落预备生）。兼任不调动，保留
     本部在籍，经 memberConcurTeam 可入 BEJ48 公演站位名单。调用方：3月事件 pickMode
     yx24pick 与行动区 yx24（res.tone yx24pick）。 */
  showYx24Picker(onDone) {
    const st = Game.st;
    const pend = st.flags.yx24Pending || [];
    const pool = pend.map(nm => st.members.find(m => m.name === nm)).filter(m => m && (m.status === "active" || m.status === "branch"));
    /* BEJ48 建制队伍按实况（brSubOf 非空=带队伍形态的在册 BEJ48 卡），无则仅预备生可选 */
    const labels = [];
    for (const m of st.members) {
      if (m.branchTeam === "BEJ48" && m.status === "branch" && Game.brSubOf(m) && labels.indexOf(m.branchLabel) < 0) labels.push(m.branchLabel);
    }
    const teams = labels.map(lb => ({ key: lb, label: "兼任 " + lb + "（≤23）", cls: "" }));
    teams.push({ key: "预备生", label: "兼任 BEJ48 预备生", cls: "" });
    this.showTeamAssignPicker({
      title: "游学计划 · 兼任拍板",
      sub: "本部预备生兼任 BEJ48 加速历练（点击卡片循环切换去向；默认兼任 BEJ48 预备生，只需点击需编入建制队伍的成员——正式队伍调动后不得超限 23，无建制队可接收时兼任预备生）；兼任不调动，保留本部在籍，可入 BEJ48 公演站位名单",
      pool: pool,
      teams: teams,
      defaultKey: "预备生",
      confirmLabel: "游学名单敲定 →",
      onConfirm: dst => {
        const res = Game.applyYx24(dst);
        this.renderGame();
        this.toast(res.text);
        if (onDone) onDone();
      },
    });
  },

  /* 电商女团浪彩少女AW9 预备役点将窗（2020·9月事件①）：全团在册（本部/分团）、
     非殿堂、未属 AW9 者可选九人；落地在 engine.setAW9Reserve（含史实成员自动挂载） */
  /* 【全线通用·战略重组】①目标队选择窗（人数<10 的队伍） */
  showStrategicReorgTeamPicker() {
    const st = Game.st;
    const targets = Game.strategicReorgTargets(st);
    const c = this.card("战略重组 · 选择目标队伍",
      "人数不足 10 人的队伍：点将补员至最少 13 人（至多 23 人）；耗 1 行动点。");
    const box = this.el("div", "modal-choices ft-group");
    for (const t of targets) {
      const b = this.el("button", "ft-opt", "");
      b.innerHTML = "<b>" + Game.stageTeamLabel(t) + "</b><span>当前 " + Game.stageRoster(st, t).length + " 人 · 重组后需至少 13 人</span>";
      b.onclick = () => { this.closeModal(); this.showStrategicReorgPicker(t); };
      box.appendChild(b);
    }
    c.appendChild(box);
    this.modal(c);
  },

  /* 【全线通用·战略重组】②补员点将窗：其他队伍/预备生/分团在册成员均可调入；
     精确补足至 13 人（落地在 Game.applyStrategicReorg）。 */
  showStrategicReorgPicker(team) {
    const st = Game.st;
    const p = Game.stageKeyBranch(team);   // 建制分团队（复合键）→ 调入即下放入队
    const cur = Game.stageRoster(st, team);
    const need = Math.max(0, 13 - cur.length);
    const pool = st.members.filter(m => !m.hall && (m.status === "active" || m.status === "branch")
      && Game.stageTeamOf(m) !== team && Game.teamKeyOf(m) !== team)
      .sort((a, b) => (b.pop || 0) - (a.pop || 0));
    this.showMultiPick({
      title: "战略重组 · " + Game.stageTeamLabel(team) + " 补员点将",
      sub: "当前 " + cur.length + " 人，需补员 " + need + " 人至 13 人（其他队伍/预备生/分团在册成员均可调入；调入建制分团队即下放入队，调入本部队伍即上调入编）",
      pool: pool, count: need,
      confirmLabel: "重组落地 →",
      cardInfo: m => (m.status === "branch" ? m.branchTeam + " · " : (m.team === "PREP" ? "预备生 · " : m.team + " · ")) + "人气" + (m.pop || 0),
      onConfirm: ids => {
        const res = Game.applyStrategicReorg(team, ids);
        this.renderGame();
        this.toast(res.text);
      },
    });
  },

  /* 【全线通用·分团预备生升格（用户口径 2026-XX 批次；2026-12-22 时长改 8 个月）】逐分团开窗：入分团满 8 个月、
     非升格禁令、仍为预备生的成员逐人定队（默认留任预备生，只需点击需升格的成员；
     去向仅限所在分团的建制队（空队亦可加入——首人入队即成建制），不能上调；目标队不超 23 人不计兼任，超限默认留任）。
     多个分团有待安排时逐窗链式确认，最后统一落地 Game.applyBranchPrepUp（有升格才耗 1 AP）。 */
  showBrprepPick() {
    const st = Game.st;
    const pool = Game.brprepUpActionable(st);
    const branches = [...new Set(pool.map(m => m.branchTeam))];
    const dstAll = {};
    const next = (i) => {
      if (i >= branches.length) {
        const r = Game.doAction("brprepUp", dstAll);
        this.renderGame();
        if (r && r.text) this.toast(r.text);
        return;
      }
      const br = branches[i];
      const members = pool.filter(m => m.branchTeam === br);
      const teams = [{ key: "prep", label: "留任预备生", cls: "" }].concat(
        Game.brprepUpTargets(st, br).map(t => ({ key: br + "-" + t.sub, label: "Team " + t.sub + "（现 " + t.n + " 人）", cls: "" }))
      );
      this.showTeamAssignPicker({
        title: "分团预备生升格 · " + br + (branches.length > 1 ? "（" + (i + 1) + "/" + branches.length + "）" : ""),
        sub: "入分团满 " + Game.BRPREP_MIN_MONTHS + " 个月且仍在预备生的成员逐人安排（默认留任，只需点击需升格的成员）；去向仅限 " + br + " 建制队（空队亦可加入，首人入队即成建制），不能上调本部；目标队加入后不得超过 20 人（不计兼任，超限默认留任）",
        pool: members,
        teams: teams,
        defaultKey: "prep",
        cardInfo: m => "入团 " + (m.since ? m.since.y + "." + (m.since.m < 10 ? "0" : "") + m.since.m : "早期") + " · 人气" + (m.pop || 0),
        confirmLabel: i + 1 >= branches.length ? "确认安排 →" : "下一分团 →",
        onConfirm: dst => { Object.assign(dstAll, dst); next(i + 1); },
      });
    };
    next(0);
  },

  /* 【2016/2017·本部预备生 8 个月制（用户口径 2026-12-04；2026-12-22 时长改 8 个月）】预备生汇报公演制度（2018 起）前，
     本部预备生同走 8 个月制升格（同分团预备生升格 brprepUp 同构）：入团满 8 个月、非禁令、
     仍为本部预备生的成员逐人定队（默认留任，只需点击需升格的成员）；去向为本部各队
     （headTeams，XII 保留时含 XII），每队不超 23 人（超限默认留任）。
     落地 Game.applyHqPrepUp（有升格才耗 1 AP）。 */
  showHqPrepPick() {
    const st = Game.st;
    const pool = Game.hqPrepUpPool(st);
    const targets = Game.hqPrepUpTargets(st);
    const teams = [{ key: "prep", label: "留任预备生", cls: "" }].concat(
      targets.map(t => ({ key: t.team, label: "Team " + t.team + "（现 " + t.n + " 人）", cls: "" }))
    );
    this.showTeamAssignPicker({
      title: "本部预备生升格 · 8 个月制",
      sub: "入团满 " + Game.BRPREP_MIN_MONTHS + " 个月且仍为本部预备生的成员逐人安排（默认留任，只需点击需升格的成员）；去向为本部各队（XII 保留时含 XII）；每队加入后不得超过 23 人（超限默认留任）",
      pool: pool,
      teams: teams,
      defaultKey: "prep",
      cardInfo: m => "入团 " + (m.since ? m.since.y + "." + (m.since.m < 10 ? "0" : "") + m.since.m : "早期") + " · 人气" + (m.pop || 0),
      confirmLabel: "确认安排 →",
      onConfirm: dst => {
        const r = Game.doAction("hqprepUp", dst);
        this.renderGame();
        if (r && r.text) this.toast(r.text);
      },
    });
  },

  /* 【2025·游学计划扩展（用户口径 2026-XX 批次）】预备生兼任分团拍板窗：**选择具体去向**
     （同 2024 逐队口径扩至全团）——各分团建制队/分团预备生逐项可选（在册分团动态列出、
     标注现编人数；落地兑底：建制队现编+本批累计 ≤23，超限兼任该分团预备生），默认不兼任
     （低点击量：只点需外派的成员）。兼任不调动，保留本部在籍，可入兼任分团公演站位名单。
     调用方：4月事件 pickMode yx25pick 与行动区 yx25（res.tone yx25pick）。 */
  showYx25Picker(onDone) {
    const st = Game.st;
    const pend = st.flags.yx25Pending || [];
    const pool = pend.map(nm => st.members.find(m => m.name === nm)).filter(m => m && m.status === "active");
    /* 可兼任分团动态列出（在册分团卡实况） */
    const branches = [];
    for (const m of st.members) {
      if (m.status === "branch" && m.branchTeam && branches.indexOf(m.branchTeam) < 0) branches.push(m.branchTeam);
    }
    const teams = [{ key: "none", label: "不兼任（留本部）", cls: "" }];
    for (const br of branches) {
      for (const sub of (Game.BRANCH_STAGE_TEAMS[br] || [])) {
        const n = st.members.filter(x => x.status === "branch" && x.branchTeam === br && Game.branchStageSubOf(x) === sub).length;
        teams.push({ key: br + "|" + sub, label: "兼任 " + br + " Team " + sub + "（现 " + n + " 人）", cls: "" });
      }
    }
    for (const br of branches) teams.push({ key: br + "|预备生", label: "兼任 " + br + " 预备生", cls: "" });
    this.showTeamAssignPicker({
      title: "游学计划 · 兼任拍板（全团）",
      sub: "本部预备生可兼任所有分团——选择具体去向（点击卡片循环切换；默认不兼任留本部，只需点击需外派的成员）：各分团建制队/预备生席逐项可选；建制队现编+本批 ≤23，超限兑底兼任该分团预备生；兼任不调动，保留本部在籍，可入兼任分团公演站位名单",
      pool: pool,
      teams: teams,
      defaultKey: "none",
      confirmLabel: "游学名单敲定 →",
      onConfirm: dst => {
        const res = Game.applyYx25(dst);
        this.renderGame();
        this.toast(res.text);
        if (onDone) onDone();
      },
    });
  },

  /* 【2025·游学升格渠道（用户口径 2026-12-03 修订）】升格安排窗：游学满 6 个月的兼任预备生
     逐人三选（暂不升格默认；低点击量）——本部升格（玩家点将） / 分团升格（尝试顺序：
     玩家点将的兼任队伍 → 该分团编制人数最少的队伍（未满 23）→ 兑底留任该分团的预备生，
     不再转本部升格）/ 暂不升格。落地 Game.applyYx25Up。 */
  showYx25UpPicker() {
    const st = Game.st;
    const pool = Game.yx25UpPool(st);
    const rec = st.decisions.yx25Roster || [];
    const teams = [
      { key: "prep", label: "暂不升格", cls: "" },
      { key: "hq", label: "本部升格（自动编入未满队）", cls: "" },
      { key: "br", label: "分团升格（优先兼任队伍）", cls: "" },
    ];
    this.showTeamAssignPicker({
      title: "游学计划 · 升格安排",
      sub: "游学满 6 个月的兼任预备生逐人三选（默认暂不升格，只需点击需升格的成员）：本部升格=自动编入本部人数最少且未满 23 的队伍（无可落则留任）；分团升格=优先落兼任队伍，超限/无兼任队伍则编入该分团人数最少建制队，仍无可落则兑底留任该分团的预备生（不转本部，游学时长照算）",
      pool: pool,
      teams: teams,
      defaultKey: "prep",
      cardInfo: m => {
        const e = (st.decisions.yx25Roster || []).find(x => x.name === m.name);
        const mm = e && e.since ? Game.monthsSince(st, { since: e.since }) : "?";
        return "兼任" + (e ? e.target + (e.team && e.team !== "预备生" ? " " + e.team : "（预备生）") : "?") + " · 游学 " + mm + " 个月";
      },
      confirmLabel: "升格安排确认 →",
      onConfirm: dst => {
        const res = Game.doAction("yx25up", dst);
        this.renderGame();
        if (res && res.text) this.toast(res.text);
      },
    });
  },

  /* ==================== 口袋48巡查小游戏（用户口径 2026-12-17） ==================== */

  /* 成员头像占位（暂虚构：按 id 稳定哈希取表情符号；待用户提供头像素材后替换） */
  p48Ava(id) {
    const EMO = ["🐱", "🐰", "🐻", "🦊", "🐼", "🐹", "🦁", "🐯", "🐨", "🐷", "🐸", "🐵", "🐧", "🦄", "🐝", "🌸", "🍓", "🌟", "🍬", "🎀", "🐳", "🦋", "🌻", "🐳"];
    const s = String(id || "");
    let h = 0;
    for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0;
    return EMO[h % EMO.length];
  },

  /* 成员红底队伍徽章（用户口径 2026-12-17：原 K 徽章改为归属队伍表示）：
     IDFT → "IDFT"；分团建制分队 → "Team+分队番号"；分团纯番号（预备生/保旗层）→
     分团番号；本部纯番号队 → 队伍番号；预备生 → "预备生"。殿堂成员不使用口袋48
     （不发言、无徽章）。 */
  p48TeamBadge(m) {
    if (!m || m.hall || m.team === "HALL") return "";
    if (m.status === "idft") return "IDFT";
    const k = Game.chemKeyOf(m);
    if (!k) return "";
    const p = Game.stageKeyBranch(k);
    if (p) return "Team" + p.sub;                  // 分团建制分队（如 BEJ48 TeamB）
    if (Game.BRANCH_STAGE_TEAMS[k]) return k;      // 分团纯番号（如 BEJ48）
    return k === "PREP" ? "预备生" : k;            // 本部纯番号（SII/NII/HII/X…）
  },

  /* 口袋48巡查窗（替叶盛值班小游戏）：mode=pocket 口袋48 界面（互动平台未升级，
     贴纸墙深灰风格）/ senhe 塞纳河48 界面（flags.pf25Done 升级后，简洁浅色风格）。
     多房间（用户口径 2026-12-17）：页签切换 3 间成员房间，每间话题一致、只含关系
     较好成员的发言；房间名「XXX的房间」、ID 显示真名、红底徽章按动态归属显示队伍。
     点击发言标记/取消，提交巡查报告（可空提交，低点击量）。
     判定落地 Game.resolveDuty48（经 doAction 耗 1 行动点）。 */
  showPocket48Duty(game) {
    const st = Game.st;
    const marked = {};
    let nMarked = 0;
    let cur = 0;
    const c = this.card(game.mode === "senhe" ? "塞纳河48 · 房间巡查" : "口袋48 · 房间巡查",
      "替叶盛值班小游戏：巡查成员房间发言，找出其中不适宜的发言（点击标记，再点取消），提交巡查报告交给叶盛");
    const phone = this.el("div", "p48 m-" + (game.mode === "senhe" ? "senhe" : "pocket"));
    const head = this.el("div", "p48-head", "");
    head.appendChild(this.el("span", "p48-back", "‹"));
    const roomTitle = this.el("span", "p48-room", "");
    head.appendChild(roomTitle);
    head.appendChild(this.el("span", "p48-more", "⋯"));
    phone.appendChild(head);
    const tabs = this.el("div", "p48-tabs", "");
    const tabBtns = game.rooms.map((room, i) => {
      const b = this.el("button", "p48-tab", room.name);
      b.onclick = () => { cur = i; renderRoom(); };
      tabs.appendChild(b);
      return b;
    });
    phone.appendChild(tabs);
    const list = this.el("div", "p48-list", "");
    const counter = this.el("p", "modal-text", "已标记 0 条（不适宜发言共 1~2 条）");
    const renderRoom = () => {
      const room = game.rooms[cur];
      roomTitle.textContent = room.name + "的房间";
      tabBtns.forEach((b, i) => b.classList.toggle("p48-tab-on", i === cur));
      list.innerHTML = "";
      for (const msg of room.msgs) {
        const m = st.members.find(x => x.id === msg.mid);
        const item = this.el("div", "p48-msg" + (marked[msg.id] ? " sel" : ""));
        item.appendChild(this.el("span", "p48-ava", this.p48Ava(msg.mid)));
        const main = this.el("div", "p48-main");
        const nameRow = this.el("div", "p48-namerow");
        nameRow.appendChild(this.el("span", "p48-name", m ? m.name : "？？？"));
        const badge = this.p48TeamBadge(m);   // 红底徽章：归属队伍（IDFT/分队/纯番号）
        if (badge) nameRow.appendChild(this.el("span", "p48-k", badge));
        if (msg.mid === room.ownerId) nameRow.appendChild(this.el("span", "p48-fangzhu", "房主"));
        main.appendChild(nameRow);
        main.appendChild(this.el("div", "p48-id", "ID：" + (m ? m.name : "？？？")));
        main.appendChild(this.el("div", "p48-bubble", msg.text));
        item.appendChild(main);
        item.onclick = () => {
          marked[msg.id] = !marked[msg.id];
          nMarked += marked[msg.id] ? 1 : -1;
          item.classList.toggle("sel", !!marked[msg.id]);
          counter.textContent = "已标记 " + nMarked + " 条（不适宜发言共 1~2 条）";
        };
        list.appendChild(item);
      }
    };
    renderRoom();
    phone.appendChild(list);
    c.appendChild(phone);
    c.appendChild(counter);
    const btn = this.el("button", "btn btn-primary modal-close", "提交巡查报告 →");
    btn.onclick = () => {
      const found = Object.keys(marked).filter(k => marked[k]);
      this.closeModal();
      const res = Game.doAction("duty", { found: found });
      this.renderGame();
      if (res && res.text) this.toast(res.text);
    };
    c.appendChild(btn);
    this.modal(c);
  },

  /* 【口袋48·代役拍板窗（用户口径 2026-12-17）】直播收益达标的 IDFT 成员逐人选代役队伍
     （默认不代役，低点击量：只点需代役的成员）。落地 Game.applyIdftDeputy（不耗 AP）。 */
  showIdftDeputyPicker() {
    const st = Game.st;
    const rec = st.decisions.idftDeputy || [];
    const pool = Game.idftDeputyPool(st).filter(m => !rec.some(r => r.id === m.id));
    const teams = [{ key: "none", label: "不代役（留 IDFT）", cls: "" }];
    for (const k of Game.idftDeputyTargets(st)) {
      const n = Game.stageRoster(st, k).length;
      teams.push({ key: k, label: "代役 " + Game.stageTeamLabel(k) + "（现 " + n + " 人）", cls: "" });
    }
    this.showTeamAssignPicker({
      title: "口袋48 · 代役拍板",
      sub: "直播收益达基准线且无升格禁令的 IDFT 成员可代役其他队伍（和兼任同理：不调动、保留 IDFT 在籍；入代役队伍公演站位名单——有公演站位的月份才计入代役月数，满 3 个月可安排升格）：默认不代役，只需点击需代役的成员",
      pool: pool,
      teams: teams,
      defaultKey: "none",
      cardInfo: m => "月直播收益 " + (Math.round(Game.memberLiveOf(m, Game.st) * 100) / 100).toFixed(2) + " 万",
      confirmLabel: "代役名单敲定 →",
      onConfirm: dst => {
        const res = Game.applyIdftDeputy(dst);
        this.renderGame();
        this.toast(res.text);
      },
    });
  },

  /* 【口袋48·代役升格窗（用户口径 2026-12-17）】代役满 3 个月逐人二选（默认继续代役，
     低点击量）。落地 Game.doAction("idftDeputyUp", dst)（全留任不耗 AP）。 */
  showIdftDeputyUpPicker() {
    const st = Game.st;
    const pool = Game.idftDeputyUpPool(st);
    const rec = st.decisions.idftDeputy || [];
    const teams = [
      { key: "stay", label: "继续代役", cls: "" },
      { key: "up", label: "升入代役队伍", cls: "" },
    ];
    this.showTeamAssignPicker({
      title: "口袋48 · 代役升格安排",
      sub: "代役满 3 个月（有公演站位才计月）的 IDFT 成员逐人二选（默认继续代役，只需点击需升格的成员）：升入代役队伍（本部队直落 / 分团按建制队落位；现编+本批超 23 人留任代役）",
      pool: pool,
      teams: teams,
      defaultKey: "stay",
      cardInfo: m => {
        const r = rec.find(x => x.id === m.id);
        return "代役 " + (r ? Game.stageTeamLabel(r.team) : "?") + " · " + (r ? r.months : "?") + " 个月 · 月直播收益 " + (Math.round(Game.memberLiveOf(m, Game.st) * 100) / 100).toFixed(2) + " 万";
      },
      confirmLabel: "升格安排确认 →",
      onConfirm: dst => {
        const res = Game.doAction("idftDeputyUp", dst);
        this.renderGame();
        if (res && res.text) this.toast(res.text);
      },
    });
  },

  /* 【2021 主线③】海外选秀五人点将窗：全团在册非殿堂成员；落地在 Game.setGp21Squad */
  showGp21Picker() {
    const st = Game.st;
    const pool = st.members.filter(m => m.status === "active" && !m.hall)
      .sort((a, b) => (b.pop || 0) - (a.pop || 0));
    this.showMultiPick({
      title: "海外选秀 · 出征点将五人",
      sub: "鹅厂选秀海外平台播出 · 全年严打下的五个名额（低调、能打、扛得住三个月封闭集训）",
      pool: pool, count: 5,
      confirmLabel: "出征名单敲定 →",
      cardInfo: m => m.team + " · 人气" + (m.pop || 0) + (m.pwr != null ? " 实力" + m.pwr : ""),
      onConfirm: ids => {
        const res = Game.setGp21Squad(ids);
        this.renderGame();
        if (res.vn) this.playScene(res.vn, () => this.toast(res.text));
        else this.toast(res.text);
      },
    });
  },

  /* 【2021·AW9 满员机制】预备役补员点将窗（1 人）：非殿堂、未属 AW9 正式名单的在册成员 */
  showAw9r21Picker() {
    const st = Game.st;
    const formal = st.decisions.unitsAW9 || [];
    const pool = st.members.filter(m => (m.status === "active" || m.status === "branch") && !m.hall
      && formal.indexOf(m.name) < 0 && (m.note || "").indexOf("浪彩少女AW9") < 0)
      .sort((a, b) => (b.pop || 0) - (a.pop || 0));
    this.showMultiPick({
      title: "AW9 预备役 · 补员点将一人",
      sub: "满员机制（用户口径）：预备役补齐，随时准备顶上正式成员的空缺",
      pool: pool, count: 1,
      confirmLabel: "入列预备役 →",
      cardInfo: m => (m.status === "branch" ? m.branchTeam + " · " : m.team + " · ") + "人气" + (m.pop || 0),
      onConfirm: ids => {
        const res = Game.setAw9r21Pick(ids);
        this.renderGame();
        this.toast(res.text);
      },
    });
  },

  /* 【2021·原创公演】XII 保留时路线选择窗（用户口径）：
     ① 全套原创：从分团公演（现实中未被复刻）中选一套（名单 STORY.ORIG21_XII_BRANCH，待用户考据提供）；
     ② 原创×复刻拼盘：虚构公演名（STORY.ORIG21_XII_MIX 候选）。落地在 Game.applyOrig21。 */
  showOrig21XiiPicker() {
    const st = Game.st;
    const branchList = STORY.ORIG21_XII_BRANCH || [];
    const mixList = STORY.ORIG21_XII_MIX || [];
    const pick = (route, stage) => {
      const res = Game.applyOrig21({ route: route, stage: stage });
      this.closeModal();
      this.renderGame();
      if (res.vn) this.playScene(res.vn, () => this.toast(res.text));
      else this.toast(res.text);
    };
    const optBtn = (parent, label, sub, fn) => {
      const b = this.el("button", "ft-opt", "");
      b.innerHTML = "<b>" + label + "</b><span>" + sub + "</span>";
      b.onclick = fn;
      parent.appendChild(b);
    };
    const showList = (title, sub, route, list, noteFn) => {
      const c = this.card(title, sub);
      const box = this.el("div", "modal-choices ft-group");
      if (!list.length) {
        const p = this.el("p", "modal-text", noteFn || "（候选名单待补充——由用户考据提供分团公演名单后开放）");
        c.appendChild(p);
        const back = this.el("button", "btn modal-close", "← 返回");
        back.onclick = () => this.showOrig21XiiPicker();
        c.appendChild(back);
      } else {
        list.forEach(it => optBtn(box, typeof it === "string" ? "《" + it + "》" : it.label,
          typeof it === "string" ? (route === "orig" ? "分团公演 · 全套原创" : "虚构公演名 · 原创×复刻拼盘") : (it.sub || ""),
          () => pick(route, typeof it === "string" ? it : it.value)));
      }
      c.appendChild(box);
      this.modal(c);
    };
    const c = this.card("原创公演 · Team XII 方案",
      "本部四队新公演已定（《幻镜》《羽化成蝶》《终极任务》《三角函数》）；Team XII 走哪条路线，总监拍板：");
    const box = this.el("div", "modal-choices ft-group");
    optBtn(box, "「全套原创。」", "从分团公演（现实中未被本部复刻）中选一套为 XII 量身移植",
      () => showList("Team XII · 全套原创 · 选一套分团公演",
        "候选：分团公演中现实中未被本部复刻过的作品", "orig", branchList));
    optBtn(box, "「原创加复刻，拼一盘。」", "原创新曲加复刻授权曲拼盘，公演名现拟（与其他公演同风格）",
      () => showList("Team XII · 原创×复刻拼盘 · 拟公演名",
        "以下为企划部拟的候选名（虚构口径，可改）", "mix", mixList));
    c.appendChild(box);
    this.modal(c);
  },

  /* 【2021·两线通用】《最佳拍档》· 钦点 5 组拍档（4月，不耗 AP）：
     全团可选、两两组队、不可跨团指定（每组两人须同团）；「不钦点」则全团走自动组队。
     落地在 Game.setGePicked21；余下成员 4 月末由引擎按好感度团内自动组队并公布。 */
  showB21PickPicker() {
    const st = Game.st;
    const pairs = [];
    const usedIds = {};
    const remaining = () => Game.bp21Pool(st).filter(m => !usedIds[m.id]);
    const pickOnePair = () => {
      if (pairs.length >= 5) { finish(); return; }
      const pool = remaining().sort((a, b) => (b.pop || 0) - (a.pop || 0));
      if (pool.length < 2) { finish(); return; }
      this.showMultiPick({
        title: "《最佳拍档》· 总监钦点（第 " + (pairs.length + 1) + "/5 组）",
        sub: "点将 2 人为一组拍档——不可跨团指定（两人须同团）；余下成员由节目组按好感度团内自动组队",
        pool: pool, count: 2,
        confirmLabel: "确认这一组 →",
        alt: { label: "「就点这几组 →」", sub: "不点满 5 组也可提前结束（余下成员走自动组队）", fn: () => finish() },
        cardInfo: m => (m.status === "branch" ? m.branchTeam + " · " : m.status === "idft" ? "IDFT · " : m.team + " · ") + "人气" + (m.pop || 0) + " 关系值详见成员关系网",
        onConfirm: ids => {
          const ms = ids.map(id => st.members.find(x => x.id === id)).filter(Boolean);
          if (ms.length === 2 && Game.bp21KeyOf(ms[0]) !== Game.bp21KeyOf(ms[1])) {
            this.toast("不可跨团指定：" + ms[0].name + "（" + Game.bp21KeyOf(ms[0]) + "）与 " + ms[1].name + "（" + Game.bp21KeyOf(ms[1]) + "）不同团。");
            pickOnePair(); return;
          }
          ids.forEach(id => { usedIds[id] = true; });
          const names = ms.map(m => m.name);
          if (names.length === 2) pairs.push(names);
          pickOnePair();
        },
      });
    };
    const finish = () => {
      const r = Game.setGePicked21(pairs);
      this.renderGame();
      this.toast(r.text);
    };
    const c = this.card("《最佳拍档》· 总监钦点",
      "钦点 5 组门面拍档（每组两人须同团）；余下成员按好感度团内自动组队，4 月末公布，未组队者进入单身赛道（5月起可补配）。 不钦点则全团走自动组队。");
    const box = this.el("div", "modal-choices ft-group");
    const opt = (label, sub, fn) => {
      const b = this.el("button", "ft-opt", "");
      b.innerHTML = "<b>" + label + "</b><span>" + sub + "</span>";
      b.onclick = () => { this.closeModal(); fn(); };
      box.appendChild(b);
    };
    opt("「开始钦点。」", "链式点将 5 组，每组 2 人（同团限制）", () => pickOnePair());
    opt("「不钦点，全团自动组队。」", "余下成员全部按好感度团内自动组队（4月末公布）", finish);
    c.appendChild(box);
    this.modal(c);
  },

  /* 【2021·两线通用】《最佳拍档》· 单身赛道补配（5月起至期限前，不耗 AP）：
     为未组队成员两两配对（不限同团）；期限月首奇数剔除人气最低者、其余自动配对。
     落地在 Game.setGeSupPairs21。 */
  showB21SinglesPicker() {
    const st = Game.st;
    const picked = [];
    const usedIds = {};
    const dl = Game.bp21Deadline();
    const remaining = () => Game.bp21RemainingSingles(st)
      .map(n => st.members.find(m => m.name === n)).filter(Boolean).filter(m => !usedIds[m.id]);
    const pickOnePair = () => {
      const pool = remaining().sort((a, b) => (b.pop || 0) - (a.pop || 0));
      if (pool.length < 2) { finish(); return; }
      this.showMultiPick({
        title: "《最佳拍档》· 单身赛道补配（已配 " + picked.length + " 组）",
        sub: "为单身赛道成员配对拍档（不限同团）；期限 " + dl + " 月月首收口——人数为单时剔除人气最低者，未配对者自动配对",
        pool: pool, count: 2,
        confirmLabel: "确认这一组 →",
        cardInfo: m => (m.status === "branch" ? m.branchTeam + " · " : m.status === "idft" ? "IDFT · " : m.team + " · ") + "人气" + (m.pop || 0) + " 羁绊" + (m.bond || 0)
          + ((m.bond || 0) >= 70 ? "（✚默契加成候选）" : ""),
        onConfirm: ids => {
          ids.forEach(id => { usedIds[id] = true; });
          const names = ids.map(id => { const m = st.members.find(x => x.id === id); return m ? m.name : null; }).filter(Boolean);
          if (names.length === 2) picked.push(names);
          pickOnePair();
        },
      });
    };
    const finish = () => {
      const r = Game.setGeSupPairs21(picked);
      this.renderGame();
      this.toast(r.text);
    };
    const c = this.card("《最佳拍档》· 单身赛道补配",
      "4月自动组队后仍未配上拍档的成员在此补配（不限同团）。期限前未配对的，节目组将按好感度自动配对；人数为单时剔除人气最低者。");
    const box = this.el("div", "modal-choices ft-group");
    const b = this.el("button", "ft-opt", "");
    b.innerHTML = "<b>「开始补配。」</b><span>链式两两配对，可连续多组</span>";
    b.onclick = () => { this.closeModal(); pickOnePair(); };
    box.appendChild(b);
    const b2 = this.el("button", "ft-opt", "");
    b2.innerHTML = "<b>「交给节目组自动配对。」</b><span>期限月首按好感度自动配对</span>";
    b2.onclick = () => { this.closeModal(); this.toast("已登记：期限月首未配对成员将按好感度自动配对。"); };
    box.appendChild(b2);
    c.appendChild(box);
    this.modal(c);
  },

  /* 【2022·两线通用】《最佳拍档》第二季·总监钦点（4月，不耗 AP）：
     全团可选、两两组队、不可跨团指定；【玩家点将允许重复去年组队（用户口径）】。
     落地在 Game.setGePicked22；余下成员 4 月末由引擎按好感度自动组队（避开去年名单）。 */
  showB22PickPicker() {
    const st = Game.st;
    const pairs = [];
    const usedIds = {};
    const remaining = () => Game.bp21Pool(st).filter(m => !usedIds[m.id]);
    const pickOnePair = () => {
      if (pairs.length >= 5) { finish(); return; }
      const pool = remaining().sort((a, b) => (b.pop || 0) - (a.pop || 0));
      if (pool.length < 2) { finish(); return; }
      this.showMultiPick({
        title: "《最佳拍档》第二季 · 总监钦点（第 " + (pairs.length + 1) + "/5 组）",
        sub: "点将 2 人为一组拍档——不可跨团指定（两人须同团）；玩家点将允许重复去年组队；余下成员自动组队时避开去年名单",
        pool: pool, count: 2,
        confirmLabel: "确认这一组 →",
        alt: { label: "「就点这几组 →」", sub: "不点满 5 组也可提前结束（余下成员走自动组队）", fn: () => finish() },
        cardInfo: m => (m.status === "branch" ? m.branchTeam + " · " : m.status === "idft" ? "IDFT · " : m.team + " · ") + "人气" + (m.pop || 0),
        onConfirm: ids => {
          const ms = ids.map(id => st.members.find(x => x.id === id)).filter(Boolean);
          if (ms.length === 2 && Game.bp21KeyOf(ms[0]) !== Game.bp21KeyOf(ms[1])) {
            this.toast("不可跨团指定：" + ms[0].name + "（" + Game.bp21KeyOf(ms[0]) + "）与 " + ms[1].name + "（" + Game.bp21KeyOf(ms[1]) + "）不同团。");
            pickOnePair(); return;
          }
          ids.forEach(id => { usedIds[id] = true; });
          const names = ms.map(m => m.name);
          if (names.length === 2) pairs.push(names);
          pickOnePair();
        },
      });
    };
    const finish = () => {
      const r = Game.setGePicked22(pairs);
      this.renderGame();
      this.toast(r.text);
    };
    const c = this.card("《最佳拍档》第二季 · 总监钦点",
      "钦点 5 组门面拍档（每组两人须同团；玩家点将允许重复去年组队）；余下成员按好感度自动组队（避开去年名单），4 月末公布，未组队者进入单身赛道。 不钦点则全团走自动组队。");
    const box = this.el("div", "modal-choices ft-group");
    const opt = (label, sub, fn) => {
      const b = this.el("button", "ft-opt", "");
      b.innerHTML = "<b>" + label + "</b><span>" + sub + "</span>";
      b.onclick = () => { this.closeModal(); fn(); };
      box.appendChild(b);
    };
    opt("「开始钦点。」", "链式点将 5 组，每组 2 人（同团限制；允许重复去年组队）", () => pickOnePair());
    opt("「不钦点，全团自动组队。」", "余下成员全部按好感度自动组队（避开去年名单，4月末公布）", finish);
    c.appendChild(box);
    this.modal(c);
  },

  /* 【2022·两线通用】《最佳拍档》第二季·单身赛道补配（5月起至期限前，不耗 AP）：
     为未组队成员两两配对（不限同团；玩家拍板允许重复去年组队）；
     期限月首奇数剔除人气最低者、其余自动配对（避开去年名单）。 */
  showB22SinglesPicker() {
    const st = Game.st;
    const usedIds = {};
    const dl = Game.bp22Deadline();
    const remaining = () => Game.bp22RemainingSingles(st)
      .map(n => st.members.find(m => m.name === n)).filter(Boolean).filter(m => !usedIds[m.id]);
    const pickOnePair = () => {
      const pool = remaining().sort((a, b) => (b.pop || 0) - (a.pop || 0));
      if (pool.length < 2) { finish(); return; }
      this.showMultiPick({
        title: "《最佳拍档》第二季 · 单身赛道补配",
        sub: "为单身赛道成员配对拍档（不限同团；玩家拍板允许重复去年组队）；期限 " + dl + " 月月首收口——人数为单时剔除人气最低者，未配对者自动配对（避开去年名单）",
        pool: pool, count: 2,
        confirmLabel: "确认这一组 →",
        cardInfo: m => (m.status === "branch" ? m.branchTeam + " · " : m.status === "idft" ? "IDFT · " : m.team + " · ") + "人气" + (m.pop || 0) + " 羁绊" + (m.bond || 0)
          + ((m.bond || 0) >= 70 ? "（✚默契加成候选）" : ""),
        onConfirm: ids => {
          ids.forEach(id => { usedIds[id] = true; });
          const names = ids.map(id => { const m = st.members.find(x => x.id === id); return m ? m.name : null; }).filter(Boolean);
          if (names.length === 2) picked.push(names);
          pickOnePair();
        },
      });
    };
    const picked = [];
    const finish = () => {
      const r = Game.setGeSupPairs22(picked);
      this.renderGame();
      this.toast(r.text);
    };
    const c = this.card("《最佳拍档》第二季 · 单身赛道补配",
      "4月自动组队后仍未配上拍档的成员在此补配（不限同团；允许重复去年组队）。期限前未配对的，节目组将按好感度自动配对（避开去年名单）；人数为单时剔除人气最低者。");
    const box = this.el("div", "modal-choices ft-group");
    const b = this.el("button", "ft-opt", "");
    b.innerHTML = "<b>「开始补配。」</b><span>链式两两配对，可连续多组</span>";
    b.onclick = () => { this.closeModal(); pickOnePair(); };
    box.appendChild(b);
    const b2 = this.el("button", "ft-opt", "");
    b2.innerHTML = "<b>「交给节目组自动配对。」</b><span>期限月首按好感度自动配对（避开去年名单）</span>";
    b2.onclick = () => { this.closeModal(); this.toast("已登记：期限月首未配对成员将按好感度自动配对（避开去年名单）。"); };
    box.appendChild(b2);
    c.appendChild(box);
    this.modal(c);
  },

  /* 【2023·两线通用】《最佳拍档》第三季组队窗（镜像 showB22PickPicker，键位换 *23）：
     钦点 5 队 / 单身赛道补配；落地在 Game.setGePicked23 / Game.setGeSupPairs23 */
  showB23PickPicker() {
    const st = Game.st;
    const pairs = [];
    const usedIds = {};
    const remaining = () => Game.bp21Pool(st).filter(m => !usedIds[m.id]);
    const pickOnePair = () => {
      if (pairs.length >= 5) { finish(); return; }
      const pool = remaining().sort((a, b) => (b.pop || 0) - (a.pop || 0));
      if (pool.length < 2) { finish(); return; }
      this.showMultiPick({
        title: "《最佳拍档》第三季 · 总监钦点（第 " + (pairs.length + 1) + "/5 组）",
        sub: "点将 2 人为一组拍档——不可跨团指定（两人须同团）；玩家点将允许重复往届组队；余下成员自动组队时避开第二届名单",
        pool: pool, count: 2,
        confirmLabel: "确认这一组 →",
        alt: { label: "「就点这几组 →」", sub: "不点满 5 组也可提前结束（余下成员走自动组队）", fn: () => finish() },
        cardInfo: m => (m.status === "branch" ? m.branchTeam + " · " : m.status === "idft" ? "IDFT · " : m.team + " · ") + "人气" + (m.pop || 0),
        onConfirm: ids => {
          const ms = ids.map(id => st.members.find(x => x.id === id)).filter(Boolean);
          if (ms.length === 2 && Game.bp21KeyOf(ms[0]) !== Game.bp21KeyOf(ms[1])) {
            this.toast("不可跨团指定：" + ms[0].name + "（" + Game.bp21KeyOf(ms[0]) + "）与 " + ms[1].name + "（" + Game.bp21KeyOf(ms[1]) + "）不同团。");
            pickOnePair(); return;
          }
          ids.forEach(id => { usedIds[id] = true; });
          const names = ms.map(m => m.name);
          if (names.length === 2) pairs.push(names);
          pickOnePair();
        },
      });
    };
    const finish = () => {
      const r = Game.setGePicked23(pairs);
      this.renderGame();
      this.toast(r.text);
    };
    const c = this.card("《最佳拍档》第三季 · 总监钦点",
      "钦点 5 组门面拍档（每组两人须同团；玩家点将允许重复往届组队）；余下成员按好感度自动组队（避开第二届名单），4 月末公布，未组队者进入单身赛道。 不钦点则全团走自动组队。");
    const box = this.el("div", "modal-choices ft-group");
    const opt = (label, sub, fn) => {
      const b = this.el("button", "ft-opt", "");
      b.innerHTML = "<b>" + label + "</b><span>" + sub + "</span>";
      b.onclick = () => { this.closeModal(); fn(); };
      box.appendChild(b);
    };
    opt("「开始钦点。」", "链式点将 5 组，每组 2 人（同团限制；允许重复往届组队）", () => pickOnePair());
    opt("「不钦点，全团自动组队。」", "余下成员全部按好感度自动组队（避开第二届名单，4月末公布）", finish);
    c.appendChild(box);
    this.modal(c);
  },

  /* 【2023·两线通用】《最佳拍档》第三季·单身赛道补配（镜像 showB22SinglesPicker）：
     期限月首奇数剔除人气最低者、其余自动配对（避开第二届名单）。 */
  showB23SinglesPicker() {
    const st = Game.st;
    const usedIds = {};
    const dl = Game.bp23Deadline();
    const remaining = () => Game.bp23RemainingSingles(st)
      .map(n => st.members.find(m => m.name === n)).filter(Boolean).filter(m => !usedIds[m.id]);
    const pickOnePair = () => {
      const pool = remaining().sort((a, b) => (b.pop || 0) - (a.pop || 0));
      if (pool.length < 2) { finish(); return; }
      this.showMultiPick({
        title: "《最佳拍档》第三季 · 单身赛道补配",
        sub: "为单身赛道成员配对拍档（不限同团；玩家拍板允许重复往届组队）；期限 " + dl + " 月月首收口——人数为单时剔除人气最低者，未配对者自动配对（避开第二届名单）",
        pool: pool, count: 2,
        confirmLabel: "确认这一组 →",
        cardInfo: m => (m.status === "branch" ? m.branchTeam + " · " : m.status === "idft" ? "IDFT · " : m.team + " · ") + "人气" + (m.pop || 0) + " 羁绊" + (m.bond || 0)
          + ((m.bond || 0) >= 70 ? "（✚默契加成候选）" : ""),
        onConfirm: ids => {
          ids.forEach(id => { usedIds[id] = true; });
          const names = ids.map(id => { const m = st.members.find(x => x.id === id); return m ? m.name : null; }).filter(Boolean);
          if (names.length === 2) picked.push(names);
          pickOnePair();
        },
      });
    };
    const picked = [];
    const finish = () => {
      const r = Game.setGeSupPairs23(picked);
      this.renderGame();
      this.toast(r.text);
    };
    const c = this.card("《最佳拍档》第三季 · 单身赛道补配",
      "4月自动组队后仍未配上拍档的成员在此补配（不限同团；允许重复往届组队）。期限前未配对的，节目组将按好感度自动配对（避开第二届名单）；人数为单时剔除人气最低者。");
    const box = this.el("div", "modal-choices ft-group");
    const b = this.el("button", "ft-opt", "");
    b.innerHTML = "<b>「开始补配。」</b><span>链式两两配对，可连续多组</span>";
    b.onclick = () => { this.closeModal(); pickOnePair(); };
    box.appendChild(b);
    const b2 = this.el("button", "ft-opt", "");
    b2.innerHTML = "<b>「交给节目组自动配对。」</b><span>期限月首按好感度自动配对（避开第二届名单）</span>";
    b2.onclick = () => { this.closeModal(); this.toast("已登记：期限月首未配对成员将按好感度自动配对（避开第二届名单）。"); };
    box.appendChild(b2);
    c.appendChild(box);
    this.modal(c);
  },

  /* 【2024 主线三】《最佳拍档》第四季组队窗（收官季正赛，镜像 showB23PickPicker，键位换 *24）：
     钦点 5 队 / 单身赛道补配；落地在 Game.setGePicked24 / Game.setGeSupPairs24 */
  showB24PickPicker() {
    const st = Game.st;
    const pairs = [];
    const usedIds = {};
    const remaining = () => Game.bp21Pool(st).filter(m => !usedIds[m.id]);
    const pickOnePair = () => {
      if (pairs.length >= 5) { finish(); return; }
      const pool = remaining().sort((a, b) => (b.pop || 0) - (a.pop || 0));
      if (pool.length < 2) { finish(); return; }
      this.showMultiPick({
        title: "《最佳拍档》第四季 · 总监钦点（第 " + (pairs.length + 1) + "/5 组）",
        sub: "点将 2 人为一组拍档——不可跨团指定（两人须同团）；玩家点将允许重复往届组队；余下成员自动组队时避开第三季名单",
        pool: pool, count: 2,
        confirmLabel: "确认这一组 →",
        alt: { label: "「就点这几组 →」", sub: "不点满 5 组也可提前结束（余下成员走自动组队）", fn: () => finish() },
        cardInfo: m => (m.status === "branch" ? m.branchTeam + " · " : m.status === "idft" ? "IDFT · " : m.team + " · ") + "人气" + (m.pop || 0),
        onConfirm: ids => {
          const ms = ids.map(id => st.members.find(x => x.id === id)).filter(Boolean);
          if (ms.length === 2 && Game.bp21KeyOf(ms[0]) !== Game.bp21KeyOf(ms[1])) {
            this.toast("不可跨团指定：" + ms[0].name + "（" + Game.bp21KeyOf(ms[0]) + "）与 " + ms[1].name + "（" + Game.bp21KeyOf(ms[1]) + "）不同团。");
            pickOnePair(); return;
          }
          ids.forEach(id => { usedIds[id] = true; });
          const names = ms.map(m => m.name);
          if (names.length === 2) pairs.push(names);
          pickOnePair();
        },
      });
    };
    const finish = () => {
      const r = Game.setGePicked24(pairs);
      this.renderGame();
      this.toast(r.text);
    };
    const c = this.card("《最佳拍档》第四季 · 总监钦点",
      "收官季正赛沿用往季赛制——钦点 5 组门面拍档（每组两人须同团；玩家点将允许重复往届组队）；余下成员按好感度自动组队（避开第三季名单），4 月末公布，未组队者进入单身赛道。 不钦点则全团走自动组队。");
    const box = this.el("div", "modal-choices ft-group");
    const opt = (label, sub, fn) => {
      const b = this.el("button", "ft-opt", "");
      b.innerHTML = "<b>" + label + "</b><span>" + sub + "</span>";
      b.onclick = () => { this.closeModal(); fn(); };
      box.appendChild(b);
    };
    opt("「开始钦点。」", "链式点将 5 组，每组 2 人（同团限制；允许重复往届组队）", () => pickOnePair());
    opt("「不钦点，全团自动组队。」", "余下成员全部按好感度自动组队（避开第三季名单，4月末公布）", finish);
    c.appendChild(box);
    this.modal(c);
  },

  /* 【2024 主线三】《最佳拍档》第四季·单身赛道补配（镜像 showB23SinglesPicker）：
     期限月首奇数剔除人气最低者、其余自动配对（避开第三季名单）。 */
  showB24SinglesPicker() {
    const st = Game.st;
    const usedIds = {};
    const dl = Game.bp24Deadline();
    const remaining = () => Game.bp24RemainingSingles(st)
      .map(n => st.members.find(m => m.name === n)).filter(Boolean).filter(m => !usedIds[m.id]);
    const picked = [];
    const pickOnePair = () => {
      const pool = remaining().sort((a, b) => (b.pop || 0) - (a.pop || 0));
      if (pool.length < 2) { finish(); return; }
      this.showMultiPick({
        title: "《最佳拍档》第四季 · 单身赛道补配",
        sub: "为单身赛道成员配对拍档（不限同团；玩家拍板允许重复往届组队）；期限 " + dl + " 月月首收口——人数为单时剔除人气最低者，未配对者自动配对（避开第三季名单）",
        pool: pool, count: 2,
        confirmLabel: "确认这一组 →",
        cardInfo: m => (m.status === "branch" ? m.branchTeam + " · " : m.status === "idft" ? "IDFT · " : m.team + " · ") + "人气" + (m.pop || 0) + " 羁绊" + (m.bond || 0)
          + ((m.bond || 0) >= 70 ? "（✚默契加成候选）" : ""),
        onConfirm: ids => {
          ids.forEach(id => { usedIds[id] = true; });
          const names = ids.map(id => { const m = st.members.find(x => x.id === id); return m ? m.name : null; }).filter(Boolean);
          if (names.length === 2) picked.push(names);
          pickOnePair();
        },
      });
    };
    const finish = () => {
      const r = Game.setGeSupPairs24(picked);
      this.renderGame();
      this.toast(r.text);
    };
    const c = this.card("《最佳拍档》第四季 · 单身赛道补配",
      "4月自动组队后仍未配上拍档的成员在此补配（不限同团；允许重复往届组队）。期限前未配对的，节目组将按好感度自动配对（避开第三季名单）；人数为单时剔除人气最低者。");
    const box = this.el("div", "modal-choices ft-group");
    const b = this.el("button", "ft-opt", "");
    b.innerHTML = "<b>「开始补配。」</b><span>链式两两配对，可连续多组</span>";
    b.onclick = () => { this.closeModal(); pickOnePair(); };
    box.appendChild(b);
    const b2 = this.el("button", "ft-opt", "");
    b2.innerHTML = "<b>「交给节目组自动配对。」</b><span>期限月首按好感度自动配对（避开第三季名单）</span>";
    b2.onclick = () => { this.closeModal(); this.toast("已登记：期限月首未配对成员将按好感度自动配对（避开第三季名单）。"); };
    box.appendChild(b2);
    c.appendChild(box);
    this.modal(c);
  },

  /* 【2023 主线③】恢复旗号小组阁·分队窗（低点击量：默认去向预填，只点需变更的成员）：
     BEJ48 → Team B/E/J（默认 Team B）、CKG48 → Team K/C（默认 Team K）逐团拍板；
     BEJ48 落地后自动接 CKG48 窗；两团全部落地 flags.reorg23Done；落地在 Game.applyReorg23。 */
  showReorg23BejPicker() {
    const st = Game.st;
    if (st.flags.reorg23BEJ48) { this.showReorg23CkgPicker(); return; }
    this.showTeamAssignPicker({
      title: "恢复旗号 · 小组阁（BEJ48）",
      sub: "BEJ48 在册成员分队（Team B / Team E / Team J，默认 Team B——只需点击需变更的成员）；未开业/成员已另有安置时无成员可分队",
      pool: Game.reorg23Pool(st, "BEJ48"),
      teams: [
        { key: "B", label: "Team B", cls: "on-sii" },
        { key: "E", label: "Team E", cls: "on-nii" },
        { key: "J", label: "Team J", cls: "on-hii" },
      ],
      defaultKey: "B",
      cardInfo: m => (m.branchTeam || m.team || "") + " · " + (m.status === "idft" ? "IDFT · " : "") + "人气" + (m.pop || 0),
      confirmLabel: "BEJ48 分队名单敲定 →",
      onConfirm: dst => {
        /* 【2026-XX（用户口径）】分队窗确认 → 队长队副任命窗（现职预填）→ 一并落地 */
        const byTeam = { B: [], E: [], J: [] };
        for (const m of Game.reorg23Pool(st, "BEJ48")) { const t = dst[m.id]; if (byTeam[t]) byTeam[t].push(m); }
        this.showCaptainsAssignPicker({
          title: "恢复旗号 · 小组阁（BEJ48）· 队长队副任命",
          byTeam: byTeam,
          teamLabel: k => "Team " + k,
          confirmLabel: "BEJ48 分队与任命敲定 →",
          onConfirm: (captains, close) => {
            const res = Game.doAction("reorg23", { branch: "BEJ48", assign: dst, captains: captains });
            this.renderGame();
            if (res.tone === "blocked") { this.toast(res.text); return; }   // 校验未过：弹窗保留
            if (close) close();   // 【2026-XX 修复】成功落地关窗（CKG48 为终点窗不关则卡死，BEJ48 同步对齐）
            const openNext = () => this.showReorg23CkgPicker();
            if (res.vn) this.playScene(res.vn, () => { this.renderGame(); if (res.text) this.toast(res.text); openNext(); });
            else { if (res.text) this.toast(res.text); openNext(); }
          },
        });
      },
    });
  },

  showReorg23CkgPicker() {
    const st = Game.st;
    this.showTeamAssignPicker({
      title: "恢复旗号 · 小组阁（CKG48）",
      sub: "CKG48 在册成员分队（Team K / Team C，默认 Team K——只需点击需变更的成员）；未开业/成员已另有安置时无成员可分队",
      pool: Game.reorg23Pool(st, "CKG48"),
      teams: [
        { key: "K", label: "Team K", cls: "on-sii" },
        { key: "C", label: "Team C", cls: "on-nii" },
      ],
      defaultKey: "K",
      cardInfo: m => (m.branchTeam || m.team || "") + " · " + (m.status === "idft" ? "IDFT · " : "") + "人气" + (m.pop || 0),
      confirmLabel: "CKG48 分队名单敲定 →",
      onConfirm: dst => {
        /* 【2026-XX（用户口径）】分队窗确认 → 队长队副任命窗（现职预填）→ 一并落地 */
        const byTeam = { K: [], C: [] };
        for (const m of Game.reorg23Pool(st, "CKG48")) { const t = dst[m.id]; if (byTeam[t]) byTeam[t].push(m); }
        this.showCaptainsAssignPicker({
          title: "恢复旗号 · 小组阁（CKG48）· 队长队副任命",
          byTeam: byTeam,
          teamLabel: k => "Team " + k,
          confirmLabel: "CKG48 分队与任命敲定 →",
          onConfirm: (captains, close) => {
            const res = Game.doAction("reorg23", { branch: "CKG48", assign: dst, captains: captains });
            this.renderGame();
            if (res.tone === "blocked") { this.toast(res.text); return; }   // 校验未过：弹窗保留
            if (close) close();   // 【2026-XX 修复】成功落地关窗——CKG48 为任命终点窗，此前无人关闭，弹窗盖住后续收官 VN/经营界面 → 卡死根因
            const after = () => { if (res.text) this.toast(res.text); };
            if (res.vn) this.playScene(res.vn, () => { this.renderGame(); after(); });
            else after();
          },
        });
      },
    });
  },

  /* 【2023 主线⑤】失格值罚款惩戒·选人窗（低点击量：单选一人一键确认；
     池 = dq≥40 且本年未罚过的在册成员；落地在 Game.applyDqFine）。 */
  showDqFinePicker() {
    const st = Game.st;
    const pool = Game.dqfinePool(st);
    const c = this.card("失格值罚款惩戒（主线五） · 选择成员",
      "开源节流新政：对高失格值成员（≥" + (STORY.DQFINE_MIN || 40) + "）罚款——罚款入库（" + (STORY.DQFINE_BASE || 5) + " 万起步，按失格值档位追加）、该成员失格值-10、羻绊-2、士气-1；一人一年限一次。");
    const grid = this.el("div", "pick-grid");
    const fined = st.flags.fine23List || [];
    for (const m of pool) {
      const fine = (STORY.DQFINE_BASE || 5) + Math.floor((m.dq || 0) / 20) * (STORY.DQFINE_STEP || 2);
      const b = this.el("button", "pick-btn", "");
      b.innerHTML = m.name + '<span class="pb-team">失格值 ' + (m.dq || 0) + " · 罚款 " + fine + " 万</span>";
      b.onclick = () => {
        this.closeModal();
        const res = Game.doAction("dqfine", { memberId: m.id });
        this.renderGame();
        if (res && res.text) this.toast(res.text);
      };
      grid.appendChild(b);
    }
    c.appendChild(grid);
    if (!pool.length) c.appendChild(this.el("p", "modal-text", "当前没有可惩戒的成员（失格值均未达惩戒线，或本年已全部惩戒过）。"));
    const cancel = this.el("button", "btn btn-ghost modal-close", "再考虑一下（不消耗行动）");
    cancel.onclick = () => this.closeModal();
    c.appendChild(cancel);
    this.modal(c);
  },

  /* 【2023 延续】二期生延迟安置窗（gen2Defer23 池，镜像 showGen2Picker；
     落地在 Game.applyGen223）。 */
  showGen223Picker() {
    const st = Game.st;
    const targets = Game.gen2Pool23(st);
    const teams = [
      { key: "renew", label: "说服续约", cls: "" },
      { key: "film",  label: "影视约续约（需演技≥" + Game.ACT_FILM_MIN + "）", cls: "" },
      { key: "grad",  label: "合约期满毕业", cls: "" },
      { key: "staff", label: "转为工作人员", cls: "" },
    ];
    this.showTeamAssignPicker({
      title: "二期生延迟安置 · 逐人拍板",
      sub: "限定团归队后的二期生在此拍板去向——默认全员续约（成功进「丝芭传媒」分类）；只需点击需变更的成员：影视约续约（需演技≥" + Game.ACT_FILM_MIN + "）/ 毕业 / 转岗。",
      pool: targets,
      teams: teams,
      defaultKey: "renew",
      cardInfo: m => "二期生（延迟池） · " + (m.skills ? "演技" + m.skills.ac + " · " : "") + (m.status === "rest" ? "暂休" : m.team),
      confirmLabel: "合约名单敲定 →",
      onConfirm: dst => {
        const res = Game.doAction("gen223", dst);
        this.renderGame();
        this.toast(res.text);
      },
    });
  },

  /* 【2024 总选改革·章程拍板窗（主线四第一步谈话后，必拍板：无取消按钮）】
     三选一落地在 Game.applyGeReform24（decisions.geReform24 幂等卫兵）。 */
  showAct24ReformPick() {
    const c = this.card("总选改革 · 章程拍板",
      "与陶莺谈下来的方案落在了章程修订案上——刀怎么落，你定。三选一：\n\n"
      + "① 改为移籍 IDFT：总选名次最末十位移籍IDFT训练生池，停发工资直到重新升格——新人不豁免；\n"
      + "② 改为移籍 IDFT（新人豁免）：同上，但出道不足一年者留一年成长期；\n"
      + "③ 同意末位淘汰：按《末位淘汰机制》季度评审执行（同 2026 年口径，评审选项不含移籍），总选开榜夜不再另行末位移籍。\n\n"
      + "（三案均含：连霸/累计两届第一可选不升堂转任总团长；第66~49位公布名字不公布票数并兑现人气奖励。）");
    const grid = this.el("div", "modal-choices");
    const mk = (label, hint, kind) => {
      const b = this.el("button", "vn-choice", "");
      b.innerHTML = "<b>" + label + "</b>　<span style=\"font-size:12px;color:var(--text-dim)\">" + hint + "</span>";
      b.onclick = () => {
        this.closeModal();
        const res = Game.applyGeReform24(kind);
        this.renderGame();
        this.toast(res.text);
      };
      grid.appendChild(b);
    };
    mk("① 改为移籍 IDFT（不含新人豁免）", "末位十人全体移籍，新人也不例外", "idftAll");
    mk("② 改为移籍 IDFT（含新人豁免）", "新人留一年成长期，其余末位十人移籍", "idftSpare");
    mk("③ 同意末位淘汰", "季度评审落地（无移籍选项），开榜夜不动名册", "elim");
    c.appendChild(grid);
    this.modal(c);   // 不给关闭按钮——章程必须拍板
  },

  /* 【2024 主线一】董事会组建·推荐窗（多选 N 人，名额 STORY.board24Seats(st)：
     基础 1；兼任任意分团 +1；原创路线 +1；候选池按 gate 过滤在席者）。
     落地在 Game.applyBoard24。低点击量设计：点选即高亮，满名额确认键亮起——一键确认。 */
  showBoard24Picker() {
    const st = Game.st;
    const pool = (STORY.BOARD24_POOL || []).filter(p => !p.gate || p.gate(st));
    const need = STORY.board24Seats ? STORY.board24Seats(st) : 3;
    const picked = {};
    const c = this.card("董事会组建 · 推荐 " + need + " 人",
      "融资到位，公司要有像样的董事会——推荐名额按章程：基础 1 人；兼任任意分团 +1；原创路线 +1。\n"
      + "候选人与入职加成如下，点选 " + need + " 人后确认：\n"
      + pool.map(p => "· " + p.name + "（" + p.role + "）：" + p.d).join("\n"));
    const grid = this.el("div", "pick-grid");
    const confirmBtn = this.el("button", "btn btn-primary modal-close", "推荐名单过会 →（已选 0/" + need + "）");
    confirmBtn.disabled = true;
    const refresh = () => {
      const n = Object.keys(picked).length;
      confirmBtn.textContent = "推荐名单过会 →（已选 " + n + "/" + need + "）";
      confirmBtn.disabled = n !== need;
    };
    for (const p of pool) {
      const b = this.el("button", "pick-btn", "");
      b.innerHTML = p.name + '<span class="pb-team">' + p.role + " · " + p.d + "</span>";
      b.onclick = () => {
        if (picked[p.name]) { delete picked[p.name]; b.classList.remove("on"); }
        else if (Object.keys(picked).length < need) { picked[p.name] = true; b.classList.add("on"); }
        refresh();
      };
      grid.appendChild(b);
    }
    c.appendChild(grid);
    confirmBtn.onclick = () => {
      this.closeModal();
      const res = Game.doAction("board24", { picked: Object.keys(picked) });
      this.renderGame();
      this.toast(res.text);
    };
    c.appendChild(confirmBtn);
    const cancel = this.el("button", "btn btn-ghost modal-close", "再考虑一下（不消耗行动）");
    cancel.onclick = () => this.closeModal();
    c.appendChild(cancel);
    this.modal(c);
  },

  /* 【2024 主线二·用户口径 2026-XX】猎星少女·月度比拼选队窗（单选一队即出战，
     低点击量：每月一场，点队伍按钮直接出战；落地在 Game.hx24RecordRound）。
     候选：本部/分团在册队伍（成员>5 人）；每队展示四项比拼因素与预计得分。 */
  showHx24TeamPicker() {
    const st = Game.st;
    const h = st.hx24 || { rounds: [] };
    const teams = Game.hx24EligibleTeams(st);
    const c = this.card("猎星少女 · 月度比拼（第 " + (h.rounds.length + 1) + "/4 场 · " + st.month + "月）",
      "拍板后连续四个月，每月选一支队伍出战一场（本部/分团均可，成员需大于 5 人）；四场必须用四支不同的队伍。\n"
      + "比拼因素：队伍磨合度、成员人气总和、成员与总监羁绊总和、成员MC值总和。\n"
      + "四场打完，得分最高的出战队伍获胜——首发五人从获胜队伍里点。\n"
      + (h.rounds.length
        ? "已出战：" + h.rounds.map(r => r.month + "月 " + Game.stageTeamLabel(r.team) + " " + r.score + " 分").join("；") + "\n"
        : ""));
    const grid = this.el("div", "pick-grid");
    for (const k of teams) {
      const f = Game.hx24TeamFactors(st, k);
      const roster = Game.stageRoster(st, k);
      const used = h.rounds.some(r => r.team === k);
      const b = this.el("button", "pick-btn", "");
      b.innerHTML = Game.stageTeamLabel(k)
        + '<span class="pb-team">' + roster.length + " 人 · 磨合 " + f.chem + " · 人气 " + f.pop + " · 羁绊 " + f.bond + " · MC " + f.mc + " → 得分 " + f.score + (used ? " · ✔ 已出战（本届不可重复）" : "") + "</span>";
      b.onclick = () => {
        if (used) return;   // 本届已出战：按钮禁用兑底（disabled 同口径）
        this.closeModal();
        const res = Game.doAction("hx24", { team: k });
        this.renderGame();
        this.toast(res.text);
      };
      grid.appendChild(b);
    }
    c.appendChild(grid);
    const cancel = this.el("button", "btn btn-ghost modal-close", "再考虑一下（不消耗行动）");
    cancel.onclick = () => this.closeModal();
    c.appendChild(cancel);
    this.modal(c);
  },

  /* 【2024 主线二】猎星少女·获胜队伍首发点将窗（多选 5 人；showMultiPick 批量选择）。
     候选：获胜队伍在册成员（active/branch，非殿堂），成员保留原队仅备注登记。 */
  showHx24Picker() {
    const st = Game.st;
    const win = st.hx24 && st.hx24.winner;
    /* 获胜队伍键为站位键（建制分团为复合键）：候选按 stageTeamOf 匹配（teamKeyOf 永不返回复合键） */
    const pool = st.members
      .filter(m => (m.status === "active" || m.status === "branch") && !m.hall && Game.stageTeamOf(m) === win)
      .sort((a, b) => (b.pop || 0) - (a.pop || 0));
    this.showMultiPick({
      title: "猎星少女 · 从获胜队伍（" + win + "）点将 " + (STORY.HX24_SEATS || 5) + " 人首发",
      sub: "四场比拼收官，获胜队伍：「" + win + "」——首发成员保留原队（备注登记），成团后每月收入+" + (STORY.HX24_INCOME || 6) + " 万",
      pool: pool, count: STORY.HX24_SEATS || 5,
      confirmLabel: "成团首播 →",
      cardInfo: m => (m.status === "branch" ? (m.branchTeam || "") + " · " : m.team + " · ") + "人气" + (m.pop || 0) + " 羁绊" + (m.bond || 0),
      onConfirm: ids => {
        const res = Game.doAction("hx24", { memberIds: ids });
        this.renderGame();
        this.toast(res.text);
      },
    });
  },

  /* 【2022 主线⑤·仅 classic】成员守则培训·选队窗（低点击量：单选一队一键确认）：
     每队（含分团）至少一次；落地在 Game.applyRule22（同 dqTrain 口径 + 主线登记）。 */
  showRule22Picker() {
    const st = Game.st;
    const done = st.flags.rule22Teams || {};
    const keys = [...new Set(st.members
      .filter(m => (m.status === "active" || m.status === "branch") && !m.hall)
      .map(m => Game.teamKeyOf(m)).filter(Boolean))].sort();
    const c = this.card("成员守则培训（主线⑤） · 选择队伍",
      "守则宣讲、案例警示、随堂测验——把规矩重新刻进心里。\n（耗资 " + (STORY.RULE22_COST || 15) + " 万：全队失格值 -20 · 士气 +1；每队含分团至少一次）");
    const grid = this.el("div", "pick-grid");
    for (const k of keys) {
      const roster = Game.teamRoster(st, k).filter(m => !m.hall);
      const b = this.el("button", "pick-btn", "");
      const label = k === "PREP" ? "预备生" : (k.length <= 3 ? "Team " + k : k);
      b.innerHTML = label + '<span class="pb-team">' + roster.length + " 人 · " + (done[k] ? "✔ 今年已培训" : "待培训") + "</span>";
      if (done[k]) b.disabled = true;
      b.onclick = () => {
        this.closeModal();
        const res = Game.doAction("rule22", { team: k });
        this.renderGame();
        if (res && res.text) this.toast(res.text);
      };
      grid.appendChild(b);
    }
    c.appendChild(grid);
    const cancel = this.el("button", "btn btn-ghost modal-close", "再考虑一下（不消耗行动）");
    cancel.onclick = () => this.closeModal();
    c.appendChild(cancel);
    this.modal(c);
  },

  /* 【2021·方案一】《最佳拍档》总选组队窗：链式二人组队——
     每次点将 2 人为一组，可连续组多组；「组队完毕」落地在 Game.setGePairs21（未组队者个人参赛）。 */
  showGePairs21Picker() {
    const st = Game.st;
    const pairs = [];
    const usedIds = {};
    const remaining = () => st.members.filter(m => (m.status === "active" || m.status === "idft") && !m.hall && !usedIds[m.id]);
    const pickOnePair = () => {
      const pool = remaining().sort((a, b) => (b.pop || 0) - (a.pop || 0));
      if (pool.length < 2) { finish(); return; }
      this.showMultiPick({
        title: "《最佳拍档》· 组队（第 " + (pairs.length + 1) + " 组）",
        sub: "点将 2 人为一组搭档（总选人气为两人之和；组内双方羁绊均≥70 时开榜额外加成）",
        pool: pool, count: 2,
        confirmLabel: "确认这一组 →",
        cardInfo: m => (m.status === "idft" ? "IDFT · " : m.team + " · ") + "人气" + (m.pop || 0) + " 羁绊" + (m.bond || 0)
          + ((m.bond || 0) >= 70 ? "（✚默契加成候选）" : ""),
        onConfirm: ids => {
          ids.forEach(id => { usedIds[id] = true; });
          const names = ids.map(id => { const m = st.members.find(x => x.id === id); return m ? m.name : null; }).filter(Boolean);
          if (names.length === 2) pairs.push(names);
          pickOnePair();
        },
      });
    };
    const finish = () => {
      const res = Game.setGePairs21(pairs);
      this.renderGame();
      this.toast(res.text);
    };
    /* 先给一次选择：组队或全员个人参赛 */
    const c = this.card("《最佳拍档》· 总选组队",
      "组队制总选：两人一组参赛，总选人气为两人之和；组内双方羁绊均≥70 时额外加成。不组队的成员以个人身份参赛。");
    const box = this.el("div", "modal-choices ft-group");
    const opt = (label, sub, fn) => {
      const b = this.el("button", "ft-opt", "");
      b.innerHTML = "<b>" + label + "</b><span>" + sub + "</span>";
      b.onclick = () => { this.closeModal(); fn(); };
      box.appendChild(b);
    };
    opt("「开始组队。」", "链式二人组队，可连续组多组", () => pickOnePair());
    opt("「今年全员个人参赛。」", "不组队：沿用个人人气开榜", finish);
    c.appendChild(box);
    this.modal(c);
  },

  showAW9Picker(onDone) {
    const st = Game.st;
    const pool = st.members.filter(m => (m.status === "active" || m.status === "branch") && !m.hall
      && (m.note || "").indexOf("浪彩少女AW9") < 0)
      .sort((a, b) => (b.pop || 0) - (a.pop || 0));
    this.showMultiPick({
      title: "浪彩少女AW9 · 预备役点将九人",
      sub: "电商直播间与云公演串场轮班（本部+分团在册成员皆可选，非殿堂、未属 AW9）",
      pool: pool, count: 9,
      confirmLabel: "官宣成团 →",
      cardInfo: m => (m.status === "branch" ? m.branchTeam + " · " : m.team + " · ") + "人气" + (m.pop || 0),
      onConfirm: ids => {
        const res = Game.setAW9Reserve(ids);
        this.renderGame();
        this.toast(res.text);
        if (onDone) onDone();
      },
    });
  },

  /* 【2020·11月】《燃野少年的天空》选角点将窗：配角名额 1~2 人（含影视部 HALL 成员）；
     落地在 engine.applyRanye20（count=2 争取配角 / 1 龙套历练）。 */
  showRanyePicker(count, onDone) {
    const st = Game.st;
    const pool = st.members.filter(m => m.status === "active" || m.status === "branch")
      .sort((a, b) => (b.pop || 0) - (a.pop || 0));
    this.showMultiPick({
      title: "《燃野少年的天空》· 选角点将" + count + "人",
      sub: (count >= 2 ? "争取到的两个配角名额" : "一个配角名额 + 若干不露脸的群像龙套") + "——全团在册成员（含分团、影视部）皆可选",
      pool: pool, count: count,
      confirmLabel: "参演名单敲定 →",
      cardInfo: m => (m.status === "branch" ? m.branchTeam + " · " : (m.hall ? "影视部 · " : m.team + " · ")) + "人气" + (m.pop || 0) + (m.pwr != null ? " 实力" + m.pwr : ""),
      onConfirm: ids => {
        const res = Game.applyRanye20(count, ids);
        this.renderGame();
        this.toast(res.text);
        if (onDone) onDone();
      },
    });
  },

  /* TEB48 成员安置窗（2020 主线④·复刻线）：上调本部各队或返回日本；落地在 engine.applyTeb20 */
  showTeb20Picker() {
    const st = Game.st;
    const targets = st.members.filter(m => m.status === "branch" && m.branchTeam === "TEB48");
    const teams = [
      { key: "SII", label: "上调 Team SII", cls: "on-sii" },
      { key: "NII", label: "上调 Team NII", cls: "on-nii" },
      { key: "HII", label: "上调 Team HII", cls: "on-hii" },
      { key: "X",   label: "上调 Team X",   cls: "on-x" },
    ];
    if (Game.keptXiiInRoster(st)) teams.push({ key: "XII", label: "上调 Team XII", cls: "on-xii" });   // XII 保留时视同正常本部队伍
    teams.push({ key: "japan", label: "离团 · 返回日本", cls: "" });
    this.showTeamAssignPicker({
      title: "TEB48 交还 · 安置名单",
      sub: "和平分手前，为每位台北成员安排去向（默认全员预填「返回日本」，只需点击需上调本部的成员——低点击量口径）",
      pool: targets,
      teams: teams,
      defaultKey: "japan",
      confirmLabel: "安置名单敲定 →",
      onConfirm: dst => {
        const res = Game.applyTeb20(dst);
        this.renderGame();
        if (res.vn) this.playScene(res.vn, () => this.toast(res.text));
        else this.toast(res.text);
      },
    });
  },

  /* 一期生合约窗（2020 主线⑤）：逐人续约/影视约/毕业/转工作人员（默认预填续约，
     低点击量规范：只点需变更的成员）；影视约需演技达标（ACT_FILM_MIN，引擎校验）；
     赵嘉敏不进安置（各路线均排除，用户口径）；落地在 engine.applyGen1 */
  showGen1Picker() {
    const st = Game.st;
    const targets = st.members.filter(m => m.gen === "一期生" && (m.status === "active" || m.status === "rest")
      && m.name !== "赵嘉敏");
    const teams = [
      { key: "renew", label: "说服续约", cls: "" },
      { key: "film",  label: "影视约续约（需演技≥" + Game.ACT_FILM_MIN + "）", cls: "" },
      { key: "grad",  label: "合约期满毕业", cls: "" },
      { key: "staff", label: "转为工作人员", cls: "" },
    ];
    this.showTeamAssignPicker({
      title: "一期生合约 · 逐人拍板",
      sub: "一期生合约年内到期——默认全员续约（成功进「丝芭传媒」分类）；只需点击需变更的成员：影视约续约（需演技≥" + Game.ACT_FILM_MIN + "，基础概率+5%，成功转入影视部）/ 毕业 / 转岗。",
      pool: targets,
      teams: teams,
      defaultKey: "renew",
      cardInfo: m => (m.skills ? "演技" + m.skills.ac + " · " : "") + (m.status === "rest" ? "暂休" : m.team),
      confirmLabel: "合约名单敲定 →",
      onConfirm: dst => {
        const res = Game.applyGen1(dst);
        this.renderGame();
        this.toast(res.text);
      },
    });
  },

  /* 【2021】二期生 & 赵嘉敏（学业线）合约安置窗（同一期生口径）：逐人续约/影视约/毕业/转工作人员
     （默认预填续约，低点击量规范）；影视约需演技达标（引擎校验）；落地在 engine.applyGen221 */
  showGen2Picker(onDone) {
    const st = Game.st;
    const targets = Game.gen2Pool21(st);
    const teams = [
      { key: "renew", label: "说服续约", cls: "" },
      { key: "film",  label: "影视约续约（需演技≥" + Game.ACT_FILM_MIN + "）", cls: "" },
      { key: "grad",  label: "合约期满毕业", cls: "" },
      { key: "staff", label: "转为工作人员", cls: "" },
    ];
    this.showTeamAssignPicker({
      title: "二期生长约 · 逐人拍板" + (targets.some(m => m.name === "赵嘉敏") ? "（含赵嘉敏·学业线）" : ""),
      sub: "从二期生开始签的都是长约，大多数人已经达到标准——默认全员续约（成功进「丝芭传媒」分类）；只需点击需变更的成员：影视约续约（需演技≥" + Game.ACT_FILM_MIN + "，基础概率+5%，成功转入影视部）/ 毕业 / 转岗。",
      pool: targets,
      teams: teams,
      defaultKey: "renew",
      cardInfo: m => (m.name === "赵嘉敏" ? "学业线 · " : "二期生 · ") + (m.skills ? "演技" + m.skills.ac + " · " : "") + (m.status === "rest" ? "暂休" : m.team),
      confirmLabel: "合约名单敲定 →",
      onConfirm: dst => {
        const res = Game.applyGen221(dst);
        this.renderGame();
        this.toast(res.text);
        if (onDone) onDone();
      },
    });
  },

  /* 【2024】三期生安置窗（同一期二期生口径）：逐人续约/影视约/毕业/转工作人员
     （默认预填续约，低点击量规范）；池含分团在籍/暂休/IDFT（gen3Pool24，殿堂除外）；
     影视约需演技达标（引擎校验）；落地在 engine.applyGen324 */
  showGen324Picker(onDone) {
    const st = Game.st;
    const targets = Game.gen3Pool24(st);
    const teams = [
      { key: "renew", label: "说服续约", cls: "" },
      { key: "film",  label: "影视约续约（需演技≥" + Game.ACT_FILM_MIN + "）", cls: "" },
      { key: "grad",  label: "合约期满毕业", cls: "" },
      { key: "staff", label: "转为工作人员", cls: "" },
    ];
    this.showTeamAssignPicker({
      title: "三期生长约 · 逐人拍板",
      sub: "从二期生开始签的都是长约，三期生这批培养也已经到位——默认全员续约（成功进「丝芭传媒」分类）；只需点击需变更的成员：影视约续约（需演技≥" + Game.ACT_FILM_MIN + "，基础概率+5%，成功转入影视部）/ 毕业 / 转岗。",
      pool: targets,
      teams: teams,
      defaultKey: "renew",
      cardInfo: m => "三期生 · " + (m.status === "branch" ? (m.branchTeam || m.team) + " · " : m.status === "idft" ? "IDFT · " : m.status === "rest" ? "暂休 · " : "") + (m.skills ? "演技" + m.skills.ac + " · " : "") + m.team,
      confirmLabel: "合约名单敲定 →",
      onConfirm: dst => {
        const res = Game.applyGen324(dst);   // 同二期生安置口径：拍板不耗行动点
        this.renderGame();
        this.toast(res.text);
        if (onDone) onDone();
      },
    });
  },

  /* 【2024】三人合约安置窗（姜杉/刘姝贤/袁一琦，同三期生安置同月同口径）：
     逐人续约/影视约/毕业/转工作人员（默认预填续约，低点击量规范）；
     池含分团在籍/暂休/IDFT（trio24Pool，殿堂除外）；影视约需演技达标（引擎校验）；
     落地在 engine.applyTrio24 */
  showTrio24Picker(onDone) {
    const st = Game.st;
    const targets = Game.trio24Pool(st);
    const teams = [
      { key: "renew", label: "说服续约", cls: "" },
      { key: "film",  label: "影视约续约（需演技≥" + Game.ACT_FILM_MIN + "）", cls: "" },
      { key: "grad",  label: "合约期满毕业", cls: "" },
      { key: "staff", label: "转为工作人员", cls: "" },
    ];
    this.showTeamAssignPicker({
      title: "三人合约安置 · 逐人拍板",
      sub: "刘姝贤年满三十合约到期，姜杉、袁一琦培养到位——在籍的全部参与（含分团在籍）；默认全员续约（成功进「丝芭传媒」分类）；只需点击需变更的成员：影视约续约（需演技≥" + Game.ACT_FILM_MIN + "，基础概率+5%，成功转入影视部）/ 毕业 / 转岗。",
      pool: targets,
      teams: teams,
      defaultKey: "renew",
      cardInfo: m => "合约将满 · " + (m.status === "branch" ? (m.branchTeam || m.team) + " · " : m.status === "idft" ? "IDFT · " : m.status === "rest" ? "暂休 · " : "") + (m.skills ? "演技" + m.skills.ac + " · " : "") + m.team,
      confirmLabel: "合约名单敲定 →",
      onConfirm: dst => {
        const res = Game.applyTrio24(dst);   // 同三期生安置口径：拍板不耗行动点
        this.renderGame();
        this.toast(res.text);
        if (onDone) onDone();
      },
    });
  },

  /* 【2024】毕业安置四人窗（同三期生口径）：全员入窗可拍板
     （用户口径 2026-12-21 删除兼任门槛——分团在籍同样逐人拍板，不再默认荣誉毕业）；
     默认预填续约，低点击量规范；影视约需演技达标（引擎校验）；落地在 engine.applyGrad24 */
  showGrad24Picker(onDone) {
    const st = Game.st;
    const targets = Game.grad24Pool(st);
    const teams = [
      { key: "renew", label: "说服续约", cls: "" },
      { key: "film",  label: "影视约续约（需演技≥" + Game.ACT_FILM_MIN + "）", cls: "" },
      { key: "grad",  label: "合约期满毕业", cls: "" },
      { key: "staff", label: "转为工作人员", cls: "" },
    ];
    this.showTeamAssignPicker({
      title: "毕业安置 · 逐人拍板",
      sub: "农燕萍、刘倩倩年满三十合约到期，陈楠茜、陈珂接近三十培养到位——默认全员续约（成功进「丝芭传媒」分类）；只需点击需变更的成员：影视约续约（需演技≥" + Game.ACT_FILM_MIN + "，基础概率+5%，成功转入影视部）/ 毕业 / 转岗。",
      pool: targets,
      teams: teams,
      defaultKey: "renew",
      cardInfo: m => "合约将满 · " + (m.status === "branch" ? (m.branchTeam || m.team) + " · " : m.status === "idft" ? "IDFT · " : m.status === "rest" ? "暂休 · " : "") + (m.skills ? "演技" + m.skills.ac + " · " : "") + m.team,
      confirmLabel: "合约名单敲定 →",
      onConfirm: dst => {
        const res = Game.applyGrad24(dst);   // 同三期生安置口径：拍板不耗行动点
        this.renderGame();
        this.toast(res.text);
        if (onDone) onDone();
      },
    });
  },

  /* 【2025·4月】毕业安置八人逐人拍板窗（同 grad24 口径：全员可拍板——
     用户口径 2026-12-21 删除兼任门槛）——落地在 engine.applyGrad25（拍板不耗行动点） */
  showGrad25Picker(onDone) {
    const st = Game.st;
    const targets = Game.grad25Pool(st);
    const teams = [
      { key: "renew", label: "说服续约", cls: "" },
      { key: "film",  label: "影视约续约（需演技≥" + Game.ACT_FILM_MIN + "）", cls: "" },
      { key: "grad",  label: "合约期满毕业", cls: "" },
      { key: "staff", label: "转为工作人员", cls: "" },
    ];
    this.showTeamAssignPicker({
      title: "毕业安置 · 逐人拍板",
      sub: "段艺璇、曾艾佳、刘力菲、卢静、张笑盈、沈小爱年满三十合约到期，唐莉佳、张幼柠培养到位——默认全员续约（成功进「丝芭传媒」分类）；只需点击需变更的成员：影视约续约（需演技≥" + Game.ACT_FILM_MIN + "，基础概率+5%，成功转入影视部）/ 毕业 / 转岗。",
      pool: targets,
      teams: teams,
      defaultKey: "renew",
      cardInfo: m => "合约将满 · " + (m.status === "branch" ? (m.branchTeam || m.team) + " · " : m.status === "idft" ? "IDFT · " : m.status === "rest" ? "暂休 · " : "") + (m.skills ? "演技" + m.skills.ac + " · " : "") + m.team,
      confirmLabel: "合约名单敲定 →",
      onConfirm: dst => {
        const res = Game.applyGrad25(dst);   // 同 grad24 口径：拍板不耗行动点
        this.renderGame();
        this.toast(res.text);
        if (onDone) onDone();
      },
    });
  },

  /* 【全线通用·30岁毕业安置（用户口径 2026-12-18）】年满三十仍在籍成员逐人拍板窗
     （同 grad24 口径：默认全员续约低点击；用户口径 2026-12-21 删除兼任门槛全员可拍板）——
     落地在 engine.applyGrad30（拍板不耗行动点） */
  showGrad30Picker(onDone) {
    const st = Game.st;
    const targets = Game.g30Pool(st);
    const teams = [
      { key: "renew", label: "说服续约", cls: "" },
      { key: "film",  label: "影视约续约（需演技≥" + Game.ACT_FILM_MIN + "）", cls: "" },
      { key: "grad",  label: "合约期满毕业", cls: "" },
      { key: "staff", label: "转为工作人员", cls: "" },
    ];
    this.showTeamAssignPicker({
      title: "毕业安置（年满三十） · 逐人拍板",
      sub: "以下成员已年满三十、仍在籍——按公司章程开启毕业安置：默认全员续约（成功进「丝芭传媒」分类）；只需点击需变更的成员：影视约续约（需演技≥" + Game.ACT_FILM_MIN + "，基础概率+5%，成功转入影视部）/ 毕业 / 转岗。",
      pool: targets,
      teams: teams,
      defaultKey: "renew",
      cardInfo: m => "年满三十 · " + Game.ageLabel(st, m) + " · " + (m.status === "branch" ? (m.branchTeam || m.team) + " · " : m.status === "idft" ? "IDFT · " : m.status === "rest" ? "暂休 · " : "") + (m.skills ? "演技" + m.skills.ac + " · " : "") + m.team,
      confirmLabel: "合约名单敲定 →",
      onConfirm: dst => {
        const res = Game.applyGrad30(dst);   // 同 grad24 口径：拍板不耗行动点
        this.renderGame();
        this.toast(res.text);
        if (onDone) onDone();
      },
    });
  },

  /* 【2025 主线一】影视部停用·成员安置窗（保留合约/体面分开，默认预填保留，低点击量）：
     池 = m.film 在册签约艺人（含分团/暂休）；保留成功率按出身与参演经历（引擎校验）；
     落地在 engine.applyFilm25 */
  showFilm25Picker(onDone) {
    const st = Game.st;
    const targets = Game.film25Pool(st);
    const acted = Game.filmActorsSet(st);
    const teams = [
      { key: "keep", label: "保留合约", cls: "" },
      { key: "part", label: "体面分开", cls: "" },
    ];
    this.showTeamAssignPicker({
      title: "影视部停用 · 成员安置",
      sub: "影视部暂时停用——在册签约艺人逐人拍板去留。默认全员预填「保留合约」，只需点击需体面分开的成员；保留需谈：偶像出身 75%（参演过项目 100%）、非偶像出身 50%（参演过项目 75%），谈不拢一律按体面分手办。",
      pool: targets,
      teams: teams,
      defaultKey: "keep",
      cardInfo: m => ((m.gen || "").indexOf("期生") >= 0 ? "偶像出身" : "非偶像出身") + (acted[m.name] ? " · 参演过项目" : "") + " · " + m.team,
      confirmLabel: "安置名册敲定 →",
      onConfirm: dst => {
        const res = Game.applyFilm25(dst);   // 拍板不耗行动点
        this.renderGame();
        this.toast(res.text);
        if (onDone) onDone();   // 事件链承载时（pickMode film25pick）拍板完继续事件收尾
      },
    });
  },

  /* 【2025 主线三】香港考察报告拍板窗（必拍板：recommend 推荐立项 / hold 暂缓储备）；
     落地在 Game.applyHk25Report（decisions.hk25Report 海外线钩子标记） */
  showHk25ReportPick() {
    const c = this.card("香港考察 · 报告拍板",
      "赴港考察一周归来：场地、成本、旗号、招募，四笔账都摆在报告里。结论怎么写，你定——两选一：\n\n"
      + "① 推荐立项：条件基本具备，写入董事会规划（海外计划的下一站进入日程）；\n"
      + "② 暂缓储备：方向可行，成本与旗号仍需掂量（留作远期储备）。");
    const box = this.el("div", "modal-choices ft-group");
    const opt = (label, sub, fn) => {
      const b = this.el("button", "ft-opt", "");
      b.innerHTML = "<b>" + label + "</b><span>" + sub + "</span>";
      b.onclick = () => { this.closeModal(); fn(); };
      box.appendChild(b);
    };
    opt("「推荐立项。」", "条件基本具备——海外计划的下一站进入董事会日程", () => { const r = Game.applyHk25Report("recommend"); this.renderGame(); this.toast(r.text); });
    opt("「暂缓储备。」", "方向可行，成本与旗号仍需掂量——留作远期储备", () => { const r = Game.applyHk25Report("hold"); this.renderGame(); this.toast(r.text); });
    c.appendChild(box);
    this.modal(c);
  },

  /* 【2026 主线四】提拔CGT48有用之人·批次窗（撤编留旗路线，低点击量：
     批次点将提拔成员 →【用户口径】当 CGT48 留籍人数（在册-已点）≤16 人时自动停止
     点选、弹出本批去向分配（默认「落位 IDFT」，只需点需提拔的成员；也可「本批到此为止」
     提前进入）；落地在 engine.applyCgtPromote26（CGT48 最终留至多 16 人，
     未提拔又不在 16 人中→IDFT）。 */
  showCgtPromote26Picker() {
    const st = Game.st;
    const cgtM = Game.cgt48Remain(st);
    const remain = cgtM.length;
    const picked = [];
    const usedIds = {};
    const pickStep = () => {
      const pool = cgtM.filter(m => !usedIds[m.id]);
      if (pool.length === 0) { assignStep(); return; }
      this.showMultiPick({
        title: "提拔CGT48有用之人 · 第 " + ((st.cgt.promoteBatches || 0) + 1) + " 批点将",
        sub: "点选本批提拔成员——当 CGT48 留籍人数 ≤16 人时自动停止点选并进入去向分配；也可提前点「本批到此为止」。未点选的成员留在 CGT48（最终 16 人候选）。CGT48 当前留旗 " + remain + "/16，留籍 " + (remain - picked.length) + " 人",
        pool: pool,
        confirmLabel: "本批点将完成 →",
        alt: { label: "「本批到此为止 →」", sub: "进入本批成员的去向分配", fn: () => assignStep() },
        cardInfo: m => (m.gen || "") + " · 人气" + (m.pop || 0),
        onConfirm: ids => {
          ids.forEach(id => { usedIds[id] = true; const m = st.members.find(x => x.id === id); if (m) picked.push(m); });
          /* 【用户口径】点选后 CGT48 留籍人数（在册-已点选）≤16 → 停止点选，弹去向分配 */
          if (cgtM.length - picked.length <= 16) { assignStep(); return; }
          pickStep();
        },
      });
    };
    const assignStep = () => {
      if (picked.length === 0) { this.toast("本批未点将——CGT48 名册不变。"); return; }
      const dst = {};
      this.showTeamAssignPicker({
        title: "提拔CGT48有用之人 · 去向分配（" + picked.length + " 人）",
        sub: "默认全员「落位 IDFT」（未提拔又不在最终 16 人中的落位 IDFT，停薪至重新升格）；只需点击需提拔的成员：本部预备生／GNZ48／BEJ48／CKG48 预备生（可移动到分团或本部）。未点选的成员留在 CGT48（最终 16 人候选，至多 16 人）。",
        pool: picked,
        teams: [
          { key: "prep", label: "提拔为本部预备生", cls: "" },
          { key: "gnz",  label: "提拔为 GNZ48 预备生", cls: "" },
          { key: "bej",  label: "提拔为 BEJ48 预备生", cls: "" },
          { key: "ckg",  label: "提拔为 CKG48 预备生", cls: "" },
          { key: "idft", label: "落位 IDFT（默认）", cls: "" },
        ],
        defaultKey: "idft",
        cardInfo: m => (m.gen || "") + " · 人气" + (m.pop || 0),
        confirmLabel: "本批提拔敲定 →",
        onConfirm: dst2 => {
          picked.forEach(m => { dst[m.id] = dst2[m.id] || "idft"; });
          const r = Game.applyCgtPromote26(dst);
          this.renderGame();
          this.toast(r.text);
        },
      });
    };
    pickStep();
  },

  /* 【2025 主线二·阶段1】ai 分身上线拍板窗；落地在 Game.applyPf25S1 */
  showPf25S1() {
    const c = this.card("塞纳河48 · 阶段1",
      "邓森林：运用 AIGC 生成的 ai 分身已经测试成熟，可以随新粉丝互动平台上线——在偶像不在线的时段，代替偶像回答部分粉丝的提问。\n\n这个功能，要不要上线？");
    const box = this.el("div", "modal-choices ft-group");
    const opt = (label, sub, fn) => {
      const b = this.el("button", "ft-opt", "");
      b.innerHTML = "<b>" + label + "</b><span>" + sub + "</span>";
      b.onclick = () => { this.closeModal(); fn(); };
      box.appendChild(b);
    };
    opt("「上线。」", "热度+4；此后每月收入+" + (STORY.PF25_AI_INCOME || 2) + " 万", () => { const r = Game.applyPf25S1("go"); this.renderGame(); this.toast(r.text); });
    opt("「暂不上线。」", "粉丝要的是真人——功能封存", () => { const r = Game.applyPf25S1("no"); this.renderGame(); this.toast(r.text); });
    c.appendChild(box);
    this.modal(c);
  },

  /* 【2025 主线二·阶段2】网络小总选拍板窗（月度事件与主线共用入口）；落地在 Game.setPf25Net */
  showPf25S2() {
    const c = this.card("塞纳河48 · 阶段2：网络小总选",
      "邓森林：星梦剧院还没建起来的时候，咱们搞过网络投票总选。现在元宇宙和 AIGC 都提上日程了——正式总选之前，可以先办一场网络小总选，增加收入。\n\n但网络总选的评判标准和常规总选不太一样：影响因素只包含人气、MC。小总选 TOP16 的成员，可以在正式总选获得加成。\n\n小总选成绩在总选前一月（7月）开榜。办不办？");
    const box = this.el("div", "modal-choices ft-group");
    const opt = (label, sub, fn) => {
      const b = this.el("button", "ft-opt", "");
      b.innerHTML = "<b>" + label + "</b><span>" + sub + "</span>";
      b.onclick = () => { this.closeModal(); fn(); };
      box.appendChild(b);
    };
    opt("「同意——小总选提上日程。」", "7月开榜；TOP16 总选加成；一次性收入+" + (STORY.PF25_NET_INCOME || 60) + " 万", () => { const r = Game.setPf25Net("go"); this.renderGame(); this.toast(r.text); });
    opt("「拒绝。」", "总选的仪式感不拆分", () => { const r = Game.setPf25Net("no"); this.renderGame(); this.toast(r.text); });
    c.appendChild(box);
    this.modal(c);
  },

  /* 【2025 主线二·阶段3】虚拟公演/猎星少女扩容/嘉宾买断/替补轮替拍板窗：
     同意 → 买断名单（可选/可全选/可空）→ 钦定 5 人替补轮替 → applyPf25S3；
     拒绝 → applyPf25S3({choice:"no"}）。三阶段同意≥1 项才算主线完成。 */
  showPf25S3() {
    const st = Game.st;
    const buyPool = Game.pf25BuyPool(st);
    const c = this.card("塞纳河48 · 阶段3：虚拟公演与回归",
      "新平台除了常规直播和公演直播，还要加上虚拟公演和虚拟直播；猎星少女同步扩容。\n\n十周年演唱会上，有嘉宾以虚拟形象出演——可以买断她们的虚拟形象（百分之百同意，每人 " + (STORY.PF25_BUY || 30) + " 万），让她们以新的姿态重新签约：回归在籍，不参加总选。"
      + (buyPool.length ? "\n\n可买断嘉宾：" + buyPool.map(m => m.name).join("、") : "\n\n（十周年未邀请离团嘉宾——本轮无可买断名单，仅上线虚拟公演与扩容。）")
      + "\n\n另外，需要你钦定 5 人作为替补轮替。");
    const box = this.el("div", "modal-choices ft-group");
    const opt = (label, sub, fn) => {
      const b = this.el("button", "ft-opt", "");
      b.innerHTML = "<b>" + label + "</b><span>" + sub + "</span>";
      b.onclick = () => { this.closeModal(); fn(); };
      box.appendChild(b);
    };
    opt("「同意。」", "虚拟公演上线＋猎星少女扩容＋嘉宾买断（可选）＋钦定替补 5 人", () => {
      const buys = [];
      const buyStep = () => {
        if (buyPool.length === 0) { subStep(); return; }
        this.showMultiPick({
          title: "塞纳河48 · 买断虚拟形象嘉宾",
          sub: "十周年邀请过的离团嘉宾均可选（百分百同意，每人 " + (STORY.PF25_BUY || 30) + " 万；回归在籍、不参加总选）——可全选、可部分、可不选",
          pool: buyPool,
          confirmLabel: "买断名单敲定 →",
          alt: { label: "「本轮不买断 →」", sub: "直接进入替补轮替钦定", fn: () => subStep() },
          cardInfo: m => (m.gen || "") + " · 人气" + (m.pop || 0),
          onConfirm: ids => { ids.forEach(id => { const m = st.members.find(x => x.id === id); if (m) buys.push(m.name); }); subStep(); },
        });
      };
      const subStep = () => {
        /* 【2026-12-03 修 BUG】排除浪彩少女 AW9 正式成员（decisions.unitsAW9）——
           已是正选阵容，不能钦定为替补（刘倩倩等此前混入点将池导致点将失效） */
        const aw9Formal = st.decisions.unitsAW9 || [];
        const elig = st.members.filter(m => (m.status === "active" || m.status === "branch") && !m.hall && !m.vf
          && aw9Formal.indexOf(m.name) < 0);
        this.showMultiPick({
          title: "塞纳河48 · 钦定替补轮替（5 人）",
          sub: "钦定 5 人作为虚拟公演/直播的替补轮替阵容（在册可轮替成员；浪彩少女 AW9 正式成员为正选阵容，不在候选）",
          pool: elig, count: 5,
          confirmLabel: "替补名单敲定 →",
          cardInfo: m => (m.status === "branch" ? m.branchTeam + " · " : m.team + " · ") + "人气" + (m.pop || 0),
          onConfirm: ids => {
            const r = Game.applyPf25S3({ choice: "go", buys: buys, subs: ids });
            this.renderGame();
            this.toast(r.text);
          },
        });
      };
      buyStep();
    });
    opt("「拒绝。」", "虚拟公演/买断/替补全部暂缓——塞纳河48 先按常规姿态上线", () => { const r = Game.applyPf25S3({ choice: "no" }); this.renderGame(); this.toast(r.text); });
    c.appendChild(box);
    this.modal(c);
  },

  /* 【2022 主线③】十周年特邀点将窗（用户口径 2026-XX：不强制全邀——不限人数多选，
     可全邀/部分/不邀）：池 = 特邀十二人名单 ∩ 立项时已离团者（立项掷签后登记
     concert22Candidates）；被邀者全部应允、以虚拟形象出演；落地在 Game.applyConcert22Invite。 */
  showConcert22InvitePicker() {
    const st = Game.st;
    const cand = (st.flags.concert22Candidates || [])
      .map(n => st.members.find(m => m.name === n)).filter(Boolean);
    this.showMultiPick({
      title: "十周年演唱会 · 特邀点将（虚拟形象出演）",
      sub: "特邀候选 " + cand.length + " 人（来自特邀名单且已离团）——全部会应允前来，以虚拟形象登台；每人除人头成本外加收虚拟形象出场费 " + STORY.CONCERT22_AVATAR_FEE + " 万（随举办成本一并结算）。可全邀、可部分、可不邀",
      pool: cand,
      confirmLabel: "特邀名单敲定 →",
      cardInfo: m => "已离团 · 人气" + (m.pop || 0),
      onConfirm: ids => {
        const res = Game.applyConcert22Invite(ids);
        this.renderGame();
        this.toast(res.text);
      },
    });
  },

  /* CGT48 移籍预备生升格窗（2026 解散路线）：落地逻辑在 engine.promoteCgt */
  showCgtPromotePicker(onDone) {
    const st = Game.st;
    const targets = st.members.filter(m => m.gen === "CGT48移籍" && m.team === "PREP" && m.status === "active");
    this.showTeamAssignPicker({
      title: "升格名单 · 选择队伍",
      sub: "为每位 CGT48 移籍预备生选择归队（点击卡片循环切换队伍）；全员分配后可确认",
      pool: targets,
      confirmLabel: "升格名单敲定 →",
      onConfirm: dst => {
        const res = Game.promoteCgt(dst);
        this.renderGame();
        this.toast(res.text);
        if (onDone) onDone();
      },
    });
  },

  /* 二十三期预备生升格窗（2026 年 2 月专门点将事件，含 22 期应籽言一并转正）；
     落地在 engine.promoteTeams23。
     【池口径（用户口径 2026-12-04）】仅**仍是预备生**的二十三期生 + 应籽言（已走 8 个月制
     升格者自然出池）——不走 8 个月制升格豁免（gen=二十三期生/应籽言），故点将时全员仍在。 */
  showP23PromotePicker(onDone) {
    const st = Game.st;
    const targets = st.members.filter(m => m.team === "PREP" && m.status === "active"
      && (m.gen === "二十三期生" || m.name === "应籽言"));
    this.showTeamAssignPicker({
      title: "二十三期升格名单 · 选择队伍",
      sub: "为二十三期预备生选择归队（22 期应籽言一并转正）；点击卡片循环切换队伍（XII 保留编制时同为去向——用户口径 2026-12-22）",
      pool: targets,
      confirmLabel: "升格名单敲定 →",
      onConfirm: dst => {
        const res = Game.promoteTeams23(dst);
        this.renderGame();
        this.toast(res.text);
        if (onDone) onDone();
      },
    });
  },

  /* 【2026·2月】二十三期三人综合评定逐人拍板窗（用户口径 2026-12-25 批次；动态：
     池=徐佳琳/韩云伊/康圣洁三人在册者——升格/转籍后同样命中；
     默认全员预填「不作处理」——低点击量规范，只需点击需变更的成员；
     落地在 Game.p23Review26Settle，decisions.p23Review26 由结算函数登记）。 */
  showP23ReviewPicker(onDone) {
    const st = Game.st;
    const targets = Game.p23Review26Pool(st);
    this.showTeamAssignPicker({
      title: "二十三期综合评定 · 逐人拍板",
      sub: "默认全员「不作处理」（档案留档，下季度复评）；只需点击需变更的成员：解约劝退（公司支出违约金）/ 加强训练（一次性支出，唱功/舞蹈/MC 分项各一次、不加羁绊）。",
      pool: targets,
      teams: [
        { key: "out",   label: "解约劝退（支出违约金）", cls: "" },
        { key: "train", label: "加强训练（一次性支出）", cls: "" },
        { key: "none",  label: "不作处理", cls: "" },
      ],
      defaultKey: "none",
      cardInfo: m => (m.gen ? m.gen + " · " : "") + m.team + " · 人气" + m.pop,
      confirmLabel: "处理意见敲定 →",
      onConfirm: dst => {
        const res = Game.p23Review26Settle(st, dst);
        this.renderGame();
        this.toast(res.text);
        if (onDone) onDone();
      },
    });
  },

  /* 开拓者六人点将窗（2017 分团线伏笔：六人随总监移籍 SHY48/CKG48） */
  showPioneerPicker(onDone) {
    const st = Game.st;
    const target = st.decisions.branchPost;
    const city = target === "SHY48" ? "沈阳" : "重庆";
    this.showMultiPick({
      title: "开拓者名单 · 点将六人",
      sub: "明年一月随你移籍" + city + "（" + target + "）。BEJ48/GNZ48 成员无影响；SNH48 高人气成员（⚠）可能不满，有概率提出离团",
      pool: st.members.filter(m => m.status === "active" || m.status === "branch"),
      count: 6,
      confirmLabel: "名单敲定，共赴新河 →",
      cardInfo: m => m.status === "branch"
        ? (m.branchLabel || m.branchTeam || "")   // 两形态规范：标注自带分团名，不再拼 branchTeam
        : m.team + " · 人气" + m.pop + (m.pop >= 60 ? " ⚠高人气" : ""),
      onConfirm: ids => {
        const res = Game.pioneerPick(ids);
        this.renderGame();
        this.toast(res.text);
        if (onDone) onDone();
      },
    });
  },

  /* 【2016~2023 通用·演技特训（用户口径批次）】两步选人窗：学生（本部/分团在籍，
     影视部卡除外；用户口径 2026-12-21 含全部分团不再限兼任）→ 导师（影视部成员卡，
     按演技降序；演技越高收获越高）。
     落地 Game.doAction('actTrain',{studentId, mentorName})：资金-40 行动点-1，
     flags.actTrain 登记（6 个月，可跨年；monthStart 月末推进，期满结算）。 */
  showActTrainPicker() {
    const st = Game.st;
    const atStu = st.flags.actTrain ? st.flags.actTrain.student : null;
    const mentors = Game.filmMentorPool(st);
    const pool = Game.activeMembers(st)
      .concat(st.members.filter(m => m.status === "branch"))
      .filter(m => !m.film && (!atStu || m.name !== atStu))
      .sort((a, b) => (a.skills ? a.skills.ac : 0) - (b.skills ? b.skills.ac : 0));   // 演技升序：优先补短板
    this.showMultiPick({
      title: "演技特训 · 选择学生",
      sub: "指定一名成员向影视部成员一对一学艺半年（固定 6 个月，可跨年）：收获按导师演技×0.1（约+7~9，演技最难加）羁绊+6；耗资40万。学艺期间不能进行其他特训，也不参与全团特训"
        + (atStu ? "\n⚠ " + atStu + " 正在演技特训中（同期只能一组）" : ""),
      pool: pool,
      max: 1,
      confirmLabel: "「学生」定了 →",
      cardInfo: m => (m.status === "branch" ? (m.branchLabel || m.team) : m.team) + " · 人气" + m.pop + (m.skills ? " 演技" + m.skills.ac : ""),
      onConfirm: ids => {
        const stu = ids.length ? st.members.find(x => x.id === ids[0]) : null;
        if (!stu) return;
        const c = this.card("演技特训 · 选择导师（影视部）", "「" + stu.name + "」将向谁学艺半年？导师演技越高，收获越高（当前导师：" + mentors.map(m => m.name + "·演技" + m.skills.ac).join("、") + "）");
        const grid = this.el("div", "pick-grid");
        for (const men of mentors) {
          const b = this.el("button", "pick-btn", "");
          b.innerHTML = men.name + '<span class="pb-team">影视部 · 演技' + men.skills.ac + " · 预计收获演技+" + Math.max(3, Math.round((men.skills.ac || 0) * 0.1)) + "</span>";
          b.onclick = () => {
            this.closeModal();
            const res = Game.doAction("actTrain", { studentId: stu.id, mentorName: men.name });
            if (!res || res.tone === "actTrainPick") return;
            this.renderGame();
            this.toast(res.text);
          };
          grid.appendChild(b);
        }
        c.appendChild(grid);
        const cancel = this.el("button", "btn btn-ghost modal-close", "先不学了（不消耗行动）");
        cancel.onclick = () => this.closeModal();
        c.appendChild(cancel);
        this.modal(c);
      },
    });
  },

  /* 特训三项（用户口径 2026-XX：唱功/舞蹈/MC 各自独立行动）：成员选择窗（按目标技能升序：优先补短板） */
  showCoachPicker(skillId) {
    const SK = { coachVo: ["vo", "唱功"], coachDa: ["da", "舞蹈"], coachMc: ["mc", "MC"] };
    const key = SK[skillId] ? SK[skillId][0] : "vo", skName = SK[skillId] ? SK[skillId][1] : "唱功";
    const val = m => m.skills ? m.skills[key] : (m.pwr || 0);
    /* 【用户口径 2026-12-21】可选本部/分团在籍成员（含全部分团，不再限玩家兼任）；
       【用户口径批次·演技特训守卫】学艺中学生排除（一对一指导占用，不能同时其他特训） */
    const stC = Game.st;
    const atStuUi = stC.flags.actTrain ? stC.flags.actTrain.student : null;
    const pool = Game.activeMembers(stC)
      .concat(stC.members.filter(m => m.status === "branch"))
      .filter(m => !atStuUi || m.name !== atStuUi)
      .slice().sort((a, b) => val(a) - val(b));
    const c = this.card(skName + "特训 · 选择成员", "选择一名成员进行一对一" + skName + "特训（" + skName + "+2 羁绊+4 资金-20万（每月每项限一次）" + "）"
      + (atStuUi ? "\n⚠ " + atStuUi + " 正在演技特训中，不在候选之列（学艺期间不能进行其他特训）" : ""));
    const grid = this.el("div", "pick-grid");
    for (const m of pool) {
      const b = this.el("button", "pick-btn", "");
      b.dataset.name = m.name;
      b.innerHTML = m.name + '<span class="pb-team">' + (m.status === "branch" ? (m.branchLabel || m.team) : m.team) + " · "
        + (m.skills ? "唱功" + m.skills.vo + " 舞蹈" + m.skills.da + " MC" + m.skills.mc : "实力" + (m.pwr || 0))
        + " · 羁绊" + m.bond + "</span>";
      b.onclick = () => {
        this.closeModal();
        const res = Game.doAction(skillId, { memberId: m.id });
        if (!res) return;
        this.renderGame();
        this.toast(res.text);
      };
      grid.appendChild(b);
    }
    c.appendChild(grid);
    c.insertBefore(this.pickSearchBox(grid), grid);   // 候选人多：姓名搜索框（规范见 AGENTS.md 点将窗节）
    const cancel = this.el("button", "btn btn-ghost modal-close", "先不练了（不消耗行动）");
    cancel.onclick = () => this.closeModal();
    c.appendChild(cancel);
    this.modal(c);
  },

  /* 2017 线：公演制作的队伍选择窗（选队后播放制作/排练场景，选项内落地数值）；复刻模式文案随 jpMode 切换 */
  showOrigPicker() {
    const st = Game.st;
    const rep = Game.isReplicate(st);
    const TEAMS = Game.origTeamsLeft(st);   // 队伍口径唯一出口（2016 策划事件立项的队伍自然排除；暂缓则留在主线池）
    const pre = Game.origPrePlanned(st);
    const xNote = pre.length
      ? pre.join("、") + "已于 2016 年先行策划，不在本线"
      : "2016 年策划会暂缓的队伍随本线按原价格立项";
    const c = this.card(rep ? "复刻公演排练 · 选择队伍" : "原创公演制作 · 选择队伍", rep
      ? "排练日方授权的" + TEAMS.length + "套新复刻公演（主线⑥）；每套排练成本 40万"
      : "为本部" + TEAMS.length + "支队伍各制作一套原创公演（主线⑥）；每套耗资 "
        + (st.decisions.akbSplit === "original" || st.flags.originalSongsStarted ? "60万（源头计划曲库支援）" : "80万")
        + "；" + xNote);
    const grid = this.el("div", "pick-grid");
    for (const t of TEAMS) {
      const members = st.members.filter(m => m.status === "active" && m.team === t && m.pwr != null);
      const avg = members.length ? Math.round(members.reduce((s, m) => s + m.pwr, 0) / members.length) : 0;
      const b = this.el("button", "pick-btn", "");
      b.innerHTML = "Team " + t + '<span class="pb-team">队内平均实力 ' + avg + (st.orig[t] ? " · ✔ 已完成" : "") + "</span>";
      b.onclick = () => {
        this.closeModal();
        this.playScene(STORY.scenes17.orig(t), () => this.renderGame());
      };
      grid.appendChild(b);
    }
    c.appendChild(grid);
    const cancel = this.el("button", "btn btn-ghost modal-close", "再考虑一下（不消耗行动）");
    cancel.onclick = () => this.closeModal();
    c.appendChild(cancel);
    this.modal(c);
  },

  /* 【2018 主线④】《双面偶像》复刻承办队伍选择窗（队伍平均实力影响复刻效果） */
  showSm18TeamPicker() {
    const st = Game.st;
    const teams = Game.keptXiiInRoster(st) ? ["SII", "NII", "HII", "X", "XII"] : ["SII", "NII", "HII", "X"];
    const c = this.card("《双面偶像》复刻 · 选择承办队伍", "由哪支队伍把广州的舞台复刻到本部？队伍平均实力越高，复刻效果越好（主线④）");
    const grid = this.el("div", "pick-grid");
    for (const t of teams) {
      const members = st.members.filter(m => m.status === "active" && m.team === t && m.pwr != null);
      const avg = members.length ? Math.round(members.reduce((s, m) => s + m.pwr, 0) / members.length) : 0;
      const b = this.el("button", "pick-btn", "");
      b.innerHTML = "Team " + t + '<span class="pb-team">队内平均实力 ' + avg + "（" + members.length + " 人）</span>";
      b.onclick = () => {
        this.closeModal();
        const res = Game.setSm18Team(t);
        this.renderGame();
        this.playScene(res.vn, () => this.renderGame());
      };
      grid.appendChild(b);
    }
    c.appendChild(grid);
    const cancel = this.el("button", "btn btn-ghost modal-close", "再考虑一下（不消耗行动）");
    cancel.onclick = () => this.closeModal();
    c.appendChild(cancel);
    this.modal(c);
  },

  /* 【v0.13.1】队伍团建（全线通用）：选择要团建的队伍（本部各队/预备生/分团队伍页/纯番号预备生队伍页） */
  showTeamBldPicker() {
    const st = Game.st;
    Game.syncTeams(st);
    /* 【分团队伍页·用户口径】队伍键按磨合度键（chemKeyOf）分算，与成员看板页签同源 */
    const keys = [...new Set(st.members.map(m => Game.chemKeyOf(m)).filter(Boolean))];
    const c = this.card("队伍团建 · 选择队伍",
      "聚餐、剧本杀还是密室逃脱？让她们自己投票决定——你只管买单。\n（耗资 15 万：磨合度 +6 · 士气 +2 · 队友关系小幅升温）");
    const grid = this.el("div", "pick-grid");
    for (const k of keys) {
      const n = Game.chemRoster(st, k).length;
      const chem = st.chem[k] != null ? st.chem[k] : Game.calcChem(st, k);
      const low = chem < Game.REL_CHEM_LOW;
      const b = this.el("button", "pick-btn", "");
      const label = Game.chemLabel(k);
      b.innerHTML = label + '<span class="pb-team">磨合度 ' + chem + (low ? " ⚠" : "") + " · " + n + " 人</span>";
      b.onclick = () => {
        this.closeModal();
        const res = Game.doAction("teamBld", { team: k });
        this.renderGame();
        if (res && res.text) this.toast(res.text);
      };
      grid.appendChild(b);
    }
    c.appendChild(grid);
    const cancel = this.el("button", "btn btn-ghost modal-close", "再考虑一下（不消耗行动）");
    cancel.onclick = () => this.closeModal();
    c.appendChild(cancel);
    this.modal(c);
  },

  /* 【全线通用·成员属性系统 v2】培训成员守则：选择要培训的队伍（本部各队/预备生/各分团，
     全队失格值-20，耗资15万；低点击量规范：单选一队一键确认，无逐人操作） */
  showDqRulePicker() {
    const st = Game.st;
    /* 【分团队伍页·用户口径】队伍键按磨合度键（chemKeyOf）分算，与成员看板页签同源 */
    const keys = [...new Set(st.members
      .filter(m => (m.status === "active" || m.status === "branch") && !m.hall && m.dq != null)
      .map(m => Game.chemKeyOf(m)).filter(Boolean))];
    const c = this.card("培训成员守则 · 选择队伍",
      "守则宣讲、案例警示、随堂测验——把规矩重新刻进心里。\n（耗资 15 万：全队失格值 -20 · 士气 +1）");
    const grid = this.el("div", "pick-grid");
    for (const k of keys) {
      const roster = Game.chemRoster(st, k).filter(m => !m.hall && m.dq != null);
      const maxDq = roster.length ? Math.max(...roster.map(m => m.dq || 0)) : 0;
      const b = this.el("button", "pick-btn", "");
      const label = Game.chemLabel(k);
      b.innerHTML = label + '<span class="pb-team">' + roster.length + " 人 · 全队最高失格值 " + maxDq + (maxDq >= Game.DQ_LINE ? " ⚠" : "") + "</span>";
      b.onclick = () => {
        this.closeModal();
        const res = Game.doAction("dqTrain", { team: k });
        this.renderGame();
        if (res && res.text) this.toast(res.text);
      };
      grid.appendChild(b);
    }
    c.appendChild(grid);
    const cancel = this.el("button", "btn btn-ghost modal-close", "再考虑一下（不消耗行动）");
    cancel.onclick = () => this.closeModal();
    c.appendChild(cancel);
    this.modal(c);
  },

  /* ========================================================================
     【全线通用】公演站位调整（用户口径 2026-10-26）：
     逐队拍板（每队 1 行动点，一次只显示一队，含分团）；
     大歌 16 人站位（≤16 人时全员必须有站位，>16 人至多 16 个站位）+
     solo/双人/三人/四人/五人 unit 各一（每人至多 2 个 unit，同 unit 好感度上升）；
     一键安排按总选成绩自动排站。 ======================================================================== */
  showStageTeamPicker() {
    const st = Game.st;
    const teams = Game.stageTeams(st);
    const stg = Game.stageInit(st);
    const c = this.card("公演站位调整 · 选择队伍",
      "总选落幕，公演站位可以重新排了。逐队拍板：大歌 16 人站位 + unit 编制（已史实化公演的队伍按真实曲目排 unit，其余沿用通用模板：solo/双人/三人/四人/五人 unit 各一）。\n（每队 1 行动点；年末仍未拍板的队伍，将默认按总选成绩自动排站）");
    const grid = this.el("div", "pick-grid");
    for (const t of teams) {
      const n = Game.stageRoster(st, t).length;
      const b = this.el("button", "pick-btn", "");
      const label = Game.stageTeamLabel(t);
      const stgName = Game.stageStageName(st, t);
      b.innerHTML = label + (stgName ? "《" + stgName + "》" : "") + '<span class="pb-team">' + (stg.done[t] ? "已拍板 ✓（可重排） · " : "未拍板 · ") + n + " 人</span>";
      b.onclick = () => {
        this.closeModal();
        const r = Game.doAction("stageSet", { team: t });
        if (r && r.tone === "stageEdit") this.showStageEditor(t);
        else if (r && r.text) { this.renderGame(); this.toast(r.text); }
      };
      grid.appendChild(b);
    }
    c.appendChild(grid);
    const cancel = this.el("button", "btn btn-ghost modal-close", "返回（不消耗行动）");
    cancel.onclick = () => this.closeModal();
    c.appendChild(cancel);
    this.modal(c);
  },

  showStageEditor(team) {
    const st = Game.st;
    const roster = Game.stageRoster(st, team);   /* 含兼任成员（剧情兼任/分团TOP1兼任本部） */
    const stg = Game.stageInit(st);
    /* unit 槽位规格统一走引擎出口（史实公演按曲槽 u0..uN，通用模板 solo..quint 兼容旧档） */
    const spec = Game.stageUnitSpec(st, team);
    const stgName = Game.stageStageName(st, team);
    /* 编辑态：pos {id:rank} / units {槽位key: [成员id]} / sel 当前选中成员 */
    const pos = {}, units = {};
    spec.forEach(sp => { units[sp.key] = []; });
    if (stg.done[team] && stg.pos[team]) {
      for (const id in stg.pos[team]) pos[id] = stg.pos[team][id];
      for (const k in units) units[k] = (stg.units[team] && stg.units[team][k] || []).slice();
    }
    let sel = null;
    const geRank = {};
    const top = (st.geResult && Array.isArray(st.geResult.top48)) ? st.geResult.top48 : [];
    const pKey = Game.stageKeyBranch(team);
    for (const r of top) if (r.team === team || (pKey && r.team === pKey.branch)) geRank[r.name] = r.rank;
    /* 队内基准排名（stageBaseline：总选名次在前，未入名单同级垫底）——拍板反馈即以此为基准 */
    const base = Game.stageBaseline(st, team);
    const rankInTeam = {};
    base.forEach((id, i) => { rankInTeam[id] = i + 1; });
    const specKeys = spec.map(sp => sp.key);
    const byId = id => roster.find(m => m.id === id);
    const nameOf = id => { const m = byId(id); return m ? m.name : "?"; };
    const unitCount = id => specKeys.reduce((s, k) => s + (units[k].indexOf(id) >= 0 ? 1 : 0), 0);

    const c = this.card("公演站位 · " + Game.stageTeamLabel(team) + (stgName ? "《" + stgName + "》" : ""), "");
    const body = this.el("div", "stage-editor");
    c.appendChild(body);
    const errBox = this.el("div", "", "");
    errBox.style.cssText = "color:#c0392b;font-size:12px;min-height:16px;margin:4px 0";

    const render = () => {
      body.innerHTML = "";
      const placedN = Object.keys(pos).length;
      const info = this.el("div", "", "");
      info.style.cssText = "font-size:12px;color:#666;margin-bottom:6px";
      info.textContent = "在册 " + roster.length + " 人 · 已排站位 " + placedN + "/16" +
        (roster.length > 16 ? "（超员：只有 16 个站位，其余欠席）" : "（全员必须有站位）");
      body.appendChild(info);

      /* 站位槽 16 格 */
      const grid = this.el("div", "stage-pos-grid");
      grid.style.cssText = "display:grid;grid-template-columns:repeat(4,1fr);gap:4px;margin-bottom:8px";
      for (let r = 1; r <= 16; r++) {
        const id = Object.keys(pos).find(k => pos[k] === r);
        const cell = this.el("div", "stage-slot", "");
        cell.style.cssText = "border:1px solid #ccc;border-radius:6px;padding:4px 2px;text-align:center;font-size:12px;min-height:34px;cursor:pointer;color:#333;background:" + (id ? "#eef5ff" : "#fafafa");
        if (id) {
          cell.innerHTML = "<b>" + r + "</b> " + nameOf(id);
          cell.onclick = () => { delete pos[id]; render(); };
        } else {
          cell.innerHTML = "<b>" + r + "</b> 号位";
          cell.onclick = () => { if (sel && !Object.keys(pos).some(k => pos[k] === r)) { pos[sel] = r; sel = null; render(); } };
        }
        grid.appendChild(cell);
      }
      body.appendChild(grid);

      /* unit 各行（按槽位规格：史实公演显示曲名，通用模板显示编制名） */
      for (const sp of spec) {
        const row = this.el("div", "stage-unit-row");
        row.style.cssText = "display:flex;align-items:center;gap:4px;margin-bottom:4px;font-size:12px";
        const lab = this.el("div", "", sp.song + "（" + sp.size + "人）");
        lab.style.cssText = "width:150px;flex:none;color:#555;" + (stgName ? "font-weight:600" : "");
        row.appendChild(lab);
        for (let i = 0; i < sp.size; i++) {
          const id = units[sp.key][i];
          const cell = this.el("div", "stage-slot", "");
          cell.style.cssText = "border:1px dashed #aaa;border-radius:6px;padding:3px 6px;cursor:pointer;color:#333;background:" + (id ? "#fff7e6" : "#fafafa");
          if (id) {
            cell.textContent = nameOf(id);
            cell.onclick = () => { units[sp.key].splice(units[sp.key].indexOf(id), 1); render(); };
          } else {
            cell.textContent = "+";
            cell.onclick = () => {
              if (!sel) return;
              if (unitCount(sel) >= 2) { errBox.textContent = nameOf(sel) + " 已编入 2 个 unit（每人至多两个）。"; return; }
              units[sp.key].push(sel); sel = null; render();
            };
          }
          row.appendChild(cell);
        }
        body.appendChild(row);
      }

      /* 成员点将区 */
      const memLab = this.el("div", "", "点将（点击成员选中，再点站位/unit 落位；点已落位项可移除）：");
      memLab.style.cssText = "font-size:12px;color:#555;margin:6px 0 4px";
      body.appendChild(memLab);
      const chips = this.el("div", "stage-chips");
      chips.style.cssText = "display:flex;flex-wrap:wrap;gap:4px;margin-bottom:8px";
      for (const m of roster) {
        const chip = this.el("div", "stage-chip", "");
        const placed = pos[m.id] ? pos[m.id] + "号位" : "";
        const uc = unitCount(m.id);
        const rk = rankInTeam[m.id] || "?";
        chip.style.cssText = "border:1px solid " + (sel === m.id ? "#e67e22" : "#bbb") + ";border-radius:14px;padding:3px 8px;font-size:12px;cursor:pointer;color:#333;background:" + (sel === m.id ? "#fdebd0" : placed ? "#d6eaf8" : "#f4f4f4") + ";" + (uc ? "box-shadow:0 0 0 2px #f7dc6f inset;" : "");
        chip.innerHTML = "<b>" + m.name + "</b> <span style=\"color:#1a5276\">队内#" + rk + "</span>" +
          (Game.isStageConcur(st, m, team) ? ' <span style="color:#7d3c98">兼任</span>' : '') +
          (geRank[m.name] ? ' <span style="color:#2471a3">GE#' + geRank[m.name] + "</span>" : ' <span style="color:#888">未入名单</span>') +
          (placed ? " · " + placed : "") + (uc ? " · unit×" + uc : "");
        chip.onclick = () => { sel = sel === m.id ? null : m.id; errBox.textContent = ""; render(); };
        chips.appendChild(chip);
      }
      body.appendChild(chips);
      body.appendChild(errBox);
    };
    render();

    const btnRow = this.el("div", "stage-btns");
    btnRow.style.cssText = "display:flex;gap:8px;flex-wrap:wrap;margin-top:8px";
    const mkBtn = (label, cls, fn) => {
      const b = this.el("button", "btn " + cls, label);
      b.onclick = fn; btnRow.appendChild(b); return b;
    };
    mkBtn("一键安排（按总选成绩）", "btn-ghost", () => {
      const a = Game.autoStageAssign(st, team);
      for (const k in pos) delete pos[k];
      for (const k in a.pos) pos[k] = a.pos[k];
      for (const k in units) units[k] = a.units[k].slice();
      sel = null; errBox.textContent = ""; render();
    });
    mkBtn("清空", "btn-ghost", () => {
      for (const k in pos) delete pos[k];
      for (const k in units) units[k] = [];
      sel = null; errBox.textContent = ""; render();
    });
    mkBtn("确定拍板（1 行动点）", "btn-primary", () => {
      const err = Game.validateStage(st, team, { pos: pos, units: units });
      if (err) { errBox.textContent = err; return; }
      const res = Game.doAction("stageSet", { team: team, assign: { pos: pos, units: units } });
      this.closeModal();
      this.renderGame();
      if (res && res.text) this.toast(res.text);
      /* 拍完一队回主界面，行动点留给玩家自由安排；继续排站需再次点击行动 */
    });
    mkBtn("返回", "btn-ghost", () => this.closeModal());
    c.appendChild(btnRow);
    this.modal(c);
  },

  /* 【2016·3月】《纯洁心灵·逐梦演艺圈》同名主题曲 MV 队伍点将窗：点将一支队伍全员参演；
     落地在 engine.applyZhumeng16。队伍列表由在册成员所在队伍动态生成（XII 保留时同理列出）。 */
  showZhumeng16Picker(onDone) {
    const st = Game.st;
    Game.syncTeams(st);
    const keys = [...new Set(st.members.filter(m => m.status === "active").map(m => m.team).filter(Boolean))];
    const c = this.card("《纯洁心灵·逐梦演艺圈》 · 点将队伍",
      "点将一支队伍，全员参演同名主题曲 MV。\n（全队每人人气+2 演技+1 羁绊+2；通告费 +20万 · 热度+3）");
    const grid = this.el("div", "pick-grid");
    for (const k of keys) {
      const n = st.members.filter(m => m.status === "active" && m.team === k).length;
      const b = this.el("button", "pick-btn", "");
      b.innerHTML = (k.length <= 3 ? "Team " + k : k) + '<span class="pb-team">' + n + " 人在册</span>";
      b.onclick = () => {
        this.closeModal();
        const res = Game.applyZhumeng16(k);
        this.renderGame();
        this.toast(res.text);
        if (onDone) onDone();
      };
      grid.appendChild(b);
    }
    c.appendChild(grid);
    this.modal(c);
  },

  /* 【2018 主线①】组阁编制会（两阶段）：逐人定队 → 队长队副任命 → 引擎落笔（Game.applyReorg18）。
     规则：每队下限13 / 上限23（前16主力·其余替补，按人气自动划档）；FT 随组阁成立；
     编入预备生 ≤16 人（本部成员羁绊-4；分团成员上调预备生视为上调、享红利）；
     落编者移籍分团（BEJ→GNZ→SHY→CKG 轮替，羁绊-8）；分团上调候选享「上调红利」。
     onDone：月末链回调（编制会经 3 月末事件 pickMode 转交时传入，落地后恢复链推进）。 */
  showReorg18Picker(onDone) {
    const st = Game.st;
    /* 【兜底】XII 去留未定时先补问（正常流程 1 月张怡事件已问；
       若玩家先于 1 月月末启动组阁，张怡事件不再触发，在此补上同一抉择） */
    if (st.decisions.xiiKeep18 == null) { this.showXiiKeepChoice(onDone); return; }
    const kept = !!st.flags.xiiKept18;
    const TEAMS = kept ? ["SII", "NII", "HII", "X", "XII", "FT"] : ["SII", "NII", "HII", "X", "FT"];
    const pools = Game.reorg18Pools(st);
    const assign = {};   // id → 队伍 | "prep"(编入/留任预备生) | "drop" | "stay"
    /* 默认值：本部成员留原队；预备生默认留任（不计入编入上限）；
       XII 解散时 XII 成员默认落编；分团候选默认留任 */
    for (const m of pools.head) {
      if (m.team === "PREP") assign[m.id] = "prep";
      else assign[m.id] = (kept || m.team !== "XII") ? m.team : "drop";
    }
    for (const m of pools.branch) assign[m.id] = "stay";

    /* ---- 实时计数：每队名册 + 主力/替补划档 ---- */
    const rosterOf = () => {
      const byTeam = {}; TEAMS.forEach(t => { byTeam[t] = []; });
      for (const m of pools.head.concat(pools.branch)) {
        const t = assign[m.id];
        if (t && TEAMS.indexOf(t) >= 0) byTeam[t].push(m);
      }
      for (const t of TEAMS) byTeam[t].sort((a, b) => (b.pop || 0) - (a.pop || 0));
      return byTeam;
    };

    /* ================= 阶段一：逐人定队 ================= */
    const c = this.card("组阁编制会 · 逐人定队",
      "点击卡片循环选择新队伍；落编者将移籍分团（BEJ→GNZ→SHY→CKG 轮替，羁绊-8）。" +
      "每队下限 13 人、上限 23 人（前 16 主力 · 其余替补）；Team FT 随组阁成立" + (kept ? "；XII 保留编制" : "；XII 解散、全员重编") +
      "；正式成员可编入预备生至多 16 人（羁绊-4，轻于落编），预备生可留任或直接定队升格（人气+4 羁绊+4）" +
      (pools.branch.length ? "；带 ★ 的分团成员可上调本部/预备生（视为上调、享红利）" : ""));
    const counter = this.el("p", "modal-text", "");
    const grid = this.el("div", "pick-grid");
    const confirmBtn = this.el("button", "btn btn-primary modal-close", "名册敲定，进入队长任命 →");
    confirmBtn.disabled = true;

    const refresh = () => {
      const byTeam = rosterOf();
      let bad = false;
      const parts = TEAMS.map(t => {
        const n = byTeam[t].length;
        const sub = Math.max(0, n - 16);
        const out = n < 13 || n > 23;   // 【用户口径 2026-12-03 队伍规格 13~23】不得回退 20 上限
        if (out) bad = true;
        return "Team " + t + " " + n + " 人" + (out ? "⚠" : "✔") + (n > 16 ? "（主力16·替补" + sub + "）" : "");
      });
      /* 编入预备生计数：仅正式成员降入 + 分团上调预备生（预备生留任不计） */
      const prepN = pools.head.filter(m => m.team !== "PREP" && assign[m.id] === "prep").length
        + pools.branch.filter(m => assign[m.id] === "prep").length;
      if (prepN > 16) bad = true;
      const dropN = pools.head.filter(m => assign[m.id] === "drop").length;
      counter.textContent = parts.join(" · ") + " · 编入预备生 " + prepN + "/16 · 落编移籍 " + dropN + " 人" +
        (bad ? "　——人数越界（队伍或预备生）" : "　——可以确认");
      confirmBtn.disabled = bad;
    };

    /* 本部成员：按现队分节（预备生=九期生等一并参编） */
    for (const t of ["SII", "NII", "HII", "X", "XII"]) {
      const list = pools.head.filter(m => m.team === t);
      if (!list.length) continue;
      grid.appendChild(this.el("div", "pick-section", "—— 原 Team " + t + (t === "XII" && !kept ? "（解散·全员重编）" : "") + " ——"));
      for (const m of list) {
        grid.appendChild(this.makeReorgBtn(m, TEAMS, assign, refresh, true));
      }
    }
    {
      /* 预备生节：默认留任；可选入各队（直接定队升格） */
      const list = pools.head.filter(m => m.team === "PREP");
      if (list.length) {
        grid.appendChild(this.el("div", "pick-section", "—— 预备生（PREP）· 默认留任；可选入各队直接定队 ——"));
        for (const m of list) {
          grid.appendChild(this.makeReorgBtn(m, TEAMS, assign, refresh, "prep"));
        }
      }
    }
    /* 分团上调候选 */
    if (pools.branch.length) {
      grid.appendChild(this.el("div", "pick-section", "—— 分团上调候选（★ 默认留任；上调本部/预备生享红利）——"));
      for (const m of pools.branch) {
        grid.appendChild(this.makeReorgBtn(m, TEAMS, assign, refresh, false));
      }
    }
    confirmBtn.onclick = () => this.showReorg18Captains(TEAMS, pools, assign, onDone);
    c.appendChild(counter);
    c.appendChild(grid);
    c.appendChild(confirmBtn);
    this.modal(c);   // 不给关闭按钮——编制会必须完成
    refresh();
  },

  /* 组阁编制会 · 前置：Team XII 去留（与 1 月张怡事件同一决策 tag/效果，见 Game.confirmXiiKeep18）。
     落定后自动进入编制会主体（保留=XII 参与编组；取消=XII 成员默认落编、全员重编）。 */
  showXiiKeepChoice(onDone) {
    const c = this.card("组阁编制会 · Team XII 去留",
      "编制名单落笔前的最后一项确认——XII 的去留将决定本次编制的对象（此项通常在 1 月张怡的请求中决定）");
    const box = this.el("div", "modal-choices");
    const mk = (label, hint, keep) => {
      const b = this.el("button", "ft-opt", "");
      b.innerHTML = "<b>" + label + "</b><span>" + hint + "</span>";
      b.onclick = () => {
        const res = Game.confirmXiiKeep18(keep);
        this.closeModal();
        this.toast(res.text);
        this.renderGame();
        this.showReorg18Picker(onDone);
      };
      box.appendChild(b);
    };
    mk("「XII 保留。名字我来保，成绩你们自己挣。」", "保留 XII 编制：士气+4；组阁多一步编制确认；XII 参与本次编组", true);
    mk("「XII 的名字停在最好的时候。孩子们，往前走。」", "取消 XII 编制：资金+20；组阁三步完成；XII 成员全员重编（默认落编分团）", false);
    c.appendChild(box);
    this.modal(c);   // 不给关闭按钮——去留必须先落定
  },

  /* 组阁编制会：单张成员卡（点击循环选择目标）。
     kind=true（本部正式成员）：循环 当前队→各队→预备生→落编；
     kind="prep"（本部预备生）：循环 留任预备生→各队；
     kind=false（分团候选）：循环 各队→预备生→留任。 */
  makeReorgBtn(m, TEAMS, assign, refresh, kind) {
    const b = this.el("button", "pick-btn", "");
    const isPrep = kind === "prep";
    const order = isPrep ? ["prep"].concat(TEAMS)
      : kind ? TEAMS.concat(["prep", "drop"]) : TEAMS.concat(["prep", "stay"]);
    const CLS = { SII: "on-sii", NII: "on-nii", HII: "on-hii", X: "on-x", XII: "on-xii", FT: "on-ft", prep: "on-prep", drop: "on-drop", stay: "" };
    const labelOf = t => {
      if (t === "prep") return isPrep ? "留任预备生" : "→ 预备生（PREP）";
      if (t === "drop") return "落编 · 移籍分团";
      if (t === "stay") return "★ 留任分团";
      return "→ Team " + t;
    };
    const paint = () => {
      Object.keys(CLS).forEach(k => { if (CLS[k]) b.classList.remove(CLS[k]); });
      const cur = assign[m.id];
      if (CLS[cur]) b.classList.add(CLS[cur]);
      const mark = kind ? (isPrep ? "☆ " : "") : "★ ";
      b.innerHTML = mark + m.name + '<span class="pb-team">' + labelOf(cur) + " · 人气" + (m.pop || 0) + "</span>";
    };
    b.onclick = () => {
      const idx = order.indexOf(assign[m.id]);
      assign[m.id] = order[(idx + 1) % order.length];
      paint(); refresh();
    };
    paint();
    return b;
  },

  /* 组阁编制会 · 阶段二：队长队副任命（每队 1 队长必须 / 队副至多 1；现职仍在队内则预填） */
  showReorg18Captains(TEAMS, pools, assign, onDone) {
    const byTeam = {}; TEAMS.forEach(t => { byTeam[t] = []; });
    for (const m of pools.head.concat(pools.branch)) {
      const t = assign[m.id];
      if (t && TEAMS.indexOf(t) >= 0) byTeam[t].push(m);
    }
    for (const t of TEAMS) byTeam[t].sort((a, b) => (b.pop || 0) - (a.pop || 0));
    const role = {};   // id → "cap" | "vice"
    /* 预填：现任队长/队副仍在该队 → 保留；XII 保留且无现职队长 → 张怡预填；
       其余无现职队长的队伍（如新成立的 FT）预填人气最高者——玩家可点击更换 */
    for (const t of TEAMS) {
      const cap0 = byTeam[t].find(m => m.captain);
      const vice0 = byTeam[t].find(m => m.vice);
      if (cap0) role[cap0.id] = "cap";
      if (vice0) role[vice0.id] = "vice";
      if (!cap0 && t === "XII") {
        const zy = byTeam[t].find(m => m.name === "张怡");
        if (zy) role[zy.id] = "cap";
      }
      if (!byTeam[t].some(m => role[m.id] === "cap")) {
        const top = byTeam[t][0];
        if (top) role[top.id] = "cap";
      }
    }
    const c = this.card("组阁编制会 · 队长队副任命",
      "点击成员卡片循环：未任 → 队长 → 队副 → 未任。每队必须任命一名队长，队副可选（结果在成员卡上显示徽标）");
    const counter = this.el("p", "modal-text", "");
    const grid = this.el("div", "pick-grid");
    const confirmBtn = this.el("button", "btn btn-primary modal-close", "公布新编制名单 →");
    confirmBtn.disabled = true;
    const refresh = () => {
      let bad = false;
      const parts = TEAMS.map(t => {
        const cap = byTeam[t].filter(m => role[m.id] === "cap").length;
        const vice = byTeam[t].filter(m => role[m.id] === "vice").length;
        const out = cap !== 1 || vice > 1;
        if (out) bad = true;
        return "Team " + t + (out ? " 队长⚠" : " ✔") + (vice ? "·副×" + vice : "");
      });
      counter.textContent = parts.join(" · ") + (bad ? "　——每队恰一名队长（队副至多一名）" : "　——可以公布");
      confirmBtn.disabled = bad;
    };
    for (const t of TEAMS) {
      grid.appendChild(this.el("div", "pick-section", "—— Team " + t + "（" + byTeam[t].length + " 人）——"));
      for (const m of byTeam[t]) {
        const b = this.el("button", "pick-btn", "");
        const paint = () => {
          b.classList.remove("on-cap", "on-vice");
          const r = role[m.id];
          if (r === "cap") b.classList.add("on-cap");
          if (r === "vice") b.classList.add("on-vice");
          b.innerHTML = m.name + '<span class="pb-team">' + (r === "cap" ? "队长" : r === "vice" ? "队副" : "点击任命") + " · 人气" + (m.pop || 0) + "</span>";
        };
        b.onclick = () => {
          if (role[m.id]) {
            delete role[m.id];   // 已任 → 摘下
          } else {
            const hasCap = byTeam[t].some(x => role[x.id] === "cap");
            const hasVice = byTeam[t].some(x => role[x.id] === "vice");
            role[m.id] = !hasCap ? "cap" : (!hasVice ? "vice" : "cap");   // 无队长授队长；有队长无队副授队副；都满则顶替队长
          }
          /* 每队至多一正一副：新授者顶替同队旧任（保留刚点的这位） */
          const caps = byTeam[t].filter(x => role[x.id] === "cap");
          if (caps.length > 1) { const other = caps.find(x => x.id !== m.id); if (other) delete role[other.id]; }
          const vices = byTeam[t].filter(x => role[x.id] === "vice");
          if (vices.length > 1) { const other = vices.find(x => x.id !== m.id); if (other) delete role[other.id]; }
          paint(); refresh();
        };
        paint();
        grid.appendChild(b);
      }
    }
    confirmBtn.onclick = () => {
      const captains = {};
      for (const t of TEAMS) {
        captains[t] = { captain: null, vice: null };
        for (const m of byTeam[t]) {
          if (role[m.id] === "cap") captains[t].captain = m.id;
          if (role[m.id] === "vice") captains[t].vice = m.id;
        }
      }
      const res = Game.applyReorg18(assign, captains);
      if (res.tone === "blocked") { this.toast(res.text); return; }
      this.closeModal();
      this.renderGame();
      /* onDone：月末链回调——公布会 VN 播完后恢复链推进（行动触发的路径无 onDone） */
      this.playScene(res.vn, () => { this.renderGame(); if (onDone) onDone(); });
      this.toast(res.text);
    };
    c.appendChild(counter);
    c.appendChild(grid);
    c.appendChild(confirmBtn);
    this.modal(c);   // 不给关闭按钮——任命必须完成
    refresh();
  },

  /* ========================================================================
     2019 主线②二次组阁编制会（两阶段，结构同 2018）：
     阶段一：逐人定队（本部各队 / 预备生 / 发配分团【仅保留的分团可选】/ 移籍 IDFT）
     阶段二：队长队副任命 → Game.applyReorg19 落地
     史实：二次组阁恒定取消 Team FT（FT 不入编制目标，成员默认发配/IDFT）；
     2018 保留了 XII 则本次也保留；推进 TEB48 且开业后，TEB48 预备生入预备生选项。 */
  showReorg19Picker(onDone) {
    const st = Game.st;
    const nar = Game.reorg19Narrative(st);
    const keptXII = Game.keptXiiInRoster(st);   // 统一口径（2026-12-22：保留编制时空编也视同保留）
    const TEAMS = ["SII", "NII", "HII", "X"].concat(keptXII ? ["XII"] : []);
    /* 孟波保旗（仅 giveup 线）：该分团旗号保留，至多 16 人留任为旗号预备生队伍 */
    const flag19 = (st.decisions.branch19Keep === "giveup" && st.decisions.branchFlag19) ? st.decisions.branchFlag19 : null;
    const BR = ["BEJ48", "GNZ48"].concat(st.decisions.branch19Keep === "keep" ? ["SHY48", "CKG48"] : []).concat(flag19 ? [flag19] : []);
    const pools = Game.reorg19Pools(st);
    const assign = {};   // id → 队伍 | "prep" | "BEJ48"…(发配分团) | "idft"
    /* 默认值：本部正式成员留原队（FT 解散时默认发配首分团）；预备生默认留任；
       分团移交成员默认移籍 IDFT */
    for (const m of pools.head) {
      if (m.team === "PREP") { assign[m.id] = "prep"; continue; }
      if (m.team === "FT") { assign[m.id] = BR.length ? BR[0] : "idft"; continue; }
      assign[m.id] = TEAMS.indexOf(m.team) >= 0 ? m.team : "idft";
    }
    for (const m of pools.dissolved) assign[m.id] = (flag19 && m.branchTeam === flag19) ? flag19 : "idft";
    /* TEB48 预备生：默认留任台北，可调往本部预备生 */
    for (const m of (pools.teb || [])) assign[m.id] = "TEB48";

    /* ---- 实时计数 ---- */
    const rosterOf = () => {
      const byTeam = {}; TEAMS.forEach(t => { byTeam[t] = []; });
      for (const m of pools.head.concat(pools.dissolved)) {
        const t = assign[m.id];
        if (t && TEAMS.indexOf(t) >= 0) byTeam[t].push(m);
      }
      for (const t of TEAMS) byTeam[t].sort((a, b) => (b.pop || 0) - (a.pop || 0));
      return byTeam;
    };

    /* ================= 阶段一：逐人定队 ================= */
    const c = this.card("二次组阁编制会 · 逐人定队",
      nar.text + "\n\n点击卡片循环选择去向；发配分团羁绊-6，移籍 IDFT（训练生池）羁畔-6。"
      + "本部每队下限 13 人、上限 23 人（前 16 主力 · 其余替补）；预备生队伍至多 16 人"
      + (keptXII ? "；XII 保留编制" : "") + "；FT 解散——成员重新排队"
      + (pools.dissolved.length ? "；带 ★ 的为停运分团移交成员（可入本部/其余分团/预备生，或移籍 IDFT）" : "")
      + (flag19 ? "；" + flag19 + " 旗号保留（孟波出资）——留任至多 16 人，为旗号预备生队伍（无剧场收入）" : "")
      + (pools.teb && pools.teb.length ? "；◆ 为 TEB48 预备生（默认留任台北，可调往本部预备生）" : ""));
    const counter = this.el("p", "modal-text", "");
    const grid = this.el("div", "pick-grid");
    const confirmBtn = this.el("button", "btn btn-primary modal-close", "名册敲定，进入队长任命 →");
    confirmBtn.disabled = true;

    const refresh = () => {
      const byTeam = rosterOf();
      let bad = false;
      const parts = TEAMS.map(t => {
        const n = byTeam[t].length;
        const sub = Math.max(0, n - 16);
        const out = n < 13 || n > 23;   // 【用户口径 2026-12-03 队伍规格 13~23】不得回退 20 上限
        if (out) bad = true;
        return "Team " + t + " " + n + " 人" + (out ? "⚠" : "✔") + (n > 16 ? "（主力16·替补" + sub + "）" : "");
      });
      const prepN = pools.head.concat(pools.dissolved, pools.teb || []).filter(m => assign[m.id] === "prep" && (m.team !== "PREP" || m.status === "branch")).length;
      if (prepN > 16) bad = true;
      const flagN = flag19 ? pools.head.concat(pools.dissolved).filter(m => assign[m.id] === flag19).length : 0;
      if (flagN > 16) bad = true;
      const brN = pools.head.concat(pools.dissolved).filter(m => BR.indexOf(assign[m.id]) >= 0).length;
      const idftN = pools.head.concat(pools.dissolved).filter(m => assign[m.id] === "idft").length;
      counter.textContent = parts.join(" · ") + " · 编入预备生 " + prepN + "/16" + (flag19 ? " · " + flag19 + " 旗号留任 " + flagN + "/16" : "") + " · 发配分团 " + brN + " 人 · 移籍IDFT " + idftN + " 人"
        + (bad ? "　——人数越界（队伍或预备生）" : "　——可以确认");
      confirmBtn.disabled = bad;
    };

    /* 单张成员卡：点击循环选择去向 */
    const makeBtn19 = (m, order) => {
      const b = this.el("button", "pick-btn", "");
      const CLS = Object.assign({ SII: "on-sii", NII: "on-nii", HII: "on-hii", X: "on-x", XII: "on-xii", FT: "on-ft", prep: "on-prep", idft: "on-drop" }, flag19 ? {} : null);
      if (flag19) CLS[flag19] = "on-prep";
      const labelOf = t => {
        if (t === "TEB48") return "留任 TEB48（台北）";
        if (t === "prep") return m.team === "PREP" ? "留任预备生" : (m.branchTeam === "TEB48" ? "→ 调往本部预备生" : "→ 预备生（PREP）");
        if (t === "idft") return "移籍 IDFT（训练生池）";
        if (t === flag19) return (m.status === "branch" && m.branchTeam === t) ? "★ 旗号留任" + t : "→ 旗号留任 " + t;
        if (BR.indexOf(t) >= 0) return (m.status === "branch" && m.branchTeam === t) ? "★ 留任" + t : "→ 发配 " + t;
        return (m.status === "active" && m.team === t) ? "留任 Team " + t : "→ Team " + t;
      };
      const paint = () => {
        Object.keys(CLS).forEach(k => { if (CLS[k]) b.classList.remove(CLS[k]); });
        const cur = assign[m.id];
        if (CLS[cur]) b.classList.add(CLS[cur]);
        const mark = m.branchTeam === "TEB48" ? "◆ " : m.status === "branch" ? "★ " : (m.team === "PREP" ? "☆ " : "");
        b.innerHTML = mark + m.name + '<span class="pb-team">' + labelOf(cur) + " · 人气" + (m.pop || 0) + "</span>";
      };
      b.onclick = () => {
        const idx = order.indexOf(assign[m.id]);
        assign[m.id] = order[(idx + 1) % order.length];
        paint(); refresh();
      };
      paint();
      return b;
    };

    /* 本部成员：按现队分节（预备生一并参编） */
    for (const t of ["SII", "NII", "HII", "X", "XII", "FT"]) {
      const list = pools.head.filter(m => m.team === t);
      if (!list.length) continue;
      grid.appendChild(this.el("div", "pick-section", "—— Team " + t + (t === "FT" ? "（解散·重新排队）" : t === "XII" && !keptXII ? "（解散·全员重编）" : "") + " ——"));
      const order = TEAMS.concat(BR, ["prep", "idft"]);
      for (const m of list) grid.appendChild(makeBtn19(m, order));
    }
    {
      const list = pools.head.filter(m => m.team === "PREP");
      if (list.length) {
        grid.appendChild(this.el("div", "pick-section", "—— 预备生（PREP）· 默认留任；可选入各队直接定队 ——"));
        const order = ["prep"].concat(TEAMS, BR, ["idft"]);
        for (const m of list) grid.appendChild(makeBtn19(m, order));
      }
    }
    if (pools.teb && pools.teb.length) {
      grid.appendChild(this.el("div", "pick-section", "—— TEB48 预备生（◆ 默认留任台北；可调往本部预备生）——"));
      const order = ["TEB48", "prep"];
      for (const m of pools.teb) grid.appendChild(makeBtn19(m, order));
    }
    if (pools.dissolved.length) {
      grid.appendChild(this.el("div", "pick-section", "—— 停运分团移交成员（★ 默认移籍 IDFT" + (flag19 ? "；其旗号团成员默认旗号留任" : "") + "）——"));
      const order = TEAMS.concat(BR, ["prep", "idft"]);
      for (const m of pools.dissolved) grid.appendChild(makeBtn19(m, order));
    }
    confirmBtn.onclick = () => this.showReorg19Captains(TEAMS, pools, assign, nar, onDone);
    c.appendChild(counter);
    c.appendChild(grid);
    c.appendChild(confirmBtn);
    this.modal(c);   // 不给关闭按钮——编制会必须完成
    refresh();
  },

  /* 二次组阁编制会 · 阶段二：队长队副任命（每队 1 队长必须 / 队副至多 1；现职仍在队内则预填） */
  showReorg19Captains(TEAMS, pools, assign, nar, onDone) {
    const st = Game.st;
    const byTeam = {}; TEAMS.forEach(t => { byTeam[t] = []; });
    for (const m of pools.head.concat(pools.dissolved)) {
      const t = assign[m.id];
      if (t && TEAMS.indexOf(t) >= 0) byTeam[t].push(m);
    }
    for (const t of TEAMS) byTeam[t].sort((a, b) => (b.pop || 0) - (a.pop || 0));
    const role = {};   // id → "cap" | "vice"
    /* 预填：现任队长/队副仍在该队 → 保留；无现职队长的队伍预填人气最高者 */
    for (const t of TEAMS) {
      const cap0 = byTeam[t].find(m => m.captain);
      const vice0 = byTeam[t].find(m => m.vice);
      if (cap0) role[cap0.id] = "cap";
      if (vice0) role[vice0.id] = "vice";
      if (!byTeam[t].some(m => role[m.id] === "cap")) {
        const top = byTeam[t][0];
        if (top) role[top.id] = "cap";
      }
    }
    const c = this.card("二次组阁编制会 · 队长队副任命",
      "点击成员卡片循环：未任 → 队长 → 队副 → 未任。每队必须任命一名队长，队副可选（结果在成员卡上显示徽标）");
    const counter = this.el("p", "modal-text", "");
    const grid = this.el("div", "pick-grid");
    const confirmBtn = this.el("button", "btn btn-primary modal-close", "公布新编制名单 →");
    confirmBtn.disabled = true;
    const refresh = () => {
      let bad = false;
      const parts = TEAMS.map(t => {
        const cap = byTeam[t].filter(m => role[m.id] === "cap").length;
        const vice = byTeam[t].filter(m => role[m.id] === "vice").length;
        const out = cap !== 1 || vice > 1;
        if (out) bad = true;
        return "Team " + t + (out ? " 队长⚠" : " ✔") + (vice ? "·副×" + vice : "");
      });
      counter.textContent = parts.join(" · ") + (bad ? "　——每队恰一名队长（队副至多一名）" : "　——可以公布");
      confirmBtn.disabled = bad;
    };
    for (const t of TEAMS) {
      grid.appendChild(this.el("div", "pick-section", "—— Team " + t + "（" + byTeam[t].length + " 人）——"));
      for (const m of byTeam[t]) {
        const b = this.el("button", "pick-btn", "");
        const paint = () => {
          b.classList.remove("on-cap", "on-vice");
          const r = role[m.id];
          if (r === "cap") b.classList.add("on-cap");
          if (r === "vice") b.classList.add("on-vice");
          b.innerHTML = m.name + '<span class="pb-team">' + (r === "cap" ? "队长" : r === "vice" ? "队副" : "点击任命") + " · 人气" + (m.pop || 0) + "</span>";
        };
        b.onclick = () => {
          if (role[m.id]) {
            delete role[m.id];
          } else {
            const hasCap = byTeam[t].some(x => role[x.id] === "cap");
            const hasVice = byTeam[t].some(x => role[x.id] === "vice");
            role[m.id] = !hasCap ? "cap" : (!hasVice ? "vice" : "cap");
          }
          const caps = byTeam[t].filter(x => role[x.id] === "cap");
          if (caps.length > 1) { const other = caps.find(x => x.id !== m.id); if (other) delete role[other.id]; }
          const vices = byTeam[t].filter(x => role[x.id] === "vice");
          if (vices.length > 1) { const other = vices.find(x => x.id !== m.id); if (other) delete role[other.id]; }
          paint(); refresh();
        };
        paint();
        grid.appendChild(b);
      }
    }
    confirmBtn.onclick = () => {
      const captains = {};
      for (const t of TEAMS) {
        captains[t] = { captain: null, vice: null };
        for (const m of byTeam[t]) {
          if (role[m.id] === "cap") captains[t].captain = m.id;
          if (role[m.id] === "vice") captains[t].vice = m.id;
        }
      }
      const res = Game.applyReorg19(assign, captains);
      if (res.tone === "blocked") { this.toast(res.text); return; }
      this.closeModal();
      this.renderGame();
      /* onDone：月末链回调——公布会 VN 播完后恢复链推进（行动触发的路径无 onDone） */
      this.playScene(res.vn, () => { this.renderGame(); if (onDone) onDone(); });
      this.toast(res.text);
    };
    c.appendChild(counter);
    c.appendChild(grid);
    c.appendChild(confirmBtn);
    this.modal(c);   // 不给关闭按钮——任命必须完成
    refresh();
  },

  /* 【2019 主线③】年度招新拍板窗：候选池 DATA.recruit2019（BEJ48 七期 8 人 + GNZ48 七期 4 人）。
     逐人循环选择：本部预备生 / 各分团预备生（仅保留的分团）/ 暂不招录。
     默认 = 考据归属分团；落地在 Game.applyRecruit19（assign 以姓名为键）。 */
  showRecruit19Picker(onDone) {
    const st = Game.st;
    const BR = ["BEJ48", "GNZ48"].concat(st.decisions.branch19Keep === "keep" ? ["SHY48", "CKG48"] : []);
    const pool = (DATA.recruit2019 || []).filter(r => !st.members.some(x => x.name === r.name));
    const assign = {};   // 姓名 → "PREP" | 分团id | "none"
    for (const r of pool) assign[r.name] = r.branch && BR.indexOf(r.branch) >= 0 ? r.branch : "PREP";

    const c = this.card("年度招新 · 归属拍板",
      "十二个名额，一个一个看。点击卡片循环选择去向：本部预备生 / 各分团预备生 / 暂不招录。"
      + "队伍归属一律为预备生——是金子，明年编制会上见。");
    const counter = this.el("p", "modal-text", "");
    const grid = this.el("div", "pick-grid");
    const confirmBtn = this.el("button", "btn btn-primary modal-close", "名单公布，招新收官 →");
    confirmBtn.disabled = true;

    const refresh = () => {
      const n = { PREP: 0 };
      for (const t of BR) n[t] = 0;
      let none = 0;
      for (const r of pool) {
        const a = assign[r.name];
        if (a === "none") none++;
        else if (a === "PREP") n.PREP++;
        else if (n[a] != null) n[a]++;
      }
      counter.textContent = "本部预备生 " + n.PREP + " · " + BR.map(t => t + " " + n[t]).join(" · ")
        + " · 暂不招录 " + none + "（共 " + pool.length + " 人）";
      confirmBtn.disabled = false;
    };

    const CLS = { PREP: "on-prep", BEJ48: "on-bej", GNZ48: "on-gnz", SHY48: "on-shy", CKG48: "on-ckg", none: "on-drop" };
    for (const r of pool) {
      const order = ["PREP"].concat(BR, ["none"]);
      const b = this.el("button", "pick-btn", "");
      const labelOf = a => a === "PREP" ? "→ 本部预备生" : a === "none" ? "暂不招录" : "→ " + a + " 预备生";
      const paint = () => {
        Object.keys(CLS).forEach(k => { if (CLS[k]) b.classList.remove(CLS[k]); });
        const cur = assign[r.name];
        if (CLS[cur]) b.classList.add(CLS[cur]);
        b.innerHTML = r.name + '<span class="pb-team">' + labelOf(cur) + " · " + r.gen + "</span>";
      };
      b.onclick = () => {
        const idx = order.indexOf(assign[r.name]);
        assign[r.name] = order[(idx + 1) % order.length];
        paint(); refresh();
      };
      paint();
      grid.appendChild(b);
    }
    confirmBtn.onclick = () => {
      const res = Game.applyRecruit19(assign);
      if (res.tone === "blocked") { this.toast(res.text); return; }
      this.closeModal();
      this.renderGame();
      this.playScene(res.vn, () => { this.renderGame(); if (onDone) onDone(); });
      this.toast(res.text);
    };
    c.appendChild(counter);
    c.appendChild(grid);
    c.appendChild(confirmBtn);
    this.modal(c);   // 不给关闭按钮——拍板必须完成
    refresh();
  },

  /* 【2019 主线①第四段】TEB48 派遣移籍决定窗：全团（非殿堂）点将 0~5 人，可以一个不派。
     去年点将出征鹅厂选秀的成员不在此列（封闭集训/限定团线承载）。
     落地在 Game.setTeb19Squad；确认后 TEB48 开业首演。 */
  showTeb19Picker() {
    const st = Game.st;
    const show18Set = Game.show18SquadNameSet(st);
    const pool = st.members.filter(m => m.status === "active" && !m.hall && m.team !== "HALL" && !show18Set.has(m.name))
      .sort((a, b) => (b.pop || 0) - (a.pop || 0));
    const picked = new Set();
    const c = this.card("TEB48 · 派遣移籍决定",
      "筹建的最后一步：是否派遣成员移籍台北，作为 TEB48 的创始骨干？全团至多 5 人——也可以一个都不派（日方出人、我们运营）。"
      + "被派遣者：人气+6 羁绊-6，移籍 TEB48（台湾分团标签页）"
      + (show18Set.size ? "\n（去年出征选秀的 " + show18Set.size + " 位成员正在封闭集训，不在候选之列）" : ""));
    const counter = this.el("p", "modal-text", "");
    const grid = this.el("div", "pick-grid");
    const confirmBtn = this.el("button", "btn btn-primary modal-close", "拍板，开业首演 →");
    const refresh = () => {
      counter.textContent = "已选 " + picked.size + " / 至多 5 人" + (picked.size ? "（可不选——确认即空派）" : "（可不选——确认即空派）");
    };
    for (const m of pool) {
      const b = this.el("button", "pick-btn", "");
      const paint = () => {
        b.classList.toggle("on", picked.has(m.id));
        b.innerHTML = m.name + '<span class="pb-team">' + (m.team === "PREP" ? "预备生" : "Team " + m.team) + " · 人气" + (m.pop || 0) + "</span>";
      };
      b.onclick = () => {
        if (picked.has(m.id)) { picked.delete(m.id); }
        else if (picked.size < 5) { picked.add(m.id); }
        else { this.toast("至多派遣 5 人——先取消一位再选"); return; }
        paint(); refresh();
      };
      paint();
      grid.appendChild(b);
    }
    confirmBtn.onclick = () => {
      const res = Game.setTeb19Squad([...picked]);
      this.closeModal();
      this.renderGame();
      this.playScene(res.vn, () => { this.renderGame(); });
      this.toast(res.text);
    };
    c.appendChild(counter);
    c.appendChild(grid);
    c.appendChild(confirmBtn);
    this.modal(c);   // 不给关闭按钮——拍板必须完成
    refresh();
  },

  /* 【2018 主线⑤】选秀派遣点将窗：全团（非殿堂）选 11 人；葛佳慧承诺 → 选 10 人+她自动占位 */
  showShow18Picker() {
    const st = Game.st;
    const autoGjh = st.decisions.gejiahui17 === "promise" && st.members.some(m => m.name === "葛佳慧" && m.status === "active");
    const need = autoGjh ? 10 : 11;
    const pool = st.members.filter(m => m.status === "active" && !m.hall && m.team !== "HALL" && m.pop != null);
    this.showMultiPick({
      title: "选秀派遣 · 点将" + need + "人",
      sub: "备战鹅厂选秀（主线⑤）——" + (autoGjh ? "葛佳慧依约自动占一席，再选 " + need + " 人" : "从全团非殿堂成员中选 11 人出征")
        + "；分团成员亦可上调（人气羁绊将在集训中提升）",
      pool: pool, count: need,
      confirmLabel: "名单敲定，封闭集训 →",
      cardInfo: m => (m.status === "branch" ? m.branchTeam + " · " : m.team + " · ") + "人气" + m.pop + (m.pwr != null ? " 实力" + m.pwr : ""),
      onConfirm: ids => {
        const res = Game.setShow18Squad(ids);
        this.renderGame();
        this.toast(res.text);
      },
    });
  },

  /* 【2019 复刻线】AKB48亚洲盛典（曼谷）七人点将窗：除 2018 选秀派遣成员外全团可点
     （本部+分团在籍、非殿堂）；生效逻辑在 engine.asiaFest19Squad。 */
  showAsiaFest19Picker(onDone) {
    const st = Game.st;
    const squadIds = (st.show18 && Array.isArray(st.show18.squad)) ? st.show18.squad : [];
    const pool = st.members.filter(m =>
      (m.status === "active" || m.status === "branch") && !m.hall && m.pop != null
      && squadIds.indexOf(m.id) < 0)
      .sort((a, b) => (b.pop || 0) - (a.pop || 0));
    this.showMultiPick({
      title: "AKB48亚洲盛典 · 曼谷远征 点将7人",
      sub: "史上第一次全亚洲团体大集结——三月末，曼谷。选秀派遣成员备战在即不可抽调，其余在籍成员（含分团）皆可点将",
      pool: pool, count: 7,
      confirmLabel: "名单敲定，办理签证 →",
      cardInfo: m => (m.status === "branch" ? m.branchTeam + " · " : m.team + " · ") + "人气" + m.pop + (m.pwr != null ? " 实力" + m.pwr : ""),
      onConfirm: ids => {
        const res = Game.asiaFest19Squad(ids);
        this.renderGame();
        this.toast(res.text);
        if (onDone) onDone();
      },
    });
  },

  /* 【2018 通用】《国风美少年》内推名额：全团在籍成员（非殿堂）单人点将；
     生效逻辑在 engine.guofeng18Pick。 */
  showGuofeng18Picker(onDone) {
    const st = Game.st;
    const pool = st.members.filter(m => (m.status === "active" || m.status === "branch") && !m.hall && m.pop != null)
      .sort((a, b) => (b.pop || 0) - (a.pop || 0));
    this.showMultiPick({
      title: "《国风美少年》· 内推名额 点将1人",
      sub: "免海选直进录制——全团在籍成员（含分团，非殿堂）皆可推；谁去，谁的国风舞台首秀就成了",
      pool: pool, count: 1,
      confirmLabel: "名额敲定 →",
      cardInfo: m => (m.status === "branch" ? m.branchTeam + " · " : m.team + " · ") + "人气" + m.pop + (m.pwr != null ? " 实力" + m.pwr : ""),
      onConfirm: ids => {
        const res = Game.guofeng18Pick(ids[0]);
        this.renderGame();
        this.toast(res.text);
        if (onDone) onDone();
      },
    });
  },

  /* 【2026·12月】浙江卫视录制顶替单人点将（曹可甜缺勤·延迟录制案承接）：
     候选池 Game.cktSub26Pool（除曹可甜外在籍可外派·非殿堂·非影视部）。 */
  showCkt26SubPicker(onDone) {
    const pool = Game.cktSub26Pool().sort((a, b) => (b.pop || 0) - (a.pop || 0));
    this.showMultiPick({
      title: "浙江卫视录制 · 顶替人选 点将1人",
      sub: "录制延迟一场，名单空出的位置需要一人顶上——除曹可甜外全团在籍成员（非殿堂·非影视部）皆可点",
      pool: pool, count: 1,
      confirmLabel: "人选敲定 →",
      cardInfo: m => (m.status === "branch" ? m.branchTeam + " · " : m.team + " · ") + "人气" + m.pop + (m.pwr != null ? " 实力" + m.pwr : ""),
      onConfirm: ids => {
        const res = Game.ckt26SubPick(ids[0]);
        this.renderGame();
        this.toast(res.text);
        if (onDone) onDone();
      },
    });
  },

  /* 【2016·NⅢ舞蹈教师风波（用户口径 2027-01-02）】替换教师点将窗：候选=可任教
     舞蹈的基础教师+成员教师（Game.zjy16TeacherPool 已排除原任）；原任非外聘时
     附加「外聘」选项（原任外聘 → 不能再聘，不展示）；未配置时必须配置（无清空）。 */
  /* 【2016.8·分团三队公演安排（用户口径 2027-01-02）】Team Z / Team J 各选一套
     2016 复刻线本部公演（候选本部五套含 XII《剧场女神》；不能与同分团已定公演
     重复——Team Z 排除《我的太阳》《剧场女神》，Team J 排除《剧场女神》，
     重复候选灰禁标注原因）；双排单选各一点 + 确认（低点击口径）。 */
  showBrStage16Picker(onDone) {
    const st = Game.st;
    const pool = Game.brStage16Pool(st);
    const exZ = Game.brStage16Excl(st, "GNZ48");
    const exJ = Game.brStage16Excl(st, "BEJ48");
    const pick = { Z: null, J: null };
    const c = this.card("分团三队 · 公演安排",
      "广州 Team Z / 北京 Team J 各选一套 2016 复刻线公演——不能与同分团已定公演重复（广州已定：" + exZ.join("、") + "；北京已定：" + exJ.join("、") + "）。");
    const grid = this.el("div", "pick-grid");
    const confirmBtn = this.el("button", "btn btn-primary modal-close", "公演敲定 →");
    confirmBtn.disabled = true;
    const refresh = () => { confirmBtn.disabled = !(pick.Z && pick.J); };
    const addBtn = (label, sub, hq, side, blocked) => {
      const b = this.el("button", "pick-btn", "");
      b.dataset.name = label;
      b.setAttribute("data-side", side);
      b.innerHTML = label + '<span class="pb-team">' + sub + "</span>";
      if (blocked) { b.disabled = true; b.title = "与同分团已定公演重复，不可选"; }
      else b.onclick = () => {
        pick[side] = hq;
        grid.querySelectorAll('[data-side="' + side + '"]').forEach(x => x.classList.remove("on"));
        b.classList.add("on");
        refresh();
      };
      grid.appendChild(b);
    };
    for (const p of pool)
      addBtn("Team Z ·《" + p.name + "》", "广州 · 复刻 Team " + p.hq + " 套（" + p.units.length + " 曲）", p.hq, "Z", exZ.indexOf(p.name) >= 0);
    for (const p of pool)
      addBtn("Team J ·《" + p.name + "》", "北京 · 复刻 Team " + p.hq + " 套（" + p.units.length + " 曲）", p.hq, "J", exJ.indexOf(p.name) >= 0);
    refresh();
    confirmBtn.onclick = () => {
      this.closeModal();
      const res = Game.brStage16Assign(pick.Z, pick.J);
      this.renderGame();
      this.toast(res.text);
      if (onDone) onDone();
    };
    c.appendChild(grid);
    c.appendChild(confirmBtn);
    this.modal(c);
  },

  showZjy16TPicker(onDone) {
    const st = Game.st;
    const pool = Game.zjy16TeacherPool(st);
    const zuo = st.members.find(m => m.name === "左婧媛" && m.status === "branch");
    const tk = zuo ? Game.staffTeamKey(zuo) : "GNZ48-NIII";
    const cur = Game.staffSlotInfo(st, tk, "da");
    const curName = cur && (cur.src === "base" || cur.src === "member") ? cur.name
      : cur && cur.src === "hire" ? "外聘老师" : "未配置（默认带训教师）";
    const canHire = !(cur && cur.src === "hire");
    const c = this.card("Team NIII · 新任舞蹈教师 点将1位",
      "原任：" + curName + "——新教师不能与原先相同；此前未配置则必须配置。带教上限：一名老师最多 " + Game.STAFF_TEAM_CAP + " 队。");
    const picked = new Set();
    const counter = this.el("p", "modal-text", "已选 0 / 1");
    const grid = this.el("div", "pick-grid");
    const confirmBtn = this.el("button", "btn btn-primary modal-close", "人选敲定 →");
    confirmBtn.disabled = true;
    const refresh = () => {
      counter.textContent = "已选 " + picked.size + " / 1" + (picked.size === 1 ? "　✔ 可以确认" : "　（点击卡片选择）");
      confirmBtn.disabled = picked.size !== 1;
    };
    const addBtn = (label, sub, key) => {
      const b = this.el("button", "pick-btn", "");
      b.dataset.name = label;
      b.innerHTML = label + '<span class="pb-team">' + sub + "</span>";
      b.onclick = () => {
        if (picked.has(key)) { picked.delete(key); b.classList.remove("on"); }
        else { picked.clear(); grid.querySelectorAll(".on").forEach(x => x.classList.remove("on")); picked.add(key); b.classList.add("on"); }
        refresh();
      };
      grid.appendChild(b);
    };
    for (const p of pool) {
      addBtn(p.name, "随堂加成 +" + p.bonus + (p.member ? " · 成员教师（按舞蹈折算）" : " · 基础教师") + " · 已带 " + Game.staffTeacherLoad(st, p.key) + "/" + Game.STAFF_TEAM_CAP + " 队", p.key);
    }
    if (canHire) addBtn("外聘舞蹈老师", "随堂加成 +" + Game.STAFF_HIRE_BONUS + " · 月费 " + Game.STAFF_HIRE_FEE + " 万 · 不占带教名额", "hire");
    refresh();
    confirmBtn.onclick = () => {
      this.closeModal();
      const res = Game.zjy16TeacherAssign([...picked][0]);
      this.renderGame();
      this.toast(res.text);
      if (onDone) onDone();
    };
    c.appendChild(counter);
    c.appendChild(grid);
    c.insertBefore(this.pickSearchBox(grid), grid);   // 成员教师入池后候选可达十几人：姓名搜索框（AGENTS 点将窗规范）
    c.appendChild(confirmBtn);
    this.modal(c);
  },

  /* 【全线通用·工作人员配置（用户口径 2027-01-02）】为各队配置舞蹈老师/声乐老师：
     基础教师马跃/小朱（舞蹈·免费随堂，加成最多/次之）；殿堂偶像与毕业安置留任者
     （续约丝芭签约/转任工作人员——非影视部、非荣誉毕业生）可任教（加成按成员卡
     对应能力折算）；外聘老师加成最低（月费 STAFF_HIRE_FEE 万/项·月，计入月末支出）。
     配置即时生效、不耗行动点（同 dorm 管理窗口径）；同教师可任教多队。 */
  showStaffPicker() {
    const st = Game.st;
    const c = this.card("工作人员配置",
      "为各队配置舞蹈老师/声乐老师——配置即时生效（不耗行动点）。马跃/小朱随堂指导（免费·舞蹈）；殿堂偶像与毕业安置留任成员可任教（加成按成员卡能力折算）；外聘老师加成最低（月费 " + Game.STAFF_HIRE_FEE + " 万/项）。");
    const grid = this.el("div", "pick-grid");
    for (const tk of Game.staffTeams(st)) {
      for (const sk of ["da", "vo"]) {
        const slot = Game.staffSlotInfo(st, tk, sk);
        const b = this.el("button", "pick-btn", "");
        b.dataset.name = Game.staffTeamName(tk);
        b.innerHTML = Game.staffTeamName(tk) + '<span class="pb-team">'
          + (sk === "da" ? "舞蹈老师" : "声乐老师") + "："
          + (slot ? slot.name + "（随堂加成 +" + slot.bonus + (slot.src === "hire" ? "·月费 " + Game.STAFF_HIRE_FEE + " 万" : "") + "）" : "未配置")
          + "</span>";
        b.onclick = () => { this.closeModal(); this.showStaffSlotPicker(tk, sk); };
        grid.appendChild(b);
      }
    }
    c.appendChild(grid);
    c.insertBefore(this.pickSearchBox(grid), grid);   // 队伍多：名称搜索框（AGENTS 点将窗规范）
    const hired = Game.staffHireCost(st);
    if (hired > 0) {
      c.appendChild(this.el("div", "quest-detail", "当前外聘月费合计 " + Math.round(hired * 10) / 10 + " 万/月（计入月末支出）。"));
    }
    const cancel = this.el("button", "btn btn-ghost modal-close", "配置完成（关闭）");
    cancel.onclick = () => this.closeModal();
    c.appendChild(cancel);
    this.modal(c);
  },

  /* 单槽位选师窗：外聘/清空置顶 + 基础教师（仅对应项）+ 成员教师池（姓名搜索框） */
  showStaffSlotPicker(teamKey, sk) {
    const st = Game.st;
    const skName = sk === "da" ? "舞蹈" : "声乐";
    const cur = Game.staffSlotInfo(st, teamKey, sk);
    const c = this.card("配置 " + Game.staffTeamName(teamKey) + " · " + skName + "老师",
      "随堂教师对应该项一对一特训的叠加加成；全团特训不受影响。");
    c.appendChild(this.el("div", "quest-detail",
      "当前：" + (cur ? cur.name + "（随堂加成 +" + cur.bonus + (cur.src === "hire" ? "·月费 " + Game.STAFF_HIRE_FEE + " 万" : "") + "）" : "未配置（特训为基础 +2）")));
    const grid = this.el("div", "pick-grid");
    const pick = npcKey => {
      this.closeModal();
      const res = Game.staffAssign(st, teamKey, sk, npcKey);
      this.renderGame();
      this.toast(res.text);
      this.showStaffPicker();   // 回到配置总览（连续配置多槽）
    };
    const bh = this.el("button", "pick-btn", "");
    bh.innerHTML = "外聘" + skName + "老师<span class=\"pb-team\">随堂加成 +" + Game.STAFF_HIRE_BONUS + " · 月费 " + Game.STAFF_HIRE_FEE + " 万</span>";
    bh.onclick = () => pick("hire");
    grid.appendChild(bh);
    const bc = this.el("button", "pick-btn", "");
    bc.innerHTML = "清空该槽位<span class=\"pb-team\">回到无随堂加成（特训基础 +2）</span>";
    bc.onclick = () => pick(null);
    grid.appendChild(bc);
    for (const p of Game.staffPool(st)) {
      /* 【用户口径 2027-01-02】一名老师最多带 3 队（STAFF_TEAM_CAP）：
         按钮标注当前带教数 N/3，满编且非本槽现任 → 灰禁 */
      const load = p.key === "hire" ? 0 : Game.staffTeacherLoad(st, p.key, teamKey);
      const full = p.key !== "hire" && load >= Game.STAFF_TEAM_CAP
        && !(cur && cur.key === p.key);
      const loadTag = p.key === "hire" ? "" : " · 已带 " + load + "/" + Game.STAFF_TEAM_CAP + " 队";
      if (p.member) {
        const card = p.card;
        const ability = card.skills && card.skills[sk] != null ? card.skills[sk] : (card.pwr != null ? card.pwr : null);
        const where = card.status === "left" ? "丝芭签约艺人" : card.status === "staff" ? "工作人员" : card.hall ? "荣誉殿堂" : "";
        const b = this.el("button", "pick-btn", "");
        b.dataset.name = p.name;
        b.innerHTML = p.name + '<span class="pb-team">' + where
          + " " + skName + (ability != null ? " " + ability : "") + " · 随堂加成 +" + Game.staffMemberBonus(card, sk) + loadTag + "</span>";
        if (full) { b.disabled = true; b.title = p.name + " 已任教 " + Game.STAFF_TEAM_CAP + " 支队伍（上限 3 队）"; }
        b.onclick = () => pick(p.key);
        grid.appendChild(b);
      } else if (p.sk === sk) {
        const b = this.el("button", "pick-btn", "");
        b.dataset.name = p.name;
        b.innerHTML = p.name + '<span class="pb-team">随堂教师 · 随堂加成 +' + p.bonus + loadTag + "</span>";
        if (full) { b.disabled = true; b.title = p.name + " 已任教 " + Game.STAFF_TEAM_CAP + " 支队伍（上限 3 队）"; }
        b.onclick = () => pick(p.key);
        grid.appendChild(b);
      }
    }
    c.appendChild(grid);
    c.insertBefore(this.pickSearchBox(grid), grid);   // 教师池随年限增长：姓名搜索框（AGENTS 规范）
    const back = this.el("button", "btn btn-ghost modal-close", "返回总览");
    back.onclick = () => this.showStaffPicker();
    c.appendChild(back);
    this.modal(c);
  },

  /* 【2019 通用】双选秀邀约点将窗：鹅厂选秀第三季（key="T"）/ 爱奇艺选秀第二季（key="I"）。
     除成团成员（2018 限定团，status="rest"）外全团可点（含分团、非殿堂）；
     两家都参加时 excludeIds 传入首批名单，避免同一人连轴两班集训；
     结算逻辑在 engine.show19Squad / engine.show19Finalize。 */
  showShow19Picker(key, excludeIds, onDone) {
    const st = Game.st;
    const info = key === "T"
      ? { name: "鹅厂选秀第三季 · 女团季", sub: "去年那批孩子的成色，平台记着呢——七个正式名额，封闭集训即刻启动" }
      : { name: "爱奇艺选秀第二季", sub: "新平台的第二次邀请——七个正式名额，封闭集训即刻启动" };
    const pool = st.members.filter(m =>
      (m.status === "active" || m.status === "branch") && !m.hall && m.pop != null
      && (excludeIds || []).indexOf(m.id) < 0)
      .sort((a, b) => (b.pop || 0) - (a.pop || 0));
    this.showMultiPick({
      title: info.name + " · 派遣点将7人",
      sub: info.sub + "——除 2018 成团成员外全团可点（含分团）",
      pool: pool, count: 7,
      confirmLabel: "名单敲定，封闭集训 →",
      cardInfo: m => (m.status === "branch" ? m.branchTeam + " · " : m.team + " · ") + "人气" + m.pop + (m.pwr != null ? " 实力" + m.pwr : ""),
      onConfirm: ids => {
        const picked = Game.show19Squad(key, ids);
        this.renderGame();
        this.toast(info.name + "派遣名单敲定（" + picked.names.length + " 人）");
        if (onDone) onDone(picked);
      },
    });
  },

  /* 【2019 通用】双选秀邀约·二选一窗：先定平台，再进七人点将窗。 */
  showShow19OnePicker(onDone) {
    const c = this.card("双选秀邀约 · 二选一", "两个平台只能接一家——镜头资源、档期与集训周期都要算进去。总监，去哪家？");
    const box = this.el("div", "vn-choices");
    const go = key => {
      this.closeModal();
      this.showShow19Picker(key, null, picked => {
        const res = Game.show19Finalize("one", key, picked);
        this.renderGame();
        this.toast(res.text);
        if (onDone) onDone();
      });
    };
    const bt = this.el("button", "vn-choice", "鹅厂选秀第三季（女团季）——去年的成功让对方开价更诚意，热度盘子更大");
    bt.onclick = e => { e.stopPropagation(); go("T"); };
    const bi = this.el("button", "vn-choice", "爱奇艺选秀第二季——竞争相对温和，镜头更集中");
    bi.onclick = e => { e.stopPropagation(); go("I"); };
    box.appendChild(bt); box.appendChild(bi);
    c.appendChild(box);
    this.modal(c);
  },

  showMemberPicker() {
    const c = this.card("走访成员", "选择一位成员谈心（羁绊+12 士气+3 叶盛负担-8；分团成员为巡访）");
    const grid = this.el("div", "pick-grid");
    /* v0.11.10：分团成员（branch）一并可选——移籍分团不中断羁绊培养 */
    const pool = Game.st.members.filter(m => m.status === "active" || m.status === "branch");
    for (const m of pool.slice().sort((a, b) => b.bond - a.bond)) {
      const b = this.el("button", "pick-btn", "");
      b.dataset.name = m.name;
      const teamLabel = m.status === "branch" ? (m.branchLabel || m.branchTeam || m.team) : m.team;   // 两形态规范：标注自带分团名
      b.innerHTML = m.name + '<span class="pb-team">' + teamLabel + " · 羁绊" + m.bond + "</span>";
      b.onclick = () => {
        this.closeModal();
        const res = Game.doAction("visit", { memberId: m.id });
        if (!res) return;
        this.renderGame();
        if (res.vn) this.playScene(res.vn, () => { this.renderGame(); this.toast(res.text); });
        else { this.toast(res.text); this.renderGame(); }
      };
      grid.appendChild(b);
    }
    c.appendChild(grid);
    c.insertBefore(this.pickSearchBox(grid), grid);   // 候选人多：姓名搜索框（规范见 AGENTS.md 点将窗节）
    const cancel = this.el("button", "btn btn-ghost modal-close", "先不聊了（不消耗行动）");
    cancel.onclick = () => this.closeModal();
    c.appendChild(cancel);
    this.modal(c);
  },

  onMonthEnd() {
    const st = Game.st;
    /* 【2024 主线二·底线月份】比拼未满场次时不允许过月（endMonth 引擎层另有兑底） */
    const hxBlock = Game.hx24DeadlineBlock ? Game.hx24DeadlineBlock() : null;
    if (hxBlock) { this.toast(hxBlock); return; }
    /* 【2024 主线四·总选月门禁】主线④第一步未完成不允许推进到总选月（endMonth 兑底另有） */
    const talkGate = Game.ge24TalkGate ? Game.ge24TalkGate() : null;
    if (talkGate) { this.toast(talkGate); return; }
    if (st.ap > 0 && !confirm("本月还有 " + st.ap + " 点行动力，确定提前进入月末结算？")) return;
    const steps = Game.endMonth();
    this.playSteps(steps, () => {
      if (st.month >= 12) return;          // 12月由结局步骤接管
      Game.advanceMonth();
      const startSteps = Game.monthStart();
      this.playSteps(startSteps, () => this.renderGame());
    });
  },

  /* ---------------- 成员页 ---------------- */

  /* 【分团队伍页·用户口径】分团页签拆分：把 teams 中的分团页签（键 = 分团名）替换为——
     ① 分团队伍页：建制队复合键 "分团-队"（如 "BEJ48-B"），标签 "BEJ48 TeamB"（两形态规范）；
     ② 纯番号预备生队伍页：分团键（如 "BEJ48"），标签 "BEJ48（预备生）"（预备生/保旗/无编制层）。
     建制队页按在册成员动态生成（未分队页签不占位）；分团无任何在册成员时保留纯番号页
     （兼容分团未官宣/未开业时期展示），磨合度按页分算（engine chemKeyOf 同源）。 */
  expandBranchTabs(teams) {
    const st = Game.st;
    const out = [];
    for (const [k, label] of teams) {
      if (!Game.BRANCH_STAGE_TEAMS[k]) { out.push([k, label]); continue; }
      const subs = [];
      let pure = false;
      for (const m of st.members) {
        if (m.status !== "branch" || m.branchTeam !== k) continue;
        const s = Game.branchStageSubOf(m);
        if (s) { if (subs.indexOf(s) < 0) subs.push(s); }
        else pure = true;
      }
      for (const s of subs) out.push([k + "-" + s, k + " Team" + s]);
      if (pure || !subs.length) out.push([k, k + "（预备生）"]);
    }
    return out;
  },

  renderMembers() {
    const st = Game.st;
    const filter = this.$("team-filter");
    const subWrap = this.$("team-subfilter");
    filter.innerHTML = "";
    subWrap.innerHTML = "";
    /* ======================================================================
       【成员看板二级分页（用户口径 2026-12-19）】不再按年代线硬拼扁平页签
       （此前 2016/2024/2025 混用同一份清单、各线口径不一致且分团页签过挤）。
       一级分组：全部 / 本部 / 各分团（动态）/ 特殊状态页（动态），全部按成员在册
       动态派生——分团存续（成员卡任意状态命中 branchTeam/team 即显示）、特殊页
       （非空才显示）随年代线自动增减；本部队伍由 headTeams/在册成员动态拼装
       （XII 保留/解散、FT 组建/裁撤自动进出）。
       二级页签：本部组 = 本部各队 + 预备生；分团组 = expandBranchTabs 拆分
       （建制队复合键 "分团-队" + 纯番号预备生页，磨合度按页分算 chemKeyOf 同源）。
       特殊页（殿堂/影视部/IDFT/暂休/荣誉毕业生/丝芭传媒/工作人员/已离团）为
       一级直入页（无二级）。 */
    const has = fn => st.members.some(fn);
    const HQ_KEYS = ["SII", "NII", "HII", "X", "XII", "FT"];
    const hq = HQ_KEYS.filter(t => has(m => m.status === "active" && m.team === t));
    if (has(m => m.status === "active" && m.team === "PREP")) hq.push("PREP");
    const BR_CAND = ["BEJ48", "GNZ48", "SHY48", "CKG48", "TEB48", "CGT48", "WHN48"];
    const brShown = BR_CAND.filter(b => has(m => m.branchTeam === b || m.team === b));
    const SP = [
      ["HALL", "荣誉殿堂", m => m.hallIdol],
      ["film", "影视部", m => m.film],
      ["idft", "IDFT", m => m.status === "idft"],
      ["rest", "暂休", m => m.status === "rest"],
      ["honorGrad", "荣誉毕业生", m => m.honorGrad],
      ["siba", "丝芭传媒", m => m.siba],
      ["staff", "工作人员", m => m.status === "staff"],
      ["left", "已离团", m => m.status === "left"],
    ];
    const spShown = SP.filter(([k, , fn]) => has(fn));
    /* 一级分组清单（第三元 = 直入筛选键：null 表示该组需二级选择） */
    const groups = [["all", "全部", "all"]];
    if (hq.length) groups.push(["__HQ__", "本部", null]);
    for (const b of brShown) groups.push([b, b, null]);
    for (const [k, label] of spShown) groups.push([k, label, k]);
    /* 跨年/分团解散后失效的分组自动回落（存档兼容）；组内失效页在二级段兜底 */
    if (!groups.some(g => g[0] === this._memberGroup)) { this._memberGroup = "all"; this._memberFilter = "all"; }
    for (const [k, label] of groups) {
      const chip = this.el("button", "tf-chip tf-l1" + (this._memberGroup === k ? " on" : ""), label);
      chip.onclick = () => {
        this._memberGroup = k;
        if (this._memberGroup === "__HQ__") this._memberFilter = hq[0];
        else if (brShown.indexOf(this._memberGroup) >= 0) this._memberFilter = this.expandBranchTabs([[this._memberGroup, this._memberGroup]])[0][0];
        else this._memberFilter = k;   // 全部 / 特殊页直入
        this.renderMembers();
      };
      filter.appendChild(chip);
    }
    /* 二级页签（本部/分团组）：列出该组可选页 */
    if (this._memberGroup === "__HQ__" || brShown.indexOf(this._memberGroup) >= 0) {
      const subs = this._memberGroup === "__HQ__"
        ? hq.map(t => [t, t === "PREP" ? "预备生" : t])
        : this.expandBranchTabs([[this._memberGroup, this._memberGroup]]);
      /* 失效兜底：当前筛选键不在该组可选页内（跨年裁撤等）→ 选第一页 */
      if (!subs.some(([k]) => k === this._memberFilter)) this._memberFilter = subs[0][0];
      for (const [k, label] of subs) {
        const chip = this.el("button", "tf-chip tf-l2" + (this._memberFilter === k ? " on" : ""), label);
        chip.onclick = () => { this._memberFilter = k; this.renderMembers(); };
        subWrap.appendChild(chip);
      }
      subWrap.hidden = false;
    } else subWrap.hidden = true;
    const list = this.$("member-list");
    list.innerHTML = "";
    let members = st.members.slice();
    const isBranchTab = ["BEJ48", "GNZ48", "CKG48", "SHY48", "CGT48", "WHN48", "TEB48"].includes(this._memberFilter);
    const brPage = Game.stageKeyBranch(this._memberFilter);   // 分团队伍页复合键（如 "BEJ48-B"）
    /* 「全部」= 全部在册（active + 暂休）；已离团、IDFT、分团另有独立页签 */
    if (this._memberFilter === "all") members = members.filter(m => m.status === "active" || m.status === "rest" || m.status === "staff");
    else if (brPage)
      /* 分团队伍页：该分团该建制队的在册分团成员 */
      members = members.filter(m => m.status === "branch" && m.branchTeam === brPage.branch && Game.branchStageSubOf(m) === brPage.sub);
    else if (isBranchTab)
      /* 纯番号预备生队伍页：该分团未分队层（分团预备生/保旗/无队伍编制） */
      members = members.filter(m => m.status === "branch" && m.branchTeam === this._memberFilter && !Game.branchStageSubOf(m));
    else if (this._memberFilter === "rest") members = members.filter(m => m.status === "rest");
    else if (this._memberFilter === "honorGrad") members = members.filter(m => m.honorGrad);   // 荣誉毕业生（2020 一期生毕业分类）
    else if (this._memberFilter === "siba") members = members.filter(m => m.siba);             // 丝芭传媒（续约成功/转岗分类）
    else if (this._memberFilter === "idft") members = members.filter(m => m.status === "idft");
    else if (this._memberFilter === "left") members = members.filter(m => m.status === "left");
    else if (this._memberFilter === "HALL") members = members.filter(m => m.hallIdol);   // 荣誉殿堂：仅总选连霸成员（v0.14.9 分类拆分）
    else if (this._memberFilter === "film") members = members.filter(m => m.film);       // 影视部：经事件转入影视发展的艺人
    else members = members.filter(m => m.team === this._memberFilter && m.status === "active");

    Game.syncTeams(st);   // 【v0.13.0】刷新磨合度（本月内发生的组阁/移籍/升格等立即反映）
    members.sort((a, b) => b.pop - a.pop);
    /* 【v0.13.0】队伍磨合度头卡：队伍标签页（本部各队/预备生/分团）置顶展示 */
    if (st.chem && st.chem[this._memberFilter] != null) {
      const chem = st.chem[this._memberFilter];
      const stable = st.chemStable[this._memberFilter] || 0;
      const label = Game.chemLabel(this._memberFilter) || this._memberFilter;
      const low = chem < Game.REL_CHEM_LOW;
      const chemNote = stable >= 3
        ? "稳定运营 · 连续 " + stable + " 个月无人员变动，每月磨合 +1"
        : stable >= 1
          ? "磨合期 · " + stable + " 个月无人员变动（满 3 个月起每月 +1）"
          : "刚经历人员变动，磨合度已按现成员重算";
      const head = this.el("div", "team-chem" + (low ? " low" : ""), "");
      head.innerHTML = "<div class='tc-top'><b>" + label + " · 队伍磨合度</b><span>" + chem + " / 100</span></div>"
        + "<div class='tc-bar'><i style='width:" + chem + "%'></i></div>"
        + "<div class='tc-note'>" + chemNote + (low ? " · 磨合过低，队内关系每月随机磨损" : "") + "</div>";
      list.appendChild(head);
    }
    for (const m of members) {
      const isBranch = m.status === "branch";
      const isHall = m.team === "HALL" || m.hall;             // HALL 在册（殿堂/影视部机制位）
      const badgeTeam = isBranch ? m.branchTeam : m.team;   // 分团成员显示分团队徽
      const badgeText = badgeTeam === "HALL" ? (m.film ? "影视部" : "荣誉殿堂") : badgeTeam;
      const card = this.el("div", "member-card" + (m.status === "left" ? " mc-left" : isBranch ? " mc-branch" : m.hall ? " mc-hall" : "") + " mc-click");
      card.title = "点击查看成员详情";
      card.onclick = () => this.showMemberDetail(m);   // 【成员属性系统 v2】点击查看详情
      const picSrc = this.portraitSrc(m);
      if (picSrc) {
        const img = document.createElement("img");
        img.className = "mc-portrait";
        img.src = picSrc;
        img.alt = m.name;
        img.onerror = () => img.remove();          // 图片缺失时自动隐藏，不占位
        card.appendChild(img);
      }
      const nameRow = this.el("div", "mc-name", "");
      nameRow.appendChild(this.el("span", "team-badge tb-" + badgeTeam, badgeText));
      nameRow.appendChild(document.createTextNode(m.name));
      if (m.hall) nameRow.appendChild(this.el("span", "mc-flag", "殿堂"));
      if (m.honorGrad) nameRow.appendChild(this.el("span", "mc-flag", "荣誉毕业生"));   // 2020 一期生毕业分类
      if (m.siba) nameRow.appendChild(this.el("span", "mc-flag", "丝芭传媒"));         // 续约成功/转岗分类
      if (m.captain) nameRow.appendChild(this.el("span", "mc-flag", "队长"));
      else if (m.vice) nameRow.appendChild(this.el("span", "mc-flag", "副队"));
      else if (m.sub) nameRow.appendChild(this.el("span", "mc-flag", "替补"));   // 2018 组阁：每队主力16+替补4
      card.appendChild(nameRow);
      /* 2026 分团成员为简卡：仅姓名 + 队伍标注（用户要求），无人气/羁绊条 */
      const simple = isBranch && !m.pop && !m.bond;
      const metaText = (m.gen || "")
        + (isBranch ? " · " + (m.branchLabel || m.branchTeam || "") : "")   // 两形态规范：标注自带分团名
        + (m.hallIdol ? " · 荣誉殿堂" : "")            // 总选连霸升堂（v0.14.9 分类拆分）
        + (m.ztc ? " · 总团长" : "")                   // 2024 总选改革：冠军转任总团长（在籍不参选，工资照计）
        + (m.film ? " · 影视部" : "")                  // 事件转入影视发展
        + (m.honorGrad ? " · 荣誉毕业生" : "")
        + (m.siba ? " · 丝芭传媒" : "")
        + (!isBranch ? (m.status === "rest" ? " · 暂休" : m.status === "idft" ? " · IDFT" : m.status === "staff" ? " · 工作人员" : m.status === "left" ? " · 已离团" : "") : "")
        + (!isBranch && m.note && m.status !== "active" ? " · " + m.note : "");
      card.appendChild(this.el("div", "mc-meta", metaText));
      if (simple) { list.appendChild(card); continue; }
      const popBar = this.el("div", "mc-bar pop"); popBar.innerHTML = "<i style=\"width:" + m.pop + "%\"></i>";
      card.appendChild(this.el("div", "mc-bar-label", [this.el("span", "", "人气"), this.el("span", "", m.pop)]));
      card.appendChild(popBar);
      /* 实力条（2017 线：成员卡新增实力计数） */
      if (m.pwr != null) {
        const pwrBar = this.el("div", "mc-bar pop"); pwrBar.innerHTML = "<i style=\"width:" + m.pwr + "%;background:#6fd7ff\"></i>";
        card.appendChild(this.el("div", "mc-bar-label", [this.el("span", "", "实力"), this.el("span", "", m.pwr)]));
        card.appendChild(pwrBar);
      }
      if (m.status === "active") {
        const bondBar = this.el("div", "mc-bar bond"); bondBar.innerHTML = "<i style=\"width:" + m.bond + "%\"></i>";
        card.appendChild(this.el("div", "mc-bar-label", [this.el("span", "", "羁绊"), this.el("span", "", m.bond)]));
        card.appendChild(bondBar);
      }
      /* 【v0.13.0】队友关系（预备生时期不计成员关系）：展示交情最好的三位同队成员 */
      const tk = Game.teamKeyOf(m);
      if (tk && tk !== "PREP") {
        const rels = st.members
          .filter(x => x.id !== m.id && Game.teamKeyOf(x) === tk)
          .map(x => ({ name: x.name, v: Game.relGet(st, m.id, x.id) }))
          .filter(r => r.v != null)
          .sort((a, b) => b.v - a.v)
          .slice(0, 3);
        if (rels.length) card.appendChild(this.el("div", "mc-rels", "队友关系：" + rels.map(r => r.name + " " + r.v).join(" · ")));
      }
      list.appendChild(card);
    }
  },

  /* 成员立绘：assets/image/portraits/<id>.jpg（与 Maker 移植线同一套素材）；无立绘返回 null */
  portraitSrc(m) {
    const ids = [m.id];
    if (m.id === "yangbingyi26") ids.push("yangbingyi");   // 2026 线同一年代卡共用一套立绘
    for (const id of ids) {
      if (PORTRAITS[id]) return "assets/image/portraits/" + PORTRAITS[id] + ".jpg";
    }
    return null;
  },

  /* 【成员属性系统 v2】成员详情弹窗（点击成员卡查看）：
     原成员卡内容 + 四维技能（唱功/舞蹈/MC/演技）+ 历史最高总选排名 + 失格值。 */
  showMemberDetail(m) {
    const st = Game.st;
    const c = this.card(m.name, (m.gen || "") + (m.captain ? " · 队长" : m.vice ? " · 副队长" : ""));
    const picSrc = this.portraitSrc(m);
    if (picSrc) {
      const img = document.createElement("img");
      img.className = "mc-portrait";
      img.src = picSrc;
      img.alt = m.name;
      img.onerror = () => img.remove();
      c.appendChild(img);
    }
    /* 队伍与状态行 */
    const cate = (m.hallIdol ? "荣誉殿堂" : "") + (m.film ? (m.hallIdol ? " · 影视部" : "影视部") : "");
    const statusText = m.status === "branch" ? (m.branchLabel || m.branchTeam || "")   // 两形态规范：标注自带分团名，不再拼 branchTeam
      : m.team === "HALL" ? (cate || "HALL")
      : m.status === "rest" ? "暂休"
      : m.status === "idft" ? "IDFT"
      : m.status === "staff" ? "工作人员"
      : m.status === "left" ? "已离团"
      : (m.team === "PREP" ? "预备生" : "Team " + m.team);
    const sub = Game.memberSubUnit(st, m.name);
    const row = (label, val) => {
      const r = this.el("div", "settle-row");
      r.appendChild(this.el("span", "", label));
      const right = this.el("span", "sr-val", "");
      right.appendChild(document.createTextNode(val));
      r.appendChild(right);
      return r;
    };
    c.appendChild(row("所属", statusText));
    if (sub) c.appendChild(row("小分队", sub));
    if (m.join) c.appendChild(row("入团", m.join));
    /* 【年龄系统（用户口径 2026-12-18）】精确到月；出生年月未考据者不显示（待用户回填） */
    if (Game.birthOf(m)) c.appendChild(row("年龄", Game.ageLabel(Game.st, m)));
    if (m.honorGrad) c.appendChild(row("分类", "荣誉毕业生"));
    if (m.siba) c.appendChild(row("分类", "丝芭传媒"));
    /* 【口袋48直播·新系统】月直播收益（在册 active/branch/idft 成员按人气折算） */
    if (m.status === "active" || m.status === "branch" || m.status === "idft") {
      c.appendChild(row("月直播收益", (Math.round(Game.memberLiveOf(m, Game.st) * 100) / 100).toFixed(2) + " 万" + (m.status === "idft" ? "（IDFT 直播时长加成）" : "")));
    }
    /* 属性条（人气/羁绊/实力） */
    const bar = (label, v, color) => {
      const b = this.el("div", "mc-bar-label", [this.el("span", "", label), this.el("span", "", v)]);
      const barEl = this.el("div", "mc-bar pop");
      barEl.innerHTML = "<i style=\"width:" + Math.max(0, Math.min(100, v)) + "%;background:" + color + "\"></i>";
      return [b, barEl];
    };
    if (m.pop != null) { const p = bar("人气", m.pop, "#ff9ec7"); c.appendChild(p[0]); c.appendChild(p[1]); }
    if (m.bond != null) { const b = bar("羁绊", m.bond, "#f2b8ff"); c.appendChild(b[0]); c.appendChild(b[1]); }
    if (m.pwr != null) { const p = bar("实力", m.pwr, "#6fd7ff"); c.appendChild(p[0]); c.appendChild(p[1]); }
    /* 四维技能（唱功/舞蹈/MC/演技；仅装配实力系统的成员显示） */
    if (m.skills) {
      const SK = [["vo", "唱功", "#ffd76f"], ["da", "舞蹈", "#7fd7a8"], ["mc", "MC", "#f2a0c0"], ["ac", "演技", "#b39dff"]];
      for (const [k, label, color] of SK) {
        const v = m.skills[k];
        const b = bar(label, v, color);
        c.appendChild(b[0]); c.appendChild(b[1]);
      }
    }
    /* 历史最高排名（总选 top48 口径，越小越好） */
    c.appendChild(row("历史最高排名", m.bestRank != null ? "第 " + m.bestRank + " 名" : "尚未入榜"));
    /* 失格值（≥DQ_LINE 警示色；达标会触发随机违规事件） */
    if (m.dq != null) {
      const warn = m.dq >= Game.DQ_LINE;
      const b = bar("失格值" + (warn ? "（风险）" : ""), m.dq, warn ? "#ff7f7f" : "#c9c9c9");
      c.appendChild(b[0]); c.appendChild(b[1]);
      if (warn) c.appendChild(this.el("div", "modal-text", "失格值已达 " + Game.DQ_LINE + " 线——随时可能触发违规风波。"));
    }
    if (m.note) c.appendChild(this.el("p", "modal-text", m.note));
    /* 【修复 2026-XX】关闭按钮（此前仅有提示文案、无任何关闭途径，弹窗无法关闭） */
    const closeBtn = this.el("button", "btn btn-ghost modal-close", "关闭");
    closeBtn.onclick = () => this.closeModal();
    c.appendChild(closeBtn);
    this.modal(c);
    /* 遮罩空白区点击也可关闭（仅限本弹窗；closeModal 时自动摘除监听） */
    const root = this.$("modal-root");
    const backdrop = e => {
      if (e.target === root) {
        root.removeEventListener("click", backdrop);
        this._modalBackdrop = null;
        this.closeModal();
      }
    };
    root.addEventListener("click", backdrop);
    this._modalBackdrop = backdrop;
  },

  /* ---------------- 日志页 ---------------- */

  renderLog() {
    const st = Game.st;
    const box = this.$("log-list");
    box.innerHTML = "";
    if (!st.log.length) {
      box.appendChild(this.el("p", "modal-text", "还没有记录。"));
      return;
    }
    for (const entry of st.log) {
      box.appendChild(this.el("div", "log-item t-" + entry.tone, "【" + entry.month + "月】" + entry.text));
    }
  },

  /* ---------------- 标签页 ---------------- */

  switchTab(name) {
    document.querySelectorAll(".tab").forEach(t => t.classList.toggle("active", t.dataset.tab === name));
    ["board", "members", "log", "sys"].forEach(t => {
      this.$("tab-" + t).classList.toggle("hidden", t !== name);
    });
  },

  initTabs() {
    document.querySelectorAll(".tab").forEach(t => {
      t.onclick = () => this.switchTab(t.dataset.tab);
    });
  },

  /* ---------------- 系统页 ---------------- */

  initSys() {
    this.$("btn-save").onclick = () => this.toast(Game.save() ? "已保存" : "保存失败");
    this.$("btn-load").onclick = () => {
      const st = Game.load();
      if (!st) { this.toast("没有找到存档"); return; }
      this.enterGame(false);
    };
    this.$("btn-export-code").onclick = () => {
      const code = Game.exportCode();
      if (!code) { this.toast("还没有可导出的存档"); return; }
      this.showCodeModal({
        title: "导出存档码",
        sub: "复制下面整段文字并保存到别处（备忘录/聊天框均可）。换目录、换浏览器、换电脑时，用它即可恢复进度。",
        code: code,
        readonly: true,
        confirmLabel: "复制到剪贴板",
        onConfirm: (ta, close) => {
          ta.select();
          let okCopy = false;
          try { okCopy = document.execCommand("copy"); } catch (e) {}
          if (!okCopy && navigator.clipboard) { navigator.clipboard.writeText(ta.value); okCopy = true; }
          close();
          this.toast(okCopy ? "已复制到剪贴板——请粘贴保存好" : "已全选，请手动复制（Ctrl+C）");
        },
      });
    };
    this.$("btn-import-code").onclick = () => {
      this.showCodeModal({
        title: "导入存档码",
        sub: "粘贴之前导出的存档码（以 SG48V1. 开头），确认后覆盖当前进度。",
        code: "",
        readonly: false,
        confirmLabel: "确认导入",
        onConfirm: (ta, close) => {
          const r = Game.importCode(ta.value);
          this.toast(r.msg);
          if (r.ok) { this.renderGame(); close(); }
        },
      });
    };
    this.$("btn-export-file").onclick = () => this.downloadSaveFile();
    this.$("btn-import-file").onclick = () => this.pickSaveFile(() => { this.renderGame(); this.toast("可点击「读取存档」继续经营"); });
    this.$("btn-to-title").onclick = () => {
      if (confirm("放弃当前任期并回到标题？（存档会保留，可从标题「继续」）")) {
        Game.save();
        this.showTitle();
      }
    };
  },

  showTitle() {
    this.showScreen("screen-title");
    this.initTitle();
  },

  /* ---------------- 结局 ---------------- */

  /* 【总结任期·翻页式】任意年份的年度结算画面（结局面板「总结任期」按钮，不再限定最新剧本年份）
     都可打开；从 2016 开局到当前年份逐页回放，一年一页：决策记录 / 年度获利 / 年度喜爱成员 / 关键成绩。
     数据源：st.termLog（UI 选项钩子 Game.logTermChoice 写入，全程累积）、
     st.termArchive（跨年时引擎 termArchiveYear 归档，含资金/实力/喜爱/关键成绩快照）、
     当前年用实时值算。老存档无归档的年份显示缺页提示，不凑空账。 */
  showTermSummary() {
    const st = Game.st;
    const years = [];
    for (let y = 2016; y <= parseInt(st.era, 10); y++) years.push(String(y));
    let page = years.length - 1;   // 默认最后一页（当前年）

    const cur = st.era;
    const c = this.card("总结任期 · " + (st.playerName || ""),
      "从 2016 开局到现在：拍板、账本与人，一年一页");
    const titleEl = this.el("p", "modal-text", "");
    titleEl.style.fontWeight = "bold";
    const bodyEl = this.el("div", "");
    const navEl = this.el("p", "modal-text", "");
    c.appendChild(titleEl);
    c.appendChild(bodyEl);
    c.appendChild(navEl);

    const renderPage = () => {
      const era = years[page];
      const isCur = era === cur;
      const arc = isCur ? null : (st.termArchive || {})[era];
      const yearLog = (st.termLog || []).filter(e => e.era === era);
      titleEl.textContent = "―――― " + era + " ――――（第 " + (page + 1) + "/" + years.length + " 页）";
      bodyEl.innerHTML = "";

      if (!isCur && !arc) {
        bodyEl.appendChild(this.el("p", "modal-text",
          "该年归档缺失（旧版存档跨年时未记录），此页仅存当年的拍板流水。"));
      }

      /* 决策记录 */
      if (yearLog.length) {
        for (const e of yearLog)
          bodyEl.appendChild(this.el("p", "modal-text", e.era + "年" + e.month + "月，你在「" + e.event + "」的事件中做出了「" + e.choice + "」的决定。"));
      } else {
        bodyEl.appendChild(this.el("p", "modal-text", "这一年没有留下逐项拍板的记录。"));
      }

      /* 年度获利（年末资金 - 年初资金） */
      const mS = isCur ? (st.history && st.history["money" + (parseInt(era, 10) - 1)]) : (arc ? arc.moneyStart : null);
      const mE = isCur ? st.money : (arc ? arc.moneyEnd : null);
      if (mS != null && mE != null) {
        const p = mE - mS;
        bodyEl.appendChild(this.el("p", "modal-text", p >= 0
          ? "你在" + era + "年为丝芭赚了 " + p + " 万（年初 " + mS + " 万 → 年末 " + mE + " 万）。"
          : "你在" + era + "年为丝芭亏了 " + (-p) + " 万（年初 " + mS + " 万 → 年末 " + mE + " 万）。"));
      } else if (isCur) {
        bodyEl.appendChild(this.el("p", "modal-text", "该年账本缺了年初那一页（快速通道开局年份之前无流水）。"));
      }

      /* 年度喜爱成员 */
      const fav = isCur ? (() => {
        const bb = st.bondBase || {};
        let top = null, topD = 0;
        for (const m of st.members) {
          if (m.status !== "active") continue;
          const d = (m.bond || 0) - (bb[m.name] || 0);
          if (d > topD) { topD = d; top = m; }
        }
        return top ? { name: top.name, d: topD } : null;
      })() : (arc ? arc.favorite : null);
      bodyEl.appendChild(this.el("p", "modal-text", fav
        ? era + "年你对" + fav.name + "特别的关心（羁绊 +" + fav.d + "）。"
        : "这一年，你把心思平摊给了每一个孩子。"));

      /* 关键成绩：当前年实时算；历史年取归档快照（旧档无快照按 — 兕底） */
      bodyEl.appendChild(this.el("p", "modal-text", "—— " + era + " 关键成绩 ——"));
      const dash = "—";
      const rows = [
        ["拍板笔数（本年）", yearLog.length + " 项"],
        ["总决选第一名", isCur ? (st.geResult && st.geResult.top1 ? st.geResult.top1 : dash)
          : (arc && arc.top1 ? arc.top1 : (arc ? dash : "归档缺失"))],
        ["金曲大赏", isCur ? (st.rtDone ? st.rtScore + " / 100" : dash)
          : (arc && arc.rtScore === "cancelled" ? "已取消"
            : arc && arc.rtScore != null ? arc.rtScore + " / 100" : (arc ? dash : "归档缺失"))],
        ["全团平均实力", isCur ? Game.avgPwr(st) + "（年初 " + (st.pwrBase || 0) + "）"
          : arc && arc.pwrEnd != null ? arc.pwrEnd + "（年初 " + arc.pwrStart + "）" : "归档缺失"],
        ["年末热度 / 士气", isCur ? st.heat + " / " + st.morale
          : arc && arc.heat != null ? arc.heat + " / " + arc.morale : (arc ? dash : "归档缺失")],
      ];
      for (const [k, v] of rows) {
        const r = this.el("div", "settle-row");
        r.appendChild(this.el("span", "", k));
        r.appendChild(this.el("span", "sr-val", v));
        bodyEl.appendChild(r);
      }

      /* 翻页导航 */
      navEl.innerHTML = "";
      const prev = this.el("button", "btn", "← " + (page > 0 ? years[page - 1] : ""));
      prev.disabled = page <= 0;
      prev.onclick = () => { if (page > 0) { page--; renderPage(); } };
      const next = this.el("button", "btn", (page < years.length - 1 ? years[page + 1] : "") + " →");
      next.disabled = page >= years.length - 1;
      next.onclick = () => { if (page < years.length - 1) { page++; renderPage(); } };
      navEl.appendChild(prev);
      navEl.appendChild(document.createTextNode("  "));
      navEl.appendChild(next);
    };
    renderPage();

    const btn = this.el("button", "btn btn-primary modal-close", "合上任期纪念册 →");
    btn.onclick = () => this.closeModal();
    c.appendChild(btn);
    this.modal(c);
  },

  showEnding(grade) {
    const st = Game.st;
    const endingsSrc = st.era === "2027" ? STORY.endings27
      : st.era === "2026" ? STORY.endings26
      : st.era === "2025" ? STORY.endings25
      : st.era === "2024" ? STORY.endings24
      : st.era === "2023" ? STORY.endings23
      : st.era === "2022" ? STORY.endings22
      : st.era === "2021" ? STORY.endings21
      : st.era === "2020" ? STORY.endings20
      : st.era === "2019" ? STORY.endings19
      : st.era === "2018" ? STORY.endings18
      : st.era === "2017" ? STORY.endings17 : STORY.endings;
    const ending = endingsSrc[grade] || endingsSrc.C;
    Game.clearSave();
    this.$("ending-rank").textContent = ending.rank;
    this.$("ending-title").textContent = ending.title;
    /* 结局正文支持函数（按 2026 成都决策 / WHN48 状态分叉，见 data_story_2027.js endings27） */
    this.$("ending-text").textContent = typeof ending.text === "function" ? ending.text(st) : ending.text;

    const stats = this.$("ending-stats");
    stats.innerHTML = "";
    const styleNames = st.era === "2018" || st.era === "2019" || st.era === "2020" || st.era === "2021" || st.era === "2022" || st.era === "2023"
      ? { steady18: "稳进派", polish18: "淬炼派", hype18: "造势派", steady19: "稳进派", polish19: "淬炼派", hype19: "造势派", steady20: "守成派", polish20: "淬炼派", hype20: "造势派", steady21: "守成派", shop21: "开拓派", health21: "人事派", meta22: "开拓派", steady22: "守成派", people22: "人事派", open23: "开拓派", frugal23: "节流派", people23: "人事派" }
      : st.era === "2027"
      ? { steady27: "守正派", polish27: "淬炼派", hype27: "造势派" }
      : st.era === "2026"
      ? { steady: "守成派", content: "内容派", people: "人事派" }
      : st.era === "2017"
      ? { stable: "稳进派", content17: "淬炼派", hype: "造势派" }
      : { pragmatic: "实干派", communicator: "沟通派", visionary: "造势派" };
    const rows = st.era === "2018" ? [
      ["年度总分", grade === "S" ? "★★★★★" : grade === "A" ? "★★★★" : grade === "B" ? "★★★" : "★★"],
      ["全团大重组", st.reorg18.done ? "✔ 新编制落地（" + (st.flags.xiiKept18 ? "XII 保留" : "XII 谢幕") + " · FT 成立）" : st.reorg18.ready ? "筹备完毕 · 编制会 3 月末召开" : st.reorg18.stage >= 1 ? "筹备到第 " + st.reorg18.stage + " 步" : "未启动"],
      ["预备生公演升格", (st.prep18.promoted || 0) + " 人（含分团上调）"],
      ["选秀派遣", (st.show18.done ? "✔ " + (st.show18.squad ? st.show18.squad.length : 0) + " 人完成首轮录制" : st.show18.squad ? "集训中" : "未启动")
        + (st.show18.album ? " · ✔ 葛佳慧专辑已发行" : "")],
      ["总决选第一名", st.geResult ? st.geResult.top1 : "—"],
      ["金曲大赏", st.rtDone ? st.rtScore + " / 100" : "—"],
      ["年度金曲", this.goldTopText(st)],
      ["全团平均实力", Game.avgPwr(st) + "（年初 " + (st.pwrBase || 0) + "）"],
      ["年末资金", st.money + " 万"],
      ["年末热度 / 士气", st.heat + " / " + st.morale],
      ["管理风格", styleNames[st.startStyle] || "—"],
    ] : st.era === "2027" ? [
      ["年度总分", grade === "S" ? "★★★★★" : grade === "A" ? "★★★★" : grade === "B" ? "★★★" : "★★"],
      ["WHN48", st.flags.wh27Main
        ? (st.branch27.open ? "✔ " + st.branch27.openMonth + " 月首演亮灯" : st.branch27.stage >= 1 ? "筹备到第 " + st.branch27.stage + " 阶段" : "未启动")
        : "未立项（守成路线）"],
      ["影视部焕新", st.film.done ? "✔ " + st.film.doneMonth + " 月开播" : st.film.stage >= 1 ? "推进到第 " + st.film.stage + " 阶段" : "未启动"],
      ["总决选第一名", st.geResult ? st.geResult.top1 : "—"],
      ["金曲大赏", st.rtCancelled ? "✘ 已取消" : st.rtDone ? st.rtScore + " / 100" : "—"],
      ["全团平均实力", Game.avgPwr(st) + "（年初 " + (st.pwrBase || 0) + "）"],
      ["年末资金", st.money + " 万"],
      ["年末热度 / 士气", st.heat + " / " + st.morale],
      ["管理风格", styleNames[st.startStyle] || "—"],
    ] : st.era === "2020" ? [
      ["年度总分", grade === "S" ? "★★★★★" : grade === "A" ? "★★★★" : grade === "B" ? "★★★" : "★★"],
      ["分团安置", st.decisions.branch19Keep === "keep"
        ? (st.reorg20.done ? "✔ 已完成（" + (Game.keptBranchFlags20(st).join("、") || "无旗号保留") + "）" : "未完成")
        : "去年已善后"],
      ["防疫与返工", st.covid20.done ? "✔ 全年零感染零事故" : st.covid20.stage >= 1 ? "部署完成 · 返工待落地" : "未启动"],
      ["云公演", st.cloud20.done ? "✔ 已开演 " + st.cloud20.held + " 场" : st.cloud20.stage >= 1 ? "推进到第 " + (st.cloud20.stage + 1) + "/3 步" : "未启动"],
      ["和平分手", Game.isReplicate(st) ? (st.teb20.done ? "✔ TEB48 交还日方" : "未完成") : "非复刻线"],
      ["一期生合约", st.gen1.done ? "✔ 已逐人拍板" : "未完成"],
      ["全团平均实力", Game.avgPwr(st) + "（年初 " + (st.pwrBase || 0) + "）"],
      ["年末资金", st.money + " 万"],
      ["年末热度 / 士气", st.heat + " / " + st.morale],
      ["管理风格", styleNames[st.startStyle] || "—"],
    ] : st.era === "2023" ? [
      ["年度总分", grade === "S" ? "★★★★★" : grade === "A" ? "★★★★" : grade === "B" ? "★★★" : "★★"],
      ["年度活动模式", st.decisions.geMode21 === "partner" ? "组合模式 · 年度最佳拍档（组队制）" : st.decisions.geMode21 === "classic" ? "青春盛典＋《最佳拍档》第三季" : "未拍板"],
      ["虚拟常态化", st.virt23.done ? "✔ 公演/直播常态化（每月+" + (STORY.VIRT23_INCOME || 8) + "万）" : st.virt23.stage >= 1 ? "推进到第 " + (st.virt23.stage + 1) + "/3 步" : "未启动"],
      ["成都丝芭", st.flags.cgt23Open ? "✔ 已开幕（融资资本·每月+" + (STORY.CGT23_INCOME || 15) + "万）" : st.decisions.cgt23Plan === "now" ? (st.cgt23.stage >= 1 ? "推进到第 " + (st.cgt23.stage + 1) + "/3 步（两年期限）" : "已立项（两年期限）") : st.decisions.cgt23Plan === "later" ? "明年自动立项" : "未拍板"],
      ["恢复旗号", st.flags.reorg23Done ? "✔ CKG48/BEJ48 重建建制" : (st.flags.reorg23BEJ48 ? "BEJ48 ✔ · " : "") + (st.flags.reorg23CKG48 ? "CKG48 ✔" : "进行中")],
      ["失格值惩戒", "本年罚款 " + (st.flags.fine23List || []).length + " 人"],
      ["开榜第一名", st.geResult ? st.geResult.top1 : "—"],
      ["金曲大赏", st.rtDone ? st.rtScore + " / 100" : "—"],
      ["全团平均实力", Game.avgPwr(st) + "（年初 " + (st.pwrBase || 0) + "）"],
      ["年末资金", st.money + " 万"],
      ["年末热度 / 士气", st.heat + " / " + st.morale],
      ["管理风格", styleNames[st.startStyle] || "—"],
    ] : st.era === "2022" ? [
      ["年度总分", grade === "S" ? "★★★★★" : grade === "A" ? "★★★★" : grade === "B" ? "★★★" : "★★"],
      ["年度活动模式", st.decisions.geMode21 === "partner" ? "组合模式 · 年度最佳拍档（组队制）" : st.decisions.geMode21 === "classic" ? "青春盛典（不再称总选）＋《最佳拍档》第二季" : "未拍板"],
      ["元宇宙", st.mv22.done ? "✔ 元宇宙体系立住（每月+" + (STORY.MV22_INCOME || 10) + "万）" : st.mv22.stage >= 1 ? "推进到第 " + (st.mv22.stage + 1) + "/3 步" : "未启动"],
      ["十周年演唱会", st.concert22.done ? "✔ 已举办（参与 " + st.concert22.n + " 人）" : st.flags.concert22Missed ? "✘ 错过10月定档（不可举办）" : st.concert22.stage >= 1 ? "筹备中（名单 " + (st.flags.concert22Final ? st.flags.concert22Final.names.length : 0) + " 人 · 定档10月）" : "未启动（定档10月）"],
      ["成员守则培训", st.flags.rule22AllDone ? "✔ 每队（含分团）全覆盖" : "已覆盖 " + Object.keys(st.flags.rule22Teams || {}).length + " 队"],
      ["开榜第一名", st.geResult ? st.geResult.top1 : "—"],
      ["金曲大赏", st.rtDone ? st.rtScore + " / 100" : "—"],
      ["全团平均实力", Game.avgPwr(st) + "（年初 " + (st.pwrBase || 0) + "）"],
      ["年末资金", st.money + " 万"],
      ["年末热度 / 士气", st.heat + " / " + st.morale],
      ["管理风格", styleNames[st.startStyle] || "—"],
    ] : st.era === "2021" ? [
      ["年度总分", grade === "S" ? "★★★★★" : grade === "A" ? "★★★★" : grade === "B" ? "★★★" : "★★"],
      ["年度活动模式", st.decisions.geMode21 === "partner" ? "《最佳拍档》改造总选（组队制）" : st.decisions.geMode21 === "classic" ? "传统总选 · 投票给作品" : "未拍板"],
      ["电商领域", st.aw9shop21.done ? "✔ AW9 直播常态化运营" : st.aw9shop21.stage >= 1 ? "推进到第 " + (st.aw9shop21.stage + 1) + "/3 步" : "未启动"],
      ["疫苗接种", st.vaccine21.done ? "✔ 全团两针 100%" : st.vaccine21.stage >= 1 ? "第一针完成" : "未启动"],
      ["海外选秀", st.gp21.done ? "✔ 出征集训完成（" + (st.decisions.gp21Squad || []).join("、") + "）" : st.decisions.gp21Squad ? "点将完成 · 集训待推进" : "未启动"],
      ["总选举第一名", st.geResult ? st.geResult.top1 : "—"],
      ["金曲大赏", st.rtDone ? st.rtScore + " / 100" : "—"],
      ["全团平均实力", Game.avgPwr(st) + "（年初 " + (st.pwrBase || 0) + "）"],
      ["年末资金", st.money + " 万"],
      ["年末热度 / 士气", st.heat + " / " + st.morale],
      ["管理风格", styleNames[st.startStyle] || "—"],
    ] : st.era === "2019" ? [
      ["年度总分", grade === "S" ? "★★★★★" : grade === "A" ? "★★★★" : grade === "B" ? "★★★" : "★★"],
      ["二次组阁", st.reorg19.done ? "✔ 新编制落地（调队/预备生/分团/IDFT 全部归位）" : st.reorg19.stage >= 1 ? "编制会进行中" : "未启动"],
      ["TEB48", st.decisions.teb19Push === "go"
        ? (st.teb19.open ? "✔ " + st.teb19.openMonth + " 月开业首演（派遣移籍 " + ((st.decisions.teb19Squad || []).length) + " 人）" : "筹建到第 " + (st.teb19.stage + 1) + "/4 步")
        : "今年未立项"],
      ["年度招新", st.recruit19.done ? "✔ 本部 " + st.recruit19.hq + " 人 · 分团 " + st.recruit19.br + " 人（预备生入池）" : "未启动"],
      ["限定团", st.flags.unit19Formed ? "✔ " + (st.unit19.members || []).join("、") : "未成团"],
      ["总决选第一名", st.geResult ? st.geResult.top1 : "—"],
      ["金曲大赏", st.rtDone ? st.rtScore + " / 100" : "—"],
      ["年度金曲", this.goldTopText(st)],
      ["全团平均实力", Game.avgPwr(st) + "（年初 " + (st.pwrBase || 0) + "）"],
      ["年末资金", st.money + " 万"],
      ["年末热度 / 士气", st.heat + " / " + st.morale],
      ["管理风格", styleNames[st.startStyle] || "—"],
    ] : st.era === "2026" ? [
      ["年度总分", grade === "S" ? "★★★★★" : grade === "A" ? "★★★★" : grade === "B" ? "★★★" : "★★"],
      ["CGT48", st.cgt.closed
        ? (st.cgt.settleDone ? "✔ 已解散·前成员妥善安置" : "✘ 已解散（安置 " + (st.cgt.settled || 0) + "/3）")
        : st.cgt.open ? "✔ " + st.cgt.openMonth + " 月重启首演" : st.cgt.stage >= 1 ? "重建进行到第 " + st.cgt.stage + " 阶段" : "未启动"],
      ["末位淘汰", "执行 " + st.elim.executed + " · 调往CGT " + st.elim.transferred + " · 缓刑 " + st.elim.defied],
      ["总选举第一名", st.geResult ? st.geResult.top1 : "—"],
      ["金曲大赏", st.rtDone ? "✔ 已举办（本年不设评审）" : "—"],
      ["年末资金", st.money + " 万"],
      ["年末热度 / 士气", st.heat + " / " + st.morale],
      ["管理风格", styleNames[st.startStyle] || "—"],
    ] : st.era === "2017" ? [
      ["年度总分", grade === "S" ? "★★★★★" : grade === "A" ? "★★★★" : grade === "B" ? "★★★" : "★★"],
      ["双团开设", (st.branch17.shyOpen ? "✔ SHY48 " + st.branch17.shyOpenMonth + " 月开业" : "SHY48 未开业")
        + "　|　" + (st.branch17.ckgOpen ? "✔ CKG48 " + st.branch17.ckgOpenMonth + " 月开业" : "CKG48 未开业")],
      ["总决选第一名", st.geResult ? st.geResult.top1 : "—"],
      ["金曲大赏评价", st.rtDone ? st.rtScore + " / 100" : "—"],
      ["年度金曲", this.goldTopText(st)],
      ["原创公演", Game.origCount(st) + " / 4 套"],
      ["全团平均实力", Game.avgPwr(st) + "（年初 " + (st.pwrBase || 0) + "）"],
      ["年末资金", st.money + " 万"],
      ["年末热度 / 士气", st.heat + " / " + st.morale],
      ["管理风格", styleNames[st.startStyle] || "—"],
    ] : [
      ["年度总分", grade === "S" ? "★★★★★" : grade === "A" ? "★★★★" : grade === "B" ? "★★★" : "★★"],
      ["分团", st.branch.announce ? "✔ " + st.branch.city + " · " + st.branch.announceMonth + "月官宣" : "未成立"],
      ["总选举第一名", st.geResult ? st.geResult.top1 : "—"],
      ["金曲大赏评价", st.rtDone ? st.rtScore + " / 100" : "—"],
      ["年度金曲", this.goldTopText(st)],
      ["年末资金", st.money + " 万"],
      ["年末热度 / 士气", st.heat + " / " + st.morale],
      ["管理风格", styleNames[st.startStyle] || "—"],
    ];
    for (const [k, v] of rows) {
      const r = this.el("div", "settle-row");
      r.appendChild(this.el("span", "", k));
      r.appendChild(this.el("span", "sr-val", v));
      stats.appendChild(r);
    }
    /* 【快速通道·存档直读（用户口径 2026-XX）】年度结算画面追加导出存档：
       下载本年年末实况存档文件（结局界面已 clearSave，导出一律取内存盘面），
       下一年快速通道开局可直接读取——跳过模拟与补选，避免花名册偏差。 */
    {
      const oldExp = document.getElementById("btn-ending-export");
      if (oldExp) oldExp.remove();   // 防重复：残留按钮先移除
      const wrapExp = this.el("div", "");
      wrapExp.id = "btn-ending-export";
      this.appendSaveExportButtons(wrapExp);
      const btnRestartEl = this.$("btn-ending-restart");
      btnRestartEl.parentElement.insertBefore(wrapExp, btnRestartEl);
    }
    this.showScreen("screen-ending");
    this.$("btn-ending-restart").onclick = () => this.showStart();
    this.$("btn-ending-title").onclick = () => this.showTitle();
    /* 【「进入下一年」入口】2016→2017「本部新章」/ 2017→2018「星阵重列」/ 2020→2021「春潮」/
       2026→2027「大河新篇」：继承年末成员卡与经营状态开启续写线（破产结局除外）。 */
    if ((st.era === "2016" || st.era === "2017" || st.era === "2018" || st.era === "2019" || st.era === "2020" || st.era === "2021" || st.era === "2022" || st.era === "2023" || st.era === "2024" || st.era === "2025" || st.era === "2026") && grade !== "bankrupt") {
      const oldNext = document.getElementById("btn-ending-next");
      if (oldNext) oldNext.remove();   // 防重复：上一次结局界面的残留按钮（点击会回跳旧线）先移除
      const btnNext = this.el("button", "btn btn-primary", "进入下一年 →");
      btnNext.id = "btn-ending-next";
      btnNext.onclick = () => {
        /* 【两线打通（用户口径 2026-12-03 批次）】2025「启航」→ 2026「革新征程」：
           carryTo2026 继承 2025 年末全量状态，建卡与序章不再执行（直接进游戏画面）——
           王子杰去世改由 2026·4月事件挂载（理念冲突抉择），序章无死亡描述。 */
        if (st.era === "2025") {
          Game.carryTo2026();
          /* 【补序章（用户口径 2026-12-26）】2025→2026 继承入口改播继承序章
             （STORY.prologue26Carry：基于 prologue26 改继承语境，王子杰去世不提及
             〔4月事件挂载〕，CGT 路线抉择照走并作为主线，管理风格加成跳过）；
             enterGame 走 monthStart——1 月月初流程（离团表/宿舍自愈等）与其余
             年份跨年入口同构。经营模式跳过 VN 序章：走概括拍板 CGT 路线。 */
          if (Game.st.mode === "biz") {
            this.showScreen("screen-game");
            this.bizPathChoices(() => this.enterGame(true), STORY.prologue26Carry);
          } else {
            this.showPrologue(true);
          }
          return;
        }
        if (st.era === "2026") Game.carryTo2027();
        else if (st.era === "2024") Game.carryTo2025();   // 2024「焕新」→ 2025「启航」
        else if (st.era === "2023") Game.carryTo2024();   // 2023「交棒」→ 2024「焕新」
        else if (st.era === "2022") Game.carryTo2023();
        else if (st.era === "2021") Game.carryTo2022();
        else if (st.era === "2020") Game.carryTo2021();
        else if (st.era === "2019") Game.carryTo2020();
        else if (st.era === "2018") Game.carryTo2019();
        else if (st.era === "2017") Game.carryTo2018();
        else Game.carryTo2017();
        this.showPrologue();
      };
      this.$("btn-ending-restart").parentElement.insertBefore(btnNext, this.$("btn-ending-title"));
    }
    /* 【总结任期·翻页式】不再限定最新剧本年份：任意一年的结算画面都可打开总结任期，
       从 2016 开局到当前年逐页回放（跨年由引擎 termArchiveYear 追加归档，无需判定最新年份） */
    {
      const oldTerm = document.getElementById("btn-ending-term");
      if (oldTerm) oldTerm.remove();   // 防重复：残留按钮先移除
      const btnTerm = this.el("button", "btn btn-primary", "总结任期 →");
      btnTerm.id = "btn-ending-term";
      btnTerm.onclick = () => this.showTermSummary();
      this.$("btn-ending-restart").parentElement.insertBefore(btnTerm, this.$("btn-ending-title"));
    }
  },
};
