// 🌫️ فقرة التغبيش: بنك صور مغبّشة منفصل تماماً عن بنك الصور (نفس فكرة cloudImages لكن بمجلد وcollection خاصين)
// - الصور على Cloudinary بمجلد quizblur/، وبياناتها بقاعدة MongoDB (collection: blurImages)
// - تستخدم دوال الرفع/الحذف/الجلب من cloudImages (نفس الحساب والمتغيرات)
// - الفقرة مخفية: تشتغل فقط بالقروبات اللي فعّلها المالك بـ .تفعيل_تغبيش (المحفوظة بإعدادات ماتسوري)

const { getDb } = require("./db");
const cloud = require("./cloudImages");

const COLLECTION = "blurImages";
const FOLDER = "quizblur";
const SETTING_KEY = "blurChats";

let docs = [];
let items = [];

function toItem(d) {
  const it = { id: d._id, file: `cloud:${d.publicId}`, question: "من هذه الشخصية؟", answers: d.answers, points: d.points || 1 };
  if (d.type) it.type = d.type;
  if (d.required) it.required = d.required;
  if (d.alt) it.alt = d.alt;
  return it;
}
function altOfChar(charKey, answers) {
  const key = JSON.stringify(answers);
  const d = docs.find((x) => x.charKey === charKey && x.alt && x.alt.length && JSON.stringify(x.answers) === key);
  return d ? d.alt : undefined;
}
function rebuild() {
  items = docs.map((d) => {
    const it = toItem(d);
    if (!it.alt) {
      const a = altOfChar(d.charKey, d.answers);
      if (a) it.alt = a;
    }
    return it;
  });
}

async function loadFromDb() {
  const db = getDb();
  if (!db) return;
  try {
    docs = (await db.collection(COLLECTION).find({}).toArray()).sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0));
    rebuild();
    console.log(`🌫️ تحميل ${docs.length} صورة تغبيش.`);
  } catch (e) {
    console.error("خطأ تحميل صور التغبيش:", e.message);
  }
}

async function upsertDocs(list) {
  const db = getDb();
  if (db) for (const d of list) await db.collection(COLLECTION).replaceOne({ _id: d._id }, d, { upsert: true });
  const byId = new Map(docs.map((d) => [d._id, d]));
  for (const d of list) byId.set(d._id, d);
  docs = [...byId.values()].sort((x, y) => (x.createdAt || 0) - (y.createdAt || 0));
  rebuild();
}

const getItems = () => items;
const getDocs = () => docs;
const ofChar = (k) => docs.filter((d) => d.charKey === k);
function listChars() {
  const m = new Map();
  for (const d of docs) {
    const e = m.get(d.charKey) || { charKey: d.charKey, count: 0, answers: d.answers };
    e.count += 1;
    m.set(d.charKey, e);
  }
  return [...m.values()];
}

async function addImage(charKey, buffer, spec) {
  const existing = ofChar(charKey);
  let base = spec && spec.answers ? spec : null;
  if (!base) {
    if (!existing.length) throw new Error("NEED_ANSWERS");
    const f = existing[0];
    base = { answers: f.answers, type: f.type, required: f.required, points: f.points, alt: f.alt && f.alt.length ? f.alt : altOfChar(charKey, f.answers) };
  }
  let n = 1;
  const used = new Set(existing.map((d) => d._id));
  while (used.has(`bl:${charKey}_${n}`)) n++;
  const id = `bl:${charKey}_${n}`;
  const publicId = `${FOLDER}/${charKey}_${n}`;
  await cloud.uploadBuffer(buffer, publicId);
  const doc = { _id: id, charKey, publicId, answers: base.answers, points: base.points || 1, createdAt: Date.now() };
  if (base.type) doc.type = base.type;
  if (base.required) doc.required = base.required;
  if (base.alt) doc.alt = base.alt;
  const db = getDb();
  if (db) await db.collection(COLLECTION).insertOne(doc);
  docs = [...docs, doc];
  rebuild();
  return { doc, n: existing.length + 1 };
}

async function removeImages(charKey, n) {
  const list = ofChar(charKey);
  const targets = n ? list.slice(n - 1, n) : list;
  if (!targets.length) return 0;
  for (const d of targets) {
    try {
      await cloud.destroy(d.publicId);
    } catch (e) {
      console.error(`⚠️ فشل حذف ${d.publicId} من Cloudinary (نكمل حذف بياناتها):`, e.message);
    }
  }
  const db = getDb();
  if (db) await db.collection(COLLECTION).deleteMany({ _id: { $in: targets.map((d) => d._id) } });
  const gone = new Set(targets.map((d) => d._id));
  docs = docs.filter((d) => !gone.has(d._id));
  rebuild();
  return targets.length;
}

// ───────── تفعيل القروبات ─────────
function store() {
  return require("../matsuri/mStore");
}
function enabledChats() {
  const v = store().getSetting(SETTING_KEY);
  return Array.isArray(v) ? v : [];
}
const isEnabled = (chatId) => !!chatId && enabledChats().includes(chatId);
function enable(chatId) {
  const l = enabledChats();
  if (l.includes(chatId)) return false;
  store().setSetting(SETTING_KEY, [...l, chatId]);
  return true;
}
function disable(chatId) {
  const l = enabledChats();
  if (!l.includes(chatId)) return false;
  store().setSetting(SETTING_KEY, l.filter((x) => x !== chatId));
  return true;
}

module.exports = { upsertDocs, loadFromDb, getItems, getDocs, ofChar, listChars, addImage, removeImages, isEnabled, enable, disable, enabledChats };
