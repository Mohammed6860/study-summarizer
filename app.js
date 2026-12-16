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
  const el = document.createElement("div");
  el.className = "toast";
  el.textContent = message;
  container.appendChild(el);
  setTimeout(() => el.remove(), 3200);
}

function uid(prefix = "id") {
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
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
  $("aiProviderSelect").value = state.settings.provider || "ollama";
  $("ollamaUrlInput").value = state.settings.ollamaUrl || "http://localhost:11434";
  $("aiModelInput").value = state.settings.model || "qwen3:8b";
  $("geminiApiKeyInput").value = state.settings.apiKey || "";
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
  $("undoBtn").disabled = false;
}

async function performUndo() {
  const last = state.undoStack.pop();
  $("undoBtn").disabled = state.undoStack.length === 0;
  if (!last) return;

  const restored = last.lessonSnapshot;
  const idx = state.lessons.findIndex((l) => l.id === restored.id);
  if (idx !== -1) state.lessons[idx] = restored;
  await idbPut("lessons", restored);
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
  list.innerHTML = "";
  state.subjects.forEach((sub) => {
    const li = document.createElement("li");
    li.className = `subject-item ${sub.id === state.activeSubjectId ? "active" : ""}`;
    li.innerHTML = `
      <span>${escapeHtml(sub.name)}</span>
      <button class="btn ghost-btn xs-btn del-sub-btn" title="حذف المادة">🗑</button>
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
  $("currentSubjectBadge").textContent = activeSub ? activeSub.name : "بدون مادة";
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
    $("rawSourceTextarea").value = "";
    $("lessonStatusSelect").value = "remaining";
    $("definitionsList").innerHTML = "";
    $("pointsList").innerHTML = "";
    $("relationsList").innerHTML = "";
    $("quizList").innerHTML = "";
    $("partsContainer").innerHTML = "";
    $("attachedCropsList").innerHTML = "";
    return;
  }

  $("rawSourceTextarea").value = lesson.rawText || "";
  $("lessonStatusSelect").value = lesson.status || "remaining";
  renderParts(lesson.parts || []);
  renderCrops(lesson.crops || []);
  renderStudyLists(lesson.study);
}

function renderParts(parts) {
  const container = $("partsContainer");
  container.innerHTML = "";
  parts.forEach((part, idx) => {
    const box = document.createElement("div");
    box.className = "part-box";
    box.innerHTML = `
      <strong>الجزء ${idx + 1}:</strong>
      <p class="muted-text">${escapeHtml(part.slice(0, 180))}${part.length > 180 ? "..." : ""}</p>
      <button class="btn secondary-btn xs-btn use-part-btn">استخدام هذا الجزء للتلخيص</button>
    `;
    box.querySelector(".use-part-btn").addEventListener("click", () => {
      $("rawSourceTextarea").value = part;
      showToast(`تم تحميل الجزء ${idx + 1} في محرر المصدر`);
    });
    container.appendChild(box);
  });
}

function renderCrops(crops) {
  const gallery = $("attachedCropsList");
  gallery.innerHTML = "";
  crops.forEach((crop, idx) => {
    const card = document.createElement("div");
    card.className = "crop-card";
    card.innerHTML = `
      <img src="${crop.dataUrl}" alt="${escapeHtml(crop.caption || "رسمة مقصوصة")}" />
      <div>${escapeHtml(crop.caption || `رسمة ${idx + 1}`)}</div>
      <button class="btn danger-btn xs-btn full-btn mt-1 del-crop-btn">حذف</button>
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
  container.innerHTML = "";
  items.forEach((text, index) => {
    const row = document.createElement("div");
    row.className = "study-item-row";
    row.innerHTML = `
      <textarea rows="2" placeholder="${placeholder}">${escapeHtml(text)}</textarea>
      <button class="btn ghost-btn xs-btn del-item-btn" title="حذف">✕</button>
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
  container.innerHTML = "";
  quizItems.forEach((item, index) => {
    const row = document.createElement("div");
    row.className = "study-item-row";
    row.innerHTML = `
      <input type="text" value="${escapeHtml(item.q || "")}" placeholder="السؤال..." />
      <input type="text" value="${escapeHtml(item.a || "")}" placeholder="الإجابة..." />
      <button class="btn ghost-btn xs-btn del-item-btn" title="حذف">✕</button>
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
  const text = $("rawSourceTextarea").value.trim();
  if (!text) {
    showToast("أدخل نصاً أولاً لتقسيمه");
    return;
  }
  const size = Math.max(300, Number($("chunkSizeInput").value) || 1600);
  const parts = [];
  for (let i = 0; i < text.length; i += size) {
    parts.push(text.slice(i, i + size));
  }
  lesson.rawText = text;
  lesson.parts = parts;
  saveActiveLesson(true, "تقسيم الدرس إلى أجزاء");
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
      showToast("مكتبة PDF لم تكتمل بعد، جرب مرة أخرى أو الصق النص");
      return;
    }
    const buf = await file.arrayBuffer();
    window.pdfjsLib.GlobalWorkerOptions.workerSrc =
      "https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js";
    state.pdfDoc = await window.pdfjsLib.getDocument({ data: buf }).promise;
    state.pdfTotalPages = state.pdfDoc.numPages;
    state.pdfPageNum = 1;
    $("totalPagesNum").textContent = state.pdfTotalPages;
    $("pdfPaginationBar").classList.remove("hidden");
    $("sourceInfoText").textContent = `ملف PDF: ${file.name} (${state.pdfTotalPages} صفحة)`;
    await renderPdfPageLazy(1);
    switchTab("cropTab");
  } else if (file.type.startsWith("image/")) {
    const reader = new FileReader();
    reader.onload = () => {
      const img = new Image();
      img.onload = () => {
        state.sourceImage = img;
        $("sourceInfoText").textContent = `صورة مصدر: ${file.name}`;
        drawSourceImageToCanvas(img);
        switchTab("cropTab");
      };
      img.src = reader.result;
    };
    reader.readAsDataURL(file);
  } else {
    const text = await file.text();
    await saveActiveLesson(true, "تحميل ملف نصي");
    lesson.rawText = text;
    $("rawSourceTextarea").value = text;
    $("sourceInfoText").textContent = `ملف نصي: ${file.name}`;
    await saveActiveLesson(false);
    showToast("تم تحميل النص بنجاح");
  }
  e.target.value = "";
}

async function renderPdfPageLazy(pageNum) {
  if (!state.pdfDoc) return;
  const page = await state.pdfDoc.getPage(pageNum);
  const viewport = page.getViewport({ scale: 1.4 });
  const canvas = $("sourceCanvas");
  const ctx = canvas.getContext("2d");
  canvas.width = viewport.width;
  canvas.height = viewport.height;
  await page.render({ canvasContext: ctx, viewport }).promise;

  $("currentPageNum").textContent = pageNum;
  const textContent = await page.getTextContent();
  const pageText = textContent.items.map((item) => item.str).join(" ").trim();
  if (pageText) {
    const lesson = getActiveLesson();
    if (lesson) {
      lesson.rawText = `${lesson.rawText ? lesson.rawText + "\n\n" : ""}--- صفحة ${pageNum} ---\n${pageText}`;
