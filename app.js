const CHATS_STORAGE_KEY = "mudhaker_chat_sessions_v1";
const CONFIG_STORAGE_KEY = "mudhaker_ai_config_v1";

const state = {
  chats: [],
  activeChatId: null,
  draftImages: [],
  aiConfig: {
    provider: "ollama",
    model: "qwen2.5:3b",
    ollamaUrl: "http://localhost:11434",
    geminiKey: ""
  }
};

const $ = (id) => document.getElementById(id);

function uid(prefix = "c") {
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
}

function cleanText(str = "") {
  return String(str)
    .normalize("NFKC")
    .replace(/[\u064B-\u065F\u0670\uFE70-\uFEFF]/g, "")
    .replace(/[ \t]+/g, " ")
    .trim();
}

function showToast(msg) {
  const area = $("toastArea");
  if (!area) return;
  const div = document.createElement("div");
  div.className = "toast";
  div.textContent = msg;
  area.appendChild(div);
  setTimeout(() => div.remove(), 3000);
}

function createNewChat(title = "محادثة درس جديدة") {
  return {
    id: uid("chat"),
    title,
    updatedAt: Date.now(),
    messages: []
  };
}

function getActiveChat() {
  return state.chats.find((c) => c.id === state.activeChatId) || null;
}

function persistAll() {
  try {
    localStorage.setItem(CHATS_STORAGE_KEY, JSON.stringify(state.chats));
    localStorage.setItem(CONFIG_STORAGE_KEY, JSON.stringify(state.aiConfig));
  } catch {}
}

function loadInitialState() {
  try {
    const rawCfg = localStorage.getItem(CONFIG_STORAGE_KEY);
    if (rawCfg) state.aiConfig = { ...state.aiConfig, ...JSON.parse(rawCfg) };
  } catch {}

  try {
    const rawChats = localStorage.getItem(CHATS_STORAGE_KEY);
    if (rawChats) {
      const parsed = JSON.parse(rawChats);
      if (Array.isArray(parsed) && parsed.length) state.chats = parsed;
    }
  } catch {}

  if (!state.chats.length) {
    const starter = createNewChat("محادثة درس جديدة");
    state.chats.push(starter);
  }
  state.activeChatId = state.chats[0].id;
  syncConfigUI();
}

function syncConfigUI() {
  if ($("providerSelect")) $("providerSelect").value = state.aiConfig.provider || "ollama";
  if ($("modelInput")) $("modelInput").value = state.aiConfig.model || "qwen2.5:3b";
  if ($("ollamaUrlInput")) $("ollamaUrlInput").value = state.aiConfig.ollamaUrl || "http://localhost:11434";
  if ($("geminiKeyInput")) $("geminiKeyInput").value = state.aiConfig.geminiKey || "";
  if ($("modelBadge")) $("modelBadge").textContent = `النموذج: ${state.aiConfig.model || "qwen2.5:3b"}`;
}

function renderSavedChatsSidebar() {
  const list = $("savedChatsList");
  if (!list) return;
  list.innerHTML = "";

  state.chats.forEach((chat) => {
    const card = document.createElement("div");
    card.className = `saved-chat-card ${chat.id === state.activeChatId ? "active" : ""}`;
    const dateLabel = new Date(chat.updatedAt || Date.now()).toLocaleDateString("ar-SA", {
      month: "short",
      day: "numeric"
    });
    card.innerHTML = `
      <div class="saved-chat-top">
        <span class="saved-chat-title">${escapeHtml(chat.title || "محادثة")}</span>
        <button type="button" class="btn mini-btn ghost-btn del-chat-btn" title="حذف المحادثة">✕</button>
      </div>
      <span class="saved-chat-meta">${chat.messages.length} رسالة • ${dateLabel}</span>
    `;
    card.addEventListener("click", (e) => {
      if (e.target.closest(".del-chat-btn")) {
        e.stopPropagation();
        deleteChatSession(chat.id);
        return;
      }
      state.activeChatId = chat.id;
      renderAll();
    });
    list.appendChild(card);
  });
}

function deleteChatSession(chatId) {
  state.chats = state.chats.filter((c) => c.id !== chatId);
  if (!state.chats.length) {
    const fresh = createNewChat("محادثة درس جديدة");
    state.chats.push(fresh);
  }
  if (state.activeChatId === chatId) {
    state.activeChatId = state.chats[0].id;
  }
  persistAll();
  renderAll();
  showToast("تم حذف المحادثة");
}

function renderDraftImages() {
  const wrap = $("draftImagesPreview");
  if (!wrap) return;
  wrap.innerHTML = "";
  if (!state.draftImages.length) {
    wrap.classList.add("hidden");
    return;
  }
  wrap.classList.remove("hidden");

  state.draftImages.forEach((img, idx) => {
    const box = document.createElement("div");
    box.className = "draft-thumb";
    box.innerHTML = `
      <img src="${img.dataUrl}" alt="صورة مرفقة ${idx + 1}" />
      <button type="button" title="إزالة">✕</button>
    `;
    box.querySelector("button").addEventListener("click", () => {
      state.draftImages.splice(idx, 1);
      renderDraftImages();
    });
    wrap.appendChild(box);
  });
}

function renderMessagesStream() {
  const stream = $("messagesStream");
  if (!stream) return;
  stream.innerHTML = "";

  const chat = getActiveChat();
  if (!chat) return;

  if (!chat.messages.length) {
    const emptyNote = document.createElement("div");
    emptyNote.className = "msg-assistant";
    emptyNote.innerHTML = `
      <div class="assistant-head">
        <span class="assistant-tag">جاهز للعمل من بياناتك فقط</span>
      </div>
      <p class="status-text">أرفق صورة أو أكثر للدرس عبر زر <strong>📷 صور</strong> واكتب طلبك في الأسفل ليقوم النموذج المحدّد بتنظيم الملخص وحفظه في المحادثة.</p>
    `;
    stream.appendChild(emptyNote);
    return;
  }

  chat.messages.forEach((msg) => {
    if (msg.role === "user") {
      const bubble = document.createElement("div");
      bubble.className = "msg-user";
      if (msg.images && msg.images.length) {
        const imgsDiv = document.createElement("div");
        imgsDiv.className = "msg-user-images";
        msg.images.forEach((src) => {
          const im = document.createElement("img");
          im.src = src;
          im.alt = "صورة مرسلة";
          imgsDiv.appendChild(im);
        });
        bubble.appendChild(imgsDiv);
      }
      if (msg.text) {
        const p = document.createElement("div");
        p.textContent = msg.text;
        bubble.appendChild(p);
      }
      stream.appendChild(bubble);
    } else {
      const card = document.createElement("article");
      card.className = "msg-assistant";
      const data = msg.structured || {};
      const sectionsHtml = [];

      if (Array.isArray(data.definitions) && data.definitions.length) {
        sectionsHtml.push(`
          <div class="assistant-section">
            <h3>التعريفات والمفاهيم</h3>
            <ul>${data.definitions.map((x) => `<li>${escapeHtml(x)}</li>`).join("")}</ul>
          </div>
        `);
      }
      if (Array.isArray(data.points) && data.points.length) {
        sectionsHtml.push(`
          <div class="assistant-section">
            <h3>النقاط الرئيسية</h3>
            <ul>${data.points.map((x) => `<li>${escapeHtml(x)}</li>`).join("")}</ul>
          </div>
        `);
      }
      if (Array.isArray(data.relations) && data.relations.length) {
        sectionsHtml.push(`
          <div class="assistant-section">
            <h3>العلاقات والمقارنات والسبب والنتيجة</h3>
            <ul>${data.relations.map((x) => `<li>${escapeHtml(x)}</li>`).join("")}</ul>
          </div>
        `);
      }
      if (Array.isArray(data.quiz) && data.quiz.length) {
        sectionsHtml.push(`
          <div class="assistant-section">
            <h3>الاختبار الذاتي</h3>
            ${data.quiz
              .map(
                (qItem) => `
                <div class="quiz-card-item">
                  <div><strong>س:</strong> ${escapeHtml(qItem.q)}</div>
                  <div><strong>ج:</strong> ${escapeHtml(qItem.a)}</div>
                </div>
              `
              )
              .join("")}
          </div>
        `);
      }

      card.innerHTML = `
        <div class="assistant-head">
          <span class="assistant-tag">${escapeHtml(msg.modelLabel || state.aiConfig.model)}</span>
          <button type="button" class="btn mini-btn ghost-btn copy-msg-btn">نسخ النص</button>
        </div>
        ${sectionsHtml.length ? sectionsHtml.join("") : `<div>${escapeHtml(msg.plainText || "")}</div>`}
      `;

      card.querySelector(".copy-msg-btn")?.addEventListener("click", () => {
        const textToCopy = msg.plainText || JSON.stringify(msg.structured || {}, null, 2);
        navigator.clipboard?.writeText(textToCopy).then(() => showToast("تم نسخ الرد"));
      });

      stream.appendChild(card);
    }
  });

  window.scrollTo({ top: document.body.scrollHeight, behavior: "smooth" });
}

function renderAll() {
  const chat = getActiveChat();
  if ($("chatTitleInput") && chat) $("chatTitleInput").value = chat.title || "محادثة درس جديدة";
  renderSavedChatsSidebar();
  renderMessagesStream();
  renderDraftImages();
}

function fileToCompressedJpeg(file, maxSide = 1100, quality = 0.85) {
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

function buildStrictGroundedPrompt(userPrompt) {
  return [
    "أنت مساعد مذاكرة يعمل داخل واجهة شات.",
    "قاعدة صارمة: اعتمد فقط على الصور المرفقة وما كتبه المستخدم. يُمنع اختراع معلومات أو إضافة حقائق خارجية غير موجودة في الصور أو كلام المستخدم.",
    "اقرأ الكلمات والعناوين والرسومات الظاهرة في الصور بدقة ونفّذ طلب المستخدم.",
    "أرجع JSON فقط بهذا الشكل دون أي نص خارج JSON:",
    "{",
    '  "title": "عنوان مناسب من الصور أو كلام المستخدم",',
    '  "definitions": ["مصطلح: شرح من الصور أو كلام المستخدم فقط"],',
    '  "points": ["نقطة رئيسية من الصور أو كلام المستخدم فقط"],',
    '  "relations": ["علاقة أو مقارنة أو سبب ونتيجة من الصور أو كلام المستخدم فقط"],',
    '  "quiz": [{"q": "سؤال من الصور أو كلام المستخدم فقط", "a": "إجابة من الصور أو كلام المستخدم فقط"}]',
    "}",
    `طلب المستخدم: ${userPrompt || "فك محتوى الصور ورتّبه للمذاكرة."}`
  ].join("\n");
}

async function queryModel(promptText, images) {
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

function extractStructuredJson(raw = "") {
  const cleaned = String(raw).replace(/```json|```/gi, "").trim();
  const s = cleaned.indexOf("{");
  const e = cleaned.lastIndexOf("}");
  if (s === -1 || e === -1 || e <= s) return null;
  try {
    return JSON.parse(cleaned.slice(s, e + 1));
  } catch {
    return null;
  }
}

async function handleSendMessage() {
  const chat = getActiveChat();
  if (!chat) return;

  const promptText = cleanText($("chatInput")?.value || "");
  const imagesSnapshot = [...state.draftImages];

  if (!promptText && !imagesSnapshot.length) {
    showToast("أرفق صورة للدرس أو اكتب رسالتك أولاً");
    return;
  }

  chat.messages.push({
    role: "user",
    text: promptText,
    images: imagesSnapshot.map((i) => i.dataUrl)
  });
  chat.updatedAt = Date.now();
  if (chat.title === "محادثة درس جديدة" && promptText) {
    chat.title = promptText.slice(0, 38);
  }

  state.draftImages = [];
  if ($("chatInput")) $("chatInput").value = "";
  if ($("sendBtn")) $("sendBtn").disabled = true;
  if ($("statusText")) $("statusText").textContent = "جاري المعالجة بواسطة النموذج...";

  persistAll();
  renderAll();

  try {
    const rawReply = await queryModel(buildStrictGroundedPrompt(promptText), imagesSnapshot);
    const parsed = extractStructuredJson(rawReply);

    if (parsed && typeof parsed === "object") {
      if (parsed.title && cleanText(parsed.title)) {
        chat.title = cleanText(parsed.title).slice(0, 70);
      }
      const cleanArr = (arr) =>
        Array.isArray(arr) ? [...new Set(arr.map((x) => cleanText(x)).filter(Boolean))] : [];

      const structured = {
        definitions: cleanArr(parsed.definitions),
        points: cleanArr(parsed.points),
        relations: cleanArr(parsed.relations),
        quiz: Array.isArray(parsed.quiz)
          ? parsed.quiz
              .map((item) => ({ q: cleanText(item?.q || ""), a: cleanText(item?.a || "") }))
              .filter((item) => item.q && item.a)
          : []
      };

      chat.messages.push({
        role: "assistant",
        modelLabel: `النموذج: ${state.aiConfig.model}`,
        structured,
        plainText: JSON.stringify(structured, null, 2)
      });
    } else {
      const cleanedReply = cleanText(rawReply);
      chat.messages.push({
        role: "assistant",
        modelLabel: `النموذج: ${state.aiConfig.model}`,
        plainText: cleanedReply || "لم يرد النموذج بمحتوى نصي."
      });
    }
    showToast("تم حفظ الرد في المحادثة");
  } catch {
    chat.messages.push({
      role: "assistant",
      modelLabel: `النموذج: ${state.aiConfig.model}`,
      plainText: "تعذر الوصول للنموذج المحدّد. تأكد من إعدادات النموذج وتشغيله، بينما تم حفظ رسالتك وصورك في المحادثة."
    });
    showToast("تعذر الوصول للنموذج");
  } finally {
    chat.updatedAt = Date.now();
    persistAll();
    if ($("sendBtn")) $("sendBtn").disabled = false;
    if ($("statusText")) $("statusText").textContent = "جاهز — أرفق صور الدرس واكتب سؤالك أو أمرك";
    renderAll();
  }
}

function escapeHtml(str = "") {
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function bindEvents() {
  if ($("toggleHistoryBtn")) {
    $("toggleHistoryBtn").addEventListener("click", () => {
      const sb = $("historySidebar");
      if (!sb) return;
      if (window.innerWidth <= 860) sb.classList.toggle("open-mobile");
      else sb.classList.toggle("collapsed");
    });
  }

  if ($("newChatBtn")) {
    $("newChatBtn").addEventListener("click", () => {
      const fresh = createNewChat("محادثة درس جديدة");
      state.chats.unshift(fresh);
      state.activeChatId = fresh.id;
      state.draftImages = [];
      persistAll();
      renderAll();
      showToast("بدأت محادثة جديدة محفوظة");
    });
  }

  if ($("clearAllChatsBtn")) {
    $("clearAllChatsBtn").addEventListener("click", () => {
      if (!confirm("حذف جميع المحادثات المحفوظة؟")) return;
      const fresh = createNewChat("محادثة درس جديدة");
      state.chats = [fresh];
      state.activeChatId = fresh.id;
      persistAll();
      renderAll();
      showToast("تم مسح جميع المحادثات");
    });
  }

  if ($("chatTitleInput")) {
    $("chatTitleInput").addEventListener("change", (e) => {
      const chat = getActiveChat();
      if (!chat) return;
      chat.title = cleanText(e.target.value) || "محادثة درس جديدة";
      chat.updatedAt = Date.now();
      persistAll();
      renderSavedChatsSidebar();
    });
  }

  if ($("chatImageInput")) {
    $("chatImageInput").addEventListener("change", async (e) => {
      const files = Array.from(e.target.files || []);
      for (const file of files) {
        if (!file.type.startsWith("image/")) continue;
        const compressed = await fileToCompressedJpeg(file);
        if (compressed) state.draftImages.push(compressed);
      }
      e.target.value = "";
      renderDraftImages();
      if (state.draftImages.length) showToast(`تم إرفاق ${state.draftImages.length} صورة`);
    });
  }

  if ($("sendBtn")) $("sendBtn").addEventListener("click", handleSendMessage);

  if ($("chatInput")) {
    $("chatInput").addEventListener("keydown", (e) => {
      if (e.key === "Enter" && !e.shiftKey) {
        e.preventDefault();
        handleSendMessage();
      }
    });
  }

  if ($("exportCurrentPdfBtn")) {
    $("exportCurrentPdfBtn").addEventListener("click", () => window.print());
  }

  if ($("openSettingsBtn")) $("openSettingsBtn").addEventListener("click", () => $("settingsDialog")?.showModal());
  if ($("closeSettingsBtn")) $("closeSettingsBtn").addEventListener("click", () => $("settingsDialog")?.close());
  if ($("saveSettingsBtn")) {
    $("saveSettingsBtn").addEventListener("click", () => {
      state.aiConfig = {
        provider: $("providerSelect")?.value || "ollama",
        model: cleanText($("modelInput")?.value || "qwen2.5:3b") || "qwen2.5:3b",
        ollamaUrl: cleanText($("ollamaUrlInput")?.value || "http://localhost:11434") || "http://localhost:11434",
        geminiKey: cleanText($("geminiKeyInput")?.value || "")
      };
      persistAll();
      syncConfigUI();
      $("settingsDialog")?.close();
      showToast(`تم حفظ النموذج: ${state.aiConfig.model}`);
    });
  }
}

loadInitialState();
bindEvents();
renderAll();
