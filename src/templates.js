// قوالب زخرفة "بوت ريم" المشتركة — تُستخدم من index.js و game.js

// علامات عزل اتجاه يونيكود: تمنع كسر شكل الزخرفة العربية لما يجي اسم
// إنجليزي وسطها (FSI = يكتشف الاتجاه تلقائياً، PDI = ينهي العزل)
const registration = require("./registration");
const ISOLATE_START = "\u2068";
const ISOLATE_END = "\u2069";
function isolate(name) {
  return `${ISOLATE_START}${name}${ISOLATE_END}`;
}

// المنشن (@الرقم) دايماً بالخانة الثانية
function who(userId) {
  return "@" + userId.split("@")[0];
}

// 🏷️ خانة الاسم (الأولى): لو الشخص عنده لقب يطلع اللقب، وإلا اسمه المسجل
function nameOf(userId, displayName) {
  return isolate(registration.getTitle(userId) || displayName);
}

const TOP_HEADER = "˼‏⬩بــوت ريــم • レム┊🤖˹";
const TOP_DIVIDER = "❆ ⋅ ┈── ─━ •⊰✣⊱ • ━─ ──┈ ⋅ ❆";
const TOP_SUBTITLE_ALL = "     ◝لـلـكـل⇆🔰◟";
const TOP_SUBTITLE_MOBILE = "     ◝جـوالات⇆📱◟";
const TOP_DIVIDER2 = "      ❊ ┉ ٠ ┈─ • ⊰ 倖 ⊱ • ─┈ ٠ ┉ ❊";
// أرقام دائرية مزخرفة (① إلى ㉟ = 1 إلى 35)، وبعدها نرجع لأرقام عادية
const CIRCLED = [
  "①", "②", "③", "④", "⑤", "⑥", "⑦", "⑧", "⑨", "⑩",
  "⑪", "⑫", "⑬", "⑭", "⑮", "⑯", "⑰", "⑱", "⑲", "⑳",
  "㉑", "㉒", "㉓", "㉔", "㉕", "㉖", "㉗", "㉘", "㉙", "㉚",
  "㉛", "㉜", "㉝", "㉞", "㉟",
];
function numFor(i) {
  return CIRCLED[i] || `${i + 1}.`;
}
const MEDALS = ["🥇", "🥈", "🥉"];

const topTitles = {
  images: { title: "تــوب الـصـور", icon: "🖼️", compact: "صـور" },
  counts: { title: "تــوب الـتـعـداد", icon: "🔢", compact: "تـعـداد" },
  writing: { title: "تـوب الـكـتـابـة", icon: "✒️", compact: "كـتـابـة" },
  questions: { title: "تــوب الأسـئـلـة", icon: "❓", compact: "اسـئـلـة" },
  dismantle: { title: "تــوب الـتـفـكـيـك", icon: "🧩", compact: "تـفـكـيـك" },
  reverse: { title: "تــوب الـعـكـس", icon: "🔄", compact: "عـكـس" },
  scramble: { title: "تــوب الـتـرتـيـب", icon: "🔀", compact: "تـرتـيـب" },
  repeat: { title: "تــوب الـتـكـرار", icon: "🔁", compact: "تـكـرار" },
  blur: { title: "تــوب الـتـغـبـيـش", icon: "🌫️", compact: "تـغـبـيـش" },
  // ✅ توب الكتابة حسب عدد الكلمات بالضبط (أمر .توب كت <رقم> الجديد) —
  // منفصلة تماماً عن "writing" فوق (اللي هو أمر .توب كت العادي، ما اتغيّر)
  writing1: { title: "تـوب كـتـابـة كـلـمـة", icon: "✒️", compact: "كـتـابـة كـلـمـة" },
  writing2: { title: "تـوب كـتـابـة كـلـمـتـيـن", icon: "✒️", compact: "كـتـابـة كـلـمـتـيـن" },
  writing3: { title: "تـوب كـتـابـة 3 كـلـمـات", icon: "✒️", compact: "كـتـابـة 3 كـلـمـات" },
  writing4: { title: "تـوب كـتـابـة 4 كـلـمـات", icon: "✒️", compact: "كـتـابـة 4 كـلـمـات" },
  writing5: { title: "تـوب كـتـابـة 5 كـلـمـات", icon: "✒️", compact: "كـتـابـة 5 كـلـمـات" },
};
const TOP_ORDER = ["writing", "images", "questions", "counts", "dismantle", "reverse", "scramble", "repeat"];

// سطرين لعنصر ترتيب وحد بلوحة صدارة الأوقات (اسم+منشن ثم إجابة+وقت)
function formatEntryLines(numOrMedal, e) {
  let out = `˼‏${numOrMedal}╎${nameOf(e.userId, e.displayName)} + ${who(e.userId)} ⤹\n`;
  out += `˼‏${e.answer}˹﹝${(e.elapsed / 1000).toFixed(2)} ثانية﹞⋄◟\n\n`;
  return out;
}

// قسم نصي كامل مزخرف لأفضل نتائج فقرة معينة (لأوامر .توب <نوع>)
function formatTopSection(poolType, entries, subtitle = TOP_SUBTITLE_ALL) {
  const { title, icon } = topTitles[poolType];
  let out = `${TOP_HEADER}\n${TOP_DIVIDER}\n◞${title}╎˼‏${icon}˹⤹◜\n${subtitle}\n${TOP_DIVIDER2}\n`;
  if (entries.length === 0) {
    out += "ما فيه نتائج مسجلة بعد.\n";
  } else {
    entries.forEach((e, i) => {
      out += formatEntryLines(numFor(i), e);
    });
  }
  out += TOP_DIVIDER;
  return out;
}

// رسالة .توب العام (كل الفقرات مع بعض)، أو نسختها لـ .توب جوالات
function formatCombinedTop(entriesByType, subtitle = TOP_SUBTITLE_ALL) {
  let out = `${TOP_HEADER}\n${TOP_DIVIDER}\n◞تــوب الـفـقـرات╎˼‏🔝˹⤹◜\n${subtitle}\n`;
  // التغبيش يظهر فقط لو الطالب مرّر بياناته (قروب مفعّل)
  (entriesByType.blur ? [...TOP_ORDER, "blur"] : TOP_ORDER).forEach((poolType) => {
    const { compact, icon } = topTitles[poolType];
    out += `${TOP_DIVIDER2}\n*✠ تــوب 3 ${compact} • ${icon}◜*\n\n`;
    const entries = entriesByType[poolType] || [];
    if (entries.length === 0) {
      out += "ما فيه نتائج مسجلة بعد.\n\n";
    } else {
      entries.forEach((e, i) => {
        out += formatEntryLines(MEDALS[i] || `${i + 1}.`, e);
      });
    }
  });
  out += TOP_DIVIDER;
  return out;
}

// رسالة .سجل / .سجل جوالات — كل المسجلين (بدون حد أقصى)، كل عنصر: اسم+منشن،
// عدد الفنشات المكسوبة (wins)، ومجموع النقاط
function formatStandingsList(list, subtitle = TOP_SUBTITLE_ALL) {
  let out = `${TOP_HEADER}\n${TOP_DIVIDER}\n◞سـجـل الـنـقـاط╎˼‏📑˹⤹◜\n${subtitle}\n${TOP_DIVIDER2}\n`;
  if (list.length === 0) {
    out += "ما فيه سجل بعد.\n";
  } else {
    list.forEach((e, i) => {
      out += `˼‏${numFor(i)}╎${nameOf(e.userId, e.displayName)} ⇆ ${who(e.userId)} ⤹\n`;
      out += `˼‏الـفـنـش˹ ﹝${e.wins || 0}﹞⋄🏅◟\n`;
      out += `˼‏الـنـقـاط˹﹝${e.points}﹞⋄🔢◟\n\n`;
    });
  }
  out += TOP_DIVIDER;
  return out;
}

// رسالة نهاية مسابقة (الترتيب النهائي)، بدون حد أقصى
// 🏁 قائمة نقاط وضع .بدء_فنش (بدون وقت). winnerId = اللي وصل الهدف (يطلع جنبه "فـنـش")
// ملاحظة التنسيق: ما نستخدم isolate() هنا. علامات العزل (FSI/PDI) تظهر "مسافة" قبل الاسم وتخلي السطر
// ينحاز لليسار (لأن العزل يخفي الحرف العربي عن تحديد اتجاه السطر). بدلها نحط RLM (علامة اتجاه
// يمين، بدون عرض ظاهر) بعد "- " مباشرة وبعد الاسم: السطر يبقى من اليمين، والاسم الإنجليزي
// يبقى بمكانه (الاسم يمين والنقاط يسار) بدون أي مسافة زايدة
const RLM = "\u200F";
const BIDI_STRIP = /[\u200b-\u200f\u202a-\u202e\u2066-\u2069]/g;
// 🏷️ .لقبي: لقبك + مجموع نقاطك بالسجل + عدد الفنشات اللي شاركت فيها
function formatMyTitle({ title, points, contests }) {
  return `> اللـقـب: ${title}\n- الـنـقـاط: ${points}\n√ عـدد الـمـشـاركـات: ${contests}`;
}

function formatFinishBoard({ target, mobileOnly, entries, winnerId, hamzaText }) {
  let out = `> فـنـش ${target} ${mobileOnly ? "جـوالات" : "الـكـل"}`;
  if (hamzaText) out += `\n\`هـمـزات ${hamzaText}\``; // نمط الهمزات بخط ثابت (monospace) تحت العنوان
  for (const e of entries) {
    const name = String(e.displayName || "").replace(BIDI_STRIP, "").trim();
    out += `\n- ${RLM}${name}${RLM} ${e.points}${winnerId && e.userId === winnerId ? " فـنـش" : ""}`;
  }
  return out;
}

function formatContestEnd(ranking) {
  let out = `${TOP_HEADER}\n${TOP_DIVIDER}\n◞نـهـايـة الـمـسـابـقـة╎˼‏🏆˹⤹◜\n ◝الـتـرتـيـب الـنـهـائي⇆🎖️◟\n${TOP_DIVIDER2}\n`;
  if (ranking.length === 0) {
    out += "انتهت المسابقة بدون فائزين.\n";
  } else {
    ranking.forEach((e, i) => {
      out += `˼‏${numFor(i)}╎${nameOf(e.userId, e.displayName)} ⇆ ${who(e.userId)} ⤹\n`;
      out += `˼‏الـنـقـاط˹﹝${e.points}﹞⋄◟\n\n`;
    });
  }
  out += TOP_DIVIDER;
  return out;
}

// رسالة .قائمة — كل الأعضاء المسجلين (خارجي وجوال)، بدون حد أقصى
function formatMemberList(externals, mobiles) {
  let out = `${TOP_HEADER}\n${TOP_DIVIDER}\n◞قـائـمـة الـتـسـجـيـلات╎˼‏📜˹⤹◜\n     ◝الـاعــضــاء⇆👥◟\n${TOP_DIVIDER2}\n`;
  out += `*✠ الـخـارجـي • 💻◜*\n\n`;
  if (externals.length === 0) {
    out += "ما فيه أعضاء مسجلين.\n\n";
  } else {
    externals.forEach((e, i) => {
      out += `˼‏${numFor(i)}╎${nameOf(e.userId, e.displayName)} ⇆ ${who(e.userId)} ⋄◟\n`;
    });
    out += "\n";
  }
  out += `${TOP_DIVIDER2}\n*✠ الـجـوالات • 📱◜*\n\n`;
  if (mobiles.length === 0) {
    out += "ما فيه أعضاء مسجلين.\n\n";
  } else {
    mobiles.forEach((e, i) => {
      out += `˼‏${numFor(i)}╎${nameOf(e.userId, e.displayName)} ⇆ ${who(e.userId)} ⋄◟\n`;
    });
  }
  out += TOP_DIVIDER;
  return out;
}

// رسالة .قائمة_تع — كل عناصر التعداد مع إجاباتها
function formatCountsList(items) {
  let out = `${TOP_HEADER}\n${TOP_DIVIDER}\n◞قـائـمـة الإجـابـات╎˼‏🧾˹⤹◜\n     ◝الـتـعـداد⇆🔢◟\n${TOP_DIVIDER2}\n\n`;
  if (items.length === 0) {
    out += "ما فيه بيانات تعداد بعد.\n";
  } else {
    out += items
      .map((item) => {
        const answer = item.answers.map((g) => g[0]).join(" ");
        return `*˼‏تع/ ${item.topic} ⤹*\n˼‏ج/ ${answer} ⋄◟`;
      })
      .join("\n");
  }
  out += "\n" + TOP_DIVIDER;
  return out;
}

// رسالة .قائمة_سس — كل الأسئلة مع إجاباتها (عادية ومتعددة)
function formatQuestionsList(items) {
  let out = `${TOP_HEADER}\n${TOP_DIVIDER}\n◞قـائـمـة الإجـابـات╎˼‏🧾˹⤹◜\n     ◝الاسـئـلـة⇆❓◟\n${TOP_DIVIDER2}\n\n`;
  if (items.length === 0) {
    out += "ما فيه أسئلة بعد.\n";
  } else {
    out += items
      .map((item) => {
        const answer = item.type === "count" ? item.answers.map((g) => g[0]).join(" ") : item.answers[0];
        return `*˼‏س/ ${item.question} ⤹*\n˼‏ج/ ${answer} ⋄◟`;
      })
      .join("\n");
  }
  out += "\n" + TOP_DIVIDER;
  return out;
}

// رسالة .نقاطي — أفضل 5 نتائج شخصية (تاريخ الشخص نفسه، مو التنافسي العام)
// لكل فقرة، لنفس الشخص اللي طلب الأمر
function formatMyPoints(entriesByType, displayName, userId) {
  let out = `${TOP_HEADER}\n${TOP_DIVIDER}\n◞تــوب الـنـقـاط╎˼‏🔝˹⤹◜\n     ◝${nameOf(userId, displayName)}⇆${who(userId)}◟\n`;
  // التغبيش يظهر فقط لو الطالب مرّر بياناته (قروب مفعّل)
  (entriesByType.blur ? [...TOP_ORDER, "blur"] : TOP_ORDER).forEach((poolType) => {
    const { compact, icon } = topTitles[poolType];
    out += `${TOP_DIVIDER2}\n*✠ تــوب 5 ${compact} • ${icon}◜*\n\n`;
    const entries = entriesByType[poolType] || [];
    if (entries.length === 0) {
      out += "ما فيه نتائج مسجلة بعد.\n\n";
    } else {
      entries.forEach((e, i) => {
        out += `˼‏${numFor(i)}╎${e.answer} ⋄﹝${(e.elapsed / 1000).toFixed(2)} ثانية﹞◟\n`;
      });
      out += "\n";
    }
  });
  out += TOP_DIVIDER;
  return out;
}

module.exports = {
  isolate,
  formatFinishBoard,
  formatMyTitle,
  TOP_HEADER,
  TOP_DIVIDER,
  TOP_SUBTITLE_ALL,
  TOP_SUBTITLE_MOBILE,
  TOP_DIVIDER2,
  CIRCLED,
  numFor,
  MEDALS,
  topTitles,
  TOP_ORDER,
  formatEntryLines,
  formatTopSection,
  formatCombinedTop,
  formatStandingsList,
  formatContestEnd,
  formatMemberList,
  formatCountsList,
  formatQuestionsList,
  formatMyPoints,
};
