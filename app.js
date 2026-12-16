const STORAGE_KEY = "mudhaker_gemini_sheet_v1";
const SETTINGS_KEY = "mudhaker_ai_model_config_v1";

const state = {
  undoStack: [],
  attachedImages: [],
  aiNote: "",
  sheet: {
    title: "ملخص الدرس من الصور",
    definitions: [],
    points: [],
    relations: [],
    quiz: []
  },
  aiConfig: {
    provider: "ollama",
    model: "qwen2.5:3b",
    ollamaUrl: "http://localhost:11434",
    geminiKey: ""
  }
};

const $ = (id) => document.getElementById(id);

function showToast(msg) {
  const box = $("toastBox");
  if (!box) return;
  const el = document.createElement("div");
  el.className = "toast";
  el.textContent = msg;
  box.appendChild(el);
  setTimeout(() => el.remove(), 3200);
}

function cleanText(val = "") {
  return String(val)
    .normalize("NFKC")
    .replace(/[\u064B-\u065F\u0670\uFE70-\uFEFF]/g, "")
    .replace(/[ \t]+/g, " ")
    .trim();
}

function saveState(recordUndo = false) {
  if (recordUndo) {
    state.undoStack.push(JSON.stringify(state.sheet));
    if (state.undoStack.length > 25) state.undoStack.shift();
    if ($("undoBtn")) $("undoBtn").disabled = false;
  }
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state.sheet));
  } catch {}
}

function undoLastChange() {
  const prev = state.undoStack.pop();
  if ($("undoBtn")) $("undoBtn").disabled = state.undoStack.length === 0;
  if (!prev) return;
  try {
    state.sheet = JSON.parse(prev);
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state.sheet));
    renderAll();
    showToast("تم التراجع خطوة للخلف");
  } catch {}
}

function loadSavedData() {
  try {
    const rawCfg = localStorage.getItem(SETTINGS_KEY);
    if (rawCfg) state.aiConfig = { ...state.aiConfig, ...JSON.parse(rawCfg) };
  } catch {}

  try {
    const rawSheet = localStorage.getItem(STORAGE_KEY);
    if (rawSheet) state.sheet = { ...state.sheet, ...JSON.parse(rawSheet) };
  } catch {}

  syncSettingsInputs();
  updateModelBadge();
}

function syncSettingsInputs() {
  if ($("providerSelect")) $("providerSelect").value = state.aiConfig.provider || "ollama";
  if ($("modelInput")) $("modelInput").value = state.aiConfig.model || "qwen2.5:3b";
  if ($("ollamaUrlInput")) $("ollamaUrlInput").value = state.aiConfig.ollamaUrl || "http://localhost:11434";
  if ($("geminiKeyInput")) $("geminiKeyInput").value = state.aiConfig.geminiKey || "";
}

function updateModelBadge() {
  if ($("activeModelBadge")) {
    $("activeModelBadge").textContent = `النموذج: ${state.aiConfig.model || "qwen2.5:3b"}`;
  }
}

function renderImagesBar() {
  const bar = $("attachedImagesBar");
  if (!bar) return;
  bar.innerHTML = "";
  if (!state.attachedImages.length) {
    bar.classList.add("hidden");
    return;
  }
  bar.classList.remove("hidden");

  state.attachedImages.forEach((imgItem, idx) => {
    const card = document.createElement("div");
    card.className = "thumb-card";
    card.innerHTML = `
      <img src="${imgItem.dataUrl}" alt="صورة درس ${idx + 1}" />
      <button type="button" class="thumb-remove" title="حذف الصورة">✕</button>
    `;
    card.querySelector(".thumb-remove").addEventListener("click", () => {
      state.attachedImages.splice(idx, 1);
      renderImagesBar();
    });
    bar.appendChild(card);
  });
}

function renderAiBanner() {
  const banner = $("aiReplyBanner");
  if (!banner) return;
  if (!state.aiNote) {
    banner.classList.add("hidden");
    banner.textContent = "";
    return;
  }
  banner.classList.remove("hidden");
  banner.textContent = state.aiNote;
}

function renderSimpleSection(containerId, items, sectionKey, placeholder) {
  const container = $(containerId);
  if (!container) return;
  container.innerHTML = "";

  items.forEach((txt, idx) => {
    const row = document.createElement("div");
    row.className = "item-row";
    row.innerHTML = `
      <textarea rows="2" placeholder="${placeholder}">${escapeHtml(txt)}</textarea>
      <button type="button" class="btn ghost-btn mini-btn remove-row-btn" title="حذف">✕</button>
    `;
    const ta = row.querySelector("textarea");
    ta.addEventListener("change", () => {
      saveState(true);
      state.sheet[sectionKey][idx] = ta.value;
      saveState(false);
    });
    row.querySelector(".remove-row-btn").addEventListener("click", () => {
      saveState(true);
      state.sheet[sectionKey].splice(idx, 1);
      saveState(false);
      renderAll();
    });
    container.appendChild(row);
  });
}

function renderQuizSection() {
  const container = $("quizList");
  if (!container) return;
  container.innerHTML = "";

  state.sheet.quiz.forEach((item, idx) => {
    const row = document.createElement("div");
    row.className = "item-row";
    row.innerHTML = `
      <input type="text" value="${escapeHtml(item.q || "")}" placeholder="سؤال من الصورة أو كلامك..." />
      <input type="text" value="${escapeHtml(item.a || "")}" placeholder="الإجابة من الصورة أو كلامك..." />
      <button type="button" class="btn ghost-btn mini-btn remove-row-btn" title="حذف">✕</button>
    `;
    const [qEl, aEl] = row.querySelectorAll("input");
    const sync = () => {
      saveState(true);
      state.sheet.quiz[idx] = { q: qEl.value, a: aEl.value };
      saveState(false);
    };
    qEl.addEventListener("change", sync);
    aEl.addEventListener("change", sync);
    row.querySelector(".remove-row-btn").addEventListener("click", () => {
      saveState(true);
      state.sheet.quiz.splice(idx, 1);
      saveState(false);
      renderAll();
    });
    container.appendChild(row);
  });
}

function renderAll() {
  if ($("sheetTitleInput")) $("sheetTitleInput").value = state.sheet.title || "ملخص الدرس من الصور";
  renderImagesBar();
  renderAiBanner();
  renderSimpleSection("definitionsList", state.sheet.definitions || [], "definitions", "تعريف أو مفهوم من الصور...");
  renderSimpleSection("pointsList", state.sheet.points || [], "points", "نقطة أو فكرة من الصور...");
  renderSimpleSection("relationsList", state.sheet.relations || [], "relations", "علاقة أو مقارنة أو سبب ونتيجة من الصور...");
  renderQuizSection();
}

async function handleImageSelection(event) {
  const files = Array.from(event.target.files || []);
  for (const file of files) {
    if (!file.type.startsWith("image/")) continue;
    const base64Obj = await fileToResizedJpeg(file, 1100, 0.85);
    if (base64Obj) state.attachedImages.push(base64Obj);
  }
  event.target.value = "";
  renderImagesBar();
  if (state.attachedImages.length) {
    showToast(`تم إرفاق ${state.attachedImages.length} صورة للدرس`);
  }
}

function fileToResizedJpeg(file, maxSide = 1100, quality = 0.85) {
  return new Promise((resolve) => {
    const reader = new FileReader();
    reader.onload = () => {
      const img = new Image();
      img.onload = () => {
        let { width, height } = img;
        if (width > maxSide || height > maxSide) {
          if (width >= height) {
            height = Math.round((height * maxSide) / width);
            width = maxSide;
          } else {
            width = Math.round((width * maxSide) / height);
            height = maxSide;
          }
        }
        const canvas = document.createElement("canvas");
        canvas.width = Math.max(1, width);
        canvas.height = Math.max(1, height);
        const ctx = canvas.getContext("2d");
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        const dataUrl = canvas.toDataURL("image/jpeg", quality);
        resolve({
          dataUrl,
          mimeType: "image/jpeg",
          base64: dataUrl.split(",")[1] || ""
        });
      };
      img.onerror = () => resolve(null);
      img.src = reader.result;
    };
    reader.onerror = () => resolve(null);
    reader.readAsDataURL(file);
  });
}

function buildGroundedPrompt(userMessage) {
  return [
    "أنت مساعد مذاكرة يعمل على ورقة بيضاء منظمة.",
    "قاعدة إلزامية: اعتمد فقط على الصور المرفقة وما كتبه المستخدم. يُمنع إضافة أي معلومات خارجية أو تخمين حقائق غير موجودة في الصور أو كلام المستخدم.",
    "اقرأ الكلمات والعناوين والرسومات الظاهرة في الصور بدقة، ونفّذ طلب المستخدم.",
    "أرجع JSON فقط بهذا الشكل دون أي نص إضافي:",
    "{",
    '  "title": "عنوان مناسب للدرس من الصور أو كلام المستخدم",',
    '  "note": "ملخص قصير جداً لما تم ترتيبه من الصور",',
    '  "definitions": ["مصطلح: تعريف من الصور أو كلام المستخدم فقط"],',
    '  "points": ["نقطة رئيسية من الصور أو كلام المستخدم فقط"],',
    '  "relations": ["علاقة أو مقارنة أو سبب ونتيجة من الصور أو كلام المستخدم فقط"],',
    '  "quiz": [{"q": "سؤال من الصور أو كلام المستخدم فقط", "a": "إجابة من الصور أو كلام المستخدم فقط"}]',
    "}",
    `طلب المستخدم: ${userMessage || "فك محتوى الصور ورتّبه في الورقة بدقة."}`
  ].join("\n");
}

async function callSelectedModel(promptText, images) {
  const provider = state.aiConfig.provider || "ollama";
  const model = cleanText(state.aiConfig.model || "qwen2.5:3b");

  if (provider === "gemini") {
    const key = cleanText(state.aiConfig.geminiKey || "");
    if (!key) throw new Error("Missing Gemini API key");
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(key)}`;
    const parts = [{ text: promptText }];
    for (const img of images) {
      if (img.base64) parts.push({ inlineData: { mimeType: img.mimeType, data: img.base64 } });
    }
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ contents: [{ parts }] })
    });
    const json = await res.json();
    return json?.candidates?.[0]?.content?.parts?.[0]?.text || "";
  }

  const baseUrl = cleanText(state.aiConfig.ollamaUrl || "http://localhost:11434").replace(/\/+$/, "");
  const payload = { model, prompt: promptText, stream: false };
  const imgs = images.map((i) => i.base64).filter(Boolean);
  if (imgs.length) payload.images = imgs;

  const res = await fetch(`${baseUrl}/api/generate`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload)
  });
  const json = await res.json();
  return json?.response || "";
}

function parseJsonBlock(text = "") {
  const cleaned = String(text).replace(/```json|```/gi, "").trim();
  const s = cleaned.indexOf("{");
  const e = cleaned.lastIndexOf("}");
  if (s === -1 || e === -1 || e <= s) return null;
  try {
    return JSON.parse(cleaned.slice(s, e + 1));
  } catch {
    return null;
  }
}

function applyStructuredResult(parsed) {
  if (!parsed || typeof parsed !== "object") return false;
  if (parsed.title && cleanText(parsed.title)) {
    state.sheet.title = cleanText(parsed.title).slice(0, 90);
  }
  if (parsed.note && cleanText(parsed.note)) {
    state.aiNote = cleanText(parsed.note);
  }

  const cleanList = (arr) =>
    Array.isArray(arr) ? [...new Set(arr.map((x) => cleanText(x)).filter(Boolean))] : [];

  const defs = cleanList(parsed.definitions);
  const pts = cleanList(parsed.points);
  const rels = cleanList(parsed.relations);

  if (defs.length) state.sheet.definitions = [...new Set([...state.sheet.definitions, ...defs])];
  if (pts.length) state.sheet.points = [...new Set([...state.sheet.points, ...pts])];
  if (rels.length) state.sheet.relations = [...new Set([...state.sheet.relations, ...rels])];

  if (Array.isArray(parsed.quiz)) {
    const qItems = parsed.quiz
      .map((item) => ({ q: cleanText(item?.q || ""), a: cleanText(item?.a || "") }))
      .filter((item) => item.q && item.a);
    if (qItems.length) state.sheet.quiz = [...state.sheet.quiz, ...qItems];
  }
  return true;
}

async function handleSendToAi() {
  const userMessage = cleanText($("promptInput")?.value || "");
  if (!userMessage && !state.attachedImages.length) {
    showToast("أرفق صورة للدرس أو اكتب ما تريد للـ AI أولاً");
    return;
  }

  if ($("statusHint")) $("statusHint").textContent = "جاري المعالجة بواسطة النموذج...";
  if ($("sendToAiBtn")) $("sendToAiBtn").disabled = true;

  saveState(true);

  try {
    const rawReply = await callSelectedModel(buildGroundedPrompt(userMessage), state.attachedImages);
    const parsed = parseJsonBlock(rawReply);

    if (parsed && applyStructuredResult(parsed)) {
      if ($("promptInput")) $("promptInput").value = "";
      saveState(false);
      renderAll();
      showToast("تم ترتيب الورقة من بياناتك بنجاح");
    } else if (cleanText(rawReply)) {
      const lines = rawReply
        .split("\n")
        .map((l) => cleanText(l.replace(/^[-*•\d.)]+\s*/, "")))
        .filter(Boolean);
      state.sheet.points = [...new Set([...state.sheet.points, ...lines])];
      state.aiNote = "تمت إضافة المحتوى المستخرج إلى النقاط الرئيسية.";
      if ($("promptInput")) $("promptInput").value = "";
      saveState(false);
      renderAll();
      showToast("تمت إضافة الناتج إلى الورقة");
    } else {
      throw new Error("Empty model response");
    }
  } catch {
    if (userMessage) {
      state.sheet.points.push(userMessage);
      state.aiNote = "تعذر الوصول للنموذج؛ تم حفظ ملاحظتك مباشرة على الورقة.";
      if ($("promptInput")) $("promptInput").value = "";
      saveState(false);
      renderAll();
    }
    showToast("تعذر الوصول للنموذج — تأكد من تشغيل النموذج وإعداداته");
  } finally {
    if ($("sendToAiBtn")) $("sendToAiBtn").disabled = false;
    if ($("statusHint")) $("statusHint").textContent = "جاهز — صوّر أو ارفع صور الدرس واكتب ما تريد";
  }
}

function startNewSheet() {
  if (!confirm("بدء ورقة بيضاء جديدة؟")) return;
  saveState(true);
  state.attachedImages = [];
  state.aiNote = "";
  state.sheet = {
    title: "ملخص الدرس من الصور",
    definitions: [],
    points: [],
    relations: [],
    quiz: []
  };
  saveState(false);
  renderAll();
  showToast("تم فتح ورقة بيضاء جديدة");
}

function escapeHtml(str = "") {
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function bindEvents() {
  if ($("undoBtn")) $("undoBtn").addEventListener("click", undoLastChange);
  if ($("newSheetBtn")) $("newSheetBtn").addEventListener("click", startNewSheet);
  if ($("exportPdfBtn")) $("exportPdfBtn").addEventListener("click", () => window.print());

  if ($("sheetTitleInput")) {
    $("sheetTitleInput").addEventListener("change", (e) => {
      saveState(true);
      state.sheet.title = cleanText(e.target.value) || "ملخص الدرس من الصور";
      saveState(false);
    });
  }

  if ($("cameraImageInput")) {
    $("cameraImageInput").addEventListener("change", handleImageSelection);
  }

  if ($("sendToAiBtn")) {
    $("sendToAiBtn").addEventListener("click", handleSendToAi);
  }

  if ($("promptInput")) {
    $("promptInput").addEventListener("keydown", (e) => {
      if (e.key === "Enter" && !e.shiftKey) {
        e.preventDefault();
        handleSendToAi();
      }
    });
  }

  document.querySelectorAll(".add-row-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      const sec = btn.dataset.section;
      saveState(true);
      if (sec === "quiz") state.sheet.quiz.push({ q: "", a: "" });
      else if (state.sheet[sec]) state.sheet[sec].push("");
      saveState(false);
      renderAll();
    });
  });

  if ($("settingsBtn")) $("settingsBtn").addEventListener("click", () => $("settingsDialog")?.showModal());
  if ($("closeSettingsBtn")) $("closeSettingsBtn").addEventListener("click", () => $("settingsDialog")?.close());
  if ($("saveSettingsBtn")) {
    $("saveSettingsBtn").addEventListener("click", () => {
      state.aiConfig = {
        provider: $("providerSelect")?.value || "ollama",
        model: cleanText($("modelInput")?.value || "qwen2.5:3b") || "qwen2.5:3b",
        ollamaUrl: cleanText($("ollamaUrlInput")?.value || "http://localhost:11434") || "http://localhost:11434",
        geminiKey: cleanText($("geminiKeyInput")?.value || "")
      };
      try {
        localStorage.setItem(SETTINGS_KEY, JSON.stringify(state.aiConfig));
      } catch {}
      updateModelBadge();
      $("settingsDialog")?.close();
      showToast(`تم تحديد النموذج: ${state.aiConfig.model}`);
    });
  }

  window.addEventListener("keydown", (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z") {
      e.preventDefault();
      undoLastChange();
    }
  });
}

loadSavedData();
bindEvents();
renderAll();
