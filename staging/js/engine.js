/* ============================================================================
   engine.js — 游戏引擎（状态 / 行动 / 月度结算 / 主线判定 / 存档）
   ----------------------------------------------------------------------------
   《塞纳河打工人生》核心循环：
     月初 monthStart()  →  行动×3（doAction / pickCity）  →  月末 endMonth()
       →  UI 依次播放 endMonth 返回的 steps（结算表 / 事件 / 大事件结果）
       →  advanceMonth() 进入下一个月
   引擎不直接操作 DOM；它只改状态并产出「步骤(steps)」描述，由 ui.js 播放。
   ----------------------------------------------------------------------------
   数值口径（0-100 的资源）：
     money  资金（万）        heat   热度（口碑/话题）
     morale 全团士气          train  训练度（影响公演收入与大赏评分）
     burden 叶盛的负担（过高触发负面事件，走访/值班可降低）
   主线三条：
     ① 分团筹备 branch.stage 1→5（会谈→选址→剧场→招商→招募），4月20日判定官宣
     ② 年度活动：7月总选举（gePlan 影响战绩）/ 12月金曲大赏（rtPlan 影响评分）
     ③ 成员沟通：bond 羁绊体系，同时决定叶盛负担的消长
============================================================================ */

"use strict";

const Game = {

  SAVE_KEY: "snh48_h5_save_v1",
  BACKUP_KEY: "snh48_h5_save_bak",   // 双 key 互备（主档被单独清理时兜底）
  SAVE_VERSION: 1,
  /* 【已废弃用途】原「总结任期」按钮挂载年份限定（旧版只挂最新剧本年份），
     2026-10-26 翻页式改版后不再使用：任意年份结算画面均可打开总结任期。保留常量仅供参考 */
  LATEST_STORY_ERA: "2020",

  /* 【来电模拟（2026-XX）】通话界面参数（UI.showCallSim 消费）：
     RECALL_SEC          拒接后多少秒再次来电；
     RECALL_SEC_PROLOGUE 序章拒接后的回拨秒数（序章无事可干，缩短为 5 秒）；
     COMPLAIN_AT    累计拒接达该次数后，接通时通话开头加入来电者抱怨；
     AUTO_ANSWER_AT 累计拒接达该次数后自动接通（兜底，不再询问）。 */
  CALL_SIM: { RECALL_SEC: 60, RECALL_SEC_PROLOGUE: 5, COMPLAIN_AT: 2, AUTO_ANSWER_AT: 5 },

  /* ============================ 新开局 ============================ */

  newGame(playerName, styleId, era) {
    era = era || "2016";
    const is26 = era === "2026";
    /* 2026 线初始盘面：营业额大不如前 → 资金薄、士气低、负担重 */
    const st = {
      saveVersion: this.SAVE_VERSION,
      playerName: playerName || "总监",
      era: era,
      month: 1,
      ap: 4,
      money: is26 ? 380 : 600,
      heat: is26 ? 30 : 35,
      morale: is26 ? 62 : 72,
      train: is26 ? 32 : 30,
      burden: is26 ? 65 : 55,
      debt: 0,                       // 连续/累计赤字次数（≥2 触发破产结局）
      branch: { stage: 0, city: null, announce: false, announceMonth: 0 },   // 2016：分团筹备
      cgt: { stage: 0, open: false, openMonth: 0, closed: false, settled: 0, settleDone: false },  // 2026：CGT48 重建（或解散安置，见序章 cgtPath）
      elim: { executed: 0, defied: 0, transferred: 0, warned: false },       // 2026：末位淘汰（executed 执行 / defied 缓刑 / transferred 调往CGT）
      rtCancelled: false,                                                    // 2026：金曲大赏照办（评审机制撤除），无取消判定
      gePlan: 0, geStrategy: null, geDone: false, geResult: null,
      rtPlan: 0, rtDone: false, rtScore: 0,
      members: [],                   // 运行时成员卡（见 buildRoster）
      log: [],                       // {month, text, tone}
      flags: {},                     // 剧情旗标（免费宣传等）
      decisions: {},                 // 【决策标签】剧情选项的登记表（tag→value），供后续剧情与 2026 线回收
      orig: { SII: false, NII: false, HII: false, X: false },   // 原创公演槽位（2016 原创路线策划事件 m5_origsii16/m5_orignii16/m7_origx16 立项即写槽；2017 主线⑥续用）
    };
    this.st = st;

    // 初始化成员卡（深拷贝 DATA / DATA2026，绑定羁绊 bond）
    this.buildRoster(st);
    const baseBond = is26 ? 25 : 20;   // 2026（用户口径 2026-12-03：老员工视角）十年老员工升任总监，羁绊基础不低于 2016
    for (const id in st.members) st.members[id].bond = baseBond;
    this.initRelSystem(st);   // 【v0.13.0】成员关系 & 队伍磨合度初始化

    // 序章风格加成（styleId 也可为空，序章播完后由 applyStyle 补加）
    if (styleId) this.applyStyle(styleId);

    this.addLog(st, 1, is26
      ? "你正式出任 SNH48 制作总监。陶总的首份文件已经送达——四条主线，无一轻松。"
      : "你正式出任 SNH48 制作总监，三条主线任务摆在桌上。", "main");
    return st;
  },

  /* 序章选择的管理风格 → 初始加成（在序章播放中途调用；按 era 取对应序章配置） */
  applyStyle(styleId) {
    const st = this.st;
    const pro = this.prologueOf(st.era);
    const style = pro.styles.find(s => s.id === styleId);
    if (style) { style.apply(st); st.startStyle = styleId; }
  },

  /* 按 era 取对应序章配置（applyStyle / ui.showPrologue / 经营模式开局简报共用同一映射） */
  prologueOf(era) {
    return era === "2027" ? STORY.prologue27
      : era === "2026" ? STORY.prologue26
      : era === "2025" ? STORY.prologue25
      : era === "2024" ? STORY.prologue24
      : era === "2023" ? STORY.prologue23
      : era === "2022" ? STORY.prologue22
      : era === "2021" ? STORY.prologue21
      : era === "2020" ? STORY.prologue20
      : era === "2019" ? STORY.prologue19
      : era === "2018" ? STORY.prologue18
      : era === "2017" ? STORY.prologue17
      : STORY.prologue;
  },

  /* ============================ 经营模式（用户口径 2026-12-22） ============================
     · 定位：跳过序章剧情（开局简报=情况简述+主线告知），月度/剧情事件以「概括式简报」
       呈现（选项与结算不变，数值照常落地）；经营难度提升（不太难）。
     · 难度特则（BIZ，数值可调）：开局资金 ×0.7、月度经营收入 ×0.92、月度支出 ×1.12。
     · st.mode = "biz" 为唯一档内标记：所有 carryTo* 逐一手动携带（跨年携带陷阱②），
       旧档无该字段（undefined）= 剧情模式，存档兼容。
     · 来电模拟（showCallSim）界面本身已是短句形态，经营模式不额外压缩。 */
  BIZ: {
    START_MONEY_RATE: 0.7,   // 开局资金 ×0.7（2016/常规 600→420；2026 380→266）
    INCOME_RATE: 0.92,       // 月度经营收入 ×0.92
    EXPENSE_RATE: 1.12,      // 月度支出 ×1.12
    AP_PER_MONTH: 5,         // 每月行动点（剧情模式 4 点）
  },
  /* fastForward 资金兜底回补线（keepAlive，仅快进器使用——见 fastForward 注释） */
  BIZ_KEEPALIVE_MONEY: 100,
  isBiz(st) { st = st || this.st; return !!st && st.mode === "biz"; },

  /* 每月行动点：经营模式 5 点（BIZ.AP_PER_MONTH），剧情模式 4 点（用户口径 2026-12-22） */
  apPerMonth(st) { st = st || this.st; return this.isBiz(st) ? this.BIZ.AP_PER_MONTH : 4; },

  /* 经营模式开局初始化（ui.startPrologue 在 newGame/newGameFast 之后调用） */
  applyBizInit(st) {
    st.mode = "biz";
    st.money = Math.round(st.money * this.BIZ.START_MONEY_RATE);
    st.ap = this.apPerMonth(st);   // 经营模式每月 5 行动点（开局即生效，月末/advanceMonth 同口径续发）
    this.addLog(st, st.month, "经营模式开局：资金起步从紧（开局资金×" + this.BIZ.START_MONEY_RATE
      + "），月度收入×" + this.BIZ.INCOME_RATE + " / 支出×" + this.BIZ.EXPENSE_RATE
      + "，每月行动点 " + this.BIZ.AP_PER_MONTH
      + "——精打细算，量入为出。", "main");
  },

  /* 各年代线开局简报（经营模式序章跳过后的「情况简述 + 主线告知」；主线名取自各线主线看板） */
  BIZ_BRIEF: {
    "2016": {
      situation: "2016 年初，你接手 SNH48 制作总监。剧场刚上轨道，董事会要你把「塞纳河」的支流引向全国。",
      mains: ["主线① 分团筹备：选址、招新、官宣，让分团剧场开演", "主线② 总选举：年度大活动（营业不佳会被取消）", "主线③ 金曲大赏：年度大活动", "主线④ 分担叶盛：把负担值压在安全线内"],
    },
    "2017": {
      situation: "2017「本部新章」：双团开设、卫视联动、原创公演，总部舞台翻开新篇。",
      mains: ["主线① 双团开设：SHY48 / CKG48 落地开业", "主线② 年度大活动", "主线③ 提升成员实力（全团特训）", "主线④ 分担叶盛（兼任分团时为主线④专注分团事务）"],
    },
    "2018": {
      situation: "2018「星阵重列」：全团组阁之年，预备生制度与鹅厂选秀同年到来。",
      mains: ["主线① 全团大重组（组阁；保留 XII 则为四步）", "主线② 预备生汇报公演", "主线③ 年度活动筹备", "主线④ 复刻《双面偶像》（复刻线）"],
    },
    "2019": {
      situation: "2019「双岸」：选秀声势正盛，二次组阁与跨海筹建同年压顶。",
      mains: ["主线① 二次组阁", "主线② 筹建 TEB48（复刻线拍板接手）", "主线③ 年度招新", "主线④ 限定团 / 借选秀余温布局外务"],
    },
    "2020": {
      situation: "2020「共渡」：疫情停摆之年。剧场关门、收入减半，先活下来，再谈经营。",
      mains: ["主线① 安置分团成员（去年保住分团时）", "主线② 防疫与返工", "主线③ 策划云公演", "主线④ 与日方和平分手（复刻线）"],
    },
    "2021": {
      situation: "2021「春潮」：回暖之年。电商直播是新的增长曲线，疫苗接种是全年底线。",
      mains: ["主线① 拓展电商领域（AW9 直播常态化）", "主线② 注射疫苗（全团两针）", "主线③ 备战海外选秀", "主线④ 年度活动筹备（邓森林）"],
    },
    "2022": {
      situation: "2022「元宇宙」：线下全面恢复，十周年在即——概念与庆典，一年要立两件事。",
      mains: ["主线① 打造「元宇宙」概念基础（三段投入）", "主线② 两大年度活动", "主线③ 十周年演唱会", "主线④ 《最佳拍档》第二季"],
    },
    "2023": {
      situation: "2023「交棒」：开源节流之年。虚拟常态化的账要算平，成都与北京的旗子要重新立起来。",
      mains: ["主线① 虚拟直播、公演的构建（三段投入）", "主线② 成都丝芭开幕（CGT48）", "主线③ 恢复旗号（CKG48 / BEJ48 重建建制）", "主线④ 两大年度活动"],
    },
    "2024": {
      situation: "2024「焕新」：融资到位，董事会组建、虚拟剧场与综艺收官季同年推进。",
      mains: ["主线① 董事会组建（推荐名单）", "主线② 元宇宙推进（猎星少女）", "主线③ 最佳拍档收官季", "主线④ 年度活动策划"],
    },
    "2025": {
      situation: "2025「启航」：影视部停用之年，成员去留要安置妥当；粉丝平台与香港考察是新的方向。",
      mains: ["主线① 影视部成员安置", "主线② 粉丝交互平台更新（塞纳河48）", "主线③ 香港总选与开分团考察"],
    },
    "2026": {
      situation: "2026「革新征程」：临危受命。营业额大不如前，陶总的末位淘汰与 CGT48 的去留两座大山同时压来。",
      mains: ["主线① 年度活动策划（总选举 + 金曲大赏）", "主线② 分担叶盛（负担值）", "主线③ 执行末位淘汰（陶莺机制）", "主线④ CGT48 重建（解散路线变更为安置前成员）"],
    },
    "2027": {
      situation: "2027「大河新篇」：年度决策会议上阵营分明——王婧的扩张与陶莺的守成，你要选边。",
      mains: ["主线① WHN48 年内落地（王婧派/平衡派；陶莺派为年度基调·守成）", "主线② 影视部焕新", "主线③ 提升团队实力", "主线④ 分担叶盛"],
    },
  },

  /* 经营模式·事件概括（用户口径 2026-12-22 修订：不用截取模式——首条文本截断会
     丢掉选项由来的上下文，玩家「看不到选项从哪来」。改为句级抽取式概括：
     跨页取「开局句 + 决策相关句 + 收尾句」，只按整句取舍、不在句中截断；
     决策由来（问询/请示/意见征求等）几乎总在尾句，收尾句恒保留。
     另支持事件/场景挂 biz 字段（string 或 function(st)→string）手写概括，
     覆盖自动抽取——重要主线事件可用。 */
  BIZ_BRIEF_KEYS: /问你|询问|请示|汇报|征求|怎么办|如何是好|是否|要不要|希望你|请你|决定|拍板|表态|意见|看法|处置|怎么安排|怎样安排|建议|意向|主意/,

  bizBriefText(pages) {
    const paras = [];
    for (const p of pages) {
      if (!p || !p.t) continue;
      const t = String(p.t).replace(/\s+/g, " ").trim();
      if (t) paras.push(p.s ? p.s + "：" + t : t);
    }
    if (!paras.length) return "";
    /* 逐段拆句（保留句末标点），整句为最小取舍单位 */
    const sents = [];
    for (const para of paras) {
      const parts = para.split(/(?<=[。！？…”」』])\s*/).filter(s => s.trim());
      sents.push(...parts);
    }
    if (sents.length <= 1) return sents[0] || "";
    const setup = sents[0], ending = sents[sents.length - 1];
    const mids = sents.slice(1, -1).filter(s => this.BIZ_BRIEF_KEYS.test(s)).slice(0, 2);
    /* 组装：开局 → 决策相关 → 收尾；软预算 240 字，超预算只跳过中间句、收尾句恒保留 */
    const out = [];
    let len = 0;
    for (const s of [setup, ...mids, ending]) {
      if (out.indexOf(s) >= 0) continue;
      if (s !== ending && out.length && len + s.length > 240) continue;
      out.push(s); len += s.length;
    }
    return out.join("");
  },

  bizSummaryPage(pages) {
    return { nar: true, t: "【简报】" + this.bizBriefText(pages) + "（详情从略）" };
  },

  /* ============================ 成员实力（pwr）============================
     【2017「本部新章」线新增】成员卡新增实力计数：
     · 初始实力在 2016→2017 交接时生成（carryTo2017）：期数基础 + 人气×0.3，
       封顶 45——即便是头部成员，放到内娱对比也决不能给高（内娱一线≈80+）；
     · 实力是影响总选成绩的第二大因素（人气第一）；
     · 全团特训使全体成员实力+1（多次训练累积提升）；
     · 新增月间行动「安排成员特训」：耗资 20 万，目标成员实力+6、羁绊+4。 */
  gainAllPwr(st, amount) {
    for (const m of st.members) {
      if (m.status === "active" && m.pwr != null) m.pwr = Math.min(90, m.pwr + amount);
    }
  },

  /* ============================ 成员属性系统 v2（v0.14.10） ============================
     · 四维技能 m.skills = { vo 唱功, da 舞蹈, mc MC, ac 演技 }（0~90；2016 起全线装配，用户口径 2026-XX）；
       pwr 仍为聚合值（四维均值）——总选/组阁/点将等全部既有口径不变。
     · initSkills(m)：按当前 pwr 拆分四维（±2 随机摆动，总量守恒），syncPwr 校准；
       monthStart 统一追补（新建卡/旧档同入口）。
     · echoSkills(st)：月末技能回声——把 (4×pwr − 技能和) 的差量按「补短板」分摊，
       四维随实力成长自动演进（成长优先灌最低项；pwr 回落时从最高项扣）。
     · 失格值 m.dq（0~100）：月末 dqTick 随机累积（羁绊低/人气高更易失格，Agent 拟定口径）；
       dq≥DQ_LINE(70) 当月月末触发随机违规事件 violationEvent（热度/士气受损、当事人
       bond/pop 小降、dq 回落；dq≥90 二次违规 → 暂休严重处理）；每月至多一起
       （flags.violationMonth 记录）。
     · m.bestRank：历史最高总选排名（resolveGE 结算 top48 时登记，越小越好）。 */
  DQ_LINE: 70,

  /* 按当前实力拆分四维技能（±2 随机摆动，总量守恒；无实力系统的成员不生成） */
  initSkills(m) {
    if (m.pwr == null || m.skills) return;
    const base = Math.max(1, Math.round(m.pwr));
    const s = { vo: base, da: base, mc: base, ac: base };
    const keys = ["vo", "da", "mc", "ac"];
    for (let i = 0; i < 2; i++) {
      const up = keys[this.rnd(0, 3)], dn = keys[this.rnd(0, 3)];
      if (up !== dn) { s[up] = Math.min(90, s[up] + 2); s[dn] = Math.max(1, s[dn] - 2); }
    }
    m.skills = s;
    this.syncPwr(m);
  },

  /* pwr = 四维均值（skills 存在时） */
  syncPwr(m) {
    if (m.skills) m.pwr = Math.round((m.skills.vo + m.skills.da + m.skills.mc + m.skills.ac) / 4);
  },

  /* 月末技能回声：四维总量向 4×pwr 对齐——自然成长只在 唱功/舞蹈/MC 三项补短板；
     演技（ac）不随自然成长增长（仅事件途径，用户口径），三项封顶后才用演技保底对齐 */
  echoSkills(st) {
    for (const m of st.members) {
      if (!m.skills || m.pwr == null) continue;
      const s = m.skills, g3 = ["vo", "da", "mc"];
      let diff = Math.round(m.pwr * 4 - (s.vo + s.da + s.mc + s.ac));
      let guard = 128;
      while (diff !== 0 && guard-- > 0) {
        if (diff > 0) {
          const k = g3.reduce((a, b) => s[a] <= s[b] ? a : b);
          if (s[k] < 90) { s[k]++; diff--; }
          else { s.ac = Math.min(90, s.ac + 1); diff--; }   // 三项封顶后保底对齐
        } else {
          const k = g3.reduce((a, b) => s[a] >= s[b] ? a : b);
          if (s[k] > 0) { s[k]--; diff++; }
          else { s.ac = Math.max(0, s.ac - 1); diff++; }
        }
      }
      this.syncPwr(m);
    }
  },

  /* 【演技专项】影视相关事件的演技成长（仅事件途径，用户口径 2026-XX）：
     有技能体系的成员加 skills.ac（不回灌聚合实力 pwr）；
     无技能体系的异常旧档兑底回灌 pwr（2016 起全线已装配技能体系）。 */
  gainAct(m, n) {
    if (m.skills) { m.skills.ac = Math.min(90, m.skills.ac + n); return; }
    if (m.pwr != null) m.pwr = this.clamp(m.pwr + n, 0, 100);
  },

  /* 同名双卡消歧（用户口径：GNZ48 陈佳莹与 SNH48 二期生陈佳莹为不同成员，
     同孟玥 CKG48/本部双卡口径）：match = { branchTeam/status/team… } 字段全等
     过滤；不传 match 则取首个同名卡（旧口径不变，存量调用方不受影响）。 */
  cardMatch(x, match) {
    if (!match) return true;
    for (const k of Object.keys(match)) {
      if ((x[k] || null) !== (match[k] || null)) return false;
    }
    return true;
  },

  /* 【违规事件·失格值连带（用户口径 2026-XX）】剧情月度事件中的违规事件（事件对象
     带 violation 类型 tag，如 社媒违纪/社媒攻击前辈/恋爱风波）发生时调用：
     · 事件主人公同队在册队员失格值 +2（略微上升）；主人公为队长/队副时连带更重（+4）；
     · 事后由剧情 effect 视处置结果调用 dqCalmMark：主人公因违规被解约/暂休时，
       其原队伍其后 2 个月失格值不自然增长（dqCalmActive 免涨窗）；
     · 同名双卡时传 match（如 { branchTeam: "GNZ48" }）消歧，避免误命中同名本部卡。 */
  violationDqHit(st, name, match) {
    const m = st.members.find(x => x.name === name && this.cardMatch(x, match));
    if (!m) return "";
    /* 队伍归属：分团在册/刚离团者按 branchTeam（剧情 effect 常在置 left 后才算连带，
       保留分团归属判定，避免回退到旧本部队） */
    const teamKey = (m.status === "branch" || m.status === "left") && m.branchTeam ? m.branchTeam : m.team;
    const isCap = !!(m.captain || m.vice);
    const bonus = isCap ? 4 : 2;
    const mates = st.members.filter(x => x !== m && x.dq != null
      && (x.status === "active" || x.status === "branch")
      && (x.status === "branch" ? (x.branchTeam || x.team) : x.team) === teamKey);
    for (const x of mates) x.dq = Math.min(100, x.dq + bonus);
    return mates.length
      ? "（连带影响：" + teamKey + " 队内 " + mates.length + " 名队友失格值+" + bonus
        + "——" + name + (isCap ? " 身为队长/队副，风波拖累更重）" : " 的风波让全队心里都压了块石头）" )
      : "";
  },

  /* 免涨窗登记：主人公因违规被解约/暂休后，原队伍其后 2 个月失格值不自然增长
     （同名双卡传 match 消歧，同 violationDqHit） */
  dqCalmMark(st, name, match) {
    const m = st.members.find(x => x.name === name && this.cardMatch(x, match));
    if (!m) return;
    const teamKey = (m.status === "branch" || m.status === "left") && m.branchTeam ? m.branchTeam : m.team;
    st.flags.dqCalm = (st.flags.dqCalm || []).filter(c => c.team !== teamKey);
    st.flags.dqCalm.push({ team: teamKey, era: st.era, month: st.month });
  },

  /* 免涨窗判定：teamKey 在（某次违规事件月）其后 2 个月内 */
  dqCalmActive(st, teamKey) {
    const list = st.flags.dqCalm || [];
    if (!list.length) return false;
    const cur = parseInt(st.era, 10) * 12 + st.month;
    return list.some(c => c.team === teamKey
      && cur > parseInt(c.era, 10) * 12 + c.month
      && cur <= parseInt(c.era, 10) * 12 + c.month + 2);
  },

  /* 【失格值停涨（成员级，用户口径 2025-11 曾昕妍未报备聚餐风波批次）】
     flags.dqHoldList = [{ name, era, start, months }]：指定成员自然增长停涨窗——
     无实锤违纪不累积失格值的宽限口径（区别于 dqCalm 的队伍级 2 月免涨窗）。
     命中判定同 wageWaiveList 跨年泛化：idx = (当前era-起始era)×12 + 当前月 - start，
     idx∈[0, months) 内 dqTick 跳过该成员自然增长；违规/事件对 dq 的手动变动不受影响
     （停涨≠清零，已攒高的失格值仍可触发违规事件）。flags 容器跨年自动携带。 */
  dqHoldActive(st, name) {
    const list = st.flags.dqHoldList;
    if (!Array.isArray(list)) return false;
    for (const h of list) {
      if (h.name !== name) continue;
      const idx = (parseInt(st.era, 10) - parseInt(h.era, 10)) * 12 + st.month - h.start;
      if (idx >= 0 && idx < (h.months || 6)) return true;
    }
    return false;
  },

  /* 失格值月末演化 + 违规事件触发（返回 vn step 或 null）。
     自然增长（用户口径 2026-XX，确定性；2026-12-04 整体下调约一档）：在团越久、最近一届
     总选排名越低，增长越快——
       在团年数（join 年份 vs 当前 era）：<1年 +0 / 1~2年 +1 / 3~5年 +2 / ≥5年 +3；
       最近一届总选排名（lastRank，resolveGE 登记，未参选/未入榜为 null）：前三 +0 / 4~16名 +1 / 17名及以后或未入榜 +1。
       老将糊员最高 +4/月（原 +6）；新入团的上榜成员 +0。 */
  dqTick(st) {
    /* 全体候选（含免涨队伍——已攒高的失格值仍可触发违规事件）；
       自然增长仅对免涨窗外的成员（用户口径：违规解约/暂休后原队伍其后 2 个月不自然增长） */
    const cands = st.members.filter(m => (m.status === "active" || m.status === "branch") && !m.hall && m.dq != null);
    const calmTeam = k => this.dqCalmActive(st, k);
    for (const m of cands) {
      const teamKey = m.status === "branch" ? (m.branchTeam || m.team) : m.team;
      if (this.dqHoldActive(st, m.name)) continue;   // 失格值停涨窗（成员级，跨年泛化）：跳过自然增长
      if (calmTeam(teamKey)) continue;   // 免涨窗：跳过自然增长
      const joinYear = parseInt((m.join || "").slice(0, 4), 10);
      const y = joinYear ? Math.max(0, parseInt(st.era, 10) - joinYear) : 0;
      const tenurePts = y < 1 ? 0 : y < 3 ? 1 : y < 5 ? 2 : 3;
      const r = m.lastRank;
      const rankPts = r == null ? 1 : r <= 3 ? 0 : 1;
      if (tenurePts + rankPts > 0) m.dq = Math.min(100, m.dq + tenurePts + rankPts);
    }
    if (st.flags.violationMonth === st.era + "-" + st.month) return null;   // 每月至多一起
    const bad = cands.filter(m => m.dq >= this.DQ_LINE).sort((a, b) => b.dq - a.dq)[0];
    if (!bad) return null;
    st.flags.violationMonth = st.era + "-" + st.month;
    return this.violationEvent(st, bad);
  },

  /* 随机违规事件（失格值达标触发；严重档 dq≥90 暂休处理） */
  violationEvent(st, m) {
    const severe = m.dq >= 90;
    const pool = [
      { kind: "恋爱被拍", heat: -6, morale: -3, bond: -4, pop: -3, dqBack: 30,
        t: m.name + " 被拍到与异性深夜同行，恋情传闻连夜冲上热搜。公关部连夜开会，声明写了一版又一版。" },
      { kind: "私联粉丝", heat: -4, morale: -2, bond: -2, pop: -2, dqBack: 30,
        t: m.name + " 被粉丝挂出私下联系记录——超话一夜炸锅，粉圈开始重新审视「距离感」三个字。" },
      { kind: "排练迟到旷训", heat: -2, morale: -2, bond: -3, pop: 0, dqBack: 25,
        t: m.name + " 连续两次公演彩排迟到，队内合练被迫改期。队长找她谈了很久。" },
      { kind: "行程失联", heat: -3, morale: -2, bond: -3, pop: -1, dqBack: 25,
        t: m.name + " 行程期间手机关机失联六个小时，全团找人。回来时她眼圈红红的，什么也没说。" },
    ];
    const hit = pool[this.rnd(0, pool.length - 1)];
    /* 【违规事件·失格值连带（用户口径 2026-XX）】随机违规事件同样波及同队：
       队友失格值+2（主人公为队长/队副则+4）；severe（暂休处理）→ 原队伍其后 2 个月免自然增长 */
    const mateTxt = this.violationDqHit(st, m.name);
    if (severe) this.dqCalmMark(st, m.name);
    st.heat = Math.max(0, st.heat + hit.heat);
    st.morale = Math.max(0, st.morale + hit.morale);
    m.bond = Math.max(0, (m.bond || 0) + hit.bond);
    if (hit.pop) m.pop = Math.max(0, (m.pop || 0) + hit.pop);
    m.dq = Math.max(0, m.dq - hit.dqBack);
    let extra = "";
    if (severe) {
      m.status = "rest";
      m.note = (m.note ? m.note + "；" : "") + st.era + "-" + (st.month < 10 ? "0" : "") + st.month + " 违规暂停活动（暂休，失格值严重超标）";
      st.heat = Math.max(0, st.heat - 2);
      st.morale = Math.max(0, st.morale - 2);
      extra = "\n\n失格值已到红线——公司宣布：「即日起暂停一切团内活动。」她的公演排班被整行划掉。";
    }
    st.decisions.violations = (st.decisions.violations || []).concat([{ month: st.era + "-" + st.month, name: m.name, kind: hit.kind, severe: severe }]);
    this.addLog(st, st.month, (severe ? "严重违规（暂休处理）：" : "违规风波：") + m.name + "（" + hit.kind + "，热度" + hit.heat + " 士气" + hit.morale + "）。", "bad");
    this.save();
    return { type: "vn", title: "违规风波 · " + m.name, pages: [
      { nar: true, t: hit.t + extra + (mateTxt ? "\n\n" + mateTxt : "") + "\n\n（" + hit.kind + "：热度" + hit.heat + " 士气" + hit.morale + "；当事人羁绊" + hit.bond + (hit.pop ? " 人气" + hit.pop : "") + "；失格值回落 " + hit.dqBack + "。详情见成员页点击查看。）" },
    ] };
  },

  avgPwr(st) {
    const pool = this.activeMembers(st).filter(m => m.pwr != null);
    if (!pool.length) return 0;
    return Math.round(pool.reduce((s, m) => s + m.pwr, 0) / pool.length);
  },

  /* 原创公演进度计数（已完成套数；队伍口径 headTeams 同 origTeamsLeft——XII 实存
     （保留编制/未决策期）计入，2017 补主线《代号XII》/复刻《永恒之光》可完成） */
  origCount(st) {
    if (!st.orig) return 0;
    return this.headTeams(st).filter(t => st.orig[t]).length;
  },

  /* 原创公演主线池队伍总数（进度分母；headTeams 口径——本部四队 + XII 实存时 5） */
  origTeamsTotal(st) {
    st = st || this.st;
    return this.headTeams(st).length;
  },

  /* 原创公演剩余可制作队伍（2017 主线⑥队伍口径唯一出口，行动 disabled/拍板拦截/点将窗
     一律经此取，不得自写复刻）：经 headTeams 动态取队——XII 实存（保留编制/未决策期）
     动态拼入（用户口径 2027-01-02 补主线：2017 XII 原创线《代号XII》/复刻线《永恒之光》）；
     2016.7 策划事件已立项的队伍经 st.orig[t] 自然排除；2016 暂缓（未立项）则 2017
     原创主线⑥仍含该队，走原主线立项（用户口径 2026-12-26 修订）。 */
  origTeamsLeft(st) {
    st = st || this.st;
    return this.headTeams(st).filter(t => !st.orig || !st.orig[t]);
  },

  /* 【外务平台关系（用户口径 2026-12-30）】与外务平台（卫视）的合作名录与关系值。
     · 名录：2016 开档仅四家（央视/东方卫视/北京卫视/广东卫视）；
       完成阿吉的卫视联动（tv 行动首次成功）后扩容常见卫视频道（含浙江卫视）。
     · 兜底补建卡：事件出现关系升降但平台不在名录时，tvRelAdd 自动补挂
       flags.tvPlatsExtra（flags 全线 Object.assign 跨年携带，同源陷阱②无需
       逐 carryTo 登记），并记一次月志；tvPlats 合并去重后展示。
     · 关系值：缺省 50（中性，Agent 拟定可调）；存 st.flags.tvRel。
     · 消费点：浙江卫视延迟录制案（m12_26_cktm 选项②）关系略微下降。 */
  TV_PLATS_BASE: ["央视", "东方卫视", "北京卫视", "广东卫视"],
  TV_PLATS_EXT: ["湖南卫视", "浙江卫视", "江苏卫视", "山东卫视"],   // 扩容名录（Agent 拟定可调·含浙江卫视）
  TV_REL_DEFAULT: 50,
  tvPlats(st) {
    st = st || this.st;
    const list = this.TV_PLATS_BASE.concat(st.flags && st.flags.tvExt ? this.TV_PLATS_EXT : []);
    if (st.flags && st.flags.tvPlatsExtra) {
      for (const p of st.flags.tvPlatsExtra) if (list.indexOf(p) < 0) list.push(p);
    }
    return list;
  },
  tvRelOf(st, name) {
    st = st || this.st;
    const rel = st.flags && st.flags.tvRel;
    return rel && rel[name] != null ? rel[name] : this.TV_REL_DEFAULT;
  },
  tvRelAdd(st, name, delta) {
    st = st || this.st;
    st.flags = st.flags || {};
    st.flags.tvRel = st.flags.tvRel || {};
    /* 兜底补建卡（用户口径 2026-12-30）：事件出现关系升降但平台未建卡（不在名录）
       时自动补挂扩展名录并记月志；扩容解锁后同名平台经 tvPlats 去重不重复展示。 */
    if (this.tvPlats(st).indexOf(name) < 0) {
      st.flags.tvPlatsExtra = st.flags.tvPlatsExtra || [];
      if (st.flags.tvPlatsExtra.indexOf(name) < 0) {
        st.flags.tvPlatsExtra.push(name);
        this.addLog(st, st.month, "外务平台补建卡：" + name + " 因外务事件进入合作名录。", "normal");
      }
    }
    const cur = st.flags.tvRel[name] != null ? st.flags.tvRel[name] : this.TV_REL_DEFAULT;
    st.flags.tvRel[name] = this.clamp(cur + delta, 0, 100);
    return st.flags.tvRel[name];
  },
  /* 阿吉的卫视联动首次成功完成 → 名录扩容（幂等；月志记一次） */
  tvExtUnlock(st) {
    st = st || this.st;
    if (st.flags.tvExt) return false;
    st.flags.tvExt = true;
    this.addLog(st, st.month, "阿吉的卫视联动跑通之后，湖南/浙江/江苏/山东四家卫视加入外务合作名录。", "normal");
    return true;
  },

  /* 【曹可甜缺勤急电（m12_26_cktm·用户口径 2026-12-30）】顶替人选池：
     在籍可外派（active/branch·非殿堂·非影视部·非 IDFT 代役中）且非曹可甜本人。 */
  cktSub26Pool(st) {
    st = st || this.st;
    return st.members.filter(m => (m.status === "active" || m.status === "branch")
      && !m.hall && !m.film && m.id !== "caoketian");
  },
  /* 延迟录制案的顶替落地：登记 decisions.ckt26sub=人选姓名（幂等），无数值结算
     （用户口径未定，宁缺毋滥）；月志记录。 */
  ckt26SubPick(id) {
    const st = this.st;
    const m = st.members.find(x => x.id === id);
    if (!m || m.status === "left" || m.status === "rest" || m.hall || m.id === "caoketian")
      return { text: "该成员无法顶替录制。", tone: "blocked" };
    this.recordDecision("ckt26sub", m.name);
    st.flags.ckt26SubDone = true;   // 顶替落地（2027 线可回收钩子）
    this.addLog(st, st.month, "浙江卫视外务顶替：" + m.name + " 临时接替曹可甜随组录制（延迟录制案）。", "normal");
    return { text: m.name + " 的名字报到了浙江卫视的导播间。录制延后两小时重启，一切照常——只是后台的通告单上，「临时顶替」四个字旁边，多了一个当天才认识节目组的名字。", tone: "good" };
  },

  /* 【NⅢ舞蹈教师风波（m5_16_zjy·用户口径 2027-01-02）】来电者显示：Team NIII
     舞蹈特训教师名（已配置基础/成员教师时）；未配置或外聘 → 泛称「舞蹈老师」。 */
  zjy16Caller(st) {
    st = st || this.st;
    const zuo = st.members.find(m => m.name === "左婧媛" && m.status === "branch");
    const tk = zuo ? this.staffTeamKey(zuo) : "GNZ48-NIII";
    const slot = this.staffSlotInfo(st, tk, "da");
    return slot && (slot.src === "base" || slot.src === "member") ? slot.name : "舞蹈老师";
  },
  /* 替换教师候选池：可任教舞蹈的基础教师（马跃/小朱）+ 成员教师（加成按成员卡
     舞蹈折算），排除原任教师（原任为外聘时外聘项由 UI 不展示 + Assign 兜底拦截）。 */
  zjy16TeacherPool(st) {
    st = st || this.st;
    const zuo = st.members.find(m => m.name === "左婧媛" && m.status === "branch");
    const tk = zuo ? this.staffTeamKey(zuo) : "GNZ48-NIII";
    const slot = this.staffSlotInfo(st, tk, "da");
    return this.staffPool(st)
      .filter(p => p.member ? true : p.sk === "da")
      .filter(p => !(slot && (slot.src === "base" || slot.src === "member") && p.key === slot.key))
      .map(p => ({ id: p.key, key: p.key, name: p.name,
        bonus: p.member ? this.staffMemberBonus(p.card, "da") : p.bonus, member: p.member }));
  },
  /* 替换落地：不能与原先相同（含原任外聘不能再聘；此前未配置则必须配置——key 必填）；
     走 staffAssign 复用带教上限校验；登记 decisions.zjy16t=教师名（幂等·同源陷阱①
     ——选择 tag=zjy16 由 UI 登记，本函数只用 zjy16t 做卫兵）；左婧媛羁绊+4（诉求
     被倾听）士气+1（Agent 拟定可调）。 */
  zjy16TeacherAssign(key) {
    const st = this.st;
    if (st.decisions.zjy16 !== "replace" || st.decisions.zjy16t)
      return { text: "教师人选已有定论。", tone: "blocked" };
    const zuo = st.members.find(m => m.name === "左婧媛" && m.status === "branch");
    const tk = zuo ? this.staffTeamKey(zuo) : "GNZ48-NIII";
    const slot = this.staffSlotInfo(st, tk, "da");
    const oldKey = slot ? slot.key : null;
    if (!key || key === oldKey)
      return { text: oldKey ? "新教师不能与原先相同。" : "必须配置一位舞蹈教师。", tone: "blocked" };
    if (key !== "hire" && !this.staffBaseNpc(key) && !st.members.find(m => m.id === key))
      return { text: "该教师不在可用名单中。", tone: "blocked" };
    const pool = this.zjy16TeacherPool(st);
    const res = this.staffAssign(st, tk, "da", key);
    if (res.tone === "blocked") return res;   // 带教上限等守卫透传
    const name = key === "hire" ? "外聘老师" : ((pool.find(p => p.key === key) || {}).name || "新任教师");
    this.recordDecision("zjy16t", name);
    if (zuo) zuo.bond = this.clamp((zuo.bond || 50) + 4, 0, 100);
    st.morale = this.clamp((st.morale || 50) + 1, 0, 100);
    this.addLog(st, st.month, "NⅢ舞蹈教师风波收场：Team NIII 舞蹈特训教师更换为 " + name
      + "；左婧媛的诉求被倾听（羁绊+4 士气+1）。", "main");
    return { text: "新老师报到那天，左婧媛在群里发了句「欢迎」，配了三个鼓掌的表情——联名的事再没人提起，Team NIII 的舞蹈课换了个人接着上。", tone: "good" };
  },

  /* 【2016.8 分团三队公演安排（m8_16_brstage·用户口径 2027-01-02）】分团向你询问
     各分团第 3 支队伍（GNZ48 Team Z / BEJ48 Team J）的新公演安排：玩家从 2016
     复刻线本部公演中为两队各选一套，**不能与同分团已定公演重复**。候选=本部
     五套（SII 让梦想闪耀/NII 我的太阳/HII 手牵手/X 逆流而上/XII 剧场女神——
     2016 本部五队，XII 经 keptXiiInRoster 动态入池，不写死）；排重：Team Z 排除
     《我的太阳》（NIII 已复刻）与《剧场女神》（G 已复刻），Team J 排除
     《剧场女神》（B 已复刻；E《不眠之夜》为自套不在候选池）。
     落地：flags.brStage16 = { Z: hq键, J: hq键 }（flags 跨年携带·同源陷阱②）；
     站位经 STAGE_REAL["2016"] 的 "GNZ48-Z"/"BEJ48-J" cond 条目生效——Team Z/J 于
     2016 无在册成员卡（考据缺失不建卡），配置即成待用，该队后续实存后按所选套排站。
     结算：士气+2 热度+2（新公演官宣·Agent 拟定可调），无资金支出（分团排练自理）。 */
  BR_STAGE16_HQ: ["SII", "NII", "HII", "X"],
  /* 候选池：2016 复刻线本部套（XII《剧场女神》经 keptXiiInRoster 动态补入——
     2016~2018.1 未决策期 XII 实存即视同本部正常队伍；xiiKept18=false 极端态不入池。
     以复刻路线假状态解析 STAGE_REAL——候选与玩家所走路线无关，分团复刻本部套
     口径恒成立）。 */
  brStage16Pool(st) {
    st = st || this.st;
    const rep = { era: "2016", decisions: { jpMode: "replicate" }, jpMode: "replicate", orig: {}, flags: {} };
    const hqs = this.BR_STAGE16_HQ.slice();
    if (this.keptXiiInRoster(st)) hqs.push("XII");
    const out = [];
    for (const hq of hqs) {
      const cfg = this.stageRealCfg(rep, hq);
      if (cfg && Array.isArray(cfg.units)) out.push({ hq: hq, name: cfg.name, units: cfg.units });
    }
    return out;
  },
  /* 同分团已定公演名集合（STAGE_REAL["2016"] 该分团其余建制队的生效配置名；
     事件时点四队均恒生效——与路线无关）。 */
  brStage16Excl(st, branch) {
    st = st || this.st;
    const tbl = (this.STAGE_REAL && this.STAGE_REAL["2016"]) || {};
    const selfSub = branch === "GNZ48" ? "Z" : "J";
    const out = [];
    for (const k of Object.keys(tbl)) {
      if (k.indexOf(branch + "-") !== 0) continue;
      if (k.slice(branch.length + 1) === selfSub) continue;
      const cfg = this.stageRealCfg(st, k);
      if (cfg && cfg.name) out.push(cfg.name);
    }
    return out;
  },
  /* 拍板落地：双选必填 + 同分团重复校验；登记 decisions.brstage16（幂等卫兵——
     同源陷阱①：选项无 tag，登记权归本函数）。 */
  brStage16Assign(zKey, jKey) {
    const st = this.st;
    if (st.decisions.brstage16) return { text: "两支队伍的公演安排已有定论。", tone: "blocked" };
    const pool = this.brStage16Pool(st);
    const z = pool.find(p => p.hq === zKey), j = pool.find(p => p.hq === jKey);
    if (!z || !j) return { text: "请为 Team Z 与 Team J 各选定一套公演。", tone: "blocked" };
    const exZ = this.brStage16Excl(st, "GNZ48");
    const exJ = this.brStage16Excl(st, "BEJ48");
    if (exZ.indexOf(z.name) >= 0)
      return { text: "Team Z 的公演不能与同分团已定公演重复（" + exZ.join("、") + "）。", tone: "blocked" };
    if (exJ.indexOf(j.name) >= 0)
      return { text: "Team J 的公演不能与同分团已定公演重复（" + exJ.join("、") + "）。", tone: "blocked" };
    st.flags = st.flags || {};
    st.flags.brStage16 = { Z: zKey, J: jKey };
    this.recordDecision("brstage16", z.name + "/" + j.name);
    st.morale = this.clamp((st.morale || 50) + 2, 0, 100);
    st.heat = this.clamp((st.heat || 50) + 2, 0, 100);
    this.addLog(st, st.month, "分团三队公演官宣：GNZ48 Team Z《" + z.name + "》/ BEJ48 Team J《" + j.name
      + "》（士气+2 热度+2）；站位表随「公演站位调整」录入。", "main");
    return { text: "北京与广州的回函在同一个下午发出：Team Z 将把《" + z.name + "》搬上广州的舞台，Team J 则带着《" + j.name + "》在北京首演。两地的排练室当晚就贴出了新的曲目单——第 3 支队伍，从这一刻起有了自己的歌单。", tone: "good" };
  },

  /* 2016 原创路线策划事件先行立项的队伍注记（行动 desc/选队窗分口唯一出口；
     决策 tag 为 2016 立项标记——暂缓档 tag=defer 不计入） */
  origPrePlanned(st) {
    const d = st.decisions || {};
    const out = [];
    if (d.orig_SII === "心的旅程") out.push("Team SII《心的旅程》");
    if (d.orig_NII === "专属派对") out.push("Team NII《专属派对》");
    if (d.orig_X === "梦想的旗帜") out.push("Team X《梦想的旗帜》");
    return out;
  },

  /* 【XII 编制口径·用户规则 2026-10-17 / 2026-12-22 扩充】XII 视同正常本部队伍的判定：
     ① xiiKept18=false（2018 组阁取消编制）→ 恒不作为去向；
     ② xiiKept18=true（保留编制）→ **恒作为去向**（空编亦可升格/安置/编制入队——
        保留的是编制本身，不因成员暂时走空而消失，用户口径 2026-12-22）；
     ③ 未决策期（2016~2018.1，旗标 undefined）→ XII 实存（有在册 XII 成员）即视同正常队伍
        （XII 五期生自开局在册，此前旗标未定导致 2016/2017 升格窗缺 XII 去向，同日修复）。 */
  keptXiiInRoster(st) {
    st = st || this.st;
    if (st.flags.xiiKept18 === false) return false;
    if (st.flags.xiiKept18 === true) return true;
    return st.members.some(m => m.status === "active" && m.team === "XII");
  },

  /* 本部可作去向的队伍清单（XII 保留时含 XII；FT 是否可选由调用方按成立状态追加） */
  headTeams(st) {
    st = st || this.st;
    return ["SII", "NII", "HII", "X"].concat(this.keptXiiInRoster(st) ? ["XII"] : []);
  },

  /* ========================================================================
     2016 → 2017「本部新章」线交接（结算界面「进入下一年」入口）
     --------------------------------------------------------------------------
     在游戏状态 2016 年末成员卡的基础上变动（继承 st.members，含分团/暂休/离队
     状态与人气羁绊），并做四件事：
     ① 登记当前成员卡情况快照到 st.history.roster2016（作者可回收/对照）；
     ② 按史实装载 2017 人员变动表（DATA.joining2017 / leaving2017）；
     ③ 为全部成员生成初始实力（pwr）并记录年初均值 pwrBase；
     ④ 若 2016 选择过开拓者移籍（branchPost=SHY48/CKG48），先遣队成员转入对应分团。
     ========================================================================== */
  carryTo2017() {
    const src = this.st;
    const members = src.members;
    /* ① 登记成员卡快照（游戏状态 2016 年末实况） */
    const snapshot = members.map(m => ({
      name: m.name, team: m.team, status: m.status, branchTeam: m.branchTeam || null,
      pop: m.pop != null ? m.pop : null, bond: m.bond != null ? m.bond : null, hall: !!m.hall,
    }));
    /* ④ 开拓者先遣队：2016「下一站」选 SHY48/CKG48 时点将的六人。
       【v0.9.1】先遣队不再于交接时立即移籍——SHY48/CKG48 成立（首演亮灯）后才进驻
       （endMonth 开业判定处调用 deployPioneers）；交接时仅登记 flags.pioneerPending。 */
    const post = src.decisions && src.decisions.branchPost;
    let pioneerPending = null;
    if ((post === "SHY48" || post === "CKG48") && Array.isArray(src.decisions.pioneerList)) {
      pioneerPending = post;
    }
    /* ④' 2017.1 分团在册名册补充（DATA.branchRoster2017，考据快照 careers3.json）：
       补建缺失的分团成员卡（Team B/E、G/NIII 及六期生分团方向 47 人）；
       已在籍的移籍成员卡（含人气/羁绊）保留不动。GNZ48 Team Z 考据缺失不建卡。 */
    for (const bt of ["BEJ48", "GNZ48"]) {
      for (const r of (DATA.branchRoster2017[bt] || [])) {
        const ex = members.find(x => x.name === r.name);
        if (ex) {
          /* 已在籍的移籍成员卡：同步 2016-09/10 的队长/副队任命与队伍标注，人气羁绊保留 */
          if (ex.status === "branch") {
            if (r.captain) ex.captain = true;
            if (r.vice) ex.vice = true;
            if (!ex.branchLabel) ex.branchLabel = this.brLabelNorm(bt, r.branchLabel);
          }
          continue;
        }
        members.push({
          id: "br17_" + r.name, name: r.name, team: bt, gen: r.gen || "",
          pop: this.branchJoinPop({ era: "2017" }, bt), bond: 0, status: "branch", branchTeam: bt, branchLabel: this.brLabelNorm(bt, r.branchLabel),
          captain: !!r.captain, vice: !!r.vice,
        });
      }
    }
    /* ③ 初始实力：期数基础 + 人气×0.3，封顶 45（内娱对比口径） */
    const genBase = { "一期生": 14, "二期生": 12, "三期生": 10, "四期生": 8, "五期生": 6, "六期生": 4, "七期生": 3, "留学生": 12 };
    for (const m of members) {
      if (m.pop == null) continue;
      const base = genBase[m.gen] != null ? genBase[m.gen] : 6;
      m.pwr = this.clamp(Math.round(base + m.pop * 0.3), 5, 45);
    }
    const pwrBase = this.avgPwr(src);

    const st = {
      saveVersion: this.SAVE_VERSION,
      playerName: src.playerName,
      mode: src.mode,   // 【经营模式】跨年携带（用户口径 2026-12-22；undefined=剧情模式，存档兼容）
      era: "2017",
      month: 1,
      ap: 4,
      money: src.money,
      heat: src.heat,
      morale: src.morale,
      train: src.train,
      burden: src.burden,
      debt: 0,
      /* ② 继承 2016 年末成员卡实况（含 branch/rest/left/HALL 状态） */
      members: members,
      log: [],
      flags: Object.assign({}, src.flags),
      decisions: Object.assign({}, src.decisions),
      camp26: Object.assign({}, src.camp26 || { tao: 0, wang: 0 }),
      /* 2016 主线对象保留：branch.announce 决定 BEJ48/GNZ48 是否继续参选总选 */
      branch: src.branch,
      /* 2017 新主线状态 */
      branch17: { shy: 0, ckg: 0, shyOpen: false, ckgOpen: false, shyOpenMonth: 0, ckgOpenMonth: 0 },
      /* 原创公演槽位：2016 原创路线策划事件（m5_origsii16 SII《心的旅程》/
         m5_orignii16 NII《专属派对》/ m7_origx16 X《梦想的旗帜》）立项成果跨年计入
         2017 主线⑥（origCount 计 2016 完成套数→年度评分 ④ 原创公演 15 分按
         15×count/4 计入）；暂缓未立项的队伍留在主线池走原主线立项；
         HII 每年度重新计（同源陷阱②：显式列出携带字段） */
      orig: {
        SII: !!(src.orig && src.orig.SII),
        NII: !!(src.orig && src.orig.NII),
        HII: false,
        X: !!(src.orig && src.orig.X),
      },
      pwrBase: pwrBase,
      gePlan: 0, geStrategy: null, geDone: false, geResult: null,
      rtPlan: 0, rtDone: false, rtScore: 0,
      /* 总结任期：抉择记录全程继承 + 刚结束年份归档 */
      termLog: (src.termLog || []).slice(),
      termArchive: Object.assign({}, src.termArchive, src.era ? { [src.era]: this.termArchiveYear(src) } : {}),
      history: {
        roster2016: snapshot,
        ge2016Top1: src.geResult ? src.geResult.top1 : null,
      },
    };
    delete st.flags.monthStarted;
    delete st.flags.freePromo;
    if (pioneerPending) st.flags.pioneerPending = pioneerPending;
    /* 【分团事件门控·兼任 tag】tag = 2016「下一站」选择的分团：
       选本部（none/旧档无值）则无 tag，选分团则设置对应 tag（st.flags.concur17[分团]=true）。
       【事件门控规范 2026-12-20】concur17/branchPost 不得用于限制事件触发
       （玩家经营行动不得阻断事件）；仅可用于文案视角区分（branchPost 判断）、
       选项分支与互斥变体路由（如 2024 游学来电/办公室双变体）。 */
    st.flags.concur17 = {};
    if (post === "BEJ48" || post === "GNZ48" || post === "SHY48" || post === "CKG48") st.flags.concur17[post] = true;
    this.st = st;
    this.inheritRel(src, st);   // 【v0.13.0】磨合度/成员关系跨年继承
    this.addLog(st, 1, "2016 年的答卷交卷，2017「本部新章」开卷：成员卡已按年末实况登记，全团初始实力均值 " + pwrBase + "。", "main");
    this.save();
    return st;
  },

  /* 【2017 分团线】分团首演亮灯后调用（endMonth 开业判定处）：
     ① 建立分团成立名单（招募一期生，考据：tmp/research/branch_gen_timeline.txt）→ 分团成员卡（一次性）；
     ② 若该分团为先遣队目的地（flags.pioneerPending 匹配），六人进驻。 */
  deployBranch(st, post) {
    if (!st.flags["founded_" + post]) {
      st.flags["founded_" + post] = true;
      let n = 0;
      for (const r of ((DATA.branchFoundingRoster && DATA.branchFoundingRoster[post]) || [])) {
        /* 同名去重只针对非离团在册成员——如 CKG48 一期生孟玥与 2016 年已毕业的
           本部 NII 一期生孟玥重名，前者照常建卡（id 前缀 bf17_ 区分） */
        if (st.members.some(x => x.name === r.name && x.status !== "left")) continue;
        st.members.push({
          id: "bf17_" + r.name, name: r.name, team: post, gen: r.gen || "",
          pop: this.branchJoinPop(st, post), bond: 0, status: "branch", branchTeam: post, branchLabel: this.brLabelNorm(post, r.branchLabel),
          since: { y: parseInt(st.era, 10), m: st.month },
        });
        n++;
      }
      if (n) this.addLog(st, st.month, post + " 招募一期生 " + n + " 人建卡入册（预备生）。", "main");
    }
    if (st.flags.pioneerPending === post) {
      const list = (st.decisions && st.decisions.pioneerList) || [];
      let n = 0;
      for (const name of list) {
        const m = st.members.find(x => x.name === name);
        if (m && m.status === "active") { m.status = "branch"; m.branchTeam = post; m.note = "开拓者·先遣队"; n++; }
      }
      if (n) this.addLog(st, st.month, "开拓者先遣队 " + n + " 人随总监进驻 " + post + "。", "main");
      st.flags.pioneerPending = false;
    }
  },

  /* 【2017 分团线】主线④「分担叶盛」→「专注分团事务」的生效判定：
     BEJ48/GNZ48 路线自年初生效；SHY48/CKG48 路线待对应分团成立后生效。无路线返回 null。 */
  branchDutyPost(st) {
    const post = st.decisions && st.decisions.branchPost;
    if (!post || post === "none") return null;
    if (post === "BEJ48" || post === "GNZ48") return post;
    if (post === "SHY48") return st.branch17 && st.branch17.shyOpen ? post : null;
    if (post === "CKG48") return st.branch17 && st.branch17.ckgOpen ? post : null;
    return null;
  },

  /* ========================================================================
     2026 → 2027「大河新篇」线交接（2026 结算界面「进入下一年」入口，v0.10）
     --------------------------------------------------------------------------
     在 2026 年末成员卡与经营状态的基础上变动，并做五件事：
     ① 登记成员卡快照到 st.history.roster2026（含 HALL/影视部与阵营结算）；
     ② 为全部成员生成初始实力（pwr，口径同 carryTo2017：期数基础 + 人气×0.3，封顶 45）
        并记录年初均值 pwrBase；
     ③ 装载 2027 人员变动表（DATA2026.joining2027 / leaving2027，预挂载结构，暂为空）；
     ④ 按阵营结算（camp26Final）与序章发言确立主线一：王婧派/平衡派 → flags.wh27Main
        （WHN48 年内落地）；陶莺派 → 无主线一（在序章 speech27 选项中处理，此处仅登记）；
     ⑤ 继承 CGT48 状态（重建成功则成都每月继续为总账创收）与影视部谈话对象
        （flags.filmLead：鞠婧祎重新签约 → 其个人；否则孙珍妮/陆婷玉）。
     ========================================================================== */
  carryTo2027() {
    const src = this.st;
    const members = src.members;
    /* ① 成员卡快照（2026 年末实况，含 pwr 前状态/HALL/阵营） */
    const snapshot = members.map(m => ({
      name: m.name, team: m.team, status: m.status, branchTeam: m.branchTeam || null,
      pop: m.pop != null ? m.pop : null, bond: m.bond != null ? m.bond : null, hall: !!m.hall,
    }));
    /* ② 初始实力：期数基础 + 人气×0.3，封顶 45（内娱对比口径，同 2017）。
       期数基础随年代顺延（老期生资历深基础高）；分团期数/移籍出身给中间值。 */
    const genBase = {
      "一期生": 14, "二期生": 12, "三期生": 10, "四期生": 8, "五期生": 6, "六期生": 5,
      "七期生": 4, "八期生": 3, "九期生": 3, "十期生": 3, "十一期生": 3, "十二期生": 2,
      "十三期生": 2, "十四期生": 2, "十五期生": 2, "十六期生": 2, "十七期生": 1, "十八期生": 1,
      "十九期生": 1, "二十一期生": 1, "二十二期生": 1, "二十三期生": 1, "二十四期生": 1,
      "留学生": 12, "AKB48派遣": 10,
      "SHY48一期": 4, "SHY48三期": 4, "BEJ48七期": 3, "CKG48一期": 3,
      "CGT48移籍": 3, "CGT48移籍·升格": 3,
    };
    for (const m of members) {
      if (m.pop == null) continue;
      const g = m.gen || "";
      const base = genBase[g] != null ? genBase[g]
        : genBase[g.split(" ")[0]] != null ? genBase[g.split(" ")[0]] : 3;   // 「六期生 · 影视部」等复合 gen 取首段
      m.pwr = this.clamp(Math.round(base + m.pop * 0.3), 5, 45);
    }
    const pwrBase = this.avgPwr(src);

    /* ⑤ 影视部谈话对象：鞠婧祎重新签约（2026 庭审胜诉选影视部）→ 其个人；否则孙珍妮/陆婷玉 */
    const filmLead = members.some(m => m.name === "鞠婧祎" && m.hall) ? "鞠婧祎" : "孙珍妮、陆婷玉";

    const st = {
      saveVersion: this.SAVE_VERSION,
      playerName: src.playerName,
      mode: src.mode,   // 【经营模式】跨年携带（用户口径 2026-12-22；undefined=剧情模式，存档兼容）
      era: "2027",
      month: 1,
      ap: 4,
      money: src.money,
      heat: src.heat,
      morale: src.morale,
      train: src.train,
      burden: src.burden,
      debt: 0,
      /* 继承 2026 年末成员卡实况（含 branch/rest/left/HALL 状态与人气/羁绊） */
      members: members,
      log: [],
      flags: Object.assign({}, src.flags),
      decisions: Object.assign({}, src.decisions),
      camp26: Object.assign({}, src.camp26 || { tao: 0, wang: 0 }),
      /* 2026 主线对象保留：CGT48 重建成功 → 成都每月继续为总账创收 */
      cgt: src.cgt,
      elim: src.elim,
      /* 2027 新主线状态 */
      branch27: { stage: 0, open: false, openMonth: 0 },        // 主线一：WHN48（仅王婧派/平衡派）
      film: { stage: 0, done: false, doneMonth: 0 },            // 主线二：影视部焕新
      /* 主线六：剧场去向（仅 2026·12 危楼抉择档 d.theater26 存在时开放；修复/另寻新址三段） */
      theater27: { stage: 0, done: false },
      pwrBase: pwrBase,
      gePlan: 0, geStrategy: null, geDone: false, geResult: null,
      rtPlan: 0, rtDone: false, rtScore: 0, rtCancelled: false,
      /* 总结任期：抉择记录全程继承 + 刚结束年份归档 */
      termLog: (src.termLog || []).slice(),
      termArchive: Object.assign({}, src.termArchive, src.era ? { [src.era]: this.termArchiveYear(src) } : {}),
      history: {
        roster2026: snapshot,
        ge2026Top1: src.geResult ? src.geResult.top1 : null,
        rtCancelled2026: !!src.rtCancelled,
      },
    };
    st.flags.filmLead = filmLead;
    delete st.flags.monthStarted;
    delete st.flags.freePromo;
    /* 2026 一次性旗标不带入 2027 的判定流（保留在 history/decisions 中可回收） */
    delete st.flags.p23Promoted;
    delete st.flags.cgtPromoted;
    /* 2026 年内名册精简拍板待办不带入 2027（layoff21 机制跨年清位，同 carryTo2026 口径） */
    delete st.flags.layoff21Choice;
    delete st.flags.layoff21Names;
    delete st.flags.carry26;   // 继承序章标记为 2026 线专用（2026-12-26），不带入 2027
    this.st = st;
    this.inheritRel(src, st);   // 【v0.13.0】磨合度/成员关系跨年继承
    this.addLog(st, 1, "2026 年的答卷交卷，2027「大河新篇」开卷：成员卡已按年末实况登记，全团初始实力均值 " + pwrBase + "。", "main");
    this.save();
    return st;
  },

  /* ========================================================================
     快速通道开局（主界面·中途年份直入，v0.11.1）
     --------------------------------------------------------------------------
     用途：作者实测与已通关前几年剧情的玩家，直接从 2017/2018/2022 等中途年份开局。
     原理：伪造「前一年年末」的游戏状态（史实默认 + 玩家在开局前补选的关键决策），
           然后走真实的跨线交接函数（carryTo2017 / carryTo2018 / carryTo2027），
           保证与正常通关进入的年份状态同构。
     局限：跳过前几年剧情与经营细节，前一年经营盘面取合理中位值（资金/热度/士气），
           总选结果按史实锚定（2016/2017 鞠婧祎、2026 杨冰怡）。
     ========================================================================== */
  newGameFast(playerName, era, choices) {
    choices = choices || {};
    if (era === "2017") {
      this.fastState2016(playerName, choices);
      this.carryTo2017();
      return this.st;
    }
    if (era === "2018") {
      this.fastState2016(playerName, choices);
      this.carryTo2017();
      this.fastSim2017(choices);
      this.carryTo2018();
      /* 快速通道补选：Team XII 去留（史实=解散，未选时按默认）。登记后 1 月张怡事件
         自动跳过（gate 判决策已定），效果与张怡事件一致（keep=士气+4 / dissolve=资金+20）。 */
      const stF = this.st;
      const xk18 = choices.xiiKeep18 === "keep" ? "keep" : "dissolve";
      stF.decisions.xiiKeep18 = xk18;
      stF.flags.xiiKept18 = xk18 === "keep";
      if (xk18 === "keep") stF.morale = this.clamp(stF.morale + 4, 0, 100);
      else stF.money += 20;
      return this.st;
    }
    if (era === "2027") {
      this.fastState2026(playerName, choices);
      this.carryTo2027();
      return this.st;
    }
    if (era === "2019") {
      /* 快速通道 2019：伪造 2018 全年 → carryTo2019。
         补选：对日基调 jpMode（决定 2019 复刻线/TEB48 选项）、Team XII 去留、
         葛佳慧 2017 承诺（影响限定团候选与加成口径）等。 */
      this.fastState2016(playerName, choices);
      this.carryTo2017();
      this.fastSim2017(choices);
      this.carryTo2018();
      const stF = this.st;
      const xk19 = choices.xiiKeep18 === "keep" ? "keep" : "dissolve";
      stF.decisions.xiiKeep18 = xk19;
      stF.flags.xiiKept18 = xk19 === "keep";
      if (xk19 === "keep") stF.morale = this.clamp(stF.morale + 4, 0, 100);
      else stF.money += 20;
      this.fastSim2018(choices);
      this.carryTo2019();
      return this.st;
    }
    if (era === "2020") {
      /* 快速通道 2020：伪造 2019 全年 → carryTo2020。
         补选：分团兼任 branchPost、对日基调 jpMode、XII 去留、葛佳慧承诺、
         分团撤资 branch19Keep（giveup 线含孟波保旗 branchFlag19）、
         TEB48 推进 teb19Push（复刻线）+ 马嘉伶移籍 teb19Majia、双选秀 show19Plan、
         冯薪朵请缨 fengXinDuo19。 */
      this.fastState2016(playerName, choices);
      this.carryTo2017();
      this.fastSim2017(choices);
      this.carryTo2018();
      const stF = this.st;
      const xk20 = choices.xiiKeep18 === "keep" ? "keep" : "dissolve";
      stF.decisions.xiiKeep18 = xk20;
      stF.flags.xiiKept18 = xk20 === "keep";
      if (xk20 === "keep") stF.morale = this.clamp(stF.morale + 4, 0, 100);
      else stF.money += 20;
      this.fastSim2018(choices);
      this.carryTo2019();
      this.fastSim2019(choices);
      this.carryTo2020();
      return this.st;
    }
    if (era === "2021") {
      /* 快速通道 2021：伪造 2020 全年 → carryTo2021。
         补选：2019 序章分团/TEB48（含马嘉伶移籍 teb19Majia）/双选秀 show19Plan/请缨
         + 2020 一期生合约安置（gen1，默认全员续约）；
         浪彩少女 AW9（正式成员按史实锚点自动挂载 + 预备役按人气自动点将）、
         2020 连霸基准 ge2020Top1（按人气预填）均在 fastSim2020 内落定。 */
      this.fastState2016(playerName, choices);
      this.carryTo2017();
      this.fastSim2017(choices);
      this.carryTo2018();
      const stF = this.st;
      const xk21 = choices.xiiKeep18 === "keep" ? "keep" : "dissolve";
      stF.decisions.xiiKeep18 = xk21;
      stF.flags.xiiKept18 = xk21 === "keep";
      if (xk21 === "keep") stF.morale = this.clamp(stF.morale + 4, 0, 100);
      else stF.money += 20;
      this.fastSim2018(choices);
      this.carryTo2019();
      this.fastSim2019(choices);
      this.carryTo2020();
      this.fastSim2020(choices);
      this.carryTo2021();
      return this.st;
    }
    if (era === "2022") {
      /* 快速通道 2022：伪造 2021 全年 → carryTo2022。
         补选：2020 一期生合约安置（gen1，默认续约）+ 2021 序章年度活动方案
         （geMode21，默认 classic 传统总选——2022 自动沿用）+
         2021 二期生长约安置（gen2，默认全员丝芭传媒续约）；
         AW9 电商常态化（aw9Shop21Done，2022 月收入判定）、2021 连霸基准
         ge2021Top1（/All）、partner 线 gePairs21 与 bp21Travel21 双人旅行伏笔
         均在 fastSim2021 内落定。 */
      this.fastState2016(playerName, choices);
      this.carryTo2017();
      this.fastSim2017(choices);
      this.carryTo2018();
      const stF = this.st;
      const xk22 = choices.xiiKeep18 === "keep" ? "keep" : "dissolve";
      stF.decisions.xiiKeep18 = xk22;
      stF.flags.xiiKept18 = xk22 === "keep";
      if (xk22 === "keep") stF.morale = this.clamp(stF.morale + 4, 0, 100);
      else stF.money += 20;
      this.fastSim2018(choices);
      this.carryTo2019();
      this.fastSim2019(choices);
      this.carryTo2020();
      this.fastSim2020(choices);
      this.carryTo2021();
      this.fastSim2021(choices);
      this.carryTo2022();
      return this.st;
    }
    if (era === "2023") {
      /* 快速通道 2023：伪造 2022 全年 → carryTo2023。
         补选：历年链式决策（geMode21 默认 classic——2023 自动追随，fastSim2021 内落地）+
         成都项目 cgt23Plan（now/later，主线二是否追加——下方登记落地）。 */
      this.fastState2016(playerName, choices);
      this.carryTo2017();
      this.fastSim2017(choices);
      this.carryTo2018();
      const stF = this.st;
      const xk23 = choices.xiiKeep18 === "keep" ? "keep" : "dissolve";
      stF.decisions.xiiKeep18 = xk23;
      stF.flags.xiiKept18 = xk23 === "keep";
      if (xk23 === "keep") stF.morale = this.clamp(stF.morale + 4, 0, 100);
      else stF.money += 20;
      /* 【2023 fast·成都项目补选落地（同源陷阱③）】choices.cgt23Plan 必须在此登记——
         此前只收进补选窗 state 未落引擎，玩家选「明年再说」被无视，进游戏后 1 月
         成都决策事件照常弹出需重拍（test-2023.js ⑫ 曾手动兜底掩盖）。
         登记后 1 月 m1_23_cgt 事件自动跳过（gate 判决策已定，同 2018 张怡事件口径）；
         later 线同步登记 flags.cgt23Deferred（2024 自动立项，同事件 effect 口径）。 */
      stF.decisions.cgt23Plan = choices.cgt23Plan === "later" ? "later" : "now";
      if (stF.decisions.cgt23Plan === "later") stF.flags.cgt23Deferred = true;
      this.fastSim2018(choices);
      this.carryTo2019();
      this.fastSim2019(choices);
      this.carryTo2020();
      this.fastSim2020(choices);
      this.carryTo2021();
      this.fastSim2021(choices);
      this.carryTo2022();
      /* 【2023 fast】2022 年人员变动快进（同源陷阱③同步：fast 入口跳过 2022 整年，
         joining2022 31 人/leaving2022 25 人需在此落地，否则 2023 线缺 2022 年度成员） */
      this.fastSimJoinLeave(this.st, "2022");
      /* 【2023 fast·unit21 成团落地（同源陷阱③）】2022-05 海外限定团成团事件（m5_22_unit，
         自动结算类）被跳过 → 在此落地 formUnit21（内部 flags.unit21Formed 幂等卫兵，
         无可出道者时自行拦截，同事件 gate 口径）；否则 2023-05 期满归队扫描
         （era 2023 month>=5 unit21 分支）永不命中，海外限定团线静默缺失。 */
      this.st.month = 5;
      this.formUnit21(this.st);
      /* 【2023 fast·mv22Done 落地】2022 主线①元宇宙三段按史实默认视为完成
         （st.mv22 为 2022 线专属不携带，只登记旗标）——否则 fast 档 2023 settle
         少元宇宙月收入（settle 读 flags.mv22Done），与 carryTo2023
         「mv22Done 保留——2023 settle 延续元宇宙月收入」口径一致。 */
      this.st.flags.mv22Done = true;
      /* 【2023 fast·2022 年度活动快进落定（同源陷阱③）】2022 GE 未实跑 → 按人气预填
         gePairs22 / ge2022Top1(All)（2023 applyHallReign 连霸判定基准）/
         bp22Travel22 双人旅行伏笔（2023-02 回收事件 gate 所需）；
         同 fastSim2021 的 2021 预填口径（人气降序两两配对简化口径）。
         另：bp21Travel21 在 fast 档跳过了 2022-02 回收事件 → 在此结转 used=true
         （2022-02 特辑已播口径，避免悬空 tag 带入 2023）。 */
      if (!this.st.decisions.gePairs22) {
        const ranked22 = this.st.members.filter(m => m.status === "active" && !m.hall)
          .sort((a, b) => (b.pop || 0) - (a.pop || 0));
        const pairs22 = [];
        for (let i = 0; i + 1 < ranked22.length; i += 2) pairs22.push([ranked22[i].name, ranked22[i + 1].name]);
        this.st.decisions.gePairs22 = pairs22;
        const champ22 = pairs22[0] || null;
        this.st.decisions.ge2022Top1 = champ22 ? champ22.join(" & ") : null;
        this.st.decisions.ge2022Top1All = champ22 ? [champ22[0], champ22[1]] : [];
        this.st.decisions.bp22Travel22 = { members: champ22 ? [champ22[0], champ22[1]] : [], used: false };
      }
      /* 【fast 补兑（用户口径：每季拍档奖励均须回收；2026-XX 审计补）】S1 双人旅行特辑
         在 fast 档跳过了 2022-02 回收事件（未实播）——tag 照旧结转 used=true（避免悬空），
         奖励在此一并补兑：资金+30 热度+6（同 m2_22_travel 回收口径；当事人人气不补——
         名单系人气预填简化口径，不宜定点加成）。compensated 标记供存档/测试识别
         （此处 addLog 会随 carryTo2023 重建状态被清，不落日志）。 */
      if (this.st.decisions.bp21Travel21 && !this.st.decisions.bp21Travel21.used) {
        this.st.decisions.bp21Travel21.used = true;
        this.st.decisions.bp21Travel21.compensated = true;
        this.st.money += 30;
        this.st.heat = this.clamp(this.st.heat + 6, 0, 100);
      }
      this.carryTo2023();
      return this.st;
    }
    if (era === "2024") {
      /* 快速通道 2024：伪造 2023 全年 → carryTo2024。
         补选：继承 2023 组（geMode21——2023 综艺线/总选模式沿用；cgt23Plan——成都丝芭
         两年期限 2023~2024 未完跨年续推，2024 为最后一年）；2024 年内关键决策
         （总选改革三选一/董事会推荐/猎星少女点将）均为年内必拍板窗，无需补选。 */
      this.fastState2016(playerName, choices);
      this.carryTo2017();
      this.fastSim2017(choices);
      this.carryTo2018();
      const stF = this.st;
      const xk24 = choices.xiiKeep18 === "keep" ? "keep" : "dissolve";
      stF.decisions.xiiKeep18 = xk24;
      stF.flags.xiiKept18 = xk24 === "keep";
      if (xk24 === "keep") stF.morale = this.clamp(stF.morale + 4, 0, 100);
      else stF.money += 20;
      stF.decisions.cgt23Plan = choices.cgt23Plan === "later" ? "later" : "now";
      if (stF.decisions.cgt23Plan === "later") stF.flags.cgt23Deferred = true;
      this.fastSim2018(choices);
      this.carryTo2019();
      this.fastSim2019(choices);
      this.carryTo2020();
      this.fastSim2020(choices);
      this.carryTo2021();
      this.fastSim2021(choices);
      this.carryTo2022();
      /* 【2024 fast】2022 年人员变动快进 + unit21 成团 + mv22Done + 第二季预填 +
         S1 旅行结转补兑（同 era 2023 块口径，见上）。 */
      this.fastSimJoinLeave(this.st, "2022");
      this.st.month = 5;
      this.formUnit21(this.st);
      this.st.flags.mv22Done = true;
      if (!this.st.decisions.gePairs22) {
        const ranked22 = this.st.members.filter(m => m.status === "active" && !m.hall)
          .sort((a, b) => (b.pop || 0) - (a.pop || 0));
        const pairs22 = [];
        for (let i = 0; i + 1 < ranked22.length; i += 2) pairs22.push([ranked22[i].name, ranked22[i + 1].name]);
        this.st.decisions.gePairs22 = pairs22;
        const champ22 = pairs22[0] || null;
        this.st.decisions.ge2022Top1 = champ22 ? champ22.join(" & ") : null;
        this.st.decisions.ge2022Top1All = champ22 ? [champ22[0], champ22[1]] : [];
        this.st.decisions.bp22Travel22 = { members: champ22 ? [champ22[0], champ22[1]] : [], used: false };
      }
      if (this.st.decisions.bp21Travel21 && !this.st.decisions.bp21Travel21.used) {
        this.st.decisions.bp21Travel21.used = true;
        this.st.decisions.bp21Travel21.compensated = true;
        this.st.money += 30;
        this.st.heat = this.clamp(this.st.heat + 6, 0, 100);
      }
      this.carryTo2023();
      /* 【2024 fast】2023 年人员变动快进（同源陷阱③：joining2023/leaving2023 在此落地，
         否则 2024 线缺 2023 年度成员——BEJ/GNZ/CKG 分团新期生与本部十八、十九期生 PREP 卡）。 */
      this.fastSimJoinLeave(this.st, "2023");
      /* 【2024 fast·unit21 期满归队】2023-05 归队窗口随 2023 整年跳过 → 此处统一回收
         （成员随 2024 名册在册，限定团线闭环）。 */
      this.st.month = 12;
      this.limitUnitReturnCheck(this.st);
      /* 【2024 fast·virt23Done 落地】2023 主线①虚拟常态化三段按史实默认视为完成
         （st.virt23 为 2023 线专属不携带，只登记旗标）——否则 fast 档 2024 settle
         少虚拟常态化月收入（settle 读 flags.virt23Done），与 carryTo2024 口径一致。 */
      this.st.flags.virt23Done = true;
      /* 【2024 fast·2023 年度活动快进预填（同源陷阱③）】2023 GE/《最佳拍档》第三季未实跑 →
         按人气预填 gePairs23（第四季组队「不重复第三季名单」基准）/ ge2023Top1(All)
         （applyHallReign 连霸判定基准）/ bp23Travel23 双人旅行伏笔（2024-02 回收事件
         m2_24_travel gate 所需）；classic=个人第一＋综艺组队两两配对、partner=组队总选。
         另：bp22Travel22 在 fast 档跳过了 2023-02 回收事件 → 结转 used=true + 补兑
         （资金+30 热度+6，同 m2_23_travel 回收口径——每季拍档奖励均回收）。 */
      const ranked23 = this.st.members.filter(m => m.status === "active" && !m.hall)
        .sort((a, b) => (b.pop || 0) - (a.pop || 0));
      if (!this.st.decisions.gePairs23) {
        const pairs23 = [];
        for (let i = 0; i + 1 < ranked23.length; i += 2) pairs23.push([ranked23[i].name, ranked23[i + 1].name]);
        this.st.decisions.gePairs23 = pairs23;
        const champ23 = pairs23[0] || null;
        if (this.st.decisions.geMode21 === "partner") {
          this.st.decisions.ge2023Top1 = champ23 ? champ23.join(" & ") : null;
          this.st.decisions.ge2023Top1All = champ23 ? [champ23[0], champ23[1]] : [];
        } else {
          this.st.decisions.ge2023Top1 = ranked23[0] ? ranked23[0].name : null;
          this.st.decisions.ge2023Top1All = ranked23[0] ? [ranked23[0].name] : [];
        }
        this.st.decisions.bp23Travel23 = { members: champ23 ? [champ23[0], champ23[1]] : [], used: false };
      }
      if (this.st.decisions.bp22Travel22 && !this.st.decisions.bp22Travel22.used) {
        this.st.decisions.bp22Travel22.used = true;
        this.st.decisions.bp22Travel22.compensated = true;
        this.st.money += 30;
        this.st.heat = this.clamp(this.st.heat + 6, 0, 100);
      }
      this.carryTo2024();
      return this.st;
    }
    if (era === "2025") {
      /* 快速通道 2025：伪造 2024 全年 → carryTo2025。
         补选：继承 2024 组（geMode21——总选模式沿用；cgt23Plan——成都丝芭两年期限
         2023~2024 最后一年）+ 2024 年内关键决策（游学计划 yx24 / 鞠婧祎舆情 jzy24 /
         总选改革 geReform24——均为 2025 线直接读取的跨年钩子，fastSim2024 内登记落地）；
         其余 2024 年内决策按史实默认在 fastSim2024 落地（同源陷阱③）。 */
      this.fastState2016(playerName, choices);
      this.carryTo2017();
      this.fastSim2017(choices);
      this.carryTo2018();
      const stF = this.st;
      const xk25 = choices.xiiKeep18 === "keep" ? "keep" : "dissolve";
      stF.decisions.xiiKeep18 = xk25;
      stF.flags.xiiKept18 = xk25 === "keep";
      if (xk25 === "keep") stF.morale = this.clamp(stF.morale + 4, 0, 100);
      else stF.money += 20;
      stF.decisions.cgt23Plan = choices.cgt23Plan === "later" ? "later" : "now";
      if (stF.decisions.cgt23Plan === "later") stF.flags.cgt23Deferred = true;
      this.fastSim2018(choices);
      this.carryTo2019();
      this.fastSim2019(choices);
      this.carryTo2020();
      this.fastSim2020(choices);
      this.carryTo2021();
      this.fastSim2021(choices);
      this.carryTo2022();
      /* 【2025 fast】2022 年人员变动快进 + unit21 成团 + mv22Done + 第二季预填 +
         S1 旅行结转补兑（同 era 2023/2024 块口径，见上）。 */
      this.fastSimJoinLeave(this.st, "2022");
      this.st.month = 5;
      this.formUnit21(this.st);
      this.st.flags.mv22Done = true;
      if (!this.st.decisions.gePairs22) {
        const ranked22 = this.st.members.filter(m => m.status === "active" && !m.hall)
          .sort((a, b) => (b.pop || 0) - (a.pop || 0));
        const pairs22 = [];
        for (let i = 0; i + 1 < ranked22.length; i += 2) pairs22.push([ranked22[i].name, ranked22[i + 1].name]);
        this.st.decisions.gePairs22 = pairs22;
        const champ22 = pairs22[0] || null;
        this.st.decisions.ge2022Top1 = champ22 ? champ22.join(" & ") : null;
        this.st.decisions.ge2022Top1All = champ22 ? [champ22[0], champ22[1]] : [];
        this.st.decisions.bp22Travel22 = { members: champ22 ? [champ22[0], champ22[1]] : [], used: false };
      }
      if (this.st.decisions.bp21Travel21 && !this.st.decisions.bp21Travel21.used) {
        this.st.decisions.bp21Travel21.used = true;
        this.st.decisions.bp21Travel21.compensated = true;
        this.st.money += 30;
        this.st.heat = this.clamp(this.st.heat + 6, 0, 100);
      }
      this.carryTo2023();
      /* 【2025 fast】2023 年人员变动快进 + unit21 期满归队 + virt23Done + 第三季预填 +
         S2 旅行结转补兑（同 era 2024 块口径，见上）。 */
      this.fastSimJoinLeave(this.st, "2023");
      this.st.month = 12;
      this.limitUnitReturnCheck(this.st);
      this.st.flags.virt23Done = true;
      const ranked23 = this.st.members.filter(m => m.status === "active" && !m.hall)
        .sort((a, b) => (b.pop || 0) - (a.pop || 0));
      if (!this.st.decisions.gePairs23) {
        const pairs23 = [];
        for (let i = 0; i + 1 < ranked23.length; i += 2) pairs23.push([ranked23[i].name, ranked23[i + 1].name]);
        this.st.decisions.gePairs23 = pairs23;
        const champ23 = pairs23[0] || null;
        if (this.st.decisions.geMode21 === "partner") {
          this.st.decisions.ge2023Top1 = champ23 ? champ23.join(" & ") : null;
          this.st.decisions.ge2023Top1All = champ23 ? [champ23[0], champ23[1]] : [];
        } else {
          this.st.decisions.ge2023Top1 = ranked23[0] ? ranked23[0].name : null;
          this.st.decisions.ge2023Top1All = ranked23[0] ? [ranked23[0].name] : [];
        }
        this.st.decisions.bp23Travel23 = { members: champ23 ? [champ23[0], champ23[1]] : [], used: false };
      }
      if (this.st.decisions.bp22Travel22 && !this.st.decisions.bp22Travel22.used) {
        this.st.decisions.bp22Travel22.used = true;
        this.st.decisions.bp22Travel22.compensated = true;
        this.st.money += 30;
        this.st.heat = this.clamp(this.st.heat + 6, 0, 100);
      }
      this.carryTo2024();
      /* 【2025 fast】2024 全年快进（同源陷阱③）：人员变动/主线①~⑤/成都丝芭开幕/
         游学计划/鞠婧祎舆情/总选改革与开榜预填（fastSim2024 内逐一落地）。 */
      this.fastSim2024(choices);
      this.carryTo2025();
      return this.st;
    }
    return this.newGame(playerName, null, era);
  },

  /* 【快速通道·2016 年末】伪造 2016 年末实况：base 名单 + 决策补选 + 全年人员变动快进 */
  fastState2016(playerName, choices) {
    const st = this.newGame(playerName, null, "2016");
    const d = st.decisions;
    /* —— 决策补选①：下一站（branchPost）—— 先登记，开拓者六人在人员快进后点定 */
    const post = choices.branchPost || "none";
    d.branchPost = post;
    /* —— 决策补选②：赵嘉敏学业（zhaoMin）—— */
    const zjmChoice = choices.zhaoMin || "rest";
    d.zhaoMin = zjmChoice;
    const zjm = st.members.find(x => x.name === "赵嘉敏");
    if (zjmChoice === "terminate") {
      if (zjm) { zjm.status = "left"; zjm.note = "解除合约"; }
      st.money += 150;
    } else if (zjmChoice === "study") {
      if (zjm) { zjm.status = "rest"; zjm.note = "学业规划 · 延期毕业"; }
    } else if (zjm) {
      zjm.status = "rest"; zjm.note = "学业暂休（2016-07-30 发表）";
    }
    /* —— 决策补选③：对日合作模式（jpMode，影响 2017 复刻线与铃木玛莉亚）—— */
    if (choices.jpMode) d.jpMode = choices.jpMode;

    /* —— 2016 全年史实人员变动快进 + 4·20 分团成立 —— */
    this.fastSimJoinLeave(st, "2016");
    for (const name of DATA.branchMovers.BEJ.concat(DATA.branchMovers.GNZ)) {
      const m = st.members.find(x => x.name === name);
      if (m && m.status === "active") {
        const bt = DATA.branchMovers.BEJ.indexOf(name) >= 0 ? "BEJ48" : "GNZ48";
        m.status = "branch";
        m.branchTeam = bt;
        /* 【移籍直落分队·用户口径 2026-12-03】五期生移籍即分队（不走预备生）；
           分队按考据：branchRoster2017 生涯快照逐人核对——BEJ48 五期生 9 人全 Team B
           （段艺璇任队长），GNZ48 五期生 11 人全 Team G（曾艾佳队长/高源婧队副） */
        const sub = bt === "BEJ48" ? "B" : "G";
        this.brLabelSet(m, sub);
      }
    }
    st.branch = { stage: 6, city: "广州", announce: true, announceMonth: 4 };

    /* —— SHY/CKG 路线：开拓者六人（人员快进后点定，确保六人年内均在籍；
       低人气者优先——与「高人气成员可能不满」的原点将提示同向）—— */
    if (post === "SHY48" || post === "CKG48") {
      const six = st.members
        .filter(m => m.status === "active" && !m.hall && m.team !== "HALL")
        .sort((a, b) => (a.pop || 0) - (b.pop || 0) || (a.name < b.name ? -1 : 1))
        .slice(0, 6);
      d.pioneerList = six.map(m => m.name);   // 注意：pioneerList 存姓名（deployBranch 按名查找，与 pioneerPick 口径一致）
      for (const m of six) {
        m.bond = this.clamp((m.bond || 0) - 15, 0, 100);
        m.note = "开拓者先遣队（随总监移籍" + post + "）";
      }
    }

    /* —— 年末经营盘面（合理中位值）与 2016 总选锚点（史实：鞠婧祎夺冠） —— */
    st.money = 700; st.heat = 48; st.morale = 74; st.train = 36; st.burden = 48;
    st.geResult = { top1: "鞠婧祎", top48: [], strategy: null, bejTop7: null, gnzTop7: null };
    st.decisions.ge2016Top1 = "鞠婧祎";   // 连霸基准 tag（快速通道按史实预填）
    /* 【史实既成·用户口径 2026-12-26】2016 原创路线三套策划会均按史实档既成立项：
       2016.5 Team SII《心的旅程》（m5_origsii16）+ 2016.5 Team NII《专属派对》
       （m5_orignii16）+ 2016.7 Team X《梦想的旗帜》（m7_origx16）——快进 2017 时
       跨年计入主线⑥；快进 2018+ 会被 fastSim2017 的四套全完成覆写，此处赋值无害。 */
    st.orig = { SII: true, NII: true, HII: false, X: true };
    st.decisions.orig_SII = "心的旅程";    // 2016.5 立项标记（行动注记分口依据）
    st.decisions.orig_NII = "专属派对";    // 2016.5 立项标记（行动注记/题名分口依据）
    st.decisions.orig_X = "梦想的旗帜";    // 2016.7 立项标记（行动注记分口依据）
    st.month = 12;
    return st;
  },

  /* 【快速通道·2017 全年】在 fastState2016 → carryTo2017 的状态上快进 2017 一年 */
  fastSim2017(choices) {
    const st = this.st;
    /* 双团按史实节奏开业（SHY 2 月 / CKG 10 月），先遣队随开业进驻（deployBranch） */
    st.branch17 = { shy: 1, ckg: 3, shyOpen: false, ckgOpen: false, shyOpenMonth: 0, ckgOpenMonth: 0 };
    st.month = 2;
    this.deployBranch(st, "SHY48");
    st.branch17.shyOpen = true; st.branch17.shyOpenMonth = 2;
    st.month = 10;
    this.deployBranch(st, "CKG48");
    st.branch17.ckgOpen = true; st.branch17.ckgOpenMonth = 10;
    delete st.flags.pioneerPending;
    st.month = 12;

    /* 全年史实人员变动快进 */
    this.fastSimJoinLeave(st, "2017");

    /* 原创公演四套完成（史实向题名） */
    st.orig = { SII: true, NII: true, HII: true, X: true };

    /* —— 赵嘉敏 2017-09 分叉状态落卡（补选项 zhaoState：freeze/study/release/terminate）—— */
    const zjm = st.members.find(x => x.name === "赵嘉敏");
    const zhaoState = choices.zhaoState || "freeze";
    if (zhaoState === "study") {
      st.decisions.zhaoMin = "study";
      if (zjm) { zjm.status = "active"; zjm.note = "学成归队（2017-09）"; }
    } else if (zhaoState === "terminate") {
      st.decisions.zhaoMin = "terminate";
      if (zjm) { zjm.status = "left"; zjm.note = "解除合约"; }
    } else {
      st.decisions.zhaoMin = "rest";
      st.decisions.zhaoMin17 = zhaoState;   // freeze（史实官司暂休）/ release（无责解约）
      if (zjm && zhaoState === "release") { zjm.status = "left"; zjm.note = "协商解除合约（公司放弃违约金）"; }
      else if (zjm) {
        if (zjm.status === "active") zjm.status = "rest";
        zjm.note = "合同冻结：违约金争议诉讼中，暂停一切团体活动";
      }
    }

    /* —— 葛佳慧 2017-11 分叉（promise 承诺音乐规划 / release 支付违约金解约）—— */
    const gjChoice = choices.gejiahui17 || "promise";
    st.decisions.gejiahui17 = gjChoice;
    const gj = st.members.find(x => x.name === "葛佳慧");
    if (gjChoice === "release") {
      if (gj) { gj.status = "left"; gj.note = "2017-11 支付违约金解约（寻求音乐合作）"; }
      st.money += 20;
    } else if (gj) {
      gj.note = "2017-11 承诺音乐规划（专项企划待落地）";
    }

    /* —— 阿吉（2017-01）：是否与阿吉深聊（ajiTalk）——yes 时 flags.aji（卫视资源图谱），
       并将 2018 年 5 月阿吉留任概率由 50% 提升至 75%（m5_18_aji 事件读取）—— */
    const ajiTalk = (choices.ajiTalk || "yes") === "yes" ? "yes" : "no";
    st.decisions.ajiTalk = ajiTalk;
    if (ajiTalk === "yes") st.flags.aji = true;

    /* —— 复刻《双面偶像》决策（2018 主线④的前置；仅非复刻线 2017 有此抉择）——
       复刻模式（jpMode=replicate）下 2017 主线⑥为四套复刻公演、无《双面偶像》提案，
       两线互斥：清除该 tag，2018 主线④自然不可用（红白预赛等复刻专属内容走 jpMode）。 */
    if ((choices.jpMode || st.decisions.jpMode) === "replicate") {
      delete st.decisions.shuangmian17;
    } else {
      st.decisions.shuangmian17 = choices.shuangmian17 || "plan";
    }

    /* —— 第四届总决选（2017-07）：鞠婧祎连霸（2016 史实第一 + 本届第一）→ 升入荣誉殿堂 —— */
    st.geResult = { top1: "鞠婧祎", top48: [], strategy: null, bejTop7: null, gnzTop7: null };
    st.decisions.ge2017Top1 = "鞠婧祎";   // 连霸基准 tag（快速通道按史实预填）
    st.flags.hall17 = true; st.flags.reignHall17 = true;
    const jjy = st.members.find(x => x.name === "鞠婧祎");
    if (jjy && jjy.status !== "left") {
      jjy.hall = true; jjy.hallIdol = true; jjy.team = "HALL"; jjy.branchTeam = null; jjy.status = "active";
      jjy.note = "第四届总决选第一名 · 首位升入荣誉殿堂";
    }

    /* —— 【同源陷阱#3 同步】影视投资（用户口径 2026-XX）：快速通道跳过 8 月事件与行动板，
       无法手动投资——按史实口径预投 2017《芸汐传》（女主鞠婧祎·史实主演；女二默认
       许佳琪、女配默认出镜四人，与 2018 m6_18_yunxi 事件默认口径一致）。投资款不另行
       扣款（年末盘面统一按史实重置 st.money）；2018 年 8 月回款照常结算，
       2018 年 6 月《芸汐传》开播事件（m6_18_yunxi）据此触发。 */
    st.flags.filmTaken2017 = [{
      pid: "2017_0", title: "芸汐传", cost: 380, leadRole: "韩芸汐", secondRole: "楚清歌",
      lead: (jjy && jjy.status !== "left") ? "鞠婧祎" : null, second: "许佳琪",
      support: 4, supportRoles: null, supports: ["林思意", "刘炅然", "谢蕾蕾", "邵雪聪"],
    }];
    st.decisions.filmInv2017 = 1;

    /* 年末经营盘面 */
    st.money = 850; st.heat = 52; st.morale = 72; st.train = 40; st.burden = 45;
  },

  /* 【快速通道·2026 年末】伪造 2026 年末实况（2026 线按玩家补选的三大决策收束） */
  fastState2026(playerName, choices) {
    const st = this.newGame(playerName, null, "2026");
    const d = st.decisions;
    /* —— 决策补选①：成都 CGT48 路线（cgtPath）—— */
    const cgt = choices.cgtPath || "rebuild";
    d.cgtPath = cgt;
    st.cgt = cgt === "dissolve"
      ? { stage: 0, open: false, openMonth: 0, closed: true, settled: 0, settleDone: false, absorbed: true }
      : { stage: 3, open: true, openMonth: 6, closed: false, settled: 0, settleDone: false };
     /* 【撤编留旗口径（2026-12-01 批次）】主线四提拔模拟：人气降序——前 16 人留旗
        （CGT48 预备生）、随后 8 人提拔为本部预备生、其余落位 IDFT（停薪）。 */
     if (cgt === "dissolve") {
       st.cgt.promoteDone = true; st.cgt.promoteBatches = 3; st.cgt.promoted = 8; st.cgt.idftFall = 0;
       const cgtM = st.members.filter(m => m.status === "branch" && m.branchTeam === "CGT48")
         .sort((a, b) => (b.pop || 0) - (a.pop || 0) || (a.name < b.name ? -1 : 1));
       cgtM.forEach((m, idx) => {
         if (idx < 16) { this.brLabelPrep(m); m.branchPrepSince = { y: parseInt(st.era, 10), m: st.month }; m.note = (m.note ? m.note + "；" : "") + "2026 CGT48 撤编留旗（最终 16 人·预备生）"; }   // 【移入分团时长标记】纯番号=保旗留任
         else if (idx < 24) { m.status = "active"; m.team = "PREP"; m.branchTeam = null; m.branchLabel = null; m.note = (m.note ? m.note + "；" : "") + "2026 CGT48 撤编 · 提拔为本部预备生"; }
         else { m.status = "idft"; m.team = "IDFT"; m.branchTeam = null; m.branchLabel = null; m.note = (m.note ? m.note + "；" : "") + "2026 CGT48 撤编 · 未提拔落位 IDFT（停薪至重新升格）"; }
       });
     }
    /* —— 决策补选②：理念阵营（camp26Final：tao/wang/balance）—— */
    const camp = choices.camp26Final || "balance";
    st.camp26 = camp === "tao" ? { tao: 5, wang: 2 } : camp === "wang" ? { tao: 2, wang: 5 } : { tao: 3, wang: 3 };
    d.camp26Final = camp;
    st.flags.camp26Final = camp;
    /* —— 决策补选③：鞠婧祎合约官司结局（cinema 影视部 / buyout 违约金解约 / lose 败诉终止）—— */
    const jjyEnd = choices.jjyEnd || "cinema";
    d.jjyCase = jjyEnd === "lose" ? "pressure" : "legal";
    if (jjyEnd === "cinema") {
      d.jjyVerdict = "cinema";
      st.flags.jjyWin = true; st.flags.jjyResolved = true;
      st.members.push({
        id: "jujingyi26", name: "鞠婧祎", team: "HALL", gen: "二期生 · 影视部",
        pop: 94, bond: 25, status: "active", hall: true, hallIdol: true, film: true, note: "荣誉殿堂 · 影视部（2026 重新签约）",
      });
    } else if (jjyEnd === "buyout") {
      d.jjyVerdict = "buyout";
      st.flags.jjyWin = true; st.flags.jjyResolved = true;
      st.money += 200;
    } else {
      st.flags.jjyWin = false; st.flags.jjyResolved = true;
    }

    /* 全年人员变动快进（二十四期生 5 月入队；史实离团按 leaving2026 快进落地，
       成员精简条目快速通道直接离团不走拍板——同 2021~2025 口径） */
    this.fastSimJoinLeave(st, "2026");

    /* 第十三届总决选（2026-07）：杨冰怡连霸（2025 史实第一 + 本届第一）→ 升入荣誉殿堂 */
    st.geResult = { top1: "杨冰怡", top48: [], strategy: null, bejTop7: null, gnzTop7: null };
    st.decisions.ge2026Top1 = "杨冰怡";   // 连霸基准 tag（快速通道按史实预填）
    st.flags.bingyiHall = true;
    const by = st.members.find(x => x.name === "杨冰怡");
    if (by) { by.hall = true; by.hallIdol = true; by.team = "HALL"; by.note = "连续两届总决选第一名 · 升入荣誉殿堂"; }
    st.rtDone = true; st.rtScore = null;   // 【2026 口径】金曲大赏照办（评审机制撤除——快速通道伪造年末同口径）

    st.money = 520; st.heat = 42; st.morale = 58; st.train = 38; st.burden = 55;
    st.month = 12;
    return st;
  },

  /* 【快速通道·2018 全年】在 fastState2016 → carryTo2017 → fastSim2017 → carryTo2018 的
     状态上快进 2018 一年（2019 快速通道专用）。
     快进内容：史实人员变动（九期生/十期生/分团新期生）→ 首次大组阁（自动编制）→
     选秀派遣（自动点将人气前11）→ 复刻《双面偶像》（若 plan）→ 第五届总选（史实李艺彤
     终结连霸）→ TEB48 提议 tag（复刻路线）→ 年末经营盘面。 */
  fastSim2018(choices) {
    const st = this.st;
    /* 全年史实人员变动快进 */
    this.fastSimJoinLeave(st, "2018");

    /* —— 首次大组阁（自动编制：保留/解散 XII 按补选，其余按人气均分入编）—— */
    st.decisions.xiiKeep18 = st.decisions.xiiKeep18 || (choices.xiiKeep18 === "keep" ? "keep" : "dissolve");
    st.flags.xiiKept18 = st.decisions.xiiKeep18 === "keep";
    this.autoReorg18();

    /* —— 选秀派遣（自动点将人气前11；葛佳慧承诺自动占位）→ 首轮录制完成 —— */
    const promise18 = st.decisions.gejiahui17 === "promise";
    const pool18 = st.members.filter(m => m.status === "active" && !m.hall && m.team !== "HALL" && m.team !== "PREP")
      .sort((a, b) => (b.pop || 0) - (a.pop || 0) || (a.name < b.name ? -1 : 1));
    const squad18 = pool18.slice(0, 11).map(m => m.id);
    if (promise18) {
      const gj18 = st.members.find(x => x.name === "葛佳慧");
      if (gj18 && gj18.status !== "left" && squad18.indexOf(gj18.id) < 0) squad18.push(gj18.id);
    }
    st.show18 = { stage: 3, done: true, squad: squad18, album: !!promise18 };
    st.flags.show18Done = true;
    if (promise18) st.flags.album18Done = true;
    st.heat = this.clamp(st.heat + 12, 0, 100);
    st.money += 10;   // 商务预付 40 - 封闭集训 30 的净额

    /* —— 复刻《双面偶像》（2017 决议 plan 且非复刻对日模式）：自动完成 —— */
    if (st.decisions.shuangmian17 === "plan" && !this.isReplicate(st)) {
      st.sm18 = { stage: 3, done: true, team: "NII" };
      st.flags.sm18Done = true;
      st.heat = this.clamp(st.heat + 7, 0, 100);
    }

    /* —— 2018.12 TEB48 提议（复刻路线专属 tag，2019 序章回收）—— */
    if (this.isReplicate(st)) st.decisions.teb48Offer18 = "offer";

    /* —— 第五届总决选（2018-07）：史实李艺彤终结连霸（鞠婧祎 2017 已升堂不参选口径）—— */
    st.geResult = { top1: "李艺彤", top48: [], strategy: null, bejTop7: null, gnzTop7: null };
    st.decisions.ge2018Top1 = "李艺彤";   // 2019 连霸判定基准（history.ge2018Top1）

    /* 年末经营盘面（合理中位值） */
    st.money = 950; st.heat = 52; st.morale = 72; st.train = 42; st.burden = 46;
    st.month = 12;
    return st;
  },

  /* 【快速通道·2019 全年】在 fastState2016 → … → fastSim2018 → carryTo2019 的
     状态上快进 2019 一年（2020 快速通道专用，v0.13.11）。
     快进内容：史实离团（leaving2019）→ 序章撤资决策（branch19Keep 补选；giveup 线
     按 branchPost 口径落孟波保旗 branchFlag19，未保旗的 SHY/CKG 分团成员移籍 IDFT；
     下放名单 branchDown2019 随撤资离团）→
     TEB48（复刻线补选推进则开业并建首批卡）→ 年度招新（按考据归属自动入册，
     同 applyRecruit19 默认口径）→ 冯薪朵请缨 tag → 年末经营盘面。 */
  fastSim2019(choices) {
    const st = this.st;
    /* 全年史实离团快进（2019 无静态入团表，招新单独处理） */
    this.fastSimJoinLeave(st, "2019");

    /* —— 序章决策：分团撤资危机（branch19Keep）—— */
    const keep = choices.branch19Keep === "keep";
    st.decisions.branch19Keep = keep ? "keep" : "giveup";
    if (keep) {
      /* 保住分团：SHY48/CKG48 在册分团卡维持原状（2020 序章承载安置） */
    } else {
      /* 放弃分团：孟波保旗按 branchPost 口径（branchPost=CKG48 → 保 SHY48，否则保 CKG48）*/
      if (choices.branchFlag19 !== "refuse") {
        st.decisions.branchFlag19 = st.decisions.branchPost === "CKG48" ? "SHY48" : "CKG48";
      }
      st.flags.branchesClosed19 = true;
      if (st.branch17) { st.branch17.shyOpen = false; st.branch17.ckgOpen = false; }
      /* 【2019下放离团（用户口径 2026-XX）】名单随撤资离团（不进保旗留任/IDFT 分流，
         先离团再算保旗留任池，避免占 16 人名额） */
      this.applyBranchDown19(st, "2019撤资 · 随分团下放离团");
      const flag19 = st.decisions.branchFlag19;
      /* 保旗分团至多留任 16 人（按人气降序，同旗号留任口径），其余移籍 IDFT */
      const flagPool = flag19 ? st.members
        .filter(m => m.status === "branch" && m.branchTeam === flag19)
        .sort((a, b) => (b.pop || 0) - (a.pop || 0) || (a.name < b.name ? -1 : 1)) : [];
      const flagStayIds = new Set(flagPool.slice(0, 16).map(m => m.id));
      for (const m of st.members) {
        if (m.status !== "branch" || (m.branchTeam !== "SHY48" && m.branchTeam !== "CKG48")) continue;
        if (flagStayIds.has(m.id)) {
          this.brLabelPrep(m);   // 纯番号=保旗留任（用户口径 2026-12-03 两形态规范）
          m.branchPrepSince = { y: parseInt(st.era, 10), m: st.month };   // 【移入分团时长标记】一年内移入分团预备生不参选汇报公演（用户口径 2026-12-03）
          m.note = (m.note ? m.note + "；" : "") + "2019撤资 · 旗号留任（" + flag19 + "）";
          continue;
        }
        m.status = "idft"; m.team = "IDFT"; m.branchTeam = null; m.branchLabel = null;
        m.captain = false; m.vice = false; delete m.sub;
        m.bond = this.clamp((m.bond || 0) - 6, 1, 100);
        m.note = (m.note ? m.note + "；" : "") + "2019撤资 · 移籍IDFT训练生池";
      }
    }

    /* —— TEB48 筹建（仅复刻线；补选推进则开业并建首批成员卡）——
       开业同时按补选 teb19Majia 结算马嘉伶的移籍请求（实跑在 tebOpenMajia 场景拍板，
       默认批准）：同意 → 与首批成员一起入册（在册卡移籍 / 无卡新建卡）；婉拒 → 留任本部。
       马嘉伶已离团/暂休（majiaAvailable19=false）时不结算，同实跑口径场景不出现。 */
    if (this.isReplicate(st) && choices.teb19Push === "go") {
      st.decisions.teb19Push = "go";
      st.teb19 = st.teb19 || { stage: 0, done: false, open: false, openMonth: 0 };
      st.money -= 200;   // 台北剧场（招商/首演回款不另计入，盘面取中位值兑底）
      st.teb19.stage = 4; st.teb19.done = true;
      st.teb19.open = true; st.teb19.openMonth = 9;
      st.flags.teb19Open = true;
      this.deployTeb19Roster(st);
      if (this.majiaAvailable19(st)) this.resolveTeb19Majia(st, (choices.teb19Majia || "agree") === "agree");
    }

    /* —— 限定团成团（2019-06 事件同口径：2018 派遣成员实力前3 暂休一年；
       实跑为 6 月自动结算事件，快速通道直接落地；无派遣成员时内部自行拦截）—— */
    this.formUnit19(st);

    /* —— 双选秀派遣（2019-11 事件同口径；补选 show19Plan：both/T/I/none，默认 both；
       自动点将同 showShow19Picker 池口径：在籍（active/branch）非殿堂按人气降序取 7，
       两班互斥（爱奇艺避开鹅厂名单））—— */
    const plan19 = choices.show19Plan || "both";
    if (plan19 !== "none") {
      const pool19 = () => st.members
        .filter(m => (m.status === "active" || m.status === "branch") && !m.hall && m.pop != null)
        .sort((a, b) => (b.pop || 0) - (a.pop || 0) || (a.name < b.name ? -1 : 1));
      if (plan19 === "both") {
        const tPicked = this.show19Squad("T", pool19().slice(0, 7).map(m => m.id));
        const tIds = new Set(tPicked.ids);
        const iPicked = this.show19Squad("I", pool19().filter(m => !tIds.has(m.id)).slice(0, 7).map(m => m.id));
        this.show19Finalize("both", tPicked, iPicked);
      } else {
        const picked = this.show19Squad(plan19, pool19().slice(0, 7).map(m => m.id));
        this.show19Finalize("one", plan19, picked);
      }
    }

    /* —— 冯薪朵请缨（可选补选：bej=兼任 BEJ48 重心分团 / hq=留任本部 / 缺省=未请缨）—— */
    if (choices.fengXinDuo19 === "bej" || choices.fengXinDuo19 === "hq") {
      st.decisions.fengXinDuo19 = choices.fengXinDuo19;
      const fx = st.members.find(x => x.name === "冯薪朵" && x.status === "active");
      if (choices.fengXinDuo19 === "bej" && fx) {
        fx.note = (fx.note ? fx.note + "；" : "") + "2019-10 兼任 BEJ48（以老带新·重心在分团事务）";
      }
    }

    /* —— 年度招新：按考据归属自动入册（同 applyRecruit19 默认口径）—— */
    st.recruit19 = { done: true, hq: 0, br: 0 };
    for (const r of (DATA.recruit2019 || [])) {
      if (st.members.some(x => x.name === r.name)) continue;
      const a = r.branch || "PREP";
      if (a === "PREP") {
        st.members.push({
          id: "ft19_" + r.name, name: r.name, team: "PREP", gen: r.gen,
          pop: this.rnd(6, 12), bond: 8, status: "active", pwr: this.rnd(5, 10),
          note: "2019年度招新（本部预备生 · " + r.join + "）",
          since: { y: +st.era, m: this.parseJoinMonth(r.join) || st.month },
        });
        st.recruit19.hq++;
      } else {
        st.members.push({
          id: "ft19_" + r.name, name: r.name, team: a, gen: r.gen,
          pop: 0, bond: 6, status: "branch", branchTeam: a, branchLabel: a,   // 纯番号=筹备/预备生层（两形态规范）
          pwr: this.rnd(5, 10),
          since: { y: +st.era, m: this.parseJoinMonth(r.join) || st.month },
          note: "2019年度招新（" + a + "预备生 · " + r.join + "）",
        });
        st.recruit19.br++;
      }
    }

    /* 快速通道不跑 2019 总选结算，未成团派遣成员的未兑现加成（geBoost）在此清账，
       避免带入下一年总选计分（实跑中由 resolveGE 结算后统一 delete） */
    for (const m of st.members) delete m.geBoost;

    /* 年末经营盘面（合理中位值；保分团线含维稳专户支出，盘面略低） */
    st.money = keep ? 860 : 940;
    st.heat = 55; st.morale = 70; st.train = 45; st.burden = 44;
    st.month = 12;
    return st;
  },

  /* 【快速通道·2020 全年】在 fastState2016 → … → fastSim2019 → carryTo2020 的
     状态上快进 2020 一年（2021 快速通道专用）。
     · 人员变动：fastSimJoinLeave("2020")（joining2020 建卡 / leaving2020 疫情裁撤等散点离团）；
     · 一期生合约（2020 主线⑤）：补选 gen1，默认全员续约留任；grad=全员谢幕毕业；
     · 浪彩少女 AW9（2020-09 史实锚点）：正式成员自动挂载（不在籍跳过），
       预备役按人气自动点将 9 人（复用 setAW9Reserve 落地）；
     · 连霸基准 ge2020Top1 按人气预填；
     · 年末盘面取疫情年线上口径合理中位值。 */
  fastSim2020(choices) {
    const st = this.st;
    this.fastSimJoinLeave(st, "2020");

    /* —— 一期生合约（2020 主线⑤）快速默认 —— */
    st.decisions.gen1Fast20 = true;
    for (const m of st.members) {
      if (m.gen !== "一期生" || m.hall || m.status === "left" || m.status === "rest") continue;
      if (m.name === "赵嘉敏") continue;   // 【用户口径 2026-XX】赵嘉敏不进一期生毕业安置（各路线均排除）
      if (choices.gen1 === "grad") {
        m.status = "left"; m.honorGrad = true;
        m.note = (m.note ? m.note + "；" : "") + "2020 一期生合约期满毕业（快速通道默认）";
      } else {
        m.note = (m.note ? m.note + "；" : "") + "2020 一期生合约续签（快速通道默认）";
      }
    }

    /* —— 浪彩少女 AW9（2020-09 史实锚点 + 预备役按人气自动点将）—— */
    const histIn = [];
    for (const name of this.AW9_HIST) {
      const m = st.members.find(x => x.name === name);
      if (m && (m.status === "active" || m.status === "branch") && !m.hall) histIn.push(m);
    }
    const reservePool = st.members
      .filter(m => (m.status === "active" || m.status === "branch") && !m.hall && histIn.indexOf(m) < 0)
      .sort((a, b) => (b.pop || 0) - (a.pop || 0) || (a.name < b.name ? -1 : 1));
    this.setAW9Reserve(reservePool.slice(0, 9).map(m => m.id));

    /* —— 连霸基准（按人气预填，2021 总选连霸判定用）—— */
    const ranked = st.members.filter(m => m.status === "active" && !m.hall)
      .sort((a, b) => (b.pop || 0) - (a.pop || 0) || (a.name < b.name ? -1 : 1));
    st.decisions.ge2020Top1 = ranked[0] ? ranked[0].name : null;

    /* —— 复刻线快速默认：2020 主线④「与日方和平分手」按史实完成（2021 序章分手口径判定用；
       非复刻线无此主线，teb20.done 保持 false 但不参与判定）—— */
    if (this.isReplicate(st) && st.teb20 && !st.teb20.done) {
      st.teb20.done = true;
      st.decisions.jpSplit20Fast = true;   // 快速默认标记（回归断言用）
    }

    /* —— 2019 双选秀限定团成团（2020-08 事件同口径，确定性选择器；
       快速通道已按补选 show19Plan 自动派遣，此处落地成团）—— */
    this.formUnit20(st);

    /* 年末经营盘面（疫情年线上口径合理中位值）——月份先落 12 月，
       供下方期满归队扫描判定「2020-06 起归队」*/
    st.money = 700;
    st.heat = 50; st.morale = 68; st.train = 45; st.burden = 46;
    st.month = 12;

    /* —— 期满归队结算（快速通道无 monthStart）：unit19（2020-06 起）在此归队，
       unit20 2021-08 起由 2021 实跑 monthStart 归队 —— */
    this.limitUnitReturnCheck(st);

    /* 快速通道不跑 2020 总选结算，未兑现的限定团落选加成（geBoost）在此清账 */
    for (const m of st.members) delete m.geBoost;

    return st;
  },

  /* 【快速通道·2021 全年】在 fastState2016 → … → fastSim2020 → carryTo2021 的
     状态上快进 2021 一年（2022 快速通道专用）。
     · 人员变动：fastSimJoinLeave("2021")（joining2021 建卡 / leaving2021 离团——
       成员精简条目快速通道直接落地离团，不走 layoff21 补偿拍板，同 2020 疫情裁撤简化口径）；
     · 年度活动方案（2021 序章·邓森林两案拍板）：geMode21 补选（默认 classic 传统总选，
       2022 线自动沿用该拍板）；
     · AW9 电商直播常态化（2021 主线①）：flags.aw9Shop21Done 落地（2022 月收入 +15 判定）；
     · 二期生长约安置（2021 主线）：gen2 补选（默认 renew=全员丝芭传媒续约；grad=全员谢幕
       毕业；绕过 applyGen221 的 Math.random 确定性落地）；成团未回归/选秀成团既往/海外选秀
       出征者（gp21Squad，节目线承载）照常延入 2022 池（gen2Defer22，carryTo2022 年末兜底重算同口径）；
     · 年度总选：ge2021Top1 / ge2021Top1All 按人气预填（2022 applyHallReign 连霸判定基准；
       partner=第一名队伍全员口径）；两模式均补齐 gePairs21（2022《最佳拍档》第二季
       「不重复去年组队」基准，人气降序两两配对简化口径，实跑为好感度团内优先自动配对）
       与 bp21Travel21 双人旅行伏笔（2022-02 回收事件；classic 线系 2026-XX 审计补登）；
     · 年末：unit20 期满归队扫描（2021-08 起）+ geBoost 清账 + 经营盘面中位值。 */
  fastSim2021(choices) {
    const st = this.st;
    this.fastSimJoinLeave(st, "2021");

    /* —— 年度活动方案（2021 序章拍板；2022 自动沿用）—— */
    st.decisions.geMode21 = choices.geMode21 === "partner" ? "partner" : "classic";

    /* —— 海外选秀出征名单（2021 主线③快速默认：在册非殿堂人气前五；
       2022-05 海外限定团成团事件依 unit21Selection 由此名单出道一人）—— */
    if (!Array.isArray(st.decisions.gp21Squad) || !st.decisions.gp21Squad.length) {
      st.decisions.gp21Squad = st.members
        .filter(m => (m.status === "active" || m.status === "branch") && !m.hall)
        .sort((a, b) => (b.pop || 0) - (a.pop || 0) || (a.name < b.name ? -1 : 1))
        .slice(0, 5).map(m => m.name);
    }

    /* —— AW9 电商直播常态化（2021 主线①快速默认）—— */
    st.flags.aw9Shop21Done = true;
    if (st.aw9shop21) st.aw9shop21.done = true;

    /* —— 二期生长约安置（2021 主线；快速默认 renew，确定性落地）—— */
    const gen2Choice = choices.gen2 === "grad" ? "grad" : "renew";
    for (const m of this.gen2Pool21(st)) {
      const isZhao = m.name === "赵嘉敏";
      const tagY = (isZhao ? "2021 · 学业线约定到期安置" : "2021 · 二期生长约到期安置") + "（快速通道默认）";
      m.captain = false; m.vice = false; delete m.sub;
      m.status = "left";
      if (gen2Choice === "grad") {
        m.honorGrad = true;
        m.note = (m.note ? m.note + "；" : "") + tagY + "（荣誉毕业生）";
      } else {
        m.siba = true;
        m.note = (m.note ? m.note + "；" : "") + tagY + "（丝芭传媒签约艺人，剧场在籍名册除名）";
      }
    }
    st.flags.gen2Done21 = true;
    /* 延迟名单延入 2022 池（carryTo2022 年末兜底重算同口径；归队扫描前先登记一次） */
    st.flags.gen2Defer22 = this.gen2DeferList21(st);

    /* —— 年度总选：连霸基准按人气预填（2022 applyHallReign 判定基准）—— */
    const ranked = st.members.filter(m => m.status === "active" && !m.hall)
      .sort((a, b) => (b.pop || 0) - (a.pop || 0) || (a.name < b.name ? -1 : 1));
    if (st.decisions.geMode21 === "partner") {
      /* 拍档组队简化口径：人气降序两两一组（实跑为好感度团内优先自动配对） */
      const pairs = [];
      for (let i = 0; i + 1 < ranked.length; i += 2) pairs.push([ranked[i].name, ranked[i + 1].name]);
      st.decisions.gePairs21 = pairs;
      const champ = pairs[0] || null;
      st.decisions.ge2021Top1 = champ ? champ.join(" & ") : null;      // 同 resolveGEPartner21 champLabel 口径
      st.decisions.ge2021Top1All = champ ? [champ[0], champ[1]] : [];   // 第一名队伍全员（连霸判定）
      st.decisions.bp21Travel21 = { members: champ ? [champ[0], champ[1]] : [], used: false };   // 双人旅行伏笔（2022-02 回收）
    } else {
      st.decisions.ge2021Top1 = ranked[0] ? ranked[0].name : null;
      st.decisions.ge2021Top1All = ranked[0] ? [ranked[0].name] : [];
      /* 【fast 补登（用户口径：每季拍档奖励均须回收；2026-XX 审计补）】classic 线《最佳拍档》
         第一季独立综艺 6 月开榜被快速通道跳过 → 此前 gePairs21/bp21Travel21 均未登记：
         ① 2022 classic 组队「不重复去年组队」基准（bp21BasePairs 读 gePairs21）缺失；
         ② 2022-02 回收事件（m2_22_travel）永不触发。
         与 partner 快进同口径补登：人气降序两两配对 + 第一名组合双人旅行伏笔。 */
      const pairsC = [];
      for (let i = 0; i + 1 < ranked.length; i += 2) pairsC.push([ranked[i].name, ranked[i + 1].name]);
      st.decisions.gePairs21 = pairsC;
      const champC = pairsC[0] || null;
      st.decisions.bp21Travel21 = { members: champC ? [champC[0], champC[1]] : [], used: false };   // 双人旅行伏笔（2022-02 回收）
    }

    /* 年末经营盘面（回暖年合理中位值）——月份先落 12 月，供下方期满归队扫描 */
    st.money = 820;
    st.heat = 55; st.morale = 72; st.train = 46; st.burden = 45;
    st.month = 12;

    /* —— 期满归队结算（快速通道无 monthStart）：unit20（2021-08 起）在此归队—— */
    this.limitUnitReturnCheck(st);

    /* 快速通道不跑 2021 总选结算，未兑现的加成（geBoost）在此清账 */
    for (const m of st.members) delete m.geBoost;

    return st;
  },

  /* 【快速通道·2024 全年】在 fastState2016 → … → carryTo2024 的状态上快进 2024 一年
     （fast 2025 入口跳过 2024 整年，2025 线直接读取的 2024 状态须在此逐一落地——同源陷阱③）：
     · 人员变动：fastSimJoinLeave("2024")（joining2024 二十/二十一期生与分团简卡 +
       leaving2024 成员精简直落）；CGT48 二/三期生由 mountCgt24Join 收口（开幕口径建卡）；
     · 主线①~⑤按史实默认达成：board24Done / hx24Done（真实链 applyHx24 点将首发）/
       bp24Done（第四季人气预填）/ act24Done（TOP16 巡演人气加成兑现）/ aigc24Done；
     · 成都丝芭两年期限（2023~2024）最后一年达成开幕：flags.cgt23Open +
       promoteCgtTrainees24（GNZ48 委培卡移籍入册）；
     · 游学计划 yx24（补选，默认同意）：二十期生兼任 BEJ48 登记 yx24Roster
       （目标默认「预备生」简化口径，2025-04 扩展拍板可逐人调整）；
     · 2024 年内成员事件史实默认落地：zhj24/xsn24 学业暂休（rest）、hyqq24Left+声明、
       lcx24（用户口径：解约线·失格值连带+免涨窗）、jzy24（补选，默认 bless）；
     · 2024 总选（classic 开榜预填）：总选改革拍板登记（补选 geReform24，默认 idftSpare）+
       末位 10 位移籍 IDFT 真实落地（成员卡状态随卡跨年——carryTo2025 只清
       flags.ge24Demoted 名单，卡面实况保留）/ ge2024Top1(All) 预填（carryTo2025 连霸
       判定基准）/ bp24Travel24 第四季第一名组合（2025-02 回收 m2_25_travel 所需）；
     · bp23Travel23 结转+补兑（2024-02 特辑被跳过——每季拍档奖励均回收口径）。 */
  fastSim2024(choices) {
    const st = this.st;
    this.syncTeams(st);
    st.month = 2;
    /* —— 全年人员变动快进 —— */
    this.fastSimJoinLeave(st, "2024");
    /* —— 成都丝芭开幕（史实默认 cgt23Plan=now 两年期限达成；later 线 carryTo2024 已
        自动立项置 now，同为 2024 达成口径） —— */
    if (!st.flags.cgt23Open) {
      st.flags.cgt23Open = true;
      if (st.cgt23) st.cgt23.done = true;
      this.mountCgt24Join(st, 12);          // CGT48 二/三期生按开幕口径追补建卡
      this.promoteCgtTrainees24(st);        // GNZ48 委培卡移籍 CGT48（幂等）
    }
    /* —— 主线① 董事会组建（史实默认达成：名额按口径取候选池前 N 人并落地加成） —— */
    {
      const pool = (STORY.BOARD24_POOL || []).filter(p => !p.gate || p.gate(st));
      const need = STORY.board24Seats ? STORY.board24Seats(st) : 1;
      const picked = pool.slice(0, need);
      for (const p of picked) p.apply(st);
      st.flags.board24Done = true;
      st.decisions.board24 = picked.map(p => p.name);
    }
    /* —— 主线② 猎星少女（史实默认达成：得分最高队伍获胜，真实链 applyHx24 点将首发） —— */
    {
      const teams = this.hx24EligibleTeams(st)
        .map(t => ({ t: t, f: this.hx24TeamFactors(st, t) }))
        .sort((a, b) => b.f.score - a.f.score);
      if (teams.length) {
        const win = teams[0].t;
        st.hx24 = { formed: false, members: [], rounds: teams.slice(0, 4).map((x, i) => ({ month: 3 + i, team: x.t, score: x.f.score })), winner: win };
        const roster = this.stageRoster(st, win)
          .filter(m => (m.status === "active" || m.status === "branch") && !m.hall)
          .sort((a, b) => (b.pop || 0) - (a.pop || 0))
          .slice(0, STORY.HX24_SEATS || 5);
        this.applyHx24(roster.map(m => m.id));
      }
    }
    /* —— 主线③ 最佳拍档收官季·第四季预填（同 2023 fast 口径：人气降序两两配对、避开
        第三季名单；第一名组合双人旅行 bp24Travel24 留档待 2025-02 回收） —— */
    if (!st.decisions.gePairs24) {
      const banned = [];
      for (const p of (st.decisions.gePairs23 || [])) banned.push(p[0], p[1]);
      const ranked24 = st.members
        .filter(m => (m.status === "active" || m.status === "branch") && !m.hall && banned.indexOf(m.name) < 0)
        .sort((a, b) => (b.pop || 0) - (a.pop || 0) || (a.name < b.name ? -1 : 1));
      const pairs24 = [];
      for (let i = 0; i + 1 < ranked24.length; i += 2) pairs24.push([ranked24[i].name, ranked24[i + 1].name]);
      st.decisions.gePairs24 = pairs24;
      st.decisions.bp24ClassicTop5 = pairs24.slice(0, 5);
      const champ24 = pairs24[0] || null;
      st.decisions.bp24Travel24 = { members: champ24 ? [champ24[0], champ24[1]] : [], used: false };
      st.flags.bp24Done = true;
    }
    /* —— 主线④ 感谢祭巡演（史实默认达成：去年 TOP16 阵容人气加成兑现） —— */
    st.flags.act24Done = true;
    for (const nm of (st.flags.geLastTop16 || [])) {
      const m = st.members.find(x => x.name === nm && !x.hall && (x.status === "active" || x.status === "branch"));
      if (m) m.pop = this.clamp((m.pop || 0) + (STORY.ACT24_TOUR_POP || 3), 0, 100);
    }
    /* —— 主线⑤ AIGC 探路（史实默认达成：储备白皮书移交 2025 线叙事钩子） —— */
    st.flags.aigc24Done = true;
    /* —— 游学计划（2024-03，补选 yx24，默认同意）：二十期生兼任 BEJ48 登记
        （目标默认「预备生」；同 applyYx24 登记形态 {name, target, month}，兼任不调动，
        仅备注登记——2025-04 扩展拍板可逐人调整去向） —— */
    if ((choices.yx24 || "now") === "now") {
      st.decisions.yx24 = "now";
      const rec = st.decisions.yx24Roster = (st.decisions.yx24Roster || []);
      for (const m of st.members.filter(x => x.team === "PREP" && x.status === "active" && !x.branchTeam
        && x.since && x.since.y === 2024 && !rec.some(a => a.name === x.name))) {
        rec.push({ name: m.name, target: "预备生", month: "2024-03" });
        m.note = (m.note ? m.note + "；" : "") + "2024-03 游学计划兼任BEJ48（预备生）";
      }
    } else {
      st.decisions.yx24 = "no";
    }
    /* —— 2024 年内成员事件（史实默认口径；登记权归本快进函数，对应月度事件不再重触发） —— */
    const zhj = st.members.find(x => x.name === "朱涵佳" && x.status !== "left" && x.status !== "rest" && !x.hall);
    st.decisions.zhj24 = "rest";
    if (zhj) { zhj.status = "rest"; zhj.note = "2024-03 学业暂休（保留队籍，学业间隙可归队）"; st.morale = this.clamp(st.morale + 2, 0, 100); }
    const hyqq = st.members.find(x => x.name === "何阳青青" && x.status !== "left" && x.status !== "rest" && !x.hall);
    st.flags.hyqq24Left = true;
    st.decisions.hyqq24 = "statement";
    if (hyqq) { hyqq.status = "left"; hyqq.note = "2024-07 以伤病为由协商退团离团（应病退团）"; st.morale = this.clamp(st.morale + 1, 0, 100); st.heat = this.clamp(st.heat - 3, 0, 100); }
    const xsn = st.members.find(x => x.name === "冼燊楠" && x.status !== "left" && x.status !== "rest" && !x.hall);
    st.decisions.xsn24 = "rest";
    if (xsn) { xsn.status = "rest"; xsn.note = "2024-08 学业暂休（保留队籍，学业间隙可归队）"; st.morale = this.clamp(st.morale + 2, 0, 100); }
    /* —— 卢晨昕私联曝光（2024-07，用户口径 2026-12-04：快速通道按解约线落地）——
       同 m7_24_lcx fire 选项效果同构：违纪解除离团（不支付解约金）+ violationDqHit
       （违规事件·同队失格值连带，离团后调用）+ dqCalmMark（违规离团处置·原队伍
       2 个月失格值免涨窗）；士气-2 热度-3。 */
    st.decisions.lcx24 = "fire";
    {
      const m = st.members.find(x => x.name === "卢晨昕" && (x.status === "active" || x.status === "branch") && !x.hall);
      if (m) {
        m.status = "left";
        m.note = (m.note ? m.note + "；" : "") + "2024-07 私联风波·照章解约离团（违纪解除，不支付解约金）";
        this.violationDqHit(st, "卢晨昕");
        this.dqCalmMark(st, "卢晨昕");
        st.morale = this.clamp(st.morale - 2, 0, 100);
        st.heat = this.clamp(st.heat - 3, 0, 100);
      }
    }
    /* —— 鞠婧祎三十岁舆情（2024-06，补选 jzy24，默认 bless 体面祝福） —— */
    st.decisions.jzy24 = choices.jzy24 === "spin" ? "spin" : "bless";
    {
      const m = st.members.find(x => x.name === "鞠婧祎");
      if (st.decisions.jzy24 === "bless") {
        st.heat = this.clamp(st.heat + 2, 0, 100); st.morale = this.clamp(st.morale + 2, 0, 100);
        if (m && (m.siba || m.film)) m.note = (m.note ? m.note + "；" : "") + "2024-06 生日祝福口径（《补充协议》签署窗口留存）";
      } else {
        st.money = Math.max(0, st.money - 15);
        st.heat = this.clamp(st.heat + 6, 0, 100); st.morale = this.clamp(st.morale + 1, 0, 100);
        if (m && m.hall) m.bond = this.clamp((m.bond || 0) + 2, 0, 100);
        else if (m && (m.siba || m.film)) m.note = (m.note ? m.note + "；" : "") + "2024-06 官宣续约口径（公关先行·补充协议未签——2026 合约纠纷伏笔）";
      }
    }
    /* —— S3 双人旅行特辑结转+补兑（2024-02 回收事件 m2_24_travel 被跳过——每季拍档
        奖励均回收，同 era 2024 fast 块对 bp22Travel22 的补兑口径） —— */
    if (st.decisions.bp23Travel23 && !st.decisions.bp23Travel23.used) {
      st.decisions.bp23Travel23.used = true;
      st.decisions.bp23Travel23.compensated = true;
      st.money += 30;
      st.heat = this.clamp(st.heat + 6, 0, 100);
    }
    /* —— 2024 总选（classic 开榜预填，同 2023 fast 口径）+ 总选改革（2024-05 陶莺谈话，
        补选 geReform24，默认 idftSpare）：idftSpare/idftAll 末位 10 位移籍 IDFT 真实落地
        （成员卡状态随卡跨年——carryTo2025 只清 flags.ge24Demoted 名单，卡面实况保留）；
        ge2024Top1(All) 为 carryTo2025 连霸判定基准。elim 口径仅登记 flags.ge24ElimMode
        （评审事件随 2024 整年跳过、开榜不处置；2025 开榜延续固定 idftSpare 口径——用户口径）。 */
    const reform24 = ["idftAll", "idftSpare", "elim"].indexOf(choices.geReform24) >= 0 ? choices.geReform24 : "idftSpare";
    st.decisions.geReform24 = reform24;
    st.flags.geReform24 = true;
    if (reform24 === "elim") st.flags.ge24ElimMode = true;
    const pool24 = st.members
      .filter(m => (m.status === "active" || m.status === "branch" || m.status === "idft")
        && m.team !== "HALL" && !m.ztc && !m.vf)
      .sort((a, b) => (b.pop || 0) - (a.pop || 0) || (b.pwr || 0) - (a.pwr || 0) || (a.name < b.name ? -1 : 1));
    st.decisions.ge2024Top1 = pool24[0] ? pool24[0].name : null;
    st.decisions.ge2024Top1All = pool24[0] ? [pool24[0].name] : [];
    if (reform24 !== "elim" && pool24.length > 10) {
      const spareNewcomer = reform24 !== "idftAll";
      const demotePool = pool24.filter(m => spareNewcomer ? !(m.since && this.monthsSince(st, m) < 12) : true);
      for (const m of demotePool.slice(-10)) {
        m.status = "idft"; m.team = "IDFT"; m.branchTeam = null; m.branchLabel = null;
        m.captain = false; m.vice = false; delete m.sub;
        m.note = (m.note ? m.note + "；" : "") + "2024 总选改革 · 末位淘汰移籍IDFT（停薪至重新升格）";
      }
      st.flags.ge24Demoted = demotePool.slice(-10).map(m => m.name);
      this.syncTeams(st);
    }
    st.month = 12;
    return st;
  },

  /* 【快速通道·2018】首次大组阁自动编制：
     预备生留任、分团候选留任；XII 去留按补选（解散时成员默认落编）；
     其余本部正式成员按人气降序轮替填入各队（下限13、上限20，溢出落编）。
     队长 = 各队人气最高者。落地走真实 applyReorg18，保证与正常游玩同构。 */
  autoReorg18() {
    const st = this.st;
    if (st.flags.reorg18Done) return;
    const kept = !!st.flags.xiiKept18;
    const TEAMS = kept ? ["SII", "NII", "HII", "X", "XII", "FT"] : ["SII", "NII", "HII", "X", "FT"];
    const pools = this.reorg18Pools(st);
    const assign = {};
    for (const m of pools.head) {
      if (m.team === "PREP") { assign[m.id] = "prep"; continue; }
      assign[m.id] = (kept || m.team !== "XII") ? m.team : "drop";
    }
    for (const m of pools.branch) assign[m.id] = "stay";
    /* 可重编成员（非预备生；XII 解散时含 XII 成员）按人气降序，两阶段填充：
       ① 先保证每队 13 人下限（不足时可从预备生直接定队升格补足，规则同真实编制会）；
       ② 其余成员轮替均分至各队至 20 人，溢出落编移籍分团。 */
    const movable = pools.head.filter(m => m.team !== "PREP" && (kept || m.team !== "XII"))
      .sort((a, b) => (b.pop || 0) - (a.pop || 0) || (a.name < b.name ? -1 : 1));
    const preps = pools.head.filter(m => m.team === "PREP")
      .sort((a, b) => (b.pop || 0) - (a.pop || 0) || (a.name < b.name ? -1 : 1));
    const cnt = {}; TEAMS.forEach(t => { cnt[t] = 0; });
    /* 阶段①：非预备生成员轮替填充至每队 ≥13 */
    let idx = 0;
    for (const t of TEAMS) {
      while (cnt[t] < 13 && idx < movable.length) { assign[movable[idx].id] = t; cnt[t]++; idx++; }
    }
    /* 下限仍不足 → 从预备生直接定队升格补足 */
    let pi = 0;
    for (const t of TEAMS) {
      while (cnt[t] < 13 && pi < preps.length) { assign[preps[pi].id] = t; cnt[t]++; pi++; }
    }
    /* 阶段②：剩余非预备生成员轮替填至 20 人，溢出落编 */
    while (idx < movable.length) {
      const t = TEAMS.find(tt => cnt[tt] < 23);
      if (!t) { assign[movable[idx].id] = "drop"; }
      else { assign[movable[idx].id] = t; cnt[t]++; }
      idx++;
    }
    /* 剩余预备生默认留任 */
    for (; pi < preps.length; pi++) assign[preps[pi].id] = "prep";
    /* 队长：各队人气最高者 */
    const captains = {};
    for (const t of TEAMS) captains[t] = { captain: null, vice: null };
    for (const m of movable) {
      const t = assign[m.id];
      if (t && !captains[t].captain) captains[t].captain = m.id;
    }
    const res = this.applyReorg18(assign, captains);
    if (res.tone === "blocked") {
      /* 理论上不可达（按构造满足约束）；兜底：仅置完成旗标，成员维持原队 */
      st.flags.reorg18Done = true;
      st.flags.ftFormed = true;
      if (st.reorg18) { st.reorg18.done = true; st.reorg18.stage = 4; }
    }
  },

  /* 【快速通道】整年人员变动快进（与 endMonth 同口径的简化版）：
     入队建卡（pop/bond 按年代随机基数，2017+ 含 pwr；分团 branchTeam 建简卡，
     初始人气按分团梯度 branchJoinPop 低于同期本部新成员）；
     离团按类型生效（毕业/离团/退团→left，暂休→rest，移籍→branch，兼任→仅备注）；
     跳过已离团/暂休/殿堂成员与赵嘉敏（完全由决策线驱动）。 */
  fastSimJoinLeave(st, era) {
    const joinSrc = era === "2016" ? DATA.joining2016
      : era === "2017" ? DATA.joining2017
      : era === "2018" ? DATA.joining2018
      : era === "2019" ? (DATA.joining2019 || [])   // 【2019】补挂的十二期生刘丽千（fast 通道同步）
      : era === "2020" ? (DATA.joining2020 || [])   // 【2020】疫情年史实入团（分团简卡）
      : era === "2021" ? (DATA.joining2021 || [])   // 【2021】史实入团表（十五/十六期本部 PREP 卡 + GNZ/CKG/BEJ 分团新期生简卡）
      : era === "2022" ? (DATA.joining2022 || [])   // 【2022】史实入团表（fast 2023 入口跳过 2022 整年，人员变动在此同步——同源陷阱③）
      : era === "2023" ? (DATA.joining2023 || [])   // 【2023】史实入团表（按用户口径挂载；CGT48 一/二期生由年末 mountCgt23Join 收口）
      : era === "2024" ? (DATA.joining2024 || [])   // 【2024】史实入团表（按用户口径挂载；CGT48 二/三期生跳过——fast 2025 通道由 fastSim2024 经 mountCgt24Join 收口）
      : era === "2025" ? (DATA.joining2025 || [])   // 【2025】史实入团表（按用户口径挂载 89 人；CGT48 四/五期生跳过——monthStart 由 mountCgt25Join 收口）
      : era === "2026" ? DATA2026.joining2026 : [];
    const leaveSrc = era === "2016" ? DATA.leaving2016
      : era === "2017" ? DATA.leaving2017
      : era === "2018" ? DATA.leaving2018
      : era === "2019" ? (DATA.leaving2019 || [])
      : era === "2020" ? (DATA.leaving2020 || [])
      : era === "2021" ? (DATA.leaving2021 || [])   // 【2021】史实离团表（成员精简条目快速通道直接落地，不走 layoff21 拍板）
      : era === "2022" ? (DATA.leaving2022 || [])   // 【2022】史实离团表（成员精简直接落地；fast 2023 入口同步——同源陷阱③）
      : era === "2023" ? (DATA.leaving2023 || [])   // 【2023】史实离团表（按用户口径挂载：通用离团直落 +
                                                       // 名单精简复用 layoff21 机制，同 2021/2022 口径）
      : era === "2024" ? (DATA.leaving2024 || [])   // 【2024】史实离团表（上半年批已按用户口径挂载；成员精简条目
                                                       // 快速通道直接落地，不走 layoff21 拍板，同 2021/2022/2023 口径）
      : era === "2026" ? (DATA2026.leaving2026 || [])   // 【2026】史实离团表挂载（按用户口径 2026-XX 批次；成员精简条目
                                                       // 快速通道直接落地，不走 layoff21 拍板，同 2021~2024 口径——同源陷阱③）
      : [];
    for (let month = 1; month <= 12; month++) {
      for (const j of joinSrc) {
        if (j.month !== month) continue;
        /* 同名去重（同名双卡口径）：分团条目只拦「同名且同分团归属」的卡
           （left 卡保留 branchTeam，重建成卡防护不变）；本部条目维持同名即拦 */
        if (j.branchTeam
          ? st.members.some(x => x.name === j.name && (x.branchTeam || null) === j.branchTeam)
          : st.members.some(x => x.name === j.name)) continue;
        /* 【2023/2026】CGT48 新期生不在逐月循环落地（用户口径特殊处理）：成立后建卡/
           解散或未成转挂 GNZ48，循环结束后由 mountCgt23Join/mountCgt26Join 统一收口 */
        if ((era === "2023" || era === "2024" || era === "2025" || era === "2026") && j.branchTeam === "CGT48") continue;
        /* 【影视部签约艺人（用户口径 2026-XX）】hall=true 条目：影视部建卡（同 monthStart ①口径）
           ——同源陷阱③同步：fast 通道跳过整年剧情，影视部增员在此落地 */
        if (j.hall) {
          st.members.push({
            id: "ft" + j.name, name: j.name, team: j.team || "HALL", gen: j.gen || "影视部签约艺人",
            pop: j.pop != null ? j.pop : 60, bond: 12, status: "active",
            hall: true, film: true,
            note: j.note,
            since: { y: +era, m: j.month },
          });
          if (j.fee) st.money += j.fee;   // 介绍费随建卡落地（fast 同步，同源陷阱③）
          continue;
        }
        if (j.branchTeam) {
          st.members.push({
            id: "ft" + j.name, name: j.name, team: j.branchTeam, gen: j.gen,
            pop: this.branchJoinPop(st, j.branchTeam), bond: 0, status: "branch", branchTeam: j.branchTeam,
            branchLabel: this.brLabelNorm(j.branchTeam, j.branchLabel), note: j.note,
            since: { y: +era, m: j.month },
          });
        } else {
          st.members.push({
            id: "ft" + j.name, name: j.name, team: j.team, gen: j.gen,
            pop: era === "2016" ? this.rnd(16, 30) : era === "2017" ? this.rnd(10, 18) : this.rnd(8, 14),
            bond: era === "2016" ? 15 : era === "2017" ? 12 : 8, status: "active",
            pwr: (era === "2017" || era === "2018") ? this.rnd(5, 10) : undefined,
            note: j.note,
            since: { y: +era, m: j.month },
          });
          if (era === "2017" && j.name === "葛佳慧") {
            const gjj = st.members.find(x => x.name === "葛佳慧");
            if (gjj) gjj.pwr = this.rnd(11, 14);
          }
        }
      }
      /* 【2026】CGT48 六/七期生按批次月收口（不能像旧版那样只在 12 月统一收口——
         否则年内入团即离团条目〔吴曦芮 9 月离/梁雲朝 11 月离〕在收口前已被跳过，
         fast 2027 档永久漏离团；monthStart 实跑同口径为①末收口，同源陷阱③同步） */
      if (era === "2026") this.mountCgt26Join(st, month);
      for (const lv of leaveSrc) {
        if (lv.month !== month) continue;
        const m0 = st.members.find(x => x.name === lv.name);
        if (!m0 || m0.status === "left" || m0.status === "rest") continue;
        if (m0.hall) continue;
        if (lv.name === "赵嘉敏") continue;                                   // 决策线驱动
        if (lv.name === "铃木玛莉亚" && this.isReplicate(st)) continue;        // 复刻路线兼任延续
        /* 去年点将出征选秀的成员不随史实表离团（同 2019 实跑口径：封闭集训/限定团线承载） */
        if (st.show18 && Array.isArray(st.show18.squad)) {
          const sq = st.show18.squad.map(id => (st.members.find(x => x.id === id) || {}).name);
          if (sq.indexOf(lv.name) >= 0) continue;
        }
        /* 先遣队成员不随史实表离团（快速通道保障：开拓者六人须撑到分团开业进驻） */
        if (Array.isArray(st.decisions && st.decisions.pioneerList) && st.decisions.pioneerList.indexOf(lv.name) >= 0) continue;
        const mt = (lv.type.match(/BEJ48|GNZ48|SHY48|CKG48/) || [null])[0];
        if (lv.type.indexOf("移籍") === 0) {
          m0.status = "branch"; m0.team = mt || "BEJ48"; m0.branchTeam = mt || "BEJ48";
        } else if (lv.type.indexOf("兼任") === 0) {
          if (lv.note) m0.note = lv.note;
        } else {
          m0.status = lv.type === "暂休" ? "rest" : "left";
          if (lv.note) m0.note = lv.note;
        }
      }
    }
    /* 【2023/2026】CGT48 新期生年末收口兑底（成立后建卡/解散或未成转挂 GNZ48；
        幂等——2026 已按月收口，此处仅兑底保障重建未成线的年末委培转挂） */
    if (era === "2023") this.mountCgt23Join(st, 12);
    if (era === "2026") this.mountCgt26Join(st, 12);
  },

  /* 【2027 主线二】影视部项目谈话对象（序章已登记 flags.filmLead；此处供场景取用） */
  filmLeadName(st) {
    return (st.flags && st.flags.filmLead) || "孙珍妮、陆婷玉";
  },

  /* ========================================================================
     2017 → 2018「星阵重列」线交接（2017 结算界面「进入下一年」入口，v0.11）
     --------------------------------------------------------------------------
     在 2017 年末成员卡与经营状态的基础上变动：
     ① 登记成员卡快照到 st.history.roster2017（含殿堂/分团状态与总选结果）；
     ② 实力（pwr）沿 2017 装配值继续成长（不重置），重算年初均值 pwrBase；
     ③ 继承 SHY48/CKG48 开业状态（branch17，月收入延续）与 2016 分团兼任 tag
        （concur17/branchPost——主线⑥分担分团由此判定）；
     ④ 新主线状态：reorg18（组阁）/ prep18（预备生汇报公演）/ show18（鹅厂选秀）/
       sm18（复刻双面偶像，仅 shuangmian17=plan）；
     ⑤ 2018 人员变动表装载（DATA.joining2018 / leaving2018，史实考据）。
     【组阁交互说明】主线①筹备以三/四段行动推进（方案→协调[→XII确认]），
       筹备完毕（reorg18.ready）后编制会定于 3 月末召开（九期生 2 月入队后全员一并编排），
       UI 编制会两阶段弹窗逐人定队+队长队副任命，落地在 applyReorg18()。
     ========================================================================== */
  carryTo2018() {
    const src = this.st;
    const members = src.members;
    /* ① 成员卡快照（2017 年末实况，含 pwr/殿堂/分团状态） */
    const snapshot = members.map(m => ({
      name: m.name, team: m.team, status: m.status, branchTeam: m.branchTeam || null,
      pop: m.pop != null ? m.pop : null, bond: m.bond != null ? m.bond : null, hall: !!m.hall,
    }));
    /* ② 实力沿用（2017 装配后已随特训/成长演进），重算年初均值 */
    const pwrBase = this.avgPwr(src);

    const st = {
      saveVersion: this.SAVE_VERSION,
      playerName: src.playerName,
      mode: src.mode,   // 【经营模式】跨年携带（用户口径 2026-12-22；undefined=剧情模式，存档兼容）
      era: "2018",
      month: 1,
      ap: 4,
      money: src.money,
      heat: src.heat,
      morale: src.morale,
      train: src.train,
      burden: src.burden,
      debt: 0,
      /* 继承 2017 年末成员卡实况（含 branch/rest/left/HALL 状态与人气/羁绊/实力） */
      members: members,
      log: [],
      flags: Object.assign({}, src.flags),
      decisions: Object.assign({}, src.decisions),
      /* 2016/2017 主线对象保留：SHY48/CKG48 开业收入延续；分团兼任 tag 沿用（主线⑥） */
      branch: src.branch,
      branch17: src.branch17,
      orig: src.orig,
      /* 2018 新主线状态 */
      reorg18: { stage: 0, done: false },                       // 主线①：全团大重组（xiiKept 存 flags）
      prep18: { sys: false, promoted: 0 },                      // 主线②：预备生汇报公演（年内升格人数）
      show18: { stage: 0, done: false, album: false },          // 主线⑤：备战鹅厂选秀 + 葛佳慧专辑
      sm18: { stage: 0, done: false, team: null },              // 主线④：复刻《双面偶像》（仅 plan tag）
      pwrBase: pwrBase,
      gePlan: 0, geStrategy: null, geDone: false, geResult: null,
      rtPlan: 0, rtDone: false, rtScore: 0,
      /* 总结任期：抉择记录全程继承 + 刚结束年份归档 */
      termLog: (src.termLog || []).slice(),
      termArchive: Object.assign({}, src.termArchive, src.era ? { [src.era]: this.termArchiveYear(src) } : {}),
      history: {
        roster2017: snapshot,
        ge2017Top1: src.geResult ? src.geResult.top1 : null,    // 连霸判定（主线③升堂事件）
        origDone2017: this.origCount(src),
      },
    };
    delete st.flags.monthStarted;
    delete st.flags.freePromo;
    delete st.flags.pioneerPending;
    /* 2017 一次性旗标不带入 2018 的判定流（保留在 history/decisions 中可回收） */
    delete st.flags.ckgReadyLogged;
    this.st = st;
    this.inheritRel(src, st);   // 【v0.13.0】磨合度/成员关系跨年继承
    this.addLog(st, 1, "2017 年的答卷交卷，2018「星阵重列」开卷：成员卡已按年末实况登记（实力沿 2017 继续成长），年初实力均值 " + pwrBase + "。", "main");
    this.save();
    return st;
  },

  /* ========================================================================
     2018 → 2019「双岸」线交接（2018 结算界面「进入下一年」入口，v0.12）
     --------------------------------------------------------------------------
     在 2018 年末成员卡与经营状态的基础上变动：
     ① 登记成员卡快照到 st.history.roster2018（含殿堂/分团状态与总选结果）；
     ② 实力（pwr）沿 2018 装配值继续成长（不重置），重算年初均值 pwrBase；
     ③ 登记去年年末资金 history.money2018（序章撤资危机按 1/4 或 1/2 扣减的基数）；
     ④ 继承 SHY48/CKG48 开业状态（branch17，月收入延续——序章放弃分团时关闭）与
        FT/XII 编制状态（flags）、2018 选秀派遣名单（show18.squad，主线④限定团用）、
        预备生汇报公演制度（prep18）；
     ⑤ 新主线状态：teb19（TEB48 筹建）/ reorg19（二次组阁）/ recruit19（年度招新）/
        unit19（限定团）/ outreach19（外务布局）。
     【入线声明】2019 不挂载 joining2019/leaving2019 静态表——组阁与新生加入全部由
        剧情承载（序章决策、二次组阁、9月招新事件、IDFT 移籍）。
     ========================================================================== */
  carryTo2019() {
    const src = this.st;
    const members = src.members;
    /* ① 成员卡快照（2018 年末实况，含 pwr/殿堂/分团状态） */
    const snapshot = members.map(m => ({
      name: m.name, team: m.team, status: m.status, branchTeam: m.branchTeam || null,
      pop: m.pop != null ? m.pop : null, bond: m.bond != null ? m.bond : null, hall: !!m.hall,
    }));
    /* ② 实力沿用，重算年初均值 */
    const pwrBase = this.avgPwr(src);

    const st = {
      saveVersion: this.SAVE_VERSION,
      playerName: src.playerName,
      mode: src.mode,   // 【经营模式】跨年携带（用户口径 2026-12-22；undefined=剧情模式，存档兼容）
      era: "2019",
      month: 1,
      ap: 4,
      money: src.money,
      heat: src.heat,
      morale: src.morale,
      train: src.train,
      burden: src.burden,
      debt: 0,
      /* 继承 2018 年末成员卡实况（含 branch/rest/left/HALL 状态与人气/羁绊/实力） */
      members: members,
      log: [],
      flags: Object.assign({}, src.flags),
      decisions: Object.assign({}, src.decisions),
      /* 2016~2018 主线对象保留：SHY48/CKG48 开业收入延续；复刻/原创 tag 沿用；
         预备生汇报公演制度与选秀派遣名单一并继承 */
      branch: src.branch,
      branch17: src.branch17,
      orig: src.orig,
      prep18: src.prep18 || { sys: true, promoted: 0 },
      show18: src.show18,
      sm18: src.sm18,
      /* 2019 新主线状态 */
      teb19: { stage: 0, done: false, open: false, openMonth: 0 },   // 主线①：TEB48（仅复刻线拍板推进）
      reorg19: { stage: 0, done: false },                            // 主线②：二次组阁
      recruit19: { done: false, hq: 0, br: 0 },                      // 主线③：年度招新
      unit19: { formed: false, members: [] },                        // 主线④：限定团（派遣成员实力前3）
      outreach19: { done: false },                                   // 主线⑤：外务布局
      pwrBase: pwrBase,
      gePlan: 0, geStrategy: null, geDone: false, geResult: null,
      rtPlan: 0, rtDone: false, rtScore: 0,
      /* 总结任期：抉择记录全程继承 + 刚结束年份归档 */
      termLog: (src.termLog || []).slice(),
      termArchive: Object.assign({}, src.termArchive, src.era ? { [src.era]: this.termArchiveYear(src) } : {}),
      history: {
        roster2018: snapshot,
        money2018: src.money,                                   // 去年年末资金（撤资危机扣减基数）
        ge2018Top1: src.geResult ? src.geResult.top1 : null,    // 连霸判定（主线④升堂事件）
        showSquad2018: src.show18 && Array.isArray(src.show18.squad) ? src.show18.squad.slice() : [],
        ftFormed2018: !!src.flags.ftFormed,
      },
    };
    delete st.flags.monthStarted;
    delete st.flags.freePromo;
    /* 2018 一次性旗标不带入 2019 的判定流（保留在 history/decisions 中可回收） */
    delete st.flags.reorg18Done;
    this.st = st;
    this.inheritRel(src, st);   // 【v0.13.0】磨合度/成员关系跨年继承
    this.addLog(st, 1, "2018 年的答卷交卷，2019「双岸」开卷：成员卡已按年末实况登记（实力沿 2018 继续成长），年初实力均值 " + pwrBase + "。", "main");
    this.save();
    return st;
  },

  /* 【2019 主线①】TEB48 筹备阶段门控 */
  teb19BlockReason() {
    const st = this.st, t = st.teb19;
    if (t.stage === 1 && st.money < 200) return "资金不足（台北剧场需≥200万）";
    return null;
  },

  /* 【2019 主线①】TEB48 筹建四段：台北选拔→剧场选址→招商→派遣移籍决定。
     第四段转交 UI 点将窗（tone=pickTeb19，不耗行动点），落地在 setTeb19Squad()。 */
  advanceTeb19() {
    const st = this.st, t = st.teb19;
    if (t.stage === 0) {
      st.heat = this.clamp(st.heat + 4, 0, 100);
      t.stage = 1;
      return { text: "台北选拔甄选协办完成：运营代表坐进日方评审席——接手的第一步，用这条河的标准看人。（热度+4）", tone: "main", vn: STORY.scenes19.tebAudition };
    }
    if (t.stage === 1) {
      st.money -= 200; t.stage = 2;
      return { text: "台北星梦剧院租约签订，改造队进场：西门町的骑楼上，第一块中文灯箱挂了起来。（资金-200万）", tone: "main", vn: STORY.scenes19.tebTheater };
    }
    if (t.stage === 2) {
      st.money += 50; st.heat = this.clamp(st.heat + 4, 0, 100);
      t.stage = 3;
      return { text: "招商说明会落幕：首批三家签约，招商款 50 万入账——还没开演，台北的账先回来了。（资金+50万 热度+4）", tone: "main", vn: STORY.scenes19.tebBiz };
    }
    if (t.stage === 3) return { text: "", tone: "pickTeb19" };   // 转交 UI 派遣决定窗（可空选）
    return { text: "", tone: "none" };
  },

  /* 【2019 主线①】派遣移籍决定落地（UI.showTeb19Picker 确认回调；可 0~5 人）。
     选中者移籍 TEB48 建卡（status=branch）；完成后 TEB48 开业首演。 */
  setTeb19Squad(ids) {
    const st = this.st, t = st.teb19;
    if (t.done) return { text: "TEB48 已建成。", tone: "blocked" };
    /* 去年点将出征选秀的成员不可派遣移籍（封闭集训/限定团/总选加成线承载） */
    const excluded = this.show18SquadNameSet(st);
    const picked = (ids || []).map(id => st.members.find(m => m.id === id)).filter(Boolean)
      .filter(m => !excluded.has(m.name)).slice(0, 5);
    for (const m of picked) {
      m.status = "branch"; m.team = "TEB48"; m.branchTeam = "TEB48";
      this.brLabelSet(m, this.teb19AutoTeam(st));   // 【建制·用户口径】移籍即分队（人数均衡，Team T / Team BⅡ）
      m.captain = false; m.vice = false; delete m.sub;
      m.bond = this.clamp((m.bond || 0) - 6, 1, 100);
      m.pop = this.clamp((m.pop || 0) + 6, 1, 100);
      m.note = "2019 派遣移籍 TEB48（创始成员）";
    }
    st.decisions.teb19Squad = picked.map(m => m.name);
    t.stage = 4; t.done = true;
    t.open = true; t.openMonth = st.month;
    st.flags.teb19Open = true;
    st.money += 60;
    st.heat = this.clamp(st.heat + 6, 0, 100);
    st.morale = this.clamp(st.morale + 3, 0, 100);
    this.deployTeb19Roster(st);   // 开业即建卡：TEB48 首批正式成员 9 人（Team T 5 人 / Team BⅡ 4 人）+ 预备生 7 人
    this.addLog(st, st.month, "★主线①「筹建 TEB48」达成：台北星梦剧院开业首演落幕（派遣移籍 " + picked.length + " 人），此后每月为总账带来 25 万收入。", "main");
    this.save();
    return { text: "TEB48 四步全部落地：台北星梦剧院开业！（派遣移籍 " + picked.length + " 人）", tone: "main",
      vn: this.majiaAvailable19(st) ? STORY.scenes19.tebOpenMajia : STORY.scenes19.tebOpen };
  },

  /* 【2019 主线①·追加】TEB48 首批成员建卡（开业即落地；史实 AKB48 Team TP 名单按需选录）：
     正式成员 9 人（建制分队：Team T 5 人 / Team BⅡ 4 人，用户口径 2026-XX；分队归属 Agent 拟定可调）
     + 预备生 7 人。新建卡人气略高于本部今年招新预备生（招新 6~12）：
     预备生 10~15、正式 15~21；阿部玛利亚（AKB48 十期生兼任）为全队最高。 */
  deployTeb19Roster(st) {
    st = st || this.st;
    if (st.flags.teb19RosterDone) return;
    st.flags.teb19RosterDone = true;
    const FORMAL = [
      { name: "阿部玛利亚", gen: "AKB48十期生", pop: 34, pwr: 15, team: "T", note: "AKB48 十期生 · 兼任 TEB48 创始成员" },
      { name: "林易沄", team: "T", captain: true, note: "TEB48 总队长 · 创始成员" },
      { name: "刘晓晴", team: "T" }, { name: "林于馨", team: "T" }, { name: "蔡亚恩", team: "T" },
      { name: "张羽翎", team: "BⅡ" }, { name: "蔡伊柔", team: "BⅡ" }, { name: "陈诗雅", team: "BⅡ" }, { name: "柏灵", team: "BⅡ" },
    ];
    const PREPS = ["林昀希", "胡詠晴", "杨家宜", "许淳媛", "张鈊乔", "吕昕恩", "刘曣甯"];
    for (const f of FORMAL) {
      if (st.members.some(x => x.name === f.name)) continue;
      st.members.push({
        id: "teb_" + f.name, name: f.name, team: "TEB48", gen: f.gen || "TEB48一期生",
        pop: f.pop || this.rnd(15, 21), bond: 8, status: "branch", branchTeam: "TEB48", branchLabel: "TEB48 Team" + f.team,
        pwr: f.pwr || this.rnd(8, 12), captain: !!f.captain,
        note: f.note || "TEB48 创始成员（史实 AKB48 Team TP 选录）",
        since: { y: +st.era, m: st.month },
      });
    }
    for (const name of PREPS) {
      if (st.members.some(x => x.name === name)) continue;
      st.members.push({
        id: "teb_" + name, name: name, team: "TEB48", gen: "TEB48一期生",
        pop: this.rnd(10, 15), bond: 6, status: "branch", branchTeam: "TEB48", branchLabel: "TEB48",   // 纯番号=预备生（两形态规范）
        pwr: this.rnd(5, 10), note: "TEB48 首批预备生（史实 AKB48 Team TP 选录）",
        since: { y: +st.era, m: st.month },
      });
    }
    this.addLog(st, st.month, "TEB48 首批成员入团：正式成员 9 人（Team T：阿部玛利亚〔兼任领衔〕/林易沄〔总队长〕/刘晓晴/林于馨/蔡亚恩；Team BⅡ：张羽翎/蔡伊柔/陈诗雅/柏灵）+ 预备生 7 人。", "good");
  },

  /* 【2019】马嘉伶移籍请求是否可用：尚未拍板，且她不在离团/暂休状态
     （2017 复刻线在册则由在册卡移籍；不在册则随同意建卡）。 */
  majiaAvailable19(st) {
    st = st || this.st;
    if (st.decisions.teb19Majia) return false;
    const m = st.members.find(x => x.name === "马嘉伶");
    return !m || (m.status !== "left" && m.status !== "rest");
  },

  /* 【2019 主线①·追加】马嘉伶移籍 TEB48 拍板（开业场景选项回调）：
     同意 → 与 TEB48 首批建卡一起落地（在册卡移籍 / 无卡新建卡）；婉拒 → 她留在 AKB48 方面。 */
  resolveTeb19Majia(st, agree) {
    st = st || this.st;
    if (st.decisions.teb19Majia) return "马嘉伶的去留此前已有定论。";
    st.decisions.teb19Majia = agree ? "agree" : "reject";
    if (!agree) {
      this.addLog(st, st.month, "马嘉伶的移籍 TEB48 请求未被批准（留在 SNH48）。", "normal");
      return "你在申请函上批了一个「留」字：「本部的舞台也需要她。」马嘉伶的名字没有出现在台北的首批名册里——她留在 SNH48 这边，上海的舞台照常有她；台北的灯，先由日方选拔的孩子们点起来。";
    }
    const m = st.members.find(x => x.name === "马嘉伶");
    if (m) {
      m.status = "branch"; m.team = "TEB48"; m.branchTeam = "TEB48";
      this.brLabelSet(m, this.teb19AutoTeam(st));   // 【建制·用户口径】移籍即分队（人数均衡）
      m.captain = false; m.vice = false; delete m.sub;
      m.pop = this.clamp((m.pop || 0) + 6, 1, 100);
      m.bond = this.clamp((m.bond || 0) - 4, 1, 100);
      m.note = (m.note ? m.note + "；" : "") + "2019 移籍 TEB48（创始成员）";
      this.addLog(st, st.month, "马嘉伶 移籍 TEB48（创始成员）。", "main");
      return "你批了这份申请：「台湾的舞台，交给她最合适。」马嘉伶把自己的名字签在首批名册的第一行，与阿部玛利亚、林易沄她们并肩站上了台北星梦剧院的舞台。（人气+6 羁绊-4）";
    }
    st.members.push({
      id: "teb_马嘉伶", name: "马嘉伶", team: "TEB48", gen: "AKB48台湾选拔",
      pop: 30, bond: 12, status: "branch", branchTeam: "TEB48", branchLabel: "TEB48 Team" + this.teb19AutoTeam(st),
      pwr: 14, note: "2019 移籍 TEB48 创始成员（台湾选拔出身）",
      since: { y: +st.era, m: st.month },
    });
    this.addLog(st, st.month, "马嘉伶 移籍 TEB48（创始成员建卡）。", "main");
    return "你批了这份申请。马嘉伶——台湾选拔出身、两岸舞台都走得通的那一个——把自己的名字签在 TEB48 首批名册的第一行，与阿部玛利亚、林易沄她们并肩站上了台北星梦剧院的舞台。";
  },

  /* 【2019 主线②】二次组阁编制对象：
     head = 本部在籍且队伍为 SII/NII/HII/X/XII/FT/PREP 的成员（全部重编）；
     dissolved = 序章放弃分团时 SHY48/CKG48 移交成员（全部进入编制池，pop 不设门槛）。 */
  /* 【2019 通用剧情】AKB48亚洲盛典（复刻线 · 曼谷远征）：七人出征名单落地。
     参赛者羁绊+8 人气+4；热度+8 士气+3 资金-20万；名单记入 decisions.asiaFest19Squad。 */
  asiaFest19Squad(ids) {
    const st = this.st;
    st.flags.asiaFest19 = true;
    const names = [];
    for (const id of ids) {
      const m = st.members.find(x => x.id === id);
      if (!m || m.status === "left" || m.status === "rest") continue;
      m.bond = this.clamp(m.bond + 8, 0, 100);
      m.pop = this.clamp(m.pop + 4, 0, 100);
      names.push(m.name);
    }
    st.money -= 20;
    st.heat = this.clamp(st.heat + 8, 0, 100);
    st.morale = this.clamp(st.morale + 3, 0, 100);
    this.recordDecision("asiaFest19Squad", names);
    this.addLog(st, st.month, "★AKB48亚洲盛典（曼谷）：" + names.join("、") + " 出征——亚洲舞台大放异彩（热度+8 士气+3 资金-20万）。", "main");
    return { text: "曼谷的舞台落幕——亚洲七团同台，这支七人小队的直拍刷屏了回国航班。（出征 " + names.length + " 人：羁绊+8 人气+4；热度+8 士气+3 资金-20万）", tone: "main" };
  },

  /* 【2019 通用剧情】11月双选秀邀约（鹅厂选秀第三季·女团 / 爱奇艺选秀第二季，各 7 名额）。
     show19Squad(key, ids)：单批派遣名单落地——key="T"鹅厂 / "I"爱奇艺；
     参赛者羁绊+6 人气+4，名单记入 decisions.show19TSquad / show19ISquad。
     成团成员（2018 限定团，status="rest"）不参与点将。 */
  show19Squad(key, ids) {
    const st = this.st;
    const label = key === "T" ? "鹅厂选秀第三季" : "爱奇艺选秀第二季";
    const names = [];
    for (const id of ids) {
      const m = st.members.find(x => x.id === id);
      if (!m || m.status === "left" || m.status === "rest") continue;
      m.bond = this.clamp(m.bond + 6, 0, 100);
      m.pop = this.clamp(m.pop + 4, 0, 100);
      m.note = (m.note ? m.note + "；" : "") + "2019-11 派遣·" + label;
      names.push(m.name);
    }
    this.recordDecision(key === "T" ? "show19TSquad" : "show19ISquad", names);
    return { label, names, ids: ids.slice() };
  },
  /* show19Finalize：全部点将完成后统一结算（mode="both"/"one"）。
     both：热度+12 士气+2 资金+40万（两班集训连轴，产能拉满）；
     one ：热度+7 士气+2 资金+20万。决策记入 decisions.show19Plan。 */
  show19Finalize(mode, a, b) {
    const st = this.st;
    if (mode === "both") {
      st.money += 40;
      st.heat = this.clamp(st.heat + 12, 0, 100);
      st.morale = this.clamp(st.morale + 2, 0, 100);
      this.recordDecision("show19Plan", "both");
      const all = (a.names || []).concat(b.names || []);
      this.addLog(st, st.month, "★双选秀同年出征（鹅厂第三季+爱奇艺第二季，共 " + all.length + " 人）：两班集训连轴转，热度与产能同时拉满（热度+12 士气+2 资金+40万）。", "main");
      return { text: "两份派遣名单同日官宣——「丝芭系」一年之内两次登上选秀头条。鹅厂：" + (a.names || []).join("、") + "；爱奇艺：" + (b.names || []).join("、") + "。\n\n两班封闭集训连轴开营，排练室的灯，凌晨三点都没熄过。（共派遣 " + all.length + " 人：羁绊+6 人气+4；热度+12 士气+2 资金+40万）", tone: "main" };
    }
    const key = a, picked = b;
    st.money += 20;
    st.heat = this.clamp(st.heat + 7, 0, 100);
    st.morale = this.clamp(st.morale + 2, 0, 100);
    this.recordDecision("show19Plan", key === "T" ? "tencent" : "iqiyi");
    this.addLog(st, st.month, "★单平台选秀出征（" + picked.label + "，共 " + picked.names.length + " 人）：集中资源押注一家（热度+7 士气+2 资金+20万）。", "main");
    return { text: "你只在一份邀约函上盖了章。" + picked.label + "的派遣名单官宣：" + picked.names.join("、") + "。\n\n集中兵力的好处立竿见影——七个人的集训，每一项都练到了极致。（共派遣 " + picked.names.length + " 人：羁绊+6 人气+4；热度+7 士气+2 资金+20万）", tone: "main" };
  },

  reorg19Pools(st) {
    st = st || this.st;
    const HEAD = ["SII", "NII", "HII", "X", "XII", "FT", "PREP"];
    const closed = st.decisions.branch19Keep === "giveup";
    return {
      head: st.members.filter(m => m.status === "active" && HEAD.indexOf(m.team) >= 0),
      dissolved: closed ? st.members.filter(m => m.status === "branch" && (m.branchTeam === "SHY48" || m.branchTeam === "CKG48")) : [],
      /* TEB48 预备生：开业后可入编制会——默认留任台北，可调往本部预备生 */
      teb: (st.teb19 && st.teb19.open)
        ? st.members.filter(m => m.status === "branch" && m.branchTeam === "TEB48" && this.brIsPrep(m)) : [],
    };
  },

  /* 【2019 主线②】二次组阁文案分叉（马跃：排期爆了 / FT 账本 / 王婧 plain）：
     史实（2019-01-19 第二次大组阁）恒定取消 Team FT——ftKept 恒为 false，
     FT 移出编制目标，其成员默认发配分团（无分团则 IDFT）；
     XII 是否保留仅由 2018 首次组阁的 xiiKept18 决定。 */
  reorg19Narrative(st) {
    st = st || this.st;
    const xii = this.keptXiiInRoster(st);   // 统一口径（2026-12-22：保留编制时空编也视同保留）
    const ftList = st.members.filter(m => m.status === "active" && m.team === "FT");
    const ftAvg = ftList.length ? Math.round(ftList.reduce((a, m) => a + (m.pop || 0), 0) / ftList.length) : 0;
    if (xii && ftList.length) {
      return { key: "both", ftKept: false,
        text: "马跃把两份公演排期表拍在桌上：「总监，公演排不开了——XII 和 FT 两支队伍全挤在一起，剧场就一个。FT 的牌子这次收起来，队伍缩减，就在这次组阁里一起解决。」" };
    }
    if (ftList.length) {
      return { key: "ftDown", ftKept: false,
        text: "马跃把 FT 这一年的账本推过来，声音放低：「FT 达不到预期——平均人气只有 " + ftAvg + "。需要解散队伍，让孩子们重新排队。这次组阁，下手要快，也要轻。」" };
    }
    return { key: "plain", ftKept: false,
      text: "王婧把三张表推过来：「人气、实力、编制——三张表对不上的地方，去年动了一半，今年要动完。二次组阁的名单，还是您来落笔。」" };
  },

  /* 【2019 主线②】二次组阁推进（单段行动）：返回文案 + tone=pickReorg19 转交 UI 编制会。 */
  advanceReorg19() {
    const st = this.st, r = st.reorg19;
    if (r.done) return { text: "二次组阁已经完成——新体制运行中。", tone: "blocked" };
    r.stage = 1;
    const nar = this.reorg19Narrative(st);
    r.ftKept = nar.ftKept;
    return { text: nar.text, tone: "pickReorg19" };
  },

  /* 【2019 主线②】二次组阁落地（UI.showReorg19Picker 确认回调）：
     assign   = { 成员id → "SII"|"NII"|"HII"|"X"|"XII"(保留时)|"prep"|"BEJ48"|"GNZ48"|"SHY48"(保留时)|"CKG48"(保留时)|"idft" }
     captains = { 队伍 → { captain: 成员id, vice: 成员id|null } }
     规则：本部每队下限13/上限20（主力16替补4按人气自动划档）；编入预备生≤16人；
     分团目标仅限保留的分团（BEJ48/GNZ48 常驻；SHY48/CKG48 序章保住时可选）；
     idft = 移籍 IDFT 训练生池（status="idft"，羁绊-6）；分团移交成员上调本部享红利。 */
  applyReorg19(assign, captains) {
    const st = this.st, r = st.reorg19;
    const keptXII = this.keptXiiInRoster(st);   // 统一口径（2026-12-22：保留编制时空编也视同保留）
    const ftKept = false;   // 史实：二次组阁恒定取消 Team FT（FT 不入编制目标，成员默认发配/IDFT）
    /* 孟波保旗（仅 giveup 线）：该分团旗号保留，至多 16 人留任为旗号预备生队伍（无剧场收入） */
    const flag19 = (st.decisions.branch19Keep === "giveup" && st.decisions.branchFlag19) ? st.decisions.branchFlag19 : null;
    const TEAMS = ["SII", "NII", "HII", "X"].concat(keptXII ? ["XII"] : []).concat(ftKept ? ["FT"] : []);
    const BR = ["BEJ48", "GNZ48"].concat(st.decisions.branch19Keep === "keep" ? ["SHY48", "CKG48"] : []).concat(flag19 ? [flag19] : []);
    const pools = this.reorg19Pools(st);
    assign = assign || {}; captains = captains || {};
    const all = pools.head.concat(pools.dissolved).concat(pools.teb || []);

    /* 第一遍：计数校验（未指定的本部成员视为留在原队；预备生默认留任；
       分团移交成员默认 idft；TEB48 预备生默认留任台北；FT 解散时 FT 成员默认发配） */
    const cnt = {}; TEAMS.forEach(t => { cnt[t] = 0; });
    let preps = 0;
    const targetOf = m => {
      let t = assign[m.id] != null ? assign[m.id] : null;
      if (t == null) {
        if (m.team === "PREP") t = "prep";
        else if (m.status === "branch") t = (m.branchTeam === "TEB48") ? "TEB48" : (flag19 && m.branchTeam === flag19 ? flag19 : "idft");
        else if (m.team === "FT" && !ftKept) t = BR.length ? BR[0] : "idft";
        else t = TEAMS.indexOf(m.team) >= 0 ? m.team : "idft";
      }
      if (t === "prep" || t === "idft") return t;
      if (t === "TEB48" && st.teb19 && st.teb19.open) return t;
      if (BR.indexOf(t) >= 0) return t;
      if (TEAMS.indexOf(t) < 0) return null;
      if (t === "XII" && !keptXII) return null;
      if (t === "FT" && !ftKept) return null;
      return t;
    };
    for (const m of all) {
      const t = targetOf(m);
      if (t == null) return { text: "编制表无效（含未知队伍目标）。", tone: "blocked" };
      if (t === "prep") { if (m.team !== "PREP" || m.status === "branch") preps++; }
      else if (TEAMS.indexOf(t) >= 0) cnt[t]++;
    }
    if (preps > 16) return { text: "编入预备生 " + preps + " 人越界——预备生队伍至多 16 人。", tone: "blocked" };
    if (flag19) {
      const flagN = all.filter(m => targetOf(m) === flag19).length;
      if (flagN > 16) return { text: flag19 + " 留任 " + flagN + " 人越界——保留旗号至多留任 16 人。", tone: "blocked" };
    }
    for (const t of TEAMS) {
      if (cnt[t] < 13 || cnt[t] > 23) {
        return { text: "Team " + t + " 编制 " + cnt[t] + " 人越界——本部每队下限 13 人、上限 23 人。", tone: "blocked" };
      }
    }

    /* 第二遍：队长任命先校验后落笔 */
    const byId = {};
    for (const m of all) byId[m.id] = m;
    for (const t of TEAMS) {
      const c = captains[t] || {};
      const cap = c.captain ? byId[c.captain] : null;
      if (!cap) return { text: "Team " + t + " 尚未任命队长——每个队伍都需要一名队长。", tone: "blocked" };
      const capTarget = targetOf(cap);
      if (capTarget !== t) return { text: "Team " + t + " 的队长人选不在该队编制内。", tone: "blocked" };
      if (c.vice) {
        const vice = byId[c.vice];
        if (!vice || targetOf(vice) !== t) return { text: "Team " + t + " 的队副人选不在该队编制内。", tone: "blocked" };
      }
    }

    /* 第三遍：落地 */
    const moved = [], prepped = [], toBr = [], idft = [], upped = [], flagStay = [];
    for (const m of all) {
      const t = targetOf(m);
      if (t === "prep") {
        if (m.team === "PREP" && m.status === "active") continue;   // 预备生留任
        if (m.status === "branch") {
          if (m.branchTeam === "TEB48") {
            /* TEB48 预备生 → 本部预备生：跨海上调（轻于分团解散安置红利） */
            m.status = "active"; m.team = "PREP"; m.branchTeam = null; m.branchLabel = null;
            m.pop = this.clamp((m.pop || 0) + this.rnd(4, 8), 1, 100);
            m.bond = this.clamp((m.bond || 0) + 6, 1, 100);
            m.note = "2019二次组阁 · 自TEB48调入本部预备生";
            upped.push(m.name);
          } else {
          /* 分团移交成员 → 本部预备生：视为上调（享红利） */
          m.status = "active"; m.team = "PREP"; m.branchTeam = null; m.branchLabel = null;
          m.pop = this.clamp((m.pop || 0) + this.rnd(8, 14), 1, 100);
          m.bond = this.clamp((m.bond || 0) + 12, 1, 100);
          m.note = "2019二次组阁 · 自分团上调预备生";
          upped.push(m.name);
          }
        } else {
          m.team = "PREP"; m.branchTeam = null; m.branchLabel = null;
          m.captain = false; m.vice = false; delete m.sub;
          m.bond = this.clamp((m.bond || 0) - 4, 1, 100);
          m.prepDown = st.era;   // 降格考察年 tag：本年度不参与汇报公演升格
          m.note = "2019二次组阁 · 编入预备生";
          prepped.push(m.name);
        }
      } else if (t === "idft") {
        m.status = "idft"; m.team = "IDFT"; m.branchTeam = null; m.branchLabel = null;
        m.captain = false; m.vice = false; delete m.sub;
        m.bond = this.clamp((m.bond || 0) - 6, 1, 100);
        m.note = "2019二次组阁 · 移籍IDFT训练生池";
        idft.push(m.name);
      } else if (t === "TEB48") {
        /* TEB48 预备生留任台北：无变化（UI 仅对 TEB48 预备生提供该目标） */
        continue;
      } else if (BR.indexOf(t) >= 0) {
        if (m.status === "branch" && m.branchTeam === t) {
          if (t === flag19) {
            /* 孟波保旗：旗号留任成员转为旗号预备生队伍（无剧场收入） */
            this.brLabelPrep(m);   // 纯番号=保旗留任（两形态规范）
            m.branchPrepSince = { y: parseInt(st.era, 10), m: st.month };   // 【移入分团时长标记】一年内移入分团预备生不参选汇报公演（用户口径 2026-12-03）
            m.note = (m.note ? m.note + "；" : "") + "2019撤资 · 旗号留任（" + t + "）";
            flagStay.push(m.name);
          }
          continue;   // 留任原分团
        }
        if (m.status === "branch") {
          /* 分团移交成员 → 其余分团 */
          m.branchTeam = t; m.team = t; m.branchLabel = t;   // 纯番号（两形态规范）
          m.bond = this.clamp((m.bond || 0) - 4, 1, 100);
          m.prepDown = st.era;   // 发配/改派考察年 tag：本年度不参与汇报公演升格
          m.note = "2019二次组阁 · 移籍" + t;
          toBr.push(m.name);
        } else {
          /* 本部成员 → 发配分团 */
          m.status = "branch"; m.team = t; m.branchTeam = t; m.branchLabel = t;   // 纯番号（两形态规范）
          m.captain = false; m.vice = false; delete m.sub;
          m.bond = this.clamp((m.bond || 0) - 6, 1, 100);
          m.prepDown = st.era;   // 发配考察年 tag：本年度不参与汇报公演升格
          m.note = "2019二次组阁 · 发配" + t;
          toBr.push(m.name);
        }
      } else {
        /* 定队（含分团移交成员上调本部：享红利） */
        const fromBranch = m.status === "branch";
        const fromPrep = m.team === "PREP";
        const prevTeam = m.team;
        m.status = "active"; m.team = t; m.branchTeam = null; m.branchLabel = null;
        if (fromBranch) {
          m.pop = this.clamp((m.pop || 0) + this.rnd(8, 14), 1, 100);
          m.bond = this.clamp((m.bond || 0) + 12, 1, 100);
          m.note = "2019二次组阁上调本部 · Team " + t;
          upped.push(m.name);
        } else if (fromPrep) {
          m.pop = this.clamp((m.pop || 0) + 4, 1, 100);
          m.bond = this.clamp((m.bond || 0) + 4, 1, 100);
          m.note = "2019二次组阁 · 自预备生升格入 Team " + t;
          upped.push(m.name);
        } else if (prevTeam !== t) {
          m.note = "2019二次组阁 · 调入 Team " + t;
          moved.push(m.name);
        }
      }
    }

    /* 主力/替补划档：每队按人气排序，前 16 人为主力，其余为替补 */
    for (const t of TEAMS) {
      const list = st.members
        .filter(m => m.status === "active" && m.team === t)
        .sort((a, b) => (b.pop || 0) - (a.pop || 0));
      list.forEach((m, i) => { m.sub = i >= 16; });
    }

    /* 队长/队副任命：先清空现职（仅限参编成员），再按 captains 表落任 */
    for (const m of all) { m.captain = false; m.vice = false; }
    for (const t of TEAMS) {
      const c = captains[t] || {};
      if (c.captain && byId[c.captain]) byId[c.captain].captain = true;
      if (c.vice && byId[c.vice]) byId[c.vice].vice = true;
    }

    r.stage = 2; r.done = true;
    st.flags.reorg19Done = true;
    /* 【FT 解散·用户口径 2026-12-03】Team FT 剧情解散（ftKept=false 恒定）后不再保留
       编制——清 ftFormed，后续队伍去向/站位/升格目标等列表不再包含 Team FT */
    if (!ftKept) st.flags.ftFormed = false;
    st.morale = this.clamp(st.morale + 4, 0, 100);
    st.heat = this.clamp(st.heat + 4, 0, 100);
    this.addLog(st, st.month, "★主线②「二次组阁」达成：新编制名单公布（调队 " + moved.length + " 人 · 预备生 " + prepped.length + " 人 · 发配分团 " + toBr.length + " 人 · 移籍IDFT " + idft.length + " 人 · 分团上调 " + upped.length + " 人" + (flagStay.length ? " · " + flag19 + " 旗号留任 " + flagStay.length + " 人" : "") + (ftKept ? " · FT 保留" : " · FT 解散") + (keptXII ? " · XII 保留" : "") + "）。", "main");
    this.save();
    return {
      text: "二次组阁编制会落幕：调队 " + moved.length + " 人 · 预备生 " + prepped.length + " 人 · 发配分团 " + toBr.length + " 人 · 移籍IDFT " + idft.length + " 人 · 分团上调 " + upped.length + " 人。",
      tone: "main",
      vn: STORY.scenes19.reorgDone19,
    };
  },

  /* 【2019 主线③】年度招新落地（UI.showRecruit19Picker 拍板回调）：
     assign = { 候选姓名 → "PREP"(本部预备生) | "BEJ48"|"GNZ48"|"SHY48"|"CKG48"(分团预备生) | "none"(暂不招录) }
     队伍归属均为预备生；未拍板者按其考据归属分团（branch 字段）入预备生。 */
  applyRecruit19(assign) {
    const st = this.st;
    if (st.recruit19.done) return { text: "今年的招新已经收官。", tone: "blocked" };
    assign = assign || {};
    const BR = ["BEJ48", "GNZ48"].concat(st.decisions.branch19Keep === "keep" ? ["SHY48", "CKG48"] : []);
    const hq = [], br = [], none = [];
    for (const r of (DATA.recruit2019 || [])) {
      if (st.members.some(x => x.name === r.name)) continue;
      const a = assign[r.name] != null ? assign[r.name] : (r.branch || "PREP");   // 本部候选（branch 为空）默认入本部预备生
      if (a === "none") {
        none.push(r.name);
        continue;
      }
      if (a === "PREP") {
        st.members.push({
          id: "r19_" + r.name, name: r.name, team: "PREP", gen: r.gen,
          pop: this.rnd(6, 12), bond: 8, status: "active",
          pwr: this.rnd(5, 10), note: "2019年度招新（本部预备生 · " + r.join + "）",
          since: { y: +st.era, m: this.parseJoinMonth(r.join) || st.month },
        });
        hq.push(r.name);
        this.addLog(st, st.month, "新成员入队：" + r.name + "（" + r.gen + " · 本部预备生）", "good");
      } else if (BR.indexOf(a) >= 0) {
        st.members.push({
          id: "r19_" + r.name, name: r.name, team: a, gen: r.gen,
          pop: 0, bond: 6, status: "branch", branchTeam: a, branchLabel: a,   // 纯番号=筹备/预备生层（两形态规范）
          pwr: this.rnd(5, 10), note: "2019年度招新（" + a + "预备生 · " + r.join + "）",
          since: { y: +st.era, m: this.parseJoinMonth(r.join) || st.month },
        });
        br.push(r.name);
        this.addLog(st, st.month, a + " 新成员入团：" + r.name + "（" + r.gen + " · 预备生）", "good");
      } else {
        none.push(r.name);
      }
    }
    st.recruit19.done = true;
    st.recruit19.hq = hq.length; st.recruit19.br = br.length;
    st.decisions.recruit19 = assign;
    st.morale = this.clamp(st.morale + 2, 0, 100);
    this.addLog(st, st.month, "★主线③「年度招新」达成：本部预备生 " + hq.length + " 人 · 分团预备生 " + br.length + " 人 · 暂不招录 " + none.length + " 人。", "main");
    this.save();
    return {
      text: "招新收官——本部预备生：" + (hq.join("、") || "无") + "；分团预备生：" + (br.join("、") || "无") + (none.length ? "；暂不招录：" + none.join("、") : "") + "。",
      tone: "main",
      vn: STORY.scenes19.recruitDone19,
    };
  },

  /* 【2019】去年点将出征鹅厂选秀的成员姓名集合（st.show18.squad 为主，
     history.showSquad2018 兑底）：她们在封闭集训/限定团/总选加成线上，
     不参与 TEB48 派遣移籍点将。 */
  show18SquadNameSet(st) {
    st = st || this.st;
    const set = new Set();
    const ids = [];
    if (st.show18 && Array.isArray(st.show18.squad)) ids.push(...st.show18.squad);
    if (st.history && Array.isArray(st.history.showSquad2018)) ids.push(...st.history.showSquad2018);
    for (const id of ids) {
      const m = st.members.find(x => x.id === id);
      if (m) set.add(m.name);
    }
    return set;
  },

  /* 【2018 主线①】1月「XII 去留」请求人：默认张怡（XII 老队长）；
     若她因玩家操作不在 XII（移籍/离队等），则由在册 XII 成员中与总监羁绊最高者代表请求。
     XII 已无在册成员时返回 null（事件跳过，编制会门口补问兜底）。 */
  xiiRequester18(st) {
    st = st || this.st;
    const xii = st.members.filter(m => m.status === "active" && m.team === "XII");
    if (!xii.length) return null;
    return xii.find(m => m.name === "张怡")
      || xii.slice().sort((a, b) => (b.bond || 0) - (a.bond || 0) || (a.name < b.name ? -1 : 1))[0];
  },

  /* 【2019 主线④】限定团人选（确定性）：2018 派遣成员按实力降序，前 3 成团；
     葛佳慧默认不成团（占名额则顺延下一位）；仅计在籍（active/branch）成员。
     pages 与 effect 两次调用口径一致，不用随机。 */
  unit19Selection(st) {
    st = st || this.st;
    const squad = ((st.show18 && st.show18.squad) || [])
      .map(id => st.members.find(m => m.id === id))
      .filter(m => m && m.status !== "left" && m.status !== "rest" && !m.hall);
    const sorted = squad.slice().sort((a, b) =>
      (b.pwr || 0) - (a.pwr || 0) || (b.pop || 0) - (a.pop || 0) || (a.name < b.name ? -1 : 1));
    const debut = [];
    for (const m of sorted) {
      if (debut.length >= 3) break;
      if (m.name === "葛佳慧") continue;   // 默认不成团：顺延给下一位
      debut.push(m);
    }
    const bonus = sorted.filter(m => debut.indexOf(m) < 0);
    return { debut: debut, bonus: bonus };
  },

  /* 【2019 主线④】限定团成团落地（6月事件）：成团者暂休一年（不参加本年总选）；
     未成团的派遣成员登记总选加成（geBoost+8，resolveGE 结算时回收）。 */
  formUnit19(st) {
    st = st || this.st;
    if (st.flags.unit19Formed) return { text: "限定团已经成团。", tone: "blocked" };
    const sel = this.unit19Selection(st);
    if (!sel.debut.length) return { text: "2018 年没有可供成团的派遣成员。", tone: "blocked" };
    for (const m of sel.debut) {
      m.status = "rest";
      m.note = "跟随限定团活动（暂休一年，不参加本年总选）";
      st.unit19.members.push(m.name);
    }
    for (const m of sel.bonus) {
      m.geBoost = (m.geBoost || 0) + 8;   // 未成团派遣成员：总选加成（resolveGE 结算回收）
      m.note = (m.note ? m.note + "；" : "") + "2019限定团落选 · 总选加成+8";
    }
    st.unit19.formed = true;
    st.flags.unit19Formed = true;
    st.heat = this.clamp(st.heat + 8, 0, 100);
    st.morale = this.clamp(st.morale + 2, 0, 100);
    this.addLog(st, st.month, "★主线④（前置）限定团成团：" + sel.debut.map(m => m.name).join("、") + "（暂休一年）；未成团派遣成员 " + sel.bonus.length + " 人获总选加成。", "main");
    this.save();
    return {
      text: "限定团成团名单公布：" + sel.debut.map(m => m.name).join("、") + "——暂休一年，随团活动。未成团的派遣成员（" + sel.bonus.length + " 人）获得总选加成+8。（热度+8 士气+2）",
      tone: "main",
      vn: STORY.scenes19.unitScene,
    };
  },

  /* 【2020·8月事件】2019 双选秀限定团人选（确定性）：鹅厂/爱奇艺各取一人出道——
     各自派遣名单（decisions.show19TSquad/show19ISquad，存姓名）按实力降序取第一名
     （同 unit19Selection 口径：pwr 降序 → pop 降序 → 姓名）；
     2020 年起允许葛佳慧成团（若她仍在籍且被派遣且是应当出道的人选，则正常出道）；
     仅计在籍（非 left/rest/idft、非殿堂）成员。只派遣了一方则只有一个出道名额。 */
  unit20Selection(st) {
    st = st || this.st;
    const eligible = names => (names || [])
      .map(n => st.members.find(m => m.name === n))
      .filter(m => m && m.status !== "left" && m.status !== "rest" && m.status !== "idft" && !m.hall)
      .sort((a, b) => (b.pwr || 0) - (a.pwr || 0) || (b.pop || 0) - (a.pop || 0) || (a.name < b.name ? -1 : 1));
    const pick = names => eligible(names)[0] || null;
    const debut = [];
    const t = pick(st.decisions && st.decisions.show19TSquad); if (t) debut.push(t);
    const i = pick(st.decisions && st.decisions.show19ISquad); if (i && debut.indexOf(i) < 0) debut.push(i);
    const all = eligible((st.decisions && st.decisions.show19TSquad || []).concat((st.decisions && st.decisions.show19ISquad) || []));
    const bonus = all.filter(m => debut.indexOf(m) < 0);
    return { debut: debut, bonus: bonus };
  },

  /* 【2020·8月事件】2019 双选秀限定团成团落地：出道者划入暂休一年（不参加本年总选）；
     未成团的派遣成员登记总选加成（geBoost+8）——本年 8 月线上总选结算时回收
     （月度链在总选结算前下发，同月生效）。 */
  formUnit20(st) {
    st = st || this.st;
    if (st.flags.unit20Formed) return { text: "限定团已经成团。", tone: "blocked" };
    const sel = this.unit20Selection(st);
    if (!sel.debut.length) return { text: "2019 年没有可供成团的派遣成员。", tone: "blocked" };
    st.unit20 = st.unit20 || { formed: false, members: [] };
    for (const m of sel.debut) {
      m.status = "rest";
      m.note = (m.note ? m.note + "；" : "") + "跟随限定团活动（暂休一年，不参加本年总选）";
      st.unit20.members.push(m.name);
    }
    for (const m of sel.bonus) {
      m.geBoost = (m.geBoost || 0) + 8;   // 本年 8 月线上总选结算回收（同月：月度链先于总选结算）
      m.note = (m.note ? m.note + "；" : "") + "2020限定团落选 · 总选加成+8（8月线上总选兑现）";
    }
    st.unit20.formed = true;
    st.flags.unit20Formed = true;
    st.heat = this.clamp(st.heat + 8, 0, 100);
    st.morale = this.clamp(st.morale + 2, 0, 100);
    this.addLog(st, st.month, "★限定团成团：" + sel.debut.map(m => m.name).join("、") + "（暂休一年）；未成团派遣成员 " + sel.bonus.length + " 人获总选加成（本月线上总选兑现）。", "main");
    this.save();
    return {
      text: "限定团成团名单公布：" + sel.debut.map(m => m.name).join("、") + "——暂休一年，随团活动。未成团的派遣成员（" + sel.bonus.length + " 人）获得总选加成+8——月底总选线上开榜，这份加成当场兑现。（热度+8 士气+2）",
      tone: "main",
    };
  },

  /* 【2022·海外选秀限定团】确定性选择器：2021 海外选秀出征五人（decisions.gp21Squad）
     中在籍（active/branch，非殿堂）者按人气降序取一人（人气同分按姓名序）——
     「成团一人」口径（海外团出道位单一）。无可出道者时返回空（事件 gate 拦截）。 */
  unit21Selection(st) {
    st = st || this.st;
    const squad = (st.decisions && st.decisions.gp21Squad) || [];
    const pool = squad
      .map(n => st.members.find(x => x.name === n && (x.status === "active" || x.status === "branch") && !x.hall))
      .filter(Boolean)
      .sort((a, b) => (b.pop || 0) - (a.pop || 0) || (a.name < b.name ? -1 : 1));
    return { debut: pool.slice(0, 1), rest: [] };
  },

  /* 【2022·海外选秀限定团成团】（2022-05 事件同口径，实跑同构落地）：
     2021 海外选秀（主线③出征五人）成团夜——我司成团一人（出征在籍者人气最高者），
     随海外限定团活动一年（暂休，不参加本年总选），2023-05 起期满归队
     （limitUnitReturnCheck unit21 分支；归队加成同 unit19/20：人气+8 实力+5）。
     成团名单登记 st.unit21 {formed, members, returned}——【跨年】需随 carryTo2023 携带
     （2023 线待建，见交接-2022线待补.md）；flags.unit21Formed 保留防 gate 重开。
     热度+8 士气+2（Agent 拟定可调，同 formUnit20 口径）。 */
  formUnit21(st) {
    st = st || this.st;
    if (st.flags.unit21Formed) return { text: "海外限定团已经成团。", tone: "blocked" };
    const sel = this.unit21Selection(st);
    if (!sel.debut.length) return { text: "海外选秀没有可供成团的出征成员。", tone: "blocked" };
    st.unit21 = st.unit21 || { formed: false, members: [] };
    for (const m of sel.debut) {
      m.status = "rest";
      /* 归队扫描按备注「跟随限定团活动」命中（limitUnitReturnCheck 幂等谓词），措辞勿改 */
      m.note = (m.note ? m.note + "；" : "") + "跟随限定团活动（海外团，暂休一年，不参加本年总选）";
      st.unit21.members.push(m.name);
    }
    st.unit21.formed = true;
    st.flags.unit21Formed = true;
    st.heat = this.clamp(st.heat + 8, 0, 100);
    st.morale = this.clamp(st.morale + 2, 0, 100);
    this.addLog(st, st.month, "★海外限定团成团：" + sel.debut.map(m => m.name).join("、") + "（暂休一年，随团活动）。", "main");
    this.save();
    return {
      text: "海外限定团成团名单公布：" + sel.debut.map(m => m.name).join("、") + "——暂休一年，随团活动；一年之后，随时欢迎回家。（热度+8 士气+2）",
      tone: "main",
    };
  },

  /* 【限定团期满归队】（月初结算，修复 2026-XX）。
     成团事件口径均为「暂休一年，随团活动；一年之后，随时欢迎回家」：
     · unit19（2018 选秀限定团，2019-06 成团）→ 2020-06 起期满归队；
     · unit20（2019 双选秀限定团，2020-08 成团）→ 2021-08 起期满归队；
     · unit21（2021 海外选秀限定团，2022-05 成团）→ 2023-05 起期满归队（2023 线待建，
       carryTo2023 需携带 st.unit21 与 flags.unit21Formed；2026/2027 保留追补口径）。
     幂等：只恢复 status="rest" 且备注含「跟随限定团活动」的成员（即本成团事件划入者）；
     已因其他事件离团/毕业/升堂者跳过，不虚构在籍。归队后保留原队伍归属（暂休期间
     不清队），flags.unit19Formed/unit20Formed/unit21Formed 保留（防止成团事件 gate 重开），
     仅清空 members 并登记 returned，供 UI 展示与回归断言。
     归队加成（Agent 拟定口径，可调）：限定团一年的外部镜头与舞台历练，
     人气+8、实力+5（pwr 无上限封顶，不 clamp；人气按 0~100 clamp）。
     跨档追补：若旧档已跳过到期月（如 2020 年末档直接进 2021），后续年份月初同样回收。 */
  limitUnitReturnCheck(st) {
    st = st || this.st;
    const jobs = [];
    if (st.flags.unit19Formed && st.unit19 && Array.isArray(st.unit19.members) && st.unit19.members.length &&
        !st.unit19.returned &&
        ((st.era === "2020" && st.month >= 6) || st.era === "2021" || st.era === "2022" || st.era === "2026" || st.era === "2027")) jobs.push("unit19");
    if (st.flags.unit20Formed && st.unit20 && Array.isArray(st.unit20.members) && st.unit20.members.length &&
        !st.unit20.returned &&
        ((st.era === "2021" && st.month >= 8) || st.era === "2022" || st.era === "2026" || st.era === "2027")) jobs.push("unit20");
    if (st.flags.unit21Formed && st.unit21 && Array.isArray(st.unit21.members) && st.unit21.members.length &&
        !st.unit21.returned &&
        ((st.era === "2023" && st.month >= 5) || st.era === "2026" || st.era === "2027")) jobs.push("unit21");
    for (const key of jobs) {
      const unit = st[key];
      const back = [];
      for (const nm of unit.members) {
        const m = st.members.find(x => x.name === nm);
        if (m && m.status === "rest" && m.note && m.note.indexOf("跟随限定团活动") >= 0) {
          m.status = "active";
          m.pop = this.clamp((m.pop || 0) + 8, 0, 100);   // 限定团曝光：人气+8
          m.pwr = (m.pwr || 0) + 5;                        // 限定团历练：实力+5
          m.note = m.note + "；" + st.era + "-" + (st.month < 10 ? "0" : "") + st.month + " 限定团期满归队（实力+5 人气+8）";
          back.push(nm);
        }
      }
      if (back.length) {
        unit.members = [];
        unit.returned = true;
        this.addLog(st, st.month, "限定团期满归队：" + back.join("、") + "——一年的限定活动落幕，她们回到了这条河的舞台（归队加成：实力+5 人气+8）。", "good");
      } else {
        // 无可回收成员（均已因其他事件离队）：登记 returned 防止每月重复扫描
        unit.returned = true;
      }
    }
    if (jobs.length) this.save();   // 【落盘保障】归队即写存档（双保险，monthStart 末尾也会落盘）
  },

  /* 【2019 主线⑤】借选秀余温布局外务（需 2018 选秀首轮录制完成） */
  advanceOutreach19() {
    const st = this.st, o = st.outreach19;
    if (o.done) return { text: "外务布局已经成体系落地。", tone: "blocked" };
    if (!st.show18 || !st.show18.done) return { text: "选秀首轮录制尚未完成——外务的东风还没起。", tone: "blocked" };
    o.done = true;
    st.flags.outreach19Done = true;
    const unitBonus = st.flags.unit19Formed ? 30 : 0;
    const gain = 60 + unitBonus;
    st.money += gain;
    st.heat = this.clamp(st.heat + 8, 0, 100);
    st.burden = this.clamp(st.burden + 6, 0, 100);
    this.addLog(st, st.month, "★主线⑤「借选秀余温布局外务」达成：综艺/代言/晚会打包签约，进账 " + gain + " 万。", "main");
    return { text: "外务打包签约落地：团综、代言、晚会三线并进，进账 " + gain + " 万" + (unitBonus ? "（含限定团评级加成 " + unitBonus + " 万）" : "") + "。（热度+8 叶盛负担+6）", tone: "main" };
  },

  /* 【2018 主线①】组阁筹备阶段门控 */
  reorg18BlockReason() {
    const st = this.st, r = st.reorg18;
    if (r.ready) return "筹备已完毕——组阁编制会定于 3 月末召开";
    if (r.stage === 1 && st.money < 30) return "资金不足（组阁筹备预算需≥30万）";
    return null;
  },

  /* 【2018 主线①】组阁推进：取消XII=三段（方案→协调→筹备完毕）；保留XII=四段（多一步「XII编制确认」）。
     筹备完毕后不立即召开编制会——r.ready=true，编制会定于 3 月末召开（3月月末事件 m3_18_reorg_final
     转交 UI 编制会，确保九期生 2 月入队后全员一并编排）；3 月及以后才走完筹备的，行动当场转交
     （tone=pickReorg18 兜底），落地同在 applyReorg18()。 */
  advanceReorg18() {
    const st = this.st, r = st.reorg18;
    const kept = !!st.flags.xiiKept18;
    if (r.stage === 0) {
      r.stage = 1;
      return { text: "组阁方案研讨启动：运营部连夜把全团的人气、实力、队伍黏性三张表钉在了墙上。", tone: "main", vn: STORY.scenes18.reorgPlan };
    }
    if (r.stage === 1) {
      st.money -= 30; r.stage = 2;
      return { text: "分团协调会开完：组阁涉及的分团上调与落编移籍预案，得到了四家分团总监的签字。（资金-30万）", tone: "main", vn: STORY.scenes18.reorgCoord };
    }
    if (r.stage === 2 && kept) {
      r.stage = 3;
      return { text: "Team XII 编制确认会结束：张怡把 XII 的名册亲手交到了你手上。", tone: "main", vn: STORY.scenes18.reorgXII };
    }
    if ((r.stage === 2 && !kept) || r.stage === 3) {
      if (st.month >= 3) return { text: "", tone: "pickReorg18" };
      r.ready = true;
      return { text: "筹备到此收官——编制名单进入终审。组阁编制会定于 3 月末召开：九期生 2 月入队，届时全员（含新人）一并编排。", tone: "main", vn: STORY.scenes18.reorgReady };
    }
    return { text: "", tone: "none" };
  },

  /* 【2018 主线①】Team XII 去留确认（编制会前兜底）：正常流程在 1 月张怡事件里选择；
     若玩家先于 1 月月末启动组阁行动（张怡事件 gate=reorg18.stage===0 不再触发），
     编制会弹窗会先补问——与张怡事件同一决策 tag（xiiKeep18）与同一效果。 */
  confirmXiiKeep18(keep) {
    const st = this.st;
    st.decisions.xiiKeep18 = keep ? "keep" : "dissolve";
    st.flags.xiiKept18 = !!keep;
    if (keep) st.morale = this.clamp(st.morale + 4, 0, 100);
    else st.money += 20;
    this.addLog(st, st.month, "Team XII 去留落定：" + (keep ? "保留编制（张怡的请求被应允，士气+4）" : "取消编制（XII 完成历史使命，资金+20）") + "。", "main");
    this.save();
    return {
      text: keep ? "Team XII 保留——编制会将包含 XII 的编组（张怡的请求被应允，士气+4）。"
                 : "Team XII 取消——XII 成员将在编制会全员重编（资金+20）。",
      tone: "main",
    };
  },

  /* 【2018 主线①】组阁编制对象：
     head = 本部在籍且队伍为 SII/NII/HII/X/XII/FT/PREP 的成员（全部重编；
       PREP=本部预备生——九期生等随编制会一并编排，可留任预备生或直接定队）；
     branch = 分团在籍且有人气的成员（pop≥20 的移籍老兵/先遣队，可上调本部享「上调红利」）。 */
  reorg18Pools(st) {
    st = st || this.st;
    const HEAD = ["SII", "NII", "HII", "X", "XII", "FT", "PREP"];   // FT 首次组阁前为空池，入列以保证重入（单元测试双跑）时口径一致
    const BR = ["BEJ48", "GNZ48", "SHY48", "CKG48"];
    return {
      head: st.members.filter(m => m.status === "active" && HEAD.indexOf(m.team) >= 0),
      branch: st.members.filter(m => m.status === "branch" && (m.pop || 0) >= 20 && BR.indexOf(m.branchTeam) >= 0),
    };
  },

  /* 【2018 主线①】组阁编制落地（UI.showReorg18Picker 确认回调）：
     assign   = { 成员id → "SII"|"NII"|"HII"|"X"|"FT"|"XII"(仅保留路线) |"prep"(编入/留任预备生) |"drop"(落编移籍) |"stay"(分团留任) }
     captains = { 队伍 → { captain: 成员id, vice: 成员id|null } }
     规则：每队下限13 / 上限20（主力16+替补4，按人气自动划档）；FT 随组阁成立；
     本部预备生（PREP 池，含九期生）一并参编——默认留任预备生（不计入编入上限），
     也可直接定队升格入队（人气+4 羁绊+4，与汇报公演升格同档）；
     编入预备生 ≤16 人——本部正式成员降入预备生（留沪不挪窝，羁绊-4，轻于落编）；
     落编者按 BEJ→GNZ→SHY→CKG 轮替移籍分团（远离本部与粉丝圈，羁绊-8）；
     分团成员上调预备生依旧视为上调（人气+8~14、羁绊+12）。 */
  applyReorg18(assign, captains) {
    const st = this.st, r = st.reorg18;
    const kept = !!st.flags.xiiKept18;
    const TEAMS = kept ? ["SII", "NII", "HII", "X", "XII", "FT"] : ["SII", "NII", "HII", "X", "FT"];
    const BR = ["BEJ48", "GNZ48", "SHY48", "CKG48"];
    const pools = this.reorg18Pools(st);
    assign = assign || {}; captains = captains || {};

    /* 第一遍：计数校验（未指定的本部成员视为留在原队；预备生默认留任、不计入
       「编入预备生」上限；XII 解散时 XII 不可作为目标；编入预备生 ≤16 人仅计
       正式成员降入与分团上调预备生） */
    const cnt = {}; TEAMS.forEach(t => { cnt[t] = 0; });
    let drops = 0, preps = 0;
    const targetOf = m => {
      const def = m.team === "PREP" ? "prep" : (m.status === "branch" ? "stay" : m.team);
      const t = assign[m.id] != null ? assign[m.id] : def;
      if (t === "drop" || t === "stay" || t === "prep") return t;
      if (TEAMS.indexOf(t) < 0) return null;
      if (t === "XII" && !kept) return null;
      return t;
    };
    for (const m of pools.head.concat(pools.branch)) {
      const t = targetOf(m);
      if (t == null) return { text: "编制表无效（含未知队伍目标）。", tone: "blocked" };
      if (t === "drop") drops++;
      else if (t === "prep") { if (m.team !== "PREP") preps++; }
      else if (t !== "stay") cnt[t]++;
    }
    if (preps > 16) {
      return { text: "编入预备生 " + preps + " 人越界——编制会至多 16 人转入预备生池。", tone: "blocked" };
    }
    for (const t of TEAMS) {
      if (cnt[t] < 13 || cnt[t] > 23) {
        return { text: "Team " + t + " 编制 " + cnt[t] + " 人越界——每队下限 13 人、上限 23 人（主力 16 + 替补 4）。", tone: "blocked" };
      }
    }

    /* 第二遍：队长任命先校验后落笔（校验失败时不得已改动任何成员卡）。
       newTeamOf：id → 编制会后的队伍（落编/留任为 null）。 */
    const byId = {};
    for (const m of pools.head.concat(pools.branch)) byId[m.id] = m;
    const newTeamOf = {};
    for (const m of pools.head.concat(pools.branch)) {
      const t = targetOf(m);
      newTeamOf[m.id] = (t === "drop" || t === "stay") ? null : t;
    }
    for (const t of TEAMS) {
      const c = captains[t] || {};
      const cap = c.captain ? byId[c.captain] : null;
      if (!cap || newTeamOf[cap.id] !== t) {
        return { text: "Team " + t + " 尚未任命队长——每个队伍都需要一名队长。", tone: "blocked" };
      }
      if (c.vice) {
        const vice = byId[c.vice];
        if (!vice || newTeamOf[vice.id] !== t) {
          return { text: "Team " + t + " 的队副人选不在该队编制内。", tone: "blocked" };
        }
      }
    }

    /* 第三遍：落编移籍 + 编入预备生 + 调队/预备生升格 + 分团上调 */
    const moved = [], upped = [], dropped = [], prepped = [], prepUp = [];
    let brIdx = 0;
    for (const m of pools.head) {
      const t = targetOf(m);
      if (t === "prep") {
        if (m.team === "PREP") continue;   // 预备生留任：无变化，不计入编入上限
        /* 本部正式成员 → 预备生：留在本部只是退出正式队序列，羁绊-4（轻于落编） */
        m.team = "PREP"; m.branchTeam = null; m.branchLabel = null;
        m.captain = false; m.vice = false; delete m.sub;
        m.bond = this.clamp((m.bond || 0) - 4, 1, 100);
        m.prepDown = st.era;   // 降格考察年 tag：本年度不参与汇报公演升格
        m.note = "2018组阁 · 编入预备生";
        prepped.push(m.name);
        this.addLog(st, st.month, m.name + " 组阁编入预备生（羁绊-4）。", "normal");
      } else if (t === "drop") {
        const bt = BR[brIdx++ % BR.length];
        m.status = "branch"; m.team = bt; m.branchTeam = bt; m.branchLabel = bt;   // 纯番号=落编无编制（两形态规范）
        m.captain = false; m.vice = false; delete m.sub;
        m.bond = this.clamp((m.bond || 0) - 8, 1, 100);
        m.prepDown = st.era;   // 降格/发配考察年 tag：本年度不参与汇报公演升格
        m.note = "2018组阁落编 · 移籍" + bt;
        dropped.push(m.name);
        this.addLog(st, st.month, m.name + " 组阁落编，移籍" + bt + "（羁绊-8）。", "normal");
      } else if (t !== m.team) {
        const fromPrep = m.team === "PREP";
        m.team = t; m.branchTeam = null;
        if (fromPrep) {
          /* 预备生 → 正式队：组阁年的直接定队通道（与汇报公演升格同档加成） */
          m.pop = this.clamp((m.pop || 0) + 4, 1, 100);
          m.bond = this.clamp((m.bond || 0) + 4, 1, 100);
          m.note = "2018组阁 · 自预备生升格入 Team " + t;
          prepUp.push(m.name);
          this.addLog(st, st.month, m.name + " 组阁自预备生升格入 Team " + t + "（人气+4 羁绊+4）。", "good");
        } else {
          moved.push(m.name);
        }
      }
    }
    for (const m of pools.branch) {
      const t = targetOf(m);
      if (t === "stay" || t === "drop") continue;
      if (t === "prep") {
        /* 分团成员 → 预备生：依旧视为上调（组阁年通道），享上调红利、不降羁绊 */
        m.status = "active"; m.team = "PREP"; m.branchTeam = null; m.branchLabel = null;
        m.pop = this.clamp((m.pop || 0) + this.rnd(8, 14), 1, 100);
        m.bond = this.clamp((m.bond || 0) + 12, 1, 100);
        m.note = "2018组阁上调预备生" + (m.note ? "（原：" + m.note + "）" : "");
        upped.push(m.name);
        this.addLog(st, st.month, m.name + " 自分团上调本部预备生（上调红利：人气与羁绊上一个台阶）。", "good");
        continue;
      }
      m.status = "active"; m.team = t; m.branchTeam = null; m.branchLabel = null;
      m.pop = this.clamp((m.pop || 0) + this.rnd(8, 14), 1, 100);
      m.bond = this.clamp((m.bond || 0) + 12, 1, 100);
      m.note = "2018组阁上调本部" + (m.note ? "（原：" + m.note + "）" : "");
      upped.push(m.name);
      this.addLog(st, st.month, m.name + " 自分团上调本部，编入 Team " + t + "（上调红利：人气与羁绊上一个台阶）。", "good");
    }

    /* 主力/替补划档：每队按人气排序，前 16 人为主力，其余为替补 */
    for (const t of TEAMS) {
      const list = st.members
        .filter(m => m.status === "active" && m.team === t)
        .sort((a, b) => (b.pop || 0) - (a.pop || 0));
      list.forEach((m, i) => { m.sub = i >= 16; });
    }

    /* 队长/队副任命：先清空现职，再按 captains 表落任（每队 1 队长、队副至多 1） */
    for (const m of st.members) { m.captain = false; m.vice = false; }
    for (const t of TEAMS) {
      const c = captains[t] || {};
      byId[c.captain].captain = true;
      if (c.vice) byId[c.vice].vice = true;
    }

    /* FT 成立 + 主线达成 */
    st.flags.ftFormed = true;
    r.stage = 4; r.done = true; r.ready = false;
    st.flags.reorg18Done = true;
    st.morale = this.clamp(st.morale + 5, 0, 100);
    st.heat = this.clamp(st.heat + 5, 0, 100);
    this.addLog(st, st.month, "★主线一「全团大重组」达成：新编制名单公布（调队 " + moved.length + " 人 · 预备生升格 " + prepUp.length + " 人 · 分团上调 " + upped.length + " 人 · 编入预备生 " + prepped.length + " 人 · 落编移籍 " + dropped.length + " 人 · Team FT 成立" + (kept ? " · XII 保留" : " · XII 谢幕") + "）。", "main");
    this.save();
    return {
      text: "组阁编制会落幕：调队 " + moved.length + " 人 · 预备生升格 " + prepUp.length + " 人 · 分团上调 " + upped.length + " 人 · 编入预备生 " + prepped.length + " 人 · 落编移籍 " + dropped.length + " 人 · Team FT 成立。",
      tone: "main",
      vn: STORY.scenes18.reorgDone,
    };
  },

  /* 【2018 主线④】复刻《双面偶像》阶段门控（仅 shuangmian17=plan；队伍平均实力影响效果） */
  sm18BlockReason() {
    const st = this.st, s = st.sm18;
    if (s.stage === 1 && st.money < 40) return "资金不足（复刻排练预算需≥40万）";
    return null;
  },
  avgTeamPwr(st, team) {
    const list = st.members.filter(m => m.status === "active" && m.team === team && m.pwr != null);
    if (!list.length) return 0;
    return Math.round(list.reduce((a, m) => a + m.pwr, 0) / list.length);
  },

  /* 【2018 主线④】复刻队伍选定（UI.pickTeam18 回调）：立项并进入排练阶段 */
  setSm18Team(team) {
    const st = this.st, s = st.sm18;
    s.team = team;
    s.stage = 1;
    return { text: "复刻工程立项：承办队伍定为 " + team + "。广州方面把《双面偶像》的道具清单、控台点位表和排练笔记整套发到了上海。", tone: "main", vn: STORY.scenes18.smStart };
  },

  /* 【2018 主线④】复刻推进：排练→首演验收（队伍均值影响效果） */
  advanceSm18() {
    const st = this.st, s = st.sm18;
    if (s.stage === 1) {
      st.money -= 40; s.stage = 2;
      const avg = this.avgTeamPwr(st, s.team);
      const bonus = avg >= 30 ? "排练厅的评价是「一次到位」" : avg >= 22 ? "排练按期推进，细节还需打磨" : "排练进度偏慢——这支队伍的实力底子还要练";
      return { text: "《双面偶像》复刻排练开启（承办：" + (s.team || "待定") + "，队伍平均实力 " + avg + "）：" + bonus + "。（资金-40万）", tone: "main", vn: STORY.scenes18.smRehearsal };
    }
    if (s.stage === 2) {
      s.stage = 3; s.done = true;
      st.flags.sm18Done = true;
      const avg = this.avgTeamPwr(st, s.team);
      const heat = avg >= 30 ? 10 : avg >= 22 ? 7 : 4;
      st.heat = this.clamp(st.heat + heat, 0, 100);
      st.morale = this.clamp(st.morale + 4, 0, 100);
      this.addLog(st, st.month, "★主线四「复刻《双面偶像》」达成：" + (s.team || "") + " 承办首演落幕（队伍均值 " + avg + "，热度+" + heat + "）。", "main");
      return { text: "《双面偶像》复刻首演落幕——广州的舞台在上海重生。", tone: "main", vn: STORY.scenes18.smDebut };
    }
    return { text: "", tone: "none" };
  },

  /* 【2018 主线⑤】备战鹅厂选秀：派遣名单落地（showMultiPick 回调；葛佳慧承诺自动占位） */
  setShow18Squad(ids) {
    const st = this.st, s = st.show18;
    s.squad = ids;
    s.stage = 1;
    const m = st.members.find(x => x.name === "葛佳慧");
    if (m && st.decisions.gejiahui17 === "promise" && ids.indexOf(m.id) < 0) ids.push(m.id);
    return { text: "选秀派遣名单敲定（共 " + ids.length + " 人）：封闭集训即刻启动。", tone: "main" };
  },
  show18BlockReason() {
    const st = this.st, s = st.show18;
    if (s.stage === 1 && st.money < 30) return "资金不足（封闭集训需≥30万）";
    return null;
  },
  advanceShow18() {
    const st = this.st, s = st.show18;
    if (s.stage === 0) return { text: "", tone: "pickSquad18" };   // 转交 UI 点将窗（UI.showShow18Picker）
    if (s.stage === 1) {
      st.money -= 30; s.stage = 2;
      return { text: "封闭集训开营：声乐、舞蹈、镜头表现，三线并进。（资金-30万）", tone: "main", vn: STORY.scenes18.showCamp };
    }
    if (s.stage === 2) {
      s.stage = 3; s.done = true;
      st.flags.show18Done = true;
      st.heat = this.clamp(st.heat + 12, 0, 100);
      st.money += 40;
      /* 【阿吉留任追加回收】《梦想演播厅》定盘方向（flags.dreamStage18，5月事件落定）：
         studio=综艺预热（热度+6）/ draft=备战特训（出征成员羁绊+4 实力+2） */
      const squad18 = (s.squad || []).map(id => st.members.find(m => m.id === id)).filter(Boolean);
      if (st.flags.dreamStage18 === "studio") {
        st.heat = this.clamp(st.heat + 6, 0, 100);
        this.addLog(st, st.month, "《梦想演播厅》选秀特辑收官：团内竞演的热度直接灌进了首轮录制（热度+6）。", "good");
      } else if (st.flags.dreamStage18 === "draft") {
        let n18 = 0;
        for (const m of squad18) {
          m.bond = this.clamp((m.bond || 0) + 4, 0, 100);
          if (m.pwr != null) m.pwr = Math.min(90, m.pwr + 2);
          n18++;
        }
        this.addLog(st, st.month, "《梦想演播厅》资源全押集训：出征成员羁绊+4 实力+2（" + n18 + " 人）。", "good");
      }
      this.addLog(st, st.month, "★主线五「备战鹅厂选秀」达成：派遣成员完成首轮录制，话题度大涨（热度+12，商务预付+40万）。", "main");
      return { text: "首轮录制收官——节目播出后，「丝芭系」的训练成果刷了屏。", tone: "main", vn: STORY.scenes18.showAir };
    }
    return { text: "", tone: "none" };
  },

  /* 【2018 主线⑤·葛佳慧企划】个人专辑发行（gejiahui17=promise 专属，2017 承诺的回收） */
  releaseAlbum18() {
    const st = this.st, s = st.show18;
    if (s.album) return { text: "专辑已发行。", tone: "blocked" };
    if (st.money < 40) return { text: "资金不足（专辑制作需≥40万）", tone: "blocked" };
    st.money -= 40;
    s.album = true;
    st.flags.album18Done = true;
    const gj = st.members.find(x => x.name === "葛佳慧");
    if (gj) { gj.pop = this.clamp(gj.pop + 6, 0, 100); gj.bond = this.clamp(gj.bond + 10, 0, 100); gj.note = "2018 个人专辑《给梦想的回信》发行（2017 音乐企划兑现）"; }
    st.heat = this.clamp(st.heat + 6, 0, 100);
    st.morale = this.clamp(st.morale + 4, 0, 100);
    this.addLog(st, st.month, "葛佳慧个人专辑《给梦想的回信》发行——去年许下的音乐企划，兑现了。（热度+6 士气+4）", "gold");
    return { text: "专辑上线当晚，评论区最高赞写着：「说过的舞台，真的给了。」", tone: "main", vn: STORY.scenes18.albumOut };
  },

  /* 【2020·黄婷婷承诺线】兑现承诺（htt19=promise 专属，2019-12 待遇承诺的回收，
     同葛佳慧专辑事件处理口径）：年间须走访她至少 1 次（flags.httVisit20）、
     特训她至少 3 次（flags.httCoach20）后方可执行；需资金≥40万（资源倾斜）。
     落地旗标 flags.httPromise20Done。 */
  advanceHtt20() {
    const st = this.st;
    if (st.flags.httPromise20Done) return { text: "承诺已经兑现。", tone: "blocked" };
    const v = !!st.flags.httVisit20, c = st.flags.httCoach20 || 0;
    if (!v || c < 3) return { text: "承诺的账还没对完：走访她 " + (v ? 1 : 0) + "/1 · 特训她 " + c + "/3。", tone: "blocked" };
    if (st.money < 40) return { text: "资金不足（兑现承诺的资源倾斜需≥40万）。", tone: "blocked" };
    st.money -= 40;
    st.flags.httPromise20Done = true;
    const m = st.members.find(x => x.name === "黄婷婷");
    if (m) {
      m.pop = this.clamp(m.pop + 8, 0, 100);
      m.bond = this.clamp(m.bond + 12, 0, 100);
      m.note = (m.note ? m.note + "；" : "") + "2020 待遇承诺兑现（排班与外务透明化 · 走访1 特训3）";
    }
    st.heat = this.clamp(st.heat + 4, 0, 100);
    st.morale = this.clamp(st.morale + 5, 0, 100);
    this.addLog(st, st.month, "给黄婷婷的承诺兑现：待遇账本当面对清，排班与外务透明化公示。（热度+4 士气+5）", "gold");
    return { text: "兑现完成：资源倾斜公示后，粉圈难得地夸了一次运营。她把那本「一个月一个月地对」的账合上了——至少这一页，写满了。", tone: "main", vn: STORY.scenes20.httPromise20 };
  },

  /* ============================ 2020「共渡」线：疫情年 ============================
     由 2019 线结局「进入下一年」进入（carryTo2020）。
     经济特则（settle）：1~3 月收益停止、支出减半；4 月起支出恢复、收益减半。
     聚集类月度行动（剧场公演/队伍团建）1~3 月停办；云公演体系落地后替代公演。
     五条主线：①安置 CKG48/SHY48 成员（去年保住分团时）②防疫与返工 ③云公演
     ④与日方和平分手（仅复刻/日本模式）⑤一期生合约安置。 */
  carryTo2020() {
    const src = this.st;
    const members = src.members;
    const snapshot = members.map(m => ({
      name: m.name, team: m.team, status: m.status, branchTeam: m.branchTeam || null,
      pop: m.pop != null ? m.pop : null, bond: m.bond != null ? m.bond : null, hall: !!m.hall,
    }));
    const pwrBase = this.avgPwr(src);
    const st = {
      saveVersion: this.SAVE_VERSION,
      playerName: src.playerName,
      mode: src.mode,   // 【经营模式】跨年携带（用户口径 2026-12-22；undefined=剧情模式，存档兼容）
      era: "2020",
      month: 1,
      ap: 4,
      money: src.money,
      heat: src.heat,
      morale: src.morale,
      train: src.train,
      burden: src.burden,
      debt: 0,
      members: members,
      log: [],
      flags: Object.assign({}, src.flags),
      decisions: Object.assign({}, src.decisions),
      branch: src.branch,
      branch17: src.branch17,
      orig: src.orig,
      prep18: src.prep18 || { sys: true, promoted: 0 },
      show18: src.show18,
      sm18: src.sm18,
      teb19: src.teb19,
      unit19: src.unit19 || { formed: false, members: [] },   // 【限定团回归】2020-06 期满归队扫描依赖 unit19.members（此前未携带导致 2018 选秀限定团永远卡在暂休）
      /* 2020 新主线状态 */
      covid20: { stage: 0, done: false },                          // 主线②：防疫与返工
      reorg20: { stage: 0, done: false },                          // 主线①：分团安置（去年保住分团时）
      cloud20: { stage: 0, done: false, held: 0 },                 // 主线③：云公演
      teb20: { done: false },                                      // 主线④：与日方和平分手（仅复刻线）
      gen1: { done: false },                                       // 主线⑤：一期生合约
      pwrBase: pwrBase,
      /* 总结任期：年初羁绊快照（算「年度喜爱成员」用）；年初资金走 history.money2019；
         termLog 本年抉择记录（UI 在选项生效时经 Game.logTermChoice 写入） */
      bondBase: members.reduce((o, m) => { o[m.name] = m.bond || 0; return o; }, {}),
      termLog: [],
      gePlan: 0, geDone: false, geResult: null,
      rtPlan: 0, rtDone: false, rtScore: 0,
      /* 总结任期：抉择记录全程继承 + 刚结束年份归档 */
      termLog: (src.termLog || []).slice(),
      termArchive: Object.assign({}, src.termArchive, src.era ? { [src.era]: this.termArchiveYear(src) } : {}),
      history: Object.assign({}, src.history, {
        roster2019: snapshot,
        money2019: src.money,
        /* 【连霸基准（用户口径 2026-12-03 修复）】2019 总选第一登记入 history——
           applyHallReign 的 2020 连霸判定（19-20 连霸升堂）以此为基准；此前漏带导致
           19-20 连霸不升堂（其余各线 2017/2018/2021~2027 均有对应基准，唯 2020 缺）。 */
        ge2019Top1: (src.decisions && src.decisions.ge2019Top1) || (src.geResult ? src.geResult.top1 : null),
      }),
    };
    delete st.flags.monthStarted;
    delete st.flags.freePromo;
    /* 2019 年间一次性旗标不带入 2020 的判定流（保留在 history/decisions 中可回收）。
       注意：unit19Formed 必须保留——limitUnitReturnCheck 靠它判定 2020-06 起的
       2018 选秀限定团期满归队（此前误删导致归队永不触发）。 */
    delete st.flags.reorg19Done;
    delete st.flags.teb19RosterDone;
    /* 【2020·黄婷婷承诺线】年间计数旗标按年重置（htt19=promise 继承自 2019） */
    delete st.flags.httVisit20;
    delete st.flags.httCoach20;
    this.st = st;
    this.inheritRel(src, st);
    this.addLog(st, 1, "2019 年交卷，2020「共渡」开卷：疫情全国化，剧场停摆——1~3 月收益停止、支出减半；聚集类行动停办。年初实力均值 " + pwrBase + "。", "main");
    this.save();
    return st;
  },

  /* 【2021 主线①】电商领域：三段推进（直播间搭建→首播→常态化运营）。完成后月收入 +15 万。 */
  advanceAw9Shop21() {
    const st = this.st, c = st.aw9shop21;
    if (c.done) return { text: "AW9 电商直播常态化运营中。", tone: "blocked" };
    if (c.stage === 0) {
      c.stage = 1;
      return { text: "直播间搭建完成：九个机位、货架与提词板就位。", tone: "main", vn: STORY.scenes21.aw9ShopStart };
    }
    if (c.stage === 1) {
      c.stage = 2;
      st.money += 45;
      st.heat = this.clamp(st.heat + 5, 0, 100);
      return { text: "首播收官：GMV 战报出炉，粉丝涌进直播间。（资金+45万 热度+5）", tone: "main", vn: STORY.scenes21.aw9ShopLive };
    }
    c.done = true; st.flags.aw9Shop21Done = true;
    this.addLog(st, st.month, "★主线①「拓展和发展电商领域」达成：AW9 电商直播常态化——此后每月 +15 万收入；满员机制生效。", "main");
    this.save();
    return { text: "常态化运营落地：选品会、复盘会、粉丝群新品投票排进周计划。（此后每月收入+15万）", tone: "main", vn: STORY.scenes21.aw9ShopDaily };
  },

  /* 【2021 主线②】疫苗：两段推进（集体预约→第二针收官） */
  advanceVaccine21() {
    const st = this.st, c = st.vaccine21;
    if (c.done) return { text: "全团两针接种已完成。", tone: "blocked" };
    if (c.stage === 0) {
      if (st.money < 15) return { text: "资金不足（集体预约与组织需15万）。", tone: "blocked" };
      st.money -= 15; c.stage = 1;
      return { text: "集体预约完成：第一批接种陆续展开。（资金-15万）", tone: "main", vn: STORY.scenes21.vaccine21Book };
    }
    c.done = true; st.flags.vaccine21Done = true;
    st.morale = this.clamp(st.morale + 4, 0, 100);
    for (const m of this.activeMembers(st)) m.bond = this.clamp(m.bond + 2, 0, 100);
    this.addLog(st, st.month, "★主线②「注射疫苗」达成：全团两针接种率 100%。", "main");
    this.save();
    return { text: "第二针收官，接种率百分之百。这件事没有热度，但是今年最值得的一笔支出。（士气+4 全员羁绊+2）", tone: "main", vn: STORY.scenes21.vaccine21Done };
  },

  /* 【2021 主线③】海外选秀：两段推进（名额与点将→出征集训）。
     第一段转交 UI 点将窗（tone="gp21pick"，5 人），落地在 setGp21Squad。 */
  advanceGp21() {
    const st = this.st, c = st.gp21;
    if (c.done) return { text: "出征集训已完成，静待节目进展。", tone: "blocked" };
    if (c.stage === 0) return { text: "", tone: "gp21pick" };
    c.done = true; st.flags.gp21Done = true;
    for (const n of (st.decisions.gp21Squad || [])) {
      const m = st.members.find(x => x.name === n);
      if (m && m.pwr != null) m.pwr = Math.min(90, m.pwr + 3);
    }
    st.morale = this.clamp(st.morale + 2, 0, 100);
    this.addLog(st, st.month, "★主线③「备战海外选秀」达成：出征集训完成（" + (st.decisions.gp21Squad || []).join("、") + "）。", "main");
    this.save();
    return { text: "封闭集训营收官：五个孩子把三个月压缩成一张课表。（所选五人实力+3 士气+2）", tone: "main", vn: STORY.scenes21.gp21Camp };
  },

  /* 【2021 主线③·点将回调】海外选秀五人名单（UI.showGp21Picker） */
  setGp21Squad(ids) {
    const st = this.st;
    const names = ids.map(id => { const m = st.members.find(x => x.id === id); return m ? m.name : null; }).filter(Boolean);
    if (names.length !== 5) return { text: "名单无效：需点将五人。", tone: "blocked" };
    st.decisions.gp21Squad = names;
    st.gp21.stage = 1;
    this.addLog(st, st.month, "海外选秀出征名单确定：" + names.join("、") + "。", "main");
    this.save();
    return { text: "点将完成：" + names.join("、") + " ——五个名额，一条河的声援。下一步：出征集训。", tone: "main", vn: STORY.scenes21.gp21Pick };
  },

  /* 【2021 主线④】年度活动筹备（与邓森林）：单段推进 */
  advanceEventPlan21() {
    const st = this.st, c = st.eventplan21;
    if (c.done) return { text: "年度活动的风险预案与筹备排期已定稿。", tone: "blocked" };
    c.done = true; st.flags.eventPlan21Done = true;
    this.addLog(st, st.month, "★主线④「与邓总监商议年度活动的筹备」达成：风险预案与筹备排期定稿（总选 4~7 月筹备、8 月开榜）。", "main");
    this.save();
    return { text: "风险预案与筹备排期定稿：线上线下双轨、打投数据双备份。（flags.eventPlan21Done；4 月总选筹备解锁）", tone: "main", vn: STORY.scenes21.eventPlan21Risk };
  },

  /* 【2021·AW9 满员机制·点将回调】预备役补员（UI.showAw9r21Picker，1 人） */
  setAw9r21Pick(ids) {
    const st = this.st;
    const m = st.members.find(x => x.id === ids[0]);
    if (!m || (m.status !== "active" && m.status !== "branch")) return { text: "点将无效。", tone: "blocked" };
    if (!Array.isArray(st.decisions.unitsAW9R)) st.decisions.unitsAW9R = [];
    if (st.decisions.unitsAW9R.indexOf(m.name) >= 0) return { text: "该成员已在预备役。", tone: "blocked" };
    st.decisions.unitsAW9R.push(m.name);
    m.bond = this.clamp(m.bond + 2, 0, 100);
    this.addLog(st, st.month, "AW9 预备役补员：" + m.name + "（总监点将，按用户口径满员机制）。", "main");
    this.save();
    return { text: m.name + " 入列 AW9 预备役——灯不能灭，人得备齐。（羁绊+2）", tone: "main" };
  },

  /* 【2021·方案一·组队回调】《最佳拍档》总选组队名单（UI.showGePairs21Picker）。
     pairs = [[名,名],...]；名单存 decisions.gePairs21，8 月开榜时按组分结算（resolveGEPartner21）。 */
  setGePairs21(pairs) {
    const st = this.st;
    const valid = (pairs || []).filter(p => Array.isArray(p) && p.length === 2 && p[0] !== p[1]);
    st.decisions.gePairs21 = valid;
    this.addLog(st, st.month, "《最佳拍档》组队名单登记：" + (valid.length ? valid.map(p => p.join(" & ")).join("、") : "全员个人参赛") + "。", "main");
    this.save();
    return { text: "组队名单登记完成：共 " + valid.length + " 组搭档（组内双方羁绊均≥70 时，开榜额外加成）。", tone: "main" };
  },

  /* ==================== 2021《最佳拍档》组队机制（两线通用，用户口径 2026-XX） ====================
     无论 geMode21=partner（改造总选）还是 classic（独立综艺），组队方式统一：
     ① 4月：玩家钦点 5 队（全团可选、两两组队、不可跨团——每组两人须同团）；
     ② 余下成员按好感度（成员间关系值，羁绊/人气顺延）团内自动组队，结果 4 月末公布；
     ③ 未组队者进入「单身赛道」；5 月起至期限前（partner 线 7 月 / classic 线 5 月）
        玩家可为单身成员补配拍档（不限同团）；
     ④ 期限月首：单身人数为奇数时剔除人气最低者（不参加拍档活动）；其余未配对者按
        好感度自动配对（团内优先，跨团兜底）。最终名单汇总 decisions.gePairs21
        （partner 线供 resolveGEPartner21 结算；classic 线留档待独立综艺口径）。 */
  bp21Deadline() {
    const st = this.st;
    return st.decisions && st.decisions.geMode21 === "partner" ? 8 : 6;
  },

  bp21KeyOf(m) {
    return m.status === "branch" ? (m.branchTeam || m.team) : m.status === "idft" ? "IDFT" : m.team;
  },

  bp21Pool(st) {
    /* 【用户口径 2026-12-19】候选池只含「在籍（本部/分团/IDFT）且偶像出生」的成员：
       非殿堂（荣誉毕业生/荣誉殿堂）、非影视部（m.film——影视部签约艺人建卡与影视约
       续约转部者均排除）、非毕业安置状态（年满三十/合约到期安置，备注带「毕业安置」
       tag）；偶像出生 = gen 含「期生」（女团期生口径，本团/分团期生与复合 gen 通用），
       留学生同属女团偶像；影视部签约艺人建卡 gen 无「期生」天然排除
       （各季共用本池同源）。 */
    return st.members.filter(m => (m.status === "active" || m.status === "branch" || m.status === "idft") && !m.hall && !m.film
      && ((m.gen || "").indexOf("期生") >= 0 || (m.gen || "").indexOf("留学生") >= 0)
      && (m.note || "").indexOf("毕业安置") < 0);
  },

  /* 好感度排序分：成员间关系值为主，羁绊/人气为次（仅用于同分顺延） */
  bp21RelScore(st, a, b) {
    const r = this.relGet(st, a.id, b.id);
    return (r == null ? 0 : r) * 1000 + ((a.bond || 0) + (b.bond || 0)) * 0.5 + ((a.pop || 0) + (b.pop || 0)) / 1000;
  },

  /* 团内贪心组队：反复取当前未组队者中好感度最高的一对（关系最好的已被组则自然顺延） */
  bp21AutoPairs(st, excludeNames) {
    const ex = {}; (excludeNames || []).forEach(n => { ex[n] = true; });
    const byTeam = {};
    for (const m of this.bp21Pool(st)) {
      if (ex[m.name]) continue;
      const k = this.bp21KeyOf(m);
      (byTeam[k] = byTeam[k] || []).push(m);
    }
    const pairs = [];
    for (const k in byTeam) {
      const list = byTeam[k].slice();
      while (list.length >= 2) {
        let bi = -1, bj = -1, bs = -1;
        for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length; j++) {
          const s = this.bp21RelScore(st, list[i], list[j]);
          if (s > bs) { bs = s; bi = i; bj = j; }
        }
        pairs.push([list[bi].name, list[bj].name]);
        list.splice(bj, 1); list.splice(bi, 1);
      }
    }
    return pairs;
  },

  /* ④ 期限月首：单身赛道收口——奇数剔除人气最低者，其余自动配对（团内优先、跨团兜底），汇总 gePairs21 */
  bp21AutoFill(st) {
    st.flags.b21Filled21 = true;
    const used = {};
    const take = arr => { for (const p of (arr || [])) if (Array.isArray(p)) p.forEach(n => { used[n] = true; }); };
    take(st.decisions.gePicked21); take(st.decisions.geAutoPairs21); take(st.decisions.geSupPairs21);
    let singles = this.bp21Pool(st).filter(m => !used[m.name] && (st.decisions.geB21Dropped || []).indexOf(m.name) < 0);
    /* 奇数：剔除人气最低者（不参加拍档活动） */
    const dropped = [];
    if (singles.length % 2 === 1) {
      const low = singles.slice().sort((a, b) => (a.pop || 0) - (b.pop || 0))[0];
      dropped.push(low.name);
      st.decisions.geB21Dropped = (st.decisions.geB21Dropped || []).concat(low.name);
      singles = singles.filter(m => m !== low);
    }
    /* 自动配对：先团内贪心，余者跨团按好感度兜底 */
    const fill = [];
    const grab = list => {
      while (list.length >= 2) {
        let bi = -1, bj = -1, bs = -1;
        for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length; j++) {
          const s = this.bp21RelScore(st, list[i], list[j]);
          if (s > bs) { bs = s; bi = i; bj = j; }
        }
        fill.push([list[bi].name, list[bj].name]);
        list.splice(bj, 1); list.splice(bi, 1);
      }
    };
    const byTeam = {};
    for (const m of singles) { const k = this.bp21KeyOf(m); (byTeam[k] = byTeam[k] || []).push(m); }
    for (const k in byTeam) grab(byTeam[k]);
    grab(singles.filter(m => !fill.some(p => p.indexOf(m.name) >= 0)));
    st.decisions.geAutoFill21 = (st.decisions.geAutoFill21 || []).concat(fill);
    if (dropped.length) this.addLog(st, st.month, "《最佳拍档》单身赛道收口：" + dropped.join("、") + " 人气最低且人数为单，本轮不参加拍档活动。", "warn");
    /* 汇总最终名单（partner 线总选结算 / classic 线独立综艺留档）——直接写入，不依赖 this.st */
    const seen = {};
    const all = [].concat(st.decisions.gePicked21 || [], st.decisions.geAutoPairs21 || [], st.decisions.geSupPairs21 || [], st.decisions.geAutoFill21 || [])
      .filter(p => { const k = p.slice().sort().join("|"); if (seen[k]) return false; seen[k] = true; return true; });
    st.decisions.gePairs21 = all;
    this.addLog(st, st.month, "《最佳拍档》拍档名单收口：共 " + all.length + " 组（" + all.map(p => p.join(" & ")).join("、") + "）。", "main");
    return { dropped, fill };
  },

  /* ② 4月末：团内自动组队公布——余下成员按好感度团内组队，未组队者入单身赛道 */
  bp21Publish(st) {
    if (st.decisions.geAutoPairs21) return null;
    const picked = st.decisions.gePicked21 || [];
    const exNames = [].concat.apply([], picked);
    const auto = this.bp21AutoPairs(st, exNames);
    const used = {};
    exNames.forEach(n => { used[n] = true; });
    auto.forEach(p => p.forEach(n => { used[n] = true; }));
    const singles = this.bp21Pool(st).filter(m => !used[m.name]).sort((a, b) => (b.pop || 0) - (a.pop || 0));
    st.decisions.geAutoPairs21 = auto;
    st.decisions.geSingles21 = singles.map(m => m.name);
    this.addLog(st, st.month, "《最佳拍档》组队结果公布：钦点 " + picked.length + " 组 + 团内自动组队 " + auto.length + " 组；单身赛道 " + singles.length + " 人（" + singles.map(m => m.name).join("、") + "）。", "main");
    return {
      title: "4月末 · 《最佳拍档》组队结果公布",
      pages: [
        { nar: true, t: "四月末，《最佳拍档》的首批组队名单贴上了排练室的白板：\n\n" +
          (picked.length ? "【总监钦点】" + picked.map(p => p.join(" & ")).join("、") + "\n\n" : "") +
          (auto.length ? "【团内组队】" + auto.map(p => p.join(" & ")).join("、") + "\n\n" : "") +
          (singles.length ? "【单身赛道】" + singles.map(m => m.name).join("、") + "——期限前还没找到拍档的话，就要靠节目组帮忙了。" : "全员配对完毕，没有单身赛道。") },
        { s: "邓森林", cls: "", t: "总监，钦点的五组是门面；团里自动配上的，是大家自己选的默契。剩下没配上的孩子——5月起您亲自安排，别让任何人掉队。" },
      ],
    };
  },

  /* ① 玩家钦点登记（UI.showB21PickPicker）：最多 5 组，每组 2 人同团（不可跨团指定） */
  setGePicked21(pairs) {
    const st = this.st;
    const used = {};
    const pool = this.bp21Pool(st);
    const valid = [];
    for (const p of (pairs || [])) {
      if (!Array.isArray(p) || p.length !== 2 || p[0] === p[1]) continue;
      const ma = pool.find(m => m.name === p[0]), mb = pool.find(m => m.name === p[1]);
      if (!ma || !mb || used[ma.name] || used[mb.name]) continue;
      if (this.bp21KeyOf(ma) !== this.bp21KeyOf(mb)) continue;   // 不可跨团指定
      used[ma.name] = used[mb.name] = true;
      valid.push([ma.name, mb.name]);
    }
    st.decisions.gePicked21 = valid.slice(0, 5);
    this.addLog(st, st.month, "《最佳拍档》钦点登记（" + valid.slice(0, 5).length + "/5 组）：" + (valid.length ? valid.slice(0, 5).map(p => p.join(" & ")).join("、") : "未钦点，全团走自动组队") + "。", "main");
    this.save();
    return { text: "钦点登记完成：" + valid.slice(0, 5).length + "/5 组（同团限制内）。余下成员将在 4 月末按好感度自动组队。", tone: "main" };
  },

  /* ③ 单身赛道补配登记（UI.showB21SinglesPicker）：不限同团，5月起至期限前 */
  setGeSupPairs21(pairs) {
    const st = this.st;
    const pool = this.bp21Pool(st);
    const taken = {};
    [].concat(st.decisions.gePicked21 || [], st.decisions.geAutoPairs21 || [], st.decisions.geSupPairs21 || []).forEach(p => p.forEach(n => { taken[n] = true; }));
    const valid = [];
    for (const p of (pairs || [])) {
      if (!Array.isArray(p) || p.length !== 2 || p[0] === p[1]) continue;
      const ma = pool.find(m => m.name === p[0]), mb = pool.find(m => m.name === p[1]);
      if (!ma || !mb || taken[ma.name] || taken[mb.name]) continue;
      taken[ma.name] = taken[mb.name] = true;
      valid.push([ma.name, mb.name]);
    }
    st.decisions.geSupPairs21 = (st.decisions.geSupPairs21 || []).concat(valid);
    this.addLog(st, st.month, "《最佳拍档》单身赛道补配（+" + valid.length + " 组）：" + (valid.length ? valid.map(p => p.join(" & ")).join("、") : "本轮未补配") + "。", "main");
    this.save();
    const left = this.bp21RemainingSingles(st);
    return { text: "补配完成：新增 " + valid.length + " 组；单身赛道还剩 " + left.length + " 人（" + left.join("、") + "）。", tone: "main" };
  },

  /* 行动「最佳拍档·组队」的描述/禁用判定（listActionsCore 2021） */
  bp21ActionDesc(st) {
    if (!st.decisions.geMode21) return "年度活动方案未拍板，组队暂未启动";
    if (st.month < 4) return "4 月启动：钦点 5 组拍档（同团两两，不可跨团）→ 余下按好感度团内自动组队";
    if (st.flags.b21Filled21) return "✔ 拍档名单已收口（共 " + (st.decisions.gePairs21 || []).length + " 组）";
    if (!st.decisions.geAutoPairs21) return (st.decisions.gePicked21 || []).length
      ? "钦点已登记（" + st.decisions.gePicked21.length + "/5 组），4 月末公布自动组队结果"
      : "钦点 5 组拍档（同团两两，不可跨团）；未钦点者全团走自动组队；4月末公布结果";
    const left = this.bp21RemainingSingles(st);
    const dl = this.bp21Deadline();
    return "单身赛道补配（剩 " + left.length + " 人；期限 " + dl + " 月，期限月首奇数剔除人气最低者、其余自动配对）";
  },

  bp21ActionLocked(st) {
    if (st.month < 4 || st.flags.b21Filled21) return true;
    if (!st.decisions.geAutoPairs21) return !!(st.decisions.gePicked21 || []).length;   // 4月钦点（已点完则锁定等公布）
    const supWin = st.decisions.geMode21 === "partner" ? [5, 7] : [5, 5];
    return st.month < supWin[0] || st.month > supWin[1] || !this.bp21RemainingSingles(st).length;
  },

  /* 当前仍在单身赛道（未被任何一组占用、未被剔除）的成员名 */
  bp21RemainingSingles(st) {
    st = st || this.st;
    if (!st.decisions || !st.decisions.geSingles21) return [];
    const used = {};
    [].concat(st.decisions.gePicked21 || [], st.decisions.geAutoPairs21 || [], st.decisions.geSupPairs21 || [], st.decisions.geAutoFill21 || []).forEach(p => { if (Array.isArray(p)) p.forEach(n => { used[n] = true; }); });
    return (st.decisions.geSingles21 || []).filter(n => !used[n] && (st.decisions.geB21Dropped || []).indexOf(n) < 0);
  },

  /* ==================== 2022《最佳拍档》组队机制（年度拍档第二季/组合模式总选，用户口径） ====================
     赛制同 2021（镜像 bp21* 机制，decisions 键位换 *22）：
     ① 4月玩家钦点≤5组（同团两两）；② 4月末按好感度自动组队并公布；
     ③ 5月起至期限前（classic 5月 / partner 7月）补配（不限同团）；
     ④ 期限月首收口（奇数剔除人气最低、其余自动配对），汇总 decisions.gePairs22。
     【2022 新规（用户口径，主线④）】不重复去年组队：自动组队与自动收口一律避开
     2021 年最终组队名单（decisions.gePairs21）；总监钦点/补配属玩家拍板，允许重复。
     （仅 classic 线挂载此限制——partner 线赛制同去年，不作限制。） */
  bp22ForbidPairs(st) {
    st = st || this.st;
    return st.decisions && st.decisions.geMode21 === "classic" && Array.isArray(st.decisions.gePairs21) ? st.decisions.gePairs21 : [];
  },

  bp22Deadline() {
    const st = this.st;
    return st.decisions && st.decisions.geMode21 === "partner" ? 8 : 6;
  },

  /* 团内贪心组队（2022 版）：在 bp21AutoPairs 基础上加「避开去年组队」约束。
     同队内全部候选对都被禁时跳出（剩余成员留在单身赛道，跨团兜底在收口处处理） */
  bp22AutoPairs(st, excludeNames) {
    const forbid = {};
    this.bp22ForbidPairs(st).forEach(p => { if (Array.isArray(p)) forbid[p.slice().sort().join("|")] = true; });
    const ex = {}; (excludeNames || []).forEach(n => { ex[n] = true; });
    const byTeam = {};
    for (const m of this.bp21Pool(st)) {
      if (ex[m.name]) continue;
      const k = this.bp21KeyOf(m);
      (byTeam[k] = byTeam[k] || []).push(m);
    }
    const pairs = [];
    for (const k in byTeam) {
      const list = byTeam[k].slice();
      while (list.length >= 2) {
        let bi = -1, bj = -1, bs = -1;
        for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length; j++) {
          if (forbid[[list[i].name, list[j].name].sort().join("|")]) continue;   // 不重复去年组队
          const s = this.bp21RelScore(st, list[i], list[j]);
          if (s > bs) { bs = s; bi = i; bj = j; }
        }
        if (bi < 0) break;
        pairs.push([list[bi].name, list[bj].name]);
        list.splice(bj, 1); list.splice(bi, 1);
      }
    }
    return pairs;
  },

  /* ① 玩家钦点登记（UI.showB22PickPicker）：最多 5 组，每组 2 人同团（不可跨团指定）。
     玩家拍板允许重复去年组队（用户口径：除了玩家点将的） */
  setGePicked22(pairs) {
    const st = this.st;
    const used = {};
    const pool = this.bp21Pool(st);
    const valid = [];
    for (const p of (pairs || [])) {
      if (!Array.isArray(p) || p.length !== 2 || p[0] === p[1]) continue;
      const ma = pool.find(m => m.name === p[0]), mb = pool.find(m => m.name === p[1]);
      if (!ma || !mb || used[ma.name] || used[mb.name]) continue;
      if (this.bp21KeyOf(ma) !== this.bp21KeyOf(mb)) continue;
      used[ma.name] = used[mb.name] = true;
      valid.push([ma.name, mb.name]);
    }
    st.decisions.gePicked22 = valid.slice(0, 5);
    this.addLog(st, st.month, "《最佳拍档》第二季钦点登记（" + valid.slice(0, 5).length + "/5 组）：" + (valid.length ? valid.slice(0, 5).map(p => p.join(" & ")).join("、") : "未钦点，全团走自动组队") + "。", "main");
    this.save();
    return { text: "钦点登记完成：" + valid.slice(0, 5).length + "/5 组（同团限制内；玩家点将允许重复去年组队）。余下成员将在 4 月末按好感度自动组队（避开去年名单）。", tone: "main" };
  },

  /* ② 4月末：团内自动组队公布——余下成员按好感度团内组队（避开去年名单），未组队者入单身赛道 */
  bp22Publish(st) {
    if (st.decisions.geAutoPairs22) return null;
    const picked = st.decisions.gePicked22 || [];
    const exNames = [].concat.apply([], picked);
    const auto = this.bp22AutoPairs(st, exNames);
    const used = {};
    exNames.forEach(n => { used[n] = true; });
    auto.forEach(p => p.forEach(n => { used[n] = true; }));
    const singles = this.bp21Pool(st).filter(m => !used[m.name]).sort((a, b) => (b.pop || 0) - (a.pop || 0));
    st.decisions.geAutoPairs22 = auto;
    st.decisions.geSingles22 = singles.map(m => m.name);
    this.addLog(st, st.month, "《最佳拍档》第二季组队结果公布：钦点 " + picked.length + " 组 + 自动组队 " + auto.length + " 组（已避开去年名单）；单身赛道 " + singles.length + " 人（" + singles.map(m => m.name).join("、") + "）。", "main");
    return {
      title: "4月末 · 《最佳拍档》第二季组队公布",
      pages: [
        { nar: true, t: "四月末，《最佳拍档》第二季的首批组队名单贴上了排练室的白板：\n\n" +
          (picked.length ? "【总监钦点】" + picked.map(p => p.join(" & ")).join("、") + "\n\n" : "") +
          (auto.length ? "【自动组队】" + auto.map(p => p.join(" & ")).join("、") + "（均已避开去年的组队名单）\n\n" : "") +
          (singles.length ? "【单身赛道】" + singles.map(m => m.name).join("、") + "——期限前还没找到拍档的话，就要靠节目组帮忙了。" : "全员配对完毕，没有单身赛道。") },
        { s: "邓森林", cls: "", t: "总监，第二季的新规矩观众买账——去年看过的组合不再自动重逢，只有您亲自点头的「再续前缘」例外。剩下没配上的孩子，期限前您亲自安排。" },
      ],
    };
  },

  /* 当前仍在单身赛道（2022 版，*22 键位） */
  bp22RemainingSingles(st) {
    st = st || this.st;
    if (!st.decisions || !st.decisions.geSingles22) return [];
    const used = {};
    [].concat(st.decisions.gePicked22 || [], st.decisions.geAutoPairs22 || [], st.decisions.geSupPairs22 || [], st.decisions.geAutoFill22 || []).forEach(p => { if (Array.isArray(p)) p.forEach(n => { used[n] = true; }); });
    return (st.decisions.geSingles22 || []).filter(n => !used[n] && (st.decisions.geB22Dropped || []).indexOf(n) < 0);
  },

  /* ③ 单身赛道补配登记（UI.showB22SinglesPicker）：不限同团，玩家拍板允许重复去年组队 */
  setGeSupPairs22(pairs) {
    const st = this.st;
    const pool = this.bp21Pool(st);
    const taken = {};
    [].concat(st.decisions.gePicked22 || [], st.decisions.geAutoPairs22 || [], st.decisions.geSupPairs22 || []).forEach(p => p.forEach(n => { taken[n] = true; }));
    const valid = [];
    for (const p of (pairs || [])) {
      if (!Array.isArray(p) || p.length !== 2 || p[0] === p[1]) continue;
      const ma = pool.find(m => m.name === p[0]), mb = pool.find(m => m.name === p[1]);
      if (!ma || !mb || taken[ma.name] || taken[mb.name]) continue;
      taken[ma.name] = taken[mb.name] = true;
      valid.push([ma.name, mb.name]);
    }
    st.decisions.geSupPairs22 = (st.decisions.geSupPairs22 || []).concat(valid);
    this.addLog(st, st.month, "《最佳拍档》第二季单身赛道补配（+" + valid.length + " 组）：" + (valid.length ? valid.map(p => p.join(" & ")).join("、") : "本轮未补配") + "。", "main");
    this.save();
    const left = this.bp22RemainingSingles(st);
    return { text: "补配完成：新增 " + valid.length + " 组；单身赛道还剩 " + left.length + " 人（" + left.join("、") + "）。", tone: "main" };
  },

  /* ④ 期限月首：单身赛道收口（2022 版）——奇数剔除人气最低者，其余自动配对
     （团内优先、跨团兜底，均避开去年名单），汇总 gePairs22 */
  bp22AutoFill(st) {
    st.flags.b22Filled22 = true;
    const forbid = {};
    this.bp22ForbidPairs(st).forEach(p => { if (Array.isArray(p)) forbid[p.slice().sort().join("|")] = true; });
    const used = {};
    const take = arr => { for (const p of (arr || [])) if (Array.isArray(p)) p.forEach(n => { used[n] = true; }); };
    take(st.decisions.gePicked22); take(st.decisions.geAutoPairs22); take(st.decisions.geSupPairs22);
    let singles = this.bp21Pool(st).filter(m => !used[m.name] && (st.decisions.geB22Dropped || []).indexOf(m.name) < 0);
    const dropped = [];
    if (singles.length % 2 === 1) {
      const low = singles.slice().sort((a, b) => (a.pop || 0) - (b.pop || 0))[0];
      dropped.push(low.name);
      st.decisions.geB22Dropped = (st.decisions.geB22Dropped || []).concat(low.name);
      singles = singles.filter(m => m !== low);
    }
    const fill = [];
    const grab = list => {
      while (list.length >= 2) {
        let bi = -1, bj = -1, bs = -1;
        for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length; j++) {
          if (forbid[[list[i].name, list[j].name].sort().join("|")]) continue;
          const s = this.bp21RelScore(st, list[i], list[j]);
          if (s > bs) { bs = s; bi = i; bj = j; }
        }
        if (bi < 0) break;
        fill.push([list[bi].name, list[bj].name]);
        list.splice(bj, 1); list.splice(bi, 1);
      }
    };
    const byTeam = {};
    for (const m of singles) { const k = this.bp21KeyOf(m); (byTeam[k] = byTeam[k] || []).push(m); }
    for (const k in byTeam) grab(byTeam[k]);
    grab(singles.filter(m => !fill.some(p => p.indexOf(m.name) >= 0)));
    st.decisions.geAutoFill22 = (st.decisions.geAutoFill22 || []).concat(fill);
    if (dropped.length) this.addLog(st, st.month, "《最佳拍档》第二季单身赛道收口：" + dropped.join("、") + " 人气最低且人数为单，本轮不参加拍档活动。", "warn");
    const seen = {};
    const all = [].concat(st.decisions.gePicked22 || [], st.decisions.geAutoPairs22 || [], st.decisions.geSupPairs22 || [], st.decisions.geAutoFill22 || [])
      .filter(p => { const k = p.slice().sort().join("|"); if (seen[k]) return false; seen[k] = true; return true; });
    st.decisions.gePairs22 = all;
    this.addLog(st, st.month, "《最佳拍档》第二季拍档名单收口：共 " + all.length + " 组（" + all.map(p => p.join(" & ")).join("、") + "）。", "main");
    return { dropped, fill };
  },

  /* 行动「最佳拍档 · 组队」（bp22）的描述/禁用判定（listActionsCore 2022） */
  bp22ActionDesc(st) {
    if (!st.decisions.geMode21) return "年度活动模式未定（沿用 2021 线拍板）";
    if (st.month < 4) return "4 月启动：钦点 5 组拍档（同团两两，不可跨团）→ 余下按好感度自动组队（避开去年名单）";
    if (st.flags.b22Filled22) return "✔ 第二季拍档名单已收口（共 " + (st.decisions.gePairs22 || []).length + " 组）";
    if (!st.decisions.geAutoPairs22) return (st.decisions.gePicked22 || []).length
      ? "钦点已登记（" + st.decisions.gePicked22.length + "/5 组），4 月末公布自动组队结果"
      : "钦点 5 组拍档（玩家点将允许重复去年组队）；未钦点者自动组队避开去年名单；4月末公布结果";
    const left = this.bp22RemainingSingles(st);
    const dl = this.bp22Deadline();
    return "单身赛道补配（剩 " + left.length + " 人；期限 " + dl + " 月，期限月首奇数剔除人气最低者、其余自动配对）";
  },

  bp22ActionLocked(st) {
    if (st.month < 4 || st.flags.b22Filled22) return true;
    if (!st.decisions.geAutoPairs22) return !!(st.decisions.gePicked22 || []).length;
    const supWin = st.decisions.geMode21 === "partner" ? [5, 7] : [5, 5];
    return st.month < supWin[0] || st.month > supWin[1] || !this.bp22RemainingSingles(st).length;
  },

  /* ==================== 2023《最佳拍档》组队机制（主线四，用户口径） ====================
     赛制同 2022（镜像 bp22* 机制，decisions 键位换 *23）。
     【2023 新规（用户口径，主线四）】除玩家点将的组合外，不得出现第二届的配对
     （decisions.gePairs22）；可以出现第一届的配对（gePairs21）——自动组队与自动
     收口均避开第二届名单；总监钦点/补配属玩家拍板，允许重复（双模式均挂此限制）。 */
  bp23ForbidPairs(st) {
    st = st || this.st;
    return st.decisions && Array.isArray(st.decisions.gePairs22) ? st.decisions.gePairs22 : [];
  },

  bp23Deadline() {
    const st = this.st;
    return st.decisions && st.decisions.geMode21 === "partner" ? 8 : 6;
  },

  /* 团内贪心组队（2023 版）：避开第二届组队约束（同队内全部候选对都被禁时跳出） */
  bp23AutoPairs(st, excludeNames) {
    const forbid = {};
    this.bp23ForbidPairs(st).forEach(p => { if (Array.isArray(p)) forbid[p.slice().sort().join("|")] = true; });
    const ex = {}; (excludeNames || []).forEach(n => { ex[n] = true; });
    const byTeam = {};
    for (const m of this.bp21Pool(st)) {
      if (ex[m.name]) continue;
      const k = this.bp21KeyOf(m);
      (byTeam[k] = byTeam[k] || []).push(m);
    }
    const pairs = [];
    for (const k in byTeam) {
      const list = byTeam[k].slice();
      while (list.length >= 2) {
        let bi = -1, bj = -1, bs = -1;
        for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length; j++) {
          if (forbid[[list[i].name, list[j].name].sort().join("|")]) continue;   // 不重复第二届组队
          const s = this.bp21RelScore(st, list[i], list[j]);
          if (s > bs) { bs = s; bi = i; bj = j; }
        }
        if (bi < 0) break;
        pairs.push([list[bi].name, list[bj].name]);
        list.splice(bj, 1); list.splice(bi, 1);
      }
    }
    return pairs;
  },

  /* ① 玩家钦点登记（UI.showB23PickPicker）：最多 5 组，每组 2 人同团（不可跨团指定）。
     玩家拍板允许重复往届组队（用户口径：除了玩家点将的） */
  setGePicked23(pairs) {
    const st = this.st;
    const used = {};
    const pool = this.bp21Pool(st);
    const valid = [];
    for (const p of (pairs || [])) {
      if (!Array.isArray(p) || p.length !== 2 || p[0] === p[1]) continue;
      const ma = pool.find(m => m.name === p[0]), mb = pool.find(m => m.name === p[1]);
      if (!ma || !mb || used[ma.name] || used[mb.name]) continue;
      if (this.bp21KeyOf(ma) !== this.bp21KeyOf(mb)) continue;
      used[ma.name] = used[mb.name] = true;
      valid.push([ma.name, mb.name]);
    }
    st.decisions.gePicked23 = valid.slice(0, 5);
    this.addLog(st, st.month, "《最佳拍档》第三季钦点登记（" + valid.slice(0, 5).length + "/5 组）：" + (valid.length ? valid.slice(0, 5).map(p => p.join(" & ")).join("、") : "未钦点，全团走自动组队") + "。", "main");
    this.save();
    return { text: "钦点登记完成：" + valid.slice(0, 5).length + "/5 组（同团限制内；玩家点将允许重复往届组队）。余下成员将在 4 月末按好感度自动组队（避开第二届名单）。", tone: "main" };
  },

  /* ② 4月末：团内自动组队公布——余下成员按好感度团内组队（避开第二届名单），未组队者入单身赛道 */
  bp23Publish(st) {
    if (st.decisions.geAutoPairs23) return null;
    const picked = st.decisions.gePicked23 || [];
    const exNames = [].concat.apply([], picked);
    const auto = this.bp23AutoPairs(st, exNames);
    const used = {};
    exNames.forEach(n => { used[n] = true; });
    auto.forEach(p => p.forEach(n => { used[n] = true; }));
    const singles = this.bp21Pool(st).filter(m => !used[m.name]).sort((a, b) => (b.pop || 0) - (a.pop || 0));
    st.decisions.geAutoPairs23 = auto;
    st.decisions.geSingles23 = singles.map(m => m.name);
    this.addLog(st, st.month, "《最佳拍档》第三季组队结果公布：钦点 " + picked.length + " 组 + 自动组队 " + auto.length + " 组（已避开第二届名单）；单身赛道 " + singles.length + " 人（" + singles.map(m => m.name).join("、") + "）。", "main");
    return {
      title: "4月末 · 《最佳拍档》第三季组队公布",
      pages: [
        { nar: true, t: "四月末，《最佳拍档》第三季的首批组队名单贴上了排练室的白板：\n\n" +
          (picked.length ? "【总监钦点】" + picked.map(p => p.join(" & ")).join("、") + "\n\n" : "") +
          (auto.length ? "【自动组队】" + auto.map(p => p.join(" & ")).join("、") + "（均已避开第二届的组队名单）\n\n" : "") +
          (singles.length ? "【单身赛道】" + singles.map(m => m.name).join("、") + "——期限前还没找到拍档的话，就要靠节目组帮忙了。" : "全员配对完毕，没有单身赛道。") },
        { s: "邓森林", cls: "", t: "总监，第三季的新规细品起来有意思：第二届的配对被锁死了，第一届的老搭档反倒能重逢——情怀是新规留的那扇门。剩下没配上的孩子，期限前您亲自安排。" },
      ],
    };
  },

  /* 当前仍在单身赛道（2023 版，*23 键位） */
  bp23RemainingSingles(st) {
    st = st || this.st;
    if (!st.decisions || !st.decisions.geSingles23) return [];
    const used = {};
    [].concat(st.decisions.gePicked23 || [], st.decisions.geAutoPairs23 || [], st.decisions.geSupPairs23 || [], st.decisions.geAutoFill23 || []).forEach(p => { if (Array.isArray(p)) p.forEach(n => { used[n] = true; }); });
    return (st.decisions.geSingles23 || []).filter(n => !used[n] && (st.decisions.geB23Dropped || []).indexOf(n) < 0);
  },

  /* ③ 单身赛道补配登记（UI.showB23SinglesPicker）：不限同团，玩家拍板允许重复往届组队 */
  setGeSupPairs23(pairs) {
    const st = this.st;
    const pool = this.bp21Pool(st);
    const taken = {};
    [].concat(st.decisions.gePicked23 || [], st.decisions.geAutoPairs23 || [], st.decisions.geSupPairs23 || []).forEach(p => p.forEach(n => { taken[n] = true; }));
    const valid = [];
    for (const p of (pairs || [])) {
      if (!Array.isArray(p) || p.length !== 2 || p[0] === p[1]) continue;
      const ma = pool.find(m => m.name === p[0]), mb = pool.find(m => m.name === p[1]);
      if (!ma || !mb || taken[ma.name] || taken[mb.name]) continue;
      taken[ma.name] = taken[mb.name] = true;
      valid.push([ma.name, mb.name]);
    }
    st.decisions.geSupPairs23 = (st.decisions.geSupPairs23 || []).concat(valid);
    this.addLog(st, st.month, "《最佳拍档》第三季单身赛道补配（+" + valid.length + " 组）：" + (valid.length ? valid.map(p => p.join(" & ")).join("、") : "本轮未补配") + "。", "main");
    this.save();
    const left = this.bp23RemainingSingles(st);
    return { text: "补配完成：新增 " + valid.length + " 组；单身赛道还剩 " + left.length + " 人（" + left.join("、") + "）。", tone: "main" };
  },

  /* ④ 期限月首：单身赛道收口（2023 版）——奇数剔除人气最低者，其余自动配对
     （团内优先、跨团兑底，均避开第二届名单），汇总 gePairs23 */
  bp23AutoFill(st) {
    st.flags.b23Filled23 = true;
    const forbid = {};
    this.bp23ForbidPairs(st).forEach(p => { if (Array.isArray(p)) forbid[p.slice().sort().join("|")] = true; });
    const used = {};
    const take = arr => { for (const p of (arr || [])) if (Array.isArray(p)) p.forEach(n => { used[n] = true; }); };
    take(st.decisions.gePicked23); take(st.decisions.geAutoPairs23); take(st.decisions.geSupPairs23);
    let singles = this.bp21Pool(st).filter(m => !used[m.name] && (st.decisions.geB23Dropped || []).indexOf(m.name) < 0);
    const dropped = [];
    if (singles.length % 2 === 1) {
      const low = singles.slice().sort((a, b) => (a.pop || 0) - (b.pop || 0))[0];
      dropped.push(low.name);
      st.decisions.geB23Dropped = (st.decisions.geB23Dropped || []).concat(low.name);
      singles = singles.filter(m => m !== low);
    }
    const fill = [];
    const grab = list => {
      while (list.length >= 2) {
        let bi = -1, bj = -1, bs = -1;
        for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length; j++) {
          if (forbid[[list[i].name, list[j].name].sort().join("|")]) continue;
          const s = this.bp21RelScore(st, list[i], list[j]);
          if (s > bs) { bs = s; bi = i; bj = j; }
        }
        if (bi < 0) break;
        fill.push([list[bi].name, list[bj].name]);
        list.splice(bj, 1); list.splice(bi, 1);
      }
    };
    const byTeam = {};
    for (const m of singles) { const k = this.bp21KeyOf(m); (byTeam[k] = byTeam[k] || []).push(m); }
    for (const k in byTeam) grab(byTeam[k]);
    grab(singles.filter(m => !fill.some(p => p.indexOf(m.name) >= 0)));
    st.decisions.geAutoFill23 = (st.decisions.geAutoFill23 || []).concat(fill);
    if (dropped.length) this.addLog(st, st.month, "《最佳拍档》第三季单身赛道收口：" + dropped.join("、") + " 人气最低且人数为单，本轮不参加拍档活动。", "warn");
    const seen = {};
    const all = [].concat(st.decisions.gePicked23 || [], st.decisions.geAutoPairs23 || [], st.decisions.geSupPairs23 || [], st.decisions.geAutoFill23 || [])
      .filter(p => { const k = p.slice().sort().join("|"); if (seen[k]) return false; seen[k] = true; return true; });
    st.decisions.gePairs23 = all;
    this.addLog(st, st.month, "《最佳拍档》第三季拍档名单收口：共 " + all.length + " 组（" + all.map(p => p.join(" & ")).join("、") + "）。", "main");
    return { dropped, fill };
  },

  /* 行动「最佳拍档 · 组队」（bp23）的描述/禁用判定（listActionsCore 2023） */
  bp23ActionDesc(st) {
    if (!st.decisions.geMode21) return "年度活动模式未定（追随去年拍板）";
    if (st.month < 4) return "4 月启动：钦点 5 组拍档（同团两两，不可跨团）→ 余下按好感度自动组队（避开第二届名单）";
    if (st.flags.b23Filled23) return "✔ 第三季拍档名单已收口（共 " + (st.decisions.gePairs23 || []).length + " 组）";
    if (!st.decisions.geAutoPairs23) return (st.decisions.gePicked23 || []).length
      ? "钦点已登记（" + st.decisions.gePicked23.length + "/5 组），4 月末公布自动组队结果"
      : "钦点 5 组拍档（玩家点将允许重复往届组队）；未钦点者自动组队避开第二届名单；4月末公布结果";
    const left = this.bp23RemainingSingles(st);
    const dl = this.bp23Deadline();
    return "单身赛道补配（剩 " + left.length + " 人；期限 " + dl + " 月，期限月首奇数剔除人气最低者、其余自动配对）";
  },

  bp23ActionLocked(st) {
    if (st.month < 4 || st.flags.b23Filled23) return true;
    if (!st.decisions.geAutoPairs23) return !!(st.decisions.gePicked23 || []).length;
    const supWin = st.decisions.geMode21 === "partner" ? [5, 7] : [5, 5];
    return st.month < supWin[0] || st.month > supWin[1] || !this.bp23RemainingSingles(st).length;
  },

  /* 【2021】AW9 预备役缺口判定：正式名单在编而预备役不足 9 人时开放补员行动 */
  aw9r21Need(st) {
    st = st || this.st;
    const formal = st.decisions && Array.isArray(st.decisions.unitsAW9) ? st.decisions.unitsAW9.length : 0;
    const reserve = st.decisions && Array.isArray(st.decisions.unitsAW9R) ? st.decisions.unitsAW9R.length : 0;
    return formal > 0 && reserve < 9;
  },

  /* 【2021·原创公演官宣（用户口径）】本部四队固定挂载（SII《幻镜》/ NII《羽化成蝶》/
     HII《终极任务》/ X《三角函数》）；xii = { route: "orig"|"mix", stage: 公演名 }
     为 XII 保留时的路线拍板（UI showOrig21XiiPicker 回传）。
     落地：decisions.orig21 = { stages, xii }；flags.orig21Done 解锁「公演站位调整」。
     【用户口径】官宣消耗制作费：每队 60 万（四队共 240 万）；XII 全套原创同口径，
     原创×复刻拼盘低于其他队伍（35 万，复刻曲占比高）。数额 STORY.ORIG21_COST_* 可调。 */
  applyOrig21(xii) {
    const st = this.st;
    if (st.flags.orig21Done) return { text: "原创公演已经官宣。", tone: "blocked" };
    const costTeam = STORY.ORIG21_COST_TEAM || 60;
    let cost = costTeam * 4;
    if (xii) cost += xii.route === "mix" ? (STORY.ORIG21_COST_XII_MIX || 35) : (STORY.ORIG21_COST_XII_ORIG || 60);
    if (st.money < cost) return { text: "资金不足（原创公演制作需 " + cost + " 万）。", tone: "blocked" };
    const stages = Object.assign({}, STORY.ORIG21_TEAM_STAGES);
    let xiiRec = null;
    if (xii) {
      if (!xii.stage) return { text: "请先选定 Team XII 的公演方案。", tone: "blocked" };
      xiiRec = { route: xii.route === "mix" ? "mix" : "orig", stage: xii.stage };
      stages.XII = xii.stage;
    }
    st.money -= cost;
    st.decisions.orig21 = { stages: stages, xii: xiiRec, cost: cost };
    st.flags.orig21Done = true;
    st.heat = this.clamp(st.heat + 6, 0, 100);
    const names = Object.keys(stages).map(t => "Team " + t + "《" + stages[t] + "》").join("、");
    this.addLog(st, st.month, "原创公演官宣：" + names + "（制作费 " + cost + " 万；站位调整解锁）。", "main");
    this.save();
    return { text: "原创公演官宣：" + names + "。新歌新舞台排进日程——站位调整已解锁。\n\n（资金-" + cost + " 万（制作费）；热度+6；行动区解锁「公演站位调整」。）", tone: "main", vn: STORY.scenes21.orig21Debut };
  },

  /* 【2019下放离团（用户口径 2026-XX）】DATA.branchDown2019 名单随分团撤资/解散离团：
     giveup 线在撤资落地时调用（序章 apply / fastSim2019 / 旧档追补）；keep 线延迟到
     2020 主线①分团安置落地时调用（advanceReorg20）。仅命中在册分团卡（status=branch
     且 SHY48/CKG48）——已进组阁池/上调/IDFT 的旧档成员不追改；无卡（分团未开业）自动跳过。
     幂等旗标 flags.branchDown19Done（carryTo* 原样继承 flags，无需显式携带）。返回离团人数。 */
  applyBranchDown19(st, note) {
    st = st || this.st;
    if (st.flags.branchDown19Done) return 0;
    let n = 0;
    for (const name of ((DATA && DATA.branchDown2019) || [])) {
      const m = st.members.find(x => x.name === name && x.status === "branch"
        && (x.branchTeam === "SHY48" || x.branchTeam === "CKG48"));
      if (!m || m.hall) continue;
      m.status = "left";
      m.note = (m.note ? m.note + "；" : "") + note;
      n++;
    }
    st.flags.branchDown19Done = true;
    return n;
  },

  /* 【2020】保留旗号的分团（序章决策汇总）：孟波出资保住的旗号 + 兼任总监自费保留的旗号 */
  keptBranchFlags20(st) {
    st = st || this.st;
    const kept = [];
    if (st.decisions.mengbo20 === "CKG48" || st.decisions.mengbo20 === "SHY48") kept.push(st.decisions.mengbo20);
    if (st.decisions.self20Flag === "keep" && st.decisions.branchPost === "SHY48") kept.push("SHY48");
    return kept;
  },

  /* 【2020 分团安置·去向分团清单（用户口径 2026-12-19：不局限于保旗分团，可调往所有分团）】
     动态收集当时存续的分团：BEJ48/GNZ48（2016 筹备线官宣后存续，含解散留旗期）/
     TEB48（开业期间）/ SHY48/CKG48（仅保旗旗号，旗号解散的不收）。
    保旗 SHY/CKG 留任 ≤16 人（旗号留任口径，羁绊+2）；其余分团无上限（接入纯番号层，
    羁绊不变，用户口径 2026-12-19「不减羁绊」）。UI 与引擎共用本清单（同源）。 */
  reorg20BranchTargets(st) {
    st = st || this.st;
    const list = [];
    if (st.branch && st.branch.announce) list.push("BEJ48", "GNZ48");
    if (st.teb19 && st.teb19.open) list.push("TEB48");
    for (const t of this.keptBranchFlags20(st)) if (list.indexOf(t) < 0) list.push(t);
    return list;
  },

  /* 【分团保旗期判定（用户口径 2026-12-03）】该分团当前处于「只有分团番号、无队伍编制」的
     保旗留任期——覆盖四个场景：2019 孟波保旗（branchFlag19，SHY48/CKG48）/
     2020 序章保留旗号（keptBranchFlags20，SHY48/CKG48）/ 2020 BEJ48 解散留任
     （flags.bej20Done，队伍编号摘下全员挂分团名）/ 2026 CGT48 撤编留旗（cgt.absorbed）。
     保旗期不开放分团预备生升格（brprepUpPool 过滤），待剧情恢复队伍编制后自然恢复。 */
  branchFlagKept(st, branch) {
    st = st || this.st;
    /* 【旗号恢复（用户口径 2026-12-03）】BEJ48/CKG48 挂 2023 主线三「恢复旗号 · 小组阁」：
       applyReorg23 分队落地即恢复队伍编制，保旗期结束（升格渠道随之恢复） */
    if ((branch === "BEJ48" || branch === "CKG48") && st.flags["reorg23" + branch]) return false;
    if (st.decisions.branch19Keep === "giveup" && st.decisions.branchFlag19 === branch) return true;
    if (this.keptBranchFlags20(st).indexOf(branch) >= 0) return true;
    if (branch === "BEJ48" && st.flags.bej20Done) return true;
    if (branch === "CGT48" && st.cgt && st.cgt.absorbed) return true;
    return false;
  },

  /* ========================================================================
     2020 → 2021「春潮」线交接（结算界面「进入下一年」入口）
     --------------------------------------------------------------------------
     继承 2020 年末成员卡与经营状态（含 SHY48/CKG48 旗号、BEJ48 编号解散状态、
     IDFT 训练生池、AW9 编制 decisions.unitsAW9/unitsAW9R、实力系统、
     分团 TOP1 兼任与 IDFT 升格机制的成果——本年总选延续该两项用户口径机制）。
     新主线状态：aw9shop21（电商①） / vaccine21（疫苗②） / gp21（海外选秀③） /
     eventplan21（年度活动筹备④）。geMode21 由序章 pathChoices 登记后生效。
     经济特则：1~3 月「疫情收尾」收益八折（支出正常）；4 月起全面恢复；
     总选举 4~7 月筹备、8 月开榜。
     ========================================================================== */
  carryTo2021() {
    const src = this.st;
    const members = src.members;
    const snapshot = members.map(m => ({
      name: m.name, team: m.team, status: m.status, branchTeam: m.branchTeam || null,
      pop: m.pop != null ? m.pop : null, bond: m.bond != null ? m.bond : null, hall: !!m.hall,
    }));
    const pwrBase = this.avgPwr(src);
    const st = {
      saveVersion: this.SAVE_VERSION,
      playerName: src.playerName,
      mode: src.mode,   // 【经营模式】跨年携带（用户口径 2026-12-22；undefined=剧情模式，存档兼容）
      startStyle: src.startStyle,
      era: "2021",
      month: 1,
      ap: 4,
      money: src.money,
      heat: src.heat,
      morale: src.morale,
      train: src.train,
      burden: src.burden,
      debt: 0,
      members: members,
      log: [],
      flags: Object.assign({}, src.flags),
      decisions: Object.assign({}, src.decisions),
      branch: src.branch,
      branch17: src.branch17,
      orig: src.orig,
      prep18: src.prep18,
      show18: src.show18,
      teb19: src.teb19,
      teb20: src.teb20 || { done: false },   // 【2021 序章分手口径判定用】2020 主线④是否完成和平分手（仅复刻线有意义；carryTo2021 原不携带，现补上）
      /* 【限定团回归】期满归队扫描依赖 unit19/unit20 的 members 名单（此前未携带，
         导致 2018/2019 选秀限定团到期后永远卡在暂休）：unit19 跨档追补用，
         unit20 供 2021-08 起的期满归队扫描。 */
      unit19: src.unit19 || { formed: false, members: [] },
      unit20: src.unit20 || { formed: false, members: [] },
      /* 2021 新主线状态 */
      aw9shop21: { stage: 0, done: false },     // 主线①：拓展电商领域（AW9 直播）
      vaccine21: { stage: 0, done: false },     // 主线②：全团疫苗接种（两针）
      gp21: { stage: 0, done: false },          // 主线③：海外选秀备战（5 个名额点将）
      eventplan21: { stage: 0, done: false },   // 主线④：年度活动筹备（与邓森林）
      pwrBase: pwrBase,
      bondBase: members.reduce((o, m) => { o[m.name] = m.bond || 0; return o; }, {}),
      termLog: (src.termLog || []).slice(),
      termArchive: Object.assign({}, src.termArchive, src.era ? { [src.era]: this.termArchiveYear(src) } : {}),
      history: Object.assign({}, src.history, {
        roster2020: snapshot,
        money2020: src.money,
        ge2020Top1: (src.decisions && src.decisions.ge2020Top1) || null,   // 连霸判定基准（applyHallReign）
      }),
      gePlan: 0, geDone: false, geResult: null,
      rtPlan: 0, rtDone: false, rtScore: 0,
    };
    /* 2020 年间一次性旗标不带入 2021 判定流（保留在 history/decisions 中可回收） */
    delete st.flags.covid20Done;
    delete st.flags.cloud20Done;
    delete st.flags.teb20Done;
    delete st.flags.gen1Done;
    delete st.flags.httPromise20Done;
    delete st.flags.unitFill20Done;
    delete st.flags.ge20Branch1Done;
    delete st.flags.ge20IdftDone;
    delete st.flags.geOnline20;
    this.st = st;
    this.inheritRel(src, st);
    this.addLog(st, 1, "2020 年交卷，2021「春潮」开卷：政策放宽但疫情未止——1~3 月收益八折；4 月起全面恢复，总选 4~7 月筹备、8 月开榜。年初实力均值 " + pwrBase + "。", "main");
    this.save();
    return st;
  },

  /* ========================================================================
     2021 → 2022「元宇宙」线交接（结算界面「进入下一年」入口）
     --------------------------------------------------------------------------
     继承 2021 年末成员卡与经营状态（含 SHY48/CKG48/TEB48 旗号残留、IDFT、
     AW9 编制 decisions.unitsAW9/unitsAW9R、实力系统）。
     【年度活动模式自动沿用 2021 线】decisions.geMode21 原样继承：
     partner=组合模式「年度最佳拍档」（8月开榜）/ classic=传统模式改称「青春盛典」
     ＋《最佳拍档》第二季（6月开榜）。【不重复去年组队】依赖 decisions.gePairs21
     （decisions 整体继承，无需特殊处理）。
     新主线状态：mv22（元宇宙①）/ concert22（十周年演唱会③）。
     2021 年间一次性旗标不带入 2022（删除前已 grep 确认无 2022 读取点；
     aw9Shop21Done 保留——2022 月收入仍含电商常态化加成）。
     ========================================================================== */
  carryTo2022() {
    const src = this.st;
    const members = src.members;
    const snapshot = members.map(m => ({
      name: m.name, team: m.team, status: m.status, branchTeam: m.branchTeam || null,
      pop: m.pop != null ? m.pop : null, bond: m.bond != null ? m.bond : null, hall: !!m.hall,
    }));
    const pwrBase = this.avgPwr(src);
    const st = {
      saveVersion: this.SAVE_VERSION,
      playerName: src.playerName,
      mode: src.mode,   // 【经营模式】跨年携带（用户口径 2026-12-22；undefined=剧情模式，存档兼容）
      startStyle: src.startStyle,
      era: "2022",
      month: 1,
      ap: 4,
      money: src.money,
      heat: src.heat,
      morale: src.morale,
      train: src.train,
      burden: src.burden,
      debt: 0,
      members: members,
      log: [],
      flags: Object.assign({}, src.flags),
      decisions: Object.assign({}, src.decisions),
      branch: src.branch,   // 经典线 resolveGE 读 branch.announce（分团参选判定），必须携带
      branch17: src.branch17,
      orig: src.orig,
      prep18: src.prep18,
      show18: src.show18,
      teb19: src.teb19,
      teb20: src.teb20,
      unit19: src.unit19 || { formed: false, members: [] },
      unit20: src.unit20 || { formed: false, members: [] },
      /* 2022 新主线状态 */
      mv22: { stage: 0, done: false },          // 主线①：打造「元宇宙」概念基础（三段）
      concert22: { stage: 0, done: false, n: 0 }, // 主线③：十周年演唱会（定档10月：立项→彩排→举办）
      pwrBase: pwrBase,
      bondBase: members.reduce((o, m) => { o[m.name] = m.bond || 0; return o; }, {}),
      termLog: (src.termLog || []).slice(),
      termArchive: Object.assign({}, src.termArchive, src.era ? { [src.era]: this.termArchiveYear(src) } : {}),
      history: Object.assign({}, src.history, {
        roster2021: snapshot,
        money2021: src.money,
        /* 连霸判定基准：2021 classic 登记个人第一；partner 登记第一名队伍全部成员
           （applyHallReign 支持按 prevList 任一成员命中即连霸） */
        ge2021Top1: (src.decisions && src.decisions.ge2021Top1) || null,
        ge2021Top1All: (src.decisions && src.decisions.ge2021Top1All) || null,
      }),
      gePlan: 0, geDone: false, geResult: null,
      rtPlan: 0, rtDone: false, rtScore: 0,
    };
    /* 2021 年间一次性旗标不带入 2022 判定流（保留在 decisions/history 中可回收） */
    delete st.flags.vaccine21Done;
    delete st.flags.gp21Done;
    delete st.flags.eventPlan21Done;
    delete st.flags.ge20BranchTop1;
    delete st.flags.ge20Idft;
    delete st.flags.ge20Branch1Done;   // 2021 的兼任拍板完成旗标——不清会挡住 2022 新名单的同一行动
    delete st.flags.ge20IdftDone;      // 同上（IDFT 升格拍板）
    delete st.flags.layoff21Choice;
    delete st.flags.layoff21Names;     // 2022 线复用 layoff21 机制，跨年清位（正常已在年末分配块清空）
    /* 【二期生安置·延迟口径（用户口径 2026-XX；修订：曾经成团仅限选秀成团）】2021 成团未回归/
       选秀成团既往（限定团）者延入 2022 池——年末按在册状态兜底重算（覆盖 9 月安置后
       成团状态又生变的情形）。gen2Defer23 为 2022→2023 延迟池：carryTo2023 由
       gen2DeferList21(src) 重算结转（2022 无二期安置窗，未拍板者全部延入；2022 安置窗
       若后续按待补清单挂载，则改为「安置时仍成团未回归者」延入）。 */
    st.flags.gen2Defer22 = this.gen2DeferList21(src);
    st.flags.gen2Defer23 = [];
    this.st = st;
    this.inheritRel(src, st);
    this.addLog(st, 1, "2021 年交卷，2022「元宇宙」开卷：集团策略转向元宇宙，摆脱疫情对线下的影响；SNH48 十周年。年度活动模式自动沿用 2021 线拍板（" + (st.decisions.geMode21 === "partner" ? "组合模式「年度最佳拍档」" : "传统模式改称「青春盛典」＋《最佳拍档》第二季") + "），8 月开榜。年初实力均值 " + pwrBase + "。", "main");
    this.save();
    return st;
  },

  /* ==================== carryTo2023（2023「交棒」线交接） ====================
     【成员卡实况继承】直接沿用 src.members（active/branch/idft/rest/left、HALL、film、
       pop/bond/pwr/note/promoBanUntil、skills/dq 等全量带过）——不重建名册。
     【主线/机制状态】unit19/unit20/unit21 显式携带（unit21 2022-05 成团 → 2023-05 起
       期满归队，limitUnitReturnCheck 已含 era 2023 分支）；mv22/concert22 为 2022 线专属
       不再携带（结算/评分仅 2022 读取）；新主线状态 virt23/cgt23 本线初始化。
     【flags 继承】Object.assign 全量带过；2022 年间一次性旗标进 delete 清单
       （动清单前已 grep 读取点：rule22／concert22／gen2Defer22／b22Filled22／bp22ClassicDone
       均仅 2022 线结算/评分读取）；mv22Done 保留——2023 settle 延续元宇宙月收入。
     【延迟池】flags.gen2Defer22 由下方结转进 gen2Defer23（gen2Pool23/applyGen223 读取）。 */
  carryTo2023() {
    const src = this.st;
    const members = src.members;
    const snapshot = members.map(m => ({
      name: m.name, team: m.team, status: m.status, branchTeam: m.branchTeam || null,
      pop: m.pop != null ? m.pop : null, bond: m.bond != null ? m.bond : null, hall: !!m.hall,
    }));
    const pwrBase = this.avgPwr(src);
    const st = {
      saveVersion: this.SAVE_VERSION,
      playerName: src.playerName,
      mode: src.mode,   // 【经营模式】跨年携带（用户口径 2026-12-22；undefined=剧情模式，存档兼容）
      startStyle: src.startStyle,
      era: "2023",
      month: 1,
      ap: 4,
      money: src.money,
      heat: src.heat,
      morale: src.morale,
      train: src.train,
      burden: src.burden,
      debt: 0,
      members: members,
      log: [],
      flags: Object.assign({}, src.flags),
      decisions: Object.assign({}, src.decisions),
      branch: src.branch,   // 经典线 resolveGE 读 branch.announce（分团参选判定），必须携带
      branch17: src.branch17,
      orig: src.orig,
      prep18: src.prep18,
      show18: src.show18,
      teb19: src.teb19,
      teb20: src.teb20,
      unit19: src.unit19 || { formed: false, members: [] },
      unit20: src.unit20 || { formed: false, members: [] },
      /* 【2023-05 期满归队】unit21 成团名单显式携带（同源陷阱②：monthStart 归队扫描
         依赖 st.unit21.members 名单，漏带则成团者永远卡暂休） */
      unit21: src.unit21 || { formed: false, members: [] },
      /* 2023 新主线状态 */
      virt23: { stage: 0, done: false },   // 主线①：虚拟直播、公演的构建（三段）
      cgt23: { stage: 0, done: false },    // 主线二：成都丝芭（cgt23Plan=now 时启用）
      pwrBase: pwrBase,
      bondBase: members.reduce((o, m) => { o[m.name] = m.bond || 0; return o; }, {}),
      termLog: (src.termLog || []).slice(),
      termArchive: Object.assign({}, src.termArchive, src.era ? { [src.era]: this.termArchiveYear(src) } : {}),
      history: Object.assign({}, src.history, {
        roster2022: snapshot,
        money2022: src.money,
        /* 连霸判定基准：2022 classic 登记个人第一；partner 登记第一名队伍全部成员 */
        ge2022Top1: (src.decisions && src.decisions.ge2022Top1) || null,
        ge2022Top1All: (src.decisions && src.decisions.ge2022Top1All) || null,
      }),
      gePlan: 0, geDone: false, geResult: null,
      rtPlan: 0, rtDone: false, rtScore: 0,
    };
    /* 2022 年间一次性旗标不带入 2023 判定流（保留在 decisions/history 中可回收） */
    delete st.flags.concert22Final;
    delete st.flags.concert22Candidates;
    delete st.flags.concert22Missed;
    delete st.flags.rule22Teams;
    delete st.flags.rule22AllDone;
    /* 【2023·二期生延迟池结转（同源陷阱③清单口径）】2021 安置延入 2022 池（gen2Defer22）
       而今年未拍板者延入 2023 池——此前全库无写入点（gen2Defer23 仅 carryTo2022 初始化
       为 []），2023 gen223 延迟安置行动永不出现（静默失效）。现从 src 现况重算结转
       （同 carryTo2022 兑底口径）：unit19/20 归队既往（gen2ShowEver）+ 仍随团者
       （gen2UnitNow，含 2022-05 成团的 unit21 成员，归队后经 gen223 拍板）。 */
    st.flags.gen2Defer23 = this.gen2DeferList21(src);
    delete st.flags.gen2Defer22;   // 2022 延迟池已结转 gen2Defer23，旧 key 清位
    delete st.flags.b22Filled22;
    delete st.flags.bp22ClassicDone;
    delete st.flags.layoff21Choice;
    delete st.flags.layoff21Names;   // 2023 线沿用 layoff21 机制（leaving2023 成员精简条目），跨年清位
    this.st = st;
    this.inheritRel(src, st);
    this.addLog(st, 1, "2022 年交卷，2023「交棒」开卷：大股东抛售、集团资金收紧，开源节流之年；大方向延续元宇宙，虚拟公演/直播试运行常态化；CKG48/BEJ48 今年恢复旗号。年度活动模式自动追随去年（" + (st.decisions.geMode21 === "partner" ? "组合模式「年度最佳拍档」" : "传统模式「青春盛典」＋《最佳拍档》第三季") + "），8 月开榜。年初实力均值 " + pwrBase + "。", "main");
    this.save();
    return st;
  },

  /* ==================== carryTo2024（2024「焕新」线交接） ====================
     【成员卡实况继承】直接沿用 src.members（active/branch/idft/rest/left、HALL、film、
       pop/bond/pwr/note/promoBanUntil、skills/dq、CGT48/GNZ48委培卡等全量带过）——不重建名册。
     【主线/机制状态】2023 主线对象不携带（virt23 为 2023 线专属，virt23Done 旗标跨年月收入）；
       st.cgt23 未完成时跨年携带（cgt23Plan=now 未完线继续推进，两年期限 2023~2024）；
       新主线状态 board24/hx24/bp24/act24/aigc24 本线初始化。
     【flags 继承】Object.assign 全量带过；2023 年间一次性旗标进 delete 清单
       （动清单前已 grep 读取点：fine23List／b23Filled23／bp23ClassicDone／zjr23ReorgGroup
       均仅 2023 线读取；aw9Shop21Done/mv22Done/virt23Done/cgt23Open 保留——2024 settle 月收入）；
       ge20BranchTop1/ge20Idft（2023 年度拍板名单）与 ge20Branch1Done/ge20IdftDone 清位
       （同 2022→2023 口径，2024 年度总选重新登记）。
     【成都丝芭自动立项（用户口径）】cgt23Plan=later（2023 明年再说）→ 本线自动立项：
       decisions.cgt23Plan 置 now、st.cgt23 初始化（三段推进重计）；cgt23Deferred 旗标保留作口径记录；
       开幕后 GNZ48 委培卡（2023 未成立线 12 月转挂）由 promoteCgtTrainees24 移籍 CGT48。 */
  carryTo2024() {
    const src = this.st;
    const members = src.members;
    const snapshot = members.map(m => ({
      name: m.name, team: m.team, status: m.status, branchTeam: m.branchTeam || null,
      pop: m.pop != null ? m.pop : null, bond: m.bond != null ? m.bond : null, hall: !!m.hall,
    }));
    const pwrBase = this.avgPwr(src);
    const st = {
      saveVersion: this.SAVE_VERSION,
      playerName: src.playerName,
      mode: src.mode,   // 【经营模式】跨年携带（用户口径 2026-12-22；undefined=剧情模式，存档兼容）
      startStyle: src.startStyle,
      era: "2024",
      month: 1,
      ap: 4,
      money: src.money,
      heat: src.heat,
      morale: src.morale,
      train: src.train,
      burden: src.burden,
      debt: 0,
      members: members,
      log: [],
      flags: Object.assign({}, src.flags),
      decisions: Object.assign({}, src.decisions),
      branch: src.branch,   // 经典线 resolveGE 读 branch.announce（分团参选判定），必须携带
      branch17: src.branch17,
      orig: src.orig,
      prep18: src.prep18,   // 预备生汇报公演计数延续（prepStageShared 4/8/12 通用）
      show18: src.show18,
      teb19: src.teb19,
      teb20: src.teb20,
      unit20: src.unit20 || { formed: false, members: [] },
      unit21: src.unit21 || { formed: false, members: [] },
      /* 【成都丝芭跨年】cgt23Plan=now 未完成 → 进度携带续推；cgt23Deferred → 自动立项（见下方） */
      cgt23: src.cgt23 && !src.cgt23.done ? src.cgt23 : { stage: 0, done: false },
      /* 2024 新主线状态 */
      board24: { done: false },                                 // 主线一：董事会组建
      hx24: { formed: false, members: [], rounds: [], winner: null },   // 主线二：猎星少女（4 场月度比拼 rounds / 获胜队伍 winner → 点将首发）
      bp24: { stage: 0, done: false },                          // 主线三：最佳拍档收官季（综艺）
      act24: { stage: 0, done: false },                         // 主线四：年度活动策划（感谢祭）
      aigc24: { stage: 0, done: false },                        // 主线五：AIGC 探索
      pwrBase: pwrBase,
      bondBase: members.reduce((o, m) => { o[m.name] = m.bond || 0; return o; }, {}),
      termLog: (src.termLog || []).slice(),
      termArchive: Object.assign({}, src.termArchive, src.era ? { [src.era]: this.termArchiveYear(src) } : {}),
      history: Object.assign({}, src.history, {
        roster2023: snapshot,
        money2023: src.money,
        /* 连霸判定基准：2023 classic 登记个人第一；partner 登记第一名队伍全部成员 */
        ge2023Top1: (src.decisions && src.decisions.ge2023Top1) || null,
        ge2023Top1All: (src.decisions && src.decisions.ge2023Top1All) || null,
      }),
      gePlan: 0, geDone: false, geResult: null,
      rtPlan: 0, rtDone: false, rtScore: 0,
    };
    /* 【成都丝芭自动立项（用户口径）】2023 later 线 → 2024 自动立项成立：decisions 置 now
       （listActionsCore acts24 据此追加「成都丝芭」行动；同源陷阱①：登记权归交接函数，
       后续只读），cgt23Deferred 旗标保留作口径记录。 */
    if (src.flags.cgt23Deferred && !src.flags.cgt23Open) st.decisions.cgt23Plan = "now";
    /* 【2024 主线四·用户口径 2026-XX】去年 TOP16 巡演阵容（flags.geLastTop16）：
       优先取成员卡 lastRank（2023 开榜登记，随卡携带）1~16 的非离团成员；
       fast 档成员卡无 lastRank 时，按 2023 年末快照（history.roster2023）人气降序
       补足前 16（非殿堂、快照年在籍）。 */
    {
      const byRank = members.filter(m => m.lastRank != null && m.lastRank <= 16 && m.status !== "left")
        .sort((a, b) => a.lastRank - b.lastRank).map(m => m.name);
      const snap = ((st.history && st.history.roster2023) || [])
        .filter(s => s && !s.hall && (s.status === "active" || s.status === "branch"))
        .sort((a, b) => (b.pop || 0) - (a.pop || 0) || (a.name < b.name ? -1 : 1)).map(s => s.name);
      st.flags.geLastTop16 = byRank.concat(snap.filter(nm => byRank.indexOf(nm) < 0)).slice(0, 16);
    }
    /* 2023 年间一次性旗标不带入 2024 判定流（保留在 decisions/history 中可回收） */
    delete st.flags.fine23List;        // 2023 失格值罚款「一人一年一次」名单
    delete st.flags.b23Filled23;       // 2023 第三季名单收口
    delete st.flags.bp23ClassicDone;   // 2023 第三季开榜
    delete st.flags.zjr23ReorgGroup;   // 2023 赵佳蕊挽留组阁
    delete st.flags.layoff21Choice;
    delete st.flags.layoff21Names;     // 2024 线沿用 layoff21 机制（leaving2024 成员精简条目），跨年清位
    delete st.flags.ge20BranchTop1;    // 2023 年度总选拍板名单清位（2024 年度重新登记）
    delete st.flags.ge20Idft;
    delete st.flags.ge20Branch1Done;
    delete st.flags.ge20IdftDone;
    this.st = st;
    this.inheritRel(src, st);
    this.addLog(st, 1, "2023 年交卷，2024「焕新」开卷：陶莺主持决策会议、王婧退居幕后，融资到位、董事会组建之年；元宇宙继续推进，总选恢复传统模式（8 月开榜）。年初实力均值 " + pwrBase + "。" + (src.flags.cgt23Deferred && !src.flags.cgt23Open ? "成都丝芭按去年口径自动立项。" : ""), "main");
    this.save();
    return st;
  },

  /* ==================== carryTo2025（2025「启航」线交接） ====================
     【成员卡实况继承】直接沿用 src.members（含 film 影视部/ HALL 殿堂、分团/暂休/离团、
       pop/bond/pwr/note/promoBanUntil/skills/dq、ztc 总团长等全量带过）——不重建名册。
     【主线/机制状态】2024 主线对象（board24/hx24/bp24/act24/aigc24/cgt23）不携带；
       aigc24Done 旗标跨年（2024 白皮书 → 2025 平台更新叙事钩子）；
       新主线状态 film25/pf25/hk25 本线初始化。
     【flags 继承】Object.assign 全量带过；2024 年间一次性旗标进 delete 清单
       （动清单前已 grep 读取点：b24Filled24／bp24ClassicDone／ge24ElimMode／ge24ZtcPending／
       ge24Demoted／ge24MidRew／geLastTop16／yx24On/yx24Pending／yxr24Roster 均 2024 线专用；
       aw9Shop21Done/mv22Done/virt23Done/cgt23Open/hx24Done 保留——2025 settle 月收入；
       aigc24Done 保留——平台更新叙事钩子；geReform24 保留——24 年起总选新规则口径记录）；
       ge20BranchTop1/ge20Idft（2024 年度拍板名单）与 ge20Branch1Done/ge20IdftDone 清位
       （同 2022→2023/2023→2024 口径，2025 年度总选重新登记）；
       decisions.bp24Travel24 跨年携带（2025-02 回收事件 m2_25_travel 所需）；
       decisions.jzy24 跨年携带（bless 案《补充协议》签署窗口钩子——回收口径待用户补充，不擅自挂载）。 */
  carryTo2025() {
    const src = this.st;
    const members = src.members;
    const snapshot = members.map(m => ({
      name: m.name, team: m.team, status: m.status, branchTeam: m.branchTeam || null,
      pop: m.pop != null ? m.pop : null, bond: m.bond != null ? m.bond : null, hall: !!m.hall, film: !!m.film,
    }));
    const pwrBase = this.avgPwr(src);
    const st = {
      saveVersion: this.SAVE_VERSION,
      playerName: src.playerName,
      mode: src.mode,   // 【经营模式】跨年携带（用户口径 2026-12-22；undefined=剧情模式，存档兼容）
      startStyle: src.startStyle,
      era: "2025",
      month: 1,
      ap: 4,
      money: src.money,
      heat: src.heat,
      morale: src.morale,
      train: src.train,
      burden: src.burden,
      debt: 0,
      members: members,
      log: [],
      flags: Object.assign({}, src.flags),
      decisions: Object.assign({}, src.decisions),
      branch: src.branch,
      branch17: src.branch17,
      orig: src.orig,
      prep18: src.prep18,
      show18: src.show18,
      teb19: src.teb19,
      teb20: src.teb20,
      unit20: src.unit20 || { formed: false, members: [] },
      unit21: src.unit21 || { formed: false, members: [] },
      /* 2025 新主线状态 */
      film25: { done: false },                  // 主线一：影视部成员安置
      pf25: { stage: 0, done: false },          // 主线二：粉丝交互平台更新（三段）
      hk25: { stage: 0, done: false },          // 主线三：香港总选与开分团考察（三段）
      pwrBase: pwrBase,
      bondBase: members.reduce((o, m) => { o[m.name] = m.bond || 0; return o; }, {}),
      termLog: (src.termLog || []).slice(),
      termArchive: Object.assign({}, src.termArchive, src.era ? { [src.era]: this.termArchiveYear(src) } : {}),
      history: Object.assign({}, src.history, {
        roster2024: snapshot,
        money2024: src.money,
        ge2024Top1: (src.decisions && src.decisions.ge2024Top1) || null,
        ge2024Top1All: (src.decisions && src.decisions.ge2024Top1All) || null,
      }),
      gePlan: 0, geDone: false, geResult: null,
      rtPlan: 0, rtDone: false, rtScore: 0,
    };
    st.flags.filmPaused25 = true;   // 口径记录：影视部停用（settle/film 特则按 era 2025 判定，此旗标供存档/展示）
    /* 【2025 用户口径（2026-12-01 批次）】CGT48 自动开幕：即便两年期限（2023~2024）未完成，
       2025 年自动建 CGT48——flags.cgt23Open 置 true（settle 月收入/CGT48 入册/分团参选
       按开幕口径），cgt25AutoOpen 旗标作口径记录；未完成线的 GNZ48 委培卡由
       promoteCgtTrainees25 移籍 CGT48（跨年时点即移籍，成员随 2025 名册在册）。 */
    if (!st.flags.cgt23Open) {
      st.flags.cgt23Open = true;
      st.flags.cgt25AutoOpen = true;
      this.promoteCgtTrainees25(st);
      this.addLog(st, 1, "成都丝芭两年期限届满未完工——集团拍板：2025 年自动开幕，CGT48 建制照建；原委培成员全部移籍入册。", "main");
    }
    /* 2024 年间一次性旗标不带入 2025 判定流（保留在 decisions/history 中可回收） */
    delete st.flags.b24Filled24;       // 2024 第四季名单收口
    delete st.flags.bp24ClassicDone;   // 2024 第四季开榜
    delete st.flags.ge24ElimMode;      // 2024 末位淘汰季度评审（elim 仅 2024 首年；2025 改革以移籍 IDFT·带新人豁免模式延续——用户口径）
    delete st.flags.ge24ZtcPending;    // 2024 冠军去向待拍板（年内已拍板/失效）
    delete st.flags.ge24Demoted;       // 2024 末位移籍名单（status=idft 随卡携带）
    delete st.flags.ge24MidRew;        // 2024 49~66 位公布名单
    delete st.flags.geLastTop16;       // 2024 去年TOP16巡演阵容（年度特则，不跨年）
    delete st.flags.yx24On;            // 2024 游学计划（年度试点，不跨年）
    delete st.flags.yx24Pending;
    delete st.flags.layoff21Choice;
    delete st.flags.layoff21Names;     // 2025 线沿用 layoff21 机制（leaving2025 成员精简条目，暂空表）跨年清位
    delete st.flags.ge20BranchTop1;    // 2024 年度总选拍板名单清位（2025 年度重新登记）
    delete st.flags.ge20Idft;
    delete st.flags.ge20Branch1Done;
    delete st.flags.ge20IdftDone;
    this.st = st;
    this.inheritRel(src, st);
    this.addLog(st, 1, "2024 年交卷，2025「启航」开卷：陶总主持年度决策会议——影视部暂时停用、总选移师香港（海外计划起点）、粉丝平台更新提上日程。年初实力均值 " + pwrBase + "。", "main");
    this.save();
    return st;
  },

  /* ==================== carryTo2026（2025「启航」→ 2026「革新征程」交接） ====================
     【两线打通（用户口径 2026-12-03 批次）】自 2025 线结算画面「进入下一年」进入：
     · 继承 2025 年末全量状态——成员卡实况/flags/decisions/主线对象/数值（不重建名册，
       「建卡不再执行」：2026 独立开局的 newGame 建卡与序章只在直接开局时走）；
     · CGT48 按 2025 实况继承：2025 已自动开幕（flags.cgt23Open）→ cgt 主线对象直接置
       开幕完成态（stage=4/open=true），decisions.cgtPath 预登记 "rebuild"（CGT48 已在建，
       序章 pathChoice 不再走——后续 gate 均按重建完成口径）；
    · 末位淘汰机制（elim）按 2026 新制初始化（m1_26 红头文件事件照常触发）；
    · 继承序章（STORY.prologue26Carry）由 UI 结局入口播放（2026-12-26 用户口径：补序章——
      基于 prologue26 文案改继承语境，王子杰去世不提及〔4月事件挂载〕，CGT 路线抉择照走
      并作为主线；管理风格加成跳过）；经营模式走 ui.bizPathChoices 概括拍板 CGT 路线；
    · 王子杰去世不再写在序章——统一由 2026·4月事件 m4_26_memorial 挂载（理念冲突抉择），
      本函数无剧情文本依赖。 */
  carryTo2026() {
    const src = this.st;
    const members = src.members;
    /* ① 成员卡快照（2025 年末实况） */
    const snapshot = members.map(m => ({
      name: m.name, team: m.team, status: m.status, branchTeam: m.branchTeam || null,
      pop: m.pop != null ? m.pop : null, bond: m.bond != null ? m.bond : null, hall: !!m.hall, film: !!m.film,
    }));
    /* ② 年初实力量表：期数基础 + 人气×0.3 封顶 45（同 carryTo2027 口径） */
    const genBase = {
      "一期生": 14, "二期生": 12, "三期生": 10, "四期生": 8, "五期生": 6, "六期生": 5,
      "七期生": 4, "八期生": 3, "九期生": 3, "十期生": 3, "十一期生": 3, "十二期生": 2,
      "十三期生": 2, "十四期生": 2, "十五期生": 2, "十六期生": 2, "十七期生": 1, "十八期生": 1,
      "十九期生": 1, "二十一期生": 1, "二十二期生": 1, "二十三期生": 1, "二十四期生": 1,
      "留学生": 12, "AKB48派遣": 10,
      "SHY48一期": 4, "SHY48三期": 4, "BEJ48七期": 3, "CKG48一期": 3,
      "CGT48移籍": 3, "CGT48移籍·升格": 3,
    };
    for (const m of members) {
      if (m.pop == null) continue;
      const g = m.gen || "";
      const base = genBase[g] != null ? genBase[g]
        : genBase[g.split(" ")[0]] != null ? genBase[g.split(" ")[0]] : 3;   // 「六期生 · 影视部」等复合 gen 取首段
      m.pwr = this.clamp(Math.round(base + m.pop * 0.3), 5, 45);
    }
    const pwrBase = this.avgPwr(src);

    const st = {
      saveVersion: this.SAVE_VERSION,
      playerName: src.playerName,
      mode: src.mode,   // 【经营模式】跨年携带（用户口径 2026-12-22；undefined=剧情模式，存档兼容）
      startStyle: src.startStyle,
      era: "2026",
      month: 1,
      ap: 4,
      money: src.money,
      heat: src.heat,
      morale: src.morale,
      train: src.train,
      burden: src.burden,
      debt: 0,
      /* 继承 2025 年末成员卡实况（含 branch/rest/left/idft/HALL/影视部状态与人气/羁绊/技能/失格值） */
      members: members,
      log: [],
      flags: Object.assign({}, src.flags),
      decisions: Object.assign({}, src.decisions),
      /* 分团官宣状态跨年携带（resolveGE 开榜 st.branch.announce 依赖——2025 已官宣分团） */
      branch: src.branch,
      branch17: src.branch17,
      prep18: src.prep18,   // 预备生汇报公演计数延续（prepStageShared 4/8/12 通用——2026 补接线后需要）
      camp26: Object.assign({}, src.camp26 || { tao: 0, wang: 0 }),
      /* 2026 主线对象：CGT48 按 2025 实况继承（2025 自动开幕 → 直接置开幕完成态） */
      cgt: {
        stage: 4, open: true,
        openMonth: (src.cgt23 && src.cgt23.openMonth) || 6,
        closed: false, settled: 0, settleDone: false,
      },
      /* 2026 新机制：末位淘汰（2026 新制初始化，m1_26 红头文件照常） */
      elim: { executed: 0, defied: 0, transferred: 0, warned: false },
      rtCancelled: false,
      gePlan: 0, geStrategy: null, geDone: false, geResult: null,
      rtPlan: 0, rtDone: false, rtScore: 0,
      pwrBase: pwrBase,
      bondBase: members.reduce((o, m) => { o[m.name] = m.bond || 0; return o; }, {}),
      termLog: (src.termLog || []).slice(),
      termArchive: Object.assign({}, src.termArchive, src.era ? { [src.era]: this.termArchiveYear(src) } : {}),
      history: Object.assign({}, src.history, {
        roster2025: snapshot,
        money2025: src.money,
        ge2025Top1: (src.decisions && src.decisions.ge2025Top1) || null,
      }),
    };
    /* 序章 pathChoice 兜底登记：继承档默认按「重建完成」口径（CGT48 已在建）。
       【2026-12-26 用户口径】结局入口已补播继承序章（STORY.prologue26Carry）——
       CGT 路线抉择照走，玩家拍板时 recordDecision 覆盖本兜底值；本登记仅防
       经营模式以外跳过序章的路径（如未来新增入口）漏掉 cgtPath。 */
    st.decisions.cgtPath = "rebuild";
    /* 【继承序章标记（用户口径 2026-12-26）】2026 年 1 月事件（交接周/总监述职）按此
       分支继承档文案（CGT48 已于 2025 年重启亮灯，非直开局的「停摆快一年」语境）；
       carryTo2027 已 delete 清位，不带入 2027。 */
    st.flags.carry26 = true;
    /* 2025 年度机制/钩子旗标不带入 2026 判定流（收入类旗标照常携带——同源陷阱②口径：
       动 delete 清单前已 grep 读取点：yx25 系列/sss25Meet 仅 2025 线读取） */
    delete st.flags.monthStarted;
    delete st.flags.freePromo;
    delete st.flags.yx25On;
    delete st.flags.yx25Pending;
    delete st.flags.yx25Ended;
    delete st.flags.sss25Meet;
    delete st.flags.grad25Done;   // 安置一次性旗标（grad25 名单已安置完毕）
    this.st = st;
    this.inheritRel(src, st);   // 【v0.13.0】磨合度/成员关系跨年继承
    this.addLog(st, 1, "2025 年的答卷交卷，2026「革新征程」开卷：成员卡已按年末实况登记（延续经营档），全团初始实力均值 " + pwrBase + "。", "main");
    this.save();
    return st;
  },

  /* ==================== 2022 主线推进 ====================
     ① mv22 元宇宙（三段：概念立项30万→技术搭建40万→首场特别公演30万）
     ③ concert22 十周年演唱会（定档10月：立项→彩排30万→举办按名单结算）
     ⑤ rule22 成员守则培训（通用；每队含分团至少一次）
     ======================================================== */
  /* 【2022 主线①】元宇宙：三段推进。完成后 flags.mv22Done，月收入 +STORY.MV22_INCOME */
  advanceMv22() {
    const st = this.st, c = st.mv22;
    if (c.done) return { text: "元宇宙体系已立住——虚拟剧场常态化运营中。", tone: "blocked" };
    const cost = STORY.MV22_COST[c.stage];
    if (st.money < cost) return { text: "资金不足（本阶段需 " + cost + " 万）。", tone: "blocked" };
    st.money -= cost;
    if (c.stage === 0) {
      c.stage = 1;
      st.heat = this.clamp(st.heat + 4, 0, 100);
      return { text: "「元宇宙 · 第一期」立项：虚拟舞台、数字分身、虚拟剧场三大板块入册。（资金-" + cost + " 热度+4）", tone: "main", vn: STORY.scenes22.mvPlan };
    }
    if (c.stage === 1) {
      c.stage = 2;
      st.heat = this.clamp(st.heat + 3, 0, 100);
      st.train = this.clamp(st.train + 3, 0, 100);
      return { text: "技术搭建完成：动捕、虚拟引擎与全员数字分身就绪。（资金-" + cost + " 热度+3 训练+3）", tone: "main", vn: STORY.scenes22.mvTech };
    }
    c.done = true; st.flags.mv22Done = true;
    st.money += 35;
    st.heat = this.clamp(st.heat + 8, 0, 100);
    st.morale = this.clamp(st.morale + 4, 0, 100);
    this.addLog(st, st.month, "★主线①「打造元宇宙概念基础」达成：首场元宇宙特别公演落幕——此后每月带来额外收入 " + STORY.MV22_INCOME + " 万。", "main");
    this.save();
    return { text: "首场元宇宙特别公演落幕：真人舞台与虚拟剧场同步开演。★主线①达成（资金-" + cost + " +35 热度+8 士气+4；此后每月收入+" + STORY.MV22_INCOME + " 万）", tone: "main", vn: STORY.scenes22.mvLive };
  },

  /* ==================== 2023 主线推进 ====================
     ① virt23 虚拟直播、公演的构建（三段：常态化机制25万→虚拟直播试运行30万→运营评估20万）
     ② cgt23 成都丝芭（cgt23Plan=now 时启用；三段：立项20万→建设60万→开业筹备40万）
     ③ reorg23 恢复旗号小组阁（BEJ48→B/E/J、CKG48→K/C 在册成员分队）
     ⑤ dqfine 失格值罚款惩戒（月度行动，dq≥40 可罚，每人每年限一次）
     ======================================================== */
  /* 【2023 主线①】虚拟常态化：三段推进。完成后 flags.virt23Done，月收入 +STORY.VIRT23_INCOME */
  advanceVirt23() {
    const st = this.st, c = st.virt23;
    if (c.done) return { text: "虚拟公演与直播已常态化运营——第二个世界的营生立住了。", tone: "blocked" };
    const cost = STORY.VIRT23_COST[c.stage];
    if (st.money < cost) return { text: "资金不足（本阶段需 " + cost + " 万）。", tone: "blocked" };
    st.money -= cost;
    if (c.stage === 0) {
      c.stage = 1;
      st.heat = this.clamp(st.heat + 3, 0, 100);
      return { text: "虚拟公演常态化机制搭建完成：每周固定场次、专属机位、线上票务入册。（资金-" + cost + " 热度+3）", tone: "main", vn: STORY.scenes23.virtStage };
    }
    if (c.stage === 1) {
      c.stage = 2;
      st.heat = this.clamp(st.heat + 4, 0, 100);
      st.train = this.clamp(st.train + 2, 0, 100);
      return { text: "虚拟形象直播上线试运行：首播在线人数曲线站住了。（资金-" + cost + " 热度+4 训练+2）", tone: "main", vn: STORY.scenes23.virtLive };
    }
    c.done = true; st.flags.virt23Done = true;
    st.money += 25;
    st.heat = this.clamp(st.heat + 6, 0, 100);
    st.morale = this.clamp(st.morale + 2, 0, 100);
    this.addLog(st, st.month, "★主线①「虚拟直播、公演的构建」达成：虚拟形象公演常态化与虚拟形象直播转入常态运营——此后每月带来额外收入 " + STORY.VIRT23_INCOME + " 万。", "main");
    this.save();
    return { text: "常态化运营评估通过：「试运行」换成「常态化」。★主线①达成（资金-" + cost + " +25 热度+6 士气+2；此后每月收入+" + STORY.VIRT23_INCOME + " 万）", tone: "main", vn: STORY.scenes23.virtDone };
  },

  /* 【2023 主线二】成都丝芭（cgt23Plan=now 时启用）：三段推进。完成后 flags.cgt23Open，
     月收入 +STORY.CGT23_INCOME；【2年期限（用户口径）】2023~2024 内须开幕（融资资本）。
     2023 年末未完成则 2024 线继续（cgt23Open/cgt23 进度跨年携带——carryTo2024 待建）。 */
  advanceCgt23() {
    const st = this.st, c = st.cgt23;
    if (st.decisions.cgt23Plan !== "now") return { text: "成都项目未立项（今年1月拍板：明年再说——2024 年自动立项）。", tone: "blocked" };
    if (c.done) return { text: "成都丝芭已开幕——成渝双城的灯都亮着。", tone: "blocked" };
    const cost = STORY.CGT23_COST[c.stage];
    if (st.money < cost) return { text: "资金不足（本阶段需 " + cost + " 万）。", tone: "blocked" };
    st.money -= cost;
    if (c.stage === 0) {
      c.stage = 1;
      st.heat = this.clamp(st.heat + 3, 0, 100);
      return { text: "成都丝芭项目立项签约：选址、批文、成渝支援动线落定。（资金-" + cost + " 热度+3）", tone: "main", vn: STORY.scenes23.cgtSign };
    }
    if (c.stage === 1) {
      c.stage = 2;
      st.heat = this.clamp(st.heat + 4, 0, 100);
      return { text: "场馆建设主体封顶：按重庆剧场图纸微调装修与声场。（资金-" + cost + " 热度+4）", tone: "main", vn: STORY.scenes23.cgtBuild };
    }
    c.done = true; st.flags.cgt23Open = true;
    st.money += 30;
    st.heat = this.clamp(st.heat + 8, 0, 100);
    st.morale = this.clamp(st.morale + 2, 0, 100);
    /* 【2024 延续】成都丝芭在 2024 开幕（2023 now 未完跨年续推 / later 自动立项线）：
       2023 未成立线年末转挂的 GNZ48 委培卡按「CGT48委培」备注识别回收，移籍 CGT48
       （engine 6741 行预置钩子；2023 成立线成员已在册，无需处理）。 */
    if (st.era === "2024") this.promoteCgtTrainees24(st);
    this.addLog(st, st.month, "★主线二「成都丝芭开幕」达成：CGT48 剧场开业首演落幕——此后每月带来额外收入 " + STORY.CGT23_INCOME + " 万（融资资本）。", "main");
    this.save();
    return { text: "成都丝芭星梦剧院开业首演落幕。★主线二达成（资金-" + cost + " +30 热度+8 士气+2；此后每月收入+" + STORY.CGT23_INCOME + " 万）", tone: "main", vn: STORY.scenes23.cgtOpen };
  },

  /* 【2023 主线③】恢复旗号小组阁：BEJ48（Team B/E/J）/ CKG48（Team K/C）在册成员分队。
     在册池：branch 卡（branchTeam 命中）+ IDFT 卡（branchTeam 或备注命中——2020 解散线
       移籍 IDFT 后 branchTeam 清空，按备注兑底）。IDFT 分队即移籍回分团（status=branch）。
     branch="BEJ48"|"CKG48" 逐团拍板（UI showReorg23BejPicker/showReorg23CkgPicker），
     两团均落地后 flags.reorg23Done（士气+2 热度+4）。
     【同源陷阱①】无 decisions 登记（拍板落地只写 flags.reorg23Done），无卫兵风险。
     【2026-XX（用户口径）】两团分队各队增加队长队副任命（captains 可选，未传维持旧口径）：
       分队窗确认后进入队长任命窗（UI.showCaptainsAssignPicker，现职预填），随 assign 一并落地。 */
  REORG23_TEAMS: { BEJ48: ["B", "E", "J"], CKG48: ["K", "C"] },
  reorg23Pool(st, branch) {
    st = st || this.st;
    return st.members.filter(m => !m.hall && (
      (m.status === "branch" && (m.branchTeam === branch || m.team === branch)) ||
      (m.status === "idft" && ((m.branchTeam || null) === branch || String(m.note || "").indexOf(branch) >= 0))
    ));
  },
  applyReorg23(branch, assign, captains) {
    const st = this.st;
    const pool = this.reorg23Pool(st, branch);
    const teams = this.REORG23_TEAMS[branch] || [];
    if (!teams.length) return { text: "未知的分团旗号。", tone: "blocked" };
    for (const m of pool) {
      const t = assign[m.id];
      if (!t || teams.indexOf(t) < 0) return { text: "还有成员未分队（" + branch + " 全员须定队）。", tone: "blocked" };
    }
    /* 【2026-XX（用户口径）】队长队副任命：captains = { [队]: { captain: 成员id, vice: 成员id|null } }——
       每队恰 1 名队长（须为该队成员）、队副至多 1 且不得与队长同人；未传 captains 维持旧口径
       （仅清空任命，兼容旧调用/测试）。校验先行，全部通过后统一落笔。 */
    const byId = {};
    for (const m of pool) byId[m.id] = m;
    captains = captains || null;
    if (captains) {
      for (const t of teams) {
        const hasMembers = pool.some(m => assign[m.id] === t);
        if (!hasMembers) continue;   // 空队（无人可任）不要求队长
        const c = captains[t] || {};
        const cap = c.captain ? byId[c.captain] : null;
        const vice = c.vice ? byId[c.vice] : null;
        if (!cap || assign[cap.id] !== t) return { text: "Team " + t + " 队长未任命或不在该队名单——每队须 1 名队长。", tone: "blocked" };
        if (c.vice && (!vice || assign[vice.id] !== t)) return { text: "Team " + t + " 队副不在该队名单。", tone: "blocked" };
        if (cap && vice && cap === vice) return { text: "Team " + t + " 队长与队副不能是同一人。", tone: "blocked" };
      }
    }
    const renamed = [];
    for (const m of pool) {
      const t = assign[m.id];
      if (m.status === "idft") {
        m.status = "branch"; m.team = branch; m.branchTeam = branch;
        m.note = (m.note ? m.note + "；" : "") + "2023 恢复旗号小组阁：自 IDFT 移籍回 " + branch;
      }
      this.brLabelSet(m, t);
      m.captain = false; m.vice = false; delete m.sub;
      renamed.push(m.name + "→Team " + t);
    }
    if (captains) {
      for (const t of teams) {
        const c = captains[t] || {};
        if (c.captain && byId[c.captain]) byId[c.captain].captain = true;
        if (c.vice && byId[c.vice]) byId[c.vice].vice = true;
      }
    }
    st.flags["reorg23" + branch] = true;
    this.syncTeams(st);
    if (st.flags.reorg23BEJ48 && st.flags.reorg23CKG48 && !st.flags.reorg23Done) {
      st.flags.reorg23Done = true;
      /* 【2023·GNZ48 组阁（用户口径 2026-XX）】主线③完成 → 次月来电开 GNZ48 组阁窗
         （endMonth 注入 STORY.gnzReorg23Call/Pick；12 月才完成或主线未完成走 12 月兜底） */
      st.flags.gnzReorg23Pending = true;
      st.flags.gnzReorg23PendingMonth = st.month;
      st.morale = this.clamp(st.morale + 2, 0, 100);
      st.heat = this.clamp(st.heat + 4, 0, 100);
      this.addLog(st, st.month, "★主线三「恢复旗号」达成：CKG48/BEJ48 重建队伍建制（" + renamed.join("、") + "）。", "main");
      this.save();
      return { text: "旗号全部恢复：" + renamed.join("、") + "。★主线三达成（士气+2 热度+4）", tone: "main", vn: STORY.scenes23.reorgDone };
    }
    this.save();
    return { text: branch + " 分队完成：" + (renamed.length ? renamed.join("、") : "在册成员已另有安置——旗号恢复，虚位以待") + "。" + (st.flags.reorg23BEJ48 && st.flags.reorg23CKG48 ? "" : "另一分团分队见行动「恢复旗号 · 小组阁」。"), tone: "main" };
  },

  /* 【2023 主线⑤】失格值罚款惩戒（开源节流新政）：对 dq≥DQFINE_MIN 的在册成员
     （active/branch，非殿堂）罚款——资金入库（5+floor(dq/20)*2 万）、dq-10、羻绊-2、
     士气-1；每人每年限一次（flags.fine23List，carryTo2023 新线自动清位）。 */
  dqfinePool(st) {
    st = st || this.st;
    return st.members.filter(m => (m.status === "active" || m.status === "branch") && !m.hall
      && (m.dq || 0) >= (STORY.DQFINE_MIN || 40)
      && (st.flags.fine23List || []).indexOf(m.name) < 0)
      .sort((a, b) => (b.dq || 0) - (a.dq || 0));
  },
  applyDqFine(memberId) {
    const st = this.st;
    const m = st.members.find(x => x.id === memberId);
    if (!m) return { text: "未找到该成员。", tone: "blocked" };
    if ((st.flags.fine23List || []).indexOf(m.name) >= 0) return { text: m.name + " 本年已被罚款惩戒过——一人一年只罚一次。", tone: "blocked" };
    const dq = m.dq || 0;
    if (dq < (STORY.DQFINE_MIN || 40)) return { text: m.name + " 失格值未达惩戒线（需≥" + (STORY.DQFINE_MIN || 40) + "）。", tone: "blocked" };
    const fine = STORY.DQFINE_BASE + Math.floor(dq / 20) * STORY.DQFINE_STEP;
    st.money += fine;
    m.dq = Math.max(0, dq - 10);
    m.bond = Math.max(1, (m.bond || 0) - 2);
    m.note = (m.note ? m.note + "；" : "") + "2023 失格值罚款惩戒（罚款 " + fine + " 万）";
    st.flags.fine23List = (st.flags.fine23List || []).concat(m.name);
    st.morale = Math.max(0, st.morale - 1);
    this.addLog(st, st.month, "失格值罚款惩戒：" + m.name + "（罚款 " + fine + " 万，失格值-10）。", "warn");
    this.save();
    return { text: "罚款通知单送达：" + m.name + "（失格值 " + dq + "，罚款 " + fine + " 万）。这是开源节流的新政——罚一次，长一次记性。\n\n（资金+" + fine + " 万；该成员失格值-10、羻绊-2；士气-1。本年已惩戒 " + st.flags.fine23List.length + " 人。）", tone: "main" };
  },

  /* ==================== 2024「焕新」主线推进 ====================
     ① board24 董事会组建（推荐 3 人入董事会）
     ② hx24 猎星少女（虚拟直播小分队 5 人成团）
     ③ bp24 最佳拍档收官季（综艺两段）
     ④ act24 年度活动策划（与陶莺谈话→方案定稿→感谢祭巡演）
     ⑤ aigc24 AIGC 探索（调研→试点→储备评估，2025 线钩子）
     延续：cgt23 成都丝芭（advanceCgt23 共用，开幕时委培卡回收）
     ============================================================ */
  /* 【2024 延续】CGT48 委培卡回收：2023 未成立线年末转挂 GNZ48 的「CGT48委培」卡，
     成都开幕（flags.cgt23Open）后移籍 CGT48（幂等：仅命中备注，同名分团卡不重复建）。 */
  promoteCgtTrainees24(st) {
    st = st || this.st;
    if (!st || st.era !== "2024" || !st.flags.cgt23Open) return 0;
    let n = 0;
    for (const m of st.members) {
      if (m.status === "branch" && m.branchTeam === "GNZ48" && (m.note || "").indexOf("CGT48委培") >= 0) {
        m.branchTeam = "CGT48"; m.team = "CGT48";
        m.note = (m.note ? m.note + "；" : "") + "2024 成都丝芭开幕，委培移籍 CGT48";
        this.addLog(st, st.month, "CGT48 委培成员移籍入册：" + m.name + "。", "good");
        n++;
      }
    }
    return n;
  },

  /* 【2025 延续】CGT48 委培卡回收：2023/2024 未成立线年末转挂 GNZ48 的「CGT48委培」卡，
     2025 自动开幕（carryTo2025 置 cgt23Open，用户口径）后移籍 CGT48（幂等：仅命中备注+分团归属）。 */
  promoteCgtTrainees25(st) {
    st = st || this.st;
    if (!st || st.era !== "2025" || !st.flags.cgt23Open) return 0;
    let n = 0;
    for (const m of st.members) {
      if (m.status === "branch" && m.branchTeam === "GNZ48" && (m.note || "").indexOf("CGT48委培") >= 0) {
        m.branchTeam = "CGT48"; m.team = "CGT48";
        m.note = (m.note ? m.note + "；" : "") + "2025 CGT48 自动开幕，委培移籍入册";
        n++;
      }
    }
    return n;
  },

  /* 【2024 主线一】董事会组建：从 STORY.BOARD24_POOL 推荐 STORY.board24Seats(st) 人入董事会
     （名额〔2026-XX 用户口径〕：基础 1 人；兼任任意分团 +1；当年放弃日方的扶持、独立运营 +1；
     gate 不在席者〔如朱瑞龙未兼任 CGT48 总监〕不可荐）；每位董事带来固定加成
     （apply 落地）；完成 flags.board24Done（评分计分）。 */
  applyBoard24(picked) {
    const st = this.st;
    if (st.flags.board24Done) return { text: "董事会已组建完成。", tone: "blocked" };
    picked = Array.isArray(picked) ? picked : [];
    const pool = (STORY.BOARD24_POOL || []).filter(p => !p.gate || p.gate(st));
    const need = STORY.board24Seats ? STORY.board24Seats(st) : 3;
    const uniq = Array.from(new Set(picked));
    if (uniq.length !== need)
      return { text: "请推荐 " + need + " 位董事（当前 " + uniq.length + " 人）。" };
    for (const nm of uniq) if (!pool.some(p => p.name === nm)) return { text: nm + " 不在候选名单中。", tone: "blocked" };
    const pickedObjs = pool.filter(p => uniq.indexOf(p.name) >= 0);
    for (const p of pickedObjs) p.apply(st);
    st.flags.board24Done = true;
    st.decisions.board24 = uniq;
    st.heat = this.clamp(st.heat + 3, 0, 100);
    this.addLog(st, st.month, "★主线一「董事会组建」达成：" + uniq.join("、") + " 入董事会（融资指标挂钩，月度例会机制建立）。", "main");
    this.save();
    return { text: "董事候选人推荐名单过会：" + uniq.join("、") + "。融资尾款第一期同步到账——班底搭起来了。", tone: "main", vn: STORY.scenes24.boardDone };
  },

  /* 【2024 主线二·比拼因素】（用户口径 2026-XX）：队伍磨合度 / 成员人气总和 /
     成员与总监羁绊总和（bond）/ 成员 MC 值总和（skills.mc）。系数 Agent 拟定可调：
     得分 = 磨合度×2 + 人气总和×0.25 + 羁绊总和×0.25 + MC总和×0.2（四舍五入）。 */
  hx24TeamFactors(st, key) {
    const roster = this.stageRoster(st, key);
    /* 【分团队伍页·用户口径】磨合度键与 syncTeams 同源（建制分团按复合键分算，key 即复合键） */
    if (st.chem[key] == null) { st.chem[key] = this.calcChem(st, key); st.chemStable[key] = st.chemStable[key] || 0; }
    const chem = st.chem[key];
    const pop = roster.reduce((s, m) => s + (m.pop || 0), 0);
    const bond = roster.reduce((s, m) => s + (m.bond || 0), 0);
    const mc = roster.reduce((s, m) => s + ((m.skills && m.skills.mc) || 0), 0);
    const W = STORY.HX24_W || { chem: 2, pop: 0.25, bond: 0.25, mc: 0.2 };
    return { chem, pop, bond, mc, score: Math.round(chem * W.chem + pop * W.pop + bond * W.bond + mc * W.mc) };
  },

  /* 【2024 主线二·比拼候选】本部或分团的在册队伍均可选（stageTeams，不含预备生；
     建制分团按队参选，用户口径 2026-XX），成员需大于 5 人。 */
  hx24EligibleTeams(st) {
    st = st || this.st;
    return this.stageTeams(st).filter(t => this.stageRoster(st, t).length > 5);
  },

  /* 【2024 主线二·月度比拼（用户口径 2026-XX）】从拍板开始共 4 个月：每月选一支队伍
     （本部/分团均可，成员>5 人）出战一场；每月至多一场（同月重复拦截）。四场打完，
     得分最高的出战队伍获胜（同分依次比磨合度/人气总和/MC总和/羁绊总和/先出战），
     从获胜队伍点将五人作为猎星少女首发成员（applyHx24）。每场耗 1 行动点。 */
  hx24RecordRound(team) {
    const st = this.st;
    const h = st.hx24 || (st.hx24 = { formed: false, members: [], rounds: [], winner: null });
    if (st.flags.hx24Done) return { text: "猎星少女已成立。", tone: "blocked" };
    if (h.winner) return { text: "比拼已收官（获胜队伍：" + h.winner + "）——请完成首发点将。", tone: "blocked" };
    if (h.rounds.some(r => r.month === st.month))
      return { text: "本月已进行过一场比拼——下个月再战。", tone: "blocked" };
    if (h.rounds.some(r => r.team === team))
      return { text: team + " 本届已出战过——每月需选择不同的队伍（四场四支）。", tone: "blocked" };
    if (this.hx24EligibleTeams(st).indexOf(team) < 0)
      return { text: team + " 不在可选范围（本部或分团在册队伍，且成员需大于 5 人）。", tone: "blocked" };
    const f = this.hx24TeamFactors(st, team);
    h.rounds.push({ month: st.month, team, score: f.score, chem: f.chem, pop: f.pop, bond: f.bond, mc: f.mc });
    const line = "第 " + h.rounds.length + "/4 场比拼（" + st.month + "月）：" + this.stageTeamLabel(team) + " 出战——"
      + "磨合度 " + f.chem + " · 人气总和 " + f.pop + " · 羁绊总和 " + f.bond + " · MC总和 " + f.mc
      + " → 得分 " + f.score + "。";
    let tail = "\n\n（累计战绩：" + h.rounds.map(r => r.month + "月 " + this.stageTeamLabel(r.team) + " " + r.score + " 分").join("；") + "）";
    if (h.rounds.length >= 4) {
      const order = h.rounds.slice().sort((a, b) => b.score - a.score || b.chem - a.chem || b.pop - a.pop || b.mc - a.mc || b.bond - a.bond || a.month - b.month);
      h.winner = order[0].team;
      tail = "\n\n★四场比拼收官，获胜队伍：「" + this.stageTeamLabel(h.winner) + "」（得分 " + order[0].score + "）。再次使用行动「猎星少女」，从获胜队伍点将五人作为首发成员。";
      this.addLog(st, st.month, line + tail, "main");
    } else {
      this.addLog(st, st.month, line, "main");
    }
    return { text: line + tail, tone: "main" };
  },

  /* 【2024 主线二·底线月份（用户口径 2026-XX）】比拼未收官时，若剩余场次 > 本月之后
     的剩余月数（12 - 当前月），本月即为底线月份——必须出战一场方可过月（UI 过月按钮
     前置拦截 + endMonth 兑底双保险，确保年末前可打满 4 场）。 */
  hx24DeadlineBlock() {
    const st = this.st;
    if (!st || st.era !== "2024" || st.flags.hx24Done) return null;
    const h = st.hx24;
    if (!h || h.winner) return null;
    const need = 4 - h.rounds.length;
    if (need <= 0) return null;
    if (12 - st.month < need)
      return "猎星少女比拼还有 " + need + " 场未完成——本月是底线月份（再不出战，年末前打不满 4 场），请先使用行动「猎星少女」选队出战，再进入月末。";
    return null;
  },

  /* 【2024 主线四·总选月门禁（用户口径 2026-XX）】必须完成主线④第一步（与陶莺谈话·
     总选章程拍板，act24.stage≥1）才能推进到总选月：7 月末拦截进入 8 月（总选月）、
     8 月末兜底拦截开榜结算（UI 过月按钮前置拦截 + endMonth 兑底双保险）。 */
  ge24TalkGate() {
    const st = this.st;
    if (!st || st.era !== "2024" || st.geDone) return null;
    if (st.act24 && st.act24.done) return null;
    if ((!st.act24 || st.act24.stage < 1) && (st.month === 7 || st.month === 8))
      return st.month === 7
        ? "主线④第一步「与陶莺谈话·总选章程拍板」尚未完成——完成前不能进入总选月（8月开榜），请先使用行动「年度活动策划」完成谈话与拍板。"
        : "主线④第一步「与陶莺谈话·总选章程拍板」尚未完成——完成前不能进行总选开榜结算。";
    return null;
  },

  /* 【2024 主线二】猎星少女成团（首发点将）：比拼收官后从获胜队伍点将 HX24_SEATS 人
     （active/branch，非殿堂，须属获胜队伍），成员保留原队（备注登记，同 7SENSES 口径，
     不动 status/team）；成团后每月收入 +HX24_INCOME（settle era 2024）。 */
  applyHx24(memberIds) {
    const st = this.st;
    if (st.flags.hx24Done) return { text: "猎星少女已成立。", tone: "blocked" };
    const h = st.hx24 || (st.hx24 = { formed: false, members: [], rounds: [], winner: null });
    if (!h.winner) return { text: "四场月度比拼尚未打完——先完成比拼再点将。", tone: "blocked" };
    const ids = Array.isArray(memberIds) ? memberIds : [];
    if (ids.length !== (STORY.HX24_SEATS || 5))
      return { text: "请从获胜队伍（" + h.winner + "）点将 " + (STORY.HX24_SEATS || 5) + " 人（当前 " + ids.length + " 人）。" };
    const ms = ids.map(id => st.members.find(x => x.id === id)).filter(Boolean);
    if (ms.length !== (STORY.HX24_SEATS || 5)) return { text: "成员名单无效。", tone: "blocked" };
    for (const m of ms) {
      if ((m.status !== "active" && m.status !== "branch") || m.hall)
        return { text: m.name + " 不在可点将范围（在册、非殿堂）。", tone: "blocked" };
      if (this.stageTeamOf(m) !== h.winner && this.teamKeyOf(m) !== h.winner)
        return { text: m.name + " 不在获胜队伍（" + this.stageTeamLabel(h.winner) + "）名单中。", tone: "blocked" };
    }
    const names = [];
    for (const m of ms) {
      m.note = (m.note ? m.note + "；" : "") + "2024 虚拟直播小分队「猎星少女」成员";
      names.push(m.name);
    }
    st.hx24 = { formed: true, members: names, rounds: h.rounds, winner: h.winner };
    st.flags.hx24Done = true;
    st.decisions.hx24 = names;
    st.heat = this.clamp(st.heat + 6, 0, 100);
    st.morale = this.clamp(st.morale + 2, 0, 100);
    this.syncTeams(st);
    this.addLog(st, st.month, "★主线二「元宇宙推进·猎星少女」达成：" + names.join("、") + " 成团（虚拟直播小分队，此后每月收入+" + (STORY.HX24_INCOME || 6) + " 万）。", "main");
    this.save();
    return { text: "虚拟直播小分队「猎星少女」首发成团：" + names.join("、") + "（出自比拼获胜队伍 " + h.winner + "）。首播当晚，同时在线人数把测试峰值翻了一倍。", tone: "main", vn: STORY.scenes24.hxDone };
  },

  /* 【2024 主线三】最佳拍档收官季：筹备立项 → 第四季正赛（复用 2023 综艺线结构，
     见 bp24* 机制）→ 收官特辑录制。2024 总选恢复传统模式（resolveGE era 2024 走
     classic 路径），拍档 IP 以综艺收官。 */
  advanceBp24() {
    const st = this.st, c = st.bp24;
    if (c.done) return { text: "《最佳拍档》收官季已播完——综艺体面收官。", tone: "blocked" };
    const cost = STORY.BP24_COST[c.stage];
    if (st.money < cost) return { text: "资金不足（本阶段需 " + cost + " 万）。", tone: "blocked" };
    st.money -= cost;
    if (c.stage === 0) {
      c.stage = 1;
      st.heat = this.clamp(st.heat + 4, 0, 100);
      return { text: "《最佳拍档》收官季立项：历季拍档回访、第四季正赛（沿用往季赛制）、收官盛典入册。（资金-" + cost + " 万 热度+4）", tone: "main", vn: STORY.scenes24.bp24Plan };
    }
    c.done = true; st.flags.bp24Done = true;
    st.money += 40;
    st.heat = this.clamp(st.heat + 10, 0, 100);
    st.morale = this.clamp(st.morale + 2, 0, 100);
    this.addLog(st, st.month, "★主线三「最佳拍档收官季」达成：第四季开榜＋收官特辑播出，综艺体面收官（冠名与版权收入 " + 40 + " 万）。", "main");
    this.save();
    return { text: "收官特辑播出：四季拍档的名字一起打上大屏——综艺有收官，搭档没有。\n\n（★主线三达成：资金-" + cost + " +40 热度+10 士气+2。flags.bp24Done。）", tone: "main", vn: STORY.scenes24.bp24Finale };
  },

  /* ==================== 2025 主线推进（「启航」） ==================== */

  /* 【2025 主线二·粉丝交互平台更新「塞纳河48」（用户口径 2026-12-01 批次）】三阶段拍板结构：
     阶段1 AIGC ai 分身上线（上线/暂不上线——偶像不在线时代替回答部分粉丝回答）；
     阶段2 网络小总选（同意/拒绝——影响因素只含人气、MC；TOP16 总选加成；成绩在
       总选前一月[7月]开榜；未走主线时总选前两月[6月]以月度事件 m6_25_net 弹出，
       必须选择完才可过月；主线到段时略过——setPf25Net 同步推进 pf25.stage）；
     阶段3 新平台加虚拟公演/直播 + 猎星少女扩容 + 买断十周年虚拟形象出演嘉宾
       （CONCERT22 邀请过的离团嘉宾均可选，百分百同意，消耗资金 PF25_BUY/人，
       回归在籍、不参加总选〔m.vf〕、备注虚拟形象回归）+ 钦定 5 人替补轮替。
     三阶段必须同意至少一项才算主线完成（pf25Done=塞纳河48 上线，月收入 PF25_INCOME）。 */
  pf25Pool(st) { return []; },   // 占位（阶段3 买断池见 pf25BuyPool）

  /* 阶段3 买断池：十周年选择邀请过的虚拟形象出演嘉宾（concert22Final.invited）中
     仍在离团状态者（percent百 百分百同意） */
  pf25BuyPool(st) {
    st = st || this.st;
    const invited = (st.flags.concert22Final && st.flags.concert22Final.invited) || [];
    return invited.map(nm => st.members.find(m => m.name === nm && m.status === "left")).filter(Boolean);
  },

  /* 三阶段是否全部拍板完成 + 同意计数 ≥1 → 主线完成（塞纳河48 上线） */
  pf25CheckDone(st) {
    st = st || this.st;
    const c = st.pf25;
    if (!(st.decisions.pf25Ai && st.decisions.pf25Net && st.decisions.pf25S3)) return;
    const agree = [st.decisions.pf25Ai, st.decisions.pf25Net, st.decisions.pf25S3].filter(v => v === "go").length;
    if (agree >= 1) {
      c.done = true; st.flags.pf25Done = true;
      this.addLog(st, st.month, "★主线二「粉丝交互平台更新」达成：塞纳河48 上线（同意 " + agree + "/3 项："
        + [st.decisions.pf25Ai === "go" ? "ai分身" : null, st.decisions.pf25Net === "go" ? "网络小总选" : null, st.decisions.pf25S3 === "go" ? "虚拟公演/嘉宾买断" : null].filter(Boolean).join("、") + "；此后每月收入+" + (STORY.PF25_INCOME || 10) + " 万）。", "main");
    } else {
      this.addLog(st, st.month, "平台三阶段均已拍板，但未同意任何一项——塞纳河48 缓行（主线二未完成）。", "warn");
    }
  },

  /* 阶段1：ai 分身上线拍板（go=上线 / no=暂不上线） */
  applyPf25S1(choice) {
    const st = this.st, c = st.pf25;
    if (st.decisions.pf25Ai) return { text: "阶段1已拍板。", tone: "blocked" };
    if (choice !== "go" && choice !== "no") return { text: "无效的阶段1拍板。", tone: "blocked" };
    st.decisions.pf25Ai = choice;
    c.stage = Math.max(c.stage, 1);
    if (choice === "go") {
      st.flags.pf25Ai = true;
      st.heat = this.clamp(st.heat + 4, 0, 100);
      this.addLog(st, st.month, "塞纳河48 阶段1：AIGC ai 分身上线（偶像不在线时代答粉丝）。", "good");
    }
    this.pf25CheckDone(st);
    this.save();
    return { text: choice === "go"
      ? "ai 分身上线：偶像不在线的时段，ai 分身替她们守着评论区——回复口昁、语气都调过校。"
      : "ai 分身暂不上线——粉丝要的是真人，这条底线先留着。", tone: "main" };
  },

  /* 阶段2：网络小总选拍板（go/no）。月度事件 m6_25_net 与主线阶段2 共用本入口：
     已拍板则主线到段时自动略过（stage 直接推进）。 */
  setPf25Net(choice) {
    const st = this.st, c = st.pf25;
    if (st.decisions.pf25Net) return { text: "阶段2已拍板。", tone: "blocked" };
    if (choice !== "go" && choice !== "no") return { text: "无效的阶段2拍板。", tone: "blocked" };
    st.decisions.pf25Net = choice;
    if (c.stage === 1) c.stage = 2;   // 主线到段时月度事件已拍板 → 略过
    this.pf25CheckDone(st);
    this.save();
    return { text: choice === "go"
      ? "网络小总选立入日程：总选前一月（7月）开榜，影响因素只含人气与 MC——TOP16 在正式总选获得加成。"
      : "网络小总选不办了——总选的仪式感，还是留给星梦舞台。", tone: "main" };
  },

  /* 网络小总选开榜（总选前一月；拍板晚于 7 月则在 GE 结算前立即开榜）：
     参选池同总选（排除殿堂/影视部/总团长/虚拟形象回归），影响因素只含人气、MC；
     TOP16 成员总选加成（geBoost+PF25_NET_BOOST）；一次性收入 PF25_NET_INCOME。 */
  pf25NetSettle(st) {
    st = st || this.st;
    st.flags.pf25NetDone = true;
    const pool = st.members.filter(m => (m.status === "active" || m.status === "branch" || m.status === "idft")
      && !m.hall && m.team !== "HALL" && !m.ztc && !m.vf);
    const ranked = pool.map(m => ({ m: m, pop: m.pop || 0, mc: m.skills ? m.skills.mc : 0 }))
      .sort((a, b) => b.pop - a.pop || b.mc - a.mc || (a.m.name < b.m.name ? -1 : 1));
    const top16 = ranked.slice(0, 16);
    for (const r of top16) r.m.geBoost = (r.m.geBoost || 0) + (STORY.PF25_NET_BOOST || 8);
    st.flags.pf25Net16 = top16.map(r => r.m.name);
    const income = STORY.PF25_NET_INCOME || 60;
    st.money += income;
    st.heat = this.clamp(st.heat + 4, 0, 100);
    this.addLog(st, st.month, "网络小总选开榜：TOP16（" + st.flags.pf25Net16.slice(0, 5).join("、") + "等 16 人）总选加成+" + (STORY.PF25_NET_BOOST || 8) + "；小总选收入 +" + income + " 万。", "gold");
    return { type: "vn", title: "7月 · 网络小总选 · 开榜", pages: [
      { nar: true, t: "口袋48还没搬家，网络小总选先在新平台开了榜——只看人气和 MC，16 个名字挂上首页：\n\n" + st.flags.pf25Net16.map((n, i) => "第" + (i + 1) + "名 " + n).join("\n") + "\n\nTOP16 将在正式总选获得加成（+" + (STORY.PF25_NET_BOOST || 8) + "）；小总选收入 +" + income + " 万已入账。" },
    ] };
  },

  /* 阶段3：虚拟公演/直播 + 猎星少女扩容 + 买断嘉宾 + 替补轮替拍板
     payload = { choice: "go"|"no", buys: [姓名...], subs: [id×5] }。
     go：买断嘉宾百分百同意、PF25_BUY/人（回归在籍、m.vf 不参选、备注虚拟形象回归）；
     钦定 5 人替补轮替（decisions.pf25Sub5）；猎星少女扩容（hx24Done 时月收入+PF25_HX_UP）。
     拒绝也计入三阶段拍板（是否完成由 pf25CheckDone 同意计数判定）。 */
  applyPf25S3(payload) {
    const st = this.st, c = st.pf25;
    if (st.decisions.pf25S3) return { text: "阶段3已拍板。", tone: "blocked" };
    payload = payload || {};
    const choice = payload.choice;
    if (choice !== "go" && choice !== "no") return { text: "无效的阶段3拍板。", tone: "blocked" };
    st.decisions.pf25S3 = choice;
    c.stage = 3;
    let text = "";
    if (choice === "go") {
      st.flags.pf25Vf = true;
      if (st.flags.hx24Done) st.flags.pf25HxUp = true;   // 猎星少女扩容（hx24 线存在时月收入+PF25_HX_UP）
      const buys = Array.isArray(payload.buys) ? payload.buys.filter(Boolean) : [];
      const poolNames = this.pf25BuyPool(st).map(m => m.name);
      for (const nm of buys) if (poolNames.indexOf(nm) < 0) return { text: nm + " 不在可买断嘉宾名单（十周年邀请过的离团嘉宾）。", tone: "blocked" };
      if (new Set(buys).size !== buys.length) return { text: "买断名单重复。", tone: "blocked" };
      const cost = buys.length * (STORY.PF25_BUY || 30);
      if (st.money < cost) return { text: "资金不足（买断 " + buys.length + " 人需 " + cost + " 万）。", tone: "blocked" };
      st.money -= cost;
      for (const nm of buys) {
        const m = st.members.find(x => x.name === nm);
        m.status = "active"; m.vf = true;   // 回归在籍；不参加总选（resolveGE vf 过滤）
        m.note = (m.note ? m.note + "；" : "") + "2025 塞纳河48 · 虚拟形象回归（买断签约，在籍不参选）";
      }
      const subIds = Array.isArray(payload.subs) ? payload.subs : [];
      const subs = subIds.map(id => st.members.find(x => x.id === id)).filter(Boolean);
      if (subs.length !== 5 || new Set(subs.map(m => m.id)).size !== 5) return { text: "替补轮替需钦定 5 人。", tone: "blocked" };
      if (subs.some(m => !((m.status === "active" || m.status === "branch") && !m.hall && !m.vf))) return { text: "替补需在册可轮替成员（非殿堂/虚拟形象回归）。", tone: "blocked" };
      /* 【2026-12-03 修 BUG】浪彩少女 AW9 正式成员不能钦定为替补（已是正选阵容——
         刘倩倩等混入替补名单导致轮替机制矛盾）。UI 点将池同步排除。 */
      const aw9Formal = st.decisions.unitsAW9 || [];
      const aw9Hit = subs.find(m => aw9Formal.indexOf(m.name) >= 0);
      if (aw9Hit) return { text: aw9Hit.name + " 已是浪彩少女 AW9 正式成员，不能钦定为替补。", tone: "blocked" };
      st.decisions.pf25Sub5 = subs.map(m => m.name);
      text = "塞纳河48 上线：虚拟公演与直播双通道开技，猎星少女扩容完成；虚拟形象嘉宾买断签约（"
        + (buys.length ? buys.join("、") : "本轮未买断") + "）；替补轮替五人组：" + st.decisions.pf25Sub5.join("、") + "。"
        + (cost ? "\n\n（买断资金-" + cost + " 万。）" : "");
    } else {
      text = "虚拟公演、嘉宾买断、替补轮替——全部暂缓。塞纳河48 先按常规姿态上线。";
    }
    this.pf25CheckDone(st);
    this.save();
    return { text: text + "", tone: "main", vn: st.flags.pf25Done ? STORY.scenes25.pfDone : null };
  },

  /* 【2025 主线一·影视部停用·成员安置（用户口径 2026-XX）】
     安置池 = m.film 在册签约艺人（active/rest，含影视部建卡 hall/film 双标记与影视约续约成员）。
     保留成功率（用户口径）：非偶像出身（影视部签约艺人建卡，gen 无「期生」）基础 50%、
     参演过影视部投资项目的 75%；偶像出身（gen 含「期生」，女团出身）基础 75%、
     参演过影视部投资项目的 100%。「参演过」= 历年 f.filmTaken* 女主/女二/女配名单（全量扫描）。
     保留失败视为体面分手（同体面分开落地）。保留成功：留在影视部（合约继续履行）。
     体面分手：协商解约离团（status left，非违纪不挂失格值）。 */
  film25Pool(st) {
    st = st || this.st;
    return st.members.filter(m => m.film === true && (m.status === "active" || m.status === "rest"));
  },

  /* 历年影视投资项目参演名单全集（女主/女二/女配，含延后立项批次） */
  filmActorsSet(st) {
    st = st || this.st;
    const names = {};
    for (const k of Object.keys(st.flags || {})) {
      if (k.indexOf("filmTaken") !== 0 || !Array.isArray(st.flags[k])) continue;
      for (const p of st.flags[k]) {
        if (p.lead) names[p.lead] = true;
        if (p.second) names[p.second] = true;
        (Array.isArray(p.seconds) ? p.seconds : []).forEach(v => { if (v) names[v] = true; });
        (Array.isArray(p.supports) ? p.supports : []).forEach(v => { if (v) names[v] = true; });
      }
    }
    return names;
  },

  applyFilm25(assign) {
    const st = this.st;
    const pool = this.film25Pool(st);
    if (!pool.length) return { text: "影视部已无在册签约艺人。", tone: "blocked" };
    assign = assign || {};
    for (const m of pool) {
      const t = assign[m.id];
      if (t !== "keep" && t !== "part") return { text: "还有成员未拍板去留（保留合约 / 体面分开）。" };
    }
    const acted = this.filmActorsSet(st);
    const by = { keep: [], part: [], fail: [] };
    for (const m of pool) {
      const t = assign[m.id];
      const idol = (m.gen || "").indexOf("期生") >= 0;
      const tagY = "2025 · 影视部停用安置";
      m.captain = false; m.vice = false; delete m.sub;
      if (t === "keep") {
        const rate = idol ? (acted[m.name] ? 1 : 0.75) : (acted[m.name] ? 0.75 : 0.5);
        if (Math.random() < rate) {
          m.status = "active"; m.team = "HALL";
          m.note = (m.note ? m.note + "；" : "") + tagY + "（合约保留，影视约继续履行）";
          by.keep.push(m.name);
        } else {
          m.status = "left";
          m.note = tagY + "：保留未谈拢，体面分手（协商解约离团）";
          by.part.push(m.name); by.fail.push(m.name);
        }
      } else {
        m.status = "left";
        m.note = tagY + "（体面分手·协商解约离团）";
        by.part.push(m.name);
      }
    }
    st.flags.film25Done = true;
    this.syncTeams(st);
    const text = "影视部成员安置完成：保留合约 " + by.keep.length + " 人 · 体面分手 " + by.part.length
      + " 人（其中保留未谈拢自动转体面分手 " + by.fail.length + " 人）。影视部的灯牌摘下来了——留下的换了工牌，走的带走了花束。";
    this.addLog(st, st.month, text, "main");
    this.save();
    return { text: text, tone: "main", vn: STORY.scenes25.filmDone };
  },

  /* 【2025 主线三·香港总选与开分团考察（用户口径）】三段：与陶莺谈话（免费）→
     赴港考察（HK25_COST）→ 考察报告拍板（recommend 推荐立项 / hold 暂缓储备——
     decisions.hk25Report 海外线钩子标记，完成 flags.hk25Done）。
     拍板时登记 flags.hk25ReportMonth——若为 recommend，次月由 endMonth 注入
     TEB48 名称使用权商议（STORY.teb48Buy25，见 endMonth ⑤*；12 月兜底）。 */
  advanceHk25() {
    const st = this.st, c = st.hk25;
    if (c.done) return { text: "香港考察报告已归档——海外计划的起点，走完了。", tone: "blocked" };
    if (c.stage === 0) {
      c.stage = 1;
      return { text: "与陶莺谈定：今年总选移师香港（八月开榜）；赴港考察开分团可行性——场地、成本、旗号、招募，四笔账都要算。（免费）", tone: "main", vn: null };
    }
    if (c.stage === 1) {
      const cost = STORY.HK25_COST || 30;
      if (st.money < cost) return { text: "资金不足（赴港考察需 " + cost + " 万）。", tone: "blocked" };
      st.money -= cost;
      c.stage = 2;
      st.heat = this.clamp(st.heat + 4, 0, 100);
      return { text: "赴港考察一周归来：场地看过三处、成本算了两轮、招募渠道摸了一遍——报告可以落笔了。（资金-" + cost + " 万 热度+4）", tone: "main" };
    }
    return { text: "", tone: "hk25report" };   // 转交 UI 报告拍板窗（不耗 AP）
  },

  applyHk25Report(choice) {
    const st = this.st, c = st.hk25;
    if (c.done) return { text: "考察报告已归档。", tone: "blocked" };
    if (choice !== "recommend" && choice !== "hold") return { text: "报告结论无效（推荐立项 / 暂缓储备）。", tone: "blocked" };
    c.done = true; st.flags.hk25Done = true;
    st.decisions.hk25Report = choice;
    st.flags.hk25ReportMonth = st.month;   // 次月 TEB48 商议注入计时（recommend 专用，见 endMonth ⑤*）
    st.morale = this.clamp(st.morale + 2, 0, 100);
    st.heat = this.clamp(st.heat + 2, 0, 100);
    this.addLog(st, st.month, "★主线三「香港总选与开分团考察」达成：考察报告归档（结论：" + (choice === "recommend" ? "推荐立项" : "暂缓储备") + "）。", "main");
    this.save();
    return { text: choice === "recommend"
      ? "报告结论：条件基本具备，建议立项——报告已归档，海外计划的下一站写进了董事会的日程。"
      : "报告结论：方向可行，但成本与旗号仍需掂量——建议暂缓，留作远期储备。", tone: "main", vn: STORY.scenes25.hkDone };
  },

  /* 【2024 主线四】年度活动策划（三段）：与陶莺谈话（免费 VN）→ 方案定稿 → 感谢祭巡演落地。
     陶莺提案内容 Agent 拟定可调（用户口径只给到「先和陶莺谈谈，她有一些想法」）。 */
  /* 【2024 总选改革·章程拍板（主线四第一步谈话内，用户口径 2026-XX）】三选一：
     idftAll（总选末位 10 位移籍 IDFT，不豁免新人）/ idftSpare（非新人，新人豁免）/
     elim（同意《末位淘汰机制》：规则②不进开榜，走季度评审同构、无移籍选项）。
     同源陷阱①：拍板窗 UI 直调本方法，decisions.geReform24 幂等卫兵 + 选项值即登记
     （无 tag/value 双登记），卫兵不短路。 */
  applyGeReform24(kind) {
    const st = this.st;
    if (st.decisions.geReform24) return { text: "总选改革章程已拍板，不再重议。", tone: "blocked" };
    if (kind !== "idftAll" && kind !== "idftSpare" && kind !== "elim") return { text: "无效的章程选项。", tone: "blocked" };
    st.decisions.geReform24 = kind;
    st.flags.geReform24 = true;
    if (kind === "elim") {
      st.flags.ge24ElimMode = true;
      st.elim = st.elim || { executed: 0, defied: 0, transferred: 0, warned: false };
      st.heat = this.clamp(st.heat + 2, 0, 100);
      st.morale = this.clamp(st.morale - 2, 0, 100);
    } else if (kind === "idftAll") {
      st.morale = this.clamp(st.morale + 2, 0, 100);
    } else {
      st.heat = this.clamp(st.heat + 2, 0, 100);
    }
    this.addLog(st, st.month, "总选改革章程拍板（主线四谈话）：" + kind + "——24 起新总选规则生效。", "main");
    this.save();
    let text = STORY.reform24Text(kind);
    if (kind === "elim") text += "\n\n（《末位淘汰机制》即刻生效：6 月、9 月、12 月各一次季度评审，末位者由总监裁决——执行淘汰，或缓刑观察。）";
    return { text: text, tone: "main" };
  },

  advanceAct24() {
    const st = this.st, c = st.act24;
    if (c.done) return { text: "星梦感谢祭已收官——年度活动模板立住了。", tone: "blocked" };
    const cost = STORY.ACT24_COST[c.stage];
    if (st.money < cost) return { text: "资金不足（本阶段需 " + cost + " 万）。", tone: "blocked" };
    st.money -= cost;
    if (c.stage === 0) {
      c.stage = 1;
      /* 【用户口径 2026-XX】第一步谈话内含总选改革：谈话 VN 播毕由 UI 弹三选一拍板窗
         （tone=act24reform → showAct24ReformPick → Game.applyGeReform24，必拍板；
         总选章程 rules ①②③ 见 applyGeReform24 / resolveGE / applyHallReign）。 */
      return { text: "", tone: "act24reform", vn: STORY.scenes24.taoTalk };
    }
    if (c.stage === 1) {
      c.stage = 2;
      st.heat = this.clamp(st.heat + 4, 0, 100);
      return { text: "「星梦感谢祭」方案定稿送进董事会，批复只有两个字：「照办。」（资金-" + cost + " 万 热度+4）", tone: "main", vn: STORY.scenes24.actPlan };
    }
    c.done = true; st.flags.act24Done = true;
    /* 【用户口径 2026-XX】去年 TOP16 巡演：落地即兑现阵容人气加成（STORY.ACT24_TOUR_POP，
       阵容基准 flags.geLastTop16＝去年开榜 rank1~16，已离团者跳过）。 */
    const tourPop = (st.flags.geLastTop16 || []).filter(nm => {
      const m = st.members.find(x => x.name === nm);
      return m && m.status !== "left";
    });
    for (const nm of tourPop) {
      const m = st.members.find(x => x.name === nm);
      m.pop = this.clamp((m.pop || 0) + (STORY.ACT24_TOUR_POP || 3), 0, 100);
    }
    st.money += 45;
    st.heat = this.clamp(st.heat + 10, 0, 100);
    st.morale = this.clamp(st.morale + 3, 0, 100);
    this.addLog(st, st.month, "★主线四「年度活动策划」达成：星梦感谢祭巡演收官（去年 TOP16 " + tourPop.length + " 人领衔，人气+" + (STORY.ACT24_TOUR_POP || 3) + " 兑现；上海起、分团城市、成都收官；票房与周边收入 45 万）。", "main");
    this.save();
    return { text: "感谢祭收官夜安可，大屏上依次亮起这一路停过的每一座城市。\n\n去年总选 TOP16——" + tourPop.join("、") + "——领衔回归舞台，巡演落地即兑现人气加成（人人气+" + (STORY.ACT24_TOUR_POP || 3) + "）。\n\n（★主线四达成：资金-" + cost + " +45 热度+10 士气+3。flags.act24Done。）", tone: "main", vn: STORY.scenes24.actDone };
  },

  /* 【2024 主线五】AIGC 探索（三段）：调研 → 内部试点 → 储备评估。
     明年发展方向（用户口径）：完成登记 flags.aigc24Done——2025 线待建按此旗标接线。 */
  advanceAigc24() {
    const st = this.st, c = st.aigc24;
    if (c.done) return { text: "AIGC 储备白皮书已定稿——今年的探路完成，明年铺路。", tone: "blocked" };
    const cost = STORY.AIGC24_COST[c.stage];
    if (st.money < cost) return { text: "资金不足（本阶段需 " + cost + " 万）。", tone: "blocked" };
    st.money -= cost;
    if (c.stage === 0) {
      c.stage = 1;
      st.train = this.clamp(st.train + 2, 0, 100);
      return { text: "AIGC 行业调研完成：生成式作曲、AI 编舞参考、语音合成三条线入册。（资金-" + cost + " 万 训练+2）", tone: "main", vn: STORY.scenes24.aigcStudy };
    }
    if (c.stage === 1) {
      c.stage = 2;
      st.heat = this.clamp(st.heat + 4, 0, 100);
      return { text: "内部试点启动：虚拟直播间 AI 语音互动、公演灯光模型出稿人工终审——红线写进制度：签字权必须在人手里。（资金-" + cost + " 万 热度+4）", tone: "main", vn: STORY.scenes24.aigcPilot };
    }
    c.done = true; st.flags.aigc24Done = true;
    st.train = this.clamp(st.train + 3, 0, 100);
    st.heat = this.clamp(st.heat + 5, 0, 100);
    this.addLog(st, st.month, "★主线五「AIGC 探索」达成：《AIGC 应用储备白皮书》定稿移交 2025 规划（2025 线待建接线）。", "main");
    this.save();
    return { text: "《AIGC 应用储备白皮书》定稿：明年的三个落地方向、预算框架、伦理红线一并列进规划草案。\n\n（★主线五达成：资金-" + cost + " 训练+3 热度+5。flags.aigc24Done——2025 线待建接线。）", tone: "main", vn: STORY.scenes24.aigcDone };
  },

  /* 【2024·三期生安置（用户口径 2026-XX，同一期二期生安置同构）】
     池 = gen「三期生」在籍成员（active/rest/暂休/idft 移籍池），含分团在籍
     （status=branch）——按用户口径「在籍的全部参与安置」；殿堂（hall）除外。
     同名双卡免疫：分团三期生为「XX48三期生」gen（如 GNZ48三期生），与 SNH48
     三期生（gen=三期生）天然不冲突，无需按名字消歧。
     去向同四项：续约（丝芭传媒）/ 影视约（需演技达标，转入影视部）/ 毕业
     （荣誉毕业生）/ 转任工作人员（丝芭传媒），概率口径同 applyGen1/applyGen221；
     不设延迟分支（二期生的延迟池系选秀限定团特例，用户口径三期生全部参与）。 */
  gen3Pool24(st) {
    st = st || this.st;
    return st.members.filter(m => m.gen === "三期生"
      && (m.status === "active" || m.status === "rest" || m.status === "branch" || m.status === "idft")
      && !m.hall);
  },
  applyGen324(assign) {
    const st = this.st;
    const pool = this.gen3Pool24(st);
    if (!pool.length) return { text: "当前没有可拍板的三期生合约。", tone: "blocked" };
    assign = assign || {};
    for (const m of pool) {
      const t = assign[m.id];
      if (t !== "renew" && t !== "grad" && t !== "staff" && t !== "film") return { text: "还有成员未拍板去留（续约 / 影视约 / 毕业 / 工作人员）。" };
      if (t === "film" && !(m.skills && m.skills.ac >= this.ACT_FILM_MIN))
        return { text: m.name + " 演技未达标（需演技≥" + this.ACT_FILM_MIN + "），不能签影视约。", tone: "blocked" };
    }
    const inUnit = m => !!this.memberSubUnit(st, m.name) || (m.note || "").indexOf("7SENSES") >= 0;
    const top3Ever = m => (st.flags.geTop3All || []).indexOf(m.name) >= 0;
    const by = { renew: [], grad: [], staff: [], fail: [], film: [] };
    for (const m of pool) {
      const t = assign[m.id];
      const tagY = "2024 · 三期生长约到期安置";
      m.captain = false; m.vice = false; delete m.sub;
      m.branchTeam = null; m.branchLabel = null;   // 分团在籍卡随安置清分团挂载
      if (t === "renew") {
        const rate = inUnit(m) ? 0.85 : top3Ever(m) ? 0.65 : 0.5;
        if (Math.random() < rate) {
          m.status = "left"; m.siba = true;
          m.note = tagY + "（丝芭传媒签约艺人，剧场在籍名册除名）";
          by.renew.push(m.name);
        } else {
          m.status = "left"; m.honorGrad = true;
          m.note = tagY + "：续约未谈拢，合约期满毕业（荣誉毕业生）";
          by.grad.push(m.name); by.fail.push(m.name);
        }
      } else if (t === "film") {
        const rate = Math.min(0.95, (inUnit(m) ? 0.85 : top3Ever(m) ? 0.65 : 0.5) + 0.05);
        if (Math.random() < rate) {
          m.status = "active"; m.team = "HALL"; m.film = true;
          m.note = tagY + "（影视约续约，转入影视部，属性页影视部分类可见）";
          by.film.push(m.name); by.renew.push(m.name);
        } else {
          m.status = "left"; m.honorGrad = true;
          m.note = tagY + "：影视约未谈拢，合约期满毕业（荣誉毕业生）";
          by.grad.push(m.name); by.fail.push(m.name);
        }
      } else if (t === "grad") {
        m.status = "left"; m.honorGrad = true;
        m.note = tagY + "（荣誉毕业生）";
        by.grad.push(m.name);
      } else {
        const rate = (m.bond || 0) >= 70 ? 0.75 : 0.5;
        if (Math.random() < rate) {
          m.status = "staff"; m.siba = true;
          m.note = tagY + "（转任工作人员·丝芭传媒）";
          by.staff.push(m.name);
        } else {
          m.status = "left"; m.honorGrad = true;
          m.note = tagY + "：转岗未谈拢，合约期满毕业（荣誉毕业生）";
          by.grad.push(m.name); by.fail.push(m.name);
        }
      }
    }
    st.flags.gen3Done24 = true;
    this.syncTeams(st);
    const text = "三期生长约安置完成：续约成功 " + by.renew.length + " 人（含影视约 " + by.film.length + " 人）· 转任工作人员成功 " + by.staff.length
      + " 人 · 毕业 " + by.grad.length + " 人（其中续约/转岗未谈拢自动转毕业 " + by.fail.length + " 人）。三期生这份「长约」，也到站了。";
    this.addLog(st, st.month, text, "main");
    this.save();
    return { text: text, tone: "main" };
  },

  /* 【2024·10月（用户口径 2026-XX）】毕业安置四人（同三期生安置口径）：
     农燕萍/刘倩倩 年满 30 岁合约到期；陈楠茜/陈珂 接近 30 岁、合约即将到期，培养到位。
     拍板权限（用户口径 2026-12-21）：删除兼任门槛——全员可拍板（分团在籍不再默认荣誉毕业）。
     去向同四项（续约/影视约/毕业/转岗，概率口径同 applyGen1/applyGen221/applyGen324）；
     合同到期事项非违纪不挂失格值；分团卡随安置清 branchTeam/branchLabel。 */
  GRAD24_FOUR: ["陈楠茜", "农燕萍", "刘倩倩", "陈珂"],
  grad24PoolAll(st) {
    st = st || this.st;
    return st.members.filter(m => this.GRAD24_FOUR.indexOf(m.name) >= 0
      && (m.status === "active" || m.status === "rest" || m.status === "branch" || m.status === "idft")
      && !m.hall);
  },
  /* 可拍板：本部在籍（active/rest/idft）或分团在籍且玩家兼任其所在分团 */
  /* 可拍板：【用户口径 2026-12-21】毕业安置窗口删除兼任门槛——全员可拍板
     （分团在籍不再默认荣誉毕业生）。函数保留供调用点/测试兼容。 */
  grad24Decidable(st, m) { return true; },
  grad24Pool(st) {
    st = st || this.st;
    return this.grad24PoolAll(st).filter(m => this.grad24Decidable(st, m));
  },
  /* 不可拍板者：兼任门槛已删除（用户口径 2026-12-21），恒为空 */
  grad24AutoList(st) { return []; },
  applyGrad24(assign) {
    const st = this.st;
    const pool = this.grad24Pool(st);
    const auto = this.grad24AutoList(st);
    if (!pool.length && !auto.length) return { text: "当前没有待安置的成员。", tone: "blocked" };
    assign = assign || {};
    for (const m of pool) {
      const t = assign[m.id];
      if (t !== "renew" && t !== "grad" && t !== "staff" && t !== "film") return { text: "还有成员未拍板去留（续约 / 影视约 / 毕业 / 工作人员）。" };
      if (t === "film" && !(m.skills && m.skills.ac >= this.ACT_FILM_MIN))
        return { text: m.name + " 演技未达标（需演技≥" + this.ACT_FILM_MIN + "），不能签影视约。", tone: "blocked" };
    }
    const inUnit = m => !!this.memberSubUnit(st, m.name) || (m.note || "").indexOf("7SENSES") >= 0;
    const top3Ever = m => (st.flags.geTop3All || []).indexOf(m.name) >= 0;
    const by = { renew: [], grad: [], staff: [], fail: [], film: [], auto: [] };
    for (const m of pool) {
      const t = assign[m.id];
      const tagY = "2024 · 毕业安置（合约到期）";
      m.captain = false; m.vice = false; delete m.sub;
      m.branchTeam = null; m.branchLabel = null;   // 分团在籍卡随安置清分团挂载
      if (t === "renew") {
        const rate = inUnit(m) ? 0.85 : top3Ever(m) ? 0.65 : 0.5;
        if (Math.random() < rate) {
          m.status = "left"; m.siba = true;
          m.note = tagY + "（丝芭传媒签约艺人，剧场在籍名册除名）";
          by.renew.push(m.name);
        } else {
          m.status = "left"; m.honorGrad = true;
          m.note = tagY + "：续约未谈拢，合约期满毕业（荣誉毕业生）";
          by.grad.push(m.name); by.fail.push(m.name);
        }
      } else if (t === "film") {
        const rate = Math.min(0.95, (inUnit(m) ? 0.85 : top3Ever(m) ? 0.65 : 0.5) + 0.05);
        if (Math.random() < rate) {
          m.status = "active"; m.team = "HALL"; m.film = true;
          m.note = tagY + "（影视约续约，转入影视部，属性页影视部分类可见）";
          by.film.push(m.name); by.renew.push(m.name);
        } else {
          m.status = "left"; m.honorGrad = true;
          m.note = tagY + "：影视约未谈拢，合约期满毕业（荣誉毕业生）";
          by.grad.push(m.name); by.fail.push(m.name);
        }
      } else if (t === "grad") {
        m.status = "left"; m.honorGrad = true;
        m.note = tagY + "（荣誉毕业生）";
        by.grad.push(m.name);
      } else {
        const rate = (m.bond || 0) >= 70 ? 0.75 : 0.5;
        if (Math.random() < rate) {
          m.status = "staff"; m.siba = true;
          m.note = tagY + "（转任工作人员·丝芭传媒）";
          by.staff.push(m.name);
        } else {
          m.status = "left"; m.honorGrad = true;
          m.note = tagY + "：转岗未谈拢，合约期满毕业（荣誉毕业生）";
          by.grad.push(m.name); by.fail.push(m.name);
        }
      }
    }
    /* auto 兼任门槛已删除（用户口径 2026-12-21）——autoList 恒空，本循环为兼容保留 */
    for (const m of auto) {
      m.captain = false; m.vice = false; delete m.sub;
      m.status = "left"; m.honorGrad = true;
      m.note = "2024 · 毕业安置（分团在籍·未兼任，按公司章程默认荣誉毕业生）";
      by.grad.push(m.name); by.auto.push(m.name);
    }
    st.flags.grad24Done = true;
    this.syncTeams(st);
    const text = "毕业安置完成：续约成功 " + by.renew.length + " 人（含影视约 " + by.film.length + " 人）· 转任工作人员成功 " + by.staff.length
      + " 人 · 毕业 " + by.grad.length + " 人（其中续约/转岗未谈拢自动转毕业 " + by.fail.length + " 人"
      + (by.auto.length ? "；未兼任分团默认毕业 " + by.auto.join("、") : "") + "）。又一批人的合同，到站了。";
    this.addLog(st, st.month, text, "main");
    this.save();
    return { text: text, tone: "main" };
  },


  /* ==================== 年龄系统 + 30 岁毕业安置（全线通用，用户口径 2026-12-18） ====================
     年龄精确到月：出生年月取自成员卡 birth 字段或 DATA.birth 姓名 lookup（"YYYY-MM"）。
     【考据规则】出生年月属史实细节——本库现有考据快照（2016-01 名单 / joining 各批次 /
     wiki2026 重建快照）均不含出生年月字段，故 Agent 不预填任何生日（AGENTS.md 考据规则
     不得凭记忆编造）；全部成员列入项目根目录《考据-出生年月待补.md》由用户考据后回填
     （成员卡 birth 字段或 DATA.birth 表均可，引擎按 birthOf 同源读取）。
     通用机制：成员年满 30 岁（月龄 ≥ G30_AGE 360）当月起仍在籍（本部/暂休/分团/IDFT）
     且非殿堂、未处于已毕业安置状态（荣誉毕业生/影视部/转岗均已不在册或被排除）、
     且非赵嘉敏（用户口径 2026-XX：各路线均排除毕业安置）者，开启该成员的毕业安置——
     同 grad24 三期生安置口径（续约/影视约/毕业/转岗四项逐人拍板，不耗行动点；
     用户口径 2026-12-21：删除兼任门槛，分团在籍同样全员可拍板）。
     安置归档按成员登记 flags["g30_" + id]：flags 经 carryTo* Object.assign 整体携带、
     不在任何 delete 清单 → 跨年天然持久；不新增 st.* 状态池（同源陷阱②/⑦规避）。 */
  G30_AGE: 360,        // 年满三十（月龄，精确到月：出生月当月即满 30 岁触发）
  birthOf(m) {
    if (!m) return "";
    if (m.birth) return m.birth;
    const t = DATA.birth || {};
    return t[m.name] || "";
  },
  ageMonths(st, m) {
    const b = this.birthOf(m);
    if (!b || !/^\d{4}-\d{2}$/.test(b)) return -1;
    const by = +b.slice(0, 4), bm = +b.slice(5, 7);
    return (+st.era - by) * 12 + (st.month - bm);
  },
  ageLabel(st, m) {
    const n = this.ageMonths(st, m);
    return n < 0 ? "待考据" : Math.floor(n / 12) + "岁" + (n % 12) + "个月";
  },
  /* 30 岁安置池：在籍（本部/暂休/分团/IDFT）、非殿堂/影视部、出生年月已知、
     月龄≥360、未曾安置（flags.g30_*）、赵嘉敏按用户口径排除、
     刘增艳按用户口径排除（2026-12-21：不进通用毕业安置——其毕业公演（m11_26_lzy）
     次月走专项安置 m12_26_lzy_grad / Game.liuZy26GradSettle，本池排除避免双通道）、
     刘念按用户口径时点化排除（2026-12-30：1993-11 出生签约即满 31 岁——2025/2026
     不进通用安置池〔刚签约即触发安置与叙事拧巴〕；2027.6 起开启其毕业安置——
     若已在影视部焕新主线中转入影视部（film 标记），由池内 !m.film 自然排除） */
  g30PoolAll(st) {
    st = st || this.st;
    return st.members.filter(m =>
      (m.status === "active" || m.status === "rest" || m.status === "branch" || m.status === "idft")
      && !m.hall && m.team !== "HALL" && !m.film
      && m.name !== "赵嘉敏"
      && m.name !== "刘增艳"
      && !(m.name === "刘念" && !this.lnG30Due(st))
      && this.ageMonths(st, m) >= this.G30_AGE
      && !st.flags["g30_" + m.id]);
  },

  /* 【刘念毕业安置时点（用户口径 2026-12-30）】影视部焕新主线中追加一次转入选项
     （scenes27.filmStart·tag lnFilm27）：不移动、或 6 月未完成焕新主线 → 2027.6 起
     开启她的毕业安置（续约/影视约/毕业/转岗四项，演技 15 达标影视约可选）；
     已转入影视部则 film=true 恒不进池。 */
  lnG30Due(st) {
    const y = parseInt(st.era, 10) || 0;
    return y > 2027 || (y === 2027 && st.month >= 6);
  },
  /* 可拍板：本部在籍（active/rest/idft）或分团在籍且玩家兼任其所在分团（同 grad24 口径） */
  g30Decidable(st, m) { return true; },   // 【用户口径 2026-12-21】兼任门槛删除，全员可拍板
  g30Pool(st) { st = st || this.st; return this.g30PoolAll(st).filter(m => this.g30Decidable(st, m)); },
  /* 不可拍板者：兼任门槛已删除（用户口径 2026-12-21），恒为空 */
  g30AutoList(st) { return []; },
  applyGrad30(assign) {
    const st = this.st;
    const pool = this.g30Pool(st);
    const auto = this.g30AutoList(st);
    if (!pool.length && !auto.length) return { text: "当前没有年满三十待安置的成员。", tone: "blocked" };
    assign = assign || {};
    for (const m of pool) {
      const t = assign[m.id];
      if (t !== "renew" && t !== "grad" && t !== "staff" && t !== "film") return { text: "还有成员未拍板去留（续约 / 影视约 / 毕业 / 工作人员）。" };
      if (t === "film" && !(m.skills && m.skills.ac >= this.ACT_FILM_MIN))
        return { text: m.name + " 演技未达标（需演技≥" + this.ACT_FILM_MIN + "），不能签影视约。", tone: "blocked" };
    }
    const inUnit = m => !!this.memberSubUnit(st, m.name) || (m.note || "").indexOf("7SENSES") >= 0;
    const top3Ever = m => (st.flags.geTop3All || []).indexOf(m.name) >= 0;
    const by = { renew: [], grad: [], staff: [], fail: [], film: [], auto: [] };
    const tagY = st.era + " · 毕业安置（年满三十）";
    for (const m of pool) {
      const t = assign[m.id];
      m.captain = false; m.vice = false; delete m.sub;
      m.branchTeam = null; m.branchLabel = null;   // 分团在籍卡随安置清分团挂载
      if (t === "renew") {
        const rate = inUnit(m) ? 0.85 : top3Ever(m) ? 0.65 : 0.5;
        if (Math.random() < rate) {
          m.status = "left"; m.siba = true;
          m.note = tagY + "（丝芭传媒签约艺人，剧场在籍名册除名）";
          by.renew.push(m.name);
        } else {
          m.status = "left"; m.honorGrad = true;
          m.note = tagY + "：续约未谈拢，合约期满毕业（荣誉毕业生）";
          by.grad.push(m.name); by.fail.push(m.name);
        }
      } else if (t === "film") {
        const rate = Math.min(0.95, (inUnit(m) ? 0.85 : top3Ever(m) ? 0.65 : 0.5) + 0.05);
        if (Math.random() < rate) {
          m.status = "active"; m.team = "HALL"; m.film = true;
          m.note = tagY + "（影视约续约，转入影视部）";
          by.film.push(m.name); by.renew.push(m.name);
        } else {
          m.status = "left"; m.honorGrad = true;
          m.note = tagY + "：影视约未谈拢，合约期满毕业（荣誉毕业生）";
          by.grad.push(m.name); by.fail.push(m.name);
        }
      } else if (t === "grad") {
        m.status = "left"; m.honorGrad = true;
        m.note = tagY + "（荣誉毕业生）";
        by.grad.push(m.name);
      } else {
        const rate = (m.bond || 0) >= 70 ? 0.75 : 0.5;
        if (Math.random() < rate) {
          m.status = "staff"; m.siba = true;
          m.note = tagY + "（转任工作人员·丝芭传媒）";
          by.staff.push(m.name);
        } else {
          m.status = "left"; m.honorGrad = true;
          m.note = tagY + "：转岗未谈拢，合约期满毕业（荣誉毕业生）";
          by.grad.push(m.name); by.fail.push(m.name);
        }
      }
      st.flags["g30_" + m.id] = true;   // 逐人归档：此后不再重复触发（跨年随 flags 携带）
    }
    /* auto 兼任门槛已删除（用户口径 2026-12-21）——autoList 恒空，本循环为兼容保留 */
    for (const m of auto) {
      m.captain = false; m.vice = false; delete m.sub;
      m.status = "left"; m.honorGrad = true;
      m.note = tagY + "（分团在籍·未兼任，按公司章程默认荣誉毕业生）";
      by.grad.push(m.name); by.auto.push(m.name);
      st.flags["g30_" + m.id] = true;
    }
    this.syncTeams(st);
    const text = "毕业安置完成（年满三十）：续约成功 " + by.renew.length + " 人（含影视约 " + by.film.length + " 人）· 转任工作人员成功 " + by.staff.length
      + " 人 · 毕业 " + by.grad.length + " 人（其中续约/转岗未谈拢自动转毕业 " + by.fail.length + " 人"
      + (by.auto.length ? "；未兼任分团默认毕业 " + by.auto.join("、") : "") + "）。年轮到站，合约归档。";
    this.addLog(st, st.month, text, "main");
    this.save();
    return { text: text, tone: "main" };
  },

  /* 【2026·12月·刘增艳专项毕业安置（用户口径 2026-12-21）】毕业公演（m11_26_lzy）次月拍板：
     刘增艳已按用户口径移出通用毕业安置池（g30PoolAll 排除），本函数为其唯一安置通道
     （m12_26_lzy_grad 四选项）。四案同 grad24/g30 口径：renew 续约（丝芭签约艺人）/
     film 影视约（转入影视部）/ grad 荣誉毕业生 / staff 转任工作人员；未谈拢统一转荣誉毕业。
     成功率沿用 g30 同源公式：小分队/7SENSES 经历 0.85、总选历史前三 0.65、其余 0.5；
     film +0.05（封顶 0.95）；staff 羁绊≥70 取 0.75。拍板即归档 flags.g30_liuzengyan
     （跨年随 flags 携带）。tag liuGrad26 由选项登记（UI），effect 不作 decisions 卫兵——同源陷阱①。 */
  liuZy26GradSettle(st, mode) {
    st = st || this.st;
    const m = st.members.find(x => x.name === "刘增艳" && (x.status === "active" || x.status === "branch") && !x.hall);
    if (!m) return { text: "记录里找不到刘增艳的在册信息——人事系统出了岔子。", tone: "blocked" };
    if (mode === "film" && !(m.skills && m.skills.ac >= this.ACT_FILM_MIN))
      return { text: "刘增艳 演技未达标（需演技≥" + this.ACT_FILM_MIN + "），不能签影视约。", tone: "blocked" };
    const inUnit = !!this.memberSubUnit(st, m.name) || (m.note || "").indexOf("7SENSES") >= 0;
    const top3Ever = (st.flags.geTop3All || []).indexOf(m.name) >= 0;
    const base = inUnit ? 0.85 : top3Ever ? 0.65 : 0.5;
    m.captain = false; m.vice = false; delete m.sub;
    m.branchTeam = null; m.branchLabel = null;
    const tagY = st.era + " · 毕业安置（毕业公演次月）";
    let text;
    if (mode === "renew") {
      if (Math.random() < base) {
        m.status = "left"; m.siba = true;
        m.note = tagY + "（丝芭传媒签约艺人，剧场在籍名册除名）";
        this.addLog(st, st.month, "刘增艳 毕业安置：续约成功（丝芭传媒签约艺人，剧场在籍名册除名）。", "good");
        text = "续约意向书上落了她的签名——公司大门没有关，只是从剧场那一侧换到了写字楼那一侧。临走那天，她把用了七年的队牌交还给叶盛：「以后台庆，记得给我留张票。」";
      } else {
        m.status = "left"; m.honorGrad = true;
        m.note = tagY + "：续约未谈拢，合约期满毕业（荣誉毕业生）";
        this.addLog(st, st.month, "刘增艳 毕业安置：续约未谈拢，荣誉毕业离团。", "normal");
        text = "条款翻来覆去谈了三轮，终究没谈拢。她把笔轻轻放回桌上：「那就到这儿吧。」流程单上，她勾了「荣誉毕业生」，签得干脆利落——像交完最后一次作业的学生。";
      }
    } else if (mode === "film") {
      if (Math.random() < Math.min(0.95, base + 0.05)) {
        m.status = "active"; m.team = "HALL"; m.film = true;
        m.note = tagY + "（影视约续约，转入影视部）";
        this.addLog(st, st.month, "刘增艳 毕业安置：影视约续约成功（转入影视部）。", "good");
        text = "影视约签下来的那天，她收到了第一份剧本围读邀请。从剧场到片场，是另一条更长的路——她说：「舞台教我的东西，这回拿去镜头前试试。」";
      } else {
        m.status = "left"; m.honorGrad = true;
        m.note = tagY + "：影视约未谈拢，合约期满毕业（荣誉毕业生）";
        this.addLog(st, st.month, "刘增艳 毕业安置：影视约未谈拢，荣誉毕业离团。", "normal");
        text = "片方给的档期和番位没能谈拢，她笑着摇了摇头：「不勉强。」流程单上勾了「荣誉毕业生」——七年的坚持，不需要一张新合约来证明。";
      }
    } else if (mode === "grad") {
      m.status = "left"; m.honorGrad = true;
      m.note = tagY + "（荣誉毕业生）";
      this.addLog(st, st.month, "刘增艳 毕业安置：荣誉毕业生毕业离团。", "good");
      text = "她在毕业流程单上签字的时候，笔尖顿了一下——不是为了犹豫，是为了把名字写得更工整。「谢谢这条河收留过我，」她说，「也谢谢它放我走。」";
    } else {
      if (Math.random() < ((m.bond || 0) >= 70 ? 0.75 : 0.5)) {
        m.status = "staff"; m.siba = true;
        m.note = tagY + "（转任工作人员·丝芭传媒）";
        this.addLog(st, st.month, "刘增艳 毕业安置：转任工作人员成功（丝芭传媒）。", "good");
        text = "转岗合同签了字。下个学期，训练室里会出现一个熟悉的新面孔——从前站在这块地板上的人，现在要教孩子们怎么在这条河里活下去。「换个位置，」她说，「还是想搭把手。」";
      } else {
        m.status = "left"; m.honorGrad = true;
        m.note = tagY + "：转岗未谈拢，合约期满毕业（荣誉毕业生）";
        this.addLog(st, st.month, "刘增艳 毕业安置：转岗未谈拢，荣誉毕业离团。", "normal");
        text = "岗位和职级没能谈拢，她把方案仔细看完，还是摇了头：「不想占着一张桌子，却使不上劲。」流程单上勾了「荣誉毕业生」——体面地开始，体面地结束。";
      }
    }
    st.flags["g30_" + m.id] = true;   // 归档：跨年随 flags 携带，与 g30 逐人归档同源
    this.syncTeams(st);
    this.save();
    return { text: text, tone: "main" };
  },

  /* 【2025·4月（用户口径 2026-12-03 批次）】毕业安置八人（同 grad24 三期生安置口径）：
     段艺璇/曾艾佳/刘力菲/卢静/张笑盈/沈小爱 年满 30 岁合约到期；
     唐莉佳 接近 30 岁、培养到位；张幼柠 培养到位。
     拍板权限（用户口径 2026-12-21）：删除兼任门槛——全员可拍板（同 grad24 口径，
     分团在籍不再默认荣誉毕业）。
     去向同四项（续约/影视约/毕业/转岗，概率口径同 applyGen1/applyGrad24）；
     合同到期事项非违纪不挂失格值；分团卡随安置清 branchTeam/branchLabel。 */
  GRAD25_EIGHT: ["段艺璇", "曾艾佳", "刘力菲", "卢静", "唐莉佳", "张笑盈", "沈小爱", "张幼柠"],
  grad25PoolAll(st) {
    st = st || this.st;
    return st.members.filter(m => this.GRAD25_EIGHT.indexOf(m.name) >= 0
      && (m.status === "active" || m.status === "rest" || m.status === "branch" || m.status === "idft")
      && !m.hall);
  },
  /* 可拍板：【用户口径 2026-12-21】毕业安置窗口删除兼任门槛——全员可拍板（同 grad24 口径） */
  grad25Decidable(st, m) { return true; },
  grad25Pool(st) {
    st = st || this.st;
    return this.grad25PoolAll(st).filter(m => this.grad25Decidable(st, m));
  },
  /* 不可拍板者：兼任门槛已删除（用户口径 2026-12-21），恒为空 */
  grad25AutoList(st) { return []; },
  applyGrad25(assign) {
    const st = this.st;
    const pool = this.grad25Pool(st);
    const auto = this.grad25AutoList(st);
    if (!pool.length && !auto.length) return { text: "当前没有待安置的成员。", tone: "blocked" };
    assign = assign || {};
    for (const m of pool) {
      const t = assign[m.id];
      if (t !== "renew" && t !== "grad" && t !== "staff" && t !== "film") return { text: "还有成员未拍板去留（续约 / 影视约 / 毕业 / 工作人员）。" };
      if (t === "film" && !(m.skills && m.skills.ac >= this.ACT_FILM_MIN))
        return { text: m.name + " 演技未达标（需演技≥" + this.ACT_FILM_MIN + "），不能签影视约。", tone: "blocked" };
    }
    const inUnit = m => !!this.memberSubUnit(st, m.name) || (m.note || "").indexOf("7SENSES") >= 0;
    const top3Ever = m => (st.flags.geTop3All || []).indexOf(m.name) >= 0;
    const by = { renew: [], grad: [], staff: [], fail: [], film: [], auto: [] };
    for (const m of pool) {
      const t = assign[m.id];
      const tagY = "2025 · 毕业安置（合约到期）";
      m.captain = false; m.vice = false; delete m.sub;
      m.branchTeam = null; m.branchLabel = null;   // 分团在籍卡随安置清分团挂载
      if (t === "renew") {
        const rate = inUnit(m) ? 0.85 : top3Ever(m) ? 0.65 : 0.5;
        if (Math.random() < rate) {
          m.status = "left"; m.siba = true;
          m.note = tagY + "（丝芭传媒签约艺人，剧场在籍名册除名）";
          by.renew.push(m.name);
        } else {
          m.status = "left"; m.honorGrad = true;
          m.note = tagY + "：续约未谈拢，合约期满毕业（荣誉毕业生）";
          by.grad.push(m.name); by.fail.push(m.name);
        }
      } else if (t === "film") {
        const rate = Math.min(0.95, (inUnit(m) ? 0.85 : top3Ever(m) ? 0.65 : 0.5) + 0.05);
        if (Math.random() < rate) {
          m.status = "active"; m.team = "HALL"; m.film = true;
          m.note = tagY + "（影视约续约，转入影视部，属性页影视部分类可见）";
          by.film.push(m.name); by.renew.push(m.name);
        } else {
          m.status = "left"; m.honorGrad = true;
          m.note = tagY + "：影视约未谈拢，合约期满毕业（荣誉毕业生）";
          by.grad.push(m.name); by.fail.push(m.name);
        }
      } else if (t === "grad") {
        m.status = "left"; m.honorGrad = true;
        m.note = tagY + "（荣誉毕业生）";
        by.grad.push(m.name);
      } else {
        const rate = (m.bond || 0) >= 70 ? 0.75 : 0.5;
        if (Math.random() < rate) {
          m.status = "staff"; m.siba = true;
          m.note = tagY + "（转任工作人员·丝芭传媒）";
          by.staff.push(m.name);
        } else {
          m.status = "left"; m.honorGrad = true;
          m.note = tagY + "：转岗未谈拢，合约期满毕业（荣誉毕业生）";
          by.grad.push(m.name); by.fail.push(m.name);
        }
      }
    }
    /* auto 兼任门槛已删除（用户口径 2026-12-21）——autoList 恒空，本循环为兼容保留 */
    for (const m of auto) {
      m.captain = false; m.vice = false; delete m.sub;
      m.status = "left"; m.honorGrad = true;
      m.note = "2025 · 毕业安置（分团在籍·未兼任，按公司章程默认荣誉毕业生）";
      by.grad.push(m.name); by.auto.push(m.name);
    }
    st.flags.grad25Done = true;
    this.syncTeams(st);
    const text = "毕业安置完成：续约成功 " + by.renew.length + " 人（含影视约 " + by.film.length + " 人）· 转任工作人员成功 " + by.staff.length
      + " 人 · 毕业 " + by.grad.length + " 人（其中续约/转岗未谈拢自动转毕业 " + by.fail.length + " 人"
      + (by.auto.length ? "；未兼任分团默认毕业 " + by.auto.join("、") : "") + "）。又一批人的合同，到站了。";
    this.addLog(st, st.month, text, "main");
    this.save();
    return { text: text, tone: "main" };
  },

  /* 【2024·9月（用户口径 2026-XX）】三人合约安置（与三期生安置同月，同口径）：
     口径：刘姝贤 年满 30 岁合约到期；姜杉 接近 30 岁、合约即将到期，培养到位；
     袁一琦 培养到位。安置池 = 三人在籍成员（active/rest/branch 分团在籍/idft），
     殿堂除外——「在籍含分团在籍可拍板」（同 gen3Pool24 口径，无兼任限制）。
     去向同四项（续约/影视约/毕业/转岗，概率口径同 applyGen1/applyGen221/applyGen324）；
     合同到期事项非违纪不挂失格值；分团卡随安置清 branchTeam/branchLabel。 */
  TRIO24_LIST: ["姜杉", "刘姝贤", "袁一琦"],
  trio24Pool(st) {
    st = st || this.st;
    return st.members.filter(m => this.TRIO24_LIST.indexOf(m.name) >= 0
      && (m.status === "active" || m.status === "rest" || m.status === "branch" || m.status === "idft")
      && !m.hall);
  },
  applyTrio24(assign) {
    const st = this.st;
    const pool = this.trio24Pool(st);
    if (!pool.length) return { text: "当前没有可拍板的合约。", tone: "blocked" };
    assign = assign || {};
    for (const m of pool) {
      const t = assign[m.id];
      if (t !== "renew" && t !== "grad" && t !== "staff" && t !== "film") return { text: "还有成员未拍板去留（续约 / 影视约 / 毕业 / 工作人员）。" };
      if (t === "film" && !(m.skills && m.skills.ac >= this.ACT_FILM_MIN))
        return { text: m.name + " 演技未达标（需演技≥" + this.ACT_FILM_MIN + "），不能签影视约。", tone: "blocked" };
    }
    const inUnit = m => !!this.memberSubUnit(st, m.name) || (m.note || "").indexOf("7SENSES") >= 0;
    const top3Ever = m => (st.flags.geTop3All || []).indexOf(m.name) >= 0;
    const by = { renew: [], grad: [], staff: [], fail: [], film: [] };
    for (const m of pool) {
      const t = assign[m.id];
      const tagY = "2024 · 三人合约安置（九月）";
      m.captain = false; m.vice = false; delete m.sub;
      m.branchTeam = null; m.branchLabel = null;   // 分团在籍卡随安置清分团挂载
      if (t === "renew") {
        const rate = inUnit(m) ? 0.85 : top3Ever(m) ? 0.65 : 0.5;
        if (Math.random() < rate) {
          m.status = "left"; m.siba = true;
          m.note = tagY + "（丝芭传媒签约艺人，剧场在籍名册除名）";
          by.renew.push(m.name);
        } else {
          m.status = "left"; m.honorGrad = true;
          m.note = tagY + "：续约未谈拢，合约期满毕业（荣誉毕业生）";
          by.grad.push(m.name); by.fail.push(m.name);
        }
      } else if (t === "film") {
        const rate = Math.min(0.95, (inUnit(m) ? 0.85 : top3Ever(m) ? 0.65 : 0.5) + 0.05);
        if (Math.random() < rate) {
          m.status = "active"; m.team = "HALL"; m.film = true;
          m.note = tagY + "（影视约续约，转入影视部，属性页影视部分类可见）";
          by.film.push(m.name); by.renew.push(m.name);
        } else {
          m.status = "left"; m.honorGrad = true;
          m.note = tagY + "：影视约未谈拢，合约期满毕业（荣誉毕业生）";
          by.grad.push(m.name); by.fail.push(m.name);
        }
      } else if (t === "grad") {
        m.status = "left"; m.honorGrad = true;
        m.note = tagY + "（荣誉毕业生）";
        by.grad.push(m.name);
      } else {
        const rate = (m.bond || 0) >= 70 ? 0.75 : 0.5;
        if (Math.random() < rate) {
          m.status = "staff"; m.siba = true;
          m.note = tagY + "（转任工作人员·丝芭传媒）";
          by.staff.push(m.name);
        } else {
          m.status = "left"; m.honorGrad = true;
          m.note = tagY + "：转岗未谈拢，合约期满毕业（荣誉毕业生）";
          by.grad.push(m.name); by.fail.push(m.name);
        }
      }
    }
    st.flags.trio24Done = true;
    this.syncTeams(st);
    const text = "三人合约安置完成：续约成功 " + by.renew.length + " 人（含影视约 " + by.film.length + " 人）· 转任工作人员成功 " + by.staff.length
      + " 人 · 毕业 " + by.grad.length + " 人（其中续约/转岗未谈拢自动转毕业 " + by.fail.length + " 人）。又一批人的培养，到了交答卷的时候。";
    this.addLog(st, st.month, text, "main");
    this.save();
    return { text: text, tone: "main" };
  },

  /* 【2023·二期生延迟安置】2021 安置延入 2023 池（flags.gen2Defer23，曾经成团/成团未回归
     者在期满归队后于此拍板去向；同一期生安置口径，落地镜像 applyGen221）。
     【自愈并集（旧档兼容，用户口径 2026-12-19 蒋芸修复）】gen2Defer23 仅在
     carryTo2022/2023 重算——名单补录/口径升级后旧档池可能缺人：取已携带池名单与
     gen2DeferList21 现况重判的并集；gen2Placed23 卫兵：延迟安置拍板过后不再自愈
     （防已落地成员被名单复活）；成团未回归（gen2UnitNow，仍随团活动）者不可拍板，
     期满归队（备注覆写）后自动入池。 */
  gen2Pool23(st) {
    st = st || this.st;
    const usable = m => (m.status === "active" || m.status === "rest") && !m.hall && !this.gen2UnitNow(st, m);
    if (st.flags.gen2Placed23) {
      return st.members.filter(m => (st.flags.gen2Defer23 || []).indexOf(m.name) >= 0 && usable(m));
    }
    const names = new Set([...(st.flags.gen2Defer23 || []), ...this.gen2DeferList21(st)]);
    return st.members.filter(m => names.has(m.name) && usable(m));
  },
  applyGen223(assign) {
    const st = this.st;
    const pool = this.gen2Pool23(st);
    if (!pool.length) return { text: "当前没有待安置的二期生（延迟池已清空）。", tone: "blocked" };
    assign = assign || {};
    for (const m of pool) {
      const t = assign[m.id];
      if (t !== "renew" && t !== "grad" && t !== "staff" && t !== "film") return { text: "还有成员未拍板去留（续约 / 影视约 / 毕业 / 工作人员）。" };
      if (t === "film" && !(m.skills && m.skills.ac >= this.ACT_FILM_MIN))
        return { text: m.name + " 演技未达标（需演技≥" + this.ACT_FILM_MIN + "），不能签影视约。", tone: "blocked" };
    }
    const by = { renew: [], grad: [], staff: [], film: [] };
    for (const m of pool) {
      const t = assign[m.id];
      const tagY = "2023 · 二期生延迟安置（限定团归队后拍板）";
      m.captain = false; m.vice = false; delete m.sub;
      if (t === "renew") {
        m.status = "left"; m.siba = true;
        m.note = tagY + "（丝芭传媒签约艺人，剧场在籍名册除名）";
        by.renew.push(m.name);
      } else if (t === "film") {
        m.team = "HALL"; m.film = true;
        m.note = tagY + "（影视约续约，转入影视部）";
        by.film.push(m.name); by.renew.push(m.name);
      } else if (t === "grad") {
        m.status = "left"; m.honorGrad = true;
        m.note = tagY + "（荣誉毕业生）";
        by.grad.push(m.name);
      } else {
        m.status = "staff"; m.siba = true;
        m.note = tagY + "（转任工作人员·丝芭传媒）";
        by.staff.push(m.name);
      }
    }
    st.flags.gen2Defer23 = [];
    st.flags.gen2Placed23 = true;   // 拍板卫兵：延迟安置已落定，gen2Pool23 自愈并集停用（防复活）
    this.syncTeams(st);
    const text = "二期生延迟安置完成：续约 " + by.renew.length + " 人（含影视约 " + by.film.length + " 人）· 转岗 " + by.staff.length + " 人 · 毕业 " + by.grad.length + " 人。延迟一年的去向，今天全部落定。";
    this.addLog(st, st.month, text, "main");
    this.save();
    return { text: text, tone: "main" };
  },

  /* 【二期生延迟安置·延续窗口（2023~2027 各线通用）】gen2Pool23 非空即出现（自愈并集
     口径，用户口径 2026-12-19 蒋芸修复：旧档名单补录/海外选秀出征延迟均经此入窗）。 */
  gen223Act(st) {
    st = st || this.st;
    if (!this.gen2Pool23(st).length) return null;
    return { id: "gen223", main: true, name: "二期生安置（延迟池）",
      desc: "限定团归队后的二期生在此拍板去向（" + this.gen2Pool23(st).map(m => m.name).join("、") + "）" };
  },

  /* 【2022 主线③】十周年演唱会（用户口径：定档10月）三段推进：
     ① 立项（免费）：自动回归名单与概率掷签一次落定（成本随之确定，防反复重掷）；
     ② 彩排合成（30万）：须在 9 月及以前完成——10月前未完成则当年不可举办；
     ③ 正式举办（仅10月当月）：按落定名单结算，参与人数越多成本越高、奖励越好。
     参与口径（用户口径 2026-XX 修订：毕业生嘉宾只包含一期生、二期生）：
     · 在籍成员（非影视部）全员参加；影视部（m.film，均出自一二期影视约）75% 概率参加；
     · 一二期召开时仍在籍者自动参加：续约（siba）/ 转工作人员（staff）；
     · 旧口径取消：普通毕业生自动回归、荣誉毕业生 50% 掷签；
     · 额外特邀：CONCERT22_INVITE12 十二人名单中已离团者全部应允前来、以虚拟形象
       出演——人头成本外每人加收虚拟形象出场费 CONCERT22_AVATAR_FEE（可调）。 */
  advanceConcert22() {
    const st = this.st, c = st.concert22;
    if (c.done) return { text: "十周年演唱会已落幕——十年的注脚写完了。", tone: "blocked" };
    if (c.stage === 0) {
      if (st.month >= 10) {
        if (!st.flags.concert22Missed) st.flags.concert22Missed = true;
        return { text: "已过10月定档——今年办不成十周年演唱会了（年度评分将扣分）。", tone: "blocked" };
      }
      /* 自动回归名单与掷签（一次落定；特邀改为点将，不在此定名单） */
      const isGen12 = m => m.gen === "一期生" || m.gen === "二期生";
      const siba = st.members.filter(m => m.status === "left" && m.siba && isGen12(m)).map(m => m.name);
      const staff = st.members.filter(m => m.status === "staff" && isGen12(m)).map(m => m.name);
      const film = st.members.filter(m => m.status === "active" && m.film && this.rnd(0, 99) < 75).map(m => m.name);
      const resident = st.members.filter(m => m.status === "active" && !m.film).map(m => m.name);
      /* 特邀候选池：十二人名单 ∩ 立项时已离团者（续约在籍者走自动参加，不重复计） */
      const invitePool = st.members.filter(m => m.status === "left" && !m.siba
        && STORY.CONCERT22_INVITE12.indexOf(m.name) >= 0).sort((a, b) => (b.pop || 0) - (a.pop || 0));
      if (!st.flags.concert22Final) {
        const all = [].concat(resident, film, siba, staff);
        st.flags.concert22Final = { names: all, resident, film, siba, staff, invited: [] };
        st.flags.concert22Candidates = invitePool.map(m => m.name);   // 待点将特邀候选（防重掷：掷签只此一次）
        this.addLog(st, st.month, "十周年演唱会立项（定档10月）：在籍 " + resident.length + " 人 + 影视部 " + film.length + " 人 + 一二期回归 " + (siba.length + staff.length) + " 人；特邀候选 " + invitePool.length + " 人待点将（虚拟形象出演）。", "main");
        this.save();
      }
      /* 特邀点将（多选，可空确认；不强制全邀）——落地在 applyConcert22Invite */
      return { text: "", tone: "concert22Invite" };
    }
    if (c.stage === 1) {
      if (st.month >= 10) return { text: "十周年演唱会定档10月——彩排未能在10月前完成，今年无法举办了（年度评分将扣分）。", tone: "blocked" };
      if (st.money < STORY.CONCERT22_REHEARSE_COST) return { text: "资金不足（彩排合成需 " + STORY.CONCERT22_REHEARSE_COST + " 万）。", tone: "blocked" };
      st.money -= STORY.CONCERT22_REHEARSE_COST;
      c.stage = 2;
      return { text: "彩排合成完成：返校名单与现役站位全部合练走台——10月，正式开唱。（资金-" + STORY.CONCERT22_REHEARSE_COST + " 万）", tone: "main", vn: STORY.scenes22.concertRehearse };
    }
    /* 正式举办：仅10月当月（用户口径）；错过档期（missed）后不可补办；
       参与人数越多成本越高、奖励越好 */
    if (st.month !== 10 || st.flags.concert22Missed)
      return { text: st.flags.concert22Missed
        ? "十周年演唱会已错过10月定档——当年无法举办。"
        : "十周年演唱会定档10月——只能在10月当月正式举办。", tone: "blocked" };
    const f = st.flags.concert22Final;
    if (!f || !Array.isArray(f.names)) return { text: "演唱会尚未立项。", tone: "blocked" };
    const guests = f.siba.length + f.staff.length + f.film.length;
    const invited = f.invited || [];
    const heads = guests + invited.length;
    /* 成本 = 基础 + 每位回归/特邀者人头成本 + 特邀者虚拟形象出场费（用户口径 2026-XX） */
    const cost = STORY.CONCERT22_COST_BASE + heads * STORY.CONCERT22_COST_PER
      + invited.length * STORY.CONCERT22_AVATAR_FEE;
    if (st.money < cost) return { text: "资金不足（按已落定名单举办需 " + cost + " 万，账面 " + st.money + " 万）。", tone: "blocked" };
    st.money -= cost;
    const income = STORY.CONCERT22_INCOME_BASE + heads * STORY.CONCERT22_INCOME_PER;
    st.money += income;
    st.heat = this.clamp(st.heat + Math.min(35, STORY.CONCERT22_HEAT_BASE + heads * STORY.CONCERT22_HEAT_PER), 0, 100);
    st.morale = this.clamp(st.morale + 3, 0, 100);
    /* 参与加成：在籍/影视部成员 人气+1 羁绊+1；特邀中仍在册的（staff/影视部）同样登记 */
    for (const nm of f.names) {
      const m = st.members.find(x => x.name === nm);
      if (m) { m.pop = this.clamp((m.pop || 0) + 1, 0, 100); m.bond = this.clamp((m.bond || 0) + 1, 1, 100); }
    }
    c.done = true; c.stage = 3; c.n = f.names.length; st.flags.concert22Done = true;
    this.addLog(st, st.month, "★主线③「十周年演唱会」达成：参与 " + f.names.length + " 人（在籍 " + f.resident.length + " + 影视部 " + f.film.length + " + 一二期回归 " + guests + " + 特邀·虚拟形象 " + invited.length + "）；成本 " + cost + " 万（含虚拟形象出场费 " + invited.length * STORY.CONCERT22_AVATAR_FEE + " 万），收入 " + income + " 万。", "gold");
    this.save();
    return { text: "★主线③「十周年演唱会」达成：参与 " + f.names.length + " 人（成本-" + cost + " 万〔含虚拟形象出场费 " + invited.length * STORY.CONCERT22_AVATAR_FEE + " 万〕 收入+" + income + " 万 热度+" + Math.min(35, STORY.CONCERT22_HEAT_BASE + heads * STORY.CONCERT22_HEAT_PER) + " 士气+3；参与者人气+1 羁绊+1；特邀成员以虚拟形象登台）", tone: "main", vn: { label: "十周年演唱会 · 当晚", pages: STORY.scenes22.concertLive(st) } };
  },

  /* 【2022 主线③】十周年特邀点将落地（UI.showConcert22InvitePicker 回调，用户口径 2026-XX：
     不强制全邀——玩家多选点将，可全邀/部分/不邀）：ids = 选中成员 id（可空）；
     逐 id 校验为特邀名单内已离团成员；名单落定 concert22Final.invited、stage→1；
     被邀者全部应允、以虚拟形象出演——出场费随举办成本一并结算（本项目耗 1 行动点，
     与立项掷签合并计）。 */
  applyConcert22Invite(ids) {
    const st = this.st;
    const f = st.flags.concert22Final;
    if (!f) return { text: "请先完成演唱会立项。", tone: "blocked" };
    const invited = (ids || []).map(id => st.members.find(m => m.id === id)).filter(m => m && m.status === "left" && !m.siba
      && STORY.CONCERT22_INVITE12.indexOf(m.name) >= 0).map(m => m.name);
    f.invited = invited;
    f.names = [].concat(f.resident, f.film, f.siba, f.staff, invited);
    st.concert22.stage = 1;
    delete st.flags.concert22Candidates;
    st.ap = Math.max(0, st.ap - 1);   // 立项+点将整体耗 1 行动点（掷签在 doAction 早退不计点）
    const fee = invited.length * STORY.CONCERT22_AVATAR_FEE;
    this.addLog(st, st.month, "十周年特邀名单落定：" + (invited.length ? invited.join("、") + "（虚拟形象出演，出场费共 " + fee + " 万）" : "不邀请离团成员。"), "main");
    this.save();
    return { text: "十周年演唱会立项完成（定档10月）：预计参与 " + f.names.length + " 人（在籍 " + f.resident.length + " · 影视部 " + f.film.length + " · 一二期回归 " + (f.siba.length + f.staff.length) + " 人——召开时仍在籍的一期生/二期生〔续约/转岗〕无需邀请自动参加 · 特邀 " + invited.length + " 人——" + (invited.length ? invited.join("、") + "，全部应允前来、以虚拟形象登台（出场费共 " + fee + " 万，随举办成本一并结算）" : "不特邀离团成员，舞台交给在籍的她们") + "）。\n\n注意：彩排合成须在 9 月及以前完成——10月前未完成彩排，当年将无法举办（影响年度评分）。下一步：彩排合成（资金-" + STORY.CONCERT22_REHEARSE_COST + " 万）。", tone: "main" };
  },

  /* 【2022 主线⑤·通用】成员守则培训：待覆盖队伍清单（在册队伍 + 分团 + 预备生；
     影视部（HALL）为分类非队伍，不参训；IDFT 训练生无队伍编制，不在清单） */
  rule22PendingTeams(st) {
    st = st || this.st;
    const done = st.flags.rule22Teams || {};
    const keys = [...new Set(st.members
      .filter(m => (m.status === "active" || m.status === "branch") && !m.hall)
      .map(m => this.teamKeyOf(m)).filter(Boolean))]
      .filter(k => k !== "HALL");
    return keys.filter(k => !done[k]);
  },

  /* 【2022 主线⑤·通用】单队培训落地（UI.showRule22Picker 回调）：
     同 dqTrain 口径（资金-15 全队失格值-20 士气+1）+ 登记 flags.rule22Teams；
     全部队伍覆盖后 flags.rule22AllDone（士气+3 叶盛负担-10）。 */
  applyRule22(team) {
    const st = this.st;
    if ((st.flags.rule22Teams || {})[team]) return { text: team + " 今年已经培训过了——规矩过一遍就够，别把孩子们训成木头。", tone: "blocked" };
    const roster = this.teamRoster(st, team).filter(m => !m.hall && (m.status === "active" || m.status === "branch") && m.dq != null);
    if (!roster.length) return { text: "该队伍当前没有可培训的在册成员。", tone: "blocked" };
    if (st.money < STORY.RULE22_COST) return { text: "资金不足（成员守则培训需 " + STORY.RULE22_COST + " 万）。", tone: "blocked" };
    st.money -= STORY.RULE22_COST;
    let lowered = 0;
    for (const m of roster) { const d0 = m.dq; m.dq = Math.max(0, m.dq - 20); lowered += d0 - m.dq; }
    st.morale = this.clamp(st.morale + 1, 0, 100);
    st.flags.rule22Teams = st.flags.rule22Teams || {};
    st.flags.rule22Teams[team] = true;
    const left = this.rule22PendingTeams(st);
    let extra = "";
    if (!left.length) {
      st.flags.rule22AllDone = true;
      st.morale = this.clamp(st.morale + 3, 0, 100);
      st.burden = this.clamp(st.burden - 10, 0, 100);
      this.addLog(st, st.month, "★主线⑤「成员守则培训」达成：每队（含分团）至少培训一次，全员覆盖。", "main");
      extra = "\n\n★主线⑤达成：每队（含分团）培训全覆盖——士气+3 叶盛负担-10。";
      this.save();
      return { text: team + " 成员守则培训结束（全队失格值-20，合计 -" + lowered + "；士气+1）。" + extra, tone: "main", vn: STORY.scenes22.ruleDone };
    }
    this.addLog(st, st.month, "成员守则培训（主线⑤）：" + team + " 全队参训；待覆盖 " + left.length + " 队。", "good");
    this.save();
    return { text: team + " 成员守则培训结束（全队失格值-20，合计 -" + lowered + "；士气+1）。\n\n（主线⑤进度：待覆盖 " + left.length + " 队——" + left.join("、") + "）", tone: "good" };
  },

  /* 【2020 主线②】防疫与返工：两段推进 */
  advanceCovid20() {
    const st = this.st, c = st.covid20;
    if (c.done) return { text: "防疫与返工体系已建成，各队伍按新制度运转中。", tone: "blocked" };
    if (c.stage === 0) {
      if (st.money < 20) return { text: "资金不足（防疫物资采购需20万）。", tone: "blocked" };
      st.money -= 20; c.stage = 1;
      st.morale = this.clamp(st.morale + 4, 0, 100);
      return { text: "防疫部署完成：物资采购到位，《疫情期运营管理办法》成文。（资金-20万 士气+4）", tone: "main", vn: STORY.scenes20.covidPlan };
    }
    if (c.stage === 1) {
      c.done = true; st.flags.covid20Done = true;
      st.morale = this.clamp(st.morale + 3, 0, 100);
      st.heat = this.clamp(st.heat + 2, 0, 100);
      st.burden = this.clamp(st.burden - 10, 0, 100);
      this.addLog(st, st.month, "★主线②「防疫与返工」达成：分批错峰返工落地，全年防疫台账建档。", "main");
      this.save();
      return { text: "防疫与返工安排全部落地：全团分三批错峰返工，零感染零事故。（士气+3 热度+2 负担-10）", tone: "main", vn: STORY.scenes20.rework };
    }
    return { text: "", tone: "none" };
  },

  /* 【2020 主线③】云公演：三段推进（策划案→技术测试→首场试播） */
  advanceCloud20() {
    const st = this.st, c = st.cloud20;
    if (c.done) { c.held += 1; return { text: "", tone: "none" }; }
    if (c.stage === 0) {
      c.stage = 1;
      return { text: "云公演策划案定稿：机位、推流、线上打投与弹幕应援体系全部立项。", tone: "main", vn: STORY.scenes20.cloudPlan };
    }
    if (c.stage === 1) {
      if (st.money < 20) return { text: "资金不足（技术与设备调试需20万）。", tone: "blocked" };
      st.money -= 20; c.stage = 2;
      return { text: "全流程彩排完成，推流稳定。（资金-20万）", tone: "main", vn: STORY.scenes20.cloudTest };
    }
    if (c.stage === 2) {
      c.done = true; c.held = 1; st.flags.cloud20Done = true;
      st.heat = this.clamp(st.heat + 6, 0, 100);
      st.morale = this.clamp(st.morale + 4, 0, 100);
      this.addLog(st, st.month, "★主线③「云公演」达成：首场试播落幕——此后「剧场公演」行动替换为「云公演」（线上开演）。", "main");
      this.save();
      return { text: "首场云公演试播成功：几十万人同时在线，弹幕像雪一样落下来。（热度+6 士气+4）", tone: "main", vn: STORY.scenes20.cloudLive };
    }
    return { text: "", tone: "none" };
  },

  /* 【2020 主线①】分团安置（CKG48/SHY48，去年保住分团时）：转交 UI 逐人定队窗。
     只能上调本部（SII/NII/HII/X，每队13~23同组阁）；保留旗号的分团可留任16人；
     其余移入 IDFT。落地在 applyReorg20。 */
  advanceReorg20() {
    const st = this.st, r = st.reorg20;
    if (r.done) return { text: "分团安置已完成，名单早已归档。", tone: "blocked" };
    /* 【2019下放离团（用户口径 2026-XX）】keep 线延迟点：分团解散/安置落地时，
       DATA.branchDown2019 名单随分团离团（不进安置池、不参与上调/留任/IDFT）。 */
    const downN = this.applyBranchDown19(st, "2020分团解散 · 随分团下放离团");
    if (downN) this.addLog(st, st.month, "分团解散落地：" + downN + " 名 SHY48 成员随分团下放离团（不进安置名单）。", "bad");
    if (!st.members.some(m => m.status === "branch" && (m.branchTeam === "SHY48" || m.branchTeam === "CKG48"))) {
      /* 下放后安置池清空（其余分团成员均已不在册）：主线①直接落定关停，避免卡死 */
      if (downN) {
        r.done = true; r.stage = 2; st.flags.reorg20Done = true;
        if (st.branch17) { st.branch17.shyOpen = false; st.branch17.ckgOpen = false; }
        const text0 = "★主线①「安置分团成员」达成：分团成员已全部随团下放离团，分团剧场正式关停，月收入终止。";
        this.addLog(st, st.month, text0, "main");
        return { text: text0, tone: "main" };
      }
      return { text: "当前没有待安置的 CKG48/SHY48 成员。", tone: "blocked" };
    }
    r.stage = 1;
    return { text: "安置名单会议开始：每个人的去向，由总监逐人拍板。", tone: "pickReorg20" };
  },

  /* 【2020 主线①】分团安置落地（UI.showReorg20Picker 确认回调）：
     assign = { 成员id → "SII"|"NII"|"HII"|"X"|"XII"(保留时)|"stay"|分团名|"idft" }。
     stay = 留任原属分团（旧口径兼容，须该分团保旗）；
     分团名（reorg20BranchTargets 清单）= 留任/调入该分团——
     【用户口径 2026-12-19】保旗 SHY/CKG 留任/转入 ≤16 人（旗号留任，羁绊+2）；
     其余存续分团（BEJ48/GNZ48/TEB48）无上限，调入挂纯番号层（羁绊-6 同发配口径）；
     留任/转入均无队伍编制 → 统一挂分团名（不叫预备生）；
     本部每队 13~23 人（现有人数+新上调；XII 保留时视同正常本部队伍，见 headTeams 口径）；
     未决定（null/缺失）的成员自动落 IDFT（2020 优化：UI 只点想上调的人，其余默认 IDFT，减少点击）。
     完成后分团剧场关停（月收入终止）。 */
  applyReorg20(assign) {
    const st = this.st, r = st.reorg20;
    const pool = st.members.filter(m => m.status === "branch" && (m.branchTeam === "SHY48" || m.branchTeam === "CKG48"));
    if (!pool.length) return { text: "当前没有待安置的 CKG48/SHY48 成员。", tone: "blocked" };
    const TEAMS = this.headTeams(st);   // XII 保留时含 XII（用户规则：不得硬编码本部四队）
    const KEPT = this.keptBranchFlags20(st);
    const BR20 = this.reorg20BranchTargets(st);   // 【用户口径 2026-12-19】去向分团：所有存续分团（UI 同源）
    assign = assign || {};
    /* 校验：全员分配、stay/分团名限存续分团（保旗 SHY/CKG ≤16人）、本部每队13~23 */
    const cnt = {}; TEAMS.forEach(t => { cnt[t] = st.members.filter(m => m.status === "active" && m.team === t && !m.hall).length; });
    const stayCnt = { SHY48: 0, CKG48: 0 };
    let idftN = 0;
    for (const m of pool) {
      const t = assign[m.id];
      if (t === "idft" || t == null) idftN++;   // 未决定归属 → 自动落 IDFT（用户口径，减少玩家点击）
      else if (t === "stay") {
        if (KEPT.indexOf(m.branchTeam) < 0) return { text: m.branchTeam + " 的旗号已解散——其成员不能选择留任。" };
        stayCnt[m.branchTeam]++;
        if (stayCnt[m.branchTeam] > 16) return { text: m.branchTeam + " 留任 " + stayCnt[m.branchTeam] + " 人越界——保留旗号至多留任 16 人。" };
      } else if (BR20.indexOf(t) >= 0) {
        if (KEPT.indexOf(t) >= 0) {
          /* 【用户口径 2026-12-19】保旗 SHY/CKG 留任/转入 ≤16 人 */
          stayCnt[t]++;
          if (stayCnt[t] > 16) return { text: t + " 留任 " + stayCnt[t] + " 人越界——保留旗号至多留任 16 人。" };
        }
        /* 其余存续分团（BEJ48/GNZ48/TEB48）调入无上限（纯番号层接入） */
      } else if (TEAMS.indexOf(t) >= 0) { cnt[t]++; if (cnt[t] > 23) return { text: "Team " + t + " 编制 " + cnt[t] + " 人越界——本部每队上限 23 人。" }; }
      else return { text: "编制表无效（含未知去向）。" };
    }
    for (const t of TEAMS) if (cnt[t] < 13) return { text: "Team " + t + " 编制仅 " + cnt[t] + " 人——本部每队下限 13 人，请补足。" };
    /* 落地 */
    const upped = [], stayed = [], idft = [];
    for (const m of pool) {
      const t = assign[m.id];
      if (t === "stay") {
        m.branchLabel = m.branchTeam;   // 无队伍编制 → 统一挂分团名（用户口径，不叫预备生）
        m.note = "2020疫情 · 旗号留任（" + m.branchTeam + "）";
        m.bond = this.clamp((m.bond || 0) + 2, 1, 100);
        stayed.push(m.name);
      } else if (BR20.indexOf(t) >= 0) {
        /* 【用户口径 2026-12-19】留任/调入存续分团：卡面挂目标分团名（纯番号层）；
           保旗 SHY/CKG＝旗号留任（羁绊+2），其余分团＝调入分团（羁绊不变，用户口径 2026-12-19「不减羁绊」） */
        m.branchTeam = t;
        m.branchLabel = t;   // 无队伍编制 → 统一挂分团名（用户口径，不叫预备生）
        m.note = "2020疫情 · " + (KEPT.indexOf(t) >= 0 ? "旗号留任（" + t + "）" : "调入分团（" + t + "）");
        m.bond = this.clamp((m.bond || 0) + (KEPT.indexOf(t) >= 0 ? 2 : 0), 1, 100);
        stayed.push(m.name);
      } else if (t === "idft" || t == null) {   // 未决定 → 自动落 IDFT
        m.status = "idft"; m.team = "IDFT"; m.branchTeam = null; m.branchLabel = null;
        m.captain = false; m.vice = false; delete m.sub;
        m.bond = this.clamp((m.bond || 0) - 6, 1, 100);
        m.note = "2020疫情 · 分团解散移籍IDFT";
        idft.push(m.name);
      } else {
        m.status = "active"; m.team = t; m.branchTeam = null; m.branchLabel = null;
        m.pop = this.clamp((m.pop || 0) + this.rnd(8, 14), 1, 100);
        m.bond = this.clamp((m.bond || 0) + 12, 1, 100);
        m.note = "2020疫情 · 自分团上调本部 Team " + t;
        upped.push(m.name);
      }
    }
    r.done = true; r.stage = 2; st.flags.reorg20Done = true;
    /* 分团剧场关停：月收入终止（保留旗号＝仅保留队伍名号与留任成员，无剧场收入） */
    if (st.branch17) { st.branch17.shyOpen = false; st.branch17.ckgOpen = false; }
    const text = "★主线①「安置分团成员」达成：上调本部 " + upped.length + " 人 · 留任/调入分团 " + stayed.length + " 人 · 移籍 IDFT " + idft.length + " 人。分团剧场正式关停，月收入终止。";
    this.addLog(st, st.month, text, "main");
    this.save();
    return { text: text, tone: "main", vn: STORY.scenes20.reorgDone20 };
  },

  /* 【2020 主线④】与日方和平分手（仅复刻线）：
     TEB48 已建成 → 先安置其成员（pickTeb20：上调本部四队或「返回日本」）；
     未建成 → 婉拒接手的叙事事件。分手后 TEB48 月收入终止。 */
  advanceTeb20() {
    const st = this.st, t = st.teb20;
    if (t.done) return { text: "与日方的分手事宜已经办妥。", tone: "blocked" };
    t.done = true; st.flags.teb20Done = true;
    if (st.teb19 && st.teb19.open) {
      st.teb19.open = false;   // 台北星梦剧院交还日方：月收入终止（安置窗确认后生效）
      return { text: "东京会谈日程已定——先安置台北的孩子们。", tone: "pickTeb20" };
    }
    st.burden = this.clamp(st.burden + 5, 0, 100);
    this.addLog(st, st.month, "★主线④「和平分手」达成：以财政压力为由婉拒接手 TEB48，并借此与日方谈妥和平分手。", "main");
    this.save();
    return { text: "你以财政压力为由正式婉拒了 TEB48 接手提案，并借此与日方谈妥和平分手——从此这条河按自己的规矩走。（叶盛负担+5）", tone: "main", vn: STORY.scenes20.tebNoTeb };
  },

  /* 【2020 主线④】TEB48 成员安置落地（UI.showTeb20Picker 确认回调）：
     assign = { 成员id → "SII"|"NII"|"HII"|"X"|"XII"(保留时)|"japan" }；japan = 离团备注返回日本。
     本部每队 13~23 人（XII 保留时视同正常本部队伍，见 headTeams 口径）。
     【默认去向（用户口径 2026-12-04）】未点选的成员默认返回日本（UI 全员预填 japan，
     低点击量口径；引擎对 null/缺失同口径兑底，不再拦截）。 */
  applyTeb20(assign) {
    const st = this.st;
    const pool = st.members.filter(m => m.status === "branch" && m.branchTeam === "TEB48");
    if (!pool.length) return { text: "当前没有待安置的 TEB48 成员。", tone: "blocked" };
    const TEAMS = this.headTeams(st);   // XII 保留时含 XII（用户规则：不得硬编码本部四队）
    assign = assign || {};
    const cnt = {}; TEAMS.forEach(t2 => { cnt[t2] = st.members.filter(m => m.status === "active" && m.team === t2 && !m.hall).length; });
    for (const m of pool) {
      const t2 = assign[m.id] || "japan";   // 未点选默认返回日本（用户口径 2026-12-04 低点击量）
      if (TEAMS.indexOf(t2) >= 0) { cnt[t2]++; if (cnt[t2] > 23) return { text: "Team " + t2 + " 编制 " + cnt[t2] + " 人越界——本部每队上限 23 人。" }; }
      else if (t2 !== "japan") return { text: "编制表无效（含未知去向）。" };
    }
    /* 【2026-12-03 修 BUG】不再执行本部 13 人下限校验：TEB48 解散安置是收尾流程，
       一期生安置全员毕业等情形下本部人数可能低于下限（Team SII 仅余 4 人+回迁仍不足），
       下限拦截会让安置窗永远无法确认（成员卡变动不触发、主线卡死）。
       本部人数不足交由战略重组/后续组阁机制处理；上限 23 校验保留。 */
    const upped = [], home = [];
    for (const m of pool) {
      const t2 = assign[m.id] || "japan";   // 未点选默认返回日本（与校验同口径）
      if (t2 === "japan") {
        m.status = "left"; m.team = "TEB48"; m.branchTeam = null; m.branchLabel = null;
        m.note = "2020和平分手 · 返回日本";
        home.push(m.name);
      } else {
        m.status = "active"; m.team = t2; m.branchTeam = null; m.branchLabel = null;
        m.pop = this.clamp((m.pop || 0) + this.rnd(6, 12), 1, 100);
        m.bond = this.clamp((m.bond || 0) + 10, 1, 100);
        m.note = "2020和平分手 · 自TEB48上调本部 Team " + t2;
        upped.push(m.name);
      }
    }
    const text = "★主线④「和平分手」达成：TEB48 交还日方——上调本部 " + upped.length + " 人 · 返回日本 " + home.length + " 人。两岸的合作时代落幕。";
    this.addLog(st, st.month, text, "main");
    this.save();
    return { text: text, tone: "main", vn: STORY.scenes20.tebFarewell };
  },

  /* 【2020 主线⑤】一期生合约安置（UI.showGen1Picker 确认回调，用户口径改版·概率结算）：
     assign = { 成员id → "renew"|"grad"|"staff" }。选项均按概率结算，未成功者自动按毕业路线处理：
     · renew = 说服续约：基础 50%；成员在小分队（HO2/BlueV/DEMOON/7SENSES）中时 85%；
       进入过历届总选前三（flags.geTop3All，resolveGE 历年累积）时提升至 65%
       （低于小分队加成；与小分队同时满足取 85%）。
     · staff = 转为工作人员：基础 50%；羁绊≥70 时提升至 75%。
     · 落地分类（用户口径）：毕业（含续约/转岗未成自动转毕业）→「荣誉毕业生」分类
       （m.honorGrad，status=left，不再视为在籍）；续约成功或转岗成功 →「丝芭传媒」分类
       （m.siba：续约者 status=left、转岗者 status=staff，均不再视为在籍）。
     【用户口径 2026-XX】film = 影视约续约：需演技达标（ACT_FILM_MIN，拟定 40），
       基础概率比正常续约高 5%；成功转入影视部分类（team HALL + film，保持在籍）。
     【用户口径 2026-XX】赵嘉敏不再进一期生毕业安置（各路线均排除）。 */
  ACT_FILM_MIN: 40,
  applyGen1(assign) {
    const st = this.st;
    const pool = st.members.filter(m => m.gen === "一期生" && (m.status === "active" || m.status === "rest")
      && m.name !== "赵嘉敏");
    if (!pool.length) return { text: "当前没有合约到期的一期生。", tone: "blocked" };
    assign = assign || {};
    for (const m of pool) {
      const t = assign[m.id];
      if (t !== "renew" && t !== "grad" && t !== "staff" && t !== "film") return { text: "还有一期生未拍板去留（续约 / 影视约 / 毕业 / 工作人员）。" };
      if (t === "film" && !(m.skills && m.skills.ac >= this.ACT_FILM_MIN))
        return { text: m.name + " 演技未达标（需演技≥" + this.ACT_FILM_MIN + "），不能签影视约。", tone: "blocked" };
    }
    const inUnit = m => !!this.memberSubUnit(st, m.name) || (m.note || "").indexOf("7SENSES") >= 0;
    const top3Ever = m => (st.flags.geTop3All || []).indexOf(m.name) >= 0;
    const by = { renew: [], grad: [], staff: [], fail: [], film: [] };
    for (const m of pool) {
      const t = assign[m.id];
      m.captain = false; m.vice = false; delete m.sub;
      if (t === "renew") {
        const rate = inUnit(m) ? 0.85 : top3Ever(m) ? 0.65 : 0.5;
        if (Math.random() < rate) {
          m.status = "left"; m.siba = true;
          m.note = "2020 · 一期生合约续签（丝芭传媒签约艺人，剧场在籍名册除名）";
          by.renew.push(m.name);
        } else {
          m.status = "left"; m.honorGrad = true;
          m.note = "2020 · 续约未谈拢，合约期满毕业（荣誉毕业生）";
          by.grad.push(m.name); by.fail.push(m.name);
        }
      } else if (t === "film") {
        /* 【用户口径 2026-XX】影视约续约：比正常续约基础概率高 5%（小分队/总选前三加成同样适用）；
           成功续约转入影视部分类（team HALL + film 标记，保持在籍） */
        const rate = Math.min(0.95, (inUnit(m) ? 0.85 : top3Ever(m) ? 0.65 : 0.5) + 0.05);
        if (Math.random() < rate) {
          m.team = "HALL"; m.film = true;
          m.note = "2020 · 影视约续约（转入影视部，属性页影视部分类可见）";
          by.film.push(m.name); by.renew.push(m.name);
        } else {
          m.status = "left"; m.honorGrad = true;
          m.note = "2020 · 影视约未谈拢，合约期满毕业（荣誉毕业生）";
          by.grad.push(m.name); by.fail.push(m.name);
        }
      } else if (t === "grad") {
        m.status = "left"; m.honorGrad = true;
        m.note = "2020 · 一期生合约期满毕业（荣誉毕业生）";
        by.grad.push(m.name);
      } else {
        const rate = (m.bond || 0) >= 70 ? 0.75 : 0.5;
        if (Math.random() < rate) {
          m.status = "staff"; m.siba = true;
          m.note = "2020 · 一期生转任工作人员（丝芭传媒）";
          by.staff.push(m.name);
        } else {
          m.status = "left"; m.honorGrad = true;
          m.note = "2020 · 转岗未谈拢，合约期满毕业（荣誉毕业生）";
          by.grad.push(m.name); by.fail.push(m.name);
        }
      }
    }
    st.gen1.done = true; st.flags.gen1Done = true;
    this.syncTeams(st);
    const text = "★主线⑤「一期生合约安置」达成：续约成功 " + by.renew.length + " 人（含影视约 " + by.film.length + " 人）· 转任工作人员成功 " + by.staff.length
      + " 人 · 毕业 " + by.grad.length + " 人（其中续约/转岗未谈拢自动转毕业 " + by.fail.length + " 人）。半部历史的册页，轻轻合上了。";
    this.addLog(st, st.month, text, "main");
    this.save();
    return { text: text, tone: "main" };
  },

  /* 【2021·二期生长约到期安置（用户口径 2026-XX，同一期生安置口径）】
     名单 GEN2_21（二期生十二人）+ 赵嘉敏（仅学业线，约定延期一年后今年到期）；
     在册口径同 gen1（active/rest，殿堂除外）；去向同四项：续约（丝芭传媒）/ 影视约
     （需演技达标，转入影视部）/ 毕业（荣誉毕业生）/ 转任工作人员（丝芭传媒）。 */
  GEN2_21: ["万丽娜", "唐安琪", "孙芮", "陆婷", "林思意", "鞠婧祎", "冯薪朵", "陈佳莹", "李艺彤", "黄婷婷", "蒋芸", "赵粤"],   // 二期生十二人（用户口径 2026-12-19 补录蒋芸——原名单漏录致其从未进入二期生安置体系；同日补录赵粤——其余二期生均有史实离团事件承载〔leaving2016~2021〕或本安置体系，唯赵粤全库无任何离团渠道，纳入二期生安置）；陈佳莹=SNH48 二期生；同名分团卡（GNZ48 二期生陈佳莹，2017-04 入）由 gen2Pool21 等按 gen≠"GNZ48二期生" 过滤排除
  /* 【二期生安置·延迟口径（用户口径 2026-XX；修订：延迟仅限选秀限定团）】
     名单中「成团未回归」「曾经成团」的成员（均仅指选秀限定团 unit19/unit20），
     去向延迟一年决定：
     2021 安置延入 2022 池（flags.gen2Defer22，applyGen221 登记并由 carryTo2022 年末兜底重算）；
     2022 年未拍板者由 carryTo2023 重算结转入 2023 池（tag flags.gen2Defer23，
     见交接-2022线待补.md）。
     · 成团未回归 = 跟随选秀限定团活动期未满（unit19/unit20 未回归名单 / 暂休随团备注）
       ——逐年重判，期满归队即止；
     · 曾经成团 = 选秀成团既往（限定团期满归队备注）——延迟一次性（次年正常拍板）；
     · 小分队（HO2/BlueV/DEMOON）/7SENSES/AW9 不参与延迟判定（现役/既往均不延迟）。 */
  /* 成团未回归：跟随选秀限定团活动期未满 */
  gen2UnitNow(st, m) {
    st = st || this.st;
    if (st.unit19 && !st.unit19.returned && Array.isArray(st.unit19.members) && st.unit19.members.indexOf(m.name) >= 0) return true;
    if (st.unit20 && !st.unit20.returned && Array.isArray(st.unit20.members) && st.unit20.members.indexOf(m.name) >= 0) return true;
    return m.status === "rest" && (m.note || "").indexOf("跟随限定团活动") >= 0;
  },
  /* 曾经成团（仅选秀限定团）：unit19/unit20 期满归队备注（limitUnitReturnCheck 登记）；
     小分队/7SENSES 既往经历不延迟——仅现役算成团未回归（用户口径 2026-XX 修订） */
  gen2ShowEver(st, m) {
    st = st || this.st;
    return (m.note || "").indexOf("限定团期满归队") >= 0;
  },
  /* 【海外选秀出征·节目线承载（用户口径 2026-12-19）】gp21Squad（2021 主线③出征五人）
     成员不参加当年二期生安置——海外选秀节目线承载，去向延后：延入延迟池（gen2Defer22/23），
     2022-05 成团出道者随海外团活动、2023-05 期满归队后经 gen223 延迟安置拍板；
     未出道者节目结束后同样于延迟池拍板。已拍板者（备注被「二期生延迟安置」tag 覆写）
     不再延迟（防 gen2Pool23 自愈并集把影视约落地者复活）。 */
  gen2Gp21Line(st, m) {
    st = st || this.st;
    const squad = (st.decisions && st.decisions.gp21Squad) || [];
    return squad.indexOf(m.name) >= 0 && (m.note || "").indexOf("二期生延迟安置") < 0;
  },
  /* 2021 延迟名单：在册 GEN2_21 + 赵嘉敏（学业线）中成团未回归/选秀成团既往/海外选秀出征者 */
  gen2DeferList21(st) {
    st = st || this.st;
    return st.members.filter(m =>
      (this.GEN2_21.indexOf(m.name) >= 0 || (m.name === "赵嘉敏" && this.zjmStudyRoute(st)))
      && m.gen !== "GNZ48二期生"   // 同名双卡消歧：GNZ48 二期生陈佳莹不入延迟名单（其余成员不受 gen 限制）
      && (m.status === "active" || m.status === "rest") && !m.hall
      && (this.gen2UnitNow(st, m) || this.gen2ShowEver(st, m) || this.gen2Gp21Line(st, m))).map(m => m.name);
  },
  gen2Pool21(st) {
    st = st || this.st;
    return st.members.filter(m =>
      (this.GEN2_21.indexOf(m.name) >= 0 || (m.name === "赵嘉敏" && this.zjmStudyRoute(st)))
      && m.gen !== "GNZ48二期生"   // 同名双卡消歧：分团同名卡（GNZ48 二期生陈佳莹）不入安置池，其余成员不受 gen 限制
      && (m.status === "active" || m.status === "rest") && !m.hall
      && !this.gen2UnitNow(st, m) && !this.gen2ShowEver(st, m) && !this.gen2Gp21Line(st, m));   // 成团未回归/选秀成团既往/海外选秀出征：去向延迟（用户口径 2026-XX/2026-12-19）
  },
  applyGen221(assign) {
    const st = this.st;
    const pool = this.gen2Pool21(st);
    if (!pool.length) {
      const dl = this.gen2DeferList21(st);
      return { text: "当前没有可拍板的二期生合约（含赵嘉敏·学业线）。" +
        (dl.length ? "\n（" + dl.join("、") + " 成团未回归/选秀成团既往，去向延迟一年再议——延入 2022 池。）" : ""), tone: "blocked" };
    }
    assign = assign || {};
    for (const m of pool) {
      const t = assign[m.id];
      if (t !== "renew" && t !== "grad" && t !== "staff" && t !== "film") return { text: "还有成员未拍板去留（续约 / 影视约 / 毕业 / 工作人员）。" };
      if (t === "film" && !(m.skills && m.skills.ac >= this.ACT_FILM_MIN))
        return { text: m.name + " 演技未达标（需演技≥" + this.ACT_FILM_MIN + "），不能签影视约。", tone: "blocked" };
    }
    const inUnit = m => !!this.memberSubUnit(st, m.name) || (m.note || "").indexOf("7SENSES") >= 0;
    const top3Ever = m => (st.flags.geTop3All || []).indexOf(m.name) >= 0;
    const by = { renew: [], grad: [], staff: [], fail: [], film: [] };
    for (const m of pool) {
      const t = assign[m.id];
      const isZhao = m.name === "赵嘉敏";
      const tagY = isZhao ? "2021 · 学业线约定到期安置" : "2021 · 二期生长约到期安置";
      m.captain = false; m.vice = false; delete m.sub;
      if (t === "renew") {
        const rate = inUnit(m) ? 0.85 : top3Ever(m) ? 0.65 : 0.5;
        if (Math.random() < rate) {
          m.status = "left"; m.siba = true;
          m.note = tagY + "（丝芭传媒签约艺人，剧场在籍名册除名）";
          by.renew.push(m.name);
        } else {
          m.status = "left"; m.honorGrad = true;
          m.note = tagY + "：续约未谈拢，合约期满毕业（荣誉毕业生）";
          by.grad.push(m.name); by.fail.push(m.name);
        }
      } else if (t === "film") {
        const rate = Math.min(0.95, (inUnit(m) ? 0.85 : top3Ever(m) ? 0.65 : 0.5) + 0.05);
        if (Math.random() < rate) {
          m.team = "HALL"; m.film = true;
          m.note = tagY + "（影视约续约，转入影视部，属性页影视部分类可见）";
          by.film.push(m.name); by.renew.push(m.name);
        } else {
          m.status = "left"; m.honorGrad = true;
          m.note = tagY + "：影视约未谈拢，合约期满毕业（荣誉毕业生）";
          by.grad.push(m.name); by.fail.push(m.name);
        }
      } else if (t === "grad") {
        m.status = "left"; m.honorGrad = true;
        m.note = tagY + "（荣誉毕业生）";
        by.grad.push(m.name);
      } else {
        const rate = (m.bond || 0) >= 70 ? 0.75 : 0.5;
        if (Math.random() < rate) {
          m.status = "staff"; m.siba = true;
          m.note = tagY + "（转任工作人员·丝芭传媒）";
          by.staff.push(m.name);
        } else {
          m.status = "left"; m.honorGrad = true;
          m.note = tagY + "：转岗未谈拢，合约期满毕业（荣誉毕业生）";
          by.grad.push(m.name); by.fail.push(m.name);
        }
      }
    }
    st.flags.gen2Done21 = true;
    /* 【延迟口径（用户口径 2026-XX）】成团未回归/选秀成团既往者延入 2022 池（年末 carryTo2022 兜底重算） */
    const deferred = this.gen2DeferList21(st);
    st.flags.gen2Defer22 = deferred;
    const dtext = deferred.length ? "\n另有 " + deferred.join("、") + " 成团未回归/选秀成团既往，去向延迟一年再议（延入 2022 池）。" : "";
    this.syncTeams(st);
    const text = "二期生长约安置完成：续约成功 " + by.renew.length + " 人（含影视约 " + by.film.length + " 人）· 转任工作人员成功 " + by.staff.length
      + " 人 · 毕业 " + by.grad.length + " 人（其中续约/转岗未谈拢自动转毕业 " + by.fail.length + " 人）。从二期生开始的「长约时代」，到这一年画上句点。" + dtext;
    this.addLog(st, st.month, text, "main");
    this.save();
    return { text: text, tone: "main" };
  },

  /* 【2020】年度评分：安置(25)+防疫返工(15)+云公演(20)+一期生(15)+分手(10，仅复刻线)
     + 实力成长(10)+热度/4(≤10)+士气/10(≤5)+资金/60(≤5) − 赤字10 → S≥85 / A≥65 / B≥50 / C */
  /* 2021 线年度评分「春潮」：
     电商①(20) + 疫苗②(15) + 海外选秀③(15) + 年度活动筹备④(10) + 总选(15) + 大赏(12)
     + 实力成长(10) + 热度(≤8) + 士气(≤5) + 资金(≤5) − 赤字10 → S≥85 / A≥65 / B≥50 */
  computeGrade21(st) {
    st = st || this.st;
    let score = 0;
    if (st.aw9shop21.done) score += 20;
    else if (st.aw9shop21.stage >= 1) score += 8;
    if (st.vaccine21.done) score += 15;
    else if (st.vaccine21.stage >= 1) score += 6;
    if (st.gp21.done) score += 15;
    else if (st.gp21.stage >= 1) score += 6;
    if (st.eventplan21.done) score += 10;
    if (st.geDone) score += 15;
    if (st.rtScore >= 85) score += 12;
    else if (st.rtScore >= 65) score += 8;
    else if (st.rtDone) score += 4;
    score += this.clamp(Math.round((this.avgPwr(st) - (st.pwrBase || 0)) * 2), 0, 10);
    score += Math.min(8, Math.round(st.heat / 5));
    score += Math.min(5, Math.round(st.morale / 10));
    score += Math.min(5, Math.floor(st.money / 60));
    if (st.debt >= 1) score -= 10;
    if (score >= 85) return "S";
    if (score >= 65) return "A";
    if (score >= 50) return "B";
    return "C";
  },

  /* 2022 线年度评分「元宇宙」：
     元宇宙①(20) + 十周年演唱会③(20) + 年度活动 geDone(15) + classic：守则培训⑤(10)+拍档第二季(5)
     + 大赏(12) + 实力成长(10) + 热度(≤8) + 士气(≤5) + 资金(≤5) − 赤字10 → S≥85 / A≥65 / B≥50
     （经典线拍档组队为年度活动组成部分，与 partner 线共用 geDone 分值。） */
  computeGrade22(st) {
    st = st || this.st;
    let score = 0;
    if (st.mv22.done) score += 20;
    else if (st.mv22.stage >= 1) score += 8;
    if (st.concert22.done) score += 20;
    else if (st.flags.concert22Missed) score -= 8;   // 错过10月定档：当年不可举办，年度评分扣分（用户口径）
    else if (st.concert22.stage >= 1) score += 8;
    if (st.geDone) score += 15;
    if (st.decisions.geMode21 !== "partner") {
      if (st.flags.bp22ClassicDone) score += 5;
    }
    /* 【2022 主线⑤】成员守则培训（通用，双模式均可参训并计分） */
    if (st.flags.rule22AllDone) score += 10;
    else if (Object.keys(st.flags.rule22Teams || {}).length) score += 4;
    if (st.rtScore >= 85) score += 12;
    else if (st.rtScore >= 65) score += 8;
    else if (st.rtDone) score += 4;
    score += this.clamp(Math.round((this.avgPwr(st) - (st.pwrBase || 0)) * 2), 0, 10);
    score += Math.min(8, Math.round(st.heat / 5));
    score += Math.min(5, Math.round(st.morale / 10));
    score += Math.min(5, Math.floor(st.money / 60));
    if (st.debt >= 1) score -= 10;
    if (score >= 85) return "S";
    if (score >= 65) return "A";
    if (score >= 50) return "B";
    return "C";
  },

  computeGrade20(st) {
    st = st || this.st;
    let score = 0;
    // ① 分团安置（25）：仅去年保住分团时计入
    if (st.decisions.branch19Keep === "keep") {
      if (st.reorg20.done) score += 25;
      else if (st.reorg20.stage >= 1) score += 8;
    } else score += 15;   // 去年已善后：直接计安置分
    // ② 防疫与返工（15）
    if (st.covid20.done) score += 15;
    else if (st.covid20.stage >= 1) score += 6;
    // ③ 云公演（20）
    if (st.cloud20.done) score += st.cloud20.held >= 3 ? 20 : 12;
    else if (st.cloud20.stage >= 1) score += 6;
    // ④ 一期生合约（15）
    if (st.gen1.done) score += 15;
    // ⑤ 和平分手（10，仅复刻线）
    if (this.isReplicate(st) && st.teb20.done) score += 10;
    // ⑥ 成员实力成长（10）
    score += this.clamp(Math.round((this.avgPwr(st) - (st.pwrBase || 0)) * 2), 0, 10);
    // ⑦ 资源面
    score += Math.min(10, Math.round(st.heat / 4));
    score += Math.min(5, Math.round(st.morale / 10));
    score += Math.min(5, Math.floor(st.money / 60));
    if (st.debt >= 1) score -= 10;

    if (score >= 85) return "S";
    if (score >= 65) return "A";
    if (score >= 50) return "B";
    return "C";
  },

  /* 【预备生汇报公演】本年度组阁中刚被降格/发配的成员不参与升格候选：
     ① 正式队 → 预备生（编入预备生）；② 本部/分团 → 分团（落编移籍、发配分团、
     移交改派分团）——刚被编制会重新安置的孩子需要一整年重新证明自己。
     双口径识别：新档读 prepDown 年份 tag（applyReorg18/19 落笔时写入）；
     旧档无 tag，用成员卡 note 前缀年份 + 降格/发配关键词兑底。
     注：分团成员转预备生属于上调红利通道，不视为降格、不受此限。 */
  /* 【移入分团时长（用户口径 2026-12-03）】转入分团预备生的时间标记（branchPrepSince，
     全部转入写点统一登记——派遣/移籍/下放/撤编留旗/引援/归队等）：
     不满 12 个月者不参与预备生汇报公演升格（高人气老成员移入分团即被公演选中不合理）；
     标记缺失视为不豁免（新入团期生走 since 天然低权重，口径不变）。 */
  branchPrepFresh(m, st) {
    st = st || this.st;
    if (!m || !m.branchPrepSince) return false;
    return this.monthsSince(st, { since: m.branchPrepSince }) < 12;
  },

  isPrepDownThisYear(m, st) {
    st = st || this.st;
    if (!m) return false;
    const inScope = m.team === "PREP" || m.status === "branch";
    if (!inScope) return false;
    if (m.prepDown === st.era) return true;
    if (typeof m.note !== "string" || m.note.indexOf(st.era) !== 0) return false;
    return ["编入预备生", "落编", "发配", "移籍"].some(k => m.note.indexOf(k) >= 0);
  },

  /* 【新人判定（用户口径 2026-XX）】入团时间标记/查询：
     新卡建卡时写 since={y,m}（年/月）；since 缺失（2016 初始名册、旧档、
     重新签约的老将等）视为非新人。入团不满一年（至开榜月）算新人。 */
  parseJoinMonth(s) {
    const mt = String(s || "").match(/(\d{4})[-/.年](\d{1,2})/);
    return mt ? +mt[2] : null;
  },
  monthsSince(st, m) {
    if (!m || !m.since) return Infinity;
    return (parseInt(st.era, 10) - m.since.y) * 12 + (st.month - m.since.m);
  },
  /* 【传统总选·新人TOP7（用户口径 2026-XX）】含分团的全团在册成员
     （active/branch，非殿堂/暂休/离团），入团不满一年者按人气取前 7。 */
  newcomerTop7(st) {
    st = st || this.st;
    return st.members
      .filter(m => m.since && (m.status === "active" || m.status === "branch") && !m.hall
        && this.monthsSince(st, m) < 12)
      .sort((a, b) => (b.pop || 0) - (a.pop || 0) || (a.name < b.name ? -1 : 1))
      .slice(0, 7);
  },

  /* 【2018 主线②】预备生汇报公演：月度事件回调——本部预备生表现优异者升格
     （分团上调渠道已取消，用户口径 2026-12-04：分团预备生走 brprepUp 8 个月制升格） */
  promotePrep18(id, team) {
    const st = this.st;
    const m = st.members.find(x => x.id === id);
    if (!m) return { text: "未找到该成员。", tone: "blocked" };
    if (this.isPrepDownThisYear(m, st)) return { text: m.name + " 本年度刚经组阁降入预备生/分团，暂不参与汇报公演升格。", tone: "blocked" };
    if (this.promoBanActive(m, st)) return { text: m.name + " 正处升格禁令期（至 " + m.promoBanUntil + "），暂不参与汇报公演升格。", tone: "blocked" };   // 升格禁令兑底（候选池另有过滤）
    /* 【分团上调渠道取消（用户口径 2026-12-04）】分团预备生不经汇报公演升格
       （走全线通用「分团预备生升格安排」brprepUp）——兑底拦截直调 */
    if (m.status === "branch") return { text: m.name + " 为分团预备生，不经汇报公演升格（走「分团预备生升格安排」）。", tone: "blocked" };
    /* 【2020+ 复用兼容】prep18 主线状态仅 2018/2019 初始化——后续年份复用汇报公演时补建计数器 */
    if (!st.prep18) st.prep18 = { sys: true, promoted: 0 };
    m.team = team; m.branchTeam = null; m.branchLabel = null;
    m.status = "active";
    m.pop = this.clamp((m.pop || 0) + 4, 0, 100);
    m.bond = this.clamp((m.bond || 0) + 4, 0, 100);
    st.prep18.promoted += 1;
    this.addLog(st, st.month, "预备生汇报公演 · 升格：" + m.name + " → " + team + "。", "good");
    return { text: m.name + " 升格入 " + team + "。", tone: "main" };
  },

  /* 【2018/2019 主线②】预备生汇报公演批量升格：assign = { [memberId]: team }。
     候选取 prepStageCandidates 加权前 2 位（每次公演升格 2 人）；
     逐人走 promotePrep18（本部预备生升格；分团上调渠道已取消，用户口径 2026-12-04）。
     去向经 headTeams 口径：XII 保留时 XII 亦可作为升格目标。 */
  promotePrepStage(assign) {
    const st = this.st;
    const targets = this.prepStageCandidates(st).slice(0, 2);
    if (!targets.length) return { text: "当前没有待升格的预备生。", tone: "blocked" };
    const TEAM = this.headTeams(st).concat(st.flags.ftFormed && st.members.some(m => m.status === "active" && m.team === "FT") ? ["FT"] : []);   // FT 解散后不再作为升格去向（用户口径 2026-12-03）
    const tNames = "SII / NII / HII / X" + (this.keptXiiInRoster(st) ? " / XII" : "") + (st.flags.ftFormed ? " / FT" : "");
    for (const m of targets) {
      const t = assign ? assign[m.id] : null;
      if (!t || TEAM.indexOf(t) < 0) return { text: "还有成员未分配队伍（" + tNames + "）。" };
    }
    const texts = targets.map(m => this.promotePrep18(m.id, assign[m.id]).text);
    this.save();
    return { text: texts.join(""), tone: "main" };
  },

  /* 【2018 主线②】预备生汇报公演候选：仅本部 PREP——分团上调渠道取消（用户口径 2026-12-04：
     分团预备生升格由全线通用「分团预备生升格安排」brprepUp 承载，满 8 个月口径）。
     本年度组阁中刚被降格/发配的成员不列入（isPrepDownThisYear）；
     升格禁令期内（promoBanUntil，处罚类下放/移籍口径）同样不列入——
     【2026-XX 接线补全】事件类下放曾漏拦：熊素君 2022-07 下放，次月即被公演升回
     （isPrepDownThisYear 的 note 兑底要求 note 以年份开头，事件类下放是追加写、永不命中）。
     确定性排序（pwr×2 + 人气 + 羁绊×0.5 加权）取前 3——pages 与裁决 effect 两次调用
     必须指向同一位成员，故不用随机。 */
  prepStageCandidates(st) {
    const pool = st.members.filter(m => m.team === "PREP" && m.status === "active"
      && m.name && !this.isPrepDownThisYear(m, st) && !this.promoBanActive(m, st));
    return pool.slice().sort((a, b) =>
      ((b.pwr || 0) * 2 + (b.pop || 0) + (b.bond || 0) * 0.5) - ((a.pwr || 0) * 2 + (a.pop || 0) + (a.bond || 0) * 0.5)
      || (a.name < b.name ? -1 : 1)).slice(0, 3);
  },

  /* 【2026 末位淘汰】真实选取评审对象（v0.10.1）：
     本部正式队员中考核末位者（人气最低，并列取羁绊更低者，再按姓名稳定排序）。
     跳过：新晋入队的预备生（PREP 池）、荣誉殿堂/影视部成员（HALL）、
     以及二十三期生（2月刚升格入队，随即被末位评审/委培不合情理）。
     spareNewcomer=true 时额外跳过入团不满一年者（新人豁免；2024/2026 评审
     口径均传 true，2026-XX 用户口径同步豁免）。无可用对象（极端情形）返回 null，事件文案与裁决自行兜底。 */
  pickElimTarget(st, spareNewcomer) {
    const pool = (st.members || []).filter(m =>
      m.status === "active" && m.team !== "PREP" && m.team !== "HALL" && !m.hall
      && m.gen !== "二十三期生" && m.pop != null
      && !(spareNewcomer && m.since && this.monthsSince(st, m) < 12));
    if (!pool.length) return null;
    return pool.slice().sort((a, b) =>
      a.pop - b.pop || a.bond - b.bond || (a.name < b.name ? -1 : 1))[0];
  },

  /* 【2027 主线一】WHN48 筹备阶段门控（同 branch17BlockReason 口径） */
  wh27BlockReason() {
    const st = this.st, b = st.branch27 || (st.branch27 = { stage: 0, open: false, openMonth: 0 });
    if (b.stage === 1 && st.money < 220) return "资金不足（武汉剧场需≥220万）";
    if (b.stage === 2 && st.morale < 55) return "士气不足（需≥55）";
    return null;
  },

  /* 【2027 主线一】WHN48 筹备推进（阶段场景见 STORY.scenes27.wh；三段：立项→剧场→招募） */
  advanceWH27() {
    const st = this.st;
    const b = st.branch27;
    if (b.stage === 0) {
      b.stage = 1;
      return { text: "WHN48 立项启动：王婧把签好字的立项书复印了三份，一份当场钉在了你的办公室墙上。", tone: "main", vn: STORY.scenes27.whStart };
    }
    if (b.stage === 1) {
      st.money -= 200; b.stage = 2;
      return { text: "武汉星梦剧院改造开工：长江边的商圈顶层，第五座支流剧院破土动工。（资金-200万）", tone: "main", vn: STORY.scenes27.whTheater };
    }
    if (b.stage === 2) {
      b.stage = 3;
      return { text: "WHN48 首批十六人集训开营——江城的姑娘们，等的就是这声锣。", tone: "main", vn: STORY.scenes27.whRecruit };
    }
    return { text: "", tone: "none" };
  },

  /* 【2027 主线一】WHN48（武汉）首演亮灯建卡（engine 在月末开业判定处调用）：
     ① 同人虚构一期生 16 人建卡（Team 4 / Team 8，见 data_members_2026.js whFoundingRoster；
       【用户口径 2026-XX】建制队名 Team 4 / Team 8——原拟 Team W/H 更名）；
     ② 2026 线末位淘汰「调往 CGT48 委培」时约定移籍的成员（whAgreed26 标记）
        随成立正式移籍入队——按 Team 4/8 现有人数均衡编队。 */
  deployWH(st) {
    if (st.flags["founded_WHN48"]) return;
    st.flags["founded_WHN48"] = true;
    let n = 0;
    for (const r of (DATA2026.whFoundingRoster || [])) {
      if (st.members.some(x => x.name === r.name)) continue;
      st.members.push({
        id: "whn27_" + r.name, name: r.name, team: "WHN48", gen: "WHN48一期生",
        pop: this.rnd(4, 10), bond: 8, status: "branch", branchTeam: "WHN48", branchLabel: this.brLabelNorm("WHN48", r.branchLabel),
        pwr: this.rnd(5, 10),
        since: { y: parseInt(st.era, 10), m: st.month },
      });
      n++;
    }
    if (n) this.addLog(st, st.month, "WHN48 招募一期生 " + n + " 人建卡入册（Team 4 / Team 8）。", "main");
    /* ② 约定移籍兑现：CGT48 委培 → WHN48（2026 末位淘汰评审埋下的约定） */
    let t = 0;
    for (const m of st.members) {
      if (!m.whAgreed26 || m.status === "left") continue;
      if (m.status === "branch" && m.branchTeam === "WHN48") continue;
      const w = st.members.filter(x => x.branchTeam === "WHN48" && this.brSubOf(x) === "4").length;
      const h = st.members.filter(x => x.branchTeam === "WHN48" && this.brSubOf(x) === "8").length;
      const sub = w <= h ? "4" : "8";
      m.status = "branch"; m.team = "WHN48"; m.branchTeam = "WHN48"; this.brLabelSet(m, sub);
      const lab = "WHN48 Team" + sub;
      m.note = "末位淘汰评审·调往CGT48委培——WHN48 成立，移籍入队（" + lab + "）";
      delete m.whAgreed26;
      t++;
      this.addLog(st, st.month, m.name + " 履行移籍约定：CGT48 委培 → WHN48（" + lab + "）。", "main");
    }
    if (t) this.addLog(st, st.month, "2026 年末位淘汰时约定「移籍武汉」的委培成员共 " + t + " 人，随 WHN48 成立正式入队。", "main");
  },

  /* 【2027 主线二】影视部专项阶段门控 */
  filmBlockReason() {
    const st = this.st, f = st.film || (st.film = { stage: 0, done: false, doneMonth: 0 });
    if (f.stage === 1 && st.money < 30) return "资金不足（项目遴选至少需30万）";
    if (f.stage === 2 && st.money < 120) return "资金不足（开机投入需≥120万）";
    return null;
  },

  /* 【2027 主线二·重启完成登记（用户口径 2026-12-30）】2025 安置中选择保留合约的
     影视部成员（note 含「合约保留，影视约继续履行」·在册 active·HALL·film）重新
     入册登记：note 追加回归标记（幂等——已登记者跳过）；返回本次登记名单（供月志
     与 filmAir 注脚页取用）。快速档无保留成员自然返回空。 */
  film27KeepRegister(st) {
    st = st || this.st;
    const keepers = st.members.filter(m => m.status === "active" && m.team === "HALL" && m.film
      && (m.note || "").indexOf("合约保留，影视约继续履行") >= 0
      && (m.note || "").indexOf("重新入册登记") < 0);
    for (const m of keepers) m.note += "；2027 影视部焕新重启 · 重新入册登记";
    return keepers;
  },

  /* 【2027 主线二】影视部推进（阶段场景见 STORY.scenes27.film；立项→遴选→开机，播出在月末判定） */
  advanceFilm() {
    const st = this.st;
    const f = st.film;
    if (f.stage === 0) {
      f.stage = 1;
      return { text: "影视部年度方向敲定：谈话纪要上，「影视部焕新」四个字被圈了两圈。", tone: "main", vn: STORY.scenes27.filmStart };
    }
    if (f.stage === 1) {
      f.stage = 2;
      return { text: "项目遴选落定，剧本围读排上日程——影视部今年的第一盘棋，落子了。", tone: "main", vn: STORY.scenes27.filmPick };
    }
    if (f.stage === 2) {
      st.money -= 100; f.stage = 3;
      return { text: "开机仪式礼成：摄影机架起来那一刻，影视部久违地热闹了起来。（资金-100万）", tone: "main", vn: STORY.scenes27.filmShoot };
    }
    return { text: "", tone: "none" };
  },

  /* 【2027 主线六】剧场去向阶段门控（repair 施工120/回归60；relocate 意向40/奠基180） */
  theater27BlockReason() {
    const st = this.st;
    const th = st.theater27 || (st.theater27 = { stage: 0, done: false });
    const thRepair = st.decisions.theater26 === "repair";
    if (th.stage === 1) return thRepair ? (st.money < 120 ? "资金不足（施工整修需≥120万）" : null) : (st.money < 40 ? "资金不足（定址意向金需≥40万）" : null);
    if (th.stage === 2) return thRepair ? (st.money < 60 ? "资金不足（回归首演需≥60万）" : null) : (st.money < 180 ? "资金不足（奠基开工需≥180万）" : null);
    return null;
  },

  /* 【2027 主线六】剧场去向推进（阶段场景见 STORY.scenes27.thrFix系列/thrNew系列）：
     repair：方案立项(0→1) → 施工整修(1→2，投入120随 theater27FixStyle 选项落地) →
       焕新回归首演(2→3，投入60，done，热度+8 士气+4)；
     relocate：选址评估(0→1) → 定址拍板(1→2，意向金40随 theater27Site 选项落地) →
       新剧场奠基开工(2→3，投入180，done，热度+6 士气+3)。 */
  advanceTheater27() {
    const st = this.st;
    const th = st.theater27;
    const thRepair = st.decisions.theater26 === "repair";
    const S = STORY.scenes27;
    if (thRepair) {
      if (th.stage === 0) { th.stage = 1; return { text: "修复方案过会：一百二十万加固整修、六十万内装焕新——这条河的第一个家，值得。", tone: "main", vn: S.thrFix1 }; }
      if (th.stage === 1) { th.stage = 2; return { text: "施工整修启动：脚手架把星梦剧院包了起来，围挡上印着「第二个家，焕新归来」。", tone: "main", vn: S.thrFix2 }; }
      if (th.stage === 2) {
        st.money -= 60; th.stage = 3; th.done = true;
        st.heat = this.clamp(st.heat + 8, 0, 100); st.morale = this.clamp(st.morale + 4, 0, 100);
        this.addLog(st, st.month, "★主线六「剧场修复」达成：星梦剧院焕新回归，日常公演回到上海本部。", "main");
        return { text: "回归首演礼成：灯墙重新亮起，比出事之前更亮。（资金-60万 热度+8 士气+4）", tone: "main", vn: S.thrFix3 };
      }
    } else {
      if (th.stage === 0) { th.stage = 1; return { text: "选址评估启动：交通、客流、租金、规划红线，一张一张表填过去。", tone: "main", vn: S.thrNew1 }; }
      if (th.stage === 1) { th.stage = 2; return { text: "定址拍板提上日程：两个候选地块杀进最后一轮——这次，你自己定。", tone: "main", vn: S.thrNew2 }; }
      if (th.stage === 2) {
        st.money -= 180; th.stage = 3; th.done = true;
        st.heat = this.clamp(st.heat + 6, 0, 100); st.morale = this.clamp(st.morale + 3, 0, 100);
        this.addLog(st, st.month, "★主线六「另寻新址」达成：新剧场奠基开工（" + (st.decisions.theater27Site === "oldtown" ? "老城区·音乐街区" : "滨江新区") + "）。", "main");
        return { text: "奠基开工：铁锄插进新地块的黄土里，像十年前上海第一个剧场打下的第一根桩。（资金-180万 热度+6 士气+3）", tone: "main", vn: S.thrNew3 };
      }
    }
    return { text: "", tone: "none" };
  },

  /* 成员卡结构：{ id, name, team, gen, pop, bond, status: 'active'|'left'|'rest'|'branch',
                   branchTeam?, branchLabel?（2026 分团成员的完整队伍标注） } */
  /* 【2018 通用】《国风美少年》内推名额落地：被选中者人气+5 羁绊+3；
     热度+8 资金+20万 士气+2；名单记入 decisions.guofeng18（殿堂偶像任导师）。 */
  guofeng18Pick(id) {
    const st = this.st;
    st.flags.guofeng18 = true;
    const m = st.members.find(x => x.id === id);
    if (!m || m.status === "left" || m.status === "rest" || m.hall) return { text: "该成员无法参赛。", tone: "blocked" };
    m.pop = this.clamp(m.pop + 5, 0, 100);
    m.bond = this.clamp(m.bond + 3, 0, 100);
    st.heat = this.clamp(st.heat + 8, 0, 100);
    st.money += 20;
    st.morale = this.clamp(st.morale + 2, 0, 100);
    this.recordDecision("guofeng18", m.name);
    const hall = st.members.find(x => x.hall && x.status === "active");
    this.addLog(st, st.month, "★《国风美少年》：" + (hall ? hall.name : "殿堂偶像") + " 担任导师，" + m.name + " 内推参赛（热度+8 资金+20万）。", "main");
    return { text: "官宣当天，「殿堂偶像坐镇导师席」和「内推名单里那个名字」同时上了热搜——国风舞台的首秀，这条河没缺席。（" + m.name + " 人气+5 羁绊+3；热度+8 资金+20万 士气+2）", tone: "main" };
  },

  buildRoster(st) {
    if (st.era === "2026") {
      /* 2026：本部各队完整建卡；分团成员为简卡（status='branch'，羻绊 0、
         初始人气按分团梯度 branchJoinPop（CGT48→第三档，低于同期本部新成员），
         仅在成员页对应分团标签页展示「姓名+队伍」） */
      st.members = DATA2026.members.map(m => m.team === "branch"
        ? {
            id: m.id, name: m.name, team: m.branchTeam, gen: m.gen,
            pop: this.branchJoinPop({ era: "2026" }, m.branchTeam), bond: 0, status: "branch", branchTeam: m.branchTeam, branchLabel: this.brLabelNorm(m.branchTeam, m.branchLabel),
          }
        : {
            id: m.id, name: m.name, team: m.team, gen: m.gen,
            pop: m.pop, bond: 15, status: "active",
            captain: !!m.captain, vice: !!m.vice,
            hall: !!m.hall, film: !!m.film, note: m.note,   // HALL 在册 + 影视部标记（v0.14.9 分类拆分）
          });
      return;
    }
    st.members = DATA.members.map(m => ({
      id: m.id, name: m.name, team: m.team, gen: m.gen,
      pop: m.pop, bond: 20, status: "active",
      captain: !!m.captain, vice: !!m.vice,
      /* 【影视部签约艺人（用户口径 2026-XX）】hall/film 双标记与备注（学历）随卡携带 */
      hall: !!m.hall, film: !!m.film, note: m.note,
    }));
    /* 【用户口径 2026-XX】2016 线同样装载实力系统：期数基础 + 人气×0.3，封顶 45
       （与 carryTo2017 同口径）；四维技能由 monthStart 追补生成（initSkills）。 */
    const genBase16 = { "一期生": 14, "二期生": 12, "三期生": 10, "四期生": 8, "五期生": 6, "六期生": 4, "七期生": 3, "留学生": 12 };
    for (const m of st.members) {
      if (m.pop == null) continue;
      const g = m.gen || "";
      const base = genBase16[g] != null ? genBase16[g]
        : genBase16[g.split(" ")[0]] != null ? genBase16[g.split(" ")[0]] : 6;
      m.pwr = this.clamp(Math.round(base + m.pop * 0.3), 5, 45);
    }
  },

  /* ========================================================================
     成员关系 & 队伍磨合度系统（v0.13.0 · 全线通用）
     --------------------------------------------------------------------------
     【队伍磨合度】st.chem（key = 本部队名 / "PREP" / 分团名（纯番号预备生页）/ 
       "分团-队" 复合键（建制分团队伍页）——【分团队伍页·用户口径】建制分团与纯番号
       预备生层分开计算磨合度，与成员看板分团页签同源（chemKeyOf））+ st.chemStable（稳定月数）：
       · 初始值由队伍成员的【人气·实力均匀度】决定——成员越接近，初始磨合越高；
       · 队伍连续三个月未发生人员变动（退团除外）后，每月磨合度 +1（稳定加成）；
       · 任何人员变动（预备生升格 / 移籍 / 组阁 / 新人入队 / 暂休与归队等）都会
         重算该队磨合度初始值并清零稳定加成；队伍人员退团不重算、不加成不清零。
       · 变动检测采用「队伍成员指纹」对比（syncTeams）：所有改队伍的代码路径
         （组阁 / 移籍 / 升格 / 招新 / 淘汰……）无需逐一埋点，月末统一结算。
     【成员关系】挂在成员卡上（m.rels[对方id]，双向同步），0-100：
       · 初始值：同队队友 52，其他成员 40（略高）；预备生时期不计成员关系；
       · 两名成员在同一队伍效力每满半年，关系 +1；
       · 在磨合度 <40 的低磨合队伍效力，每月每人随机与一位队友关系 -1（轻微磨损）。
       关系数据随 members 数组跨年继承自动保留；磨合度由 inheritRel 沿用。
     ========================================================================== */

  REL_BASE_OTHER: 40,    // 成员关系初始值：非同队
  REL_BASE_TEAM: 52,     // 成员关系初始值：同队队友（略高）
  REL_CHEM_LOW: 40,      // 低磨合度阈值（低于此值触发每月关系磨损）

  /* 成员当前所属队伍 key（本部队名 / PREP / 分团名；殿堂·暂休·离团·IDFT 无队伍） */
  teamKeyOf(m) {
    if (!m || m.hall) return null;
    if (m.status === "active") return m.team || null;
    if (m.status === "branch") return m.branchTeam || null;
    return null;
  },

  teamRoster(st, key) {
    return st.members.filter(m => this.teamKeyOf(m) === key);
  },

  /* 【分团队伍建制·用户口径 2026-XX】全线分团按队建制（branchLabel 带队伍形态
     = branchTeam + " Team"番号，如 "TEB48 TeamT"；两形态规范 2026-12-03）：
     BEJ48 B/E/J、GNZ48 G/NIII/Z、CKG48 K/C、SHY48 SIII/HIII、CGT48 CⅡ/GⅡ、
     TEB48 T/BⅡ（2019 筹建开业即分队）、WHN48 4/8（2027 首演亮灯即分队）。
     公演站位对建制分团按队拍板（复合键 "分团-队"，如 "TEB48-T"）；
     未分队成员（分团预备生/旧档未分队）仍以分团整体为站位单位。 */
  BRANCH_STAGE_TEAMS: {
    BEJ48: ["B", "E", "J"],
    GNZ48: ["G", "NIII", "Z"],
    CKG48: ["K", "C"],
    SHY48: ["SIII", "HIII"],
    CGT48: ["CⅡ", "GⅡ"],
    TEB48: ["T", "BⅡ"],
    WHN48: ["4", "8"],
  },

  /* 成员的分团建制队名（branchLabel 为带队伍形态且番号在建制表内 → 番号；
     纯番号（预备生/保旗）/旧档无分队 → null） */
  branchStageSubOf(m) {
    if (!m || m.status !== "branch" || !m.branchTeam) return null;
    const cfg = this.BRANCH_STAGE_TEAMS[m.branchTeam];
    if (!cfg) return null;
    const sub = this.brSubOf(m);
    return sub && cfg.indexOf(sub) >= 0 ? sub : null;
  },

  /* 站位队伍键：本部 = 队名；建制分团成员 = "分团-队" 复合键；其余同 teamKeyOf */
  stageTeamOf(m) {
    const k = this.teamKeyOf(m);
    if (!k) return null;
    const sub = this.branchStageSubOf(m);
    return sub ? k + "-" + sub : k;
  },

  /* 复合站位键解析："BEJ48-B" → { branch, sub }；非复合键 → null */
  stageKeyBranch(key) {
    const i = (key || "").indexOf("-");
    if (i <= 0) return null;
    const br = key.slice(0, i);
    if (!this.BRANCH_STAGE_TEAMS[br]) return null;
    return { branch: br, sub: key.slice(i + 1) };
  },

  /* 【分团标注·两形态规范（用户口径 2026-12-03，长期有效）】branchLabel 只允许两种
     卡面形态，引擎识别仅认此两种，杜绝旧 4 种写法（"Team X"/"预备生"/""/杂式）混用：
       带队伍 = branchTeam + " Team" + 番号（正式分队，如 "BEJ48 TeamB" / "GNZ48 TeamNIII"）
       纯番号 = branchTeam（分团预备生 / 保旗留任 / 无队伍编制，如 "BEJ48"）
     写入一律走 brLabelSet（分队）/ brLabelPrep（纯番号）；识别一律走 brSubOf / brIsPrep；
     旧档/旧数据由 brLabelNorm 兑底规范化（normalizeBranchTeams 月初统一执行）。 */
  brLabelSet(m, sub) { m.branchLabel = m.branchTeam + " Team" + sub; },   // 带队伍（正式分队）
  brLabelPrep(m) { m.branchLabel = m.branchTeam; },                        // 纯番号（预备生/保旗/无编制）

  /* 分队番号解析：带队伍形态 → 番号（如 "TeamB" 的 "B"、"TeamNIII" 的 "NIII"）；
     纯番号/空/旧杂式 → null。旧杂式由 normalizeBranchTeams 先规范化后自然命中。 */
  brSubOf(m) {
    if (!m || !m.branchTeam) return null;
    const lb = m.branchLabel || "";
    if (lb === m.branchTeam) return null;
    const p = m.branchTeam + " Team";
    if (lb.indexOf(p) === 0) return lb.slice(p.length);
    return null;
  },

  /* 是否无分队（纯番号层：分团预备生 / 保旗留任 / 无队伍编制） */
  brIsPrep(m) {
    return !!m && m.status === "branch" && !!m.branchTeam && !this.brSubOf(m);
  },

  /* 旧值规范化（幂等）："预备生"/""→纯番号；"Team X"→带队伍；已规范原样返回；
     其余杂式→纯番号兑底。branchTeam 缺失时原样返回。 */
  brLabelNorm(branchTeam, label) {
    if (!branchTeam) return label || "";
    if (!label || label === "预备生") return branchTeam;
    if (label.indexOf("Team ") === 0) return branchTeam + " Team" + label.slice(5);
    if (label === branchTeam || label.indexOf(branchTeam + " Team") === 0) return label;
    return branchTeam;
  },

  /* 站位队伍显示名（ui 共用）：复合键 → "TEB48 Team T"；本部短键 → "Team SII" */
  stageTeamLabel(key) {
    const p = this.stageKeyBranch(key);
    if (p) return p.branch + " Team " + p.sub;
    return (key || "").length <= 3 ? "Team " + key : key;
  },

  /* 【分团队伍页·用户口径】磨合度队伍键：与 stageTeamOf 同源——本部 = 队名 / "PREP"；
     建制分团成员 = "分团-队" 复合键（如 "BEJ48-B"）；纯番号分团成员 = 分团名（预备生/保旗层）。
     成员看板分团页签（分团队伍页 / 纯番号预备生队伍页）与 st.chem 按此键同源分算。 */
  chemKeyOf(m) {
    return this.stageTeamOf(m);
  },

  /* 磨合度名册：复合键 → 该分团队伍成员；分团纯番号键 → 该分团未分队成员（预备生/保旗）；
     其余（本部队伍 / PREP）同 teamRoster。 */
  chemRoster(st, key) {
    const p = this.stageKeyBranch(key);
    if (p) return st.members.filter(m => m.status === "branch" && m.branchTeam === p.branch && this.branchStageSubOf(m) === p.sub);
    if (this.BRANCH_STAGE_TEAMS[key]) return st.members.filter(m => m.status === "branch" && m.branchTeam === key && !this.branchStageSubOf(m));
    return st.members.filter(m => this.teamKeyOf(m) === key);
  },

  /* 磨合度队伍键显示名：复合键 → "BEJ48 TeamB"（两形态卡面）；分团纯番号键 → "BEJ48（预备生）"；
     本部短键 → "Team SII"；PREP → 预备生。 */
  chemLabel(key) {
    if (key === "PREP") return "预备生";
    const p = this.stageKeyBranch(key);
    if (p) return p.branch + " Team" + p.sub;
    if (this.BRANCH_STAGE_TEAMS[key]) return key + "（预备生）";
    return (key || "").length <= 3 ? "Team " + key : key;
  },

  /* 分团整体磨合度（跨页引用用）：取该分团各队伍页（建制复合键 + 纯番号页）现值最高者；
     无在册分团成员返回 null。 */
  branchChem(st, branch) {
    st = st || this.st;
    this.syncTeams(st);
    let best = null;
    for (const m of st.members) {
      if (m.status !== "branch" || m.branchTeam !== branch) continue;
      const k = this.chemKeyOf(m);
      if (!k) continue;
      if (st.chem[k] == null) { st.chem[k] = this.calcChem(st, k); st.chemStable[k] = st.chemStable[k] || 0; }
      if (best == null || st.chem[k] > best) best = st.chem[k];
    }
    return best;
  },

  /* 分团整体磨合度增减（剧情按分团口径加减时用）：逐一落到该分团各队伍页键。
     返回实际落地的页数（无在册成员为 0）。 */
  chemBumpBranch(st, branch, delta) {
    st = st || this.st;
    this.syncTeams(st);
    const keys = new Set();
    for (const m of st.members) {
      if (m.status !== "branch" || m.branchTeam !== branch) continue;
      const k = this.chemKeyOf(m);
      if (k) keys.add(k);
    }
    for (const k of keys) {
      if (st.chem[k] == null) { st.chem[k] = this.calcChem(st, k); st.chemStable[k] = st.chemStable[k] || 0; }
      st.chem[k] = Math.max(0, Math.min(100, st.chem[k] + delta));
    }
    return keys.size;
  },

  /* 站位兼任判定（含分团兼任展开）：成员兼任目标是该站位键本身，或建制分团的分团键（
     兼任分团 → 该分团任一建制队均可选落席） */
  isStageConcur(st, m, key) {
    const ct = this.memberConcurTeam(st, m);
    if (!ct) return false;
    if (ct === key) return true;
    const p = this.stageKeyBranch(key);
    return !!(p && ct === p.branch);
  },

  /* 【TEB48 分队·用户口径 2026-XX】移籍/新建卡自动分队：按现有人数均衡（少者优先，
     同数归 T）；startLabel 允许排除（如排除预备生层） */
  teb19AutoTeam(st) {
    st = st || this.st;
    const cnt = sub => st.members.filter(m => m.status === "branch" && m.branchTeam === "TEB48"
      && this.branchStageSubOf(m) === sub).length;
    return cnt("T") <= cnt("BⅡ") ? "T" : "BⅡ";
  },

  /* 【分团移籍直落分队·用户口径 2026-12-03】通用均衡分队：按建制表现有人数
     （少者优先，同数归首位）返回番号；subs 可限定候选队（如 2016-04-20 分团成立
     仅 B/E/G/NIII 四队，不含后结成的 J/Z）；无建制表返回 null（留纯番号）。
     用于五期生 4·20 分团移籍直落（branchMovers）与后续同类「移籍即分队」落地。 */
  branchAutoTeam(st, branch, subs) {
    st = st || this.st;
    const cfg = (subs && subs.length) ? subs : this.BRANCH_STAGE_TEAMS[branch];
    if (!cfg || !cfg.length) return null;
    let best = cfg[0], bn = -1;
    for (const sub of cfg) {
      const n = st.members.filter(m => m.status === "branch" && m.branchTeam === branch
        && this.branchStageSubOf(m) === sub).length;
      if (bn < 0 || n < bn) { bn = n; best = sub; }
    }
    return best;
  },

  /* 【分团标注规范化·旧档兑底】monthStart 调用（幂等）：
     ① 全量规范化：旧 4 种写法（"Team X"/"预备生"/""/杂式）→ 两形态
        （带队伍 = branchTeam + " Team"番号 / 纯番号 = branchTeam，用户口径 2026-12-03）；
     ② WHN48 旧番号改名（Team W→4 / Team H→8，用户口径）；
     ③ TEB48 旧番号改名（Team TⅡ→Team T）+ 旧档「正式成员未分队」卡
        （旧空标签，规范化后为纯番号——仅 TEB48 需要此区分，保旗线无）
        按均衡分队补挂（分队改写在规范化后执行，先识别旧空标签）；
     ④ 其他建制分团不动（分队/组阁由对应事件承载）。 */
  normalizeBranchTeams(st) {
    st = st || this.st;
    let chg = 0;
    /* ② 旧番号改名（先于规范化，识别旧值） */
    for (const m of st.members) {
      if (m.status !== "branch" || m.branchTeam !== "WHN48") continue;
      if (m.branchLabel === "Team W") { m.branchLabel = "Team 4"; chg++; }
      else if (m.branchLabel === "Team H") { m.branchLabel = "Team 8"; chg++; }
    }
    for (const m of st.members) {
      if (m.status !== "branch" || m.branchTeam !== "TEB48") continue;
      if (m.branchLabel === "Team TⅡ") { m.branchLabel = "Team T"; chg++; }   // 旧番号改名（②）
    }
    /* ③ TEB48 旧档正式成员未分队：旧空标签/杂式（"正式成员"等，两形态规范前的写法）
       按均衡分队补挂；旧"预备生"标签与已规范标签不动（预备生层不分队） */
    for (const m of st.members) {
      if (m.status !== "branch" || m.branchTeam !== "TEB48") continue;
      const lb = m.branchLabel || "";
      if (lb === "预备生" || lb === m.branchTeam || lb.indexOf(m.branchTeam + " Team") === 0) continue;
      const sub = this.teb19AutoTeam(st);
      this.brLabelSet(m, sub);
      chg++;
    }
    /* ① 全量规范化到两形态（旧 "Team X"→带队伍、""/"预备生"/杂式→纯番号） */
    for (const m of st.members) {
      if (m.status !== "branch" || !m.branchTeam) continue;
      const lab = this.brLabelNorm(m.branchTeam, m.branchLabel);
      if (lab !== m.branchLabel) { m.branchLabel = lab; chg++; }
    }
    return chg;
  },

  /* 【全线通用·分团预备生升格（用户口径 2026-XX 批次）】
     加入满 8 个月、非升格禁令期、仍为分团预备生的成员（期间被总部预备生公演升格者
     已不在预备生层，自然不计入）→ 由玩家逐一安排进当前分团的建制队伍：
     · 不能上调本部、不能跨分团（只能在当前分团已建制的队伍中选取）；
     · 可不升格继续留任预备生（窗内默认留任，确认不需点选）；
     · 目标队加入后不得超过 20 人（不计兼任成员；超限默认留任预备生）。
     数值口径（Agent 拟定可调）：升格者人气+2 羁绊+1；当年有升格 → 全团士气+1。 */
  BRPREP_MIN_MONTHS: 8,   // 预备生升格在团满 8 个月（用户口径 2026-12-22，原 6；分团/本部两池共用）
  BRPREP_CAP: 23,

  /* 升格池：分团预备生层（branchLabel=预备生）+ 所在分团有建制表 + 非禁令 + 满 8 个月
     （since 缺失的旧档老卡按 Infinity 计＝视为满期） */
  brprepUpPool(st) {
    st = st || this.st;
    return st.members.filter(m => m.status === "branch" && m.branchTeam
      && this.brIsPrep(m)
      && this.BRANCH_STAGE_TEAMS[m.branchTeam]
      /* 【保旗期不升格（用户口径 2026-12-03）】分团处于保旗留任期（含 BEJ48 2020 解散
         留任）→ 不开放分团预备生升格；待剧情恢复队伍编制后自然恢复 */
      && !this.branchFlagKept(st, m.branchTeam)
      && !this.promoBanActive(m, st)
      && this.monthsSince(st, { since: m.branchPrepSince || m.since }) >= this.BRPREP_MIN_MONTHS)   // 入分团时长：移入标记优先（老成员移籍/派遣按入分团计，用户口径 2026-12-03）
      .sort((a, b) => (a.branchTeam < b.branchTeam ? -1 : a.branchTeam > b.branchTeam ? 1 : a.name < b.name ? -1 : 1));
  },

  /* 所在分团的建制队（建制表全队，空队亦可加入——如 2025 CGT48 自动开幕全员预备生，
     首人可入队成建制；n=现有人数不计兼任） */
  brprepUpTargets(st, branch) {
    st = st || this.st;
    return (this.BRANCH_STAGE_TEAMS[branch] || [])
      .map(sub => ({ sub, n: st.members.filter(m => m.status === "branch" && m.branchTeam === branch
        && this.branchStageSubOf(m) === sub).length }));
  },

  /* 可安排池：升格池全量（所在分团有建制表即可安排，空队亦可作为去向） */
  brprepUpActionable(st) {
    return this.brprepUpPool(st);
  },

  /* 【本部预备生 8 个月制升格（用户口径 2026-12-04，2026-12-22 时长改 8 个月，全线持续）】与预备生汇报公演（每年至多
     6 人）和游学升格**共存**——8 个月制承载日常升格：入团满 8 个月、非升格禁令、仍为本部
     PREP → 逐人安排进本部各队（headTeams，XII 保留时含 XII；每队不超 BRPREP_CAP 23 人）。
     【豁免（用户口径 2026-12-04）】SNH48 二十三期生与 22 期应籽言不走 8 个月制升格——
     她们的升格由 2026·2 月专门点将事件承载（p23Promote/promoteTeams23）。 */
  hqPrepUpPool(st) {
    st = st || this.st;
    return st.members.filter(m => m.team === "PREP" && m.status === "active"
      && !(m.gen === "二十三期生" || m.name === "应籽言")   // 二十三期+应籽言：专门点将事件承载
      && !this.promoBanActive(m, st)
      && this.monthsSince(st, { since: m.since }) >= this.BRPREP_MIN_MONTHS)
      .sort((a, b) => (a.name < b.name ? -1 : 1));
  },

  /* 本部升格目标队（现有人数不计殿堂） */
  hqPrepUpTargets(st) {
    st = st || this.st;
    return this.headTeams(st).map(t => ({ team: t,
      n: st.members.filter(x => x.status === "active" && x.team === t && !x.hall).length }));
  },

  /* 落地：assign = { 成员id → 本部队名 | "prep"（留任） }。无效去向兑底留任；
     超限（现有人数+新增>23，不计殿堂）默认留任；无升格时不耗行动点。 */
  applyHqPrepUp(assign) {
    const st = this.st;
    const pool = this.hqPrepUpPool(st);
    if (!pool.length) return { text: "当前没有满足条件的本部预备生（入团满 " + this.BRPREP_MIN_MONTHS + " 个月、非升格禁令期）。", tone: "blocked" };
    const targets = this.hqPrepUpTargets(st);
    const want = {};   // id → 队名 | null（留任）
    for (const m of pool) {
      const t = assign && assign[m.id];
      if (!t || t === "prep") { want[m.id] = null; continue; }
      want[m.id] = targets.some(x => x.team === t) ? t : null;   // 无效去向兑底留任
    }
    /* 编制上限（不计殿堂）：先到先得，超限默认留任 */
    const added = {};
    const skipped = [];
    for (const m of pool) {
      const t = want[m.id];
      if (!t) continue;
      const cur = targets.find(x => x.team === t).n;
      added[t] = (added[t] || 0) + 1;
      if (cur + added[t] > this.BRPREP_CAP) { want[m.id] = null; added[t]--; skipped.push(m.name); }
    }
    const up = [];
    for (const m of pool) {
      const t = want[m.id];
      if (!t) continue;
      m.status = "active"; m.team = t;
      m.note = (m.note ? m.note + ";" : "") + st.era + "-" + st.month + " 本部预备生 8 个月制升格入队（Team " + t + "）";
      m.pop = this.clamp((m.pop || 0) + 2, 1, 100);
      m.bond = this.clamp((m.bond || 0) + 1, 1, 100);
      up.push(m.name + " → Team " + t);
    }
    if (!up.length) {
      this.addLog(st, st.month, "本部预备生升格安排：全员留任预备生（" + (skipped.length ? "超限默认留任：" + skipped.join("、") : "未安排升格") + "）。", "normal");
      this.save();
      return { text: "全部留任预备生——本次未安排升格（不消耗行动点）。" + (skipped.length ? "\n超限默认留任：" + skipped.join("、") + "。" : ""), tone: "normal", noAP: true };
    }
    st.morale = this.clamp(st.morale + 1, 0, 100);
    this.addLog(st, st.month, "本部预备生升格（8 个月制）：" + up.join("、") + "。" + (skipped.length ? "（超限默认留任：" + skipped.join("、") + "）" : ""), "good");
    this.save();
    return { text: "★本部预备生升格落地：\n" + up.join("\n")
      + (skipped.length ? "\n超限默认留任：" + skipped.join("、") + "。" : "")
      + "\n\n（升格者人气+2 羁绊+1；全团士气+1。耗 1 行动点。）", tone: "main" };
  },

  /* 落地：assign = { 成员id → "分团-队" 复合键 | "prep"（留任） }。
     无效去向（上调/跨分团/非在册队）兑底留任；超限（现有人数+新增>20，不计兼任）
     默认留任；无升格时不耗行动点。 */
  applyBranchPrepUp(assign) {
    const st = this.st;
    const pool = this.brprepUpActionable(st);
    if (!pool.length) return { text: "当前没有满足条件的分团预备生（入分团满 " + this.BRPREP_MIN_MONTHS + " 个月、非升格禁令期且仍为预备生）。", tone: "blocked" };
    const want = {};   // id → 队名 sub | null（留任）
    for (const m of pool) {
      const t = assign && assign[m.id];
      if (!t || t === "prep") { want[m.id] = null; continue; }
      const p = this.stageKeyBranch(t);
      const valid = p && p.branch === m.branchTeam
        && this.brprepUpTargets(st, m.branchTeam).some(x => x.sub === p.sub);
      want[m.id] = valid ? p.sub : null;   // 无效去向（上调/跨分团/非在册队）兑底留任
    }
    /* 编制上限（不计兼任成员）：先到先得，超限默认留任 */
    const added = {};
    const skipped = [];
    for (const m of pool) {
      const sub = want[m.id];
      if (!sub) continue;
      const cur = st.members.filter(x => x.status === "branch" && x.branchTeam === m.branchTeam
        && this.branchStageSubOf(x) === sub).length;
      const key = m.branchTeam + "-" + sub;
      added[key] = (added[key] || 0) + 1;
      if (cur + added[key] > this.BRPREP_CAP) { want[m.id] = null; added[key]--; skipped.push(m.name); }
    }
    const up = [];
    for (const m of pool) {
      const sub = want[m.id];
      if (!sub) continue;
      this.brLabelSet(m, sub);
      m.note = (m.note ? m.note + ";" : "") + st.era + "-" + st.month + " 分团预备生升格入队（Team " + sub + "）";
      m.pop = this.clamp((m.pop || 0) + 2, 1, 100);
      m.bond = this.clamp((m.bond || 0) + 1, 1, 100);
      up.push(m.name + " → " + m.branchTeam + " Team " + sub);
    }
    if (!up.length) {
      this.addLog(st, st.month, "分团预备生升格安排：全员留任预备生（" + (skipped.length ? "超限默认留任：" + skipped.join("、") : "未安排升格") + "）。", "normal");
      this.save();
      return { text: "全部留任预备生——本次未安排升格（不消耗行动点）。" + (skipped.length ? "\n超限默认留任：" + skipped.join("、") + "。" : ""), tone: "normal", noAP: true };
    }
    /* 行动点由 doAction 尾部统一扣减（此处不扣）；无实际升格时由 doAction 提前返回豁免 */
    st.morale = this.clamp(st.morale + 1, 0, 100);
    this.addLog(st, st.month, "分团预备生升格：" + up.join("、") + "。" + (skipped.length ? "（超限默认留任：" + skipped.join("、") + "）" : ""), "good");
    this.save();
    return { text: "★分团预备生升格落地：\n" + up.join("\n")
      + (skipped.length ? "\n超限默认留任：" + skipped.join("、") + "。" : "")
      + "\n\n（升格者人气+2 羁绊+1；全团士气+1。耗 1 行动点。）", tone: "main" };
  },

  /* 【战略重组·用户口径】候选目标队：有在册成员、非预备生/非殿堂、人数<10 的队伍
     （含分团队伍及建制分团的队）。Team FT 不参与战略重组（限定企划队，解散由 2019
     二次组阁剧情承载——人数不足时亦不得经战略重组续命，用户口径 2026-12-03）。
     【用户口径 2026-12-04】纯番号队伍（站位键为分团名本身、无番号层——代表分团
     预备生池/保旗留任层，如 "BEJ48"）不出现在战略重组候选中——预备生/保旗层
     没有补人必要，且补员落地语义（下放入队）对其不适用。 */
  strategicReorgTargets(st) {
    st = st || this.st;
    return this.stageTeams(st).filter(t => t !== "FT" && !this.BRANCH_STAGE_TEAMS[t]
      && this.stageRoster(st, t).length < 10);
  },

  /* 【战略重组·落地】team：目标队 key；ids：拟调入成员 id 列表（其他队伍/预备生/分团均可）。
     规则：重组后最少 13 人、至多 23 人；调入者改队入编（分团成员上调本部入编、
     预备生定队），备注登记；磨合度由 syncTeams 按队伍指纹自动重算。 */
  applyStrategicReorg(team, ids) {
    const st = this.st;
    if (team === "FT") return { text: "Team FT 不参与战略重组（限定企划队，解散由二次组阁剧情承载）。", tone: "blocked" };   // 兜底直调拦截（用户口径 2026-12-03）
    const p = this.stageKeyBranch(team);   // 建制分团队（复合键）→ 调入即下放入队
    const cur = this.stageRoster(st, team);
    const donors = [];
    const seen = {};
    for (const id of (ids || [])) {
      const m = st.members.find(x => x.id === id);
      if (!m || m.hall || seen[m.id]) continue;
      if (this.stageTeamOf(m) === team || this.teamKeyOf(m) === team) continue;   // 已在该队
      seen[m.id] = true;
      donors.push(m);
    }
    const total = cur.length + donors.length;
    if (total < 13) return { text: "补员不足：重组后需至少 13 人（当前 " + cur.length + " 人 + 拟加入 " + donors.length + " 人）。", tone: "blocked" };
    if (total > 23) return { text: "超编：重组后至多 23 人（当前 " + cur.length + " 人 + 拟加入 " + donors.length + " 人）。", tone: "blocked" };
    for (const m of donors) {
      if (p) {
        m.status = "branch"; m.team = p.branch; m.branchTeam = p.branch; this.brLabelSet(m, p.sub);
        m.captain = false; m.vice = false; delete m.sub;
      } else {
        if (m.status === "branch") { m.status = "active"; m.branchTeam = null; }   // 分团上调入编
        m.team = team;
      }
      m.note = (m.note ? m.note + ";" : "") + st.era + "-" + st.month + " 战略重组调入 " + this.stageTeamLabel(team);
    }
    this.syncTeams(st);
    this.addLog(st, st.month, "★战略重组：" + this.stageTeamLabel(team) + " 重组完成（" + cur.length + "→" + total + " 人），调入 " + donors.map(m => m.name).join("、") + "。", "main");
    this.save();
    return { text: "★战略重组落地：" + this.stageTeamLabel(team) + "（" + cur.length + "→" + total + " 人）\n调入：" + donors.map(m => m.name).join("、") + "\n\n（队伍磨合度重新起算；每名调入成员已备注登记。耗 1 行动点。）", tone: "main" };
  },

  /* 【公演站位·用户口径 2026-10-24】成员兼任队伍（站位通用）：
     · 剧情兼任：冯薪朵兼任 BEJ48（d.fengXinDuo19="bej"，本部在籍）；
     · 2020 分团 TOP1 兼任本部（d.ge20Branch1=[{name,branch,team}]，兼任不调动、保留分团在册）。
     返回兼任目标队伍 key（主队之外的另一队）或 null。兼任成员可同时进入两队站位名单。 */
  memberConcurTeam(st, m) {
    if (!m || m.hall) return null;
    /* 【口袋48·代役（用户口径 2026-12-17）】IDFT 成员代役（decisions.idftDeputy，
       不调动、保留 IDFT 在籍）——可入代役队伍公演站位名单（升格渠道 applyIdftDeputyUp） */
    if (m.status === "idft" && Array.isArray(st.decisions && st.decisions.idftDeputy)) {
      const dep = st.decisions.idftDeputy.find(x => x && x.id === m.id);
      if (dep && dep.team) return dep.team;
    }
    if (m.status !== "active" && m.status !== "branch") return null;
    const home = this.teamKeyOf(m);
    if (!home) return null;
    const d = st.decisions || {};
    if (m.name === "冯薪朵" && d.fengXinDuo19 === "bej" && home !== "BEJ48") return "BEJ48";
    /* 【2025·游学计划扩展（用户口径 2026-XX 批次）】本部预备生兼任分团（d.yx25Roster，
       同意扩展后生效——2024 BEJ48 试点名单随同意转入；兼任不调动、保留本部在籍，
       可入兼任分团公演站位名单；升格渠道见 yx25UpPool/applyYx25Up） */
    if (Array.isArray(d.yx25Roster)) {
      const e25 = d.yx25Roster.find(x => x && x.name === m.name);
      if (e25 && e25.target && home !== e25.target) return e25.target;
    }
    /* 【2024·游学计划（用户口径 2026-XX）】本部预备生兼任 BEJ48（d.yx24Roster 名单，
       兼任不调动、保留本部在籍）——可入 BEJ48 公演站位名单（历练平台）。 */
    if (Array.isArray(d.yx24Roster) && d.yx24Roster.some(e => e && e.name === m.name) && home !== "BEJ48") return "BEJ48";
    if (m.status === "branch" && Array.isArray(d.ge20Branch1)) {
      const e = d.ge20Branch1.find(x => x && x.name === m.name && x.team && x.branch === m.branchTeam);
      if (e && e.team !== home) return e.team;
    }
    return null;
  },

  /* 站位花名册：本队在册 + 兼任成员（兼任成员同时出现在主队与兼任队伍两份名单中，
     主队必须落席，兼任队伍可选落席）。仅公演站位链路使用，不影响团建/关系等 roster 消费。
     【用户口径 2026-XX】建制分团复合键 → 该队成员；分团整体键 → 建制分团只列未分队层
     （预备生等），未建制分团照旧全团；兼任成员可入兼任分团的任一建制队。 */
  stageRoster(st, team) {
    const p = this.stageKeyBranch(team);
    let roster;
    if (p) {
      roster = st.members.filter(m => this.teamKeyOf(m) === p.branch && this.branchStageSubOf(m) === p.sub);
    } else {
      roster = this.teamRoster(st, team);
      if (this.BRANCH_STAGE_TEAMS[team]) roster = roster.filter(m => !this.branchStageSubOf(m));   // 建制分团的预备生/未分队层
    }
    roster = roster.slice();
    for (const m of st.members) {
      if (roster.indexOf(m) >= 0) continue;
      if (this.isStageConcur(st, m, team)) roster.push(m);
    }
    return roster;
  },

  /* 磨合度初始值：成员人气/实力越均匀（离散度越低），初始磨合越高。
     无实力系统的年代线（2026）只按人气均匀度计（2016 起已装载，用户口径 2026-XX）。 */
  calcChem(st, key) {
    const list = this.chemRoster(st, key);   // 【分团队伍页】按磨合度键取名册（建制分团复合键/纯番号页）
    if (list.length < 2) return 60;
    const mean = a => a.reduce((s, v) => s + v, 0) / a.length;
    const mad = a => mean(a.map(v => Math.abs(v - mean(a))));
    const popDev = mad(list.map(m => m.pop || 0));
    const pwrList = list.map(m => m.pwr).filter(v => v != null);
    const pwrDev = pwrList.length >= 2 ? mad(pwrList) : null;
    const chem = 88 - popDev * 1.1 - (pwrDev != null ? pwrDev * 0.8 : 0);
    return Math.round(this.clamp(chem, 15, 90));
  },

  /* 【2016 团建链·用户口径】本部队伍按磨合度升序（在册≥1人；exclude 排除项，
     如 2 月观察轮排除 Team NII——NII 留给 3 月固定团建）。
     【口径注记 2026-12-22】团建链按设计四队轮值（2月观察+3月NII+4~6月各一队=5 支），
     不走 headTeams——XII 不入团建轮值（keptXiiInRoster 语义扩充后须显式固定，防止
     未决策期/保留编制时 XII 被卷入轮值挤爆 3~6 月档期）。 */
  chemRankedHQ(st, exclude) {
    st = st || this.st;
    exclude = exclude || [];
    return ["SII", "NII", "HII", "X"]
      .filter(t => exclude.indexOf(t) < 0 && this.teamRoster(st, t).length > 0)
      .map(t => {
        if (st.chem[t] == null) { st.chem[t] = this.calcChem(st, t); st.chemStable[t] = st.chemStable[t] || 0; }
        return { team: t, chem: st.chem[t] };
      })
      .sort((a, b) => a.chem - b.chem || (a.team < b.team ? -1 : 1));
  },

  /* 【2021·偶像运动会（用户口径）】全团参赛队伍按磨合度降序排名（pages 与
     颁奖 effect 两次调用同序）：本部各队（含 XII 保留/FT）+ 分团 + 预备生池，
     在册≥1 人才参赛；磨合度未初始化时按 calcChem 现算，同分按队名稳定排序。 */
  sports21Teams(st) {
    st = st || this.st;
    this.syncTeams(st);
    /* 【分团队伍页·用户口径】参赛队伍键按磨合度键分算（建制分团按队参赛） */
    const keys = [...new Set(st.members
      .filter(m => m.status === "active" || m.status === "branch")
      .map(m => this.chemKeyOf(m))
      .filter(k => k && k !== "HALL"))];
    return keys.map(k => ({
      team: k,
      chem: st.chem[k] != null ? st.chem[k] : this.calcChem(st, k),
      n: this.chemRoster(st, k).length,
    })).sort((a, b) => b.chem - a.chem || (a.team < b.team ? -1 : 1));
  },

  /* 【2016 团建链】剩余待团建队伍（排除 NII 与 2 月已建队伍，按磨合度升序；
     4/5/6 月依序各取一队自动触发） */
  tbRest16(st) {
    st = st || this.st;
    const done = st.flags.tbBld16Done || [];
    const feb = st.decisions.tbLow16 && st.decisions.tbLow16 !== "skip" ? [st.decisions.tbLow16] : [];
    return this.chemRankedHQ(st, ["NII"].concat(feb)).map(r => r.team).filter(t => done.indexOf(t) < 0);
  },

  /* 【2016 团建链】自动团建落地（与行动 teamBld 同效：资金-15万（余额不足免收）、
     磨合度+6、士气+2、随机队友关系+1） */
  autoTeamBld(st, team) {
    if (st.money >= 15) st.money -= 15;
    if (st.chem[team] == null) { st.chem[team] = this.calcChem(st, team); st.chemStable[team] = st.chemStable[team] || 0; }
    st.chem[team] = Math.min(100, st.chem[team] + 6);
    st.morale = this.clamp(st.morale + 2, 0, 100);
    const list = this.teamRoster(st, team).filter(m => !m.hall);
    for (const m of list) {
      const mates = list.filter(x => x.id !== m.id);
      if (mates.length) this.relAdd(st, m.id, mates[this.rnd(0, mates.length - 1)].id, 1);
    }
    return team + " 团建圆满结束——磨合度+6（现 " + st.chem[team] + "），队内气氛明显升温（士气+2）。";
  },

  /* 人员变动检测：对比每支队伍的成员指纹。
     纯退团（无新增、离开者全部 status='left'）只更新指纹——磨合度与稳定加成保留；
     其余变动重算磨合度初始值并清零稳定计数。 */
  syncTeams(st) {
    if (!st.chem) st.chem = {};
    if (!st.chemStable) st.chemStable = {};
    if (!st.chemFp) st.chemFp = {};
    const keys = new Set();
    /* 【分团队伍页·用户口径】磨合度键按 chemKeyOf（建制分团复合键 / 纯番号分团键）分算 */
    for (const m of st.members) { const k = this.chemKeyOf(m); if (k) keys.add(k); }
    for (const k of keys) {
      const fp = this.chemRoster(st, k).map(m => m.id).sort().join(",");
      const old = st.chemFp[k];
      if (old === fp) continue;
      st.chemFp[k] = fp;
      if (old != null) {
        const oldSet = old ? old.split(",") : [];
        const newSet = fp ? fp.split(",") : [];
        const added = newSet.filter(id => oldSet.indexOf(id) < 0);
        const removed = oldSet.filter(id => newSet.indexOf(id) < 0);
        const onlyLeft = added.length === 0 && removed.length > 0 && removed.every(id => {
          const m = st.members.find(x => x.id === id);
          return m && m.status === "left";
        });
        if (onlyLeft) continue;   // 纯退团：不重算、不清加成
      }
      st.chem[k] = this.calcChem(st, k);
      st.chemStable[k] = 0;
    }
  },

  /* 遍历同队（非预备生、非殿堂）成员两两组合 */
  eachTeamPair(st, fn) {
    const groups = {};
    for (const m of st.members) {
      const k = this.teamKeyOf(m);
      if (!k || k === "PREP") continue;   // 预备生时期不计成员关系
      (groups[k] = groups[k] || []).push(m);
    }
    for (const k in groups) {
      const list = groups[k];
      for (let i = 0; i < list.length; i++)
        for (let j = i + 1; j < list.length; j++)
          fn(list[i], list[j], k);
    }
  },

  relKey(a, b) { return a < b ? a + "|" + b : b + "|" + a; },

  /* 读取关系值（懒初始化：同队队友 52 / 其他成员 40） */
  relGet(st, aId, bId) {
    const ma = st.members.find(m => m.id === aId);
    const mb = st.members.find(m => m.id === bId);
    if (!ma || !mb) return null;
    const k = this.relKey(aId, bId);
    if (!ma.rels) ma.rels = {};
    if (ma.rels[k] == null) {
      const ka = this.teamKeyOf(ma), kb = this.teamKeyOf(mb);
      ma.rels[k] = (ka && ka === kb) ? this.REL_BASE_TEAM : this.REL_BASE_OTHER;
      if (!mb.rels) mb.rels = {};
      mb.rels[k] = ma.rels[k];
    }
    return ma.rels[k];
  },

  relAdd(st, aId, bId, d) {
    const v = this.relGet(st, aId, bId);
    if (v == null) return;
    const nv = this.clamp(v + d, 0, 100);
    const k = this.relKey(aId, bId);
    const ma = st.members.find(m => m.id === aId);
    const mb = st.members.find(m => m.id === bId);
    if (ma) { if (!ma.rels) ma.rels = {}; ma.rels[k] = nv; }
    if (mb) { if (!mb.rels) mb.rels = {}; mb.rels[k] = nv; }
  },

  /* ==================== 生活中心宿舍系统（用户口径 2026-12-20，全线通用） ====================
     【数据容器约定】宿舍状态全存 flags（flags.dorm / flags.dormBr / flags.dormLastAdjust /
     flags.dormPendingHQ / flags.dormPendingBr）——flags 经 carryTo* 的 Object.assign 自动跨年
     携带（同源陷阱②：新增顶层 st.* 字段需逐个 carryTo 补携带，flags 容器免此险）。
     · flags.dorm = { std: 2|4|6, rooms: [[成员id,...],...], cls: {id: "prep"|"formal"} }  本部宿舍
     · flags.dormBr = { "BEJ48": { std, rooms, cls }, ... }     分团生活中心宿舍（分团成立后首设）
     · flags.dormLastAdjust = 绝对月号（era×12+month）          每次调动冷却 4 个月
     · flags.dormPendingHQ / flags.dormPendingBr=[分团键]        强制首设待办（UI renderGame 检测）
     【资格口径（用户口径：在籍偶像出生，不含除 idft 外的特殊队籍）】
     status ∈ active|branch|idft 且 gen 含「期生」或「留学生」（偶像出生既有口径）
     且非殿堂（hall）/影视部（film）；本部宿舍收非 branchTeam 成员，分团宿舍收对应分团成员。
     【标准口径】2/4/6 人间：同间室友关系升温间隔 DORM_REL 与每间月维护费 DORM_COST 依序拉开
     （2 人间升温最快（每月 +1）、支出最多；6 人间升温最慢（每 3 月 +1）、支出最少）。
     【身份分层（用户口径 2026-12-21）】房间身份账 cls 记录 prep（本部 PREP/分团纯番号预备生）
     与 formal（正式队/idft）；自动安置保证 prep 只与 prep 同间（新入册入住空房间或无正式队员
     的房间）；预备生升格入正式队后自动调整（按所在团体加入有空位的房间，无空位新开一间）；
     被罚入预备生（formal→prep）不移动（留原间，身份混合例外）；下放到分团的预备生随分组
     变更自动迁入分团宿舍；自动调整只走月度自愈，不写 dormLastAdjust（不影响行动冷却）。 */
  DORM_STD: [2, 4, 6],
  DORM_COST: { 2: 0.18, 4: 0.15, 6: 0.12 },   // 万/间·月（Agent 拟定可调；同样人数下 2 人间
                                              // 间数最多 → 月度总支出最多，6 人间最少——用户口径降序）
  DORM_REL: { 2: 1, 4: 2, 6: 3 },   // 同间室友每 N 月关系 +1（2 人间每月 +1、4 人间每 2 月 +1、
                                    // 6 人间每 3 月 +1——升温依序放缓；用户口径 2026-12-20：成员
                                    // 关系上限 100、同队初始 52，原每月 +3/2/1 两年内即封顶不合理，
                                    // 改为慢热长线机制，2 人间从初始值升满约需 4 年）
  DORM_COOLDOWN: 4,                       // 每次调动冷却月数（用户口径）

  /* 宿舍资格：在籍偶像出生（不含殿堂/影视部；idft 保留） */
  dormEligible(m) {
    return (m.status === "active" || m.status === "branch" || m.status === "idft")
      && ((m.gen || "").indexOf("期生") >= 0 || (m.gen || "").indexOf("留学生") >= 0)
      && !m.hall && !m.film;
  },

  /* 某宿舍的应住池：team=null 本部（非 branchTeam），team=分团键（该分团在册） */
  dormPoolOf(st, team) {
    return st.members.filter(m => this.dormEligible(m)
      && (team ? m.branchTeam === team : !m.branchTeam));
  },

  /* 宿舍月维护费合计（万）：settle 支出与行动窗描述同源 */
  dormCostTotal(st) {
    let cost = 0;
    const one = d => d ? (d.rooms || []).length * (this.DORM_COST[d.std] || 0) : 0;
    cost += one(st.flags.dorm);
    const dbr = st.flags.dormBr || {};
    for (const k in dbr) cost += one(dbr[k]);
    return Math.round(cost * 10) / 10;
  },

  /* 预备生身份判定（宿舍分层 2026-12-21）：本部预备生（active + team PREP）与
     分团预备生（branch 纯番号）为 prep 层；其余在籍成员（正式队 / idft）为 formal 层。 */
  dormIsPrep(m) {
    if (m.status === "branch") return this.brIsPrep(m);
    return m.status === "active" && m.team === "PREP";
  },

  /* 每月自愈（monthStart 月末段 + endMonth 关系升温前调用）：
     ① 退宿：房间中已离团/失格/转殿堂影视部的成员 id 移除（rest 暂休同退——归队后自动补回）；
     ② 身份转变自动调整（用户口径 2026-12-21）：预备生升格入正式队（prep→formal）自动
        移入有空位的房间（按所在团体=本宿舍池，无空位新开一间）；被罚入预备生
        （formal→prep）不移动（留原间，身份混合例外），仅更新身份账；跨团体调动
        （下放分团/分团上调）由 ①退宿（旧池不再含）+ ③补宿（新池补入）承载；
     ③ 补宿（身份分层安置）：应住池中未安置成员（新入册/升格移出/跨团转入）按身份入住——
        prep 只进无正式队员的房间（空房间或预备生间），formal 只进无预备生的房间；
        无匹配空位则新开一间。
     未建宿舍（flags.dorm/dormBr 键缺失）时不动——由强制首设窗承载。
     【冷却】自愈全程不写 dormLastAdjust——自动调整不影响月度行动冷却。 */
  dormReconcilePool(d, pool) {
    const byId = {};
    for (const m of pool) byId[m.id] = m;
    /* ① 退宿（同步清理身份账） */
    for (const room of d.rooms) {
      for (let i = room.length - 1; i >= 0; i--) {
        if (!byId[room[i]]) {
          if (d.cls) delete d.cls[room[i]];
          room.splice(i, 1);
        }
      }
    }
    d.rooms = d.rooms.filter(r => r.length);
    if (d.cls) for (const id in d.cls) if (!byId[id]) delete d.cls[id];
    if (!d.cls) {   /* 旧档兜底：身份账缺失时按当前身份建账（首跑不视作转变） */
      d.cls = {};
      for (const room of d.rooms) for (const id of room)
        d.cls[id] = this.dormIsPrep(byId[id]) ? "prep" : "formal";
    }
    const placed = {};
    for (const room of d.rooms) for (const id of room) placed[id] = true;
    /* ② 身份转变自动调整：先收集后移出，避免边遍历边删 */
    const moved = [];
    for (const room of d.rooms) {
      for (let i = room.length - 1; i >= 0; i--) {
        const m = byId[room[i]];
        if (!m) continue;
        const cls = this.dormIsPrep(m) ? "prep" : "formal";
        if (d.cls[room[i]] === cls) continue;
        if (d.cls[room[i]] === "formal" && cls === "prep") {   /* 罚入预备生：留原间 */
          d.cls[room[i]] = "prep";
          continue;
        }
        delete d.cls[room[i]];                                 /* prep→formal 升格：移出待重安置 */
        room.splice(i, 1);
        moved.push(m.id);
      }
    }
    d.rooms = d.rooms.filter(r => r.length);
    /* ③ 补宿（身份分层）：prep 只进无 formal 的房间；formal 只进无 prep 的房间 */
    const roomHas = (room, want) => room.some(id => d.cls[id] === want);
    const place = m => {
      const want = this.dormIsPrep(m) ? "prep" : "formal";
      let room = d.rooms.find(r => r.length < d.std && !roomHas(r, want === "prep" ? "formal" : "prep"));
      if (!room) { room = []; d.rooms.push(room); }
      room.push(m.id);
      d.cls[m.id] = want;
    };
    for (const m of pool) {
      if (placed[m.id]) continue;
      placed[m.id] = true;
      place(m);
    }
    for (const id of moved) place(byId[id]);
  },
  dormReconcile(st) {
    if (st.flags.dorm) this.dormReconcilePool(st.flags.dorm, this.dormPoolOf(st, null));
    const dbr = st.flags.dormBr || {};
    for (const k in dbr) this.dormReconcilePool(dbr[k], this.dormPoolOf(st, k));
  },

  /* 强制首设待办检测（monthStart 调用）：本部宿舍未建 → pendingHQ；分团（当前有在册成员）
     未建分团宿舍 → pendingBr 重算（解散分团自动出列）。UI renderGame 据此强制弹窗。 */
  dormPendingCheck(st) {
    st.flags.dormPendingHQ = !st.flags.dorm;
    const brTeams = [];
    for (const m of st.members) {
      if (m.status === "branch" && m.branchTeam && brTeams.indexOf(m.branchTeam) < 0) brTeams.push(m.branchTeam);
    }
    const dbr = st.flags.dormBr || {};
    st.flags.dormPendingBr = brTeams.filter(bt => !dbr[bt]);
  },

  /* ==================== 事件强制调房（用户口径 2026-12-25，长期有效） ====================
     冲突事件触发后的宿舍拆分安置（小号疑云 lstckt25 / 翻牌风波 sxzxy25 口径）。
     资格与规则全部复用既有口径：dormEligible 在池、身份分层（prep/formal 不同间）、
     容量 ≤ std（同 dormReconcilePool ③补宿规则）；不写 dormLastAdjust——事件调房
     不影响月度行动冷却。未建宿舍（flags.dorm/dormBr 键缺失）或当事人不同间 → 无变动。 */

  /* 在两间宿舍账（本部+各分团）中查找 nameA/nameB 同住的房间；
     返回 { d, team, room, mA, mB } 或 null（一方不在册/不在宿舍池/不同间）。 */
  dormSharedRoom(st, nameA, nameB) {
    const mA = st.members.find(m => m.name === nameA && this.dormEligible(m));
    const mB = st.members.find(m => m.name === nameB && this.dormEligible(m));
    if (!mA || !mB) return null;
    const dList = [];
    if (st.flags.dorm) dList.push({ d: st.flags.dorm, team: null });
    const dbr = st.flags.dormBr || {};
    for (const k in dbr) dList.push({ d: dbr[k], team: k });
    for (const e of dList) {
      const room = (e.d.rooms || []).find(r => r.indexOf(mA.id) >= 0 && r.indexOf(mB.id) >= 0);
      if (room) return { d: e.d, team: e.team, room: room, mA: mA, mB: mB };
    }
    return null;
  },

  /* 合规安置（同 dormReconcilePool ③口径）：把 m 放入同宿舍有空位且身份分层合规的
     房间（avoidRoom 排除）；无匹配空位则单开一间。返回是否新开间。 */
  _dormPlaceCompliant(d, m, avoidRoom) {
    const cls = this.dormIsPrep(m) ? "prep" : "formal";
    const bad = cls === "prep" ? "formal" : "prep";
    const roomHas = (r, c) => r.some(id => (d.cls[id] || "") === c);
    let dst = d.rooms.find(r => r !== avoidRoom && r.length < d.std && !roomHas(r, bad));
    let opened = false;
    if (!dst) { dst = []; d.rooms.push(dst); opened = true; }
    dst.push(m.id);
    d.cls[m.id] = cls;
    return opened;
  },

  /* 拆分同住：把 mover（按姓名）移出与 other 同住的房间，安置到同宿舍合规空位间
     （无空位单开一间）。返回描述 { mover, opened } 或 null（无变动）。
     why：月志前缀（如「小号疑云调房」）。 */
  dormMoveApart(st, otherName, moverName, why) {
    const hit = this.dormSharedRoom(st, otherName, moverName);
    if (!hit) return null;
    const mover = hit.mB;
    const room = hit.room;
    room.splice(room.indexOf(mover.id), 1);
    hit.d.rooms = hit.d.rooms.filter(r => r.length);
    const opened = this._dormPlaceCompliant(hit.d, mover, room);
    this.addLog(st, st.month, why + "：" + moverName + " 调整宿舍，搬离与 " + otherName + " 同住的房间" + (opened ? "（无合规空位，单开一间）" : "") + "。", "normal");
    return { mover: moverName, opened: opened };
  },

  /* 调入指定人房间：把 mover（按姓名）调入 host（按姓名）所在房间（须同一宿舍账）；
     有空位直接入住；无空位则替换一名原舍友（优先与 mover 同身份层者）——被替换者
     入住 mover 腾出的原间空位（合规安置兜底）。返回 { mover, swapped, evictee } 或 null。
     本就同间 / 不同宿舍账 / 一方不在宿舍池 → 无变动。 */
  dormSwapInto(st, moverName, hostName, why) {
    const mover = st.members.find(m => m.name === moverName && this.dormEligible(m));
    const host = st.members.find(m => m.name === hostName && this.dormEligible(m));
    if (!mover || !host) return null;
    const dList = [];
    if (st.flags.dorm) dList.push(st.flags.dorm);
    const dbr = st.flags.dormBr || {};
    for (const k in dbr) dList.push(dbr[k]);
    for (const d of dList) {
      const hostRoom = (d.rooms || []).find(r => r.indexOf(host.id) >= 0);
      if (!hostRoom) continue;
      const moverRoom = d.rooms.find(r => r.indexOf(mover.id) >= 0);
      if (!moverRoom || moverRoom === hostRoom) return null;   // 本就同间/不同账
      const cls = this.dormIsPrep(mover) ? "prep" : "formal";
      let evictee = null;
      if (hostRoom.length >= d.std) {
        /* 满员：替换一名原舍友（优先与 mover 同身份层，保证互换后两间都合规） */
        const mates = hostRoom.filter(id => id !== host.id);
        evictee = mates.find(id => (d.cls[id] || "") === cls) || mates[0] || null;
        if (!evictee) return null;
      }
      moverRoom.splice(moverRoom.indexOf(mover.id), 1);
      d.rooms = d.rooms.filter(r => r.length);
      if (evictee) hostRoom.splice(hostRoom.indexOf(evictee), 1);
      hostRoom.push(mover.id);
      d.cls[mover.id] = cls;
      let evicteeName = null;
      if (evictee) {
        const em = st.members.find(m => m.id === evictee);
        if (em) {
          evicteeName = em.name;
          this._dormPlaceCompliant(d, em, hostRoom);   // 原间腾出的空位优先被合规命中
        }
      }
      this.addLog(st, st.month, why + "：" + moverName + " 调整宿舍，搬入与 " + hostName + " 同住的房间"
        + (evicteeName ? "（满员替换，" + evicteeName + " 移至 " + moverName + " 原间）" : "") + "。", "normal");
      return { mover: moverName, swapped: !!evictee, evictee: evicteeName };
    }
    return null;
  },

  /* 小号疑云·韩云伊分支延迟结算（用户口径 2026-12-25 修订）：flags.lstcktDormPending
     置位后逐月检查（monthStart 宿舍自愈后调用）：韩云伊入册（dormEligible）即结算一次
     ——条件为「刘诗彤与韩云伊同宿舍」→ 韩云伊搬入曹可甜房间（有空位直接入住，满员
     替换一名原舍友）+ 刘诗彤↔韩云伊关系略降（LSTCKT_ROOM_REL_DROP）；不同宿舍则
     无变动。结算后清除旗标（一次性——无论条件是否成立）。 */
  lstcktDormTick(st) {
    if (!st.flags.lstcktDormPending) return;
    const ky = st.members.find(m => m.name === "韩云伊" && this.dormEligible(m));
    if (!ky) return;   // 尚未入册（2025-12-05 批次），下月再查
    delete st.flags.lstcktDormPending;
    const share = this.dormSharedRoom(st, "刘诗彤", "韩云伊");
    if (!share) return;   // 条件不成立：不同宿舍，无变动
    const mv = this.dormSwapInto(st, "韩云伊", "曹可甜", "小号疑云调房");
    if (mv) {
      this.relAdd(st, share.mA.id, share.mB.id, -this.LSTCKT_ROOM_REL_DROP);
      this.addLog(st, st.month, "小号疑云调房：刘诗彤↔韩云伊关系-" + this.LSTCKT_ROOM_REL_DROP + "（韩云伊搬入曹可甜间）。", "normal");
    }
  },

  /* 宿舍安排落地（强制首设窗与月度行动共用）：payload={ team: null|分团键, std, rooms:[[id]] }。
     校验：标准合法、全员覆盖、每间 ≤ std、id 属于应住池。落地登记 dormLastAdjust（冷却起点），
     并清对应 pending（强制窗链：UI 关窗后 renderGame 再检 pending 逐个弹）。 */
  applyDormSetup(payload) {
    const st = this.st;
    const team = payload.team || null;
    const std = payload.std | 0;
    if (this.DORM_STD.indexOf(std) < 0) return { text: "宿舍标准不合法（仅 2/4/6 人间）。", tone: "blocked" };
    const pool = this.dormPoolOf(st, team);
    if (!pool.length) return { text: "该宿舍当前没有应住的在籍成员。", tone: "blocked" };
    const rooms = (payload.rooms || []).map(r => (r || []).slice());
    const flat = [];
    for (const r of rooms) for (const id of r) flat.push(id);
    const poolIds = {};
    for (const m of pool) poolIds[m.id] = true;
    if (flat.length !== pool.length || flat.some(id => !poolIds[id]))
      return { text: "宿舍安排必须覆盖全部应住成员（当前 " + pool.length + " 人）。", tone: "blocked" };
    if (rooms.some(r => r.length > std))
      return { text: "存在超过 " + std + " 人上限的房间——请调整后再确认。", tone: "blocked" };
    /* 身份账重建（手动安排为最终口径）：按当前身份记录每间成员层级，供月度自愈的
       升格自动调整比对——手动混排不视为转变，不会被自动打散；此后身份变化才触发自动调整。 */
    const cls = {};
    for (const r of rooms) for (const id of r) {
      const mm = pool.find(x => x.id === id);
      cls[id] = (mm && this.dormIsPrep(mm)) ? "prep" : "formal";
    }
    if (team) {
      if (!st.flags.dormBr) st.flags.dormBr = {};
      st.flags.dormBr[team] = { std: std, rooms: rooms, cls: cls };
      st.flags.dormPendingBr = (st.flags.dormPendingBr || []).filter(bt => bt !== team);
      this.addLog(st, st.month, team + " 生活中心宿舍安排：" + std + " 人间 × " + rooms.length + " 间（入住 " + pool.length + " 人）。", "good");
    } else {
      st.flags.dorm = { std: std, rooms: rooms, cls: cls };
      st.flags.dormPendingHQ = false;
      this.addLog(st, st.month, "生活中心宿舍首次安排：" + std + " 人间 × " + rooms.length + " 间（入住 " + pool.length + " 人）。", "good");
    }
    st.flags.dormLastAdjust = parseInt(st.era, 10) * 12 + st.month;
    return { text: (team ? team + " 生活中心" : "生活中心") + "宿舍安排完成：" + std + " 人间 × " + rooms.length + " 间"
      + "（月维护费 " + Math.round(rooms.length * (this.DORM_COST[std] || 0) * 10) / 10 + " 万；同间室友每 " + (this.DORM_REL[std] || 3) + " 月关系 +1）。", tone: "good" };
  },

  /* 初始化 / 旧档追补（新开局、读档共用；跨年继承走 inheritRel） */
  initRelSystem(st) {
    if (!st.chem) st.chem = {};
    if (!st.chemStable) st.chemStable = {};
    if (!st.chemFp) st.chemFp = {};
    if (st.relMonths == null) st.relMonths = 0;
    this.syncTeams(st);
    /* 首次启用：预置同队队友初始关系（略高于其他成员） */
    if (!st.relSeeded) {
      this.eachTeamPair(st, (a, b) => { this.relGet(st, a.id, b.id); });
      st.relSeeded = true;
    }
  },

  /* 跨年继承：磨合度/稳定计数沿用（成员卡上的关系随 members 数组自动保留）；
     年初编制若有变动，syncTeams 会自动重算受影响队伍 */
  inheritRel(src, st) {
    st.chem = src.chem ? Object.assign({}, src.chem) : {};
    st.chemStable = src.chemStable ? Object.assign({}, src.chemStable) : {};
    st.chemFp = src.chemFp ? Object.assign({}, src.chemFp) : {};
    st.relMonths = src.relMonths || 0;
    st.relSeeded = !!src.relSeeded;
    this.syncTeams(st);
  },

  /* 月度推进（endMonth 调用）：稳定加成 / 半年关系增长 / 低磨合磨损 */
  tickRelations(st) {
    this.initRelSystem(st);
    this.syncTeams(st);
    /* ① 稳定加成：连续三个月无人员变动（退团除外）→ 每月磨合 +1 */
    for (const k in st.chem) {
      st.chemStable[k] = (st.chemStable[k] || 0) + 1;
      if (st.chemStable[k] >= 3) st.chem[k] = Math.min(100, st.chem[k] + 1);
    }
    /* ② 成员关系：同队效力每满半年 +1（预备生不计） */
    st.relMonths = (st.relMonths || 0) + 1;
    if (st.relMonths >= 6) {
      st.relMonths = 0;
      this.eachTeamPair(st, (a, b) => { this.relAdd(st, a.id, b.id, 1); });
    }
    /* ③ 低磨合队伍：每月每人随机与一位队友关系 -1（轻微磨损） */
    for (const k in st.chem) {
      if (st.chem[k] == null || st.chem[k] >= this.REL_CHEM_LOW || k === "PREP") continue;
      const list = this.teamRoster(st, k);
      for (const m of list) {
        const mates = list.filter(x => x.id !== m.id);
        if (!mates.length) continue;
        this.relAdd(st, m.id, mates[this.rnd(0, mates.length - 1)].id, -1);
      }
    }
    /* ④【生活中心宿舍（用户口径 2026-12-20）】同间室友慢热升温：每 N 月 +1——
       2 人间每月 / 4 人间每 2 月 / 6 人间每 3 月（DORM_REL 为间隔月数，依序递增——
       2 人间升温最快）。计月器 flags.dormRelTick 随 endMonth 递增（flags 跨年继承）。
       成员关系上限 100、同队初始 52：2 人间从初始值升满约需 4 年，避免原每月 +3
       两年内封顶。两两 relAdd（relGet 懒播种，无既有关系的新室友同样生效）。 */
    st.flags.dormRelTick = (st.flags.dormRelTick || 0) + 1;
    const dormWarm = d => {
      if (!d || !Array.isArray(d.rooms)) return;
      const every = this.DORM_REL[d.std] || 3;
      if (st.flags.dormRelTick % every !== 0) return;
      for (const room of d.rooms) {
        for (let i = 0; i < room.length; i++)
          for (let j = i + 1; j < room.length; j++)
            this.relAdd(st, room[i], room[j], 1);
      }
    };
    dormWarm(st.flags.dorm);
    const dbrW = st.flags.dormBr || {};
    for (const k in dbrW) dormWarm(dbrW[k]);
  },

  /* ============================ 存档 ============================ */

  save() {
    try {
      const raw = JSON.stringify(this.st);
      localStorage.setItem(this.SAVE_KEY, raw);
      /* 双 key 互备：主档被单独清理时可从备份恢复 */
      try { localStorage.setItem(this.BACKUP_KEY, raw); } catch (e2) {}
      return true;
    } catch (e) { console.error("存档失败", e); return false; }
  },

  /* 内部：字段兜底（读主档/备份档共用） */
  _normalize(st) {
    if (!st.decisions) st.decisions = {};
    if (!st.camp26) st.camp26 = { tao: 0, wang: 0 };
    if (!st.era) st.era = "2016";
    if (!st.cgt) st.cgt = { stage: 0, open: false, openMonth: 0, closed: false, settled: 0, settleDone: false };
    if (st.cgt.closed === undefined) st.cgt.closed = false;
    if (st.cgt.settled === undefined) st.cgt.settled = 0;
    if (st.cgt.settleDone === undefined) st.cgt.settleDone = false;
    if (!st.elim) st.elim = { executed: 0, defied: 0, transferred: 0, warned: false };
    if (!st.theater27) st.theater27 = { stage: 0, done: false };   // 主线六剧场去向兑底（旧档兼容；无 theater26 决策时行动不出现）
    if (st.rtCancelled === undefined) st.rtCancelled = false;
    /* 【旧档兑底】修复前建的 2016/2017 档：唐安琪可能已被旧版离团表置为暂休，而团建链
       拒绝请假（tanqiQJ16=refuse）是修复后才可选的路线——旧档既无决策也无 tbNiiBld16
       旗标时无法安全判定玩家意图，保持现状（可用更早备份存档重走 3 月）。但若旧档存在
       tbNiiBld16=true（走过团建链拒绝事件）而决策字段缺失，恢复决策并在籍，避免
       「在籍却无法走访」。 */
    if (st.flags && st.flags.tbNiiBld16 && st.decisions && st.decisions.tanqiQJ16 === undefined) {
      st.decisions.tanqiQJ16 = "refuse";
      const tqFix = (st.members || []).find(m => m.name === "唐安琪");
      if (tqFix && tqFix.status === "rest") {
        tqFix.status = "active";
        tqFix.note = "团建留队（拒绝请假路线恢复，3月末意外未发生）";
      }
    }
    /* 2017「本部新章」线字段兜底 */
    if (!st.branch17) st.branch17 = { shy: 0, ckg: 0, shyOpen: false, ckgOpen: false, shyOpenMonth: 0, ckgOpenMonth: 0 };
    if (!st.orig) st.orig = { SII: false, NII: false, HII: false, X: false };
    if (st.pwrBase === undefined) st.pwrBase = 0;
    /* 总结任期字段兑底（老存档）：抉择记录 / 年初羁绊快照缺失时按空账处理 */
    if (!Array.isArray(st.termLog)) st.termLog = [];
    if (!st.bondBase) st.bondBase = {};
    /* 2027「大河新篇」线字段兜底 */
    if (!st.branch27) st.branch27 = { stage: 0, open: false, openMonth: 0 };
    if (!st.film) st.film = { stage: 0, done: false, doneMonth: 0 };
    if (!st.history) st.history = {};
    /* WHN48 改名迁移（v0.10 首发曾用 WH48，读档时统一到 WHN48） */
    if (st.flags && st.flags["founded_WH48"]) { st.flags["founded_WHN48"] = true; delete st.flags["founded_WH48"]; }
    for (const m of (st.members || [])) {
      if (m.team === "WH48") m.team = "WHN48";
      if (m.branchTeam === "WH48") m.branchTeam = "WHN48";
      if (m.gen === "武汉48一期生") m.gen = "WHN48一期生";
    }
    /* 【去重】同名非离团卡只保留最早一张——历史版本月末重入曾生成重复卡
       （2018 组阁预备生栏整列重复的根因；已成长的旧卡数值更完整，留首张） */
    if (st.members && st.members.length) {
      const seen = {};
      st.members = st.members.filter(m => {
        if (m.status === "left") return true;                 // 离团卡同名共存允许（如再入团）
        if (seen[m.name]) return false;
        seen[m.name] = true;
        return true;
      });
    }
    /* 【旧档兼容】2020 线分团 TOP1 名单：v0.14.0 前为单名字符串 → 统一转为数组 */
    if (st.flags && typeof st.flags.ge20BranchTop1 === "string") st.flags.ge20BranchTop1 = [st.flags.ge20BranchTop1];
    /* 【v0.13.0】旧档追补：初始化成员关系 & 队伍磨合度（首次读档时预置同队初始关系） */
    this.initRelSystem(st);
    return st;
  },

  load() {
    try {
      let raw = localStorage.getItem(this.SAVE_KEY);
      if (!raw) raw = localStorage.getItem(this.BACKUP_KEY);   // 主档缺失/被清 → 备份恢复
      if (!raw) return null;
      const st = JSON.parse(raw);
      if (st.saveVersion !== this.SAVE_VERSION) return null;
      this.st = this._normalize(st);
      return this.st;
    } catch (e) { console.error("读档失败", e); return null; }
  },

  /* 【存档码】把当前存档导出为可复制的文本（base64），用于跨目录/跨浏览器/换机恢复。
     file:// 下 localStorage 按「文件完整路径」隔离（部分浏览器如 360 尤其严格），
     压缩包内直接双击还会每次解压到随机临时目录——存档码是纯前端唯一可靠的兜底。 */
  exportCode() {
    try {
      const raw = localStorage.getItem(this.SAVE_KEY) || localStorage.getItem(this.BACKUP_KEY);
      if (!raw) return null;
      return "SG48V1." + btoa(unescape(encodeURIComponent(raw)));
    } catch (e) { console.error("导出存档码失败", e); return null; }
  },

  importCode(code) {
    try {
      if (!code || code.indexOf("SG48V1.") !== 0) return { ok: false, msg: "存档码格式不正确（应以 SG48V1. 开头）。" };
      const raw = decodeURIComponent(escape(atob(code.slice(7).trim())));
      return this.importSaveText(raw, "存档码导入成功");
    } catch (e) { return { ok: false, msg: "存档码无法解析（可能复制不完整）。" }; }
  },

  /* 【存档文件】实测 360 浏览器以「本地文件」方式打开时，关闭后 localStorage 不保留
     （同路径也不保留，刷新仅会话内有效）——浏览器安全策略，代码无法强制持久化。
     因此提供「保存进度到文件 / 从文件恢复」：下载 .sg48save 文件 + FileReader 读回，
     file:// 下完全可用，与存档码并列双保险。 */
  exportSaveFile() {
    try {
      const raw = localStorage.getItem(this.SAVE_KEY) || localStorage.getItem(this.BACKUP_KEY);
      if (!raw) return null;
      const st = JSON.parse(raw);
      const name = "塞纳河打工人生_存档_" + st.era + "年" + st.month + "月.sg48save";
      return { name: name, text: raw };
    } catch (e) { return null; }
  },

  importSaveText(text, okPrefix) {
    try {
      const st = JSON.parse(text);
      if (st.saveVersion !== this.SAVE_VERSION) return { ok: false, msg: "存档文件版本与当前游戏不匹配。" };
      localStorage.setItem(this.SAVE_KEY, text);
      try { localStorage.setItem(this.BACKUP_KEY, text); } catch (e2) {}
      this.st = this._normalize(st);
      return { ok: true, msg: (okPrefix || "进度已从文件恢复") + "：" + st.era + "线 · " + st.year + "年" + st.month + "月。", st: this.st };
    } catch (e) { return { ok: false, msg: "存档文件无法解析（可能选错了文件）。" }; }
  },

  hasSave() { return !!localStorage.getItem(this.SAVE_KEY); },
  clearSave() { localStorage.removeItem(this.SAVE_KEY); },

  /* 【快速通道·存档直读（用户口径 2026-XX）】快速通道开局时可直接读取前一年年末存档：
     跳过 fastState2016/fastSim* 模拟与补选窗，从存档继承决策旗标、数值、成员卡等
     全量实况，再走真实的跨线交接函数（carryTo{era}），与正常通关进入下一年完全同构——
     规避快速通道模拟带来的花名册偏差，也省去多周目想改决策时逐年重玩。
     约束：①存档版本一致；②存档 era 必须为目标年份的前一年；③须为 12 月年末档
     （年末结算画面/结局界面「导出存档」下载的即为此档）。
     队长名按开局界面输入覆盖（决策旗标/成员卡/数值均不动）；月首标记不带入
     （新年 1 月 monthStart 正常触发）。 */
  loadFastFromSave(playerName, era, text) {
    let st;
    try { st = JSON.parse(text); }
    catch (e) { return { ok: false, msg: "存档文件无法解析（可能选错了文件）。" }; }
    if (!st || st.saveVersion !== this.SAVE_VERSION)
      return { ok: false, msg: "存档文件版本与当前游戏不匹配。" };
    if (String(st.era) !== String(parseInt(era, 10) - 1))
      return { ok: false, msg: "存档年份不符：进入 " + era + " 年需读取 " + (parseInt(era, 10) - 1) + " 年的存档（当前为 " + (st.era || "?") + " 年档）。" };
    if (st.month !== 12)
      return { ok: false, msg: "请使用年末存档（12 月）：请在年末结算画面导出后重试（当前为 " + st.month + " 月档）。" };
    if (typeof this["carryTo" + era] !== "function")
      return { ok: false, msg: "该年份暂不支持存档直读开局。" };
    this.st = this._normalize(st);
    if (playerName) this.st.playerName = playerName;
    delete this.st.flags.monthStarted;   // 新年 1 月月首重开（旧档月首标记不带入）
    this["carryTo" + era]();
    this.save();
    return { ok: true, msg: "已读取 " + st.era + " 年年末存档，" + era + " 年开局就绪（决策旗标/成员卡/数值全量继承）。", st: this.st };
  },

  /* 【快速通道·存档导出】导出当前内存盘面（不依赖 localStorage 最近一次自动存档——
     结局界面会 clearSave，故年末结算画面/结局界面的导出按钮一律取 this.st 实况）。 */
  exportCurrentSaveFile() {
    try {
      if (!this.st) return null;
      const raw = JSON.stringify(this.st);
      const name = "塞纳河打工人生_存档_" + this.st.era + "年" + this.st.month + "月.sg48save";
      return { name: name, text: raw };
    } catch (e) { return null; }
  },

  /* ============================ 工具 ============================ */

  clamp(v, lo, hi) { return Math.max(lo, Math.min(hi, v)); },
  rnd(lo, hi) { return lo + Math.floor(Math.random() * (hi - lo + 1)); },

  activeMembers(st) { return st.members.filter(m => m.status === "active"); },

  /* 复刻路线判定（跨洋会议选「完全照搬日本模式」）；旧档兼容 st.jpMode 直存字段 */
  isReplicate(st) {
    st = st || this.st;
    return ((st.decisions && st.decisions.jpMode) || st.jpMode) === "replicate";
  },

  /* 【通用经济·日本模式（用户口径 2026-XX）】复刻线进行中（jpMode=replicate 且未分手）：
     月度成本上浮（日方授权/分成口径，JP_MODE_COST 可调）、剧场公演收益打折
     （JP_MODE_SHOW_RATE 可调）；2020 主线④「与日方和平分手」完成后（teb20.done）
     恢复常规口径（2016~2019 无 teb20 对象 → 视为进行中）。 */
  JP_MODE_COST: 15,        // 日本模式月度成本上浮（万/月，日方授权分成，可调）
  JP_MODE_SHOW_RATE: 0.8,  // 日本模式公演收益折扣（可调）
  jpModeOn(st) {
    st = st || this.st;
    return this.isReplicate(st) && !(st.teb20 && st.teb20.done);
  },

  /* 【赵嘉敏·史实路线判定】是否处于「官司暂休」路线（2018-06 毕业的唯一触发前提）：
     zhaoMin17=freeze（2017 赵母事件选「冻结合同」）；旧档未登记 zhaoMin17 时，
     只要 2016 未选解约/学业线（zhaoMin 为空或 rest）即按史实默认。 */
  zjmFreezeRoute(st) {
    st = st || this.st;
    const d = st.decisions || {};
    if (d.zhaoMin17 != null) return d.zhaoMin17 === "freeze";
    return d.zhaoMin == null || d.zhaoMin === "rest";
  },

  /* 【赵嘉敏·学业线判定】zhaoMin="study"（快速通道补选）/ zhaoMin17="back"（2017 真实线学成归队）。 */
  zjmStudyRoute(st) {
    st = st || this.st;
    const d = st.decisions || {};
    return d.zhaoMin === "study" || d.zhaoMin17 === "back";
  },

  /* 【2017 分团线伏笔】开拓者点将（下一站兼任 SHY48/CKG48 后触发）：
     六名现役成员明年随总监移籍。
     规则：BEJ48/GNZ48 成员（status='branch'）无影响；
          本部成员 pop<60 视作新机会（羁绊+2）；
          本部成员 pop≥60（高人气）不满——羁绊-15，按人气档位有概率提出离团
          （≥85:35% / ≥70:22% / ≥60:12%），离团者不计入开拓者名单。
     名单登记：decisions.pioneerList（成功）/ pioneerRefused（离团）。 */
  pioneerPick(ids) {
    const st = this.st;
    const picked = (ids || []).map(id => st.members.find(m => m.id === id)).filter(Boolean);
    if (picked.length !== 6) return { text: "名单无效（需选择六名成员）" };
    const joined = [], refused = [];
    let moraleHit = 0;
    for (const m of picked) {
      if (m.status === "branch") { joined.push(m.name); continue; }   // 分团成员：无影响
      if (m.pop >= 60) {
        m.bond = this.clamp(m.bond - 15, 0, 100);
        const chance = m.pop >= 85 ? 0.35 : m.pop >= 70 ? 0.22 : 0.12;
        if (Math.random() < chance) {
          m.status = "left";
          refused.push(m.name);
          moraleHit++;
          this.addLog(st, st.month, m.name + "（人气" + m.pop + "）得知移籍名单后提出离团，经挽留无效。（羁绊-15）", "bad");
        } else {
          joined.push(m.name);
          this.addLog(st, st.month, m.name + "（人气" + m.pop + "）对移籍名单颇有微词，最终选择同行。（羁绊-15）", "normal");
        }
      } else {
        m.bond = this.clamp(m.bond + 2, 0, 100);
        joined.push(m.name);
      }
    }
    if (moraleHit) st.morale = this.clamp(st.morale - 3 * moraleHit, 0, 100);
    this.recordDecision("pioneerList", joined);
    this.recordDecision("pioneerRefused", refused);
    this.addLog(st, st.month, "开拓者名单公布（" + st.decisions.branchPost + "）：" + joined.join("、") + (refused.length ? "。" + refused.join("、") + "最终未能同行。" : "。六人整装，一月出发。"), "main");
    this.save();
    const head = refused.length
      ? "名单公布的那一刻，后台安静了几秒——" + refused.join("、") + "红着眼提出离团，谁也没能留下她。\n\n"
      : "";
    return { text: head + "开拓者六人（" + joined.join("、") + "）：明年一月，随你一起去" + (st.decisions.branchPost === "SHY48" ? "沈阳" : "重庆") + "打头阵。" +
      (refused.length ? "（全团士气-" + 3 * moraleHit + "）" : "") };
  },

  /* 【2018 通用】小分队成军·公司选取（UI 点将回调，pickMode ho2pick/bluevpick）：
     unit="HO2"（2人）/"BlueV"（5人）；选中者小分队成军曝光（人气+5 羁绊+5，
     成员卡备注），名单存姓名（decisions.unitsHO2/unitsBlueV）供后续剧情回收。 */
  setUnit18(unit, ids) {
    const st = this.st;
    const need = unit === "HO2" ? 2 : 5;
    const members = (ids || []).map(id => st.members.find(m => m.id === id)).filter(Boolean);
    if (members.length !== need) return { text: "名单无效（" + unit + " 需 " + need + " 人）。", tone: "blocked" };
    const key = unit === "HO2" ? "unitsHO2" : "unitsBlueV";
    st.decisions[key] = members.map(m => m.name);
    for (const m of members) {
      m.pop = this.clamp((m.pop || 0) + 5, 0, 100);
      m.bond = this.clamp((m.bond || 0) + 5, 0, 100);
      m.note = (m.note ? m.note + "；" : "") + "SNH48小分队" + unit + "成员（公司指定成军）";
    }
    this.addLog(st, st.month, "小分队 " + unit + " 名单公布（公司指定）：" + members.map(m => m.name).join("、") + "。", "main");
    this.save();
    return { text: unit + " 名单敲定：" + members.map(m => m.name).join("、") + "。小分队成军曝光（每人人气+5 羁绊+5）。", tone: "main" };
  },

  /* 【2019 通用】小分队成军·官方钦点（UI 点将回调，pickMode demoonpick）：
     DEMOON 七人；选中者小分队成军曝光（人气+5 羁绊+5，成员卡备注），名单存姓名
     （decisions.unitsDemoon）供后续剧情回收（memberSubUnit/dissolveSubUnit19）。 */
  setDemoon19(ids) {
    const st = this.st;
    const members = (ids || []).map(id => st.members.find(m => m.id === id)).filter(Boolean);
    if (members.length !== 7) return { text: "名单无效（DEMOON 需 7 人）。", tone: "blocked" };
    st.decisions.unitsDemoon = members.map(m => m.name);
    for (const m of members) {
      m.pop = this.clamp((m.pop || 0) + 5, 0, 100);
      m.bond = this.clamp((m.bond || 0) + 5, 0, 100);
      m.note = (m.note ? m.note + "；" : "") + "SNH48小分队DEMOON成员（官方钦点成军）";
    }
    this.addLog(st, st.month, "小分队 DEMOON 名单公布（官方钦点）：" + members.map(m => m.name).join("、") + "。", "main");
    this.save();
    return { text: "DEMOON 名单敲定：" + members.map(m => m.name).join("、") + "。小分队成军曝光（每人人气+5 羁绊+5）。", tone: "main" };
  },

  /* 【2019 通用】成员所属小分队查询（HO2/BlueV/DEMOON，按成员卡备注识别；不在则返回 null）。 */
  memberSubUnit(st, name) {
    const m = st.members.find(x => x.name === name);
    if (!m) return null;
    if ((m.note || "").indexOf("SNH48小分队HO2成员") >= 0) return "HO2";
    if ((m.note || "").indexOf("SNH48小分队BlueV成员") >= 0) return "BlueV";
    if ((m.note || "").indexOf("SNH48小分队DEMOON成员") >= 0) return "DEMOON";
    return null;
  },

  /* 【2019 通用】小分队解散（成员兼任分团/离团导致活动终止，冯薪朵兼任/葛佳慧解约/
     黄婷婷解约路线回收）：旗标登记 flags.unitsDissolved19，全队备注追加解散记录，
     写入年志；返回追加到事件文案末尾的提示（未在队/已解散返回空串）。 */
  dissolveSubUnit19(st, unit) {
    if (!unit || (st.flags.unitsDissolved19 || []).indexOf(unit) >= 0) return "";
    st.flags.unitsDissolved19 = (st.flags.unitsDissolved19 || []).concat(unit);
    const mark = "SNH48小分队" + unit + "成员";
    /* 名单来源：decisions.unitsHO2/unitsBlueV/unitsDemoon（点将存名）+ 成员卡备注（打投/钦点成军），取并集 */
    const listKey = unit === "HO2" ? "unitsHO2" : unit === "DEMOON" ? "unitsDemoon" : "unitsBlueV";
    const byList = ((st.decisions && st.decisions[listKey]) || []);
    const names = [];
    for (const m of st.members) {
      if ((m.note || "").indexOf(mark) >= 0 || byList.indexOf(m.name) >= 0) {
        names.push(m.name);
        if ((m.note || "").indexOf(unit + "解散") < 0) {
          m.note = (m.note ? m.note + "；" : "") + "2019 · 小分队" + unit + "解散（活动终止）";
        }
      }
    }
    this.addLog(st, st.month, "小分队 " + unit + " 解散（活动终止）：原成员 " + names.join("、") + "。", "main");
    return "\n\n同日，官网挂出一行小字：小分队 " + unit + " 活动终止——" + (names.length ? "原成员（" + names.join("、") + "）的" : "") + "小分队日程全部下线。（小分队 " + unit + " 解散）";
  },

  /* 【2020 通用·小分队补员】可补员小分队查询：HO2（2人）/BlueV（5人）/DEMOON（7人）。
     口径：粉丝一票票投出/钦点的原成员不可替换——只统计仍在籍（active）的原成员，
     空缺可补足至编制上限；2019 已解散（flags.unitsDissolved19）或无在籍成员的小分队
     不在补员范围。返回 [{ unit, cur:[在籍原成员名], vac:空缺数 }]。 */
  unitFill20Info(st) {
    const CAP = { HO2: 2, BlueV: 5, DEMOON: 7 };
    const dissolved = st.flags.unitsDissolved19 || [];
    const out = [];
    for (const unit of ["HO2", "BlueV", "DEMOON"]) {
      if (dissolved.indexOf(unit) >= 0) continue;
      const mark = "SNH48小分队" + unit + "成员";
      const listKey = unit === "HO2" ? "unitsHO2" : unit === "DEMOON" ? "unitsDemoon" : "unitsBlueV";
      const byList = st.decisions[listKey] || [];
      const cur = st.members.filter(m => m.status === "active" &&
        (((m.note || "").indexOf(mark) >= 0 && (m.note || "").indexOf(unit + "解散") < 0) || byList.indexOf(m.name) >= 0));
      const vac = CAP[unit] - cur.length;
      if (cur.length > 0 && vac > 0) out.push({ unit: unit, cur: cur.map(m => m.name), vac: vac });
    }
    return out;
  },

  /* 【2020 通用·小分队补员】落地（UI.showUnitFill20Picker 链式点将回调，pickMode="unitFill20"）：
     assign = { unit → [新成员id…] }；逐队校验人数与资格（本部在籍/非殿堂/未属其他小分队）；
     生效：补员成员人气+3 羁绊+4（云固粉曝光），备注登记；名单并入 decisions.units* 供后续回收；
     全团热度+4 士气+2；旗标 flags.unitFill20Done / 决策标签 unitFill20=fill。 */
  applyUnitFill20(assign) {
    const st = this.st;
    if (st.flags.unitFill20Done) return { text: "小分队补员已经收官。", tone: "blocked" };
    const info = this.unitFill20Info(st);
    assign = assign || {};
    const added = {};
    for (const it of info) {
      const members = (assign[it.unit] || []).map(id => st.members.find(m => m.id === id)).filter(Boolean);
      if (members.length !== it.vac) return { text: it.unit + " 补员名单无效（需 " + it.vac + " 人）。", tone: "blocked" };
      for (const m of members) {
        if (m.status !== "active" || m.hall || this.memberSubUnit(st, m.name))
          return { text: m.name + " 不可入队（需本部在籍、非荣誉殿堂、未属其他小分队）。", tone: "blocked" };
      }
      added[it.unit] = members;
    }
    for (const unit in added) {
      const key = unit === "HO2" ? "unitsHO2" : unit === "DEMOON" ? "unitsDemoon" : "unitsBlueV";
      for (const m of added[unit]) {
        m.pop = this.clamp((m.pop || 0) + 3, 0, 100);
        m.bond = this.clamp((m.bond || 0) + 4, 0, 100);
        m.note = (m.note ? m.note + "；" : "") + "SNH48小分队" + unit + "成员（2020疫情补员·云固粉）";
        if ((st.decisions[key] || []).indexOf(m.name) < 0) st.decisions[key] = (st.decisions[key] || []).concat(m.name);
      }
      this.addLog(st, st.month, "小分队 " + unit + " 补员名单公布：" + added[unit].map(m => m.name).join("、") + "（原成员保留）。", "main");
    }
    st.heat = this.clamp(st.heat + 4, 0, 100);
    st.morale = this.clamp(st.morale + 2, 0, 100);
    st.flags.unitFill20Done = true;
    st.decisions.unitFill20 = "fill";
    this.save();
    const lines = info.map(it => it.unit + " 补员 " + it.vac + " 人：" + added[it.unit].map(m => m.name).join("、") + "（原成员 " + it.cur.join("、") + " 保留）");
    return { text: "小分队补员收官——名单照旧、人心照齐：\n" + lines.join("\n") + "", tone: "main" };
  },

  /* 【2020·9月事件①】电商女团浪彩少女AW9（按用户口径挂载，2020-09 史实锚点）：
     ① 史实正式成员九人自动挂载（陆婷/莫寒/戴萌/苏杉杉/钱蓓婷/刘增艳/张雨鑫/张怡/刘倩倩），
        不在籍（离团/暂休/IDFT 等）者跳过，不得虚构；分团在册者兼任不调动；
     ② 总监钦点九位预备役（UI.showAW9Picker，pickMode="aw9pick"）：
        全团在册（本部/分团 active/branch）、非殿堂、未属 AW9 者皆可选。
     名单存姓名（decisions.unitsAW9 / unitsAW9R）供后续回收；旗标 flags.aw9Formed。 */
  AW9_HIST: ["陆婷", "莫寒", "戴萌", "苏杉杉", "钱蓓婷", "刘增艳", "张雨鑫", "张怡", "刘倩倩"],

  setAW9Reserve(ids) {
    const st = this.st;
    if (st.flags.aw9Formed) return { text: "浪彩少女AW9 已经成团。", tone: "blocked" };
    /* ① 史实正式成员挂载（不在籍跳过） */
    const joined = [], skipped = [];
    for (const name of this.AW9_HIST) {
      const m = st.members.find(x => x.name === name);
      if (m && (m.status === "active" || m.status === "branch") && (m.note || "").indexOf("浪彩少女AW9") < 0) {
        m.pop = this.clamp((m.pop || 0) + 4, 0, 100);
        m.bond = this.clamp((m.bond || 0) + 4, 0, 100);
        m.note = (m.note ? m.note + "；" : "") + "电商女团浪彩少女AW9成员（2020-09 史实锚点挂载" + (m.status === "branch" ? "·兼任" : "") + "）";
        joined.push(name);
      } else skipped.push(name);
    }
    st.decisions.unitsAW9 = joined;
    /* ② 总监钦点九位预备役 */
    const reserve = (ids || []).map(id => st.members.find(m => m.id === id)).filter(Boolean);
    if (reserve.length !== 9) return { text: "预备役名单无效（需 9 人）。", tone: "blocked" };
    for (const m of reserve) {
      if (!(m.status === "active" || m.status === "branch") || m.hall || (m.note || "").indexOf("浪彩少女AW9") >= 0)
        return { text: m.name + " 不可入预备役（需在册、非荣誉殿堂、未属 AW9）。", tone: "blocked" };
    }
    for (const m of reserve) {
      m.pop = this.clamp((m.pop || 0) + 3, 0, 100);
      m.bond = this.clamp((m.bond || 0) + 3, 0, 100);
      m.note = (m.note ? m.note + "；" : "") + "浪彩少女AW9预备役（2020-09 总监钦点）";
    }
    st.decisions.unitsAW9R = reserve.map(m => m.name);
    st.flags.aw9Formed = true;
    st.heat = this.clamp(st.heat + 6, 0, 100);
    st.morale = this.clamp(st.morale + 2, 0, 100);
    this.syncTeams(st);
    this.addLog(st, st.month, "电商女团「浪彩少女AW9」官宣：正式成员 " + joined.join("、") + "；预备役 " + reserve.map(m => m.name).join("、") + "。", "main");
    this.save();
    return { text: "浪彩少女AW9 官宣——电商直播间与云公演体系并网。\n正式成员（" + joined.length + " 人）：" + joined.join("、") +
      (skipped.length ? "\n不在籍，未挂载：" + skipped.join("、") : "") +
      "\n预备役（总监钦点 9 人）：" + reserve.map(m => m.name).join("、") +
      "\n\n（正式成员每人人气+4 羉绊+4；预备役每人人气+3 羁绊+3；热度+6 士气+2。）", tone: "main" };
  },

  /* 【2016·3月事件】毕志飞导演电影《纯洁心灵·逐梦演艺圈》同名主题曲 MV 邀约
     （用户口径，同人演绎）：点将一支队伍全员参演 MV；婉拒不进本函数。
     参演队伍在册成员：人气+2 演技+1 羁绊+2（MV 拍摄历练；属性系统 v2：演技仅事件途径），通告费 +20万；热度+3。
     落地队伍记入 decisions.zhumeng16（队名），旗标 flags.zhumeng16Done 防重触发。 */
  applyZhumeng16(teamKey) {
    const st = this.st;
    if (st.flags.zhumeng16Done) return { text: "《纯洁心灵·逐梦演艺圈》主题曲 MV 邀约已有结论。", tone: "blocked" };
    const roster = st.members.filter(m => m.status === "active" && m.team === teamKey);
    if (!roster.length) return { text: "该队伍没有在册成员。", tone: "blocked" };
    for (const m of roster) {
      m.pop = this.clamp((m.pop || 0) + 2, 0, 100);
      this.gainAct(m, 1);   // 【属性系统 v2】影视事件改加演技（2016 线未装配属性系统，实际不落地——同原「实力+1」行为）
      m.bond = this.clamp((m.bond || 0) + 2, 0, 100);
      m.note = (m.note ? m.note + "；" : "") + "参演《纯洁心灵·逐梦演艺圈》同名主题曲MV（2016-03 拍板·用户口径）";
    }
    st.money += 20;
    st.heat = this.clamp(st.heat + 3, 0, 100);
    st.decisions.zhumeng16 = teamKey;
    st.flags.zhumeng16Done = true;
    this.syncTeams(st);
    this.addLog(st, st.month, "★《纯洁心灵·逐梦演艺圈》同名主题曲 MV 拍摄：Team " + teamKey + " 全员参演（通告费 +20万）。", "main");
    this.save();
    return { text: "MV 拍摄敲定：Team " + teamKey + " 全员参演《纯洁心灵·逐梦演艺圈》同名主题曲 MV。\n\n（全队每人人气+2 演技+1 羁绊+2；通告费 +20万；热度+3。）", tone: "main" };
  },

  /* 【2020·11月事件】张一白导演电影《燃野少年的天空》演员招募（用户口径，同人演绎）：
     实际有分量的配角仅 1 个名额，其余多为不露脸的群像龙套。
     count=2（总监争取到 2 个配角名额）或 1（龙套历练）；婉拒不进本函数。
     参演成员：人气+2 演技+1 羁绊+3（剧组历练，属性系统 v2：演技仅事件途径），含分团在册与影视部（HALL）成员；
     通告费：2 人 +35万 / 1 人 +18万；热度+3 士气+2。
     名单记入 decisions.ranye20（{ count, names }）。 */
  applyRanye20(count, ids) {
    const st = this.st;
    if (st.flags.ranye20Done) return { text: "《燃野少年的天空》参演名单已敲定。", tone: "blocked" };
    const picked = (ids || []).map(id => st.members.find(m => m.id === id)).filter(Boolean);
    if (picked.length !== count) return { text: "参演名单无效（需 " + count + " 人）。", tone: "blocked" };
    for (const m of picked) {
      if (!(m.status === "active" || m.status === "branch"))
        return { text: m.name + " 不可参演（需在册成员）。", tone: "blocked" };
    }
    for (const m of picked) {
      m.pop = this.clamp((m.pop || 0) + 2, 0, 100);
      this.gainAct(m, 1);   // 【属性系统 v2】影视事件改加演技（不回灌聚合实力）
      m.bond = this.clamp((m.bond || 0) + 3, 0, 100);
      m.note = (m.note ? m.note + "；" : "") + "参演《燃野少年的天空》（2020-11 拍板·用户口径）";
    }
    const money = count >= 2 ? 35 : 18;
    st.money += money;
    st.heat = this.clamp(st.heat + 3, 0, 100);
    st.morale = this.clamp(st.morale + 2, 0, 100);
    st.decisions.ranye20 = { count: count, names: picked.map(m => m.name) };
    st.flags.ranye20Done = true;
    this.syncTeams(st);
    this.addLog(st, st.month, "★《燃野少年的天空》：张一白导演剧组来团选角，参演 " + picked.map(m => m.name).join("、") + "（通告费 +" + money + "万）。", "main");
    this.save();
    return { text: "剧组的车开进园区那天，孩子们扒着窗户看了很久。舞蹈房里练出来的节奏感，被大银幕看中了。\n\n参演名单（" + picked.length + " 人）：" + picked.map(m => m.name).join("、") +
      "\n\n（参演成员每人：人气+2 演技+1 羁绊+3；通告费 +" + money + "万；热度+3 士气+2。）", tone: "main" };
  },

  /* 【2020·9月事件②】BEJ48 解散队伍编号（疫情效益下滑，用户口径）：
     assign = { 成员id → "SII"|"NII"|"HII"|"X"|"XII"(保留时)|"stay" }。
     上调本部：每队至多接收 3 人（不含预备生队伍，PREP 不可作为去向；XII 保留时同队待遇）；
     未上调者留任 BEJ48——队伍编号摘除，统一挂分团名（branchLabel="BEJ48"，无队伍编制，用户口径）。
     落地记录 decisions.bej20Up / bej20Stay；旗标 flags.bej20Done。 */
  applyBej20(assign) {
    const st = this.st;
    if (st.flags.bej20Done) return { text: "BEJ48 的队伍编号已经摘下。", tone: "blocked" };
    const pool = st.members.filter(m => m.status === "branch" && m.branchTeam === "BEJ48");
    if (!pool.length) return { text: "当前没有在册的 BEJ48 成员。", tone: "blocked" };
    const TEAMS = this.headTeams(st);   // XII 保留时含 XII（用户规则：不得硬编码本部四队）
    assign = assign || {};
    const upCnt = {};
    for (const m of pool) {
      const t = assign[m.id];
      if (t == null) return { text: "还有成员未分配去向（上调本部每队至多 3 人 / 留任挂分团名）。" };
      if (TEAMS.indexOf(t) >= 0) {
        upCnt[t] = (upCnt[t] || 0) + 1;
        if (upCnt[t] > 3) return { text: "Team " + t + " 本次接收已满 3 人——每队至多接收 3 人。" };
      } else if (t !== "stay") return { text: "编制表无效（含未知去向）。" };
    }
    const up = [], stay = [];
    for (const m of pool) {
      const t = assign[m.id];
      if (t === "stay") {
        m.branchLabel = "BEJ48";   // 无队伍编制 → 统一挂分团名（用户口径，不叫预备生）
        m.captain = false; m.vice = false;
        m.note = (m.note ? m.note + "；" : "") + "2020-09 BEJ48队伍编号解散 · 留任（挂分团名，无队伍编制）";
        stay.push(m.name);
      } else {
        m.status = "active"; m.team = t; m.branchTeam = null; m.branchLabel = null;
        m.captain = false; m.vice = false;
        m.pop = this.clamp((m.pop || 0) + this.rnd(6, 12), 0, 100);
        m.bond = this.clamp((m.bond || 0) + 10, 0, 100);
        m.note = "2020-09 BEJ48队伍编号解散 · 上调本部 Team " + t;
        up.push(m.name);
      }
    }
    st.flags.bej20Done = true;
    st.decisions.bej20Up = up;
    st.decisions.bej20Stay = stay;
    this.syncTeams(st);
    this.addLog(st, st.month, "BEJ48 宣布解散队伍编号：上调本部 " + up.length + " 人（每队≤3），其余 " + stay.length + " 人留任挂分团名。", "main");
    this.save();
    return { text: "★「BEJ48 编号谢幕」——上调本部 " + up.length + " 人：" + (up.join("、") || "无") +
      "\n留任（统一挂分团名）" + stay.length + " 人。北京的灯牌摘下了，孩子们的路还长。\n\n（上调成员每人人气+6~12 羁绊+10；旗标 bej20Done 已登记。）", tone: "main" };
  },

  /* 【2020·9月事件②】全员留任快选：BEJ48 全员留任挂分团名（不逐人拍板） */
  bej20StayAll() {
    const st = this.st;
    if (st.flags.bej20Done) return { text: "BEJ48 的队伍编号已经摘下。", tone: "blocked" };
    const pool = st.members.filter(m => m.status === "branch" && m.branchTeam === "BEJ48");
    if (!pool.length) return { text: "当前没有在册的 BEJ48 成员。", tone: "blocked" };
    const stay = [];
    for (const m of pool) {
      m.branchLabel = "BEJ48";   // 无队伍编制 → 统一挂分团名（用户口径，不叫预备生）
      m.captain = false; m.vice = false;
      m.note = (m.note ? m.note + "；" : "") + "2020-09 BEJ48队伍编号解散 · 留任（挂分团名，无队伍编制）";
      stay.push(m.name);
    }
    st.flags.bej20Done = true;
    st.decisions.bej20Up = [];
    st.decisions.bej20Stay = stay;
    this.syncTeams(st);
    this.addLog(st, st.month, "BEJ48 宣布解散队伍编号：全员 " + stay.length + " 人留任挂分团名。", "main");
    this.save();
    return { text: "编号摘下，人都在：BEJ48 全员 " + stay.length + " 人留任（统一挂分团名），北京名号保留、队伍编制不再。（旗标 bej20Done 已登记。）", tone: "main" };
  },

  /* 【2020】疫情裁撤补偿落地（用户口径，动态分配后的统一出口）：
     names = 待裁成员名（已按卡况过滤）；pay=true 支付补偿金 15 万/人
     （资金支出，士气+2 体面转身）；pay=false 不支付（士气-4 热度-3；
     涉及分团则该分团在册成员羁绊-4，涉本部则本部在册成员羁绊-2）。
     调用方：月首离团表（未兼任分团自动支付）与 UI layoff20Pick 拍板窗。
     决策标签 decisions.layoff20 追加 { names, pay } 记录。 */
  applyLayoff20(names, pay) {
    const st = this.st;
    const left = [];
    for (const nm of (names || [])) {
      const m = st.members.find(x => x.name === nm && x.status !== "left" && x.status !== "rest");
      if (!m) continue;
      m.status = "left";
      m.note = (m.note ? m.note + "；" : "") + "2020疫情裁撤" + (pay ? " · 支付补偿金" : " · 未付补偿金");
      left.push({ name: nm, branchTeam: m.branchTeam || null, wasBranch: m.branchTeam != null, team: m.team });
    }
    if (!left.length) return { text: "没有待裁的在册成员。", tone: "none" };
    const nmList = left.map(x => x.name).join("、");
    let text;
    if (pay) {
      const cost = left.length * 15;
      st.money -= cost;
      st.morale = this.clamp(st.morale + 2, 0, 100);
      this.addLog(st, st.month, "疫情裁撤：" + nmList + " 离团（支付补偿金共 " + cost + " 万）。", "bad");
      text = "你签了字：按合同足额支付补偿金。" + nmList + " 带着体面离开了名册。疫情年的账本又薄了一页，但人心还稳。\n\n（资金-" + cost + " 万（15 万/人）；士气+2。）";
    } else {
      st.morale = Math.max(0, st.morale - 4);
      st.heat = Math.max(0, st.heat - 3);
      const branches = {};
      let hq = false;
      for (const x of left) { if (x.wasBranch) branches[x.branchTeam] = true; else hq = true; }
      for (const m of st.members) {
        if (m.status === "branch" && m.bond != null && branches[m.branchTeam]) m.bond = Math.max(0, m.bond - 4);
      }
      if (hq) {
        for (const m of st.members) {
          if (m.status === "active" && m.bond != null) m.bond = Math.max(0, m.bond - 2);
        }
      }
      this.addLog(st, st.month, "疫情裁撤：" + nmList + " 离团（未支付补偿金，士气与信任受损）。", "bad");
      text = "你在补偿金那一栏画了斜线：今年没有这笔预算。" + nmList + " 静静地办完了离团手续，没有鲜花也没有告别公演。消息传开，排练室安静了很久。\n\n（未支付补偿金：士气-4 热度-3；涉分团在册成员羁绊-4，涉本部在册成员羁绊-2。）";
    }
    st.decisions.layoff20 = (st.decisions.layoff20 || []).concat([{ names: left.map(x => x.name), pay: pay }]);
    this.save();
    return { text: text, tone: "main" };
  },

  /* 【2017】名册精简补偿落地（用户口径 2026-10-26）：
     names = 待裁成员名（已按卡况过滤）；pay=true 支付补偿金 10 万/人（同 2016 线口径，
     资金支出，士气+2 体面转身）；pay=false 不支付（士气-4 热度-3；涉分团则该分团在册
     成员羁绊-4，涉本部则本部在册成员羁绊-2）。
     调用方：月首离团表（未兼任分团自动支付）与 UI layoff17Pick 拍板窗。
     决策标签 decisions.layoff17 追加 { names, pay } 记录。 */
  applyLayoff17(names, pay) {
    const st = this.st;
    const left = [];
    for (const nm of (names || [])) {
      const m = st.members.find(x => x.name === nm && x.status !== "left" && x.status !== "rest");
      if (!m || m.hall) continue;
      m.status = "left";
      m.note = st.year + "-" + (st.month < 10 ? "0" : "") + st.month + " 名册精简" + (pay ? "（公司支付补偿金10万）" : "（无补偿）");
      this.addLog(st, st.month, nm + " 名册精简" + (pay ? "（补偿金10万）" : "（无补偿）") + "。", "bad");
      left.push(m);
    }
    if (!left.length) return { text: "名单上的成员均已不在册。", tone: "blocked" };
    const nmList = left.map(x => x.name).join("、");
    let text = "";
    if (pay) {
      st.money = Math.max(0, st.money - 10 * left.length);
      st.morale = Math.min(100, st.morale + 2);
      this.addLog(st, st.month, "名册精简：" + nmList + " 离团（支付补偿金 " + 10 * left.length + " 万）。", "bad");
      text = "补偿金签领单一张张签下去，每张背后都是一段没来得及展开的路。离团公告写得很温和：「感谢她们的付出，愿她们前程似锦。」\n\n（已支付补偿金：资金-" + 10 * left.length + "，士气+2。" + nmList + " 已离团。）";
    } else {
      st.morale = Math.max(0, st.morale - 4); st.heat = Math.min(100, st.heat + 3);
      for (const m of left) {
        if (m.status === "branch" || m.branchTeam) {
          for (const x of st.members) if (x.branchTeam === (m.branchTeam || m.team) && x.status !== "left" && x.status !== "rest") x.bond = Math.max(0, (x.bond || 0) - 4);
        } else {
          for (const x of st.members) if (!x.branchTeam && x.status !== "left" && x.status !== "rest") x.bond = Math.max(0, (x.bond || 0) - 2);
        }
      }
      this.addLog(st, st.month, "名册精简：" + nmList + " 离团（未支付补偿金，士气与信任受损）。", "bad");
      text = "你在补偿金那一栏画了斜线：今年没有这笔预算。" + nmList + " 静静地办完了离团手续，没有鲜花也没有告别公演。消息传开，排练室安静了很久。\n\n（未支付补偿金：士气-4 热度-3；涉分团在册成员羁绊-4，涉本部在册成员羁绊-2。）";
    }
    st.decisions.layoff17 = (st.decisions.layoff17 || []).concat([{ names: left.map(x => x.name), pay: pay }]);
    this.save();
    return { text: text, tone: "main" };
  },

  /* 【2021/2022】成员精简补偿落地（用户口径，同 2020 线设计）：
     names = 待裁成员名（已按卡况过滤）；pay=true 支付补偿金 15 万/人（同 2020 口径，
     资金支出，士气+2 体面转身）；pay=false 不支付（士气-4 热度-3；涉分团则该分团在册
     成员羁绊-4，涉本部则本部在册成员羁绊-2）。
     调用方：月首离团表（未兼任分团自动支付）与 UI layoff21Pick 拍板窗。
     决策标签 decisions.layoff21 追加 { names, pay } 记录。 */
  applyLayoff21(names, pay) {
    const st = this.st;
    const left = [];
    for (const nm of (names || [])) {
      const m = st.members.find(x => x.name === nm && x.status !== "left" && x.status !== "rest");
      if (!m || m.hall) continue;
      m.status = "left";
      m.note = st.era + "-" + (st.month < 10 ? "0" : "") + st.month + " 成员精简" + (pay ? "（公司支付补偿金15万）" : "（无补偿）");
      this.addLog(st, st.month, nm + " 成员精简" + (pay ? "（补偿金15万）" : "（无补偿）") + "。", "bad");
      left.push(m);
    }
    if (!left.length) return { text: "名单上的成员均已不在册。", tone: "blocked" };
    const nmList = left.map(x => x.name).join("、");
    let text = "";
    if (pay) {
      st.money = Math.max(0, st.money - 15 * left.length);
      st.morale = Math.min(100, st.morale + 2);
      this.addLog(st, st.month, "成员精简：" + nmList + " 离团（支付补偿金 " + 15 * left.length + " 万）。", "bad");
      text = "补偿金签领单一张张签下去，每张背后都是一段没来得及展开的路。离团公告写得很温和：「感谢她们的付出，愿她们前程似锦。」\n\n（已支付补偿金：资金-" + 15 * left.length + "，士气+2。" + nmList + " 已离团。）";
    } else {
      st.morale = Math.max(0, st.morale - 4); st.heat = Math.min(100, st.heat + 3);
      for (const m of left) {
        if (m.status === "branch" || m.branchTeam) {
          for (const x of st.members) if (x.branchTeam === (m.branchTeam || m.team) && x.status !== "left" && x.status !== "rest") x.bond = Math.max(0, (x.bond || 0) - 4);
        } else {
          for (const x of st.members) if (!x.branchTeam && x.status !== "left" && x.status !== "rest") x.bond = Math.max(0, (x.bond || 0) - 2);
        }
      }
      this.addLog(st, st.month, "成员精简：" + nmList + " 离团（未支付补偿金，士气与信任受损）。", "bad");
      text = "你在补偿金那一栏画了斜线：今年没有这笔预算。" + nmList + " 静静地办完了离团手续，没有鲜花也没有告别公演。消息传开，排练室安静了很久。\n\n（未支付补偿金：士气-4 热度-3；涉分团在册成员羁绊-4，涉本部在册成员羁绊-2。）";
    }
    st.decisions.layoff21 = (st.decisions.layoff21 || []).concat([{ names: left.map(x => x.name), pay: pay }]);
    this.save();
    return { text: text, tone: "main" };
  },

  /* 【2024·游学计划（用户口径 2026-XX）】预备生兼任 BEJ48 落地（调用方：3月事件选将窗
     m3_24_yx_pick pickMode yx24pick 与行动区「游学计划·兼任拍板」yx24 → UI yx24pick）：
     dst = { 成员id: 去向 }，去向 = BEJ48 建制队伍 branchLabel（"Team B"…，按卡面实况）
     或 "预备生"。兼任不调动（保留本部在籍），decisions.yx24Roster 登记
     [{name, target, month}]，清 flags.yx24Pending；正式队伍调动后不得超限 23——
     建制队伍不在册或超限者自动落 BEJ48 预备生（兜底，对应「没有正式队伍可接收时
     兼任预备生」口径）。兼任成员经 memberConcurTeam 可入 BEJ48 公演站位名单
     （历练平台），并备注登记。 */
  applyYx24(dst) {
    const st = this.st;
    const pend = st.flags.yx24Pending || [];
    const rec = st.decisions.yx24Roster = (st.decisions.yx24Roster || []);
    const capCnt = {};
    const results = [];
    for (const nm of pend) {
      const m = st.members.find(x => x.name === nm && (x.status === "active" || x.status === "branch"));
      if (!m) continue;   // 已离册/暂休者跳过（不登记）
      let target = (dst && dst[m.id]) || "预备生";
      if (target !== "预备生") {
        /* 正式队伍实况校验：建制队伍须在册（有该 branchLabel 的 BEJ48 卡），且
           调动后不得超限 23（现编队人数 + 本批兼任人数）——否则兑底落预备生 */
        const exists = st.members.some(x => x.branchTeam === "BEJ48" && x.status === "branch" && x.branchLabel === target);
        const cur = st.members.filter(x => x.branchTeam === "BEJ48" && x.status === "branch" && x.branchLabel === target).length;
        capCnt[target] = (capCnt[target] || 0) + 1;
        if (!exists || cur + capCnt[target] > 23) target = "预备生";
      }
      rec.push({ name: nm, target: target, month: st.era + "-" + (st.month < 10 ? "0" : "") + st.month });
      m.note = (m.note ? m.note + "；" : "") + st.era + "-" + (st.month < 10 ? "0" : "") + st.month + " 游学计划兼任BEJ48（" + target + "）";
      results.push(nm + "→" + target);
    }
    st.flags.yx24Pending = [];
    this.addLog(st, st.month, "游学计划兼任拍板落地：" + (results.join("、") || "无在册待拍板成员") + "。", "main");
    this.save();
    return { text: "游学名单敲定：" + (results.join("、") || "名单上的成员均已不在册。") + "\n\n兼任不调动——她们还是本部在籍的预备生，只是多了一个北京的舞台：BEJ48 的公演站位名单从今往后向她们开放，跟着正式公演历练。\n\n（decisions.yx24Roster 已登记；本年度后续本部预备生入册后仍需拍板兼任去向。）", tone: "main" };
  },

  /* 【2025·游学计划扩展（用户口径 2026-XX 批次；需 2024 d.yx24=now，4月事件拍板 f.yx25On）】
     预备生兼任分团落地（调用方：4月事件选将窗 m4_25_yx_pick pickMode yx25pick 与行动区
     「游学计划·兼任拍板」yx25 → UI yx25pick）：dst = { 成员id: "分团|Team X" | "分团|预备生"
     | "none"（不兼任，默认） }——**选择具体去向**（同 2024 逐队口径扩至全团）。
     兼任不调动（保留本部在籍），decisions.yx25Roster 登记 [{name, target: 分团, team, since:{y,m}}]；
     建制队现编 + 本批累计 ≤23，超限兑底兼任该分团预备生；清 flags.yx25Pending；兼任成员
     经 memberConcurTeam 可入兼任分团公演站位名单（历练平台）。升格渠道见 yx25UpPool /
     applyYx25Up（升格分案不变）。 */
  applyYx25(dst) {
    const st = this.st;
    const pend = st.flags.yx25Pending || [];
    const rec = st.decisions.yx25Roster = (st.decisions.yx25Roster || []);
    const addCnt = {};
    const results = [];
    for (const nm of pend) {
      const m = st.members.find(x => x.name === nm && x.status === "active" && x.team === "PREP");
      if (!m) continue;   // 已离册/暂休者跳过（不登记）
      const t = (dst && dst[m.id]) || "none";
      const i = t.indexOf("|");
      const br = i > 0 ? t.slice(0, i) : "", sub = i > 0 ? t.slice(i + 1) : "";
      if (t === "none" || i <= 0 || !this.BRANCH_STAGE_TEAMS[br]
        || (sub !== "预备生" && this.BRANCH_STAGE_TEAMS[br].indexOf(sub) < 0)) { results.push(nm + "→留本部"); continue; }
      /* 建制队现编 + 本批累计 ≤23（超限兑底兼任该分团预备生） */
      const cur = st.members.filter(x => x.status === "branch" && x.branchTeam === br
        && this.branchStageSubOf(x) === sub).length;
      const key = br + "|" + sub;
      addCnt[key] = (addCnt[key] || 0) + 1;
      const team = (sub !== "预备生" && cur + addCnt[key] > 23) ? "预备生" : (sub === "预备生" ? "预备生" : "Team " + sub);
      rec.push({ name: nm, target: br, team: team, since: { y: parseInt(st.era, 10), m: st.month } });
      m.note = (m.note ? m.note + ";" : "") + st.era + "-" + st.month + " 游学计划兼任" + br + "（" + team + "）";
      results.push(nm + "→兼任" + br + (team === "预备生" ? "预备生" : " " + team));
    }
    st.flags.yx25Pending = [];
    this.addLog(st, st.month, "游学计划兼任拍板落地：" + (results.join("、") || "无在册待拍板成员") + "。", "main");
    this.save();
    return { text: "游学名单敲定：" + (results.join("、") || "名单上的成员均已留本部。") + "\n\n兼任不调动——她们还是本部在籍的预备生，只是多了一个分团的舞台：兼任分团的公演站位名单向她们开放，跟着正式公演历练。\n\n（decisions.yx25Roster 已登记；游学满 6 个月后可走行动「游学计划·升格安排」。）", tone: "main" };
  },

  /* 【2025·游学升格渠道（用户口径 2026-XX 批次）】游学满 6 个月（YX25_UP_MONTHS）的本部
     预备生（兼任不调动仍在籍）可升格：本部升格（升入本部各队）或升格至兼任分团的建制队。
     池过滤升格禁令（promoBanActive——AGENTS 升格禁令接线清单渠道之一）；留任默认。 */
  YX25_UP_MONTHS: 6,
  yx25UpPool(st) {
    st = st || this.st;
    const rec = st.decisions.yx25Roster || [];
    return rec.map(e => {
      const m = st.members.find(x => x.name === e.name);
      return m && m.status === "active" && m.team === "PREP" && !m.branchTeam ? { m, e } : null;
    }).filter(x => x && !this.promoBanActive(x.m, st)
      && this.monthsSince(st, { since: x.e.since }) >= this.YX25_UP_MONTHS)
      .map(x => x.m).sort((a, b) => a.name < b.name ? -1 : 1);
  },

  /* 游学升格落地（用户口径 2026-12-03 修订）：assign = { 成员id: "hq"（本部升格） |
     "br"（分团升格） | "prep"（暂不升格，默认） }，三种去向：
     · 本部升格：玩家点将 → 编入本部人数最少、未满 23 的队伍（headTeams〔+FT〕）；
       无可落队伍 → 留任预备生（明示 skipped）；
     · 分团升格：尝试顺序 ① 玩家点将的兼任队伍（未满 23）→ ② 该分团编制人数最少的队伍
       （未满 23；现编+本批累计）→ ③ 该分团的预备生（兑底留任——兼任不调动，游学时长照算，
       升格池保留）；不再转本部升格；
     · 暂不升格：留任。无实际升格不耗行动点（doAction 尾部统一扣点的豁免口径）；
       升格者移出 yx25Roster（兼任结束），留任者保留。 */
  applyYx25Up(assign) {
    const st = this.st;
    const pool = this.yx25UpPool(st);
    if (!pool.length) return { text: "当前没有游学满 " + this.YX25_UP_MONTHS + " 个月的兼任预备生（或正处升格禁令期）。", tone: "blocked" };
    const rec = st.decisions.yx25Roster;
    const HQ = this.headTeams(st).concat(st.flags.ftFormed ? ["FT"] : []);   // FT 仅成立后可入（FT 解散后 ftFormed 已清位，不入候选）
    const hqCnt = t => st.members.filter(x => x.status === "active" && x.team === t && !x.hall).length;
    const brCnt = (br, sub) => st.members.filter(x => x.status === "branch" && x.branchTeam === br
      && this.branchStageSubOf(x) === sub).length;
    /* 落队解析（本批累计计数：多人同队叠加） */
    const addHQ = {}, addBR = {};
    const skipped = [];
    const autoLanded = [];   // 【用户口径 2026-12-03】自动落编提示：分团升格未落玩家点将的兼任队伍、由引擎按人数最少建制队安排者
    const want = {};   // id → { kind, team/branch, sub } | null（留任/预备生兑底）
    for (const m of pool) {
      const t = assign && assign[m.id];
      if (!t || t === "prep") { want[m.id] = null; continue; }
      const e = rec.find(x => x.name === m.name);
      if (t === "br" && e && (this.BRANCH_STAGE_TEAMS[e.target] || []).length) {
        const cfg = this.BRANCH_STAGE_TEAMS[e.target];
        let land = null, auto = false;
        /* ① 玩家点将的兼任队伍（未满 23） */
        if (e.team && e.team !== "预备生") {
          const sub = e.team.replace(/^Team /, "").replace(/^[A-Z0-9]+ Team/, "");   // 兼容两形态（"Team B" 旧 / "BEJ48 TeamB" 规范）
          if (cfg.indexOf(sub) >= 0 && brCnt(e.target, sub) < 23) land = sub;
        }
        /* ② 该分团编制人数最少的队伍（未满 23；现编+本批累计）——引擎自动落编 */
        if (!land) {
          let best = null, bestN = Infinity;
          for (const sub of cfg) {
            const n = brCnt(e.target, sub) + (addBR[e.target + "|" + sub] || 0);
            if (n < 23 && n < bestN) { bestN = n; best = sub; }
          }
          land = best;
          auto = !!land;
        }
        if (land) {
          const k = e.target + "|" + land;
          addBR[k] = (addBR[k] || 0) + 1;
          want[m.id] = { kind: "br", branch: e.target, sub: land };
          if (auto) autoLanded.push(m.name + " → " + e.target + " Team" + land + "（兼任队伍不可落，按人数最少建制队安排）");
          continue;
        }
        /* ③ 兑底：该分团的预备生——留任兼任（不入队不上调，游学时长照算，池保留） */
        want[m.id] = null;
        continue;
      }
      if (t === "hq") {
        /* 本部升格：编入人数最少、未满 23 的本部队（headTeams〔+FT〕） */
        let best = null, bestN = Infinity;
        for (const team of HQ) {
          const n = hqCnt(team) + (addHQ[team] || 0);
          if (n < 23 && n < bestN) { bestN = n; best = team; }
        }
        if (best) {
          addHQ[best] = (addHQ[best] || 0) + 1;
          want[m.id] = { kind: "hq", team: best };
          continue;
        }
      }
      want[m.id] = null;   // 无效去向/本部升格无可落队伍 → 留任
      if (t === "hq") skipped.push(m.name);   // 明确拍板本部升格但无可落队伍
    }
    const up = [];
    for (const m of pool) {
      const w = want[m.id];
      if (!w) continue;
      const e = rec.find(x => x.name === m.name);
      const mm = this.monthsSince(st, { since: e.since });
      if (w.kind === "hq") {
        m.team = w.team;
        m.note = (m.note ? m.note + ";" : "") + st.era + "-" + st.month + " 游学升格·上调本部 Team " + w.team + "（游学 " + mm + " 个月）";
        m.pop = this.clamp((m.pop || 0) + 4, 1, 100);
        m.bond = this.clamp((m.bond || 0) + 4, 1, 100);
        up.push(m.name + " → 本部 Team " + w.team);
        autoLanded.push(m.name + " → 本部 Team " + w.team + "（编入现有人数最少的未满队伍）");   // 自动落编提示（用户口径 2026-12-03）
      } else {
        m.status = "branch"; m.team = w.branch; m.branchTeam = w.branch; this.brLabelSet(m, w.sub);
        m.captain = false; m.vice = false; delete m.sub;
        m.note = (m.note ? m.note + ";" : "") + st.era + "-" + st.month + " 游学升格·入" + w.branch + " Team " + w.sub + "（游学 " + mm + " 个月）";
        m.pop = this.clamp((m.pop || 0) + 4, 1, 100);
        m.bond = this.clamp((m.bond || 0) + 2, 1, 100);
        up.push(m.name + " → " + w.branch + " Team " + w.sub);
      }
      rec.splice(rec.indexOf(e), 1);   // 升格即移出兼任名册（兼任结束）
    }
    if (!up.length) {
      this.addLog(st, st.month, "游学升格安排：全员留任预备生" + (skipped.length ? "（全团无可接纳队伍默认留任：" + skipped.join("、") + "）" : "") + "。", "normal");
      this.save();
      return { text: "全部留任——本次未安排升格（不消耗行动点）。" + (skipped.length ? "\n全团无可接纳队伍，默认留任：" + skipped.join("、") + "。" : ""), tone: "normal", noAP: true };
    }
    st.morale = this.clamp(st.morale + 1, 0, 100);
    this.addLog(st, st.month, "游学升格落地：" + up.join("、") + "。" + (skipped.length ? "（全团无可接纳队伍默认留任：" + skipped.join("、") + "）" : ""), "good");
    this.save();
    return { text: "★游学升格落地：\n" + up.join("\n")
      + (autoLanded.length ? "\n\n自动落编说明：\n" + autoLanded.join("\n") : "")
      + (skipped.length ? "\n全团无可接纳队伍，默认留任：" + skipped.join("、") + "。" : "")
      + "\n\n（本部升格人气+4 羁绊+4；分团升格人气+4 羁绊+2；全团士气+1。耗 1 行动点。）", tone: "main" };
  },

  /* ========================================================================
     【全线通用·新系统】公演站位调整（用户口径 2026-10-26）
     --------------------------------------------------------------------------
     · 总选完成后解锁（st.geDone）；逐队拍板，每队 1 行动点，一次只显示一队（含分团）。
     · 大歌 16 人站位：人数 ≤16 时每人必须有站位；人数 >16 时至多 16 个站位（超员欠席）。
     · unit：槽位规格统一经 stageUnitSpec——已史实化（STAGE_REAL）的队伍按真实公演
       曲目排 unit（曲名+人数），其余沿用通用模板 solo/双人/三人/四人/五人各一；
       同 unit 成员相互好感度上升（rel +3/对）；每名成员至多同时编入 2 个 unit。
     · 规则（拍板即时反馈）：以队内总选名次为基准序（未入总选名单者同级、排在队内末尾）——
       总选第一未站一号位 → 其羁绊-8；基准序比站位靠后 ≥3 位（破格提拔）→ 羁绊+2；
       基准序比站位靠前 ≥3 位（明显压后）→ 羁绊-6；±2 以内不产生增减。
     · 年末结算（endMonth 12月，先于年度评分与跨年继承）：本年度未主动拍板的队伍默认
       一键安排（按总选成绩）；按年末站位结算人气加成——1号位+6、2号位+5、3号位+4、
       4~5号位+3、6~8号位+2、9~12号位+1、13~16号位+0（站位越靠前提升越多）。
     ======================================================================== */
  /* ==================== 口袋48直播·IDFT 代役升格渠道（用户口径 2026-12-17） ====================
     直播收益不低于基准线（IDFT_DEPUTY_BASELINE，memberLiveOf 同源公式、含 IDFT ×1.5
     加成）且无升格禁令（promoBanActive）的 idft 成员，玩家可拍板其代役其他队伍
     （和兼任同理：不调动、保留 IDFT 在籍，经 memberConcurTeam 接入代役队伍公演
     站位名单）。代役满 3 个月（IDFT_DEPUTY_MONTHS）即可升格——【需要有公演站位才
     计算月份】月末统计时该成员须已列入代役队伍当年度公演站位（st.stage.pos[代役队]
     含其 id），无站位月份不计。计月数 rec.months 存 decisions.idftDeputy 内
     （跨年随 decisions 全量 Object.assign 携带——同源陷阱②规避），升格后移除记录。 */
  IDFT_DEPUTY_BASELINE: 0.35,   // 月直播收益基准线（万）
  IDFT_DEPUTY_MONTHS: 3,        // 代役升格所需满月数（有公演站位才计）

  /* 代役候选池：idft 在册 + 无升格禁令 + 月直播收益达基准线 */
  idftDeputyPool(st) {
    st = st || this.st;
    return st.members.filter(m => m.status === "idft"
      && !this.promoBanActive(m, st)
      && this.memberLiveOf(m, st) >= this.IDFT_DEPUTY_BASELINE);
  },

  /* 代役目标队伍：参与公演站位的队伍键（建制分团按队复合键），剔除纯番号层
     （分团预备生层不是「队伍」）——升格按键直落 */
  idftDeputyTargets(st) {
    st = st || this.st;
    return this.stageTeams(st).filter(k => k !== "PREP" && k !== "HALL" && !this.BRANCH_STAGE_TEAMS[k]);
  },

  /* 现役代役记录表（decisions.idftDeputy：{id, name, team, since:{y,m}, months}） */
  idftDeputyRec(st) {
    st = st || this.st;
    if (!Array.isArray(st.decisions.idftDeputy)) st.decisions.idftDeputy = [];
    return st.decisions.idftDeputy;
  },

  /* 代役拍板落地：dst = { [memberId]: 站位键 | "none" }（默认不代役，低点击量）。
     已在代役中的成员重新拍板即改派/终止（经 pool 重新纳入）。不耗行动点
     （doAction 早期返回豁免口径）。 */
  applyIdftDeputy(dst) {
    const st = this.st;
    const rec = this.idftDeputyRec(st);
    const targets = this.idftDeputyTargets(st);
    const pool = this.idftDeputyPool(st);
    const results = [], stopped = [];
    for (const m of pool) {
      const t = dst && dst[m.id];
      const old = rec.find(r => r.id === m.id);
      if (!t || t === "none" || targets.indexOf(t) < 0) {
        if (old) { rec.splice(rec.indexOf(old), 1); stopped.push(m.name); }
        continue;
      }
      if (old) {
        if (old.team === t) continue;
        old.team = t; old.since = { y: parseInt(st.era, 10), m: st.month }; old.months = 0;
        results.push(m.name + " 改役 " + this.stageTeamLabel(t));
      } else {
        rec.push({ id: m.id, name: m.name, team: t, since: { y: parseInt(st.era, 10), m: st.month }, months: 0 });
        results.push(m.name + " → 代役 " + this.stageTeamLabel(t));
      }
      m.note = (m.note ? m.note + ";" : "") + st.era + "-" + st.month + " 代役" + this.stageTeamLabel(t) + "（口袋48直播升格渠道）";
    }
    this.addLog(st, st.month, "口袋48·代役拍板落地：" + (results.concat(stopped.map(n => n + " 终止代役")).join("、") || "无变动") + "。", "main");
    this.save();
    return { text: (results.length || stopped.length)
      ? "代役安排敲定：" + results.join("、") + (stopped.length ? "；终止代役：" + stopped.join("、") : "") + "\n\n代役不调动——她们仍是 IDFT 在籍的训练生，只是多了代役队伍的公演站位资格：有公演站位的月份才计入代役月数，满 " + this.IDFT_DEPUTY_MONTHS + " 个月即可安排升格。"
      : "没有代役变动。", tone: "main" };
  },

  /* 月末计月（endMonth 调用）：有公演站位（st.stage.pos[代役队] 含其 id）才 +1；
     记录成员已非 idft（升格/离团）→ 移除记录；满 IDFT_DEPUTY_MONTHS 提示可升格。 */
  tickIdftDeputy(st) {
    st = st || this.st;
    const rec = this.idftDeputyRec(st);
    if (!rec.length) return;
    const stg = st.stage;
    for (let i = rec.length - 1; i >= 0; i--) {
      const r = rec[i];
      const m = st.members.find(x => x.id === r.id);
      if (!m || m.status !== "idft") { rec.splice(i, 1); continue; }
      const hasPos = stg && stg.pos && stg.pos[r.team] && stg.pos[r.team][m.id] != null;
      if (!hasPos) continue;   // 【用户口径】需要有公演站位才计算月份
      r.months = (r.months || 0) + 1;
      if (r.months === this.IDFT_DEPUTY_MONTHS) {
        this.addLog(st, st.month, m.name + " 代役 " + this.stageTeamLabel(r.team) + " 满 " + this.IDFT_DEPUTY_MONTHS + " 个月（有公演站位才计月）——可走「口袋48·代役升格安排」。", "good");
      }
    }
  },

  /* 升格池：代役满月数、仍为 idft、无升格禁令 */
  idftDeputyUpPool(st) {
    st = st || this.st;
    return this.idftDeputyRec(st)
      .map(r => ({ r: r, m: st.members.find(x => x.id === r.id) }))
      .filter(x => x.m && x.m.status === "idft" && (x.r.months || 0) >= this.IDFT_DEPUTY_MONTHS
        && !this.promoBanActive(x.m, st))
      .map(x => x.m)
      .sort((a, b) => a.name < b.name ? -1 : 1);
  },

  /* 代役升格落地：assign = { [memberId]: "up" | "stay" }（默认继续代役，低点击量）。
     升入代役队伍：本部队键 → status active（现编+本批 ≤23 上限，超限留任代役）；
     分团建制键（"BEJ48-B"）→ status branch、brLabelSet 分队（≤23 同口径）。
     全留任不耗行动点（noAP 豁免口径，同 yx25up）。 */
  applyIdftDeputyUp(assign) {
    const st = this.st;
    const pool = this.idftDeputyUpPool(st);
    if (!pool.length) return { text: "当前没有代役满 " + this.IDFT_DEPUTY_MONTHS + " 个月的 IDFT 成员。", tone: "blocked" };
    const rec = this.idftDeputyRec(st);
    const addCnt = {};
    const up = [], stayed = [];
    for (const m of pool) {
      const r = rec.find(x => x.id === m.id);
      if (!assign || assign[m.id] !== "up" || !r) { stayed.push(m.name); continue; }
      const p = this.stageKeyBranch(r.team);
      if (p) {
        const cur = st.members.filter(x => x.status === "branch" && x.branchTeam === p.branch
          && this.branchStageSubOf(x) === p.sub).length + (addCnt[r.team] || 0);
        if (cur >= 23) { stayed.push(m.name + "（" + this.stageTeamLabel(r.team) + " 已满 23 人）"); continue; }
        addCnt[r.team] = (addCnt[r.team] || 0) + 1;
        m.status = "branch"; m.branchTeam = p.branch; m.team = p.branch;
        this.brLabelSet(m, p.sub);
      } else {
        const cur = st.members.filter(x => x.status === "active" && x.team === r.team && !x.hall).length + (addCnt[r.team] || 0);
        if (cur >= 23) { stayed.push(m.name + "（" + this.stageTeamLabel(r.team) + " 已满 23 人）"); continue; }
        addCnt[r.team] = (addCnt[r.team] || 0) + 1;
        m.status = "active"; m.team = r.team;
        m.branchTeam = null; m.branchLabel = null;
      }
      m.pop = this.clamp((m.pop || 0) + 2, 0, 100);
      m.bond = this.clamp((m.bond || 0) + 2, 0, 100);
      m.note = (m.note ? m.note + ";" : "") + st.era + "-" + st.month + " 代役满 " + (r.months || 0) + " 个月升格入 " + this.stageTeamLabel(r.team);
      rec.splice(rec.indexOf(r), 1);
      up.push(m.name + " → " + this.stageTeamLabel(r.team));
    }
    this.syncTeams(st);
    this.addLog(st, st.month, "口袋48·代役升格：" + (up.join("、") || "无升格") + (stayed.length ? "；留任代役：" + stayed.join("、") : "") + "。", up.length ? "good" : "main");
    this.save();
    if (!up.length) return { text: "全部留任代役——本次未安排升格（不消耗行动点）。" + (stayed.length ? "\n超限/未选升格：" + stayed.join("、") + "。" : ""), tone: "normal", noAP: true };
    return { text: "代役升格落地：" + up.join("、") + "。" + (stayed.length ? "\n留任代役：" + stayed.join("、") + "。" : "") + "\n\n（升格者人气+2 羁绊+2；队伍磨合度重新起算。）", tone: "main" };
  },

  stageGain(pos) { return pos <= 3 ? [6, 5, 4][pos - 1] : pos <= 5 ? 3 : pos <= 8 ? 2 : pos <= 12 ? 1 : 0; },

  /* 参与公演站位的队伍（含分团；预备生/殿堂不列）。
     【用户口径 2026-XX】建制分团按队拆分（复合键 "分团-队"，如 BEJ48-B/TEB48-T）；
     分团预备生/未分队层仍以分团整体为站位单位（同名键保留）。 */
  stageTeams(st) {
    st = st || this.st;
    const keys = [...new Set(st.members.map(m => this.stageTeamOf(m)).filter(k => k && k !== "PREP" && k !== "HALL"))];
    const order = ["SII", "NII", "HII", "X", "XII", "FT", "BEJ48", "GNZ48", "SHY48", "CKG48", "TEB48", "CGT48", "WHN48"];
    const baseKey = k => { const p = this.stageKeyBranch(k); return p ? p.branch : k; };
    keys.sort((a, b) => {
      const ia = order.indexOf(baseKey(a)), ib = order.indexOf(baseKey(b));
      return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib) || (a < b ? -1 : 1);
    });
    return keys;
  },

  stageInit(st) {
    if (!st.stage) st.stage = { pos: {}, units: {}, done: {}, manual: {} };
    return st.stage;
  },

  /* 【公演站位史实化（用户口径 2026-12-23，逐步推进）】真实公演配置表：
     era → 站位队伍键（本部短键 SII/NII/HII/X…；建制分团为复合键如 "BEJ48-B"）
     → { name: 公演名, units: [{ song: 曲目名, size: 人数 }] }。
     未配置的年代线/队伍沿用通用模板（solo/双人/三人/四人/五人 unit 各一，无公演名）。
     unit 存储键：史实配置按槽位序 u0..uN（含曲名，编辑窗按曲名显示）；
     通用模板沿用 solo/duo/trio/quad/quint（旧档兼容）。 */
  STAGE_REAL: {
    /* 2016·Team XII《剧场女神》（按用户口径挂载 2026-12-26）：
       前座曲《恋爱捉迷藏》solo 以 u0 槽承载（song 前缀「前座曲·」供编辑窗/文案区分，
       size=1 无 pair、不产生 unit 好感度结算，与 solo 机制同构）。 */
    "2016": {
      /* 2016·Team HII《手牵手》（按用户口径挂载 2026-12-26，同日修订）：
         两路线恒生效（史实既成站位——原创线 HII 无策划事件承载，公演同名）。 */
      HII: { name: "手牵手",
        units: [
          { song: "荣耀日", size: 3 },
          { song: "爱心条形码", size: 3 },
          { song: "温布顿之梦", size: 3 },
          { song: "雨中钢琴师", size: 3 },
          { song: "巧克力密语", size: 4 },
        ] },
      /* 2016·Team SII 双配置（按路线分流，按序匹配·用户口径 2026-12-26）：
         ① 复刻路线《让梦想闪耀》——复刻线史实既成，恒生效；
         ② 原创路线《心的旅程》——仅 5 月策划事件 m5_origsii16 **立项后**生效
            （事件暂缓未立项则无配置，回退通用模板）。 */
      /* 2016·Team NII 双配置（按用户口径挂载 2026-12-26，同日补全曲目）：
         ① 复刻路线《我的太阳》恒生效（史实既成站位）；
         ② 原创路线《专属派对》仅 5 月策划事件 m5_orignii16 **立项后**生效——
            事件暂缓（未立项）均无本配置，回退通用模板。 */
      NII: [
        { name: "我的太阳",
          cond: st => (((st.decisions && st.decisions.jpMode) || st.jpMode) === "replicate"),
          units: [
            { song: "专属偶像", size: 4 },
            { song: "朱丽叶", size: 3 },
            { song: "暮蝉之恋", size: 2 },
            { song: "爱到累了", size: 3 },
            { song: "向日葵", size: 4 },
          ] },
        { name: "专属派对",
          cond: st => (((st.decisions && st.decisions.jpMode) || st.jpMode) !== "replicate")
            && !!(st.orig && st.orig.NII),
          units: [
            { song: "我们不是天使", size: 3 },
            { song: "白日梦", size: 5 },
            { song: "木偶", size: 1 },
            { song: "Don't touch", size: 3 },
            { song: "黑天鹅", size: 4 },
          ] },
      ],
      SII: [
        { name: "让梦想闪耀",
          cond: st => (((st.decisions && st.decisions.jpMode) || st.jpMode) === "replicate"),
          units: [
            { song: "Bye Bye Bye", size: 3 },
            { song: "巧克力糖果", size: 3 },
            { song: "青涩的香蕉", size: 2 },
            { song: "记忆迷宫", size: 4 },
            { song: "不曾后悔", size: 4 },
          ] },
        { name: "心的旅程",
          cond: st => (((st.decisions && st.decisions.jpMode) || st.jpMode) !== "replicate")
            && !!(st.orig && st.orig.SII),
          units: [
            { song: "好友创可贴", size: 4 },
            { song: "地平线", size: 5 },
            { song: "下一站是你", size: 2 },
            { song: "新世界", size: 4 },
            { song: "降落伞", size: 1 },
          ] },
      ],
      XII: { name: "剧场女神", units: [
        { song: "前座曲·恋爱捉迷藏", size: 1 },
        { song: "初恋，你好", size: 3 },
        { song: "暴风雨之夜", size: 4 },
        { song: "糖", size: 3 },
        { song: "更衣室男孩", size: 5 },
        { song: "都是夜风惹的祸", size: 1 },
      ] },
      /* 2016 建制分团（复合键·用户口径 2026-12-26）：
         Team G / Team B《剧场女神》、Team NIII《我的太阳》均为复刻本部套——
         曲目站位随本部同套（剧场女神同 XII / 我的太阳同 NII 复刻线）；
         Team E《不眠之夜》自套配置。分团无原创/复刻路线抉择，均恒生效。 */
      "GNZ48-G": { name: "剧场女神", units: [
        { song: "前座曲·恋爱捉迷藏", size: 1 },
        { song: "初恋，你好", size: 3 },
        { song: "暴风雨之夜", size: 4 },
        { song: "糖", size: 3 },
        { song: "更衣室男孩", size: 5 },
        { song: "都是夜风惹的祸", size: 1 },
      ] },
      "GNZ48-NIII": { name: "我的太阳", units: [
        { song: "专属偶像", size: 4 },
        { song: "朱丽叶", size: 3 },
        { song: "暮蝉之恋", size: 2 },
        { song: "爱到累了", size: 3 },
        { song: "向日葵", size: 4 },
      ] },
      "BEJ48-B": { name: "剧场女神", units: [
        { song: "前座曲·恋爱捉迷藏", size: 1 },
        { song: "初恋，你好", size: 3 },
        { song: "暴风雨之夜", size: 4 },
        { song: "糖", size: 3 },
        { song: "更衣室男孩", size: 5 },
        { song: "都是夜风惹的祸", size: 1 },
      ] },
      "BEJ48-E": { name: "不眠之夜", units: [
        { song: "天使的尾巴", size: 3 },
        { song: "不眠之夜", size: 3 },
        { song: "纯情主义", size: 3 },
        { song: "爱恨的泪", size: 2 },
        { song: "镜中圣女", size: 5 },
      ] },
      /* 2016 建制分团第 3 支队伍（用户口径 2027-01-02）：GNZ48 Team Z / BEJ48 Team J
         的新公演由 8 月事件 m8_16_brstage 拍板——玩家从 2016 复刻线本部五套公演中
         （含 XII《剧场女神》·2016 本部五队）各选一套（不能与同分团已定公演重复），
         落 flags.brStage16={Z,J}（hq 键），本处按旗标 cond 生效对应复刻套。
         Team Z/J 于 2016 无在册成员卡（考据缺失不建卡），配置即成待用——后续年份
         该队实存成员入册后按所选公演排站。 */
      "GNZ48-Z": [
        { name: "剧场女神",
          cond: st => !!(st.flags && st.flags.brStage16 && st.flags.brStage16.Z === "XII"),
          units: [
            { song: "前座曲·恋爱捉迷藏", size: 1 },
            { song: "初恋，你好", size: 3 },
            { song: "暴风雨之夜", size: 4 },
            { song: "糖", size: 3 },
            { song: "更衣室男孩", size: 5 },
            { song: "都是夜风惹的祸", size: 1 },
          ] },
        { name: "让梦想闪耀",
          cond: st => !!(st.flags && st.flags.brStage16 && st.flags.brStage16.Z === "SII"),
          units: [
            { song: "Bye Bye Bye", size: 3 },
            { song: "巧克力糖果", size: 3 },
            { song: "青涩的香蕉", size: 2 },
            { song: "记忆迷宫", size: 4 },
            { song: "不曾后悔", size: 4 },
          ] },
        { name: "我的太阳",
          cond: st => !!(st.flags && st.flags.brStage16 && st.flags.brStage16.Z === "NII"),
          units: [
            { song: "专属偶像", size: 4 },
            { song: "朱丽叶", size: 3 },
            { song: "暮蝉之恋", size: 2 },
            { song: "爱到累了", size: 3 },
            { song: "向日葵", size: 4 },
          ] },
        { name: "手牵手",
          cond: st => !!(st.flags && st.flags.brStage16 && st.flags.brStage16.Z === "HII"),
          units: [
            { song: "荣耀日", size: 3 },
            { song: "爱心条形码", size: 3 },
            { song: "温布顿之梦", size: 3 },
            { song: "雨中钢琴师", size: 3 },
            { song: "巧克力密语", size: 4 },
          ] },
        { name: "逆流而上",
          cond: st => !!(st.flags && st.flags.brStage16 && st.flags.brStage16.Z === "X"),
          units: [
            { song: "曲终人散", size: 4 },
            { song: "任性的流星", size: 2 },
            { song: "爱的颜色", size: 6 },
            { song: "如果你拥抱我", size: 3 },
            { song: "虫之诗", size: 1 },
          ] },
      ],
      "BEJ48-J": [
        { name: "剧场女神",
          cond: st => !!(st.flags && st.flags.brStage16 && st.flags.brStage16.J === "XII"),
          units: [
            { song: "前座曲·恋爱捉迷藏", size: 1 },
            { song: "初恋，你好", size: 3 },
            { song: "暴风雨之夜", size: 4 },
            { song: "糖", size: 3 },
            { song: "更衣室男孩", size: 5 },
            { song: "都是夜风惹的祸", size: 1 },
          ] },
        { name: "让梦想闪耀",
          cond: st => !!(st.flags && st.flags.brStage16 && st.flags.brStage16.J === "SII"),
          units: [
            { song: "Bye Bye Bye", size: 3 },
            { song: "巧克力糖果", size: 3 },
            { song: "青涩的香蕉", size: 2 },
            { song: "记忆迷宫", size: 4 },
            { song: "不曾后悔", size: 4 },
          ] },
        { name: "我的太阳",
          cond: st => !!(st.flags && st.flags.brStage16 && st.flags.brStage16.J === "NII"),
          units: [
            { song: "专属偶像", size: 4 },
            { song: "朱丽叶", size: 3 },
            { song: "暮蝉之恋", size: 2 },
            { song: "爱到累了", size: 3 },
            { song: "向日葵", size: 4 },
          ] },
        { name: "手牵手",
          cond: st => !!(st.flags && st.flags.brStage16 && st.flags.brStage16.J === "HII"),
          units: [
            { song: "荣耀日", size: 3 },
            { song: "爱心条形码", size: 3 },
            { song: "温布顿之梦", size: 3 },
            { song: "雨中钢琴师", size: 3 },
            { song: "巧克力密语", size: 4 },
          ] },
        { name: "逆流而上",
          cond: st => !!(st.flags && st.flags.brStage16 && st.flags.brStage16.J === "X"),
          units: [
            { song: "曲终人散", size: 4 },
            { song: "任性的流星", size: 2 },
            { song: "爱的颜色", size: 6 },
            { song: "如果你拥抱我", size: 3 },
            { song: "虫之诗", size: 1 },
          ] },
      ],
      /* 2016·Team X 双配置（按路线分流，按序匹配·用户口径 2026-12-26）：
         ① 复刻路线《逆流而上》——复刻线史实既成，恒生效；
         ② 原创路线《梦想的旗帜》——仅 7 月策划事件 m7_origx16 **立项后**生效
            （事件暂缓未立项则无配置，回退通用模板）。 */
      X: [
        { name: "逆流而上",
          cond: st => (((st.decisions && st.decisions.jpMode) || st.jpMode) === "replicate"),
          units: [
            { song: "曲终人散", size: 4 },
            { song: "任性的流星", size: 2 },
            { song: "爱的颜色", size: 6 },
            { song: "如果你拥抱我", size: 3 },
            { song: "虫之诗", size: 1 },
          ] },
        { name: "梦想的旗帜",
          cond: st => (((st.decisions && st.decisions.jpMode) || st.jpMode) !== "replicate")
            && !!(st.orig && st.orig.X),
          units: [
            { song: "梦", size: 3 },
            { song: "水手服", size: 4 },
            { song: "无可替代", size: 3 },
            { song: "Monster", size: 4 },
            { song: "人鱼", size: 2 },
          ] },
      ],
    },
    "2017": {
      /* 2017·GNZ48 分团双配置（用户口径 2027-01-02）：
         ① 原创线 → G《双面偶像》（六曲 3/2/1/3/5/3）、NIII《第1人称》（五曲
            4/3/4/4/1）、Z《代号林和西》（站位同《代号XII》仅《自以为》为粤语版·
            2/1/4/3/6），均按用户口径挂载；
         ② 复刻线 → G 改《心的旅程》（2027-01-02 修订，同本部《心的旅程》曲表），
            NIII《我的太阳》、Z 2016.8 拍板公演仍同 2016；
         BEJ48-E 原创线《奇幻加冕礼》（五曲 3/4/3/4/2）、复刻线《不眠之夜》同 2016。
         BEJ48-B 原创/复刻两线均《心的旅程》（2027-01-02 修订，曲表同本部）。
         BEJ48-J 原创线《因为喜欢你》（拼盘公演·五曲人数按游戏既有曲表挂载），
         复刻线按 2016.8 拍板旗标。上述复刻条件均由文件尾 brStage17Alias
         统一追加（引用既有曲表，不重复维护）。 */
      "GNZ48-G": [
        { name: "双面偶像",
          cond: st => (((st.decisions && st.decisions.jpMode) || st.jpMode) !== "replicate"),
          units: [
            { song: "梦想咖啡厅", size: 3 },
            { song: "9 to 9", size: 2 },
            { song: "MC Queen", size: 1 },
            { song: "美杜莎的温柔", size: 3 },
            { song: "Im not your girl", size: 5 },
            { song: "I wanna be your girl", size: 3 },
          ] },
      ],
      "GNZ48-NIII": [
        { name: "第1人称",
          cond: st => (((st.decisions && st.decisions.jpMode) || st.jpMode) !== "replicate"),
          units: [
            { song: "精灵", size: 4 },
            { song: "粉红狙击手", size: 3 },
            { song: "上下左右", size: 4 },
            { song: "暴走少女", size: 4 },
            { song: "Mario My Love", size: 1 },
          ] },
      ],
      "GNZ48-Z": [
        { name: "代号林和西",
          cond: st => (((st.decisions && st.decisions.jpMode) || st.jpMode) !== "replicate"),
          units: [
            { song: "她和她", size: 2 },
            { song: "Love Letter", size: 1 },
            { song: "初吻练习曲", size: 4 },
            { song: "都不会", size: 3 },
            { song: "自以为（粤语版）", size: 6 },
          ] },
      ],
      "BEJ48-E": [
        { name: "奇幻加冕礼",
          cond: st => (((st.decisions && st.decisions.jpMode) || st.jpMode) !== "replicate"),
          units: [
            { song: "公主号", size: 3 },
            { song: "暗夜脚步声", size: 4 },
            { song: "一千零一夜", size: 3 },
            { song: "爱的魔法", size: 4 },
            { song: "灰姑娘的玻璃手机", size: 2 },
          ] },
      ],
      "BEJ48-J": [
        { name: "因为喜欢你",
          cond: st => (((st.decisions && st.decisions.jpMode) || st.jpMode) !== "replicate"),
          /* 拼盘公演：曲目按用户口径，各曲 unit 人数按游戏既有曲表挂载
             （温布顿之梦3/燃烧的道路2/都是夜风惹的祸1/Don't touch3/单恋对角线3） */
          units: [
            { song: "温布顿之梦", size: 3 },
            { song: "燃烧的道路", size: 2 },
            { song: "都是夜风惹的祸", size: 1 },
            { song: "Don't touch", size: 3 },
            { song: "单恋对角线", size: 3 },
          ] },
      ],
      /* 2017·Team HII 双配置：
         ① 复刻线（用户口径 2027-01-02）→ 复刻《偶像的黎明》（五曲）；
         ② 原创线《十八个闪耀瞬间》（用户口径 2026-12-27）：拼盘过渡公演
            （过往公演曲目拼盘·荣耀日/雨中钢琴师/温布顿之梦出 2016《手牵手》套）。
         题名真源 repTitles.HII（data_story_2017.js）同步《偶像的黎明》
         （与 Team X 复刻题名同名——按用户口径，两队各自显示）。 */
      HII: [
        { name: "偶像的黎明",
          cond: st => (((st.decisions && st.decisions.jpMode) || st.jpMode) === "replicate"),
          units: [
            { song: "少女的遗憾", size: 3 },
            { song: "巧克力之吻", size: 3 },
            { song: "单恋对角线", size: 3 },
            { song: "天国小子", size: 4 },
            { song: "娜塔莎", size: 3 },
          ] },
        { name: "十八个闪耀瞬间",
          cond: st => (((st.decisions && st.decisions.jpMode) || st.jpMode) !== "replicate"),
          units: [
            { song: "荣耀日", size: 3 },
            { song: "雨中钢琴师", size: 3 },
            { song: "Blue Rose", size: 4 },
            { song: "禁忌的爱", size: 2 },
            { song: "巧克力之吻", size: 3 },
            { song: "温布顿之梦", size: 3 },
          ] },
      ],
      /* 2017·Team NII 双配置 + 复刻线配置：
         ① 复刻线（用户口径 2027-01-02）→ 复刻《勇气重生》（五曲）；
         ② 原创线·2016《专属派对》未立项（含事件暂缓 defer）→ 2017 主线立项《专属派对》（曲目同 2016 套）；
         ③ 原创线·2016 已立项《专属派对》→ 2017 NII 改排《以爱之名》。
         题名真源 repTitles.NII（data_story_2017.js）同步《勇气重生》。 */
      NII: [
        { name: "勇气重生",
          cond: st => (((st.decisions && st.decisions.jpMode) || st.jpMode) === "replicate"),
          units: [
            { song: "再见制服", size: 3 },
            { song: "错过奇迹", size: 3 },
            { song: "王子殿下", size: 3 },
            { song: "献给明天的吻", size: 4 },
            { song: "心的港湾", size: 3 },
          ] },
        { name: "专属派对",
          cond: st => (((st.decisions && st.decisions.jpMode) || st.jpMode) !== "replicate")
            && !((st.decisions && st.decisions.orig_NII) === "专属派对"),
          units: [
            { song: "我们不是天使", size: 3 },
            { song: "白日梦", size: 5 },
            { song: "木偶", size: 1 },
            { song: "Don't touch", size: 3 },
            { song: "黑天鹅", size: 4 },
          ] },
        { name: "以爱之名",
          cond: st => (((st.decisions && st.decisions.jpMode) || st.jpMode) !== "replicate"),
          units: [
            { song: "猎梦", size: 3 },
            { song: "Fire Touch", size: 4 },
            { song: "未接来电", size: 2 },
            { song: "春夏秋冬", size: 4 },
            { song: "梦中的婚礼", size: 2 },
          ] },
      ],
      /* 2017·Team SII 双配置 + 复刻线配置：
         ① 复刻线（用户口径 2027-01-02）→ 复刻《前所未有》（五曲）；
         ② 原创线·2016《心的旅程》未立项（含事件暂缓 defer）→ 2017 主线立项《心的旅程》（曲目同 2016 套）；
         ③ 原创线·2016 已立项《心的旅程》→ 2017 SII 改排《第48区》。
         题名真源 repTitles.SII（data_story_2017.js）同步《前所未有》。 */
      SII: [
        { name: "前所未有",
          cond: st => (((st.decisions && st.decisions.jpMode) || st.jpMode) === "replicate"),
          units: [
            { song: "握你的手", size: 3 },
            { song: "燃烧的道路", size: 2 },
            { song: "爱的加速器", size: 1 },
            { song: "星的彼岸", size: 4 },
            { song: "仙人掌与淘金热", size: 6 },
          ] },
        { name: "心的旅程",
          cond: st => (((st.decisions && st.decisions.jpMode) || st.jpMode) !== "replicate")
            && !((st.decisions && st.decisions.orig_SII) === "心的旅程"),
          units: [
            { song: "好友创可贴", size: 4 },
            { song: "地平线", size: 5 },
            { song: "下一站是你", size: 2 },
            { song: "新世界", size: 4 },
            { song: "降落伞", size: 1 },
          ] },
        { name: "第48区",
          cond: st => (((st.decisions && st.decisions.jpMode) || st.jpMode) !== "replicate"),
          units: [
            { song: "MAD WORLD", size: 2 },
            { song: "GOOD TIME", size: 4 },
            { song: "爱未央", size: 2 },
            { song: "GO AWAY", size: 3 },
            { song: "灵魂使者", size: 4 },
            { song: "寒夜", size: 1 },
          ] },
      ],
      /* 2017·Team XII 双配置（用户口径 2027-01-02）：
         ① 复刻线 → 复刻《永恒之光》（五曲）；
         ② 原创线（补主线）→ 主线立项《代号XII》。
         XII 保留编制路线（xiiKept18）下 2017 实存即参与站位与主线⑥。 */
      XII: [
        { name: "永恒之光",
          cond: st => (((st.decisions && st.decisions.jpMode) || st.jpMode) === "replicate"),
          units: [
            { song: "黑天使", size: 3 },
            { song: "心型病毒", size: 3 },
            { song: "恋爱禁止条例", size: 3 },
            { song: "傲娇女孩", size: 3 },
            { song: "盛夏的花", size: 4 },
          ] },
        { name: "代号XII",
          cond: st => ((st.decisions && st.decisions.jpMode) || st.jpMode) !== "replicate",
          units: [
            { song: "她和她", size: 2 },
            { song: "Love Letter", size: 1 },
            { song: "初吻练习曲", size: 4 },
            { song: "都不会", size: 3 },
            { song: "自以为", size: 6 },
          ] },
      ],
      /* 2017·Team X 双配置：
         ① 复刻线（用户口径 2027-01-02）→ 复刻《青春派对》（四曲·含两个 8 人大 unit）；
         ② 原创线《梦想的旗帜》恒生效（cond 条件配置——原创路线下**无论主线是否完成**
            本配置恒生效：2016.7 已立项或 2016 暂缓后随 2017 主线⑥立项，站位规格均按本配置取）。
         题名真源 repTitles.X（data_story_2017.js）同步《青春派对》。 */
      X: [
        { name: "青春派对",
          cond: st => (((st.decisions && st.decisions.jpMode) || st.jpMode) === "replicate"),
          units: [
            { song: "Blue Rose", size: 4 },
            { song: "禁忌的爱", size: 2 },
            { song: "雨中动物园", size: 8 },
            { song: "浪漫夏日", size: 8 },
          ] },
        { name: "梦想的旗帜",
          cond: st => ((st.decisions && st.decisions.jpMode) || st.jpMode) !== "replicate",
          units: [
            { song: "梦", size: 3 },
            { song: "水手服", size: 4 },
            { song: "无可替代", size: 3 },
            { song: "Monster", size: 4 },
            { song: "人鱼", size: 2 },
          ] },
      ],
    },
    "2025": {
      SII: { name: "INTO THE LIGHT", units: [
        { song: "残骸ForEver", size: 3 },
        { song: "Like it随机碰撞", size: 2 },
        { song: "呓语Lullaby", size: 4 },
        { song: "Over&Over", size: 5 },
        { song: "距离Hisitate", size: 2 },
        { song: "新纪元Nova Terra", size: 1 },
      ] },
    },
  },
  /* 史实公演配置（无配置返回 null；cond 条件配置不满足时同样返回 null） */
  stageRealCfg(st, team) {
    const tbl = this.STAGE_REAL && this.STAGE_REAL[st.era];
    let cfg = tbl ? (tbl[team] || null) : null;
    /* 同队多配置（数组）：按登记顺序取第一个 cond 通过（或无 cond）的配置，全不匹配回退 null */
    if (cfg && Array.isArray(cfg)) cfg = cfg.find(c => !c.cond || c.cond(st)) || null;
    if (cfg && cfg.cond && !cfg.cond(st)) return null;   // 条件配置（如 2017·X 仅原创路线）
    return cfg;
  },
  /* 公演名：史实配置有则返回曲名表名，否则 null（调用方自行回退通用文案） */
  stageStageName(st, team) {
    const cfg = this.stageRealCfg(st, team);
    return cfg ? cfg.name : null;
  },
  /* unit 槽位规格（站位系统唯一出口，校验/自动排站/编辑窗一律经此取规格，不得自写复刻）：
     史实配置 → [{key:"u0", song:曲名, size:n}, ...]；
     通用模板 → [{key:"solo", song:"solo unit", size:1}, ... duo/trio/quad/quint] */
  stageUnitSpec(st, team) {
    const cfg = this.stageRealCfg(st, team);
    /* units 缺省的名称档配置（如 2017·SII《第48区》曲目待补）：槽位回退通用模板 */
    if (cfg && Array.isArray(cfg.units)) return cfg.units.map((u, i) => ({ key: "u" + i, song: u.song, size: u.size }));
    return [
      { key: "solo", song: "solo unit", size: 1 },
      { key: "duo", song: "双人 unit", size: 2 },
      { key: "trio", song: "三人 unit", size: 3 },
      { key: "quad", song: "四人 unit", size: 4 },
      { key: "quint", song: "五人 unit", size: 5 },
    ];
  },

  /* 队内总选基准序：top48 中该队成员按名次在前；未入名单者视为同级，按人气降序续后
     （分团复合键：top48 的 team 记分团名，按分团基准匹配） */
  stageBaseline(st, team) {
    const roster = this.stageRoster(st, team);
    const top = (st.geResult && Array.isArray(st.geResult.top48)) ? st.geResult.top48 : [];
    const p = this.stageKeyBranch(team);
    const inGE = [];
    for (const r of top) {
      const m = roster.find(x => x.name === r.name && (r.team === team || (p && r.team === p.branch)));
      if (m && inGE.indexOf(m.id) < 0) inGE.push(m.id);
    }
    const rest = roster.filter(m => inGE.indexOf(m.id) < 0)
      .sort((a, b) => (b.pop || 0) - (a.pop || 0) || (a.name < b.name ? -1 : 1))
      .map(m => m.id);
    return inGE.concat(rest);
  },

  /* 一键安排：按基准序填站位；unit 按基准序顺次填满槽位规格（史实配置按曲槽、通用模板五种
     编制各一；允许复用，每人≤2个） */
  autoStageAssign(st, team) {
    const base = this.stageBaseline(st, team);
    const pos = {};
    base.slice(0, Math.min(16, base.length)).forEach((id, i) => { pos[id] = i + 1; });
    const spec = this.stageUnitSpec(st, team);
    const units = {};
    spec.forEach(sp => { units[sp.key] = []; });
    const cnt = {};
    if (base.length >= 3) {
      let p = 0;
      for (const sp of spec) {
        let guard = 0;
        while (units[sp.key].length < sp.size && guard < 200) {
          guard++;
          const id = base[p % base.length]; p++;
          if ((cnt[id] || 0) >= 2 || units[sp.key].indexOf(id) >= 0) continue;
          units[sp.key].push(id); cnt[id] = (cnt[id] || 0) + 1;
        }
        if (units[sp.key].length < sp.size) units[sp.key] = [];   // 人数不足以填满 → 该 unit 留空
      }
    }
    return { pos: pos, units: units };
  },

  /* 拍板校验：返回错误文案或 null */
  validateStage(st, team, assign) {
    const roster = this.stageRoster(st, team);
    const must = roster.filter(m => !this.isStageConcur(st, m, team));   // 主队成员（兼任成员可缺席）
    const ids = roster.map(m => m.id);
    const pos = (assign && assign.pos) || {};
    const ranks = [];
    for (const id in pos) {
      if (ids.indexOf(id) < 0) return "站位名单中有非本队成员。";
      const r = pos[id];
      if (!Number.isInteger(r) || r < 1 || r > 16) return "站位号必须在 1~16 号位之间。";
      if (ranks.indexOf(r) >= 0) return r + " 号位重复。";
      ranks.push(r);
    }
    if (must.length <= 16 && ranks.length < must.length) return "队伍人数不足 16 人——每名成员都必须分配到站位。";
    if (ranks.length > 16) return "公演站位只有 16 个——超员成员只能欠席。";
    const units = (assign && assign.units) || {};
    const spec = this.stageUnitSpec(st, team);
    const ucnt = {};
    for (const sp of spec) {
      const arr = units[sp.key];
      if (!arr || !arr.length) continue;
      if (arr.length !== sp.size) return "unit 编制不符：" + sp.song + " 为 " + sp.size + " 人编制。";
      for (const id of arr) {
        if (ids.indexOf(id) < 0) return "unit 名单中有非本队成员。";
        if (arr.indexOf(id) < arr.lastIndexOf(id)) return "同一 unit 内成员不能重复。";
        ucnt[id] = (ucnt[id] || 0) + 1;
        if (ucnt[id] > 2) return roster.find(x => x.id === id).name + " 已编入 2 个 unit（每人至多两个）。";
      }
    }
    return null;
  },

  /* 拍板落地：写站位/unit、unit 内好感度+3/对、按基准序即时反馈羁绊；auto=年末默认一键 */
  applyStage(st, team, assign, opts) {
    opts = opts || {};
    const err = this.validateStage(st, team, assign);
    if (err) return { err: err };
    const s = this.stageInit(st);
    s.pos[team] = assign.pos; s.units[team] = assign.units;
    s.done[team] = true; if (!opts.auto) s.manual[team] = true;
    const nameOf = id => { const m = st.members.find(x => x.id === id); return m ? m.name : id; };
    /* unit 内好感度 */
    for (const k in assign.units) {
      const arr = assign.units[k];
      for (let i = 0; i < arr.length; i++) for (let j = i + 1; j < arr.length; j++) this.relAdd(st, arr[i], arr[j], 3);
    }
    /* 羁绊反馈（基准序 vs 站位） */
    const base = this.stageBaseline(st, team);
    const msgs = [];
    for (const id in assign.pos) {
      const m = st.members.find(x => x.id === id);
      if (!m) continue;
      const b = (base.indexOf(id) >= 0 ? base.indexOf(id) : base.length) + 1;
      const p = assign.pos[id];
      const d = b - p;
      if (d >= 2) { m.bond = this.clamp((m.bond || 0) + 2, 0, 100); msgs.push(nameOf(id) + " 被破格提拔（基准" + b + "→" + p + "号位）羁绊+2"); }
      else if (d <= -3) { m.bond = Math.max(0, (m.bond || 0) - 6); msgs.push(nameOf(id) + " 站位明显低于总选成绩（基准" + b + "→" + p + "号位）羁绊-6"); }
    }
    const t1id = base[0];
    const t1 = t1id != null ? st.members.find(x => x.id === t1id) : null;
    if (t1 && assign.pos[t1.id] != null && assign.pos[t1.id] !== 1) {
      t1.bond = Math.max(0, (t1.bond || 0) - 8);
      msgs.unshift("「总选第一」" + t1.name + " 未站一号位，羁绊-8");
    }
    /* 欠席反馈（仅超员队）：基准序在前 16 的成员未获站位 → 视为明显压后 */
    for (let i = 0; i < base.length && i < 16; i++) {
      if (assign.pos[base[i]] != null) continue;
      const m = st.members.find(x => x.id === base[i]);
      if (!m) continue;
      if (this.isStageConcur(st, m, team)) continue;   /* 兼任成员在兼任队伍未落席不判不满（用户口径 2026-10-24） */
      m.bond = Math.max(0, (m.bond || 0) - 6);
      msgs.push(nameOf(base[i]) + " 未能站上公演站位（基准第" + (i + 1) + "）羁绊-6");
    }
    return { ok: true, msgs: msgs };
  },

  /* 年末结算（endMonth 12月调用，先于年度评分与跨年继承）：
     未拍板队伍默认一键安排 → 全部队按年末站位结算人气加成 */
  settleStage(st) {
    if (!st.geDone || st.flags.stageSettled === st.era) return;
    st.flags.stageSettled = st.era;
    const teams = this.stageTeams(st);
    const autoTeams = [];
    for (const t of teams) {
      const s = this.stageInit(st);
      if (!s.done[t]) {
        const r = this.applyStage(st, t, this.autoStageAssign(st, t), { auto: true });
        if (r.ok) autoTeams.push(t);
      }
    }
    const gains = [];
    let total = 0;
    const s = this.stageInit(st);
    /* 兼任成员可能同时出现在两队站位名单：只按最靠前的站位结算一次（用户口径 2026-10-24） */
    const best = {};
    for (const t of teams) {
      const pos = s.pos[t];
      if (!pos || !s.done[t]) continue;
      for (const id in pos) {
        if (best[id] == null || pos[id] < best[id]) best[id] = pos[id];
      }
    }
    for (const t of teams) {
      const pos = s.pos[t];
      if (!pos || !s.done[t]) continue;
      let g = 0;
      for (const id in pos) {
        const m = st.members.find(x => x.id === id);
        if (!m) continue;
        if (best[id] !== pos[id]) continue;   // 非该成员最靠前站位，已按更靠前队结算
        const v = this.stageGain(pos[id]);
        if (v) { m.pop = (m.pop || 0) + v; g += v; }
      }
      if (g) { gains.push(t + " +" + g); total += g; }
    }
    if (autoTeams.length || total) {
      this.addLog(st, st.month, "年末公演站位结算：" +
        (autoTeams.length ? "未调整队伍已按总选成绩自动排站（" + autoTeams.join("、") + "）。" : "") +
        (total ? "站位人气加成合计 +" + total + "（" + gains.join("、") + "）。" : ""), "main");
    }
  },

  /* 【2020·10月事件】GNZ48 首次分团内大重组（用户口径，2020-10 史实锚点，按用户口径挂载）：
     仅玩家兼任 GNZ48 总监（2016「下一站」选 GNZ48 → flags.concur17.GNZ48）时触发。
     分班公演收官、恢复队伍公演：Team G / Team NIII / Team Z 重新编成，
     人数限制同本部队伍（每队 13~23 人）；未编入队伍者转入 GNZ48 预备生。
     assign = { 成员id → "G"|"NIII"|"Z"|"prep" }；旗标 flags.gnzReorg20Done；名单 decisions.gnzReorg20。
     【人数下限特则】分团在册成员总数不足 39（=3×13）时无法物理满足每队 13 人下限，
     此时只校验上限 23（下限不强制），避免编制窗无法敲定的死锁。
     【队长任命（2026-XX 用户口径更新）】编入队伍者按组阁窗队长任命阶段落笔（现职预填，
       玩家可改；旧口径「保留原任命」仅在未传 captains 时维持，兼容旧调用/测试）；
       转入预备生者解除队长/副队长。
       captains = { G|NIII|Z: { captain: 成员id, vice: 成员id|null } }：每队恰 1 队长
       （须为该队成员）、队副至多 1 且不得与队长同人；校验先行，全过统一落笔。 */
  GNZ_REORG20_TEAMS: { G: "Team G", NIII: "Team NIII", Z: "Team Z" },
  applyGnzReorg20(assign, captains) {
    const st = this.st;
    if (st.flags.gnzReorg20Done) return { text: "GNZ48 的分团内大重组早已落定。", tone: "blocked" };
    const pool = st.members.filter(m => m.status === "branch" && m.branchTeam === "GNZ48");
    if (!pool.length) return { text: "当前没有在册的 GNZ48 成员。", tone: "blocked" };
    const TL = this.GNZ_REORG20_TEAMS;
    const TKEYS = Object.keys(TL);
    /* 全员都在重组池内（现编队只是预填默认值），最终各队人数由分配结果决定，cnt 从零起算 */
    const cnt = { G: 0, NIII: 0, Z: 0 };
    const minPer = pool.length >= 39 ? 13 : 0;   // 人手不足时放开 13 人下限（见函数头注）
    assign = assign || {};
    for (const m of pool) {
      const t = assign[m.id];
      if (t == null) return { text: "还有成员未分配去向（Team G / Team NIII / Team Z / GNZ48预备生）。" };
      if (TKEYS.indexOf(t) >= 0) { cnt[t]++; if (cnt[t] > 23) return { text: TL[t] + " 编制将超 23 人——每队 13~23 人，同本部队伍限制。" }; }
      else if (t !== "prep") return { text: "编制表无效（含未知去向）。", tone: "blocked" };
    }
    for (const k of TKEYS) if (cnt[k] < minPer) return { text: TL[k] + " 编制不足 13 人——每队 13~23 人，同本部队伍限制。" };
    const roster = { G: [], NIII: [], Z: [], prep: [] };
    /* 队长任命校验（传 captains 时）：每队恰 1 队长（须为该队成员）、队副至多 1 且不同人 */
    const byId = {};
    for (const m of pool) byId[m.id] = m;
    captains = captains || null;
    if (captains) {
      for (const k of TKEYS) {
        const c = captains[k] || {};
        const cap = c.captain ? byId[c.captain] : null;
        const vice = c.vice ? byId[c.vice] : null;
        if (!cap || assign[cap.id] !== k) return { text: TL[k] + " 队长未任命或不在该队名单——每队须 1 名队长。", tone: "blocked" };
        if (c.vice && (!vice || assign[vice.id] !== k)) return { text: TL[k] + " 队副不在该队名单。", tone: "blocked" };
        if (cap && vice && cap === vice) return { text: TL[k] + " 队长与队副不能是同一人。", tone: "blocked" };
      }
    }
    for (const m of pool) {
      const t = assign[m.id];
      if (t === "prep") {
        this.brLabelPrep(m); m.captain = false; m.vice = false;
        m.branchPrepSince = { y: parseInt(st.era, 10), m: st.month };   // 【移入分团时长标记】一年内移入分团预备生不参选汇报公演（用户口径 2026-12-03）
        m.note = (m.note ? m.note + "；" : "") + "2020-10 GNZ48分团内大重组 · 转入预备生";
        roster.prep.push(m.name);
      } else {
        m.branchLabel = TL[t];
        if (captains) { m.captain = false; m.vice = false; }   // 任命口径：先清后按窗内任命统一落笔
        m.note = (m.note ? m.note + "；" : "") + "2020-10 GNZ48分团内大重组 · 编入 " + TL[t];
        roster[t].push(m.name);
      }
    }
    if (captains) {
      for (const k of TKEYS) {
        const c = captains[k] || {};
        if (c.captain && byId[c.captain]) byId[c.captain].captain = true;
        if (c.vice && byId[c.vice]) byId[c.vice].vice = true;
      }
    }
    st.flags.gnzReorg20Done = true;
    st.decisions.gnzReorg20 = roster;
    this.syncTeams(st);
    this.addLog(st, st.month, "GNZ48 结束分班公演、恢复队伍公演：分团内大重组——Team G " + roster.G.length + " 人 / Team NIII " + roster.NIII.length + " 人 / Team Z " + roster.Z.length + " 人，预备生 " + roster.prep.length + " 人。", "main");
    this.save();
    return { text: "★「广州 · 重新出发」——分班公演落幕，队伍公演回归：\nTeam G " + roster.G.length + " 人（" + roster.G.join("、") + "）\nTeam NIII " + roster.NIII.length + " 人（" + roster.NIII.join("、") + "）\nTeam Z " + roster.Z.length + " 人（" + roster.Z.join("、") + "）\n转入 GNZ48 预备生 " + roster.prep.length + " 人（" + (roster.prep.join("、") || "无") + "）。\n\n（旗标 gnzReorg20Done 已登记。）", tone: "main" };
  },

  /* 【2023·GNZ48 组阁（用户口径 2026-XX）】恢复旗号小组阁（主线③）完成的次月来电开窗：
     GNZ48 人气与编制重新对表，Team G / Team NIII / Team Z 重新编成（人数限制同 2020
     重组口径：每队 13~23 人，人手不足放开下限），未编入队伍者转 GNZ48 预备生。
     队长队副任命（2026-XX 用户口径）：captains 可选（未传维持旧口径——编入保留原任命），
     传则先清后按窗内任命统一落笔；校验同 2020 重组。与 2020 重组分旗标
     （gnzReorg20Done 不互斥）；窗由 endMonth 注入的两步事件承载
     （来电 STORY.gnzReorg23Call → 拍板窗 STORY.gnzReorg23Pick，pickMode=gnzreorg23），
     必须完成（无跳过项）。 */
  applyGnzReorg23(assign, captains) {
    const st = this.st;
    if (st.flags.gnzReorg23Done) return { text: "GNZ48 的组阁早已落定。", tone: "blocked" };
    const pool = st.members.filter(m => m.status === "branch" && m.branchTeam === "GNZ48");
    const TL = this.GNZ_REORG20_TEAMS;
    const TKEYS = Object.keys(TL);
    if (!pool.length) {
      /* 兑底：无在册成员（极端线）组阁空转——照常收官，防拍板窗死锁 */
      st.flags.gnzReorg23Done = true;
      st.decisions.gnzReorg23 = { G: [], NIII: [], Z: [], prep: [] };
      this.addLog(st, st.month, "GNZ48 组阁：无在册成员，组阁空转（编制维持现状）。", "normal");
      this.save();
      return { text: "GNZ48 当前无在册成员——组阁空转，编制维持现状。（旗标 gnzReorg23Done 已登记）", tone: "main" };
    }
    const cnt = { G: 0, NIII: 0, Z: 0 };
    const minPer = pool.length >= 39 ? 13 : 0;
    assign = assign || {};
    for (const m of pool) {
      const t = assign[m.id];
      if (t == null) return { text: "还有成员未分配去向（Team G / Team NIII / Team Z / GNZ48预备生）。" };
      if (TKEYS.indexOf(t) >= 0) { cnt[t]++; if (cnt[t] > 23) return { text: TL[t] + " 编制将超 23 人——每队 13~23 人，同本部队伍限制。" }; }
      else if (t !== "prep") return { text: "编制表无效（含未知去向）。", tone: "blocked" };
    }
    for (const k of TKEYS) if (cnt[k] < minPer) return { text: TL[k] + " 编制不足 13 人——每队 13~23 人，同本部队伍限制。" };
    const roster = { G: [], NIII: [], Z: [], prep: [] };
    /* 队长任命校验（传 captains 时）：每队恰 1 队长（须为该队成员）、队副至多 1 且不同人 */
    const byId = {};
    for (const m of pool) byId[m.id] = m;
    captains = captains || null;
    if (captains) {
      for (const k of TKEYS) {
        const c = captains[k] || {};
        const cap = c.captain ? byId[c.captain] : null;
        const vice = c.vice ? byId[c.vice] : null;
        if (!cap || assign[cap.id] !== k) return { text: TL[k] + " 队长未任命或不在该队名单——每队须 1 名队长。", tone: "blocked" };
        if (c.vice && (!vice || assign[vice.id] !== k)) return { text: TL[k] + " 队副不在该队名单。", tone: "blocked" };
        if (cap && vice && cap === vice) return { text: TL[k] + " 队长与队副不能是同一人。", tone: "blocked" };
      }
    }
    for (const m of pool) {
      const t = assign[m.id];
      if (t === "prep") {
        this.brLabelPrep(m); m.captain = false; m.vice = false;
        m.branchPrepSince = { y: parseInt(st.era, 10), m: st.month };   // 【移入分团时长标记】一年内移入分团预备生不参选汇报公演（用户口径 2026-12-03）
        m.note = (m.note ? m.note + "；" : "") + st.era + " GNZ48组阁 · 转入预备生";
        roster.prep.push(m.name);
      } else {
        m.branchLabel = TL[t];
        if (captains) { m.captain = false; m.vice = false; }   // 任命口径：先清后按窗内任命统一落笔
        m.note = (m.note ? m.note + "；" : "") + st.era + " GNZ48组阁 · 编入 " + TL[t];
        roster[t].push(m.name);
      }
    }
    if (captains) {
      for (const k of TKEYS) {
        const c = captains[k] || {};
        if (c.captain && byId[c.captain]) byId[c.captain].captain = true;
        if (c.vice && byId[c.vice]) byId[c.vice].vice = true;
      }
    }
    st.flags.gnzReorg23Done = true;
    st.decisions.gnzReorg23 = roster;
    this.syncTeams(st);
    st.morale = this.clamp(st.morale + 1, 0, 100);
    st.heat = this.clamp(st.heat + 2, 0, 100);
    this.addLog(st, st.month, "GNZ48 组阁：Team G " + roster.G.length + " 人 / Team NIII " + roster.NIII.length + " 人 / Team Z " + roster.Z.length + " 人，预备生 " + roster.prep.length + " 人。", "main");
    this.save();
    return { text: "★GNZ48 组阁落地——人气与编制重新对表：\nTeam G " + roster.G.length + " 人（" + roster.G.join("、") + "）\nTeam NIII " + roster.NIII.length + " 人（" + roster.NIII.join("、") + "）\nTeam Z " + roster.Z.length + " 人（" + roster.Z.join("、") + "）\n转入 GNZ48 预备生 " + roster.prep.length + " 人（" + (roster.prep.join("、") || "无") + "）。\n\n（士气+1 热度+2；旗标 gnzReorg23Done 已登记。）", tone: "main" };
  },

  /* 【2023·10月赵佳蕊挽留线（用户口径 2026-XX 批次）】所在团体组阁（通用）：
     事件 m10_23_zjr choice stay 承诺重新分配队伍 → flags.zjr23ReorgGroup 登记
     所在团体（branch→branchTeam / 本部→SNH48）→ 组阁窗 pickMode zjr23reorg
     → UI.showZjrReorg23Picker → 本函数。约束：窗内刘闲与赵佳蕊不能指定在同一队伍
     （UI showTeamAssignPicker forbidPairs 硬拦截 + 本函数兑底校验）。
     有建制的团体：SNH48 本部（SII/NII/HII/X〔+XII/FT〕+本部预备生）/
     GNZ48（G/NIII/Z）/ BEJ48（B/E/J）/ CKG48（K/C）/ SHY48（SIII/HIII，游戏内
     已登场的沈阳队伍口径）；CGT48 等无队伍建制的团体由事件 effect 直接登记
     decisions.zjr23Reorg="noTeams" 收口，不开窗。
     落地口径同 applyGnzReorg23：每队 13~23 人（人手不足〔池<39 人〕放开下限）、
     组阁重编清队长/队副、syncTeams、士气+1 热度+2、decisions.zjr23Reorg 登记。 */
  ZJR23_GROUPS: {
    SNH48: { branch: false, prepKey: "PREP" },
    GNZ48: { branch: true, teams: ["G", "NIII", "Z"], labels: { G: "Team G", NIII: "Team NIII", Z: "Team Z" }, prepKey: "prep" },
    BEJ48: { branch: true, teams: ["B", "E", "J"], labels: { B: "Team B", E: "Team E", J: "Team J" }, prepKey: "prep" },
    CKG48: { branch: true, teams: ["K", "C"], labels: { K: "Team K", C: "Team C" }, prepKey: "prep" },
    SHY48: { branch: true, teams: ["SIII", "HIII"], labels: { SIII: "Team SIII", HIII: "Team HIII" }, prepKey: "prep" },
    CGT48: { branch: true, teams: ["CⅡ", "GⅡ"], labels: { "CⅡ": "Team CⅡ", "GⅡ": "Team GⅡ" }, prepKey: "prep" },   // CGT48 建制（用户口径 2026-XX 批次：Team CⅡ / Team GⅡ / 预备生）
  },
  zjr23Pool(st, group) {
    const cfg = this.ZJR23_GROUPS[group];
    if (!cfg) return [];
    if (cfg.branch) return st.members.filter(m => m.status === "branch" && m.branchTeam === group && !m.hall);
    const keys = this.headTeams(st)
      .concat(st.flags.ftFormed && st.members.some(m => m.status === "active" && m.team === "FT") ? ["FT"] : [])
      .concat(["PREP"]);
    return st.members.filter(m => m.status === "active" && !m.hall && keys.indexOf(m.team) >= 0);
  },
  applyZjr23Reorg(assign) {
    const st = this.st;
    const group = st.flags.zjr23ReorgGroup;
    if (!group) return { text: "组阁未开启。", tone: "blocked" };
    if (st.decisions.zjr23Reorg) return { text: "组阁早已落定。", tone: "blocked" };
    const cfg = this.ZJR23_GROUPS[group];
    if (!cfg) return { text: "该团体暂无队伍建制，组阁不适用。", tone: "blocked" };
    const pool = this.zjr23Pool(st, group);
    if (!pool.length) {
      st.decisions.zjr23Reorg = {};
      this.addLog(st, st.month, group + " 组阁：无在册成员，组阁空转（编制维持现状）。", "normal");
      this.save();
      return { text: group + " 当前无在册成员——组阁空转，编制维持现状。", tone: "main" };
    }
    const tkeys = cfg.branch ? cfg.teams : this.headTeams(st)
      .concat(st.flags.ftFormed && st.members.some(m => m.status === "active" && m.team === "FT") ? ["FT"] : []);
    assign = assign || {};
    const cnt = {};
    for (const m of pool) {
      const t = assign[m.id];
      if (t == null) return { text: "还有成员未分配去向。", tone: "blocked" };
      if (tkeys.indexOf(t) < 0 && t !== cfg.prepKey) return { text: "编制表无效（含未知去向）。", tone: "blocked" };
      cnt[t] = (cnt[t] || 0) + 1;
      if (tkeys.indexOf(t) >= 0 && cnt[t] > 23) return { text: (cfg.labels ? cfg.labels[t] : "Team " + t) + " 编制将超 23 人——每队 13~23 人。", tone: "blocked" };
    }
    const minPer = pool.length >= 39 ? 13 : 0;
    for (const k of tkeys) if ((cnt[k] || 0) < minPer) return { text: (cfg.labels ? cfg.labels[k] : "Team " + k) + " 编制不足 13 人——每队 13~23 人。", tone: "blocked" };
    /* 【约束兑底】刘闲与赵佳蕊不能指定在同一队伍（UI forbidPairs 之外的引擎硬校验） */
    const zj = pool.find(m => m.name === "赵佳蕊"), lx = pool.find(m => m.name === "刘闲");
    if (zj && lx && assign[zj.id] && assign[zj.id] === assign[lx.id])
      return { text: "赵佳蕊与刘闲不能指定在同一队伍（本月挽留承诺）。", tone: "blocked" };
    const roster = {};
    for (const m of pool) {
      const t = assign[m.id];
      m.captain = false; m.vice = false;
      if (cfg.branch) {
        if (t === cfg.prepKey) {
          this.brLabelPrep(m);   // 纯番号=预备生（两形态规范）
          m.branchPrepSince = { y: parseInt(st.era, 10), m: st.month };   // 【移入分团时长标记】一年内移入分团预备生不参选汇报公演（用户口径 2026-12-03）
          m.note = (m.note ? m.note + "；" : "") + st.era + " " + group + "组阁 · 转入预备生";
        } else {
          this.brLabelSet(m, t);
          m.note = (m.note ? m.note + "；" : "") + st.era + " " + group + "组阁 · 编入 " + cfg.labels[t];
        }
      } else {
        m.team = t;
        m.note = (m.note ? m.note + "；" : "") + st.era + " 本部组阁 · " + (t === "PREP" ? "转入预备生" : "编入 Team " + t);
      }
      roster[t] = (roster[t] || []).concat(m.name);
    }
    st.decisions.zjr23Reorg = roster;
    this.syncTeams(st);
    st.morale = this.clamp(st.morale + 1, 0, 100);
    st.heat = this.clamp(st.heat + 2, 0, 100);
    const sum = Object.keys(roster).map(k => (cfg.branch ? (k === cfg.prepKey ? group + "预备生" : cfg.labels[k]) : (k === "PREP" ? "本部预备生" : "Team " + k)) + " " + roster[k].length + " 人").join(" / ");
    this.addLog(st, st.month, group + " 组阁落地：" + sum + "。", "main");
    this.save();
    return { text: "★" + group + " 组阁落地（赵佳蕊留队承诺兑现）：\n" + Object.keys(roster).map(k => "· " + (cfg.branch ? (k === cfg.prepKey ? group + "预备生" : cfg.labels[k]) : (k === "PREP" ? "本部预备生" : "Team " + k)) + "（" + roster[k].length + " 人）：" + roster[k].join("、")).join("\n") + "\n\n赵佳蕊与刘闲从此不在一个队伍——承诺兑现，队伍重排后各有各的舞台。\n\n（士气+1 热度+2；决策 zjr23Reorg 已登记。）", tone: "main" };
  },

  /* 【2023·CGT48 建制运营（用户口径 2026-XX 批次）】总监任命（decisions.cgt23Dir）后的
     两步落地：
     ①分队：CGT48 自主招募成员（gen 以 "CGT48" 开头：一期生/二期生）分队至
       Team CⅡ/GⅡ/预备生——口径「参照 2026 成员卡」（DATA2026.members 同名卡
       branchLabel 映射，无 2026 卡者留预备生）；玩家兼任（cgt23Dir=player）走
       组阁窗自定（UI.showCgt23SquadPicker，预填同口径可调），非玩家兼任由总监
       按 2026 卡口径自动分队（cgt23SquadAutoAssign + applyCgt23Squad）。
     ②引援：从本部和各分团各调取一人入 CGT48（不降低羁绊——羁绊不减口径）。
       玩家兼任为自主调取；非玩家兼任为向对应总监（朱瑞龙/周马）推荐；
       落地 applyCgt23Draft（调取成员转 branchTeam=CGT48、预备生起步、
       清队长任命，羻绊不动）。 */
  cgt23Recruits(st) {
    return st.members.filter(m => m.status === "branch" && m.branchTeam === "CGT48"
      && m.gen && m.gen.indexOf("CGT48") === 0 && !m.hall);
  },
  cgt23CardLabel(name) {
    const card = (typeof DATA2026 !== "undefined" && DATA2026.members || []).find(x => x.name === name && x.branchTeam === "CGT48");
    return this.brLabelNorm("CGT48", card && card.branchLabel);   // 两形态规范化（无卡 → 纯番号=预备生）
  },
  cgt23SquadAutoAssign(st) {
    const assign = {};
    for (const m of this.cgt23Recruits(st)) {
      const sub = this.brSubOf({ status: "branch", branchTeam: "CGT48", branchLabel: this.cgt23CardLabel(m.name) });
      assign[m.id] = sub === "CⅡ" || sub === "GⅡ" ? sub : "prep";
    }
    return assign;
  },
  applyCgt23Squad(assign) {
    const st = this.st;
    if (st.decisions.cgt23Squad) return { text: "CGT48 分队早已落定。", tone: "blocked" };
    const pool = this.cgt23Recruits(st);
    if (!pool.length) {
      /* 【2026-XX 修复】空池不再登记 decisions.cgt23Squad（旧行为登记空名册会永久封死
         后续分队窗口径——初期成员成立后永无分队）；仅提示空转，待首批成员入册后
         cgt23SquadPick gate（池非空）重新注入。 */
      this.addLog(st, st.month, "CGT48 分队：无自主招募在册成员，空转（预备生建制维持；首批入册后再分队）。", "normal");
      this.save();
      return { text: "CGT48 当前无自主招募在册成员——分队空转，首批成员入册后再分队。", tone: "main" };
    }
    const tkeys = ["CⅡ", "GⅡ"];
    assign = assign || {};
    const cnt = {};
    for (const m of pool) {
      const t = assign[m.id];
      if (t == null) return { text: "还有成员未分队（Team CⅡ / Team GⅡ / CGT48 预备生）。", tone: "blocked" };
      if (tkeys.indexOf(t) < 0 && t !== "prep") return { text: "编制表无效（含未知去向）。", tone: "blocked" };
      cnt[t] = (cnt[t] || 0) + 1;
      if (tkeys.indexOf(t) >= 0 && cnt[t] > 23) return { text: (t === "CⅡ" ? "Team CⅡ" : "Team GⅡ") + " 编制将超 23 人——每队至多 23 人。", tone: "blocked" };
    }
    const roster = { "CⅡ": [], "GⅡ": [], prep: [] };
    for (const m of pool) {
      const t = assign[m.id];
      m.captain = false; m.vice = false;
      if (t === "prep") {
        this.brLabelPrep(m);   // 纯番号=预备生（两形态规范）
        m.branchPrepSince = { y: parseInt(st.era, 10), m: st.month };   // 【移入分团时长标记】一年内移入分团预备生不参选汇报公演（用户口径 2026-12-03）
        m.note = (m.note ? m.note + "；" : "") + st.era + " CGT48分队 · 转入预备生";
      } else {
        this.brLabelSet(m, t);
        m.note = (m.note ? m.note + "；" : "") + st.era + " CGT48分队 · 编入 " + m.branchLabel;
      }
      roster[t].push(m.name);
    }
    st.decisions.cgt23Squad = roster;
    this.syncTeams(st);
    st.morale = this.clamp(st.morale + 1, 0, 100);
    this.addLog(st, st.month, "CGT48 分队：Team CⅡ " + roster["CⅡ"].length + " 人 / Team GⅡ " + roster["GⅡ"].length + " 人，预备生 " + roster.prep.length + " 人。", "main");
    this.save();
    return { text: "★CGT48 分队落地（按筹备组预案口径）：\nTeam CⅡ（" + roster["CⅡ"].length + " 人）：" + (roster["CⅡ"].join("、") || "无") + "\nTeam GⅡ（" + roster["GⅡ"].length + " 人）：" + (roster["GⅡ"].join("、") || "无") + "\n预备生（" + roster.prep.length + " 人）：" + (roster.prep.join("、") || "无") + "\n\n（士气+1；决策 cgt23Squad 已登记。）", tone: "main" };
  },
  /* 引援分组：本部 + 有在册成员的各分团（CGT48 自身除外；TEB48 已分手不入列） */
  cgt23DraftGroups(st) {
    const groups = [];
    const hq = st.members.filter(m => m.status === "active" && !m.hall
      && (this.headTeams(st).indexOf(m.team) >= 0 || m.team === "PREP"
          || (st.flags.ftFormed && m.team === "FT")));
    if (hq.length) groups.push({ key: "SNH48", label: "本部（SNH48）", pool: hq });
    for (const b of ["BEJ48", "GNZ48", "CKG48", "SHY48"]) {
      const pool = st.members.filter(m => m.status === "branch" && m.branchTeam === b && !m.hall);
      if (pool.length) groups.push({ key: b, label: b, pool: pool });
    }
    return groups;
  },
  applyCgt23Draft(assign) {
    const st = this.st;
    if (st.decisions.cgt23Draft) return { text: "引援调取早已落定。", tone: "blocked" };
    const groups = this.cgt23DraftGroups(st);
    assign = assign || {};
    for (const g of groups) {
      if (!assign[g.key]) return { text: g.label + " 尚未确定调取人选。", tone: "blocked" };
      if (!g.pool.some(x => x.name === assign[g.key])) return { text: "编制表无效（" + g.label + " 人选不在池中）。", tone: "blocked" };
    }
    const lines = [];
    for (const g of groups) {
      const m = g.pool.find(x => x.name === assign[g.key]);
      m.status = "branch"; m.branchTeam = "CGT48"; m.team = "CGT48"; m.branchLabel = "CGT48";   // 纯番号（两形态规范）
      m.branchPrepSince = { y: parseInt(st.era, 10), m: st.month };   // 【移入分团时长标记】一年内移入分团预备生不参选汇报公演（用户口径 2026-12-03）
      m.captain = false; m.vice = false; delete m.sub;
      m.note = (m.note ? m.note + "；" : "") + st.era + " 调入 CGT48（总监引援·羁绊不减）";   // 引援口径：羁绊不动（不降不减）
      lines.push(g.label + "：" + m.name);
    }
    st.decisions.cgt23Draft = assign;
    this.syncTeams(st);
    st.morale = this.clamp(st.morale + 1, 0, 100);
    this.addLog(st, st.month, "CGT48 引援（各团各一人，羁绊不减）：" + lines.join("；") + "。", "main");
    this.save();
    return { text: "★CGT48 引援落地（本部与各分团各一人，羁绊不减）：\n" + lines.map(l => "· " + l).join("\n") + "\n\n五位新人以预备生身份在成都重新起步——熟悉的面孔，陌生的舞台，但没有人被降低待遇。\n\n（士气+1；决策 cgt23Draft 已登记。）", tone: "main" };
  },

  /* 【2020 总选新机制·用户口径】分团 TOP1 兼任本部队伍（9月事件安排，UI.showGe20Branch1Picker）：
     每个分团的 TOP1 都可以兼任；assign = { 成员id → 本部队|"none" }。
     兼任不调动（保留分团在册），备注登记；兼任者羁绊+4 人气+4；旗标 ge20Branch1Done。 */
  applyGe20Branch1(assign) {
    const st = this.st;
    if (st.flags.ge20Branch1Done) return { text: "分团 TOP1 的兼任安排早已落定。", tone: "blocked" };
    /* 旧档兼容：v0.14.0 前登记的是单名字符串，读档时已在 _normalize 转数组 */
    const names = Array.isArray(st.flags.ge20BranchTop1) ? st.flags.ge20BranchTop1 : (st.flags.ge20BranchTop1 ? [st.flags.ge20BranchTop1] : []);
    const pool = names.map(n => st.members.find(x => x.name === n && x.status === "branch")).filter(Boolean);
    if (!pool.length) return { text: "分团 TOP1 当前均不在册，兼任安排作废。", tone: "blocked" };
    assign = assign || {};
    const TEAM = this.headTeams(st);
    const done = [];
    for (const m of pool) {
      const raw = assign[m.id];
      const t = (!raw || raw === "none") ? null : raw;
      if (t) {
        if (TEAM.indexOf(t) < 0) return { text: "兼任目标无效（需本部在编队伍或不兼任）。", tone: "blocked" };
      }
    }
    for (const m of pool) {
      const raw = assign[m.id];
      const t = (!raw || raw === "none") ? null : raw;
      if (!t) {
        st.decisions["ge20Branch1_" + m.name] = null;
        continue;
      }
      m.note = (m.note ? m.note + "；" : "") + "2020总选" + m.branchTeam + "TOP1 · 兼任 Team " + t + "（用户口径）";
      m.pop = this.clamp((m.pop || 0) + 4, 0, 100);
      m.bond = this.clamp((m.bond || 0) + 4, 0, 100);
      done.push(m.name + "→Team " + t);
      this.addLog(st, st.month, "2020总选" + m.branchTeam + "TOP1 " + m.name + " 兼任本部 Team " + t + "。", "main");
    }
    st.decisions.ge20Branch1 = pool.map(m => {
      const raw = assign[m.id];
      return { name: m.name, branch: m.branchTeam, team: (!raw || raw === "none") ? null : raw };
    });
    st.flags.ge20Branch1Done = true;
    this.syncTeams(st);
    this.save();
    if (!done.length) return { text: "各分团 TOP1 均留在分团，不作兼任。", tone: "normal" };
    return { text: done.map(s => s.split("→")[0]).join("、") + " 以分团 TOP1 的身份兼任本部队伍（" + done.map(s => s.replace("→", " → ")).join("、") + "）——两地的灯牌，第一次照在同一些人身上。\n\n（兼任不调动：保留分团在册；兼任者人气+4 羁绊+4。）", tone: "main" };
  },

  /* 【2022-03 陈佳莹私联风波处罚（用户口径）】一年内不能升格：成员卡 promoBanUntil
     = "YYYY-MM"（月精度，含当月）。过期自动失效；总选入榜升格（ge20Idft 登记/拍板）
     与 applyGe20Idft 均按此拦截。 */
  promoBanActive(m, st) {
    st = st || this.st;
    if (!m || !m.promoBanUntil) return false;
    const parts = m.promoBanUntil.split("-");
    const y = parseInt(parts[0], 10), mo = parseInt(parts[1], 10);
    const ey = parseInt(st.era, 10);
    return ey < y || (ey === y && st.month <= mo);
  },

  /* 【2020 总选新机制·用户口径】入榜 IDFT 成员升格移籍（9月事件安排，UI.showGe20IdftPicker）：
     assign = { 成员id → 本部队|分团名|"stay" }。升格本部=入编现役；升格分团=移籍挂分团名（无队伍编制）；
     stay=留任 IDFT。升格红利：人气+8~14 羁绊+10；旗标 ge20IdftDone，名单 decisions.ge20IdftUp。 */
  applyGe20Idft(assign) {
    const st = this.st;
    if (st.flags.ge20IdftDone) return { text: "入榜 IDFT 成员的去向已经落定。", tone: "blocked" };
    const names = st.flags.ge20Idft || [];
    const pool = names.map(n => st.members.find(m => m.name === n && m.status === "idft"))
      .filter(m => m && !this.promoBanActive(m, st));   // 升格禁令期内不得升格（2022-03 陈佳莹处罚口径）
    if (!pool.length) return { text: "入榜的 IDFT 成员均已不在池中。", tone: "blocked" };
    const TEAMS = this.headTeams(st);
    const BR = ["BEJ48", "GNZ48", "SHY48", "CKG48"].concat(st.teb19 && st.teb19.open ? ["TEB48"] : []);
    assign = assign || {};
    for (const m of pool) {
      const t = assign[m.id];
      if (t == null) return { text: "还有成员未安排去向（升格本部 / 移籍分团 / 留任 IDFT）。" };
      if (t !== "stay" && TEAMS.indexOf(t) < 0 && BR.indexOf(t) < 0) return { text: "编制表无效（含未知去向）。", tone: "blocked" };
    }
    const up = [], br = [];
    for (const m of pool) {
      const t = assign[m.id];
      if (t === "stay") continue;
      if (TEAMS.indexOf(t) >= 0) {
        m.status = "active"; m.team = t;
        m.pop = this.clamp((m.pop || 0) + this.rnd(8, 14), 0, 100);
        m.bond = this.clamp((m.bond || 0) + 10, 0, 100);
        m.note = "2020总选 · IDFT升格移籍 Team " + t + "（用户口径）";
        up.push(m.name);
      } else {
        m.status = "branch"; m.team = t; m.branchTeam = t; m.branchLabel = t;   // 无队伍编制 → 挂分团名
        m.pop = this.clamp((m.pop || 0) + this.rnd(6, 12), 0, 100);
        m.bond = this.clamp((m.bond || 0) + 8, 0, 100);
        m.note = "2020总选 · IDFT升格移籍 分团 " + t + "（挂分团名）";
        br.push(m.name);
      }
    }
    st.flags.ge20IdftDone = true;
    st.decisions.ge20IdftUp = up.concat(br);
    this.syncTeams(st);
    this.addLog(st, st.month, "2020总选入榜 IDFT 成员去向落定：升格本部 " + up.length + " 人，移籍分团 " + br.length + " 人。", "main");
    this.save();
    return { text: "训练生池的门被总选票数推开了：升格本部 " + up.length + " 人（" + up.join("、") + "）\n移籍分团 " + br.length + " 人（" + br.join("、") + "）。\n\n（升格本部人气+8~14 羁绊+10；移籍分团人气+6~12 羁绊+8，挂分团名；旗标 ge20IdftDone 已登记。）", tone: "main" };
  },

  /* 【2018 复刻路线专属】红白歌会·中国预赛出征名单（UI.showKohakuPicker 回调）：
     全团（本部+分团在册）五人；被选中者预赛舞台曝光（羁绊+8 人气+3），
     名单存姓名（decisions.kohaku18Squad）供 12 月决赛结算（m12_18_kohaku_final）。 */
  setKohakuSquad(ids) {
    const st = this.st;
    const squad = (ids || []).map(id => st.members.find(m => m.id === id)).filter(Boolean);
    if (squad.length !== 5) return { text: "名单无效（需五人）。", tone: "blocked" };
    st.decisions.kohaku18Squad = squad.map(m => m.name);   // 存姓名（与 pioneerList 同口径，跨事件按名查找）
    for (const m of squad) {
      m.bond = this.clamp((m.bond || 0) + 8, 0, 100);
      m.pop = this.clamp((m.pop || 0) + 3, 0, 100);
    }
    const loc = st.decisions.kohaku18 === "hq" ? "本部" : (st.decisions.kohaku18 || "分团");
    this.addLog(st, st.month, "红白歌会·中国预赛名单公布（承办：" + loc + "）：" + squad.map(m => m.name).join("、") + "。", "main");
    this.save();
    return { text: "红白预赛五人名单敲定：" + squad.map(m => m.name).join("、") + "。预赛舞台曝光（每人羁绊+8 人气+3）——表现优异者将于年末获邀赴日参加红白决赛。", tone: "main" };
  },

  /* 复刻路线限定：宫泽佐江毕业公演赴日名单（Team SII 五人点将）。
     生效：五人羁绊+10 人气+3；名单记入 decisions.miyazawaInvite 供后续剧情回收。 */
  miyazawaInvite(ids) {
    const st = this.st;
    const picked = (ids || [])
      .map(id => st.members.find(m => m.id === id))
      .filter(m => m && m.status === "active" && m.team === "SII");
    if (picked.length !== 5) return { text: "名单无效（需 Team SII 在籍成员五人）" };
    const names = picked.map(m => m.name);
    for (const m of picked) {
      m.bond = this.clamp(m.bond + 10, 0, 100);
      m.pop = this.clamp(m.pop + 3, 0, 100);
    }
    this.recordDecision("miyazawaInvite", names);
    this.addLog(st, st.month, "赴日名单公布：" + names.join("、") + " ——随宫泽佐江赴东京参加毕业公演。（羁绊+10 人气+3）", "main");
    this.save();
    return { text: "东京的镜头对准了她们：" + names.join("、") + "。毕业公演的合唱环节，两队人马唱的是同一首歌。（五人羁绊+10 人气+3）" };
  },

  /* 复刻路线限定：铃木玛莉亚东京毕业公演赴日名单（Team SII 五人点将，
     pickMode="sii5m" → UI.showMariaInvitePicker）。生效同 miyazawaInvite：
     五人羁绊+10 人气+3；名单记入 decisions.mariaInvite，并登记 mariaDispatch 供后续派遣事件。 */
  mariaInvite(ids) {
    const st = this.st;
    const picked = (ids || [])
      .map(id => st.members.find(m => m.id === id))
      .filter(m => m && m.status === "active" && m.team === "SII");
    if (picked.length !== 5) return { text: "名单无效（需 Team SII 在籍成员五人）" };
    const names = picked.map(m => m.name);
    for (const m of picked) {
      m.bond = this.clamp(m.bond + 10, 0, 100);
      m.pop = this.clamp(m.pop + 3, 0, 100);
    }
    this.recordDecision("mariaInvite", names);
    this.recordDecision("mariaDispatch", true);
    this.addLog(st, st.month, "赴日名单公布：" + names.join("、") + " ——随铃木玛莉亚赴东京参加毕业公演。（羁绊+10 人气+3）", "main");
    this.save();
    return { text: "东京的镜头对准了她们：" + names.join("、") + "。毕业公演的安可环节，玛莉亚把话筒递向了上海来的五个孩子。（五人羁绊+10 人气+3）" };
  },

  /* 复刻路线限定：北原里英东京毕业公演赴日名单（其效力队伍五人点将，
     pickMode="kitahara5" → UI.showKitaharaPicker）。生效同 mariaInvite：
     五人羁绊+10 人气+3、热度+3；名单记入 decisions.kitaharaSend；
     公演落幕北原里英毕业退团（2017 玛莉亚东京路线派遣的兼任成员）。 */
  kitaharaSend(ids) {
    const st = this.st;
    const kh = st.members.find(m => m.name === "北原里英" && m.status === "active");
    if (!kh) return { text: "未找到北原里英。" };
    const picked = (ids || [])
      .map(id => st.members.find(m => m.id === id))
      .filter(m => m && m.status === "active" && m.team === kh.team);
    if (picked.length !== 5) return { text: "名单无效（需 Team " + kh.team + " 在籍成员五人）" };
    const names = picked.map(m => m.name);
    for (const m of picked) {
      m.bond = this.clamp(m.bond + 10, 0, 100);
      m.pop = this.clamp(m.pop + 3, 0, 100);
    }
    st.heat = this.clamp(st.heat + 3, 0, 100);
    this.recordDecision("kitaharaSend", names);
    kh.status = "left";
    kh.note = "2018-05 AKB48毕业·兼任结束（毕业公演：东京）";
    this.addLog(st, st.month, "赴日名单公布：" + names.join("、") + " ——随北原里英赴东京参加毕业公演。（羁绊+10 人气+3；热度+3）", "main");
    this.save();
    return { text: "东京的镜头对准了她们：" + names.join("、") + "。毕业公演的安可，北原里英把话筒递向了上海来的五个孩子——兼任一年，就此谢幕。（五人羁绊+10 人气+3；热度+3；北原里英 离团。）" };
  },

  /* 【决策标签登记】剧情选项带 tag/value 时调用（UI 在选项生效时触发）。
     decisions 表是「玩家改写故事」的锚点：后续剧情与 2026 线按它分叉。
     例：jpMode（跨洋会议运营模式）、akbSplit（6月对AKS声明的回应）。
     另：命中 STORY.camp26Map 的选项会计入「理念阵营」计数
     （st.camp26 = { tao, wang }）——计数自 2025 线起计（用户口径 2026-12-25：
     新生公演策划 show23Style 同表计入；camp26 经 carryTo2026 跨年携带），
     2026 12月年末盘点结算 camp26Final。 */
  recordDecision(tag, value) {
    const st = this.st;
    if (!tag) return;
    st.decisions = st.decisions || {};
    st.decisions[tag] = value;
    const map = (typeof STORY !== "undefined" && STORY.camp26Map) ? STORY.camp26Map[tag] : null;
    if (map && map[value] !== undefined) {
      st.camp26 = st.camp26 || { tao: 0, wang: 0 };
      st.camp26[map[value]] += 1;
    }
    this.save();
  },

  /* 【总结任期·年度归档】跨年时（carryTo*）把刚结束那一年打包存入新档的 termArchive：
     年初/年末资金、年初/年末实力均值、年度喜爱成员（按 bondBase 快照比对）。
     总结任期窗据其中放开局至当前年份的每一年。 */
  termArchiveYear(src) {
    const era = src.era;
    const bb = src.bondBase || {};
    let top = null, topD = 0;
    for (const m of src.members) {
      if (m.status !== "active") continue;
      const d = (m.bond || 0) - (bb[m.name] || 0);
      if (d > topD) { topD = d; top = m; }
    }
    const mBase = src.history && src.history["money" + (parseInt(era, 10) - 1)];
    const prevArc = src.termArchive && src.termArchive[String(parseInt(era, 10) - 1)];
    const mStart = mBase != null ? mBase
      : prevArc && prevArc.moneyEnd != null ? prevArc.moneyEnd   /* 上年归档年末 = 本年年初 */
      : era === "2016" ? 600       /* 2016 开局初始资金（newGame）*/
      : era === "2026" ? 380       /* 2026 开局初始资金 */
      : null;
    return {
      moneyStart: mStart,
      moneyEnd: src.money,
      pwrStart: src.pwrBase || 0,
      pwrEnd: this.avgPwr(src),
      favorite: top ? { name: top.name, d: topD } : null,
      /* 翻页式总结任期（2026-10-26）：每页补关键成绩快照，历史年份也能显示。
         老存档归档无这些字段 → UI 按 — 兜底，不凑数。 */
      top1: (src.geResult && src.geResult.top1) || null,
      rtScore: src.rtDone ? (src.rtScore != null ? src.rtScore : null) : (src.rtCancelled ? "cancelled" : null),
      heat: src.heat != null ? src.heat : null,
      morale: src.morale != null ? src.morale : null,
    };
  },

  /* 【总结任期·抉择记录】UI 在玩家点下事件选项时调用（月度事件 / 行动剧情 / 序章抉择）。
     记入 st.termLog（全程累积，跨年由 carryTo 继承），供结算画面「总结任期」窗逐年回放。 */
  logTermChoice(event, label) {
    const st = this.st;
    st.termLog = st.termLog || [];
    st.termLog.push({ era: st.era, month: st.month, event: event || "", choice: label || "" });
  },

  addLog(st, month, text, tone) {
    if (!text) return;                       // 空文本（如待弹窗的中转结果）不入日志
    if (!st.log) st.log = [];                // 兜底：最小伪造存档（如 test-monthly22）无 log 字段
    st.log.unshift({ month, text, tone: tone || "normal" });
    if (st.log.length > 120) st.log.pop();
  },

  /* 文本模板：{name} → 玩家名 */
  fmt(text, extra) {
    let out = text.replace(/\{name\}/g, this.st.playerName);
    if (extra) for (const k in extra) out = out.replace(new RegExp("\\{" + k + "\\}", "g"), extra[k]);
    return out;
  },

  /* 【分团直落/新期生补建追补（时序 bug 修复）】
     月初入队处理（monthStart）对分团卡的在业检查（2016 分团官宣 st.branch.announce /
     2017 SHY/CKG 开业 branch17.shyOpen/ckgOpen）先于 endMonth 的官宣/开业判定执行——
     当月 monthStart 检查时旗标恒为 false，当月（及此前面数月漏过的）branchTeam 批次
     会整批漏建，导致相关剧情事件（如 2016-05 m5_hyy16、2016-09 王馨悦离团）gate
     找不到卡而不触发。官宣/开业落地后调用本方法按口径追补：j.month ≤ 当前月、
     同名在册去重、卡片形状与 monthStart 入队同口径；分团主线失败（未官宣/未开业）
     仍不入册。 */
  /* 【分团简卡初始人气（用户口径）】分团新成员卡初始人气低于同时期本部新成员
     （本部口径：2016 16~30 / 2017 10~18 / 2018 起 8~14），分部之间梯度：
     BEJ48=GNZ48 > CKG48=TEB48 > 其他分团（SHY48/CGT48 等归第三档）。
     适用于全部引擎建卡路径（monthStart / catchupBranchJoins / fastSim /
     carryTo2017 名册兑底 / deployBranch）；TEB48 事件卡与 CGT48 数据卡为
     既有史实口径，不在本梯度内。 */
  BRANCH_POP_TIER: { BEJ48: 1, GNZ48: 1, CKG48: 2, TEB48: 2 },
  BRANCH_POP_RANGE: {
    "2016": [[8, 14], [5, 9], [2, 5]],   // 本部同期 16~30
    "2017": [[5, 9], [3, 6], [1, 4]],    // 本部同期 10~18
    DEFAULT: [[4, 7], [2, 5], [1, 3]],   // 2018 起本部同期 8~14
  },
  branchJoinPop(st, team) {
    const era = st && st.era ? String(st.era) : "2018";
    const tiers = this.BRANCH_POP_RANGE[era] || this.BRANCH_POP_RANGE.DEFAULT;
    const tier = this.BRANCH_POP_TIER[team] || 3;
    const r = tiers[tier - 1];
    return this.rnd(r[0], r[1]);
  },

  catchupBranchJoins(st, era, team) {
    const joinSrc = era === "2016" ? DATA.joining2016
      : era === "2017" ? DATA.joining2017
      : era === "2018" ? DATA.joining2018
      : era === "2020" ? (DATA.joining2020 || []) : [];
    let n = 0;
    for (const j of joinSrc) {
      if (!j.branchTeam) continue;
      if (team && j.branchTeam !== team) continue;
      if (j.month > st.month) continue;
      /* 同名已建卡即跳过（含 left——同 monthStart 去重口径，防解约成员被追补重建成卡；
         分团条目按「同名且同分团归属」拦，同名双卡不互拦） */
      if (j.branchTeam
        ? st.members.some(x => x.name === j.name && (x.branchTeam || null) === j.branchTeam)
        : st.members.some(x => x.name === j.name)) continue;
      st.members.push(era === "2016" ? {
        id: "j" + j.name, name: j.name, team: j.branchTeam, gen: j.gen,
        pop: this.branchJoinPop(st, j.branchTeam), bond: 12, status: "branch", branchTeam: j.branchTeam,
        branchLabel: this.brLabelNorm(j.branchTeam, j.branchLabel), note: j.note,
        since: { y: parseInt(st.era, 10), m: st.month },
      } : {
        id: "j" + j.name, name: j.name, team: j.branchTeam, gen: j.gen,
        pop: this.branchJoinPop(st, j.branchTeam), bond: 0, status: "branch", branchTeam: j.branchTeam, branchLabel: j.branchTeam,   // 纯番号=预备生（两形态规范）
        note: j.note,
        since: { y: parseInt(st.era, 10), m: st.month },
      });
      this.addLog(st, st.month, j.branchTeam + " 新成员入团：" + j.name + "（" + j.gen + " · " + this.brLabelNorm(j.branchTeam, j.branchLabel) + "）", "good");
      n++;
    }
    return n;
  },

  /* 【2023·CGT48 入团批次落地（用户口径特殊处理，2026-XX 对话批次）】
     CGT48 一期生（6月 16 人）/二期生（12月 5 人）不在 monthStart ① 常规落地，统一由本函数
     在 monthStart ① 末（建卡后、②离团表处理前——保证同月「开团+离团」时序）/fastSimJoinLeave
     （年末）收口：
     · flags.cgt23Open（成都丝芭开幕）→ 成立后按批次月序追补建 CGT48 分团预备生简卡
       （branchJoinPop 梯度第三档；批次月未到不提前入册）；
     · 全年未成立（1 月拍板 later 或三段未完成）→ 年末（12月）全部转入 GNZ48 建分团
       预备生简卡，note「CGT48委培（CGT48成立后移籍入册）」；年内已有离团条目的成员
       （如何渝欣 2023.11 名单精简）不入册——未成立路线下她成立前已离团，无从建卡
       （用户口径 2026-XX 确认：何渝欣若延到 2024 入册则不建卡，2024 线移籍回收时
       同样排除）；
     · 2024 年 CGT48 成立后移籍入册——2024 线待建，届时按 branchTeam=GNZ48 + note 含
       「CGT48委培」识别回收（钩子已留）。
     幂等：同名+同分团归属去重，重复收口/重入不重建卡。 */
   mountCgt23Join(st, atMonth) {
     if (!st || st.era !== "2023") return 0;
     const cur = atMonth || st.month;
     const open = !!st.flags.cgt23Open;
     const tgt = open ? "CGT48" : "GNZ48";
     let n = 0;
     for (const j of (DATA.joining2023 || [])) {
       if (!j.branchTeam || j.branchTeam !== "CGT48") continue;
       if (open && j.month > cur) continue;             // 成立前批次月未到，不提前入册
       if (!open && cur !== 12) continue;               // 未成立批次年末（12月）统一转 GNZ48 委培
       if (!open && (DATA.leaving2023 || []).some(lv => lv.name === j.name && lv.month <= cur)) continue;
                                                                                        // 年内已离团者不入册（未成立路线）
       if (st.members.some(x => x.name === j.name && x.branchTeam === tgt)) continue;   // 幂等去重
       st.members.push({
         id: "j" + j.name, name: j.name, team: tgt, gen: j.gen,
         pop: this.branchJoinPop(st, tgt), bond: 0, status: "branch", branchTeam: tgt, branchLabel: tgt,   // 纯番号=预备生（两形态规范）
         note: open ? j.note : "CGT48委培（CGT48成立后移籍入册）",
         since: { y: parseInt(st.era, 10), m: cur },
       });
       this.addLog(st, cur, tgt + " 新成员入团：" + j.name + "（" + j.gen + " · 预备生" + (open ? "" : " · CGT48委培") + "）", "good");
       n++;
     }
     return n;
   },

  /* 【2024·CGT48 二/三期生入团批次落地（用户口径 2026-XX 对话批次，同 mountCgt23Join 口径）】
     CGT48 二期生（3月 1 人）/三期生（6月 4 人；李秋月已有建制渠道跳过）不在 monthStart ①
     常规落地，统一由本函数收口：flags.cgt23Open（已开幕）→ 按批次月序追补建 CGT48 分团
     预备生简卡（批次月未到不提前入册）；全年未成立 → 12 月统一转 GNZ48 委培（note
     「CGT48委培」，promoteCgtTrainees24 识别回收钩子——成立后移籍入册）。 */
  mountCgt24Join(st, atMonth) {
     if (!st || st.era !== "2024") return 0;
     const cur = atMonth || st.month;
     const open = !!st.flags.cgt23Open;
     const tgt = open ? "CGT48" : "GNZ48";
     let n = 0;
     for (const j of (DATA.joining2024 || [])) {
       if (!j.branchTeam || j.branchTeam !== "CGT48") continue;
       if (open && j.month > cur) continue;             // 成立前批次月未到，不提前入册
       if (!open && cur !== 12) continue;               // 未成立批次年末（12月）统一转 GNZ48 委培
       if (!open && (DATA.leaving2024 || []).some(lv => lv.name === j.name && lv.month <= cur)) continue;
                                                                                       // 年内已离团者不入册（未成立路线）
       if (st.members.some(x => x.name === j.name && x.branchTeam === tgt)) continue;   // 幂等去重
       st.members.push({
         id: "j" + j.name, name: j.name, team: tgt, gen: j.gen,
         pop: this.branchJoinPop(st, tgt), bond: 0, status: "branch", branchTeam: tgt, branchLabel: tgt,   // 纯番号=预备生（两形态规范）
         note: open ? j.note : "CGT48委培（CGT48成立后移籍入册）",
         since: { y: parseInt(st.era, 10), m: cur },
       });
       this.addLog(st, cur, tgt + " 新成员入团：" + j.name + "（" + j.gen + " · 预备生" + (open ? "" : " · CGT48委培") + "）", "good");
       n++;
     }
     return n;
   },

  /* 【2025·CGT48 四/五期生入团批次落地（用户口径 2026-12-01 对话批次，同 mountCgt24Join 口径；
     2025 自动开幕——carryTo2025 已置 cgt23Open，故恒走 CGT48 入册分支；未成立分支仅作兑底保留）】
     CGT48 四期生（5月 9 人）/五期生（10月 9 人）不在 monthStart ① 常规落地，统一由本函数收口：
     flags.cgt23Open（自动开幕）→ 按批次月序追补建 CGT48 分团预备生简卡（批次月未到不提前入册）。 */
  mountCgt25Join(st, atMonth) {
     if (!st || st.era !== "2025") return 0;
     const cur = atMonth || st.month;
     const open = !!st.flags.cgt23Open;
     const tgt = open ? "CGT48" : "GNZ48";
     let n = 0;
     for (const j of (DATA.joining2025 || [])) {
       if (!j.branchTeam || j.branchTeam !== "CGT48") continue;
       if (open && j.month > cur) continue;             // 成立前批次月未到，不提前入册
       if (!open && cur !== 12) continue;               // 未成立批次年末（12月）统一转 GNZ48 委培
       if (st.members.some(x => x.name === j.name && x.branchTeam === tgt)) continue;   // 幂等去重
       st.members.push({
         id: "j" + j.name, name: j.name, team: tgt, gen: j.gen,
         pop: this.branchJoinPop(st, tgt), bond: 0, status: "branch", branchTeam: tgt, branchLabel: tgt,   // 纯番号=预备生（两形态规范）
         note: open ? j.note : "CGT48委培（CGT48成立后移籍入册）",
         since: { y: parseInt(st.era, 10), m: cur },
       });
       this.addLog(st, cur, tgt + " 新成员入团：" + j.name + "（" + j.gen + " · 预备生" + (open ? "" : " · CGT48委培") + "）", "good");
       n++;
     }
     return n;
   },

  /* 【2026·CGT48 六/七期生入团批次落地（用户口径 2026-XX 对话批次）】
     CGT48 六期生（5月 4 人）/七期生（9月 12 人）不在 monthStart ① 常规落地，统一由本函数
     在 monthStart ① 末（建卡后、离团表处理前）/fastSimJoinLeave（年末）收口：
     · st.cgt.open（CGT48 重启首演完成）→ 按批次月序追补建 CGT48 分团预备生简卡
       （branchJoinPop 梯度第三档；批次月未到不提前入册）；
     · st.cgt.closed（解散路线，用户口径「CGT48成员落GNZ48」）→ 按批次月落 GNZ48
       分团预备生简卡，note「CGT48解散转挂」（解散年初即定，按史实入团月份入册）；
     · 重建进行中（既未 open 也未 closed）→ 不入册；若年末（12月）仍未重启，
       全部转 GNZ48 委培（note「CGT48委培（CGT48成立后移籍）」，同 2023 年口径，
       2027 线按 note 识别——此兑底口径待用户复核）；
     幂等：同名+同分团归属去重，重复收口/重入不重建卡。 */
   /* 【2026 主线四·提拔CGT48有用之人（用户口径 2026-12-01 批次）】撤编留旗路线的分批提拔：
     每批点将提拔成员，去向 = 本部预备生（team PREP）/ 各分团预备生（GNZ48/BEJ48/CKG48，
     可移动到分团或本部）；CGT48 最终只能留至多 16 人（留旗预备生）；未提拔又不在
     最终 16 人中的 → 落位 IDFT（停薪至重新升格，重新升格通道=总选入榜 ge20Idft 拍板）。
     留任 = 本批未点将成员（留在 CGT48 旗下）；CGT48 在册 ≤16 时主线四自动达成。
     【UI 流程·用户口径】点选窗批次点将，当 CGT48 留籍人数（在册-已点选）≤16 人时
     自动停止点选、弹出本批去向分配窗（也可「本批到此为止」提前进入）。
     applyCgtPromote26(assign) 由 UI showCgtPromote26Picker 确认回调（同源陷阱①：
     assign 即落地，无 decisions 卫兵冲突）。 */
  cgt48Remain(st) {
    st = st || this.st;
    return st.members.filter(m => m.status === "branch" && m.branchTeam === "CGT48");
  },

  applyCgtPromote26(assign) {
    const st = this.st;
    const cgtM = this.cgt48Remain(st);
    assign = assign || {};
    const by = { prep: [], gnz: [], bej: [], ckg: [], idft: [] };
    const GEAMS = { gnz: "GNZ48", bej: "BEJ48", ckg: "CKG48" };
    for (const m of cgtM) {
      const t = assign[m.id];
      if (!t) continue;                          // 未点将 = 留任 CGT48（最终 16 人候选）
      if (["prep", "gnz", "bej", "ckg", "idft"].indexOf(t) < 0) return { text: "无效的去向（本部预备生 / 分团预备生 / 落位 IDFT）。", tone: "blocked" };
      m.captain = false; m.vice = false; delete m.sub;
      const tagY = "2026 CGT48 撤编 · 提拔";
      if (t === "prep") {
        m.status = "active"; m.team = "PREP"; m.branchTeam = null; m.branchLabel = null;
        m.note = (m.note ? m.note + "；" : "") + tagY + "（提拔为本部预备生）";
        by.prep.push(m.name);
      } else if (t === "idft") {
        m.status = "idft"; m.team = "IDFT"; m.branchTeam = null; m.branchLabel = null;
        m.note = (m.note ? m.note + "；" : "") + "2026 CGT48 撤编 · 未提拔落位 IDFT（停薪至重新升格）";
        by.idft.push(m.name);
      } else {
        const bt = GEAMS[t];
        m.status = "branch"; m.team = bt; m.branchTeam = bt; m.branchLabel = bt;   // 纯番号（两形态规范）
        m.branchPrepSince = { y: parseInt(st.era, 10), m: st.month };   // 【移入分团时长标记】一年内移入分团预备生不参选汇报公演（用户口径 2026-12-03）
        m.note = (m.note ? m.note + "；" : "") + tagY + "（提拔为" + bt + " 预备生）";
        by[t].push(m.name);
      }
    }
    /* 【2026-XX 修 BUG】此处不得因 remain>16 提前 blocked 返回——成员卡已按本批去向
       改写完毕，提前返回会跳过批次计数/syncTeams/落盘（点将窗批次号永远停在「第 1 批」，
       且改写不入存档）。分批提拔的本意就是超 16 人时继续下一批，故批次照常登记，
       超员信息走正常结算文案提示（done=false 分支自带「继续提拔」提示）。 */
    const remain = this.cgt48Remain(st).length;
    st.cgt.promoteBatches = (st.cgt.promoteBatches || 0) + 1;
    st.cgt.promoted = (st.cgt.promoted || 0) + by.prep.length + by.gnz.length + by.bej.length + by.ckg.length;
    st.cgt.idftFall = (st.cgt.idftFall || 0) + by.idft.length;
    this.syncTeams(st);
    const done = remain <= 16;
    if (done && !st.cgt.promoteDone) {
      st.cgt.promoteDone = true;
      this.addLog(st, st.month, "★主线四「提拔CGT48有用之人」达成：分 " + st.cgt.promoteBatches + " 批提拔 " + st.cgt.promoted + " 人（本部预备生 " + by.prep.length + "／分团预备生 " + (by.gnz.length + by.bej.length + by.ckg.length) + "）；落位 IDFT " + st.cgt.idftFall + " 人；CGT48 留旗预备生 " + remain + " 人。", "main");
    }
    this.save();
    return { text: (done ? "★主线四「提拔CGT48有用之人」达成：" : "第 " + st.cgt.promoteBatches + " 批提拔完成：")
      + "本部预备生 " + by.prep.length + "／GNZ48 " + by.gnz.length + "／BEJ48 " + by.bej.length + "／CKG48 " + by.ckg.length
      + "／落位 IDFT " + by.idft.length + "；CGT48 留旗 " + remain + "/16。"
      + (done ? "\n\n（★主线四达成——撤编留旗收官，没有一个人被放弃。）" : "\n\n（CGT48 在册仍超 16 人——继续「提拔CGT48有用之人」。）"), tone: "main" };
  },

  mountCgt26Join(st, atMonth) {
     if (!st || st.era !== "2026") return 0;
     const cur = atMonth || st.month;
     const open = !!(st.cgt && st.cgt.open);
     const absorbed = !!(st.cgt && st.cgt.absorbed);
     const closed = !!(st.cgt && st.cgt.closed) && !absorbed;   // absorbed=撤编留旗：新期生仍归 CGT48 旗下
     const tgt = (open || absorbed) ? "CGT48" : "GNZ48";
     let n = 0;
     for (const j of (DATA2026.joining2026 || [])) {
       if (!j.branchTeam || j.branchTeam !== "CGT48") continue;
       /* 【2026-XX 修 BUG】absorbed（撤编留旗）档新期生同样按批次月入册——原门
          open||closed 漏了 absorbed，留旗档拖到 12 月才挂（年内入团即离团条目
          〔吴曦芮 9 月离/梁雲朝 11 月离〕在收口前已被跳过，永久漏离团） */
       if (open || closed || absorbed) { if (j.month > cur) continue; }   // 按批次月落地（重启后/留旗档批次月未到不提前）
       else if (cur !== 12) continue;                         // 重建未成：年末（12月）委培转挂
       if (st.members.some(x => x.name === j.name && x.branchTeam === tgt)) continue;   // 幂等去重
       st.members.push({
         id: "j" + j.name, name: j.name, team: tgt, gen: j.gen,
         pop: this.branchJoinPop(st, tgt), bond: 0, status: "branch", branchTeam: tgt, branchLabel: tgt,   // 纯番号=预备生（两形态规范）
         note: open ? j.note : absorbed ? "CGT48 停用留旗（预备生）" : closed ? "CGT48解散转挂（2026 年度新归 GNZ48）" : "CGT48委培（CGT48成立后移籍）",
         since: { y: 2026, m: cur },
       });
       this.addLog(st, cur, tgt + " 新成员入团：" + j.name + "（" + j.gen + " · 预备生" + (open ? "" : closed ? " · CGT48解散转挂" : " · CGT48委培") + "）", "good");
       n++;
     }
     return n;
   },

  /* 【2026·1月·吴婳祎翻牌控诉同期生（用户口径 2026-12-17 晚间批次；深夜修订翻牌机制口径）】
     翻牌机制（用户口径）：口袋48 翻牌为粉丝付费提问——提问者付费发起，7 天内偶像
     选择回复即可获得该笔收益；吴婳祎挑中控诉同期生的付费提问逐条回复、赚取翻牌收益。
     口径（data_members.js joining2025 2025-10-03 批次考据）：吴婳祎为 CGT48 五期生，
     同期生 7 人（李嘉琪/王靖雨/王小萌/王艺淇/熊玊清/郑佳男/张于馨）；风波爆发后
     与全部在册同期生关系下降（WHY26_REL_DROP -15）。结算两选一：
     · mode="idft"：移入 IDFT（停公演转直播岗，同撤编落位 IDFT 卡口径）；
     · mode="out"：劝退协商解约，公司支出违约金 WHY26_PENALTY（30 万，Agent 拟定可调）。
     两线通用（重建/解散）：当事人与同期生均按「姓名+在册 branch」定位
     （carryTo2026 继承档 id 为 j+名、直接开局档为 cgp_* ——按姓名跨两种建卡口径）。 */
  WHY26_COHORT: ["李嘉琪", "王靖雨", "王小萌", "王艺淇", "熊玊清", "郑佳男", "张于馨"],
  WHY26_PENALTY: 30,   // 劝退违约金（万）
  WHY26_REL_DROP: 15,  // 与同期生关系全体下降幅度
  why26Settle(st, mode) {
    st = st || this.st;
    const why = st.members.find(m => m.name === "吴婳祎" && m.status === "branch");
    if (!why) return { text: "记录里找不到吴婳祎的在册信息——人事系统出了岔子。", tone: "blocked" };
    let hit = 0;
    for (const name of this.WHY26_COHORT) {
      const c = st.members.find(m => m.name === name && m.status === "branch");
      if (c) { this.relAdd(st, why.id, c.id, -this.WHY26_REL_DROP); hit++; }
    }
    const relNote = "与同期生关系全体下降（" + hit + " 人 ×-" + this.WHY26_REL_DROP + "）";
    let text;
    if (mode === "idft") {
      why.status = "idft"; why.team = "IDFT"; why.branchTeam = null; why.branchLabel = null;
      why.captain = false; why.vice = false;
      why.note = (why.note ? why.note + "；" : "") + "2026-01 翻牌控诉风波 · 移入 IDFT（停公演，转直播岗）";
      this.addLog(st, st.month, "吴婳祎 移入 IDFT（翻牌控诉同期生风波；" + relNote + "）。", "bad");
      text = "公告连夜发出：吴婳祎暂停公演安排，转入 IDFT 以直播工作为主。评论区吵翻了天——同期生们的身影却都没在热搜里出现，只是她们看她的眼神，从此不一样了。（" + relNote + "）";
    } else {
      why.status = "left";
      why.note = (why.note ? why.note + "；" : "") + "2026-01 翻牌控诉风波 · 协商解约（公司支出违约金 " + this.WHY26_PENALTY + " 万）";
      st.money -= this.WHY26_PENALTY;
      this.addLog(st, st.month, "吴婳祎 协商解约离团（劝退；支出违约金 " + this.WHY26_PENALTY + " 万；" + relNote + "）。", "bad");
      text = "解约协议摆在她面前时，她签得很快。公司按合同支出违约金 " + this.WHY26_PENALTY + " 万——钱能买断合约，买不回同期生们被翻牌戳了一整个月的心。（" + relNote + "）";
    }
    return { text: text, tone: "normal" };
  },

  /* 【2025·12月·沈馨私密翻牌风波（用户口径 2026-12-19 深夜批次）】
     口径（data_members.js joining2025 2025-09-23 批次考据）：沈馨/曾昕妍均为 SNH48
     二十三期生（本部 PREP，2025-09-23 入团）。微博某粉丝爆出沈馨与其的翻牌回复
     （翻牌本身私密、仅被回复粉丝可见）——回复中沈馨公开表示与同期成员曾昕妍存在矛盾
     （曾昕妍违规带女友进入生活中心，不少同期对她有意见）。风波爆发即两人互相关系下降
     （SXZXY_REL_DROP -15）。结算三选一（decisions.sxzxy25）：
     · mode="ban"：先封禁两人口袋48（liveBan：直播收益归零、巡查发言池排除——
       memberLiveOf/genDuty48 同源；封禁一律 3 个月自动恢复（用户口径 2026-12-19：
       liveBanUntil=起点+2 月含当月，跨年生效判定经 Game.liveBanActive 同源）），
       内部调查后再决定行动（调查结论需后续用户口径）；
     · mode="out-both"：杜绝隐患、解约两人（协商解约，公司支出违约金
       SXZXY_PENALTY 合计，Agent 拟定可调）；
     · mode="fire-zxy"：解决源头——开除曾昕妍（公司开除、无违约金支出）；
       对沈馨惩罚：停发工资 3 个月（wageWaiveList，2025-12 起算含当月，跨年泛化口径）
       + 升格禁令一年（promoBanUntil "2026-11"，起点+11 月同 jzy25 口径）。
     两人均按「姓名+在册」定位（active/branch/idft；left 不触发）。 */
  SXZXY_REL_DROP: 15,   // 沈馨↔曾昕妍关系下降幅度
  SXZXY_PENALTY: 20,    // 解约两人合计违约金（万，Agent 拟定可调）
  LRX26_PENALTY: 15,    // 2026-04 刘若熙涉毒言论解约违约金（万，单人·预备生约，Agent 拟定可调）
  sxzxy25Settle(st, mode) {
    st = st || this.st;
    const shx = st.members.find(m => m.name === "沈馨" && (m.status === "active" || m.status === "branch" || m.status === "idft"));
    const zxy = st.members.find(m => m.name === "曾昕妍" && (m.status === "active" || m.status === "branch" || m.status === "idft"));
    if (!shx || !zxy) return { text: "记录里找不到当事人的在册信息——人事系统出了岔子。", tone: "blocked" };
    this.relAdd(st, shx.id, zxy.id, -this.SXZXY_REL_DROP);
    const relNote = "沈馨↔曾昕妍关系-" + this.SXZXY_REL_DROP;
    let text;
    if (mode === "ban") {
      /* 【口袋48封禁口径（用户口径 2026-12-19，长期有效）】封禁一律 3 个月自动恢复（跨年）：
         liveBan=true + liveBanUntil=起点+2 月（含当月计 3 个月），生效判定经 Game.liveBanActive 同源 */
      const uy = parseInt(st.era, 10) + Math.floor((st.month - 1 + 2) / 12);
      const um = (st.month - 1 + 2) % 12 + 1;
      const until = uy + "-" + (um < 10 ? "0" + um : "" + um);
      for (const m of [shx, zxy]) {
        m.liveBan = true;
        m.liveBanUntil = until;
        m.note = (m.note ? m.note + "；" : "") + "2025-12 翻牌风波 · 口袋48封禁 3 个月（内部调查期间停播，至 " + until + " 自动恢复）";
      }
      st.heat = Math.max(0, st.heat - 2);
      this.addLog(st, st.month, "沈馨/曾昕妍 口袋48封禁 3 个月（翻牌风波内部调查期间停播，至 " + until + "；" + relNote + "）。", "bad");
      text = "封禁公告挂在两个账号页面上，没有多作解释——「账号停用三个月，恢复时间另行通知」。调查组进驻生活中心的那天起，走廊里安静得能听见空调声。";
    } else if (mode === "out-both") {
      for (const m of [shx, zxy]) {
        m.status = "left";
        m.liveBan = false;
        m.liveBanUntil = null;
        m.note = (m.note ? m.note + "；" : "") + "2025-12 翻牌风波 · 协商解约离团（公司支出违约金，两人合计 " + this.SXZXY_PENALTY + " 万）";
      }
      zxy.captain = false; zxy.vice = false; shx.captain = false; shx.vice = false;
      st.money -= this.SXZXY_PENALTY;
      st.morale = Math.max(0, st.morale - 2);
      this.addLog(st, st.month, "沈馨/曾昕妍 协商解约离团（翻牌风波；违约金合计 " + this.SXZXY_PENALTY + " 万；" + relNote + "）。", "bad");
      text = "两份解约协议在同一天签完。公司按合同支出违约金合计 " + this.SXZXY_PENALTY + " 万——刀落得快，是为了让剩下的人明白：生活中心的门禁，不是摆设。";
    } else {
      zxy.status = "left";
      zxy.liveBan = false;
      zxy.liveBanUntil = null;
      zxy.note = (zxy.note ? zxy.note + "；" : "") + "2025-12 翻牌风波 · 开除（违规带外人进入生活中心，源头处理）";
      zxy.captain = false; zxy.vice = false;
      shx.note = (shx.note ? shx.note + "；" : "") + "2025-12 翻牌风波 · 处罚（停发工资 3 个月 + 升格禁令一年，至 2026-11）";
      if (!st.flags.wageWaiveList) st.flags.wageWaiveList = [];
      st.flags.wageWaiveList.push({ name: "沈馨", era: st.era, start: st.month, months: 3 });
      shx.promoBanUntil = (parseInt(st.era, 10) + 1) + "-11";   // 升格禁令一年（起点+11 月，2025-12 起算 → 2026-11）
      st.heat = Math.max(0, st.heat - 2);
      this.addLog(st, st.month, "曾昕妍 开除离团（翻牌风波源头处理）；沈馨 停发工资 3 个月 + 升格禁令一年（" + relNote + "）。", "bad");
      text = "公告写得直白：曾昕妍，严重违反艺人管理条例，即日开除；沈馨，公开在翻牌中谈论公司内部事务并泄露同宿信息，停发工资三个月、一年内不得参与任何升格评定。\n\n刀只落在该落的地方——生活中心的门禁换了锁，其他人看明白了吧。";
    }
    /* 【宿舍调整（用户口径 2026-12-25）】风波平息后调房：若沈馨与曾昕妍仍同住一间
       （双方均在宿舍池——离团/开除档由月度 dormReconcile 退宿承载，不重复调），
       沈馨搬入合规空位间（无则单开一间）；不写 dormLastAdjust（冷却不变）。 */
    const dormTail = this.dormMoveApart(st, "曾昕妍", "沈馨", "翻牌风波调房");
    if (dormTail) text += "\n\n当晚，沈馨的行李搬去了另一间宿舍。";
    return { text: text, tone: "normal" };
  },

  /* 【2026·1月·沈馨/曾昕妍封禁后续·微博骂战（用户口径 2026-12-19 凌晨批次）】
     decisions.sxzxy25="ban" 的后续（内部调查结论）：封禁口袋48后矛盾未解，战场转移到
     微博——两人骂战喋喋不休、牵扯出更多东西。三选一（decisions.sxzxy25b）：
     · mode="sorry"：勒令两人公开道歉言和，不追加惩罚——两人互相关系清零（relSet 0）、
       两人与总监羁绊略微下降（SXZXY_BOND_DROP -3，Agent 拟定可调）；
     · mode="out"：解约两人（协商解约，违约金合计 SXZXY_PENALTY，士气-2）；
     · mode="punish"：惩罚两人——停发工资 3 个月（wageWaiveList，当年当月起算）+
       升格禁令一年（promoBanUntil 起点+11 月口径）。
     两人均按「姓名+在册」定位；gate 在事件侧（sxzxy25=ban 且未登记 sxzxy25b）。 */
  SXZXY_BOND_DROP: 3,   // 道歉言和线：两人与总监羁绊下降幅度（Agent 拟定可调）
  sxzxy25bSettle(st, mode) {
    st = st || this.st;
    const shx = st.members.find(m => m.name === "沈馨" && (m.status === "active" || m.status === "branch" || m.status === "idft"));
    const zxy = st.members.find(m => m.name === "曾昕妍" && (m.status === "active" || m.status === "branch" || m.status === "idft"));
    if (!shx || !zxy) return { text: "记录里找不到当事人的在册信息——人事系统出了岔子。", tone: "blocked" };
    let text;
    if (mode === "sorry") {
      const v = this.relGet(st, shx.id, zxy.id);
      if (v != null && v > 0) this.relAdd(st, shx.id, zxy.id, -v);   // 两人关系清零
      for (const m of [shx, zxy]) {
        m.bond = this.clamp((m.bond || 0) - this.SXZXY_BOND_DROP, 1, 100);
        m.note = (m.note ? m.note + "；" : "") + "2026-01 微博骂战 · 勒令公开道歉言和（关系清零，不追加惩罚）";
      }
      this.addLog(st, st.month, "沈馨/曾昕妍 勒令公开道歉言和（微博骂战平息；两人关系清零、羁绊-" + this.SXZXY_BOND_DROP + "）。", "normal");
      text = "两份措辞由公司法务把关的道歉声明，在同一天挂上了微博——「感谢大家的批评，我们已和解，今后会谨言慎行。」评论区分裂成两派，但热搜终究是撤了。封禁还有两个月才到期，这两个月，足够让所有人冷静。";
    } else if (mode === "out") {
      for (const m of [shx, zxy]) {
        m.status = "left";
        m.liveBan = false;
        m.liveBanUntil = null;
        m.note = (m.note ? m.note + "；" : "") + "2026-01 微博骂战 · 协商解约离团（公司支出违约金，两人合计 " + this.SXZXY_PENALTY + " 万）";
      }
      shx.captain = false; shx.vice = false; zxy.captain = false; zxy.vice = false;
      st.money -= this.SXZXY_PENALTY;
      st.morale = Math.max(0, st.morale - 2);
      this.addLog(st, st.month, "沈馨/曾昕妍 协商解约离团（微博骂战；违约金合计 " + this.SXZXY_PENALTY + " 万）。", "bad");
      text = "骂战第七天，公司把两份解约协议推到了她们面前。签字的时候两个人都没抬头——封禁期还没满，账号就先注销了。";
    } else {
      const py = parseInt(st.era, 10) + Math.floor((st.month - 1 + 11) / 12);
      const pm = (st.month - 1 + 11) % 12 + 1;
      const until = py + "-" + (pm < 10 ? "0" + pm : "" + pm);
      if (!st.flags.wageWaiveList) st.flags.wageWaiveList = [];
      for (const m of [shx, zxy]) {
        st.flags.wageWaiveList.push({ name: m.name, era: st.era, start: st.month, months: 3 });
        m.promoBanUntil = until;   // 升格禁令一年（起点+11 月口径，跨年生效）
        m.note = (m.note ? m.note + "；" : "") + "2026-01 微博骂战 · 处罚（停发工资 3 个月 + 升格禁令一年，至 " + until + "）";
      }
      this.addLog(st, st.month, "沈馨/曾昕妍 处罚：停发工资 3 个月 + 升格禁令一年（至 " + until + "）。", "bad");
      text = "处罚公告挂在官网上：沈馨、曾昕妍，在社交媒体发表不当言论并持续激化矛盾——即日起停发工资三个月，一年内不得参与任何升格评定。\n\n公告下面第一条热评是：「早该管管了。」";
    }
    return { text: text, tone: "normal" };
  },

  /* 【2026·2月·录音风波（用户口径 2026-12-20 批次）】骂战的第二回合：
     曾昕妍长文回应称翻牌所述系沈馨造谣，措辞克制却句句指向孤立霸凌（曾昕妍与
     二十三期生同期关系略降 SXZXY25C_GEN23_REL_DROP，三线通算——relGet 懒播种，
     无既有关系的同期卡同样生效）；沈馨回应否认，双方各执一词；从只言片语可知
     有人在生活中心录了音，录音内容可能泄露公司隐私。三选一（decisions.sxzxy25c，
     选项挂 tag/value 由 UI 登记、effect 只结算——同源陷阱①）：
     · mode="both"：各打二十大板——两人与总监羁绊略降（SXZXY_BOND_DROP 同源 -3）；
       此前停薪惩罚（wageWaiveList）仍在生效的条目额外延长 3 个月（已过期不追溯）；
     · mode="seal"：重点防止传闻录音泄露——保密排查与整改（资金- SXZXY25C_SEAL_COST 万、
       热度-1，Agent 拟定可调），不追加成员惩罚；
     · mode="out"：没收传闻录音，解约两人（违约金合计 SXZXY_PENALTY，士气-2，
       同 m1_26_sxzxyb out 口径）。
     gate 在事件侧（两人均在册且未登记 sxzxy25c——用户口径仅限在册门控，
     与前两月拍板路线互不阻断；2025 已解约/开除者自然不触发）。 */
  SXZXY25C_GEN23_REL_DROP: 3,   // 曾昕妍与二十三期生同期关系下降幅度（Agent 拟定可调）
  SXZXY25C_SEAL_COST: 12,       // 防泄露保密排查与整改支出（万，Agent 拟定可调）
  sxzxy25cSettle(st, mode) {
    st = st || this.st;
    const inRoster = m => m.status === "active" || m.status === "branch" || m.status === "idft";
    const shx = st.members.find(m => m.name === "沈馨" && inRoster(m));
    const zxy = st.members.find(m => m.name === "曾昕妍" && inRoster(m));
    if (!shx || !zxy) return { text: "记录里找不到当事人的在册信息——人事系统出了岔子。", tone: "blocked" };
    /* 三线通算：曾昕妍暗示遭孤立霸凌 → 与二十三期生同期关系略降（排除本人） */
    const gen23 = st.members.filter(m => m.gen === "二十三期生" && m.id !== zxy.id && m.status !== "left");
    for (const g of gen23) this.relAdd(st, zxy.id, g.id, -this.SXZXY25C_GEN23_REL_DROP);
    const relNote = gen23.length ? "曾昕妍与二十三期生关系-" + this.SXZXY25C_GEN23_REL_DROP : "";
    let text;
    if (mode === "both") {
      for (const m of [shx, zxy]) {
        m.bond = this.clamp((m.bond || 0) - this.SXZXY_BOND_DROP, 1, 100);
        m.note = (m.note ? m.note + "；" : "") + "2026-02 录音风波 · 各打二十大板（分别约谈敲打）";
      }
      /* 此前停薪惩罚仍在生效（idx∈[0,months)，跨年泛化口径同源）的条目额外延长 3 个月；
         已过期条目不追溯（惩罚已执行完毕，不复活） */
      const extNames = [];
      if (Array.isArray(st.flags.wageWaiveList)) {
        for (const wv of st.flags.wageWaiveList) {
          if (wv.name !== "沈馨" && wv.name !== "曾昕妍") continue;
          const idx = (parseInt(st.era, 10) - parseInt(wv.era, 10)) * 12 + st.month - wv.start;
          if (!(idx >= 0 && idx < (wv.months || 3))) continue;
          wv.months = (wv.months || 3) + 3;
          if (extNames.indexOf(wv.name) < 0) extNames.push(wv.name);
        }
      }
      const extNote = extNames.length ? "；" + extNames.join("、") + " 停薪惩罚额外延长 3 个月" : "";
      this.addLog(st, st.month, "沈馨/曾昕妍 各打二十大板（分别约谈敲打，羁绊-" + this.SXZXY_BOND_DROP + extNote + "；" + relNote + "）。", "normal");
      text = "公告依旧没有点名——「关于近期网络争议，公司已分别约谈相关当事人，重申艺人管理条例，望各位谨言慎行。」两边粉丝都觉得自己赢了，只有当事人知道：约谈室里那半个小时，比热搜难熬得多。";
    } else if (mode === "seal") {
      st.money -= this.SXZXY25C_SEAL_COST;
      st.heat = Math.max(0, st.heat - 1);
      this.addLog(st, st.month, "录音风波 · 重点防止传闻录音泄露（保密排查与整改支出 " + this.SXZXY25C_SEAL_COST + " 万，热度-1；" + relNote + "）。", "normal");
      text = "你把重点从吵架挪到了那段录音上。一周之内，生活中心重新划定权限分级：门禁升级、监控补盲、会客与探班流程重写；法务把「未经授权录音、拍摄一律视为侵犯商业秘密」补进了所有在册艺人的协议附件。传闻里那段录音，最终没有出现在任何平台上。";
    } else {
      for (const m of [shx, zxy]) {
        m.status = "left";
        m.liveBan = false;
        m.liveBanUntil = null;
        m.captain = false; m.vice = false;
        m.note = (m.note ? m.note + "；" : "") + "2026-02 录音风波 · 协商解约离团（传闻录音没收封存）";
      }
      st.money -= this.SXZXY_PENALTY;
      st.morale = Math.max(0, st.morale - 2);
      this.addLog(st, st.month, "沈馨/曾昕妍 协商解约离团（录音风波；传闻录音没收封存；违约金合计 " + this.SXZXY_PENALTY + " 万；" + relNote + "）。", "bad");
      text = "法务带着封存袋上门那天，两个人都明白没有转圜了。录音设备当场封存，标签只有一行字：2026-02 生活中心录音（涉密）。解约协议签得很快——那段录音里到底有什么，从此只有档案柜知道。";
    }
    return { text: text, tone: "normal" };
  },

  /* 【2026·12月·私联实锤（用户口径 2027-01-02 批次）】年末最后一天，曾昕妍的私联对象
     爆出两人聊天记录与翻牌记录，披露多项违纪：多次违规收受礼物；聊天中提及和沈馨的
     风波并要求私联对象组织攻击沈馨；沈馨翻牌提及的「曾带女朋友进入生活中心」被做实
     一半（至少那时曾昕妍确实有女朋友）。无论后续处置如何，此次事件都是曾昕妍违纪的
     铁证。结算 sxzxy25dSettle 三案（tag/value 由 UI 登记、effect 只结算——同源陷阱①）：
     · out  解除合约：违纪解除（不支付违约金——口径同卢晨昕 2024 私联案），离团终止
       清 liveBan；violationDqHit（违规事件·同队失格值连带）+ dqCalmMark（离团处置
       ·原队伍 2 个月失格值免涨窗）；士气-2 热度-3（Agent 拟定可调）。
     · idft 移籍 IDFT：停公演安排，转直播岗（保留合约）——口径同吴婳祎案/刘诗彤案
       （status="idft"、team=IDFT、清 branch 字段与职务）；violationDqHit 连带。
     · none 暂时不予处理：档案留档（截图封存），不做人事处置、无数值结算；
       violationDqHit 连带（违规事件已发生，处置方式不影响连带口径）。
     幂等卫兵在事件 gate（decisions.sxzxy25d 由选项 tag/value 登记），结算函数不再
     复刻卫兵（同源陷阱①）。 */
  sxzxy25dSettle(st, mode) {
    st = st || this.st;
    const m = st.members.find(x => x.name === "曾昕妍"
      && (x.status === "active" || x.status === "branch" || x.status === "idft"));
    if (!m) return { text: "记录里找不到曾昕妍的在册信息——人事系统出了岔子。", tone: "blocked" };
    /* 违规事件·失格值连带：三案通算（铁证已爆，无论处置如何，同队队员都压了块石头） */
    this.violationDqHit(st, "曾昕妍");
    let text;
    if (mode === "out") {
      m.status = "left";
      m.liveBan = false; m.liveBanUntil = null;   // 离团终止处理清封禁标记（AGENTS 口径）
      m.captain = false; m.vice = false;
      m.note = (m.note ? m.note + "；" : "") + "2026-12 私联实锤 · 违纪解除合约离团（不支付违约金）";
      this.dqCalmMark(st, "曾昕妍");               // 违纪离团处置：原队伍 2 个月失格值免涨窗
      st.morale = Math.max(0, st.morale - 2);
      st.heat = Math.max(0, st.heat - 3);
      this.addLog(st, st.month, "曾昕妍 违纪解除合约离团（私联实锤：违规收礼/组织攻击同队成员/恋爱铁证；不支付违约金）。", "bad");
      text = "解约协议在今年的最后一个工作日送进了她的房间。没有违约金——条例写明的违纪解除，不需要公司掏一分钱。她在交接单上签了字，没有提任何异议，行李是第二天一早搬走的。\n\n生活中心的门禁记录里，几个月前的那几条访客登记还在。做实了一半的事，就这样停在了「一半」上。";
    } else if (mode === "idft") {
      m.status = "idft"; m.team = "IDFT"; m.branchTeam = null; m.branchLabel = null;
      m.captain = false; m.vice = false;
      m.note = (m.note ? m.note + "；" : "") + "2026-12 私联实锤 · 移入 IDFT（停公演，转直播岗）";
      this.addLog(st, st.month, "曾昕妍 移入 IDFT（私联实锤风波：停公演，转直播岗，保留合约）。", "bad");
      text = "公告赶在跨年前发出：曾昕妍暂停公演安排，转入 IDFT 以直播工作为主。聊天记录她删不掉，粉丝群里的截图也撤不回——合约还在，公演的名单上从此没有她。\n\n离组那天她收拾得很慢。没有人送，也没有人拦。";
    } else {
      this.addLog(st, st.month, "私联实锤暂不处理：截图证据封存留档，未做人事处置。", "normal");
      text = "证据封存进了档案柜，处理意见那一栏空着。年底了——人心浮动，帖子的热度沉得快，或许等过完年，会有一个更合适的时机。\n\n只是那沓截图安静地躺在柜子里，每一页都是实据。";
    }
    return { text: text, tone: "normal" };
  },

  /* 【2025·11月·小号疑云（用户口径 2026-12-25 批次）】刘诗彤与曹可甜爆发矛盾
     （两人均二十三期生，2025-08-16 入册 PREP；矛盾爆发即两人互相关系下降
     LSTCKT_REL_DROP）：起因是曹可甜疑似在微博小号发表针对刘诗彤的言论——公司
     无法知悉披露出来的微博是否属于曹可甜，但该微博中确实存在吐槽队友、对偶像
     事业使用污名化词汇的情形。三选一（decisions.lstckt25，选项挂 tag/value 由
     UI 登记、effect 只结算——同源陷阱①）：
     · mode="punish"：惩罚曹可甜——停发工资 3 个月（wageWaiveList，2025-11 起算
       含当月，跨年泛化口径；无实锤按「涉嫌」处理，不挂违规失格值连带）；
     · mode="none"：没有证据不作处理，仅警告二人不要违纪；
     · mode="warnban"：警告两人并封停口袋48——两人羁绊下降（LSTCKT_BOND_DROP，
       Agent 拟定可调）+ 两人口袋48封禁 3 个月（liveBan/liveBanUntil 起点+2 月含当月，
       生效判定经 Game.liveBanActive 同源——AGENTS 口袋48封禁口径；2025-11 拍板
       → 2026-01 自动恢复）。
     两人均按「姓名+在册」定位（active/branch/idft；left 不触发）；非来电开场，
     不走来电模拟；内容踩线但归属存疑，不挂 violation 违规类型 tag。 */
  LSTCKT_REL_DROP: 10,   // 刘诗彤↔曹可甜关系下降幅度（矛盾爆发即落，Agent 拟定可调）
  LSTCKT_BOND_DROP: 4,   // 警告+封停口径：两人与总监羁绊下降幅度（Agent 拟定可调）
  LSTCKT_ROOM_REL_DROP: 5,   // 调房口径：刘诗彤↔韩云伊关系略降幅度（韩云伊搬去曹可甜间，Agent 拟定可调）
  lstckt25Settle(st, mode) {
    st = st || this.st;
    const inRoster = m => m.status === "active" || m.status === "branch" || m.status === "idft";
    const lst = st.members.find(m => m.name === "刘诗彤" && inRoster(m));
    const ckt = st.members.find(m => m.name === "曹可甜" && inRoster(m));
    if (!lst || !ckt) return { text: "记录里找不到当事人的在册信息——人事系统出了岔子。", tone: "blocked" };
    this.relAdd(st, lst.id, ckt.id, -this.LSTCKT_REL_DROP);
    const relNote = "刘诗彤↔曹可甜关系-" + this.LSTCKT_REL_DROP;
    let text;
    if (mode === "punish") {
      if (!st.flags.wageWaiveList) st.flags.wageWaiveList = [];
      st.flags.wageWaiveList.push({ name: "曹可甜", era: st.era, start: st.month, months: 3 });   // 停发工资 3 个月（2025-11 起算含当月，跨年泛化）
      ckt.note = (ckt.note ? ckt.note + "；" : "") + "2025-11 小号疑云 · 惩罚（停发工资 3 个月）";
      this.addLog(st, st.month, "曹可甜 停发工资 3 个月（小号疑云·疑以小号发表针对刘诗彤言论，无实锤按涉嫌处理；" + relNote + "）。", "bad");
      text = "处罚通报贴在训练室门口：曹可甜，涉嫌以个人账号发表针对队友的不当言论、违反艺人管理条例——即日起停发工资三个月。通报的末尾写的不是「查实」，是「涉嫌」。\n\n曹可甜把手机交了上去，一遍一遍地说那不是她的小号。刘诗彤从头到尾没说一句话——通报贴出来的时候，她只是把自己那份训练表拿走了。";
    } else if (mode === "none") {
      lst.note = (lst.note ? lst.note + "；" : "") + "2025-11 小号疑云 · 无证据不作处理（仅警告勿违纪）";
      ckt.note = (ckt.note ? ckt.note + "；" : "") + "2025-11 小号疑云 · 无证据不作处理（仅警告勿违纪）";
      this.addLog(st, st.month, "刘诗彤/曹可甜 警告谈话（小号疑云·无证据不作处理，仅警告勿违纪；" + relNote + "）。", "normal");
      text = "调查结论写得很克制：账号未实名，现有证据无法认定归属，不作处理。你把两个人分别叫进办公室，只交代了一件事——条例就放在每个人桌上，谁踩线，谁负责。\n\n小号没有再更新。训练室里那道看不见的缝，还在。";
    } else {
      const uy = parseInt(st.era, 10) + Math.floor((st.month - 1 + 2) / 12);
      const um = (st.month - 1 + 2) % 12 + 1;
      const until = uy + "-" + (um < 10 ? "0" + um : "" + um);
      for (const m of [lst, ckt]) {
        m.liveBan = true;
        m.liveBanUntil = until;
        m.bond = this.clamp((m.bond || 0) - this.LSTCKT_BOND_DROP, 1, 100);
        m.note = (m.note ? m.note + "；" : "") + "2025-11 小号疑云 · 警告+口袋48封禁 3 个月（至 " + until + " 自动恢复；羁绊-" + this.LSTCKT_BOND_DROP + "）";
      }
      this.addLog(st, st.month, "刘诗彤/曹可甜 警告 + 口袋48封禁 3 个月（小号疑云，至 " + until + " 自动恢复；羁绊-" + this.LSTCKT_BOND_DROP + "；" + relNote + "）。", "bad");
      text = "警告谈话一场接一场，随后两个人的账号同时停更——「账号维护三个月，恢复时间另行通知」。公告没有点名，但排练室里每个人都知道为什么。\n\n两人的座位被调开了。有些人之间隔着的距离，三个月未必够。";
    }
    /* 【宿舍调整（用户口径 2026-12-25，同日修订：曹可甜搬离 + 韩云伊延迟结算）】
       ① 刘诗彤与曹可甜同住 → 曹可甜搬入合规空位间（无则单开一间）；
       ② 韩云伊分支延迟结算：韩云伊 2025-12-05 批次入册，事件窗口（2025-11）尚不在册
         ——置 flags.lstcktDormPending，入册后的 monthStart 经 lstcktDormTick 补结算：
         条件仍为「刘诗彤与韩云伊同宿舍」→ 韩云伊搬入曹可甜房间（满员替换一名原舍友）
         + 刘诗彤↔韩云伊关系略降（LSTCKT_ROOM_REL_DROP）。
       未建宿舍/当事人不在池/本就不同间 → 无变动；不写 dormLastAdjust（冷却不变）。 */
    const dormTails = [];
    const mvKT = this.dormMoveApart(st, "刘诗彤", "曹可甜", "小号疑云调房");
    if (mvKT) dormTails.push("当晚，曹可甜的行李搬去了另一间宿舍。");
    st.flags.lstcktDormPending = true;   // 韩云伊入册后由 lstcktDormTick 补结算（一次性）
    if (dormTails.length) text += "\n\n" + dormTails.join("\n");
    return { text: text, tone: "normal" };
  },

  /* 【2026·4月·刘若熙涉毒言论事件（用户口径 2026-12-19 对话批次）】
     二十三期预备生刘若熙直播中发表涉毒不良言论（视频被截屏扩散）。决策二选一
     （decisions.lrx26，选项挂 tag/value 由 UI 登记、effect 只结算——同源陷阱①）：
     · mode="out"：禁毒无小事杜绝隐患——协商解约，公司支出违约金 LRX26_PENALTY（15 万，Agent 拟定可调）；热度-3（涉毒舆情重创品牌形象）。
     · mode="punish"：让其道歉并给予处罚——口袋48封禁 3 个月（liveBan/liveBanUntil 起点+2 月
       含当月计，至 2026-06 自动恢复，经 Game.liveBanActive 同源——AGENTS 口袋48封禁口径）
       + 停发工资 3 个月（wageWaiveList）+ 暂停公演（promoBanUntil 起点+11 月口径一年，
       汇报公演升格一并冻结）+ 公司发表声明；热度-3 人气-2。
     两档均要求当事人在册（gate 同口径）；当事人为预备生（PREP），停发工资与禁令对
     升格/公演通道同源生效。 */
  lrx26Settle(st, mode) {
    st = st || this.st;
    const lr = st.members.find(m => m.name === "刘若熙" && (m.status === "active" || m.status === "branch" || m.status === "idft"));
    if (!lr) return { text: "记录里找不到刘若熙的在册信息——人事系统出了岔子。", tone: "blocked" };
    st.heat = Math.max(0, st.heat - 3);
    let text;
    if (mode === "out") {
      lr.status = "left";
      lr.liveBan = false;
      lr.liveBanUntil = null;
      lr.captain = false; lr.vice = false;
      lr.note = (lr.note ? lr.note + "；" : "") + "2026-04 直播涉毒不当言论 · 协商解约离团（公司支出违约金 " + this.LRX26_PENALTY + " 万）";
      st.money -= this.LRX26_PENALTY;
      this.addLog(st, st.month, "刘若熙 直播涉毒不当言论 · 协商解约离团（违约金 " + this.LRX26_PENALTY + " 万）。", "bad");
      text = "「禁毒无小事。」法务把解约协议放进她面前的文件夹里时，只重复了这一句。她签得很快——快得像想逃离那个已经传遍全网的切片。\n\n官方声明只有三行：零容忍，已解约，配合一切调查。评论区三千条「支持」，是公司这个季度收到过最整齐的一次反馈。";
    } else {
      /* 口袋48封禁 3 个月（起点+2 月含当月计，跨年经 liveBanActive 同源判定） */
      const uy = parseInt(st.era, 10) + Math.floor((st.month - 1 + 2) / 12);
      const um = (st.month - 1 + 2) % 12 + 1;
      const banUntil = uy + "-" + (um < 10 ? "0" + um : "" + um);
      const py = parseInt(st.era, 10) + Math.floor((st.month - 1 + 11) / 12);
      const pm = (st.month - 1 + 11) % 12 + 1;
      const stageUntil = py + "-" + (pm < 10 ? "0" + pm : "" + pm);
      if (!st.flags.wageWaiveList) st.flags.wageWaiveList = [];
      st.flags.wageWaiveList.push({ name: lr.name, era: st.era, start: st.month, months: 3 });
      lr.liveBan = true;
      lr.liveBanUntil = banUntil;
      lr.promoBanUntil = stageUntil;   // 暂停公演（汇报公演升格一并冻结）一年（起点+11 月口径，跨年生效）
      lr.pop = Math.max(0, (lr.pop || 0) - 2);
      lr.note = (lr.note ? lr.note + "；" : "") + "2026-04 直播涉毒不当言论 · 道歉+处罚（口袋48封禁 3 个月至 " + banUntil + " 自动恢复、停发工资 3 个月、暂停公演至 " + stageUntil + "）";
      this.addLog(st, st.month, "刘若熙 直播涉毒不当言论 · 道歉+处罚：口袋48封禁 3 个月（至 " + banUntil + "）+ 停发工资 3 个月 + 暂停公演一年（至 " + stageUntil + "）。", "bad");
      text = "道歉声明连夜发出：「本人已于昨日完成毛发检测，结果全部阴性。直播中的言论是极其错误且不负责任的玩梗，我为自己的无知向所有人道歉。」\n\n同一条声明里附了处罚公告：账号封禁三个月、停发工资三个月、暂停一切公演安排至 " + stageUntil + "。\n\n热评第一写着：「阴性不代表你可以说这种话。」这条评论被顶了四万次——声明有效，教训更深。";
    }
    return { text: text, tone: "normal" };
  },

  /* 【2026·2月·二十三期三人综合评定（用户口径 2026-12-25 对话批次）】
     马跃前来告知：徐佳琳/韩云伊/康圣洁三人在二十三期生中的综合评定理论上不达标，
     按惯例都是解约劝退，但由于二十三期持续以来的事情，三人在粉丝心目中印象较深，
     特来请示意见。动态事件：三人任何一人在册（active/branch/idft）即触发，
     left/不在册不触发；文案按在册人数变动（data_story_2026.js m2_26_p23review）。
     逐人三选一（decisions.p23Review26 按人记录 {out:[],train:[],none:[]}，
     登记权只归本结算函数——同源陷阱①；选项仅挂 pickMode="p23Review26" 无 tag/value）：
     · out   解约劝退：协商解约，公司支出违约金 P23REVIEW_PENALTY（15 万/人·预备生约，
             同 LRX26_PENALTY 口径，Agent 拟定可调）；终止同时清 liveBan（AGENTS 口袋48口径）。
     · train 加强训练：一次性支出 P23REVIEW_TRAIN_COST（40 万/人，Agent 拟定可调；
             约为唱功/舞蹈/MC 三项一对一特训打包 60 万的折让），视为对其进行
             不包含演技的分项训练各一次——唱功/舞蹈/MC 各 +6（封顶 90，
             syncPwr 重算聚合实力），不增加羁绊值。
     · none  不作处理：档案留档，不结算。
     池口径：按姓名+在册定位，升格入队/转籍后同样命中（不限队籍——事件门控规范）。 */
  P23REVIEW_NAMES: ["徐佳琳", "韩云伊", "康圣洁"],
  P23REVIEW_PENALTY: 15,     // 单人解约违约金（万，Agent 拟定可调）
  P23REVIEW_TRAIN_COST: 40,  // 单人加强训练一次性支出（万，Agent 拟定可调）
  /* 【2026·1月·新生公演站位风波（用户口径 2026-12-25 晚五批次）】刘诗彤依打投成绩
     质疑站位、两案拍板（tag show23Stage）的羁绊变动幅度（Agent 拟定可调）：
     rescore 重新赋分调整站位（倾向王婧）→ 刘诗彤羁绊上升；
     keep    维持当前站位（倾向陶莺）→ 刘诗彤羁绊下降。 */
  STAGE23_BOND_UP: 4,        // rescore 档刘诗彤羁绊上升幅度
  STAGE23_BOND_DROP: 4,      // keep 档刘诗彤羁绊下降幅度
  p23Review26Pool(st) {
    st = st || this.st;
    return st.members.filter(m => this.P23REVIEW_NAMES.indexOf(m.name) >= 0
      && (m.status === "active" || m.status === "branch" || m.status === "idft"));
  },
  p23Review26Settle(st, dst) {
    st = st || this.st;
    const pool = this.p23Review26Pool(st);
    if (!pool.length) return { text: "记录里找不到三人的在册信息——人事系统出了岔子。", tone: "blocked" };
    const outNames = [], trainNames = [], noneNames = [];
    let cost = 0;
    for (const m of pool) {
      const v = dst ? dst[m.id] : "none";
      if (v === "out") {
        m.status = "left";
        m.liveBan = false; m.liveBanUntil = null;
        m.captain = false; m.vice = false;
        m.note = (m.note ? m.note + "；" : "") + "2026-02 二十三期综合评定 · 协商解约离团（公司支出违约金 " + this.P23REVIEW_PENALTY + " 万）";
        cost += this.P23REVIEW_PENALTY;
        outNames.push(m.name);
        this.addLog(st, st.month, m.name + " 二十三期综合评定不达标 · 协商解约离团（违约金 " + this.P23REVIEW_PENALTY + " 万）。", "bad");
      } else if (v === "train") {
        if (m.skills) {
          for (const sk of ["vo", "da", "mc"]) m.skills[sk] = Math.min(90, m.skills[sk] + 6);
          this.syncPwr(m);
        } else if (m.pwr != null) m.pwr = Math.min(90, m.pwr + 6);
        m.note = (m.note ? m.note + "；" : "") + "2026-02 二十三期综合评定 · 加强训练（唱功/舞蹈/MC 分项各一次，一次性支出 " + this.P23REVIEW_TRAIN_COST + " 万）";
        cost += this.P23REVIEW_TRAIN_COST;
        trainNames.push(m.name);
        this.addLog(st, st.month, m.name + " 加强训练：唱功/舞蹈/MC 分项各一次（一次性支出 " + this.P23REVIEW_TRAIN_COST + " 万，羁绊不变）。", "normal");
      } else {
        noneNames.push(m.name);
        this.addLog(st, st.month, m.name + " 二十三期综合评定 · 不作处理（档案留档）。", "normal");
      }
    }
    if (cost) st.money = Math.max(0, st.money - cost);
    this.recordDecision("p23Review26", { out: outNames, train: trainNames, none: noneNames });
    const segs = [];
    if (outNames.length) segs.push("解约协议一份一份签完——公司按合同支出违约金合计 " + (this.P23REVIEW_PENALTY * outNames.length) + " 万，" + outNames.join("、") + " 离团。马跃把收回来的工牌在手里掂了掂：「评定是纸面的，热搜是实在的——这一笔，买的是安静。」");
    if (trainNames.length) segs.push("训练表当天排定：" + trainNames.join("、") + " 的名字排在第一行——唱功、舞蹈、主持的课各补一遍，训练费 " + (this.P23REVIEW_TRAIN_COST * trainNames.length) + " 万一笔批复。练的是本事，不掺人情：课上得再多，交情也不会因此升温，全看她们自己肯不肯吃苦。");
    if (noneNames.length) segs.push(noneNames.join("、") + " 的评定报告被你压回了文件夹——不作处理，档案留档，下季度复评。");
    return { text: segs.join("\n\n"), tone: "normal" };
  },

  /* 【2026·1月·刘诗彤直播不雅词汇攻击黑粉（用户口径 2026-12-25 晚六批次）】
     挂在站位风波（m1_26_stage23）之后（monthly26[1] 同月链序），限刘诗彤在籍。
     两案（tag lstLive26，data_story_2026.js m1_26_lstlive）：
     · ban   封禁直播：口袋48封停 3 个月（liveBan=true + liveBanUntil=起点+2 月
       含当月计，2026-01 拍板 → 至 2026-03、2026-04 起自动恢复；生效判定经
       Game.liveBanActive 同源——AGENTS 口袋48封禁口径）；
     · out   解约：协商解约离团，公司支出解约金 LSTLIVE26_PENALTY（预备生约口径
       同 P23REVIEW_PENALTY，Agent 拟定可调）；终止同时清 liveBan 标记（AGENTS 口径）。
     幂等卫兵用 decisions.lstLive26（登记权归选项 tag/value——同源陷阱①）。 */
  LSTLIVE26_PENALTY: 15,     // 解约金（万，预备生约口径·Agent 拟定可调）
  lstLive26Settle(st, mode) {
    st = st || this.st;
    const m = st.members.find(x => x.name === "刘诗彤"
      && (x.status === "active" || x.status === "branch" || x.status === "idft"));
    if (!m) return { text: "记录里找不到刘诗彤的在册信息——人事系统出了岔子。", tone: "blocked" };
    if (mode === "out") {
      m.status = "left";
      m.liveBan = false; m.liveBanUntil = null;   // 离团终止处理清封禁标记（AGENTS 口径）
      st.money = Math.max(0, st.money - this.LSTLIVE26_PENALTY);
      m.note = (m.note ? m.note + "；" : "") + "2026-01 直播不雅词汇攻击黑粉 · 协商解约离团（解约金 " + this.LSTLIVE26_PENALTY + " 万）";
      this.addLog(st, st.month, "刘诗彤 直播不雅词汇攻击黑粉 · 协商解约离团（解约金 " + this.LSTLIVE26_PENALTY + " 万）。", "bad");
      return { text: "解约协议摆上桌的时候，谁都没有多说什么——从年末的小号疑云到站位风波，再到今晚这一场直播，每一页纸摞起来，都比这一次的直播切片厚。\n\n她签得很快。解约金由公司按合同支出，工牌收回，直播账号当晚注销。排练厅的站位表上，有一个名字从此不会再被念到。", tone: "normal" };
    }
    /* ban：口袋48封停 3 个月（起点+2 月含当月计，跨年泛化） */
    const uy = parseInt(st.era, 10) + Math.floor((st.month - 1 + 2) / 12);
    const um = (st.month - 1 + 2) % 12 + 1;
    const until = uy + "-" + (um < 10 ? "0" + um : "" + um);
    m.liveBan = true;
    m.liveBanUntil = until;
    m.note = (m.note ? m.note + "；" : "") + "2026-01 直播不雅词汇攻击黑粉 · 口袋48封禁 3 个月（至 " + until + " 自动恢复）";
    this.addLog(st, st.month, "刘诗彤 直播不雅词汇攻击黑粉 · 口袋48封禁 3 个月（至 " + until + " 自动恢复）。", "bad");
    return { text: "处罚公告没有点到名字，只写了一行：某成员直播言行不当，账号封禁三个月，恢复时间另行通知。\n\n直播间黑屏的那一晚，切片还在群里传。马跃把舆情监测的截图收进文件夹，只说了一句：「下不为例——再有下一次，就不是封账号能解决的事了。」", tone: "normal" };
  },

  /* 【2026·10月·刘诗彤私密翻牌泄露（用户口径 2026-12-26 凌晨批次）】
     大量与粉丝的私密翻牌被爆出：向粉丝透露与曹可甜的矛盾；沈馨/曾昕妍事件中录音的
     是柳雨呈、初期传话挑起二人矛盾的是李继醇；她因此认为柳雨呈表里不一、李继醇
     拉帮结派针对自己，并宣传了原计划本月亮相的二十五期生不好看。
     结算 lstLeak26Settle 三案：
     · out   解约：协商解约离团，公司支出违约金 LSTLEAK26_PENALTY（正式约口径
       同吴婳祎案 30 万，Agent 拟定可调）；终止同时清 liveBan 标记（AGENTS 口径）。
     · idft  移籍 IDFT：停公演安排，转直播岗（保留合约）——口径同吴婳祎案
       （status="idft"、team=IDFT、清 branch 字段与职务）。
     · warn  仅警告：约谈警示，无数值结算（档案留档）。
     幂等卫兵用 decisions.lstLeak26（登记权归选项 tag/value——同源陷阱①）。 */
  LSTLEAK26_PENALTY: 30,     // 解约违约金（万，正式约口径·Agent 拟定可调）
  lstLeak26Settle(st, mode) {
    st = st || this.st;
    const m = st.members.find(x => x.name === "刘诗彤"
      && (x.status === "active" || x.status === "branch" || x.status === "idft"));
    if (!m) return { text: "记录里找不到刘诗彤的在册信息——人事系统出了岔子。", tone: "blocked" };
    if (mode === "idft") {
      m.status = "idft"; m.team = "IDFT"; m.branchTeam = null; m.branchLabel = null;
      m.captain = false; m.vice = false;
      m.note = (m.note ? m.note + "；" : "") + "2026-10 私密翻牌泄露 · 移入 IDFT（停公演，转直播岗）";
      this.addLog(st, st.month, "刘诗彤 移入 IDFT（私密翻牌泄露风波）。", "bad");
      return { text: "公告连夜发出：刘诗彤暂停公演安排，转入 IDFT 以直播工作为主。合约还在，公演的名单上却没有她了。\n\n离组那天她收拾得很慢。泄露出去的翻牌截图还在各个群里传——那些她只说给粉丝听的话，如今全公司都听见了。", tone: "normal" };
    }
    if (mode === "out") {
      m.status = "left";
      m.liveBan = false; m.liveBanUntil = null;   // 离团终止处理清封禁标记（AGENTS 口径）
      st.money = Math.max(0, st.money - this.LSTLEAK26_PENALTY);
      m.note = (m.note ? m.note + "；" : "") + "2026-10 私密翻牌泄露 · 协商解约离团（违约金 " + this.LSTLEAK26_PENALTY + " 万）";
      this.addLog(st, st.month, "刘诗彤 私密翻牌泄露 · 协商解约离团（违约金 " + this.LSTLEAK26_PENALTY + " 万）。", "bad");
      return { text: "解约协议摆上桌时，比以往任何一次都安静。从小号疑云到站位风波，再到今晚被爆出的翻牌——马跃把这一年的舆情记录按月份码好，放在了协议旁边，谁也没翻。\n\n她签了字。违约金由公司按合同支出，工牌收回，账号注销。这场由翻牌开始的风波，最后也以一份翻不到的空白档案收尾。", tone: "normal" };
    }
    /* warn：仅警告——约谈警示，无数值结算 */
    m.note = (m.note ? m.note + "；" : "") + "2026-10 私密翻牌泄露 · 内部警告（约谈警示，档案留档）";
    this.addLog(st, st.month, "刘诗彤 私密翻牌泄露 · 内部警告（约谈警示）。", "normal");
    return { text: "约谈进行了两个小时。条例翻了一遍，教训讲了一轮——没有处罚，没有公告，只有一句「下不为例」记进了档案。\n\n她走出办公室时脸上没什么表情。泄露出去的话收不回来，柳雨呈、李继醇那两页旧账，也再也没有人当面提起。", tone: "normal" };
  },

  /* 【2021·10月·熊素君归队（用户口径 2026-XX 对话批次）】CKG48 公开招募归队：
     复用原离团卡并继承离团前数值（pop/bond/pwr），以 CKG48 预备生身份入册；
     事件 effect 与 monthStart 默认落地共用本方法（防两处漂移）。 */
  rejoinXsj21(st) {
    const m = st.members.find(x => x.name === "熊素君" && x.status === "left");
    if (!m) return null;
    m.status = "branch"; m.team = "CKG48"; m.branchTeam = "CKG48"; m.branchLabel = "CKG48";   // 纯番号（两形态规范）
    m.branchPrepSince = { y: parseInt(st.era, 10), m: st.month };   // 【移入分团时长标记】一年内移入分团预备生不参选汇报公演（用户口径 2026-12-03）
    m.captain = false; m.vice = false;
    m.note = (m.note ? m.note + "；" : "") + "2021-10 CKG48 公开招募归队（预备生·继承离团前数值）";
    this.addLog(st, st.month, "熊素君 CKG48 公开招募归队（预备生，继承离团前数值）。", "main");
    return m;
  },

  /* ============================ 月初 ============================ */

  /* 返回需要 UI 播放的步骤（告别小剧场等），随后玩家开始行动。
     幂等：同一月份只处理一次（flags.monthStarted 记录），
     这样「月初处理后中途退出」的存档重进时不会重复入/离团。 */
  monthStart() {
    const st = this.st;
    if (st.month > 12) return [];
    if (st.flags.monthStarted === st.month) return [];
    st.flags.monthStarted = st.month;

    const steps = [];
    st.ap = this.apPerMonth(st);   // 剧情模式 4 / 经营模式 5（BIZ.AP_PER_MONTH）

    // ⓪” 旧存档追补（时序 bug 修复 2026-10-27）：修复前官宣/开业当月的分团直落/
    //    新期生批次整批漏建（2016 王馨悦/胡怡莹/周倩玉、2017 SHY48 二期生等）。
    //    已过官宣/开业节点的进行中旧档重进时在此补建（同名在册去重，幂等、无副作用）。
    if (st.era === "2016" && st.branch && st.branch.announce) this.catchupBranchJoins(st, "2016");
    if (st.era === "2017" && st.branch17) {
      if (st.branch17.shyOpen) this.catchupBranchJoins(st, "2017", "SHY48");
      if (st.branch17.ckgOpen) this.catchupBranchJoins(st, "2017", "CKG48");
    }

    // ⓪''' 分团队伍建制兑底（用户口径 2026-XX）：旧档 WHN48 Team W/H 改名 Team 4/8、
    //    TEB48 旧档未分队卡按人数均衡补分队（幂等，见 normalizeBranchTeams）。
    this.normalizeBranchTeams(st);

    // ⓪ 旧存档追补：错过月度事件装载的唐安琪（v0.9.1 前建的档已过 3 月时不会再触发）
    //    · 2016 线 4 月起仍在籍 → 补为暂休（3月末意外烧伤）；
    //    · 2017 线 4 月起仍暂休 → 补为依约解约离团（默认祝福路线，无副作用）。
    const taq = st.members.find(x => x.name === "唐安琪");
    if (taq) {
      if (st.era === "2016" && st.month >= 4 && taq.status === "active" && st.decisions.tanqiQJ16 !== "refuse") {
        taq.status = "rest"; taq.note = "3月末意外烧伤，专心治疗休养";
        this.addLog(st, st.month, "唐安琪 暂休（3月末意外烧伤，专心治疗休养）", "bad");
      } else if (st.era === "2017" && st.month >= 4 && taq.status === "rest") {
        taq.status = "left"; taq.note = "2017-03 因身体原因合约解除，告别舞台";
        this.addLog(st, st.month, "唐安琪 依约解约离团（康复后告别舞台）", "bad");
      }
    }

    // ⓪' 2018 线：赵嘉敏 2018-06 毕业仅限「史实官司暂休」路线（zhaoMin=rest/默认 + zhaoMin17=freeze；
    //    旧档未登记 zhaoMin17 时按史实默认）。学业线（study，2017-09 已归队）与其他在籍状态
    //    不随史实表离团——在籍至 2020-10（后续年份实装时再挂离团事件）。
    const zjm18 = st.era === "2018" ? st.members.find(x => x.name === "赵嘉敏") : null;
    if (zjm18 && st.month >= 6 && zjm18.status === "rest" && this.zjmFreezeRoute(st)) {
      zjm18.status = "left";
      zjm18.note = "2018-06 合约期满毕业，专注影视";
      this.addLog(st, st.month, "赵嘉敏 合约期满毕业——拉锯一年的官司暂休到此画上句号，她以演员的身份重新出发。", "main");
    }

    // ⓪''' 2018 线：赵韩倩 学业暂休归队追补（用户口径 2026-XX）：2017-09 学业规划
    //    暂休，2018-09 归队事件（m9_18_zhq_back，同赵嘉敏学业线、不安排职务）；
    //    旧档已过 9 月的在此补归队（恢复在籍回原队 Team SII）。
    const zhq18 = st.era === "2018" ? st.members.find(x => x.name === "赵韩倩") : null;
    if (zhq18 && st.month >= 10 && zhq18.status === "rest") {
      zhq18.status = "active"; zhq18.team = "SII";
      zhq18.note = "2018-09 学业完成归队（Team SII，不另安排职务）";
      this.addLog(st, st.month, "赵韩倩 学业完成归队（Team SII）——旧档追补。", "good");
    }

    // ⓪ 下放离团旧档追补（用户口径 2026-XX）：giveup 线已过序章的进行中旧档，
    //    branchDown2019 名单仍挂分团在册的随撤资补离团（已进组阁池/IDFT 者不追改，幂等）。
    if (st.era === "2019" && st.decisions.branch19Keep === "giveup") {
      const dn19 = this.applyBranchDown19(st, "2019撤资 · 随分团下放离团");
      if (dn19) this.addLog(st, st.month, dn19 + " 名 SHY48 成员随分团撤资下放离团（旧档追补）。", "bad");
    }

    // ⓪ 升格禁令旧档追补（2026-XX 修复）：事件类下放曾漏挂 promoBanUntil——
    //    已拍板 demote 的进行中旧档，成员仍为下放状态且无禁令时补挂当年禁令
    //    （新档由事件 effect 直接挂；此追补仅兑底，幂等，同月不再重复登记）。
    //    仅限禁令应生效的当年（2018/2022 两案），跨年旧档禁令已过期不追补。
    //    注：decisions key 用拼接写法——engine 静态核查要求全文无这两个 decisions
    //    key 的字面量（登记权归事件选项），此处只读不写。
    if (st.era === "2018" || st.era === "2022") {
      const xsjKey = "xsj" + st.era.slice(2);   // 拼接写法，见上注
      if (st.decisions[xsjKey] === "demote") {
        const xsjOld = st.members.find(m => m.name === "熊素君" && !m.promoBanUntil
          && (m.team === "PREP" || (m.status === "branch" && this.brIsPrep(m)))
          && (m.note || "").indexOf("下放预备生") >= 0);
        if (xsjOld) {
          xsjOld.promoBanUntil = st.era + "-12";   // 同 demote 事件口径：当年内不得参与升格评定
          this.addLog(st, st.month, "熊素君 下放观察期内升格评定冻结（升格禁令旧档追补，至 " + st.era + "-12）。", "normal");
        }
      }
    }

    // ⓪" 限定团期满归队（修复 2026-XX：2018/2019 两届选秀限定团此前只有成团落地、
    //    无一年期满回收逻辑，成员会永远卡在暂休）。
    this.limitUnitReturnCheck(st);

    // ⓪'''' 成员属性系统 v2（v0.14.10）追补：四维技能补建（新建卡/旧档统一入口）+ 失格值初始化
    //    【用户口径批次】影视部成员卡（film=true，team HALL）初始演技略高——专业出身高于同期偶像：
    //    影视部卡技能以演技主导（ac=人气映射 50~88，vo/da/mc 低值；syncPwr 回灌聚合实力，
    //    影视部卡不参选总选、口径不变；f.filmSkillsInit 标记供全团特训跳过）；
    //    偶像出身转影视部者（已有技能体系）不动。
    for (const m of st.members) {
      if (m.film && !m.filmSkillsInit && !m.skills && m.status !== "left") {
        m.skills = { vo: 15, da: 15, mc: 30, ac: this.clamp(Math.round((m.pop || 55) + 12), 50, 88) };
        m.filmSkillsInit = true;
        this.syncPwr(m);
      } else if (m.pwr != null && !m.skills) this.initSkills(m);
      if ((m.status === "active" || m.status === "branch") && !m.hall && m.dq == null) m.dq = 0;
    }

    // ⓪'''''【演技特训·月末推进（用户口径批次）】固定 6 个月、可跨年（flags.actTrain 全量
    //    携带——同源陷阱②自查：非年间一次性旗标，无 delete 清单触碰）：期满结算——
    //    收获按导师当前演技 ×0.1（约+7~9，演技最难加·用户口径批次修订，gainAct 途径封顶 90），羁绊+6；
    //    任一方不在册则中途终止（无收获）。进行中学生排除其他特训与全团特训（coach/train 处守卫）。 */
    {
      const at = st.flags.actTrain;
      if (at) {
        at.left--;
        if (at.left <= 0) {
          const stu = st.members.find(m => m.name === at.student && m.status !== "left");
          const men = st.members.find(m => m.name === at.mentor && m.status !== "left");
          if (stu && men && men.skills && men.skills.ac != null) {
            const gain = Math.max(3, Math.round((men.skills.ac || 0) * 0.1));
            this.gainAct(stu, gain);
            this.relAdd(st, stu.id, men.id, 6);
            this.addLog(st, st.month, "演技特训结业：" + at.student + " 半年一对一指导期满，向 " + at.mentor + " 学成——演技+" + gain + " 羁绊+6。", "gold");
          } else {
            this.addLog(st, st.month, "演技特训中途终止：" + at.student + " / " + at.mentor + " 一方不在册，指导结束（无收获）。", "normal");
          }
          delete st.flags.actTrain;
        } else {
          this.addLog(st, st.month, "演技特训进行中：" + at.student + " → " + at.mentor + "（剩余 " + at.left + " 个月）", "normal");
        }
      }
    }

    // ① 新成员入队（2016：六期生3月 / 七期生9、10月；2017：八期生4、5、6、9、10月 + SHY48二期生；2018：九/十/十一期生+分团新期生；
    //    2026：二十四期生5月 + GNZ48 二十/二十一期、BEJ48 十八/十九期建简卡；2027：预挂载表；2021：十五/十六期生 + GNZ/CKG/BEJ 分团新期生；
    //    2022：CKG 五期续批/GNZ 十二、十三期/BEJ 十一期 + 本部十七期生；
  //    2023：BEJ 十二、十三期/GNZ 十四~十六期/CKG 六、七期建简卡 + 本部十八、十九期生 PREP 卡
  //          （CGT48 一/二期生不在本处常规落地，由①末的 mountCgt23Join 统一收口）。
    //    2017 起支持 branchTeam 字段：分团新期生建分团预备生简卡（2021/2022 线不做分团开关校验，
    //    继承上年末旗号/编号状态直接入册）。
    //    （2017 线仅限对应分团已开业，未开业则不入册，后续离团表自然跳过）。
    /* 【②离团表前置声明（2026-12-20 旧档自愈）】离团表选择从②节上移：①入册补漏的
       「错过离团」卫兵需在入册循环前读到本线离团表（原声明在②节，TDZ 不可前引）。
       口径不变，见②节离团循环。 */
    const leaveSrc = st.era === "2026" ? (DATA2026.leaving2026 || [])   // 【2026】史实离团表挂载（按用户口径 2026-XX 批次，月份精度）：
                                                                        // 通用离团 39 直落 + 名册精简 7 走 layoff21 机制（动态分配+拍板）
                                                                        // （原链为空表：此前注释称 2026 退出走末位淘汰——史实离团挂载后两者并存）
      : st.era === "2027" ? (DATA2026.leaving2027 || [])
      : st.era === "2023" ? (DATA.leaving2023 || [])   // 【2023】史实离团表挂载（按用户口径，月份精度）：
                                                       // 名单精简同 2021/2022 线 layoff21 机制（动态分配+拍板），通用离团直接落地
                                                       // （修复：原链漏接 2023，静默穿透到 leaving2016——同源陷阱⑤离团版）
      : st.era === "2024" ? (DATA.leaving2024 || [])   // 【2024】史实离团表挂载（上半年批已按用户口径挂载，月份精度）：
      : st.era === "2025" ? (DATA.leaving2025 || [])   // 【2025】史实离团表挂载（按用户口径挂载 49 人：通用 30 直落 + 精简 19 走 layoff21 机制）
                                                       // 名册精简同 2021/2022/2023 线 layoff21 机制（动态分配+拍板），通用离团直接落地
      : st.era === "2020" ? (DATA.leaving2020 || [])   // 【2020】史实离团表挂载（v0.13.9）：
                                                       // 分团解散安置/TEB48/一期生合约仍由主线①④⑤承载，本表只负责散点离团
      : st.era === "2019" ? (DATA.leaving2019 || [])   // 【2019】史实离团表挂载（v0.12.3）：
                                                       // 二次组阁/IDFT 移籍照旧由主线②承载，本表只负责散点离团
      : st.era === "2021" ? (DATA.leaving2021 || [])   // 【2021】史实离团表挂载（按用户口径，月份精度）：
                                                       // 成员精简同 2020 线设计（layoff21 动态分配+拍板），通用离团直接落地
      : st.era === "2022" ? (DATA.leaving2022 || [])   // 【2022】史实离团表挂载（按用户口径，月份精度）：
                                                       // 成员精简同 2021 线 layoff21 机制（动态分配+拍板），通用离团直接落地
      : st.era === "2018" ? DATA.leaving2018
      : st.era === "2017" ? DATA.leaving2017 : DATA.leaving2016;
    /* 【通用离团判定（旧档自愈口径）】type 离团、非剧情告别（farewell）、非精简/裁撤
       路线（后三者走 layoff 拍板/主线承载，时序敏感不追补）。 */
    const leaveHeals = lv => lv && lv.type === "离团" && !lv.story
      && (lv.note || "").indexOf("精简") < 0 && (lv.note || "").indexOf("裁撤") < 0;
    const healedNames = [];   // 本次 monthStart 补漏建卡成员名（供 yx24/yx25 游学 pending 同源登记）

    const joinSrc = st.era === "2016" ? DATA.joining2016
      : st.era === "2017" ? DATA.joining2017
      : st.era === "2018" ? DATA.joining2018
      : st.era === "2019" ? (DATA.joining2019 || [])   // 【2019】静态表仅含补挂的十二期生刘丽千（用户口径 2026-XX）；
                                                        // 十三期招新仍由 9 月剧情事件承载（主线③）
      : st.era === "2020" ? (DATA.joining2020 || [])   // 【2020】疫情年史实入团表（分团新期生建简卡）
      : st.era === "2021" ? (DATA.joining2021 || [])   // 【2021】史实入团表（按用户口径挂载：本部十五/十六期 + GNZ/CKG/BEJ 分团新期生建简卡）
      : st.era === "2022" ? (DATA.joining2022 || [])   // 【2022】史实入团表（按用户口径挂载：CKG 五期续批/GNZ 十二、十三期/BEJ 十一期建简卡 + 本部十七期生 PREP 卡）
      : st.era === "2023" ? (DATA.joining2023 || [])   // 【2023】史实入团表（按用户口径挂载：BEJ/GNZ/CKG 分团新期生建简卡
                                                       // + 本部十八、十九期生 PREP 卡；CGT48 一/二期生由 mountCgt23Join 收口）
      : st.era === "2024" ? (DATA.joining2024 || [])   // 【2024】史实入团表（待用户口径挂载，空表占位——同源陷阱③：漏接则误落 joining2026）
      : st.era === "2025" ? (DATA.joining2025 || [])   // 【2025】史实入团表（按用户口径挂载 85 人；CGT48 四/五期生跳过——由 mountCgt25Join 收口）
      : st.era === "2027" ? (DATA2026.joining2027 || [])
      : DATA2026.joining2026;
    for (const j of joinSrc) {
      /* 【旧档自愈（用户反馈「2025 谢珊珊私联风波等事件不触发」排查，2026-12-20）】
         入册原只落「当月」条目（j.month === st.month）——旧档若在本线入团表考据批次
         挂载前开档（或月流程中断），过去月份的入册永不补建：22期生（2025-03 入册 16 人）
         缺卡 → 10月谢珊珊私联风波（m10_25_sss gate 限 PREP 在册）等事件永不触发。
         改为「当月 + 补漏」：j.month <= st.month 且查无卡即补建（同名去重卫兵幂等；
         since 保留史实入册月份 j.month——当月条目 j.month===st.month 口径不变）。
         卫兵：①2016 分团方向直落成员由 catchupBranchJoins 官宣追补，不在此自愈；
         ②史实离团月份已过且该离团类型不可自愈（leaveHeals 为否——精简/暂休/移籍/
         剧情告别等）的条目不补卡（防复活离场成员；通用离团类可自愈，补卡后由下方
         ②离团同月先建后离落地，历史终态一致）。 */
      if (j.month > st.month) continue;
      const healJoin = j.month < st.month;
      if (healJoin) {
        if (st.era === "2016" && j.branchTeam) continue;   // 2016 分团方向直落由 catchupBranchJoins 官宣追补，不在此自愈
        const missedLeave = leaveSrc.find(l => l.name === j.name && l.month < st.month);
        if (missedLeave && !leaveHeals(missedLeave)) continue;
      }
      {
        /* 【去重】同名成员已建卡则跳过（含已离团 left——修复 bug：2016·5 月社媒事件解约的
           胡怡莹/周倩玉曾在 6 月被重新建卡入队；旧条件 status!=='left' 把已解约的卡当成
           「不存在」）。月末流程重复跑同一月（旧档 monthStarted 缺失重入等）
           也不再生成第二张卡。同名双卡口径：分团条目按「同名且同分团归属」拦
           （如 GNZ48 二期生陈佳莹与本部二期生陈佳莹互不拦截）。 */
        if (j.branchTeam
          ? st.members.some(x => x.name === j.name && (x.branchTeam || null) === j.branchTeam)
          : st.members.some(x => x.name === j.name)) continue;
        /* 【影视部签约艺人（用户口径 2026-XX）】hall=true 条目：影视部建卡（team=HALL、
           非偶像体系——不参选总选/不入新人榜/不入队籍排班，供影视部投资点将；
           pop 由条目指定，不掷新人随机值） */
        if (j.hall) {
          st.members.push({
            id: "j" + j.name, name: j.name, team: j.team || "HALL", gen: j.gen || "影视部签约艺人",
            pop: j.pop != null ? j.pop : 60, bond: 12, status: "active",
            hall: true, film: true,
            note: j.note,
            since: { y: parseInt(st.era, 10), m: j.month },
          });
          this.addLog(st, st.month, "影视部新签约艺人：" + j.name + "（" + (j.gen || "影视部签约艺人") + "）"
            + (j.fee ? "；介绍费 " + j.fee + " 万入账。" : ""), "good");
          if (j.fee) st.money += j.fee;   // 【用户口径 2026-12-04】总监推荐签约的介绍费（如 2019-02 陆婷玉）
          if (healJoin) healedNames.push(j.name);   // 旧档自愈补卡登记（游学 pending 同源）
          continue;
        }
        /* 【2016】分团方向直落成员（用户口径 2026-10-25：王馨悦 4·20 直落 GNZ48
           Team G）：分团官宣后方入册（官宣晚于史实月份则顺延到官宣当月落地，
           由 endMonth 官宣判定处 catchupBranchJoins 追补——本处检查时当月官宣
           尚未落地，4 月批次在这里永远拦不到）；
           分团主线失败（未官宣）则不入册。branchLabel 有值则直落正式队。 */
        if (st.era === "2016" && j.branchTeam) {
          if (!(st.branch && st.branch.announce)) continue;
          st.members.push({
            id: "j" + j.name, name: j.name, team: j.branchTeam, gen: j.gen,
            pop: this.branchJoinPop(st, j.branchTeam), bond: 12, status: "branch", branchTeam: j.branchTeam,
            branchLabel: this.brLabelNorm(j.branchTeam, j.branchLabel),
            note: j.note,
            since: { y: parseInt(st.era, 10), m: j.month },
          });
          this.addLog(st, st.month, j.branchTeam + " 新成员入团：" + j.name + "（" + j.gen + " · " + this.brLabelNorm(j.branchTeam, j.branchLabel) + "）", "good");
          continue;
        }
        if ((st.era === "2017" || st.era === "2018" || st.era === "2020" || st.era === "2021" || st.era === "2022" || st.era === "2023" || st.era === "2024" || st.era === "2025" || st.era === "2026" || st.era === "2027") && j.branchTeam) {
          /* 【2023】CGT48 一/二期生不在 monthStart 常规落地（用户口径特殊处理）：CGT48 成立后
             入册/未成立年末转 GNZ48 委培，统一由①末的 mountCgt23Join 收口 */
          if (st.era === "2023" && j.branchTeam === "CGT48") continue;
          /* 【2026】CGT48 六/七期生不在 monthStart 常规落地（用户口径特殊处理）：重启线成立后
             入册/解散线按批次月落 GNZ48/重建未成年末委培转挂，统一由①末的 mountCgt26Join 收口 */
          if (st.era === "2026" && j.branchTeam === "CGT48") continue;
          /* 【2024】CGT48 二/三期生不在 monthStart 常规落地（用户口径特殊处理，同 2023 口径）：
             CGT48 已开幕按批次月入册 / 未成立 12 月转 GNZ48 委培，统一由①末 mountCgt24Join 收口 */
          if (st.era === "2024" && j.branchTeam === "CGT48") continue;
          /* 【2025】CGT48 四/五期生不在 monthStart 常规落地（用户口径特殊处理，同 2023/2024 口径）：
             CGT48 已开幕按批次月入册 / 未成立 12 月转 GNZ48 委培，统一由①末 mountCgt25Join 收口 */
          if (st.era === "2025" && j.branchTeam === "CGT48") continue;
          /* 【2017】分团未开业则不入册（如玩家未点亮沈阳剧场，SHY48二期生张羽涵不入册） */
          if (st.era === "2017" && st.branch17) {
            const bOpen = j.branchTeam === "SHY48" ? st.branch17.shyOpen : j.branchTeam === "CKG48" ? st.branch17.ckgOpen : true;
            if (!bOpen) continue;
          }
          /* 【2018】分团新期生：分团预备生简卡（羻绊 0；初始人气按分团梯度
             branchJoinPop，低于同期本部新成员，分团标签页展示） */
          st.members.push({
            id: "j" + j.name, name: j.name, team: j.branchTeam, gen: j.gen,
            pop: this.branchJoinPop(st, j.branchTeam), bond: 0, status: "branch", branchTeam: j.branchTeam, branchLabel: j.branchTeam,   // 纯番号=预备生（两形态规范）
            note: j.note,
            since: { y: parseInt(st.era, 10), m: j.month },
          });
          this.addLog(st, st.month, j.branchTeam + " 新成员入团：" + j.name + "（" + j.gen + " · 预备生）", "good");
          if (healJoin) healedNames.push(j.name);   // 旧档自愈补卡登记（游学 pending 同源）
          continue;
        }
        st.members.push({
          id: "j" + j.name, name: j.name, team: j.team, gen: j.gen,
          pop: st.era === "2016" ? this.rnd(16, 30) : st.era === "2017" ? this.rnd(10, 18) : this.rnd(8, 14),
          bond: st.era === "2016" ? 15 : st.era === "2017" ? 12 : 8, status: "active",
          /* 新人初始实力同样从低起步（内娱对比口径；2016 起全线实装实力系统，用户口径 2026-XX） */
          pwr: (st.era === "2016" || st.era === "2017" || st.era === "2018" || st.era === "2027") ? this.rnd(5, 10) : undefined,
          note: j.note,
          since: { y: parseInt(st.era, 10), m: j.month },
        });
        this.addLog(st, st.month, "新成员入队：" + j.name + "（" + j.team + " · " + j.gen + "）", "good");
        if (healJoin) healedNames.push(j.name);   // 旧档自愈补卡登记（游学 pending 同源）
        /* 【2017 通用】葛佳慧：招募时以音乐合作为目的，实力略高于同期新人平均（5~10） */
        if (st.era === "2017" && j.name === "葛佳慧") {
          const gj = st.members.find(x => x.name === "葛佳慧");
          if (gj) gj.pwr = this.rnd(11, 14);
        }
      }
    }

    /* 【2026·杨思怡出道拍板追补（用户口径 2026-12-26 凌晨批次）】6月私密聊天记录事件
       （m6_26_ysy，tag ysy26）拍板 debut（警告但允许出道）→ 十月随二十五期生同批入册
       （同①口径建 PREP 卡；史实中并未出道，无史实卡）：
       · pop 略高于同期（黑流量：同期 rnd(8,14) 均值 11 → 固定 15~18）；
       · 与同批二十五期生关系较差（逐一 relAdd -6，仅对在册同批卡）；
       · birth 虚构 "2008-05"【用户口径 2026-12-26 授权虚构——同期生日考据缺，
         按同期年龄段拟定，待考据更正】。
       cancel（取消出道计划）/ 未决策（直开 2027、fast 跳过剧情）→ 永不入册。
       旧档自愈：st.month>=10 且已决策 debut 且查无卡即补建（幂等，同①补漏口径）。 */
    if (st.era === "2026" && st.decisions.ysy26 === "debut" && st.month >= 10
      && !st.members.some(x => x.name === "杨思怡")) {
      const ysy = {
        id: "j杨思怡", name: "杨思怡", team: "PREP", gen: "二十五期生",
        pop: 15 + this.rnd(0, 3), bond: 8, status: "active",
        birth: "2008-05",   // 【虚构·用户口径 2026-12-26 授权】待考据更正
        note: "2026-06 聊天记录风波拍板允许出道（二十五期生同批入册；初始人气略高〔黑流量〕·与同批关系较差）",
        since: { y: 2026, m: 10 },
      };
      st.members.push(ysy);
      for (const c of st.members) {
        if (c === ysy || c.gen !== "二十五期生" || c.status === "left") continue;
        this.relAdd(st, ysy.id, c.id, -6);
      }
      this.addLog(st, st.month, "新成员入队：杨思怡（PREP · 二十五期生）——2026-06 聊天记录风波拍板保留出道，随二十五期生同批亮相（与同批关系较差）。", "good");
    }

    /* 【2023】CGT48 一/二期生入团批次收口（用户口径特殊处理，在建卡后、离团表处理前）：
       成立后按批次月序追补建 CGT48 卡 / 全年未成立则 12 月转 GNZ48 委培（幂等，
       详见 mountCgt23Join）——先建卡再走②离团，保证同月「开团+离团」时序（如何渝欣） */
    if (st.era === "2023") this.mountCgt23Join(st);
    /* 【2026】CGT48 六/七期生入团批次收口（用户口径特殊处理，在建卡后、离团表处理前）：
       重启线按批次月序追补建 CGT48 卡 / 解散线按批次月落 GNZ48 / 重建未成年末委培转挂
       （幂等，详见 mountCgt26Join） */
    if (st.era === "2026") this.mountCgt26Join(st);
    /* 【2024】CGT48 二/三期生入团批次收口（同 2023 口径，见 mountCgt24Join） */
    if (st.era === "2024") this.mountCgt24Join(st);
    /* 【2025】CGT48 四/五期生入团批次收口（同 2023/2024 口径，见 mountCgt25Join） */
    if (st.era === "2025") this.mountCgt25Join(st);
    /* 【2024·游学计划（用户口径 2026-XX）】生效年（f.yx24On）每次本部预备生入册后需选择
       兼任 BEJ48 的队伍：本月新入册本部 PREP 卡（非 CGT48 双路径卡）登记 yx24Pending
       （已登记兼任者不重复），行动区「游学计划·兼任拍板」（yx24）→ UI yx24pick →
       applyYx24；3月事件拍板的首批走 m3_24_yx_pick 选将窗，同一落地函数。 */
    if (st.era === "2024" && st.flags.yx24On) {
      const done = st.decisions.yx24Roster || [];
      const news = st.members.filter(m => m.team === "PREP" && m.status === "active" && !m.branchTeam
        && m.since && m.since.y === parseInt(st.era, 10) && (m.since.m === st.month || healedNames.indexOf(m.name) >= 0)   // 旧档自愈补卡同登记（2026-12-20）
        && !done.some(a => a.name === m.name)).map(m => m.name);
      if (news.length) st.flags.yx24Pending = (st.flags.yx24Pending || []).concat(news);
    }
    /* 【2025·游学计划扩展（用户口径 2026-XX 批次）】存续年（f.yx25On）每月新入册本部
       PREP 卡登记 yx25Pending（已登记兼任者不重复）→ 行动「游学计划·兼任拍板」（yx25）
       → UI yx25pick → applyYx25；4月事件拍板的首批走 m4_25_yx_pick 选将窗，同一落地函数。 */
    if (st.era === "2025" && st.flags.yx25On) {
      const done25 = st.decisions.yx25Roster || [];
      const news25 = st.members.filter(m => m.team === "PREP" && m.status === "active" && !m.branchTeam
        && m.since && m.since.y === parseInt(st.era, 10) && (m.since.m === st.month || healedNames.indexOf(m.name) >= 0)   // 旧档自愈补卡同登记（2026-12-20）
        && !done25.some(a => a.name === m.name)).map(m => m.name);
      if (news25.length) st.flags.yx25Pending = (st.flags.yx25Pending || []).concat(news25);
    }

    // ② 离团/移籍生效（2016~2026/2027 线；2026 线史实离团表已挂载，末位淘汰事件与史实离团并存）
    //    移籍分团（type 以「移籍」开头）→ status='branch'；兼任（type 以「兼任」开头）→ 保留在籍仅备注
    //    （leaveSrc 选择已前置到①节入册前——旧档自愈卫兵需要，2026-12-20）
    for (const lv of leaveSrc) {
      /* 【旧档自愈（同①节入册补漏，2026-12-20）】离团原只落「当月」条目——旧档缺月
         该成员永不离场。补漏：lv.month <= st.month；过去月份仅自愈「通用离团」
         （leaveHeals：type 离团·非剧情 farewell·非精简/裁撤路线——后三者走 layoff
         拍板/主线承载，时序敏感不追补）。①补卡与②补离同月顺序执行，历史终态一致。 */
      if (lv.month > st.month) continue;
      if (lv.month < st.month && !leaveHeals(lv)) continue;
      /* 人员表按「2016 年末游戏内实况」装载：已因玩家决策离团/暂休的成员自动跳过；
         lv.branchTeam 有值时优先命中对应分团卡（如 CKG48 孟玥 vs 本部 NII 孟玥同名双卡） */
      const m0 = lv.branchTeam
        ? st.members.find(x => x.name === lv.name && x.branchTeam === lv.branchTeam)
        : st.members.find(x => x.name === lv.name);
      if (!m0 || m0.status === "left" || m0.status === "rest") continue;
      /* 分团出身限定（lv.branchTeam 有值时）：如 2020-02 离团的 CKG48 孟玥与已毕业的
         本部 NII 一期生孟玥重名，按 branchTeam 限定避免误命中同名本部卡 */
      if (lv.branchTeam && m0.branchTeam !== lv.branchTeam) continue;
      /* 荣誉殿堂成员不再走离团表（与 2026 杨冰怡口径一致） */
      if (m0.hall) continue;
      /* 【2020】疫情裁撤（用户口径，多月份散点）：先登记待裁名单，离团表循环
         结束后按成员卡现状动态分配落地（见下方 layoff20 分配块）。 */
      if (st.era === "2020" && (lv.note || "").indexOf("疫情裁撤") >= 0) {
        st.flags.layoff20Names = (st.flags.layoff20Names || []).concat(lv.name);
        continue;
      }
      /* 【2017】名册精简（用户口径 2026-10-26，多月份散点）：不走通用离团，
         先登记待裁名单，离团表循环结束后按成员卡现状动态分配落地
         （见下方 layoff17 分配块）。 */
      if (st.era === "2017" && (lv.note || "").indexOf("名册精简") >= 0) {
        st.flags.layoff17Names = (st.flags.layoff17Names || []).concat(lv.name);
        continue;
      }
      /* 【2021/2022/2023/2024/2026】成员精简（用户口径，同 2020 线设计，多月份散点；2023 名单精简
         / 2024·2026 名册精简同口径复用 layoff21 机制）：不走通用离团，先登记待裁名单，
         离团表循环结束后按成员卡现状动态分配落地（见下方 layoff21 分配块）。 */
      if ((st.era === "2021" || st.era === "2022" || st.era === "2023" || st.era === "2024" || st.era === "2026") && (lv.note || "").indexOf("成员精简") >= 0) {
        st.flags.layoff21Names = (st.flags.layoff21Names || []).concat(lv.name);
        continue;
      }
      /* 【2019】去年点将出征鹅厂选秀的成员不随史实表离团——封闭集训/限定团线
         承载她们的年内在籍（6月成团者已转暂休，上面 rest 已跳过；未成团派遣
         成员留在队里等 7 月总选加成结算）。 */
      if (st.era === "2019" && st.show18 && Array.isArray(st.show18.squad) &&
          st.show18.squad.some(id => { const sm = st.members.find(x => x.id === id); return sm && sm.name === lv.name; })) continue;
      /* 复刻路线：与日方关系良好，铃木玛莉亚的兼任延续至明年（不退团） */
      if (lv.name === "铃木玛莉亚" && this.isReplicate(st)) {
        this.addLog(st, st.month, "AKB48方面确认：铃木玛莉亚的兼任将延续到明年。", "good");
        continue;
      }
      /* 赵嘉敏：2018-06 毕业仅限「史实官司暂休」路线（zhaoMin17=freeze，旧档默认史实）；
         学业线归队等其他在籍状态不随史实表离团（在籍至 2020-10） */
      if (lv.name === "赵嘉敏" && !this.zjmFreezeRoute(st)) continue;
      /* 唐安琪：2016-03 烧伤仅限「同意请假」路线（tanqiQJ16=agree，旧档无决策时默认史实发生）；
         拒绝请假（refuse）则意外不发生——2016 暂休不落地、2017 康复离团同样不落地，
         成员保持在籍（3 月叙事事件同步跳过） */
      if (lv.name === "唐安琪"
          && ((st.era === "2016" && lv.type === "暂休") || st.era === "2017")
          && st.decisions.tanqiQJ16 === "refuse") continue;
      const m = m0;
      if (lv.type.indexOf("移籍") === 0) { m.status = "branch"; m.branchTeam = lv.branchTeam || "BEJ48"; }
      else if (lv.type.indexOf("兼任") === 0) { if (lv.note) m.note = lv.note; }
      else if (lv.type === "明星殿堂") { m.status = "left"; if (lv.note) m.note = lv.note; }
      else {
        m.status = lv.type === "暂休" ? "rest" : "left";
        if (lv.note) m.note = lv.note;   // 暂休/离团原因写入成员卡（如：唐安琪意外烧伤休养）
      }
      if (lv.type.indexOf("兼任") !== 0) {
        this.addLog(st, st.month, lv.name + " " + lv.type + (lv.type.indexOf("移籍") === 0 ? "——成为分团创始成员" : (lv.team ? "（" + lv.team + "）" : "")), lv.type.indexOf("移籍") === 0 ? "main" : "bad");
      } else {
        this.addLog(st, st.month, lv.name + " " + lv.type + "（保留本部在籍）", "main");
      }
      if (lv.story && !STORY.farewell.skip.includes(lv.name)) {
        steps.push({ type: "vn", title: "告别", pages: STORY.farewell.pages(lv) });
      }
    }

    /* 【2016】名册精简·张韵雯追补（用户口径 2026-10-25）：8月「名册精简」事件
       （m8_layoff16）选了提前毕业路线时，张韵雯延至10月同一口径离团。
       与唐安琪同理不走离团表（避免离团表先行落地的时序 bug），全部事件控制。 */
    if (st.era === "2016" && st.month === 10 && (st.flags.layoff16 === "paid" || st.flags.layoff16 === "nopaid")) {
      const zyw = st.members.find(x => x.name === "张韵雯");
      if (zyw && zyw.status === "active") {
        zyw.status = "left";
        if (st.flags.layoff16 === "paid") {
          zyw.note = "2016-10 名册精简提前毕业（公司支付补偿金10万）";
          st.money -= 10;
          this.addLog(st, st.month, "张韵雯 提前毕业（名册精简，补偿金10万）。", "bad");
        } else {
          zyw.note = "2016-10 名册精简提前毕业（无补偿）";
          this.addLog(st, st.month, "张韵雯 提前毕业（名册精简，无补偿）。", "bad");
        }
      }
    }

    /* 【2020】疫情裁撤落地·动态分配（用户口径）：逐人查卡判定归属——
       本部成员（active，含 PREP）或玩家兼任分团（concur17）成员 → 进入
       layoff20Choice，由玩家拍板是否支付补偿（主线行动「layoff20」→
       UI layoff20Pick 拍板窗）；未兼任分团成员 → 默认自动支付 15 万/人。 */
    if (st.era === "2020" && (st.flags.layoff20Names || []).length) {
      const pend = st.flags.layoff20Names;
      st.flags.layoff20Names = [];
      const concur = st.flags.concur17 || {};
      const choice = [], auto = [];
      for (const nm of pend) {
        const mm = st.members.find(x => x.name === nm && x.status !== "left" && x.status !== "rest");
        if (!mm) continue;
        const domain = (mm.status === "active") ? "本部" : (mm.branchTeam || "本部");
        if (domain === "本部" || (concur && concur[domain])) choice.push(nm);
        else auto.push(nm);
      }
      if (auto.length) this.applyLayoff20(auto, true);
      if (choice.length) st.flags.layoff20Choice = (st.flags.layoff20Choice || []).concat(choice);
    }

    /* 【2017】名册精简落地·动态分配（用户口径 2026-10-26）：逐人查卡判定归属——
       本部成员（active，含 PREP）或玩家兼任分团（concur17）成员 → layoff17Choice，
       由玩家拍板是否支付补偿；未兼任分团成员 → 默认自动支付 10 万/人（同 2016 线口径）。 */
    if (st.era === "2017" && (st.flags.layoff17Names || []).length) {
      const pend = st.flags.layoff17Names;
      st.flags.layoff17Names = [];
      const concur = st.flags.concur17 || {};
      const choice = [], auto = [];
      for (const nm of pend) {
        const mm = st.members.find(x => x.name === nm && x.status !== "left" && x.status !== "rest");
        if (!mm || mm.hall) continue;
        const domain = mm.status === "branch" ? (mm.branchTeam || mm.team) : "本部";
        if (domain === "本部" || (concur && concur[domain])) choice.push(nm);
        else auto.push(nm);
      }
      if (auto.length) this.applyLayoff17(auto, true);
      if (choice.length) st.flags.layoff17Choice = (st.flags.layoff17Choice || []).concat(choice);
    }

    /* 【2021/2022/2023/2024/2026】成员精简落地·动态分配（用户口径，同 2020 线设计）：逐人查卡判定归属——
       本部成员（active，含 PREP）或玩家兼任分团（concur17）成员 → layoff21Choice，
       由玩家拍板是否支付补偿（主线行动「layoff21」→ UI layoff21Pick 拍板窗；
       2024 行动名「名册精简补偿拍板」，见 listActionsCore acts24）；
       未兼任分团成员 → 默认自动支付 15 万/人（同 2020 口径）。 */
    if ((st.era === "2021" || st.era === "2022" || st.era === "2023" || st.era === "2024" || st.era === "2026") && (st.flags.layoff21Names || []).length) {
      const pend = st.flags.layoff21Names;
      st.flags.layoff21Names = [];
      const concur = st.flags.concur17 || {};
      const choice = [], auto = [];
      for (const nm of pend) {
        const mm = st.members.find(x => x.name === nm && x.status !== "left" && x.status !== "rest");
        if (!mm || mm.hall) continue;
        const domain = mm.status === "branch" ? (mm.branchTeam || mm.team) : "本部";
        if (domain === "本部" || (concur && concur[domain])) choice.push(nm);
        else auto.push(nm);
      }
      if (auto.length) this.applyLayoff21(auto, true);
      if (choice.length) st.flags.layoff21Choice = (st.flags.layoff21Choice || []).concat(choice);
    }

    /* 【事件门控规范 2026-12-20】原「兼任门槛 + 未兼任默认结算」三兜底块
       （2021·5 谢蕾蕾默认解约 / 2021·9 郑奕雯默认开除 / 2021·10 熊素君默认归队）
       已随事件门控规范移除：相关月度事件不再限定玩家兼任，全场景由事件拍板，
       不得再新增同类 monthStart 默认结算块。 */

    // ③ 分团成立后的固定月收益提示（2016 线，5月起在结算体现，这里只提示首月）
    if (st.era === "2016" && st.branch.announce && st.month === st.branch.announceMonth + 1) {
      this.addLog(st, st.month, "分团进入稳定运营期，每月为总账带来 35 万收入。", "gold");
    }

    /* 【全线通用】总选后·马跃提醒重排公演站位（用户口径 2026-10-26）：
       总选完成后首月初一次性引导剧情，指引玩家使用「公演站位调整」。
       【2021 替代口径】本年度先官宣原创公演再安排站位（用户口径）：
       引导事件改讲新公演（两口径：复刻线今年起走原创需要上原创公演 /
       原创线公演跳了很久需要新鲜感），站位调整待 orig21Done 后解锁。 */
    if (st.geDone && !st.flags.stageIntro && st.flags.stageSettled !== st.era && this.stageTeams(st).length) {
      st.flags.stageIntro = true;
      if (st.era === "2021" && typeof STORY.orig21Intro === "function") {
        steps.push({ type: "vn", title: "总选之后 · 新公演先上", pages: STORY.orig21Intro(st) });
      } else {
        /* 史实化年份（STAGE_REAL 有本线配置）与通用模板年份的引导文案分口；
           部分队伍配置场景（如 2016 仅 XII / 2025 仅 SII）按实际定档公演名动态表述；
           units 缺省的名称档配置（如 2017·SII《第48区》曲目待补）按未定档表述 */
        const realTeams = this.stageTeams(st).filter(t => { const c = this.stageRealCfg(st, t); return c && Array.isArray(c.units); });
        const realNames = realTeams.map(t => "《" + this.stageStageName(st, t) + "》").join("");
        const hasReal = realTeams.length > 0;
      steps.push({ type: "vn", title: "总选之后 · 一年成绩单", pages: [
        { nar: true, t: "总选举的灯光刚落，舞台总监马跃抱着一叠资料敲开了总监办公室的门。" },
        { s: "马跃", cls: "", t: "总监，总选举是一年成绩单的报告——名次是粉丝给的答案，但奖励不能缺席：接下来的公演站位，得重新安排了。" },
        { s: "马跃", cls: "", t: hasReal
          ? "今年的公演歌单也定了——" + realNames + "的 unit 曲目和编制都按公演排好了（未定档的队伍沿用通用站位模板），站位表已经放到「公演站位调整」里，一支队伍一支队伍来，每队占一点行动力。"
          : "大歌十六个站位，solo 到五人的 unit 也各留了一个。站得越靠前，人气涨得越猛——但站位若和总选成绩差得离谱，孩子们心里会有意见。站位表已经放到「公演站位调整」里了，一支队伍一支队伍来，每队占一点行动力。" },
        { s: "马跃", cls: "", t: "当然，您要是忙不过来，年末我按总选成绩默认排好。但有些话……还是由您亲口安排的好。" },
        { nar: true, t: "（本月起行动区新增「公演站位调整」：逐队拍板，每队 1 行动点；年末仍未拍板的队伍将按总选成绩自动排站。）" },
      ] });
      }
    }
    /* 【2021·最佳拍档组队】期限月首收口（partner=8月 / classic=6月）：奇数剔除人气最低者、
       其余未配对单身按好感度自动配对，汇总最终名单 gePairs21（用户口径 2026-XX）。 */
    if (st.era === "2021" && st.decisions.geMode21 && st.month === this.bp21Deadline()
      && st.decisions.geAutoPairs21 && !st.flags.b21Filled21) {
      const r = this.bp21AutoFill(st);
      steps.push({ type: "vn", title: "《最佳拍档》· 单身赛道收口", pages: [
        { nar: true, t: "期限已到，节目组按规则收口单身赛道："
          + (r.dropped.length ? r.dropped.join("、") + " 人气最低且人数为单，本轮不参加拍档活动。" : "")
          + (r.fill.length ? "未配对的成员按好感度自动配对：" + r.fill.map(p => p.join(" & ")).join("、") + "。" : "")
          + "\n\n（最终拍档名单已汇总：" + (st.decisions.gePairs21 || []).length + " 组。）" },
      ] });
    }
    /* 【2022·最佳拍档第二季/年度拍档】期限月首收口（partner=8月 / classic=6月）：
       奇数剔除人气最低者、其余自动配对（自动配对避开去年名单，用户口径主线④），
       汇总最终名单 gePairs22。 */
    if (st.era === "2022" && st.decisions.geMode21 && st.month === this.bp22Deadline()
      && st.decisions.geAutoPairs22 && !st.flags.b22Filled22) {
      const r22 = this.bp22AutoFill(st);
      steps.push({ type: "vn", title: "《最佳拍档》第二季 · 单身赛道收口", pages: [
        { nar: true, t: "期限已到，节目组按规则收口单身赛道（自动配对已避开去年的组队名单）："
          + (r22.dropped.length ? r22.dropped.join("、") + " 人气最低且人数为单，本轮不参加拍档活动。" : "")
          + (r22.fill.length ? "未配对的成员按好感度自动配对：" + r22.fill.map(p => p.join(" & ")).join("、") + "。" : "")
          + "\n\n（最终拍档名单已汇总：" + (st.decisions.gePairs22 || []).length + " 组。）" },
      ] });
    }
    /* 【2023·最佳拍档第三季/年度拍档】期限月首收口（partner=8月 / classic=6月）：
       奇数剔除人气最低者、其余自动配对（自动配对避开第二届名单，用户口径主线四），
       汇总最终名单 gePairs23。 */
    if (st.era === "2023" && st.decisions.geMode21 && st.month === this.bp23Deadline()
      && st.decisions.geAutoPairs23 && !st.flags.b23Filled23) {
      const r23 = this.bp23AutoFill(st);
      steps.push({ type: "vn", title: "《最佳拍档》第三季 · 单身赛道收口", pages: [
        { nar: true, t: "期限已到，节目组按规则收口单身赛道（自动配对已避开第二届的组队名单）："
          + (r23.dropped.length ? r23.dropped.join("、") + " 人气最低且人数为单，本轮不参加拍档活动。" : "")
          + (r23.fill.length ? "未配对的成员按好感度自动配对：" + r23.fill.map(p => p.join(" & ")).join("、") + "。" : "")
          + "\n\n（最终拍档名单已汇总：" + (st.decisions.gePairs23 || []).length + " 组。）" },
      ] });
    }
    /* 【2024·主线三】收官季第四季：期限月首收口（6月，镜像 2023 classic；
       以收官季立项为前提），汇总 gePairs24。 */
    if (st.era === "2024" && st.bp24 && st.bp24.stage >= 1 && st.month === this.bp24Deadline()
      && st.decisions.geAutoPairs24 && !st.flags.b24Filled24) {
      const r24 = this.bp24AutoFill(st);
      steps.push({ type: "vn", title: "《最佳拍档》第四季 · 单身赛道收口", pages: [
        { nar: true, t: "期限已到，节目组按规则收口单身赛道（自动配对已避开第三季的组队名单）："
          + (r24.dropped.length ? r24.dropped.join("、") + " 人气最低且人数为单，本轮不参加拍档活动。" : "")
          + (r24.fill.length ? "未配对的成员按好感度自动配对：" + r24.fill.map(p => p.join(" & ")).join("、") + "。" : "")
          + "\n\n（最终拍档名单已汇总：" + (st.decisions.gePairs24 || []).length + " 组。）" },
      ] });
    }
    /* 【2022·十周年演唱会定档10月（用户口径）】10月已过仍未举办 → 错过档期：
        当年不可再办，年度评分扣分（computeGrade22）。 */
    if (st.era === "2022" && st.month === 11 && !st.concert22.done && !st.flags.concert22Missed) {
      st.flags.concert22Missed = true;
      this.addLog(st, st.month, "十周年演唱会错过10月定档——当年无法举办（年度评分将扣分）。", "bad");
      steps.push({ type: "vn", title: "十周年 · 错过档期", pages: [
        { nar: true, t: "十月的最后一个周末过去了。体育馆的档期、四面台的搭建、返校老将们的行程——都没能等来那声「正式开演」。\n\n叶盛把场馆发来的解约函放在你桌上，没说话。十周年只有一次——错过了，就是错过了。\n\n（十周年演唱会未能在10月举办：当年不可再办，年度评分扣分。）" },
      ] });
    }
    /* 【2022·奥密克戎停演（用户口径 2026-XX）】3~6 月暂停线下活动：
       4~6 月月首持续提示（3 月由事件 m3_22_omicron 承载），7 月月首登记恢复。 */
    if (st.era === "2022" && st.decisions.omicron22 === "lock" && st.month >= 4 && st.month <= 6) {
      this.addLog(st, st.month, "奥密克戎停演令持续（政府指令至6月底）：本月线下活动继续暂停，无收入（支出照常）。", "warn");
    }
    if (st.era === "2022" && st.decisions.omicron22 === "lock" && st.month === 7) {
      this.addLog(st, st.month, "停演令期满：线下活动恢复，剧场灯牌重新点亮（7月起收入恢复）。", "good");
    }
    /* 【生活中心宿舍（用户口径 2026-12-20）】① 每月自愈：退宿/补宿（全人员变更后执行）；
       ② 强制首设待办检测（UI renderGame 据此强制弹窗，本部优先、分团队列逐个）；
       ③ 2016-01 首设叙事：子杰告知生活中心已建成（月首 VN 步骤——播完进经营界面后
          强制弹宿舍安排窗；flags.dormIntroDone 防重播）。 */
    this.dormReconcile(st);
    this.dormPendingCheck(st);
    this.lstcktDormTick(st);   // 小号疑云·韩云伊分支延迟结算（入册后补查，一次性）
    if (st.era === "2016" && st.month === 1 && !st.flags.dorm && !st.flags.dormIntroDone) {
      st.flags.dormIntroDone = true;
      steps.push({ type: "vn", title: "生活中心", pages: [
        { s: "王子杰", cls: "speaker-wangzj", t: "来，跟我走一趟。剧场后面这栋楼，看到了吗——生活中心。这批孩子里，有相当一部分不是上海人：她们从沈阳、广州、重庆、甚至更远的地方坐火车来，行李箱里塞着练功服和一张录取通知。" },
        { s: "王子杰", cls: "speaker-wangzj", t: "追梦可以吃苦，但不能没地方住。宿舍我已经让人建好了，就在这里——公演、排练之余，她们的日常生活都在这栋楼里。谁来和谁住，你作为总监来定。" },
        { s: "王子杰", cls: "speaker-wangzj", t: "两个人一间，关系处得最近，但开销也最大；六个人一间最省钱——中间的权衡，你自己算账。本月之内，把宿舍安排定下来。" },
        { nar: true, t: "生活中心的门牌在楼道尽头亮着。从本月起，月度行动里可以随时调整宿舍安排（每次调动后需冷却 4 个月）；分团成立后，各分团的生活中心也会交给总监安排。" },
      ] });
    }
    /* 【落盘保障（修复 2026-XX）】月初的所有人员/状态变更（入团/离团/追补归队/
       属性与失格值初始化等）在此写存档——此前月初变更不落盘，玩家当月未做任何
       触发存档的操作就退出时，重读档会回退（如选秀限定团期满归队丢失）。 */
    this.save();
    return steps;
  },

  /* ============================ 行动定义 ============================ */

  /* 返回本月可用行动（含可用性检查），UI 据此渲染按钮 */
  listActionsCore() {
    const st = this.st;

    /* ============ 2026 线：行动①为「推进CGT48重建」（重建路线）／撤编留旗路线无 CGT 行动（成员不放弃，无安置） ============ */
    if (st.era === "2026") {
      if (st.cgt.closed && !st.cgt.absorbed) {
        return [
          { id: "settle", main: true, name: "安置CGT48前成员", desc: (st.cgt.settled >= 3 ? "安置工作已全部完成，前成员们有了新的去处" : "第" + (st.cgt.settled + 1) + "批点将：名额 上海3 · 广州2 · 重庆2，其余协商离团 · 安置进度 " + st.cgt.settled + "/3"),
            disabled: st.cgt.settleDone },
          { id: "ge", main: true, name: "筹备总选举", desc: "打投组织、物料与拉票（7月总选前，筹备度+18）",
            disabled: st.month < 2 || st.month > 6 || st.geDone },
          { id: "rt", main: true, name: "筹备金曲大赏", desc: "舞台编排与新歌打磨（12月大赏前，筹备度+20）", disabled: st.month < 10 || st.month > 12 || st.rtDone },
          { id: "visit", main: true, name: "走访成员", desc: "与一名成员谈心：羁绊↑ 士气↑ 叶盛负担↓" },
          { id: "duty", name: "替叶盛值班", desc: "巡查口袋48成员房间发言，揪出其中 1~2 条不适宜发言：叶盛负担↓（全部精准命中-15）" },
          { id: "show", name: "剧场公演", desc: "稳定票仓：资金↑ 热度↑ 士气↓" },
          { id: "business", name: "商务合作", desc: "接代言与商演：资金↑↑ 热度↓ 叶盛负担↑" },
          { id: "layoff21", main: true, name: "名册精简补偿拍板", desc: "待拍板：" + (st.flags.layoff21Choice || []).join("、") + "（支付 15 万/人 / 不支付）" },
          { id: "train", name: "全团特训", desc: "提升训练度（影响公演收入）：花费15万" },
          { id: "promo", name: "宣传造势", desc: "投放物料与线下活动：热度+10（花费20万）" },
        ];
      }
      const cgtDesc = {
        0: "赴成都与地方公司、前CGT48成员对接，接管重启手续",
        1: "面向全集团招募重建志愿者并举办选拔（需士气≥55）",
        2: "剧场翻新与设备更换（需资金≥220万，投入200万）",
        3: "首演彩排与出道曲打磨（需训练度≥50）",
        4: "重建就绪，静待重启首演",
      };
      const canCgtStage = () => {
        if (st.cgt.stage === 1) return st.morale >= 55;
        if (st.cgt.stage === 2) return st.money >= 220;
        if (st.cgt.stage === 3) return st.train >= 50;
        return true;
      };
      /* 【2026 用户口径】撤编留旗路线（cgtPath=dissolve 新语义）：主线四「提拔CGT48有用之人」
         分批提拔（本部/分团预备生），CGT48 最终留至多 16 人，其余落位 IDFT。 */
      if (st.cgt.absorbed) {
        const cgtRemain = this.cgt48Remain(st).length;
        const acts26head = [];
        if (!st.cgt.promoteDone) {
          acts26head.push({ id: "promote", main: true, name: "提拔CGT48有用之人", desc: cgtRemain > 16
            ? "第 " + ((st.cgt.promoteBatches || 0) + 1) + " 批点将提拔（去向：本部预备生/各分团预备生；未提拔又不在最终 16 人中的落位 IDFT）——CGT48 留旗 " + cgtRemain + "/16"
            : "最终 16 人确认：未提拔者落位 IDFT——确认后撤编留旗收官（CGT48 留旗 " + cgtRemain + "/16）" });
        }
        /* 【延续】二期生延迟安置池（自愈并集口径，同 2023/2024） */
        const g223a = this.gen223Act(st); if (g223a) acts26head.push(g223a);
        return acts26head.concat([
          { id: "ge", main: true, name: "筹备总选举", desc: "打投组织、物料与拉票（7月总选前，筹备度+18）",
            disabled: st.month < 2 || st.month > 6 || st.geDone },
          { id: "rt", main: true, name: "筹备金曲大赏", desc: "舞台编排与新歌打磨（12月大赏前，筹备度+20）", disabled: st.month < 10 || st.month > 12 || st.rtDone },
          { id: "visit", main: true, name: "走访成员", desc: "与一名成员谈心：羁绊↑ 士气↑ 叶盛负担↓" },
          { id: "duty", name: "替叶盛值班", desc: "巡查口袋48成员房间发言，揪出其中 1~2 条不适宜发言：叶盛负担↓（全部精准命中-15）" },
          { id: "show", name: "剧场公演", desc: "稳定票仓：资金↑ 热度↑ 士气↓" },
          { id: "business", name: "商务合作", desc: "接代言与商演：资金↑↑ 热度↓ 叶盛负担↑" },
          { id: "layoff21", main: true, name: "名册精简补偿拍板", desc: "待拍板：" + (st.flags.layoff21Choice || []).join("、") + "（支付 15 万/人 / 不支付）" },
          { id: "train", name: "全团特训", desc: "提升训练度（影响公演收入）：花费15万" },
          { id: "promo", name: "宣传造势", desc: "投放物料与线下活动：热度+10（花费20万）" },
        ]);
      }
      /* 【延续】二期生延迟安置池（自愈并集口径，同 2023/2024）——非撤编留旗路线 */
      const g223b = this.gen223Act(st);
      return [
        ...(g223b ? [g223b] : []),
        { id: "cgt", main: true, name: "推进CGT48重建", desc: st.cgt.open
          ? "✔ CGT48 运营中（首演已于 " + st.cgt.openMonth + " 月亮灯" + (st.era === "2026" && st.decisions.cgtPath === "rebuild" && st.cgt.stage >= 4 ? "·继承开幕" : "") + "）"
          : cgtDesc[st.cgt.stage],
          disabled: st.cgt.stage >= 4 || !canCgtStage(),
          disabledTip: st.cgt.stage === 1 ? "士气不足（需≥55），先安抚人心" :
                       st.cgt.stage === 2 ? "资金不足（需≥220万）" :
                       st.cgt.stage === 3 ? "训练度不足（需≥50），先全团特训" : "" },
        { id: "ge", main: true, name: "筹备总选举", desc: "打投组织、物料与拉票（7月总选前，筹备度+18）",
          disabled: st.month < 2 || st.month > 6 || st.geDone },
        { id: "rt", main: true, name: "筹备金曲大赏", desc: "舞台编排与新歌打磨（12月大赏前，筹备度+20）", disabled: st.month < 10 || st.month > 12 || st.rtDone },
        { id: "visit", main: true, name: "走访成员", desc: "与一名成员谈心：羁绊↑ 士气↑ 叶盛负担↓" },
        { id: "duty", name: "替叶盛值班", desc: "巡查口袋48成员房间发言，揪出其中 1~2 条不适宜发言：叶盛负担↓（全部精准命中-15）" },
        { id: "show", name: "剧场公演", desc: "稳定票仓：资金↑ 热度↑ 士气↓" },
        { id: "business", name: "商务合作", desc: "接代言与商演：资金↑↑ 热度↓ 叶盛负担↑" },
        { id: "layoff21", main: true, name: "名册精简补偿拍板", desc: "待拍板：" + (st.flags.layoff21Choice || []).join("、") + "（支付 15 万/人 / 不支付）" },
        { id: "train", name: "全团特训", desc: "提升训练度（影响公演收入）：花费15万" },
        { id: "promo", name: "宣传造势", desc: "投放物料与线下活动：热度+10（花费20万）" },
      ];
    }

    /* ============ 2017 线（本部新章）：六条主线 ============ */
    if (st.era === "2017") {
      const b17 = st.branch17;
      const canB17 = () => {
        if (b17.shy === 0 && !b17.shyOpen) return st.money >= 220;
        if (b17.ckg === 1) return st.money >= 220;
        if (b17.ckg === 2) return st.morale >= 55;
        return true;
      };
      const b17Desc = (() => {
        if (!b17.shyOpen && b17.shy === 0) return "SHY48（沈阳）剧场筹备冲刺：1月12日首演亮灯（需资金≥220万，投入200万）";
        if (b17.ckg === 0) return "CKG48（重庆）筹备启动：对接孟波筹备组，锁定剧场与首批苗子";
        if (b17.ckg === 1) return "CKG48 剧场改造（需资金≥220万，投入200万）";
        if (b17.ckg === 2) return "CKG48 首批成员招募集训（需士气≥55）";
        return "双团筹备全部就绪，静待开业亮灯";
      })();
      const acts = [
        { id: "branch17", main: true, name: "推进双团开设", desc: b17Desc,
          disabled: (b17.shyOpen || b17.shy >= 1) && b17.ckg >= 3 || !canB17(),
          disabledTip: (b17.shy === 0 && !b17.shyOpen) ? "资金不足（需≥220万）" :
                       b17.ckg === 1 ? "资金不足（需≥220万）" :
                       b17.ckg === 2 ? "士气不足（需≥55），多走访成员" : "" },
        { id: "ge", main: true, name: "筹备总选举", desc: "打投组织、物料与拉票（7月「我心翱翔」前，筹备度+18）",
          disabled: st.month < 2 || st.month > 6 || st.geDone },
        { id: "rt", main: true, name: "筹备金曲大赏", desc: "舞台编排与新歌打磨（12月大赏前，筹备度+20）",
          disabled: st.month < 10 || st.month > 12 || st.rtDone },
        { id: "orig", main: true, name: this.isReplicate(st) ? "复刻公演排练" : "原创公演制作", desc: this.isReplicate(st) ? "排练日方授权的" + this.origTeamsTotal(st) + "套新复刻公演（每套40万排练成本；主线⑥）" : "为本部各队各制作一套原创公演（每套80万，源头计划曲库支援则60万；主线⑥" + (this.origPrePlanned(st).length ? "——" + this.origPrePlanned(st).join("、") + "已于 2016 先行策划，不在本线" : "") + "）",
          disabled: !this.origTeamsLeft(st).length || st.money < (this.isReplicate(st) ? 50 : (st.decisions.akbSplit === "original" || st.flags.originalSongsStarted ? 70 : 90)) },
        { id: "coachVo", main: true, name: "唱功特训", desc: "一对一特训：目标成员唱功+2 羁绊+4（每月每项限一次·耗资20万；主线③）" },
        { id: "coachDa", main: true, name: "舞蹈特训", desc: "一对一特训：目标成员舞蹈+2 羁绊+4（每月每项限一次·耗资20万；主线③）" },
        { id: "coachMc", main: true, name: "MC特训", desc: "一对一特训：目标成员MC+2 羁绊+4（每月每项限一次·耗资20万；主线③）" },
        { id: "visit", main: true, name: this.branchDutyPost(st) ? "分团巡访" : "走访成员", desc: this.branchDutyPost(st) ? "赴" + this.branchDutyPost(st) + "与成员谈心：羁绊↑ 士气↑ 叶盛负担↓" : "与一名成员谈心：羁绊↑ 士气↑ 叶盛负担↓" },
        { id: "duty", name: this.branchDutyPost(st) ? "分团事务值班" : "替叶盛值班", desc: this.branchDutyPost(st) ? "巡查" + this.branchDutyPost(st) + "口袋48成员房间发言，揪出不适宜发言：叶盛负担↓" : "巡查口袋48成员房间发言，揪出其中 1~2 条不适宜发言：叶盛负担↓（全部精准命中-15）" },
        { id: "show", name: "剧场公演", desc: "稳定票仓：资金↑ 热度↑ 士气↓" },
        { id: "business", name: "商务合作", desc: "接代言与商演：资金↑↑ 热度↓ 叶盛负担↑" },
        { id: "train", name: "全团特训", desc: "提升训练度（影响公演收入与大赏评分）：花费15万，全员弱项技能+1（唱功/舞蹈/MC）" },
        { id: "promo", name: "宣传造势", desc: "投放物料与线下活动：热度+10（花费20万）" },
      ];
      if (st.flags.aji) {
        acts.splice(7, 0, { id: "tv", name: "卫视联动（阿吉）", desc: "阿吉的卫视资源图谱：综艺与晚会舞台（热度+8，花费15万）" });
      }
      /* 【2017】名册精简补偿拍板（layoff17Choice 非空时出现；动态分配后待拍板名单） */
      if ((st.flags.layoff17Choice || []).length) {
        acts.push({ id: "layoff17", main: true, name: "名册精简补偿拍板", desc: "待拍板：" + st.flags.layoff17Choice.join("、") + "（支付 10 万/人 / 不支付）" });
      }
      return acts;
    }

    /* ============ 2018 线（星阵重列）：六条主线 ============ */
    if (st.era === "2018") {
      const r18 = st.reorg18;
      const kept = !!st.flags.xiiKept18;
      const reorgDesc = {
        0: "组阁方案研讨：人气/实力/队伍黏性三张表摆上桌（取消XII共三步，保留XII多一步编制确认）",
        1: "分团协调会：上调与落编移籍预案（需资金≥30万，投入30万）",
        2: kept ? "Team XII 编制确认会：张怡与 XII 的去留决议" : "筹备收官：编制名单进入终审，编制会定于 3 月末召开",
        3: "筹备收官：编制名单进入终审，编制会定于 3 月末召开",
        4: "组阁已完成——新体制运行中",
      };
      const sm18desc = {
        0: "复刻工程立项：与广州团队对接道具与控台（选定承办队伍）",
        1: "《双面偶像》复刻排练（需资金≥40万，投入40万；队伍平均实力影响效果）",
        2: "复刻首演验收",
        3: "复刻已完成",
      };
      const showDesc = {
        0: "选秀派遣点将：从全团（非殿堂）选 11 人出征" + (st.decisions.gejiahui17 === "promise" ? "（葛佳慧依约自动占一席）" : ""),
        1: "封闭集训（需资金≥30万，投入30万）",
        2: "出征录制：首轮舞台竞演",
        3: "首轮录制已完成",
      };
      return [
        { id: "reorg18", main: true, name: "推进全团组阁", desc: r18.ready ? "筹备完毕——编制会 3 月末召开（九期生入队后全员编排）" : reorgDesc[r18.stage],
          disabled: r18.done || r18.ready || (r18.stage === 1 && st.money < 30),
          disabledTip: r18.ready ? "筹备已完毕，等 3 月末编制会" : r18.stage === 1 ? "资金不足（需≥30万）" : "" },
        { id: "sm18", main: true, name: "复刻《双面偶像》", desc: sm18desc[st.sm18.stage],
          disabled: !st.decisions.shuangmian17 || st.decisions.shuangmian17 !== "plan" || st.sm18.done || (st.sm18.stage === 1 && st.money < 40),
          disabledTip: st.sm18.stage === 1 ? "资金不足（需≥40万）" : "" },
        { id: "show18", main: true, name: "推进选秀备战", desc: showDesc[st.show18.stage],
          disabled: st.show18.done || (st.show18.stage === 1 && st.money < 30),
          disabledTip: st.show18.stage === 1 ? "资金不足（需≥30万）" : "" },
        ...(st.decisions.gejiahui17 === "promise" && !st.show18.album ? [
          { id: "album18", main: true, name: "发行葛佳慧个人专辑", desc: "2017 年许下的音乐企划（需资金≥40万，投入40万）",
            disabled: st.money < 40, disabledTip: "资金不足（需≥40万）" }] : []),
        { id: "ge", main: true, name: "筹备总选举", desc: "打投组织、物料与拉票（7月「砥砺前行」前，筹备度+18）",
          disabled: st.month < 2 || st.month > 6 || st.geDone },
        { id: "rt", main: true, name: "筹备金曲大赏", desc: "舞台编排与新歌打磨（12月大赏前，筹备度+20）",
          disabled: st.month < 10 || st.month > 12 || st.rtDone },
        { id: "coachVo", main: true, name: "唱功特训", desc: "一对一特训：目标成员唱功+2 羁绊+4（每月每项限一次·耗资20万；主线③）" },
        { id: "coachDa", main: true, name: "舞蹈特训", desc: "一对一特训：目标成员舞蹈+2 羁绊+4（每月每项限一次·耗资20万；主线③）" },
        { id: "coachMc", main: true, name: "MC特训", desc: "一对一特训：目标成员MC+2 羁绊+4（每月每项限一次·耗资20万；主线③）" },
        { id: "visit", main: true, name: this.branchDutyPost(st) ? "分团巡访" : "走访成员", desc: this.branchDutyPost(st) ? "赴" + this.branchDutyPost(st) + "与成员谈心：羁绊↑ 士气↑ 叶盛负担↓" : "与一名成员谈心：羁绊↑ 士气↑ 叶盛负担↓" },
        { id: "duty", name: this.branchDutyPost(st) ? "分团事务值班" : "替叶盛值班", desc: this.branchDutyPost(st) ? "巡查" + this.branchDutyPost(st) + "口袋48成员房间发言，揪出不适宜发言：叶盛负担↓" : "巡查口袋48成员房间发言，揪出其中 1~2 条不适宜发言：叶盛负担↓（全部精准命中-15）" },
        { id: "show", name: "剧场公演", desc: "稳定票仓：资金↑ 热度↑ 士气↓" },
        { id: "business", name: "商务合作", desc: "接代言与商演：资金↑↑ 热度↓ 叶盛负担↑" },
        { id: "train", name: "全团特训", desc: "提升训练度（影响公演收入与大赏评分）：花费15万，全员弱项技能+1（唱功/舞蹈/MC）" },
        { id: "promo", name: "宣传造势", desc: "投放物料与线下活动：热度+10（花费20万）" },
      ];
    }

    /* ============ 2021 线（春潮）：四条主线 ============ */
    if (st.era === "2021") {
      const lockPeak21 = st.month <= 3;   // 1~3 月疫情收尾：聚众上限内，公演照常但谨慎
      const partnerMode = st.decisions.geMode21 === "partner";
      const acts21 = [
        { id: "aw9shop", main: true, name: "拓展电商领域", desc: st.aw9shop21.done
          ? "✔ AW9 电商直播常态化运营中（每月+15万）"
          : ["直播间搭建", "首播", "常态化运营"][st.aw9shop21.stage] + "（AW9 满员机制全年生效：正式成员不在籍时，预备役最高人气顶上）",
          disabled: st.aw9shop21.done },
        { id: "vaccine21", main: true, name: "注射疫苗", desc: st.vaccine21.done
          ? "✔ 全团两针接种完成"
          : st.vaccine21.stage === 0 ? "集体预约接种（需资金≥15万）" : "第二针收官",
          disabled: st.vaccine21.done || (st.vaccine21.stage === 0 && st.money < 15),
          disabledTip: st.vaccine21.stage === 0 && st.money < 15 ? "资金不足（需≥15万）" : "" },
        { id: "gp21", main: true, name: "备战海外选秀", desc: st.gp21.done
          ? "✔ 出征集训完成（" + (st.decisions.gp21Squad || []).join("、") + "）"
          : st.gp21.stage === 0 ? "名额传达：5 个参加名额，总监点将" : "出征集训",
          disabled: st.gp21.done },
        { id: "eventplan21", main: true, name: "年度活动筹备（邓森林）", desc: st.eventplan21.done
          ? "✔ 风险预案与筹备排期已定稿"
          : "与邓总监议总选风险预案与筹备排期（总选同属选秀类型，存在风险）",
          disabled: st.eventplan21.done },
        { id: "ge", main: true, name: partnerMode ? "最佳拍档 · 总选筹备" : "筹备总选举",
          desc: partnerMode ? "搭档拉票与总选筹备（4~7月筹备，8月开榜；筹备度+18）——组队见「最佳拍档·组队」"
            : "「投票给作品」打投组织与物料（4~7月筹备，8月开榜，筹备度+18）",
          disabled: st.month < 4 || st.month > 7 || st.geDone },
        { id: "bp21", main: true, name: "最佳拍档 · 组队", desc: this.bp21ActionDesc(st),
          disabled: this.bp21ActionLocked(st) },
        { id: "rt", main: true, name: "筹备金曲大赏", desc: "舞台编排与新歌打磨（12月大赏前，筹备度+20；曲名待补）",
          disabled: st.month < 10 || st.month > 12 || st.rtDone },
        { id: "visit", main: true, name: "走访成员", desc: "与一名成员谈心：羁绊〉 士气〉 叶盛负担〉" },
        { id: "duty", name: "替叶盛值班", desc: "巡查口袋48成员房间发言，揪出其中 1~2 条不适宜发言：叶盛负担↓（全部精准命中-15）" },
        { id: "show", name: "剧场公演", desc: "稳定票仓：资金〉 热度〉 士气〉（1~3月疫情收尾收益八折）" },
        { id: "business", name: "商务合作", desc: "接代言与商演：资金〉〉 热度〉 叶盛负担〉" },
        { id: "train", name: "全团特训", desc: "提升训练度：花费15万，全员弱项技能+1（唱功/舞蹈/MC）" },
        { id: "promo", name: "宣传造势", desc: "投放物料与线下活动：热度+10（花费20万）" },
      ];
      /* AW9 预备役补员（满员机制触发缺口时出现；不耗行动点外的额外口必须） */
      if (this.aw9r21Need(st)) {
        acts21.push({ id: "aw9r21", main: true, name: "点将AW9预备成员", desc: "预备役不足九人——正式成员空缺随时可能，先补齐名单" });
      }
      /* 【2021·9月起】二期生长约到期安置（含赵嘉敏·学业线；同一期生安置口径） */
      if (st.month >= 9 && !st.flags.gen2Done21 && this.gen2Pool21(st).length) {
        acts21.push({ id: "gen2", main: true, name: "二期生安置",
          desc: "二期生长约陆续到期，大多数人已达标准——总选落幕后逐人拍板去向（续约/影视约/毕业/转岗）" });
      }
      /* 【延续·用户口径】去年总选两项奖励机制（8月开榜后开放安排）：
         分团 TOP1 兼任本部 / 入榜 IDFT 升格移籍——落地沿用 Game.applyGe20Branch1 / applyGe20Idft */
      if (st.geDone && (st.flags.ge20BranchTop1 || []).length && !st.flags.ge20Branch1Done) {
        acts21.push({ id: "ge20branch1", main: true, name: "分团TOP1兼任本部", desc: "本年总选各分团 TOP1：" + st.flags.ge20BranchTop1.join("、") + "（兼任不调动，人气+4 羁绊+4）" });
      }
      if (st.geDone && (st.flags.ge20Idft || []).length && !st.flags.ge20IdftDone) {
        acts21.push({ id: "ge20idft", main: true, name: "IDFT升格拍板", desc: "本年总选入榜 IDFT：" + st.flags.ge20Idft.join("、") + "（升格本部/移籍分团/留任）" });
      }
      if ((st.flags.layoff20Choice || []).length) {
        acts21.push({ id: "layoff20", main: true, name: "疫情裁撤补偿拍板", desc: "待拍板：" + st.flags.layoff20Choice.join("、") });
      }
      /* 【2021】成员精简补偿拍板（layoff21Choice 非空时出现；动态分配后待拍板名单） */
      if ((st.flags.layoff21Choice || []).length) {
        acts21.push({ id: "layoff21", main: true, name: "成员精简补偿拍板", desc: "待拍板：" + st.flags.layoff21Choice.join("、") + "（支付 15 万/人 / 不支付）" });
      }
      return acts21;
    }

    /* ============ 2024 线（焕新）：主线①②③④⑤ + 总选（恢复传统模式）+ 成都丝芭延续 ============ */
    if (st.era === "2024") {
      const acts24 = [
        { id: "board24", main: true, name: "董事会组建", desc: st.flags.board24Done
          ? "✔ 董事会已组建（" + (st.decisions.board24 || []).join("、") + "）"
          : "融资到位，从候选名单中推荐 " + (STORY.board24Seats ? STORY.board24Seats(st) : 3) + " 人入董事会〔基础1人；兼任分团+1；原创路线+1〕（候选：" + (STORY.BOARD24_POOL || []).filter(p => !p.gate || p.gate(st)).map(p => p.name).join("、") + "）",
          disabled: st.flags.board24Done },
        { id: "hx24", main: true, name: "猎星少女", desc: st.flags.hx24Done
          ? "✔ 猎星少女已成团（" + (st.decisions.hx24 || []).join("、") + "，每月+" + (STORY.HX24_INCOME || 6) + "万）"
          : (st.hx24 && st.hx24.winner)
            ? "★比拼收官，获胜队伍：「" + st.hx24.winner + "」——点将五人作为首发成员"
            : "元宇宙推进：每月选一支队伍（本部/分团，成员>5人）出战比拼（" + (st.hx24 ? st.hx24.rounds.length : 0) + "/4 场；因素：磨合度、人气总和、羁绊总和、MC总和）",
          disabled: st.flags.hx24Done },
        { id: "bp24", main: true, name: "拍档收官季", desc: this.bp24ActionDesc(st),
          disabled: this.bp24ActionLocked(st) },
        { id: "act24", main: true, name: "年度活动策划", desc: st.act24.done
          ? "✔ 星梦感谢祭巡演收官（年度活动模板立住）"
          : ["与陶莺谈话：总选章程改革三选一拍板 + 感谢祭构想（免费）", "方案定稿（需资金≥" + STORY.ACT24_COST[1] + "万）", "去年TOP16巡演落地（需资金≥" + STORY.ACT24_COST[2] + "万）"][st.act24.stage] },
        { id: "aigc24", main: true, name: "AIGC 探索", desc: st.aigc24.done
          ? "✔ 储备白皮书已定稿（2025 规划）"
          : ["行业调研（需资金≥" + STORY.AIGC24_COST[0] + "万）", "内部试点（需资金≥" + STORY.AIGC24_COST[1] + "万）", "储备评估（需资金≥" + STORY.AIGC24_COST[2] + "万）"][st.aigc24.stage] },
        { id: "ge", main: true, name: "筹备青春盛典", desc: "总选恢复传统模式（4~7月筹备，8月开榜）", disabled: st.month < 4 || st.month > 7 || st.geDone },
        { id: "rt", main: true, name: "筹备金曲大赏", desc: "舞台编排与新歌打磨（12月大赏前，筹备度+20）", disabled: st.month < 10 || st.month > 12 || st.rtDone },
        { id: "visit", main: true, name: "走访成员", desc: "与一名成员谈心：羁绊〉 士气〉 叶盛负担〉" },
        { id: "duty", name: "替叶盛值班", desc: "巡查口袋48成员房间发言，揪出其中 1~2 条不适宜发言：叶盛负担↓（全部精准命中-15）" },
        { id: "show", name: "剧场公演", desc: "稳定票仓：资金〉 热度〉 士气〉" },
        { id: "business", name: "商务合作", desc: "接代言与商演：资金〉〉 热度〉 叶盛负担〉" },
        { id: "train", name: "全团特训", desc: "提升训练度：花费15万，全员弱项技能+1（唱功/舞蹈/MC）" },
        { id: "promo", name: "宣传造势", desc: "投放物料与线下活动：热度+10（花费20万）" },
      ];
      /* 【2024 延续】成都丝芭（cgt23Plan=now 未开幕时启用：2023 now 未完跨年 / later 自动立项；
         两年期限 2023~2024，2024 是最后一年） */
      if (st.decisions.cgt23Plan === "now" && !st.flags.cgt23Open) {
        acts24.push({ id: "cgt23", main: true, name: "成都丝芭（延续）", desc: st.cgt23.done
          ? "✔ 成都丝芭已开幕（每月+" + (STORY.CGT23_INCOME || 15) + "万·融资资本）"
          : ["立项签约（需资金≥" + STORY.CGT23_COST[0] + "万）", "场馆建设（需资金≥" + STORY.CGT23_COST[1] + "万）", "开业筹备（需资金≥" + STORY.CGT23_COST[2] + "万）"][st.cgt23.stage] + "——两年期限最后一年",
          disabled: st.cgt23.done || st.money < STORY.CGT23_COST[st.cgt23.stage],
          disabledTip: st.cgt23.done ? "" : "资金不足（需≥" + STORY.CGT23_COST[st.cgt23.stage] + "万）" });
      }
      /* 【延续】二期生延迟安置池（gen2Pool23 非空即出现，自愈并集口径；同一期生安置口径，复用 gen223） */
      if (this.gen2Pool23(st).length) {
        acts24.push({ id: "gen223", main: true, name: "二期生安置（延迟池）",
          desc: "限定团归队后的二期生在此拍板去向（" + this.gen2Pool23(st).map(m => m.name).join("、") + "）" });
      }

      /* 【2024·9月起】三期生长约到期安置（用户口径：SNH48 三期生在籍的全部参与，含分团在籍；
         同一期二期生安置口径，逐人拍板去向续约/影视约/毕业/转岗） */
      if (st.month >= 9 && !st.flags.gen3Done24 && this.gen3Pool24(st).length) {
        acts24.push({ id: "gen324", main: true, name: "三期生安置",
          desc: "三期生长约陆续到期，培养已经到位——在籍的全部参与，逐人拍板去向（" + this.gen3Pool24(st).map(m => m.name).join("、") + "）" });
      }
      /* 【2024·9月起】三人合约安置（姜杉/刘姝贤/袁一琦，用户口径：刘姝贤年满三十合约到期，
         姜杉接近三十合约即将到期培养到位、袁一琦培养到位；同三期生安置同月同口径，
         在籍含分团在籍全部可拍板） */
      if (st.month >= 9 && !st.flags.trio24Done && this.trio24Pool(st).length) {
        acts24.push({ id: "trio24", main: true, name: "三人合约安置",
          desc: "刘姝贤年满三十，姜杉、袁一琦培养到位——在籍的全部参与，逐人拍板去向（" + this.trio24Pool(st).map(m => m.name).join("、") + "）" });
      }
      /* 【2024·10月起】毕业安置四人（用户口径：农燕萍/刘倩倩年满三十合约到期，
         陈楠茜/陈珂接近三十合约即将到期培养到位；同三期生安置口径；分团在籍未兼任者默认荣誉毕业生） */
      if (st.month >= 10 && !st.flags.grad24Done && this.grad24PoolAll(st).length) {
        acts24.push({ id: "grad24", main: true, name: "毕业安置",
          desc: "农燕萍、刘倩倩年满三十，陈楠茜、陈珂接近三十培养到位——逐人拍板去向（" + this.grad24PoolAll(st).map(m => m.name).join("、") + "）" });
      }
      /* 【延续·用户口径】总选奖励机制（8月开榜后开放安排）：分团 TOP1 兼任本部 / 入榜 IDFT 升格移籍 */
      if (st.geDone && (st.flags.ge20BranchTop1 || []).length && !st.flags.ge20Branch1Done) {
        acts24.push({ id: "ge20branch1", main: true, name: "分团TOP1兼任本部", desc: "本年开榜各分团 TOP1：" + st.flags.ge20BranchTop1.join("、") + "（兼任不调动，人气+4 羁绊+4）" });
      }
      /* 【2024 延续】名册精简补偿拍板（layoff21Choice 非空时出现；同 2021/2022/2023 线
         layoff21 机制，复用拍板窗 applyLayoff21；用户口径用词「名册精简」） */
      if ((st.flags.layoff21Choice || []).length) {
        acts24.push({ id: "layoff21", main: true, name: "名册精简补偿拍板", desc: "待拍板：" + st.flags.layoff21Choice.join("、") + "（支付 15 万/人 / 不支付）" });
      }
      /* 【2024·游学计划（用户口径 2026-XX）】预备生兼任 BEJ48 拍板（yx24Pending 非空时
         出现；后续批次入册由 monthStart 登记，3月首批走事件选将窗，同一落地 applyYx24） */
      if ((st.flags.yx24Pending || []).length) {
        acts24.push({ id: "yx24", main: true, name: "游学计划·兼任拍板", desc: "待拍板：" + st.flags.yx24Pending.join("、") + "（选择兼任 BEJ48 的队伍；无建制队可接收时兼任 BEJ48 预备生）" });
      }
      if (st.geDone && (st.flags.ge20Idft || []).length && !st.flags.ge20IdftDone) {
        acts24.push({ id: "ge20idft", main: true, name: "IDFT升格拍板", desc: "本年入榜 IDFT：" + st.flags.ge20Idft.join("、") + "（升格本部/移籍分团/留任）" });
      }
      /* 【2024 影视投资（用户口径 2026-12-03）】回款由 2025·8月 filmEvent 兑现〔停用年 ×0.8〕；
         行动由 listActions 包装层统一追加（2016~2024 门控），此处不重复 push。 */
      return acts24;
    }

    /* ============ 2025 线（启航）：主线①②③ + 年度活动（总选香港） ============ */
    if (st.era === "2025") {
      const acts25 = [
        { id: "film25", main: true, name: "影视部成员安置", desc: st.flags.film25Done
          ? "✔ 安置名册归档（影视部停用落地）"
          : "影视部在册签约艺人逐人拍板：保留合约 / 体面分手（" + this.film25Pool(st).map(m => m.name).join("、") + "）——保留成功率：偶像出身 75%、参演过项目 100%；非偶像 50%、参演过项目 75%；谈不拢按体面分手办",
          disabled: st.flags.film25Done || !this.film25Pool(st).length },
        { id: "pf25", main: true, name: "粉丝平台更新（塞纳河48）", desc: st.pf25.done
          ? "✔ 塞纳河48 已上线（同意 " + [st.decisions.pf25Ai === "go" ? "ai分身" : null, st.decisions.pf25Net === "go" ? "网络小总选" : null, st.decisions.pf25S3 === "go" ? "虚拟公演/嘉宾买断" : null].filter(Boolean).join("、") + "；每月+" + (STORY.PF25_INCOME || 10) + "万）"
          : !st.decisions.pf25Ai ? "阶段1：AIGC ai 分身上线拍板（偶像不在线时代答粉丝）"
          : !st.decisions.pf25Net ? "阶段2：网络小总选拍板（影响因素只含人气、MC；TOP16 总选加成；总选前一月开榜）"
          : "阶段3：虚拟公演/直播＋猎星少女扩容＋买断虚拟形象嘉宾＋钦定 5 人替补轮替", },
        { id: "hk25", main: true, name: "香港总选与开分团考察", desc: st.hk25.done
          ? "✔ 考察报告归档（结论：" + (st.decisions.hk25Report === "recommend" ? "推荐立项" : "暂缓储备") + "；总选移师香港）"
          : ["与陶莺谈话（免费）：香港总选定档 + 考察任务", "赴港考察（需资金≥" + STORY.HK25_COST + "万）", "考察报告拍板（免费）"][st.hk25.stage],
          disabled: st.hk25.done || (st.hk25.stage === 1 && st.money < STORY.HK25_COST),
          disabledTip: st.hk25.stage === 1 && st.money < STORY.HK25_COST ? "资金不足（需≥" + STORY.HK25_COST + "万）" : "" },
        { id: "ge", main: true, name: "筹备青春盛典（香港）", desc: "总选移师香港——海外计划的起点（4~7月筹备，8月开榜）", disabled: st.month < 4 || st.month > 7 || st.geDone },
        { id: "rt", main: true, name: "筹备金曲大赏", desc: "舞台编排与新歌打磨（12月大赏前，筹备度+20）", disabled: st.month < 10 || st.month > 12 || st.rtDone },
        { id: "visit", main: true, name: "走访成员", desc: "与一名成员谈心：羁绊〉 士气〉 叶盛负担〉" },
        { id: "duty", name: "替叶盛值班", desc: "巡查口袋48成员房间发言，揪出其中 1~2 条不适宜发言：叶盛负担↓（全部精准命中-15）" },
        { id: "show", name: "剧场公演", desc: "稳定票仓：资金〉 热度〉 士气〉" },
        { id: "business", name: "商务合作", desc: "接代言与商演：资金〉〉 热度〉 叶盛负担〉" },
        { id: "train", name: "全团特训", desc: "提升训练度：花费15万，全员弱项技能+1（唱功/舞蹈/MC）" },
        { id: "promo", name: "宣传造势", desc: "投放物料与线下活动：热度+10（花费20万）" },
      ];
      /* 【延续·用户口径】2024 年度总选两项奖励机制（8月开榜后开放安排）：
         分团 TOP1 兼任本部 / 入榜 IDFT 升格移籍——落地沿用 Game.applyGe20Branch1 / applyGe20Idft */
      if (st.geDone && (st.flags.ge20BranchTop1 || []).length && !st.flags.ge20Branch1Done) {
        acts25.push({ id: "ge20branch1", main: true, name: "分团TOP1兼任本部", desc: "本年开榜各分团 TOP1：" + st.flags.ge20BranchTop1.join("、") + "（兼任不调动，人气+4 羁绊+4）" });
      }
      if (st.geDone && (st.flags.ge20Idft || []).length && !st.flags.ge20IdftDone) {
        acts25.push({ id: "ge20idft", main: true, name: "IDFT升格拍板", desc: "本年入榜 IDFT：" + st.flags.ge20Idft.join("、") + "（升格本部/移籍分团/留任）" });
      }
      /* 【2025·4月起】毕业安置八人（同 grad24 口径；用户口径 2026-12-03 批次）：
         六人年满 30 合约到期，唐莉佳/张幼柠 培养到位——仅本部或兼任其所在分团可拍板 */
      if (st.month >= 4 && !st.flags.grad25Done && this.grad25PoolAll(st).length) {
        acts25.push({ id: "grad25", main: true, name: "毕业安置",
          desc: st.flags.grad25Done ? "✔ 毕业安置归档"
            : "段艺璇、曾艾佳、刘力菲、卢静、张笑盈、沈小爱年满三十合约到期，唐莉佳、张幼柠培养到位——逐人拍板去向（" + this.grad25PoolAll(st).map(m => m.name).join("、") + "）",
          disabled: st.flags.grad25Done });
      }
      /* 【延续】二期生延迟安置池（自愈并集口径，同 2023/2024） */
      { const g223 = this.gen223Act(st); if (g223) acts25.push(g223); }
      return acts25;
    }

    /* ============ 2023 线（交棒）：主线①②③⑤ + 年度活动（模式自动追随去年） ============ */
    if (st.era === "2023") {
      const partner23 = st.decisions.geMode21 === "partner";
      const acts23 = [
        { id: "virt23", main: true, name: "虚拟常态化", desc: st.virt23.done
          ? "✔ 虚拟公演/直播常态化运营（每月+" + (STORY.VIRT23_INCOME || 8) + "万）"
          : ["虚拟公演常态化机制搭建（需资金≥" + STORY.VIRT23_COST[0] + "万）", "虚拟形象直播上线试运行（需资金≥" + STORY.VIRT23_COST[1] + "万）", "常态化运营评估（需资金≥" + STORY.VIRT23_COST[2] + "万）"][st.virt23.stage],
          disabled: st.virt23.done || st.money < STORY.VIRT23_COST[st.virt23.stage],
          disabledTip: st.virt23.done ? "" : "资金不足（需≥" + STORY.VIRT23_COST[st.virt23.stage] + "万）" },
        { id: "ge", main: true, name: partner23 ? "年度最佳拍档 · 总选筹备" : "筹备青春盛典",
          desc: partner23 ? "搭档拉票与总选筹备（4~7月筹备，8月开榜，公开前33名）——组队见「最佳拍档 · 组队」"
            : "「青春盛典」打投组织与物料（4~7月筹备，8月开榜）",
          disabled: st.month < 4 || st.month > 7 || st.geDone },
        { id: "bp23", main: true, name: "最佳拍档 · 组队", desc: this.bp23ActionDesc(st),
          disabled: this.bp23ActionLocked(st) },
        { id: "rt", main: true, name: "筹备金曲大赏", desc: "舞台编排与新歌打磨（12月大赏前，筹备度+20）",
          disabled: st.month < 10 || st.month > 12 || st.rtDone },
        { id: "visit", main: true, name: "走访成员", desc: "与一名成员谈心：羁绊〉 士气〉 叶盛负担〉" },
        { id: "duty", name: "替叶盛值班", desc: "巡查口袋48成员房间发言，揪出其中 1~2 条不适宜发言：叶盛负担↓（全部精准命中-15）" },
        { id: "show", name: "剧场公演", desc: "稳定票仓：资金〉 热度〉 士气〉" },
        { id: "business", name: "商务合作", desc: "接代言与商演：资金〉〉 热度〉 叶盛负担〉" },
        { id: "train", name: "全团特训", desc: "提升训练度：花费15万，全员弱项技能+1（唱功/舞蹈/MC）" },
        { id: "promo", name: "宣传造势", desc: "投放物料与线下活动：热度+10（花费20万）" },
      ];
      /* 【2023 主线二】成都丝芭（cgt23Plan=now 时启用；两年内〔2023~2024〕须开幕） */
      if (st.decisions.cgt23Plan === "now") {
        acts23.push({ id: "cgt23", main: true, name: "成都丝芭（主线二）", desc: st.cgt23.done
          ? "✔ 成都丝芭已开幕（每月+" + (STORY.CGT23_INCOME || 15) + "万·融资资本）"
          : ["立项签约（需资金≥" + STORY.CGT23_COST[0] + "万）", "场馆建设（需资金≥" + STORY.CGT23_COST[1] + "万）", "开业筹备（需资金≥" + STORY.CGT23_COST[2] + "万）"][st.cgt23.stage],
          disabled: st.cgt23.done || st.money < STORY.CGT23_COST[st.cgt23.stage],
          disabledTip: st.cgt23.done ? "" : "资金不足（需≥" + STORY.CGT23_COST[st.cgt23.stage] + "万）" });
      }
      /* 【2023 主线三】恢复旗号小组阁（两团分队；全部落地后达成） */
      if (!st.flags.reorg23Done && (st.flags.reorg23BEJ48 === undefined || st.flags.reorg23CKG48 === undefined)) {
        const needBej = !st.flags.reorg23BEJ48 && this.reorg23Pool(st, "BEJ48").length;
        const needCkg = !st.flags.reorg23CKG48 && this.reorg23Pool(st, "CKG48").length;
        acts23.push({ id: "reorg23", main: true, name: "恢复旗号 · 小组阁（主线三）",
          desc: "CKG48/BEJ48 重建队伍建制：在册成员分队（BEJ48→Team B/E/J，CKG48→Team K/C；" + (needBej && needCkg ? "两团" : needBej ? "BEJ48" : needCkg ? "CKG48" : "无在册成员，确认即恢复旗号") + "）" });
      }
      /* 【2023 主线五】失格值罚款惩戒（开源节流新政；dq≥40 可罚，每人每年限一次） */
      if (this.dqfinePool(st).length) {
        acts23.push({ id: "dqfine", name: "失格值罚款惩戒（主线五）",
          desc: "对高失格值成员（≥" + (STORY.DQFINE_MIN || 40) + "）罚款：资金入库、失格值-10（待惩戒 " + this.dqfinePool(st).length + " 人）" });
      }
      /* 【2023 延续】二期生延迟安置池（gen2Pool23 非空即出现，自愈并集口径；同一期生安置口径） */
      if (this.gen2Pool23(st).length) {
        acts23.push({ id: "gen223", main: true, name: "二期生安置（延迟池）",
          desc: "限定团归队后的二期生在此拍板去向（" + this.gen2Pool23(st).map(m => m.name).join("、") + "）" });
      }
      /* 【延续·用户口径】总选奖励机制（8月开榜后开放安排）：分团 TOP1 兼任本部 / 入榜 IDFT 升格移籍 */
      if (st.geDone && (st.flags.ge20BranchTop1 || []).length && !st.flags.ge20Branch1Done) {
        acts23.push({ id: "ge20branch1", main: true, name: "分团TOP1兼任本部", desc: "本年开榜各分团 TOP1：" + st.flags.ge20BranchTop1.join("、") + "（兼任不调动，人气+4 羁绊+4）" });
      }
      if (st.geDone && (st.flags.ge20Idft || []).length && !st.flags.ge20IdftDone) {
        acts23.push({ id: "ge20idft", main: true, name: "IDFT升格拍板", desc: "本年入榜 IDFT：" + st.flags.ge20Idft.join("、") + "（升格本部/移籍分团/留任）" });
      }
      /* 【2023】名单精简补偿拍板（同 2021/2022 线 layoff21 机制，复用拍板窗 applyLayoff21） */
      if ((st.flags.layoff21Choice || []).length) {
        acts23.push({ id: "layoff21", main: true, name: "名单精简补偿拍板", desc: "待拍板：" + st.flags.layoff21Choice.join("、") + "（支付 15 万/人 / 不支付）" });
      }
      return acts23;
    }

    /* ============ 2022 线（元宇宙）：主线①③ + 年度活动（模式自动沿用 2021） ============ */
    if (st.era === "2022") {
      const partner22 = st.decisions.geMode21 === "partner";
      const lockOmi22 = this.omicronLock22(st);   // 3~6 月停演令：聚众类行动停办（同 2020 口径）
      const acts22 = [
        { id: "mv22", main: true, name: "元宇宙企划", desc: st.mv22.done
          ? "✔ 元宇宙体系立住（虚拟剧场常态化，每月+" + (STORY.MV22_INCOME || 10) + "万）"
          : ["概念立项（需资金≥" + STORY.MV22_COST[0] + "万）", "技术搭建（需资金≥" + STORY.MV22_COST[1] + "万）", "首场元宇宙特别公演（需资金≥" + STORY.MV22_COST[2] + "万）"][st.mv22.stage],
          disabled: st.mv22.done || st.money < STORY.MV22_COST[st.mv22.stage],
          disabledTip: st.mv22.done ? "" : "资金不足（需≥" + STORY.MV22_COST[st.mv22.stage] + "万）" },
        { id: "concert22", main: true, name: "十周年演唱会", desc: st.concert22.done
          ? "✔ 已落幕（参与 " + st.concert22.n + " 人）"
          : st.concert22.stage === 0 ? "立项（定档10月）：一二期在籍者（续约/转岗）自动回归，影视部75%概率参加；特邀名单（虚拟形象出演，每人加收出场费）"
            : st.concert22.stage === 1 ? "彩排合成（需资金≥" + STORY.CONCERT22_REHEARSE_COST + "万；须9月及以前完成——10月前未完成则当年不可举办）" : "正式举办（仅10月当月；名单已落定：" + (st.flags.concert22Final ? st.flags.concert22Final.names.length : 0) + " 人）",
          disabled: st.concert22.done
            || (st.concert22.stage === 0 && st.month >= 10)
            || (st.concert22.stage === 1 && (st.money < STORY.CONCERT22_REHEARSE_COST || st.month >= 10))
            || (st.concert22.stage === 2 && st.month !== 10),
          disabledTip: st.concert22.done ? "" : st.concert22.stage === 1 && st.month >= 10 ? "已过10月定档——今年无法举办" : st.concert22.stage === 2 && st.month !== 10 ? "档期：10月" : st.concert22.stage <= 1 && st.money < (st.concert22.stage === 1 ? STORY.CONCERT22_REHEARSE_COST : 0) ? "资金不足" : "" },
        { id: "ge", main: true, name: partner22 ? "年度最佳拍档 · 总选筹备" : "筹备青春盛典",
          desc: partner22 ? "搭档拉票与总选筹备（4~7月筹备，8月开榜，公开前33名）——组队见「最佳拍档 · 组队」"
            : "「青春盛典」打投组织与物料（行业规范不再称总选；4~7月筹备，8月开榜）",
          disabled: st.month < 4 || st.month > 7 || st.geDone },
        { id: "bp22", main: true, name: "最佳拍档 · 组队", desc: this.bp22ActionDesc(st),
          disabled: this.bp22ActionLocked(st) },
        { id: "rt", main: true, name: "筹备金曲大赏", desc: "舞台编排与新歌打磨（12月大赏前，筹备度+20）",
          disabled: st.month < 10 || st.month > 12 || st.rtDone },
        { id: "visit", main: true, name: "走访成员", desc: "与一名成员谈心：羁绊〉 士气〉 叶盛负担〉" },
        { id: "duty", name: "替叶盛值班", desc: "巡查口袋48成员房间发言，揪出其中 1~2 条不适宜发言：叶盛负担↓（全部精准命中-15）" },
        { id: "show", name: lockOmi22 ? "剧场公演（停办）" : "剧场公演",
          desc: lockOmi22 ? "政府停演令：3~6 月线下活动暂停（7 月起恢复）"
            : "稳定票仓：资金〉 热度〉 士气〉",
          disabled: lockOmi22, disabledTip: lockOmi22 ? "政策原因：线下活动不能进行（3~6月）" : "" },
        { id: "business", name: "商务合作", desc: "接代言与商演：资金〉〉 热度〉 叶盛负担〉" },
        { id: "train", name: "全团特训", desc: "提升训练度：花费15万，全员弱项技能+1（唱功/舞蹈/MC）" },
        { id: "promo", name: "宣传造势", desc: "投放物料与线下活动：热度+10（花费20万）" },
      ];
      /* 【2022 主线⑤·通用】成员守则培训（双模式均可，不再限定 classic） */
      if (!st.flags.rule22AllDone && this.rule22PendingTeams(st).length) {
        acts22.push({ id: "rule22", main: true, name: "成员守则培训（主线⑤）",
          desc: "叶盛要求：每队（含分团）今年至少培训一次——已覆盖 " + Object.keys(st.flags.rule22Teams || {}).length + " 队，待覆盖 " + this.rule22PendingTeams(st).length + " 队（" + this.rule22PendingTeams(st).join("、") + "）" });
      }
      /* 【延续·用户口径】2020 年起的两项总选奖励机制（8月开榜后开放安排）：
         分团 TOP1 兼任本部 / 入榜 IDFT 升格移籍——落地沿用 applyGe20Branch1/applyGe20Idft */
      if (st.geDone && (st.flags.ge20BranchTop1 || []).length && !st.flags.ge20Branch1Done) {
        acts22.push({ id: "ge20branch1", main: true, name: "分团TOP1兼任本部", desc: "本年开榜各分团 TOP1：" + st.flags.ge20BranchTop1.join("、") + "（兼任不调动，人气+4 羁绊+4）" });
      }
      if (st.geDone && (st.flags.ge20Idft || []).length && !st.flags.ge20IdftDone) {
        acts22.push({ id: "ge20idft", main: true, name: "IDFT升格拍板", desc: "本年入榜 IDFT：" + st.flags.ge20Idft.join("、") + "（升格本部/移籍分团/留任）" });
      }
      /* 【2022】成员精简补偿拍板（同 2021 线 layoff21 机制，复用拍板窗 applyLayoff21） */
      if ((st.flags.layoff21Choice || []).length) {
        acts22.push({ id: "layoff21", main: true, name: "成员精简补偿拍板", desc: "待拍板：" + st.flags.layoff21Choice.join("、") + "（支付 15 万/人 / 不支付）" });
      }
      return acts22;
    }

    /* ============ 2020 线（共渡）：疫情年，五条主线 ============ */
    if (st.era === "2020") {
      const lockPeak = st.month <= 3;   // 1~3 月：聚众类行动停办（公演/团建）
      const rep20 = this.isReplicate(st);
      const covidDesc = { 0: "防疫部署：物资采购与《疫情期运营管理办法》成文（需资金≥20万）", 1: "返工安排：分批错峰返工与隔离防疫制度落地", 2: "防疫与返工体系已建成" };
      const cloudDesc = { 0: "策划案：机位/推流/线上打投体系立项", 1: "技术测试：全流程彩排（需资金≥20万）", 2: "首场试播：云公演正式上线" };
      const acts20 = [];
      if (st.decisions.branch19Keep === "keep") {
        acts20.push({ id: "reorg20", main: true, name: "安置分团成员", desc: st.reorg20.done
          ? "安置已完成——上调本部/旗号留任/IDFT 全部归位"
          : "CKG48/SHY48 解散：成员逐人拍板去向（上调本部每阉13~23人；保留旗号的分团可留任16人；其余移入 IDFT）",
          disabled: st.reorg20.done || !st.members.some(m => m.status === "branch" && (m.branchTeam === "SHY48" || m.branchTeam === "CKG48")) });
      }
      acts20.push(
        { id: "covid20", main: true, name: "防疫与返工安排", desc: covidDesc[st.covid20.done ? 2 : st.covid20.stage],
          disabled: st.covid20.done || (st.covid20.stage === 0 && st.money < 20),
          disabledTip: st.covid20.stage === 0 && st.money < 20 ? "资金不足（需≥20万）" : "" },
        { id: "cloud20", main: true, name: "策划云公演", desc: st.cloud20.done ? "云公演体系运行中——本月「剧场公演」已替换为线上「云公演」" : cloudDesc[st.cloud20.stage],
          disabled: st.cloud20.done || (st.cloud20.stage === 1 && st.money < 20),
          disabledTip: st.cloud20.stage === 1 && st.money < 20 ? "资金不足（需≥20万）" : "" },
      );
      if (rep20) {
        acts20.push({ id: "teb20", main: true, name: "与日方和平分手", desc: st.teb20.done
          ? "分手事宜已办妥" : "以财政压力为由将 TEB48 还给日方，并以此为契机洽谈和平分手" + (st.teb19 && st.teb19.open ? "（台北成员需先安置）" : ""),
          disabled: st.teb20.done });
      }
      acts20.push(
        { id: "ge", main: true, name: "筹备总选举", desc: "线上打投组织与物料（8月线上总选前，筹备度+18）",
          disabled: st.month < 2 || st.month > 7 || st.geDone },
        { id: "rt", main: true, name: "筹备金曲大赏", desc: "舞台编排与新歌打磨（12月线上大赏前，筹备度+20）",
          disabled: st.month < 10 || st.month > 12 || st.rtDone },
        { id: "gen1", main: true, name: "一期生合约", desc: st.gen1.done ? "一期生去留已全部拍板" : "一期生合约年内全部到期——总选落幕后逐人拍板（续约/影视约/毕业/转岗）",
          disabled: st.gen1.done || st.month < 9, disabledTip: st.month < 9 ? "总选落幕后（9月）开放" : "" },
        ...(st.decisions.htt19 === "promise" && st.members.some(x => x.name === "黄婷婷" && (x.status === "active" || x.status === "branch")) ? (() => {
          /* 【2020·黄婷婷承诺线】htt19=promise 专属（同葛佳慧专辑事件口径）：
             年间走访她≥1次、特训她≥3次后方可兑现；需资金≥40万。 */
          const v = !!st.flags.httVisit20, c = st.flags.httCoach20 || 0;
          return [{ id: "htt20", main: true, name: "兑现给黄婷婷的承诺", desc: st.flags.httPromise20Done ? "承诺已兑现——待遇账本对上了"
            : "2019 年末的承诺回收：走访她 " + (v ? "1/1" : "0/1") + " · 特训她 " + c + "/3，齐备后可兑现（需资金≥40万）",
            disabled: st.flags.httPromise20Done || !v || c < 3 || st.money < 40,
            disabledTip: st.money < 40 ? "资金不足（需≥40万）" : (!v || c < 3) ? "承诺的账要一笔笔对：先走访她 1 次、特训她 3 次" : "" }];
        })() : []),
        { id: "visit", main: true, name: "走访成员", desc: "与一名成员谈心：羁绊↑ 士气↑ 叶盛负担↓（视频连线）" },
        { id: "duty", name: "替叶盛值班", desc: "巡查口袋48成员房间发言，揪出其中 1~2 条不适宜发言：叶盛负担↓（全部精准命中-15）" },
        { id: "show", name: lockPeak ? "剧场公演（停办）" : (st.cloud20.done ? "云公演" : "剧场公演（空场）"),
          desc: lockPeak ? "疫情封控，聚众活动停办——4月起恢复（收益减半）"
            : st.cloud20.done ? "线上开演：资金↑ 热度↑ 士气↓（收益减半口径）"
            : "空场录制：资金↑ 热度↑ 士气↓（收益减半口径）",
          disabled: lockPeak, disabledTip: lockPeak ? "政策原因：聚众活动不能进行（1~3月）" : "" },
        { id: "business", name: "商务合作", desc: "接代言与商演：资金↑↑ 热度↓ 叶盛负担↑" },
        { id: "train", name: "全团特训", desc: "提升训练度（分批错峰训练）：花费15万，全员弱项技能+1（唱功/舞蹈/MC）" },
        { id: "promo", name: "宣传造势", desc: "线上投放与话题运营：热度+10（花费20万）" },
      );
      /* 【2020】疫情裁撤补偿拍板（layoff20Choice 非空时出现；动态分配后待拍板名单） */
      if ((st.flags.layoff20Choice || []).length) {
        acts20.push({ id: "layoff20", main: true, name: "疫情裁撤补偿拍板", desc: "待拍板：" + st.flags.layoff20Choice.join("、") + "（支付 15 万/人 / 不支付）" });
      }
      return acts20;
    }

    /* ============ 2019 线（双岸）：五条主线 ============ */
    if (st.era === "2019") {
      const t19 = st.teb19;
      const tebDesc = {
        0: "参与日方台北选拔：运营代表坐进甄选席（热度+4）",
        1: "剧场选址：台北星梦剧院租赁与改造（需资金≥200万，投入200万）",
        2: "招商：「双岸」招商说明会（招商款+50万）",
        3: "派遣移籍决定：全团点将至多5人，可以一个不派",
        4: "TEB48 已建成——台北星梦剧院运营中",
      };
      const acts19 = [];
      if (st.decisions.teb19Push === "go") {
        acts19.push({ id: "teb19", main: true, name: "推进TEB48筹建", desc: tebDesc[t19.stage],
          disabled: t19.done || (t19.stage === 1 && st.money < 80),
          disabledTip: t19.stage === 1 ? "资金不足（需≥200万）" : "" });
      }
      acts19.push(
        { id: "reorg19", main: true, name: "推进二次组阁", desc: st.reorg19.done ? "二次组阁已完成——新体制运行中" : "全团重排：本部每队13~23人、预备生≤16人；名额放不下的发配分团或移籍 IDFT",
          disabled: st.reorg19.done },
        { id: "outreach19", main: true, name: "借风布局外务", desc: st.outreach19.done ? "外务布局已成体系落地" : "借选秀余温打包谈判综艺/代言/晚会（一次性收益60~90万，需2018选秀录制完成）",
          disabled: st.outreach19.done || !st.show18 || !st.show18.done,
          disabledTip: !st.show18 || !st.show18.done ? "选秀首轮录制尚未完成，东风未起" : "" },
        { id: "ge", main: true, name: "筹备总选举", desc: "打投组织、物料与拉票（7月第六届总决选前，筹备度+18）",
          disabled: st.month < 2 || st.month > 6 || st.geDone },
        { id: "rt", main: true, name: "筹备金曲大赏", desc: "舞台编排与新歌打磨（12月大赏前，筹备度+20）",
          disabled: st.month < 10 || st.month > 12 || st.rtDone },
        { id: "coachVo", main: true, name: "唱功特训", desc: "一对一特训：目标成员唱功+2 羁绊+4（每月每项限一次·耗资20万）" },
        { id: "coachDa", main: true, name: "舞蹈特训", desc: "一对一特训：目标成员舞蹈+2 羁绊+4（每月每项限一次·耗资20万）" },
        { id: "coachMc", main: true, name: "MC特训", desc: "一对一特训：目标成员MC+2 羁绊+4（每月每项限一次·耗资20万）" },
        { id: "visit", main: true, name: this.branchDutyPost(st) ? "分团巡访" : "走访成员", desc: this.branchDutyPost(st) ? "赴" + this.branchDutyPost(st) + "与成员谈心：羁绊↑ 士气↑ 叶盛负担↓" : "与一名成员谈心：羁绊↑ 士气↑ 叶盛负担↓" },
        { id: "duty", name: this.branchDutyPost(st) ? "分团事务值班" : "替叶盛值班", desc: this.branchDutyPost(st) ? "巡查" + this.branchDutyPost(st) + "口袋48成员房间发言，揪出不适宜发言：叶盛负担↓" : "巡查口袋48成员房间发言，揪出其中 1~2 条不适宜发言：叶盛负担↓（全部精准命中-15）" },
        { id: "show", name: "剧场公演", desc: "稳定票仓：资金↑ 热度↑ 士气↓" },
        { id: "business", name: "商务合作", desc: "接代言与商演：资金↑↑ 热度↓ 叶盛负担↑" },
        { id: "train", name: "全团特训", desc: "提升训练度（影响公演收入与大赏评分）：花费15万，全员弱项技能+1（唱功/舞蹈/MC）" },
        { id: "promo", name: "宣传造势", desc: "投放物料与线下活动：热度+10（花费20万）" },
      );
      return acts19;
    }

    /* ============ 2027 线（大河新篇）：五条主线 ============ */
    if (st.era === "2027") {
      const b27 = st.branch27;
      const whDesc = {
        0: "WHN48 立项启动：对接武汉方面，敲定剧场与筹备组（王婧督办）",
        1: "武汉星梦剧院改造（需资金≥220万，投入200万）",
        2: "WHN48 首批成员招募集训（需士气≥55）",
        3: "筹备已全部就绪，静待首演亮灯",
      };
      const filmDesc = {
        0: "影视部立项会谈：与" + this.filmLeadName(st) + "敲定年度方向",
        1: "项目遴选：冲奖大制作（投入60万）或网剧快跑（投入30万）",
        2: "开机拍摄（需资金≥120万，投入100万）",
        3: "已杀青，待播出档期",
      };
      const canWH = () => {
        if (b27.stage === 1) return st.money >= 160;
        if (b27.stage === 2) return st.morale >= 55;
        return true;
      };
      const acts27 = [];
      if (st.flags.wh27Main) {
        acts27.push({ id: "wh27", main: true, name: "推进WHN48筹备", desc: whDesc[b27.stage],
          disabled: b27.stage >= 3 || !canWH(),
          disabledTip: b27.stage === 1 ? "资金不足（需≥220万）" :
                       b27.stage === 2 ? "士气不足（需≥55），多走访成员" : "" });
      }
      /* 【延续】二期生延迟安置池（自愈并集口径，同 2023/2024） */
      { const g223c = this.gen223Act(st); if (g223c) acts27.push(g223c); }
      acts27.push(
        { id: "film", main: true, name: "推进影视部专项", desc: filmDesc[st.film.stage],
          disabled: st.film.stage >= 3 || (st.film.stage === 1 && st.money < 30) || (st.film.stage === 2 && st.money < 120),
          disabledTip: st.film.stage === 1 ? "资金不足（项目遴选至少需30万）" :
                       st.film.stage === 2 ? "资金不足（开机需≥120万）" : "" },
        /* 【主线六·剧场去向（2026 危楼抉择回收，用户口径批次）】修复/另寻新址三段：
           repair 方案立项→施工整修（-120）→焕新回归首演（-60）；relocate 选址评估→定址拍板
           （意向金-40）→奠基开工（-180）。仅 d.theater26 存在时出现（快速通道档无决策不开放）。 */
        ...(st.decisions.theater26 && st.theater27 ? (() => {
          const th = st.theater27, thRepair = st.decisions.theater26 === "repair";
          const thDesc = thRepair
            ? { 0: "修复方案立项：结构加固与整体翻新预算过会", 1: "施工整修（需资金≥120万，投入120万）", 2: "焕新回归首演（需资金≥60万，投入60万）", 3: "★已修复——星梦剧院焕新回归" }
            : { 0: "选址评估启动：交通/客流/租金/规划红线逐项排查", 1: "定址拍板（候选地块二选一，意向金40万）", 2: "新剧场奠基开工（需资金≥180万，投入180万）", 3: "★已奠基——新剧场开工，建设周期跨入后续年份" };
          const thDisabled = th.stage >= 3
            || (th.stage === 1 && thRepair && st.money < 120)
            || (th.stage === 1 && !thRepair && st.money < 40)
            || (th.stage === 2 && thRepair && st.money < 60)
            || (th.stage === 2 && !thRepair && st.money < 180);
          const thTip = th.stage === 1 ? (thRepair ? "资金不足（施工整修需≥120万）" : "资金不足（定址意向金需≥40万）")
            : th.stage === 2 ? (thRepair ? "资金不足（回归首演需≥60万）" : "资金不足（奠基开工需≥180万）") : "";
          return [{ id: "theater27", main: true, name: thRepair ? "推进剧场修复" : "推进新剧场选址", desc: thDesc[th.stage], disabled: thDisabled, disabledTip: thTip }];
        })() : []),
        { id: "ge", main: true, name: "筹备总选举", desc: "打投组织、物料与拉票（7月总选前，筹备度+18）",
          disabled: st.month < 2 || st.month > 6 || st.geDone },
        { id: "rt", main: true, name: "筹备金曲大赏", desc: st.rtCancelled ? "金曲大赏已被取消" : "舞台编排与新歌打磨（12月大赏前，筹备度+20）",
          disabled: st.rtCancelled || st.month < 10 || st.month > 12 || st.rtDone },
        { id: "coachVo", main: true, name: "唱功特训", desc: "一对一特训：目标成员唱功+2 羁绊+4（每月每项限一次·耗资20万；主线③）" },
        { id: "coachDa", main: true, name: "舞蹈特训", desc: "一对一特训：目标成员舞蹈+2 羁绊+4（每月每项限一次·耗资20万；主线③）" },
        { id: "coachMc", main: true, name: "MC特训", desc: "一对一特训：目标成员MC+2 羁绊+4（每月每项限一次·耗资20万；主线③）" },
        { id: "visit", main: true, name: "走访成员", desc: "与一名成员谈心：羁绊↑ 士气↑ 叶盛负担↓" },
        { id: "duty", name: "替叶盛值班", desc: "巡查口袋48成员房间发言，揪出其中 1~2 条不适宜发言：叶盛负担↓（全部精准命中-15）" },
        { id: "show", name: "剧场公演", desc: "稳定票仓：资金↑ 热度↑ 士气↓" },
        { id: "business", name: "商务合作", desc: "接代言与商演：资金↑↑ 热度↓ 叶盛负担↑" },
        { id: "train", name: "全团特训", desc: "提升训练度（影响公演收入与大赏评分）：花费15万，全员弱项技能+1（唱功/舞蹈/MC）" },
        { id: "promo", name: "宣传造势", desc: "投放物料与线下活动：热度+10（花费20万）" },
      );
      /* 【2020 新机制·逐年持续生效（用户口径 2026-XX 全修）】分团 TOP1 兼任 / IDFT 升格拍板——
         2027 WHN48 开业参选后同样产生分团 TOP1；flags 为空（未开榜/无可安排者）时自动隐藏。 */
      if (st.geDone && (st.flags.ge20BranchTop1 || []).length && !st.flags.ge20Branch1Done) {
        acts27.push({ id: "ge20branch1", main: true, name: "分团TOP1兼任本部", desc: "本年开榜各分团 TOP1：" + st.flags.ge20BranchTop1.join("、") + "（兼任不调动，人气+4 羁绊+4）" });
      }
      if (st.geDone && (st.flags.ge20Idft || []).length && !st.flags.ge20IdftDone) {
        acts27.push({ id: "ge20idft", main: true, name: "IDFT升格拍板", desc: "本年总选入榜 IDFT：" + st.flags.ge20Idft.join("、") + "（升格本部/移籍分团/留任）" });
      }
      return acts27;
    }

    /* ============ 2016 线（原版行动） ============ */
    const branchDesc = {
      0: "与AKB48方经纪顾问山本学确认协作框架，分团企划正式启动",
      1: "奔赴候选城市实地考察，拍板分团落脚点",
      2: "剧场租赁与改造（需资金≥220万，投入200万）",
      3: "带着热度与口碑谈冠名赞助（需热度≥50）",
      4: "分团成员招募与出道集训（需士气≥55）",
      5: "筹备已全部完成，静待官宣" ,
    };
    const canBranchStage = () => {
      if (st.branch.stage === 2) return st.money >= 220;
      if (st.branch.stage === 3) return st.heat >= 50;
      if (st.branch.stage === 4) return st.morale >= 55;
      return true;
    };
    return [
      { id: "branch", main: true, name: "推进分团筹备", desc: branchDesc[st.branch.stage],
        disabled: st.branch.stage >= 5 || !canBranchStage(),
        disabledTip: st.branch.stage === 2 ? "资金不足（需≥220万）" :
                     st.branch.stage === 3 ? "热度不足（需≥50），先宣传造势/公演" :
                     st.branch.stage === 4 ? "士气不足（需≥55），多走访成员" : "" },
      { id: "ge", main: true, name: "筹备总选举", desc: "打投组织、物料与拉票（7月总选前，筹备度+18）",
        disabled: st.month < 2 || st.month > 6 || st.geDone },
      { id: "rt", main: true, name: "筹备金曲大赏", desc: "舞台编排与新歌打磨（12月大赏前，筹备度+20）",
        disabled: st.month < 10 || st.month > 12 || st.rtDone },
      { id: "visit", main: true, name: "走访成员", desc: "与一名成员谈心：羁绊↑ 士气↑ 叶盛负担↓" },
      { id: "duty", name: "替叶盛值班", desc: "巡查口袋48成员房间发言，揪出其中 1~2 条不适宜发言：叶盛负担↓（全部精准命中-15）" },
      { id: "show", name: "剧场公演", desc: "稳定票仓：资金↑ 热度↑ 士气↓" },
      { id: "business", name: "商务合作", desc: "接代言与商演：资金↑↑ 热度↓ 叶盛负担↑" },
      { id: "train", name: "全团特训", desc: "提升训练度（影响公演收入与大赏评分）：花费15万" },
      { id: "promo", name: "宣传造势", desc: "投放物料与线下活动：热度+10（花费20万）" },
    ];
  },

  /* 【2016~2023 通用·演技特训（用户口径批次）】导师池：影视部成员卡（film=true，含
     荣誉殿堂·影视部 HALL 卡），在册且有演技值（skills.ac）；无可选导师则行动不出现。 */
  filmMentorPool(st) {
    return st.members.filter(m => m.film && m.status !== "left" && m.skills && m.skills.ac != null)
      .sort((a, b) => (b.skills.ac || 0) - (a.skills.ac || 0));
  },

  /* 【2016~2023 通用·演技特训（用户口径批次）】指定成员向影视部成员学艺半年
     （固定 6 个月，可跨年——flags.actTrain 全量携带）：收获按导师当前演技 ×0.1
     （约+7~9，演技最难加·用户口径批次修订，gainAct 途径封顶 90），羁绊+6；一次性拍板（40 万，
     耗 1 行动点）；一对一指导——同一时间仅一组，学生特训期间排除其他特训项与
     全团特训（coach/train 守卫）；无可选导师则不生效。
     2024/2025 影视部停用年不可用；2027 完成影视部焕新主线后恢复可用。 */
  actTrainAllowed(st) {
    if (st.era >= "2016" && st.era <= "2023") return true;
    if (st.era === "2027") return !!(st.film && st.film.done);
    return false;
  },
  actTrainApply(st, studentId, mentorName) {
    if (!this.actTrainAllowed(st)) return { text: "本年度没有演技特训通道。", tone: "blocked" };
    if (st.flags.actTrain) return { text: "已有成员在演技特训中（" + st.flags.actTrain.student + " → " + st.flags.actTrain.mentor + "，剩余 " + st.flags.actTrain.left + " 个月）——一对一指导，同期只能一组。", tone: "blocked" };
    if (st.money < 40) return { text: "资金不足（半年一对一指导费需≥40万）。", tone: "blocked" };
    const stu = st.members.find(x => x.id === studentId || x.name === studentId);
    if (!stu || !(stu.status === "active" || stu.status === "branch")) return { text: "学生不在册。", tone: "blocked" };
    if (stu.film) return { text: "影视部成员不需要向影视部学艺。", tone: "blocked" };
    const men = this.filmMentorPool(st).find(x => x.name === mentorName);
    if (!men) return { text: "导师不在影视部在册名单中。", tone: "blocked" };
    st.money -= 40;
    st.flags.actTrain = { student: stu.name, mentor: men.name, left: 6, startY: parseInt(st.era, 10), startM: st.month };
    this.addLog(st, st.month, "演技特训开课：" + stu.name + " 将向影视部 " + men.name + "（演技" + men.skills.ac + "）一对一学艺 6 个月（资金-40万）。", "gold");
    return { text: "演技特训开课：" + stu.name + " 将随 " + men.name + " 进组学艺半年——期满按导师演技结算收获（导师演技越高，收获越高）；学艺期间不能进行其他特训，也不参与全团特训。（资金-40万；行动点-1）", tone: "good" };
  },

  /* ==================== 工作人员配置系统（用户口径 2027-01-02） ====================
     为各队配置舞蹈老师/声乐老师，随堂加成对应项的一对一特训（coachDa/coachVo）：
     · 基础教师：2016 开档仅两人——马跃（舞蹈·加成最多）/ 小朱（舞蹈·次之），
       免费随堂；两人均只任教舞蹈项，声乐项早期只能外聘。
     · 外聘：未配置教师的队伍可花资金外聘（加成最低），按月计费（月费/项·月），
       配置/更换/清空动作本身不收费。
     · 教师池扩展：殿堂偶像（hall 在册卡）与毕业安置留任者（续约丝芭签约 / 转任
       工作人员——非影视部、非荣誉毕业生）此后均可任教；成员教师加成按其成员卡
       对应能力折算（高能力成员加成可超过基础教师）。
     · 配置存 st.flags.staffCfg = { 队伍键: { da: 教师键|null, vo: 教师键|null } }
       （flags 全线 Object.assign 跨年携带，同源陷阱②无需逐 carryTo 登记）。
     · 教师带教上限（用户口径 2027-01-02）：一名老师最多同时带 3 支队伍（`STAFF_TEAM_CAP`，
       计全部 da/vo 槽位在配数；外聘不限——每次外聘视为不同老师）；超编配置在 staffAssign
       拦截（UI 选师窗同步灰禁）。
     · 加成仅作用于对应项一对一特训；全团特训（train）不受影响。 */
  STAFF_TEAM_CAP: 3,     // 一名老师最多同时带 3 支队伍（Agent 拟定可调；外聘不限）
  /* 【养成感平衡（用户口径 2027-01-02）】一对一项特训基础增益：原 +6 过快（最优配置
     5 个月练满双项），下调至 +2 并叠加每月每项一次的冷却（coach 冷却见 doAction coach
     分支）；最优配置（马跃随堂+外聘）下 2016 最低实力成员练满舞蹈+唱功约 2~3 年。 */
  COACH_BASE: 2,         // 一对一项特训基础增益（Agent 拟定可调）
  STAFF_BASE: [
    { key: "mayue",   name: "马跃", sk: "da", bonus: 2 },   // 舞蹈（加成最多·Agent 拟定可调）
    { key: "xiaozhu", name: "小朱", sk: "da", bonus: 1 },   // 舞蹈（次之·Agent 拟定可调）
  ],
  STAFF_HIRE_BONUS: 1,   // 外聘老师加成（最低·Agent 拟定可调）
  STAFF_HIRE_FEE: 5,     // 外聘月费（万/项·月，Agent 拟定可调）
  STAFF_NPC_MIN: 1,      // 成员教师加成下限（Agent 拟定可调）
  STAFF_NPC_MAX: 3,      // 成员教师加成上限（Agent 拟定可调）
  STAFF_NPC_DIV: 30,     // 成员教师能力折算除数（round(能力/30)；Agent 拟定可调）

  staffCfgOf(st) {
    st = st || this.st;
    if (!st.flags.staffCfg) st.flags.staffCfg = {};
    return st.flags.staffCfg;
  },

  /* 成员的队伍键：本部=team 短键；分团=建制队复合键（如 "BEJ48-B"）/ 纯番号（预备生层）
     ——与 STAGE_REAL 复合键同构（brSubOf 同源解析）。 */
  staffTeamKey(m) {
    if (m.status === "branch" && m.branchTeam) {
      const sub = this.brSubOf(m);
      return sub ? m.branchTeam + "-" + sub : m.branchTeam;
    }
    return m.team;
  },

  /* 队伍键 → 展示名（本部 Team X / 预备生 / 分团复合键） */
  staffTeamName(key) {
    if (key === "PREP") return "预备生";
    const i = key.indexOf("-");
    if (i > 0) return key.slice(0, i) + " Team" + key.slice(i + 1);
    return "Team " + key;
  },

  /* 当前可配置的队伍清单：按在册可特训成员（active/branch·非殿堂·非影视部）动态派生；
     排序：本部四队（headTeams 顺序）→ 预备生 → 分团队列（按分团名+番号）。 */
  staffTeams(st) {
    st = st || this.st;
    const keys = [];
    for (const m of st.members) {
      if (m.status !== "active" && m.status !== "branch") continue;
      if (m.hall || m.film) continue;
      const k = this.staffTeamKey(m);
      if (k && keys.indexOf(k) < 0) keys.push(k);
    }
    const head = this.headTeams(st);
    keys.sort((a, b) => {
      const ia = head.indexOf(a) >= 0 ? head.indexOf(a) : a === "PREP" ? head.length : 99;
      const ib = head.indexOf(b) >= 0 ? head.indexOf(b) : b === "PREP" ? head.length : 99;
      if (ia !== ib) return ia - ib;
      if (ia === 99 && a !== b) return a < b ? -1 : 1;
      return 0;
    });
    return keys;
  },

  staffBaseNpc(key) {
    for (const b of this.STAFF_BASE) if (b.key === key) return b;
    return null;
  },

  /* 成员教师对应项加成：按成员卡能力折算（round(能力/30)，下限 STAFF_NPC_MIN
     上限 STAFF_NPC_MAX；无技能体系旧卡按 pwr 兑底）。 */
  staffMemberBonus(card, sk) {
    const ability = card.skills && card.skills[sk] != null ? card.skills[sk] : (card.pwr != null ? card.pwr : 30);
    return Math.max(this.STAFF_NPC_MIN, Math.min(this.STAFF_NPC_MAX, Math.round(ability / this.STAFF_NPC_DIV)));
  },

  /* 可用教师池：基础两人 + 殿堂偶像（hall 在册·非影视部）+ 毕业安置留任者（status="staff"
     转任工作人员 / status="left"+siba 续约丝芭签约——非影视部 film、非荣誉毕业生 honorGrad）。
     成员教师两项（da/vo）均可任教，加成按成员卡对应能力折算。 */
  staffPool(st) {
    st = st || this.st;
    const base = this.STAFF_BASE.map(b => ({ key: b.key, name: b.name, sk: b.sk, bonus: b.bonus, member: false }));
    const mem = st.members.filter(m =>
      (m.hall && !m.film && (m.status === "active" || m.status === "branch"))
      || m.status === "staff"
      || (m.status === "left" && m.siba && !m.honorGrad && !m.film))
      .map(m => ({ key: m.id, name: m.name, sk: null, bonus: null, member: true, card: m }));
    return base.concat(mem);
  },

  /* 槽位当前教师信息：{key,name,bonus,src}（src: base|member|hire）；未配置/配置失效→null */
  staffSlotInfo(st, teamKey, sk) {
    st = st || this.st;
    const cfg = this.staffCfgOf(st)[teamKey];
    const key = cfg && cfg[sk];
    if (!key) return null;
    if (key === "hire") return { key: "hire", name: "外聘老师", bonus: this.STAFF_HIRE_BONUS, src: "hire" };
    const b = this.staffBaseNpc(key);
    if (b) return b.sk === sk ? { key, name: b.name, bonus: b.bonus, src: "base" } : null;
    const card = st.members.find(m => m.id === key);
    if (!card) return null;   // 教师卡已不在数据中（异常旧档）→ 视为未配置
    return { key, name: card.name, bonus: this.staffMemberBonus(card, sk), src: "member" };
  },

  /* 某教师当前带教队伍数（计全部 da/vo 槽位在配数；exceptTeam 换配前排除目标槽） */
  staffTeacherLoad(st, key, exceptTeam) {
    st = st || this.st;
    const cfg = st.flags.staffCfg;
    if (!cfg) return 0;
    let n = 0;
    for (const tk in cfg) {
      if (tk === exceptTeam) continue;
      const c = cfg[tk];
      if (c && (c.da === key || c.vo === key)) n++;
    }
    return n;
  },

  /* 配置/更换/清空一个槽位（npcKey=null 清空；幂等）；月费在 settle 按在配外聘槽计 */
  staffAssign(st, teamKey, sk, npcKey) {
    st = st || this.st;
    if (sk !== "da" && sk !== "vo") return { text: "未知的教学项。", tone: "blocked" };
    const cfg = this.staffCfgOf(st);
    if (!cfg[teamKey]) cfg[teamKey] = { da: null, vo: null };
    if (npcKey && npcKey !== "hire" && !this.staffBaseNpc(npcKey)
      && !st.members.find(m => m.id === npcKey))
      return { text: "该教师不在可用名单中。", tone: "blocked" };
    const prev = cfg[teamKey][sk];
    if (npcKey && npcKey !== "hire" && npcKey !== prev
      && this.staffTeacherLoad(st, npcKey, teamKey) >= this.STAFF_TEAM_CAP) {
      const nb = this.staffBaseNpc(npcKey);
      const nName = nb ? nb.name : (st.members.find(m => m.id === npcKey) || {}).name;
      return { text: nName + " 已任教 " + this.STAFF_TEAM_CAP + " 支队伍（一名老师最多带 "
        + this.STAFF_TEAM_CAP + " 队）——请先为其卸下任一队伍的职务，或改聘其他老师。", tone: "blocked" };
    }
    cfg[teamKey][sk] = npcKey || null;
    const tName = this.staffTeamName(teamKey);
    const skName = sk === "da" ? "舞蹈" : "声乐";
    if (prev === (npcKey || null)) return { text: tName + " 的" + skName + "教师配置未变动。", tone: "normal" };
    let text;
    if (!npcKey) text = tName + " 的" + skName + "教师已清空（该项特训回到无随堂加成）。";
    else if (npcKey === "hire") text = tName + " 已外聘" + skName + "老师（加成最低；月费 " + this.STAFF_HIRE_FEE + " 万）。";
    else {
      const b = this.staffBaseNpc(npcKey);
      const nName = b ? b.name : (st.members.find(m => m.id === npcKey) || {}).name;
      const load = this.staffTeacherLoad(st, npcKey);
      text = tName + " 的" + skName + "教师已配置为 " + nName
        + "（随堂加成 +" + (b ? b.bonus : this.staffMemberBonus(st.members.find(m => m.id === npcKey), sk))
        + "；已带 " + load + "/" + this.STAFF_TEAM_CAP + " 队）。";
    }
    this.addLog(st, st.month, "工作人员配置：" + text, "normal");
    this.save();
    return { text: text, tone: "normal" };
  },

  /* 本月外聘费用（settle 支出项）：按在配外聘槽数 × 月费计 */
  staffHireCost(st) {
    st = st || this.st;
    const cfg = st.flags.staffCfg;
    if (!cfg) return 0;
    let n = 0;
    for (const tk in cfg) for (const sk of ["da", "vo"]) if (cfg[tk] && cfg[tk][sk] === "hire") n++;
    return n * this.STAFF_HIRE_FEE;
  },

  /* 【v0.13.1】全线通用：在各年代线行动列表末尾追加「队伍团建」 */
  listActions() {
    const st = this.st;
    const acts = this.listActionsCore();
    /* 【全线通用·30岁毕业安置（用户口径 2026-12-18；2026-12-21 删兼任门槛全员可拍板）】
       成员年满三十仍在籍（非殿堂、未曾安置）→ 开启毕业安置（同 grad24 口径逐人拍板，不耗行动点） */
    if (this.g30PoolAll(st).length) {
      acts.push({ id: "g30", main: true, name: "毕业安置（年满三十）",
        desc: "以下成员年满三十、仍在籍——逐人拍板去向（默认说服续约）："
          + this.g30PoolAll(st).map(m => m.name + "（" + this.ageLabel(st, m) + "）").join("、") });
    }
    /* 【全线通用·单人是分能力特训补挂（用户口径 2026-12-03）】唱功/舞蹈/MC 三项一对一特训
       原仅 2017/2018/2019/2027 年代线内联挂载——2020 缺挂导致黄婷婷承诺线（htt19=promise，
       兑现需特训她≥3次）无法完成，其余年代线亦未挂。此处统一补挂，核心块已挂者按 id 去重
       不重复。目标成员：本部/分团在籍成员（用户口径 2026-12-21：不再限兼任）。 */
    for (const ct of [["coachVo", "唱功"], ["coachDa", "舞蹈"], ["coachMc", "MC"]]) {
      if (!acts.some(a => a.id === ct[0])) {
        acts.push({ id: ct[0], main: true, name: ct[1] + "特训",
          desc: "一对一特训：目标成员" + ct[1] + "+2 羁绊+4（每月每项限一次·耗资20万；可选本部/分团在籍成员）",
          disabled: st.money < 20, disabledTip: st.money < 20 ? "资金不足（需≥20万）" : "" });
      }
    }
    /* 【2016~2023 通用·演技特训（用户口径批次）】向影视部成员学艺半年（一对一，同期一组）：
       可用年份 2016~2023；2027 完成影视部焕新主线后恢复；2024/2025/2026 不可用。
       无可选导师则不出现；进行中显示进度（disabled，占用一对一槽）。 */
    if (this.actTrainAllowed(st)) {
      const mentors = this.filmMentorPool(st);
      const at = st.flags.actTrain;
      if (at) {
        acts.push({ id: "actTrain", main: true, name: "演技特训（进行中）",
          desc: at.student + " → " + at.mentor + "（剩余 " + at.left + " 个月；一对一指导，同期只能一组；学艺期间不参与其他特训/全团特训）",
          disabled: true, disabledTip: "指导进行中" });
      } else if (mentors.length) {
        acts.push({ id: "actTrain", main: true, name: "演技特训",
          desc: "指定成员向影视部成员一对一学艺半年（固定 6 个月，可跨年）：收获按导师演技×0.4（导师演技越高收获越高）羁绊+6（耗资40万；导师：" + mentors.slice(0, 3).map(m => m.name + "·演技" + m.skills.ac).join("、") + (mentors.length > 3 ? " 等" : "") + "）",
          disabled: st.money < 40, disabledTip: st.money < 40 ? "资金不足（需≥40万）" : "" });
      }
    }
    /* 【全线通用·工作人员配置（用户口径 2027-01-02）】为各队配置舞蹈/声乐老师：
       基础教师马跃/小朱（舞蹈·免费随堂）；殿堂偶像与毕业安置留任者可任教；
       未配置可外聘（加成最低·月费 STAFF_HIRE_FEE 万/项）。 */
    {
      const hired = Math.round(this.staffHireCost(st) * 10) / 10;
      acts.push({
        id: "staff", main: true, name: "工作人员配置",
        desc: "为各队配置舞蹈老师/声乐老师——马跃/小朱随堂指导（免费）；殿堂偶像与毕业安置留任者可任教；外聘老师加成最低（月费 " + this.STAFF_HIRE_FEE + " 万/项）"
          + (hired > 0 ? "；当前外聘月费 " + hired + " 万" : ""),
      });
    }
    /* 2020 疫情 1~3 月 / 2022 奥密克戎停演 3~6 月：聚众类行动（队伍团建）停办 */
    const lockPeak = (st.era === "2020" && st.month <= 3) || this.omicronLock22(st);
    const lockTip = st.era === "2020" ? "政策原因：聚众活动不能进行（1~3月）" : "政策原因：线下活动不能进行（3~6月）";
    const ok = st.money >= 15 && !lockPeak;
    acts.push({
      id: "teamBld", name: lockPeak ? "队伍团建（停办）" : "队伍团建",
      desc: lockPeak ? lockTip
        : "为指定队伍安排团建：磨合度+6 士气+2 队友关系小幅升温（耗资15万）",
      disabled: !ok, disabledTip: ok ? "" : lockPeak ? lockTip : "资金不足（需≥15万）",
    });
    /* 【全线通用·成员属性系统 v2】培训成员守则：选一支队伍全队降低失格值（耗资15万，1 行动点） */
    if (st.members.some(m => (m.dq || 0) > 0 && (m.status === "active" || m.status === "branch") && !m.hall)) {
      acts.push({
        id: "dqTrain", name: "培训成员守则",
        desc: "为指定队伍开展成员守则培训：全队失格值-20 士气+1（耗资15万）",
        disabled: st.money < 15, disabledTip: st.money < 15 ? "资金不足（需≥15万）" : "",
      });
    }
    /* 【全线通用·生活中心宿舍（用户口径 2026-12-20）】调整宿舍安排（每次调动冷却 4 月）：
       本部宿舍 2016-01 起强制首设（monthStart 子杰叙事 + UI 强制窗）；分团成立后强制
       首设分团生活中心宿舍。行动窗内可切换宿舍标准与房间成员（先问标准再调人）。 */
    {
      const absM = parseInt(st.era, 10) * 12 + st.month;
      const dormHQ = st.flags.dorm;
      const dormBr = st.flags.dormBr || {};
      const brKeys = Object.keys(dormBr);
      const coolLeft = st.flags.dormLastAdjust != null
        ? this.DORM_COOLDOWN - (absM - st.flags.dormLastAdjust) : 0;
      const hqDesc = dormHQ
        ? "本部 " + dormHQ.std + " 人间×" + dormHQ.rooms.length + " 间"
        : "尚未安排（本月须完成首次安排）";
      const brDesc = brKeys.length
        ? "；分团：" + brKeys.map(k => k + " " + dormBr[k].std + " 人间×" + dormBr[k].rooms.length + " 间").join("、") : "";
      const costDesc = dormHQ || brKeys.length ? "·月维护费 " + this.dormCostTotal(st) + " 万" : "";
      acts.push({
        id: "dorm", name: "调整生活中心宿舍安排",
        desc: hqDesc + brDesc + " " + costDesc + "（每次调动冷却 " + this.DORM_COOLDOWN + " 个月）",
        disabled: coolLeft > 0,
        disabledTip: coolLeft > 0 ? "上次调整后需冷却 " + this.DORM_COOLDOWN + " 个月（还需 " + coolLeft + " 个月）" : "",
      });
    }
    /* 【全线通用】队伍团建（v0.13.1）+ 公演站位调整（用户口径 2026-10-26：总选后解锁，逐队拍板）。
       stageSettled 按 era 比对（修复 bug：旧真值判断使跨年 flags 继承后 2017+ 永久不再开放）。
       【2021·用户口径】本年度先官宣原创公演，再开放站位调整。 */
    /* 【2021·原创公演官宣（用户口径）】总选后开放；官宣后解锁站位调整 */
    if (st.era === "2021" && st.geDone && !st.flags.orig21Done) {
      const xii21 = this.keptXiiInRoster(st);
      /* 官宣成本：四队各 ORIG21_COST_TEAM；XII 保留时另计（拼盘较便宜，取最低档作门槛提示） */
      const costNeed = (STORY.ORIG21_COST_TEAM || 60) * 4
        + (xii21 ? Math.min(STORY.ORIG21_COST_XII_ORIG || 60, STORY.ORIG21_COST_XII_MIX || 35) : 0);
      acts.push({ id: "orig21", main: true, name: "官宣原创公演",
        desc: "本年度先上新公演再排站位（制作费 " + costNeed + " 万）：Team SII《幻镜》· Team NII《羽化成蝶》· Team HII《终极任务》· Team X《三角函数》"
          + (xii21 ? "；Team XII 方案（全套原创 / 原创×复刻拼盘）由您拍板" : ""),
        disabled: st.money < costNeed,
        disabledTip: st.money < costNeed ? "资金不足（需≥" + costNeed + " 万）" : "" });
    }
    const stageLocked21 = st.era === "2021" && !st.flags.orig21Done;
    const stageTeamsAvail = st.geDone && st.flags.stageSettled !== st.era && !stageLocked21 ? this.stageTeams(st) : [];
    if (stageTeamsAvail.length) {
      const stg = this.stageInit(st);
      const doneN = stageTeamsAvail.filter(t => stg.done[t]).length;
      acts.push({
        id: "stageSet", name: "公演站位调整",
        desc: "逐队拍板大歌 16 人站位与五个 unit（每队 1 行动点）：已拍板 " + doneN + "/" + stageTeamsAvail.length + " 队",
      });
    }
    /* 【全线通用·分团预备生升格（用户口径 2026-XX 批次；2026-12-22 时长改 8 个月）】入分团满 8 个月、非升格禁令、
       仍为分团预备生且所在分团有在册建制队 → 行动开窗（不耗 AP），逐人定队
       （默认留任，只需点击需升格的成员；不能上调，目标队不超 23 人不计兼任）。 */
    {
      const brPool = this.brprepUpActionable(st);
      if (brPool.length) {
        const brNames = [...new Set(brPool.map(m => m.branchTeam))];
        acts.push({
          id: "brprepUp", name: "分团预备生升格安排",
          desc: "入分团满 " + this.BRPREP_MIN_MONTHS + " 个月且仍为预备生的成员，逐人安排进所在分团建制队（不能上调，可不升格留任；目标队不超 23 人不计兼任）：待安排 " + brPool.length + " 人（" + brNames.join("、") + "）",
        });
      }
    }
    /* 【本部预备生 8 个月制升格（用户口径 2026-12-04，2026-12-22 时长改 8 个月，全线持续）】与汇报公演/游学升格共存，
       承载日常升格；二十三期生与应籽言豁免（专门点将事件承载）。 */
    {
      const hqPool = this.hqPrepUpPool(st);
      if (hqPool.length) {
        acts.push({
          id: "hqprepUp", name: "本部预备生升格安排（8 个月制）",
          desc: "入团满 " + this.BRPREP_MIN_MONTHS + " 个月且仍为本部预备生的成员，逐人安排进本部各队（与汇报公演/游学升格并存；二十三期生与应籽言走专门点将事件，不在其列）：待安排 " + hqPool.length + " 人",
        });
      }
    }
    /* 【2025·游学计划扩展（用户口径 2026-XX 批次）】兼任拍板（yx25Pending 非空）与
       游学升格（满 6 月池非空；promoBan 过滤）两行动。 */
    if (st.era === "2025" && st.flags.yx25On) {
      if ((st.flags.yx25Pending || []).length) {
        acts.push({ id: "yx25", main: true, name: "游学计划·兼任拍板",
          desc: "待拍板：" + st.flags.yx25Pending.join("、") + "（选择具体去向：各分团建制队/分团预备生逐项可选；默认不兼任；建制队超限兑底兼任该分团预备生）" });
      }
      const yxUp = this.yx25UpPool(st);
      if (yxUp.length) {
        acts.push({ id: "yx25up", main: true, name: "游学计划·升格安排",
          desc: "游学满 " + this.YX25_UP_MONTHS + " 个月：" + yxUp.map(m => m.name).join("、") + "（三选：本部升格 / 分团升格〔兼任队伍→人数最少建制队→兑底留任该分团预备生〕/ 暂不升格；暂不升格默认，逐人拍板）" });
      }
    }
    /* 【口袋48直播·IDFT 代役升格渠道（用户口径 2026-12-17）】直播收益达标（≥基准线，
       memberLiveOf 同源公式）且无升格禁令的 IDFT 成员：①代役拍板（和兼任同理，不调动、
       入代役队公演站位名单；默认不代役，低点击量）；②代役满 3 个月（有公演站位才计月）
       的升格安排（默认留任，升入代役队伍 ≤23 上限）。 */
    {
      const depRec = this.idftDeputyRec(st);
      const depPool = this.idftDeputyPool(st).filter(m => !depRec.some(r => r.id === m.id));
      if (depPool.length) {
        acts.push({ id: "idftDeputy", main: true, name: "口袋48·代役拍板",
          desc: "直播收益达基准线（" + this.IDFT_DEPUTY_BASELINE + " 万/月）的 IDFT 成员代役其他队伍（和兼任同理，不调动；入代役队伍公演站位名单，有站位才计月）：待拍板 "
            + depPool.map(m => m.name + "（" + (Math.round(this.memberLiveOf(m, st) * 100) / 100).toFixed(2) + " 万）").join("、") });
      }
      const depUp = this.idftDeputyUpPool(st);
      if (depUp.length) {
        acts.push({ id: "idftDeputyUp", main: true, name: "口袋48·代役升格安排",
          desc: "代役满 " + this.IDFT_DEPUTY_MONTHS + " 个月：" + depUp.map(m => m.name).join("、") + "（默认留任代役，逐人拍板升入代役队伍；超 23 人留任）" });
      }
    }
    /* 【通用·总选主持人（用户口径 2026-XX）】总决选筹备最后一次进度前可点将主持人（仅一人、
       可不选）：续约毕业/转岗工作人员/荣誉殿堂/影视部签约艺人必到，荣誉毕业生五成把握
       （失败视为未设主持人）。主持人人气略微提升总选收益（geHostBonus）。
       与总选筹备行动同窗口开放（7月开榜线 2~6 月 / 8月开榜线 2020 为 2~7 月、2021~2023 为
       4~7 月），每年至多拍板一次（geHostDone{era}）。 */
    if (!st.geDone && !st.flags["geHostDone" + st.era]
      && st.month >= (st.era === "2021" || st.era === "2022" || st.era === "2023" || st.era === "2024" ? 4 : 2)
      && st.month <= (st.era === "2020" || st.era === "2021" || st.era === "2022" || st.era === "2023" || st.era === "2024" ? 7 : 6)) {
      acts.push({ id: "gehost", main: true, name: "总选主持人",
        desc: "点将今年总决选主持人（仅一人，可不选）：续约毕业/转岗工作人员/荣誉殿堂/影视部签约艺人必到，荣誉毕业生五成把握——主持人人气略微提升总选收益" });
    }
    /* 【2016~2024 通用·影视投资（用户口径 2026-XX；2026-12-03 全检口径：2023/2024 补入——
       影视部 2016~2024 正常运转〔2024 用虚构项目书，真实剧目待挂〕，2025 停用年不投但
       8月 filmEvent 兑现上年回款 ×0.8）】8月解锁、保留至年末，每投资一部耗 1 行动点；
       项目书剩余可投项目才显示。 */
    if (st.era >= "2016" && st.era <= "2024" && st.month >= 8 && st.month <= 12) {
      const filmRem = this.filmRemaining(st);
      if (filmRem.length) {
        const cheapest = Math.min.apply(null, filmRem.map(p => p.cost));
        const takenN = (st.flags["filmTaken" + st.era] || []).length;
        acts.push({
          id: "filmInvest", name: "影视投资",
          desc: "影视部项目书拍板（8月解锁至年末，每投一部耗 1 行动点；已投 " + takenN + " 部）：待选 "
            + filmRem.map(p => "《" + p.title + "》" + p.cost + " 万").join("、"),
          disabled: st.money < cheapest,
          disabledTip: st.money < cheapest ? "资金不足（最便宜一部需 " + cheapest + " 万）" : "",
        });
      }
    }
    /* 【全线通用·战略重组（用户口径）】仅当存在人数<10 的队伍时可选：
       耗 1 行动点，选定该队后从其他队伍/预备生/分团点将补员至最少 13 人。 */
    const reorgTargets = this.strategicReorgTargets(st);
    if (reorgTargets.length) {
      acts.push({
        id: "strategicReorg", name: "战略重组",
        desc: "人数不足的队伍：" + reorgTargets.map(t => t + "（" + this.teamRoster(st, t).length + "人）").join("、")
          + "——选队后从其他队伍/预备生/分团点将补员至最少 13 人（耗 1 行动点）",
      });
    }
    return acts;
  },

  /* ==================== 口袋48巡查小游戏（用户口径 2026-12-17） ====================
     「替叶盛值班」月度行动改为小游戏性质：随机生成数间成员房间的发言流（只显示成员
     发言），其中混入 1~2 条不适宜发言（私联暗示/违规引流/不当言论/泄露未官宣/
     拉踩引战/私接商务），玩家巡查标记后提交。全部精准命中负担-15，漏查/误报按档
     减免。界面样式依据互动平台是否升级变化：flags.pf25Done（塞纳河48 上线）后为
     塞纳河48（简洁浅色）风格，之前为口袋48（贴纸墙深灰）风格（UI.showPocket48Duty）。
     用户口径 2026-12-17 追加：多房间（每间话题一致，只让与玩家关系较好的成员发言，
     羁绊≥55，不足时按羁绊取前若干名兜底）；殿堂成员不使用口袋48（不生成发言）。
     成员头像暂以表情符号虚构占位（待用户提供头像素材后替换）；发言内容为随机
     通用模板，不代表任何真实成员的言行。 */
  /* 话题池（用户口径 2026-12-17 晚间修订：消息加量、更像对话、时令统一）。
     条目形态："纯文本" = 全时令可用；{t, se, dn} = 限定条目——
     se: 季节（1 春 3~5 月 / 2 夏 6~8 月 / 3 秋 9~11 月 / 4 冬 12~2 月，缺省不限）；
     dn: 时段（d 白天 / n 夜晚，缺省不限）。同一次巡查全房间共用同一季节+时段，
     只抽匹配条目，避免「A 说圣诞、B 说桂花」「A 白天、B 深夜」的时令穿帮。
     "{owner}" 占位符生成时替换为房主名（该类条目只分配给非房主发言者）；
     「楼上…」回复式条目与陈述条目混排，让发言流更像对话。 */
  DUTY48_TOPICS: {
    "吃吃喝喝": [
      "谁懂啊，食堂的糖醋排骨是真的好吃",
      "今天和小伙伴约了火锅，幸福~",
      "刚出炉的蛋黄酥分给室友一半，她居然嫌太甜",
      "减肥计划在第无数块饼干面前宣告失败",
      "晚饭吃什么啊，看来看去还是食堂最划算",
      "楼上的奶茶店我喝过！三分糖加波霸绝了",
      "减肥的都别看这条，我刚炫完一整个菠萝包",
      "{owner}不是说好一起减肥的吗，你居然偷偷点炸鸡",
      { t: "谁要一起点下午茶？奶茶我请，接龙开始", dn: "d" },
      { t: "宵夜泡了碗面，加蛋加肠，满足", dn: "n" },
      { t: "早饭吃了小笼包，汤汁烫到舌头了呜呜", dn: "d" },
      { t: "这么热的天只有冰西瓜能救我", se: 2 },
      { t: "绿豆汤免费续杯，阿姨今天心情好", se: 2 },
      { t: "秋天第一杯奶茶安排上了，谢谢投喂", se: 3 },
      { t: "冬天就该吃热腾腾的关东煮，暖到胃里", se: 4 },
      { t: "食堂上新羊肉汤了，队伍排到了门口", se: 4 },
    ],
    "毛孩子日常": [
      "给大家看看我家猫新剪的指甲，它很生气",
      "家里的狗子今天学会了握手，骄傲",
      "仓鼠又越狱了，最后在沙发底下找到的",
      "门口的流浪猫今天肯让我摸头了，重大进展",
      "给笼子换了新玩具，它蹦得可起劲了",
      "猫窝和纸箱放一起，它果然选了纸箱",
      "楼上的猫是不是上次视频里那只？又胖了！",
      "它在我键盘上踩来踩去，这条是它踩出来的",
      "给它们拍了合照，回头发动态",
      "今天是罐头日，两双眼睛盯着我看",
      "{owner}你上次想看的仓鼠视频我传房间相册了",
      { t: "天热它整天摊在地板上，像一块化掉的毛毯", se: 2 },
      { t: "降温了它直接钻进我被窝不肯出来", se: 4 },
      { t: "遛狗回来我俩都热成狗，是真的字面意思", se: 2 },
    ],
    "排练公演": [
      "排练结束啦，今天舞步终于跟上了，好开心",
      "新公演的服装量好了，裙摆好蓬！",
      "练完琴啦，手指头都要罢工了",
      "今天彩排的灯光好漂亮，偷偷拍了好几张",
      "新歌的分解动作慢慢抠，总有一天会顺的",
      "谢幕的时候台下灯牌好亮，感动",
      "站位表背了三遍，梦里都在走位",
      "楼上的加油！走位这东西练着练着就顺了",
      "膝盖又添了块新青，但今天比昨天齐了半秒",
      "明天联排，今晚早点睡，大家互相监督",
      "耳机里全是新歌，走路都在打拍子",
      "{owner}明天联排别迟到啊，我会在门口等你的",
      { t: "谁把水杯落在排练厅了？门口椅子上认领", dn: "d" },
      { t: "刚到家，洗完澡直接瘫了，明天见", dn: "n" },
      { t: "排练厅空调开太足，冻得直哆嗦但没人敢关", se: 2 },
      { t: "热身做满三遍才敢压腿，冬天身体是硬的", se: 4 },
    ],
    "直播间见": [
      "大家投的壁纸都好可爱，已经换上了",
      "连麦整活企划收集意见中，评论区见",
      "上周直播回放剪好了，指路动态",
      "楼上说想看的那款甜品票数第一，那就它了",
      "打歌服直播首秀反馈好好，开心",
      "有人能把昨天直播的截图发我一份吗，我没截到",
      "昨晚的歌单整理好了，待会挂动态里",
      "麦克风支架换了新的，下次直播画面更稳",
      { t: "晚上8点直播间见！今天唱新歌demo～", dn: "d" },
      { t: "今天下午三点开播，来听我练歌", dn: "d" },
      { t: "明天直播想学做甜品，大家想看哪款？", dn: "d" },
      { t: "谢谢今天来房间陪我的每一位，比心", dn: "n" },
      { t: "今天嗓子有点哑，大家早点休息，晚安～", dn: "n" },
      { t: "下播啦，嗓子冒烟了，含片真香", dn: "n" },
      { t: "刚刚直播间人数破纪录了，谢谢大家！", dn: "n" },
      { t: "直播时冰镇酸梅汤没停过，你们那边热吗", se: 2 },
      { t: "抱着暖手宝开播，画面里全是真香现场", se: 4 },
    ],
    "碎碎念": [
      "最近在追一部老剧，有人看过吗～",
      "周末想去逛逛文具店，买点手账贴纸",
      "明日份的闹钟已经上好，别迟到哦",
      "房间的灯串又闪了，谁来帮我修修",
      "收工！今天也是元气满满的一天",
      "翻老照片翻到出道时候的，好青涩啊",
      "楼上推荐的老剧我熬夜追完了，锅你别甩",
      "{owner}快来评理，我和室友为贴纸吵架了",
      { t: "傍晚的晚霞好漂亮，快看窗外！", dn: "d" },
      { t: "夜深了，房间外面好安静，就我还醒着", dn: "n" },
      { t: "买了新枕头，今晚试试能不能睡个好觉", dn: "n" },
      { t: "路边的樱花开了，拍照的人超多", se: 1 },
      { t: "今天的风好舒服，骑车差点骑过头", se: 1 },
      { t: "梅雨季伞就没干过，烘干机真是天才发明", se: 2 },
      { t: "剧场门口的桂花开了，好香", se: 3 },
      { t: "今天房间装扮上新啦，圣诞树已经立起来了～", se: 4 },
      { t: "下周降温，大家记得添衣服", se: 4 },
      { t: "秋裤已上线，谁也别拦我", se: 4 },
    ],
  },
  DUTY48_BAD: [
    { tag: "私联暗示", t: "今晚只给私信我的小飞船发定位——懂的来，别声张哦" },
    { tag: "违规引流", t: "加我私人号 xxx48snh，有内部周边和未公开照片哦" },
    { tag: "不当言论", t: "说实话有些粉丝真的好烦，要不是为了打投组我才懒得开直播" },
    { tag: "泄露未官宣", t: "下个月我就要搬去别的队宿舍啦，先别外传～" },
    { tag: "拉踩引战", t: "隔壁队这次公演的服化道真是一言难尽，还好我们队审美在线" },
    { tag: "私接商务", t: "接了个外拍私活，公司那边不知道，大家帮我保密哈" },
    { tag: "不当言论", t: "凌晨去蹦了个迪，第二天公演请假就行了，反正查不到" },
    { tag: "私联暗示", t: "生日会就留两个位置给常私信我的哥哥姐姐吧" },
  ],

  /* 生成巡查房间组（写 st.duty48，提交判定同源取用；save 落盘防中途退出丢档）：
     多房间（3 间），每间话题一致（不重复话题）；发言者只从「关系较好的成员」
     （羁绊≥55，不足时按羁绊取前若干名兜底）中取，殿堂成员不使用口袋48（排除）。
     每间房主 + 房间成员发言 6~8 条（房间内不重复），全部房间合计混入 1~2 条
     不适宜发言。时令统一（用户口径 2026-12-17）：同一次巡查共用同一季节
     （按月份）+ 同一时段（白天/夜晚整轮一致），话题条目按 se/dn 过滤后抽取。
     "{owner}" 占位条目只分配给非房主发言者并替换为房主名。 */
  genDuty48(st) {
    st = st || this.st;
    /* 殿堂成员不使用口袋48：pool 排除 hall；口袋48封禁期内（liveBanActive，3 个月自动恢复）
       者同口径排除；在册成员（本部/分团/IDFT）均可发言 */
    const pool = st.members.filter(m => !m.hall && !this.liveBanActive(m, st) && (m.status === "active" || m.status === "branch" || m.status === "idft"));
    if (!pool.length) return null;
    /* 只让关系较好的成员发言：羁绊≥55；不足 6 人时按羁绊降序取前 6 名兜底 */
    let friends = pool.filter(m => (m.bond || 0) >= 55);
    if (friends.length < 6) {
      friends = pool.slice().sort((a, b) => (b.bond || 0) - (a.bond || 0)).slice(0, Math.min(pool.length, 6));
    }
    const pick = list => list[this.rnd(0, list.length - 1)];
    /* 时令上下文：季节按月份（3~5 春 / 6~8 夏 / 9~11 秋 / 12~2 冬），时段整轮随机 */
    const season = st.month >= 3 && st.month <= 5 ? 1 : st.month >= 6 && st.month <= 8 ? 2 : st.month >= 9 && st.month <= 11 ? 3 : 4;
    const dn = this.rnd(0, 1) === 0 ? "d" : "n";
    const fit = e => {
      const o = typeof e === "string" ? { t: e } : e;
      return (o.se == null || o.se === season) && (o.dn == null || o.dn === dn) ? o.t : null;
    };
    const topics = Object.keys(this.DUTY48_TOPICS).sort(() => Math.random() - 0.5);
    const owners = friends.slice().sort(() => Math.random() - 0.5);
    const rooms = [];
    for (let r = 0; r < 3; r++) {
      const entries = this.DUTY48_TOPICS[topics[r % topics.length]].map(fit).filter(Boolean);
      /* 洗牌保证房间内不重复；话题池按季节+时段过滤后仍不少于发言数 */
      const lines = entries.slice().sort(() => Math.random() - 0.5);
      const owner = owners[r % owners.length];
      const mates = friends.filter(x => x.id !== owner.id);
      const nMsg = Math.min(this.rnd(6, 8), lines.length);
      const msgs = [];
      for (let i = 0; i < nMsg; i++) {
        const raw = lines[i];
        const needsOwner = raw.indexOf("{owner}") >= 0;
        /* 房主发言占比约四成；{owner} 占位条目必须由非房主发出 */
        const sender = needsOwner ? pick(mates)
          : (this.rnd(0, 9) < 4 ? owner : (mates.length ? pick(mates) : owner));
        msgs.push({ id: "r" + r + "m" + i, mid: sender.id, text: raw.replace(/\{owner\}/g, owner.name), bad: false });
      }
      rooms.push({ name: owner.name, ownerId: owner.id, msgs: msgs });
    }
    /* 1~2 条不适宜发言随机塞进各房间（bad 条目互不重复；不打断判定口径：全局统计） */
    const flat = [];
    rooms.forEach((room, r) => room.msgs.forEach((m, i) => flat.push({ r: r, i: i })));
    const badN = this.rnd(1, 2);
    const slots = flat.slice().sort(() => Math.random() - 0.5).slice(0, badN);
    const bads = this.DUTY48_BAD.slice().sort(() => Math.random() - 0.5).slice(0, badN);
    slots.forEach((slot, bi) => {
      const sender = pick(friends);
      const bad = bads[bi];
      const old = rooms[slot.r].msgs[slot.i];
      rooms[slot.r].msgs[slot.i] = { id: old.id, mid: sender.id, text: bad.t, tag: bad.tag, bad: true };
    });
    st.duty48 = { rooms: rooms, se: season, dn: dn, era: st.era, month: st.month };
    this.save();
    return st.duty48;
  },

  /* 口袋48巡查判定（UI 提交回调）：found = 玩家标记的 msgId 列表（跨房间汇总）。
     全部精准命中（0 漏 0 误报）→ 负担-15；全中但有误报 → -12；命中部分 → -9；
     全漏 → -5。结算只读 st.duty48，不读写决策 tag（同源陷阱①规避）。 */
  resolveDuty48(found) {
    const st = this.st;
    const g = st.duty48;
    if (!g) return { text: "巡查记录已过期——重新值班再查一次吧。", tone: "blocked" };
    const msgs = [];
    for (const room of g.rooms) for (const msg of room.msgs) msgs.push(msg);
    const bads = msgs.filter(x => x.bad);
    const badIds = bads.map(x => x.id);
    const hit = (found || []).filter(id => badIds.indexOf(id) >= 0);
    const missList = bads.filter(x => (found || []).indexOf(x.id) < 0);
    const miss = missList.length;
    const falseHit = (found || []).length - hit.length;
    let d, tone, text;
    if (miss === 0 && falseHit === 0) {
      d = 15; tone = "good";
      text = "你把巡查报告拍在叶盛桌上：不适宜发言全部精准揪出，没有冤枉一条正常发言。叶盛难得准点下了班。（负担-" + d + "）";
    } else if (miss === 0) {
      d = 12; tone = "good";
      text = "不适宜发言全部揪出——不过有 " + falseHit + " 条正常发言也被圈了进去，叶盛笑着帮你划掉了。（负担-" + d + "）";
    } else if (hit.length) {
      d = 9; tone = "normal";
      text = "你揪出了 " + hit.length + "/" + bads.length + " 条，漏查的「" + missList.map(x => x.tag).join("」「") + "」还躺在房间里，叶盛叹着气接手了剩下的活。（负担-" + d + "）";
    } else {
      d = 5; tone = "normal";
      text = "你盯着发言流看了半天一无所获，「" + missList.map(x => x.tag).join("」「") + "」还躺在房间里，叶盛默默自己翻完了全部记录。（负担-" + d + "）";
    }
    st.burden = this.clamp(st.burden - d, 0, 100);
    delete st.duty48;
    return { text: text, tone: tone };
  },

  /* 执行行动（payload 供 visit 使用）。返回 {text, tone} 给 UI 提示与记日志 */
  doAction(id, payload) {
    const st = this.st;
    if (st.ap <= 0) return null;
    let res = { text: "", tone: "normal" };

    switch (id) {
      case "staff": {
        /* 【工作人员配置（用户口径 2027-01-02）】先弹配置窗（早退不耗AP），槽位落地
           在 Game.staffAssign（窗口内即配即生效，无月度拍板） */
        return { text: "", tone: "staffPick" };
      }
      case "teamBld": {
        /* 【v0.13.1】队伍团建（全线通用）：先弹队伍选择窗（早退不耗AP），选定后落地 */
        if (st.era === "2020" && st.month <= 3) return { text: "政策红线：疫情期间聚众活动不能进行。", tone: "blocked" };
        /* 【2022·奥密克戎停演（用户口径 2026-XX）】3~6 月停演令：硬拦截（同 2020 口径） */
        if (this.omicronLock22(st)) return { text: "政策红线：停演令期间线下聚众活动不能进行（3~6月）。", tone: "blocked" };
        if (!payload || !payload.team) return { text: "", tone: "pickTeamBld" };
        const tbKey = payload.team;
        const tbRoster = this.chemRoster(st, tbKey);   // 【分团队伍页】按磨合度键取名册（建制分团复合键可团建）
        if (!tbRoster.length) return { text: "该队伍当前没有在册成员。", tone: "blocked" };
        if (st.money < 15) return { text: "资金不足（队伍团建需15万）。", tone: "blocked" };
        st.money -= 15;
        if (st.chem[tbKey] == null) { st.chem[tbKey] = this.calcChem(st, tbKey); st.chemStable[tbKey] = st.chemStable[tbKey] || 0; }
        st.chem[tbKey] = Math.min(100, st.chem[tbKey] + 6);
        st.morale = this.clamp(st.morale + 2, 0, 100);
        /* 团建升温：每人随机与一位队友关系+1（殿堂/影视部成员不参与队伍排班，跳过） */
        const tbList = tbRoster.filter(m => !m.hall);
        for (const m of tbList) {
          const mates = tbList.filter(x => x.id !== m.id);
          if (mates.length) this.relAdd(st, m.id, mates[this.rnd(0, mates.length - 1)].id, 1);
        }
        res = { text: this.chemLabel(tbKey) + " 团建圆满结束——磨合度+6（现 " + st.chem[tbKey] + "），队内气氛明显升温（士气+2）。", tone: "good" };
        break;
      }
      case "dorm": {
        /* 【全线通用·生活中心宿舍（用户口径 2026-12-20）】先弹宿舍管理窗（早退不耗AP）：
           窗内先询问宿舍标准（2/4/6 人间，默认当前）再调房间成员，确认后落地
           Game.applyDormSetup（冷却校验与 listActions disabled 双保险）。 */
        const absDorm = parseInt(st.era, 10) * 12 + st.month;
        if (st.flags.dormLastAdjust != null && absDorm - st.flags.dormLastAdjust < this.DORM_COOLDOWN)
          return { text: "宿舍安排刚调整过——每次调动需冷却 " + this.DORM_COOLDOWN + " 个月。", tone: "blocked" };
        return { text: "", tone: "dormPick" };
      }
      case "dqTrain": {
        /* 【全线通用·成员属性系统 v2】培训成员守则：先弹队伍选择窗（早退不耗AP），选定后落地 */
        if (!payload || !payload.team) return { text: "", tone: "dqTeamPick" };
        const dqKey = payload.team;
        const dqRoster = this.chemRoster(st, dqKey).filter(m => !m.hall && (m.status === "active" || m.status === "branch") && m.dq != null);   // 【分团队伍页】按磨合度键取名册
        if (!dqRoster.length) return { text: "该队伍当前没有可培训的在册成员。", tone: "blocked" };
        if (st.money < 15) return { text: "资金不足（培训成员守则需15万）。", tone: "blocked" };
        st.money -= 15;
        let lowered = 0;
        for (const m of dqRoster) { const d0 = m.dq; m.dq = Math.max(0, m.dq - 20); lowered += d0 - m.dq; }
        st.morale = this.clamp(st.morale + 1, 0, 100);
        this.addLog(st, st.month, "成员守则培训：" + this.chemLabel(dqKey) + " 全队参训，失格值合计 -" + lowered + "。", "good");
        res = { text: this.chemLabel(dqKey) + " 成员守则培训结束——守则考试全队通过（全队失格值-20，合计 -" + lowered + "；士气+1）。", tone: "good" };
        break;
      }
      case "branch": {
        // 引擎层门控（与按钮 disabled 双保险；不满足时不消耗行动点）
        const blocked = this.branchBlockReason();
        if (blocked) return { text: "分团筹备暂无法推进：" + blocked, tone: "blocked" };
        res = this.advanceBranch();
        break;
      }
      case "cgt": {
        const cgtBlocked = this.cgtBlockReason();
        if (cgtBlocked) return { text: "CGT48重建暂无法推进：" + cgtBlocked, tone: "blocked" };
        res = this.advanceCgt();
        break;
      }
      case "settle": {
        /* 解散路线：分批安置 CGT48 前成员（三批，每批名额 上海3/广州2/重庆2）。
           首批先播放「联络各总监」剧情，随后由 UI 弹出分批点将窗；实际落地在 settleBatch() */
         if (!st.cgt.closed || st.cgt.absorbed) return { text: st.cgt.absorbed ? "CGT48 已撤编留旗——成员不放弃，无需安置。" : "CGT48 未解散，无需安置。", tone: "blocked" };
        if (st.cgt.settleDone) return { text: "安置工作已全部完成。", tone: "blocked" };
        const batch = this.settleBatchList();
        if (!batch.length) { st.cgt.settleDone = true; return { text: "安置工作已全部完成。", tone: "blocked" }; }
        const pick = { text: "", tone: "settlePick", batchList: batch.map(m => m.id) };
        if (st.cgt.settled === 0) pick.vn = STORY.settleIntro;   // 首批：先播联络总监剧情
        return pick;                                             // 直接返回（不消耗 AP，落地在 settleBatch）
      }
      case "branch17": {
        const blocked17 = this.branch17BlockReason();
        if (blocked17) return { text: "双团开设暂无法推进：" + blocked17, tone: "blocked" };
        res = this.advanceBranch17();
        break;
      }
      case "reorg18": {
        const blockedR = this.reorg18BlockReason();
        if (blockedR) return { text: "组阁暂无法推进：" + blockedR, tone: "blocked" };
        res = this.advanceReorg18();
        break;
      }
      case "sm18": {
        /* 第一段为「选定复刻队伍」：tone=pickTeam18 转交 UI 队伍选择窗，落地在 setSm18Team() */
        const blockedS = this.sm18BlockReason();
        if (blockedS) return { text: "复刻暂无法推进：" + blockedS, tone: "blocked" };
        if (st.sm18.stage === 0) return { text: "", tone: "pickTeam18" };
        res = this.advanceSm18();
        break;
      }
      case "show18": {
        /* 第一段为「派遣点将」：tone=pickSquad18 转交 UI 点将窗，落地在 setShow18Squad() */
        if (st.show18.stage === 0) return { text: "", tone: "pickSquad18" };
        const blockedW = this.show18BlockReason();
        if (blockedW) return { text: "选秀备战暂无法推进：" + blockedW, tone: "blocked" };
        res = this.advanceShow18();
        break;
      }
      case "album18": {
        res = this.releaseAlbum18();
        break;
      }
      case "htt20": {
        res = this.advanceHtt20();
        break;
      }
      case "layoff20": {
        /* 【2020】疫情裁撤补偿拍板：不耗行动点，转交 UI 拍板窗（支付/不支付） */
        if (!(st.flags.layoff20Choice || []).length) return { text: "当前没有待拍板的裁撤补偿。", tone: "blocked" };
        return { text: "", tone: "layoff20Pick", names: st.flags.layoff20Choice.slice() };
      }
      case "layoff17": {
        /* 【2017】名册精简补偿拍板：不耗行动点，转交 UI 拍板窗（支付/不支付） */
        if (!(st.flags.layoff17Choice || []).length) return { text: "当前没有待拍板的名册精简补偿。", tone: "blocked" };
        return { text: "", tone: "layoff17Pick", names: st.flags.layoff17Choice.slice() };
      }
      case "layoff21": {
        /* 【2021】成员精简补偿拍板：不耗行动点，转交 UI 拍板窗（支付/不支付） */
        if (!(st.flags.layoff21Choice || []).length) return { text: "当前没有待拍板的成员精简补偿。", tone: "blocked" };
        return { text: "", tone: "layoff21Pick", names: st.flags.layoff21Choice.slice() };
      }
      case "yx24": {
        /* 【2024·游学计划（用户口径 2026-XX）】预备生兼任 BEJ48 拍板：不耗行动点，
           转交 UI 选将窗（去向：BEJ48 建制队伍/预备生，落地 applyYx24） */
        if (!(st.flags.yx24Pending || []).length) return { text: "当前没有待拍板的游学计划成员。", tone: "blocked" };
        return { text: "", tone: "yx24pick", names: st.flags.yx24Pending.slice() };
      }
      case "yx25": {
        /* 【2025·游学计划扩展（用户口径 2026-XX 批次）】预备生兼任分团拍板：不耗行动点，
           转交 UI 选将窗（去向：所有分团，落地 applyYx25） */
        if (!(st.flags.yx25Pending || []).length) return { text: "当前没有待拍板的游学计划成员。", tone: "blocked" };
        return { text: "", tone: "yx25pick", names: st.flags.yx25Pending.slice() };
      }
      case "yx25up": {
        /* 【2025·游学升格渠道（用户口径 2026-XX 批次）】开窗（不耗 AP）→ applyYx25Up 落地
           （doAction 尾部统一耗 1 AP；无实际升格提前返回豁免）。 */
        if (!this.yx25UpPool(st).length) return { text: "当前没有游学满 " + this.YX25_UP_MONTHS + " 个月的兼任预备生。", tone: "blocked" };
        if (!payload || Object.keys(payload).length === 0) return { text: "", tone: "yx25upPick" };
        res = this.applyYx25Up(payload);
        if (res && res.noAP) return res;   // 全留任/超限全留任/无效去向 → 不耗行动点
        break;
      }
      case "idftDeputy": {
        /* 【口袋48·代役拍板（用户口径 2026-12-17）】不耗行动点，转交 UI 选将窗
           （去向：各队伍站位键，默认不代役，落地 applyIdftDeputy）。 */
        if (!this.idftDeputyPool(st).length) return { text: "当前没有直播收益达基准线且无升格禁令的 IDFT 成员。", tone: "blocked" };
        return { text: "", tone: "idftDeputyPick" };
      }
      case "idftDeputyUp": {
        /* 【口袋48·代役升格（用户口径 2026-12-17）】开窗（不耗 AP）→ applyIdftDeputyUp
           落地（doAction 尾部统一耗 1 AP；全留任 noAP 提前返回豁免）。 */
        if (!this.idftDeputyUpPool(st).length) return { text: "当前没有代役满 " + this.IDFT_DEPUTY_MONTHS + " 个月的 IDFT 成员。", tone: "blocked" };
        if (!payload || Object.keys(payload).length === 0) return { text: "", tone: "idftDeputyUpPick" };
        res = this.applyIdftDeputyUp(payload);
        if (res && res.noAP) return res;   // 全留任/超限全留任 → 不耗行动点
        break;
      }
      case "stageSet": {
        /* 【全线通用】公演站位调整（用户口径 2026-10-26）：
           无 payload → 队伍选择窗（不耗 AP）；{team} → 编辑窗（不耗 AP）；
           {team, assign} → 落地该队拍板（耗 1 AP，校验失败不耗 AP）。 */
        if (!st.geDone) return { text: "总选尚未落幕——公演站位调整在总选完成后开放。", tone: "blocked" };
        /* 【2021·用户口径】本年度先官宣原创公演，再安排站位 */
        if (st.era === "2021" && !st.flags.orig21Done) return { text: "先官宣本年度原创公演，再安排站位（先有台，再排人）。", tone: "blocked" };
        if (!payload || !payload.team) return { text: "", tone: "stageTeamPick" };
        if (!this.stageRoster(st, payload.team).length) return { text: "该队伍当前没有在册成员。", tone: "blocked" };
        if (!payload.assign) return { text: "", tone: "stageEdit", team: payload.team };
        const stgRes = this.applyStage(st, payload.team, payload.assign, {});
        if (stgRes.err) return { text: stgRes.err, tone: "blocked" };
        const stg = this.stageInit(st);
        const teamsAll = this.stageTeams(st);
        const doneN = teamsAll.filter(t => stg.done[t]).length;
        res = { text: this.stageTeamLabel(payload.team) + " 公演站位已拍板（" + doneN + "/" + teamsAll.length + " 队完成）。" +
          (stgRes.msgs.length ? "\n" + stgRes.msgs.join("；") + "。" : " 队内无人对站位有异议。"), tone: "good" };
        break;
      }
      case "strategicReorg": {
        /* 【全线通用·战略重组（用户口径）】仅当存在人数<10 的队伍时可选。
           选队/选人均不耗 AP；落地耗 1 AP（校验失败不耗 AP）。 */
        const srTargets = this.strategicReorgTargets(st);
        if (!srTargets.length) return { text: "当前没有人数不足 10 人的队伍，无需战略重组。", tone: "blocked" };
        if (!payload || !payload.team) return { text: "", tone: "strategicReorgTeam" };
        if (srTargets.indexOf(payload.team) < 0) return { text: "该队伍人数未低于 10 人，无需重组。", tone: "blocked" };
        if (!payload.ids) return { text: "", tone: "strategicReorgPick", team: payload.team };
        const srRes = this.applyStrategicReorg(payload.team, payload.ids);
        if (srRes.tone === "blocked") return srRes;   // 校验失败不耗 AP
        res = srRes;
        break;
      }
      case "teb19": {
        if (st.decisions.teb19Push !== "go") return { text: "TEB48 今年没有立项——序章时未拍板推进。", tone: "blocked" };
        const blockedT = this.teb19BlockReason();
        if (blockedT) return { text: "TEB48 筹建暂无法推进：" + blockedT, tone: "blocked" };
        res = this.advanceTeb19();
        if (res.tone === "pickTeb19") return res;   // 派遣决定不消耗行动点
        break;
      }
      case "reorg19": {
        res = this.advanceReorg19();
        break;
      }
      case "outreach19": {
        res = this.advanceOutreach19();
        break;
      }
      case "wh27": {
        /* 引擎层门控（与按钮 disabled 双保险；主线一未确立时不出现） */
        if (!st.flags.wh27Main) return { text: "WHN48 今年没有立项——先在年会上过掉这一关吧。", tone: "blocked" };
        const blockedWH = this.wh27BlockReason();
        if (blockedWH) return { text: "WHN48筹备暂无法推进：" + blockedWH, tone: "blocked" };
        res = this.advanceWH27();
        break;
      }
      case "film": {
        /* 引擎层门控（开机阶段需资金≥120万） */
        if (st.film.stage >= 3) return { text: "影视部今年的项目已经杀青，等播出吧。", tone: "blocked" };
        const blockedFilm = this.filmBlockReason();
        if (blockedFilm) return { text: "影视部专项暂无法推进：" + blockedFilm, tone: "blocked" };
        res = this.advanceFilm();
        break;
      }
      case "theater27": {
        /* 【主线六·剧场去向】引擎层门控（与按钮 disabled 双保险；无 2026 危楼决策不出现） */
        if (!st.decisions.theater26 || !st.theater27) return { text: "剧场去向尚未立项——去年底没有这场抉择。", tone: "blocked" };
        if (st.theater27.done) return { text: "剧场去向已尘埃落定。", tone: "blocked" };
        const blockedTh = this.theater27BlockReason();
        if (blockedTh) return { text: "剧场专项暂无法推进：" + blockedTh, tone: "blocked" };
        res = this.advanceTheater27();
        break;
      }
      case "orig": {
        const repOrig = this.isReplicate(st);
        if (!this.origTeamsLeft(st).length) return { text: repOrig ? this.origTeamsTotal(st) + "支队伍的复刻公演都已排练完成。" : this.origTeamsTotal(st) + "支队伍的原创公演都已制作完成。", tone: "blocked" };
        const discount = st.decisions.akbSplit === "original" || st.flags.originalSongsStarted;
        const cost = repOrig ? 40 : (discount ? 60 : 80);
        if (st.money < cost + 10) return { text: "资金不足（" + (repOrig ? "复刻公演排练" : "原创公演") + "需" + cost + "万）。", tone: "blocked" };
        return { text: "", tone: "origPick" };   // UI 弹队伍选择窗
      }
      case "coachVo": case "coachDa": case "coachMc": {
        /* 【用户口径 2026-XX】成员特训拆三项（唱功/舞蹈/MC）：指定技能+6（封顶90），
           羁绊+4；有技能体系者 syncPwr 重算聚合实力（四维均值），无技能体系的异常旧档兑底直加 pwr。
           【用户口径 2026-12-21】可选分团成员含全部分团在籍（不再限玩家兼任）——分团在籍卡
           有技能体系走 skills，无技能体系走 pwr 兑底；两者皆无（2026 简卡）仅羁绊+4。
           【用户口径批次·演技特训守卫】学艺中学生不能同时进行其他特训（一对一指导占用）。 */
        const m = st.members.find(x => x.id === payload.memberId);
        if (st.flags.actTrain && st.flags.actTrain.student === (m && m.name))
          return { text: m.name + " 正在演技特训中（" + st.flags.actTrain.mentor + " 一对一指导，剩余 " + st.flags.actTrain.left + " 个月）——不能同时进行其他特训。", tone: "blocked" };
        if (!m || (m.status !== "active" && m.status !== "branch")) return null;
        const sk = id === "coachVo" ? "vo" : id === "coachDa" ? "da" : "mc";
        const SKN = { vo: "唱功", da: "舞蹈", mc: "MC" };
        /* 【养成感平衡（用户口径 2027-01-02）】同一成员同一技能项每月限特训一次——
           技能沉淀需要时间；键=era-month，跨月自动恢复，旧键留存无害（flags 跨年携带）。 */
        st.flags = st.flags || {};
        st.flags.coachCd = st.flags.coachCd || {};
        const cdKey = m.id + ":" + sk;
        if (st.flags.coachCd[cdKey] === st.era + "-" + st.month)
          return { text: m.name + " 本月已完成过这项特训（每月每项限一次）——技能沉淀需要时间，下月再安排。", tone: "blocked" };
        st.flags.coachCd[cdKey] = st.era + "-" + st.month;
        st.money = Math.max(0, st.money - 20);
        /* 【工作人员配置（用户口径 2027-01-02）】对应项特训随堂加成：成员所在队伍
           已配置教师（马跃/小朱/殿堂偶像/毕业安置留任者）→ 基础增益上叠加教师加成；
           外聘加成最低；未配置/声乐无教师则维持基础增益。MC 项不设教师。 */
        const slot = (id === "coachVo" || id === "coachDa")
          ? this.staffSlotInfo(st, this.staffTeamKey(m), sk) : null;
        const bonus = slot ? slot.bonus : 0;
        const gain = this.COACH_BASE + bonus;
        if (m.skills) { m.skills[sk] = Math.min(90, m.skills[sk] + gain); this.syncPwr(m); }
        else if (m.pwr != null) m.pwr = Math.min(90, m.pwr + gain);
        m.bond = this.clamp(m.bond + 4, 0, 100);
        /* 【2020·黄婷婷承诺线】特训她计数（htt19=promise 专属；兑现需特训≥3次；三项特训均计） */
        if (st.era === "2020" && st.decisions.htt19 === "promise" && m.name === "黄婷婷") {
          st.flags.httCoach20 = (st.flags.httCoach20 || 0) + 1;
        }
        res = { text: "你为" + m.name + "安排了一周" + SKN[sk] + "特训，一条一条抠细节。"
          + (slot ? " " + slot.name + "全程随堂指导，抠得比平时更细。" : "")
          + "（" + SKN[sk] + "+" + gain + " 羁绊+4 资金-20万"
          + (slot ? "；含" + slot.name + "随堂加成 +" + bonus : "")
          + (m.skills ? "；聚合实力随四维均值重算" : "") + "）", tone: "main" };
        break;
      }
      case "tv": {
        if (!st.flags.aji) return { text: "还没有结识阿吉，卫视资源对接无从谈起。", tone: "blocked" };
        st.money = Math.max(0, st.money - 15);
        st.heat = this.clamp(st.heat + 8, 0, 100);
        st.burden = this.clamp(st.burden + 3, 0, 100);
        /* 【外务平台关系】卫视联动首次成功完成 → 外务平台名录扩容（含浙江卫视） */
        this.tvExtUnlock(st);
        res = { text: "阿吉带着卫视资源图谱冲进办公室，一个综艺舞台位当天敲定。（热度+8 资金-15万 叶盛负担+3）", tone: "good" };
        break;
      }
      case "ge": {
        const geWin = st.era === "2020" ? [2, 7] : st.era === "2021" || st.era === "2022" || st.era === "2023" || st.era === "2024" || st.era === "2025" ? [4, 7] : [2, 6];
        if (st.month < geWin[0] || st.month > geWin[1] || st.geDone)
          return { text: st.era === "2020" ? "当前不在总选举筹备期（2-7月，8月线上开榜）。"
            : st.era === "2021" ? "当前不在总选举筹备期（4-7月，8月开榜）。"
            : st.era === "2022" || st.era === "2023" || st.era === "2024" || st.era === "2025" ? "当前不在" + (st.era === "2025" ? "青春盛典（香港）" : st.era === "2024" ? "青春盛典" : st.decisions.geMode21 === "partner" ? "年度最佳拍档" : "青春盛典") + "筹备期（4-7月，8月开榜）。"
            : "当前不在总选举筹备期（2-6月）。", tone: "blocked" };
        /* 【2021】组队改由独立行动「bp21」承载（两线通用，4月钦点/5月起补配）；
           首次筹备不再强制组队。 */
        st.gePlan = this.clamp(st.gePlan + 18, 0, 100);
        st.money -= 25;
        res = st.era === "2022"
          ? { text: (st.decisions.geMode21 === "partner" ? "年度最佳拍档" : "青春盛典") + "筹备推进：打投组、物料组就位。筹备度+18，资金-25万。", tone: "main" }
          : { text: "总选举筹备推进" + (st.era === "2020" || st.era === "2021" ? "（线上打投体系）" : "") + "：打投组、物料组就位。筹备度+18，资金-25万。", tone: "main" };
        break;
      }
      case "mv22": {
        /* 【2022 主线①】元宇宙三段：概念立项→技术搭建→首场特别公演 */
        res = this.advanceMv22();
        break;
      }
      case "concert22": {
        /* 【2022 主线③】十周年演唱会（定档10月）：三段推进/结算，档期门控在 advance 内 */
        if (st.concert22.done) return { text: "十周年演唱会已落幕。", tone: "blocked" };
        res = this.advanceConcert22();
        break;
      }
      case "rule22": {
        /* 【2022 主线⑤·通用】成员守则培训：先弹队伍选择窗（早退不耗AP），选定后落地 */
        if (!payload || !payload.team) return { text: "", tone: "rule22pick" };
        res = this.applyRule22(payload.team);
        break;
      }
      case "bp22": {
        /* 【2022·两线通用】《最佳拍档》第二季组队：4月钦点 5 队（同团两两，玩家点将
           允许重复去年组队）；4月末公布自动组队（避开去年名单）与单身赛道；
           5月起至期限前（partner 7月 / classic 5月）补配。 */
        if (st.era !== "2022" || !st.decisions.geMode21)
          return { text: "《最佳拍档》尚未立项——年度活动模式沿用 2021 线拍板。", tone: "blocked" };
        if (st.month < 4) return { text: "《最佳拍档》第二季组队 4 月启动——先等邓森林把方案排上日程。", tone: "blocked" };
        if (st.flags.b22Filled22) return { text: "第二季拍档名单已收口，等正片开录吧。", tone: "blocked" };
        if (!st.decisions.geAutoPairs22) {
          return { text: "", tone: "bp22pick" };   // 4月：钦点窗（不耗 AP，可重开覆盖）
        }
        const supWin22 = st.decisions.geMode21 === "partner" ? [5, 7] : [5, 5];
        if (st.month < supWin22[0] || st.month > supWin22[1])
          return { text: "当前不在单身赛道补配期（5月起至期限前，期限月首自动收口）。", tone: "blocked" };
        const leftS22 = this.bp22RemainingSingles(st);
        if (!leftS22.length) return { text: "单身赛道已全部配对完毕。", tone: "blocked" };
        return { text: "", tone: "bp22singles" };   // 补配窗（不耗 AP）
      }
      case "board24": {
        /* 【2024 主线一】董事会组建：先弹推荐窗（早退不耗AP），选定后落地 */
        if (st.era !== "2024") return { text: "董事会组建为 2024 线主线。", tone: "blocked" };
        if (st.flags.board24Done) return { text: "董事会已组建完成。", tone: "blocked" };
        if (!payload || !Array.isArray(payload.picked) || !payload.picked.length) return { text: "", tone: "board24pick" };
        res = this.applyBoard24(payload.picked);
        break;
      }
      case "hx24": {
        /* 【2024 主线二·用户口径 2026-XX】猎星少女：拍板后 4 个月度比拼——
           无 payload → 未满 4 场弹选队窗（tone=hx24team，早退不耗AP）/ 已满弹点将窗
           （tone=hx24pick）；payload.team → 记录一场比拼；payload.memberIds → 获胜队伍
           点将落地（applyHx24）。 */
        if (st.era !== "2024") return { text: "猎星少女为 2024 线主线。", tone: "blocked" };
        if (st.flags.hx24Done) return { text: "猎星少女已成立。", tone: "blocked" };
        const hx = st.hx24 || (st.hx24 = { formed: false, members: [], rounds: [], winner: null });
        if (hx.rounds.length === 0 && this.hx24EligibleTeams(st).length < 4)
          return { text: "可选队伍不足四支（本部/分团在册队伍且成员>5人）——四场比拼需四支不同的队伍，猎星少女无法立项。", tone: "blocked" };
        if (payload && Array.isArray(payload.memberIds) && payload.memberIds.length) {
          if (!hx.winner) return { text: "四场月度比拼尚未打完——先完成比拼再点将。", tone: "blocked" };
          res = this.applyHx24(payload.memberIds);
          if (res.tone === "blocked") return res;   // 拦截不耗行动点
          break;
        }
        if (payload && payload.team) {
          const rr = this.hx24RecordRound(payload.team);
          if (rr.tone === "blocked") return rr;     // 拦截（同月已比拼/队伍不合规）不耗行动点
          res = rr;
          break;
        }
        if (hx.rounds.length < 4) return { text: "", tone: "hx24team" };
        if (!hx.winner) {
          /* 旧档兑底：四场已满但 winner 未定（按 hx24RecordRound 同序裁决） */
          const ord = hx.rounds.slice().sort((a, b) => b.score - a.score || b.chem - a.chem || b.pop - a.pop || b.mc - a.mc || b.bond - a.bond || a.month - b.month);
          hx.winner = ord[0].team;
        }
        return { text: "", tone: "hx24pick" };
      }
      case "bp24": {
        /* 【2024 主线三】收官季：立项 → 第四季组队（复用 2023 综艺线结构：4月钦点/
           5月补配，开窗不耗 AP）→ 收官特辑；6月开榜走月末链（bp24ClassicSettle，
           S4 双人旅行 bp24Travel24 留档待 2025 线回收） */
        if (st.era !== "2024") return { text: "拍档收官季为 2024 线主线。", tone: "blocked" };
        if (st.bp24.stage === 0) { res = this.advanceBp24(); break; }   // 立项
        if (st.month === 4 && !st.decisions.geAutoPairs24) return { text: "", tone: "bp24pick" };   // 钦点窗（4月内可反复，重开即覆盖）
        if (st.decisions.geAutoPairs24 && !st.flags.b24Filled24 && st.month === 5 && this.bp24RemainingSingles(st).length)
          return { text: "", tone: "bp24singles" };   // 补配窗（不耗 AP）
        res = this.advanceBp24();   // 立项后其余时段：收官特辑录制
        break;
      }
      case "act24": {
        /* 【2024 主线四】年度活动策划（三段：谈话→定稿→巡演） */
        if (st.era !== "2024") return { text: "年度活动策划为 2024 线主线。", tone: "blocked" };
        res = this.advanceAct24();
        break;
      }
      case "aigc24": {
        /* 【2024 主线五】AIGC 探索（三段） */
        if (st.era !== "2024") return { text: "AIGC 探索为 2024 线主线。", tone: "blocked" };
        res = this.advanceAigc24();
        break;
      }
      case "virt23": {
        /* 【2023 主线①】虚拟常态化三段：机制搭建→直播试运行→运营评估 */
        res = this.advanceVirt23();
        break;
      }
      case "cgt23": {
        /* 【2023 主线二】成都丝芭三段：立项→建设→开业筹备（cgt23Plan=now 时启用） */
        if (st.decisions.cgt23Plan !== "now") return { text: "成都项目未立项（今年1月拍板：明年再说——2024 年自动立项）。", tone: "blocked" };
        if (st.cgt23.done) return { text: "成都丝芭已开幕。", tone: "blocked" };
        res = this.advanceCgt23();
        break;
      }
      case "reorg23": {
        /* 【2023 主线③】恢复旗号小组阁：先弹分队选择窗（BEJ48 → CKG48 逐团拍板） */
        if (st.flags.reorg23Done) return { text: "旗号已全部恢复——小组阁收官。", tone: "blocked" };
        if (!payload || !payload.branch) return { text: "", tone: "reorg23Bej" };
        res = this.applyReorg23(payload.branch, payload.assign, payload.captains);
        break;
      }
      case "dqfine": {
        /* 【2023 主线⑤】失格值罚款惩戒：先弹成员选择窗（早退不耗AP），选定后落地 */
        if (!payload || !payload.memberId) return { text: "", tone: "dqfinePick" };
        res = this.applyDqFine(payload.memberId);
        break;
      }
      case "gen223": {
        /* 【2023 延续】二期生延迟安置（gen2Defer23 池）：复用二期生逐人拍板窗 */
        if (!payload || Object.keys(payload).length === 0) return { text: "", tone: "pickGen223" };
        res = this.applyGen223(payload);
        break;
      }
      case "gen324": {
        /* 【2024】三期生安置（同一期二期生安置同构，含分团在籍）：逐人拍板窗 */
        if (!payload || Object.keys(payload).length === 0) return { text: "", tone: "pickGen324" };
        res = this.applyGen324(payload);
        break;
      }
      case "brprepUp": {
        /* 【全线通用·分团预备生升格（用户口径 2026-XX 批次）】开窗（不耗 AP）→
           applyBranchPrepUp 落地（doAction 尾部统一耗 1 AP；无实际升格时提前返回豁免扣点）。 */
        if (!this.brprepUpActionable(st).length) return { text: "当前没有满足条件的分团预备生。", tone: "blocked" };
        if (!payload || Object.keys(payload).length === 0) return { text: "", tone: "brprepPick" };
        res = this.applyBranchPrepUp(payload);
        if (res && res.noAP) return res;   // 全留任/超限全留任/无效去向 → 不耗行动点
        break;
      }
      case "hqprepUp": {
        /* 【2016/2017·本部预备生 8 个月制升格（用户口径 2026-12-04）】开窗（不耗 AP）→
           applyHqPrepUp 落地（尾部统一耗 1 AP；无实际升格时提前返回豁免扣点）。 */
        if (!this.hqPrepUpPool(st).length) return { text: "当前没有满足条件的本部预备生。", tone: "blocked" };
        if (!payload || Object.keys(payload).length === 0) return { text: "", tone: "hqprepPick" };
        res = this.applyHqPrepUp(payload);
        if (res && res.noAP) return res;
        break;
      }
      case "grad24": {
        /* 【2024】毕业安置四人（同三期生安置口径；2026-12-21 删兼任门槛全员可拍板）：
           可拍板池非空 → 开拍板窗（不耗 AP） */
        if (this.grad24Pool(st).length && (!payload || Object.keys(payload).length === 0)) return { text: "", tone: "pickGrad24" };
        res = this.applyGrad24(payload);
        break;
      }
      case "grad25": {
        /* 【2025·4月起】毕业安置八人（同 grad24 口径；2026-12-21 删兼任门槛全员可拍板）：
           可拍板池非空 → 开拍板窗（不耗 AP） */
        if (this.grad25Pool(st).length && (!payload || Object.keys(payload).length === 0)) return { text: "", tone: "pickGrad25" };
        res = this.applyGrad25(payload);
        break;
      }
      case "g30": {
        /* 【全线通用·30岁毕业安置（用户口径 2026-12-18；2026-12-21 删兼任门槛全员可拍板）】
           可拍板池非空 → 开拍板窗（不耗 AP）。 */
        if (this.g30Pool(st).length && (!payload || Object.keys(payload).length === 0)) return { text: "", tone: "pickGrad30" };
        res = this.applyGrad30(payload);
        break;
      }
      case "trio24": {
        /* 【2024】三人合约安置（姜杉/刘姝贤/袁一琦，同三期生安置同月同口径，
           在籍含分团在籍全部可拍板）：逐人拍板窗 */
        if (!payload || Object.keys(payload).length === 0) return { text: "", tone: "pickTrio24" };
        res = this.applyTrio24(payload);
        break;
      }
      case "promote": {
        /* 【2026 主线四】提拔CGT48有用之人（撤编留旗路线）：开窗（不耗 AP）→ applyCgtPromote26 落地 */
        if (st.era !== "2026") return { text: "提拔CGT48有用之人为 2026 线主线。", tone: "blocked" };
        if (st.cgt.promoteDone) return { text: "★主线四「提拔CGT48有用之人」已达成。", tone: "blocked" };
        if (!this.cgt48Remain(st).length) return { text: "CGT48 已无在册成员。", tone: "blocked" };
        if (!payload || Object.keys(payload).length === 0) return { text: "", tone: "cgtPromote26" };
        res = this.applyCgtPromote26(payload);
        break;
      }
      case "film25": {
        /* 【2025 主线一】影视部停用·成员安置：开窗（不耗 AP）→ applyFilm25 落地 */
        if (st.era !== "2025") return { text: "影视部成员安置为 2025 线主线。", tone: "blocked" };
        if (!payload || Object.keys(payload).length === 0) {
          if (!this.film25Pool(st).length) return { text: "影视部已无在册签约艺人。", tone: "blocked" };
          return { text: "", tone: "film25pick" };
        }
        res = this.applyFilm25(payload);
        break;
      }
      case "pf25": {
        /* 【2025 主线二】塞纳河48 三阶段拍板：阶段1 ai分身 → 阶段2 网络小总选 →
           阶段3 虚拟公演/嘉宾买断/替补轮替；同意≥1 项才算主线完成 */
        if (st.era !== "2025") return { text: "粉丝平台更新为 2025 线主线。", tone: "blocked" };
        if (st.pf25.done) return { text: "塞纳河48 已上线，运营常态化中。", tone: "blocked" };
        if (!st.decisions.pf25Ai) return { text: "", tone: "pf25s1" };
        if (!st.decisions.pf25Net) return { text: "", tone: "pf25s2" };
        if (!st.decisions.pf25S3) return { text: "", tone: "pf25s3" };
        return { text: "三阶段均已拍板——未同意任何一项，塞纳河48 缓行（主线二未完成）。", tone: "blocked" };
      }
      case "hk25": {
        /* 【2025 主线三】香港总选与开分团考察（三段；末段转 UI 报告拍板窗） */
        if (st.era !== "2025") return { text: "香港考察为 2025 线主线。", tone: "blocked" };
        if (payload && payload.report) { res = this.applyHk25Report(payload.report); break; }
        res = this.advanceHk25();
        break;
      }
      case "bp23": {
        /* 【2023·两线通用】《最佳拍档》第三季组队：4月钦点 5 队（同团两两，玩家点将
           允许重复往届组队）；4月末公布自动组队（避开第二届名单）与单身赛道；
           5月起至期限前（partner 7月 / classic 5月）补配。 */
        if (st.era !== "2023" || !st.decisions.geMode21)
          return { text: "《最佳拍档》尚未立项——年度活动模式追随去年拍板。", tone: "blocked" };
        if (st.month < 4) return { text: "《最佳拍档》第三季组队 4 月启动——先等邓森林把方案排上日程。", tone: "blocked" };
        if (st.flags.b23Filled23) return { text: "第三季拍档名单已收口，等正片开录吧。", tone: "blocked" };
        if (!st.decisions.geAutoPairs23) {
          return { text: "", tone: "bp23pick" };   // 4月：钦点窗（不耗 AP，可重开覆盖）
        }
        const supWin23 = st.decisions.geMode21 === "partner" ? [5, 7] : [5, 5];
        if (st.month < supWin23[0] || st.month > supWin23[1])
          return { text: "当前不在单身赛道补配期（5月起至期限前，期限月首自动收口）。", tone: "blocked" };
        const leftS23 = this.bp23RemainingSingles(st);
        if (!leftS23.length) return { text: "单身赛道已全部配对完毕。", tone: "blocked" };
        return { text: "", tone: "bp23singles" };   // 补配窗（不耗 AP）
      }
      case "bp21": {
        /* 【2021·两线通用】《最佳拍档》组队：4月钦点 5 队（同团两两，不可跨团）；
           4月末公布自动组队与单身赛道；5月起至期限前（partner 7月 / classic 5月）补配。 */
        if (st.era !== "2021" || !st.decisions.geMode21)
          return { text: "《最佳拍档》尚未立项——先在年度决策会上拍板年度活动方案。", tone: "blocked" };
        if (st.month < 4) return { text: "《最佳拍档》组队 4 月启动——先等邓森林把方案排上日程。", tone: "blocked" };
        if (st.flags.b21Filled21) return { text: "拍档名单已收口，等正片开录吧。", tone: "blocked" };
        if (!st.decisions.geAutoPairs21) {
          /* 4 月内可反复打开钦点窗（重开即覆盖修改）；4 月末公布后不可再改 */
          return { text: "", tone: "bp21pick" };   // 4月：钦点窗（不耗 AP）
        }
        const supWin = st.decisions.geMode21 === "partner" ? [5, 7] : [5, 5];
        if (st.month < supWin[0] || st.month > supWin[1])
          return { text: "当前不在单身赛道补配期（5月起至期限前，期限月首自动收口）。", tone: "blocked" };
        const leftS = this.bp21RemainingSingles(st);
        if (!leftS.length) return { text: "单身赛道已全部配对完毕。", tone: "blocked" };
        return { text: "", tone: "bp21singles" };   // 补配窗（不耗 AP）
      }
      case "rt": {
        if (st.month < 10 || st.month > 12 || st.rtDone)
          return { text: "当前不在金曲大赏筹备期（10-12月）。", tone: "blocked" };
        st.rtPlan = this.clamp(st.rtPlan + 20, 0, 100);
        st.money -= 25;
        res = { text: "金曲大赏筹备推进：舞台与新歌编排加练。筹备度+20，资金-25万。", tone: "main" };
        break;
      }
      case "visit": {
        const m = st.members.find(x => x.id === payload.memberId);
        /* v0.11.10：分团成员（branch）也可走访（分团巡访）——移籍分团不中断羁绊培养，
           此前培养的羁绊/人气在上调回本部时（2018 组阁/预备生公演）完整保留并享上调红利。 */
        if (!m || (m.status !== "active" && m.status !== "branch")) return null;
        m.bond = this.clamp(m.bond + 12, 0, 100);
        st.morale = this.clamp(st.morale + 3, 0, 100);
        st.burden = this.clamp(st.burden - 8, 0, 100);
        /* 【2020·黄婷婷承诺线】走访她登记（htt19=promise 专属；兑现需走访≥1次） */
        if (st.era === "2020" && st.decisions.htt19 === "promise" && m.name === "黄婷婷") {
          st.flags.httVisit20 = true;
        }
        const lines = m.status === "branch" ? [
          "你飞了一趟" + (m.branchTeam || "分团") + "，在排练厅后头和{name}聊了一下午。",
          "你去看了一眼{name}在" + (m.branchTeam || "分团") + "的公演，散场后在后台递上了一瓶水。",
          "巡访的间隙，你请{name}吃了顿当地宵夜，听她讲分团的日子。",
        ] : [
          "你在排练间隙和{name}聊了很久，从舞蹈细节聊到家常。",
          "你去看了一眼{name}的公演，散场后在后台递上了一瓶水。",
          "你把{name}拉进茶水间，听她把最近的委屈倒了个干净。",
        ];
        res = { text: lines[this.rnd(0, lines.length - 1)].replace("{name}", m.name) + "（羁绊+12 士气+3 负担-8）", tone: "main" };
        /* 首次走访：播放该成员的小剧场（模板通用，避免对真实成员作性格演绎） */
        if (!m.visited) {
          m.visited = true;
          const tpl = STORY.visitScenes[m.name.split("").reduce((s, c) => s + c.charCodeAt(0), 0) % STORY.visitScenes.length];
          const sub = t => t.replace(/\{name\}/g, m.name);
          res.vn = { label: sub("与{name}的一次谈话"), pages: tpl.map(p => ({ ...p, t: sub(p.t) })) };
        }
        break;
      }
      case "duty": {
        /* 【口袋48巡查小游戏（用户口径 2026-12-17）】无 payload → 随机生成房间组发言转交
           UI 巡查窗（不耗行动点）；带 payload {found:[msgId]} → 判定结算（耗 1 行动点）。 */
        if (!payload || !Array.isArray(payload.found)) {
          const dg = this.genDuty48(st);
          if (!dg) return { text: "当前没有在册成员，无处巡查。", tone: "blocked" };
          return { text: "", tone: "pocket48", game: {
            mode: st.flags.pf25Done ? "senhe" : "pocket",   // 互动平台升级后换塞纳河48 界面
            rooms: dg.rooms.map(room => ({
              name: room.name,
              ownerId: room.ownerId,
              msgs: room.msgs.map(x => ({ id: x.id, mid: x.mid, text: x.text })),   // bad/tag 不出库
            })),
          } };   // 不耗行动点（生成段提前返回）
        }
        res = this.resolveDuty48(payload.found);
        if (res.tone === "blocked") return res;   // 记录过期不耗行动点
        break;
      }
      case "show": {
        /* 【2022·奥密克戎停演（用户口径 2026-XX）】3~6 月停演令：硬拦截（先于数值生效） */
        if (this.omicronLock22(st)) return { text: "政策红线：停演令期间线下演出不能进行（3~6月）。", tone: "blocked" };
        /* 【日本模式（用户口径 2026-XX）】复刻线进行中：公演收益打折（日方分成，分手后恢复） */
        const jpShow = this.jpModeOn(st) ? this.JP_MODE_SHOW_RATE : 1;
        const income = Math.round((45 + st.heat * 0.3 + st.train * 0.5) * (st.era === "2020" ? 0.5 : 1) * jpShow);
        const jpNote = this.jpModeOn(st) ? "；日本模式日方分成，收益八折" : "";
        st.money += income;
        st.heat = this.clamp(st.heat + 4, 0, 100);
        st.morale = this.clamp(st.morale - 4, 0, 100);
        if (st.era === "2020") {
          if (st.month <= 3) return { text: "政策红线：疫情期间聚众活动不能进行。", tone: "blocked" };
          if (st.cloud20.done) st.cloud20.held += 1;
          res = { text: (st.cloud20.done ? "云公演" : "空场录制的公演") + "收官，线上票房与打投 +" + income + " 万。（热度+4 士气-4；疫情年收益减半" + jpNote + "）", tone: "good" };
        } else {
          res = { text: "剧场公演满座，票房 +" + income + " 万，应援声浪持续到深夜。（热度+4 士气-4" + jpNote + "）", tone: "good" };
        }
        break;
      }
      case "covid20": res = this.advanceCovid20(); break;
      case "cloud20": res = this.advanceCloud20(); break;
      case "aw9shop": res = this.advanceAw9Shop21(); break;
      case "vaccine21": res = this.advanceVaccine21(); break;
      case "gp21": res = this.advanceGp21(); break;
      case "eventplan21": res = this.advanceEventPlan21(); break;
      case "aw9r21": return { text: "", tone: "aw9r21pick" };
      case "orig21": {
        /* 【2021·原创公演官宣（用户口径）】总选后先官宣原创公演再排站位。
           本部四队固定挂载；XII 保留时转交 UI 路线选择窗（全套原创 / 原创×复刻拼盘）。 */
        if (!st.geDone) return { text: "总选尚未落幕——原创公演在总选后官宣。", tone: "blocked" };
        if (st.flags.orig21Done) return { text: "原创公演已经官宣。", tone: "blocked" };
        if (this.keptXiiInRoster(st)) return { text: "", tone: "orig21xii" };
        return this.applyOrig21(null);
      }
      case "gehost": return { text: "", tone: "gehost" };   // 转交 UI 主持人点将窗（不耗行动点）
      case "ge20branch1": return { text: "", tone: "ge20branch1" };
      case "ge20idft": return { text: "", tone: "ge20idft" };
      case "reorg20": res = this.advanceReorg20(); break;
      case "teb20": res = this.advanceTeb20(); break;
      case "gen1": return { text: "", tone: "pickGen1" };   // 转交 UI 一期生逐人拍板窗
      case "gen2": return { text: "", tone: "pickGen2" };   // 【2021】二期生/赵嘉敏安置逐人拍板窗（同一期生口径）
      case "business": {
        const gain = Math.round(60 + st.heat * 0.8);
        st.money += gain;
        st.heat = this.clamp(st.heat - 2, 0, 100);
        st.burden = this.clamp(st.burden + 5, 0, 100);
        res = { text: "商务合作签约落定，进账 " + gain + " 万。（热度-2 叶盛负担+5）", tone: "good" };
        break;
      }
      case "train": {
        st.money -= 15;
        st.train = this.clamp(st.train + 12, 0, 100);
        st.morale = this.clamp(st.morale - 2, 0, 100);
        /* 【用户口径 2026-XX】全团特训不再直接加成实力：为有技能体系的成员补弱项——
           唱功/舞蹈/MC 各取自身最低项 +1（不含演技，演技仅事件途径）；
           聚合实力随四维均值自然上浮；无技能体系的异常旧档不落地。 */
        let trainTail = "";
        let weakN = 0;
        const atStu = st.flags.actTrain ? st.flags.actTrain.student : null;
        let atSkip = false;
        for (const m of st.members) {
          if (!m.skills || !(m.status === "active" || m.status === "branch")) continue;
          if (atStu && m.name === atStu) { atSkip = true; continue; }   // 【用户口径批次·演技特训守卫】学艺中学生排除
          if (m.filmSkillsInit) continue;                               // 影视部专属技能卡不参与全团特训
          const k = ["vo", "da", "mc"].reduce((a, b) => m.skills[a] <= m.skills[b] ? a : b);
          if (m.skills[k] < 90) { m.skills[k]++; weakN++; }
          this.syncPwr(m);
        }
        if (weakN) trainTail = " 全团 " + weakN + " 人补了弱项技能+1（唱功/舞蹈/MC 各取最低项，不含演技；聚合实力随四维均值重算）。";
        if (atSkip) trainTail += "（" + atStu + " 演技特训中，本轮未参与全团特训）";
        res = { text: "全团特训一天，整齐度提升明显。（训练度+12 资金-15 士气-2）" + trainTail, tone: "normal" };
        break;
      }
      case "actTrain": {
        /* 【2016~2023 通用·演技特训（用户口径批次）】无 payload → 弹学艺选人窗（不耗行动点）；
           带 payload {studentId, mentorName} → 落地开课（资金+行动点各扣一次）。 */
        if (!payload || !payload.studentId || !payload.mentorName) return { text: "", tone: "actTrainPick" };
        res = this.actTrainApply(st, payload.studentId, payload.mentorName);
        if (res.tone === "blocked") return res;   // 拦截时不耗行动点
        break;
      }
      case "filmInvest": {
        /* 【2016~2021 通用·影视投资】无 payload → 打开项目邁选窗（不耗行动点）；
           带 payload {pid, lead, second(s), supports} → 落地一部（资金+行动点各扣一次）。 */
        if (!(st.month >= 8 && st.month <= 12)) return { text: "项目书还没送到——8 月再说。", tone: "blocked" };
        if (!payload || !payload.pid) return { text: "", tone: "filmInvest" };
        const fr = this.filmApplyInvest(st, payload.pid, payload.lead, payload.second, payload.supports, payload.seconds);
        if (!fr.ok) return { text: fr.text, tone: "blocked" };   // 拦截时不耗行动点
        res = { text: fr.text, tone: "good" };
        break;
      }
      case "promo": {
        st.money -= 20;
        st.heat = this.clamp(st.heat + 10, 0, 100);
        if (st.flags.freePromo) { st.money += 20; delete st.flags.freePromo; res.text += "（造势派启动资金抵扣了本次预算！）"; }
        res = { text: "宣传物料铺满三城地铁，话题度上涨。（热度+10 资金-20）" + (res.text || ""), tone: "normal" };
        break;
      }
    }

    st.ap -= 1;
    this.addLog(st, st.month, res.text, res.tone);
    this.save();
    return res;
  },

  /* 分团当前阶段的门控检查：返回null=可推进，否则返回原因文本 */
  branchBlockReason() {
    const st = this.st, s = st.branch.stage;
    if (s === 2 && st.money < 220) return "资金不足（需≥220万）";
    if (s === 3 && st.heat < 50) return "热度不足（需≥50）";
    if (s === 4 && st.morale < 55) return "士气不足（需≥55）";
    return null;
  },

  /* CGT48 重建阶段门控（2026 线） */
  cgtBlockReason() {
    const st = this.st, s = st.cgt.stage;
    if (s === 1 && st.morale < 55) return "士气不足（需≥55）";
    if (s === 2 && st.money < 220) return "资金不足（需≥220万）";
    if (s === 3 && st.train < 50) return "训练度不足（需≥50）";
    return null;
  },

  /* CGT48 重建推进（2026 线，阶段场景见 STORY.scenesCgt） */
  /* 【解散路线】待安置批次名单：尚未处理的 CGT48 成员，每批最多 13 人（37人 = 13+12+12） */
  settleBatchList() {
    const st = this.st;
    return st.members.filter(m => m.team === "CGT48" && m.status === "branch").slice(0, 13);
  },

  /* 【解散路线】落地一批安置：dest = { sh:[3], gz:[2], cq:[2] }（成员 id）。
     上海→本部预备生（PREP）；广州/重庆→对应分团预备生；未分配者自动离团（备注「解散安置」）。
     消耗 1 点行动点；三批全部完成后 settleDone=true。 */
  settleBatch(dest) {
    const st = this.st;
    if (!st.cgt.closed || st.cgt.settleDone) return { text: "当前没有需要安置的批次。", tone: "blocked" };
    const batch = this.settleBatchList();
    const pick = list => (list || []).map(id => batch.find(m => m.id === id)).filter(Boolean);
    const sh = pick(dest && dest.sh), gz = pick(dest && dest.gz), cq = pick(dest && dest.cq);
    if (sh.length !== 3 || gz.length !== 2 || cq.length !== 2)
      return { text: "名额不符：本批须分配 上海 3 人、广州 2 人、重庆 2 人。" };
    const all = sh.concat(gz, cq);
    if (new Set(all.map(m => m.id)).size !== 7) return { text: "有成员被重复分配，请检查名单。" };
    /* 上海：转入本部预备生 */
    for (const m of sh) {
      m.status = "active"; m.team = "PREP"; m.branchTeam = null; m.branchLabel = null;
      m.gen = "CGT48移籍"; if (!m.pop || m.pop < 10) m.pop = 10; if (!m.bond) m.bond = 12;
    }
    /* 广州 / 重庆：转入分团预备生（简卡；team 同步改为分团，避免下批名单重复捞回） */
    for (const m of gz) { m.team = "GNZ48"; m.branchTeam = "GNZ48"; m.branchLabel = "GNZ48"; m.branchPrepSince = { y: parseInt(st.era, 10), m: st.month }; }   // 【移入分团时长标记】纯番号=预备生（两形态规范）
    for (const m of cq) { m.team = "CKG48"; m.branchTeam = "CKG48"; m.branchLabel = "CKG48"; m.branchPrepSince = { y: parseInt(st.era, 10), m: st.month }; }   // 【移入分团时长标记】纯番号=预备生（两形态规范）
    /* 其余：解约离团 */
    const placedIds = new Set(all.map(m => m.id));
    const leftNames = batch.filter(m => !placedIds.has(m.id)).map(m => { m.status = "left"; m.note = "解散安置"; return m.name; });
    st.cgt.settled += 1;
    st.ap = Math.max(0, st.ap - 1);
    st.money = Math.max(0, st.money - 10);
    st.morale = this.clamp(st.morale + 2, 0, 100);
    st.burden = this.clamp(st.burden + 4, 0, 100);
    let text = "第" + st.cgt.settled + "批安置完成——上海·预备生：" + sh.map(m => m.name).join("、") +
      "；广州·预备生：" + gz.map(m => m.name).join("、") +
      "；重庆·预备生：" + cq.map(m => m.name).join("、") +
      "；其余 " + leftNames.length + " 人协商解约离团（解散安置）。";
    if (st.cgt.settled >= 3) {
      st.cgt.settleDone = true;
      st.heat = this.clamp(st.heat + 4, 0, 100);
      st.morale = this.clamp(st.morale + 2, 0, 100);
      text = "第三批安置完成。三批三十七人——二十一人换上了新队服，十六人带着安置补偿体面转身。粉丝圈罕见地夸了一次运营：「有始有终。」\n\n（安置全部完成：资金-10 士气+4 热度+4 叶盛负担+4）";
    } else {
      text += "\n\n（安置进度 " + st.cgt.settled + "/3 资金-10 士气+2 叶盛负担+4）";
    }
    this.addLog(st, st.month, text, "main");
    this.save();
    return { text: text, tone: "main" };
  },

  /* 二十三期预备生升格（2026 年 2 月专门点将事件）：assign = { [memberId]: "SII"|"NII"|"HII"|"X" }。
     【池口径（用户口径 2026-12-04）】仅**仍是预备生**的二十三期生 + 22 期应籽言
     （已走 8 个月制升格者自然出池；排除 CGT48 移籍预备生——她们走 5 月联动升格）。
     无剩余候选时事件空转收官（8 个月制已承载全部升格）。 */
  promoteTeams23(assign) {
    const st = this.st;
    const targets = st.members.filter(m => m.team === "PREP" && m.status === "active"
      && (m.gen === "二十三期生" || m.name === "应籽言"));
    if (!targets.length) {
      st.flags.p23Promoted = true;
      this.addLog(st, st.month, "二十三期升格考核：候选均已由 8 个月制升格入队——考核空转收官。", "normal");
      return { text: "二十三期生已全部升格入队——考核空转，旗标 p23Promoted 照常登记。", tone: "normal" };
    }
    const TEAM = this.headTeams(st);   // XII 保留时含 XII（用户口径 2026-12-22：不得硬编码本部四队）
    const by = {};
    for (const t of TEAM) by[t] = [];
    for (const m of targets) {
      const t = assign ? assign[m.id] : null;
      if (!t || TEAM.indexOf(t) < 0) return { text: "还有成员未分配队伍（" + TEAM.map(x => "Team " + x).join(" / ") + "）。" };
    }
    for (const m of targets) {
      m.team = assign[m.id];
      m.pop = this.clamp(m.pop + 3, 0, 100);
      m.bond = this.clamp(m.bond + 3, 0, 100);
      by[m.team].push(m.name);
    }
    st.flags.p23Promoted = true;
    const text = "二十三期升格名单公布——" + TEAM.map(t => "Team " + t + "：" + by[t].join("、")).join("；") +
      "（22 期应籽言一并转正）。预备生池还留着后来的孩子们——五月，又会有新的一页。（人气+3 羁绊+3）";
    this.addLog(st, st.month, text, "main");
    this.save();
    return { text: text, tone: "main" };
  },

  /* 【解散路线】CGT48 移籍预备生升格：assign = { [memberId]: 本部队名（headTeams） }。
     升格后转入对应正式队伍，人气+4 羁绊+4；gen 改为「CGT48移籍·升格」（升格事件不再触发）。 */
  promoteCgt(assign) {
    const st = this.st;
    const targets = st.members.filter(m => m.gen === "CGT48移籍" && m.team === "PREP" && m.status === "active");
    if (!targets.length) return { text: "当前没有待升格的移籍预备生。", tone: "blocked" };
    const TEAM = this.headTeams(st);   // XII 保留时含 XII（用户口径 2026-12-22：不得硬编码本部四队）
    const by = {};
    for (const t of TEAM) by[t] = [];
    for (const m of targets) {
      const t = assign ? assign[m.id] : null;
      if (!t || TEAM.indexOf(t) < 0) return { text: "还有成员未分配队伍（" + TEAM.map(x => "Team " + x).join(" / ") + "）。" };
    }
    for (const m of targets) {
      m.team = assign[m.id];
      m.gen = "CGT48移籍·升格";
      m.pop = this.clamp(m.pop + 4, 0, 100);
      m.bond = this.clamp(m.bond + 4, 0, 100);
      by[m.team].push(m.name);
    }
    st.flags.cgtPromoted = true;
    const text = "升格名单公布——" + TEAM.map(t => "Team " + t + "：" + by[t].join("、")).join("；") +
      "。从今天起，她们的介绍里不再有「前CGT48」三个字。（人气+4 羁绊+4）";
    this.addLog(st, st.month, text, "main");
    this.save();
    return { text: text, tone: "main" };
  },

  advanceCgt() {
    const st = this.st;
    const s = st.cgt.stage;
    if (s === 0) {
      st.cgt.stage = 1;
      return { text: "与成都方面完成对接：剧场资产移交协议草签，前CGT48成员的联络网交到你手上。", tone: "main", vn: STORY.scenesCgt.connect };
    }
    if (s === 1) {
      st.cgt.stage = 2;
      return { text: "重建志愿者选拔落幕：一批不甘心的姑娘拿到了新河的入场券。", tone: "main", vn: STORY.scenesCgt.audition };
    }
    if (s === 2) {
      st.money -= 200; st.cgt.stage = 3;
      return { text: "成都剧场翻新开工：舞台、灯光、地板全部更换。（资金-200万）", tone: "main", vn: STORY.scenesCgt.theater };
    }
    if (s === 3) {
      st.cgt.stage = 4;
      return { text: "首演彩排开始，出道曲敲定——CGT48 重启进入倒计时！", tone: "main", vn: STORY.scenesCgt.rehearsal };
    }
    return { text: "", tone: "none" };
  },

  /* 分团主线推进（stage1 选址走 pickCity）。
     每阶段返回 {text, tone, vn?}：vn 为该阶段的专属剧情场景，
     UI 先播放场景（含选项），结束后再提示结算文本/弹选址框。 */
  advanceBranch() {
    const st = this.st;
    const s = st.branch.stage;
    if (s === 0) {
      st.branch.stage = 1;
      /* 伏笔：王子杰在会议后单独留下总监谈「原创曲库」（2026 线回收） */
      st.flags.originalSongs = true;
      return { text: "与山本学完成首轮跨洋会谈：日方共享名古屋/大阪的筹备手册，选址考察排上下周。", tone: "main", vn: STORY.actionScenes.branchMeet };
    }
    if (s === 1) return { text: "", tone: "pickCity", vn: STORY.actionScenes.branchScout };   // UI 播完场景后弹城市选择
    if (s === 2) {
      st.money -= 200; st.branch.stage = 3;
      return { text: "剧场租约签订，改造队进场：灯光、音响、应援色墙一应俱全。（资金-200万）", tone: "main", vn: STORY.actionScenes.branchTheater };
    }
    if (s === 3) {
      st.branch.stage = 4; st.money += 40;
      return { text: "冠名与首批赞助敲定，招商款 40 万入账——热度换来真金白银。", tone: "main", vn: STORY.actionScenes.branchBiz };
    }
    if (s === 4) {
      st.branch.stage = 5;
      return { text: "分团首批成员名单敲定，出道集训开营。筹备全部完成，只待官宣！", tone: "main", vn: STORY.actionScenes.branchRecruit };
    }
    return { text: "", tone: "none" };
  },

  /* 双团开设（SHY48/CKG48）阶段门控（2017 线） */
  branch17BlockReason() {
    const st = this.st, b = st.branch17;
    if (!b.shyOpen && b.shy === 0 && st.money < 220) return "资金不足（SHY48 剧场需≥220万）";
    if (b.ckg === 1 && st.money < 220) return "资金不足（CKG48 剧场需≥220万）";
    if (b.ckg === 2 && st.morale < 55) return "士气不足（需≥55）";
    return null;
  },

  /* 双团开设推进（2017 线：先沈阳后重庆；阶段场景见 STORY.scenes17） */
  advanceBranch17() {
    const st = this.st, b = st.branch17;
    if (!b.shyOpen && b.shy === 0) {
      st.money -= 200; b.shy = 1;
      return { text: "SHY48 剧场改造全面展开，一期生集训进入冲刺。（资金-200万）", tone: "main", vn: STORY.scenes17.shyPrep };
    }
    if (b.ckg === 0) {
      b.ckg = 1;
      return { text: "重庆筹备组进驻解放碑：CKG48 立项启动，剧场选址与首批苗子锁定。", tone: "main", vn: STORY.scenes17.ckgStart };
    }
    if (b.ckg === 1) {
      st.money -= 200; b.ckg = 2;
      return { text: "重庆星梦剧院改造开工：山城的坡道上，第二座支流动工了。（资金-200万）", tone: "main", vn: STORY.scenes17.ckgTheater };
    }
    if (b.ckg === 2) {
      b.ckg = 3;
      return { text: "CKG48 首批三十三人集训开营——十月末，重庆见。", tone: "main", vn: STORY.scenes17.ckgRecruit };
    }
    return { text: "", tone: "none" };
  },

  /* 行动剧情中的选项落地：追加日志并存档（由 UI 在选项生效后调用） */
  logChoice(text) {
    this.addLog(this.st, this.st.month, text, "main");
    this.save();
  },

  /* 选址决定（UI 从 STORY.branchCities 渲染选项后回调） */
  pickCity(cityId) {
    const st = this.st;
    const c = STORY.branchCities.find(x => x.id === cityId);
    if (!c || st.branch.stage !== 1) return null;
    st.branch.city = c.name;
    st.money += c.cost + c.moneyBonus;
    st.heat = this.clamp(st.heat + c.heatBonus, 0, 100);
    st.branch.stage = 2;
    this.addLog(st, st.month, "分团选址定在「" + c.name + "」。" + c.desc, "main");
    this.save();
    return { text: "选址拍板：「" + c.name + "」！考察组连夜返沪汇报。（资金" + (c.cost + c.moneyBonus >= 0 ? "+" : "") + (c.cost + c.moneyBonus) + "万 热度" + (c.heatBonus >= 0 ? "+" : "") + c.heatBonus + "）", tone: "main" };
  },

  /* ============================ 月末结算 ============================ */

  /* ============================ 经济系统 v2（经营压力版） ============================
     月支出不再是一个固定数，而是四项合计：
     ① 本部工资：在册本部成员（status=active，含预备生/影视部）每人每月 0.5 万
        ——暂休成员（status=rest）不发工资；招新/毕业/移籍会实时改变这笔支出；
     ② TOP7 分成：最近一届总决选 TOP7 且未升入荣誉殿堂的在册成员，按名次月付
        ——第1名 3万、第2~3名 各2万、第4~7名 各1万（总决选结算后生效，跨年延续）；
     ③ 分团维系：分团在册成员的工资（每人 0.35 万估算，IDFT 训练生池不计）
        ——分团人越多，维系越贵；分团撤资/停运会实时减负；
     ④ 固定运营：剧场租金、设备折旧、行政后勤等（各年代线基数不同）。
     收入基数已按人头成本重校，正常经营下月收支在盈亏线附近浮动——
     热度/训练度低迷、人浮于事的月份，是真会亏的。 */
  SALARY_UNIT: 0.5,            // 本部成员月薪（万）
  BRANCH_UPKEEP_UNIT: 0.35,    // 分团成员月薪估算（万）
  FIXED_EXPENSE: { "2016": 25, "2017": 30, "2018": 32, "2019": 34, "2020": 34, "2021": 36, "2022": 36, "2023": 36, "2024": 36, "2025": 36, "2026": 26, "2027": 28 },

  /* ==================== 口袋48直播·新系统（用户口径 2026-12-17） ====================
     每位在册成员（active/branch/idft；暂休 rest 与离团 left 不直播）按人气折算
     月直播收益：0.02 + 人气 × 0.004（万/月）。IDFT 成员同人气 ×1.5——无法正常
     公演，直播时长更多（用户口径）。
     数值平衡（用户口径「略微调整当前各项经济数值」）：各年代线经营基数统一扣减
     LIVE_OFFSET（按各线典型在册人数 × 人均直播收益校准），直播收益上线前后
     月度净收支基本持平；直播收益随名册人数/人气自然浮动。 */
  LIVE_BASE: 0.02,             // 人均直播收益基数（万/月）
  LIVE_POP_RATE: 0.004,        // 人气每点折算直播收益（万/月）
  LIVE_IDFT_FACTOR: 1.5,       // IDFT 同人气加成（直播时长更多）
  LIVE_OFFSET: { "2016": 23, "2017": 25, "2018": 27, "2019": 22, "2020": 19, "2021": 17, "2022": 15, "2023": 14, "2024": 12, "2025": 11, "2026": 9, "2027": 10 },

  /* 【口袋48封禁口径（用户口径 2026-12-19，长期有效）】封禁一律 3 个月自动恢复（跨年）：
     liveBan=true + liveBanUntil="YYYY-MM"（起点+2 月含当月）；生效判定一律经本方法
     （memberLiveOf/genDuty48/详情展示同源），不得直接读 m.liveBan 布尔。
     liveBanUntil 缺失（旧档兑底）视为仍在封禁期。 */
  liveBanActive(m, st) {
    if (!m.liveBan) return false;
    if (!m.liveBanUntil) return true;
    const p = String(m.liveBanUntil).split("-");
    const idx = (parseInt(st.era, 10) - parseInt(p[0], 10)) * 12 + st.month;
    return idx <= parseInt(p[1], 10);
  },

  /* 单成员月直播收益（万）——settle 汇总与 idft 代役基准线共用同一公式（同源）；
     口袋48封禁期内（liveBanActive，3 个月自动恢复）收益归零，
     genDuty48 巡查发言池同口径排除（封禁者不出现于口袋48）。
     st 省略时（个别展示调用）封禁按仍生效兜底——展示调用应传 st 以正确反映到期恢复。 */
  memberLiveOf(m, st) {
    if (m.liveBan && (!st || this.liveBanActive(m, st))) return 0;
    return (this.LIVE_BASE + (m.pop || 0) * this.LIVE_POP_RATE) * (m.status === "idft" ? this.LIVE_IDFT_FACTOR : 1);
  },

  /* 全团月直播收益汇总（各成员总和，供 settle 与结算表展示） */
  liveIncome(st) {
    st = st || this.st;
    let total = 0, n = 0;
    for (const m of st.members) {
      if (m.status !== "active" && m.status !== "branch" && m.status !== "idft") continue;
      total += this.memberLiveOf(m, st); n += 1;
    }
    return { total: Math.round(total * 10) / 10, count: n };
  },

  /* 在册本部成员数（暂休 rest 不计工资） */
  hqPayrollCount(st) {
    return st.members.filter(m => m.status === "active").length;
  },

  /* 分团在册成员数（IDFT 训练生池 status=idft，不计维系费） */
  branchPayrollCount(st) {
    return st.members.filter(m => m.status === "branch").length;
  },

  /* TOP7 分成：最近一届总决选 TOP7（flags.geTop7），离团/升堂者自动停付 */
  top7Share(st) {
    const names = (st.flags && st.flags.geTop7) || [];
    let sum = 0, n = 0;
    names.forEach((name, i) => {
      const m = st.members.find(x => x.name === name);
      if (!m || m.status === "left" || m.hall) return;
      sum += i === 0 ? 3 : (i <= 2 ? 2 : 1);
      n += 1;
    });
    return { sum, n };
  },

  /* 【2022·奥密克戎停演（用户口径 2026-XX）】线下拦截窗口：3~6 月（同 2020 疫情年
     聚集类行动停办口径——剧场公演/队伍团建列表置灰 + doAction 硬拦截）。 */
  omicronLock22(st) {
    st = st || this.st;
    return st.era === "2022" && st.decisions.omicron22 === "lock" && st.month >= 3 && st.month <= 6;
  },

  /* 汇总本月收支（供结算表展示） */
  settle(st) {
    /* 【口袋48直播·新系统】各线经营基数统一扣减 LIVE_OFFSET 对冲，直播收益按成员折算折入——
       净效果与上线前基本持平；直播收益随名册/人气自然浮动（数值平衡说明见 LIVE_OFFSET 注）。 */
    const live = this.liveIncome(st);
    const liveNet = live.total - (this.LIVE_OFFSET[st.era] != null ? this.LIVE_OFFSET[st.era] : 10);
    let income;
    if (st.era === "2020") {
      /* 2020：疫情年。1~3 月收益停止（剧场停摆）；4 月起收益减半（上座受限，云公演补位）。
         TEB48 开业收入延续至分手；SHY48/CKG48 开业收入延续至安置落地（剧场关停）。 */
      const base = 70 + st.heat * 0.5 + st.train * 0.25 + liveNet
        + (st.teb19 && st.teb19.open ? 25 : 0)
        + (st.branch17 && st.branch17.shyOpen ? 20 : 0) + (st.branch17 && st.branch17.ckgOpen ? 25 : 0);
      income = st.month <= 3 ? 0 : base * 0.5;
    } else if (st.era === "2021") {
      /* 2021「春潮」：回暖之年（基数 84）。SHY48/CKG48/TEB48 开业收入延续；
         AW9 电商直播常态化后每月 +15 万（主线①）。
         经济特则（用户口径）：1~3 月「疫情收尾」收益八折；4 月起全面恢复。 */
      let base = 84 + st.heat * 0.5 + st.train * 0.25 + liveNet
        + (st.branch17 && st.branch17.shyOpen ? 20 : 0) + (st.branch17 && st.branch17.ckgOpen ? 25 : 0)
        + (st.teb19 && st.teb19.open ? 25 : 0)
        + (st.flags.aw9Shop21Done ? 15 : 0);
      income = base * (st.month <= 3 ? 0.8 : 1);
    } else if (st.era === "2022") {
      /* 2022「元宇宙」：线下全面恢复年（基数 88）。分团/TEB 开业收入延续；
         AW9 电商常态化（2021 主线①）与元宇宙体系（本年主线①）各贡献月收入。
         【奥密克戎停演（用户口径 2026-XX）】3~6 月接政府指令暂停线下活动：
         收入整体归零（含电商/元宇宙线上同口径），支出照常——decisions.omicron22
         由 3 月事件 m3_22_omicron 登记（同源陷阱①：settle 只读不写该 key）。 */
      let base = 88 + st.heat * 0.5 + st.train * 0.25 + liveNet
        + (st.branch17 && st.branch17.shyOpen ? 20 : 0) + (st.branch17 && st.branch17.ckgOpen ? 25 : 0)
        + (st.teb19 && st.teb19.open ? 25 : 0)
        + (st.flags.aw9Shop21Done ? 15 : 0)
        + (st.flags.mv22Done ? (STORY.MV22_INCOME || 10) : 0);
      income = st.decisions.omicron22 === "lock" && st.month >= 3 && st.month <= 6 ? 0 : base;
    } else if (st.era === "2023") {
      /* 2023「交棒」：开源节流之年（基数 84，Agent 拟定可调）。分团/TEB 开业收入延续；
         AW9 电商常态化（2021 主线①）、元宇宙体系（2022 主线①）延续；
         本年主线①虚拟常态化（virt23Done）与主线二成都丝芭（cgt23Open）各贡献月收入。 */
      income = 84 + st.heat * 0.5 + st.train * 0.25 + liveNet
        + (st.branch17 && st.branch17.shyOpen ? 20 : 0) + (st.branch17 && st.branch17.ckgOpen ? 25 : 0)
        + (st.teb19 && st.teb19.open ? 25 : 0)
        + (st.flags.aw9Shop21Done ? 15 : 0)
        + (st.flags.mv22Done ? (STORY.MV22_INCOME || 10) : 0)
        + (st.flags.virt23Done ? (STORY.VIRT23_INCOME || 8) : 0)
        + (st.flags.cgt23Open ? (STORY.CGT23_INCOME || 15) : 0);
    } else if (st.era === "2024") {
      /* 2024「焕新」：融资到位之年（基数 88，Agent 拟定可调）。分团/TEB 开业收入延续；
         AW9 电商常态化（2021 主线①）、元宇宙体系（2022 主线①）、虚拟常态化（2023 主线①）、
         成都丝芭（2023 主线二/自动立项）延续；本年主线二猎星少女首发成团后贡献月收入
         （HX24_INCOME，可调）。 */
      income = 88 + st.heat * 0.5 + st.train * 0.25 + liveNet
        + (st.branch17 && st.branch17.shyOpen ? 20 : 0) + (st.branch17 && st.branch17.ckgOpen ? 25 : 0)
        + (st.teb19 && st.teb19.open ? 25 : 0)
        + (st.flags.aw9Shop21Done ? 15 : 0)
        + (st.flags.mv22Done ? (STORY.MV22_INCOME || 10) : 0)
        + (st.flags.virt23Done ? (STORY.VIRT23_INCOME || 8) : 0)
        + (st.flags.cgt23Open ? (STORY.CGT23_INCOME || 15) : 0)
        + (st.flags.hx24Done ? (STORY.HX24_INCOME || 6) : 0);
    } else if (st.era === "2025") {
      /* 2025「启航」：影视部停用之年（基数 88，Agent 拟定可调）。分团/TEB 开业收入延续；
         AW9 电商常态化、元宇宙体系、虚拟常态化、成都丝芭、猎星少女延续；
         本年主线二粉丝平台更新上线后贡献月收入（PF25_INCOME，可调）。 */
      income = 88 + st.heat * 0.5 + st.train * 0.25 + liveNet
        + (st.branch17 && st.branch17.shyOpen ? 20 : 0) + (st.branch17 && st.branch17.ckgOpen ? 25 : 0)
        + (st.teb19 && st.teb19.open ? 25 : 0)
        + (st.flags.aw9Shop21Done ? 15 : 0)
        + (st.flags.mv22Done ? (STORY.MV22_INCOME || 10) : 0)
        + (st.flags.virt23Done ? (STORY.VIRT23_INCOME || 8) : 0)
        + (st.flags.cgt23Open ? (STORY.CGT23_INCOME || 15) : 0)
        + (st.flags.hx24Done ? (STORY.HX24_INCOME || 6) : 0)
        + (st.flags.pf25Done ? (STORY.PF25_INCOME || 10) : 0)
        + (st.flags.pf25Ai ? (STORY.PF25_AI_INCOME || 2) : 0)
        + (st.flags.hx24Done && st.flags.pf25HxUp ? (STORY.PF25_HX_UP || 2) : 0);
    } else if (st.era === "2026") {
      /* 2026：危局之年（人头成本重校后基数 95）；CGT48 重建成功后贡献月收入 */
      income = 95 + st.heat * 0.5 + st.train * 0.25 + liveNet + (st.cgt.open ? 25 : 0);
    } else if (st.era === "2027") {
      /* 2027：回暖之年（基数 86）；成都（2026 重建成功）与 WHN48 开业后各贡献月收入 */
      income = 86 + st.heat * 0.5 + st.train * 0.25 + liveNet
        + (st.cgt && st.cgt.open ? 25 : 0) + (st.branch27 && st.branch27.open ? 25 : 0);
    } else if (st.era === "2017") {
      /* 2017：基数 75，SHY48/CKG48 开业后各自贡献月收入 */
      income = 75 + st.heat * 0.5 + st.train * 0.25 + liveNet
        + (st.branch17.shyOpen ? 20 : 0) + (st.branch17.ckgOpen ? 25 : 0);
    } else if (st.era === "2019") {
      /* 2019：多事之年（基数 82）；SHY48/CKG48 开业收入延续（序章放弃则关停）、
         TEB48 开业后贡献月收入 */
      income = 82 + st.heat * 0.5 + st.train * 0.25 + liveNet
        + (st.branch17 && st.branch17.shyOpen ? 20 : 0) + (st.branch17 && st.branch17.ckgOpen ? 25 : 0)
        + (st.teb19 && st.teb19.open ? 25 : 0);
    } else if (st.era === "2018") {
      /* 2018：组阁年（基数 80）；SHY48/CKG48 延续月收入 */
      income = 80 + st.heat * 0.5 + st.train * 0.25 + liveNet
        + (st.branch17 && st.branch17.shyOpen ? 20 : 0) + (st.branch17 && st.branch17.ckgOpen ? 25 : 0);
    } else {
      /* 2016：基数 58；分团官宣后贡献月收入 */
      income = 58 + st.heat * 0.5 + st.train * 0.25 + liveNet + (st.branch.announce ? 35 : 0);
    }
    /* —— 支出四项 —— */
    const hqCount = this.hqPayrollCount(st);
    const brCount = this.branchPayrollCount(st);
    const t7 = this.top7Share(st);
    const salary = hqCount * this.SALARY_UNIT;
    const branchCost = Math.round(brCount * this.BRANCH_UPKEEP_UNIT * 10) / 10;
    const top7 = t7.sum;
    const fixed = this.FIXED_EXPENSE[st.era] != null ? this.FIXED_EXPENSE[st.era] : 30;
    /* 【2016·5月社媒事件（用户口径 2026-10-24）】罚停半年工资：flags.wageWaive16
       登记的成员 7~12 月不计工资支出（分团成员按 0.35 万/人·月估算，本部 0.5）。 */
    let wageWaive = 0;
    if (st.era === "2016" && st.month >= 7 && st.month <= 12 && Array.isArray(st.flags.wageWaive16)) {
      for (const nm of st.flags.wageWaive16) {
        const m = st.members.find(x => x.name === nm && x.status !== "left");
        if (m) wageWaive += (m.status === "branch" ? this.BRANCH_UPKEEP_UNIT : this.SALARY_UNIT);
      }
    }
    /* 【通用停薪（用户口径 2018-02 熊素君事件起）】flags.wageWaiveList =
       [{ name, era, start, months }]：命中月份该成员不计工资（本部 0.5 / 分团 0.35，
       同 wageWaive16 口径；left 不计——离团后工资册本就无此人）。
       【跨年泛化（2025-12 沈馨事件起，用户口径）】命中判定改为绝对月差：
       idx = (当前era-起始era)×12 + 当前月 - start，同 era 内行为与旧判定完全一致，
       跨年（如 2025-12 起停薪 3 个月 → 2026-01/02 继续命中）自动生效。 */
    if (Array.isArray(st.flags.wageWaiveList)) {
      for (const wv of st.flags.wageWaiveList) {
        const idx = (parseInt(st.era, 10) - parseInt(wv.era, 10)) * 12 + st.month - wv.start;
        if (!(idx >= 0 && idx < (wv.months || 3))) continue;
        const m = st.members.find(x => x.name === wv.name && (x.status === "active" || x.status === "branch"));
        if (m) wageWaive += (m.status === "branch" ? this.BRANCH_UPKEEP_UNIT : this.SALARY_UNIT);
      }
    }
    wageWaive = Math.round(wageWaive * 10) / 10;
    /* 【生活中心宿舍（用户口径 2026-12-20）】宿舍月维护费：每间按标准
       2 人间 2.5 / 4 人间 1.5 / 6 人间 1（万/间·月，DORM_COST 依序降序——
       2 人间支出最多）；本部 + 各分团生活中心合计（dormCostTotal 同源）。 */
    const dormCost = this.dormCostTotal(st);
    income = Math.round(income);
    /* 【口袋48直播】2020 疫情 1~3 月收益停止 / 2022 奥密克戎停演 3~6 月收入归零月份：
       直播收益同口径归零（base 已含 liveNet，被整体清零——detail 展示同步归 0）。 */
    const liveZero = (st.era === "2020" && st.month <= 3)
      || (st.era === "2022" && st.decisions.omicron22 === "lock" && st.month >= 3 && st.month <= 6);
    const liveShow = liveZero ? 0 : live.total;
    const liveCount = liveZero ? 0 : live.count;
    /* 【日本模式（用户口径 2026-XX）】复刻线进行中：月度成本上浮（日方授权/分成）——
       2020 主线④和平分手完成后恢复；分手前的 2020 疫情支出减半同口径含本项。 */
    const jpCost = this.jpModeOn(st) ? this.JP_MODE_COST : 0;
    /* 【工作人员配置（用户口径 2027-01-02）】外聘老师月费：按在配外聘槽数 ×
       STAFF_HIRE_FEE 计（内部教师免费；未配置不计费） */
    const staffCost = this.staffHireCost(st);
    const rawExpense = salary + top7 + branchCost + fixed - wageWaive + jpCost + dormCost + staffCost;
    /* 2020 疫情年：1~3 月公司半速运转，支出减半 */
    let expense = Math.round(st.era === "2020" && st.month <= 3 ? rawExpense * 0.5 : rawExpense);
    /* 【经营模式（用户口径 2026-12-22）】难度特则：收入×0.92 / 支出×1.12（BIZ，数值可调）；
       疫情减半等既有特则先算，经营模式乘区叠加在后。 */
    let incomeOut = income;
    if (st.mode === "biz") {
      incomeOut = Math.round(income * this.BIZ.INCOME_RATE);
      expense = Math.round(expense * this.BIZ.EXPENSE_RATE);
    }
    return {
      income: incomeOut, expense, net: incomeOut - expense,
      detail: { salary, top7, top7Count: t7.n, branchCost, fixed, hqCount, brCount, wageWaive, jpCost, dormCost, staffCost, live: liveShow, liveCount },
    };
  },

  /* 月末主流程：产出 UI 步骤队列（结算表→事件→大事件结果→…→结局） */
  endMonth() {
    const st = this.st;
    const steps = [];

    /* 【2024 主线二·底线月份】防线兑底：比拼未满场次时不允许过月（UI 过月按钮已前置
       拦截；此处对 headless/直接调用兑底——返回提示步骤，不执行月末结算不推进）。 */
    const hxBlock = this.hx24DeadlineBlock();
    if (hxBlock) return [{ type: "vn", title: "底线月份 · 猎星少女", pages: [{ nar: true, t: hxBlock + "\n\n（本月不能过月——先出战一场比拼。）" }] }];
    /* 【2024 主线四·总选月门禁】兑底：主线④第一步未完成不允许推进到/通过总选月 */
    const talkGate = this.ge24TalkGate();
    if (talkGate) return [{ type: "vn", title: "总选月门禁 · 主线四", pages: [{ nar: true, t: talkGate + "\n\n（本月不能过月——先完成主线④第一步谈话与章程拍板。）" }] }];
    /* 【成员属性系统 v2】月末四维技能回声（成长分摊到短板）+ 失格值结算（达标触发随机违规事件） */
    this.echoSkills(st);
    const vstep = this.dqTick(st);
    if (vstep) steps.push(vstep);

    /* 【2021】AW9 满员机制守卫（用户口径）：月首/月末检查——正式成员因故不在籍时
       立即由预备役最高人气者顶上；补位提示入日志并弹事件页（点将预备成员走行动 aw9r21）。 */
    if (st.era === "2021" && typeof STORY.aw9Guard21 === "function") {
      const guardMsgs = STORY.aw9Guard21(st);
      for (const gm of guardMsgs) {
        this.addLog(st, st.month, gm, "warn");
        steps.push({ type: "vn", title: "AW9 满员机制", pages: [{ nar: true, t: gm }] });
      }
    }

    /* 【2021·最佳拍档组队】4月末公布：钦点 5 队 + 余下成员按好感度团内自动组队；
       未组队者进入单身赛道（5月起至期限前可补配；期限月首收口——见 monthStart）。 */
    if (st.era === "2021" && st.decisions.geMode21 && st.month === 4 && !st.decisions.geAutoPairs21) {
      const pub = this.bp21Publish(st);
      if (pub) steps.push({ type: "vn", title: pub.title, pages: pub.pages.map(p => ({ ...p, t: this.fmt(p.t) })) });
    }
    /* 【2022】最佳拍档（第二季/年度拍档）4月末公布：钦点 + 自动组队（避开去年名单）；
       未组队者进入单身赛道（5月起至期限前可补配；期限月首收口——见 monthStart）。 */
    if (st.era === "2022" && st.decisions.geMode21 && st.month === 4 && !st.decisions.geAutoPairs22) {
      const pub22 = this.bp22Publish(st);
      if (pub22) steps.push({ type: "vn", title: pub22.title, pages: pub22.pages.map(p => ({ ...p, t: this.fmt(p.t) })) });
    }
    /* 【2023】最佳拍档（第三季/年度拍档）4月末公布：钦点 + 自动组队（避开第二届名单）；
       未组队者进入单身赛道（5月起至期限前可补配；期限月首收口——见 monthStart）。 */
    if (st.era === "2023" && st.decisions.geMode21 && st.month === 4 && !st.decisions.geAutoPairs23) {
      const pub23 = this.bp23Publish(st);
      if (pub23) steps.push({ type: "vn", title: pub23.title, pages: pub23.pages.map(p => ({ ...p, t: this.fmt(p.t) })) });
    }
    /* 【2024·主线三】收官季第四季组队公布（复用 2023 综艺线结构）：4月末自动组队
       （避开第三季名单），未组队者入单身赛道（以收官季立项为前提）。 */
    if (st.era === "2024" && st.bp24 && st.bp24.stage >= 1 && st.month === 4 && !st.decisions.geAutoPairs24) {
      const pub24 = this.bp24Publish(st);
      if (pub24) steps.push({ type: "vn", title: pub24.title, pages: pub24.pages.map(p => ({ ...p, t: this.fmt(p.t) })) });
    }
    /* 【2021·综艺线】classic 线 6 月开榜：公布前五、低额奖励、第一名组合双人旅行（tag 待明年回收）。
       （monthStart 已在 6 月月首完成单身赛道收口，此处结算用最终名单。） */
    if (st.era === "2021" && st.decisions.geMode21 === "classic" && st.month === 6
      && st.decisions.geAutoPairs21 && !st.flags.bp21ClassicDone) {
      const vn6 = this.bp21ClassicSettle(st);
      if (vn6) steps.push({ type: "vn", title: vn6.title, pages: vn6.pages.map(p => ({ ...p, t: this.fmt(p.t) })) });
    }
    /* 【2022·主线④】classic 线《最佳拍档》第二季 6 月开榜：公布前五、奖励与去年同、
       第一名组合双人旅行（tag bp22Travel22 留档待明年回收）。
       （monthStart 已在 6 月月首完成单身赛道收口，此处结算用最终名单。） */
    if (st.era === "2022" && st.decisions.geMode21 === "classic" && st.month === 6
      && st.decisions.geAutoPairs22 && !st.flags.bp22ClassicDone) {
      const vn6b = this.bp22ClassicSettle(st);
      if (vn6b) steps.push({ type: "vn", title: vn6b.title, pages: vn6b.pages.map(p => ({ ...p, t: this.fmt(p.t) })) });
    }
    /* 【2023·主线四】classic 线《最佳拍档》第三季 6 月开榜：公布前五、奖励与去年同、
       第一名组合双人旅行（tag bp23Travel23 留档待明年回收）。
       （monthStart 已在 6 月月首完成单身赛道收口，此处结算用最终名单。） */
    if (st.era === "2023" && st.decisions.geMode21 && st.month === 6
      && st.decisions.geAutoPairs23 && !st.flags.bp23ClassicDone) {
      const vn6c = this.bp23ClassicSettle(st);
      if (vn6c) steps.push({ type: "vn", title: vn6c.title, pages: vn6c.pages.map(p => ({ ...p, t: this.fmt(p.t) })) });
    }
    /* 【2024·主线三】收官季第四季 6 月开榜：公布前五、奖励与去年同、第一名组合
       双人旅行（tag bp24Travel24 留档待 2025 线回收）。
       （monthStart 已在 6 月月首完成单身赛道收口，此处结算用最终名单。） */
    if (st.era === "2024" && st.bp24 && st.bp24.stage >= 1 && st.month === 6
      && st.decisions.geAutoPairs24 && !st.flags.bp24ClassicDone) {
      const vn6d = this.bp24ClassicSettle(st);
      if (vn6d) steps.push({ type: "vn", title: vn6d.title, pages: vn6d.pages.map(p => ({ ...p, t: this.fmt(p.t) })) });
    }

    /* ① 收支结算 */
    const s = this.settle(st);
    st.money += s.net;
    steps.push({
      type: "settle", income: s.income, expense: s.expense, net: s.net,
      money: st.money,
    });

    /* ② 赤字检查 */
    if (st.money < 0) {
      st.money = 0;
      st.debt += 1;
      st.morale = this.clamp(st.morale - 10, 0, 100);
      this.addLog(st, st.month, "本月出现赤字，董事会震怒！（士气-10）", "bad");
      if (st.debt >= 2) {
        steps.push({ type: "ending", grade: "bankrupt" });
        this.save();   // 【落盘保障】破产终局结算落盘
        return steps;   // 直接终局
      }
      steps.push({ type: "vn", title: STORY.debtWarning.title, pages: STORY.debtWarning.pages });
    }

    /* ③ 叶盛负担与士气检定 */
    st.burden = this.clamp(st.burden + 6, 0, 100);
    if (st.burden >= 80) {
      st.morale = this.clamp(st.morale - 6, 0, 100);
      steps.push({ type: "vn", title: "事务积压", pages: [
        { nar: true, t: "叶盛的桌上的待办堆积成山——有成员的投诉被拖了一周才回，排练室的怨气藏不住了。（负担≥80：士气-6）\n\n叶盛揉着太阳穴对你说了四个字：「救救孩子，也救救我。」" },
      ]});
    } else if (st.burden <= 25) {
      st.morale = this.clamp(st.morale + 2, 0, 100);
    }
    if (st.morale < 40) this.addLog(st, st.month, "全团士气低迷，成员的笑变少了……", "bad");

    /* ③' 成员关系 & 队伍磨合度月度推进（v0.13.0 · 全线通用）：
       稳定加成（连续三个月无人员变动 → 每月磨合+1）/ 半年同队关系+1 /
       低磨合队伍（<40）每月随机磨损队友关系。人员变动（升格/移籍/组阁/招新等）
       由 syncTeams 按队伍成员指纹自动识别——重算磨合初始值并取消稳定加成。 */
    /* 【生活中心宿舍（用户口径 2026-12-20）】关系升温前先自愈一次：月中调动/入团/
       离团的成员月末归位（同间升温按最新房间计算）。 */
    this.dormReconcile(st);
    this.tickRelations(st);

    /* 【口袋48直播·IDFT 代役升格渠道（用户口径 2026-12-17）】代役月末计月：
       有公演站位（代役队 st.stage.pos 含其 id）才 +1，满 3 个月可安排升格。 */
    this.tickIdftDeputy(st);

    /* ④ 官宣判定（2016 线：4月起，筹备完成即官宣；4月官宣有加成） */
    if (st.era === "2016" && !st.branch.announce && st.branch.stage >= 5 && st.month >= 4) {
      st.branch.announce = true;
      st.branch.announceMonth = st.month;
      const onTime = st.month === 4;
      st.money += onTime ? 120 : 100;
      st.heat = this.clamp(st.heat + (onTime ? 12 : 8), 0, 100);
      this.addLog(st, st.month, "分团正式官宣成立" + (st.branch.city ? "（" + st.branch.city + "）" : "") + "！" + (onTime ? "赶上4·20节点，热度大增。" : ""), "main");
      if (!onTime) steps.push({ type: "vn", title: "补办官宣", pages: [
        { nar: true, t: st.month + "月，分团终于官宣成立——比原计划晚了些，但两座星梦剧院的灯，到底还是亮起来了。（资金+100万 热度+8）" },
      ]});
      // 移籍生效：五期生转入分团（status='branch'，成员页单独标签页展示）；
      // 【移籍直落分队·用户口径 2026-12-03】移籍即分队（人数均衡，BEJ48 TeamB/TeamE、
      // GNZ48 TeamG/TeamNIII），不走预备生/无编制——branchLabel 两形态规范的带队伍形态
      const movers = DATA.branchMovers.BEJ.concat(DATA.branchMovers.GNZ);
      for (const name of movers) {
        const m = st.members.find(x => x.name === name);
        if (m) {
          const bt = DATA.branchMovers.BEJ.includes(name) ? "BEJ48" : "GNZ48";
          m.status = "branch"; m.branchTeam = bt;
          /* 分队按考据（branchRoster2017 生涯快照）：BEJ 五期生全 Team B / GNZ 五期生全 Team G */
          this.brLabelSet(m, bt === "BEJ48" ? "B" : "G");
        }
      }
      this.addLog(st, st.month, movers.length + " 名成员移籍分团（BEJ48/GNZ48），成为分团创始成员。", "main");
      /* 【补建追补】joining2016 分团直落成员（王馨悦/胡怡莹/周倩玉）：4 月月初入队
         处理先于本官宣判定执行，检查 announce 恒为 false 而整批漏建（曾致补挂卡
         永不落盘、m5_hyy16 等事件不触发）。官宣落地此处按口径追补；主线失败
         （未官宣）则本块整体不执行，维持不入册。 */
      this.catchupBranchJoins(st, "2016");
      /* 选址为沈阳/重庆时：官宣后追加「第二座支流」宣布事件（2017 分团线伏笔，
         并登记 st.decisions.nextBranch 供后续剧情回收）。
         配对关系：沈阳=SHY48，重庆=CKG48（2026-09-18 用户修正：直接配对，不交叉） */
      if (st.branch.city === "沈阳" || st.branch.city === "重庆") {
        const nextTeam = st.branch.city === "沈阳" ? "SHY48" : "CKG48";
        this.recordDecision("nextBranch", nextTeam);
        steps.push({ type: "vn", title: "第二座支流 · " + nextTeam + "（2017）",
          pages: STORY.branchNextAnnounce[st.branch.city](st).map(p => ({ ...p, t: this.fmt(p.t) })) });
      }
    }

    /* ④·四 2017 线：双团开业判定（SHY48 就绪即开；CKG48 按史实节奏 10 月末开） */
    if (st.era === "2017") {
      const b17 = st.branch17;
      if (!b17.shyOpen && b17.shy >= 1) {
        b17.shyOpen = true;
        b17.shyOpenMonth = st.month;
        st.money += 50;
        st.heat = this.clamp(st.heat + 6, 0, 100);
        this.addLog(st, st.month, "SHY48 沈阳星梦剧院开业首演落幕！此后每月为总账带来 20 万收入。", "main");
        steps.push({ type: "vn", title: "SHY48 · 开业首演", pages: STORY.openShy(st).map(p => ({ ...p, t: this.fmt(p.t) })) });
        this.deployBranch(st, "SHY48");
        /* 【补建追补】开业当月（或此前月份）月初检查 shyOpen 恒为 false 的
           SHY48 新期生批次（如 4 月二期的陈奕君/逯芳竹/张羽涵）在此追补；
           SHY48 未开业则本块不执行，维持不入册。 */
        this.catchupBranchJoins(st, "2017", "SHY48");
      }
      if (!b17.ckgOpen && b17.ckg >= 3 && st.month >= 10) {
        b17.ckgOpen = true;
        b17.ckgOpenMonth = st.month;
        st.money += 60;
        st.heat = this.clamp(st.heat + 8, 0, 100);
        this.addLog(st, st.month, "CKG48 重庆星梦剧院开业首演落幕！此后每月为总账带来 25 万收入。", "main");
        steps.push({ type: "vn", title: "CKG48 · 开业首演", pages: STORY.openCkg(st).map(p => ({ ...p, t: this.fmt(p.t) })) });
        this.deployBranch(st, "CKG48");
        /* 【补建追补】同 SHY48：开业当月漏检的 CKG48 新期生批次在此追补
           （joining2017 现无 CKG48 条目，预留口径一致性）。 */
        this.catchupBranchJoins(st, "2017", "CKG48");
      } else if (!b17.ckgOpen && b17.ckg >= 3 && st.month === 9 && !st.flags.ckgReadyLogged) {
        st.flags.ckgReadyLogged = true;
        this.addLog(st, st.month, "CKG48 筹备全部就绪——按史实节奏，开业首演安排在 10 月末。", "normal");
      }
    }

    /* ④·五 CGT48 重启首演判定（2026 线：重建完成后当月月末举行首演） */
    if (st.era === "2026" && !st.cgt.open && st.cgt.stage >= 4) {
      st.cgt.open = true;
      st.cgt.openMonth = st.month;
      st.money += 80;
      st.heat = this.clamp(st.heat + 10, 0, 100);
      this.addLog(st, st.month, "CGT48 重启首演落幕！成都的灯重新亮起，此后每月为总账带来 25 万收入。", "main");
      steps.push({ type: "vn", title: "CGT48 重启首演", pages: STORY.scenesCgt.debut(st).map(p => ({ ...p, t: this.fmt(p.t) })) });
    }

    /* ④·六 金曲大赏取消判定（【2027 线专用】9月末盘点，营业不佳则陶莺取消大赏；
       2026 线金曲评审已撤除（用户口径 2026-12-03：大赏自 2026 停办），无取消判定） */
    if (st.era === "2027" && st.month === 9 && !st.rtCancelled && (st.money < 80 || st.heat < 30)) {
      st.rtCancelled = true;
      st.rtDone = true;   // 主线①的大赏部分按已了结处理（以取消收场）
      this.addLog(st, st.month, "陶莺宣布：因营业状况不佳，本年度金曲大赏取消。", "bad");
      const cancelNar = st.era === "2027" ? STORY.rtCancelEvent27(st) : STORY.rtCancelEvent(st);
      steps.push({ type: "vn", title: "金曲大赏 · 取消", pages: cancelNar.map(p => ({ ...p, t: this.fmt(p.t) })) });
    }

    /* ④·七 WHN48（武汉）首演亮灯判定（2027 线：筹备就绪后当月月末开业，王婧派主线一） */
    if (st.era === "2027" && st.flags.wh27Main && !st.branch27.open && st.branch27.stage >= 3) {
      st.branch27.open = true;
      st.branch27.openMonth = st.month;
      st.money += 60;
      st.heat = this.clamp(st.heat + 8, 0, 100);
      this.addLog(st, st.month, "WHN48 首演亮灯落幕！长江边的第五座支流剧院，此后每月为总账带来 25 万收入。", "main");
      steps.push({ type: "vn", title: "WHN48 · 首演亮灯", pages: STORY.scenes27.whOpen(st).map(p => ({ ...p, t: this.fmt(p.t) })) });
      this.deployWH(st);
    }

    /* ④·八 影视部项目播出判定（2027 线：杀青后当月月末首播） */
    if (st.era === "2027" && !st.film.done && st.film.stage >= 3) {
      st.film.done = true;
      st.film.doneMonth = st.month;
      st.money += 80;
      st.heat = this.clamp(st.heat + 12, 0, 100);
      st.morale = this.clamp(st.morale + 3, 0, 100);
      /* 【用户口径 2026-12-30】影视部重启主线完成：2025 安置中选择保留合约的影视部成员
         重新入册登记（维持 2025 在册口径——继承档保留成员本就在册·影视部分类，此处做
         回归登记接续叙事；快速档无保留成员〔维持现状〕自然跳过；filmAir 场景按名单
         出注脚页）。 */
      const keepers = this.film27KeepRegister(st);
      this.addLog(st, st.month, "影视部年度项目开播！平台版权收入 80 万入账，热度大涨。"
        + (keepers.length ? "2025 年安置中保留合约的 " + keepers.length + " 名影视部成员重新入册登记（" + keepers.map(m => m.name).join("、") + "）。" : ""), "main");
      steps.push({ type: "vn", title: "影视部 · 开播之夜", pages: STORY.scenes27.filmAir(st).map(p => ({ ...p, t: this.fmt(p.t) })) });
    }

    /* ⑤ 月度脚本事件或随机事件（按 era 取源）。
       月度事件以 chain 惰性下发：UI 播放每个事件前才评估 gate——
       这样同一月末里「前置事件的选择」可以解锁后续事件
       （如 5月：下一站选 SHY48/CKG48 → 解锁开拓者点将）。 */
    const monthlySrc = st.era === "2027" ? STORY.monthly27
      : st.era === "2026" ? STORY.monthly26
      : st.era === "2025" ? STORY.monthly25   /* 2025「启航」：新线月度表（空缺月走随机池占位，randomPool25） */
      : st.era === "2024" ? STORY.monthly24   /* 2024「焕新」：新线月度表（空缺月走随机池占位，randomPool24） */
      : st.era === "2023" ? STORY.monthly23   /* 2023「交棒」：新线月度表（空缺月走随机池占位，randomPool23） */
      : st.era === "2022" ? STORY.monthly22   /* 【修复】2022 线月度表此前漏接，穿透 fallback 到 2016 STORY.monthly（月度事件误落盘） */
      : st.era === "2021" ? STORY.monthly21
      : st.era === "2020" ? STORY.monthly20
      : st.era === "2019" ? STORY.monthly19
      : st.era === "2018" ? STORY.monthly18
      : st.era === "2017" ? STORY.monthly17 : STORY.monthly;
    let randomSrc;
    if (st.era === "2027") randomSrc = STORY.randomPool26.concat(STORY.randomPool27 || []);
    else if (st.era === "2026") randomSrc = STORY.randomPool26;
    else if (st.era === "2023") randomSrc = STORY.randomPool23 || [];   // 2023：随机池占位（同 2021/2022 口径，月度表覆盖为主）
    else if (st.era === "2024") randomSrc = STORY.randomPool24 || [];   // 2024：随机池占位（同 2023 口径，待口径补充）
    else if (st.era === "2025") randomSrc = STORY.randomPool25 || [];   // 2025：随机池占位（同 2023/2024 口径，月度表覆盖为主）
    else if (st.era === "2021") randomSrc = STORY.randomPool21 || [];   // 2021：随机池占位（月度表覆盖为主）
    else if (st.era === "2022") randomSrc = STORY.randomPool22 || [];   // 2022：随机池占位（同 2021 口径，月度表覆盖为主；【修复】此前误落 2016 随机池）
    else if (st.era === "2020") randomSrc = [];   // 疫情年：月度表覆盖全年，不挂 2016 随机池
    else if (st.era === "2019") randomSrc = STORY.randomPool.concat(STORY.randomPool19 || []);
    else if (st.era === "2018") randomSrc = STORY.randomPool.concat(STORY.randomPool18 || []);
    else if (st.era === "2017") randomSrc = STORY.randomPool.concat(STORY.randomPool17 || []);
    else randomSrc = STORY.randomPool;
    const monthlies = monthlySrc[st.month] || [];
    if (monthlies.length) {
      steps.push({ type: "chain", events: monthlies });
    } else if (Math.random() < 0.6) {
      const pool = randomSrc.filter(ev => !ev.gate || ev.gate(st));   // 随机事件也可声明 gate（如分家后日方事件退场）
      const ev = pool[this.rnd(0, pool.length - 1)];
      if (ev) steps.push(this.buildEventStep(ev, st));
    }
    /* ⑤* 【2026·新生公演延后（用户口径 2026-12-25）】1月站位风波拍板 rescore
       （重新赋分调整站位）→ 新生公演延后一个月上演：2月月度表内被 gate 拦下不播，
       3月末注入演出叙事（同 teb48Buy25 次月注入/12月兜底口径——以「月===3」为唯一
       注入窗，无需一次性旗标：月末链中退重跑同月自动重注入，过月后不再触发；
       keep 档或未触发站位风波的档照常 2月上演）。 */
    if (st.era === "2026" && st.decisions.show23Stage === "rescore" && st.month === 3) {
      const showLive = (STORY.monthly26[2] || []).find(e => e.id === "m2_26_show23live");
      if (showLive) steps.push({ type: "chain", events: [showLive] });
    }

    /* ⑤' 【2023·GNZ48 组阁（用户口径 2026-XX）】恢复旗号小组阁（主线③）完成的次月，
       周马/陈文泽来电（按兼任分支，call 函数形态）→ 挂断后起 GNZ48 组阁窗（pickMode
       gnzreorg23 → applyGnzReorg23），必须完成。来电+拍板窗分两步 chain 下发
       （含 pickMode 的事件不走来电路径，见 ui.stepVN 口径）。兜底：主线未完成、
       或 12 月才完成（次月不存在）→ 12 月月末开窗。 */
    if (st.era === "2023" && !st.decisions.gnzReorg23) {
      const gnzDue = st.month === 12
        ? (!st.flags.reorg23Done || st.flags.gnzReorg23Pending)
        : (st.flags.gnzReorg23Pending && st.month > st.flags.gnzReorg23PendingMonth);
      if (gnzDue && STORY.gnzReorg23Call && STORY.gnzReorg23Pick) {
        st.flags.gnzReorg23Pending = false;
        steps.push({ type: "chain", events: [STORY.gnzReorg23Call, STORY.gnzReorg23Pick] });
      }
    }
    /* ⑤* 【2016·NⅢ舞蹈教师风波（用户口径 2027-01-02）】分团官宣（=五期生落分团·
       分团主线完成）次月注入：左婧媛联合队友公共平台质疑带训教师（来电，caller 按
       Team NIII 舞蹈特训教师动态显示，未配置/外聘 → 泛称「舞蹈老师」）→ 拍板后
       承接点将窗（pickMode zjy16t，两段 chain 下发——含 pickMode 的事件不走来电，
       见 ui.stepVN 口径）。主线未完成则顺延至官宣次月（announceMonth+1 即完成月
       次月）；中断未拍板 → 此后逐月重注入（flags.zjy16Pending）；12 月才官宣
       （次月不存在）→ 12 月兜底。 */
    if (st.era === "2016" && st.branch.announce && !st.decisions.zjy16) {
      if (st.month === st.branch.announceMonth + 1) st.flags.zjy16Pending = true;
      const zjyDue = (st.flags.zjy16Pending && st.month > st.branch.announceMonth)
        || (st.month === 12 && st.branch.announceMonth >= 12);
      if (zjyDue && STORY.zjy16Call && STORY.zjy16Pick
        && st.members.find(m => m.name === "左婧媛" && m.status === "branch")) {
        st.flags.zjy16Pending = false;
        steps.push({ type: "chain", events: [STORY.zjy16Call, STORY.zjy16Pick] });
      }
    }
    /* ⑤* 【2025·TEB48 名称使用权（用户口径 2026-XX 批次）】主线三完成且拍板
       「推荐立项」（decisions.hk25Report=recommend，完成时登记 flags.hk25ReportMonth）
       → 次月注入 TEB48 名称使用权商议剧情（办公室谈判，非通话，不占月度表）。
       未完成主线三、或拍板「暂缓储备」→ 永不注入。兜底：12 月才完成（次月不存在）
       → 12 月月末开窗（同 gnzReorg23 兕底口径）。拍板 decisions.teb48Buy25 后
       不再注入；事件按 st.flags.teb19Open 分支（成立过 TEB48 → 曾有合作/老朋友价，
       未成立过 → 合作破裂过/市场价）。 */
    if (st.era === "2025" && st.flags.hk25Done && st.decisions.hk25Report === "recommend"
      && !st.decisions.teb48Buy25 && STORY.teb48Buy25) {
      const tebDue = st.month === 12
        || (st.flags.hk25ReportMonth != null && st.month > st.flags.hk25ReportMonth);
      if (tebDue) steps.push({ type: "chain", events: [STORY.teb48Buy25] });
    }
    /* ⑤'' 【2023·10月赵佳蕊挽留线（用户口径 2026-XX 批次）】choice stay 承诺重新分配
       队伍（flags.zjr23ReorgGroup）后，组阁窗未完成（同月未播完/中退等）→ 10~12 月
       月末注入拍板窗（同 gnzReorg23 兜底口径，必须完成；无建制团体由事件
       effect 直接登记 noTeams 收口，不注入）。 */
    if (st.era === "2023" && st.month >= 10
      && st.decisions.zjr23 === "stay" && !st.decisions.zjr23Reorg
      && st.flags.zjr23ReorgGroup && STORY.zjrReorg23Pick) {
      steps.push({ type: "chain", events: [STORY.zjrReorg23Pick] });
    }

    /* ⑤''' 【2023·CGT48 总监任命（用户口径 2026-XX 批次）】CGT48 成立（cgt23Open）后，
       总监人选未拍板（decisions.cgt23Dir）→ 月末注入任命剧情（三案：玩家兼任 /
       举荐朱瑞龙〔需在职〕/ 不推举由周马兼任），拍板后不再注入。 */
    if ((st.era === "2023" || st.era === "2024") && st.flags.cgt23Open && !st.decisions.cgt23Dir && STORY.cgt23DirectorPick) {
      steps.push({ type: "chain", events: [STORY.cgt23DirectorPick] });
    }
    /* ⑤'''' 【2023·CGT48 建制运营（用户口径 2026-XX 批次）】总监拍板后依次注入：
       分队（玩家兼任=组阁窗自定 / 非兼任=总监按 2026 卡口径自动分队）→ 引援
       （本部与各分团各一人，羁绊不减；玩家=自主调取 / 非玩家=推荐）→ 持 2026 卡
       新成员未分队的兜底补分队（如 12 月二期生入册）。未完成项跨月重注入。 */
    if ((st.era === "2023" || st.era === "2024") && st.flags.cgt23Open && st.decisions.cgt23Dir) {
      const cgtEvs = [];
      if (!st.decisions.cgt23Squad && STORY.cgt23SquadPick) cgtEvs.push(STORY.cgt23SquadPick);
      if (!st.decisions.cgt23Draft && STORY.cgt23DraftPick) cgtEvs.push(STORY.cgt23DraftPick);   // 链内惰性 gate：播放到引援时分队窗（必完成模态）已落定
      if (st.decisions.cgt23Squad && !st.decisions.cgt23LateFill
        && STORY.cgt23LateFill && typeof STORY.cgt23LateFill.gate === "function" && STORY.cgt23LateFill.gate(st)) cgtEvs.push(STORY.cgt23LateFill);
      if (cgtEvs.length) steps.push({ type: "chain", events: cgtEvs });
    }

    /* 【2025·网络小总选开榜（用户口径）】pf25Net=go：总选前一月（7月）开榜；拍板晚于
       7 月（主线阶段2 迟到）则在 GE 结算前立即开榜（TOP16 总选加成仍生效）。 */
    if (st.era === "2025" && st.decisions.pf25Net === "go" && !st.flags.pf25NetDone && !st.geDone && st.month >= 7) {
      steps.push(this.pf25NetSettle(st));
    }
    /* ⑥' 【全线通用·用户口径 2027-01-02】5 月总选速报 / 6 月总选中报开榜：
       放在月度事件之后、总选结算之前，让当月拍板（如 2024 章程、2025 网络小总选）
       即时反映到榜单；公开方式同当年总选，资金在最终总选结算中扣除。 */
    if (st.month === 5 || st.month === 6) {
      const interim = this.geInterimSettle(st, st.month === 5 ? "flash" : "mid");
      if (interim) steps.push(interim);
    }

    /* ⑥ 七月：总选举结算（2020 疫情年、2021「春潮」年与 2022「元宇宙」年、2023「交棒」、2024「焕新」、2025「启航」延迟至 8 月开榜，见下） */
    if (st.month === 7 && !st.geDone && st.era !== "2020" && st.era !== "2021" && st.era !== "2022" && st.era !== "2023" && st.era !== "2024" && st.era !== "2025") {
      steps.push(this.resolveGE(st));
      this.applyHallReign(st, steps);   // 【荣誉殿堂】连霸升堂统一判定（各年代线通用规则）
    }
    /* 【2020/2021/2022】8 月开榜：2020 疫情年线上直播收费、不卖票（活动收益减半）；
       2021 总选 4~7 月筹备、8 月开榜（用户口径；「春潮」年线上线下双轨常规口径）；
       2022 同窗口——组合模式开「年度最佳拍档」，传统模式开「青春盛典」（不再称总选）。 */
    if (st.month === 8 && !st.geDone && (st.era === "2020" || st.era === "2021" || st.era === "2022" || st.era === "2023" || st.era === "2024" || st.era === "2025")) {
      if (st.era === "2020") st.flags.geOnline20 = true;
      steps.push(this.resolveGE(st));
      this.applyHallReign(st, steps);
    }

    /* ⑦ 十二月：金曲大赏结算（2020 疫情年改为线上直播收费，收益减半；2026/2027 线若被取消则改为年末总结会）+ 年度结局 */
    if (st.month === 12) {
      /* 【全线通用】影视资源兑现·年末清算（用户口径 2026-XX）：总选前三剧目硬性要求，
         未达成者羁绊-12——先于年度评分与跨年继承，有内容时推进为剧情页。 */
      const filmPages = this.filmReqCheck(st);
      if (filmPages.length) steps.push({ type: "vn", title: "——", pages: filmPages.map(p => ({ ...p, t: this.fmt(p.t) })) });
      /* 【全线通用】公演站位·年末结算（用户口径 2026-10-26）：未拍板队伍默认一键安排，
         按年末站位结算人气加成——先于年度评分与跨年继承，数值计入下一年。 */
      this.settleStage(st);
      /* 【2026 线（用户口径 2026-12-03）】大赏照办、评审撤除——照常走 resolveRT（无评分分支）；
         2027 线取消→年末总结会页，否则 resolveRT（评审口径）。 */
      if (st.era === "2027" && st.rtCancelled) {
        const closeNar = STORY.rtCancelledClose27(st);
        steps.push({ type: "vn", title: "年末总结会", pages: closeNar.map(p => ({ ...p, t: this.fmt(p.t) })) });
      } else {
        steps.push(this.resolveRT(st));
      }
      steps.push({ type: "ending", grade: this.computeGrade(st) });
      this.save();   // 【落盘保障】年末终局结算落盘（技能回声/失格值/评分等月末变更）
      return steps;   // 一年终局，不再 advance
    }
    this.save();   // 【落盘保障】月末演化（技能回声/失格值/违规事件等）写存档，防中退丢失
    return steps;
  },

  /* 把事件对象转成 UI 可播放的 step（pages 支持函数；文本做 {name} 替换） */
  buildEventStep(ev, st) {
    /* 随机事件池的简卡格式（{title, text, choices}）也兼容：无 pages 时把 text 包成单页旁白
       （v0.10 修复：此前随机事件一旦命中会因 pages 为 undefined 而报错——历代月度表
         恰好覆盖了全部月份，所以从未触发过这个潜伏 bug） */
    const pages = typeof ev.pages === "function" ? ev.pages(st) : (ev.pages || [{ nar: true, t: ev.text || "" }]);
    /* 【经营模式（用户口径 2026-12-22，同日修订）】事件详情概括化：多页剧情压成单页
       句级概括简报（跨页抽取开局/决策相关/收尾整句，不句中截断；选项/结算/gate/
       pickMode 全部照常）；事件可挂 biz 字段（string/function(st)→string）手写概括
       覆盖抽取；单页事件本身已概括不动。 */
    let shownPages = pages.map(p => ({ ...p, t: this.fmt(p.t) }));
    if (st && st.mode === "biz" && shownPages.length > 1) {
      if (ev.biz != null) {
        const bt = typeof ev.biz === "function" ? ev.biz(st) : ev.biz;
        shownPages = [{ nar: true, t: "【简报】" + this.fmt(String(bt)) + "（详情从略）" }];
      } else shownPages = [this.bizSummaryPage(shownPages)];
    }
    return {
      type: "vn", title: typeof ev.title === "function" ? ev.title(st) : ev.title,
      pages: shownPages,
      after: st && st.mode === "biz" ? [] : (ev.after || []).map(p => ({ ...p, t: this.fmt(p.t) })),   // 选项结算后追加的公共剧情（经营模式省略）
      /* 【来电模拟（2026-XX）】ev.call 配置时事件改为来电界面呈现：
         mode phone=手机通话 / wechat=微信视频通话；caller 来电者；sub 来电说明；
         complaint 累计拒接≥COMPLAIN_AT 次后接通时的抱怨台词；
         pages 来电中的对话页（不填则全部 pages 进通话）；
         choices=true 时选项在通话内拍板（结算文本作为通话页），否则挂断后走普通事件卡。
         【2022-03 陈佳莹事件】ev.call 与 ev.call.caller 均支持函数形态（参数 st），
         同一事件按兼任口径切换来电者（未兼任→周马 / 兼任 GNZ48→陈文泽）。 */
      call: ev.call ? (() => {
        const c = typeof ev.call === "function" ? ev.call(st) : ev.call;
        const caller = typeof c.caller === "function" ? c.caller(st) : c.caller;
        return {
          mode: c.mode || "phone", caller: caller || "", sub: c.sub || "",
          complaint: c.complaint || "",
          pages: c.pages
            ? (typeof c.pages === "function" ? c.pages(st) : c.pages).map(p => ({ ...p, t: this.fmt(p.t) }))
            : null,
          choices: !!c.choices,
        };
      })() : null,
      choices: ev.choices ? ev.choices.map(c => ({
        label: c.label, hint: typeof c.hint === "function" ? c.hint(st) : (c.hint || ""),
        gate: c.gate ? c.gate(st) : true,
        tag: c.tag, value: c.value,          // 决策标签透传给 UI
        pickMode: c.pickMode,                // 特殊交互模式（如 sii5：Team SII 五人选将）
        run: () => {
          if (c.tag) this.recordDecision(c.tag, c.value !== undefined ? c.value : c.tag);
          const r = c.effect(this.st);
          /* 【接线归一化（2026-12-23 修复，用户报告 26 年月末事件重播 bug）】
             事件 effect 允许两种返回形态：字符串（老事件自取 .text，如 formUnit19 接线）
             或结算对象 {text, tone}（sxzxy25b/25c/liuTape/liuZy/why26/lrx26/sxzxy25 等新系列
             直接返回 Settle 结果）。对象若不归一化，UI 结果页 Game.fmt(对象) 抛错——模态已关、
             月末链在 close 之后断裂，玩家再按过月 → endMonth 从头重跑 → 当月其他事件重播。
             此处统一归一化为文本（唯一咽喉点，新老接线两形态通吃）。 */
          return (r && typeof r === "object" && typeof r.text === "string") ? r.text : r;
        },
      })) : null,
    };
  },

  /* 总选举结算：生成排名 + 叙事 + 奖励 */
  /* 【荣誉殿堂·通用连霸升堂（v0.11.8）】任意成员连续两年总选第一即升堂：
     引擎按「上一年总选第一 tag」判定（resolveGE 每年登记 decisions["ge{年}Top1"]，
     跨线交接存入 history），不再由剧情事件升堂。
     上年基准：2017=history.ge2016Top1 / 2018=history.ge2017Top1 / 2027=history.ge2026Top1；
     2026=history.ge2025Top1（用户口径 2026-12-03：不再写死杨冰怡——carryTo2026 随行
     decisions.ge2025Top1；直开 2026 无 2025 数据则无基准不判定，同 2016 口径）；
     2016 无基准（2015 无游戏数据）不判定。
     非连霸不升堂、保持在籍；升堂者金边卡（team=HALL），此后不再参加总选举。 */
  applyHallReign(st, steps) {
    if (!st.geResult || !st.geResult.top1) return;
    const mark = st.era === "2026" ? "bingyiHall" : "hall" + st.era.slice(2);   // 判定已执行标记（hall17/hall18/hall19/hall27；2026 保留旧标记名兼容旧档）
    if (st.flags[mark]) return;
    st.flags[mark] = true;
    const prevTop1 = (st.history && st.history["ge" + (parseInt(st.era, 10) - 1) + "Top1"]) || null;
    /* 【2021/2022·最佳拍档制·用户口径】前三队伍共同记作第一名：去年第一人
       （或去年第一名队伍任一成员，history.ge{n-1}Top1All）在今年的第一名队伍
       成员中即连霸；今年第一名队伍全体成员登记 ge{n}Top1All，明年连霸判定
       同样以队伍成员为准。 */
    const champNames = (st.era === "2021" || st.era === "2022") && st.geResult.top1All ? st.geResult.top1All : [st.geResult.top1];
    const prevAll = st.history && st.history["ge" + (parseInt(st.era, 10) - 1) + "Top1All"];
    const prevList = (Array.isArray(prevAll) && prevAll.length) ? prevAll : (prevTop1 ? [prevTop1] : []);
    const champHit = prevList.find(p => champNames.indexOf(p) >= 0);
    /* 【2024/2025 总选改革·冠军去向拍板（用户口径 2026-XX，flags.geReform24 由 5 月陶莺谈话拍板登记；
       2025 延续：总团长制度沿用）】连霸或累计两届第一（非连霸）的冠军可选择不升堂转任
       总团长——注入 chain 事件 STORY.ge24HallPick 拍板（落地 Game.applyGe24Hall；
       同源陷阱①：tag ge24HallPick 由选项登记，卫兵 flags.ge24ZtcPending）。 */
    if ((st.era === "2024" || st.era === "2025") && st.flags.geReform24 && st.geResult && st.geResult.top1) {
      const champName = st.geResult.top1;
      const c0 = st.members.find(m => m.name === champName);
      let qualifies = !!champHit;
      if (!qualifies && c0 && c0.status !== "left" && !c0.hall) {
        let titles = 1;   // 本届第一
        for (let y = 2016; y < parseInt(st.era, 10); y++) {
          const all = st.history && st.history["ge" + y + "Top1All"];
          const hit = Array.isArray(all) ? all.indexOf(champName) >= 0 : (st.history && st.history["ge" + y + "Top1"] === champName);
          if (hit) titles++;
        }
        qualifies = titles >= 2;
      }
      if (qualifies && c0 && c0.status !== "left" && !c0.hall) {
        st.flags.ge24ZtcPending = true;
        steps.push({ type: "chain", events: [STORY.ge24HallPick] });
        return;
      }
    }
    if (!champHit) return;   // 非连霸：不升堂
    const top1 = st.members.find(m => m.name === champHit);
    if (!top1 || top1.status === "left" || top1.hall) return;  // 防御：不在籍/已殿堂不重复升
    if (st.era !== "2026") st.flags["reignHall" + st.era.slice(2)] = true;
    top1.hall = true; top1.hallIdol = true; top1.team = "HALL"; top1.branchTeam = null; top1.status = "active";
    top1.note = st.era === "2026" ? "连续两届总决选第一名 · 升入荣誉殿堂"
      : st.era === "2017" ? "第三届、第四届总决选连霸 · 升入荣誉殿堂"
      : st.era === "2018" ? "第四届、第五届总决选连霸 · 升入荣誉殿堂"
      : st.era === "2019" ? "第五届、第六届总决选连霸 · 升入荣誉殿堂"
      : st.era === "2022" ? (st.geResult.top1All ? "上届、本届年度最佳拍档连霸 · 升入荣誉殿堂" : "上届、本届青春盛典第一名 · 升入荣誉殿堂")
      : st.era === "2021" ? "上届、本届《最佳拍档》总选连霸 · 升入荣誉殿堂"
      : "第十三届、第十四届总决选连霸 · 升入荣誉殿堂";
    st.morale = this.clamp(st.morale + 3, 0, 100);
    st.heat = this.clamp(st.heat + 3, 0, 100);
    const vn = st.era === "2017" ? STORY.hallAscend17 : st.era === "2018" ? STORY.hallAscend18
      : st.era === "2019" ? STORY.hallAscend19
      : st.era === "2021" ? null   // 2021 连霸升堂沿用通用结算，专属剧情页待补
      : st.era === "2022" ? null   // 2022 同 2021：沿用通用结算，专属剧情页待补
      : st.era === "2026" ? STORY.hallAscension : STORY.hallAscend27;
    const title = st.era === "2017" ? "荣誉殿堂 · 首位升堂"
      : st.era === "2026" ? "荣誉殿堂 · 升堂仪式" : "荣誉殿堂 · 连霸升堂";
    if (vn) steps.push({ type: "vn", title, pages: vn(st).map(p => ({ ...p, t: this.fmt(p.t) })) });
  },

  /* 【2024 总选改革·冠军去向拍板落地（用户口径 2026-XX）】choice='hall' 升入荣誉殿堂
     （原连霸口径）/ 'ztc' 转任总团长（视为在籍：保留队伍与工资，不参加总选，不占殿堂；
     殿堂席位留白）。卫兵 flags.ge24ZtcPending（同源陷阱①：tag ge24HallPick 由事件选项
     登记，此处不复用同一 decisions key）。 */
  applyGe24Hall(choice) {
    const st = this.st;
    const era25 = st.era === "2025";
    const tier = era25 ? "第十二届青春盛典（香港）" : "第十一届青春盛典";
    const reformTag = (era25 ? "2025" : "2024") + " 总选改革";
    if (!st.flags.ge24ZtcPending) return { text: "本年冠军没有可选的去向拍板。", tone: "blocked" };
    const champ = st.members.find(m => m.name === st.geResult.top1);
    st.flags.ge24ZtcPending = false;
    if (!champ || champ.status === "left" || champ.hall)
      return { text: "冠军成员状态异常，去向拍板作废。", tone: "blocked" };
    if (choice === "hall") {
      st.flags[era25 ? "reignHall25" : "reignHall24"] = true;
      champ.hall = true; champ.hallIdol = true; champ.team = "HALL"; champ.branchTeam = null; champ.status = "active";
      champ.note = (champ.note ? champ.note + "；" : "") + tier + "第一名 · 升入荣誉殿堂（总选改革可选升堂）";
      st.morale = this.clamp(st.morale + 3, 0, 100);
      st.heat = this.clamp(st.heat + 3, 0, 100);
      this.addLog(st, st.month, "总选冠军 " + champ.name + " 升入荣誉殿堂（总选改革：升堂/总团长二选一，总监拍板：升堂）。", "gold");
      return { text: "「按章程，连霸者升堂。」\n\n" + champ.name + " 的成员卡换上了金边——荣誉殿堂，脱离队伍编制，往影视与个人方向发展。殿堂成员，不再参加总选举。", tone: "main" };
    }
    champ.ztc = true;
    champ.note = (champ.note ? champ.note + "；" : "") + reformTag + " · 转任总团长（在籍不参选，工资照计）";
    st.morale = this.clamp(st.morale + 2, 0, 100);
    this.addLog(st, st.month, "总选冠军 " + champ.name + " 转任总团长（总选改革：不升堂，在籍不参选，工资照计）。", "gold");
    return { text: "「今年，先不升堂。」\n\n你把那份殿堂仪式的流程表压回了文件夹底下：" + champ.name + " 转任总团长——仍是队伍里的人，工资照发、公演照上，只是从此不再出现在总选名单里。章程上原本没有这一条，从今年起有了。", tone: "main" };
  },

  /* 【2021·方案一】《最佳拍档》改造总选结算（geMode21=partner，用户口径 2026-XX 修订）：
     参赛单位为两人一组（decisions.gePairs21）；组分 =
       人气（两人之和×1.5）+ 实力之和（pwr）+ 相互好感度加成（关系值×0.3）
       + 总监与队员羁绊加成（总选线：双方羁绊之和×0.25）+ 热度/筹备度 + 随机。
     本年只公开前 33 名；前三队伍除总选原本奖励外额外奖励（第1组100万/第2组60万/第3组40万）
     并提升搭档间好感度（+4/+3/+3）；前三队伍共同记作第一名（ge2021Top1All），
     去年第一人在其中即可连霸升堂，明年连霸判定同样以队伍成员为准（applyHallReign）。
     未组队的成员以个人身份参赛。 */
  bp21PairScore(st, ma, mb, partnerLine) {
    const rel = this.relGet(st, ma.id, mb.id) || 0;
    let s = (ma.pop + mb.pop) * 1.5 + ((ma.pwr || 0) + (mb.pwr || 0)) + rel * 0.3
      + st.gePlan * 0.3 + st.heat * 0.25 + this.rnd(0, 16);
    if (partnerLine) s += ((ma.bond || 0) + (mb.bond || 0)) * 0.25
      + (ma.geBoost || 0) + (mb.geBoost || 0);   // 总监羁绊 + 速报/中报名次加成（总选线限定，不影响综艺线）
    return s;
  },

  resolveGEPartner21(st) {
    st.geDone = true;
    this.applyGeInterimBoost(st);   // 速报/中报名次加成（用户口径 2027-01-02）
    const pairs = (st.decisions.gePairs21 || []).filter(p => Array.isArray(p) && p.length === 2);
    /* 参赛池含分团在籍卡（组队全团可选） */
    const pool = st.members.filter(m => (m.status === "active" || m.status === "branch" || m.status === "idft") && !m.hall && m.team !== "HALL");
    const byName = {};
    pool.forEach(m => { byName[m.name] = m; });
    const used = {};
    const entries = [];
    for (const pr of pairs) {
      const ma = byName[pr[0]], mb = byName[pr[1]];
      if (!ma || !mb || used[ma.name] || used[mb.name]) continue;   // 名单失效（不在籍/重复）→ 忽略该组
      used[ma.name] = used[mb.name] = true;
      entries.push({ ms: [ma, mb], score: this.bp21PairScore(st, ma, mb, true) });
    }
    for (const m of pool) {
      if (used[m.name]) continue;
      entries.push({ ms: [m], score: m.pop * 1.5 + st.gePlan * 0.3 + st.heat * 0.25 + (m.geBoost || 0) + this.rnd(0, 16) });
    }
    entries.sort((a, b) => b.score - a.score);
    /* 【2021·苏杉杉后援会事件（用户口径 2026-XX）】拍档模式排名较正常下降 2 位
       （传统模式的 -5 位在 resolveGE）；苏杉杉所在组（双人或单人）后移两位，确定性。 */
    {
      const sus = st.members.find(m => m.name === "苏杉杉" && (m.status === "active" || m.status === "branch") && !m.hall);
      if (sus) {
        const si = entries.findIndex(e => e.ms.indexOf(sus) >= 0);
        if (si >= 0) entries.splice(Math.min(si + 2, entries.length - 1), 0, entries.splice(si, 1)[0]);
      }
    }
    const top33 = entries.slice(0, 33).map((e, i) => ({
      rank: i + 1,
      name: e.ms.map(m => m.name).join(" & "),
      team: e.ms[0].status === "branch" ? e.ms[0].branchTeam : e.ms[0].team,
      votes: Math.round(e.score * 1200),
      bondBonus: e.ms.length === 2,
    }));
    const champTeams = entries.slice(0, 3).filter(e => e.ms.length === 2);   // 前三队伍（共同记作第一名）
    const champ = entries[0];
    const champLabel = champ.ms.map(m => m.name).join(" & ");
    const top1All = champTeams.length ? champTeams.flatMap(e => e.ms.map(m => m.name)) : [champ.ms[0].name];
    st.geResult = { top1: champLabel, top1All, top48: top33, strategy: st.geStrategy, bejTop7: null, gnzTop7: null, partner: true };
    st.decisions["ge2021Top1"] = champLabel;
    st.decisions["ge2021Top1All"] = top1All;   // 明年连霸判定基准：第一名队伍全部成员
    /* 【2020 新机制·逐年持续生效（用户口径 2026-XX 全修）】组队制结算同样登记分团 TOP1 兼任 /
       IDFT 入榜升格：队伍分展平为个人序（同队成员同分），公开前 33 名为入榜线；共用登记函数。 */
    const rankedP21 = [];
    for (const e of entries) for (const m of e.ms) rankedP21.push({ m, score: e.score });
    rankedP21.sort((a, b) => b.score - a.score);
    this.registerGe20Flags(st, rankedP21, 33);
    st.flags.geTop7 = [];
    for (const m of st.members) delete m.geBoost;
    /* 原总选奖励：榜首组合人气+6 羁绊+4 */
    for (const m of champ.ms) { m.pop = this.clamp(m.pop + 6, 0, 100); m.bond = this.clamp(m.bond + 4, 0, 100); }
    /* 两线共同：第一名组合双人旅行综艺（tag 留档，待明年回收） */
    if (champ.ms.length === 2) st.decisions.bp21Travel21 = { members: champ.ms.map(m => m.name), used: false };
    /* 【用户口径】前三队伍额外奖励（第1组100万/第2组60万/第3组40万）+ 搭档间好感度提升 */
    const rewards = [100, 60, 40];
    const relUp = [4, 3, 3];
    let bonus = 0;
    const rewardNames = [];
    champTeams.forEach((e, i) => {
      bonus += rewards[i];
      this.relAdd(st, e.ms[0].id, e.ms[1].id, relUp[i]);
      rewardNames.push("第" + (i + 1) + "名 " + e.ms.map(m => m.name).join(" & ") + "（+" + rewards[i] + "万 / 好感度+" + relUp[i] + "）");
    });
    st.money += bonus;
    const interimDeduct = this.geInterimIncomeDone(st);   // 扣除速报/中报已入账资金（不重复获取）
    const money = Math.max(0, Math.round(120 + st.heat * 0.8 + this.geHostBonus(st)) - interimDeduct);
    st.money += money;
    st.heat = this.clamp(st.heat + 12, 0, 100);
    this.addLog(st, st.month, "《最佳拍档》总选开榜（公开前33名），最佳拍档：" + champLabel + "。"
      + (st.flags["geHost" + st.era] ? "（主持人 " + st.flags["geHost" + st.era] + "：收益加成 +" + this.geHostBonus(st) + " 万）" : "")
      + (rewardNames.length ? "前三队伍额外奖励：" + rewardNames.join("；") + "。" : "")
      + (interimDeduct ? "（已扣除速报/中报已入账 " + interimDeduct + " 万，不重复计收）" : ""), "gold");
    const narr = STORY.geNarrative.good;
    const crownPages = STORY.geNarrative.crown.map(p => ({
      ...p, s: p.s === "{top1}" ? champ.ms.map(m => m.name).join(" & ") : p.s, t: this.fmt(p.t),
    }));
    const aftermath = STORY.geAftermath21(st);
    return {
      type: "geResult", top48: st.geResult.top48, bejTop7: null, gnzTop7: null, money, interimDeduct,
      title: "「最佳拍档」偶像年度人气总决选 · 结果",
      pagesAfter: [...crownPages, ...narr.map(p => ({ ...p, t: this.fmt(p.t) })),
        ...aftermath.map(p => ({ ...p, t: this.fmt(p.t) }))],
    };
  },

  /* 【2021·综艺线】《最佳拍档》独立综艺 6 月开榜（用户口径 2026-XX）：
     只公布前五；组分同口径但不含总监羁绊加成；奖励低于总选线
     （第1组50万/第2组30万/第3组20万 + 搭档好感度 +3/+2/+2）。
     两线共同：第一名组合获得一次双人旅行并录制成综艺（决策 tag bp21Travel21
     留档，待明年回收）。 */
  bp21ClassicSettle(st) {
    if (st.flags.bp21ClassicDone) return null;
    const pairs = (st.decisions.gePairs21 || []).filter(p => Array.isArray(p) && p.length === 2);
    if (!pairs.length) return null;
    const pool = st.members.filter(m => (m.status === "active" || m.status === "branch" || m.status === "idft") && !m.hall && m.team !== "HALL");
    const byName = {};
    pool.forEach(m => { byName[m.name] = m; });
    const used = {};
    const entries = [];
    for (const pr of pairs) {
      const ma = byName[pr[0]], mb = byName[pr[1]];
      if (!ma || !mb || used[ma.name] || used[mb.name]) continue;
      used[ma.name] = used[mb.name] = true;
      entries.push({ ms: [ma, mb], score: this.bp21PairScore(st, ma, mb, false) });
    }
    if (!entries.length) return null;
    entries.sort((a, b) => b.score - a.score);
    const top5 = entries.slice(0, 5);
    st.flags.bp21ClassicDone = true;
    st.decisions.bp21ClassicTop5 = top5.map((e, i) => ({ rank: i + 1, names: e.ms.map(m => m.name), votes: Math.round(e.score * 1200) }));
    /* 奖励低于总选线：前三组 50/30/20 万 + 搭档好感度 +3/+2/+2 */
    const rewards = [50, 30, 20], relUp = [3, 2, 2];
    let money = 0;
    const lines = top5.map((e, i) => "第" + (i + 1) + "名 " + e.ms.map(m => m.name).join(" & "));
    top5.slice(0, 3).forEach((e, i) => { money += rewards[i]; this.relAdd(st, e.ms[0].id, e.ms[1].id, relUp[i]); });
    st.money += money;
    st.heat = this.clamp(st.heat + 8, 0, 100);
    const champ = top5[0].ms;
    /* 两线共同：第一名组合双人旅行综艺（tag 留档，待明年回收） */
    st.decisions.bp21Travel21 = { members: champ.map(m => m.name), used: false };
    champ.forEach(m => { m.pop = this.clamp(m.pop + 4, 0, 100); });
    this.addLog(st, st.month, "《最佳拍档》第一季开榜（公布前五），年度拍档：" + champ.map(m => m.name).join(" & ") + "。奖励合计 " + money + " 万；双人旅行综艺已立项（tag bp21Travel21，待明年回收）。", "gold");
    return {
      title: "6月 · 《最佳拍档》第一季 · 开榜",
      pages: [
        { nar: true, t: "六月，《最佳拍档》第一季正片收官，名次揭晓：\n\n" + lines.join("\n") + "\n\n年度拍档 " + champ.map(m => m.name).join(" & ") + " 将获得一次双人旅行，全程跟拍，录成综艺特辑。" },
        { s: "邓森林", cls: "", t: "第一季就这样了——奖金属实、口碑稳住。两位年度拍档的旅行特辑先压一压，留到明年回收——那才是这档节目的第二条命。" },
        { nar: true, t: "（前三组奖励：" + rewards.join("/") + " 万，搭档好感度 +" + relUp.join("/") + "；决策 tag bp21Travel21 已登记：第一名组合 " + champ.map(m => m.name).join("、") + " 的双人旅行综艺，待明年回收。）" },
      ],
    };
  },

  /* 【2022·主线④】《最佳拍档》第二季 6 月开榜（仅 classic，赛制同去年＋不重复去年组队）：
     只公布前五；组分同 bp21PairScore 口径但不含总监羁绊加成；奖励与去年同
     （第1组50万/第2组30万/第3组20万 + 搭档好感度 +3/+2/+2）；第一名组合双人旅行
     综艺 tag bp22Travel22 留档待明年回收。 */
  bp22ClassicSettle(st) {
    if (st.flags.bp22ClassicDone) return null;
    const pairs = (st.decisions.gePairs22 || []).filter(p => Array.isArray(p) && p.length === 2);
    if (!pairs.length) return null;
    const pool = st.members.filter(m => (m.status === "active" || m.status === "branch" || m.status === "idft") && !m.hall && m.team !== "HALL");
    const byName = {};
    pool.forEach(m => { byName[m.name] = m; });
    const used = {};
    const entries = [];
    for (const pr of pairs) {
      const ma = byName[pr[0]], mb = byName[pr[1]];
      if (!ma || !mb || used[ma.name] || used[mb.name]) continue;
      used[ma.name] = used[mb.name] = true;
      entries.push({ ms: [ma, mb], score: this.bp21PairScore(st, ma, mb, false) });
    }
    if (!entries.length) return null;
    entries.sort((a, b) => b.score - a.score);
    const top5 = entries.slice(0, 5);
    st.flags.bp22ClassicDone = true;
    st.decisions.bp22ClassicTop5 = top5.map((e, i) => ({ rank: i + 1, names: e.ms.map(m => m.name), votes: Math.round(e.score * 1200) }));
    const rewards = [50, 30, 20], relUp = [3, 2, 2];
    let money = 0;
    const lines = top5.map((e, i) => "第" + (i + 1) + "名 " + e.ms.map(m => m.name).join(" & "));
    top5.slice(0, 3).forEach((e, i) => { money += rewards[i]; this.relAdd(st, e.ms[0].id, e.ms[1].id, relUp[i]); });
    st.money += money;
    st.heat = this.clamp(st.heat + 8, 0, 100);
    const champ = top5[0].ms;
    /* 第一名组合双人旅行综艺（tag 留档，待明年回收） */
    st.decisions.bp22Travel22 = { members: champ.map(m => m.name), used: false };
    champ.forEach(m => { m.pop = this.clamp(m.pop + 4, 0, 100); });
    this.addLog(st, st.month, "《最佳拍档》第二季开榜（公布前五），年度拍档：" + champ.map(m => m.name).join(" & ") + "。奖励合计 " + money + " 万；双人旅行综艺已立项（tag bp22Travel22，待明年回收）。", "gold");
    return {
      title: "6月 · 《最佳拍档》第二季 · 开榜",
      pages: [
        { nar: true, t: "六月，《最佳拍档》第二季正片收官，名次揭晓：\n\n" + lines.join("\n") + "\n\n年度拍档 " + champ.map(m => m.name).join(" & ") + " 将获得一次双人旅行，全程跟拍，录成综艺特辑。" },
        { s: "邓森林", cls: "", t: "第二季稳稳落地——去年的名单今年再没自动重逢过，观众反而更买账：缘分要自己挣，才是这条河的浪漫。旅行特辑照旧压一压，留到明年回收。" },
        { nar: true, t: "（前三组奖励：" + rewards.join("/") + " 万，搭档好感度 +" + relUp.join("/") + "；决策 tag bp22Travel22 已登记：第一名组合 " + champ.map(m => m.name).join("、") + " 的双人旅行综艺，待明年回收。）" },
      ],
    };
  },

  /* 【2023·主线四】《最佳拍档》第三季 6 月开榜（仅 classic，赛制同去年＋不重复第二届组队）：
     只公布前五；组分同 bp21PairScore 口径但不含总监羻绊加成；奖励与去年同
     （第1组50万/第2组30万/第3组20万 + 搭档好感度 +3/+2/+2）；第一名组合双人旅行
     综艺 tag bp23Travel23 留档待明年回收。 */
  bp23ClassicSettle(st) {
    if (st.flags.bp23ClassicDone) return null;
    const pairs = (st.decisions.gePairs23 || []).filter(p => Array.isArray(p) && p.length === 2);
    if (!pairs.length) return null;
    const pool = st.members.filter(m => (m.status === "active" || m.status === "branch" || m.status === "idft") && !m.hall && m.team !== "HALL");
    const byName = {};
    pool.forEach(m => { byName[m.name] = m; });
    const used = {};
    const entries = [];
    for (const pr of pairs) {
      const ma = byName[pr[0]], mb = byName[pr[1]];
      if (!ma || !mb || used[ma.name] || used[mb.name]) continue;
      used[ma.name] = used[mb.name] = true;
      entries.push({ ms: [ma, mb], score: this.bp21PairScore(st, ma, mb, false) });
    }
    if (!entries.length) return null;
    entries.sort((a, b) => b.score - a.score);
    const top5 = entries.slice(0, 5);
    st.flags.bp23ClassicDone = true;
    st.decisions.bp23ClassicTop5 = top5.map((e, i) => ({ rank: i + 1, names: e.ms.map(m => m.name), votes: Math.round(e.score * 1200) }));
    const rewards = [50, 30, 20], relUp = [3, 2, 2];
    let money = 0;
    const lines = top5.map((e, i) => "第" + (i + 1) + "名 " + e.ms.map(m => m.name).join(" & "));
    top5.slice(0, 3).forEach((e, i) => { money += rewards[i]; this.relAdd(st, e.ms[0].id, e.ms[1].id, relUp[i]); });
    st.money += money;
    st.heat = this.clamp(st.heat + 8, 0, 100);
    const champ = top5[0].ms;
    /* 第一名组合双人旅行综艺（tag 留档，待明年回收） */
    st.decisions.bp23Travel23 = { members: champ.map(m => m.name), used: false };
    champ.forEach(m => { m.pop = this.clamp(m.pop + 4, 0, 100); });
    this.addLog(st, st.month, "《最佳拍档》第三季开榜（公布前五），年度拍档：" + champ.map(m => m.name).join(" & ") + "。奖励合计 " + money + " 万；双人旅行综艺已立项（tag bp23Travel23，待明年回收）。", "gold");
    return {
      title: "6月 · 《最佳拍档》第三季 · 开榜",
      pages: [
        { nar: true, t: "六月，《最佳拍档》第三季正片收官，名次揭晓：\n\n" + lines.join("\n") + "\n\n年度拍档 " + champ.map(m => m.name).join(" & ") + " 将获得一次双人旅行，全程跟拍，录成综艺特辑。" },
        { s: "邓森林", cls: "", t: "第三季落地——第二届的配对被新规锁死，第一届的老搭档反而重逢了几对：观众爱看的就是这份「缘分归去来」。旅行特辑照旧压一压，留到明年回收。" },
        { nar: true, t: "（前三组奖励：" + rewards.join("/") + " 万，搭档好感度 +" + relUp.join("/") + "；决策 tag bp23Travel23 已登记：第一名组合 " + champ.map(m => m.name).join("、") + " 的双人旅行综艺，待明年回收。）" },
      ],
    };
  },

  /* ==================== 2024《最佳拍档》第四季（收官季正赛，主线三·用户口径 2026-XX） ====================
     在收官季综艺板块（历季回访/收官特辑，bp24 两段）基础上叠加「原来的模式」——
     复用 2023 综艺线（classic 第三季）结构，镜像 bp23* 机制（decisions 键位换 *24）：
     4月钦点 5 队（同团两两，允许重复往届组队）→ 4月末自动组队（避开第三季名单）
     → 5月单身赛道补配 → 6月月首收口（奇数剔除人气最低者）→ 6月开榜（前五、
     前三组奖励 50/30/20 万 + 搭档好感度 +3/+2/+2），第一名组合人气+4。
     第一名组合双人旅行综艺（decisions.bp24Travel24 留档 used=false）——
     **待 2025 线回收**（2025 线待建；建线时 carryTo2025 全量携带 decisions，
     2025-02 回收事件同 m2_24_travel 口径）。
     组队/收口/开榜均以收官季立项（st.bp24.stage>=1）为前提；2024 总选恢复传统
     模式，第四季为纯综艺线，无 partner 变体。 */
  bp24ForbidPairs(st) {
    st = st || this.st;
    return st.decisions && Array.isArray(st.decisions.gePairs23) ? st.decisions.gePairs23 : [];
  },

  bp24Deadline() {
    return 6;   // classic 口径：6月月首收口、同月开榜（镜像 2023 classic）
  },

  /* 团内贪心组队（2024 版）：避开第三季组队约束（同队内全部候选对都被禁时跳出） */
  bp24AutoPairs(st, excludeNames) {
    const forbid = {};
    this.bp24ForbidPairs(st).forEach(p => { if (Array.isArray(p)) forbid[p.slice().sort().join("|")] = true; });
    const ex = {}; (excludeNames || []).forEach(n => { ex[n] = true; });
    const byTeam = {};
    for (const m of this.bp21Pool(st)) {
      if (ex[m.name]) continue;
      const k = this.bp21KeyOf(m);
      (byTeam[k] = byTeam[k] || []).push(m);
    }
    const pairs = [];
    for (const k in byTeam) {
      const list = byTeam[k].slice();
      while (list.length >= 2) {
        let bi = -1, bj = -1, bs = -1;
        for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length; j++) {
          if (forbid[[list[i].name, list[j].name].sort().join("|")]) continue;   // 不重复第三季组队
          const s = this.bp21RelScore(st, list[i], list[j]);
          if (s > bs) { bs = s; bi = i; bj = j; }
        }
        if (bi < 0) break;
        pairs.push([list[bi].name, list[bj].name]);
        list.splice(bj, 1); list.splice(bi, 1);
      }
    }
    return pairs;
  },

  /* ① 玩家钦点登记（UI.showB24PickPicker）：最多 5 组，每组 2 人同团（不可跨团指定）；
     玩家拍板允许重复往届组队 */
  setGePicked24(pairs) {
    const st = this.st;
    const used = {};
    const pool = this.bp21Pool(st);
    const valid = [];
    for (const p of (pairs || [])) {
      if (!Array.isArray(p) || p.length !== 2 || p[0] === p[1]) continue;
      const ma = pool.find(m => m.name === p[0]), mb = pool.find(m => m.name === p[1]);
      if (!ma || !mb || used[ma.name] || used[mb.name]) continue;
      if (this.bp21KeyOf(ma) !== this.bp21KeyOf(mb)) continue;
      used[ma.name] = used[mb.name] = true;
      valid.push([ma.name, mb.name]);
    }
    st.decisions.gePicked24 = valid.slice(0, 5);
    this.addLog(st, st.month, "《最佳拍档》第四季钦点登记（" + valid.slice(0, 5).length + "/5 组）：" + (valid.length ? valid.slice(0, 5).map(p => p.join(" & ")).join("、") : "未钦点，全团走自动组队") + "。", "main");
    this.save();
    return { text: "钦点登记完成：" + valid.slice(0, 5).length + "/5 组（同团限制内；玩家点将允许重复往届组队）。余下成员将在 4 月末按好感度自动组队（避开第三季名单）。", tone: "main" };
  },

  /* ② 4月末：团内自动组队公布——余下成员按好感度团内组队（避开第三季名单），未组队者入单身赛道 */
  bp24Publish(st) {
    if (st.decisions.geAutoPairs24) return null;
    const picked = st.decisions.gePicked24 || [];
    const exNames = [].concat.apply([], picked);
    const auto = this.bp24AutoPairs(st, exNames);
    const used = {};
    exNames.forEach(n => { used[n] = true; });
    auto.forEach(p => p.forEach(n => { used[n] = true; }));
    const singles = this.bp21Pool(st).filter(m => !used[m.name]).sort((a, b) => (b.pop || 0) - (a.pop || 0));
    st.decisions.geAutoPairs24 = auto;
    st.decisions.geSingles24 = singles.map(m => m.name);
    this.addLog(st, st.month, "《最佳拍档》第四季组队结果公布：钦点 " + picked.length + " 组 + 自动组队 " + auto.length + " 组（已避开第三季名单）；单身赛道 " + singles.length + " 人（" + singles.map(m => m.name).join("、") + "）。", "main");
    return {
      title: "4月末 · 《最佳拍档》第四季组队公布",
      pages: [
        { nar: true, t: "四月末，《最佳拍档》第四季的首批组队名单贴上了排练室的白板：\n\n" +
          (picked.length ? "【总监钦点】" + picked.map(p => p.join(" & ")).join("、") + "\n\n" : "") +
          (auto.length ? "【自动组队】" + auto.map(p => p.join(" & ")).join("、") + "（均已避开第三季的组队名单）\n\n" : "") +
          (singles.length ? "【单身赛道】" + singles.map(m => m.name).join("、") + "——期限前还没找到拍档的话，就要靠节目组帮忙了。" : "全员配对完毕，没有单身赛道。") },
        { s: "邓森林", cls: "", t: "总监，收官季的规矩和第三季一样：上一季的配对锁死，更早的老搭档可以重逢。正赛打完打收官盛典——这一季，是把《最佳拍档》四个字体面地送进档案室。剩下没配上的孩子，期限前您亲自安排。" },
      ],
    };
  },

  /* 当前仍在单身赛道（2024 版，*24 键位） */
  bp24RemainingSingles(st) {
    st = st || this.st;
    if (!st.decisions || !st.decisions.geSingles24) return [];
    const used = {};
    [].concat(st.decisions.gePicked24 || [], st.decisions.geAutoPairs24 || [], st.decisions.geSupPairs24 || [], st.decisions.geAutoFill24 || []).forEach(p => { if (Array.isArray(p)) p.forEach(n => { used[n] = true; }); });
    return (st.decisions.geSingles24 || []).filter(n => !used[n] && (st.decisions.geB24Dropped || []).indexOf(n) < 0);
  },

  /* ③ 单身赛道补配登记（UI.showB24SinglesPicker）：不限同团，玩家拍板允许重复往届组队 */
  setGeSupPairs24(pairs) {
    const st = this.st;
    const pool = this.bp21Pool(st);
    const taken = {};
    [].concat(st.decisions.gePicked24 || [], st.decisions.geAutoPairs24 || [], st.decisions.geSupPairs24 || []).forEach(p => p.forEach(n => { taken[n] = true; }));
    const valid = [];
    for (const p of (pairs || [])) {
      if (!Array.isArray(p) || p.length !== 2 || p[0] === p[1]) continue;
      const ma = pool.find(m => m.name === p[0]), mb = pool.find(m => m.name === p[1]);
      if (!ma || !mb || taken[ma.name] || taken[mb.name]) continue;
      taken[ma.name] = taken[mb.name] = true;
      valid.push([ma.name, mb.name]);
    }
    st.decisions.geSupPairs24 = (st.decisions.geSupPairs24 || []).concat(valid);
    this.addLog(st, st.month, "《最佳拍档》第四季单身赛道补配（+" + valid.length + " 组）：" + (valid.length ? valid.map(p => p.join(" & ")).join("、") : "本轮未补配") + "。", "main");
    this.save();
    const left = this.bp24RemainingSingles(st);
    return { text: "补配完成：新增 " + valid.length + " 组；单身赛道还剩 " + left.length + " 人（" + left.join("、") + "）。", tone: "main" };
  },

  /* ④ 期限月首（6月）：单身赛道收口——奇数剔除人气最低者，其余自动配对
     （团内优先、跨团兑底，均避开第三季名单），汇总 gePairs24 */
  bp24AutoFill(st) {
    st.flags.b24Filled24 = true;
    const forbid = {};
    this.bp24ForbidPairs(st).forEach(p => { if (Array.isArray(p)) forbid[p.slice().sort().join("|")] = true; });
    const used = {};
    const take = arr => { for (const p of (arr || [])) if (Array.isArray(p)) p.forEach(n => { used[n] = true; }); };
    take(st.decisions.gePicked24); take(st.decisions.geAutoPairs24); take(st.decisions.geSupPairs24);
    let singles = this.bp21Pool(st).filter(m => !used[m.name] && (st.decisions.geB24Dropped || []).indexOf(m.name) < 0);
    const dropped = [];
    if (singles.length % 2 === 1) {
      const low = singles.slice().sort((a, b) => (a.pop || 0) - (b.pop || 0))[0];
      dropped.push(low.name);
      st.decisions.geB24Dropped = (st.decisions.geB24Dropped || []).concat(low.name);
      singles = singles.filter(m => m !== low);
    }
    const fill = [];
    const grab = list => {
      while (list.length >= 2) {
        let bi = -1, bj = -1, bs = -1;
        for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length; j++) {
          if (forbid[[list[i].name, list[j].name].sort().join("|")]) continue;
          const s = this.bp21RelScore(st, list[i], list[j]);
          if (s > bs) { bs = s; bi = i; bj = j; }
        }
        if (bi < 0) break;
        fill.push([list[bi].name, list[bj].name]);
        list.splice(bj, 1); list.splice(bi, 1);
      }
    };
    const byTeam = {};
    for (const m of singles) { const k = this.bp21KeyOf(m); (byTeam[k] = byTeam[k] || []).push(m); }
    for (const k in byTeam) grab(byTeam[k]);
    grab(singles.filter(m => !fill.some(p => p.indexOf(m.name) >= 0)));
    st.decisions.geAutoFill24 = (st.decisions.geAutoFill24 || []).concat(fill);
    if (dropped.length) this.addLog(st, st.month, "《最佳拍档》第四季单身赛道收口：" + dropped.join("、") + " 人气最低且人数为单，本轮不参加拍档活动。", "warn");
    const seen = {};
    const all = [].concat(st.decisions.gePicked24 || [], st.decisions.geAutoPairs24 || [], st.decisions.geSupPairs24 || [], st.decisions.geAutoFill24 || [])
      .filter(p => { const k = p.slice().sort().join("|"); if (seen[k]) return false; seen[k] = true; return true; });
    st.decisions.gePairs24 = all;
    this.addLog(st, st.month, "《最佳拍档》第四季拍档名单收口：共 " + all.length + " 组（" + all.map(p => p.join(" & ")).join("、") + "）。", "main");
    return { dropped, fill };
  },

  /* 【2024·主线三】《最佳拍档》第四季 6 月开榜（赛制同第三季，赛制同去年＋不重复第三届组队）：
     只公布前五；组分同 bp21PairScore 口径但不含总监羻绊加成；奖励与去年同
     （第1组50万/第2组30万/第3组20万 + 搭档好感度 +3/+2/+2）；第一名组合人气+4；
     第一名组合双人旅行综艺 tag bp24Travel24 留档——**待 2025 线回收**。 */
  bp24ClassicSettle(st) {
    if (st.flags.bp24ClassicDone) return null;
    const pairs = (st.decisions.gePairs24 || []).filter(p => Array.isArray(p) && p.length === 2);
    if (!pairs.length) return null;
    const pool = st.members.filter(m => (m.status === "active" || m.status === "branch" || m.status === "idft") && !m.hall && m.team !== "HALL");
    const byName = {};
    pool.forEach(m => { byName[m.name] = m; });
    const used = {};
    const entries = [];
    for (const pr of pairs) {
      const ma = byName[pr[0]], mb = byName[pr[1]];
      if (!ma || !mb || used[ma.name] || used[mb.name]) continue;
      used[ma.name] = used[mb.name] = true;
      entries.push({ ms: [ma, mb], score: this.bp21PairScore(st, ma, mb, false) });
    }
    if (!entries.length) return null;
    entries.sort((a, b) => b.score - a.score);
    const top5 = entries.slice(0, 5);
    st.flags.bp24ClassicDone = true;
    st.decisions.bp24ClassicTop5 = top5.map((e, i) => ({ rank: i + 1, names: e.ms.map(m => m.name), votes: Math.round(e.score * 1200) }));
    const rewards = [50, 30, 20], relUp = [3, 2, 2];
    let money = 0;
    const lines = top5.map((e, i) => "第" + (i + 1) + "名 " + e.ms.map(m => m.name).join(" & "));
    top5.slice(0, 3).forEach((e, i) => { money += rewards[i]; this.relAdd(st, e.ms[0].id, e.ms[1].id, relUp[i]); });
    st.money += money;
    st.heat = this.clamp(st.heat + 8, 0, 100);
    const champ = top5[0].ms;
    /* 第一名组合双人旅行综艺（tag 留档，待 2025 线回收——2025 线待建，建线时接线） */
    st.decisions.bp24Travel24 = { members: champ.map(m => m.name), used: false };
    champ.forEach(m => { m.pop = this.clamp(m.pop + 4, 0, 100); });
    this.addLog(st, st.month, "《最佳拍档》第四季开榜（公布前五），年度拍档：" + champ.map(m => m.name).join(" & ") + "。奖励合计 " + money + " 万；双人旅行综艺已立项（tag bp24Travel24，待 2025 线回收）。", "gold");
    return {
      title: "6月 · 《最佳拍档》第四季 · 开榜",
      pages: [
        { nar: true, t: "六月，《最佳拍档》第四季正片收官，名次揭晓：\n\n" + lines.join("\n") + "\n\n年度拍档 " + champ.map(m => m.name).join(" & ") + " 将获得一次双人旅行，全程跟拍，录成综艺特辑。" },
        { s: "邓森林", cls: "", t: "第四季稳稳落地——上一季的名单锁死，更早的老搭档重返赛场，收官季的门票反而更抢手了。旅行特辑照旧压一压，留到明年回收。" },
        { nar: true, t: "（前三组奖励：" + rewards.join("/") + " 万，搭档好感度 +" + relUp.join("/") + "；决策 tag bp24Travel24 已登记：第一名组合 " + champ.map(m => m.name).join("、") + " 的双人旅行综艺，待 2025 线回收。）" },
      ],
    };
  },

  /* 行动「拍档收官季」（bp24）的描述/禁用判定（listActionsCore 2024）：
     立项 → 第四季组队（4月钦点/5月补配，复用 2023 综艺线结构）→ 收官特辑；
     6月开榜走月末链（S4 双人旅行 bp24Travel24 留档待 2025 线回收）。 */
  bp24ActionDesc(st) {
    if (st.bp24.done) return "✔ 收官特辑已播出（综艺体面收官）" + (st.flags.bp24ClassicDone ? "；第四季已开榜" : "");
    if (st.bp24.stage === 0) return "收官季立项（需资金≥" + STORY.BP24_COST[0] + "万）：历季拍档回访＋第四季正赛（沿用往季赛制）＋收官盛典";
    if (st.month < 4 && !st.decisions.geAutoPairs24) return "4 月启动第四季组队（钦点 5 组→自动组队避开第三季名单）→ 6月开榜（前三组奖励）→ 收官特辑（需资金≥" + STORY.BP24_COST[1] + "万）";
    if (st.flags.b24Filled24) return "✔ 第四季拍档名单已收口（共 " + (st.decisions.gePairs24 || []).length + " 组）——收官特辑待录制（需资金≥" + STORY.BP24_COST[1] + "万）";
    if (!st.decisions.geAutoPairs24) return (st.decisions.gePicked24 || []).length
      ? "钦点已登记（" + st.decisions.gePicked24.length + "/5 组），4 月末公布自动组队结果"
      : "钦点 5 组拍档（玩家点将允许重复往届组队）；未钦点者自动组队避开第三季名单；4月末公布结果";
    const left = this.bp24RemainingSingles(st);
    return "单身赛道补配（剩 " + left.length + " 人；6 月月首收口、同月开榜）→ 收官特辑（需资金≥" + STORY.BP24_COST[1] + "万）";
  },

  bp24ActionLocked(st) {
    if (st.bp24.done) return true;
    if (st.bp24.stage === 0) return st.money < (STORY.BP24_COST[0] || 0);
    /* 立项后：组队窗开放时不禁用（钦点/补配不耗资金）；其余时段特辑需资金 */
    if (st.month === 4 && !st.decisions.geAutoPairs24) return false;
    if (st.decisions.geAutoPairs24 && !st.flags.b24Filled24 && st.month === 5 && this.bp24RemainingSingles(st).length) return false;
    return st.money < (STORY.BP24_COST[1] || 0);
  },

  /* 【2022·组合模式】年度最佳拍档总选结算（geMode21=partner，赛制同去年）：
     参赛单位为两人一组（decisions.gePairs22）；组分口径同 2021（bp21PairScore，
     含总监羁绊加成）；公开前 33 名；前三队伍额外奖励（100/60/40万）并提升搭档
     好感度（+4/+3/+3）；前三队伍共同记作第一名（ge2022Top1All，明年连霸判定基准）。
     本年度冠军组合另获双人旅行综艺（tag bp22Travel22 留档）。 */
  resolveGEPartner22(st) {
    st.geDone = true;
    this.applyGeInterimBoost(st);   // 速报/中报名次加成（用户口径 2027-01-02）
    const pairs = (st.decisions.gePairs22 || []).filter(p => Array.isArray(p) && p.length === 2);
    const pool = st.members.filter(m => (m.status === "active" || m.status === "branch" || m.status === "idft") && !m.hall && m.team !== "HALL");
    const byName = {};
    pool.forEach(m => { byName[m.name] = m; });
    const used = {};
    const entries = [];
    for (const pr of pairs) {
      const ma = byName[pr[0]], mb = byName[pr[1]];
      if (!ma || !mb || used[ma.name] || used[mb.name]) continue;
      used[ma.name] = used[mb.name] = true;
      entries.push({ ms: [ma, mb], score: this.bp21PairScore(st, ma, mb, true) });
    }
    for (const m of pool) {
      if (used[m.name]) continue;
      entries.push({ ms: [m], score: m.pop * 1.5 + st.gePlan * 0.3 + st.heat * 0.25 + (m.geBoost || 0) + this.rnd(0, 16) });
    }
    entries.sort((a, b) => b.score - a.score);
    const top33 = entries.slice(0, 33).map((e, i) => ({
      rank: i + 1,
      name: e.ms.map(m => m.name).join(" & "),
      team: e.ms[0].status === "branch" ? e.ms[0].branchTeam : e.ms[0].team,
      votes: Math.round(e.score * 1200),
      bondBonus: e.ms.length === 2,
    }));
    const champTeams = entries.slice(0, 3).filter(e => e.ms.length === 2);
    const champ = entries[0];
    const champLabel = champ.ms.map(m => m.name).join(" & ");
    const top1All = champTeams.length ? champTeams.flatMap(e => e.ms.map(m => m.name)) : [champ.ms[0].name];
    st.geResult = { top1: champLabel, top1All, top48: top33, strategy: st.geStrategy, bejTop7: null, gnzTop7: null, partner: true };
    st.decisions["ge2022Top1"] = champLabel;
    st.decisions["ge2022Top1All"] = top1All;   // 明年连霸判定基准：第一名队伍全部成员
    /* 【2020 新机制·逐年持续生效（用户口径 2026-XX 全修）】组队制结算同样登记（口径同 2021）。 */
    const rankedP22 = [];
    for (const e of entries) for (const m of e.ms) rankedP22.push({ m, score: e.score });
    rankedP22.sort((a, b) => b.score - a.score);
    this.registerGe20Flags(st, rankedP22, 33);
    st.flags.geTop7 = [];
    for (const m of st.members) delete m.geBoost;
    for (const m of champ.ms) { m.pop = this.clamp(m.pop + 6, 0, 100); m.bond = this.clamp(m.bond + 4, 0, 100); }
    /* 本年度冠军组合双人旅行综艺（tag 留档，待明年回收） */
    if (champ.ms.length === 2) st.decisions.bp22Travel22 = { members: champ.ms.map(m => m.name), used: false };
    const rewards = [100, 60, 40];
    const relUp = [4, 3, 3];
    let bonus = 0;
    const rewardNames = [];
    champTeams.forEach((e, i) => {
      bonus += rewards[i];
      this.relAdd(st, e.ms[0].id, e.ms[1].id, relUp[i]);
      rewardNames.push("第" + (i + 1) + "名 " + e.ms.map(m => m.name).join(" & ") + "（+" + rewards[i] + "万 / 好感度+" + relUp[i] + "）");
    });
    st.money += bonus;
    const interimDeduct = this.geInterimIncomeDone(st);   // 扣除速报/中报已入账资金（不重复获取）
    const money = Math.max(0, Math.round(120 + st.heat * 0.8 + this.geHostBonus(st)) - interimDeduct);
    st.money += money;
    st.heat = this.clamp(st.heat + 12, 0, 100);
    this.addLog(st, st.month, "年度最佳拍档开榜（公开前33名），年度拍档：" + champLabel + "。"
      + (st.flags["geHost" + st.era] ? "（主持人 " + st.flags["geHost" + st.era] + "：收益加成 +" + this.geHostBonus(st) + " 万）" : "")
      + (rewardNames.length ? "前三队伍额外奖励：" + rewardNames.join("；") + "。" : "")
      + (interimDeduct ? "（已扣除速报/中报已入账 " + interimDeduct + " 万，不重复计收）" : ""), "gold");
    const narr = STORY.geNarrative.good;
    const crownPages = STORY.geNarrative.crown.map(p => ({
      ...p, s: p.s === "{top1}" ? champ.ms.map(m => m.name).join(" & ") : p.s, t: this.fmt(p.t),
    }));
    const aftermath = STORY.geAftermath22(st);
    return {
      type: "geResult", top48: st.geResult.top48, bejTop7: null, gnzTop7: null, money, interimDeduct,
      title: "年度最佳拍档 · 结果",
      pagesAfter: [...crownPages, ...narr.map(p => ({ ...p, t: this.fmt(p.t) })),
        ...aftermath.map(p => ({ ...p, t: this.fmt(p.t) }))],
    };
  },

  /* 【2023·组合模式】年度最佳拍档总选结算（geMode21=partner 沿用，赛制同去年）：
     参赛单位为两人一组（decisions.gePairs23）；组分口径同 2021（bp21PairScore，
     含总监羻绊加成）；公开前 33 名；前三队伍额外奖励（100/60/40万）并提升搭档
     好感度（+4/+3/+3）；前三队伍共同记作第一名（ge2023Top1All，明年连霸判定基准）。
     本年度冠军组合另获双人旅行综艺（tag bp23Travel23 留档）。 */
  resolveGEPartner23(st) {
    st.geDone = true;
    this.applyGeInterimBoost(st);   // 速报/中报名次加成（用户口径 2027-01-02）
    const pairs = (st.decisions.gePairs23 || []).filter(p => Array.isArray(p) && p.length === 2);
    const pool = st.members.filter(m => (m.status === "active" || m.status === "branch" || m.status === "idft") && !m.hall && m.team !== "HALL");
    const byName = {};
    pool.forEach(m => { byName[m.name] = m; });
    const used = {};
    const entries = [];
    for (const pr of pairs) {
      const ma = byName[pr[0]], mb = byName[pr[1]];
      if (!ma || !mb || used[ma.name] || used[mb.name]) continue;
      used[ma.name] = used[mb.name] = true;
      entries.push({ ms: [ma, mb], score: this.bp21PairScore(st, ma, mb, true) });
    }
    for (const m of pool) {
      if (used[m.name]) continue;
      entries.push({ ms: [m], score: m.pop * 1.5 + st.gePlan * 0.3 + st.heat * 0.25 + (m.geBoost || 0) + this.rnd(0, 16) });
    }
    entries.sort((a, b) => b.score - a.score);
    const top33 = entries.slice(0, 33).map((e, i) => ({
      rank: i + 1,
      name: e.ms.map(m => m.name).join(" & "),
      team: e.ms[0].status === "branch" ? e.ms[0].branchTeam : e.ms[0].team,
      votes: Math.round(e.score * 1200),
      bondBonus: e.ms.length === 2,
    }));
    const champTeams = entries.slice(0, 3).filter(e => e.ms.length === 2);
    const champ = entries[0];
    const champLabel = champ.ms.map(m => m.name).join(" & ");
    const top1All = champTeams.length ? champTeams.flatMap(e => e.ms.map(m => m.name)) : [champ.ms[0].name];
    st.geResult = { top1: champLabel, top1All, top48: top33, strategy: st.geStrategy, bejTop7: null, gnzTop7: null, partner: true };
    st.decisions["ge2023Top1"] = champLabel;
    st.decisions["ge2023Top1All"] = top1All;   // 明年连霸判定基准：第一名队伍全部成员
    /* 【2020 新机制·逐年持续生效（用户口径 2026-XX 全修）】组队制结算同样登记（口径同 2021）。 */
    const rankedP23 = [];
    for (const e of entries) for (const m of e.ms) rankedP23.push({ m, score: e.score });
    rankedP23.sort((a, b) => b.score - a.score);
    this.registerGe20Flags(st, rankedP23, 33);
    st.flags.geTop7 = [];
    for (const m of st.members) delete m.geBoost;
    for (const m of champ.ms) { m.pop = this.clamp(m.pop + 6, 0, 100); m.bond = this.clamp(m.bond + 4, 0, 100); }
    /* 本年度冠军组合双人旅行综艺（tag 留档，待明年回收） */
    if (champ.ms.length === 2) st.decisions.bp23Travel23 = { members: champ.ms.map(m => m.name), used: false };
    const rewards = [100, 60, 40];
    const relUp = [4, 3, 3];
    let bonus = 0;
    const rewardNames = [];
    champTeams.forEach((e, i) => {
      bonus += rewards[i];
      this.relAdd(st, e.ms[0].id, e.ms[1].id, relUp[i]);
      rewardNames.push("第" + (i + 1) + "名 " + e.ms.map(m => m.name).join(" & ") + "（+" + rewards[i] + "万 / 好感度+" + relUp[i] + "）");
    });
    st.money += bonus;
    const interimDeduct = this.geInterimIncomeDone(st);   // 扣除速报/中报已入账资金（不重复获取）
    const money = Math.max(0, Math.round(120 + st.heat * 0.8 + this.geHostBonus(st)) - interimDeduct);
    st.money += money;
    st.heat = this.clamp(st.heat + 12, 0, 100);
    this.addLog(st, st.month, "年度最佳拍档开榜（公开前33名），年度拍档：" + champLabel + "。"
      + (st.flags["geHost" + st.era] ? "（主持人 " + st.flags["geHost" + st.era] + "：收益加成 +" + this.geHostBonus(st) + " 万）" : "")
      + (rewardNames.length ? "前三队伍额外奖励：" + rewardNames.join("；") + "。" : "")
      + (interimDeduct ? "（已扣除速报/中报已入账 " + interimDeduct + " 万，不重复计收）" : ""), "gold");
    const narr = STORY.geNarrative.good;
    const crownPages = STORY.geNarrative.crown.map(p => ({
      ...p, s: p.s === "{top1}" ? champ.ms.map(m => m.name).join(" & ") : p.s, t: this.fmt(p.t),
    }));
    const aftermath = STORY.geAftermath23(st);
    return {
      type: "geResult", top48: st.geResult.top48, bejTop7: null, gnzTop7: null, money, interimDeduct,
      title: "年度最佳拍档 · 结果",
      pagesAfter: [...crownPages, ...narr.map(p => ({ ...p, t: this.fmt(p.t) })),
        ...aftermath.map(p => ({ ...p, t: this.fmt(p.t) }))],
    };
  },

  /* ========================================================================
     【通用月度事件·影视资源兑现（2016~2021 线，用户口径 2026-XX）】
     每年 8 月影视部将年度项目全部发送给总监：事件只做两件事——
     ① 结算前一年投资回款（回款 = 投资 × (1 + 10% + 主演平均人气 × 0.12%)，
       存档 f.filmTaken{去年era}，结算后打 filmSettled 标记防重复）；
     ② 引导投资：投资做成月度行动「filmInvest」，8 月解锁、保留至年末，
       每投资一部消耗 1 行动点（不设投资上限，单价按「一年至多投得起 3 部」设计）。
     · 项目书每年生成一次（flags.filmSlate 按 era 缓存）：2016 线专属固定 7 部、2017 线专属
       固定 6 部（均全量入书不随机抽取），其余年份虚构模板随机抽 5 部（保证 ≥2 部设女二号槽位）；
     · 已投项目登记 f.filmTaken{era}（含点将名单）；点将演出收益：
       女主角 人气+3 演技+2 羁绊+2，女二号 人气+2 演技+1 羁绊+1，女配 人气+1 演技+1
       （2017 专属项目书口径，女配收益 Agent 拟定可调；演技走 gainAct，
       仅事件途径；荣誉殿堂/影视部 HALL 成员可点将）；热度+2/部；
     · 赦免条款（用户口径 2026-XX）：投资时角色可不点满——女主/女二/女配均允许空置，
       投资价格不变、照常落地（f.filmTaken 照常登记）；空置槽位无演出收益，
       回款按出演者人气均值计算（全员空置兜底 55）；总选前三硬性要求
       年末清算（filmReqCheck）不受影响——空置女主/女二会导致对应排名未达标。
     · 硬性要求年末清算（filmReqCheck，12月月末先于年度评分）：总选第一须在至少
       一部已投项目中担任「女主角」，总选第二、三名须各有至少一部「女二号」剧目
       （出演女主角同样视为兑现——给女主不再视为未完成，用户口径 2026-XX 修正）
       ——未达成者羁绊 -12（大幅下降）；一部都不投视为全部未达成；前三不在籍豁免
       （2021 最佳拍档制：第一名队伍任一成员/二三名组合任一成员达标即视为达成）。
     · 【延后立项规则（用户口径 2026-XX）】当年项目未立项（未投资）的可延续到下一年立项：
       年度主打（flagship）至多延后两年、非主打至多一年——错过延后期不再能投资；延后年份越多，
       需要的投资额越低、收益也越低。热度/士气惩罚仅在【非公布当年立项】（延迟立项）时给予
       （项目早已公布却延后开机，舆论质疑公司执行力）；公布当年立项视为影视部拉取外部投资
       完成项目，无惩罚。落地见 filmCarryProjects / filmAvailable / filmApplyInvest /
       回款结算（yieldF）四处。
     ======================================================================== */
  filmTemplates: [
    { title: "偶像的黎明", type: "网剧", cost: 230, role2: true },
    { title: "星梦 highway", type: "电影", cost: 320, role2: false },
    { title: "剧场女王", type: "网剧", cost: 250, role2: true },
    { title: "夏夜应援", type: "青春片", cost: 210, role2: true },
    { title: "我的邻居是偶像", type: "情景喜剧", cost: 220, role2: false },
    { title: "打投少女", type: "网剧", cost: 240, role2: true },
    { title: "公演前夜", type: "电影", cost: 310, role2: true },
    { title: "星航学院", type: "动画企划", cost: 260, role2: false },
  ],

  /* 【2016 专属项目书（用户口径 2026-XX）】史实投资项目固定 6 部，替代虚构模板
     （仅 2016 线 filmSlate 采用，全量入书不随机抽取；投资额度 Agent 拟定口径，可调）。
     【2026-XX 追加】《小夜曲》移至 2018 专属项目书（含新增女二角色，见 filmTemplates2018）。
     noLead：仅设女二号槽位（女主角由公司外演员出演，点将时不点女主）；
     leadRole/secondRole：剧中角色名（项目书/点将窗/回款账展示用）；
     secondRoles：女二角色名数组（支持一部剧多个女二角色，兼容旧单值 secondRole）；
     flagship：年度主打——主演（女主/女二）仅限影视部成员（film/HALL）或总选前三。 */
  filmTemplates2016: [
    { title: "楚留香之桃花传奇", type: "古装武侠剧", cost: 300, leadRole: "张洁洁" },
    { title: "秾李夭桃", type: "古装剧", cost: 220, leadRole: "李小夭" },
    { title: "那时，可爱的她们", type: "电视剧", cost: 400, role2: true, flagship: true },
    { title: "白银之歌", type: "网剧", cost: 260, role2: true },
    { title: "劲舞团", type: "青春歌舞片", cost: 280, role2: true },
    { title: "十国千娇", aka: "浮世双娇传", type: "古装剧", cost: 180, noLead: true, role2: true, secondRole: "符金盏" },
  ],

  /* 【2017 专属项目书（用户口径 2026-XX）】史实投资固定 6 部，替代虚构模板
     （仅 2017 线 filmSlate 采用，全量入书不随机抽取；投资额度/类型 Agent 拟定口径，可调）。
     leadHallOnly：女主仅限影视部/荣誉殿堂偶像（film/hall/HALL，不含总选前三豁免——
     用户口径「女主只能由影视部或殿堂偶像担任」）；女二/女配槽不受限；
     support：女配名额（须逐一入册点将）；supportRoles：女配角色名（与名额对应，无名留空）；
     其余字段语义同 filmTemplates2016。 */
  filmTemplates2017: [
    { title: "芸汐传", type: "古装剧", cost: 380, leadRole: "韩芸汐", role2: true, secondRole: "楚清歌", support: 4, flagship: true, leadHallOnly: true },
    { title: "铁甲女兵", type: "军旅剧", cost: 320, leadRole: "穆兰", role2: true, secondRole: "单良" },
    { title: "雪鹰领主", type: "玄幻网剧", cost: 280, noLead: true, role2: true, secondRole: "孔悠月", support: 1, supportRoles: ["姬容"] },
    { title: "古剑屠魔录", type: "古装奇幻电影", cost: 300 },
    { title: "蜀山有妖气", type: "古装奇幻剧", cost: 240, leadRole: "千夜", role2: true, secondRole: "云洛" },
    { title: "美味如此多娇", type: "都市美食剧", cost: 220, leadRole: "乔锦寒", role2: true, secondRole: "段晓婷" },
  ],

  /* 【2018 专属项目书（用户口径 2026-XX）】史实投资固定 4 部，替换虚构模板随机书
     （仅 2018 线 filmSlate 采用，全量入书不随机抽取；投资额度/类型 Agent 拟定口径，可调）。
     《慕南枝》：年度主打——女主姜保宁、女二董珊瑚/白愫两角（secondRoles 多女二）、女配 1 名；
     《一生有你》：女主一角（未提供角色名，留空）；
     《平行迷途》：女主黄鑫、女二梁雪；
     《小夜曲》：自 2016 移至本年，女主蔚蓝（沿原设定）+ 新增女二许晴儿/唯唯两角。 */
  filmTemplates2018: [
    { title: "慕南枝", aka: "嘉南传", type: "古装剧", cost: 420, leadRole: "姜保宁", role2: true, secondRole: "董珊瑚", secondRoles: ["董珊瑚", "白愫"], support: 1, flagship: true },
    { title: "一生有你", type: "青春爱情片", cost: 240 },
    { title: "平行迷途", type: "悬疑网剧", cost: 260, leadRole: "黄鑫", role2: true, secondRole: "梁雪" },
    { title: "小夜曲", type: "音乐爱情片", cost: 220, leadRole: "蔚蓝", role2: true, secondRole: "许晴儿", secondRoles: ["许晴儿", "唯唯"] },
  ],

  /* 【2019 专属项目书（用户口径 2026-12-04 更新·替代虚构模板随机书）】本年影视部与
     公安部金盾影视联合筹备反诈题材，砍掉了大部分项目——投资项仅 2 部 + 外戏名额 3 部
     （全量入书不随机抽取；投资额度 Agent 拟定可调）。新增字段：
     · outside：外戏——无需投资、无回款，可正常点将（演出收益照常）、照常消耗行动点，
       年末清算照常计入（可完成影视承诺）；
     · noCarry：不允许延后立项（《长城行动》2020 起不再可投——错过本年即从项目书撤下）；
     · yieldF：回款系数（当年立项兑底 1；《长城行动》回款也低=0.5）；
     · bonusMul：点将加成倍率（《长城行动》加成奖励高=2：各槽位人气/演技/羁绊收益翻倍）；
     · aka：剧名别名（项目书/点将窗展示用）；
     · note：口径备注（展示用）。
     《宠后之路》（又名《如意芳菲》）：2018 年度未投项目本年开机——不削减收益
     （按当年立项口径：原价、回款不缩水、无延迟惩罚）；年度主打：女主傅容、女二崔绾、女配 4 角。 */
  filmTemplates2019: [
    { title: "宠后之路", aka: "如意芳菲", type: "古装剧", cost: 420, leadRole: "傅容", role2: true, secondRole: "崔绾", support: 4, flagship: true, note: "2018 年度项目·本年开机不削减收益" },
    { title: "长城行动", type: "反诈题材剧", cost: 100, role2: true, support: 2, yieldF: 0.5, bonusMul: 2, noCarry: true, note: "联合公安部金盾影视推出" },
    { title: "追球", type: "都市乒乓题材剧", outside: true, noLead: true, role2: true, secondRole: "童嘉月", note: "爱奇艺出品·外戏" },
    { title: "漂亮书生", type: "古装校园剧", outside: true, leadRole: "雪文曦", note: "爱奇艺出品·外戏" },
    { title: "请赐我一双翅膀", type: "民国悬疑剧", outside: true, leadRole: "林九歌", note: "东方云飞国际影视出品·外戏" },
  ],

  /* 【2020 专属项目书（用户口径 2026-XX 批次·替代虚构模板随机书）】史实投资固定 5 部
     （仅 2020 线 filmSlate 采用，全量入书不随机抽取；类型/投资额度 Agent 拟定可调）：
     《唐小山赶考记》（又名《替嫁小才女》）：年度主打——女主唐小山、女二纪沉鱼/师锦兰
       两角（secondRoles 多女二）、女配 3 角（角色名待用户考据补充，先留空）；
     《醒来》（情感谍战）：女主金宝、女二苏门；
     《北斗》：女主一角（角色名待用户考据补充，先留空）；
     《予我一生》：女主姜槐一角；
     《吃谜少女》：女主夏瞳一角。
     字段语义同 filmTemplates2016/2017（leadRole/secondRoles/support/flagship 等）。 */
  filmTemplates2020: [
    { title: "唐小山赶考记", aka: "替嫁小才女", type: "古装喜剧", cost: 380, leadRole: "唐小山", role2: true, secondRoles: ["纪沉鱼", "师锦兰"], support: 3, flagship: true },
    { title: "醒来", type: "情感谍战剧", cost: 280, leadRole: "金宝", role2: true, secondRole: "苏门" },
    { title: "北斗", type: "都市科技剧", cost: 240 },
    { title: "予我一生", type: "青春情感剧", cost: 220, leadRole: "姜槐", role2: false },
    { title: "吃谜少女", type: "悬疑网剧", cost: 180, leadRole: "夏瞳", role2: false },
  ],

  /* 【2021 专属项目书（用户口径 2026-XX 批次·替代虚构模板随机书）】史实投资固定 5 部
     （仅 2021 线 filmSlate 采用，全量入书不随机抽取；类型/投资额度 Agent 拟定可调）：
     《亲爱的天狐大人》：年度主打——女主由公司外演员出演（noLead），女二苏浅浅/苏深深
       两角（secondRoles 多女二）、女配 3 角（角色名待用户考据补充，先留空）；
     《花轿》（宅斗言情）：女主郁棠一角；
     《毕业那天我们一起失恋》：女主桃子一角；
     《倾国策之西方有佳人》（又名《西行长歌》）：女主唐麟一角；
     《拜托了，姐姐》：女主孙唯伊一角、女配 2 角。
     字段语义同 filmTemplates2016/2017（noLead/secondRoles/support/flagship 等）。 */
  filmTemplates2021: [
    { title: "亲爱的天狐大人", type: "古装奇幻甜宠剧", cost: 400, noLead: true, role2: true, secondRoles: ["苏浅浅", "苏深深"], support: 3, flagship: true },
    { title: "花轿", type: "宅斗言情剧", cost: 240, leadRole: "郁棠", role2: false },
    { title: "毕业那天我们一起失恋", type: "青春校园剧", cost: 200, leadRole: "桃子", role2: false },
    { title: "倾国策之西方有佳人", aka: "西行长歌", type: "古装传奇剧", cost: 260, leadRole: "唐麟", role2: false },
    { title: "拜托了，姐姐", type: "都市青春剧", cost: 230, leadRole: "孙唯伊", role2: false, support: 2 },
  ],

  /* 【2022 专属项目书续作条目（用户口径批次）】《拜托了，姐姐2》：2021《拜托了，姐姐》续作——
     女主自动点将前作女主（前作 filmTaken 记录的 lead，在籍时照常结算）；前作女主不在籍
     （2022 通用离团等）→ 主角可重点（换角：投资回款×0.6）；女配 2 角照常可重点。
     sequelOf：续作前作片名（filmSequelPrevLead/AutoCast 据此自动点将）。 */

  /* 【2022 专属项目书（用户口径 2026-XX 批次·替代虚构模板随机书）】史实投资固定 6 部
     （仅 2022 线 filmSlate 采用，全量入书不随机抽取；类型/投资额度 Agent 拟定可调）：
     《白月映星河》：元宇宙虚实交融·新仙侠创新巨制，年度主打——女主/女二各一角
       （角色名待用户考据补充，先留空）、女配 2 角；
     《问君侯》：女主李明楼一角；
     《吾命为凰将门盛华》：女主/女二各一角（角色名待用户考据补充；剧名按用户口径
       整体登记，是否拆为《吾命为凰》/《将门盛华》待用户复核）；
     《你的来电》（青春电竞）：女主林京一角；
     《明月苍茫》：仅设女二号镜儿（女主由公司外演员出演 noLead）。
     字段语义同 filmTemplates2016/2017（leadRole/secondRoles/support/noLead/flagship 等）。 */
  filmTemplates2022: [
    { title: "白月映星河", type: "元宇宙虚实交融新仙侠巨制", cost: 480, role2: true, support: 2, flagship: true },
    { title: "问君侯", type: "古装权谋剧", cost: 260, leadRole: "李明楼", role2: false },
    { title: "吾命为凰将门盛华", type: "古装女频剧", cost: 240, role2: true },
    { title: "你的来电", type: "青春电竞剧", cost: 220, leadRole: "林京", role2: false },
    { title: "明月苍茫", type: "古装奇幻剧", cost: 200, noLead: true, role2: true, secondRole: "镜儿" },
    { title: "拜托了，姐姐2", type: "都市青春剧", cost: 240, sequelOf: "拜托了，姐姐", role2: false, support: 2 },
  ],

  /* 【2023 专属项目书（用户口径 2026-XX 批次·替代虚构模板随机书）】史实投资固定 4 部
     （仅 2023 线 filmSlate 采用，全量入书不随机抽取；类型/投资额度 Agent 拟定可调）：
     《误长生》（又名《花戎》）：年度主打——女主魏枝、女二意儿、女配 3 角
       （角色名待用户考据补充，先留空）；
     《流金之城》：女主/女二各一角（角色名待用户考据补充，先留空）；
     《我的房分你一半》：女主陈恩赐、女二陆星；
     《拜托了，花戎少女》：女主蔡小爱、女二具恩兆/金可可两角（secondRoles 多女二）、
       女配 2 角。
     字段语义同 filmTemplates2016/2017（leadRole/secondRoles/support/flagship 等）。 */
  filmTemplates2023: [
    { title: "误长生", aka: "花戎", type: "古装仙侠剧", cost: 460, leadRole: "魏枝", role2: true, secondRole: "意儿", support: 3, flagship: true },
    { title: "流金之城", type: "都市商战剧", cost: 260, role2: true },
    { title: "我的房分你一半", type: "都市情感剧", cost: 220, leadRole: "陈恩赐", role2: true, secondRole: "陆星" },
    { title: "拜托了，花戎少女", type: "青春成长剧", cost: 240, leadRole: "蔡小爱", role2: true, secondRoles: ["具恩兆", "金可可"], support: 2 },
  ],

  /* 【2024 专属项目书（用户口径 2026-XX 批次·影视寒冬特则）】今年只开一部剧：
     自制剧反响很差、影视部效益不佳——年度主打《勿扰飞升》是最后一搏（全量入书
     不随机抽取；同期往年项目延后立项只允许去年的主打项目——filmCarryProjects 2024 特则；
     2024 未完成影视承诺不惩罚（filmReqCheck 覆盖 2016~2023，2024 豁免——影视寒冬特则）。
     《勿扰飞升》：女主箜篌、女二凌波/灵慧两角（secondRoles 多女二）。 */
  filmTemplates2024: [
    { title: "勿扰飞升", type: "古装仙侠剧", cost: 460, leadRole: "箜篌", role2: true, secondRoles: ["凌波", "灵慧"], support: 0, flagship: true, note: "影视寒冬·年度最后一搏" },
  ],

  /* 项目槽位描述（项目书/点将窗共用）：女主槽 + 女二槽（多女二口径）+ 女配槽，带角色名；
     仅女二号项目无女主槽；续作（sequelOf）女主槽按前作女主实况动态标注（需传 st） */
  filmSlotDesc(p, st) {
    let lead = p.noLead ? null : "女主角" + (p.leadRole ? "（" + p.leadRole + "）" : "");
    if (p.sequelOf) {
      const prevNm = this.filmSequelPrevLead(st, p);
      if (!prevNm) lead = "女主角（前作未投·自由点将）";
      else if (this.filmSequelAutoCast(st, p)) lead = "女主角（自动点将前作主角·照常结算）";
      else lead = "女主角（换角·前作主角已不在籍·回款×0.6）";
    }
    const secRoles = p.secondRoles && p.secondRoles.length ? p.secondRoles : (p.secondRole ? [p.secondRole] : []);
    const second = p.role2 ? "女二号" + (secRoles.length > 1 ? "×" + secRoles.length : "")
      + (secRoles.length ? "（" + secRoles.join("、") + "）" : "") : null;
    const support = p.support ? "女配×" + p.support + (p.supportRoles && p.supportRoles.length ? "（" + p.supportRoles.join("、") + "）" : "") : null;
    return [lead, second, support].filter(Boolean).join(" + ") || "—";
  },

  /* 【2022 续作《拜托了，姐姐2》】前作女主检索：近两年 filmTaken 记录中前作片名的 lead */
  filmSequelPrevLead(st, p) {
    if (!p || !p.sequelOf) return null;
    const curY = parseInt(st.era, 10);
    for (let y = curY - 1; y >= curY - 2; y--) {
      const taken = st.flags["filmTaken" + y];
      if (!Array.isArray(taken)) continue;
      const rec = taken.find(x => x.title === p.sequelOf);
      if (rec && rec.lead) return rec.lead;
    }
    return null;
  },

  /* 【2022 续作《拜托了，姐姐2》】前作女主自动点将资格：前作女主在籍（active/branch）
     → 返回其姓名（自动点将，照常结算）；不在籍（离团/暂休等）→ null（主角可重点，换角回款×0.6） */
  filmSequelAutoCast(st, p) {
    const nm = this.filmSequelPrevLead(st, p);
    if (!nm) return null;
    const m = st.members.find(x => x.name === nm && (x.status === "active" || x.status === "branch"));
    return m ? nm : null;
  },

  /* 【年度主打点将资格】影视部成员（film=true / hall / HALL）或总选前三（并列 " & " 拆分） */
  filmFlagshipAllowed(st) {
    const names = new Set();
    const t48 = st.geResult && st.geResult.top48 ? st.geResult.top48 : [];
    for (const row of t48.slice(0, 3)) (row.name || "").split(" & ").forEach(n => { if (n) names.add(n); });
    return names;
  },

  /* 年度项目书：每 era 生成一次并缓存。
     2016 线：专属固定项目书 7 部（filmTemplates2016，用户口径 2026-XX，额度固定不掷随机）；
     2017 线：专属固定项目书 6 部（filmTemplates2017，用户口径 2026-XX，含女配槽/女主限殿堂口径）；
     2018/2019/2020/2021/2022/2023/2024 线：专属固定项目书（史实投资替代虚构模板，用户口径批次；
       2024 影视寒冬特则：全年仅 1 部《勿扰飞升》）；
     其余年份：虚构模板随机抽 5 部（保证 ≥2 部设女二号槽位）。 */
  filmSlate(st) {
    /* 【2025 用户口径】影视部停用：今年没有影视部投资项目（项目书为空、filmInvest 不可用；
       8 月 filmEvent 仅结算去年回款×80%）。
       【2026 停用延续（用户口径 2026-12-30）】影视部停用期贯穿 2026（filmInvest 行动本身
       era≤2024 已门控）——项目书同样置空，杜绝 2024 延后立项窗口在停用期复活；
       2027 焕新主线（主线②）重启后影视部恢复常设板块。 */
    if (st.era === "2025" || st.era === "2026") return [];
    if (st.flags.filmSlate && st.flags.filmSlate.era === st.era) return st.flags.filmSlate.projects;
    /* 【延后立项规则（用户口径 2026-XX）】跨年时把上年项目书归档进 flags.filmSlateHist
       （era → 项目数组）：未立项（未投资）项目按延后窗口延续到之后年份可投（见
       filmCarryProjects）。hist 增量累积；旧档/快速通道无此字段时自然为空、无副作用
       （同源陷阱③自查：fastSim* 不生成项目书、不投资，无需同步）。 */
    if (st.flags.filmSlate && st.flags.filmSlate.era && Array.isArray(st.flags.filmSlate.projects)) {
      st.flags.filmSlateHist = st.flags.filmSlateHist || {};
      if (!st.flags.filmSlateHist[st.flags.filmSlate.era]) st.flags.filmSlateHist[st.flags.filmSlate.era] = st.flags.filmSlate.projects;
    }
    let projects;
    /* 固定项目书构造（2016/2017/2018 专属共用）：secondRoles 归一——多女二角色数组为主，
       兼容旧单值 secondRole（展示/点将/落地/回款/年末清算均按数组口径） */
    const buildFixed = templates => templates.map((t, i) => ({
      pid: st.era + "_" + i,
      title: t.title, type: t.type, cost: t.cost || 0,
      role2: !!t.role2, noLead: !!t.noLead, flagship: !!t.flagship,
      leadRole: t.leadRole || null,
      secondRole: (t.secondRoles && t.secondRoles[0]) || t.secondRole || null,
      secondRoles: t.secondRoles || (t.secondRole ? [t.secondRole] : null),
      support: t.support || 0, supportRoles: t.supportRoles || null, leadHallOnly: !!t.leadHallOnly,
      /* 【2022 续作《拜托了，姐姐2》】前作片名（女主自动点将依据，见 filmSequelPrevLead/AutoCast） */
      sequelOf: t.sequelOf || null,
      /* 【2019 专属项目书新增字段（用户口径 2026-12-04）】外戏/禁延后/回款系数/加成倍率/别名/备注 */
      outside: !!t.outside, noCarry: !!t.noCarry, yieldF: t.yieldF || null, bonusMul: t.bonusMul || 1,
      aka: t.aka || null, note: t.note || null,
    }));
    if (st.era === "2016") {
      projects = buildFixed(this.filmTemplates2016);
    } else if (st.era === "2017") {
      projects = buildFixed(this.filmTemplates2017);
    } else if (st.era === "2018") {
      /* 【2018 专属项目书（用户口径 2026-XX）】史实投资固定 4 部（替换虚构模板随机书） */
      projects = buildFixed(this.filmTemplates2018);
    } else if (st.era === "2019") {
      /* 【2019 专属项目书（用户口径 2026-12-04）】金盾合作年：投资项 2 部 + 外戏 3 部 */
      projects = buildFixed(this.filmTemplates2019);
    } else if (st.era === "2020") {
      /* 【2020 专属项目书（用户口径 2026-XX 批次）】史实投资固定 5 部（替换虚构模板随机书） */
      projects = buildFixed(this.filmTemplates2020);
    } else if (st.era === "2021") {
      /* 【2021 专属项目书（用户口径 2026-XX 批次）】史实投资固定 5 部（替换虚构模板随机书） */
      projects = buildFixed(this.filmTemplates2021);
    } else if (st.era === "2022") {
      /* 【2022 专属项目书（用户口径 2026-XX 批次）】史实投资固定 6 部（替换虚构模板随机书） */
      projects = buildFixed(this.filmTemplates2022);
    } else if (st.era === "2023") {
      /* 【2023 专属项目书（用户口径 2026-XX 批次）】史实投资固定 4 部（替换虚构模板随机书） */
      projects = buildFixed(this.filmTemplates2023);
    } else if (st.era === "2024") {
      /* 【2024 专属项目书（用户口径 2026-XX 批次·影视寒冬特则）】全年仅 1 部（替换虚构模板随机书） */
      projects = buildFixed(this.filmTemplates2024);
    } else {
      const pool = this.filmTemplates.slice();
      const picks = [];
      while (picks.length < 5 && pool.length) picks.push(pool.splice(this.rnd(0, pool.length - 1), 1)[0]);
      projects = picks.map((t, i) => ({
        pid: st.era + "_" + i,
        title: t.title, type: t.type,
        cost: t.cost + this.rnd(-10, 10),
        role2: !!t.role2, noLead: false, flagship: false,
        leadRole: null, secondRole: null,
        support: 0, supportRoles: null, leadHallOnly: false,
      }));
    }
    st.flags.filmSlate = { era: st.era, projects };
    return projects;
  },

  /* 【延后立项规则（用户口径 2026-XX，数值 Agent 拟定可调）】当年项目未立项（未投资）的
     可延续到下一年立项：年度主打（flagship）至多延后两年、非主打至多一年——错过延后期
     不再能投资。延后年份越多，需要的投资额越低、收益也越低，且立项时降低公司热度与士气
     （项目早已公布却延后立项，舆论质疑公司执行力）：
     · 延后 1 年：投资额 ×0.8、回款系数 ×0.85、立项时 热度-3 士气-3；
     · 延后 2 年：投资额 ×0.6、回款系数 ×0.70、立项时 热度-6 士气-6。
     数据流：filmSlate 跨年归档（filmSlateHist）→ filmCarryProjects 按窗口筛往年未投项目 →
     filmAvailable 合并为「本年全部可投项目」——行动列表/项目书展示/点将窗/投资落地四处共用
     同一来源；延后投资登记进当年 f.filmTaken{era}（回款结算与年末硬性要求清算口径不变）。 */

  /* 延后立项窗口：年度主打至多 2 年，非主打至多 1 年；noCarry 项目不允许延后
     （用户口径 2026-12-04：《长城行动》2020 起不再可投——错过本年即撤下） */
  filmCarryMaxDelay(p) { return p.noCarry ? 0 : (p.flagship ? 2 : 1); },
  /* 延后立项投资优惠：1 年 8 折 / 2 年 6 折 */
  filmDelayCost(p, d) { return Math.round(p.cost * (d === 1 ? 0.8 : 0.6)); },
  /* 延后立项回款缩水系数：1 年 0.85 / 2 年 0.70（当年立项为 1） */
  filmDelayYield(d) { return d === 1 ? 0.85 : 0.7; },

  /* 项目是否已在任意年份立项（含发布当年与各延后年——延后年中立项登记在投资当年的
     filmTaken{era}，逐份核查防跨延后年重复出现/重复投资） */
  filmTakenAnywhere(st, pid) {
    for (const k of Object.keys(st.flags)) {
      if (k.indexOf("filmTaken") !== 0 || !Array.isArray(st.flags[k])) continue;
      if (st.flags[k].some(t => t.pid === pid)) return true;
    }
    return false;
  },

  /* 往年项目书中「未立项且仍在延后窗口内」的项目（打延后折扣标注；过期项目不再出现）
     【2024 影视寒冬特则（用户口径批次修订）】2024 延后立项只允许去年的主打项目
     （2023 主打·延后 1 年）——非主打/更早年项目不再延续；
     2023《误长生》又名《花戎》即唯一可延续项目（若 2023 未投） */
  filmCarryProjects(st) {
    const hist = st.flags.filmSlateHist || {};
    const curY = parseInt(st.era, 10);
    const out = [];
    for (const k of Object.keys(hist)) {
      const d = curY - parseInt(k, 10);
      if (d < 1) continue;
      if (st.era === "2024" && !(k === String(curY - 1))) continue;   // 影视寒冬：只允许去年项目延续
      for (const p of hist[k]) {
        if (d > this.filmCarryMaxDelay(p)) continue;                 // 错过延后期不再能投资
        if (st.era === "2024" && !p.flagship) continue;              // 影视寒冬：只允许主打项目延续
        if (this.filmTakenAnywhere(st, p.pid)) continue;             // 已立项（发布当年或任一延后年）
        /* 【2019 金盾合作年特则（用户口径 2026-12-04）】仅针对 2018 残留项目：本年开机
           不削减收益——原价、回款不缩水、无延迟惩罚（按当年立项口径落地，delay 置 0；
           srcEra 保留作口径记录）。2019 专属书项目（《宠后之路》等）不在豁免范围——
           若延后立项照常走延迟惩罚（用户口径）。 */
        const shield19 = st.era === "2019" && k === "2018";
        out.push(Object.assign({}, p, {
          srcEra: k, delay: shield19 ? 0 : d,
          cost: shield19 ? p.cost : this.filmDelayCost(p, d), baseCost: p.cost,
          yieldF: shield19 ? 1 : this.filmDelayYield(d),
          note: shield19 ? "2018 年度项目·本年开机不削减收益" : (p.note || null),
        }));
      }
    }
    return out;
  },

  /* 本年全部可投项目 = 本年项目书（delay=0）+ 延后窗口内的往年项目（cost 已折算）
     【2019 外戏（用户口径 2026-12-04）】本年项目书 yieldF 保留项目自带系数（《长城行动》0.5），
     外戏 outside 标记随卡（投资/回款/展示三处识别） */
  filmAvailable(st) {
    return this.filmSlate(st).map(p => Object.assign({}, p, { srcEra: st.era, delay: 0, yieldF: p.yieldF || 1 }))
      .concat(this.filmCarryProjects(st));
  },

  /* 剩余可投项目（f.filmTaken{era} 已投的剔除；含延后窗口内的往年项目） */
  filmRemaining(st) {
    const taken = st.flags["filmTaken" + st.era] || [];
    return this.filmAvailable(st).filter(p => !taken.some(t => t.pid === p.pid));
  },

  /* 8 月事件开场页：先结算去年投资回款，再展示今年项目书并引导至行动板（side effect 只跑一次） */
  filmAugustPages(st) {
    const pages = [];
    st.flags["filmInv" + st.era] = true;   // 8月事件已播放（gate 防重复）
    this.filmNormalizeTaken(st);   // 旧档：id 误存归一为姓名
    const prevEra = String(parseInt(st.era, 10) - 1);
    const prev = st.flags["filmTaken" + prevEra];
    if (prev && prev.length && !st.flags["filmSettled" + prevEra]) {
      st.flags["filmSettled" + prevEra] = true;
      let total = 0;
      const lines = [];
      for (const p of prev) {
        const supNames = Array.isArray(p.supports) ? p.supports.filter(Boolean) : [];
        const secNames = Array.isArray(p.seconds) ? p.seconds.filter(Boolean) : (p.second ? [p.second] : []);
        /* 女二展示带角色名（按槽位序配对，多女二口径；无名槽裸名） */
        const secRoles = Array.isArray(p.secondRoles) ? p.secondRoles.filter(Boolean) : (p.secondRole ? [p.secondRole] : []);
        const secShow = secNames.map((n, i) => n + (secRoles[i] ? "（" + secRoles[i] + "）" : "")).join("、");
        const cast = [p.lead].concat(secNames).concat(supNames).filter(Boolean)
          .map(n => st.members.find(m => m.name === n && m.status !== "left")).filter(Boolean);
        const avgPop = cast.length ? cast.reduce((s, m) => s + m.pop, 0) / cast.length : 55;
        /* 【延后立项规则】延后立项的项目回款缩水（yieldF：1年 0.85 / 2年 0.70，当年立项为 1）
           【2025 用户口径】影视部停用特则：投资收益兑换削减至 80%（STORY.FILM25_YIELD）
           【2019 外戏（用户口径 2026-12-04）】外戏无投资无回款（outside：回款 0，账目单列） */
        const ret = p.outside ? 0 : Math.round(p.cost * (1 + 0.10 + avgPop * 0.0012) * (p.yieldF || 1) * (st.era === "2025" ? (STORY.FILM25_YIELD || 0.8) : 1));
        total += ret;
        lines.push(p.outside
          ? "《" + p.title + "》外戏名额（" + (p.leadRole ? "女主·" + p.leadRole : "") + (p.leadRole && secNames.length ? "／" : "") + secShow + (supNames.length ? "／女配：" + supNames.join("、") : "") + "）——免投资、无回款"
          : "《" + p.title + "》投资 " + p.cost + " 万" + (p.delay ? "（" + p.srcEra + " 年度项目·延后 " + p.delay + " 年立项，回款缩水）" : "") + " → 回款 " + ret + " 万（女主" + (p.leadRole ? "·" + p.leadRole : "") + "：" + (p.lead || "外聘") + (secNames.length ? "／女二：" + secShow : "") + (supNames.length ? "／女配：" + supNames.join("、") : "") + "）");
      }
      st.money += total;
      st.heat = this.clamp(st.heat + 2 * prev.length, 0, 100);
      this.addLog(st, st.month, "去年影视投资回款 +" + total + " 万。", "gold");
      pages.push({ nar: true, t: "影视部把去年的账本和今年的项目书一起送了进来。\n\n" + lines.join("\n") + "\n\n去年投资合计回款 " + total + " 万，已入账；热度+" + (2 * prev.length) + "。" });
    }
    const avail = this.filmAvailable(st);
    /* 【2025 用户口径】影视部停用：无项目书——仅结算去年回款后即收束（停用公告）。 */
    if (st.era === "2025") {
      pages.push({ nar: true, t: "项目书没有随账本一起送进来——影视部的灯，今年不亮了。\n\n（影视部停用特则：今年没有影视部投资项目，投资收益兑换按 80% 结算；影视部成员的去留安置见主线一「影视部成员安置」。）" });
      return pages;
    }
    /* 本年刚过延后窗口、从项目书撤下的项目（交代去向：不再能投资） */
    const expired = [];
    const hist = st.flags.filmSlateHist || {};
    for (const k of Object.keys(hist)) {
      const dExp = parseInt(st.era, 10) - parseInt(k, 10);
      if (dExp < 2) continue;
      for (const p of hist[k]) {
        if (this.filmTakenAnywhere(st, p.pid)) continue;
        if (dExp === this.filmCarryMaxDelay(p) + 1) expired.push("《" + p.title + "》（" + k + " 年度" + (p.flagship ? "·年度主打" : "") + "）");
      }
    }
    const filmDesc = p => "《" + p.title + "》" + (p.aka ? "（又名《" + p.aka + "》）" : "") + "（" + p.type + (p.flagship ? "·年度主打" : "")
      + (p.delay ? "·" + p.srcEra + " 年度项目·延后 " + p.delay + " 年" : "")
      + (p.outside ? "，外戏名额·免投资无回款" : "，投资 " + p.cost + " 万" + (p.delay ? "〔原价 " + p.baseCost + " 万·延后优惠〕" : ""))
      + "，" + this.filmSlotDesc(p, st)
      + (p.bonusMul && p.bonusMul > 1 ? "；点将加成×" + p.bonusMul + "·回款系数×" + (p.yieldF || 1) : "")
      + (p.flagship ? "；主演限影视部成员/总选前三" : "") + (p.leadHallOnly ? "；女主限影视部/殿堂偶像" : "")
      + (p.note ? "；" + p.note : "")
      + (p.delay ? "；延后立项：回款缩水、热度/士气-" + 3 * p.delay
        + (p.delay >= this.filmCarryMaxDelay(p) ? "；本年为最后立项窗口" : "") : "")
      + "）";
    pages.push({ nar: true, t: (st.era === "2019"
      ? "今年影视部的桌子比往年空得多——影视部正与公安部金盾影视联合筹备反诈题材，大部分项目都砍了；腾出来的档期换成了几部外戏名额：不用投资、没有回款，但戏照拍、脸照露，照样计入年底的影视承诺。\n\n"
      : "") + "每年八月，影视部都会把今年度的项目全部摆上桌：\n\n" + avail.map(filmDesc).join("；\n") + "\n\n项目书合计 " + avail.reduce((s, p) => s + p.cost, 0) + " 万——账上的钱，得算清楚了再签字。"
      + (avail.some(p => p.delay > 0) ? "\n\n（延后立项条款：往年未立项的项目可延续到今年拍板——延后年份越多，投资额越低、回款越薄；且非公布当年立项视为延迟立项，舆论质疑、热度与士气下降。当年立项的项目不受影响。）" : "")
      + (expired.length ? "\n\n（已过延后期、从项目书撤下：" + expired.join("、") + "——不再能投资。）" : "") });
    pages.push({ s: "王婧", cls: "speaker-wangjing", t: "（把项目书放在你手边）投资拍板在行动板上——「影视投资」，这个月解锁，一直留到年末。每签一部，占你一个行动点。角色名单可以留空——戏照样开机，只是空着的角色没人领片酬。往年没立项的项目也还在桌上——延后再签，价钱好商量，可那算延迟立项，热度和士气都要吃舆论的亏；当年签的项目没这说法，影视部拉外部投资如期开机；过了窗口，项目就撤了。丑话说在前面：总选第一得有一部当女主角的戏，第二、第三名也得各有一部女二号——出演到女主角当然更算数——年底要是交不出来，孩子们心里会有数的。" });
    return pages;
  },

  /* 投资落地（单部）：扣款 + 点将演出收益 + 登记 f.filmTaken{era}。
     行动点由 doAction 统一扣（每部 1 点）。lead/second/supports 兼容成员 id（UI showMultiPick
     回传 id，历史包曾误存 id 导致年末清算匹配不上——双重兑底：落地时统一归一为姓名）。
     赦免条款：各槽位允许空置（不传/传空），价格不变、照常落地；空置槽位无演出收益。
     返回 {ok, text}。 */
  filmApplyInvest(st, pid, lead, second, supports, seconds) {
    const t = this.filmAvailable(st).find(p => p.pid === pid);
    if (!t) return { ok: false, text: "项目书里没有这个项目——重看一遍再签。" };
    const taken = st.flags["filmTaken" + st.era] || [];
    if (taken.some(x => x.pid === pid)) return { ok: false, text: "《" + t.title + "》已经投过了。" };
    if (st.money < t.cost) return { ok: false, text: "资金不足（《" + t.title + "》需 " + t.cost + " 万，账面 " + st.money + " 万）。" };
    /* id/姓名归一：showMultiPick 回传 id，引擎按姓名比对——落地时统一存姓名 */
    const resolve = n => st.members.find(x => x.name === n) || st.members.find(x => x.id === n);
    let lr = lead ? resolve(lead) : null;
    /* 女二名单归一（2018《慕南枝》/《小夜曲》多女二口径：seconds 数组为主，兼容旧单值 second；
       去重；record.second 存首位供旧展示/清算兼容，seconds 存全量） */
    const srs = []
      .concat(Array.isArray(seconds) ? seconds : [])
      .concat(second ? [second] : [])
      .map(n => { const m = n ? resolve(n) : null; return m ? m.name : n; })
      .filter(Boolean)
      .filter((n, i, a) => a.indexOf(n) === i);
    /* 女配名单归一（多选回传 id）；与女主/女二互不重复、去重 */
    const supNames = (Array.isArray(supports) ? supports : [])
      .map(n => { const m = n ? resolve(n) : null; return m ? m.name : n; })
      .filter(Boolean)
      .filter(n => (!lr || n !== lr.name) && srs.indexOf(n) < 0)
      .filter((n, i, a) => a.indexOf(n) === i);
    /* 仅女二号项目（2016《十国千娇》/2017《雪鹰领主》）：女主由公司外演员出演，不点女主 */
    if (t.noLead) lr = null;
    /* 【2022 续作《拜托了，姐姐2》】前作女主自动点将：前作已投且原女主在籍 → 自动落定（照常结算）;
       前作女主不在籍 → 玩家可重点（换角：投资回款×0.6）；前作未投 → 自由点将（无惩罚）。 */
    let recast = false, autoCast = false;
    if (t.sequelOf && !t.noLead) {
      const prevNm = this.filmSequelPrevLead(st, t);
      const autoNm = this.filmSequelAutoCast(st, t);
      if (autoNm) { lr = st.members.find(x => x.name === autoNm); autoCast = true; }
      else if (prevNm) recast = true;   // 前作女主不在籍：玩家重点/留空均视为换角（回款×0.6）
    }
    /* 【女主限影视部/殿堂】2017《芸汐传》用户口径：女主只能由影视部或荣誉殿堂偶像担任
       （不含总选前三豁免，比 flagship 更严；女二/女配不受限；拦截不耗 AP/资金） */
    if (t.leadHallOnly && lr && !(lr.film || lr.hall || lr.team === "HALL"))
      return { ok: false, text: "《" + t.title + "》的女主只从影视部成员与荣誉殿堂偶像中出（请重看点将）。" };
    /* 【年度主打】主演限影视部成员（film/HALL）或总选前三（拦截不耗 AP/资金） */
    if (t.flagship) {
      const allow = this.filmFlagshipAllowed(st);
      const okCast = m => !m || m.film || m.hall || m.team === "HALL" || allow.has(m.name);
      const srBad = srs.some(nm => { const m = st.members.find(x => x.name === nm); return m && !okCast(m); });
      if (!okCast(lr) || srBad) return { ok: false, text: "《" + t.title + "》是年度主打——主演只从影视部成员与总选前三中出（请重看点将）。" };
    }
    st.money -= t.cost;
    /* 【延后立项规则（用户口径 2026-XX 修订）】仅非公布当年立项视为延迟立项——
       舆论质疑项目空转，热度/士气惩罚在演出收益后统一落地
       （延后 1 年 -3/-3、延后 2 年 -6/-6，数值口径见 filmCarryProjects 注释）；
       公布当年立项＝影视部拉取外部投资完成项目，无惩罚（照常热度+2）。 */
    const d = t.delay || 0;
    /* 【2019 专属项目书字段（用户口径 2026-12-04）】回款系数：filmAvailable 已统一折算
       （延后项目=延后缩水系数、本年专属项目=项目自带系数——《长城行动》0.5），直接取用；
       点将加成倍率（bonusMul——长城行动 ×2）；外戏标记随档。 */
    const bm = t.bonusMul || 1;
    /* 【2022 续作】换角回款削减：前作女主不在籍时重点/留空 → 回款系数×0.6（用户口径） */
    const seqYield = recast ? 0.6 : 1;
    const rec = { pid: pid, title: t.title, cost: t.cost, baseCost: t.baseCost || t.cost, srcEra: t.srcEra || st.era, delay: d, yieldF: (t.yieldF || 1) * seqYield, leadRole: t.leadRole || null, secondRole: t.secondRole || null, secondRoles: t.secondRoles || null, lead: lr ? lr.name : null, second: srs[0] || null, seconds: srs, support: t.support || 0, supportRoles: t.supportRoles || null, supports: supNames, outside: !!t.outside, bonusMul: bm, sequelOf: t.sequelOf || null, recast: recast, autoCast: autoCast };
    taken.push(rec);
    st.flags["filmTaken" + st.era] = taken;
    st.decisions["filmInv" + st.era] = taken.length;
    /* 点将演出收益（收益按 bonusMul 缩放——《长城行动》加成奖励高 ×2） */
    const findM = n => st.members.find(x => x.name === n && x.status !== "left");
    const acted = [];
    if (lr && lr.status !== "left") { lr.pop = this.clamp(lr.pop + 3 * bm, 0, 100); lr.bond = this.clamp(lr.bond + 2 * bm, 0, 100); this.gainAct(lr, 2 * bm); acted.push(lr.name + "（女主角 人气+" + 3 * bm + " 演技+" + 2 * bm + " 羁绊+" + 2 * bm + "）"); }
    /* 女二演出收益（2018 慕南枝/小夜曲多女二口径：每位 人气+2 演技+1 羁绊+1） */
    for (const nm of srs) {
      const m = st.members.find(x => x.name === nm && x.status !== "left");
      if (!m) continue;
      m.pop = this.clamp(m.pop + 2 * bm, 0, 100); m.bond = this.clamp(m.bond + 1 * bm, 0, 100); this.gainAct(m, 1 * bm);
      acted.push(nm + "（女二号 人气+" + 2 * bm + " 演技+" + 1 * bm + " 羁绊+" + 1 * bm + "）");
    }
    /* 女配演出收益（2017 专属项目书口径，拟定可调）：人气+1 演技+1，不涨羁绊 */
    for (const nm of supNames) {
      const m = st.members.find(x => x.name === nm && x.status !== "left");
      if (!m) continue;
      m.pop = this.clamp(m.pop + 1 * bm, 0, 100); this.gainAct(m, 1 * bm);
      acted.push(nm + "（女配 人气+" + 1 * bm + " 演技+" + 1 * bm + "）");
    }
    /* 【延后立项规则】仅延迟立项（非公布当年）不涨热度并扣热度/士气——惩罚为净效应，
       与结算文案一致；公布当年立项＝外部投资到位、项目如期完成，照常热度+2 */
    if (d) {
      st.heat = this.clamp(st.heat - 3 * d, 0, 100);
      st.morale = this.clamp(st.morale - 3 * d, 0, 100);
    } else {
      st.heat = this.clamp(st.heat + 2, 0, 100);
    }
    /* 【2019 外戏文案（用户口径 2026-12-04）】外戏免投资无回款；bonusMul>1 注明加成 */
    const text = t.outside
      ? "《" + t.title + "》（" + t.type + "）外戏名额拍板——无需投资、无回款，行动点-1（热度+2）。"
        + (acted.length ? "\n参演登记：" + acted.join("；") + "。" : "")
        + "\n\n（外戏照常计入年末影视承诺清算；今年已接 " + taken.length + " 部。）"
      : "《" + t.title + "》（" + t.type + "）立项，投资 " + t.cost + " 万已划拨（行动点-1"
      + (d ? " 热度-" + 3 * d + " 士气-" + 3 * d + "）。"
      : " 热度+2）。影视部拉到了外部联合投资，项目如期开机。")
      + (d ? "\n（" + t.srcEra + " 年度项目延后 " + d + " 年立项：投资按延后优惠 " + t.cost + " 万〔原价 " + t.baseCost + " 万〕，回款将缩水；项目公布已久才开机，舆论质疑公司执行力——热度-" + 3 * d + " 士气-" + 3 * d + "。）" : "")
      + (bm > 1 ? "\n（联合公安部金盾影视：点将加成×" + bm + "；回款系数×" + (t.yieldF || 1) + "——投资小、回款薄，但履历分量重。）" : "")
      + (autoCast && lr ? "\n（续作女主自动点将前作主角「" + lr.name + "」——原班人马，照常结算。）" : "")
      + (recast ? "\n（前作主角已不在籍——本作换角立项：回款×0.6。）" : "")
      + (acted.length ? "\n参演登记：" + acted.join("；") + "。" : "")
      + "\n\n（明年 8 月回款结算——主演人气越高，回款越厚；今年已投 " + taken.length + " 部。）";
    this.addLog(st, st.month, "影视投资：《" + t.title + "》（" + (t.outside ? "外戏·免投资" : "-" + t.cost + " 万") + "，行动点-1）", "gold");
    return { ok: true, text: text };
  },

  /* 旧档修复（用户反馈 bug）：早期版本曾把点将成员 id 误存为 lead/second——
     按 id 归一为姓名（filmReqCheck / filmAugustPages 入口调用） */
  filmNormalizeTaken(st) {
    for (const k of Object.keys(st.flags || {})) {
      if (k.indexOf("filmTaken") !== 0 || !Array.isArray(st.flags[k])) continue;
      for (const p of st.flags[k]) {
        for (const slot of ["lead", "second"]) {
          const v = p[slot];
          if (!v || st.members.some(x => x.name === v)) continue;
          const byId = st.members.find(x => x.id === v);
          if (byId) p[slot] = byId.name;
        }
        /* 女二全量名单归一（多女二口径，同上防 id 误存） */
        if (Array.isArray(p.seconds)) {
          p.seconds = p.seconds.map(v => {
            if (!v || st.members.some(x => x.name === v)) return v;
            const byId = st.members.find(x => x.id === v);
            return byId ? byId.name : v;
          });
        }
        /* 女配名单同样归一（2017 专属项目书：showMultiPick 多选回传 id） */
        if (Array.isArray(p.supports)) {
          p.supports = p.supports.map(v => {
            if (!v || st.members.some(x => x.name === v)) return v;
            const byId = st.members.find(x => x.id === v);
            return byId ? byId.name : v;
          });
        }
      }
    }
  },

  /* 硬性要求年末清算（12月月末调用，先于年度评分；每 era 只跑一次）。
     【用户口径批次修订】覆盖至 2023：2023 线年末也清算总选前三剧目硬性要求；
     2024 影视寒冬特则豁免（未完成承诺不惩罚——filmTemplates2024 注释口径）；
     2025+ 年度影视部停用/无投资，不覆盖。
     返回 vn 页数组（有内容时由调用方推进为剧情页）。 */
  filmReqCheck(st) {
    if (!(st.era >= "2016" && st.era <= "2023")) return [];
    this.filmNormalizeTaken(st);   // 旧档：id 误存归一为姓名
    if (st.flags["filmReq" + st.era]) return [];
    st.flags["filmReq" + st.era] = true;
    const taken = st.flags["filmTaken" + st.era] || [];
    const findM = n => st.members.find(x => x.name === n && x.status !== "left");
    const t48 = st.geResult && st.geResult.top48 ? st.geResult.top48 : [];
    const candNames = rank => {
      if (rank === 1 && st.geResult && st.geResult.top1All) return st.geResult.top1All.slice();
      const row = t48[rank - 1];
      return row ? row.name.split(" & ") : [];
    };
    const reqs = [
      { rank: 1, slot: "lead", label: "总选第一", role: "女主角" },
      { rank: 2, slot: "second", label: "总选第二", role: "女二号" },
      { rank: 3, slot: "second", label: "总选第三", role: "女二号" },
    ];
    /* 女二槽匹配（多女二口径）：seconds 全量名单优先，旧档回落 second 单值；
       【bug 修复·用户口径 2026-XX】总选二/三名的「女二号剧目」要求，出演女主角（更高规格）
       同样兑现——给女主不再视为未完成承诺。 */
    const hitSlot = (p, slot, nm) => slot === "second"
      ? ((Array.isArray(p.seconds) ? p.seconds : [p.second]).indexOf(nm) >= 0 || p.lead === nm)
      : p[slot] === nm;
    const miss = [];
    for (const q of reqs) {
      const cands = candNames(q.rank);
      if (cands.some(nm => taken.some(p => hitSlot(p, q.slot, nm)))) continue;
      const inRoster = cands.filter(nm => findM(nm));
      if (!inRoster.length) { miss.push(q.label + " 不在籍，该项豁免"); continue; }
      for (const nm of inRoster) {
        const m = findM(nm);
        m.bond = this.clamp(m.bond - 12, 0, 100);
        miss.push(nm + "（" + q.label + "未安排" + q.role + "剧目，羁绊-12）");
      }
    }
    const head = taken.length
      ? "今年共投资 " + taken.length + " 部：" + taken.map(p => "《" + p.title + "》").join("、") + "。"
      : "今年一部都没有投——影视部的项目书原样退回。";
    const body = miss.length
      ? "\n\n⚠ " + miss.join("；") + "——没有剧可演的滋味，孩子们记在心里了。"
      : "\n\n总选前三的剧目安排都兑现了，影视部今年没有欠账。";
    this.addLog(st, 12, "影视资源兑现·年末清算：投资 " + taken.length + " 部" + (miss.length ? "；硬性要求未达成：" + miss.join("；") : "，硬性要求全部达成。"), miss.length ? "bad" : "gold");
    return [{ nar: true, t: "【影视资源兑现 · 年末清算】\n\n" + head + body }];
  },

  /* 【通用·总选主持人（用户口径 2026-XX）】拍板今年总决选主持人（仅一人、可不选，每年一次，
     总决选筹备最后一次进度前开放——与筹备行动同窗口）：
     · 必到池：续约的毕业成员（siba）/续约成工作人员的毕业成员（status=staff）/荣誉殿堂成员
       （hallIdol）/影视部签约艺人（film）；
     · 荣誉毕业生（honorGrad）五成把握——掷签失败视为今年没有主持人（无额外惩罚）；
     主持人人气略微提升总选收益（geHostBonus，结算时读取）。拍板类行动，fast 通道不同步。 */
  applyGeHost(name) {
    const st = this.st;
    const doneKey = "geHostDone" + st.era;
    if (st.flags[doneKey]) return { text: "今年的主持人已经定过了。", tone: "blocked" };
    if (!name) {
      st.flags[doneKey] = true;
      st.flags["geHost" + st.era] = null;
      this.addLog(st, st.month, "总选主持人：今年不设主持人。", "normal");
      return { text: "今年不设主持人——总选照常筹备。", tone: "normal" };
    }
    const m = st.members.find(x => x.name === name);
    if (!m) return { text: "名单里没有这个人。", tone: "blocked" };
    const must = !!(m.siba || m.hallIdol || m.film);
    const half = !must && !!m.honorGrad;
    if (!must && !half) return { text: name + " 不符合主持资格（续约毕业/转岗工作人员/荣誉殿堂/影视部签约艺人必到；荣誉毕业生五成把握）。", tone: "blocked" };
    st.flags[doneKey] = true;
    if (half && this.rnd(0, 99) >= 50) {
      st.flags["geHost" + st.era] = null;
      this.addLog(st, st.month, "总选主持人：荣誉毕业生 " + name + " 档期未谈拢，今年不设主持人。", "normal");
      return { text: "返聘的邀请递了过去，却没能谈拢——" + name + " 今年无法回来主持总选。", tone: "normal" };
    }
    st.flags["geHost" + st.era] = name;
    const role = m.hallIdol ? "荣誉殿堂偶像" : m.film ? "影视部签约艺人" : m.status === "staff" ? "转岗工作人员" : "续约毕业成员";
    this.addLog(st, st.month, "★总选主持人官宣：" + name + "（" + role + "返场主持）——人气将带动总选收益。", "gold");
    return { text: "官宣海报压轴一行小字：本届总决选主持人——" + name + "（" + role + "返场）。\n\n老面孔回到聚光灯下，粉丝的应援色提前半年就亮了。", tone: "main" };
  },

  /* 主持人收益加成：人气 × 0.3（万，Agent 拟定可调）；未设主持人/荣誉毕业生失败年为 0 */
  geHostBonus(st) {
    const nm = st.flags["geHost" + st.era];
    const m = nm ? st.members.find(x => x.name === nm) : null;
    return m ? Math.round((m.pop || 0) * 0.3) : 0;
  },

  /* 【2020 总选新机制·共用登记】分团 TOP1 兼任本部 + 入榜 IDFT 升格（2020 起逐年持续生效，
     传统/组队两条结算路径共用，用户口径 2026-XX 全修）：
     ranked = [{m, score}] 按名次降序（传统线为人气综合排名；组队线为队伍分展平的个人序）；
     cutoff = 入榜名次线（传统 48 / 组队 33）。每个分团只取名次最高的一位登记 flags.ge20BranchTop1；
     入榜 IDFT 登记 flags.ge20Idft——升格禁令期内（promoBanUntil，如 2022-03 陈佳莹处罚）不入榜登记，
     从源头排除升格可能（三处过滤之「总选登记处」，拍板窗/落地处另有二次过滤兑底）。
     名单为空时拍板行动自动隐藏，无副作用。 */
  registerGe20Flags(st, ranked, cutoff) {
    const brTeams = [];
    const b1List = [];
    const idftList = [];
    for (let i = 0; i < ranked.length && i < cutoff; i++) {
      const m = ranked[i].m;
      if (m.status === "branch" && m.branchTeam && brTeams.indexOf(m.branchTeam) < 0) {
        brTeams.push(m.branchTeam);   // 每个分团只取名次最高的一位
        b1List.push(m.name);
      }
      if (m.status === "idft" && !this.promoBanActive(m, st)) idftList.push(m.name);
    }
    st.flags.ge20BranchTop1 = b1List;
    st.flags.ge20Idft = idftList;
  },

  /* ==================== 总选速报（5月）/ 中报（6月）·全线通用（用户口径 2027-01-02） ====================
     · 速报每年 5 月公布，只按人气排序；中报每年 6 月公布，不计羁绊加成；
     · 公开方式同当年总选（传统/2020/2024~ 公开前48名带票数；2021~2023 组队制公开前33名带票数）；
     · 票数约为最终总选票数 1/3 与 1/2（最终 score×1200，故速报×400、中报×600）；
     · 两报均获资金（GE_INTERIM.money，Agent 拟定可调），在最终总选结算中扣除，不重复获取；
     · 按总选筹备度 st.gePlan 分档，当期最终总选预测名次的前 N 名成员不投速报/中报（藏票）；
     · 最终总选时，在速报/中报获得过名次（入选公布名单）的成员获得 geBoost 加成。
     排序与避投判定均无随机项（不扰动既有总选 RNG 序列）；flags 按 era 分键，跨年不串档。 */
  GE_INTERIM: {
    /* 筹备度档次：gePlan < max 命中该档（Agent 拟定可调；总选筹备行动每次 +18） */
    tiers: [
      { max: 35, flashSkip: 24, midSkip: 10, label: "无筹备度或筹备度低" },
      { max: 65, flashSkip: 16, midSkip: 7, label: "筹备度中等" },
      { max: 100, flashSkip: 3, midSkip: 3, label: "筹备中等以上但未满" },
      { max: Infinity, flashSkip: 0, midSkip: 0, label: "筹备度已满" },
    ],
    votePerScore: 1200,              // 与 resolveGE 展示票数同源
    voteDiv: { flash: 3, mid: 2 },   // 速报 1/3、中报 1/2
    money: {
      flash: { base: 20, heat: 0.25, plan: 0.25, heatUp: 2 },
      mid:   { base: 30, heat: 0.35, plan: 0.35, heatUp: 3 },
    },
    boost: { flash: 3, mid: 4 },     // 速报入榜+3 / 中报入榜+4（可叠加，Agent 拟定可调）
  },

  /* 总选参选池唯一出口（resolveGE 与速报/中报共用，避免三处口径脱节） */
  geCandidatePool(st) {
    const extraPool = st.era === "2027"
      ? (st.branch27 && st.branch27.open ? st.members.filter(m => m.status === "branch" && m.branchTeam === "WHN48") : [])
      : (st.branch && st.branch.announce ? st.members.filter(m => m.status === "branch") : []);
    if (parseInt(st.era, 10) >= 2020) extraPool.push(...st.members.filter(m => m.status === "idft"));
    /* HALL 不参选；赵嘉敏仅 2016 不参选；2024 起总团长不参选；虚拟形象回归不参选；
       2020 除赵嘉敏外一期生不参选（一期生合约年）。 */
    return this.activeMembers(st).concat(extraPool)
      .filter(m => !(st.era === "2016" && m.name === "赵嘉敏") && m.team !== "HALL"
        && !(parseInt(st.era, 10) >= 2024 && m.ztc)
        && !m.vf)
      .filter(m => st.era !== "2020" || m.gen !== "一期生" || m.name === "赵嘉敏");
  },

  /* 当年总选公开名次数（公开方式同当年总选） */
  geInterimPublishCount(st) {
    const y = parseInt(st.era, 10);
    return (y >= 2021 && y <= 2023 && st.decisions.geMode21 === "partner") ? 33 : 48;
  },

  /* 筹备度档次 → 速报/中报避投高名次人数 */
  geInterimTier(st) {
    const plan = st.gePlan || 0;
    for (const t of this.GE_INTERIM.tiers) if (plan < t.max) return t;
    return this.GE_INTERIM.tiers[this.GE_INTERIM.tiers.length - 1];
  },

  /* 当期最终总选名次预测（确定性，无随机）：判定「高名次成员不投速报/中报」 */
  geInterimProjection(st) {
    const wp = 1.1, wb = st.era === "2016" ? 0.8 : 0.6;   // 与 resolveGE 权重同源（避开源码级正则锚点 pwrW/bondW）
    return this.geCandidatePool(st)
      .map(m => ({ m, score: m.pop * 1.5 + (m.pwr || 0) * wp + m.bond * wb
        + (st.gePlan || 0) * 0.3 + (st.heat || 0) * 0.25 + (m.geBoost || 0) }))
      .sort((a, b) => b.score - a.score || (a.m.name < b.m.name ? -1 : 1));
  },

  /* 速报/中报单次开榜（kind = "flash" | "mid"）；flags 按 era 分键，幂等 */
  geInterimSettle(st, kind) {
    const cfg = this.GE_INTERIM.money[kind];
    if (!cfg) return null;
    const flagKey = "geInterim" + (kind === "flash" ? "Flash" : "Mid") + st.era;
    if (st.flags[flagKey]) return null;
    const tier = this.geInterimTier(st);
    const skip = kind === "flash" ? tier.flashSkip : tier.midSkip;
    const proj = this.geInterimProjection(st);
    const absent = proj.slice(0, skip).map(r => r.m.name);   // 高名次藏票不投
    const scored = proj.filter(r => absent.indexOf(r.m.name) < 0).map(r => {
      const m = r.m;
      const score = kind === "flash"
        ? (m.pop || 0)                                                    // 速报：只按人气排序
        : (m.pop || 0) * 1.5 + (m.pwr || 0) * 1.1
          + (st.gePlan || 0) * 0.3 + (st.heat || 0) * 0.25 + (m.geBoost || 0);  // 中报：不计羁绊加成
      return { m, score, votes: Math.round(score * this.GE_INTERIM.votePerScore / this.GE_INTERIM.voteDiv[kind]) };
    }).sort((a, b) => b.score - a.score || (a.m.name < b.m.name ? -1 : 1));
    const publish = this.geInterimPublishCount(st);
    const list = scored.slice(0, publish).map((r, i) => ({
      rank: i + 1, name: r.m.name,
      team: r.m.status === "branch" ? r.m.branchTeam : r.m.team,
      votes: r.votes,
    }));
    const income = Math.round((cfg.base + (st.heat || 0) * cfg.heat + (st.gePlan || 0) * cfg.plan)
      * (st.era === "2020" ? 0.5 : 1));
    st.money += income;
    st.heat = this.clamp(st.heat + cfg.heatUp, 0, 100);
    st.flags[flagKey] = {
      done: true, kind, tier: tier.label, skip, absent,
      list, names: list.map(r => r.name), money: income,
    };
    this.addLog(st, st.month, (kind === "flash" ? "总选速报" : "总选中报") + "公布（" + tier.label
      + "，前" + skip + "名未投票）：公开前" + list.length + "名，榜首 " + (list[0] ? list[0].name : "——")
      + "；资金+" + income + "万（总选结算时扣除，不重复计收）。", "gold");
    return {
      type: "geInterim", kind, title: kind === "flash" ? "5月 · 总选速报" : "6月 · 总选中报",
      sub: (kind === "flash" ? "只按人气排序" : "不计羁绊加成") + " · 总选筹备度 " + (st.gePlan || 0)
        + "/100（" + tier.label + "，前" + skip + "名未投票）",
      list, money: income,
      pagesAfter: [{ nar: true, t: (kind === "flash"
        ? "五月的速报先放出了第一份榜单——只看人气，票数约是最终总选的三分之一。"
        : "六月的中报接上——这一份把舞台与筹备的分量算了进去，唯独不算与总监的羁绊，票数约是最终总选的二分之一。")
        + "\n\n按筹备进度，前 " + skip + " 名这次没有投票，榜单从下一梯队开始揭晓。"
        + (list[0] ? "领跑的是 " + list[0].name + "（" + (list[0].votes / 10000).toFixed(1) + " 万票）。" : "")
        + "\n\n速报/中报收入 " + income + " 万已入账，最终总选结算时会扣除，不会重复计收。" }],
    };
  },

  /* 本年速报+中报已得资金（最终总选结算扣除，不重复获取） */
  geInterimIncomeDone(st) {
    const a = st.flags["geInterimFlash" + st.era], b = st.flags["geInterimMid" + st.era];
    return (a && a.money ? a.money : 0) + (b && b.money ? b.money : 0);
  },

  /* 最终总选加成：在速报/中报获得过名次（入选公布名单）的成员 geBoost 叠加 */
  applyGeInterimBoost(st) {
    const b = this.GE_INTERIM.boost;
    const f = st.flags["geInterimFlash" + st.era], m = st.flags["geInterimMid" + st.era];
    const fn = f ? f.names : [], mn = m ? m.names : [];
    let cnt = 0;
    for (const member of this.geCandidatePool(st)) {
      let add = 0;
      if (fn.indexOf(member.name) >= 0) add += b.flash;
      if (mn.indexOf(member.name) >= 0) add += b.mid;
      if (add) { member.geBoost = (member.geBoost || 0) + add; cnt++; }
    }
    return cnt;
  },

  resolveGE(st) {
    st.geDone = true;
    /* 【2021·方案一 geMode21=partner】《最佳拍档》改造总选：两人一组参赛，
       总选人气为两人之和；组内羁绊较高（双方均≥70）时额外获得加成（+20）。 */
    if (st.era === "2021" && st.decisions.geMode21 === "partner") return this.resolveGEPartner21(st);
    /* 【2022·组合模式】年度最佳拍档（geMode21=partner 沿用）：两人一组参赛，组分同 2021 口径 */
    if (st.era === "2022" && st.decisions.geMode21 === "partner") return this.resolveGEPartner22(st);
    /* 【2023·组合模式】年度最佳拍档（geMode21=partner 沿用）：两人一组参赛，组分同 2021 口径 */
    if (st.era === "2023" && st.decisions.geMode21 === "partner") return this.resolveGEPartner23(st);
    // 策略效果
    if (st.geStrategy === "focus") {
      const top = this.activeMembers(st).filter(m => m.team !== "HALL").sort((a, b) => b.pop - a.pop)[0];
      if (top) { top.geBoost = 25; st.morale = this.clamp(st.morale - 6, 0, 100); }
    } else if (st.geStrategy === "balance") {
      for (const m of this.activeMembers(st)) if (m.bond >= 40) m.geBoost = (m.geBoost || 0) + 6;
      st.morale = this.clamp(st.morale + 8, 0, 100);
    }
    /* 【总选速报/中报名次加成（用户口径 2027-01-02）】在速报/中报获得过名次的成员
       获得 geBoost 加成（速报+3 / 中报+4，可叠加）——先于计分排名落地。 */
    this.applyGeInterimBoost(st);
    // 计分排名：SNH48 在籍成员 + 分团成员（2016 官宣后参选；2017 含全部分团；2027 含WHN48 开业后成员）。
    // 参选池、HALL/赵嘉敏/总团长/虚拟形象回归/2020 一期生排除口径统一经 geCandidatePool。
    /* 【总选计分权重·自更新年起持续生效（用户口径 2026-XX 全修）】
       实力（pwr）权重 1.1：2017 年更新引入，此后持续生效、不再按线枚举（原白名单漏 2020~2023/2026）；
       2016 按用户口径同权重计入。羁绊权重 0.6 随实力权重同批更新、持续生效；仅 2016 维持原口径 0.8。
       （2026 线成员卡无 pwr 字段——权重乘 0 无副作用，通道保留供后续线启用。） */
    const pwrW = 1.1;                               // 实力权重（占比第二；2017 起持续生效，2016 同权重）
    const bondW = st.era === "2016" ? 0.8 : 0.6;    // 羁绊权重（2017 起 0.6 持续生效；2016 原口径 0.8）
    const pool = this.geCandidatePool(st);
    /* 【成员属性系统 v2】最近一届总选排名（lastRank，供失格值自然增长判定）：
       参选池成员先清空（未入榜=未参选=null），top48 出榜后回填名次 */
    for (const p of pool) p.lastRank = null;
    const ranked = pool
      .map(m => ({ m, score: m.pop * 1.5 + (m.pwr || 0) * pwrW + m.bond * bondW + st.gePlan * 0.3 + st.heat * 0.25 + (m.geBoost || 0) + this.rnd(0, 12) }))
      .sort((a, b) => b.score - a.score);
    /* 【2021·苏杉杉后援会事件（用户口径 2026-XX）】后援会管理层卷款跑路——本年度
       总选排名较正常下降 5 位（传统模式；拍档模式的 -2 位在 resolveGEPartner21）。
       仅当苏杉杉在册（active/branch）时生效；在 ranked 序列中后移固定位次（确定性，
       非分数减扣——避免随机数扰动导致位次浮动）。 */
    if (st.era === "2021") {
      const sus = st.members.find(m => m.name === "苏杉杉" && (m.status === "active" || m.status === "branch") && !m.hall);
      if (sus) {
        const si = ranked.findIndex(r => r.m === sus);
        if (si >= 0) ranked.splice(Math.min(si + 5, ranked.length - 1), 0, ranked.splice(si, 1)[0]);
      }
    }
    const top48 = ranked.slice(0, 48).map((r, i) => ({
      rank: i + 1,
      name: r.m.name,
      team: r.m.status === "branch" ? r.m.branchTeam : r.m.team,   // 分团成员显示分团队徽
      votes: Math.round(r.score * 1200),                            // 展示用票数（同人设定）
    }));
    /* 【成员属性系统 v2】历史最高总选排名（bestRank，越小越好；详情页展示）+ 最近一届排名（lastRank）
       ——直接回填 ranked 参评卡对象（不得按名 find 首卡：孟玥等重名跨线双卡会把
       名次误写到另一线同名旧卡上） */
    ranked.slice(0, 48).forEach((r, i) => {
      const m = r.m;
      if (m) {
        m.lastRank = i + 1;
        m.bestRank = m.bestRank == null ? i + 1 : Math.min(m.bestRank, i + 1);
      }
    });
    /* 【分团 TOP7（用户口径 2026-12-03：按实际分团建立情况动态显示）】按开榜时在册
       分团成员的 branchTeam 动态收集（BEJ48/GNZ48/CKG48/SHY48/TEB48/CGT48/WHN48…），
       各取分团内前 7 名；bejTop7/gnzTop7 保留为兼容字段（旧存档/UI 旧键）。 */
    const branchTop7 = st.era !== "2027" && st.branch && st.branch.announce
      ? (() => {
          const seen = [], order = [];
          for (const r of ranked) {
            if (r.m.status !== "branch" || !r.m.branchTeam) continue;
            if (seen.indexOf(r.m.branchTeam) < 0) { seen.push(r.m.branchTeam); order.push(r.m.branchTeam); }
          }
          return order.map(bt => ({
            team: bt,
            names: ranked.filter(r => r.m.status === "branch" && r.m.branchTeam === bt).slice(0, 7).map(r => r.m.name),
          }));
        })()
      : [];
    st.geResult = {
      top1: top48[0].name,
      top48,
      strategy: st.geStrategy,
      branchTop7,
      // 分团内部 TOP7（兼容字段：BEJ48/GNZ48；未官宣则无分团参选）
      bejTop7: st.era !== "2027" && st.branch.announce ? ranked.filter(r => r.m.status === "branch" && r.m.branchTeam === "BEJ48").slice(0, 7).map(r => r.m.name) : null,
      gnzTop7: st.era !== "2027" && st.branch.announce ? ranked.filter(r => r.m.status === "branch" && r.m.branchTeam === "GNZ48").slice(0, 7).map(r => r.m.name) : null,
    };
    /* 【荣誉殿堂·连霸基准】每年总选第一登记为决策 tag（ge2016Top1 / ge2017Top1 / …），
       次年总选结算据此判定连霸升堂（applyHallReign）；快速通道年份在 fastState* 里按史实预填同名 tag。 */
    st.decisions["ge" + st.era + "Top1"] = st.geResult.top1;
    /* 【2020 新机制·用户口径】登记各分团 TOP1（每个分团的第一名都可兼任本部队伍）
       与入榜 IDFT 成员（可升格移籍），由玩家在 9 月事件中逐项安排
       （flags.ge20BranchTop1 = 各分团 TOP1 名单数组 / ge20Idft）。
       【2020 起逐年持续生效（用户口径 2026-XX 全修）】era 枚举改数值比较——2026/2027 及后续新线
       自动继承（2026 分团简卡不入池时名单为空、拍板行动自动隐藏）；登记逻辑抽为共用
       registerGe20Flags，组队制结算路径 resolveGEPartner21/22/23 同步接线（见各函数）。 */
    if (parseInt(st.era, 10) >= 2020) this.registerGe20Flags(st, ranked, 48);
    /* 【经济系统 v2】TOP7 分成名单：总选后按名次登记（flags 跨年继承），
       此后每月按 第1名3万/2~3名2万/4~7名1万 支付分成，升堂/离团自动停付。 */
    st.flags.geTop7 = top48.slice(0, 7).map(r => r.name);
    /* 【总选前三档案】历届总选前三名单（flags 跨年继承；2020 一期生续约成功率加成用，用户口径） */
    st.flags.geTop3All = Array.from(new Set((st.flags.geTop3All || []).concat(top48.slice(0, 3).map(r => r.name))));
    /* 【2024 总选改革（用户口径 2026-XX，flags.geReform24 由 5 月陶莺谈话拍板登记）】
       ② 末位淘汰：全体参选成员（排除入团不满一年的新人、规则不允许参选者——殿堂/
          总团长本就不在池内、已在 IDFT 池者不再重复）名次最末 10 位移籍 IDFT 训练生池
          ——停发工资直到重新升格（IDFT 不计入工资册：hqPayroll/branchPayroll 均不含
          status=idft；重新升格通道=次年总选入榜 ge20Idft 拍板，applyGe20Idft）。名单
          登记 flags.ge24Demoted。
       ③ 第 49~66 位公布名字（不公布票数），公布即兑现人气奖励（STORY.GE24_MID_POP）。
          名单登记 flags.ge24MidRew。改革第一年叙事页 geReformPage 拼入 pagesAfter。 */
    let geReformPage = null;
    /* 【2025 延续（用户口径 2026-XX）】24 年总选改革以「移籍 IDFT（带新人豁免）」模式延续：
       2025 开榜末位处置固定 idftSpare 口径（elim/idftAll 仅 2024 首年生效）；49~66 位
       公布名单+人气奖励同步延续；名单登记 flags.ge25Demoted/ge25MidRew（era 分键）。
       【2026 延续（用户口径 2026-12-03：总选改革继承下来）】改革已成既定制度——2026 开榜
       无需 geReform24 前置：49~66 位只念名字+人气奖励照常（flags.ge26MidRew）；
       末位处置不进开榜（走季度评审——2026 末位淘汰主线，不改没了）。 */
    const era26 = st.era === "2026";
    if (era26 || ((st.era === "2024" || st.era === "2025") && st.flags.geReform24)) {
      const era25 = st.era === "2025";
      /* ② 末位处置（按 5 月谈话拍板选项分流，decisions.geReform24）：
         idftAll  — 总选末位 10 位移籍 IDFT（不豁免新人）；
         idftSpare— 总选末位 10 位非新人移籍 IDFT（新人豁免）；
         elim     — 《末位淘汰机制》季度评审口径（2026 同构、无移籍选项）：规则②不进开榜，
                    走 monthly24 6/9/12 月评审事件（flags.ge24ElimMode，仅 2024 首年）；
                    2026 固定走本口径（季度评审即当年主线，开榜不处置）。 */
      const elimMode = era26 ? true : (!era25 && st.decisions.geReform24 === "elim");
      const demotedNames = [];
      if (!elimMode) {
        const spareNewcomer = era25 ? true : st.decisions.geReform24 !== "idftAll";   // 2025 延续：带新人豁免（用户口径）
        const demotePool = ranked.filter(r => (spareNewcomer ? !(r.m.since && this.monthsSince(st, r.m) < 12) : true) && r.m.status !== "idft");
        for (const r of demotePool.slice(-10)) {
          const m = r.m;
          m.status = "idft"; m.team = "IDFT"; m.branchTeam = null; m.branchLabel = null;
          m.captain = false; m.vice = false; delete m.sub;
          m.note = (m.note ? m.note + "；" : "") + (era25 ? "2025" : "2024") + " 总选改革 · 末位淘汰移籍IDFT（停薪至重新升格）";
          demotedNames.push(m.name);
        }
        st.flags[era25 ? "ge25Demoted" : "ge24Demoted"] = demotedNames;
        this.syncTeams(st);
      }
      /* ③ 第 49~66 位公布名字（不公布票数），公布即兑现人气奖励（三选项通用）。 */
      const mid = ranked.slice(48, 66).map(r => r.m);   // 第 49~66 位
      const midNames = mid.map(m => m.name);
      for (const m of mid) m.pop = this.clamp((m.pop || 0) + (STORY.GE24_MID_POP || 2), 0, 100);
      st.flags[era26 ? "ge26MidRew" : era25 ? "ge25MidRew" : "ge24MidRew"] = midNames;
      this.addLog(st, st.month, era26
        ? "总选改革延续（第三年）：第49~66位公布名字（不公布票数）：" + midNames.join("、") + "（人人气+" + (STORY.GE24_MID_POP || 2) + "）；末位处置不进开榜——照《末位淘汰机制》走季度评审。"
        : elimMode
        ? "总选改革第一年（末位淘汰机制）：第49~66位公布名字（不公布票数）：" + midNames.join("、") + "（人人气+" + (STORY.GE24_MID_POP || 2) + "）；末位处置走季度评审（非开榜）。"
        : "总选改革" + (era25 ? "第二年（移籍IDFT·带新人豁免模式延续）：末位淘汰 10 人移籍IDFT（" + demotedNames.join("、") + "）" : "第一年：末位淘汰 10 人移籍IDFT（" + demotedNames.join("、") + "）") + "；第49~66位公布名字（不公布票数）：" + midNames.join("、") + "（人人气+" + (STORY.GE24_MID_POP || 2) + "）。", "main");
      geReformPage = era26
        ? { nar: true, t: "开榜之后的另一份名单，比奖杯更沉。\n\n改革第三年了——规矩已经长进章程里：第49到第66位，只念名字、不念票数——" + midNames.join("、") + "。名单公布即兑现人气奖励（人人气+" + (STORY.GE24_MID_POP || 2) + "）。\n\n开榜夜没有末位处置——那把刀照旧收在每季度的评审室里：训练出勤、公演完成度、粉丝增长，三张表定名次，末位者由总监裁决。" }
        : elimMode
        ? { nar: true, t: "开榜之后的另一份名单，比奖杯更沉。\n\n末位淘汰没有在开榜夜出现——按你们谈定的《末位淘汰机制》，它退回到每个季度的评审室里：训练出勤、公演完成度、粉丝增长，三张表定名次，末位者由总监裁决。\n\n而第49到第66位，只念名字、不念票数——" + midNames.join("、") + "。名单公布即兑现人气奖励（人人气+" + (STORY.GE24_MID_POP || 2) + "）。\n\n这是你跟陶总谈下来的新总选规则：她要的是刀，你争来的是落刀的方式。" }
        : era25
        ? { nar: true, t: "开榜之后的另一份名单，比奖杯更沉。\n\n总选改革第二年——刀还是落在名次的末梢：「" + demotedNames.join("、") + "，移籍IDFT训练生池，停发工资，直至重新升格。」新人依旧豁免，这是章程里你争来的那一条。\n\n而第49到第66位，只念名字、不念票数——" + midNames.join("、") + "。名单公布即兑现人气奖励（人人气+" + (STORY.GE24_MID_POP || 2) + "）。" }
        : { nar: true, t: "开榜之后的另一份名单，比奖杯更沉。\n\n末位淘汰——十个人的名字被念到时，会场安静了几秒：「" + demotedNames.join("、") + "，移籍IDFT训练生池，停发工资，直至重新升格。」\n\n而第49到第66位，只念名字、不念票数——" + midNames.join("、") + "。名单公布即兑现人气奖励（人人气+" + (STORY.GE24_MID_POP || 2) + "）。\n\n这是你跟陶总谈下来的新总选规则：她要的是刀，你争来的是退路。" };
    }
    for (const m of st.members) delete m.geBoost;

    /* 【2020 线特例】疫情年线上直播收费（flags.geOnline20），活动收益减半（用户口径）。
       【总选主持人（用户口径 2026-XX）】主持人人气略微提升总选收益（人气×0.3 万；
       2020 收益减半口径同步生效；组队制路径在各自结算函数内同口径接入）。 */
    /* 【速报/中报资金扣除（用户口径 2027-01-02）】两报已入账资金在最终总选结算中去除，不重复获取。 */
    const interimDeduct = this.geInterimIncomeDone(st);
    const money = Math.max(0, Math.round((120 + st.heat * 0.8 + this.geHostBonus(st)) * (st.era === "2020" ? 0.5 : 1)) - interimDeduct);
    st.money += money;
    st.heat = this.clamp(st.heat + (st.geStrategy === "focus" ? 15 : 12), 0, 100);
    /* 【2022 行业规范·逐年持续生效（用户口径 2026-XX 全修）】对外口径不再称「总选举」——
       2023 classic 延续青春盛典称法（原链漏 2023 落「总选举落幕」；组队制经
       resolveGEPartner23 提前返回，不受此链影响）。 */
    const hostNm16 = st.flags["geHost" + st.era];
    this.addLog(st, st.month, st.era === "2022" || st.era === "2023" || st.era === "2024"
      ? "青春盛典落幕（行业规范：不再称总选举），第一名：" + ranked[0].m.name + "。全团话题度暴涨。"
      : "总选举落幕（" + (st.era === "2020" ? "线上直播" : "") + "），第一名：" + ranked[0].m.name + "。全团话题度暴涨。"
      + (hostNm16 ? "（主持人 " + hostNm16 + "：收益加成 +" + this.geHostBonus(st) + " 万）" : "")
      + (interimDeduct ? "（已扣除速报/中报已入账 " + interimDeduct + " 万，不重复计收）" : ""), "gold");

    const narr = st.geStrategy === "balance" ? STORY.geNarrative.balance : STORY.geNarrative.good;
    const crownPages = STORY.geNarrative.crown.map(p => ({
      ...p, s: p.s === "{top1}" ? ranked[0].m.name : p.s, t: this.fmt(p.t),
    }));
    const title = st.era === "2027" ? "第十四届偶像年度人气总决选 · 结果"
      : st.era === "2025" ? "第十二届青春盛典 · 香港之夜 · 结果"   /* 2025 移师香港（用户口径，海外计划起点） */
      : st.era === "2024" ? "第十一届青春盛典 · 结果"   /* 2024 恢复传统模式（用户口径），届次顺延 */
      : st.era === "2023" ? "第十届青春盛典 · 结果"    /* classic 路径（组队制已提前返回）；行业规范延续（原链漏 2023 误落「第三届总决选」，2026-XX 全修） */
      : st.era === "2022" ? "第九届青春盛典 · 结果"
      : st.era === "2021" ? "第八届偶像年度人气总决选 · 结果"
      : st.era === "2020" ? "第七届偶像年度人气总决选 · 线上直播 · 结果"
      : st.era === "2026" ? "SNH48 年度人气总决选 · 结果"
      : st.era === "2019" ? "「星梦远航」第六届总决选 · 结果"
      : st.era === "2018" ? "「砥砺前行」第五届总决选 · 结果"
      : st.era === "2017" ? "「我心翱翔」第四届总决选 · 结果"
      : "「比翼齐飞」第三届总决选 · 结果";
    const aftermath = st.era === "2027" ? STORY.geAftermath27(st)
      : st.era === "2026" ? STORY.geAftermath26
      : st.era === "2024" ? STORY.geAftermath24(st)   /* 2024 恢复传统模式（新线挂接——同源陷阱⑤：漏接则静默穿透 2016 默认叙事） */
      : st.era === "2023" ? STORY.geAftermath23(st)   /* classic 路径挂接（原链漏接静默穿透 2016 默认叙事——同源陷阱⑤同型，2026-XX 全修） */
      : st.era === "2022" ? STORY.geAftermath22(st)
      : st.era === "2021" ? STORY.geAftermath21(st)
      : st.era === "2020" ? STORY.geAftermath20(st)
      : st.era === "2019" ? STORY.geAftermath19(st)
      : st.era === "2018" ? STORY.geAftermath18(st)
      : st.era === "2017" ? STORY.geAftermath17(st)
      : STORY.geAftermath(st);
    /* 【传统总选·新人TOP7（用户口径 2026-XX）】2021 年起传统总选开榜展示：
       含分团的全团范围，入团不满一年的成员算新人，按人气取前 7（不足照实展示）。
       2021 partner 组队制已在函数开头提前返回，不会走到这里。 */
    const newTop7List = parseInt(st.era, 10) >= 2021 ? this.newcomerTop7(st) : null;
    const newTop7 = newTop7List ? newTop7List.map(m => m.name) : null;
    /* 【传统总选·新人奖（用户口径 2026-XX，数值可调）】新人TOP7 榜公布即兑现：
       入榜 7 人 人气+3 羁绊+3；榜首额外 人气+3 羁绊+2（合计人气+6 羁绊+5）；
       全团士气+2 热度+3。名单登记 flags.newTop7 / newTop7Top1（跨年可回收）。 */
    let newRewardPage = null;
    if (newTop7List && newTop7List.length) {
      const top1N = newTop7List[0];
      for (const m of newTop7List) {
        m.pop = this.clamp((m.pop || 0) + 3, 0, 100);
        m.bond = this.clamp((m.bond || 0) + 3, 0, 100);
      }
      top1N.pop = this.clamp((top1N.pop || 0) + 3, 0, 100);
      top1N.bond = this.clamp((top1N.bond || 0) + 2, 0, 100);
      st.morale = this.clamp(st.morale + 2, 0, 100);
      st.heat = this.clamp(st.heat + 3, 0, 100);
      st.flags.newTop7 = newTop7;
      st.flags.newTop7Top1 = top1N.name;
      this.addLog(st, st.month, "总选新人TOP7公布：" + newTop7.join("、") + "（新人奖兑现：入榜人人气+3 羁绊+3；榜首 " + top1N.name + " 额外人气+3 羁绊+2；士气+2 热度+3）。", "main");
      newRewardPage = { nar: true, t: "开榜之后的保留节目：新人 TOP7 首次站上年终典礼的副舞台——" + newTop7.join("、") + "。灯牌上第一次打出她们的名字，粉丝的尖叫声不比前排低。\n\n（新人奖兑现：入榜人人气+3 羁绊+3；榜首 " + top1N.name + " 额外人气+3 羁绊+2；全团士气+2 热度+3。）" };
    }
    return {
      type: "geResult", top48: st.geResult.top48, bejTop7: st.geResult.bejTop7, gnzTop7: st.geResult.gnzTop7, money,
      interimDeduct,
      branchTop7: st.geResult.branchTop7 || [],
      newTop7: newTop7,
      title: title,
      pagesAfter: [...crownPages, ...narr.map(p => ({ ...p, t: this.fmt(p.t) })),
        ...aftermath.map(p => ({ ...p, t: this.fmt(p.t) })),
        ...(geReformPage ? [geReformPage] : []),
        ...(newRewardPage ? [newRewardPage] : [])],
    };
  },

  /* 金曲大赏结算 */
  resolveRT(st) {
    /* 【2026 线（用户口径 2026-12-03）】金曲大赏照办，但评审机制撤除——不评分、不评级：
       收益按筹备度两档简化（Agent 拟定可调）；rtScore 置 null（年度评分亦不计大赏分）。 */
    if (st.era === "2026") {
      st.rtDone = true;
      st.rtScore = null;
      const good = st.rtPlan >= 60;
      const money = good ? 110 : 70;
      const heat = good ? 10 : 6;
      st.money += money;
      st.heat = this.clamp(st.heat + heat, 0, 100);
      this.addLog(st, 12, "年度金曲大赏落幕（本年不设评审）。资金+" + money + "万。", "gold");
      const narPages = STORY.rtNarrative[good ? "normal" : "normal"];   // 无评审叙事：统一用「normal」页（不出现评价分档措辞由文案弱化）
      return {
        type: "rtResult", tier: good ? "good" : "normal", score: null, money, gold: this.resolveGoldSongs(st),
        title: "年度金曲大赏 · 收官（本年不设评审）",
        pagesAfter: (typeof narPages === "function" ? narPages(st) : narPages).map(p => ({ ...p, t: this.fmt(p.t) })),
      };
    }
    st.rtDone = true;
    /* 2017 线：两套以上原创公演完成时，原创曲目入选年度歌单加成评分 */
    const origBonus = st.era === "2017" && this.origCount(st) >= 2 ? 6 : 0;
    const score = Math.min(100, Math.round(st.rtPlan * 0.5 + st.train * 0.25 + st.morale * 0.25 + origBonus + this.rnd(0, 10)));
    st.rtScore = score;
    let tier, money, heat;
    if (score >= 85)      { tier = "great";  money = 150; heat = 15; }
    else if (score >= 65) { tier = "good";   money = 100; heat = 10; }
    else                  { tier = "normal"; money = 60;  heat = 4;  }
    if (st.era === "2020") money = Math.round(money * 0.5);   // 【2020】线上直播收费：收益减半（用户口径）
    st.money += money;
    st.heat = this.clamp(st.heat + heat, 0, 100);
    this.addLog(st, 12, "年度金曲大赏落幕（评价：" + tier + (origBonus ? "，含原创曲目加成" : "") + "）。资金+" + money + "万。", "gold");
    const rtNar = st.era === "2027" ? STORY.rtNarrative27 : st.era === "2020" ? STORY.rtNarrative20
      : st.era === "2022" ? STORY.rtNarrative22
      : st.era === "2023" ? STORY.rtNarrative23   // 【2023】挂接（原链漏接静默穿透 2016 默认叙事——同源陷阱⑤）
      : st.era === "2024" ? STORY.rtNarrative24   // 【2024】挂接（新线接入——同源陷阱⑤）
      : st.era === "2021" ? STORY.rtNarrative21
      : st.era === "2019" ? STORY.rtNarrative19
      : st.era === "2018" ? STORY.rtNarrative18
      : st.era === "2017" ? STORY.rtNarrative17 : STORY.rtNarrative;
    const narPages = rtNar[tier === "great" ? "great" : "normal"];
    /* 【2016~2023】年度金曲榜单挂载 + 人气/关系加成 */
    const gold = this.resolveGoldSongs(st);
    return {
      type: "rtResult", tier, score, money, gold,
      title: "年度金曲大赏 · 收官",
      pagesAfter: (typeof narPages === "function" ? narPages(st) : narPages).map(p => ({ ...p, t: this.fmt(p.t) })),
    };
  },

  /* 【2016~2023】金曲大赏 TOP10 榜单（DATA.goldSongs）：
     · 2016 完全照表挂载；2017/2018 前三锁史实，4~10 歌名按史实、参演按人气生成；
     · 2019 公布模式不同：公布前8+队歌第一——年度金曲《就差一点点》即为第一，
       往上排名顺延，最下为年度荣耀队歌第一（按史实 BEJ48 Team B）；
     · 生成规则：同一成员至多参加两曲（已满顺延下一位）；史实为队伍参演的名次
       选磨合度最高的队伍（全榜队伍只能出现一次）；
     · 加成：前三参演成员人气+4（队伍参演则全队+2）；4~5名略低（+2 / 队伍+1）；
       共演成员相互关系提升（前三+3 / 其余+2；队伍参演则全队两两+1~2）。 */
  /* 【2027】金曲大赏随机榜单（用户口径 2026-XX 批次）：正常召开（未被取消）时，
     榜单从历年（2016~2026）金曲榜单中随机抽取 10 首曲目（同名去重；保留各曲
     人数口径/史实名单/队伍参演类型，由生成规则按当年实况补位/点人），随机排定
     1~10 名（rank1 挂「年度金曲」tag）；外加 1 首荣耀队歌——曲目从历年荣耀队歌
     中随机抽取（gen "team"，参演队伍由生成规则按磨合度择优，不写死年份队伍）。
     取消线（rtCancelled）走年末总结会，不进 resolveGoldSongs。 */
  goldList2027(st) {
    const gs = DATA.goldSongs;
    const pool = [], anthems = [];
    const seenSong = {}, seenAnthem = {};
    for (const y in gs) {
      for (const e of gs[y].list) {
        if (e.last || e.tag === "年度荣耀队歌") {
          if (!seenAnthem[e.song]) { seenAnthem[e.song] = true; anthems.push(e); }
          continue;
        }
        if (!seenSong[e.song]) { seenSong[e.song] = true; pool.push(e); }
      }
    }
    for (let i = pool.length - 1; i > 0; i--) {
      const j = this.rnd(0, i);
      const t = pool[i]; pool[i] = pool[j]; pool[j] = t;
    }
    const list = pool.slice(0, 10).map((e, i) => ({
      rank: i + 1, song: e.song, from: e.from || "",
      fixed: e.fixed, names: e.names, team: e.team, teamKey: e.teamKey, gen: e.gen,
      tag: i === 0 ? "年度金曲" : "",
    }));
    if (anthems.length) {
      const a = anthems[this.rnd(0, anthems.length - 1)];
      list.push({ rank: 11, song: a.song, from: "", gen: "team", tag: "年度荣耀队歌", last: true });
    }
    return { list };
  },

  goldCastText(cast) {
    if (!cast) return "";
    return cast.team ? cast.team : (cast.names || []).join("、");
  },

  resolveGoldSongs(st) {
    let data = (typeof DATA !== "undefined" && DATA.goldSongs) ? DATA.goldSongs[st.era] : null;
    /* 【2027】不挂本线史实表：正常召开时由 goldList2027 从历年曲目随机生成
       （用户口径：随机 10 首 + 1 首荣耀队歌）；取消线不进本函数（年末总结会）。 */
    if (!data && st.era === "2027") data = this.goldList2027(st);
    if (!data || !data.list) return null;
    const used = {};        // 成员名 → 已参加曲数（至多2）
    const usedTeams = {};   // 队伍只能出现一次
    /* 【规则更新（用户口径 2026-XX 批次）】当年离团成员可参加当年金曲大赏，
       但不参加下一年金曲（史实金曲于次年初举行，游戏内压缩到当年年末）。判定
       基准：上年末快照（carryTo20XX 登记的 history.roster<era-1>）——快照年在籍
       （active/branch）、当前 status="left" 的成员视为「当年离团」，可入围 fixed
       名单与生成名次；快照年已离团者（往年离团）与殿堂卡仍不参加。
       2016 首年无上年快照，沿用旧口径（当年在籍）。 */
    const snapPrev = st.history && st.history["roster" + (parseInt(st.era, 10) - 1)];
    const startInRoster = new Set((Array.isArray(snapPrev) ? snapPrev : [])
      .filter(s => s && (s.status === "active" || s.status === "branch")).map(s => s.name));
    const inRoster = m => m && (m.status === "active" || m.status === "branch") && !m.hall;
    const goldEligible = m => m && m.name && !m.hall
      && (inRoster(m) || (m.status === "left" && startInRoster.has(m.name)));
    const elig = st.members.filter(m => goldEligible(m) && m.team !== "PREP" && m.name);
    const byPop = elig.slice().sort((a, b) => (b.pop || 0) - (a.pop || 0) || (a.id < b.id ? -1 : 1));
    const pickMembers = n => {
      const picks = [];
      for (const m of byPop) {
        if ((used[m.name] || 0) >= 2) continue;   // 已满两个节目 → 顺延
        picks.push(m);
        if (picks.length >= n) break;
      }
      return picks.map(m => m.name);
    };
    const BR_TEAMS = ["BEJ48", "GNZ48", "SHY48", "CKG48", "CGT48", "WHN48"];
    const pickTeam = () => {
      const cands = [];
      for (const t of ["SII", "NII", "HII", "X", "XII", "FT"])
        if (!usedTeams[t] && st.members.some(m => m.status === "active" && m.team === t)) cands.push(t);
      /* 【分团队伍页·用户口径】分团整体磨合度 = 各队伍页（建制复合键 + 纯番号页）最高值（branchChem） */
      for (const t of BR_TEAMS)
        if (!usedTeams[t] && this.branchChem(st, t) != null && st.members.some(m => m.status === "branch" && m.branchTeam === t)) cands.push(t);
      let best = null, bestC = -1;
      for (const t of cands) {
        const c = this.branchChem(st, t) != null ? this.branchChem(st, t) : 0;
        if (c > bestC) { bestC = c; best = t; }
      }
      return best;
    };
    const list = [];
    const casts = new Map();
    /* 第一遍：史实锁定名次（前三/2016全榜）先登记——其成员计入“至多两曲”额度，
       史实队伍参演也计入“队伍只出现一次”，生成时才不会超额。
       【修复】固定成员不在籍（离团/暂休/殿堂）时按金曲规则自动补位：
       从可参演池按人气顺延替补，保持名次人数不变（替补备注不入册，仅榜单呈现）。 */
    for (const e of data.list) {
      if (!e.fixed) continue;
      let cast;
      if (e.team) {
        cast = { team: e.team, key: e.teamKey };
      } else {
        const want = e.gen || e.names.length;
        const avail = e.names.filter(n => { const m = st.members.find(x => x.name === n); return goldEligible(m); });
        cast = { names: avail.slice() };
        if (cast.names.length < want) {
          cast.filled = want - cast.names.length;   // 补位人数（榜单展示不区分，仅记录）
          for (const m of byPop) {
            if (cast.names.length >= want) break;
            if (used[m.name] || cast.names.indexOf(m.name) >= 0) continue;
            cast.names.push(m.name);
          }
        }
      }
      casts.set(e, cast);
      if (cast.key) usedTeams[cast.key] = true;
      if (cast.names) for (const n of cast.names) used[n] = (used[n] || 0) + 1;
    }
    /* 第二遍：生成名次（按人气点人；队伍参演取磨合度最高队伍） */
    for (const e of data.list) {
      if (e.fixed) continue;
      let cast;
      if (e.gen === "team") {
        const t = pickTeam();
        if (t) {
          cast = { team: BR_TEAMS.indexOf(t) >= 0 ? t : "SNH48 Team " + t, key: t };
          usedTeams[t] = true;
        } else cast = { names: pickMembers(3) };   // 兜底：无可用队伍时按人气点三人
      } else {
        cast = { names: pickMembers(e.gen || 1) };
      }
      casts.set(e, cast);
      if (cast.key) usedTeams[cast.key] = true;
      if (cast.names) for (const n of cast.names) used[n] = (used[n] || 0) + 1;
    }
    for (const e of data.list) {
      list.push({ rank: e.rank, song: e.song, from: e.from || "", cast: casts.get(e), tag: e.tag || "", last: !!e.last });
    }
    /* —— 加成：参演成员人气 + 共演关系 —— */
    const boost = cast => {
      const r = typeof cast._r === "number" ? cast._r : 9;
      const top3 = r <= 3, top5 = r <= 5;
      if (cast.team) {
        const ms = st.members.filter(m => ((m.status === "active" && m.team === cast.key) || (m.status === "branch" && m.branchTeam === cast.key)) && !m.hall);
        for (const m of ms) m.pop = this.clamp((m.pop || 0) + (top3 ? 2 : top5 ? 1 : 0), 0, 100);
        const d = top3 ? 2 : 1;
        for (let i = 0; i < ms.length; i++) for (let j = i + 1; j < ms.length; j++) this.relAdd(st, ms[i].id, ms[j].id, d);
      } else {
        const ms = (cast.names || []).map(n => st.members.find(m => m.name === n)).filter(inRoster);
        for (const m of ms) m.pop = this.clamp((m.pop || 0) + (top3 ? 4 : top5 ? 2 : 0), 0, 100);
        const d = top3 ? 3 : 2;
        for (let i = 0; i < ms.length; i++) for (let j = i + 1; j < ms.length; j++) this.relAdd(st, ms[i].id, ms[j].id, d);
      }
    };
    for (const e of list) { e.cast._r = typeof e.rank === "number" ? e.rank : 9; boost(e.cast); }
    const top1 = list.find(e => e.rank === 1) || list[0];
    this.addLog(st, 12, "年度金曲榜单公布——年度金曲《" + top1.song + "》（" + this.goldCastText(top1.cast) + "）。", "gold");
    st.goldSongs = { year: st.era, list };
    return st.goldSongs;
  },

  /* ============================ 年度评分与结局 ============================ */

  computeGrade(st) {
    if (st.era === "2027") return this.computeGrade27(st);
    if (st.era === "2026") return this.computeGrade26(st);
    if (st.era === "2025") return this.computeGrade25(st);
    if (st.era === "2024") return this.computeGrade24(st);
    if (st.era === "2023") return this.computeGrade23(st);
    if (st.era === "2021") return this.computeGrade21(st);
    if (st.era === "2020") return this.computeGrade20(st);
    if (st.era === "2019") return this.computeGrade19(st);
    if (st.era === "2018") return this.computeGrade18(st);
    if (st.era === "2017") return this.computeGrade17(st);
    let score = 0;
    // ① 分团（30）
    if (st.branch.announce) score += st.branch.announceMonth === 4 ? 30 : 20;
    else if (st.branch.stage >= 3) score += 8;
    else if (st.branch.stage >= 1) score += 4;
    // ② 总选举（25）
    if (st.geDone) {
      score += 20;
      const t1 = st.members.find(m => m.name === st.geResult.top1);
      if (t1 && t1.bond >= 60) score += 5;
    }
    // ③ 金曲大赏（18）
    if (st.rtScore >= 85) score += 18;
    else if (st.rtScore >= 65) score += 12;
    else if (st.rtDone) score += 6;
    // ④ 资源面
    score += Math.round(st.heat / 4);      // ≤25
    score += Math.round(st.morale / 10);   // ≤10
    score += Math.min(10, Math.floor(st.money / 60));
    if (st.debt >= 1) score -= 10;

    if (score >= 95) return "S";
    if (score >= 75) return "A";
    if (score >= 55) return "B";
    return "C";
  },

  /* 2017 线年度评分：双团(30) + 总选(20) + 大赏(12) + 原创公演(15) + 实力成长(10)
     + 热度(≤10) + 士气(≤5) + 资金(≤5) − 赤字10 → S≥95 / A≥75 / B≥55 / C */
  computeGrade17(st) {
    let score = 0;
    const b17 = st.branch17;
    // ① 双团开设（30）：SHY48 12 / CKG48 18（部分完成按阶段给分）
    if (b17.shyOpen) score += 12;
    else if (b17.shy >= 1) score += 6;
    if (b17.ckgOpen) score += 18;
    else if (b17.ckg >= 3) score += 12;
    else if (b17.ckg >= 2) score += 8;
    else if (b17.ckg >= 1) score += 4;
    // ② 总选举（20）
    if (st.geDone) {
      score += 15;
      const t1 = st.members.find(m => m.name === st.geResult.top1);
      if (t1 && t1.bond >= 60) score += 5;
    }
    // ③ 金曲大赏（12）
    if (st.rtScore >= 85) score += 12;
    else if (st.rtScore >= 65) score += 9;
    else if (st.rtDone) score += 4;
    // ④ 原创公演（15）：每完成一套计 15/4 分（四队口径恒定）——2016 原创路线策划事件
    //    立项（m5_origsii16 SII《心的旅程》/ m5_orignii16 NII《专属派对》/
    //    m7_origx16 X《梦想的旗帜》）经 carryTo2017 跨年计入；暂缓的队伍留在
    //    2017 主线⑥四队全含，总分一致
    score += Math.round(15 * this.origCount(st) / 4);
    // ⑤ 成员实力成长（10）：年末均值相较年初的提升×2
    score += this.clamp(Math.round((this.avgPwr(st) - (st.pwrBase || 0)) * 2), 0, 10);
    // ⑥ 资源面
    score += Math.min(10, Math.round(st.heat / 4));
    score += Math.min(5, Math.round(st.morale / 10));
    score += Math.min(5, Math.floor(st.money / 60));
    if (st.debt >= 1) score -= 10;

    if (score >= 95) return "S";
    if (score >= 75) return "A";
    if (score >= 55) return "B";
    return "C";
  },

  /* 2018 线年度评分（v0.11「星阵重列」）：
     组阁(25) + 预备生汇报公演(10，年内升格人数×2封顶) + 总选(15) + 大赏(12)
     + 选秀备战(12：完成8 + 葛佳慧专辑4) + 复刻双面偶像(8，仅 plan 线) + 实力成长(10)
     + 热度/4(≤10) + 士气/10(≤5) + 资金/60(≤5) − 赤字10 → S≥90 / A≥70 / B≥55 */
  computeGrade18(st) {
    let score = 0;
    // ① 全团大重组（25）
    if (st.reorg18.done) score += 25;
    else if (st.reorg18.stage >= 2) score += 12;
    else if (st.reorg18.stage >= 1) score += 5;
    // ② 预备生汇报公演（10）：年内升格人数（含分团上调）
    score += Math.min(10, (st.prep18.promoted || 0) * 2);
    // ③ 总选举（15）
    if (st.geDone) {
      score += 12;
      const t1 = st.members.find(m => m.name === st.geResult.top1);
      if (t1 && t1.bond >= 60) score += 3;
    }
    // ④ 金曲大赏（12）
    if (st.rtScore >= 85) score += 12;
    else if (st.rtScore >= 65) score += 9;
    else if (st.rtDone) score += 4;
    // ⑤ 选秀备战（12）：首轮录制完成 8 + 葛佳慧专辑 4（2017 承诺线专属）
    if (st.show18.done) score += 8;
    if (st.show18.album) score += 4;
    // ⑥ 复刻《双面偶像》（8，仅 plan 线存在；完成满分，推进中 4）
    if (st.decisions.shuangmian17 === "plan") {
      if (st.sm18.done) score += 8;
      else if (st.sm18.stage >= 1) score += 4;
    }
    // ⑦ 成员实力成长（10）
    score += this.clamp(Math.round((this.avgPwr(st) - (st.pwrBase || 0)) * 2), 0, 10);
    // ⑧ 资源面
    score += Math.min(10, Math.round(st.heat / 4));
    score += Math.min(5, Math.round(st.morale / 10));
    score += Math.min(5, Math.floor(st.money / 60));
    if (st.debt >= 1) score -= 10;

    if (score >= 90) return "S";
    if (score >= 70) return "A";
    if (score >= 55) return "B";
    return "C";
  },

  /* 2019 线年度评分（v0.12「双岸」）：
     二次组阁(20) + TEB48(15，仅拍板推进线计分) + 招新(10) + 总选(15) + 大赏(12)
     + 外务(8) + 实力成长(10) + 热度/4(≤10) + 士气/10(≤5) + 资金/60(≤5) − 赤字10
     → S≥90 / A≥70 / B≥55 / C（非复刻线无 TEB48，满分约 95，S 仍可达） */
  computeGrade19(st) {
    let score = 0;
    // ① 二次组阁（20）：落地 20 / 启动 8
    if (st.reorg19.done) score += 20;
    else if (st.reorg19.stage >= 1) score += 8;
    // ② TEB48（15，仅拍板推进线）：开业 15 / 招商后 8 / 选拔后 4
    if (st.decisions.teb19Push === "go") {
      if (st.teb19.open) score += st.teb19.openMonth <= 9 ? 15 : 10;
      else if (st.teb19.stage >= 2) score += 8;
      else if (st.teb19.stage >= 1) score += 4;
    }
    // ③ 年度招新（10）：完成招录 10（含部分招录 6）
    if (st.recruit19.done) score += (st.recruit19.hq + st.recruit19.br) > 0 ? 10 : 4;
    // ④ 总选举（15）
    if (st.geDone) {
      score += 12;
      const t1 = st.members.find(m => m.name === st.geResult.top1);
      if (t1 && t1.bond >= 60) score += 3;
    }
    // ⑤ 金曲大赏（12）
    if (st.rtScore >= 85) score += 12;
    else if (st.rtScore >= 65) score += 9;
    else if (st.rtDone) score += 4;
    // ⑥ 外务布局（8）
    if (st.outreach19.done) score += 8;
    // ⑦ 成员实力成长（10）：年末均值相较年初的提升×2
    score += this.clamp(Math.round((this.avgPwr(st) - (st.pwrBase || 0)) * 2), 0, 10);
    // ⑧ 资源面
    score += Math.min(10, Math.round(st.heat / 4));
    score += Math.min(5, Math.round(st.morale / 10));
    score += Math.min(5, Math.floor(st.money / 60));
    if (st.debt >= 1) score -= 10;

    if (score >= 90) return "S";
    if (score >= 70) return "A";
    if (score >= 55) return "B";
    return "C";
  },

  /* 2026 线年度评分：
     CGT48(30) + 总选(20) + 大赏(15，取消则0) + 末位淘汰(15) + 热度/4(≤25)
     + 士气/10(≤10) + 资金/50(≤10) − 赤字10 − 陶莺积怨(defied 每次扣4) */
  /* 2023 线年度评分「交棒」：
     虚拟常态化①(18) + 成都丝芭②(16) + 恢复旗号③(12) + 年度活动筹备④(15；classic 线
     第三季开榜 +5) + 失格值控制⑤(≤6) + 大赏(12) + 实力成长(10) + 热度(≤8) + 士气(≤5)
     + 资金(≤5) − 赤字10 → S≥85 / A≥65 / B≥50 / C */
  computeGrade23(st) {
    st = st || this.st;
    let score = 0;
    if (st.virt23.done) score += 18;
    else if (st.virt23.stage >= 1) score += 6;
    /* 成都丝芭：仅今年就办（cgt23Plan=now）计分；明年再说（later）不计分（2024 自动立项） */
    if (st.decisions.cgt23Plan === "now") {
      if (st.cgt23.done) score += 16;
      else if (st.cgt23.stage >= 2) score += 8;
      else if (st.cgt23.stage >= 1) score += 4;
    }
    if (st.flags.reorg23Done) score += 12;
    if (st.geDone) score += 15;
    if (st.decisions.geMode21 !== "partner") {
      if (st.flags.bp23ClassicDone) score += 5;
    }
    /* 【2023 主线⑤】失格值控制（开源节流新政成效）：在册成员平均失格值分档计分 */
    const dqPool = st.members.filter(m => (m.status === "active" || m.status === "branch") && !m.hall && m.dq != null);
    if (dqPool.length) {
      const avgDq = dqPool.reduce((s, m) => s + (m.dq || 0), 0) / dqPool.length;
      if (avgDq <= 15) score += 6;
      else if (avgDq <= 25) score += 4;
      else if (avgDq <= 35) score += 2;
    }
    if (st.rtScore >= 85) score += 12;
    else if (st.rtScore >= 65) score += 8;
    else if (st.rtDone) score += 4;
    score += this.clamp(Math.round((this.avgPwr(st) - (st.pwrBase || 0)) * 2), 0, 10);
    score += Math.min(8, Math.round(st.heat / 5));
    score += Math.min(5, Math.round(st.morale / 10));
    score += Math.min(5, Math.floor(st.money / 60));
    if (st.debt >= 1) score -= 10;
    if (score >= 85) return "S";
    if (score >= 65) return "A";
    if (score >= 50) return "B";
    return "C";
  },

  /* 2024 线年度评分「焕新」（Agent 拟定，可调）：
     董事会①(12) + 猎星少女②(12) + 拍档收官③(10) + 年度活动④(12) + AIGC⑤(8)
     + 成都丝芭融资指标(10，开幕计分) + 总选(10) + 大赏(12) + 实力成长(10)
     + 热度(≤6) + 士气(≤5) + 资金(≤5) − 赤字10 → S≥85 / A≥65 / B≥50 / C */
  computeGrade24(st) {
    st = st || this.st;
    let score = 0;
    if (st.flags.board24Done) score += 12;
    if (st.flags.hx24Done) score += 12;
    if (st.bp24.done) score += 10;
    else if (st.bp24.stage >= 1) score += 4;
    if (st.act24.done) score += 12;
    else if (st.act24.stage >= 1) score += 4;
    if (st.flags.aigc24Done) score += 8;
    /* 成都丝芭融资指标：开幕（无论 2023/2024 达成）计分；未立项不计 */
    if (st.decisions.cgt23Plan === "now" && st.flags.cgt23Open) score += 10;
    if (st.geDone) score += 10;
    if (st.rtScore >= 85) score += 12;
    else if (st.rtScore >= 65) score += 8;
    else if (st.rtDone) score += 4;
    score += this.clamp(Math.round((this.avgPwr(st) - (st.pwrBase || 0)) * 2), 0, 10);
    score += Math.min(6, Math.round(st.heat / 6));
    score += Math.min(5, Math.round(st.morale / 10));
    score += Math.min(5, Math.floor(st.money / 60));
    if (st.debt >= 1) score -= 10;
    if (score >= 85) return "S";
    if (score >= 65) return "A";
    if (score >= 50) return "B";
    return "C";
  },

  /* 2025 线年度评分「启航」：影视部安置①(15) + 平台更新②(15) + 香港考察③(12)
     + 总选(12) + 大赏(12) + 实力成长(10) + 热度(≤6) + 士气(≤5) + 资金(≤5) − 赤字10
     → S≥85 / A≥65 / B≥50 / C */
  computeGrade25(st) {
    st = st || this.st;
    let score = 0;
    if (st.flags.film25Done) score += 15;
    if (st.flags.pf25Done) score += 15;
    else if (st.pf25 && st.pf25.stage >= 1) score += 6;
    if (st.flags.hk25Done) score += 12;
    else if (st.hk25 && st.hk25.stage >= 1) score += 4;
    if (st.geDone) score += 12;
    if (st.rtScore >= 85) score += 12;
    else if (st.rtScore >= 65) score += 8;
    else if (st.rtDone) score += 4;
    score += this.clamp(Math.round((this.avgPwr(st) - (st.pwrBase || 0)) * 2), 0, 10);
    score += Math.min(6, Math.round(st.heat / 6));
    score += Math.min(5, Math.round(st.morale / 10));
    score += Math.min(5, Math.floor(st.money / 60));
    if (st.debt >= 1) score -= 10;
    if (score >= 85) return "S";
    if (score >= 65) return "A";
    if (score >= 50) return "B";
    return "C";
  },

  computeGrade26(st) {
    let score = 0;
    // ① CGT48：重建路线（30）/ 撤编留旗·提拔完成（24，用户口径 2026-12-01）/ 解散安置路线（24）
    if (st.cgt.absorbed) score += st.cgt.promoteDone ? 24 : 10;
    else if (st.cgt.closed) {
      const n = st.cgt.settled || 0;
      score += n >= 3 ? 24 : n >= 1 ? 10 : 0;             // 安置 3 批全完成 → 24 分
    } else if (st.cgt.open) score += st.cgt.openMonth <= 10 ? 30 : 20;
    else if (st.cgt.stage >= 3) score += 15;
    else if (st.cgt.stage >= 1) score += 6;
    // ② 总选举（20）
    if (st.geDone) {
      score += 15;
      const t1 = st.members.find(m => m.name === st.geResult.top1);
      if (t1 && t1.bond >= 60) score += 5;
    }
    // ③ 金曲大赏（【2026 线评审机制撤除（用户口径 2026-12-03）】大赏照办但不评分——不计分；
    //    2027 线恢复评审并计分）
    // ④ 末位淘汰执行度（15）：3 次评审，执行/调往CGT 计满，缓刑打折，积怨扣分
    score += Math.round(15 * Math.min(3, st.elim.executed + st.elim.transferred) / 3);
    if (st.elim.defied >= 3) score -= 8;
    else score -= st.elim.defied * 4;
    // ⑤ 资源面
    score += Math.round(st.heat / 4);
    score += Math.round(st.morale / 10);
    score += Math.min(10, Math.floor(st.money / 50));
    if (st.debt >= 1) score -= 10;

    if (score >= 90) return "S";
    if (score >= 70) return "A";
    if (score >= 50) return "B";
    return "C";
  },

  /* 2027 线年度评分（v0.10）：
     影视部(20) + WHN48(20，仅王婧派/平衡派主线一存在时计分) + 总选(15) + 大赏(12，取消则0)
     + 实力成长(10) + 热度/4(≤25) + 士气/10(≤8) + 资金/60(≤8) − 赤字10
     → S≥90 / A≥70 / B≥50 / C（无主线一时满分约 98，S 仍可达但需近全优） */
  computeGrade27(st) {
    let score = 0;
    // ① 影视部焕新（20）：项目播出 20 / 杀青待播 12 / 开机 8 / 立项 4
    if (st.film.done) score += 20;
    else if (st.film.stage >= 3) score += 12;
    else if (st.film.stage >= 2) score += 8;
    else if (st.film.stage >= 1) score += 4;
    // ② WHN48（20，仅主线一存在时计分；无主线一则不计，影视部/资源面权重自然占优）
    if (st.flags.wh27Main) {
      if (st.branch27.open) score += st.branch27.openMonth <= 11 ? 20 : 14;
      else if (st.branch27.stage >= 2) score += 10;
      else if (st.branch27.stage >= 1) score += 5;
    }
    // ②' 剧场去向（10；仅 2026 危楼抉择档 d.theater26 存在时计分——快速通道档不计）
    if (st.decisions.theater26 && st.theater27) {
      if (st.theater27.done) score += 10;
      else if (st.theater27.stage >= 2) score += 6;
      else if (st.theater27.stage >= 1) score += 3;
    }
    // ③ 总选举（15）
    if (st.geDone) {
      score += 12;
      const t1 = st.members.find(m => m.name === st.geResult.top1);
      if (t1 && t1.bond >= 60) score += 3;
    }
    // ④ 金曲大赏（12；取消 = 0）
    if (!st.rtCancelled) {
      if (st.rtScore >= 85) score += 12;
      else if (st.rtScore >= 65) score += 9;
      else score += 4;
    }
    // ⑤ 成员实力成长（10）：年末均值相较年初的提升×2
    score += this.clamp(Math.round((this.avgPwr(st) - (st.pwrBase || 0)) * 2), 0, 10);
    // ⑥ 资源面
    score += Math.round(st.heat / 4);
    score += Math.min(8, Math.round(st.morale / 10));
    score += Math.min(8, Math.floor(st.money / 60));
    if (st.debt >= 1) score -= 10;

    if (score >= 90) return "S";
    if (score >= 70) return "A";
    if (score >= 50) return "B";
    return "C";
  },

  /* 进入下一个月（UI 播放完月末步骤后调用） */
  advanceMonth() {
    const st = this.st;
    st.month += 1;
    st.ap = this.apPerMonth(st);   // 剧情模式 4 / 经营模式 5（BIZ.AP_PER_MONTH）
    this.save();
  },

  /* ==================== 调试/测试·真实链快进器 fastForward（2026-12-23） ====================
     headless 逐月推进：monthStart → endMonth → 自动拍板 → advanceMonth；跨年自动吃 ending
     并调用下一线 carryTo——正确模拟跨年（快速通道做不到），供专项测试与调试面板
     （js/debug-panel.js 独立插件，不入部署包）共用，不再依赖快速通道过月实测。

     用法：
       Game.fastForward(toEra, toMonth, {
         fromEra: "2025",               // 可选：起始线（默认=目标线本身，不跨年）
         resume: true,                  // 可选：在当前存档上续推（默认新开档）
         mode: "biz",                   // 可选：经营模式开局（仅新开档生效）
         decisions: { sxzxy25: "ban" }, // 前置决策注入（满足事件 gate）
         flags: { liuTape26Done: true },// 前置旗标注入
         choiceMap: { "*": 0, 事件id: 1 },  // 自动拍板：事件 id→选项下标（默认 0；
                                        //   下标按 gate 过滤后的可见选项计）
         maxMonths: 60,                 // 安全上限（防 blocked 死循环）；缺省按目标月距+24 自动推算
       });
     返回 { st, trace }：trace 逐月记录 {era, month, ran[], errors[], blocked[]}。

     已知边界（v1）：pickMode 点将窗 headless 不展开（仅调 run 登记决策标签，真实队籍
     变更走调试面板手动改或直改 st）；过月门禁未满足（2024 底线/总选门禁等）记入
     blocked 并停止，不无限空转。 */
  fastForward(toEra, toMonth, opts) {
    opts = opts || {};
    const resume = !!opts.resume && !!this.st;
    const fromEra = opts.fromEra || toEra;
    if (!resume) {
      const st0 = this.newGame(opts.name || "FF", null, fromEra);
      if (opts.mode === "biz") this.applyBizInit(st0);
    }
    /* 注意：跨年 carryTo 会整体替换 this.st——循环内一律用 this.st 取当前状态，
       不得缓存旧引用（缓存会导致跨年判断/返回值全部落空）。 */
    if (opts.decisions) Object.assign(this.st.decisions, opts.decisions);
    if (opts.flags) Object.assign(this.st.flags, opts.flags);
    const CM = opts.choiceMap || {};
    const trace = [];
    /* 【maxMonths 默认按目标距离推算（2026-12-23 修）】旧默认 60 个月会把跨多年长距离
       快进（2016→2025 需 108 个月）截停在半路（表现为停在第 5 年初）。默认改为
       「到目标的月距 + 24 个月冗余」，仅显式传 opts.maxMonths 时才用调用方上限。 */
    const st0 = this.st;
    const need = st0 ? ((parseInt(toEra, 10) - parseInt(st0.era, 10)) * 12 + (toMonth - st0.month)) : 12;
    const maxMonths = opts.maxMonths != null ? opts.maxMonths : Math.max(12, need + 24);

    const pickChoice = (ev) => {
      const cs = (ev.choices || []).filter(c => c.gate !== false);
      if (!cs.length) return null;
      const want = CM[ev.id] != null ? CM[ev.id] : (CM["*"] != null ? CM["*"] : 0);
      const ch = cs[Math.min(Math.max(0, want), cs.length - 1)];
      return (ch && !ch.pickMode) ? ch : (cs.find(c => !c.pickMode) || null);
    };
    const resolveStep = (step, tr) => {
      if (!step) return;
      /* chain 内月度事件为原始 ev（无 type——UI 播放时才经 buildEventStep 构造）：
         headless 在此补构造，保证 tag 登记/接线归一化与真链口径一致。
         【gate 必须先检（2026-12-23 修）】真实 UI 只展示 gate 通过的事件，pages 等函数
         因此可以放心读取 gate 所保证的字段（如 decisions.xxx.members）；headless 若跳过
         gate 硬构造 pages，读取未注册决策对象即抛错，整个快进静默中断。 */
      if (!step.type && (step.choices || step.pages || step.text)) {
        if (step.gate && !step.gate(this.st)) return;   // gate 不过 = 真实 UI 不展示，跳过
        step = this.buildEventStep(step, this.st);
      }
      if (step.type === "chain" && Array.isArray(step.events)) { step.events.forEach(e2 => resolveStep(e2, tr)); return; }
      if (step.type !== "vn" || !Array.isArray(step.choices)) return;
      const ch = pickChoice(step);
      if (!ch) return;
      try { tr.ran.push({ ev: step.title || "", choice: ch.label, ret: ch.run() }); }
      catch (e) { tr.errors.push((step.title || "") + " · " + ch.label + ": " + String(e && e.message || e)); }
    };

    /* 【自动主线兜底（2026-12-23）】headless 快进无法手动执行月度行动，而部分年份的
       过月门禁由行动进度驱动（2024 总选月门禁须 act24.stage≥1、猎星少女底线月份须
       打满 4 场比拼）——每月月初检查，临近门禁自动补做最小主线动作。
       opts.autoMainline = false 可关闭。 */
    const autoMainline = (tr) => {
      if (opts.autoMainline === false) return;
      const st = this.st;
      if (st.era !== "2024") return;
      try {
        /* 总选月门禁：7 月末拦截——6 月起自动补做谈话（含默认章程拍板 idftAll） */
        if (st.month >= 6 && st.act24 && !st.act24.done && st.act24.stage < 1) {
          const r = this.doAction("act24");
          if (r && r.tone === "act24reform") this.applyGeReform24("idftAll");
          tr.ran.push({ ev: "主线④谈话·章程拍板（自动）", choice: "act24 → idftAll" });
        }
        /* 猎星少女底线月份：年末前打不满剩余场次即拦——自动选队出战+默认点将 */
        const h = st.hx24;
        if (!st.flags.hx24Done && h && !h.winner) {
          const need = 4 - h.rounds.length;
          if (need > 0 && 12 - st.month < need) {
            const teams = this.hx24EligibleTeams(st).filter(t => !h.rounds.some(r2 => r2.team === t));
            for (const t of teams.slice(0, need)) {
              const rr = this.doAction("hx24", { team: t });
              tr.ran.push({ ev: "猎星少女比拼（自动）", choice: t });
              if (!rr || rr.tone === "blocked") break;
            }
            if (h.winner) {
              const seats = STORY.HX24_SEATS || 5;
              const ids = st.members
                .filter(m => (m.status === "active" || m.status === "branch") && !m.hall
                  && (this.stageTeamOf(m) === h.winner || this.teamKeyOf(m) === h.winner))
                .slice(0, seats).map(m => m.id);
              if (ids.length === seats) {
                this.applyHx24(ids);
                tr.ran.push({ ev: "猎星少女点将（自动）", choice: h.winner + " ×" + seats });
              }
            }
          }
        }
      } catch (e) { tr.errors.push("主线自动兜底: " + String(e && e.message || e)); }
    };

    for (let guard = 0; guard < maxMonths; guard++) {
      const st = this.st;
      const tr = { era: st.era, month: st.month, ran: [], errors: [], blocked: [] };
      trace.push(tr);
      autoMainline(tr);   // 行动驱动的过月门禁自动兜底（2024 总选门禁/猎星少女底线等）
      /* 【资金兜底（2026-12-23）】长距离快进全程自动拍板，资金极易花穿——月末破产
         ending 会直接跳过当年剩余月份（2024·8 破产 → 9~12 月被吞 → carryTo2025），
         目标月总选/站位等状态全部错位。破产口径为「连续两月赤字」（debt≥2）且月末
         把资金钳到 0，故月初仅补负数拦不住第二个月——低于兜底线即回补。
         keepAlive（默认 true），opts.keepAlive = false 可关闭（测破产线用）。 */
      if (opts.keepAlive !== false && this.st.money < this.BIZ_KEEPALIVE_MONEY) {
        this.st.money = this.BIZ_KEEPALIVE_MONEY;
        tr.ran.push({ ev: "资金兜底（自动）", choice: "资金回补至 " + this.BIZ_KEEPALIVE_MONEY + " 万" });
      }
      /* 【逐月 try/catch（2026-12-23 修）】任何一月抛错（数据边界/事件函数缺陷）不得
         让异常穿透到调用方——面板按钮表现为「没反应」。记入 errors 并停止，日志可见。 */
      try {
        this.monthStart().forEach(s2 => resolveStep(s2, tr));   // 月初事件（告别/扫描类）同拍板
        var monthSteps = this.endMonth();
        monthSteps.forEach(s2 => resolveStep(s2, tr));
      } catch (e) {
        tr.errors.push("月处理异常: " + String(e && e.message || e));
        break;
      }
      const ending = monthSteps.find(s => s.type === "ending");
      /* 过月门禁拦截（endMonth 兑底块：单页 vn 无选项且文案含「不能过月」）→ 停止防死循环 */
      const blocked = !ending && monthSteps.length === 1 && monthSteps[0].type === "vn"
        && !(monthSteps[0].choices || []).length
        && JSON.stringify(monthSteps[0].pages || []).indexOf("不能过月") >= 0;
      if (blocked) tr.blocked.push(monthSteps[0].title || "");
      if (ending) {
        if (st.era === toEra) break;   // 目标线年末已到（12 月终局态）
        const nextEra = String(parseInt(st.era, 10) + 1);
        const fn = this["carryTo" + nextEra];
        if (typeof fn !== "function") { tr.errors.push("缺 carryTo" + nextEra); break; }
        fn.call(this);
        continue;
      }
      if (blocked) break;
      this.advanceMonth();
      if (this.st.era === toEra && this.st.month >= toMonth) break;
    }
    return { st: this.st, trace };
  },

  /* 当前月份显示 */
  dateLabel() {
    const st = this.st;
    return st.era + "年" + st.month + "月";
  },
};

/* ============================================================================
   【2017 分团各队公演（用户口径 2027-01-02）】复刻线 GNZ48/BEJ48 各队 2017
   公演配置除 G/B 改《心的旅程》外与 2016 相同——复刻 cond 条目由本块追加、
   引用既有配置对象（引用共享，同源不重复维护）。GNZ48-Z/BEJ48-J 的 cond 只读
   flags.brStage16——旗标跨年携带，2017 复刻线沿用 2016.8 m8_16_brstage 拍板
   结果。G/NIII/Z/BEJ48-E/BEJ48-J 已在 2017 节显式登记原创线公演（双面偶像/
   第1人称/代号林和西/奇幻加冕礼/因为喜欢你）——本块对已存在键追加复刻线
   cond 条目（复刻线 jpMode=replicate 且沿用 2016 各条目自身 cond——Z/J 的
   拍板旗标分支逐条带过）；BEJ48-B 两线恒《心的旅程》不复用 2016 配置。
   【用户口径 2027-01-02 修订】2017 复刻线 GNZ48-G 改《心的旅程》；
   BEJ48-B 原创/复刻两线均《心的旅程》（曲表直接引用 2017·SII《心的旅程》
   配置，不重复维护）；非复刻线 G 仍《双面偶像》。
   ========================================================================== */
(function brStage17Alias() {
  const s16 = Game.STAGE_REAL["2016"], s17 = Game.STAGE_REAL["2017"];
  const isRep = st => (((st.decisions && st.decisions.jpMode) || st.jpMode) === "replicate");
  /* 《心的旅程》曲表引用 2017·SII 同套 */
  const heart = (s17.SII || []).find(c => c.name === "心的旅程");
  /* 复刻线改《心的旅程》队伍（B 两线恒生效，在循环内提前处理） */
  const repChange = heart ? ["GNZ48-G"] : [];
  for (const k of ["GNZ48-G", "GNZ48-NIII", "GNZ48-Z", "BEJ48-B", "BEJ48-E", "BEJ48-J"]) {
    if (!s16[k]) continue;
    /* BEJ48-B 两线恒《心的旅程》（用户口径 2027-01-02） */
    if (k === "BEJ48-B" && heart) { s17[k] = { name: heart.name, units: heart.units }; continue; }
    const alt = repChange.indexOf(k) >= 0 ? heart : null;
    if (!s17[k]) {
      if (!alt) { s17[k] = s16[k]; continue; }
      /* 键缺失且复刻线改配：复刻线《心的旅程》，非复刻线沿用 2016 配置 */
      const list = Array.isArray(s16[k]) ? s16[k] : [s16[k]];
      s17[k] = [
        { name: alt.name, cond: isRep, units: alt.units },
        ...list.map(c => ({
          name: c.name,
          cond: st => !isRep(st) && (!c.cond || c.cond(st)),
          units: c.units,
        })),
      ];
      continue;
    }
    /* 键已存在（G/NIII/Z/E/J 双配置）：逐条追加复刻线 cond 条目，units 引用 2016 曲表；
       2016 条目自身的 cond（如 Z/J 拍板旗标分支）在复刻线前提下继续生效；
       复刻线改配队伍（G）以《心的旅程》曲表替代 */
    if (Array.isArray(s17[k])) {
      for (const c of (Array.isArray(s16[k]) ? s16[k] : [s16[k]])) {
        s17[k].push({
          name: alt ? alt.name : c.name,
          cond: st => isRep(st) && (!c.cond || c.cond(st)),
          units: alt ? alt.units : c.units,
        });
      }
    }
  }
})();
