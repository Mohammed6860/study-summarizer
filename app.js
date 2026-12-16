function buildStrictDataOnlyPrompt(mode, userInputText, hasImage) {
  return [
    "أنت مدير قالب المذاكرة والاختبار الذاتي داخل تطبيق مُذاكر.",
    "قاعدة صارمة جداً: اعتمد حصراً على البيانات التي أعطاك إياها المستخدم (النص المدخل أو الكلمات المذكورة أو المحتوى المرئي المباشر في الصورة المرفقة).",
    "يُمنع منعاً باتاً اختراع معلومات أو إضافة حقائق أو أمثلة خارجية غير موجودة في النص أو الصورة المعطاة.",
    hasImage
      ? "إذا كانت هناك صورة مرفقة: فكّ الكلمات والعناوين والمصطلحات والعلاقات الظاهرة في الصورة بدقة واجعلها جزءاً من التنظيم، دون تخمين أي تفصيل غير ظاهر."
      : "إذا كانت هناك كلمات أو عبارات مختصرة: نسّقها ورتّبها في الخانات المناسبة دون توسع خارج معناها المباشر.",
    "أرجع JSON فقط بهذا الشكل الصارم دون أي نص قبله أو بعده:",
    "{",
    '  "lessonTitle": "",',
    '  "status": "in_progress",',
    '  "definitions": ["مصطلح أو كلمة من المصدر: شرحه كما ورد في المصدر فقط"],',
    '  "points": ["نقطة أو فكرة مذكورة في المصدر فقط"],',
    '  "relations": ["علاقة أو مقارنة أو سبب ونتيجة ظاهرة في المصدر فقط"],',
    '  "quiz": [{"q": "سؤال مباشر من المصدر فقط", "a": "إجابة مستخرجة من المصدر فقط"}]',
    "}",
    `القسم المطلوب التركيز عليه: ${mode}`,
    "البيانات المقدمة من المستخدم:",
    userInputText || "(اعتمد على محتوى الصورة المرفقة فقط)"
  ].join("\n");
}

function applyStrictControllerOutput(lesson, mode, parsed) {
  if (!parsed || typeof parsed !== "object") return false;

  if (parsed.lessonTitle && typeof parsed.lessonTitle === "string" && parsed.lessonTitle.trim()) {
    lesson.title = cleanArabicText(parsed.lessonTitle).slice(0, 90);
  }
  if (["remaining", "in_progress", "done"].includes(parsed.status)) {
    lesson.status = parsed.status;
  }

  const normalizeArr = (arr, limit) =>
    Array.isArray(arr)
      ? [...new Set(arr.map((x) => cleanArabicText(String(x || ""))).filter(Boolean))].slice(0, limit)
      : null;

  const defs = normalizeArr(parsed.definitions, 8);
  const pts = normalizeArr(parsed.points, 10);
  const rels = normalizeArr(parsed.relations, 8);

  if (defs && defs.length) {
    lesson.study.definitions = mode === "definitions"
      ? defs
      : [...new Set([...defs, ...(lesson.study.definitions || [])])].slice(0, 8);
  }
  if (pts && pts.length) {
    lesson.study.points = mode === "points"
      ? pts
      : [...new Set([...pts, ...(lesson.study.points || [])])].slice(0, 10);
  }
  if (rels && rels.length) {
    lesson.study.relations = mode === "relations"
      ? rels
      : [...new Set([...rels, ...(lesson.study.relations || [])])].slice(0, 8);
  }
  if (Array.isArray(parsed.quiz) && parsed.quiz.length) {
    const cleanQuiz = parsed.quiz
      .map((item) => ({
        q: cleanArabicText(item?.q || ""),
        a: cleanArabicText(item?.a || "")
      }))
      .filter((item) => item.q && item.a);
    if (cleanQuiz.length) {
      lesson.study.quiz = mode === "quiz"
        ? [...(lesson.study.quiz || []), ...cleanQuiz].slice(0, 10)
        : [...cleanQuiz, ...(lesson.study.quiz || [])].slice(0, 10);
    }
  }
  return true;
}

async function runStudyAssist(mode) {
  const lesson = getActiveLesson();
  if (!lesson) return;

  const userInputText = cleanArabicText(($("rawSourceTextarea")?.value || "").trim() || lesson.rawText || "");
  const cropImg = getCanvasBase64("cropPreviewCanvas");
  const pageImg = getCanvasBase64("sourceCanvas");
  const activeImg = cropImg || pageImg;

  if (!userInputText && !activeImg) {
    showToast("أدخل كلمات/نصاً أو ارفع صورة أولاً ليعمل الـ AI على بياناتك فقط");
    return;
  }

  await saveActiveLesson(true, `إدارة القالب بالـ AI (${mode})`);

  try {
    const promptText = buildStrictDataOnlyPrompt(mode, userInputText, Boolean(activeImg));
    const aiReply = await callAIModel(promptText, activeImg);
    const parsed = parseAIProtocolJson(aiReply);

    if (parsed && applyStrictControllerOutput(lesson, mode, parsed)) {
      await saveActiveLesson(false);
      renderLessonsDropdown();
      renderCurrentLesson();
      showToast("تم تنظيم القالب بالـ AI بناءً على بياناتك فقط");
      return;
    }

    if (aiReply && aiReply.trim()) {
      const lines = aiReply
        .split("\n")
        .map((l) => cleanArabicText(l.replace(/^[-*•\d.)]+\s*/, "")))
        .filter(Boolean);
      if (mode === "quiz") {
        for (let i = 0; i < Math.min(6, lines.length); i += 2) {
          if (lines[i] && lines[i + 1]) {
            lesson.study.quiz.push({ q: lines[i], a: lines[i + 1] });
          }
        }
      } else if (mode === "definitions") {
        lesson.study.definitions = lines.slice(0, 6);
      } else if (mode === "relations") {
        lesson.study.relations = lines.slice(0, 6);
      } else {
        lesson.study.points = lines.slice(0, 8);
      }
      await saveActiveLesson(false);
      renderCurrentLesson();
      showToast("تم تحديث القالب من بياناتك المدخلة");
      return;
    }
  } catch {
    showToast("تعذر الاتصال بالنموذج؛ تم التنظيم المحلي من بياناتك فقط");
  }

  const lines = userInputText
    .split(/[.!؟\n]+/)
    .map((s) => cleanArabicText(s))
    .filter((s) => s.length > 2);

  if (lines.length) {
    if (mode === "all" || mode === "points") lesson.study.points = lines.slice(0, 6);
    if (mode === "all" || mode === "definitions") {
      lesson.study.definitions = lines.slice(0, 4).map((line) => `من المصدر: ${line}`);
    }
    if (mode === "all" || mode === "relations") {
      lesson.study.relations = lines.slice(0, 4).map((line) => `معلومة مرتبطة: ${line}`);
    }
    if (mode === "all" || mode === "quiz") {
      lesson.study.quiz = lines.slice(0, 3).map((line) => ({
        q: `ما المذكور حول: ${line.slice(0, 70)}؟`,
        a: line
      }));
    }
  }

  await saveActiveLesson(false);
  renderCurrentLesson();
  showToast("تم تحديث القالب بالبيانات المدخلة");
}
