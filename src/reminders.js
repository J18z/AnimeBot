// ⏰ .تذكير — تذكيرات بتوقيت السعودية (UTC+3)، محفوظة بالقاعدة وتنرجع بعد إعادة التشغيل
const { getDb } = require("./db");

const TZ_MS = 3 * 3600 * 1000;
const COL = "reminders";
const MAX_TIMER = 2 ** 31 - 1;
const PENDING_TTL_MS = 3 * 60 * 1000;
const MAX_LATE_MS = 30 * 60 * 1000; // لو انتهى وقته والبوت كان مطفي أكثر من هذا نتجاهله

let getSock = () => null;
let list = []; // { _id, chatId, senderId, targetId, text, at }
const timers = new Map();
const pending = new Map(); // chatId|sender -> { targetId, text, until }

function col() {
  const db = getDb();
  return db ? db.collection(COL) : null;
}

const norm = (s) => String(s || "").replace(/[٠-٩]/g, (d) => "٠١٢٣٤٥٦٧٨٩".indexOf(d));

// "19:58" / "19.58" / "١٩:٥٨" → { h, m } أو null (غلط بالصيغة) أو undefined (مو شكل وقت أصلاً)
function parseTime(raw) {
  const m = norm(raw).trim().match(/^(\d{1,2})\s*[:.]\s*(\d{1,2})$/);
  if (!m) return undefined;
  const h = parseInt(m[1], 10);
  const mi = parseInt(m[2], 10);
  if (m[2].length !== 2 || h > 23 || mi > 59) return null;
  return { h, m: mi };
}

// أقرب وقت قادم لـ h:m بتوقيت السعودية → { at (UTC ms), tomorrow }
function nextAt(h, m, now = Date.now()) {
  const s = new Date(now + TZ_MS);
  let at = Date.UTC(s.getUTCFullYear(), s.getUTCMonth(), s.getUTCDate(), h, m) - TZ_MS;
  let tomorrow = false;
  if (at <= now + 5000) {
    at += 24 * 3600 * 1000;
    tomorrow = true;
  }
  return { at, tomorrow };
}

const digits = (id) => String(id || "").split("@")[0].split(":")[0];

async function send(r, tries = 0) {
  const sock = getSock();
  const body = `${r.text ? r.text + " " : "⏰ تذكير "}@${digits(r.targetId)}`;
  try {
    if (!sock) throw new Error("no sock");
    await sock.sendMessage(r.chatId, { text: body, mentions: [r.targetId] });
    await remove(r._id);
  } catch (e) {
    if (tries < 20) {
      const t = setTimeout(() => send(r, tries + 1), 30000);
      if (t.unref) t.unref();
    } else {
      console.error("⚠️ تذكير: فشل الإرسال نهائياً:", e && e.message);
      await remove(r._id);
    }
  }
}

function arm(r) {
  clearTimeout(timers.get(r._id));
  const delay = r.at - Date.now();
  const t = setTimeout(() => (r.at - Date.now() > 1000 ? arm(r) : send(r)), Math.max(0, Math.min(delay, MAX_TIMER)));
  if (t.unref) t.unref();
  timers.set(r._id, t);
}

async function remove(id) {
  clearTimeout(timers.get(id));
  timers.delete(id);
  list = list.filter((x) => x._id !== id);
  const c = col();
  if (c) {
    try {
      await c.deleteOne({ _id: id });
    } catch (e) {
      /* تجاهل */
    }
  }
}

async function add(r) {
  r._id = `r${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  list.push(r);
  const c = col();
  if (c) {
    try {
      await c.insertOne({ ...r });
    } catch (e) {
      console.error("⚠️ تذكير: ما انحفظ بالقاعدة:", e && e.message);
    }
  }
  arm(r);
  return r;
}

async function init(opts) {
  getSock = opts.getSock;
  const c = col();
  if (c) {
    try {
      list = await c.find({}).toArray();
    } catch (e) {
      console.error("⚠️ تذكير: فشل التحميل:", e && e.message);
    }
  }
  const now = Date.now();
  for (const r of [...list]) {
    if (r.at < now - MAX_LATE_MS) await remove(r._id);
    else arm(r);
  }
  if (list.length) console.log(`⏰ تذكيرات محمّلة: ${list.length}`);
}

function fmtDay(tomorrow) {
  return tomorrow ? "بكرا" : "اليوم";
}

// يعالج رسالة. يرجع true لو استهلكها. msg: رسالة واتساب، mentions: كل المنشنات
async function handle(sock, msg, text, chatId, senderId, allowed, mentions) {
  const pk = `${chatId}|${senderId}`;
  const t = String(text || "").trim();

  // ① ننتظر وقت من نفس الشخص
  const p = pending.get(pk);
  if (p && Date.now() > p.until) pending.delete(pk);
  else if (p && !t.startsWith(".")) {
    const tm = parseTime(t);
    if (tm === undefined) return false; // كلام عادي، نتركه
    if (tm === null) {
      await sock.sendMessage(chatId, { text: "⚠️ الصيغة غلط. اكتب الوقت بنظام 24 ساعة مثل *19:58* (7:58 مساءً)." }, { quoted: msg });
      return true;
    }
    pending.delete(pk);
    await finish(sock, msg, chatId, senderId, p, tm);
    return true;
  }

  // ② أمر .تذكير
  const m = t.match(/^\.تذكير(?:\s+([\s\S]*))?$/);
  if (!m) return false;
  if (!allowed) return false;
  let rest = (m[1] || "").replace(/@\d+/g, " ").replace(/\s+/g, " ").trim();
  const targetId = (mentions && mentions[0]) || senderId;
  let tm = null;
  const inline = rest.match(/^(\d{1,2}\s*[:.]\s*\d{2})\b\s*(.*)$/s);
  if (inline) {
    const pt = parseTime(inline[1]);
    if (pt) {
      tm = pt;
      rest = inline[2].trim();
    }
  }
  const data = { targetId, text: rest };
  if (tm) {
    await finish(sock, msg, chatId, senderId, data, tm);
    return true;
  }
  pending.set(pk, { ...data, until: Date.now() + PENDING_TTL_MS });
  await sock.sendMessage(chatId, { text: "⏰ الرجاء تحديد الوقت بصيغة 24 ساعة (بتوقيت السعودية)، مثلاً *19:58* يعني 7:58 مساءً." }, { quoted: msg });
  return true;
}

async function finish(sock, msg, chatId, senderId, data, tm) {
  const { at, tomorrow } = nextAt(tm.h, tm.m);
  await add({ chatId, senderId, targetId: data.targetId, text: data.text, at });
  const hh = String(tm.h).padStart(2, "0");
  const mm = String(tm.m).padStart(2, "0");
  await sock.sendMessage(
    chatId,
    { text: `✅ تم، بذكّر ${data.targetId === senderId ? "" : "@" + digits(data.targetId) + " "}الساعة ${hh}:${mm} (${fmtDay(tomorrow)}) بتوقيت السعودية${data.text ? `:\n${data.text}` : "."}`, mentions: data.targetId === senderId ? [] : [data.targetId] },
    { quoted: msg }
  );
}

module.exports = { init, handle, parseTime, nextAt, _list: () => list, _arm: arm };
