// 🌫️ أوامر إدارة فقرة التغبيش (للمالك فقط): .ضف تغ | .حذف تغ | .عرض تغ | .قائمة_تغ | .تفعيل_تغبيش | .تعطيل_تغبيش
// مخفية: ما تظهر بأي قائمة مساعدة. نفس منطق أوامر الصور بس ببنك منفصل (blurImages)
const blur = require("./blurImages");
const cloud = require("./cloudImages");

const NAME = "(?:تغبيش|تغ)";
const USAGE =
  "استخدم: .ضف تغ <اسم بالانجليزي> <الإجابات> + أرسل الصورة مع الأمر (أو رد عليها)\nمثال: .ضف تغ naruto ناروتو|نارتو\nصورة ثانية لنفس الشخصية: .ضف تغ naruto\nإجابتين مطلوبتين: .ضف تغ bigmam بيغ+مام";

function parseSpec(rest) {
  if (!rest) return null;
  const parts = rest.split(/[|،]/).map((x) => x.trim()).filter(Boolean);
  const mainSlots = (parts[0] || "").split("+").map((x) => x.trim()).filter(Boolean);
  if (!mainSlots.length) return undefined;
  if (mainSlots.length === 1) return { answers: parts };
  const spec = { answers: mainSlots.map((x) => [x]), type: "count", required: mainSlots.length };
  if (parts.length > 1) spec.alt = parts.slice(1);
  return spec;
}
const ansText = (d) =>
  (Array.isArray(d.answers[0]) ? d.answers.map((a) => a.join("/")).join(" + ") : d.answers.join(" | ")) + (Array.isArray(d.alt) && d.alt.length ? " | " + d.alt.join(" | ") : "");

// يرجع true لو الرسالة أمر تغبيش وتعامل معها
async function handle(sock, msg, text, chatId, senderId, d) {
  const t = String(text || "").trim();
  const reply = (x) => sock.sendMessage(chatId, { text: x }, { quoted: msg });
  const isCmd =
    new RegExp(`^\\.(?:ضف|حذف|عرض)\\s+${NAME}(?:\\s|$)`).test(t) || new RegExp(`^\\.قائمة_${NAME}$`).test(t) || /^\.(?:تفعيل|تعطيل)_تغبيش$/.test(t);
  if (!isCmd) return false;
  // مخفية: تجاهل صامت لغير المسموح. المالك دايماً؛ غيره (ادمن بحزمته) فقط بقروب مفعّل فيه التغبيش
  const owner = d.isOwner(senderId);
  if (!owner && !(blur.isEnabled(chatId) && d.canRun(t))) return true;

  if (t === ".تفعيل_تغبيش" || t === ".تعطيل_تغبيش") {
    if (!owner) return true;
    if (!/@g\.us$/.test(chatId)) return (await reply("⚠️ استخدمه داخل القروب اللي تبي تفعّل فيه الفقرة."), true);
    if (t === ".تفعيل_تغبيش") await reply(blur.enable(chatId) ? "✅ تم تفعيل فقرة التغبيش بهذا القروب (رقم 9 بقائمة .ف، وأوامر .تغ .مستغ .ستغ)." : "ℹ️ الفقرة مفعّلة هنا من قبل.");
    else await reply(blur.disable(chatId) ? "✅ تم تعطيل فقرة التغبيش بهذا القروب." : "ℹ️ الفقرة مو مفعّلة هنا أصلاً.");
    return true;
  }

  if (new RegExp(`^\\.قائمة_${NAME}$`).test(t)) {
    const list = blur.listChars().sort((x, y) => x.charKey.localeCompare(y.charKey));
    if (!list.length) return (await reply("ما فيه صور تغبيش مضافة للحين."), true);
    const total = list.reduce((n, c) => n + c.count, 0);
    await reply(`> 🌫️ صور التغبيش (${list.length} شخصية، ${total} صورة):\n${list.map((c) => `✓${c.charKey}${c.count > 1 ? ` (${c.count})` : ""}`).join("\n")}`);
    return true;
  }

  const m = t.match(new RegExp(`^\\.(ضف|حذف|عرض)\\s+${NAME}(?:\\s+(\\S+))?(?:\\s+([\\s\\S]+))?$`));
  if (!m) return true;
  const kind = m[1];
  const charKey = String(m[2] || "").toLowerCase();
  const rest = (m[3] || "").trim();

  if (kind === "ضف") {
    if (!cloud.enabled()) return (await reply("☁️ Cloudinary مو مفعّل (متغيرات CLOUDINARY_* ناقصة)."), true);
    if (!/^[a-z0-9_-]{1,40}$/.test(charKey)) return (await reply(`⚠️ اسم الصورة لازم يكون إنجليزي (أحرف وأرقام و - _ بس).\n${USAGE}`), true);
    const content = d.unwrap(msg.message) || {};
    let imageMsg = content.imageMessage;
    if (!imageMsg) {
      const q = d.unwrap(content.extendedTextMessage?.contextInfo?.quotedMessage);
      imageMsg = q && q.imageMessage;
    }
    if (!imageMsg) return (await reply(`⚠️ ما لقيت صورة. أرسل الصورة مع الأمر أو رد عليها.\n${USAGE}`), true);
    const spec = parseSpec(rest);
    if (spec === undefined) return (await reply(USAGE), true);
    const existing = blur.ofChar(charKey);
    if (existing.length && spec && JSON.stringify(existing[0].answers) !== JSON.stringify(spec.answers)) {
      return (await reply(`⚠️ ${charKey} موجودة بإجابات ثانية (${JSON.stringify(existing[0].answers)}). للإضافة لها اكتب الأمر بدون إجابات، أو احذفها أول (.حذف تغ ${charKey}).`), true);
    }
    try {
      const stream = await d.download(imageMsg, "image");
      const chunks = [];
      for await (const c of stream) chunks.push(c);
      let buffer = Buffer.concat(chunks);
      if (!buffer.length) throw new Error("ما قدرت أنزّل الصورة");
      try {
        buffer = await require("sharp")(buffer).rotate().resize(1600, 1600, { fit: "inside", withoutEnlargement: true }).jpeg({ quality: 90 }).toBuffer();
      } catch (e) {
        /* sharp غير متاح: نرفع الأصلية */
      }
      const { doc, n } = await blur.addImage(charKey, buffer, spec);
      await reply(`✅ انضافت صورة تغبيش رقم ${n} لـ*${charKey}*\nالإجابة: ${ansText(doc)}\nعدد صور هذي الشخصية: ${n}`);
    } catch (e) {
      if (e && e.message === "NEED_ANSWERS") await reply(`⚠️ ${charKey} شخصية جديدة، لازم تكتب إجاباتها.\n${USAGE}`);
      else {
        console.error("⚠️ فشل إضافة صورة تغبيش:", e && e.message);
        await reply(`⚠️ فشلت الإضافة: ${(e && e.message) || "خطأ غير معروف"}`);
      }
    }
    return true;
  }

  if (kind === "حذف") {
    if (!charKey) return (await reply("استخدم: .حذف تغ <اسم> (كل صور الشخصية) أو .حذف تغ <اسم> <رقم>"), true);
    const n = /^\d+$/.test(rest) ? parseInt(rest, 10) : undefined;
    const have = blur.ofChar(charKey).length;
    if (!have) return (await reply(`ما فيه صور تغبيش باسم ${charKey} (شوف .قائمة_تغ).`), true);
    if (n && n > have) return (await reply(`${charKey} فيها ${have} صورة بس.`), true);
    const removed = await blur.removeImages(charKey, n);
    await reply(`🗑️ انحذفت ${removed} صورة تغبيش من ${charKey}${n ? ` (رقم ${n})` : ""}.`);
    return true;
  }

  // عرض
  if (!charKey) return (await reply("استخدم: .عرض تغ <اسم> [رقم]"), true);
  const list = blur.ofChar(charKey);
  if (!list.length) return (await reply(`ما فيه صور تغبيش باسم ${charKey} (شوف .قائمة_تغ).`), true);
  const n = /^\d+$/.test(rest) ? parseInt(rest, 10) : 0;
  if (n && (n < 1 || n > list.length)) return (await reply(`${charKey} فيها ${list.length} صورة بس.`), true);
  const picks = n ? [[list[n - 1], n]] : list.slice(0, 15).map((x, i) => [x, i + 1]);
  for (const [doc, idx] of picks) {
    try {
      const buf = await cloud.fetchImage(doc.publicId);
      await sock.sendMessage(chatId, { image: buf, caption: `${charKey} ${idx}/${list.length}\nالإجابة: ${ansText(doc)}` }, { quoted: msg });
    } catch (e) {
      await reply(`⚠️ تعذّر عرض ${charKey} ${idx}: ${(e && e.message) || "خطأ"}`);
    }
  }
  return true;
}

module.exports = { handle, parseSpec };
