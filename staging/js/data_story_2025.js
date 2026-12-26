/* ============================================================================
   data_story_2025.js — 剧情数据（2025「启航」线）
   ----------------------------------------------------------------------------
   【同人声明】本文件全部剧情为粉丝同人虚构创作，与现实无关；真实成员/管理层
   的言行均为艺术演绎。
   【线名】「启航」（Agent 拟定，可调）——影视部停用整编、粉丝平台更新启航、
   总选移师香港：海外计划的起点。

   【进入方式】本线由 2024 线结局界面的「进入下一年」入口进入（Game.carryTo2025 接线）。
   【年度决策会（用户口径 2026-XX）】陶总（陶莺）主持年度决策会议：
     · 影视部方面，自制剧收益不佳，集团忍痛决定暂时停用——今年 8 月影视部投资
       收益兑换削减至 80%（STORY.FILM25_YIELD），今年没有影视部投资项目；
     · 主线一：影视部有总监牵头签约的人、也有从女团奋斗出来的人，她们的去留
       由总监拍板（保留合约 / 体面分开）；
     · 主线二：AIGC 项目启航（2024 主线五储备白皮书），粉丝使用的平台口袋48
       不再适宜——与新媒体总监邓森林商议「粉丝交互平台更新计划」；
     · 主线三：年度活动筹备——作为海外计划的起点，今年总选放到香港举行；
       顺带考察香港开分团的可能性。

   【三条主线（用户口径框架 + Agent 拟定细则，均可调）】
     ① 影视部成员安置（film25）：安置池 = 影视部签约艺人（m.film，在册 active/rest），
       逐人拍板「保留合约 / 体面分开」。保留成功率（用户口径）：
       · 非偶像出身（影视部签约艺人建卡）基础 50%，参演过影视部投资项目的 75%；
       · 偶像出身（期数期生·女团出身）基础 75%，参演过影视部投资项目的 100%；
       保留失败视为体面分手（协商解约离团）。完成 flags.film25Done。
     ② 粉丝交互平台更新计划（pf25）：三段推进——平台评估与方案（与邓森林，40 万）→
       新平台开发内测（60 万）→ 口袋48用户迁移上线（50 万）；完成 flags.pf25Done
       （每月收入 +PF25_INCOME=10 万、热度+8 士气+3；数额可调）。
     ③ 香港总选与开分团考察（hk25）：三段——与陶莺谈话（免费，香港总选定档+考察任务）
       → 赴港考察（30 万）→ 考察报告拍板（decisions.hk25Report：recommend 推荐立项 /
       hold 暂缓储备——海外线钩子标记，完成 flags.hk25Done）。
     【主线三追加（用户口径 2026-XX 批次）】仅当主线三完成且拍板「推荐立项」的次月，
       注入 TEB48 名称使用权商议事件（STORY.teb48Buy25，见三·五节）；未完成主线三、
       或拍板「暂缓储备」→ 永不触发。
     总选：第十二届青春盛典移师香港（classic 传统模式，4~7 月筹备、8 月开榜，
     引擎通用路径；applyHallReign/分团TOP1/IDFT 升格等延续机制自动生效）；
     **总选改革延续（用户口径）**：24 年总选改革以「移籍 IDFT（带新人豁免）」模式
     延续——2025 开榜末位 10 位非新人移籍 IDFT（停薪至重新升格，重新升格通道=
     次年入榜 ge20Idft 拍板），名单 flags.ge25Demoted；第 49~66 位公布名单+
     人气奖励同步延续（flags.ge25MidRew）；elim/idftAll 仅 2024 首年生效。

   【影视部停用特则（用户口径）】
     · 今年没有影视部投资项目：filmSlate(2025)=空、filmInvest 行动不可用；
     · 8 月影视资源兑现（filmEvent）仍结算去年投资回款，但收益兑换削减至 80%
       （STORY.FILM25_YIELD；filmAugustPages era 2025 分支）；
     · 年末总选前三剧目硬性要求（filmReqCheck）在影视部停用年豁免（引擎 era 守卫，无项目可投）。

   【伏笔回收】2024 拍档收官季第四季第一名组合双人旅行综艺（decisions.bp24Travel24
     {members, used}）→ 2025-02 回收事件 m2_25_travel（同 m2_24_travel 口径）。
   【伏笔登记（待回收）】鞠婧祎三十岁舆情 bless 案《补充协议》签署窗口
     （decisions.jzy24="bless" / 卡面备注「《补充协议》签署窗口留存」）——
     回收口径待用户补充，本线不擅自挂载；香港考察报告（decisions.hk25Report）
     与 TEB48 名称使用权拍板（decisions.teb48Buy25）为海外线（2026+）钩子标记。
   【CGT48 自动开幕（用户口径 2026-12-01 批次）】两年期限（2023~2024）届满未完工
     亦自动建：carryTo2025 置 cgt23Open/cgt25AutoOpen，GNZ48 委培卡全部移籍入册
     （promoteCgtTrainees25）；CGT48 四/五期生（joining2025，共 18 人）按批次月
     入册 CGT48（mountCgt25Join）；settle 开幕月收入照计。

   决策标签（st.decisions）：film25（影视部成员安置名单：keep/part）/
     show23Style（12月新生公演策划拍板：classic 经典稳妥〔倾向陶莺〕/ nihon 元气日系
     〔倾向王婧〕——camp26Map 计入理念阵营〔计数自 2025 线起计〕，经 carryTo2026 携入
     2026 线；演出由 2026.2 m2_26_show23live 叙事事件按拍板分支）/
     hk25Report（香港考察报告拍板：recommend/hold）/ teb48Buy25（TEB48 名称使用权拍板：buy/no——海外线钩子）/
     yx25（游学计划扩展拍板：go/no——需 2024 d.yx24=now）/ yx25Roster（游学兼任名册 [{name,target,team,since}]）/
     bp24Travel24（跨年携带，本年回收）/ jzy24（跨年携带·bless 案窗口钩子）/ cgt23Plan（跨年携带）/ ge2025Top1（开榜登记）/
     studyBack25（朱涵佳/冼燊楠 学业归队登记）/ lzz25（梁子瑄 学业暂休拍板：rest 留籍/release 解约——rest 为 2026+ 归队钩子，回收口径待用户补充）/
     sss25（谢珊珊私联风波拍板：fire 仅开除/fireMeet 开除并开会）/ sss25Meet（招募整改会议拍板：live 直播招募面试——各位总监轮流与人事专员嘉瑶搭档出镜）/
     fsj25（冯思佳私联地下男团风波拍板：fire 开除/idft 移籍 IDFT——promoBanUntil=2026-09 一年禁升）/
     djn25（邓甲楠直播不良言论风波拍板：fire 开除/idft 移籍 IDFT——promoBanUntil=2026-10 一年禁升）/
     lstckt25（刘诗彤/曹可甜小号疑云拍板：punish 惩罚曹可甜停薪 3 月/none 无证据不作处理仅警告/warnban 警告两人+羁绊下降+封停口袋48 3 个月）。
   旗标（st.flags）：film25Done / pf25Done / hk25Done /
     sss25Meet（谢珊珊开除并开会 → 11月会议事件钩子）/
     yx25On（游学扩展存续）/ yx25Pending（待拍板兼任名单）/ yx25Ended（游学终止）/
     filmPaused25（口径记录：影视部停用）/ grad25Done（毕业安置八人完成——同 grad24 口径，2026-12-21 删兼任门槛全员可拍板）/ aigc24Done（跨年携带·平台更新叙事钩子）/
     hx24Done/mv22Done/virt23Done/cgt23Open/aw9Shop21Done（跨年携带，月收入）。
   主线状态对象：st.film25 {done} / st.pf25 {stage, done} / st.hk25 {stage, done}。
   ========================================================================== */

"use strict";

/* ---------------- 数值口径（Agent 拟定，可调） ---------------- */
/* 主线二「塞纳河48」三阶段拍板口径：
   PF25_INCOME=塞纳河48 上线月收入（主线完成）；PF25_AI_INCOME=阶段1 ai 分身上线月收入；
   PF25_BUY=阶段3 虚拟形象嘉宾买断单价（万/人）；PF25_NET_INCOME=网络小总选一次性收入；
   PF25_NET_BOOST=小总选 TOP16 正式总选加成；PF25_HX_UP=阶段3 猎星少女扩容月收入加成。 */
STORY.PF25_INCOME = 10;
STORY.PF25_AI_INCOME = 2;
STORY.PF25_BUY = 30;
STORY.PF25_NET_INCOME = 60;
STORY.PF25_NET_BOOST = 8;
STORY.PF25_HX_UP = 2;
/* 主线三 赴港考察费用（万） */
STORY.HK25_COST = 30;
/* 影视部停用特则：8 月投资收益兑换比例（用户口径 80%） */
STORY.FILM25_YIELD = 0.8;
/* TEB48 名称使用权买断价（万）：成立过 TEB48（2019 复刻线筹建开业，st.flags.teb19Open）
   → 曾有合作，老朋友价；未成立过 → 合作破裂过（多次接触均停在纸面），市场价上浮。
   Agent 拟定，可调。 */
STORY.TEB48_BUY25_EST = 60;
STORY.TEB48_BUY25_NEW = 150;

/* ========================================================================
   一、序章：年度决策会议（陶总主持）
   ======================================================================== */
STORY.prologue25 = {
  sceneLabel: "2025年1月 · 上海 · 星梦剧院 · 年度决策会议",
  pages: st => [
    { nar: true, t: "2025年1月，上海。\n\n年度决策会议的主持位上，还是陶莺。议程比去年薄了一半，但每一页都压得很实——第一页的标题，总监办公室里传了半个月的那句话：「影视部，暂时停用。」" },
    { s: "陶莺", cls: "speaker-tao", t: "（开门见山）自制剧收益不佳，集团忍痛决定：影视部暂时停用。今年的项目书不出，八月结算的账按八折兑——这是集团的口径，我今天原样带给你们。" },
    { s: "陶莺", cls: "speaker-tao", t: "（顿了顿）但停用不等于不管。影视部里有你牵头签约的人，也有从女团一路奋斗出来的人——她们的去留，你要好好考虑。这一个名字一个名字的去向，你来拍板。" },
    { s: "陶莺", cls: "speaker-tao", t: "第二件事。AIGC 的白皮书去年定稿了，方向有了——可粉丝还留在口袋48上，那个平台已经不适宜了。平台更新的事，你去和新媒体的邓森林议。第三件事——（她把议程翻到最后一页）今年的总选，放到香港举行。海外计划的起点。正好，你亲自去考察一下：香港，有没有开分团的可能。" },
    { nar: true, t: "会议散了，议程纸的边角在你手里折了一道又一道。影视部的名册、口袋48的后台数据、一张飞香港的机票草案——三件事，一件比一件远。" },
  ],
  styles: [
    { id: "steady25", label: "「停用是止损，人要走稳。」", hint: "稳健派：资金+30", apply: st => { st.money += 30; } },
    { id: "sea25", label: "「河的下游是海——去看看。」", hint: "开拓派：热度+5 资金+10", apply: st => { st.heat = Math.min(100, st.heat + 5); st.money += 10; } },
    { id: "people25", label: "「平台会旧，人不会。」", hint: "人事派：全员羁绊+3 士气+2", apply: st => { for (const k in st.bonds) st.bonds[k] = Math.min(100, st.bonds[k] + 3); st.morale = Math.min(100, st.morale + 2); } },
  ],
  closing: st => [
    { s: "叶盛", cls: "speaker-yesheng", t: "今年的线，我照旧给你数一遍：" },
    { s: "叶盛", cls: "speaker-yesheng", t: "①影视部成员安置：影视部签约艺人在册的全在名单上（" + (st.members.filter(m => m.film && (m.status === "active" || m.status === "rest")).length) + " 人）——逐人拍板保留合约还是体面分开，保留的成功率，偶像出身和参演过项目的都更高（行动「影视部成员安置」）；②粉丝平台更新：和邓森林三段走完，口袋48就搬家了（行动「粉丝平台更新」）；③香港：总选移师香港，八月开榜——赴港考察顺手把开分团的可行性也看了，报告交回来你拍板（行动「香港总选与开分团考察」）。" },
    { nar: true, t: "窗外是上海的冬天。再过几个月，总选的灯牌会亮在维港边上——这条河，第一次往南流。" },
  ],
};

/* ========================================================================
   二、行动剧情场景（scenes25）
   ======================================================================== */
STORY.scenes25 = {

  /* ---- 主线一：影视部成员安置 · 收官 ---- */
  filmDone: {
    label: "影视部成员安置 · 完成",
    pages: st => [
      { nar: true, t: "最后一份安置协议归了档。影视部的灯牌摘下来了，留着的人换了工牌，走的人带走了花束——办公室比往常安静，也比往常清爽。" },
      { s: "陶莺", cls: "speaker-tao", t: "（翻着安置名册）停用是集团的决定，安置是你的答卷——每一行都有去处，可以。★主线一达成。" },
    ],
  },

  /* ---- 主线二：粉丝交互平台更新 · 收官 ---- */
  pfDone: {
    label: "粉丝交互平台更新 · 塞纳河48 上线",
    pages: st => [
      { nar: true, t: "零点，塞纳河48 正式上线——口袋48的图标正式谢幕。应援、打投、直播、票务之外，虚拟公演与 ai 分身的入口亮在同一页。" },
      { s: "邓森林", cls: "", t: "（盯着实时曲线）总监，白皮书里的「方向」，今天成了产品。老用户一个没丢——新的这批，是冲着塞纳河来的。★主线二达成。" },
    ],
  },

  /* ---- 主线三：香港考察 · 收官 ---- */
  hkDone: {
    label: "香港考察 · 报告归档",
    pages: st => [
      { nar: true, t: "考察报告装订成册：场地、成本、旗号、招募——每一页都带着维港的风。报告的最后一页，是你的结论。" },
      { s: "陶莺", cls: "speaker-tao", t: "（接过报告，只看结论页） overseas 的第一步，从报告落笔的这一行开始。总选先开到香港——灯亮起来之后的事，让灯自己说话。★主线三达成。" },
    ],
  },
};

/* ========================================================================
   二·五、游学计划扩展（用户口径 2026-XX 批次；需 2024 采取游学计划 d.yx24="now"）
   ------------------------------------------------------------------------
   二十二期生 3 月入册的次月（monthly25[4]）月度事件 m4_25_yx：叶盛汇报北京试点
   跑通一轮，请示是否扩展到全团（决策 yx25）：
   同意（yx25=go）：游学计划存续——
     · 兼任范围扩至所有分团（f.yx25On；在册本部预备生逐人拍板 f.yx25Pending →
       m4_25_yx_pick / 行动 yx25 → UI yx25pick → applyYx25；选择具体去向（同 2024
       逐队口径扩至全团）：各分团建制队/分团预备生逐项可选，默认不兼任；建制队现编+
       本批累计 ≤20，超限兑底兼任该分团预备生；后续批次入册由 monthStart 登记）；
     · 启用游学升格渠道（行动 yx25up → yx25UpPool/applyYx25Up）：游学满 6 个月
       （YX25_UP_MONTHS）的本部预备生可升格——本部升格（升入本部各队，人气+4 羁绊+4）
       或升格至兼任分团建制队（下放建卡，人气+4 羁绊+2；≤20 超限留任兑底；
       promoBan 过滤——已入 AGENTS 升格禁令接线清单）；留任默认；
     · 2024 北京试点名单（d.yx24Roster）随同意转入 d.yx25Roster 并保留游学时长。
   拒绝（yx25=no）：游学计划终止——北京试点兼任解除（d.yx24Roster 清位），
     本年不再开放兼任拍板与升格渠道（f.yx25Ended）。
   ======================================================================== */
STORY.yx25Agree = st => {
  st.flags.yx25On = true;
  /* 2024 北京试点名单转入 yx25Roster（保留游学时长——since 取登记月） */
  const rec = st.decisions.yx25Roster = (st.decisions.yx25Roster || []);
  for (const e of (st.decisions.yx24Roster || [])) {
    if (!e || !e.name || rec.some(a => a.name === e.name)) continue;
    const mm = String(e.month || "").match(/(\d{4})-(\d{2})/);
    rec.push({ name: e.name, target: "BEJ48", team: e.target || "预备生", since: mm ? { y: +mm[1], m: +mm[2] } : { y: parseInt(st.era, 10) - 1, m: st.month } });
  }
  /* 在册本部预备生逐人拍板（已登记兼任者不重复） */
  const pend = st.members.filter(m => m.team === "PREP" && m.status === "active" && !m.branchTeam
    && !rec.some(a => a.name === m.name)).map(m => m.name);
  st.flags.yx25Pending = pend;
  Game.addLog(st, st.month, "游学计划扩展到全团：兼任范围放开至所有分团，待拍板 " + pend.length + " 人；游学升格渠道启用（满 6 个月可升格）。", "main");
  return "你在扩展方案上签了字。「偶像游学计划」从北京试点转为全团机制：本部预备生可以兼任任何一家分团，跟着各家的正式公演历练；游学满六个月的，还多了一条升格的路——要么升回本部队伍，要么直接升格进兼任分团的队伍。去留升沉，都由你逐人拍板。";
};

STORY.yx25Reject = st => {
  st.flags.yx25Ended = true;
  const rec = st.decisions.yx24Roster || [];
  for (const e of rec) {
    const m = st.members.find(x => x.name === e.name);
    if (m) m.note = (m.note ? m.note + ";" : "") + st.era + "-" + st.month + " 游学计划终止，兼任解除";
  }
  st.decisions.yx24Roster = [];
  Game.addLog(st, st.month, "游学计划终止（不扩展到全团）：北京试点兼任解除 " + rec.length + " 人。", "normal");
  return "你在报告的结论页写了「不扩展」。试点跑完了一轮，成绩单不差——但预备生终究是本部的苗，全团铺开的盘子太大，今年不冒这个进。北京的兼任记录就此归档，孩子们回归本部预备生的日常。";
};

/* ========================================================================
   三、月度事件表（monthly25）
   ======================================================================== */
STORY.monthly25 = {

  /* ---------- 1月：年度决策会·影视部停用与成员安置开启 ---------- */
  1: [
    {
      /* 【2025·1月（用户口径 2026-XX）】影视部停用·成员安置开启：
         口径：影视部有总监牵头签约的人、也有从女团奋斗出来的人，去留由总监拍板
         （保留合约 / 体面分开）。安置池 = m.film 在册签约艺人（trio 同口径动态过滤），
         保留成功率见 applyFilm25（偶像出身 75%／参演过项目 100%；非偶像 50%／参演 75%；
         保留失败视为体面分手）。文本不写死队籍，按成员卡实况动态列名。 */
      id: "m1_25_film",
      title: "1月 · 影视部停用",
      gate: st => !st.flags.film25Done && Game.film25Pool(st).length > 0,
      pages: st => {
        const names = Game.film25Pool(st).map(m => m.name).join("、");
        return [
          { nar: true, t: "年度决策会的第二天，影视部的安置名册就送到了你桌上——在册签约艺人一个不落：\n\n" + names + "\n\n名册扉页贴着集团的红头批注：影视部暂时停用，人员去留由总监逐人拍板。" },
          { s: "叶盛", cls: "speaker-yesheng", t: "总监，这里面有你牵头签约的人，也有从女团一路奋斗出来的人。保留合约还是体面分开——每签一个名字，都是一个去处。提醒一句：保留是要谈的，偶像出身、参演过项目的，把握都更大；谈不拢的，就按体面分手办。" },
        ];
      },
      choices: [
        { label: "「把名册拿来——一个一个来。」", hint: "开启影视部成员安置：逐人拍板保留合约/体面分开（默认全员预填保留，只需点需变更的成员）",
          pickMode: "film25pick" },
      ],
    },
  ],

  /* ---------- 2月：2024 最佳拍档第四季奖励回收（第一名组合双人旅行特辑） ---------- */
  2: [
    {
      /* 【2024 线伏笔回收（用户口径 2026-XX）】收官季第四季第一名组合的双人旅行综艺
         （tag bp24Travel24，6月开榜登记）本年播出——2024 线注释「待 2025 线回收」；
         本事件即该回收（同 m2_24_travel 口径：资金+30 热度+6 士气+3，当事人人气+3；可调）。
         gate：bp24Travel24 有未回收名单；used 结转防重复。无决策 tag（used 即防重复卫兵）。 */
      id: "m2_25_travel",
      title: "2月 · 双人旅行特辑",
      gate: st => !!(st.decisions.bp24Travel24 && st.decisions.bp24Travel24.members && st.decisions.bp24Travel24.members.length && !st.decisions.bp24Travel24.used),
      pages: st => {
        const names = st.decisions.bp24Travel24.members.join(" & ");
        return [
          { nar: true, t: "《最佳拍档》收官季的旅行特辑在二月上线——镜头里，" + names + " 把去年开榜那晚的合影又拍了一遍。收官季的最后一集，弹幕刷得最齐的一句是：「四季，谢谢。」" },
        ];
      },
      choices: [
        { label: "「特辑排播——给收官季画句号。」", hint: "资金+30 热度+6 士气+3；当事二人人气+3",
          effect: st => { const tr = st.decisions.bp24Travel24;
            tr.used = true;
            st.money += 30; st.heat = Math.min(100, st.heat + 6); st.morale = Math.min(100, st.morale + 3);
            for (const nm of (tr.members || [])) { const m = st.members.find(x => x.name === nm); if (m) m.pop = Math.min(100, m.pop + 3); }
            return "特辑上线当晚冲上热搜。评论区分成了两半——一半在催「海外季」，一半在说「舍不得」。\n\n（2024 线伏笔回收：bp24Travel24 已结转（used=true）。资金+30 热度+6 士气+3；" + (tr.members || []).join("、") + " 人气+3。）"; } },
      ],
    },
  ],

  /* ---------- 4月：游学计划扩展拍板（需 2024 采取游学计划；二十二期生 3 月入册的次月） ---------- */
  4: [
    {
      /* 【2025·4月（用户口径 2026-XX 批次）】游学计划扩展：2024 北京试点（d.yx24=now）跑通
         一轮，二十二期生 3 月入册的次月，叶盛请示是否扩展到全团。两案拍板（决策 yx25）：
         同意（f.yx25On）：兼任范围扩至所有分团 + 游学升格渠道（满 6 月，可选本部升格或
           升格至兼任分团建制队）——见二·五节；拒绝：游学计划终止（试点兼任解除）。
         叶盛办公室请示（非「XXX来电」开场，不走来电模拟）。 */
      id: "m4_25_yx",
      title: "4月 · 游学计划 · 扩展拍板",
      gate: st => st.decisions.yx24 === "now" && !st.decisions.yx25,
      pages: st => [
        { nar: true, t: "四月初，二十二期生入册满月。叶盛拿着一份总结报告敲门进来——封面印着「偶像游学计划·北京试点年度总结」。" },
        { s: "叶盛", cls: "speaker-yesheng", t: "总监，游学计划在北京试点跑了一轮：兼任的孩子跟着 BEJ48 的正式公演历练，成长曲线比留守预备生明显；北京的舞台也因为总部资源倾斜热闹了不少。现在有个决定要做——是否扩展到全团？" },
        { s: "叶盛", cls: "speaker-yesheng", t: "（把报告翻到建议页）扩展之后，兼任范围放开到所有分团；另外我建议加一条新规矩——游学满六个月的预备生，可以走新的升格渠道：要么升回本部队伍，要么直接升格进兼任分团的队伍。留不留、升不升，都由您逐人拍板。" },
      ],
      choices: [
        { label: "「同意——扩展到全团，游学计划存续。」", hint: "游学计划存续：可兼任所有分团（逐人拍板，默认不兼任）；启用游学升格渠道（游学满 6 月可选本部升格或升格至兼任分团建制队）",
          tag: "yx25", value: "go",
          effect: st => STORY.yx25Agree(st) },
        { label: "「拒绝——试点到此为止。」", hint: "游学计划终止：北京试点兼任解除，本年不再开放兼任与升格渠道",
          tag: "yx25", value: "no",
          effect: st => STORY.yx25Reject(st) },
      ],
    },
    {
      /* 【2025·4月】游学扩展·兼任拍板选将窗（同意后链内跟进；gate=f.yx25Pending；
         含 pickMode 的事件不走来电路径，独立成卡）：为在册本部预备生逐人选择兼任分团
         （默认不兼任；选择具体去向=各分团建制队/分团预备生逐项可选，建制队现编+本批累计 ≤20 超限兑底兼任该分团预备生）。
         后续批次入册走行动区「游学计划·兼任拍板」（yx25 → 同一选将窗）。 */
      id: "m4_25_yx_pick",
      title: "4月 · 游学计划 · 兼任拍板",
      gate: st => !!(st.flags.yx25Pending || []).length,
      pages: st => [
        { nar: true, t: "扩展方案签发。名单上是在册的本部预备生——从这一批起，游学的舞台不再只有北京。" },
        { s: "叶盛", cls: "speaker-yesheng", t: "去向逐人拍板：各分团的建制队伍、预备生席都可去——具体到哪支队伍，您逐人点。也可以先留在本部。兼任不调动，人还是本部的人，只是多了一个舞台。" },
      ],
      choices: [
        { label: "逐人定去向——游学名单敲定", hint: "选择具体去向（各分团建制队/分团预备生逐项可选；默认不兼任留本部，只需点击需外派的成员）；兼任不调动，保留本部在籍；建制队现编+本批 ≤20，超限兑底兼任该分团预备生",
          pickMode: "yx25pick" },
      ],
    },
    {
      /* 【2025·4月（用户口径 2026-12-03 批次）】毕业安置八人（同 2024·10 grad24 口径）：
         段艺璇/曾艾佳/刘力菲/卢静/张笑盈/沈小爱 年满 30 岁合约到期；
         唐莉佳 接近 30 岁、培养到位；张幼柠 培养到位。
         拍板权限（用户口径 2026-12-21）：删除兼任门槛——全员逐人拍板（pickGrad25），
         分团在籍不再默认荣誉毕业生。
         合同到期事项非违纪不挂失格值。 */
      id: "m4_25_grad8",
      title: "4月 · 合约将满",
      gate: st => !st.flags.grad25Done && Game.grad25PoolAll(st).length > 0,
      pages: st => [
        { nar: true, t: "四月的月度会上，叶盛把一摞合同摆在桌上——段艺璇、曾艾佳、刘力菲、卢静、张笑盈、沈小爱、唐莉佳、张幼柠，八份。" },
        { s: "叶盛", cls: "speaker-yesheng", t: "总监，六个人的合同今年到期——段艺璇、曾艾佳、刘力菲、卢静、张笑盈、沈小爱，都年满三十了。唐莉佳快三十，培养早就到位；张幼柠也是培养到位的一批。老章程：续约、影视约、毕业、转岗。" },
      ],
      choices: [
        { label: "「把名册拿来——一个一个来。」", hint: "开启毕业安置：逐人拍板去向（默认全员续约，只需点需变更的成员；全部成员可拍板，含分团在籍）",
          gate: st => Game.grad25Pool(st).length > 0,
          pickMode: "pickGrad25" },
      ],
    },
  ],

  /* ---------- 5月：梁子瑄因学业请求暂休（两案拍板，同 2024 学业退团口径） ---------- */
  5: [
    {
      /* 【2025·5月（用户口径 2026-XX 批次）】梁子瑄（GNZ48 十六期生·2024-05 入团）因学业
         请求暂休：两案拍板（决策 lzz25）——同 2024·3 朱涵佳 / 2024·8 冼燊楠 学业退团口径
         （zhj24/xsn24）：①rest 留籍休学（保留队籍位置，学业间隙可归队——2026+ 归队钩子，
         回收口径待用户补充）②release 允许解约（学业原因协商解约免收违约金）。
         【同源陷阱①】登记权归选项 tag/value（lzz25），effect 不写 decisions、不读同 key 卫兵；
         gate 以 decisions.lzz25 关窗。学业退团非违纪，不挂失格值修正。
         【归属动态】入团到事件隔一年，玩家操作（升格/分队等）可能改变队籍——
         文案归属按卡面实况动态派生，不写死分团预备生。 */
      id: "m5_25_lzz",
      title: "5月 · 学业与舞台",
      gate: st => {
        if (st.decisions.lzz25) return false;
        const m = st.members.find(x => x.name === "梁子瑄");
        return !!m && m.status !== "left" && m.status !== "rest" && !m.hall;
      },
      pages: st => {
        const m = st.members.find(x => x.name === "梁子瑄");
        const grp = m
          ? (m.status === "branch" ? (m.branchLabel ? (Game.brSubOf(m) ? m.branchLabel : m.branchTeam + "（预备生）") : (m.branchTeam || m.team))
            : m.team === "PREP" ? "本部预备生" : m.team)
          : "GNZ48";
        return [
        { nar: true, t: "五月的排练日历刚贴上墙，人事部转进来一份申请——" + grp + "成员梁子瑄，请求暂休。附页里夹着一张下学期的课表，空格密得像公演排期。" },
        { s: "梁子瑄", cls: "", t: "总监，对不起……开学之后课越来越重，两头跑我真的快撑不住了。我不是不想留在这个舞台——只是想先把书读完，再回来好好站上舞台。合约怎么办，我听公司的。" },
        { s: "叶盛", cls: "speaker-yesheng", t: "（收走申请前多看了一眼）总监，她去年五月才入团，正是长功的时候。留籍休学，位置给她留着——这钱不亏；放她走，也别让孩子带着怨气离开。您的场合，您拍板。" },
        { nar: true, t: "（留籍休学：位置保留，学业间隙随时可归队；允许解约：学业原因协商解约，免收违约金。）" },
        ];
      },
      choices: [
        { label: "「合约保留，暂休专注学业。」", hint: "梁子瑄暂休留籍（保留队籍位置）：士气+2（人心安定）",
          tag: "lzz25", value: "rest",
          effect: st => {
            const m = st.members.find(x => x.name === "梁子瑄");
            if (!m || m.status === "left" || m.status === "rest") return "批条还没签，人事先递来消息——梁子瑄已经不在在册名单上了。（未生效）";
            m.status = "rest";
            m.note = (m.note ? m.note + ";" : "") + "2025-05 学业暂休（保留队籍，学业间隙可归队）";
            st.morale = Math.min(100, st.morale + 2);
            Game.addLog(st, st.month, "梁子瑄 暂休（保留队籍·专注学业）。", "normal");
            return "你在申请上批了「保留合约，暂休赴学」：课业期间位置永远给她留着。她愣了好几秒，躬身的时候声音都在抖：「谢谢公司……我读完书，一定回来。」\n\n有了朱涵佳和冼燊楠的先例，孩子们都知道——在这家公司，读书不是终点。";
          } },
        { label: "「尊重她的选择，允许解约。」", hint: "梁子瑄协商解约离团（免收违约金）：士气-2",
          tag: "lzz25", value: "release",
          effect: st => {
            const m = st.members.find(x => x.name === "梁子瑄");
            if (!m || m.status === "left" || m.status === "rest") return "解约协议还没拟好，人事先递来消息——梁子瑄已经不在在册名单上了。（未生效）";
            m.status = "left";
            m.note = (m.note ? m.note + ";" : "") + "2025-05 学业原因协商解约离团（免收违约金）";
            st.morale = Math.max(0, st.morale - 2);
            Game.addLog(st, st.month, "梁子瑄 协商解约离团（专注学业）。", "bad");
            return "解约协议一周后签妥。学业原因，公司免收违约金，她鞠了很长的一个躬：「谢谢这条河载过我——等我把书读完，看还有没有缘份再回来。」\n\n叶盛送她出门，回来在你办公桌前站了很久，什么都没说。";
          } },
      ],
    },
  ],

  /* ---------- 6月：网络小总选拍板（主线二阶段2 未走主线时弹出——总选前两月，必须选择完才可过月） ---------- */
  6: [
    {
      /* 【2025·6月（用户口径 2026-12-01 批次）】网络小总选（主线二阶段2）：星梦剧院未建立之时
         曾搞过网络投票总选——元宇宙+AIGC 技术成熟，可在总选前搞网络小总选增加收入。
         评判标准与常规总选不同：影响因素只含人气、MC；小总选 TOP16 在正式总选获得加成。
         未走主线时以月度事件弹出（必须选择完才可过月）；主线阶段2 已拍板时本事件 gate 关闭
         （setPf25Net 同一入口，阶段已决则主线到段自动略过）。同意→成绩总选前一月（7月）开榜。 */
      id: "m6_25_net",
      title: "6月 · 网络小总选",
      gate: st => !st.decisions.pf25Net,
      pages: st => [
        { nar: true, t: "邓森林抱着一台笔记本进来——屏幕上是还在内测的塞纳河48 后台。" },
        { s: "邓森林", cls: "", t: "总监，星梦剧院还没建起来的时候，咱们搞过网络投票总选——老粉丝都还记得。现在元宇宙的技术和 AIGC 都提上日程了，正式总选之前，咱们可以先办一场网络小总选：线上开榜、线上拉票，收入是实打实的。" },
        { s: "邓森林", cls: "", t: "（压低声音）不过丑话说前头——网络总选的评判标准和常规总选不太一样：影响因素只有人气和 MC。小总选的 TOP16，正式总选时能拿加成。办不办，您拍板。" },
      ],
      choices: [
        { label: "「同意——小总选提上日程。」", hint: "总选前一月（7月）开榜；影响因素只含人气、MC；TOP16 总选加成",
          effect: st => Game.setPf25Net("go").text },
        { label: "「拒绝——总选的仪式感不拆分。」", hint: "不举办网络小总选",
          effect: st => Game.setPf25Net("no").text },
      ],
    },
  ],

  /* ---------- 9月：朱涵佳/冼燊楠 学业暂休回归（2024 留籍拍板的回收）+ 中秋（unshift）+ 预备生汇报公演（末尾通用挂载） ---------- */
  9: [
    {
      /* 【2025·9月（用户口径 2026-XX 批次）】学业暂休回归：2024 年朱涵佳（m3_24_zhj）/
         冼燊楠（m8_24_xsn）拍板「rest 暂休留籍（保留队籍位置）」者，学业完成归队——
         队籍原样恢复（本部→active 原队 / 分团→branch 原队），士气+3 热度+2
         （同 2017 陈怡馨归队口径）；release（已解约）不触发（terminate 口径），
         两人逐人独立判定（可一人归队）。决策 studyBack25 登记（已归队不再触发）。
         学业完成非违纪不挂失格值；文案不写死队籍（按卡面实况恢复）。 */
      id: "m9_25_study_back",
      title: "9月 · 学业完成 · 归队",
      gate: st => {
        if (st.decisions.studyBack25) return false;
        const ok = nm => { const m = st.members.find(x => x.name === nm); return !!m && m.status === "rest"; };
        return (st.decisions.zhj24 === "rest" && ok("朱涵佳")) || (st.decisions.xsn24 === "rest" && ok("冼燊楠"));
      },
      pages: st => {
        const names = [];
        if (st.decisions.zhj24 === "rest" && (st.members.find(x => x.name === "朱涵佳") || {}).status === "rest") names.push("朱涵佳");
        if (st.decisions.xsn24 === "rest" && (st.members.find(x => x.name === "冼燊楠") || {}).status === "rest") names.push("冼燊楠");
        return [
          { nar: true, t: "九月，" + names.join("、") + "的学位证明和亲笔信前后脚送到你桌上——信都不长，最后一句是同一句：「说好的回来，我们做到了。」" },
          { s: "叶盛", cls: "speaker-yesheng", t: "（翻着名册）她们的名字一直留着——暂休赴学，不是离团。队籍位置原样保留着，随时可以归队。总监，批吧。" },
        ];
      },
      choices: [
        { label: "「归队——欢迎回来。」", hint: "保留队籍原样归队（本部→原队 / 分团→原队）：士气+3 热度+2",
          effect: st => {
            const back = [];
            for (const pair of [["朱涵佳", "zhj24"], ["冼燊楠", "xsn24"]]) {
              const nm = pair[0], tag = pair[1];
              if (st.decisions[tag] !== "rest") continue;
              const m = st.members.find(x => x.name === nm);
              if (!m || m.status !== "rest") continue;
              if (m.branchTeam) { m.status = "branch"; }
              else { m.status = "active"; }
              m.note = (m.note ? m.note + ";" : "") + "2025-09 学业完成归队（" + (m.branchTeam ? m.branchLabel || m.branchTeam : "Team " + m.team) + "）";
              back.push(nm);
            }
            st.decisions.studyBack25 = back;
            st.morale = Math.min(100, st.morale + 3);
            st.heat = Math.min(100, st.heat + 2);
            Game.addLog(st, st.month, "学业暂休归队：" + back.join("、") + "（保留队籍原样恢复）。", "good");
            return "名单贴出：" + back.join("、") + "——队籍位置原样保留，归队像回家一样自然。孩子们围着她们问学校里的事，排练房热闹了一整个下午。";
          } },
      ],
    },
  ],

  /* ---------- 9月挂载说明：中秋（midAutumn unshift）与预备生汇报公演（prepStageShared）
     由文件末尾通用挂载块进入本表，不在此处重复登记。 ---------- */

  /* ---------- 10月：谢珊珊私联风波·开除拍板（两案）＋ 冯思佳私联地下男团（两案） ---------- */
  10: [
    {
      /* 【2025·10月（用户口径 2026-12-03 批次）】谢珊珊（二十二期生·本部预备生，
         2025-03-29 入册）被爆料与粉丝私联，且私联粉丝披露其出道前违反公序良俗的黑料，
         公司背调流程被舆论指责糊弄了事。两案拍板：
         ①仅开除（照章开除，违纪解除不支付解约金）
         ②开除并召开会议（开除同①＋登记 f.sss25Meet → 11月「招募整改会议」事件）。
         gate：谢珊珊本部预备生在册（active & team=PREP，非殿堂）；已离册/未入册不触发。
         【违规事件·失格值修正】私联属成员违纪：两案均调 violationDqHit（本部预备生池
         teamKey=PREP，同队 dq+2）＋开除离团后 dqCalmMark 免涨窗（先置 left 再调，
         cardMatch 无同名双卡无需 match）。单卡（data_members 1795）无重名风险。
         【同源陷阱①】登记权归选项（tag sss25），effect 不得以 decisions.sss25 作卫兵；
         会议事件 gate 读 flags.sss25Meet（旗标）而非 decisions。
         学业/私联类处理：开除不付解约金（同 jyh23 fire 口径）。数值 Agent 拟定可调：
         士气-2 热度-3（私联+黑料双重舆情）。
         【事件门控规范 2026-12-20】gate 去除 PREP 队籍限定（玩家升格/游学等经营行动
         不得阻断事件触发）；violationDqHit 连带队伍键随成员当前队籍自适应。 */
      id: "m10_25_sss",
      title: "10月 · 私联与黑料",
      violation: "私联",   // 【违规事件类型 tag】队友失格值连带（violationDqHit 按当前队籍）；开除离团后 dqCalmMark 免涨窗
      gate: st => !st.decisions.sss25
        && st.members.some(m => m.name === "谢珊珊" && m.status !== "left" && !m.hall),
      pages: () => [
        { nar: true, t: "十月的一个深夜，一个营销号的长文帖挂上了热搜——标题只有八个字：「预备生谢珊珊 私联」。\n\n聊天记录、见面照片、转账截图，一样一样排出来。发帖的不是路人，正是那位「大粉丝」本人——合作谈崩了，他把一切都抖了出来。" },
        { s: "陶莺", cls: "speaker-tao", t: "总监，事情比热搜更大。他不光挂了私联记录，还把谢珊珊出道前的旧事一并抖了出来——几段违反公序良俗的黑料，有图有细节。评论区已经烧到我们头上了：招人之前到底做没做背调？公司现在被指责背调糊弄了事，舆情组的话术压不住这个走向。" },
        { s: "叶盛", cls: "speaker-yesheng", t: "她入团才半年多。私联是实锤，黑料是旧账——但这两笔账，现在都算在公司头上。章程只给了一条路的开法：开除。问题是要不要把这件事，变成一次整改的起点。" },
        { s: "陶莺", cls: "speaker-tao", t: "两条路摆在桌面上：只发一纸开除通告，把舆情压下去；或者开除之外，紧急召开一场会议，把后续招募的形式一并议掉——背调怎么补、口子怎么收，都得有个说法。您拍板。" },
      ],
      choices: [
        { label: "「照章开除——通告即日发出。」", hint: "仅开除：违纪解除不支付解约金；士气-2 热度-3",
          tag: "sss25", value: "fire",
          effect: st => {
            const m = st.members.find(x => x.name === "谢珊珊" && x.status !== "left");
            if (m) { m.status = "left"; m.note = (m.note ? m.note + "；" : "") + "2025-10 私联风波·照章开除离团（违纪解除，不支付解约金）"; }
            const hitTail = Game.violationDqHit(st, "谢珊珊");   // 违规事件·预备生池失格值连带（离团后调用，teamKey=PREP）
            Game.dqCalmMark(st, "谢珊珊");   // 违规离团 → 原队伍其后 2 个月失格值不自然增长
            st.morale = Math.max(0, st.morale - 2);
            st.heat = Math.max(0, st.heat - 3);
            return "开除通告当天挂上了官网：「谢珊珊，在团期间私联粉丝、严重违反公司纪律——经总部核准，予以开除，即日离团。」\n\n通告没有提黑料，也没有提背调。评论区骂了三天，热搜慢慢沉了下去；只是招新帖下面，从此多了一种固定的留言：「背调做了吗？」" + (hitTail ? "\n\n" + hitTail : "");
          } },
        { label: "「开除之外——本周召开招募整改会议。」", hint: "开除（同左）＋登记会议：11月召开「招募整改会议」商议后续招募形式（内容见下一事件）",
          tag: "sss25", value: "fireMeet",
          effect: st => {
            const m = st.members.find(x => x.name === "谢珊珊" && x.status !== "left");
            if (m) { m.status = "left"; m.note = (m.note ? m.note + "；" : "") + "2025-10 私联风波·照章开除离团（违纪解除，不支付解约金）"; }
            const hitTail = Game.violationDqHit(st, "谢珊珊");   // 违规事件·预备生池失格值连带（离团后调用，teamKey=PREP）
            Game.dqCalmMark(st, "谢珊珊");   // 违规离团 → 原队伍其后 2 个月失格值不自然增长
            st.morale = Math.max(0, st.morale - 2);
            st.heat = Math.max(0, st.heat - 3);
            st.flags.sss25Meet = true;   // 会议事件钩子（11月 m11_25_sss_meet，gate 读旗标）
            return "开除通告当天挂上了官网，同一份内部通知发到了各部门：本周五，总监办公室，招募整改会议，运营、培训、舆情三线到场。\n\n舆情组的朋友圈里流传着一句话：这次的会，不能再像上次背调那样走过场了。" + (hitTail ? "\n\n" + hitTail : "");
          } },
      ],
    },
    {
      /* 【2025·10月（用户口径 2026-12-03 批次）】冯思佳（六期生·2026-12-03 批次口径：
         BEJ48 Team E 在籍·2016-04 入团）被曝私联，且私下运营着一支地下偶像男团。
         两案拍板（同 2023·7 江雨航 jyh23 口径）：
         ①开除（违纪解除不支付解约金；士气-2 热度-3）
         ②移籍 IDFT（训练生池不计薪自动停薪；promoBanUntil=2026-09 一年内不得升格——
           总选入榜升格登记/拍板窗/applyGe20Idft 三处过滤，升格禁令接线清单口径；
           羁绊-6 士气-2 热度-2）。
         gate：冯思佳分团在册（branch，非殿堂）未决策；归属文案按卡面实况动态派生
         （branchTeam || team，不写死团体——团体归属动态规范）。
         【违规事件·失格值修正】私联属成员违纪：两案均调 violationDqHit（branchTeam
         同队 dq+2）；fire 开除离团 → dqCalmMark 免涨窗；idft 移籍非解约/暂休，不设免涨窗。
         【同源陷阱①】登记权归选项（tag fsj25），effect 不得以 decisions.fsj25 作卫兵。 */
      id: "m10_25_fsj",
      title: "10月 · 私联与地下男团",
      violation: "私联",   // 【违规事件类型 tag】同队队员失格值连带（violationDqHit）；fire 离团后 dqCalmMark 免涨窗
      gate: st => !st.decisions.fsj25
        && st.members.some(m => m.name === "冯思佳" && m.status === "branch" && m.branchTeam && !m.hall),
      pages: st => {
        const m = st.members.find(x => x.name === "冯思佳" && x.status === "branch");
        const tk = m ? (m.branchTeam || m.team) : "分团";
        return [
          { nar: true, t: "十月过半，一段聊天记录在粉丝群流传了一夜之后，挂上了营销号的头条——发帖人自称是冯思佳的「大粉丝」，配图有转账截图、有后台合影，时间线拉了整整一年。\n\n但真正引爆词条的是帖子的后半段：她不只是在私联——她还私下运营着一支地下偶像男团。排练场地、演出票务、粉丝群管理，全都出自她本人的微信。帖子里附了男团的演出预告海报，日期就在下个月。" },
          { s: "陶莺", cls: "speaker-tao", t: "总监，情况核实过了。私联是实锤；地下男团那件事更麻烦——运营了大半年，场地租赁合同上都有她的签名。她在团九年了，元老级的资历，现在热搜上挂着「" + tk + "成员开男团」。" },
          { s: "叶盛", cls: "speaker-yesheng", t: "九年……私联是章程红线，地下男团更是踩了竞业与形象的底线。舆论不会给妥协留位置的——开除，还是移籍训练生池？这是她人生的岔路口，也是章程的岔路口。您拍板。" },
        ];
      },
      choices: [
        { label: "「照章开除——通告即日发出。」", hint: "开除离团（违纪解除·不支付解约金）：士气-2 热度-3",
          tag: "fsj25", value: "fire",
          effect: st => {
            const m = st.members.find(x => x.name === "冯思佳" && x.status === "branch" && x.branchTeam);
            if (m) { m.status = "left"; m.note = (m.note ? m.note + "；" : "") + "2025-10 私联及私下运营地下偶像男团风波·照章开除离团（违纪解除，不支付解约金）"; }
            const hitTail = Game.violationDqHit(st, "冯思佳", { branchTeam: m && m.branchTeam });   // 违规事件·同队失格值连带（离团后调用，保留 branchTeam 消歧）
            Game.dqCalmMark(st, "冯思佳", { branchTeam: m && m.branchTeam });   // 违规离团 → 原队伍其后 2 个月失格值不自然增长
            st.morale = Math.max(0, st.morale - 2);
            st.heat = Math.max(0, st.heat - 3);
            const tk = (m && m.branchTeam) || "分团";
            return "开除通告当晚挂上了官网：「冯思佳，在团期间私联粉丝并违规从事团队外偶像经营活动——经总部核准，予以开除，即日离团。」\n\n那支地下男团的演出预告，第二天就从所有票务页面消失了；她的粉丝群在几小时内解散，九年攒下的应援色，散得比进团时还快。" + (hitTail ? "\n\n" + hitTail : "");
          } },
        { label: "「移籍 IDFT 训练生池——观察一年，期间不得升格。」", hint: "移籍 IDFT：训练生池不计薪（自动停薪）；一年内不得升格（总选入榜升格三处过滤）；羁绊-6 士气-2 热度-2",
          tag: "fsj25", value: "idft",
          effect: st => {
            const m = st.members.find(x => x.name === "冯思佳" && x.status === "branch" && x.branchTeam);
            const hitTail = m ? Game.violationDqHit(st, "冯思佳", { branchTeam: m.branchTeam }) : "";   // 违规事件·同队失格值连带（移籍前调用）
            if (m) {
              m.status = "idft"; m.team = "IDFT"; m.branchTeam = null; m.branchLabel = null;
              m.captain = false; m.vice = false; delete m.sub;
              m.bond = Math.max(1, (m.bond || 0) - 6);
              m.promoBanUntil = "2026-09";   // 禁止升格 1 年（2025-10 起算，含当月计 12 个月→起点+11 月；月精度含当月——登记/拍板/落地三处过滤，同 jyh23 口径；成员卡字段 carryTo 全量携带，跨年/跨线生效，到期自动解除）
              m.note = (m.note ? m.note + "；" : "") + "2025-10 私联及地下男团风波：移籍 IDFT 观察（停薪·一年内不得升格）";
            }
            st.morale = Math.max(0, st.morale - 2);
            st.heat = Math.max(0, st.heat - 2);
            return "处罚公告当晚挂上官网：「冯思佳，私联粉丝并违规从事团队外偶像经营活动——即日起移回训练生池观察，停发工资一年，一年内不得参与任何升格评定。」\n\n训练生池不计薪——工资册上少了一行名字；总选入榜升格的名单里，她的名字也会被划掉，直到明年年中。\n\n有老粉在超话里发了一条长文，只写了一句话：「九年了，这次真的只能是等待观察。」" + (hitTail ? "\n\n" + hitTail : "");
          } },
      ],
    },
  ],

  /* ---------- 11月：招募整改会议（10月谢珊珊事件选「开除并开会」的后续） ---------- */
  11: [
    {
      /* 【2025·11月（用户口径 2026-12-03 批次；同日二次口径：会议内容改写）】招募整改会议：
         10月谢珊珊私联风波选「开除并开会」（f.sss25Meet）的后续事件。
         会上陶莺提出：10月两起风波（私联实锤与出道前黑料连环爆）直指公司背调工作的纰漏，
         但背调工作没法展示给大众看——最好的方式是利用线上平台，恰好契合集团发展方向：
         **直播招募面试的全过程**，由各位总监轮流与人事专员嘉瑶一起出镜直播。
         单确认选项（决策 tag sss25Meet=live 关窗）：热度+3 士气+2（Agent 拟定可调）；
         嘉瑶为本批次新增 NPC（人事专员）。
         gate：f.sss25Meet 且未拍板（decisions.sss25Meet）；无违纪不挂 violation。
         【同源陷阱①】登记权归选项（tag sss25Meet），effect 不得以 decisions.sss25Meet 作卫兵。
         文案当时视角无穿越：只定下直播招募的方向，不预告未来年份入册细节。 */
      id: "m11_25_sss_meet",
      title: "11月 · 招募整改会议",
      gate: st => !!st.flags.sss25Meet && !st.decisions.sss25Meet,
      pages: () => [
        { nar: true, t: "十一月，总监办公室的长桌坐满了人。舆情、培训、运营三线的负责人都在，桌上摊着一份刚打印出来的《招募流程复盘》——扉页印着上个月那个名字。" },
        { s: "陶莺", cls: "speaker-tao", t: "总监，先把丑话说完：10月的两起风波——私联的实锤，和出道前黑料的连环爆——烧的表面上是她，实际上烧的是我们的背调工作。舆论的判断已经下了：背调形同虚设，公司糊弄了事。" },
        { s: "陶莺", cls: "speaker-tao", t: "但这里有个死结：背调这件事，做得再扎实也没法摆到大众面前——总不能把候选人的调查档案贴出来给网友看。功夫做在暗处，观众看不见，就等于没做。" },
        { s: "陶莺", cls: "speaker-tao", t: "所以我的建议是换个思路——把能亮出来的东西亮出来：直播招募面试的全过程。面试现场、评分、导师点评，一段不剪地放到线上平台。这恰好契合集团线上的发展方向；候选人被放在聚光灯下审一遍，比任何一纸背调声明都有说服力。" },
        { s: "叶盛", cls: "speaker-yesheng", t: "出镜的人选呢？面试官本身就是话题。让谁坐到镜头前？" },
        { s: "陶莺", cls: "speaker-tao", t: "两位一组：各位总监轮流坐镇——您、叶总，往后各条线的负责人轮着来；人事这边固定由嘉瑶搭档。她是人事专员，背调档案就过她的手——让背调经手人亲自坐在直播镜头前，本身就是对「糊弄了事」最直接的回应。" },
        { s: "嘉瑶", cls: "speaker-npc", t: "（在会议记录上落下最后一行）各位总监的档期我来排——第一期直播面试的流程框架，本周内放到各位桌上过目。" },
      ],
      choices: [
        { label: "「就这么定——面试全程上直播。」", hint: "直播招募面试：热度+3 士气+2",
          tag: "sss25Meet", value: "live",
          effect: st => {
            st.heat = Math.min(100, st.heat + 3);
            st.morale = Math.min(100, st.morale + 2);
            return "会议纪要当天成文：下一期招募起，面试全程线上直播——面试现场不剪片，评分当场亮分，各位总监轮流坐镇，人事专员嘉瑶固定搭档主持。\n\n公告发出去的当晚，那条「背调做了吗」的热评下面，出现了一条被顶到最上面的回复：「以后不用问了——面试全程直播，镜头底下选出来的人。」";
          } },
      ],
    },
    {
      /* 【2025·11月（用户口径 2026-12-03 批次）】邓甲楠（二十三期生·本部预备生，
         2025-09-23 入册）严重违反艺人管理条例——在直播中发布不良言论。
         叶盛建议开除。两案拍板（同 jyh23/fsj25 口径）：
         ①开除（违纪解除不支付解约金；士气-2 热度-3）
         ②移籍 IDFT（停薪自动；promoBanUntil=2026-10 一年内不得升格——总选入榜升格
           三处过滤；羁绊-6 士气-2 热度-2）。
         gate：邓甲楠本部预备生在册（active & team=PREP，非殿堂）未决策。
         【违规事件·失格值修正】直播不良言论属成员违纪：两案均调 violationDqHit
         （预备生池 teamKey=PREP，同队 dq+2）；fire 开除离团 → dqCalmMark 免涨窗；
         idft 移籍非解约/暂休，不设免涨窗。单卡无重名无需 match。
         【事件门控规范 2026-12-20】gate/effect 去除 PREP 队籍限定（玩家升格等
         经营行动不得阻断事件触发）；violationDqHit 连带队伍键随成员当前队籍自适应。
         【同源陷阱①】登记权归选项（tag djn25），effect 不得以 decisions.djn25 作卫兵。
         文案当时视角无穿越。 */
      id: "m11_25_djn",
      title: "11月 · 直播不良言论",
      violation: "直播不良言论",   // 【违规事件类型 tag】队友失格值连带（violationDqHit 按当前队籍）；开除离团后 dqCalmMark 免涨窗
      gate: st => !st.decisions.djn25
        && st.members.some(m => m.name === "邓甲楠" && m.status !== "left" && !m.hall),
      pages: () => [
        { nar: true, t: "十一月下旬的一个晚上，邓甲楠的个人直播切片被剪成了合集，在粉丝群和营销号之间传了一整夜——几段不当言论，一句比一句出格，连剪辑都没有留任何回旋的余地。" },
        { s: "叶盛", cls: "speaker-yesheng", t: "总监，艺人管理条例里她踩了不止一条——直播言行规范、公序良俗条款，两条都是红字。切片传得比官方声明还快，舆情组凌晨就在等口径了。我的建议很明确：开除。她入团才两个月，基础都没打牢，就敢在直播里说这种话——留着，只会是第二个热搜体。" },
        { s: "陶莺", cls: "speaker-tao", t: "开除是一刀切的说法。还有一条路：移回训练生池观察——不计薪，禁升一年，让她自己想清楚还站不站得了这个舞台。章程两条路都摆得下，但得您来落章。" },
      ],
      choices: [
        { label: "「照章开除——通告即日发出。」", hint: "开除离团（违纪解除·不支付解约金）：士气-2 热度-3",
          tag: "djn25", value: "fire",
          effect: st => {
            const m = st.members.find(x => x.name === "邓甲楠" && x.status !== "left");
            if (m) { m.status = "left"; m.note = (m.note ? m.note + "；" : "") + "2025-11 直播不良言论风波·照章开除离团（违纪解除，不支付解约金）"; }
            const hitTail = Game.violationDqHit(st, "邓甲楠");   // 违规事件·预备生池失格值连带（离团后调用，teamKey=PREP）
            Game.dqCalmMark(st, "邓甲楠");   // 违规离团 → 原队伍其后 2 个月失格值不自然增长
            st.morale = Math.max(0, st.morale - 2);
            st.heat = Math.max(0, st.heat - 3);
            return "开除通告当天挂上了官网：「邓甲楠，在直播中发表不良言论、严重违反艺人管理条例——经总部核准，予以开除，即日离团。」\n\n她的直播间被平台永久封禁；切片合集的热度撑了两天，被直播招募面试的官宣压了下去。入团两个月，离团只用了一纸通告。" + (hitTail ? "\n\n" + hitTail : "");
          } },
        { label: "「移籍 IDFT 训练生池——观察一年，期间不得升格。」", hint: "移籍 IDFT：训练生池不计薪（自动停薪）；一年内不得升格（总选入榜升格三处过滤）；羁绊-6 士气-2 热度-2",
          tag: "djn25", value: "idft",
          effect: st => {
            const hitTail = Game.violationDqHit(st, "邓甲楠");   // 违规事件·预备生池失格值连带（移籍前调用）
            const m = st.members.find(x => x.name === "邓甲楠" && x.status !== "left");
            if (m) {
              m.status = "idft"; m.team = "IDFT"; m.branchTeam = null; m.branchLabel = null;
              m.captain = false; m.vice = false; delete m.sub;
              m.bond = Math.max(1, (m.bond || 0) - 6);
              m.promoBanUntil = "2026-10";   // 禁止升格 1 年（2025-11 起算，含当月计 12 个月→起点+11 月；月精度含当月——登记/拍板/落地三处过滤，同 jyh23 口径；成员卡字段 carryTo 全量携带，跨年/跨线生效，到期自动解除）
              m.note = (m.note ? m.note + "；" : "") + "2025-11 直播不良言论风波：移籍 IDFT 观察（停薪·一年内不得升格）";
            }
            st.morale = Math.max(0, st.morale - 2);
            st.heat = Math.max(0, st.heat - 2);
            return "处罚公告当晚挂上官网：「邓甲楠，在直播中发表不良言论、严重违反艺人管理条例——即日起移回训练生池观察，停发工资一年，一年内不得参与任何升格评定。」\n\nIDFT 训练生池不计薪——从本月起，工资册上少了一行名字；总选入榜升格的名单里，这个名字也会被划掉，直到明年年底。" + (hitTail ? "\n\n" + hitTail : "");
          } },
      ],
    },
    {
      /* 【2025·11月（用户口径 2026-12-21 批次）】曾昕妍（二十三期预备生，2025-09-23 入册）
         未经报备与刘若熙一同和素人吃饭被拍到。曾昕妍解释：只是私下的朋友，恰好过生日；
         公司无相应证据证明私联行为（对方是素人非粉丝，私联说法站不住脚）。两案拍板：
         ①私下提醒——羁绊+4；失格值停涨半年（flags.dqHoldList，2025-11 起算含当月 6 个月
           至 2026-04，跨年泛化同 wageWaiveList 口径；仅停自然增长，已攒 dq 仍可触发违规）；
         ②严格管控小惩大诫——停发工资 3 个月（flags.wageWaiveList，2025-11 起算跨年泛化）
           + 失格值停涨半年（同①口径——无实锤不累积）。
         gate：曾昕妍在册（非离团/殿堂——事件门控规范：不限队籍，玩家升格等经营行动
         不得阻断触发）未决策；刘若熙为同行，用户口径未提及处罚，仅文案出场。
         【同源陷阱①】登记权归选项（tag zxyMeal25），effect 不得以 decisions.zxyMeal25 作卫兵。
         文案当时视角无穿越。 */
      id: "m11_25_zxy_meal",
      title: "11月 · 未报备聚餐风波",
      gate: st => !st.decisions.zxyMeal25
        && st.members.some(m => m.name === "曾昕妍" && m.status !== "left" && !m.hall),
      pages: () => [
        { nar: true, t: "十一月中，一组饭局照片在小群里流传开来：曾昕妍和刘若熙，与一名年轻男子同桌吃饭，有说有笑——全程未经报备。照片转到舆情组手里的时候，通报的标题已经拟好了两个版本，就等你选哪个发。" },
        { s: "叶盛", cls: "speaker-yesheng", t: "总监，规矩写在艺人管理条例第一条：外出私宴必须报备。她们两个，一个手续都没走。对方是素人不是粉丝——私联的说法站不住脚，我们手里也没有任何实锤。但「未经报备」四个字，是白纸黑字跑不掉的。" },
        { s: "陶莺", cls: "speaker-tao", t: "曾昕妍自己倒是来得爽快：说是私下的朋友，恰好赶上过生日，一顿便饭。话挑明了说，比藏着掖着强。怎么处理，您定调子——是关起门来提醒，还是按条例小惩大诫。" },
      ],
      choices: [
        { label: "「关起门来说话——私下提醒，下不为例。」", hint: "私下提醒：曾昕妍羁绊+4；失格值停涨半年（至 2026-04）",
          tag: "zxyMeal25", value: "remind",
          effect: st => {
            const m = st.members.find(x => x.name === "曾昕妍" && x.status !== "left" && !x.hall);
            if (m) {
              m.bond = Math.min(100, (m.bond || 0) + 4);
              if (!st.flags.dqHoldList) st.flags.dqHoldList = [];
              st.flags.dqHoldList.push({ name: m.name, era: st.era, start: st.month, months: 6 });   // 失格值停涨半年（2025-11 起算含当月，跨年泛化；仅停自然增长）
              m.note = (m.note ? m.note + "；" : "") + "2025-11 未报备聚餐风波：私下提醒，失格值停涨半年（至 2026-04）";
            }
            return "没有公告，没有通报——只有你办公室里那场二十分钟的谈话。你把条例翻到第一页推到她面前，又把没有实锤的调查结论放在旁边。\n\n「公司不冤枉你，也不会替你背。朋友可以交，饭可以吃——报备单，一张都不能少。」\n\n她走的时候鞠了一躬。第二天，报备制度学习签到表上，她的名字排在第一个。";
          } },
        { label: "「按条例来——小惩大诫，停薪三个月。」", hint: "严格管控：曾昕妍停发工资 3 个月；失格值停涨半年（至 2026-04）",
          tag: "zxyMeal25", value: "punish",
          effect: st => {
            const m = st.members.find(x => x.name === "曾昕妍" && x.status !== "left" && !x.hall);
            if (m) {
              if (!st.flags.wageWaiveList) st.flags.wageWaiveList = [];
              st.flags.wageWaiveList.push({ name: m.name, era: st.era, start: st.month, months: 3 });   // 停发工资 3 个月（2025-11 起算，跨年泛化）
              if (!st.flags.dqHoldList) st.flags.dqHoldList = [];
              st.flags.dqHoldList.push({ name: m.name, era: st.era, start: st.month, months: 6 });      // 失格值停涨半年（同私下提醒口径——无实锤不累积）
              m.note = (m.note ? m.note + "；" : "") + "2025-11 未报备聚餐风波：停发工资 3 个月，失格值停涨半年（至 2026-04）";
            }
            return "处罚通报贴在训练室门口：曾昕妍，外出未报备，违反艺人管理条例——即日起停发工资三个月。\n\n通报末尾多了一行小字：经查，暂无证据表明存在私联行为，本次违纪考察记录封存半年，不作追加。赏罚分明四个字，写在通报和调查结论之间。\n\n刘若熙没被点名——但训练室里所有人都记住了同一件事：饭局，要报备。";
          } },
      ],
    },
    {
      /* 【2025·11月（用户口径 2026-12-25 批次）】小号疑云：刘诗彤与曹可甜爆发矛盾
         （两人均二十三期生·本部预备生，2025-08-16 入册），起因是曹可甜疑似在微博
         小号发表针对刘诗彤的言论——公司无法知悉披露出来的微博是否属于曹可甜，
         但该微博中确实存在吐槽队友、对偶像事业使用污名化词汇的情形。
         矛盾爆发即两人互相关系下降（lstckt25Settle 内 relAdd -LSTCKT_REL_DROP）。
         三选一走 Game.lstckt25Settle（tag/value 由 UI 登记、effect 只结算——同源陷阱①）：
         ①惩罚曹可甜——停发工资 3 个月（无实锤按「涉嫌」处理，不挂违规失格值连带）；
         ②没有证据不作处理，仅警告二人不要违纪；
         ③警告两人并封停口袋48——两人羁绊下降 + 两人口袋封禁 3 个月（liveBanActive
           同源，2026-01 自动恢复）。
         gate：两人均在册（active/branch/idft——事件门控规范：不限队籍，玩家升格等
         经营行动不得阻断触发）未决策。
         【宿舍调整（用户口径 2026-12-25，同日修订）】事件结算后强制调房（engine 事件调房助手）：
         ①刘诗彤与曹可甜同住 → 曹可甜搬入合规空位间（无则单开一间）；
         ②韩云伊分支延迟结算：韩云伊 2025-12-05 批次入册、事件窗口尚不在册——置
           flags.lstcktDormPending，入册后的 monthStart 补结算（lstcktDormTick），
           条件仍为刘诗彤与韩云伊同宿舍 → 韩云伊搬入曹可甜房间（满员则替换一名
           曹可甜原舍友），刘诗彤↔韩云伊关系略降（LSTCKT_ROOM_REL_DROP）。
         非来电开场，不走来电模拟；归属存疑不挂 violation 类型 tag；文案当时视角无穿越。 */
      id: "m11_25_lstckt",
      title: "11月 · 小号疑云",
      gate: st => !st.decisions.lstckt25
        && !!st.members.find(x => x.name === "刘诗彤" && (x.status === "active" || x.status === "branch" || x.status === "idft"))
        && !!st.members.find(x => x.name === "曹可甜" && (x.status === "active" || x.status === "branch" || x.status === "idft")),
      pages: () => [
        { nar: true, t: "十一月中，一个没有认证、没有实名的微博小号被扒了出来——半年里十几条牢骚：吐槽队友「抢镜头」「塑料姐妹」，把「偶像」两个字说成了难听的词。最新的几条，句句指向刘诗彤。截图在粉丝群里传开的时候，刘诗彤正在排练。" },
        { s: "叶盛", cls: "speaker-yesheng", t: "总监，舆情组把能查的都查了：发博的时间段，曹可甜大都在排练或上课——但这只能说明她没空发，说明不了那不是她。小号没实名，绑定信息也查不到人。说白了：那份微博到底是不是曹可甜的，我们无法知悉。" },
        { s: "叶盛", cls: "speaker-yesheng", t: "但有一样是实打实的：那些话摆在那里——吐槽队友，用最难听的词说这个行业。归属存疑，内容踩线。刘诗彤那边已经看到了，两个人在训练室里一句多余的话都没有——这是最坏的那种冷。" },
        { s: "陶莺", cls: "speaker-tao", t: "没有实锤，板子打下去就是冤枉人；可完全不表态，队里的气就散了。三种走法：按涉嫌处罚曹可甜；不下结论、只提要求；或者把两个人的号先停下来，把事情压在门里。您定调子。" },
      ],
      choices: [
        { label: "「按涉嫌处罚——曹可甜停薪三个月。」", hint: "惩罚曹可甜：停发工资 3 个月",
          tag: "lstckt25", value: "punish",
          effect: st => Game.lstckt25Settle(st, "punish") },
        { label: "「没有证据，不作处理——只警告二人不要违纪。」", hint: "仅警告二人，不作处理",
          tag: "lstckt25", value: "none",
          effect: st => Game.lstckt25Settle(st, "none") },
        { label: "「警告两人，并封停口袋48——把事情压在门里。」", hint: "警告两人并封停口袋48：曹可甜、刘诗彤羁绊下降；两人口袋48封禁 3 个月（自动恢复）",
          tag: "lstckt25", value: "warnban",
          effect: st => Game.lstckt25Settle(st, "warnban") },
      ],
    },
  ],

  /* ---------- 12月：新生公演策划（自 2026.2 前移·用户口径 2026-12-25）+
     鞠婧祎补充协议/个人名义分支（按 2024.6 jzy24 前置分流）+ 年末 ---------- */
  12: [
    {
      /* 【2025·12月（用户口径 2026-12-25：自 2026.2 前移至此）】新生公演策划：运营理念
         分歧第二次浮出水面（tag show23Style）。二十三期生 2025 年夏入团、2026.2 升格，
         公演定在升格后的开春首演——演出本身由 2026.2 叙事事件 m2_26_show23live 承载
         （按本拍板分支文案）。
         【理念阵营计数扩展到 2025 线（同口径）】show23Style 已入 STORY.camp26Map
         （classic→陶莺 / nihon→王婧），recordDecision 查表累计 st.camp26，
         经 carryTo2026 跨年携入 2026 线，计入 12月「年末盘点」camp26Final 结算。 */
      id: "m12_25_show23",
      title: "12月 · 新生公演策划会",
      gate: st => !st.decisions.show23Style,
      pages: st => [
        { s: "叶盛", cls: "speaker-yesheng", t: "（抱着两套企划案，欲言又止）总监，夏天进团的那批孩子，年后考核一过、升格入队，就该有一个「出道舞台」了——二十三期新生公演，年后升格、开春首演。企划会已经开过一轮，两套方案，两边各有各的道理。" },
        { s: "叶盛", cls: "speaker-yesheng", t: "（把声音压得更低）我多嘴一句——这两套方案背后，其实是陶总和王总对「这条河该往哪流」的两种答案。您选的不只是一台公演。" },
        { nar: true, t: "方案 A 的封面印着近几年的经典视觉：稳、熟练、数据齐全。方案 B 的封面上只有一行手写体小字——「元気，で迎えに来た。」" },
      ],
      choices: [
        { label: "参照近几年的成熟模式：经典视觉+稳妥编排", hint: "倾向陶莺：资金+20 热度+2 士气-3（开春演出被批同质化）",
          tag: "show23Style", value: "classic",
          effect: st => {
            st.money += 20; st.heat = Math.min(100, st.heat + 2); st.morale = Math.max(0, st.morale - 3);
            return "企划案过了会：经典视觉、稳妥编排，预算表按「近三年均值」打印装订。陶莺在批复栏写了两个字：「合格。」方案 A 的执行排期钉上了公告栏——只等年后孩子们升格入队。";
          } },
        { label: "回归元气日系风：手写应援板+全开麦", hint: "倾向王婧：热度+6 士气+5 资金-15（陶莺会不满）",
          tag: "show23Style", value: "nihon",
          effect: st => {
            st.money = Math.max(0, st.money - 15); st.heat = Math.min(100, st.heat + 6); st.morale = Math.min(100, st.morale + 5);
            return "方案 B 过了会：手写应援板的物料单第一天就报了上来，王婧特批，陶莺在超支那一栏画了道红线——「年后走账，一次结清。」训练室的孩子们听说公演要走这个路子，练的歌都换成了更亮的那几首。";
          } },
      ],
    },
    {
      /* 【2025·12月（用户口径 2026-12-01 批次）】按前置分支（decisions.jzy24）：
         一、bless 案（2024.6 选择发表祝福——《补充协议》签署窗口留存）→《补充协议》签订事件：
            ①承诺更好的待遇（百分百签约；签约金 30 万，Agent 拟定可调）②待遇照旧（75% 概率签约）；
         二、spin 案（2024.6 选择宣传已续约——补充协议未签）→ 鞠婧祎以个人名义活动，
            对发布过续约言论的公司是狠狠打脸：①起诉鞠婧祎的合作方 ②冷处理。
         落地登记 decisions.jzy25（2026 线合约纠纷叙事钩子；spin/sue 案同源）。
         非成员违纪不挂失格值；文案当时视角无穿越（2026 法庭等后续事件不在文中预告）。 */
      id: "m12_25_jzy",
      title: "12月 · 补充协议与名义",
      gate: st => {
        if (!st.decisions.jzy24 || st.decisions.jzy25) return false;
        return !!st.members.find(x => x.name === "鞠婧祎");
      },
      pages: st => {
        if (st.decisions.jzy24 === "bless") {
          const m = st.members.find(x => x.name === "鞠婧祎");
          return [
            { nar: true, t: "十二月，叶盛把那份在法务抽屉里躺了一年的《补充协议》重新拿了出来——条款没变，时机到了。" },
            { s: "叶盛", cls: "speaker-yesheng", t: "总监，年初的生日祝福发出去之后，她那边一直留着这扇门。条款怎么开——待遇往上提一提表个态度，还是照旧？签了，这份合约就续稳了。" },
          ];
        }
        return [
          { nar: true, t: "十二月，鞠婧祎工作室发布了一份个人名义的行程公告——新代言、新剧、新歌，一样一样列得清清楚楚。\n\n热搜词条挂了一天：#鞠婧祎 个人名义#。年初那句「下一个十年，继续同行」，此刻像一句被公开复读的台词。" },
          { s: "陶莺", cls: "speaker-tao", t: "（把平板推过来）总监，官宣过「已续约」，结果她以个人名义活动——这对我们来说是狠狠的打脸。法务问：起诉她的合作方，还是冷处理。你的场合，你拍板。" },
        ];
      },
      choices: [
        { label: "「承诺更好的待遇——签。」", hint: "百分百签约（签约金 30 万）；热度+4 士气+3",
          gate: st => st.decisions.jzy24 === "bless",
          effect: st => { const m = st.members.find(x => x.name === "鞠婧祎");
            st.money = Math.max(0, st.money - 30);
            st.heat = Math.min(100, st.heat + 4); st.morale = Math.min(100, st.morale + 3);
            if (m) { m.note = (m.note ? m.note + "；" : "") + "2025《补充协议》签订（承诺更好待遇）"; if (m.status === "active") m.bond = Math.min(100, (m.bond || 0) + 2); }
            st.decisions.jzy25 = "signed-good";
            return "待遇往上提了一档，她签得没有犹豫——笔尖落下的时候，法务长长舒了一口气。这份合约，续稳了。"; } },
        { label: "「待遇照旧——能签就签。」", hint: "75% 概率签约；成功热度+3 士气+2，未签成士气-2",
          gate: st => st.decisions.jzy24 === "bless",
          effect: st => { const m = st.members.find(x => x.name === "鞠婧祎");
            if (Math.random() < 0.75) {
              st.heat = Math.min(100, st.heat + 3); st.morale = Math.min(100, st.morale + 2);
              if (m) m.note = (m.note ? m.note + "；" : "") + "2025《补充协议》签订（待遇照旧）";
              st.decisions.jzy25 = "signed-old";
              return "条款一字未改，她还是签了——十年的时间情分，比一纸待遇更有分量。";
            }
            st.morale = Math.max(0, st.morale - 2);
            if (m) m.note = (m.note ? m.note + "；" : "") + "2025《补充协议》未签成（友好到期）";
            st.decisions.jzy25 = "failed";
            return "她礼貌地退回了协议——「待遇就照旧吧，那就算了。」法务把文件收回抽屉，抽屉合上的声音很轻。"; } },
        { label: "「起诉鞠婧祎的合作方。」", hint: "资金-40 热度+6 士气-4",
          gate: st => st.decisions.jzy24 === "spin",
          effect: st => { st.money = Math.max(0, st.money - 40); st.heat = Math.min(100, st.heat + 6); st.morale = Math.max(0, st.morale - 4);
            st.decisions.jzy25 = "sue";
            return "起诉函当天发出——合作方收函的消息半小时就上了热搜。话题度拉满，可排练室里安静得反常：孩子们一句都没议论，只是练得更沉默了。她们在看公司怎么对待「离开的人」。"; } },
        { label: "「冷处理。」", hint: "热度-2 士气+1",
          gate: st => st.decisions.jzy24 === "spin",
          effect: st => { st.heat = Math.max(0, st.heat - 2); st.morale = Math.min(100, st.morale + 1);
            st.decisions.jzy25 = "cool";
            return "官微没有发声，法务没有发函——热搜烧了两天，自己凉了下去。孩子们私底下说：「公司这次挺体面的。」"; } },
      ],
    },
    {
      /* 【2025·12月（用户口径 2026-12-19 深夜批次）】沈馨私密翻牌风波（无门控——
         两位当事人在册即触发，幂等 !decisions.sxzxy25）：微博某粉丝爆出沈馨与其的
         翻牌回复（翻牌本身私密、仅被回复粉丝可见），回复中沈馨公开表示与同期成员
         曾昕妍存在矛盾（曾昕妍违规带女友进入生活中心，不少同期对她有意见）。
         风波爆发即两人互相关系下降（sxzxy25Settle 内 relAdd -15）。
         三选一走 Game.sxzxy25Settle（tag/value 由 UI 登记、effect 只结算——同源陷阱①）：
         ①先封禁两人口袋48（liveBan）内部调查后再决定行动；
         ②杜绝隐患解约两人（违约金合计 SXZXY_PENALTY，Agent 拟定可调）；
         ③解决源头开除曾昕妍 + 对沈馨惩罚（停发工资 3 个月 + 升格禁令一年）。
         【宿舍调整（用户口径 2026-12-25）】事件结算后若沈馨与曾昕妍仍同住一间，
         沈馨搬入合规空位间（无则单开一间；离团/开除档由月度 dormReconcile 退宿承载）。
         非来电开场，不走来电模拟。 */
      id: "m12_25_sxzxy",
      title: "12月 · 翻牌风波",
      gate: st => !st.decisions.sxzxy25
        && !!st.members.find(x => x.name === "沈馨" && (x.status === "active" || x.status === "branch" || x.status === "idft"))
        && !!st.members.find(x => x.name === "曾昕妍" && (x.status === "active" || x.status === "branch" || x.status === "idft")),
      pages: st => [
        { nar: true, t: "深夜的微博，某粉丝贴出一张截图——是他与沈馨的翻牌对话。翻牌本该是私密的，只有被回复的粉丝自己可见；可截图里，沈馨的回复把同期的是非说得一清二楚：她与曾昕妍早有矛盾——曾昕妍违规带女友进过生活中心，「不少同期都对她有意见」。" },
        { s: "陶莺", cls: "speaker-tao", t: "（把平板立在桌上）截图半小时转了两千次。这事如果属实，两个人都踩了红线——翻牌里谈公司内部纪律是泄露，带外人进生活中心是违规。而且，二十三期内部还有多少我们不知道的隐患，没人说得准。总监，怎么处理？" },
      ],
      choices: [
        { label: "「先封禁两人的口袋48——内部调查后再决定行动。」", hint: "两人口袋48封禁（直播收益停发·巡查不再出现）；热度-2",
          tag: "sxzxy25", value: "ban",
          effect: st => Game.sxzxy25Settle(st, "ban") },
        { label: "「杜绝隐患——解约两人。」", hint: "资金-20（违约金合计·Agent 拟定可调）；两人离团；士气-2",
          tag: "sxzxy25", value: "out-both",
          effect: st => Game.sxzxy25Settle(st, "out-both") },
        { label: "「解决源头：开除曾昕妍；对沈馨惩罚——停发工资、升格禁令。」", hint: "曾昕妍开除离团；沈馨停发工资 3 个月+升格禁令一年（至 2026-11）；热度-2",
          tag: "sxzxy25", value: "fire-zxy",
          effect: st => Game.sxzxy25Settle(st, "fire-zxy") },
      ],
    },
    {
      id: "m12_25_year",
      title: "12月 · 年末",
      pages: st => [
        { nar: true, t: "十二月最后一周，财务把年账摊开：影视部的安置名册、新平台的迁移曲线、香港开榜夜的门票复盘——启航之年的每一笔，都摊在灯下。" },
        { s: "陶莺", cls: "speaker-tao", t: "（年度酒会上，举杯）影视部体面落地，平台搬了家，总选开到了香港。海外计划的第一步，走得不虚。（年度结算与结局：endings25。）" },
      ],
    },
  ],
};

/* ========================================================================
   三·五、TEB48 名称使用权商议（用户口径 2026-XX 批次）
   ------------------------------------------------------------------------
   触发：主线三完成（flags.hk25Done）且拍板「推荐立项」（decisions.hk25Report=
   recommend）的次月，由 endMonth 注入（steps.push chain，不占月度表；同 2023
   gnzReorg23 注入口径）；未完成主线三、或拍板「暂缓储备」→ 永不触发。
   兜底：12 月才完成（次月不存在）→ 12 月月末开窗。
   分支（按游戏实况「是否成立过 TEB48」=st.flags.teb19Open，2019 复刻线筹建
   成功开业即置、跨年不删）：
     · 成立过 → 曾有合作：AKB48 海外担当态度友善（「台北交还时账目清爽、
       剧场维护妥帖」），老朋友价 STORY.TEB48_BUY25_EST=60 万买断；
     · 未成立过 → 合作破裂过：态度公事公办、条款苛刻（「此前几回接触都停在
       纸面上」「不谈情分只谈条款」），市场价 STORY.TEB48_BUY25_NEW=150 万。
   拍板登记 decisions.teb48Buy25（buy/no）——2026+ 海外线钩子（台湾旗号来源）。
   本事件为办公室商议剧情（非「XXX来电」开场，不走来电模拟）；选项无 tag/value，
   由 effect 内自行登记决策（登记权只归一处，见 AGENTS.md 同源陷阱①）。
   文本当时视角无穿越（不预告后续年代线）；未提及成员，不涉队籍写死；
   纯商务行为非成员违纪，不挂失格值。
   ======================================================================== */
STORY.teb48Buy25 = {
  id: "teb48Buy25",
  title: "TEB48 · 名称使用权",
  gate: st => !!(st.flags.hk25Done && st.decisions.hk25Report === "recommend" && !st.decisions.teb48Buy25),
  pages: st => {
    const ever = !!st.flags.teb19Open;   // 是否成立过 TEB48（2019 复刻线开业即置，跨年不删）
    const price = ever ? (STORY.TEB48_BUY25_EST || 60) : (STORY.TEB48_BUY25_NEW || 150);
    if (ever) return [
      { nar: true, t: "香港的报告归档一个月后，东京来的客人到了上海——AKB48 海外事业担当，带着一份 TEB48 的商标授权意向书，主动登门。" },
      { s: "AKB48 海外担当", cls: "", t: "总监，好久不见。台北星梦剧院交还的时候，账目清爽、剧场维护得妥妥帖帖——跟你们打过整整一轮交道，这份信任，别的买家给不了。" },
      { s: "AKB48 海外担当", cls: "", t: "这次不是托管，也不是共建——是把 TEB48 这个名称的使用权整体卖给你们。牌子拿去之后，怎么用、用在哪，你们自己说了算。看在老交情的份上：" + price + " 万，一次性买断——这个价，只摆在老朋友的桌上。" },
      { s: "叶盛", cls: "speaker-yesheng", t: "（低声）香港的报告刚进董事会日程，台北的旗号就送上了门。老朋友价不常有——要不要接，总监您拍板。" },
    ];
    return [
      { nar: true, t: "香港的报告归档一个月后，东京来的客人到了上海——AKB48 海外事业担当，带着一份 TEB48 的商标授权意向书。礼数周全，桌上却没有热茶。" },
      { s: "AKB48 海外担当", cls: "", t: "总监，直说吧。此前几回接触，都停在纸面上没落地——生意就是生意，这次不谈情分，只谈条款。" },
      { s: "AKB48 海外担当", cls: "", t: "TEB48 名称的使用权，整体授权给你们：" + price + " 万，一次性买断。授权书里「不得转授权」「使用范围」都写死了，一条都不能动。要，就按这个价签；不要，牌子我们留着自己用。" },
      { s: "叶盛", cls: "speaker-yesheng", t: "（低声）香港的报告刚进董事会日程，台北的旗号就摆上了桌——只是这位对手，把每一分旧账都算进了报价里。接不接，总监您拍板。" },
    ];
  },
  choices: [
    { label: "「买——牌子到手，海外这盘棋才有下一手。」", hint: "资金-买断价（成立过 TEB48 → 老朋友价 60 万 / 未成立过 → 150 万）；热度+3 士气+2",
      effect: st => {
        const ever = !!st.flags.teb19Open;
        const price = ever ? (STORY.TEB48_BUY25_EST || 60) : (STORY.TEB48_BUY25_NEW || 150);
        st.money = Math.max(0, st.money - price);
        st.heat = Math.min(100, st.heat + 3);
        st.morale = Math.min(100, st.morale + 2);
        st.decisions.teb48Buy25 = "buy";
        return "授权书签得干脆。客人收好支票，起身时留下一句：「牌子归你们了——用得好，比什么都划算。」";
      } },
    { label: "「不买——这个价，牌子不值得。」", hint: "不购买名称使用权（决策登记：teb48Buy25=no；海外布局另寻旗号）",
      effect: st => {
        st.decisions.teb48Buy25 = "no";
        return "你把意向书原样推了回去。客人并不意外，收起文件起身：「那就先聊到这里。」";
      } },
  ],
};

/* ========================================================================
   四、随机事件池（randomPool25）——占位，待用户口径补充
   ======================================================================== */
STORY.randomPool25 = [];

/* ========================================================================
   五、通用月度事件挂载（同 2023/2024 线口径）：
   · 8 月：影视资源兑现（STORY.filmEvent，停用特则见 filmAugustPages era 2025 分支）；
   · 4/8/12 月：预备生汇报公演（STORY.prepStageShared，2018 制度逐年延续）；
   · 9 月：中秋事件（STORY.midAutumn）。
   ======================================================================== */
if (!STORY.monthly25[8]) STORY.monthly25[8] = [];
STORY.monthly25[8].push(STORY.filmEvent);
for (const _pm of [4, 8, 12]) {
  if (!STORY.monthly25[_pm]) STORY.monthly25[_pm] = [];
  STORY.monthly25[_pm].push(STORY.prepStageShared);
}
if (STORY.midAutumn) {
  if (!STORY.monthly25[9]) STORY.monthly25[9] = [];
  STORY.monthly25[9].unshift(STORY.midAutumn);
}

/* ========================================================================
   六、年度结局（endings25）
   ======================================================================== */
STORY.endings25 = {
  S: { rank: "S", title: "启航 · 满帆", text: "影视部体面落地，平台一夜搬家，总选的灯牌第一次亮在维港边上。董事会把你的考察报告复印了十二份——海外计划的下一站，已经写在了日程表的第一行。这条河，从上海流到了海边。" },
  A: { rank: "A", title: "启航 · 顺风", text: "停用的伤口被你缝得整齐，新平台平稳落地，香港的灯如期亮起。报告里还有几个问号没有拉直——但船已经下水了，顺风的时候，问号可以慢慢变成叹号。" },
  B: { rank: "B", title: "启航 · 缓行", text: "影视部的名册签完了，平台磕磕绊绊地上了线，香港的总选办下来了——只是考察报告在抽屉里躺了很久。启航之年，船离了港，帆还没有全张开。" },
  C: { rank: "C", title: "启航 · 逆风", text: "停用的阵痛比预想的更长，平台的迁移丢了不少老用户，香港之夜的门票没有售罄。海外计划的第一步迈出去了——只是这条河这一次，流得很吃力。" },
  bankrupt: { rank: "—", title: "破产 · 靠岸", text: "账上的数字最终没能撑到年检。影视部的名册、平台的后台、香港的场地定金——都成了清算清单上的条目。这条河在这里靠了岸；愿有缘再见时，水还是活的。" },
};
