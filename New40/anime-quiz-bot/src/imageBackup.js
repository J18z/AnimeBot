// 💾 نسخ احتياطي لصور Cloudinary كملفات tar (بدون أي مكتبة) واسترجاعها لحساب جديد.
// كل جزء = مانيفست (manifest.json: بيانات الصور) + ملفات الصور. الأجزاء مستقلة: تسترجع أي جزء لوحده.
const cloud = require("./cloudImages");

const PART_BYTES = 15 * 1024 * 1024; // حجم الجزء التقريبي: صغير عشان ذاكرة الاستضافة المجانية (الذروة ≈ 3-4 أضعافه وقت الإرسال)

function tarHeader(name, size) {
  const h = Buffer.alloc(512);
  h.write(name, 0, 100, "utf8");
  h.write("0000644\0", 100);
  h.write("0000000\0", 108);
  h.write("0000000\0", 116);
  h.write(size.toString(8).padStart(11, "0") + "\0", 124);
  h.write(Math.floor(Date.now() / 1000).toString(8).padStart(11, "0") + "\0", 136);
  h.write("        ", 148); // checksum placeholder
  h.write("0", 156);
  h.write("ustar\0", 257);
  h.write("00", 263);
  let sum = 0;
  for (const b of h) sum += b;
  h.write(sum.toString(8).padStart(6, "0") + "\0 ", 148);
  return h;
}
function tarPack(files) {
  const out = [];
  for (const f of files) {
    out.push(tarHeader(f.name, f.data.length), f.data);
    const pad = (512 - (f.data.length % 512)) % 512;
    if (pad) out.push(Buffer.alloc(pad));
  }
  out.push(Buffer.alloc(1024));
  return Buffer.concat(out);
}
function tarUnpack(buf) {
  const files = [];
  let off = 0;
  while (off + 512 <= buf.length) {
    const h = buf.subarray(off, off + 512);
    if (h.every((b) => b === 0)) break;
    const name = h.toString("utf8", 0, 100).replace(/\0.*$/s, "");
    const size = parseInt(h.toString("ascii", 124, 135).replace(/\0.*$/s, "").trim() || "0", 8);
    off += 512;
    if (!Number.isFinite(size) || off + size > buf.length) throw new Error("ملف tar تالف أو ناقص");
    files.push({ name, data: Buffer.from(buf.subarray(off, off + size)) });
    off += Math.ceil(size / 512) * 512;
  }
  return files;
}

// ── حالة النسخ (أي صور انحفظت بأي جزء) — بالقاعدة، وبالذاكرة لو ما فيه قاعدة ──
const { getDb } = require("./db");
let memState = null;
async function loadState() {
  const db = getDb();
  if (db) {
    try {
      const d = await db.collection("imageBackup").findOne({ _id: "state" });
      return d && Array.isArray(d.parts) ? d : null;
    } catch (e) {
      return memState;
    }
  }
  return memState;
}
async function saveState(parts) {
  memState = { _id: "state", parts, updatedAt: Date.now() };
  const db = getDb();
  if (db) {
    try {
      await db.collection("imageBackup").replaceOne({ _id: "state" }, memState, { upsert: true });
    } catch (e) {
      console.error("⚠️ ما قدرت أحفظ حالة النسخ:", e && e.message);
    }
  }
}

// يحزّم docs (بالترتيب) لأجزاء تبدأ من رقم startN ويسلّم كل جزء لـonPart(buffer, fileName, n).
// يرجع { ok, missing:[publicId], made:[{n, ids, bytes}] }
async function packDocs(docs, startN, onPart, onProgress) {
  const missing = [];
  const made = [];
  let ok = 0;
  let files = [];
  let pdocs = [];
  let ids = [];
  let bytes = 0;
  let n = startN;
  const send = async () => {
    if (!pdocs.length) return;
    const manifest = Buffer.from(JSON.stringify({ version: 1, createdAt: Date.now(), docs: pdocs, files: files.map((f) => ({ name: f.name, publicId: f.publicId })) }, null, 1));
    const tar = tarPack([{ name: "manifest.json", data: manifest }, ...files.map((f) => ({ name: f.name, data: f.data }))]);
    await onPart(tar, `quiz-images-part${String(n).padStart(2, "0")}.tar`, n);
    made.push({ n, ids, bytes });
    n++;
    files = [];
    pdocs = [];
    ids = [];
    bytes = 0;
  };
  for (let i = 0; i < docs.length; i++) {
    const d = docs[i];
    try {
      const data = await cloud.fetchOriginal(d.publicId);
      files.push({ name: `img${String(i + 1).padStart(5, "0")}.bin`, publicId: d.publicId, data });
      pdocs.push(d);
      ids.push(d._id);
      bytes += data.length;
      ok++;
    } catch (e) {
      missing.push(d.publicId);
    }
    if (onProgress && (i + 1) % 25 === 0) onProgress(i + 1, docs.length);
    if (bytes >= PART_BYTES) await send();
  }
  await send();
  return { ok, missing, made };
}

// 📦 نسخ كامل: كل الصور من الصفر (يعيد ترقيم الأجزاء ويصفّر الحالة)
async function backupAll(onPart, onProgress) {
  const docs = cloud.getDocs();
  if (!docs.length) return { total: 0, ok: 0, missing: [], parts: 0 };
  const r = await packDocs(docs, 1, onPart, onProgress);
  await saveState(r.made);
  return { total: docs.length, ok: r.ok, missing: r.missing, parts: r.made.length };
}

// ➕ نسخ تزايدي: بس الصور الجديدة بعد آخر نسخ.
// لو آخر جزء صغير (أقل من نصف الحجم) ندمجه مع الجديد ونرسله بنفس رقمه (يستبدل القديم عندك)
async function backupNew(onPart, onProgress) {
  const state = await loadState();
  if (!state || !state.parts.length) return { noState: true };
  const docs = cloud.getDocs();
  const byId = new Map(docs.map((d) => [d._id, d]));
  const done = new Set(state.parts.flatMap((p) => p.ids));
  const fresh = docs.filter((d) => !done.has(d._id));
  if (!fresh.length) return { total: docs.length, added: 0, parts: [], replaced: null, missing: [] };
  const keep = state.parts.slice();
  const last = keep[keep.length - 1];
  let list = fresh;
  let startN = last.n + 1;
  let replaced = null;
  if (last.bytes < PART_BYTES / 2) {
    keep.pop();
    list = [...last.ids.map((id) => byId.get(id)).filter(Boolean), ...fresh];
    startN = last.n;
    replaced = last.n;
  }
  const r = await packDocs(list, startN, onPart, onProgress);
  await saveState([...keep, ...r.made]);
  const freshIds = new Set(fresh.map((d) => d.publicId));
  const added = fresh.length - r.missing.filter((m) => freshIds.has(m)).length;
  return { total: docs.length, added, parts: r.made.map((m) => m.n), replaced, missing: r.missing };
}

// يسترجع جزء: يرفع الصور لحساب Cloudinary الحالي (متغيرات البيئة) بنفس الـpublic_id ويرجّع الوثائق
async function restorePart(tarBuf, onProgress) {
  const files = tarUnpack(tarBuf);
  const mf = files.find((f) => f.name === "manifest.json");
  if (!mf) throw new Error("ما لقيت manifest.json — هذا مو ملف نسخة احتياطية من البوت");
  const manifest = JSON.parse(mf.data.toString("utf8"));
  const byName = new Map(files.map((f) => [f.name, f.data]));
  let uploaded = 0;
  const failed = [];
  const imgs = manifest.files || [];
  for (let i = 0; i < imgs.length; i++) {
    const f = imgs[i];
    const data = byName.get(f.name);
    if (!data) {
      failed.push(f.publicId);
      continue;
    }
    try {
      await cloud.uploadBuffer(data, f.publicId);
      uploaded++;
    } catch (e) {
      failed.push(f.publicId);
    }
    if (onProgress && (i + 1) % 20 === 0) onProgress(i + 1, imgs.length);
  }
  const ok = new Set(imgs.map((f) => f.publicId).filter((p) => !failed.includes(p)));
  // نرجّع الوثائق بس لصور انرفعت فعلاً (ونضيف اللي ما كانت بالنسخة لكنها موجودة بالقاعدة ما نلمسها)
  const docs = (manifest.docs || []).filter((d) => ok.has(d.publicId));
  await cloud.upsertDocs(docs);
  return { uploaded, failed, docs: docs.length };
}

module.exports = { backupAll, backupNew, loadState, restorePart, tarPack, tarUnpack };
