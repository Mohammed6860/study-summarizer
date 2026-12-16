const DB_NAME = "MudhakerDB";
const DB_VERSION = 1;

const state = {
  db: null,
  subjects: [],
  lessons: [],
  activeSubjectId: null,
  activeLessonId: null,
  onlyRemaining: false,
  undoStack: [],
  pdfDoc: null,
  pdfPageNum: 1,
  pdfTotalPages: 0,
  pdfScale: 1.5,
  sourceImage: null,
  isDrawingCrop: false,
  cropStart: null,
  cropRect: null,
  croppedPreviewDataUrl: null,
  pomodoroSeconds: 25 * 60,
  pomodoroRunning: false,
  pomodoroMode: "focus",
  pomodoroInterval: null,
  settings: {
    provider: "ollama",
    ollamaUrl: "http://localhost:11434",
    model: "qwen3:8b",
    apiKey: ""
  }
};

const $ = (id) => document.getElementById(id);

function showToast(message) {
  const container = $("toastContainer");
  if (!container) return;
  const el = document.createElement("div");
  el.className = "toast";
  el.textContent = message;
  container.appendChild(el);
  setTimeout(() => el.remove(), 3400);
}

function uid(prefix = "id") {
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
}

function cleanArabicText(raw = "") {
  const normalized = String(raw)
    .normalize("NFKC")
    .replace(/[\u064B-\u065F\u0670\uFE70-\uFEFF]/g, "")
    .replace(/[^\u0600-\u06FF0-9A-Za-z\s.,،؛؟!()\-–—:/=+%×÷←→\n]/g, " ")
    .replace(/[ \t]+/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim();

  const words = normalized.split(/\s+/).filter(Boolean);
  const shortWords = words.filter((w) => w.length <= 2).length;
  if (words.length >= 8 && shortWords / words.length > 0.58) {
    return words.reverse().join(" ");
  }
  return normalized;
}

function getCanvasBase64(canvasId = "sourceCanvas") {
  const canvas = $(canvasId);
  if (!canvas || canvas.width < 20 || canvas.height < 20) return null;
  try {
    const dataUrl = canvas.toDataURL("image/jpeg", 0.85);
    const base64 = dataUrl.split(",")[1] || null;
    return base64 ? { mimeType: "image/jpeg", data: base64 } : null;
  } catch {
    return null;
  }
}

async function callAIModel(promptText, imageObj = null) {
  if (state.settings.provider === "gemini" && state.settings.apiKey) {
    const modelName = state.settings.model || "gemini-2.5-flash";
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(modelName)}:generateContent?key=${encodeURIComponent(state.settings.apiKey)}`;
    const parts = [{ text: promptText }];
    if (imageObj) {
      parts.push({
        inlineData: {
          mimeType: imageObj.mimeType,
          data: imageObj.data
        }
      });
    }
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ contents: [{ parts }] })
    });
    const data = await res.json();
    return data?.candidates?.[0]?.content?.parts?.[0]?.text || "";
  }

  const baseUrl = (state.settings.ollamaUrl || "http://localhost:11434").replace(/\/+$/, "");
  const modelName = state.settings.model || "qwen3:8b";
  const payload = {
    model: modelName,
    prompt: promptText,
    stream: false
  };
  if (imageObj) {
    payload.images = [imageObj.data];
  }
  const res = await fetch(`${baseUrl}/api/generate`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload)
  });
  const data = await res.json();
  return data?.response || "";
}

function parseAIProtocolJson(rawReply = "") {
  const cleaned = String(rawReply).replace(/```json|```/gi, "").trim();
  const start = cleaned.indexOf("{");
  const end = cleaned.lastIndexOf("}");
  if (start === -1 || end === -1 || end <= start) return null;
  try {
    return JSON.parse(cleaned.slice(start, end + 1));
  } catch {
    return null;
  }
}

function openDatabase() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = (e) => {
      const db = e.target.result;
      if (!db.objectStoreNames.contains("subjects")) {
        db.createObjectStore("subjects", { keyPath: "id" });
      }
      if (!db.objectStoreNames.contains("lessons")) {
        const store = db.createObjectStore("lessons", { keyPath: "id" });
        store.createIndex("subjectId", "subjectId", { unique: false });
      }
      if (!db.objectStoreNames.contains("meta")) {
        db.createObjectStore("meta", { keyPath: "key" });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function idbPut(storeName, value) {
  return new Promise((resolve, reject) => {
    const tx = state.db.transaction(storeName, "readwrite");
    tx.objectStore(storeName).put(value);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

function idbDelete(storeName, key) {
  return new Promise((resolve, reject) => {
    const tx = state.db.transaction(storeName, "readwrite");
    tx.objectStore(storeName).delete(key);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

function idbGetAll(storeName) {
  return new Promise((resolve, reject) => {
    const tx = state.db.transaction(storeName, "readonly");
    const req = tx.objectStore(storeName).getAll();
    req.onsuccess = () => resolve(req.result || []);
    req.onerror = () => reject(req.error);
  });
}

function createEmptyLesson(subjectId, title = "درس جديد") {
  return {
    id: uid("lesson"),
    subjectId,
    title,
    status: "remaining",
    rawText: "",
    parts: [],
    crops: [],
    study: {
      definitions: ["مصطلح أساسي: شرح مختصر وواضح."],
      points: ["فكرة رئيسية أولى للدرس."],
      relations: ["السبب ← النتيجة: مثال عملي أو قانون مرتبط بالدرس."],
      quiz: [{ q: "ما الفكرة الأهم في هذا الجزء؟", a: "اكتب إجابتك المختصرة هنا." }]
    },
    updatedAt: Date.now()
  };
}

async function seedDefaultDataIfEmpty() {
  const subjects = await idbGetAll("subjects");
  if (subjects.length > 0) return;

  const sub1 = { id: uid("sub"), name: "الأحياء", createdAt: Date.now() };
  const sub2 = { id: uid("sub"), name: "الفيزياء", createdAt: Date.now() + 1 };
  await idbPut("subjects", sub1);
  await idbPut("subjects", sub2);

  const lesson1 = createEmptyLesson(sub1.id, "الفصل الأول: الخلية ووظائفها");
  const lesson2 = createEmptyLesson(sub2.id, "الفصل الأول: الحركة والقوة");
  await idbPut("lessons", lesson1);
  await idbPut("lessons", lesson2);
}

async function loadMetaSettings() {
  const metaItems = await idbGetAll("meta");
  const savedSettings = metaItems.find((m) => m.key === "settings");
  if (savedSettings && savedSettings.value) {
    state.settings = { ...state.settings, ...savedSettings.value };
  }
  if ($("aiProviderSelect")) $("aiProviderSelect").value = state.settings.provider || "ollama";
  if ($("ollamaUrlInput")) $("ollamaUrlInput").value = state.settings.ollamaUrl || "http://localhost:11434";
  if ($("aiModelInput")) $("aiModelInput").value = state.settings.model || "qwen3:8b";
  if ($("geminiApiKeyInput")) $("geminiApiKeyInput").value = state.settings.apiKey || "";
}

function getActiveLesson() {
  return state.lessons.find((l) => l.id === state.activeLessonId) || null;
}

function pushUndoSnapshot(actionLabel = "تعديل") {
  const lesson = getActiveLesson();
  if (!lesson) return;
  state.undoStack.push({
    actionLabel,
    lessonSnapshot: JSON.parse(JSON.stringify(lesson))
  });
  if (state.undoStack.length > 25) state.undoStack.shift();
  if ($("undoBtn")) $("undoBtn").disabled = false;
}

async function performUndo() {
  const last = state.undoStack.pop();
  if ($("undoBtn")) $("undoBtn").disabled = state.undoStack.length === 0;
  if (!last) return;

  const restored = last.lessonSnapshot;
  const idx = state.lessons.findIndex((l) => l.id === restored.id);
  if (idx !== -1) state.lessons[idx] = restored;
  await idbPut("lessons", restored);
  renderLessonsDropdown();
  renderCurrentLesson();
  showToast(`تم التراجع عن: ${last.actionLabel}`);
}

async function saveActiveLesson(recordUndo = false, undoLabel = "تعديل") {
  const lesson = getActiveLesson();
  if (!lesson) return;
  if (recordUndo) pushUndoSnapshot(undoLabel);
  lesson.updatedAt = Date.now();
  await idbPut("lessons", lesson);
}

function renderSubjects() {
  const list = $("subjectsList");
  if (!list) return;
  list.innerHTML = "";
  state.subjects.forEach((sub) => {
    const li = document.createElement("li");
    li.className = `subject-item ${sub.id === state.activeSubjectId ? "active" : ""}`;
    li.innerHTML = `
      <span>${escapeHtml(sub.name)}</span>
      <button type="button" class="btn ghost-btn xs-btn del-sub-btn" title="حذف المادة">🗑</button>
    `;
    li.addEventListener("click", async (e) => {
      if (e.target.closest(".del-sub-btn")) {
        e.stopPropagation();
        await deleteSubject(sub.id);
        return;
      }
      state.activeSubjectId = sub.id;
      const subLessons = getFilteredSubjectLessons(sub.id);
      state.activeLessonId = subLessons[0]?.id || null;
      renderSubjects();
      renderLessonsDropdown();
      renderCurrentLesson();
    });
    list.appendChild(li);
  });

  const activeSub = state.subjects.find((s) => s.id === state.activeSubjectId);
  if ($("currentSubjectBadge")) {
    $("currentSubjectBadge").textContent = activeSub ? activeSub.name : "بدون مادة";
  }
}

function getFilteredSubjectLessons(subjectId) {
  return state.lessons.filter((l) => {
    if (l.subjectId !== subjectId) return false;
    if (state.onlyRemaining && l.status === "done") return false;
    return true;
  });
}

function renderLessonsDropdown() {
  const select = $("lessonSelect");
  if (!select) return;
  const subLessons = getFilteredSubjectLessons(state.activeSubjectId);
  select.innerHTML = "";

  if (subLessons.length === 0) {
    const opt = document.createElement("option");
    opt.value = "";
    opt.textContent = state.onlyRemaining ? "لا توجد دروس متبقية" : "لا توجد دروس في هذه المادة";
    select.appendChild(opt);
    state.activeLessonId = null;
    return;
  }

  if (!subLessons.some((l) => l.id === state.activeLessonId)) {
    state.activeLessonId = subLessons[0].id;
  }

  subLessons.forEach((lesson) => {
    const opt = document.createElement("option");
    opt.value = lesson.id;
    const statusIcon = lesson.status === "done" ? "✓ " : lesson.status === "in_progress" ? "◐ " : "• ";
    opt.textContent = `${statusIcon}${lesson.title}`;
    opt.selected = lesson.id === state.activeLessonId;
    select.appendChild(opt);
  });
}

function renderCurrentLesson() {
  const lesson = getActiveLesson();
  if (!lesson) {
    if ($("rawSourceTextarea")) $("rawSourceTextarea").value = "";
    if ($("lessonStatusSelect")) $("lessonStatusSelect").value = "remaining";
    if ($("definitionsList")) $("definitionsList").innerHTML = "";
    if ($("pointsList")) $("pointsList").innerHTML = "";
    if ($("relationsList")) $("relationsList").innerHTML = "";
    if ($("quizList")) $("quizList").innerHTML = "";
    if ($("partsContainer")) $("partsContainer").innerHTML = "";
    if ($("attachedCropsList")) $("attachedCropsList").innerHTML = "";
    return;
  }

  if ($("rawSourceTextarea")) $("rawSourceTextarea").value = lesson.rawText || "";
  if ($("lessonStatusSelect")) $("lessonStatusSelect").value = lesson.status || "remaining";
  renderParts(lesson.parts || []);
  renderCrops(lesson.crops || []);
  renderStudyLists(lesson.study);
}

function renderParts(parts) {
  const container = $("partsContainer");
  if (!container) return;
  container.innerHTML = "";
  parts.forEach((part, idx) => {
    const box = document.createElement("div");
    box.className = "part-box";
    box.innerHTML = `
      <strong>الجزء ${idx + 1}:</strong>
      <p class="muted-text">${escapeHtml(part.slice(0, 180))}${part.length > 180 ? "..." : ""}</p>
      <button type="button" class="btn secondary-btn xs-btn use-part-btn">استخدام هذا الجزء للتنسيق</button>
    `;
    box.querySelector(".use-part-btn").addEventListener("click", () => {
      if ($("rawSourceTextarea")) $("rawSourceTextarea").value = part;
      showToast(`تم تحميل الجزء ${idx + 1} في محرر الملاحظات/المقتطفات`);
    });
    container.appendChild(box);
  });
}

function renderCrops(crops) {
  const gallery = $("attachedCropsList");
  if (!gallery) return;
  gallery.innerHTML = "";
  crops.forEach((crop, idx) => {
    const card = document.createElement("div");
    card.className = "crop-card";
    card.innerHTML = `
      <img src="${crop.dataUrl}" alt="${escapeHtml(crop.caption || "رسمة مقصوصة")}" />
      <div>${escapeHtml(crop.caption || `رسمة ${idx + 1}`)}</div>
      <button type="button" class="btn danger-btn xs-btn full-btn mt-1 del-crop-btn">حذف</button>
    `;
    card.querySelector(".del-crop-btn").addEventListener("click", async () => {
      const lesson = getActiveLesson();
      if (!lesson) return;
      await saveActiveLesson(true, "حذف رسمة مقصوصة");
      lesson.crops.splice(idx, 1);
      await saveActiveLesson(false);
      renderCrops(lesson.crops);
    });
    gallery.appendChild(card);
  });
}

function renderStudyLists(study) {
  renderSimpleList("definitionsList", study.definitions || [], "definitions", "اكتب تعريفاً أو مفهوماً...");
  renderSimpleList("pointsList", study.points || [], "points", "اكتب نقطة رئيسية...");
  renderSimpleList("relationsList", study.relations || [], "relations", "اكتب قانوناً أو مقارنة أو (السبب ← النتيجة)...");
  renderQuizList("quizList", study.quiz || []);
}

function renderSimpleList(containerId, items, fieldKey, placeholder) {
  const container = $(containerId);
  if (!container) return;
  container.innerHTML = "";
  items.forEach((text, index) => {
    const row = document.createElement("div");
    row.className = "study-item-row";
    row.innerHTML = `
      <textarea rows="2" placeholder="${placeholder}">${escapeHtml(text)}</textarea>
      <button type="button" class="btn ghost-btn xs-btn del-item-btn" title="حذف">✕</button>
    `;
    const ta = row.querySelector("textarea");
    ta.addEventListener("change", async () => {
      const lesson = getActiveLesson();
      if (!lesson) return;
      await saveActiveLesson(true, "تعديل عنصر مذاكرة");
      lesson.study[fieldKey][index] = ta.value;
      await saveActiveLesson(false);
    });
    row.querySelector(".del-item-btn").addEventListener("click", async () => {
      const lesson = getActiveLesson();
      if (!lesson) return;
      await saveActiveLesson(true, "حذف عنصر مذاكرة");
      lesson.study[fieldKey].splice(index, 1);
      await saveActiveLesson(false);
      renderSimpleList(containerId, lesson.study[fieldKey], fieldKey, placeholder);
    });
    container.appendChild(row);
  });
}

function renderQuizList(containerId, quizItems) {
  const container = $(containerId);
  if (!container) return;
  container.innerHTML = "";
  quizItems.forEach((item, index) => {
    const row = document.createElement("div");
    row.className = "study-item-row";
    row.innerHTML = `
      <input type="text" value="${escapeHtml(item.q || "")}" placeholder="السؤال..." />
      <input type="text" value="${escapeHtml(item.a || "")}" placeholder="الإجابة..." />
      <button type="button" class="btn ghost-btn xs-btn del-item-btn" title="حذف">✕</button>
    `;
    const [qInput, aInput] = row.querySelectorAll("input");
    const syncQuiz = async () => {
      const lesson = getActiveLesson();
      if (!lesson) return;
      await saveActiveLesson(true, "تعديل سؤال اختبار ذاتي");
      lesson.study.quiz[index] = { q: qInput.value, a: aInput.value };
      await saveActiveLesson(false);
    };
    qInput.addEventListener("change", syncQuiz);
    aInput.addEventListener("change", syncQuiz);
    row.querySelector(".del-item-btn").addEventListener("click", async () => {
      const lesson = getActiveLesson();
      if (!lesson) return;
      await saveActiveLesson(true, "حذف سؤال");
      lesson.study.quiz.splice(index, 1);
      await saveActiveLesson(false);
      renderQuizList(containerId, lesson.study.quiz);
    });
    container.appendChild(row);
  });
}

async function addSubject() {
  const name = prompt("اسم المادة الدراسية الجديدة (مثال: الكيمياء):");
  if (!name || !name.trim()) return;
  const sub = { id: uid("sub"), name: name.trim(), createdAt: Date.now() };
  state.subjects.push(sub);
  await idbPut("subjects", sub);

  const firstLesson = createEmptyLesson(sub.id, "الدرس الأول");
  state.lessons.push(firstLesson);
  await idbPut("lessons", firstLesson);

  state.activeSubjectId = sub.id;
  state.activeLessonId = firstLesson.id;
  renderSubjects();
  renderLessonsDropdown();
  renderCurrentLesson();
  showToast(`تمت إضافة مادة "${sub.name}"`);
}

async function deleteSubject(subjectId) {
  if (state.subjects.length <= 1) {
    showToast("يجب الإبقاء على مادة دراسية واحدة على الأقل");
    return;
  }
  if (!confirm("هل تريد حذف هذه المادة وكل دروسها؟")) return;
  state.subjects = state.subjects.filter((s) => s.id !== subjectId);
  await idbDelete("subjects", subjectId);

  const remainingLessons = state.lessons.filter((l) => l.subjectId !== subjectId);
  const removedLessons = state.lessons.filter((l) => l.subjectId === subjectId);
  for (const rl of removedLessons) {
    await idbDelete("lessons", rl.id);
  }
  state.lessons = remainingLessons;
  state.activeSubjectId = state.subjects[0].id;
  state.activeLessonId = getFilteredSubjectLessons(state.activeSubjectId)[0]?.id || null;
  renderSubjects();
  renderLessonsDropdown();
  renderCurrentLesson();
  showToast("تم حذف المادة");
}

async function addLesson() {
  if (!state.activeSubjectId) return;
  const title = prompt("عنوان الدرس أو الفصل الجديد:");
  if (!title || !title.trim()) return;
  const lesson = createEmptyLesson(state.activeSubjectId, title.trim());
  state.lessons.push(lesson);
  await idbPut("lessons", lesson);
  state.activeLessonId = lesson.id;
  renderLessonsDropdown();
  renderCurrentLesson();
  showToast("تمت إضافة الدرس");
}

async function renameLesson() {
  const lesson = getActiveLesson();
  if (!lesson) return;
  const nextTitle = prompt("العنوان الجديد للدرس:", lesson.title);
  if (!nextTitle || !nextTitle.trim()) return;
  await saveActiveLesson(true, "إعادة تسمية الدرس");
  lesson.title = nextTitle.trim();
  await saveActiveLesson(false);
  renderLessonsDropdown();
}

async function deleteLesson() {
  const lesson = getActiveLesson();
  if (!lesson) return;
  if (!confirm(`هل تريد حذف الدرس "${lesson.title}"؟`)) return;
  pushUndoSnapshot("حذف درس");
  state.lessons = state.lessons.filter((l) => l.id !== lesson.id);
  await idbDelete("lessons", lesson.id);
  state.activeLessonId = getFilteredSubjectLessons(state.activeSubjectId)[0]?.id || null;
  renderLessonsDropdown();
  renderCurrentLesson();
  showToast("تم حذف الدرس");
}

function splitSourceIntoParts() {
  const lesson = getActiveLesson();
  if (!lesson) return;
  const text = cleanArabicText(($("rawSourceTextarea")?.value || "").trim());
  if (!text) {
    showToast("اكتب أو الصق المقتطفات التي تريد تقسيمها أولاً");
    return;
  }
  const size = Math.max(300, Number($("chunkSizeInput")?.value) || 1600);
  const parts = [];
  for (let i = 0; i < text.length; i += size) {
    parts.push(text.slice(i, i + size));
  }
  lesson.rawText = text;
  lesson.parts = parts;
  saveActiveLesson(true, "تقسيم المقتطفات");
  renderParts(parts);
  showToast(`تم تقسيم النص إلى ${parts.length} أجزاء`);
}

async function handleSourceFileUpload(e) {
  const file = e.target.files?.[0];
  if (!file) return;
  const lesson = getActiveLesson();
  if (!lesson) return;

  if (file.type === "application/pdf" || file.name.toLowerCase().endsWith(".pdf")) {
    if (!window.pdfjsLib) {
      showToast("مكتبة PDF لم تكتمل بعد، جرب مرة أخرى");
      return;
    }
    const buf = await file.arrayBuffer();
    window.pdfjsLib.GlobalWorkerOptions.workerSrc =
      "https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js";
    state.pdfDoc = await window.pdfjsLib.getDocument({ data: buf }).promise;
    state.pdfTotalPages = state.pdfDoc.numPages;
    state.pdfPageNum = 1;
    state.pdfScale = 1.5;
    if ($("totalPagesNum")) $("totalPagesNum").textContent = state.pdfTotalPages;
    if ($("pdfPaginationBar")) $("pdfPaginationBar").classList.remove("hidden");
    if ($("sourceInfoText")) $("sourceInfoText").textContent = `ملف PDF: ${file.name} (${state.pdfTotalPages} صفحة)`;
    await renderPdfPageLazy(1);
    switchTab("cropTab");
  } else if (file.type.startsWith("image/")) {
    const reader = new FileReader();
    reader.onload = () => {
      const img = new Image();
      img.onload = () => {
        state.sourceImage = img;
        if ($("sourceInfoText")) $("sourceInfoText").textContent = `صورة مصدر: ${file.name}`;
        drawSourceImageToCanvas(img);
        switchTab("cropTab");
      };
      img.src = reader.result;
    };
    reader.readAsDataURL(file);
  } else {
    const text = cleanArabicText(await file.text());
    await saveActiveLesson(true, "تحميل ملف نصي");
    lesson.rawText = text;
    if ($("rawSourceTextarea")) $("rawSourceTextarea").value = text;
    if ($("sourceInfoText")) $("sourceInfoText").textContent = `ملف نصي: ${file.name}`;
    await saveActiveLesson(false);
    showToast("تم تحميل النص بنجاح");
  }
  e.target.value = "";
}

async function renderPdfPageLazy(pageNum) {
  if (!state.pdfDoc) return;
  const page = await state.pdfDoc.getPage(pageNum);
  const viewport = page.getViewport({ scale: state.pdfScale || 1.5 });
  const canvas = $("sourceCanvas");
  if (!canvas) return;
  const ctx = canvas.getContext("2d");
  canvas.width = viewport.width;
  canvas.height = viewport.height;
  await page.render({ canvasContext: ctx, viewport }).promise;

  if ($("currentPageNum")) $("currentPageNum").textContent = pageNum;
}

async function renderRemainingPagesGradually() {
  if (!state.pdfDoc) {
    showToast("ارفع ملف PDF أولاً");
    return;
  }
  showToast(`صفحة ${state.pdfPageNum} من ${state.pdfTotalPages}`);
}

function drawSourceImageToCanvas(img) {
  const canvas = $("sourceCanvas");
  if (!canvas) return;
  const ctx = canvas.getContext("2d");
  const maxW = 1000;
  const scale = img.width > maxW ? maxW / img.width : 1;
  canvas.width = Math.round(img.width * scale);
  canvas.height = Math.round(img.height * scale);
  ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
}

function setupCropInteractions() {
  const canvas = $("sourceCanvas");
  if (!canvas) return;

  const getCoords = (e) => {
    const rect = canvas.getBoundingClientRect();
    const scaleX = canvas.width / (rect.width || 1);
    const scaleY = canvas.height / (rect.height || 1);
    return {
      x: Math.max(0, Math.min(canvas.width, (e.clientX - rect.left) * scaleX)),
      y: Math.max(0, Math.min(canvas.height, (e.clientY - rect.top) * scaleY))
    };
  };

  canvas.addEventListener("pointerdown", (e) => {
    state.isDrawingCrop = true;
    state.cropStart = getCoords(e);
    state.cropRect = null;
  });

  canvas.addEventListener("pointermove", (e) => {
    if (!state.isDrawingCrop || !state.cropStart) return;
    const cur = getCoords(e);
    state.cropRect = {
      x: Math.min(state.cropStart.x, cur.x),
      y: Math.min(state.cropStart.y, cur.y),
      w: Math.abs(cur.x - state.cropStart.x),
      h: Math.abs(cur.y - state.cropStart.y)
    };
    updateCropPreview();
  });

  window.addEventListener("pointerup", () => {
    state.isDrawingCrop = false;
  });

  if ($("cleanBgToggle")) $("cleanBgToggle").addEventListener("change", updateCropPreview);
  if ($("bgThresholdInput")) {
    $("bgThresholdInput").addEventListener("input", () => {
      if ($("bgThresholdVal")) $("bgThresholdVal").textContent = $("bgThresholdInput").value;
      updateCropPreview();
    });
  }

  if ($("attachCropBtn")) {
    $("attachCropBtn").addEventListener("click", async () => {
      if (!state.croppedPreviewDataUrl) return;
      const lesson = getActiveLesson();
      if (!lesson) return;
      await saveActiveLesson(true, "إضافة رسمة مقصوصة");

      let caption = $("cropCaptionInput")?.value.trim() || "";
      const cropImg = getCanvasBase64("cropPreviewCanvas");
      if (!caption && cropImg) {
        try {
          const aiCaption = await callAIModel(
            "صف محتوى هذه الصورة أو الرسمة في عنوان عربي مختصر جداً (أقل من 7 كلمات) دون إضافة معلومات خارجية:",
            cropImg
          );
          caption = cleanArabicText(aiCaption).slice(0, 60);
        } catch {
          caption = "";
        }
      }

      lesson.crops.push({
        id: uid("crop"),
        caption: caption || `رسمة من صفحة ${state.pdfPageNum || 1}`,
        dataUrl: state.croppedPreviewDataUrl
      });
      if ($("cropCaptionInput")) $("cropCaptionInput").value = "";
      await saveActiveLesson(false);
      renderCrops(lesson.crops);
      showToast("تمت إضافة الرسمة وربطها بالدرس");
    });
  }
}

function updateCropPreview() {
  const rect = state.cropRect;
  if (!rect || rect.w < 8 || rect.h < 8) {
    if ($("attachCropBtn")) $("attachCropBtn").disabled = true;
    return;
  }
  const srcCanvas = $("sourceCanvas");
  const prevCanvas = $("cropPreviewCanvas");
  if (!srcCanvas || !prevCanvas) return;
  const pCtx = prevCanvas.getContext("2d");
  const w = Math.max(1, Math.round(rect.w));
  const h = Math.max(1, Math.round(rect.h));
  prevCanvas.width = w;
  prevCanvas.height = h;
  pCtx.clearRect(0, 0, w, h);
  pCtx.drawImage(srcCanvas, rect.x, rect.y, w, h, 0, 0, w, h);

  if ($("cleanBgToggle")?.checked) {
    const threshold = Number($("bgThresholdInput")?.value) || 235;
    const imgData = pCtx.getImageData(0, 0, w, h);
    const data = imgData.data;
    for (let i = 0; i < data.length; i += 4) {
      const r = data[i], g = data[i + 1], b = data[i + 2];
      if (r >= threshold && g >= threshold && b >= threshold) {
        data[i + 3] = 0;
      }
    }
    pCtx.putImageData(imgData, 0, 0);
  }

  state.croppedPreviewDataUrl = prevCanvas.toDataURL("image/png");
  if ($("attachCropBtn")) $("attachCropBtn").disabled = false;
}

function buildStrictDataOnlyPrompt(mode, userInputText, userCommand, hasImage) {
  return [
    "أنت مدير قالب المذاكرة والاختبار الذاتي داخل تطبيق مُذاكر.",
    "قاعدة صارمة: التزم حصراً بالبيانات التي أعطاك إياها المستخدم (النص/الكلمات المدخلة أو المحتوى الظاهر في الصورة المرفقة) وبتعليمات أمر المستخدم.",
    "يُمنع منعاً باتاً اختراع حقائق أو إضافة معلومات خارجية غير موجودة في البيانات المعطاة.",
    hasImage
      ? "فكّ الكلمات والعناوين والمصطلحات والعلاقات الظاهرة في الصورة المرفقة بدقة ورتّبها في القالب دون تخمين."
      : "رتّب الكلمات والنصوص المعطاة بدقة دون إضافة معلومات خارجية.",
    userCommand ? `تعليمات المستخدم للـ AI: ${userCommand}` : "",
    "أرجع JSON فقط دون أي نص خارجه:",
    "{",
    '  "lessonTitle": "",',
    '  "status": "in_progress",',
    '  "definitions": ["مصطلح أو كلمة من المصدر: شرحها من المصدر فقط"],',
    '  "points": ["نقطة أو فكرة من المصدر فقط"],',
    '  "relations": ["علاقة أو مقارنة أو سبب ونتيجة من المصدر فقط"],',
    '  "quiz": [{"q": "سؤال من المصدر فقط", "a": "إجابة من المصدر فقط"}]',
    "}",
    `القسم المطلوب التركيز عليه: ${mode}`,
    "بيانات المستخدم:",
    userInputText || "(اعتمد على الصورة المرفقة وأمر المستخدم)"
  ].filter(Boolean).join("\n");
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

  const userCommand = cleanArabicText(($("aiCommandInput")?.value || "").trim());
  const userInputText = cleanArabicText(($("rawSourceTextarea")?.value || "").trim() || lesson.rawText || "");
  const cropImg = getCanvasBase64("cropPreviewCanvas");
  const pageImg = getCanvasBase64("sourceCanvas");
  const activeImg = cropImg || pageImg;

  if (!userInputText && !userCommand && !activeImg) {
    showToast("أدخل نصاً/كلمات أو اكتب أمراً للـ AI أو افتح صورة أولاً");
    return;
  }

  await saveActiveLesson(true, `تنسيق بالـ AI (${mode})`);

  try {
    const promptText = buildStrictDataOnlyPrompt(mode, userInputText, userCommand, Boolean(activeImg));
    const aiReply = await callAIModel(promptText, activeImg);
    const parsed = parseAIProtocolJson(aiReply);

    if (parsed && applyStrictControllerOutput(lesson, mode, parsed)) {
      await saveActiveLesson(false);
      renderLessonsDropdown();
      renderCurrentLesson();
      showToast("تم تنسيق القالب بالـ AI وفق بياناتك وأمرك");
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
      showToast("تم تحديث القالب من بياناتك");
      return;
    }
  } catch {
    showToast("تعذر الوصول للنموذج؛ تم التنظيم المحلي من بياناتك فقط");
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

function runGlobalSearch(query) {
  const q = query.trim().toLowerCase();
  const panel = $("searchResultsPanel");
  const list = $("searchResultsList");
  if (!panel || !list) return;
  if (!q) {
    panel.classList.add("hidden");
    return;
  }

  const matches = [];
  state.lessons.forEach((lesson) => {
    const subName = state.subjects.find((s) => s.id === lesson.subjectId)?.name || "";
    const corpus = [
      lesson.title,
      subName,
      lesson.rawText || "",
      ...(lesson.study?.definitions || []),
      ...(lesson.study?.points || []),
      ...(lesson.study?.relations || []),
      ...(lesson.study?.quiz || []).flatMap((item) => [item.q, item.a]),
      ...(lesson.crops || []).map((c) => c.caption)
    ].join(" \n ");

    if (corpus.toLowerCase().includes(q)) {
      matches.push({ lesson, subName });
    }
  });

  if ($("searchCount")) $("searchCount").textContent = matches.length;
  list.innerHTML = "";
  matches.slice(0, 20).forEach(({ lesson, subName }) => {
    const div = document.createElement("div");
    div.className = "search-result-item";
    div.innerHTML = `<strong>${escapeHtml(lesson.title)}</strong> <span class="muted-text">(${escapeHtml(subName)})</span>`;
    div.addEventListener("click", () => {
      state.activeSubjectId = lesson.subjectId;
      state.activeLessonId = lesson.id;
      renderSubjects();
      renderLessonsDropdown();
      renderCurrentLesson();
      panel.classList.add("hidden");
    });
    list.appendChild(div);
  });

  panel.classList.remove("hidden");
}

function exportLessonMarkdown() {
  const lesson = getActiveLesson();
  if (!lesson) return;
  const subName = state.subjects.find((s) => s.id === lesson.subjectId)?.name || "مادة";
  const md = [
    `# ${lesson.title}`,
    `**المادة:** ${subName}`,
    "",
    "## التعريفات والمفاهيم",
    ...(lesson.study.definitions || []).map((d) => `- ${d}`),
    "",
    "## النقاط الرئيسية",
    ...(lesson.study.points || []).map((p) => `- ${p}`),
    "",
    "## القوانين والمقارنات والسبب والنتيجة",
    ...(lesson.study.relations || []).map((r) => `- ${r}`),
    "",
    "## الاختبار الذاتي",
    ...(lesson.study.quiz || []).map((item, i) => `${i + 1}. **س:** ${item.q}\n   **ج:** ${item.a}`)
  ].join("\n");

  const blob = new Blob([md], { type: "text/markdown;charset=utf-8" });
  downloadBlob(blob, `${lesson.title}.md`);
}

async function exportFullBackup() {
  const payload = {
    version: 1,
    exportedAt: new Date().toISOString(),
    subjects: state.subjects,
    lessons: state.lessons
  };
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json;charset=utf-8" });
  downloadBlob(blob, `mudhaker-backup-${new Date().toISOString().slice(0, 10)}.json`);
  showToast("تم تصدير النسخة الاحتياطية");
}

async function importFullBackup(e) {
  const file = e.target.files?.[0];
  if (!file) return;
  try {
    const parsed = JSON.parse(await file.text());
    if (!Array.isArray(parsed.subjects) || !Array.isArray(parsed.lessons)) {
      throw new Error("صيغة غير صالحة");
    }
    for (const s of parsed.subjects) {
      await idbPut("subjects", s);
    }
    for (const l of parsed.lessons) {
      await idbPut("lessons", l);
    }
    state.subjects = await idbGetAll("subjects");
    state.lessons = await idbGetAll("lessons");
    state.activeSubjectId = state.subjects[0]?.id || null;
    state.activeLessonId = getFilteredSubjectLessons(state.activeSubjectId)[0]?.id || null;
    renderSubjects();
    renderLessonsDropdown();
    renderCurrentLesson();
    showToast("تم استيراد النسخة الاحتياطية بنجاح");
  } catch {
    showToast("تعذر قراءة ملف النسخة الاحتياطية");
  }
  e.target.value = "";
}

function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function switchTab(tabId) {
  document.querySelectorAll(".tab-btn").forEach((b) => b.classList.toggle("active", b.dataset.tab === tabId));
  document.querySelectorAll(".tab-panel").forEach((p) => p.classList.toggle("active", p.id === tabId));
}

function updatePomodoroUI() {
  const mins = String(Math.floor(state.pomodoroSeconds / 60)).padStart(2, "0");
  const secs = String(state.pomodoroSeconds % 60).padStart(2, "0");
  if ($("pomodoroTimerDisplay")) $("pomodoroTimerDisplay").textContent = `${mins}:${secs}`;
  if ($("pomodoroModeLabel")) $("pomodoroModeLabel").textContent = state.pomodoroMode === "focus" ? "تركيز" : "راحة";
  if ($("pomodoroToggleBtn")) $("pomodoroToggleBtn").textContent = state.pomodoroRunning ? "إيقاف" : "تشغيل";
}

function togglePomodoro() {
  if (state.pomodoroRunning) {
    clearInterval(state.pomodoroInterval);
    state.pomodoroRunning = false;
    updatePomodoroUI();
    return;
  }
  state.pomodoroRunning = true;
  updatePomodoroUI();
  state.pomodoroInterval = setInterval(() => {
    state.pomodoroSeconds -= 1;
    if (state.pomodoroSeconds <= 0) {
      state.pomodoroMode = state.pomodoroMode === "focus" ? "break" : "focus";
      state.pomodoroSeconds = state.pomodoroMode === "focus" ? 25 * 60 : 5 * 60;
      showToast(state.pomodoroMode === "focus" ? "انتهت الراحة — وقت التركيز!" : "أحسنت! خذ راحة 5 دقائق");
    }
    updatePomodoroUI();
  }, 1000);
}

function escapeHtml(str = "") {
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function bindEvents() {
  if ($("toggleSidebarBtn")) {
    $("toggleSidebarBtn").addEventListener("click", () => $("sidebar")?.classList.toggle("collapsed"));
  }
  if ($("addSubjectBtn")) $("addSubjectBtn").addEventListener("click", addSubject);
  if ($("addLessonBtn")) $("addLessonBtn").addEventListener("click", addLesson);
  if ($("renameLessonBtn")) $("renameLessonBtn").addEventListener("click", renameLesson);
  if ($("deleteLessonBtn")) $("deleteLessonBtn").addEventListener("click", deleteLesson);
  if ($("undoBtn")) $("undoBtn").addEventListener("click", performUndo);

  if ($("aiCommandInput")) {
    $("aiCommandInput").addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        runStudyAssist("all");
      }
    });
  }

  if ($("lessonSelect")) {
    $("lessonSelect").addEventListener("change", (e) => {
      state.activeLessonId = e.target.value;
      renderCurrentLesson();
    });
  }

  if ($("lessonStatusSelect")) {
    $("lessonStatusSelect").addEventListener("change", async (e) => {
      const lesson = getActiveLesson();
      if (!lesson) return;
      await saveActiveLesson(true, "تغيير حالة المذاكرة");
      lesson.status = e.target.value;
      await saveActiveLesson(false);
      renderLessonsDropdown();
    });
  }

  if ($("onlyRemainingToggle")) {
    $("onlyRemainingToggle").addEventListener("change", (e) => {
      state.onlyRemaining = e.target.checked;
      renderLessonsDropdown();
      renderCurrentLesson();
    });
  }

  if ($("rawSourceTextarea")) {
    $("rawSourceTextarea").addEventListener("change", async (e) => {
      const lesson = getActiveLesson();
      if (!lesson) return;
      lesson.rawText = cleanArabicText(e.target.value);
      await saveActiveLesson(false);
    });
  }

  if ($("splitPartsBtn")) $("splitPartsBtn").addEventListener("click", splitSourceIntoParts);
  if ($("sourceFileInput")) $("sourceFileInput").addEventListener("change", handleSourceFileUpload);

  if ($("prevPageBtn")) {
    $("prevPageBtn").addEventListener("click", () => {
      if (state.pdfPageNum > 1) {
        state.pdfPageNum -= 1;
        renderPdfPageLazy(state.pdfPageNum);
      }
    });
  }
  if ($("nextPageBtn")) {
    $("nextPageBtn").addEventListener("click", () => {
      if (state.pdfPageNum < state.pdfTotalPages) {
        state.pdfPageNum += 1;
        renderPdfPageLazy(state.pdfPageNum);
      }
    });
  }
  if ($("renderAllPagesBtn")) {
    $("renderAllPagesBtn").addEventListener("click", () => {
      state.pdfScale = state.pdfScale >= 2.2 ? 1.3 : Number((state.pdfScale + 0.35).toFixed(2));
      if (state.pdfDoc) {
        renderPdfPageLazy(state.pdfPageNum);
        showToast(`تكبير الصفحة: ${Math.round(state.pdfScale * 100)}%`);
      } else {
        renderRemainingPagesGradually();
      }
    });
  }

  document.querySelectorAll(".tab-btn").forEach((btn) => {
    btn.addEventListener("click", () => switchTab(btn.dataset.tab));
  });

  document.querySelectorAll(".add-item-btn").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const lesson = getActiveLesson();
      if (!lesson) return;
      const target = btn.dataset.target;
      await saveActiveLesson(true, "إضافة عنصر مذاكرة");
      if (target === "quiz") {
        lesson.study.quiz.push({ q: "", a: "" });
      } else {
        lesson.study[target].push("");
      }
      await saveActiveLesson(false);
      renderStudyLists(lesson.study);
    });
  });

  document.querySelectorAll("[data-ai-assist]").forEach((btn) => {
    btn.addEventListener("click", () => runStudyAssist(btn.dataset.aiAssist));
  });

  if ($("cheatSheetBtn")) {
    $("cheatSheetBtn").addEventListener("click", () => {
      document.body.classList.toggle("cheat-sheet-mode");
      showToast(
        document.body.classList.contains("cheat-sheet-mode")
          ? "تم تفعيل وضع ورقة المراجعة المضغوطة (اضغط طباعة الدرس لحفظه PDF)"
          : "تم الرجوع للوضع الكامل"
      );
    });
  }

  if ($("printCurrentBtn")) $("printCurrentBtn").addEventListener("click", () => window.print());
  if ($("exportMdBtn")) $("exportMdBtn").addEventListener("click", exportLessonMarkdown);
  if ($("exportBackupBtn")) $("exportBackupBtn").addEventListener("click", exportFullBackup);
  if ($("importBackupInput")) $("importBackupInput").addEventListener("change", importFullBackup);

  if ($("globalSearchInput")) {
    $("globalSearchInput").addEventListener("input", (e) => runGlobalSearch(e.target.value));
  }
  if ($("clearSearchBtn")) {
    $("clearSearchBtn").addEventListener("click", () => {
      if ($("globalSearchInput")) $("globalSearchInput").value = "";
      $("searchResultsPanel")?.classList.add("hidden");
    });
  }
  if ($("closeSearchPanelBtn")) {
    $("closeSearchPanelBtn").addEventListener("click", () => $("searchResultsPanel")?.classList.add("hidden"));
  }

  if ($("pomodoroToggleBtn")) $("pomodoroToggleBtn").addEventListener("click", togglePomodoro);
  if ($("pomodoroResetBtn")) {
    $("pomodoroResetBtn").addEventListener("click", () => {
      clearInterval(state.pomodoroInterval);
      state.pomodoroRunning = false;
      state.pomodoroMode = "focus";
      state.pomodoroSeconds = 25 * 60;
      updatePomodoroUI();
    });
  }

  if ($("settingsModalBtn")) $("settingsModalBtn").addEventListener("click", () => $("settingsDialog")?.showModal());
  if ($("closeSettingsBtn")) $("closeSettingsBtn").addEventListener("click", () => $("settingsDialog")?.close());
  if ($("saveSettingsBtn")) {
    $("saveSettingsBtn").addEventListener("click", async () => {
      state.settings.provider = $("aiProviderSelect")?.value || "ollama";
      state.settings.ollamaUrl = $("ollamaUrlInput")?.value.trim() || "http://localhost:11434";
      state.settings.model = $("aiModelInput")?.value.trim() || "qwen3:8b";
      state.settings.apiKey = $("geminiApiKeyInput")?.value.trim() || "";
      await idbPut("meta", { key: "settings", value: state.settings });
      $("settingsDialog")?.close();
      showToast("تم حفظ الإعدادات");
    });
  }

  window.addEventListener("keydown", (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z") {
      e.preventDefault();
      performUndo();
    }
  });

  setupCropInteractions();
}

async function initApp() {
  state.db = await openDatabase();
  await seedDefaultDataIfEmpty();
  await loadMetaSettings();

  state.subjects = await idbGetAll("subjects");
  state.lessons = await idbGetAll("lessons");
  state.activeSubjectId = state.subjects[0]?.id || null;
  state.activeLessonId = getFilteredSubjectLessons(state.activeSubjectId)[0]?.id || null;

  bindEvents();
  updatePomodoroUI();
  renderSubjects();
  renderLessonsDropdown();
  renderCurrentLesson();

  if ("serviceWorker" in navigator) {
    navigator.serviceWorker.register("./sw.js").catch(() => {});
  }
}

initApp();
