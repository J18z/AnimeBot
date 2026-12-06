require("./signalNoise").install(); // أول شي: يكتم سيل أخطاء التشفير قبل ما تُحمَّل أي مكتبة
const { loadBaileys } = require("./baileysLoader");
// تتعبّى بأول main() بعد تحميل المكتبة (تدعم Baileys 6 و7 — شوف baileysLoader.js)
let makeWASocket, useMultiFileAuthState, DisconnectReason, fetchLatestBaileysVersion, fetchLatestWaWebVersion;
const { Boom } = require("@hapi/boom");
const P = require("pino");
const fs = require("fs");
const qrcode = require("qrcode-terminal");
const store = require("./dataStore");
const { Contest, takeExtendable } = require("./game");
const leaderboard = require("./leaderboard");
const personalHistory = require("./personalHistory");
const standings = require("./standings");
const registration = require("./registration");
const moderation = require("./moderation");
const templates = require("./templates");
const db = require("./db");
const { useMongoAuthState, flushPendingAuth, resetChatEncryption, purgeUserKeys, getAuthStats } = require("./mongoAuthState");
const { createHealer } = require("./sessionHealer");
const { createMaintenance } = require("./maintenance");
const usedStore = require("./usedStore");
const { buildMemoryReport } = require("./memoryReport");
const { useMemoryAuthState, resetMemoryAuthState } = require("./memoryAuthState");
const adminPoints = require("./adminPoints");
const { formatSeconds, randomHamzaPattern } = require("./utils");
const { isCommandText } = require("./commandWords");
const sessionHealer = createHealer({ purge: purgeUserKeys });
const groupBulk = require("./groupBulk");
const reminders = require("./reminders");
const blurImages = require("./blurImages");
const hiddenCommands = require("./hiddenCommands");
const waVersion = require("./waVersion");
const blurCommands = require("./blurCommands");
const { startHealthServer, setQr, clearQr, setPairingCode } = require("./healthServer");
const dmPermissions = require("./dmPermissions");
const topLock = require("./topLock");
const loopGuard = require("./loopGuard");
const mediaHealth = require("./mediaHealth");
const changeRequests = require("./changeRequests");
const groupTools = require("./groupTools");
const admins = require("./admins");
const downloadContentFromMessage = (...a) => require("./baileysLoader").baileys().downloadContentFromMessage(...a);
const cloudImages = require("./cloudImages");
const extraData = require("./extraData");
const inactivity = require("./inactivity");
const instanceLock = require("./instanceLock");
const CONFIG = store.getConfig(); // ✅ نقرأ config مرة وحدة عند التشغيل
const { handleMatsuriMessage } = require("../matsuri/matsuri");
const { handleHoraMessage } = require("../hora/hora");
const matsuriSystem = require("../matsuri/mSystem");
const roulette = require("../matsuri/roulette");
const rasad = require("../matsuri/rasad");
const helpMenus = require("./helpMenus");
const { handleStickerCommand } = require("./commands/sticker");
const { handleStickerOldCommand } = require("./commands/stickerOld");

// حماية كاملة من انهيار البرنامج: Baileys أحياناً يرمي أخطاء غير متوقعة
// من داخل عمليات خلفية (مثلاً محاولة إعادة إرسال رسالة بعد ما ينقطع
// الاتصال فجأة) — بدون هذا المعالج، أي خطأ غير مُمسوك يقفل Node.js
// بالكامل ويوقف البوت كلياً، ويحتاج Restart يدوي كل مرة. الحين بدل ما
// يطيح البرنامج، نسجل الخطأ بس ونكمل شغل عادي (الاتصال يتعافى من نفسه
// عن طريق منطق إعادة المحاولة الموجود أصلاً بـconnection.update)
process.on("uncaughtException", (err) => {
  console.error("⚠️ خطأ غير متوقع (تم تجاهله عشان البوت يفضل شغال):", err);
});
process.on("unhandledRejection", (err) => {
  console.error("⚠️ خطأ Promise غير معالج (تم تجاهله عشان البوت يفضل شغال):", err);
});

// ✅ إصلاح تسرّب السوكتات: نحتفظ بمرجع للسوكت الحالي + قفل يمنع أكثر من
// محاولة اتصال بنفس الوقت. بدون هذا، كل انقطاع كان يبني سوكت جديد بدون
// ما يقفل القديم (اللي يفضل شغال بالخلفية ويعالج نفس الرسائل مرتين)
// 🚀 كاش بيانات القروب — اختياري ومطفي افتراضياً (GROUP_CACHE=1 بمتغيرات
// البيئة يفعّله). بدونه بيليز يرسل طلب "جلب بيانات القروب" لواتساب مع كل
// رسالة يرسلها البوت لقروب (رحلة شبكة إضافية مع كل إرسال، ويقل بالكاش
// بين الإجمالي والإرسال). مع الكاش الطلب يصير مرة كل 5 دقايق لكل قروب.
const GROUP_CACHE = process.env.GROUP_CACHE === "1";
// ⏱️ تشخيص البطء (اختياري، TIMING_LOG=1): يطبع باللوقز أي إرسال أبطأ من ثانية ونصف،
// وأي رسالة وصلت متأخرة أكثر من ثانيتين عن وقت إرسالها (دقة الثواني). ما يغيّر أي سلوك
const TIMING_LOG = process.env.TIMING_LOG === "1";

// 🧠 مراقب صحة البرنامج (يشتغل فقط مع TIMING_LOG=1، ما يغيّر أي سلوك): يقيس "تأخر حلقة الأحداث"
// (لو كبير = البرنامج نفسه مشغول/متقطع: تنظيف ذاكرة أو شغل ثقيل. لو صغير والإرسال بطيء =
// المشكلة بالشبكة/المكتبة/السيرفر) + وقت تنظيف الذاكرة (GC) + استهلاك الذاكرة.
// يطبع فقط لما يصير تأخر ملحوظ، ومرة كل 5 دقائق كسطر حالة عشان نشوف الذاكرة تكبر ولا لا
if (TIMING_LOG) {
  try {
    const { monitorEventLoopDelay, PerformanceObserver } = require("perf_hooks");
    const v8 = require("v8");
    const h = monitorEventLoopDelay({ resolution: 20 });
    h.enable();
    let gcMax = 0;
    let gcCount = 0;
    let gcTotal = 0;
    try {
      new PerformanceObserver((list) => {
        for (const e of list.getEntries()) {
          gcCount++;
          gcTotal += e.duration;
          if (e.duration > gcMax) gcMax = e.duration;
        }
      }).observe({ entryTypes: ["gc"] });
    } catch (_) {
      /* GC observer مو متوفر — نكمل بدونه */
    }
    const MB = (n) => Math.round(n / 1048576);
    let tick = 0;
    setInterval(() => {
      tick++;
      const maxMs = h.max / 1e6;
      const p99Ms = h.percentile(99) / 1e6;
      const bad = maxMs > 300 || gcMax > 100;
      if (bad || tick % 10 === 0) {
        const m = process.memoryUsage();
        const lim = v8.getHeapStatistics().heap_size_limit;
        console.log(
          `🧠 ${bad ? "تأخر" : "حالة"} | حلقة الأحداث: أقصى=${Math.round(maxMs)}ms p99=${Math.round(p99Ms)}ms | GC: ${gcCount}× مجموع=${Math.round(gcTotal)}ms أكبر=${Math.round(gcMax)}ms | heap=${MB(m.heapUsed)}/${MB(lim)}MB rss=${MB(m.rss)}MB external=${MB(m.external)}MB buffers=${MB(m.arrayBuffers)}MB`
        );
      }
      h.reset();
      gcMax = 0;
      gcCount = 0;
      gcTotal = 0;
    }, 30 * 1000).unref();
  } catch (e) {
    console.log("⚠️ مراقب الصحة ما اشتغل:", e && e.message);
  }
}
const groupMetaCache = new Map(); // jid -> { meta, at } — حد أقصى 100 قروب
const GROUP_META_TTL_MS = 5 * 60 * 1000;
async function getGroupMeta(jid, getSock) {
  const hit = groupMetaCache.get(jid);
  if (hit && Date.now() - hit.at < GROUP_META_TTL_MS) return hit.meta;
  const sk = getSock();
  if (!sk) return undefined;
  try {
    const meta = await sk.groupMetadata(jid);
    groupMetaCache.delete(jid);
    groupMetaCache.set(jid, { meta, at: Date.now() });
    if (groupMetaCache.size > 100) groupMetaCache.delete(groupMetaCache.keys().next().value);
    return meta;
  } catch (e) {
    return hit ? hit.meta : undefined; // لو فشل الجلب نستخدم آخر نسخة بدل ما نوقف الإرسال
  }
}

const SESSION_STORE = (process.env.SESSION_STORE || "memory").toLowerCase();
let memorySessionLogged = false;
let currentSock = null;
let connecting = false;

// ⏳ يحدّد مهلة لأي وعد (لو علّق نكمل بدل ما نوقف كل شي)
function withTimeout(promise, ms) {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(`timeout (${ms}ms)`)), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

// 🔁 مؤقت إعادة اتصال واحد بس: قبل كذا لو انقطع الاتصال وبنفس الوقت اشتغلت
// صيانة الذاكرة، يتجدولان محاولتان — الثانية تقفل السوكت السليم اللي
// بنته الأولى وتسبب انقطاع إضافي بدون سبب. الحين أي جدولة جديدة تلغي القديمة
let reconnectTimer = null;
// 🔢 اختيار نسخة واتساب للاتصال. خطأ 405 غالباً = واتساب رفض النسخة (قديمة/مرفوضة).
// نجرب بالترتيب: WA_VERSION (يدوي، مثل 2.3000.1027934701) ← أحدث نسخة من واتساب ويب ← قائمة Baileys،
// وأي نسخة فشلت بـ405 ننتقل عنها بالمحاولة اللي بعدها
const failedWaVersions = new Set();
let currentWaVersionKey = null;
let currentWaVersionArr = null;
async function pickWaVersion() {
  const { cands, errors } = await waVersion.collect({ fetchLatestWaWebVersion, fetchLatestBaileysVersion }, withTimeout);
  if (errors.length) console.log(`🔢 مصادر النسخة اللي فشلت: ${errors.join(" | ")}`);
  let pick = cands.find((c) => !failedWaVersions.has(c.key));
  if (!pick && cands.length) {
    failedWaVersions.clear();
    pick = cands[0];
  }
  currentWaVersionKey = pick ? pick.key : null;
  currentWaVersionArr = pick ? pick.v : null;
  console.log(pick ? `🔢 نسخة واتساب: ${pick.key} (من ${pick.src})` : "🔢 نسخة واتساب: افتراضي المكتبة");
  return pick ? pick.v : undefined;
}

function scheduleReconnect(ms) {
  clearTimeout(reconnectTimer);
  reconnectTimer = setTimeout(connectSocket, ms);
}

// ✅ حماية إضافية (خط دفاع ثاني): نتجاهل أي رسالة سبق نعالجها فعلاً حسب
// آيدي الرسالة (msg.key.id)، حتى لو وصلت من أكثر من سوكت أو تكررت لأي
// سبب ثاني. نحتفظ بآخر 500 آيدي بس (كافي لأي تكرار خلال دقيقة) عشان
// ما تكبر الذاكرة بلا داعي
const recentlyProcessedIds = new Set();
const recentlyProcessedOrder = [];
function alreadyProcessed(id) {
  if (!id) return false;
  if (recentlyProcessedIds.has(id)) return true;
  recentlyProcessedIds.add(id);
  recentlyProcessedOrder.push(id);
  if (recentlyProcessedOrder.length > 500) {
    const oldest = recentlyProcessedOrder.shift();
    recentlyProcessedIds.delete(oldest);
  }
  return false;
}

// كل محادثة (قروب أو خاص) عندها مسابقة مستقلة
const activeContests = new Map(); // chatId -> Contest

// ─────────── طلبات تحتاج موافقة صاحب البوت (تغيير نوع التسجيل / تغيير اللقب) ───────────
// الطلب يوصل لصاحب البوت بالخاص برقم، ويرد بـ .قبول <رقم> أو .رفض <رقم> (أو يرد على رسالة الطلب
// بـ .قبول / .رفض). تفاصيلها بـ changeRequests.js
const TYPE_LABELS = { mobile: "جوال 📱", external: "خارجي 💻" };

function ownerJid() {
  return CONFIG.ownerId || store.getConfig().ownerId || null;
}

// يرسل الطلب لخاص صاحب البوت. يرجع true لو انرسل
async function sendOwnerRequest(sock, r, pushName) {
  const jid = ownerJid();
  if (!jid) return false;
  const num = r.userId.split("@")[0];
  let body;
  if (r.kind === "type") {
    const old = registration.getLastType(r.userId);
    body = `📋 *طلب تغيير تسجيل* #${r.id}\n👤 ${pushName || num} (@${num})\n🔄 ${old ? TYPE_LABELS[old] : "—"} ← ${TYPE_LABELS[r.value]}`;
  } else {
    const old = registration.getTitle(r.userId);
    body = `🏷️ *طلب تغيير لقب* #${r.id}\n👤 ${pushName || num} (@${num})\n🔄 ${old ? `«${old}»` : "—"} ← «${r.value}»`;
  }
  body += `\n\nللموافقة: .قبول ${r.id}\nللرفض: .رفض ${r.id}\n(أو رد على هذي الرسالة بـ .قبول / .رفض)`;
  try {
    const sent = await sock.sendMessage(jid, { text: body, mentions: [r.userId] });
    changeRequests.setOwnerMsgId(r.id, sent && sent.key && sent.key.id);
    return true;
  } catch (e) {
    console.error("⚠️ فشل إرسال الطلب لخاص صاحب البوت:", e && e.message);
    return false;
  }
}

// ينفّذ قرار صاحب البوت على طلب، ويبلّغ صاحب الطلب بمحادثته. يرجع نص مختصر لصاحب البوت
async function decideRequest(sock, r, accept) {
  await changeRequests.remove(r.id);
  const num = r.userId.split("@")[0];
  let userText;
  let ownerText;
  if (r.kind === "type") {
    if (accept) {
      await registration.register(r.userId, r.value);
      userText = `✅ @${num} تم قبول طلبك، تسجيلك صار: ${TYPE_LABELS[r.value]}`;
      ownerText = `✅ تم قبول الطلب #${r.id} (تسجيل @${num} صار ${TYPE_LABELS[r.value]}).`;
    } else {
      userText = `🚫 @${num} تم رفض طلب تغيير تسجيلك.`;
      ownerText = `🚫 تم رفض الطلب #${r.id}.`;
    }
  } else if (accept) {
    const res = await registration.setTitle(r.userId, r.value);
    if (res.ok) {
      userText = `✅ @${num} تم قبول طلبك، لقبك صار: ${res.title}`;
      ownerText = `✅ تم قبول الطلب #${r.id} (لقب @${num} صار «${res.title}»).`;
    } else {
      userText = `🚫 @${num} تعذّر تطبيق اللقب: ${res.reason}`;
      ownerText = `⚠️ ما قدرت أطبق الطلب #${r.id}: ${res.reason}`;
    }
  } else {
    userText = `🚫 @${num} تم رفض طلب تغيير لقبك.`;
    ownerText = `🚫 تم رفض الطلب #${r.id}.`;
  }
  try {
    await sock.sendMessage(r.chatId, { text: userText, mentions: [r.userId] });
  } catch (e) {
    console.error("⚠️ فشل إبلاغ صاحب الطلب:", e && e.message);
  }
  return ownerText;
}

// ✅ صاحب البوت مسموح له بأي محادثة دايمًا، حتى لو ما كانت ضمن
// allowedChats — عشان ما ينحظر عن بوته بالغلط لو نسى يضيف آيدي محادثة
// معينة (زي الخاص تبعه). كمان نطبع بالـ logs لو رسالة انرفضت بسبب هذا
// القيد، عشان لو صار تجاهل غريب لمحادثة معينة يكون سببه واضح فورًا
// بالسجلات بدل ما يفضل لغز صامت
const loggedDisallowedChats = new Set();
function isChatAllowed(chatId, senderId) {
  if (isOwner(senderId)) return true;
  if (matsuriSystem.isContestChat(chatId)) return true; // قروب مسابقات ماتسوري المجدولة: لازم تمر إجابات اللاعبين
  // ✅ نستخدم CONFIG المحمّل مرة وحدة بالبداية بدل ما نعيد قراءة الملف
  // من القرص (fs.readFileSync) مع كل رسالة توصل — قراءة قرص لكل رسالة
  // بدون داعي، والقيمة أصلاً ما تتغير أثناء التشغيل عادة
  if (!CONFIG.allowedChats || CONFIG.allowedChats.length === 0) return true;
  const allowed = CONFIG.allowedChats.includes(chatId);
  if (!allowed && !loggedDisallowedChats.has(chatId)) {
    // ✅ نطبع مرة وحدة لكل محادثة (قبل كذا كل رسالة بكل قروب غير مدرج
    // تطبع سطر — لوق يتضخم + كتابة كونسول مع كل رسالة)
    loggedDisallowedChats.add(chatId);
    console.log(
      `🚪 رسالة من محادثة غير مدرجة بـallowedChats (${chatId}) — تجاهلناها. لو هذا خطأ، أضف آيديها بconfig.json.`
    );
  }
  return allowed;
}

// يتحقق إن الشخص هو صاحب البوت (المحدد بـ ownerId بملف config.json أو
// متغير البيئة OWNER_ID). لو ownerId فاضي (ما تحدد بعد)، نرفض الأمر
// بدل ما نسمح لأي أحد افتراضياً
function isOwner(senderId) {
  return !!CONFIG.ownerId && senderId === CONFIG.ownerId;
}

// ⚙️ يقدر ينفّذ هذا الأمر؟ صاحب البوت دايماً، والادمن (.ترقية ادمن) بس لو الأمر داخل حزمته (شوف admins.js)
// ادمن الشات (.ترقية شات) يشتغل له أمر الحزمة بس داخل شاته (chatId)
// 🌫️ أوامر التغبيش مخفية: ما تنعرض بالقوائم/الحزمة إلا بقروب مفعّل فيه التغبيش
const hideBlurKeys = (arr, chatId) => (blurImages.isEnabled(chatId) ? arr : arr.filter((k) => !admins.BLUR_KEYS.includes(k)));
// أسئلة نعم/لا المعلّقة للمالك (إضافة أمر تغبيش لحزمة بقروب غير مفعّل، أو إرسال .مخفي بقروب)
const pendingYesNo = new Map(); // chatId|sender -> { kind, ... , until }
const YESNO_TTL_MS = 2 * 60 * 1000;
function canRun(senderId, text, chatId) {
  return isOwner(senderId) || admins.canUse(senderId, text) || (!!chatId && admins.canUseInChat(senderId, chatId, text));
}

// 🔒 شات مقفول (.قفل الاوامر): أي أمر (يبدأ بنقطة) من غير المالك والادمنية (العامين وادمنية هذا الشات) نتجاهله
const lockNoticeAt = new Map(); // chatId -> آخر مرة نبّهنا (تنبيه واحد كل دقيقة بدل رد على كل أمر)
function chatLockBlocks(chatId, senderId, text) {
  // أوامر التسجيل (.تسجيل / .تغيير تسجيل جوال|خارجي) مفتوحة للكل حتى مع القفل (عشان اللاعب الجديد يقدر يشارك بمسابقة الادمن)
  if (/^\.(?:تسجيل|تغيير تسجيل) (?:جوال|خارجي)(?: |$)/.test(text)) return false;
  // إجابة مكتوبة بنقطة (.سوكونا / . سوكونا) مو أمر: تمر بدون رد وتنحسب
  if (!isCommandText(text)) return false;
  return isGroupChat(chatId) && text.startsWith(".") && admins.isChatLocked(chatId) && !isOwner(senderId) && !admins.isStaff(senderId, chatId);
}

// 🛡️ الادمن ما يقدر يستخدم أوامره ضد صاحب البوت ولا ضد شخص عليه حصانة (.حصانة). صاحب البوت بدون قيود.
// يرجع نص الرفض لو ممنوع، أو null لو مسموح
function targetBlockReason(senderId, targetId) {
  if (isOwner(senderId)) return null;
  if (isOwner(targetId)) return "⛔ ما تقدر تستخدم هذا الأمر ضد صاحب البوت.";
  if (admins.isImmune(targetId)) return "⛔ هذا الشخص عليه حصانة، ما تقدر تستخدم هذا الأمر ضده.";
  return null;
}

// محادثة قروب أم خاص؟ (بواتساب: آيدي القروبات دايمًا تنتهي بـ @g.us)
function isGroupChat(chatId) {
  return chatId.endsWith("@g.us");
}

// يدور عن شخص بالاسم المسجل (نفس الاسم اللي يظهر جنب المنشن بـ.تسجيلات/
// .سجل) — مطابقة كاملة غير حساسة لحالة الأحرف. يرجع كل التطابقات (ممكن
// أكثر من شخص عندهم بالضبط نفس الاسم المسجل)
function findByName(name) {
  const lower = name.trim().toLowerCase();
  if (!lower) return [];
  const map = new Map();
  for (const type of ["mobile", "external"]) {
    registration.getAllByType(type).forEach((e) => {
      if (e.displayName && e.displayName.trim().toLowerCase() === lower) map.set(e.userId, e.displayName);
    });
  }
  standings.getStandings().forEach((e) => {
    if (e.displayName && e.displayName.trim().toLowerCase() === lower) map.set(e.userId, e.displayName);
  });
  return [...map.entries()].map(([userId, displayName]) => ({ userId, displayName }));
}

// يحدد هدف أمر إداري: أولوية للمنشن الفعلي (يشتغل حتى لو الشخص مو
// موجود بالقروب حالياً)، وإلا يدور بالاسم المكتوب بعد الأمر. يرجع
// { userId } لو لقى واحد بالضبط، أو { error: "none" } لو ما لقى شي، أو
// { error: "ambiguous", matches } لو فيه أكثر من شخص بنفس الاسم بالضبط
function toAsciiDigits(str) {
  return String(str).replace(/[٠-٩]/g, (d) => "٠١٢٣٤٥٦٧٨٩".indexOf(d));
}

function resolveTarget(msg, trailingText) {
  const mentioned = getMentionedJid(msg, false);
  if (mentioned) return { userId: mentioned };
  const name = (trailingText || "").trim();
  if (!name) {
    const replied = getMentionedJid(msg); // ريبلاي بدون اسم = الشخص اللي انرد عليه
    return replied ? { userId: replied } : { error: "none" };
  }
  // 🔢 رقم التسجيل (نفس ترقيم .تسجيلات): "1" = جوال رقم 1، "1_خارجي" = خارجي رقم 1
  const numMatch = toAsciiDigits(name).match(/^(\d+)\s*(?:_\s*(خارجي|جوال))?$/);
  if (numMatch) {
    const type = numMatch[2] === "خارجي" ? "external" : "mobile";
    const n = parseInt(numMatch[1], 10);
    const list = registration.getAllByType(type);
    if (n >= 1 && list[n - 1]) return { userId: list[n - 1].userId };
    const label = type === "external" ? "الخارجي" : "الجوالات";
    return { error: "range", message: `⚠️ ما فيه رقم ${n} بقائمة ${label} (نفس ترقيم .تسجيلات).` };
  }
  const matches = findByName(name);
  if (matches.length === 1) return { userId: matches[0].userId };
  if (matches.length === 0) return { error: "none" };
  return { error: "ambiguous", matches };
}

// أوامر إدارية معلّقة بانتظار رد برقم (لما فيه تشابه أسماء ولا فيه منشن
// متاح) — key = senderId (المالك دايمًا هو المستخدم لهذي الأوامر)
const pendingPointDeletion = new Map(); // ownerId -> قائمة نقاط معروضة بانتظار أرقام الحذف
const pendingDisambiguation = new Map(); // senderId -> { matches, onResolved, expiresAt }
const DISAMBIGUATION_TIMEOUT_MS = 5 * 60 * 1000; // 5 دقايق

// نسخة أشمل من resolveTarget: لو تحدد الهدف فورًا (منشن أو اسم فريد)،
// ينفّذ onResolved(userId) على طول. لو فيه تشابه أسماء، يعرض قائمة مرقّمة
// ويخزّن الحالة عشان لو المالك رد برقم بس (1، 2...) خلال 5 دقايق، ننفّذ
// نفس الأمر تلقائيًا بدون ما يحتاج يعيد كتابة الأمر بمنشن
async function resolveTargetOrAsk(sock, chatId, msg, senderId, trailingText, usageHint, rawOnResolved) {
  // 🛡️ حماية الادمن: ما يقدر يستخدم الأمر ضد صاحب البوت أو شخص عليه حصانة (صاحب البوت بدون قيود)
  const onResolved = async (userId) => {
    const blocked = targetBlockReason(senderId, userId);
    if (blocked) {
      await sock.sendMessage(chatId, { text: blocked, mentions: [userId] }, { quoted: msg });
      return;
    }
    await rawOnResolved(userId);
  };
  const resolved = resolveTarget(msg, trailingText);
  if (resolved.userId) {
    await onResolved(resolved.userId);
    return;
  }
  if (resolved.error === "range") {
    await sock.sendMessage(chatId, { text: resolved.message }, { quoted: msg });
    return;
  }
  if (resolved.error === "ambiguous") {
    pendingDisambiguation.set(senderId, {
      matches: resolved.matches,
      onResolved,
      expiresAt: Date.now() + DISAMBIGUATION_TIMEOUT_MS,
    });
    const lines = resolved.matches.map((m, i) => `${i + 1}. @${m.userId.split("@")[0]} (${m.displayName})`).join("\n");
    await sock.sendMessage(
      chatId,
      {
        text: `⚠️ فيه أكثر من شخص مسجل بنفس الاسم:\n${lines}\n\nرد بالرقم بس (مثلاً 1) خلال 5 دقايق وأكمل الأمر تلقائيًا — أو استخدم منشن بدل الاسم.`,
        mentions: resolved.matches.map((m) => m.userId),
      },
      { quoted: msg }
    );
    return;
  }
  await sock.sendMessage(chatId, { text: `${usageHint}\n(أو رد على رسالة الشخص بالأمر)` }, { quoted: msg });
}

// عدد الكلمات الافتراضي لأمر ".كت" التقديمي (لكل محادثة)
const practiceWordCount = new Map(); // chatId -> عدد (1-5)
const wordCountLabels = { كلمة: 1, كلمتين: 2, "ثلاث كلمات": 3, "اربع كلمات": 4, "خمس كلمات": 5 };

// يبدأ جولة تقديم بسيطة (معاينة/تجربة، بدون تسجيل بـ.توب أو .سجل)
// يبدأ أول جولة لمسابقة جديدة بأمان — لو صار خطأ (ملف تالف، مشكلة شبكة
// لحظية...)، ننظف حالة المسابقة (عشان ما تفضل "عالقة" بالمنتصف) ونخبر
// القروب بوضوح بدل ما يفضل ساكت بدون أي تفسير
async function safeStartFirstRound(chatId, sock, contest) {
  try {
    await contest.nextRound();
  } catch (e) {
    console.error("⚠️ خطأ أثناء بدء أول سؤال بالمسابقة:", e);
    contest.active = false;
    activeContests.delete(chatId);
    try {
      await sock.sendMessage(chatId, { text: "⚠️ صار خطأ أثناء بدء المسابقة. جرب تبدأها من جديد." });
    } catch (notifyErr) {
      console.error("فشل حتى إرسال رسالة خطأ بدء المسابقة:", notifyErr);
    }
  }
}

// يزيل لاحقة " همزات" من نهاية أمر بدء مسابقة (لو موجودة) — يرجع النص
// بدونها + علامة إذا كان وضع الهمزات الإلزامي مطلوب. مثال: ".فنش 20 همزات"
function stripHamzaSuffix(text) {
  // ✅ نفس نتيجة الـregex القديم (/^(.*?)\s+همزات$/) بالضبط، بس بدون regex:
  // رسالة طويلة فيها مسافات كثيرة كانت تخلّي الـregex يتعثر (ثواني تجمّد
  // للبوت كامل)، وهذي الدالة تُنادى 3 مرات مع كل رسالة عادية
  const SUFFIX = "همزات";
  if (!text.endsWith(SUFFIX)) return { text, hamzaMode: false };
  const head = text.slice(0, text.length - SUFFIX.length);
  let end = head.length;
  while (end > 0 && /\s/.test(head[end - 1])) end--;
  if (end === head.length) return { text, hamzaMode: false }; // لازم مسافة وحدة على الأقل قبل الكلمة
  const prefix = head.slice(0, end);
  if (/[\n\r\u2028\u2029]/.test(prefix)) return { text, hamzaMode: false }; // الـ"." بالـregex القديم ما كانت تعدّي سطر جديد
  return { text: prefix, hamzaMode: true };
}

// يبدأ المسابقة فعليًا — لو وضع الهمزات مفعّل، يطلب أول من اللي بدأ
// المسابقة يحدد نمط الهمزات قبل ما يرسل أول سؤال
async function beginContest(chatId, sock, contest, senderId) {
  if (contest.hamzaMode) {
    contest.awaitingHamzaFrom = senderId;
    contest.pendingStart = () => safeStartFirstRound(chatId, sock, contest);
    contest._armHamzaWaitTimer();
    await sock.sendMessage(chatId, {
      text:
        "🔤 حدد نمط الهمزات الإلزامي (رد بنص فيه همزتين ء — أي إطار تحبه، مثال: تءءت أو جججءءججج).\n" +
        "كل شخص أول محاولة إجابة له بكل سؤال لازم تكون بنفس هذا الإطار (تصحيح برسالة ثانية يشتغل عادي بدون همزات).",
    });
    return;
  }
  await safeStartFirstRound(chatId, sock, contest);
}

// ✅ "التقديم البسيط" (أمر .كت وأمثاله) تجربة خفيفة بس، ما لازم تقفل
// ولا تأثر على أي مسابقة حقيقية بعدها — بس كانت تحسب "مسابقة شغالة"
// بنفس معاملة المسابقة الحقيقية، فتقفل أوامر البدء الحقيقية غلط. هذي
// الدالة تتحقق فيه مسابقة "حقيقية" فعلاً (مو مجرد تقديم بسيط متروك)
function hasBlockingContest(chatId) {
  const c = activeContests.get(chatId);
  return !!(c && c.active && !c.practiceMode);
}

// لو الموجود تقديم بسيط بس (مو مسابقة حقيقية)، ننظفه بصمت قبل ما نبدأ
// مسابقة حقيقية جديدة — نفس أسلوب startPractice بالضبط، عشان ما يفضل
// عالق بالخلفية بدون داعي
function clearStalePracticeContest(chatId) {
  const existing = activeContests.get(chatId);
  if (existing && existing.practiceMode) {
    existing.active = false;
  }
}

async function startPractice(chatId, sock, msg, poolType, extraOpts = {}) {
  const existing = activeContests.get(chatId);
  // نقفل بس لو فيه مسابقة حقيقية شغالة (فنش أو مستمرة) — التقديم البسيط
  // مالها علاقة بالمسابقات أصلاً، فما نقفلها على بعض. لو فيه تقديم بسيط
  // سابق ما انجاوب، نلغيه بصمت ونبدأ الجديد بدل ما نرفض
  if (existing && existing.active && !existing.practiceMode) {
    await sock.sendMessage(chatId, { text: "⚠️ فيه مسابقة شغالة حالياً، خلها تخلص أول." }, { quoted: msg });
    return;
  }
  if (existing && existing.practiceMode) {
    existing.active = false;
  }
  const contest = new Contest(chatId, sock, poolType, 1, { practiceMode: true, ...extraOpts });
  activeContests.set(chatId, contest);
  await safeStartFirstRound(chatId, sock, contest);
}

const endlessTypeLabels = { blur: "تغبيش", images: "صور", writing: "كتابة", counts: "تعداد", questions: "أسئلة", dismantle: "تفكيك", reverse: "عكس", scramble: "ترتيب", repeat: "تكرار" };

// يبدأ مسابقة مستمرة (ما تتوقف تلقائياً، بس بأمر إيقاف مخصص)
async function startEndless(chatId, sock, msg, senderId, poolType, extraOpts = {}) {
  if (hasBlockingContest(chatId)) {
    await sock.sendMessage(chatId, { text: "⚠️ فيه مسابقة شغالة بالفعل بهذي المحادثة." }, { quoted: msg });
    return;
  }
  clearStalePracticeContest(chatId);
  const contest = new Contest(chatId, sock, poolType, Infinity, { endless: true, ...extraOpts });
  activeContests.set(chatId, contest);
  await sock.sendMessage(chatId, {
    text: `🎬 بدأت مسابقة *${endlessTypeLabels[poolType]}* مستمرة! ما تتوقف إلا بأمر الإيقاف المخصص لها.`,
  });
  await beginContest(chatId, sock, contest, senderId);
}

// يوقف مسابقة مستمرة ويعرض النتيجة النهائية
async function stopEndless(chatId, sock, msg, poolType) {
  const contest = activeContests.get(chatId);
  if (!contest || !contest.active || !contest.endless) {
    await sock.sendMessage(chatId, { text: "ما فيه مسابقة مستمرة شغالة حالياً." }, { quoted: msg });
    return;
  }
  if (contest.contestType !== poolType) {
    await sock.sendMessage(
      chatId,
      { text: `المسابقة الشغالة حالياً مو من نوع ${endlessTypeLabels[poolType]}.` },
      { quoted: msg }
    );
    return;
  }
  await contest.endContest();
  activeContests.delete(chatId); // ✅ نظف من الذاكرة
}

// يحلل أوامر بدء المسابقة من نص الرسالة
// .ف_كل <رقم> = للكل (جوال وخارجي) | .ف <رقم> = جوالات فقط — يفتح قائمة اختيار الفقرات التفاعلية
// (.فنش <رقم> و.فنش الكل <رقم> صارت للفنش الساحات بدون توقيت — تحت)
// بدل ما يكون لكل فقرة أمر منفصل (.فص/.فكت/.فتع/.فسس/.فتف/.فعك/.فتر)
function parseStartCommand(text) {
  const t = text.trim().replace(/\s+/g, " ");
  const match = t.match(/^\.ف(_كل| كل)?\s*(\d+)$/);
  if (!match) return null;
  return { mobileOnly: !match[1], target: parseInt(match[2], 10) };
}

// خريطة قائمة اختيار الفقرات التفاعلية (لـ.فنش و.مسابقة)
const POOL_MENU_LABELS = {
  1: "كتابة",
  2: "صور",
  3: "أسئلة",
  4: "تعداد",
  5: "تفكيك",
  6: "ترتيب",
  7: "عكس",
  8: "تكرار",
  9: "تغبيش", // مخفية: تظهر فقط بالقروبات المفعّلة (.تفعيل_تغبيش)
};
const POOL_MENU_TYPES = { 1: "writing", 2: "images", 3: "questions", 4: "counts", 5: "dismantle", 6: "scramble", 7: "reverse", 8: "repeat", 9: "blur" };
const CLASSIC_FOUR = ["writing", "images", "questions", "counts"];
const ALL_EIGHT = ["writing", "images", "questions", "counts", "dismantle", "scramble", "reverse", "repeat"];

function poolSelectionMenuText(chatId) {
  let out = "🎯 اختر الفقرات (رد برقم أو أكثر مفصولين بمسافة، أو اكتب \"الكل\"):\n\n";
  out += "0. فنش عادي (كتابة، صور، أسئلة، تعداد)\n";
  const blurOn = blurImages.isEnabled(chatId);
  for (const n of blurOn ? [1, 2, 3, 4, 5, 6, 7, 8, 9] : [1, 2, 3, 4, 5, 6, 7, 8]) out += `${n}. ${POOL_MENU_LABELS[n]}\n`;
  out += `\n*˼‏مثال: 1 2 3 (كتابة+صور+أسئلة) — أو اكتب "الكل" لكل الفقرات ${blurOn ? "التسع" : "الثمانية"}⋄◟*`;
  return out;
}

// يحلل رد المستخدم على قائمة اختيار الفقرات. يرجع مصفوفة أنواع فقرات، أو
// null لو الرد مو صالح (رقم غير موجود بالقائمة، أو نص فاضي)
function parsePoolSelection(text, chatId) {
  const t = text.trim();
  const blurOn = blurImages.isEnabled(chatId);
  if (t === "الكل") return blurOn ? [...ALL_EIGHT, "blur"] : [...ALL_EIGHT];
  const parts = t.split(/\s+/);
  if (parts.length === 0) return null;
  const chosen = new Set();
  for (const p of parts) {
    const n = parseInt(p, 10);
    if (!Number.isInteger(n) || String(n) !== p) return null;
    if (n === 0) {
      CLASSIC_FOUR.forEach((t) => chosen.add(t));
    } else if (POOL_MENU_TYPES[n] && (n !== 9 || blurOn)) {
      chosen.add(POOL_MENU_TYPES[n]);
    } else {
      return null; // رقم غير موجود بالقائمة
    }
  }
  return chosen.size > 0 ? [...chosen] : null;
}

// حالات معلّقة بانتظار اختيار فقرات (بعد .فنش أو .مسابقة) — key = chatId
const pendingPoolSelection = new Map(); // chatId -> { starterId, mode, target/roundsTarget, mobileOnly, hamzaMode, expiresAt }
const POOL_SELECTION_TIMEOUT_MS = 3 * 60 * 1000; // 3 دقايق

// يستخرج النص من رسالة Baileys بمختلف أنواعها (نص عادي، رد، كابشن صورة...)
// يفك الأغلفة اللي واتساب يلفّ فيها الرسالة: الرسائل المؤقتة (القروبات اللي
// فيها "رسائل تختفي")، عرض لمرة وحدة، المستند مع تعليق، والرسالة المعدّلة.
// بدون هذا الفك، نص الرسالة يطلع فاضي وكل أمر بالقروب يتجاهله البوت بصمت
function unwrapMessageContent(m) {
  for (let i = 0; i < 5 && m; i++) {
    const inner =
      m.ephemeralMessage?.message ||
      m.viewOnceMessage?.message ||
      m.viewOnceMessageV2?.message ||
      m.viewOnceMessageV2Extension?.message ||
      m.documentWithCaptionMessage?.message ||
      m.editedMessage?.message?.protocolMessage?.editedMessage ||
      m.editedMessage?.message;
    if (!inner) break;
    m = inner;
  }
  return m;
}

function extractText(msg) {
  const m = unwrapMessageContent(msg.message);
  if (!m) return "";
  return (
    m.conversation ||
    m.extendedTextMessage?.text ||
    m.imageMessage?.caption ||
    m.videoMessage?.caption ||
    ""
  ).trim();
}

// يستخرج آيدي أول شخص تم عمل منشن له برسالة (يستخدمها .ايقاف/.حظر وأشباهها)
// المنشن أولاً، وإذا ما فيه: صاحب الرسالة اللي انرد عليها (ريبلاي = منشن) — يشتغل لكل الأوامر اللي تحتاج منشن
function getMentionedJid(msg, replyFallback = true) {
  const m = msg.message || {};
  const ctx = m.extendedTextMessage?.contextInfo || m.imageMessage?.contextInfo || m.videoMessage?.contextInfo || null;
  const mentioned = ctx?.mentionedJid?.[0];
  if (mentioned) return mentioned;
  if (replyFallback && ctx?.quotedMessage && ctx.participant) return ctx.participant;
  return null;
}

// مؤهل لقوائم الجوالات: مسجل كجوال وغير موقوف من صاحب البوت
// chatId: الإيقاف اللي حطه ادمن الشات يأثر بقوائم قروبه بس
function isMobileEligible(userId, chatId) {
  return registration.isMobile(userId) && !moderation.isSuspended(userId, chatId);
}

// 🏷️ نطاق أوامر الإشراف: صاحب البوت والادمن العام = عام بكل القروبات (undefined)، وادمن الشات = قروبه بس
function modScope(senderId, chatId) {
  return isOwner(senderId) || admins.isAdmin(senderId) ? undefined : chatId;
}

// أسماء عرض الفقرات + اختصاراتها (نفس اختصارات أوامر البدء بدون نقطة/ف)
const poolLabels = { blur: "تغبيش", writing: "كتابة", images: "صور", questions: "أسئلة", counts: "تعداد", dismantle: "تفكيك", reverse: "عكس", scramble: "ترتيب", repeat: "تكرار" };
const topTypeMap = { تغ: "blur", ص: "images", كت: "writing", تع: "counts", سس: "questions", فك: "dismantle", تف: "dismantle", عك: "reverse", تر: "scramble", تك: "repeat" };

// ترتيب الفقرات بـ.توب/.نقاطي: التغبيش ينضاف بالقروبات المفعّلة فقط (غيرها ما تدري عنه)
function topOrderFor(chatId) {
  return blurImages.isEnabled(chatId) ? [...templates.TOP_ORDER, "blur"] : templates.TOP_ORDER;
}
// نوع فقرة "تغ" بغير قروب مفعّل = أمر مجهول (تجاهل صامت). المالك يمر
const blurHiddenHere = (shortType, chatId, senderId) => shortType === "تغ" && !blurImages.isEnabled(chatId) && !isOwner(senderId);

// السجل التراكمي بدون الخاملين (يتخفّون لين يسجلون من جديد) — نفس القائمة لـ.سجل و.حذف سجل
function visibleStandings() {
  return standings.getStandings().filter((e) => !registration.isDormant(e.userId));
}

// يرسل قائمة سجل تراكمي مزخرفة (يستخدمها .سجل و.سجل جوالات)
async function sendStandingsList(sock, chatId, msg, list, subtitle) {
  if (list.length === 0) {
    await sock.sendMessage(
      chatId,
      { text: `ما فيه سجل بعد (لازم مسابقة كاملة بـ ${standings.MIN_PLAYERS} مشاركين فأكثر عشان تُحتسب).` },
      { quoted: msg }
    );
    return;
  }
  const out = templates.formatStandingsList(list, subtitle);
  const mentions = list.map((e) => e.userId);
  await sock.sendMessage(chatId, { text: out, mentions: registration.mentionable(mentions) }, { quoted: msg });
}

// ✅ حماية من "عاصفة" إعادة اتصال سريعة: لو واتساب رفض الجلسة (تسجيل خروج)
// عدة مرات متتالية بفترة قصيرة، نوقف المحاولات التلقائية تمامًا بدل ما
// نستمر نطلب QR جديد فورًا كل مرة — لأن هذا التكرار السريع هو بالضبط
// اللي يخلي واتساب يحط قيد مؤقت على الرقم (نفس مشكلة "Couldn't link
// device: Try again later")
let consecutiveLogouts = 0;
let unusedPairingCodes = 0; // أكواد ربط انطلبت وانتهت بدون إدخال
const MAX_UNUSED_PAIRING_CODES = 4;
let lastLogoutTime = 0;
const MAX_CONSECUTIVE_LOGOUTS = 3;
const LOGOUT_WINDOW_MS = 5 * 60 * 1000; // 5 دقائق

// ✅ نفس فكرة حماية "تسجيل الخروج" بس لأي نوع انقطاع عام (مو بس logout
// رسمي) — لو صار انقطاع متكرر بكثرة بفترة قصيرة (القيد اللي يحطه واتساب
// أحياناً يسبب انقطاعات متكررة مو logout صريح)، نبطّئ ونطوّل المهلة بدل
// ما نستمر نحاول كل 5 ثواني بلا توقف طول فترة القيد كاملة
let consecutiveCloses = 0;
let lastCloseTime = 0;
const CLOSE_WINDOW_MS = 2 * 60 * 1000; // دقيقتين
const MAX_FAST_RETRIES = 5; // بعدها نبطّئ الوتيرة بشكل كبير
// ✅ وقت آخر اتصال ناجح (connection === "open") — نستخدمه عشان نفرّق بين
// اتصال "استقر فعلاً" واتصال "نجح للحظة وبعدها انقطع فورًا" (تذبذب/تعارض
// جلسات). بدون هذا، كل اتصال ولو عاش ثانية وحدة يصفّر عداد الانقطاعات
// المتكررة، فنظام التهدئة (المفروض يوقف الحلقة بعد 5 محاولات) ما يشتغل
// أبدًا — بالضبط اللي كان يصير
let lastOpenTime = 0;
let stableConnectionTimer = null;
const MIN_STABLE_CONNECTION_MS = 30 * 1000; // 30 ثانية استقرار حقيقي
const SLOW_RETRY_MS = 10 * 60 * 1000; // 10 دقايق بين كل محاولة بعد كذا

// يمسح جلسة واتساب المخزنة (سواء بقاعدة البيانات أو ملف محلي) — يُستخدم
// لما تصير الجلسة غير صالحة (تسجيل خروج) عشان نطلب QR جديد بدل ما نعلق
async function clearAuthSession() {
  // وضع الذاكرة (الافتراضي): ما فيه شي مخزّن بقاعدة البيانات أو ملفات —
  // نمسح الجلسة من الذاكرة بس، والاتصال القادم يطلب باركود جديد
  if (SESSION_STORE !== "mongo" && SESSION_STORE !== "files") {
    resetMemoryAuthState();
    console.log("🗑️ مسحنا جلسة واتساب من الذاكرة.");
    return;
  }
  if (db.getDb()) {
    try {
      await db.getDb().collection("baileys_auth").deleteMany({});
      console.log("🗑️ مسحنا جلسة واتساب القديمة من قاعدة البيانات.");
    } catch (e) {
      console.error("خطأ مسح الجلسة من قاعدة البيانات:", e.message);
    }
  } else {
    try {
      fs.rmSync("auth_info_baileys", { recursive: true, force: true });
      console.log("🗑️ مسحنا مجلد جلسة واتساب المحلي.");
    } catch (e) {
      console.error("خطأ مسح مجلد الجلسة:", e.message);
    }
  }
}

// يقفل ويفصل سوكت قديم تماماً (يشيل كل المستمعين + يقفل الاتصال الفعلي)
// قبل ما ننشئ سوكت جديد، عشان ما يفضل شغال بالخلفية "شبح" يعالج رسائل
function cleanupSocket(sock) {
  if (!sock) return;
  try {
    sock.ev.removeAllListeners();
  } catch (e) {
    /* تجاهل — السوكت ممكن يكون مقفول أصلاً */
  }
  try {
    sock.end(new Error("إعادة اتصال: تنظيف السوكت القديم"));
  } catch (e) {
    /* تجاهل — السوكت ممكن يكون مقفول أصلاً */
  }
}

// ✅ غلاف أمان: لو صار أي خطأ أثناء بناء الاتصال (قاعدة بيانات، شبكة...) كان
// الرمز connecting يبقى true للأبد، فكل محاولات إعادة الاتصال القادمة تنرفض
// ("فيه محاولة اتصال شغالة أصلاً") والبوت يوقف نهائياً بدون أي رسالة. الحين
// نفكّ القفل ونعيد المحاولة بعد 10 ثواني
async function connectSocket() {
  try {
    await connectSocketInner();
  } catch (err) {
    connecting = false;
    console.error("⚠️ فشل بناء الاتصال، نعيد المحاولة بعد 10 ثواني:", err && err.message);
    scheduleReconnect(10000);
  }
}

async function connectSocketInner() {
  // ✅ قفل: لو فيه محاولة اتصال شغالة أصلاً، ما ننشئ وحدة ثانية بالتوازي
  // (يحصل لو Baileys بعث أكثر من حدث "close" بلحظات متقاربة)
  if (connecting) {
    console.log("⏳ فيه محاولة اتصال شغالة أصلاً، تجاهلنا هذي المحاولة المكررة.");
    return;
  }
  connecting = true;
  clearTimeout(reconnectTimer); // أي محاولة مجدولة صارت بلا لزوم
  reconnectTimer = null;

  // ✅ ننظف السوكت القديم (لو موجود) قبل ما ننشئ سوكت جديد بالكامل
  cleanupSocket(currentSock);
  currentSock = null;

  // لو متصلين بقاعدة بيانات، نحفظ جلسة واتساب فيها (تفضل موجودة حتى لو
  // السيرفر أعاد التشغيل أو تغيّر). لو ما فيه اتصال، نستخدم ملفات محلية
  // كخطة احتياطية (يشتغل تمام للتشغيل من جهازك مباشرة)
  // 💾 نوع حفظ الجلسة (متغير SESSION_STORE بإعدادات الاستضافة):
  //   memory (الافتراضي) = بدون أي حفظ، الأخف والأسرع — QR جديد بعد كل تشغيل
  //   mongo              = محفوظة بقاعدة البيانات (تبقى بعد إعادة التشغيل)
  //   files              = ملفات محلية (auth_info_baileys)
  let authState;
  if (SESSION_STORE === "mongo" && db.getDb()) {
    console.log("💾 جلسة واتساب: MongoDB");
    authState = await useMongoAuthState();
  } else if (SESSION_STORE === "files") {
    console.log("💾 جلسة واتساب: ملفات محلية (auth_info_baileys)");
    authState = await useMultiFileAuthState("auth_info_baileys");
  } else {
    if (!memorySessionLogged) {
      memorySessionLogged = true; // نطبعها مرة وحدة (ما نكررها مع كل إعادة اتصال خفيفة)
      console.log("💾 جلسة واتساب: ذاكرة فقط (بدون حفظ) — امسح QR بعد كل تشغيل");
    }
    authState = await useMemoryAuthState();
  }
  const { state, saveCreds } = authState;
  const version = await pickWaVersion();

  // ↩️ رجّعنا إعدادات الاتصال لنفس الأصل بالضبط (الافتراضية). كنت أضفت
  // خيارات (تعطيل مزامنة السجل، تجاهل البث، كاش القروب...) وما قدرت أتحقق
  // منها على نسختك الفعلية من المكتبة، والمشكلة ظهرت بعد التحديث
  const sockOptions = {
    auth: state,
    ...(version ? { version } : {}),
    logger: P({ level: "silent" }),
  };
  // (اختياري) مهلات الاتصال من إعدادات الاستضافة — لو الشبكة بطيئة وتجي 408:
  // WA_CONNECT_TIMEOUT_MS (الافتراضي 20000) و WA_KEEPALIVE_MS (الافتراضي 30000). بدونها نبقى على الافتراضي
  const ct = Number(process.env.WA_CONNECT_TIMEOUT_MS);
  const ka = Number(process.env.WA_KEEPALIVE_MS);
  if (ct > 0) sockOptions.connectTimeoutMs = ct;
  if (ka > 0) sockOptions.keepAliveIntervalMs = ka;
  // (اختياري) كاش بيانات القروب — شوف GROUP_CACHE فوق
  if (GROUP_CACHE) sockOptions.cachedGroupMetadata = async (jid) => getGroupMeta(jid, () => sock);
  const sock = makeWASocket(sockOptions);
  if (TIMING_LOG) {
    const origSend = sock.sendMessage.bind(sock);
    sock.sendMessage = async (jid, content, opts) => {
      const t0 = Date.now();
      try {
        return await origSend(jid, content, opts);
      } finally {
        const dt = Date.now() - t0;
        if (dt > 1500) console.log(`⏱️ إرسال بطيء: ${dt}ms (${Object.keys(content || {})[0]}) → ${String(jid).slice(0, 14)}`);
      }
    };
  }
  if (GROUP_CACHE) {
    // لو تغيّر القروب (أعضاء/إعدادات) نحذف نسخته عشان تنجلب جديدة
    sock.ev.on("groups.update", (events) => {
      for (const e of events || []) if (e.id) groupMetaCache.delete(e.id);
    });
    sock.ev.on("group-participants.update", (e) => {
      if (e && e.id) groupMetaCache.delete(e.id);
    });
  }

  // ✅ هذا الآن هو السوكت "الرسمي" الوحيد — أي سوكت سابق انقفل فعلياً فوق
  currentSock = sock;
  connecting = false;

  // ✅ إصلاح: أي مسابقة شغالة وقت إعادة الاتصال كانت تظل ماسكة السوكت
  // القديم (المقفول) — فتفشل كل رسائلها بعد الانقطاع وتعلق، ويبقى السوكت
  // القديم محجوز بالذاكرة. الحين نحوّلها للسوكت الجديد فورًا
  for (const c of activeContests.values()) c.client = sock;

  // مهلة أمان للإرسال (بدون أي قياس أو طباعة)
  const rawSendMessage = sock.sendMessage.bind(sock);
  sock.sendMessage = async (...args) => {
    {
      // ✅ مهلة 40 ثانية: إرسال (خصوصاً رفع صورة) ممكن يعلق للأبد بدون
      // خطأ لو الاتصال بسيرفرات واتساب تدهور — وعندها المسابقة كلها
      // تتجمد لأن الجولة التالية تنتظر هذا الإرسال. مع المهلة يفشل
      // الإرسال بخطأ واضح، والمسابقة تجرب صورة ثانية أو تكمل
      let timer;
      const timeout = new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error("sendMessage timeout (40s)")), 40000);
      });
      try {
        return await Promise.race([rawSendMessage(...args), timeout]);
      } finally {
        clearTimeout(timer);
      }
    }
  };

  sock.ev.on("creds.update", saveCreds);

  sock.ev.on("connection.update", async (update) => {
    const { connection, lastDisconnect, qr } = update;

    // 🔢 ربط بكود على الرقم بدل QR: ضع PAIRING_PHONE بالصيغة الدولية (مثال 967771234567)
    const pairPhone = String(process.env.PAIRING_PHONE || "").replace(/\D/g, "");
    if (qr && pairPhone && !state.creds.registered) {
      if (!sock._pairingRequested) {
        sock._pairingRequested = true;
        try {
          await new Promise((r) => setTimeout(r, 1500));
          const code = await sock.requestPairingCode(pairPhone);
          const pretty = String(code).replace(/^(.{4})(.{4})$/, "$1-$2");
          console.log(`🔢 كود الربط لرقم ${pairPhone}: ${pretty}\n   (واتساب > الأجهزة المرتبطة > ربط جهاز > الربط برقم الهاتف) — يظهر كمان بصفحة /qr`);
          setPairingCode(pretty);
        } catch (e) {
          sock._pairingRequested = false;
          console.error("⚠️ فشل طلب كود الربط:", e && e.message);
        }
      }
    } else if (qr) {
      console.log("امسح كود QR هذا من واتساب > الأجهزة المرتبطة:");
      qrcode.generate(qr, { small: true });
      setQr(qr); // نحدّث صفحة /qr كمان بآخر كود
    }

    if (connection === "close") {
      maintenance.noteDisconnected();
      // ✅ mongoAuthState.js صار يستخدم كاش بالذاكرة + حفظ مؤجل (800ms)
      // عشان الأداء (بدل ما كل قراءة/كتابة تضرب MongoDB مباشرة). أي
      // اتصال جديد (connectSocket) يفتح كاش جديد من الصفر من القاعدة،
      // فلازم نضمن كل تغيير معلّق انكتب فعلياً قبل هذا التبديل — نادي
      // الحفظ الفوري هنا كتحوط، حتى إن التأخير بالأسفل (5 أو 8 ثواني)
      // أطول أصلاً من مهلة التأجيل نفسها
      try {
        await withTimeout(flushPendingAuth(), 8000);
      } catch (e) {
        // بدون هذا الحماية: خطأ أو تعليق هنا يوقف الدالة كلها قبل ما نجدول إعادة الاتصال
        console.error("⚠️ تعذّر حفظ الجلسة قبل إعادة الاتصال (نكمل):", e && e.message);
      }
      // ✅ نلغي مؤقت "تثبيت الاتصال" المعلّق — لو كان الاتصال انقطع قبل
      // لا يوصل لـ30 ثانية، ما نبيه يصفّر عداد الانقطاعات لاحقًا بالغلط
      clearTimeout(stableConnectionTimer);

      const statusCode = new Boom(lastDisconnect?.error)?.output?.statusCode;
      const shouldReconnect = statusCode !== DisconnectReason.loggedOut;
      // 🔢 كود الربط انطلب ولا أحد دخله (انتهت صلاحيته: 408، أو 401 لو أعدنا الاتصال بجلسة نصف مربوطة):
      // نمسح الجلسة النصف مربوطة (نبدأ نظيف)، وننتظر دقيقة قبل كود جديد، وبعد 4 أكواد ضايعة نستريح نص ساعة.
      // طلب أكواد كل ثواني = قيد على الرقم
      if (!state.creds.registered && sock._pairingRequested && statusCode !== 405 && statusCode !== DisconnectReason.restartRequired) {
        unusedPairingCodes += 1;
        await clearAuthSession();
        if (unusedPairingCodes >= MAX_UNUSED_PAIRING_CODES) {
          unusedPairingCodes = 0;
          console.error(`🛑 ${MAX_UNUSED_PAIRING_CODES} أكواد ربط انتهت بدون ما أحد يدخلها. نستريح 30 دقيقة (كل كود ضايع يزيد خطر القيد على الرقم). افتح /qr وقت ما تكون جاهز.`);
          scheduleReconnect(30 * 60 * 1000);
        } else {
          console.log(`⌛ الكود انتهى بدون ربط (${unusedPairingCodes}/${MAX_UNUSED_PAIRING_CODES}). كود جديد بعد دقيقة، جهّز جوالك وادخله بسرعة.`);
          scheduleReconnect(60 * 1000);
        }
        return;
      }
      if (shouldReconnect) {
        const now = Date.now();
        if (now - lastCloseTime > CLOSE_WINDOW_MS) consecutiveCloses = 0;
        consecutiveCloses += 1;
        lastCloseTime = now;

        // 🔍 تشخيص: نطبع كم ثانية عاش الاتصال قبل ما ينقطع (المدة بين آخر
        // "open" وهذا "close"). اتصال يعيش ثواني بس بشكل متكرر = توقيع
        // تعارض جلسات (جهازين/رقمين يحاولون يستخدموا نفس الجلسة بنفس
        // الوقت)، مختلف تمامًا عن مشكلة شبكة عادية
        if (statusCode === 405 && currentWaVersionKey) failedWaVersions.add(currentWaVersionKey);
        const aliveMs = lastOpenTime ? now - lastOpenTime : null;
        console.log(
          `🔍 [انقطاع] سبب=${statusCode ?? "؟"} | عاش الاتصال قبله=${aliveMs !== null ? aliveMs + "ms" : "لم يفتح أصلاً"} | عداد الانقطاعات المتتالية=${consecutiveCloses}`
        );

        if (consecutiveCloses > MAX_FAST_RETRIES) {
          console.error(
            `🛑 انقطاعات متكررة (${consecutiveCloses} مرة خلال دقايق، آخر سبب: ${statusCode ?? "؟"}) — على الأغلب قيد مؤقت من واتساب أو تعارض جلسات. ` +
              `نبطّئ لمحاولة كل ${SLOW_RETRY_MS / 60000} دقايق بدل ما نستمر نقصف بسرعة.`
          );
          scheduleReconnect(SLOW_RETRY_MS);
        } else {
          console.log("⚠️ انقطع الاتصال. إعادة محاولة خلال 5 ثواني...");
          scheduleReconnect(5000);
        }
      } else {
        // ✅ عداد "تسجيل خروج متتالي": لو صار 3 مرات خلال 5 دقائق، نوقف
        // المحاولات التلقائية كليًا — الاستمرار بطلب QR فورًا كل مرة هو
        // اللي يخلي واتساب يحط قيد مؤقت على الرقم (يمنعه يربط أي جهاز
        // إطلاقًا لفترة). أفضل نتوقف ونطلب تدخل يدوي بدل ما نزيد الطين بلة
        const now = Date.now();
        if (now - lastLogoutTime > LOGOUT_WINDOW_MS) consecutiveLogouts = 0;
        consecutiveLogouts += 1;
        lastLogoutTime = now;

        if (consecutiveLogouts >= MAX_CONSECUTIVE_LOGOUTS) {
          console.error(
            `🛑 تسجيل خروج متكرر (${consecutiveLogouts} مرات خلال دقايق قليلة) — أوقفنا إعادة المحاولة التلقائية ` +
              `عشان ما نتسبب بقيد إضافي من واتساب على الرقم. انتظر شوي (ساعات على الأقل) وبعدين أعد تشغيل ` +
              `السيرفر يدويًا لما يصير جاهز تربط من جديد.`
          );
          return; // ما نعيد الاتصال ولا نمسح الجلسة — نوقف كليًا هنا
        }

        console.log("⚠️ تم تسجيل الخروج من واتساب. نمسح الجلسة القديمة ونطلب QR جديد خلال 8 ثواني...");
        await clearAuthSession();
        scheduleReconnect(8000);
      }
    } else if (connection === "open") {
      console.log("✅ البوت جاهز ومتصل بواتساب!");
      mediaHealth.notifyOpen();
      maintenance.noteConnected();
      if (currentWaVersionArr) waVersion.saveGood(currentWaVersionArr); // نحفظ النسخة اللي نجح بها الاتصال (احتياط)
      lastOpenTime = Date.now();
      consecutiveLogouts = 0; // اتصال ناجح = نصفّر العدادات
      unusedPairingCodes = 0;
      // ✅ إصلاح مهم: ما نصفّر عداد الانقطاعات المتتالية هنا بعد، لأن
      // "open" وحده ما يعني استقرار حقيقي — لو ينقطع بعد ثواني قليلة
      // (تعارض جلسات مثلاً)، كان العداد يرجع صفر كل مرة وأبدًا ما يوصل
      // لحد "التهدئة" (MAX_FAST_RETRIES)، رغم عشرات الانقطاعات المتتالية.
      // الحين نصفّره بس لما الاتصال يثبت فترة حقيقية — نجدولها بمؤقت
      // منفصل (بدل فحص وقت لاحق) عشان تنصفّر بالضبط لو فضل مفتوح لين كذا
      clearTimeout(stableConnectionTimer);
      stableConnectionTimer = setTimeout(() => {
        consecutiveCloses = 0;
      }, MIN_STABLE_CONNECTION_MS);
      clearQr();
    }
  });

  sock.ev.on("messages.upsert", async ({ messages }) => {
    // ملاحظة مهمة: ما نرفض حسب "نوع الدفعة" (type !== "notify") — واتساب
    // أحياناً يرسل أول رسالة حقيقية بعد أي انقطاع بسيط بالاتصال (شي وارد
    // بسيرفر سحابي) كجزء من دفعة "مزامنة" (type غير notify)، فلو رفضنا
    // الدفعة كاملة تنضاع أول رسالة حقيقية وتحتاج ترسل مرتين. بدل كذا،
    // نفحص عمر كل رسالة لحالها ونتجاهل بس اللي قديمة فعلاً (مزامنة تاريخ
    // حقيقية بعد أول اتصال، مو رسالة حالية توصل بلحظة إعادة اتصال)
    // ✅ إصلاح مهم لدقة التوقيت: نعالج كل رسائل الدفعة بالتوازي (Promise.all)
    // مو بالتسلسل (for + await واحدة وحدة). قبل هذا التعديل، لو شخصين
    // جاوبوا بنفس اللحظة تقريبًا، الشخص الثاني كان ينتظر لين يخلص البوت
    // كامل معالجة رد الشخص الأول (اللي فيها إرسال فعلي لواتساب — طلب
    // شبكة ياخذ وقت حقيقي) قبل حتى ما يبدأ يعالج رسالته هو. وقت الانتظار
    // هذا كان ينحسب غلط كجزء من "سرعة" الشخص الثاني، فيطلع له وقت متضخم
    // رغم إنه جاوب بسرعة فعلية. المعالجة المتوازية تخلي كل رسالة تُعالَج
    // بأسرع وقت ممكن بشكل مستقل، فالتوقيت المحسوب يعكس السرعة الحقيقية.
    //
    // ملاحظة: هذا آمن تمامًا ولا يسبب تعارض/سباق — أول رسالة توصل لجملة
    // "round.finished = true" بالكود (بشكل متزامن، قبل أي await داخلي)
    // هي اللي تفوز بالجولة دايمًا، بغض النظر عن ترتيب اكتمال المعالجة.
    const now = Date.now();
    await Promise.all(
      messages.map(async (msg) => {
        // ⏱️ لحظة وصول الرسالة للكود — أول سطر عمداً. نستخدمها بحساب وقت الإجابة
        // (game.js) بدل لحظة انتهاء المعالجة، فأي تأخير داخلي ما ينحسب على اللاعب
        msg._recvAt = Date.now();
        msg._recvStall = loopGuard.stallEndingAt(msg._recvAt); // هل البوت كان متجمّد قبل هذي اللحظة؟ (يصحح الوقت)
        maintenance.noteInbound(msg); // عدّاد خفيف (سليمة/فاشلة) للصيانة التلقائية
        // 🩹 رسالة ما انفكّ تشفيرها: نعالج جلسة صاحبها التالفة (بالخلفية)
        if (msg.messageStubType === 2) sessionHealer.maybeHeal(msg);
        try {
          const tsMs = Number(msg.messageTimestamp || 0) * 1000;
          if (tsMs && now - tsMs > 60000) return; // أقدم من دقيقة: تجاهلها
          // ✅ خط دفاع ثاني: لو نفس الرسالة (بنفس آيدي واتساب) سبق
          // اتعالجت (من هذا السوكت أو سوكت ثاني)، نتجاهلها هنا نهائياً
          if (alreadyProcessed(msg.key?.id)) return;
          await handleIncoming(sock, msg);
        } catch (err) {
          console.error("خطأ بمعالجة الرسالة:", err);
        }
      })
    );
  });

  return sock;
}

async function handleIncoming(sock, msg) {
  if (!msg.message) return; // رسائل بدون محتوى (حذف، إلخ)
  if (msg.key.fromMe) return; // نتجاهل رسائل البوت نفسه

  const chatId = msg.key.remoteJid;
  if (!chatId || chatId === "status@broadcast") return;
  if (TIMING_LOG && msg.messageTimestamp) {
    const lag = Date.now() - Number(msg.messageTimestamp) * 1000;
    if (lag > 2000) console.log(`⏱️ رسالة وصلت متأخرة ~${Math.round(lag / 1000)}ث (من واتساب للبوت)`);
  }
  // بالقروبات: participant هو آيدي الشخص الفعلي. بالخاص: remoteJid هو نفسه
  const senderId = msg.key.participant || msg.key.remoteJid;
  // 🟢 أي رسالة بقروب المسابقات (حتى صورة/ستكر) تعتبر "حضور" لفحص بدء مسابقة ماتسوري
  if (chatId.endsWith("@g.us")) matsuriSystem.noteActivity(chatId);
  // 🩸 استمارات نقابة هورا — قبل بوابة allowedChats عمداً: قروب هورا المحدد
  // بـHORA_CHAT_ID يشتغل بدون ما نضيفه لـallowedChats، وبقية أوامر البوت
  // (مسابقات...) تبقى محصورة بالقروبات المسموحة فقط
  const text = extractText(msg); // مرة وحدة بس لكل رسالة
  // 🚫 رسالة بحرف واحد (غير رقم): سبام/تشويش ما تحتاج أي معالجة — نتجاهلها
  // فوراً قبل أي فحص. الأرقام (٠-٩ و0-9) والرسائل بحرفين فأكثر تمر عادي
  if (text.length === 1 && !/[0-9٠-٩]/.test(text)) return;
  // 📣 قروبات الإعلانات/الأركان (MATSURI_ANNOUNCE_CHAT_IDS): البوت مجرد معلن هناك —
  // ما يرد على أحد، إلا أوامر المالك الإدارية (تبدأ بنقطة)
  if (isGroupChat(chatId) && matsuriSystem.isAnnounceChat(chatId)) {
    if (!(isOwner(senderId) && text.trim().startsWith("."))) return;
  }
  // 📋 .ايدي قروبات (للمالك): كل القروبات اللي فيها البوت، اسم + آيدي — من أي شات
  if (isOwner(senderId) && /^\.ايدي[ _]+(?:ال)?قروبات$/.test(text.trim())) {
    try {
      const all = await sock.groupFetchAllParticipating();
      const rows = Object.values(all || {}).map((g) => ({ id: g.id, name: g.subject || "(بدون اسم)" }));
      if (!rows.length) {
        await sock.sendMessage(chatId, { text: "ما لقيت قروبات." }, { quoted: msg });
        return;
      }
      const lines = rows.map((r, i) => `${i + 1}. ${r.name}\n${r.id}`);
      let chunk = "";
      for (const l of lines) {
        if (chunk && chunk.length + l.length > 3000) {
          await sock.sendMessage(chatId, { text: chunk.trim() });
          chunk = "";
        }
        chunk += l + "\n\n";
      }
      if (chunk.trim()) await sock.sendMessage(chatId, { text: chunk.trim() }, { quoted: msg });
    } catch (e) {
      await sock.sendMessage(chatId, { text: "⚠️ ما قدرت أجيب القروبات: " + (e && e.message) }, { quoted: msg });
    }
    return;
  }
  // 🕶️ .مخفي (للمالك): كل الأوامر المخفية. بالخاص يرسلها مباشرة، وبالقروب يسأل أول
  if (text.trim() === ".مخفي") {
    if (!isOwner(senderId)) return; // مخفي: تجاهل صامت لغير المالك
    if (!isGroupChat(chatId)) {
      await sock.sendMessage(chatId, { text: hiddenCommands.text() }, { quoted: msg });
    } else {
      pendingYesNo.set(`${chatId}|${senderId}`, { kind: "hidden", until: Date.now() + YESNO_TTL_MS });
      await sock.sendMessage(chatId, { text: "🕶️ هذا قروب، الأوامر المخفية تنرسل بالخاص عادة. أرسلها هنا فعلاً؟ (نعم/لا)" }, { quoted: msg });
    }
    return;
  }
  // رد نعم/لا على سؤال معلّق للمالك
  {
    const pk = `${chatId}|${senderId}`;
    const pend = pendingYesNo.get(pk);
    if (pend && Date.now() > pend.until) pendingYesNo.delete(pk);
    else if (pend && isOwner(senderId) && /^(نعم|ايه|أيه|اي|لا|لأ|كلا)$/.test(text.trim())) {
      pendingYesNo.delete(pk);
      const yes = /^(نعم|ايه|أيه|اي)$/.test(text.trim());
      if (pend.kind === "hidden") {
        await sock.sendMessage(chatId, { text: yes ? hiddenCommands.text() : "تمام، ما أرسلتها." }, { quoted: msg });
      } else if (pend.kind === "pkgblur") {
        if (!yes) await sock.sendMessage(chatId, { text: "تمام، ما انضاف." }, { quoted: msg });
        else {
          const ok = pend.scope === "chat" ? admins.chatPkgAdd(pend.key) : admins.pkgAdd(pend.key);
          const lbl = pend.scope === "chat" ? "حزمة ادمنز الشات" : "حزمة الادمن";
          await sock.sendMessage(chatId, { text: ok ? `✅ انضاف .${pend.key} لـ${lbl} (يشتغل لهم بالقروبات المفعّل فيها التغبيش فقط).` : `.${pend.key} موجود بـ${lbl} أصلاً.` }, { quoted: msg });
        }
      }
      return;
    }
  }
  // ⏰ .تذكير [@منشن] [نص] (للمالك والادمنية بكل مكان): يسأل عن الوقت (24 ساعة بتوقيت السعودية) ويمنشن بنفس الشات
  if (/^\.تذكير(\s|$)/.test(text.trim()) || reminders.parseTime(text) !== undefined) {
    const staff = isOwner(senderId) || admins.isAdmin(senderId) || admins.isStaff(senderId, chatId);
    const ments = groupBulk.allTargets(msg);
    if (await reminders.handle(sock, msg, text, chatId, senderId, staff, ments.length ? [ments[0]] : [])) return;
  }
  // 🔬 .فحص_ملصق (للمالك): رد على ملصق/أي رسالة ← يطبع محتواها الخام (البايتات الكبيرة تتلخص) لتحليل الحقول الجديدة
  if (isOwner(senderId) && text.trim() === ".فحص_ملصق") {
    const m0 = msg.message || {};
    const inner0 = m0.ephemeralMessage?.message || m0.viewOnceMessage?.message || m0;
    const ci = inner0.extendedTextMessage?.contextInfo;
    const q = ci && ci.quotedMessage;
    if (!q) {
      await sock.sendMessage(chatId, { text: "رد بالأمر على الملصق اللي تبي أفحصه." }, { quoted: msg });
      return;
    }
    const dump = JSON.stringify(
      { quotedKeys: Object.keys(q), quoted: q, contextInfoKeys: Object.keys(ci) },
      (k, v) => {
        if (v && v.type === "Buffer" && Array.isArray(v.data)) return `<bytes ${v.data.length}>`;
        if (v instanceof Uint8Array) return `<bytes ${v.length}>`;
        if (v && typeof v === "object" && "low" in v && "high" in v && "unsigned" in v) return `Long:${v.low + v.high * 4294967296}`;
        return v;
      },
      1
    );
    console.log("🔬 فحص ملصق:\n" + dump);
    for (let i = 0; i < dump.length; i += 3500) await sock.sendMessage(chatId, { text: dump.slice(i, i + 3500) }, { quoted: i ? undefined : msg });
    return;
  }
  // 💾 .نسخ_الصور (للمالك): يرسل صور Cloudinary كلها كملفات tar (أجزاء) — .استرجاع_الصور: بإرسال الملف بهذا التعليق أو بالرد عليه
    // 🌫️ نفس الأوامر لبنك التغبيش (مخفية): .نسخ_التغبيش (كامل) / .نسخ_تغبيش (تزايدي) / .استرجاع_التغبيش — تقبل مسافة بدل _
  const bkBlur = text.trim().match(/^\.(نسخ[_ ]التغبيش|نسخ[_ ]تغبيش|استرجاع[_ ](?:ال)?تغبيش)$/);
  const bkCmd = bkBlur
    ? [null, /^استرجاع/.test(bkBlur[1]) ? "استرجاع_الصور" : /التغبيش/.test(bkBlur[1]) ? "نسخ_الصور" : "نسخ_صور"]
    : text.trim().match(/^\.(نسخ_الصور|نسخ_صور|استرجاع_الصور)$/);
  if (bkCmd && isOwner(senderId)) {
    const cloudImages = require("./cloudImages");
    const imageBackup = require("./imageBackup");
    const BT = bkBlur ? imageBackup.BLUR : imageBackup.IMAGES; // الهدف: التغبيش أو الصور
    const noun = bkBlur ? "التغبيش" : "الصور";
    const cmdFull = bkBlur ? ".نسخ_التغبيش" : ".نسخ_الصور";
    const cmdInc = bkBlur ? ".نسخ_تغبيش" : ".نسخ_صور";
    const cmdRestore = bkBlur ? ".استرجاع_التغبيش" : ".استرجاع_الصور";
    const say = (t) => sock.sendMessage(chatId, { text: t }, { quoted: msg });
    if (!cloudImages.enabled()) {
      await say("⚠️ Cloudinary غير مفعّل (متغيرات CLOUDINARY_* ناقصة).");
      return;
    }
    try {
      if (bkCmd[1] === "نسخ_صور") {
        const sendPart = async (buf, fileName) => {
          await sock.sendMessage(chatId, { document: buf, mimetype: "application/x-tar", fileName, caption: `${fileName} (${(buf.length / 1048576).toFixed(1)}MB)` });
        };
        await say("➕ أفحص الصور الجديدة منذ آخر نسخة...");
        const r = await imageBackup.backupNew(sendPart, (i, tot) => console.log(`💾 نسخ ${noun} ${i}/${tot}`), BT);
        if (r.noState) {
          await say(`ما عندي سجل نسخة سابقة. سوّ ${cmdFull} (الكامل) مرة وحدة أول، وبعدها ${cmdInc} يكمل على اللي بعده.`);
        } else if (!r.added) {
          await say(`✅ ما فيه صور جديدة (${r.total} صورة كلها منسوخة).`);
        } else {
          await say(
            `✅ انضافت ${r.added} صورة جديدة${r.parts.length ? ` — الملفات: ${r.parts.map((n) => "part" + String(n).padStart(2, "0")).join("، ")}` : ""}.` +
              (r.replaced ? `\n♻️ part${String(r.replaced).padStart(2, "0")} انرسل من جديد وفيه القديم + الجديد، فاستبدل ملفك القديم به.` : "") +
              (r.missing.length ? `\n⚠️ ما قدرت أجيب ${r.missing.length} صورة: ${r.missing.slice(0, 10).join(", ")}` : "")
          );
        }
      } else if (bkCmd[1] === "نسخ_الصور") {
        const n = BT.docs().length;
        if (!n) {
          await say(`ما فيه صور ${noun} على Cloudinary أنسخها.`);
          return;
        }
        await say(`💾 أجهّز نسخة لـ ${n} صورة... بيوصلك الملف على أجزاء، لا تسوي شي لين أقول خلصت.`);
        const r = await imageBackup.backupAll(
          async (buf, fileName) => {
            await sock.sendMessage(chatId, { document: buf, mimetype: "application/x-tar", fileName, caption: `${fileName} (${(buf.length / 1048576).toFixed(1)}MB)` });
          },
          (i, tot) => console.log(`💾 نسخ ${noun} ${i}/${tot}`),
          BT
        );
        await say(`✅ خلصت: ${r.ok}/${r.total} صورة بـ ${r.parts} ملف.${r.missing.length ? `\n⚠️ ما قدرت أجيب ${r.missing.length} صورة (ضايعة من Cloudinary؟): ${r.missing.slice(0, 10).join(", ")}${r.missing.length > 10 ? "..." : ""}` : ""}\n\nاحفظ الملفات عندك. للاسترجاع: غيّر متغيرات CLOUDINARY_* للحساب الجديد، وارسل كل ملف بتعليق ${cmdRestore}`);
      } else {
        const m0 = msg.message || {};
        const inner = m0.ephemeralMessage?.message || m0.viewOnceMessage?.message || m0;
        const docMsg =
          inner.documentMessage ||
          inner.documentWithCaptionMessage?.message?.documentMessage ||
          inner.extendedTextMessage?.contextInfo?.quotedMessage?.documentMessage ||
          inner.extendedTextMessage?.contextInfo?.quotedMessage?.documentWithCaptionMessage?.message?.documentMessage;
        if (!docMsg) {
          await say(`ارسل ملف النسخة (.tar) وحط تعليقه ${cmdRestore} — أو رد على الملف بالأمر.`);
          return;
        }
        await say("⏳ أحمّل الملف وأرفع الصور للحساب الحالي...");
        const stream = await downloadContentFromMessage(docMsg, "document");
        const chunks = [];
        for await (const c of stream) chunks.push(c);
        const r = await imageBackup.restorePart(Buffer.concat(chunks), (i, tot) => console.log(`💾 استرجاع ${i}/${tot}`), BT);
        await say(`✅ انرفعت ${r.uploaded} صورة ورجعت بياناتها (${r.docs}).${r.failed.length ? `\n⚠️ فشل ${r.failed.length}: ${r.failed.slice(0, 10).join(", ")}` : ""}`);
      }
    } catch (e) {
      console.error("⚠️ نسخ/استرجاع الصور:", e);
      await say("⚠️ فشلت العملية: " + (e && e.message));
    }
    return;
  }
  if (isGroupChat(chatId)) {
    if (await handleHoraMessage(sock, msg, text, chatId, senderId)) return;
  }
  // 🧧 نظام ماتسوري الإضافي (ألقاب/صلاحيات/مسابقة مجدولة) — مبكراً عمداً: قبل القفل وبوابة الخاص
  if (await matsuriSystem.handle(sock, msg, text, chatId, senderId)) return;

  if (!isChatAllowed(chatId, senderId)) return;

  // 🚪 قفل شامل للخاص: أي حد غير صاحب البوت (وغير المسموح له صراحة بأمر
  // .سماح المخفي) يرسل بالخاص، نتجاهله كليًا بصمت — ولا حتى رد واحد، ولا
  // .ريم اوامر ولا أي أمر تشخيصي. كأن الرسالة ما وصلت أصلاً. هذي البوابة
  // أول شي بالدالة عمداً عشان ولا سطر ثاني يتنفذ لغير صاحب البوت بالخاص
  if (!isGroupChat(chatId) && !isOwner(senderId) && !dmPermissions.isAllowed(senderId)) {
    return;
  }

  // 🔒 الشات مقفول؟ الأوامر للمالك والادمنية بس — تنبيه واحد كل دقيقة والباقي بصمت
  if (chatLockBlocks(chatId, senderId, text)) {
    const nowTs = Date.now();
    if (!matsuriSystem.isMatsuriGroup(chatId) && nowTs - (lockNoticeAt.get(chatId) || 0) > 60 * 1000) { // قروبات ماتسوري: بدون أي تنبيه
      lockNoticeAt.set(chatId, nowTs);
      await sock.sendMessage(chatId, { text: "🔒 أوامر البوت مقفولة هنا، للادمنز بس." }, { quoted: msg });
    }
    return;
  }

  if (text.startsWith(".")) registration.touch(senderId); // أي أمر = نشاط (للتنظيف التلقائي للخاملين)

  // 🎯 رد على قائمة اختيار الفقرات المعلّقة (بعد .فنش أو .مسابقة) — لازم
  // يكون نفس الشخص اللي كتب أمر البدء. لو رد بشي مو رقم صالح، نتجاهله
  // بصمت تام (بدون رسالة تنبيه) وننتظر رد صحيح. أي حد (مو بس اللي بدأ)
  // يقدر يلغي الطلب المعلّق بـ.الغاء لو صاحبه اختفى
  if (pendingPoolSelection.has(chatId)) {
    const pending = pendingPoolSelection.get(chatId);
    if (Date.now() > pending.expiresAt) {
      pendingPoolSelection.delete(chatId);
    } else if (text === ".الغاء") {
      pendingPoolSelection.delete(chatId);
      await sock.sendMessage(chatId, { text: "✅ تم إلغاء طلب اختيار الفقرات المعلّق." }, { quoted: msg });
      return;
    } else if (senderId === pending.starterId) {
      const selected = parsePoolSelection(text, chatId);
      if (!selected) {
        return; // رد مو صالح — نتجاهله بصمت، ننتظر رد صحيح بدون ما نرسل تنبيهات متكررة
      }
      pendingPoolSelection.delete(chatId);

      const isClassicFour = selected.length === 4 && CLASSIC_FOUR.every((t) => selected.includes(t));
      const isAllSeven = selected.length >= 8;
      const selectionLabel = isAllSeven
        ? "كل الفقرات"
        : isClassicFour
        ? "عامة (كل الفقرات التقليدية)"
        : selected.map((t) => poolLabels[t]).join("، ");

      if (pending.mode === "fnish") {
        const contest = new Contest(chatId, sock, "general", pending.target, {
          mobileOnly: pending.mobileOnly,
          hamzaMode: pending.hamzaMode,
          allowedPoolTypes: selected,
        });
        activeContests.set(chatId, contest);
        const mobileNote = pending.mobileOnly ? " 📱 (جوالات بس)" : "";
        try {
          await sock.sendMessage(chatId, {
            text: `🎬 بدأت مسابقة *${selectionLabel}*${mobileNote}!\nالنقاط المطلوبة للفوز: ${pending.target}\nبالتوفيق للجميع 🍀`,
          });
        } catch (e) {
          console.error("⚠️ فشل إرسال رسالة بدء المسابقة (تجاهلناه، نكمل لبدء السؤال الأول):", e);
        }
        await beginContest(chatId, sock, contest, senderId);
      } else {
        const contest = new Contest(chatId, sock, "general", Infinity, {
          roundsTarget: pending.roundsTarget,
          mobileOnly: pending.mobileOnly,
          hamzaMode: pending.hamzaMode,
          allowedPoolTypes: selected,
        });
        activeContests.set(chatId, contest);
        const mobileNote = pending.mobileOnly ? " 📱 (جوالات بس)" : "";
        try {
          await sock.sendMessage(chatId, {
            text: `🎬 بدأت مسابقة *${selectionLabel}*${mobileNote} (منوعة)!\nعدد الأسئلة الكلي: ${pending.roundsTarget}\nبالتوفيق للجميع 🍀`,
          });
        } catch (e) {
          console.error("⚠️ فشل إرسال رسالة بدء المسابقة المنوعة (تجاهلناه، نكمل لبدء السؤال الأول):", e);
        }
        await beginContest(chatId, sock, contest, senderId);
      }
      return;
    }
    // شخص ثاني غير اللي بدأ الأمر — نتجاهل رده بصمت (نسيبه يكمل مساره
    // الطبيعي لو صادف كان شي ثاني، القائمة تفضل معلّقة لصاحبها الأصلي)
  }

  // 🔢 رد المالك بأرقام النقاط المراد حذفها (بعد .ريسيت نقاط <فقرة> <شخص>).
  // الفحص الأول (size > 0) يخلي التكلفة صفر تقريباً على كل رسالة عادية
  if (pendingPointDeletion.size > 0 && (isOwner(senderId) || admins.isStaff(senderId, chatId)) && pendingPointDeletion.has(senderId)) {
    const pending = pendingPointDeletion.get(senderId);
    if (Date.now() > pending.expiresAt) {
      pendingPointDeletion.delete(senderId);
    } else if (/^[\d٠-٩\s,،و]+$/.test(text) && /[\d٠-٩]/.test(text)) {
      const nums = [...new Set(toAsciiDigits(text).split(/[\s,،و]+/).filter(Boolean).map(Number))];
      const total = pending.entries.length;
      if (nums.some((n) => !Number.isInteger(n) || n < 1 || n > total)) {
        await sock.sendMessage(chatId, { text: `⚠️ الأرقام لازم تكون من 1 إلى ${total} (حسب القائمة).` }, { quoted: msg });
        return;
      }
      pendingPointDeletion.delete(senderId);
      const selected = nums.map((n) => ({ n, entry: pending.entries[n - 1] }));
      const { removed, remaining } = adminPoints.deletePoints({
        leaderboard,
        personalHistory,
        poolType: pending.poolType,
        userId: pending.userId,
        entries: selected.map((x) => x.entry),
      });
      if (removed.length === 0) {
        await sock.sendMessage(chatId, { text: "⚠️ هذي النقاط انحذفت قبل كذا، ما تغيّر شي." }, { quoted: msg });
        return;
      }
      const removedKeys = new Set(removed.map((e) => `${e.ts}|${e.elapsed}`));
      const doneLines = selected
        .filter((x) => removedKeys.has(`${x.entry.ts}|${x.entry.elapsed}`))
        .map((x) => `${x.n}. ${x.entry.answer} ${formatSeconds(x.entry.elapsed)}`)
        .join("\n");
      const best = remaining[0];
      await sock.sendMessage(
        chatId,
        {
          text:
            `🗑️ تم حذف ${removed.length} نقطة من نقاط ${pending.shortType} الخاصة بـ ${pending.name} (من .نقاطي ومن التوب):\n${doneLines}` +
            (best ? `\n\nأفضل نقطة له الحين: ${best.answer} ${formatSeconds(best.elapsed)}` : "\n\nما بقي له نقاط بهذي الفقرة."),
        },
        { quoted: msg }
      );
      return;
    }
  }

  // 🔢 رد برقم بس لحل تشابه أسماء بأمر إداري معلّق (زي .ريسيت توب J18
  // لما فيه أكثر من J18 مسجلين) — لازم يكون صاحب البوت، وفيه أمر معلّق
  // له، والرسالة رقم صريح بس (عشان ما نتعارض مع إجابة عادية بمسابقة)
  if ((isOwner(senderId) || admins.isStaff(senderId, chatId)) && pendingDisambiguation.has(senderId) && /^\d+$/.test(text)) {
    const pending = pendingDisambiguation.get(senderId);
    if (Date.now() > pending.expiresAt) {
      pendingDisambiguation.delete(senderId);
    } else {
      const idx = parseInt(text, 10) - 1;
      const match = pending.matches[idx];
      if (match) {
        pendingDisambiguation.delete(senderId);
        await pending.onResolved(match.userId);
        return;
      }
      // رقم برا النطاق — نسيبه يكمل مساره الطبيعي (ممكن يكون إجابة لعبة)
    }
  }

  if (await handleMatsuriMessage(sock, msg, text, chatId, senderId)) return;

  // أمر مساعدة: يعطيك آيدي المحادثة عشان تحطه بـ config.json لو تبي تحصر البوت بقروب معين
  if (text === "شات الايدي" || text === "chat id") {
    await sock.sendMessage(chatId, { text: `آيدي هذي المحادثة:\n${chatId}` }, { quoted: msg });
    return;
  }

  // أمر تشخيصي: يعطيك آيديك الشخصي عشان نتأكد المنشن يشتغل صح
  if (text === "ايديي" || text === "my id") {
    await sock.sendMessage(chatId, { text: `آيديك بهذي المحادثة:\n${senderId}`, mentions: [senderId] }, { quoted: msg });
    return;
  }

  // أمر .ريم اوامر: قائمة كل الأوامر مصنفة
  // أمر .ريم اوامر: قائمة كل الأوامر مصنفة (النص نفسه بملف مستقل: helpText.js)
  if (text === ".ريم اوامر") {
    await sock.sendMessage(chatId, { text: helpMenus.MAIN }, { quoted: msg });
    return;
  }

  // 📖 أقسام المساعدة: .مسابقات / .تسجيل / .الترتيب للجميع. .المطور للمالك بس. .ادمن للادمنية والمالك (يعرض بس الأوامر المسموحة لهم)
  const SECTION_TEXT = { ".مسابقات": helpMenus.contestsText(blurImages.isEnabled(chatId)), ".تسجيل": helpMenus.REGISTRATION, ".الترتيب": helpMenus.RANKING };
  if (SECTION_TEXT[text]) {
    await sock.sendMessage(chatId, { text: SECTION_TEXT[text] }, { quoted: msg });
    return;
  }
  if (text === ".المطور") {
    if (!isOwner(senderId)) {
      await sock.sendMessage(chatId, { text: "⛔ هذا القسم للمطور فقط." }, { quoted: msg });
      return;
    }
    await sock.sendMessage(chatId, { text: helpMenus.buildOwnerMenu(blurImages.isEnabled(chatId)) }, { quoted: msg });
    return;
  }
  if (text === ".ادمن") {
    const owner = isOwner(senderId);
    const globalAdmin = admins.isAdmin(senderId);
    const chatAdmin = isGroupChat(chatId) && admins.isChatAdmin(senderId, chatId);
    if (!owner && !globalAdmin && !chatAdmin) {
      await sock.sendMessage(chatId, { text: "⛔ هذا القسم للادمنية والمطور فقط." }, { quoted: msg });
      return;
    }
    // المالك والادمن العام: كل الحزمة. ادمن الشات بس: أوامره المحصورة بالقروب
    const chatOnly = !owner && !globalAdmin && chatAdmin;
    const allowed = new Set(hideBlurKeys(chatOnly ? admins.chatPkgList() : admins.pkgList(), chatId));
    await sock.sendMessage(chatId, { text: helpMenus.buildAdminMenu(allowed, chatOnly) }, { quoted: msg });
    return;
  }

  // أمر .ستيكر — منطقه الكامل بملف مستقل: commands/sticker.js
  if (await handleStickerCommand(sock, msg, text, chatId)) return;
  // أمر .ستكر — نفس الفكرة بس بالطريقة القديمة لصنع الستيكر: commands/stickerOld.js
  if (await handleStickerOldCommand(sock, msg, text, chatId)) return;

// أمر .تسجيل جوال / .تسجيل خارجي [لقب]: يحدد نوع جهاز الشخص (بالثقة، بدون تحقق تقني)
// — مقفول بمجرد ما يسجل الشخص أول مرة، ما يقدر يغيّر نوعه مباشرة بعدها
// (حتى لو ألغى تسجيله)، لازم يمر بأمر .تغيير تسجيل (يحتاج موافقة المالك)
// 🏷️ اللقب (اختياري): يطلع مكان المنشن بالقوائم، مميز لشخص واحد، وتغييره يحتاج موافقة المالك
const regMatch = text.match(/^\.تسجيل (جوال|خارجي)(?: (.+))?$/);
if (regMatch) {
  const type = regMatch[1] === "جوال" ? "mobile" : "external";
  const typeLabel = type === "mobile" ? "جوال 📱" : "خارجي (كيبورد/لابتوب) 💻";
  const currentType = registration.getType(senderId);
  const lastType = registration.getLastType(senderId);

  // اللقب (لو انكتب): نتحقق منه أول، وما نسجل أصلاً لو فيه مشكلة
  let titleToSet = null;
  if (regMatch[2]) {
    const v = registration.validateTitle(regMatch[2]);
    if (!v.ok) {
      await sock.sendMessage(chatId, { text: `🚫 ${v.reason}` }, { quoted: msg });
      return;
    }
    if (!registration.isTitleAvailable(v.title, senderId)) {
      await sock.sendMessage(chatId, { text: `🚫 اللقب «${v.title}» محجوز لشخص ثاني، اختر لقب ثاني.` }, { quoted: msg });
      return;
    }
    titleToSet = v.title;
  }
  const existingTitle = registration.getTitle(senderId);

  if (currentType) {
    if (currentType === type) {
      if (titleToSet && !existingTitle) {
        await registration.setTitle(senderId, titleToSet);
        await sock.sendMessage(chatId, { text: `✅ تم تسجيل لقبك: ${titleToSet}` }, { quoted: msg });
      } else if (titleToSet) {
        await sock.sendMessage(
          chatId,
          { text: `عندك لقب (${existingTitle}). لتغييره: .تغيير لقب ${titleToSet} (يحتاج موافقة صاحب البوت).` },
          { quoted: msg }
        );
      } else {
        await sock.sendMessage(chatId, { text: `أنت مسجل بالفعل كـ${typeLabel}.` }, { quoted: msg });
      }
    } else {
      const otherLabel = type === "mobile" ? "جوال" : "خارجي";
      await sock.sendMessage(
        chatId,
        {
          text: `🚫 ما تقدر تغيّر نوع تسجيلك مباشرة. استخدم: .تغيير تسجيل ${otherLabel} (يحتاج موافقة صاحب البوت).`,
        },
        { quoted: msg }
      );
    }
    return;
  }

  if (lastType && lastType !== type) {
    const lastLabel = lastType === "mobile" ? "جوال" : "خارجي";
    const otherLabel = type === "mobile" ? "جوال" : "خارجي";
    await sock.sendMessage(
      chatId,
      {
        text: `🚫 كنت مسجل سابقاً كـ${lastLabel}. ما تقدر تسجل بنوع مختلف مباشرة. استخدم: .تغيير تسجيل ${otherLabel} (يحتاج موافقة صاحب البوت)، أو سجّل بنفس نوعك القديم (${lastLabel}).`,
      },
      { quoted: msg }
    );
    return;
  }

  await registration.register(senderId, type, msg.pushName, titleToSet);
  const finalTitle = registration.getTitle(senderId);
  await sock.sendMessage(
    chatId,
    { text: `✅ تم تسجيلك كـ: ${typeLabel}${finalTitle ? `\n🏷️ لقبك: ${finalTitle}` : ""}` },
    { quoted: msg }
  );
  return;
}

// أمر .لقب <اللقب>: يضبط لقبك (لو ما عندك لقب). تغييره بعدين: .تغيير لقب
const titleCmd = text.match(/^\.لقب (.+)$/);
if (titleCmd) {
  if (!registration.getType(senderId)) {
    await sock.sendMessage(chatId, { text: "سجّل أول: .تسجيل جوال <لقبك> أو .تسجيل خارجي <لقبك>" }, { quoted: msg });
    return;
  }
  const v = registration.validateTitle(titleCmd[1]);
  if (!v.ok) {
    await sock.sendMessage(chatId, { text: `🚫 ${v.reason}` }, { quoted: msg });
    return;
  }
  const existingTitle = registration.getTitle(senderId);
  if (existingTitle) {
    const same = registration.titleOwner(v.title) === senderId;
    await sock.sendMessage(
      chatId,
      { text: same ? `هذا لقبك الحالي (${existingTitle}).` : `عندك لقب (${existingTitle}). لتغييره: .تغيير لقب ${v.title} (يحتاج موافقة صاحب البوت).` },
      { quoted: msg }
    );
    return;
  }
  if (!registration.isTitleAvailable(v.title, senderId)) {
    await sock.sendMessage(chatId, { text: `🚫 اللقب «${v.title}» محجوز لشخص ثاني، اختر لقب ثاني.` }, { quoted: msg });
    return;
  }
  await registration.setTitle(senderId, v.title);
  await sock.sendMessage(chatId, { text: `✅ تم تسجيل لقبك: ${v.title}` }, { quoted: msg });
  return;
}

// أمر .لقبي: لقبك المسجّل + نقاطك (مجموع السجل: فنشات بمتنافسين أو أكثر) + عدد الفنشات اللي شاركت فيها (بدون المستمرة)
if (text === ".لقبي") {
  if (registration.isDormant(senderId)) {
    await sock.sendMessage(
      chatId,
      { text: "⏸️ تسجيلك انشال لأنك ما استخدمت البوت من فترة. بياناتك محفوظة، وترجع لك بعد ما تسجل من جديد: .تسجيل جوال أو .تسجيل خارجي" },
      { quoted: msg }
    );
    return;
  }
  const myTitle = registration.getTitle(senderId);
  if (!myTitle) {
    const text0 = registration.getType(senderId)
      ? "ما عندك لقب مسجّل. اكتب: .لقب <لقبك>"
      : "سجّل أول: .تسجيل جوال <لقبك> أو .تسجيل خارجي <لقبك>";
    await sock.sendMessage(chatId, { text: text0 }, { quoted: msg });
    return;
  }
  const st = standings.getUser(senderId) || { points: 0, contests: 0 };
  await sock.sendMessage(chatId, { text: templates.formatMyTitle({ title: myTitle, points: st.points, contests: st.contests }) }, { quoted: msg });
  return;
}

// أمر .تغيير لقب <اللقب الجديد>: يرسل طلب لصاحب البوت بالخاص (قبول/رفض)
const changeTitleMatch = text.match(/^\.تغيير لقب (.+)$/);
if (changeTitleMatch) {
  if (!registration.getType(senderId)) {
    await sock.sendMessage(chatId, { text: "سجّل أول: .تسجيل جوال <لقبك> أو .تسجيل خارجي <لقبك>" }, { quoted: msg });
    return;
  }
  const v = registration.validateTitle(changeTitleMatch[1]);
  if (!v.ok) {
    await sock.sendMessage(chatId, { text: `🚫 ${v.reason}` }, { quoted: msg });
    return;
  }
  const existingTitle = registration.getTitle(senderId);
  if (!existingTitle) {
    await sock.sendMessage(chatId, { text: "ما عندك لقب للتغيير. اكتب: .لقب <لقبك>" }, { quoted: msg });
    return;
  }
  if (registration.titleOwner(v.title) === senderId) {
    await sock.sendMessage(chatId, { text: `هذا لقبك الحالي (${existingTitle}).` }, { quoted: msg });
    return;
  }
  if (!registration.isTitleAvailable(v.title, senderId)) {
    await sock.sendMessage(chatId, { text: `🚫 اللقب «${v.title}» محجوز لشخص ثاني، اختر لقب ثاني.` }, { quoted: msg });
    return;
  }
  if (!ownerJid()) {
    await sock.sendMessage(chatId, { text: "⚠️ ما فيه صاحب بوت محدد حالياً بالإعدادات، تواصل مع المسؤول يدوياً." }, { quoted: msg });
    return;
  }
  const r = changeRequests.create({ kind: "title", userId: senderId, chatId, value: v.title });
  const ok = await sendOwnerRequest(sock, r, msg.pushName);
  if (!ok) await changeRequests.remove(r.id);
  await sock.sendMessage(
    chatId,
    { text: ok ? "📨 تم إرسال طلب تغيير لقبك لصاحب البوت، وبيجيك الرد هنا." : "⚠️ تعذّر إرسال الطلب لصاحب البوت، حاول لاحقاً." },
    { quoted: msg }
  );
  return;
}

// أمر .تغيير تسجيل جوال/خارجي: يرسل طلب تغيير لصاحب البوت بالخاص (يحتاج موافقته)
const changeMatch = text.match(/^\.تغيير تسجيل (جوال|خارجي)$/);
if (changeMatch) {
  const requestedType = changeMatch[1] === "جوال" ? "mobile" : "external";
  const requestedLabel = TYPE_LABELS[requestedType];
  const currentType = registration.getLastType(senderId);

  if (currentType === requestedType) {
    await sock.sendMessage(chatId, { text: `أنت مسجل بالفعل كـ${requestedLabel}.` }, { quoted: msg });
    return;
  }

  if (!ownerJid()) {
    await sock.sendMessage(
      chatId,
      { text: "⚠️ ما فيه صاحب بوت محدد حالياً بالإعدادات، تواصل مع المسؤول يدوياً." },
      { quoted: msg }
    );
    return;
  }

  const r = changeRequests.create({ kind: "type", userId: senderId, chatId, value: requestedType });
  const ok = await sendOwnerRequest(sock, r, msg.pushName);
  if (!ok) await changeRequests.remove(r.id);
  await sock.sendMessage(
    chatId,
    { text: ok ? "📨 تم إرسال طلب تغيير تسجيلك لصاحب البوت، وبيجيك الرد هنا." : "⚠️ تعذّر إرسال الطلب لصاحب البوت، حاول لاحقاً." },
    { quoted: msg }
  );
  return;
}

// أوامر .قبول <رقم> / .رفض <رقم> — لصاحب البوت بس (غالباً بالخاص). بدون رقم: رد على رسالة الطلب،
// أو لو فيه طلب واحد معلّق ينفّذ عليه
const decideMatch = text.match(/^\.(قبول|رفض)(?:\s+(\d+))?$/);
if (decideMatch) {
  if (!isOwner(senderId)) {
    await sock.sendMessage(chatId, { text: "⛔ هذا الأمر مخصص لصاحب البوت بس." }, { quoted: msg });
    return;
  }
  let req = null;
  if (decideMatch[2]) {
    req = changeRequests.get(parseInt(decideMatch[2], 10));
  } else {
    const ctx = msg.message && msg.message.extendedTextMessage && msg.message.extendedTextMessage.contextInfo;
    req = ctx ? changeRequests.findByOwnerMsgId(ctx.stanzaId) : null;
    if (!req) {
      const all = changeRequests.list();
      if (all.length === 1) req = all[0];
      else {
        await sock.sendMessage(
          chatId,
          { text: all.length === 0 ? "ما فيه طلبات معلّقة." : `فيه ${all.length} طلبات معلّقة، حدد الرقم: ${all.map((r) => `#${r.id}`).join(" ")}\nمثال: .${decideMatch[1]} ${all[0].id}` },
          { quoted: msg }
        );
        return;
      }
    }
  }
  if (!req) {
    await sock.sendMessage(chatId, { text: "ما لقيت هذا الطلب (يمكن انتهت مدته أو اتنفذ)." }, { quoted: msg });
    return;
  }
  const ownerText = await decideRequest(sock, req, decideMatch[1] === "قبول");
  await sock.sendMessage(chatId, { text: ownerText, mentions: [req.userId] }, { quoted: msg });
  return;
}

// أوامر قديمة .قبول تغيير @شخص / .رفض تغيير @شخص (بالقروب) — لسا تشتغل لطلبات تغيير التسجيل
const acceptChangeMatch = text.match(/^\.قبول تغيير(?:\s+(.+))?$/);
if (acceptChangeMatch) {
  if (!isOwner(senderId)) {
    await sock.sendMessage(chatId, { text: "⛔ هذا الأمر مخصص لصاحب البوت بس." }, { quoted: msg });
    return;
  }
  await resolveTargetOrAsk(sock, chatId, msg, senderId, acceptChangeMatch[1], "استخدم الأمر مع منشن أو اسم للشخص: .قبول تغيير @الشخص", async (target) => {
    const req = changeRequests.findByUser(target, "type");
    if (!req) {
      await sock.sendMessage(chatId, { text: "ما فيه طلب تغيير معلّق لهذا الشخص." }, { quoted: msg });
      return;
    }
    const ownerText = await decideRequest(sock, req, true);
    await sock.sendMessage(chatId, { text: ownerText, mentions: [target] }, { quoted: msg });
  });
  return;
}

const rejectChangeMatch = text.match(/^\.رفض تغيير(?:\s+(.+))?$/);
if (rejectChangeMatch) {
  if (!isOwner(senderId)) {
    await sock.sendMessage(chatId, { text: "⛔ هذا الأمر مخصص لصاحب البوت بس." }, { quoted: msg });
    return;
  }
  await resolveTargetOrAsk(sock, chatId, msg, senderId, rejectChangeMatch[1], "استخدم الأمر مع منشن أو اسم للشخص: .رفض تغيير @الشخص", async (target) => {
    const req = changeRequests.findByUser(target, "type");
    if (!req) {
      await sock.sendMessage(chatId, { text: "ما فيه طلب تغيير معلّق لهذا الشخص." }, { quoted: msg });
      return;
    }
    const ownerText = await decideRequest(sock, req, false);
    await sock.sendMessage(chatId, { text: ownerText, mentions: [target] }, { quoted: msg });
  });
  return;
}

  // أمر .الغاء تسجيل (أو إلغاء): يمسح تسجيلك وكل سجلاتك (توب وسجل) بالكامل
  if (text === ".الغاء تسجيل" || text === ".إلغاء تسجيل") {
    await registration.unregister(senderId);
    leaderboard.removeUser(senderId);
    personalHistory.removeUser(senderId);
    standings.removeUser(senderId);
    await sock.sendMessage(chatId, { text: "🗑️ تم إلغاء تسجيلك، وحذف كل سجلاتك من .توب و.سجل." }, { quoted: msg });
    return;
  }

  // ═══ الادمنية وحزمة الأوامر والحصانة وترتيب التسجيلات (كلها لصاحب البوت بس) ═══
  // الادمن (.ترقية ادمن) يستخدم أوامر "الحزمة" بس، وما يقدر يستخدمها ضد صاحب البوت أو شخص عليه حصانة
  const ownerOnlyDeny = () => sock.sendMessage(chatId, { text: "⛔ هذا الأمر مخصص لصاحب البوت بس." }, { quoted: msg });
  const pkgBullets = (arr) => (arr.length ? arr.map((k) => `- .${k}`).join("\n") : "- ما فيه");
  const pkgText = () => hideBlurKeys(admins.pkgList(), chatId).map((k) => "." + k).join("، ") || "(فاضية)";

  const promoteMatch = text.match(/^\.ترقي[ةه] [اإ]داري[ةه]?(?:\s+(.+))?$/);
  if (promoteMatch) {
    if (!isOwner(senderId)) return ownerOnlyDeny();
    await resolveTargetOrAsk(sock, chatId, msg, senderId, promoteMatch[1], "استخدم الأمر مع منشن: .ترقية اداريه @الشخص", async (target) => {
      if (isOwner(target)) {
        await sock.sendMessage(chatId, { text: "أنت صاحب البوت أصلاً 😄" }, { quoted: msg });
        return;
      }
      if (admins.isAdmin(target)) {
        await sock.sendMessage(chatId, { text: "هو ادمن أصلاً.", mentions: [target] }, { quoted: msg });
        return;
      }
      admins.addAdmin(target);
      await sock.sendMessage(
        chatId,
        { text: `✅ تمت ترقية @${target.split("@")[0]} ادمن.\n\n> 📦 أوامره:\n${pkgBullets(hideBlurKeys(admins.pkgList(), chatId))}`, mentions: [target] },
        { quoted: msg }
      );
    });
    return;
  }

  const demoteMatch = text.match(/^\.[اإ]عفاء [اإ]داري[ةه]?(?:\s+(.+))?$/);
  if (demoteMatch) {
    if (!isOwner(senderId)) return ownerOnlyDeny();
    await resolveTargetOrAsk(sock, chatId, msg, senderId, demoteMatch[1], "استخدم الأمر مع منشن: .اعفاء اداري @الشخص", async (target) => {
      if (!admins.isAdmin(target)) {
        await sock.sendMessage(chatId, { text: "هذا الشخص مو ادمن.", mentions: [target] }, { quoted: msg });
        return;
      }
      admins.removeAdmin(target);
      await sock.sendMessage(chatId, { text: `✅ تم تنزيل @${target.split("@")[0]} من الادمن.`, mentions: [target] }, { quoted: msg });
    });
    return;
  }

  const immuneMatch = text.match(/^\.حصانة(?:\s+(.+))?$/);
  if (immuneMatch) {
    if (!isOwner(senderId)) return ownerOnlyDeny();
    await resolveTargetOrAsk(sock, chatId, msg, senderId, immuneMatch[1], "استخدم الأمر مع منشن: .حصانة @الشخص", async (target) => {
      admins.addImmune(target);
      await sock.sendMessage(
        chatId,
        { text: `🛡️ صار @${target.split("@")[0]} عليه حصانة: الادمنية ما يقدرون يستخدمون أوامرهم ضده.`, mentions: [target] },
        { quoted: msg }
      );
    });
    return;
  }

  const unImmuneMatch = text.match(/^\.(?:الغاء|إلغاء) حصانة(?:\s+(.+))?$/);
  if (unImmuneMatch) {
    if (!isOwner(senderId)) return ownerOnlyDeny();
    await resolveTargetOrAsk(sock, chatId, msg, senderId, unImmuneMatch[1], "استخدم الأمر مع منشن: .الغاء حصانة @الشخص", async (target) => {
      admins.removeImmune(target);
      await sock.sendMessage(chatId, { text: `✅ انشالت الحصانة عن @${target.split("@")[0]}.`, mentions: [target] }, { quoted: msg });
    });
    return;
  }

  // .اضافة امر <اسم الأمر> / .حذف امر <اسم الأمر> (أو .حذف <اسم الأمر>): تعديل حزمة الادمن
  // 📦 .اضافة امر_شات <أمر> / .حذف امر_شات <أمر>: حزمة ادمنز الشات (مستقلة عن حزمة الادمن العام)
  const chatPkgAddMatch = text.match(/^\.(?:اضافة|إضافة) امر[_ ]شات\s+(.+)$/);
  if (chatPkgAddMatch) {
    if (!isOwner(senderId)) return ownerOnlyDeny();
    const key = admins.resolveKey(chatPkgAddMatch[1]);
    if (!key) {
      await sock.sendMessage(chatId, { text: `⚠️ ما أعرف هذا الأمر. الأوامر اللي تنضاف:\n${hideBlurKeys(admins.DELEGABLE, chatId).map((k) => "." + k).join("، ")}` }, { quoted: msg });
      return;
    }
    if (admins.BLUR_KEYS.includes(key) && !blurImages.isEnabled(chatId)) {
      pendingYesNo.set(`${chatId}|${senderId}`, { kind: "pkgblur", scope: "chat", key, until: Date.now() + YESNO_TTL_MS });
      await sock.sendMessage(chatId, { text: `⚠️ القروب غير مفعل فيه فقرة التغبيش، هل تريد اضافته رغم ذلك؟ (نعم/لا)` }, { quoted: msg });
      return;
    }
    const added = admins.chatPkgAdd(key);
    const warn = admins.isChatScoped(key) ? "" : "\n⚠️ هذا الأمر يمس بيانات كل القروبات (مو محصور بقروب)، ادمن الشات بيقدر يستخدمه.";
    await sock.sendMessage(chatId, { text: (added ? `✅ انضاف .${key} لحزمة ادمنز الشات.` : `.${key} موجود بحزمة ادمنز الشات أصلاً.`) + warn }, { quoted: msg });
    return;
  }
  const chatPkgDelMatch = text.match(/^\.حذف امر[_ ]شات\s+(.+)$/);
  if (chatPkgDelMatch) {
    if (!isOwner(senderId)) return ownerOnlyDeny();
    const key = admins.resolveKey(chatPkgDelMatch[1]);
    if (!key) {
      await sock.sendMessage(chatId, { text: `⚠️ ما أعرف هذا الأمر. حزمة ادمنز الشات الحين: ${hideBlurKeys(admins.chatPkgList(), chatId).map((k) => "." + k).join("، ") || "(فاضية)"}` }, { quoted: msg });
      return;
    }
    await sock.sendMessage(chatId, { text: admins.chatPkgRemove(key) ? `✅ انحذف .${key} من حزمة ادمنز الشات.` : `.${key} مو بحزمة ادمنز الشات أصلاً.` }, { quoted: msg });
    return;
  }

  const pkgAddMatch = text.match(/^\.(?:اضافة|إضافة) امر\s+(.+)$/);
  if (pkgAddMatch) {
    if (!isOwner(senderId)) return ownerOnlyDeny();
    const key = admins.resolveKey(pkgAddMatch[1]);
    if (!key) {
      await sock.sendMessage(chatId, { text: `⚠️ ما أعرف هذا الأمر. الأوامر اللي تنضاف للحزمة:\n${hideBlurKeys(admins.DELEGABLE, chatId).map((k) => "." + k).join("، ")}\n(لحزمة ادمنز الشات: .اضافة امر_شات <الأمر>)` }, { quoted: msg });
      return;
    }
    if (admins.BLUR_KEYS.includes(key) && !blurImages.isEnabled(chatId)) {
      pendingYesNo.set(`${chatId}|${senderId}`, { kind: "pkgblur", scope: "general", key, until: Date.now() + YESNO_TTL_MS });
      await sock.sendMessage(chatId, { text: `⚠️ القروب غير مفعل فيه فقرة التغبيش، هل تريد اضافته رغم ذلك؟ (نعم/لا)` }, { quoted: msg });
      return;
    }
    const added = admins.pkgAdd(key);
    await sock.sendMessage(chatId, { text: added ? `✅ انضاف .${key} لحزمة الادمن.\nالحزمة الحين: ${pkgText()}` : `.${key} موجود بالحزمة أصلاً.` }, { quoted: msg });
    return;
  }

  const pkgDelMatch = text.match(/^\.حذف (امر\s+)?(.+)$/);
  if (pkgDelMatch) {
    const explicit = !!pkgDelMatch[1];
    const key = admins.resolveKey(pkgDelMatch[2]);
    // بدون كلمة "امر": نتدخل بس لو الاسم أمر معروف (وما يبدأ بـ"سجل" — لأن .حذف سجل <أرقام> أمر ثاني)، غير كذا نمرره للأوامر بعدنا
    if (explicit || (key && !key.startsWith("سجل"))) {
      if (!isOwner(senderId)) return ownerOnlyDeny();
      if (!key) {
        await sock.sendMessage(chatId, { text: `⚠️ ما أعرف هذا الأمر. الحزمة الحين: ${pkgText()}` }, { quoted: msg });
        return;
      }
      const removed = admins.pkgRemove(key);
      await sock.sendMessage(chatId, { text: removed ? `✅ انحذف .${key} من حزمة الادمن.\nالحزمة الحين: ${pkgText()}` : `.${key} مو بالحزمة أصلاً.` }, { quoted: msg });
      return;
    }
  }

  // 🔒 .قفل الاوامر / .فتح الاوامر: يقفل/يفتح أوامر البوت بهذا الشات. تشتغل للمالك، وللادمنية لو الأمر بحزمتهم (والافتراضي إنها فيها)
  if (text === ".قفل الاوامر" || text === ".فتح الاوامر") {
    if (!canRun(senderId, text, chatId)) return ownerOnlyDeny();
    if (!isGroupChat(chatId)) {
      await sock.sendMessage(chatId, { text: "هذا الأمر للقروبات بس." }, { quoted: msg });
      return;
    }
    const wantLock = text === ".قفل الاوامر";
    if (wantLock === admins.isChatLocked(chatId)) {
      await sock.sendMessage(chatId, { text: wantLock ? "الشات مقفول أصلاً." : "الشات مفتوح أصلاً." }, { quoted: msg });
      return;
    }
    if (wantLock) admins.lockChat(chatId);
    else admins.unlockChat(chatId);
    await sock.sendMessage(
      chatId,
      { text: wantLock ? "🔒 تم قفل الشات: أوامر البوت هنا للمالك والادمنية بس.\nلفتحه: .فتح الاوامر" : "🔓 تم فتح الشات: أوامر البوت متاحة للجميع." },
      { quoted: msg }
    );
    return;
  }

  // 👮 .ترقية شات @ / .تنزيل شات @ (للمالك بس): ادمن بهذا القروب فقط — يستخدم أوامر الحزمة هنا وما يقدر بقروبات ثانية
  const promoteChatMatch = text.match(/^\.ترقي[ةه] [اأ]دمن(?:\s+(.+))?$/);
  if (promoteChatMatch) {
    if (!isOwner(senderId)) return ownerOnlyDeny();
    if (!isGroupChat(chatId)) {
      await sock.sendMessage(chatId, { text: "هذا الأمر للقروبات بس." }, { quoted: msg });
      return;
    }
    await resolveTargetOrAsk(sock, chatId, msg, senderId, promoteChatMatch[1], "استخدم الأمر مع منشن: .ترقية ادمن @الشخص", async (target) => {
      if (isOwner(target)) {
        await sock.sendMessage(chatId, { text: "أنت صاحب البوت أصلاً 😄" }, { quoted: msg });
        return;
      }
      if (admins.isAdmin(target)) {
        await sock.sendMessage(chatId, { text: "هو ادمن عام أصلاً (صلاحياته بكل القروبات).", mentions: [target] }, { quoted: msg });
        return;
      }
      if (admins.isChatAdmin(target, chatId)) {
        await sock.sendMessage(chatId, { text: "هو ادمن بهذا الشات أصلاً.", mentions: [target] }, { quoted: msg });
        return;
      }
      admins.addChatAdmin(chatId, target);
      await sock.sendMessage(
        chatId,
        { text: `✅ تمت ترقية @${target.split("@")[0]} ادمن بهذا الشات فقط.\n\n> 📦 أوامره (هنا بس):\n${pkgBullets(hideBlurKeys(admins.chatPkgList(), chatId))}`, mentions: [target] },
        { quoted: msg }
      );
    });
    return;
  }

  const demoteChatMatch = text.match(/^\.خفض (?:ادمن|أدمن)(?:\s+(.+))?$/);
  if (demoteChatMatch) {
    if (!isOwner(senderId)) return ownerOnlyDeny();
    if (!isGroupChat(chatId)) {
      await sock.sendMessage(chatId, { text: "هذا الأمر للقروبات بس." }, { quoted: msg });
      return;
    }
    await resolveTargetOrAsk(sock, chatId, msg, senderId, demoteChatMatch[1], "استخدم الأمر مع منشن: .خفض ادمن @الشخص", async (target) => {
      if (!admins.isChatAdmin(target, chatId)) {
        await sock.sendMessage(chatId, { text: "هذا الشخص مو ادمن بهذا الشات.", mentions: [target] }, { quoted: msg });
        return;
      }
      admins.removeChatAdmin(chatId, target);
      await sock.sendMessage(chatId, { text: `✅ تم تنزيل @${target.split("@")[0]} من ادمن هذا الشات.`, mentions: [target] }, { quoted: msg });
    });
    return;
  }

  // 🔕 .الغ_منشن @ / رد / اسم مسجل / رقم  → ما ينمنشن بـ.منشن الجماعي | .رجع_منشن يرجّعه
  const optMatch = text.match(/^\.(الغ_منشن|رجع_منشن)(?:\s+(.+))?$/);
  if (optMatch) {
    if (!canRun(senderId, text, chatId)) return ownerOnlyDeny();
    if (!isGroupChat(chatId)) {
      await sock.sendMessage(chatId, { text: "هذا الأمر للقروبات بس." }, { quoted: msg });
      return;
    }
    const undo = optMatch[1] === "رجع_منشن";
    const targets = [];
    const mentionedAll = groupBulk.allTargets(msg);
    if (mentionedAll.length) targets.push(...mentionedAll);
    else {
      const rest = (optMatch[2] || "").trim();
      const typed = groupBulk.typedNumbers(rest);
      if (typed.length) targets.push(...typed);
      else if (rest) {
        const r = resolveTarget(msg, rest);
        if (r.userId) targets.push(r.userId);
        else if (r.error === "range") {
          await sock.sendMessage(chatId, { text: r.message }, { quoted: msg });
          return;
        } else if (r.error === "ambiguous") {
          await sock.sendMessage(chatId, { text: "⚠️ أكثر من شخص بنفس الاسم، استخدم منشن أو رقم جواله." }, { quoted: msg });
          return;
        }
      }
    }
    if (!targets.length) {
      await sock.sendMessage(chatId, { text: `استخدم: .${optMatch[1]} @منشن (أو رد على رسالته، أو اسمه المسجل، أو رقمه)` }, { quoted: msg });
      return;
    }
    let meta = null;
    try {
      meta = await sock.groupMetadata(chatId);
    } catch (e) {
      /* نكمل بدون ميتا */
    }
    const changed = [];
    for (const t of targets) if (undo ? groupBulk.optIn(meta, t, "general") : groupBulk.optOut(meta, t, "general")) changed.push(t);
    await sock.sendMessage(
      chatId,
      { text: changed.length ? `${undo ? "🔔 رجعناه للمنشن الجماعي" : "🔕 ما راح ينمنشن بالمنشن الجماعي"}: ${changed.map((t) => "@" + t.split("@")[0]).join(" ")}` : undo ? "ما كان ملغي منشنه أصلاً." : "منشنه ملغي أصلاً.", mentions: changed },
      { quoted: msg }
    );
    return;
  }

  // 📢 .منشن [رسالة]: يمنشن كل أعضاء القروب (للمالك والادمنية لو الأمر بحزمتهم، وادمن الشات بقروبه)
  const mentionAllMatch = text.match(/^\.منشن(?:\s+(.+))?$/);
  if (mentionAllMatch) {
    if (!canRun(senderId, text, chatId)) return ownerOnlyDeny();
    if (!isGroupChat(chatId)) {
      await sock.sendMessage(chatId, { text: "هذا الأمر للقروبات بس." }, { quoted: msg });
      return;
    }
    let meta;
    try {
      meta = await sock.groupMetadata(chatId);
    } catch (e) {
      await sock.sendMessage(chatId, { text: "⚠️ ما قدرت أجيب أعضاء القروب، حاول بعد شوي." }, { quoted: msg });
      return;
    }
    const botP = groupTools.botParticipant(meta, sock.user);
    const blocks = groupTools.mentionBlocks(groupBulk.filterOptOut(meta.participants, "general"), { exclude: botP ? [botP.id] : [], note: mentionAllMatch[1] || "" });
    for (const b of blocks) await sock.sendMessage(chatId, { text: b.text, mentions: b.mentions });
    return;
  }

  // 👑 .ترقية @ / .خفض @ (بدون كلمة ثانية — للمالك، وللادمنية لو بحزمتهم وهم مشرفين بالقروب): يرقّي عضو لمشرف بالقروب أو يخفضه، لو البوت نفسه مشرف
  // (.ترقية ادمن / .ترقية اداريه وأشباههم عولجت قبل ما نوصل هنا)
  const waAdminMatch = text.match(/^\.(ترقي[ةه]|رفع|خفض|تنزيل)(?:\s+(.+))?$/);
  if (waAdminMatch) {
    if (!canRun(senderId, text, chatId)) return ownerOnlyDeny();
    if (!isGroupChat(chatId)) {
      await sock.sendMessage(chatId, { text: "هذا الأمر للقروبات بس." }, { quoted: msg });
      return;
    }
    const action = /^(ترقي|رفع)/.test(waAdminMatch[1]) ? "promote" : "demote";
    // 👥 أكثر من منشن بنفس الأمر: ينفّذ على الكل دفعة وحدة
    const many = groupBulk.allTargets(msg);
    if (many.length > 1) {
      let meta;
      try {
        meta = await sock.groupMetadata(chatId);
      } catch (e) {
        await sock.sendMessage(chatId, { text: "⚠️ ما قدرت أجيب بيانات القروب، حاول بعد شوي." }, { quoted: msg });
        return;
      }
      if (!isOwner(senderId) && !groupTools.isAdminParticipant(groupTools.findParticipant(meta, senderId))) {
        await sock.sendMessage(chatId, { text: "⚠️ لازم تكون مشرف بالقروب عشان تستخدم هذا الأمر." }, { quoted: msg });
        return;
      }
      if (!groupTools.isAdminParticipant(groupTools.botParticipant(meta, sock.user))) {
        await sock.sendMessage(chatId, { text: "⚠️ البوت مو مشرف بهذا القروب. اعطني إشراف أول." }, { quoted: msg });
        return;
      }
      const r = await groupBulk.bulkAdmin(sock, chatId, meta, many, action, (id) => targetBlockReason(senderId, id));
      await sock.sendMessage(chatId, { text: r.text, mentions: r.mentions }, { quoted: msg });
      return;
    }
    await resolveTargetOrAsk(sock, chatId, msg, senderId, waAdminMatch[2], `استخدم الأمر مع منشن: .${waAdminMatch[1]} @الشخص`, async (target) => {
      let meta;
      try {
        meta = await sock.groupMetadata(chatId);
      } catch (e) {
        await sock.sendMessage(chatId, { text: "⚠️ ما قدرت أجيب بيانات القروب، حاول بعد شوي." }, { quoted: msg });
        return;
      }
      if (!isOwner(senderId) && !groupTools.isAdminParticipant(groupTools.findParticipant(meta, senderId))) {
        await sock.sendMessage(chatId, { text: "⚠️ لازم تكون مشرف بالقروب عشان تستخدم هذا الأمر." }, { quoted: msg });
        return;
      }
      if (!groupTools.isAdminParticipant(groupTools.botParticipant(meta, sock.user))) {
        await sock.sendMessage(chatId, { text: "⚠️ ما أقدر أرقّي أو أنزّل لأن البوت مو مشرف بهذا القروب. اعطني إشراف أول." }, { quoted: msg });
        return;
      }
      const tp = groupTools.findParticipant(meta, target);
      if (!tp) {
        await sock.sendMessage(chatId, { text: "هذا الشخص مو موجود بالقروب.", mentions: [target] }, { quoted: msg });
        return;
      }
      const isAdm = groupTools.isAdminParticipant(tp);
      if (action === "promote" && isAdm) {
        await sock.sendMessage(chatId, { text: "هو مشرف أصلاً.", mentions: [tp.id] }, { quoted: msg });
        return;
      }
      if (action === "demote" && !isAdm) {
        await sock.sendMessage(chatId, { text: "هو مو مشرف أصلاً.", mentions: [tp.id] }, { quoted: msg });
        return;
      }
      if (action === "demote" && tp.admin === "superadmin") {
        await sock.sendMessage(chatId, { text: "⚠️ هذا منشئ القروب، ما أقدر أنزّله.", mentions: [tp.id] }, { quoted: msg });
        return;
      }
      try {
        const res = await sock.groupParticipantsUpdate(chatId, [tp.id], action);
        const stt = res && res[0] && res[0].status;
        if (stt && !String(stt).startsWith("2")) throw new Error(`status ${stt}`);
        await sock.sendMessage(
          chatId,
          { text: action === "promote" ? `✅ تمت ترقية @${tp.id.split("@")[0]} لمشرف بالقروب.` : `✅ تم تنزيل @${tp.id.split("@")[0]} من الإشراف.`, mentions: [tp.id] },
          { quoted: msg }
        );
      } catch (e) {
        console.error("⚠️ فشل تغيير إشراف القروب:", e && e.message);
        await sock.sendMessage(chatId, { text: "⚠️ ما قدرت أنفّذ، تأكد إن البوت مشرف وإن الشخص بالقروب." }, { quoted: msg });
      }
    });
    return;
  }

  // ☁️ صور Cloudinary: .ضف <اسم> [إجابات] (مع صورة، أو بالرد على صورة) / .حذف صورة <اسم> [رقم] / .قائمة_ص
  //   الإجابات: بدائل نفس الإجابة بـ"|"، وأكثر من إجابة مطلوبة (مثل صورة تعداد) بـ"+"  مثال: .ضف bigmam بيغ+مام
  //   نفس الشخصية بصورة ثانية: .ضف naruto (بدون إجابات) — تاخذ إجابات صورها السابقة
  // ➕ .ضف كت <كلمات> / .ضف تع <عدد> <سؤال>|<إجابات> / .ضف س <سؤال>|<إجابات>  (تنحفظ بالقاعدة وتندمج مع بنوك الملفات)
  const addDataMatch = text.match(/^\.ضف\s+(كت|تع|س)(?=\s|$)([\s\S]*)$/);
  if (addDataMatch) {
    if (!canRun(senderId, text, chatId)) return ownerOnlyDeny();
    const which = addDataMatch[1];
    const rest = (addDataMatch[2] || "").trim();
    const usages = {
      كت: "استخدم: .ضف كت <كلمات بينها مسافة>\nالاسم المركب بـ+ ، مثال: .ضف كت يامامورا اول+مايت رينجي",
      تع: "استخدم: .ضف تع <العدد المطلوب> <السؤال>|<الإجابات بينها مسافة>\nمثال: .ضف تع 3 ملوك شياطين|انوس موزان ريمورو\nالإجابة المركبة بـ+ ، مثال: ميس+لوف نوا بيغ+توب",
      س: "استخدم: .ضف س <السؤال>|<الإجابات بينها مسافة>\nأي إجابة منها صحيحة، و+ تعني كلمتين مع بعض كإجابة وحدة\nمثال: .ضف س البطل رقم واحد|اول+مايت اولمايت توشينوري",
    };
    if (!rest) {
      await sock.sendMessage(chatId, { text: usages[which] }, { quoted: msg });
      return;
    }
    let kind;
    let cands;
    if (which === "كت") {
      kind = "words";
      cands = extraData.parseWords(rest);
      if (!cands.length) {
        await sock.sendMessage(chatId, { text: usages[which] }, { quoted: msg });
        return;
      }
    } else {
      const p = which === "تع" ? extraData.parseCount(rest) : extraData.parseQuestion(rest);
      if (p.error) {
        await sock.sendMessage(chatId, { text: `⚠️ ${p.error}\n${usages[which]}` }, { quoted: msg });
        return;
      }
      if (which === "تع") {
        kind = "counts";
        cands = [{ topic: p.topic, required: p.required, answers: p.answers }];
      } else {
        kind = "questions";
        cands = [{ question: p.question, answers: p.answers }];
      }
    }
    try {
      const file = kind === "words" ? "words.json" : kind === "counts" ? "counts.json" : "questions.json";
      const { added, skipped } = await extraData.addItems(kind, require("./dataStore").getBaseData(file), cands);
      const lines = [];
      if (added.length) lines.push(`✅ انضاف (${added.length}): ${added.join("، ")}`);
      if (skipped.length) lines.push(`⚠️ موجود أصلاً وما انضاف (${skipped.length}): ${skipped.join("، ")}`);
      await sock.sendMessage(chatId, { text: lines.join("\n") }, { quoted: msg });
    } catch (e) {
      console.error("⚠️ فشل إضافة بيانات:", e && e.message);
      await sock.sendMessage(chatId, { text: `⚠️ فشلت الإضافة: ${(e && e.message) || "خطأ"}` }, { quoted: msg });
    }
    return;
  }

  // 🗑️ .حذف كت|تع|س <نص>  /  ✏️ .تعديل تع|س <نفس صيغة .ضف>  /  📋 .قائمة_كت
  const delDataMatch = text.match(/^\.حذف\s+(كت|تع|س)(?=\s|$)([\s\S]*)$/);
  if (delDataMatch) {
    if (!canRun(senderId, text, chatId)) return ownerOnlyDeny();
    const which = delDataMatch[1];
    const kind = which === "كت" ? "words" : which === "تع" ? "counts" : "questions";
    const arg = (delDataMatch[2] || "").split("|")[0].trim();
    if (!arg) {
      await sock.sendMessage(chatId, { text: which === "كت" ? "استخدم: .حذف كت <كلمة> (المركبة بـ+)\nمثال: .حذف كت اول+مايت" : `استخدم: .حذف ${which} <${which === "تع" ? "سؤال التعداد" : "السؤال"}>\nمثال: .حذف ${which} ${which === "تع" ? "3 ملوك شياطين" : "البطل رقم واحد"}` }, { quoted: msg });
      return;
    }
    try {
      const words = which === "كت" ? arg.split(/\s+/).filter(Boolean) : [arg];
      const done = [];
      const missing = [];
      for (const w of words) {
        const it = await extraData.removeItem(kind, require("./dataStore").getBaseData(kind + ".json"), w);
        if (it) done.push(kind === "words" ? it.word[0] : kind === "counts" ? it.topic : it.question);
        else missing.push(w);
      }
      const lines = [];
      if (done.length) lines.push(`🗑️ انحذف (${done.length}): ${done.join("، ")}`);
      if (missing.length) lines.push(`⚠️ ما لقيته (${missing.length}): ${missing.join("، ")}`);
      await sock.sendMessage(chatId, { text: lines.join("\n") }, { quoted: msg });
    } catch (e) {
      await sock.sendMessage(chatId, { text: `⚠️ فشل الحذف: ${(e && e.message) || "خطأ"}` }, { quoted: msg });
    }
    return;
  }

  const editDataMatch = text.match(/^\.تعديل\s+(تع|س)(?=\s|$)([\s\S]*)$/);
  if (editDataMatch) {
    if (!canRun(senderId, text, chatId)) return ownerOnlyDeny();
    const which = editDataMatch[1];
    const kind = which === "تع" ? "counts" : "questions";
    const rest = (editDataMatch[2] || "").trim();
    const usage =
      which === "تع"
        ? "استخدم: .تعديل تع <العدد> <السؤال>|<الإجابات الجديدة>  (نفس صيغة .ضف تع)\nيلقى السؤال بنصه ويبدّل إجاباته والعدد.\nمثال: .تعديل تع 3 ملوك شياطين|انوس موزان ريمورو ميليوداس"
        : "استخدم: .تعديل س <السؤال>|<الإجابات الجديدة>  (نفس صيغة .ضف س)\nمثال: .تعديل س البطل رقم واحد|اول+مايت اولمايت";
    if (!rest) {
      await sock.sendMessage(chatId, { text: usage }, { quoted: msg });
      return;
    }
    const p = which === "تع" ? extraData.parseCount(rest) : extraData.parseQuestion(rest);
    if (p.error) {
      await sock.sendMessage(chatId, { text: `⚠️ ${p.error}\n${usage}` }, { quoted: msg });
      return;
    }
    try {
      const base = require("./dataStore").getBaseData(kind + ".json");
      const cand = which === "تع" ? { topic: p.topic, required: p.required, answers: p.answers } : { question: p.question, answers: p.answers };
      const old = extraData.find(kind, base, which === "تع" ? p.topic : p.question);
      if (!old) {
        await sock.sendMessage(chatId, { text: `⚠️ ما لقيت هذا السؤال. تأكد من نصه (شوف .قائمة_${which === "تع" ? "تع" : "سس"})، أو أضفه بـ.ضف ${which}.` }, { quoted: msg });
        return;
      }
      await extraData.removeItem(kind, base, which === "تع" ? p.topic : p.question);
      const { added } = await extraData.addItems(kind, base, [cand]);
      await sock.sendMessage(chatId, { text: added.length ? `✏️ تم التعديل: ${added[0]}` : "⚠️ ما تم التعديل" }, { quoted: msg });
    } catch (e) {
      await sock.sendMessage(chatId, { text: `⚠️ فشل التعديل: ${(e && e.message) || "خطأ"}` }, { quoted: msg });
    }
    return;
  }

  if (text === ".قائمة_كت") {
    if (!canRun(senderId, text, chatId)) return ownerOnlyDeny();
    const list = require("./dataStore").getWords().map((w) => w.word[0]).sort((x, y) => x.localeCompare(y, "ar"));
    const header = `> 📝 كلمات الكتابة (${list.length}):\n`;
    let chunk = header;
    for (const w of list) {
      if (chunk.length + w.length > 12000) {
        await sock.sendMessage(chatId, { text: chunk.trimEnd() }, { quoted: msg });
        chunk = "";
      }
      chunk += `✓${w}\n`;
    }
    if (chunk.trim()) await sock.sendMessage(chatId, { text: chunk.trimEnd() }, { quoted: msg });
    return;
  }

  // 🌫️ أوامر إدارة التغبيش (للمالك، مخفية)
  if (await blurCommands.handle(sock, msg, text, chatId, senderId, { isOwner, unwrap: unwrapMessageContent, download: downloadContentFromMessage, canRun: (t) => admins.canUse(senderId, t) || admins.canUseInChat(senderId, chatId, t) })) return;

  // .ضف ص <اسم> ... = نفس .ضف للصور
  const imgText = text.replace(/^\.ضف\s+ص(?=\s|$)/, ".ضف");
  const addImgMatch = imgText.match(/^\.ضف(?=\s|$)(?:\s+(\S+))?(?:\s+([\s\S]+))?$/);
  if (addImgMatch) {
    if (!canRun(senderId, text, chatId)) return ownerOnlyDeny();
    const usage =
      "استخدم: .ضف <اسم بالانجليزي> <الإجابات> + أرسل الصورة مع الأمر (أو رد عليها)\nمثال: .ضف naruto ناروتو|نارتو\nصورة ثانية لنفس الشخصية: .ضف naruto\nصورة بإجابتين مطلوبتين: .ضف bigmam بيغ+مام\nمع بدائل: .ضف allmight اول+مايت|اولمايت|توشينوري";
    if (!cloudImages.enabled()) {
      await sock.sendMessage(chatId, { text: "☁️ Cloudinary مو مفعّل. أضف CLOUDINARY_CLOUD_NAME و CLOUDINARY_API_KEY و CLOUDINARY_API_SECRET بإعدادات الاستضافة." }, { quoted: msg });
      return;
    }
    const charKey = String(addImgMatch[1] || "").toLowerCase();
    if (!/^[a-z0-9_-]{1,40}$/.test(charKey)) {
      await sock.sendMessage(chatId, { text: `⚠️ اسم الصورة لازم يكون إنجليزي (أحرف وأرقام و - _ بس).\n${usage}` }, { quoted: msg });
      return;
    }
    // الصورة: مرفقة بالرسالة نفسها، أو رد على صورة
    const content = unwrapMessageContent(msg.message) || {};
    let imageMsg = content.imageMessage;
    if (!imageMsg) {
      const quoted = unwrapMessageContent(content.extendedTextMessage?.contextInfo?.quotedMessage);
      imageMsg = quoted && quoted.imageMessage;
    }
    if (!imageMsg) {
      await sock.sendMessage(chatId, { text: `⚠️ ما لقيت صورة. أرسل الصورة مع الأمر أو رد عليها.\n${usage}` }, { quoted: msg });
      return;
    }
    // الإجابات (اختيارية لو الشخصية موجودة)
    let spec = null;
    const rest = (addImgMatch[2] || "").trim();
    if (rest) {
      // الجزء الأول (قبل أول |) هو الإجابة الأساسية؛ لو فيه + فهي إجابات متعددة، وباقي الأجزاء بعد | إجابات بديلة كاملة
      // مثال: اول+مايت|اولمايت|توشينوري  →  أساسية (اول + مايت) وبدائل (اولمايت، توشينوري)
      const parts = rest.split(/[|،]/).map((x) => x.trim()).filter(Boolean);
      const mainSlots = (parts[0] || "").split("+").map((x) => x.trim()).filter(Boolean);
      if (!mainSlots.length) {
        await sock.sendMessage(chatId, { text: usage }, { quoted: msg });
        return;
      }
      if (mainSlots.length === 1) {
        spec = { answers: parts };
      } else {
        spec = { answers: mainSlots.map((x) => [x]), type: "count", required: mainSlots.length };
        if (parts.length > 1) spec.alt = parts.slice(1);
      }
    }
    const existing = cloudImages.ofChar(charKey);
    // الشخصية موجودة بصور data/images القديمة (قبل النقل لـCloudinary): ناخذ إجاباتها من images.json حسب اسم الملف
    if (!existing.length && !spec) spec = cloudImages.findLegacySpec(charKey);
    if (existing.length && spec && JSON.stringify(existing[0].answers) !== JSON.stringify(spec.answers)) {
      await sock.sendMessage(
        chatId,
        { text: `⚠️ ${charKey} موجودة بإجابات ثانية (${JSON.stringify(existing[0].answers)}). للإضافة لها اكتب الأمر بدون إجابات، أو احذفها أول (.حذف صورة ${charKey}).` },
        { quoted: msg }
      );
      return;
    }
    try {
      const stream = await downloadContentFromMessage(imageMsg, "image");
      const chunks = [];
      for await (const c of stream) chunks.push(c);
      let buffer = Buffer.concat(chunks);
      if (!buffer.length) throw new Error("ما قدرت أنزّل الصورة");
      try {
        buffer = await require("sharp")(buffer).rotate().resize(1600, 1600, { fit: "inside", withoutEnlargement: true }).jpeg({ quality: 90 }).toBuffer();
      } catch (e) {
        /* sharp غير متاح/فشل: نرفع الأصلية */
      }
      const { doc, n } = await cloudImages.addImage(charKey, buffer, spec);
      const ansText = (doc.type === "count" ? doc.answers.map((a) => a[0]).join(" + ") : doc.answers.join(" | ")) + (Array.isArray(doc.alt) && doc.alt.length ? " | " + doc.alt.join(" | ") : "");
      await sock.sendMessage(chatId, { text: `✅ انضافت صورة رقم ${n} لـ*${charKey}*\nالإجابة: ${ansText}\nعدد صور هذي الشخصية: ${n}` }, { quoted: msg });
    } catch (e) {
      if (e && e.message === "NEED_ANSWERS") {
        await sock.sendMessage(chatId, { text: `⚠️ ${charKey} شخصية جديدة، لازم تكتب إجاباتها.\n${usage}` }, { quoted: msg });
      } else {
        console.error("⚠️ فشل إضافة صورة Cloudinary:", e && e.message);
        await sock.sendMessage(chatId, { text: `⚠️ فشلت الإضافة: ${(e && e.message) || "خطأ غير معروف"}` }, { quoted: msg });
      }
    }
    return;
  }

  const delImgMatch = text.match(/^\.حذف صور[ةه](?:\s+(\S+))?(?:\s+(\d+))?\s*$/);
  if (delImgMatch) {
    if (!canRun(senderId, text, chatId)) return ownerOnlyDeny();
    const charKey = String(delImgMatch[1] || "").toLowerCase();
    if (!charKey) {
      await sock.sendMessage(chatId, { text: "استخدم: .حذف صورة <اسم> (كل صور الشخصية) أو .حذف صورة <اسم> <رقم الصورة>" }, { quoted: msg });
      return;
    }
    const n = delImgMatch[2] ? parseInt(delImgMatch[2], 10) : undefined;
    const have = cloudImages.ofChar(charKey).length;
    if (!have) {
      await sock.sendMessage(chatId, { text: `ما فيه صور باسم ${charKey} (شوف .قائمة_ص).` }, { quoted: msg });
      return;
    }
    if (n && n > have) {
      await sock.sendMessage(chatId, { text: `${charKey} فيها ${have} صورة بس.` }, { quoted: msg });
      return;
    }
    const removed = await cloudImages.removeImages(charKey, n);
    await sock.sendMessage(chatId, { text: `🗑️ انحذفت ${removed} صورة من ${charKey}${n ? ` (رقم ${n})` : ""}.` }, { quoted: msg });
    return;
  }

  // 👁️ .عرض <اسم> [رقم]: يعرض صورة الشخصية رقم n (أرقامها من .قائمة_ص)، أو كل صورها لو بدون رقم
  const showImgMatch = text.match(/^\.عرض(?:\s+(\S+))?(?:\s+(\d+))?\s*$/);
  if (showImgMatch) {
    if (!canRun(senderId, ".عرض", chatId)) return ownerOnlyDeny();
    const charKey = String(showImgMatch[1] || "").toLowerCase();
    if (!charKey) {
      await sock.sendMessage(chatId, { text: "استخدم: .عرض <اسم> <رقم> (صورة وحدة) أو .عرض <اسم> (كل صور الشخصية)\nالأسماء والأرقام من .قائمة_ص" }, { quoted: msg });
      return;
    }
    const list = cloudImages.ofChar(charKey);
    if (!list.length) {
      await sock.sendMessage(chatId, { text: `ما فيه صور باسم ${charKey} (شوف .قائمة_ص).` }, { quoted: msg });
      return;
    }
    const n = showImgMatch[2] ? parseInt(showImgMatch[2], 10) : 0;
    if (n && (n < 1 || n > list.length)) {
      await sock.sendMessage(chatId, { text: `${charKey} فيها ${list.length} صورة بس.` }, { quoted: msg });
      return;
    }
    const picks = n ? [[list[n - 1], n]] : list.slice(0, 15).map((d, i) => [d, i + 1]);
    for (const [d, idx] of picks) {
      try {
        const buf = await cloudImages.fetchImage(d.publicId);
        const ans = (Array.isArray(d.answers[0]) ? d.answers.map((a) => a.join("/")).join(" + ") : d.answers.join(" | ")) + (Array.isArray(d.alt) && d.alt.length ? " | " + d.alt.join(" | ") : "");
        await sock.sendMessage(chatId, { image: buf, caption: `${charKey} ${idx}/${list.length}\nالإجابة: ${ans}` }, { quoted: msg });
      } catch (e) {
        await sock.sendMessage(chatId, { text: `⚠️ تعذّر عرض ${charKey} ${idx}: ${(e && e.message) || "خطأ"}` }, { quoted: msg });
      }
    }
    if (!n && list.length > 15) await sock.sendMessage(chatId, { text: `(عرضت أول 15 من ${list.length}، استخدم .عرض ${charKey} <رقم> لباقي الصور)` }, { quoted: msg });
    return;
  }

  if (/^\.قائمة_(?:صور|ص)$/.test(text)) {
    if (!canRun(senderId, text, chatId)) return ownerOnlyDeny();
    const list = cloudImages.listChars().sort((x, y) => x.charKey.localeCompare(y.charKey));
    if (!list.length) {
      await sock.sendMessage(chatId, { text: "ما فيه صور مضافة بـCloudinary للحين." }, { quoted: msg });
      return;
    }
    const total = list.reduce((n, c) => n + c.count, 0);
    const lines = list.map((c) => `✓${c.charKey}${c.count > 1 ? ` (${c.count})` : ""}`);
    await sock.sendMessage(chatId, { text: `> ☁️ صور Cloudinary (${list.length} شخصية، ${total} صورة):\n${lines.join("\n")}` }, { quoted: msg });
    return;
  }

  // 🗑️ .حذف (بالرد على رسالة): يحذف الرسالة ورسالة الأمر. للمالك والادمنية، بأي قروب (البوت لازم يكون مشرف).
  // قروبات ماتسوري لها نسختها (matsuri/mSystem.js) لحاملي صلاحياتهم، وهذي تغطي بقية القروبات والمالك والادمنية
  if (text === ".حذف" && isGroupChat(chatId) && (isOwner(senderId) || admins.isAdmin(senderId))) {
    const qc = msg.message?.extendedTextMessage?.contextInfo;
    if (!qc || !qc.stanzaId) {
      await sock.sendMessage(chatId, { text: "رد على الرسالة اللي تبي تحذفها بـ .حذف" }, { quoted: msg });
      return;
    }
    let meta;
    try {
      meta = await sock.groupMetadata(chatId);
    } catch (e) {
      await sock.sendMessage(chatId, { text: "⚠️ ما قدرت أجيب بيانات القروب، حاول بعد شوي." }, { quoted: msg });
      return;
    }
    const botP = groupTools.botParticipant(meta, sock.user);
    if (!groupTools.isAdminParticipant(botP)) {
      await sock.sendMessage(chatId, { text: "⚠️ ما أقدر أحذف لأن البوت مو مشرف بهذا القروب. اعطني إشراف أول." }, { quoted: msg });
      return;
    }
    const fromBot = !!botP && !!qc.participant && groupTools.participantMatches(botP, qc.participant);
    try {
      await sock.sendMessage(chatId, { delete: { remoteJid: chatId, fromMe: fromBot, id: qc.stanzaId, participant: qc.participant } });
      await sock.sendMessage(chatId, { delete: msg.key });
    } catch (e) {
      console.error("⚠️ فشل حذف الرسالة:", e && e.message);
      await sock.sendMessage(chatId, { text: "⚠️ ما قدرت أحذف الرسالة." }, { quoted: msg });
    }
    return;
  }

  // 🚪 .طرد @ / 🔇 .قفل / 🔊 .فتح: إدارة القروب نفسه (المالك، والادمنية لو الأمر بحزمتهم — محصورة بشاتهم). لازم البوت مشرف
  const groupOpMatch = text.match(/^\.(طرد|قفل قروب|فتح قروب)(?:\s+(.+))?$/);
  if (groupOpMatch && (groupOpMatch[1] === "طرد" || !groupOpMatch[2])) {
    const op = groupOpMatch[1];
    if (!canRun(senderId, text, chatId)) return ownerOnlyDeny();
    if (!isGroupChat(chatId)) {
      await sock.sendMessage(chatId, { text: "هذا الأمر للقروبات بس." }, { quoted: msg });
      return;
    }
    let meta;
    try {
      meta = await sock.groupMetadata(chatId);
    } catch (e) {
      await sock.sendMessage(chatId, { text: "⚠️ ما قدرت أجيب بيانات القروب، حاول بعد شوي." }, { quoted: msg });
      return;
    }
    if (!groupTools.isAdminParticipant(groupTools.botParticipant(meta, sock.user))) {
      await sock.sendMessage(chatId, { text: "⚠️ ما أقدر أنفّذ لأن البوت مو مشرف بهذا القروب. اعطني إشراف أول." }, { quoted: msg });
      return;
    }
    if (op === "طرد" && !isOwner(senderId) && !groupTools.isAdminParticipant(groupTools.findParticipant(meta, senderId))) {
      await sock.sendMessage(chatId, { text: "⚠️ لازم تكون مشرف بالقروب عشان تستخدم هذا الأمر." }, { quoted: msg });
      return;
    }
    if (op === "قفل قروب" || op === "فتح قروب") {
      const wantClose = op === "قفل قروب";
      if (wantClose === !!meta.announce) {
        await sock.sendMessage(chatId, { text: wantClose ? "القروب مقفول أصلاً (الأعضاء ما يقدرون يرسلون)." : "القروب مفتوح أصلاً." }, { quoted: msg });
        return;
      }
      try {
        await sock.groupSettingUpdate(chatId, wantClose ? "announcement" : "not_announcement");
        await sock.sendMessage(
          chatId,
          { text: wantClose ? "🔇 تم إغلاق القروب: المشرفين بس يرسلون.\nلفتحه: .فتح قروب" : "🔊 تم فتح القروب: الكل يقدر يرسل." },
          { quoted: msg }
        );
      } catch (e) {
        console.error("⚠️ فشل تغيير إعداد القروب:", e && e.message);
        await sock.sendMessage(chatId, { text: "⚠️ ما قدرت أغيّر إعداد القروب، تأكد إن البوت مشرف." }, { quoted: msg });
      }
      return;
    }
    // طرد
    await resolveTargetOrAsk(sock, chatId, msg, senderId, groupOpMatch[2], "استخدم الأمر مع منشن: .طرد @الشخص", async (target) => {
      const tp = groupTools.findParticipant(meta, target);
      if (!tp) {
        await sock.sendMessage(chatId, { text: "هذا الشخص مو موجود بالقروب.", mentions: [target] }, { quoted: msg });
        return;
      }
      const botP = groupTools.botParticipant(meta, sock.user);
      if (botP && botP.id === tp.id) {
        await sock.sendMessage(chatId, { text: "ما أقدر أطرد نفسي 😄" }, { quoted: msg });
        return;
      }
      if (tp.admin === "superadmin") {
        await sock.sendMessage(chatId, { text: "⚠️ هذا منشئ القروب، ما أقدر أطرده.", mentions: [tp.id] }, { quoted: msg });
        return;
      }
      if (!isOwner(senderId) && (admins.isStaff(target, chatId) || isOwner(target))) {
        await sock.sendMessage(chatId, { text: "⚠️ ما تقدر تطرد ادمن بالبوت.", mentions: [tp.id] }, { quoted: msg });
        return;
      }
      try {
        const res = await sock.groupParticipantsUpdate(chatId, [tp.id], "remove");
        const stt = res && res[0] && res[0].status;
        if (stt && !String(stt).startsWith("2")) throw new Error(`status ${stt}`);
        await sock.sendMessage(chatId, { text: `🚪 تم طرد @${tp.id.split("@")[0]} من القروب.`, mentions: [tp.id] }, { quoted: msg });
      } catch (e) {
        console.error("⚠️ فشل الطرد:", e && e.message);
        await sock.sendMessage(chatId, { text: "⚠️ ما قدرت أطرده، تأكد إن البوت مشرف وإن الشخص بالقروب." }, { quoted: msg });
      }
    });
    return;
  }

  if (text === ".حزمة" || text === ".حزمة الادمن") {
    if (!isOwner(senderId)) return ownerOnlyDeny();
    const label = (id) => `${registration.getTitle(id) || registration.getDisplayName(id) || "بدون اسم"} ~ @${id.split("@")[0]}`;
    const adminIds = admins.listAdmins();
    const immuneIds = admins.listImmune();
    const inPkg = hideBlurKeys(admins.pkgList(), chatId);
    const chatAdminIds = isGroupChat(chatId) ? admins.listChatAdmins(chatId) : [];
    const outText = helpMenus.buildPackageText({
      pkg: inPkg,
      more: hideBlurKeys(admins.DELEGABLE, chatId).filter((k) => !inPkg.includes(k)),
      chatPkg: hideBlurKeys(admins.chatPkgList(), chatId),
      adminLines: adminIds.map(label),
      immuneLines: immuneIds.map(label),
      chatInfo: isGroupChat(chatId) ? { locked: admins.isChatLocked(chatId), adminLines: chatAdminIds.map(label) } : null,
    });
    await sock.sendMessage(chatId, { text: outText, mentions: [...adminIds, ...immuneIds, ...chatAdminIds] }, { quoted: msg });
    return;
  }

  // .ترتيب تسجيل <رقمه الحالي> <الرقم الجديد>: ينقل شخص بقائمة .تسجيلات (الجوالات افتراضياً، أو 3_خارجي للخارجي)
  // مثال: .ترتيب تسجيل 51 10 — اللي بالمكان 51 يروح للمكان 10 والباقي يتزحزح
  const reorderMatch = text.match(/^\.ترتيب تسجيل(?:\s+(\S+))?(?:\s+(\S+))?$/);
  if (reorderMatch) {
    if (!isOwner(senderId)) return ownerOnlyDeny();
    const usage = "استخدم: .ترتيب تسجيل <رقمه الحالي> <الرقم الجديد>\nمثال: .ترتيب تسجيل 51 10\n(للخارجي: .ترتيب تسجيل 3_خارجي 1)";
    const a = toAsciiDigits(reorderMatch[1] || "").match(/^(\d+)(?:_(خارجي|جوال))?$/);
    const b = toAsciiDigits(reorderMatch[2] || "").match(/^(\d+)$/);
    if (!a || !b) {
      await sock.sendMessage(chatId, { text: usage }, { quoted: msg });
      return;
    }
    const type = a[2] === "خارجي" ? "external" : "mobile";
    const res = await registration.moveInList(type, parseInt(a[1], 10), parseInt(b[1], 10));
    if (!res.ok) {
      await sock.sendMessage(chatId, { text: `⚠️ ${res.reason}` }, { quoted: msg });
      return;
    }
    await sock.sendMessage(
      chatId,
      { text: `✅ تم نقل @${res.userId.split("@")[0]} من رقم ${res.from} إلى رقم ${res.to} (قائمة ${type === "external" ? "الخارجي" : "الجوالات"}).`, mentions: [res.userId] },
      { quoted: msg }
    );
    return;
  }

  // .تعديل لقب (للمالك بس): يغيّر لقب أي شخص مسجّل بدون موافقة
  //   .تعديل لقب @منشن <اللقب الجديد>
  //   .تعديل لقب <لقبه القديم> <اللقب الجديد>   أو   .تعديل لقب <رقمه بـ.تسجيلات> <اللقب الجديد>  (بدون منشن)
  const editTitleMatch = text.match(/^\.تعديل لقب(?:\s+(.+))?$/);
  if (editTitleMatch) {
    if (!isOwner(senderId)) return ownerOnlyDeny();
    const usage =
      "استخدم:\n.تعديل لقب @منشن <اللقب الجديد>\nأو بدون منشن: .تعديل لقب <لقبه القديم أو رقمه من .تسجيلات> <اللقب الجديد>\nمثال: .تعديل لقب 51 رايلي";
    const arg = (editTitleMatch[1] || "").trim();
    let target = null;
    let newTitle = "";
    const mentioned = getMentionedJid(msg);
    if (mentioned) {
      target = mentioned;
      newTitle = arg.replace(/@\S+/, " ").replace(/\s+/g, " ").trim(); // نشيل نص المنشن والباقي هو اللقب الجديد
    } else {
      const tokens = arg.split(/\s+/).filter(Boolean);
      if (tokens.length >= 2) {
        const num = toAsciiDigits(tokens[0]).match(/^(\d+)(?:_(خارجي|جوال))?$/);
        if (num) {
          // رقمه من .تسجيلات (الجوالات، أو 3_خارجي)
          const list = registration.getAllByType(num[2] === "خارجي" ? "external" : "mobile");
          const hit = list[parseInt(num[1], 10) - 1];
          if (hit) {
            target = hit.userId;
            newTitle = tokens.slice(1).join(" ");
          } else {
            await sock.sendMessage(chatId, { text: `⚠️ ما فيه رقم ${num[1]} بقائمة التسجيلات (فيها ${list.length}).` }, { quoted: msg });
            return;
          }
        } else {
          // لقبه القديم (ممكن فيه مسافة): نجرّب أطول جزء من البداية يطابق لقب موجود
          for (let k = tokens.length - 1; k >= 1 && !target; k--) {
            const owner = registration.titleOwner(tokens.slice(0, k).join(" "));
            if (owner) {
              target = owner;
              newTitle = tokens.slice(k).join(" ");
            }
          }
          if (!target) {
            await sock.sendMessage(chatId, { text: `⚠️ ما لقيت أحد بهذا اللقب.\n${usage}` }, { quoted: msg });
            return;
          }
        }
      }
    }
    if (!target || !newTitle) {
      await sock.sendMessage(chatId, { text: usage }, { quoted: msg });
      return;
    }
    const oldTitle = registration.getTitle(target);
    const res = await registration.setTitle(target, newTitle);
    if (!res.ok) {
      await sock.sendMessage(chatId, { text: `🚫 ${res.reason}`, mentions: [target] }, { quoted: msg });
      return;
    }
    await sock.sendMessage(
      chatId,
      { text: `✅ تم تعديل لقب @${target.split("@")[0]}${oldTitle ? ` من «${oldTitle}»` : ""} إلى «${res.title}».`, mentions: [target] },
      { quoted: msg }
    );
    return;
  }

  // أوامر إشراف (.ايقاف / .الغاء ايقاف / .حظر / .الغاء حظر) — لصاحب البوت بس
  const unsuspendMatch = text.match(/^(?:\.الغاء ايقاف|\.إلغاء إيقاف)(?:\s+(.+))?$/);
  if (unsuspendMatch) {
    if (!canRun(senderId, text, chatId)) {
      await sock.sendMessage(chatId, { text: "⛔ هذا الأمر مخصص لصاحب البوت بس." }, { quoted: msg });
      return;
    }
    await resolveTargetOrAsk(sock, chatId, msg, senderId, unsuspendMatch[1], "استخدم الأمر مع منشن أو اسم للشخص: .الغاء ايقاف @الشخص", async (target) => {
      const scope = modScope(senderId, chatId);
      if (scope && moderation.isSuspendedGlobal(target)) {
        await sock.sendMessage(chatId, { text: "⚠️ إيقافه عام من صاحب البوت أو ادمن عام، ما تقدر ترفعه.", mentions: [target] }, { quoted: msg });
        return;
      }
      moderation.unsuspend(target, scope);
      await sock.sendMessage(
        chatId,
        { text: `✅ تم رفع الإيقاف عنه${scope ? " (بهذا الشات)" : ""}، رجع مؤهل لقوائم الجوالات.`, mentions: [target] },
        { quoted: msg }
      );
    });
    return;
  }

  const suspendMatch = text.match(/^\.ايقاف(?:\s+(.+))?$/);
  if (suspendMatch) {
    if (!canRun(senderId, text, chatId)) {
      await sock.sendMessage(chatId, { text: "⛔ هذا الأمر مخصص لصاحب البوت بس." }, { quoted: msg });
      return;
    }
    await resolveTargetOrAsk(sock, chatId, msg, senderId, suspendMatch[1], "استخدم الأمر مع منشن أو اسم للشخص: .ايقاف @الشخص", async (target) => {
      const scope = modScope(senderId, chatId);
      moderation.suspend(target, scope);
      await sock.sendMessage(
        chatId,
        { text: `⏸️ تم إيقافه من قوائم الجوالات${scope ? " (بهذا الشات فقط)" : ""} (يلعب عادي، نقاطه العامة تُحسب، بس مستبعد من .توب/.سجل جوالات).`, mentions: [target] },
        { quoted: msg }
      );
    });
    return;
  }

  const unbanMatch = text.match(/^(?:\.الغاء حظر|\.إلغاء حظر)(?:\s+(.+))?$/);
  if (unbanMatch) {
    if (!canRun(senderId, text, chatId)) {
      await sock.sendMessage(chatId, { text: "⛔ هذا الأمر مخصص لصاحب البوت بس." }, { quoted: msg });
      return;
    }
    await resolveTargetOrAsk(sock, chatId, msg, senderId, unbanMatch[1], "استخدم الأمر مع منشن أو اسم للشخص: .الغاء حظر @الشخص", async (target) => {
      const scope = modScope(senderId, chatId);
      if (scope && moderation.isBannedGlobal(target)) {
        await sock.sendMessage(chatId, { text: "⚠️ حظره عام من صاحب البوت أو ادمن عام، ما تقدر ترفعه.", mentions: [target] }, { quoted: msg });
        return;
      }
      moderation.unban(target, scope);
      await sock.sendMessage(chatId, { text: `✅ تم فك الحظر عنه${scope ? " (بهذا الشات)" : ""}، يقدر يلعب من جديد.`, mentions: [target] }, { quoted: msg });
    });
    return;
  }

  const banMatch = text.match(/^\.حظر(?:\s+(.+))?$/);
  if (banMatch) {
    if (!canRun(senderId, text, chatId)) {
      await sock.sendMessage(chatId, { text: "⛔ هذا الأمر مخصص لصاحب البوت بس." }, { quoted: msg });
      return;
    }
    await resolveTargetOrAsk(sock, chatId, msg, senderId, banMatch[1], "استخدم الأمر مع منشن أو اسم للشخص: .حظر @الشخص", async (target) => {
      const scope = modScope(senderId, chatId);
      moderation.ban(target, scope);
      await sock.sendMessage(
        chatId,
        { text: `🚫 تم حظره${scope ? " (بهذا الشات فقط)" : ""}، رسائله بالمسابقات تُتجاهل تماماً (ما يحصل نقاط ولا يفوز بأي جولة).`, mentions: [target] },
        { quoted: msg }
      );
    });
    return;
  }

  // أوامر .سماح <منشن/اسم> و.الغاء سماح <منشن/اسم> — مخصصة لصاحب البوت
  // بس، ومخفية عمداً (ما تظهر بقائمة .ريم اوامر): تسمح لشخص معيّن يلعب
  // المسابقات بالخاص رغم إنها مقفولة افتراضياً بالخاص للجميع عدا المالك
  const samahMatch = text.match(/^\.سماح(?:\s+(.+))?$/);
  if (samahMatch) {
    if (!canRun(senderId, text, chatId)) {
      await sock.sendMessage(chatId, { text: "⛔ هذا الأمر مخصص لصاحب البوت بس." }, { quoted: msg });
      return;
    }
    await resolveTargetOrAsk(sock, chatId, msg, senderId, samahMatch[1], "استخدم الأمر مع منشن أو اسم للشخص: .سماح @الشخص", async (target) => {
      dmPermissions.allow(target);
      await sock.sendMessage(chatId, { text: "✅ تم السماح له يستخدم البوت بالخاص.", mentions: [target] }, { quoted: msg });
    });
    return;
  }

  const laSamahMatch = text.match(/^\.الغاء سماح(?:\s+(.+))?$/);
  if (laSamahMatch) {
    if (!canRun(senderId, text, chatId)) {
      await sock.sendMessage(chatId, { text: "⛔ هذا الأمر مخصص لصاحب البوت بس." }, { quoted: msg });
      return;
    }
    await resolveTargetOrAsk(sock, chatId, msg, senderId, laSamahMatch[1], "استخدم الأمر مع منشن أو اسم للشخص: .الغاء سماح @الشخص", async (target) => {
      dmPermissions.disallow(target);
      await sock.sendMessage(chatId, { text: "🚫 تم إلغاء سماحه باستخدام البوت بالخاص.", mentions: [target] }, { quoted: msg });
    });
    return;
  }

  // 🔒 .قفل توب / .فتح توب — للمالك بس. لما يكون مقفول، كل أوامر .توب
  // (.توب، .توب <نوع>، .توب جوالات، .توب <نوع> جوال، .توب كت <رقم>) ترفضها للجميع عدا المالك
  if (text === ".قفل توب" || text === ".فتح توب") {
    if (!canRun(senderId, text, chatId)) {
      await sock.sendMessage(chatId, { text: "⛔ هذا الأمر مخصص لصاحب البوت بس." }, { quoted: msg });
      return;
    }
    const lock = text === ".قفل توب";
    await topLock.setLocked(lock);
    await sock.sendMessage(
      chatId,
      { text: lock ? "🔒 تم قفل أوامر التوب و.نقاطي، ولا تنحسب نتائج جديدة بالتوب لين تفتحه." : "🔓 تم فتح أوامر التوب للجميع." },
      { quoted: msg }
    );
    return;
  }
  if (topLock.isLocked() && !isOwner(senderId) && (/^\.توب(\s|$)/.test(text) || text === ".نقاطي")) {
    await sock.sendMessage(chatId, { text: "🔒 أوامر التوب والنقاط مقفولة حالياً." }, { quoted: msg });
    return;
  }

  // أمر .توب أو .توب <نوع>: يعرض أفضل الأوقات (3 لكل الفقرات، أو 5 لفقرة محددة)
  const topMatch = text.match(/^\.توب(?:\s+(ص|كت|تع|سس|فك|تف|عك|تر|تك|تغ))?$/);
  if (topMatch) {
    const shortType = topMatch[1];
    if (blurHiddenHere(shortType, chatId, senderId)) return;
    let out, mentions;

    if (shortType) {
      const poolType = topTypeMap[shortType];
      const entries = leaderboard.getTop(poolType, 5);
      out = templates.formatTopSection(poolType, entries);
      mentions = entries.map((e) => e.userId);
    } else {
      const entriesByType = {};
      mentions = [];
      for (const poolType of topOrderFor(chatId)) {
        const entries = leaderboard.getTop(poolType, 3);
        entriesByType[poolType] = entries;
        entries.forEach((e) => mentions.push(e.userId));
      }
      out = templates.formatCombinedTop(entriesByType);
    }

    await sock.sendMessage(chatId, { text: out, mentions: registration.mentionable(mentions) }, { quoted: msg });
    return;
  }

  // أمر .نقاطي: يعرض للشخص نفسه أفضل 5 نتائج شخصية (تاريخه هو، مو
  // التنافسي العام زي .توب) بكل فقرة
  if (text === ".نقاطي") {
    if (registration.isDormant(senderId)) {
      await sock.sendMessage(
        chatId,
        { text: "⏸️ تسجيلك انشال لأنك ما استخدمت البوت من فترة. نقاطك محفوظة، وترجع لك بعد ما تسجل من جديد: .تسجيل جوال أو .تسجيل خارجي" },
        { quoted: msg }
      );
      return;
    }
    const entriesByType = {};
    for (const poolType of topOrderFor(chatId)) {
      entriesByType[poolType] = personalHistory.getTop(senderId, poolType, 5);
    }
    const anyEntry = Object.values(entriesByType).flat()[0];
    const displayName = anyEntry ? anyEntry.displayName : senderId.split("@")[0];
    const out = templates.formatMyPoints(entriesByType, displayName, senderId);
    await sock.sendMessage(chatId, { text: out, mentions: [senderId] }, { quoted: msg });
    return;
  }

  // أمر .توب جوالات: زي .توب بس بس الأشخاص المسجلين كجوال
  if (text === ".توب جوالات") {
    const entriesByType = {};
    const mentions = [];
    for (const poolType of topOrderFor(chatId)) {
      const entries = leaderboard.getTopFiltered(poolType, 3, (e) => isMobileEligible(e.userId, chatId));
      entriesByType[poolType] = entries;
      entries.forEach((e) => mentions.push(e.userId));
    }
    const out = templates.formatCombinedTop(entriesByType, templates.TOP_SUBTITLE_MOBILE);
    await sock.sendMessage(chatId, { text: out, mentions: registration.mentionable(mentions) }, { quoted: msg });
    return;
  }

  // أمر .توب <نوع> جوال: زي .توب <نوع> بس بس الأشخاص المسجلين كجوال
  const topMobileMatch = text.match(/^\.توب (ص|كت|تع|سس|فك|تف|عك|تر|تك|تغ) جوال$/);
  if (topMobileMatch) {
    if (blurHiddenHere(topMobileMatch[1], chatId, senderId)) return;
    const poolType = topTypeMap[topMobileMatch[1]];
    const entries = leaderboard.getTopFiltered(poolType, 5, (e) => isMobileEligible(e.userId, chatId));
    const out = templates.formatTopSection(poolType, entries, templates.TOP_SUBTITLE_MOBILE);
    const mentions = entries.map((e) => e.userId);
    await sock.sendMessage(chatId, { text: out, mentions: registration.mentionable(mentions) }, { quoted: msg });
    return;
  }

  // ✅ أمر .توب كت <رقم> [جوال]: توب الكتابة حسب عدد الكلمات بالضبط
  // (1 إلى 5) — منفصل تماماً عن .توب كت العادي فوق (بدون رقم)، اللي ما
  // اتغيّر ولا هيتأثر بهذا الأمر الجديد إطلاقاً
  const topWritingCountMatch = text.match(/^\.توب كت (\d)(?:\s+(جوال))?$/);
  if (topWritingCountMatch) {
    const wordCount = parseInt(topWritingCountMatch[1], 10);
    if (wordCount < 1 || wordCount > 5) {
      await sock.sendMessage(chatId, { text: "⚠️ عدد الكلمات لازم يكون رقم من 1 إلى 5." }, { quoted: msg });
      return;
    }
    const poolKey = `writing${wordCount}`;
    const mobileOnly = !!topWritingCountMatch[2];
    const entries = mobileOnly
      ? leaderboard.getTopFiltered(poolKey, 5, (e) => isMobileEligible(e.userId, chatId))
      : leaderboard.getTop(poolKey, 5);
    const out = templates.formatTopSection(poolKey, entries, mobileOnly ? templates.TOP_SUBTITLE_MOBILE : undefined);
    const mentions = entries.map((e) => e.userId);
    await sock.sendMessage(chatId, { text: out, mentions: registration.mentionable(mentions) }, { quoted: msg });
    return;
  }

  // أمر .ريسيت توب أو .ريسيت توب <نوع> [@شخص/اسم]: يصفّر لوحة الصدارة
  // (كلها، أو فقرة وحدة، أو سجل شخص معين بس لو فيه منشن/اسم) — مخصص
  // لصاحب البوت بس
  // "كت_3" = بنك الكتابة بعدد كلمات محدد (1 إلى 5) — مستقل تماماً عن "كت" العام
  const resetTopMatch = text.match(/^\.ريسيت توب(?:\s+(ص|كت_[1-5١-٥]|كت|تع|سس|فك|تف|عك|تر|تك|تغ))?(?:\s+(.+))?$/);
  if (resetTopMatch) {
    if (blurHiddenHere(resetTopMatch[1], chatId, senderId)) return;
    if (!canRun(senderId, text, chatId)) {
      await sock.sendMessage(chatId, { text: "⛔ هذا الأمر مخصص لصاحب البوت بس." }, { quoted: msg });
      return;
    }
    const shortType = resetTopMatch[1];
    const countBoard = shortType && shortType.startsWith("كت_") ? `writing${toAsciiDigits(shortType).slice(-1)}` : null;
    const poolType = shortType ? (countBoard || topTypeMap[shortType]) : null;
    const trailingText = resetTopMatch[2];
    const mentioned = getMentionedJid(msg);

    // ✅ القاعدة: فيه نوع فقرة محدد (ص/كت/تع...) = نحذفها من .نقاطي
    // كمان (يصلح حالة شخص طلعت له نتيجة "حظ" غلط بفقرة معينة وتبي تصحح
    // الاثنين مع بعض). ما فيه نوع محدد (تصفير شامل، بشخص أو بدونه) =
    // .نقاطي ما يتأثر إطلاقاً، يبقى الشخص محتفظ بتاريخه الكامل
    const resetWholePool = async () => {
      if (countBoard) {
        // بنك عدد الكلمات (كت_3...): نصفّر هذا البنك بس
        leaderboard.reset(countBoard);
        await sock.sendMessage(
          chatId,
          { text: `🗑️ تم تصفير توب الكتابة (${countBoard.slice(-1)} كلمات) بالكامل.` },
          { quoted: msg }
        );
      } else if (poolType) {
        leaderboard.reset(poolType);
        personalHistory.resetAll(poolType);
        await sock.sendMessage(
          chatId,
          { text: `🗑️ تم تصفير لوحة صدارة فقرة ${poolLabels[poolType]}.` },
          { quoted: msg }
        );
      } else {
        leaderboard.reset();
        await sock.sendMessage(chatId, { text: "🗑️ تم تصفير لوحة الصدارة بالكامل." }, { quoted: msg });
      }
    };

    if (!mentioned && !trailingText) {
      await resetWholePool();
      return;
    }

    await resolveTargetOrAsk(sock, chatId, msg, senderId, trailingText, "⚠️ ما لقيت هذا الشخص. استخدم منشن أو اسمه أو رقمه بـ.تسجيلات.", async (target) => {
      if (countBoard) {
        // أقوى نقطة للشخص ببنك الكتابة (عدد كلمات محدد) فقط
        const { removed, next } = adminPoints.removeTopBoardPoint({ leaderboard, personalHistory, board: countBoard, userId: target });
        const n = countBoard.slice(-1);
        if (!removed) {
          await sock.sendMessage(
            chatId,
            { text: `⚠️ @${target.split("@")[0]} ما عنده سجل بتوب الكتابة (${n} كلمات).`, mentions: [target] },
            { quoted: msg }
          );
          return;
        }
        const info =
          ` (${removed.answer} ${formatSeconds(removed.elapsed)})` +
          (next ? `\nصعدت نقطته التالية: ${next.answer} ${formatSeconds(next.elapsed)}` : "");
        await sock.sendMessage(
          chatId,
          { text: `🗑️ تم حذف أقوى نقطة لـ@${target.split("@")[0]} من توب الكتابة (${n} كلمات)${info}`, mentions: [target] },
          { quoted: msg }
        );
      } else if (poolType) {
        // يحذف أقوى نقطة من .نقاطي ومن توب هذي الفقرة العام بس (بنوك الكتابة
        // حسب عدد الكلمات ما تتأثر)، وتصعد نتيجته التالية تلقائياً للتوب لو تستاهل
        const { removed, next } = adminPoints.removeTopPoint({ leaderboard, personalHistory, poolType, userId: target });
        const info =
          (removed ? ` (${removed.answer} ${formatSeconds(removed.elapsed)})` : "") +
          (next ? `\nصعدت نقطته التالية: ${next.answer} ${formatSeconds(next.elapsed)}` : "");
        await sock.sendMessage(
          chatId,
          { text: `🗑️ تم حذف أفضل نقطة لـ@${target.split("@")[0]} من توب ونقاط فقرة ${poolLabels[poolType]}${info}`, mentions: [target] },
          { quoted: msg }
        );
      } else {
        leaderboard.removeUser(target);
        await sock.sendMessage(
          chatId,
          { text: `🗑️ تم حذف كل سجلات @${target.split("@")[0]} من التوب (كل الفقرات).`, mentions: [target] },
          { quoted: msg }
        );
      }
    });
    return;
  }

  // أمر .ذاكرة (للمالك): يعرض استهلاك الذاكرة بالتفصيل. ".ذاكرة تنظيف" يشغّل
  // تنظيف الذاكرة ويعرض الفرق قبل/بعد — لو نزل الرقم معناها كانت قمامة عادية،
  // ولو ما نزل فهي محجوزة فعلياً (تسرب محتمل)
  if (text === ".ذاكرة" || text === ".ذاكرة تنظيف") {
    if (!isOwner(senderId)) {
      await sock.sendMessage(chatId, { text: "⛔ هذا الأمر مخصص لصاحب البوت بس." }, { quoted: msg });
      return;
    }
    let activeCount = 0;
    for (const c of activeContests.values()) if (c.active) activeCount++;
    const snapshot = () =>
      buildMemoryReport({
        mem: process.memoryUsage(),
        stats: getAuthStats(),
        info: maintenance.info(),
        activeContests: activeCount,
        uptimeSec: Math.round(process.uptime()),
      });
    let extra = "";
    if (text === ".ذاكرة تنظيف") {
      const before = process.memoryUsage();
      const ran = maintenance.forceGc();
      const after = process.memoryUsage();
      const m = (n) => Math.round(n / 1048576);
      extra = ran
        ? `\n\n🧹 بعد التنظيف: RSS ${m(before.rss)}→${m(after.rss)}MB | Heap ${m(before.heapUsed)}→${m(after.heapUsed)}MB`
        : "\n\n⚠️ تعذّر تشغيل التنظيف بهالبيئة.";
    }
    await sock.sendMessage(chatId, { text: snapshot() + extra }, { quoted: msg });
    return;
  }

  // أمر .تصفير_التشفير: يحذف مفاتيح تشفير المحادثات التالفة (Bad MAC /
  // Over 2000 messages into the future) من الذاكرة وقاعدة البيانات، مع
  // إبقاء ربط الجهاز (بدون QR). بعدها نعيد الاتصال تلقائياً. مخصص للمالك
  if (text === ".تصفير_التشفير") {
    if (!isOwner(senderId)) {
      await sock.sendMessage(chatId, { text: "⛔ هذا الأمر مخصص لصاحب البوت بس." }, { quoted: msg });
      return;
    }
    try {
      const r = await resetChatEncryption();
      await sock.sendMessage(
        chatId,
        {
          text: `✅ تم تصفير تشفير المحادثات (${r.inDb || r.inMemory} مفتاح).\nالربط محفوظ (بدون QR). نعيد الاتصال خلال ثواني — وأول رسالة من كل محادثة ممكن تتأخر شوي لين يتجدد التشفير.`,
        },
        { quoted: msg }
      );
      setTimeout(() => {
        try {
          sock.end(new Error("chat-encryption-reset"));
        } catch (e) {
          /* تجاهل */
        }
      }, 1500);
    } catch (e) {
      console.error("خطأ تصفير التشفير:", e);
      await sock.sendMessage(chatId, { text: "❌ تعذّر التصفير: " + e.message }, { quoted: msg });
    }
    return;
  }

  // أمر .سجل: يعرض السجل التراكمي (مجموع نقاط كل شخص عبر كل المسابقات
  // اللي شارك فيها 3 أشخاص فأكثر)
  if (text === ".سجل") {
    if (!canRun(senderId, text, chatId)) {
      await sock.sendMessage(chatId, { text: "⛔ هذا الأمر مخصص لصاحب البوت بس." }, { quoted: msg });
      return;
    }
    const list = visibleStandings();
    await sendStandingsList(sock, chatId, msg, list, templates.TOP_SUBTITLE_ALL);
    return;
  }

  // أمر .سجل جوالات: زي .سجل بس بس الأشخاص المسجلين كجوال
  if (text === ".سجل جوالات") {
    if (!canRun(senderId, text, chatId)) {
      await sock.sendMessage(chatId, { text: "⛔ هذا الأمر مخصص لصاحب البوت بس." }, { quoted: msg });
      return;
    }
    const list = standings.getStandingsFiltered((userId) => isMobileEligible(userId, chatId));
    await sendStandingsList(sock, chatId, msg, list, templates.TOP_SUBTITLE_MOBILE);
    return;
  }

  // أمر .تسجيلات: يعرض كل الأعضاء المسجلين (خارجي وجوال) مع منشنهم
  // (اسمها القديم كان .قائمة) — مخصص لصاحب البوت بس
  if (text === ".تسجيلات") {
    if (!canRun(senderId, text, chatId)) {
      await sock.sendMessage(chatId, { text: "⛔ هذا الأمر مخصص لصاحب البوت بس." }, { quoted: msg });
      return;
    }
    const externals = registration.getAllByType("external");
    const mobiles = registration.getAllByType("mobile");
    const out = templates.formatMemberList(externals, mobiles);
    const mentions = [...externals, ...mobiles].map((e) => e.userId);
    await sock.sendMessage(chatId, { text: out, mentions: registration.mentionable(mentions) }, { quoted: msg });
    return;
  }

  // أمر .ريسيت تسجيلات: يصفّر كل التسجيلات (جوال/خارجي) لكل الأعضاء
  // كاملة، فيرجعون يحتاجون يسجلوا نوع جهازهم من جديد — مخصص لصاحب البوت بس
  if (text === ".ريسيت تسجيلات") {
    if (!canRun(senderId, text, chatId)) {
      await sock.sendMessage(chatId, { text: "⛔ هذا الأمر مخصص لصاحب البوت بس." }, { quoted: msg });
      return;
    }
    const count = await registration.resetAll();
    await sock.sendMessage(
      chatId,
      { text: `🗑️ تم تصفير كل التسجيلات بالكامل (${count || 0} تسجيل). الكل يحتاج يسجل من جديد.` },
      { quoted: msg }
    );
    return;
  }

  // أمر .قائمة_تع: يعرض كل عناصر التعداد مع إجاباتها
  if (text === ".قائمة_تع") {
    const out = templates.formatCountsList(store.getCounts());
    await sock.sendMessage(chatId, { text: out }, { quoted: msg });
    return;
  }

  // أمر .قائمة_سس: يعرض كل الأسئلة مع إجاباتها
  if (text === ".قائمة_سس") {
    const out = templates.formatQuestionsList(store.getQuestions());
    await sock.sendMessage(chatId, { text: out }, { quoted: msg });
    return;
  }

  // ✅ أمر .ريسيت نقاط (مخصص لصاحب البوت بس):
  //  • .ريسيت نقاط                  → يصفّر كل نقاط كل الأشخاص (.نقاطي + لوحة التوب)
  //  • .ريسيت نقاط <فقرة> <شخص>     → يعرض نقاط الشخص بالفقرة مرقّمة، وترد
  //    بأرقام النقاط المراد حذفها (تنحذف من .نقاطي ومن التوب تلقائياً، وتصعد
  //    نتيجته التالية للتوب لو تستاهل). <شخص> = منشن / اسم / رقم تسجيل
  //    (1 للجوالات، 1_خارجي للخارجي)
  const resetPointsMatch = text.match(/^\.ريسيت نقاط(?:\s+(ص|كت|تع|سس|فك|تف|عك|تر|تك|تغ))?(?:\s+(.+))?$/);
  if (resetPointsMatch) {
    if (!canRun(senderId, text, chatId)) {
      await sock.sendMessage(chatId, { text: "⛔ هذا الأمر مخصص لصاحب البوت بس." }, { quoted: msg });
      return;
    }
    const shortType = resetPointsMatch[1];
    if (blurHiddenHere(shortType, chatId, senderId)) return;
    const trailingText = resetPointsMatch[2];
    const mentioned = getMentionedJid(msg);
    pendingPointDeletion.delete(senderId); // أي قائمة سابقة معلّقة تنلغي

    if (!shortType && !trailingText && !mentioned) {
      personalHistory.resetAll();
      leaderboard.reset();
      await sock.sendMessage(chatId, { text: "🗑️ تم تصفير كل النقاط لكل الأشخاص (.نقاطي + لوحة التوب)." }, { quoted: msg });
      return;
    }
    if (!shortType || (!trailingText && !mentioned)) {
      await sock.sendMessage(
        chatId,
        { text: "استخدم: .ريسيت نقاط <فقرة> <شخص>\nمثال: .ريسيت نقاط كت 1\n(الشخص: منشن، أو اسم، أو رقمه بـ.تسجيلات — 1 للجوالات، 1_خارجي للخارجي)" },
        { quoted: msg }
      );
      return;
    }
    const poolType = topTypeMap[shortType];
    await resolveTargetOrAsk(sock, chatId, msg, senderId, trailingText, "⚠️ ما لقيت هذا الشخص. استخدم منشن أو اسمه أو رقمه بـ.تسجيلات.", async (target) => {
      const entries = personalHistory.getTop(target, poolType, 10);
      if (entries.length === 0) {
        await sock.sendMessage(
          chatId,
          { text: `⚠️ @${target.split("@")[0]} ما عنده أي نقاط بفقرة ${shortType} بـ.نقاطي.`, mentions: [target] },
          { quoted: msg }
        );
        return;
      }
      const name = entries[0].displayName || target.split("@")[0];
      const lines = entries.map((e, i) => `${i + 1}. ${e.answer} ${formatSeconds(e.elapsed)}`).join("\n");
      pendingPointDeletion.set(senderId, {
        userId: target,
        poolType,
        shortType,
        name,
        entries: entries.map((e) => ({ ...e })), // نسخة وقت العرض
        expiresAt: Date.now() + DISAMBIGUATION_TIMEOUT_MS,
      });
      await sock.sendMessage(
        chatId,
        { text: `نقاط ${shortType} الخاص بـ ${name}\n${lines}\n\nرد بأرقام النقاط اللي تبي تحذفها (مثال: 1 3) خلال 5 دقايق.` },
        { quoted: msg }
      );
    });
    return;
  }

  // أمر .حذف سجل <رقم1> <رقم2> ...: يحذف سجلات معينة من السجل التراكمي
  // حسب رقمها بقائمة .سجل (الترتيب الحالي وقت تنفيذ الأمر) — يقدر ياخذ
  // أكثر من رقم مرة وحدة. مخصص لصاحب البوت بس
  const deleteStandingsMatch = text.match(/^\.حذف سجل(?:\s+(.+))?$/);
  if (deleteStandingsMatch) {
    if (!canRun(senderId, text, chatId)) {
      await sock.sendMessage(chatId, { text: "⛔ هذا الأمر مخصص لصاحب البوت بس." }, { quoted: msg });
      return;
    }
    const argsStr = (deleteStandingsMatch[1] || "").trim();
    const nums = [...new Set(argsStr.split(/\s+/).filter(Boolean).map((n) => parseInt(n, 10)))].filter(
      (n) => Number.isInteger(n) && n >= 1
    );
    if (nums.length === 0) {
      await sock.sendMessage(chatId, { text: "استخدم الأمر مع رقم أو أكثر (نفس الترقيم بـ.سجل): .حذف سجل 17 18 23" }, { quoted: msg });
      return;
    }
    // نأخذ لقطة (snapshot) واحدة من القائمة قبل أي حذف — عشان أرقام
    // الترتيب ما تتزحزح لو حذفنا أكثر من سجل بنفس الأمر
    const list = visibleStandings(); // نفس قائمة .سجل بالضبط (بدون الخاملين) عشان الأرقام تتطابق
    const found = [];
    const notFound = [];
    for (const n of nums) {
      const entry = list[n - 1];
      if (entry) found.push(entry);
      else notFound.push(n);
    }
    found.forEach((e) => standings.removeUser(e.userId));

    let replyText = found.length
      ? `🗑️ تم حذف ${found.length} سجل من السجل التراكمي:\n${found.map((e) => `- ${e.displayName}`).join("\n")}`
      : "⚠️ ما لقيت أي رقم مطابق بالسجل الحالي.";
    if (notFound.length) replyText += `\n\n⚠️ أرقام مو موجودة: ${notFound.join(", ")}`;
    await sock.sendMessage(chatId, { text: replyText, mentions: found.map((e) => e.userId) }, { quoted: msg });
    return;
  }

  // أمر بدء مسابقة (.ف_كل <رقم> أو .ف <رقم> للجوالات) — يفتح قائمة اختيار
  // الفقرات التفاعلية بدل ما يبدأ فورًا
  const hamzaCheckMain = stripHamzaSuffix(text);
  const startCmd = parseStartCommand(hamzaCheckMain.text);
  if (startCmd) {
    if (hasBlockingContest(chatId)) {
      await sock.sendMessage(
        chatId,
        { text: "⚠️ فيه مسابقة شغالة بالفعل بهذي المحادثة. اكتب: .انهاء عشان تنهيها." },
        { quoted: msg }
      );
      return;
    }
    if (pendingPoolSelection.has(chatId)) {
      await sock.sendMessage(
        chatId,
        { text: "⚠️ فيه طلب اختيار فقرات معلّق أصلاً بهذي المحادثة. انتظر صاحبه يختار، أو اكتب .الغاء عشان تلغيه وتقدر تبدأ من جديد." },
        { quoted: msg }
      );
      return;
    }
    clearStalePracticeContest(chatId);
    pendingPoolSelection.set(chatId, {
      starterId: senderId,
      mode: "fnish",
      target: startCmd.target,
      mobileOnly: startCmd.mobileOnly,
      hamzaMode: hamzaCheckMain.hamzaMode,
      expiresAt: Date.now() + POOL_SELECTION_TIMEOUT_MS,
    });
    await sock.sendMessage(chatId, { text: poolSelectionMenuText(chatId) }, { quoted: msg });
    return;
  }

  // 🏁 .فنش <العدد> (جوالات فقط) / .فنش الكل <العدد> (جوال وخارجي): فنش ساحات بدون حساب وقت ولا تسجيل
  // بـ.توب/.سجل. بعد كل سؤال يرد بقائمة النقاط. الفقرات: كتابة (3 كلمات) / صور / سستع
  // (أسئلة+تعداد بالتناوب) وتتبدل تلقائياً حسب النقاط (شوف game.js _finishAfterWin)
  const finishStartMatch = hamzaCheckMain.text.trim().replace(/\s+/g, " ").match(/^\.فنش(?: (الكل))? ?(\d+)$/);
  if (finishStartMatch) {
    const finishTarget = parseInt(finishStartMatch[2], 10);
    if (finishTarget < 3) {
      await sock.sendMessage(chatId, { text: "⚠️ أقل هدف للفنش 3 نقاط." }, { quoted: msg });
      return;
    }
    if (hasBlockingContest(chatId)) {
      await sock.sendMessage(
        chatId,
        { text: "⚠️ فيه مسابقة شغالة بالفعل بهذي المحادثة. اكتب: .انهاء عشان تنهيها." },
        { quoted: msg }
      );
      return;
    }
    if (pendingPoolSelection.has(chatId)) {
      await sock.sendMessage(
        chatId,
        { text: "⚠️ فيه طلب اختيار فقرات معلّق أصلاً بهذي المحادثة. انتظر صاحبه يختار، أو اكتب .الغاء عشان تلغيه وتقدر تبدأ من جديد." },
        { quoted: msg }
      );
      return;
    }
    clearStalePracticeContest(chatId);
    const finishMobileOnly = !finishStartMatch[1];
    // 🔤 الهمزات اختيارية: بس لو كتبت "همزات" بآخر الأمر (.فنش 20 همزات) — وقتها
    // البوت نفسه يختار النمط (حرف + ءء + حرف). بدونها الفنش عادي بدون همزات
    const finishHamza = hamzaCheckMain.hamzaMode;
    const autoPattern = finishHamza ? randomHamzaPattern() : null;
    const contest = new Contest(chatId, sock, "general", finishTarget, {
      mobileOnly: finishMobileOnly,
      hamzaMode: finishHamza,
      allowedPoolTypes: ["writing", "images", "questions", "counts"],
      fixedWordCount: 3,
      finishMode: true,
    });
    if (autoPattern) contest.hamzaPattern = { prefix: autoPattern.prefix, suffix: autoPattern.suffix };
    activeContests.set(chatId, contest);
    try {
      await sock.sendMessage(chatId, {
        text: `🏁 بدأ فنش *بدون توقيت*${finishMobileOnly ? " 📱 (جوالات بس)" : ""}!\nالنقاط المطلوبة للفوز: ${finishTarget}\nالفقرات بالترتيب: كتابة ← صور ← سستع (أسئلة + تعداد)، وتتبدل تلقائياً.\nبالتوفيق للجميع 🍀`,
      });
    } catch (e) {
      console.error("⚠️ فشل إرسال رسالة بدء الفنش (نكمل لبدء السؤال الأول):", e);
    }
    if (autoPattern) {
      // النمط بخط غليظ (بين نجمتين) قبل أول فقرة — الإجابة تنكتب مغلّفة به بدون النجمتين: مءسابوءك
      try {
        await sock.sendMessage(chatId, { text: `*${autoPattern.text}*` });
      } catch (e) {
        console.error("⚠️ فشل إرسال نمط الهمزات (نكمل):", e);
      }
    }
    await safeStartFirstRound(chatId, sock, contest);
    return;
  }

  // أمر .مسابقة <رقم> أو .مسابقة ج <رقم>: فقرات منوعة، تنتهي لما مجموع
  // عدد الأسئلة الكلي (بغض النظر مين جاوب) يوصل الرقم — مو أول شخص يوصل
  // هدف. نفس قائمة اختيار الفقرات
  const hamzaCheckMixed = stripHamzaSuffix(text);
  const mixedMatch = hamzaCheckMixed.text.match(/^\.مسابقة(?:\s+(ج))?\s+(\d+)$/);
  if (mixedMatch) {
    if (hasBlockingContest(chatId)) {
      await sock.sendMessage(
        chatId,
        { text: "⚠️ فيه مسابقة شغالة بالفعل بهذي المحادثة. اكتب: .انهاء عشان تنهيها." },
        { quoted: msg }
      );
      return;
    }
    if (pendingPoolSelection.has(chatId)) {
      await sock.sendMessage(
        chatId,
        { text: "⚠️ فيه طلب اختيار فقرات معلّق أصلاً بهذي المحادثة. انتظر صاحبه يختار، أو اكتب .الغاء عشان تلغيه وتقدر تبدأ من جديد." },
        { quoted: msg }
      );
      return;
    }
    clearStalePracticeContest(chatId);
    pendingPoolSelection.set(chatId, {
      starterId: senderId,
      mode: "mixed",
      roundsTarget: parseInt(mixedMatch[2], 10),
      mobileOnly: mixedMatch[1] === "ج",
      hamzaMode: hamzaCheckMixed.hamzaMode,
      expiresAt: Date.now() + POOL_SELECTION_TIMEOUT_MS,
    });
    await sock.sendMessage(chatId, { text: poolSelectionMenuText(chatId) }, { quoted: msg });
    return;
  }

  // ═══ أوامر التقديم البسيطة (معاينة/تجربة، بدون تسجيل بـ.توب/.سجل) ═══

  if (text === ".ص") {
    await startPractice(chatId, sock, msg, "images");
    return;
  }
  // 🌫️ تغبيش: مخفية، تشتغل فقط بالقروبات المفعّلة (.تفعيل_تغبيش). بغيرها تجاهل صامت
  if (text === ".تغ" && blurImages.isEnabled(chatId)) {
    await startPractice(chatId, sock, msg, "blur");
    return;
  }
  if (text === ".تع") {
    await startPractice(chatId, sock, msg, "counts");
    return;
  }
  if (text === ".س") {
    await startPractice(chatId, sock, msg, "questions");
    return;
  }
  if (text === ".تف") {
    await startPractice(chatId, sock, msg, "dismantle");
    return;
  }
  if (text === ".عك") {
    await startPractice(chatId, sock, msg, "reverse");
    return;
  }
  if (text === ".تر") {
    await startPractice(chatId, sock, msg, "scramble");
    return;
  }
  if (text === ".تك") {
    await startPractice(chatId, sock, msg, "repeat");
    return;
  }

  // ".كت كلمة" / "كلمتين" / ... تغيّر عدد الكلمات الافتراضي لأمر ".كت"
  const wordSetMatch = text.match(/^\.كت (كلمة|كلمتين|ثلاث كلمات|اربع كلمات|خمس كلمات)$/);
  if (wordSetMatch) {
    const count = wordCountLabels[wordSetMatch[1]];
    practiceWordCount.set(chatId, count);
    await sock.sendMessage(chatId, { text: `✅ صار أمر .كت يرسل ${wordSetMatch[1]}.` }, { quoted: msg });
    return;
  }
  if (text === ".كت") {
    const count = practiceWordCount.get(chatId) || 1;
    await startPractice(chatId, sock, msg, "writing", { fixedWordCount: count });
    return;
  }

  // ═══ مسابقات مستمرة (تفتح بأمر، تتوقف بأمر مخصص لها) ═══

  {
    const h = stripHamzaSuffix(text);
    if (h.text === ".مسص") {
      await startEndless(chatId, sock, msg, senderId, "images", { hamzaMode: h.hamzaMode });
      return;
    }
    if (h.text === ".مستغ" && blurImages.isEnabled(chatId)) {
      await startEndless(chatId, sock, msg, senderId, "blur", { hamzaMode: h.hamzaMode });
      return;
    }
    if (h.text === ".مسس") {
      await startEndless(chatId, sock, msg, senderId, "questions", { hamzaMode: h.hamzaMode });
      return;
    }
    if (h.text === ".مستع") {
      await startEndless(chatId, sock, msg, senderId, "counts", { hamzaMode: h.hamzaMode });
      return;
    }
    const msKtMatch = h.text.match(/^\.مسكت\s+(\d+)$/);
    if (msKtMatch) {
      const n = parseInt(msKtMatch[1], 10);
      if (n < 1) {
        await sock.sendMessage(chatId, { text: "لازم رقم 1 أو أكثر." }, { quoted: msg });
        return;
      }
      if (n > 50) {
        await sock.sendMessage(chatId, { text: "🚫 وصلت للحد الأقصى (50 كلمة بالرسالة الوحدة)." }, { quoted: msg });
        return;
      }
      await startEndless(chatId, sock, msg, senderId, "writing", { fixedWordCount: n, hamzaMode: h.hamzaMode });
      return;
    }
    // ✅ .مستك بدون دعم همزات عمداً (بخلاف بقية أوامر .مس-): فقرة "تكرار"
    // تتحقق من الإجابة بمطابقة حرفية دقيقة كاملة برسالة وحدة، فوضع
    // الهمزات (اللي يشتغل على أول محاولة بس) ما ينطبق على نظامها أصلاً
    const msTkMatch = text.match(/^\.مستك\s+(\d+)$/);
    if (msTkMatch) {
      const n = parseInt(msTkMatch[1], 10);
      if (n < 2) {
        await sock.sendMessage(chatId, { text: "لازم رقم 2 أو أكثر." }, { quoted: msg });
        return;
      }
      if (n > 50) {
        await sock.sendMessage(chatId, { text: "🚫 وصلت للحد الأقصى (50 كلمة بالرسالة الوحدة)." }, { quoted: msg });
        return;
      }
      await startEndless(chatId, sock, msg, senderId, "repeat", { fixedWordCount: n });
      return;
    }
    if (h.text === ".مستف") {
      await startEndless(chatId, sock, msg, senderId, "dismantle", { hamzaMode: h.hamzaMode });
      return;
    }
    if (h.text === ".مسعك") {
      await startEndless(chatId, sock, msg, senderId, "reverse", { hamzaMode: h.hamzaMode });
      return;
    }
    if (h.text === ".مستر") {
      await startEndless(chatId, sock, msg, senderId, "scramble", { hamzaMode: h.hamzaMode });
      return;
    }
  }

  if (text === ".سص") {
    await stopEndless(chatId, sock, msg, "images");
    return;
  }
  if (text === ".سس") {
    await stopEndless(chatId, sock, msg, "questions");
    return;
  }
  if (text === ".ستغ" && blurImages.isEnabled(chatId)) {
    await stopEndless(chatId, sock, msg, "blur");
    return;
  }
  if (text === ".ستع") {
    await stopEndless(chatId, sock, msg, "counts");
    return;
  }
  if (text === ".سكت") {
    await stopEndless(chatId, sock, msg, "writing");
    return;
  }
  if (text === ".ستف") {
    await stopEndless(chatId, sock, msg, "dismantle");
    return;
  }
  if (text === ".سعك") {
    await stopEndless(chatId, sock, msg, "reverse");
    return;
  }
  if (text === ".ستر") {
    await stopEndless(chatId, sock, msg, "scramble");
    return;
  }
  if (text === ".ستك") {
    await stopEndless(chatId, sock, msg, "repeat");
    return;
  }

  // ═══ أوامر إدارة التسجيل من المالك ═══

  const removeResetMatch = text.match(/^\.ازالة تصفير(?:\s+(.+))?$/);
  if (removeResetMatch) {
    if (!canRun(senderId, text, chatId)) {
      await sock.sendMessage(chatId, { text: "⛔ هذا الأمر مخصص لصاحب البوت بس." }, { quoted: msg });
      return;
    }
    await resolveTargetOrAsk(sock, chatId, msg, senderId, removeResetMatch[1], "استخدم الأمر مع منشن أو اسم للشخص: .ازالة تصفير @الشخص", async (target) => {
      await registration.hardDelete(target);
      leaderboard.removeUser(target);
      personalHistory.removeUser(target);
      standings.removeUser(target);
      await sock.sendMessage(
        chatId,
        { text: "🗑️ تم إزالة تسجيله وتصفير كل سجلاته من .توب و.سجل.", mentions: [target] },
        { quoted: msg }
      );
    });
    return;
  }

  const removeMatch = text.match(/^\.ازالة(?:\s+(.+))?$/);
  if (removeMatch) {
    if (!canRun(senderId, text, chatId)) {
      await sock.sendMessage(chatId, { text: "⛔ هذا الأمر مخصص لصاحب البوت بس." }, { quoted: msg });
      return;
    }
    await resolveTargetOrAsk(sock, chatId, msg, senderId, removeMatch[1], "استخدم الأمر مع منشن أو اسم للشخص: .ازالة @الشخص", async (target) => {
      await registration.hardDelete(target);
      await sock.sendMessage(
        chatId,
        { text: "✅ تم إزالة تسجيله (بدون تصفير سجلاته من .توب/.سجل).", mentions: [target] },
        { quoted: msg }
      );
    });
    return;
  }

  // 🔀 .همزات / .الغ: تحويل الفنش (الساحات) الشغال بين عادي وهمزات بنصه. للمالك والادمنية (حسب الحزمة)
  if (text === ".همزات" || text === ".الغ") {
    if (!canRun(senderId, text, chatId)) return ownerOnlyDeny();
    const contest = activeContests.get(chatId);
    if (!contest || !contest.active || !contest.finishMode) {
      await sock.sendMessage(chatId, { text: "ما فيه فنش شغال حالياً. الأمر يشتغل بس أثناء الفنش (.فنش)." }, { quoted: msg });
      return;
    }
    const wantOn = text === ".همزات";
    const st = contest.requestFinishHamza(wantOn);
    const reply = {
      already_on: "الفنش همزات أصلاً.",
      already_off: "الفنش عادي أصلاً.",
      cancelled: "تم إلغاء طلب التحويل، الفنش يكمل مثل ما هو.",
      queued: wantOn ? "⏳ بيتحول لهمزات بعد هذا السؤال." : "⏳ بيرجع عادي بعد هذا السؤال.",
    }[st];
    if (reply) await sock.sendMessage(chatId, { text: reply }, { quoted: msg });
    return;
  }

  // أمر وقف المسابقة (بس للفنشات العادية اللي لها هدف — مو المستمرة)
  if (text === ".انهاء") {
    const contest = activeContests.get(chatId);
    if (!contest || !contest.active) {
      await sock.sendMessage(chatId, { text: "ما فيه مسابقة شغالة حالياً." }, { quoted: msg });
      return;
    }
    if (contest.finishMode) {
      // 🏁 بالفنش: .انهاء للادمنية وصاحب البوت بس (غيرهم ما يقدر)
      if (!(isOwner(senderId) || admins.isStaff(senderId, chatId))) {
        await sock.sendMessage(chatId, { text: "⛔ .انهاء بالفنش للادمنية بس." }, { quoted: msg });
        return;
      }
      await contest.finishManualEnd(); // يعرض آخر قائمة نقاط ثم "انتهى الفنش"
      activeContests.delete(chatId);
      return;
    }
    if (contest.endless) {
      const stopCmdFor = { writing: ".سكت", images: ".سص", questions: ".سس", counts: ".ستع", dismantle: ".ستف", reverse: ".سعك", scramble: ".ستر", repeat: ".ستك", blur: ".ستغ" };
      await sock.sendMessage(
        chatId,
        { text: `⚠️ هذي مسابقة مستمرة، ما توقف بـ .انهاء. استخدم: ${stopCmdFor[contest.contestType]}` },
        { quoted: msg }
      );
      return;
    }
    await contest.endContest(); // يوقف ويعرض النتائج مباشرة
    activeContests.delete(chatId); // ✅ نظف من الذاكرة
    return;
  }

  // أمر .سكب: يتخطى السؤال/الصورة/التعداد الحالي (مهما كان نوعه)، يرسل
  // الإجابة الصحيحة، وينتقل للي بعده بدون ما يحسب نقاط لحد
  if (text === ".سكب") {
    const contest = activeContests.get(chatId);
    if (!contest || !contest.active) {
      await sock.sendMessage(chatId, { text: "ما فيه مسابقة شغالة حالياً." }, { quoted: msg });
      return;
    }
    if (contest.paused) {
      await sock.sendMessage(chatId, { text: "⏸️ المسابقة موقوفة. اكتب .كمل" }, { quoted: msg });
      return;
    }
    if (contest.finishMode) {
      // 🏁 بالفنش: .سكب للادمنية وصاحب البوت بس (وغيره السؤال ينسكب تلقائياً بعد 7 ثواني بدون إجابة)
      if (!(isOwner(senderId) || admins.isStaff(senderId, chatId))) {
        await sock.sendMessage(chatId, { text: "⛔ .سكب بالفنش للادمنية بس." }, { quoted: msg });
        return;
      }
      const done = await contest.finishManualSkip();
      if (!done) await sock.sendMessage(chatId, { text: "ما فيه سؤال حالياً يُسكب." }, { quoted: msg });
      return;
    }
    const skipped = await contest.skipRound(msg);
    if (!skipped) {
      await sock.sendMessage(chatId, { text: "ما فيه سؤال حالياً يُسكب." }, { quoted: msg });
    }
    return;
  }

  // ➕ .تمديد <رقم>: يمدد فنش انتهى قبل شوي (خلال 15 دقيقة، ولا بدأ بعده شي) ويكمله من حيث وقف — للادمنية وصاحب البوت بس
  const extendMatch = text.match(/^\.تمديد\s+([0-9٠-٩]+)$/);
  if (extendMatch) {
    if (!(isOwner(senderId) || admins.isStaff(senderId, chatId))) {
      await sock.sendMessage(chatId, { text: "⛔ .تمديد للادمنية بس." }, { quoted: msg });
      return;
    }
    const cur = activeContests.get(chatId);
    if (cur && cur.active) {
      await sock.sendMessage(chatId, { text: "⚠️ فيه مسابقة شغالة حالياً، التمديد بعد ما تنتهي." }, { quoted: msg });
      return;
    }
    const n = Number(toAsciiDigits(extendMatch[1]));
    if (!Number.isInteger(n) || n < 1 || n > 1000) {
      await sock.sendMessage(chatId, { text: "⚠️ اكتب رقم صحيح من 1 إلى 1000. مثال: .تمديد 5" }, { quoted: msg });
      return;
    }
    const old = takeExtendable(chatId);
    if (!old) {
      await sock.sendMessage(chatId, { text: "ما فيه فنش منتهي يقبل التمديد (يبقى مستعد 15 دقيقة بعد نهايته، وينلغي لو بدأ فنش/مسابقة جديدة)." }, { quoted: msg });
      return;
    }
    activeContests.set(chatId, old);
    if (!old.extend(n)) {
      activeContests.delete(chatId);
      await sock.sendMessage(chatId, { text: "⚠️ تعذّر تمديد هذا الفنش." }, { quoted: msg });
    }
    return;
  }

  // ⏸️ .وقف / ▶️ .كمل: يوقف تقديم الأسئلة مؤقتاً ويكمل من نفس النقطة (للادمنية وصاحب البوت بس)
  if (text === ".وقف" || text === ".كمل") {
    const contest = activeContests.get(chatId);
    if (!contest || !contest.active) return; // ما فيه مسابقة: صمت
    if (!(isOwner(senderId) || admins.isStaff(senderId, chatId))) {
      await sock.sendMessage(chatId, { text: `⛔ ${text} للادمنية بس.` }, { quoted: msg });
      return;
    }
    if (text === ".وقف") {
      if (!contest.pause()) {
        await sock.sendMessage(chatId, { text: "المسابقة موقوفة بالفعل. اكتب .كمل" }, { quoted: msg });
        return;
      }
      await sock.sendMessage(chatId, { text: "⏸️ تم إيقاف المسابقة مؤقتاً. اكتب .كمل عشان تكمل من نفس المكان." }, { quoted: msg });
    } else {
      if (!contest.resume()) {
        await sock.sendMessage(chatId, { text: "المسابقة مو موقوفة." }, { quoted: msg });
        return;
      }
      await sock.sendMessage(chatId, { text: "▶️ كملنا." }, { quoted: msg });
    }
    return;
  }

  // أمر عرض النقاط الحالية أثناء المسابقة
  if (text === "النقاط") {
    const contest = activeContests.get(chatId);
    if (!contest || !contest.active) {
      await sock.sendMessage(chatId, { text: "ما فيه مسابقة شغالة حالياً." }, { quoted: msg });
      return;
    }
    await contest.sendScoreboard();
    return;
  }

  // تمرير الرسالة لمحرك المسابقة النشطة (لفحص الإجابات)
  const contest = activeContests.get(chatId);
  if (contest && contest.active) {
    await contest.handleMessage(msg, text, senderId);
  } else if (contest) {
    activeContests.delete(chatId); // مسابقة منتهية (فاز أحد بالهدف) — نحرر ذاكرتها
  }
}

// 🧹 تنظيف دوري: مسابقات انتهت تلقائياً (وصل أحد الهدف) كانت تبقى
// بالـMap بكل نقاطها وأسمائها وسوكتها لين تجي رسالة جديدة، وطلبات اختيار
// فقرات/تشابه أسماء منتهية الصلاحية تبقى بدون مسح
setInterval(() => {
  const now = Date.now();
  for (const [chatId, c] of activeContests) if (!c.active) activeContests.delete(chatId);
  for (const [chatId, p] of pendingPoolSelection) if (now > p.expiresAt) pendingPoolSelection.delete(chatId);
  for (const [id, p] of pendingDisambiguation) if (now > p.expiresAt) pendingDisambiguation.delete(id);
  for (const [id, p] of pendingPointDeletion) if (now > p.expiresAt) pendingPointDeletion.delete(id);
}, 5 * 60 * 1000).unref();

// نقطة البداية: نتصل بقاعدة البيانات ونسحب كل البيانات المحفوظة (مرة
// وحدة بس، مو عند كل إعادة اتصال بواتساب)، وبعدها نشغّل اتصال واتساب
async function main() {
  loopGuard.start();
  mediaHealth.setReconnect(() => softReconnect()); // إصلاح تلقائي لو الصور علقت (راجع mediaHealth.js)
  ({ makeWASocket, useMultiFileAuthState, DisconnectReason, fetchLatestBaileysVersion, fetchLatestWaWebVersion } = await loadBaileys());
  require("./versionInfo").logVersions();
  startHealthServer(); // يفتح منفذ HTTP بسيط (يحتاجه Render وأشباهه)

  await db.connect(store.getConfig().mongoUri);
  await Promise.all([
    usedStore.loadFromDb(),
    cloudImages.loadFromDb().then(() => cloudImages.startAutoReload()),
    blurImages.loadFromDb(),
    extraData.loadFromDb().then(() => extraData.startAutoReload()),
    leaderboard.loadFromDb(),
    personalHistory.loadFromDb(),
    standings.loadFromDb(),
    registration.loadFromDb(),
    moderation.loadFromDb(),
    dmPermissions.loadFromDb(),
    topLock.loadFromDb(),
    admins.loadFromDb(),
    changeRequests.loadFromDb(),
    roulette.loadFromDb(),
    rasad.loadFromDb(),
    matsuriSystem.loadFromDb(),
  ]);
  // 🌱 نبذر تاريخ .نقاطي الشخصي بأفضل نتيجة موجودة أصلاً بلوحة الصدارة
  // العامة — عشان اللي عنده نتائج من قبل إضافة هذي الميزة يشوفها فورًا
  // بدون ما يحتاج يلعب من جديد. آمنة تتكرر كل تشغيل (idempotent)
  for (const poolType of leaderboard.getAllTypes()) {
    personalHistory.seedFromLeaderboard(leaderboard.getTop(poolType, 999), poolType);
  }
  // 🔒 ننتظر لين نتأكد ما فيه نسخة ثانية من البوت شغّالة (تعارض جلسات
  // يقفل الاتصال بواتساب بخطأ device_removed) — سيرفر الـHTTP فوق شغّال
  // أصلاً فيرضي فحص Render الصحي، حتى لو انتظرنا هنا شوي
  await instanceLock.acquireWithRetry();
  matsuriSystem.init({ getSock: () => currentSock, getGroupMeta: (jid) => getGroupMeta(jid, () => currentSock), activeContests });
  await connectSocket();
  await reminders.init({ getSock: () => currentSock });
  matsuriSystem.start();
  maintenance.start();
  inactivity.start((userId) => isOwner(userId)); // 🧹 تنظيف الخاملين (7 أيام: يتخفّون، 15 يوم: تتصفّر سجلاتهم)
}
// 🧹 الصيانة التلقائية (شوف maintenance.js): تنظيف الذاكرة، علاج توقف التشفير،
// وإعادة اتصال خفيفة بنفس الجلسة (بدون QR)
async function softReconnect() {
  if (connecting) return;
  try {
    await flushPendingAuth();
  } catch (e) {
    /* تجاهل */
  }
  await connectSocket();
}
// ملخص كل 10 دقايق (فقط لو فيه رسائل فشل تشفيرها) بدل سطر لكل رسالة
setInterval(() => {
  const summary = sessionHealer.takeSummary();
  if (summary) console.log(summary);
}, 10 * 60 * 1000).unref();

const maintenance = createMaintenance({
  reconnect: softReconnect,
  healEncryption: () => resetChatEncryption(),
  hasActiveContest: () => {
    for (const c of activeContests.values()) if (c.active) return true;
    return false;
  },
});

// ✅ معالج إغلاق واحد موحّد (كان فيه معالجين، أول واحد يخلص يقتل
// البرنامج قبل ما الثاني يحفظ بياناته). نحفظ كل شي معلّق بالتوازي مع مهلة
// أمان 10 ثواني عشان ما نعلق
let shuttingDown = false;
async function shutdown(signal) {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`🛑 استلمنا ${signal} — نحفظ كل البيانات المعلّقة ونطفي بأمان...`);
  setTimeout(() => process.exit(0), 10000).unref();
  const step = (name, fn) =>
    Promise.resolve()
      .then(fn)
      .catch((e) => console.error(`⚠️ خطأ أثناء حفظ ${name} وقت الإغلاق:`, e.message));
  await Promise.all([
    step("جلسة واتساب", flushPendingAuth),
    step("السجل الشخصي", () => personalHistory.flushPending()),
    step("لوحة الصدارة", () => leaderboard.flushPending()),
    step("قفل التكرار", () => usedStore.flushPending()),
    step("الرصد", () => rasad.flushPending()),
  ]);
  await step("قفل النسخة", () => instanceLock.release());
  process.exit(0);
}
process.on("SIGTERM", () => shutdown("SIGTERM"));
process.on("SIGINT", () => shutdown("SIGINT"));

main().catch((err) => {
  // بدون هذا: أي خطأ بالتشغيل الأول يتحول لتحذير وبس، والبرنامج يفضل شغال
  // (فحص Render الصحي يمر) لكن البوت ما يتصل بواتساب أبداً لين تعيد النشر يدوياً
  console.error("🛑 فشل تشغيل البوت:", err);
  setTimeout(() => process.exit(1), 500);
});
