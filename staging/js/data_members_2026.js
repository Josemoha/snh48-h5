/* ============================================================================
   data_members_2026.js — 2026 年 1 月成员名单（「革新征程」线）
   ----------------------------------------------------------------------------
   【数据来源】snh48wiki.top（塞纳河档案）现役页/成员档案页/期生时间线，
              由调研代理按每人履历逐条重放至 2026-01-01 重建（2026-09-17 调研），
              原始快照存于 tmp/research/wiki2026/（已 gitignore）。
   【同人声明】名单仅作同人考据用途；人气值(pop)为游戏性设定（以 2025 年
              第十二届总决选名次为主基准：杨冰怡/宋昕冉/柏欣妤 前三），不代表
              真实人气。游戏剧情（王子杰离世时点、王婧/陶莺职务、CGT48 停摆等）
              为用户设定的同人虚构，与现实无关。
   ----------------------------------------------------------------------------
   结构约定（engine.buildRoster 按 era 消费）：
     DATA2026.teams    本部队伍（id 用于标签页筛选；id "PREP" = 预备生）
     DATA2026.branches 分团列表（id 即标签页筛选键）
     DATA2026.members  全部成员：
       本部成员  { id, name, team:"SII"..., gen, join, pop, captain? }
       分团成员  { id, name, team:"branch", branchTeam:"BEJ48"..., gen?,
                   branchLabel:"BEJ48 TeamB" }   ← 简卡：仅姓名+队伍标注
     【branchLabel 两形态规范（用户口径 2026-12-03，长期有效）】分团标注只允许两种
     卡面形态，引擎识别仅认此两种（engine.brLabelSet/brLabelPrep/brSubOf/brLabelNorm）：
       带队伍 = branchTeam + " Team" + 番号（正式分队，如 "BEJ48 TeamB" / "GNZ48 TeamNIII"）
       纯番号 = branchTeam（分团预备生 / 保旗留任 / 无队伍编制，如 "BEJ48"）
     旧写法（"Team B"/"预备生"/""/其他杂式）一律不得再写入；旧档由
     engine.normalizeBranchTeams 月初兑底规范化。
   ========================================================================== */

"use strict";

const DATA2026 = {
  meta: {
    snapshotDate: "2026-01-01",
    source: "snh48wiki.top",
    fetchedDate: "2026-09-17",
    confidence: "checked",
    note: "本部 74 人（SII17/NII13/HII12/X15/预备生17）+ 影视部 2 人（HALL 分类）；四分团 159 人；SHY48 已于 2019 年解散；Team FT 2019 年取消",
  },

  /* ---------------- 本部队伍 ---------------- */
  teams: [
    { id: "SII",  name: "Team SII", short: "SII" },
    { id: "NII",  name: "Team NII", short: "NII" },
    { id: "HII",  name: "Team HII", short: "HII" },
    { id: "X",    name: "Team X",   short: "X" },
    { id: "PREP", name: "预备生",    short: "预备生" },
  ],

  /* ---------------- 分团列表 ---------------- */
  branches: [
    { id: "BEJ48", name: "BEJ48（北京）" },
    { id: "GNZ48", name: "GNZ48（广州）" },
    { id: "CKG48", name: "CKG48（重庆）" },
    { id: "CGT48", name: "CGT48（成都）" },
  ],

  /* ---------------- 本部在籍 74 人 ----------------
     pop 为游戏人气值（0-100，同人设定，基准=2025 第十二届总决选） */
  members: [
    // ======== Team SII（17人）队长：由淼 ========
    { id: "youmiao",     name: "由淼",   team: "SII", gen: "十三期生", join: "2019-11-29", pop: 70, captain: true },
    { id: "liuzengyan",  name: "刘增艳", team: "SII", gen: "五期生",   join: "2015-07-25", pop: 55 },
    { id: "tianshuli26", name: "田姝丽", team: "SII", gen: "五期生",   join: "2015-07-25", pop: 50 },
    { id: "yanmingjun26", name: "闫明筠", team: "SII", gen: "四期生", join: "2015-01-31", pop: 48 },
    { id: "chenyuzi",    name: "陈雨孜", team: "SII", gen: "十二期生", join: "2019-09-14", pop: 45 },
    { id: "zhaotianyang", name: "赵天杨", team: "SII", gen: "SHY48三期", join: "2017-10-14", pop: 35 },
    { id: "luxinyi",     name: "芦馨怡", team: "SII", gen: "十六期生", join: "2021-09-10", pop: 30 },
    { id: "yangxinyu",   name: "杨心渝", team: "SII", gen: "十八期生", join: "2023-05-02", pop: 24 },
    { id: "zhoutongyue", name: "周童玥", team: "SII", gen: "十八期生", join: "2023-05-02", pop: 24 },
    { id: "zhangqian",   name: "张倩",   team: "SII", gen: "十九期生", join: "2023-09-30", pop: 24 },
    { id: "zhangleilei", name: "张雷雷", team: "SII", gen: "二十一期生", join: "2024-08-29", pop: 22 },
    { id: "jiangxiayu",  name: "蒋夏羽", team: "SII", gen: "二十二期生", join: "2025-03-29", pop: 20 },
    { id: "shengle",     name: "盛乐",   team: "SII", gen: "二十二期生", join: "2025-03-29", pop: 20 },
    { id: "caoketian",   name: "曹可甜", team: "SII", gen: "二十三期生", join: "2025-08-16", pop: 18 },
    { id: "liushitong",  name: "刘诗彤", team: "SII", gen: "二十三期生", join: "2025-08-16", pop: 18 },
    { id: "liuyucheng",  name: "柳雨呈", team: "SII", gen: "二十三期生", join: "2025-08-16", pop: 18 },
    { id: "ningke",      name: "宁轲",   team: "SII", gen: "BEJ48七期", join: "2019-10-25", pop: 32 },

    // ======== Team NII（13人，队长未设） ========
    { id: "huxiaohui26", name: "胡晓慧", team: "NII", gen: "五期生",   join: "2015-07-25", pop: 58 },
    { id: "panyingqi26", name: "潘瑛琪", team: "NII", gen: "五期生",   join: "2015-07-25", pop: 50 },
    { id: "qingyuwen",   name: "青钰雯", team: "NII", gen: "六期生",   join: "2016-01-18", pop: 58 },
    { id: "jinyingyue",  name: "金莹玥", team: "NII", gen: "八期生",   join: "2017-05-28", pop: 42 },
    { id: "yangyuxin",   name: "杨宇馨", team: "NII", gen: "BEJ48四期", join: "2018-04-20", pop: 60 },
    { id: "huangziyi",   name: "黄紫怡", team: "NII", gen: "二十二期生", join: "2025-03-29", pop: 22 },
    { id: "tangchengcheng", name: "唐程成", team: "NII", gen: "十九期生", join: "2023-09-30", pop: 20 },
    { id: "yefan",       name: "叶凡",   team: "NII", gen: "十九期生", join: "2023-09-30", pop: 20 },
    { id: "zhongyanan",  name: "钟亚男", team: "NII", gen: "二十二期生", join: "2025-03-29", pop: 22 },
    { id: "baixinyu",    name: "柏欣妤", team: "NII", gen: "CKG48一期", join: "2017-10-27", pop: 92 },
    { id: "lutianhui",   name: "卢天惠", team: "NII", gen: "SHY48一期", join: "2016-10-29", pop: 35 },
    { id: "hanjiale",    name: "韩家乐", team: "NII", gen: "SHY48一期", join: "2016-10-29", pop: 38 },
    { id: "liujie",      name: "刘洁",   team: "NII", gen: "十期生",   join: "2018-09-09", pop: 40 },

    // ======== Team HII（12人，队长未设） ========
    { id: "jiangshuting26", name: "蒋舒婷", team: "HII", gen: "五期生", join: "2015-07-25", pop: 60 },
    { id: "lijiaen26",   name: "李佳恩", team: "HII", gen: "六期生",   join: "2016-03-26", pop: 52 },
    { id: "linshuqing",  name: "林舒晴", team: "HII", gen: "CKG48一期", join: "2017-10-27", pop: 45 },
    { id: "wenruoqi",    name: "温若其", team: "HII", gen: "十八期生", join: "2023-05-02", pop: 28 },
    { id: "youkeying",   name: "尤可莹", team: "HII", gen: "十八期生", join: "2023-05-02", pop: 26 },
    { id: "sunyushan",   name: "孙语姗", team: "HII", gen: "BEJ48一期", join: "2016-07-16", pop: 32 },
    { id: "lianghuaifang", name: "梁怀方", team: "HII", gen: "十九期生", join: "2023-09-30", pop: 25 },
    { id: "chenyuxi",    name: "陈俞希", team: "HII", gen: "二十一期生", join: "2024-08-29", pop: 26 },
    { id: "gongchenmei", name: "龚晨美", team: "HII", gen: "二十二期生", join: "2025-03-29", pop: 20 },
    { id: "kangchuyi",   name: "康楚翊", team: "HII", gen: "二十二期生", join: "2025-03-29", pop: 20 },
    { id: "quejiahui",   name: "阙佳慧", team: "HII", gen: "二十二期生", join: "2025-03-29", pop: 20 },
    { id: "qinkemeng",   name: "覃柯蒙", team: "HII", gen: "二十二期生", join: "2025-03-29", pop: 20 },

    // ======== Team X（15人）队长：杨冰怡（2025 总决选第一名） ========
    { id: "yangbingyi26", name: "杨冰怡", team: "X", gen: "四期生", join: "2015-01-31", pop: 97, captain: true, note: "2025 第十二届总决选第一名" },
    { id: "chenlin26",   name: "陈琳",   team: "X", gen: "四期生",   join: "2015-01-31", pop: 50 },
    { id: "songxinran26", name: "宋昕冉", team: "X", gen: "四期生", join: "2015-01-31", pop: 94, note: "2025 第十二届总决选第二名" },
    { id: "zuojingyuan", name: "左婧媛", team: "X", gen: "六期生",   join: "2016-01-18", pop: 58 },
    { id: "wangruiqi",   name: "王睿琦", team: "X", gen: "SHY48二期", join: "2017-04-29", pop: 58 },
    { id: "yangye",      name: "杨晔",   team: "X", gen: "BEJ48一期", join: "2016-07-16", pop: 45 },
    { id: "wubohan",     name: "武博涵", team: "X", gen: "十五期生", join: "2021-04-03", pop: 75, note: "2025-08 起兼任 Team SII" },
    { id: "linjiayi",    name: "林佳怡", team: "X", gen: "十五期生", join: "2021-04-03", pop: 36 },
    { id: "yujiawei",    name: "禹佳蔚", team: "X", gen: "十五期生", join: "2021-04-03", pop: 34 },
    { id: "xiongziyi",   name: "熊紫轶", team: "X", gen: "十六期生", join: "2021-09-09", pop: 38 },
    { id: "liuxiaohan",  name: "刘小涵", team: "X", gen: "十七期生", join: "2022-08-27", pop: 35 },
    { id: "yanna",       name: "闫娜",   team: "X", gen: "十四期生", join: "2020-10-02", pop: 62 },
    { id: "lizixin",     name: "李子忻", team: "X", gen: "二十一期生", join: "2024-08-29", pop: 30 },
    { id: "jinhongyan",  name: "金泓言", team: "X", gen: "二十一期生", join: "2024-08-29", pop: 30 },
    { id: "yangqiuye",   name: "杨秋野", team: "X", gen: "二十一期生", join: "2024-08-29", pop: 28 },

    // ======== 预备生（17人） ========
    { id: "huangzixin",  name: "黄子欣", team: "PREP", gen: "二十三期预备生", join: "2025-09-23", pop: 14 },
    { id: "zengxueting", name: "曾雪婷", team: "PREP", gen: "二十三期预备生", join: "2025-09-23", pop: 14 },
    { id: "kangshengjie", name: "康圣洁", team: "PREP", gen: "二十三期预备生", join: "2025-09-23", pop: 14 },
    { id: "liting26",    name: "李婷",   team: "PREP", gen: "二十三期预备生", join: "2025-09-23", pop: 14 },
    { id: "liujingyang", name: "刘婧阳", team: "PREP", gen: "二十三期预备生", join: "2025-09-23", pop: 14 },
    { id: "shenxin",     name: "沈馨",   team: "PREP", gen: "二十三期预备生", join: "2025-09-23", pop: 14 },
    { id: "lijichun",    name: "李继醇", team: "PREP", gen: "二十三期预备生", join: "2025-09-23", pop: 14 },
    { id: "xujialin",    name: "徐佳琳", team: "PREP", gen: "二十三期预备生", join: "2025-09-23", pop: 14 },
    { id: "liuruoxi",    name: "刘若熙", team: "PREP", gen: "二十三期预备生", join: "2025-09-23", pop: 14 },
    { id: "chenjiayi",   name: "陈嘉仪", team: "PREP", gen: "二十三期预备生", join: "2025-09-23", pop: 14 },
    { id: "liusiyu",     name: "刘思雨", team: "PREP", gen: "二十三期预备生", join: "2025-09-23", pop: 14 },
    { id: "zhongguofeiyang", name: "钟郭菲杨", team: "PREP", gen: "二十三期预备生", join: "2025-09-23", pop: 14 },
    { id: "jiangxinru",  name: "蒋欣洳", team: "PREP", gen: "二十三期预备生", join: "2025-09-23", pop: 14 },
    { id: "zengxinyan",  name: "曾昕妍", team: "PREP", gen: "二十三期预备生", join: "2025-09-23", pop: 14 },
    { id: "zhengkewei",  name: "郑柯炜", team: "PREP", gen: "二十三期预备生", join: "2025-09-23", pop: 14 },
    { id: "hanyunyi",    name: "韩云伊", team: "PREP", gen: "二十三期预备生", join: "2025-12-05", pop: 12 },
    { id: "yingziyan",   name: "应籽言", team: "PREP", gen: "二十二期预备生", join: "2025-03-29", pop: 16 },

    /* ---------------- 荣誉殿堂 · 影视部（HALL 分类，v0.10 新增；v0.14.9 分类拆分） ----------------
       两个独立分类（用户口径 2026-XX）：
       · 荣誉殿堂标签页：仅 hallIdol=true（总选连霸升堂）成员；
       · 影视部标签页：仅 film=true（经事件决定转入影视发展的艺人）。
       hall 保留为「HALL 在册」机制位（不参加总选/不排班/工资口径不变）；
       鞠婧祎（2026 重新签约转影视部）同时具 hallIdol（连霸殿堂）与 film（影视部）。
       转入影视发展的公司体系艺人（原归「荣誉殿堂」页，v0.14.9 起归入影视部）：
       · 孙珍妮：snh48wiki 档案考据（tmp/research/careers3.json）——六期生，
         2016-03-26 入团（Team HII），「2023 年以后转影视部发展」；
       · 陆婷玉：丝芭影视签约演员（《隐形守护者》《花戎》等），非偶像体系出身，
         多次担任 SNH48 总决选/盛典特邀主持（网络公开报道，无 snh48wiki 档案页）。 */
    { id: "sunzhenni", name: "孙珍妮", team: "HALL", gen: "六期生 · 影视部", join: "2016-03-26", pop: 76, hall: true, film: true, note: "影视部（2023 年起转影视发展）" },
    { id: "lutingyu",  name: "陆婷玉", team: "HALL", gen: "影视部签约演员", pop: 72, hall: true, film: true, note: "丝芭影视签约演员（非偶像体系出身）" },

    /* ---------------- 分团成员（简卡：仅姓名 + 队伍标注，不参与本部玩法） ----------------
       注：游戏中 CGT48 已于 2025 年底停摆（同人设定），名单保留供剧情与重建线引用；
       标注「兼SNH48」的分团主力在各自分团建卡（兼任关系不作重复建卡）。 */

    // ======== BEJ48（北京）：Team B 15 + Team E 14 + 预备生 1 =========
    { id: "b_zhengzhaoxuan", name: "郑照暄", team: "branch", branchTeam: "BEJ48", branchLabel: "BEJ48 TeamB", gen: "B队队长" },
    { id: "b_wangjiaqi",  name: "王佳琪", team: "branch", branchTeam: "BEJ48", branchLabel: "BEJ48 TeamB" },
    { id: "b_baoying",    name: "包楹",   team: "branch", branchTeam: "BEJ48", branchLabel: "BEJ48 TeamB" },
    { id: "b_jinwanying", name: "金宛莹", team: "branch", branchTeam: "BEJ48", branchLabel: "BEJ48 TeamB" },
    { id: "b_danzihan",   name: "单子涵", team: "branch", branchTeam: "BEJ48", branchLabel: "BEJ48 TeamB" },
    { id: "b_zhangmenghui", name: "张梦慧", team: "branch", branchTeam: "BEJ48", branchLabel: "BEJ48 TeamB" },
    { id: "b_huangxuanqi", name: "黄宣绮", team: "branch", branchTeam: "BEJ48", branchLabel: "BEJ48 TeamB" },
    { id: "b_nieyujing",  name: "聂渝景", team: "branch", branchTeam: "BEJ48", branchLabel: "BEJ48 TeamB" },
    { id: "b_zhuyuning",  name: "朱语凝", team: "branch", branchTeam: "BEJ48", branchLabel: "BEJ48 TeamB" },
    { id: "b_zhangyatong", name: "张雅童", team: "branch", branchTeam: "BEJ48", branchLabel: "BEJ48 TeamB" },
    { id: "b_zhuyining",  name: "朱一柠", team: "branch", branchTeam: "BEJ48", branchLabel: "BEJ48 TeamB" },
    { id: "b_wuruisha",   name: "吴睿莎", team: "branch", branchTeam: "BEJ48", branchLabel: "BEJ48 TeamB" },
    { id: "b_wangsiwen",  name: "王思文", team: "branch", branchTeam: "BEJ48", branchLabel: "BEJ48 TeamB" },
    /* 【2026-XX 补挂建卡（用户口径）】李梓源（BEJ48 十七期生 2025-10-05 入团）：
       同批王思文/张雅童/朱语凝均在册，此卡为初始名册建卡遗漏——按用户口径
       「2025.10 入 BEJ48 预备生」补挂，两形态规范走纯番号（分团预备生）卡面；
       joining2025 已有其条目（同批 4 人），不重复挂载入团表 */
    { id: "b_liziyuan",   name: "李梓源", team: "branch", branchTeam: "BEJ48", branchLabel: "BEJ48", gen: "BEJ48 十七期生（2025-10 入团·预备生）", note: "2025-10-05 入团（BEJ48 十七期生·预备生）" },
    { id: "b_wangzhiyi",  name: "王祉依", team: "branch", branchTeam: "BEJ48", branchLabel: "BEJ48 TeamB" },
    { id: "b_chenyi",     name: "陈艺",   team: "branch", branchTeam: "BEJ48", branchLabel: "BEJ48 TeamB" },
    { id: "e_zhuhongrong", name: "朱虹蓉", team: "branch", branchTeam: "BEJ48", branchLabel: "BEJ48 TeamE", gen: "E队队长" },
    { id: "e_zhouxiang",  name: "周湘",   team: "branch", branchTeam: "BEJ48", branchLabel: "BEJ48 TeamE" },
    { id: "e_maxinyu",    name: "马欣宇", team: "branch", branchTeam: "BEJ48", branchLabel: "BEJ48 TeamE" },
    { id: "e_guoxiaoying", name: "郭晓盈", team: "branch", branchTeam: "BEJ48", branchLabel: "BEJ48 TeamE" },
    { id: "e_diaoxinyu",  name: "刁昕妤", team: "branch", branchTeam: "BEJ48", branchLabel: "BEJ48 TeamE" },
    { id: "e_sunjiafu",   name: "孙嘉馥", team: "branch", branchTeam: "BEJ48", branchLabel: "BEJ48 TeamE" },
    { id: "e_yuanhan",    name: "袁涵",   team: "branch", branchTeam: "BEJ48", branchLabel: "BEJ48 TeamE" },
    { id: "e_dingziqin",  name: "丁子钦", team: "branch", branchTeam: "BEJ48", branchLabel: "BEJ48 TeamE" },
    { id: "e_zhuyuetong", name: "朱玥彤", team: "branch", branchTeam: "BEJ48", branchLabel: "BEJ48 TeamE" },
    { id: "e_guoyichen",  name: "郭依晨", team: "branch", branchTeam: "BEJ48", branchLabel: "BEJ48 TeamE" },
    { id: "e_qiaoshiran", name: "乔诗然", team: "branch", branchTeam: "BEJ48", branchLabel: "BEJ48 TeamE" },
    { id: "e_zhangtingting", name: "张婷婷", team: "branch", branchTeam: "BEJ48", branchLabel: "BEJ48 TeamE" },
    { id: "e_wangsiyi",   name: "王思奕", team: "branch", branchTeam: "BEJ48", branchLabel: "BEJ48 TeamE" },
    { id: "e_mamingxuan", name: "马明萱", team: "branch", branchTeam: "BEJ48", branchLabel: "BEJ48 TeamE" },
    { id: "prep_alimire", name: "阿丽米热", team: "branch", branchTeam: "BEJ48", branchLabel: "BEJ48" },

    // ======== GNZ48（广州）：Team G 16 + Team NIII 11 + Team Z 14 + 预备生 12 =========
    { id: "g_zhangqiongyu", name: "张琼予", team: "branch", branchTeam: "GNZ48", branchLabel: "GNZ48 TeamG", gen: "G队队长" },
    { id: "g_wangzixin",  name: "王秭歆", team: "branch", branchTeam: "GNZ48", branchLabel: "GNZ48 TeamG" },
    { id: "g_yangkelu",   name: "杨可璐", team: "branch", branchTeam: "GNZ48", branchLabel: "GNZ48 TeamG" },
    { id: "g_huangchuyin", name: "黄楚茵", team: "branch", branchTeam: "GNZ48", branchLabel: "GNZ48 TeamG" },
    { id: "g_fangqi",     name: "方琪",   team: "branch", branchTeam: "GNZ48", branchLabel: "GNZ48 TeamG" },
    { id: "g_chenshuyu",  name: "陈淑钰", team: "branch", branchTeam: "GNZ48", branchLabel: "GNZ48 TeamG" },
    { id: "g_liuxinyuan", name: "刘欣媛", team: "branch", branchTeam: "GNZ48", branchLabel: "GNZ48 TeamG" },
    { id: "g_linyixi",    name: "林奕希", team: "branch", branchTeam: "GNZ48", branchLabel: "GNZ48 TeamG" },
    { id: "g_linjiayi",   name: "林家谊", team: "branch", branchTeam: "GNZ48", branchLabel: "GNZ48 TeamG" },
    { id: "g_baoyuxin",   name: "鲍雨欣", team: "branch", branchTeam: "GNZ48", branchLabel: "GNZ48 TeamG" },
    { id: "g_leiruiyan",  name: "雷瑞妍", team: "branch", branchTeam: "GNZ48", branchLabel: "GNZ48 TeamG" },
    { id: "g_tangguo",    name: "唐果",   team: "branch", branchTeam: "GNZ48", branchLabel: "GNZ48 TeamG" },
    { id: "g_zhulina",    name: "朱丽娜", team: "branch", branchTeam: "GNZ48", branchLabel: "GNZ48 TeamG" },
    { id: "g_linentong",  name: "林恩同", team: "branch", branchTeam: "GNZ48", branchLabel: "GNZ48 TeamG" },
    { id: "g_kongyuan",   name: "孔渊",   team: "branch", branchTeam: "GNZ48", branchLabel: "GNZ48 TeamG" },
    { id: "g_liangjiao",  name: "梁娇",   team: "branch", branchTeam: "GNZ48", branchLabel: "GNZ48 TeamG" },
    { id: "n_xiangyujing", name: "项宇婧", team: "branch", branchTeam: "GNZ48", branchLabel: "GNZ48 TeamNIII", gen: "NIII队长" },
    { id: "n_xuzhengziying", name: "徐郑子滢", team: "branch", branchTeam: "GNZ48", branchLabel: "GNZ48 TeamNIII" },
    { id: "n_shizhujun",  name: "石竹君", team: "branch", branchTeam: "GNZ48", branchLabel: "GNZ48 TeamNIII" },
    { id: "n_lvsiqui",    name: "吕思琪", team: "branch", branchTeam: "GNZ48", branchLabel: "GNZ48 TeamNIII" },
    { id: "n_wangyuchen", name: "王语晨", team: "branch", branchTeam: "GNZ48", branchLabel: "GNZ48 TeamNIII" },
    { id: "n_wangjun",    name: "王珺",   team: "branch", branchTeam: "GNZ48", branchLabel: "GNZ48 TeamNIII" },
    { id: "n_xiexiaoqian", name: "谢晓倩", team: "branch", branchTeam: "GNZ48", branchLabel: "GNZ48 TeamNIII" },
    { id: "n_liyongwei",  name: "李咏薇", team: "branch", branchTeam: "GNZ48", branchLabel: "GNZ48 TeamNIII" },
    { id: "n_xuhanjing",  name: "许涵婧", team: "branch", branchTeam: "GNZ48", branchLabel: "GNZ48 TeamNIII" },
    { id: "n_zhaowenfeng", name: "赵文凤", team: "branch", branchTeam: "GNZ48", branchLabel: "GNZ48 TeamNIII" },
    { id: "n_baijiayuan", name: "白佳媛", team: "branch", branchTeam: "GNZ48", branchLabel: "GNZ48 TeamNIII" },
    { id: "z_longyirui",  name: "龙亦瑞", team: "branch", branchTeam: "GNZ48", branchLabel: "GNZ48 TeamZ", gen: "Z队队长" },
    { id: "z_zhuyixin",   name: "朱怡欣", team: "branch", branchTeam: "GNZ48", branchLabel: "GNZ48 TeamZ" },
    { id: "z_yangyuanyuan", name: "杨媛媛", team: "branch", branchTeam: "GNZ48", branchLabel: "GNZ48 TeamZ" },
    { id: "z_yeshuqi",    name: "叶舒淇", team: "branch", branchTeam: "GNZ48", branchLabel: "GNZ48 TeamZ" },
    { id: "z_xuchuwen",   name: "徐楚雯", team: "branch", branchTeam: "GNZ48", branchLabel: "GNZ48 TeamZ" },
    { id: "z_maxinyue",   name: "马昕玥", team: "branch", branchTeam: "GNZ48", branchLabel: "GNZ48 TeamZ" },
    { id: "z_chenshanling", name: "陈珊玲", team: "branch", branchTeam: "GNZ48", branchLabel: "GNZ48 TeamZ" },
    { id: "z_dingjiaxin", name: "丁嘉欣", team: "branch", branchTeam: "GNZ48", branchLabel: "GNZ48 TeamZ" },
    { id: "z_jiaoyue",    name: "焦玥",   team: "branch", branchTeam: "GNZ48", branchLabel: "GNZ48 TeamZ" },
    { id: "z_chengge",    name: "程戈",   team: "branch", branchTeam: "GNZ48", branchLabel: "GNZ48 TeamZ" },
    { id: "z_xuyongyi",   name: "许泳怡", team: "branch", branchTeam: "GNZ48", branchLabel: "GNZ48 TeamZ" },
    { id: "z_luohanyue",  name: "罗寒月", team: "branch", branchTeam: "GNZ48", branchLabel: "GNZ48 TeamZ" },
    { id: "z_liangqiao",  name: "梁乔",   team: "branch", branchTeam: "GNZ48", branchLabel: "GNZ48 TeamZ" },
    { id: "z_yeyingyu",   name: "叶溁语", team: "branch", branchTeam: "GNZ48", branchLabel: "GNZ48 TeamZ" },
    { id: "gp_zhangjiayi", name: "张佳仪", team: "branch", branchTeam: "GNZ48", branchLabel: "GNZ48" },
    { id: "gp_wanfangyuan", name: "万芳源", team: "branch", branchTeam: "GNZ48", branchLabel: "GNZ48" },
    { id: "gp_xielinrong", name: "谢林容", team: "branch", branchTeam: "GNZ48", branchLabel: "GNZ48" },
    { id: "gp_chenshiying", name: "陈诗莹", team: "branch", branchTeam: "GNZ48", branchLabel: "GNZ48" },
    { id: "gp_dingzhen",  name: "丁甄奥果", team: "branch", branchTeam: "GNZ48", branchLabel: "GNZ48" },
    { id: "gp_hanzixuan", name: "韩梓轩", team: "branch", branchTeam: "GNZ48", branchLabel: "GNZ48" },
    { id: "gp_lijiamin",  name: "李家敏", team: "branch", branchTeam: "GNZ48", branchLabel: "GNZ48" },
    { id: "gp_liuliuqian", name: "刘柳茜", team: "branch", branchTeam: "GNZ48", branchLabel: "GNZ48" },
    { id: "gp_weishiqi",  name: "魏诗绮", team: "branch", branchTeam: "GNZ48", branchLabel: "GNZ48" },
    { id: "gp_wangzixuan", name: "王紫萱", team: "branch", branchTeam: "GNZ48", branchLabel: "GNZ48" },
    { id: "gp_zengyusi",  name: "曾雨思", team: "branch", branchTeam: "GNZ48", branchLabel: "GNZ48" },
    { id: "gp_wangziyuan", name: "王紫媛", team: "branch", branchTeam: "GNZ48", branchLabel: "GNZ48" },

    // ======== CKG48（重庆）：Team C 14 + Team K 17 + 预备生 8 =========
    { id: "c_liangjingjin", name: "梁晶金", team: "branch", branchTeam: "CKG48", branchLabel: "CKG48 TeamC" },
    { id: "c_wangjiayu",  name: "王嘉瑜", team: "branch", branchTeam: "CKG48", branchLabel: "CKG48 TeamC" },
    { id: "c_leiyuxiao",  name: "雷宇霄", team: "branch", branchTeam: "CKG48", branchLabel: "CKG48 TeamC" },
    { id: "c_zhuruiyuan", name: "朱瑞缘", team: "branch", branchTeam: "CKG48", branchLabel: "CKG48 TeamC" },
    { id: "c_tanjingwen", name: "谭景文", team: "branch", branchTeam: "CKG48", branchLabel: "CKG48 TeamC" },
    { id: "c_chenxiaoyang", name: "陈萧扬", team: "branch", branchTeam: "CKG48", branchLabel: "CKG48 TeamC" },
    { id: "c_lindanlei",  name: "林丹蕾", team: "branch", branchTeam: "CKG48", branchLabel: "CKG48 TeamC" },
    { id: "c_yaojinjie",  name: "姚锦杰", team: "branch", branchTeam: "CKG48", branchLabel: "CKG48 TeamC" },
    { id: "c_zhuwenlu",   name: "朱文露", team: "branch", branchTeam: "CKG48", branchLabel: "CKG48 TeamC" },
    { id: "c_haoruxin",   name: "郝茹馨", team: "branch", branchTeam: "CKG48", branchLabel: "CKG48 TeamC" },
    { id: "c_wangsiyu",   name: "王思予", team: "branch", branchTeam: "CKG48", branchLabel: "CKG48 TeamC" },
    { id: "c_xuqinnan",   name: "徐沁楠", team: "branch", branchTeam: "CKG48", branchLabel: "CKG48 TeamC" },
    { id: "c_fumeishan",  name: "付美善", team: "branch", branchTeam: "CKG48", branchLabel: "CKG48 TeamC" },
    { id: "c_luojiezhen", name: "罗婕桢", team: "branch", branchTeam: "CKG48", branchLabel: "CKG48 TeamC" },
    { id: "k_wuzhiyue",   name: "吴志越", team: "branch", branchTeam: "CKG48", branchLabel: "CKG48 TeamK" },
    { id: "k_gejunyan",   name: "葛俊言", team: "branch", branchTeam: "CKG48", branchLabel: "CKG48 TeamK" },
    { id: "k_hexinman",   name: "何馨曼", team: "branch", branchTeam: "CKG48", branchLabel: "CKG48 TeamK" },
    { id: "k_zhangweiyi", name: "张伟依", team: "branch", branchTeam: "CKG48", branchLabel: "CKG48 TeamK" },
    { id: "k_zhangsiyan", name: "张思妍", team: "branch", branchTeam: "CKG48", branchLabel: "CKG48 TeamK" },
    { id: "k_hudan",      name: "胡丹",   team: "branch", branchTeam: "CKG48", branchLabel: "CKG48 TeamK" },
    { id: "k_lumeiting",  name: "卢美廷", team: "branch", branchTeam: "CKG48", branchLabel: "CKG48 TeamK" },
    { id: "k_liuxingyu",  name: "刘星雨", team: "branch", branchTeam: "CKG48", branchLabel: "CKG48 TeamK" },
    { id: "k_maxingyue",  name: "马星月", team: "branch", branchTeam: "CKG48", branchLabel: "CKG48 TeamK" },
    { id: "k_zhanglili",  name: "张莉莉", team: "branch", branchTeam: "CKG48", branchLabel: "CKG48 TeamK" },
    { id: "k_zhangyongye", name: "张咏烨", team: "branch", branchTeam: "CKG48", branchLabel: "CKG48 TeamK" },
    { id: "k_husiying",   name: "胡思颖", team: "branch", branchTeam: "CKG48", branchLabel: "CKG48 TeamK" },
    { id: "k_yuanxican",  name: "袁希璨", team: "branch", branchTeam: "CKG48", branchLabel: "CKG48 TeamK" },
    { id: "k_chenziyue",  name: "陈子悦", team: "branch", branchTeam: "CKG48", branchLabel: "CKG48 TeamK" },
    { id: "k_yangtianling", name: "杨添淩", team: "branch", branchTeam: "CKG48", branchLabel: "CKG48 TeamK" },
    { id: "k_chenyunjia", name: "陈韵佳", team: "branch", branchTeam: "CKG48", branchLabel: "CKG48 TeamK" },
    { id: "k_zhuosijia",  name: "卓思佳", team: "branch", branchTeam: "CKG48", branchLabel: "CKG48 TeamK" },
    { id: "kp_huangmengxi", name: "黄孟浠", team: "branch", branchTeam: "CKG48", branchLabel: "CKG48" },
    { id: "kp_heshiyu",   name: "何诗雨", team: "branch", branchTeam: "CKG48", branchLabel: "CKG48" },
    { id: "kp_liaoyuhan", name: "廖雨涵", team: "branch", branchTeam: "CKG48", branchLabel: "CKG48" },
    { id: "kp_wangzhennan", name: "王振楠", team: "branch", branchTeam: "CKG48", branchLabel: "CKG48" },
    { id: "kp_yuqiguo",   name: "余茜果", team: "branch", branchTeam: "CKG48", branchLabel: "CKG48" },
    { id: "kp_zhouyuhan", name: "周雨涵", team: "branch", branchTeam: "CKG48", branchLabel: "CKG48" },
    { id: "kp_liuyingying", name: "刘莹莹", team: "branch", branchTeam: "CKG48", branchLabel: "CKG48" },
    { id: "kp_haobingyuan", name: "郝冰圆", team: "branch", branchTeam: "CKG48", branchLabel: "CKG48" },

    // ======== CGT48（成都）：游戏中 2025 年底停摆待重建（同人设定） ========
    // Team CⅡ 15 + Team GⅡ 11 + 预备生 11（CGT48 建制口径：Team CⅡ/Team GⅡ/预备生，用户口径 2026-XX 批次全游统一）
    { id: "cii_guozhaoyuan", name: "郭兆媛", team: "branch", branchTeam: "CGT48", branchLabel: "CGT48 TeamCⅡ" },
    { id: "cii_xiaying",  name: "夏莹",   team: "branch", branchTeam: "CGT48", branchLabel: "CGT48 TeamCⅡ" },
    { id: "cii_xuyalan",  name: "许雅兰", team: "branch", branchTeam: "CGT48", branchLabel: "CGT48 TeamCⅡ" },
    { id: "cii_helinyan", name: "何林燕", team: "branch", branchTeam: "CGT48", branchLabel: "CGT48 TeamCⅡ" },
    { id: "cii_meisihua", name: "梅思华", team: "branch", branchTeam: "CGT48", branchLabel: "CGT48 TeamCⅡ" },
    { id: "cii_huangwei", name: "黄蔚",   team: "branch", branchTeam: "CGT48", branchLabel: "CGT48 TeamCⅡ" },
    { id: "cii_tansihui", name: "谭思慧", team: "branch", branchTeam: "CGT48", branchLabel: "CGT48 TeamCⅡ" },
    { id: "cii_songxiaolu", name: "宋筱璐", team: "branch", branchTeam: "CGT48", branchLabel: "CGT48 TeamCⅡ" },
    { id: "cii_zhoushiru", name: "周是汝", team: "branch", branchTeam: "CGT48", branchLabel: "CGT48 TeamCⅡ" },
    { id: "cii_qinludan", name: "秦露丹", team: "branch", branchTeam: "CGT48", branchLabel: "CGT48 TeamCⅡ" },
    { id: "cii_shenyuxin", name: "申雨鑫", team: "branch", branchTeam: "CGT48", branchLabel: "CGT48 TeamCⅡ" },
    { id: "cii_huangyi",  name: "黄逸",   team: "branch", branchTeam: "CGT48", branchLabel: "CGT48 TeamCⅡ" },
    { id: "cii_qiulijia", name: "邱刘佳", team: "branch", branchTeam: "CGT48", branchLabel: "CGT48 TeamCⅡ" },
    { id: "cii_xuyuqing", name: "徐钰清", team: "branch", branchTeam: "CGT48", branchLabel: "CGT48 TeamCⅡ" },
    { id: "cii_zhangyuduo", name: "张羽多", team: "branch", branchTeam: "CGT48", branchLabel: "CGT48 TeamCⅡ" },
    { id: "gii_hecaixian", name: "何蔡娴", team: "branch", branchTeam: "CGT48", branchLabel: "CGT48 TeamGⅡ", gen: "GⅡ队长" },
    { id: "gii_xuyuhan",  name: "徐钰涵", team: "branch", branchTeam: "CGT48", branchLabel: "CGT48 TeamGⅡ" },
    { id: "gii_liqiuyue", name: "李秋月", team: "branch", branchTeam: "CGT48", branchLabel: "CGT48 TeamGⅡ" },
    { id: "gii_linhaiying", name: "林海盈", team: "branch", branchTeam: "CGT48", branchLabel: "CGT48 TeamGⅡ" },
    { id: "gii_wangyi",   name: "王依",   team: "branch", branchTeam: "CGT48", branchLabel: "CGT48 TeamGⅡ" },
    { id: "gii_chengbaoyu", name: "程宝玉", team: "branch", branchTeam: "CGT48", branchLabel: "CGT48 TeamGⅡ" },
    { id: "gii_qilingquan", name: "齐灵泉", team: "branch", branchTeam: "CGT48", branchLabel: "CGT48 TeamGⅡ" },
    { id: "gii_wangyilin", name: "王艺霖", team: "branch", branchTeam: "CGT48", branchLabel: "CGT48 TeamGⅡ" },
    { id: "gii_yuanzijie", name: "袁艺洁", team: "branch", branchTeam: "CGT48", branchLabel: "CGT48 TeamGⅡ" },
    { id: "gii_tanyonghang", name: "谭勇航", team: "branch", branchTeam: "CGT48", branchLabel: "CGT48 TeamGⅡ" },
    { id: "gii_leixiangju", name: "雷相菊", team: "branch", branchTeam: "CGT48", branchLabel: "CGT48 TeamGⅡ" },
    { id: "cgp_gengyujia", name: "耿钰嘉", team: "branch", branchTeam: "CGT48", branchLabel: "CGT48" },
    { id: "cgp_zhangling", name: "张伶",  team: "branch", branchTeam: "CGT48", branchLabel: "CGT48" },
    { id: "cgp_lijiaqi",  name: "李嘉琪", team: "branch", branchTeam: "CGT48", branchLabel: "CGT48" },
    { id: "cgp_wangjingyu", name: "王靖雨", team: "branch", branchTeam: "CGT48", branchLabel: "CGT48" },
    { id: "cgp_wangyiQi", name: "王艺淇", team: "branch", branchTeam: "CGT48", branchLabel: "CGT48" },
    { id: "cgp_xiongsiuqing", name: "熊玊清", team: "branch", branchTeam: "CGT48", branchLabel: "CGT48" },
    { id: "cgp_zhengjianan", name: "郑佳男", team: "branch", branchTeam: "CGT48", branchLabel: "CGT48" },
    { id: "cgp_zhangyuxin", name: "张于馨", team: "branch", branchTeam: "CGT48", branchLabel: "CGT48" },
    { id: "cgp_wangxiangyi", name: "王相懿", team: "branch", branchTeam: "CGT48", branchLabel: "CGT48" },
    { id: "cgp_wangxiaomeng", name: "王小萌", team: "branch", branchTeam: "CGT48", branchLabel: "CGT48" },
    { id: "cgp_wuhuayi",  name: "吴婳祎", team: "branch", branchTeam: "CGT48", branchLabel: "CGT48" },
  ],

  /* ---------------- 2026 年内新入团（引擎按月加入名单） ----------------
     【按用户口径挂载（2026-XX 对话批次，精确到日）】二十四期生为既有挂载；本批补全：
     GNZ48 二十期生 6 人（2月）/ BEJ48 十八期生 6 人（4月）/ CGT48 六期生 4 人（5月）/
     CGT48 七期生 12 人（9月）/ GNZ48 二十一期生 11 人（9月）/ BEJ48 十九期生 8 人（9月）。
     【CGT48 批次特殊处理（用户口径）】CGT48 六/七期生不在 monthStart ① 常规落地，
     由 engine.mountCgt26Join 统一收口：重建线（st.cgt.open 重启首演后）按批次月序
     追补建 CGT48 分团预备生简卡；解散线（st.cgt.closed，用户口径「CGT48成员落GNZ48」）
     按批次月落 GNZ48 分团预备生简卡（note「CGT48解散转挂」）；重建进行中不入册，
     年末仍未重启则转 GNZ48 委培（同 2023 年口径）。
     【BEJ48 十九期生批次人数存疑】用户口径标 9 人但仅列 8 名（范小天、刘雨硕、
     刘卓尔、李祉瑶、武佳凝、王馨怡、张旭、张怡璐）——按 8 人挂载，
     缺失第 9 人待用户补充（宁缺毋滥）。
     【重名核查】57 个新名字与 2026 名册（data_members_2026.js）查无重名；
     二十四期生李沁洁备注「与GNZ48李沁洁同名的另一人」为预防性说明，
     2026 名册查无 GNZ48 李沁洁卡，去重不会误拦。
     【汇总】全年 66 人：GNZ48 二十期 6 + BEJ48 十八期 6 + 本部二十四期 9 +
     CGT48 六期 4（特殊处理）+ CGT48 七期 12（特殊处理）+ GNZ48 二十一期 11 +
     BEJ48 十九期 8 + 本部二十五期 10（2026-10，按用户口径挂载·月份精度入团日期待补充）。 */
  joining2026: [
    /* —— 2月：GNZ48 二十期生（2026-02-08，6 人） —— */
    { month: 2, name: "赵子涵", branchTeam: "GNZ48", gen: "GNZ48 二十期生", join: "2026-02-08" },
    { month: 2, name: "张臻",   branchTeam: "GNZ48", gen: "GNZ48 二十期生", join: "2026-02-08" },
    { month: 2, name: "李想",   branchTeam: "GNZ48", gen: "GNZ48 二十期生", join: "2026-02-08" },
    { month: 2, name: "孔美迪", branchTeam: "GNZ48", gen: "GNZ48 二十期生", join: "2026-02-08" },
    { month: 2, name: "韩鑫缘", branchTeam: "GNZ48", gen: "GNZ48 二十期生", join: "2026-02-08" },
    { month: 2, name: "冯玉雯", branchTeam: "GNZ48", gen: "GNZ48 二十期生", join: "2026-02-08" },
    /* —— 4月：BEJ48 十八期生（2026-04-04，6 人） —— */
    { month: 4, name: "郑依依", branchTeam: "BEJ48", gen: "BEJ48 十八期生", join: "2026-04-04" },
    { month: 4, name: "张宸",   branchTeam: "BEJ48", gen: "BEJ48 十八期生", join: "2026-04-04" },
    { month: 4, name: "应立婷", branchTeam: "BEJ48", gen: "BEJ48 十八期生", join: "2026-04-04" },
    { month: 4, name: "王天娇", branchTeam: "BEJ48", gen: "BEJ48 十八期生", join: "2026-04-04" },
    { month: 4, name: "温舒涵", branchTeam: "BEJ48", gen: "BEJ48 十八期生", join: "2026-04-04" },
    { month: 4, name: "郭庆恩", branchTeam: "BEJ48", gen: "BEJ48 十八期生", join: "2026-04-04" },
    /* —— 5月：SNH48 二十四期生（2026-05-01，9 人，既有挂载）+ CGT48 六期生
       （2026-05-03，4 人，特殊处理） —— */
    { month: 5, name: "秦箐忆", team: "PREP", gen: "二十四期生", join: "2026-05-01" },
    { month: 5, name: "臧文萱", team: "PREP", gen: "二十四期生", join: "2026-05-01" },
    { month: 5, name: "刘钇霏", team: "PREP", gen: "二十四期生", join: "2026-05-01" },
    { month: 5, name: "黄子珊", team: "PREP", gen: "二十四期生", join: "2026-05-01" },
    { month: 5, name: "丁小凡", team: "PREP", gen: "二十四期生", join: "2026-05-01" },
    { month: 5, name: "杨宝君", team: "PREP", gen: "二十四期生", join: "2026-05-01" },
    { month: 5, name: "李沁洁", team: "PREP", gen: "二十四期生", join: "2026-05-01", note: "与GNZ48李沁洁同名的另一人" },
    { month: 5, name: "吉雅楠", team: "PREP", gen: "二十四期生", join: "2026-05-01" },
    { month: 5, name: "何绮多", team: "PREP", gen: "二十四期生", join: "2026-05-01" },
    /* CGT48 六期生：重启线 cgt.open 后入册 / 解散线落 GNZ48（见表头注释） */
    { month: 5, name: "张雁婷", branchTeam: "CGT48", gen: "CGT48 六期生", join: "2026-05-03" },
    { month: 5, name: "赵汇妤", branchTeam: "CGT48", gen: "CGT48 六期生", join: "2026-05-03" },
    { month: 5, name: "张慈柔", branchTeam: "CGT48", gen: "CGT48 六期生", join: "2026-05-03" },
    { month: 5, name: "吴曦芮", branchTeam: "CGT48", gen: "CGT48 六期生", join: "2026-05-03" },
    /* —— 9月：CGT48 七期生（2026-09-12，12 人，特殊处理）+ GNZ48 二十一期生
       （2026-09-18，11 人）+ BEJ48 十九期生（2026-09-26，8 人，口径标 9 人缺 1 待补） —— */
    { month: 9, name: "蔡佩宸", branchTeam: "CGT48", gen: "CGT48 七期生", join: "2026-09-12" },
    { month: 9, name: "陈雪妍", branchTeam: "CGT48", gen: "CGT48 七期生", join: "2026-09-12" },
    { month: 9, name: "高昕睿", branchTeam: "CGT48", gen: "CGT48 七期生", join: "2026-09-12" },
    { month: 9, name: "李佳毅", branchTeam: "CGT48", gen: "CGT48 七期生", join: "2026-09-12" },
    { month: 9, name: "李璇",   branchTeam: "CGT48", gen: "CGT48 七期生", join: "2026-09-12" },
    { month: 9, name: "李玉晴", branchTeam: "CGT48", gen: "CGT48 七期生", join: "2026-09-12" },
    { month: 9, name: "梁雲朝", branchTeam: "CGT48", gen: "CGT48 七期生", join: "2026-09-12" },
    { month: 9, name: "孟祥祥", branchTeam: "CGT48", gen: "CGT48 七期生", join: "2026-09-12" },
    { month: 9, name: "谭慕灵", branchTeam: "CGT48", gen: "CGT48 七期生", join: "2026-09-12" },
    { month: 9, name: "王梓琰", branchTeam: "CGT48", gen: "CGT48 七期生", join: "2026-09-12" },
    { month: 9, name: "张林雪", branchTeam: "CGT48", gen: "CGT48 七期生", join: "2026-09-12" },
    { month: 9, name: "张婷",   branchTeam: "CGT48", gen: "CGT48 七期生", join: "2026-09-12" },
    { month: 9, name: "陈柯睿", branchTeam: "GNZ48", gen: "GNZ48 二十一期生", join: "2026-09-18" },
    { month: 9, name: "贺宇晨", branchTeam: "GNZ48", gen: "GNZ48 二十一期生", join: "2026-09-18" },
    { month: 9, name: "何颖莹", branchTeam: "GNZ48", gen: "GNZ48 二十一期生", join: "2026-09-18" },
    { month: 9, name: "贾佳慧", branchTeam: "GNZ48", gen: "GNZ48 二十一期生", join: "2026-09-18" },
    { month: 9, name: "罗晶",   branchTeam: "GNZ48", gen: "GNZ48 二十一期生", join: "2026-09-18" },
    { month: 9, name: "李若竹", branchTeam: "GNZ48", gen: "GNZ48 二十一期生", join: "2026-09-18" },
    { month: 9, name: "刘媛媛", branchTeam: "GNZ48", gen: "GNZ48 二十一期生", join: "2026-09-18" },
    { month: 9, name: "陶佳妮", branchTeam: "GNZ48", gen: "GNZ48 二十一期生", join: "2026-09-18" },
    { month: 9, name: "王唯祎", branchTeam: "GNZ48", gen: "GNZ48 二十一期生", join: "2026-09-18" },
    { month: 9, name: "向吴怡轩", branchTeam: "GNZ48", gen: "GNZ48 二十一期生", join: "2026-09-18" },
    { month: 9, name: "周文迪", branchTeam: "GNZ48", gen: "GNZ48 二十一期生", join: "2026-09-18" },
    { month: 9, name: "范小天", branchTeam: "BEJ48", gen: "BEJ48 十九期生", join: "2026-09-26" },
    { month: 9, name: "刘雨硕", branchTeam: "BEJ48", gen: "BEJ48 十九期生", join: "2026-09-26" },
    { month: 9, name: "刘卓尔", branchTeam: "BEJ48", gen: "BEJ48 十九期生", join: "2026-09-26" },
    { month: 9, name: "李祉瑶", branchTeam: "BEJ48", gen: "BEJ48 十九期生", join: "2026-09-26" },
    { month: 9, name: "武佳凝", branchTeam: "BEJ48", gen: "BEJ48 十九期生", join: "2026-09-26" },
    { month: 9, name: "王馨怡", branchTeam: "BEJ48", gen: "BEJ48 十九期生", join: "2026-09-26" },
    { month: 9, name: "张旭",   branchTeam: "BEJ48", gen: "BEJ48 十九期生", join: "2026-09-26" },
    { month: 9, name: "张怡璐", branchTeam: "BEJ48", gen: "BEJ48 十九期生", join: "2026-09-26" },
    /* —— 10月：SNH48 二十五期生（2026-10，10 人，按用户口径挂载·月份精度入团日期待补充）
       【杨思怡不在本表（用户口径 2026-12-26）】6月事件 m6_26_ysy（tag ysy26）拍板 debut
       才随本批入册（engine monthStart 追补钩子建卡：pop 略高〔黑流量〕·与同批关系-6·
       birth 虚构 2008-05 待考据更正）；cancel/未决策则永不出道——防 fast/直开线路
       无决策也建卡，故不落静态表。 —— */
    { month: 10, name: "国嘉睿",   team: "PREP", gen: "二十五期生", join: "2026-10" },
    { month: 10, name: "姜佳玉格", team: "PREP", gen: "二十五期生", join: "2026-10" },
    { month: 10, name: "姜又荣",   team: "PREP", gen: "二十五期生", join: "2026-10" },
    { month: 10, name: "李茵茵",   team: "PREP", gen: "二十五期生", join: "2026-10" },
    { month: 10, name: "刘珈希",   team: "PREP", gen: "二十五期生", join: "2026-10" },
    { month: 10, name: "任亿宸",   team: "PREP", gen: "二十五期生", join: "2026-10" },
    { month: 10, name: "孙瑾",     team: "PREP", gen: "二十五期生", join: "2026-10" },
    { month: 10, name: "吴妮珊",   team: "PREP", gen: "二十五期生", join: "2026-10" },
    { month: 10, name: "周司燚",   team: "PREP", gen: "二十五期生", join: "2026-10" },
    { month: 10, name: "朱迅",     team: "PREP", gen: "二十五期生", join: "2026-10" },
  ],

  /* ---------------- 2026 年史实离团（引擎按月生效，同 2021~2025 离团表格式） ----------------
     【按用户口径挂载（2026-XX 对话批次，月份精度）】全年 46 人：通用离团 39 直落 left +
     名册精简 7（note 含「成员精简」→ layoff21 机制：动态分配+补偿拍板，同 2021~2025
     口径；2026 年内特则全部由玩家拍板）。
     【2026 线接线说明】monthStart ② 离团链 era 2026 分支原为空（注释称退出走末位
     淘汰）——本表挂载后改为读取 DATA2026.leaving2026；末位淘汰事件与史实离团并存
     （末位淘汰由玩家裁决，史实离团按月直落，两者互不干扰）。
     【CGT48 条目不限定 branchTeam】CGT48 出身成员（张羽多/邱刘佳/雷相菊/黄逸/袁艺洁/
     梅思华/申雨鑫/吴曦芮/梁雲朝等）的建卡路线分叉（重建线=CGT48 卡 / 解散线=GNZ48
     转挂卡），按名匹配即可命中，不写死 branchTeam；表内 note 的分团括注仅供展示，
     不参与命中限定（同名双卡风险：2026 全年名单查无重名，安全）。
     【年内入团即离团】李想（GNZ48 二十期生 2 月入 8 月离）/ 吴曦芮（CGT48 六期生
     5 月入 9 月离）/ 刘卓尔（BEJ48 十九期生 9 月入 11 月离）/ 梁雲朝（CGT48 七期生
     9 月入 11 月离）——monthStart ① 建卡在②离团前同月时序安全；fast 通道同月先入后离。
     【已补挂·李梓源】2026.4 名册精简口径含李梓源——此前 2026 初始名册查无此卡
     （同批 BEJ48 十七期生王思文/张雅童/朱语凝均在册，属建卡遗漏）；已按用户口径
     补挂建卡（BEJ48 十七期生 2025-10-05 入团·BEJ48 预备生，见 DATA2026.members
     b_liziyuan 卡），2026.4 精简离团正常命中。 */
  leaving2026: [
    /* —— 通用离团（39 人，直落 left） —— */
    { month: 2,  name: "陈诗莹", date: "2026-02", type: "离团", story: false, note: "通用离团（GNZ48）" },
    { month: 2,  name: "罗婕桢", date: "2026-02", type: "离团", story: false, note: "通用离团（CKG48）" },
    { month: 2,  name: "张羽多", date: "2026-02", type: "离团", story: false, note: "通用离团（CGT48）" },
    { month: 2,  name: "徐钰清", date: "2026-02", type: "离团", story: false, note: "通用离团（CGT48）" },
    { month: 3,  name: "陈艺",   date: "2026-03", type: "离团", story: false, note: "通用离团（BEJ48）" },
    { month: 3,  name: "邱刘佳", date: "2026-03", type: "离团", story: false, note: "通用离团（CGT48）" },
    { month: 3,  name: "梁乔",   date: "2026-03", type: "离团", story: false, note: "通用离团（GNZ48）" },
    { month: 3,  name: "梁娇",   date: "2026-03", type: "离团", story: false, note: "通用离团（GNZ48）" },
    { month: 3,  name: "付美善", date: "2026-03", type: "离团", story: false, note: "通用离团（CKG48）" },
    { month: 3,  name: "卓思佳", date: "2026-03", type: "离团", story: false, note: "通用离团（CKG48）" },
    { month: 3,  name: "孙语姗", date: "2026-03", type: "离团", story: false, note: "通用离团（BEJ48 一期）" },
    { month: 3,  name: "马明萱", date: "2026-03", type: "离团", story: false, note: "通用离团（BEJ48）" },
    { month: 4,  name: "王思奕", date: "2026-04", type: "离团", story: false, note: "通用离团（BEJ48）" },
    { month: 4,  name: "孔渊",   date: "2026-04", type: "离团", story: false, note: "通用离团（GNZ48）" },
    { month: 4,  name: "林恩同", date: "2026-04", type: "离团", story: false, note: "通用离团（GNZ48）" },
    { month: 4,  name: "陈韵佳", date: "2026-04", type: "离团", story: false, note: "通用离团（CKG48）" },
    { month: 5,  name: "陈雨孜", date: "2026-05", type: "离团", story: false, note: "通用离团（十二期生）" },
    { month: 5,  name: "王祉依", date: "2026-05", type: "离团", story: false, note: "通用离团（BEJ48）" },
    { month: 5,  name: "郑照暄", date: "2026-05", type: "离团", story: false, note: "通用离团（BEJ48 TeamB 队长）" },
    { month: 5,  name: "徐沁楠", date: "2026-05", type: "离团", story: false, note: "通用离团（CKG48）" },
    { month: 5,  name: "吴睿莎", date: "2026-05", type: "离团", story: false, note: "通用离团（BEJ48）" },
    { month: 6,  name: "卢天惠", date: "2026-06", type: "离团", story: false, note: "通用离团（SHY48 一期）" },
    { month: 7,  name: "雷相菊", date: "2026-07", type: "离团", story: false, note: "通用离团（CGT48）" },
    { month: 7,  name: "黄逸",   date: "2026-07", type: "离团", story: false, note: "通用离团（CGT48）" },
    { month: 7,  name: "王思予", date: "2026-07", type: "离团", story: false, note: "通用离团（CKG48）" },
    { month: 7,  name: "郝茹馨", date: "2026-07", type: "离团", story: false, note: "通用离团（CKG48）" },
    { month: 7,  name: "刘欣媛", date: "2026-07", type: "离团", story: false, note: "通用离团（GNZ48）" },
    { month: 8,  name: "朱一柠", date: "2026-08", type: "离团", story: false, note: "通用离团（BEJ48）" },
    { month: 8,  name: "叶舒淇", date: "2026-08", type: "离团", story: false, note: "通用离团（GNZ48）" },
    { month: 8,  name: "徐楚雯", date: "2026-08", type: "离团", story: false, note: "通用离团（GNZ48）" },
    { month: 8,  name: "袁艺洁", date: "2026-08", type: "离团", story: false, note: "通用离团（CGT48）" },
    { month: 8,  name: "梅思华", date: "2026-08", type: "离团", story: false, note: "通用离团（CGT48）" },
    { month: 8,  name: "申雨鑫", date: "2026-08", type: "离团", story: false, note: "通用离团（CGT48）" },
    { month: 9,  name: "金宛莹", date: "2026-09", type: "离团", story: false, note: "通用离团（BEJ48）" },
    { month: 9,  name: "包楹",   date: "2026-09", type: "离团", story: false, note: "通用离团（BEJ48）" },
    { month: 9,  name: "杨添淩", date: "2026-09", type: "离团", story: false, note: "通用离团（CKG48）" },
    { month: 9,  name: "单子涵", date: "2026-09", type: "离团", story: false, note: "通用离团（BEJ48）" },
    { month: 10, name: "朱文露", date: "2026-10", type: "离团", story: false, note: "通用离团（CKG48）" },
    { month: 11, name: "雷瑞妍", date: "2026-11", type: "离团", story: false, note: "通用离团（GNZ48）" },
    /* —— 名册精简（7 人，note 含「成员精简」→ layoff21 机制：动态分配+补偿拍板；
        李想/吴曦芮/刘卓尔/梁雲朝为年内入团即离团） —— */
    { month: 4,  name: "李梓源", date: "2026-04", type: "离团", story: false, note: "成员精简（BEJ48 十七期生·2025-10 入团预备生）" },
    { month: 5,  name: "王思文", date: "2026-05", type: "离团", story: false, note: "成员精简（BEJ48）" },
    { month: 8,  name: "李想",   date: "2026-08", type: "离团", story: false, note: "成员精简（GNZ48 二十期生·年内入团）" },
    { month: 9,  name: "张雅童", date: "2026-09", type: "离团", story: false, note: "成员精简（BEJ48）" },
    { month: 9,  name: "吴曦芮", date: "2026-09", type: "离团", story: false, note: "成员精简（CGT48 六期生·年内入团）" },
    { month: 11, name: "刘卓尔", date: "2026-11", type: "离团", story: false, note: "成员精简（BEJ48 十九期生·年内入团）" },
    { month: 11, name: "梁雲朝", date: "2026-11", type: "离团", story: false, note: "成员精简（CGT48 七期生·年内入团）" },
  ],

  /* ---------------- 2027 年人员变动（2027「大河新篇」线） ----------------
     【同人虚构说明】2027 年为未来年份，官方名单尚未公布——二十六期生 6 人为
     【同人虚构人物】（成员卡备注已标注，现实无对应）；
     官方名单公布后可整表替换为史实数据（joining2026 同款格式 month/name/team/gen/join）。
     引擎装载：engine.monthStart 按 DATA2026.joining2027 / leaving2027 逐月生效（era==="2027"）。
     参考口径：二十六期生按惯例约 2027 年 5 月前后公布（加入本部预备生）。 */
  joining2027: [
    { month: 5, name: "苏念安", team: "PREP", gen: "二十六期生", join: "2027-05-01", note: "同人虚构角色（二十六期生）" },
    { month: 5, name: "顾星晚", team: "PREP", gen: "二十六期生", join: "2027-05-01", note: "同人虚构角色（二十六期生）" },
    { month: 5, name: "温书宁", team: "PREP", gen: "二十六期生", join: "2027-05-01", note: "同人虚构角色（二十六期生）" },
    { month: 5, name: "程夏至", team: "PREP", gen: "二十六期生", join: "2027-05-01", note: "同人虚构角色（二十六期生）" },
    { month: 5, name: "白诗晗", team: "PREP", gen: "二十六期生", join: "2027-05-01", note: "同人虚构角色（二十六期生）" },
    { month: 5, name: "贺清圆", team: "PREP", gen: "二十六期生", join: "2027-05-01", note: "同人虚构角色（二十六期生）" },
  ],
  leaving2027: [
    // { month: 7, name: "——", team: "X", type: "毕业", note: "——" },   ← 预挂载：官方名单公布后按格式填入
  ],

  /* ---------------- WHN48（武汉）成立名单（2027「大河新篇」线·同人虚构） ----------------
     【重要】WHN48 本身为架空设定（王子杰地图伏笔的同人回收），现实中不存在该团体，
     以下一期生为【同人虚构人物】，非真实成员——若官方日后公布真实名单可整表替换。
     Team 4 8 人 + Team 8 8 人（【用户口径 2026-XX】建制队名 Team 4 / Team 8——原拟 Team W/H 更名）；
     deployWH 在 WHN48 首演亮灯时建卡（预备生起步），
     并将 2026 线末位淘汰「调往 CGT48 委培」时约定移籍的成员（whAgreed26）一并转入。 */
  whFoundingRoster: [
    { name: "江雨眠", branchLabel: "WHN48 Team4" },
    { name: "夏晚晴", branchLabel: "WHN48 Team4" },
    { name: "林知夏", branchLabel: "WHN48 Team4" },
    { name: "周芷宁", branchLabel: "WHN48 Team4" },
    { name: "许清晏", branchLabel: "WHN48 Team4" },
    { name: "唐诗遥", branchLabel: "WHN48 Team4" },
    { name: "罗小满", branchLabel: "WHN48 Team4" },
    { name: "韩霁月", branchLabel: "WHN48 Team4" },
    { name: "方念楚", branchLabel: "WHN48 Team8" },
    { name: "阮青禾", branchLabel: "WHN48 Team8" },
    { name: "闻人镜", branchLabel: "WHN48 Team8" },
    { name: "池鹿鸣", branchLabel: "WHN48 Team8" },
    { name: "岑今是", branchLabel: "WHN48 Team8" },
    { name: "易绾云", branchLabel: "WHN48 Team8" },
    { name: "任平生", branchLabel: "WHN48 Team8" },
    { name: "纪云裳", branchLabel: "WHN48 Team8" },
  ],
};

/* ---------------- 工具 ---------------- */
/* 2026 线活跃成员（= 本部在籍，分团简卡与已离团者除外） */
DATA2026.activeMembers = function () {
  return this.members.filter(m => m.team !== "branch");
};
