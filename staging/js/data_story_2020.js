/* ============================================================================
   data_story_2020.js — 剧情数据（2020「共渡」线，疫情年）
   ----------------------------------------------------------------------------
   【同人声明】本文件全部剧情为粉丝同人虚构创作，与现实无关；真实成员/管理层
   的言行均为艺术演绎，随机事件中涉及成员的一律用「某成员」指代。

   【进入方式】本线由 2019 线结局界面的「进入下一年」入口进入（Game.carryTo2020
   继承 2019 年末的全部成员卡与经营状态，含 SHY48/CKG48/TEB48 在册状态与实力系统）。

   本文件挂载的 STORY 键（engine/ui 按 era==="2020" 消费）：
     STORY.prologue20        序章「共渡」（疫情全国化年度决策会议 +
                             pathChoices：孟波保旗号 / 兼任总监自留旗号）
     STORY.scenes20          行动场景 { covidPlan / rework / cloudPlan / cloudTest
                             / cloudLive / reorgDone20 / tebFarewell / tebNoTeb }
     STORY.monthly20         月度脚本事件
     STORY.endings20         结局文本 { S/A/B/C/bankrupt }

   【五条主线】
     ① 安置 CKG48/SHY48 成员（去年保住分团时；tag branch19Keep=keep）：
        疫情之下没了投资方的分团必须解散——只能上调本部（SII/NII/HII/X，
        每队 13~20 人同组阁规则）；若序章保留了旗号（孟波出资 / 兼任总监自费），
        对应分团可留任 16 人（无队伍编制，统一挂分团名，用户口径）；其余移入 IDFT。
        pickMode="reorg20" → UI.showReorg20Picker（SHY48/CKG48 分团分窗，逐窗提示旗号保否）→ Game.applyReorg20。
     ② 防疫工作与偶像返工安排（通用）：行动「covid20」两段——防疫部署 → 返工安排。
     ③ 策划云公演（通用）：行动「cloud20」三段——策划案 → 技术测试 → 首场试播；
        完成后 4 月起「剧场公演」行动替换为「云公演」（线上直播，收益减半口径）。
     ④ 与日方和平分手（仅日本模式/复刻线）：行动「teb20」——以财政压力为由
        将 TEB48 还给日方并洽谈分手事宜；TEB48 已建成则需先安置其成员
        （可上调本部，同组阁限制；未安置者离团备注「返回日本」）；
        TEB48 未成立则为婉拒接手的叙事事件。
     ⑤ 一期生合约到期（通用）：王婧提醒——全部一期生合约年内到期（赵嘉敏学业线除外）；
        总监逐人拍板：说服续约 / 合约期满毕业 / 转为工作人员（概率结算，用户口径改版）：
        续约基础 50%（小分队在册 85%；历届总选前三 65%，低于小分队加成）；
        转岗基础 50%（羁绊≥70 时 75%）；未成功者自动按毕业路线处理。
        落地分类：毕业（含未谈拢转毕业）→「荣誉毕业生」（m.honorGrad，status=left）；
        续约成功/转岗成功 →「丝芭传媒」（m.siba：续约者 status=left、转岗者 status=staff）
        ——均不再视为在籍。pickMode="gen1" → UI.showGen1Picker → Game.applyGen1。

   【散点离团】DATA.leaving2020（v0.13.9 起挂载）：1 月马凡（八期生 · 预备生）、
     张羽涵（SHY48 二期生）；2 月孟玥（CKG48 一期生，与本部 NII 一期生孟玥重名未建卡，
     无卡自动跳过）；3 月陈亿杉/曾洁/杜亚轩（BEJ48 七期生·疫情裁撤）；4 月何晓玉（毕业）、
     戚予珠/陈俊羽（SHY48）/王诗蒙（SHY48）疫情裁撤；5 月周睿林/熊沁娴离团、易嘉爱毕业；
     6 月鲁静萍/王贝妮（十三期生，按用户口径补挂 2019-11-29 · 走 2019 招新拍板建卡，
     未招录则自动跳过）疫情裁撤；8 月宋雨珊/汪佳翎/冯晓菲/
     江真仪毕业、王欣颜甜甜疫情裁撤；10 月陈盼离团、张嘉予疫情裁撤；12 月刘晨雪离团、
     李钊毕业；无卡时引擎自动跳过。
   【疫情裁撤补偿（动态分配）】裁撤成员由引擎按卡况判定：本部或玩家兼任分团成员 →
     主线行动「layoff20」拍板支付与否（UI layoff20Pick）；未兼任分团成员默认自动支付 15 万/人。

   【经济特则（settle）】1~3 月：收益停止、支出减半（剧场停摆，行政半速运转）；
   4 月起：支出恢复正常、收益减半（上座率受限，云公演补位）。

   决策标签（st.decisions）：mengbo20（孟波出资保住的旗号：CKG48/SHY48/null）/
     self20Flag（兼任总监自费保留的旗号：keep/null）/ deng19Media（邓森林转任新媒体部总监，
     仅 keep 线且 SHY48 彻底解散（keptBranchFlags20 不含 SHY48）且原任 SHY48 总监时登记，
     同 2019 giveup+保旗线第四轮口径，供 STORY.dengRole17 回看席位）/
     fengLove20（冯薪朵恋爱风波处置：
     standard=依例执行·暂休 / talk=当面恳谈，成败在事件内当场结算）/
     unitFill20（3月小分队补员：fill=逐队补足空缺至编制上限 / skip=维持现状）。
   旗标（st.flags）：reorg20Done / covid20Done / cloud20Done / teb20Done / gen1Done /
     fengStay20（冯薪朵恳谈成功·道歉留队，供后续剧情回收）/ fengLawsuit20（保留后续诉讼可能性）/
     unitFill20Done（3月小分队补员已收官）；layoff20Names（裁撤待落地名单，
     月首离团表登记后即动态分配清空）/ layoff20Choice（动态分配后待拍板的裁撤名单，
     行动 layoff20 拍板后清空）。
     unit20Formed（8月事件：2019 双选秀限定团成团——鹅厂/爱奇艺各一人出道划入暂休；
     未成团派遣成员 geBoost+8，8月线上总选兑现）。
     aw9Formed（9月事件：电商女团浪彩少女AW9 官宣——史实成员九人自动挂载，
     不在籍跳过（按用户口径挂载 2020-09）；总监钦点预备役九人）。
     bej20Done（9月事件：BEJ48 解散队伍编号——上调本部每队≤3，其余留任挂分团名）。
     ge20BranchTop1 / ge20Idft（2020 总选新机制登记：各分团 TOP1（每个分团第一名都算）可兼任本部、
     入榜 IDFT 可升格移籍；由 9 月事件安排）/ ge20Branch1Done / ge20IdftDone /
     gnzReorg20Done（10月事件：GNZ48 首次分团内大重组——分班公演收官、恢复队伍公演，
     Team G / Team NIII / Team Z 重新编成，人数限制同本部队伍（每队 13~20 人），
     未编入队伍者挂 GNZ48 预备生；仅玩家兼任 GNZ48 总监（2016「下一站」选 GNZ48）时触发）。
     【7月】一期生毕业公演（用户口径，替换原八周年事件）；【总选】2020 除赵嘉敏外
     一期生不参选、IDFT 入池；【主线⑤】一期生合约 9 月起开放（用户口径）。
   决策标签（st.decisions）补充：unitsAW9（AW9 正式成员名）/ unitsAW9R（预备役名）/
     bej20Up（上调名单）/ bej20Stay（留任名单）/ gnzReorg20（GNZ48 重组三队+预备生名单）/
     layoff20（疫情裁撤补偿拍板记录：[{ names, pay }]，按批追加）/
     duanLost20（6月段艺璇失联处置：member=斥责段艺璇 / staff=斥责工作人员；仅她非本部时触发）/
     chenjy20（10月陈佳莹兼职出演处置：release=安排解约 / keep=维持现状；仅她在籍时触发）/
     ranye20（11月《燃野少年的天空》选角：cast2=争取到 2 个配角名额（名单 { count, names }）/
     cast1=龙套历练点 1 人 / no=婉拒；旗标 flags.ranye20Done 防重触发）。
   【黄婷婷承诺线（v0.13.11 挂载）】承接 2019-12「htt19=promise」（给黄婷婷的承诺）：
     年间须走访她≥1次（flags.httVisit20）、特训她≥3次（flags.httCoach20），
     走访/特训行动指向她时自动计数；齐备后主线行动「htt20」兑现承诺（需资金≥40万），
     落地旗标 flags.httPromise20Done（人气+8 羁绊+12 热度+4 士气+5）。
   旗标（st.flags）补充：httVisit20 / httCoach20（年间计数，carryTo2020 重置）/
     httPromise20Done（承诺已兑现）。
   ========================================================================== */

"use strict";

/* ========================================================================
   一、序章：共渡（2020 年初年度决策会议）
   ======================================================================== */
STORY.prologue20 = {
  sceneLabel: "2020年1月 · 上海 · 年度决策会议（线上接入各分团）",
  pages: st => {
    const rep = Game.isReplicate(st);
    return [
      { nar: true, t: "2020年1月，上海。\n\n年关未过，一场疫情从一座城蔓延到了整个国家。剧场的大门贴上了封条，排练室的灯第一次连着几个星期没有亮过。\n\n今年的年度决策会议，有一半的座位是空的——各个分团的与会者，都接入了视频会议。" },
      { s: "叶盛", cls: "speaker-yesheng", t: "（戴着口罩进门，把一沓文件放在桌上）总监，今年的第一份文件不是计划书，是应急预案。王总在线上等了很久了——她有政策层面的坏消息，也有一条活路。" },
      { nar: true, t: "视频接通。王婧的声音隔着电流传来，比往年任何时候都直接。" },
      { s: "王婧", cls: "speaker-wangjing", t: "总监，长话短说。疫情全国化，政策红线很明确：一切聚众活动停止。对我们来说——剧场公演停办、团建停办、一切大规模人员聚集的活动，全部不能进行。一至三月，剧场收入归零，公司只能半速运转，支出压到一半。" },
      { s: "王婧", cls: "speaker-wangjing", t: "但孩子们总要回来工作。偶像返工的时候，隔离和防疫工作必须做在前面——测温、分批排练、线上内容，一样都不能省。这一块，由你亲自抓。" + (rep ? "另外，子杰有话要说。" : "今年的盘子怎么撑过去，就看你的了。") },
      ...(rep ? [
        { s: "子杰", cls: "speaker-wangzj", t: "（视频里，他的背景是空荡的办公室）总监，疫情之外，还有一笔账必须现在算：这几年我们跟着日方的模式走，复刻、跟打、体系都是别人的。现在剧场停了、现金流断了——继续跟随日本的模式，对发展已经没有好处。我想让你去和日方谈：和平分手。你可以以财政压力为由，把 TEB48 还给日方，并以此为契机，把分手的事情谈妥。" },
        { s: "子杰", cls: "speaker-wangzj", t: "这条路不好走，但疫情把遮羞布掀开了——我们现在就知道，再拖下去只会更难看。是否出手、怎么谈，你来定。" },
      ] : []),
    ];
  },

  styles: [
    { id: "steady20", label: "「先保住每一个人，再谈舞台。」", hint: "守成派：资金+60万，士气+3", apply: st => { st.money += 60; st.morale = Math.min(100, st.morale + 3); } },
    { id: "polish20", label: "「舞台停了，实力不能停。」", hint: "淬炼派：全团实力+2，训练度+6", apply: st => { Game.gainAllPwr(st, 2); st.train = Math.min(100, st.train + 6); } },
    { id: "hype20", label: "「线下停了，就把线上烧起来。」", hint: "造势派：热度+8，叶盛负担-10", apply: st => { st.heat = Math.min(100, st.heat + 8); st.burden = Math.max(0, st.burden - 10); } },
  ],

  pathChoices: [
    /* —— 第一轮：孟波的提议（仅去年保住分团时；旗号归属随兼任情况调整） —— */
    {
      gate: st => st.decisions.branch19Keep === "keep"
        && st.members.some(m => m.status === "branch" && (m.branchTeam === "SHY48" || m.branchTeam === "CKG48")),
      title: "孟波的提议 · 分团的旗号",
      pages: st => {
        const ask = st.decisions.branchPost === "CKG48" ? "SHY48" : "CKG48";   // 孟波保自己坐镇的另一块（兼任 CKG48 时他只能问 SHY48）
        return [
          { nar: true, t: "年度决策会议开到一半，视频接入列表里跳出一个新头像——" + ask + "总经理孟波。他的背景是空了一半的排练室，口罩掛在耳边，神色比镜头更模糊。" },
          { s: "王婧", cls: "speaker-wangjing", t: "（低声）总监，孟波的会议我也旁听了一半——" + ask + "的资方已经正式退出，账面上撑不过这个春天。他个人想出一笔钱保旗号，但那笔钱和他的岗位，都要您点头。" },
          { s: "孟波", cls: "", t: "（视频那头，他先站了起来，隔着屏幕鞠了一躬）总监，打扰了。疫下封城，剧场归零，资方说了，二月就撒——牌子我养不起，队伍也养不起。但我个人想出钱保住旗号：十六个孩子留任挂分团名，其余的，全交给集团安置。这笔钱，我出；这个人情，我认。您，批不批？" },
        ];
      },
      choices: [
        { gate: st => st.decisions.branchPost === "CKG48",
          label: "「接受。让 SHY48 的旗号继续飘着。」",
          hint: "孟波个人出资，保住 SHY48 的旗号——队伍解散，仅留任16人；其余成员由你安置",
          tag: "mengbo20", value: "SHY48",
          apply: st => {
            st.decisions.mengbo20 = "SHY48";
            return "孟波在视频那头把合同扫描件发了过来：「投资方是没了，但 SHY48 这块牌子是我看着立起来的。队伍我养不起——旗号，我出钱保。十六个孩子，留给我；其余的，拜托总监了。」\n\n（决策已登记：mengbo20=SHY48。SHY48 解散队伍、保留旗号留任16人；其余成员由总监安置。）";
          } },
        { gate: st => st.decisions.branchPost !== "CKG48",
          label: "「接受。让 CKG48 的旗号继续飘着。」",
          hint: "孟波个人出资，保住 CKG48 的旗号——队伍解散，仅留任16人；其余成员由你安置",
          tag: "mengbo20", value: "CKG48",
          apply: st => {
            st.decisions.mengbo20 = "CKG48";
            return "孟波在视频那头把合同扫描件发了过来：「投资方是没了，但 CKG48 这块牌子是我看着立起来的。队伍我养不起——旗号，我出钱保。十六个孩子，留给我；其余的，拜托总监了。」\n\n（决策已登记：mengbo20=CKG48。CKG48 解散队伍、保留旗号留任16人；其余成员由总监安置。）";
          } },
        { label: "「对不起。今年，一块牌子都养不起。」", hint: "SHY48/CKG48 全部解散：成员由你安置（上调本部或移入 IDFT）",
          tag: "mengbo20", value: "null",
          apply: st => {
            st.decisions.mengbo20 = null;
            return "孟波沉默了很久，最后说：「我明白。那……孩子们就拜托你了。」\n\n视频挂断后，叶盛把两份停运通知草稿放到你桌上——沈阳、重庆，两座城市的剧场灯光，会在今年春天彻底熄灭。\n\n（决策已登记：mengbo20=null。SHY48/CKG48 全部解散，成员由总监安置。）";
          } },
      ],
    },
    /* —— 第二轮：兼任总监的自留旗号（仅兼任 SHY48 且孟波保的是 CKG48 时） —— */
    {
      gate: st => st.decisions.branchPost === "SHY48" && st.decisions.mengbo20 === "CKG48",
      title: "你的答案 · SHY48 的旗号",
      pages: st => [
        { nar: true, t: "孟波保下了重庆的那块牌子，视频那头的灯灭了。会议室安静了几秒——所有人的视线都转向了你：兼任 SHY48 总监的你，沈阳那边，怎么答？" },
        { s: "叶盛", cls: "speaker-yesheng", t: "（低声）总监，您要是也想保 SHY48 的旗号，只能自己掏钱——账上现在的四分之一，大概就是那个数。这笔钱没有回报口径，董事会那关，我替您去磕。" },
      ],
      choices: [
        { label: "「同步保留。SHY48 的旗号，我自己出钱保。」", hint: "消耗当前资金的 1/4：SHY48 解散队伍、保留旗号留任16人；其余成员由你安置",
          tag: "self20Flag", value: "keep",
          apply: st => {
            const cost = Math.round(st.money / 4);
            st.money = Math.max(0, st.money - cost);
            st.decisions.self20Flag = "keep";
            return "你把资金的四分之一——" + cost + " 万——划进了旗号维稳专户。孟波在视频那头笑了一声：「学我？行，那你也是半个沈阳人。」\n\n（决策已登记：self20Flag=keep。资金-" + cost + "万（当前资金的1/4）；SHY48 解散队伍、保留旗号留任16人；其余成员由总监安置。）";
          } },
        { label: "「SHY48 就到这里吧。」", hint: "SHY48 彻底解散：成员由你安置（上调本部或移入 IDFT）",
          tag: "self20Flag", value: "null",
          apply: st => {
            st.decisions.self20Flag = null;
            return "你在停运通知上签了字。沈阳的孩子们还不知道——但很快，安置名单会摆上你的桌面。\n\n（决策已登记：self20Flag=null。SHY48 彻底解散，成员由总监安置。）";
          } },
      ],
    },
    /* —— 第三轮：人事令·新媒体的椅子（仅 keep 线且 SHY48 彻底解散时；
       邓森林时任 SHY48 总监即 dengRole17="shy" 时触发——此时孟波至多保 CKG48 的旗号，
       SHY48 随停运彻底撤销总监席位，宣布邓森林转任新媒体部总监（阿吉的上司）。
       branchPost=SHY48/CKG48 时邓森林 2017 年起已在媒体位，本整轮跳过；
       branchPost=SHY48 自留旗号（self20Flag）线亦无需本节点。同 2019 giveup+保旗线
       第四轮口径，共用 tag deng19Media。 —— */
    {
      gate: st => st.decisions.branch19Keep === "keep"
        && st.decisions.mengbo20 !== undefined
        && Game.keptBranchFlags20(st).indexOf("SHY48") < 0
        && typeof STORY.dengRole17 === "function" && STORY.dengRole17(st) === "shy",
      title: "人事令 · 新媒体的椅子",
      pages: st => {
        const ckgKept = st.decisions.mengbo20 === "CKG48";
        return [
          { nar: true, t: ckgKept
            ? "孟波保下了重庆的那块牌子，视频那头的灯灭了。可沈阳没有第二个孟波——SHY48 的剧场今年春天彻底停摆，SHY48 总监的席位，随着剧场的封条一起走到了尽头。"
            : "两块牌子都没能保住。视频会议的接入列表一个个暗下去——沈阳的剧场今年春天彻底停摆，SHY48 总监的席位，随着剧场的封条一起走到了尽头。" },
          { s: "叶盛", cls: "speaker-yesheng", t: "（把人事令放到你面前）总监，邓森林当年是带着新媒体的班子被点出去的——沈阳收官，董事会想把他调回来，接新媒体部总监的位子。今年线上是唯一的战场，阿吉那一摊子事，正好也该有个正牌上司盯着。您签个字。" },
        ];
      },
      choices: [
        /* 单选项：人事令由董事会拟定，总监签字生效——选项承载 tag deng19Media */
        { label: "「签。让懂舞台的人，去点线上的灯。」",
          hint: "邓森林转任新媒体部总监（阿吉的正牌上司）；SHY48 总监席位随停运撤销",
          tag: "deng19Media", value: "media",
          apply: st => {
            st.decisions.deng19Media = true;
            return "人事令当天走完了流程：SHY48 总监席位随剧场停运一并撤销，邓森林调任集团新媒体部总监——当年是他点将阿吉顶上新媒体的日常，如今他自己坐回了那间办公室，成了阿吉的正牌上司。\n\n今年线上的灯比哪一年都要紧。他在交接邮件里只写了一句话：「灯灭的地方，人不能散——沈阳的账我记着，线上的灯，我来点。」\n\n（决策已登记：deng19Media=true。邓森林转任新媒体部总监，SHY48 总监席位随停运撤销。）";
          } },
      ],
    },
  ],

  closing: st => {
    const rep = Game.isReplicate(st);
    const kept = st.decisions.mengbo20 || st.decisions.self20Flag === "keep";
    return [
      { s: "叶盛", cls: "speaker-yesheng", t: "好——今年的线，我给你数一数（数完这一年的账，他自己的声音都轻了）：" },
      { s: "叶盛", cls: "speaker-yesheng", t: "①" + (st.decisions.branch19Keep === "keep" ? "分团安置：没了投资方的" + "SHY48/CKG48" + "必须解散——成员只能上调本部（每队13~20人）" + (kept ? "，保留旗号的分团可留任16人，其余进 IDFT；" : "，或移入 IDFT 训练生池；") : "分团安置：去年已经散了，今年不会有这一条；") + "②防疫与返工：隔离、测温、分批排练——防疫工作和偶像返工安排，年内必须成体系；③云公演：剧场停了，舞台搬到线上——策划云公演，四月起替代剧场公演。" },
      ...(rep ? [{ s: "叶盛", cls: "speaker-yesheng", t: "④和日方的分手谈判：以财政压力为由把 TEB48 还给日方，并以此为契机谈妥和平分手" + (st.flags.teb19Open ? "——台北的孩子们，也要有个安置的说法。" : "。") + "⑤一期生合约：王总提醒过，今年全部一期生的合约都会到期——作为元老，每个人的去留都由你决定。" }] :
        [{ s: "叶盛", cls: "speaker-yesheng", t: "④一期生合约：王总提醒过，今年全部一期生的合约都会到期——作为元老，每个人的去留都由你决定。今年没有总选，没有大赏——把人守住，把账算平，就是胜利。" }]),
      { nar: true, t: "散会（下线）之后，你在空荡的剧场里站了一会儿。舞台的灯没亮，但角落里，直播支架的箱子已经堆了十几个。\n\n「灯可以暂时不亮，」你在工作日志的第一页写下，「人不能散。」" },
    ];
  },
};

/* ========================================================================
   二、行动场景（scenes20）
   ======================================================================== */
STORY.scenes20 = {
  covidPlan: {
    label: "防疫 · 部署",
    pages: st => [
      { nar: true, t: "会议室被改成了防疫指挥部。口罩、消毒水、测温枪——采购清单拉了三页纸。你把《疫情期运营管理办法》一条一条过：进楼测温、每日消杀、分批排练、剧场空场。" },
      { s: "王婧", cls: "speaker-wangjing", t: "（视频里）物资的账公司出。但总监，制度写在纸上不算数——要让孩子们真的回来上班，还得有整套的返工安排。（资金-20万）" },
      { nar: true, t: "（防疫部署完成。下一步：返工安排。）" },
    ],
  },
  rework: {
    label: "防疫 · 返工安排",
    pages: st => [
      { nar: true, t: "返工分三批：第一批，行政与后勤，居家办公与轮值到岗结合；第二批，预备生与年轻队员，分时段分排练室错峰训练；第三批，正式队伍——以录制线上内容为主，线下聚集一律审批制。" },
      { s: "叶盛", cls: "speaker-yesheng", t: "（看着排班表）第一天返工，全团测了三次温。孩子们隔着口罩互相招手——那场面说不上热闹，但很安心。总监，这套规矩立住了。（士气+3 热度+2 负担-10）" },
      { nar: true, t: "（★防疫工作与偶像返工安排完成——各队伍按新制度运转。）" },
    ],
  },
  cloudPlan: {
    label: "云公演 · 策划案",
    pages: st => [
      { nar: true, t: "深夜的运营部，白板上写着三个大字：「云公演」。机位怎么架、打投怎么搬到线上、应援棒的颜色怎么在直播间里还原——每一个都考人。" },
      { s: "马跃", cls: "", t: "（抱着一台补光灯进来）总监，舞台总监干的最疯的一件事：把星梦剧院的灯架拆了，装进一间一百平的直播间。制度是我立的——预备生不是库存，是期货。云公演，就是期货的线上交易所。" },
      { nar: true, t: "（策划案定稿。下一步：技术测试。）" },
    ],
  },
  cloudTest: {
    label: "云公演 · 技术测试",
    pages: st => [
      { nar: true, t: "第一次全流程彩排：推流断了三次，延迟最高的时候，队形已经走完下一个八拍。技术组把码率、机位、声卡全部重调了一遍——凌晨四点，直播间的画面终于稳住了。（资金-20万）" },
      { s: "叶盛", cls: "speaker-yesheng", t: "（打着哈欠）稳了。总监，明晚试播——我看弹幕都等不及了。" },
      { nar: true, t: "（技术测试完成。下一步：首场试播。）" },
    ],
  },
  cloudLive: {
    label: "云公演 · 首场试播",
    pages: st => [
      { nar: true, t: "首场云公演开演。没有掌声的剧场里，孩子们对着空荡荡的镜头完成了整场公演——而屏幕的另一头，几十万人同时在线，弹幕像雪一样落下来。" },
      { s: "王婧", cls: "speaker-wangjing", t: "（看完直播，给董事会群发了一行字）各位，剧场可以关门——但这支队伍的舞台，关不上。（热度+6 士气+4）" },
      { nar: true, t: "（★云公演体系落地——四月起，「剧场公演」行动替换为「云公演」，线上开演。）" },
    ],
  },
  reorgDone20: {
    label: "安置 · 名单公布",
    pages: st => [
      { nar: true, t: "安置名单在内部系统公示。上调本部的孩子们拖着行李箱走进星梦剧院——这一次没有组阁大会，只有一张贴在公告栏上的名单，和每个储物柜上崭新的名牌。" },
      { nar: true, t: "（安置工作完成。离开分团的孩子们，都有了新的位置。）" },
    ],
  },
  tebFarewell: {
    label: "分手 · 东京会谈",
    pages: st => [
      { nar: true, t: "东京。会谈桌两边隔着透明的挡板。你把财政报表推过去——数字不会说谎：剧场停摆、收入归零，这条河自己都在漏水。" },
      { s: "叶盛", cls: "speaker-yesheng", t: "（会后，在酒店走廊）谈下来了。和平分手——TEB48 交还日方，复刻体系的相关授权一并了结。没有撕破脸，没有违约金。总监，从今天起，这条河要唱自己的歌了。（叶盛负担+5）" },
      { nar: true, t: "（★与日方和平分手达成——两岸的合作时代落幕。）" },
    ],
  },
  tebNoTeb: {
    label: "分手 · 东京会谈",
    pages: st => [
      { nar: true, t: "东京。你以财政压力为由，正式婉拒了日方此前抛出的 TEB48 接手提案，并借此把话摊开：疫情之下，继续跟随日本的模式已经没有好处——和平分手，各走各路。" },
      { s: "叶盛", cls: "speaker-yesheng", t: "（回程航班上）对方留了余地：「门为你们留着。」但您把该说的都说了——从今年起，这条河的每一步，都按自己的规矩走。（叶盛负担+5）" },
      { nar: true, t: "（★与日方和平分手达成——两岸的合作时代落幕。）" },
    ],
  },
  /* 【2020·黄婷婷承诺线】htt19=promise 专属：走访她≥1次、特训她≥3次后兑现（同葛佳慧专辑事件口径） */
  httPromise20: {
    label: "承诺 · 兑现",
    pages: st => [
      { nar: true, t: "会议室里摆着两份东西：一份是过去半年你对她的走访记录与特训签到表，一份是运营部连夜赶出来的《排班与外务透明化方案》。你把两份纸一起推到她面前。" },
      { s: "黄婷婷", cls: "speaker-htt", t: "（翻着那本签到表，忽然笑了）您还真的记着。特训三次，走访一次——总监，这账您比我记得还细。" },
      { s: "黄婷婷", cls: "speaker-htt", t: "（把方案看了很久）排班、外务、资源——全都写得明明白白。行。这页账，我认了。到明年八月之前，我看着您把每一页都写满。（黄婷婷 人气+8 羁绊+12；热度+4 士气+5）" },
      { nar: true, t: "（★给黄婷婷的承诺兑现——2019 年末的待遇之约，年内对清。）" },
    ],
  },
};

STORY.XSJ20_PENALTY = 100;   // 2020-02 熊素君二犯·追缴违约金（万，同 zhx16 追缴口径；Agent 拟定可调）

/* ========================================================================
   三、月度脚本事件（monthly20）
   ======================================================================== */
STORY.monthly20 = {
  /* ---------- 1月：王婧宣布防疫政策 + 冯薪朵恋爱风波（仅 2019 请缨兼任线触发） ---------- */
  1: [
    {
      id: "m1_20_policy",
      title: "1月 · 停摆通知",
      pages: st => [
        { nar: true, t: "红头文件贴上了每一层楼的公告栏：《关于疫情期间暂停一切聚众活动的通知》。剧场公演、团建、握手会、线下活动——全部暂停，恢复时间另行通知。" },
        { s: "王婧", cls: "speaker-wangjing", t: "（把文件的复印件拍在桌上）总监，再强调一遍：一至三月，收入为零，支出压到一半——公司半速运转。四月能不能缓过来，看疫情，也看我们自己的本事。" },
        { s: "叶盛", cls: "speaker-yesheng", t: "（低声）孩子们倒是很平静——她们在群里约着视频练舞。您把防疫和返工抓好，把线上的路蹚出来，这一年就塌不了。" },
      ],
    },
    {
      /* 【2020 通用·冯薪朵恋爱风波】仅当 2019 请缨事件中允许其兼任 BEJ48（fengXinDuo19=bej）
         且她本人在册在籍时触发；史实锚点 2020-01 恋爱风波。
         tag fengLove20：standard（依例执行——划入暂休、停止活动，保留后续诉讼可能性）/
                         talk（当面恳谈——概率事件：初始 50%，羁绊≥70 时提升至 75%；
                         成功→公开道歉留队（人气、羁绊大幅降低，解除 BEJ48 兼任）；
                         失败→同依例执行）。 */
      id: "m1_20_feng_love",
      title: "1月 · 冯薪朵的转机",
      violation: "恋爱风波",   // 【违规事件类型 tag】同队队员失格值连带（violationDqHit）
      gate: st => !st.decisions.fengLove20 && st.decisions.fengXinDuo19 === "bej"
        && st.members.some(x => x.name === "冯薪朵" && x.status === "active"),
      pages: st => {
        const m20 = st.members.find(x => x.name === "冯薪朵");
        return [
        { nar: true, t: "一月末，一张模糊的照片在营销号手里开了价。当天夜里，热搜的词条后面跟着一个「爆」字——冯薪朵，被拍到与某男偶像恋爱同居。《艺人管理条例》第三章写得清清楚楚：在籍成员不得公开恋爱，违者按情节处置。" },
        { s: "叶盛", cls: "speaker-yesheng", t: "（把手机屏幕反扣在桌上，声音沉）总监，照片是真的，法务和公关都核过了。按《艺人管理条例》和以往的处理——恐怕不会留下她。" },
        { s: "叶盛", cls: "speaker-yesheng", t: "（顿了顿）但是今年情况特殊：疫情年，剧场停摆，家底经不起折腾；而且她是元老级别的成员——二期生" + (m20 && m20.captain ? "、" + (m20.team && m20.team !== "PREP" ? "Team " + m20.team + " 队长" : "预备生队长") : "") + "，队伍的定海神针，去年又刚下沉分团带着班底。她的处置，交给你了。" },
      ];
      },
      choices: [
        { label: "依例执行：划入暂休，停止一切活动", hint: "史实路线：冯薪朵暂休（保留后续诉讼可能性）；士气-3 热度-4；若在 HO2/DEMOON 该小分队解散",
          tag: "fengLove20", value: "standard",
          effect: st => {
            const hitTail = Game.violationDqHit(st, "冯薪朵");   // 违规事件·同队失格值连带
            const m = st.members.find(x => x.name === "冯薪朵");
            if (m) {
              m.status = "rest";
              m.note = (m.note ? m.note + "；" : "") + "2020-01 恋爱风波：依例停止活动（暂休），保留后续诉讼可能性";
               Game.dqCalmMark(st, "冯薪朵");   // 暂休 → 原队伍其后 2 个月失格值不自然增长
            }
            st.flags.fengLawsuit20 = true;
            st.morale = Math.max(0, st.morale - 3);
            st.heat = Math.max(0, st.heat - 4);
            Game.syncTeams(st);
            const extra = Game.dissolveSubUnit19(st, Game.memberSubUnit(st, "冯薪朵"));
            return "你在处置单上勾了「依例执行」。声明当晚发出：冯薪朵即日起停止一切团内活动，暂休处理——后续事宜，公司保留依法追索的权利。评论区吵了一整夜，粉圈脱粉的脱粉、坚守的坚守。\n\n（决策已登记：fengLove20=standard。冯薪朵划入暂休、停止活动，保留后续诉讼可能性；士气-3 热度-4。）" + extra + (hitTail ? "\n\n" + hitTail : "");
          } },
        { label: "「把话说到她心坎里——再给她一次机会。」", hint: "当面恳谈：50%（羁绊≥70：75%）她同意道歉并留下（人气-20 羁绊-25，解除 BEJ48 兼任）；失败则同依例执行",
          tag: "fengLove20", value: "talk",
          effect: st => {
            const m = st.members.find(x => x.name === "冯薪朵");
            const bond = m ? (m.bond || 0) : 0;
            const hitTail = Game.violationDqHit(st, "冯薪朵");   // 违规事件·同队失格值连带（恳谈成败均波及）
            const p = bond >= 70 ? 0.75 : 0.5;
            if (Math.random() < p) {
              /* 恳谈成功：公开道歉留队——人气、羁绊大幅降低，解除 BEJ48 兼任 */
              if (m) {
                m.pop = Math.max(0, m.pop - 20);
                m.bond = Math.max(0, m.bond - 25);
                m.note = (m.note ? m.note + "；" : "") + "2020-01 恋爱风波：公开道歉留队；解除 BEJ48 兼任（回归本部）";
              }
              st.flags.fengStay20 = true;
              Game.syncTeams(st);
              return "深夜的会议室里只剩你们两个人。你没有照着条例念，只问她：「这几年，这条河对你意味着什么？」\n\n她沉默了很久，说：「给我一份道歉声明，我来发。分团兼任的事……是我分心了，我退出来，回本部从头做起。」\n\n第二天凌晨，她的道歉声明发了出去。粉丝吵翻了天，但脱粉名单之外，也有人在评论区写：「道歉了，就看往后怎么走。」\n\n（决策已登记：fengLove20=talk。恳谈成功——冯薪朵公开道歉留队：人气-20 羁绊-25，解除 BEJ48 兼任回归本部。）" + (hitTail ? "\n\n" + hitTail : "");
            }
            /* 恳谈失败：她依旧选择离开——同依例执行 */
            if (m) {
              m.status = "rest";
              m.note = (m.note ? m.note + "；" : "") + "2020-01 恋爱风波：恳谈未果，停止活动（暂休），保留后续诉讼可能性";
               Game.dqCalmMark(st, "冯薪朵");   // 暂休 → 原队伍其后 2 个月失格值不自然增长
            }
            st.flags.fengLawsuit20 = true;
            st.morale = Math.max(0, st.morale - 3);
            st.heat = Math.max(0, st.heat - 4);
            Game.syncTeams(st);
            const extra = Game.dissolveSubUnit19(st, Game.memberSubUnit(st, "冯薪朵"));
            return "深夜的会议室里只剩你们两个人。你把条例推到她面前，又把一线生机留在了桌面上——她看了很久，最后把话轻轻推了回来：「对不起，这份工作……和这条河，我都担不起了。」\n\n第二天，声明照例发了出去：停止一切团内活动，暂休处理，公司保留依法追索的权利。\n\n（决策已登记：fengLove20=talk。恳谈失败——同依例执行：冯薪朵划入暂休、停止活动，保留后续诉讼可能性；士气-3 热度-4。）" + extra + (hitTail ? "\n\n" + hitTail : "");
          } },
      ],
    },
  ],
  /* ---------- 2月：隔离中的排练房 ---------- */
  2: [
    {
      id: "m2_20_quarantine",
      title: "2月 · 隔离与练舞",
      pages: st => [
        { nar: true, t: "返程的孩子们按政策分批隔离。酒店房间里，有人对着镜子练手势舞，有人开了直播教粉丝做操——隔离的日子，被过成了另一种集训。" },
        { s: "叶盛", cls: "speaker-yesheng", t: "（转发了一条成员的隔离vlog链接）您看，这条播放量快破百万了。封锁挡得住人，挡不住内容——线上的账，咱们得快点算。" },
      ],
    },
    {
      /* 【2020·2月（用户口径）】熊素君直播不良言论+炫耀出格行为——已非首次违规
         （2018-02 剧场冲突/直播诋毁已在案），顶格处置。两案：①顶格处罚：停薪+
         停播半年+移籍 IDFT（一年内不能升格）+公开道歉 ②解除合约并追缴违约金。
         gate：仅当熊素君在本部（active）或玩家兼任其所在分团（concur17）时触发
         （若 2018-02 已 fire 则已离团自然不触发）。
         【违规事件·失格值修正】直播不良言论属成员违纪（二犯）：两案均调
         violationDqHit；fire 离团后 dqCalmMark 免涨窗；移籍 IDFT 非解约/暂休
         不设免涨窗。停薪：移籍 IDFT 后训练生池不计薪自动停发（口径即含停薪）。
         【同源陷阱①】登记权归选项（tag xsj20），effect 不以 decisions.xsj20 作卫兵。
         数值 Agent 拟定可调：违约金 STORY.XSJ20_PENALTY=100 万；热度+5/+6、
         士气-3、羻绊-6（同 IDFT 移籍口径）。 */
      id: "m2_20_xsj",
      title: "2月 · 二犯顶格",
      violation: "直播不良言论",   // 【违规事件类型 tag】同队队员失格值连带（violationDqHit）；fire 离团后 dqCalmMark 免涨窗
      gate: st => {
        if (st.decisions.xsj20) return false;
        const m = st.members.find(x => x.name === "熊素君" && (x.status === "active" || x.status === "branch") && !x.hall);
        if (!m) return false;
        if (m.status === "active") return true;   // 本部在籍
        return !!(st.flags.concur17 && st.flags.concur17[m.branchTeam || m.team]);   // 兼任其分团
      },
      pages: st => [
        { nar: true, t: "二月的深夜，熊素君的直播间又冲上了超话——这一次不是才艺，而是连线的酗酒爆料、对队规的嘲讽，以及一段主动炫耀的出格经历。录屏在天亮前传遍了各个粉丝群。" },
        { s: "叶盛", cls: "speaker-yesheng", t: "（把录屏进度条拖到最后，合上平板）总监，这不是初犯——2018 年剧场那件事，公司已经给过机会了。这次的录屏全网都在传，品牌方的解约函在路上。" },
        { s: "叶盛", cls: "speaker-yesheng", t: "章程里写得明白：再犯即顶格。我的意见是按上限来——停薪停播、调回训练生池、公开道歉，一步都不能少。要么，就把合约解了，违约金照章追缴。今天必须二选一。" },
      ],
      choices: [
        { label: "「顶格处罚：停薪停播半年，移籍 IDFT，公开道歉。」", hint: "移籍 IDFT（训练生池不计薪即停薪，一年内不能升格）；封禁直播半年；公开道歉；热度+5 士气-3 羻绊-6",
          tag: "xsj20", value: "punish",
          effect: st => {
            const hitTail = Game.violationDqHit(st, "熊素君");   // 违规事件·同队失格值连带（移籍前调用，保留分团归属）
            const m = st.members.find(x => x.name === "熊素君" && (x.status === "active" || x.status === "branch"));
            if (m) {
              m.status = "idft"; m.team = "IDFT"; m.branchTeam = null; m.branchLabel = null;
              m.captain = false; m.vice = false; delete m.sub;
              m.bond = Math.max(1, (m.bond || 0) - 6);
              m.promoBanUntil = "2021-01";   // 一年内不能升格（2020-02 起算，月精度含当月）
              m.note = (m.note ? m.note + "；" : "") + "2020-02 二犯顶格处罚：停薪停播半年（2020 年 2~7 月）、移籍 IDFT、公开道歉（一年内不能升格）";
            }
            st.heat = Math.min(100, st.heat + 5);
            st.morale = Math.max(0, st.morale - 3);
            return "处罚公告当天挂出：即日调回训练生池，停薪停播半年，向全体粉丝及工作人员公开道歉。道歉视频里她哭了，但评论区没有人打算原谅第二次。\n\n训练生池不计薪——工资册上从本月起再无她的名字；总选升格名单里，她的名字也会被系统划掉，直到明年开春。\n\n（决策已登记：xsj20=punish。熊素君移籍 IDFT（停薪停播半年·一年内不能升格）；羻绊-6；热度+5 士气-3。）" + (hitTail ? "\n\n" + hitTail : "");
          } },
        { label: "「解除合约——违约金照章追缴，这一次没有第二次。」", hint: st => "解约离团并追缴违约金 " + (STORY.XSJ20_PENALTY || 100) + " 万；热度+6 士气-3；原队伍 2 个月失格值免涨窗",
          tag: "xsj20", value: "fire",
          effect: st => {
            const fee = STORY.XSJ20_PENALTY || 100;
            const m = st.members.find(x => x.name === "熊素君" && (x.status === "active" || x.status === "branch"));
            if (m) { m.status = "left"; m.note = (m.note ? m.note + "；" : "") + "2020-02 直播不良言论（二犯），解除合约离团（追缴违约金 " + fee + " 万）"; }
            const hitTail = Game.violationDqHit(st, "熊素君");   // 违规事件·同队失格值连带（离团后调用，保留分团归属）
            Game.dqCalmMark(st, "熊素君");   // 违规离团 → 原队伍其后 2 个月失格值不自然增长
            st.money += fee;
            st.heat = Math.min(100, st.heat + 6);
            st.morale = Math.max(0, st.morale - 3);
            return "解约函当天发出，违约金 " + fee + " 万同步追缴入账。公告下面骂声一片——骂她的，也骂公司的：「早干什么去了。」\n\n叶盛把 2018 年那份处罚决定书打印出来，订在了这一份的前面：「档案连着看，才看得懂什么叫顶格。」\n\n（决策已登记：xsj20=fire。熊素君解除合约离团；资金+" + fee + " 万（追缴违约金）；热度+6 士气-3。）" + (hitTail ? "\n\n" + hitTail : "");
          } },
      ],
    },
  ],
  /* ---------- 3月：云公演提上日程 + BEJ48 七期生疫情裁撤拍板（仅兼任 BEJ48 时） ---------- */
  3: [
    {
      id: "m3_20_cloud",
      title: "3月 · 把舞台搬上网线",
      pages: st => [
        { s: "马跃", cls: "", t: "总监，四月剧场大概率还是开不了。我的建议：别等了——云公演立项，四月上线。设备、平台、打投系统，我出方案；钱和决策，您出。" },
        { nar: true, t: "（「云公演」已加入本年主线：行动区可随时推进——策划案 → 技术测试 → 首场试播。）" },
      ],
    },
    {
      /* 【2020 通用·小分队补员】HO2（2人）/BlueV（5人）/DEMOON（7人）：粉丝票选/钦点
         的原成员不可替换，仅将仍在籍空缺补足至编制上限；已解散或无在籍成员的
         小分队不参与（gate 过滤）。pickMode="unitFill20" → UI.showUnitFill20Picker
         （逐队链式点将）→ engine.applyUnitFill20。决策标签 unitFill20：fill / skip。 */
      id: "m3_20_unitfill",
      title: "3月 · 小分队补员",
      gate: st => !st.flags.unitFill20Done && Game.unitFill20Info(st).length > 0,
      pages: st => {
        const info = Game.unitFill20Info(st);
        const brief = info.map(it => it.unit + "（编制 " + (it.unit === "HO2" ? 2 : it.unit === "DEMOON" ? 7 : 5) + " 人 · 在籍 " + it.cur.length + " 人 · 空缺 " + it.vac + "）").join("、");
        return [
          { s: "叶盛", cls: "speaker-yesheng", t: "总监，线上这块还有一张牌可打：小分队。疫情不能大规模聚集，但小分队体量小，录播、云公演、竖屏直拍都装得下——不用大规模聚集，也能把粉固住。" },
          { s: "叶盛", cls: "speaker-yesheng", t: "（翻开名册）不过有个原则您得先把关：这些小分队，不少是粉丝一票一票投出来的，名单不能动——在籍的原成员一个不换。但这两年人员变动大，好几个队都残了、没再活动：" + brief + "。正好借这个机会，把空缺补齐到编制人数——补谁，由您钦点。" },
        ];
      },
      choices: [
        { label: "逐队钦点补员，把空缺补齐", hint: "原成员保留不动，仅补足至编制上限；补员成员每人人气+3 羁绊+4（云固粉曝光）；热度+4 士气+2",
          pickMode: "unitFill20" },
        { label: "「不补了——名单留在粉心里就好。」", hint: "维持现状；热度+1",
          tag: "unitFill20", value: "skip",
          effect: st => { st.flags.unitFill20Done = true; st.heat = Math.min(100, st.heat + 1); return "你在名册上批了「暂不补员」。残了的小分队继续挂着，粉心里那几份名单，也继续留着。（决策已登记：unitFill20=skip。热度+1。）"; } },
      ],
    },
    /* 【2020】疫情裁撤补偿拍板：原 m3_20_layoff 事件已改为通用主线行动「layoff20」
       （引擎按卡况动态分配：本部/兼任分团成员进拍板窗，其余自动支付），见 engine。 */
  ],
  /* ---------- 4月：约束略放宽——总选/金曲线上化（用户口径） ---------- */
  4: [
    {
      id: "m4_20_half",
      title: "4月 · 半速重启",
      pages: st => [
        { nar: true, t: "四月的第一份财务简报：支出恢复正常，但剧场依旧空场——收益只有往日的一半。好消息是，线上内容的数据一直在涨。" },
        { s: "王婧", cls: "speaker-wangjing", t: "（在简报上批了四个字）「过紧日子」。总监，云公演要是能顶上来，这一年就还有得打。" },
      ],
    },
    {
      /* 【2020 通用·双活动线上化】总选延迟至 8 月、金曲大赏 12 月——均改为线上直播
         收费、不卖票，两大活动收益减半（引擎 resolveGE/resolveRT 口径，用户口径）。
         行动「筹备总选举」2~7月可用、「筹备金曲大赏」10~12月可用。 */
      id: "m4_20_online",
      title: "4月 · 把年度两大活动搬上网线",
      pages: st => [
        { s: "王婧", cls: "speaker-wangjing", t: "总监，两个消息。坏消息：线下活动的红线还是没撤——今年的总选举、金曲大赏，都不可能像往年那样办。好消息：政策略微放宽了，线上可以做了。" },
        { s: "王婧", cls: "speaker-wangjing", t: "（把方案推过来）我和马跃核过账：两大活动都改成线上直播收费——不卖票，靠直播间票务和打投。总选举延迟到 8 月开榜，金曲大赏照旧 12 月。收益只有线下的一半，但聊胜于无——孩子们的年度舞台，不能就这么没了。" },
        { s: "叶盛", cls: "speaker-yesheng", t: "（低声）打投组已经在群里张罗了。总监，总选筹备 2 到 7 月都能推，金曲大赏 10 月起——今年这份榜单，是用网线连起来的。" },
        { s: "马跃", cls: "", t: "（翻着规则手册）另外今年总选有三条新机制：①除赵嘉敏外，一期生不参选——合约年，先谢幕后谈去留；②分团 TOP1 允许兼任本部队伍，由您安排；③IDFT 训练生入榜的话，可以升格移籍——本部、分团都行，也由您安排。" },
        { nar: true, t: "（2020 总选新机制：一期生除赵嘉敏外不参选；分团 TOP1 可兼任本部队伍；IDFT 入榜成员可升格移籍——均于总选落幕后由总监安排。）" },
        { nar: true, t: "（主线行动解锁：「筹备总选举」2~7月 · 总选延迟至 8 月线上开榜；「筹备金曲大赏」10~12月。两大活动均为线上直播收费，收益减半。）" },
      ],
    },
  ],
  /* ---------- 5月：（空——一期生合约提醒移至 9 月，总选落幕后开放，用户口径） ---------- */
  5: [
  ],
  /* ---------- 6月：端午线上见面会 ---------- */
  6: [
    {
      id: "m6_20_duanwu",
      title: "6月 · 云端见面会",
      gate: st => !!st.flags.cloud20Done,
      pages: st => [
        { nar: true, t: "端午节的云端见面会开了一场又一场。孩子们隔着屏幕比心，粉丝在评论区刷起了整屏的弹幕应援——没有握手，隔着网线，羁绊依然在升温。" },
      ],
      choices: [
        { label: "再开一场", hint: "热度+3 士气+2",
          effect: st => { st.heat = Game.clamp(st.heat + 3, 0, 100); st.morale = Game.clamp(st.morale + 2, 0, 100); return "云端见面会收官。（热度+3 士气+2）"; } },
      ],
    },
    {
      /* 【2020·6月事件】段艺璇失联（按用户口径挂载，2020-06 史实锚点）：
         仅当段艺璇非本部（分团在册 status="branch"）时触发；本部/暂休/离团不触发。
         同人演绎：夜色已晚，叶盛紧急通知——段艺璇联系不上，按计划今天她将从分团
         赴上海演出。总监带叶盛及部分成员连夜寻找，最终找到她；询问后得知，她抵达
         上海后无人接待，自行打车离开。决策标签 duanLost20：member=斥责段艺璇 /
         staff=斥责工作人员（引擎选项 tag/value 自动登记）。 */
      id: "m6_20_duan_lost",
      title: "6月 · 深夜的寻人",
      violation: "行程失联",   // 【违规事件类型 tag】仅 member 处置（认定擅自离场）时触发同队失格值连带
      /* 【来电模拟（2026-XX）】叶盛深夜来电改为手机通话界面：接听后通话内报告；
         挂断后剩余剧情（连夜寻找→段艺璇对话）与拍板选项走普通事件卡。 */
      call: {
        mode: "phone", caller: "叶盛", sub: "深夜来电",
        complaint: "（电话那头一声苦笑）总监，您可算接了——这么大的事，我总不能给您发微信留言吧？",
        pages: st => [
          { s: "叶盛", cls: "speaker-yesheng", t: "（电话里，声音比平时急）总监，对不起这么晚打来——段艺璇联系不上了。按原计划，她今天应该从分团出发，赴上海参加演出。可现在手机关机，分团那边也说不清她的去向。" },
        ],
      },
      gate: st => !st.decisions.duanLost20 && st.members.some(m => m.name === "段艺璇" && m.status === "branch"),
      pages: st => [
        { nar: true, t: "你挂了电话，和叶盛带着部分成员连夜寻找——分团驻地、车站、她常去的每一处，问了一圈又一圈。直到后半夜，才终于找到了她。" },
        { s: "段艺璇", cls: "", t: "（低着头，声音发涩）……对不起，让你们找到这么晚。我按行程到了上海，可出了站，接站的人一个都没有——电话没人接，对接人也联系不上。我在原地等了很久，最后就自己打车走了。" },
        { s: "叶盛", cls: "speaker-yesheng", t: "（叹了口气）接待环节的排班，是我们这边漏了核对……总监，这件事怎么处置，您定。" },
      ],
      choices: [
        { label: "「再委屈，也不能擅自离场。规矩就是规矩。」", hint: "斥责段艺璇：她羁绊-8 人气-2；士气-2",
          tag: "duanLost20", value: "member",
          effect: st => {
            const m = st.members.find(x => x.name === "段艺璇");
            if (m) {
              m.bond = Math.max(0, (m.bond || 0) - 8);
              m.pop = Math.max(0, (m.pop || 0) - 2);
              m.note = (m.note ? m.note + "；" : "") + "2020-06 赴沪演出失联：擅自离场受斥责（同人演绎）";
            }
            st.morale = Math.max(0, st.morale - 2);
            const hitTail = Game.violationDqHit(st, "段艺璇");   // 违规事件·同队失格值连带
            return "你当着众人把话说重了：「再多的委屈，也不能关机失联——擅自离场，就是不守规矩。」她红着眼圈应了下来。连夜寻找的疲惫还挂在每个人脸上，排练室里安静了好几天。\n\n（决策已登记：duanLost20=member。段艺璇 羁绊-8 人气-2；士气-2。）" + (hitTail ? "\n\n" + hitTail : "");
          } },
        { label: "「错不在她。接待环节掉链子，该问责的是我们。」", hint: "斥责工作人员：段艺璇羁绊+6；士气+2 叶盛负担+3",
          tag: "duanLost20", value: "staff",
          effect: st => {
            const m = st.members.find(x => x.name === "段艺璇");
            if (m) {
              m.bond = Math.min(100, (m.bond || 0) + 6);
              m.note = (m.note ? m.note + "；" : "") + "2020-06 赴沪演出失联：接待疏漏，总监向她致歉（同人演绎）";
            }
            st.morale = Math.min(100, st.morale + 2);
            st.burden = Math.min(100, st.burden + 3);
            return "你把话接了过来：「她到了上海没人接待，换成谁都会寒心。这事的错在运营，不在她。」当晚，外务接待流程连夜重排，责任人逐级追责；叶盛在核对表上签了字，又多了一件要盯的事。\n\n（决策已登记：duanLost20=staff。段艺璇 羁绊+6；士气+2 叶盛负担+3。）";
          } },
      ],
    },
  ],
  /* ---------- 7月：一期生毕业公演（用户口径，替换原八周年事件） ---------- */
  7: [
    {
      id: "m7_20_gen1stage",
      title: "7月 · 一期生毕业公演",
      gate: st => st.members.some(m => m.gen === "一期生" && (m.status === "active" || m.status === "rest")),
      pages: st => {
        const g1 = st.members.filter(m => m.gen === "一期生" && (m.status === "active" || m.status === "rest")).map(m => m.name);
        return [
          { nar: true, t: "七月的这场公演，票面上印的不是队名，是「一期生」三个字。合约年到了——台上的她们用一支安可把八年唱完，台下有人举着从 2013 年留到今天的灯牌。" },
          { s: "叶盛", cls: "speaker-yesheng", t: "（收起手机，声音有点哑）八年前的第一批孩子，今年合约到期。按今年的规矩，除了赵嘉敏，一期生不参加下个月的总选——这场公演，就是她们的谢幕舞台。安置的事，等总选落幕后逐人谈。" },
          { s: "王婧", cls: "speaker-wangjing", t: "续约、毕业、转岗——每个人的去留，等总选结束以后，由您亲自谈。名单我月底给您。" },
          { nar: true, t: "（一期生在册：" + g1.join("、") + "。主线「一期生合约」将于总选落幕后（9月）开放。）" },
        ];
      },
      choices: [
        { label: "把这场公演，办成她们最好的舞台", hint: "全团热度+3 士气+2；在册一期生羁绊+3",
          effect: st => {
            st.heat = Game.clamp(st.heat + 3, 0, 100);
            st.morale = Game.clamp(st.morale + 2, 0, 100);
            let n = 0;
            for (const m of st.members) if (m.gen === "一期生" && (m.status === "active" || m.status === "rest")) { m.bond = Math.min(100, (m.bond || 0) + 3); n++; }
            return "安可唱完，灯牌亮了一整夜。八年前的第一批名字，把最好的舞台留在了今年夏天。（热度+3 士气+2；在册一期生×" + n + " 羁绊+3。）";
          } },
      ],
    },
  ],
  /* ---------- 8月：云公演常态化 + 2019 双选秀限定团成团 ---------- */
  8: [
    {
      id: "m8_20_cloudnorm",
      title: "8月 · 云端常驻",
      gate: st => !!st.flags.cloud20Done,
      pages: st => [
        { nar: true, t: "云公演排进了每周的固定节目单。队服换成了轻便的夏装，机位也越架越熟——直播间里的应援色，一格一格地刷，像另一种灯海。" },
        { s: "马跃", cls: "", t: "（盯着后台数据）总监，线上场的完播率比线下票房还稳。等疫情过去，这套体系也别撤——它是一支新军。" },
      ],
    },
    {
      /* 【2020·8月事件】2019 双选秀限定团成团（同 2019 成团事件处理，需 2019 有派遣）：
         鹅厂与爱奇艺各一人出道（划入暂休一年）；只派遣了一方则只有一个出道名额；
         未成团派遣成员登记总选加成+8——2020 无总选，加成留到下一年总选兑现。
         确定性选择器 Game.unit20Selection（实力降序，葛佳慧默认不出道），
         落地 Game.formUnit20（tag unit20=form）。 */
      id: "m8_20_unit",
      title: "8月 · 限定团 · 成团宣布",
      gate: st => !st.flags.unit20Formed
        && ((st.decisions.show19TSquad && st.decisions.show19TSquad.length) || (st.decisions.show19ISquad && st.decisions.show19ISquad.length))
        && Game.unit20Selection(st).debut.length > 0,
      pages: st => {
        const sel = Game.unit20Selection(st);
        const both = (st.decisions.show19TSquad || []).length && (st.decisions.show19ISquad || []).length;
        const names = sel.debut.map(m => m.name).join("、");
        return [
          { nar: true, t: (both
            ? "去年冬天同时出征两档选秀的孩子们，在这个夏天迎来了各自的成团夜。两档节目的最终章隔了一周——而两次的出道位上，站着同一家公司的名字："
            : "去年冬天出征的那档选秀，在这个夏天迎来了成团夜。出道位上的名字被念到时，弹幕里刷的是同一家公司的应援色——") + names + "。\n\n限定团，期限一年。这一年里，她们将随团活动、暂别剧场与总选；一年之后，随时欢迎回家。" },
          { s: "叶盛", cls: "speaker-yesheng", t: "（把新合同放到桌上，声音有点复杂）两个平台各一个出道位，内测评分最高的孩子站上去了——这是她们自己挣来的位置。总监，签了字，月底总选就线上开榜，留守的孩子们会带着这份加成走上去。（未成团派遣成员获得总选加成，本月底线上总选兑现）" },
        ];
      },
      choices: [
        { label: "签字——送她们成团出征", hint: "鹅厂/爱奇艺各一人出道（暂休一年）；只派遣一方则仅一个出道名额；葛佳慧若仍在籍且是应出道人选亦可成团；未成团派遣成员总选加成+8（留待下一年总选）",
          tag: "unit20", value: "form",
          effect: st => Game.formUnit20(st).text },
      ],
    },
  ],
  /* ---------- 9月：紧日子 + 电商女团浪彩少女AW9 + BEJ48 解散队伍编号 ---------- */
  9: [
    {
      id: "m9_20_money",
      title: "9月 · 紧日子",
      pages: st => [
        { nar: true, t: "秋天的第一份季度财报：营收腰斩，但账上还有余粮——半速运转了三个季度，公司还稳稳地站着。" },
        { s: "王婧", cls: "speaker-wangjing", t: "董事会问了我三次「什么时候回暖」。我答：等春天。但总监——咱们自己的春天，得靠安置好的人、立住的线上体系和留下的元老们一起撑。" },
      ],
    },
    {
      /* 【2020·9月事件①】电商女团浪彩少女AW9（按用户口径挂载，2020-09 史实锚点）：
         史实正式成员九人自动挂载（不在籍跳过）；总监钦点九位预备役。
         pickMode="aw9pick" → UI.showAW9Picker → Game.setAW9Reserve。 */
      id: "m9_20_aw9",
      title: "9月 · 电商女团 · 浪彩少女AW9",
      gate: st => !st.flags.aw9Formed,
      pages: st => {
        const joined = Game.AW9_HIST.filter(n => {
          const m = st.members.find(x => x.name === n);
          return m && (m.status === "active" || m.status === "branch");
        });
        return [
          { s: "马跃", cls: "", t: "总监，云公演的策划案我同步一下进度：直播链路、打投系统、竖屏机位都已经跑通了。趁热打铁，商务那边递来一个新盘子——电商直播带货，想让我们出一支专属女团。" },
          { s: "王婧", cls: "speaker-wangjing", t: "（把企划书推过来）名字都起好了：浪彩少女AW9。九个正式名额，公司按圈层影响力拟了一份名单：" + joined.join("、") + "。云公演的机位和链路直接复用，成本很低——这波不亏。" },
          { s: "叶盛", cls: "speaker-yesheng", t: "（低声）另外还差九个预备役的名额——直播间讲究轮班，预备役跟着正式成员跑电商专场、云公演串场。点谁，总监您定。" },
        ];
      },
      choices: [
        { label: "官宣成团——正式名单照此公布，再钦点九位预备役", hint: "史实成员在籍者自动挂载（不在籍跳过；分团在册者兼任不调动）；预备役九人由总监全团点将（在册、非殿堂、未属 AW9）；正式成员人气+4 羁绊+4，预备役人气+3 羁绊+3；热度+6 士气+2",
          pickMode: "aw9pick" },
      ],
    },
    {
      /* 【2020·9月事件②】BEJ48 解散队伍编号（疫情效益下滑，用户口径）：
         部分成员上调本部（每队至多接收 3 人，不含预备生队伍；XII 保留时同队待遇），
         未上调者留任挂分团名（摘除队伍编号，不叫预备生，用户口径）。
         pickMode="bej20" → UI.showBej20Picker → Game.applyBej20；
         全员留任快选 → Game.bej20StayAll。 */
      id: "m9_20_bej",
      title: "9月 · BEJ48 的灯牌",
      gate: st => !st.flags.bej20Done && st.members.some(m => m.status === "branch" && m.branchTeam === "BEJ48"),
      pages: st => [
        { nar: true, t: "九月，北京传来一份难看的报表：疫情之下，BEJ48 的线下收入几乎归零，线上盘子也抢不过总部——效益大幅下滑，运营方撑不住了。" },
        { s: "王婧", cls: "speaker-wangjing", t: "（把报表放在桌上，声音很平）BEJ48 方面决定：宣布解散队伍编号。B、E、J三支队伍的牌子，摘了。名号保留，编制不再。" },
        { s: "叶盛", cls: "speaker-yesheng", t: "（低声）孩子们得有个去处。总部这边，每支队伍可以接收 3 人——预备生队伍不算，不占这个名额。留下的孩子统一挂 BEJ48 名下，不再挂队伍编制。名单，您逐人拍板。" },
      ],
      choices: [
        { label: "逐人拍板——上调名单与留任名单一起定", hint: "上调本部每队至多接收 3 人（预备生队伍不可接收；XII 保留时同为去向）；未上调者留任挂分团名（无队伍编制）；上调成员人气+6~12 羁绊+10",
          pickMode: "bej20" },
        { label: "「都留下吧——北京的孩子们不拆了。」", hint: "全员留任挂分团名（队伍编号摘除）；不耗行动，逐人拍板跳过",
          effect: st => Game.bej20StayAll().text },
      ],
    },
    {
      /* 【2020 总选新机制·后续①】各分团 TOP1 兼任本部（用户口径，8月总选登记 flags.ge20BranchTop1
         = 各分团 TOP1 名单数组：每个分团总选第一都可以兼任本部队伍）：
         pickMode="ge20branch1" → UI.showGe20Branch1Picker（逐人拍板，可全选不兼任）→ Game.applyGe20Branch1。 */
      id: "m9_20_ge_b1",
      title: "9月 · 分团 TOP1 的兼任",
      gate: st => !st.flags.ge20Branch1Done
        && (Array.isArray(st.flags.ge20BranchTop1) ? st.flags.ge20BranchTop1 : (st.flags.ge20BranchTop1 ? [st.flags.ge20BranchTop1] : []))
          .some(n => st.members.some(m => m.name === n && m.status === "branch")),
      pages: st => {
        const names = Array.isArray(st.flags.ge20BranchTop1) ? st.flags.ge20BranchTop1 : (st.flags.ge20BranchTop1 ? [st.flags.ge20BranchTop1] : []);
        const list = names.map(n => st.members.find(x => x.name === n && x.status === "branch")).filter(Boolean)
          .map(m => m.name + "（" + m.branchTeam + " 分团第一）");
        return [
          { s: "马跃", cls: "", t: "总监，今年总选的新机制该兑现了：分团 TOP1 允许兼任本部队伍——每个分团的第一名都算。上榜的是 " + (list.join("、") || "——") + "，谁兼、兼不兼、兼到哪支队伍，您逐人定。" },
        ];
      },
      choices: [
        { label: "逐人拍板——谁兼任、兼到哪队", hint: "每个分团 TOP1 都可安排：兼任不调动（保留分团在册）；兼任者人气+4 羁绊+4；也可全员不兼任",
          pickMode: "ge20branch1" },
        { label: "「都留在分团，不用兼。」", hint: "全部不作兼任；热度+1",
          effect: st => { st.flags.ge20Branch1Done = true; st.decisions.ge20Branch1 = []; st.heat = Game.clamp(st.heat + 1, 0, 100); return "你把方案推了回去：分团的孩子，先在分团站稳。（决策已登记：全员不作兼任。热度+1。）"; } },
      ],
    },
    {
      /* 【2020 总选新机制·后续②】入榜 IDFT 成员升格移籍（用户口径，flags.ge20Idft）：
         pickMode="ge20idft" → UI.showGe20IdftPicker → Game.applyGe20Idft。 */
      id: "m9_20_ge_idft",
      title: "9月 · 训练生池的门开了",
      gate: st => !st.flags.ge20IdftDone && (st.flags.ge20Idft || []).length > 0
        && st.members.some(m => m.status === "idft" && (st.flags.ge20Idft || []).indexOf(m.name) >= 0),
      pages: st => {
        const names = (st.flags.ge20Idft || []).filter(n => st.members.some(m => m.name === n && m.status === "idft"));
        return [
          { s: "王婧", cls: "speaker-wangjing", t: "总监，总选新机制的另一条：IDFT 训练生入榜即可升格移籍。今年进名单的是：" + names.join("、") + "。本部、分团都可以去——去哪，您定；不愿意走的，留池继续练。" },
        ];
      },
      choices: [
        { label: "逐人拍板——升格本部或移籍分团", hint: "升格本部人气+8~14 羁绊+10；移籍分团人气+6~12 羁绊+8（挂分团名）；也可留任 IDFT",
          pickMode: "ge20idft" },
        { label: "「让他们再练练。」", hint: "全员留任 IDFT；士气+1",
          effect: st => { st.flags.ge20IdftDone = true; st.decisions.ge20IdftUp = []; st.morale = Game.clamp(st.morale + 1, 0, 100); return "你在名单上圈了「暂不动」：票数是号角，不是剧本——让他们把实力练到和名次匹配。（全员留任 IDFT；士气+1。）"; } },
      ],
    },
    {
      /* 【2020 主线⑤提醒】一期生合约（总选落幕后开放，用户口径）：
         行动「一期生合约」9 月起可用（pickMode="gen1" → UI.showGen1Picker → Game.applyGen1）。 */
      id: "m9_20_gen1",
      title: "9月 · 一期生的合约",
      gate: st => !st.flags.gen1Done,
      pages: st => [
        { s: "王婧", cls: "speaker-wangjing", t: "总监，人事的函我转你了：一期生的合约今年全部到期——赵嘉敏另案处理，不在名单里。总选落幕了，名单也在您手上了——续约、影视约、毕业、转岗，每个人的去留，由您亲自谈。" },
        { s: "王婧", cls: "speaker-wangjing", t: "（压低声音）提前打个预防针：续约和转岗都谈不成硬——续约基础五五开，在编小分队的孩子把握大些，进过总选前三的也高些但不如小分队；影视约比续约再高五分把握，但门槛是演技（达标才能签）；转岗看羁绊，羁绊深的把握大。没谈拢的，一律按合约期满毕业处理。" },
        { nar: true, t: "（主线「一期生合约安置」开启：行动区「一期生合约」可随时逐人拍板。概率结算：续约 50%·小分队 85%·总选前三 65%；转岗 50%·羁绊≥70 时 75%；未成功自动转毕业。毕业→「荣誉毕业生」分类；续约/转岗成功→「丝芭传媒」分类——均不再视为在籍。）" },
      ],
    },
  ],
  /* ---------- 10月：防疫常态化 + GNZ48 首次分团内大重组（需兼任 GNZ48 总监） ---------- */
  10: [
    {
      id: "m10_20_normal",
      title: "10月 · 常态化",
      pages: st => [
        { nar: true, t: "测温枪换了一批新的，排练室的间隔标记重新画过。防疫成了日常——像签到、像练舞，像呼吸一样自然。" },
        { s: "叶盛", cls: "speaker-yesheng", t: "（把年度防疫台账归档）今年零感染、零事故。总监，这份台账我建议长期保存——它是这一年最硬的成绩单。" },
      ],
    },
    {
      /* 【2020·10月事件】GNZ48 首次分团内大重组（用户口径，按用户口径挂载 2020-10）：
         仅当玩家兼任 GNZ48 总监（2016「下一站」选 GNZ48 → concur17.GNZ48）时触发。
         分班公演收官、恢复队伍公演：Team G / Team NIII / Team Z 重新编成，
         人数限制同本部队伍（每队 13~20 人）；未编入队伍者挂 GNZ48 预备生。
         pickMode="gnzreorg20" → UI.showGnzReorg20Picker → Game.applyGnzReorg20。 */
      id: "m10_20_gnzreorg",
      title: "10月 · 广州的重新编队",
      gate: st => !st.flags.gnzReorg20Done && !!(st.flags.concur17 && st.flags.concur17.GNZ48)
        && st.members.some(m => m.status === "branch" && m.branchTeam === "GNZ48"),
      pages: st => {
        const pool = st.members.filter(m => m.status === "branch" && m.branchTeam === "GNZ48");
        const g = pool.filter(m => m.branchLabel === "Team G").length;
        const niii = pool.filter(m => m.branchLabel === "Team NIII").length;
        const z = pool.filter(m => m.branchLabel === "Team Z").length;
        const prep = pool.length - g - niii - z;
        return [
          { nar: true, t: "十月，广州星梦剧院。最后一场分班公演的灯暗下来时，台下有人喊出了「Team G」——这是几个月来，这座剧院第一次听见队伍的名字。\n\n疫情把队伍公演按停的日子里，GNZ48 用「分班公演」把大家拢在一起；如今线上体系跑顺了，队伍公演要回来了——而队伍，要先重新编好。" },
          { s: "叶盛", cls: "speaker-yesheng", t: "（把广州报来的重组方案放在桌上）总监，这是 GNZ48 第一次分团内大重组：Team G / Team NIII / Team Z 三支队伍重新编成，人数限制和本部队伍一样——每队 13~20 人；没编进队伍的孩子，统一转 GNZ48 预备生。名单，您逐人拍板。" },
          { nar: true, t: "（广州在册 " + pool.length + " 人：现 Team G " + g + " 人 · Team NIII " + niii + " 人 · Team Z " + z + " 人 · 预备生等 " + prep + " 人。）" },
        ];
      },
      choices: [
        { label: "逐人拍板——三支队伍重新编成", hint: "Team G / Team NIII / Team Z 人数限制同本部队伍（每队 13~20 人）；未编入队伍者转 GNZ48 预备生；转入预备生解除队长任命",
          pickMode: "gnzreorg20" },
        { label: "「维持现编队——队伍公演照原样回来。」", hint: "不重组，仅恢复队伍公演；热度+1",
          effect: st => { st.flags.gnzReorg20Done = true; st.heat = Game.clamp(st.heat + 1, 0, 100); return "你在方案上批了「维持现状」。广州的队伍公演照原来的编制回来——灯亮了，名单没动。（决策已登记：不作重组。热度+1。）"; } },
      ],
    },
    {
      /* 【2020·10月事件】陈佳莹兼职出演（按用户口径挂载，2020-10 史实锚点）：
         仅当陈佳莹（SNH48 二期生）本部在籍（status="active"）时触发。
         【同名双卡消歧（用户口径）】GNZ48 二期生陈佳莹（2017-04 入，gen="GNZ48二期生"）
         为另一名成员——gate/effect 均按 gen="二期生" 限定，分团同名卡不触发、不波及。
         口径：2018 年后重心不在剧场演出，兼职出演；职业特殊性使其今年疫情背景下
         更加繁忙，兼职时间更少——但工资支出一份没少。
         决策标签 chenjy20：release=安排解约（离团）/ keep=维持现状
         （引擎选项 tag/value 自动登记）。 */
      id: "m10_20_chenjy",
      title: "10月 · 一份没少的工资单",
      gate: st => !st.decisions.chenjy20 && st.members.some(m => m.name === "陈佳莹" && m.gen === "二期生" && m.status === "active"),
      pages: st => [
        { s: "叶盛", cls: "speaker-yesheng", t: "（把工资册和出勤表并排放在你桌上）总监，财务对账的时候翻出一笔账：陈佳莹，二期生。2018 年之后，她的重心就不在剧场了——按兼职出演的路子在挂名。今年疫情，她本职那边更忙，兼职的时间只会更少。" },
        { s: "叶盛", cls: "speaker-yesheng", t: "（顿了顿）可我们这边的工资支出，是一份没少。出勤表上她大半年没几场公演，账上却月月照发。这钱怎么处置，人事怎么谈，总监，您拍板。" },
      ],
      choices: [
        { label: "「安排解约——把账算清楚，好聚好散。」", hint: "陈佳莹解约离团（工资册自动少一人）；士气-1 热度-1",
          tag: "chenjy20", value: "release",
          effect: st => {
            const m = st.members.find(x => x.name === "陈佳莹" && x.gen === "二期生");
            if (m) {
              m.status = "left";
              m.note = (m.note ? m.note + "；" : "") + "2020-10 解约离团（2018 年后兼职出演，疫情年兼职时间锐减，总监拍板安排解约·同人演绎）";
            }
            Game.syncTeams(st);
            st.morale = Math.max(0, st.morale - 1);
            st.heat = Math.max(0, st.heat - 1);
            return "你把出勤表和工资册并在一起看了一遍，在人事函上签了字：按合约条款安排解约，补偿按规矩给，好聚好散。工资册上从此少了一个名字——账平了，但送走一位二期生元老，群里还是安静了一晚上。\n\n（决策已登记：chenjy20=release。陈佳莹解约离团；士气-1 热度-1。）";
          } },
        { label: "「不解约——她的情况特殊，工资照发。」", hint: "维持现状：兼职出演、工资一份不少；叶盛负担+3 士气-1",
          tag: "chenjy20", value: "keep",
          effect: st => {
            const m = st.members.find(x => x.name === "陈佳莹" && x.gen === "二期生");
            if (m) {
              m.note = (m.note ? m.note + "；" : "") + "2020-10 兼职出演维持现状：疫情年工资照发（总监拍板·同人演绎）";
            }
            st.burden = Math.min(100, st.burden + 3);
            st.morale = Math.max(0, st.morale - 1);
            return "你在工资册上批了「照发」：「她的情况特殊，这两年本来就难，公司不做卸磨杀驴的事。」叶盛应了下来——只是每月对账时，那笔账会继续躺在支出栏里，他知道，你也知道。\n\n（决策已登记：chenjy20=keep。维持现状：兼职出演、工资一份不少；叶盛负担+3 士气-1。）";
          } },
      ],
    },
  ],
  /* ---------- 11月：张一白《燃野少年的天空》选角（用户口径） + 孟波的年关 ---------- */
  11: [
    {
      /* 【2020 通用·11月】张一白导演电影《燃野少年的天空》剧组来团选角（用户口径，同人演绎）：
         实际有分量的配角仅 1 个名额，其余多为不露脸的群像龙套。
         tag ranye20：cast2=争取到 2 个配角名额（pickMode="ranye20"，value 取 cast2 时点 2 人）/
                     cast1=接下龙套历练（点 1 人）/ no=婉拒。
         点将窗 UI.showRanyePicker → engine.applyRanye20（含分团在册与影视部成员）。 */
      id: "m11_20_ranye",
      title: "11月 · 剧组来选角",
      gate: st => !st.flags.ranye20Done,
      pages: st => [
        { nar: true, t: "十一月的园区来了几位生面孔——导演张一白的新片《燃野少年的天空》正在招募演员，制片主任带着角色表登门：想要几个能唱会跳、身上有劲儿的女孩。\n\n你翻角色表时注意到：真正有台词、有戏份的配角，其实只有一个名额；剩下的，大多是海边人群里连脸都不一定露得着的群像龙套。" },
        { s: "叶盛", cls: "speaker-yesheng", t: "总监，电影这东西，露出是一方面，历练是另一方面——剧组管吃管住，还有正经的表演指导。去不去、去几个人，您定。" },
      ],
      choices: [
        { label: "和制片主任再谈一轮——争取多一些配角名额", hint: "点将 2 人参演（含分团、影视部）；每人：人气+2 演技+1 羁绊+3；通告费 +35万；热度+3 士气+2",
          tag: "ranye20", value: "cast2", pickMode: "ranye20" },
        { label: "「接了。就算是龙套，也能历练演技。」", hint: "点将 1 人参演（含分团、影视部）；人气+2 演技+1 羁绊+3；通告费 +18万；热度+3 士气+2",
          tag: "ranye20", value: "cast1", pickMode: "ranye20" },
        { label: "婉拒——孩子们今年的重心还在舞台上", hint: "拒绝该外务；无收益，无损失",
          tag: "ranye20", value: "no",
          effect: st => { st.decisions.ranye20 = "no"; return "你在角色表上盖了「婉谢」的章：疫情之年，档期和心思都有限，孩子们的重心还在剧场的灯下。制片主任表示理解，约的是来日方长。\n\n（决策已登记：ranye20=no。婉拒该外务。）"; } },
      ],
    },
    {
      id: "m11_20_mengbo",
      title: "11月 · 年关",
      gate: st => !!st.decisions.mengbo20 || st.decisions.self20Flag === "keep",
      pages: st => {
        const kept = st.decisions.mengbo20 || (st.decisions.self20Flag === "keep" ? "SHY48" : "");
        return [
        { s: "孟波", cls: "", t: "（打来视频，背景是" + kept + "的排练室）总监，留任的孩子们很争气——线上场一场没落下。这块牌子，今年保对了。" },
        { nar: true, t: "（旗号保住了。那些留在牌子下的孩子，明年会等来什么样的故事，还没有人知道。）" },
        ];
      },
    },
  ],
  /* ---------- 12月：年终 ---------- */
  12: [
    {
      id: "m12_20_close",
      title: "12月 · 年终总结会",
      pages: st => [
        { nar: true, t: "年终总结会照常开——只是隔着一个屏幕。这一年的关键词只有两个字：共渡。停摆的剧场、线上的舞台、线上开榜的总选与大赏、解散的分团、到期和续签的合约……每一笔都记在账上，也记在人身上。" },
        { s: "王婧", cls: "speaker-wangjing", t: "（最后发言）今年的总选第一名和金曲大赏榜单，都是隔着一个屏幕念出来的——没有欢呼的现场，收益也只有一半。但有一样东西比排名重要——我们一个人都没有丢下。总监，辛苦了。" },
      ],
    },
  ],
};

/* ========================================================================
   三·五、总选举次日 / 金曲大赏叙事（2020 专属：线上直播口径，
   此前未接线导致 8 月总选、12 月大赏落到 2016 的通用文案——已接）
   ======================================================================== */
STORY.geAftermath20 = st => {
  const reign = st.geResult && st.history.ge2019Top1 && st.geResult.top1 === st.history.ge2019Top1;
  return [
    { s: "叶盛", cls: "speaker-yesheng", t: "（第二天一早把后台数据表放进你桌上）总监，开榜了。没有场馆、没有欢呼，只有一条条滚动的弹幕——今年的第一，是隔着屏幕念出来的。" },
    { s: "马跃", cls: "", t: "（划着报表）直播间同时在线破了纪录，打投收入对半，但人气没打对折。还有——各分团的第一名都上了榜，兼任本部的新机制，九月份要兑现了。" },
    { nar: true, t: (reign
      ? "（连霸达成——升堂事件将在结算中触发。）"
      : "（总选举线上落幕。打投收入已入账（收益减半口径），全团热度大涨。距离年末，还有一场线上大赏。）") },
  ];
};

STORY.rtNarrative20 = {
  great: [
    { nar: true, t: "大赏的直播流里，年度金曲的前奏准时响起。弹幕刷过一整屏的应援色——叶盛在旁边轻声说：「隔着屏幕，孩子们也把这个年头唱亮了。」" },
  ],
  normal: [
    { nar: true, t: "最后一段旋律收尾，直播间缓缓暗下去。防疫、云公演、线上开榜、线上大赏——共渡之年，就这样唱到了最后。" },
  ],
};

/* ========================================================================
   四、结局（endings20）
   ======================================================================== */
STORY.endings20 = {
  S: {
    rank: "★★★★★",
    title: "共渡 · 星火不灭",
    text: st => "疫情之年，你交出的答卷让所有人意外：人，一个没丢；账，一分没烂；线上的舞台，从无到有。\n\n停摆的剧场没有关掉这条河——云公演的直播间里，应援色依旧成片成片地亮。解散的分团孩子在本部有了新位置，保留的旗号下还有人练舞；到期的一期生，无论去留，都笑着说完了告别或续约。\n\n王婧在年度评语里写：「危机照出的不是裂缝，是地基。」\n\n2021 年的春天来的时候，剧场的灯一盏一盏重新亮起。你站在检票口，听见了久违的、真实的声音。",
  },
  A: {
    rank: "★★★★",
    title: "共渡 · 稳住阵脚",
    text: st => "这是艰难的一年，而你把队伍稳稳地带到了对岸。\n\n防疫的台账记得密密麻麻，云公演的机位越架越熟，安置的名单一条一条落实。有遗憾——收入腰斩的账、没能留住的元老——但董事会没有再追问第三次「什么时候回暖」。\n\n叶盛在岁末把一份台历放到你桌上，新的一年，每一页都印着排期。\n\n「总监，」他说，「熬过这一年的队伍，什么都不怕了。」",
  },
  B: {
    rank: "★★★",
    title: "共渡 · 勉力维持",
    text: st => "这一年过得像走钢丝：收入停了又减半，人员散了又重组，线上和线下的账两头烧。\n\n你没有让这艘船沉没——但也没有余力让它跑得更快。防疫做了，云公演推了，安置谈了，只是每一项都留了尾巴。\n\n年末，王婧看着报表沉默了很久，最后只说：「至少，船还在。」\n\n新的一年，风浪未必小。但只要船还在，就还有下一个港口。",
  },
  C: {
    rank: "★★",
    title: "共渡 · 风雨飘摇",
    text: st => "疫情像一面镜子，把经营里所有欠账都照了出来：安置拖了又拖，防疫不成体系，云公演的脚步始终慢半拍，一期生的合约谈得艰难而仓促。\n\n队伍还在——但人心比账面更难看。有孩子在深夜的直播间里问：「我们还算一支队伍吗？」\n\n你在年终总结的最后写下：「2021，从头再来。」\n\n这一页翻过去很慢。但翻过去，就是新的。",
  },
  bankrupt: {
    rank: "☆",
    title: "共渡 · 触礁",
    text: st => "连续的赤字击穿了董事会最后的耐心。\n\n疫情年，收入归零又减半，支出却一天没停——资金链，断了。紧急会议上，资方代表的措辞不再有回旋：年度计划终止，善后移交专项小组。\n\n王婧把她的辞呈和你的解约函放在同一只文件袋里，说：「要散一起散。」\n\n但名单上那几百个名字——她们只是换了一个地方，继续唱下去。河会改道，但水不会消失。",
  },
};


/* ========================================================================
   【2026-12-03 全检补接线】中秋事件（STORY.midAutumn，定义在 data_story.js，加载顺序在前）——
   通用月度事件按线挂载：2016/2021 起逐年沿用，本线此前漏挂（静默失效口径）。
   ======================================================================== */
if (STORY.midAutumn) {
  if (!STORY.monthly20[9]) STORY.monthly20[9] = [];
  STORY.monthly20[9].unshift(STORY.midAutumn);
}
