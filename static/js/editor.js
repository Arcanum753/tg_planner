const IMAGE_SVG = '<svg viewBox="0 0 24 24" width="26" height="26" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="16" rx="3"/><circle cx="9" cy="10" r="2"/><path d="M21 16l-5-5-9 9"/></svg>';
const VIDEO_SVG = '<svg viewBox="0 0 24 24" width="26" height="26" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="5" width="18" height="14" rx="3"/><path d="M10 9l5 3-5 3z"/></svg>';
const DOC_SVG = '<svg viewBox="0 0 24 24" width="26" height="26" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5"/></svg>';

const FORMAT_MARKERS = {
  bold: ["**", "**"],
  italic: ["__", "__"],
  underline: ["<u>", "</u>"],
  strike: ["~~", "~~"],
  spoiler: ["||", "||"],
  code: ["`", "`"],
};

const VISUAL_RE = /\.(jpe?g|png|gif|webp|bmp|mp4|mov|avi|mkv|webm)$/i;

const Editor = {
  openCreate(tab, options = {}) {
    const when = options.when || new Date(Date.now() + 3600 * 1000);
    Editor.build(tab, { mode: "create", files: options.files || [], when });
  },

  openEdit(tab, post) {
    Editor.build(tab, { mode: "edit", post, when: new Date(post.timestamp * 1000) });
  },

  build(tab, config) {
    const mode = config.mode;
    const post = config.post || null;
    let files = (config.files || []).slice(0, 10);
    const objectUrls = [];
    const initialText = mode === "edit" ? post.text || "" : "";
    const initialSilent = mode === "edit" ? !!post.silent : false;
    const pad = (value) => String(value).padStart(2, "0");
    const when = config.when;
    const initialDate = when.getFullYear() + "-" + pad(when.getMonth() + 1) + "-" + pad(when.getDate());
    const initialTime = pad(when.getHours()) + ":" + pad(when.getMinutes()) + ":" + pad(when.getSeconds());

    const mediaBlock = mode === "create"
      ? '<div class="editor-media" data-role="media-grid"></div>' +
        '<div>' +
        '<button class="btn btn-ghost" data-act="add-files">Добавить файлы</button>' +
        '<input type="file" multiple data-role="file-input" class="hidden">' +
        '</div>' +
        '<div class="media-note hidden" data-role="mixed-note">Фото/видео и документы будут отправлены двумя отдельными альбомами</div>'
      : post.has_media
        ? '<div class="media-readonly">' +
          (post.thumb ? '<img class="editor-thumb" src="' + esc(post.thumb) + '" alt="">' : MEDIA_SVG) +
          '<span>К посту прикреплено медиа' +
          (post.grouped_id ? " (альбом)" : "") +
          '. Медиа отложенного поста нельзя заменить при редактировании — для смены медиа удалите пост и создайте заново.</span></div>'
        : "";

    const actions = mode === "create"
      ? '<button class="btn btn-ghost" data-act="cancel">Отмена</button>' +
        '<button class="btn" data-act="submit">Запланировать</button>'
      : '<button class="btn btn-danger" data-act="delete">Удалить</button>' +
        '<span class="spacer"></span>' +
        '<button class="btn btn-ghost" data-act="send-now">Отправить сейчас</button>' +
        '<button class="btn btn-ghost" data-act="cancel">Отмена</button>' +
        '<button class="btn" data-act="submit">Сохранить</button>';

    const handle = openModal(
      '<div class="modal-title">' + (mode === "create" ? "Новый пост" : "Редактирование поста") + " — " + esc(tab.title) + '</div>' +
      mediaBlock +
      '<div class="editor-toolbar">' +
      '<button class="fmt-btn fmt-bold" data-fmt="bold" title="Жирный (Ctrl+B)">Ж</button>' +
      '<button class="fmt-btn fmt-italic" data-fmt="italic" title="Курсив (Ctrl+I)">К</button>' +
      '<button class="fmt-btn fmt-underline" data-fmt="underline" title="Подчёркнутый (Ctrl+U)">Ч</button>' +
      '<button class="fmt-btn fmt-strike" data-fmt="strike" title="Зачёркнутый (Ctrl+Shift+X)">З</button>' +
      '<button class="fmt-btn" data-fmt="spoiler" title="Спойлер (Ctrl+Shift+P)">Сп</button>' +
      '<button class="fmt-btn fmt-mono" data-fmt="code" title="Моноширинный (Ctrl+Shift+M)">&lt;/&gt;</button>' +
      '<button class="fmt-btn" data-fmt="link" title="Ссылка (Ctrl+K)">Ссылка</button>' +
      '</div>' +
      '<textarea class="editor-textarea" data-role="text" placeholder="Текст поста… **жирный**, __курсив__, &lt;u&gt;подчёркнутый&lt;/u&gt;, ~~зачёркнутый~~, ||спойлер||, `код`, [ссылка](https://example.com)"></textarea>' +
      '<div class="field-row">' +
      '<div class="field"><label>Дата</label><input type="date" data-role="date"></div>' +
      '<div class="field"><label>Время (ЧЧ:ММ:СС)</label><input type="time" step="1" data-role="time"></div>' +
      '</div>' +
      '<label class="checkbox-row"><input type="checkbox" data-role="silent"><span>Без звука</span></label>' +
      '<div class="editor-hint">Enter — перенос строки, Ctrl+Enter — отправить, Ctrl+V — картинка из буфера обмена. Лимиты Telegram: 10 файлов, 100 постов на чат, горизонт 365 дней.</div>' +
      '<div class="modal-actions">' + actions + '</div>',
      {
        wide: true,
        onClose: (close) => {
          if (isDirty()) {
            confirmDialog("Закрыть редактор?", "Несохранённые изменения будут потеряны.", "Закрыть").then((confirmed) => {
              if (confirmed) {
                revokeUrls();
                close();
              }
            });
          } else {
            revokeUrls();
            close();
          }
        },
      }
    );

    const modal = handle.modal;
    const textarea = modal.querySelector('[data-role="text"]');
    const dateInput = modal.querySelector('[data-role="date"]');
    const timeInput = modal.querySelector('[data-role="time"]');
    const silentInput = modal.querySelector('[data-role="silent"]');
    const submitBtn = modal.querySelector('[data-act="submit"]');
    let busy = false;

    textarea.value = initialText;
    dateInput.value = initialDate;
    timeInput.value = initialTime;
    silentInput.checked = initialSilent;

    function revokeUrls() {
      objectUrls.forEach((url) => URL.revokeObjectURL(url));
    }

    function isDirty() {
      return textarea.value !== initialText ||
        dateInput.value !== initialDate ||
        timeInput.value !== initialTime ||
        silentInput.checked !== initialSilent ||
        files.length !== (config.files || []).length;
    }

    function autoresize() {
      textarea.style.height = "auto";
      textarea.style.height = Math.min(textarea.scrollHeight + 2, 320) + "px";
    }

    function renderMedia() {
      if (mode !== "create") return;
      const grid = modal.querySelector('[data-role="media-grid"]');
      grid.innerHTML = "";
      files.forEach((file, index) => {
        const item = document.createElement("div");
        item.className = "media-item";
        let inner = "";
        if (file.type && file.type.startsWith("image/")) {
          const url = URL.createObjectURL(file);
          objectUrls.push(url);
          inner = '<img src="' + url + '" alt="">';
        } else {
          const icon = file.type && file.type.startsWith("video/") ? VIDEO_SVG : VISUAL_RE.test(file.name) ? (/\.(mp4|mov|avi|mkv|webm)$/i.test(file.name) ? VIDEO_SVG : IMAGE_SVG) : DOC_SVG;
          inner = '<span class="media-icon">' + icon + '</span>';
        }
        inner += '<span class="media-name">' + esc(file.name) + '</span>' +
          '<button class="media-remove" title="Убрать файл">×</button>';
        item.innerHTML = inner;
        item.querySelector(".media-remove").addEventListener("click", () => {
          files.splice(index, 1);
          renderMedia();
        });
        grid.appendChild(item);
      });
      const hasVisual = files.some((file) => VISUAL_RE.test(file.name) || (file.type && (file.type.startsWith("image/") || file.type.startsWith("video/"))));
      const hasDoc = files.some((file) => !VISUAL_RE.test(file.name) && !(file.type && (file.type.startsWith("image/") || file.type.startsWith("video/"))));
      modal.querySelector('[data-role="mixed-note"]').classList.toggle("hidden", !(hasVisual && hasDoc));
    }

    function addFiles(list) {
      const incoming = Array.from(list);
      if (!incoming.length) return;
      const total = files.length + incoming.length;
      if (total > 10) {
        toast("Не более 10 файлов на сообщение — лишние отброшены", "warning");
      }
      files = files.concat(incoming).slice(0, 10);
      renderMedia();
    }

    function applyFormat(kind) {
      if (kind === "link") {
        insertLink();
        return;
      }
      const [open, close] = FORMAT_MARKERS[kind];
      const start = textarea.selectionStart;
      const end = textarea.selectionEnd;
      const value = textarea.value;
      const selected = value.slice(start, end);
      textarea.value = value.slice(0, start) + open + selected + close + value.slice(end);
      textarea.focus();
      textarea.selectionStart = start + open.length;
      textarea.selectionEnd = start + open.length + selected.length;
      autoresize();
    }

    function insertLink() {
      const start = textarea.selectionStart;
      const end = textarea.selectionEnd;
      const selected = textarea.value.slice(start, end) || "текст";
      const linkModal = openModal(
        '<div class="modal-title">Вставить ссылку</div>' +
        '<div class="field"><label>URL</label><input type="url" data-role="url" placeholder="https://example.com"></div>' +
        '<div class="modal-actions">' +
        '<button class="btn btn-ghost" data-act="cancel">Отмена</button>' +
        '<button class="btn" data-act="ok">Вставить</button>' +
        '</div>'
      );
      const urlInput = linkModal.modal.querySelector('[data-role="url"]');
      const insert = () => {
        const url = urlInput.value.trim();
        if (!url) {
          toast("Введите URL", "warning");
          return;
        }
        const value = textarea.value;
        const snippet = "[" + selected + "](" + url + ")";
        textarea.value = value.slice(0, start) + snippet + value.slice(end);
        linkModal.close();
        textarea.focus();
        textarea.selectionStart = textarea.selectionEnd = start + snippet.length;
        autoresize();
      };
      linkModal.modal.querySelector('[data-act="ok"]').onclick = insert;
      linkModal.modal.querySelector('[data-act="cancel"]').onclick = linkModal.close;
      urlInput.addEventListener("keydown", (event) => {
        if (event.key === "Enter") {
          event.preventDefault();
          insert();
        }
      });
      urlInput.focus();
    }

    function readTimestamp() {
      const dateValue = dateInput.value;
      let timeValue = timeInput.value || "12:00:00";
      if (timeValue.length === 5) timeValue += ":00";
      if (!dateValue) return NaN;
      const parsed = new Date(dateValue + "T" + timeValue);
      return Math.floor(parsed.getTime() / 1000);
    }

    function validate(timestamp) {
      if (!Number.isFinite(timestamp)) {
        toast("Укажите дату и время", "warning");
        return false;
      }
      const now = Math.floor(Date.now() / 1000);
      if (timestamp <= now) {
        toast("Время отправки должно быть в будущем", "warning");
        return false;
      }
      if (timestamp > now + 365 * 86400) {
        toast("Планировать можно не более чем на 365 дней вперёд", "warning");
        return false;
      }
      return true;
    }

    async function submit() {
      if (busy) return;
      const timestamp = readTimestamp();
      if (!validate(timestamp)) return;
      if (mode === "create" && !textarea.value.trim() && !files.length) {
        toast("Добавьте текст или файлы", "warning");
        return;
      }
      busy = true;
      submitBtn.disabled = true;
      try {
        if (mode === "create") {
          const form = new FormData();
          form.append("account_id", tab.accountId);
          form.append("chat_id", String(tab.chatId));
          form.append("timestamp", String(timestamp));
          form.append("text", textarea.value);
          form.append("silent", silentInput.checked ? "1" : "0");
          files.forEach((file) => form.append("files", file));
          await api("/api/posts", { method: "POST", body: form });
          toast("Пост запланирован", "success");
        } else {
          await apiJson("/api/posts/edit", {
            account_id: tab.accountId,
            chat_id: tab.chatId,
            message_id: post.id,
            text: textarea.value,
            timestamp,
            silent: silentInput.checked,
          });
          toast("Пост сохранён", "success");
        }
        revokeUrls();
        handle.close();
        notifyChannelChanged(tab.accountId, tab.chatId);
        reloadActiveTab();
      } catch (err) {
        reportError(err);
      } finally {
        busy = false;
        submitBtn.disabled = false;
      }
    }

    async function sendNow() {
      if (busy) return;
      busy = true;
      try {
        await apiJson("/api/posts/send-now", {
          account_id: tab.accountId,
          chat_id: tab.chatId,
          message_id: post.id,
        });
        toast("Пост отправлен", "success");
        revokeUrls();
        handle.close();
        notifyChannelChanged(tab.accountId, tab.chatId);
        reloadActiveTab();
      } catch (err) {
        reportError(err);
      } finally {
        busy = false;
      }
    }

    async function removePost() {
      const removed = await deleteScheduledPost(tab, post);
      if (removed) {
        revokeUrls();
        handle.close();
      }
    }

    textarea.addEventListener("input", autoresize);
    if (mode === "create") {
      modal.addEventListener("paste", (event) => {
        const clipboard = event.clipboardData;
        if (!clipboard) return;
        if ((clipboard.getData("text/plain") || "").length > 0) return;
        const items = Array.from(clipboard.items || []);
        const images = items.filter((item) => item.kind === "file" && item.type.startsWith("image/"));
        if (!images.length) return;
        event.preventDefault();
        const pasted = images
          .map((item) => item.getAsFile())
          .filter(Boolean)
          .map((file, index) => new File([file], "clipboard_" + Date.now() + "_" + index + "." + (file.type.split("/")[1] || "png"), { type: file.type }));
        addFiles(pasted);
        toast("Изображение из буфера обмена добавлено", "success");
      });
    }
    textarea.addEventListener("keydown", (event) => {
      if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) {
        event.preventDefault();
        submit();
        return;
      }
      if (!(event.ctrlKey || event.metaKey)) return;
      const key = event.key.toLowerCase();
      if (event.shiftKey) {
        if (key === "x") { event.preventDefault(); applyFormat("strike"); }
        else if (key === "p") { event.preventDefault(); applyFormat("spoiler"); }
        else if (key === "m") { event.preventDefault(); applyFormat("code"); }
        return;
      }
      if (key === "b") { event.preventDefault(); applyFormat("bold"); }
      else if (key === "i") { event.preventDefault(); applyFormat("italic"); }
      else if (key === "u") { event.preventDefault(); applyFormat("underline"); }
      else if (key === "k") { event.preventDefault(); applyFormat("link"); }
    });

    modal.querySelectorAll("[data-fmt]").forEach((button) => {
      button.addEventListener("click", () => applyFormat(button.dataset.fmt));
    });

    if (mode === "create") {
      const fileInput = modal.querySelector('[data-role="file-input"]');
      modal.querySelector('[data-act="add-files"]').addEventListener("click", () => fileInput.click());
      fileInput.addEventListener("change", () => {
        addFiles(fileInput.files);
        fileInput.value = "";
      });
      renderMedia();
    }

    submitBtn.addEventListener("click", submit);
    modal.querySelector('[data-act="cancel"]').addEventListener("click", () => {
      if (isDirty()) {
        confirmDialog("Закрыть редактор?", "Несохранённые изменения будут потеряны.", "Закрыть").then((confirmed) => {
          if (confirmed) {
            revokeUrls();
            handle.close();
          }
        });
      } else {
        revokeUrls();
        handle.close();
      }
    });
    if (mode === "edit") {
      modal.querySelector('[data-act="send-now"]').addEventListener("click", sendNow);
      modal.querySelector('[data-act="delete"]').addEventListener("click", removePost);
    }

    autoresize();
    textarea.focus();
  },
};
