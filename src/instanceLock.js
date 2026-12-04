// قفل تزامن بسيط عبر MongoDB: يمنع أكثر من نسخة وحدة من البوت تتصل
// بواتساب بنفس الوقت بنفس الجلسة المحفوظة. لو صار تعارض (نسخة قديمة لسا
// حية أثناء إعادة نشر، أو خدمة قديمة منسية شغّالة بالخلفية)، واتساب يقفل
// الاتصال بخطأ غامض وصعب التشخيص ("device_removed" conflict). هذا القفل
// يمنع الوصول لهذي الحالة أصلاً بدل ما نكتشفها بعد ما تصير مشكلة فعلية

const { getDb } = require("./db");

const INSTANCE_ID = `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
const HEARTBEAT_MS = 20 * 1000; // كل 20 ثانية نجدد القفل (نثبت إننا لسا حيين)
const STALE_AFTER_MS = 60 * 1000; // لو مر أكثر من دقيقة بدون تجديد، نعتبر صاحب القفل ميت

let heartbeatTimer = null;

// يحاول ياخذ القفل. يرجع true لو نجح (مافيه نسخة ثانية حية)، أو false لو
// فيه نسخة ثانية شغّالة فعليًا هذي اللحظة
//
// ✅ إصلاح سباق تزامن (race condition): النسخة القديمة كانت تسوي findOne
// ثم updateOne كخطوتين منفصلتين — فيه فاصل زمني بينهم (ولو أجزاء من
// الثانية). لو نسختان استدعتا tryAcquire() بنفس اللحظة تقريباً (يصير
// فعلياً وقت أي إعادة نشر على Render، أو لو اتعمل Deploy وبعدها Deploy
// ثاني قبل ما ينتهي الأول)، الاثنتين ممكن تشوفان "ما فيه قفل" وتاخذانه
// سوا، فيتصلان بواتساب بنفس الوقت بنفس الجلسة ويحصل تلف/فقد للجلسة
// بقاعدة البيانات (كل وحدة عندها كاش منفصل بالذاكرة، وأول واحدة تحفظ
// تمسح مفاتيح الثانية).
//
// الحل: عملية ذرية وحدة بس (findOneAndUpdate) بدل خطوتين. لو فيه وثيقة
// حية فعلاً بنفس اللحظة (نسخة ثانية غير ميتة)، الـ upsert يفشل بخطأ
// تكرار مفتاح (E11000) لأن MongoDB يمنع وثيقتين بنفس الـ_id — وهذا بالضبط
// اللي نستخدمه كدليل إن فيه نسخة حية، بدل الاعتماد على قراءة سابقة ممكن
// تصير قديمة (stale) لحظة التنفيذ الفعلي
async function tryAcquire() {
  const db = getDb();
  if (!db) {
    console.log("⚠️ ما فيه قاعدة بيانات متصلة — تخطينا فحص قفل النسخة الوحيدة.");
    return true;
  }
  const col = db.collection("botLock");
  const now = Date.now();
  const staleThreshold = now - STALE_AFTER_MS;

  try {
    await col.findOneAndUpdate(
      {
        _id: "singleton",
        // نسمح بالاستحواذ لو: الوثيقة مو موجودة أصلاً (upsert)، أو
        // صاحبها إحنا نفسنا (تجديد)، أو صاحبها ميت (heartbeat قديم)
        $or: [{ instanceId: INSTANCE_ID }, { heartbeatAt: { $lt: staleThreshold } }],
      },
      { $set: { instanceId: INSTANCE_ID, heartbeatAt: now } },
      { upsert: true }
    );
  } catch (e) {
    if (e.code === 11000) {
      return false; // فيه نسخة ثانية حية فعلاً ماسكة القفل هذي اللحظة
    }
    throw e;
  }

  if (!heartbeatTimer) {
    heartbeatTimer = setInterval(async () => {
      try {
        // نجدد بس لو القفل لسا لنا (فلتر instanceId) — نتفادى نسرق أو
        // نجدد قفل نسخة ثانية بالغلط لو صار تعارض غريب
        const res = await col.updateOne({ _id: "singleton", instanceId: INSTANCE_ID }, { $set: { heartbeatAt: Date.now() } });
        if (res.matchedCount === 0) {
          // القفل انحذف من القاعدة (مثلاً حذفته يدوياً) أو أخذته نسخة ثانية.
          // نحاول نرجّعه؛ لو فيه نسخة ثانية حية ماسكته، نوقف هذي النسخة فوراً —
          // استمرار نسختين شغالتين بنفس الوقت يعني ردود مكررة وتعارض مع واتساب
          const regained = await tryAcquire().catch(() => false);
          if (!regained) {
            console.error("🛑 فقدنا قفل التشغيل لصالح نسخة ثانية — نوقف هذي النسخة.");
            process.exit(1);
          }
          console.log("🔒 القفل كان مفقود، أخذناه من جديد.");
        }
      } catch (e) {
        console.error("⚠️ خطأ تجديد قفل النسخة:", e.message);
      }
    }, HEARTBEAT_MS);
  }

  return true;
}

// بعد ما ننتظر TAKEOVER_SEC ثانية والقفل لسا ماسكه غيرنا: ناخذه بالقوة. النسخة القديمة (لو كانت فعلاً حية) تكتشف
// بنبضتها الجاية (≤20 ثانية) إن القفل راح، وتوقف نفسها (process.exit) — فما يصير تعارض مع واتساب.
// يحل حالة النسخة القديمة اللي ما انطفت بعد إعادة النشر. LOCK_TAKEOVER_SEC=0 يعطّله (يبقى ينتظر للأبد)
const TAKEOVER_SEC = process.env.LOCK_TAKEOVER_SEC === undefined ? 60 : Number(process.env.LOCK_TAKEOVER_SEC) || 0;
async function forceAcquire() {
  const db = getDb();
  if (!db) return true;
  await db.collection("botLock").updateOne({ _id: "singleton" }, { $set: { instanceId: INSTANCE_ID, heartbeatAt: Date.now() } }, { upsert: true });
  return tryAcquire();
}

// يحاول ياخذ القفل بشكل متكرر لين ينجح — يُستخدم عند بدء التشغيل عشان
// نضمن ما نتصل بواتساب إلا لما نتأكد ما فيه نسخة ثانية حية (لو فيه، ننتظر
// لين تنتهي — عادة تصير وقت إعادة نشر، تنتهي القديمة تلقائيًا خلال ثواني)
async function acquireWithRetry() {
  let warned = false;
  const startedAt = Date.now();
  while (true) {
    let got;
    try {
      got = await tryAcquire();
    } catch (e) {
      // ✅ خطأ عابر بالاتصال بقاعدة البيانات (مو تعارض نسخ): قبل كذا كان يطلع خطأ
      // من main() وما يتصل البوت بواتساب أبداً بصمت. الحين نعيد المحاولة
      console.error("⚠️ تعذّر فحص قفل النسخة (مشكلة اتصال بقاعدة البيانات؟) — نعيد المحاولة بعد 15 ثانية:", e && e.message);
      await new Promise((r) => setTimeout(r, 15000));
      continue;
    }
    if (got) {
      console.log(`🔒 قفلنا التشغيل لهذي النسخة (instanceId=${INSTANCE_ID}).`);
      return;
    }
    if (TAKEOVER_SEC > 0 && Date.now() - startedAt >= TAKEOVER_SEC * 1000) {
      console.error(`⚠️ القفل ممسوك أكثر من ${TAKEOVER_SEC} ثانية — ناخذه بالقوة، والنسخة القديمة (لو حية) توقف نفسها خلال ثواني.`);
      try {
        if (await forceAcquire()) {
          console.log(`🔒 أخذنا قفل التشغيل بالقوة (instanceId=${INSTANCE_ID}).`);
          return;
        }
      } catch (e) {
        console.error("⚠️ فشل أخذ القفل بالقوة:", e && e.message);
      }
    }
    if (!warned) {
      console.error(
        "🚫 نسخة ثانية من البوت شغّالة حاليًا! ننتظر لين تنتهي (كل 15 ثانية نعيد الفحص) عشان نتفادى تعارض " +
          "\"device_removed\" مع واتساب. هذا طبيعي بعد إعادة النشر (النسخة القديمة تنطفي خلال ثواني). " +
          `لو استمر ${TAKEOVER_SEC || "∞"} ثانية ناخذ القفل بالقوة وتوقف القديمة نفسها.`
      );
      warned = true;
    }
    await new Promise((r) => setTimeout(r, 15000));
  }
}

// يحرر القفل — يُستدعى وقت إغلاق البرنامج (SIGTERM/SIGINT) عشان النسخة
// الجديدة (لو فيه إعادة نشر) تقدر تاخذ القفل فورًا بدون ما تنتظر الدقيقة
async function release() {
  if (heartbeatTimer) {
    clearInterval(heartbeatTimer);
    heartbeatTimer = null;
  }
  const db = getDb();
  if (!db) return;
  try {
    await db.collection("botLock").deleteOne({ _id: "singleton", instanceId: INSTANCE_ID });
  } catch (e) {
    console.error("⚠️ خطأ تحرير قفل النسخة:", e.message);
  }
}

module.exports = { acquireWithRetry, release, INSTANCE_ID };
